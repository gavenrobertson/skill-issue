---
title: "ODEs and Dynamical Systems: Challenges"
summary: Hard simulation problems - a Kepler orbit with an energy and angular-momentum report for RK4 and Verlet, a Lotka-Volterra phase report, the shooting method for a projectile with drag, an adaptive step-doubling RK4 integrator, and a chain of springs.
---

Each of these problems is a small simulation program of the kind scientists write every day: a model, an
integrator, and a **report** that checks the result against what physics says must hold (conservation laws,
periodicity, a target hit). The specifications pin down the integrator and the step logic exactly, because the
printed numbers depend on them; the program structure is up to you. A shared `std::array` state type with
`+` and scalar `*` (from the systems lesson) will save you a lot of typing.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
double x = 1, v = 0, h = 0.5;
for (int i = 0; i < 4; ++i) {
    const double x_old = x;
    x += h * v;
    v -= h * x_old;
}
std::cout << x * x + v * v << '\n';
```

- [ ] `1`
- [ ] `2`
- [x] `2.44141`
- [ ] `0.5`

Each explicit Euler step on `x'' = -x` multiplies `x^2 + v^2` by exactly `1 + h^2 = 1.25`. After four steps:
`1.25^4 = 2.44140625`, printed with 6 significant digits.
:::

:::quiz
Velocity Verlet is run forward for 1000 steps with step `h`, then the velocity is negated and it is run for
another 1000 steps with the same `h`. Where does it end up (ignoring rounding)?

- [ ] Twice as far from the start
- [x] Back at the initial position, with the initial velocity negated
- [ ] At a random point on the same energy level
- [ ] Back at the initial position with the initial velocity

Velocity Verlet is **time-reversible**: reversing the velocity makes it retrace its path exactly. RK4 is not, so it
would only come back approximately.
:::

## Problems

:::exercise Kepler orbit energy report {hard}
Simulate a planet around a star (gravitational parameter `GM = 1`, star fixed at the origin):

```
r'' = -r / |r|^3,      r = (x, y)
```

The energy `E = |v|^2 / 2 - 1 / |r|` and the angular momentum `L = x v_y - y v_x` are conserved exactly by the
real motion. Report how well a numerical method conserves them.

**Input:** `method x0 y0 vx0 vy0 h n m` where `method` is `rk4` or `verlet`, `h` the step, `n` the number of
steps, and `m` the reporting interval.

**Methods:** `rk4` is classic RK4 on the state `(x, y, vx, vy)`. `verlet` is velocity Verlet (half kick, drift,
half kick), reusing the acceleration from the end of one step at the start of the next.

**Output:** after every `m`-th step (steps `m, 2m, ...` up to `n`), print

```
t T r R dE A dL B
```

with the time `T = step * h` (`{:.2f}`), the distance `R = |r|` (`{:.6f}`), the relative energy error
`A = (E - E0) / |E0|` and the relative angular-momentum error `B = (L - L0) / |L0|` (both `{:.3e}`).
Then a last line `final x X y Y` with the final position (`{:.6f}`).

If the planet comes closer than `0.01` to the star after any step, print `collision at step S` and stop.
The tests start on bound orbits with `E0 < 0` and `L0 != 0`.

```cpp starter
#include <array>
#include <cmath>
#include <format>
#include <iostream>
#include <string>

int main() {
    std::string method;
    double x, y, vx, vy, h;
    long n, m;
    std::cin >> method >> x >> y >> vx >> vy >> h >> n >> m;
}
```

```cpp solution
#include <array>
#include <cmath>
#include <cstddef>
#include <format>
#include <iostream>
#include <string>

using State = std::array<double, 4>;   // x, y, vx, vy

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

State derivative(const State& s) {
    const double r = std::sqrt(s[0] * s[0] + s[1] * s[1]);
    const double r3 = r * r * r;
    return {s[2], s[3], -s[0] / r3, -s[1] / r3};
}

