---
title: Copy Elision, NRVO and Implicit Move
summary: Guaranteed copy elision for prvalues, returning non-movable types, when NRVO is and isn't allowed, the implicit-move rules for return statements, pessimizing moves, and what sink parameters really cost.
---

## Two very different "optimizations"

People say "the compiler elides the copy" about two things that work in completely different ways:

1. **Guaranteed copy elision** (C++17). When a **prvalue** initializes an object of the same type, there is
   no temporary and therefore nothing to copy or move. This is not an optimization at all: it is the
   meaning of the language. It happens at `-O0`, it doesn't need a copy or move constructor to exist, and
   you can rely on it.
2. **Named return value optimization (NRVO)**. When a function returns a **named local variable**, the
   compiler is *allowed* (not required) to build that variable directly in the caller's result object. The
   copy or move constructor must still exist and be accessible, because the compiler may decide not to
   elide.

The lesson's running tool is a type that counts copies and moves:

```cpp run
#include <iostream>
#include <optional>
#include <string>
#include <utility>

struct Big {
    std::string v;
    static inline int copies = 0, moves = 0;
    explicit Big(std::string s) : v(std::move(s)) {}
    Big(const Big& o) : v(o.v) { ++copies; }
    Big(Big&& o) noexcept : v(std::move(o.v)) { ++moves; }
};

void report(const char* label) {
    std::cout << label << " copies=" << Big::copies << " moves=" << Big::moves << '\n';
    Big::copies = Big::moves = 0;
}

struct Holder { Big a; Big b; };

Big prvalue() { return Big("p"); }
Big named() { Big b("n"); b.v += "!"; return b; }
Big two_names(bool c) { Big a("a"), b("b"); if (c) return a; return b; }
Big ternary(bool c) { Big a("a"), b("b"); return c ? a : b; }
Big param(Big b) { return b; }
Big rref_param(Big&& b) { return b; }
Big member() { Holder h{Big("x"), Big("y")}; return h.a; }
Big const_two(bool c) { const Big a("a"); const Big b("b"); if (c) return a; return b; }
std::optional<Big> convert() { Big b("o"); return b; }

int main() {
    { Big r = prvalue();          report("prvalue          "); }
    { Big r = named();            report("one named local  "); }
    { Big r = two_names(true);    report("two named locals "); }
    { Big r = ternary(true);      report("ternary          "); }
    { Big r = param(Big("q"));    report("by-value param   "); }
    { Big s("s"); Big::moves = 0;
      Big r = rref_param(std::move(s)); report("T&& param        "); }
    { Big r = member();           report("member of local  "); }
    { Big r = const_two(true);    report("const locals     "); }
    { auto r = convert();         report("local -> optional"); }
}
```

```output
prvalue           copies=0 moves=0
one named local   copies=0 moves=0
two named locals  copies=0 moves=1
ternary           copies=1 moves=0
by-value param    copies=0 moves=1
T&& param         copies=0 moves=1
member of local   copies=1 moves=0
const locals      copies=1 moves=0
local -> optional copies=0 moves=1
```

(The "one named local" line shows GCC performing NRVO; the rest of the table is what the standard
requires.) Each row teaches a rule, and the rest of the lesson explains them.

## Guaranteed elision: prvalues initialize their destination

A prvalue is a recipe, so `return Big("p");` hands the recipe to the caller, and the caller's `r` is
initialized with it. The same holds in every place where a prvalue initializes an object of the same
type:

- `T x = T(args);` and `T x = f();` where `f` returns `T` by value,
- `return T(args);` and `return f();`,
- passing a prvalue to a **by-value parameter**: `g(T(args))` initializes `g`'s parameter directly,
- initializing an aggregate member or array element: `Holder h{Big("x"), Big("y")};`,
- `throw T(args);` initializes the exception object directly.

Because no copy or move is requested, the type doesn't need them. Non-movable types (think `std::mutex`,
`std::atomic`, or a class that registers its own address somewhere) can be returned from factories:

