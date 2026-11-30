---
title: Distances, Jukes-Cantor and UPGMA
summary: Turning an alignment into a distance matrix, correcting for multiple substitutions with Jukes-Cantor, ultrametric trees and the molecular clock, building trees with UPGMA, and the idea of bootstrap support.
---

## From sequences to distances

**Distance methods** build a tree in two steps: summarize every pair of taxa by a single number, their
evolutionary **distance**, then find a tree whose path lengths fit those numbers. They throw away information
(which sites differ), but they are fast and often good enough.

The simplest distance between two aligned sequences of length `L` is the **p-distance**: the fraction of
sites that differ.

> `p = (number of mismatching sites) / L`

```cpp run
#include <cstdio>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> names{"human", "chimp", "gorilla", "mouse"};
    std::vector<std::string> seq{"ACGTACGTTGCAACGTACGA", "ACGTACGATGCAACGTACGA", "ACGTTCGATGCAACGTTCGA",
                                 "TCGAACCATGGAACTTACCA"};
    std::printf("%-8s", "");
    for (const auto& n : names) std::printf("%8s", n.c_str());
    std::printf("\n");
    for (std::size_t i = 0; i < seq.size(); ++i) {
        std::printf("%-8s", names[i].c_str());
        for (std::size_t j = 0; j < seq.size(); ++j) {
            int diff = 0;
            for (std::size_t s = 0; s < seq[i].size(); ++s) diff += seq[i][s] != seq[j][s];
            std::printf("%8.2f", static_cast<double>(diff) / static_cast<double>(seq[i].size()));
        }
        std::printf("\n");
    }
}
```

```output
           human   chimp gorilla   mouse
human       0.00    0.05    0.15    0.35
chimp       0.05    0.00    0.10    0.30
gorilla     0.15    0.10    0.00    0.40
mouse       0.35    0.30    0.40    0.00
```

(Real alignments have gaps; the usual choice is to skip columns where either sequence has a gap.)

## Multiple hits and the Jukes–Cantor correction

The p-distance **underestimates** how much evolution happened. Over a long time, a site can change more than
once: `A → G → C` shows one difference for two substitutions, and `A → G → A` shows none. As the true amount
of change grows, `p` saturates: two random DNA sequences still agree at a quarter of their sites, so `p` never
exceeds about `0.75`.

The **Jukes–Cantor model** (1969), the simplest model of DNA evolution, assumes every base changes to each of
the other three at the same rate. Under it, the expected p-distance after `d` substitutions per site is
`p = 3/4 · (1 - e^(-4d/3))`. Solving for `d`:

> `d = -3/4 · ln(1 - 4p/3)`

```cpp run
#include <cmath>
#include <cstdio>
#include <initializer_list>

int main() {
    for (double p : {0.01, 0.10, 0.25, 0.50, 0.70, 0.74}) {
        double d = -0.75 * std::log(1.0 - 4.0 * p / 3.0);
        std::printf("p = %.2f   JC distance = %.4f\n", p, d);
    }
}
```

```output
p = 0.01   JC distance = 0.0101
p = 0.10   JC distance = 0.1073
p = 0.25   JC distance = 0.3041
p = 0.50   JC distance = 0.8240
p = 0.70   JC distance = 2.0310
p = 0.74   JC distance = 3.2381
```

For small `p` the correction hardly matters (`d ≈ p`). As `p` approaches `0.75` the distance shoots to
infinity, and for `p >= 0.75` the formula is undefined: the sequences are **saturated**, and no amount of math
recovers how far apart they are. Richer models (Kimura's two-parameter model with different rates for
transitions and transversions, GTR, rate variation across sites) refine the same idea.

## Ultrametric trees and the molecular clock

If mutations accumulate at the same rate along every lineage (a **molecular clock**), then the distance from
any ancestor to all of its descendants is the same: the tree is **ultrametric**, and can be drawn with all
leaves at the same height. Distances on an ultrametric tree satisfy the **three-point condition**:

> For every three taxa `i, j, k`, the two largest of `D(i,j)`, `D(i,k)`, `D(j,k)` are equal.

(Two of the three taxa are more closely related to each other than to the third, and the third is equally far
from both.) A matrix satisfying it comes from exactly one ultrametric tree.

## UPGMA

**UPGMA** (Unweighted Pair Group Method with Arithmetic mean; Sokal and Michener, 1958) builds an ultrametric
tree by repeatedly merging the two closest clusters:

1. Start with each taxon as its own cluster, at height 0.
2. Find the two clusters `A` and `B` with the smallest distance `D(A, B)`.
3. Merge them into a new cluster placed at height `D(A, B) / 2`. The branch to each child is the new height
   minus the child's height.
