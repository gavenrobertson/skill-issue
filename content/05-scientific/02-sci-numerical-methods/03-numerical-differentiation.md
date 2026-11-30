---
title: Numerical Differentiation
summary: Approximating derivatives with finite differences - forward, backward and central formulas from Taylor series, truncation versus rounding error and the optimal step size, exact steps, second derivatives and Richardson extrapolation.
---

## Finite differences from Taylor series

When you can evaluate `f` but have no formula for `f'` (a simulation, a lookup table, a function from a
library), you approximate the derivative from nearby values. Taylor's theorem says

```
f(x + h) = f(x) + h f'(x) + h^2/2 f''(x) + h^3/6 f'''(x) + ...
```

Rearranging gives the **forward difference**, and subtracting the same expansion for `f(x - h)` cancels the
even terms and gives the **central difference**:

| Formula | Approximates | Truncation error |
| --- | --- | --- |
| `(f(x+h) - f(x)) / h` (forward) | `f'(x)` | `h/2 f''`: first order, `O(h)` |
| `(f(x) - f(x-h)) / h` (backward) | `f'(x)` | `-h/2 f''`: `O(h)` |
| `(f(x+h) - f(x-h)) / (2h)` (central) | `f'(x)` | `h^2/6 f'''`: second order, `O(h^2)` |
| `(f(x+h) - 2f(x) + f(x-h)) / h^2` | `f''(x)` | `h^2/12 f''''`: `O(h^2)` |

