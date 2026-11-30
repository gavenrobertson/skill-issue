---
title: Step Size, Stability and Stiffness
summary: Why explicit methods blow up when the step is too large, stability regions from the test equation y' = lambda y, stiff problems with widely separated time scales, implicit Euler (with Newton's method for nonlinear problems), and the idea of adaptive step-size control.
---

## When the step is too big

Accuracy is not the only reason to keep `h` small. Run Euler on `y' = -50 (y - t)`: the solution quickly relaxes
onto the line `y ~ t - 0.02` and then just follows it, a boringly smooth curve. Yet with `h = 0.05`, Euler
**explodes**:

```cpp run
#include <format>
#include <iostream>

int main() {
    const double k = 50;
    for (double h : {0.01, 0.03, 0.05}) {
        double y = 1;                           // y(0) = 1
        const int n = static_cast<int>(1.0 / h + 0.5);
        for (int i = 0; i < n; ++i) y += h * (-k * (y - i * h));
        std::cout << std::format("h = {:.2f}: y(1) = {:.6g}   (true value 0.98)\n", h, y);
    }
}
```

```output
h = 0.01: y(1) = 0.98   (true value 0.98)
h = 0.03: y(1) = 0.97   (true value 0.98)
h = 0.05: y(1) = 3392.74   (true value 0.98)
```

The error didn't come from the smooth part of the solution. It came from the **fast** part: tiny deviations
from the slow curve decay like `e^{-50 t}` in the real solution, but Euler *amplifies* them when the step is
too large.

## The test equation and stability regions

To analyze this, apply a method to the **test equation** `y' = lambda y`. One Euler step gives

```
y_{n+1} = y_n + h lambda y_n = (1 + h lambda) y_n
```

so `y_n = (1 + h lambda)^n y_0`. For a decaying solution (`lambda < 0`), the numerical solution decays too only
if `|1 + h lambda| <= 1`, which means `h <= 2 / |lambda|`. With `lambda = -50`, that's `h <= 0.04`: exactly why
`h = 0.05` exploded.

Every explicit method has such an **amplification factor** `R(h lambda)`, a polynomial, and a bounded
**stability region** where `|R| <= 1`:

| Method | `R(z)`, `z = h lambda` | Stable for real `z` in |
| --- | --- | --- |
| explicit Euler | `1 + z` | `[-2, 0]` |
| Heun, midpoint | `1 + z + z^2/2` | `[-2, 0]` |
| RK4 | `1 + z + z^2/2 + z^3/6 + z^4/24` | `[-2.785, 0]` |
| implicit Euler | `1 / (1 - z)` | all `z <= 0` (and more) |

For systems, `lambda` ranges over the eigenvalues of the Jacobian `df/dy`, and the step has to satisfy the
condition for **all** of them, including the fastest.

## Stiffness

A problem is **stiff** when it contains time scales that are very fast compared with the behavior you care
about: chemical reactions with rate constants differing by `10^6`, a stiff spring attached to a slow
mechanism, the heat equation on a fine grid, electronic circuits. The fast components die out almost
immediately and are invisible in the solution, but they still force every explicit method to take tiny
steps for stability. You end up taking a million steps to integrate a curve you could draw with ten.

## Implicit Euler

The fix is to evaluate the slope at the **end** of the step:

```
y_{n+1} = y_n + h f(t_{n+1}, y_{n+1})
```

The unknown `y_{n+1}` appears on both sides, so every step means **solving an equation** (that's what
"implicit" means). On the test equation it gives `y_{n+1} = y_n / (1 - h lambda)`, which decays for **every**
`h > 0` when `lambda < 0`: implicit Euler is unconditionally stable for decaying problems (*A-stable*). It is
still only first-order accurate, but you can take steps as large as accuracy (not stability) requires.

For a **linear** right-hand side you solve the equation by hand. For `y' = -k (y - t)`:

```
y_{n+1} = y_n - h k (y_{n+1} - t_{n+1})   =>   y_{n+1} = (y_n + h k t_{n+1}) / (1 + h k)
```

For a **nonlinear** `f`, solve `g(z) = z - y_n - h f(t_{n+1}, z) = 0` with Newton's method, starting from
`z = y_n` (or from an explicit Euler guess): `z -= g(z) / g'(z)` with `g'(z) = 1 - h df/dy`. For systems,
`g'` is a matrix and each Newton iteration solves a linear system; that is where stiff solvers spend their
time.

