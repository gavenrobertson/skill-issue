---
title: "Mock Loop: Game and Engine Programmer"
summary: A mock loop for a game studio or engine team - what they probe (geometry, data-oriented design, determinism, performance intuition) - with three problems and their follow-ups - overlapping boxes and sweep-and-prune, pathfinding over terrain costs and diagonal movement, and radius and nearest-neighbour queries with a uniform grid.
---

## What this loop probes

Game and engine interviews (gameplay, engine, rendering, physics, tools) keep the algorithmic bar
moderate and push hard on three other things:

- **Performance intuition.** Not just big-O: cache misses, allocations per frame, branchy code in hot
  loops, `O(n^2)` that is fine for 50 objects and fatal for 50 000. Expect "this runs 60 times a second
  with 10 000 entities; is it fast enough?"
- **Geometry and math.** Vectors, dot and cross products, intersections, grids and spatial partitioning.
  Mostly integer or carefully-reasoned floating point.
- **Engine-flavoured C++.** Many studios compile with exceptions and RTTI off, avoid `std::function` and
  virtual calls in inner loops, use custom allocators and handles instead of raw pointers, and care about
  determinism (lockstep multiplayer replays the same inputs on every machine and must get bit-identical
  results).

Simulate it: **20 minutes per problem plus follow-up.** After each solution, state how many entities it
handles per frame at 60 FPS, roughly (a 16 ms budget, a few hundred million simple operations per second
on one core).

## Round 1: overlapping boxes

:::exercise Overlapping boxes {easy}
Given axis-aligned boxes (AABBs) with integer corners, list every pair whose **interiors** overlap (boxes
that only share an edge or a corner do not overlap).

**Input:** `n` (`n <= 2000`), then `n` lines `x1 y1 x2 y2` with `x1 < x2`, `y1 < y2`. Boxes are numbered
from 0.

**Output:** each overlapping pair `i j` with `i < j`, in increasing order of `i` then `j`; then
`pairs K`.

```cpp starter
#include <iostream>

int main() {
    int n;
    std::cin >> n;
    for (int i = 0; i < n; ++i) {
        long long a, b, c, d;
        std::cin >> a >> b >> c >> d;
    }
    std::cout << "pairs 0\n";
}
```

```cpp solution
#include <iostream>
#include <vector>

struct Box {
    long long x1, y1, x2, y2;
};

bool overlap(const Box& a, const Box& b) {
    // Separating-axis test: strictly overlapping on both axes.
    return a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<Box> boxes(n);
    for (auto& b : boxes) std::cin >> b.x1 >> b.y1 >> b.x2 >> b.y2;
    long long pairs = 0;
    for (int i = 0; i < n; ++i)
        for (int j = i + 1; j < n; ++j)
            if (overlap(boxes[i], boxes[j])) {
                std::cout << i << ' ' << j << '\n';
                ++pairs;
            }
    std::cout << "pairs " << pairs << '\n';
}
```

```hint
Two intervals `[a1, a2)` and `[b1, b2)` overlap in their interiors exactly when `a1 < b2 && b1 < a2`.
Two boxes overlap when their intervals overlap on **both** axes (the separating-axis theorem for AABBs).
```

```stdin
4
0 0 2 2
1 1 3 3
2 0 4 1
5 5 6 6
```

```expected
0 1
pairs 1
```

```stdin
3
0 0 10 10
2 2 3 3
10 0 11 10
```

```expected hidden
0 1
pairs 1
```
:::

:::exercise Follow-up: sweep and prune {hard}
"Now there are 100 000 boxes, mostly small, in a large world. `O(n^2)` is 5 billion tests. Make it fast,
and just report the number of overlapping pairs."

**Input:** either the explicit format above, or `gen n seed`: box `i` uses four consecutive splitmix64
outputs `r1..r4` (state starts at `seed`): `x1 = r1 % 1000000`, `y1 = r2 % 1000000`,
`x2 = x1 + 1 + r3 % 2000`, `y2 = y1 + 1 + r4 % 2000`. `n <= 2 * 10^5`.

