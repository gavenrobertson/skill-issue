---
title: Handling Numeric Errors and Testing Numeric Code
summary: What happens on domain errors, poles and overflow (NaN, errno and the floating-point exception flags in <cfenv>), strategies for reporting numeric failures with std::optional, exceptions or checks at the end, and how to test numeric code with tolerances, known exact cases, convergence rates and property tests driven by a deterministic random generator.
---

## What goes wrong, and what the library does

`<cmath>` classifies failures into three kinds:

| Error | Example | Result | Flag raised |
| --- | --- | --- | --- |
| **domain error**: no meaningful result | `sqrt(-1)`, `log(-1)`, `acos(2)`, `pow(-8, 1/3.)` | NaN | `FE_INVALID` |
| **pole error**: exact infinity | `log(0)`, `pow(0, -1)`, `atanh(1)` | `+-inf` | `FE_DIVBYZERO` |
| **range error**: too large or too small | `exp(1000)`, `exp(-1000)` | `+-inf` (or `HUGE_VAL`), or a tiny/zero value | `FE_OVERFLOW`, `FE_UNDERFLOW` |

The same flags are raised by plain arithmetic (`0.0 * inf` is invalid, overflow in `1e308 * 10`). Two reporting
mechanisms exist, selected by `math_errhandling`:

- **`errno`** set to `EDOM` or `ERANGE` (`MATH_ERRNO`). GCC keeps this behavior by default; `-fno-math-errno`
  (part of `-ffast-math`) turns it off, which lets `std::sqrt` compile to a single instruction.
- **Floating-point exception flags** (`MATH_ERREXCEPT`), the IEEE mechanism: *sticky* status bits that stay set
  until you clear them. `<cfenv>` reads and clears them:

```cpp run
#include <cfenv>
#include <cmath>
#include <iostream>

void report(const char* what) {
    std::cout << what << ':';
    if (std::fetestexcept(FE_INVALID)) std::cout << " invalid";
    if (std::fetestexcept(FE_DIVBYZERO)) std::cout << " divbyzero";
    if (std::fetestexcept(FE_OVERFLOW)) std::cout << " overflow";
    if (std::fetestexcept(FE_UNDERFLOW)) std::cout << " underflow";
    std::cout << '\n';
    std::feclearexcept(FE_ALL_EXCEPT);
}

int main() {
    volatile double minus_one = -1, zero = 0, big = 1000;   // volatile: computed at run time
    volatile double r;                                       // volatile: computed before the flags are read
    std::feclearexcept(FE_ALL_EXCEPT);
    r = std::sqrt(minus_one);  report("sqrt(-1)");
    r = std::log(zero);        report("log(0)");
    r = std::exp(big);         report("exp(1000)");
    r = std::exp(-big);        report("exp(-1000)");
    (void)r;
}
```

```output
sqrt(-1): invalid
log(0): divbyzero
exp(1000): overflow
exp(-1000): underflow
```

The flags are **sticky**: clear them, run a whole computation, and check once at the end whether anything
invalid happened anywhere. That costs nothing per operation. (glibc also has `feenableexcept`, a non-standard
extension that makes the CPU *trap* on an invalid operation, delivering `SIGFPE` at the exact faulting
instruction: an excellent debugging tool for finding where the first NaN came from.)

> **Warning:** The compiler doesn't know that floating-point operations write the flags, so it may move them
> across your `fetestexcept` calls or evaluate them at compile time. Keep the operands and results `volatile`
> (as above) or compile with `-frounding-math`/`-ftrapping-math` when you depend on precise flag behavior.

## Strategies for numeric failures

There is no single right answer; choose per layer:

1. **Validate inputs** at the boundary of your library: a negative variance, a non-positive step size, a
   singular matrix. Report them like any other error (`std::invalid_argument`, `std::domain_error`, an error code),
   *before* computing nonsense.
2. **Return "maybe a result"** from functions that can legitimately fail on valid inputs: `std::optional<double>`
   for "no root in this bracket", or C++23's `std::expected<double, Error>` to say *why*. The caller is forced to
   look.
3. **Let NaN propagate** through a hot loop (checking every operation is expensive) and check the final result
   with `std::isfinite`, or check the sticky flags once.
4. **Iteration limits** for every iterative method, with a clear "did not converge" outcome rather than a silently
   returned last iterate.

