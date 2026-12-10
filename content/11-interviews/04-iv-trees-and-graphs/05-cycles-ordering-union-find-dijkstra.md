---
title: Cycles, Ordering, Union-Find and Dijkstra
summary: The rest of the interview graph toolkit - three-color DFS for cycles in directed graphs, topological sort with Kahn's algorithm (course schedule), union-find for components and redundant edges, and Dijkstra written correctly under pressure, including its minimax variant.
---

This lesson collects the four graph techniques that, with BFS, cover almost every interview graph question.
For each one: the C++ template you should be able to write in five minutes, the bug that usually creeps in,
and the problem statements that should trigger it. (Proofs and the wider family, such as Bellman-Ford and
strongly connected components, are in the **Algorithms** track, module 5.)

## Cycles in directed graphs: three colors

In an **undirected** graph, a DFS that reaches an already-visited vertex (other than the parent) has found a
cycle. In a **directed** graph that is wrong: reaching a vertex finished in an earlier branch is fine (a
"cross edge"). The cycle test needs three states:

- **white**: not visited yet;
- **gray**: on the current DFS path (entered, not finished);
- **black**: finished; everything reachable from it has been explored.

An edge to a **gray** vertex closes a cycle. An edge to a black vertex doesn't.

```cpp run
#include <iostream>
#include <vector>

enum Color { White, Gray, Black };

bool hasCycle(int u, const std::vector<std::vector<int>>& adj, std::vector<Color>& color) {
    color[u] = Gray;
    for (int v : adj[u]) {
        if (color[v] == Gray) return true;                       // back edge: cycle
        if (color[v] == White && hasCycle(v, adj, color)) return true;
    }
    color[u] = Black;
    return false;
}

int main() {
    // 0 -> 1 -> 2, 0 -> 2: a "diamond", no cycle (2 is reached twice, but finished)
    std::vector<std::vector<int>> dag = {{1, 2}, {2}, {}};
    // 0 -> 1 -> 2 -> 0: a cycle
    std::vector<std::vector<int>> cyclic = {{1}, {2}, {0}};
    for (const auto& g : {dag, cyclic}) {
        std::vector<Color> color(g.size(), White);
        bool cycle = false;
        for (int u = 0; u < static_cast<int>(g.size()) && !cycle; ++u)
            if (color[u] == White) cycle = hasCycle(u, g, color);
        std::cout << (cycle ? "cycle" : "no cycle") << '\n';
    }
}
```

```output
no cycle
cycle
```

A two-state "visited" DFS reports a false cycle on the diamond: say why when you choose three colors.

## Topological sort: Kahn's algorithm

*"There are `n` courses and prerequisite pairs; can you take them all, and in what order?"* That is a
**topological order** of a directed graph, which exists exactly when the graph has no cycle. Kahn's
algorithm repeatedly takes a vertex with **in-degree 0** (no remaining prerequisites) and removes its
outgoing edges. If it outputs fewer than `n` vertices, the rest are on or behind a cycle.

```cpp run
#include <iostream>
#include <queue>
#include <vector>

int main() {
    int n = 6;
    std::vector<std::pair<int, int>> prereq = {{0, 1}, {0, 2}, {1, 3}, {2, 3}, {3, 4}, {5, 4}};   // a before b
    std::vector<std::vector<int>> adj(n);
    std::vector<int> indeg(n, 0);
    for (auto [a, b] : prereq) {
        adj[a].push_back(b);
        ++indeg[b];
    }
    std::queue<int> q;
    for (int v = 0; v < n; ++v) if (indeg[v] == 0) q.push(v);
    std::vector<int> order;
    while (!q.empty()) {
        int u = q.front();
        q.pop();
        order.push_back(u);
        for (int v : adj[u]) if (--indeg[v] == 0) q.push(v);
    }
    if (static_cast<int>(order.size()) < n) std::cout << "cycle: impossible\n";
    for (int v : order) std::cout << v << ' ';
    std::cout << '\n';
}
```

```output
0 5 1 2 3 4
```

Kahn's algorithm is BFS-shaped, so it is also the natural way to process the graph **in layers**: "the
minimum number of semesters if you can take any number of courses per semester" is the number of BFS layers.
Replace the queue with a min-heap to get the lexicographically smallest order.

## Union-find

