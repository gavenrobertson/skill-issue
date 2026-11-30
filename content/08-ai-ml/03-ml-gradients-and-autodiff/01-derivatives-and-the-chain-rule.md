---
title: Derivatives and the Chain Rule
summary: The calculus that training runs on, from intuition - derivatives as slopes and rates, the rules for computing them, the chain rule for composed functions, and finite-difference approximations with the trade-off between truncation and rounding error.
---

## Why derivatives

Training a model means adjusting its parameters to make a loss smaller. If you could only evaluate the loss, you
would have to guess: nudge a parameter, see whether the loss went down, repeat, separately for millions of
parameters. A **derivative** tells you, at once, which direction is downhill and how steep it is. Every training
algorithm in the rest of this track (gradient descent, backpropagation, Adam) is built on derivatives, and this
module builds them from scratch, ending with an engine that computes them automatically for any expression.

You don't need any calculus background. You need the idea, a handful of rules, and one big rule: the chain rule.

## The derivative is a slope

Take a function `f(x)`. Move `x` a little, by `h`, and see how much `f` changes. The ratio

```
( f(x + h) - f(x) ) / h
```

is the slope of the straight line through the two points `(x, f(x))` and `(x + h, f(x + h))`: how many units `f`
rises per unit of `x`. As `h` shrinks toward 0, that line approaches the **tangent** to the curve at `x`, and the ratio
approaches a number: the **derivative** `f'(x)` (also written `df/dx`):

```
f'(x) = limit as h → 0 of ( f(x + h) - f(x) ) / h
```

Read it as a **rate of change**: if `f'(3) = 6`, then near `x = 3`, increasing `x` by a small amount `ε` increases `f` by
about `6 ε`. A positive derivative means "f goes up when x goes up", a negative one means "f goes down", and zero means
the curve is flat there (as at the bottom of a valley, which is exactly where minimization wants to end up).

Let's compute one. For `f(x) = x²`:

```
( (x + h)² - x² ) / h = ( x² + 2xh + h² - x² ) / h = 2x + h   →   2x as h → 0
```

So the derivative of `x²` is `2x`: at `x = 3` the slope is 6, at `x = 0` it is 0 (the bottom of the parabola), at
`x = -1` it is `-2` (going downhill to the right).

## The rules

Nobody computes limits by hand for every function. A few rules, each proved once from the definition, cover
everything ML needs (`c` and `n` are constants):

| Function | Derivative |
| --- | --- |
| `c` | `0` |
| `x^n` | `n x^(n-1)` (any real `n`: `1/x = x^-1` gives `-1/x²`, `sqrt(x) = x^0.5` gives `0.5 / sqrt(x)`) |
| `e^x` | `e^x` (the only function that is its own derivative) |
| `log x` (natural log) | `1 / x` |
| `sin x` | `cos x` |
| `cos x` | `-sin x` |
| `tanh x` | `1 - tanh² x` |
| `c · f(x)` | `c · f'(x)` |
| `f(x) + g(x)` | `f'(x) + g'(x)` |
| `f(x) · g(x)` | `f'(x) g(x) + f(x) g'(x)` (the **product rule**) |
| `f(x) / g(x)` | `( f'(x) g(x) - f(x) g'(x) ) / g(x)²` (the **quotient rule**) |

For example, `f(x) = 3x² + 5x - 7` has `f'(x) = 6x + 5`, and `f(x) = x² e^x` has `f'(x) = 2x e^x + x² e^x` by the
product rule.

## The chain rule

Models are **compositions**: the output of one function feeds the next. A neuron computes `σ(w x + b)`, the sigmoid of a
linear function; a network stacks dozens of such steps; the loss wraps the whole thing. The **chain rule** says how to
differentiate a composition. If `y = f(u)` and `u = g(x)`, then

```
dy/dx = dy/du · du/dx = f'(g(x)) · g'(x)
```

**Rates multiply.** If `u` changes 3 times as fast as `x`, and `y` changes 2 times as fast as `u`, then `y` changes
`2 · 3 = 6` times as fast as `x`, like meshing gears. For a longer chain `x → u → v → y`, multiply all the links:
`dy/dx = dy/dv · dv/du · du/dx`.

Example: `y = (3x + 1)²`. Let `u = 3x + 1`, so `y = u²`. Then `dy/du = 2u` and `du/dx = 3`, so
`dy/dx = 2u · 3 = 6(3x + 1)`. (Expanding `9x² + 6x + 1` and differentiating gives `18x + 6`, the same thing.)

### Example: the sigmoid

