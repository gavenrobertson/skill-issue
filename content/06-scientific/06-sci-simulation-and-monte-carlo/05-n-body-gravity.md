---
title: N-Body Gravity
summary: Simulate stars and planets with direct O(n^2) force summation, tame close encounters with softening, integrate with the symplectic leapfrog scheme, and use the total energy as a built-in correctness check.
---

## The model

`n` point masses attract each other with Newton's law of gravitation. Body `i` at position `r_i` feels the
acceleration

```
a_i = G * sum over j != i of  m_j * (r_j - r_i) / |r_j - r_i|^3
```

(the vector `r_j - r_i` divided by `|r_j - r_i|^3` is the unit direction divided by the squared distance).
Simulations usually pick units with `G = 1`. Everything below is in 2-D to keep the code short; 3-D adds one
coordinate and changes nothing else.

Computing all accelerations directly costs `n(n - 1)` pair interactions: **O(n^2) per time step**. That's
fine for thousands of bodies; for millions, tree codes (Barnes-Hut, `O(n log n)`) and the fast multipole
method (`O(n)`) approximate the far field. Direct summation is still what they're tested against.

## Softening

When two bodies pass very close, `1 / |r|^2` becomes huge, the time step is far too large to follow the
encounter, and the bodies are flung apart with unphysical energy. N-body codes **soften** the force by
adding a small length `eps`:

```
a_i = G * sum over j != i of  m_j * (r_j - r_i) / (|r_j - r_i|^2 + eps^2)^(3/2)
```

For distances much larger than `eps` nothing changes; at distance zero the force is zero instead of
infinite. Physically, each point mass becomes a fuzzy ball (a Plummer sphere) of size about `eps`. The
matching potential energy of a pair is `-G m_i m_j / sqrt(|r_j - r_i|^2 + eps^2)`.

```cpp
struct Bodies {                     // structure of arrays: each quantity contiguous
    std::vector<double> x, y, vx, vy, m;
};

void accelerations(const Bodies& b, double eps2, std::vector<double>& ax, std::vector<double>& ay) {
    const std::size_t n = b.m.size();
    for (std::size_t i = 0; i < n; ++i) {
        double sx = 0, sy = 0;
        for (std::size_t j = 0; j < n; ++j) {
            if (j == i) continue;
            const double dx = b.x[j] - b.x[i], dy = b.y[j] - b.y[i];
            const double d2 = dx * dx + dy * dy + eps2;
            const double inv = 1.0 / (d2 * std::sqrt(d2));      // 1 / d2^(3/2)
            sx += b.m[j] * dx * inv;
            sy += b.m[j] * dy * inv;
        }
        ax[i] = sx;
        ay[i] = sy;
    }
}
```

> **Note:** Newton's third law says the force of `j` on `i` is minus the force of `i` on `j`, so a loop
> over pairs `i < j` can compute each interaction once and apply it to both bodies, halving the work. It
> also **changes the order** in which each body's sum is accumulated, so the results differ in the last
> bits. Both are correct; just don't expect bit-identical output between the two versions.

`d2 * std::sqrt(d2)` instead of `std::pow(d2, 1.5)` is a classic optimization: `pow` is a general (slow)
function, while `sqrt` is a single hardware instruction and correctly rounded.

## Leapfrog integration

The ODEs module introduced velocity Verlet. In N-body codes it's usually written as **kick-drift-kick
leapfrog**:

```
a = accelerations(x)
each step:
    v += (dt / 2) * a        kick
    x += dt * v              drift
    a = accelerations(x)
    v += (dt / 2) * a        kick
```

