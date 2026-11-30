---
title: "Simulation & Monte Carlo: Challenges"
summary: Hard simulation problems with exactly specified randomness, from a reproducible Monte Carlo area estimate and Game of Life on a torus with cycle detection to a 2-D heat solver, orbital periods from an N-body run, and diffusion-limited aggregation.
---

Every problem here is a complete simulation with an exact specification. When randomness is involved, the
problem says precisely which numbers to draw and in which order, using **the course PRNG**. Copy it from the
lesson (or from here) and don't change a character:

```cpp
std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {   // xoshiro256**, seeded with 4 consecutive splitmix64 outputs
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    double uniform01() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};
```

Decimal outputs are rounded far more coarsely than the rounding error of a correct program, and a value that
would print as `-0.00...` must be printed without the minus sign.

## Warm-up: predict the output

:::quiz
`Rng rng(1);` is the course PRNG. Which statements print the same numbers with every conforming C++17 compiler?

```cpp
std::cout << rng.next() << ' ' << rng.next() << '\n';     // (A)
print_pair(rng.next(), rng.next());                         // (B)  void print_pair(std::uint64_t, std::uint64_t)
const auto a = rng.next(); const auto b = rng.next();       // (C)
```

- [ ] Only (B)
- [x] (A) and (C)
- [ ] All three
- [ ] Only (C)

Since C++17, the operands of `<<` are evaluated left to right, so (A) is well defined. The order in which
**function arguments** are evaluated is still unspecified, so in (B) the first parameter may receive the
second draw (GCC typically evaluates right to left!). Separate statements, as in (C), are always safe.
:::

:::quiz
A Game of Life on a torus with 5 columns computes the left neighbor's column as `(c - 1) % 5`. What does that
give for `c = 0`?

- [ ] `4`
- [x] `-1`, an out-of-bounds index
- [ ] `0`
- [ ] It doesn't compile for `int`.

In C++, `%` truncates toward zero, so `-1 % 5 == -1`. Write `(c - 1 + 5) % 5` (or `(c + cols - 1) % cols`)
to keep the operand non-negative.
:::

## Problems

:::exercise Area of a union of circles {hard}
Estimate the area covered by a union of `k` circles with Monte Carlo, reproducibly.

The sampling box is the bounding box of all circles: `xmin = min(cx - r)`, `xmax = max(cx + r)`, and the
same for `y`. For each of the `N` samples draw `u1 = uniform01()` and then `u2 = uniform01()` and set
`x = xmin + (xmax - xmin) * u1`, `y = ymin + (ymax - ymin) * u2`. A sample is a **hit** if
`(x - cx)^2 + (y - cy)^2 < r^2` for at least one circle.

With `p = hits / N` and box area `B`, the estimate is `B * p` and its standard error is
`B * sqrt(p * (1 - p) / N)`.

**Input:** `seed N k` (`1 <= N <= 10^6`, `1 <= k <= 10`), then `k` lines `cx cy r` (`r > 0`).
**Output:** three lines: `hits H`, `area A` and `stderr S`, the last two with 4 digits after the decimal point.

```cpp starter
#include <iostream>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <bit>
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    double uniform01() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }

private:
    std::uint64_t s_[4];
};

struct Circle { double x, y, r; };

int main() {
    std::uint64_t seed;
    long long n;
    std::size_t k;
    std::cin >> seed >> n >> k;
    std::vector<Circle> circles(k);
    for (auto& c : circles) std::cin >> c.x >> c.y >> c.r;
    double xmin = circles[0].x - circles[0].r, xmax = circles[0].x + circles[0].r;
    double ymin = circles[0].y - circles[0].r, ymax = circles[0].y + circles[0].r;
    for (const auto& c : circles) {
        xmin = std::min(xmin, c.x - c.r);
        xmax = std::max(xmax, c.x + c.r);
        ymin = std::min(ymin, c.y - c.r);
        ymax = std::max(ymax, c.y + c.r);
    }
    Rng rng(seed);
    long long hits = 0;
    for (long long i = 0; i < n; ++i) {
        const double x = xmin + (xmax - xmin) * rng.uniform01();
        const double y = ymin + (ymax - ymin) * rng.uniform01();
        for (const auto& c : circles) {
            const double dx = x - c.x, dy = y - c.y;
            if (dx * dx + dy * dy < c.r * c.r) {
                ++hits;
                break;
            }
        }
    }
    const double box = (xmax - xmin) * (ymax - ymin);
    const double p = static_cast<double>(hits) / static_cast<double>(n);
    std::cout << "hits " << hits << '\n' << std::fixed << std::setprecision(4);
    std::cout << "area " << box * p << "\nstderr " << box * std::sqrt(p * (1 - p) / static_cast<double>(n)) << '\n';
}
```

