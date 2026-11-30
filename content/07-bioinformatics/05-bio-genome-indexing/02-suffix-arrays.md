---
title: Suffix Arrays
summary: The sorted order of a text's suffixes as a plain array of integers, built by sorting and by prefix doubling, and searched with binary search in O(m log n).
---

## Sorting the suffixes

The suffix trie answers queries fast but is far too big. Notice what it really encodes: the suffixes of the
text, organized so that suffixes with a common prefix share a path. If we list the trie's leaves from left
to right (children in alphabetical order), we get the suffixes **in sorted order**. A **suffix array** keeps
only that order:

> The suffix array `SA` of `T$` is the array of starting positions of its suffixes, sorted
> lexicographically. `$` is smaller than every letter, so the suffix `$` always comes first.

```cpp run
#include <algorithm>
#include <iostream>
#include <numeric>
#include <string>
#include <string_view>
#include <vector>

int main() {
    std::string t = "GATAGACA$";
    std::vector<int> sa(t.size());
    std::iota(sa.begin(), sa.end(), 0);
    std::string_view v = t;
    std::sort(sa.begin(), sa.end(), [v](int a, int b) { return v.substr(a) < v.substr(b); });

    for (std::size_t r = 0; r < sa.size(); ++r)
        std::cout << "SA[" << r << "] = " << sa[r] << "  " << v.substr(sa[r]) << '\n';
}
```

```output
SA[0] = 8  $
SA[1] = 7  A$
SA[2] = 5  ACA$
SA[3] = 3  AGACA$
SA[4] = 1  ATAGACA$
SA[5] = 6  CA$
SA[6] = 4  GACA$
SA[7] = 0  GATAGACA$
SA[8] = 2  TAGACA$
```

Three facts make this useful:

1. **All suffixes that start with `P` are adjacent** in the array. They share the prefix `P`, so they sort
   together. Above, the suffixes starting with `GA` are rows 6 and 7; with `A`, rows 1 to 4.
2. The array is just `n + 1` integers: 4 bytes per base with `int32_t`, about 12 GB for the human genome.
   (The text itself is 3 GB as `char`, or under 1 GB packed at 2 bits per base.)
3. Since the rows are sorted, we can **binary search** them.

`'$'` (ASCII 36) is smaller than `'A'` (65), so plain `std::string` comparison already treats it as the
smallest character. The sentinel also guarantees that no suffix is a prefix of another, so no two suffixes
compare equal.

## Building it by sorting

The program above is the simplest construction: sort the indices `0..n` with a comparator that compares
the suffixes. `std::string_view::substr` doesn't copy, so each comparison costs only as many character
comparisons as the common prefix is long.

That's also its weakness. Sorting needs O(n log n) comparisons, and a comparison of two suffixes costs
O(n) in the worst case, so the total is **O(n² log n)**. For random DNA the common prefixes are short
(about log₄ n letters) and it's fast in practice. For repetitive DNA, like a centromere made of thousands of
copies of the same 171-base unit, it crawls.

## Prefix doubling: O(n log n)

**Prefix doubling** (Manber and Myers, 1990) sorts the suffixes by their first 1, 2, 4, 8, ... characters,
each round reusing the previous one.

Let `rank_k[i]` be the rank of suffix `i` when suffixes are compared only by their first `k` characters
(equal prefixes get equal ranks). The trick:

> The first `2k` characters of suffix `i` are its first `k` characters followed by the first `k` characters
> of suffix `i + k`. So comparing by `2k` characters is comparing the **pairs**
> `(rank_k[i], rank_k[i + k])`.

If `i + k` runs past the end, use rank `-1` for the second element (an empty string is smallest). After each
round, re-rank: walk the sorted order and give a new rank whenever the pair changes. Once all ranks are
distinct the order is final, and that happens after at most ⌈log₂ n⌉ rounds.

```cpp run
#include <algorithm>
#include <iostream>
#include <numeric>
#include <string>
#include <utility>
#include <vector>

std::vector<int> suffix_array(const std::string& t) {
    int n = static_cast<int>(t.size());
    std::vector<int> sa(n), rank(n), tmp(n);
    std::iota(sa.begin(), sa.end(), 0);
    for (int i = 0; i < n; ++i) rank[i] = static_cast<unsigned char>(t[i]);   // k = 1: the characters

    for (int k = 1;; k *= 2) {
        auto key = [&](int i) { return std::pair{rank[i], i + k < n ? rank[i + k] : -1}; };
        std::sort(sa.begin(), sa.end(), [&](int a, int b) { return key(a) < key(b); });

        tmp[sa[0]] = 0;                                  // re-rank by the 2k-character prefix
        for (int r = 1; r < n; ++r) tmp[sa[r]] = tmp[sa[r - 1]] + (key(sa[r - 1]) < key(sa[r]) ? 1 : 0);
        rank = tmp;

        std::cout << "after k=" << 2 * k << ":";
        for (int x : sa) std::cout << ' ' << x;
        std::cout << '\n';
        if (rank[sa[n - 1]] == n - 1) break;             // all ranks distinct: done
    }
    return sa;
}

int main() {
    suffix_array("GATAGACA$");
}
```

