---
title: "Phylogenetics: Challenges"
summary: Hard tree problems, from a full Newick tree-statistics tool and neighbor joining with canonical Newick output to reproducible bootstrap support, Sankoff weighted parsimony and the unrooted Robinson-Foulds distance.
---

These problems are **hard**. Each one is a small but complete phylogenetics tool, and each is specified so that
there is exactly one correct output: tree outputs follow a stated canonical order, ties have stated rules, and
randomness comes from the splitmix64 generator of the distances lesson. You'll want the recursive-descent Newick
parser from the Newick lesson; copy it, it's allowed.

## Warm-up: predict the output

:::quiz
UPGMA and neighbor joining are both run on an **ultrametric** matrix. Which statement is true?

- [ ] They always give different trees.
- [x] They give the same topology (the true one), up to how ties are broken.
- [ ] Only UPGMA is correct; NJ needs a molecular clock to violate.
- [ ] Only NJ is correct; UPGMA ignores branch lengths.

An ultrametric matrix is additive, so NJ reconstructs the true tree; and it satisfies the three-point condition,
so UPGMA does too. The difference is that UPGMA also places the root, while NJ gives an unrooted tree.
:::

:::quiz
How many non-trivial splits does an unrooted **binary** tree with `n` leaves have, and what is the largest
possible Robinson–Foulds distance between two such trees?

- [ ] `n - 2` splits; RF at most `n - 2`
- [x] `n - 3` splits; RF at most `2(n - 3)`
- [ ] `2n - 3` splits; RF at most `2n - 3`
- [ ] `n` splits; RF at most `2n`

An unrooted binary tree has `2n - 3` edges, `n` of which lead to leaves (trivial splits), leaving `n - 3`
internal edges. Two trees that share none of them are at distance `(n - 3) + (n - 3)`.
:::

## Problems

:::exercise Tree statistics from Newick {hard}
Write a tool that reads a tree in Newick and reports its basic statistics.

Branch lengths are non-negative decimals with **at most two digits after the point** (`2`, `0.5`, `1.25`; a
missing length counts as 0, and the root's own length, if any, is ignored). Distances are sums of branch
lengths, so equal distances computed along different paths can differ in the last bit of a `double`, and then
"the largest" depends on the order of additions. Avoid that: **parse lengths into integer hundredths** and do all
arithmetic in integers.

**Input:** one line, a rooted tree in Newick with unique leaf names (at least 2 leaves); internal names are
optional and ignored.
**Output:** exactly these lines, with all distances printed with 2 decimals:
1. `leaves: L`
2. `internal: I`
3. `binary: yes` if every internal node has exactly two children, otherwise `binary: no`
4. `total length: X`, the sum of all branch lengths
5. `height: X (leaf)`, the largest root-to-leaf distance and the leaf reaching it (ties: alphabetically
   smallest name)
6. `diameter: X (a, b)`, the largest distance between two leaves and the pair reaching it, with `a < b`
   alphabetically (ties: the lexicographically smallest pair `(a, b)`)

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string s;
    std::getline(std::cin, s);
}
```

```cpp solution
#include <cctype>
#include <cstdio>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Node {
    std::string name;
    long long len = 0;    // hundredths
    int parent = -1;
    std::vector<int> children;
};

struct Parser {
    std::string s;
    std::size_t i = 0;
    std::vector<Node> nodes;
    static bool special(char c) { return c == '(' || c == ')' || c == ',' || c == ':' || c == ';' || std::isspace(static_cast<unsigned char>(c)); }
    void skip() { while (i < s.size() && std::isspace(static_cast<unsigned char>(s[i]))) ++i; }
    long long hundredths() {
        long long whole = 0, frac = 0;
        int digits = 0;
        while (i < s.size() && std::isdigit(static_cast<unsigned char>(s[i]))) whole = whole * 10 + (s[i++] - '0');
        if (i < s.size() && s[i] == '.') {
            ++i;
            while (i < s.size() && std::isdigit(static_cast<unsigned char>(s[i]))) {
                if (digits < 2) frac = frac * 10 + (s[i] - '0');
                ++digits;
                ++i;
            }
        }
        if (digits == 1) frac *= 10;
        return whole * 100 + frac;
    }
    int subtree(int parent) {
        int id = static_cast<int>(nodes.size());
        nodes.emplace_back();
        nodes.back().parent = parent;
        skip();
        if (i < s.size() && s[i] == '(') {
            ++i;
            while (true) {
                int c = subtree(id);
                nodes[static_cast<std::size_t>(id)].children.push_back(c);
                skip();
                if (s[i++] == ')') break;
            }
        }
        skip();
        std::string label;
        while (i < s.size() && !special(s[i])) label += s[i++];
        nodes[static_cast<std::size_t>(id)].name = label;
        skip();
        if (i < s.size() && s[i] == ':') {
            ++i;
            skip();
            nodes[static_cast<std::size_t>(id)].len = hundredths();
        }
        return id;
    }
};

