---
title: Bloom Filters for k-mer Membership
summary: Answering "have I seen this k-mer?" for billions of k-mers in a few bits each, the false-positive rate and how to size a filter, double hashing, and using a Bloom filter to skip singleton k-mers when counting.
---

## The membership problem

Many k-mer tasks boil down to one question asked billions of times: **is this k-mer in the set?** Is a
read's k-mer in the reference (or in a contaminant database)? Have I seen this k-mer before, or is it
one of the many error k-mers that occur only once?

An exact set of `n` 64-bit k-mers costs at least 8 bytes each, and a hash set several times that. For
the 3 × 10⁹ k-mers of a human genome that's tens of gigabytes. If we can tolerate a small rate of
**false positives** ("yes" for a k-mer that isn't there), a **Bloom filter** answers the question with
about **10 bits per k-mer** for a 1% error rate, whatever the size of the k-mers.

## How it works

A Bloom filter is an array of `m` bits, all initially 0, and `h` hash functions that map an element to
bit positions:

- **insert(x)**: set the `h` bits `g₀(x), g₁(x), ..., g_{h−1}(x)` to 1;
- **query(x)**: answer "maybe present" if **all** `h` bits are 1, otherwise "definitely absent".

```
m = 16 bits, h = 2
insert ACG -> bits 3, 11      0001000000010000
insert TTA -> bits 7, 11      0001000100010000
query  GGC -> bits 3, 7       both set: "maybe" (a false positive!)
query  CAT -> bits 2, 11      bit 2 is 0: "definitely absent"
```

There are **no false negatives**: an inserted element always finds its bits set. False positives happen
when other elements happen to have set all of a query's bits. A Bloom filter can't list its elements and
can't delete one (clearing a bit might remove other elements too; a **counting Bloom filter** keeps
small counters instead of bits to allow deletion).

## The false-positive rate and sizing

After inserting `n` elements, a given bit is still 0 with probability about `e^(−hn/m)`. A query for an
absent element is a false positive when all its `h` bits are 1:

```
p ≈ (1 − e^(−h·n/m))^h
```

For a given number of bits per element `m/n`, `p` is smallest with `h = (m/n) · ln 2` hash functions,
and then `p ≈ 0.6185^(m/n)`. Turning it around, to reach a target `p` with `n` elements:

```
m = −n · ln(p) / (ln 2)²        h = (m/n) · ln 2
```

| target p | bits per element | hash functions |
| --- | --- | --- |
| 10% | 4.8 | 3 |
| 1% | 9.6 | 7 |
| 0.1% | 14.4 | 10 |

## Double hashing

Computing `h` independent hash functions is wasteful. Kirsch and Mitzenmacher showed that two are
enough: with hashes `a = H₁(x)` and `b = H₂(x)`, use

```
g_i(x) = (a + i·b) mod m        for i = 0, 1, ..., h − 1
```

with no measurable loss in accuracy. Making `b` odd guarantees it is never 0 (which would make all
`g_i` equal). In this course we derive both from splitmix64: `a = splitmix64(code)` and
`b = splitmix64(a) | 1`, with the arithmetic done in `std::uint64_t` (wrapping modulo 2⁶⁴) before
taking `% m`.