**Output:** `pairs K`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string first;
    std::cin >> first;
    std::cout << "pairs 0\n";
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& x) {
    std::uint64_t z = (x += 0x9E3779B97F4A7C15ULL);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
}

struct Box {
    long long x1, y1, x2, y2;
};

int main() {
    std::string first;
    std::cin >> first;
    std::vector<Box> boxes;
    if (first == "gen") {
        std::size_t n;
        std::uint64_t seed;
        std::cin >> n >> seed;
        for (std::size_t i = 0; i < n; ++i) {
            Box b;
            b.x1 = static_cast<long long>(splitmix64(seed) % 1000000);
            b.y1 = static_cast<long long>(splitmix64(seed) % 1000000);
            b.x2 = b.x1 + 1 + static_cast<long long>(splitmix64(seed) % 2000);
            b.y2 = b.y1 + 1 + static_cast<long long>(splitmix64(seed) % 2000);
            boxes.push_back(b);
        }
    } else {
        boxes.resize(std::stoul(first));
        for (auto& b : boxes) std::cin >> b.x1 >> b.y1 >> b.x2 >> b.y2;
    }
    // Sweep along x: sort by left edge; keep the boxes whose x-interval is still open.
    std::sort(boxes.begin(), boxes.end(), [](const Box& a, const Box& b) { return a.x1 < b.x1; });
    std::vector<const Box*> active;
    long long pairs = 0;
    for (const Box& b : boxes) {
        // Drop boxes that end at or before this one starts (no interior overlap on x).
        std::erase_if(active, [&](const Box* a) { return a->x2 <= b.x1; });
        for (const Box* a : active)
            if (a->y1 < b.y2 && b.y1 < a->y2) ++pairs;   // x already overlaps: test y
        active.push_back(&b);
    }
    std::cout << "pairs " << pairs << '\n';
}
```

```hint
Sort the boxes by their left edge and sweep: when a box starts, it can only overlap boxes whose x-interval
is still "open" (their right edge is beyond its left edge). Test just those on the y axis.
```

```hint
Keep the open boxes in a small vector and drop the ones that have ended before each insertion; with small,
scattered boxes it stays short. (Engines keep the sorted order between frames, so the re-sort is nearly
linear with insertion sort: "sweep and prune" is incremental.)
```

```stdin
4
0 0 2 2
1 1 3 3
2 0 4 1
5 5 6 6
```

```expected
pairs 1
```

```stdin
3
0 0 10 10
0 0 10 10
0 0 10 10
```

```expected
pairs 3
```

```stdin
gen 2000 5
```

```expected hidden
pairs 14
```

```stdin
gen 200000 77
```

```expected hidden
pairs 79925
```
:::

:::quiz
An engine team compiles with `-fno-exceptions`. What happens when `std::vector::push_back` can't allocate?

- [ ] It returns `false`
- [ ] It throws anyway, and the exception propagates normally
- [x] The library can't throw `std::bad_alloc`, so it aborts the program (libstdc++ calls `abort`)
- [ ] It silently drops the element

Without exceptions, library code that would throw terminates instead. That is one reason engines use
their own containers and allocators with explicit failure handling (or budgets that make failure a
bug).
:::

## Round 2: pathfinding over terrain

:::exercise Cheapest path over terrain {medium}
A unit walks on a grid from `S` to `T`, moving up, down, left or right. Cells are digits `1`-`9` (the cost
of **entering** that cell), `#` (impassable), `S` and `T` (entering `T` costs 1; `S` is never re-entered
profitably). Print the minimum total cost, or `unreachable`.

**Input:** `R C`, then `R` rows (`R, C <= 500`).

