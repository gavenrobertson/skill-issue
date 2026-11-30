---
title: Local, Fitting and Overlap Alignment
summary: Smith-Waterman local alignment for finding the best matching pieces, and the semi-global family (fitting and overlap alignment) obtained by making some ends of the table free, each with exact traceback rules.
---

## When global is wrong

Global alignment forces every residue of both sequences into the alignment. That's wrong surprisingly
often:

- two proteins share one **domain** (a 100-residue functional unit) but are otherwise unrelated;
- a 150-base **read** comes from somewhere inside a 5-million-base genome;
- two reads **overlap**: the end of one is the beginning of the other (assembly, module 6).

Forcing a global alignment in these cases buries the real signal under penalties for the unrelated
parts. The fix is to make some parts of the alignment **free**. The cleverness is that it takes only tiny
changes to the Needleman–Wunsch table.

## Local alignment: Smith–Waterman

A **local alignment** is the best-scoring alignment between **any substring** of `a` and **any
substring** of `b`. Smith and Waterman (1981) obtained it with two changes:

1. add a fourth option, **0**, to the recurrence: "start a fresh alignment here" instead of carrying a
   negative score;
2. the answer is the **maximum over all cells**, not the corner, because the alignment may end anywhere.

```
S[i][0] = S[0][j] = 0
S[i][j] = max( 0,
               S[i−1][j−1] + s(a[i], b[j]),
               S[i−1][j]   + g,
               S[i][j−1]   + g )
```

The traceback starts at the best cell and stops at the first cell whose value is **0**: that's where
the alignment started. For this to find interesting alignments the scoring must make random matches
negative on average (a mismatch must cost more than a match gains, roughly), otherwise the "local"
alignment grows to cover everything.

> **Tie-breaking for local alignment** (used in the exercises): the alignment ends at the cell with the
> maximum score; if several cells have it, the one with the smallest `i`, then the smallest `j` (the
> first in row-major order). The traceback prefers **diagonal**, then **up**, then **left**, and stops at
> a cell with score 0. If the maximum score is 0, the alignment is empty.

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    const std::string a = "TTTTGATTACAGGGG", b = "CCGATCACACC";
    const int match = 2, mismatch = -3, gap = -4;
    const std::size_t n = a.size(), m = b.size();
    std::vector<std::vector<int>> S(n + 1, std::vector<int>(m + 1, 0));
    auto sub = [&](std::size_t i, std::size_t j) { return a[i - 1] == b[j - 1] ? match : mismatch; };
    int best = 0;
    std::size_t bi = 0, bj = 0;
    for (std::size_t i = 1; i <= n; ++i)
        for (std::size_t j = 1; j <= m; ++j) {
            S[i][j] = std::max({0, S[i - 1][j - 1] + sub(i, j), S[i - 1][j] + gap, S[i][j - 1] + gap});
            if (S[i][j] > best) {   // strict: the first maximum in row-major order wins
                best = S[i][j];
                bi = i;
                bj = j;
            }
        }
    std::string top, bottom;
    std::size_t i = bi, j = bj;
    while (S[i][j] > 0) {
        if (S[i][j] == S[i - 1][j - 1] + sub(i, j)) {
            top += a[--i];
            bottom += b[--j];
        } else if (S[i][j] == S[i - 1][j] + gap) {
            top += a[--i];
            bottom += '-';
        } else {
            top += '-';
            bottom += b[--j];
        }
    }
    std::reverse(top.begin(), top.end());
    std::reverse(bottom.begin(), bottom.end());
    std::cout << "score " << best << '\n'
              << "a[" << i + 1 << ".." << bi << "] " << top << '\n'
              << "b[" << j + 1 << ".." << bj << "] " << bottom << '\n';
}
```

```output
score 9
a[5..11] GATTACA
b[3..9] GATCACA
```

When the traceback stops, `i` and `j` are the 0-based start positions, so the aligned substrings are
`a[i+1..bi]` and `b[j+1..bj]` in 1-based coordinates. Inside the loop, a positive cell never needs the
`i > 0` checks: row 0 and column 0 are all zeros, so the loop stops before reaching them.

## Semi-global alignment: free end gaps

Between global and local sits a family of alignments where **some end gaps are free**. They differ only
in which borders of the table start at 0 instead of `i·g` / `j·g`, and where you read the answer:

| Alignment | Aligns | Free at the start | Answer at |
| --- | --- | --- | --- |
| global | all of `a` with all of `b` | nothing | `S[n][m]` |
| **fitting** | all of `b` with a substring of `a` (a read inside a genome) | column 0 (`S[i][0] = 0`) | max of the **last column** `S[i][m]` |
| **overlap** | a suffix of `a` with a prefix of `b` (overlapping reads) | column 0 (`S[i][0] = 0`) | max of the **last row** `S[n][j]` |
| local | a substring of each | everywhere (the 0 option) | max of all cells |

The traceback runs until it reaches the free border (column 0 for fitting and overlap). No 0 option is
added in the middle of the table, so inside the alignment every column is paid for.

```
fitting: a = GTAGGCTTAAGGTTA, b = TAGATA (match +1, mismatch −1, gap −1)
   a:  GTAGGCTTAAGGTTA
            ↓ aligned part
       TAGGCTTA        free before and after in a
       TAGA--TA        all of b, score 2
