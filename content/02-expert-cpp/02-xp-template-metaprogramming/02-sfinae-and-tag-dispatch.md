---
title: SFINAE, Detection and Tag Dispatch
summary: How substitution failure removes overloads (and when it is a hard error instead), enable_if placements, expression SFINAE with declval, the void_t detection idiom, tag dispatch, priority tags, and choosing between overloading and if constexpr.
---

## Substitution failure is not an error

When you call a function template, the compiler first **deduces** the template arguments, then
**substitutes** them into the function's *declaration* (its return type, parameter types and template
parameter list). If substitution produces an invalid type or expression, that template is simply removed
from the set of candidates. No error is reported unless no candidate is left. This rule has an acronym:
**SFINAE**, "substitution failure is not an error".

```cpp run
#include <iostream>
#include <string>
#include <vector>

// Viable only if T has a nested type 'value_type'.
template <typename T>
typename T::value_type first_or_default(const T& c) {
    return c.empty() ? typename T::value_type{} : *c.begin();
}

// The catch-all: a C variadic parameter is the worst possible match, so it only wins when alone.
int first_or_default(...) { return -1; }

int main() {
    std::vector<int> v = {7, 8};
    std::string s = "hey";
    std::cout << first_or_default(v) << ' ' << first_or_default(s) << ' ' << first_or_default(3.5) << '\n';
}
```

```output
7 h -1
```

For `double`, substituting `T = double` into the return type `typename T::value_type` fails, so the
template quietly disappears and `first_or_default(...)` is the only candidate left.

### Only the immediate context counts

SFINAE applies only to failures in the **immediate context** of the substitution: the declaration
itself. Errors that occur while instantiating something else, such as the function **body**, a class
template's members, or a default member initializer, are hard errors. A deduced return type (`auto`) is
a trap: to know the return type, the compiler must instantiate the body.

```cpp compile-error
#include <iostream>

template <typename T>
auto size_of(const T& t) { return t.size(); }   // return type needs the body

void size_of(...) { std::cout << "no size\n"; }

int main() {
    size_of(42);   // error: request for member 'size' in 't', which is of non-class type 'const int'
}
```

Writing the return type as `-> decltype(t.size())` moves the expression into the declaration, and the
overload becomes SFINAE-friendly again. This is called **expression SFINAE**:

```cpp
template <typename T>
auto size_of(const T& t) -> decltype(t.size()) { return t.size(); }   // fails softly for int
```

## Where to put `enable_if`

`std::enable_if_t<cond, T>` is `T` when `cond` is true and **ill-formed** otherwise, which turns any
boolean trait into a SFINAE condition. There are three places to put it:

```cpp run
#include <iostream>
#include <type_traits>

// 1. In the return type.
template <typename T>
std::enable_if_t<std::is_integral_v<T>, T> twice(T x) { return x * 2; }

// 2. As an extra, defaulted template parameter. Use the "= 0" form, see below.
template <typename T, std::enable_if_t<std::is_floating_point_v<T>, int> = 0>
T twice(T x) { return x + x; }

// 3. As an extra function parameter with a default argument (works for constructors too, which
//    have no return type, but changes the function's signature).
template <typename T>
T half(T x, std::enable_if_t<std::is_arithmetic_v<T>>* = nullptr) { return x / 2; }

int main() {
    std::cout << twice(21) << ' ' << twice(1.25) << ' ' << half(9) << ' ' << half(9.0) << '\n';
}
```

```output
42 2.5 4 4.5
```

> **Pitfall:** the classic mistake is `template <class T, class = std::enable_if_t<A<T>>>` on one
> overload and `template <class T, class = std::enable_if_t<B<T>>>` on another. Default template
> arguments are not part of a function template's signature, so these two declare **the same template
> twice** and the compiler complains about a redefinition. `std::enable_if_t<cond, int> = 0` makes the
> condition part of the parameter's **type**, so the two templates are different.

`std::declval<T>()` (from `<utility>`) is the other key tool. It "produces" a `T&&` in unevaluated
contexts (`decltype`, `sizeof`, `noexcept`), so you can ask questions like "is `a + b` valid for these
types?" without needing a constructor:

```cpp
template <class A, class B>
using sum_t = decltype(std::declval<A>() + std::declval<B>());   // the type of a + b
```

## The detection idiom: `void_t`

C++17's `std::void_t<Ts...>` is `void` for any valid types `Ts`, and ill-formed if any of them is invalid.
Combined with a partial specialization, it turns "does this expression compile?" into a trait:

```cpp run
#include <iostream>
#include <list>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

// Primary: "no". The second parameter defaults to void.
template <typename T, typename = void>
struct has_push_back : std::false_type {};

// Specialization: matches only if the expression is valid, in which case void_t<...> is void,
// identical to the default argument, so this more specialized version is chosen.
template <typename T>
struct has_push_back<T, std::void_t<decltype(std::declval<T&>().push_back(
                            std::declval<typename T::value_type>()))>> : std::true_type {};

template <typename T>
constexpr bool has_push_back_v = has_push_back<T>::value;

struct Nope {};

int main() {
    std::cout << std::boolalpha << has_push_back_v<std::vector<int>> << ' '
              << has_push_back_v<std::list<std::string>> << ' ' << has_push_back_v<int> << ' '
              << has_push_back_v<Nope> << '\n';
}
```

```output
true true false false
```

Read it as: "use the specialization if `void_t<...>` can be formed". If the expression inside is invalid,
the specialization's arguments fail to substitute (SFINAE, in a partial specialization this time), and
the primary template's `false_type` remains.

### A reusable detector

Writing that pattern for every question is repetitive. The Library Fundamentals TS has `is_detected`,
which takes the question as an alias template. It is short enough to write yourself:

```cpp
template <class AlwaysVoid, template <class...> class Op, class... Args>
struct detector : std::false_type {};

template <template <class...> class Op, class... Args>
struct detector<std::void_t<Op<Args...>>, Op, Args...> : std::true_type {};

template <template <class...> class Op, class... Args>
constexpr bool is_detected_v = detector<void, Op, Args...>::value;

// Questions are alias templates:
template <class T> using size_member_t = decltype(std::declval<const T&>().size());
template <class T> using stream_out_t = decltype(std::declval<std::ostream&>() << std::declval<const T&>());

static_assert(is_detected_v<size_member_t, std::string>);
static_assert(!is_detected_v<stream_out_t, std::vector<int>>);
```

In C++20, a `requires` expression (lesson 4) answers the same questions more readably:
`requires (const T& t) { t.size(); }`. You still need SFINAE to read pre-C++20 code, almost all of the
standard library's implementation, and code that must support older compilers.

## Tag dispatch

**Tag dispatch** selects an implementation by passing an empty "tag" object as an extra argument, and
letting ordinary overload resolution choose. The standard library's iterator categories are tags arranged
in an inheritance hierarchy:

```
input_iterator_tag  <-  forward_iterator_tag  <-  bidirectional_iterator_tag  <-  random_access_iterator_tag
```

Because a derived-to-base conversion is a worse match than an exact match, an overload for
`forward_iterator_tag` also catches bidirectional and random access iterators, unless a more specific
overload exists. The exercise below implements `std::advance` this way.

Tags can also be `std::true_type`/`std::false_type`, turning any trait into a dispatch decision:

```cpp run
#include <cstring>
#include <iostream>
#include <string>
#include <type_traits>

template <typename T>
void copy_n_impl(const T* src, T* dst, std::size_t n, std::true_type /*trivially copyable*/) {
    std::cout << "memcpy path\n";
    std::memcpy(dst, src, n * sizeof(T));
}

template <typename T>
void copy_n_impl(const T* src, T* dst, std::size_t n, std::false_type) {
    std::cout << "element-wise path\n";
    for (std::size_t i = 0; i < n; ++i) dst[i] = src[i];
}

template <typename T>
void copy_n(const T* src, T* dst, std::size_t n) {
    copy_n_impl(src, dst, n, std::is_trivially_copyable<T>{});   // an object of true_type or false_type
}

int main() {
    int a[3] = {1, 2, 3}, b[3];
    std::string s[2] = {"x", "y"}, t[2];
    copy_n(a, b, 3);
    copy_n(s, t, 2);
    std::cout << b[2] << t[1] << '\n';
}
```

```output
memcpy path
element-wise path
3y
```

