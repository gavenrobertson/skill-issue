---
title: Additive Trees and Neighbor Joining
summary: Additive versus ultrametric distances, the four-point condition and limb lengths, why UPGMA fails without a molecular clock, and the neighbor-joining algorithm that reconstructs additive trees exactly.
---

## Additive distances

The molecular clock is often false: rodents, for instance, accumulate mutations faster per year than
primates. Without a clock the tree isn't ultrametric, but its distances can still be **additive**:

> A distance matrix is **additive** if there is a tree with non-negative branch lengths in which the path
> length between every two leaves equals their entry in the matrix.

Every ultrametric matrix is additive, but not the other way round. Additive matrices are recognized by the
**four-point condition** (Buneman, 1974):

> For every four taxa `i, j, k, l` (not necessarily distinct), of the three sums `D(i,j) + D(k,l)`,
> `D(i,k) + D(j,l)` and `D(i,l) + D(j,k)`, the two largest are equal.

Why: in a tree, two of the pairs (say `i,j` and `k,l`) sit on opposite sides of the path in the middle of the
quartet; the other two pairings both cross that middle path, so their sums are equal and larger by twice its
length.

```
    i                 k
     \               /
      a --------- b          D(i,j) + D(k,l)          = (all four limbs)
     /    middle     \       D(i,k) + D(j,l) = D(i,l) + D(j,k) = (all four limbs) + 2·middle
    j                 l
```

## Limb lengths

The **limb length** of leaf `j` is the length of the branch connecting it to the rest of the tree. It can be
read off an additive matrix directly:

> `limb(j) = min over i, k (both different from j) of (D(i,j) + D(j,k) - D(i,k)) / 2`

For leaves `i` and `k` on different sides of `j`'s attachment point, the path from `i` to `k` passes the
attachment point, and `D(i,j) + D(j,k) - D(i,k)` is twice the limb. For other choices it's larger. This is
the key step of the "additive phylogeny" algorithm, which rebuilds the tree by trimming one limb at a time.

## UPGMA without a clock

Here is an additive, non-ultrametric tree: leaves `A` and `D` evolve fast.

```
    A                C
     \1            1/
      x ----1---- y
     /4            4\
    B                D
```

Its distances are `AB = 5, AC = 3, AD = 6, BC = 6, BD = 9, CD = 5`. UPGMA merges the closest pair first,
`A` and `C` at distance 3, but `A` and `C` aren't neighbours: the real cherries are `{A, B}` and `{C, D}`.
Short distance means "recently diverged" **only** under a clock.

## Neighbor joining

**Neighbor joining** (Saitou and Nei, 1987) fixes this by correcting each distance for how far both taxa are
from **everyone**. With `n` active taxa and `R(i) = Σ_k D(i, k)`:

> `Q(i, j) = (n - 2)·D(i, j) - R(i) - R(j)`

A pair minimizing `Q` is guaranteed to be a pair of **neighbours** (a cherry) in the true tree whenever `D` is
additive. Then:

1. Join `i` and `j` to a new internal node `m`, with limb lengths
   `Δ = (R(i) - R(j)) / (n - 2)`, `limb(i) = (D(i,j) + Δ) / 2`, `limb(j) = (D(i,j) - Δ) / 2`.
2. Distances from `m` to every other active taxon `k`: `D(m, k) = (D(i,k) + D(j,k) - D(i,j)) / 2`.
3. Remove `i` and `j`, add `m`, and repeat. When two nodes remain, connect them with an edge of length equal
   to their distance.

On the tree above: `R(A) = 14`, `R(B) = 20`, `R(C) = 14`, `R(D) = 20`, so `Q(A,B) = 2·5 - 14 - 20 = -24`, while
`Q(A,C) = 2·3 - 14 - 14 = -22`. NJ correctly joins `A` with `B`.

