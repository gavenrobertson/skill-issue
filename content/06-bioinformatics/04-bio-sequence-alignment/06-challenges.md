---
title: "Sequence Alignment: Challenges"
summary: Hard alignment problems from real tools, Smith-Waterman with affine gaps and traceback, a read mapper that reports CIGAR strings on both strands, a mini-BLAST, three-way alignment and counting optimal alignments.
---

These problems are small versions of the alignment engines inside real software: protein search tools,
read mappers, BLAST and multiple aligners. All of them are dynamic programs you have already seen,
combined with details that real tools must get exactly right: coordinates, strands, CIGAR strings and,
above all, **tie-breaking**. Every statement fixes the tie rules; implement them literally, since the
hidden tests contain ties on purpose.

## Warm-up: predict the output

:::quiz
With match +1, mismatch −1 and gap −2, what is the Smith–Waterman (local) score of `ACGT` against
`TGCA`?

- [ ] 0
- [x] 1
- [ ] 2
- [ ] −4

The two strings share no common substring of length 2 (`AC CG GT` versus `TG GC CA`), and any longer
alignment needs mismatches or gaps that cost more than the matches gain. A single matching letter
scores 1.
:::

:::quiz
With negative gap penalties, can an optimal Smith–Waterman alignment end with a gap column?

- [ ] Yes, if the gap is short.
- [x] No: deleting the trailing gap column gives a local alignment with a strictly higher score.
- [ ] Only with affine gaps.
- [ ] Only if the sequences have different lengths.

A local alignment may end anywhere, so dropping a final gap column (which costs something) is always
allowed and always better. The same argument applies to the first column, which is why local alignments
begin and end with aligned residues.
:::

## Problems

:::exercise Smith-Waterman with affine gaps {hard}
Find the best **local** alignment of two proteins with BLOSUM62 and affine gaps (a gap of length `L`
costs `o + (L − 1)·e`), and print it with coordinates.

**Tables.** As in the affine lesson, but `M` gets a "start here" option:

```
M[i][j] = s(a[i], b[j]) + max(0, M[i−1][j−1], X[i−1][j−1], Y[i−1][j−1])
X[i][j] = max(M[i−1][j] − o, X[i−1][j] − e, Y[i−1][j] − o)
Y[i][j] = max(M[i][j−1] − o, Y[i][j−1] − e, X[i][j−1] − o)
```

Row 0 and column 0 are −∞ in all three tables. The score is the maximum of `M` over all cells (a best
local alignment never ends in a gap).

**Tie-breaking.** End at the **first** cell of `M` with the maximum value in row-major order (smallest
`i`, then smallest `j`). Trace back:

- in `M` at `(i, j)`: emit `a[i]` over `b[j]`; let `p = M[i][j] − s(a[i], b[j])`. If `p == 0`, the
  alignment starts here: stop. Otherwise move to `(i−1, j−1)` in `M` if `p == M[i−1][j−1]`, else in `X`
  if `p == X[i−1][j−1]`, else in `Y`;
- in `X` and `Y`: exactly as in the global affine exercise (`X`: `M`, then `X`, then `Y`; `Y`: `M`, then
  `Y`, then `X`).

**Input:** line 1: `o e`. Lines 2 and 3: the proteins.
**Output:** `score S`, then `A_START A_END ALIGNED_A` and `B_START B_END ALIGNED_B` with 1-based inclusive
coordinates. If the best score is not positive, print only `score 0`.

```cpp starter
#include <iostream>
#include <string>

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
    int best = 0;
    std::size_t bi = 0, bj = 0;
    for (std::size_t i = 1; i <= n; ++i)
        for (std::size_t j = 1; j <= m; ++j) {
            M[i][j] = blosum62(a[i - 1], b[j - 1]) + std::max({0, M[i - 1][j - 1], X[i - 1][j - 1], Y[i - 1][j - 1]});
            X[i][j] = std::max({M[i - 1][j] - o, X[i - 1][j] - e, Y[i - 1][j] - o});
            Y[i][j] = std::max({M[i][j - 1] - o, Y[i][j - 1] - e, X[i][j - 1] - o});
            if (M[i][j] > best) {
                best = M[i][j];
                bi = i;
                bj = j;
            }
        }
    std::cout << "score " << best << '\n';
    if (best <= 0) return 0;

    std::string top, bottom;
    std::size_t i = bi, j = bj;
    int t = 0;
    while (true) {
        if (t == 0) {
            const int p = M[i][j] - blosum62(a[i - 1], b[j - 1]);
            top += a[i - 1];
            bottom += b[j - 1];
            --i;
            --j;
            if (p == 0) break;
            t = p == M[i][j] ? 0 : p == X[i][j] ? 1 : 2;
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
    std::cout << i + 1 << ' ' << bi << ' ' << top << '\n' << j + 1 << ' ' << bj << ' ' << bottom << '\n';
}
```