std::string fmt(long long h) {
    char buf[32];
    std::snprintf(buf, sizeof buf, "%lld.%02lld", h / 100, h % 100);
    return buf;
}

int main() {
    Parser p;
    std::getline(std::cin, p.s);
    p.subtree(-1);
    std::vector<Node>& t = p.nodes;
    t[0].len = 0;                                            // ignore the root's own length
    std::vector<long long> depth(t.size(), 0);
    std::vector<int> level(t.size(), 0);
    for (std::size_t v = 1; v < t.size(); ++v) {             // preorder: parents come first
        auto par = static_cast<std::size_t>(t[v].parent);
        depth[v] = depth[par] + t[v].len;
        level[v] = level[par] + 1;
    }
    std::vector<int> leaves;
    int internal = 0;
    bool binary = true;
    long long total = 0;
    for (std::size_t v = 0; v < t.size(); ++v) {
        total += t[v].len;
        if (t[v].children.empty()) leaves.push_back(static_cast<int>(v));
        else {
            ++internal;
            if (t[v].children.size() != 2) binary = false;
        }
    }
    int hLeaf = -1;
    for (int v : leaves) {
        auto uv = static_cast<std::size_t>(v), uh = static_cast<std::size_t>(hLeaf);
        if (hLeaf < 0 || depth[uv] > depth[uh] || (depth[uv] == depth[uh] && t[uv].name < t[uh].name)) hLeaf = v;
    }
    auto dist = [&](int a, int b) {
        long long d = 0;
        auto x = static_cast<std::size_t>(a), y = static_cast<std::size_t>(b);
        while (level[x] > level[y]) { d += t[x].len; x = static_cast<std::size_t>(t[x].parent); }
        while (level[y] > level[x]) { d += t[y].len; y = static_cast<std::size_t>(t[y].parent); }
        while (x != y) {
            d += t[x].len + t[y].len;
            x = static_cast<std::size_t>(t[x].parent);
            y = static_cast<std::size_t>(t[y].parent);
        }
        return d;
    };
    long long best = -1;
    std::pair<std::string, std::string> bestPair;
    for (std::size_t i = 0; i < leaves.size(); ++i)
        for (std::size_t j = i + 1; j < leaves.size(); ++j) {
            std::string a = t[static_cast<std::size_t>(leaves[i])].name, b = t[static_cast<std::size_t>(leaves[j])].name;
            if (b < a) std::swap(a, b);
            long long d = dist(leaves[i], leaves[j]);
            if (d > best || (d == best && std::make_pair(a, b) < bestPair)) {
                best = d;
                bestPair = {a, b};
            }
        }
    std::cout << "leaves: " << leaves.size() << '\n' << "internal: " << internal << '\n';
    std::cout << "binary: " << (binary ? "yes" : "no") << '\n';
    std::cout << "total length: " << fmt(total) << '\n';
    std::cout << "height: " << fmt(depth[static_cast<std::size_t>(hLeaf)]) << " (" << t[static_cast<std::size_t>(hLeaf)].name << ")\n";
    std::cout << "diameter: " << fmt(best) << " (" << bestPair.first << ", " << bestPair.second << ")\n";
}
```

```hint
Parse a length by hand: digits before the point give the whole part, up to two digits after it give
hundredths (`.5` is 50 hundredths, `.25` is 25). Print `h` hundredths as `h / 100`, a point, and `h % 100` padded
to two digits.
```

```hint
The parser creates nodes in preorder, so every parent has a smaller index than its children: one forward loop
over the nodes computes all depths.
```

```hint
For the diameter, the distance between two leaves goes through their lowest common ancestor. With at most a few
hundred leaves, trying every pair is fine.
```

```stdin
((A:1.0,B:2.0)x:1.5,(C:0.5,(D:0.25,E:0.75)z:1.0)y:0.5)root;
```

```expected
leaves: 5
internal: 4
binary: yes
total length: 7.50
height: 3.50 (B)
diameter: 5.75 (B, E)
```

```stdin
(Human:0.1,Chimp:0.12,(Mouse:0.3,Rat:0.28):0.45):0.7;
```

```expected
leaves: 4
internal: 2
binary: no
total length: 1.25
height: 0.75 (Mouse)
diameter: 0.87 (Chimp, Mouse)
```

```stdin
((a:1,b:1):1,(c:1,d:1):1);
```

```expected hidden
leaves: 4
internal: 3
binary: yes
total length: 6.00
height: 2.00 (a)
diameter: 4.00 (a, c)
```

```stdin
(((p:0.05,q:0.15):2.2,r:2.3)s:0.1,(t,u:0.4):1.95);
```

```expected hidden
leaves: 5
internal: 4
binary: yes
total length: 7.15
height: 2.45 (q)
diameter: 4.80 (q, u)
```

```stdin
(X:3.5,Y:1.25);
```

```expected hidden
leaves: 2
internal: 1
binary: yes
total length: 4.75
height: 3.50 (X)
diameter: 4.75 (X, Y)
```
:::

:::exercise Neighbor joining in Newick {hard}
Run neighbor joining and print the resulting **unrooted** tree as Newick, in a canonical form.

The NJ rules are exactly those of the neighbor-joining exercise: leaves `0..n-1` in input order, internal nodes
`n, n+1, ...` in creation order, active nodes in increasing id order, `Q(i,j) = (m-2)·D(i,j) - R(i) - R(j)` with
ties broken by the smallest `i` then `j`, the usual limb lengths and distance update, and the last two active
nodes connected by an edge of their distance.

Print the tree **rooted at the internal node that taxon 0 is attached to**. Every node's children (for the
root: all of its neighbours) are ordered by the **smallest taxon index** in their subtree. Leaves are written by
name, internal nodes have no name, and every node except the root is followed by `:length` with exactly 3
decimals. End with `;`.

**Input:** `n` (`n >= 3`), then `n` lines `name d1 ... dn` (an integer matrix).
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
#include <algorithm>
#include <cstdio>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Tree {
    std::vector<std::vector<std::pair<int, double>>> adj;
    std::vector<std::string> names;
    int n;

    int min_leaf(int v, int from) const {
        int best = v < n ? v : 1 << 30;
        for (auto [u, len] : adj[static_cast<std::size_t>(v)])
            if (u != from) best = std::min(best, min_leaf(u, v));
        return best;
    }
    std::string newick(int v, int from) const {
        if (v < n) return names[static_cast<std::size_t>(v)];
        std::vector<std::pair<int, std::string>> parts;
        for (auto [u, len] : adj[static_cast<std::size_t>(v)]) {
            if (u == from) continue;
            char buf[64];
            std::snprintf(buf, sizeof buf, ":%.3f", len);
            parts.emplace_back(min_leaf(u, v), newick(u, v) + buf);
        }
        std::sort(parts.begin(), parts.end());
        std::string s = "(";
        for (std::size_t i = 0; i < parts.size(); ++i) s += (i ? "," : "") + parts[i].second;
        return s + ")";
    }
};

int main() {
    int n;
    std::cin >> n;
    std::size_t cap = 2 * static_cast<std::size_t>(n);
    Tree tree;
    tree.n = n;
    tree.names.resize(static_cast<std::size_t>(n));
    tree.adj.resize(cap);
    std::vector<std::vector<double>> D(cap, std::vector<double>(cap, 0.0));
    for (std::size_t i = 0; i < static_cast<std::size_t>(n); ++i) {
        std::cin >> tree.names[i];
        for (std::size_t j = 0; j < static_cast<std::size_t>(n); ++j) {
            long long x;
            std::cin >> x;
            D[i][j] = static_cast<double>(x);
        }
    }
    auto link = [&](int a, int b, double len) {
        tree.adj[static_cast<std::size_t>(a)].push_back({b, len});
        tree.adj[static_cast<std::size_t>(b)].push_back({a, len});
    };
    std::vector<int> active;
    for (int i = 0; i < n; ++i) active.push_back(i);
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
        link(bi, next, (D[i][j] + delta) / 2);
        link(bj, next, (D[i][j] - delta) / 2);
        for (int k : active) {
            auto kk = static_cast<std::size_t>(k);
            D[u][kk] = D[kk][u] = (D[i][kk] + D[j][kk] - D[i][j]) / 2;
        }
        std::vector<int> rest;
        for (int k : active)
            if (k != bi && k != bj) rest.push_back(k);
        rest.push_back(next++);
        active = rest;
    }
    link(active[0], active[1], D[static_cast<std::size_t>(active[0])][static_cast<std::size_t>(active[1])]);
    int root = tree.adj[0][0].first;            // taxon 0 has exactly one neighbour
    std::cout << tree.newick(root, -1) << ";\n";
}
```

