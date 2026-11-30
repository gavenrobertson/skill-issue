---
title: "Genome Assembly: Challenges"
summary: Hard assembly problems, from a complete de Bruijn assembler with k-mer filtering, contigs and N50, to read-pair reconstruction, de Bruijn sequences, tip clipping and Hamiltonian assembly by backtracking.
---

These problems are **hard**: each one is a component of a real assembler, specified precisely enough that
there is exactly one correct output. Graph outputs are canonical: whenever several answers would be valid,
the statement says which one to print. You get examples and a skeleton; hidden tests cover the edge cases.

## Warm-up: predict the output

:::quiz
How many nodes and edges does the de Bruijn graph of the 3-mer composition of `AAAAAAA` (seven `A`s) have?

- [ ] 5 nodes, 5 edges
- [ ] 1 node, 1 edge
- [x] 1 node, 5 edges
- [ ] 2 nodes, 5 edges

There are `7 - 3 + 1 = 5` k-mers, all `AAA`, so 5 parallel edges. Every one of them goes from `AA` to `AA`:
a single node with 5 self-loops. A homopolymer run collapses completely, and its length is only recoverable
from the edge multiplicity.
:::

:::quiz
Contig lengths `40, 30, 20, 10`. An assembler wrongly joins the `30` and the `20` into one contig of `50`.
What happens to N50?

- [ ] It drops from 40 to 30.
- [ ] It stays at 40.
- [x] It rises from 30 to 50.
- [ ] It rises from 40 to 50.

Before: total 100, sorted `40, 30, ...`; 40 is not yet half, 40 + 30 = 70 is, so N50 = 30. After: `50, 40, 10`;
50 alone reaches half, so N50 = 50. A misassembly *improved* the headline statistic, which is why N50 is
never reported alone.
:::

## Problems

:::exercise A de Bruijn assembler {hard}
Write a complete (if tiny) de Bruijn assembler:

1. Count all k-mers of all reads (within reads; every occurrence counts).
2. Keep the **distinct** k-mers whose count is at least `t` (the solid ones). Each kept k-mer is one edge:
   there are no parallel edges.
3. Compute the contigs: all maximal non-branching paths, plus isolated cycles (spelled from their smallest
   node, including the return to it), as in the read-pairs-and-contigs lesson.
4. Report the assembly.

**Input:** `k`, `t` and `n`, then `n` reads (letters `ACGT`).
**Output:** each contig as `<length> <contig>`, sorted by length **descending**, ties in lexicographic order.
Then a final line `contigs: N total: T N50: X` (N50 as in the lesson: the length of the contig at which the
running sum, longest first, reaches `2 * sum >= total`). If no k-mer is solid, print only
`contigs: 0 total: 0 N50: 0`.

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::size_t k;
    int t, n;
    std::cin >> k >> t >> n;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

std::vector<std::string> contigs_of(const std::vector<std::string>& kmers) {
    std::map<std::string, std::vector<std::string>> out;
    std::map<std::string, int> in;
    for (const auto& s : kmers) {
        std::string a = s.substr(0, s.size() - 1), b = s.substr(1);
        out[a].push_back(b);
        out[b];
        in[a];
        ++in[b];
    }
    auto simple = [&](const std::string& v) { return in[v] == 1 && out[v].size() == 1; };
    std::vector<std::string> contigs;
    std::map<std::string, bool> used;
    for (auto& [v, succ] : out) {
        if (simple(v)) continue;
        for (const auto& w0 : succ) {
            std::string c = v + w0.back(), w = w0;
            while (simple(w)) {
                used[w] = true;
                w = out[w][0];
                c += w.back();
            }
            contigs.push_back(c);
        }
    }
    for (auto& [v, succ] : out) {
        if (!simple(v) || used[v]) continue;
        std::string c = v, w = v;
        do {
            used[w] = true;
            w = out[w][0];
            c += w.back();
        } while (w != v);
        contigs.push_back(c);
    }
    return contigs;
}

