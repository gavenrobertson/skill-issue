---
title: k-mers and k-mer Counting
summary: What k-mers are and why so much of bioinformatics is built on them, counting them with a hash map versus sorting, most frequent k-mers, and the k-mer spectrum.
---

## Substrings of length k

A **k-mer** is a substring of length `k`. The sequence `ACGTAC` has these 3-mers:

```
ACGTAC
ACG
 CGT
  GTA
   TAC
```

A sequence of length `L` has `L − k + 1` k-mers (and none if `L < k`), and there are `4^k` possible
DNA k-mers. That second number grows fast, and it is the key to why k-mers are useful:

| k | possible k-mers | chance that a given k-mer occurs at a random position |
| --- | --- | --- |
| 4 | 256 | 1 in 256 |
| 11 | 4.2 million | 1 in 4.2 million |
| 21 | 4.4 × 10¹² | 1 in 4.4 trillion |
| 31 | 4.6 × 10¹⁸ | 1 in 4.6 quintillion |

For `k` around 21 to 31, a k-mer is almost always **unique** within a genome (apart from repeats), so it
works like a fingerprint. Comparing the k-mer *contents* of two sequences is much cheaper than aligning
them, and it is the idea behind a huge range of tools: genome assemblers build graphs of k-mers (module
6), read classifiers like Kraken look up k-mers in a database, Mash compares genomes by their k-mer sets
(lesson 3), and seed-and-extend aligners like BLAST start from shared k-mers (module 4).

Short k-mers are interesting for the opposite reason: a 9-mer that occurs surprisingly often in a
small region may be a **signal** that proteins bind to, which is what motif finding (lesson 5) looks for.

## Counting k-mers with a hash map

The direct way to count is a hash map from k-mer to count:

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <unordered_map>
#include <vector>

int main() {
    const std::string dna = "ACGTTGCATGTCGCATGATGCATGAGAGCT";
    const std::size_t k = 4;
    std::unordered_map<std::string, int> counts;
    for (std::size_t i = 0; i + k <= dna.size(); ++i) ++counts[dna.substr(i, k)];

    // Never print in unordered_map order: it is unspecified and differs between implementations.
    std::vector<std::pair<std::string, int>> sorted(counts.begin(), counts.end());
    std::sort(sorted.begin(), sorted.end(), [](const auto& a, const auto& b) {
        return a.second != b.second ? a.second > b.second : a.first < b.first;
    });
    for (std::size_t i = 0; i < 4; ++i) std::cout << sorted[i].first << ' ' << sorted[i].second << '\n';
    std::cout << counts.size() << " distinct 4-mers\n";
}
```

```output
CATG 3
GCAT 3
ATGA 2
TGCA 2
21 distinct 4-mers
```

This is fine for small inputs, but it wastes a lot: every `substr` allocates (for k > 15, beyond the
small-string buffer), every key is stored as a separate heap string, and hash maps jump around memory.
Counting the 3 × 10⁹ k-mers of a human genome this way would take hundreds of gigabytes.

> **Pitfall:** Iterating an `std::unordered_map` and printing as you go gives output in an order that
> depends on the hash function, the bucket count and the library version. It may even look sorted for
> small tests. Programs whose output must be reproducible always sort first.

## Counting by sorting

An alternative that is often faster and always more compact: put every k-mer into a vector, **sort**
it, and count runs of equal elements. Sorting is cache-friendly, and the vector has no per-element
overhead. With the 2-bit encoding of the next lesson, each k-mer (k ≤ 32) is a single `std::uint64_t`,
and sorting a vector of integers is extremely fast.

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

int main() {
    const std::string dna = "ACGTTGCATGTCGCATGATGCATGAGAGCT";
    const std::size_t k = 4;
    std::vector<std::string_view> kmers;                    // views into dna: no copies
    for (std::size_t i = 0; i + k <= dna.size(); ++i) kmers.push_back(std::string_view(dna).substr(i, k));
    std::sort(kmers.begin(), kmers.end());

    // walk runs of equal k-mers
    std::size_t best = 0;
    std::vector<std::string_view> most_frequent;
    for (std::size_t i = 0; i < kmers.size();) {
        std::size_t j = i;
        while (j < kmers.size() && kmers[j] == kmers[i]) ++j;
        if (j - i > best) {
            best = j - i;
            most_frequent.clear();
        }
        if (j - i == best) most_frequent.push_back(kmers[i]);
        i = j;
    }
    std::cout << "count " << best << ':';
    for (auto kmer : most_frequent) std::cout << ' ' << kmer;
    std::cout << '\n';
}
```