```hint
Build the global affine solution first, then make the three changes: the `0` inside `M`'s maximum,
tracking the best `M` cell while filling, and the stop condition `p == 0` in the traceback.
```

```hint
When the traceback stops, `i` and `j` have already been decremented past the first aligned column, so
the 1-based starts are `i + 1` and `j + 1`.
```

```hint
With −∞ borders, a gap can only be entered from a real `M` cell, so you never need special cases for
row 0 or column 0 during the fill.
```

```stdin
11 1
MEANLYPRTEINSTRING
PLEASANTLYEINSTEIN
```

```expected
score 38
1 17 MEANLYPRTEINSTRIN
2 18 LEASANTLYEINSTEIN
```

```stdin
5 1
AAAWWWHHHKKK
CCCWWHHHGGG
```

```expected hidden
score 46
5 9 WWHHH
4 8 WWHHH
```

```stdin
11 1
GGGG
WWWW
```

```expected hidden
score 0
```

```stdin
3 1
MKTAYIAKQRQISFVKSHFSRQ
MKTAYAKQRQISFVKSHFSRQ
```

```expected hidden
score 102
1 22 MKTAYIAKQRQISFVKSHFSRQ
1 21 MKTAY-AKQRQISFVKSHFSRQ
```
:::

:::exercise Read mapper with CIGAR strings {hard}
Map short reads to a reference genome, on both strands, and report the result like a SAM file does.

**Alignment.** For a read `r` of length `m` and the reference `g` of length `L`, compute a fitting
alignment by edit distance (rows = read, columns = reference):

```
D[0][j] = 0 (the read may start anywhere),  D[i][0] = i
D[i][j] = min( D[i−1][j−1] + (r[i] != g[j]),   M (match or mismatch)
               D[i−1][j] + 1,                  I (read base against a gap)
               D[i][j−1] + 1 )                 D (reference base against a gap)
```

An `N` never matches anything (not even another `N`). The alignment ends at the column `j` from 1 to `L`
with the smallest `D[m][j]`, the **smallest** such `j` on ties. Trace back preferring **M**, then **I**,
then **D**, until row 0; the read starts at reference position `j + 1` (1-based), where `j` is the
column at which the traceback reached row 0.

**Strands.** Align both the read (strand `+`) and its reverse complement (strand `-`). Keep the strand
with the smaller distance, `+` on a tie. For `-`, report the alignment of the reverse complement.

**CIGAR.** Write the operations from the start of the alignment as run lengths, e.g. `5M1I3M2D4M`.

**Input:** line 1: `MAXEDITS`. Then the reference as a FASTA record (wrapped lines, lowercase possible),
then a line `//`, then one read per line as `ID SEQUENCE` (uppercase, possibly with `N`).
**Output:** per read, `ID STRAND POS CIGAR NM:K` with `K` the edit distance, or `ID * unmapped` if the
best distance is greater than `MAXEDITS`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int max_edits;
    std::cin >> max_edits;
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Hit {
    std::size_t distance, pos;
    std::string cigar;
};

std::string reverse_complement(std::string s) {
    std::reverse(s.begin(), s.end());
    for (char& c : s) c = c == 'A' ? 'T' : c == 'T' ? 'A' : c == 'C' ? 'G' : c == 'G' ? 'C' : 'N';
    return s;
}