int main() {
    std::size_t k;
    int t, n;
    std::cin >> k >> t >> n;
    std::map<std::string, int> count;
    for (int i = 0; i < n; ++i) {
        std::string r;
        std::cin >> r;
        for (std::size_t j = 0; j + k <= r.size(); ++j) ++count[r.substr(j, k)];
    }
    std::vector<std::string> solid;
    for (const auto& [kmer, c] : count)
        if (c >= t) solid.push_back(kmer);
    std::vector<std::string> contigs = contigs_of(solid);
    std::sort(contigs.begin(), contigs.end(), [](const std::string& a, const std::string& b) {
        if (a.size() != b.size()) return a.size() > b.size();
        return a < b;
    });
    long long total = 0;
    for (const auto& c : contigs) {
        std::cout << c.size() << ' ' << c << '\n';
        total += static_cast<long long>(c.size());
    }
    long long run = 0, n50 = 0;
    for (const auto& c : contigs) {
        run += static_cast<long long>(c.size());
        if (2 * run >= total) {
            n50 = static_cast<long long>(c.size());
            break;
        }
    }
    std::cout << "contigs: " << contigs.size() << " total: " << total << " N50: " << n50 << '\n';
}
```

```hint
Split the program into stages with clean interfaces: `count k-mers → filter → contigs(kmers) → sort → report`.
The contig function is the one from the lesson exercise, unchanged.
```

```hint
The custom sort: by `size()` descending, then by `operator<`. A lambda comparator for `std::sort` must be a
strict weak ordering: return `false` for equal elements.
```

```hint
With no solid k-mers, `total` is 0 and the N50 loop never runs: make sure you still print the summary with
`N50: 0`.
```

```stdin
5 2 23
CTTGTCTCCA
TGTCTCCAAG
TCTCCAAGTC
TCCAAGTACC
CAAGTACCCA
AGTACCCAAT
TACCCATTTA
CCCATTTAGT
CATTTAGTAG
GTTAGTAGAC
TAGTAGACAA
GTAGACAAAT
AGACAAATCG
ACAACTCGTT
TTGTCTCCAA
TCTCCAAGTA
CCAAGTACCC
AGTACCCATT
ACCCATTTAG
CATTTAGTAG
TTAGTAGACA
GTAGACAAAT
GACAAATCGT
```

```expected
15 AGTACCCATTTAGTA
13 AGTAGACAAATCG
13 TTGTCTCCAAGTA
contigs: 3 total: 41 N50: 13
```

```stdin
3 1 1
TAATGCCATGGGATGTT
```

```expected
6 TGCCAT
4 GGAT
4 TAAT
4 TGTT
3 ATG
3 GGG
3 TGG
contigs: 7 total: 27 N50: 4
```

```stdin
4 3 2
ACGTACGT
TTTT
```

```expected hidden
contigs: 0 total: 0 N50: 0
```

```stdin
4 2 4
ACGTCAACGT
ACGTCAACGT
CCGGAACCGG
CCGGAACCGG
```

```expected hidden
9 AACCGGAAC
9 AACGTCAAC
contigs: 2 total: 18 N50: 9
```
:::

:::exercise Reconstruction from read pairs {hard}
Reconstruct a text from its **paired composition**: a multiset of (k, d)-mers in arbitrary order.

Build the paired de Bruijn graph: each (k, d)-mer `a|b` is an edge from the node `(prefix(a) | prefix(b))` to
the node `(suffix(a) | suffix(b))` (duplicates are parallel edges). Every Eulerian path spells a candidate
text with the gapped-patterns rule (prefix string, suffix string, and their agreement); some candidates are
inconsistent. Print the **lexicographically smallest consistent text** over **all** Eulerian paths. If the
graph has no Eulerian path, or no Eulerian path is consistent, print `none`. If every node is balanced, a
path may start at any node.

**Input:** `k`, `d`, `n` (`1 <= n <= 14`), then `n` (k, d)-mers written as `a|b`. You may assume that
`n >= d + 1`, so every letter of a text is covered.
**Output:** the text, or `none`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::size_t k, d, n;
    std::cin >> k >> d >> n;
}
```

