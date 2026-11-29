---
title: LCP Arrays and Repeats
summary: The longest-common-prefix array next to the suffix array, Kasai's linear-time construction, and what it reveals about a genome: repeats, distinct substrings and shared sequence.
---

## Neighbours in the suffix array

Adjacent rows of a suffix array share a prefix, and the length of that shared prefix carries a lot of
information. The **LCP array** records it:

> `LCP[r]` is the length of the longest common prefix of the suffixes in rows `r - 1` and `r` of the suffix
> array. By convention `LCP[0] = 0`.

```cpp run
#include <algorithm>
#include <iostream>
#include <numeric>
#include <string>
#include <string_view>
#include <vector>

int main() {
    std::string t = "ATATGCATAT$";
    std::string_view v = t;
    std::vector<int> sa(t.size());
    std::iota(sa.begin(), sa.end(), 0);
    std::sort(sa.begin(), sa.end(), [v](int a, int b) { return v.substr(a) < v.substr(b); });

    for (std::size_t r = 0; r < sa.size(); ++r) {
        int lcp = 0;
        if (r > 0) {
            std::string_view a = v.substr(sa[r - 1]), b = v.substr(sa[r]);
            while (static_cast<std::size_t>(lcp) < std::min(a.size(), b.size()) && a[lcp] == b[lcp]) ++lcp;
        }
        std::cout << "r=" << r << "  SA=" << sa[r] << "  LCP=" << lcp << "  " << v.substr(sa[r]) << '\n';
    }
}
```

```output
r=0  SA=10  LCP=0  $
r=1  SA=8  LCP=0  AT$
r=2  SA=6  LCP=2  ATAT$
r=3  SA=0  LCP=4  ATATGCATAT$
r=4  SA=2  LCP=2  ATGCATAT$
r=5  SA=5  LCP=0  CATAT$
r=6  SA=4  LCP=0  GCATAT$
r=7  SA=9  LCP=0  T$
r=8  SA=7  LCP=1  TAT$
r=9  SA=1  LCP=3  TATGCATAT$
r=10  SA=3  LCP=1  TGCATAT$
```

What can we read off this table?

- The **largest** LCP value (4, between `ATAT$` and `ATATGCATAT$`) is the length of the **longest repeated
  substring**: `ATAT` occurs at least twice. Any substring that occurs twice is a common prefix of two
  suffixes, and the longest common prefix of any two rows is achieved by some adjacent pair.
- More generally, the LCP of rows `i < j` is the **minimum** of `LCP[i+1..j]`. A run of rows with
  `LCP >= L` is exactly the block of suffixes that share one prefix of length `L`.

In a genome, long repeated substrings are biologically meaningful: duplicated genes, transposable elements
(the ~300-base *Alu* element has about a million copies in the human genome, roughly 10% of its sequence)
and tandem repeats. They are also exactly what makes read mapping ambiguous and assembly hard (next module).

## Kasai's algorithm: O(n)

Comparing neighbours directly costs O(n) per row in the worst case. **Kasai et al. (2001)** compute the
whole array in O(n) with one observation:

> If the suffix starting at `i` shares `h` characters with its predecessor in the suffix array, then the
> suffix starting at `i + 1` shares **at least `h - 1`** characters with its own predecessor.

(Drop the first character of both suffixes: they still agree on `h - 1` characters, and the
predecessor-without-its-first-letter still sorts before suffix `i + 1`, so the true predecessor of `i + 1`
agrees at least as much.)

So process suffixes in **text order** `i = 0, 1, 2, ...`, keep the current match length `h`, decrease it
by one at each step and extend it by direct comparison. `h` goes up at most `2n` times in total, so the
work is linear. We need the inverse of the suffix array, `rank[i]` = the row of suffix `i`.

