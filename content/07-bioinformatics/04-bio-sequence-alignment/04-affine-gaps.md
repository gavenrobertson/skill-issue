---
title: Affine Gap Penalties (Gotoh)
summary: Why one long gap should cost less than many short ones, the affine gap model, Gotoh's three-matrix dynamic program, and a traceback that moves between the matrices with precise tie-breaking.
---

## One event, many columns

With a linear gap penalty, a gap of length 10 costs exactly as much as 10 separate one-base gaps. But
biologically, a single insertion or deletion of 10 bases is **one** mutation event, far more likely than
ten independent events at nearby positions. Real alignments therefore have few, longer gaps, and the
scoring should reward that. The **affine gap penalty** charges a large cost to **open** a gap and a
smaller cost to **extend** it. In this module:

```
a gap of length L costs   o + (L − 1)·e        (o = open, e = extend, both positive)
```

so with `o = 11, e = 1` (BLASTP's defaults for BLOSUM62), a gap of length 1 costs 11 and a gap of
length 5 costs 15.

> **Note:** Tools state this differently. BLAST calls `o` the "existence" cost and charges
> `existence + L·extension`, so its "11/1" means a length-1 gap costs 12. EMBOSS `needle` uses
> `open + (L − 1)·extend` like this course. Always check the convention before comparing scores.

## Why one table is not enough

In the linear model, the best alignment of two prefixes doesn't depend on how it ends. With affine
gaps it does: whether the next gap column costs `o` or `e` depends on whether the previous column was
already a gap. So we keep **three** tables, one per kind of last column (Gotoh, 1982):

| Table | Best score of an alignment of `a[1..i]` and `b[1..j]` that ends with |
| --- | --- |
| `M[i][j]` | `a[i]` aligned with `b[j]` (a match or mismatch) |
| `X[i][j]` | `a[i]` aligned with a gap (a gap in `b`, a vertical move) |
| `Y[i][j]` | a gap aligned with `b[j]` (a gap in `a`, a horizontal move) |

```
M[i][j] = s(a[i], b[j]) + max( M[i−1][j−1], X[i−1][j−1], Y[i−1][j−1] )
X[i][j] = max( M[i−1][j] − o,  X[i−1][j] − e,  Y[i−1][j] − o )     open, extend, open
Y[i][j] = max( M[i][j−1] − o,  Y[i][j−1] − e,  X[i][j−1] − o )     open, extend, open
```

Only extending a gap **of the same kind** is cheap. The global score is
`max(M[n][m], X[n][m], Y[n][m])`.

**Initialization.** `M[0][0] = 0` and every other cell in row 0 or column 0 starts at −∞ in all three
tables, except what the recurrences produce: `X[i][0] = −(o + (i−1)·e)` (a leading gap in `b`) and
`Y[0][j] = −(o + (j−1)·e)`. If you set `M[0][0] = 0` and the rest of the borders to −∞, then simply
running the `X` recurrence down column 0 and the `Y` recurrence along row 0 produces exactly those
values.

> **Pitfall:** Don't use `INT_MIN` for −∞: `INT_MIN − o` overflows, which is undefined behavior. Use
> a large negative value with room to spare, such as `-1'000'000'000` (or `long long`).

## Traceback through three tables

The traceback now tracks a position **and** a table. It starts in whichever table holds the final
score and follows the recurrence that produced each value:

- in `M` at `(i, j)`: emit `a[i]` over `b[j]`, move to `(i−1, j−1)` and into the table that gave the
  maximum there;
- in `X` at `(i, j)`: emit `a[i]` over `-`, move to `(i−1, j)`; switch to `M` or `Y` if the value came
  from opening, stay in `X` if it came from extending;
- in `Y` at `(i, j)`: emit `-` over `b[j]`, move to `(i, j−1)`, likewise.

> **Tie-breaking for affine alignment** (used in the exercises): at the end, and when leaving `M`,
> prefer the table `M`, then `X`, then `Y`. In `X`, prefer coming from `M` (open), then `X` (extend),
> then `Y`. In `Y`, prefer `M` (open), then `Y` (extend), then `X`.

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

constexpr int NEG = -1'000'000'000;   // "minus infinity" with room to subtract

struct Result {
    int score;
    std::string top, bottom;
};

Result affine_global(const std::string& a, const std::string& b, int match, int mismatch, int o, int e) {
    const std::size_t n = a.size(), m = b.size();
    using Table = std::vector<std::vector<int>>;
    Table M(n + 1, std::vector<int>(m + 1, NEG)), X = M, Y = M;
    M[0][0] = 0;
    auto sub = [&](std::size_t i, std::size_t j) { return a[i - 1] == b[j - 1] ? match : mismatch; };
    for (std::size_t i = 0; i <= n; ++i)
        for (std::size_t j = 0; j <= m; ++j) {
            if (i > 0 && j > 0) M[i][j] = sub(i, j) + std::max({M[i - 1][j - 1], X[i - 1][j - 1], Y[i - 1][j - 1]});
            if (i > 0) X[i][j] = std::max({M[i - 1][j] - o, X[i - 1][j] - e, Y[i - 1][j] - o});
            if (j > 0) Y[i][j] = std::max({M[i][j - 1] - o, Y[i][j - 1] - e, X[i][j - 1] - o});
        }
    // pick the table with the best value at (i, j), preferring M, then X, then Y
    auto best_table = [&](std::size_t i, std::size_t j) {
        int v = std::max({M[i][j], X[i][j], Y[i][j]});
        return M[i][j] == v ? 0 : X[i][j] == v ? 1 : 2;
    };
    Result r{std::max({M[n][m], X[n][m], Y[n][m]}), "", ""};
    std::size_t i = n, j = m;
    int t = best_table(n, m);
    while (i > 0 || j > 0) {
        if (t == 0) {
            r.top += a[i - 1];
            r.bottom += b[j - 1];
            --i, --j;
            t = best_table(i, j);
        } else if (t == 1) {
            int v = X[i][j];
            r.top += a[i - 1];
            r.bottom += '-';
            --i;
            t = v == M[i][j] - o ? 0 : v == X[i][j] - e ? 1 : 2;
        } else {
            int v = Y[i][j];
            r.top += '-';
            r.bottom += b[j - 1];
            --j;
            t = v == M[i][j] - o ? 0 : v == Y[i][j] - e ? 2 : 1;
        }
    }
    std::reverse(r.top.begin(), r.top.end());
    std::reverse(r.bottom.begin(), r.bottom.end());
    return r;
}

int main() {
    const std::string a = "AACTCGTGTTGT", b = "AACTTAGT";
    for (auto [o, e] : {std::pair{2, 2}, std::pair{5, 1}}) {
        Result r = affine_global(a, b, 2, -2, o, e);
        std::cout << "open " << o << " extend " << e << ": score " << r.score << '\n'
                  << r.top << '\n' << r.bottom << "\n\n";
    }
}
```

```output
open 2 extend 2: score 4
AACTCGTGTTGT
AA--C-T-TAGT

open 5 extend 1: score 4
AACTCGTGTTGT
AACT----TAGT
```

With `o = e = 2` the model is linear: three separate gaps cost the same as one long gap, and the
traceback happens to pick the scattered version. With a high opening cost the alignment puts all the
unmatched bases into one gap of length 4. Note how the traceback reaches `(0, 0)` naturally:
the border cells of `X` and `Y` chain back to `M[0][0]`.

The cost is three tables instead of one, still O(n·m) time. In practice each cell also stores which
predecessor won (a few bits), which makes the traceback simpler and avoids recomputing scores.

:::quiz
With `o = 11` and `e = 1` (this course's convention), which costs more?

- [x] Two separate gaps of length 1
- [ ] One gap of length 10
- [ ] They cost the same.
- [ ] It depends on the substitution matrix.

Two separate gaps: 11 + 11 = 22. One gap of length 10: 11 + 9 · 1 = 20.
:::

:::quiz
Why does `X[i][j]` (ending with `a[i]` against a gap) consider `X[i−1][j] − e` but `Y[i−1][j] − o`?

- [ ] It's a typo; both should be `− e`.
- [x] Coming from `X` continues the same gap, while coming from `Y` ends a gap in `a` and opens a new gap in `b`.
- [ ] Because `Y` can never precede `X`.
- [ ] To keep the scores positive.

Only a gap of the same kind (both columns with a gap in `b`) is an extension. A gap in `a` followed by
a gap in `b` is two different gaps, so the second one pays the opening cost.
:::

## Exercises

:::exercise Affine global alignment score {medium}
Compute the global alignment score of two DNA sequences with an affine gap penalty: a gap of length
`L` costs `OPEN + (L − 1)·EXTEND`.

**Input:** line 1: `MATCH MISMATCH OPEN EXTEND` (mismatch negative; open and extend given as
**positive** costs). Lines 2 and 3: the sequences (either may be empty).
**Output:** the optimal score.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int match, mismatch, open, extend;
    std::cin >> match >> mismatch >> open >> extend;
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
#include <vector>

constexpr long long NEG = -1'000'000'000'000LL;

int main() {
    int match = 1, mismatch = -1, open = 5, extend = 1;
    std::cin >> match >> mismatch >> open >> extend;
    std::string a, b, rest;
    std::getline(std::cin, rest);
    std::getline(std::cin, a);
    std::getline(std::cin, b);
    const std::size_t n = a.size(), m = b.size();
    // rolling rows of the three tables
    std::vector<long long> M(m + 1, NEG), X(m + 1, NEG), Y(m + 1, NEG);
    std::vector<long long> pM(m + 1), pX(m + 1), pY(m + 1);
    for (std::size_t i = 0; i <= n; ++i) {
        pM.swap(M);
        pX.swap(X);
        pY.swap(Y);
        for (std::size_t j = 0; j <= m; ++j) {
            M[j] = X[j] = Y[j] = NEG;
            if (i == 0 && j == 0) {
                M[j] = 0;
                continue;
            }
            if (i > 0 && j > 0)
                M[j] = (a[i - 1] == b[j - 1] ? match : mismatch) + std::max({pM[j - 1], pX[j - 1], pY[j - 1]});
            if (i > 0) X[j] = std::max({pM[j] - open, pX[j] - extend, pY[j] - open});
            if (j > 0) Y[j] = std::max({M[j - 1] - open, Y[j - 1] - extend, X[j - 1] - open});
        }
    }
    std::cout << std::max({M[m], X[m], Y[m]}) << '\n';
}
```

```hint
Each table's cell needs the previous row (`M`, `X` for the vertical move and the diagonal) or the
current row (`Y`, horizontal move), so three pairs of rows are enough.
```

```hint
Treat `(0, 0)` specially (`M = 0`) and let the recurrences fill the borders: `X[i][0]` from
`X[i−1][0]`, `Y[0][j]` from `Y[0][j−1]`.
```

```stdin
2 -2 5 1
AACCGGTTAACC
AACCTAACC
```

```expected
11
```

```stdin
1 -1 3 1

ACGTA
```

```expected hidden
-7
```

```stdin
1 -3 2 2
ACGTACGT
ACGTTACGT
```

```expected hidden
6
```

```stdin
3 -1 10 1
GATTACAGATTACA
GATTACA
```

```expected hidden
5
```
:::

:::exercise Protein alignment with affine gaps {hard}
Globally align two proteins with BLOSUM62 and affine gaps (a gap of length `L` costs `o + (L − 1)·e`)
and print the alignment, using Gotoh's three tables and **exactly** the tie-breaking rule of this
lesson:

- at the end, start in the table with the maximum value at `(n, m)`; ties: `M`, then `X`, then `Y`;
- leaving `M` at `(i, j)`: go to `(i−1, j−1)` in the table with the maximum value there; ties: `M`, `X`,
  `Y`;
- leaving `X` (residue of the first protein against a gap): go to `(i−1, j)`; in `M` if
  `X[i][j] == M[i−1][j] − o`, else in `X` if `X[i][j] == X[i−1][j] − e`, else in `Y`;
- leaving `Y` (gap against a residue of the second protein): go to `(i, j−1)`; in `M` if
  `Y[i][j] == M[i][j−1] − o`, else in `Y` if `Y[i][j] == Y[i][j−1] − e`, else in `X`.

**Input:** line 1: `o e` (positive). Lines 2 and 3: the two proteins (non-empty).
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
    int o, e;
    std::string a, b;
    std::cin >> o >> e >> a >> b;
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

constexpr int NEG = -1'000'000'000;

int main() {
    int o = 11, e = 1;
    std::string a, b;
    std::cin >> o >> e >> a >> b;
    const std::size_t n = a.size(), m = b.size();
    using Table = std::vector<std::vector<int>>;
    Table M(n + 1, std::vector<int>(m + 1, NEG)), X = M, Y = M;
    M[0][0] = 0;
    for (std::size_t i = 0; i <= n; ++i)
        for (std::size_t j = 0; j <= m; ++j) {
            if (i > 0 && j > 0)
                M[i][j] = blosum62(a[i - 1], b[j - 1]) + std::max({M[i - 1][j - 1], X[i - 1][j - 1], Y[i - 1][j - 1]});
            if (i > 0) X[i][j] = std::max({M[i - 1][j] - o, X[i - 1][j] - e, Y[i - 1][j] - o});
            if (j > 0) Y[i][j] = std::max({M[i][j - 1] - o, Y[i][j - 1] - e, X[i][j - 1] - o});
        }
    auto best_table = [&](std::size_t i, std::size_t j) {
        int v = std::max({M[i][j], X[i][j], Y[i][j]});
        return M[i][j] == v ? 0 : X[i][j] == v ? 1 : 2;
    };
    std::string top, bottom;
    std::size_t i = n, j = m;
    int t = best_table(n, m);
    const int score = std::max({M[n][m], X[n][m], Y[n][m]});
    while (i > 0 || j > 0) {
        if (t == 0) {
            top += a[i - 1];
            bottom += b[j - 1];
            --i;
            --j;
            t = best_table(i, j);
        } else if (t == 1) {
            const int v = X[i][j];
            top += a[i - 1];
            bottom += '-';
            --i;
            t = v == M[i][j] - o ? 0 : v == X[i][j] - e ? 1 : 2;
        } else {
            const int v = Y[i][j];
            top += '-';
            bottom += b[j - 1];
            --j;
            t = v == M[i][j] - o ? 0 : v == Y[i][j] - e ? 2 : 1;
        }
    }
    std::reverse(top.begin(), top.end());
    std::reverse(bottom.begin(), bottom.end());
    std::cout << score << '\n' << top << '\n' << bottom << '\n';
}
```

```hint
Keep the three full tables. The traceback state is `(i, j, table)`; each step emits one column and
decides the next table with the comparisons from the statement, in that order.
```

```hint
Before moving, remember the value of the current cell (`v = X[i][j]`), then decrement `i` and compare
`v` with `M[i][j] − o` and `X[i][j] − e` of the new position.
```

```hint
Check your program on the first test: the optimal score is 8. The alignment puts one gap of length 3
inside the second protein's extra residues.
```

```stdin
11 1
PRTEINS
PRTWPSEIN
```

```expected
8
PRT---EINS
PRTWPSEIN-
```

```stdin
11 1
HEAGAWGHEE
PAWHEAE
```

```expected hidden
2
HEAGAWGHEE
---PAWHEAE
```

```stdin
4 1
MKVLAAGIIG
MKVAGIIG
```

```expected hidden
33
MKVLAAGIIG
MKV--AGIIG
```

```stdin
2 2
W
WW
```

```expected hidden
9
-W
WW
```
:::
