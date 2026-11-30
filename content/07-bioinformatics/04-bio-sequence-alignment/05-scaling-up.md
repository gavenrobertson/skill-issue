---
title: "Scaling Up: Linear Space, Bands and BLAST"
summary: How alignment copes with long sequences and huge databases, Hirschberg's linear-space divide and conquer, banded alignment around the diagonal, and BLAST's seed-and-extend heuristic with X-drop extension and E-values.
---

## The quadratic wall

Dynamic programming is exact but costs O(n·m) time and, with a full traceback table, O(n·m) memory.

| Task | Cells | Feasible? |
| --- | --- | --- |
| two 500-residue proteins | 2.5 × 10⁵ | instantly |
| a 150-base read against a 10 kb region | 1.5 × 10⁶ | instantly |
| two 5 Mb bacterial genomes | 2.5 × 10¹³ | hours of CPU; 100 TB for a full table |
| a protein against all of UniProt (about 2.5 × 10⁸ residues) | 10¹¹ per query | too slow for interactive use |

There are three standard escapes: save **memory** without losing exactness (Hirschberg), save **time**
when the answer is known to be near the diagonal (banding), and give up guaranteed optimality for
speed with **heuristics** (BLAST and every modern read mapper).

## Hirschberg: the alignment in linear space

Computing the **score** needs only two rows. The traceback seemed to need the whole table, but
Hirschberg (1975) showed how to recover the alignment in O(n + m) memory, at about twice the time.

Split `b` at its middle column `mid = m/2`. Every alignment path crosses that column somewhere.

1. Run the two-row algorithm **forward** on `a` and `b[1..mid]`; the last row gives, for every `i`,
   `F[i] = score(a[1..i], b[1..mid])`.
2. Run it **backward** (on the reversed strings) on `a` and `b[mid+1..m]`, giving
   `B[i] = score(a[i+1..n], b[mid+1..m])`.
3. The optimal path crosses the middle column at the row `i*` that maximizes `F[i] + B[i]`, and that
   maximum equals the optimal score.
4. Recurse: align `a[1..i*]` with `b[1..mid]`, and `a[i*+1..n]` with `b[mid+1..m]`, then concatenate.

Each level of the recursion does work proportional to the area of the remaining sub-problems, which
halves every level, so the total is about `2·n·m`. The memory is a couple of rows plus the recursion
stack. Programs like EMBOSS `stretcher` use it to align whole genomes or chromosomes exactly.

> **Note:** Hirschberg returns *an* optimal alignment, but when several exist it may not be the same one
> that a full-table traceback with "diagonal, up, left" would pick, because it fixes the crossing row
> first. Specifications that demand one exact alignment have to define tie-breaking for the middle row
> as well.

## Banded alignment

If two sequences are similar, an optimal path never strays far from the main diagonal. For edit
distance this is exact: every step away from the diagonal is an insertion or a deletion, so a path with
at most `w` edits stays within `|i − j| <= w`. Filling only that **band** costs O(n·w) instead of
O(n·m):

```
w = 2       j →
        . . .
      i . . . .
      ↓ . . . . .
          . . . . .        only cells with |i − j| <= 2
            . . . . .
```

Cells outside the band are treated as unreachable (+∞ for a distance, −∞ for a score). Read mappers
use banding constantly: once seeds have located a read, the expected number of differences is small,
so a narrow band around the seed's diagonal suffices. If the band is too narrow, the result is still a
valid alignment, just possibly not the optimal one; the result is guaranteed exact only when the
optimum fits in the band.

## BLAST: seed and extend

The **Basic Local Alignment Search Tool** (Altschul et al., 1990) is probably the most used program in
bioinformatics. It finds local alignments between a query and a database in a tiny fraction of the
Smith–Waterman time by betting that real alignments contain **short exact (or near-exact) matches**:

1. **Seed.** Break the query into words of length `w` (11 for DNA with `blastn`, 28 for `megablast`,
   3 for proteins). For proteins BLAST also adds **neighborhood words**: all 3-mers that score at least
   a threshold `T` (11 by default) against a query word with BLOSUM62, so `PQG` also seeds on `PEG`.
2. **Scan.** Look up every word of the database in a hash table of the query's words. Each hit is a
   pair `(query position, database position)`, lying on a **diagonal** `d = database position − query
   position`.
3. **Ungapped extension with X-drop.** Extend each hit to the right and to the left, adding the score
   of each aligned pair, and remember the best total seen. Stop when the running score falls more than
   `X` below the best: further extension would have to recover that much just to break even. Keep the
   extension up to where the best was reached. The result is a **high-scoring segment pair (HSP)**.
   Hits that fall inside an HSP already found on the same diagonal are skipped.