```hint
Store the NJ result as an undirected adjacency list with edge lengths. Rooting at a node is then just "start a
DFS there and never walk back to the node you came from".
```

```hint
A small helper `min_leaf(v, from)` returns the smallest taxon index in the subtree of `v` when entered from
`from`. Sort each node's children by it before printing.
```

```hint
The root has three or more neighbours (one of them is taxon 0 itself). It has no `:length`; every other node,
leaf or internal, does.
```

```stdin
4
A 0 5 3 6
B 5 0 6 9
C 3 6 0 5
D 6 9 5 0
```

```expected
(A:1.000,B:4.000,(C:1.000,D:4.000):1.000);
```

```stdin
5
s1 0 2 7 8 8
s2 2 0 7 8 8
s3 7 7 0 5 5
s4 8 8 5 0 2
s5 8 8 5 2 0
```

```expected
(s1:1.000,s2:1.000,(s3:2.000,(s4:1.000,s5:1.000):2.000):4.000);
```

```stdin
3
x 0 3 7
y 3 0 6
z 7 6 0
```

```expected hidden
(x:2.000,y:1.000,z:5.000);
```

```stdin
5
a 0 3 4 3 6
b 3 0 4 5 7
c 4 4 0 2 5
d 3 5 2 0 4
e 6 7 5 4 0
```

