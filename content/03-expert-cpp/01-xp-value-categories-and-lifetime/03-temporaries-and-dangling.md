---
title: Temporary Lifetime and Dangling
summary: When temporaries die, the exact rules of lifetime extension and the many ways it silently fails, and the dangling bugs experts hunt for in string_view, span, ranges, lambdas and containers of views.
---

## The default: temporaries die at the semicolon

A materialized temporary lives until the end of the **full-expression** that created it (roughly: up to the
`;`, or the end of an `if`/`while` condition), and temporaries die in reverse order of creation. That is
long enough for everything inside the expression:

```cpp
std::cout << (a + b).size();          // the temporary string lives until the ';'
process(std::string("x").c_str());    // the pointer is valid for the whole call
```

There is exactly one everyday way to make a temporary live longer: **bind it to a reference**. And that is
where the traps are.

## Lifetime extension: the exact rules

When a reference is bound to a temporary (or to a subobject of one), the temporary's lifetime is extended
to the lifetime of the reference. The reference can be `const T&`, `T&&` or `auto&&`. "Bound to a
temporary" is meant very literally: the initializer must be one of

- the prvalue itself (materialized to bind): `const std::string& r = make();`
- a member access on it: `const std::string& n = make().name;` (the **whole** object is extended)
- an array subscript on an array temporary, or `.*` with a data member pointer,
- one of the above in parentheses, behind a cast to a reference type (`static_cast<const T&>(...)`,
  `const_cast`), as either branch of a `?:` that yields a glvalue, or as the right operand of a comma.

Anything else, in particular **any function call**, breaks the chain. The function returns a reference,
and the compiler has no idea it points into the temporary:

```cpp run
#include <iostream>
#include <string>

struct Noisy {
    std::string name;
    explicit Noisy(std::string n) : name(std::move(n)) { std::cout << "  make " << name << '\n'; }
    ~Noisy() { std::cout << "  kill " << name << '\n'; }
    const std::string& get_name() const { return name; }
};
Noisy make(const char* n) { return Noisy(n); }

int main() {
    std::cout << "1: plain temporary\n";
    make("t1");
    std::cout << "2: bound to const&\n";
    const Noisy& a = make("t2");
    std::cout << "3: bound through a data member\n";
    const std::string& n = make("t3").name;
    std::cout << "4: through a member function: NOT extended\n";
    std::size_t len = make("t4").get_name().size();   // fine: used within the full-expression
    std::cout << "5: auto&& and a ternary of prvalues\n";
    auto&& c = true ? make("t5") : make("t6");
    std::cout << "end of main: " << a.name << ' ' << n << ' ' << len << ' ' << c.name << '\n';
}
```

```output
1: plain temporary
  make t1
  kill t1
2: bound to const&
  make t2
3: bound through a data member
  make t3
4: through a member function: NOT extended
  make t4
  kill t4
5: auto&& and a ternary of prvalues
  make t5
end of main: t2 t3 2 t5
  kill t5
  kill t3
  kill t2
```

Case 4 is safe only because the result is used inside the same full-expression. Binding it to a reference
would dangle:

```cpp
const std::string& bad = make("t4").get_name();   // 'make' dies at the ';'
std::cout << bad;                                 // undefined behavior: reads a destroyed string
```

GCC 13+ warns about many such cases (`-Wdangling-reference` is part of `-Wall`):

```
warning: possibly dangling reference to a temporary [-Wdangling-reference]
note: the temporary was destroyed at the end of the full expression 'make("t4").Noisy::get_name()'
```

but it is a heuristic: it misses plenty and occasionally warns about correct code. Don't rely on it.

### The classic traps

```cpp
// 1. std::max/std::min/std::clamp return a reference to an argument
const std::string& m = std::max(std::string("a"), std::string("b"));    // dangles

// 2. A reference parameter bound to a temporary lives only for the call
const std::string& id(const std::string& s) { return s; }
const std::string& r = id("hello");                                     // dangles

// 3. Range-for over a member of a temporary (fixed in C++23, P2718)
for (int x : make_config().values()) { }   // values() returns a reference into the dead config

// 4. Getters on rvalues: optional, tuple, a builder...
const auto& v = load_optional().value();   // value() returns T& into the temporary optional

// 5. Reference members don't extend through constructors
struct Holder { const std::string& s; };
Holder h(std::string("x"));                // C++20 paren-init of an aggregate: dangles
Holder h2{std::string("x")};               // brace-init: extended (but fragile; avoid)
```

