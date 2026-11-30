---
title: Generic Numeric Code and constexpr Math
summary: Writing numerical algorithms once for float and double with templates and the std::floating_point concept, choosing tolerances and accumulator types per type, avoiding accidental promotions, and computing math at compile time with constexpr functions and tables.
---

## One algorithm, several precisions

Numerical code often needs to run in more than one precision: `float` for speed and memory (graphics, machine
learning, large simulations), `double` as the default, sometimes `long double` or a multiprecision type for
reference results. Writing the algorithm once as a template avoids copy-paste divergence, and C++20 **concepts**
make the intent explicit:

```cpp
#include <concepts>     // std::floating_point, std::integral, ...

template <std::floating_point T>
T hypot_scaled(T x, T y);           // T must be float, double or long double
```

`std::floating_point<T>` is true exactly for `float`, `double` and `long double` (and their cv-qualified
versions). Constraining the template turns a call with the wrong type into a short, readable error instead of
silently doing integer arithmetic:

```cpp compile-error
#include <concepts>
#include <vector>

template <std::floating_point T>
T mean(const std::vector<T>& v) {
    T sum = 0;
    for (T x : v) sum += x;
    return sum / static_cast<T>(v.size());
}

int main() {
    std::vector<int> counts{1, 2, 4};
    return static_cast<int>(mean(counts));   // error: the constraint std::floating_point<int> is not satisfied
}
```

Without the constraint, `mean` of `{1, 2, 4}` would compile and return `7 / 3 = 2`: integer division, the
classic silent bug.

## Write tolerances in terms of `T`

Anything precision-dependent must come from the type, not from a literal: `1e-12` is a sensible relative
tolerance for `double` and an impossible one for `float` (whose epsilon is `1.2e-7`).

```cpp run
#include <cmath>
#include <concepts>
#include <format>
#include <iostream>
#include <limits>

// Newton's method for the cube root, stopping at a tolerance derived from T.
template <std::floating_point T>
T cube_root(T a, int& iterations) {
    const T tol = 4 * std::numeric_limits<T>::epsilon();
    T x = a > 1 ? a : T(1);
    for (iterations = 1; iterations <= 100; ++iterations) {
        const T next = x - (x * x * x - a) / (3 * x * x);
        if (std::abs(next - x) <= tol * std::abs(next)) return next;
        x = next;
    }
    return x;
}

int main() {
    int nf = 0, nd = 0;
    const float rf = cube_root(10.0f, nf);
    const double rd = cube_root(10.0, nd);
    std::cout << std::format("float  {:.9g} in {} iterations\ndouble {:.17g} in {} iterations\n", rf, nf, rd, nd);
}
```

```output
float  2.15443468 in 8 iterations
double 2.1544346900318838 in 10 iterations
```

Inside the template, every constant is either an integer (which converts to `T` exactly) or written as
`T(1)`. That matters because of **promotion**:

> **Pitfall:** In a `float` template, `x * 0.5` is computed in **double** (the literal `0.5` is a `double`) and
> then narrowed back on assignment. It's slower, it changes the results, and the narrowing may trigger a
> warning. Write `x * T(0.5)`, `x / 2`, or `T{0.5}`. Watch out for `std::sqrt(2.0)`, `M_PI` and other double
> constants too; `std::numbers::pi_v<T>` gives the constant in the right type.

## Choosing the accumulator type

A generic sum of `float` values should usually accumulate in `double`; a sum of `double` values in `double`
(or with a compensated algorithm). A type trait makes that a policy decision in one place:

```cpp
#include <type_traits>

template <std::floating_point T>
using accumulator_t = std::conditional_t<std::is_same_v<T, float>, double, T>;

template <std::floating_point T>
T sum(const std::vector<T>& v) {
    accumulator_t<T> s = 0;
    for (T x : v) s += x;
    return static_cast<T>(s);
}
```

For integer inputs, `<cmath>` functions already promote: `std::sqrt(2)` calls the `double` overload.

## `constexpr` math

A `constexpr` function **can** be evaluated at compile time when its arguments are constants (and must be, when
the result initializes a `constexpr` variable or appears in a `static_assert`). Since C++20 it may contain loops,
local variables and `if`, which is everything a numerical algorithm needs:

```cpp run
#include <array>
#include <cstddef>
#include <format>
#include <iostream>

// Newton's method for sqrt, usable at compile time and at run time.
constexpr double csqrt(double a) {
    if (a <= 0) return 0;
    double x = a > 1 ? a : 1;
    while (true) {
        const double next = (x + a / x) / 2;
        if (!(next < x)) return x;     // the iterates decrease until rounding stops them
        x = next;
    }
}

// A table of binomial coefficients, computed entirely by the compiler.
constexpr auto pascal = [] {
    std::array<std::array<long long, 21>, 21> c{};
    for (std::size_t n = 0; n <= 20; ++n) {
        c[n][0] = c[n][n] = 1;
        for (std::size_t k = 1; k < n; ++k) c[n][k] = c[n - 1][k - 1] + c[n - 1][k];
    }
    return c;
}();

static_assert(csqrt(16.0) == 4.0);
static_assert(pascal[20][10] == 184756);

int main() {
    constexpr double root2 = csqrt(2.0);           // computed at compile time
    std::cout << std::format("{:.17g} {}\n", root2, pascal[10][3]);
}
```

