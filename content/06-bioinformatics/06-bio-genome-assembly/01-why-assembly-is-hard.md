---
title: Why Assembly Is Hard
summary: Rebuilding a genome from shotgun reads without a reference, coverage and the Lander-Waterman model, why repeats and errors make it ambiguous, and the idealized k-mer composition problem.
---

## Assembly without a map

The previous module assumed a **reference genome**: reads were mapped onto a sequence we already knew. But
somebody had to build that reference, and every new species (or a cancer genome full of rearrangements, or
a bacterium from a hospital outbreak) needs its genome put together from scratch. That is **genome
assembly**: reconstruct a long string from many short, overlapping, error-containing substrings, without
knowing where they came from.

How the data is made (**shotgun sequencing**):

1. Extract DNA from millions of cells, so there are millions of copies of the genome.
2. Break it at random positions into fragments.
3. Read each fragment from one end (or from both ends: **paired-end** reads, lesson 4).

| Technology | Read length | Error rate | Error type |
| --- | --- | --- | --- |
| Illumina (short reads) | 100 to 300 bases | about 0.1% | mostly substitutions |
| PacBio HiFi (long reads) | 15 000 to 25 000 bases | about 0.1% | mostly small indels |
| Oxford Nanopore (long reads) | 10 000 to over 100 000 bases | 1% or less, improving | indels in homopolymers |

The analogy everyone uses: take a hundred copies of a newspaper, run them through a shredder, and
reconstruct the front page. Now make the paper 3 billion letters long, written in a four-letter alphabet,
with whole paragraphs repeated hundreds of times.

## Coverage

Suppose the genome has length `G` and we sequence `N` reads of length `L`. The **coverage** (or depth) is

> `c = N · L / G`,

the average number of reads covering a base. "30× coverage" of a human genome means about 90 billion
sequenced bases.

Reads start at random positions, so coverage is uneven. **Lander and Waterman** (1988) modeled read starts as
a Poisson process: the number of reads covering a given base is approximately Poisson with mean `c`, so the
probability that a base is covered by **no** read is `e^(-c)`.

```cpp run
#include <cmath>
#include <cstdio>
#include <initializer_list>

int main() {
    const double G = 5'000'000;   // a bacterial genome, 5 Mb
    std::printf("%5s %16s %18s\n", "c", "P(uncovered)", "uncovered bases");
    for (double c : {1.0, 2.0, 5.0, 10.0, 20.0, 30.0}) {
        double p = std::exp(-c);
        std::printf("%5.0f %16.3e %18.1f\n", c, p, G * p);
    }
}
```

```output
    c     P(uncovered)    uncovered bases
    1        3.679e-01          1839397.2
    2        1.353e-01           676676.4
    5        6.738e-03            33689.7
   10        4.540e-05              227.0
   20        2.061e-09                0.0
   30        9.358e-14                0.0
```

At 1× more than a third of the genome is missing; at 10× about 227 bases of 5 million are; at 30× essentially
none. Real coverage is less uniform than Poisson (GC-rich and GC-poor regions are under-sequenced), which is
why assemblers want 30× to 60× of short reads.

## The real enemies: repeats and errors

High coverage solves the "missing data" problem. Two problems remain, and they are what make assembly
hard.

**Repeats.** If a stretch of sequence `R` occurs twice in the genome and is longer than a read, no read spans
either copy completely. Reads entering `R` from the left can't tell you which copy they're in, so an
assembler cannot know which flanking sequence goes with which copy. With genome `X R Y R Z`, the assemblies
`X R Y R Z` and `X R Z`-style rearrangements explain the reads equally well. Repeats longer than the reads are
the main reason short-read assemblies are broken into many pieces, and the main reason long reads changed
the field: the first truly complete human genome (T2T-CHM13, 2022) needed ultra-long reads to span the
centromeres.

**Errors.** One wrong base in a read produces a sequence that isn't in the genome, which looks like a new
branch in every assembly graph. Lesson 5 shows how to remove most of them by counting.

There are more complications we'll mostly ignore: reads come from **both strands** (a read may be the reverse
complement of the genome sequence), and diploid organisms have **two** slightly different copies of each
chromosome.

## The idealized problem: k-mer composition

To study the algorithms, computer scientists strip the problem down. Pretend every read has the same length
`k`, every position of the genome is read exactly once, and there are no errors. The data is then the
**k-mer composition** of the genome: the multiset of all its `k`-length substrings, in some unknown order.
It's conventional to list it lexicographically, which hides the original order:

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