```cpp solution
#include <iostream>
#include <map>
#include <optional>
#include <string>
#include <utility>
#include <vector>

using Node = std::pair<std::string, std::string>;

struct Solver {
    std::size_t k, d, n;
    std::map<Node, std::map<Node, int>> adj;     // remaining parallel-edge counts
    std::vector<Node> path;
    std::optional<std::string> best;

    void consider() {
        std::string pre = path[0].first, suf = path[0].second;
        for (std::size_t i = 1; i < path.size(); ++i) {
            pre += path[i].first.back();
            suf += path[i].second.back();
        }
        std::size_t shift = k + d;
        for (std::size_t i = shift; i < pre.size(); ++i)
            if (pre[i] != suf[i - shift]) return;
        std::string text = pre + suf.substr(suf.size() - shift);
        if (!best || text < *best) best = text;
    }

    void dfs(const Node& u, std::size_t used) {
        if (used == n) {
            consider();
            return;
        }
        for (auto& [v, cnt] : adj[u]) {
            if (cnt == 0) continue;
            --cnt;
            path.push_back(v);
            dfs(v, used + 1);
            path.pop_back();
            ++cnt;
        }
    }
};

int main() {
    Solver s;
    std::cin >> s.k >> s.d >> s.n;
    std::map<Node, int> balance;
    for (std::size_t i = 0; i < s.n; ++i) {
        std::string pair;
        std::cin >> pair;
        std::string a = pair.substr(0, s.k), b = pair.substr(s.k + 1);
        Node from{a.substr(0, s.k - 1), b.substr(0, s.k - 1)}, to{a.substr(1), b.substr(1)};
        ++s.adj[from][to];
        s.adj[to];
        ++balance[from];
        --balance[to];
    }
    std::vector<Node> starts;
    int ends = 0;
    bool bad = false;
    for (const auto& [v, b] : balance) {
        if (b == 1) starts.push_back(v);
        else if (b == -1) ++ends;
        else if (b != 0) bad = true;
    }
    if (bad || starts.size() > 1 || static_cast<int>(starts.size()) != ends) {
        std::cout << "none\n";
        return 0;
    }
    if (starts.empty())
        for (const auto& [v, out] : s.adj)
            if (!out.empty()) starts.push_back(v);   // balanced: try every node with an edge
    for (const auto& st : starts) {
        s.path.assign(1, st);
        s.dfs(st, 0);
    }
    std::cout << (s.best ? *s.best : "none") << '\n';
}
```

```hint
Nodes are pairs of strings: `std::pair<std::string, std::string>` already has `operator<`, so it works as a
`std::map` key. Store parallel edges as counts, `std::map<Node, std::map<Node, int>>`, so that two copies of the
same (k, d)-mer don't produce the same path twice.
```

```hint
Enumerate Eulerian paths with backtracking: from the current node, try each outgoing edge with a remaining
count, decrement it, recurse, and restore it. When all `n` edges are used, spell and check the path.
```

```hint
If some node has `out - in = 1`, every Eulerian path starts there. If all nodes are balanced, an Eulerian path
is a cycle and may start anywhere, and different starts give different texts: try them all.
```

```stdin
3 1 11
TAA|GCC
AAT|CCA
ATG|CAT
TGC|ATG
GCC|TGG
CCA|GGG
CAT|GGA
ATG|GAT
TGG|ATG
GGG|TGT
GGA|GTT
```

```expected
TAATGCCATGGGATGTT
```

```stdin
2 1 4
GA|TA
AC|AC
CT|CA
TA|AT
```

```expected
GACTACAT
```

```stdin
3 1 9
TAG|TTA
TTA|CCT
TAG|CTT
TTA|CTT
GCC|TAG
CTT|GCC
AGC|TTA
AGC|TAG
GCT|AGC
```

```expected hidden
TTAGCTTAGCCTTAG
```

```stdin
2 0 3
AC|CA
CA|AC
AC|CA
```

```expected hidden
none
```

```stdin
2 1 2
AC|GT
TT|AA
```

```expected hidden
none
```

```stdin
2 1 6
AC|TA
GT|CG
TA|GT
CG|AC
AC|TA
CG|AC
```

```expected hidden
ACGTACGTAC
```
:::

:::exercise De Bruijn sequences {hard}
A **k-universal circular string** over an alphabet contains every possible k-mer **exactly once** when read
around the circle; such strings are called de Bruijn sequences and have length `σ^k` for an alphabet of `σ`
letters. They are used to design probe arrays and sequencing experiments that test every k-mer once.

Find the **lexicographically smallest** one, written as a linear string of length `σ^k` (read circularly).
Build the de Bruijn graph whose nodes are **all** `(k-1)`-mers and whose edges are **all** `σ^k` k-mers, find
the lexicographically smallest Eulerian cycle starting from the smallest node, spell it, and keep the first
`σ^k` letters.

