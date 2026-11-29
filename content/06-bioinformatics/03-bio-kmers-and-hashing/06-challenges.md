---
title: "k-mers and Hashing: Challenges"
summary: Hard k-mer problems from real genome analysis, frequent words with mismatches and reverse complements, clump finding, a MinHash genome distance matrix, greedy motif search with pseudocounts, and the median string.
---

These problems are the k-mer workhorses of genome analysis. Several come from the search for the
replication origin of bacteria (where a few 9-mers occur suspiciously often, with mismatches, on both
strands), the others from genome comparison and motif finding. Use the 2-bit encoding wherever it
helps; most of these problems become simple once a k-mer is an integer you can use as an array index.
Each statement fixes the tie-breaking rule, and the hidden tests check it.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
const std::uint64_t mask = (1ULL << (2 * 3)) - 1;
std::uint64_t code = 0;
for (char c : std::string("GATTACA"))
    code = ((code << 2) | (c == 'A' ? 0 : c == 'C' ? 1 : c == 'G' ? 2 : 3)) & mask;
std::cout << code;
```

- [x] `4`
- [ ] `9156`
- [ ] `ACA`
- [ ] `60`

The mask keeps only the last 3 bases, so after the loop `code` is the 3-mer `ACA`: `0·16 + 1·4 + 0 = 4`.
9156 is the code of the whole 7-mer, which needs no mask.
:::

:::quiz
Two bottom-4 sketches are `A = {3, 8, 15, 20}` and `B = {3, 9, 15, 30}`. What Jaccard estimate do they
give?

- [ ] `2/6 ≈ 0.33`
- [x] `2/4 = 0.5`
- [ ] `0.4`
- [ ] It can't be estimated from 4 values.

The 4 smallest values of the union are `3, 8, 9, 15`. Of those, `3` and `15` are in both sketches, so
the estimate is `2/4`. Dividing the intersection of the sketches by the size of their union (`2/6`) is a
common mistake: values like `20` and `30` lie beyond the union's bottom 4 and carry no information.
:::

## Problems

:::exercise Frequent words with mismatches and reverse complements {hard}
Find the k-mers `P` that maximize

```
Count_d(Text, P) + Count_d(Text, reverse_complement(P))
```

where `Count_d(Text, P)` is the number of positions of `Text` whose k-mer is within Hamming distance `d`
of `P`. `P` ranges over **all** `4^k` k-mers, including ones that never appear in the text.

The text may be lowercase (treat it as uppercase); windows containing a character other than `A C G T`
are not counted.

**Input:** line 1: the text. Line 2: `k d` (`1 <= k <= 10`, `0 <= d <= 3`, `d <= k`).
**Output:** all maximizing k-mers in lexicographic order, separated by spaces, then a line `count C`
with the maximum value. If the text has no valid window, print `none`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string text;
    std::size_t k, d;
    std::cin >> text >> k >> d;
}
```

```cpp solution
#include <cctype>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

std::uint64_t reverse_complement(std::uint64_t code, std::size_t k) {
    std::uint64_t rc = 0;
    for (std::size_t i = 0; i < k; ++i, code >>= 2) rc = (rc << 2) | (3 - (code & 3));
    return rc;
}

// Adds 1 to counts[n] and counts[rc(n)] for every n within distance d of code (positions >= from).
void add_neighbors(std::uint64_t code, std::size_t k, std::size_t d, std::size_t from, std::vector<std::uint32_t>& counts) {
    ++counts[code];
    ++counts[reverse_complement(code, k)];
    if (d == 0) return;
    for (std::size_t p = from; p < k; ++p) {
        const unsigned shift = static_cast<unsigned>(2 * (k - 1 - p));
        const std::uint64_t original = (code >> shift) & 3;
        for (std::uint64_t b = 0; b < 4; ++b) {
            if (b == original) continue;
            add_neighbors((code & ~(std::uint64_t{3} << shift)) | (b << shift), k, d - 1, p + 1, counts);
        }
    }
}

int main() {
    std::string text;
    std::size_t k = 1, d = 0;
    std::cin >> text >> k >> d;
    std::vector<std::uint32_t> counts(std::size_t{1} << (2 * k), 0);
    const std::uint64_t mask = (std::uint64_t{1} << (2 * k)) - 1;
    std::uint64_t code = 0;
    std::size_t valid = 0;
    bool any = false;
    for (char raw : text) {
        char c = static_cast<char>(std::toupper(static_cast<unsigned char>(raw)));
        int b = c == 'A' ? 0 : c == 'C' ? 1 : c == 'G' ? 2 : c == 'T' ? 3 : -1;
        if (b < 0) {
            valid = 0;
            continue;
        }
        code = ((code << 2) | static_cast<std::uint64_t>(b)) & mask;
        if (++valid >= k) {
            add_neighbors(code, k, d, 0, counts);
            any = true;
        }
    }
    if (!any) {
        std::cout << "none\n";
        return 0;
    }
    std::uint32_t best = 0;
    for (std::uint32_t c : counts) best = c > best ? c : best;
    bool first = true;
    for (std::uint64_t p = 0; p < counts.size(); ++p) {
        if (counts[p] != best) continue;
        std::string kmer(k, 'A');
        std::uint64_t x = p;
        for (std::size_t i = k; i-- > 0; x >>= 2) kmer[i] = "ACGT"[x & 3];
        std::cout << (first ? "" : " ") << kmer;
        first = false;
    }
    std::cout << "\ncount " << best << '\n';
}
```