**Output:** the cost.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int r, c;
    std::cin >> r >> c;
    std::vector<std::string> g(r);
    for (auto& row : g) std::cin >> row;
    std::cout << "unreachable\n";
}
```

```cpp solution
#include <climits>
#include <functional>
#include <iostream>
#include <queue>
#include <string>
#include <tuple>
#include <vector>

int main() {
    int r, c;
    std::cin >> r >> c;
    std::vector<std::string> g(r);
    for (auto& row : g) std::cin >> row;
    int sr = 0, sc = 0, tr = 0, tc = 0;
    for (int i = 0; i < r; ++i)
        for (int j = 0; j < c; ++j) {
            if (g[i][j] == 'S') { sr = i; sc = j; }
            if (g[i][j] == 'T') { tr = i; tc = j; }
        }
    auto cost = [&](int i, int j) { return g[i][j] == 'T' ? 1 : g[i][j] == 'S' ? 1 : g[i][j] - '0'; };
    std::vector<long long> dist(static_cast<std::size_t>(r) * c, LLONG_MAX);
    using State = std::tuple<long long, int, int>;
    std::priority_queue<State, std::vector<State>, std::greater<>> pq;
    dist[sr * c + sc] = 0;
    pq.push({0, sr, sc});
    const int dr[] = {1, -1, 0, 0}, dc[] = {0, 0, 1, -1};
    while (!pq.empty()) {
        auto [d, i, j] = pq.top();
        pq.pop();
        if (d != dist[i * c + j]) continue;          // stale entry
        if (i == tr && j == tc) break;
        for (int k = 0; k < 4; ++k) {
            int ni = i + dr[k], nj = j + dc[k];
            if (ni < 0 || ni >= r || nj < 0 || nj >= c || g[ni][nj] == '#') continue;
            long long nd = d + cost(ni, nj);
            if (nd < dist[ni * c + nj]) {
                dist[ni * c + nj] = nd;
                pq.push({nd, ni, nj});
            }
        }
    }
    long long ans = dist[tr * c + tc];
    if (ans == LLONG_MAX) std::cout << "unreachable\n";
    else std::cout << ans << '\n';
}
```

```hint
Non-negative, unequal edge costs: Dijkstra with a min-heap of `(distance, cell)`. Skip heap entries whose
distance is out of date instead of implementing decrease-key.
```

```hint
Mention A* as the game-industry answer: the same algorithm with `distance + heuristic` as the priority; the
Manhattan distance times the minimum cell cost (1) is an admissible heuristic here.
```

```stdin
3 4
S19T
1#11
1111
```

```expected
7
```

```stdin
2 3
S#T
1#1
```

```expected
unreachable
```

```stdin
1 2
ST
```

```expected hidden
1
```

```stdin
4 4
S999
1#99
1#9T
1111
```

```expected hidden
7
```
:::

:::exercise Follow-up: diagonal moves without corner cutting {medium}
"Units can also move diagonally. An orthogonal step into a cell with cost `d` costs `10 * d`; a diagonal
step costs `14 * d` (integer approximation of `10 * sqrt(2) * d`). A diagonal step is only allowed if
**both** orthogonally adjacent cells it passes between are passable (no cutting corners around walls)."

**Input / output:** as before (`T` and `S` count as cost-1 cells).

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int r, c;
    std::cin >> r >> c;
    std::vector<std::string> g(r);
    for (auto& row : g) std::cin >> row;
    std::cout << "unreachable\n";
}
```

