---
title: Gradient Descent and Learning Rates
summary: Walking downhill on a loss - the update rule, an exact analysis on a parabola (slow, oscillating, stuck and divergent learning rates), ill-conditioned valleys and zig-zagging, stopping rules, local minima and saddle points, and stochastic mini-batch descent.
---

## The algorithm

**Gradient descent** minimizes a function `f(θ)` of a parameter vector `θ` by repeatedly stepping against the gradient:

```
θ ← θ - η ∇f(θ)
```

`η` (eta) is the **learning rate** or step size. The gradient says which way is uphill and how steep it is; we step the other
way, with a step proportional to the steepness. Near a minimum the gradient shrinks, so the steps shrink too, and the
iterates settle at the bottom.

That's the whole algorithm. Everything interesting is about `η`: too small and progress is painfully slow, too large and
the iterates overshoot, bounce, and fly off to infinity. A parabola shows all of it exactly.

## An exact analysis on a parabola

Take `f(x) = a x²` with `a > 0` (minimum at `x = 0`). Its derivative is `2a x`, so one step is

```
x ← x - η · 2a x = (1 - 2aη) x
```

Every step multiplies `x` by the same factor `r = 1 - 2aη`, so after `t` steps `x_t = r^t x_0`. Everything depends on `r`:

| learning rate | factor `r` | behaviour |
| --- | --- | --- |
| `0 < η < 1/(2a)` | `0 < r < 1` | **converges monotonically**: `x` shrinks toward 0 without changing sign |
| `η = 1/(2a)` | `r = 0` | **one step**: lands exactly on the minimum |
| `1/(2a) < η < 1/a` | `-1 < r < 0` | **converges with oscillation**: `x` flips sign every step, shrinking |
| `η = 1/a` | `r = -1` | **oscillates forever** between `x_0` and `-x_0` |
| `η > 1/a` | `r < -1` | **diverges**: `|x|` grows every step, alternating sign |

`2a` is the **curvature** of the parabola (its second derivative). The lesson generalizes: the learning rate must be smaller
than `2 / curvature` for the iteration to converge at all, and it converges fastest near `1 / curvature`. A loss that is
sharply curved somewhere needs a small learning rate there.

```cpp run
#include <format>
#include <iostream>

int main() {
    const double a = 1.0;   // f(x) = x^2, curvature 2: converges for eta < 1
    for (double eta : {0.1, 0.5, 0.8, 1.0, 1.1}) {
        double x = 1.0;
        std::cout << std::format("eta {:.1f}:", eta);
        for (int t = 0; t < 6; ++t) {
            std::cout << std::format(" {:7.4f}", x);
            x -= eta * 2 * a * x;
        }
        std::cout << '\n';
    }
}
```

```output
eta 0.1:  1.0000  0.8000  0.6400  0.5120  0.4096  0.3277
eta 0.5:  1.0000  0.0000  0.0000  0.0000  0.0000  0.0000
eta 0.8:  1.0000 -0.6000  0.3600 -0.2160  0.1296 -0.0778
eta 1.0:  1.0000 -1.0000  1.0000 -1.0000  1.0000 -1.0000
eta 1.1:  1.0000 -1.2000  1.4400 -1.7280  2.0736 -2.4883
```

## Valleys and zig-zags

In more dimensions, different directions can have very different curvatures. Take `f(x, y) = x² + 25 y²`: a long, narrow
valley, 25 times steeper across (`y`) than along (`x`). The two coordinates don't interact, so each follows its own parabola
rule with the **same** `η`:

- the steep `y` direction needs `η < 2 / 50 = 0.04` to converge at all;
- with `η = 0.035`, the factor along `x` is `1 - 2 · 0.035 = 0.93`: barely shrinking;
- and along `y` it is `1 - 50 · 0.035 = -0.75`: flipping sign every step.

The iterates **zig-zag** across the valley while crawling along it. The ratio of the largest to the smallest curvature is
the **condition number** (here 25), and gradient descent needs roughly that many steps per factor `e` of progress. This is
the real reason feature scaling helps (module 1): a feature measured in thousands creates a steep direction in the loss,
which forces a tiny learning rate on every other direction. It is also the motivation for momentum and Adam, in the last
lesson of this module.

## When to stop

