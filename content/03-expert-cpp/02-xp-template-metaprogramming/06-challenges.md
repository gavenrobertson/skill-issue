---
title: "Template Metaprogramming: Challenges"
summary: Hard problems that use metaprogramming for real - compile-time type list algorithms, a dimension-checked units library, expression templates, an instrumentation mixin and a compile-time checked format function.
---

These problems are **hard** and each is a miniature version of something found in real libraries: Boost.Mp11,
the `mp-units` library, Eigen's expression templates, test-suite instrumentation and `std::format`. Most of
the work happens at compile time, and the tests check the run-time consequences: printed type lists,
computed units, allocation counts, special-member counts and formatted strings.

Each solution must also **defend itself at compile time**: where the spec says something must not compile
(adding meters to seconds, a format string with the wrong number of arguments), write `static_assert`s in
your solution that prove it.

## Warm-up: predict the output

:::quiz
What is `n<int, int&, const int, long, const int&&>`?

```cpp
template <class... Ts>
constexpr int n = (0 + ... + std::is_same_v<int, std::remove_cvref_t<Ts>>);
```

- [ ] `1`
- [ ] `2`
- [x] `4`
- [ ] `5`

The fold adds one `bool` (promoted to `int`) per type. `remove_cvref_t` turns `int&`, `const int` and
`const int&&` into `int`, so four of the five types count; `long` is a different type.
:::

:::quiz
Which `g` is called by `g(42)`?

```cpp
template <class T> concept Num = std::integral<T> || std::floating_point<T>;
template <class T> concept NotFloat = !std::floating_point<T>;

void g(Num auto)                               { std::cout << 'A'; }
template <class T> requires Num<T> && NotFloat<T> void g(T) { std::cout << 'B'; }
void g(std::integral auto)                     { std::cout << 'C'; }
```

- [ ] `A`
- [ ] `B`
- [ ] `C`
- [x] the call is ambiguous

`B` subsumes `A` (it is `Num && something`) and `C` subsumes `A` (`integral` implies `integral ||
floating_point`). But `B` and `C` are unrelated: `C` doesn't imply the atom `!floating_point<T>`, and
`B` doesn't imply `integral<T>`. Two most-constrained candidates that don't subsume each other make the
call ambiguous.
:::

## Problems

:::exercise Type list algorithms {hard}
Implement these algorithms over `template <class... Ts> struct type_list {};`, each as an alias template
(`..._t`) or variable template (`..._v`):

| Algorithm | Result |
| --- | --- |
| `transform_t<L, F>` | `F<T>::type` for every `T` (`F` is a metafunction like `std::add_pointer`) |
| `filter_t<L, P>` | the `T` for which `P<T>::value` is true, in order |
| `count_if_v<L, P>` | how many `T` satisfy `P` |
| `unique_t<L>` | `L` with duplicates removed, keeping **first** occurrences |
| `sort_by_size_t<L>` | `L` sorted by `sizeof`, ascending, **stable** (equal sizes keep their order) |
| `max_by_size_t<L>` | the **first** type with the largest `sizeof` (`L` is non-empty) |
| `flatten_t<L>` | nested `type_list`s spliced in, recursively: `type_list<int, type_list<char, type_list<bool>>>` becomes `type_list<int, char, bool>` |

Also `static_assert` at least three properties of your algorithms in the solution.

The starter contains the test harness: a printer for lists and a table of queries on
`L = type_list<int, char, double, char, short, int, bool, long long>`; each input line names a query.
The sizes on the test machine are `char`/`bool` 1, `short` 2, `int` 4, `double`/`long long` 8.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>
#include <type_traits>

template <class... Ts> struct type_list {};

// TODO: replace these placeholders with real implementations
template <class L, template <class> class F> using transform_t = L;
template <class L, template <class> class P> using filter_t = L;
template <class L, template <class> class P> constexpr std::size_t count_if_v = 0;
template <class L> using unique_t = L;
template <class L> using sort_by_size_t = L;
template <class L> using max_by_size_t = int;
template <class L> using flatten_t = L;

// ---- test harness (keep as is) ----
template <class T> struct Name;
template <> struct Name<int> { static std::string get() { return "int"; } };
template <> struct Name<char> { static std::string get() { return "char"; } };
template <> struct Name<double> { static std::string get() { return "double"; } };
template <> struct Name<short> { static std::string get() { return "short"; } };
template <> struct Name<bool> { static std::string get() { return "bool"; } };
template <> struct Name<long long> { static std::string get() { return "long long"; } };
template <class T> struct Name<T*> { static std::string get() { return Name<T>::get() + "*"; } };
template <class... Ts> struct Name<type_list<Ts...>> {
    static std::string get() {
        std::string out;
        ((out += (out.empty() ? "" : ", ") + Name<Ts>::get()), ...);
        return "[" + out + "]";
    }
};

using L = type_list<int, char, double, char, short, int, bool, long long>;
using Nested = type_list<int, type_list<char, type_list<bool>>, type_list<>, double, type_list<short>>;
using E = type_list<>;

