---
title: Concepts in Depth
summary: The anatomy of requires-expressions, what compound requirements really check, constraint normalization and subsumption (and why traits break it), constraints on class members, conditionally trivial special members and constrained specializations.
---

## Beyond the basics

Foundations showed how to write a concept and constrain a template with it. This lesson is about the
rules that decide **which** constrained overload wins, what a requirement actually tests, and how to put
constraints on individual members of class templates. These are the parts that make the difference
between concepts that "mostly work" and a library whose overloads behave predictably.

## Anatomy of a requires-expression

A `requires` expression is a compile-time `bool`: `true` if every requirement inside it is satisfied.
Its optional parameter list introduces **local parameters**, imaginary objects of the given types that
are never constructed (like `std::declval`, but readable):

```cpp
template <class C>
concept Container = requires (C c, const C& cc, typename C::size_type n) {
    // 1. simple requirement: the expression must be valid (it is not evaluated)
    c.clear();
    cc.begin() == cc.end();

    // 2. type requirement: the type must exist
    typename C::value_type;
    typename C::iterator;

    // 3. compound requirement: valid, optionally noexcept, and its type satisfies a concept
    { cc.size() } noexcept -> std::convertible_to<std::size_t>;
    { c[n] } -> std::same_as<typename C::reference>;

    // 4. nested requirement: a constant expression that must be true
    requires std::is_default_constructible_v<C>;
};
```

Two details trip up even experienced people.

**The type-constraint of a compound requirement receives `decltype((expr))`**, the type *including the
value category* from the first lesson of module 1, as its first argument. `{ e } -> C<Args...>` means
`C<decltype((e)), Args...>`. So a member access that is an lvalue gives a **reference** type:

```cpp run
#include <concepts>
#include <iostream>
#include <string>

struct Person { std::string name; };

template <class T>
concept NameIsString = requires (T t) { { t.name } -> std::same_as<std::string>; };

template <class T>
concept NameIsStringRef = requires (T t) { { t.name } -> std::same_as<std::string&>; };

template <class T>
concept NameConvertible = requires (T t) { { t.name } -> std::convertible_to<std::string>; };

int main() {
    std::cout << std::boolalpha << NameIsString<Person> << ' ' << NameIsStringRef<Person> << ' '
              << NameConvertible<Person> << '\n';
}
```

```output
false true true
```

That is why compound requirements usually use `std::convertible_to` (or `std::same_as` with the exact
reference type) rather than a bare `std::same_as<T>`.

**A simple requirement only checks validity**, never truth. `requires (T a) { sizeof(T) > 4; }` is
satisfied for every `T`, because the expression `sizeof(T) > 4` is always *valid*. To test the value,
write a nested requirement: `requires sizeof(T) > 4;`.

## Normalization and subsumption

When two constrained overloads are both viable, the compiler prefers the **more constrained** one. To
decide what "more constrained" means, it **normalizes** each constraint:

1. Concept names are replaced by their definitions, recursively.
2. `&&` and `||` (at the top level, outside any function call or `!`) become conjunctions and
   disjunctions.
3. Everything else is an **atomic constraint**: `std::is_integral_v<T>`, `sizeof(T) <= 2`, a
   requires-expression, `!C<T>`, or anything in parentheses that isn't `&&`/`||`.

Constraint `P` **subsumes** `Q` if, treating the atomic constraints as opaque propositions, `P` logically
implies `Q`. `std::signed_integral<T>` is defined as `std::integral<T> && std::is_signed_v<T>`, so it
subsumes `std::integral<T>`, and the signed overload wins for `int`:

```cpp run
#include <concepts>
#include <iostream>

void f(std::integral auto)        { std::cout << "integral\n"; }
void f(std::signed_integral auto) { std::cout << "signed integral\n"; }

int main() {
    f(1u);   // only the first is viable
    f(1);    // both viable; signed_integral subsumes integral
}
```

```output
integral
signed integral
```

### The identity rule, and why raw traits are ambiguous

Here is the catch: two atomic constraints are considered **the same proposition only if they come from
the same expression in the source code**, that is, from the same concept definition. Spelling the same
trait twice produces two *different* atoms:

```cpp compile-error
#include <type_traits>

template <class T> requires std::is_integral_v<T>
int f(T) { return 1; }

template <class T> requires (std::is_integral_v<T> && std::is_signed_v<T>)
int f(T) { return 2; }

int main() { return f(1); }   // error: call of overloaded 'f(int)' is ambiguous
```