```cpp run
#include <iostream>
#include <string>

class Pinned {   // registers its address: must never move
    std::string name_;
public:
    explicit Pinned(std::string n) : name_(std::move(n)) { std::cout << "pinned " << name_ << '\n'; }
    Pinned(const Pinned&) = delete;
    Pinned& operator=(const Pinned&) = delete;
    const std::string& name() const { return name_; }
};

Pinned make_pinned(bool big) {
    if (big) return Pinned("big");      // every return statement is a prvalue: OK
    return Pinned("small");
}

struct Pair { Pinned first; Pinned second; };

Pair make_pair() { return Pair{make_pinned(true), make_pinned(false)}; }

int main() {
    Pinned p = make_pinned(false);
    Pair pr = make_pair();              // aggregate members initialized from prvalues
    std::cout << p.name() << ' ' << pr.first.name() << ' ' << pr.second.name() << '\n';
}
```

```output
pinned small
pinned big
pinned small
small big small
```

The moment you return a **name**, you need a move or copy constructor, even if the compiler would elide
it in practice:

```cpp compile-error
#include <string>

class Pinned {
public:
    explicit Pinned(std::string) {}
    Pinned(const Pinned&) = delete;
};

Pinned make_pinned() {
    Pinned p("x");
    return p;          // error: use of deleted function 'Pinned::Pinned(const Pinned&)'
}

int main() { Pinned q = make_pinned(); }
```

> **Note:** `std::vector<Pinned>` still can't hold such a type, because the vector must move elements when
> it grows. Containers that never relocate (`std::list`, `std::deque` when you only `emplace` at the ends,
> `std::optional::emplace`) can, as long as you construct the element **in place** from its constructor
> arguments.

## NRVO: allowed, not guaranteed

For `return name;` the compiler may construct the local directly in the result object. The standard
permits this only when:

- the name is a **local variable** of the function (not a parameter, not a global, not a member, not a
  structured binding), and not `volatile`,
- its type is the **same class type** as the return type, ignoring top-level `const`.

Whether it actually happens is up to the compiler. In practice, GCC, Clang and MSVC (in optimized
builds) do it when **every** return statement returns the **same** variable. With two different
variables, as in `two_names`, the compiler doesn't know at the point of construction which one will be
returned, so it can't place both in the result slot. It falls back to a move.

## Implicit move: the safety net

When elision doesn't happen, `return name;` still doesn't copy if it can help it. If the returned
expression is the name of a local variable or **parameter** (and since C++20 also a local or parameter
of **rvalue reference type**), the compiler first treats it as an **rvalue** and only falls back to a copy if
that fails. That's why `param`, `rref_param`, `two_names` and `convert` all move. In `convert`, the local
`Big` is moved into the `std::optional<Big>` through optional's converting constructor: since C++20, the
implicit move works even when the return type differs.

> **Note:** C++23 simplifies this again: a returned name of a local or parameter is simply an **xvalue**.
> The effect is the same for almost all code.

Implicit move only applies to a **bare name**. Anything more complicated is an ordinary expression with an
ordinary category:

| `return ...;` | What happens | Fix |
| --- | --- | --- |
| `return local;` | NRVO or move | nothing to fix |
| `return param;` | move (never elided) | nothing to fix |
| `return c ? a : b;` | **copy**: the conditional of two lvalues is an lvalue | `if (c) return a; return b;` |
| `return local.member;` | **copy**: a member is not a "name of a local" | `return std::move(local.member);` |
| `return *opt;` / `return vec[0];` | **copy** | `return std::move(*opt);` |
| `return constLocal;` (not elided) | **copy**: you can't move from `const` | don't make locals you return `const` |
| `return std::move(local);` | **move**, and it *prevents* NRVO | `return local;` |

### Don't `std::move` a returned local

