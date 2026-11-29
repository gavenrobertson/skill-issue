---
title: Value Categories, Precisely
summary: The full taxonomy (lvalue, xvalue, prvalue, glvalue, rvalue), the category of every kind of expression, decltype as a category detector, temporary materialization, and how categories drive overload resolution.
---

## Beyond "has a name, is a temporary"

In Foundations you used a rule of thumb: an **lvalue** has a name, an **rvalue** is a temporary. That rule
is enough to write move constructors, but it breaks down quickly. Is `make().name` an lvalue? What about
`flag ? a : b`, `arr[0]` on a temporary array, or a reference member of a temporary? Experts need the
precise model, because value categories decide which overload runs, whether a move happens, whether a
temporary lives or dies, and what `decltype` and `decltype(auto)` produce.

Every expression has two independent properties: a **type** (`int`, `std::string`, ...) and a **value
category**. The category answers two questions:

1. **Does the expression have identity?** Does evaluating it tell you *which object* (or function) you are
   talking about, so you could compare its address with another one? Such expressions are **glvalues**
   ("generalized lvalues").
2. **Can its resources be reused?** Is it fine to move from it, because nobody will look at it again? Such
   expressions are **rvalues**.

| | has identity (glvalue) | no identity |
| --- | --- | --- |
| **not movable** | **lvalue** | (does not exist) |
| **movable (rvalue)** | **xvalue** ("eXpiring") | **prvalue** ("pure rvalue") |

So there are three *primary* categories, and two *mixed* ones: a **glvalue** is an lvalue or an xvalue,
and an **rvalue** is an xvalue or a prvalue. Every expression is exactly one of lvalue, xvalue or prvalue.

### The C++17 definitions

Since C++17 the standard defines the categories by what evaluating the expression **does**:

- A **glvalue** is an expression whose evaluation determines the identity of an object, bit-field or
  function. It *refers to* something that exists.
- A **prvalue** is an expression whose evaluation **initializes an object** or computes the value of an
  operand. It is a *recipe* for a value, not an object yet. `std::string("hi")` does not create a string
  on its own: it describes how to initialize whatever object ends up receiving it.
- An **xvalue** is a glvalue denoting an object whose resources can be reused (usually because it is near
  the end of its lifetime, or because someone cast it with `std::move`).

The "prvalues are not objects" idea is the key to C++17's guaranteed copy elision, which the next lesson
covers in depth.

## The catalogue

Here is the category of every common kind of expression. It is worth reading slowly: most surprises in
real code come from one of these rows.

| Expression | Category | Notes |
| --- | --- | --- |
| name of a variable, parameter or data member: `x`, `param`, `member` | lvalue | **even if its type is `T&&`** |
| name of a function: `f` | lvalue | functions are always lvalues |
| string literal: `"abc"` | lvalue | an array that lives for the whole program |
| other literals: `42`, `3.5`, `'c'`, `true`, `nullptr` | prvalue | |
| `*p`, `p->m`, `p[i]` (built-in) | lvalue | the pointer says *which* object |
| call of a function returning `T&` | lvalue | `v[0]`, `std::cout << x`, `++it` on class types |
| call of a function returning `T&&` | xvalue | `std::move(x)`, `std::forward<T>(x)` with non-reference `T` |
| call of a function returning a non-reference `T` | prvalue | `make()`, `s + t`, `x++` on class types |
| `static_cast<T&>(e)` / `static_cast<T&&>(e)` / `static_cast<T>(e)` | lvalue / xvalue / prvalue | the cast's target decides |
| `a.m`, non-static data member `m` of non-reference type | **same as `a`** for lvalues; **xvalue** if `a` is an rvalue | `make().name` is an xvalue |
| `a.m` where `m` is a reference member or a static member | lvalue | regardless of `a` |
| `a[i]` on a built-in **array** `a` | lvalue if `a` is an lvalue, xvalue otherwise | |
| `++x`, `--x`, `x = y`, `x += y` (built-in) | lvalue | |
| `x++`, `x--`, `x + y`, `-x`, `!x`, `&x`, comparisons | prvalue | |
| `a, b` (built-in comma) | same as `b` | |
| `c ? a : b` | see below | the tricky one |
| `this` | prvalue | you can't take `&this` |
| a lambda expression `[]{}` | prvalue | |
| an enumerator: `Color::red` | prvalue | |

### The conditional operator

`c ? a : b` has a single category, chosen at compile time, so the compiler must make both branches agree:

- both branches are lvalues of the same type: **lvalue** (you can even assign to it: `(c ? x : y) = 0;`).
- both are xvalues of the same type: **xvalue**.
- otherwise (an lvalue and a prvalue, an lvalue and an xvalue, two prvalues, ...): usually a **prvalue**,
  which means **a copy** of the lvalue branch is made.

The last rule is a classic performance bug: `std::string s = flag ? name : std::string("default");` copies
`name` into a temporary even when `flag` is true, because the whole expression is a prvalue.

## Measuring categories with `decltype`

`decltype` has two different rules, and the difference is exactly what makes it useful here:

- `decltype(name)` for an **unparenthesized** variable name or member access gives the **declared type**
  of that entity. `int&& r = 1;` makes `decltype(r)` equal `int&&`.
- `decltype(expr)` for **any other expression** (including a parenthesized name) encodes the category:
  `T&` for an lvalue, `T&&` for an xvalue, plain `T` for a prvalue.

So `decltype((expr))` (double parentheses) is a category detector. Foundations used it in a small table;
here it is applied to the tricky rows above:

```cpp run
#include <iostream>
#include <string>
#include <utility>

template <typename T> constexpr const char* category = "prvalue";
template <typename T> constexpr const char* category<T&> = "lvalue";
template <typename T> constexpr const char* category<T&&> = "xvalue";
#define CATEGORY(...) category<decltype((__VA_ARGS__))>

struct Person {
    std::string name;
    int& ref;
    static int count;
};
int Person::count = 0;

int global = 0;
Person make() { return Person{"temp", global}; }

int main() {
    Person p{"Ada", global};
    std::string a = "a", b = "b";
    int arr[3] = {1, 2, 3};
    int i = 0;
    bool flag = true;

    std::cout << "p.name                 " << CATEGORY(p.name) << '\n';
    std::cout << "make().name            " << CATEGORY(make().name) << '\n';
    std::cout << "std::move(p).name      " << CATEGORY(std::move(p).name) << '\n';
    std::cout << "make().ref             " << CATEGORY(make().ref) << '\n';
    std::cout << "std::move(p).count     " << CATEGORY(std::move(p).count) << '\n';
    std::cout << "arr[0]                 " << CATEGORY(arr[0]) << '\n';
    std::cout << "std::move(arr)[0]      " << CATEGORY(std::move(arr)[0]) << '\n';
    std::cout << "++i                    " << CATEGORY(++i) << '\n';
    std::cout << "i++                    " << CATEGORY(i++) << '\n';
    std::cout << "i = 3                  " << CATEGORY(i = 3) << '\n';
    std::cout << "flag ? a : b           " << CATEGORY(flag ? a : b) << '\n';
    std::cout << "flag ? a : a + b       " << CATEGORY(flag ? a : a + b) << '\n';
    std::cout << "flag ? a : move(b)     " << CATEGORY(flag ? a : std::move(b)) << '\n';
    std::cout << "flag ? move(a):move(b) " << CATEGORY(flag ? std::move(a) : std::move(b)) << '\n';
    std::cout << "static_cast<int&&>(i)  " << CATEGORY(static_cast<int&&>(i)) << '\n';
    std::cout << "static_cast<long>(i)   " << CATEGORY(static_cast<long>(i)) << '\n';
    std::cout << "[] { return 1; }       " << CATEGORY([] { return 1; }) << '\n';
}
```

```output
p.name                 lvalue
make().name            xvalue
std::move(p).name      xvalue
make().ref             lvalue
std::move(p).count     lvalue
arr[0]                 lvalue
std::move(arr)[0]      xvalue
++i                    lvalue
i++                    prvalue
i = 3                  lvalue
flag ? a : b           lvalue
flag ? a : a + b       prvalue
flag ? a : move(b)     prvalue
flag ? move(a):move(b) xvalue
static_cast<int&&>(i)  xvalue
static_cast<long>(i)   prvalue
[] { return 1; }       prvalue
```

`decltype` never evaluates its operand, so `i++` and `i = 3` above did not change `i`. The macro takes
`...` so that expressions containing commas still work.

Notice the member rows. A member of an expiring object is itself expiring (`make().name` is an xvalue, so
`std::string s = make().name;` **moves**). A reference member is different: the temporary `Person` does
not own what `ref` refers to, so moving from it would steal from someone else. That is why reference
members (and static members) stay lvalues.

> **Pitfall:** `decltype(p.name)` (single parentheses) is `std::string`, the declared type, while
> `decltype((p.name))` is `std::string&`. This matters in `decltype(auto)` return types: `return x;`
> and `return (x);` can return different types. The first exercise of this lesson is built on it.

