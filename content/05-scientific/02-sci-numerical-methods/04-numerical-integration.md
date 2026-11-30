---
title: Numerical Integration
summary: Quadrature rules for definite integrals - midpoint, trapezoid and Simpson, composite rules and their error orders, estimating the error by comparing two step sizes, the idea behind adaptive quadrature, and Gauss-Legendre rules that are exact for polynomials of degree 2n-1.
---

## Quadrature

Most integrals in science have no closed form (the normal distribution's CDF, the period of a pendulum, the
energy in a sampled signal), so we approximate `I = integral of f from a to b` by a weighted sum of function
values:

```
I ~ w1 f(x1) + w2 f(x2) + ... + wn f(xn)
```

A **quadrature rule** is a choice of nodes `xi` and weights `wi`. Rules differ in how cleverly they choose
them, and therefore in how few evaluations they need for a given accuracy.

## The basic rules

Approximate `f` on `[a, b]` by a simple polynomial and integrate that exactly:

| Rule | Formula on `[a, b]` (`h = b - a`, `m` = midpoint) | Exact for degree | Error |
| --- | --- | --- | --- |
| midpoint | `h f(m)` | 1 | `h^3/24 f''` |
| trapezoid | `h (f(a) + f(b)) / 2` | 1 | `-h^3/12 f''` |
| Simpson | `h (f(a) + 4 f(m) + f(b)) / 6` | **3** | `-h^5/2880 f''''` |

Simpson's rule fits a parabola through three points, yet it is exact for **cubics**: the error term of the
cubic part cancels by symmetry. (The midpoint rule is similarly "lucky", and twice as accurate as the
trapezoid rule, with the opposite sign of error.)

## Composite rules

For a whole interval, split `[a, b]` into `n` panels of width `h = (b - a) / n` and apply a basic rule on each.
The **composite trapezoid rule** shares endpoints between neighbouring panels:

```
T(h) = h (f(x0)/2 + f(x1) + f(x2) + ... + f(x_{n-1}) + f(xn)/2)
```

and the **composite Simpson rule** (with `n` even, and weights `1 4 2 4 2 ... 4 1`) is

```
S(h) = h/3 (f(x0) + 4 f(x1) + 2 f(x2) + 4 f(x3) + ... + 4 f(x_{n-1}) + f(xn))
```

Summing the per-panel errors, the composite trapezoid rule has error `O(h^2)` (halving `h` divides it by 4)
and composite Simpson has error `O(h^4)` (halving `h` divides it by 16), for smooth `f`. Here they are on
`integral of 4 / (1 + x^2) from 0 to 1 = pi`:

```cpp run
#include <format>
#include <iostream>
#include <numbers>

double f(double x) { return 4 / (1 + x * x); }

double trapezoid(int n) {
    const double h = 1.0 / n;
    double s = (f(0) + f(1)) / 2;
    for (int i = 1; i < n; ++i) s += f(i * h);
    return h * s;
}

double simpson(int n) {          // n must be even
    const double h = 1.0 / n;
    double s = f(0) + f(1);
    for (int i = 1; i < n; ++i) s += (i % 2 == 1 ? 4 : 2) * f(i * h);
    return h / 3 * s;
}

int main() {
    std::cout << "   n  trapezoid error  simpson error\n";
    for (int n = 2; n <= 64; n *= 2)
        std::cout << std::format("{:4}  {:15.2e}  {:13.2e}\n", n, trapezoid(n) - std::numbers::pi,
                                 simpson(n) - std::numbers::pi);
}
```

```output
   n  trapezoid error  simpson error
   2        -4.16e-02      -8.26e-03
   4        -1.04e-02      -2.40e-05
   8        -2.60e-03      -1.51e-07
  16        -6.51e-04      -2.36e-09
  32        -1.63e-04      -3.70e-11
  64        -4.07e-05      -5.78e-13
```

Each row divides the trapezoid error by 4, as predicted. Simpson's error drops even faster than the
predicted factor of 16, by 64 per row: the leading error term of composite Simpson is proportional to
`f'''(b) - f'''(a)`, and for this particular integrand `f'''` is 0 at both ends. On a generic integrand (as
in the exercise below) you'll see the factor 16. Lucky cancellations like this are common for smooth
symmetric integrands, and the trapezoid rule applied to a *periodic* function over a full period converges
faster than any power of `h`.

## Estimating the error

You rarely know the exact answer, but you can **estimate the error** by computing with two step sizes. If
`T(h) = I + c h^2`, then `T(h/2) = I + c h^2 / 4`, so

```
I - T(h/2) ~ (T(h/2) - T(h)) / 3          (for Simpson: (S(h/2) - S(h)) / 15)
```

That one formula gives you (a) a stopping criterion: keep halving until the estimate is below your
tolerance, and (b) a better answer for free: add the estimate to `T(h/2)`. That is Richardson
extrapolation again; applied to the trapezoid rule it turns `T` into Simpson's rule, and applied repeatedly
it is **Romberg integration**.

