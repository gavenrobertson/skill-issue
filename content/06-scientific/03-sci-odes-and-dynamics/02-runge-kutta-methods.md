---
title: Heun, Midpoint and Runge-Kutta 4
summary: Better slopes for each step - Heun's method and the midpoint method (second order), the classic fourth-order Runge-Kutta method, Butcher tableaus, comparing accuracy per function evaluation, and generic steppers written as templates.
---

## Use a better slope

Euler uses the slope at the **start** of the step for the whole step. If the slope changes during the step,
that's wrong to first order. Second-order methods sample the slope twice:

**Heun's method** (the explicit trapezoid rule) takes a trial Euler step, measures the slope at its end,
and averages the two slopes:

```
k1 = f(t, y)
k2 = f(t + h, y + h k1)
y_next = y + h (k1 + k2) / 2
```

**The midpoint method** uses a half Euler step to estimate the slope in the middle of the interval:

```
k1 = f(t, y)
k2 = f(t + h/2, y + h/2 k1)
y_next = y + h k2
```

Both have local error `O(h^3)` and global error `O(h^2)`: halving `h` divides the error by 4.

## The classic Runge-Kutta method (RK4)

Four slope samples, combined with Simpson-like weights `1/6, 2/6, 2/6, 1/6`, give a **fourth-order**
method:

```
k1 = f(t,       y)
k2 = f(t + h/2, y + h/2 k1)
k3 = f(t + h/2, y + h/2 k2)
k4 = f(t + h,   y + h   k3)
y_next = y + h/6 (k1 + 2 k2 + 2 k3 + k4)
```

Halving `h` divides RK4's error by 16. It is the workhorse of scientific computing: simple, accurate and
robust for non-stiff problems. For `y' = f(t)` (no `y` dependence) it reduces exactly to Simpson's rule.

## Butcher tableaus

All these explicit Runge-Kutta methods have the same structure: stage `i` evaluates `f` at
`t + c_i h` and `y + h sum_j a_ij k_j`, and the result is `y + h sum_i b_i k_i`. The coefficients are written in
a **Butcher tableau** (`c` on the left, `a` in the middle, `b` at the bottom):

```
Euler       Heun          Midpoint        RK4
0 |         0 |           0   |           0   |
--+--       1 | 1         1/2 | 1/2       1/2 | 1/2
  | 1       --+---------  ----+--------   1/2 | 0    1/2
              | 1/2 1/2       | 0   1     1   | 0    0    1
                                          ----+-------------------
                                              | 1/6  1/3  1/3  1/6
```