## Temporary materialization

If a prvalue is only a recipe, when does a real object appear? C++17 calls it the **temporary
materialization conversion**: a prvalue is turned into an xvalue (a real temporary object) only when the
language needs an object with an address. That happens when you:

- bind a reference to a prvalue: `const std::string& r = std::string("x");`
- access a member of a class prvalue: `make().name`, `make().size()`
- subscript an array prvalue, or let it decay to a pointer
- initialize a `std::initializer_list` from a braced list
- use a prvalue as a discarded-value expression: `make();` on its own line

In every other case the prvalue initializes its final destination **directly**. There is no temporary to
copy or move from, so `T x = T(T(T()));` creates exactly one object:

```cpp run
#include <iostream>

struct Noisy {
    int id;
    explicit Noisy(int i) : id(i) { std::cout << "construct " << id << '\n'; }
    Noisy(const Noisy&) = delete;   // no copies...
    Noisy(Noisy&&) = delete;        // ...and no moves either
    ~Noisy() { std::cout << "destroy " << id << '\n'; }
    void hello() const { std::cout << "hello from " << id << '\n'; }
};

Noisy make(int i) { return Noisy(i); }

int main() {
    Noisy a = Noisy(Noisy(Noisy(1)));   // one object, initialized in place
    Noisy b = make(2);                  // also no copy or move: guaranteed
    make(3).hello();                    // materialized for the member call, destroyed at the ';'
    const Noisy& r = make(4);           // materialized and bound: lives as long as r
    std::cout << "end of main: " << a.id << b.id << r.id << '\n';
}
```

```output
construct 1
construct 2
construct 3
hello from 3
destroy 3
construct 4
end of main: 124
destroy 4
destroy 2
destroy 1
```

`Noisy` can be neither copied nor moved, yet it can be returned by value and initialized from nested
prvalues, because no copy or move is ever *requested*. Before C++17 this code did not compile.

## Categories drive overload resolution

When a function is overloaded on reference types, the argument's category picks the winner. Each
reference kind binds to a different set of expressions:

| Parameter | binds to |
| --- | --- |
| `T&` | non-const lvalues only |
| `const T&` | everything: lvalues, xvalues, prvalues, const or not |
| `T&&` | non-const rvalues (xvalues and prvalues) only |
| `const T&&` | rvalues, const or not |

When several overloads are viable, binding an **rvalue to an rvalue reference** beats binding it to an
lvalue reference, and binding to a **less cv-qualified** reference wins among otherwise equal choices.
That's why an rvalue picks `T&&` over `const T&`, and a `const` rvalue (for example the result of a
function returning `const T`) picks `const T&&` if it exists, and `const T&` otherwise.

```cpp run
#include <iostream>
#include <utility>

struct W {};
void f(W&)        { std::cout << "W&\n"; }
void f(const W&)  { std::cout << "const W&\n"; }
void f(W&&)       { std::cout << "W&&\n"; }
void f(const W&&) { std::cout << "const W&&\n"; }

const W makeConst() { return W{}; }

int main() {
    W w;
    const W cw;
    f(w);                // lvalue
    f(cw);               // const lvalue
    f(W{});              // prvalue (materialized to bind)
    f(std::move(w));     // xvalue
    f(makeConst());      // const prvalue
    f(std::move(cw));    // const xvalue
}
```

```output
W&
const W&
W&&
W&&
const W&&
const W&&
```

