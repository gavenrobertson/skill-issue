---
title: Bisection and Stopping Criteria
summary: Solving f(x) = 0 by repeatedly halving a bracket - why it always converges, how many iterations it needs, implementing it robustly in floating point, and how to decide when any iterative method should stop.
---

## Root finding

A huge number of numerical problems reduce to finding `x` with `f(x) = 0`: the interest rate that makes a
loan's payments add up, the angle where a projectile lands on a target, the time at which two orbits
cross, the parameter that fits a model to data. Even an innocent equation like `x = cos(x)` or Kepler's
`M = E - e sin(E)` has no closed-form solution, so we **iterate**: produce a sequence of approximations that
converges to the root, and stop when it is good enough.

This module's methods all work with a **black box** `f`: they only call it, and the cost of a method is
mostly the number of calls.

## Brackets and the intermediate value theorem

If `f` is continuous on `[a, b]` and `f(a)` and `f(b)` have opposite signs, then `f` has at least one root in
`[a, b]` (the **intermediate value theorem**). Such an interval is a **bracket**. Bisection keeps a bracket
and halves it every step:

1. compute the midpoint `m` and `f(m)`;
2. if `f(m)` has the same sign as `f(a)`, the root is in `[m, b]`: set `a = m`; otherwise set `b = m`;
3. repeat until the bracket is small enough.

After `n` steps the bracket has width `(b - a) / 2^n`, so to reach a width `tol` you need

```
n = ceil(log2((b - a) / tol))
```

iterations, *independent of `f`*. Bisection gains exactly one bit per step (**linear convergence** with rate
1/2): about 3.3 steps per decimal digit, 52 steps from width 1 to full double precision. That is slow
compared with the methods of the next lesson, but bisection **cannot fail** once you have a bracket. Robust
libraries always keep a bracket around and fall back to bisection when faster steps misbehave.

## Bisection done right in floating point

```cpp run
#include <cmath>
#include <format>
#include <iostream>

// Finds a root of f in [a, b], given that f(a) and f(b) have opposite signs.
template <typename F>
double bisect(F f, double a, double b, double tol, int& iterations) {
    double fa = f(a);
    iterations = 0;
    while (std::abs(b - a) > tol) {
        const double m = a + (b - a) / 2;
        if (m == a || m == b) break;            // the bracket can't shrink any further
        const double fm = f(m);
        ++iterations;
        if (fm == 0) return m;
        if (std::signbit(fm) == std::signbit(fa)) {
            a = m;
            fa = fm;
        } else {
            b = m;
        }
    }
    return a + (b - a) / 2;
}

int main() {
    int n = 0;
    const double r = bisect([](double x) { return x - std::cos(x); }, 0.0, 1.0, 1e-12, n);
    std::cout << std::format("x = cos x at {:.10f} after {} iterations\n", r, n);
    const double s = bisect([](double x) { return x * x - 2; }, 0.0, 2.0, 0.0, n);   // tol 0: go all the way
    std::cout << std::format("sqrt(2) ~ {:.17g} after {} iterations (std::sqrt: {:.17g})\n", s, n, std::sqrt(2.0));
}
```

```output
x = cos x at 0.7390851332 after 40 iterations
sqrt(2) ~ 1.4142135623730949 after 53 iterations (std::sqrt: 1.4142135623730951)
```

The details matter:

- **`a + (b - a) / 2`** rather than `(a + b) / 2`: for huge `a` and `b`, `a + b` can overflow. C++20's
  `std::midpoint(a, b)` (in `<numeric>`) does this correctly for you.
- **Compare signs, don't multiply.** The common test `f(a) * f(m) < 0` can underflow to 0 (for values like
  `1e-200 * 1e-200`) or overflow to infinity, and then gives the wrong answer. `std::signbit` (or
  `(fa < 0) != (fm < 0)`) is exact.
