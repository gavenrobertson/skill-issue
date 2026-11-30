---
title: Rolling 2-bit Encoding and Canonical k-mers
summary: Turning k-mers into 64-bit integers, updating them in O(1) per base as a window slides, computing the reverse complement on the fly, canonical k-mers, and handling N.
---

## A k-mer is a number

With `A=0, C=1, G=2, T=3`, a k-mer is a number in base 4, written with its **first base as the most
significant digit**:

```
GATC  ->  G A T C  ->  2·4³ + 0·4² + 3·4¹ + 1·4⁰  =  128 + 0 + 12 + 1  =  141
```

Each base takes 2 bits, so any k-mer with `k <= 32` fits in a `std::uint64_t`. Because the first base is
the most significant, **comparing the numbers compares the k-mers lexicographically**: sorting the codes
sorts the k-mers. Converting back is repeated division by 4 (or shifting by 2), reading the bases from
the last one to the first.

```cpp run
#include <cstdint>
#include <iostream>
#include <string>

std::uint64_t encode(const std::string& kmer) {
    std::uint64_t code = 0;
    for (char c : kmer) {
        std::uint64_t b = c == 'A' ? 0 : c == 'C' ? 1 : c == 'G' ? 2 : 3;
        code = (code << 2) | b;          // shift the previous digits up, append this one
    }
    return code;
}

std::string decode(std::uint64_t code, std::size_t k) {
    std::string kmer(k, 'A');
    for (std::size_t i = k; i-- > 0;) {
        kmer[i] = "ACGT"[code & 3];      // the last base is in the lowest 2 bits
        code >>= 2;
    }
    return kmer;
}

int main() {
    std::cout << encode("GATC") << ' ' << decode(141, 4) << ' ' << decode(141, 6) << '\n';
    std::cout << (encode("ACGT") < encode("AGAA")) << '\n';   // "ACGT" < "AGAA" alphabetically
}
```

```output
141 GATC AAGATC
1
```

Note `decode(141, 6)` is `AAGATC`: the number alone doesn't know `k`, since leading `A`s are zeros.
Always keep `k` alongside the codes.

## Rolling the window

Encoding every k-mer from scratch costs O(k) per position. But neighboring k-mers share `k − 1`
bases: to slide from `GATC` to `ATCA`, shift the code left by 2 bits (dropping nothing yet), append the
new base, and **mask** away the bits of the base that left the window:

```
mask = 2^(2k) − 1           (the lowest 2k bits set)
code = ((code << 2) | new_base) & mask
```

That's O(1) per base, independent of `k`. For `k = 32`, `2k = 64` and `1 << 64` is undefined behavior,
so compute the mask as `k == 32 ? ~0ULL : (1ULL << (2 * k)) - 1`.

## The reverse complement, rolling too

A read can come from either strand, so a k-mer and its reverse complement represent the **same**
double-stranded DNA. The reverse complement can be rolled as well. Complementing a code is `3 − b`
(`b ^ 3`), and since the reverse complement reads the window backwards, the new base enters at the
**most** significant end:

```
rc = (rc >> 2) | ((3 − new_base) << (2·(k − 1)))
```

## Canonical k-mers

To treat both strands as one, use the **canonical k-mer**: the smaller of the k-mer and its reverse
complement (in our encoding, also the lexicographically smaller string). `ACG` and its reverse
complement `CGT` both become `ACG`. Counting canonical k-mers is what virtually every k-mer tool does
by default.

> **Note:** For odd `k`, no k-mer equals its own reverse complement (the middle base would have to be
> its own complement), so every canonical k-mer represents exactly two strings. For even `k`, palindromes
> like `ACGT` exist. That's why tools prefer odd `k` (21, 25, 31).

## Handling N

A window that contains an `N` (or any non-`ACGT` character) has no valid code. The standard trick is to
count how many valid bases the current window holds and **reset** the counter at an `N`; a k-mer is
complete only when the counter reaches `k`. Here is the whole loop, the heart of most k-mer tools:

```cpp run
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int base_code(char c) {
    switch (c) {
        case 'A': case 'a': return 0;
        case 'C': case 'c': return 1;
        case 'G': case 'g': return 2;
        case 'T': case 't': return 3;
        default: return -1;
    }
}

std::string decode(std::uint64_t code, std::size_t k) {
    std::string kmer(k, 'A');
    for (std::size_t i = k; i-- > 0; code >>= 2) kmer[i] = "ACGT"[code & 3];
    return kmer;
}

int main() {
    const std::string dna = "ACGTTNacgCGT";
    const std::size_t k = 3;
    const std::uint64_t mask = k == 32 ? ~0ULL : (1ULL << (2 * k)) - 1;
    const unsigned shift = static_cast<unsigned>(2 * (k - 1));

    std::uint64_t fwd = 0, rev = 0;
    std::size_t valid = 0;
    std::vector<std::uint64_t> canonical;
    for (char c : dna) {
        int b = base_code(c);
        if (b < 0) {               // N: start over
            valid = 0;
            continue;
        }
        fwd = ((fwd << 2) | static_cast<std::uint64_t>(b)) & mask;
        rev = (rev >> 2) | (static_cast<std::uint64_t>(3 - b) << shift);
        if (++valid >= k) canonical.push_back(std::min(fwd, rev));
    }
    for (std::uint64_t code : canonical) std::cout << decode(code, k) << ' ';
    std::cout << '\n';
}
```

```output
ACG ACG AAC ACG CGC CGC ACG
```

The 3-mers of `ACGTT` are `ACG CGT GTT`, whose canonical forms are `ACG ACG AAC`; after the `N` come
`ACG GCG CGC CGT`, which become `ACG CGC CGC ACG`.

> **Pitfall:** `rev` must be shifted **right**, and because it is unsigned the vacated top bits are
> filled with zeros, which is what we want. With a signed integer, right-shifting a negative value
> copies the sign bit (implementation-defined before C++20), which corrupts the code.

:::quiz
With `A=0, C=1, G=2, T=3` and the first base most significant, what is the code of `TTA`?

- [ ] 15
- [x] 60
- [ ] 63
- [ ] 12

`3·16 + 3·4 + 0 = 60`. (63 would be `TTT`; 15 is `ATT`.)
:::

:::quiz
`k = 4`, the current window is `CAGT` and the next base is `G`. What are the new forward k-mer and the
new reverse-complement k-mer?

- [x] `AGTG` and `CACT`
- [ ] `AGTG` and `GTGA`
- [ ] `GCAG` and `CACT`
- [ ] `AGTG` and `TCAC`

The window slides to `AGTG`. Its reverse complement is `CACT`: the complement of the new `G` (`C`)
enters at the front, and the rest is the old reverse complement `ACTG` minus its last base.
:::

## Exercises

:::exercise k-mer to number and back {easy}
Convert between k-mers and their integer codes (`A=0, C=1, G=2, T=3`, first base most significant).

**Input:** line 1: a k-mer (uppercase, `1 <= k <= 32`). Line 2: a number `n` and a length `k`.
**Output:** line 1: the code of the k-mer. Line 2: the k-mer of length `k` whose code is `n`
(`0 <= n < 4^k`).

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string kmer;
    std::uint64_t n;
    std::size_t k;
    std::cin >> kmer >> n >> k;
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string kmer;
    std::uint64_t n = 0;
    std::size_t k = 1;
    std::cin >> kmer >> n >> k;
    std::uint64_t code = 0;
    for (char c : kmer) code = (code << 2) | static_cast<std::uint64_t>(c == 'A' ? 0 : c == 'C' ? 1 : c == 'G' ? 2 : 3);
    std::string back(k, 'A');
    for (std::size_t i = k; i-- > 0; n >>= 2) back[i] = "ACGT"[n & 3];
    std::cout << code << '\n' << back << '\n';
}
```

```hint
Encoding: `code = (code << 2) | base` for each base. Decoding: fill the string from the end, taking
`n & 3` and shifting `n >>= 2`.
```

```stdin
AGT
45 4
```

```expected
11
AGTC
```

```stdin
TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT
0 5
```

```expected hidden
18446744073709551615
AAAAA
```

```stdin
GATTACA
5437 7
```

```expected hidden
9156
CCCATTC
```
:::

:::exercise Count canonical k-mers {medium}
Count the **canonical** k-mers of a sequence with a rolling 2-bit encoding.

The sequence may be lowercase and may contain `N` or other characters; windows containing a non-`ACGT`
character are skipped. The canonical k-mer is the smaller code of the k-mer and its reverse complement.

**Input:** line 1: `k` (`1 <= k <= 31`). Line 2: the sequence.
**Output:** each distinct canonical k-mer and its count as `KMER COUNT`, in lexicographic order of the
k-mer, one per line. If there are none, print `none`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t k;
    std::string dna;
    std::cin >> k >> dna;
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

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
    std::size_t k = 1;
    std::string dna;
    std::cin >> k >> dna;
    const std::uint64_t mask = (1ULL << (2 * k)) - 1;
    const unsigned shift = static_cast<unsigned>(2 * (k - 1));
    std::uint64_t fwd = 0, rev = 0;
    std::size_t valid = 0;
    std::vector<std::uint64_t> codes;
    for (char c : dna) {
        int b = base_code(c);
        if (b < 0) {
            valid = 0;
            continue;
        }
        fwd = ((fwd << 2) | static_cast<std::uint64_t>(b)) & mask;
        rev = (rev >> 2) | (static_cast<std::uint64_t>(3 - b) << shift);
        if (++valid >= k) codes.push_back(std::min(fwd, rev));
    }
    if (codes.empty()) {
        std::cout << "none\n";
        return 0;
    }
    std::sort(codes.begin(), codes.end());
    for (std::size_t i = 0; i < codes.size();) {
        std::size_t j = i;
        while (j < codes.size() && codes[j] == codes[i]) ++j;
        std::string kmer(k, 'A');
        std::uint64_t code = codes[i];
        for (std::size_t p = k; p-- > 0; code >>= 2) kmer[p] = "ACGT"[code & 3];
        std::cout << kmer << ' ' << j - i << '\n';
        i = j;
    }
}
```