4. The distance from the merged cluster to any other cluster `C` is the **average** over all pairs of leaves:
   `D(A ∪ B, C) = (|A|·D(A, C) + |B|·D(B, C)) / (|A| + |B|)`.
5. Repeat until one cluster is left.

If the input satisfies the three-point condition, UPGMA recovers the true tree. If the clock is violated
(one lineage evolves faster), UPGMA can get the topology **wrong**, which is why the next lesson's neighbor
joining is the standard distance method.

Distances in a UPGMA run are averages, and comparing averages in floating point invites trouble: two averages
that are mathematically equal may differ in the last bit, and then a tie-break rule silently picks a
different pair on different machines. With integer input distances, keep the **sum** of leaf-pair distances
`S(A, B)` instead (an integer), and compare `S(A,B)/(|A||B|)` with `S(C,D)/(|C||D|)` by
cross-multiplying: `S(A,B)·|C||D| < S(C,D)·|A||B|`. Merging is then just `S(A ∪ B, C) = S(A, C) + S(B, C)`.

```cpp run
#include <cstdio>
#include <string>
#include <vector>

struct Cluster {
    std::string newick;
    long long size;
    double height;
    bool alive = true;
};

int main() {
    std::vector<std::string> names{"A", "B", "C", "D", "E"};
    std::vector<std::vector<long long>> S{{0, 2, 6, 10, 10},   // an ultrametric matrix
                                          {2, 0, 6, 10, 10},
                                          {6, 6, 0, 10, 10},
                                          {10, 10, 10, 0, 4},
                                          {10, 10, 10, 4, 0}};
    std::vector<Cluster> c;
    for (const auto& n : names) c.push_back({n, 1, 0.0});
    for (std::size_t step = 1; step < names.size(); ++step) {
        std::size_t bi = 0, bj = 0;
        bool found = false;
        for (std::size_t i = 0; i < c.size(); ++i)
            for (std::size_t j = i + 1; j < c.size(); ++j) {
                if (!c[i].alive || !c[j].alive) continue;
                // S[i][j] / (size_i * size_j) < S[bi][bj] / (size_bi * size_bj) ?
                if (!found || S[i][j] * c[bi].size * c[bj].size < S[bi][bj] * c[i].size * c[j].size) {
                    bi = i, bj = j, found = true;
                }
            }
        double h = static_cast<double>(S[bi][bj]) / (2.0 * static_cast<double>(c[bi].size * c[bj].size));
        char buf[64];
        std::snprintf(buf, sizeof buf, "%.2f", h - c[bi].height);
        std::string left = c[bi].newick + ":" + buf;
        std::snprintf(buf, sizeof buf, "%.2f", h - c[bj].height);
        std::string right = c[bj].newick + ":" + buf;
        std::printf("merge %s + %s at height %.2f\n", c[bi].newick.c_str(), c[bj].newick.c_str(), h);
        c[bi] = {"(" + left + "," + right + ")", c[bi].size + c[bj].size, h};
        c[bj].alive = false;
        for (std::size_t k = 0; k < c.size(); ++k) {       // the merged cluster lives in slot bi
            S[bi][k] += S[bj][k];
            S[k][bi] = S[bi][k];
        }
    }
    for (const auto& cl : c)
        if (cl.alive) std::printf("%s;\n", cl.newick.c_str());
}
```

```output
merge A + B at height 1.00
merge D + E at height 2.00
merge (A:1.00,B:1.00) + C at height 3.00
merge ((A:1.00,B:1.00):2.00,C:3.00) + (D:2.00,E:2.00) at height 5.00
(((A:1.00,B:1.00):2.00,C:3.00):2.00,(D:2.00,E:2.00):3.00);
```

Reusing slot `bi` for the merged cluster keeps the matrix square; dead slots are skipped. That is O(n²) work per
merge and O(n³) overall, fine for hundreds of taxa.

## How sure are we? Bootstrapping

Any method outputs **a** tree. Is a clade in it well supported by the data, or an accident of which sites
happened to be sequenced? Felsenstein's **bootstrap** (1985) estimates this by resampling:

1. Make a **replicate** alignment of the same length by drawing columns of the original alignment **at random,
   with replacement** (some columns appear several times, some not at all).
2. Build a tree from the replicate with the same method.
3. Repeat `B` times (typically 100 to 1000). The **support** of a clade is the percentage of replicate trees
   that contain it.

A clade found in 95% of replicates is robust to the sampling of sites; one found in 40% is not. (It is not a
probability that the clade is true, but a measure of how consistently the data point to it.)

