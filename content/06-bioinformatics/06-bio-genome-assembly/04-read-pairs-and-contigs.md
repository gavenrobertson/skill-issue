---
title: Read Pairs and Contigs
summary: Paired-end reads as (k,d)-mers, the paired de Bruijn graph, spelling strings from gapped patterns, and breaking an assembly graph into contigs along maximal non-branching paths.
---

## Paired-end reads

Short reads can't span long repeats. A cheap way to get long-range information anyway is **paired-end
sequencing**: cut the DNA into fragments of a known approximate length (the **insert size**, often 300 to
500 bases), and read about 150 bases from **both** ends of each fragment. You don't know the middle, but you
know that the two reads are a fixed distance apart in the genome.

In reality the second read comes from the opposite strand (so you reverse-complement it) and the insert
size varies by tens of bases. The idealized version used in algorithm design is the **(k, d)-mer**:

> A **(k, d)-mer** of a text is a pair of k-mers `(a | b)` where `a` starts at some position `i` and `b`
> starts at `i + k + d`: the two k-mers are separated by a gap of exactly `d` letters.

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string text = "TAATGCCATGGGATGTT";
    std::size_t k = 3, d = 2;
    std::vector<std::string> pairs;
    for (std::size_t i = 0; i + 2 * k + d <= text.size(); ++i)
        pairs.push_back("(" + text.substr(i, k) + "|" + text.substr(i + k + d, k) + ")");
    std::sort(pairs.begin(), pairs.end());
    for (const auto& p : pairs) std::cout << p << ' ';
    std::cout << '\n';
}
```

```output
(AAT|CAT) (ATG|ATG) (ATG|ATG) (CAT|GAT) (CCA|GGA) (GCC|GGG) (GGG|GTT) (TAA|CCA) (TGC|TGG) (TGG|TGT)
```

A text of length `n` has `n - (2k + d) + 1` of them. Each (k, d)-mer is a "read" of length `2k + d` with
the middle unknown.

## Spelling a string from gapped patterns

A sequence of (k, d)-mers in genome order defines two ordinary genome paths: the first components spell a
**prefix string** (the text without its last `k + d` letters) and the second components spell a **suffix
string** (the text without its first `k + d` letters). They must agree where they overlap:

> The sequence is consistent if `prefixString[k + d ..]` equals `suffixString[.. |suffixString| - (k + d)]`.
> The text is then `prefixString` followed by the last `k + d` letters of `suffixString`.

```cpp run
#include <iostream>
#include <optional>
#include <string>
#include <utility>
#include <vector>

std::optional<std::string> spell_gapped(const std::vector<std::pair<std::string, std::string>>& path, std::size_t k, std::size_t d) {
    std::string pre = path[0].first, suf = path[0].second;
    for (std::size_t i = 1; i < path.size(); ++i) {
        pre += path[i].first.back();
        suf += path[i].second.back();
    }
    std::size_t shift = k + d;
    for (std::size_t i = shift; i < pre.size(); ++i)
        if (pre[i] != suf[i - shift]) return std::nullopt;
    return pre + suf.substr(suf.size() - shift);
}