```hint
Draw both coordinates **before** testing any circle, and stop testing at the first circle that contains
the point: a point inside two circles is still one hit, and skipping draws is not an option.
```

```hint
When `p` is `0` or `1` the standard error is `0`, which is honest: Monte Carlo can't see what it never
sampled. That's why the box should be as tight as possible.
```

```stdin
2024 100000 1
0 0 1
```

```expected
hits 78553
area 3.1421
stderr 0.0052
```

```stdin
7 200000 3
0 0 1
1 0 1
0.5 0.8 0.6
```

```expected
hits 150775
area 5.4279
stderr 0.0069
```

```stdin
1 1 1
5 5 2
```

```expected hidden
hits 1
area 16.0000
stderr 0.0000
```

```stdin
99 500000 2
0 0 2
0.5 0 0.5
```

```expected hidden
hits 392742
area 12.5677
stderr 0.0093
```

```stdin
3 300000 2
-10 0 1
10 0 1
```

```expected hidden
hits 42543
area 6.2396
stderr 0.0280
```
:::

:::exercise Game of Life on a torus {hard}
Run Conway's Game of Life (B3/S23) on an `R x C` **torus** for `N` generations, where `N` can be as large as
`10^9`.

Neighbors are the 8 positions `(r + dr, c + dc)` with `dr, dc` in `{-1, 0, 1}` (not both zero), wrapped
modulo `R` and `C`. On a grid with fewer than 3 rows or columns, several of these positions are the same
cell, possibly the cell itself, and each position counts separately. (On a `1 x 1` torus a live cell has 8
live neighbors.)

A torus has finitely many states, so the evolution eventually repeats. Detect the first repeated grid,
then jump ahead instead of simulating all `N` generations. The inputs repeat within 5000 generations.

**Input:** `R C N` (`1 <= R, C`, `R * C <= 400`, `0 <= N <= 10^9`), then `R` lines of `C` characters (`#` alive, `.` dead).
**Output:** the grid after `N` generations, then `alive K`.

```cpp starter
#include <iostream>

int main() {
}
```

```cpp solution
#include <iostream>
#include <string>
#include <unordered_map>
#include <vector>

using Grid = std::vector<std::string>;

Grid step(const Grid& g) {
    const int rows = static_cast<int>(g.size()), cols = static_cast<int>(g[0].size());
    Grid next = g;
    for (int r = 0; r < rows; ++r)
        for (int c = 0; c < cols; ++c) {
            int count = 0;
            for (int dr = -1; dr <= 1; ++dr)
                for (int dc = -1; dc <= 1; ++dc) {
                    if (dr == 0 && dc == 0) continue;
                    const int nr = ((r + dr) % rows + rows) % rows, nc = ((c + dc) % cols + cols) % cols;
                    count += g[static_cast<std::size_t>(nr)][static_cast<std::size_t>(nc)] == '#';
                }
            const bool live = g[static_cast<std::size_t>(r)][static_cast<std::size_t>(c)] == '#';
            next[static_cast<std::size_t>(r)][static_cast<std::size_t>(c)] = (count == 3 || (live && count == 2)) ? '#' : '.';
        }
    return next;
}

std::string key(const Grid& g) {
    std::string k;
    for (const auto& row : g) k += row;
    return k;
}

int main() {
    int rows, cols;
    long long n;
    std::cin >> rows >> cols >> n;
    Grid grid(static_cast<std::size_t>(rows));
    for (auto& line : grid) std::cin >> line;

    std::vector<Grid> history{grid};
    std::unordered_map<std::string, long long> seen{{key(grid), 0}};
    Grid result = grid;
    for (long long gen = 1; gen <= n; ++gen) {
        Grid next = step(history.back());
        const auto it = seen.find(key(next));
        if (it != seen.end()) {                    // generation gen equals generation it->second
            const long long start = it->second, period = gen - start;
            result = history[static_cast<std::size_t>(start + (n - start) % period)];
            break;
        }
        seen.emplace(key(next), gen);
        history.push_back(std::move(next));
        if (gen == n) result = history.back();
    }
    int alive = 0;
    for (const auto& line : result) {
        std::cout << line << '\n';
        for (char ch : line) alive += ch == '#';
    }
    std::cout << "alive " << alive << '\n';
}
```