When the question is about **connectivity under added edges** (*"are `a` and `b` connected?"*, *"how many
groups?"*, *"which edge creates a cycle?"*), a disjoint-set union (DSU) answers each query in nearly `O(1)`
amortized. The interview version fits in a dozen lines; know both optimizations by name:

```cpp run
#include <iostream>
#include <numeric>
#include <utility>
#include <vector>

struct DSU {
    std::vector<int> parent, size;
    explicit DSU(int n) : parent(n), size(n, 1) { std::iota(parent.begin(), parent.end(), 0); }
    int find(int x) {
        while (parent[x] != x) x = parent[x] = parent[parent[x]];   // path halving (iterative)
        return x;
    }
    bool unite(int a, int b) {                                     // false if already connected
        a = find(a);
        b = find(b);
        if (a == b) return false;
        if (size[a] < size[b]) std::swap(a, b);                    // union by size
        parent[b] = a;
        size[a] += size[b];
        return true;
    }
};

int main() {
    DSU dsu(6);
    int components = 6;
    for (auto [a, b] : std::vector<std::pair<int, int>>{{0, 1}, {1, 2}, {3, 4}, {2, 0}}) {
        if (dsu.unite(a, b)) --components;
        else std::cout << "edge " << a << '-' << b << " closes a cycle\n";
    }
    std::cout << components << " components; 0 and 2 connected: " << (dsu.find(0) == dsu.find(2)) << '\n';
}
```

```output
edge 2-0 closes a cycle
3 components; 0 and 2 connected: 1
```

The iterative `find` matters for the same reason as before: a recursive `find` on a long chain (before
compression kicks in) can be very deep.

## Dijkstra, written correctly

Non-negative edge weights and a shortest-path question: Dijkstra with a min-heap of `(distance, vertex)`.
The version interviewers want uses **lazy deletion**: don't try to decrease keys in the heap, just push
the new pair and skip stale entries when they are popped.

```cpp run
#include <functional>
#include <iostream>
#include <limits>
#include <queue>
#include <vector>

int main() {
    int n = 5;
    std::vector<std::vector<std::pair<int, long long>>> adj(n);   // (neighbor, weight)
    auto edge = [&](int a, int b, long long w) { adj[a].push_back({b, w}); adj[b].push_back({a, w}); };
    edge(0, 1, 4); edge(0, 2, 1); edge(2, 1, 2); edge(1, 3, 1); edge(2, 3, 5); edge(3, 4, 3);

    const long long INF = std::numeric_limits<long long>::max();
    std::vector<long long> dist(n, INF);
    using Item = std::pair<long long, int>;                          // (distance, vertex)
    std::priority_queue<Item, std::vector<Item>, std::greater<>> pq;
    dist[0] = 0;
    pq.push({0, 0});
    while (!pq.empty()) {
        auto [d, u] = pq.top();
        pq.pop();
        if (d > dist[u]) continue;                                   // stale entry: skip
        for (auto [v, w] : adj[u])
            if (d + w < dist[v]) {
                dist[v] = d + w;
                pq.push({dist[v], v});
            }
    }
    for (int v = 0; v < n; ++v) std::cout << v << ':' << dist[v] << ' ';
    std::cout << '\n';
}
```

```output
0:0 1:3 2:1 3:4 4:7
```

**Bugs and follow-ups interviewers probe:**

- **Negative weights** break Dijkstra (a finished vertex could still improve). Say "Bellman-Ford" if they
  appear.
- **`int` distances** overflow with 10⁵ edges of weight 10⁹: use `long long` and a sentinel that is never
  added to (the code above only adds `w` to a popped, finite `d`).
- **Marking visited on push** (as in BFS) is wrong for Dijkstra: a vertex's first discovery isn't
  necessarily its shortest path.
- **Complexity:** `O((V + E) log V)` with a binary heap.
- **Variants:** "minimize the **maximum** edge on the path" (path with minimum effort, swim in rising water)
  is Dijkstra with `max(d, w)` instead of `d + w`; "at most `k` stops" adds the stop count to the state (or
  uses `k` rounds of Bellman-Ford); "maximize the product of probabilities" uses a max-heap and
  multiplication.

:::quiz
A DFS on a **directed** graph with only "visited / not visited" marks reports a cycle whenever it reaches a
visited vertex. On which graph does it give a wrong answer?

- [ ] `0 → 1 → 2 → 0`
- [x] `0 → 1`, `0 → 2`, `1 → 2`
- [ ] A single vertex with no edges
- [ ] `0 → 1`

In the diamond-shaped DAG, vertex 2 is reached first through 1 and then again from 0. It is finished
(black), not on the current path (gray), so there is no cycle.
:::

:::quiz
Which problem is **not** solved by plain Dijkstra?

- [ ] Fewest total minutes between two stations, all travel times positive
- [ ] The path that minimizes the largest single climb between adjacent grid cells
- [x] Shortest path when some edges have negative weights
- [ ] The cheapest route in a road network with tolls ≥ 0

Dijkstra needs non-negative weights. The minimax version (second option) is Dijkstra with `max` as the
combining operation, which keeps the needed monotonicity.
:::

## How to recognize this pattern

- "Prerequisites", "dependencies", "build order", "can all tasks finish?" → topological sort (Kahn's);
  "minimum number of rounds / semesters" → count Kahn's layers.
- "Is there a cycle?" in a **directed** graph → three-color DFS (or Kahn's leftover count).
- "Connected?", "number of groups / islands / provinces", "which edge is redundant?", edges arriving over
  time → union-find.
- "Shortest / cheapest / fastest" with **non-negative weights** → Dijkstra; "minimize the maximum edge" →
  Dijkstra with `max`, or union-find over edges sorted by weight, or binary search + BFS.

## Exercises

:::exercise Redundant connection {medium}
A graph started as a tree on vertices `1..n`, and then **one** extra edge was added between two different
vertices. Find an edge whose removal leaves a tree; if there are several, the one that appears **last** in
the input.

**Input:** `n` (`3 ≤ n ≤ 10⁵`), then `n` edges `a b`.

**Output:** the edge `a b`, as written in the input.

**Example:** edges `1 2`, `1 3`, `2 3` print `2 3`.

Process the edges in order with union-find: the first edge whose endpoints are already connected is the
answer (all other cycle edges come earlier in the input).

```cpp starter
#include <iostream>

int main() {
    int n;
    std::cin >> n;
    int a = 0, b = 0;
    for (int i = 0; i < n; ++i) std::cin >> a >> b;
    std::cout << a << ' ' << b << '\n';
}
```

```cpp solution
#include <iostream>
#include <numeric>
#include <utility>
#include <vector>

struct DSU {
    std::vector<int> parent, size;
    explicit DSU(int n) : parent(n), size(n, 1) { std::iota(parent.begin(), parent.end(), 0); }
    int find(int x) {
        while (parent[x] != x) x = parent[x] = parent[parent[x]];
        return x;
    }
    bool unite(int a, int b) {
        a = find(a);
        b = find(b);
        if (a == b) return false;
        if (size[a] < size[b]) std::swap(a, b);
        parent[b] = a;
        size[a] += size[b];
        return true;
    }
};

int main() {
    int n;
    std::cin >> n;
    DSU dsu(n + 1);
    int ansA = -1, ansB = -1;
    for (int i = 0; i < n; ++i) {
        int a, b;
        std::cin >> a >> b;
        if (!dsu.unite(a, b) && ansA == -1) {
            ansA = a;
            ansB = b;
        }
    }
    std::cout << ansA << ' ' << ansB << '\n';
}
```

```hint
Why is the first edge that closes a cycle also the **last** cycle edge in the input? Every other edge of
the cycle was processed before it (that's why its endpoints were already connected), and the edges after
it are not on the cycle.
```

```stdin
3
1 2
1 3
2 3
```

```expected
2 3
```

```stdin
5
1 2
2 3
3 4
1 4
1 5
```

```expected
1 4
```

```stdin
4
3 4
1 2
2 4
3 1
```

```expected hidden
3 1
```

```stdin
6
1 2
3 4
5 6
4 5
6 3
2 3
```

```expected hidden
6 3
```
:::

:::exercise Parallel courses {medium}
There are `n` courses `1..n` and `m` prerequisite pairs `a b` ("`a` must be completed before `b`"). In one
semester you can take **any number** of courses whose prerequisites were all completed in earlier
semesters.

**Input:** `n m` (`1 ≤ n ≤ 10⁵`, `0 ≤ m ≤ 2·10⁵`), then `m` pairs (a pair can repeat).

**Output:** the minimum number of semesters to take all courses, or `-1` if it is impossible.

**Example:** `n = 3`, pairs `1 3`, `2 3` print `2`; pairs `1 2`, `2 3`, `3 1` print `-1`.

Run Kahn's algorithm one layer at a time: each layer is one semester.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n, m;
    std::cin >> n >> m;
    std::vector<std::vector<int>> adj(n + 1);
    std::vector<int> indeg(n + 1, 0);
    for (int i = 0; i < m; ++i) {
        int a, b;
        std::cin >> a >> b;
        adj[a].push_back(b);
        ++indeg[b];
    }
    std::cout << 1 << '\n';
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int n, m;
    std::cin >> n >> m;
    std::vector<std::vector<int>> adj(n + 1);
    std::vector<int> indeg(n + 1, 0);
    for (int i = 0; i < m; ++i) {
        int a, b;
        std::cin >> a >> b;
        adj[a].push_back(b);   // a repeated pair adds a repeated edge, and its in-degree twice: consistent
        ++indeg[b];
    }
    std::vector<int> layer;
    for (int v = 1; v <= n; ++v) if (indeg[v] == 0) layer.push_back(v);
    int semesters = 0, taken = 0;
    while (!layer.empty()) {
        ++semesters;
        taken += static_cast<int>(layer.size());
        std::vector<int> nextLayer;
        for (int u : layer)
            for (int v : adj[u])
                if (--indeg[v] == 0) nextLayer.push_back(v);
        layer.swap(nextLayer);
    }
    std::cout << (taken == n ? semesters : -1) << '\n';
}
```

```hint
Start with every course of in-degree 0 as the first semester. Taking a layer lowers the in-degrees of
its successors; those that reach 0 form the next layer. If fewer than `n` courses were ever taken, there is
a cycle.
```

```stdin
3 2
1 3
2 3
```

```expected
2
```

```stdin
3 3
1 2
2 3
3 1
```

```expected
-1
```

```stdin
1 0
```

```expected hidden
1
```

```stdin
6 6
1 2
2 3
3 4
1 4
5 6
5 6
```

```expected hidden
4
```

```stdin
4 4
1 2
2 3
3 2
1 4
```

```expected hidden
-1
```
:::

:::exercise Path with minimum effort {hard}
A hiker crosses a grid of heights from the top-left cell to the bottom-right cell, moving between
side-adjacent cells. The **effort** of a route is the largest absolute height difference between two
consecutive cells on it. Find the minimum possible effort.

**Input:** either `R C` followed by `R` rows of `C` heights, or `gen R C H seed`, in which case the heights
are `next() % (H + 1)`, generated row by row with the track's splitmix64 `next()`.
`1 ≤ R, C ≤ 500`, `0 ≤ heights ≤ 10⁹`.

**Output:** the minimum effort.

**Example:**

```text
3 3
1 2 2
3 8 2
5 3 5
```

prints `2` (the route `1 3 5 3 5`).

The hidden `gen` tests use `500 × 500` grids. Trying every route is exponential, and a BFS on "number of
steps" answers the wrong question. Use Dijkstra where a path's cost is the **maximum** edge on it instead of
the sum. (Binary search on the answer with a BFS, or union-find adding edges in increasing order, also
work: know one and mention the others.)

**Follow-up:** "Swim in rising water": the cost of a route is the largest **height** on it. Which line
changes? And what is the complexity of each of the three approaches?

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
#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <functional>
#include <iostream>
#include <limits>
#include <queue>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::string first;
    std::cin >> first;
    int R, C;
    std::vector<long long> h;
    if (first == "gen") {
        long long H;
        std::uint64_t state;
        std::cin >> R >> C >> H >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (int i = 0; i < R * C; ++i) h.push_back(static_cast<long long>(next() % static_cast<std::uint64_t>(H + 1)));
    } else {
        R = std::stoi(first);
        std::cin >> C;
        h.resize(R * C);
        for (auto& x : h) std::cin >> x;
    }
    const long long INF = std::numeric_limits<long long>::max();
    std::vector<long long> effort(R * C, INF);
    using Item = std::pair<long long, int>;
    std::priority_queue<Item, std::vector<Item>, std::greater<>> pq;
    effort[0] = 0;
    pq.push({0, 0});
    const int dr[] = {1, -1, 0, 0}, dc[] = {0, 0, 1, -1};
    while (!pq.empty()) {
        auto [e, cell] = pq.top();
        pq.pop();
        if (e > effort[cell]) continue;
        if (cell == R * C - 1) break;                 // the target's effort is final once popped
        int r = cell / C, c = cell % C;
        for (int d = 0; d < 4; ++d) {
            int nr = r + dr[d], nc = c + dc[d];
            if (nr < 0 || nr >= R || nc < 0 || nc >= C) continue;
            int nxt = nr * C + nc;
            long long ne = std::max(e, std::abs(h[nxt] - h[cell]));
            if (ne < effort[nxt]) {
                effort[nxt] = ne;
                pq.push({ne, nxt});
            }
        }
    }
    std::cout << effort[R * C - 1] << '\n';
}
```

```hint
Replace `dist[u] + w` with `max(effort[u], |h[v] - h[u]|)`. That combination never decreases along a path,
which is the property Dijkstra needs.
```

```hint
Store the grid as a flat vector indexed by `r * C + c`, and the heap entries as `(effort, cell)`.
```

```stdin
3 3
1 2 2
3 8 2
5 3 5
```

```expected
2
```

```stdin
3 3
1 2 3
3 8 4
5 3 5
```

```expected
1
```

```stdin
1 1
1000000000
```

```expected hidden
0
```

```stdin
5 5
1 2 1 1 1
1 2 1 2 1
1 2 1 2 1
1 2 1 2 1
1 1 1 2 1
```

```expected hidden
0
```

```stdin
2 2
0 1000000000
1000000000 0
```

```expected hidden
1000000000
```

```stdin
gen 500 500 1000000000 101
```

```expected hidden
352754448
```

```stdin
gen 500 500 1000 102
```

```expected hidden
362
```
:::
