---
title: Newton's Method and the Secant Method
summary: Fast root finding with tangents and secants - quadratic and superlinear convergence, measuring the order of convergence, how Newton's method fails (flat spots, cycles, divergence, multiple roots), and step-based stopping rules.
---

## Newton-Raphson

Near a point `x_n`, a smooth function looks like its tangent line `f(x_n) + f'(x_n) (x - x_n)`. Setting that
to zero gives **Newton's method**:

```
x_{n+1} = x_n - f(x_n) / f'(x_n)
```

Near a **simple** root (where `f'(root) != 0`), the error satisfies

```
e_{n+1} ~ C e_n^2,     C = f''(root) / (2 f'(root))
```

This is **quadratic convergence**: the number of correct digits roughly **doubles** every step. Once you are
close, 5 or 6 iterations take you from 1 correct digit to full double precision. Watch it compute `sqrt(2)`
as the root of `x^2 - 2` (this special case is the 2000-year-old Babylonian / Heron's method
`x = (x + 2/x) / 2`):

```cpp run
#include <cmath>
#include <format>
#include <iostream>

int main() {
    const double root = std::sqrt(2.0);
    double x = 1.0;
    for (int n = 0; n <= 6; ++n) {
        std::cout << std::format("x{} = {:.17f}   error {:.2e}\n", n, x, std::abs(x - root));
        x = x - (x * x - 2) / (2 * x);
    }
}
```

```output
x0 = 1.00000000000000000   error 4.14e-01
x1 = 1.50000000000000000   error 8.58e-02
x2 = 1.41666666666666674   error 2.45e-03
x3 = 1.41421568627450989   error 2.12e-06
x4 = 1.41421356237468987   error 1.59e-12
x5 = 1.41421356237309515   error 0.00e+00
x6 = 1.41421356237309492   error 2.22e-16
```

The errors go `4e-1, 9e-2, 2e-3, 2e-6, 2e-12`, and then the iteration lands on the correctly rounded value.
Notice the last line: one more step moved it by one ULP. Near the root, `x * x - 2` is a tiny number computed
with a rounding error of its own, so in floating point an iteration doesn't settle on a single value; it
jitters in the last bit. A stopping test must never demand more accuracy than that.

## Order of convergence

A method converges with **order** `p` if `e_{n+1} ~ C e_n^p`. You can estimate `p` from three consecutive
errors:

```
p ~ log(e_{n+1} / e_n) / log(e_n / e_{n-1})
```

| Method | Order | Function evaluations per step |
| --- | --- | --- |
| bisection | 1 (rate 1/2) | 1 |
| Newton | 2 | 2 (`f` and `f'`) |
| secant | `(1 + sqrt(5)) / 2 ~ 1.618` | 1 |
| Halley, other higher-order methods | 3 or more | 3 or more |

## How Newton's method fails

Quadratic convergence only kicks in **near** the root. From a poor starting point, Newton can do almost
anything:

- **Flat spots:** if `f'(x_n) = 0` the step is a division by zero; if it's just small, the step shoots off
  far away. `x^2 - 2` started at `x0 = 0` fails immediately.
- **Cycles:** for `f(x) = x^3 - 2x + 2` started at `x0 = 0`, the iterates go `0, 1, 0, 1, ...` forever.
- **Divergence:** for `f(x) = atan(x)` (root 0), any start with `|x0| > 1.3917` produces iterates that
  alternate in sign and grow without bound.
- **Multiple roots:** at a root of multiplicity `m` (like `(x - 1)^2`, where `f'` is also zero), convergence
  is only **linear** with rate `(m - 1) / m`. If you know `m`, the step `x - m f / f'` restores quadratic
  convergence.
- **The wrong root:** started far away, Newton may converge, but to a root you didn't want.

```cpp run
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double x = 0;                       // a cycle: f = x^3 - 2x + 2
    for (int n = 0; n < 6; ++n) {
        std::cout << x << ' ';
        x -= (x * x * x - 2 * x + 2) / (3 * x * x - 2);
    }
    std::cout << '\n';

    double y = 1.5;                     // divergence: f = atan(y), f' = 1 / (1 + y^2)
    for (int n = 0; n < 5; ++n) {
        std::cout << std::format("{:.4g} ", y);
        y -= std::atan(y) * (1 + y * y);
    }
    std::cout << '\n';

    double z = 2;                       // a double root: f = (z - 1)^2, linear convergence
    for (int n = 0; n < 5; ++n) {
        std::cout << std::format("{:.6f} ", z);
        z -= (z - 1) * (z - 1) / (2 * (z - 1));
    }
    std::cout << '\n';
}
```

```output
0 1 0 1 0 1
1.5 -1.694 2.321 -5.114 32.3
2.000000 1.500000 1.250000 1.125000 1.062500
```