```hint
Store every grid you've seen with the generation where it first appeared (an `std::unordered_map` keyed by
the grid flattened into a string). When generation `g` equals an earlier generation `s`, the sequence is
periodic from `s` on with period `p = g - s`, so generation `N` equals generation `s + (N - s) % p`.
```

```hint
Wrap with `((r + dr) % R + R) % R`. On a `1 x 1` torus every neighbor position is the cell itself; on a
`1 x C` torus the positions above and below are in the same row.
```

```hint
Don't forget `N = 0` (print the input) and an `N` smaller than the point where the repetition is found.
```

```stdin
5 5 4
.....
..#..
..#..
..#..
.....
```

```expected
.....
..#..
..#..
..#..
.....
alive 3
```

```stdin
8 8 1000000007
.#......
..#.....
###.....
........
........
........
........
........
```

```expected
........
........
..#.....
...##...
..##....
........
........
........
alive 5
```

```stdin
1 1 1
#
```

```expected hidden
.
alive 0
```

```stdin
1 6 5
.###..
```

```expected hidden
......
alive 0
```

```stdin
20 20 1000000000
....................
....................
....................
....................
....................
....................
....................
....................
.........##.........
........##..........
.........#..........
....................
....................
....................
....................
....................
....................
....................
....................
....................
```

```expected hidden
....................
....................
....................
....................
...................#
#.................#.
.#................#.
#..................#
....................
....................
....................
....................
....................
....................
....................
....................
....................
....................
....................
....................
alive 7
```

```stdin
3 4 0
#..#
.##.
....
```

```expected hidden
#..#
.##.
....
alive 4
```
:::

:::exercise Heat on a plate {hard}
Simulate heat diffusion on a rectangular plate with the explicit 2-D finite-difference scheme. The plate is
an `R x C` grid with spacing `h`; the cells on the outer border are held at their initial values (Dirichlet
boundary), the interior cells evolve as

```
u_new(i, j) = u(i, j) + r * (u(i-1, j) + u(i+1, j) + u(i, j-1) + u(i, j+1) - 4 u(i, j)),    r = alpha * dt / h^2
```

with all new values computed from the previous step. The scheme is stable only if `r <= 1/4`.

**Input:** `R C alpha h dt S` (`1 <= R, C <= 60`, `0 <= S <= 2000`), then `R` rows of `C` numbers (the initial temperatures).
**Output:** if `r > 0.25`, the single line `unstable r=R` (4 digits after the decimal point). Otherwise
`r=R` (4 digits), then the grid after `S` steps with 2 digits after the decimal point, then `heat Q`, the sum of
the **interior** temperatures with 3 digits after the decimal point (`0.000` if there is no interior).

```cpp starter
#include <iostream>

int main() {
}
```

```cpp solution
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

double clean(double v, double half_unit) { return std::fabs(v) < half_unit ? 0.0 : v; }

int main() {
    int rows, cols, steps;
    double alpha, h, dt;
    std::cin >> rows >> cols >> alpha >> h >> dt >> steps;
    std::vector<double> u(static_cast<std::size_t>(rows * cols));
    for (auto& v : u) std::cin >> v;
    const double r = alpha * dt / (h * h);
    std::cout << std::fixed << std::setprecision(4);
    if (r > 0.25) {
        std::cout << "unstable r=" << r << '\n';
        return 0;
    }
    auto idx = [cols](int i, int j) { return static_cast<std::size_t>(i * cols + j); };
    std::vector<double> next = u;
    for (int s = 0; s < steps; ++s) {
        for (int i = 1; i + 1 < rows; ++i)
            for (int j = 1; j + 1 < cols; ++j)
                next[idx(i, j)] = u[idx(i, j)] + r * (u[idx(i - 1, j)] + u[idx(i + 1, j)] + u[idx(i, j - 1)] +
                                                      u[idx(i, j + 1)] - 4 * u[idx(i, j)]);
        u.swap(next);
    }
    std::cout << "r=" << r << '\n' << std::setprecision(2);
    double heat = 0;
    for (int i = 0; i < rows; ++i) {
        for (int j = 0; j < cols; ++j) {
            std::cout << (j ? " " : "") << clean(u[idx(i, j)], 0.005);
            if (i > 0 && j > 0 && i + 1 < rows && j + 1 < cols) heat += u[idx(i, j)];
        }
        std::cout << '\n';
    }
    std::cout << "heat " << std::setprecision(3) << clean(heat, 0.0005) << '\n';
}
```