Hit fit(const std::string& r, const std::string& g) {
    const std::size_t m = r.size(), L = g.size();
    std::vector<std::vector<std::size_t>> D(m + 1, std::vector<std::size_t>(L + 1, 0));
    for (std::size_t i = 0; i <= m; ++i) D[i][0] = i;
    auto cost = [&](std::size_t i, std::size_t j) -> std::size_t {
        return (r[i - 1] == g[j - 1] && r[i - 1] != 'N') ? 0 : 1;
    };
    for (std::size_t i = 1; i <= m; ++i)
        for (std::size_t j = 1; j <= L; ++j)
            D[i][j] = std::min({D[i - 1][j - 1] + cost(i, j), D[i - 1][j] + 1, D[i][j - 1] + 1});
    std::size_t end = 1;
    for (std::size_t j = 2; j <= L; ++j)
        if (D[m][j] < D[m][end]) end = j;

    std::string ops;
    std::size_t i = m, j = end;
    while (i > 0) {
        if (j > 0 && D[i][j] == D[i - 1][j - 1] + cost(i, j)) {
            ops += 'M';
            --i;
            --j;
        } else if (D[i][j] == D[i - 1][j] + 1) {
            ops += 'I';
            --i;
        } else {
            ops += 'D';
            --j;
        }
    }
    std::reverse(ops.begin(), ops.end());
    std::string cigar;
    for (std::size_t k = 0; k < ops.size();) {
        std::size_t run = k;
        while (run < ops.size() && ops[run] == ops[k]) ++run;
        cigar += std::to_string(run - k) + ops[k];
        k = run;
    }
    return {D[m][end], j + 1, cigar};
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    const std::size_t max_edits = std::stoul(line);
    std::string reference;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line == "//") break;
        if (line.empty() || line[0] == '>') continue;
        for (char c : line)
            if (!std::isspace(static_cast<unsigned char>(c)))
                reference += static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    }
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string id, read;
        if (!(in >> id >> read)) continue;
        Hit plus = fit(read, reference), minus = fit(reverse_complement(read), reference);
        const bool use_minus = minus.distance < plus.distance;
        const Hit& h = use_minus ? minus : plus;
        if (h.distance > max_edits) std::cout << id << " * unmapped\n";
        else std::cout << id << ' ' << (use_minus ? '-' : '+') << ' ' << h.pos << ' ' << h.cigar << " NM:" << h.distance << '\n';
    }
}
```

```hint
Write one function `fit(read, reference)` that returns the distance, the 1-based start and the CIGAR.
Call it for the read and for its reverse complement.
```

```hint
Collect the operations during the traceback (one letter per column), reverse them, then compress runs of
equal letters into `count + letter`.
```

```hint
The `N` rule is easy to miss: `r[i] == g[j]` is not enough, since `N == N` would count as a match.
```

```stdin
2
>ref demo
GATTACAGGCTAGCTAGGATCCATTGACCGTA
TTGCAAGCTT
//
r1 GGCTAGCTAG
r2 GGCTAGTAG
r3 CTAGCCTAGC
r4 AAGGTCAATG
r5 CCCCCCCCCC
```

```expected
r1 + 8 10M NM:0
r2 + 8 6M1D3M NM:1
r3 - 9 4M1I5M NM:1
r4 - 22 10M NM:1
r5 * unmapped
```

```stdin
1
>chr
acgtacgtNNacgt
//
same ACGT
nread ACNTA
gapped ACGACGT
```

```expected hidden
same + 1 4M NM:0
nread + 1 5M NM:1
gapped + 1 3M1D4M NM:1
```

```stdin
0
>x
AAAACCCCGGGGTTTTACGG
//
p CCGG
m CCGGG
tie AAAAC
minus CGTAA
far GGGGGGGG
```

```expected hidden
p + 7 4M NM:0
m + 7 5M NM:0
tie + 1 5M NM:0
minus - 15 5M NM:0
far * unmapped
```
:::

:::exercise Mini-BLAST {hard}
Implement BLAST's ungapped seed-and-extend search for DNA (plus strand only).

**Scoring:** match `+1`, mismatch `−2`; an `N` (or any non-`ACGT` character) never matches. Sequences are
case-insensitive.

**Per database record:**

1. Index every `W`-mer of the query that contains only `A C G T`.
2. Scan the subject's `W`-mers left to right (subject position `s` from 0); for each query position `q`
   with the same `W`-mer, in increasing `q`, the hit lies on diagonal `d = s − q`.
3. Skip the hit if `s` is less than `reach[d]`, the subject end (exclusive) of the last HSP extended on
   diagonal `d` in this record (initially no HSP).
4. Otherwise extend it as in the X-drop exercise of the previous lesson (seed score `W`, right then left
   extension, each stopping when `best − running > X` or at a sequence end, keeping the extension up to
   the first maximum), set `reach[d]` to the HSP's subject end (exclusive), and keep the HSP if its score
   is at least `MINSCORE`. An HSP found twice with identical coordinates is kept once.

**Input:** line 1: `W X MINSCORE`. Line 2: the query. Then the database as FASTA (wrapped lines and
blank lines possible).
**Output:** every kept HSP as `NAME QSTART QEND SSTART SEND SCORE` (1-based inclusive), sorted by score
(highest first), then by record order, then by `QSTART`, then by `SSTART`. Print `no hits` if there are
none.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::size_t w;
    int x, min_score;
    std::string query;
    std::cin >> w >> x >> min_score >> query;
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <tuple>
#include <unordered_map>
#include <vector>

struct Hsp {
    int score;
    std::size_t record, qs, qe, ss, se;   // 0-based, inclusive ends
};

bool is_base(char c) { return c == 'A' || c == 'C' || c == 'G' || c == 'T'; }

std::string upper(std::string s) {
    for (char& c : s) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    return s;
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::istringstream params(line);
    std::size_t w = 11;
    int x = 20, min_score = 0;
    params >> w >> x >> min_score;
    std::string query;
    std::getline(std::cin, query);
    if (!query.empty() && query.back() == '\r') query.pop_back();
    query = upper(query);

    std::vector<std::string> names, seqs;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;
        if (line[0] == '>') {
            names.push_back(line.substr(1, line.find_first_of(" \t") - 1));
            seqs.emplace_back();
        } else if (!seqs.empty()) {
            seqs.back() += upper(line);
        }
    }

    std::unordered_map<std::string, std::vector<std::size_t>> index;   // W-mer -> query positions
    for (std::size_t q = 0; q + w <= query.size(); ++q) {
        std::string word = query.substr(q, w);
        if (std::all_of(word.begin(), word.end(), is_base)) index[word].push_back(q);
    }

    std::vector<Hsp> hsps;
    std::set<std::tuple<std::size_t, std::size_t, std::size_t, std::size_t, std::size_t>> seen;
    for (std::size_t r = 0; r < seqs.size(); ++r) {
        const std::string& s = seqs[r];
        auto score = [&](std::size_t i, std::size_t j) { return (query[i] == s[j] && is_base(query[i])) ? 1 : -2; };
        std::map<long long, std::size_t> reach;   // diagonal -> subject end (exclusive) of last HSP
        for (std::size_t sp = 0; sp + w <= s.size(); ++sp) {
            auto it = index.find(s.substr(sp, w));
            if (it == index.end()) continue;
            for (std::size_t q : it->second) {
                const long long d = static_cast<long long>(sp) - static_cast<long long>(q);
                auto rit = reach.find(d);
                if (rit != reach.end() && sp < rit->second) continue;

                int run = 0, best_right = 0;
                std::size_t right = 0;
                for (std::size_t k = 1; q + w - 1 + k < query.size() && sp + w - 1 + k < s.size(); ++k) {
                    run += score(q + w - 1 + k, sp + w - 1 + k);
                    if (run > best_right) {
                        best_right = run;
                        right = k;
                    }
                    if (best_right - run > x) break;
                }
                run = 0;
                int best_left = 0;
                std::size_t left = 0;
                for (std::size_t k = 1; k <= q && k <= sp; ++k) {
                    run += score(q - k, sp - k);
                    if (run > best_left) {
                        best_left = run;
                        left = k;
                    }
                    if (best_left - run > x) break;
                }
                Hsp h{static_cast<int>(w) + best_left + best_right, r, q - left, q + w - 1 + right, sp - left,
                      sp + w - 1 + right};
                reach[d] = h.se + 1;
                if (h.score >= min_score && seen.insert({r, h.qs, h.qe, h.ss, h.se}).second) hsps.push_back(h);
            }
        }
    }
    std::sort(hsps.begin(), hsps.end(), [](const Hsp& a, const Hsp& b) {
        return std::tie(b.score, a.record, a.qs, a.ss) < std::tie(a.score, b.record, b.qs, b.ss);
    });
    if (hsps.empty()) std::cout << "no hits\n";
    for (const Hsp& h : hsps)
        std::cout << names[h.record] << ' ' << h.qs + 1 << ' ' << h.qe + 1 << ' ' << h.ss + 1 << ' ' << h.se + 1 << ' '
                  << h.score << '\n';
}
```

