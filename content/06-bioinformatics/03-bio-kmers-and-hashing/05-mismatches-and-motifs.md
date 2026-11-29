---
title: Mismatches, Neighborhoods and Motifs
summary: Hamming distance and approximate occurrences, generating all k-mers within d mismatches, and the basics of motif finding, from count and profile matrices to consensus strings, scores and the profile-most probable k-mer.
---

## Biology rarely repeats itself exactly

Proteins that switch genes on and off (**transcription factors**) bind short DNA sites, typically 6 to 20
bases, near the genes they control. A factor recognizes a **motif**, not one exact string: the sites
it binds differ from each other at a few positions. The replication origin of a bacterium contains
several copies of a 9-mer called the **DnaA box**, but the copies have a mismatch here and there, and
some are on the opposite strand. To find such signals, k-mer counting has to tolerate mismatches.

## Hamming distance and approximate occurrences

The **Hamming distance** between two strings of the same length is the number of positions where they
differ. A pattern **approximately occurs** at position `i` of a text if the k-mer there is within
Hamming distance `d` of the pattern.

```cpp run
#include <iostream>
#include <string_view>

std::size_t hamming(std::string_view a, std::string_view b) {
    std::size_t d = 0;
    for (std::size_t i = 0; i < a.size(); ++i) d += a[i] != b[i];
    return d;
}

int main() {
    std::string_view text = "CGCCCGAATCCAGAACGCATTCCCATATTTCGGGACCACTGGCCTCCACGGTACGGACGTCAATCAAAT";
    std::string_view pattern = "ATTCTGGA";
    for (std::size_t i = 0; i + pattern.size() <= text.size(); ++i) {
        std::size_t d = hamming(text.substr(i, pattern.size()), pattern);
        if (d <= 3) std::cout << i << ' ' << text.substr(i, pattern.size()) << " d=" << d << '\n';
    }
}
```

```output
6 AATCCAGA d=3
7 ATCCAGAA d=3
26 ATTTCGGG d=3
27 TTTCGGGA d=2
```

Stopping early once the count exceeds `d` makes this much faster in practice, since most windows fail
after a few characters.

## The d-neighborhood

The **d-neighborhood** of a k-mer is the set of all k-mers within Hamming distance `d` of it. Its size is

```
|N(k, d)| = Σ_{i=0..d} C(k, i) · 3^i
```

(choose `i` positions, then one of 3 other bases at each). For `k = 9, d = 1` that's 1 + 27 = 28; for
`d = 2`, 28 + 36 · 9 = 352. Generating neighborhoods turns "which k-mer has the most approximate
occurrences?" from an enumeration of all `4^k` candidates into: for each k-mer of the text, add 1 to
every k-mer in its neighborhood. The neighbors can be generated recursively, which is easiest with the
2-bit encoding: changing base `p` of a code is replacing its two bits.

```cpp run
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

// All codes within distance d of code (a k-mer), changing only positions >= from.
void neighbors(std::uint64_t code, std::size_t k, std::size_t d, std::size_t from, std::vector<std::uint64_t>& out) {
    out.push_back(code);
    if (d == 0) return;
    for (std::size_t p = from; p < k; ++p) {
        unsigned shift = static_cast<unsigned>(2 * (k - 1 - p));
        std::uint64_t original = (code >> shift) & 3;
        for (std::uint64_t b = 0; b < 4; ++b) {
            if (b == original) continue;
            std::uint64_t changed = (code & ~(std::uint64_t{3} << shift)) | (b << shift);
            neighbors(changed, k, d - 1, p + 1, out);   // later positions only: no duplicates
        }
    }
}

int main() {
    std::vector<std::uint64_t> out;
    neighbors(0b000110, 3, 1, 0, out);   // ACG
    for (std::uint64_t c : out) {
        std::string s(3, 'A');
        for (std::size_t i = 3; i-- > 0; c >>= 2) s[i] = "ACGT"[c & 3];
        std::cout << s << ' ';
    }
    std::cout << "\n" << out.size() << " neighbors\n";
}
```

```output
ACG CCG GCG TCG AAG AGG ATG ACA ACC ACT
10 neighbors
```

Changing positions in increasing order (`from = p + 1`) generates each neighbor exactly once, which is
why no deduplication is needed.

## Motif matrices

Suppose we have one candidate site from each of `t` sequences, all of length `k`. Stack them into a
`t × k` **motif matrix** and summarize each column:

```
motifs        count matrix (per column)       profile (count / t)
TCGGGGGTTTTT  A: 2 2 0 0 0 0 9 1 1 1 3 0       A: .2 .2 0  0  0  0 .9 .1 .1 .1 .3 0
CCGGTGACTTAC  C: 1 6 0 0 0 0 0 4 1 2 4 6       C: .1 .6 0  0  0  0 0  .4 .1 .2 .4 .6
ACGGGGATTTTC  G: 0 0 10 10 9 9 1 0 0 0 0 0     G: 0  0  1  1 .9 .9 .1 0  0  0  0  0
TTGGGGACTTTT  T: 7 2 0 0 1 1 0 5 8 7 3 4       T: .7 .2 0  0 .1 .1 0  .5 .8 .7 .3 .4
... (10 rows)
consensus:    T C G G G G A T T T C C
```

- the **count matrix** has, for each column, the number of each base;
- the **profile** divides by `t`: an estimate of the probability of each base at each position;
- the **consensus** takes the most frequent base of each column; it's the "ideal" site, which may not
  occur anywhere exactly;
- the **score** counts the bases that disagree with the consensus: `Σ over columns (t − max count)`.
  Lower is better (more conserved).

The probability that a profile generates a k-mer is the product of the profile entries of its bases.
The **profile-most probable k-mer** of a text is the k-mer with the highest such probability. Motif
finding algorithms alternate between "build a profile from the current motifs" and "pick each
sequence's profile-most probable k-mer" (greedy search and Gibbs sampling).

A zero in a profile is fatal for that game: one unseen base makes a k-mer's probability 0, no matter how
well the rest matches. The standard fix is **pseudocounts** (Laplace's rule of succession): add 1 to
every count before dividing, so the profile becomes `(count + 1) / (t + 4)`.

```cpp run
#include <iostream>
#include <string>
#include <vector>

int main() {
    const std::vector<std::string> motifs = {"TCGGGGGTTTTT", "CCGGTGACTTAC", "ACGGGGATTTTC", "TTGGGGACTTTT",
                                             "AAGGGGACTTCC", "TTGGGGACTTCC", "TCGGGGATTCAT", "TCGGGGATTCCT",
                                             "TAGGGGAACTAC", "TCGGGTATAACC"};
    const std::size_t k = motifs[0].size(), t = motifs.size();
    std::string consensus;
    std::size_t score = 0;
    for (std::size_t j = 0; j < k; ++j) {
        std::size_t count[4] = {0, 0, 0, 0};
        for (const auto& m : motifs) ++count[std::string("ACGT").find(m[j])];
        std::size_t best = 0;
        for (std::size_t b = 1; b < 4; ++b)
            if (count[b] > count[best]) best = b;   // strict: ties keep the earlier base (A < C < G < T)
        consensus += "ACGT"[best];
        score += t - count[best];
    }
    std::cout << "consensus " << consensus << ", score " << score << '\n';
}
```

```output
consensus TCGGGGATTTCC, score 30
```

:::quiz
How many 4-mers are within Hamming distance 1 of `ACGT`, including `ACGT` itself?

- [ ] 4
- [ ] 12
- [x] 13
- [ ] 16

One string at distance 0, plus 4 positions × 3 alternative bases = 12 at distance 1: 13 in total.
:::

:::quiz
A profile has `0` for `T` in its first column. What is the probability that this profile generates a
k-mer starting with `T`, and what fixes the problem?

- [x] 0, whatever the other bases; adding pseudocounts fixes it.
- [ ] A small positive number; nothing needs fixing.
- [ ] 0; using a longer k fixes it.
- [ ] It depends on the consensus.

The probability is a product, so a single zero factor makes it 0. With pseudocounts every entry is at
least `1/(t + 4)`, so near-misses keep a small but nonzero probability.
:::

## Exercises

:::exercise Approximate occurrences {easy}
Find all positions where a pattern occurs in a text with at most `d` mismatches.

**Input:** line 1: the pattern. Line 2: the text. Line 3: `d`.
**Output:** the 0-based starting positions separated by spaces (or `none`), and on the next line
`count C`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string pattern, text;
    std::size_t d;
    std::cin >> pattern >> text >> d;
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string pattern, text;
    std::size_t d = 0;
    std::cin >> pattern >> text >> d;
    std::size_t count = 0;
    for (std::size_t i = 0; i + pattern.size() <= text.size(); ++i) {
        std::size_t mismatches = 0;
        for (std::size_t j = 0; j < pattern.size() && mismatches <= d; ++j) mismatches += text[i + j] != pattern[j];
        if (mismatches <= d) {
            std::cout << (count ? " " : "") << i;
            ++count;
        }
    }
    std::cout << (count ? "" : "none") << "\ncount " << count << '\n';
}
```

```hint
Count mismatches window by window; stop counting a window as soon as it exceeds `d`.
```

```stdin
ATTCTGGA
CGCCCGAATCCAGAACGCATTCCCATATTTCGGGACCACTGGCCTCCACGGTACGGACGTCAATCAAAT
3
```

```expected
6 7 26 27
count 4
```

```stdin
AAA
TTTTTT
2
```

```expected hidden
none
count 0
```

```stdin
AA
AAAA
0
```

```expected hidden
0 1 2
count 3
```
:::

:::exercise The d-neighborhood {medium}
List the d-neighborhood of a pattern: all strings over `A C G T` of the same length within Hamming
distance `d` of it (including the pattern itself).

**Input:** line 1: the pattern (uppercase, length 1 to 10). Line 2: `d` (`0 <= d <= length`).
**Output:** the number of neighbors on line 1, then the neighbors in lexicographic order, one per line.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string pattern;
    std::size_t d;
    std::cin >> pattern >> d;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

void neighbors(std::string& s, std::size_t d, std::size_t from, std::vector<std::string>& out) {
    out.push_back(s);
    if (d == 0) return;
    for (std::size_t p = from; p < s.size(); ++p) {
        const char original = s[p];
        for (char b : {'A', 'C', 'G', 'T'}) {
            if (b == original) continue;
            s[p] = b;
            neighbors(s, d - 1, p + 1, out);
        }
        s[p] = original;
    }
}

int main() {
    std::string pattern;
    std::size_t d = 0;
    std::cin >> pattern >> d;
    std::vector<std::string> out;
    neighbors(pattern, d, 0, out);
    std::sort(out.begin(), out.end());
    std::cout << out.size() << '\n';
    for (const auto& s : out) std::cout << s << '\n';
}
```