State rk4(const State& s, double h) {
    const State k1 = derivative(s);
    const State k2 = derivative(s + (h / 2) * k1);
    const State k3 = derivative(s + (h / 2) * k2);
    const State k4 = derivative(s + h * k3);
    return s + (h / 6) * (k1 + 2.0 * k2 + 2.0 * k3 + k4);
}

double radius(const State& s) { return std::sqrt(s[0] * s[0] + s[1] * s[1]); }
double energy(const State& s) { return (s[2] * s[2] + s[3] * s[3]) / 2 - 1 / radius(s); }
double angular_momentum(const State& s) { return s[0] * s[3] - s[1] * s[2]; }

int main() {
    std::string method;
    State s;
    double h;
    long n, m;
    std::cin >> method >> s[0] >> s[1] >> s[2] >> s[3] >> h >> n >> m;
    const double e0 = energy(s), l0 = angular_momentum(s);

    State acc = derivative(s);                 // for Verlet: acc[2], acc[3] are the acceleration
    for (long step = 1; step <= n; ++step) {
        if (method == "rk4") {
            s = rk4(s, h);
        } else {
            s[2] += h / 2 * acc[2];
            s[3] += h / 2 * acc[3];
            s[0] += h * s[2];
            s[1] += h * s[3];
            acc = derivative(s);
            s[2] += h / 2 * acc[2];
            s[3] += h / 2 * acc[3];
        }
        if (radius(s) < 0.01) {
            std::cout << "collision at step " << step << '\n';
            return 0;
        }
        if (step % m == 0)
            std::cout << std::format("t {:.2f} r {:.6f} dE {:.3e} dL {:.3e}\n", static_cast<double>(step) * h,
                                     radius(s), (energy(s) - e0) / std::abs(e0),
                                     (angular_momentum(s) - l0) / std::abs(l0));
    }
    std::cout << std::format("final x {:.6f} y {:.6f}\n", s[0], s[1]);
}
```

```hint
The derivative of `(x, y, vx, vy)` is `(vx, vy, -x / r^3, -y / r^3)`. Velocity Verlet only needs the last two
components (the acceleration) of the same function.
```

```hint
A circular orbit of radius 1 has speed 1: start at `(1, 0)` with velocity `(0, 1)`. Its period is `2 pi`. An
initial speed below 1 gives an ellipse.
```

```stdin
rk4 1 0 0 1 0.01 1000 250
```

```expected
t 2.50 r 1.000000 dE -6.945e-12 dL -3.472e-12
t 5.00 r 1.000000 dE -1.389e-11 dL -6.944e-12
t 7.50 r 1.000000 dE -2.083e-11 dL -1.042e-11
t 10.00 r 1.000000 dE -2.778e-11 dL -1.389e-11
final x -0.839072 y -0.544021
```

```stdin
verlet 1 0 0 0.5 0.001 20000 5000
```

```expected
t 5.00 r 0.929887 dE 3.209e-08 dL 7.772e-15
t 10.00 r 0.699720 dE 3.652e-07 dL 9.104e-15
t 15.00 r 0.212327 dE 1.050e-05 dL 3.997e-15
t 20.00 r 0.572461 dE 1.028e-06 dL 5.107e-15
final x 0.430251 y 0.377618
```

```stdin
rk4 1 0 0 0.5 0.001 20000 5000
```

```expected hidden
t 5.00 r 0.929885 dE -1.772e-09 dL -1.058e-10
t 10.00 r 0.699713 dE -3.544e-09 dL -2.116e-10
t 15.00 r 0.212305 dE -5.072e-09 dL -3.169e-10
t 20.00 r 0.572476 dE -6.202e-09 dL -3.704e-10
final x 0.429967 y 0.377963
```

```stdin
rk4 1 0 0 0.05 0.01 200 100
```

```expected hidden
t 1.00 r 0.353469 dE 7.420e-07 dL -7.666e-10
t 2.00 r 19.109424 dE 2.345e+02 dL 2.822e+00
final x 16.169810 y -10.183681
```

```stdin
verlet 2 0 0 0.6 0.05 2000 1000
```

```expected hidden
t 50.00 r 1.970845 dE -3.103e-07 dL -2.405e-15
t 100.00 r 1.883995 dE -1.618e-06 dL 2.405e-15
final x 1.596397 y 1.000475
```

```stdin
rk4 1 0 0 0.001 0.001 2000 500
```

```expected hidden
t 0.50 r 0.869249 dE 2.254e-14 dL -8.674e-16
t 1.00 r 0.350683 dE 8.048e-11 dL -1.106e-14
collision at step 1111
```
:::

:::exercise Lotka-Volterra phase report {hard}
Simulate the predator-prey model

```
x' = a x - b x y        (prey)
y' = d x y - g y        (predators)
```

with RK4 and step `h` from `t = 0` to `t = T` (`round(T / h)` steps), and print a report on the orbit.

**Input:** `a b g d x0 y0 h T` (all positive).

**Output** (all values over the states at `t = 0, h, 2h, ...`, including the start):

```
prey min X1 max X2
predators min Y1 max Y2
peaks K
period P
invariant drift D
```

- min/max values formatted `{:.4f}`;
- a prey **peak** is a step `n` (with `0 < n < N`) where `x_{n-1} < x_n >= x_{n+1}`; `K` is the number of peaks;
- `P` is `(time of last peak - time of first peak) / (K - 1)` formatted `{:.3f}`, with the time of peak `n` being
  `n h`; if `K < 2` print `period unknown` instead;
- `D` is the maximum of `|V - V0|` over all states, `V = d x - g ln(x) + b y - a ln(y)` (conserved by the exact
  solution), formatted `{:.2e}`.

```cpp starter
#include <array>
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double a, b, g, d, x0, y0, h, T;
    std::cin >> a >> b >> g >> d >> x0 >> y0 >> h >> T;
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