The two `std::is_integral_v<T>` atoms look identical but are unrelated as far as subsumption is
concerned, so neither overload is more constrained. Wrap each property in a **concept** once, and build
bigger concepts out of smaller ones; then every use refers back to the same atom:

```cpp
template <class T> concept Integral = std::is_integral_v<T>;
template <class T> concept SignedIntegral = Integral<T> && std::is_signed_v<T>;
// f(Integral auto) vs f(SignedIntegral auto): unambiguous
```

Other consequences of the rules:

- **Negation is atomic.** `!std::floating_point<T>` is one opaque atom: it doesn't subsume anything and
  isn't related to `std::floating_point<T>`. Prefer positive concepts.
- **Parentheses around `&&`/`||` are fine**; `requires (A<T> && B<T>)` is still a conjunction. But
  `requires (bool(A<T> && B<T>))` or `requires is_both_v<T>` is a single atom.
- **Conjunctions short-circuit.** In `std::is_class_v<T> && requires { typename T::type; }`, the second
  part isn't checked (substituted) for non-classes. In a single atomic constraint like a trait expression,
  there's no such protection.
- **Disjunctions** subsume less: `A || B` is subsumed by `A` (since `A` implies `A || B`), so an overload
  constrained by `A` beats one constrained by `A || B`.

## Constraining members of class templates

A member function of a class template can have its own `requires` clause. The class still instantiates
for every `T`; the member simply **doesn't exist** for types that don't satisfy it. Unlike a
`static_assert` in the body, this is visible to other code:

```cpp run
#include <concepts>
#include <iostream>
#include <string>
#include <vector>

template <class T>
concept Addable = requires (const T& a, const T& b) { { a + b } -> std::convertible_to<T>; };

template <class T>
class Bag {
    std::vector<T> items_;
public:
    void add(T x) { items_.push_back(std::move(x)); }

    T total() const requires Addable<T> {   // only for addable T
        T sum{};
        for (const T& x : items_) sum = sum + x;
        return sum;
    }
};

struct Handle { int fd; };

template <class B>
void report(const B& b) {
    if constexpr (requires { b.total(); }) std::cout << "total: " << b.total() << '\n';
    else std::cout << "no total for this bag\n";
}

int main() {
    Bag<int> ints;
    ints.add(2);
    ints.add(40);
    Bag<std::string> words;
    words.add("con");
    words.add("cept");
    Bag<Handle> handles;
    handles.add(Handle{3});
    report(ints);
    report(words);
    report(handles);
}
```

```output
total: 42
total: concept
no total for this bag
```

`Bag<Handle>` is a perfectly fine type; only `handles.total()` would be an error (with a message naming
the unsatisfied `Addable<Handle>`). `if constexpr (requires { b.total(); })` is the inline way to ask
"does this member exist for this type?".

### Conditionally trivial special members

C++20 lets special member functions be overloaded on constraints too. The standard library uses this to
make `std::optional<int>` trivially destructible and trivially copyable while `std::optional<std::string>`
is not, which matters for performance (trivial types can be `memcpy`ed and passed in registers):

```cpp run
#include <iostream>
#include <string>
#include <type_traits>

template <class T>
struct Wrapper {
    T value;
    ~Wrapper() requires std::is_trivially_destructible_v<T> = default;   // chosen when possible
    ~Wrapper() { std::cout << "non-trivial cleanup\n"; }                 // the fallback
};

static_assert(std::is_trivially_destructible_v<Wrapper<int>>);
static_assert(!std::is_trivially_destructible_v<Wrapper<std::string>>);

int main() {
    Wrapper<int> a{1};
    Wrapper<std::string> b{"x"};
    std::cout << a.value << b.value << '\n';
}
```

```output
1x
non-trivial cleanup
```

The destructor that is "more constrained" among those whose constraints are satisfied becomes the
**prospective destructor** that's actually used. Before C++20 this required splitting the class into a
stack of base classes, one per combination.

## Constrained class template specializations

Partial specializations can be constrained, and they're ordered by subsumption just like overloads. This
is a clean way to write customization points that dispatch on properties instead of exact types:

```cpp
template <class T> struct Serializer {                            // fallback
    static std::string write(const T&) { return "<opaque>"; }
};
template <std::integral T> struct Serializer<T> {
    static std::string write(T x) { return std::to_string(x); }
};
template <class T> requires requires (const T& t) { { t.serialize() } -> std::convertible_to<std::string>; }
struct Serializer<T> {
    static std::string write(const T& t) { return t.serialize(); }
};
```

