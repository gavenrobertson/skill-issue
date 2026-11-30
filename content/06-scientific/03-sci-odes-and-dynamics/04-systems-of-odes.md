---
title: Systems of ODEs
summary: Turning higher-order equations into first-order systems, representing the state as a std::array with vector arithmetic, one generic RK4 for any system, and three classic models - a projectile with air drag, Lotka-Volterra predator-prey dynamics and the SIR epidemic model.
---

## From one equation to many

Real models have several interacting quantities: positions and velocities, predators and prey, susceptible
and infected people. They form a **system** of first-order ODEs

```
y' = f(t, y),     y = (y_1, y_2, ..., y_N)
```

and every method from the previous lessons works unchanged if `y` and `f` are **vectors**: Euler's
`y + h f(t, y)` and the RK4 stages are just vector additions and scalings.

## Higher-order equations become systems

Newton's second law `x'' = F(x, x') / m` is a **second-order** ODE. Introduce the velocity `v = x'` as a second
unknown, and it becomes two first-order equations:

```
x' = v
v' = F(x, v) / m
```

In general, an `n`-th order equation becomes `n` first-order ones, with the state holding the unknown and
its first `n - 1` derivatives. The harmonic oscillator `x'' = -omega^2 x` turns into `(x, v)' = (v, -omega^2 x)`.

## The state as a `std::array`

The number of state variables is fixed at compile time, so `std::array<double, N>` is a natural
representation: no allocation, value semantics, and the compiler can unroll the loops. A few generic
operators give it the vector arithmetic the solvers need:

```cpp run
#include <array>
#include <cmath>
#include <cstddef>
#include <format>
#include <iostream>

template <std::size_t N>
using State = std::array<double, N>;

template <std::size_t N>
State<N> operator+(const State<N>& a, const State<N>& b) {
    State<N> r;
    for (std::size_t i = 0; i < N; ++i) r[i] = a[i] + b[i];
    return r;
}

template <std::size_t N>
State<N> operator*(double s, const State<N>& a) {
    State<N> r;
    for (std::size_t i = 0; i < N; ++i) r[i] = s * a[i];
    return r;
}

// One RK4 step for any system y' = f(t, y).
template <typename F, std::size_t N>
State<N> rk4_step(F f, double t, const State<N>& y, double h) {
    const State<N> k1 = f(t, y);
    const State<N> k2 = f(t + h / 2, y + (h / 2) * k1);
    const State<N> k3 = f(t + h / 2, y + (h / 2) * k2);
    const State<N> k4 = f(t + h, y + h * k3);
    return y + (h / 6) * (k1 + 2.0 * k2 + 2.0 * k3 + k4);
}

int main() {
    // harmonic oscillator x'' = -x as the system (x, v)' = (v, -x); exact x(t) = cos t
    auto oscillator = [](double, const State<2>& s) { return State<2>{s[1], -s[0]}; };
    State<2> s{1.0, 0.0};
    const double h = 0.1;
    for (int n = 1; n <= 30; ++n) {
        s = rk4_step(oscillator, (n - 1) * h, s, h);
        if (n % 10 == 0)
            std::cout << std::format("t = {:.0f}  x = {:.8f}  cos t = {:.8f}\n", n * h, s[0], std::cos(n * h));
    }
}
```

```output
t = 1  x = 0.54030297  cos t = 0.54030231
t = 2  x = -0.41614527  cos t = -0.41614684
t = 3  x = -0.98999194  cos t = -0.98999250
```