`return std::move(local);` turns an elidable name into an xvalue, which is not a name, so NRVO is no longer
allowed: you pay a move you would otherwise skip. GCC warns about it (`-Wpessimizing-move` is part of
`-Wall`, and `-Wredundant-move` in `-Wextra` flags a `std::move` on a parameter, where the move would
happen anyway):

```cpp run warns
#include <iostream>
#include <string>
#include <utility>

std::string greet() {
    std::string s = "hello";
    return std::move(s);   // warning: moving a local object in a return statement prevents copy elision
}

std::string echo(std::string s) {
    return std::move(s);   // warning: redundant move in return statement
}

int main() { std::cout << greet() << ' ' << echo("world") << '\n'; }
```

```output
hello world
```

## What a sink parameter costs

Elision rules explain a common API choice: how to take an argument you are going to **store**. With the
counting type in mind, here is the cost of each option when a member `name_` ends up holding the value:

| Signature | caller passes an lvalue | an xvalue (`std::move(x)`) | a prvalue (`T("x")`) |
| --- | --- | --- | --- |
| `set(const T& t) { name_ = t; }` | 1 copy | 1 copy | 1 copy |
| `set(const T&)` + `set(T&& t) { name_ = std::move(t); }` | 1 copy | 1 move | 1 move |
| `set(T t) { name_ = std::move(t); }` ("sink by value") | 1 copy + 1 move | 2 moves | 1 move |

The by-value sink is one function instead of two, and costs one extra (cheap) move only for lvalues and
xvalues. For constructors that take several sink parameters, it avoids writing `2^n` overloads; that is
why it is the common recommendation for constructors. For hot setters of types whose move isn't cheap,
or when the member can reuse its existing capacity on copy-assignment (`std::string`, `std::vector`), the
overload pair is better.

:::quiz
Which of these functions is guaranteed by the standard **not** to call any copy or move constructor of
`T`?

- [ ] `T f() { T t; return t; }`
- [x] `T f() { return T(); }`
- [ ] `T f(T t) { return t; }`
- [x] `T f() { return g(); }` where `g` returns `T` by value

Returning a prvalue of the same type is guaranteed elision (C++17). Returning a named local is NRVO, which
is permitted but optional. Returning a parameter is never elided; it's implicitly moved.
:::

:::quiz
`std::optional<std::string> opt = load();` What does `return *opt;` do in a function returning
`std::string`?

- [ ] moves, because `opt` is a local about to be destroyed
- [x] copies, because `*opt` is an lvalue expression, not the name of a local
- [ ] is elided by NRVO
- [ ] doesn't compile

Implicit move only applies to `return name;` where the name is a local or parameter. `*opt` calls
`operator*` on an lvalue optional, which returns `std::string&`: an lvalue, so the string is copied.
`return std::move(*opt);` (or `return *std::move(opt);`) moves it.
:::

:::exercise Open accounts {easy}
`Account` registers its own address in a global audit log, so it must never be copied or moved: its copy
operations are deleted (and so it has no move operations either). Write the factory

```cpp
Account open_account(const std::string& owner, int deposit);
```

Deposits of `1000` or more open a `premium` account and get a bonus of `50` added to the balance; smaller
deposits open a `basic` account with exactly the deposit. Then write `Household open_household(...)` that
returns an aggregate holding two accounts. No heap allocation: return everything by value.

**Input:** two lines, each `owner deposit`. **Output:** the program's prints (the constructor prints
`open KIND OWNER BALANCE`; `main` then prints a summary line, given).

