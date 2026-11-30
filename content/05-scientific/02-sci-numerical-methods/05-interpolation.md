---
title: Interpolation
summary: Filling in values between data points - piecewise linear interpolation and std::lerp, the interpolating polynomial in Lagrange and Newton form, divided differences, the Runge phenomenon and Chebyshev nodes, and an introduction to cubic splines.
---

## The problem

You have values `y_i = f(x_i)` at some points `x_0 < x_1 < ... < x_n` (a table of measurements, a lookup
table of an expensive function, the steps of a simulation) and need `f` somewhere in between. An
**interpolant** is a function that passes exactly through all the data points. (If the data is noisy you
want a *fit* instead, like least squares, which doesn't have to pass through the points.)

## Piecewise linear interpolation

The simplest interpolant connects neighbouring points with straight lines. To evaluate at `x`, find the
interval `[x_i, x_{i+1}]` that contains it (binary search with `std::upper_bound` on a sorted table) and
blend:

```
t = (x - x_i) / (x_{i+1} - x_i),      y = y_i + t (y_{i+1} - y_i)
```

C++20's `std::lerp(a, b, t)` (in `<cmath>`) computes `a + t (b - a)` with some extra guarantees: it returns
exactly `b` at `t == 1`, it is monotonic in `t`, and it is exact when `a == b`.

```cpp run
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

double interpolate(const std::vector<double>& xs, const std::vector<double>& ys, double x) {
    // first point strictly greater than x; clamp so the interval [i-1, i] is valid
    auto it = std::upper_bound(xs.begin(), xs.end(), x);
    std::size_t i = std::clamp<std::size_t>(it - xs.begin(), 1, xs.size() - 1);
    const double t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
    return std::lerp(ys[i - 1], ys[i], t);
}

int main() {
    const std::vector<double> xs{0, 10, 20, 30}, ys{1.0, 0.8, 0.5, 0.45};    // e.g. a calibration curve
    for (double x : {0.0, 5.0, 12.5, 30.0}) std::cout << std::format("{:.3f} ", interpolate(xs, ys, x));
    std::cout << '\n';
}
```

```output
1.000 0.900 0.725 0.450
```

Linear interpolation is robust (it never overshoots the data) and its error is `O(h^2)` for smooth data with
spacing `h`, but its derivative jumps at every data point.

## The interpolating polynomial

Through `n + 1` points with distinct `x_i` there is exactly **one** polynomial of degree at most `n`. Two
classic ways to write it:

**Lagrange form.** For each point, the basis polynomial `L_i(x) = prod over j != i of (x - x_j) / (x_i - x_j)`
is 1 at `x_i` and 0 at every other node, so

```
p(x) = sum of y_i L_i(x)
```

It is easy to write down and costs `O(n^2)` per evaluation. (The **barycentric** form is an algebraic
rewrite that evaluates in `O(n)` after `O(n^2)` setup and is numerically stable; it's what you should use in
production.)

**Newton form.** Write `p` as nested products of `(x - x_i)`:

```
p(x) = a_0 + a_1 (x - x_0) + a_2 (x - x_0)(x - x_1) + ... + a_n (x - x_0)...(x - x_{n-1})
```

The coefficients are **divided differences**, built in a triangular table:

```
f[x_i]           = y_i
f[x_i, x_{i+1}]  = (f[x_{i+1}] - f[x_i]) / (x_{i+1} - x_i)
f[x_i ... x_j]   = (f[x_{i+1} ... x_j] - f[x_i ... x_{j-1}]) / (x_j - x_i)
a_k = f[x_0 ... x_k]
```

The Newton form evaluates with a Horner-like loop in `O(n)`, and adding a new data point just adds one more
term, without recomputing the others.

## The Runge phenomenon

More points should mean a better fit, but for polynomials through **equally spaced** points the opposite can
happen. Carl Runge's example `f(x) = 1 / (1 + 25 x^2)` on `[-1, 1]` is perfectly smooth, yet its interpolants
on equispaced nodes oscillate wildly near the ends, worse and worse as the degree grows. The cure is to
cluster nodes near the ends: **Chebyshev nodes** `x_k = cos((2k + 1) pi / (2n + 2))` make the error
shrink steadily.

```cpp run
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <numbers>
#include <vector>

double runge(double x) { return 1 / (1 + 25 * x * x); }

double lagrange(const std::vector<double>& xs, const std::vector<double>& ys, double x) {
    double sum = 0;
    for (std::size_t i = 0; i < xs.size(); ++i) {
        double l = 1;
        for (std::size_t j = 0; j < xs.size(); ++j)
            if (j != i) l *= (x - xs[j]) / (xs[i] - xs[j]);
        sum += ys[i] * l;
    }
    return sum;
}

double max_error(const std::vector<double>& xs) {
    std::vector<double> ys;
    for (double x : xs) ys.push_back(runge(x));
    double worst = 0;
    for (int k = 0; k <= 1000; ++k) {
        const double x = -1 + k / 500.0;
        worst = std::max(worst, std::abs(lagrange(xs, ys, x) - runge(x)));
    }
    return worst;
}

int main() {
    std::cout << " n  equispaced  chebyshev\n";
    for (int n : {5, 10, 15, 20}) {
        std::vector<double> equi, cheb;
        for (int k = 0; k <= n; ++k) {
            equi.push_back(-1 + 2.0 * k / n);
            cheb.push_back(std::cos((2 * k + 1) * std::numbers::pi / (2 * n + 2)));
        }
        std::cout << std::format("{:2}  {:10.2e}  {:9.2e}\n", n, max_error(equi), max_error(cheb));
    }
}
```

```output
 n  equispaced  chebyshev
 5    4.33e-01   5.56e-01
10    1.92e+00   1.09e-01
15    2.11e+00   8.31e-02
20    5.98e+01   1.53e-02
```

The lesson: **don't interpolate with high-degree polynomials on equispaced data.** Use low-degree pieces
(splines) instead, or, if you get to choose where to sample, Chebyshev points.

## Cubic splines

A **cubic spline** uses a separate cubic on each interval `[x_i, x_{i+1}]`, glued together so that the value,
the first derivative **and** the second derivative are continuous at every interior point. That gives a
curve as smooth to the eye as a drawing spline (the flexible strip of wood it is named after), without
polynomial wiggles.

Writing `M_i` for the second derivative at `x_i` and `h_i = x_{i+1} - x_i`, the continuity conditions give
one linear equation per interior point:

```
h_{i-1} M_{i-1} + 2 (h_{i-1} + h_i) M_i + h_i M_{i+1} = 6 ((y_{i+1} - y_i) / h_i - (y_i - y_{i-1}) / h_{i-1})
```

Two more conditions close the system. The **natural** spline sets `M_0 = M_n = 0`. The system is
**tridiagonal**, so it can be solved in `O(n)` with the Thomas algorithm (Gaussian elimination that only
touches the three diagonals). With the `M_i` known, the spline on `[x_i, x_{i+1}]` is

```
S(x) = M_i (x_{i+1} - x)^3 / (6 h_i) + M_{i+1} (x - x_i)^3 / (6 h_i)
     + (y_i / h_i - M_i h_i / 6) (x_{i+1} - x) + (y_{i+1} / h_i - M_{i+1} h_i / 6) (x - x_i)
```

You'll build a complete spline evaluator in the challenges.

> **Warning:** Every interpolant is unreliable outside the data range. **Extrapolation** with a polynomial
> or a spline can be wildly wrong just a little past the last point. Clamp, refuse, or use a model that you
> have a physical reason to trust.

:::quiz
How many polynomials of degree at most 3 pass through 4 points with distinct `x` values?

- [ ] none, in general
- [x] exactly one
- [ ] exactly four
- [ ] infinitely many

`n + 1` points with distinct `x` determine a unique polynomial of degree at most `n`. Lagrange and Newton
forms are two ways of writing the same polynomial.
:::

:::quiz
You interpolate a smooth function with a single polynomial through 30 equally spaced points. What is the
most likely problem?

- [ ] The polynomial is not unique.
- [x] Large oscillations near the ends of the interval (the Runge phenomenon).
- [ ] The polynomial misses some of the data points.
- [ ] Nothing: more points always improve the approximation.

High-degree interpolation on equispaced nodes can diverge near the ends even for very smooth functions.
Use Chebyshev nodes or piecewise low-degree interpolation (splines).
:::

:::exercise Table lookup {easy}
Implement linear interpolation in a table.

**Input:** `n` (at least 2), then `n` pairs `x y` with strictly increasing `x`, then query values until the
input ends.
**Output:** for each query, the interpolated value with `{:.4f}`, or `out of range` if the query is below the
first or above the last `x` (the endpoints themselves are in range).

Find the interval with `std::upper_bound` and interpolate with `std::lerp`.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<double> xs(n), ys(n);
    for (int i = 0; i < n; ++i) std::cin >> xs[i] >> ys[i];
    double q;
    while (std::cin >> q) {
    }
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<double> xs(n), ys(n);
    for (int i = 0; i < n; ++i) std::cin >> xs[i] >> ys[i];
    double q;
    while (std::cin >> q) {
        if (q < xs.front() || q > xs.back()) {
            std::cout << "out of range\n";
            continue;
        }
        const auto it = std::upper_bound(xs.begin(), xs.end(), q);
        const std::size_t i = std::clamp<std::size_t>(static_cast<std::size_t>(it - xs.begin()), 1, xs.size() - 1);
        const double t = (q - xs[i - 1]) / (xs[i] - xs[i - 1]);
        std::cout << std::format("{:.4f}\n", std::lerp(ys[i - 1], ys[i], t));
    }
}
```

```hint
`std::upper_bound` returns the first `x` that is **greater** than `q`. For `q == xs.back()` that is `end()`;
clamping the index to `xs.size() - 1` handles it (giving `t == 1`).
```

```stdin
3
0 0
1 10
3 30
0.5
2
3
-1
```

```expected
5.0000
20.0000
30.0000
out of range
```

```stdin
4
-2 4
0 0
1 1
5 -3
-2
-1.5
0.25
4
5.0001
```

```expected hidden
4.0000
3.0000
0.2500
-2.0000
out of range
```

```checks
must upper_bound|lower_bound :: Find the interval with a binary search.
must lerp :: Interpolate with std::lerp.
```
:::

:::exercise Lagrange interpolation {medium}
Evaluate the interpolating polynomial in Lagrange form.

**Input:** `n` (at least 1), then `n` pairs `x y` with distinct `x` (in any order), then query values until the
input ends.
**Output:** `p(q)` for each query, formatted `{:.6f}`.

Compute `p(q) = sum y_i L_i(q)` directly with the product formula for `L_i` (with a single point, `p` is the
constant `y_0`).

```cpp starter
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<double> xs(n), ys(n);
    for (int i = 0; i < n; ++i) std::cin >> xs[i] >> ys[i];
    double q;
    while (std::cin >> q) {
    }
}
```

```cpp solution
#include <format>
#include <iostream>
#include <vector>