**Input:** the alphabet as a string of distinct letters (in any order; use them in sorted order), and `k`
(`1 <= k`, with `σ^k <= 4096`).
**Output:** the de Bruijn sequence.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string alphabet;
    std::size_t k;
    std::cin >> alphabet >> k;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::string alphabet;
    std::size_t k;
    std::cin >> alphabet >> k;
    std::sort(alphabet.begin(), alphabet.end());
    std::size_t sigma = alphabet.size();
    std::size_t total = 1;
    for (std::size_t i = 0; i < k; ++i) total *= sigma;
    if (k == 1) {                          // one node (the empty string) with sigma loops
        std::cout << alphabet << '\n';
        return 0;
    }
    // all (k-1)-mers in lexicographic order, generated like an odometer
    std::vector<std::string> nodes;
    std::string cur(k - 1, alphabet[0]);
    std::vector<std::size_t> digit(k - 1, 0);
    while (true) {
        nodes.push_back(cur);
        std::size_t pos = k - 1;
        while (pos > 0 && digit[pos - 1] + 1 == sigma) {
            digit[pos - 1] = 0;
            cur[pos - 1] = alphabet[0];
            --pos;
        }
        if (pos == 0) break;
        ++digit[pos - 1];
        cur[pos - 1] = alphabet[digit[pos - 1]];
    }
    std::map<std::string, std::size_t> next;     // next letter index to try at each node
    std::vector<std::string> stack{nodes.front()}, path;
    while (!stack.empty()) {
        const std::string u = stack.back();
        std::size_t& i = next[u];
        if (i < sigma) {
            stack.push_back(u.substr(1) + alphabet[i]);   // edges in sorted order: append each letter
            ++i;
        } else {
            path.push_back(u);
            stack.pop_back();
        }
    }
    std::reverse(path.begin(), path.end());
    std::string s = path[0];
    for (std::size_t j = 1; j < path.size(); ++j) s += path[j].back();
    std::cout << s.substr(0, total) << '\n';
}
```

```hint
You don't need to store the graph: the out-edges of node `u` are `u.substr(1) + c` for each letter `c`, and
taking them in alphabetical order is "smallest unused edge first". Keep a counter per node of how many letters
you have used.
```

```hint
The spelled cycle has `σ^k + k - 1` letters: it ends with the same `k - 1` letters it starts with. Dropping
those gives the circular string.
```

```hint
`k = 1` is a special case: the graph has a single node (the empty string) with one loop per letter, and the
answer is just the sorted alphabet.
```

```stdin
01 3
```

```expected
00010111
```

```stdin
TGCA 2
```

```expected
AACAGATCCGCTGGTT
```

```stdin
AB 1
```

```expected hidden
AB
```

```stdin
ACGT 3
```

```expected hidden
AAACAAGAATACCACGACTAGCAGGAGTATCATGATTCCCGCCTCGGCGTCTGCTTGGGTGTTT
```

```stdin
01 6
```

```expected hidden
0000001000011000101000111001001011001101001111010101110110111111
```
:::

:::exercise Tip clipping {hard}
Sequencing errors near read ends create **tips**: short dead-end branches. Clip them, then report the contigs.

Build the de Bruijn graph of the **distinct** k-mers of all reads (no threshold, no parallel edges). Then
repeat rounds until a round removes nothing. In each round, using the degrees at the start of the round:

- **Source tips.** For each node `v` with `in = 0` and `out = 1`, walk forward: follow the edge, and keep
  going while the current node has `in = 1` and `out = 1`. Let `w` be the node where the walk stops and `e` the
  number of edges walked. If `in(w) >= 2` and `e <= L`, mark those `e` edges.
- **Sink tips.** Symmetrically, for each node `v` with `out = 0` and `in = 1`, walk **backward** while the
  current node has `in = 1` and `out = 1`, stopping at `w`. If `out(w) >= 2` and `e <= L`, mark the edges.
- Remove all marked edges at once. Nodes left without edges disappear.

A path whose walk ends at another dead end is an isolated contig, never a tip.

**Input:** `k`, `L` and `n`, then `n` reads.
**Output:** `removed: R`, the total number of edges (k-mers) removed, then the contigs of the cleaned graph
(maximal non-branching paths and isolated cycles, with the usual rules), sorted lexicographically, one per line.

```cpp starter
#include <iostream>
#include <set>
#include <string>