- **Stop when the bracket can't shrink.** Once `a` and `b` are neighbouring doubles, the midpoint rounds to
  one of them, and a loop waiting for `b - a <= 1e-20` (an impossible tolerance near 1) would run forever.
  With the `m == a || m == b` check, `tol = 0` means "as accurate as doubles allow": the final bracket is two
  neighbouring doubles with the root between them. Above, the answer is one ULP below `std::sqrt(2.0)` (the
  correctly rounded root) because we return an endpoint of that last bracket, not necessarily the nearer one.
- **Reuse `f(a)`.** Each iteration costs a single evaluation of `f`.

## Stopping criteria

Every iterative method needs a rule for when to stop. The common ones, each with a weakness:

| Criterion | Test | Weakness |
| --- | --- | --- |
| absolute step / width | `|x_new - x| <= atol` | depends on the scale of `x`: hopeless for `x ~ 1e10` if `atol = 1e-12` |
| relative step / width | `|x_new - x| <= rtol * |x_new|` | breaks down if the root is 0 |
| residual | `|f(x)| <= ftol` | depends on the scale of `f`: multiply `f` by `1e6` and the answer changes |
| iteration limit | `iter >= max_iter` | not a convergence test at all, but **always** include one |

A good default combines them: stop when `|x_new - x| <= atol + rtol * |x_new|` (absolute tolerance near
zero, relative elsewhere), or when `f(x) == 0` exactly, and give up with an error after `max_iter`
iterations.

The residual deserves care. A small `|f(x)|` means `x` is the exact root of a slightly perturbed problem
(`f(x) - f(x) = 0`): it is the **backward error**. How far `x` is from the true root (the **forward error**)
is roughly `|f(x)| / |f'(root)|`. For a function with a flat crossing, like `(x - 1)^3`, a tiny residual can
hide a large error in `x`: the root is **ill-conditioned**, and no stopping rule can fix that.

> **Pitfall:** Stopping on `|f(x)| < 1e-12` alone, with `f` measured in, say, pascals (values around `1e5`), is
> asking for more than double precision can give; `f` can't even be *evaluated* that accurately. The loop
> never terminates unless there is also an iteration limit.

:::quiz
Why is `if (f(a) * f(m) < 0)` a bad test in a bisection loop?

- [ ] Multiplication is slower than comparison.
- [x] The product can underflow to zero or overflow to infinity, giving the wrong answer.
- [ ] It doesn't work for negative values.
- [ ] It's undefined behavior for doubles.

With `f(a) = 1e-200` and `f(m) = -1e-200`, the product is `-1e-400`, which underflows to `-0.0`, and `-0.0 < 0`
is false. Compare the signs directly with `std::signbit` instead.
:::

:::quiz
A bisection starts with the bracket `[0, 8]` and stops when its width is at most `0.001`. How many
iterations does it take?

- [ ] 10
- [ ] 12
- [x] 13
- [ ] 8000

The width after `n` steps is `8 / 2^n`. `8 / 2^12 ~ 0.00195` is still too wide, `8 / 2^13 ~ 0.00098` is not:
`ceil(log2(8000)) = 13`.
:::

:::exercise Square root by bisection {easy}
Find `sqrt(s)` for `s >= 0` by bisection on `f(x) = x * x - s` over the bracket `[0, max(1, s)]`.

Stop when the bracket width `b - a` is at most `1e-10`, and print the midpoint of the final bracket with
`std::format("{:.8f}")` and the number of iterations (bisection steps) performed.

Use exactly this loop: `while (b - a > 1e-10) { m = a + (b - a) / 2; if (m * m - s > 0) b = m; else a = m; ++n; }`

**Input:** several values of `s`, until the input ends.
**Output:** `sqrt(s) = R after N iterations` per line.

```cpp starter
#include <algorithm>
#include <format>
#include <iostream>

int main() {
    double s;
    while (std::cin >> s) {
    }
}
```

