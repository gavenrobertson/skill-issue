---
title: Cellular Automata and the Heat Equation
summary: Grids updated by local rules, from elementary automata like rule 30 and Conway's Game of Life to the explicit finite-difference scheme for the heat equation, its stability condition, and what happens when you break it.
---

Many simulations share one shape: a **grid** of cells, each updated from its neighbors, all at once, over
and over. With discrete states and logical rules that's a **cellular automaton**; with real numbers and
rules derived from a differential equation it's a **finite-difference** solver. The programming problems
are the same: double buffering, boundaries, and (for the numerical case) stability.

## Elementary cellular automata

A row of cells, each `0` or `1`. A cell's next state depends on itself and its two neighbors: `2^3 = 8`
possible neighborhoods, so a rule is a table of 8 bits, i.e. a number from 0 to 255 (Wolfram's numbering).
Write the neighborhood `(left, center, right)` as a 3-bit number `k = 4l + 2c + r`; the new state is bit
`k` of the rule number:

```cpp
int next_state(int rule, int l, int c, int r) { return (rule >> (4 * l + 2 * c + r)) & 1; }
```

Rule 30 is `00011110` in binary: neighborhoods `001`, `010`, `011` and `100` become 1. Starting from a single
`1`, it produces an irregular, apparently random triangle; its center column was used as a random number
generator in Mathematica. Rule 90 draws a Sierpinski triangle; rule 110 is Turing complete.

```cpp run
#include <iostream>
#include <string>
#include <vector>

int main() {
    const int rule = 30, width = 31, generations = 16;
    std::vector<int> cells(width, 0), next(width);
    cells[width / 2] = 1;
    for (int g = 0; g < generations; ++g) {
        std::string line;
        for (int c : cells) line += c ? '#' : '.';
        std::cout << line << '\n';
        for (int i = 0; i < width; ++i) {
            const int l = i > 0 ? cells[i - 1] : 0;             // cells outside the row are 0
            const int r = i + 1 < width ? cells[i + 1] : 0;
            next[i] = (rule >> (4 * l + 2 * cells[i] + r)) & 1;
        }
        cells.swap(next);                                       // double buffering
    }
}
```

```output
...............#...............
..............###..............
.............##..#.............
............##.####............
...........##..#...#...........
..........##.####.###..........
.........##..#....#..#.........
........##.####..######........
.......##..#...###.....#.......
......##.####.##..#...###......
.....##..#....#.####.##..#.....
....##.####..##.#....#.####....
...##..#...###..##..##.#...#...
..##.####.##..###.###..##.###..
.##..#....#.###...#..###..#..#.
##.####..##.#..#.#####..#######
```

The **double buffer** (`cells` and `next`, swapped after each generation) is essential: every cell must see
its neighbors' **old** values. Updating in place would let cell `i` see the new value of cell `i - 1`, which
is a different (and usually unintended) automaton.

## Conway's Game of Life

A 2-D grid; each cell has 8 neighbors. Rules (written B3/S23):

- a dead cell with exactly **3** live neighbors becomes alive (birth),
- a live cell with **2 or 3** live neighbors stays alive (survival),
- every other cell is dead in the next generation.

From these rules come still lifes (the 2 x 2 block), oscillators (the blinker, three cells in a row that
flip between horizontal and vertical) and **gliders**, 5-cell patterns that move one cell diagonally every 4
generations.

The **boundary** is part of the model. Common choices:

- **dead border**: cells outside the grid count as dead, so gliders crash into the edge;
- **torus** (periodic): the grid wraps around, `(r + dr + R) % R`, and a glider leaving on the right comes
  back on the left.

Counting neighbors on a torus with modular arithmetic:

```cpp
int live_neighbors(const std::vector<std::string>& g, int r, int c) {
    const int rows = static_cast<int>(g.size()), cols = static_cast<int>(g[0].size());
    int n = 0;
    for (int dr = -1; dr <= 1; ++dr)
        for (int dc = -1; dc <= 1; ++dc) {
            if (dr == 0 && dc == 0) continue;
            n += g[(r + dr + rows) % rows][(c + dc + cols) % cols] == '#';
        }
    return n;
}
```

Adding `rows` before `%` keeps the index non-negative (in C++, `-1 % 5` is `-1`, not `4`).

## The heat equation

Heat in a thin rod obeys `du/dt = alpha * d^2u/dx^2`: temperature `u(x, t)` changes at a rate proportional to
its curvature, so hot spots flatten and the profile relaxes toward a straight line between the end
temperatures. (This is the diffusion equation from the random walk lesson, with `D = alpha`.)

Put grid points `x_i = i * dx` (`i = 0 .. N`) and time levels `t_n = n * dt`. Replace the time derivative by
a **forward** difference and the second space derivative by a **central** difference:

```
(u_i^(n+1) - u_i^n) / dt = alpha * (u_(i-1)^n - 2 u_i^n + u_(i+1)^n) / dx^2
```

and solve for the new value. This is the **explicit** (FTCS: forward time, centered space) scheme:

```
u_i^(n+1) = u_i^n + r * (u_(i-1)^n - 2 u_i^n + u_(i+1)^n),     r = alpha * dt / dx^2
```

Each new value is a weighted average of three old ones: `r * u_(i-1) + (1 - 2r) * u_i + r * u_(i+1)`. The end
points `u_0` and `u_N` are **boundary conditions**: fixed temperatures (Dirichlet), or, for an insulated
end, copied from the neighbor (Neumann, zero flux).

### The stability condition

The weights are all non-negative only if `1 - 2r >= 0`. Then each new value lies between its neighbors'
old values, and errors can't grow. If `r > 1/2`, the center weight is negative: a small zig-zag error
(`+e, -e, +e, ...`) is multiplied by `1 - 4r < -1` every step, flipping sign and growing exponentially until
the numbers are garbage. A von Neumann stability analysis makes this precise:

> **The explicit scheme for the 1-D heat equation is stable if and only if `r = alpha dt / dx^2 <= 1/2`.**
> In 2-D with `dx = dy` the condition is `r <= 1/4`, in 3-D `r <= 1/6`.

```cpp run
#include <cmath>
#include <iomanip>
#include <iostream>
#include <vector>

double run(double r, int steps) {
    std::vector<double> u(21, 0.0), next(21);
    u[10] = 1.0;                                         // a hot spot in the middle; ends stay at 0
    for (int s = 0; s < steps; ++s) {
        next.front() = u.front();
        next.back() = u.back();
        for (std::size_t i = 1; i + 1 < u.size(); ++i) next[i] = u[i] + r * (u[i - 1] - 2 * u[i] + u[i + 1]);
        u.swap(next);
    }
    double biggest = 0;
    for (double v : u) biggest = std::max(biggest, std::fabs(v));
    return biggest;
}

int main() {
    std::cout << std::setprecision(3);
    for (double r : {0.25, 0.5, 0.6})
        std::cout << "r = " << r << ": max |u| after 100 steps = " << run(r, 100) << '\n';
}
```

```output
r = 0.25: max |u| after 100 steps = 0.0543
r = 0.5: max |u| after 100 steps = 0.0579
r = 0.6: max |u| after 100 steps = 1.42e+13
```

With `r = 0.25` and `r = 0.5` the spike spreads out and decays; with `r = 0.6` the solution explodes, even
though the physics says the temperature must decrease.

The condition is harsh: halving `dx` for accuracy forces `dt` to shrink by **4**, so a fine grid needs a huge
number of time steps. **Implicit** schemes (backward Euler, Crank-Nicolson) evaluate the right side at the
new time level; they are stable for any `dt`, at the price of solving a tridiagonal linear system per step
(an `O(N)` special case of the elimination from the Linear Algebra module).

:::quiz
An explicit 1-D heat simulation is stable with `dx = 0.01` and `dt = 4e-5`. You refine the grid to
`dx = 0.005`. What's the largest `dt` that keeps the same `r`?

- [ ] `2e-5`
- [x] `1e-5`
- [ ] `4e-5`
- [ ] `8e-5`

`r = alpha dt / dx^2`. Halving `dx` divides `dx^2` by 4, so `dt` must also be divided by 4 to keep `r`
(and stability) unchanged.
:::

:::quiz
What's wrong with updating a Game of Life grid **in place**, row by row?

- [ ] Nothing, it's just slower.
- [x] Cells would count some neighbors' new values instead of their old ones, which changes the automaton.
- [ ] It's undefined behavior.

All cells must be updated from the same generation. In place, a cell's upper and left neighbors have
already been replaced by their next-generation values, so patterns like the blinker no longer behave correctly.
:::

:::exercise Elementary cellular automaton {easy}
Run an elementary cellular automaton with the given rule number. The row has `W` cells, all `0` except cell
`W / 2` (integer division), which is `1`. Cells outside the row are always `0`. Print the initial row and
then `G - 1` more generations (`G` rows in total), using `#` for `1` and `.` for `0`.

**Input:** `rule W G` (`0 <= rule <= 255`, `1 <= W <= 200`, `1 <= G <= 200`).
**Output:** `G` lines of `W` characters.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int rule, width, generations;
    std::cin >> rule >> width >> generations;
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int main() {
    int rule, width, generations;
    std::cin >> rule >> width >> generations;
    std::vector<int> cells(static_cast<std::size_t>(width), 0), next(cells.size());
    cells[static_cast<std::size_t>(width / 2)] = 1;
    for (int g = 0; g < generations; ++g) {
        std::string line;
        for (int c : cells) line += c ? '#' : '.';
        std::cout << line << '\n';
        for (int i = 0; i < width; ++i) {
            const int l = i > 0 ? cells[static_cast<std::size_t>(i - 1)] : 0;
            const int r = i + 1 < width ? cells[static_cast<std::size_t>(i + 1)] : 0;
            next[static_cast<std::size_t>(i)] = (rule >> (4 * l + 2 * cells[static_cast<std::size_t>(i)] + r)) & 1;
        }
        cells.swap(next);
    }
}
```

```hint
The neighborhood `(l, c, r)` is the number `4l + 2c + r` between 0 and 7; the new state is that bit of
the rule: `(rule >> k) & 1`.
```

```stdin
90 15 8
```

```expected
.......#.......
......#.#......
.....#...#.....
....#.#.#.#....
...#.......#...
..#.#.....#.#..
.#...#...#...#.
#.#.#.#.#.#.#.#
```

```stdin
30 1 3
```

```expected
#
#
#
```

```stdin
110 20 10
```

```expected hidden
..........#.........
.........##.........
........###.........
.......##.#.........
......#####.........
.....##...#.........
....###..##.........
...##.#.###.........
..#######.#.........
.##.....###.........
```

```stdin
1 7 4
```

```expected hidden
...#...
##...##
...#...
##...##
```
:::

:::exercise Game of Life with a dead border {medium}
Run Conway's Game of Life (B3/S23) for `N` generations on an `R x C` grid. Cells outside the grid are dead
and stay dead.

**Input:** `R C N` (`1 <= R, C <= 60`, `0 <= N <= 500`), then `R` lines of `C` characters, `#` alive and `.` dead.
**Output:** the grid after `N` generations, then a line `alive K` with the number of live cells.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int rows, cols, n;
    std::cin >> rows >> cols >> n;
    std::vector<std::string> grid(static_cast<std::size_t>(rows));
    for (auto& line : grid) std::cin >> line;
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int main() {
    int rows, cols, n;
    std::cin >> rows >> cols >> n;
    std::vector<std::string> grid(static_cast<std::size_t>(rows));
    for (auto& line : grid) std::cin >> line;
    auto alive = [&](int r, int c) {
        return r >= 0 && r < rows && c >= 0 && c < cols && grid[static_cast<std::size_t>(r)][static_cast<std::size_t>(c)] == '#';
    };
    std::vector<std::string> next = grid;
    for (int g = 0; g < n; ++g) {
        for (int r = 0; r < rows; ++r)
            for (int c = 0; c < cols; ++c) {
                int count = 0;
                for (int dr = -1; dr <= 1; ++dr)
                    for (int dc = -1; dc <= 1; ++dc)
                        if ((dr != 0 || dc != 0) && alive(r + dr, c + dc)) ++count;
                const bool live = alive(r, c);
                next[static_cast<std::size_t>(r)][static_cast<std::size_t>(c)] = (count == 3 || (live && count == 2)) ? '#' : '.';
            }
        grid.swap(next);
    }
    int total = 0;
    for (const auto& line : grid) {
        std::cout << line << '\n';
        for (char ch : line) total += ch == '#';
    }
    std::cout << "alive " << total << '\n';
}
```

```hint
Write the next generation into a second grid and swap. A cell is alive next time if it has exactly 3 live
neighbors, or if it is alive now and has exactly 2.
```

```hint
Put the bounds check inside a small `alive(r, c)` helper so that neighbors outside the grid simply count as dead.
```

```stdin
5 5 1
.....
..#..
..#..
..#..
.....
```

```expected
.....
.....
.###.
.....
.....
alive 3
```

```stdin
6 6 4
.#....
..#...
###...
......
......
......
```

```expected
......
..#...
...#..
.###..
......
......
alive 5
```

```stdin
4 4 9
.#..
..#.
###.
....
```

```expected hidden
....
....
..##
..##
alive 4
```

```stdin
1 1 3
#
```

```expected hidden
.
alive 0
```

```stdin
3 3 0
#.#
...
#.#
```

```expected hidden
#.#
...
#.#
alive 4
```
:::

:::exercise Explicit heat equation {medium}
Simulate heat flow in a rod of length `L` with the explicit FTCS scheme. The rod has `N` intervals
(`N + 1` grid points `x_i = i * dx`, `dx = L / N`). The end points are held at temperatures `TL` and `TR`;
all interior points start at `T0`. Compute `r = alpha * dt / (dx * dx)`.

- If `r > 0.5`, print `unstable r=R` (4 digits after the decimal point) and nothing else.
- Otherwise run `S` time steps (every step computes all interior points from the previous step's values)
  and print `r=R`, then the `N + 1` temperatures on one line with 3 digits after the decimal point.

**Input:** `alpha L N dt S TL TR T0` (`2 <= N <= 200`, `0 <= S <= 20000`).
**Output:** as described above.

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    double alpha, length, dt, tl, tr, t0;
    int n, steps;
    std::cin >> alpha >> length >> n >> dt >> steps >> tl >> tr >> t0;
}
```

```cpp solution
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    double alpha, length, dt, tl, tr, t0;
    int n, steps;
    std::cin >> alpha >> length >> n >> dt >> steps >> tl >> tr >> t0;
    const double dx = length / n;
    const double r = alpha * dt / (dx * dx);
    std::cout << std::fixed << std::setprecision(4);
    if (r > 0.5) {
        std::cout << "unstable r=" << r << '\n';
        return 0;
    }
    std::vector<double> u(static_cast<std::size_t>(n) + 1, t0), next(u.size());
    u.front() = tl;
    u.back() = tr;
    next.front() = tl;
    next.back() = tr;
    for (int s = 0; s < steps; ++s) {
        for (std::size_t i = 1; i + 1 < u.size(); ++i) next[i] = u[i] + r * (u[i - 1] - 2 * u[i] + u[i + 1]);
        u.swap(next);
    }
    std::cout << "r=" << r << '\n' << std::setprecision(3);
    for (std::size_t i = 0; i < u.size(); ++i) {
        const double v = std::fabs(u[i]) < 0.0005 ? 0.0 : u[i];
        std::cout << (i ? " " : "") << v;
    }
    std::cout << '\n';
}
```

```hint
Two buffers again: `next[i]` is computed from `u[i-1]`, `u[i]`, `u[i+1]` of the **old** step. The end points
never change, so set them in both buffers once.
```

```hint
`r == 0.5` exactly is stable: the condition is `r <= 1/2`.
```

```stdin
1 1 10 0.001 100 100 0 0
```

```expected
r=0.1000
100.000 82.333 65.524 50.303 37.181 26.395 17.917 11.495 6.715 3.070 0.000
```

```stdin
1 1 10 0.006 10 100 0 0
```

```expected
unstable r=0.6000
```

```stdin
1 1 4 0.03125 7 0 0 80
```

```expected hidden
r=0.5000
0.000 5.000 10.000 5.000 0.000
```

```stdin
0.5 2 20 0.004 0 10 -10 3
```

```expected hidden
r=0.2000
10.000 3.000 3.000 3.000 3.000 3.000 3.000 3.000 3.000 3.000 3.000 3.000 3.000 3.000 3.000 3.000 3.000 3.000 3.000 3.000 -10.000
```

```stdin
2 1 50 0.00008 5000 20 80 0
```

```expected hidden
r=0.4000
20.000 21.199 22.397 23.596 24.794 25.993 27.191 28.390 29.589 30.787 31.986 33.185 34.384 35.583 36.782 37.981 39.180 40.379 41.579 42.778 43.978 45.177 46.377 47.577 48.776 49.976 51.176 52.377 53.577 54.777 55.978 57.178 58.379 59.579 60.780 61.981 63.182 64.383 65.584 66.785 67.986 69.187 70.389 71.590 72.791 73.993 75.194 76.396 77.597 78.799 80.000
```
:::
