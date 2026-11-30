---
title: Energy Drift and Symplectic Integrators
summary: Why Euler and even RK4 slowly gain or lose energy in long simulations, how symplectic Euler and velocity Verlet (leapfrog) keep the energy error bounded forever, time reversibility, and when structure matters more than order.
---

## A simulation that runs for a long time

Planetary orbits, molecular dynamics, particle accelerators and game physics all integrate a **conservative**
system (no friction) for millions of steps. The total energy is exactly constant for the real system, which
gives you a precise diagnostic: watch how the numerical energy behaves.

For the harmonic oscillator `x'' = -x` the energy is `E = (v^2 + x^2) / 2`. One explicit Euler step maps
`(x, v)` to `(x + h v, v - h x)`, and a two-line calculation shows

```
E_new = (1 + h^2) E_old
```

exactly. Euler **multiplies the energy by `1 + h^2` every step**: after `n` steps it has grown by
`(1 + h^2)^n ~ e^{n h^2}`, so the orbit spirals outward. RK4 is far more accurate, but its energy also drifts
(slowly, and downward for this problem). For a simulation of a billion steps, any systematic drift is fatal.

## Symplectic Euler

Change one detail of Euler: update the velocity first, then use the **new** velocity to update the position:

```
v_{n+1} = v_n + h a(x_n)
x_{n+1} = x_n + h v_{n+1}
```

This **symplectic Euler** (semi-implicit Euler) method is still first order, and its energy is not
constant, but the energy error **stays bounded**: it oscillates around the true value forever instead of
drifting away.

## Velocity Verlet (leapfrog)

The most widely used integrator in molecular dynamics and N-body simulation is **velocity Verlet**, a
second-order symplectic method written as "kick, drift, kick":

```
v_half  = v_n + (h/2) a(x_n)          // half kick
x_{n+1} = x_n + h v_half              // drift
v_{n+1} = v_half + (h/2) a(x_{n+1})   // half kick
```