One force evaluation per step (the last `a` is reused by the next step's first kick). Leapfrog is
**symplectic** and time-reversible: it doesn't conserve energy exactly, but the energy error stays
**bounded** and oscillates, instead of drifting away. Explicit Euler, by contrast, pumps energy into a
planetary orbit every step until the planet spirals out.

## Energy as a test

The total energy

```
E = sum_i (1/2) m_i |v_i|^2  -  G * sum over pairs i < j of m_i m_j / sqrt(|r_i - r_j|^2 + eps^2)
```

is conserved by the exact dynamics. Tracking the **relative energy error** `|E(t) - E(0)| / |E(0)|` is the
standard sanity check of an N-body code: a sign error in the force, a missing factor of `1/2` or a time step
that's too large shows up immediately.

```cpp run
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

struct Bodies {
    std::vector<double> x, y, vx, vy, m;
};

void accelerations(const Bodies& b, std::vector<double>& ax, std::vector<double>& ay) {
    for (std::size_t i = 0; i < b.m.size(); ++i) {
        double sx = 0, sy = 0;
        for (std::size_t j = 0; j < b.m.size(); ++j) {
            if (j == i) continue;
            const double dx = b.x[j] - b.x[i], dy = b.y[j] - b.y[i];
            const double d2 = dx * dx + dy * dy;
            const double inv = 1.0 / (d2 * std::sqrt(d2));
            sx += b.m[j] * dx * inv;
            sy += b.m[j] * dy * inv;
        }
        ax[i] = sx;
        ay[i] = sy;
    }
}

double energy(const Bodies& b) {
    double e = 0;
    for (std::size_t i = 0; i < b.m.size(); ++i) {
        e += 0.5 * b.m[i] * (b.vx[i] * b.vx[i] + b.vy[i] * b.vy[i]);
        for (std::size_t j = i + 1; j < b.m.size(); ++j)
            e -= b.m[i] * b.m[j] / std::hypot(b.x[i] - b.x[j], b.y[i] - b.y[j]);
    }
    return e;
}

// A light planet on a circular orbit of radius 1 around a heavy star (G = 1).
Bodies star_and_planet() { return {{0, 1}, {0, 0}, {0, 0}, {0, 1}, {1, 1e-6}}; }

int main() {
    const double dt = 0.01;
    const int steps = 6283;                        // about 10 orbits (period 2 pi)
    std::cout << std::scientific << std::setprecision(1);

    Bodies euler = star_and_planet();
    const double e0 = energy(euler);
    std::vector<double> ax(2), ay(2);
    for (int s = 0; s < steps; ++s) {              // explicit Euler: x and v from the old state
        accelerations(euler, ax, ay);
        for (std::size_t i = 0; i < 2; ++i) {
            euler.x[i] += dt * euler.vx[i];
            euler.y[i] += dt * euler.vy[i];
            euler.vx[i] += dt * ax[i];
            euler.vy[i] += dt * ay[i];
        }
    }
    std::cout << "Euler:    relative energy error " << std::fabs((energy(euler) - e0) / e0) << '\n';

    Bodies leap = star_and_planet();
    accelerations(leap, ax, ay);
    for (int s = 0; s < steps; ++s) {              // kick-drift-kick leapfrog
        for (std::size_t i = 0; i < 2; ++i) {
            leap.vx[i] += 0.5 * dt * ax[i];
            leap.vy[i] += 0.5 * dt * ay[i];
            leap.x[i] += dt * leap.vx[i];
            leap.y[i] += dt * leap.vy[i];
        }
        accelerations(leap, ax, ay);
        for (std::size_t i = 0; i < 2; ++i) {
            leap.vx[i] += 0.5 * dt * ax[i];
            leap.vy[i] += 0.5 * dt * ay[i];
        }
    }
    std::cout << "Leapfrog: relative energy error " << std::fabs((energy(leap) - e0) / e0) << '\n';
}
```

```output
Euler:    relative energy error 4.1e-01
Leapfrog: relative energy error 1.3e-14
```

Same cost per step, yet leapfrog's energy error is many orders of magnitude smaller, and it stays small no
matter how many orbits you run.

:::quiz
Doubling the number of bodies in a direct-summation N-body code makes each time step about how much slower?

- [ ] 2 times
- [x] 4 times
- [ ] 8 times
- [ ] It depends only on the time step.

Every body interacts with every other body, so the work per step is proportional to `n^2`: `(2n)^2 = 4n^2`.
:::

:::quiz
What does softening (`|r|^2 + eps^2` in the denominator) change?

- [ ] It makes the code `O(n log n)`.
- [x] It caps the force at short distances, so close encounters don't produce huge, badly integrated kicks.
- [ ] It makes energy exactly conserved.
- [ ] Nothing for bodies that are far apart, and it also makes the force between them stronger.

At distances much larger than `eps` the force is essentially unchanged; at small distances it stays finite.
The price is that very close encounters are no longer physically accurate.
:::

:::exercise Gravitational accelerations {easy}
Compute the softened gravitational acceleration of every body (`G = 1`, 2-D) by direct summation:
`a_i = sum over j != i of m_j (r_j - r_i) / (|r_j - r_i|^2 + eps^2)^(3/2)`.

**Input:** `n eps` (`1 <= n <= 500`), then `n` lines `x y m`.
**Output:** `n` lines `ax ay`, with 4 digits after the decimal point; print `0.0000` for any value whose
absolute value is below `0.00005` (never `-0.0000`).

```cpp starter
#include <cmath>
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    double eps;
    std::cin >> n >> eps;
}
```

```cpp solution
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

double clean(double v) { return std::fabs(v) < 0.00005 ? 0.0 : v; }

int main() {
    std::size_t n;
    double eps;
    std::cin >> n >> eps;
    std::vector<double> x(n), y(n), m(n);
    for (std::size_t i = 0; i < n; ++i) std::cin >> x[i] >> y[i] >> m[i];
    const double eps2 = eps * eps;
    std::cout << std::fixed << std::setprecision(4);
    for (std::size_t i = 0; i < n; ++i) {
        double ax = 0, ay = 0;
        for (std::size_t j = 0; j < n; ++j) {
            if (j == i) continue;
            const double dx = x[j] - x[i], dy = y[j] - y[i];
            const double d2 = dx * dx + dy * dy + eps2;
            const double inv = 1.0 / (d2 * std::sqrt(d2));
            ax += m[j] * dx * inv;
            ay += m[j] * dy * inv;
        }
        std::cout << clean(ax) << ' ' << clean(ay) << '\n';
    }
}
```

```hint
The direction is `r_j - r_i` (toward the other body), and `1 / (d2 * sqrt(d2))` is `d2^(-3/2)`.
```

```hint
Symmetric configurations have accelerations that are mathematically zero but come out as `±1e-17`; the
cleanup rule keeps those from printing as `-0.0000`.
```

```stdin
2 0
0 0 1
1 0 1
```

```expected
1.0000 0.0000
-1.0000 0.0000
```

```stdin
3 0.1
-1 0 2
1 0 2
0 1 1
```

```expected
0.8490 0.3509
-0.8490 0.3509
0.0000 -1.4037
```

```stdin
1 0.5
3 4 10
```

```expected hidden
0.0000 0.0000
```

```stdin
2 1
0 0 5
0 0 3
```

```expected hidden
0.0000 0.0000
0.0000 0.0000
```

```stdin
4 0.05
0.5 0.5 1
-0.5 0.5 2
-0.5 -0.5 3
0.5 -0.5 4
```

```expected hidden
-3.0512 -5.0437
2.4078 -4.4004
4.3379 2.3454
-3.6946 1.7020
```
:::

:::exercise Total energy {medium}
Compute the kinetic, potential and total energy of a 2-D system (`G = 1`) with softening `eps`:
`K = sum (1/2) m |v|^2`, `U = -sum over pairs i < j of m_i m_j / sqrt(|r_i - r_j|^2 + eps^2)`, `E = K + U`.

**Input:** `n eps` (`1 <= n <= 2000`), then `n` lines `x y vx vy m`.
**Output:** three lines `K ...`, `U ...`, `E ...` with 6 digits after the decimal point.

```cpp starter
#include <cmath>
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    double eps;
    std::cin >> n >> eps;
}
```

```cpp solution
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    double eps;
    std::cin >> n >> eps;
    std::vector<double> x(n), y(n), vx(n), vy(n), m(n);
    for (std::size_t i = 0; i < n; ++i) std::cin >> x[i] >> y[i] >> vx[i] >> vy[i] >> m[i];
    const double eps2 = eps * eps;
    double kinetic = 0, potential = 0;
    for (std::size_t i = 0; i < n; ++i) {
        kinetic += 0.5 * m[i] * (vx[i] * vx[i] + vy[i] * vy[i]);
        for (std::size_t j = i + 1; j < n; ++j) {
            const double dx = x[i] - x[j], dy = y[i] - y[j];
            potential -= m[i] * m[j] / std::sqrt(dx * dx + dy * dy + eps2);
        }
    }
    std::cout << std::fixed << std::setprecision(6);
    std::cout << "K " << kinetic << "\nU " << potential << "\nE " << kinetic + potential << '\n';
}
```

```hint
Loop over pairs with `j` starting at `i + 1`, so each pair's potential energy is counted once.
```

```hint
With `eps = 0`, two bodies at the same position would give an infinite potential; the tests with
coincident bodies always have `eps > 0`.
```

```stdin
2 0
0 0 0 0 1
1 0 0 1 0.25
```

```expected
K 0.125000
U -0.250000
E -0.125000
```

```stdin
3 0.1
-1 0 0 -0.5 2
1 0 0 0.5 2
0 1 0.3 0 1
```

```expected
K 0.545000
U -4.818887
E -4.273887
```

```stdin
1 0
5 5 3 4 2
```

```expected hidden
K 25.000000
U 0.000000
E 25.000000
```

```stdin
2 0.5
1 1 0 0 2
1 1 0 0 3
```

```expected hidden
K 0.000000
U -12.000000
E -12.000000
```
:::

:::exercise Leapfrog N-body {medium}
Integrate a 2-D N-body system (`G = 1`, softening `eps`) for `S` steps of kick-drift-kick leapfrog, exactly
as in the lesson (compute the accelerations once before the first step; each step kicks, drifts,
recomputes the accelerations and kicks again).

**Input:** `n eps dt S` (`1 <= n <= 50`, `0 <= S <= 5000`), then `n` lines `x y vx vy m`.
**Output:** `n` lines with the final `x y` of each body (4 digits after the decimal point, no `-0.0000`),
then `drift D`, the relative energy error `|E_final - E_initial| / |E_initial|` in scientific notation with 2
significant digits (`std::scientific`, `std::setprecision(1)`). The tests guarantee `E_initial != 0`.

```cpp starter
#include <cmath>
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    double eps, dt;
    int steps;
    std::cin >> n >> eps >> dt >> steps;
}
```

```cpp solution
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

struct Bodies {
    std::vector<double> x, y, vx, vy, m;
};

void accelerations(const Bodies& b, double eps2, std::vector<double>& ax, std::vector<double>& ay) {
    const std::size_t n = b.m.size();
    for (std::size_t i = 0; i < n; ++i) {
        double sx = 0, sy = 0;
        for (std::size_t j = 0; j < n; ++j) {
            if (j == i) continue;
            const double dx = b.x[j] - b.x[i], dy = b.y[j] - b.y[i];
            const double d2 = dx * dx + dy * dy + eps2;
            const double inv = 1.0 / (d2 * std::sqrt(d2));
            sx += b.m[j] * dx * inv;
            sy += b.m[j] * dy * inv;
        }
        ax[i] = sx;
        ay[i] = sy;
    }
}

double energy(const Bodies& b, double eps2) {
    double e = 0;
    for (std::size_t i = 0; i < b.m.size(); ++i) {
        e += 0.5 * b.m[i] * (b.vx[i] * b.vx[i] + b.vy[i] * b.vy[i]);
        for (std::size_t j = i + 1; j < b.m.size(); ++j) {
            const double dx = b.x[i] - b.x[j], dy = b.y[i] - b.y[j];
            e -= b.m[i] * b.m[j] / std::sqrt(dx * dx + dy * dy + eps2);
        }
    }
    return e;
}

double clean(double v) { return std::fabs(v) < 0.00005 ? 0.0 : v; }

int main() {
    std::size_t n;
    double eps, dt;
    int steps;
    std::cin >> n >> eps >> dt >> steps;
    Bodies b{std::vector<double>(n), std::vector<double>(n), std::vector<double>(n), std::vector<double>(n), std::vector<double>(n)};
    for (std::size_t i = 0; i < n; ++i) std::cin >> b.x[i] >> b.y[i] >> b.vx[i] >> b.vy[i] >> b.m[i];
    const double eps2 = eps * eps;
    const double e0 = energy(b, eps2);
    std::vector<double> ax(n), ay(n);
    accelerations(b, eps2, ax, ay);
    for (int s = 0; s < steps; ++s) {
        for (std::size_t i = 0; i < n; ++i) {
            b.vx[i] += 0.5 * dt * ax[i];
            b.vy[i] += 0.5 * dt * ay[i];
            b.x[i] += dt * b.vx[i];
            b.y[i] += dt * b.vy[i];
        }
        accelerations(b, eps2, ax, ay);
        for (std::size_t i = 0; i < n; ++i) {
            b.vx[i] += 0.5 * dt * ax[i];
            b.vy[i] += 0.5 * dt * ay[i];
        }
    }
    std::cout << std::fixed << std::setprecision(4);
    for (std::size_t i = 0; i < n; ++i) std::cout << clean(b.x[i]) << ' ' << clean(b.y[i]) << '\n';
    std::cout << "drift " << std::scientific << std::setprecision(1) << std::fabs((energy(b, eps2) - e0) / e0) << '\n';
}
```

```hint
All bodies must drift before **any** acceleration is recomputed: finish the kick-and-drift loop over all
bodies, then call the force routine once.
```

```hint
The relative error compares energies before the first step and after the last, both with the same softening.
```

```stdin
2 0 0.05 40
0 0 0 0 1
1 0 0 1 0.001
```

```expected
0.0014 0.0011
-0.4160 0.9092
drift 6.6e-07
```

```stdin
3 0.05 0.001 2000
-1 0 0 -0.4 1
1 0 0 0.4 1
0 0.5 0.6 0 0.5
```

```expected
-0.0188 0.0277
0.1707 -0.3933
0.8962 1.2311
drift 7.4e-06
```

```stdin
2 0.1 0.01 300
-1 0 0 0 1
1 0 0 0 1
```

```expected hidden
0.6939 0.0000
-0.6939 0.0000
drift 1.5e-02
```

```stdin
2 0 0.01 0
0 0 0 0 1
2 0 0 0.5 1
```

```expected hidden
0.0000 0.0000
2.0000 0.0000
drift 0.0e+00
```
:::