```cpp starter
#include <iostream>
#include <string>

class Account {
public:
    Account(std::string owner, std::string kind, int balance)
        : owner_(std::move(owner)), kind_(std::move(kind)), balance_(balance) {
        std::cout << "open " << kind_ << ' ' << owner_ << ' ' << balance_ << '\n';
    }
    Account(const Account&) = delete;
    Account& operator=(const Account&) = delete;
    const std::string& owner() const { return owner_; }
    int balance() const { return balance_; }
private:
    std::string owner_, kind_;
    int balance_;
};

struct Household {
    Account first;
    Account second;
};

Account open_account(const std::string& owner, int deposit) {
    // TODO: premium (deposit >= 1000, +50 bonus) or basic
    return Account(owner, "basic", deposit);
}

Household open_household(const std::string& a, int da, const std::string& b, int db) {
    // TODO: build both accounts with open_account
    return Household{Account(a, "basic", da), Account(b, "basic", db)};
}

int main() {
    std::string a, b;
    int da, db;
    std::cin >> a >> da >> b >> db;
    Household h = open_household(a, da, b, db);
    std::cout << "total " << h.first.balance() + h.second.balance() << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>

class Account {
public:
    Account(std::string owner, std::string kind, int balance)
        : owner_(std::move(owner)), kind_(std::move(kind)), balance_(balance) {
        std::cout << "open " << kind_ << ' ' << owner_ << ' ' << balance_ << '\n';
    }
    Account(const Account&) = delete;
    Account& operator=(const Account&) = delete;
    const std::string& owner() const { return owner_; }
    int balance() const { return balance_; }
private:
    std::string owner_, kind_;
    int balance_;
};

struct Household {
    Account first;
    Account second;
};

Account open_account(const std::string& owner, int deposit) {
    if (deposit >= 1000) return Account(owner, "premium", deposit + 50);
    return Account(owner, "basic", deposit);
}

Household open_household(const std::string& a, int da, const std::string& b, int db) {
    return Household{open_account(a, da), open_account(b, db)};
}

int main() {
    std::string a, b;
    int da, db;
    std::cin >> a >> da >> b >> db;
    Household h = open_household(a, da, b, db);
    std::cout << "total " << h.first.balance() + h.second.balance() << '\n';
}
```

```hint
You can't write `Account acc(...); if (...) ...; return acc;`: returning a name needs a copy or move
constructor. Make every `return` a prvalue: `return Account(owner, "premium", deposit + 50);`.
```

```hint
Aggregate members are copy-initialized from the braced elements, so `Household{open_account(...),
open_account(...)}` is guaranteed elision too.
```

```stdin
ann 500
bob 1000
```

```expected
open basic ann 500
open premium bob 1050
total 1550
```

```stdin
cy 999
di 2000
```

```expected hidden
open basic cy 999
open premium di 2050
total 3049
```

```stdin
ed 0
fa 0
```

```expected hidden
open basic ed 0
open basic fa 0
total 0
```

```checks
mustnot \bnew\b|unique_ptr|shared_ptr :: Return the accounts by value; no heap allocation.
must open_account\s*\(\s*a\s*,\s*da\s*\) :: Build the household with open_account.
```
:::

:::exercise Stop the copies {medium}
Each function below returns a `Big` and contains a copy that shouldn't be there. `main` (given) calls the
function named on each input line and prints how many times `Big` was **copied** during the call. Fix the
five functions so that every line reports `copies=0`, without changing what they return (`main` prints
the returned value too). Moves are fine.

**Input:** function names, one per line. **Output:** `NAME value copies=N` per line.

