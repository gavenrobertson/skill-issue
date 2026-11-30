---
title: Errors, k-mer Spectra and Assembly Quality
summary: How sequencing errors show up as rare k-mers, reading a k-mer spectrum, correcting reads by k-mer frequency, cleaning tips and bubbles, choosing k, and measuring an assembly with N50, L50 and NG50.
---

## What one error does

A single substitution in a read changes every k-mer that covers that position: up to `k` k-mers become
sequences that (almost certainly) don't occur in the genome. In a de Bruijn graph each wrong k-mer is an
extra edge, so one error grows a little side branch off the true path:

- an error near the **end** of a read makes a short dead-end branch, a **tip**;
- an error in the **middle** makes a detour that leaves the true path and rejoins it `k` edges later, a
  **bubble**.

With 100 million reads and an error rate of 0.1%, that's millions of spurious k-mers, typically **more**
wrong k-mers than right ones. The saving grace is counting.

## The k-mer spectrum

Count how many times each distinct k-mer occurs across all reads, then make a histogram: for each
multiplicity `m`, how many distinct k-mers occur exactly `m` times. That's the **k-mer spectrum**.

- A k-mer of the genome is seen about `c · (L - k + 1) / L` times (coverage `c`, read length `L`), so true
  k-mers form a hump around that value.
- An erroneous k-mer needs the **same** error at the same place in several reads, which is unlikely, so
  error k-mers pile up at multiplicity 1 and 2.

```cpp run
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> reads{"ACGTTGCATG", "CGTTGCATGA", "GTTGCATGAC", "ACGTTCCATG", "TTGCATGACT",
                                   "CGTTGCATGA", "GTTGCATGAC", "ACGTTGCATG"};
    std::size_t k = 4;
    std::map<std::string, int> count;
    for (const auto& r : reads)
        for (std::size_t i = 0; i + k <= r.size(); ++i) ++count[r.substr(i, k)];

    std::map<int, int> spectrum;   // multiplicity -> number of distinct k-mers
    for (const auto& [kmer, c] : count) ++spectrum[c];
    for (auto [m, n] : spectrum) std::cout << m << ": " << std::string(static_cast<std::size_t>(n), '#') << " (" << n << ")\n";
}
```

```output
1: ##### (5)
3: ## (2)
5: ## (2)
6: # (1)
7: ### (3)
8: # (1)
```

The read `ACGTTCCATG` carries one error (`C` instead of `G`); its four k-mers `GTTC`, `TTCC`, `TCCA` and
`CCAT` are seen only once. The fifth singleton, `GACT`, is genuine: it sits at the very end of the
sequenced region, where coverage is thin. Low counts at the ends of a genome (or in poorly covered regions)
are the main source of false alarms for every error filter. The valley between the error peak and the true peak is the natural
**threshold** `t`: k-mers seen at least `t` times are **solid**, the rest are **weak**.

The spectrum tells you more. The total number of k-mer occurrences divided by the multiplicity of the true
peak estimates the **genome size**, and a second, half-height peak reveals **heterozygosity** in a diploid
genome (k-mers covering a variant are present in only one of the two copies). Tools like GenomeScope fit
exactly this model.

## Correcting reads by k-mer frequency

If a read contains weak k-mers, it probably has an error. Try to fix it with the smallest possible change:
substitute one base so that **every** k-mer of the read becomes solid. If exactly that works, the read was
almost certainly wrong at that base. Correctors like Quake, Musket and BFC refine this idea with base
qualities and smarter search; the exercise at the end of this lesson implements the core.

Correcting before assembly is cheap and removes most tips and bubbles at the source.

## Cleaning the graph

The errors that survive correction are removed from the graph itself:

- **Tip clipping:** remove dead-end branches shorter than about `2k` edges. A real chromosome end also looks
  like a dead end, but it is long.
- **Bubble popping:** when two short paths leave the same node and rejoin at the same node, keep the one
  with higher coverage. (In a diploid genome, a bubble may be a real heterozygous variant: phasing-aware
  assemblers keep both.)
- **Low-coverage edge removal:** drop edges whose k-mer count is far below the neighbourhood's.

Velvet, SPAdes and other de Bruijn assemblers apply these in rounds, then compute contigs from what is
left. One of this module's challenges implements tip clipping.

## Choosing k

`k` is the main knob of a de Bruijn assembler:

| Smaller k | Larger k |
| --- | --- |
| Each k-mer is seen more often: fewer coverage gaps | Repeats shorter than `k` no longer glue paths together |
| An error ruins fewer k-mers | An error ruins more k-mers; true k-mers are seen less often |
| More repeats are collapsed into shared nodes | Contigs break where coverage is thin |

The k-mers must be shorter than the reads, and for random sequence a k-mer should be long enough to be
unique in the genome (4^k much larger than the genome length: `k >= 16` for 3 Gb). Typical short-read
values are 21 to 127, and SPAdes combines several values of `k` in one assembly.

## Measuring an assembly: N50 and friends

