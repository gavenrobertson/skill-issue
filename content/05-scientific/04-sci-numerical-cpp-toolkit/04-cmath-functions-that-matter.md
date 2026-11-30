---
title: The <cmath> Functions That Matter
summary: The library functions that exist because the obvious formula is wrong - hypot against overflow, fma for exact products and error-free transformations, expm1 and log1p for small arguments, cbrt, erf and erfc, tgamma and lgamma, remainder and fmod, and the C++17 special functions.
---

## Functions that fix formulas

Many functions in `<cmath>` look redundant: why have `std::hypot(x, y)` when you can write
`std::sqrt(x*x + y*y)`, or `std::expm1(x)` when there is `std::exp(x) - 1`? Because the obvious formula **fails**
for some inputs, and the library function doesn't. Knowing which function to reach for is a large part of writing
robust numeric code.

## `std::hypot`: no overflow, no underflow

`x*x` overflows for `|x| > 1.3e154`, long before the result `sqrt(x^2 + y^2)` does, and underflows to 0 for
`|x| < 1.5e-154`. `std::hypot` scales internally and is accurate across the whole range. C++17 added the
three-argument version `std::hypot(x, y, z)`.

```cpp run
#include <cmath>
#include <format>
#include <iostream>

int main() {
    for (double s : {1.0, 1e200, 1e-200}) {
        const double x = 3 * s, y = 4 * s;
        std::cout << std::format("naive {:.6e}  hypot {:.6e}\n", std::sqrt(x * x + y * y), std::hypot(x, y));
    }
}
```

```output
naive 5.000000e+00  hypot 5.000000e+00
naive inf  hypot 5.000000e+200
naive 0.000000e+00  hypot 5.000000e-200
```

## `std::fma`: one rounding instead of two

`std::fma(a, b, c)` computes `a * b + c` with a **single** rounding at the end (a *fused multiply-add*). Modern
CPUs do it in one instruction. Besides speed and accuracy in dot products and polynomial evaluation (Horner's
rule is a chain of FMAs), it gives an **error-free transformation of a product**:

```cpp
const double p = a * b;                 // rounded product
const double e = std::fma(a, b, -p);    // exactly a * b - p
// now a * b == p + e exactly
```

Combined with the TwoSum of the summation lesson, this yields compensated dot products and polynomial
evaluation that are as accurate as if computed in twice the precision.

