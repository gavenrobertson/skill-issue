---
title: Gradients and Gradient Checking
summary: Functions of many variables - partial derivatives, the gradient as the direction of steepest ascent, the multivariable chain rule (sum over paths), deriving the gradients of MSE and cross-entropy, and checking any gradient against central differences with a relative error.
---

## Functions of many variables

A loss depends on **all** of a model's parameters at once: `L(w1, w2, ..., wd, b)`. To improve it we need to know how it
responds to each parameter. The tool is the **partial derivative**: differentiate with respect to one variable while
treating all the others as constants.

For `f(x, y) = x² y + 3y`:

```
∂f/∂x = 2xy          (y is a constant: x² y differentiates like 5 x²)
∂f/∂y = x² + 3       (x is a constant: x² y differentiates like 7 y)
```

The curly `∂` just signals "partial". Geometrically, `∂f/∂x` is the slope of the surface `z = f(x, y)` if you walk in the
`x` direction only, keeping `y` fixed.

## The gradient

Collect all the partial derivatives into a vector: the **gradient**

```
∇f = (∂f/∂x1, ∂f/∂x2, ..., ∂f/∂xd)
```

At the point `(1, 2)`, the function above has `∇f = (2·1·2, 1 + 3) = (4, 4)`. The gradient is the central object of all of
optimization because of two facts:

1. **It points in the direction of steepest ascent.** Of all directions you could step in, moving along `∇f` increases `f`
   fastest, and moving along `-∇f` decreases it fastest. That is gradient descent's whole idea.
2. **Its length is the steepness.** For a small step `δ` (a vector), `f(x + δ) ≈ f(x) + ∇f · δ`: the change is the dot product
   of the gradient with the step. A gradient of length 0 means the function is flat in every direction: a minimum, a maximum
   or a saddle point.