std::vector<std::string> composition(const std::string& text, std::size_t k) {
    std::vector<std::string> kmers;
    for (std::size_t i = 0; i + k <= text.size(); ++i) kmers.push_back(text.substr(i, k));
    std::sort(kmers.begin(), kmers.end());
    return kmers;
}

int main() {
    for (const auto& s : composition("TAATGCCATGGGATGTT", 3)) std::cout << s << ' ';
    std::cout << '\n';
}
```

```output
AAT ATG ATG ATG CAT CCA GAT GCC GGA GGG GTT TAA TGC TGG TGT
```

A text of length `n` has `n - k + 1` k-mers. The **string reconstruction problem** is the reverse: given the
composition, find a string that has it. In the other direction, a sequence of k-mers in which each one
overlaps the next in `k - 1` letters is a **genome path**, and it spells a string: the first k-mer followed
by the last letter of each following one.

```cpp run
#include <iostream>
#include <string>
#include <vector>

std::string spell(const std::vector<std::string>& path) {
    std::string s = path.front();
    for (std::size_t i = 1; i < path.size(); ++i) s += path[i].back();
    return s;
}

int main() {
    std::cout << spell({"ACCGA", "CCGAA", "CGAAG", "GAAGC", "AAGCT"}) << '\n';
}
```

```output
ACCGAAGCT
```

Even the idealized problem can have several answers, because of repeats. `TAATGCCATGGGATGTT` and
`TAATGGGATGCCATGTT` have **the same** 3-mer composition: the repeat `ATG` lets you swap the segments between
its copies. Their 4-mer compositions are identical too; only from `k = 5` on do the compositions differ. That is the repeat problem in
miniature, and the reason that read length matters so much.

:::quiz
You sequence a 4 Mb bacterial genome with 400 000 reads of 100 bases. What is the coverage?

- [ ] 1×
- [x] 10×
- [ ] 40×
- [ ] 100×

`c = N·L/G = 400 000 × 100 / 4 000 000 = 10`.
:::

:::quiz
Why can't high coverage alone solve the assembly of a genome with a 5 000-base repeat sequenced with 150-base
reads?

- [ ] Because coverage is always uneven.
- [x] Because no read spans the repeat, so the reads can't tell which flanking sequences belong together.
- [ ] Because the reads in the repeat are always erroneous.
- [ ] Because a repeat makes coverage drop to zero.

More reads of the same length only give more copies of the same ambiguous information. Resolving the repeat
needs reads (or read pairs) longer than the repeat.
:::

## Exercises

:::exercise k-mer composition {easy}
Print the k-mer composition of a text in lexicographic order, keeping duplicates.

**Input:** `k` and then the text (letters `ACGT`, length at least `k`).
**Output:** the `n - k + 1` k-mers, sorted, one per line.

```cpp starter
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t k;
    std::string text;
    std::cin >> k >> text;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t k;
    std::string text;
    std::cin >> k >> text;
    std::vector<std::string> kmers;
    for (std::size_t i = 0; i + k <= text.size(); ++i) kmers.push_back(text.substr(i, k));
    std::sort(kmers.begin(), kmers.end());
    for (const auto& s : kmers) std::cout << s << '\n';
}
```

```hint
`text.substr(i, k)` for every `i` with `i + k <= text.size()`, then `std::sort`.
```

```stdin
3 TATGGGGTGC
```

```expected
ATG
GGG
GGG
GGT
GTG
TAT
TGC
TGG
```

```stdin
2 AAAA
```

```expected
AA
AA
AA
```

```stdin
5 ACGTA
```

```expected hidden
ACGTA
```
:::

:::exercise Spell a genome path {easy}
Given a genome path (k-mers in order, each overlapping the next in `k - 1` letters), print the string it
spells.

**Input:** the number of k-mers `n` (`n >= 1`), then the `n` k-mers in path order.
**Output:** the spelled string.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    int n;
    std::cin >> n;
    std::string s, kmer;
    for (int i = 0; i < n; ++i) {
        std::cin >> kmer;
        if (i == 0) s = kmer;
        else s += kmer.back();
    }
    std::cout << s << '\n';
}
```

```hint
The first k-mer contributes all its letters; every later one contributes only its last letter.
```

```stdin
5
ACCGA
CCGAA
CGAAG
GAAGC
AAGCT
```

```expected
ACCGAAGCT
```

```stdin
1
GATTACA
```

```expected
GATTACA
```

```stdin
4
AA
AA
AT
TT
```

```expected hidden
AAATT
```
:::

:::exercise When do repeats stop hurting? {medium}
Two different genomes of the same length can have identical k-mer compositions for small `k`. Find the
smallest `k` at which their compositions (as multisets) **differ**.