```expected hidden
(a:1.000,b:2.000,(c:1.125,(d:0.625,e:3.375):0.375):1.375);
```

```stdin
6
Dog 0 16 18 30 34 34
Cat 16 0 12 26 30 30
Seal 18 12 0 22 26 26
Bear 30 26 22 0 14 22
Wolf 34 30 26 14 0 20
Fox 34 30 26 22 20 0
```

```expected hidden
(Dog:10.250,Cat:5.750,(Seal:4.500,((Bear:6.500,Wolf:7.500):2.500,Fox:11.500):10.000):2.500);
```
:::

:::exercise Bootstrap support for UPGMA clades {hard}
Estimate how well the data support each clade of a UPGMA tree, with a reproducible bootstrap.

1. **Distances.** For an alignment, the distance between two taxa is their number of mismatching columns (all
   sequences have the same length `L`, so this is `L ×` the p-distance).
2. **UPGMA** exactly as in the UPGMA exercise: cluster id = smallest taxon index, exact comparison of averages,
   ties by the smallest `(id1, id2)`.
3. **The reference tree** is UPGMA on the original alignment. Its **clades** are the clusters created by its
   merges, except the last merge (the root, which contains every taxon).
4. **Replicates.** Seed one splitmix64 generator with `seed`. For each replicate `b = 1..B` in order, draw `L`
   column indices, each `next() % L`, and build the replicate alignment from those columns in that order. Run
   UPGMA on it and collect its clades the same way.
5. The **support** of a reference clade is the number of replicates whose tree contains a clade with exactly the
   same set of taxa.

The generator, exactly:

```cpp
struct SplitMix64 {
    std::uint64_t state;
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    }
};
```

**Input:** `n` (`n >= 3`), `B` and `seed`, then `n` lines `name sequence`.
**Output:** the reference tree topology in Newick without lengths (each merge written `(X,Y)` with the
smaller-id cluster first, ending with `;`). Then one line per reference clade **in the order the merges created
them**: `{names} support/B`, with the names inside the braces in input order and comma-separated, e.g.
`{human,chimp} 97/100`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n, B;
    std::uint64_t seed;
    std::cin >> n >> B >> seed;
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <set>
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

struct Result {
    std::string newick;
    std::vector<std::vector<int>> clades;    // taxon indices, sorted, in merge order (root excluded)
};

