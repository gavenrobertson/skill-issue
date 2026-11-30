---
title: The Burrows-Wheeler Transform
summary: A reversible permutation of the text that groups similar contexts together, how to build it from rotations or a suffix array, and how to undo it with the LF mapping.
---

## Sorting rotations

The **Burrows–Wheeler transform** (BWT) was invented for compression (it is the core of `bzip2`) and
turned out to be the key to small genome indexes. Its definition is short:

1. Take `T$` and write down all of its **rotations** (cyclic shifts).
2. Sort them. The resulting square matrix is the **Burrows–Wheeler matrix** (BWM).
3. The BWT is the **last column** of the matrix.

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string t = "GATAGACA$";
    std::vector<std::string> rot;
    for (std::size_t i = 0; i < t.size(); ++i) rot.push_back(t.substr(i) + t.substr(0, i));
    std::sort(rot.begin(), rot.end());

    std::string bwt;
    for (const auto& r : rot) {
        std::cout << r.front() << ' ' << r.substr(1, r.size() - 2) << ' ' << r.back() << '\n';
        bwt += r.back();
    }
    std::cout << "BWT = " << bwt << '\n';
}
```

```output
$ GATAGAC A
A $GATAGA C
A CA$GATA G
A GACA$GA T
A TAGACA$ G
C A$GATAG A
G ACA$GAT A
G ATAGACA $
T AGACA$G A
BWT = ACGTGAA$A
```

The first column is called `F`, the last `L`. `F` is just the characters of the text in sorted order, so it
carries almost no information. All the information is in `L`, the BWT.

## Building it from the suffix array

Because `$` is unique and smallest, sorting the rotations of `T$` is the same as sorting its suffixes: the
part of a rotation after the `$` never influences the comparison. So row `r` of the BWM is the rotation
starting at `SA[r]`, and its last character is the one just **before** that suffix:

> `BWT[r] = T[SA[r] - 1]`, or `$` when `SA[r] = 0`.

That gives an O(n) step from the suffix array to the BWT, and in practice the BWT of a genome is always
built this way (materializing the n² matrix is out of the question).

```cpp run
#include <algorithm>
#include <iostream>
#include <numeric>
#include <string>
#include <string_view>
#include <vector>

std::string bwt_from_sa(const std::string& t, const std::vector<int>& sa) {
    std::string b(t.size(), ' ');
    for (std::size_t r = 0; r < sa.size(); ++r) b[r] = sa[r] == 0 ? t.back() : t[sa[r] - 1];
    return b;
}

int main() {
    for (std::string t : {"GATAGACA$", "ACGACGACGACGACGACGACG$"}) {
        std::string_view v = t;
        std::vector<int> sa(t.size());
        std::iota(sa.begin(), sa.end(), 0);
        std::sort(sa.begin(), sa.end(), [v](int a, int b) { return v.substr(a) < v.substr(b); });
        std::cout << bwt_from_sa(t, sa) << '\n';
    }
}
```

```output
ACGTGAA$A
GGGGGGG$AAAAAAACCCCCCC
```

(`t.back()` is the `$` itself: the rotation starting at 0 ends with `$`.)

## Why it compresses

Look at the second BWT: long **runs** of the same letter. Rows of the BWM are sorted by what comes **after**
the last character, so rows next to each other have similar right contexts. In a repetitive text, similar
contexts tend to be preceded by the same character: every `CG` in `ACGACG...` is preceded by `A`. The BWT
gathers those characters into runs, and runs are trivial to compress (run-length encoding, move-to-front).

Genomes are repetitive, and collections of genomes (thousands of human genomes differ by about 0.1%) are
extremely so. **Run-length compressed BWTs** (the r-index) store a pangenome in space proportional to the
number of runs `r`, not the length `n`.

## Undoing it: the LF mapping

The surprising part is that the BWT is **reversible**: from `L` alone we can rebuild `T`. The tool is the
**last-to-first (LF) mapping**, built on this property:

> **First–last property.** The `k`-th occurrence of a character `c` in `L` and the `k`-th occurrence of
> `c` in `F` are the **same character of the text**.

Why: take the rows that **end** with `c`. Rotating each of them right by one gives rows that **start** with
`c`, and the order is preserved, because both sets are sorted by the same thing: the text that follows that
`c`. So the `k`-th `c` from the top in `L` lands on the `k`-th `c` from the top in `F`.

In row `r`, `L[r]` is the character just before `F[r]` in the text. So if we know the row `r` of some text
character `L[r] = c`, the row where that same `c` sits in `F` is

> `LF(r) = C[c] + Occ(c, r)`

where `C[c]` is the number of characters in the text smaller than `c` (the first row of `F` that starts with
`c`), and `Occ(c, r)` is the number of `c`s in `L[0..r)` (how many `c`s are above row `r` in `L`).

Now walk backwards through the text. Row 0 is the rotation `$T`, so `L[0]` is the **last** character of
`T`. From row `r`, `LF(r)` is the row starting with `L[r]`, whose last character is the one before it.
Repeat `n - 1` times:

```cpp run
#include <array>
#include <iostream>
#include <string>
#include <vector>

