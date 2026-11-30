---
title: Jaccard Similarity, MinHash and Minimizers
summary: Comparing sequences by their k-mer sets, estimating Jaccard similarity from tiny MinHash sketches with a deterministic 64-bit hash, the Mash distance, and minimizers for sampling k-mers consistently.
---

## Comparing k-mer sets

How similar are two genomes? Aligning them is expensive. A cheap and surprisingly good proxy is to
compare their **sets of k-mers** with the **Jaccard similarity**:

```
J(A, B) = |A ∩ B| / |A ∪ B|
```

It is 1 for identical sets and 0 for disjoint ones. A single substitution changes up to `k` k-mers (all
those overlapping it), so for closely related genomes `J` falls smoothly with the mutation rate. Mash
turns it into an estimate of the per-base mutation rate, the **Mash distance**:

```
D = −(1/k) · ln(2J / (1 + J))
```

Computing `J` exactly needs both full k-mer sets: millions of 64-bit values per bacterial genome, and
comparing every pair among 100,000 genomes this way is out of the question. MinHash makes it cheap.

## MinHash: a sketch of a set

Apply a hash function `h` that scrambles k-mer codes into pseudo-random 64-bit numbers, then look at the
**smallest** hash value of each set. For a random hash, every element of `A ∪ B` is equally likely to
have the smallest hash in the union, and the two sets have the same minimum exactly when that element
is in both sets. So

```
P(min h(A) == min h(B)) = |A ∩ B| / |A ∪ B| = J
```