Result upgma(std::vector<std::vector<long long>> S, const std::vector<std::string>& names) {
    std::size_t n = names.size();
    std::vector<std::string> nw(names);
    std::vector<std::vector<int>> members(n);
    std::vector<long long> size(n, 1);
    std::vector<bool> alive(n, true);
    for (std::size_t i = 0; i < n; ++i) members[i] = {static_cast<int>(i)};
    Result res;
    for (std::size_t step = 1; step < n; ++step) {
        std::size_t bi = 0, bj = 0;
        bool found = false;
        for (std::size_t i = 0; i < n; ++i)                 // slot i holds the cluster with id i
            for (std::size_t j = i + 1; j < n; ++j) {
                if (!alive[i] || !alive[j]) continue;
                if (!found || S[i][j] * size[bi] * size[bj] < S[bi][bj] * size[i] * size[j]) {
                    bi = i;
                    bj = j;
                    found = true;
                }
            }
        nw[bi] = "(" + nw[bi] + "," + nw[bj] + ")";
        members[bi].insert(members[bi].end(), members[bj].begin(), members[bj].end());
        std::sort(members[bi].begin(), members[bi].end());
        size[bi] += size[bj];
        alive[bj] = false;
        for (std::size_t k = 0; k < n; ++k) {
            S[bi][k] += S[bj][k];
            S[k][bi] = S[bi][k];
        }
        if (step + 1 < n) res.clades.push_back(members[bi]);
        else res.newick = nw[bi] + ";";
    }
    return res;
}

std::vector<std::vector<long long>> mismatches(const std::vector<std::string>& seq) {
    std::size_t n = seq.size();
    std::vector<std::vector<long long>> S(n, std::vector<long long>(n, 0));
    for (std::size_t i = 0; i < n; ++i)
        for (std::size_t j = 0; j < n; ++j)
            for (std::size_t c = 0; c < seq[i].size(); ++c) S[i][j] += seq[i][c] != seq[j][c];
    return S;
}