```output
1.4142135623730949 120
```

Compile-time tables (factorials, binomial coefficients, polynomial coefficients, lookup tables for
interpolation) cost nothing at run time and are verified by `static_assert`.

> **Note:** Most of `<cmath>` is **not** `constexpr` in C++20: `std::sqrt(2.0)` in a `static_assert` is an
> error in standard C++. GCC accepts many of them as an extension (it evaluates its builtins at compile time),
> so code that compiles with GCC may fail with Clang or MSVC. C++23 makes some functions `constexpr` (`std::abs`,
> `std::fmin`, `std::floor`, ...), and C++26 adds more. Until then, write your own `constexpr` versions, as
> above, when you need them at compile time. `if consteval` (C++23) and `std::is_constant_evaluated()` (C++20)
> let one function choose a compile-time algorithm and a faster run-time one.

:::quiz
In `template <std::floating_point T> T half(T x) { return x * 0.5; }`, what happens for `half(3.0f)`?

- [ ] It computes in `float`.
- [x] `x` is converted to `double`, multiplied in `double`, and the result is converted back to `float`.
- [ ] It doesn't compile, because `0.5` is not a `float`.
- [ ] It's undefined behavior.

`0.5` is a `double` literal, so the usual arithmetic conversions promote `x`. Here the result happens to be the
same, but in general it changes rounding and costs conversions. Write `x * T(0.5)` or `x / 2`.
:::

:::quiz
Which of these can initialize a `constexpr double` in portable C++20?

- [x] A call to your own `constexpr` function containing a `while` loop
- [ ] `std::sqrt(2.0)`
- [ ] `std::exp(1.0)`
- [x] `std::numbers::sqrt2`

User-written `constexpr` functions with loops are fine since C++14/20, and `<numbers>` constants are `constexpr`.
`std::sqrt` and `std::exp` aren't `constexpr` in C++20 (GCC accepts them as an extension).
:::

:::exercise Generic mean and variance {easy}
Write **one** function template, constrained with `std::floating_point`, that returns the mean and the population
variance (two-pass: first the mean, then the average squared deviation) of a `std::vector<T>`, and call it for
both `float` and `double` copies of the input.

**Input:** `n >= 1`, then `n` numbers.
**Output:** `float M V` and `double M V`, each value formatted `{:.6f}`.

The `float` version must compute in `float` throughout (no `double` literals or variables in the template).

```cpp starter
#include <concepts>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <concepts>
#include <cstddef>
#include <format>
#include <iostream>
#include <utility>
#include <vector>

template <std::floating_point T>
std::pair<T, T> mean_variance(const std::vector<T>& v) {
    T sum = 0;
    for (T x : v) sum += x;
    const T n = static_cast<T>(v.size());
    const T mean = sum / n;
    T sq = 0;
    for (T x : v) sq += (x - mean) * (x - mean);
    return {mean, sq / n};
}

int main() {
    int n;
    std::cin >> n;
    std::vector<double> d(static_cast<std::size_t>(n));
    for (auto& x : d) std::cin >> x;
    const std::vector<float> f(d.begin(), d.end());

    const auto [mf, vf] = mean_variance(f);
    const auto [md, vd] = mean_variance(d);
    std::cout << std::format("float {:.6f} {:.6f}\ndouble {:.6f} {:.6f}\n", mf, vf, md, vd);
}
```

```hint
Return a `std::pair<T, T>` and unpack it with structured bindings: `const auto [m, v] = mean_variance(f);`.
```

```hint
Read the input once as `double` and build the `float` vector from it: `std::vector<float> f(d.begin(), d.end());`.
```

```stdin
4
1 2 3 4
```

```expected
float 2.500000 1.250000
double 2.500000 1.250000
```

```stdin
3
10000.1 10000.2 10000.3
```

```expected
float 10000.200195 0.006680
double 10000.200000 0.006667
```

```stdin
1
-7.25
```

```expected hidden
float -7.250000 0.000000
double -7.250000 0.000000
```

```stdin
5
1000000.5 1000001.5 1000002.5 1000003.5 1000004.5
```

```expected hidden
float 1000002.500000 2.000000
double 1000002.500000 2.000000
```

```checks
must std::floating_point :: Constrain the template with std::floating_point.
```
:::