Libraries implement one generic RK stepper and plug in tableaus, including higher-order and **embedded**
pairs (like Dormand-Prince 5(4), MATLAB's `ode45`) that also estimate their own error for step-size control.

## Accuracy per unit of work

The cost of an ODE solver is the number of evaluations of `f`. Here are the four methods on `y' = -y^2`,
`y(0) = 1`, whose exact solution `y = 1 / (1 + t)` we can check against at `t = 1`:

```cpp run
#include <cmath>
#include <format>
#include <iostream>

double f(double /*t*/, double y) { return -y * y; }

double euler(double t, double y, double h) { return y + h * f(t, y); }
double heun(double t, double y, double h) {
    const double k1 = f(t, y), k2 = f(t + h, y + h * k1);
    return y + h * (k1 + k2) / 2;
}
double midpoint(double t, double y, double h) {
    const double k1 = f(t, y);
    return y + h * f(t + h / 2, y + h / 2 * k1);
}
double rk4(double t, double y, double h) {
    const double k1 = f(t, y);
    const double k2 = f(t + h / 2, y + h / 2 * k1);
    const double k3 = f(t + h / 2, y + h / 2 * k2);
    const double k4 = f(t + h, y + h * k3);
    return y + h / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
}

template <typename Step>
double solve(Step step, int n) {
    const double h = 1.0 / n;
    double y = 1.0;
    for (int i = 0; i < n; ++i) y = step(i * h, y, h);
    return y;
}

int main() {
    std::cout << "   n   euler     heun      midpoint  rk4\n";
    for (int n : {10, 20, 40, 80}) {
        auto err = [&](auto step) { return std::abs(solve(step, n) - 0.5); };
        std::cout << std::format("{:4}   {:.2e}  {:.2e}  {:.2e}  {:.2e}\n", n, err(euler), err(heun), err(midpoint), err(rk4));
    }
}
```

```output
   n   euler     heun      midpoint  rk4
  10   1.83e-02  6.71e-04  1.07e-03  2.98e-07
  20   8.90e-03  1.62e-04  2.50e-04  1.89e-08
  40   4.39e-03  3.98e-05  6.05e-05  1.19e-09
  80   2.18e-03  9.86e-06  1.49e-05  7.42e-11
```

RK4 with 10 steps (40 evaluations) is as accurate as Heun would be with about 500 steps (1000 evaluations),
and 15,000 times more accurate than Euler with the same 40 evaluations. For smooth problems higher order wins,
by a lot.

> **Note:** Higher order is not always better. Order is about the limit `h -> 0`; with large steps, on
> non-smooth right-hand sides (switches, collisions, `abs`), or on stiff problems, the advantage shrinks or
> disappears. And for long-time simulations of conservative systems, *structure* (lesson 5) can matter more
> than order.

## Generic steppers

The stepper above is written for one `f`. A reusable version takes the right-hand side as a template
parameter, and works for any state type that supports `+` and scalar `*` (a `double` now, a vector of
state variables in lesson 4):

```cpp
template <typename F, typename State>
State rk4_step(F f, double t, const State& y, double h) {
    const State k1 = f(t, y);
    const State k2 = f(t + h / 2, y + (h / 2) * k1);
    const State k3 = f(t + h / 2, y + (h / 2) * k2);
    const State k4 = f(t + h, y + h * k3);
    return y + (h / 6) * (k1 + 2.0 * k2 + 2.0 * k3 + k4);
}
```

:::quiz
How many evaluations of `f` does one RK4 step need, and what happens to its global error when `h` is halved?

- [ ] 2 evaluations; error divided by 4
- [ ] 4 evaluations; error divided by 4
- [x] 4 evaluations; error divided by 16
- [ ] 6 evaluations; error divided by 32

RK4 has four stages (`k1` to `k4`), one evaluation each, and is fourth order: `(1/2)^4 = 1/16`.
:::

:::quiz
For an ODE `y' = g(t)` whose right-hand side doesn't depend on `y`, one RK4 step from `t` to `t + h` is the same as:

- [ ] the trapezoid rule for the integral of `g`
- [x] Simpson's rule for the integral of `g`
- [ ] the midpoint rule for the integral of `g`
- [ ] Gauss-Legendre with 2 points

Then `k2 = k3 = g(t + h/2)`, and `h/6 (k1 + 4 g(t + h/2) + k4)` is Simpson's rule on `[t, t + h]`.
:::

:::exercise One step of each method {easy}
For the ODE `y' = t - y`, compute one step from `(t, y)` with step `h` using Euler, Heun, the midpoint method and
RK4.

**Input:** `t y h`.
**Output:** four lines `euler V`, `heun V`, `midpoint V`, `rk4 V`, each value formatted `{:.8f}`.

```cpp starter
#include <format>
#include <iostream>

double f(double t, double y) { return t - y; }

int main() {
    double t, y, h;
    std::cin >> t >> y >> h;
}
```

```cpp solution
#include <format>
#include <iostream>

double f(double t, double y) { return t - y; }

int main() {
    double t, y, h;
    std::cin >> t >> y >> h;
    const double euler = y + h * f(t, y);

    const double k1 = f(t, y);
    const double heun = y + h * (k1 + f(t + h, y + h * k1)) / 2;
    const double midpoint = y + h * f(t + h / 2, y + h / 2 * k1);

    const double k2 = f(t + h / 2, y + h / 2 * k1);
    const double k3 = f(t + h / 2, y + h / 2 * k2);
    const double k4 = f(t + h, y + h * k3);
    const double rk4 = y + h / 6 * (k1 + 2 * k2 + 2 * k3 + k4);

    std::cout << std::format("euler {:.8f}\nheun {:.8f}\nmidpoint {:.8f}\nrk4 {:.8f}\n", euler, heun, midpoint, rk4);
}
```

```hint
All four methods share `k1 = f(t, y)`. The midpoint method's slope is the same as RK4's `k2`.
```

```stdin
0 1 0.1
```

```expected
euler 0.90000000
heun 0.91000000
midpoint 0.91000000
rk4 0.90967500
```

```stdin
0.5 2 0.2
```

```expected
euler 1.70000000
heun 1.75000000
midpoint 1.75000000
rk4 1.74683333
```

```stdin
2 3 0
```

```expected hidden
euler 3.00000000
heun 3.00000000
midpoint 3.00000000
rk4 3.00000000
```

```stdin
-1 2.5 1
```

```expected hidden
euler -1.00000000
heun 1.25000000
midpoint 1.25000000
rk4 0.68750000
```

```checks
must k4 :: Compute the four RK4 stages.
```
:::

:::exercise Convergence order of a method {medium}
Measure the convergence order of a method on `y' = -y^2`, `y(0) = 1`, at `t = 1` (exact value `0.5`).

**Input:** a method name (`euler`, `heun`, `midpoint` or `rk4`), then `n0 k`.
**Output:** like the Euler order exercise: for `n = n0 * 2^j`, `j = 0 .. k`, print `n`, the absolute error with
`{:.3e}`, and from the second line on the ratio of the previous error to this one with `{:.2f}`, separated by
spaces.

Write one generic `solve` function (a template taking the stepper) instead of four loops.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>

double f(double /*t*/, double y) { return -y * y; }

int main() {
    std::string method;
    int n0, k;
    std::cin >> method >> n0 >> k;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>

double f(double /*t*/, double y) { return -y * y; }

double euler(double t, double y, double h) { return y + h * f(t, y); }
double heun(double t, double y, double h) {
    const double k1 = f(t, y), k2 = f(t + h, y + h * k1);
    return y + h * (k1 + k2) / 2;
}
double midpoint(double t, double y, double h) { return y + h * f(t + h / 2, y + h / 2 * f(t, y)); }
double rk4(double t, double y, double h) {
    const double k1 = f(t, y);
    const double k2 = f(t + h / 2, y + h / 2 * k1);
    const double k3 = f(t + h / 2, y + h / 2 * k2);
    const double k4 = f(t + h, y + h * k3);
    return y + h / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
}

template <typename Step>
double solve(Step step, int n) {
    const double h = 1.0 / n;
    double y = 1.0;
    for (int i = 0; i < n; ++i) y = step(i * h, y, h);
    return y;
}

int main() {
    std::string method;
    int n0, k;
    std::cin >> method >> n0 >> k;
    double (*step)(double, double, double) = method == "euler"  ? euler
                                             : method == "heun" ? heun
                                             : method == "midpoint" ? midpoint
                                                                    : rk4;
    double previous = 0;
    for (int j = 0, n = n0; j <= k; ++j, n *= 2) {
        const double err = std::abs(solve(step, n) - 0.5);
        std::cout << n << ' ' << std::format("{:.3e}", err);
        if (j > 0) std::cout << ' ' << std::format("{:.2f}", previous / err);
        std::cout << '\n';
        previous = err;
    }
}
```

```hint
A function pointer `double (*step)(double, double, double)` can select the method at run time, and the
template `solve` accepts it like any other callable.
```

```stdin
heun 10 3
```

```expected
10 6.712e-04
20 1.621e-04 4.14
40 3.979e-05 4.07
80 9.857e-06 4.04
```

```stdin
rk4 4 3
```

```expected
4 1.002e-05
8 7.172e-07 13.97
16 4.601e-08 15.59
32 2.892e-09 15.91
```

```stdin
midpoint 5 2
```

```expected hidden
5 4.868e-03
10 1.066e-03 4.57
20 2.497e-04 4.27
```

```stdin
euler 100 1
```

```expected hidden
100 1.742e-03
200 8.687e-04 2.01
```

```checks
must template :: Write one generic solve function template.
```
:::

:::exercise A generic RK4 integrator {medium}
Write `template <typename F> double rk4(F f, double t0, double y0, double t1, int n)` that integrates
`y' = f(t, y)` from `t0` to `t1` with `n` RK4 steps of size `h = (t1 - t0) / n` (computing each step's time as
`t0 + i * h`), and use it for three models:

| Name | ODE | Parameters read after the name |
| --- | --- | --- |
| `logistic` | `y' = r y (1 - y / K)` | `r K` |
| `cooling` | `y' = -k (y - E)` | `k E` |
| `forced` | `y' = -y + t^2` | none |

**Input:** lines `name params... y0 t1 n` (always starting at `t0 = 0`) until the input ends.
**Output:** `y(t1)` per line, formatted `{:.6f}`.

```cpp starter
#include <format>
#include <iostream>
#include <string>

int main() {
    std::string name;
    while (std::cin >> name) {
    }
}
```

```cpp solution
#include <format>
#include <iostream>
#include <string>

template <typename F>
double rk4(F f, double t0, double y0, double t1, int n) {
    const double h = (t1 - t0) / n;
    double y = y0;
    for (int i = 0; i < n; ++i) {
        const double t = t0 + i * h;
        const double k1 = f(t, y);
        const double k2 = f(t + h / 2, y + h / 2 * k1);
        const double k3 = f(t + h / 2, y + h / 2 * k2);
        const double k4 = f(t + h, y + h * k3);
        y += h / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
    }
    return y;
}

int main() {
    std::string name;
    while (std::cin >> name) {
        double result = 0;
        if (name == "logistic") {
            double r, K, y0, t1;
            int n;
            std::cin >> r >> K >> y0 >> t1 >> n;
            result = rk4([=](double, double y) { return r * y * (1 - y / K); }, 0.0, y0, t1, n);
        } else if (name == "cooling") {
            double k, E, y0, t1;
            int n;
            std::cin >> k >> E >> y0 >> t1 >> n;
            result = rk4([=](double, double y) { return -k * (y - E); }, 0.0, y0, t1, n);
        } else {
            double y0, t1;
            int n;
            std::cin >> y0 >> t1 >> n;
            result = rk4([](double t, double y) { return -y + t * t; }, 0.0, y0, t1, n);
        }
        std::cout << std::format("{:.6f}\n", result);
    }
}
```

```hint
Capture the parameters by value in each lambda (`[=]` or `[r, K]`). The integrator doesn't need to know
anything about them.
```

```stdin
logistic 1 100 10 5 50
cooling 0.1 20 90 10 20
forced 1 2 40
```

```expected
94.282555
45.751562
1.864665
```

```stdin
logistic 0.5 1 0.001 30 300
cooling 2 -10 0 3 1
forced 0 0 10
```

```expected hidden
0.999694
300.000000
0.000000
```

```checks
must template\s*<\s*typename\s+F :: Make the integrator a template over the right-hand side.
```
:::
