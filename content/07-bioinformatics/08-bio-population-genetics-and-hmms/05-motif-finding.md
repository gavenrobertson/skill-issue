---
title: Motif Finding
summary: Transcription factor binding sites as noisy motifs, motif matrices, profiles, consensus and score, profile-most-probable k-mers, pseudocounts, greedy motif search, and the idea behind randomized search and Gibbs sampling.
---

## Hidden signals in promoters

Genes are switched on and off by **transcription factors**: proteins that bind to short stretches of DNA near a
gene (in its **promoter** or in more distant enhancers) and help or block the machinery that transcribes it. Each
factor recognizes a characteristic sequence, its **binding motif**, typically 6 to 20 bases long. But the sites it
binds are not identical copies: a factor tolerates some variation, so the sites of one factor look like a noisy
family of strings.

**Motif finding** asks: given the upstream regions of `t` genes believed to be regulated by the same factor, find
one `k`-mer in each region such that these `t` k-mers are as similar to each other as possible. We know neither the
motif nor where it is.

## Motifs, profiles and scores

Stack the chosen k-mers (one per sequence) into a `t × k` **motif matrix**. Column by column:

- **Count**: how often each base occurs in the column.
- **Profile**: the counts divided by `t`, i.e. the frequency of each base in each column.
- **Consensus**: the most frequent base of each column (on ties we take the alphabetically first).
- **Score**: the number of letters that disagree with the consensus, summed over columns:
  `Σ_j (t - max count in column j)`. Lower is better; 0 means all k-mers are identical.

```cpp run
#include <array>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> motifs{"TCGGGGGTTTTT", "CCGGTGACTTAC", "ACGGGGATTTTC", "TTGGGGACTTTT",
                                    "AAGGGGACTTCC", "TTGGGGACTTCC", "TCGGGGATTCAT", "TCGGGGATTCCT",
                                    "TAGGGGAACTAC", "TCGGGTATAACC"};
    const std::string bases = "ACGT";
    std::size_t t = motifs.size(), k = motifs[0].size();
    std::string consensus;
    std::size_t score = 0;
    for (std::size_t j = 0; j < k; ++j) {
        std::array<std::size_t, 4> count{};
        for (const auto& m : motifs) ++count[bases.find(m[j])];
        std::size_t best = 0;
        for (std::size_t b = 1; b < 4; ++b)
            if (count[b] > count[best]) best = b;      // strict: alphabetical order wins ties
        consensus += bases[best];
        score += t - count[best];
    }
    std::cout << "consensus " << consensus << ", score " << score << '\n';
}
```

```output
consensus TCGGGGATTTCC, score 30
```

