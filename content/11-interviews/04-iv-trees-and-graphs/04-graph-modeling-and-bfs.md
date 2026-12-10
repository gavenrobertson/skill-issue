---
title: Graph Modeling and BFS
summary: Turning word problems into graphs (what is a node, what is an edge), BFS for shortest paths in unweighted graphs, grids without adjacency lists, implicit graphs generated on the fly, multi-source BFS, and augmenting the state when the problem carries extra information.
---

Interview graph problems rarely say "graph". They say *grid*, *maze*, *lock*, *word ladder*, *network*,
*prerequisites*, *friends*. The hard part is the **modeling**: deciding what a node is and what an edge is.
After that, most problems are a standard traversal. (BFS and DFS themselves are taught in the
**Algorithms** track, module 5.)

## The modeling checklist

Say these out loud before writing code:

1. **Nodes**: what are the states? Cells, words, lock combinations, `(cell, keys collected)` pairs...
2. **Edges**: which moves connect them? Are they directed? Weighted (and are all weights equal)?
3. **Size**: how many nodes and edges? Can you store them, or must you generate neighbors on the fly?
4. **Question**: shortest path (BFS / Dijkstra), reachability or components (DFS / BFS / union-find),
   ordering (topological sort), cycle detection.

| Story | Node | Edge | Algorithm |
| --- | --- | --- | --- |
| fewest moves through a maze | cell | step to an adjacent free cell | BFS |
| word ladder (`hit → hot → dot → dog`) | word | differ in exactly one letter | BFS |
| combination lock with forbidden codes | 4-digit code | turn one wheel by ±1 | BFS |
| fewest moves with up to `k` walls broken | `(cell, walls broken so far)` | step, possibly breaking a wall | BFS on the augmented state |
| course prerequisites | course | "must come before" (directed) | topological sort |
| cheapest flight route | city | flight with a price | Dijkstra |

## BFS for shortest paths

When every edge has the same cost, BFS visits nodes in order of distance, so the first time a node is
reached is along a shortest path. Two implementation habits prevent the classic bugs:

- Use a `dist` array initialized to `-1`: it is both the answer and the "visited" mark.
- **Mark a node when you enqueue it, not when you pop it.** Marking on pop lets the same node enter the queue
  many times (once per neighbor that discovers it), which can blow up to `O(E)` queue entries or worse on
  grids.

## Grids: no adjacency list needed

A grid is a graph whose edges are implicit. Iterate over four (or eight) **direction offsets** and check
bounds; encode a cell as `r * C + c` when you need a single index.

```cpp run
#include <iostream>
#include <queue>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> grid = {
        "S.#.....",
        ".##.###.",
        "....#...",
        ".##...#T",
    };
    int R = static_cast<int>(grid.size()), C = static_cast<int>(grid[0].size());
    const int dr[] = {1, -1, 0, 0}, dc[] = {0, 0, 1, -1};
    std::vector<std::vector<int>> dist(R, std::vector<int>(C, -1));
    std::queue<std::pair<int, int>> q;
    dist[0][0] = 0;                                  // mark on enqueue
    q.push({0, 0});
    while (!q.empty()) {
        auto [r, c] = q.front();
        q.pop();
        for (int d = 0; d < 4; ++d) {
            int nr = r + dr[d], nc = c + dc[d];
            if (nr < 0 || nr >= R || nc < 0 || nc >= C) continue;   // bounds first
            if (grid[nr][nc] == '#' || dist[nr][nc] != -1) continue;
            dist[nr][nc] = dist[r][c] + 1;
            q.push({nr, nc});
        }
    }
    std::cout << "shortest path to T: " << dist[R - 1][C - 1] << " steps\n";
}
```

```output
shortest path to T: 12 steps
```

## Implicit graphs