> **Pitfall:** NaN silently breaks code that assumes ordering: `if (x > max) max = x;` skips NaNs (so the result
> depends on where the NaN is), `std::clamp(nan, 0.0, 1.0)` returns NaN, `std::sort` with NaNs is undefined
> behavior, and `x == x` checks are folded away under `-ffast-math`. Decide explicitly what NaN means at each
> boundary.

## Testing numeric code

You can't test floating-point results with `==`. Good numeric tests combine several techniques:

**Tolerances derived from the analysis.** Compare with `|computed - expected| <= atol + rtol * |expected|`, where
`rtol` reflects the method's accuracy: `1e-14` for a few correctly rounded operations, `1e-8` for a numerical
derivative, `tol` itself for an adaptive integrator. A tiny helper makes failures informative:

```cpp run
#include <cmath>
#include <format>
#include <iostream>

int failures = 0;

void check_close(const char* what, double got, double want, double rtol, double atol = 0) {
    const double err = std::abs(got - want);
    if (!(err <= atol + rtol * std::abs(want))) {      // written so that NaN fails
        ++failures;
        std::cout << std::format("FAIL {}: got {:.17g}, want {:.17g}, error {:.2e}\n", what, got, want, err);
    }
}

int main() {
    check_close("sum of tenths", 0.1 + 0.2, 0.3, 1e-15);
    check_close("sqrt(2)^2", std::sqrt(2.0) * std::sqrt(2.0), 2.0, 1e-15);
    check_close("tiny", 1e-300, 0.0, 1e-15);                     // fails: needs an absolute tolerance
    check_close("nan", std::nan(""), 1.0, 1.0);                  // fails: NaN is never close
    std::cout << failures << " failures\n";
}
```

```output
FAIL tiny: got 1e-300, want 0, error 1.00e-300
FAIL nan: got nan, want 1, error nan
2 failures
```

**Exact special cases.** Many methods are exact on some inputs: Simpson on cubics, Gauss-Legendre with `n` points
on degree `2n - 1`, RK4 on `y' = polynomial of degree 3 in t`, linear interpolation on linear data, Newton on a
linear function (one step). Test those with tight tolerances; they catch formula bugs that loose tolerances miss.

**Convergence rates.** Run with `h`, `h/2`, `h/4` and check that the error ratio is about `2^p` for an order-`p`
method. A bug that keeps the method convergent but drops its order (a wrong RK4 coefficient!) is invisible to an
accuracy test with a generous tolerance, and obvious in a rate test.

**Properties.** Instead of a few hand-picked inputs, generate thousands and check relations that must hold:
`sin^2 + cos^2 = 1`, `exp(log(x)) ~ x`, symmetry `f(-x) = -f(x)`, monotonicity, conservation (energy, mass), or
the **backward error** of a solver (plug the computed root back in: the residual must be small relative to the
size of the terms). Use a **deterministic** generator so that failures are reproducible: `std::mt19937_64`'s output
sequence is fixed by the standard, but the *distributions* (`std::uniform_real_distribution` and friends) are not,
and differ between standard libraries. Map the raw bits yourself:

```cpp
std::mt19937_64 gen(42);                              // same sequence on every platform
auto uniform01 = [&] { return static_cast<double>(gen() >> 11) * 0x1p-53; };   // 53 random bits in [0, 1)
```

**Reference implementations.** Compare against a slower, simpler, or higher-precision computation (a long-double
or multiprecision version, an exact integer computation, a different algorithm).

:::quiz
After `std::feclearexcept(FE_ALL_EXCEPT)`, a loop performs a million operations, one of which is `0.0 * inf`.
What does `std::fetestexcept(FE_INVALID)` report after the loop?

- [ ] Nothing: the flag was overwritten by the later, valid operations.
- [x] `FE_INVALID` is set: the flags are sticky until cleared.
- [ ] The program was terminated with `SIGFPE`.
- [ ] It depends on whether the result was used.

IEEE status flags are sticky: once raised they stay set until cleared explicitly. Traps (`SIGFPE`) only happen if
you enable them with a non-standard call like `feenableexcept`.
:::

:::quiz
Why shouldn't a portable property test use `std::uniform_real_distribution` to generate its inputs?

- [ ] It's too slow.
- [x] Its exact output for a given engine state is not specified by the standard, so another standard library may generate different inputs.
- [ ] It can't generate negative numbers.
- [ ] It isn't random enough.

Engines like `std::mt19937_64` produce a fully specified sequence; the distribution algorithms are left to the
implementation. Mapping the engine's bits yourself makes the test inputs identical everywhere.
:::

:::exercise Checked square root {easy}
Write `std::optional<double> checked_sqrt(double x)` that returns `std::nullopt` for negative numbers and NaN, and
the square root otherwise.

