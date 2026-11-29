---
title: CRTP, Mixins and Compile-Time Strings
summary: The curiously recurring template pattern for static polymorphism, its traps, mixins that add operators and counters to any class, deducing this, and strings as template arguments with C++20 class-type NTTPs.
---

## The curiously recurring template pattern

A class that derives from a template **instantiated with itself** looks circular, but it is one of the
most useful patterns in C++:

```cpp
template <class Derived> class Base { /* can use Derived */ };
class Widget : public Base<Widget> { };
```

Inside `Base<Derived>`, `static_cast<Derived&>(*this)` is a safe downcast (the object really is a
`Derived`), so the base can call the derived class's functions **without virtual functions**. Calls are
resolved at compile time and can be inlined. This is **static polymorphism**: a common interface, with
the implementation chosen per type at compile time.

```cpp run
#include <iostream>
#include <numbers>

template <class Derived>
class Shape {
public:
    double area() const { return self().area_impl(); }
    void describe() const {
        std::cout << self().name() << ": area " << area() << ", doubled " << scaled_area(2) << '\n';
    }
    double scaled_area(double k) const { return k * k * area(); }   // shared code, written once
private:
    const Derived& self() const { return static_cast<const Derived&>(*this); }
    Shape() = default;
    friend Derived;   // only Derived can construct its base: see "the wrong-derived trap" below
};

class Square : public Shape<Square> {
    double side_;
public:
    explicit Square(double s) : side_(s) {}
    double area_impl() const { return side_ * side_; }
    const char* name() const { return "square"; }
};

class Circle : public Shape<Circle> {
    double r_;
public:
    explicit Circle(double r) : r_(r) {}
    double area_impl() const { return std::numbers::pi * r_ * r_; }
    const char* name() const { return "circle"; }
};

template <class D>
double total_area(const Shape<D>& a, const Shape<D>& b) { return a.area() + b.area(); }

int main() {
    Square s(3);
    Circle c(1);
    s.describe();
    c.describe();
    std::cout << total_area(Square(1), Square(2)) << '\n';
}
```

```output
square: area 9, doubled 36
circle: area 3.14159, doubled 12.5664
5
```

### Why it compiles, and where it doesn't

When the compiler sees `class Square : public Shape<Square>`, `Square` is still **incomplete**: its
members haven't been seen yet. `Shape<Square>` can be instantiated anyway, because member function
*bodies* of a class template are only instantiated when called, and by then `Square` is complete.
Anything in the base's class body that needs `Derived` to be complete fails:

```cpp compile-error
template <class D>
struct Base {
    using T = typename D::value_type;   // needs D's members now
};
struct X : Base<X> { using value_type = int; };   // error: invalid use of incomplete type 'struct X'

int main() {}
```

Workarounds: use `Derived`'s types only inside member functions (with `auto` return types), or pass the
extra types as additional template parameters (`Base<X, int>`), or use a traits class specialized for
`X` before `X` is defined.

### Three CRTP traps

1. **Each `Shape<D>` is a different type.** `Shape<Square>` and `Shape<Circle>` have no common base, so you
   can't put a square and a circle in one `std::vector`. CRTP gives you a shared *implementation*, not a
   shared *runtime interface*. For heterogeneous collections you need virtual functions, type erasure or
   `std::variant` (next module).
2. **The wrong-derived bug.** `class Triangle : public Shape<Square>` compiles, and the base then
   `static_cast`s a `Triangle` to a `Square`: undefined behavior. The private constructor plus
   `friend Derived;` above turns that mistake into a compile error, because only `Square` may construct a
   `Shape<Square>`.
3. **Infinite recursion.** If the base's `area()` called `self().area()` and the derived class forgot to
   define `area()`, name lookup would find the base's own `area()` again, and the program would recurse
   forever. Giving the customization point a different name (`area_impl`) turns that into a compile error.

## Mixins: adding features to any class

