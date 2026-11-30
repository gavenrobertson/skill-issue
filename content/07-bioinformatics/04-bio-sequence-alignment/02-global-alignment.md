---
title: Global Alignment (Needleman-Wunsch)
summary: Scoring alignments with matches, mismatches and gaps, the Needleman-Wunsch algorithm, traceback with a precise tie-breaking rule, printing alignments, and substitution matrices like BLOSUM62 and PAM for proteins.
---

## From distance to score

Edit distance treats every difference the same. Biology doesn't: in DNA a gap is rarer than a
substitution, and in proteins replacing a leucine with an isoleucine (both oily, similar shape) is
harmless while replacing it with a proline can wreck a structure. So alignment algorithms **maximize a
score** instead of minimizing a count:

- each column with two characters scores `s(x, y)`: positive for a match or a similar residue,
  negative for a dissimilar one;
- each column with a gap scores a **gap penalty** `g` (negative). In this lesson every gap column
  costs the same (a *linear* gap penalty); lesson 4 makes long gaps cheaper per column.

```
G A T T A C A -        scoring: match +1, mismatch -1, gap -2
G A - T A C A T
+1+1-2+1+1+1+1-2   =  2
```

A **global** alignment aligns the two sequences end to end. It's the right choice for sequences that
are related along their whole length, such as the same gene in two species.

## Needleman–Wunsch

The algorithm (Needleman and Wunsch, 1970) is the edit-distance table with `max` instead of `min`:

```
S[0][0] = 0,   S[i][0] = i·g,   S[0][j] = j·g
S[i][j] = max( S[i−1][j−1] + s(a[i], b[j]),     diagonal: a[i] aligned with b[j]
               S[i−1][j]   + g,                 up:       a[i] aligned with a gap
               S[i][j−1]   + g )                left:     a gap aligned with b[j]
```

The optimal score is `S[n][m]`. Think of the table as a grid graph: every alignment is a path from the
top-left to the bottom-right corner using diagonal, down and right steps, and the algorithm finds the
heaviest path.

## Traceback and ties

To recover an alignment, start at `(n, m)` and repeatedly step to a predecessor that produced the
current value. When several do, the alignments are equally good and you must choose. Throughout this
module the rule is:

> **Tie-breaking:** prefer **diagonal**, then **up** (`a[i]` against a gap), then **left** (a gap
> against `b[j]`). On the top row only left moves are possible, on the left column only up moves.

Each step emits one column; the columns come out from last to first, so reverse them at the end.

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

struct Alignment {
    int score;
    std::string top, bottom;
};

Alignment global_align(const std::string& a, const std::string& b, int match, int mismatch, int gap) {
    const std::size_t n = a.size(), m = b.size();
    std::vector<std::vector<int>> S(n + 1, std::vector<int>(m + 1));
    for (std::size_t i = 0; i <= n; ++i) S[i][0] = static_cast<int>(i) * gap;
    for (std::size_t j = 0; j <= m; ++j) S[0][j] = static_cast<int>(j) * gap;
    auto sub = [&](std::size_t i, std::size_t j) { return a[i - 1] == b[j - 1] ? match : mismatch; };
    for (std::size_t i = 1; i <= n; ++i)
        for (std::size_t j = 1; j <= m; ++j)
            S[i][j] = std::max({S[i - 1][j - 1] + sub(i, j), S[i - 1][j] + gap, S[i][j - 1] + gap});

    Alignment out{S[n][m], "", ""};
    std::size_t i = n, j = m;
    while (i > 0 || j > 0) {
        if (i > 0 && j > 0 && S[i][j] == S[i - 1][j - 1] + sub(i, j)) {   // diagonal first
            out.top += a[--i];
            out.bottom += b[--j];
        } else if (i > 0 && S[i][j] == S[i - 1][j] + gap) {                // then up
            out.top += a[--i];
            out.bottom += '-';
        } else {                                                           // then left
            out.top += '-';
            out.bottom += b[--j];
        }
    }
    std::reverse(out.top.begin(), out.top.end());
    std::reverse(out.bottom.begin(), out.bottom.end());
    return out;
}