An assembly is a set of contigs. How good is it? Total length should be close to the genome size, but
**contiguity** matters most: a few long contigs are far more useful than many short ones. The standard
measure:

> **N50** is the length `x` such that contigs of length **at least `x`** together contain at least half of
> the assembly's total length. Sort contigs from longest to shortest and add them up; N50 is the length of
> the contig that makes the running sum reach 50%. **L50** is the number of contigs needed to get there.

For contig lengths `80, 70, 50, 40, 30, 20, 10` (total 300): 80 + 70 = 150 reaches half, so N50 = 70 and
L50 = 2. Note that N50 is a contig length, not a count, and it is **not** the median contig length (the
median here is 40).

**NG50** uses half of the (estimated) **genome size** instead of half of the assembly length, so that an
assembly can't improve its score by simply leaving out short contigs. If the contigs sum to less than half
the genome, NG50 is undefined.

> **Warning:** N50 rewards contiguity, not correctness. Gluing contigs together at a repeat (a
> **misassembly**) increases N50. Tools such as QUAST count misassemblies against a reference, and BUSCO
> checks that expected conserved genes are present and complete.

:::quiz
Contig lengths are `100, 50, 30, 10, 10`. What are N50 and L50?

- [ ] N50 = 30, L50 = 3
- [x] N50 = 100, L50 = 1
- [ ] N50 = 50, L50 = 2
- [ ] N50 = 40, L50 = 2

The total is 200, half is 100. The longest contig alone reaches 100, so N50 = 100 and L50 = 1.
:::

:::quiz
In a k-mer spectrum of a 30× sequencing run, which k-mers are most likely errors?

- [x] Those seen once or twice.
- [ ] Those seen about 30 times.
- [ ] Those seen about 60 times.
- [ ] The most frequent ones.

An erroneous k-mer requires the same error at the same position in several reads, which is rare, so error
k-mers have very low multiplicity. True k-mers cluster near the coverage; k-mers at multiples of it come
from repeats.
:::

## Exercises

:::exercise N50 and L50 {easy}
Compute N50 and L50 of an assembly.

**Input:** `n` (`n >= 1`), then `n` positive contig lengths.
**Output:** three lines: `total: T`, `N50: X`, `L50: Y`. "Reaches half" means `2 * running_sum >= total`.

```cpp starter
#include <algorithm>
#include <functional>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> len(static_cast<std::size_t>(n));
    for (auto& x : len) std::cin >> x;
}
```

```cpp solution
#include <algorithm>
#include <functional>
#include <iostream>
#include <numeric>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> len(static_cast<std::size_t>(n));
    for (auto& x : len) std::cin >> x;
    std::sort(len.begin(), len.end(), std::greater<>());
    long long total = std::accumulate(len.begin(), len.end(), 0LL);
    long long run = 0;
    std::size_t i = 0;
    while (2 * (run + len[i]) < total) run += len[i++];
    std::cout << "total: " << total << '\n' << "N50: " << len[i] << '\n' << "L50: " << i + 1 << '\n';
}
```

```hint
Sort in **decreasing** order with `std::greater<>()`. Compare `2 * sum >= total` with integers instead of
`sum >= total / 2.0`.
```

```stdin
7
30 80 10 50 20 70 40
```

```expected
total: 300
N50: 70
L50: 2
```

```stdin
1
5000
```

```expected
total: 5000
N50: 5000
L50: 1
```

```stdin
4
10 10 10 10
```

```expected hidden
total: 40
N50: 10
L50: 2
```

```stdin
6
1 2 3 4 5 100
```

```expected hidden
total: 115
N50: 100
L50: 1
```
:::

:::exercise k-mer spectrum {medium}
Compute the k-mer spectrum of a set of reads. k-mers are taken within each read only (never across two
reads), and every occurrence counts.

**Input:** `k` and `n`, then `n` reads (letters `ACGT`; a read shorter than `k` contributes nothing).
**Output:** first `distinct: D`, the number of distinct k-mers. Then one line `m n` for each multiplicity `m`
that occurs, in increasing order of `m`, where `n` is the number of distinct k-mers seen exactly `m` times.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::size_t k;
    int n;
    std::cin >> k >> n;
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