4. **Gapped extension.** HSPs that score high enough are re-extended with a banded, X-drop version of
   Smith–Waterman with affine gaps.
5. **Statistics.** Each alignment gets an **E-value**: the number of alignments at least that good
   expected by chance in a database of that size, `E = K·m·n·e^(−λS)` (Karlin–Altschul), where `m` and
   `n` are the query and database lengths and `λ`, `K` depend on the scoring scheme. An E-value of
   10⁻²⁰ is overwhelming evidence of homology; E = 5 is noise.

```cpp run
#include <iostream>
#include <string>

// Ungapped X-drop extension of an exact seed a[qs..qs+w) == b[ss..ss+w), 0-based.
int main() {
    const std::string q = "TTGACCGATTACAGGATCCAATG", s = "CCCGACGGATTACAGGTTCCATGGG";
    const std::size_t qs = 7, ss = 8, w = 6;   // seed "ATTACA"
    const int match = 1, mismatch = -2, X = 3;
    auto score = [&](std::size_t i, std::size_t j) { return q[i] == s[j] ? match : mismatch; };

    int seed = 0;
    for (std::size_t k = 0; k < w; ++k) seed += score(qs + k, ss + k);

    int run = 0, best_right = 0;
    std::size_t right = 0;   // number of extra columns on the right
    for (std::size_t k = 1; qs + w - 1 + k < q.size() && ss + w - 1 + k < s.size(); ++k) {
        run += score(qs + w - 1 + k, ss + w - 1 + k);
        if (run > best_right) best_right = run, right = k;
        if (best_right - run > X) break;
    }
    run = 0;
    int best_left = 0;
    std::size_t left = 0;
    for (std::size_t k = 1; k <= qs && k <= ss; ++k) {
        run += score(qs - k, ss - k);
        if (run > best_left) best_left = run, left = k;
        if (best_left - run > X) break;
    }
    std::size_t len = left + w + right;
    std::cout << "HSP score " << seed + best_left + best_right << '\n'
              << "query   " << qs - left + 1 << ' ' << q.substr(qs - left, len) << '\n'
              << "subject " << ss - left + 1 << ' ' << s.substr(ss - left, len) << '\n';
}
```

```output
HSP score 12
query   3 GACCGATTACAGGATCCA
subject 4 GACGGATTACAGGTTCCA
```

The HSP is longer than the seed and includes two mismatches, because the matches around them are
worth more than the mismatches cost. BLAST trades sensitivity for speed: an alignment with no exact
seed is never found. Modern tools refine the idea with spaced seeds (MegaBLAST, PatternHunter),
minimizers (minimap2) or compressed indexes (module 5).

:::quiz
Why is a banded alignment with band width `w` guaranteed to give the true edit distance whenever that
distance is at most `w`?

- [ ] Because the band always contains the bottom-right corner.
- [x] Each step off the diagonal is an insertion or deletion, so a path with at most `w` edits can't leave the band.
- [ ] Because substitutions are not counted.
- [ ] It isn't guaranteed.

The offset `i − j` changes only on horizontal and vertical moves, which cost 1 each. A path of total
cost `<= w` changes the offset at most `w` times, so `|i − j| <= w` throughout.
:::

:::quiz
In X-drop extension with `X = 5`, the best running score so far is 12 and the current running score is 6.
What happens next?

- [ ] The extension continues while the score is positive.
- [x] The extension stops, because the score has fallen 6 below the best, more than X.
- [ ] The extension restarts from the current position.
- [ ] The HSP's score becomes 6.

`12 − 6 = 6 > 5`, so the extension stops. The HSP keeps the extent at which the best score 12 was
reached; the bad stretch after it is dropped.
:::

## Exercises

:::exercise Banded edit distance {medium}
Compute the edit distance of two strings using only the cells of the table with `|i − j| <= w`; all
other cells count as unreachable.

**Input:** line 1: `w` (`w >= 0`). Lines 2 and 3: the strings (possibly empty).
**Output:** the banded edit distance, or `out of band` if the corner `(n, m)` itself is outside the band
(`|n − m| > w`).

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    long long w;
    std::cin >> w;
    std::string a, b, rest;
    std::getline(std::cin, rest);
    std::getline(std::cin, a);
    std::getline(std::cin, b);
}
```

```cpp solution
#include <algorithm>
#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