int main() {
    Alignment al = global_align("GATTACA", "GATACAT", 1, -1, -2);
    std::string mid;
    for (std::size_t k = 0; k < al.top.size(); ++k) mid += al.top[k] == al.bottom[k] ? '|' : ' ';
    std::cout << "score " << al.score << '\n' << al.top << '\n' << mid << '\n' << al.bottom << '\n';
}
```

```output
score 2
GATTACA-
|| ||||
GA-TACAT
```

> **Pitfall:** In the traceback, check `i > 0` and `j > 0` **before** reading `S[i − 1][...]` or
> `S[...][j − 1]`. With `std::size_t` indices, `0 − 1` wraps around to a huge number and the access is
> far out of bounds.

The table takes O(n·m) time and memory. For two 10,000-residue proteins that's 10⁸ cells, fine; for two
bacterial genomes it is not, which is what the last lesson of this module is about.

## Substitution matrices for proteins

For proteins the score `s(x, y)` comes from a 20 × 20 **substitution matrix** estimated from real
alignments. Its entries are **log-odds** scores: roughly

```
s(x, y) = λ · log( q(x, y) / (p(x) · p(y)) )
```

where `q(x, y)` is how often `x` and `y` are aligned in true alignments of related proteins and
`p(x)p(y)` how often they would be paired by chance. Positive means "aligned more often than chance":
evidence of relatedness. Summing log-odds over columns is the logarithm of a likelihood ratio, which is
why adding up scores is statistically meaningful.

- **PAM** matrices (Dayhoff, 1978) were built from alignments of very close proteins and extrapolated:
  PAM1 corresponds to 1% of positions changed, PAM250 to much more distant relatives. A higher PAM
  number is for more **distant** sequences.
- **BLOSUM** matrices (Henikoff and Henikoff, 1992) were counted directly from conserved blocks of
  distantly related proteins, clustering sequences above X% identity. BLOSUM62 (X = 62%) is the default
  of BLASTP. A higher BLOSUM number is for more **similar** sequences.

**BLOSUM62:**

```
   A  R  N  D  C  Q  E  G  H  I  L  K  M  F  P  S  T  W  Y  V