int main() {
    std::size_t k;
    int n;
    std::cin >> k >> n;
    std::map<std::string, int> count;
    for (int i = 0; i < n; ++i) {
        std::string r;
        std::cin >> r;
        for (std::size_t j = 0; j + k <= r.size(); ++j) ++count[r.substr(j, k)];
    }
    std::map<int, int> spectrum;
    for (const auto& [kmer, c] : count) ++spectrum[c];
    std::cout << "distinct: " << count.size() << '\n';
    for (auto [m, c] : spectrum) std::cout << m << ' ' << c << '\n';
}
```

```hint
Two maps: k-mer → count, then count → number of k-mers. Both iterate in sorted order, so the output order is
automatic.
```

```stdin
4 8
ACGTTGCATG
CGTTGCATGA
GTTGCATGAC
ACGTTCCATG
TTGCATGACT
CGTTGCATGA
GTTGCATGAC
ACGTTGCATG
```

```expected
distinct: 14
1 5
3 2
5 2
6 1
7 3
8 1
```

```stdin
3 2
AAAAA
AA
```

```expected
distinct: 1
3 1
```

```stdin
5 1
ACG
```

```expected hidden
distinct: 0
```
:::

:::exercise Correct reads by k-mer frequency {hard}
Implement a simple k-mer-based read corrector with these exact rules:

1. Count every k-mer occurrence in every read (within reads only). A k-mer is **solid** if its count is at
   least `t`. The counts are computed **once**, from the original reads, and never updated.
2. A read is **ok** if all its k-mers are solid (a read shorter than `k` is ok).
3. Otherwise try single substitutions in this order: position `p = 0, 1, 2, ...`, and at each position the
   bases `A, C, G, T` except the read's own base. The first substitution that makes **all** k-mers of the
   read solid is the correction.
4. If no single substitution works, the read is **uncorrectable**.

**Input:** `k`, `t` and `n`, then `n` reads.
**Output:** one line per read, numbered from 1:
- `read<i> ok`,
- `read<i> fixed <p> <old>-><new> <corrected read>` (e.g. `read4 fixed 6 C->A CAGTCTACACTG`),
- or `read<i> uncorrectable`.

In the first example, the reads come from a 40-base genome, and reads 4, 9, 13 and 16 contain errors (read 16
has two). Look at reads 1 and 15: they cover the two **ends** of the genome, where only one read sees each
k-mer. Read 1 is flagged uncorrectable even though it is right, and read 15 is "corrected" **wrongly**. Real
correctors weigh base qualities and local coverage to avoid exactly these mistakes.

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
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::size_t k;
    int t, n;
    std::cin >> k >> t >> n;
    std::vector<std::string> reads(static_cast<std::size_t>(n));
    std::map<std::string, int> count;
    for (auto& r : reads) {
        std::cin >> r;
        for (std::size_t j = 0; j + k <= r.size(); ++j) ++count[r.substr(j, k)];
    }
    auto all_solid = [&](const std::string& r) {
        for (std::size_t j = 0; j + k <= r.size(); ++j) {
            auto it = count.find(r.substr(j, k));
            if (it == count.end() || it->second < t) return false;
        }
        return true;
    };
    for (std::size_t i = 0; i < reads.size(); ++i) {
        const std::string& r = reads[i];
        std::cout << "read" << i + 1 << ' ';
        if (all_solid(r)) {
            std::cout << "ok\n";
            continue;
        }
        bool fixed = false;
        for (std::size_t p = 0; p < r.size() && !fixed; ++p) {
            for (char b : {'A', 'C', 'G', 'T'}) {
                if (b == r[p]) continue;
                std::string cand = r;
                cand[p] = b;
                if (all_solid(cand)) {
                    std::cout << "fixed " << p << ' ' << r[p] << "->" << b << ' ' << cand << '\n';
                    fixed = true;
                    break;
                }
            }
        }
        if (!fixed) std::cout << "uncorrectable\n";
    }
}
```

```hint
Look k-mers up with `count.find(...)`, not `count[...]`: `operator[]` would insert the candidate's new
k-mers with count 0 and silently change the table.
```

```hint
Only substitutions inside a weak k-mer can help, so you could restrict the search. Trying every position is
simpler, gives the same answer, and is fast enough here.
```

```stdin
5 2 22
GGATCACAGTCT
ATCACAGTCTAC
CACAGTCTACAC
CAGTCTCCACTG
GTCTACACTGCT
CTACACTGCTCA
ACACTGCTCACT
ACTGCTCACTCC
CGCTCACTCCAA
CTCACTCCAACC
CACTCCAACCCC
CTCCAACCCCGG
CCAACCCCGGCG
AACCCCGGCCCC
CCCCGGCCCCTG
GATAACAGACTA
ACAGTCTACACT
TCTACACTGCTC
CACTGCTCACTC
GCTCACTCCAAC
ACTCCAACCCCG
CAACCCCGGCCC
```

```expected
read1 uncorrectable
read2 ok
read3 ok
read4 fixed 6 C->A CAGTCTACACTG
read5 ok
read6 ok
read7 ok
read8 ok
read9 fixed 0 C->T TGCTCACTCCAA
read10 ok
read11 ok
read12 ok
read13 fixed 11 G->C CCAACCCCGGCC
read14 ok
read15 fixed 10 T->G CCCCGGCCCCGG
read16 uncorrectable
read17 ok
read18 ok
read19 ok
read20 ok
read21 ok
read22 ok
```

```stdin
3 2 3
ACGTAC
ACGTAC
ACGTTC
```

```expected
read1 ok
read2 ok
read3 fixed 4 T->A ACGTAC
```

```stdin
4 1 2
ACG
ACGTA
```

```expected hidden
read1 ok
read2 ok
```

```stdin
4 3 4
TTTTTTTT
TTTTTTTT
TTTTATTT
GGGGGGGG
```

```expected hidden
read1 ok
read2 ok
read3 fixed 4 A->T TTTTTTTT
read4 ok
```
:::
