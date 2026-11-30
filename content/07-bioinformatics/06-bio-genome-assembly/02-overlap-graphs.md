---
title: Overlap Graphs
summary: Reads as nodes and overlaps as edges, the Hamiltonian path formulation of assembly and why it is intractable, computing suffix-prefix overlaps, and the greedy shortest-superstring assembler.
---

## Reads as nodes, overlaps as edges

The most natural way to assemble is to look for reads that **overlap**: the end of one read is the start of
the next. Put that in a graph:

> In the **overlap graph** of a set of k-mers, every k-mer is a node, and there is an edge `a → b` when the
> last `k - 1` letters of `a` equal the first `k - 1` letters of `b` (`suffix(a) = prefix(b)`).

For real reads of different lengths the rule is relaxed to "the longest suffix of `a` that is a prefix of
`b` has at least some minimum length", and the edge is labeled with that length.

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> kmers{"ATGCG", "GCATG", "CATGC", "AGGCA", "GGCAT", "GGCAC"};
    std::sort(kmers.begin(), kmers.end());
    for (const auto& a : kmers) {
        std::vector<std::string> succ;
        for (const auto& b : kmers)
            if (&a != &b && a.compare(1, a.size() - 1, b, 0, b.size() - 1) == 0) succ.push_back(b);
        if (succ.empty()) continue;
        std::cout << a << " ->";
        for (const auto& b : succ) std::cout << ' ' << b;
        std::cout << '\n';
    }
}
```

```output
AGGCA -> GGCAC GGCAT
CATGC -> ATGCG
GCATG -> CATGC
GGCAT -> GCATG
```

`a.compare(pos, len, b, pos2, len2)` compares the substrings in place, without building `substr` copies.

## Assembly as a Hamiltonian path

If the k-mers are the composition of a genome, then the genome is a walk through the overlap graph that
visits **every node exactly once**: each k-mer is used once, consecutive k-mers overlap. That's a
**Hamiltonian path**. Spelling the path (first k-mer, then the last letter of every next one) gives the
genome.

Above, `AGGCA → GGCAT → GCATG → CATGC → ATGCG` visits five of the six nodes. `GGCAC` is a dead end, so no
Hamiltonian path exists: the "reads" didn't come from a single string.

The bad news: deciding whether a graph has a Hamiltonian path is **NP-complete**. No polynomial-time
algorithm is known, and the best exact algorithms are exponential. For a handful of reads, backtracking
search works (try extending the path with each unused successor, undo on failure); for millions of reads,
it's hopeless. Real overlap-based assemblers instead simplify the graph (remove edges implied by others,
building a **string graph**) until most of it is unambiguous chains, and they only work with long reads,
where there are far fewer nodes. This **overlap–layout–consensus** (OLC) approach, in its string-graph form,
is what long-read assemblers such as Canu and hifiasm use.

## Computing overlaps

The **suffix-prefix overlap** of `a` and `b` is the length of the longest suffix of `a` that is also a
prefix of `b`. It can be as large as `min(|a|, |b|)`, for example when `b` starts with all of `a`, and it
is 0 when no suffix matches.

The direct method tries every length from long to short:

```cpp run
#include <algorithm>
#include <iostream>
#include <string>

std::size_t overlap(const std::string& a, const std::string& b) {
    for (std::size_t len = std::min(a.size(), b.size()); len > 0; --len)
        if (a.compare(a.size() - len, len, b, 0, len) == 0) return len;
    return 0;
}

int main() {
    std::cout << overlap("TTACGTAC", "GTACCAT") << '\n';   // GTAC
    std::cout << overlap("GTACCAT", "TTACGTAC") << '\n';   // nothing
    std::cout << overlap("AAAA", "AAAT") << '\n';          // AAA
}
```

```output
4
1
3
```

That's O(L²) per pair. The prefix function of `b + '#' + a` (from KMP) finds it in O(L): its last value is
the longest prefix of `b` that ends at the end of `a`. Either way, all pairs cost O(n²) overlap
computations for `n` reads, which is why real tools first find **candidate** pairs with shared k-mers or
minimizers (the k-mers module) and only then verify them.

## A greedy assembler

A simple assembler that works surprisingly well on small, repeat-free data is **greedy merging**: repeatedly
find the two reads with the largest overlap, merge them into one string, and continue until one string is
left. It approximates the **shortest common superstring** (itself NP-hard), the shortest string containing
every read.

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

std::size_t overlap(const std::string& a, const std::string& b) {
    for (std::size_t len = std::min(a.size(), b.size()); len > 0; --len)
        if (a.compare(a.size() - len, len, b, 0, len) == 0) return len;
    return 0;
}

int main() {
    std::vector<std::string> reads{"CATGC", "CTAAGT", "GCTA", "TTCA", "ATGCATC"};
    while (reads.size() > 1) {
        std::size_t bi = 0, bj = 1, best = 0;
        bool found = false;
        for (std::size_t i = 0; i < reads.size(); ++i)
            for (std::size_t j = 0; j < reads.size(); ++j)
                if (i != j && (!found || overlap(reads[i], reads[j]) > best)) {
                    best = overlap(reads[i], reads[j]);
                    bi = i, bj = j, found = true;
                }
        std::string merged = reads[bi] + reads[bj].substr(best);
        std::cout << "merge " << reads[bi] << " + " << reads[bj] << " (" << best << ") = " << merged << '\n';
        reads[bi] = merged;
        reads.erase(reads.begin() + static_cast<std::ptrdiff_t>(bj));
    }
    std::cout << reads[0] << '\n';
}
```