"Order `p`" means halving `h` divides the truncation error by `2^p`. The central difference costs the same
two evaluations as the forward one (if you don't already have `f(x)`) and is far more accurate, so it is the
default choice.

## The step-size trade-off

Mathematically, smaller `h` is always better. Numerically it isn't: `f(x + h)` and `f(x)` agree in more and
more leading digits as `h` shrinks, and their difference is a textbook case of **catastrophic cancellation**.
If each value of `f` carries a rounding error of about `u |f|`, the difference quotient carries an error of
about `u |f| / h`, which **grows** as `h` shrinks. The total error of the forward difference is roughly

```
E(h) ~ h |f''| / 2  +  2 u |f| / h          (truncation + rounding)
```

which is smallest at `h ~ sqrt(u)`, about `1e-8` for well-scaled functions, with an error around `1e-8`: only
**half** of the 16 digits survive. For the central difference the balance is `h^2` against `u / h`, so the
best step is `h ~ cbrt(u) ~ 5e-6` with an error around `1e-11`.

Here is the derivative of `sqrt` at `x = 2` for decreasing `h` (every operation is correctly rounded, so this
table is the same on every machine):

```cpp run
#include <cmath>
#include <format>
#include <iostream>

int main() {
    const double x = 2.0;
    const double exact = 0.5 / std::sqrt(x);
    double h = 1.0;
    std::cout << "     h    forward  central\n";
    for (int k = 1; k <= 13; ++k) {
        h /= 10;
        const double fwd = (std::sqrt(x + h) - std::sqrt(x)) / h;
        const double ctr = (std::sqrt(x + h) - std::sqrt(x - h)) / (2 * h);
        std::cout << std::format("{:>6.0e}  {:.1e}  {:.1e}\n", h, std::abs(fwd - exact), std::abs(ctr - exact));
    }
}
```

```output
     h    forward  central
 1e-01  4.3e-03  1.1e-04
 1e-02  4.4e-04  1.1e-06
 1e-03  4.4e-05  1.1e-08
 1e-04  4.4e-06  1.1e-10
 1e-05  4.4e-07  4.1e-12
 1e-06  4.4e-08  2.9e-11
 1e-07  6.2e-09  7.0e-10
 1e-08  4.0e-09  7.1e-09
 1e-09  1.8e-08  1.8e-08
 1e-10  6.5e-07  4.6e-07
 1e-11  1.4e-05  2.9e-06
 1e-12  5.8e-05  5.3e-05
 1e-13  5.0e-04  6.1e-04
```

The forward error falls like `h` until about `h = 1e-8` and then rises again; the central error falls like
`h^2` (two digits per row) until about `1e-5` and then rises. Below the optimum you are measuring rounding
noise, not the derivative.

> **Tip:** Scale `h` with `x`: use `h = sqrt(eps) * max(|x|, 1)` for forward differences and
> `h = cbrt(eps) * max(|x|, 1)` for central ones. A fixed `h = 1e-8` is far too small for `x = 1e10` (it is
> below the gap between doubles, so `x + h == x`!) and far too large for `x = 1e-10`.

## Make the step exact

`x + h` is rounded, so the step actually taken is `(x + h) - x`, not `h`. For `x = 0.1, h = 1e-8` they differ
in about the 9th digit, which adds an error of that relative size to the derivative. Two remedies:

```cpp
volatile double t = x + h;   // volatile stops the compiler from simplifying (x + h) - x to h
h = t - x;                   // now x + h is exactly representable, and this is the step that was taken
```

or choose `h` as a power of two (like `0x1p-27`), which makes `x + h` exact for many `x`.

## Richardson extrapolation

If you know the *form* of the error, you can cancel it. The central difference satisfies

```
D(h) = f'(x) + c h^2 + O(h^4)
```

so `D(h/2) = f'(x) + c h^2 / 4 + O(h^4)`, and the combination

```
R = (4 D(h/2) - D(h)) / 3 = f'(x) + O(h^4)
```

eliminates the `h^2` term: a fourth-order formula from second-order ingredients. Applied repeatedly this
gives a table of better and better estimates (Ridders' method), and the same idea applied to integration
gives Romberg integration. Because `R` reaches high accuracy with a *larger* `h`, it also suffers less from
rounding error.

## When you can, don't difference at all

Finite differences are a last resort. If you have the formula, differentiate it by hand or with a computer
algebra system. For code, **automatic differentiation** (forward mode with *dual numbers*, or reverse mode,
as in machine learning frameworks) computes exact derivatives of whatever your program computes, to full
precision. And the **complex-step** method `f'(x) ~ Im(f(x + ih)) / h` (in the toolkit module) has no
subtraction at all, so `h = 1e-20` works.

:::quiz
You approximate `f'(x)` with a forward difference and halve `h` from `1e-3` to `5e-4`. If truncation error
dominates, what happens to the error?

- [ ] It stays the same.
- [x] It halves.
- [ ] It drops by a factor of 4.
- [ ] It doubles.

The forward difference is first order: error `~ h f''/2`. A central difference would drop by a factor of 4.
In the rounding-dominated regime (tiny `h`), halving `h` would instead roughly *double* the error.
:::

:::quiz
Why does the error of a central difference *grow* when `h` goes from `1e-6` to `1e-12`?

- [ ] The Taylor series diverges for small `h`.
- [x] `f(x+h) - f(x-h)` cancels catastrophically; its rounding error divided by `2h` grows like `u / h`.
- [ ] Floating point can't represent `1e-12`.
- [ ] The central difference is only valid for `h > 1e-6`.

The truncation error keeps shrinking, but the rounding error in the two function values is divided by an
ever smaller `2h`. At `h = 1e-12` it is about `1e-16 / 1e-12 = 1e-4`.
:::

:::exercise Difference quotients of a polynomial {easy}
For the polynomial `p(x) = c0 + c1 x + ... + cd x^d`, compute at a point `x` with step `h`:

1. the forward difference `(p(x+h) - p(x)) / h`;
2. the central difference `(p(x+h) - p(x-h)) / (2h)`;
3. the second difference `(p(x+h) - 2p(x) + p(x-h)) / h^2`;
4. the exact derivative `p'(x)` (differentiate the coefficients: `p' = c1 + 2 c2 x + ... + d cd x^(d-1)`).

**Input:** `d`, the `d + 1` coefficients, then `x h`.
**Output:** four lines `forward V`, `central V`, `second V`, `exact V`, each value with `{:.6f}`.

```cpp starter
#include <format>
#include <iostream>
#include <vector>

int main() {
    int d;
    std::cin >> d;
    std::vector<double> c(d + 1);
    for (auto& v : c) std::cin >> v;
    double x, h;
    std::cin >> x >> h;
}
```

```cpp solution
#include <format>
#include <iostream>
#include <vector>

double horner(const std::vector<double>& c, double x) {
    double r = 0;
    for (auto it = c.rbegin(); it != c.rend(); ++it) r = r * x + *it;
    return r;
}

int main() {
    int d;
    std::cin >> d;
    std::vector<double> c(d + 1);
    for (auto& v : c) std::cin >> v;
    double x, h;
    std::cin >> x >> h;

    std::vector<double> dc;
    for (int i = 1; i <= d; ++i) dc.push_back(i * c[i]);

    const double p0 = horner(c, x), pp = horner(c, x + h), pm = horner(c, x - h);
    std::cout << std::format("forward {:.6f}\n", (pp - p0) / h);
    std::cout << std::format("central {:.6f}\n", (pp - pm) / (2 * h));
    std::cout << std::format("second {:.6f}\n", (pp - 2 * p0 + pm) / (h * h));
    std::cout << std::format("exact {:.6f}\n", horner(dc, x));
}
```

```hint
Build the derivative's coefficient vector `{1*c1, 2*c2, ..., d*cd}` and evaluate it with the same Horner
function. For `d = 0` it is empty and Horner returns 0.
```

```stdin
3
0 0 0 1
2 0.01
```

```expected
forward 12.060100
central 12.000100
second 12.000000
exact 12.000000
```

```stdin
2
1 -3 2
0.5 0.25
```

```expected
forward -0.500000
central -1.000000
second 4.000000
exact -1.000000
```

```stdin
0
7
3 0.1
```

```expected hidden
forward 0.000000
central 0.000000
second 0.000000
exact 0.000000
```

```stdin
4
1 0 -2 0 1
-1.5 0.001
```

```expected hidden
forward -7.488506
central -7.500006
second 23.000002
exact -7.500000
```

```checks
must central|\(2\s*\*\s*h\) :: Compute the central difference.
```
:::

:::exercise Best step size {medium}
Find experimentally which step size gives the most accurate derivative of `f(x) = sqrt(x)`, whose exact
derivative is `0.5 / sqrt(x)`.

For `k = 1, 2, ..., 15` let `h_k = 10^-k`, computed by starting at `h = 1` and dividing by 10 once per step (not
with `std::pow`). For each `x` in the input, compute the absolute errors of the forward difference
`(sqrt(x+h) - sqrt(x)) / h` and the central difference `(sqrt(x+h) - sqrt(x-h)) / (2h)`, and find the `k` with
the **smallest** error for each (on equal errors, the smaller `k`).

**Input:** values `x` (with `x > 0.1`), until the input ends.
**Output:** per `x`: `x: forward best 1e-K error E, central best 1e-K error E`, with `x` printed with `{}`
and the errors with `{:.1e}`.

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
        const double exact = 0.5 / std::sqrt(x);
        double h = 1.0;
        int best_f = 0, best_c = 0;
        double err_f = INFINITY, err_c = INFINITY;
        for (int k = 1; k <= 15; ++k) {
            h /= 10;
            const double ef = std::abs((std::sqrt(x + h) - std::sqrt(x)) / h - exact);
            const double ec = std::abs((std::sqrt(x + h) - std::sqrt(x - h)) / (2 * h) - exact);
            if (ef < err_f) {
                err_f = ef;
                best_f = k;
            }
            if (ec < err_c) {
                err_c = ec;
                best_c = k;
            }
        }
        std::cout << std::format("{}: forward best 1e-{} error {:.1e}, central best 1e-{} error {:.1e}\n", x,
                                 best_f, err_f, best_c, err_c);
    }
}
```

```hint
Keep the best error so far (start at infinity) and update it only when the new error is strictly smaller.
```

```stdin
2
```

```expected
2: forward best 1e-8 error 4.0e-09, central best 1e-5 error 4.1e-12
```

```stdin
100
0.5
```

```expected
100: forward best 1e-6 error 5.8e-10, central best 1e-3 error 7.7e-13
0.5: forward best 1e-8 error 8.1e-09, central best 1e-6 error 2.9e-12
```

```stdin
12345.678
1
```

```expected hidden
12345.678: forward best 1e-4 error 2.5e-11, central best 1e-1 error 3.5e-14
1: forward best 1e-8 error 3.0e-09, central best 1e-5 error 3.3e-12
```

```checks
mustnot \bpow\s*\( :: Compute the steps by repeated division.
```
:::

:::exercise Richardson extrapolation {medium}
Improve a central difference with Richardson extrapolation, for `f(x) = 1 / (1 + x^2)`, whose derivative is
`f'(x) = -2x / (1 + x^2)^2`.

**Input:** lines `x h` until the input ends.
**Output:** for each line, four values separated by spaces: the errors (computed minus exact) of `D(h)`,
`D(h/2)` and `R = (4 D(h/2) - D(h)) / 3`, each formatted with `{:.2e}`, and then the ratio
`error(D(h)) / error(D(h/2))` formatted with `{:.2f}` (it should be close to 4 for a second-order formula).

Here `D(s) = (f(x + s) - f(x - s)) / (2s)`.

```cpp starter
#include <format>
#include <iostream>

double f(double x) { return 1 / (1 + x * x); }

int main() {
    double x, h;
    while (std::cin >> x >> h) {
    }
}
```

```cpp solution
#include <format>
#include <iostream>

double f(double x) { return 1 / (1 + x * x); }
double D(double x, double s) { return (f(x + s) - f(x - s)) / (2 * s); }

int main() {
    double x, h;
    while (std::cin >> x >> h) {
        const double exact = -2 * x / ((1 + x * x) * (1 + x * x));
        const double d1 = D(x, h), d2 = D(x, h / 2);
        const double r = (4 * d2 - d1) / 3;
        const double e1 = d1 - exact, e2 = d2 - exact;
        std::cout << std::format("{:.2e} {:.2e} {:.2e} {:.2f}\n", e1, e2, r - exact, e1 / e2);
    }
}
```

```hint
Write a helper `D(x, s)` and call it with `h` and `h / 2`. The errors keep their sign: print `computed - exact`.
```

```stdin
0.7 0.1
0.5 0.01
```

```expected
2.91e-03 7.25e-04 -3.71e-06 4.02
6.14e-05 1.54e-05 4.51e-10 4.00
```

```stdin
2 0.2
-0.3 0.05
1 0.1
```

```expected hidden
-1.54e-03 -3.84e-04 1.11e-06 4.01
-1.93e-03 -4.83e-04 -1.18e-06 3.99
1.25e-05 7.81e-07 -3.12e-06 16.00
```

```checks
must 4\s*\*|\*\s*4 :: Combine the two estimates as (4 D(h/2) - D(h)) / 3.
```
:::