```cpp run
#include <cstdio>
#include <vector>

int main() {
    // A B C D from the picture above
    const double input[4][4] = {{0, 5, 3, 6}, {5, 0, 6, 9}, {3, 6, 0, 5}, {6, 9, 5, 0}};
    std::vector<std::vector<double>> D(8, std::vector<double>(8, 0.0));   // room for the internal nodes
    for (std::size_t i = 0; i < 4; ++i)
        for (std::size_t j = 0; j < 4; ++j) D[i][j] = input[i][j];
    std::vector<int> active{0, 1, 2, 3};
    int next = 4;

    while (active.size() > 2) {
        double n = static_cast<double>(active.size());
        std::vector<double> R(8, 0.0);
        for (int i : active)
            for (int k : active) R[static_cast<std::size_t>(i)] += D[static_cast<std::size_t>(i)][static_cast<std::size_t>(k)];
        int bi = -1, bj = -1;
        double best = 0;
        for (std::size_t a = 0; a < active.size(); ++a)
            for (std::size_t b = a + 1; b < active.size(); ++b) {
                auto i = static_cast<std::size_t>(active[a]), j = static_cast<std::size_t>(active[b]);
                double q = (n - 2) * D[i][j] - R[i] - R[j];
                if (bi < 0 || q < best) best = q, bi = active[a], bj = active[b];
            }
        auto i = static_cast<std::size_t>(bi), j = static_cast<std::size_t>(bj), m = static_cast<std::size_t>(next);
        double delta = (R[i] - R[j]) / (n - 2);
        std::printf("join %d and %d into %d (Q = %.0f): limbs %.2f and %.2f\n", bi, bj, next, best,
                    (D[i][j] + delta) / 2, (D[i][j] - delta) / 2);
        for (int k : active) {
            auto kk = static_cast<std::size_t>(k);
            D[m][kk] = D[kk][m] = (D[i][kk] + D[j][kk] - D[i][j]) / 2;
        }
        std::vector<int> rest;
        for (int k : active)
            if (k != bi && k != bj) rest.push_back(k);
        rest.push_back(next++);
        active = rest;
    }
    std::printf("connect %d and %d: %.2f\n", active[0], active[1],
                D[static_cast<std::size_t>(active[0])][static_cast<std::size_t>(active[1])]);
}
```

```output
join 0 and 1 into 4 (Q = -24): limbs 1.00 and 4.00
join 2 and 3 into 5 (Q = -12): limbs 1.00 and 4.00
connect 4 and 5: 1.00
```

The output reproduces the tree exactly: limbs 1 and 4 for `A` and `B`, 1 and 4 for `C` and `D`, and the
middle edge of length 1. NJ runs in O(n³) time, handles thousands of taxa, and its tree is the usual starting
point for slower, more accurate maximum-likelihood searches.

> **Note:** On non-additive data, NJ can produce **negative** branch lengths. Programs usually set them to 0
> and move the difference to the neighbouring branch. Here we print them as computed.

Two practical remarks for exercises:

- `D` updates only ever add, subtract and halve, so with integer input every `D` value and every `Q` value is
  **exact** in a `double`. Compute `Q` exactly as written (don't divide by `n - 2`), and tie-breaking becomes
  reliable. Only the limb lengths involve a division by `n - 2`.
- Exact ties in `Q` are normal: in an additive tree, every cherry has the same minimal value in some
  configurations. A tie-break rule then decides which cherry is joined first.

:::quiz
Which statement is true?

- [ ] Every additive matrix is ultrametric.
- [x] Every ultrametric matrix is additive.
- [ ] Additive and ultrametric mean the same thing.
- [ ] Neither implies the other.

An ultrametric tree is a tree, so its distances are additive. The converse fails: the example tree in this
lesson is additive but not ultrametric (`A` and `B` are at different distances from every possible root).
:::

:::quiz
With `n = 4` active taxa, `D(1,2) = 7`, `R(1) = 20`, `R(2) = 18`. What is `Q(1,2)`?

- [ ] -31
- [x] -24
- [ ] 7
- [ ] -38

`Q = (n - 2)·D - R(1) - R(2) = 2·7 - 20 - 18 = -24`.
:::

## Exercises

:::exercise Limb length {easy}
Compute the limb length of leaf `j` in an additive matrix: the minimum over all `i, k` different from `j` (and
`i != k`) of `(D(i,j) + D(j,k) - D(i,k)) / 2`. The matrices come from trees with integer branch lengths, so the
result is an integer.

**Input:** `n` (`n >= 3`) and `j`, then the `n × n` integer matrix.
**Output:** the limb length of leaf `j`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n, j;
    std::cin >> n >> j;
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int n, j;
    std::cin >> n >> j;
    std::vector<std::vector<long long>> d(static_cast<std::size_t>(n), std::vector<long long>(static_cast<std::size_t>(n)));
    for (auto& row : d)
        for (auto& x : row) std::cin >> x;
    auto D = [&](int a, int b) { return d[static_cast<std::size_t>(a)][static_cast<std::size_t>(b)]; };
    long long best = -1;
    for (int i = 0; i < n; ++i)
        for (int k = 0; k < n; ++k) {
            if (i == j || k == j || i == k) continue;
            long long v = D(i, j) + D(j, k) - D(i, k);
            if (best < 0 || v < best) best = v;
        }
    std::cout << best / 2 << '\n';
}
```

```hint
Work with the doubled value `D(i,j) + D(j,k) - D(i,k)` in integers and halve the minimum at the end.
```

```stdin
4 1
0 13 21 22
13 0 12 13
21 12 0 13
22 13 13 0
```

```expected
2
```

```stdin
4 0
0 5 3 6
5 0 6 9
3 6 0 5
6 9 5 0
```

```expected
1
```

```stdin
4 3
0 5 3 6
5 0 6 9
3 6 0 5
6 9 5 0
```

```expected hidden
4
```
:::

:::exercise Four-point condition {medium}
Decide whether an integer distance matrix is additive with the four-point condition, checked for **all**
`i, j, k, l` in `0..n-1`, not necessarily distinct (that includes the triangle inequality).

**Input:** `n` (`1 <= n <= 12`), then a symmetric `n × n` matrix of non-negative integers with zero diagonal.
**Output:** `additive` or `not additive`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::vector<long long>> d(static_cast<std::size_t>(n), std::vector<long long>(static_cast<std::size_t>(n)));
    for (auto& row : d)
        for (auto& x : row) std::cin >> x;
    auto D = [&](int a, int b) { return d[static_cast<std::size_t>(a)][static_cast<std::size_t>(b)]; };
    for (int i = 0; i < n; ++i)
        for (int j = 0; j < n; ++j)
            for (int k = 0; k < n; ++k)
                for (int l = 0; l < n; ++l) {
                    std::array<long long, 3> s{D(i, j) + D(k, l), D(i, k) + D(j, l), D(i, l) + D(j, k)};
                    std::sort(s.begin(), s.end());
                    if (s[1] != s[2]) {
                        std::cout << "not additive\n";
                        return 0;
                    }
                }
    std::cout << "additive\n";
}
```

```hint
Four nested loops over all indices, three sums, sort them, compare the top two. With `n <= 12` that's about
20 000 quadruples.
```

```hint
Why allow repeated indices? For the quadruple `(i, j, k, j)` the three sums are `D(i,j) + D(j,k)` (twice) and
`D(i,k)`, and the two largest are equal exactly when `D(i,k) <= D(i,j) + D(j,k)`: the triangle inequality,
which an additive matrix must satisfy too.
```

```stdin
4
0 13 21 22
13 0 12 13
21 12 0 13
22 13 13 0
```

```expected
additive
```

```stdin
4
0 3 4 3
3 0 4 5
4 4 0 2
3 5 2 0
```

```expected
not additive
```

```stdin
3
0 1 5
1 0 1
5 1 0
```

```expected hidden
not additive
```

```stdin
1
0
```

```expected hidden
additive
```

```stdin
5
0 2 7 8 8
2 0 7 8 8
7 7 0 5 5
8 8 5 0 2
8 8 5 2 0
```

```expected hidden
additive
```
:::

:::exercise The first neighbor-joining step {medium}
Compute the `Q` matrix of an integer distance matrix and the pair NJ joins first.