A  4 -1 -2 -2  0 -1 -1  0 -2 -1 -1 -1 -1 -2 -1  1  0 -3 -2  0
R -1  5  0 -2 -3  1  0 -2  0 -3 -2  2 -1 -3 -2 -1 -1 -3 -2 -3
N -2  0  6  1 -3  0  0  0  1 -3 -3  0 -2 -3 -2  1  0 -4 -2 -3
D -2 -2  1  6 -3  0  2 -1 -1 -3 -4 -1 -3 -3 -1  0 -1 -4 -3 -3
C  0 -3 -3 -3  9 -3 -4 -3 -3 -1 -1 -3 -1 -2 -3 -1 -1 -2 -2 -1
Q -1  1  0  0 -3  5  2 -2  0 -3 -2  1  0 -3 -1  0 -1 -2 -1 -2
E -1  0  0  2 -4  2  5 -2  0 -3 -3  1 -2 -3 -1  0 -1 -3 -2 -2
G  0 -2  0 -1 -3 -2 -2  6 -2 -4 -4 -2 -3 -3 -2  0 -2 -2 -3 -3
H -2  0  1 -1 -3  0  0 -2  8 -3 -3 -1 -2 -1 -2 -1 -2 -2  2 -3
I -1 -3 -3 -3 -1 -3 -3 -4 -3  4  2 -3  1  0 -3 -2 -1 -3 -1  3
L -1 -2 -3 -4 -1 -2 -3 -4 -3  2  4 -2  2  0 -3 -2 -1 -2 -1  1
K -1  2  0 -1 -3  1  1 -2 -1 -3 -2  5 -1 -3 -1  0 -1 -3 -2 -2
M -1 -1 -2 -3 -1  0 -2 -3 -2  1  2 -1  5  0 -2 -1 -1 -1 -1  1
F -2 -3 -3 -3 -2 -3 -3 -3 -1  0  0 -3  0  6 -4 -2 -2  1  3 -1
P -1 -2 -2 -1 -3 -1 -1 -2 -2 -3 -3 -1 -2 -4  7 -1 -1 -4 -3 -2
S  1 -1  1  0 -1  0  0  0 -1 -2 -2  0 -1 -2 -1  4  1 -3 -2 -2
T  0 -1  0 -1 -1 -1 -1 -2 -2 -1 -1 -1 -1 -2 -1  1  5 -2 -2  0
W -3 -3 -4 -4 -2 -2 -3 -2 -2 -3 -2 -3 -1  1 -4 -3 -2 11  2 -3
Y -2 -2 -2 -3 -2 -1 -2 -3  2 -1 -1 -2 -1  3 -3 -2 -2  2  7 -1
V  0 -3 -3 -3 -1 -2 -2 -3 -3  3  1 -2  1 -1 -2 -2  0 -3 -1  4
```

Notice the diagonal: rare amino acids that are hard to substitute score high when conserved (W 11,
C 9), common ones less (A 4). Similar pairs such as I/V (3), D/E (2), F/Y (3) and K/R (2) are positive.
In code, store the matrix as a `constexpr int[20][20]` with the alphabet in the same order and map each
letter to its index (with a 256-entry table if speed matters).

:::quiz
With match +1, mismatch −1 and gap −2, what is the score of this alignment?

```
ACG-T
A-GCT
```

- [ ] 1
- [x] −1
- [ ] 3
- [ ] −3

Columns: A/A +1, C/− −2, G/G +1, −/C −2, T/T +1. Total −1. (Aligning `ACGT` with `AGCT` without gaps
scores 1 − 1 − 1 + 1 = 0, which is better.)
:::

:::quiz
You are aligning two proteins that you expect to be distant relatives. Which matrix is more
appropriate?

- [x] BLOSUM45 rather than BLOSUM80
- [ ] PAM30 rather than PAM250
- [ ] BLOSUM80 rather than BLOSUM45
- [ ] It doesn't matter.

For BLOSUM, lower numbers are built from more divergent blocks; for PAM, higher numbers model more
evolutionary distance. So distant relatives call for BLOSUM45 or PAM250, close ones for BLOSUM80 or
PAM30.
:::

## Exercises

:::exercise Global alignment score {easy}
Compute the global alignment score of two DNA sequences with a linear gap penalty.

**Input:** line 1: `MATCH MISMATCH GAP` (for example `1 -1 -2`; mismatch and gap are negative). Lines 2
and 3: the sequences (either may be empty).
**Output:** the optimal score.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int match, mismatch, gap;
    std::cin >> match >> mismatch >> gap;
    std::string a, b, rest;
    std::getline(std::cin, rest);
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
    int match = 1, mismatch = -1, gap = -2;
    std::cin >> match >> mismatch >> gap;
    std::string a, b, rest;
    std::getline(std::cin, rest);
    std::getline(std::cin, a);
    std::getline(std::cin, b);
    const std::size_t n = a.size(), m = b.size();
    std::vector<long long> prev(m + 1), cur(m + 1);
    for (std::size_t j = 0; j <= m; ++j) prev[j] = static_cast<long long>(j) * gap;
    for (std::size_t i = 1; i <= n; ++i) {
        cur[0] = static_cast<long long>(i) * gap;
        for (std::size_t j = 1; j <= m; ++j)
            cur[j] = std::max({prev[j - 1] + (a[i - 1] == b[j - 1] ? match : mismatch), prev[j] + gap, cur[j - 1] + gap});
        std::swap(prev, cur);
    }
    std::cout << prev[m] << '\n';
}
```

```hint
This is the two-row edit distance loop with `max`, a score per column and `i·gap`/`j·gap` borders.
```

```stdin
1 -1 -2
GATTACA
GATACAT
```

```expected
2
```

```stdin
2 -3 -1
ACGTACGT
ACGACGTT
```

```expected hidden
12
```

```stdin
1 -1 -2

ACG
```

```expected hidden
-6
```
:::

:::exercise Global alignment with traceback {medium}
Find an optimal global alignment of two DNA sequences and print it.