int main() {
    std::vector<std::pair<std::string, std::string>> path{
        {"TAA", "GCC"}, {"AAT", "CCA"}, {"ATG", "CAT"}, {"TGC", "ATG"}, {"GCC", "TGG"}, {"CCA", "GGG"},
        {"CAT", "GGA"}, {"ATG", "GAT"}, {"TGG", "ATG"}, {"GGG", "TGT"}, {"GGA", "GTT"}};
    if (auto s = spell_gapped(path, 3, 1)) std::cout << *s << '\n';
    path[4].second = "TGC";                       // break one pair
    std::cout << (spell_gapped(path, 3, 1) ? "consistent" : "inconsistent") << '\n';
}
```

```output
TAATGCCATGGGATGTT
inconsistent
```

## The paired de Bruijn graph

The de Bruijn graph idea extends to pairs. For a (k, d)-mer `(a | b)`, its **prefix** is the pair of
(k-1)-mers `(prefix(a) | prefix(b))` and its **suffix** is `(suffix(a) | suffix(b))`. The **paired de Bruijn
graph** has a node for each distinct pair of (k-1)-mers and an edge prefix → suffix for each (k, d)-mer.

The genome is again an Eulerian path, but now the gluing is much stricter: two pair-nodes are the same only
if **both** halves agree, i.e. if the same two (k-1)-mers occur at the same distance. A repeat of length `R`
creates ambiguity in the plain graph whenever `R >= k`, but in the paired graph only when the repeat is
longer than the whole pair, about `2k + d`. That's the whole point of paired reads.

There's a subtlety: an Eulerian path in the paired graph doesn't always spell a **consistent** string, so a
paired assembler tries Eulerian paths and checks each with the rule above. In practice assemblers use pairs
more loosely: to orient and order contigs (**scaffolding**), or to choose between paths through a repeat.

## Contigs: the unambiguous pieces

Real data never gives a single Eulerian path. Coverage gaps break the graph into pieces, errors add spurious
branches, and repeats create nodes where several paths cross. So assemblers don't output "the genome"; they
output **contigs**: long stretches that the graph determines **without ambiguity**.

> A node is **1-in-1-out** if its in-degree and out-degree are both 1. A **maximal non-branching path** is
> a path whose internal nodes are all 1-in-1-out, and whose two ends are not (it can't be extended), or an
> **isolated cycle** made entirely of 1-in-1-out nodes. Each one spells a contig.

The algorithm:

1. For every node `v` that is **not** 1-in-1-out, and every outgoing edge `v → w`: start a path `v, w` and
   extend it while the last node is 1-in-1-out. That's one contig.
2. Every edge not used yet lies on an isolated cycle of 1-in-1-out nodes. Walk each such cycle once.

```cpp run
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> kmers{"ATG", "ATG", "TGT", "TGG", "CAT", "GGA", "GAT", "AGA"};
    std::map<std::string, std::vector<std::string>> out;
    std::map<std::string, int> in;
    for (const auto& s : kmers) {
        out[s.substr(0, 2)].push_back(s.substr(1));
        ++in[s.substr(1)];
        out[s.substr(1)];
    }
    auto one_in_one_out = [&](const std::string& v) { return in[v] == 1 && out[v].size() == 1; };

    std::vector<std::string> contigs;
    for (auto& [v, succ] : out) {
        if (one_in_one_out(v)) continue;
        for (const auto& w0 : succ) {
            std::string contig = v + w0.back();
            std::string w = w0;
            while (one_in_one_out(w)) {
                w = out[w][0];
                contig += w.back();
            }
            contigs.push_back(contig);
        }
    }
    std::sort(contigs.begin(), contigs.end());
    for (const auto& c : contigs) std::cout << c << '\n';
}
```

```output
AGA
ATG
ATG
CAT
GAT
TGGA
TGT
```

(This graph has no isolated cycles, so step 2 isn't shown; the exercise below needs it.) `AT` has in-degree 2
(from `CA` and `GA`) and out-degree 2 (two copies of `ATG`), so every path breaks there: the repeat `AT` cuts
the assembly into contigs, exactly as repeats do in real assemblies.

:::quiz
The text `ACGTTGCA` with `k = 2`, `d = 1`. Which (k, d)-mer starts at position 0?

- [ ] `(AC|GT)`
- [x] `(AC|TT)`
- [ ] `(AC|TG)`
- [ ] `(ACG|TGC)`

The first k-mer is `AC` at position 0. The second starts at `0 + k + d = 3`: `TT`.
:::

:::quiz
Which nodes can be **internal** nodes of a maximal non-branching path?

- [ ] Any node with in-degree 1.
- [ ] Any node with out-degree 1.
- [x] Only nodes with in-degree 1 and out-degree 1.
- [ ] Only nodes that are not 1-in-1-out.

An internal node must be passed through without any choice: exactly one way in and exactly one way out.
Branching nodes can only be ends.
:::

## Exercises

:::exercise Paired composition {easy}
List the (k, d)-mers of a text, sorted lexicographically, keeping duplicates.

**Input:** `k`, `d` and the text (length at least `2k + d`).
**Output:** the (k, d)-mers as `(a|b)`, sorted as strings, separated by single spaces.

```cpp starter
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t k, d;
    std::string text;
    std::cin >> k >> d >> text;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t k, d;
    std::string text;
    std::cin >> k >> d >> text;
    std::vector<std::string> pairs;
    for (std::size_t i = 0; i + 2 * k + d <= text.size(); ++i)
        pairs.push_back("(" + text.substr(i, k) + "|" + text.substr(i + k + d, k) + ")");
    std::sort(pairs.begin(), pairs.end());
    for (std::size_t i = 0; i < pairs.size(); ++i) std::cout << (i ? " " : "") << pairs[i];
    std::cout << '\n';
}
```

```hint
The second k-mer of the pair starting at `i` starts at `i + k + d`. The last valid `i` satisfies
`i + 2k + d <= n`.
```

```stdin
3 1 TAATGCCATGGGATGTT
```

```expected
(AAT|CCA) (ATG|CAT) (ATG|GAT) (CAT|GGA) (CCA|GGG) (GCC|TGG) (GGA|GTT) (GGG|TGT) (TAA|GCC) (TGC|ATG) (TGG|ATG)
```

```stdin
2 0 AAAAA
```

```expected
(AA|AA) (AA|AA)
```

```stdin
1 3 ACGTA
```

```expected hidden
(A|A)
```
:::

:::exercise String from gapped patterns {medium}
Given (k, d)-mers **in genome order**, spell the text or detect that they are inconsistent. Consecutive pairs
always overlap correctly within each half (you may assume it); what can fail is the agreement between the
prefix string and the suffix string.

**Input:** `k`, `d`, `n`, then `n` (k, d)-mers written as `a|b`. You may assume `n >= d + 1`: with fewer
pairs, some letters in the gap of the first pair are covered by no k-mer at all.
**Output:** the text, or `inconsistent`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t k, d, n;
    std::cin >> k >> d >> n;
    for (std::size_t i = 0; i < n; ++i) {
        std::string pair;
        std::cin >> pair;
        std::string a = pair.substr(0, k), b = pair.substr(k + 1);
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t k, d, n;
    std::cin >> k >> d >> n;
    std::string pre, suf;
    for (std::size_t i = 0; i < n; ++i) {
        std::string pair;
        std::cin >> pair;
        std::string a = pair.substr(0, k), b = pair.substr(k + 1);
        if (i == 0) {
            pre = a;
            suf = b;
        } else {
            pre += a.back();
            suf += b.back();
        }
    }
    std::size_t shift = k + d;
    for (std::size_t i = shift; i < pre.size(); ++i)
        if (pre[i] != suf[i - shift]) {
            std::cout << "inconsistent\n";
            return 0;
        }
    std::cout << pre + suf.substr(suf.size() - shift) << '\n';
}
```