A **mixin** is a CRTP base that contributes ready-made functionality to whatever class inherits it. The
derived class provides a small core, and the mixin builds the rest from it. Operators are a common
example: implement `+=` and get `+` for free.

```cpp run
#include <iostream>

template <class D>
struct Addable {
    friend D operator+(D a, const D& b) { a += b; return a; }   // hidden friend, found by ADL
    friend D operator-(D a, const D& b) { a -= b; return a; }
};

template <class D>
struct Printable {
    friend std::ostream& operator<<(std::ostream& os, const D& x) { x.print(os); return os; }
};

class Money : public Addable<Money>, public Printable<Money> {
    long long cents_;
public:
    explicit Money(long long c) : cents_(c) {}
    Money& operator+=(const Money& o) { cents_ += o.cents_; return *this; }
    Money& operator-=(const Money& o) { cents_ -= o.cents_; return *this; }
    void print(std::ostream& os) const { os << cents_ / 100 << '.' << (cents_ % 100 < 10 ? "0" : "") << cents_ % 100; }
};

int main() {
    Money a(1250), b(399);
    std::cout << a + b << ' ' << a - b << '\n';
    std::cout << "no size cost: " << (sizeof(Money) == sizeof(long long)) << '\n';
}
```

```output
16.49 8.51
no size cost: 1
```

Two techniques are at work. The operators are **hidden friends**: defined inside the mixin, they aren't
visible to ordinary lookup, only to argument-dependent lookup when a `Money` is involved, which keeps
overload sets small and error messages short. And the mixins are empty classes, so the **empty base
optimization** makes them cost no space.

> **Note:** For comparisons, C++20 made most mixins unnecessary: `auto operator<=>(const T&) const =
> default;` generates all six comparison operators, and `a != b` is automatically rewritten as
> `!(a == b)`.

Since each instantiation of a class template has its own static members, a mixin can also keep
**per-type** state. `Counted<D>` counting live objects of each class separately is a classic, and the
challenges ask you to build an instrumented version of it.

### C++23: deducing `this` replaces most CRTP

With an explicit object parameter, the base doesn't need the template parameter at all: `self` is
deduced as the most derived type at the call site.

```cpp
// C++23
struct Shape {
    double scaled_area(this const auto& self, double k) { return k * k * self.area(); }
};
struct Square : Shape { double side; double area() const { return side * side; } };
```

In C++20, CRTP remains the tool.

## Strings as template arguments

Template arguments must be compile-time constants, but a string literal isn't allowed as one:
`template <const char* S> struct Tag;` rejects `Tag<"hello">`, because a literal's address isn't a
suitable constant (two identical literals may or may not share an address). C++20 solved this with
**class types as non-type template parameters**. A class can be a template parameter if it is
*structural*: a literal type whose bases and non-static members are all public, non-`mutable` and
themselves structural. Template arguments are then compared **by value**, member by member.

A fixed-size character array wrapper is all you need:

```cpp run
#include <cstddef>
#include <iostream>
#include <string_view>
#include <type_traits>

template <std::size_t N>
struct fixed_string {
    char data[N]{};
    constexpr fixed_string(const char (&s)[N]) {          // N includes the '\0'
        for (std::size_t i = 0; i < N; ++i) data[i] = s[i];
    }
    constexpr std::string_view view() const { return {data, N - 1}; }
};

template <fixed_string Name>                 // CTAD deduces N from the literal
struct Tag {
    static constexpr std::string_view name = Name.view();
};

template <fixed_string S>
constexpr auto operator""_tag() { return Tag<S>{}; }   // string literal operator template (C++20)

int main() {
    using A = Tag<"alpha">;
    std::cout << A::name << ' ' << A::name.size() << '\n';
    std::cout << std::boolalpha << std::is_same_v<Tag<"alpha">, A> << ' '
              << std::is_same_v<Tag<"beta">, A> << '\n';
    auto t = "gamma"_tag;
    std::cout << decltype(t)::name << '\n';
}
```

```output
alpha 5
true false
gamma
```

