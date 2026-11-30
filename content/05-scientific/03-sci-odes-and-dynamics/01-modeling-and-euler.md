---
title: Modeling with ODEs and Euler's Method
summary: What an ordinary differential equation and an initial value problem are, building models of decay, cooling and population growth, Euler's method as following the tangent, local versus global error, and writing a reusable time-stepping loop.
---

## Models that change over time

Many laws of nature don't tell you a quantity's value; they tell you how fast it **changes**:

| Model | Equation | Meaning |
| --- | --- | --- |
| radioactive decay | `N' = -k N` | the decay rate is proportional to the amount left |
| Newton's law of cooling | `T' = -k (T - T_env)` | heat flows proportionally to the temperature difference |
| logistic growth | `P' = r P (1 - P / K)` | growth at rate `r`, slowing as `P` approaches the capacity `K` |
| falling with drag | `v' = g - c v^2` | gravity minus air resistance |

Each is an **ordinary differential equation** (ODE) `y' = f(t, y)`: the derivative of the unknown function
`y(t)` is given as a function of time and of `y` itself. Together with a starting value `y(t0) = y0` it forms
an **initial value problem**, which (for well-behaved `f`) has exactly one solution. A few have closed-form
solutions (`N(t) = N0 e^{-kt}`); most interesting ones (a pendulum with large swings, three gravitating bodies,
any model with more than a handful of interacting parts) don't, and are solved numerically by
**time stepping**: starting from `y0`, compute approximations `y_1, y_2, ...` at times `t_1 = t0 + h`,
`t_2 = t0 + 2h`, and so on.

## Euler's method

The simplest idea: at the current point, the ODE tells you the slope `f(t_n, y_n)`. Follow that tangent line
for one step `h`:

```
y_{n+1} = y_n + h f(t_n, y_n),     t_{n+1} = t_n + h
```

```cpp run
#include <cmath>
#include <format>
#include <iostream>

int main() {
    // y' = -2y, y(0) = 1; exact solution y = exp(-2t)
    auto f = [](double /*t*/, double y) { return -2 * y; };
    const double h = 0.1;
    double y = 1.0;
    for (int n = 0; n <= 10; ++n) {
        const double t = n * h;
        if (n % 2 == 0)
            std::cout << std::format("t = {:.1f}   euler {:.6f}   exact {:.6f}\n", t, y, std::exp(-2 * t));
        y += h * f(t, y);
    }
}
```

```output
t = 0.0   euler 1.000000   exact 1.000000
t = 0.2   euler 0.640000   exact 0.670320
t = 0.4   euler 0.409600   exact 0.449329
t = 0.6   euler 0.262144   exact 0.301194
t = 0.8   euler 0.167772   exact 0.201897
t = 1.0   euler 0.107374   exact 0.135335
```