```output
after k=2: 8 7 5 3 1 6 0 4 2
after k=4: 8 7 5 3 1 6 4 0 2
```

Each round is one `std::sort`, O(n log n), and there are O(log n) rounds: **O(n log² n)** in total, with
every comparison now O(1). Replacing `std::sort` by two passes of counting sort (radix sort the pairs:
first by second key, then stably by first key; ranks are below `n`, so counting sort is linear) makes each
round O(n) and the whole construction **O(n log n)**.

Production tools go further. SA-IS (Nong, Zhang and Chan, 2009) and libdivsufsort build the suffix array in
O(n) and are what BWA and friends use to index a genome. But prefix doubling is short, fast enough for
millions of bases, and worth knowing by heart.

> **Note:** The ranks must start out as the **characters themselves** (or their order), not as zeros. With
> `$` present, `rank` values for single characters are ASCII codes; that's fine, since only their order
> matters.

## Searching with binary search

All suffixes starting with `P` form one contiguous block of `SA`. Find its two ends with binary search,
comparing only the first `m = |P|` characters of each suffix:

- `lo` = first row whose suffix, cut to `m` characters, is **not less** than `P` (`lower_bound`),
- `hi` = first row whose suffix, cut to `m` characters, is **greater** than `P` (`upper_bound`).

The number of occurrences is `hi - lo`, and `SA[lo..hi)` are their positions (in suffix order, not text
order: sort them if you need them increasing). Each comparison costs O(m), so a query is
**O(m log n)**: for a 3-billion-base genome, about 32 comparisons of 100 letters each.

```cpp run
#include <algorithm>
#include <iostream>
#include <numeric>
#include <string>
#include <string_view>
#include <vector>

int main() {
    std::string t = "GATAGACA$";
    std::string_view v = t;
    std::vector<int> sa(t.size());
    std::iota(sa.begin(), sa.end(), 0);
    std::sort(sa.begin(), sa.end(), [v](int a, int b) { return v.substr(a) < v.substr(b); });

    for (std::string_view p : {"GA", "A", "ACA", "TT"}) {
        // compare suffix s, cut to |p| characters, with p
        auto cut = [&](int s) { return v.substr(s, p.size()); };
        auto lo = std::lower_bound(sa.begin(), sa.end(), p, [&](int s, std::string_view q) { return cut(s) < q; });
        auto hi = std::upper_bound(sa.begin(), sa.end(), p, [&](std::string_view q, int s) { return q < cut(s); });

        std::vector<int> pos(lo, hi);
        std::sort(pos.begin(), pos.end());
        std::cout << p << ": " << pos.size() << (pos.empty() ? "" : " at");
        for (int x : pos) std::cout << ' ' << x;
        std::cout << '\n';
    }
}
```

```output
GA: 2 at 0 4
A: 4 at 1 3 5 7
ACA: 1 at 5
TT: 0
```

Note the two comparator shapes: `lower_bound` calls `comp(element, value)` and `upper_bound` calls
`comp(value, element)`. Mixing them up is a classic compile error ("no match for call to ...") or, worse
when the types happen to be the same, a silent bug.

> **Tip:** The bound O(m log n) can be improved to O(m + log n) by also storing LCP information (next
> lesson), but in practice the simple version is competitive: the first few comparisons fail after a
> character or two.

:::quiz
What is the suffix array of `ACAT$`? (Suffixes: `ACAT$`=0, `CAT$`=1, `AT$`=2, `T$`=3, `$`=4.)

- [ ] `0 1 2 3 4`
- [x] `4 0 2 1 3`
- [ ] `4 2 0 1 3`
- [ ] `0 2 1 3 4`

Sorted: `$` (4), `ACAT$` (0), `AT$` (2), `CAT$` (1), `T$` (3). `ACAT$` comes before `AT$` because `C < T`
at the second character.
:::