Bootstrapping needs random numbers, and an exercise needs **reproducible** ones, so this track specifies its
generator exactly: **splitmix64**, a tiny, high-quality 64-bit generator. A column index is
`next() % L`.

```cpp run
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

struct SplitMix64 {
    std::uint64_t state;
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    }
};

int main() {
    std::vector<std::string> aln{"ACGTACGT", "ACGTTCGA", "TCGATCGA"};
    std::size_t L = aln[0].size();
    SplitMix64 rng{42};
    for (int rep = 1; rep <= 2; ++rep) {
        std::vector<std::size_t> cols;
        for (std::size_t i = 0; i < L; ++i) cols.push_back(static_cast<std::size_t>(rng.next() % L));
        std::cout << "replicate " << rep << " columns:";
        for (auto c : cols) std::cout << ' ' << c;
        std::cout << '\n';
        for (const auto& s : aln) {
            std::string r;
            for (auto c : cols) r += s[c];
            std::cout << "  " << r << '\n';
        }
    }
}
```

```output
replicate 1 columns: 5 3 2 4 2 6 5 4
  CTGAGGCA
  CTGTGGCT
  CAGTGGCT
replicate 2 columns: 5 6 7 6 6 7 4 2
  CGTGGTAG
  CGAGGATG
  CGAGGATG
```