**Input:** tokens converted with `std::strtod` until the input ends.
**Output:** the square root formatted `{:.6f}`, or `domain error`.

```cpp starter
#include <cmath>
#include <cstdlib>
#include <format>
#include <iostream>
#include <optional>
#include <string>

int main() {
    std::string token;
    while (std::cin >> token) {
        const double x = std::strtod(token.c_str(), nullptr);
    }
}
```

```cpp solution
#include <cmath>
#include <cstdlib>
#include <format>
#include <iostream>
#include <optional>
#include <string>

std::optional<double> checked_sqrt(double x) {
    if (!(x >= 0)) return std::nullopt;      // also rejects NaN
    return std::sqrt(x);
}

int main() {
    std::string token;
    while (std::cin >> token) {
        const auto r = checked_sqrt(std::strtod(token.c_str(), nullptr));
        if (r) std::cout << std::format("{:.6f}\n", *r);
        else std::cout << "domain error\n";
    }
}
```

```hint
`if (x < 0)` lets NaN through (the comparison is false). Write the condition so that NaN fails it:
`if (!(x >= 0))`.
```

```stdin
4 2 -1 0
```

```expected
2.000000
1.414214
domain error
0.000000
```

```stdin
nan 1e10 -inf inf 0.25 -1e-300
```

```expected hidden
domain error
100000.000000
domain error
inf
0.500000
domain error
```

```checks
must std::optional :: Return a std::optional<double>.
must nullopt :: Return std::nullopt on a domain error.
```
:::

:::exercise Floating-point exception report {medium}
Evaluate library calls and report which IEEE exception flags each one raised.

**Input:** lines `f x` or `pow x y` until the input ends, where `f` is `sqrt`, `log` or `exp`; numbers are converted
with `std::strtod`.

**Output:** per line, the result followed by the raised flags among `invalid`, `divbyzero`, `overflow` and
`underflow` (in that order, separated by spaces), or `none`:

```
RESULT : FLAGS
```

Print a NaN result as `nan` (check with `std::isnan`), infinities as `inf`/`-inf`, and other results with
`{:.6e}`. Ignore the `inexact` flag.

Clear the flags before each call with `std::feclearexcept(FE_ALL_EXCEPT)`, store the result in a `volatile double`,
then test them with `std::fetestexcept`.

```cpp starter
#include <cfenv>
#include <cmath>
#include <cstdlib>
#include <format>
#include <iostream>
#include <string>

int main() {
    std::string f, token;
    while (std::cin >> f >> token) {
    }
}
```

```cpp solution
#include <cfenv>
#include <cmath>
#include <cstdlib>
#include <format>
#include <iostream>
#include <string>

double number(const std::string& token) { return std::strtod(token.c_str(), nullptr); }

int main() {
    std::string f, token;
    while (std::cin >> f >> token) {
        const double x = number(token);
        double y = 0;
        if (f == "pow") {
            std::string second;
            std::cin >> second;
            y = number(second);
        }
        std::feclearexcept(FE_ALL_EXCEPT);
        volatile double r;
        if (f == "sqrt") r = std::sqrt(x);
        else if (f == "log") r = std::log(x);
        else if (f == "exp") r = std::exp(x);
        else r = std::pow(x, y);
        const double result = r;

        std::string flags;
        if (std::fetestexcept(FE_INVALID)) flags += " invalid";
        if (std::fetestexcept(FE_DIVBYZERO)) flags += " divbyzero";
        if (std::fetestexcept(FE_OVERFLOW)) flags += " overflow";
        if (std::fetestexcept(FE_UNDERFLOW)) flags += " underflow";
        if (flags.empty()) flags = " none";

        std::string shown;
        if (std::isnan(result)) shown = "nan";
        else if (std::isinf(result)) shown = result > 0 ? "inf" : "-inf";
        else shown = std::format("{:.6e}", result);
        std::cout << shown << " :" << flags << '\n';
    }
}
```

```hint
Read all the arguments **before** clearing the flags: parsing numbers can raise flags of its own (`strtod` of
`1e-400` underflows).
```

```stdin
sqrt 4
sqrt -1
log 0
exp 1000
```

```expected
2.000000e+00 : none
nan : invalid
-inf : divbyzero
inf : overflow
```

```stdin
exp -1000
log -2
pow 0 -1
pow -8 0.3333333333333333
pow 2 10
exp 1
```