For a lock with four wheels there are 10⁴ codes; for a word ladder the nodes are dictionary words. Don't
build the graph: **generate neighbors when you pop a node**. For the lock, each code has 8 neighbors (each
wheel ±1). For words, either try all `26 · L` one-letter changes and look them up in a hash set
(`O(L · 26)` lookups per word), or group words by **wildcard patterns** (`h*t`, `*it`, `hi*`) so that
neighbors are the words sharing a pattern.

## Multi-source BFS

*"Every rotten orange rots its neighbors each minute; how long until all are rotten?"* or *"distance from
every cell to the nearest gate"*. Running one BFS per source is `O(sources × grid)`. Instead, put **all
sources in the queue at distance 0** and run a single BFS: it is the BFS of a virtual super-source
connected to all of them. `O(grid)` total.

## Augmenting the state

When the answer depends on more than the position (keys collected, walls still breakable, remaining fuel,
the parity of the time), make it part of the node: the state becomes `(cell, extra)`, and `dist` gets one
more dimension. The graph is larger (`cells × values of extra`), so state its size: interviewers expect you
to check that `R · C · (k + 1)` fits.

:::quiz
In a BFS over a grid, you mark cells as visited when you **pop** them instead of when you **push** them.
What happens?

- [ ] Wrong distances
- [x] Distances stay correct, but a cell can be pushed several times (once per neighbor that sees it before it is popped), wasting time and memory
- [ ] The BFS never terminates
- [ ] Nothing: both are equivalent

The first pop of a cell still carries its shortest distance, so answers are right, but duplicates in the
queue multiply the work. Marking on push guarantees each cell enters the queue once.
:::

:::quiz
"Minimum number of steps from the top-left to the bottom-right of a grid, if you may walk through at most
`k` walls." What is the node set for BFS?

- [ ] Cells
- [ ] Walls
- [x] Pairs `(cell, number of walls broken so far)`
- [ ] Pairs `(cell, direction)`

Reaching the same cell having used fewer breaks is a different (better) state. With `R · C` cells and
`k + 1` possible counts, the state space is `R · C · (k + 1)`.
:::

## How to recognize this pattern

- "Minimum number of moves / steps / transformations", all moves cost the same → BFS.
- A grid, a maze, islands, flood fill → grid BFS / DFS with direction arrays.
- States that are not given as a list (codes, words, board positions) → implicit graph, neighbors generated
  on demand, a hash set or array of visited states.
- "From the nearest X", "all X spread at once" → multi-source BFS.
- Extra constraints that change future options (keys, breaks, fuel) → augment the state.

## Exercises

:::exercise Rotting oranges {medium}
**Input:** `R C` (`1 ≤ R, C ≤ 1000`), then `R` lines of `C` digits: `0` empty, `1` fresh orange,
`2` rotten orange.

**Output:** every minute, each fresh orange that is horizontally or vertically adjacent to a rotten one
becomes rotten. Print the number of minutes until no fresh orange remains, or `-1` if some never rot. (If
there are no fresh oranges at the start, print `0`.)

**Example:** `211 / 110 / 011` prints `4`; `211 / 011 / 101` prints `-1`.

