---
title: "Optimizers: SGD, Momentum, RMSProp and Adam"
summary: The update rules that train real models, implemented from scratch - plain SGD, momentum as a heavy ball, RMSProp's per-parameter step sizes, and Adam with bias correction - with their exact conventions and a head-to-head comparison on an ill-conditioned valley.
---

## Beyond the plain gradient step

Gradient descent's update `θ ← θ - η g` (with `g = ∇f(θ)`) has two weaknesses that the previous lesson exposed:

1. **One learning rate for every direction.** In a valley that is steep across and shallow along, the steep direction forces
   a small `η`, and progress along the shallow one crawls.
2. **No memory.** Each step looks only at the current gradient. When successive gradients zig-zag, the useful component (the
   one that keeps pointing the same way) is not reinforced, and the useless one (flipping sign) is not damped.

The **optimizers** below fix these with a few extra numbers of state per parameter. They are what you choose from in every
deep learning framework, and each is a few lines of code. All of them work **elementwise**: each parameter has its own state,
updated with its own gradient component.

Conventions differ slightly between papers and libraries (where the learning rate multiplies, whether `1 - β` scales the
gradient). This lesson uses **PyTorch's** conventions, stated exactly, and every exercise follows them.

## SGD

The baseline, unchanged:

```
θ ← θ - η g
```

("SGD" because in practice `g` is a mini-batch gradient; the update rule itself is plain gradient descent.)

## Momentum

Think of a heavy ball rolling down the loss surface. It doesn't stop and turn at every bump: it builds up **velocity** in the
directions the slope keeps pointing, and the back-and-forth pushes cancel out. With a velocity `v` (starting at 0) and a
momentum coefficient `μ` (typically 0.9):

```
v ← μ v + g
θ ← θ - η v
```

The velocity is a running sum of past gradients, each one weighted by `μ` for every step of age: `v = g_t + μ g_(t-1) + μ² g_(t-2) + ...`.
If the gradient keeps the same value `g`, the velocity approaches `g / (1 - μ)`: with `μ = 0.9`, steps become 10 times larger
along consistent directions. If it alternates in sign, the terms cancel and the zig-zag is damped.

## RMSProp

RMSProp attacks the "one learning rate for all" problem: it gives every parameter its own step size, by dividing by a running
estimate of that parameter's typical gradient size. With `s` starting at 0, decay `ρ` (typically 0.99) and a tiny `ε` (`1e-8`)
to avoid dividing by zero:

```
s ← ρ s + (1 - ρ) g²
θ ← θ - η g / (sqrt(s) + ε)
```

`s` is an exponential moving average of the squared gradient, so `sqrt(s)` is its root mean square (RMS). A direction with big
gradients gets its steps divided by a big number, a direction with small gradients by a small number: the steep and the
shallow directions of a valley end up moving at similar speeds. The step size is roughly `η` in **every** direction,
whatever the scale of the gradient, which also makes `η` much easier to choose.

## Adam

**Adam** ("adaptive moment estimation", Kingma and Ba, 2014) combines the two ideas: a momentum-like moving average of the
gradient (the **first moment** `m`) and an RMSProp-like moving average of the squared gradient (the **second moment** `v`).
With `m = v = 0` at the start and the step counter `t` starting at 1:

```
m ← β1 m + (1 - β1) g
v ← β2 v + (1 - β2) g²
m̂ = m / (1 - β1^t)
v̂ = v / (1 - β2^t)
θ ← θ - η m̂ / (sqrt(v̂) + ε)
```

Defaults: `β1 = 0.9`, `β2 = 0.999`, `ε = 1e-8`, and `η = 0.001` is a famous starting point.

The hats are the **bias correction**. Because `m` and `v` start at 0, the early averages are biased toward 0: after the first
step, `m = (1 - β1) g = 0.1 g`, not `g`. Dividing by `1 - β1^t` (which is `0.1` at `t = 1` and approaches 1 as `t` grows) undoes
exactly that bias. Without it, Adam's first steps would be tiny for the first moment and, worse, huge for the second-moment
division (`v` near 0 makes `sqrt(v)` tiny). With it, the first step is `η · g / |g| = η · sign(g)`: exactly `η` in each
coordinate, whatever the gradient's scale.