A type that matches two unrelated specializations (an integral type with a `serialize()` member can't
exist, but two property-based specializations can easily overlap) is an ambiguity error, which is
usually what you want: the author must decide.

## Practical rules

- Name concepts after **what a type can do** (`Addable`, `Shape`), and build complex concepts from
  simpler ones, so subsumption works and error messages are readable.
- Use `std::convertible_to` in compound requirements unless you mean an exact reference type.
- Concepts check **syntax**, not meaning. `std::totally_ordered<T>` can't verify that `<` is actually a
  total order; document the semantic requirements next to the concept.
- A concept can't be specialized, constrained, or refer to itself recursively; it is just a named,
  normalized boolean expression.

:::quiz
Which of these concepts are satisfied by `int`?

```cpp
template <class T> concept A = requires { sizeof(T) > 8; };
template <class T> concept B = requires { requires sizeof(T) > 8; };
template <class T> concept C = sizeof(T) > 8;
template <class T> concept D = requires (T x) { { x + 1 } -> std::same_as<int>; };
```

- [x] `A`
- [ ] `B`
- [ ] `C`
- [x] `D`

`A` contains a *simple* requirement, which only checks that `sizeof(T) > 8` is a valid expression, and it
always is. `B` uses a nested requirement, which checks the value, like `C`. `D`'s compound requirement
checks `std::same_as<decltype((x + 1)), int>`; `x + 1` is a prvalue `int`, so its type is plain `int`.
:::

:::quiz
`template <class T> concept Small = sizeof(T) <= 4;` Which pair of overloads is resolved unambiguously
for `f(1)`?

- [ ] `f(T) requires std::is_integral_v<T>` and `f(T) requires std::is_integral_v<T> && Small<T>`
- [x] `f(std::integral auto)` and `f(T) requires std::integral<T> && Small<T>`
- [ ] `f(T) requires Small<T>` and `f(T) requires (!Small<T> || std::integral<T>)`
- [ ] none of them: overloads with overlapping constraints are always ambiguous

In the second pair, both constraints mention the **same** atom from the `std::integral` concept
definition, so `integral && Small` subsumes `integral`. In the first pair the two `is_integral_v<T>`
expressions are different atoms. In the third, `!Small<T>` is an unrelated atom and neither constraint
implies the other.
:::

:::exercise Shape concept {easy}
Write a concept `Shape` that requires, for a `const T& s`:

- `s.area()` returns something **convertible to `double`**;
- `s.name()` returns something convertible to `std::string_view`;
- `s.sides()` is valid and `noexcept`, returning exactly `int`.

Then write `void describe(const Shape auto& s)` printing `NAME: area A, sides N` (area with
`std::fixed << std::setprecision(2)`).

`main` (given) prints whether three types satisfy the concept, then reads shapes (`circle R`,
`rect W H`) and describes each. `Line` has no `area()`, and `Blob` has a `sides()` that isn't `noexcept`.

```cpp starter
#include <concepts>
#include <iomanip>
#include <iostream>
#include <string>
#include <string_view>

struct Circle {
    double r;
    double area() const { return 3.14159265358979 * r * r; }
    std::string name() const { return "circle"; }
    int sides() const noexcept { return 0; }
};
struct Rect {
    double w, h;
    float area() const { return static_cast<float>(w * h); }
    const char* name() const { return "rect"; }
    int sides() const noexcept { return 4; }
};
struct Line {
    std::string name() const { return "line"; }
    int sides() const noexcept { return 1; }
};
struct Blob {
    double area() const { return 1; }
    std::string name() const { return "blob"; }
    int sides() const { return 0; }
};

template <typename T>
concept Shape = true;   // TODO

void describe(const auto& s) {
    std::cout << s.name() << '\n';
}

int main() {
    std::cout << std::boolalpha << "Circle " << Shape<Circle> << ", Rect " << Shape<Rect>
              << ", Line " << Shape<Line> << ", Blob " << Shape<Blob> << '\n';
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "circle") { Circle c{}; std::cin >> c.r; describe(c); }
        else if (kind == "rect") { Rect r{}; std::cin >> r.w >> r.h; describe(r); }
    }
}
```