```output
merge CATGC + ATGCATC (4) = CATGCATC
merge GCTA + CTAAGT (3) = GCTAAGT
merge TTCA + CATGCATC (2) = TTCATGCATC
merge GCTAAGT + TTCATGCATC (1) = GCTAAGTTCATGCATC
GCTAAGTTCATGCATC
```

Greedy is fast and simple, but it's **not** always optimal, and repeats fool it: a large overlap inside a
repeat may glue together reads that came from different copies (a **misassembly**). Its weaknesses are a
good motivation for the de Bruijn graph approach in the next lesson, which turns assembly into a problem
that *can* be solved in linear time.

> **Note:** A read that is a **substring** of another read (a *contained* read) adds nothing to a
> superstring and can confuse the merging order. Assemblers remove contained reads first.

:::quiz
In the overlap graph of the 3-mer composition of `AAAAA`, how many nodes are there, and what is a
Hamiltonian path?

- [ ] 1 node; the path is the single node `AAA`.
- [x] 3 nodes (the k-mer `AAA` three times); any order of them is a Hamiltonian path.
- [ ] 2 nodes; there is no Hamiltonian path.
- [ ] 3 nodes; there is no Hamiltonian path because of self-loops.

The composition is a multiset: `AAA` appears three times, as three nodes. Every pair is connected in both
directions, so any order visits all three, and spells `AAAAA`.
:::

:::quiz
Why don't short-read assemblers use the Hamiltonian path formulation?

- [ ] Because overlap graphs can't represent repeats.
- [x] Because finding a Hamiltonian path is NP-complete, and there are hundreds of millions of reads.
- [ ] Because short reads never overlap.
- [ ] Because Hamiltonian paths can't be spelled into a string.

The formulation is correct but intractable at scale. The de Bruijn graph reformulates the problem as an
Eulerian path, which is solvable in linear time.
:::

## Exercises

:::exercise Overlap graph {easy}
Build the overlap graph of a set of **distinct** k-mers: an edge `a → b` (with `a != b`) when the last `k - 1`
letters of `a` equal the first `k - 1` letters of `b`.

**Input:** `n`, then `n` distinct k-mers of the same length `k >= 2`.
**Output:** one line per k-mer that has at least one successor, in lexicographic order of the k-mer:
`a -> b1,b2,...` with successors in lexicographic order, separated by commas (no spaces). Print nothing for
k-mers without successors.

```cpp starter
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> kmers(static_cast<std::size_t>(n));
    for (auto& s : kmers) std::cin >> s;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> kmers(static_cast<std::size_t>(n));
    for (auto& s : kmers) std::cin >> s;
    std::sort(kmers.begin(), kmers.end());
    for (const auto& a : kmers) {
        std::string line;
        for (const auto& b : kmers) {
            if (a == b) continue;
            if (a.compare(1, a.size() - 1, b, 0, b.size() - 1) == 0) line += (line.empty() ? "" : ",") + b;
        }
        if (!line.empty()) std::cout << a << " -> " << line << '\n';
    }
}
```

```hint
Sort the k-mers once. Then the outer loop visits the nodes in order and the inner loop finds their
successors in order too.
```

```stdin
5
ATGCG
GCATG
CATGC
AGGCA
GGCAT
```

```expected
AGGCA -> GGCAT
CATGC -> ATGCG
GCATG -> CATGC
GGCAT -> GCATG
```

```stdin
4
AAA
AAT
ATA
TAA
```

```expected
AAA -> AAT
AAT -> ATA
ATA -> TAA
TAA -> AAA,AAT
```

```stdin
2
AC
GT
```

```expected hidden

```
:::

:::exercise All pairwise overlaps {medium}
For a set of reads of different lengths, report every ordered pair `(i, j)` (`i != j`) whose suffix-prefix
overlap (the longest suffix of read `i` that is a prefix of read `j`) is at least `m` letters.

**Input:** `n` and `m`, then `n` reads (letters `ACGT`).
**Output:** one line `i j len` per qualifying pair, with reads numbered from 0 in input order, sorted by `i`
then `j`. Print `none` if no pair qualifies.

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