```cpp solution
#include <climits>
#include <functional>
#include <iostream>
#include <queue>
#include <string>
#include <tuple>
#include <vector>

int main() {
    int r, c;
    std::cin >> r >> c;
    std::vector<std::string> g(r);
    for (auto& row : g) std::cin >> row;
    int sr = 0, sc = 0, tr = 0, tc = 0;
    for (int i = 0; i < r; ++i)
        for (int j = 0; j < c; ++j) {
            if (g[i][j] == 'S') { sr = i; sc = j; }
            if (g[i][j] == 'T') { tr = i; tc = j; }
        }
    auto passable = [&](int i, int j) { return i >= 0 && i < r && j >= 0 && j < c && g[i][j] != '#'; };
    auto cost = [&](int i, int j) { return (g[i][j] == 'T' || g[i][j] == 'S') ? 1 : g[i][j] - '0'; };
    std::vector<long long> dist(static_cast<std::size_t>(r) * c, LLONG_MAX);
    using State = std::tuple<long long, int, int>;
    std::priority_queue<State, std::vector<State>, std::greater<>> pq;
    dist[sr * c + sc] = 0;
    pq.push({0, sr, sc});
    while (!pq.empty()) {
        auto [d, i, j] = pq.top();
        pq.pop();
        if (d != dist[i * c + j]) continue;
        if (i == tr && j == tc) break;
        for (int di = -1; di <= 1; ++di)
            for (int dj = -1; dj <= 1; ++dj) {
                if (!di && !dj) continue;
                int ni = i + di, nj = j + dj;
                if (!passable(ni, nj)) continue;
                bool diagonal = di && dj;
                if (diagonal && (!passable(i + di, j) || !passable(i, j + dj))) continue;   // no corner cutting
                long long nd = d + (diagonal ? 14 : 10) * cost(ni, nj);
                if (nd < dist[ni * c + nj]) {
                    dist[ni * c + nj] = nd;
                    pq.push({nd, ni, nj});
                }
            }
    }
    long long ans = dist[tr * c + tc];
    if (ans == LLONG_MAX) std::cout << "unreachable\n";
    else std::cout << ans << '\n';
}
```

```hint
Eight neighbours instead of four. For a diagonal step `(di, dj)`, the two cells it squeezes between are
`(i + di, j)` and `(i, j + dj)`; both must be passable.
```

```stdin
3 3
S11
111
11T
```

```expected
28
```

```stdin
2 2
S#
#T
```

```expected
unreachable
```

```stdin
3 4
S19T
1#11
1111
```

```expected hidden
64
```

```stdin
3 3
S#1
1#1
11T
```

```expected hidden
40
```
:::

## Round 3: spatial queries

:::exercise Radius queries with a uniform grid {medium}
Units stand at integer points. For each query `(x, y, r)`, count the units with
`(ux - x)^2 + (uy - y)^2 <= r^2`.

**Input:** either `n q`, then `n` lines `x y`, then `q` lines `x y r`; or `gen n q seed`: units then
queries from splitmix64 (state starts at `seed`): unit `x = r1 % 10000`, `y = r2 % 10000`; query
`x = r1 % 10000`, `y = r2 % 10000`, `r = 1 + r3 % 50`. `n, q <= 10^5`, `r <= 50` in all tests.

**Output:** explicit input: one count per line. `gen`: `total T checksum C`, where `C` is the sum of
`count_i * (i + 1)` over queries `i = 0..q-1` (no modulus needed).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string first;
    std::cin >> first;
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <unordered_map>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& x) {
    std::uint64_t z = (x += 0x9E3779B97F4A7C15ULL);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
}

constexpr long long kCell = 64;

long long cellOf(long long v) { return v >= 0 ? v / kCell : -((-v + kCell - 1) / kCell); }   // floor division
long long key(long long cx, long long cy) { return cx * 1'000'003LL + cy; }