```cpp solution
#include <concepts>
#include <iomanip>
#include <iostream>
#include <string>
#include <string_view>

struct Circle {
    double r;
    double area() const { return 3.14159265358979 * r * r; }
    std::string name() const { return "circle"; }
    int sides() const noexcept { return 0; }
};
struct Rect {
    double w, h;
    float area() const { return static_cast<float>(w * h); }
    const char* name() const { return "rect"; }
    int sides() const noexcept { return 4; }
};
struct Line {
    std::string name() const { return "line"; }
    int sides() const noexcept { return 1; }
};
struct Blob {
    double area() const { return 1; }
    std::string name() const { return "blob"; }
    int sides() const { return 0; }
};

template <typename T>
concept Shape = requires (const T& s) {
    { s.area() } -> std::convertible_to<double>;
    { s.name() } -> std::convertible_to<std::string_view>;
    { s.sides() } noexcept -> std::same_as<int>;
};

void describe(const Shape auto& s) {
    std::cout << s.name() << ": area " << std::fixed << std::setprecision(2) << static_cast<double>(s.area())
              << ", sides " << s.sides() << '\n';
}

int main() {
    std::cout << std::boolalpha << "Circle " << Shape<Circle> << ", Rect " << Shape<Rect>
              << ", Line " << Shape<Line> << ", Blob " << Shape<Blob> << '\n';
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "circle") { Circle c{}; std::cin >> c.r; describe(c); }
        else if (kind == "rect") { Rect r{}; std::cin >> r.w >> r.h; describe(r); }
    }
}
```

```hint
Compound requirements: `{ s.area() } -> std::convertible_to<double>;` and, with `noexcept` between the
braces and the arrow, `{ s.sides() } noexcept -> std::same_as<int>;`.
```

```hint
`s.name()` for `Rect` returns `const char*`, which converts to `std::string_view`: use
`std::convertible_to`, not `std::same_as`.
```

```stdin
circle 1
rect 2 3.5
```

```expected
Circle true, Rect true, Line false, Blob false
circle: area 3.14, sides 0
rect: area 7.00, sides 4
```

```stdin
rect 0 0
circle 10
circle 0.5
```

```expected hidden
Circle true, Rect true, Line false, Blob false
rect: area 0.00, sides 4
circle: area 314.16, sides 0
circle: area 0.79, sides 0
```

```checks
must concept\s+Shape\s*=\s*requires :: Define Shape with a requires-expression.
must noexcept\s*->\s*std::same_as\s*<\s*int\s*> :: Require sides() to be noexcept and return int.
must Shape\s+auto :: Constrain describe with Shape auto.
```
:::

:::exercise Most specific wins {medium}
Write a family of concepts and an overload set `describe` so that every call picks the **most specific**
matching overload, by subsumption:

- `Number<T>`: integral or floating point;
- `Integer<T>`: a `Number` that is integral;
- `SmallInteger<T>`: an `Integer` of at most 2 bytes;
- `Text<T>`: convertible to `std::string_view`.

Overloads print `number X`, `integer X`, `small integer X`, `text X`, and an unconstrained fallback prints
`something else`. Build each concept on the previous one so subsumption works; don't use
`std::is_integral_v` and friends directly in the overloads.

`main` (given) reads a type name and a value (`short`, `char`, `bool`, `int`, `long`, `double`, `str`,
`cstr`) or `vec` (no value), and calls `describe` with a value of that type.

```cpp starter
#include <concepts>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

template <typename T>
void describe(const T&) { std::cout << "something else\n"; }

int main() {
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "short") { short v; std::cin >> v; describe(v); }
        else if (kind == "char") { char v; std::cin >> v; describe(v); }
        else if (kind == "bool") { bool v; std::cin >> v; describe(v); }
        else if (kind == "int") { int v; std::cin >> v; describe(v); }
        else if (kind == "long") { long long v; std::cin >> v; describe(v); }
        else if (kind == "double") { double v; std::cin >> v; describe(v); }
        else if (kind == "str") { std::string v; std::cin >> v; describe(v); }
        else if (kind == "cstr") { std::string v; std::cin >> v; describe(v.c_str()); }
        else if (kind == "vec") { describe(std::vector<int>{1, 2}); }
    }
}
```