```hint
Turn the question around: a window `w` contributes 1 to `Count_d(Text, P)` exactly when `P` is in the
d-neighborhood of `w`. So for each window, walk its neighborhood once and add 1 to each neighbor's
counter. No need to try all `4^k` patterns against all windows.
```

```hint
For the reverse-complement term: `w` is within `d` of `rc(P)` exactly when `rc(w)` is within `d` of
`P`, i.e. when `P = rc(n)` for some neighbor `n` of `w`. So also add 1 to `counts[rc(n)]`.
```

```hint
Use the 2-bit code as an index into a `std::vector<std::uint32_t>` of size `4^k`. Scanning the vector in
index order then lists the winners in lexicographic order.
```

```stdin
ACGTTGCATGTCGCATGATGCATGAGAGCT
4 1
```

```expected
ACAT ATGT
count 9
```

```stdin
AAAAAAAAAA
2 1
```

```expected hidden
AT TA
count 18
```

```stdin
ACGTNNacgt
4 0
```

```expected hidden
ACGT
count 4
```

```stdin
NNN
2 0
```

```expected hidden
none
```

```stdin
CTTGATCATCTTGATCATCTTGATCATCTTGATCTTGATC
9 2
```

```expected hidden
ATCATCATC ATCATGATC ATCATGATG ATGATCATG ATGATGATC CATCATGAT CATGATCAT GATCATCAT GATCATGAT GATGATGAT
count 11
```
:::

:::exercise Clump finding {hard}
Some k-mers form **clumps**: they occur many times within a short stretch of the genome, which hints at
a biological function (like the DnaA boxes near a bacterial replication origin). A k-mer forms an
`(L, t)`-clump if it occurs at least `t` times inside some window of length `L` of the genome; the
occurrences must lie entirely inside the window.

**Input:** line 1: the genome (uppercase `A C G T`). Line 2: `k L t` (`1 <= k <= 31`, `k <= L`).
**Output:** every k-mer that forms an `(L, t)`-clump, in lexicographic order, separated by spaces (or
`none`), then `count N` with how many there are. Your solution should be linear in the genome length
(for a fixed `k`): slide the window instead of recounting each one.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string genome;
    std::size_t k, L, t;
    std::cin >> genome >> k >> L >> t;
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <set>
#include <string>
#include <unordered_map>
#include <vector>