The C++23 range-for fix extends every temporary in the range initializer to the end of the loop. In
C++20, write `auto cfg = make_config(); for (int x : cfg.values())` instead.

## Views don't extend anything

`std::string_view`, `std::span`, iterators, pointers and range views are **not references**, so binding
one to a temporary never extends the temporary. They are cheap, non-owning handles, and handing one a
temporary is the most common dangling bug in modern C++:

```cpp
std::string_view sv = std::string("abc") + "def";   // the string dies at ';': sv dangles
std::string_view name() { std::string s = "x"; return s; }   // returns a view of a dead local
std::span<const int> sp = std::vector<int>{1, 2, 3};        // same with span

auto print_later(const std::string& s) {
    return [&s] { std::cout << s; };   // captures a reference; the caller may pass a temporary
}
auto f = print_later("temp");          // the lambda holds a reference to a dead string
```

The ranges library defends itself. Algorithms that return iterators detect a **temporary** range argument
and return `std::ranges::dangling` instead, a type with no operations at all:

```cpp compile-error
#include <algorithm>
#include <vector>

std::vector<int> make() { return {1, 2, 3}; }

int main() {
    auto it = std::ranges::find(make(), 2);   // it is std::ranges::dangling
    return *it;                               // error: no match for 'operator*'
}
```