:::quiz
In prefix doubling, suffixes `i` and `j` still have equal ranks after the round printed as `after k=4` in the
example above. What does that mean?

- [ ] Suffixes `i` and `j` are equal.
- [x] Their first 4 characters are equal (or both suffixes are shorter and identical).
- [ ] They differ somewhere in their first 4 characters.
- [ ] `i` and `j` are 4 positions apart.

That round sorted by pairs of 2-character ranks, so the new ranks reflect the first 4 characters. The next
round compares their first 8.
:::

## Exercises

:::exercise Suffix array by sorting {easy}
Build the suffix array of `T$` by sorting the suffix start positions with a comparator.

**Input:** a text `T` (letters `ACGT`, length at most 1000) on one line. The `$` is **not** part of the input.
**Output:** the suffix array of `T$`, separated by single spaces.

```cpp starter
#include <algorithm>
#include <iostream>
#include <numeric>
#include <string>
#include <vector>

int main() {
    std::string t;
    std::cin >> t;
    t += '$';
    std::vector<int> sa(t.size());
    std::iota(sa.begin(), sa.end(), 0);
    // sort sa so that the suffixes are in lexicographic order
    for (std::size_t i = 0; i < sa.size(); ++i) std::cout << (i ? " " : "") << sa[i];
    std::cout << '\n';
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
    std::vector<int> sa(t.size());
    std::iota(sa.begin(), sa.end(), 0);
    std::string_view v = t;
    std::sort(sa.begin(), sa.end(), [v](int a, int b) { return v.substr(a) < v.substr(b); });
    for (std::size_t i = 0; i < sa.size(); ++i) std::cout << (i ? " " : "") << sa[i];
    std::cout << '\n';
}
```

```hint
`std::string_view v = t;` then the comparator `[v](int a, int b) { return v.substr(a) < v.substr(b); }`
compares suffixes without copying them.
```

```stdin
GATAGACA
```

```expected
8 7 5 3 1 6 4 0 2
```

```stdin
AAAA
```

```expected
4 3 2 1 0
```

```stdin
T
```

```expected hidden
1 0
```

```stdin
ACGTTGCAACGT
```

```expected hidden
12 7 8 0 6 9 1 5 10 2 11 4 3
```

```checks
must std::sort|std::ranges::sort :: Sort the suffix positions.
```
:::

:::exercise Counting reads with binary search {medium}
Build the suffix array of `T$` and, for each query pattern, find its block of rows with two binary searches.