```hint
Copy the whole grid into the second buffer once at the start: the border values then live in both buffers
and never need to be rewritten.
```

```hint
Grids with `R <= 2` or `C <= 2` have no interior: nothing changes, and the heat is `0.000`.
```

```stdin
5 5 1 1 0.2 10
100 100 100 100 100
0 0 0 0 0
0 0 0 0 0
0 0 0 0 0
0 0 0 0 0
```

```expected
r=0.2000
100.00 100.00 100.00 100.00 100.00
0.00 41.58 50.88 41.58 0.00
0.00 16.97 22.48 16.97 0.00
0.00 5.89 8.05 5.89 0.00
0.00 0.00 0.00 0.00 0.00
heat 210.294
```

```stdin
3 3 1 0.1 0.003 5
0 0 0
0 50 0
0 0 0
```

```expected
unstable r=0.3000
```

```stdin
4 4 2 0.5 0.03125 3
10 10 10 10
10 0 0 10
10 0 0 10
10 10 10 10
```

```expected hidden
r=0.2500
10.00 10.00 10.00 10.00
10.00 8.75 8.75 10.00
10.00 8.75 8.75 10.00
10.00 10.00 10.00 10.00
heat 35.000
```

```stdin
2 3 1 1 0.1 100
1 2 3
4 5 6
```

```expected hidden
r=0.1000
1.00 2.00 3.00
4.00 5.00 6.00
heat 0.000
```

```stdin
6 7 0.5 1 0.4 500
0 0 0 0 0 0 0
0 0 0 0 0 0 0
80 0 0 0 0 0 -40
80 0 0 0 0 0 -40
0 0 0 0 0 0 0
0 0 0 0 0 0 0
```

```expected hidden
r=0.2000
0.00 0.00 0.00 0.00 0.00 0.00 0.00
0.00 10.70 7.28 2.60 -1.56 -4.46 0.00
80.00 35.51 15.82 4.68 -4.39 -16.28 -40.00
80.00 35.51 15.82 4.68 -4.39 -16.28 -40.00
0.00 10.70 7.28 2.60 -1.56 -4.46 0.00
0.00 0.00 0.00 0.00 0.00 0.00 0.00
heat 99.740
```
:::

:::exercise Orbital periods {hard}
Measure the orbital periods of planets in an N-body simulation. Body `0` is the star; bodies `1 .. n-1` are
planets. Integrate the full system (`G = 1`, softening `eps`, every body attracts every other) with
kick-drift-kick leapfrog for `S` steps of size `dt`, computing accelerations once before the first step.

After each step `s` (at time `t = s * dt`), compute each planet's position **relative to the star**,
`(X, Y) = (x_i - x_0, y_i - y_0)`. The planet completes a **crossing** in step `s` if `Y_prev < 0`,
`Y >= 0` and `X > 0` (it passed the positive x-axis counterclockwise), where `Y_prev` is the value after the
previous step (or the initial value for `s = 1`). The crossing time is interpolated linearly:
`t_c = (s - 1) * dt + dt * (-Y_prev) / (Y - Y_prev)`.

**Input:** `n eps dt S` (`2 <= n <= 10`, `S <= 200000`), then `n` lines `x y vx vy m`.
**Output:** for each planet `i`, one line `planet i: c crossings, period P`, where `P` is
`(t_last - t_first) / (c - 1)` with 3 digits after the decimal point; if `c < 2`, print
`planet i: c crossings, period unknown`.