(This is the classic NF-κB example from Compeau and Pevzner's *Bioinformatics Algorithms*.) Real motif tools
replace the score by the **information content** (relative entropy) of the profile and draw **sequence logos**,
where the height of each letter shows how conserved it is; the score is the simplest version of the same idea.

## The profile-most-probable k-mer

A profile defines a probability for any k-mer: the product, over positions, of the profile value of its letter.

> `Pr(x | Profile) = Π_j Profile[x_j][j]`

Given a profile and a sequence, the **profile-most-probable k-mer** is the k-mer of the sequence with the highest
probability: our best guess of where that sequence's binding site is.

Since every profile entry is a count divided by the same number of motifs, comparing probabilities is the same as
comparing **products of counts**, and those are integers: no floating-point ties to worry about.

## Pseudocounts

A profile built from few motifs has many zeros, and a single zero makes the whole product 0: a k-mer that differs
from all observed motifs in **one** position becomes impossible, even if it matches everywhere else. The standard
fix is **Laplace's rule of succession**: add a **pseudocount** of 1 to every count before normalizing. With `t`
motifs, each column then sums to `t + 4`, and every k-mer has a non-zero probability.

## Greedy motif search

A natural first algorithm (from Compeau and Pevzner) builds motifs one sequence at a time:

1. Try every k-mer of the **first** sequence as its motif.
2. For each sequence after it, build the profile (with pseudocounts) of the motifs chosen so far, and take the
   profile-most-probable k-mer of the next sequence as its motif.
3. Keep the motif set with the best (lowest) score over all choices in step 1.

It's fast (`O(n · t · n · k)` for sequences of length `n`) but it can be fooled: an unlucky early choice steers all
later ones.

## Randomized search and Gibbs sampling

Better methods start from **random** motifs and improve them:

- **Randomized motif search:** pick a random k-mer in each sequence, build the profile, replace every motif by the
  profile-most-probable k-mer of its sequence, and repeat while the score improves. Restart many times.
- **Gibbs sampling** (Lawrence et al., 1993) changes **one** motif at a time: choose a sequence at random, remove its
  motif, build a profile from the others, and **sample** a new motif position for that sequence **at random, with
  probability proportional** to each k-mer's profile probability. Sampling instead of maximizing lets the search
  escape local optima; over many iterations it drifts toward the strongest signal.

Gibbs sampling needs reproducible randomness in an exercise. The integer weights make it simple: if the k-mers of a
sequence have weights `w_0, ..., w_m` with total `W`, draw `r = next() % W` with splitmix64 and pick the first
position whose running sum of weights exceeds `r`. This module's last challenge implements exactly that.

MEME, one of the most widely used motif finders, applies expectation maximization to the same model; modern work
learns binding preferences directly from high-throughput binding experiments (ChIP-seq, SELEX) with similar
profile models and with neural networks.

:::quiz
A column of a motif matrix contains `A, A, C, A, G`. What does it contribute to the score?

- [ ] 3
- [x] 2
- [ ] 1
- [ ] 0

The most common base is `A` with count 3, so `5 - 3 = 2` letters disagree with the consensus.
:::

:::quiz
Why are pseudocounts necessary in a profile built from a few motifs?

- [ ] To make the score smaller.
- [ ] To make every column sum to 1.
- [x] Because a single zero entry gives probability 0 to every k-mer with that letter at that position, however good the rest of it is.
- [ ] Because the consensus would otherwise be undefined.

Products are destroyed by one zero. Adding 1 to every count keeps all probabilities positive while barely changing
well-supported columns.
:::

## Exercises

:::exercise Consensus and score {easy}
Compute the consensus string and the score of a motif matrix.

**Input:** `t`, then `t` k-mers of equal length (letters `ACGT`).
**Output:** `consensus: C` and `score: S` on two lines. On ties within a column, the consensus takes the
alphabetically first base (`A < C < G < T`).

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int t;
    std::cin >> t;
}
```

```cpp solution
#include <array>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int t;
    std::cin >> t;
    std::vector<std::string> motifs(static_cast<std::size_t>(t));
    for (auto& m : motifs) std::cin >> m;
    const std::string bases = "ACGT";
    std::string consensus;
    std::size_t score = 0;
    for (std::size_t j = 0; j < motifs[0].size(); ++j) {
        std::array<std::size_t, 4> count{};
        for (const auto& m : motifs) ++count[bases.find(m[j])];
        std::size_t best = 0;
        for (std::size_t b = 1; b < 4; ++b)
            if (count[b] > count[best]) best = b;
        consensus += bases[best];
        score += motifs.size() - count[best];
    }
    std::cout << "consensus: " << consensus << '\n' << "score: " << score << '\n';
}
```

```hint
Count each column with a `std::array<std::size_t, 4>` indexed by `bases.find(c)`. A strict `>` when looking for the
maximum keeps the alphabetically first base on ties.
```

```stdin
10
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
consensus: TCGGGGATTTCC
score: 30
```

```stdin
1
GATTACA
```

```expected
consensus: GATTACA
score: 0
```

```stdin
4
AC
CA
GT
TG
```

```expected hidden
consensus: AA
score: 6
```
:::

:::exercise Profile-most-probable k-mer {medium}
Given a **count** profile (pseudocounts already included, so all entries are positive integers), find the k-mer of a
sequence with the highest probability. Since all columns have the same total, compare the **products of counts**
as integers.

**Input:** the sequence, then `k`, then 4 lines (for `A`, `C`, `G`, `T` in that order) of `k` positive integers each.
Every product fits in an `unsigned long long`.
**Output:** the most probable k-mer and its product of counts, separated by a space. On ties, the **leftmost** k-mer
wins.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string seq;
    std::size_t k;
    std::cin >> seq >> k;
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string seq;
    std::size_t k;
    std::cin >> seq >> k;
    std::vector<std::vector<unsigned long long>> count(4, std::vector<unsigned long long>(k));
    for (auto& row : count)
        for (auto& x : row) std::cin >> x;
    const std::string bases = "ACGT";
    std::size_t bestPos = 0;
    unsigned long long best = 0;
    for (std::size_t i = 0; i + k <= seq.size(); ++i) {
        unsigned long long prod = 1;
        for (std::size_t j = 0; j < k; ++j) prod *= count[bases.find(seq[i + j])][j];
        if (prod > best) {
            best = prod;
            bestPos = i;
        }
    }
    std::cout << seq.substr(bestPos, k) << ' ' << best << '\n';
}
```

```hint
Multiply `count[base][j]` over the `k` positions of each window. Replacing the best only on a strictly larger product
keeps the leftmost window on ties.
```

```stdin
ACCTGTTTATTGCCTAAGTTCCGAACAAACCCAATATAGCCCGAGGGCCT
5
3 3 4 2 5
2 4 4 6 4
4 2 2 2 2
3 3 2 2 1
```

```expected
GAACA 1440
```

```stdin
AAAA
2
1 1
1 1
1 1
1 1
```

```expected
AA 1
```