For reproducible code, keep the powers as running products (`b1t *= β1` each step) instead of calling `std::pow`: plain
multiplication is rounded identically on every machine.

Adam is the default optimizer of deep learning. Its variant **AdamW** applies weight decay (L2 regularization, in the next
module) as a separate step instead of through the gradient, which works better; most large models, including LLMs, are
trained with AdamW plus a **learning-rate schedule** (warm up, then decay).

## Head to head

On a valley 100 times steeper across than along, `f(x, y) = x² + 100 y²`, starting at `(1, 1)`, with a reasonable learning rate
for each optimizer (SGD needs `η < 0.01` to be stable at all):

```cpp run
#include <cmath>
#include <format>
#include <iostream>
#include <string>

struct P {
    double x, y;
};
double f(P p) { return p.x * p.x + 100 * p.y * p.y; }
P grad(P p) { return {2 * p.x, 200 * p.y}; }

int main() {
    for (const std::string name : {"sgd", "momentum", "rmsprop", "adam"}) {
        P p{1, 1}, v{0, 0}, m{0, 0}, s{0, 0};
        double b1t = 1, b2t = 1;
        std::cout << std::format("{:9}", name);
        for (int t = 1; t <= 300; ++t) {
            const P g = grad(p);
            if (name == "sgd") {   // lr 0.0095, just below the stability limit 0.01
                p = {p.x - 0.0095 * g.x, p.y - 0.0095 * g.y};
            } else if (name == "momentum") {   // lr 0.005, mu 0.9
                v = {0.9 * v.x + g.x, 0.9 * v.y + g.y};
                p = {p.x - 0.005 * v.x, p.y - 0.005 * v.y};
            } else if (name == "rmsprop") {   // lr 0.03, rho 0.99
                s = {0.99 * s.x + 0.01 * g.x * g.x, 0.99 * s.y + 0.01 * g.y * g.y};
                p = {p.x - 0.03 * g.x / (std::sqrt(s.x) + 1e-8), p.y - 0.03 * g.y / (std::sqrt(s.y) + 1e-8)};
            } else {   // adam: lr 0.1, betas 0.9 0.999
                b1t *= 0.9;
                b2t *= 0.999;
                m = {0.9 * m.x + 0.1 * g.x, 0.9 * m.y + 0.1 * g.y};
                s = {0.999 * s.x + 0.001 * g.x * g.x, 0.999 * s.y + 0.001 * g.y * g.y};
                const P mh{m.x / (1 - b1t), m.y / (1 - b1t)}, vh{s.x / (1 - b2t), s.y / (1 - b2t)};
                p = {p.x - 0.1 * mh.x / (std::sqrt(vh.x) + 1e-8), p.y - 0.1 * mh.y / (std::sqrt(vh.y) + 1e-8)};
            }
            if (t == 10 || t == 30 || t == 100 || t == 300) std::cout << std::format("  f@{} = {:.2e}", t, f(p));
        }
        std::cout << '\n';
    }
}
```

```output
sgd        f@10 = 1.28e+01  f@30 = 4.96e-01  f@100 = 2.16e-02  f@300 = 1.00e-05
momentum   f@10 = 3.46e+00  f@30 = 2.22e-01  f@100 = 1.89e-04  f@300 = 2.40e-12
rmsprop    f@10 = 5.97e-01  f@30 = 2.66e-05  f@100 = 3.07e-25  f@300 = 6.11e-189
adam       f@10 = 5.87e-01  f@30 = 1.17e-01  f@100 = 8.71e-04  f@300 = 4.49e-13
```

What the numbers say:

- **SGD** is held hostage by the steep `y` direction: its learning rate must stay below `0.01`, which makes the shallow `x`
  direction shrink by only `1 - 2 · 0.0095 = 0.981` per step. After 300 steps it is still at `1e-5`.