int main() {
    long long w = 0;
    std::cin >> w;
    std::string a, b, rest;
    std::getline(std::cin, rest);
    std::getline(std::cin, a);
    std::getline(std::cin, b);
    const long long n = static_cast<long long>(a.size()), m = static_cast<long long>(b.size());
    if (std::abs(n - m) > w) {
        std::cout << "out of band\n";
        return 0;
    }
    const long long INF = 1'000'000'000;
    // only cells with |i - j| <= w are computed; others stay INF
    std::vector<long long> prev(static_cast<std::size_t>(m + 1), INF), cur(static_cast<std::size_t>(m + 1), INF);
    for (long long j = 0; j <= std::min(m, w); ++j) prev[static_cast<std::size_t>(j)] = j;
    for (long long i = 1; i <= n; ++i) {
        std::fill(cur.begin(), cur.end(), INF);
        const long long lo = std::max(0LL, i - w), hi = std::min(m, i + w);
        for (long long j = lo; j <= hi; ++j) {
            const std::size_t uj = static_cast<std::size_t>(j);
            long long best = INF;
            if (j == 0) best = i;
            else {
                best = std::min(best, prev[uj - 1] + (a[static_cast<std::size_t>(i - 1)] != b[uj - 1]));
                best = std::min(best, cur[uj - 1] + 1);
            }
            best = std::min(best, prev[uj] + 1);
            cur[uj] = best;
        }
        std::swap(prev, cur);
    }
    std::cout << prev[static_cast<std::size_t>(m)] << '\n';
}
```

```hint
Row `i` only needs columns `max(0, i − w)` to `min(m, i + w)`. Everything else stays at a large "infinity"
value, so moves from outside the band never win.
```

```hint
The band doesn't change the answer when the true distance is at most `w`, but it can make it larger
otherwise. Both behaviors appear in the tests.
```

```stdin
2
ACGTACGT
CGTACGTA
```

```expected
2
```

```stdin
0
ACGTACGT
CGTACGTA
```

```expected hidden
8
```

```stdin
1
AAAA
AA
```

```expected hidden
out of band
```

```stdin
1
GATTACAGATTACA
GATTACGATTTACA
```

```expected hidden
2
```

```stdin
3

AC
```

```expected hidden
2
```
:::

:::exercise The middle row of Hirschberg {medium}
Implement the core step of Hirschberg's algorithm for global alignment with a linear gap penalty.

Let `mid = m / 2` (integer division), where `m` is the length of `b`. Compute, in **linear space**,
`F[i] = score(a[1..i], b[1..mid])` for every `i` from 0 to `n` (a forward two-row pass), and
`B[i] = score(a[i+1..n], b[mid+1..m])` (a two-row pass over the reversed suffixes). Find the row `i*`
that maximizes `F[i] + B[i]`; on a tie, the smallest `i`.

**Input:** line 1: `MATCH MISMATCH GAP`. Lines 2 and 3: `a` and `b`.
**Output:** `mid MID row I score S`, where `S = F[i*] + B[i*]` (which equals the optimal global score).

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
#include <utility>
#include <vector>

// Last column of the global DP between x and y, i.e. score(x[1..i], y) for every i, in linear space.
std::vector<long long> last_column(const std::string& x, const std::string& y, int match, int mismatch, int gap) {
    const std::size_t n = x.size(), m = y.size();
    // iterate over y in the outer loop so that the kept vector is indexed by positions of x
    std::vector<long long> prev(n + 1), cur(n + 1);
    for (std::size_t i = 0; i <= n; ++i) prev[i] = static_cast<long long>(i) * gap;
    for (std::size_t j = 1; j <= m; ++j) {
        cur[0] = static_cast<long long>(j) * gap;
        for (std::size_t i = 1; i <= n; ++i)
            cur[i] = std::max({prev[i - 1] + (x[i - 1] == y[j - 1] ? match : mismatch), prev[i] + gap, cur[i - 1] + gap});
        std::swap(prev, cur);
    }
    return prev;
}

int main() {
    int match = 1, mismatch = -1, gap = -2;
    std::string a, b;
    std::cin >> match >> mismatch >> gap >> a >> b;
    const std::size_t n = a.size(), mid = b.size() / 2;
    const auto F = last_column(a, b.substr(0, mid), match, mismatch, gap);
    std::string ra(a.rbegin(), a.rend()), rb(b.rbegin(), b.rend());
    const auto R = last_column(ra, rb.substr(0, b.size() - mid), match, mismatch, gap);   // R[k] = score of last k of a
    std::size_t best_i = 0;
    long long best = F[0] + R[n];
    for (std::size_t i = 1; i <= n; ++i) {
        long long v = F[i] + R[n - i];
        if (v > best) {
            best = v;
            best_i = i;
        }
    }
    std::cout << "mid " << mid << " row " << best_i << " score " << best << '\n';
}
```