### Priority tags: "try this first, then that"

When several overloads could all be viable, you sometimes want an **order of preference**: use a member
`to_string()` if there is one, otherwise `operator<<`, otherwise a fallback. A chain of tag types that
inherit from each other encodes the priority, because a conversion to a *closer* base is a better match:

```cpp
template <int N> struct priority : priority<N - 1> {};
template <>      struct priority<0> {};

template <class T>   // best: picked first if viable
auto fmt(const T& x, priority<2>) -> decltype(x.to_string()) { return x.to_string(); }

template <class T>   // next
auto fmt(const T& x, priority<1>) -> decltype(std::declval<std::ostream&>() << x, std::string()) { ... }

template <class T>   // always viable fallback
std::string fmt(const T&, priority<0>) { return "<?>"; }

template <class T> std::string format(const T& x) { return fmt(x, priority<2>{}); }
```

`priority<2>{}` matches the first overload exactly, the second through one derived-to-base conversion,
the third through two. Overloads removed by SFINAE simply drop out of the ranking. Note the comma inside
`decltype(expr, std::string())`: it checks `expr` but makes the return type `std::string`.

## Overloading or `if constexpr`?

Both can select code by type. They have different strengths:

| | overloading / tag dispatch / SFINAE | `if constexpr` |
| --- | --- | --- |
| readability | logic spread over several functions | one function, top to bottom |
| extensibility | **open**: users add overloads (and ADL finds them) | **closed**: edit the function to add a case |
| different return types per case | yes | yes, with `auto` (only one branch is instantiated) |
| affects overload resolution | yes: can make a function *not exist* for some types | no: the function always exists |
| compile-time cost | more instantiations and overload sets | usually less |

A good rule: use `if constexpr` **inside** an implementation for closed sets of cases, and overloading
(or concepts) at **API boundaries**, where whether a function exists for a type should be visible to
callers and other templates.

:::quiz
Which function templates are removed by SFINAE (rather than causing a hard error) when called with an
`int` argument?

- [x] `template <class T> typename T::type f(T);`
- [x] `template <class T> auto f(T t) -> decltype(t.size());`
- [ ] `template <class T> auto f(T t) { return t.size(); }`
- [ ] `template <class T> void f(T t) { t.size(); }`

The first two fail during substitution into the **declaration**. The last two have valid declarations
for `int`; the problem is in the body. With a deduced return type, the body is instantiated during
overload resolution, giving a hard error; with `void`, the function is chosen and its body fails later.
:::

:::quiz
Why are these two overloads an error?

```cpp
template <class T, class = std::enable_if_t<std::is_integral_v<T>>> void g(T);
template <class T, class = std::enable_if_t<std::is_pointer_v<T>>>  void g(T);
```

- [ ] `enable_if_t` can't be used as a default template argument
- [x] default template arguments aren't part of the signature, so both declare the same template
- [ ] a type can't be both integral and a pointer, so the second is unreachable
- [ ] SFINAE doesn't work with class template parameters

Both are `template <class, class> void g(T)`: the same function template, declared twice with different
defaults, which is a redefinition. Use `std::enable_if_t<cond, int> = 0`, which puts the condition into
the template parameter's type.
:::

:::exercise Detect a size {easy}
Write the trait `has_size<T>` (with `has_size_v`) using the `void_t` detection idiom: it is true when an
expression `t.size()` is valid for a `const T& t`. Then write `describe(const T& x)` that prints
`has size N` when `T` has a `size()` member function and `no size` otherwise (use `if constexpr`).

Careful: `Box` below has a **data member** named `size`, not a function.

`main` (given) reads commands: `vec N x1..xN`, `str WORD`, `int X`, `bag N` (a `Bag` reporting size `N`)
and `box N`, and calls `describe` on the corresponding object.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

struct Bag { std::size_t n; std::size_t size() const { return n; } };
struct Box { std::size_t size; };

template <typename T, typename = void>
struct has_size : std::false_type {};

template <typename T>
constexpr bool has_size_v = has_size<T>::value;