```output
count 3: CATG GCAT
```

The most frequent k-mers come out in lexicographic order for free, because the vector is sorted.

| | hash map | sort + count runs |
| --- | --- | --- |
| time | O(n) expected | O(n log n) |
| memory | high per entry (nodes, buckets) | one element per k-mer occurrence |
| output order | arbitrary: must sort afterwards | sorted already |
| streaming / incremental | easy (add one k-mer at a time) | needs all k-mers first |

Production k-mer counters (Jellyfish, KMC) combine both ideas: they split k-mers into many bins on disk
by their first bases, then count each bin in memory with compact hash tables or sorting.

## The k-mer spectrum

Count the k-mers of all the reads of a sequencing run, then ask: how many distinct k-mers occur
exactly once, twice, three times...? The resulting histogram is the **k-mer spectrum**, and it is
surprisingly informative:

- k-mers containing a **sequencing error** are almost always unique, so they pile up at count 1;
- k-mers from the genome occur about as often as the coverage, giving a **peak** near the coverage
  (reduced by the fraction of k-mers that contain an error);
- repeats show up as a tail at higher counts, and in diploid genomes heterozygous sites make a second
  peak at half the coverage.

The genome size can be estimated as (total number of k-mers counted, excluding the error peak) divided
by the position of the main peak. Tools like GenomeScope fit models to exactly this histogram.

:::quiz
How many 5-mers does a sequence of length 12 have, and how many of them can be distinct at most?

- [ ] 12 and 12
- [x] 8 and 8
- [ ] 8 and 1024
- [ ] 7 and 7

There are `12 − 5 + 1 = 8` positions, so at most 8 distinct 5-mers (fewer if some repeat). 1024 = 4⁵
is the number of *possible* 5-mers.
:::

:::quiz
Why does sorting a vector of k-mers produce correct counts, even though it reorders them?

- [ ] Sorting is stable.
- [x] Equal k-mers become adjacent, so each distinct k-mer forms one contiguous run whose length is its count.
- [ ] `std::sort` removes duplicates.
- [ ] It only works for k ≤ 32.

Counting doesn't care about positions. After sorting, all copies of a k-mer sit next to each other.
(`std::unique` would remove duplicates, but here we want their number.)
:::

## Exercises

:::exercise Count a pattern {easy}
Count how many times a pattern occurs in a DNA string, **including overlapping** occurrences (`GCG`
occurs twice in `GCGCG`).