```hint
The backward scores are forward scores of the reversed strings: `B[i]` is the score of the **last**
`n − i` characters of `a` against the last `m − mid` characters of `b`, so `B[i] = R[n − i]` where `R`
comes from aligning `reverse(a)` with `reverse(b[mid+1..m])`.
```

```hint
To get a score for **every** prefix of `a` against a fixed part of `b` with a two-row pass, make `b` the
outer loop and keep a vector indexed by positions in `a`.
```

```stdin
1 -1 -2
GATTACA
GATACAT
```

```expected
mid 3 row 3 score 2
```

```stdin
2 -1 -2
ACGTTGCA
ACTTGA
```

```expected hidden
mid 3 row 4 score 8
```

```stdin
1 -1 -1
AAAA
TTTTTT
```

```expected hidden
mid 3 row 1 score -6
```
:::

:::exercise X-drop extension of a seed {medium}
Extend a seed into an ungapped high-scoring segment pair, BLAST style.

The seed is `w` aligned columns starting at 1-based positions `QS` in the query and `SS` in the subject.
Its score is the sum of `s(x, y)` over its columns (`MATCH` if equal, `MISMATCH` otherwise). Extend to
the **right**, one column at a time, keeping a running total of the extension's gain and the best gain
seen (initially 0, with an extension of 0 columns). After adding each column: if the running gain is
**greater** than the best, the best becomes it (and the extension that long); then, if `best − running > X`,
stop. Also stop at the end of either sequence. Extend to the **left** in the same way, independently.

**Input:** line 1: `MATCH MISMATCH X`. Lines 2 and 3: query and subject. Line 4: `QS SS W`.
**Output:** `QSTART QEND SSTART SEND SCORE` for the HSP (1-based inclusive), where
`SCORE = seed + best left gain + best right gain`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int match, mismatch, x;
    std::string q, s;
    std::size_t qs, ss, w;
    std::cin >> match >> mismatch >> x >> q >> s >> qs >> ss >> w;
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    int match = 1, mismatch = -2, x = 3;
    std::string q, s;
    std::size_t qs = 1, ss = 1, w = 1;
    std::cin >> match >> mismatch >> x >> q >> s >> qs >> ss >> w;
    --qs;   // to 0-based
    --ss;
    auto score = [&](std::size_t i, std::size_t j) { return q[i] == s[j] ? match : mismatch; };
    int seed = 0;
    for (std::size_t k = 0; k < w; ++k) seed += score(qs + k, ss + k);

    int run = 0, best_right = 0;
    std::size_t right = 0;
    for (std::size_t k = 1; qs + w - 1 + k < q.size() && ss + w - 1 + k < s.size(); ++k) {
        run += score(qs + w - 1 + k, ss + w - 1 + k);
        if (run > best_right) {
            best_right = run;
            right = k;
        }
        if (best_right - run > x) break;
    }
    run = 0;
    int best_left = 0;
    std::size_t left = 0;
    for (std::size_t k = 1; k <= qs && k <= ss; ++k) {
        run += score(qs - k, ss - k);
        if (run > best_left) {
            best_left = run;
            left = k;
        }
        if (best_left - run > x) break;
    }
    std::cout << qs - left + 1 << ' ' << qs + w + right << ' ' << ss - left + 1 << ' ' << ss + w + right << ' '
              << seed + best_left + best_right << '\n';
}
```

```hint
Write the right extension first: column `k` (k = 1, 2, ...) is query position `qs + w − 1 + k` and
subject position `ss + w − 1 + k` (0-based). The left extension uses `qs − k` and `ss − k`.
```

```hint
The best gain starts at 0, so an extension that only loses is simply not taken.
```

```stdin
1 -2 3
TTGACCGATTACAGGATCCAATG
CCCGACGGATTACAGGTTCCATGGG
8 9 6
```

```expected
3 20 4 21 12
```

```stdin
1 -1 0
ACGTACGT
ACGTACGT
3 3 2
```

```expected hidden
1 8 1 8 8
```

```stdin
2 -3 2
GGGGAAAACCCC
TTTTAAAATTTT
5 5 4
```

```expected hidden
5 8 5 8 8
```

```stdin
1 -1 1
ACGTTTGCATCA
ACGATTGCAACA
5 5 4
```

```expected hidden
1 12 1 12 8
```
:::