using State = std::array<double, 2>;

State operator+(const State& p, const State& q) { return {p[0] + q[0], p[1] + q[1]}; }
State operator*(double s, const State& p) { return {s * p[0], s * p[1]}; }

int main() {
    double a, b, g, d, x0, y0, h, T;
    std::cin >> a >> b >> g >> d >> x0 >> y0 >> h >> T;
    auto f = [&](const State& s) { return State{a * s[0] - b * s[0] * s[1], d * s[0] * s[1] - g * s[1]}; };
    auto invariant = [&](const State& s) { return d * s[0] - g * std::log(s[0]) + b * s[1] - a * std::log(s[1]); };

    const long steps = std::lround(T / h);
    std::vector<State> states{{x0, y0}};
    for (long n = 0; n < steps; ++n) {
        const State& s = states.back();
        const State k1 = f(s);
        const State k2 = f(s + (h / 2) * k1);
        const State k3 = f(s + (h / 2) * k2);
        const State k4 = f(s + h * k3);
        states.push_back(s + (h / 6) * (k1 + 2.0 * k2 + 2.0 * k3 + k4));
    }

    double xmin = x0, xmax = x0, ymin = y0, ymax = y0, drift = 0;
    const double v0 = invariant(states[0]);
    for (const State& s : states) {
        xmin = std::min(xmin, s[0]);
        xmax = std::max(xmax, s[0]);
        ymin = std::min(ymin, s[1]);
        ymax = std::max(ymax, s[1]);
        drift = std::max(drift, std::abs(invariant(s) - v0));
    }
    std::vector<long> peaks;
    for (std::size_t n = 1; n + 1 < states.size(); ++n)
        if (states[n - 1][0] < states[n][0] && states[n][0] >= states[n + 1][0]) peaks.push_back(static_cast<long>(n));

    std::cout << std::format("prey min {:.4f} max {:.4f}\n", xmin, xmax);
    std::cout << std::format("predators min {:.4f} max {:.4f}\n", ymin, ymax);
    std::cout << "peaks " << peaks.size() << '\n';
    if (peaks.size() < 2) std::cout << "period unknown\n";
    else
        std::cout << std::format("period {:.3f}\n", static_cast<double>(peaks.back() - peaks.front()) * h /
                                                         static_cast<double>(peaks.size() - 1));
    std::cout << std::format("invariant drift {:.2e}\n", drift);
}
```

```hint
Store all the states in a `std::vector` first and compute the statistics in a second pass; peak detection
needs each state's neighbours on both sides.
```

```hint
Use `std::lround(T / h)` for the number of steps: `T / h` may come out as `999.9999999` instead of `1000`.
```

```stdin
1 0.1 1.5 0.075 10 5 0.01 30
```

```expected
prey min 7.9257 max 40.5976
predators min 3.0924 max 23.2774
peaks 6
period 5.480
invariant drift 5.77e-10
```

```stdin
2 1 1 1 1 0.5 0.001 20
```

```expected
prey min 0.1157 max 3.5354
predators min 0.5000 max 5.1733
peaks 4
period 5.173
invariant drift 2.19e-12
```

```stdin
1 0.1 1.5 0.075 10 5 0.1 30
```

```expected hidden
prey min 7.9257 max 40.5970
predators min 3.0924 max 23.2775
peaks 6
period 5.480
invariant drift 5.69e-06
```

```stdin
1 0.5 0.5 0.25 3 1 0.01 8
```

```expected hidden
prey min 0.6203 max 4.6484
predators min 0.9627 max 3.7243
peaks 1
period unknown
invariant drift 2.74e-11
```

```stdin
0.5 0.02 0.3 0.01 40 10 0.05 200
```

```expected hidden
prey min 8.1729 max 74.4533
predators min 9.5601 max 51.8095
peaks 12
period 17.482
invariant drift 6.35e-09
```
:::

:::exercise Shooting method {hard}
A cannon at the origin fires a ball in a fixed direction `(dx, dy)` against quadratic drag (`g = 9.81`). Find the
muzzle **speed** that makes the ball land exactly at distance `D`. This is the **shooting method**: turn a
boundary condition ("land at `D`") into root finding on an initial condition.

**Simulation** (as in the systems lesson): the initial velocity is `s * (dx, dy) / sqrt(dx^2 + dy^2)`. Use RK4 with
step `h` on `(x, y, vx, vy)` with `vx' = -c |v| vx`, `vy' = -g - c |v| vy`, step until `y` becomes negative, and
interpolate linearly inside that last step: `f = y_old / (y_old - y_new)`, range `x_old + f (x_new - x_old)`, time
`t_old + f h` (where `t_old` is the number of completed steps times `h`). The range of speed 0 is 0 (don't simulate it).

**Root finding:** bracket the speed: start with `hi = 1` and double it while `range(hi) < D`; if `hi` exceeds
`10000`, print `out of reach`. Then bisect on `[lo, hi]` with `lo = hi / 2` (or `lo = 0` if `hi == 1`): take
`mid = lo + (hi - lo) / 2`, and replace `lo` if `range(mid) < D`, otherwise `hi`. Stop when `hi - lo <= 1e-9 * hi`.

**Input:** `dx dy c D h` (`dy > 0`, `D > 0`).
**Output:** `speed S time T simulations N`, where `S` is the final `lo + (hi - lo) / 2` (`{:.4f}`), `T` the flight
time at that speed (`{:.4f}`), and `N` the number of simulations run during bracketing and bisection (the
final one for `T` doesn't count).

```cpp starter
#include <array>
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double dx, dy, c, D, h;
    std::cin >> dx >> dy >> c >> D >> h;
}
```

```cpp solution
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