int main() {
    std::string genome;
    std::size_t k = 1, L = 1, t = 1;
    std::cin >> genome >> k >> L >> t;
    std::set<std::uint64_t> clumps;
    if (genome.size() >= L && L >= k) {
        // codes[i] = code of the k-mer starting at i
        const std::uint64_t mask = k == 32 ? ~0ULL : (1ULL << (2 * k)) - 1;
        std::vector<std::uint64_t> codes;
        std::uint64_t code = 0;
        for (std::size_t i = 0; i < genome.size(); ++i) {
            const char c = genome[i];
            code = ((code << 2) | static_cast<std::uint64_t>(c == 'A' ? 0 : c == 'C' ? 1 : c == 'G' ? 2 : 3)) & mask;
            if (i + 1 >= k) codes.push_back(code);
        }
        const std::size_t per_window = L - k + 1;   // k-mers fully inside a window
        std::unordered_map<std::uint64_t, std::size_t> counts;
        for (std::size_t i = 0; i < codes.size(); ++i) {
            if (++counts[codes[i]] >= t) clumps.insert(codes[i]);
            if (i + 1 >= per_window) --counts[codes[i + 1 - per_window]];   // leaves the window
        }
    }
    bool first = true;
    for (std::uint64_t c : clumps) {
        std::string kmer(k, 'A');
        for (std::size_t i = k; i-- > 0; c >>= 2) kmer[i] = "ACGT"[c & 3];
        std::cout << (first ? "" : " ") << kmer;
        first = false;
    }
    std::cout << (clumps.empty() ? "none" : "") << "\ncount " << clumps.size() << '\n';
}
```

```hint
A window of length `L` contains the `L − k + 1` k-mers that start inside it and end inside it. Slide the
window one position at a time: add the k-mer that enters and remove the one that leaves.
```

```hint
Check the count right after adding a k-mer. If it reached `t`, record the k-mer in a `std::set` (sorted
output for free). Remember to decrement **after** the check, once the window is full.
```

```stdin
CGGACTCGACAGATGTGAAGAACGACAATGTGAAGACTCGACACGACAGAGTGAAGAGAAGAGGAAACATTGTAA
5 50 4
```

```expected
CGACA GAAGA
count 2
```

```stdin
AAAAAAAA
3 4 2
```

```expected hidden
AAA
count 1
```

```stdin
ACGTTTTTACGT
4 12 2
```

```expected hidden
ACGT TTTT
count 2
```

```stdin
ACGTACGT
4 5 2
```

```expected hidden
none
count 0
```

```stdin
ACG
4 4 1
```

```expected hidden
none
count 0
```
:::

:::exercise MinHash distance matrix {hard}
Estimate the similarity of several genomes with MinHash sketches, the way Mash does, and compare the
estimates with the exact values.

**Sketches.** For each genome, take the set of **canonical** k-mer codes (`A=0, C=1, G=2, T=3`, first
base most significant; canonical = the smaller code of the k-mer and its reverse complement; windows
with non-`ACGT` characters skipped; case-insensitive). Hash each code with `splitmix64` (as in the
lessons) and keep the `s` smallest distinct hash values (all of them if there are fewer).

**Comparison** of genomes `X` and `Y`: let `U` be the `s` smallest values of the union of their two
sketches (all of them if there are fewer), and `shared` the number of values in `U` that occur in
**both** sketches. The estimate is `j = shared / |U|`, and the Mash distance is
`D = −ln(2j / (1 + j)) / k`, or exactly `1` when `j = 0` and exactly `0` when `j = 1`. The exact Jaccard similarity uses the full
k-mer sets.

**Input:** line 1: `k s` (`1 <= k <= 31`, `s >= 1`). Then a FASTA file (wrapped lines, blank lines,
lowercase possible).
**Output:** one line for each pair of records `i < j` in input order:

```
NAME_I NAME_J SHARED/SIZE_U jaccard=J mash=D exact=E
```

with `J`, `D` and `E` printed with 4 decimals. If `U` is empty, print `NAME_I NAME_J 0/0 NA`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

std::uint64_t splitmix64(std::uint64_t x) {
    x += 0x9e3779b97f4a7c15ULL;
    x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
    x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
    return x ^ (x >> 31);
}

int main() {
    std::size_t k, s;
    std::cin >> k >> s;
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <iterator>
#include <string>
#include <vector>

std::uint64_t splitmix64(std::uint64_t x) {
    x += 0x9e3779b97f4a7c15ULL;
    x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
    x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
    return x ^ (x >> 31);
}

struct Genome {
    std::string name, seq;
    std::vector<std::uint64_t> kmers;    // sorted distinct canonical codes
    std::vector<std::uint64_t> sketch;   // sorted s smallest hashes
};

std::vector<std::uint64_t> canonical_set(const std::string& s, std::size_t k) {
    std::vector<std::uint64_t> out;
    const std::uint64_t mask = (1ULL << (2 * k)) - 1;
    const unsigned shift = static_cast<unsigned>(2 * (k - 1));
    std::uint64_t fwd = 0, rev = 0;
    std::size_t valid = 0;
    for (char raw : s) {
        char c = static_cast<char>(std::toupper(static_cast<unsigned char>(raw)));
        int b = c == 'A' ? 0 : c == 'C' ? 1 : c == 'G' ? 2 : c == 'T' ? 3 : -1;
        if (b < 0) {
            valid = 0;
            continue;
        }
        fwd = ((fwd << 2) | static_cast<std::uint64_t>(b)) & mask;
        rev = (rev >> 2) | (static_cast<std::uint64_t>(3 - b) << shift);
        if (++valid >= k) out.push_back(std::min(fwd, rev));
    }
    std::sort(out.begin(), out.end());
    out.erase(std::unique(out.begin(), out.end()), out.end());
    return out;
}

int main() {
    std::size_t k = 1, s = 1;
    std::string line;
    std::getline(std::cin, line);
    {
        std::size_t pos = 0;
        k = std::stoul(line, &pos);
        s = std::stoul(line.substr(pos));
    }
    std::vector<Genome> genomes;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;
        if (line[0] == '>') genomes.push_back({line.substr(1, line.find_first_of(" \t") - 1), "", {}, {}});
        else if (!genomes.empty()) genomes.back().seq += line;
    }
    for (Genome& g : genomes) {
        g.kmers = canonical_set(g.seq, k);
        for (std::uint64_t c : g.kmers) g.sketch.push_back(splitmix64(c));
        std::sort(g.sketch.begin(), g.sketch.end());   // splitmix64 is a bijection: no duplicates
        if (g.sketch.size() > s) g.sketch.resize(s);
    }
    std::cout << std::fixed << std::setprecision(4);
    for (std::size_t i = 0; i < genomes.size(); ++i)
        for (std::size_t j = i + 1; j < genomes.size(); ++j) {
            const Genome &x = genomes[i], &y = genomes[j];
            std::vector<std::uint64_t> uni;
            std::set_union(x.sketch.begin(), x.sketch.end(), y.sketch.begin(), y.sketch.end(), std::back_inserter(uni));
            if (uni.size() > s) uni.resize(s);
            std::cout << x.name << ' ' << y.name << ' ';
            if (uni.empty()) {
                std::cout << "0/0 NA\n";
                continue;
            }
            std::size_t shared = 0;
            for (std::uint64_t h : uni)
                shared += std::binary_search(x.sketch.begin(), x.sketch.end(), h) &&
                          std::binary_search(y.sketch.begin(), y.sketch.end(), h);
            const double jac = static_cast<double>(shared) / static_cast<double>(uni.size());
            const double mash = shared == 0            ? 1.0
                              : shared == uni.size() ? 0.0
                                                     : -std::log(2 * jac / (1 + jac)) / static_cast<double>(k);
            std::vector<std::uint64_t> inter;
            std::set_intersection(x.kmers.begin(), x.kmers.end(), y.kmers.begin(), y.kmers.end(),
                                  std::back_inserter(inter));
            const double exact = static_cast<double>(inter.size()) /
                                 static_cast<double>(x.kmers.size() + y.kmers.size() - inter.size());
            std::cout << shared << '/' << uni.size() << " jaccard=" << jac << " mash=" << mash
                      << " exact=" << exact << '\n';
        }
}
```