```cpp starter
#include <iostream>
#include <optional>
#include <string>
#include <utility>

struct Big {
    std::string v;
    static inline int copies = 0;
    explicit Big(std::string s) : v(std::move(s)) {}
    Big(const Big& o) : v(o.v) { ++copies; }
    Big(Big&& o) noexcept : v(std::move(o.v)) {}
};

struct Labeled { std::string label; Big big; };

Big pick(bool first) {
    Big a("alpha"), b("beta");
    return first ? a : b;
}

Big unwrap(Labeled l) {
    return l.big;
}

Big choose(int n) {
    const Big small("small");
    const Big large("large");
    if (n < 10) return small;
    return large;
}

Big load() {
    std::optional<Big> cache;
    cache.emplace("cached");
    return *cache;
}

Big shout(Big b) {
    Big copy = b;
    copy.v += "!";
    return copy;
}

int main() {
    std::string name;
    while (std::cin >> name) {
        Big::copies = 0;
        std::string value;
        if (name == "pick") value = pick(false).v;
        else if (name == "unwrap") value = unwrap(Labeled{"tag", Big("boxed")}).v;
        else if (name == "choose") value = choose(42).v;
        else if (name == "load") value = load().v;
        else if (name == "shout") value = shout(Big("hey")).v;
        std::cout << name << ' ' << value << " copies=" << Big::copies << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <optional>
#include <string>
#include <utility>

struct Big {
    std::string v;
    static inline int copies = 0;
    explicit Big(std::string s) : v(std::move(s)) {}
    Big(const Big& o) : v(o.v) { ++copies; }
    Big(Big&& o) noexcept : v(std::move(o.v)) {}
};

struct Labeled { std::string label; Big big; };

Big pick(bool first) {
    Big a("alpha"), b("beta");
    if (first) return a;       // each return is a bare name: implicit move
    return b;
}

Big unwrap(Labeled l) {
    return std::move(l.big);   // a member is not a bare name: move it explicitly
}

Big choose(int n) {
    Big small("small");        // not const, so it can be moved from
    Big large("large");
    if (n < 10) return small;
    return large;
}

Big load() {
    std::optional<Big> cache;
    cache.emplace("cached");
    return *std::move(cache);  // operator* on an rvalue optional returns Big&&
}

Big shout(Big b) {
    b.v += "!";                // modify the parameter we already own
    return b;                  // implicit move
}

int main() {
    std::string name;
    while (std::cin >> name) {
        Big::copies = 0;
        std::string value;
        if (name == "pick") value = pick(false).v;
        else if (name == "unwrap") value = unwrap(Labeled{"tag", Big("boxed")}).v;
        else if (name == "choose") value = choose(42).v;
        else if (name == "load") value = load().v;
        else if (name == "shout") value = shout(Big("hey")).v;
        std::cout << name << ' ' << value << " copies=" << Big::copies << '\n';
    }
}
```

```hint
Implicit move only kicks in for `return name;` where `name` is a non-const local or a parameter. A
conditional expression, a member, or `*optional` is an ordinary lvalue expression.
```

```hint
`shout` copies its parameter into another local. It owns `b` already: modify `b` and return it.
```

```stdin
pick
unwrap
```

```expected
pick beta copies=0
unwrap boxed copies=0
```

```stdin
choose
load
shout
```

```expected hidden
choose large copies=0
load cached copies=0
shout hey! copies=0
```

```stdin
shout
pick
load
unwrap
choose
```

```expected hidden
shout hey! copies=0
pick beta copies=0
load cached copies=0
unwrap boxed copies=0
choose large copies=0
```
:::

:::exercise Sink or overload {medium}
`Contact` stores two `Tracked` values. Give it two setters:

- `set_name`: an **overload pair** `set_name(const Tracked&)` (copy-assigns) and `set_name(Tracked&&)`
  (move-assigns).
- `set_nick`: a single **by-value sink** `set_nick(Tracked t)` that move-assigns `t` into the member.

`main` (given) calls a setter with an lvalue, an xvalue or a prvalue, then prints the copy and move
counts (copy/move constructors **and** assignments both count). Your counts must match the cost table in
the lesson.

**Input:** lines `SETTER KIND` where `SETTER` is `name` or `nick` and `KIND` is `lvalue`, `xvalue` or
`prvalue`. **Output:** `SETTER KIND copies=C moves=M` per line.