```cpp starter
#include <iostream>

int main() {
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

int main() {
    std::size_t n;
    double eps, dt;
    long long steps;
    std::cin >> n >> eps >> dt >> steps;
    Bodies b{std::vector<double>(n), std::vector<double>(n), std::vector<double>(n), std::vector<double>(n), std::vector<double>(n)};
    for (std::size_t i = 0; i < n; ++i) std::cin >> b.x[i] >> b.y[i] >> b.vx[i] >> b.vy[i] >> b.m[i];
    const double eps2 = eps * eps;
    std::vector<double> ax(n), ay(n), prev_y(n);
    std::vector<std::vector<double>> crossings(n);
    for (std::size_t i = 1; i < n; ++i) prev_y[i] = b.y[i] - b.y[0];
    accelerations(b, eps2, ax, ay);
    for (long long s = 1; s <= steps; ++s) {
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
        for (std::size_t i = 1; i < n; ++i) {
            const double rx = b.x[i] - b.x[0], ry = b.y[i] - b.y[0];
            if (prev_y[i] < 0 && ry >= 0 && rx > 0)
                crossings[i].push_back(static_cast<double>(s - 1) * dt + dt * (-prev_y[i]) / (ry - prev_y[i]));
            prev_y[i] = ry;
        }
    }
    std::cout << std::fixed << std::setprecision(3);
    for (std::size_t i = 1; i < n; ++i) {
        const auto& c = crossings[i];
        std::cout << "planet " << i << ": " << c.size() << " crossings, period ";
        if (c.size() < 2) std::cout << "unknown\n";
        else std::cout << (c.back() - c.front()) / static_cast<double>(c.size() - 1) << '\n';
    }
}
```

```hint
Reuse your leapfrog from the lesson. The crossing test runs after the second kick, on positions relative to
the star (which wobbles a little, because the planets pull on it too).
```

```hint
Keep the previous relative `Y` of every planet. The initial value counts as "previous" for the first step.
```

```hint
Averaging between the first and last crossing, `(t_last - t_first) / (c - 1)`, cancels the unknown phase
at which the planet started.
```

```stdin
2 0 0.001 20000
0 0 0 0 1
1 0 0 1 0.000001
```

```expected
planet 1: 3 crossings, period 6.283
```

```stdin
3 0 0.002 40000
0 0 0 0 1
1 0 0 1 0.000001
0 -2 0.7071067811865476 0 0.000001
```

```expected
planet 1: 12 crossings, period 6.283
planet 2: 5 crossings, period 17.771
```

```stdin
2 0 0.001 5000
0 0 0 0 1
1 0 0 1 0.000001
```

```expected hidden
planet 1: 0 crossings, period unknown
```

```stdin
2 0 0.001 20000
0 0 0 0 1
1 0 0 -1 0.000001
```

```expected hidden
planet 1: 0 crossings, period unknown
```

```stdin
3 0.01 0.001 30000
0 0 0 0 1
1 0 0 1.1 0.001
-1.5 0 0 -0.8 0.002
```

```expected hidden
planet 1: 2 crossings, period 8.745
planet 2: 3 crossings, period 10.053
```
:::

:::exercise Diffusion-limited aggregation {hard}
**Diffusion-limited aggregation** (DLA) grows fractal clusters, like frost or mineral dendrites, from random
walkers that stick on contact. Simulate it on a `W x H` grid (`x` is the column, `y` the row, `y = 0` at the top).

1. Cell `(W / 2, H / 2)` (integer division) is occupied; all others are empty.
2. For each particle `p = 1 .. P`, in order:
   - Pick its start cell with `k = bounded(L)` from the **border list** of length `L = 2W + 2H - 4`: the top
     row `y = 0` for `x = 0 .. W-1`, then the bottom row `y = H-1` for `x = 0 .. W-1`, then the left column
     `x = 0` for `y = 1 .. H-2`, then the right column `x = W-1` for `y = 1 .. H-2`.
   - Repeat: if any of the 4 orthogonal neighbors (inside the grid) is occupied, the particle **sticks**
     (its cell becomes occupied) and stops. Otherwise, if it has already made `M` moves, it is **lost**
     and stops. Otherwise draw `d = bounded(4)` (`0` up `y-1`, `1` right `x+1`, `2` down `y+1`, `3` left
     `x-1`); move if the target is inside the grid, otherwise stay. Either way that counts as a move.
   - If the particle stuck on a **border cell**, the cluster has reached the edge: stop the whole simulation.

**Input:** `seed W H P M` (`3 <= W, H <= 61`, `P * M <= 2 * 10^7`).
**Output:** the grid (`#` occupied, `.` empty), then `stuck K` (particles that stuck), `lost Q`, `moves T`
(total moves of all particles), and `edge yes` or `edge no` (whether the simulation stopped at the border).