```cpp run
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <vector>

std::uint64_t splitmix64(std::uint64_t x) {
    x += 0x9e3779b97f4a7c15ULL;
    x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
    x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
    return x ^ (x >> 31);
}

class BloomFilter {
public:
    BloomFilter(std::uint64_t bits, int hashes) : m_(bits), h_(hashes), words_((bits + 63) / 64, 0) {}

    void insert(std::uint64_t code) {
        std::uint64_t a = splitmix64(code), b = splitmix64(a) | 1;
        for (int i = 0; i < h_; ++i) {
            std::uint64_t bit = (a + static_cast<std::uint64_t>(i) * b) % m_;
            words_[bit / 64] |= std::uint64_t{1} << (bit % 64);
        }
    }
    bool maybe_contains(std::uint64_t code) const {
        std::uint64_t a = splitmix64(code), b = splitmix64(a) | 1;
        for (int i = 0; i < h_; ++i) {
            std::uint64_t bit = (a + static_cast<std::uint64_t>(i) * b) % m_;
            if (!(words_[bit / 64] >> (bit % 64) & 1)) return false;
        }
        return true;
    }

private:
    std::uint64_t m_;
    int h_;
    std::vector<std::uint64_t> words_;
};

int main() {
    const std::uint64_t n = 10000, m = 96000;   // 9.6 bits per element
    const int h = 7;
    BloomFilter filter(m, h);
    for (std::uint64_t x = 0; x < n; ++x) filter.insert(x);             // insert 0 .. n-1

    std::uint64_t false_negatives = 0, false_positives = 0, trials = 100000;
    for (std::uint64_t x = 0; x < n; ++x) false_negatives += !filter.maybe_contains(x);
    for (std::uint64_t x = n; x < n + trials; ++x) false_positives += filter.maybe_contains(x);   // never inserted

    double predicted = std::pow(1 - std::exp(-static_cast<double>(h * n) / static_cast<double>(m)), h);
    std::cout << "false negatives: " << false_negatives << '\n';
    std::cout << std::fixed << std::setprecision(4) << "false positive rate: "
              << static_cast<double>(false_positives) / static_cast<double>(trials)
              << " (predicted " << predicted << ")\n";
    std::cout << "memory: " << m / 8 << " bytes for " << n << " elements\n";
}
```

```output
false negatives: 0
false positive rate: 0.0096 (predicted 0.0100)
memory: 12000 bytes for 10000 elements
```

## Bloom filters in bioinformatics

- **Skipping singletons when counting.** Most distinct k-mers in a sequencing run are errors that occur
  once. BFCounter inserts every k-mer into a Bloom filter first and only adds a k-mer to the (expensive)
  hash table when the filter says it has been seen before. Singletons never reach the table.
- **Compact de Bruijn graphs.** Assemblers like ABySS 2 and Minia store the graph's k-mers in a Bloom
  filter and handle the false positives explicitly.
- **Screening reads.** Tools such as BioBloom Tools load a reference (or a contaminant like the human
  genome) into a filter and classify reads by the fraction of their k-mers that hit it.
- **Searching huge collections.** BIGSI and COBS index hundreds of thousands of bacterial genomes as a
  matrix of Bloom filters.

:::quiz
A Bloom filter answers "definitely absent" for k-mer `x`. What do you know?

- [x] `x` was never inserted.
- [ ] `x` was inserted, but its bits were overwritten later.
- [ ] Nothing: the answer might be a false negative.
- [ ] The filter is too small.

Bits are only ever set, never cleared, so an inserted element always finds all of its bits at 1.
"Absent" is always right; only "maybe present" can be wrong.
:::

:::quiz
You double the number of bits `m` of a filter while keeping `n` and the optimal `h`. Roughly what
happens to the false-positive rate `p ≈ 0.6185^(m/n)`?

- [ ] It halves.
- [x] It is squared (for example 1% becomes 0.01%).
- [ ] It stays the same.
- [ ] It doubles.

`0.6185^(2m/n) = (0.6185^(m/n))²`. Each extra bit per element divides the rate by about 1.6, so doubling
the memory squares the rate.
:::

## Exercises

:::exercise Size a Bloom filter {easy}
Given the number of elements `n` and a target false-positive rate `p`, compute the filter size and the
number of hash functions with the formulas of this lesson:

- `m = ceil(−n · ln(p) / (ln 2)²)`
- `h = max(1, round((m / n) · ln 2))` (use `std::lround`)
- the predicted rate `(1 − e^(−h·n/m))^h`

**Input:** `n p` (`n >= 1`, `0 < p < 1`).
**Output:** `bits M`, `hashes H`, `bits_per_element B` (two decimals), `predicted_fpr F` (six
decimals), `megabytes MB` (`M / 8 / 10⁶`, two decimals), each on its own line.