int main() {
    std::string q;
    while (std::cin >> q) {
        std::cout << q << ": ";
        if (q == "transform") std::cout << Name<transform_t<L, std::add_pointer>>::get();
        else if (q == "filter") std::cout << Name<filter_t<L, std::is_integral>>::get();
        else if (q == "filter-none") std::cout << Name<filter_t<L, std::is_pointer>>::get();
        else if (q == "count") std::cout << count_if_v<L, std::is_integral>;
        else if (q == "unique") std::cout << Name<unique_t<L>>::get();
        else if (q == "sort") std::cout << Name<sort_by_size_t<L>>::get();
        else if (q == "unique-sorted") std::cout << Name<unique_t<sort_by_size_t<L>>>::get();
        else if (q == "max") std::cout << Name<max_by_size_t<L>>::get();
        else if (q == "max-small") std::cout << Name<max_by_size_t<type_list<char, short, bool, short>>>::get();
        else if (q == "flatten") std::cout << Name<flatten_t<Nested>>::get();
        else if (q == "empty") std::cout << Name<sort_by_size_t<E>>::get() << ' ' << Name<unique_t<E>>::get()
                                        << ' ' << Name<flatten_t<E>>::get() << ' ' << count_if_v<E, std::is_integral>;
        else if (q == "pipeline") std::cout << Name<transform_t<unique_t<filter_t<flatten_t<Nested>, std::is_integral>>, std::add_pointer>>::get();
        std::cout << '\n';
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>
#include <type_traits>

template <class... Ts> struct type_list {};

// ---- building blocks ----
template <class... Ls> struct concat { using type = type_list<>; };
template <class... Ts> struct concat<type_list<Ts...>> { using type = type_list<Ts...>; };
template <class... As, class... Bs, class... Rest>
struct concat<type_list<As...>, type_list<Bs...>, Rest...> : concat<type_list<As..., Bs...>, Rest...> {};
template <class... Ls> using concat_t = typename concat<Ls...>::type;

template <class L, class T> struct contains;
template <class... Ts, class T> struct contains<type_list<Ts...>, T> : std::bool_constant<(std::is_same_v<T, Ts> || ...)> {};

// ---- transform / filter / count_if ----
template <class L, template <class> class F> struct transform;
template <class... Ts, template <class> class F> struct transform<type_list<Ts...>, F> { using type = type_list<typename F<Ts>::type...>; };
template <class L, template <class> class F> using transform_t = typename transform<L, F>::type;

template <class L, template <class> class P> struct filter;
template <class... Ts, template <class> class P>
struct filter<type_list<Ts...>, P> : concat<std::conditional_t<P<Ts>::value, type_list<Ts>, type_list<>>...> {};
template <class L, template <class> class P> using filter_t = typename filter<L, P>::type;

template <class L, template <class> class P> struct count_if;
template <class... Ts, template <class> class P>
struct count_if<type_list<Ts...>, P> : std::integral_constant<std::size_t, (std::size_t{0} + ... + (P<Ts>::value ? 1 : 0))> {};
template <class L, template <class> class P> constexpr std::size_t count_if_v = count_if<L, P>::value;

// ---- unique: fold left, appending only unseen types ----
template <class Acc, class... Ts> struct unique_impl { using type = Acc; };
template <class... Seen, class T, class... Rest>
struct unique_impl<type_list<Seen...>, T, Rest...>
    : unique_impl<std::conditional_t<contains<type_list<Seen...>, T>::value, type_list<Seen...>, type_list<Seen..., T>>, Rest...> {};
template <class L> struct unique;
template <class... Ts> struct unique<type_list<Ts...>> : unique_impl<type_list<>, Ts...> {};
template <class L> using unique_t = typename unique<L>::type;

// ---- stable insertion sort by sizeof ----
template <class Sorted, class T> struct insert;   // insert T before the first strictly larger element
template <class T> struct insert<type_list<>, T> { using type = type_list<T>; };
template <class H, class... Rest, class T>
struct insert<type_list<H, Rest...>, T> {
    using type = std::conditional_t<(sizeof(T) < sizeof(H)),
                                    type_list<T, H, Rest...>,
                                    concat_t<type_list<H>, typename insert<type_list<Rest...>, T>::type>>;
};
template <class Acc, class... Ts> struct sort_impl { using type = Acc; };
template <class Acc, class T, class... Rest>
struct sort_impl<Acc, T, Rest...> : sort_impl<typename insert<Acc, T>::type, Rest...> {};
template <class L> struct sort_by_size;
template <class... Ts> struct sort_by_size<type_list<Ts...>> : sort_impl<type_list<>, Ts...> {};
template <class L> using sort_by_size_t = typename sort_by_size<L>::type;

// ---- max by size: keep the first of the largest ----
template <class Best, class... Ts> struct max_impl { using type = Best; };
template <class Best, class T, class... Rest>
struct max_impl<Best, T, Rest...> : max_impl<std::conditional_t<(sizeof(T) > sizeof(Best)), T, Best>, Rest...> {};
template <class L> struct max_by_size;
template <class H, class... Ts> struct max_by_size<type_list<H, Ts...>> : max_impl<H, Ts...> {};
template <class L> using max_by_size_t = typename max_by_size<L>::type;

// ---- flatten ----
template <class T> struct flatten { using type = type_list<T>; };   // a non-list element
template <class... Ts> struct flatten<type_list<Ts...>> : concat<typename flatten<Ts>::type...> {};
template <class L> using flatten_t = typename flatten<L>::type;

// ---- compile-time tests ----
static_assert(std::is_same_v<unique_t<type_list<int, int, char, int>>, type_list<int, char>>);
static_assert(std::is_same_v<sort_by_size_t<type_list<double, int, char, unsigned>>, type_list<char, int, unsigned, double>>);
static_assert(std::is_same_v<flatten_t<type_list<type_list<type_list<int>>>>, type_list<int>>);
static_assert(count_if_v<type_list<int, float, char>, std::is_floating_point> == 1);

// ---- test harness (keep as is) ----
template <class T> struct Name;
template <> struct Name<int> { static std::string get() { return "int"; } };
template <> struct Name<char> { static std::string get() { return "char"; } };
template <> struct Name<double> { static std::string get() { return "double"; } };
template <> struct Name<short> { static std::string get() { return "short"; } };
template <> struct Name<bool> { static std::string get() { return "bool"; } };
template <> struct Name<long long> { static std::string get() { return "long long"; } };
template <class T> struct Name<T*> { static std::string get() { return Name<T>::get() + "*"; } };
template <class... Ts> struct Name<type_list<Ts...>> {
    static std::string get() {
        std::string out;
        ((out += (out.empty() ? "" : ", ") + Name<Ts>::get()), ...);
        return "[" + out + "]";
    }
};

using L = type_list<int, char, double, char, short, int, bool, long long>;
using Nested = type_list<int, type_list<char, type_list<bool>>, type_list<>, double, type_list<short>>;
using E = type_list<>;

int main() {
    std::string q;
    while (std::cin >> q) {
        std::cout << q << ": ";
        if (q == "transform") std::cout << Name<transform_t<L, std::add_pointer>>::get();
        else if (q == "filter") std::cout << Name<filter_t<L, std::is_integral>>::get();
        else if (q == "filter-none") std::cout << Name<filter_t<L, std::is_pointer>>::get();
        else if (q == "count") std::cout << count_if_v<L, std::is_integral>;
        else if (q == "unique") std::cout << Name<unique_t<L>>::get();
        else if (q == "sort") std::cout << Name<sort_by_size_t<L>>::get();
        else if (q == "unique-sorted") std::cout << Name<unique_t<sort_by_size_t<L>>>::get();
        else if (q == "max") std::cout << Name<max_by_size_t<L>>::get();
        else if (q == "max-small") std::cout << Name<max_by_size_t<type_list<char, short, bool, short>>>::get();
        else if (q == "flatten") std::cout << Name<flatten_t<Nested>>::get();
        else if (q == "empty") std::cout << Name<sort_by_size_t<E>>::get() << ' ' << Name<unique_t<E>>::get()
                                        << ' ' << Name<flatten_t<E>>::get() << ' ' << count_if_v<E, std::is_integral>;
        else if (q == "pipeline") std::cout << Name<transform_t<unique_t<filter_t<flatten_t<Nested>, std::is_integral>>, std::add_pointer>>::get();
        std::cout << '\n';
    }
}
```

```hint
Write a variadic `concat` first. `filter` is "map each `T` to `type_list<T>` or `type_list<>`, then
concat everything", and `flatten` is the same idea: map each element to `type_list<T>` (not a list) or to
its own flattening (a list), then concat.
```

```hint
`unique` and `sort` are left folds with an accumulator: `impl<Acc, T, Rest...>` recurses on
`impl<NewAcc, Rest...>`. For `unique`, `NewAcc` appends `T` only if `Acc` doesn't contain it. For a stable
sort, insert each `T` into the sorted accumulator **before the first strictly larger** element.
```

```hint
For `max_by_size`, replace the current best only when `sizeof(T) > sizeof(Best)` (strictly), so the first
of equally large types wins.
```

```stdin
transform
filter
count
unique
sort
```

```expected
transform: [int*, char*, double*, char*, short*, int*, bool*, long long*]
filter: [int, char, char, short, int, bool, long long]
count: 7
unique: [int, char, double, short, bool, long long]
sort: [char, char, bool, short, int, int, double, long long]
```

```stdin
max
max-small
flatten
unique-sorted
```

```expected hidden
max: double
max-small: short
flatten: [int, char, bool, double, short]
unique-sorted: [char, bool, short, int, double, long long]
```

```stdin
empty
filter-none
pipeline
```

```expected hidden
empty: [] [] [] 0
filter-none: []
pipeline: [int*, char*, bool*, short*]
```

```checks
must static_assert :: Test your algorithms with static_assert.
mustnot std::tuple :: Work on type_list directly.
```
:::

:::exercise Units with dimensions {hard}
Physical quantities carry dimensions, and mixing them up is a classic, expensive bug. Build a tiny units
library where the **dimension is part of the type**, so that adding meters to seconds doesn't compile.

- `template <int Kg, int M, int S> struct Quantity { double value; };` with the exponents of kilograms,
  meters and seconds as template arguments. Provide aliases `Mass = Quantity<1,0,0>`,
  `Length = Quantity<0,1,0>`, `Time = Quantity<0,0,1>`.
- `+` and `-` only between quantities of the **same** dimension. `*` and `/` between any two quantities,
  adding or subtracting the exponents. `double * Quantity` and `Quantity * double` scale.
- `std::string unit_of(const Quantity<Kg, M, S>&)` builds the unit text **from the exponents**: the
  symbols `kg`, `m`, `s` in that order, separated by single spaces, each followed by `^E` unless its
  exponent is 1, and omitted when its exponent is 0. A dimensionless quantity has an empty unit.
- In your solution, `static_assert` (using a `requires`-expression) that `Length + Time` is invalid and
  that `Length + Length` is valid.

**Input:** commands, one per line. **Output:** one line per command: the value (default stream format),
then a space and the unit if the unit isn't empty.

| Command | Computation |
| --- | --- |
| `sum A B` | `Length{A} + Length{B}` |
| `area W H` | `Length{W} * Length{H}` |
| `velocity D T` | `Length{D} / Time{T}` |
| `accel D T` | `Length{D} / (Time{T} * Time{T})` |
| `force KG D T` | `Mass{KG} * Length{D} / (Time{T} * Time{T})` |
| `energy KG V` | `0.5 * Mass{KG} * v * v` where `v = Length{V} / Time{1}` |
| `power KG D T` | the force from `force KG D T`, times `Length{D}`, divided by `Time{T}` |
| `ratio A B` | `Length{A} / Length{B}` |
| `freq T` | `Quantity<0,0,0>{1} / Time{T}` |

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <iostream>
#include <string>

template <int Kg, int M, int S>
struct Quantity {
    double value;
};

using Scalar = Quantity<0, 0, 0>;
using Mass = Quantity<1, 0, 0>;
using Length = Quantity<0, 1, 0>;
using Time = Quantity<0, 0, 1>;

template <int K, int M, int S>
Quantity<K, M, S> operator+(Quantity<K, M, S> a, Quantity<K, M, S> b) { return {a.value + b.value}; }
template <int K, int M, int S>
Quantity<K, M, S> operator-(Quantity<K, M, S> a, Quantity<K, M, S> b) { return {a.value - b.value}; }

template <int K1, int M1, int S1, int K2, int M2, int S2>
Quantity<K1 + K2, M1 + M2, S1 + S2> operator*(Quantity<K1, M1, S1> a, Quantity<K2, M2, S2> b) {
    return {a.value * b.value};
}
template <int K1, int M1, int S1, int K2, int M2, int S2>
Quantity<K1 - K2, M1 - M2, S1 - S2> operator/(Quantity<K1, M1, S1> a, Quantity<K2, M2, S2> b) {
    return {a.value / b.value};
}
template <int K, int M, int S>
Quantity<K, M, S> operator*(double k, Quantity<K, M, S> q) { return {k * q.value}; }
template <int K, int M, int S>
Quantity<K, M, S> operator*(Quantity<K, M, S> q, double k) { return {q.value * k}; }

template <int K, int M, int S>
std::string unit_of(const Quantity<K, M, S>&) {
    std::string out;
    auto part = [&out](const char* sym, int e) {
        if (e == 0) return;
        if (!out.empty()) out += ' ';
        out += sym;
        if (e != 1) out += '^' + std::to_string(e);
    };
    part("kg", K);
    part("m", M);
    part("s", S);
    return out;
}

template <int K, int M, int S>
void print(const Quantity<K, M, S>& q) {
    std::string u = unit_of(q);
    std::cout << q.value << (u.empty() ? "" : " ") << u << '\n';
}

template <class A, class B>
concept Addable = requires (A a, B b) { a + b; };
static_assert(Addable<Length, Length>);
static_assert(!Addable<Length, Time>);
static_assert(!Addable<Mass, Scalar>);

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        double a, b, c;
        if (cmd == "sum") { std::cin >> a >> b; print(Length{a} + Length{b}); }
        else if (cmd == "area") { std::cin >> a >> b; print(Length{a} * Length{b}); }
        else if (cmd == "velocity") { std::cin >> a >> b; print(Length{a} / Time{b}); }
        else if (cmd == "accel") { std::cin >> a >> b; print(Length{a} / (Time{b} * Time{b})); }
        else if (cmd == "force") { std::cin >> a >> b >> c; print(Mass{a} * Length{b} / (Time{c} * Time{c})); }
        else if (cmd == "energy") {
            std::cin >> a >> b;
            auto v = Length{b} / Time{1};
            print(0.5 * Mass{a} * v * v);
        } else if (cmd == "power") {
            std::cin >> a >> b >> c;
            auto f = Mass{a} * Length{b} / (Time{c} * Time{c});
            print(f * Length{b} / Time{c});
        } else if (cmd == "ratio") { std::cin >> a >> b; print(Length{a} / Length{b}); }
        else if (cmd == "freq") { std::cin >> a; print(Scalar{1} / Time{a}); }
    }
}
```

```hint
Let deduction do the checking: `template <int K, int M, int S> Q<K,M,S> operator+(Q<K,M,S>, Q<K,M,S>)`
can't deduce consistent exponents from a `Length` and a `Time`, so the operator simply isn't viable.
```

```hint
`operator*` deduces two sets of exponents and returns `Quantity<K1 + K2, M1 + M2, S1 + S2>`. The unit
text is a plain function template that reads `K`, `M`, `S` from its parameter's type.
```

```hint
Test what must not compile with a concept: `template <class A, class B> concept Addable = requires (A a,
B b) { a + b; };` then `static_assert(!Addable<Length, Time>);`.
```

```stdin
sum 1.5 2
area 3 4
velocity 100 9.58
force 2 3 1
```

```expected
3.5 m
12 m^2
10.4384 m s^-1
6 kg m s^-2
```

```stdin
accel 10 2
energy 2 3
power 1 2 2
ratio 6 4
freq 0.5
```

```expected hidden
2.5 m s^-2
9 kg m^2 s^-2
0.5 kg m^2 s^-3
1.5
2 s^-1
```

```stdin
sum -1 1
area 0.5 0.5
force 0 1 1
velocity 0 1
```

```expected hidden
0 m
0.25 m^2
0 kg m s^-2
0 m s^-1
```

```checks
must static_assert\s*\(\s*! :: static_assert that mixing dimensions doesn't compile.
must template\s*<\s*int\s+\w+\s*,\s*int\s+\w+\s*,\s*int\s+\w+\s*> :: Put the exponents in the type as int template parameters.
```
:::

:::exercise Expression templates {hard}
`r = a + b * k - c` on vectors normally creates a temporary vector for every operator: three loops and
three allocations. **Expression templates** make each operator return a lightweight node describing the
computation; the whole expression is evaluated in **one loop**, element by element, when it is assigned
to a `Vec`.

Write:

- `class Vec` holding `std::vector<double>`, with `static inline int constructed` counting **every `Vec`
  object constructed** (all constructors except the move constructor, if you write one), `size()`,
  `double operator[](std::size_t) const` and `double& operator[](std::size_t)`;
- expression nodes for `e1 + e2`, `e1 - e2`, `e * k` and `k * e` (`k` a `double`), where `e1`, `e2`, `e`
  are `Vec`s or other expressions. A node computes element `i` on demand. Constrain the operators so they
  only apply to vector expressions;
- a `Vec` constructor from any expression, and assignment from any expression that writes **in place**
  without constructing a `Vec` (sizes always match), so `a = b + a` works element by element;
- `double dot(const E1&, const E2&)` over any two expressions, without constructing a `Vec`.

Nodes must store `Vec` operands **by reference** and nested nodes **by value** (a reference to a
temporary node would dangle once the full-expression ends).

**Input:** `n`, then three lines of `n` numbers (vectors `a`, `b`, `c`), then a scalar `k`. **Output:**

```
r1=[a + b]
r2=[a + b * k - c]
r3=[(a - b) * k + 2 * c]
dot=dot(a + b, c)
a=[a after a = b + a]
constructed=N
```

Vectors print as `[x1 x2 ...]` with single spaces and default number format (`[]` when empty).

```cpp starter
#include <iostream>
#include <vector>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <concepts>
#include <cstddef>
#include <iostream>
#include <type_traits>
#include <vector>

template <class E>
concept VecExpr = requires (const E& e, std::size_t i) {
    { e[i] } -> std::convertible_to<double>;
    { e.size() } -> std::convertible_to<std::size_t>;
    requires std::remove_cvref_t<E>::is_vec_expr;
};

class Vec {
    std::vector<double> d_;
public:
    static constexpr bool is_vec_expr = true;
    static inline int constructed = 0;

    explicit Vec(std::size_t n) : d_(n) { ++constructed; }
    Vec(const Vec& o) : d_(o.d_) { ++constructed; }
    Vec& operator=(const Vec&) = default;

    template <VecExpr E>
    Vec(const E& e) : d_(e.size()) {
        ++constructed;
        for (std::size_t i = 0; i < d_.size(); ++i) d_[i] = e[i];
    }
    template <VecExpr E>
    Vec& operator=(const E& e) {
        for (std::size_t i = 0; i < d_.size(); ++i) d_[i] = e[i];   // in place: each element reads only index i
        return *this;
    }

    std::size_t size() const { return d_.size(); }
    double operator[](std::size_t i) const { return d_[i]; }
    double& operator[](std::size_t i) { return d_[i]; }
};

// Vec operands by reference, nested expression nodes by value.
template <class E>
using stored_t = std::conditional_t<std::is_same_v<std::remove_cvref_t<E>, Vec>, const Vec&, std::remove_cvref_t<E>>;

template <class L, class R, class Op>
struct Binary {
    static constexpr bool is_vec_expr = true;
    stored_t<L> l;
    stored_t<R> r;
    std::size_t size() const { return l.size(); }
    double operator[](std::size_t i) const { return Op{}(l[i], r[i]); }
};

template <class E>
struct Scaled {
    static constexpr bool is_vec_expr = true;
    stored_t<E> e;
    double k;
    std::size_t size() const { return e.size(); }
    double operator[](std::size_t i) const { return e[i] * k; }
};

struct Plus { double operator()(double a, double b) const { return a + b; } };
struct Minus { double operator()(double a, double b) const { return a - b; } };

template <VecExpr L, VecExpr R>
Binary<L, R, Plus> operator+(const L& l, const R& r) { return {l, r}; }
template <VecExpr L, VecExpr R>
Binary<L, R, Minus> operator-(const L& l, const R& r) { return {l, r}; }
template <VecExpr E>
Scaled<E> operator*(const E& e, double k) { return {e, k}; }
template <VecExpr E>
Scaled<E> operator*(double k, const E& e) { return {e, k}; }

template <VecExpr A, VecExpr B>
double dot(const A& a, const B& b) {
    double s = 0;
    for (std::size_t i = 0; i < a.size(); ++i) s += a[i] * b[i];
    return s;
}

void print(const char* name, const Vec& v) {
    std::cout << name << "=[";
    for (std::size_t i = 0; i < v.size(); ++i) std::cout << (i ? " " : "") << v[i];
    std::cout << "]\n";
}

int main() {
    std::size_t n;
    std::cin >> n;
    Vec a(n), b(n), c(n);
    for (std::size_t i = 0; i < n; ++i) std::cin >> a[i];
    for (std::size_t i = 0; i < n; ++i) std::cin >> b[i];
    for (std::size_t i = 0; i < n; ++i) std::cin >> c[i];
    double k;
    std::cin >> k;

    Vec r1 = a + b;
    Vec r2 = a + b * k - c;
    Vec r3 = (a - b) * k + 2.0 * c;
    print("r1", r1);
    print("r2", r2);
    print("r3", r3);
    std::cout << "dot=" << dot(a + b, c) << '\n';
    a = b + a;
    print("a", a);
    std::cout << "constructed=" << Vec::constructed << '\n';
}
```

```hint
Give every node and `Vec` a marker `static constexpr bool is_vec_expr = true;` and define a concept
requiring it plus `e[i]` and `e.size()`. Constrain all operators with it, so `2.0 * c` picks your
scaling operator and nothing else is hijacked.
```

```hint
A node like `template <class L, class R, class Op> struct Binary { stored_t<L> l; stored_t<R> r; ... }`
where `stored_t<E>` is `const Vec&` for `Vec` and the node type itself otherwise. `operator[]` computes
`Op{}(l[i], r[i])`.
```

```hint
The count should be 6: `a`, `b`, `c` and the three results. Assignment from an expression and `dot` must
not create any `Vec`.
```

```stdin
3
1 2 3
4 5 6
1 1 1
2
```

```expected
r1=[5 7 9]
r2=[8 11 14]
r3=[-4 -4 -4]
dot=21
a=[5 7 9]
constructed=6
```

```stdin
0


3
```

```expected hidden
r1=[]
r2=[]
r3=[]
dot=0
a=[]
constructed=6
```

```stdin
4
0.5 -1 2 10
1 1 1 1
-2 0 3 0.25
-0.5
```

```expected hidden
r1=[1.5 0 3 11]
r2=[2 -1.5 -1.5 9.25]
r3=[-3.75 1 5.5 -4]
dot=8.75
a=[1.5 0 3 11]
constructed=6
```

```checks
mustnot \bvirtual\b :: Expression templates are resolved at compile time; no virtual functions.
must requires|enable_if :: Constrain the operators to vector expressions.
```
:::

:::exercise Instrumentation mixin {hard}
Write a CRTP mixin `Instrumented<D>` that counts, **separately for each class** `D` deriving from it, how
many objects were created (by any constructor), copy-constructed, move-constructed, copy-assigned,
move-assigned and destroyed, how many are alive, and the peak number alive at once. It must work for
classes that **don't write any special member functions** themselves: their implicitly generated ones call
the base's, so the base's special members do the counting.

`Instrumented<D>` also provides `static void report()`, printing

```
NAME: created=A copies=B moves=C copy-assigns=D move-assigns=E destroyed=F alive=G peak=H
```

where `NAME` is `D::name` (a `static constexpr const char*` in each derived class). Use exactly these
two classes:

```cpp
struct Widget : Instrumented<Widget> {
    static constexpr const char* name = "Widget";
    std::string label = "w";
};
struct Gadget : Instrumented<Gadget> {
    static constexpr const char* name = "Gadget";
    std::vector<int> data{1, 2, 3};
};
```

Your `main` keeps `std::optional<Widget> w[3]` and `std::optional<Gadget> g[3]` and runs commands, where
`T` is `W` or `G` and selects the array:

| Command | Code |
| --- | --- |
| `make T i` | `x[i].emplace();` |
| `copy T i j` | `x[j] = x[i];` |
| `move T i j` | `x[j] = std::move(x[i]);` |
| `drop T i` | `x[i].reset();` |
| `temp T` | `{ X t; X u = std::move(t); X v = u; }` (with `X` the class) |
| `report` | `Widget::report();` then `Gadget::report();` |

(Remember how `std::optional` assigns: engaged to engaged assigns the values, engaged to empty constructs
one, empty to engaged destroys the target's value.)

```cpp starter
#include <iostream>
#include <optional>
#include <string>
#include <vector>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <iostream>
#include <optional>
#include <string>
#include <utility>
#include <vector>

template <class D>
class Instrumented {
    struct Counters {
        int created = 0, copies = 0, moves = 0, copy_assigns = 0, move_assigns = 0, destroyed = 0, alive = 0, peak = 0;
    };
    static inline Counters c_{};
    static void born() {
        ++c_.created;
        if (++c_.alive > c_.peak) c_.peak = c_.alive;
    }

protected:
    Instrumented() { born(); }
    Instrumented(const Instrumented&) { born(); ++c_.copies; }
    Instrumented(Instrumented&&) noexcept { born(); ++c_.moves; }
    Instrumented& operator=(const Instrumented&) { ++c_.copy_assigns; return *this; }
    Instrumented& operator=(Instrumented&&) noexcept { ++c_.move_assigns; return *this; }
    ~Instrumented() { ++c_.destroyed; --c_.alive; }

public:
    static void report() {
        std::cout << D::name << ": created=" << c_.created << " copies=" << c_.copies << " moves=" << c_.moves
                  << " copy-assigns=" << c_.copy_assigns << " move-assigns=" << c_.move_assigns
                  << " destroyed=" << c_.destroyed << " alive=" << c_.alive << " peak=" << c_.peak << '\n';
    }
};

struct Widget : Instrumented<Widget> {
    static constexpr const char* name = "Widget";
    std::string label = "w";
};
struct Gadget : Instrumented<Gadget> {
    static constexpr const char* name = "Gadget";
    std::vector<int> data{1, 2, 3};
};

template <class X>
void run(std::optional<X> (&x)[3], const std::string& cmd) {
    int i, j;
    if (cmd == "make") { std::cin >> i; x[i].emplace(); }
    else if (cmd == "copy") { std::cin >> i >> j; x[j] = x[i]; }
    else if (cmd == "move") { std::cin >> i >> j; x[j] = std::move(x[i]); }
    else if (cmd == "drop") { std::cin >> i; x[i].reset(); }
    else if (cmd == "temp") { X t; X u = std::move(t); X v = u; }
}

int main() {
    std::optional<Widget> w[3];
    std::optional<Gadget> g[3];
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "report") {
            Widget::report();
            Gadget::report();
            continue;
        }
        char t;
        std::cin >> t;
        if (t == 'W') run(w, cmd);
        else run(g, cmd);
    }
}
```

```hint
Each `Instrumented<D>` instantiation is a separate class, so a `static inline` counters struct inside it
is automatically per-type.
```

```hint
Define all six special members in the mixin (protected is a good choice) and count in each.
`Widget`'s implicit copy constructor calls `Instrumented<Widget>`'s copy constructor, its implicit move
assignment calls the base's move assignment, and so on.
```

```hint
Make the mixin's move operations `noexcept`, or `Widget`'s implicit move constructor won't be `noexcept`
either. (It doesn't change the counts here, but containers like `std::vector` would copy instead of move.)
```

```stdin
make W 0
copy W 0 1
move W 1 2
report
```

```expected
Widget: created=3 copies=1 moves=1 copy-assigns=0 move-assigns=0 destroyed=0 alive=3 peak=3
Gadget: created=0 copies=0 moves=0 copy-assigns=0 move-assigns=0 destroyed=0 alive=0 peak=0
```

```stdin
make G 0
make G 1
copy G 0 1
move G 0 1
drop G 0
temp W
make G 2
drop G 2
make G 0
report
```

```expected hidden
Widget: created=3 copies=1 moves=1 copy-assigns=0 move-assigns=0 destroyed=3 alive=0 peak=3
Gadget: created=4 copies=0 moves=0 copy-assigns=1 move-assigns=1 destroyed=2 alive=2 peak=2
```

```stdin
report
make W 0
make W 0
copy W 1 0
copy W 0 1
copy W 0 1
move W 1 2
move W 1 0
report
```

```expected hidden
Widget: created=0 copies=0 moves=0 copy-assigns=0 move-assigns=0 destroyed=0 alive=0 peak=0
Gadget: created=0 copies=0 moves=0 copy-assigns=0 move-assigns=0 destroyed=0 alive=0 peak=0
Widget: created=2 copies=0 moves=0 copy-assigns=0 move-assigns=0 destroyed=2 alive=0 peak=1
Gadget: created=0 copies=0 moves=0 copy-assigns=0 move-assigns=0 destroyed=0 alive=0 peak=0
```

```checks
must (class|struct)\s+Instrumented :: Write the Instrumented mixin.
must Instrumented\s*\(\s*Instrumented\s*&& :: Count moves in the mixin's move constructor.
mustnot \bvirtual\b :: Use CRTP, not virtual functions.
```
:::

:::exercise Compile-time checked format {hard}
Write `template <fixed_string F, class... Args> std::string fmt(const Args&... args)` that formats its
arguments into the format string `F`, **validating `F` against the arguments at compile time** like
`std::format` does:

- `{}` is an automatic placeholder (arguments are used in order);
- `{N}` with a single digit `N` is a manual placeholder referring to argument `N`; it may be repeated;
- `{{` and `}}` produce literal `{` and `}`;
- every other `{` or `}` is a malformed format string.

Compile-time rules, each enforced by a `static_assert` in `fmt`: the format string is well-formed; it
doesn't mix automatic and manual placeholders; with automatic placeholders their count equals
`sizeof...(Args)`; with manual placeholders every index is less than `sizeof...(Args)`. Analyze the
string with a `constexpr` (or `consteval`) function. Values are converted to text with `operator<<` on a
`std::ostringstream`.

So `fmt<"{} {}">(1)`, `fmt<"{0} {}">(1, 2)`, `fmt<"{2}">(1, 2)` and `fmt<"a } b">()` must not compile.

**Input:** commands. **Output:** one formatted line per command:

| Command | Call |
| --- | --- |
| `greet NAME AGE` (AGE an int) | `fmt<"Hello {}, you are {} years old">(name, age)` |
| `swap A B` (words) | `fmt<"{1} {0}">(a, b)` |
| `braces X` (word) | `fmt<"{{{}}} and }}{{">(x)` |
| `repeat W` (word) | `fmt<"{0}-{0}-{0}">(w)` |
| `point X Y` (doubles) | `fmt<"({}, {})">(x, y)` |
| `none` | `fmt<"no placeholders">()` |

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <array>
#include <cstddef>
#include <iostream>
#include <sstream>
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

struct FormatInfo {
    bool well_formed = true;
    bool has_auto = false;
    bool has_manual = false;
    std::size_t autos = 0;
    std::size_t max_manual_plus_one = 0;
};

consteval FormatInfo analyze(std::string_view f) {
    FormatInfo info;
    for (std::size_t i = 0; i < f.size(); ++i) {
        char c = f[i];
        if (c == '{') {
            if (i + 1 < f.size() && f[i + 1] == '{') { ++i; continue; }
            if (i + 1 < f.size() && f[i + 1] == '}') { info.has_auto = true; ++info.autos; ++i; continue; }
            if (i + 2 < f.size() && f[i + 1] >= '0' && f[i + 1] <= '9' && f[i + 2] == '}') {
                info.has_manual = true;
                std::size_t idx = static_cast<std::size_t>(f[i + 1] - '0') + 1;
                if (idx > info.max_manual_plus_one) info.max_manual_plus_one = idx;
                i += 2;
                continue;
            }
            info.well_formed = false;
        } else if (c == '}') {
            if (i + 1 < f.size() && f[i + 1] == '}') { ++i; continue; }
            info.well_formed = false;
        }
    }
    return info;
}

template <class T>
std::string to_text(const T& x) {
    std::ostringstream os;
    os << x;
    return os.str();
}

template <fixed_string F, class... Args>
std::string fmt(const Args&... args) {
    constexpr FormatInfo info = analyze(F.view());
    static_assert(info.well_formed, "malformed format string");
    static_assert(!(info.has_auto && info.has_manual), "cannot mix automatic and manual placeholders");
    static_assert(info.has_manual || info.autos == sizeof...(Args), "wrong number of arguments");
    static_assert(!info.has_manual || info.max_manual_plus_one <= sizeof...(Args), "placeholder index out of range");

    const std::array<std::string, sizeof...(Args)> texts{to_text(args)...};
    constexpr std::string_view f = F.view();
    std::string out;
    std::size_t next = 0;
    for (std::size_t i = 0; i < f.size(); ++i) {
        if (f[i] == '{' && f[i + 1] == '{') { out += '{'; ++i; }
        else if (f[i] == '}') { out += '}'; ++i; }   // validated: always "}}"
        else if (f[i] == '{' && f[i + 1] == '}') { out += texts[next++]; ++i; }
        else if (f[i] == '{') { out += texts[static_cast<std::size_t>(f[i + 1] - '0')]; i += 2; }
        else out += f[i];
    }
    return out;
}

static_assert(analyze("{} {}").autos == 2);
static_assert(!analyze("a } b").well_formed);
static_assert(!analyze("{x}").well_formed);

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "greet") {
            std::string name;
            int age;
            std::cin >> name >> age;
            std::cout << fmt<"Hello {}, you are {} years old">(name, age) << '\n';
        } else if (cmd == "swap") {
            std::string a, b;
            std::cin >> a >> b;
            std::cout << fmt<"{1} {0}">(a, b) << '\n';
        } else if (cmd == "braces") {
            std::string x;
            std::cin >> x;
            std::cout << fmt<"{{{}}} and }}{{">(x) << '\n';
        } else if (cmd == "repeat") {
            std::string w;
            std::cin >> w;
            std::cout << fmt<"{0}-{0}-{0}">(w) << '\n';
        } else if (cmd == "point") {
            double x, y;
            std::cin >> x >> y;
            std::cout << fmt<"({}, {})">(x, y) << '\n';
        } else if (cmd == "none") {
            std::cout << fmt<"no placeholders">() << '\n';
        }
    }
}
```

```hint
The format string must be a template argument for its contents to be usable in `static_assert`, so you
need the `fixed_string` class from the lesson (a structural type with a `constexpr` constructor from a
`const char (&)[N]`).
```

```hint
Write `consteval FormatInfo analyze(std::string_view)` that scans the string once and records: malformed
or not, whether automatic and manual placeholders occur, the number of automatic ones, and the largest
manual index. Then `constexpr FormatInfo info = analyze(F.view());` in `fmt` feeds four
`static_assert`s.
```

```hint
At run time, convert all arguments to strings first (`std::array<std::string, sizeof...(Args)>
texts{to_text(args)...};`), then walk the format string again, appending literal text and
`texts[index]` for placeholders.
```

```stdin
greet Ada 36
swap left right
braces x
none
```

```expected
Hello Ada, you are 36 years old
right left
{x} and }{
no placeholders
```

```stdin
repeat ha
point 1.5 -2
greet Bjarne 0
```

```expected hidden
ha-ha-ha
(1.5, -2)
Hello Bjarne, you are 0 years old
```

```stdin
braces {}
swap a a
point 0 0
repeat -
```

```expected hidden
{{}} and }{
a a
(0, 0)
-----
```

```checks
must static_assert :: Validate the format string with static_assert.
must consteval|constexpr :: Analyze the format string at compile time.
must template\s*<\s*fixed_string :: Pass the format string as a template argument.
```
:::