```expected hidden
0.000000e+00 : underflow
nan : invalid
inf : divbyzero
nan : invalid
1.024000e+03 : none
2.718282e+00 : none
```

```checks
must fetestexcept :: Read the flags with std::fetestexcept.
must feclearexcept :: Clear the flags before each call.
```
:::

:::exercise Property test for quadratic solvers {medium}
Use a property test to compare the textbook quadratic formula with the stable one.

**Generator:** `std::mt19937_64 gen(seed)` and `u() = (gen() >> 11) * 0x1p-53`. For each of `n` cases, draw in
this order:

1. `r1 = (2 u() - 1) * ldexp(1.0, e1)` with `e1 = static_cast<int>(gen() % 41) - 20`;
2. `r2` the same way (a new `u()` and a new exponent);
3. `a = u() + 0.5`;

and set `b = -a * (r1 + r2)`, `c = a * r1 * r2`, `d = b * b - 4 * a * c`. If `d < 0` (rounding can do that when the
roots nearly coincide), count the case as **skipped**.

**Solvers:** `naive` returns `(-b + sqrt(d)) / (2a)` and `(-b - sqrt(d)) / (2a)`; `stable` returns `q / a` and `c / q`
with `q = -(b + copysign(sqrt(d), b)) / 2` (if `q == 0`, both roots are 0).

**Property (backward error):** a computed root `x` passes if `|a x^2 + b x + c| <= 1e-10 * (|a| x^2 + |b| |x| + |c|)`.
A solver **fails** a case if either of its roots fails.

**Input:** `seed n`.
**Output:** three lines: `naive F failures`, `stable F failures`, `skipped S`.

```cpp starter
#include <cmath>
#include <cstdint>
#include <iostream>
#include <random>

int main() {
    std::uint64_t seed;
    int n;
    std::cin >> seed >> n;
}
```

```cpp solution
#include <cmath>
#include <cstdint>
#include <iostream>
#include <random>
#include <utility>

bool passes(double a, double b, double c, double x) {
    const double residual = std::abs(a * x * x + b * x + c);
    return residual <= 1e-10 * (std::abs(a) * x * x + std::abs(b) * std::abs(x) + std::abs(c));
}

int main() {
    std::uint64_t seed;
    int n;
    std::cin >> seed >> n;
    std::mt19937_64 gen(seed);
    auto u = [&] { return static_cast<double>(gen() >> 11) * 0x1p-53; };
    auto root = [&] {
        const double m = 2 * u() - 1;
        const int e = static_cast<int>(gen() % 41) - 20;
        return m * std::ldexp(1.0, e);
    };

    int naive_failures = 0, stable_failures = 0, skipped = 0;
    for (int i = 0; i < n; ++i) {
        const double r1 = root();
        const double r2 = root();
        const double a = u() + 0.5;
        const double b = -a * (r1 + r2), c = a * r1 * r2;
        const double d = b * b - 4 * a * c;
        if (d < 0) {
            ++skipped;
            continue;
        }
        const double s = std::sqrt(d);
        const std::pair<double, double> naive{(-b + s) / (2 * a), (-b - s) / (2 * a)};
        const double q = -(b + std::copysign(s, b)) / 2;
        const std::pair<double, double> stable = q == 0 ? std::pair{0.0, 0.0} : std::pair{q / a, c / q};
        if (!passes(a, b, c, naive.first) || !passes(a, b, c, naive.second)) ++naive_failures;
        if (!passes(a, b, c, stable.first) || !passes(a, b, c, stable.second)) ++stable_failures;
    }
    std::cout << "naive " << naive_failures << " failures\nstable " << stable_failures << " failures\nskipped " << skipped << '\n';
}
```

```hint
Draw the random numbers in exactly the specified order (`r1`'s `u()` before its exponent, then `r2`, then `a`);
a different order gives a different, equally valid, test set but different counts.
```

```hint
The naive formula fails when one root is much smaller than the other: `-b` and `sqrt(d)` nearly cancel.
```

```stdin
42 1000
```

```expected
naive 177 failures
stable 0 failures
skipped 0
```

```stdin
7 10
```

```expected
naive 2 failures
stable 0 failures
skipped 0
```

```stdin
2024 20000
```

```expected hidden
naive 3584 failures
stable 0 failures
skipped 0
```

```stdin
1 0
```

```expected hidden
naive 0 failures
stable 0 failures
skipped 0
```

```checks
must mt19937_64 :: Use std::mt19937_64 for reproducible inputs.
must copysign :: Use std::copysign in the stable formula.
```
:::