```cpp run
#include <algorithm>
#include <iostream>
#include <numeric>
#include <string>
#include <string_view>
#include <vector>

std::vector<int> kasai(const std::string& t, const std::vector<int>& sa) {
    int n = static_cast<int>(t.size());
    std::vector<int> rank(n), lcp(n, 0);
    for (int r = 0; r < n; ++r) rank[sa[r]] = r;
    int h = 0;
    for (int i = 0; i < n; ++i) {
        if (rank[i] == 0) { h = 0; continue; }       // no predecessor
        int j = sa[rank[i] - 1];                     // the suffix just before i in sorted order
        while (i + h < n && j + h < n && t[i + h] == t[j + h]) ++h;
        lcp[rank[i]] = h;
        if (h > 0) --h;                              // the next suffix keeps at least h - 1
    }
    return lcp;
}

int main() {
    std::string t = "ATATGCATAT$";
    std::string_view v = t;
    std::vector<int> sa(t.size());
    std::iota(sa.begin(), sa.end(), 0);
    std::sort(sa.begin(), sa.end(), [v](int a, int b) { return v.substr(a) < v.substr(b); });

    std::vector<int> lcp = kasai(t, sa);
    for (int x : lcp) std::cout << x << ' ';
    std::cout << '\n';

    int best = static_cast<int>(std::max_element(lcp.begin(), lcp.end()) - lcp.begin());
    std::cout << "longest repeat: " << t.substr(sa[best], lcp[best]) << '\n';
}
```

```output
0 0 2 4 2 0 0 0 1 3 1
longest repeat: ATAT
```

Because `$` is unique, matches can never run past it, so the `i + h < n` checks are only belts and braces.

## Counting distinct substrings

A substring can be a prefix of several suffixes, but those suffixes always form **one block** of adjacent
rows, so we can count each distinct substring once: in the first row of its block. Row `r` holds the
suffix of length `len = n - SA[r]` (excluding `$`), which has `len` non-empty prefixes; the first
`LCP[r]` of them already appeared in row `r - 1`. So

> number of distinct non-empty substrings of `T` = Σ over rows of `(|T| - SA[r]) - LCP[r]`,

where the `$` row contributes `0 - 0`. For `T = AAA`: suffixes `A`, `AA`, `AAA` with LCPs 0, 1, 2 give
`1 + 1 + 1 = 3` substrings (`A`, `AA`, `AAA`). This is a quick measure of sequence **complexity**:
low-complexity regions like `ATATATAT...` have far fewer distinct substrings than random sequence.

## Two texts at once: generalized suffix arrays

To compare two sequences `A` and `B`, build one suffix array of `A#B$`, where `#` and `$` occur nowhere
else. A row "belongs" to `A` if its suffix starts before the `#`. A substring common to `A` and `B` is a
common prefix of an `A`-suffix and a `B`-suffix, and the longest such prefix is the LCP of some **adjacent
pair of rows from different texts**. Because the separators are unique, no common prefix can cross them.

This is the core of the **longest common substring** problem, solvable in O(n) with a linear-time suffix
array, and a building block of whole-genome aligners such as MUMmer, which anchor alignments of two genomes
on long exact matches.

:::quiz
`LCP` for some text is `0 1 0 2 3 1 0`. What is the length of the longest substring that occurs at least
twice?

- [ ] 1
- [ ] 2
- [x] 3
- [ ] 9

The longest repeated substring is the maximum LCP value. (The sum has no special meaning.)
:::

:::quiz
In Kasai's algorithm, why is it correct to process suffixes in **text order** rather than suffix-array
order?

- [ ] Because the LCP array is stored in text order.
- [x] Because the LCP of suffix `i + 1` with its predecessor is at least the LCP of suffix `i` minus one.
- [ ] Because suffixes in text order are already sorted.
- [ ] It isn't correct; Kasai's algorithm processes rows in sorted order.

That inequality lets `h` carry over from one step to the next, decreasing by at most one, which is what
makes the total work linear. The values are still *stored* by row: `lcp[rank[i]] = h`.
:::

## Exercises

:::exercise LCP array, directly {easy}
Build the suffix array of `T$` and compute the LCP array by comparing adjacent rows character by character.