(`next() % L` is very slightly biased toward small values when `L` doesn't divide 2^64; for bootstrapping that
doesn't matter, and what matters here is that everyone gets the same numbers.)

:::quiz
Two aligned sequences of length 200 differ at 30 sites. What is the p-distance, and is the Jukes–Cantor
distance larger or smaller?

- [ ] 0.30; smaller
- [x] 0.15; larger
- [ ] 0.15; smaller
- [ ] 30; equal

`p = 30/200 = 0.15`. JC corrects for hidden multiple substitutions, so it is always at least `p`:
`-0.75·ln(1 - 0.2) ≈ 0.167`.
:::

:::quiz
Which matrix satisfies the three-point (ultrametric) condition for taxa A, B, C? (`D(A,B), D(A,C), D(B,C)`)

- [ ] 2, 4, 6
- [x] 2, 6, 6
- [ ] 6, 2, 4
- [ ] 2, 2, 6

The two largest values must be equal. In `2, 6, 6`, A and B are close and C is equally far (6) from both.
`2, 2, 6` fails: the largest value, 6, is not matched.
:::

## Exercises

:::exercise p-distance matrix {easy}
Compute the p-distance matrix of a set of aligned sequences.

**Input:** `n`, then `n` lines `name sequence` (all sequences have the same length `L >= 1`).
**Output:** `n` lines; line `i` holds the distances from taxon `i` to taxa `0..n-1`, each printed with exactly 4
decimals and separated by single spaces.

```cpp starter
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> seq(static_cast<std::size_t>(n));
    for (auto& s : seq) {
        std::string name;
        std::cin >> name >> s;
    }
    std::cout << std::fixed << std::setprecision(4);
    for (const auto& a : seq) {
        for (std::size_t j = 0; j < seq.size(); ++j) {
            int diff = 0;
            for (std::size_t s = 0; s < a.size(); ++s) diff += a[s] != seq[j][s];
            std::cout << (j ? " " : "") << static_cast<double>(diff) / static_cast<double>(a.size());
        }
        std::cout << '\n';
    }
}
```

```hint
Count mismatches as an integer and divide once, converting to `double` first: `diff / L` with two integers
would be integer division and print `0.0000`.
```

```stdin
4
human ACGTACGTTGCAACGTACGA
chimp ACGTACGATGCAACGTACGA
gorilla ACGTTCGATGCAACGTTCGA
mouse TCGAACCATGGAACTTACCA
```

```expected
0.0000 0.0500 0.1500 0.3500
0.0500 0.0000 0.1000 0.3000
0.1500 0.1000 0.0000 0.4000
0.3500 0.3000 0.4000 0.0000
```

```stdin
2
x ACG
y ACG
```

```expected
0.0000 0.0000
0.0000 0.0000
```

```stdin
3
s1 AACCGGTTAC
s2 TTGGCCAAGT
s3 AACCGGTTGT
```

```expected hidden
0.0000 1.0000 0.2000
1.0000 0.0000 0.8000
0.2000 0.8000 0.0000
```
:::

:::exercise Jukes-Cantor distances {medium}
Compute the Jukes–Cantor distance matrix `d = -3/4 · ln(1 - 4p/3)` from aligned sequences, where `p` is the
p-distance.

**Input:** `n`, then `n` lines `name sequence` (equal lengths).
**Output:** `n` lines of `n` values separated by single spaces: each distance with exactly 4 decimals, or `inf`
when `p >= 0.75` (saturated).

```cpp starter
#include <cmath>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <cmath>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> seq(static_cast<std::size_t>(n));
    for (auto& s : seq) {
        std::string name;
        std::cin >> name >> s;
    }
    std::cout << std::fixed << std::setprecision(4);
    for (const auto& a : seq) {
        for (std::size_t j = 0; j < seq.size(); ++j) {
            long long diff = 0;
            for (std::size_t s = 0; s < a.size(); ++s) diff += a[s] != seq[j][s];
            if (j) std::cout << ' ';
            // p >= 3/4  <=>  4 * diff >= 3 * L, exactly, in integers
            if (4 * diff >= 3 * static_cast<long long>(a.size())) {
                std::cout << "inf";
                continue;
            }
            if (diff == 0) {                       // avoid printing -0.0000
                std::cout << 0.0;
                continue;
            }
            double p = static_cast<double>(diff) / static_cast<double>(a.size());
            std::cout << -0.75 * std::log(1.0 - 4.0 * p / 3.0);
        }
        std::cout << '\n';
    }
}
```

```hint
Test saturation with integers, `4 * diff >= 3 * L`, rather than `p >= 0.75` in floating point: with `L = 4`
and 3 differences, `p` is exactly at the boundary.
```

```hint
Watch the diagonal: `-0.75 * std::log(1.0)` is `-0.75 * +0.0`, which is **negative zero**, and it prints as
`-0.0000`. Print `0.0000` explicitly when there are no differences.
```

```stdin
3
a ACGTACGTAC
b ACGTACGTTT
c TCGAACCTAA
```

```expected
0.0000 0.2326 0.5716
0.2326 0.0000 0.8240
0.5716 0.8240 0.0000
```

```stdin
2
x ACGT
y TGCA
```

```expected
0.0000 inf
inf 0.0000
```

```stdin
3
p AAAA
q AAAT
r CCCT
```

```expected hidden
0.0000 0.3041 inf
0.3041 0.0000 inf
inf inf 0.0000
```
:::

:::exercise Is it ultrametric? {medium}
Check the three-point condition on an integer distance matrix.

**Input:** `n` (`n >= 3`), then an `n × n` symmetric matrix of non-negative integers with zero diagonal.
**Output:** `ultrametric` if for every `i < j < k` the two largest of `D(i,j), D(i,k), D(j,k)` are equal.
Otherwise `violated by i j k` for the first violating triple in lexicographic order of `(i, j, k)` (0-based).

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
        for (int j = i + 1; j < n; ++j)
            for (int k = j + 1; k < n; ++k) {
                std::vector<long long> v{D(i, j), D(i, k), D(j, k)};
                std::sort(v.begin(), v.end());
                if (v[1] != v[2]) {
                    std::cout << "violated by " << i << ' ' << j << ' ' << k << '\n';
                    return 0;
                }
            }
    std::cout << "ultrametric\n";
}
```

```hint
Sort the three values; the condition is `v[1] == v[2]`.
```

```stdin
5
0 2 6 10 10
2 0 6 10 10
6 6 0 10 10
10 10 10 0 4
10 10 10 4 0
```

```expected
ultrametric
```

```stdin
4
0 3 4 5
3 0 5 6
4 5 0 7
5 6 7 0
```

```expected
violated by 0 1 2
```

```stdin
4
0 2 4 4
2 0 4 5
4 4 0 3
4 5 3 0
```

```expected hidden
violated by 0 1 3
```

```stdin
3
0 5 5
5 0 5
5 5 0
```

```expected hidden
ultrametric
```
:::

:::exercise UPGMA to Newick {hard}
Build the UPGMA tree of an integer distance matrix and print it in Newick, following these rules exactly:

- A cluster's **id** is the smallest input index of its taxa.
- At each step merge the pair of clusters with the smallest average distance. Compare averages **exactly** (as
  fractions; integer cross-multiplication). On ties, take the pair with the smallest `(id1, id2)`, where
  `id1 < id2`, in lexicographic order.
- The merged cluster is written `(X:bx,Y:by)` where `X` is the child with the **smaller id**, and `bx`, `by`
  are the branch lengths: the new height `D(X, Y) / 2` minus the child's height. Leaves are written by name and
  have height 0.
- Branch lengths are printed with exactly 3 decimals. The final tree ends with `;` and has no root length.

**Input:** `n` (`n >= 2`), then `n` lines `name d1 d2 ... dn` (a symmetric matrix of non-negative integers with
zero diagonal).
**Output:** the Newick string.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

struct Cluster {
    std::string newick;
    long long size;
    long long num, den;     // height = num / den
    int id;
    bool alive;
};

std::string fmt(double x) {
    char buf[64];
    std::snprintf(buf, sizeof buf, "%.3f", x);
    return buf;
}

int main() {
    int n;
    std::cin >> n;
    std::size_t N = static_cast<std::size_t>(n);
    std::vector<Cluster> c(N);
    std::vector<std::vector<long long>> S(N, std::vector<long long>(N));
    for (std::size_t i = 0; i < N; ++i) {
        std::cin >> c[i].newick;
        for (auto& x : S[i]) std::cin >> x;
        c[i].size = 1;
        c[i].num = 0;
        c[i].den = 1;
        c[i].id = static_cast<int>(i);
        c[i].alive = true;
    }
    for (int step = 1; step < n; ++step) {
        std::size_t bi = 0, bj = 0;
        bool found = false;
        for (std::size_t i = 0; i < N; ++i)
            for (std::size_t j = 0; j < N; ++j) {
                if (i == j || !c[i].alive || !c[j].alive || c[i].id > c[j].id) continue;
                if (!found) {
                    bi = i, bj = j, found = true;
                    continue;
                }
                long long lhs = S[i][j] * c[bi].size * c[bj].size, rhs = S[bi][bj] * c[i].size * c[j].size;
                bool better = lhs < rhs ||
                              (lhs == rhs && (c[i].id < c[bi].id || (c[i].id == c[bi].id && c[j].id < c[bj].id)));
                if (better) bi = i, bj = j;
            }
        // new height h = S / (2 |A| |B|)
        long long hnum = S[bi][bj], hden = 2 * c[bi].size * c[bj].size;
        double h = static_cast<double>(hnum) / static_cast<double>(hden);
        auto branch = [&](const Cluster& ch) { return h - static_cast<double>(ch.num) / static_cast<double>(ch.den); };
        std::string merged = "(" + c[bi].newick + ":" + fmt(branch(c[bi])) + "," + c[bj].newick + ":" + fmt(branch(c[bj])) + ")";
        c[bi] = {merged, c[bi].size + c[bj].size, hnum, hden, c[bi].id, true};
        c[bj].alive = false;
        for (std::size_t k = 0; k < N; ++k) {
            S[bi][k] += S[bj][k];
            S[k][bi] = S[bi][k];
        }
    }
    for (const auto& cl : c)
        if (cl.alive) std::cout << cl.newick << ";\n";
}
```