```hint
Recursive idea: the neighborhood consists of the pattern itself, plus, for each position `p` and each
other base, the (d − 1)-neighborhood of the changed string restricted to positions after `p`.
```

```hint
Restricting the recursion to later positions avoids duplicates, but you still need to sort the result.
```

```stdin
ACG
1
```

```expected
10
AAG
ACA
ACC
ACG
ACT
AGG
ATG
CCG
GCG
TCG
```

```stdin
GT
2
```

```expected hidden
16
AA
AC
AG
AT
CA
CC
CG
CT
GA
GC
GG
GT
TA
TC
TG
TT
```

```stdin
TTTT
0
```

```expected hidden
1
TTTT
```
:::

:::exercise Consensus and score {medium}
Summarize a motif matrix: print the count matrix, the consensus string and the score.

**Input:** `t` motifs of equal length `k`, one per line (uppercase `A C G T`, `t >= 1`).
**Output:** four lines `A: c1 c2 ... ck`, `C: ...`, `G: ...`, `T: ...` with the counts per column, then
`consensus S` (in each column the most frequent base; on a tie, the first in the order `A C G T`), then
`score N` (the number of bases that differ from the consensus).

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> motifs;
    std::string m;
    while (std::cin >> m) motifs.push_back(m);
}
```

```cpp solution
#include <array>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> motifs;
    std::string m;
    while (std::cin >> m) motifs.push_back(m);
    const std::size_t k = motifs.empty() ? 0 : motifs[0].size();
    std::vector<std::array<std::size_t, 4>> count(k, std::array<std::size_t, 4>{});
    for (const auto& motif : motifs)
        for (std::size_t j = 0; j < k; ++j) {
            switch (motif[j]) {
                case 'A': ++count[j][0]; break;
                case 'C': ++count[j][1]; break;
                case 'G': ++count[j][2]; break;
                default: ++count[j][3]; break;
            }
        }
    for (std::size_t b = 0; b < 4; ++b) {
        std::cout << "ACGT"[b] << ':';
        for (std::size_t j = 0; j < k; ++j) std::cout << ' ' << count[j][b];
        std::cout << '\n';
    }
    std::string consensus;
    std::size_t score = 0;
    for (std::size_t j = 0; j < k; ++j) {
        std::size_t best = 0;
        for (std::size_t b = 1; b < 4; ++b)
            if (count[j][b] > count[j][best]) best = b;
        consensus += "ACGT"[best];
        score += motifs.size() - count[j][best];
    }
    std::cout << "consensus " << consensus << "\nscore " << score << '\n';
}
```

```hint
Store counts as `count[column][base]`. Picking the maximum with a strict `>` while scanning A, C, G, T
implements the tie rule automatically.
```

```stdin
TCGGGGGTTTTT
CCGGTGACTTAC
ACGGGGATTTTC
TTGGGGACTTTT
AAGGGGACTTCC
TTGGGGACTTCC
TCGGGGATTCAT
TCGGGGATTCCT
TAGGGGAACTAC
TCGGGTATAACC
```

```expected
A: 2 2 0 0 0 0 9 1 1 1 3 0
C: 1 6 0 0 0 0 0 4 1 2 4 6
G: 0 0 10 10 9 9 1 0 0 0 0 0
T: 7 2 0 0 1 1 0 5 8 7 3 4
consensus TCGGGGATTTCC
score 30
```

```stdin
AC
CA
```

```expected hidden
A: 1 1
C: 1 1
G: 0 0
T: 0 0
consensus AA
score 2
```

```stdin
GATTACA
```

```expected hidden
A: 0 1 0 0 1 0 1
C: 0 0 0 0 0 1 0
G: 1 0 0 0 0 0 0
T: 0 0 1 1 0 0 0
consensus GATTACA
score 0
```
:::

:::exercise Profile-most probable k-mer {medium}
Given a profile matrix, find the k-mer of a text that the profile is most likely to generate: the
probability of a k-mer is the product, over its positions `j`, of the profile entry for its base in
column `j`. If several k-mers tie for the highest probability (including when all are 0), report the
one that occurs **first** in the text.

**Input:** line 1: the text. Line 2: `k`. Then four lines with `k` numbers each: the profile rows for
`A`, `C`, `G` and `T`.
**Output:** the profile-most probable k-mer.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string text;
    std::size_t k;
    std::cin >> text >> k;
    std::vector<std::vector<double>> profile(4, std::vector<double>(k));
    for (auto& row : profile)
        for (double& p : row) std::cin >> p;
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string text;
    std::size_t k = 1;
    std::cin >> text >> k;
    std::vector<std::vector<double>> profile(4, std::vector<double>(k));
    for (auto& row : profile)
        for (double& p : row) std::cin >> p;

    auto index = [](char c) { return c == 'A' ? 0 : c == 'C' ? 1 : c == 'G' ? 2 : 3; };
    double best = -1;
    std::size_t best_pos = 0;
    for (std::size_t i = 0; i + k <= text.size(); ++i) {
        double p = 1;
        for (std::size_t j = 0; j < k; ++j) p *= profile[static_cast<std::size_t>(index(text[i + j]))][j];
        if (p > best) {   // strict: the first k-mer wins ties
            best = p;
            best_pos = i;
        }
    }
    std::cout << text.substr(best_pos, k) << '\n';
}
```

```hint
Start the best probability at `-1` so that even a probability of 0 replaces it once, and compare with a
strict `>` so the earliest k-mer wins ties.
```

```stdin
ACCTGTTTATTGCCTAAGTTCCGAACAAACCCAATATAGCCCGAGGGCCT
5
0.2 0.2 0.3 0.2 0.3
0.4 0.3 0.1 0.5 0.1
0.3 0.3 0.5 0.2 0.4
0.1 0.2 0.1 0.1 0.2
```

```expected
CCGAG
```

```stdin
TTTTACGT
2
0 0
0 0
0 0
0 0
```

```expected hidden
TT
```

```stdin
AGCAGCTTTGACTGCAACGGGCAATATGTCTCTGTGTGGATTAAAAAAAGAGTGTCTGATCTGAACTGGTTACCTGCCGTGAGTAAAT
8
0.7 0.2 0.1 0.5 0.4 0.3 0.2 0.1
0.2 0.2 0.5 0.4 0.2 0.3 0.1 0.6
0.1 0.3 0.2 0.1 0.2 0.1 0.4 0.2
0.0 0.3 0.2 0.0 0.2 0.3 0.3 0.1
```

```expected hidden
AGCAGCTT
```
:::