One minimum gives a yes/no answer; to estimate `J` precisely we keep the **`s` smallest** hash values of
each set (a **bottom-s sketch**, Mash's default is `s = 1000`). To compare two sketches, take the `s`
smallest values of their union and count how many appear in **both** sketches; that fraction estimates
`J`, with a standard error of roughly `1/√s`. A genome becomes 1000 numbers (8 KB), however big it is.

## A deterministic hash: splitmix64

The hash must look random, but it must be **deterministic**: the same k-mer must hash to the same value
in every run and on every machine, or sketches computed on different days can't be compared. Don't use
`std::hash` for this: its values are unspecified, and libstdc++'s `std::hash<std::uint64_t>` is the
**identity** function, so the "smallest hashes" would just be the alphabetically smallest k-mers
(`AAAA...`), which is a terribly biased sample.

A standard, high-quality choice is the **splitmix64** finalizer. It is a bijection on 64-bit integers
(no two codes collide), and unsigned overflow is well defined in C++, so it's portable:

```cpp
std::uint64_t splitmix64(std::uint64_t x) {
    x += 0x9e3779b97f4a7c15ULL;
    x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
    x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
    return x ^ (x >> 31);
}
```

This program builds a random 5,000-base sequence (from a fixed seed, so the output is reproducible),
mutates about 3% of its bases, and compares the exact Jaccard similarity with the MinHash estimate:

```cpp run
#include <algorithm>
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

// sorted, distinct canonical k-mer codes
std::vector<std::uint64_t> kmer_set(const std::string& s, std::size_t k) {
    std::vector<std::uint64_t> out;
    const std::uint64_t mask = (1ULL << (2 * k)) - 1;
    std::uint64_t fwd = 0, rev = 0;
    for (std::size_t i = 0; i < s.size(); ++i) {
        std::uint64_t b = s[i] == 'A' ? 0 : s[i] == 'C' ? 1 : s[i] == 'G' ? 2 : 3;
        fwd = ((fwd << 2) | b) & mask;
        rev = (rev >> 2) | ((3 - b) << (2 * (k - 1)));
        if (i + 1 >= k) out.push_back(std::min(fwd, rev));
    }
    std::sort(out.begin(), out.end());
    out.erase(std::unique(out.begin(), out.end()), out.end());
    return out;
}

std::vector<std::uint64_t> sketch(const std::vector<std::uint64_t>& kmers, std::size_t s) {
    std::vector<std::uint64_t> h;
    for (std::uint64_t code : kmers) h.push_back(splitmix64(code));
    std::sort(h.begin(), h.end());
    if (h.size() > s) h.resize(s);
    return h;
}

int main() {
    std::uint64_t state = 42;
    auto next = [&] { return splitmix64(state++); };   // a tiny deterministic PRNG
    std::string a;
    for (int i = 0; i < 5000; ++i) a += "ACGT"[next() % 4];
    std::string b = a;
    for (char& c : b)
        if (next() % 100 < 3) c = "ACGT"[next() % 4];   // about 3% of positions re-drawn

    const std::size_t k = 21, s = 200;
    auto ka = kmer_set(a, k), kb = kmer_set(b, k);
    std::vector<std::uint64_t> inter;
    std::set_intersection(ka.begin(), ka.end(), kb.begin(), kb.end(), std::back_inserter(inter));
    double exact = static_cast<double>(inter.size()) / static_cast<double>(ka.size() + kb.size() - inter.size());

    auto sa = sketch(ka, s), sb = sketch(kb, s);
    std::vector<std::uint64_t> uni;
    std::set_union(sa.begin(), sa.end(), sb.begin(), sb.end(), std::back_inserter(uni));
    if (uni.size() > s) uni.resize(s);   // the s smallest hashes of the union
    std::size_t shared = 0;
    for (std::uint64_t h : uni)
        shared += std::binary_search(sa.begin(), sa.end(), h) && std::binary_search(sb.begin(), sb.end(), h);
    double estimate = static_cast<double>(shared) / static_cast<double>(uni.size());

    std::cout << std::fixed << std::setprecision(4);
    std::cout << "exact Jaccard " << exact << ", MinHash estimate " << estimate << " (" << shared << '/'
              << uni.size() << ")\n";
    std::cout << "Mash distance " << -std::log(2 * estimate / (1 + estimate)) / k << '\n';
}
```

```output
exact Jaccard 0.4249, MinHash estimate 0.4050 (81/200)
Mash distance 0.0262
```

Re-drawing 3% of positions changes about 2.25% of the bases (a quarter of the re-draws pick the same
base), and the Mash distance recovers roughly that rate from 200 numbers per sequence.

> **Note:** When one set is much smaller than the other (a plasmid against a whole genome), Jaccard is
> small even if the small one is entirely contained in the big one. The **containment index**
> `|A ∩ B| / |A|` answers "how much of A is in B?" and can be estimated from sketches too.

## Minimizers

Sketches throw away positions. Many tools need a **sample** of a sequence's k-mers that keeps
positions and has a guarantee: if two sequences share a long enough substring, they share a sampled
k-mer. **Minimizers** do that.

Look at every window of `w` consecutive k-mers. In each window, pick the k-mer with the smallest
hash (on ties, the leftmost). That k-mer is the window's **minimizer**. Neighboring windows overlap in
`w − 1` k-mers, so they usually pick the same one, and the set of distinct minimizers is a small subset:
with a random-looking hash, about `2/(w + 1)` of all k-mers (the **density**).

```
k = 3, w = 3, hash order shown as ranks
position   0    1    2    3    4    5
k-mer     ACG  CGT  GTA  TAC  ACG  CGT
rank       4    2    5    1    4    2
windows   [0..2] -> pos 1   [1..3] -> pos 3   [2..4] -> pos 3   [3..5] -> pos 3
minimizers: positions 1 and 3
```

The guarantee: any two sequences that share a substring of length `w + k − 1` (one whole window) pick the
same minimizer inside it. minimap2 indexes a genome by its minimizers, and Kraken 2 classifies reads by
theirs; both get a large speed and memory win from looking at a fraction of the k-mers.

> **Tip:** Ordering k-mers lexicographically instead of by hash is a bad idea: in `AAAAAAAA...` runs and
> other low-complexity sequence, the `A`-rich k-mers win every window, density goes up and the sample
> is no longer spread evenly. Use a scrambling hash such as splitmix64.

The straightforward loop rescans every window in O(w). A **monotonic deque** of candidate positions
(increasing hashes from front to back) finds all minimizers in O(n) total, the same trick as the
"sliding window maximum" problem.

:::quiz
Two k-mer sets have `|A ∩ B| = 30` and `|A| = |B| = 50`. What is their Jaccard similarity?

- [ ] 0.6
- [x] 0.4286
- [ ] 0.3
- [ ] 0.75

The union has `50 + 50 − 30 = 70` elements, so `J = 30/70 ≈ 0.4286`. 0.6 is the containment `30/50`.
:::

:::quiz
Why is `std::hash<std::uint64_t>` a bad choice for MinHash with GCC's standard library?

- [ ] It is too slow.
- [x] It returns its argument unchanged, so the bottom sketch is just the lexicographically smallest k-mers.
- [ ] Its results differ between program runs.
- [ ] It doesn't compile for 64-bit integers.

libstdc++ implements `std::hash` for integers as the identity. Nothing guarantees anything better on
other libraries either, and the standard doesn't promise the same values across implementations, so
sketches wouldn't be portable. Use a fixed, well-mixing function like splitmix64.
:::

## Exercises

:::exercise Exact Jaccard similarity {easy}
Compute the Jaccard similarity of the k-mer sets of two sequences (forward strand only, the k-mers as
plain strings).

**Input:** line 1: `k`. Lines 2 and 3: the two sequences (uppercase).
**Output:** `shared S union U` and then `jaccard J` with `J = S/U` printed with 4 decimals, or
`jaccard NA` if the union is empty.

```cpp starter
#include <iomanip>
#include <iostream>
#include <set>
#include <string>

int main() {
    std::size_t k;
    std::string a, b;
    std::cin >> k >> a >> b;
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <set>
#include <string>

std::set<std::string> kmers(const std::string& s, std::size_t k) {
    std::set<std::string> out;
    for (std::size_t i = 0; i + k <= s.size(); ++i) out.insert(s.substr(i, k));
    return out;
}

int main() {
    std::size_t k = 1;
    std::string a, b;
    std::cin >> k >> a >> b;
    const auto ka = kmers(a, k), kb = kmers(b, k);
    std::size_t shared = 0;
    for (const auto& kmer : ka) shared += kb.count(kmer);
    std::size_t uni = ka.size() + kb.size() - shared;
    std::cout << "shared " << shared << " union " << uni << '\n';
    if (uni == 0) std::cout << "jaccard NA\n";
    else std::cout << "jaccard " << std::fixed << std::setprecision(4)
                   << static_cast<double>(shared) / static_cast<double>(uni) << '\n';
}
```

```hint
`|A ∪ B| = |A| + |B| − |A ∩ B|`, so you only need to count the intersection.
```

```stdin
3
ACGTACGT
ACGTTCGT
```

```expected
shared 2 union 7
jaccard 0.2857
```

```stdin
2
AAAA
AAAA
```

```expected hidden
shared 1 union 1
jaccard 1.0000
```

```stdin
5
ACG
ACGTACG
```

```expected hidden
shared 0 union 3
jaccard 0.0000
```

```stdin
4
ACG
TT
```

```expected hidden
shared 0 union 0
jaccard NA
```
:::

:::exercise Minimizers {medium}
Compute the `(w, k)`-minimizers of a sequence.

The k-mers are forward-strand only, encoded with `A=0, C=1, G=2, T=3` (first base most significant),
and ordered by `splitmix64(code)` as defined in this lesson, ties broken by the smaller position. For
every window of `w` consecutive k-mers (window `i` holds the k-mers starting at positions `i` to
`i + w − 1`), select the minimizer. Report each **distinct** selected position once.

**Input:** line 1: `k w` (`1 <= k <= 31`, `w >= 1`). Line 2: the sequence (uppercase `A C G T`).
**Output:** one line `POS KMER` per distinct minimizer, in increasing order of `POS` (0-based start),
then `density M/N` where `M` is the number of distinct minimizers and `N` the number of k-mers. If the
sequence has fewer than `w + k − 1` bases, print only `none`.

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
    std::size_t k, w;
    std::string dna;
    std::cin >> k >> w >> dna;
}
```

```cpp solution
#include <cstdint>
#include <deque>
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
    std::size_t k = 1, w = 1;
    std::string dna;
    std::cin >> k >> w >> dna;
    if (dna.size() < w + k - 1) {
        std::cout << "none\n";
        return 0;
    }
    const std::uint64_t mask = (1ULL << (2 * k)) - 1;
    std::vector<std::uint64_t> hash;   // hash of the k-mer starting at each position
    std::uint64_t code = 0;
    for (std::size_t i = 0; i < dna.size(); ++i) {
        std::uint64_t b = dna[i] == 'A' ? 0 : dna[i] == 'C' ? 1 : dna[i] == 'G' ? 2 : 3;
        code = ((code << 2) | b) & mask;
        if (i + 1 >= k) hash.push_back(splitmix64(code));
    }

    // monotonic deque: positions with strictly increasing hashes; the front is the window minimum
    std::deque<std::size_t> dq;
    std::vector<std::size_t> picked;
    for (std::size_t j = 0; j < hash.size(); ++j) {
        while (!dq.empty() && hash[dq.back()] > hash[j]) dq.pop_back();   // keep equal ones: leftmost wins
        dq.push_back(j);
        if (j + 1 < w) continue;
        std::size_t window_start = j + 1 - w;
        while (dq.front() < window_start) dq.pop_front();
        if (picked.empty() || picked.back() != dq.front()) picked.push_back(dq.front());
    }
    for (std::size_t p : picked) std::cout << p << ' ' << dna.substr(p, k) << '\n';
    std::cout << "density " << picked.size() << '/' << hash.size() << '\n';
}
```

```hint
A brute-force version (scan all `w` k-mers of each window) is fine for these tests. Selected positions
never decrease from one window to the next, so "distinct" just means "different from the last one".
```

```hint
For the O(n) version keep a deque of positions whose hashes increase from front to back. Pop from the
back while the back's hash is **greater** than the new one (not `>=`, so that on a tie the older, more
leftward position stays in front).
```

```stdin
3 4
ACGTTGCATGTCGCATGATGCATGAGAGCT
```

```expected
3 TTG
4 TGC
7 ATG
8 TGT
11 CGC
14 ATG
16 GAT
18 TGC
21 ATG
23 GAG
25 GAG
density 11/28
```

```stdin
2 1
ACGTA
```

```expected hidden
0 AC
1 CG
2 GT
3 TA
density 4/4
```

```stdin
4 3
AAAAAAAAAA
```

```expected hidden
0 AAAA
1 AAAA
2 AAAA
3 AAAA
4 AAAA
density 5/7
```

```stdin
5 5
ACGTACGT
```

```expected hidden
none
```
:::

:::exercise Bottom-s MinHash sketch {medium}
Compute the bottom-`s` MinHash sketch of a sequence: the `s` smallest distinct values of
`splitmix64(c)` over all **canonical** k-mer codes `c` of the sequence (`A=0, C=1, G=2, T=3`, first base
most significant; canonical = the smaller code of the k-mer and its reverse complement).

The sequence may be lowercase and contain `N` or other characters; windows containing a non-`ACGT`
character are skipped. If there are fewer than `s` distinct k-mers, the sketch holds all of them.

**Input:** line 1: `k s` (`1 <= k <= 31`, `s >= 1`). Line 2: the sequence.
**Output:** line 1: the number of values in the sketch. Then the values in increasing order, one per
line, as 16-digit lowercase hexadecimal.

```cpp starter
#include <cstdint>
#include <iomanip>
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
    std::string dna;
    std::cin >> k >> s >> dna;
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <iterator>
#include <set>
#include <string>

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