```

:::quiz
In Smith–Waterman, why does every cell take the maximum with 0?

- [ ] To avoid integer overflow.
- [x] A negative prefix never helps a local alignment, so it's better to start fresh at the next cell.
- [ ] So that the traceback always reaches `(0, 0)`.
- [ ] To make mismatches cost nothing.

If the best alignment ending at a cell has a negative score, dropping it entirely (score 0) is better
for anything that continues from there. The 0 marks a possible start of the local alignment.
:::

:::quiz
You want to know whether a 100-base read occurs (with a few errors) somewhere inside a 10,000-base
sequence, aligning the whole read. Which alignment do you use?

- [ ] global
- [ ] local
- [x] fitting
- [ ] overlap

The whole read must be aligned (no free ends in the read) but the genome may contribute any substring
(free ends in the genome). Local alignment would also accept just a piece of the read.
:::

## Exercises

:::exercise Local alignment {medium}
Find the best local alignment of two DNA sequences with Smith–Waterman and a linear gap penalty, using
exactly the tie-breaking rule of this lesson: end at the first maximum cell in row-major order (smallest
`i`, then smallest `j`), trace back preferring **diagonal**, then **up**, then **left**, and stop at a
cell with score 0.

**Input:** line 1: `MATCH MISMATCH GAP` (mismatch and gap negative). Lines 2 and 3: the sequences.
**Output:** the score. If it is positive, then also `A_START A_END` and the aligned part of `a`, then
`B_START B_END` and the aligned part of `b`, with 1-based inclusive coordinates, as in

```
score 9
4 10 TACAGG-A
2 9 TATAGGCA
```

i.e. each coordinate line is `START END ALIGNED` separated by single spaces. If the score is 0, print
only `score 0`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int match, mismatch, gap;
    std::string a, b;
    std::cin >> match >> mismatch >> gap >> a >> b;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int match = 1, mismatch = -1, gap = -2;
    std::string a, b;
    std::cin >> match >> mismatch >> gap >> a >> b;
    const std::size_t n = a.size(), m = b.size();
    std::vector<std::vector<int>> S(n + 1, std::vector<int>(m + 1, 0));
    auto sub = [&](std::size_t i, std::size_t j) { return a[i - 1] == b[j - 1] ? match : mismatch; };
    int best = 0;
    std::size_t bi = 0, bj = 0;
    for (std::size_t i = 1; i <= n; ++i)
        for (std::size_t j = 1; j <= m; ++j) {
            S[i][j] = std::max({0, S[i - 1][j - 1] + sub(i, j), S[i - 1][j] + gap, S[i][j - 1] + gap});
            if (S[i][j] > best) {
                best = S[i][j];
                bi = i;
                bj = j;
            }
        }
    std::cout << "score " << best << '\n';
    if (best == 0) return 0;
    std::string top, bottom;
    std::size_t i = bi, j = bj;
    while (S[i][j] > 0) {
        if (S[i][j] == S[i - 1][j - 1] + sub(i, j)) {
            top += a[--i];
            bottom += b[--j];
        } else if (S[i][j] == S[i - 1][j] + gap) {
            top += a[--i];
            bottom += '-';
        } else {
            top += '-';
            bottom += b[--j];
        }
    }
    std::reverse(top.begin(), top.end());
    std::reverse(bottom.begin(), bottom.end());
    std::cout << i + 1 << ' ' << bi << ' ' << top << '\n' << j + 1 << ' ' << bj << ' ' << bottom << '\n';
}
```