```hint
Spell the first components into `pre` and the second into `suf`, like two genome paths. Then `pre`, shifted
by `k + d`, must match `suf` wherever both are defined.
```

```hint
With `n = d + 1` pairs, `pre` has exactly `k + d` letters: there's nothing to check, and the text is just
`pre + suf`.
```

```stdin
4 2 4
GACC|GCGC
ACCG|CGCC
CCGA|GCCG
CGAG|CCGG
```

```expected
GACCGAGCGCCGG
```

```stdin
3 1 3
ACG|TAC
CGT|ACG
GTA|CGT
```

```expected
inconsistent
```

```stdin
3 2 11
TAA|GCC
AAT|CCA
ATG|CAT
TGC|ATG
GCC|TGC
CCA|GGG
CAT|GGA
ATG|GAT
TGG|ATG
GGG|TGT
GGA|GTT
```

```expected hidden
inconsistent
```

```stdin
2 1 2
AC|TT
CG|TG
```

```expected hidden
ACGTTG
```
:::

:::exercise Contigs from maximal non-branching paths {hard}
Generate all contigs of the de Bruijn graph of a collection of k-mers, including isolated cycles.

Rules that make the output unique:
- Duplicate k-mers are parallel edges. A node is 1-in-1-out if it has exactly one incoming and one outgoing
  edge (counting parallel edges).