Two `Tag<"alpha">` are the same type because their template arguments are equal **values**. This lets
strings drive the type system: field names in a reflection-like record, unit names, named parameters,
compile-time format strings.

### Validating strings at compile time

Because the string is a constant, `constexpr` (or `consteval`) functions can inspect it, and a
`static_assert` turns a bad string into a compile error at the point of use:

```cpp compile-error
#include <cstddef>
#include <string_view>

template <std::size_t N>
struct fixed_string {
    char data[N]{};
    constexpr fixed_string(const char (&s)[N]) { for (std::size_t i = 0; i < N; ++i) data[i] = s[i]; }
    constexpr std::string_view view() const { return {data, N - 1}; }
};

constexpr bool valid_name(std::string_view s) {
    if (s.empty()) return false;
    for (char c : s)
        if (!((c >= 'A' && c <= 'Z') || c == '_')) return false;
    return true;
}

template <fixed_string S>
struct EnvVar {
    static_assert(valid_name(S.view()), "environment variable names are UPPER_CASE");
    static constexpr std::string_view name = S.view();
};

int main() { return EnvVar<"home">::name.size(); }   // error: static assertion failed: environment variable names are UPPER_CASE
```

`std::format` uses exactly this technique (with a `consteval` constructor instead of a template
parameter) to reject `std::format("{} {}", 1)` at compile time.

:::quiz
`template <class D> struct Counted { static inline int live = 0; Counted() { ++live; } ~Counted() { --live; } };`
with `struct A : Counted<A> {};` and `struct B : Counted<B> {};`. After `A a1, a2; B b;`, what are
`Counted<A>::live` and `Counted<B>::live`?

- [ ] 3 and 3: they share one static member
- [x] 2 and 1
- [ ] 0 and 0: the base constructor of a CRTP class doesn't run
- [ ] it doesn't compile: static members can't be inline in templates

`Counted<A>` and `Counted<B>` are two different classes, each with its own `live`. That's what makes
CRTP mixins good at per-type bookkeeping. (Copies made by a defaulted copy constructor call the base's
*copy* constructor, so a real counter must define that too.)
:::

:::quiz
Which of these can be used as a C++20 non-type template parameter type?

- [x] `struct P { int x; double y; };`
- [ ] `struct Q { std::string s; };`
- [ ] `class R { int x; public: constexpr R(int v) : x(v) {} };`
- [x] `fixed_string<6>` as defined in this lesson

A structural type needs public, non-mutable members of structural types (and must be a literal type).
`P` qualifies (floating-point NTTPs are allowed since C++20). `std::string` isn't structural (private
members, dynamic allocation), and `R` has a private member.
:::

:::exercise Static interface {easy}
Write a CRTP base `Shape<D>` with:

- `double area() const` that returns the derived class's `area_impl()`;
- `void describe() const` printing `NAME area=A perimeter=P` (both with `std::fixed` and 2 decimals),
  using the derived class's `name()`, `area_impl()` and `perimeter_impl()`.

Then write `Rect` (width, height) and `Circle` (radius, use `std::numbers::pi`) deriving from it. No
virtual functions.

**Input:** lines `rect W H` or `circle R`. **Output:** one `describe()` line per shape.