```cpp solution
#include <concepts>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

template <typename T>
concept Number = std::integral<T> || std::floating_point<T>;

template <typename T>
concept Integer = Number<T> && std::integral<T>;

template <typename T>
concept SmallInteger = Integer<T> && (sizeof(T) <= 2);

template <typename T>
concept Text = std::convertible_to<T, std::string_view>;

template <typename T>
void describe(const T&) { std::cout << "something else\n"; }

void describe(const Number auto& x) { std::cout << "number " << x << '\n'; }
void describe(const Integer auto& x) { std::cout << "integer " << x << '\n'; }
void describe(const SmallInteger auto& x) { std::cout << "small integer " << x << '\n'; }
void describe(const Text auto& x) { std::cout << "text " << x << '\n'; }

int main() {
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "short") { short v; std::cin >> v; describe(v); }
        else if (kind == "char") { char v; std::cin >> v; describe(v); }
        else if (kind == "bool") { bool v; std::cin >> v; describe(v); }
        else if (kind == "int") { int v; std::cin >> v; describe(v); }
        else if (kind == "long") { long long v; std::cin >> v; describe(v); }
        else if (kind == "double") { double v; std::cin >> v; describe(v); }
        else if (kind == "str") { std::string v; std::cin >> v; describe(v); }
        else if (kind == "cstr") { std::string v; std::cin >> v; describe(v.c_str()); }
        else if (kind == "vec") { describe(std::vector<int>{1, 2}); }
    }
}
```

```hint
`concept Integer = Number<T> && std::integral<T>;` mentions `Number<T>` itself, so `Integer` subsumes
`Number`. Do the same for `SmallInteger`, adding `(sizeof(T) <= 2)` as an extra atom.
```

```hint
An unconstrained template and a constrained one with the same parameter types: the constrained one is
more specialized and wins when its constraint is satisfied. For `const char*`, only `Text` matches.
```

```stdin
short 7
int 42
double 2.5
str hello
vec
```

```expected
small integer 7
integer 42
number 2.5
text hello
something else
```

```stdin
char x
bool 1
long -9000000000
cstr bye
int 0
```

```expected hidden
small integer x
small integer 1
integer -9000000000
text bye
integer 0
```

```checks
must concept\s+Integer\s*=\s*Number\s*<\s*T\s*>\s*&& :: Build Integer on Number so subsumption works.
must concept\s+SmallInteger\s*=\s*Integer\s*<\s*T\s*>\s*&& :: Build SmallInteger on Integer.
mustnot is_integral_v|enable_if :: Use concepts, not raw traits or enable_if.
```
:::

:::exercise Members on demand {hard}
Write a class template `Stats<T>` that collects values and offers operations **only when `T` supports
them**, using `requires` clauses on member functions:

| Member | Available when | Result |
| --- | --- | --- |
| `void add(T)`, `std::size_t count() const` | always | |
| `T sum() const` | `a + b` is valid and convertible to `T` | `T{}` plus every element, in insertion order |
| `double mean() const` | `T` is an arithmetic type (`int`, `double`, ...) | sum divided by count, as `double` |
| `T max() const` | `std::totally_ordered<T>` | the largest element (the first one, on ties) |
| `T longest() const` | `t.size()` is valid | the element with the largest `size()` (the first, on ties) |

Then write `void report(const Stats<T>& s)` that prints `count=N` followed, **for each available
operation** in the order `sum`, `mean`, `max`, `longest`, by ` op=VALUE`, or ` op=-` when the stats are
empty. Unavailable operations are not printed. Use `if constexpr (requires { ... })` to test
availability.

**Input:** groups `int N x1..xN`, `str N w1..wN`, `point N x1 y1 ...` (a `Point` has no `+`, no `<` and no
`size()`, but can be printed as `(x,y)`) and `vec N` followed by `N` lists `k a1..ak` (each element a
`std::vector<int>`, printed as `{a1,a2}`). **Output:** one `report` line per group, prefixed with the
group's kind and `: `. Means are printed with the default stream format.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <concepts>
#include <cstddef>
#include <iostream>
#include <string>
#include <type_traits>
#include <vector>

struct Point {
    int x, y;
    friend std::ostream& operator<<(std::ostream& os, const Point& p) {
        return os << '(' << p.x << ',' << p.y << ')';
    }
};

std::ostream& operator<<(std::ostream& os, const std::vector<int>& v) {
    os << '{';
    for (std::size_t i = 0; i < v.size(); ++i) os << (i ? "," : "") << v[i];
    return os << '}';
}

template <class T>
concept Addable = requires (const T& a, const T& b) { { a + b } -> std::convertible_to<T>; };

template <class T>
concept Arithmetic = std::is_arithmetic_v<T>;