```hint
Track the best cell while filling, with a strict `>` so the first maximum in row-major order is kept.
```

```hint
When the traceback loop ends, `i` and `j` are the 0-based positions just before the aligned parts, so the
1-based starts are `i + 1` and `j + 1`.
```

```stdin
2 -3 -4
TTTTGATTACAGGGG
CCGATCACACC
```

```expected
score 9
5 11 GATTACA
3 9 GATCACA
```

```stdin
1 -1 -1
AAAA
TTTT
```

```expected hidden
score 0
```

```stdin
1 -1 -1
ACACACTA
AGCACACA
```

```expected hidden
score 5
1 5 ACACA
4 8 ACACA
```

```stdin
3 -3 -2
GGTTGACTA
TGTTACGG
```

```expected hidden
score 13
2 7 GTTGAC
2 6 GTT-AC
```
:::

:::exercise Overlap alignment {medium}
Find the best alignment between a **suffix** of `a` and a **prefix** of `b`, as an assembler does to
decide whether two reads overlap.

Initialize `S[i][0] = 0` (any suffix of `a` may start the alignment for free) and `S[0][j] = j·gap`
(the prefix of `b` must start at `b`'s first base). Use the plain global recurrence inside. The
alignment ends in the last row at the column `j` with the maximum `S[n][j]`; on a tie, the **largest**
`j` (the longest overlap). Trace back preferring **diagonal**, then **up**, then **left**, until
column 0.

**Input:** line 1: `MATCH MISMATCH GAP`. Lines 2 and 3: `a` and `b`.
**Output:** the score, then the aligned suffix of `a` and the aligned prefix of `b` (gaps as `-`). If
the best alignment is empty (`j = 0`), print the score and two empty lines.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int match, mismatch, gap;
    std::string a, b;
    std::cin >> match >> mismatch >> gap >> a >> b;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int match = 1, mismatch = -2, gap = -2;
    std::string a, b;
    std::cin >> match >> mismatch >> gap >> a >> b;
    const std::size_t n = a.size(), m = b.size();
    std::vector<std::vector<int>> S(n + 1, std::vector<int>(m + 1, 0));
    for (std::size_t j = 0; j <= m; ++j) S[0][j] = static_cast<int>(j) * gap;
    auto sub = [&](std::size_t i, std::size_t j) { return a[i - 1] == b[j - 1] ? match : mismatch; };
    for (std::size_t i = 1; i <= n; ++i)
        for (std::size_t j = 1; j <= m; ++j)
            S[i][j] = std::max({S[i - 1][j - 1] + sub(i, j), S[i - 1][j] + gap, S[i][j - 1] + gap});

    std::size_t bj = 0;
    for (std::size_t j = 1; j <= m; ++j)
        if (S[n][j] >= S[n][bj]) bj = j;   // >=: the largest j wins ties
    std::string top, bottom;
    std::size_t i = n, j = bj;
    while (j > 0) {
        if (i > 0 && S[i][j] == S[i - 1][j - 1] + sub(i, j)) {
            top += a[--i];
            bottom += b[--j];
        } else if (i > 0 && S[i][j] == S[i - 1][j] + gap) {
            top += a[--i];
            bottom += '-';
        } else {
            top += '-';
            bottom += b[--j];
        }
    }
    std::reverse(top.begin(), top.end());
    std::reverse(bottom.begin(), bottom.end());
    std::cout << S[n][bj] << '\n' << top << '\n' << bottom << '\n';
}
```

```hint
Only two things differ from global alignment: column 0 is all zeros, and the end cell is the best one in
the last row. The traceback stops as soon as `j` reaches 0, wherever `i` is.
```

```hint
In row 0 the only possible move is left, so guard the diagonal and up moves with `i > 0`.
```

```stdin
1 -2 -2
PAWHEAE
HEAGAWGHEE
```

```expected
1
HEAE
HEAG
```

```stdin
1 -1 -2
ACGTTTGCA
TTGCAGGAC
```

```expected hidden
5
TTGCA
TTGCA
```

```stdin
1 -5 -5
AAAA
CCCC
```

```expected hidden
0
```
:::

:::exercise Fitting alignment {hard}
Align **all** of a short sequence `b` (a read) against the best-matching **substring** of a long
sequence `a` (a genome).

Initialize `S[i][0] = 0` for every `i` (the read may start anywhere in `a`) and `S[0][j] = j·gap`. Use
the global recurrence inside. The alignment ends in the **last column** at the row `i` with the maximum
`S[i][m]`; on a tie, the **smallest** `i`. Trace back preferring **diagonal**, then **up** (a base of
`a` against a gap), then **left** (a gap against a base of `b`), until column 0.

**Input:** line 1: `MATCH MISMATCH GAP`. Line 2: `a`. Line 3: `b` (non-empty).
**Output:**

```
SCORE
A_START A_END
ALIGNED_A
ALIGNED_B
```

where `A_START A_END` are the 1-based inclusive coordinates of the aligned substring of `a`. If that
substring is empty (every base of `b` is aligned against a gap), print `0 0` for the coordinates;
`ALIGNED_A` then consists of dashes only.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int match, mismatch, gap;
    std::string a, b;
    std::cin >> match >> mismatch >> gap >> a >> b;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int match = 1, mismatch = -1, gap = -1;
    std::string a, b;
    std::cin >> match >> mismatch >> gap >> a >> b;
    const std::size_t n = a.size(), m = b.size();
    std::vector<std::vector<int>> S(n + 1, std::vector<int>(m + 1, 0));
    for (std::size_t j = 0; j <= m; ++j) S[0][j] = static_cast<int>(j) * gap;
    auto sub = [&](std::size_t i, std::size_t j) { return a[i - 1] == b[j - 1] ? match : mismatch; };
    for (std::size_t i = 1; i <= n; ++i)
        for (std::size_t j = 1; j <= m; ++j)
            S[i][j] = std::max({S[i - 1][j - 1] + sub(i, j), S[i - 1][j] + gap, S[i][j - 1] + gap});

    std::size_t bi = 0;
    for (std::size_t i = 1; i <= n; ++i)
        if (S[i][m] > S[bi][m]) bi = i;   // strict: the smallest i wins ties
    std::string top, bottom;
    std::size_t i = bi, j = m;
    while (j > 0) {
        if (i > 0 && S[i][j] == S[i - 1][j - 1] + sub(i, j)) {
            top += a[--i];
            bottom += b[--j];
        } else if (i > 0 && S[i][j] == S[i - 1][j] + gap) {
            top += a[--i];
            bottom += '-';
        } else {
            top += '-';
            bottom += b[--j];
        }
    }
    std::reverse(top.begin(), top.end());
    std::reverse(bottom.begin(), bottom.end());
    std::cout << S[bi][m] << '\n';
    if (bi == i) std::cout << "0 0\n";
    else std::cout << i + 1 << ' ' << bi << '\n';
    std::cout << top << '\n' << bottom << '\n';
}
```

```hint
The aligned substring of `a` is `a[i+1 .. bi]` (1-based), where `bi` is the end row and `i` the row where
the traceback reached column 0.
```

```hint
Ties matter twice: in choosing the end row (smallest `i`) and at every traceback step (diagonal, up,
left). Implement both literally.
```

```stdin
1 -1 -1
GTAGGCTTAAGGTTA
TAGATA
```

```expected
2
2 9
TAGGCTTA
TA-G-ATA
```

```stdin
2 -3 -2
CCCCACGTTACGTCCCC
ACGTACGT
```

```expected hidden
14
5 13
ACGTTACGT
ACG-TACGT
```

```stdin
1 -1 -1
GGGGG
ACGT
```

```expected hidden
-2
1 1
--G-
ACGT
```

```stdin
1 -1 -1
AAATTTAAA
TT
```

```expected hidden
2
4 5
TT
TT
```

```stdin
1 -2 -1
CCCC
AAA
```

```expected hidden
-3
0 0
---
AAA
```
:::