```stdin
TTACCATGGGACCGCTGACTGATTTCTGGCGTCAGCGTGATGCTGGTGTGGATGACATTCCGGTGCGCTTTGTAAGCAGAGTTTA
12
2 1 1 3 2 1 2 1 2 3 1 1
1 3 1 1 3 2 1 2 2 1 2 4
3 1 3 2 1 3 4 4 1 3 4 2
2 3 3 2 2 2 1 1 3 1 1 1
```

```expected hidden
ATTTCTGGCGTC 82944
```
:::

:::exercise Greedy motif search {hard}
Implement greedy motif search with pseudocounts, with these exact rules:

1. The initial best motifs are the first k-mers of all `t` sequences.
2. For each start position `p = 0, 1, ...` of the first sequence: the first motif is its k-mer at `p`. For each next
   sequence `i = 1 .. t-1`, build a count profile from motifs `0 .. i-1` **plus 1** (pseudocount) in every cell, and
   choose the profile-most-probable k-mer of sequence `i` (largest product of counts, leftmost on ties).
3. If this motif set has a **strictly** lower score than the best so far, it becomes the best.

The score is the one from the lesson (`Σ_j (t - max count)`, computed on the motifs without pseudocounts).

**Input:** `k` and `t`, then `t` sequences (letters `ACGT`, each at least `k` long). Products of counts fit in an
`unsigned long long`.
**Output:** the best motifs, one per line in sequence order, then `score: S`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t k, t;
    std::cin >> k >> t;
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <iostream>
#include <string>
#include <vector>

const std::string BASES = "ACGT";

std::size_t score(const std::vector<std::string>& motifs) {
    std::size_t s = 0;
    for (std::size_t j = 0; j < motifs[0].size(); ++j) {
        std::array<std::size_t, 4> c{};
        for (const auto& m : motifs) ++c[BASES.find(m[j])];
        std::size_t mx = 0;
        for (auto v : c) mx = std::max(mx, v);
        s += motifs.size() - mx;
    }
    return s;
}

std::string most_probable(const std::string& seq, const std::vector<std::string>& motifs, std::size_t k) {
    std::vector<std::array<unsigned long long, 4>> cnt(k, {1, 1, 1, 1});    // pseudocounts
    for (const auto& m : motifs)
        for (std::size_t j = 0; j < k; ++j) ++cnt[j][BASES.find(m[j])];
    std::size_t bestPos = 0;
    unsigned long long best = 0;
    for (std::size_t i = 0; i + k <= seq.size(); ++i) {
        unsigned long long prod = 1;
        for (std::size_t j = 0; j < k; ++j) prod *= cnt[j][BASES.find(seq[i + j])];
        if (prod > best) {
            best = prod;
            bestPos = i;
        }
    }
    return seq.substr(bestPos, k);
}

int main() {
    std::size_t k, t;
    std::cin >> k >> t;
    std::vector<std::string> dna(t);
    for (auto& s : dna) std::cin >> s;
    std::vector<std::string> best;
    for (const auto& s : dna) best.push_back(s.substr(0, k));
    std::size_t bestScore = score(best);
    for (std::size_t p = 0; p + k <= dna[0].size(); ++p) {
        std::vector<std::string> motifs{dna[0].substr(p, k)};
        for (std::size_t i = 1; i < t; ++i) motifs.push_back(most_probable(dna[i], motifs, k));
        std::size_t sc = score(motifs);
        if (sc < bestScore) {
            bestScore = sc;
            best = motifs;
        }
    }
    for (const auto& m : best) std::cout << m << '\n';
    std::cout << "score: " << bestScore << '\n';
}
```

```hint
Split the work into two functions: `score(motifs)` and `most_probable(sequence, motifs so far, k)`. The main loop is
then a few lines.
```

```hint
With pseudocounts every column of the count profile starts at `{1, 1, 1, 1}` and gets one more count per motif.
All columns have the same total, so the product of counts ranks k-mers exactly like their probabilities.
```

```hint
Remember the initial "best" (the first k-mers) and compare **strictly**: an equally good motif set found later does
not replace an earlier one.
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
score: 2
```

```stdin
4 3
AAAAAAAA
CCCCCCCC
AAAACCCC
```

```expected
AAAA
CCCC
AAAA
score: 4
```

```stdin
5 4
TTTACGATTTAGGCA
CCACGATTGGGTTTT
GGGGGGACGATTGGG
ACGTTTTTTTACGAT
```

```expected hidden
ACGAT
ACGAT
ACGAT
ACGAT
score: 0
```

```stdin
6 6
GTTAGGTATCCATAGCCA
CCGTATGTAACGTCCGTA
AAACCGTAAGTTTGCATT
TTCGTAAGGTACCCGATG
GAGCATGGTCCGTAAACA
CCGTAAGGGGAATCATCA
```

```expected hidden
CCATAG
CCGTAT
CCGTAA
TCGTAA
CCGTAA
CCGTAA
score: 4
```
:::