Use Needleman–Wunsch with a linear gap penalty and trace back from `(n, m)` with the module's
tie-breaking rule: prefer **diagonal**, then **up** (a base of the first sequence against a gap), then
**left** (a gap against a base of the second sequence).

**Input:** line 1: `MATCH MISMATCH GAP`. Lines 2 and 3: the sequences.
**Output:** the score, then the aligned first sequence and the aligned second sequence (gaps as `-`).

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
    std::vector<std::vector<int>> S(n + 1, std::vector<int>(m + 1));
    for (std::size_t i = 0; i <= n; ++i) S[i][0] = static_cast<int>(i) * gap;
    for (std::size_t j = 0; j <= m; ++j) S[0][j] = static_cast<int>(j) * gap;
    auto sub = [&](std::size_t i, std::size_t j) { return a[i - 1] == b[j - 1] ? match : mismatch; };
    for (std::size_t i = 1; i <= n; ++i)
        for (std::size_t j = 1; j <= m; ++j)
            S[i][j] = std::max({S[i - 1][j - 1] + sub(i, j), S[i - 1][j] + gap, S[i][j - 1] + gap});

    std::string top, bottom;
    std::size_t i = n, j = m;
    while (i > 0 || j > 0) {
        if (i > 0 && j > 0 && S[i][j] == S[i - 1][j - 1] + sub(i, j)) {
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
    std::cout << S[n][m] << '\n' << top << '\n' << bottom << '\n';
}
```

```hint
Keep the whole table this time: the traceback needs every cell. Recompute the diagonal score during the
traceback instead of storing arrows.
```

```hint
The loop runs while `i > 0 || j > 0`. Test the diagonal only when both are positive, and the up move only
when `i > 0`.
```

```stdin
1 -1 -2
GATTACA
GATACAT
```

```expected
2
GATTACA-
GA-TACAT
```

```stdin
1 -1 -1
AAAA
AA
```

```expected hidden
0
AAAA
--AA
```

```stdin
2 -1 -2
ACGT
TGCA
```

```expected hidden
-4
ACGT
TGCA
```

```stdin
1 -2 -1
CCC
GGGCCCGGG
```

```expected hidden
-3
---CCC---
GGGCCCGGG
```
:::

:::exercise Protein alignment with BLOSUM62 {medium}
Globally align two proteins using BLOSUM62 for every pair of residues and a linear gap penalty
(`indel` is given as a positive number and subtracted per gap column). The matrix is in the starter
code.

Trace back with the module's rule: **diagonal**, then **up** (a residue of the first protein against a
gap), then **left**.

**Input:** line 1: the indel penalty. Lines 2 and 3: the two proteins (uppercase one-letter codes from
`ARNDCQEGHILKMFPSTWYV`).
**Output:** the score, then the two aligned proteins.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

// BLOSUM62 (Henikoff & Henikoff, 1992). Rows and columns are in the order of AMINO.
constexpr const char* AMINO = "ARNDCQEGHILKMFPSTWYV";
constexpr int BLOSUM62[20][20] = {
    { 4, -1, -2, -2,  0, -1, -1,  0, -2, -1, -1, -1, -1, -2, -1,  1,  0, -3, -2,  0},  // A
    {-1,  5,  0, -2, -3,  1,  0, -2,  0, -3, -2,  2, -1, -3, -2, -1, -1, -3, -2, -3},  // R
    {-2,  0,  6,  1, -3,  0,  0,  0,  1, -3, -3,  0, -2, -3, -2,  1,  0, -4, -2, -3},  // N
    {-2, -2,  1,  6, -3,  0,  2, -1, -1, -3, -4, -1, -3, -3, -1,  0, -1, -4, -3, -3},  // D
    { 0, -3, -3, -3,  9, -3, -4, -3, -3, -1, -1, -3, -1, -2, -3, -1, -1, -2, -2, -1},  // C
    {-1,  1,  0,  0, -3,  5,  2, -2,  0, -3, -2,  1,  0, -3, -1,  0, -1, -2, -1, -2},  // Q
    {-1,  0,  0,  2, -4,  2,  5, -2,  0, -3, -3,  1, -2, -3, -1,  0, -1, -3, -2, -2},  // E
    { 0, -2,  0, -1, -3, -2, -2,  6, -2, -4, -4, -2, -3, -3, -2,  0, -2, -2, -3, -3},  // G
    {-2,  0,  1, -1, -3,  0,  0, -2,  8, -3, -3, -1, -2, -1, -2, -1, -2, -2,  2, -3},  // H
    {-1, -3, -3, -3, -1, -3, -3, -4, -3,  4,  2, -3,  1,  0, -3, -2, -1, -3, -1,  3},  // I
    {-1, -2, -3, -4, -1, -2, -3, -4, -3,  2,  4, -2,  2,  0, -3, -2, -1, -2, -1,  1},  // L
    {-1,  2,  0, -1, -3,  1,  1, -2, -1, -3, -2,  5, -1, -3, -1,  0, -1, -3, -2, -2},  // K
    {-1, -1, -2, -3, -1,  0, -2, -3, -2,  1,  2, -1,  5,  0, -2, -1, -1, -1, -1,  1},  // M
    {-2, -3, -3, -3, -2, -3, -3, -3, -1,  0,  0, -3,  0,  6, -4, -2, -2,  1,  3, -1},  // F
    {-1, -2, -2, -1, -3, -1, -1, -2, -2, -3, -3, -1, -2, -4,  7, -1, -1, -4, -3, -2},  // P
    { 1, -1,  1,  0, -1,  0,  0,  0, -1, -2, -2,  0, -1, -2, -1,  4,  1, -3, -2, -2},  // S
    { 0, -1,  0, -1, -1, -1, -1, -2, -2, -1, -1, -1, -1, -2, -1,  1,  5, -2, -2,  0},  // T
    {-3, -3, -4, -4, -2, -2, -3, -2, -2, -3, -2, -3, -1,  1, -4, -3, -2, 11,  2, -3},  // W
    {-2, -2, -2, -3, -2, -1, -2, -3,  2, -1, -1, -2, -1,  3, -3, -2, -2,  2,  7, -1},  // Y
    { 0, -3, -3, -3, -1, -2, -2, -3, -3,  3,  1, -2,  1, -1, -2, -2,  0, -3, -1,  4},  // V
};

int aa_index(char c) {
    for (int i = 0; i < 20; ++i)
        if (AMINO[i] == c) return i;
    return 0;   // not reached for valid input
}

int blosum62(char x, char y) { return BLOSUM62[aa_index(x)][aa_index(y)]; }

int main() {
    int indel;
    std::string a, b;
    std::cin >> indel >> a >> b;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

// BLOSUM62 (Henikoff & Henikoff, 1992). Rows and columns are in the order of AMINO.
constexpr const char* AMINO = "ARNDCQEGHILKMFPSTWYV";
constexpr int BLOSUM62[20][20] = {
    { 4, -1, -2, -2,  0, -1, -1,  0, -2, -1, -1, -1, -1, -2, -1,  1,  0, -3, -2,  0},  // A
    {-1,  5,  0, -2, -3,  1,  0, -2,  0, -3, -2,  2, -1, -3, -2, -1, -1, -3, -2, -3},  // R
    {-2,  0,  6,  1, -3,  0,  0,  0,  1, -3, -3,  0, -2, -3, -2,  1,  0, -4, -2, -3},  // N
    {-2, -2,  1,  6, -3,  0,  2, -1, -1, -3, -4, -1, -3, -3, -1,  0, -1, -4, -3, -3},  // D
    { 0, -3, -3, -3,  9, -3, -4, -3, -3, -1, -1, -3, -1, -2, -3, -1, -1, -2, -2, -1},  // C
    {-1,  1,  0,  0, -3,  5,  2, -2,  0, -3, -2,  1,  0, -3, -1,  0, -1, -2, -1, -2},  // Q
    {-1,  0,  0,  2, -4,  2,  5, -2,  0, -3, -3,  1, -2, -3, -1,  0, -1, -3, -2, -2},  // E
    { 0, -2,  0, -1, -3, -2, -2,  6, -2, -4, -4, -2, -3, -3, -2,  0, -2, -2, -3, -3},  // G
    {-2,  0,  1, -1, -3,  0,  0, -2,  8, -3, -3, -1, -2, -1, -2, -1, -2, -2,  2, -3},  // H
    {-1, -3, -3, -3, -1, -3, -3, -4, -3,  4,  2, -3,  1,  0, -3, -2, -1, -3, -1,  3},  // I
    {-1, -2, -3, -4, -1, -2, -3, -4, -3,  2,  4, -2,  2,  0, -3, -2, -1, -2, -1,  1},  // L
    {-1,  2,  0, -1, -3,  1,  1, -2, -1, -3, -2,  5, -1, -3, -1,  0, -1, -3, -2, -2},  // K
    {-1, -1, -2, -3, -1,  0, -2, -3, -2,  1,  2, -1,  5,  0, -2, -1, -1, -1, -1,  1},  // M
    {-2, -3, -3, -3, -2, -3, -3, -3, -1,  0,  0, -3,  0,  6, -4, -2, -2,  1,  3, -1},  // F
    {-1, -2, -2, -1, -3, -1, -1, -2, -2, -3, -3, -1, -2, -4,  7, -1, -1, -4, -3, -2},  // P
    { 1, -1,  1,  0, -1,  0,  0,  0, -1, -2, -2,  0, -1, -2, -1,  4,  1, -3, -2, -2},  // S
    { 0, -1,  0, -1, -1, -1, -1, -2, -2, -1, -1, -1, -1, -2, -1,  1,  5, -2, -2,  0},  // T
    {-3, -3, -4, -4, -2, -2, -3, -2, -2, -3, -2, -3, -1,  1, -4, -3, -2, 11,  2, -3},  // W
    {-2, -2, -2, -3, -2, -1, -2, -3,  2, -1, -1, -2, -1,  3, -3, -2, -2,  2,  7, -1},  // Y
    { 0, -3, -3, -3, -1, -2, -2, -3, -3,  3,  1, -2,  1, -1, -2, -2,  0, -3, -1,  4},  // V
};

int aa_index(char c) {
    for (int i = 0; i < 20; ++i)
        if (AMINO[i] == c) return i;
    return 0;   // not reached for valid input
}

int blosum62(char x, char y) { return BLOSUM62[aa_index(x)][aa_index(y)]; }

int main() {
    int indel = 5;
    std::string a, b;
    std::cin >> indel >> a >> b;
    const int gap = -indel;
    const std::size_t n = a.size(), m = b.size();
    std::vector<std::vector<int>> S(n + 1, std::vector<int>(m + 1));
    for (std::size_t i = 0; i <= n; ++i) S[i][0] = static_cast<int>(i) * gap;
    for (std::size_t j = 0; j <= m; ++j) S[0][j] = static_cast<int>(j) * gap;
    for (std::size_t i = 1; i <= n; ++i)
        for (std::size_t j = 1; j <= m; ++j)
            S[i][j] = std::max({S[i - 1][j - 1] + blosum62(a[i - 1], b[j - 1]), S[i - 1][j] + gap, S[i][j - 1] + gap});

    std::string top, bottom;
    std::size_t i = n, j = m;
    while (i > 0 || j > 0) {
        if (i > 0 && j > 0 && S[i][j] == S[i - 1][j - 1] + blosum62(a[i - 1], b[j - 1])) {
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
    std::cout << S[n][m] << '\n' << top << '\n' << bottom << '\n';
}
```

```hint
The only change from DNA is the substitution score: `blosum62(a[i - 1], b[j - 1])` instead of
match/mismatch. Use it in both the fill and the traceback.
```

```stdin
5
PLEASANTLY
MEANLY
```

```expected
8
PLEASANTLY
-ME--AN-LY
```

```stdin
1
WWW
W
```

```expected hidden
9
WWW
--W
```

```stdin
11
HEAGAWGHEE
PAWHEAE
```

```expected hidden
-17
HEAGAWGHEE
--P-AWHEAE
```
:::