`const T&&` looks useless (you can't move from a const object), and as a parameter it mostly is. Its real
use is to **forbid** rvalues: the standard library declares `template <class T> void ref(const T&&) =
delete;` so that `std::ref(make())`, which would wrap a dying temporary, fails to compile. A deleted
`T&&` overload alone would not catch `const` temporaries.

Returning `const T` by value is the reason that matters, and also a reason **not** to do it: a
`const` return value can't be moved from, so `W x = makeConst();` is fine (elided) but `v.push_back(makeConst())`
copies.

> **Note:** C++23 adds `auto(x)` and `auto{x}`, which produce a **prvalue copy** of `x` (a "decay
> copy"). It is a tidy way to say "give me a fresh temporary copy of this, then move from it".

:::quiz
`struct Pair { std::string first; std::string second; };` and `Pair p;`. What category is
`std::move(p).first`?

- [ ] lvalue, because `first` is a named member
- [x] xvalue
- [ ] prvalue
- [ ] it depends on whether `p` is const

Member access on an rvalue object (here an xvalue) yields an xvalue for non-reference, non-static data
members. That's what lets `std::string s = std::move(p).first;` move just one member, and it's what
`std::get<0>(std::move(tuple))` relies on. Constness changes the *type* (`const std::string`), not the
category.
:::

:::quiz
`std::string name = "Ada";` Which statement copies `name` even when `useName` is `true`?

- [ ] `const std::string& r = useName ? name : name;`
- [x] `std::string s = useName ? name : std::string("anonymous");`
- [ ] `std::string& r = useName ? name : name;`
- [ ] none of them: the compiler picks the branch at run time and only touches that one

When one branch is an lvalue and the other a prvalue of the same class type, the whole conditional
expression is a **prvalue**. Its value is a temporary copy of whichever branch was chosen, so `name` is
copied (and then the copy initializes `s`). The two `name : name` versions are lvalues, so no copy occurs.
:::

:::exercise Bind it right {easy}
Complete the overload set `probe` so that it reports **how** its argument was passed. Write four overloads
taking a `Widget` by `Widget&`, `const Widget&`, `Widget&&` and `const Widget&&`, printing exactly
`Widget&`, `const Widget&`, `Widget&&` or `const Widget&&` followed by a newline.

`main` (given) reads command words until end of input and calls `probe` on a different expression for each
one. Don't change `main`: the point is to see which overload each expression selects.

**Input:** command words, one per line.
**Output:** one line per command: the overload that ran.

```cpp starter
#include <iostream>
#include <string>
#include <utility>

struct Widget {};

const Widget makeConst() { return Widget{}; }
Widget make() { return Widget{}; }

void probe(const Widget&) { std::cout << "const Widget&\n"; }
// add the other three overloads

int main() {
    Widget w;
    const Widget cw;
    bool flag = true;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "lvalue") probe(w);
        else if (cmd == "const-lvalue") probe(cw);
        else if (cmd == "temp") probe(make());
        else if (cmd == "move") probe(std::move(w));
        else if (cmd == "const-temp") probe(makeConst());
        else if (cmd == "move-const") probe(std::move(cw));
        else if (cmd == "ternary") probe(flag ? w : make());
        else if (cmd == "cast") probe(static_cast<Widget&&>(w));
        else if (cmd == "as-const") probe(std::as_const(w));
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>

struct Widget {};

const Widget makeConst() { return Widget{}; }
Widget make() { return Widget{}; }

void probe(Widget&) { std::cout << "Widget&\n"; }
void probe(const Widget&) { std::cout << "const Widget&\n"; }
void probe(Widget&&) { std::cout << "Widget&&\n"; }
void probe(const Widget&&) { std::cout << "const Widget&&\n"; }

int main() {
    Widget w;
    const Widget cw;
    bool flag = true;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "lvalue") probe(w);
        else if (cmd == "const-lvalue") probe(cw);
        else if (cmd == "temp") probe(make());
        else if (cmd == "move") probe(std::move(w));
        else if (cmd == "const-temp") probe(makeConst());
        else if (cmd == "move-const") probe(std::move(cw));
        else if (cmd == "ternary") probe(flag ? w : make());
        else if (cmd == "cast") probe(static_cast<Widget&&>(w));
        else if (cmd == "as-const") probe(std::as_const(w));
    }
}
```

```hint
Four overloads with the same name and four different parameter types. The compiler does the rest: you
don't need any `if`s.
```

```hint
`flag ? w : make()` mixes an lvalue and a prvalue, so the result is a prvalue. `std::as_const(w)` returns
`const Widget&`.
```

```stdin
lvalue
const-lvalue
temp
move
```

```expected
Widget&
const Widget&
Widget&&
Widget&&
```

```stdin
const-temp
move-const
ternary
cast
as-const
```

```expected hidden
const Widget&&
const Widget&&
Widget&&
Widget&&
const Widget&
```

```checks
must probe\s*\(\s*Widget\s*&\s*\w*\s*\) :: Add a probe(Widget&) overload.
must probe\s*\(\s*Widget\s*&&\s*\w*\s*\) :: Add a probe(Widget&&) overload.
must probe\s*\(\s*const\s+Widget\s*&&\s*\w*\s*\) :: Add a probe(const Widget&&) overload.
```
:::

:::exercise Parenthesize the member {medium}
`Tracked` is a string wrapper that counts how often it is copied and moved. Write

```cpp
template <typename P>
decltype(auto) name_of(P&& p);
```

which returns **a reference** to `p.name` with `p`'s value category preserved:

- for an lvalue `Person`, a `Tracked&` (so `name_of(alice) = ...` modifies `alice`);
- for a const lvalue, a `const Tracked&` (no copy);
- for an rvalue `Person`, a `Tracked&&` (so the caller can move the name out).

`main` (given) runs commands:

| Command | Code | Prints |
| --- | --- | --- |
| `rename NAME` | `name_of(alice) = Tracked(NAME);` | `alice=` and alice's name |
| `steal` | `Tracked t = name_of(std::move(bob));` | `stole ` and t's value |
| `peek` | `const Tracked& r = name_of(std::as_const(alice));` | `peek ` and r's value |
| `stats` | | `copies=C moves=M` |

**Input:** commands until end of input. **Output:** one line per command, as above.

```cpp starter
#include <iostream>
#include <string>
#include <utility>

struct Tracked {
    std::string value;
    static inline int copies = 0;
    static inline int moves = 0;
    explicit Tracked(std::string v) : value(std::move(v)) {}
    Tracked(const Tracked& o) : value(o.value) { ++copies; }
    Tracked(Tracked&& o) noexcept : value(std::move(o.value)) { ++moves; }
    Tracked& operator=(const Tracked& o) { value = o.value; ++copies; return *this; }
    Tracked& operator=(Tracked&& o) noexcept { value = std::move(o.value); ++moves; return *this; }
};

struct Person {
    Tracked name;
};

template <typename P>
decltype(auto) name_of(P&& p) {
    return std::forward<P>(p).name;
}

int main() {
    Person alice{Tracked("alice")};
    Person bob{Tracked("bob")};
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "rename") {
            std::string n;
            std::cin >> n;
            name_of(alice) = Tracked(n);
            std::cout << "alice=" << alice.name.value << '\n';
        } else if (cmd == "steal") {
            Tracked t = name_of(std::move(bob));
            std::cout << "stole " << t.value << '\n';
        } else if (cmd == "peek") {
            const Tracked& r = name_of(std::as_const(alice));
            std::cout << "peek " << r.value << '\n';
        } else if (cmd == "stats") {
            std::cout << "copies=" << Tracked::copies << " moves=" << Tracked::moves << '\n';
        }
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>

struct Tracked {
    std::string value;
    static inline int copies = 0;
    static inline int moves = 0;
    explicit Tracked(std::string v) : value(std::move(v)) {}
    Tracked(const Tracked& o) : value(o.value) { ++copies; }
    Tracked(Tracked&& o) noexcept : value(std::move(o.value)) { ++moves; }
    Tracked& operator=(const Tracked& o) { value = o.value; ++copies; return *this; }
    Tracked& operator=(Tracked&& o) noexcept { value = std::move(o.value); ++moves; return *this; }
};

struct Person {
    Tracked name;
};

template <typename P>
decltype(auto) name_of(P&& p) {
    // Parenthesized: decltype((expr)) gives Tracked& / const Tracked& / Tracked&&.
    return (std::forward<P>(p).name);
}

int main() {
    Person alice{Tracked("alice")};
    Person bob{Tracked("bob")};
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "rename") {
            std::string n;
            std::cin >> n;
            name_of(alice) = Tracked(n);
            std::cout << "alice=" << alice.name.value << '\n';
        } else if (cmd == "steal") {
            Tracked t = name_of(std::move(bob));
            std::cout << "stole " << t.value << '\n';
        } else if (cmd == "peek") {
            const Tracked& r = name_of(std::as_const(alice));
            std::cout << "peek " << r.value << '\n';
        } else if (cmd == "stats") {
            std::cout << "copies=" << Tracked::copies << " moves=" << Tracked::moves << '\n';
        }
    }
}
```

```hint
The starter compiles but returns **by value**: `decltype(auto)` applied to an unparenthesized member access
gives the member's declared type, `Tracked`. So `name_of(alice) = ...` assigns to a temporary copy.
```

```hint
Wrap the returned expression in parentheses. `(std::forward<P>(p).name)` is no longer "a member access",
it's an expression, and its type comes from its category: lvalue gives `&`, xvalue gives `&&`.
```

```stdin
rename carol
peek
stats
```

```expected
alice=carol
peek carol
copies=0 moves=1
```

```stdin
peek
steal
stats
rename dave
rename erin
peek
stats
```

```expected hidden
peek alice
stole bob
copies=0 moves=1
alice=dave
alice=erin
peek erin
copies=0 moves=3
```

```stdin
stats
```

```expected hidden
copies=0 moves=0
```

```checks
must decltype\s*\(\s*auto\s*\) :: Keep the decltype(auto) return type.
must std::forward\s*<\s*P\s*> :: Forward p so its category reaches the member access.
```
:::