- A non-branching path is spelled as usual: its first node, then the last letter of each next node.
- An **isolated cycle** is spelled starting from its **lexicographically smallest** node and going once
  around, **including** the return to that node. For example the cycle `AC → CG → GA → AC` spells `ACGAC`.

**Input:** `n`, then `n` k-mers of the same length `k >= 2`.
**Output:** all contigs, sorted lexicographically, one per line (duplicates are printed as often as they
occur).

```cpp starter
#include <iostream>
#include <map>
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
#include <map>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::map<std::string, std::vector<std::string>> out;
    std::map<std::string, int> in;
    for (int i = 0; i < n; ++i) {
        std::string s;
        std::cin >> s;
        std::string a = s.substr(0, s.size() - 1), b = s.substr(1);
        out[a].push_back(b);
        out[b];
        in[a];                     // make sure both nodes exist in `in`
        ++in[b];
    }
    auto simple = [&](const std::string& v) { return in[v] == 1 && out[v].size() == 1; };

    std::vector<std::string> contigs;
    std::map<std::string, bool> used;    // 1-in-1-out nodes already covered by a path
    for (auto& [v, succ] : out) {
        if (simple(v)) continue;
        for (const auto& w0 : succ) {
            std::string contig = v + w0.back();
            std::string w = w0;
            while (simple(w)) {
                used[w] = true;
                w = out[w][0];
                contig += w.back();
            }
            contigs.push_back(contig);
        }
    }
    // isolated cycles: every remaining 1-in-1-out node; the map visits the smallest node of each cycle first
    for (auto& [v, succ] : out) {
        if (!simple(v) || used[v]) continue;
        std::string contig = v, w = v;
        do {
            used[w] = true;
            w = out[w][0];
            contig += w.back();
        } while (w != v);
        contigs.push_back(contig);
    }
    std::sort(contigs.begin(), contigs.end());
    for (const auto& c : contigs) std::cout << c << '\n';
}
```

```hint
First pass: paths starting at branching nodes (not 1-in-1-out). Mark every 1-in-1-out node you walk through.
```

```hint
Second pass: any 1-in-1-out node that is still unmarked lies on an isolated cycle. Iterating the `std::map` in
key order means the first unmarked node you meet on a cycle is its smallest node: start the cycle there.
```

```hint
Create every node in both degree maps while reading the input, including nodes that only appear as a
suffix (out-degree 0). Otherwise the 1-in-1-out test inserts new keys into the map while you iterate over it.
```

```stdin
8
ATG
ATG
TGT
TGG
CAT
GGA
GAT
AGA
```

```expected
AGA
ATG
ATG
CAT
GAT
TGGA
TGT
```

```stdin
3
ACG
CGA
GAC
```

```expected
ACGAC
```

```stdin
7
TTA
TAC
ACG
CGT
GTA
AAC
CCC
```

```expected hidden
AAC
ACGTA
CCC
TAC
TTA
```

```stdin
1
AT
```

```expected hidden
AT
```

```stdin
9
GACG
ACGT
CGTT
CGTA
GTAC
TACG
AAAA
CTTC
TTCT
```

```expected hidden
AAAA
ACGT
CGTACG
CGTT
CTTCT
GACG
```
:::