int main() {
    int n, B;
    std::uint64_t seed;
    std::cin >> n >> B >> seed;
    std::vector<std::string> names(static_cast<std::size_t>(n)), seq(static_cast<std::size_t>(n));
    for (int i = 0; i < n; ++i) std::cin >> names[static_cast<std::size_t>(i)] >> seq[static_cast<std::size_t>(i)];
    std::size_t L = seq[0].size();

    Result ref = upgma(mismatches(seq), names);
    std::vector<int> support(ref.clades.size(), 0);
    SplitMix64 rng{seed};
    for (int b = 0; b < B; ++b) {
        std::vector<std::size_t> cols(L);
        for (auto& c : cols) c = static_cast<std::size_t>(rng.next() % L);
        std::vector<std::string> rep(seq.size());
        for (std::size_t i = 0; i < seq.size(); ++i)
            for (auto c : cols) rep[i] += seq[i][c];
        Result r = upgma(mismatches(rep), names);
        std::set<std::vector<int>> have(r.clades.begin(), r.clades.end());
        for (std::size_t k = 0; k < ref.clades.size(); ++k)
            if (have.count(ref.clades[k])) ++support[k];
    }
    std::cout << ref.newick << '\n';
    for (std::size_t k = 0; k < ref.clades.size(); ++k) {
        std::cout << '{';
        for (std::size_t i = 0; i < ref.clades[k].size(); ++i)
            std::cout << (i ? "," : "") << names[static_cast<std::size_t>(ref.clades[k][i])];
        std::cout << "} " << support[k] << '/' << B << '\n';
    }
}
```

```hint
Write UPGMA once as a function that returns both the Newick topology and the list of clades (as sorted vectors
of taxon indices). Call it for the reference alignment and for every replicate.
```

```hint
Keeping each merged cluster in the slot of its smaller-id child means slot `i` always holds the cluster whose id
is `i`. Then scanning pairs `i < j` in order and replacing only on a strictly smaller average implements the
tie-break rule.
```

```hint
Use **one** generator for the whole run: replicate 2 continues where replicate 1 stopped. Reseeding per replicate
gives different numbers.
```

```stdin
4 10 42
human ACGTACGTTGCAACGTACGA
chimp ACGTACGATGCAACGTACGA
gorilla ACGTTCGATGCAACGTTCGA
mouse TCGAACCATGGAACTTACCA
```

```expected
(((human,chimp),gorilla),mouse);
{human,chimp} 9/10
{human,chimp,gorilla} 10/10
```

```stdin
5 20 7
A AAAAAAAAAA
B AAAAAAAAAT
C AAAAACCCCC
D AAAAACCCCG
E GGGGGGGGGG
```

```expected
(((A,B),(C,D)),E);
{A,B} 20/20
{C,D} 20/20
{A,B,C,D} 20/20
```

```stdin
3 5 1
x ACGT
y ACGA
z TTTT
```

```expected hidden
((x,y),z);
{x,y} 5/5
```

```stdin
6 50 2024
t1 ACGTTGCAACGTAGCT
t2 ACGTTGCAACGAAGCT
t3 ACGATGCTACGTTGCT
t4 TCGATGCTACGTTGCA
t5 TGGATCCTACCTTGCA
t6 TGGATCCTTCCTTGAA
```

```expected hidden
(((t1,t2),(t3,t4)),(t5,t6));
{t1,t2} 42/50
{t3,t4} 25/50
{t5,t6} 35/50
{t1,t2,t3,t4} 16/50
```
:::

:::exercise Weighted parsimony with Sankoff {hard}
Fitch charges 1 for every change. Real substitutions don't behave that way: **transitions** (`A ↔ G`, `C ↔ T`)
are much more common than **transversions**. Compute the weighted parsimony score of an alignment on a tree with
**Sankoff's algorithm**.

For each column and each node `v`, compute `s_v(t)` for the four states `t ∈ {A, C, G, T}`:
- leaf: `s_v(t) = 0` if `t` is the leaf's base, otherwise "infinity" (use a large value such as `10^9`),
- internal node: `s_v(t) = Σ over children c of min over u of (s_c(u) + w(t, u))`.

The column's score is `min_t s_root(t)`. Internal nodes may have **any number** of children (Sankoff doesn't need
binary trees).

**Input:** a rooted tree in Newick (leaves named; internal names and branch lengths may be present and are
ignored). Then 4 lines with the cost matrix `w`: row `t` holds `w(t, A) w(t, C) w(t, G) w(t, T)` for
`t = A, C, G, T` (non-negative integers, zero diagonal). Then one line `name sequence` per leaf.
**Output:** `score: S`, then `per site:` followed by each column's score (each preceded by one space), then
`root: R` where `R` is, for each column, the root state with the minimal `s_root` (ties: the alphabetically
smallest state).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string newick;
    std::cin >> newick;
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <cctype>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Node {
    std::string name;
    std::vector<int> children;
};

struct Parser {
    std::string s;
    std::size_t i = 0;
    std::vector<Node> nodes;
    static bool special(char c) { return c == '(' || c == ')' || c == ',' || c == ':' || c == ';' || std::isspace(static_cast<unsigned char>(c)); }
    int subtree() {
        int id = static_cast<int>(nodes.size());
        nodes.emplace_back();
        if (s[i] == '(') {
            ++i;
            while (true) {
                int c = subtree();
                nodes[static_cast<std::size_t>(id)].children.push_back(c);
                if (s[i++] == ')') break;
            }
        }
        std::string label;
        while (i < s.size() && !special(s[i])) label += s[i++];
        nodes[static_cast<std::size_t>(id)].name = label;
        if (i < s.size() && s[i] == ':') {
            ++i;
            while (i < s.size() && !special(s[i])) ++i;
        }
        return id;
    }
};

using Costs = std::array<long long, 4>;
const long long INF = 1'000'000'000;
const std::string BASES = "ACGT";

Costs sankoff(const std::vector<Node>& t, int v, const std::map<std::string, std::string>& seq, std::size_t site,
              const std::array<std::array<long long, 4>, 4>& w) {
    const Node& n = t[static_cast<std::size_t>(v)];
    Costs s{};
    if (n.children.empty()) {
        char b = seq.at(n.name)[site];
        for (std::size_t x = 0; x < 4; ++x) s[x] = BASES[x] == b ? 0 : INF;
        return s;
    }
    for (int c : n.children) {
        Costs sc = sankoff(t, c, seq, site, w);
        for (std::size_t x = 0; x < 4; ++x) {
            long long best = INF * 4;
            for (std::size_t u = 0; u < 4; ++u) best = std::min(best, sc[u] + w[x][u]);
            s[x] += best;
        }
    }
    return s;
}

int main() {
    Parser p;
    std::cin >> p.s;
    p.subtree();
    std::array<std::array<long long, 4>, 4> w{};
    for (auto& row : w)
        for (auto& x : row) std::cin >> x;
    std::map<std::string, std::string> seq;
    std::string name, s;
    while (std::cin >> name >> s) seq[name] = s;
    std::size_t L = seq.begin()->second.size();
    long long total = 0;
    std::vector<long long> per;
    std::string root;
    for (std::size_t site = 0; site < L; ++site) {
        Costs r = sankoff(p.nodes, 0, seq, site, w);
        std::size_t best = 0;
        for (std::size_t x = 1; x < 4; ++x)
            if (r[x] < r[best]) best = x;
        per.push_back(r[best]);
        total += r[best];
        root += BASES[best];
    }
    std::cout << "score: " << total << '\n' << "per site:";
    for (long long x : per) std::cout << ' ' << x;
    std::cout << '\n' << "root: " << root << '\n';
}
```