```cpp starter
#include <iostream>

int main() {
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

int main() {
    std::uint64_t seed;
    int w, h;
    long long particles, max_moves;
    std::cin >> seed >> w >> h >> particles >> max_moves;
    std::vector<std::string> grid(static_cast<std::size_t>(h), std::string(static_cast<std::size_t>(w), '.'));
    auto occupied = [&](int x, int y) {
        return x >= 0 && x < w && y >= 0 && y < h && grid[static_cast<std::size_t>(y)][static_cast<std::size_t>(x)] == '#';
    };
    grid[static_cast<std::size_t>(h / 2)][static_cast<std::size_t>(w / 2)] = '#';

    std::vector<std::pair<int, int>> border;
    for (int x = 0; x < w; ++x) border.emplace_back(x, 0);
    for (int x = 0; x < w; ++x) border.emplace_back(x, h - 1);
    for (int y = 1; y + 1 < h; ++y) border.emplace_back(0, y);
    for (int y = 1; y + 1 < h; ++y) border.emplace_back(w - 1, y);

    const int dx[4] = {0, 1, 0, -1}, dy[4] = {-1, 0, 1, 0};
    Rng rng(seed);
    long long stuck = 0, lost = 0, total_moves = 0;
    bool edge = false;
    for (long long p = 0; p < particles && !edge; ++p) {
        auto [x, y] = border[rng.bounded(border.size())];
        for (long long moves = 0;; ++moves) {
            if (occupied(x + 1, y) || occupied(x - 1, y) || occupied(x, y + 1) || occupied(x, y - 1)) {
                grid[static_cast<std::size_t>(y)][static_cast<std::size_t>(x)] = '#';
                ++stuck;
                edge = x == 0 || y == 0 || x == w - 1 || y == h - 1;
                break;
            }
            if (moves == max_moves) {
                ++lost;
                break;
            }
            const auto d = rng.bounded(4);
            const int nx = x + dx[d], ny = y + dy[d];
            if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
                x = nx;
                y = ny;
            }
            ++total_moves;
        }
    }
    for (const auto& row : grid) std::cout << row << '\n';
    std::cout << "stuck " << stuck << "\nlost " << lost << "\nmoves " << total_moves << "\nedge " << (edge ? "yes" : "no") << '\n';
}
```

```hint
Build the border list once, in exactly the specified order; `bounded(L)` indexes into it. Corners appear
once (in the top or bottom row), which is why the side columns skip `y = 0` and `y = H-1`.
```

```hint
Check for contact **before** each move, including before the first one: a particle that starts next to the
cluster sticks immediately with 0 moves.
```

```hint
A particle can never step onto an occupied cell, because it sticks as soon as it is adjacent to one.
```

```stdin
1 9 7 20 10000
```

```expected
.........
.....#...
.....##..
..####...
######...
..#......
.........
stuck 13
lost 0
moves 144
edge yes
```

```stdin
2024 31 21 400 20000
```

```expected
...............#...............
...............#...............
............#.##...............
............######.............
...............#...............
...............#...............
............#####..............
...............#...............
...............#...............
.............####.#............
...........########............
.............#.#..#............
..........####....#............
..........#..#....#............
............##....##...........
.............#.................
.............#.................
...............................
...............................
...............................
...............................
stuck 49
lost 0
moves 28220
edge yes
```

```stdin
5 3 3 5 100
```

```expected hidden
...
.##
...
stuck 1
lost 0
moves 1
edge yes
```

```stdin
7 15 15 30 3
```

```expected hidden
...............
...............
...............
...............
...............
...............
...............
.......#.......
...............
...............
...............
...............
...............
...............
...............
stuck 0
lost 30
moves 90
edge no
```

```stdin
42 41 41 600 30000
```

```expected hidden
.........................................
.........................................
.........................................
.....................#...................
.....................#...................
.....................###.................
.....................#...................
.....................#...................
.....................#...................
..............##.....#...................
......###......###...####................
........##.......##.##...................
...#....##.###....#..#...................
.####...#....#....#####..................
....#...#...##.#..#......................
....###.##..#.##.##......................
......#########..#.......................
......#...#...#####..#.#..#..............
.....##...#......###.#.####..............
.....##............#####..##..##.........
...................##.#....#####.........
..................####.....#.............
.................##..###...#.....#.......
.....................#........####.......
.....................#.......####........
..........##.......###.......##..........
...........##....#############...........
...........#######..#...#.#..#...........
.............#...#..##..#.##.###.........
.................#...##.#.#....#.........
..............#.##...##...##..###........
............#####.....#..................
..............#.##....#..................
................#....###.................
................###...#..................
................#.#...###................
..................#...####...............
.....................##..................
.....................###.................
.......................##................
.......................#.................
stuck 228
lost 0
moves 150506
edge yes
```
:::
