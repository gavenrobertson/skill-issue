---
title: std::variant, Overload Sets and function_ref
summary: Closed polymorphism with std::variant and std::visit, the overloaded-lambdas idiom, double dispatch, valueless variants, recursive variants, the expression problem, passing overload sets around, and a non-owning function_ref.
---

## Closed polymorphism

Virtual functions and type erasure are **open**: anyone can add a new type later. Often the set of types
is **closed** and known up front: a JSON value is null, a bool, a number, a string, an array or an
object, and nothing else. For closed sets, `std::variant<Ts...>` (C++17) is usually the better tool:

- the value is stored **inline** (the variant is as big as its largest alternative plus a small index):
  no heap allocation, no pointer chasing;
- it has **value semantics** out of the box: copy, compare, hash;
- `std::visit` dispatches on the active alternative with a jump table, and the compiler **checks that
  every alternative is handled**.

```cpp run
#include <iostream>
#include <numbers>
#include <string>
#include <variant>
#include <vector>

struct Circle { double r; };
struct Rect { double w, h; };
struct Triangle { double base, height; };

using Shape = std::variant<Circle, Rect, Triangle>;

// The "overloaded" idiom: inherit operator() from several lambdas.
template <class... Fs>
struct overloaded : Fs... {
    using Fs::operator()...;
};
// (C++17 also needed: template <class... Fs> overloaded(Fs...) -> overloaded<Fs...>;
//  C++20 deduces aggregate template arguments by itself.)

double area(const Shape& s) {
    return std::visit(overloaded{
        [](const Circle& c) { return std::numbers::pi * c.r * c.r; },
        [](const Rect& r) { return r.w * r.h; },
        [](const Triangle& t) { return t.base * t.height / 2; },
    }, s);
}

int main() {
    std::vector<Shape> shapes = {Circle{1}, Rect{2, 3}, Triangle{4, 5}};
    double total = 0;
    for (const Shape& s : shapes) total += area(s);
    std::cout << "total area " << total << '\n';

    Shape s = Rect{1, 1};
    std::cout << "index " << s.index() << ", holds Rect? " << std::holds_alternative<Rect>(s) << '\n';
    if (auto* r = std::get_if<Rect>(&s)) r->w = 10;     // pointer access: nullptr if not a Rect
    std::cout << "area " << area(s) << '\n';
    s = Circle{2};                                       // assigning switches the alternative
    try {
        std::get<Rect>(s);                               // throws: s holds a Circle
    } catch (const std::bad_variant_access&) {
        std::cout << "not a Rect any more\n";
    }
}
```

```output
total area 19.1416
index 1, holds Rect? 1
area 10
not a Rect any more
```

If you add `Hexagon` to the variant and forget to handle it in `area`, the `visit` call no longer
compiles: there's no `operator()` accepting a `Hexagon`. With a virtual hierarchy, forgetting to override
a pure virtual function is caught too, but forgetting to handle a new *operation* in a `dynamic_cast`
chain is not.

A **generic lambda** in the overload set acts as a catch-all: `[](const auto&) { return 0.0; }`. It
matches anything the more specific lambdas don't (an exact match beats a template). Use it deliberately:
it also silences the "you forgot a case" error.

## Visiting several variants: double dispatch

`std::visit` accepts **several** variants and calls the visitor with the active alternative of each. All
combinations are resolved at compile time, so an `N`-alternative variant visited together with an
`M`-alternative one generates an `N × M` table. This solves *double dispatch* (behavior depending on the
dynamic types of two objects) without the visitor-pattern boilerplate:

```cpp
using Body = std::variant<Asteroid, Ship, Station>;

std::string collide(const Body& a, const Body& b) {
    return std::visit(overloaded{
        [](const Asteroid&, const Asteroid&) { return "rocks bounce"; },
        [](const Ship&, const Asteroid&)     { return "ship damaged"; },
        [](const Asteroid&, const Ship&)     { return "ship damaged"; },
        [](const auto&, const auto&)         { return "nothing happens"; },   // all other pairs
    }, a, b);
}
```