```hint
Return the four costs of a subtree from a recursive function (`std::array<long long, 4>`), so every node is
computed from its children's arrays.
```

```hint
Pick "infinity" so that sums can't overflow: with at most a few dozen children per node, `10^9` added up stays
far below the range of `long long`.
```

```hint
With the cost matrix that is 1 everywhere off the diagonal, your scores must equal Fitch's (on binary trees).
That's a good test.
```

```stdin
((Human,Chimp),(Mouse,Rat));
0 2 1 2
2 0 2 1
1 2 0 2
2 1 2 0
Human ACGTAC
Chimp ACGTTC
Mouse GCATAA
Rat GCTTAA
```

```expected
score: 8
per site: 1 0 3 0 2 2
root: ACATAA
```

```stdin
((a,b),(c,d));
0 1 1 1
1 0 1 1
1 1 0 1
1 1 1 0
a ACGT
b ACGT
c TCGA
d TCGT
```

```expected
score: 2
per site: 1 0 0 1
root: ACGT
```

```stdin
(x,y,z,(u,v)uv)root;
0 3 1 3
3 0 3 1
1 3 0 3
3 1 3 0
x AAG
y GAG
z GCG
u TCG
v TCA
```

```expected hidden
score: 11
per site: 4 6 1
root: GAG
```

```stdin
(p:0.1,q:0.2);
0 5 5 5
5 0 5 5
5 5 0 5
5 5 5 0
p ACGT
q ACGA
```

```expected hidden
score: 5
per site: 0 0 0 5
root: ACGA
```
:::

:::exercise Unrooted Robinson-Foulds distance {hard}
Compare two **unrooted** trees on the same taxa by their splits. Each tree is given in Newick, which always has a
root; for an unrooted tree, that root is just an arbitrary node (often with three children, sometimes with two).

- Every edge of the tree splits the taxa into two sides. For an edge above node `v` (any node except the
  root), one side is the set of leaves below `v`.
- A split is **non-trivial** if both sides have at least 2 taxa.
- Write a split by the side that does **not** contain the alphabetically smallest taxon (so both trees agree
  which side to write).
- If the root has exactly two children, both of its edges give the same split: count it once (a set handles
  this).

The RF distance is the number of non-trivial splits in exactly one of the two trees.

**Input:** two lines, each a tree in Newick (leaf names unique, same leaf set in both; internal names and lengths
may appear and are ignored).
**Output:** `RF: X`, then `max: M` with `M = 2(n - 3)` for `n` taxa (or 0 if `n < 3`), then the splits only in the
first tree as `- {...}` and the splits only in the second as `+ {...}`, with names sorted and comma-separated
inside the braces and each group sorted lexicographically by its `{...}` string.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string a, b;
    std::getline(std::cin, a);
    std::getline(std::cin, b);
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <iterator>
#include <set>
#include <string>
#include <vector>

struct Node {
    std::string name;
    std::vector<int> children;
};