:::exercise constexpr square root {medium}
Implement `constexpr double csqrt(double a)` with Heron's iteration as in the lesson (start at `max(a, 1)`, stop
when the next iterate is not smaller), returning 0 for `a <= 0`. Prove at compile time with `static_assert` that
`csqrt(0.0) == 0`, `csqrt(1.0) == 1` and `csqrt(144.0) == 12`.

Then, for each input value, print `csqrt(x)` with `{:.15g}` followed by `exact` if it is bit-for-bit equal to
`std::sqrt(x)` (the correctly rounded square root) or `off by N ulp` otherwise, where `N` is the absolute
difference of their bit patterns (as `std::uint64_t`, via `std::bit_cast`).

**Input:** non-negative values until the input ends.

```cpp starter
#include <bit>
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>

int main() {
    double x;
    while (std::cin >> x) {
    }
}
```

```cpp solution
#include <bit>
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>

constexpr double csqrt(double a) {
    if (a <= 0) return 0;
    double x = a > 1 ? a : 1;
    while (true) {
        const double next = (x + a / x) / 2;
        if (!(next < x)) return x;
        x = next;
    }
}

static_assert(csqrt(0.0) == 0);
static_assert(csqrt(1.0) == 1);
static_assert(csqrt(144.0) == 12);

int main() {
    double x;
    while (std::cin >> x) {
        const double mine = csqrt(x), ref = std::sqrt(x);
        const auto a = std::bit_cast<std::uint64_t>(mine), b = std::bit_cast<std::uint64_t>(ref);
        std::cout << std::format("{:.15g} ", mine);
        if (a == b) std::cout << "exact\n";
        else std::cout << "off by " << (a > b ? a - b : b - a) << " ulp\n";
    }
}
```

```hint
A `constexpr` function may contain `while (true)` with an early `return` (since C++14). The function is also
callable at run time with values read from the input.
```

```stdin
2
9
1e-6
```

```expected
1.41421356237309 off by 1 ulp
3 exact
0.001 exact
```

```stdin
0
3
1e300
123456789
0.5
```

```expected hidden
0 exact
1.73205080756888 exact
1e+150 exact
11111.1110605556 exact
0.707106781186547 off by 1 ulp
```

```checks
must constexpr\s+double\s+csqrt :: Make csqrt a constexpr function.
must static_assert :: Check it at compile time with static_assert.
```
:::

:::exercise Compile-time Taylor coefficients {medium}
Build, **at compile time**, a `constexpr std::array<double, 18>` holding `1 / k!` for `k = 0 .. 17` (compute each
entry from the previous one: `c[k] = c[k-1] / k`), and `static_assert` that `c[0] == 1`, `c[1] == 1` and
`c[2] == 0.5`.

Use it to evaluate the Taylor polynomial of `e^x` of degree `d` (`0 <= d <= 17`) with Horner's rule:
`p = c[d]; for k = d-1 down to 0: p = p * x + c[k]`.

**Input:** lines `x d` until the input ends.
**Output:** `p` formatted `{:.10f}`, then a space and `ok` if `|p - std::exp(x)| <= 1e-12 * std::exp(x)`, else
`truncated`.

```cpp starter
#include <array>
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double x;
    int d;
    while (std::cin >> x >> d) {
    }
}
```

```cpp solution
#include <array>
#include <cmath>
#include <cstddef>
#include <format>
#include <iostream>

constexpr std::array<double, 18> inverse_factorials = [] {
    std::array<double, 18> c{};
    c[0] = 1;
    for (std::size_t k = 1; k < c.size(); ++k) c[k] = c[k - 1] / static_cast<double>(k);
    return c;
}();

static_assert(inverse_factorials[0] == 1);
static_assert(inverse_factorials[1] == 1);
static_assert(inverse_factorials[2] == 0.5);

int main() {
    double x;
    int d;
    while (std::cin >> x >> d) {
        double p = inverse_factorials[static_cast<std::size_t>(d)];
        for (int k = d - 1; k >= 0; --k) p = p * x + inverse_factorials[static_cast<std::size_t>(k)];
        const double ref = std::exp(x);
        std::cout << std::format("{:.10f} {}\n", p, std::abs(p - ref) <= 1e-12 * ref ? "ok" : "truncated");
    }
}
```

```hint
An immediately invoked lambda, `constexpr auto table = [] { ...; return c; }();`, is a neat way to run a loop at
compile time and keep the result.
```

```stdin
1 17
1 4
0.5 10
```

```expected
2.7182818285 ok
2.7083333333 truncated
1.6487212707 truncated
```

```stdin
0 0
-1 17
-0.3 2
0.25 12
```

```expected hidden
1.0000000000 ok
0.3678794412 ok
0.7450000000 truncated
1.2840254167 ok
```

```checks
must constexpr :: Build the table at compile time.
must static_assert :: Check the table with static_assert.
```
:::