**Input:** `n` (`n >= 3`), then the `n × n` integer matrix.
**Output:** `n` lines with the `Q` matrix (integers, `Q(i,i) = 0`, separated by single spaces), then
`join i j` for the pair `i < j` with the smallest `Q` (ties: smallest `i`, then smallest `j`), then
`limbs a b` with the limb lengths of `i` and `j`, each with exactly 3 decimals.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::size_t N = static_cast<std::size_t>(n);
    std::vector<std::vector<long long>> d(N, std::vector<long long>(N));
    for (auto& row : d)
        for (auto& x : row) std::cin >> x;
    std::vector<long long> R(N, 0);
    for (std::size_t i = 0; i < N; ++i)
        for (std::size_t k = 0; k < N; ++k) R[i] += d[i][k];
    std::size_t bi = 0, bj = 1;
    long long best = 0;
    bool found = false;
    for (std::size_t i = 0; i < N; ++i) {
        for (std::size_t j = 0; j < N; ++j) {
            long long q = i == j ? 0 : static_cast<long long>(n - 2) * d[i][j] - R[i] - R[j];
            std::cout << (j ? " " : "") << q;
            if (i < j && (!found || q < best)) {
                best = q;
                bi = i;
                bj = j;
                found = true;
            }
        }
        std::cout << '\n';
    }
    double delta = static_cast<double>(R[bi] - R[bj]) / static_cast<double>(n - 2);
    double dij = static_cast<double>(d[bi][bj]);
    std::printf("join %zu %zu\nlimbs %.3f %.3f\n", bi, bj, (dij + delta) / 2, (dij - delta) / 2);
}
```

```hint
`R(i)` is a row sum. `Q(i,j) = (n - 2)·D(i,j) - R(i) - R(j)` is an integer when `D` is.
```

```hint
`Δ = (R(i) - R(j)) / (n - 2)` needs floating point: convert before dividing.
```

```stdin
4
0 5 3 6
5 0 6 9
3 6 0 5
6 9 5 0
```

```expected
0 -24 -22 -22
-24 0 -22 -22
-22 -22 0 -24
-22 -22 -24 0
join 0 1
limbs 1.000 4.000
```

```stdin
5
0 2 7 8 8
2 0 7 8 8
7 7 0 5 5
8 8 5 0 2
8 8 5 2 0
```

```expected
0 -44 -28 -24 -24
-44 0 -28 -24 -24
-28 -28 0 -32 -32
-24 -24 -32 0 -40
-24 -24 -32 -40 0
join 0 1
limbs 1.000 1.000
```

```stdin
3
0 3 7
3 0 6
7 6 0
```

```expected hidden
0 -16 -16
-16 0 -16
-16 -16 0
join 0 1
limbs 2.000 1.000
```
:::

:::exercise Neighbor joining {hard}
Run the full neighbor-joining algorithm and print the tree as an edge list.

Rules:
- Leaves are nodes `0..n-1`. New internal nodes get ids `n, n+1, n+2, ...` in the order they are created.
- Keep the active nodes in **increasing id order**. In each step choose the pair `i < j` (by id) with the
  smallest `Q(i,j) = (m - 2)·D(i,j) - R(i) - R(j)` for `m` active nodes; on ties take the smallest `i`, then
  the smallest `j`. Compute `Q` exactly this way: all values are then exact in a `double`.
- Join them with the limb lengths from the lesson, compute the new distances, and repeat until two active nodes
  remain; connect those with an edge of their distance.
- With `n = 2`, the tree is just the edge between the two leaves.

**Input:** `n` (`n >= 2`), then the `n × n` integer distance matrix.
**Output:** every edge in **both** directions as `a->b:len`, one per line, sorted by `a` then `b`
(numerically), with `len` printed with exactly 3 decimals.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <map>
#include <utility>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::size_t cap = 2 * static_cast<std::size_t>(n);
    std::vector<std::vector<double>> D(cap, std::vector<double>(cap, 0.0));
    for (std::size_t i = 0; i < static_cast<std::size_t>(n); ++i)
        for (std::size_t j = 0; j < static_cast<std::size_t>(n); ++j) {
            long long x;
            std::cin >> x;
            D[i][j] = static_cast<double>(x);
        }
    std::vector<int> active;
    for (int i = 0; i < n; ++i) active.push_back(i);
    std::map<std::pair<int, int>, double> edges;
    auto add_edge = [&](int a, int b, double len) {
        edges[{a, b}] = len;
        edges[{b, a}] = len;
    };
    int next = n;
    while (active.size() > 2) {
        double m = static_cast<double>(active.size());
        std::vector<double> R(cap, 0.0);
        for (int i : active)
            for (int k : active) R[static_cast<std::size_t>(i)] += D[static_cast<std::size_t>(i)][static_cast<std::size_t>(k)];
        int bi = -1, bj = -1;
        double best = 0;
        for (std::size_t a = 0; a < active.size(); ++a)
            for (std::size_t b = a + 1; b < active.size(); ++b) {
                auto i = static_cast<std::size_t>(active[a]), j = static_cast<std::size_t>(active[b]);
                double q = (m - 2) * D[i][j] - R[i] - R[j];
                if (bi < 0 || q < best) {
                    best = q;
                    bi = active[a];
                    bj = active[b];
                }
            }
        auto i = static_cast<std::size_t>(bi), j = static_cast<std::size_t>(bj), u = static_cast<std::size_t>(next);
        double delta = (R[i] - R[j]) / (m - 2);
        add_edge(bi, next, (D[i][j] + delta) / 2);
        add_edge(bj, next, (D[i][j] - delta) / 2);
        for (int k : active) {
            auto kk = static_cast<std::size_t>(k);
            D[u][kk] = D[kk][u] = (D[i][kk] + D[j][kk] - D[i][j]) / 2;
        }
        std::vector<int> rest;
        for (int k : active)
            if (k != bi && k != bj) rest.push_back(k);
        rest.push_back(next++);               // the new id is the largest: order is kept
        active = rest;
    }
    add_edge(active[0], active[1], D[static_cast<std::size_t>(active[0])][static_cast<std::size_t>(active[1])]);
    for (const auto& [e, len] : edges) std::printf("%d->%d:%.3f\n", e.first, e.second, len);
}
```