```hint
Store each sketch as a **sorted** vector. Then `std::set_union` merges two sketches, you truncate the
result to `s`, and `std::binary_search` tells you whether a value is in a sketch.
```

```hint
The exact Jaccard needs the full sets: keep each genome's sorted, deduplicated canonical codes and use
`std::set_intersection`. The union size is `|A| + |B| − |A ∩ B|`.
```

```hint
A Mash distance of `−ln(2j/(1+j))/k` is 0 for identical sketches (`j = 1`). Handle `j = 0` separately:
the logarithm of 0 is `−∞`.
```

```stdin
5 20
>ref
ACGTTGCATGTCGCATGATGCATGAGAGCTTTAGGCATCGATCGGATCCATG
>mut
ACGTTGCATGTCGCATGTTGCATGAGAGCTTTAGGCATCGATCCGATCCATG
>other
TTTTTTTTTTGGGGGGGGGGAAAAAAAAAACCCCCCCCCC
```

```expected
ref mut 19/20 jaccard=0.9500 mash=0.0052 exact=0.9024
ref other 0/20 jaccard=0.0000 mash=1.0000 exact=0.0000
mut other 0/20 jaccard=0.0000 mash=1.0000 exact=0.0000
```

```stdin
3 4
>a
acgtac
GTAC
>b

GTACGT
>empty
NNNN
>tiny
AC
```