> **Note:** On x86-64 without `-march=haswell` (or newer), the compiler can't emit the FMA instruction, so
> `std::fma` calls a software implementation in the C library: still exact, but slow. With `-ffp-contract=fast`
> (GCC's default in GNU dialects like `-std=gnu++20`), the compiler may also *fuse* your `a * b + c` into an FMA on
> its own, which changes results in the last bit. Use `-ffp-contract=off` (the default for `-std=c++20`) when you
> need bit-for-bit reproducibility.

## `std::expm1` and `std::log1p`: small arguments

For small `x`, `exp(x)` is close to 1 and `exp(x) - 1` cancels catastrophically; `log(1 + x)` rounds `1 + x` first
and loses the low digits of `x`. `std::expm1(x) = e^x - 1` and `std::log1p(x) = ln(1 + x)` compute the result
directly, with full relative accuracy:

```cpp run
#include <cmath>
#include <format>
#include <iostream>

int main() {
    for (double x : {1e-5, 1e-10, 1e-15}) {
        std::cout << std::format("x={:.0e}  exp(x)-1 {:.6e}  expm1 {:.6e}  log(1+x) {:.6e}  log1p {:.6e}\n", x,
                                 std::exp(x) - 1, std::expm1(x), std::log(1 + x), std::log1p(x));
    }
}
```

```output
x=1e-05  exp(x)-1 1.000005e-05  expm1 1.000005e-05  log(1+x) 9.999950e-06  log1p 9.999950e-06
x=1e-10  exp(x)-1 1.000000e-10  expm1 1.000000e-10  log(1+x) 1.000000e-10  log1p 1.000000e-10
x=1e-15  exp(x)-1 1.110223e-15  expm1 1.000000e-15  log(1+x) 1.110223e-15  log1p 1.000000e-15
```

Typical uses: compound interest `(1 + r)^n - 1 = expm1(n * log1p(r))` for small rates; the probability
`1 - (1 - p)^n` of at least one event; relative changes `log1p(dx / x)`; the softplus `log1p(exp(x))` in machine
learning.

## Other functions worth knowing

| Function | Why |
| --- | --- |
| `std::cbrt(x)` | real cube root, also for negative `x` (`std::pow(-8.0, 1.0/3)` is NaN) |
| `std::erf(x)`, `std::erfc(x)` | error function; the normal CDF is `0.5 * erfc(-x / sqrt(2))`, accurate in the far tails where `1 - ...` would cancel |
| `std::tgamma(x)`, `std::lgamma(x)` | Gamma function (`tgamma(n + 1) = n!`); `lgamma` is `ln|Gamma|`, which doesn't overflow (171! already overflows a double) |
| `std::fmod(x, y)`, `std::remainder(x, y)` | exact remainders: `fmod` has the sign of `x`, `remainder` rounds the quotient to nearest (result in `[-y/2, y/2]`) |
| `std::copysign(x, y)`, `std::signbit(x)` | sign manipulation that also works for `-0.0` and NaN |
| `std::exp2`, `std::log2`, `std::log10` | exact for exact powers of their base |
| `std::pow(x, y)` | general power; prefer `x * x` for squares and `std::sqrt` for square roots (faster and exact-rounded) |
| `std::beta`, `std::legendre`, `std::cyl_bessel_j`, `std::riemann_zeta`, ... | C++17 mathematical special functions (supported by GCC's libstdc++, not by every library) |

```cpp run
#include <cmath>
#include <format>
#include <iostream>
#include <numbers>

int main() {
    std::cout << std::format("cbrt(-8) {}  pow(-8, 1/3) is nan: {}\n", std::cbrt(-8.0), std::isnan(std::pow(-8.0, 1.0 / 3)));
    std::cout << std::format("5! = {:.1f}  lgamma(1000) = {:.4f}\n", std::tgamma(6.0), std::lgamma(1000.0));
    const double z = 10.0;  // P(X > 10 sigma) for a standard normal variable
    std::cout << std::format("tail: 1 - cdf = {:.3e}, erfc form = {:.3e}\n",
                             1 - 0.5 * std::erfc(-z / std::numbers::sqrt2), 0.5 * std::erfc(z / std::numbers::sqrt2));
    std::cout << std::format("fmod(7, 3) = {}  remainder(7, 3) = {}  fmod(-7, 3) = {}\n", std::fmod(7.0, 3.0),
                             std::remainder(7.0, 3.0), std::fmod(-7.0, 3.0));
}
```

```output
cbrt(-8) -2  pow(-8, 1/3) is nan: true
5! = 120.0  lgamma(1000) = 5905.2204
tail: 1 - cdf = 0.000e+00, erfc form = 7.620e-24
fmod(7, 3) = 1  remainder(7, 3) = 1  fmod(-7, 3) = -1
```

> **Tip:** `<cmath>` functions have overloads for `float`, `double` and `long double`, and integer arguments
> promote to `double`. In generic code call them unqualified as `std::sqrt(x)` with `x` of type `T`, never through
> the C names `sqrtf`/`sqrtl` or the old `::sqrt`, which only takes `double`.

:::quiz
Which expression computes `ln(1 + x)` accurately for `x = 1e-12`?

- [ ] `std::log(1 + x)`
- [x] `std::log1p(x)`
- [ ] `std::log(x) + 1`
- [ ] `std::log10(1 + x) / std::log10(std::numbers::e)`

`1 + 1e-12` is rounded before the logarithm, which loses about 4 of the 16 digits of `x`. `std::log1p` works on `x`
itself.
:::

:::quiz
What do `std::fmod(-7.0, 3.0)` and `std::remainder(7.0, 3.0)` return?

- [ ] `2` and `1`
- [x] `-1` and `1`
- [ ] `-1` and `-2`
- [ ] `2` and `-2`

`fmod` truncates the quotient (`-7 / 3 -> -2`), so the result has the sign of `x`: `-7 - (-2)(3) = -1`.
`remainder` rounds the quotient to nearest (`7 / 3 -> 2`): `7 - 2 * 3 = 1`.
:::

:::exercise Safe hypotenuse {easy}
For each pair `x y`, print the naive `std::sqrt(x * x + y * y)` and `std::hypot(x, y)`, both formatted
`{:.6e}`, as `naive A hypot B`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double x, y;
    while (std::cin >> x >> y) {
    }
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double x, y;
    while (std::cin >> x >> y)
        std::cout << std::format("naive {:.6e} hypot {:.6e}\n", std::sqrt(x * x + y * y), std::hypot(x, y));
}
```

```hint
`std::hypot` is in `<cmath>`. Notice how `x * x` overflows to `inf` (or underflows to 0) long before the result
would.
```

```stdin
3 4
3e200 4e200
3e-200 4e-200
```

```expected
naive 5.000000e+00 hypot 5.000000e+00
naive inf hypot 5.000000e+200
naive 0.000000e+00 hypot 5.000000e-200
```

```stdin
0 0
-5 12
1e308 1e308
1e-320 0
```

```expected hidden
naive 0.000000e+00 hypot 0.000000e+00
naive 1.300000e+01 hypot 1.300000e+01
naive inf hypot 1.414214e+308
naive 0.000000e+00 hypot 9.999889e-321
```

```checks
must hypot :: Use std::hypot.
```
:::

:::exercise Compound interest for tiny rates {medium}
The growth of an amount at interest rate `r` per period over `n` periods is `(1 + r)^n - 1` (as a fraction of the
amount). For tiny rates (per-second interest, per-step probabilities) the obvious formula is inaccurate.

For each line `r n` print:

1. `naive`: `std::pow(1 + r, n) - 1`;
2. `accurate`: `std::expm1(n * std::log1p(r))`;

both formatted `{:.5e}`, as `naive A accurate B`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double r, n;
    while (std::cin >> r >> n) {
    }
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double r, n;
    while (std::cin >> r >> n)
        std::cout << std::format("naive {:.5e} accurate {:.5e}\n", std::pow(1 + r, n) - 1, std::expm1(n * std::log1p(r)));
}
```

```hint
`(1 + r)^n = exp(n ln(1 + r))`, so `(1 + r)^n - 1 = expm1(n log1p(r))`, with no cancellation anywhere.
```

```stdin
0.05 10
1e-10 1000
```

```expected
naive 6.28895e-01 accurate 6.28895e-01
naive 1.00000e-07 accurate 1.00000e-07
```

```stdin
1e-15 1
3e-12 1e6
-1e-9 500
0.01 0
```

```expected hidden
naive 1.11022e-15 accurate 1.00000e-15
naive 3.00005e-06 accurate 3.00000e-06
naive -5.00000e-07 accurate -5.00000e-07
naive 0.00000e+00 accurate 0.00000e+00
```

```checks
must expm1 :: Use std::expm1.
must log1p :: Use std::log1p.
```
:::

:::exercise Compensated dot product {medium}
Implement the compensated dot product **Dot2** (Ogita, Rump and Oishi, 2005). It splits every product exactly with
`fma` and every sum exactly with TwoSum, and adds up all the errors separately:

```
p = 0, s = 0
for each i:
    h = x_i * y_i;   r = fma(x_i, y_i, -h)            // TwoProduct: x_i y_i == h + r exactly
    t = p + h;  z = t - p;  q = (p - (t - z)) + (h - z);  p = t     // TwoSum: old p + h == t + q exactly
    s = s + (q + r)
result = p + s
```

**Input:** `n`, then the `n` values of `x`, then the `n` values of `y`.
**Output:** `naive A dot2 B`, where `naive` is the plain left-to-right loop `sum += x_i * y_i`, both formatted
`{:.10e}`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<double> x(n), y(n);
    for (auto& v : x) std::cin >> v;
    for (auto& v : y) std::cin >> v;
}
```

```cpp solution
#include <cmath>
#include <cstddef>
#include <format>
#include <iostream>
#include <vector>