int main() {
    std::size_t n, m;
    std::cin >> n >> m;
    std::vector<std::string> reads(n);
    for (auto& r : reads) std::cin >> r;
    bool any = false;
    for (std::size_t i = 0; i < n; ++i)
        for (std::size_t j = 0; j < n; ++j) {
            if (i == j) continue;
            std::size_t len = overlap(reads[i], reads[j]);
            if (len >= m) {
                std::cout << i << ' ' << j << ' ' << len << '\n';
                any = true;
            }
        }
    if (!any) std::cout << "none\n";
}
```

```hint
Try overlap lengths from `min(|a|, |b|)` down to 1 and return the first that matches. The comparison
`a.compare(a.size() - len, len, b, 0, len) == 0` checks it without copying.
```

```hint
`m` may be 0 in principle, but it's at least 1 in the tests. Make sure an overlap of 0 doesn't count when
`m >= 1`.
```

```stdin
4 3
TTACGTAC
GTACCAT
CATTTAC
ACGTT
```

```expected
0 1 4
1 2 3
2 0 4
```

```stdin
3 2
AAAA
AAAT
TTTT
```

```expected
0 1 3
```

```stdin
2 4
ACGTAC
GGGG
```

```expected hidden
none
```

```stdin
3 1
ACGT
ACGT
TACG
```

```expected hidden
0 1 4
0 2 1
1 0 4
1 2 1
2 0 3
2 1 3
```
:::

:::exercise Greedy superstring {hard}
Implement the greedy assembler with these exact rules, so that there is a single correct output:

1. **Remove contained reads.** A read is removed if it occurs as a substring of another read. If two reads
   are identical, keep only the first of them (in input order). Containment is checked **once**, at the
   start, against the original reads.
2. **Merge until one string is left.** Among all ordered pairs `(i, j)`, `i != j`, of the current list, pick
   the one with the largest suffix-prefix overlap. Break ties by the smallest `i`, then the smallest `j`
   (positions in the current list). Overlap may be 0.
3. Replace element `i` by `read_i + read_j[ov..]` and erase element `j` (the list keeps its order).

**Input:** `n`, then `n` reads (letters `ACGT`, at most 30 reads of at most 60 letters).
**Output:** the final superstring.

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
#include <iostream>
#include <string>
#include <vector>

std::size_t overlap(const std::string& a, const std::string& b) {
    for (std::size_t len = std::min(a.size(), b.size()); len > 0; --len)
        if (a.compare(a.size() - len, len, b, 0, len) == 0) return len;
    return 0;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> in(static_cast<std::size_t>(n));
    for (auto& r : in) std::cin >> r;

    std::vector<std::string> reads;
    for (std::size_t i = 0; i < in.size(); ++i) {
        bool drop = false;
        for (std::size_t j = 0; j < in.size() && !drop; ++j) {
            if (i == j) continue;
            if (in[i] == in[j]) drop = j < i;                       // duplicates: keep the first
            else if (in[j].find(in[i]) != std::string::npos) drop = true;
        }
        if (!drop) reads.push_back(in[i]);
    }

    while (reads.size() > 1) {
        std::size_t bi = 0, bj = 1, best = 0;
        bool found = false;
        for (std::size_t i = 0; i < reads.size(); ++i)
            for (std::size_t j = 0; j < reads.size(); ++j) {
                if (i == j) continue;
                std::size_t ov = overlap(reads[i], reads[j]);
                if (!found || ov > best) {
                    best = ov;
                    bi = i;
                    bj = j;
                    found = true;
                }
            }
        reads[bi] += reads[bj].substr(best);
        reads.erase(reads.begin() + static_cast<std::ptrdiff_t>(bj));
    }
    std::cout << reads[0] << '\n';
}
```

```hint
Scanning `i` and `j` in increasing order and replacing the best only on a **strictly** larger overlap
implements the tie-break rule for free.
```

```hint
After `reads[bi] += ...`, erasing index `bj` shifts later elements left; that's the intended behavior. Do the
assignment before the erase, since erasing first could shift `bi` itself.
```

```hint
Duplicates are the subtle part of containment: identical reads contain each other. Drop read `i` if an
identical read appears **earlier**, or if it's a proper substring of any other read.
```

```stdin
5
CATGC
CTAAGT
GCTA
TTCA
ATGCATC
```

```expected
GCTAAGTTCATGCATC
```

```stdin
4
ACGTACG
GTACGTT
ACG
GTACGTT
```

```expected
ACGTACGTT
```

```stdin
3
AAA
CCC
GGG
```

```expected hidden
AAACCCGGG
```

```stdin
1
GATTACA
```

```expected hidden
GATTACA
```

```stdin
6
TTAGGGTT
GGGTTAGG
TAGGGTTA
AGGGTTAGGG
CATTAG
GGGCAT
```

```expected hidden
CATTAGGGTTAGGGCAT
```
:::