```cpp starter
#include <iomanip>
#include <iostream>
#include <numbers>
#include <string>

template <class D>
class Shape {
public:
    void describe() const { std::cout << "?\n"; }
};

class Rect : public Shape<Rect> {
public:
    Rect(double, double) {}
};

class Circle : public Shape<Circle> {
public:
    explicit Circle(double) {}
};

int main() {
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "rect") {
            double w, h;
            std::cin >> w >> h;
            Rect(w, h).describe();
        } else if (kind == "circle") {
            double r;
            std::cin >> r;
            Circle(r).describe();
        }
    }
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <numbers>
#include <string>

template <class D>
class Shape {
public:
    double area() const { return self().area_impl(); }
    void describe() const {
        std::cout << self().name() << std::fixed << std::setprecision(2) << " area=" << area()
                  << " perimeter=" << self().perimeter_impl() << '\n';
    }
private:
    const D& self() const { return static_cast<const D&>(*this); }
};

class Rect : public Shape<Rect> {
    double w_, h_;
public:
    Rect(double w, double h) : w_(w), h_(h) {}
    const char* name() const { return "rect"; }
    double area_impl() const { return w_ * h_; }
    double perimeter_impl() const { return 2 * (w_ + h_); }
};

class Circle : public Shape<Circle> {
    double r_;
public:
    explicit Circle(double r) : r_(r) {}
    const char* name() const { return "circle"; }
    double area_impl() const { return std::numbers::pi * r_ * r_; }
    double perimeter_impl() const { return 2 * std::numbers::pi * r_; }
};

int main() {
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "rect") {
            double w, h;
            std::cin >> w >> h;
            Rect(w, h).describe();
        } else if (kind == "circle") {
            double r;
            std::cin >> r;
            Circle(r).describe();
        }
    }
}
```

```hint
In the base, `static_cast<const D&>(*this)` gives you the derived object. Wrap it in a private helper
`self()` and call `self().area_impl()` and friends.
```

```stdin
rect 3 4
circle 1
```

```expected
rect area=12.00 perimeter=14.00
circle area=3.14 perimeter=6.28
```

```stdin
circle 0
rect 0.5 0.5
circle 2.5
```

```expected hidden
circle area=0.00 perimeter=0.00
rect area=0.25 perimeter=2.00
circle area=19.63 perimeter=15.71
```

```checks
must static_cast\s*<\s*const\s+D\s*& :: Downcast with static_cast<const D&>(*this).
mustnot \bvirtual\b :: Static polymorphism: no virtual functions.
```
:::

:::exercise Mixins {medium}
Write three CRTP mixins and use them on two classes:

- `Addable<D>`: hidden-friend `operator+` and `operator-` built from `D`'s `+=` and `-=`;
- `Printable<D>`: a hidden-friend `operator<<` that calls `D`'s `void print(std::ostream&) const`;
- `Counted<D>`: counts how many `D` objects are **alive**, including copies, with
  `static int alive()`. (Define its default constructor, copy constructor and destructor.)

`Money` stores cents (`long long`) and prints as `D.CC` (always two digits; amounts are never
negative). `Vec2` stores two `int`s and prints as `<x,y>`. Both derive from all three mixins.

Your `main` creates one `Money(100)` and one `Vec2(0, 0)` that live for the whole run, then reads
commands:

| Command | Prints |
| --- | --- |
| `money A B` | `Money(A) + Money(B)` and `Money(A) - Money(B)`, separated by a space |
| `vec X1 Y1 X2 Y2` | the sum and the difference of the two `Vec2`s |
| `alive` | `money M, vec V`: the live counts from `Counted` |
| `size` | `money free, vec free` if `sizeof(Money) == sizeof(long long)` and `sizeof(Vec2) == 2 * sizeof(int)` (print `costly` for a type whose size grew) |

