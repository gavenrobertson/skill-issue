---
title: Hamming Distance, Edit Distance and Dynamic Programming
summary: Measuring how different two sequences are, from Hamming distance to the Levenshtein edit distance, the dynamic-programming table that computes it, two-row memory, and the longest common subsequence.
---

## Why align?

Sequences change by substitutions, insertions and deletions (module 1). To compare a gene in two
species, map a read to a genome, or find a protein's relatives, we must decide **which positions
correspond**. Writing one sequence above the other with gaps (`-`) inserted so that corresponding
positions line up is an **alignment**:

```
GATTACA-
GA-TACAT
```

There are astronomically many ways to insert gaps, so we need two things: a **score** that says how
good an alignment is, and an **algorithm** that finds the best one without trying them all. That
algorithm, **dynamic programming**, is the subject of this module.

## Hamming distance

For two sequences of the **same length**, the simplest measure is the Hamming distance: the number of
positions where they differ. It's the right measure when only substitutions can happen (comparing two
reads that start at the same position, or barcodes).

```cpp run
#include <iostream>
#include <string_view>

std::size_t hamming(std::string_view a, std::string_view b) {
    std::size_t d = 0;
    for (std::size_t i = 0; i < a.size(); ++i) d += a[i] != b[i];
    return d;
}

int main() {
    std::cout << hamming("GAGCCTACTAACGGGAT", "CATCGTAATGACGGCCT") << '\n';
    std::cout << hamming("ACGTACGT", "CGTACGTA") << '\n';   // one shift: almost everything differs
}
```

```output
7
8
```

The second line shows its weakness: `CGTACGTA` is `ACGTACGT` with the first base deleted and a base
added at the end, two edits, but every position is shifted, so the Hamming distance is huge.

## Edit distance

The **edit distance** (Levenshtein distance) is the minimum number of single-base **substitutions,
insertions and deletions** that turn one sequence into the other. For `ACGTACGT` and `CGTACGTA` it is
2. Every alignment corresponds to a list of edits (a column with two different bases is a substitution,
a column with a gap is an insertion or deletion), so the edit distance is also the cost of the best
alignment when every non-matching column costs 1.

### The recurrence

Let `D[i][j]` be the edit distance between the first `i` characters of `a` and the first `j` characters
of `b`. Look at the **last column** of an optimal alignment of those prefixes. It can only be one of
three things:

| last column | meaning | cost |
| --- | --- | --- |
| `a[i]` over `b[j]` | match or substitution | `D[i−1][j−1] + (a[i] ≠ b[j])` |
| `a[i]` over `-` | `a[i]` deleted | `D[i−1][j] + 1` |
| `-` over `b[j]` | `b[j]` inserted | `D[i][j−1] + 1` |

so `D[i][j]` is the minimum of the three, with `D[i][0] = i` and `D[0][j] = j` (aligning a prefix with
nothing costs one edit per character). Each cell depends only on its left, upper and upper-left
neighbors, so filling the table row by row computes every cell once: **O(n·m)** time instead of an
exponential search. That's dynamic programming: solve every subproblem once, in an order where the
subproblems you need are already solved.

```cpp run
#include <algorithm>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

int main() {
    const std::string a = "GATTACA", b = "GCATGCU";
    const std::size_t n = a.size(), m = b.size();
    std::vector<std::vector<int>> D(n + 1, std::vector<int>(m + 1));
    for (std::size_t i = 0; i <= n; ++i) D[i][0] = static_cast<int>(i);
    for (std::size_t j = 0; j <= m; ++j) D[0][j] = static_cast<int>(j);
    for (std::size_t i = 1; i <= n; ++i)
        for (std::size_t j = 1; j <= m; ++j)
            D[i][j] = std::min({D[i - 1][j - 1] + (a[i - 1] != b[j - 1]), D[i - 1][j] + 1, D[i][j - 1] + 1});

    std::cout << "     -";
    for (char c : b) std::cout << std::setw(3) << c;
    std::cout << '\n';
    for (std::size_t i = 0; i <= n; ++i) {
        std::cout << std::setw(3) << (i ? a[i - 1] : '-');
        for (std::size_t j = 0; j <= m; ++j) std::cout << std::setw(3) << D[i][j];
        std::cout << '\n';
    }
    std::cout << "edit distance " << D[n][m] << '\n';
}
```