```cpp solution
#include <algorithm>
#include <format>
#include <iostream>

int main() {
    double s;
    while (std::cin >> s) {
        double a = 0, b = std::max(1.0, s);
        int n = 0;
        while (b - a > 1e-10) {
            const double m = a + (b - a) / 2;
            if (m * m - s > 0) b = m;
            else a = m;
            ++n;
        }
        std::cout << std::format("sqrt({}) = {:.8f} after {} iterations\n", s, a + (b - a) / 2, n);
    }
}
```

```hint
Why `max(1, s)`? For `s < 1` the root is larger than `s` (`sqrt(0.25) = 0.5`), so `[0, s]` is not a bracket.
```

```stdin
2
9
0.25
```

```expected
sqrt(2) = 1.41421356 after 35 iterations
sqrt(9) = 3.00000000 after 37 iterations
sqrt(0.25) = 0.50000000 after 34 iterations
```

```stdin
0
1000000
1e-6
```

```expected hidden
sqrt(0) = 0.00000000 after 34 iterations
sqrt(1e+06) = 1000.00000000 after 54 iterations
sqrt(1e-06) = 0.00100000 after 34 iterations
```

```checks
must while :: Loop until the bracket is small enough.
mustnot sqrt\s*\( :: Find the root by bisection, without std::sqrt.
```
:::

:::exercise Bisect a polynomial {medium}
Find a root of the polynomial `p(x) = c0 + c1 x + ... + cd x^d` in a bracket `[a, b]`.

**Input:** the degree `d`, then the `d + 1` coefficients `c0 ... cd`, then `a b` (`a < b`).

**Algorithm:** evaluate `p` with **Horner's rule**. If `p(a)` or `p(b)` is exactly 0, that endpoint is the
root (check `a` first) after 0 iterations. If `p(a)` and `p(b)` have the same sign, print `no sign change`.
Otherwise bisect exactly like the lesson's `bisect` with `tol = 1e-12`: stop when `b - a <= 1e-12`, when the
midpoint equals `a` or `b`, or when `p(m) == 0` (then `m` is the root); count one iteration per evaluation
of `p(m)`; compare signs with `std::signbit`. The answer is the midpoint of the final bracket (or `m`).

**Output:** `root R after N iterations` with `R` formatted `{:.10f}`, or `no sign change`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int d;
    std::cin >> d;
    std::vector<double> c(d + 1);
    for (auto& x : c) std::cin >> x;
    double a, b;
    std::cin >> a >> b;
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
    for (auto& x : c) std::cin >> x;
    double a, b;
    std::cin >> a >> b;

    double fa = horner(c, a);
    const double fb = horner(c, b);
    if (fa == 0 || fb == 0) {
        std::cout << std::format("root {:.10f} after 0 iterations\n", fa == 0 ? a : b);
        return 0;
    }
    if (std::signbit(fa) == std::signbit(fb)) {
        std::cout << "no sign change\n";
        return 0;
    }
    int n = 0;
    while (b - a > 1e-12) {
        const double m = a + (b - a) / 2;
        if (m == a || m == b) break;
        const double fm = horner(c, m);
        ++n;
        if (fm == 0) {
            std::cout << std::format("root {:.10f} after {} iterations\n", m, n);
            return 0;
        }
        if (std::signbit(fm) == std::signbit(fa)) {
            a = m;
            fa = fm;
        } else {
            b = m;
        }
    }
    std::cout << std::format("root {:.10f} after {} iterations\n", a + (b - a) / 2, n);
}
```

```hint
Horner's rule evaluates `c0 + x (c1 + x (c2 + ...))` from the highest coefficient down:
`r = 0; for (i = d; i >= 0; --i) r = r * x + c[i];`.
```

```hint
Only `f(a)` needs to be remembered between iterations: compare the sign of `f(m)` with it.
```

```stdin
2
-2 0 1
0 2
```

```expected
root 1.4142135624 after 41 iterations
```

```stdin
3
-6 11 -6 1
2.5 10
```

```expected
root 3.0000000000 after 43 iterations
```

```stdin
2
1 0 1
-5 5
```

```expected hidden
no sign change
```

```stdin
3
-6 11 -6 1
1 1.5
```

```expected hidden
root 1.0000000000 after 0 iterations
```

```stdin
1
-3 4
0 1
```

```expected hidden
root 0.7500000000 after 2 iterations
```

```stdin
3
0 -1 0 1
-0.5 0.5
```

```expected hidden
root 0.0000000000 after 1 iterations
```

```checks
must signbit :: Compare signs with std::signbit.
```
:::

:::exercise All roots on a grid {medium}
A single bracket finds a single root. To find all the roots of `f(x) = x^3 - 6x^2 + 11x - 6 + k` on an
interval, scan a grid and bisect every cell where the sign changes.

**Input:** `k`, then `lo hi n`: the interval `[lo, hi]` is split into `n` equal cells with endpoints
`x_i = lo + i * (hi - lo) / n` for `i = 0..n`.

**Algorithm:**

- If `f(x_i) == 0` exactly at a grid point, report `x_i` as a root.
- For each cell `[x_i, x_{i+1}]` whose endpoint values are both non-zero and have opposite signs, bisect it
  (stop when the width is at most `1e-12` or the midpoint equals an endpoint; ignore `f(m) == 0` checks and
  just keep halving) and report the midpoint of the final bracket.

**Output:** the roots in increasing order, one per line, formatted `{:.8f}`, then `R roots` (with `R` the
count, `1 roots` included).

```cpp starter
#include <cmath>
#include <format>
#include <iostream>