One multi-source BFS from all initially rotten oranges.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int R, C;
    std::cin >> R >> C;
    std::vector<std::string> g(R);
    for (auto& row : g) std::cin >> row;
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <queue>
#include <string>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int R, C;
    std::cin >> R >> C;
    std::vector<std::string> g(R);
    for (auto& row : g) std::cin >> row;
    std::vector<int> dist(R * C, -1);
    std::queue<int> q;
    int fresh = 0;
    for (int r = 0; r < R; ++r)
        for (int c = 0; c < C; ++c) {
            if (g[r][c] == '2') {
                dist[r * C + c] = 0;
                q.push(r * C + c);
            } else if (g[r][c] == '1') {
                ++fresh;
            }
        }
    const int dr[] = {1, -1, 0, 0}, dc[] = {0, 0, 1, -1};
    int minutes = 0;
    while (!q.empty()) {
        int cell = q.front();
        q.pop();
        int r = cell / C, c = cell % C;
        for (int d = 0; d < 4; ++d) {
            int nr = r + dr[d], nc = c + dc[d];
            if (nr < 0 || nr >= R || nc < 0 || nc >= C || g[nr][nc] != '1' || dist[nr * C + nc] != -1) continue;
            dist[nr * C + nc] = dist[cell] + 1;
            minutes = std::max(minutes, dist[nr * C + nc]);
            --fresh;
            q.push(nr * C + nc);
        }
    }
    std::cout << (fresh > 0 ? -1 : minutes) << '\n';
}
```

```hint
Push every `2` with distance 0 before the loop. The answer is the largest distance assigned to a fresh
orange, provided all fresh oranges were reached.
```

```stdin
3 3
211
110
011
```

```expected
4
```

```stdin
3 3
211
011
101
```

```expected
-1
```

```stdin
1 2
02
```

```expected hidden
0
```

```stdin
1 1
1
```

```expected hidden
-1
```

```stdin
3 5
21111
00001
21111
```

```expected hidden
5
```
:::

:::exercise Open the lock {medium}
A lock has four wheels with digits `0-9`; one move turns one wheel by one step up or down (wrapping
`9 ↔ 0`). The lock starts at `0000`. Some codes are **dead ends**: if the lock shows one, it jams.

**Input:** `n` and `n` dead-end codes, then the target code.

**Output:** the minimum number of moves to reach the target, or `-1` if impossible (including when `0000`
itself is a dead end).

**Example:** dead ends `0201 0101 0102 1212 2002`, target `0202` prints `6`.

The graph is implicit: 10⁴ nodes, 8 neighbors each. Use an array of 10⁴ distances indexed by the code's
value.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> dead(n);
    for (auto& d : dead) std::cin >> d;
    std::string target;
    std::cin >> target;
    std::cout << -1 << '\n';
}
```

```cpp solution
#include <iostream>
#include <queue>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<int> dist(10000, -1);
    std::vector<bool> dead(10000, false);
    for (int i = 0; i < n; ++i) {
        std::string d;
        std::cin >> d;
        dead[std::stoi(d)] = true;
    }
    std::string targetText;
    std::cin >> targetText;
    int target = std::stoi(targetText);
    if (dead[0]) {
        std::cout << -1 << '\n';
        return 0;
    }
    std::queue<int> q;
    dist[0] = 0;
    q.push(0);
    const int pow10[] = {1, 10, 100, 1000};
    while (!q.empty()) {
        int code = q.front();
        q.pop();
        if (code == target) break;
        for (int w = 0; w < 4; ++w) {
            int digit = code / pow10[w] % 10;
            for (int delta : {1, 9}) {                   // +1 and -1 (mod 10)
                int next = code + ((digit + delta) % 10 - digit) * pow10[w];
                if (dead[next] || dist[next] != -1) continue;
                dist[next] = dist[code] + 1;
                q.push(next);
            }
        }
    }
    std::cout << dist[target] << '\n';
}
```

```hint
Encode a code as an integer `0..9999`. Turning wheel `w` (worth `10^w`) from digit `d` to `d'` changes the
value by `(d' - d) · 10^w`.
```

```stdin
5 0201 0101 0102 1212 2002
0202
```

```expected
6
```

```stdin
1 8888
0009
```

```expected
1
```

```stdin
8 8887 8889 8878 8898 8788 8988 7888 9888
8888
```

```expected hidden
-1
```

```stdin
1 0000
8888
```

```expected hidden
-1
```

```stdin
0
0000
```

```expected hidden
0
```
:::

:::exercise Shortest path with wall breaks {hard}
Walk from the top-left cell to the bottom-right cell of a grid, moving between side-adjacent cells. You may
walk **through at most `k` walls** in total (each wall cell entered counts once). Find the fewest steps.

**Input:** either `R C k` followed by `R` lines of `.` (free) and `#` (wall), or `gen R C k P seed`, in which
case cell `(r, c)` is a wall if `next() % 100 < P`, generated row by row with the track's splitmix64
`next()`; the start and target cells are then forced to be free. `1 ≤ R, C ≤ 200`, `0 ≤ k ≤ 40`. In
explicit input, the start and target cells are free.