int main() {
    std::string first;
    std::cin >> first;
    bool gen = first == "gen";
    std::size_t n, q;
    std::uint64_t seed = 0;
    if (gen) std::cin >> n >> q >> seed;
    else { n = std::stoul(first); std::cin >> q; }
    std::vector<long long> ux(n), uy(n);
    for (std::size_t i = 0; i < n; ++i) {
        if (gen) { ux[i] = static_cast<long long>(splitmix64(seed) % 10000); uy[i] = static_cast<long long>(splitmix64(seed) % 10000); }
        else std::cin >> ux[i] >> uy[i];
    }
    std::unordered_map<long long, std::vector<std::size_t>> grid;   // only looked up, never iterated
    for (std::size_t i = 0; i < n; ++i) grid[key(cellOf(ux[i]), cellOf(uy[i]))].push_back(i);
    long long total = 0, checksum = 0;
    for (std::size_t qi = 0; qi < q; ++qi) {
        long long x, y, r;
        if (gen) {
            x = static_cast<long long>(splitmix64(seed) % 10000);
            y = static_cast<long long>(splitmix64(seed) % 10000);
            r = 1 + static_cast<long long>(splitmix64(seed) % 50);
        } else {
            std::cin >> x >> y >> r;
        }
        long long count = 0;
        for (long long cx = cellOf(x - r); cx <= cellOf(x + r); ++cx)
            for (long long cy = cellOf(y - r); cy <= cellOf(y + r); ++cy) {
                auto it = grid.find(key(cx, cy));
                if (it == grid.end()) continue;
                for (std::size_t i : it->second) {
                    long long dx = ux[i] - x, dy = uy[i] - y;
                    if (dx * dx + dy * dy <= r * r) ++count;
                }
            }
        if (gen) { total += count; checksum += count * static_cast<long long>(qi + 1); }
        else std::cout << count << '\n';
    }
    if (gen) std::cout << "total " << total << " checksum " << checksum << '\n';
}
```

```hint
Bucket the units into square cells (side 64, larger than the biggest radius is convenient but not
required). A query only needs the cells overlapping its bounding square `[x - r, x + r] x [y - r, y + r]`.
```

```hint
Compare squared distances in integers: no `sqrt`, no floating point, exact. Use floor division for cell
coordinates so negative positions (if any) land in the right cell.
```

```stdin
4 3
0 0
3 4
10 10
-3 -4
0 0 5
10 10 0
5 5 100
```

```expected
3
1
4
```

```stdin
gen 1000 1000 1
```

```expected hidden
total 19 checksum 9867
```

```stdin
gen 100000 100000 2
```

```expected hidden
total 266591 checksum 13343466695
```
:::

:::exercise Follow-up: nearest unit {hard}
"Now for each query point, find the nearest unit (smallest squared distance; ties go to the smallest unit
index). There is no radius."

**Input:** explicit `n q`, units, then `q` lines `x y`; or `gen n q seed` (units as before; query
`x = r1 % 10000`, `y = r2 % 10000`). `1 <= n`, `n, q <= 10^5`, coordinates in `[0, 10^4)` for `gen` and
`|coordinate| <= 10^4` for explicit input.

**Output:** explicit: `i d2` per query (unit index and squared distance). `gen`: `checksum C`, the sum of
`(i + 1) * (qi + 1)` over queries.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string first;
    std::cin >> first;
    std::cout << "0 0\n";
}
```