```output
     -  G  C  A  T  G  C  U
  -  0  1  2  3  4  5  6  7
  G  1  0  1  2  3  4  5  6
  A  2  1  1  1  2  3  4  5
  T  3  2  2  2  1  2  3  4
  T  4  3  3  3  2  2  3  4
  A  5  4  4  3  3  3  3  4
  C  6  5  4  4  4  4  3  4
  A  7  6  5  4  5  5  4  4
edit distance 4
```

> **Pitfall:** The table has `n + 1` rows and `m + 1` columns, and row `i` describes the prefix of length
> `i`, whose last character is `a[i − 1]`. Mixing up the 1-based table and the 0-based strings is the
> classic off-by-one in every alignment program.

### Two rows are enough

To compute row `i` you only need row `i − 1`. If you only want the distance (not the alignment), keep two
rows and swap them: memory drops from O(n·m) to O(m). For two 100,000-base sequences that's the
difference between 40 GB and 800 KB. (Recovering the alignment itself in linear space is possible too,
with Hirschberg's algorithm in lesson 5.)

```cpp
std::vector<int> prev(m + 1), cur(m + 1);
for (std::size_t j = 0; j <= m; ++j) prev[j] = static_cast<int>(j);
for (std::size_t i = 1; i <= n; ++i) {
    cur[0] = static_cast<int>(i);
    for (std::size_t j = 1; j <= m; ++j)
        cur[j] = std::min({prev[j - 1] + (a[i - 1] != b[j - 1]), prev[j] + 1, cur[j - 1] + 1});
    std::swap(prev, cur);
}
// the distance is prev[m]
```

## Traceback: recovering the alignment

The table tells you the cost; the alignment is recovered by walking **back** from `D[n][m]` to
`D[0][0]`: at each cell, move to a neighbor whose value explains the current one (diagonal if
`D[i−1][j−1] + cost` equals `D[i][j]`, and so on), emitting one alignment column per step, then reverse
the columns. Several neighbors can explain a cell, which means several optimal alignments exist; a
program must pick one by a fixed **tie-breaking rule**, such as "diagonal first, then up, then left".
That rule is part of the specification of every exercise in this module.

## Longest common subsequence

A close relative: the **longest common subsequence (LCS)** of two strings is the longest string that
can be obtained from both by deleting characters (not necessarily contiguous). `AACCTTGG` and `ACACTGTGA`
have an LCS of length 6, for example `AACTTG` (`AACTGG` is another one). It's an alignment that scores 1 per match and 0 for
everything else, with mismatches forbidden:

```
L[i][j] = L[i−1][j−1] + 1                   if a[i] == b[j]
L[i][j] = max(L[i−1][j], L[i][j−1])         otherwise
```

:::quiz
What is the edit distance between `KITTEN` and `SITTING`?

- [ ] 2
- [x] 3
- [ ] 4
- [ ] 7

Substitute K→S, substitute E→I, insert G: three edits, and no two edits suffice (the lengths differ by
one, so at least one insertion, and K/S and E/I both differ).
:::

:::quiz
Filling the edit-distance table for sequences of lengths `n` and `m`, which cells does `D[i][j]` depend on?

- [ ] Only `D[i−1][j−1]`
- [x] `D[i−1][j−1]`, `D[i−1][j]` and `D[i][j−1]`
- [ ] All cells in row `i − 1`
- [ ] All cells above and to the left

Each cell considers the three possible last columns of the alignment. That local dependency is what
lets you fill the table in row order, or keep only two rows.
:::

## Exercises

:::exercise Hamming distance {easy}
Compute the Hamming distance of pairs of equal-length sequences.

**Input:** pairs of lines: two sequences of equal length per pair.
**Output:** one line per pair with the Hamming distance.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string a, b;
    while (std::cin >> a >> b) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string a, b;
    while (std::cin >> a >> b) {
        std::size_t d = 0;
        for (std::size_t i = 0; i < a.size() && i < b.size(); ++i) d += a[i] != b[i];
        std::cout << d << '\n';
    }
}
```

```hint
`d += a[i] != b[i];` adds 1 exactly when the characters differ (a `bool` converts to 0 or 1).
```

```stdin
GAGCCTACTAACGGGAT
CATCGTAATGACGGCCT
AAAA
AAAA
```

```expected
7
0
```

```stdin
ACGT
TGCA
G
C
```

```expected hidden
4
1
```
:::

:::exercise Edit distance {medium}
Compute the edit distance (minimum number of substitutions, insertions and deletions) between two
strings. Use only two rows of the table.

**Input:** two strings, one per line. Either may be empty (an empty line).
**Output:** the edit distance.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string a, b;
    std::getline(std::cin, a);
    std::getline(std::cin, b);
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string a, b;
    std::getline(std::cin, a);
    std::getline(std::cin, b);
    const std::size_t n = a.size(), m = b.size();
    std::vector<std::size_t> prev(m + 1), cur(m + 1);
    for (std::size_t j = 0; j <= m; ++j) prev[j] = j;
    for (std::size_t i = 1; i <= n; ++i) {
        cur[0] = i;
        for (std::size_t j = 1; j <= m; ++j)
            cur[j] = std::min({prev[j - 1] + (a[i - 1] != b[j - 1] ? 1 : 0), prev[j] + 1, cur[j - 1] + 1});
        std::swap(prev, cur);
    }
    std::cout << prev[m] << '\n';
}
```