Higher-order implicit methods exist too: the trapezoidal rule (Crank-Nicolson), backward differentiation
formulas (BDF, used by `ode15s` and CVODE), and implicit Runge-Kutta methods.

## Adaptive step size

Instead of guessing `h`, production solvers **estimate the error of every step** and adjust `h`
automatically: large steps where the solution is smooth, small ones where it changes quickly. Two common
estimates:

- **Step doubling:** take one step of size `h` and two of size `h/2`; for a method of order `p` their difference
  divided by `2^p - 1` estimates the error of the two-step result.
- **Embedded pairs:** two Runge-Kutta formulas of orders `p` and `p - 1` that share their stages (Heun-Euler,
  Bogacki-Shampine, Dormand-Prince). Their difference estimates the error at almost no extra cost.

If the estimate exceeds the tolerance, the step is **rejected** and retried with a smaller `h`; otherwise it is
accepted and `h` may grow. You'll build a step-doubling RK4 integrator in the challenges.

:::quiz
Explicit Euler is applied to `y' = -200 y`. What is the largest step size for which the numerical solution
does not grow?

- [ ] `0.0005`
- [x] `0.01`
- [ ] `0.02`
- [ ] Any step size works because the solution decays.

The stability condition is `|1 + h lambda| <= 1`, so `h <= 2 / 200 = 0.01`.
:::

:::quiz
Which statement about implicit Euler on `y' = lambda y` with `lambda < 0` is true?

- [ ] It is unstable for `h > 2 / |lambda|`.
- [x] It decays for every step size `h > 0`.
- [ ] It is fourth-order accurate.
- [ ] It needs no equation solving, even for nonlinear `f`.

The amplification factor is `1 / (1 - h lambda)`, which is between 0 and 1 for every `h > 0`. It is first order,
and for nonlinear `f` each step requires solving an equation.
:::

:::exercise Stability factors {easy}
For each pair `lambda h` (with `lambda < 0`), compute the amplification factor `|R(h lambda)|` of explicit Euler,
RK4 and implicit Euler, and say whether it is stable (`|R| <= 1`).

**Output:** one line per pair: `euler F S rk4 F S implicit F S` where each `F` is formatted `{:.4f}` and each `S`
is `stable` or `unstable`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double lambda, h;
    while (std::cin >> lambda >> h) {
    }
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>

std::string show(double r) { return std::format("{:.4f} {}", r, r <= 1 ? "stable" : "unstable"); }

int main() {
    double lambda, h;
    while (std::cin >> lambda >> h) {
        const double z = h * lambda;
        const double euler = std::abs(1 + z);
        const double rk4 = std::abs(1 + z + z * z / 2 + z * z * z / 6 + z * z * z * z / 24);
        const double implicit = std::abs(1 / (1 - z));
        std::cout << "euler " << show(euler) << " rk4 " << show(rk4) << " implicit " << show(implicit) << '\n';
    }
}
```

```hint
With `z = h * lambda`: Euler `1 + z`, RK4 `1 + z + z^2/2 + z^3/6 + z^4/24`, implicit Euler `1 / (1 - z)`.
Take absolute values.
```

```stdin
-1 0.1
-50 0.05
-10 0.15
```

```expected
euler 0.9000 stable rk4 0.9048 stable implicit 0.9091 stable
euler 1.5000 unstable rk4 0.6484 stable implicit 0.2857 stable
euler 0.5000 stable rk4 0.2734 stable implicit 0.4000 stable
```

```stdin
-100 0.02
-2 1.5
-1000 0.001
-1 4
```

```expected hidden
euler 1.0000 stable rk4 0.3333 stable implicit 0.3333 stable
euler 2.0000 unstable rk4 1.3750 unstable implicit 0.2500 stable
euler 0.0000 stable rk4 0.3750 stable implicit 0.5000 stable
euler 3.0000 unstable rk4 5.0000 unstable implicit 0.2000 stable
```

```checks
must std::abs|fabs :: Compare the magnitude of the factor with 1.
```
:::

:::exercise Explicit versus implicit Euler {medium}
Solve the stiff problem `y' = -k (y - t)`, `y(0) = y0` up to `t = n h` with explicit and implicit Euler.

**Input:** `k y0 h n`.
**Output:** three lines:

- `explicit V`: explicit Euler; but if `|y| > 1e6` after any step, stop and print `explicit blew up at step S`
  instead (`S` counts from 1);
- `implicit V`: implicit Euler with the closed-form update `y = (y + h k t_next) / (1 + h k)`;
- `exact V`: `T - 1/k + (y0 + 1/k) exp(-k T)` with `T = n h`.

All values `{:.6f}`, and each step's times computed as `i * h`.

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
    int blew = 0;
    for (int i = 0; i < n; ++i) {
        y += h * (-k * (y - i * h));
        if (std::abs(y) > 1e6) {
            blew = i + 1;
            break;
        }
    }
    if (blew) std::cout << "explicit blew up at step " << blew << '\n';
    else std::cout << std::format("explicit {:.6f}\n", y);

    double z = y0;
    for (int i = 0; i < n; ++i) z = (z + h * k * ((i + 1) * h)) / (1 + h * k);
    std::cout << std::format("implicit {:.6f}\n", z);

    const double T = n * h;
    std::cout << std::format("exact {:.6f}\n", T - 1 / k + (y0 + 1 / k) * std::exp(-k * T));
}
```

```hint
Explicit Euler evaluates `f` at `(t_i, y_i)` with `t_i = i h`; implicit Euler uses `t_{i+1} = (i + 1) h` in its
update.
```

```stdin
50 1 0.01 100
```

```expected
explicit 0.980000
implicit 0.980000
exact 0.980000
```

```stdin
50 1 0.05 20
```

```expected
explicit 3392.741865
implicit 0.980000
exact 0.980000
```

```stdin
1000 0 0.1 30
```

```expected hidden
explicit blew up at step 5
implicit 2.999000
exact 2.999000
```

```stdin
2 3 0.5 4
```

```expected hidden
explicit 1.500000
implicit 1.718750
exact 1.564105
```

```checks
must 1\s*\+\s*h\s*\*\s*k|1\s*\+\s*k\s*\*\s*h :: Use the closed-form implicit update.
```
:::

:::exercise Implicit Euler with Newton {medium}
Solve the nonlinear ODE `y' = t - y^3`, `y(0) = y0`, with implicit Euler. Each step must solve

```
g(z) = z - y - h (t_next - z^3) = 0,      g'(z) = 1 + 3 h z^2
```

with Newton's method: start at `z = y`, update `z -= g(z) / g'(z)`, and stop after the update whose step
satisfies `|step| <= 1e-14 * max(1, |z|)`, or after 50 updates. Then `y = z`.

**Input:** `y0 h n` (step `h`, `n` steps, `t_next = (i + 1) h` for step `i`).
**Output:** `y(T) = V after N newton iterations` with `T = n h` formatted `{:.2f}`, `V` formatted `{:.8f}` and `N` the
total number of Newton updates over all steps.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double y0, h;
    int n;
    std::cin >> y0 >> h >> n;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double y0, h;
    int n;
    std::cin >> y0 >> h >> n;
    double y = y0;
    long iterations = 0;
    for (int i = 0; i < n; ++i) {
        const double t_next = (i + 1) * h;
        double z = y;
        for (int it = 0; it < 50; ++it) {
            const double g = z - y - h * (t_next - z * z * z);
            const double dg = 1 + 3 * h * z * z;
            const double step = g / dg;
            z -= step;
            ++iterations;
            if (std::abs(step) <= 1e-14 * std::max(1.0, std::abs(z))) break;
        }
        y = z;
    }
    std::cout << std::format("y({:.2f}) = {:.8f} after {} newton iterations\n", n * h, y, iterations);
}
```

```hint
`g'(z) = 1 + 3 h z^2` is always at least 1, so the Newton division is safe.
```

```stdin
1 0.1 10
```

```expected
y(1.00) = 0.90483431 after 41 newton iterations
```

```stdin
5 0.5 10
```

```expected
y(5.00) = 1.69586501 after 54 newton iterations
```

```stdin
0 1 1
```

```expected hidden
y(1.00) = 0.68232780 after 7 newton iterations
```

```stdin
-2 0.01 300
```

```expected hidden
y(3.00) = 1.41192879 after 1098 newton iterations
```

```checks
must 3\s*\*\s*h|h\s*\*\s*3 :: Use the derivative g'(z) = 1 + 3 h z^2 in Newton's update.
```
:::