```hint
Keep `S(X, Y)`, the **sum** of all leaf-pair distances between two clusters, instead of the average. The
average is `S / (|X|·|Y|)`, merging is `S(X ∪ Y, Z) = S(X, Z) + S(Y, Z)`, and comparisons are exact with integer
cross-multiplication.
```

```hint
Iterate over pairs so that the first member always has the smaller id, and replace the best pair only when the
new one is strictly closer, or equally close with a smaller `(id1, id2)`.
```

```hint
Store the merged cluster in the slot of the child with the smaller id: then the slot's id stays the smallest
taxon index, as the rules require.
```

```stdin
5
A 0 2 6 10 10
B 2 0 6 10 10
C 6 6 0 10 10
D 10 10 10 0 4
E 10 10 10 4 0
```

```expected
(((A:1.000,B:1.000):2.000,C:3.000):2.000,(D:2.000,E:2.000):3.000);
```

```stdin
4
w 0 3 4 3
x 3 0 4 5
y 4 4 0 2
z 3 5 2 0
```

```expected
((w:1.500,x:1.500):0.500,(y:1.000,z:1.000):1.000);
```

```stdin
2
P 0 7
Q 7 0
```

```expected hidden
(P:3.500,Q:3.500);
```

```stdin
4
a 0 4 4 4
b 4 0 4 4
c 4 4 0 4
d 4 4 4 0
```

```expected hidden
(((a:2.000,b:2.000):0.000,c:2.000):0.000,d:2.000);
```

```stdin
6
s1 0 5 9 9 8 11
s2 5 0 10 10 9 12
s3 9 10 0 8 7 10
s4 9 10 8 0 3 9
s5 8 9 7 3 0 8
s6 11 12 10 9 8 0
```

```expected hidden
((s1:2.500,s2:2.500):2.375,((s3:3.750,(s4:1.500,s5:1.500):2.250):0.750,s6:4.500):0.375);
```
:::