```cpp starter
#include <cmath>
#include <iomanip>
#include <iostream>

int main() {
    double n, p;
    std::cin >> n >> p;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <iomanip>
#include <iostream>

int main() {
    double n = 1, p = 0.01;
    std::cin >> n >> p;
    const double ln2 = std::log(2.0);
    const double m = std::ceil(-n * std::log(p) / (ln2 * ln2));
    const long h = std::max(1L, std::lround(m / n * ln2));
    const double fpr = std::pow(1.0 - std::exp(-static_cast<double>(h) * n / m), static_cast<double>(h));
    std::cout << "bits " << static_cast<long long>(m) << '\n'
              << "hashes " << h << '\n'
              << std::fixed << std::setprecision(2) << "bits_per_element " << m / n << '\n'
              << std::setprecision(6) << "predicted_fpr " << fpr << '\n'
              << std::setprecision(2) << "megabytes " << m / 8 / 1e6 << '\n';
}
```

```hint
`std::log` is the natural logarithm. Compute `m` as a `double` with `std::ceil`, then print it as an
integer.
```

```stdin
1000000 0.01
```

```expected
bits 9585059
hashes 7
bits_per_element 9.59
predicted_fpr 0.010039
megabytes 1.20
```

```stdin
3000000000 0.001
```

```expected hidden
bits 43132762699
hashes 10
bits_per_element 14.38
predicted_fpr 0.001000
megabytes 5391.60
```

```stdin
10 0.5
```

```expected hidden
bits 15
hashes 1
bits_per_element 1.50
predicted_fpr 0.486583
megabytes 0.00
```
:::

:::exercise Screen reads with a Bloom filter {medium}
Build a Bloom filter of the canonical k-mers of a reference sequence, then report for each read how many
of its k-mers the filter says may be present.

**The filter** has `m` bits (all 0 at first) and `h` hash functions. For a canonical k-mer code `c`
(`A=0, C=1, G=2, T=3`, first base most significant; canonical = the smaller code of the k-mer and its
reverse complement), let `a = splitmix64(c)` and `b = splitmix64(a) | 1`; its bits are
`(a + i·b) mod m` for `i = 0 .. h−1`, computed with `std::uint64_t` arithmetic.

Sequences may be lowercase and contain `N` or other characters; windows with a non-`ACGT` character are
skipped, both when inserting and when querying.

**Input:** line 1: `k m h` (`1 <= k <= 31`, `m >= 1`, `h >= 1`). Line 2: the reference. Then one read
per line.
**Output:** for each read, `read I: HITS/TOTAL` (`I` counts from 1; `TOTAL` is the number of valid
k-mers of the read). Finally `bits set B of M`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

std::uint64_t splitmix64(std::uint64_t x) {
    x += 0x9e3779b97f4a7c15ULL;
    x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
    x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
    return x ^ (x >> 31);
}