```cpp starter
#include <iostream>
#include <string>

class Money {
    long long cents_;
public:
    explicit Money(long long c) : cents_(c) {}
    Money& operator+=(const Money& o) { cents_ += o.cents_; return *this; }
    Money& operator-=(const Money& o) { cents_ -= o.cents_; return *this; }
};

class Vec2 {
    int x_, y_;
public:
    Vec2(int x, int y) : x_(x), y_(y) {}
};

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        std::cout << "TODO\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>

template <class D>
struct Addable {
    friend D operator+(D a, const D& b) { a += b; return a; }
    friend D operator-(D a, const D& b) { a -= b; return a; }
};

template <class D>
struct Printable {
    friend std::ostream& operator<<(std::ostream& os, const D& x) { x.print(os); return os; }
};

template <class D>
class Counted {
    static inline int alive_ = 0;
public:
    Counted() { ++alive_; }
    Counted(const Counted&) { ++alive_; }
    Counted& operator=(const Counted&) = default;
    ~Counted() { --alive_; }
    static int alive() { return alive_; }
};

class Money : public Addable<Money>, public Printable<Money>, public Counted<Money> {
    long long cents_;
public:
    explicit Money(long long c) : cents_(c) {}
    Money& operator+=(const Money& o) { cents_ += o.cents_; return *this; }
    Money& operator-=(const Money& o) { cents_ -= o.cents_; return *this; }
    void print(std::ostream& os) const {
        os << cents_ / 100 << '.' << (cents_ % 100 < 10 ? "0" : "") << cents_ % 100;
    }
};

class Vec2 : public Addable<Vec2>, public Printable<Vec2>, public Counted<Vec2> {
    int x_, y_;
public:
    Vec2(int x, int y) : x_(x), y_(y) {}
    Vec2& operator+=(const Vec2& o) { x_ += o.x_; y_ += o.y_; return *this; }
    Vec2& operator-=(const Vec2& o) { x_ -= o.x_; y_ -= o.y_; return *this; }
    void print(std::ostream& os) const { os << '<' << x_ << ',' << y_ << '>'; }
};

int main() {
    Money keep(100);   // one long-lived object of each type
    Vec2 origin(0, 0);
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "money") {
            long long a, b;
            std::cin >> a >> b;
            std::cout << Money(a) + Money(b) << ' ' << Money(a) - Money(b) << '\n';
        } else if (cmd == "vec") {
            int x1, y1, x2, y2;
            std::cin >> x1 >> y1 >> x2 >> y2;
            Vec2 p(x1, y1), q(x2, y2);
            std::cout << p + q << ' ' << p - q << '\n';
        } else if (cmd == "alive") {
            std::cout << "money " << Counted<Money>::alive() << ", vec " << Counted<Vec2>::alive() << '\n';
        } else if (cmd == "size") {
            std::cout << "money " << (sizeof(Money) == sizeof(long long) ? "free" : "costly") << ", vec "
                      << (sizeof(Vec2) == 2 * sizeof(int) ? "free" : "costly") << '\n';
        }
    }
}
```

```hint
`Money(a) - Money(b)` with amounts like 1250 and 399 should print `8.51`. The tests never produce a
negative difference.
```

```hint
Between commands every temporary has died, so `alive` should report just the two long-lived objects.
```

```hint
`Counted`'s copy constructor must increment too; otherwise `operator+`, which takes its first argument by
value, would make the count go down by one per call.
```

```stdin
money 1250 399
vec 1 2 3 4
alive
size
```

```expected
16.49 8.51
<4,6> <-2,-2>
money 1, vec 1
money free, vec free
```

```stdin
alive
money 5 5
money 0 0
money 100001 1
vec -1 -1 1 1
alive
```

```expected hidden
money 1, vec 1
0.10 0.00
0.00 0.00
1000.02 1000.00
<0,0> <-2,-2>
money 1, vec 1
```

```checks
must struct\s+Addable|class\s+Addable :: Write an Addable mixin.
must Counted\s*\(\s*const\s+Counted\s*& :: Counted needs a copy constructor that counts.
mustnot \bvirtual\b :: Mixins use CRTP, not virtual functions.
```
:::

:::exercise Compile-time command table {medium}
Write a compile-time command table keyed by strings:

- `fixed_string<N>` usable as a template argument (given in the starter);
- `constexpr std::uint32_t fnv1a(std::string_view s)`: 32-bit FNV-1a (start with `2166136261u`; for each
  byte: `h ^= (unsigned char)c; h *= 16777619u;`);
- `template <fixed_string... Names> struct Commands` with:
  - `static constexpr std::array<std::uint32_t, sizeof...(Names)> hashes` holding each name's hash;
  - a `static_assert` that no two names have the **same hash** (so a collision is a compile error);
  - `static int find(std::string_view word)`: the index of the name equal to `word`, or `-1`. Compare
    hashes first, then confirm with a string comparison (a different word could share a hash).