**Input:** line 1: the text. Line 2: the pattern (non-empty).
**Output:** the number of occurrences.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string text, pattern;
    std::cin >> text >> pattern;
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string text, pattern;
    std::cin >> text >> pattern;
    long long count = 0;
    for (std::size_t i = 0; i + pattern.size() <= text.size(); ++i)
        if (text.compare(i, pattern.size(), pattern) == 0) ++count;
    std::cout << count << '\n';
}
```

```hint
Slide a window over every start position `i` with `i + pattern.size() <= text.size()` and compare.
`std::string::find(pattern, pos + 1)` in a loop works too.
```

```stdin
GCGCG
GCG
```

```expected
2
```

```stdin
AAAAAA
AA
```

```expected hidden
5
```

```stdin
ACG
ACGT
```

```expected hidden
0
```
:::

:::exercise Most frequent k-mers {medium}
Find the most frequent k-mers in a DNA string.

**Input:** line 1: the text (uppercase). Line 2: `k` (`k >= 1`).
**Output:** all k-mers with the maximum count, in lexicographic order, separated by spaces, followed by
a newline and `count C` with that maximum count. If the text is shorter than `k`, print `none`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string text;
    std::size_t k;
    std::cin >> text >> k;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

int main() {
    std::string text;
    std::size_t k = 1;
    std::cin >> text >> k;
    if (text.size() < k) {
        std::cout << "none\n";
        return 0;
    }
    std::vector<std::string_view> kmers;
    for (std::size_t i = 0; i + k <= text.size(); ++i) kmers.push_back(std::string_view(text).substr(i, k));
    std::sort(kmers.begin(), kmers.end());
    std::size_t best = 0;
    std::vector<std::string_view> winners;
    for (std::size_t i = 0; i < kmers.size();) {
        std::size_t j = i;
        while (j < kmers.size() && kmers[j] == kmers[i]) ++j;
        if (j - i > best) {
            best = j - i;
            winners.clear();
        }
        if (j - i == best) winners.push_back(kmers[i]);
        i = j;
    }
    for (std::size_t i = 0; i < winners.size(); ++i) std::cout << (i ? " " : "") << winners[i];
    std::cout << "\ncount " << best << '\n';
}
```

```hint
Either count with a map and then collect the keys with the maximum count, or sort all k-mers and
measure runs. With `std::map` the keys are already sorted.
```

```stdin
ACGTTGCATGTCGCATGATGCATGAGAGCT
4
```

```expected
CATG GCAT
count 3
```

```stdin
AAAAA
2
```

```expected hidden
AA
count 4
```

```stdin
ACGT
1
```

```expected hidden
A C G T
count 1
```

```stdin
ACG
4
```

```expected hidden
none
```
:::

:::exercise k-mer spectrum {medium}
Compute the k-mer spectrum of a set of reads: count every k-mer of every read (forward strand only,
uppercase the reads first, skip k-mers that contain any character other than `A C G T`), then report
how many **distinct** k-mers occur exactly `c` times.

**Input:** line 1: `k`. Then one read per line.
**Output:** one line `c n` for every count `c` that occurs, in increasing order of `c`: `n` distinct
k-mers occur exactly `c` times. If no k-mer was counted, print `empty`.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::size_t k;
    std::cin >> k;
    std::string read;
    while (std::cin >> read) {
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <map>
#include <string>
#include <unordered_map>

bool is_base(char c) { return c == 'A' || c == 'C' || c == 'G' || c == 'T'; }

int main() {
    std::size_t k = 1;
    std::cin >> k;
    std::unordered_map<std::string, long long> counts;
    std::string read;
    while (std::cin >> read) {
        for (char& c : read) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
        std::size_t valid_run = 0;   // number of consecutive valid bases ending at i
        for (std::size_t i = 0; i < read.size(); ++i) {
            valid_run = is_base(read[i]) ? valid_run + 1 : 0;
            if (valid_run >= k) ++counts[read.substr(i + 1 - k, k)];
        }
    }
    std::map<long long, long long> spectrum;   // count -> number of distinct k-mers
    for (const auto& [kmer, c] : counts) ++spectrum[c];
    if (spectrum.empty()) std::cout << "empty\n";
    for (const auto& [c, n] : spectrum) std::cout << c << ' ' << n << '\n';
}
```

```hint
To skip k-mers with an `N`, track how many valid bases end at the current position; a k-mer ends at
`i` exactly when that run is at least `k`.
```

```hint
The spectrum itself must be printed in order, so build it in a `std::map` (iterating an
`unordered_map` of k-mers is fine here, because you only aggregate, you don't print in its order).
```

```stdin
3
ACGTACGT
CGTACGTT
acgNNacg
```

```expected
1 1
2 2
4 1
5 1
```

```stdin
2
AAAA
```

```expected hidden
3 1
```

```stdin
5
ACGT
NNNNNN
```

```expected hidden
empty
```
:::