int main() {
    std::size_t k;
    std::uint64_t m;
    int h;
    std::cin >> k >> m >> h;
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

std::uint64_t splitmix64(std::uint64_t x) {
    x += 0x9e3779b97f4a7c15ULL;
    x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
    x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
    return x ^ (x >> 31);
}

int base_code(char c) {
    switch (c) {
        case 'A': case 'a': return 0;
        case 'C': case 'c': return 1;
        case 'G': case 'g': return 2;
        case 'T': case 't': return 3;
        default: return -1;
    }
}

// Calls f(canonical_code) for every valid k-mer of s.
template <typename F>
void for_each_canonical(const std::string& s, std::size_t k, F f) {
    const std::uint64_t mask = (1ULL << (2 * k)) - 1;
    const unsigned shift = static_cast<unsigned>(2 * (k - 1));
    std::uint64_t fwd = 0, rev = 0;
    std::size_t valid = 0;
    for (char c : s) {
        int b = base_code(c);
        if (b < 0) {
            valid = 0;
            continue;
        }
        fwd = ((fwd << 2) | static_cast<std::uint64_t>(b)) & mask;
        rev = (rev >> 2) | (static_cast<std::uint64_t>(3 - b) << shift);
        if (++valid >= k) f(fwd < rev ? fwd : rev);
    }
}

class BloomFilter {
public:
    BloomFilter(std::uint64_t bits, int hashes) : m_(bits), h_(hashes), words_((bits + 63) / 64, 0) {}
    void insert(std::uint64_t code) {
        std::uint64_t a = splitmix64(code), b = splitmix64(a) | 1;
        for (int i = 0; i < h_; ++i) {
            std::uint64_t bit = (a + static_cast<std::uint64_t>(i) * b) % m_;
            words_[bit / 64] |= std::uint64_t{1} << (bit % 64);
        }
    }
    bool maybe_contains(std::uint64_t code) const {
        std::uint64_t a = splitmix64(code), b = splitmix64(a) | 1;
        for (int i = 0; i < h_; ++i) {
            std::uint64_t bit = (a + static_cast<std::uint64_t>(i) * b) % m_;
            if (!(words_[bit / 64] >> (bit % 64) & 1)) return false;
        }
        return true;
    }
    std::uint64_t bits_set() const {
        std::uint64_t total = 0;
        for (std::uint64_t w : words_) total += static_cast<std::uint64_t>(std::popcount(w));
        return total;
    }

private:
    std::uint64_t m_;
    int h_;
    std::vector<std::uint64_t> words_;
};

int main() {
    std::size_t k = 1;
    std::uint64_t m = 1;
    int h = 1;
    std::string reference, read;
    std::cin >> k >> m >> h >> reference;
    BloomFilter filter(m, h);
    for_each_canonical(reference, k, [&](std::uint64_t code) { filter.insert(code); });
    int index = 0;
    while (std::cin >> read) {
        long long hits = 0, total = 0;
        for_each_canonical(read, k, [&](std::uint64_t code) {
            ++total;
            hits += filter.maybe_contains(code);
        });
        std::cout << "read " << ++index << ": " << hits << '/' << total << '\n';
    }
    std::cout << "bits set " << filter.bits_set() << " of " << m << '\n';
}
```

```hint
Write the rolling canonical k-mer loop once, as a function that calls a lambda for each code, and use it
both to insert the reference and to query each read.
```

```hint
`std::popcount` (C++20, `<bit>`) counts the 1 bits of a 64-bit word.
```

```stdin
5 1000 3
ACGTTGCATGTCGCATGATGCATGAGAGCTTTAGGCATCG
ACGTTGCATG
cgatgcctaa
GGGGGGGGGG
ACGTNNACGTTG
```

```expected
read 1: 6/6
read 2: 6/6
read 3: 0/6
read 4: 2/2
bits set 85 of 1000
```

```stdin
4 8 2
ACGTACGTTTGGCCAA
AAAACCCCGGGGTTTT
CGTA
```

```expected hidden
read 1: 13/13
read 2: 1/1
bits set 8 of 8
```

```stdin
3 64 1
ACG
NNN
AC
```

```expected hidden
read 1: 0/0
read 2: 0/0
bits set 1 of 64
```
:::

:::exercise Count only repeated k-mers {medium}
Implement the BFCounter idea: find the k-mers that occur **at least twice** without ever putting the
singletons into a hash map.

**Pass 1:** for each canonical k-mer of the input, in order: if the Bloom filter may contain it, add it
to a set of **candidates**; otherwise insert it into the filter. **Pass 2:** count the exact number of
occurrences of every candidate (and only of candidates). Candidates with an exact count of 1 were
false positives of the filter.

Use the filter of the previous exercise (`m` bits, `h` hashes, `a = splitmix64(c)`,
`b = splitmix64(a) | 1`, bits `(a + i·b) mod m`). The input is a set of reads; k-mers don't span reads,
and windows with non-`ACGT` characters are skipped (reads may be lowercase).

**Input:** line 1: `k m h`. Then one read per line.
**Output:** each k-mer with an exact count of at least 2, as `KMER COUNT` in lexicographic order of the
canonical k-mer, then `false_positives F` (candidates with an exact count of 1) and
`distinct_kmers D` (the number of distinct canonical k-mers in the input).

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

std::uint64_t splitmix64(std::uint64_t x) {
    x += 0x9e3779b97f4a7c15ULL;
    x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
    x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
    return x ^ (x >> 31);
}

int main() {
    std::size_t k;
    std::uint64_t m;
    int h;
    std::cin >> k >> m >> h;
    std::vector<std::string> reads;
    std::string read;
    while (std::cin >> read) reads.push_back(read);
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

std::uint64_t splitmix64(std::uint64_t x) {
    x += 0x9e3779b97f4a7c15ULL;
    x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
    x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
    return x ^ (x >> 31);
}

int base_code(char c) {
    switch (c) {
        case 'A': case 'a': return 0;
        case 'C': case 'c': return 1;
        case 'G': case 'g': return 2;
        case 'T': case 't': return 3;
        default: return -1;
    }
}

template <typename F>
void for_each_canonical(const std::string& s, std::size_t k, F f) {
    const std::uint64_t mask = (1ULL << (2 * k)) - 1;
    const unsigned shift = static_cast<unsigned>(2 * (k - 1));
    std::uint64_t fwd = 0, rev = 0;
    std::size_t valid = 0;
    for (char c : s) {
        int b = base_code(c);
        if (b < 0) {
            valid = 0;
            continue;
        }
        fwd = ((fwd << 2) | static_cast<std::uint64_t>(b)) & mask;
        rev = (rev >> 2) | (static_cast<std::uint64_t>(3 - b) << shift);
        if (++valid >= k) f(std::min(fwd, rev));
    }
}

class BloomFilter {
public:
    BloomFilter(std::uint64_t bits, int hashes) : m_(bits), h_(hashes), words_((bits + 63) / 64, 0) {}
    // Returns whether the code may already have been present, and inserts it.
    bool test_and_insert(std::uint64_t code) {
        std::uint64_t a = splitmix64(code), b = splitmix64(a) | 1;
        bool present = true;
        for (int i = 0; i < h_; ++i) {
            std::uint64_t bit = (a + static_cast<std::uint64_t>(i) * b) % m_;
            std::uint64_t& word = words_[bit / 64];
            std::uint64_t flag = std::uint64_t{1} << (bit % 64);
            if (!(word & flag)) present = false;
            word |= flag;
        }
        return present;
    }

private:
    std::uint64_t m_;
    int h_;
    std::vector<std::uint64_t> words_;
};

int main() {
    std::size_t k = 1;
    std::uint64_t m = 1;
    int h = 1;
    std::cin >> k >> m >> h;
    std::vector<std::string> reads;
    std::string read;
    while (std::cin >> read) reads.push_back(read);

    BloomFilter filter(m, h);
    std::set<std::uint64_t> distinct;   // only for the report; a real tool wouldn't keep this
    std::map<std::uint64_t, long long> candidates;
    for (const auto& r : reads)
        for_each_canonical(r, k, [&](std::uint64_t c) {
            distinct.insert(c);
            if (filter.test_and_insert(c)) candidates.emplace(c, 0);
        });
    for (const auto& r : reads)
        for_each_canonical(r, k, [&](std::uint64_t c) {
            auto it = candidates.find(c);
            if (it != candidates.end()) ++it->second;
        });

    long long false_positives = 0;
    for (const auto& [code, count] : candidates) {
        if (count < 2) {
            ++false_positives;
            continue;
        }
        std::string kmer(k, 'A');
        std::uint64_t x = code;
        for (std::size_t p = k; p-- > 0; x >>= 2) kmer[p] = "ACGT"[x & 3];
        std::cout << kmer << ' ' << count << '\n';
    }
    std::cout << "false_positives " << false_positives << '\n' << "distinct_kmers " << distinct.size() << '\n';
}
```

```hint
"Test, then insert" can be one function: check each bit before setting it. If all were already set,
the k-mer may have been seen before.
```

```hint
Pass 2 must recount from scratch: the first occurrence of a repeated k-mer went into the filter, not
into the candidate table, so the table can't know about it from pass 1 alone.
```

```stdin
3 1000 3
ACGTACGT
TTTACGAA
GGGCCC
```

```expected
ACG 5
CCC 2
GCC 2
GTA 3
false_positives 0
distinct_kmers 8
```

```stdin
4 16 1
ACGTTGCATGTCGCATGATGCATGAGAGCT
```

```expected hidden
ATGA 2
ATGC 4
CATG 3
TGCA 2
false_positives 7
distinct_kmers 20
```

```stdin
2 64 2
acNNac
ggTT
```

```expected hidden
AC 3
false_positives 0
distinct_kmers 3
```
:::