- **Momentum** has the same stability problem, but its velocity builds up along `x`, where the gradient keeps pointing the same
  way: millions of times better after 300 steps.
- **RMSProp** divides each coordinate's step by that coordinate's own gradient size. This valley is stretched exactly along the
  axes, which is precisely what per-coordinate scaling undoes, so RMSProp converges spectacularly. (On a valley rotated 45°,
  where the steep direction mixes `x` and `y`, per-coordinate scaling helps far less.)
- **Adam** combines momentum with RMSProp's scaling. It is as fast as RMSProp for the first steps, then its momentum carries it
  back and forth across the minimum for a while (compare its `f@30` with RMSProp's) before it settles, far ahead of SGD.

> **Note:** Tuning matters more than the choice of optimizer. A well-tuned SGD with momentum is still the optimizer of choice for
> many vision models; Adam is the safe default that works reasonably well with little tuning.

:::quiz
With momentum `μ = 0.9` (PyTorch convention), the gradient is the same value `g = 2` at every step. What does the velocity `v`
approach?

- [ ] `2`
- [ ] `1.8`
- [x] `20`
- [ ] It grows without bound.

`v ← 0.9 v + 2` has the fixed point `v = 0.9 v + 2`, i.e. `v = 2 / 0.1 = 20`: ten times the gradient.
:::

:::quiz
What is the size of Adam's **first** update of a parameter whose gradient is `g = -500` (with `ε` negligible)?

- [ ] `500 η`
- [ ] `0.1 η`
- [x] `η`, in the direction that increases the parameter.
- [ ] `η / 500`

At `t = 1`, `m̂ = g` and `v̂ = g²`, so the step is `-η g / |g| = η` (since `g < 0`, the parameter increases). The bias
correction makes the first step size independent of the gradient's scale.
:::

:::exercise Momentum on a parabola {easy}
Minimize `f(x) = a x²` (gradient `2ax`) with SGD with momentum, in PyTorch's convention: `v` starts at 0, and each step is
`v = μ v + g`, then `x = x - lr * v`.

**Input:** `a lr mu x0 T`.
**Output:** `T + 1` lines: `t X` for `t = 0 .. T`, the value of `x` after `t` steps, with `std::format("{:.6f}")`
(`0.000000` instead of `-0.000000`).

```cpp starter
#include <format>
#include <iostream>
#include <string>

int main() {
    double a, lr, mu, x;
    int T;
    std::cin >> a >> lr >> mu >> x >> T;
}
```

```cpp solution
#include <format>
#include <iostream>
#include <string>

std::string fixed6(double x) {
    std::string s = std::format("{:.6f}", x);
    return s == "-0.000000" ? "0.000000" : s;
}

int main() {
    double a, lr, mu, x;
    int T;
    std::cin >> a >> lr >> mu >> x >> T;
    double v = 0;
    for (int t = 0; t <= T; ++t) {
        std::cout << t << ' ' << fixed6(x) << '\n';
        const double g = 2 * a * x;
        v = mu * v + g;
        x -= lr * v;
    }
}
```

```hint
With `mu = 0` this is plain gradient descent: a good first test.
```

```stdin
1 0.1 0.9 1 8
```

```expected
0 1.000000
1 0.800000
2 0.460000
3 0.062000
4 -0.308600
5 -0.580420
6 -0.708974
7 -0.682878
8 -0.522816
```

```stdin
1 0.1 0 1 4
```

```expected
0 1.000000
1 0.800000
2 0.640000
3 0.512000
4 0.409600
```

```stdin
5 0.02 0.5 -2 6
```

```expected hidden
0 -2.000000
1 -1.600000
2 -1.080000
3 -0.604000
4 -0.245200
5 -0.016760
6 0.100812
```
:::

:::exercise Adam step by step {medium}
Implement one parameter's Adam update exactly as in the lesson (PyTorch convention, bias correction with running products of
`β1` and `β2`) and apply it to a **given** sequence of gradients.