template <typename T>
void describe(const T&) {
    std::cout << "no size\n";
}

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "vec") {
            int n;
            std::cin >> n;
            std::vector<int> v(n);
            for (int& x : v) std::cin >> x;
            describe(v);
        } else if (cmd == "str") {
            std::string s;
            std::cin >> s;
            describe(s);
        } else if (cmd == "int") {
            int x;
            std::cin >> x;
            describe(x);
        } else if (cmd == "bag") {
            Bag b{};
            std::cin >> b.n;
            describe(b);
        } else if (cmd == "box") {
            Box b{};
            std::cin >> b.size;
            describe(b);
        }
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

struct Bag { std::size_t n; std::size_t size() const { return n; } };
struct Box { std::size_t size; };

template <typename T, typename = void>
struct has_size : std::false_type {};

template <typename T>
struct has_size<T, std::void_t<decltype(std::declval<const T&>().size())>> : std::true_type {};

template <typename T>
constexpr bool has_size_v = has_size<T>::value;

template <typename T>
void describe(const T& x) {
    if constexpr (has_size_v<T>) std::cout << "has size " << x.size() << '\n';
    else std::cout << "no size\n";
}

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "vec") {
            int n;
            std::cin >> n;
            std::vector<int> v(n);
            for (int& x : v) std::cin >> x;
            describe(v);
        } else if (cmd == "str") {
            std::string s;
            std::cin >> s;
            describe(s);
        } else if (cmd == "int") {
            int x;
            std::cin >> x;
            describe(x);
        } else if (cmd == "bag") {
            Bag b{};
            std::cin >> b.n;
            describe(b);
        } else if (cmd == "box") {
            Box b{};
            std::cin >> b.size;
            describe(b);
        }
    }
}
```

```hint
The specialization is `template <typename T> struct has_size<T, std::void_t<decltype(...)>> :
std::true_type {};` with the expression `std::declval<const T&>().size()` inside the `decltype`.
```

```hint
For `Box`, `b.size()` tries to call an `std::size_t`, which is invalid, so the detection correctly says
"no". In `describe`, `if constexpr` keeps `x.size()` from being instantiated for types without it.
```

```stdin
vec 3 1 2 3
str hello
int 42
```

```expected
has size 3
has size 5
no size
```

```stdin
bag 17
box 9
vec 0
str x
```

```expected hidden
has size 17
no size
has size 0
has size 1
```

```checks
must void_t :: Use the void_t detection idiom.
mustnot \brequires\b|\bconcept\b :: Solve this one with SFINAE, not concepts.
```
:::

:::exercise Advance by tag {medium}
Implement `my_advance(it, n)` like `std::advance`, using **tag dispatch** on
`std::iterator_traits<It>::iterator_category`. Write three implementation overloads that print which
strategy they used, then do the work:

- random access iterators: print `jump` and do `it += n`;
- bidirectional iterators: print `walk` and step with `++` or `--` (so `n` may be negative);
- input and forward iterators: print `walk-forward` and step with `++` (`n` is never negative for them).

`main` (given) reads lines `CONTAINER SIZE N`, fills a `std::vector`, `std::list` or `std::forward_list`
with `0, 1, ..., SIZE-1`, advances an iterator by `N` (from `begin()`, or from `end()` when `N` is
negative) and prints the element it lands on.

**Output:** the strategy line, then `-> VALUE`.

```cpp starter
#include <forward_list>
#include <iostream>
#include <iterator>
#include <list>
#include <numeric>
#include <string>
#include <vector>

template <typename It>
void my_advance(It& it, long n) {
    std::cout << "walk-forward\n";
    while (n-- > 0) ++it;
}

template <typename C>
void run(C& c, long n) {
    auto it = n >= 0 ? c.begin() : c.end();
    my_advance(it, n);
    std::cout << "-> " << *it << '\n';
}

int main() {
    std::string kind;
    int size;
    long n;
    while (std::cin >> kind >> size >> n) {
        if (kind == "vector") {
            std::vector<int> c(size);
            std::iota(c.begin(), c.end(), 0);
            run(c, n);
        } else if (kind == "list") {
            std::list<int> c(size);
            std::iota(c.begin(), c.end(), 0);
            run(c, n);
        } else {
            std::forward_list<int> c(size);
            std::iota(c.begin(), c.end(), 0);
            auto it = c.begin();
            my_advance(it, n);
            std::cout << "-> " << *it << '\n';
        }
    }
}
```

```cpp solution
#include <forward_list>
#include <iostream>
#include <iterator>
#include <list>
#include <numeric>
#include <string>
#include <vector>