**Input:** the text `T` (letters `ACGT`, length at most 2000), then `q`, then `q` patterns (non-empty,
letters `ACGT`).
**Output:** for each pattern, one line: the pattern, a colon, the number of occurrences, and then the
0-based positions in **increasing** order, all separated by single spaces. For example `GA: 2 0 4`, or
`TT: 0` when there are none.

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
    int q;
    std::cin >> q;
    for (int k = 0; k < q; ++k) {
        std::string p;
        std::cin >> p;
    }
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

    int q;
    std::cin >> q;
    for (int k = 0; k < q; ++k) {
        std::string p;
        std::cin >> p;
        std::string_view pv = p;
        auto cut = [&](int s) { return v.substr(s, pv.size()); };
        auto lo = std::lower_bound(sa.begin(), sa.end(), pv, [&](int s, std::string_view x) { return cut(s) < x; });
        auto hi = std::upper_bound(sa.begin(), sa.end(), pv, [&](std::string_view x, int s) { return x < cut(s); });
        std::vector<int> pos(lo, hi);
        std::sort(pos.begin(), pos.end());
        std::cout << p << ": " << pos.size();
        for (int x : pos) std::cout << ' ' << x;
        std::cout << '\n';
    }
}
```

```hint
Compare only the first `|P|` characters of a suffix: `v.substr(s, p.size())`. A suffix shorter than `P`
(it reaches `$`) is then compared as a whole, which is still correct.
```

```hint
`std::lower_bound`'s comparator is `(element, value)`; `std::upper_bound`'s is `(value, element)`.
```

```stdin
GATAGACA
4
GA
A
ACA
TT
```

```expected
GA: 2 0 4
A: 4 1 3 5 7
ACA: 1 5
TT: 0
```

```stdin
AAAAAA
3
A
AAAA
AAAAAAA
```

```expected
A: 6 0 1 2 3 4 5
AAAA: 3 0 1 2
AAAAAAA: 0
```

```stdin
ACGTACGTACGT
4
ACGTACGTACGT
CGTA
T
GTAC
```

```expected hidden
ACGTACGTACGT: 1 0
CGTA: 2 1 5
T: 3 3 7 11
GTAC: 2 2 6
```

```checks
must lower_bound|upper_bound|equal_range|\bmid\b :: Find the block of matching rows with binary search.
```
:::

:::exercise Prefix doubling on a repetitive genome {hard}
Repetitive DNA defeats the "just sort the suffixes" construction. Build the suffix array with **prefix
doubling** so that it handles texts of length 200 000 made of a single repeated unit.

The text is given in a compact form: a list of blocks, each a short **unit** repeated a number of times.
`T` is the concatenation of all blocks, in order, and you index `T$` as usual.

**Input:** the number of blocks `b`, then `b` lines `unit count` (unit: 1 to 20 letters `ACGT`;
`count >= 1`). The total length of `T` is at most 200 000.
**Output:** three lines:
1. `n = N` where `N` is the length of `T$`,
2. `first: ` followed by the first `min(5, N)` entries of the suffix array, space separated,
3. `checksum: S` where `S` is the sum over all rows `r` of `r * SA[r]` (fits in `unsigned long long`).

Your program must finish in well under a second on 200 000 copies of `A`; an O(n² log n) sort will not.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int b;
    std::cin >> b;
    std::string t;
    for (int i = 0; i < b; ++i) {
        std::string unit;
        long long count;
        std::cin >> unit >> count;
        for (long long c = 0; c < count; ++c) t += unit;
    }
    t += '$';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <numeric>
#include <string>
#include <utility>
#include <vector>

std::vector<int> suffix_array(const std::string& t) {
    int n = static_cast<int>(t.size());
    std::vector<int> sa(n), rank(n), tmp(n);
    std::iota(sa.begin(), sa.end(), 0);
    for (int i = 0; i < n; ++i) rank[i] = static_cast<unsigned char>(t[i]);
    if (n == 1) return sa;
    for (int k = 1;; k *= 2) {
        auto key = [&](int i) { return std::pair{rank[i], i + k < n ? rank[i + k] : -1}; };
        std::sort(sa.begin(), sa.end(), [&](int a, int b) { return key(a) < key(b); });
        tmp[sa[0]] = 0;
        for (int r = 1; r < n; ++r) tmp[sa[r]] = tmp[sa[r - 1]] + (key(sa[r - 1]) < key(sa[r]) ? 1 : 0);
        rank = tmp;
        if (rank[sa[n - 1]] == n - 1) break;
    }
    return sa;
}

int main() {
    int b;
    std::cin >> b;
    std::string t;
    for (int i = 0; i < b; ++i) {
        std::string unit;
        long long count;
        std::cin >> unit >> count;
        for (long long c = 0; c < count; ++c) t += unit;
    }
    t += '$';
    std::vector<int> sa = suffix_array(t);
    std::cout << "n = " << sa.size() << '\n' << "first:";
    for (std::size_t r = 0; r < sa.size() && r < 5; ++r) std::cout << ' ' << sa[r];
    unsigned long long sum = 0;
    for (std::size_t r = 0; r < sa.size(); ++r) sum += static_cast<unsigned long long>(r) * static_cast<unsigned long long>(sa[r]);
    std::cout << '\n' << "checksum: " << sum << '\n';
}
```

```hint
Start with `rank[i] = t[i]`. In each round sort by the pair `(rank[i], i + k < n ? rank[i + k] : -1)`,
then walk the sorted order and assign new ranks: same pair as the previous row, same rank; otherwise one more.
```

```hint
Stop as soon as the largest rank is `n - 1` (all suffixes distinguished). Don't forget that the comparator
must read the **old** ranks while you compute the new ones: write them into a separate array.
```

```hint
Use `unsigned long long` for the checksum: `r * SA[r]` alone can exceed 2^31.
```

```stdin
1
GATAGACA 1
```

```expected
n = 9
first: 8 7 5 3 1
checksum: 100
```

```stdin
3
AC 2
G 1
AC 2
```

```expected
n = 10
first: 9 7 5 0 2
checksum: 168
```

```stdin
1
A 200000
```

```expected hidden
n = 200001
first: 200000 199999 199998 199997 199996
checksum: 1333333333300000
```

```stdin
3
ACGTTGCA 12000
T 1
ACGTTGCA 12000
```

```expected hidden
n = 192002
first: 192001 192000 191992 191984 191976
checksum: 1714198464156000
```

```stdin
1
C 1
```

```expected hidden
n = 2
first: 1 0
checksum: 0
```
:::