`main` (given) uses `Commands<"start", "stop", "status", "restart">` and prints, for each input word,
`WORD -> INDEX (hash H)` or `WORD -> unknown (hash H)`.

```cpp starter
#include <array>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <string>
#include <string_view>

template <std::size_t N>
struct fixed_string {
    char data[N]{};
    constexpr fixed_string(const char (&s)[N]) {
        for (std::size_t i = 0; i < N; ++i) data[i] = s[i];
    }
    constexpr std::string_view view() const { return {data, N - 1}; }
};

constexpr std::uint32_t fnv1a(std::string_view) {
    return 0;   // TODO
}

template <fixed_string... Names>
struct Commands {
    static int find(std::string_view) { return -1; }   // TODO
};

using Cmds = Commands<"start", "stop", "status", "restart">;

int main() {
    std::string word;
    while (std::cin >> word) {
        int i = Cmds::find(word);
        std::cout << word << " -> ";
        if (i >= 0) std::cout << i;
        else std::cout << "unknown";
        std::cout << " (hash " << fnv1a(word) << ")\n";
    }
}
```

```cpp solution
#include <array>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <string>
#include <string_view>

template <std::size_t N>
struct fixed_string {
    char data[N]{};
    constexpr fixed_string(const char (&s)[N]) {
        for (std::size_t i = 0; i < N; ++i) data[i] = s[i];
    }
    constexpr std::string_view view() const { return {data, N - 1}; }
};

constexpr std::uint32_t fnv1a(std::string_view s) {
    std::uint32_t h = 2166136261u;
    for (char c : s) {
        h ^= static_cast<unsigned char>(c);
        h *= 16777619u;
    }
    return h;
}

template <fixed_string... Names>
struct Commands {
    static constexpr std::array<std::uint32_t, sizeof...(Names)> hashes{fnv1a(Names.view())...};
    static constexpr std::array<std::string_view, sizeof...(Names)> names{Names.view()...};

    static constexpr bool distinct() {
        for (std::size_t i = 0; i < hashes.size(); ++i)
            for (std::size_t j = i + 1; j < hashes.size(); ++j)
                if (hashes[i] == hashes[j]) return false;
        return true;
    }
    static_assert(distinct(), "two command names have the same hash");

    static int find(std::string_view word) {
        std::uint32_t h = fnv1a(word);
        for (std::size_t i = 0; i < hashes.size(); ++i)
            if (hashes[i] == h && names[i] == word) return static_cast<int>(i);
        return -1;
    }
};

using Cmds = Commands<"start", "stop", "status", "restart">;
static_assert(Cmds::hashes[0] == fnv1a("start"));

int main() {
    std::string word;
    while (std::cin >> word) {
        int i = Cmds::find(word);
        std::cout << word << " -> ";
        if (i >= 0) std::cout << i;
        else std::cout << "unknown";
        std::cout << " (hash " << fnv1a(word) << ")\n";
    }
}
```

```hint
`Names.view()...` expands over the pack of `fixed_string` template arguments; use it to initialize both a
`std::array` of hashes and a `std::array<std::string_view, ...>` of names.
```

```hint
Write the duplicate check as a `static constexpr bool` function with two nested loops, and put
`static_assert(distinct(), "...");` in the class body.
```

```stdin
start
stop
reboot
```

```expected
start -> 0 (hash 1697318111)
stop -> 1 (hash 3411225317)
reboot -> unknown (hash 2272436152)
```

```stdin
restart
status
Start
a
```

```expected hidden
restart -> 3 (hash 4271641068)
status -> 2 (hash 3125508079)
Start -> unknown (hash 182978943)
a -> unknown (hash 3826002220)
```

```checks
must static_assert :: Reject hash collisions at compile time with static_assert.
must Names\s*\.\s*view\s*\(\s*\)\s*\.\.\. :: Expand the pack of names.
must constexpr\s+std::uint32_t\s+fnv1a :: fnv1a must be constexpr.
```
:::