int main() {
    std::size_t k, L;
    int n;
    std::cin >> k >> L >> n;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

struct Graph {
    std::map<std::string, std::vector<std::string>> out, in;
    explicit Graph(const std::set<std::string>& kmers) {
        for (const auto& s : kmers) {
            std::string a = s.substr(0, s.size() - 1), b = s.substr(1);
            out[a].push_back(b);
            in[b].push_back(a);
            out[b];
            in[a];
        }
    }
    std::size_t indeg(const std::string& v) const { return in.at(v).size(); }
    std::size_t outdeg(const std::string& v) const { return out.at(v).size(); }
    bool simple(const std::string& v) const { return indeg(v) == 1 && outdeg(v) == 1; }
};

std::vector<std::string> contigs_of(const std::set<std::string>& kmers) {
    Graph g(kmers);
    std::vector<std::string> contigs;
    std::set<std::string> used;
    for (const auto& [v, succ] : g.out) {
        if (g.simple(v)) continue;
        for (const auto& w0 : succ) {
            std::string c = v + w0.back(), w = w0;
            while (g.simple(w)) {
                used.insert(w);
                w = g.out.at(w)[0];
                c += w.back();
            }
            contigs.push_back(c);
        }
    }
    for (const auto& [v, succ] : g.out) {
        if (!g.simple(v) || used.count(v)) continue;
        std::string c = v, w = v;
        do {
            used.insert(w);
            w = g.out.at(w)[0];
            c += w.back();
        } while (w != v);
        contigs.push_back(c);
    }
    std::sort(contigs.begin(), contigs.end());
    return contigs;
}

int main() {
    std::size_t k, L;
    int n;
    std::cin >> k >> L >> n;
    std::set<std::string> kmers;
    for (int i = 0; i < n; ++i) {
        std::string r;
        std::cin >> r;
        for (std::size_t j = 0; j + k <= r.size(); ++j) kmers.insert(r.substr(j, k));
    }
    std::size_t removed = 0;
    while (true) {
        Graph g(kmers);
        std::set<std::string> marked;
        for (const auto& [v, succ] : g.out) {
            if (g.indeg(v) == 0 && g.outdeg(v) == 1) {             // source tip?
                std::vector<std::string> edges;
                std::string cur = v;
                do {
                    std::string nxt = g.out.at(cur)[0];
                    edges.push_back(cur + nxt.back());
                    cur = nxt;
                } while (g.simple(cur));
                if (g.indeg(cur) >= 2 && edges.size() <= L) marked.insert(edges.begin(), edges.end());
            }
            if (g.outdeg(v) == 0 && g.indeg(v) == 1) {             // sink tip?
                std::vector<std::string> edges;
                std::string cur = v;
                do {
                    std::string prv = g.in.at(cur)[0];
                    edges.push_back(prv + cur.back());
                    cur = prv;
                } while (g.simple(cur));
                if (g.outdeg(cur) >= 2 && edges.size() <= L) marked.insert(edges.begin(), edges.end());
            }
        }
        if (marked.empty()) break;
        for (const auto& e : marked) kmers.erase(e);
        removed += marked.size();
    }
    std::cout << "removed: " << removed << '\n';
    for (const auto& c : contigs_of(kmers)) std::cout << c << '\n';
}
```

```hint
Rebuild the graph from the current set of k-mers at the start of every round: it keeps the "degrees at the
start of the round" rule automatic, and the graphs here are small.
```

```hint
An edge from node `u` to node `w` is the k-mer `u + w.back()`. Walking forward from a source, collect those
k-mers; the walk continues **through** 1-in-1-out nodes and stops at the first node that isn't one.
```

```hint
Clipping one tip can turn its junction into a 1-in-1-out node and make a neighbouring branch a new tip. That's
why there are rounds.
```

```stdin
4 3 5
ACGTTGCA
CGTTGCAT
GTTGCATC
ACGTTGCT
TTGCATCC
```

```expected
removed: 1
ACGTTGCATCC
```

```stdin
5 2 23
CTTGTCTCCA
TGTCTCCAAG
TCTCCAAGTC
TCCAAGTACC
CAAGTACCCA
AGTACCCAAT
TACCCATTTA
CCCATTTAGT
CATTTAGTAG
GTTAGTAGAC
TAGTAGACAA
GTAGACAAAT
AGACAAATCG
ACAACTCGTT
TTGTCTCCAA
TCTCCAAGTA
CCAAGTACCC
AGTACCCATT
ACCCATTTAG
CATTTAGTAG
TTAGTAGACA
GTAGACAAAT
GACAAATCGT
```

```expected
removed: 3
ACAAATCGT
ACAACTCGT
AGTACCCA
AGTAGACAA
CCAAGTA
CCCAA
CCCATTTAGTA
CTTGTCTCCAA
TCGTT
```

```stdin
3 5 1
ACGTAC
```

```expected hidden
removed: 0
ACGTAC
```

```stdin
3 1 3
ACGTCA
CGTGA
GTGC
```

```expected hidden
removed: 3
ACGTCA
```

```stdin
4 1 3
GGACTTAG
GGACTTCG
TTGGACTT
```

```expected hidden
removed: 0
CTTAG
CTTCG
TTGGACTT
```
:::

:::exercise Hamiltonian assembly {hard}
For a handful of long reads, the overlap-graph formulation is exact and affordable. Find the order of the
reads that assembles them best.

The overlap `ov(i, j)` is the longest suffix of read `i` that is a prefix of read `j`. A **layout** is an order
of **all** reads in which every consecutive pair has `ov >= m` (a Hamiltonian path in the overlap graph). Its
score is the sum of the consecutive overlaps, and it spells read 1, then each next read without its first
`ov` letters. Find the layout with the **largest score**; among those, the one whose sequence of read
indices is **lexicographically smallest**.

**Input:** `n` (`1 <= n <= 9`) and `m` (`m >= 1`), then `n` reads. No read is a substring of another.
**Output:** `order: i1 i2 ...` (0-based read indices), then `score: S`, then the assembled string. If no
layout exists, print `no layout`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t n, m;
    std::cin >> n >> m;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

std::size_t overlap(const std::string& a, const std::string& b) {
    for (std::size_t len = std::min(a.size(), b.size()); len > 0; --len)
        if (a.compare(a.size() - len, len, b, 0, len) == 0) return len;
    return 0;
}

struct Search {
    std::vector<std::vector<std::size_t>> ov;
    std::size_t n, m;
    std::vector<std::size_t> order, best;
    std::vector<bool> used;
    long long bestScore = -1;

    void go(long long score) {
        if (order.size() == n) {
            if (score > bestScore) {          // strict: the first (lexicographically smallest) maximum wins
                bestScore = score;
                best = order;
            }
            return;
        }
        for (std::size_t j = 0; j < n; ++j) {
            if (used[j]) continue;
            long long add = 0;
            if (!order.empty()) {
                std::size_t o = ov[order.back()][j];
                if (o < m) continue;
                add = static_cast<long long>(o);
            }
            used[j] = true;
            order.push_back(j);
            go(score + add);
            order.pop_back();
            used[j] = false;
        }
    }
};

int main() {
    Search s;
    std::cin >> s.n >> s.m;
    std::vector<std::string> reads(s.n);
    for (auto& r : reads) std::cin >> r;
    s.ov.assign(s.n, std::vector<std::size_t>(s.n, 0));
    for (std::size_t i = 0; i < s.n; ++i)
        for (std::size_t j = 0; j < s.n; ++j)
            if (i != j) s.ov[i][j] = overlap(reads[i], reads[j]);
    s.used.assign(s.n, false);
    s.go(0);
    if (s.bestScore < 0) {
        std::cout << "no layout\n";
        return 0;
    }
    std::string text = reads[s.best[0]];
    std::cout << "order:";
    for (std::size_t i = 0; i < s.best.size(); ++i) {
        std::cout << ' ' << s.best[i];
        if (i > 0) text += reads[s.best[i]].substr(s.ov[s.best[i - 1]][s.best[i]]);
    }
    std::cout << '\n' << "score: " << s.bestScore << '\n' << text << '\n';
}
```

```hint
Precompute the `n × n` overlap table once. Then backtrack: extend the current order with each unused read
`j` (in increasing order) whose overlap with the last read is at least `m`.
```

```hint
Because the search tries orders in lexicographic order, updating the best only on a **strictly** higher score
keeps the lexicographically smallest of the best layouts.
```

```hint
9! = 362 880 complete orders at most, and the `ov >= m` rule prunes most branches early: plain backtracking is
plenty fast.
```

```stdin
4 3
GCATGCTT
ATCGGCAT
TGCTTAGG
CGGCATG
```

```expected
order: 1 3 0 2
score: 16
ATCGGCATGCTTAGG
```

```stdin
3 2
AAAC
ACTT
GGGG
```

```expected
no layout
```

```stdin
1 5
GATTACA
```

```expected hidden
order: 0
score: 0
GATTACA
```

```stdin
5 2
TTAGGC
GGCATT
CATTAG
AGGCAT
ATTAGG
```

```expected hidden
order: 2 4 0 3 1
score: 19
CATTAGGCATT
```
:::