double f(double x, double k) { return ((x - 6) * x + 11) * x - 6 + k; }

int main() {
    double k, lo, hi;
    int n;
    std::cin >> k >> lo >> hi >> n;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

double f(double x, double k) { return ((x - 6) * x + 11) * x - 6 + k; }

double bisect(double a, double b, double k) {
    const bool sa = std::signbit(f(a, k));
    while (b - a > 1e-12) {
        const double m = a + (b - a) / 2;
        if (m == a || m == b) break;
        if (std::signbit(f(m, k)) == sa) a = m;
        else b = m;
    }
    return a + (b - a) / 2;
}

int main() {
    double k, lo, hi;
    int n;
    std::cin >> k >> lo >> hi >> n;
    auto grid = [&](int i) { return lo + i * (hi - lo) / n; };
    std::vector<double> roots;
    for (int i = 0; i <= n; ++i) {
        const double x = grid(i);
        if (f(x, k) == 0) roots.push_back(x);
        if (i == n) break;
        const double y = grid(i + 1);
        const double fx = f(x, k), fy = f(y, k);
        if (fx != 0 && fy != 0 && std::signbit(fx) != std::signbit(fy)) roots.push_back(bisect(x, y, k));
    }
    for (double r : roots) std::cout << std::format("{:.8f}\n", r);
    std::cout << roots.size() << " roots\n";
}
```

```hint
Roots come out in increasing order automatically if you walk the cells from left to right and check each
grid point before the cell to its right.
```

```hint
With `k = 0` the roots are exactly 1, 2 and 3. If the grid hits them exactly, `f` is exactly 0 there, and
the neighbouring cells don't show a sign change (one endpoint is 0), so each root is reported once.
```

```stdin
0.1
0 4 40
```

```expected
0.95331947
2.10103126
2.94564927
3 roots
```

```stdin
0
0 4 4
```

```expected
1.00000000
2.00000000
3.00000000
3 roots
```

```stdin
-0.5
0 5 7
```

```expected hidden
3.19148788
1 roots
```

```stdin
5
-10 10 1000
```

```expected hidden
0.09583914
1 roots
```

```stdin
0.3
0 4 1
```

```expected hidden
0.87458122
1 roots
```

```checks
must signbit :: Compare signs with std::signbit.
```
:::