## Adaptive quadrature

A uniform grid wastes evaluations: `sqrt(x)` on `[0, 1]` needs tiny panels near 0 (where its derivatives
blow up) and very few elsewhere. **Adaptive** quadrature applies the error estimate *locally*:

1. compute Simpson's rule `S` on `[a, b]`, and `S_left + S_right` on the two halves;
2. if `|S_left + S_right - S| <= 15 tol`, accept `S_left + S_right + (S_left + S_right - S) / 15`;
3. otherwise recurse on each half with tolerance `tol / 2`.

Evaluations concentrate where the function is hard. You'll implement it (with an evaluation counter) in
the challenges. Production libraries (QUADPACK's `qags`, Boost.Math's `gauss_kronrod`) use the same idea with
Gauss-Kronrod rules instead of Simpson.

## Gauss-Legendre quadrature

Newton-Cotes rules (trapezoid, Simpson, and their higher-order cousins) fix the nodes at equal spacing and
choose only the weights. **Gaussian quadrature** chooses the nodes too: with `n` nodes and `n` weights there
are `2n` free parameters, enough to integrate every polynomial of degree `2n - 1` **exactly**. On `[-1, 1]`:

| `n` | Nodes | Weights | Exact up to degree |
| --- | --- | --- | --- |
| 1 | `0` | `2` | 1 (it's the midpoint rule) |
| 2 | `+-1/sqrt(3)` | `1, 1` | 3 |
| 3 | `0`, `+-sqrt(3/5)` | `8/9`, `5/9, 5/9` | 5 |

The nodes are the roots of the Legendre polynomial `P_n`, which is where the name comes from. For an interval
`[a, b]`, map `t` in `[-1, 1]` to `x = (a + b)/2 + (b - a)/2 t` and multiply the weights by `(b - a)/2`.

Two Gauss points match Simpson's three, and three Gauss points beat a degree-4 Newton-Cotes rule with five.
For smooth integrands Gauss-Legendre converges extremely fast, and it never evaluates `f` at the endpoints,
which also helps with integrable singularities like `1/sqrt(x)` at 0.

:::quiz
You halve the panel width of a composite **Simpson** rule on a smooth integrand. By about what factor does
the error shrink?

- [ ] 2
- [ ] 4
- [ ] 8
- [x] 16

Composite Simpson is fourth order: error `~ C h^4`, so halving `h` divides it by `2^4 = 16`. The trapezoid
rule (second order) would divide it by 4.
:::

:::quiz
What is the highest polynomial degree that the 3-point Gauss-Legendre rule integrates exactly?

- [ ] 2
- [ ] 3
- [x] 5
- [ ] 6

`n` Gauss points integrate degree `2n - 1` exactly: 5 for `n = 3`. Simpson's rule, also with 3 points, is
exact only up to degree 3.
:::

:::exercise Composite trapezoid rule {easy}
Integrate a polynomial `p(x) = c0 + c1 x + ... + cd x^d` over `[a, b]` with the composite trapezoid rule
with `n` panels, and also compute the exact integral from the antiderivative
`P(x) = c0 x + c1 x^2 / 2 + ... + cd x^(d+1) / (d+1)`.

**Input:** `d`, the coefficients, then `a b n`.
**Output:** `trapezoid T` and `exact E` on two lines, each with `{:.8f}`.

Compute the nodes as `a + i * h` with `h = (b - a) / n`.

```cpp starter
#include <format>
#include <iostream>
#include <vector>

int main() {
    int d;
    std::cin >> d;
    std::vector<double> c(d + 1);
    for (auto& v : c) std::cin >> v;
    double a, b;
    int n;
    std::cin >> a >> b >> n;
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
    double a, b;
    int n;
    std::cin >> a >> b >> n;

    const double h = (b - a) / n;
    double s = (horner(c, a) + horner(c, b)) / 2;
    for (int i = 1; i < n; ++i) s += horner(c, a + i * h);

    std::vector<double> anti(d + 2, 0.0);       // antiderivative coefficients
    for (int i = 0; i <= d; ++i) anti[i + 1] = c[i] / (i + 1);

    std::cout << std::format("trapezoid {:.8f}\nexact {:.8f}\n", h * s, horner(anti, b) - horner(anti, a));
}
```

```hint
The antiderivative's coefficients are `{0, c0/1, c1/2, c2/3, ...}`. Evaluate it with Horner too.
```

```stdin
2
0 0 1
0 1 4
```

```expected
trapezoid 0.34375000
exact 0.33333333
```

```stdin
1
3 2
-1 2 1
```

```expected
trapezoid 12.00000000
exact 12.00000000
```

```stdin
3
1 -1 0 2
-2 3 1000
```

```expected hidden
trapezoid 35.00006250
exact 35.00000000
```

```stdin
0
2.5
4 4 3
```

```expected hidden
trapezoid 0.00000000
exact 0.00000000
```

```checks
must /\s*2 :: Give the two endpoint values half weight.
```
:::

:::exercise Simpson convergence table {medium}
Check the convergence order of composite Simpson's rule on `integral of 1/(1+x) from 0 to 1 = ln 2`.

**Input:** `n0 k`: start with `n0` panels (even), and double the number of panels `k` times.
**Output:** `k + 1` lines. Line `j` (`j = 0..k`) shows the number of panels, the error `S - ln 2` formatted
`{:.3e}`, and, from the second line on, the ratio of the previous error to this one formatted `{:.2f}`.
Separate the fields with single spaces. Use `std::numbers::ln2` (from `<numbers>`) as the exact value.

```cpp starter
#include <format>
#include <iostream>
#include <numbers>

double f(double x) { return 1 / (1 + x); }

int main() {
    int n0, k;
    std::cin >> n0 >> k;
}
```

```cpp solution
#include <format>
#include <iostream>
#include <numbers>

double f(double x) { return 1 / (1 + x); }

double simpson(int n) {
    const double h = 1.0 / n;
    double s = f(0) + f(1);
    for (int i = 1; i < n; ++i) s += (i % 2 == 1 ? 4 : 2) * f(i * h);
    return h / 3 * s;
}

int main() {
    int n0, k;
    std::cin >> n0 >> k;
    double previous = 0;
    for (int j = 0, n = n0; j <= k; ++j, n *= 2) {
        const double err = simpson(n) - std::numbers::ln2;
        std::cout << n << ' ' << std::format("{:.3e}", err);
        if (j > 0) std::cout << ' ' << std::format("{:.2f}", previous / err);
        std::cout << '\n';
        previous = err;
    }
}
```

```hint
Weights `1, 4, 2, 4, ..., 2, 4, 1` times `h / 3`: odd interior nodes get 4, even interior nodes get 2.
```

```stdin
2 4
```

```expected
2 1.297e-03
4 1.068e-04 12.15
8 7.350e-06 14.53
16 4.723e-07 15.56
32 2.973e-08 15.89
```

```stdin
4 1
```

```expected
4 1.068e-04
8 7.350e-06 14.53
```

```stdin
10 3
```

```expected hidden
10 3.050e-06
20 1.941e-07 15.71
40 1.219e-08 15.93
80 7.626e-10 15.98
```

```checks
must numbers::ln2 :: Use std::numbers::ln2 as the exact value.
```
:::

:::exercise Composite Gauss-Legendre {medium}
Integrate `p(x) = c0 + c1 x + ... + cd x^d` over `[a, b]` with the **3-point Gauss-Legendre** rule on each of
`m` equal panels. On a panel `[l, r]` with midpoint `c = (l + r)/2` and half-width `w = (r - l)/2` the rule is

```
w * (5/9 f(c - w t) + 8/9 f(c) + 5/9 f(c + w t)),    t = sqrt(3/5)
```

Also print the exact integral, as in the trapezoid exercise.

**Input:** `d`, the coefficients, then `a b m`.
**Output:** `gauss G` and `exact E`, each with `{:.10f}`.

Use `std::sqrt(0.6)` for `t`, and panel endpoints `a + i * (b - a) / m`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int d;
    std::cin >> d;
    std::vector<double> c(d + 1);
    for (auto& v : c) std::cin >> v;
    double a, b;
    int m;
    std::cin >> a >> b >> m;
}
```

```cpp solution
#include <cmath>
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
    double a, b;
    int m;
    std::cin >> a >> b >> m;

    const double t = std::sqrt(0.6);
    double total = 0;
    for (int i = 0; i < m; ++i) {
        const double l = a + i * (b - a) / m, r = a + (i + 1) * (b - a) / m;
        const double mid = (l + r) / 2, w = (r - l) / 2;
        total += w * (5.0 / 9 * horner(c, mid - w * t) + 8.0 / 9 * horner(c, mid) + 5.0 / 9 * horner(c, mid + w * t));
    }
    std::vector<double> anti(d + 2, 0.0);
    for (int i = 0; i <= d; ++i) anti[i + 1] = c[i] / (i + 1);
    std::cout << std::format("gauss {:.10f}\nexact {:.10f}\n", total, horner(anti, b) - horner(anti, a));
}
```

```hint
Write `5.0 / 9` and `8.0 / 9`, not `5 / 9` (integer division gives 0).
```

```hint
With a single panel the rule is exact for degree up to 5. Try `x^6` to see the first error.
```

```stdin
5
0 0 0 0 0 1
0 1 1
```

```expected
gauss 0.1666666667
exact 0.1666666667
```

```stdin
6
0 0 0 0 0 0 1
0 1 1
```

```expected
gauss 0.1425000000
exact 0.1428571429
```

```stdin
6
0 0 0 0 0 0 1
0 1 4
```

```expected hidden
gauss 0.1428570557
exact 0.1428571429
```

```stdin
4
1 -2 3 -4 5
-1 2 3
```

```expected hidden
gauss 27.0000000000
exact 27.0000000000
```

```checks
must sqrt :: Compute the node offset with std::sqrt(0.6).
```
:::