Euler underestimates here: the solution curves upward (it's convex), and the tangent line always lies below
it. Each step makes a small **local error**, and the errors accumulate.

> **Tip:** Compute the time as `t = t0 + n * h`, not by accumulating `t += h`. Repeatedly adding `0.1` drifts
> (after 10 additions you have `0.9999999999999999`), and a loop like `while (t < 1.0)` then runs one step
> too many.

## Local and global error

From Taylor's theorem, `y(t + h) = y(t) + h y'(t) + h^2/2 y''(t) + ...`, so one Euler step is off by about
`h^2/2 y''`: the **local truncation error** is `O(h^2)`. To reach a fixed time `T` you take `T / h` steps,
and the local errors add up (and propagate) to a **global error** of `O(h)`. Euler's method is **first
order**: halving the step halves the error, so each extra correct digit costs 10 times more work. That's
why Euler is mostly a teaching tool and a building block; the next lesson's methods are far more efficient.

## A reusable stepping loop

Write the solver once, generically over the right-hand side `f`, and plug in models as lambdas:

```cpp
// Integrates y' = f(t, y) from t0 with n Euler steps of size h, returning y(t0 + n h).
template <typename F>
double euler(F f, double t0, double y0, double h, int n) {
    double y = y0;
    for (int i = 0; i < n; ++i) y += h * f(t0 + i * h, y);
    return y;
}

double cooled = euler([](double, double T) { return -0.1 * (T - 20); }, 0.0, 90.0, 0.5, 20);
```

Templates let the compiler inline the lambda into the loop, so this is as fast as hand-written code.
(`std::function<double(double, double)>` would also work, at the price of an indirect call per step.)

:::quiz
You solve an ODE with Euler's method up to `t = 1` with step `h = 0.01` and get an error of `0.004`. What error
do you expect with `h = 0.001`?

- [ ] `0.004`
- [x] `0.0004`
- [ ] `0.00004`
- [ ] `0.000004`

Euler's global error is first order, `O(h)`: dividing `h` by 10 divides the error by about 10.
:::

:::quiz
What is wrong with `for (double t = 0; t < 1.0; t += 0.1) step();`?

- [ ] Nothing, it runs exactly 10 times.
- [x] Accumulated rounding makes `t` slightly less than 1.0 after 10 additions, so it runs 11 times.
- [ ] It runs 9 times because `0.1` is rounded up.
- [ ] Floating-point loop variables are undefined behavior.

The sum of ten `0.1`s is `0.9999999999999999`, which is still `< 1.0`. Count steps with an integer and compute
`t = n * h`.
:::

:::exercise Euler for exponential decay {easy}
Apply Euler's method to `y' = -k y`, `y(0) = y0`, with step `h` for `n` steps.

**Input:** `k y0 h n`.
**Output:** two lines: `euler Y` with the Euler result, and `exact Y` with `y0 * exp(-k * n * h)`, both formatted
`{:.6f}`.

(Each Euler step multiplies `y` by `1 - k h`. What happens when `k h > 1`? When `k h > 2`?)

```cpp starter
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double k, y0, h;
    int n;
    std::cin >> k >> y0 >> h >> n;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double k, y0, h;
    int n;
    std::cin >> k >> y0 >> h >> n;
    double y = y0;
    for (int i = 0; i < n; ++i) y += h * (-k * y);
    std::cout << std::format("euler {:.6f}\nexact {:.6f}\n", y, y0 * std::exp(-k * n * h));
}
```

```hint
One step is `y += h * f(t, y)` with `f(t, y) = -k * y`.
```

```stdin
1 1 0.1 10
```

```expected
euler 0.348678
exact 0.367879
```

```stdin
0.5 100 0.01 200
```

```expected
euler 36.695782
exact 36.787944
```

```stdin
3 1 0.5 6
```

```expected hidden
euler 0.015625
exact 0.000123
```

```stdin
2 5 1 0
```

```expected hidden
euler 5.000000
exact 5.000000
```

```checks
must for|while :: Step with a loop.
```
:::

:::exercise Cooling coffee {medium}
A cup of coffee at temperature `T0` cools in a room at `Te` following Newton's law `T' = -k (T - Te)`. Simulate
it with Euler's method and step `h` (minutes), and find the first step at which the coffee is at or below the
drinking temperature `D`.

**Input:** `T0 Te k h D`.
**Output:** `drinkable after N steps (M minutes)` where `M = N * h` is formatted `{:.2f}`. If `T0 <= D` print
`drinkable after 0 steps (0.00 minutes)`. If `D <= Te` the coffee never gets there: print `never`.

```cpp starter
#include <format>
#include <iostream>

int main() {
    double t0, te, k, h, d;
    std::cin >> t0 >> te >> k >> h >> d;
}
```

```cpp solution
#include <format>
#include <iostream>

int main() {
    double t0, te, k, h, d;
    std::cin >> t0 >> te >> k >> h >> d;
    if (t0 > d && d <= te) {
        std::cout << "never\n";
        return 0;
    }
    double temp = t0;
    long n = 0;
    while (temp > d) {
        temp += h * (-k * (temp - te));
        ++n;
    }
    std::cout << std::format("drinkable after {} steps ({:.2f} minutes)\n", n, static_cast<double>(n) * h);
}
```

```hint
Check the "never" case first, or the loop never ends: Euler's approximation approaches `Te` but never goes
below it when `k h < 1`.
```

```hint
Compute the time from the step count, `n * h`, instead of accumulating it.
```

```stdin
90 20 0.05 0.5 60
```

```expected
drinkable after 23 steps (11.50 minutes)
```

```stdin
90 20 0.05 0.1 60
```

```expected
drinkable after 112 steps (11.20 minutes)
```

```stdin
55 20 0.05 0.5 60
```

```expected hidden
drinkable after 0 steps (0.00 minutes)
```

```stdin
90 20 0.05 0.5 20
```

```expected hidden
never
```

```stdin
95 -5 0.3 0.25 0
```

```expected hidden
drinkable after 39 steps (9.75 minutes)
```

```checks
must while|for :: Step until the temperature is low enough.
```
:::

:::exercise Measuring the order of Euler {medium}
Verify experimentally that Euler's method is first order. Solve `y' = y`, `y(0) = 1` up to `t = 1` (exact answer
`e`) with `n0, 2 n0, 4 n0, ...` steps.

**Input:** `n0 k`: use `n = n0 * 2^j` steps for `j = 0 .. k`.
**Output:** one line per `n`: `n`, the error `e - y_n` formatted `{:.4e}`, and from the second line on, the ratio of
the previous error to this one formatted `{:.3f}`, separated by spaces. Use `std::numbers::e` for `e` and
`h = 1.0 / n`.

```cpp starter
#include <format>
#include <iostream>
#include <numbers>

int main() {
    int n0, k;
    std::cin >> n0 >> k;
}
```

```cpp solution
#include <format>
#include <iostream>
#include <numbers>

int main() {
    int n0, k;
    std::cin >> n0 >> k;
    double previous = 0;
    for (int j = 0, n = n0; j <= k; ++j, n *= 2) {
        const double h = 1.0 / n;
        double y = 1;
        for (int i = 0; i < n; ++i) y += h * y;
        const double err = std::numbers::e - y;
        std::cout << n << ' ' << std::format("{:.4e}", err);
        if (j > 0) std::cout << ' ' << std::format("{:.3f}", previous / err);
        std::cout << '\n';
        previous = err;
    }
}
```

```hint
The ratio tends to 2 for a first-order method (4 for second order, 16 for fourth order).
```

```stdin
10 4
```

```expected
10 1.2454e-01
20 6.4984e-02 1.916
40 3.3218e-02 1.956
80 1.6797e-02 1.978
160 8.4463e-03 1.989
```

```stdin
1 3
```

```expected
1 7.1828e-01
2 4.6828e-01 1.534
4 2.7688e-01 1.691
8 1.5250e-01 1.816
```

```stdin
1000 3
```

```expected hidden
1000 1.3579e-03
2000 6.7926e-04 1.999
4000 3.3971e-04 2.000
8000 1.6987e-04 2.000
```

```checks
must numbers::e :: Use std::numbers::e as the exact value.
```
:::