Robust solvers therefore combine Newton with a bracket: take the Newton step if it lands inside the current
bracket and makes good progress, otherwise bisect. You'll write one in the challenges.

## The secant method

Newton needs the derivative. When it isn't available (or is expensive), replace the tangent with the line
through the last **two** iterates:

```
x_{n+1} = x_n - f(x_n) (x_n - x_{n-1}) / (f(x_n) - f(x_{n-1}))
```

The order drops to the golden ratio `1.618`, but each step needs only **one** new evaluation of `f`. Two
secant steps cost the same as one Newton step and improve the error by a power of `1.618^2 ~ 2.6`, so the
secant method is often *faster* per function evaluation. The failure modes are similar to Newton's, plus one
of its own: if `f(x_n) == f(x_{n-1})`, the secant is horizontal.

## Stopping Newton and secant iterations

For fast-converging methods, the **step size** is an excellent error estimate: with quadratic convergence,
`|x_{n+1} - x_n|` is almost exactly the error of `x_n`, and the error of `x_{n+1}` is far smaller. So stop
when

```
|x_{n+1} - x_n| <= atol + rtol * |x_{n+1}|
```

(or when `f(x) == 0` exactly), with `rtol` around `1e-12` to `1e-14`, and always with an iteration limit. Don't
ask for `rtol` below about `4 eps ~ 1e-15`: rounding errors in evaluating `f` make the last bits of the
iterates jitter, and the test might never pass.

:::quiz
Newton's method is converging quadratically to a simple root, and the current error is about `1e-4`. About
how large is the error after **two** more steps (assuming `C ~ 1`)?

- [ ] `1e-6`
- [ ] `1e-8`
- [x] `1e-16`
- [ ] `1e-12`

Quadratic convergence squares the error each step: `1e-4 -> 1e-8 -> 1e-16`.
:::

:::quiz
You run Newton's method on `f(x) = (x - 3)^2 (x + 1)` starting at `x0 = 4`. What do you observe?

- [ ] Quadratic convergence to 3
- [x] Linear convergence to 3, with the error roughly halving each step
- [ ] Divergence
- [ ] Convergence to -1

`x = 3` is a double root (multiplicity 2), so Newton converges linearly with rate `(m - 1)/m = 1/2`. The
step `x - 2 f / f'` would restore quadratic convergence.
:::

:::exercise Heron's square root {easy}
Heron's method computes `sqrt(s)` (for `s > 0`) with the Newton iteration `x = (x + s / x) / 2`. Started at
`x0 = max(s, 1)`, which is at least the root, every iterate is **above** the root and the sequence
decreases, until rounding makes it stop decreasing. That gives a stopping rule with no tolerance at all:
iterate while the new value is **smaller** than the old one.

For each `s` print the result with `std::format("{:.12f}")` and the number of iterations that made `x`
smaller.