**Output:** the minimum number of steps, or `-1`.

**Example:**

```text
5 3 1
...
##.
...
.##
...
```

prints `6`: go right along the top row, down the right column, and break the wall at row 4, column 3.

The state is `(cell, walls broken)`: `R · C · (k + 1)` ≤ 1.64·10⁶ states. The hidden `gen` tests use
`200 × 200` grids. Shortcut worth mentioning: if `k ≥ R + C - 3`, the Manhattan path is always possible.

**Follow-up:** Each wall now has a cost to break (its digit), and you want the cheapest path: which
algorithm? (0-1 BFS if costs are 0/1, Dijkstra otherwise.)

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string first;
    std::cin >> first;
    std::cout << -1 << '\n';
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <queue>
#include <string>
#include <tuple>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    int R, C, k;
    std::vector<std::string> g;
    if (first == "gen") {
        int P;
        std::uint64_t state;
        std::cin >> R >> C >> k >> P >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        g.assign(R, std::string(C, '.'));
        for (int r = 0; r < R; ++r)
            for (int c = 0; c < C; ++c)
                if (static_cast<int>(next() % 100) < P) g[r][c] = '#';
        g[0][0] = g[R - 1][C - 1] = '.';
    } else {
        R = std::stoi(first);
        std::cin >> C >> k;
        g.resize(R);
        for (auto& row : g) std::cin >> row;
    }
    if (k >= R + C - 3) {                       // enough breaks for any monotone path
        std::cout << R + C - 2 << '\n';
        return 0;
    }
    // dist[(r * C + c) * (k + 1) + used]
    std::vector<int> dist(static_cast<std::size_t>(R) * C * (k + 1), -1);
    auto id = [&](int r, int c, int used) { return (static_cast<std::size_t>(r) * C + c) * (k + 1) + used; };
    std::queue<std::tuple<int, int, int>> q;
    dist[id(0, 0, 0)] = 0;
    q.push({0, 0, 0});
    const int dr[] = {1, -1, 0, 0}, dc[] = {0, 0, 1, -1};
    while (!q.empty()) {
        auto [r, c, used] = q.front();
        q.pop();
        if (r == R - 1 && c == C - 1) {         // BFS: the first arrival is the shortest
            std::cout << dist[id(r, c, used)] << '\n';
            return 0;
        }
        for (int d = 0; d < 4; ++d) {
            int nr = r + dr[d], nc = c + dc[d];
            if (nr < 0 || nr >= R || nc < 0 || nc >= C) continue;
            int nu = used + (g[nr][nc] == '#');
            if (nu > k || dist[id(nr, nc, nu)] != -1) continue;
            dist[id(nr, nc, nu)] = dist[id(r, c, used)] + 1;
            q.push({nr, nc, nu});
        }
    }
    std::cout << -1 << '\n';
}
```

```hint
Treat `(row, col, breaksUsed)` as the node. Moving into a wall increases `breaksUsed`; states with more than
`k` breaks are invalid. BFS still works because every move costs one step.
```

```hint
A flat `std::vector<int>` indexed by `(r · C + c) · (k + 1) + used` is much faster than a 3D vector of
vectors, and `-1` doubles as "unvisited".
```

```stdin
5 3 1
...
##.
...
.##
...
```

```expected
6
```

```stdin
3 3 1
.##
###
##.
```

```expected
-1
```

```stdin
1 1 0
.
```

```expected hidden
0
```

```stdin
3 4 0
..#.
#.#.
..#.
```

```expected hidden
-1
```

```stdin
gen 200 200 5 40 91
```

```expected hidden
446
```

```stdin
gen 200 200 40 45 92
```

```expected hidden
398
```

```stdin
gen 200 200 20 50 92
```

```expected hidden
-1
```
:::