std::string invert_bwt(const std::string& L) {
    // C[c]: characters smaller than c. rank[r]: occurrences of L[r] in L[0..r).
    std::array<int, 256> count{};
    std::vector<int> rank(L.size());
    for (std::size_t r = 0; r < L.size(); ++r) rank[r] = count[static_cast<unsigned char>(L[r])]++;
    std::array<int, 256> C{};
    for (int c = 1; c < 256; ++c) C[c] = C[c - 1] + count[c - 1];

    std::string t(L.size(), '$');           // t ends with '$'
    std::size_t r = 0;                       // row 0 starts with '$'
    for (std::size_t k = L.size() - 1; k-- > 0;) {
        char c = L[r];
        t[k] = c;                            // c precedes F[r] in the text
        r = static_cast<std::size_t>(C[static_cast<unsigned char>(c)] + rank[r]);   // LF(r)
    }
    return t;
}

int main() {
    std::cout << invert_bwt("ACTTCGGAAA$TTAA") << '\n';
    std::cout << invert_bwt("AC$AATAGG") << '\n';
}
```

```output
GATTACAGATTACA$
AAAGGTCA$
```

Not every string with one `$` is the BWT of something: for an arbitrary string the LF walk can cycle back
to row 0 early. Real BWTs always come from a text, so that never happens in practice. Precomputing `rank[r]` once costs O(n), so inversion is **O(n)** overall.

> **Pitfall:** `Occ(c, r)` counts occurrences **strictly above** row `r`, in `L[0..r)`. Counting
> `L[0..r]` is an off-by-one that sends you to the wrong row.

:::quiz
What is `F`, the first column of the BWM of `T$`?

- [ ] The suffix array.
- [x] The characters of `T$` in sorted order.
- [ ] The BWT reversed.
- [ ] The text itself.

Each rotation starts with a different character of `T$`, and the rows are sorted, so `F` is the sorted
multiset of characters. That's why `F` can be represented by the small table `C`.
:::

:::quiz
`L = AC$AATAGG` (a BWT). Row 0 starts with `$`. What is the **last** character of the original text `T`?

- [x] `A`
- [ ] `$`
- [ ] `G`
- [ ] It can't be determined from `L` alone.

Row 0 is the rotation `$T`. Its last character `L[0]` is the character just before `$`, which is the last
character of `T`.
:::

## Exercises

:::exercise BWT by sorting rotations {easy}
Compute the BWT of `T$` by building and sorting all rotations.

**Input:** a text `T` (letters `ACGT`, length at most 300), without `$`.
**Output:** the BWT of `T$` (one line, it contains exactly one `$`).

```cpp starter
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string t;
    std::cin >> t;
    t += '$';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string t;
    std::cin >> t;
    t += '$';
    std::vector<std::string> rot;
    for (std::size_t i = 0; i < t.size(); ++i) rot.push_back(t.substr(i) + t.substr(0, i));
    std::sort(rot.begin(), rot.end());
    std::string bwt;
    for (const auto& r : rot) bwt += r.back();
    std::cout << bwt << '\n';
}
```

```hint
The rotation starting at `i` is `t.substr(i) + t.substr(0, i)`.
```

```stdin
GATAGACA
```

```expected
ACGTGAA$A
```

```stdin
AAAA
```

```expected
AAAA$
```

```stdin
C
```

```expected hidden
C$
```

```stdin
TTAGGGTTAGGGTTAGGG
```

```expected hidden
GTTTGGAAAGGGGTTTGG$
```
:::

:::exercise BWT runs {medium}
Telomeres, the ends of human chromosomes, consist of thousands of copies of `TTAGGG`. Repeats like this
make the BWT highly compressible. Compute the BWT of `T$` **from its suffix array**
(`BWT[r] = T[SA[r] - 1]`, or `$` when `SA[r] = 0`) and count its runs: maximal blocks of equal adjacent
characters.

**Input:** a text `T` (letters `ACGT`, length at most 5000), without `$`.
**Output:** two lines: the BWT, then `runs: R`.

```cpp starter
#include <algorithm>
#include <iostream>
#include <numeric>
#include <string>
#include <string_view>
#include <vector>