**Input:** a text `T` (letters `ACGT`, length at most 1000).
**Output:** two lines: the suffix array of `T$`, then the LCP array (`LCP[0] = 0`), each space separated.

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
    std::vector<int> lcp(sa.size(), 0);
    for (std::size_t r = 1; r < sa.size(); ++r) {
        std::size_t a = static_cast<std::size_t>(sa[r - 1]), b = static_cast<std::size_t>(sa[r]), h = 0;
        while (a + h < t.size() && b + h < t.size() && t[a + h] == t[b + h]) ++h;
        lcp[r] = static_cast<int>(h);
    }
    for (std::size_t r = 0; r < sa.size(); ++r) std::cout << (r ? " " : "") << sa[r];
    std::cout << '\n';
    for (std::size_t r = 0; r < lcp.size(); ++r) std::cout << (r ? " " : "") << lcp[r];
    std::cout << '\n';
}
```

```hint
For row `r >= 1`, walk `h` forward while `t[sa[r-1] + h] == t[sa[r] + h]`. Thanks to the unique `$`, the walk
always stops before running off the end, but checking the bounds costs nothing.
```

```stdin
ATATGCATAT
```

```expected
10 8 6 0 2 5 4 9 7 1 3
0 0 2 4 2 0 0 0 1 3 1
```

```stdin
AAAA
```

```expected
4 3 2 1 0
0 0 1 2 3
```

```stdin
G
```

```expected hidden
1 0
0 0
```

```stdin
CAGCAGCAG
```

```expected hidden
9 7 4 1 6 3 0 8 5 2
0 0 2 5 0 3 6 0 1 4
```
:::

:::exercise Longest repeat {medium}
Find the longest substring that occurs at least twice in `T` (occurrences may overlap). Use the suffix
array and the LCP array (Kasai's algorithm or the direct method).

If several different substrings share the maximum length, report the **lexicographically smallest**. (Hint:
in suffix-array order, that's the first row where the maximum LCP appears.)

**Input:** a text `T` (letters `ACGT`, length at most 5000).
**Output:** the repeat and its number of occurrences, separated by a space, e.g. `ATAT 2`. If no character
occurs twice, print `none`.

```cpp starter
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
#include <numeric>
#include <string>
#include <string_view>
#include <vector>

std::vector<int> kasai(const std::string& t, const std::vector<int>& sa) {
    int n = static_cast<int>(t.size());
    std::vector<int> rank(n), lcp(n, 0);
    for (int r = 0; r < n; ++r) rank[sa[r]] = r;
    int h = 0;
    for (int i = 0; i < n; ++i) {
        if (rank[i] == 0) { h = 0; continue; }
        int j = sa[rank[i] - 1];
        while (i + h < n && j + h < n && t[i + h] == t[j + h]) ++h;
        lcp[rank[i]] = h;
        if (h > 0) --h;
    }
    return lcp;
}

int main() {
    std::string t;
    std::cin >> t;
    t += '$';
    std::string_view v = t;
    std::vector<int> sa(t.size());
    std::iota(sa.begin(), sa.end(), 0);
    std::sort(sa.begin(), sa.end(), [v](int a, int b) { return v.substr(a) < v.substr(b); });
    std::vector<int> lcp = kasai(t, sa);

    std::size_t best = 0;
    for (std::size_t r = 1; r < lcp.size(); ++r)
        if (lcp[r] > lcp[best]) best = r;        // strictly greater: keeps the first (smallest) row
    if (lcp[best] == 0) {
        std::cout << "none\n";
        return 0;
    }
    int len = lcp[best];
    std::size_t end = best;
    while (end + 1 < lcp.size() && lcp[end + 1] >= len) ++end;
    std::cout << t.substr(static_cast<std::size_t>(sa[best]), static_cast<std::size_t>(len)) << ' ' << (end - best + 2) << '\n';
}
```

```hint
Row `best` with `LCP[best] = L` means rows `best - 1` and `best` share `L` characters. The block of rows
sharing that prefix continues while `LCP[r] >= L` for the following rows.
```

```hint
The number of occurrences is the number of rows in the block: `(last row) - (best - 1) + 1`.
```

```stdin
ATATGCATAT
```

```expected
ATAT 2
```

```stdin
ACGT
```

```expected
none
```

```stdin
AAAAA
```

```expected hidden
AAAA 2
```

```stdin
TTCAGGCAGGAGGTT
```

```expected hidden
CAGG 2
```
:::

:::exercise Distinct substrings {medium}
Count the distinct non-empty substrings of `T` using the formula Σ `(|T| - SA[r]) - LCP[r]`.

**Input:** a text `T` (letters `ACGT`, length at most 5000).
**Output:** the number of distinct non-empty substrings of `T` (not counting anything containing `$`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string t;
    std::cin >> t;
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
    long long len = static_cast<long long>(t.size());
    t += '$';
    std::string_view v = t;
    int n = static_cast<int>(t.size());
    std::vector<int> sa(n), rank(n), lcp(n, 0);
    std::iota(sa.begin(), sa.end(), 0);
    std::sort(sa.begin(), sa.end(), [v](int a, int b) { return v.substr(a) < v.substr(b); });
    for (int r = 0; r < n; ++r) rank[sa[r]] = r;
    int h = 0;
    for (int i = 0; i < n; ++i) {
        if (rank[i] == 0) { h = 0; continue; }
        int j = sa[rank[i] - 1];
        while (i + h < n && j + h < n && t[i + h] == t[j + h]) ++h;
        lcp[rank[i]] = h;
        if (h > 0) --h;
    }
    long long total = 0;
    for (int r = 0; r < n; ++r) total += (len - sa[r]) - lcp[r];
    std::cout << total << '\n';
}
```