There is rarely an exact minimum to land on, so gradient descent needs a stopping rule, usually a combination of:

- **gradient norm**: stop when `‖∇f‖ < tol` (the surface is nearly flat);
- **progress**: stop when the loss improved by less than some tolerance over the last steps;
- **budget**: always cap the number of steps.

In deep learning, training is usually run for a fixed number of passes over the data, with the decision made by watching
the **validation** loss (early stopping, in the neural networks module).

## Not every bowl is convex

Our parabola is **convex**: it has a single minimum and gradient descent finds it from anywhere. Losses of linear and
logistic regression are convex too. Neural network losses are not: they have many **local minima** (valleys that aren't the
deepest), and in high dimensions, very many **saddle points** (flat points that curve up in some directions and down in
others, like a mountain pass). Gradient descent can only promise to find a point where the gradient is (nearly) zero. In
practice, for large networks, the local minima it finds are good enough, and the noise of stochastic gradients helps it
escape saddles.

## Stochastic and mini-batch gradient descent

A loss that averages over `n` examples has a gradient that averages over them too, which costs a full pass over the data
for **one** step. With a million examples that is wasteful: the average over a random **mini-batch** of, say, 64 examples
points in nearly the same direction, for a tiny fraction of the cost.

- **Batch** gradient descent: every step uses all `n` examples (what we've done so far).
- **Stochastic** gradient descent (SGD), strictly: every step uses one example.
- **Mini-batch** SGD: every step uses a batch of `B` examples. One pass over all the data is an **epoch**; the data is
  shuffled at the start of each epoch so the batches differ.

The mini-batch gradient is a **noisy** estimate of the true one. The noise means the loss doesn't decrease every single
step, and the learning rate has to be smaller, or decay over time, for the iterates to settle. But the steps are so much
cheaper that mini-batch SGD wins on every large problem. In ML, "SGD" almost always means the mini-batch version. The
neural networks module implements it with the track's `Rng` for deterministic shuffles.

:::quiz
Gradient descent on `f(x) = 3x²` uses learning rate `η = 0.25`. What happens?

- [ ] It converges monotonically.
- [x] It converges, oscillating around the minimum.
- [ ] It oscillates forever.
- [ ] It diverges.

The factor is `r = 1 - 2 · 3 · 0.25 = -0.5`: `x` halves in size and flips sign every step. (The thresholds are
`1/(2a) = 1/6` for one-step convergence and `1/a = 1/3` for divergence.)
:::

:::quiz
For `f(x, y) = x² + 100 y²`, what is the largest learning rate for which gradient descent converges from every start?

- [ ] Any rate below `1`.
- [ ] Any rate below `0.1`.
- [x] Any rate below `0.01`.
- [ ] Any rate below `0.005`.

The `y` direction has curvature `200` (the second derivative of `100 y²`), so it needs `η < 2/200 = 0.01`. The flat `x`
direction would tolerate up to `η < 1`, but one learning rate has to suit both.
:::

:::exercise Learning-rate regimes {easy}
Run gradient descent on `f(x) = a x²` (derivative `2ax`) with learning rate `η = 1/k`, and classify its behaviour.

The factor per step is `r = 1 - 2a/k`, so compare `2a` and `k` **exactly with integers**:

- `2a < k`: `converges monotonically`
- `2a == k`: `one step`
- `k < 2a < 2k`: `converges with oscillation`
- `2a == 2k`: `oscillates forever`
- `2a > 2k`: `diverges`

**Input:** integers `a k` (both `>= 1`), the start `x0`, and a number of steps `T`.
**Output:** `T + 1` lines with `x0, x1, ..., xT` (each step `x = x - (1.0 / k) * 2 * a * x`), each with
`std::format("{:.4f}")` (`0.0000` instead of `-0.0000`), then the regime.

```cpp starter
#include <format>
#include <iostream>
#include <string>

int main() {
    long long a, k;
    double x;
    int T;
    std::cin >> a >> k >> x >> T;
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
    long long a, k;
    double x;
    int T;
    std::cin >> a >> k >> x >> T;
    const double eta = 1.0 / static_cast<double>(k);
    for (int t = 0; t <= T; ++t) {
        std::cout << fixed4(x) << '\n';
        x = x - eta * 2 * static_cast<double>(a) * x;
    }
    const long long c = 2 * a;   // curvature, compared with k = 1/eta
    if (c < k) std::cout << "converges monotonically\n";
    else if (c == k) std::cout << "one step\n";
    else if (c < 2 * k) std::cout << "converges with oscillation\n";
    else if (c == 2 * k) std::cout << "oscillates forever\n";
    else std::cout << "diverges\n";
}
```

```hint
Comparing `1.0 - 2.0 * a / k` with `0` or `-1` in floating point can land on the wrong side of an exact boundary because of
rounding. Since `r < 0` means `2a > k` and `r < -1` means `2a > 2k`, the integer comparisons are exact.
```

```stdin
1 5 1 5
```

```expected
1.0000
0.6000
0.3600
0.2160
0.1296
0.0778
converges monotonically
```

```stdin
3 4 2 4
```

```expected
2.0000
-1.0000
0.5000
-0.2500
0.1250
converges with oscillation
```

```stdin
2 4 -3 2
```

```expected hidden
-3.0000
0.0000
0.0000
one step
```

```stdin
5 5 1 3
```

```expected hidden
1.0000
-1.0000
1.0000
-1.0000
oscillates forever
```

```stdin
5 4 0.5 3
```

```expected hidden
0.5000
-0.7500
1.1250
-1.6875
diverges
```
:::

:::exercise Zig-zag in a valley {medium}
Run gradient descent on the quadratic valley `f(x, y) = x² + c y²` from a start point, and report how many steps it needs.

The gradient is `(2x, 2c y)`. Starting from `(x0, y0)`, repeat `(x, y) ← (x, y) - η ∇f(x, y)` until the gradient norm
`sqrt((2x)² + (2cy)²)` is below `1e-6` (checked **before** each step, so a start that already satisfies it takes 0 steps), or
until `max_steps` steps have been made, or until `f` exceeds `1e12` (divergence).

**Input:** `c η x0 y0 max_steps` (`c > 0`).
**Output:** one of

```
converged in N steps
not converged after N steps
diverged at step N
```

(for divergence, `N` is the number of steps made when `f` first exceeds `1e12`), followed by a line `x X y Y` with the final
point in `std::format("{:.6f}")` (`0.000000` instead of `-0.000000`). For divergence, print only the first line.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>

int main() {
    double c, eta, x, y;
    int max_steps;
    std::cin >> c >> eta >> x >> y >> max_steps;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>

std::string fixed6(double v) {
    std::string s = std::format("{:.6f}", v);
    return s == "-0.000000" ? "0.000000" : s;
}

int main() {
    double c, eta, x, y;
    int max_steps;
    std::cin >> c >> eta >> x >> y >> max_steps;
    int steps = 0;
    while (true) {
        const double gx = 2 * x, gy = 2 * c * y;
        if (x * x + c * y * y > 1e12) {
            std::cout << "diverged at step " << steps << '\n';
            return 0;
        }
        if (std::sqrt(gx * gx + gy * gy) < 1e-6) {
            std::cout << "converged in " << steps << " steps\n";
            break;
        }
        if (steps == max_steps) {
            std::cout << "not converged after " << steps << " steps\n";
            break;
        }
        x -= eta * gx;
        y -= eta * gy;
        ++steps;
    }
    std::cout << "x " << fixed6(x) << " y " << fixed6(y) << '\n';
}
```

```hint
Structure the loop as: compute the gradient at the current point; check divergence, convergence and the step budget (in that
order); only then take a step and increment the counter.
```

```hint
Along each axis the factor per step is `1 - 2η` (for `x`) and `1 - 2cη` (for `y`). The slower of the two decides how many
steps you need.
```

```stdin
25 0.035 1 1 10000
```

```expected
converged in 200 steps
x 0.000000 y 0.000000
```

```stdin
25 0.019 1 1 10000
```

```expected
converged in 375 steps
x 0.000000 y 0.000000
```

```stdin
25 0.041 1 1 10000
```

```expected hidden
diverged at step 251
```

```stdin
1 0.5 3 -4 10
```

```expected hidden
converged in 1 steps
x 0.000000 y 0.000000
```

```stdin
4 0.01 2 2 50
```

```expected hidden
not converged after 50 steps
x 0.728339 y 0.030933
```
:::