struct Landing {
    double range, time;
};

struct Cannon {
    double ux, uy, c, h;

    Landing fire(double speed) const {
        if (speed == 0) return {0, 0};
        auto f = [this](const State& s) {
            const double v = std::sqrt(s[2] * s[2] + s[3] * s[3]);
            return State{s[2], s[3], -c * v * s[2], -9.81 - c * v * s[3]};
        };
        State s{0, 0, speed * ux, speed * uy};
        for (long n = 0;; ++n) {
            const State k1 = f(s);
            const State k2 = f(s + (h / 2) * k1);
            const State k3 = f(s + (h / 2) * k2);
            const State k4 = f(s + h * k3);
            const State next = s + (h / 6) * (k1 + 2.0 * k2 + 2.0 * k3 + k4);
            if (next[1] < 0) {
                const double frac = s[1] / (s[1] - next[1]);
                return {s[0] + frac * (next[0] - s[0]), static_cast<double>(n) * h + frac * h};
            }
            s = next;
        }
    }
};

int main() {
    double dx, dy, c, D, h;
    std::cin >> dx >> dy >> c >> D >> h;
    const double norm = std::sqrt(dx * dx + dy * dy);
    const Cannon cannon{dx / norm, dy / norm, c, h};

    long simulations = 0;
    double hi = 1;
    while (true) {
        ++simulations;
        if (cannon.fire(hi).range >= D) break;
        hi *= 2;
        if (hi > 10000) {
            std::cout << "out of reach\n";
            return 0;
        }
    }
    double lo = hi == 1 ? 0 : hi / 2;
    while (hi - lo > 1e-9 * hi) {
        const double mid = lo + (hi - lo) / 2;
        ++simulations;
        if (cannon.fire(mid).range < D) lo = mid;
        else hi = mid;
    }
    const double speed = lo + (hi - lo) / 2;
    std::cout << std::format("speed {:.4f} time {:.4f} simulations {}\n", speed, cannon.fire(speed).time, simulations);
}
```

```hint
Write the simulation as one function `range_and_time(speed)`; root finding then only sees a function of one
variable. Count the calls in the root-finding code, not inside the simulation.
```

```hint
Without drag, the range at speed `s` and angle `theta` is `s^2 sin(2 theta) / g`, which gives you a check: at 45
degrees and `D = 100`, `s = sqrt(981) ~ 31.32`.
```

```stdin
1 1 0 100 0.001
```

```expected
speed 31.3209 time 4.5152 simulations 35
```

```stdin
1 1 0.01 100 0.001
```

```expected
speed 51.4705 time 5.3663 simulations 37
```

```stdin
1 0.2 0.005 50 0.002
```

```expected hidden
speed 38.9820 time 1.4875 simulations 37
```

```stdin
1 1 0.5 100 0.01
```

```expected hidden
out of reach
```

```stdin
1 1 0 0.5 0.0001
```

```expected hidden
speed 2.2147 time 0.3193 simulations 33
```
:::

:::exercise Adaptive RK4 with step doubling {hard}
Write an RK4 integrator that chooses its own step size by **step doubling**: compare one step of size `H` with two
steps of size `H / 2`; since RK4 is fourth order, the difference divided by 15 estimates the error of the two-step
result.

**Problems:** the input starts with a name:

| Name | ODE |
| --- | --- |
| `decay` | `y' = -y` |
| `steep` | `y' = -100 (y - t^2) + 2t` |
| `blowup` | `y' = y^2` |
| `riccati` | `y' = y^2 - t` |