A range type can opt out by specializing `std::ranges::enable_borrowed_range` (a `std::string_view` is a
borrowed range: its iterators point into memory the view doesn't own, so they survive the view). Range
**adaptors** handle temporaries differently: since C++20 (P2415), `std::vector<int>{1, 2, 3} |
std::views::reverse` moves the vector into an `owning_view`, so the pipeline owns its data.

### Containers of views and reallocation

A subtle one: keeping `string_view`s into strings that live in a `std::vector<std::string>`. When the
vector grows it **moves** its strings to new storage. A long string's move steals its heap buffer, so the
characters stay put and the view survives. A **short** string is stored inside the `std::string` object
itself (the *small string optimization*, typically up to 15 characters), so moving it copies the
characters into the new object and the view now points into freed memory. The bug appears only for
short strings and only after a reallocation, which is why it survives testing.

Containers that never relocate their elements (`std::deque` when you only add at the ends, `std::list`,
or a vector of `std::unique_ptr<std::string>`) keep views valid.

## Designing APIs that don't dangle

- **Return owning types** (`std::string`, `std::vector`) from functions unless the result clearly points
  into an argument that outlives the call. Take `std::string_view` parameters, return `std::string`.
- **Delete rvalue overloads** for functions that return a view or reference into their argument:

  ```cpp
  std::string_view trim(const std::string& s);
  std::string_view trim(std::string&&) = delete;   // trim(make()) no longer compiles
  ```

- **Capture by value** in lambdas that escape the current scope (stored in a `std::function`, passed to a
  thread or a callback queue). `[&]` is only for lambdas used immediately.
- **Return a value from a getter called on an rvalue**, using ref-qualifiers (lesson 5): `std::optional`
  and `std::get` do this with `&&` overloads that return `T&&`, and well-designed builders return `T` by
  value.
- Use `-fsanitize=address` in tests: AddressSanitizer reports `stack-use-after-scope` and
  `heap-use-after-free` at the faulty line.

:::quiz
Which of these lines leave `r` dangling?

```cpp
struct S { std::string name; const std::string& get() const { return name; } };
S make();
```

- [ ] `const std::string& r = make().name;`
- [x] `const std::string& r = make().get();`
- [ ] `std::string&& r = std::string("a") + "b";`
- [x] `const std::string& r = std::max(std::string("a"), std::string("b"));`

Lifetime extension follows only the "direct" paths: the prvalue itself, member access, casts, parentheses
and `?:`. A call to `get()` or `std::max` returns a reference the compiler can't trace, so the temporaries
die at the `;`. `make().name` extends the whole `S`, and `std::string("a") + "b"` is a prvalue bound
directly to `r`.
:::

:::quiz
A program keeps `std::vector<std::string> words;` and `std::vector<std::string_view> views;`, pushing each
new word into `words` and a view of `words.back()` into `views`. When does reading `views[0]` go wrong?

- [ ] never: string_view keeps a pointer to the characters, and moving a string doesn't move them
- [ ] only if `words[0]` is longer than 15 characters
- [x] after `words` reallocates, if `words[0]` was short enough to live in the string's small buffer
- [ ] only after `words.clear()`

Reallocation moves each `std::string`. A heap-allocated buffer is stolen (the characters don't move), but
a short string stored inline is copied into the new object, and the old object, with the characters the
view points to, is destroyed.
:::

:::exercise First word, safely {easy}
Write `std::string_view first_word(const std::string& s)` that returns a view of the first word of `s`
(the characters before the first space, or the whole string if there is no space). The result points
into `s`, so calling it with a temporary would dangle: add a **deleted** overload taking
`std::string&&` so that `first_word(std::string("x y"))` doesn't compile.

**Input:** several lines of text. **Output:** for each line, `[WORD]` where `WORD` is its first word
(empty for an empty line or a line that starts with a space).

```cpp starter
#include <iostream>
#include <string>
#include <string_view>

std::string_view first_word(const std::string& s) {
    return s;   // TODO
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << '[' << first_word(line) << "]\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <string_view>

std::string_view first_word(const std::string& s) {
    std::string_view v = s;
    return v.substr(0, v.find(' '));   // npos means "to the end"
}
std::string_view first_word(std::string&&) = delete;

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << '[' << first_word(line) << "]\n";
    }
}
```

```hint
`std::string_view::find` returns `npos` when there is no space, and `substr(0, npos)` means "everything",
so `v.substr(0, v.find(' '))` covers both cases.
```

```hint
A deleted function still takes part in overload resolution. `first_word(std::string&&) = delete;` is the
better match for rvalues, and selecting it is a compile error.
```

```stdin
hello world
single
```

```expected
[hello]
[single]
```

```stdin
 leading space

two  spaces here
```

```expected hidden
[]
[]
[two]
```

```checks
must first_word\s*\(\s*std::string\s*&&\s*\w*\s*\)\s*=\s*delete :: Delete the std::string&& overload.
must string_view :: Return a std::string_view.
```
:::

:::exercise Longer, without dangling {medium}
`std::max` returns a reference to one of its arguments, which dangles when an argument is a temporary.
Write a safer `pick_longer(a, b)` for `std::string` arguments:

- if **both** arguments are lvalues, return a `const std::string&` to the longer one (no copy);
- if **either** argument is an rvalue, return a `std::string` **by value**, moving from the chosen
  argument when it is an rvalue.

On a tie, pick `a`. Constrain both parameters to `std::string` (after removing references and `const`).

`main` (given) reads lines `MODE A B`. `MODE` is two letters, `l` or `r`, saying whether `a` and `b` are
passed as lvalues or as temporaries. It prints the result and whether `pick_longer` returned a
reference.

**Output:** `RESULT (ref)` or `RESULT (value)` per line.

```cpp starter
#include <iostream>
#include <string>
#include <type_traits>
#include <utility>

template <typename A, typename B>
std::string pick_longer(A&& a, B&& b) {
    return a.size() >= b.size() ? a : b;
}

template <typename R>
void show(R&& r) {
    std::cout << r << (std::is_reference_v<R> && std::is_lvalue_reference_v<R> ? " (ref)" : " (value)") << '\n';
}

int main() {
    std::string mode, a, b;
    while (std::cin >> mode >> a >> b) {
        if (mode == "ll") show<decltype(pick_longer(a, b))>(pick_longer(a, b));
        else if (mode == "lr") show<decltype(pick_longer(a, std::string(b)))>(pick_longer(a, std::string(b)));
        else if (mode == "rl") show<decltype(pick_longer(std::string(a), b))>(pick_longer(std::string(a), b));
        else show<decltype(pick_longer(std::string(a), std::string(b)))>(pick_longer(std::string(a), std::string(b)));
    }
}
```

```cpp solution
#include <concepts>
#include <iostream>
#include <string>
#include <type_traits>
#include <utility>

template <typename T>
concept StringArg = std::same_as<std::remove_cvref_t<T>, std::string>;

template <StringArg A, StringArg B>
decltype(auto) pick_longer(A&& a, B&& b) {
    if constexpr (std::is_lvalue_reference_v<A> && std::is_lvalue_reference_v<B>) {
        const std::string& x = a;
        const std::string& y = b;
        return (x.size() >= y.size() ? x : y);   // lvalue of type const std::string: returns a reference
    } else {
        if (a.size() >= b.size()) return std::string(std::forward<A>(a));
        return std::string(std::forward<B>(b));
    }
}

template <typename R>
void show(R&& r) {
    std::cout << r << (std::is_reference_v<R> && std::is_lvalue_reference_v<R> ? " (ref)" : " (value)") << '\n';
}

int main() {
    std::string mode, a, b;
    while (std::cin >> mode >> a >> b) {
        if (mode == "ll") show<decltype(pick_longer(a, b))>(pick_longer(a, b));
        else if (mode == "lr") show<decltype(pick_longer(a, std::string(b)))>(pick_longer(a, std::string(b)));
        else if (mode == "rl") show<decltype(pick_longer(std::string(a), b))>(pick_longer(std::string(a), b));
        else show<decltype(pick_longer(std::string(a), std::string(b)))>(pick_longer(std::string(a), std::string(b)));
    }
}
```

```hint
With forwarding references `A&& a`, `A` is deduced as `std::string&` (or `const std::string&`) for an
lvalue argument and as plain `std::string` for an rvalue. `std::is_lvalue_reference_v<A>` tells you which.
```

```hint
Use `decltype(auto)` and `if constexpr`, so each branch can have its own return type. In the lvalue branch,
`return (cond ? x : y);` with two `const std::string&` lvalues returns `const std::string&`. In the other
branch, return `std::string(std::forward<A>(a))`.
```

```stdin
ll apple fig
lr fig apple
```

```expected
apple (ref)
apple (value)
```

```stdin
rl kiwi plum
rr a bb
ll same size
lr x y
```

```expected hidden
kiwi (value)
bb (value)
same (ref)
x (value)
```

```stdin
rr longest short
ll a z
```

```expected hidden
longest (value)
a (ref)
```

```checks
must if\s+constexpr :: Choose the return kind with if constexpr.
must std::forward :: Forward rvalue arguments so they are moved, not copied.
```
:::

:::exercise Interned strings {hard}
A **string pool** (interning) stores one copy of each distinct string and hands out `std::string_view`s
into its storage. Code then compares and hashes cheap views instead of strings. The catch: the views must
stay valid while the pool keeps growing.

Write a class `StringPool` with:

- `std::string_view intern(std::string_view s)`: if an equal string is already in the pool, return a
  view of the **pooled** copy; otherwise store a copy and return a view of it.
- `std::size_t id(std::string_view s) const`: the 0-based index of the pooled string equal to `s`, in
  order of first insertion (only called for interned strings).
- `std::size_t size() const`: the number of distinct strings.

`main` (given) keeps **every** view `intern` returned, in order, and runs commands:

| Command | Prints |
| --- | --- |
| `intern WORD` | `WORD#ID` |
| `same I J` | `yes` if held views `I` and `J` point to the **same characters** (`.data()` equal), else `no` |
| `dump` | all held views separated by single spaces, or `(none)` |
| `size` | the pool size |

Note that `main` reads each word into the **same** `std::string` variable, so the pool must store copies.
Hidden tests intern many short strings, which makes a naive storage reallocate.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

class StringPool {
public:
    std::string_view intern(std::string_view s) { return s; }
    std::size_t id(std::string_view) const { return 0; }
    std::size_t size() const { return 0; }
};

int main() {
    StringPool pool;
    std::vector<std::string_view> held;
    std::string cmd, word;
    while (std::cin >> cmd) {
        if (cmd == "intern") {
            std::cin >> word;
            held.push_back(pool.intern(word));
            std::cout << word << '#' << pool.id(held.back()) << '\n';
        } else if (cmd == "same") {
            std::size_t i, j;
            std::cin >> i >> j;
            std::cout << (held[i].data() == held[j].data() ? "yes" : "no") << '\n';
        } else if (cmd == "dump") {
            if (held.empty()) std::cout << "(none)";
            for (std::size_t i = 0; i < held.size(); ++i) std::cout << (i ? " " : "") << held[i];
            std::cout << '\n';
        } else if (cmd == "size") {
            std::cout << pool.size() << '\n';
        }
    }
}
```

```cpp solution
#include <cstddef>
#include <deque>
#include <iostream>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

class StringPool {
    std::deque<std::string> storage_;                        // push_back never relocates elements
    std::unordered_map<std::string_view, std::size_t> index_; // keys view into storage_
public:
    std::string_view intern(std::string_view s) {
        if (auto it = index_.find(s); it != index_.end()) return it->first;
        const std::string& stored = storage_.emplace_back(s);
        std::string_view v = stored;
        index_.emplace(v, storage_.size() - 1);
        return v;
    }
    std::size_t id(std::string_view s) const { return index_.at(s); }
    std::size_t size() const { return storage_.size(); }
};

int main() {
    StringPool pool;
    std::vector<std::string_view> held;
    std::string cmd, word;
    while (std::cin >> cmd) {
        if (cmd == "intern") {
            std::cin >> word;
            held.push_back(pool.intern(word));
            std::cout << word << '#' << pool.id(held.back()) << '\n';
        } else if (cmd == "same") {
            std::size_t i, j;
            std::cin >> i >> j;
            std::cout << (held[i].data() == held[j].data() ? "yes" : "no") << '\n';
        } else if (cmd == "dump") {
            if (held.empty()) std::cout << "(none)";
            for (std::size_t i = 0; i < held.size(); ++i) std::cout << (i ? " " : "") << held[i];
            std::cout << '\n';
        } else if (cmd == "size") {
            std::cout << pool.size() << '\n';
        }
    }
}
```

```hint
Returning `s` itself hands out a view of `main`'s `word`, which is overwritten by the next command. The
pool must own a copy of every distinct string.
```

```hint
`std::vector<std::string>` storage breaks the views of short strings when it reallocates (small string
optimization). Use a container whose `push_back` never moves existing elements, such as `std::deque`.
```

```hint
For lookups, an `std::unordered_map<std::string_view, std::size_t>` whose keys are views **into your own
storage** works well: the keys stay valid exactly as long as the pooled strings.
```

```stdin
intern red
intern green
intern red
same 0 2
same 0 1
size
dump
```

```expected
red#0
green#1
red#0
yes
no
2
red green red
```

```stdin
dump
size
```

```expected hidden
(none)
0
```

```stdin
intern a
intern b
intern c
intern d
intern e
intern f
intern g
intern h
intern i
intern j
intern k
intern l
intern m
intern n
intern o
intern p
intern q
intern r
intern s
intern t
intern u
intern v
intern w
intern x
intern y
intern z
intern a
intern zz
intern yy
intern xx
intern ww
intern vv
intern uu
intern tt
intern a
same 0 26
same 0 34
same 25 27
size
dump
```

```expected hidden
a#0
b#1
c#2
d#3
e#4
f#5
g#6
h#7
i#8
j#9
k#10
l#11
m#12
n#13
o#14
p#15
q#16
r#17
s#18
t#19
u#20
v#21
w#22
x#23
y#24
z#25
a#0
zz#26
yy#27
xx#28
ww#29
vv#30
uu#31
tt#32
a#0
yes
yes
no
33
a b c d e f g h i j k l m n o p q r s t u v w x y z a zz yy xx ww vv uu tt a
```

```checks
mustnot std::vector\s*<\s*std::string\s*> :: A vector of strings relocates short strings when it grows; pick storage that never moves them.
```
:::