double dot2(const std::vector<double>& x, const std::vector<double>& y) {
    double p = 0, s = 0;
    for (std::size_t i = 0; i < x.size(); ++i) {
        const double h = x[i] * y[i];
        const double r = std::fma(x[i], y[i], -h);
        const double t = p + h;
        const double z = t - p;
        const double q = (p - (t - z)) + (h - z);
        p = t;
        s += q + r;
    }
    return p + s;
}

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<double> x(n), y(n);
    for (auto& v : x) std::cin >> v;
    for (auto& v : y) std::cin >> v;
    double naive = 0;
    for (std::size_t i = 0; i < n; ++i) naive += x[i] * y[i];
    std::cout << std::format("naive {:.10e} dot2 {:.10e}\n", naive, dot2(x, y));
}
```

```hint
`std::fma(a, b, -h)` with `h = a * b` returns exactly the rounding error of the product, because the exact
`a * b - h` is representable.
```

```stdin
3
1e16 1 -1e16
1 1 1
```

```expected
naive 0.0000000000e+00 dot2 1.0000000000e+00
```

```stdin
4
100000000.1 -100000000 1 0.5
100000000.1 100000000.2 1e-8 3
```

```expected
naive -4.9999999000e-01 dot2 1.9883889423e-02
```

```stdin
2
3 4
5 6
```

```expected hidden
naive 3.9000000000e+01 dot2 3.9000000000e+01
```

```stdin
3
0.1 0.2 0.3
0.3 -0.2 -0.1
```

```expected hidden
naive -4.0000000000e-02 dot2 -4.0000000000e-02
```

```checks
must fma :: Use std::fma for the exact product error.
```
:::