```hint
Use the rolling loop from the lesson: update `fwd` and `rev` per base, reset a validity counter at
non-`ACGT` characters, and emit `std::min(fwd, rev)` once the counter reaches `k`.
```

```hint
Sort the vector of codes and count runs; integer order is lexicographic order, so the output order is
automatic.
```

```stdin
3
ACGTTNacgCGT
```

```expected
AAC 1
ACG 4
CGC 2
```

```stdin
2
AAAATTTT
```

```expected hidden
AA 6
AT 1
```

```stdin
4
ACGTNACGT
```

```expected hidden
ACGT 2
```

```stdin
5
ACGNNACG
```

```expected hidden
none
```
:::

:::exercise Shared k-mers between two sequences {medium}
Find all pairs of positions where two sequences share a k-mer, on either strand: the k-mer of `a` at
0-based position `x` equals the k-mer of `b` at position `y`, **or** equals its reverse complement.
Such shared k-mers are the "dots" of a dot plot, the classic way to compare two genomes visually.

**Input:** line 1: `k` (`1 <= k <= 31`). Lines 2 and 3: the sequences `a` and `b` (uppercase `A C G T`).
**Output:** each pair as `(x, y)` on its own line, sorted by `x` and then `y`. If there are none, print
`none`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::size_t k;
    std::string a, b;
    std::cin >> k >> a >> b;
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

// canonical code of every k-mer of s (k-mers in order of position)
std::vector<std::uint64_t> canonical_kmers(const std::string& s, std::size_t k) {
    std::vector<std::uint64_t> out;
    const std::uint64_t mask = (1ULL << (2 * k)) - 1;
    const unsigned shift = static_cast<unsigned>(2 * (k - 1));
    std::uint64_t fwd = 0, rev = 0;
    for (std::size_t i = 0; i < s.size(); ++i) {
        std::uint64_t b = s[i] == 'A' ? 0 : s[i] == 'C' ? 1 : s[i] == 'G' ? 2 : 3;
        fwd = ((fwd << 2) | b) & mask;
        rev = (rev >> 2) | ((3 - b) << shift);
        if (i + 1 >= k) out.push_back(std::min(fwd, rev));
    }
    return out;
}

int main() {
    std::size_t k = 1;
    std::string a, b;
    std::cin >> k >> a >> b;
    const auto ka = canonical_kmers(a, k), kb = canonical_kmers(b, k);
    // equal canonical codes <=> equal k-mers or reverse complements
    std::unordered_map<std::uint64_t, std::vector<std::size_t>> where_in_b;
    for (std::size_t y = 0; y < kb.size(); ++y) where_in_b[kb[y]].push_back(y);

    bool any = false;
    for (std::size_t x = 0; x < ka.size(); ++x) {
        auto it = where_in_b.find(ka[x]);
        if (it == where_in_b.end()) continue;
        for (std::size_t y : it->second) {   // positions were pushed in increasing order
            std::cout << '(' << x << ", " << y << ")\n";
            any = true;
        }
    }
    if (!any) std::cout << "none\n";
}
```

```hint
Two k-mers are equal or reverse complements of each other exactly when their **canonical** codes are
equal. So compare canonical codes only.
```

```hint
Index `b`: a hash map from canonical code to the list of positions. Then scan `a` in order; each list
is already increasing, so the output comes out sorted without a final sort.
```

```stdin
3
AAACTCATC
TTTCAAATC
```

```expected
(0, 0)
(0, 4)
(4, 2)
(6, 6)
```

```stdin
4
ACGTACGT
ACGT
```

```expected hidden
(0, 0)
(4, 0)
```

```stdin
5
AAAAAA
CCCCCG
```

```expected hidden
none
```
:::