The first fact follows from the second: for a step of fixed length, the dot product `∇f · δ` is largest when `δ` points the
same way as `∇f` (module 1's dot product lesson: it measures alignment).

## The multivariable chain rule

In a model, a parameter influences the loss through **intermediate** values, often through several of them at once. If `z`
depends on `u` and `v`, which both depend on `x`, then a change in `x` reaches `z` along two **paths**, and the effects add:

```
dz/dx = ∂z/∂u · du/dx + ∂z/∂v · dv/dx
```

**Multiply along each path, add over the paths.** This one sentence is the entire mathematical content of
backpropagation and of the autodiff engine later in this module.

Example: `z = u · v` with `u = x + 1` and `v = x²`. Then `∂z/∂u = v`, `∂z/∂v = u`, `du/dx = 1`, `dv/dx = 2x`, so

```
dz/dx = v · 1 + u · 2x = x² + 2x(x + 1) = 3x² + 2x
```

which matches differentiating `z = (x + 1) x² = x³ + x²` directly.

## Deriving the gradient of the MSE

Module 2 used these formulas for linear regression; now we can derive them. The model is `ŷi = w · xi + b` and the loss is
`L = (1/n) Σ (ŷi - yi)²`. For one example, with error `ei = ŷi - yi`, the chain `wj → ŷi → ei → ei²` gives

```
∂(ei²)/∂wj = 2 ei · ∂ei/∂wj = 2 ei · xij          (ŷi = w1 xi1 + ... + wd xid + b, so ∂ŷi/∂wj = xij)
∂(ei²)/∂b  = 2 ei · 1
```

The loss is an average, and the derivative of a sum is the sum of the derivatives:

```
∂L/∂wj = (2/n) Σi ei xij,     ∂L/∂b = (2/n) Σi ei
```

The same reasoning gives logistic regression's `(1/n) Σi (pi - yi) xij` (the previous lesson derived the per-example part).

## Gradient checking

Analytic gradients are easy to get wrong: a forgotten factor of 2, a sign, an index mix-up. The bug rarely crashes anything;
the model just trains badly, and you can lose days. The standard defence is to **check** the gradient against finite
differences at a few random points. For each coordinate `j`, perturb only that coordinate:

```
numeric_j = ( f(x + h e_j) - f(x - h e_j) ) / (2h)       (e_j = the j-th unit vector, h ≈ 1e-5)
```

Then compare with the analytic value using a **relative error**, because gradients can be huge or tiny and an absolute
tolerance can't suit both:

```
rel_j = |analytic_j - numeric_j| / max(|analytic_j|, |numeric_j|, 1)
```

The `1` in the denominator turns this into an **absolute** error for components smaller than 1. A pure relative error
measures only rounding noise there: at a minimum the analytic gradient is exactly `0`, the numeric one is something like
`1e-11`, and their relative error is 100%. (If all your gradients are tiny, say `1e-4`, scale the floor down accordingly.)
Rules of thumb, for double precision and a smooth function:

| relative error | verdict |
| --- | --- |
| below `1e-7` | correct |
| `1e-7` to `1e-4` | suspicious; fine near kinks (like ReLU at 0), otherwise look closer |
| above `1e-4` | almost certainly a bug |

```cpp run
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

using Vec = std::vector<double>;

// f(x, y, z) = x^2 y + sin(y z) + e^x
double f(const Vec& v) { return v[0] * v[0] * v[1] + std::sin(v[1] * v[2]) + std::exp(v[0]); }

Vec grad_correct(const Vec& v) {
    return {2 * v[0] * v[1] + std::exp(v[0]), v[0] * v[0] + v[2] * std::cos(v[1] * v[2]), v[1] * std::cos(v[1] * v[2])};
}
Vec grad_buggy(const Vec& v) {   // forgot the inner derivative (chain rule) in the second component
    return {2 * v[0] * v[1] + std::exp(v[0]), v[0] * v[0] + std::cos(v[1] * v[2]), v[1] * std::cos(v[1] * v[2])};
}

void check(const char* name, const Vec& analytic, Vec x) {
    const double h = 1e-5;
    std::cout << name << ':';
    for (std::size_t j = 0; j < x.size(); ++j) {
        const double old = x[j];
        x[j] = old + h;
        const double fp = f(x);
        x[j] = old - h;
        const double fm = f(x);
        x[j] = old;
        const double numeric = (fp - fm) / (2 * h);
        const double rel = std::abs(analytic[j] - numeric) / std::max({std::abs(analytic[j]), std::abs(numeric), 1.0});
        std::cout << (rel < 1e-7 ? " ok" : " BUG");
    }
    std::cout << '\n';
}

int main() {
    const Vec x{0.5, -1.2, 2.0};
    check("correct", grad_correct(x), x);
    check("buggy  ", grad_buggy(x), x);
}
```

```output
correct: ok ok ok
buggy  : ok BUG ok
```

The check pinpoints the wrong component. Note that it prints verdicts, not the relative errors themselves: those are around
`1e-10` and their exact digits depend on rounding details, while the verdict doesn't.

> **Tip:** Check gradients in double precision, at a few random (not special) points, on a small version of the problem.
> Points like `x = 0` hide bugs: a missing factor `x` is invisible there.

:::quiz
`f(x, y) = x y²`. What is `∇f` at `(3, 2)`?

- [ ] `(4, 6)`
- [x] `(4, 12)`
- [ ] `(12, 4)`
- [ ] `(2, 12)`

`∂f/∂x = y² = 4` and `∂f/∂y = 2xy = 12`.
:::

:::quiz
`z = u + u·v` where `u = 2x` and `v = x`. What is `dz/dx`, using "multiply along paths, add over paths"?

- [ ] `2 + x`
- [ ] `2 + 2x`
- [x] `2 + 4x`
- [ ] `6x`

`∂z/∂u = 1 + v`, `∂z/∂v = u`, `du/dx = 2` and `dv/dx = 1`. The path through `u` contributes `(1 + v) · 2 = 2 + 2x`, the
path through `v` contributes `u · 1 = 2x`, and the sum is `2 + 4x`. Directly: `z = 2x + 2x²`, so `dz/dx = 2 + 4x`.
:::

:::exercise Gradient of a two-variable function {easy}
For `f(x, y) = x² y + 3y - x y³`, compute the value and the gradient at several points.

By hand: `∂f/∂x = 2xy - y³` and `∂f/∂y = x² + 3 - 3xy²`.

**Input:** `q`, then `q` lines `x y`.
**Output:** one line per point: `f F grad DX DY`, all with `std::format("{:.4f}")` and `0.0000` instead of `-0.0000`.

```cpp starter
#include <format>
#include <iostream>
#include <string>

int main() {
    int q;
    std::cin >> q;
}
```

```cpp solution
#include <format>
#include <iostream>
#include <string>

std::string fixed4(double x) {
    std::string s = std::format("{:.4f}", x);
    return s == "-0.0000" ? "0.0000" : s;
}

int main() {
    int q;
    std::cin >> q;
    for (int i = 0; i < q; ++i) {
        double x, y;
        std::cin >> x >> y;
        const double f = x * x * y + 3 * y - x * y * y * y;
        const double dx = 2 * x * y - y * y * y;
        const double dy = x * x + 3 - 3 * x * y * y;
        std::cout << "f " << fixed4(f) << " grad " << fixed4(dx) << ' ' << fixed4(dy) << '\n';
    }
}
```

```hint
Differentiate term by term. For `∂f/∂x`, `3y` is a constant (derivative 0) and `x y³` is `y³` times `x`.
```

```stdin
3
1 2
0 0
-1 0.5
```

```expected
f 0.0000 grad -4.0000 -8.0000
f 0.0000 grad 0.0000 3.0000
f 2.1250 grad -1.1250 4.7500
```

```stdin
2
2.5 -1
3 1
```

```expected hidden
f -6.7500 grad -4.0000 1.7500
f 9.0000 grad 5.0000 3.0000
```
:::

:::exercise Numerical gradient {medium}
Write a function that computes the gradient of **any** function `f: R^d → R` by central differences, and use it on the
`d`-dimensional **Rosenbrock function**, a classic optimization test with a long curved valley:

```
f(x) = Σ for i = 0 .. d-2 of [ 100 (x[i+1] - x[i]²)² + (1 - x[i])² ]
```

Also compute the analytic gradient: for each `i < d - 1`, the term `i` contributes `-400 x[i] (x[i+1] - x[i]²) - 2 (1 - x[i])`
to component `i` and `200 (x[i+1] - x[i]²)` to component `i + 1`.

Use `h = 1e-5` and perturb one coordinate at a time. Write the numeric gradient as a template (or `std::function`)
taking the function as a parameter.

**Input:** `d` (`d >= 2`), then the `d` coordinates of `x`.
**Output:** `f F`, `analytic A1 A2 ...`, `numeric N1 N2 ...`, and `check ok` if every component's relative error
`|a - n| / max(|a|, |n|, 1)` is below `1e-6`, otherwise `check FAILED`. Print `F` and the analytic gradient with
`std::format("{:.4f}")`, the numeric gradient with `std::format("{:.3f}")`, using `0.0000`/`0.000` for negative zeros.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t d;
    std::cin >> d;
    std::vector<double> x(d);
    for (double& v : x) std::cin >> v;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

using Vec = std::vector<double>;

std::string fix(std::string s) {
    if (s.find_first_not_of("-0.") == std::string::npos && s[0] == '-') s.erase(0, 1);
    return s;
}

template <typename F>
Vec numeric_gradient(F f, Vec x, double h = 1e-5) {
    Vec g(x.size());
    for (std::size_t j = 0; j < x.size(); ++j) {
        const double old = x[j];
        x[j] = old + h;
        const double fp = f(x);
        x[j] = old - h;
        const double fm = f(x);
        x[j] = old;
        g[j] = (fp - fm) / (2 * h);
    }
    return g;
}

double rosenbrock(const Vec& x) {
    double s = 0;
    for (std::size_t i = 0; i + 1 < x.size(); ++i) {
        const double a = x[i + 1] - x[i] * x[i], b = 1 - x[i];
        s += 100 * a * a + b * b;
    }
    return s;
}

Vec rosenbrock_grad(const Vec& x) {
    Vec g(x.size(), 0.0);
    for (std::size_t i = 0; i + 1 < x.size(); ++i) {
        const double a = x[i + 1] - x[i] * x[i];
        g[i] += -400 * x[i] * a - 2 * (1 - x[i]);
        g[i + 1] += 200 * a;
    }
    return g;
}

int main() {
    std::size_t d;
    std::cin >> d;
    Vec x(d);
    for (double& v : x) std::cin >> v;
    const Vec a = rosenbrock_grad(x), n = numeric_gradient(rosenbrock, x);
    bool ok = true;
    for (std::size_t j = 0; j < d; ++j)
        ok = ok && std::abs(a[j] - n[j]) / std::max({std::abs(a[j]), std::abs(n[j]), 1.0}) < 1e-6;

    std::cout << "f " << fix(std::format("{:.4f}", rosenbrock(x))) << "\nanalytic";
    for (double v : a) std::cout << ' ' << fix(std::format("{:.4f}", v));
    std::cout << "\nnumeric";
    for (double v : n) std::cout << ' ' << fix(std::format("{:.3f}", v));
    std::cout << "\ncheck " << (ok ? "ok" : "FAILED") << '\n';
}
```

```hint
Take the point **by value** in the numeric gradient, change one coordinate, evaluate, and restore it before moving to the next
coordinate. Forgetting to restore it perturbs every later component too.
```

```hint
At the minimum `(1, 1, ..., 1)` the gradient is exactly zero, and both versions should print `0.0000` (the numeric one may
come out as a tiny negative number, hence the negative-zero rule). The `1` in the denominator keeps the check from failing
on that rounding noise.
```

```stdin
2
-1.2 1
```

```expected
f 24.2000
analytic -215.6000 -88.0000
numeric -215.600 -88.000
check ok
```

```stdin
3
1 1 1
```

```expected
f 0.0000
analytic 0.0000 0.0000 0.0000
numeric 0.000 0.000 0.000
check ok
```

```stdin
4
0.5 -0.3 1.5 2
```

```expected hidden
f 237.5000
analytic 109.0000 56.6000 433.0000 -50.0000
numeric 109.000 56.600 433.000 -50.000
check ok
```

```checks
must template\s*<|std::function :: Make the numeric gradient work for any function: a template or std::function parameter.
```
:::

:::exercise Gradient check for logistic regression {medium}
Check the analytic gradient of the logistic regression loss against central differences.

The loss of parameters `θ = (w1, ..., wd, b)` on a dataset is the mean binary cross-entropy
`L = -(1/n) Σ [yi log pi + (1 - yi) log(1 - pi)]`, `pi = σ(w · xi + b)`. Its analytic gradient is
`∂L/∂wj = (1/n) Σ (pi - yi) xij` and `∂L/∂b = (1/n) Σ (pi - yi)`.

Compute both the analytic gradient and the central-difference gradient (`h = 1e-5`, one parameter at a time) at the given
parameters.

**Input:** `n d`, then `n` lines of `d` features and a label `0`/`1`, then the `d + 1` parameters `w1 ... wd b`.
**Output:** `loss L`, then one line per parameter in the order `w1 ... wd b`: `NAME analytic A numeric N rel ok` where `NAME`
is `w1`, ..., `wd` or `b`, and the last word is `ok` if `|A - N| / max(|A|, |N|, 1) < 1e-6` and `BAD` otherwise. Print `L`
and `A` with `std::format("{:.6f}")` and `N` with `std::format("{:.5f}")`, negative zeros without the sign.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n, d;
    std::cin >> n >> d;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

using Vec = std::vector<double>;

std::string fix(std::string s) {
    if (s.find_first_not_of("-0.") == std::string::npos && s[0] == '-') s.erase(0, 1);
    return s;
}

double sigmoid(double z) {
    if (z >= 0) return 1.0 / (1.0 + std::exp(-z));
    const double e = std::exp(z);
    return e / (1.0 + e);
}

int main() {
    int n, d;
    std::cin >> n >> d;
    std::vector<Vec> X(n, Vec(d));
    std::vector<int> y(n);
    for (int i = 0; i < n; ++i) {
        for (double& v : X[i]) std::cin >> v;
        std::cin >> y[i];
    }
    Vec theta(d + 1);
    for (double& v : theta) std::cin >> v;

    auto loss = [&](const Vec& t) {
        double L = 0;
        for (int i = 0; i < n; ++i) {
            double z = t[d];
            for (int j = 0; j < d; ++j) z += t[j] * X[i][j];
            const double p = sigmoid(z);
            L -= (y[i] ? std::log(p) : std::log(1 - p)) / n;
        }
        return L;
    };

    Vec analytic(d + 1, 0.0);
    for (int i = 0; i < n; ++i) {
        double z = theta[d];
        for (int j = 0; j < d; ++j) z += theta[j] * X[i][j];
        const double err = sigmoid(z) - y[i];
        for (int j = 0; j < d; ++j) analytic[j] += err * X[i][j] / n;
        analytic[d] += err / n;
    }

    std::cout << "loss " << fix(std::format("{:.6f}", loss(theta))) << '\n';
    const double h = 1e-5;
    for (int j = 0; j <= d; ++j) {
        Vec t = theta;
        t[j] = theta[j] + h;
        const double fp = loss(t);
        t[j] = theta[j] - h;
        const double fm = loss(t);
        const double numeric = (fp - fm) / (2 * h);
        const double rel = std::abs(analytic[j] - numeric) / std::max({std::abs(analytic[j]), std::abs(numeric), 1.0});
        const std::string name = j < d ? "w" + std::to_string(j + 1) : "b";
        std::cout << name << " analytic " << fix(std::format("{:.6f}", analytic[j])) << " numeric "
                  << fix(std::format("{:.5f}", numeric)) << " rel " << (rel < 1e-6 ? "ok" : "BAD") << '\n';
    }
}
```

```hint
Write the loss as a lambda taking the parameter vector, so the numeric gradient can call it with perturbed copies.
```

```stdin
4 2
1 2 1
-1 0.5 0
2 -1 1
0 1 0
0.3 -0.2 0.1
```

```expected
loss 0.558263
w1 analytic -0.375915 numeric -0.37591 rel ok
w2 analytic -0.005787 numeric -0.00579 rel ok
b analytic 0.027882 numeric 0.02788 rel ok
```

```stdin
3 1
0.5 1
-1.5 0
2 1
1.5 -0.5
```

```expected hidden
loss 0.238932
w1 analytic -0.153586 numeric -0.15359 rel ok
b analytic -0.151198 numeric -0.15120 rel ok
```

```stdin
2 1
1 1
-1 0
0 0
```

```expected hidden
loss 0.693147
w1 analytic -0.500000 numeric -0.50000 rel ok
b analytic 0.000000 numeric 0.00000 rel ok
```
:::