template <class T>
concept Sized = requires (const T& t) { t.size(); };

template <class T>
class Stats {
    std::vector<T> items_;
public:
    void add(T x) { items_.push_back(std::move(x)); }
    std::size_t count() const { return items_.size(); }

    T sum() const requires Addable<T> {
        T total{};
        for (const T& x : items_) total = total + x;
        return total;
    }
    double mean() const requires Arithmetic<T> {
        double total = 0;
        for (const T& x : items_) total += x;
        return total / static_cast<double>(items_.size());
    }
    T max() const requires std::totally_ordered<T> {
        const T* best = &items_.front();
        for (const T& x : items_) if (*best < x) best = &x;
        return *best;
    }
    T longest() const requires Sized<T> {
        const T* best = &items_.front();
        for (const T& x : items_) if (best->size() < x.size()) best = &x;
        return *best;
    }
};

template <class T>
void report(const Stats<T>& s) {
    bool empty = s.count() == 0;
    std::cout << "count=" << s.count();
    if constexpr (requires { s.sum(); }) {
        std::cout << " sum=";
        if (empty) std::cout << '-'; else std::cout << s.sum();
    }
    if constexpr (requires { s.mean(); }) {
        std::cout << " mean=";
        if (empty) std::cout << '-'; else std::cout << s.mean();
    }
    if constexpr (requires { s.max(); }) {
        std::cout << " max=";
        if (empty) std::cout << '-'; else std::cout << s.max();
    }
    if constexpr (requires { s.longest(); }) {
        std::cout << " longest=";
        if (empty) std::cout << '-'; else std::cout << s.longest();
    }
    std::cout << '\n';
}

int main() {
    std::string kind;
    int n;
    while (std::cin >> kind >> n) {
        std::cout << kind << ": ";
        if (kind == "int") {
            Stats<int> s;
            for (int i = 0, x; i < n && std::cin >> x; ++i) s.add(x);
            report(s);
        } else if (kind == "str") {
            Stats<std::string> s;
            std::string w;
            for (int i = 0; i < n && std::cin >> w; ++i) s.add(w);
            report(s);
        } else if (kind == "point") {
            Stats<Point> s;
            for (int i = 0; i < n; ++i) {
                Point p{};
                std::cin >> p.x >> p.y;
                s.add(p);
            }
            report(s);
        } else if (kind == "vec") {
            Stats<std::vector<int>> s;
            for (int i = 0; i < n; ++i) {
                int k;
                std::cin >> k;
                std::vector<int> v(k);
                for (int& x : v) std::cin >> x;
                s.add(v);
            }
            report(s);
        }
    }
}
```

```hint
Each optional member gets a `requires` clause after its `const`: `T sum() const requires Addable<T> { ... }`.
The class template itself stays unconstrained: `Stats<Point>` must be a valid type.
```

```hint
In `report`, `if constexpr (requires { s.sum(); })` is true only when the member's constraint is
satisfied. Without constraints on the members, this test would say "yes" for every `T` and the body
would then fail to compile for `Point`.
```

```hint
`std::string` supports `+` (concatenation), `<` and `size()`; `std::vector<int>` supports `<`
(lexicographic) and `size()` but not `+`. `T{}` is the starting value of `sum`.
```

```stdin
int 3 1 2 3
str 3 to be concise
point 2 1 2 3 4
```

```expected
int: count=3 sum=6 mean=2 max=3
str: count=3 sum=tobeconcise max=to longest=concise
point: count=2
```

```stdin
int 2 1 2
vec 3 2 1 2 1 9 3 1 2 0
int 0
str 0
```

```expected hidden
int: count=2 sum=3 mean=1.5 max=2
vec: count=3 max={9} longest={1,2,0}
int: count=0 sum=- mean=- max=-
str: count=0 sum=- max=- longest=-
```

```stdin
str 4 bb aa bb cc
int 4 -5 -2 -9 -2
vec 2 2 4 4 2 4 4
point 0
```

```expected hidden
str: count=4 sum=bbaabbcc max=cc longest=bb
int: count=4 sum=-18 mean=-4.5 max=-2
vec: count=2 max={4,4} longest={4,4}
point: count=0
```

```checks
must requires\s+\w+\s*<\s*T\s*> :: Put requires clauses on the optional member functions.
must if\s+constexpr\s*\(\s*requires :: Test member availability with if constexpr (requires { ... }).
mustnot enable_if :: Use requires clauses, not enable_if.
```
:::