```cpp solution
#include <algorithm>
#include <climits>
#include <cstdint>
#include <iostream>
#include <string>
#include <unordered_map>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& x) {
    std::uint64_t z = (x += 0x9E3779B97F4A7C15ULL);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
}

constexpr long long kCell = 64;
long long cellOf(long long v) { return v >= 0 ? v / kCell : -((-v + kCell - 1) / kCell); }
long long key(long long cx, long long cy) { return cx * 4'000'037LL + cy; }

int main() {
    std::string first;
    std::cin >> first;
    bool gen = first == "gen";
    std::size_t n, q;
    std::uint64_t seed = 0;
    if (gen) std::cin >> n >> q >> seed;
    else { n = std::stoul(first); std::cin >> q; }
    std::vector<long long> ux(n), uy(n);
    long long minCx = LLONG_MAX, maxCx = LLONG_MIN, minCy = LLONG_MAX, maxCy = LLONG_MIN;
    std::unordered_map<long long, std::vector<std::size_t>> grid;
    for (std::size_t i = 0; i < n; ++i) {
        if (gen) { ux[i] = static_cast<long long>(splitmix64(seed) % 10000); uy[i] = static_cast<long long>(splitmix64(seed) % 10000); }
        else std::cin >> ux[i] >> uy[i];
        long long cx = cellOf(ux[i]), cy = cellOf(uy[i]);
        grid[key(cx, cy)].push_back(i);
        minCx = std::min(minCx, cx); maxCx = std::max(maxCx, cx);
        minCy = std::min(minCy, cy); maxCy = std::max(maxCy, cy);
    }
    long long checksum = 0;
    for (std::size_t qi = 0; qi < q; ++qi) {
        long long x, y;
        if (gen) { x = static_cast<long long>(splitmix64(seed) % 10000); y = static_cast<long long>(splitmix64(seed) % 10000); }
        else std::cin >> x >> y;
        long long qcx = cellOf(x), qcy = cellOf(y);
        long long best = LLONG_MAX;
        std::size_t bestI = 0;
        auto scan = [&](long long cx, long long cy) {
            auto it = grid.find(key(cx, cy));
            if (it == grid.end()) return;
            for (std::size_t i : it->second) {
                long long dx = ux[i] - x, dy = uy[i] - y, d2 = dx * dx + dy * dy;
                if (d2 < best || (d2 == best && i < bestI)) { best = d2; bestI = i; }
            }
        };
        // Ring k = the cells at Chebyshev cell distance exactly k: O(k) cells, walked along the perimeter.
        for (long long k = 0;; ++k) {
            if (k == 0) scan(qcx, qcy);
            else {
                for (long long cx = qcx - k; cx <= qcx + k; ++cx) { scan(cx, qcy - k); scan(cx, qcy + k); }
                for (long long cy = qcy - k + 1; cy <= qcy + k - 1; ++cy) { scan(qcx - k, cy); scan(qcx + k, cy); }
            }
            // A point outside rings 0..k differs by k+1 cells on some axis, so it is at least
            // k * kCell + 1 away: it can neither beat nor tie a best of at most (k * kCell)^2.
            bool exhausted = qcx - k <= minCx && qcx + k >= maxCx && qcy - k <= minCy && qcy + k >= maxCy;
            if (exhausted || best <= (k * kCell) * (k * kCell)) break;
        }
        if (gen) checksum += static_cast<long long>(bestI + 1) * static_cast<long long>(qi + 1);
        else std::cout << bestI << ' ' << best << '\n';
    }
    if (gen) std::cout << "checksum " << checksum << '\n';
}
```

```hint
Search outward in rings of cells around the query's cell. After finishing ring `k`, every unexplored
point lies at a distance greater than `k * cell` from the query (the query is somewhere inside its own
cell). So once the best squared distance is `<= (k * cell)^2`, stop.
```

```hint
Also stop once the rings cover every occupied cell, or a lone far-away unit makes the loop run forever.
Break ties on the index while scanning, not afterwards.
```

```stdin
3 4
0 0
10 0
5 5
4 1
6 1
5 5
-100 -100
```

```expected
0 17
1 17
2 0
0 20000
```

```stdin
2 2
10000 10000
-10000 -10000
0 0
9999 10000
```

```expected
0 200000000
0 1
```

```stdin
gen 50000 50000 3
```

```expected hidden
checksum 31194034428900
```

```stdin
gen 100000 100000 4
```

```expected hidden
checksum 249842761242299
```
:::

:::quiz
A lockstep multiplayer game must produce bit-identical simulation results on every player's machine.
Which practice is the **riskiest** for that?

- [ ] Integer or fixed-point positions
- [ ] Iterating entities in a `std::vector` in index order
- [x] Floating-point physics compiled with different compilers or flags (`-ffast-math`, FMA contraction)
- [ ] Seeding a deterministic PRNG from the match id

Floating point is deterministic for the same instructions, but different compilers, flags and CPUs can
reorder operations, fuse multiply-adds or use different precision, changing the last bits. Lockstep games
either pin all of that down or use fixed point.
:::