```expected hidden
a b 2/2 jaccard=1.0000 mash=0.0000 exact=1.0000
a empty 0/2 jaccard=0.0000 mash=1.0000 exact=0.0000
a tiny 0/2 jaccard=0.0000 mash=1.0000 exact=0.0000
b empty 0/2 jaccard=0.0000 mash=1.0000 exact=0.0000
b tiny 0/2 jaccard=0.0000 mash=1.0000 exact=0.0000
empty tiny 0/0 NA
```

```stdin
4 100
>x
ACGTTGCA
>y
TGCAACGT
```

```expected hidden
x y 5/5 jaccard=1.0000 mash=0.0000 exact=1.0000
```
:::

:::exercise Greedy motif search with pseudocounts {hard}
Find a regulatory motif shared by `t` sequences with the greedy algorithm, exactly as specified here:

1. `best` = the first k-mer of every sequence.
2. For every k-mer `m` of the **first** sequence, left to right:
   - `motifs = [m]`;
   - for `i = 2, ..., t`: build the profile of `motifs` **with pseudocounts** (each entry is
     `(count + 1) / (number of motifs so far + 4)`), and append the profile-most probable k-mer of
     sequence `i` (the earliest one on ties);
   - if `score(motifs) < score(best)` (strictly), set `best = motifs`.
3. `score` is the number of bases that differ from the consensus (lesson 5).

To compare probabilities exactly, note that every profile entry has the same denominator: compare the
products of the numerators `count + 1` as 64-bit integers.

**Input:** line 1: `k t`. Then `t` lines with uppercase DNA strings (each at least `k` long).
**Output:** the `t` motifs of `best`, one per line, then `score S`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t k, t;
    std::cin >> k >> t;
    std::vector<std::string> dna(t);
    for (auto& s : dna) std::cin >> s;
}
```

```cpp solution
#include <array>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int base_index(char c) { return c == 'A' ? 0 : c == 'C' ? 1 : c == 'G' ? 2 : 3; }

std::size_t score(const std::vector<std::string>& motifs) {
    const std::size_t k = motifs[0].size();
    std::size_t total = 0;
    for (std::size_t j = 0; j < k; ++j) {
        std::array<std::size_t, 4> count{};
        for (const auto& m : motifs) ++count[static_cast<std::size_t>(base_index(m[j]))];
        std::size_t best = 0;
        for (std::size_t c : count) best = c > best ? c : best;
        total += motifs.size() - best;
    }
    return total;
}

// Profile-most probable k-mer of text, comparing products of (count + 1) exactly.
std::string most_probable(const std::string& text, const std::vector<std::string>& motifs, std::size_t k) {
    std::vector<std::array<std::uint64_t, 4>> numer(k, std::array<std::uint64_t, 4>{1, 1, 1, 1});
    for (const auto& m : motifs)
        for (std::size_t j = 0; j < k; ++j) ++numer[j][static_cast<std::size_t>(base_index(m[j]))];
    std::uint64_t best = 0;
    std::size_t best_pos = 0;
    for (std::size_t i = 0; i + k <= text.size(); ++i) {
        std::uint64_t p = 1;
        for (std::size_t j = 0; j < k; ++j) p *= numer[j][static_cast<std::size_t>(base_index(text[i + j]))];
        if (p > best) {   // strict: the earliest wins ties (every product is at least 1)
            best = p;
            best_pos = i;
        }
    }
    return text.substr(best_pos, k);
}