```hint
The `$` row has `SA[r] = |T|`, so it contributes `0`. Every other row `r` contributes the number of its
prefixes that row `r - 1` doesn't already have.
```

```hint
The answer for a string of length 5000 can be about 12.5 million: use `long long`.
```

```stdin
AAA
```

```expected
3
```

```stdin
ACGT
```

```expected
10
```

```stdin
ATATGCATAT
```

```expected hidden
42
```

```stdin
GATTACAGATTACA
```

```expected hidden
74
```
:::

:::exercise Longest common substring of two sequences {hard}
Given two DNA sequences, find their longest common substring using a suffix array of `A#B$` and its LCP array.
Only pairs of adjacent rows that come from **different** sequences count.

If several different substrings share the maximum length, print the **lexicographically smallest**.

**Input:** two lines, `A` and `B` (letters `ACGT`, each of length 1 to 3000).
**Output:** the length of the longest common substring and the substring, separated by a space, e.g.
`4 ACGA`. If the sequences have no letter in common, print `0`.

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
#include <numeric>
#include <string>
#include <string_view>
#include <vector>

int main() {
    std::string a, b;
    std::cin >> a >> b;
    std::string t = a + '#' + b + '$';
    std::string_view v = t;
    int n = static_cast<int>(t.size());
    int na = static_cast<int>(a.size());
    std::vector<int> sa(n), rank(n), lcp(n, 0);
    std::iota(sa.begin(), sa.end(), 0);
    std::sort(sa.begin(), sa.end(), [v](int x, int y) { return v.substr(x) < v.substr(y); });
    for (int r = 0; r < n; ++r) rank[sa[r]] = r;
    int h = 0;
    for (int i = 0; i < n; ++i) {
        if (rank[i] == 0) { h = 0; continue; }
        int j = sa[rank[i] - 1];
        while (i + h < n && j + h < n && t[i + h] == t[j + h]) ++h;
        lcp[rank[i]] = h;
        if (h > 0) --h;
    }
    int bestLen = 0, bestRow = -1;
    for (int r = 1; r < n; ++r) {
        bool fromA1 = sa[r - 1] < na, fromA2 = sa[r] < na;
        if (fromA1 != fromA2 && lcp[r] > bestLen) {
            bestLen = lcp[r];
            bestRow = r;
        }
    }
    if (bestLen == 0) {
        std::cout << "0\n";
        return 0;
    }
    std::cout << bestLen << ' ' << t.substr(static_cast<std::size_t>(sa[bestRow]), static_cast<std::size_t>(bestLen)) << '\n';
}
```

```hint
A suffix of `A#B$` starting at position `p` belongs to `A` if `p < |A|`. The suffixes starting at `#` and
`$` have LCP 0 with everything, so it doesn't matter which side you assign them to.
```

```hint
Scan rows in order and only replace the best when the LCP is **strictly** larger: the first row achieving
the maximum belongs to the lexicographically smallest substring.
```

```stdin
GATTACAGG
TTACAGAT
```

```expected
6 TTACAG
```

```stdin
AAAA
CCCC
```

```expected
0
```

```stdin
ACGTACGT
TACG
```

```expected hidden
4 TACG
```

```stdin
CCAGTA
TTAGCC
```

```expected hidden
2 AG
```

```stdin
A
A
```

```expected hidden
1 A
```
:::