## When a variant has no value

A variant always holds one of its alternatives, with one exception. If switching to a new alternative
throws *after* the old value was destroyed, the variant is left **valueless by exception**:
`valueless_by_exception()` is true, `index()` returns `std::variant_npos`, and `std::visit` throws
`std::bad_variant_access`.

```cpp run
#include <iostream>
#include <stdexcept>
#include <string>
#include <variant>

struct Boom {
    Boom() { throw std::runtime_error("constructor failed"); }
    Boom(Boom&&) {}   // a potentially-throwing move: the library cannot build aside and move in
};

int main() {
    std::variant<int, std::string, Boom> v = std::string("hello");
    try { v.emplace<Boom>(); } catch (const std::exception& e) { std::cout << "caught: " << e.what() << '\n'; }
    std::cout << std::boolalpha << v.valueless_by_exception() << ' ' << (v.index() == std::variant_npos) << '\n';
    try { std::visit([](auto&) {}, v); } catch (const std::bad_variant_access&) { std::cout << "visit threw bad_variant_access\n"; }
    v = 42;   // assigning a value repairs it
    std::cout << v.index() << '\n';
}
```

```output
caught: constructor failed
true true
visit threw bad_variant_access
0
```

Library implementations avoid this whenever they can: if the new alternative has a `noexcept` move
constructor, they construct it in a temporary first and only then replace the old value (with GCC, even
the `Boom` above wouldn't leave `v` valueless if its move constructor were `noexcept`). In practice,
valueless variants only appear with types whose move constructors can throw.

## Recursive variants

A variant can't contain itself directly (its size would be infinite), but it can contain a type that
holds it **indirectly**: through a `std::vector` (which may be instantiated with an incomplete element
type since C++17), or through a `std::unique_ptr` ("boxing"). Wrap the variant in a struct so the type
can refer to itself by name:

```cpp
struct Expr;
struct Num { double value; };
struct Add { std::unique_ptr<Expr> lhs, rhs; };
struct Mul { std::unique_ptr<Expr> lhs, rhs; };
struct Expr { std::variant<Num, Add, Mul> node; };

double eval(const Expr& e) {
    return std::visit(overloaded{
        [](const Num& n) { return n.value; },
        [](const Add& a) { return eval(*a.lhs) + eval(*a.rhs); },
        [](const Mul& m) { return eval(*m.lhs) * eval(*m.rhs); },
    }, e.node);
}
```

The challenges build a JSON-like value and an expression simplifier this way.

## The expression problem

Variants and virtual functions are each easy to extend in one direction and hard in the other:

| | add a new **type** | add a new **operation** |
| --- | --- | --- |
| class hierarchy (virtual functions) | easy: write a new derived class | hard: add a virtual to the base, update every class |
| `std::variant` + `std::visit` | hard: add an alternative, update every visitor (the compiler finds them) | easy: write a new visitor function |

This trade-off is known as the **expression problem**. Choose the design whose easy direction matches
how your code will grow: a GUI framework gets new widget types all the time (hierarchy); a compiler's AST
has a fixed set of node types but keeps gaining passes (variant).

## Overload sets aren't objects

An overloaded function name (or a function template) isn't a single entity, so it can't be passed to a
template parameter: the compiler doesn't know which overload you mean.

```cpp compile-error
#include <algorithm>
#include <cctype>
#include <iostream>
#include <string>

int main() {
    std::string s = "hello";
    std::transform(s.begin(), s.end(), s.begin(), std::toupper);   // error: no matching function for call to 'transform(...<unresolved overloaded function type>)'
    std::cout << s << '\n';
}
```

(`<iostream>` pulls in the `<locale>` overload `template <class C> C toupper(C, const std::locale&)`.)
The fix is to **wrap the overload set in a lambda**, which is a single object whose call operator does
overload resolution at the call site:

```cpp
std::transform(s.begin(), s.end(), s.begin(),
               [](unsigned char c) { return static_cast<char>(std::toupper(c)); });

// A general "lift" for any overload set:
#define LIFT(f) [](auto&&... args) -> decltype(auto) { return f(std::forward<decltype(args)>(args)...); }
std::visit(LIFT(print), some_variant);   // print is overloaded for each alternative
```

The `unsigned char` parameter also fixes a real bug: `std::toupper(int)` has undefined behavior for
negative values other than `EOF`, and plain `char` is signed on most platforms.

## `function_ref`: a non-owning callable reference

Many functions take a callback that they **only call during the call itself** (an algorithm, a visitor,
a "for each" API). `std::function` is the wrong parameter type for them: it may allocate, and it requires
copyable callables. A template parameter is free, but forces the function into a header and generates a
copy per callable type.

The middle ground is a **`function_ref`**: two pointers, one to the callable object (type-erased as
`void*`) and one to a small "trampoline" function that knows the real type. It never allocates and never
copies the callable. C++26 adds `std::function_ref`; in C++20 it's a dozen lines:

```cpp run
#include <iostream>
#include <memory>
#include <type_traits>
#include <utility>

template <class Sig> class FunctionRef;

template <class R, class... Args>
class FunctionRef<R(Args...)> {
    void* obj_;
    R (*call_)(void*, Args...);
public:
    template <class F>
        requires (!std::is_same_v<std::remove_cvref_t<F>, FunctionRef>) && std::is_invocable_r_v<R, F&, Args...>
    FunctionRef(F&& f) noexcept
        : obj_(const_cast<void*>(static_cast<const void*>(std::addressof(f)))),
          call_([](void* o, Args... args) -> R {
              return (*static_cast<std::remove_reference_t<F>*>(o))(std::forward<Args>(args)...);
          }) {}

    R operator()(Args... args) const { return call_(obj_, std::forward<Args>(args)...); }
};

// Not a template: one compiled function serves every callback.
void repeat(int n, FunctionRef<void(int)> f) {
    for (int i = 0; i < n; ++i) f(i);
}

int main() {
    int sum = 0;
    repeat(5, [&sum](int i) { sum += i; });
    std::cout << "sum " << sum << '\n';
    auto shout = [](int i) { std::cout << i << '!'; };
    repeat(3, shout);
    std::cout << '\n';
}
```

```output
sum 10
0!1!2!
```

The price of not owning is the same as for `std::string_view`: a `FunctionRef` must not outlive the
callable it refers to. As a **parameter** that's automatic (the argument lives until the call returns).
Stored in a variable or a member, `FunctionRef<void(int)> f = [](int) {};` dangles at the semicolon,
because the lambda was a temporary.

:::quiz
`std::variant<int, std::string> v = "hi";` Which alternative does `v` hold?

- [ ] `int`, because a string literal decays to a pointer, which converts to `bool` and then `int`
- [x] `std::string`
- [ ] it doesn't compile: `const char*` isn't one of the alternatives
- [ ] it's ambiguous

The converting constructor picks the alternative that the argument would initialize best, using
overload resolution with narrowing and `bool` conversions excluded since C++20 (P0608). `const char*` to
`std::string` is the only viable conversion. (Before that fix, `std::variant<bool, std::string> v = "hi";`
infamously chose `bool`.)
:::

:::quiz
You have `std::variant<A, B, C>` and an overload set handling `A` and `B` plus
`[](const auto&) { ... }`. Then you add alternative `D`. What happens?

- [ ] compile error: `D` isn't handled
- [x] it compiles; `D` silently goes to the generic lambda
- [ ] `std::visit` throws `std::bad_variant_access` when the variant holds a `D`
- [ ] undefined behavior

The generic lambda is viable for every type, so the visitor is still exhaustive. That's convenient, and
also exactly the safety net you give up: without the catch-all, the compiler would point at every visitor
that needs updating.
:::

:::exercise Shapes as a variant {easy}
Model shapes as `std::variant<Circle, Rect, Triangle>` and write, with `std::visit` and an `overloaded`
set of lambdas (no virtual functions):

- `double area(const Shape&)` (circle `πr²` with `std::numbers::pi`, rect `w·h`, triangle `b·h/2`);
- `std::string describe(const Shape&)` giving `circle r=R`, `rect WxH` or `triangle b=B h=H`.

**Input:** shapes `circle R`, `rect W H`, `triangle B H`, then `end`. **Output:** one line per shape,
`DESCRIPTION area=A` (area with 2 decimals), then `largest: DESCRIPTION` (the first largest; nothing if
there are no shapes).

```cpp starter
#include <iomanip>
#include <iostream>
#include <numbers>
#include <string>
#include <variant>
#include <vector>

struct Circle { double r; };
struct Rect { double w, h; };
struct Triangle { double b, h; };
using Shape = std::variant<Circle, Rect, Triangle>;

double area(const Shape&) { return 0; }
std::string describe(const Shape&) { return "?"; }

int main() {
    std::vector<Shape> shapes;
    std::string kind;
    while (std::cin >> kind && kind != "end") {
        if (kind == "circle") { double r; std::cin >> r; shapes.push_back(Circle{r}); }
        else if (kind == "rect") { double w, h; std::cin >> w >> h; shapes.push_back(Rect{w, h}); }
        else if (kind == "triangle") { double b, h; std::cin >> b >> h; shapes.push_back(Triangle{b, h}); }
    }
    for (const Shape& s : shapes) std::cout << describe(s) << " area=" << std::fixed << std::setprecision(2) << area(s) << '\n';
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <numbers>
#include <sstream>
#include <string>
#include <variant>
#include <vector>

struct Circle { double r; };
struct Rect { double w, h; };
struct Triangle { double b, h; };
using Shape = std::variant<Circle, Rect, Triangle>;

template <class... Fs>
struct overloaded : Fs... {
    using Fs::operator()...;
};

double area(const Shape& s) {
    return std::visit(overloaded{
        [](const Circle& c) { return std::numbers::pi * c.r * c.r; },
        [](const Rect& r) { return r.w * r.h; },
        [](const Triangle& t) { return t.b * t.h / 2; },
    }, s);
}

std::string describe(const Shape& s) {
    std::ostringstream os;
    std::visit(overloaded{
        [&os](const Circle& c) { os << "circle r=" << c.r; },
        [&os](const Rect& r) { os << "rect " << r.w << 'x' << r.h; },
        [&os](const Triangle& t) { os << "triangle b=" << t.b << " h=" << t.h; },
    }, s);
    return os.str();
}

int main() {
    std::vector<Shape> shapes;
    std::string kind;
    while (std::cin >> kind && kind != "end") {
        if (kind == "circle") { double r; std::cin >> r; shapes.push_back(Circle{r}); }
        else if (kind == "rect") { double w, h; std::cin >> w >> h; shapes.push_back(Rect{w, h}); }
        else if (kind == "triangle") { double b, h; std::cin >> b >> h; shapes.push_back(Triangle{b, h}); }
    }
    for (const Shape& s : shapes) std::cout << describe(s) << " area=" << std::fixed << std::setprecision(2) << area(s) << '\n';
    const Shape* best = nullptr;
    for (const Shape& s : shapes)
        if (!best || area(s) > area(*best)) best = &s;
    if (best) std::cout << "largest: " << describe(*best) << '\n';
}
```

```hint
Define the `overloaded` helper (`template <class... Fs> struct overloaded : Fs... { using
Fs::operator()...; };`), then `std::visit(overloaded{ [](const Circle& c) {...}, ... }, s)`.
```

```hint
`describe` must print numbers in the default format (`1.5`, not `1.50`): build it in its own
`std::ostringstream`, so the `std::fixed` used for areas doesn't affect it.
```

```stdin
circle 1
rect 2 3
triangle 4 5
end
```

```expected
circle r=1 area=3.14
rect 2x3 area=6.00
triangle b=4 h=5 area=10.00
largest: triangle b=4 h=5
```

```stdin
rect 1.5 2
rect 3 1
circle 0.5
end
```

```expected hidden
rect 1.5x2 area=3.00
rect 3x1 area=3.00
circle r=0.5 area=0.79
largest: rect 1.5x2
```

```stdin
end
```

```expected hidden
```

```checks
must std::visit :: Dispatch with std::visit.
mustnot \bvirtual\b :: Use the variant, not virtual functions.
```
:::

:::exercise Collision rules {medium}
Space objects are `std::variant<Asteroid, Ship, Station>` (each has a `name`). Write
`std::string collide(const Body& a, const Body& b)` with a **single** `std::visit` over **both**
variants, implementing these rules (order of the two objects doesn't matter unless stated):

| Pair | Result |
| --- | --- |
| asteroid + asteroid | `A and B bounce` |
| ship + asteroid | `SHIP takes damage from ASTEROID` |
| ship + ship | `A and B dock` |
| station + ship | `SHIP docks at STATION` |
| station + asteroid | `STATION shoots down ASTEROID` |
| station + station | `nothing happens` |

`A` and `B` are the names in argument order; the other placeholders are the names of the objects of
that kind. **Input:** a list of bodies (`asteroid NAME`, `ship NAME`, `station NAME`) then `end`, then
pairs of indices. **Output:** one result line per pair.

```cpp starter
#include <iostream>
#include <string>
#include <variant>
#include <vector>

struct Asteroid { std::string name; };
struct Ship { std::string name; };
struct Station { std::string name; };
using Body = std::variant<Asteroid, Ship, Station>;

std::string collide(const Body&, const Body&) { return "?"; }

int main() {
    std::vector<Body> bodies;
    std::string kind, name;
    while (std::cin >> kind && kind != "end") {
        std::cin >> name;
        if (kind == "asteroid") bodies.push_back(Asteroid{name});
        else if (kind == "ship") bodies.push_back(Ship{name});
        else bodies.push_back(Station{name});
    }
    std::size_t i, j;
    while (std::cin >> i >> j) std::cout << collide(bodies[i], bodies[j]) << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>
#include <variant>
#include <vector>

struct Asteroid { std::string name; };
struct Ship { std::string name; };
struct Station { std::string name; };
using Body = std::variant<Asteroid, Ship, Station>;

template <class... Fs>
struct overloaded : Fs... {
    using Fs::operator()...;
};

std::string collide(const Body& a, const Body& b) {
    return std::visit(overloaded{
        [](const Asteroid& x, const Asteroid& y) { return x.name + " and " + y.name + " bounce"; },
        [](const Ship& s, const Asteroid& r) { return s.name + " takes damage from " + r.name; },
        [](const Asteroid& r, const Ship& s) { return s.name + " takes damage from " + r.name; },
        [](const Ship& x, const Ship& y) { return x.name + " and " + y.name + " dock"; },
        [](const Station& st, const Ship& s) { return s.name + " docks at " + st.name; },
        [](const Ship& s, const Station& st) { return s.name + " docks at " + st.name; },
        [](const Station& st, const Asteroid& r) { return st.name + " shoots down " + r.name; },
        [](const Asteroid& r, const Station& st) { return st.name + " shoots down " + r.name; },
        [](const Station&, const Station&) { return std::string("nothing happens"); },
    }, a, b);
}

int main() {
    std::vector<Body> bodies;
    std::string kind, name;
    while (std::cin >> kind && kind != "end") {
        std::cin >> name;
        if (kind == "asteroid") bodies.push_back(Asteroid{name});
        else if (kind == "ship") bodies.push_back(Ship{name});
        else bodies.push_back(Station{name});
    }
    std::size_t i, j;
    while (std::cin >> i >> j) std::cout << collide(bodies[i], bodies[j]) << '\n';
}
```

```hint
`std::visit(visitor, a, b)` calls `visitor(alternative_of_a, alternative_of_b)`, so the visitor needs an
overload for each of the 9 ordered pairs (or a generic catch-all for some of them).
```

```hint
`std::visit` requires every overload to return the **same** type. The concatenations return
`std::string`, so write `std::string("nothing happens")` rather than a bare literal (a `const char*`).
```

```stdin
asteroid ceres
ship enterprise
station ds9
end
0 1
1 2
2 0
```

```expected
enterprise takes damage from ceres
enterprise docks at ds9
ds9 shoots down ceres
```

```stdin
asteroid a1
asteroid a2
ship s1
ship s2
station x
station y
end
0 1
2 3
3 2
4 5
1 4
3 0
4 3
```

```expected hidden
a1 and a2 bounce
s1 and s2 dock
s2 and s1 dock
nothing happens
x shoots down a2
s2 takes damage from a1
s2 docks at x
```

```checks
must std::visit\s*\([\s\S]*,\s*a\s*,\s*b\s*\) :: Use one std::visit over both variants.
mustnot \bvirtual\b|dynamic_cast|holds_alternative|get_if :: Let std::visit do the double dispatch.
```
:::

:::exercise function_ref {medium}
Write `FunctionRef<R(Args...)>`, a non-owning reference to any callable (no allocation, no
`std::function`): it stores a `void*` to the callable and a pointer to a trampoline function. Then write
two **non-template** functions taking it by value:

- `long long fold(const std::vector<long long>& v, long long init, FunctionRef<long long(long long, long long)> op)`;
- `int count_if(const std::vector<long long>& v, FunctionRef<bool(long long)> pred)`.

`main` (given) reads numbers until `end`, then commands: `sum`, `product`, `max` (fold with a lambda),
`plain` (fold with a plain function `long long subtract(long long, long long)`), `above K` (count values
greater than `K`, with a lambda capturing `K`), and `tally` (counts even numbers with a **stateful**
lambda that also increments a counter of calls captured by reference, then prints both).

```cpp starter
#include <iostream>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

template <class Sig> class FunctionRef;

template <class R, class... Args>
class FunctionRef<R(Args...)> {
public:
    template <class F>
    FunctionRef(F&&) {}
    R operator()(Args...) const { return R{}; }
};

long long subtract(long long a, long long b) { return a - b; }

long long fold(const std::vector<long long>& v, long long init, FunctionRef<long long(long long, long long)> op) {
    for (long long x : v) init = op(init, x);
    return init;
}

int count_if(const std::vector<long long>& v, FunctionRef<bool(long long)> pred) {
    int n = 0;
    for (long long x : v) n += pred(x);
    return n;
}

int main() {
    std::vector<long long> v;
    std::string w;
    while (std::cin >> w && w != "end") v.push_back(std::stoll(w));
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "sum") std::cout << "sum " << fold(v, 0, [](long long a, long long b) { return a + b; }) << '\n';
        else if (cmd == "product") std::cout << "product " << fold(v, 1, [](long long a, long long b) { return a * b; }) << '\n';
        else if (cmd == "max") std::cout << "max " << fold(v, v.empty() ? 0 : v[0], [](long long a, long long b) { return a < b ? b : a; }) << '\n';
        else if (cmd == "plain") std::cout << "plain " << fold(v, 0, subtract) << '\n';
        else if (cmd == "above") {
            long long k;
            std::cin >> k;
            std::cout << "above " << k << ": " << count_if(v, [k](long long x) { return x > k; }) << '\n';
        } else if (cmd == "tally") {
            int calls = 0;
            auto even = [&calls](long long x) { ++calls; return x % 2 == 0; };
            int n = count_if(v, even);
            std::cout << "even " << n << " (calls " << calls << ")\n";
        }
    }
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

template <class Sig> class FunctionRef;

template <class R, class... Args>
class FunctionRef<R(Args...)> {
    union Target {
        void* obj;                // a callable object
        R (*fn)(Args...);         // or a plain function (function pointers don't convert to void*)
    } target_;
    R (*call_)(Target, Args...);

public:
    template <class F>
        requires (!std::is_same_v<std::remove_cvref_t<F>, FunctionRef>) &&
                 (!std::is_function_v<std::remove_reference_t<F>>) && std::is_invocable_r_v<R, F&, Args...>
    FunctionRef(F&& f) noexcept
        : call_([](Target t, Args... args) -> R {
              return (*static_cast<std::remove_reference_t<F>*>(t.obj))(std::forward<Args>(args)...);
          }) {
        target_.obj = const_cast<void*>(static_cast<const void*>(std::addressof(f)));
    }

    FunctionRef(R (*fn)(Args...)) noexcept
        : call_([](Target t, Args... args) -> R { return t.fn(std::forward<Args>(args)...); }) {
        target_.fn = fn;
    }

    R operator()(Args... args) const { return call_(target_, std::forward<Args>(args)...); }
};

long long subtract(long long a, long long b) { return a - b; }

long long fold(const std::vector<long long>& v, long long init, FunctionRef<long long(long long, long long)> op) {
    for (long long x : v) init = op(init, x);
    return init;
}

int count_if(const std::vector<long long>& v, FunctionRef<bool(long long)> pred) {
    int n = 0;
    for (long long x : v) n += pred(x);
    return n;
}

int main() {
    std::vector<long long> v;
    std::string w;
    while (std::cin >> w && w != "end") v.push_back(std::stoll(w));
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "sum") std::cout << "sum " << fold(v, 0, [](long long a, long long b) { return a + b; }) << '\n';
        else if (cmd == "product") std::cout << "product " << fold(v, 1, [](long long a, long long b) { return a * b; }) << '\n';
        else if (cmd == "max") std::cout << "max " << fold(v, v.empty() ? 0 : v[0], [](long long a, long long b) { return a < b ? b : a; }) << '\n';
        else if (cmd == "plain") std::cout << "plain " << fold(v, 0, subtract) << '\n';
        else if (cmd == "above") {
            long long k;
            std::cin >> k;
            std::cout << "above " << k << ": " << count_if(v, [k](long long x) { return x > k; }) << '\n';
        } else if (cmd == "tally") {
            int calls = 0;
            auto even = [&calls](long long x) { ++calls; return x % 2 == 0; };
            int n = count_if(v, even);
            std::cout << "even " << n << " (calls " << calls << ")\n";
        }
    }
}
```

```hint
In the constructor template you still know `F`. Store `std::addressof(f)` as a `void*`, and a captureless
lambda converted to a function pointer that casts the `void*` back to `F*` and calls it.
```

```hint
A plain function like `subtract` is the catch: `std::addressof(subtract)` is a **function pointer**, and
function pointers don't convert to `void*`. Exclude function types from the template constructor
(`!std::is_function_v<std::remove_reference_t<F>>`) and add a second constructor taking
`R (*)(Args...)`, storing it in a union next to the `void*`.
```

```stdin
1 2 3 4
end
sum
product
max
above 2
```

```expected
sum 10
product 24
max 4
above 2: 2
```

```stdin
5 -3 8 0
end
plain
tally
above -10
max
```

```expected hidden
plain -10
even 2 (calls 4)
above -10: 4
max 8
```

```stdin
end
sum
product
tally
```

```expected hidden
sum 0
product 1
even 0 (calls 0)
```

```checks
mustnot std::function|std::any :: FunctionRef must not own or allocate.
must void\s*\* :: Store the callable's address as a void*.
```
:::