It needs only **one** new force evaluation per step (`a(x_{n+1})` is reused as the next step's first kick),
it is **time-reversible** (run it backwards with `-h` and you retrace your steps exactly, up to rounding), and its
energy error is bounded and of size `O(h^2)`. It's also called the leapfrog method, since positions and
velocities "leapfrog" over each other at half steps.

```cpp run
#include <format>
#include <iostream>

int main() {
    const double h = 0.1;
    const int n = 10000;                // up to t = 1000: about 160 periods
    double ex = 1, ev = 0;              // explicit Euler
    double rx = 1, rv = 0;              // RK4
    double sx = 1, sv = 0;              // symplectic Euler
    double vx = 1, vv = 0;              // velocity Verlet
    for (int i = 0; i < n; ++i) {
        const double ex_old = ex;
        ex += h * ev;
        ev -= h * ex_old;

        const double k1x = rv, k1v = -rx;
        const double k2x = rv + h / 2 * k1v, k2v = -(rx + h / 2 * k1x);
        const double k3x = rv + h / 2 * k2v, k3v = -(rx + h / 2 * k2x);
        const double k4x = rv + h * k3v, k4v = -(rx + h * k3x);
        rx += h / 6 * (k1x + 2 * k2x + 2 * k3x + k4x);
        rv += h / 6 * (k1v + 2 * k2v + 2 * k3v + k4v);

        sv -= h * sx;
        sx += h * sv;

        vv -= h / 2 * vx;
        vx += h * vv;
        vv -= h / 2 * vx;
    }
    auto energy = [](double x, double v) { return (x * x + v * v) / 2; };
    std::cout << std::format("initial energy     0.500000\n");
    std::cout << std::format("explicit Euler     {:.6e}\n", energy(ex, ev));
    std::cout << std::format("RK4                {:.6f}\n", energy(rx, rv));
    std::cout << std::format("symplectic Euler   {:.6f}\n", energy(sx, sv));
    std::cout << std::format("velocity Verlet    {:.6f}\n", energy(vx, vv));
}
```

```output
initial energy     0.500000
explicit Euler     8.179144e+42
RK4                0.499931
symplectic Euler   0.493602
velocity Verlet    0.498790
```

Euler's energy has grown by a factor of `e^{100}`, RK4 has lost about 0.014% (and keeps losing, steadily), while both
symplectic methods are still within their bounded oscillation band after 160 periods, and would be after a
billion.

## Why it works

Hamiltonian systems (conservative mechanics) have a geometric property: the flow preserves **phase-space
area** (volume, in higher dimensions). Symplectic integrators preserve it exactly, step by step. A deep result
of *backward error analysis* says that a symplectic method with step `h` is the **exact** solution of a slightly
different Hamiltonian system (a "shadow" Hamiltonian, within `O(h^p)` of the real one), whose energy *is*
conserved. That's why the energy error oscillates but never drifts. Non-symplectic methods, however accurate,
solve a slightly *dissipative* or *anti-dissipative* system, and the error accumulates.

Practical consequences:

- For long runs of conservative systems (orbits, molecules, rigid bodies), use a **symplectic** method with a
  **fixed** step. (Adaptive step-size control generally breaks symplecticity.)
- For short, accurate integrations, or problems with friction and forcing, RK4 or an adaptive RK method is the
  better tool.
- Energy and other conserved quantities (momentum, angular momentum) are your best **tests**: monitor them in
  every simulation.

:::quiz
Explicit Euler with step `h = 0.01` is run on `x'' = -x` for 10,000 steps. By about what factor does the energy
change?

- [ ] It stays the same.
- [ ] It decreases by 1%.
- [x] It grows by about `e ~ 2.72`.
- [ ] It grows by `10^4`.

Each step multiplies the energy by exactly `1 + h^2 = 1.0001`, and `1.0001^10000 ~ e^{10000 x 0.0001} = e`.
:::

:::quiz
What distinguishes velocity Verlet from RK4 in a long planetary simulation?

- [ ] Velocity Verlet is fourth order.
- [x] Its energy error stays bounded instead of drifting, even though it is only second order.
- [ ] It conserves the energy exactly.
- [ ] It needs four force evaluations per step.

Velocity Verlet is symplectic and time-reversible: the energy oscillates within an `O(h^2)` band forever. RK4 is
more accurate per step, but its energy drifts systematically over long runs.
:::

:::exercise Symplectic Euler {easy}
Integrate `x'' = -w^2 x` with symplectic Euler: first `v += h * (-w^2 x)`, then `x += h * v` (with the new `v`).

**Input:** `w x0 v0 h n`.
**Output:** `x X v V energy E` after `n` steps, with `E = (v^2 + w^2 x^2) / 2`, each value formatted `{:.6f}`.

```cpp starter
#include <format>
#include <iostream>

int main() {
    double w, x, v, h;
    int n;
    std::cin >> w >> x >> v >> h >> n;
}
```

```cpp solution
#include <format>
#include <iostream>

int main() {
    double w, x, v, h;
    int n;
    std::cin >> w >> x >> v >> h >> n;
    for (int i = 0; i < n; ++i) {
        v += h * (-w * w * x);
        x += h * v;
    }
    std::cout << std::format("x {:.6f} v {:.6f} energy {:.6f}\n", x, v, (v * v + w * w * x * x) / 2);
}
```

```hint
The order of the two updates is the whole point: velocity first, then position with the updated velocity.
```

```stdin
1 1 0 0.1 10
```

```expected
x 0.497814 v -0.842750 energy 0.479023
```

```stdin
1 1 0 0.1 100000
```

```expected
x 0.179671 v -0.974784 energy 0.491243
```

```stdin
2 0 1 0.01 0
```

```expected hidden
x 0.000000 v 1.000000 energy 0.500000
```

```stdin
3 0.5 -1 0.05 2000
```

```expected hidden
x 0.487870 v 1.269467 energy 1.876850
```

```checks
mustnot k1|k2 :: This is symplectic Euler, not a Runge-Kutta method.
```
:::

:::exercise Energy drift of an anharmonic oscillator {medium}
A nonlinear spring has acceleration `a(x) = -k x - q x^3` and energy `E = v^2/2 + k x^2/2 + q x^4/4`. Integrate it
with **velocity Verlet** (kick, drift, kick, reusing the acceleration between steps) and with **RK4**, and
compare how far each one's energy strays from the initial energy.

**Input:** `k q x0 v0 h n`.
**Output:** two lines, `verlet X V D` and `rk4 X V D`: the final position and velocity (`{:.6f}`) and the
maximum of `|E - E0|` over all `n` steps (checked after each step, `{:.3e}`).

```cpp starter
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double k, q, x0, v0, h;
    int n;
    std::cin >> k >> q >> x0 >> v0 >> h >> n;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double k, q, x0, v0, h;
    int n;
    std::cin >> k >> q >> x0 >> v0 >> h >> n;
    auto accel = [&](double x) { return -k * x - q * x * x * x; };
    auto energy = [&](double x, double v) { return v * v / 2 + k * x * x / 2 + q * x * x * x * x / 4; };
    const double e0 = energy(x0, v0);

    double x = x0, v = v0, a = accel(x0), drift_verlet = 0;
    for (int i = 0; i < n; ++i) {
        v += h / 2 * a;
        x += h * v;
        a = accel(x);
        v += h / 2 * a;
        drift_verlet = std::max(drift_verlet, std::abs(energy(x, v) - e0));
    }
    std::cout << std::format("verlet {:.6f} {:.6f} {:.3e}\n", x, v, drift_verlet);

    double rx = x0, rv = v0, drift_rk4 = 0;
    for (int i = 0; i < n; ++i) {
        const double k1x = rv, k1v = accel(rx);
        const double k2x = rv + h / 2 * k1v, k2v = accel(rx + h / 2 * k1x);
        const double k3x = rv + h / 2 * k2v, k3v = accel(rx + h / 2 * k2x);
        const double k4x = rv + h * k3v, k4v = accel(rx + h * k3x);
        rx += h / 6 * (k1x + 2 * k2x + 2 * k3x + k4x);
        rv += h / 6 * (k1v + 2 * k2v + 2 * k3v + k4v);
        drift_rk4 = std::max(drift_rk4, std::abs(energy(rx, rv) - e0));
    }
    std::cout << std::format("rk4 {:.6f} {:.6f} {:.3e}\n", rx, rv, drift_rk4);
}
```

```hint
Velocity Verlet: `v += h/2 * a; x += h * v; a = accel(x); v += h/2 * a;`, with `a = accel(x0)` before the loop.
```

```hint
RK4 for the system `(x, v)' = (v, a(x))`: each stage has an `x` part (a velocity) and a `v` part (an
acceleration).
```

```stdin
1 0 1 0 0.1 1000
```

```expected
verlet 0.882685 0.469377 1.250e-03
rk4 0.862271 0.506434 6.936e-06
```

```stdin
1 1 1 0 0.05 20000
```

```expected
verlet 0.091495 1.220707 8.218e-04
rk4 -0.118853 1.218890 4.045e-05
```

```stdin
4 0.5 0 2 0.2 50000
```

```expected hidden
verlet -0.943423 0.629876 8.882e-02
rk4 0.185903 0.221710 1.906e+00
```

```stdin
1 0 1 0 0.1 0
```

```expected hidden
verlet 1.000000 0.000000 0.000e+00
rk4 1.000000 0.000000 0.000e+00
```

```checks
must h\s*/\s*2 :: Velocity Verlet uses half kicks.
```
:::

:::exercise Pendulum period {medium}
A pendulum `theta'' = -(g / L) sin(theta)` released from rest at `theta0` swings with a period that grows with
the amplitude (it is `2 pi sqrt(L / g)` only for small swings). Measure it.

Integrate with velocity Verlet and step `h`. Detect the moments when `theta` goes from positive to non-positive
during a step, and locate each one by linear interpolation inside the step: with `theta_old > 0 >= theta_new`,
the crossing time is `t_old + h * theta_old / (theta_old - theta_new)`. The period is the time between the
**first two** such crossings.

**Input:** `g L theta0 h` (with `0 < theta0 < 3`, angles in radians).
**Output:** `period P small-angle S ratio R` with `P` and `S = 2 pi sqrt(L / g)` formatted `{:.4f}` and
`R = P / S` formatted `{:.4f}`. Use `std::numbers::pi`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <numbers>

int main() {
    double g, L, theta0, h;
    std::cin >> g >> L >> theta0 >> h;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <numbers>
#include <vector>

int main() {
    double g, L, theta0, h;
    std::cin >> g >> L >> theta0 >> h;
    auto accel = [&](double th) { return -(g / L) * std::sin(th); };
    double th = theta0, w = 0, a = accel(th);
    std::vector<double> crossings;
    for (long n = 0; crossings.size() < 2; ++n) {
        const double old = th;
        w += h / 2 * a;
        th += h * w;
        a = accel(th);
        w += h / 2 * a;
        if (old > 0 && th <= 0) crossings.push_back(static_cast<double>(n) * h + h * old / (old - th));
    }
    const double period = crossings[1] - crossings[0];
    const double small = 2 * std::numbers::pi * std::sqrt(L / g);
    std::cout << std::format("period {:.4f} small-angle {:.4f} ratio {:.4f}\n", period, small, period / small);
}
```

```hint
Keep the time of the state before the step as `n * h`. Stop the loop once two crossings have been recorded.
```

```stdin
9.81 1 0.1 0.001
```

```expected
period 2.0073 small-angle 2.0061 ratio 1.0006
```

```stdin
9.81 1 1.5 0.001
```

```expected
period 2.3310 small-angle 2.0061 ratio 1.1620
```

```stdin
9.81 2 2.5 0.0005
```

```expected hidden
period 4.6612 small-angle 2.8370 ratio 1.6430
```

```stdin
1 1 0.01 0.01
```

```expected hidden
period 6.2832 small-angle 6.2832 ratio 1.0000
```

```checks
must sin :: The pendulum's restoring force is proportional to sin(theta).
must numbers::pi :: Use std::numbers::pi.
```
:::