**Input:** `lr beta1 beta2 eps theta0`, then `n`, then `n` gradients `g1 ... gn`.
**Output:** `n` lines `t: theta T mhat M vhat V` for `t = 1 .. n`, the parameter after step `t` and the bias-corrected moments
used in that step, with `std::format("{:.6f}")` (`0.000000` instead of `-0.000000`).

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>

int main() {
    double lr, b1, b2, eps, theta;
    int n;
    std::cin >> lr >> b1 >> b2 >> eps >> theta >> n;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>

std::string fixed6(double x) {
    std::string s = std::format("{:.6f}", x);
    return s == "-0.000000" ? "0.000000" : s;
}

int main() {
    double lr, b1, b2, eps, theta;
    int n;
    std::cin >> lr >> b1 >> b2 >> eps >> theta >> n;
    double m = 0, v = 0, b1t = 1, b2t = 1;
    for (int t = 1; t <= n; ++t) {
        double g;
        std::cin >> g;
        b1t *= b1;
        b2t *= b2;
        m = b1 * m + (1 - b1) * g;
        v = b2 * v + (1 - b2) * g * g;
        const double mhat = m / (1 - b1t), vhat = v / (1 - b2t);
        theta -= lr * mhat / (std::sqrt(vhat) + eps);
        std::cout << t << ": theta " << fixed6(theta) << " mhat " << fixed6(mhat) << " vhat " << fixed6(vhat) << '\n';
    }
}
```

```hint
Update the running products **before** using them: at step `t = 1`, `b1t` must already be `β1`, so that `1 - b1t = 1 - β1`.
```

```hint
Check your first line: with any nonzero gradient, the first step changes `theta` by `lr` (times the sign of `-g`), up to `ε`.
```

```stdin
0.1 0.9 0.999 1e-8 1 4
2 2 2 2
```

```expected
1: theta 0.900000 mhat 2.000000 vhat 4.000000
2: theta 0.800000 mhat 2.000000 vhat 4.000000
3: theta 0.700000 mhat 2.000000 vhat 4.000000
4: theta 0.600000 mhat 2.000000 vhat 4.000000
```

```stdin
0.01 0.9 0.999 1e-8 0 5
-500 1 -3 0.5 2
```

```expected
1: theta 0.010000 mhat -500.000000 vhat 250000.000000
2: theta 0.016686 mhat -236.315789 vhat 124937.968984
3: theta 0.021892 mhat -150.221402 vhat 83253.308557
4: theta 0.026151 mhat -106.394301 vhat 62408.797992
5: theta 0.029729 mhat -79.925032 vhat 49902.851500
```

```stdin
0.5 0.5 0.9 1e-8 3 3
4 -4 0
```

```expected hidden
1: theta 2.500000 mhat 4.000000 vhat 16.000000
2: theta 2.666667 mhat -1.333333 vhat 16.000000
3: theta 2.756587 mhat -0.571429 vhat 10.095941
```

```checks
mustnot std::pow :: Keep beta1^t and beta2^t as running products instead of calling std::pow.
```
:::

:::exercise Four optimizers, one valley {medium}
Run SGD, momentum, RMSProp and Adam on `f(x, y) = x² + c y²` (gradient `(2x, 2cy)`) from the same start, each for `T` steps, and
report where each one ends up.

Use the lesson's exact update rules and these hyperparameters: SGD with `lr_sgd`; momentum with `lr_mom` and `μ = 0.9`; RMSProp with
`lr_rms`, `ρ = 0.99`, `ε = 1e-8`; Adam with `lr_adam`, `β1 = 0.9`, `β2 = 0.999`, `ε = 1e-8`. State (velocity, averages, moments)
starts at 0.

**Input:** `c x0 y0 T lr_sgd lr_mom lr_rms lr_adam`.
**Output:** four lines `NAME: x X y Y f F` with `NAME` = `sgd`, `momentum`, `rmsprop`, `adam`, numbers in `std::format("{:.6f}")`
(`0.000000` instead of `-0.000000`).

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>

int main() {
    double c, x0, y0;
    int T;
    double lr_sgd, lr_mom, lr_rms, lr_adam;
    std::cin >> c >> x0 >> y0 >> T >> lr_sgd >> lr_mom >> lr_rms >> lr_adam;
}
```

```cpp solution
#include <array>
#include <cmath>
#include <format>
#include <iostream>
#include <string>

using P = std::array<double, 2>;

std::string fixed6(double x) {
    std::string s = std::format("{:.6f}", x);
    return s == "-0.000000" ? "0.000000" : s;
}

int main() {
    double c, x0, y0;
    int T;
    double lr_sgd, lr_mom, lr_rms, lr_adam;
    std::cin >> c >> x0 >> y0 >> T >> lr_sgd >> lr_mom >> lr_rms >> lr_adam;
    auto grad = [c](const P& p) { return P{2 * p[0], 2 * c * p[1]}; };
    auto report = [c](const char* name, const P& p) {
        std::cout << name << ": x " << fixed6(p[0]) << " y " << fixed6(p[1]) << " f "
                  << fixed6(p[0] * p[0] + c * p[1] * p[1]) << '\n';
    };

    P p{x0, y0};
    for (int t = 0; t < T; ++t) {
        const P g = grad(p);
        for (int i = 0; i < 2; ++i) p[i] -= lr_sgd * g[i];
    }
    report("sgd", p);

    p = {x0, y0};
    P v{0, 0};
    for (int t = 0; t < T; ++t) {
        const P g = grad(p);
        for (int i = 0; i < 2; ++i) {
            v[i] = 0.9 * v[i] + g[i];
            p[i] -= lr_mom * v[i];
        }
    }
    report("momentum", p);

    p = {x0, y0};
    P s{0, 0};
    for (int t = 0; t < T; ++t) {
        const P g = grad(p);
        for (int i = 0; i < 2; ++i) {
            s[i] = 0.99 * s[i] + (1 - 0.99) * g[i] * g[i];
            p[i] -= lr_rms * g[i] / (std::sqrt(s[i]) + 1e-8);
        }
    }
    report("rmsprop", p);

    p = {x0, y0};
    P m{0, 0};
    s = {0, 0};
    double b1t = 1, b2t = 1;
    for (int t = 0; t < T; ++t) {
        const P g = grad(p);
        b1t *= 0.9;
        b2t *= 0.999;
        for (int i = 0; i < 2; ++i) {
            m[i] = 0.9 * m[i] + (1 - 0.9) * g[i];
            s[i] = 0.999 * s[i] + (1 - 0.999) * g[i] * g[i];
            p[i] -= lr_adam * (m[i] / (1 - b1t)) / (std::sqrt(s[i] / (1 - b2t)) + 1e-8);
        }
    }
    report("adam", p);
}
```

```hint
Compute the gradient of **both** coordinates from the current point before changing either; then update each coordinate with its
own state. Reset the point and all state between optimizers.
```

```stdin
25 1 1 50 0.035 0.01 0.01 0.1
```

```expected
sgd: x 0.026555 y 0.000001 f 0.000705
momentum: x 0.073938 y 0.070609 f 0.130106
rmsprop: x 0.114660 y 0.114660 f 0.341819
adam: x -0.004818 y -0.004818 f 0.000604
```

```stdin
4 -2 0.5 20 0.1 0.02 0.05 0.2
```

```expected
sgd: x -0.023058 y 0.000000 f 0.000532
momentum: x 0.551171 y -0.072616 f 0.324882
rmsprop: x -0.048236 y 0.000000 f 0.002327
adam: x 0.542308 y -0.017138 f 0.295273
```

```stdin
1 3 -3 10 0.25 0.05 0.1 0.5
```

```expected hidden
sgd: x 0.002930 y -0.002930 f 0.000017
momentum: x -1.766368 y 1.766368 f 6.240113
rmsprop: x 0.146502 y -0.146502 f 0.042925
adam: x -0.953448 y 0.953448 f 1.818125
```
:::