```hint
A hash map from `W`-mer to the list of query positions is the query "lookup table". Positions are
pushed in increasing order, so iterating a list gives increasing `q` for free.
```

```hint
Keep `reach` per record (a map from diagonal to subject end). The diagonal `s − q` can be negative, so
use a signed type for it.
```

```hint
For the sort, compare `(−score, record, qstart, sstart)`; with `std::tie` you can swap the two sides
for the score to get descending order.
```

```stdin
5 3 8
TTGACCGATTACAGGATCCAATG
>s1 contains a similar region
CCCGACGGATTACAGGTTCCATGGG
>s2 two copies of a short match
GATTACAGGGGGGGATTACAGG
>s3 unrelated
CCCCCCCCCCCCCCCCCCC
```

```expected
s1 3 20 4 21 12
s2 7 15 1 9 9
s2 7 15 14 22 9
```

```stdin
4 2 4
ACGTACGT
>a
acgtacgt
>b
TTACGTTT
```

```expected hidden
a 1 8 1 8 8
b 4 8 2 6 5
a 1 4 5 8 4
a 5 8 1 4 4
b 1 4 3 6 4
```

```stdin
6 5 1
AAAAAA
>x
NNNNNN
>y

AAAAA
```

```expected hidden
no hits
```

```stdin
3 1 3
ACGTNACG
>z
ACGTACGNACG
```