**Input:** `name t0 y0 t1 h0 tol` (`t1 > t0`).

**Algorithm** (exactly):

```
t = t0, y = y0, h = h0
while t < t1:
    H = min(h, t1 - t)
    y1 = rk4_step(t, y, H)
    y2 = rk4_step(t + H/2, rk4_step(t, y, H/2), H/2)
    err = |y2 - y1| / 15
    if err > tol:  reject: h = H / 2, and try again
    else:          accept: y = y2 + (y2 - y1) / 15
                   t = (H == t1 - t) ? t1 : t + H
                   h = (err < tol / 64) ? 2 H : H
```

**Output:** `y(T) = Y accepted A rejected R smallest S`, where `T = t1` (`{}`), `Y` is formatted `{:.8f}`, `A` and
`R` count accepted and rejected steps, and `S` is the smallest **accepted** `H`, formatted `{:.4e}`.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>

int main() {
    std::string name;
    double t0, y0, t1, h0, tol;
    std::cin >> name >> t0 >> y0 >> t1 >> h0 >> tol;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <functional>
#include <iostream>
#include <limits>
#include <string>

using Rhs = std::function<double(double, double)>;

double rk4_step(const Rhs& f, double t, double y, double h) {
    const double k1 = f(t, y);
    const double k2 = f(t + h / 2, y + h / 2 * k1);
    const double k3 = f(t + h / 2, y + h / 2 * k2);
    const double k4 = f(t + h, y + h * k3);
    return y + h / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
}

Rhs problem(const std::string& name) {
    if (name == "decay") return [](double, double y) { return -y; };
    if (name == "steep") return [](double t, double y) { return -100 * (y - t * t) + 2 * t; };
    if (name == "blowup") return [](double, double y) { return y * y; };
    return [](double t, double y) { return y * y - t; };
}

int main() {
    std::string name;
    double t0, y0, t1, h0, tol;
    std::cin >> name >> t0 >> y0 >> t1 >> h0 >> tol;
    const Rhs f = problem(name);

    double t = t0, y = y0, h = h0;
    long accepted = 0, rejected = 0;
    double smallest = std::numeric_limits<double>::infinity();
    while (t < t1) {
        const double H = std::min(h, t1 - t);
        const double y1 = rk4_step(f, t, y, H);
        const double y2 = rk4_step(f, t + H / 2, rk4_step(f, t, y, H / 2), H / 2);
        const double err = std::abs(y2 - y1) / 15;
        if (err > tol) {
            h = H / 2;
            ++rejected;
            continue;
        }
        y = y2 + (y2 - y1) / 15;
        t = (H == t1 - t) ? t1 : t + H;
        h = err < tol / 64 ? 2 * H : H;
        ++accepted;
        smallest = std::min(smallest, H);
    }
    std::cout << std::format("y({}) = {:.8f} accepted {} rejected {} smallest {:.4e}\n", t1, y, accepted, rejected, smallest);
}
```

```hint
Clip the last step with `H = min(h, t1 - t)` and, when that clipped step is accepted, set `t = t1` exactly:
`t + (t1 - t)` is not always exactly `t1` in floating point.
```

```hint
The `blowup` problem `y' = y^2, y(0) = 1` has the solution `1 / (1 - t)`, which goes to infinity at `t = 1`. Near
the singularity the integrator should shrink its steps dramatically.
```

```stdin
decay 0 1 5 0.1 1e-8
```

```expected
y(5) = 0.00673795 accepted 43 rejected 0 smallest 1.0000e-01
```

```stdin
blowup 0 1 0.99 0.1 1e-6
```

```expected
y(0.99) = 99.99982612 accepted 55 rejected 7 smallest 1.5625e-04
```

```stdin
steep 0 1 1 0.5 1e-7
```

```expected hidden
y(1) = 0.99999999 accepted 160 rejected 9 smallest 9.7656e-04
```

```stdin
riccati 0 0.5 2 0.25 1e-10
```

```expected hidden
y(2) = -0.99571384 accepted 74 rejected 4 smallest 1.5625e-02
```

```stdin
decay 0 1 1 2 1
```

```expected hidden
y(1) = 0.36771557 accepted 1 rejected 0 smallest 1.0000e+00
```
:::

:::exercise Chain of springs {hard}
`N` equal masses (`m = 1`) sit in a line between two fixed walls, each connected to its neighbours (and the end
masses to the walls) by springs of stiffness `k`. With displacements `u_1 .. u_N` and `u_0 = u_{N+1} = 0`:

```
u_i'' = k (u_{i-1} - 2 u_i + u_{i+1})
E = sum of v_i^2 / 2  +  k/2 * sum over i = 0..N of (u_{i+1} - u_i)^2
```

Initially every mass is at rest and only the **first** one is displaced, by `A`. A wave travels down the chain.

Integrate with velocity Verlet (all masses together: half kick for all, drift for all, recompute all
accelerations, half kick for all) with step `h` for `n` steps.

**Input:** `N k A h n`.
**Output:**

```
arrival T
energy drift D
final U1 U2 ... UN
```

- `T` is the time `step * h` (`{:.3f}`) of the first step after which `|u_N| >= A / 4`, or `arrival never`;
- `D` is the maximum of `|E - E0|` over all steps, divided by `E0` (`{:.3e}`);
- the final displacements, each `{:.4f}`, separated by single spaces.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int N;
    double k, A, h;
    long n;
    std::cin >> N >> k >> A >> h >> n;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <format>
#include <iostream>
#include <vector>

class SpringChain {
public:
    SpringChain(std::size_t n, double k) : u_(n, 0.0), v_(n, 0.0), a_(n, 0.0), k_(k) {}

    std::vector<double>& displacement() { return u_; }

    void compute_accelerations() {
        const std::size_t n = u_.size();
        for (std::size_t i = 0; i < n; ++i) {
            const double left = i > 0 ? u_[i - 1] : 0.0;
            const double right = i + 1 < n ? u_[i + 1] : 0.0;
            a_[i] = k_ * (left - 2 * u_[i] + right);
        }
    }

    void verlet_step(double h) {
        for (std::size_t i = 0; i < u_.size(); ++i) v_[i] += h / 2 * a_[i];
        for (std::size_t i = 0; i < u_.size(); ++i) u_[i] += h * v_[i];
        compute_accelerations();
        for (std::size_t i = 0; i < u_.size(); ++i) v_[i] += h / 2 * a_[i];
    }

    double energy() const {
        double kinetic = 0, potential = 0;
        double previous = 0;                       // the left wall
        for (std::size_t i = 0; i < u_.size(); ++i) {
            kinetic += v_[i] * v_[i] / 2;
            potential += (u_[i] - previous) * (u_[i] - previous);
            previous = u_[i];
        }
        potential += previous * previous;          // spring to the right wall
        return kinetic + k_ / 2 * potential;
    }

private:
    std::vector<double> u_, v_, a_;
    double k_;
};

int main() {
    int N;
    double k, A, h;
    long n;
    std::cin >> N >> k >> A >> h >> n;
    SpringChain chain(static_cast<std::size_t>(N), k);
    chain.displacement()[0] = A;
    chain.compute_accelerations();
    const double e0 = chain.energy();

    long arrival = -1;
    double drift = 0;
    for (long step = 1; step <= n; ++step) {
        chain.verlet_step(h);
        drift = std::max(drift, std::abs(chain.energy() - e0));
        if (arrival < 0 && std::abs(chain.displacement().back()) >= A / 4) arrival = step;
    }
    if (arrival < 0) std::cout << "arrival never\n";
    else std::cout << std::format("arrival {:.3f}\n", static_cast<double>(arrival) * h);
    std::cout << std::format("energy drift {:.3e}\n", drift / e0);
    std::cout << "final";
    for (double u : chain.displacement()) std::cout << std::format(" {:.4f}", u);
    std::cout << '\n';
}
```

```hint
Keep three vectors (displacements, velocities, accelerations). Each phase of the Verlet step must finish for
**all** masses before the next one starts; in particular, recompute every acceleration only after every
position has moved.
```

```hint
The potential energy has `N + 1` springs: wall to mass 1, mass `i` to mass `i + 1`, and mass `N` to the wall.
```

```stdin
1 1 1 0.01 314
```

```expected
arrival 0.010
energy drift 5.000e-05
final -0.2684
```

```stdin
5 1 1 0.01 2000
```

```expected
arrival 4.470
energy drift 5.949e-05
final -0.4811 0.1793 0.3319 -0.5229 -0.1869
```

```stdin
10 4 0.5 0.005 2000
```

```expected hidden
arrival 5.640
energy drift 5.949e-05
final -0.0269 -0.0829 0.0130 0.0454 0.1780 0.0838 -0.1888 -0.0020 0.0545 0.0104
```

```stdin
3 100 2 0.001 5
```

```expected hidden
arrival never
energy drift 4.364e-07
final 1.9950 0.0025 0.0000
```

```stdin
20 1 1 0.1 1000
```

```expected hidden
arrival 22.000
energy drift 5.939e-03
final 0.0031 0.2505 -0.1189 -0.2294 -0.0188 0.0711 0.2445 0.1472 -0.2011 -0.2067 0.0221 0.0570 -0.2813 0.0088 0.2463 -0.0894 0.0465 0.0113 0.1222 -0.0880
```
:::