```hint
Allocate the matrix for `2n` nodes up front: there are at most `n - 2` internal nodes. A
`std::map<std::pair<int, int>, double>` of directed edges gives the required output order directly.
```

```hint
Because new ids are always larger than all existing ones, appending the new node at the end keeps the active
list sorted, so iterating it in order implements the tie-break rule.
```

```hint
Compute all `R(i)` from the **current** distances at the start of every step, before any update.
```

```stdin
4
0 23 27 20
23 0 30 28
27 30 0 30
20 28 30 0
```

```expected
0->4:8.000
1->5:13.500
2->5:16.500
3->4:12.000
4->0:8.000
4->3:12.000
4->5:2.000
5->1:13.500
5->2:16.500
5->4:2.000
```

```stdin
4
0 5 3 6
5 0 6 9
3 6 0 5
6 9 5 0
```

```expected
0->4:1.000
1->4:4.000
2->5:1.000
3->5:4.000
4->0:1.000
4->1:4.000
4->5:1.000
5->2:1.000
5->3:4.000
5->4:1.000
```

```stdin
2
0 4
4 0
```

```expected hidden
0->1:4.000
1->0:4.000
```

```stdin
5
0 2 7 8 8
2 0 7 8 8
7 7 0 5 5
8 8 5 0 2
8 8 5 2 0
```

```expected hidden
0->5:1.000
1->5:1.000
2->6:2.000
3->7:1.000
4->7:1.000
5->0:1.000
5->1:1.000
5->6:4.000
6->2:2.000
6->5:4.000
6->7:2.000
7->3:1.000
7->4:1.000
7->6:2.000
```

```stdin
5
0 3 4 3 6
3 0 4 5 7
4 4 0 2 5
3 5 2 0 4
6 7 5 4 0
```

```expected hidden
0->5:1.000
1->5:2.000
2->6:1.125
3->7:0.625
4->7:3.375
5->0:1.000
5->1:2.000
5->6:1.375
6->2:1.125
6->5:1.375
6->7:0.375
7->3:0.625
7->4:3.375
7->6:0.375
```
:::