int main() {
    std::size_t k = 1, t = 1;
    std::cin >> k >> t;
    std::vector<std::string> dna(t);
    for (auto& s : dna) std::cin >> s;

    std::vector<std::string> best;
    for (const auto& s : dna) best.push_back(s.substr(0, k));
    std::size_t best_score = score(best);
    for (std::size_t start = 0; start + k <= dna[0].size(); ++start) {
        std::vector<std::string> motifs{dna[0].substr(start, k)};
        for (std::size_t i = 1; i < t; ++i) motifs.push_back(most_probable(dna[i], motifs, k));
        std::size_t sc = score(motifs);
        if (sc < best_score) {
            best_score = sc;
            best = motifs;
        }
    }
    for (const auto& m : best) std::cout << m << '\n';
    std::cout << "score " << best_score << '\n';
}
```

```hint
Write three functions: `score(motifs)`, `most_probable(text, motifs)` and the main loop. With
pseudocounts every numerator is at least 1, so no probability is ever 0.
```

```hint
The products of `k` numerators, each at most `t + 1`, fit easily in a `std::uint64_t` for the sizes in
the tests; no floating point needed.
```

```stdin
3 5
GGCGTTCAGGCA
AAGAATCAGTCA
CAAGGAGTTCGC
CACGTCAATCAC
CAATAATATTCG
```

```expected
TTC
ATC
TTC
ATC
TTC
score 2
```

```stdin
4 3
ACGTACGT
TTTTACGA
GGACGTGG
```

```expected hidden
ACGT
ACGA
ACGT
score 1
```

```stdin
2 1
GATTACA
```

```expected hidden
GA
score 0
```

```stdin
5 4
AAAAAAAAAA
CCCCCCCCCC
GGGGGGGGGG
TTTTTTTTTT
```

```expected hidden
AAAAA
CCCCC
GGGGG
TTTTT
score 15
```
:::

:::exercise Median string {hard}
The **median string** problem looks for the k-mer that is closest to all sequences at once. The distance
between a k-mer `P` and one sequence is the smallest Hamming distance between `P` and any k-mer of the
sequence; `d(P, Dna)` is the sum of these distances over all sequences. Find the k-mer `P` (among all
`4^k`) with the smallest `d(P, Dna)`; on a tie, the lexicographically smallest one.

**Input:** line 1: `k` (`1 <= k <= 7`). Then one DNA string per line (uppercase, each at least `k` long).
**Output:** the median string on line 1, `distance D` on line 2 and `ties N` on line 3, where `N` is how
many k-mers reach the minimum distance (including the reported one).

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t k;
    std::cin >> k;
    std::vector<std::string> dna;
    std::string s;
    while (std::cin >> s) dna.push_back(s);
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t k = 1;
    std::cin >> k;
    std::vector<std::string> dna;
    std::string s;
    while (std::cin >> s) dna.push_back(s);

    std::size_t best = static_cast<std::size_t>(-1), ties = 0;
    std::string best_pattern;
    std::string pattern(k, 'A');
    const std::size_t total = std::size_t{1} << (2 * k);
    for (std::size_t code = 0; code < total; ++code) {   // increasing code = lexicographic order
        std::size_t x = code;
        for (std::size_t i = k; i-- > 0; x >>= 2) pattern[i] = "ACGT"[x & 3];
        std::size_t distance = 0;
        for (const auto& text : dna) {
            std::size_t closest = k;
            for (std::size_t i = 0; i + k <= text.size() && closest > 0; ++i) {
                std::size_t d = 0;
                for (std::size_t j = 0; j < k && d < closest; ++j) d += text[i + j] != pattern[j];
                if (d < closest) closest = d;
            }
            distance += closest;
        }
        if (distance < best) {
            best = distance;
            best_pattern = pattern;
            ties = 1;
        } else if (distance == best) {
            ++ties;
        }
    }
    std::cout << best_pattern << "\ndistance " << best << "\nties " << ties << '\n';
}
```

```hint
Enumerate codes `0 .. 4^k − 1` and decode each one: increasing codes are lexicographic order, so a strict
`<` keeps the smallest pattern on ties, and counting the `==` cases gives the number of ties.
```

```hint
Stop scanning a window as soon as its mismatches reach the best distance found so far for that
sequence, and stop scanning a sequence once some window has distance 0.
```

```stdin
3
AAATTGACGCAT
GACGACCACGTT
CGTCAGCGCCTG
GCTGAGCACCGG
AGTACGGGACAG
```

```expected
ACG
distance 2
ties 2
```

```stdin
2
ACGT
ACGT
```

```expected hidden
AC
distance 0
ties 3
```

```stdin
4
AAAA
TTTT
```

```expected hidden
AAAA
distance 4
ties 16
```
:::