> **Note:** Defining operators for a standard type like `std::array` works here (they are found by ordinary
> lookup because they're declared before use), but they won't be found from other namespaces by
> argument-dependent lookup. In a larger code base, wrap the array in your own `struct Vec { std::array<double,
> N> v; };` so that the operators belong to your type. Libraries like Eigen provide such vector types
> (and odeint, from Boost, provides the solvers).

## Projectile with air drag

A ball in flight feels gravity and quadratic air drag opposite to its velocity, `a = -g e_y - c |v| v` (with
`c = rho C_d A / (2m)`). With the state `(x, y, v_x, v_y)`:

```
x' = v_x
y' = v_y
v_x' = -c |v| v_x
v_y' = -g - c |v| v_y         |v| = sqrt(v_x^2 + v_y^2)
```

No closed form exists once `c > 0`, but RK4 handles it easily. The only subtlety is **events**: the ball lands
somewhere *between* two steps. Detect the step where `y` changes sign and interpolate linearly within it
(or, more accurately, root-find on the step).

## Predator and prey: Lotka-Volterra

With prey `x` (rabbits) and predators `y` (foxes):

```
x' =  alpha x - beta x y        prey breed, and get eaten in encounters
y' = delta x y - gamma y        predators grow by eating, and die off
```

The solutions are **periodic**: closed orbits in the `(x, y)` plane, with predator peaks lagging behind prey
peaks. The quantity `V = delta x - gamma ln x + beta y - alpha ln y` is exactly conserved along every orbit,
which gives a sharp test for a numerical method: a good integrator keeps `V` nearly constant, a bad one makes
the orbit spiral in or out. You'll write a full phase report in the challenges.

## Epidemics: the SIR model

Split a population into fractions that are **S**usceptible, **I**nfected and **R**ecovered:

```
S' = -beta S I
I' =  beta S I - gamma I
R' =  gamma I
```

`beta` is the transmission rate and `gamma` the recovery rate (`1 / gamma` is the infectious period). The
number `R0 = beta / gamma` decides everything: an outbreak grows only while `R0 S > 1`, peaks when `S`
drops to `1 / R0`, and not everyone gets infected. `S + I + R` stays exactly 1, a conservation law that every
Runge-Kutta method preserves exactly (up to rounding), because it is linear.

:::quiz
How many first-order equations does the third-order ODE `y''' = y' - y` become?

- [ ] 1
- [ ] 2
- [x] 3
- [ ] 6

Use the state `(y, y', y'')`: `y' = y'`, `(y')' = y''` and `(y'')' = y' - y`. In general an `n`-th order equation
becomes `n` first-order ones.
:::

:::quiz
In the SIR model with `beta = 0.3` and `gamma = 0.1`, at what susceptible fraction does the number of infected
people peak?

- [ ] `0.1`
- [x] `1/3`
- [ ] `0.5`
- [ ] `0.3`

`I' = I (beta S - gamma)` is zero when `S = gamma / beta = 1 / R0 = 1/3`. Before that `I` grows, after it `I`
shrinks.
:::

:::exercise Oscillator as a system {easy}
Integrate the harmonic oscillator `x'' = -w^2 x` as the first-order system `(x, v)' = (v, -w^2 x)` with
**explicit Euler**, updating both components from the *old* state.

**Input:** `w x0 v0 h n`.
**Output:** `x X v V` after `n` steps, both formatted `{:.6f}`. Also print a second line
`energy E` with `E = (v^2 + w^2 x^2) / 2` at the end, formatted `{:.6f}` (and compare it with the initial energy:
Euler pumps energy into the oscillator, which is the subject of the next lesson).

```cpp starter
#include <array>
#include <format>
#include <iostream>

int main() {
    double w, x0, v0, h;
    int n;
    std::cin >> w >> x0 >> v0 >> h >> n;
}
```

```cpp solution
#include <array>
#include <format>
#include <iostream>

int main() {
    double w, x0, v0, h;
    int n;
    std::cin >> w >> x0 >> v0 >> h >> n;
    std::array<double, 2> s{x0, v0};
    for (int i = 0; i < n; ++i) {
        const std::array<double, 2> d{s[1], -w * w * s[0]};
        s = {s[0] + h * d[0], s[1] + h * d[1]};
    }
    std::cout << std::format("x {:.6f} v {:.6f}\nenergy {:.6f}\n", s[0], s[1], (s[1] * s[1] + w * w * s[0] * s[0]) / 2);
}
```

```hint
Compute the derivative `(v, -w^2 x)` from the current state **before** changing anything; updating `x` first
and then using the new `x` for `v` would be a different method (semi-implicit Euler).
```

```stdin
1 1 0 0.1 10
```

```expected
x 0.570790 v -0.882508
energy 0.552311
```

```stdin
2 0 1 0.01 100
```

```expected
x 0.463888 v -0.424305
energy 0.520401
```

```stdin
1 1 0 0.5 0
```

```expected hidden
x 1.000000 v 0.000000
energy 0.500000
```

```stdin
3 -1 2 0.001 5000
```

```expected hidden
x 1.220358 v 0.441471
energy 6.799180
```

```checks
must std::array :: Keep the state in a std::array.
```
:::

:::exercise Projectile with drag {medium}
Simulate a ball launched from `(0, 0)` with velocity `(vx, vy)` under gravity `g = 9.81` and quadratic drag
coefficient `c`, using RK4 on the state `(x, y, vx, vy)` with step `h`:

```
x' = vx,  y' = vy,  vx' = -c |v| vx,  vy' = -g - c |v| vy
```

Step until `y` becomes **negative** after a step. Then interpolate linearly inside that last step: with
`f = y_old / (y_old - y_new)`, the landing point is `x_old + f (x_new - x_old)` and the landing time
`t_old + f h`. Track the maximum `y` over all computed states as the maximum height.

**Input:** `vx vy c h` (`vy > 0`).
**Output:** `range R time T height H`, each formatted `{:.3f}`.

```cpp starter
#include <array>
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double vx, vy, c, h;
    std::cin >> vx >> vy >> c >> h;
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <format>
#include <iostream>

using State = std::array<double, 4>;

State operator+(const State& a, const State& b) {
    State r;
    for (std::size_t i = 0; i < 4; ++i) r[i] = a[i] + b[i];
    return r;
}
State operator*(double s, const State& a) {
    State r;
    for (std::size_t i = 0; i < 4; ++i) r[i] = s * a[i];
    return r;
}

int main() {
    double vx, vy, c, h;
    std::cin >> vx >> vy >> c >> h;
    const double g = 9.81;
    auto f = [&](const State& s) {
        const double speed = std::sqrt(s[2] * s[2] + s[3] * s[3]);
        return State{s[2], s[3], -c * speed * s[2], -g - c * speed * s[3]};
    };
    State s{0, 0, vx, vy};
    double max_height = 0;
    for (long n = 0;; ++n) {
        const State k1 = f(s);
        const State k2 = f(s + (h / 2) * k1);
        const State k3 = f(s + (h / 2) * k2);
        const State k4 = f(s + h * k3);
        const State next = s + (h / 6) * (k1 + 2.0 * k2 + 2.0 * k3 + k4);
        if (next[1] < 0) {
            const double frac = s[1] / (s[1] - next[1]);
            const double range = s[0] + frac * (next[0] - s[0]);
            const double time = static_cast<double>(n) * h + frac * h;
            std::cout << std::format("range {:.3f} time {:.3f} height {:.3f}\n", range, time, max_height);
            return 0;
        }
        s = next;
        max_height = std::max(max_height, s[1]);
    }
}
```

```hint
The system is autonomous (no explicit `t`), so the RK4 stages only need the state. Write `+` and scalar `*`
for `std::array<double, 4>` to keep the stepper readable.
```

```hint
Count steps with an integer `n` and compute the time of the state before the last step as `n * h`.
```

```stdin
10 10 0 0.01
```

```expected
range 20.387 time 2.039 height 5.097
```

```stdin
30 30 0.01 0.001
```

```expected
range 83.107 time 4.759 height 28.158
```

```stdin
1 50 0.1 0.001
```

```expected hidden
range 0.725 time 3.732 height 16.380
```

```stdin
20 5 0.002 0.05
```

```expected hidden
range 19.836 time 1.012 height 1.257
```

```checks
must sqrt :: The drag depends on the speed sqrt(vx^2 + vy^2).
```
:::

:::exercise SIR epidemic {medium}
Simulate the SIR model `S' = -b S I`, `I' = b S I - g I`, `R' = g I` (population fractions) with RK4, starting
from `S = 1 - I0`, `I = I0`, `R = 0`, with step `h = 0.1` days for `D` days (`10 D` steps).

**Input:** `b g I0 D`.
**Output:** three lines:

- `peak I_max on day T`: the largest `I` among the computed states (including the start), `{:.4f}`, and the time
  of that state, `{:.1f}` (the earliest one if it occurs twice);
- `final S R` with the final `S` and `R`, `{:.4f}` each;
- `R0 V`: `b / g` formatted `{:.2f}`.

```cpp starter
#include <array>
#include <format>
#include <iostream>

int main() {
    double b, g, i0;
    int days;
    std::cin >> b >> g >> i0 >> days;
}
```

```cpp solution
#include <array>
#include <cstddef>
#include <format>
#include <iostream>

using State = std::array<double, 3>;

State operator+(const State& a, const State& b) { return {a[0] + b[0], a[1] + b[1], a[2] + b[2]}; }
State operator*(double s, const State& a) { return {s * a[0], s * a[1], s * a[2]}; }

int main() {
    double b, g, i0;
    int days;
    std::cin >> b >> g >> i0 >> days;
    auto f = [&](const State& y) {
        const double infections = b * y[0] * y[1];
        return State{-infections, infections - g * y[1], g * y[1]};
    };
    const double h = 0.1;
    State y{1 - i0, i0, 0};
    double peak = y[1], peak_time = 0;
    for (int n = 1; n <= 10 * days; ++n) {
        const State k1 = f(y);
        const State k2 = f(y + (h / 2) * k1);
        const State k3 = f(y + (h / 2) * k2);
        const State k4 = f(y + h * k3);
        y = y + (h / 6) * (k1 + 2.0 * k2 + 2.0 * k3 + k4);
        if (y[1] > peak) {
            peak = y[1];
            peak_time = n * h;
        }
    }
    std::cout << std::format("peak {:.4f} on day {:.1f}\nfinal {:.4f} {:.4f}\nR0 {:.2f}\n", peak, peak_time, y[0], y[2], b / g);
}
```

```hint
Keep the time of a state as `n * h` (with `n` the step count), and update the peak only when the new `I` is
strictly larger.
```

```stdin
0.3 0.1 0.001 200
```

```expected
peak 0.3008 on day 38.4
final 0.0594 0.9406
R0 3.00
```

```stdin
0.5 0.2 0.01 100
```

```expected
peak 0.2375 on day 16.5
final 0.1059 0.8941
R0 2.50
```

```stdin
0.1 0.2 0.05 50
```

```expected hidden
peak 0.0500 on day 0.0
final 0.9069 0.0929
R0 0.50
```

```stdin
1 0.25 0.0001 60
```

```expected hidden
peak 0.4034 on day 13.9
final 0.0198 0.9802
R0 4.00
```

```checks
must std::array :: Keep the state in a std::array.
```
:::