The sigmoid `σ(z) = 1 / (1 + e^(-z))` from logistic regression is a chain: `u = -z`, `v = e^u`, `w = 1 + v`,
`σ = w^(-1)`. Multiplying the links:

```
dσ/dz = (-w^(-2)) · (1) · (e^u) · (-1) = e^(-z) / (1 + e^(-z))²
```

which simplifies to the famous form

```
σ'(z) = σ(z) · (1 - σ(z))
```

(check: `σ(1 - σ) = 1/(1+e^-z) · e^-z/(1+e^-z)`). The derivative is largest, `0.25`, at `z = 0`, and tiny for large `|z|`:
a saturated sigmoid barely responds to its input, which will matter for neural networks.

### Example: why logistic regression's gradient is so simple

Module 2 claimed that the cross-entropy loss of logistic regression has gradient `(p - y) x`. Now we can derive it.
For one example with label `y = 1`, the loss is `L = -log(p)` with `p = σ(z)` and `z = w x + b`. Chain the three links:

```
dL/dp = -1 / p
dp/dz = p (1 - p)
dz/dw = x
dL/dw = (-1/p) · p (1 - p) · x = -(1 - p) x = (p - 1) x = (p - y) x
```

The `1/p` from the logarithm cancels the `p` from the sigmoid. The same calculation for `y = 0` (with `L = -log(1 - p)`)
gives `p · x = (p - y) x` as well. This cancellation is why the sigmoid and cross-entropy are always used together.

:::quiz
What is the derivative of `f(x) = e^(2x)`?

- [ ] `e^(2x)`
- [x] `2 e^(2x)`
- [ ] `2x e^(2x - 1)`
- [ ] `e^2`

Chain rule with `u = 2x`: `d(e^u)/du = e^u` and `du/dx = 2`, so `f'(x) = 2 e^(2x)`. The power rule doesn't apply: the
variable is in the exponent, not the base.
:::

:::quiz
`f(x) = log(x² + 1)`. What is `f'(1)`?

- [ ] `0.5`
- [x] `1`
- [ ] `2`
- [ ] `log 2`

`f'(x) = 1/(x² + 1) · 2x`, so `f'(1) = 2/2 = 1`.
:::

## Derivatives by finite differences

The definition suggests an approximation: pick a small `h` and compute the ratio. This **finite difference** needs only
the ability to evaluate `f`, no calculus at all, which makes it the perfect **test** for derivatives computed any other
way.

- **Forward difference:** `( f(x + h) - f(x) ) / h`. Its error is proportional to `h` (it is "first order").
- **Central difference:** `( f(x + h) - f(x - h) ) / (2h)`. Its error is proportional to `h²` ("second order"): the
  errors on the two sides cancel to first order. With `h = 1e-4`, that's an error around `1e-8` instead of `1e-4`.

So why not take `h = 1e-15`? Because of **rounding**. `f(x + h)` and `f(x)` are each computed with a relative error of
about `1e-16` (the machine epsilon from the floating-point module). Their difference is tiny, so those rounding errors,
divided by the tiny `h`, become huge: the rounding part of the error grows like `1e-16 / h`. The total error is a
trade-off between the **truncation error** (`h` or `h²`, shrinking with `h`) and the **rounding error** (`1e-16 / h`,
growing as `h` shrinks). For the central difference the sweet spot is around `h ≈ 1e-5` to `1e-6`, with an error near
`1e-10`; for the forward difference, around `h ≈ 1e-8`.

```cpp run
#include <cmath>
#include <format>
#include <iostream>

int main() {
    // f(x) = x^3 at x = 2, exact derivative 12. Polynomials keep this table reproducible:
    // only +, -, *, / are involved, and IEEE 754 rounds those identically on every machine.
    auto f = [](double x) { return x * x * x; };
    const double x = 2.0, exact = 12.0;
    std::cout << "      h     forward error   central error\n";
    for (double h : {1e-1, 1e-2, 1e-3, 1e-4}) {
        const double fwd = (f(x + h) - f(x)) / h;
        const double ctr = (f(x + h) - f(x - h)) / (2 * h);
        std::cout << std::format("{:7.0e}  {:14.8f}  {:14.8f}\n", h, fwd - exact, ctr - exact);
    }
}
```

```output
      h     forward error   central error
  1e-01      0.61000000      0.01000000
  1e-02      0.06010000      0.00010000
  1e-03      0.00600100      0.00000100
  1e-04      0.00060001      0.00000001
```