template <typename It>
void advance_impl(It& it, long n, std::input_iterator_tag) {
    std::cout << "walk-forward\n";
    while (n-- > 0) ++it;
}

template <typename It>
void advance_impl(It& it, long n, std::bidirectional_iterator_tag) {
    std::cout << "walk\n";
    if (n >= 0) while (n-- > 0) ++it;
    else while (n++ < 0) --it;
}

template <typename It>
void advance_impl(It& it, long n, std::random_access_iterator_tag) {
    std::cout << "jump\n";
    it += n;
}

template <typename It>
void my_advance(It& it, long n) {
    advance_impl(it, n, typename std::iterator_traits<It>::iterator_category{});
}

template <typename C>
void run(C& c, long n) {
    auto it = n >= 0 ? c.begin() : c.end();
    my_advance(it, n);
    std::cout << "-> " << *it << '\n';
}

int main() {
    std::string kind;
    int size;
    long n;
    while (std::cin >> kind >> size >> n) {
        if (kind == "vector") {
            std::vector<int> c(size);
            std::iota(c.begin(), c.end(), 0);
            run(c, n);
        } else if (kind == "list") {
            std::list<int> c(size);
            std::iota(c.begin(), c.end(), 0);
            run(c, n);
        } else {
            std::forward_list<int> c(size);
            std::iota(c.begin(), c.end(), 0);
            auto it = c.begin();
            my_advance(it, n);
            std::cout << "-> " << *it << '\n';
        }
    }
}
```

```hint
Write `advance_impl(It&, long, std::input_iterator_tag)`, `..., std::bidirectional_iterator_tag)` and
`..., std::random_access_iterator_tag)`, then call
`advance_impl(it, n, typename std::iterator_traits<It>::iterator_category{})`.
```

```hint
A `std::forward_list` iterator's tag is `forward_iterator_tag`. There's no overload for it, but it
derives from `input_iterator_tag`, so that overload is chosen.
```

```stdin
vector 10 3
list 10 4
forward 10 5
```

```expected
jump
-> 3
walk
-> 4
walk-forward
-> 5
```

```stdin
vector 10 -1
list 6 -6
list 6 0
forward 3 2
vector 5 0
```

```expected hidden
jump
-> 9
walk
-> 0
walk
-> 0
walk-forward
-> 2
jump
-> 0
```

```checks
must iterator_category :: Dispatch on std::iterator_traits<It>::iterator_category.
must random_access_iterator_tag :: Add an overload for random access iterators.
mustnot if\s+constexpr|\brequires\b :: Use tag dispatch (overloads), not if constexpr or concepts.
```
:::

:::exercise Best available formatter {hard}
Write `std::string format(const T& x)` that converts a value to text using the **best available** of
these, in order of preference:

1. a member function `x.to_string()`;
2. `std::to_string(x)`;
3. `os << x` for a `std::ostringstream os`;
4. otherwise the text `<?>`.

Implement it with **priority tags** and **expression SFINAE** (no `if constexpr`, no concepts): one
overload per strategy, each removed by SFINAE when its expression is invalid.

`main` (given) reads commands and prints `format(value)` for each. The types involved: `int`, `double`,
`char`, `std::string`, `Point` (has `to_string()`), `Celsius` (has an `operator<<`), `Both` (has both
`to_string()` and `operator<<`), and `std::vector<int>` (none of them). Watch out: `std::to_string` has no
overload for `char`, but `char` **promotes** to `int`, so strategy 2 applies, and a `std::string` has no
`std::to_string` overload at all.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Point {
    int x, y;
    std::string to_string() const { return "(" + std::to_string(x) + ", " + std::to_string(y) + ")"; }
};
struct Celsius {
    double deg;
    friend std::ostream& operator<<(std::ostream& os, const Celsius& c) { return os << c.deg << " C"; }
};
struct Both {
    std::string to_string() const { return "member wins"; }
    friend std::ostream& operator<<(std::ostream& os, const Both&) { return os << "stream"; }
};

template <typename T>
std::string format(const T&) {
    return "<?>";
}

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "int") { int v; std::cin >> v; std::cout << format(v) << '\n'; }
        else if (cmd == "double") { double v; std::cin >> v; std::cout << format(v) << '\n'; }
        else if (cmd == "char") { char v; std::cin >> v; std::cout << format(v) << '\n'; }
        else if (cmd == "str") { std::string v; std::cin >> v; std::cout << format(v) << '\n'; }
        else if (cmd == "point") { Point p{}; std::cin >> p.x >> p.y; std::cout << format(p) << '\n'; }
        else if (cmd == "celsius") { Celsius c{}; std::cin >> c.deg; std::cout << format(c) << '\n'; }
        else if (cmd == "both") { std::cout << format(Both{}) << '\n'; }
        else if (cmd == "vec") { std::cout << format(std::vector<int>{1, 2}) << '\n'; }
    }
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Point {
    int x, y;
    std::string to_string() const { return "(" + std::to_string(x) + ", " + std::to_string(y) + ")"; }
};
struct Celsius {
    double deg;
    friend std::ostream& operator<<(std::ostream& os, const Celsius& c) { return os << c.deg << " C"; }
};
struct Both {
    std::string to_string() const { return "member wins"; }
    friend std::ostream& operator<<(std::ostream& os, const Both&) { return os << "stream"; }
};

template <int N> struct priority : priority<N - 1> {};
template <> struct priority<0> {};

template <typename T>
auto format_impl(const T& x, priority<3>) -> decltype(x.to_string(), std::string()) {
    return x.to_string();
}

template <typename T>
auto format_impl(const T& x, priority<2>) -> decltype(std::to_string(x), std::string()) {
    return std::to_string(x);
}

template <typename T>
auto format_impl(const T& x, priority<1>) -> decltype(std::declval<std::ostream&>() << x, std::string()) {
    std::ostringstream os;
    os << x;
    return os.str();
}

template <typename T>
std::string format_impl(const T&, priority<0>) {
    return "<?>";
}

template <typename T>
std::string format(const T& x) {
    return format_impl(x, priority<3>{});
}

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "int") { int v; std::cin >> v; std::cout << format(v) << '\n'; }
        else if (cmd == "double") { double v; std::cin >> v; std::cout << format(v) << '\n'; }
        else if (cmd == "char") { char v; std::cin >> v; std::cout << format(v) << '\n'; }
        else if (cmd == "str") { std::string v; std::cin >> v; std::cout << format(v) << '\n'; }
        else if (cmd == "point") { Point p{}; std::cin >> p.x >> p.y; std::cout << format(p) << '\n'; }
        else if (cmd == "celsius") { Celsius c{}; std::cin >> c.deg; std::cout << format(c) << '\n'; }
        else if (cmd == "both") { std::cout << format(Both{}) << '\n'; }
        else if (cmd == "vec") { std::cout << format(std::vector<int>{1, 2}) << '\n'; }
    }
}
```

```hint
Define `template <int N> struct priority : priority<N - 1> {};` and `template <> struct priority<0> {};`.
Call `format_impl(x, priority<3>{})`; the overload taking `priority<3>` is the best match if it survives
SFINAE, then `priority<2>`, and so on.
```

```hint
Put each strategy's expression in a trailing return type with the comma trick:
`-> decltype(x.to_string(), std::string())` is `std::string` when `x.to_string()` is valid, and a
substitution failure otherwise.
```

```hint
`std::to_string(2.5)` gives `2.500000`: it formats like `printf("%f")`. That's expected, because
`std::to_string` comes before `operator<<` in the order of preference.
```

```stdin
int 42
point 3 -4
celsius 21.5
vec
```

```expected
42
(3, -4)
21.5 C
<?>
```

```stdin
double 2.5
str hello
both
char A
```

```expected hidden
2.500000
hello
member wins
65
```

```stdin
int -7
celsius -40
point 0 0
both
vec
```

```expected hidden
-7
-40 C
(0, 0)
member wins
<?>
```

```checks
must decltype :: Use expression SFINAE (decltype in a trailing return type).
mustnot if\s+constexpr|\brequires\b|\bconcept\b :: Use priority tags and SFINAE, not if constexpr or concepts.
```
:::