```cpp starter
#include <iostream>
#include <string>
#include <utility>

struct Tracked {
    std::string v;
    static inline int copies = 0, moves = 0;
    explicit Tracked(std::string s) : v(std::move(s)) {}
    Tracked(const Tracked& o) : v(o.v) { ++copies; }
    Tracked(Tracked&& o) noexcept : v(std::move(o.v)) { ++moves; }
    Tracked& operator=(const Tracked& o) { v = o.v; ++copies; return *this; }
    Tracked& operator=(Tracked&& o) noexcept { v = std::move(o.v); ++moves; return *this; }
};

class Contact {
    Tracked name_{""}, nick_{""};
public:
    void set_name(const Tracked& t) { name_ = t; }
    void set_nick(const Tracked& t) { nick_ = t; }
};

int main() {
    Contact c;
    std::string setter, kind;
    while (std::cin >> setter >> kind) {
        Tracked source("value");
        Tracked::copies = Tracked::moves = 0;
        if (setter == "name") {
            if (kind == "lvalue") c.set_name(source);
            else if (kind == "xvalue") c.set_name(std::move(source));
            else c.set_name(Tracked("temp"));
        } else {
            if (kind == "lvalue") c.set_nick(source);
            else if (kind == "xvalue") c.set_nick(std::move(source));
            else c.set_nick(Tracked("temp"));
        }
        std::cout << setter << ' ' << kind << " copies=" << Tracked::copies
                  << " moves=" << Tracked::moves << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>

struct Tracked {
    std::string v;
    static inline int copies = 0, moves = 0;
    explicit Tracked(std::string s) : v(std::move(s)) {}
    Tracked(const Tracked& o) : v(o.v) { ++copies; }
    Tracked(Tracked&& o) noexcept : v(std::move(o.v)) { ++moves; }
    Tracked& operator=(const Tracked& o) { v = o.v; ++copies; return *this; }
    Tracked& operator=(Tracked&& o) noexcept { v = std::move(o.v); ++moves; return *this; }
};

class Contact {
    Tracked name_{""}, nick_{""};
public:
    void set_name(const Tracked& t) { name_ = t; }
    void set_name(Tracked&& t) { name_ = std::move(t); }
    void set_nick(Tracked t) { nick_ = std::move(t); }
};

int main() {
    Contact c;
    std::string setter, kind;
    while (std::cin >> setter >> kind) {
        Tracked source("value");
        Tracked::copies = Tracked::moves = 0;
        if (setter == "name") {
            if (kind == "lvalue") c.set_name(source);
            else if (kind == "xvalue") c.set_name(std::move(source));
            else c.set_name(Tracked("temp"));
        } else {
            if (kind == "lvalue") c.set_nick(source);
            else if (kind == "xvalue") c.set_nick(std::move(source));
            else c.set_nick(Tracked("temp"));
        }
        std::cout << setter << ' ' << kind << " copies=" << Tracked::copies
                  << " moves=" << Tracked::moves << '\n';
    }
}
```

```hint
Inside `set_name(Tracked&& t)`, the parameter `t` is an lvalue (it has a name). Move-assign it with
`std::move(t)`.
```

```hint
For the sink, the parameter is constructed from the argument (copy for an lvalue, move for an xvalue,
nothing at all for a prvalue), and then moved into the member.
```

```stdin
name lvalue
name xvalue
name prvalue
```

```expected
name lvalue copies=1 moves=0
name xvalue copies=0 moves=1
name prvalue copies=0 moves=1
```

```stdin
nick lvalue
nick xvalue
nick prvalue
```

```expected hidden
nick lvalue copies=1 moves=1
nick xvalue copies=0 moves=2
nick prvalue copies=0 moves=1
```

```stdin
nick prvalue
name prvalue
nick lvalue
name lvalue
```

```expected hidden
nick prvalue copies=0 moves=1
name prvalue copies=0 moves=1
nick lvalue copies=1 moves=1
name lvalue copies=1 moves=0
```

```checks
must set_name\s*\(\s*Tracked\s*&&\s*\w+\s*\) :: Add a set_name(Tracked&&) overload.
must set_nick\s*\(\s*Tracked\s+\w+\s*\) :: Make set_nick a by-value sink: set_nick(Tracked t).
```
:::