**Output:** `sqrt(s) = R in N steps`, with `s` printed with `{}`.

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
        double x = std::max(s, 1.0);
        int n = 0;
        while (true) {
            const double next = (x + s / x) / 2;
            if (!(next < x)) break;
            x = next;
            ++n;
        }
        std::cout << std::format("sqrt({}) = {:.12f} in {} steps\n", s, x, n);
    }
}
```

```hint
Compute `next`, and `break` unless `next < x`. Count the steps where you actually moved.
```

```stdin
2
1
100
```

```expected
sqrt(2) = 1.414213562373 in 5 steps
sqrt(1) = 1.000000000000 in 0 steps
sqrt(100) = 10.000000000000 in 8 steps
```

```stdin
0.0001
1e20
3
```

```expected hidden
sqrt(1e-04) = 0.010000000000 in 11 steps
sqrt(1e+20) = 10000000000.000000000000 in 38 steps
sqrt(3) = 1.732050807569 in 5 steps
```

```checks
mustnot sqrt\s*\( :: Compute the root with Heron's iteration, not std::sqrt.
```
:::

:::exercise Newton on a polynomial {medium}
Run Newton's method on a polynomial `p(x) = c0 + c1 x + ... + cd x^d`.

**Input:** the degree `d >= 1`, the coefficients `c0 ... cd`, and the start `x0`.

**Algorithm:** evaluate `p(x)` and `p'(x)` together with Horner's rule: going from the highest
coefficient down, `dp = dp * x + p; p = p * x + c[i];` (update `dp` first, starting both at 0). Then for
iteration `k = 1, 2, ..., 100`:

1. evaluate `p` and `p'` at the current `x`; if `p == 0`, stop: `x` is the root;
2. if `p' == 0`, print `zero derivative at iteration k` and stop;
3. compute `x_new = x - p / p'`, set `x = x_new`; if `|step| <= 1e-12 * max(1, |x_new|)`, stop.

If 100 iterations pass without stopping, print `no convergence`.

**Output:** `root R after K iterations` (`R` with `{:.8f}`, `K` the number of the iteration that stopped),
or one of the failure lines.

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
    double x;
    std::cin >> x;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int d;
    std::cin >> d;
    std::vector<double> c(d + 1);
    for (auto& v : c) std::cin >> v;
    double x;
    std::cin >> x;

    for (int k = 1; k <= 100; ++k) {
        double p = 0, dp = 0;
        for (int i = d; i >= 0; --i) {
            dp = dp * x + p;
            p = p * x + c[i];
        }
        if (p == 0) {
            std::cout << std::format("root {:.8f} after {} iterations\n", x, k);
            return 0;
        }
        if (dp == 0) {
            std::cout << "zero derivative at iteration " << k << '\n';
            return 0;
        }
        const double step = p / dp;
        x -= step;
        if (std::abs(step) <= 1e-12 * std::max(1.0, std::abs(x))) {
            std::cout << std::format("root {:.8f} after {} iterations\n", x, k);
            return 0;
        }
    }
    std::cout << "no convergence\n";
}
```

```hint
The derivative recurrence works because `p_new = p_old * x + c` implies `p_new' = p_old' * x + p_old`.
That's why `dp` must be updated with the *old* `p`.
```

```stdin
2
-2 0 1
1
```

```expected
root 1.41421356 after 6 iterations
```

```stdin
3
-6 11 -6 1
0
```

```expected
root 1.00000000 after 8 iterations
```

```stdin
2
-2 0 1
0
```

```expected hidden
zero derivative at iteration 1
```

```stdin
3
2 -2 0 1
0
```

```expected hidden
no convergence
```

```stdin
2
1 -2 1
3
```

```expected hidden
root 1.00000001 after 29 iterations
```

```stdin
1
5 2
100
```

```expected hidden
root -2.50000000 after 2 iterations
```

```checks
must dp|deriv|d_?p :: Evaluate the derivative alongside the polynomial.
```
:::

:::exercise The secant method {medium}
Find a root of `f(x) = x^3 - 2x - 5` (Wallis's classic example, root near 2.09) or of `f(x) = x - cos(x)`,
with the secant method.

**Input:** the function name (`wallis` or `cosine`), then the two starting points `x0 x1`.

**Algorithm:** for iteration `k = 1, 2, ..., 50`:

1. if `f(x1) == f(x0)`, print `flat secant at iteration k` and stop;
2. `x2 = x1 - f(x1) * (x1 - x0) / (f(x1) - f(x0))`; then `x0 = x1`, `x1 = x2`;
3. if `|x1 - x0| <= 1e-12 * max(1, |x1|)` or `f(x1) == 0`, stop.

Evaluate `f` **once** per new point: keep `f(x0)` and `f(x1)` in variables.

**Output:** `root R after K iterations` with `R` formatted `{:.10f}`, or the failure line, or
`no convergence` after 50 iterations.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>

int main() {
    std::string name;
    double x0, x1;
    std::cin >> name >> x0 >> x1;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>

int main() {
    std::string name;
    double x0, x1;
    std::cin >> name >> x0 >> x1;
    auto f = [&](double x) { return name == "wallis" ? (x * x - 2) * x - 5 : x - std::cos(x); };

    double f0 = f(x0), f1 = f(x1);
    for (int k = 1; k <= 50; ++k) {
        if (f1 == f0) {
            std::cout << "flat secant at iteration " << k << '\n';
            return 0;
        }
        const double x2 = x1 - f1 * (x1 - x0) / (f1 - f0);
        x0 = x1;
        f0 = f1;
        x1 = x2;
        f1 = f(x1);
        if (std::abs(x1 - x0) <= 1e-12 * std::max(1.0, std::abs(x1)) || f1 == 0) {
            std::cout << std::format("root {:.10f} after {} iterations\n", x1, k);
            return 0;
        }
    }
    std::cout << "no convergence\n";
}
```

```hint
After computing `x2`, shift: the old `x1` (and its `f` value) becomes `x0`, and `x2` becomes `x1`. Then
evaluate `f` at the new `x1` only.
```

```stdin
wallis 2 3
```

```expected
root 2.0945514815 after 7 iterations
```

```stdin
cosine 0 1
```

```expected
root 0.7390851332 after 6 iterations
```

```stdin
wallis 1 -1
```

```expected hidden
root 2.0945514815 after 26 iterations
```

```stdin
wallis 10 20
```

```expected hidden
root 2.0945514815 after 14 iterations
```

```checks
mustnot \bf'|deriv :: The secant method doesn't use the derivative.
```
:::