```hint
Initialize `prev[j] = j` (aligning `j` characters of `b` with nothing). At the start of row `i`, set
`cur[0] = i`.
```

```hint
After the loop the last computed row is in `prev`, because you swap at the end of every row.
```

```stdin
PLEASANTLY
MEANLY
```

```expected
5
```

```stdin
KITTEN
SITTING
```

```expected hidden
3
```

```stdin

ACGT
```

```expected hidden
4
```

```stdin
ACGTACGT
CGTACGTA
```

```expected hidden
2
```
:::

:::exercise Longest common subsequence {medium}
Find a longest common subsequence of two strings.

Fill the LCS table `L` as in the lesson. Then trace back from `(n, m)` with this exact rule, so the
answer is unique: at cell `(i, j)` with `i > 0` and `j > 0`, if `a[i] == b[j]` (1-based), emit that
character and go to `(i−1, j−1)`; otherwise go **up** to `(i−1, j)` if `L[i−1][j] >= L[i][j−1]`, else
**left** to `(i, j−1)`. Stop when `i` or `j` is 0. The emitted characters, reversed, form the LCS.

**Input:** two strings, one per line.
**Output:** the length of the LCS on line 1 and the LCS on line 2 (an empty line if the length is 0).

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string a, b;
    std::getline(std::cin, a);
    std::getline(std::cin, b);
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string a, b;
    std::getline(std::cin, a);
    std::getline(std::cin, b);
    const std::size_t n = a.size(), m = b.size();
    std::vector<std::vector<int>> L(n + 1, std::vector<int>(m + 1, 0));
    for (std::size_t i = 1; i <= n; ++i)
        for (std::size_t j = 1; j <= m; ++j)
            L[i][j] = a[i - 1] == b[j - 1] ? L[i - 1][j - 1] + 1 : std::max(L[i - 1][j], L[i][j - 1]);

    std::string lcs;
    std::size_t i = n, j = m;
    while (i > 0 && j > 0) {
        if (a[i - 1] == b[j - 1]) {
            lcs += a[i - 1];
            --i;
            --j;
        } else if (L[i - 1][j] >= L[i][j - 1]) {
            --i;
        } else {
            --j;
        }
    }
    std::reverse(lcs.begin(), lcs.end());
    std::cout << L[n][m] << '\n' << lcs << '\n';
}
```

```hint
The traceback builds the LCS from its last character to its first, so reverse it at the end.
```

```stdin
AACCTTGG
ACACTGTGA
```

```expected
6
AACTTG
```

```stdin
ABCBDAB
BDCABA
```

```expected hidden
4
BCBA
```

```stdin
AAAA
TTTT
```

```expected hidden
0
```
:::