```expected hidden
z 1 4 1 4 4
z 1 3 5 7 3
z 1 3 9 11 3
z 6 8 1 3 3
z 6 8 5 7 3
z 6 8 9 11 3
```
:::

:::exercise Three-way alignment {hard}
Align three DNA strings at once. A column holds one character or `-` from each string (never three
gaps). A column scores **1** if it contains the same base in all three rows, and **0** otherwise (gaps
cost nothing). Find an alignment with the maximum score.

Fill the 3-D table `S[i][j][k]` (prefixes of lengths `i`, `j`, `k`) over the 7 possible last columns.
Trace back from `(n1, n2, n3)` and, among moves that produce the cell's value, prefer them in this
order (a `1` means that string contributes its character, a `0` means a gap):
`(1,1,1)`, `(1,1,0)`, `(1,0,1)`, `(0,1,1)`, `(1,0,0)`, `(0,1,0)`, `(0,0,1)`.

**Input:** three lines with uppercase strings (each 1 to 20 characters).
**Output:** the score, then the three aligned strings.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string a, b, c;
    std::cin >> a >> b >> c;
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string a, b, c;
    std::cin >> a >> b >> c;
    const std::size_t n1 = a.size(), n2 = b.size(), n3 = c.size();
    auto idx = [&](std::size_t i, std::size_t j, std::size_t k) { return (i * (n2 + 1) + j) * (n3 + 1) + k; };
    std::vector<int> S((n1 + 1) * (n2 + 1) * (n3 + 1), 0);
    const std::array<std::array<int, 3>, 7> moves{{{1, 1, 1}, {1, 1, 0}, {1, 0, 1}, {0, 1, 1}, {1, 0, 0}, {0, 1, 0}, {0, 0, 1}}};
    auto gain = [&](std::size_t i, std::size_t j, std::size_t k, const std::array<int, 3>& mv) {
        return (mv[0] && mv[1] && mv[2] && a[i - 1] == b[j - 1] && b[j - 1] == c[k - 1]) ? 1 : 0;
    };
    for (std::size_t i = 0; i <= n1; ++i)
        for (std::size_t j = 0; j <= n2; ++j)
            for (std::size_t k = 0; k <= n3; ++k) {
                if (i == 0 && j == 0 && k == 0) continue;
                int best = -1;
                for (const auto& mv : moves) {
                    if (i < static_cast<std::size_t>(mv[0]) || j < static_cast<std::size_t>(mv[1]) ||
                        k < static_cast<std::size_t>(mv[2]))
                        continue;
                    best = std::max(best, S[idx(i - mv[0], j - mv[1], k - mv[2])] + gain(i, j, k, mv));
                }
                S[idx(i, j, k)] = best;
            }

    std::string ra, rb, rc;
    std::size_t i = n1, j = n2, k = n3;
    while (i > 0 || j > 0 || k > 0) {
        for (const auto& mv : moves) {
            if (i < static_cast<std::size_t>(mv[0]) || j < static_cast<std::size_t>(mv[1]) ||
                k < static_cast<std::size_t>(mv[2]))
                continue;
            if (S[idx(i, j, k)] != S[idx(i - mv[0], j - mv[1], k - mv[2])] + gain(i, j, k, mv)) continue;
            ra += mv[0] ? a[i - 1] : '-';
            rb += mv[1] ? b[j - 1] : '-';
            rc += mv[2] ? c[k - 1] : '-';
            i -= static_cast<std::size_t>(mv[0]);
            j -= static_cast<std::size_t>(mv[1]);
            k -= static_cast<std::size_t>(mv[2]);
            break;
        }
    }
    std::reverse(ra.begin(), ra.end());
    std::reverse(rb.begin(), rb.end());
    std::reverse(rc.begin(), rc.end());
    std::cout << S[idx(n1, n2, n3)] << '\n' << ra << '\n' << rb << '\n' << rc << '\n';
}
```

```hint
Store the 3-D table in one `std::vector<int>` with an index function `(i·(n2+1) + j)·(n3+1) + k`.
```

```hint
Represent the 7 moves as an array of `{di, dj, dk}` in the preference order. The same array drives the
fill (take the maximum) and the traceback (take the first move that explains the value).
```

```stdin
ATATCCG
TCCGA
ATGTACTG
```

```expected
3
AT-ATCCG-
-T---CCGA
ATGTACTG-
```

```stdin
AAAA
AAAA
AAAA
```

```expected hidden
4
AAAA
AAAA
AAAA
```

```stdin
ACG
TTT
GCA
```

```expected hidden
0
ACG
TTT
GCA
```

```stdin
GATTACA
GTTCA
ATTAC
```

```expected hidden
3
GATTACA
-GTT-CA
-ATTAC-
```
:::

:::exercise Count the optimal alignments {hard}
Two sequences usually have many optimal global alignments, which is why tie-breaking rules exist at all.
Count them.

Use global alignment with match, mismatch and a linear gap penalty. Two alignments are different if
their columns differ (for example `A-` over `-A` and `-A` over `A-` are different). Count the alignments
that reach the optimal score, **modulo 1,000,000,007**.

**Input:** line 1: `MATCH MISMATCH GAP`. Lines 2 and 3: the sequences (either may be empty).
**Output:** `score S` and `count C`.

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
#include <vector>

int main() {
    int match = 1, mismatch = -1, gap = -1;
    std::cin >> match >> mismatch >> gap;
    std::string a, b, rest;
    std::getline(std::cin, rest);
    std::getline(std::cin, a);
    std::getline(std::cin, b);
    const std::size_t n = a.size(), m = b.size();
    const long long MOD = 1'000'000'007;
    std::vector<std::vector<long long>> S(n + 1, std::vector<long long>(m + 1)), C = S;
    for (std::size_t i = 0; i <= n; ++i) {
        S[i][0] = static_cast<long long>(i) * gap;
        C[i][0] = 1;
    }
    for (std::size_t j = 0; j <= m; ++j) {
        S[0][j] = static_cast<long long>(j) * gap;
        C[0][j] = 1;
    }
    for (std::size_t i = 1; i <= n; ++i)
        for (std::size_t j = 1; j <= m; ++j) {
            const long long diag = S[i - 1][j - 1] + (a[i - 1] == b[j - 1] ? match : mismatch);
            const long long up = S[i - 1][j] + gap, left = S[i][j - 1] + gap;
            const long long best = std::max({diag, up, left});
            long long count = 0;
            if (diag == best) count += C[i - 1][j - 1];
            if (up == best) count += C[i - 1][j];
            if (left == best) count += C[i][j - 1];
            S[i][j] = best;
            C[i][j] = count % MOD;
        }
    std::cout << "score " << S[n][m] << "\ncount " << C[n][m] << '\n';
}
```

```hint
Alongside the score table keep a count table: `C[i][j]` is the number of optimal alignments of the two
prefixes. It is the sum of the counts of the predecessors that achieve the maximum.
```

```hint
On the borders there is exactly one alignment (all gaps), so `C[i][0] = C[0][j] = 1`. Take the modulus
after each sum to stay within 64 bits.
```

```stdin
1 -1 -1
AC
CA
```

```expected
score -1
count 2
```

```stdin
1 -1 -2
GATTACA
GATACAT
```

```expected hidden
score 2
count 2
```

```stdin
0 0 0
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
```

```expected hidden
score 0
count 577567925
```

```stdin
1 -1 -1

ACGT
```

```expected hidden
score -4
count 1
```
:::
