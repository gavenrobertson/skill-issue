---
title: Cancellation and Comparing Floats
summary: Why subtracting nearly equal numbers destroys significant digits, how to rewrite formulas to avoid it (conjugates, Welford's variance, log1p/expm1), and how to compare floating-point values with absolute, relative and ULP tolerances.
---

## Relative error

If the computed value `x~` approximates the true value `x`, its **absolute error** is `|x~ - x|` and its
**relative error** is `|x~ - x| / |x|`. Relative error is what floating point controls: one operation has a
relative error of at most `u ~ 1.1e-16`, and "`k` correct significant digits" means a relative error of
about `10^-k`.

## Catastrophic cancellation

Subtracting two nearly equal numbers is, by itself, **exact**. (The *Sterbenz lemma*: if `y/2 <= x <= 2y`,
then `x - y` is representable, so IEEE subtraction computes it with no error at all.) The problem is what
it does to errors that were *already there*. Suppose `a` and `b` agree in their first 12 digits and each
carries a rounding error in its 16th digit. Their difference has only about 4 trustworthy digits left: the
leading digits **cancelled**, and the garbage moved up.

Formally, if `a` and `b` have relative errors up to `u`, then `a - b` can have relative error up to

```
u x (|a| + |b|) / |a - b|
```

and that factor `(|a| + |b|) / |a - b|` can be enormous. Watch `(1 + x) - 1`, which should be `x`:

```cpp run
#include <format>
#include <iostream>

int main() {
    for (double x : {1e-3, 1e-8, 1e-12, 1e-15, 1e-17}) {
        const double y = (1.0 + x) - 1.0;
        std::cout << std::format("x = {:.0e}   (1+x)-1 = {:.15e}   relative error {:.1e}\n", x, y,
                                 (y - x) / x);
    }
}
```

```output
x = 1e-03   (1+x)-1 = 9.999999999998899e-04   relative error -1.1e-13
x = 1e-08   (1+x)-1 = 9.999999939225290e-09   relative error -6.1e-09
x = 1e-12   (1+x)-1 = 1.000088900582341e-12   relative error 8.9e-05
x = 1e-15   (1+x)-1 = 1.110223024625157e-15   relative error 1.1e-01
x = 1e-17   (1+x)-1 = 0.000000000000000e+00   relative error -1.0e+00
```

The subtraction was exact every time. The damage was done by `1 + x`, which rounded `x` to a multiple of
`2^-52`. The relative error of that rounding was only `1e-16`, but subtracting the 1 revealed it.

> **Note:** Cancellation is **benign** when the operands are exact (inputs, or exactly computed values): `x - y`
> for two input values is as accurate as anything can be. It is **catastrophic** when the operands carry
> rounding errors from previous steps.

## Rewriting formulas

The fix is almost always algebra: rewrite the expression so that it never subtracts nearly equal *computed*
quantities.

| Unstable | Stable | When |
| --- | --- | --- |
| `sqrt(x + 1) - sqrt(x)` | `1 / (sqrt(x + 1) + sqrt(x))` | large `x` |
| `1 - cos(x)` | `2 * sin(x / 2)^2` | small `x` |
| `log(1 + x)` | `std::log1p(x)` | small `x` |
| `exp(x) - 1` | `std::expm1(x)` | small `x` |
| `x*x - y*y` | `(x - y) * (x + y)` | `x ~ y` |
| `(-b + sqrt(b*b - 4*a*c)) / (2*a)` | `2*c / (-b - sqrt(b*b - 4*a*c))` | `b > 0`, `b*b >> 4ac` |
| `mean(x^2) - mean(x)^2` | Welford's algorithm (below) | data with a large mean |

The first one, with the conjugate trick (multiply and divide by `sqrt(x+1) + sqrt(x)`):

```cpp run
#include <cmath>
#include <format>
#include <iostream>

int main() {
    for (double x : {1e4, 1e8, 1e12, 1e15}) {
        const double naive = std::sqrt(x + 1) - std::sqrt(x);
        const double stable = 1.0 / (std::sqrt(x + 1) + std::sqrt(x));
        std::cout << std::format("x = {:.0e}   naive {:.10e}   stable {:.10e}\n", x, naive, stable);
    }
}
```

```output
x = 1e+04   naive 4.9998750062e-03   stable 4.9998750062e-03
x = 1e+08   naive 5.0000000556e-05   stable 4.9999999875e-05
x = 1e+12   naive 5.0000380725e-07   stable 5.0000000000e-07
x = 1e+15   naive 1.8626451492e-08   stable 1.5811388301e-08
```

Rounded to 11 digits, the true values are `4.9998750062e-03`, `4.9999999875e-05`, `5.0000000000e-07` and
`1.5811388301e-08`: the stable column is right to every printed digit. The naive formula keeps about 8
correct digits at `x = 1e8`, 5 at `x = 1e12`, and at `x = 1e15` it is off by 18%.

The quadratic formula row is the classic: with `b > 0` large, `-b + sqrt(b^2 - 4ac)` cancels. The stable
version computes the *other* root first (where `-b` and `-sqrt(...)` have the same sign and add without
cancellation) and gets the small root from `x1 * x2 = c / a`. You'll build a complete robust solver in the
challenges.

## Welford's variance

The textbook "shortcut" `variance = mean(x^2) - mean(x)^2` subtracts two huge, nearly equal numbers when
the data has a large mean compared with its spread (timestamps, sensor readings around an offset,
coordinates far from the origin). **Welford's algorithm** updates the mean and the sum of squared
deviations `M2` one value at a time, never forming the big squares:

```cpp
double mean = 0, m2 = 0;
long n = 0;
for (double x : data) {
    ++n;
    const double delta = x - mean;
    mean += delta / n;
    m2 += delta * (x - mean);       // uses the *updated* mean
}
double population_variance = m2 / n;    // or m2 / (n - 1) for the sample variance
```

It is a single pass, numerically stable, and the standard way to compute running statistics. (Subtracting
the first value from every value, a "shift", also works for a one-off computation.)

## Comparing floating-point numbers

`a == b` compares exact values. That is correct when you *want* exact comparison: checking a sentinel you
assigned yourself, testing that `x == 0.0` before a division, or checking that `std::floor(x) == x`. It is
wrong for comparing two results computed differently, which almost never agree to the last bit:

```cpp run
#include <iostream>

int main() {
    double sum = 0;
    for (int i = 0; i < 10; ++i) sum += 0.1;
    std::cout << (sum == 1.0) << ' ' << (0.1 * 3 == 0.3) << ' ' << (0.5 * 3 == 1.5) << '\n';
}
```

```output
0 0 1
```

There are three kinds of tolerance:

**Absolute:** `|a - b| <= atol`. Simple, and right when you know the scale (or near zero), but meaningless
across scales: `1e-9` is a huge tolerance for values around `1e-12` and an impossible one for values around
`1e10` (where the gap between doubles is already `2e-6`).

**Relative:** `|a - b| <= rtol * max(|a|, |b|)`. Scale-invariant, so `rtol = 1e-12` means "agree to about 12
significant digits" at any magnitude. It fails near zero: nothing except `0` itself is relatively close to
`0`, so a result of `1e-17` that "should be zero" is never accepted.

**Combined** (what Python's `math.isclose` does): pass if *either* tolerance is met.

```cpp
#include <algorithm>
#include <cmath>

bool is_close(double a, double b, double rtol = 1e-9, double atol = 0.0) {
    if (a == b) return true;                          // also handles equal infinities
    const double diff = std::abs(a - b);
    return diff <= std::max(rtol * std::max(std::abs(a), std::abs(b)), atol);
}
```

**ULPs:** count the representable doubles between `a` and `b` (using the monotonic bit-pattern trick from
the previous lesson). `|ulps(a, b)| <= 4` means "equal up to a few roundings", independent of scale. Like
the relative test it is useless around zero (there are about `4.6e18` doubles between `-1e-300` and
`1e-300`), and you must handle signs, NaN and infinity. You will write a complete ULP calculator in the
challenges.

> **Tip:** Choose tolerances from what you know about the computation, not by habit. A result of `n`
> additions has a relative error up to about `n * u`; a result that went through a subtraction with a
> cancellation factor of `10^6` has lost 6 digits. A tolerance far smaller than the real error makes tests
> flaky; one far larger lets real bugs through.

> **Pitfall:** `std::abs(a - b) < std::numeric_limits<double>::epsilon()` is a common bug. `epsilon()` is a
> *relative* quantity (the gap at `1.0`). As an absolute tolerance it is far too strict for numbers above 2
> (where it is smaller than the gap between doubles, so it degenerates to `==`) and far too loose for numbers
> around `1e-20`.

:::quiz
`x = 0.3` and `y = 0.29` are both doubles. Which statement about `x - y` is true?

- [ ] It's inaccurate because the subtraction rounds badly.
- [x] The subtraction itself is exact; the result differs from `0.01` because `0.3` and `0.29` were rounded when stored.
- [ ] It's exactly `0.01`.
- [ ] It depends on the rounding mode.

`0.29 <= 0.3 <= 2 x 0.29`, so by the Sterbenz lemma the subtraction is exact. The result is the exact
difference of the two stored values, which carry representation errors of about `1e-17` each. Relative to
`0.01` that is an error of about `1e-15`: a cancellation factor of about 60.
:::

:::quiz
You compare a computed result `r = 3e-17` with the expected value `0.0`. Which test accepts it?

- [ ] `r == 0.0`
- [ ] relative test with `rtol = 1e-9`
- [x] absolute test with `atol = 1e-12`
- [ ] ULP test allowing 1000 ULPs

Relative and ULP tests are meaningless near zero: `3e-17` is about `4.6e18` ULPs away from `0`, and
relative to `max(|r|, 0) = r` the difference is 100%. Near zero you need an absolute tolerance, chosen from
the scale of the quantities that were subtracted to produce `r`.
:::

:::exercise Close enough {easy}
Implement `is_close(a, b, rtol, atol)` exactly as above: equal values are close; otherwise
`|a - b| <= max(rtol * max(|a|, |b|), atol)`.

**Input:** lines `a b rtol atol` until the input ends.
**Output:** `close` or `far` for each line.

```cpp starter
#include <cmath>
#include <iostream>

bool is_close(double a, double b, double rtol, double atol) {
    return a == b;
}

int main() {
    double a, b, rtol, atol;
    while (std::cin >> a >> b >> rtol >> atol) std::cout << (is_close(a, b, rtol, atol) ? "close" : "far") << '\n';
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <iostream>

bool is_close(double a, double b, double rtol, double atol) {
    if (a == b) return true;
    const double diff = std::abs(a - b);
    return diff <= std::max(rtol * std::max(std::abs(a), std::abs(b)), atol);
}

int main() {
    double a, b, rtol, atol;
    while (std::cin >> a >> b >> rtol >> atol) std::cout << (is_close(a, b, rtol, atol) ? "close" : "far") << '\n';
}
```

```hint
Use `std::abs` (from `<cmath>`) for doubles, and `std::max` twice.
```

```stdin
1.0 1.0000000001 1e-9 0
1.0 1.00001 1e-9 0
1e20 1.00000001e20 1e-6 0
0 1e-20 1e-9 0
0 1e-20 1e-9 1e-12
```

```expected
close
far
close
far
close
```

```stdin
-5 -5.000001 1e-6 0
-5 5 1e-6 20
1e-300 2e-300 0.5 0
1e-300 3e-300 0.5 0
7 7 0 0
123456 123457 1e-7 0.5
```

```expected hidden
close
close
close
far
close
far
```

```checks
must std::max :: Use std::max for the scale and to combine the tolerances.
```
:::

:::exercise Stable square-root difference {medium}
For each input `x >= 0`, print `sqrt(x + 1) - sqrt(x)` computed two ways, both with `std::format("{:.6e}")`:

1. **naive**: exactly `std::sqrt(x + 1) - std::sqrt(x)`;
2. **stable**: the conjugate rewrite `1 / (std::sqrt(x + 1) + std::sqrt(x))`.

**Output:** `naive N stable S` per line. (Every operation here is correctly rounded, so both columns are
identical on every IEEE machine. That's why you can compare even the "wrong" one exactly.)

```cpp starter
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double x;
    while (std::cin >> x) {
    }
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double x;
    while (std::cin >> x) {
        const double a = std::sqrt(x + 1);
        const double b = std::sqrt(x);
        std::cout << std::format("naive {:.6e} stable {:.6e}\n", a - b, 1.0 / (a + b));
    }
}
```

```hint
`(sqrt(x+1) - sqrt(x)) * (sqrt(x+1) + sqrt(x)) = (x + 1) - x = 1`.
```

```stdin
0
3
1e10
```

```expected
naive 1.000000e+00 stable 1.000000e+00
naive 2.679492e-01 stable 2.679492e-01
naive 4.999994e-06 stable 5.000000e-06
```

```stdin
1e14
1e16
2.5e15
```

```expected hidden
naive 5.029142e-08 stable 5.000000e-08
naive 0.000000e+00 stable 5.000000e-09
naive 7.450581e-09 stable 1.000000e-08
```

```checks
must sqrt :: Use std::sqrt.
```
:::

:::exercise Welford's running variance {medium}
Read `n` (`n >= 1`) followed by `n` values. Print the **population** variance (divide by `n`) computed
two ways, each with `std::format("{:.6f}")`:

1. **naive**: accumulate `sum` and `sum_sq` (sum of squares) in doubles, then `sum_sq / n - (sum / n)^2`;
2. **welford**: Welford's algorithm, `m2 / n` at the end.

**Output:** `naive V1` on the first line and `welford V2` on the second.

Data with a large offset will make the naive formula return nonsense (even negative "variances").

```cpp starter
#include <format>
#include <iostream>

int main() {
    long n;
    std::cin >> n;
}
```

```cpp solution
#include <format>
#include <iostream>

int main() {
    long n;
    std::cin >> n;
    double sum = 0, sum_sq = 0, mean = 0, m2 = 0;
    for (long i = 1; i <= n; ++i) {
        double x;
        std::cin >> x;
        sum += x;
        sum_sq += x * x;
        const double delta = x - mean;
        mean += delta / static_cast<double>(i);
        m2 += delta * (x - mean);
    }
    const double dn = static_cast<double>(n);
    const double naive = sum_sq / dn - (sum / dn) * (sum / dn);
    std::cout << std::format("naive {:.6f}\nwelford {:.6f}\n", naive, m2 / dn);
}
```

```hint
In Welford's update, compute `delta = x - mean` with the **old** mean, update the mean, then add
`delta * (x - mean)` with the **new** one.
```

```stdin
4
2 4 4 6
```

```expected
naive 2.000000
welford 2.000000
```

```stdin
4
1000000004 1000000007 1000000013 1000000016
```

```expected
naive -128.000000
welford 22.500000
```

```stdin
1
42
```

```expected hidden
naive 0.000000
welford 0.000000
```

```stdin
5
100000000.1 100000000.2 100000000.3 100000000.4 100000000.5
```

```expected hidden
naive 0.000000
welford 0.020000
```

```checks
must delta|\bd\b :: Implement Welford's update with a delta variable.
```
:::