struct Parser {
    std::string s;
    std::size_t i = 0;
    std::vector<Node> nodes;
    static bool special(char c) { return c == '(' || c == ')' || c == ',' || c == ':' || c == ';' || std::isspace(static_cast<unsigned char>(c)); }
    void skip() { while (i < s.size() && std::isspace(static_cast<unsigned char>(s[i]))) ++i; }
    int subtree() {
        int id = static_cast<int>(nodes.size());
        nodes.emplace_back();
        skip();
        if (i < s.size() && s[i] == '(') {
            ++i;
            while (true) {
                int c = subtree();
                nodes[static_cast<std::size_t>(id)].children.push_back(c);
                skip();
                if (s[i++] == ')') break;
            }
        }
        skip();
        std::string label;
        while (i < s.size() && !special(s[i])) label += s[i++];
        nodes[static_cast<std::size_t>(id)].name = label;
        skip();
        if (i < s.size() && s[i] == ':') {
            ++i;
            while (i < s.size() && !special(s[i])) ++i;
        }
        return id;
    }
};

std::vector<std::string> below(const std::vector<Node>& t, int v, std::vector<std::vector<std::string>>& sets) {
    const Node& n = t[static_cast<std::size_t>(v)];
    std::vector<std::string> all;
    if (n.children.empty()) all.push_back(n.name);
    for (int c : n.children) {
        auto sub = below(t, c, sets);
        all.insert(all.end(), sub.begin(), sub.end());
    }
    std::sort(all.begin(), all.end());
    if (v != 0) sets.push_back(all);          // the edge above v
    return all;
}

std::set<std::string> splits(const std::string& newick, std::size_t& taxa) {
    Parser p;
    p.s = newick;
    p.subtree();
    std::vector<std::vector<std::string>> sets;
    std::vector<std::string> all = below(p.nodes, 0, sets);
    taxa = all.size();
    const std::string& smallest = all.front();
    std::set<std::string> out;
    for (auto side : sets) {
        if (std::binary_search(side.begin(), side.end(), smallest)) {
            std::vector<std::string> other;
            std::set_difference(all.begin(), all.end(), side.begin(), side.end(), std::back_inserter(other));
            side = other;
        }
        if (side.size() < 2 || all.size() - side.size() < 2) continue;
        std::string s = "{";
        for (std::size_t i = 0; i < side.size(); ++i) s += (i ? "," : "") + side[i];
        out.insert(s + "}");
    }
    return out;
}

int main() {
    std::string a, b;
    std::getline(std::cin, a);
    std::getline(std::cin, b);
    std::size_t n = 0;
    std::set<std::string> sa = splits(a, n), sb = splits(b, n);
    std::vector<std::string> onlyA, onlyB;
    for (const auto& x : sa) if (!sb.count(x)) onlyA.push_back(x);
    for (const auto& x : sb) if (!sa.count(x)) onlyB.push_back(x);
    std::cout << "RF: " << onlyA.size() + onlyB.size() << '\n';
    std::cout << "max: " << (n >= 3 ? 2 * (n - 3) : 0) << '\n';
    for (const auto& x : onlyA) std::cout << "- " << x << '\n';
    for (const auto& x : onlyB) std::cout << "+ " << x << '\n';
}
```

```hint
Compute, for every non-root node, the sorted list of leaves below it: that's one side of the split of the edge
above it. The other side is the complement in the full taxon list.
```

```hint
Normalize **before** testing triviality and before inserting into the set: if the side contains the smallest
taxon, replace it by its complement (`std::set_difference` on sorted vectors).
```

```hint
Rooting doesn't matter for splits: `((A,B),(C,D));` and `(A,B,(C,D));` are the same unrooted tree, with the
single non-trivial split `{C,D}` (equivalently `{A,B}`).
```

```stdin
((A,B),(C,D));
(A,B,(C,D));
```

```expected
RF: 0
max: 2
```

```stdin
(((A,B),C),(D,E));
(((A,C),B),(D,E));
```

```expected
RF: 2
max: 4
- {C,D,E}
+ {B,D,E}
```

```stdin
((Human:0.1,Chimp:0.1)hc,Gorilla,(Mouse,Rat)mr);
((Human,Gorilla),Chimp,(Rat,Mouse));
```

```expected hidden
RF: 2
max: 4
- {Gorilla,Mouse,Rat}
+ {Gorilla,Human}
```

```stdin
(a,b,c);
(c,(a,b));
```

```expected hidden
RF: 0
max: 0
```

```stdin
((((t1,t2),t3),t4),((t5,t6),t7));
((((t7,t6),t5),t4),((t1,t3),t2));
```

```expected hidden
RF: 4
max: 8
- {t3,t4,t5,t6,t7}
- {t5,t6}
+ {t2,t4,t5,t6,t7}
+ {t6,t7}
```
:::