**Input:** two strings `A` and `B` of the same length (letters `ACGT`, length 1 to 200).
**Output:** `k = K` for the smallest such `K`, or `same string` if `A == B` (their compositions never differ).
(When `A != B`, `K` always exists: at `k = |A|` the compositions are `{A}` and `{B}`.)

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string a, b;
    std::cin >> a >> b;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

std::vector<std::string> composition(const std::string& text, std::size_t k) {
    std::vector<std::string> kmers;
    for (std::size_t i = 0; i + k <= text.size(); ++i) kmers.push_back(text.substr(i, k));
    std::sort(kmers.begin(), kmers.end());
    return kmers;
}

int main() {
    std::string a, b;
    std::cin >> a >> b;
    if (a == b) {
        std::cout << "same string\n";
        return 0;
    }
    for (std::size_t k = 1; k <= a.size(); ++k) {
        if (composition(a, k) != composition(b, k)) {
            std::cout << "k = " << k << '\n';
            return 0;
        }
    }
}
```

```hint
Compare the **sorted** k-mer lists: two multisets are equal exactly when their sorted lists are equal, and
`std::vector`'s `==` compares element by element.
```

```stdin
TAATGCCATGGGATGTT
TAATGGGATGCCATGTT
```

```expected
k = 5
```

```stdin
ACGT
ACGA
```

```expected
k = 1
```

```stdin
GATTACA
GATTACA
```

```expected hidden
same string
```

```stdin
GGACTTGGACAAGGACTT
GGACAAGGACTTGGACTT
```

```expected hidden
k = 6
```

```stdin
CAGTCAGACAGTCAGT
CAGTCAGTCAGACAGT
```

```expected hidden
k = 6
```
:::

:::exercise Coverage profile {medium}
In a simulation we know where every read came from. Compute the per-base coverage of a genome with a
**difference array**: add `+1` at each read's start and `-1` just after its end, then take prefix sums.

**Input:** the genome length `G` and the number of reads `N`, then `N` lines `start length` (0-based start;
reads lie fully inside `[0, G)`).
**Output:** four lines:
1. `mean: X` the average coverage `(sum of lengths) / G` with exactly 2 decimals,
2. `min: M` and `max: X` separated by a space (on one line: `min: 0 max: 3`),
3. `uncovered: U`, the number of bases with coverage 0,
4. `gaps: K`, the number of maximal runs of uncovered bases.

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    long long G, N;
    std::cin >> G >> N;
}
```

```cpp solution
#include <algorithm>
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    long long G, N;
    std::cin >> G >> N;
    std::vector<long long> diff(static_cast<std::size_t>(G + 1), 0);
    long long total = 0;
    for (long long i = 0; i < N; ++i) {
        long long s, len;
        std::cin >> s >> len;
        ++diff[static_cast<std::size_t>(s)];
        --diff[static_cast<std::size_t>(s + len)];
        total += len;
    }
    long long depth = 0, mn = -1, mx = 0, uncovered = 0, gaps = 0;
    bool prevUncovered = false;
    for (long long p = 0; p < G; ++p) {
        depth += diff[static_cast<std::size_t>(p)];
        mn = mn < 0 ? depth : std::min(mn, depth);
        mx = std::max(mx, depth);
        bool u = depth == 0;
        if (u) ++uncovered;
        if (u && !prevUncovered) ++gaps;
        prevUncovered = u;
    }
    std::cout << std::fixed << std::setprecision(2) << "mean: " << static_cast<double>(total) / static_cast<double>(G) << '\n';
    std::cout << "min: " << mn << " max: " << mx << '\n';
    std::cout << "uncovered: " << uncovered << '\n' << "gaps: " << gaps << '\n';
}
```

```hint
Make the difference array one element longer than the genome, so that `diff[start + length]` is always a
valid index, even for a read that ends at the last base.
```

```hint
A gap starts at every uncovered base whose left neighbour is covered (or that is base 0).
```

```stdin
20 4
0 6
4 6
12 5
12 3
```

```expected
mean: 1.00
min: 0 max: 2
uncovered: 5
gaps: 2
```

```stdin
7 0
```

```expected
mean: 0.00
min: 0 max: 0
uncovered: 7
gaps: 1
```

```stdin
9 3
0 9
0 9
3 3
```

```expected hidden
mean: 2.33
min: 2 max: 3
uncovered: 0
gaps: 0
```

```stdin
30 5
2 4
2 4
10 7
15 10
29 1
```

```expected hidden
mean: 0.87
min: 0 max: 2
uncovered: 10
gaps: 3
```

:::