double lagrange(const std::vector<double>& xs, const std::vector<double>& ys, double x) {
    double sum = 0;
    for (std::size_t i = 0; i < xs.size(); ++i) {
        double l = 1;
        for (std::size_t j = 0; j < xs.size(); ++j)
            if (j != i) l *= (x - xs[j]) / (xs[i] - xs[j]);
        sum += ys[i] * l;
    }
    return sum;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<double> xs(n), ys(n);
    for (int i = 0; i < n; ++i) std::cin >> xs[i] >> ys[i];
    double q;
    while (std::cin >> q) std::cout << std::format("{:.6f}\n", lagrange(xs, ys, q));
}
```

```hint
Two nested loops: the outer one over the points `i`, the inner one multiplying `(q - x_j) / (x_i - x_j)` for
every `j != i`.
```

```stdin
3
0 1
1 3
2 7
0.5
3
```

```expected
1.750000
13.000000
```

```stdin
1
5 2.5
-100
```

```expected
2.500000
```

```stdin
4
3 27
-1 -1
0 0
2 8
1
1.5
-2
```

```expected hidden
1.000000
3.375000
-8.000000
```

```stdin
2
1 1
4 2
2
```

```expected hidden
1.333333
```

```checks
must for :: Build each basis polynomial with a loop.
```
:::

:::exercise Newton divided differences {medium}
Build the Newton form of the interpolating polynomial.

**Input:** `n` (at least 1), then `n` pairs `x y` with distinct `x`, then query values until the input ends.

**Output:** first a line `coefficients` followed by the `n` Newton coefficients `a_0 ... a_{n-1}` (the divided
differences `f[x_0]`, `f[x_0, x_1]`, ...), each preceded by a space and formatted `{:.6f}`. Then one line per
query with the value of the polynomial, `{:.6f}`, evaluated with the nested (Horner-like) scheme

```
p = a_{n-1};  for k = n-2 down to 0:  p = p * (q - x_k) + a_k
```

Compute the divided differences **in place** in one vector: for each level `j = 1 .. n-1`, update
`a[i] = (a[i] - a[i-1]) / (x[i] - x[i-j])` for `i` from `n-1` **down to** `j`.

```cpp starter
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<double> xs(n), a(n);
    for (int i = 0; i < n; ++i) std::cin >> xs[i] >> a[i];
}
```

```cpp solution
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<double> xs(n), a(n);
    for (int i = 0; i < n; ++i) std::cin >> xs[i] >> a[i];

    for (int j = 1; j < n; ++j)
        for (int i = n - 1; i >= j; --i) a[i] = (a[i] - a[i - 1]) / (xs[i] - xs[i - j]);

    std::cout << "coefficients";
    for (double c : a) std::cout << std::format(" {:.6f}", c);
    std::cout << '\n';

    double q;
    while (std::cin >> q) {
        double p = a[n - 1];
        for (int k = n - 2; k >= 0; --k) p = p * (q - xs[k]) + a[k];
        std::cout << std::format("{:.6f}\n", p);
    }
}
```

```hint
Going **down** from `n-1` to `j` matters: `a[i]` must be updated using the old value of `a[i-1]` (from the
previous level), which would already be overwritten if you went up.
```

```stdin
3
0 1
1 3
2 7
0.5
3
```

```expected
coefficients 1.000000 2.000000 1.000000
1.750000
13.000000
```

```stdin
4
1 1
2 8
3 27
4 64
0
2.5
```

```expected hidden
coefficients 1.000000 7.000000 6.000000 1.000000
0.000000
15.625000
```

```stdin
1
-3 4
10
```

```expected hidden
coefficients 4.000000
4.000000
```

```checks
must for\s*\(\s*int\s+i\s*=\s*n\s*-\s*1 :: Update the divided differences from the end of the vector down.
```
:::