int main() {
    std::string t;
    std::cin >> t;
    t += '$';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <numeric>
#include <string>
#include <string_view>
#include <vector>

int main() {
    std::string t;
    std::cin >> t;
    t += '$';
    std::string_view v = t;
    std::vector<int> sa(t.size());
    std::iota(sa.begin(), sa.end(), 0);
    std::sort(sa.begin(), sa.end(), [v](int a, int b) { return v.substr(a) < v.substr(b); });
    std::string bwt(t.size(), ' ');
    for (std::size_t r = 0; r < sa.size(); ++r) bwt[r] = sa[r] == 0 ? '$' : t[static_cast<std::size_t>(sa[r] - 1)];
    int runs = 0;
    for (std::size_t r = 0; r < bwt.size(); ++r)
        if (r == 0 || bwt[r] != bwt[r - 1]) ++runs;
    std::cout << bwt << '\n' << "runs: " << runs << '\n';
}
```

```hint
A new run starts at row 0 and at every row whose character differs from the row above.
```

```stdin
TTAGGGTTAGGGTTAGGG
```

```expected
GTTTGGAAAGGGGTTTGG$
runs: 8
```

```stdin
GATAGACA
```

```expected
ACGTGAA$A
runs: 8
```

```stdin
A
```

```expected hidden
A$
runs: 2
```

```stdin
ACGTTGCAAGCTTCGATCGA
```

```expected hidden
AGC$AGGTTAGCCTACATTCG
runs: 17
```

```checks
must \bsa\b|suffix :: Build the BWT from the suffix array.
```
:::

:::exercise Invert the BWT {medium}
Recover the text from its BWT with the LF mapping: `LF(r) = C[c] + Occ(c, r)` with `c = L[r]`.
Start at row 0 and collect the characters of `T` from right to left.

**Input:** one line, the BWT of `T$` (letters `ACGT` and exactly one `$`, length at most 100 000).
**Output:** `T` without the `$`. (If the input is just `$`, print an empty line.)

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string L;
    std::cin >> L;
}
```

```cpp solution
#include <array>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string L;
    std::cin >> L;
    std::array<int, 256> count{};
    std::vector<int> rank(L.size());
    for (std::size_t r = 0; r < L.size(); ++r) rank[r] = count[static_cast<unsigned char>(L[r])]++;
    std::array<int, 256> C{};
    for (int c = 1; c < 256; ++c) C[c] = C[c - 1] + count[c - 1];

    std::string t(L.size() - 1, ' ');
    std::size_t r = 0;
    for (std::size_t k = t.size(); k-- > 0;) {
        char c = L[r];
        t[k] = c;
        r = static_cast<std::size_t>(C[static_cast<unsigned char>(c)] + rank[r]);
    }
    std::cout << t << '\n';
}
```

```hint
Precompute `rank[r]` = the number of `L[r]` characters in `L[0..r)` in one pass with a counter per
character, and `C[c]` as a prefix sum of the character counts.
```

```hint
Row 0 is `$T`, so `L[0]` is the last letter of `T`. Then jump `r = LF(r)` and read `L[r]` again: that's the
letter before it.
```

```stdin
GC$AAAC
```

```expected
ACAACG
```

```stdin
AC$AATAGG
```

```expected
AAAGGTCA
```

```stdin
$
```

```expected hidden

```

```stdin
TTTT$
```

```expected hidden
TTTT
```

```stdin
CGTTTTAGGAAAAGGGGGGTTTTGGG$
```

```expected hidden
TTAGGGTTAGGGTTAGGGTTAGGGAC
```
:::