int main() {
    std::size_t k = 1, s = 1;
    std::string dna;
    std::cin >> k >> s >> dna;
    const std::uint64_t mask = (1ULL << (2 * k)) - 1;
    const unsigned shift = static_cast<unsigned>(2 * (k - 1));
    std::uint64_t fwd = 0, rev = 0;
    std::size_t valid = 0;
    std::set<std::uint64_t> sketch;   // keeps at most s smallest; *rbegin() is the largest kept
    for (char c : dna) {
        int b = base_code(c);
        if (b < 0) {
            valid = 0;
            continue;
        }
        fwd = ((fwd << 2) | static_cast<std::uint64_t>(b)) & mask;
        rev = (rev >> 2) | (static_cast<std::uint64_t>(3 - b) << shift);
        if (++valid < k) continue;
        std::uint64_t h = splitmix64(std::min(fwd, rev));
        if (sketch.size() < s) sketch.insert(h);
        else if (h < *sketch.rbegin() && !sketch.count(h)) {
            sketch.insert(h);
            sketch.erase(std::prev(sketch.end()));
        }
    }
    std::cout << sketch.size() << '\n';
    for (std::uint64_t h : sketch) std::cout << std::hex << std::setw(16) << std::setfill('0') << h << '\n';
}
```

```hint
Keep the sketch in a `std::set<std::uint64_t>` capped at `s` elements: insert a new hash only if the
set isn't full, or if it is smaller than the current largest element (then erase the largest).
```

```hint
The set also takes care of duplicates: the same canonical k-mer always gives the same hash.
```

```stdin
5 4
ACGTTGCATGTCGCATGATGCATGAGAGCT
```

```expected
4
09fab575428ccb94
0bbdf1210878dcb8
1771efb35f3e694e
31beb8b42c773ede
```

```stdin
3 10
acgtNNACGT
```

```expected hidden
1
bd64a5d9adefe000
```

```stdin
4 2
ACG
```

```expected hidden
0
```
:::