Each factor of 10 in `h` cuts the forward error by 10 and the central error by 100, as predicted. (For `x³` the
central difference's error is exactly `h²`.) Push `h` much smaller and the rounding noise takes over; the next lesson
uses central differences with `h = 1e-5` to check gradients.

> **Note:** Finite differences are a test, not a training method: a function of `n` parameters needs `2n` evaluations
> for one gradient, while the automatic differentiation built later in this module gets all `n` derivatives for the
> price of about two evaluations.

:::exercise Polynomial and its derivative {easy}
Evaluate a polynomial `p(x) = c0 + c1 x + c2 x² + ... + cn x^n` and its derivative `p'(x) = c1 + 2 c2 x + ... + n cn x^(n-1)`
at several points.

Use **Horner's method** for both: `p(x) = c0 + x (c1 + x (c2 + ... + x cn))`, i.e. start with `r = cn` and repeat
`r = r * x + c_k` for `k = n-1` down to `0`; do the same with the derivative's coefficients `k * c_k`.

**Input:** `n`, then the `n + 1` coefficients `c0 ... cn`; then `q`, then `q` values of `x`.
**Output:** one line per `x`: `p(X) = P, p'(X) = D` where `X` is the input value, all three printed with
`std::format("{:.4f}")`, with `0.0000` instead of `-0.0000`.

```cpp starter
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<double> c(n + 1);
    for (double& v : c) std::cin >> v;
}
```

```cpp solution
#include <format>
#include <iostream>
#include <string>
#include <vector>

std::string fixed4(double x) {
    std::string s = std::format("{:.4f}", x);
    return s == "-0.0000" ? "0.0000" : s;
}

double horner(const std::vector<double>& c, double x) {
    double r = 0;
    for (std::size_t k = c.size(); k-- > 0;) r = r * x + c[k];
    return r;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<double> c(n + 1);
    for (double& v : c) std::cin >> v;
    std::vector<double> dc;   // derivative coefficients: k * c_k for k = 1..n
    for (int k = 1; k <= n; ++k) dc.push_back(k * c[k]);

    int q;
    std::cin >> q;
    for (int i = 0; i < q; ++i) {
        double x;
        std::cin >> x;
        std::cout << "p(" << fixed4(x) << ") = " << fixed4(horner(c, x)) << ", p'(" << fixed4(x)
                  << ") = " << fixed4(horner(dc, x)) << '\n';
    }
}
```

```hint
The derivative of `c_k x^k` is `k c_k x^(k-1)`, so the derivative's coefficient list is `c1, 2 c2, 3 c3, ..., n cn`:
one shorter than the original. A constant polynomial (`n = 0`) has the empty list, and Horner on an empty list gives 0.
```

```stdin
2
-7 5 3
3
0
1
-2.5
```

```expected
p(0.0000) = -7.0000, p'(0.0000) = 5.0000
p(1.0000) = 1.0000, p'(1.0000) = 11.0000
p(-2.5000) = -0.7500, p'(-2.5000) = -10.0000
```

```stdin
3
0 0 0 1
2
2
-1
```

```expected hidden
p(2.0000) = 8.0000, p'(2.0000) = 12.0000
p(-1.0000) = -1.0000, p'(-1.0000) = 3.0000
```

```stdin
0
4.5
1
10
```

```expected hidden
p(10.0000) = 4.5000, p'(10.0000) = 0.0000
```
:::

:::exercise Chain rule by hand {medium}
Compute the derivative of `f(x) = log(1 + (x² - 3x)²)` with the chain rule, and check it with a central difference.

Work it out link by link: `u = x² - 3x`, `v = 1 + u²`, `f = log(v)`. Then
`df/dx = (1 / v) · (2u) · (2x - 3)`.

**Input:** `q`, then `q` values of `x`.
**Output:** for each `x`, `f F analytic A numeric N`, where `N = (f(x + h) - f(x - h)) / (2h)` with `h = 1e-5`. Print `F`
and `A` with `std::format("{:.6f}")` and `N` with `std::format("{:.4f}")` (the central difference is only accurate to
about `1e-9`). Print `0.000000` / `0.0000` instead of negative zeros.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>

int main() {
    int q;
    std::cin >> q;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>

std::string fix(std::string s) {
    if (s.find_first_not_of("-0.") == std::string::npos && s[0] == '-') s.erase(0, 1);
    return s;
}

double f(double x) {
    const double u = x * x - 3 * x;
    return std::log(1 + u * u);
}

double df(double x) {
    const double u = x * x - 3 * x;   // u = x^2 - 3x,   du/dx = 2x - 3
    const double v = 1 + u * u;       // v = 1 + u^2,    dv/du = 2u
    return (1 / v) * (2 * u) * (2 * x - 3);   // f = log v, df/dv = 1/v
}

int main() {
    int q;
    std::cin >> q;
    const double h = 1e-5;
    for (int i = 0; i < q; ++i) {
        double x;
        std::cin >> x;
        const double numeric = (f(x + h) - f(x - h)) / (2 * h);
        std::cout << "f " << fix(std::format("{:.6f}", f(x))) << " analytic " << fix(std::format("{:.6f}", df(x)))
                  << " numeric " << fix(std::format("{:.4f}", numeric)) << '\n';
    }
}
```

```hint
Write two functions, `f(x)` and `df(x)`, computing the intermediate values `u` and `v` the same way in both. The
derivative is the product of the three local derivatives `1/v`, `2u` and `2x - 3`.
```

```hint
A string made only of `-`, `0` and `.` characters is a negative zero: strip the leading `-`.
```

```stdin
3
1
2
0.5
```

```expected
f 1.609438 analytic 0.800000 numeric 0.8000
f 1.609438 analytic -0.800000 numeric -0.8000
f 0.940983 analytic 1.951220 numeric 1.9512
```

```stdin
2
0
3
```

```expected hidden
f 0.000000 analytic 0.000000 numeric 0.0000
f 0.000000 analytic 0.000000 numeric 0.0000
```

```stdin
2
-1.25
4.2
```

```expected hidden
f 3.374944 analytic -1.999733 numeric -1.9997
f 3.273425 analytic 2.061693 numeric 2.0617
```

```checks
must std::log :: Compute f with std::log.
```
:::

:::exercise Forward versus central differences {medium}
Measure how the errors of the forward and central difference shrink with `h`, for a polynomial whose derivative you can
compute exactly.

For the polynomial `p` (coefficients `c0 ... cn`) and a point `x`, compute the exact derivative `p'(x)`, then for each
`h = 10^-1, 10^-2, ..., 10^-k`: the forward difference `(p(x + h) - p(x)) / h` and the central difference
`(p(x + h) - p(x - h)) / (2h)`, and their errors (approximation minus exact). Evaluate `p` with Horner's method, and
compute each `h` as `std::pow(10.0, -i)`.

**Input:** `n`, the `n + 1` coefficients, then `x` and `k` (`1 <= k <= 4`).
**Output:** `exact E`, then one line per `h`: `h=1e-I forward F central C` (the two errors), all numbers with
`std::format("{:.8f}")` and `0.00000000` instead of `-0.00000000`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

std::string fixed8(double x) {
    std::string s = std::format("{:.8f}", x);
    return s == "-0.00000000" ? "0.00000000" : s;
}

double horner(const std::vector<double>& c, double x) {
    double r = 0;
    for (std::size_t k = c.size(); k-- > 0;) r = r * x + c[k];
    return r;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<double> c(n + 1);
    for (double& v : c) std::cin >> v;
    double x;
    int k;
    std::cin >> x >> k;
    std::vector<double> dc;
    for (int j = 1; j <= n; ++j) dc.push_back(j * c[j]);
    const double exact = horner(dc, x);
    std::cout << "exact " << fixed8(exact) << '\n';
    for (int i = 1; i <= k; ++i) {
        const double h = std::pow(10.0, -i);
        const double fwd = (horner(c, x + h) - horner(c, x)) / h;
        const double ctr = (horner(c, x + h) - horner(c, x - h)) / (2 * h);
        std::cout << "h=1e-" << i << " forward " << fixed8(fwd - exact) << " central " << fixed8(ctr - exact) << '\n';
    }
}
```

```hint
For `p(x) = x³` the errors are exactly `3xh + h²` (forward) and `h²` (central): a good way to test your program before
trying other polynomials.
```

```stdin
3
0 0 0 1
2 4
```

```expected
exact 12.00000000
h=1e-1 forward 0.61000000 central 0.01000000
h=1e-2 forward 0.06010000 central 0.00010000
h=1e-3 forward 0.00600100 central 0.00000100
h=1e-4 forward 0.00060001 central 0.00000001
```

```stdin
2
1 -2 0.5
3 3
```

```expected hidden
exact 1.00000000
h=1e-1 forward 0.05000000 central 0.00000000
h=1e-2 forward 0.00500000 central 0.00000000
h=1e-3 forward 0.00050000 central 0.00000000
```

```stdin
4
1 0 -1 0 0.25
-1 3
```

```expected hidden
exact 1.00000000
h=1e-1 forward 0.04025000 central -0.01000000
h=1e-2 forward 0.00490025 central -0.00010000
h=1e-3 forward 0.00049900 central -0.00000100
```
:::
