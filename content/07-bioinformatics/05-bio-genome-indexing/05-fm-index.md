---
title: The FM-Index
summary: Searching a pattern directly in the BWT with backward search, compressing the occurrence table with checkpoints, recovering positions from a sampled suffix array, and how BWA and Bowtie map reads with it.
---

## Searching inside the BWT

Ferragina and Manzini (2000) noticed that the LF mapping does more than invert the BWT: it can **search**
it. Their **FM-index** needs only three things:

- `L`, the BWT itself,
- the table `C[c]`: how many characters of `T$` are smaller than `c`,
- `Occ(c, r)`: how many times `c` occurs in `L[0..r)`.

Recall that the rows of the Burrows–Wheeler matrix are the sorted suffixes. The rows whose suffix starts
with a string `S` form a contiguous range `[top, bot)`. **Backward search** computes that range for longer
and longer suffixes of the pattern `P`, from its last character to its first:

> If `[top, bot)` are the rows starting with `S`, then the rows starting with `cS` are
> `[C[c] + Occ(c, top), C[c] + Occ(c, bot))`.

The rows starting with `S` whose last character `L[r]` is `c` are exactly the rows where `cS` occurs in
the text, and the LF mapping sends them, **in order**, to the rows starting with `cS`. The first of those
lands at `C[c] + Occ(c, top)` (the `c`s above `top` come first), and the range is as long as the number of
`c`s in `L[top..bot)`, which is `Occ(c, bot) - Occ(c, top)`.

Start with the full range `[0, n)` (the empty string prefixes every row) and apply the rule for
`c = P[m-1], P[m-2], ..., P[0]`. If the range becomes empty, `P` doesn't occur. Otherwise `bot - top` is the
number of occurrences. That is `m` steps of O(1) each: **O(m) per query, independent of the genome's
length.**

```cpp run
#include <algorithm>
#include <array>
#include <iostream>
#include <numeric>
#include <string>
#include <string_view>
#include <vector>

struct FMIndex {
    std::string L;
    std::array<int, 256> C{};
    std::vector<std::array<int, 256>> occ;   // occ[r][c] = count of c in L[0..r): the naive full table

    explicit FMIndex(const std::string& t) {           // t ends with '$'
        std::string_view v = t;
        std::vector<int> sa(t.size());
        std::iota(sa.begin(), sa.end(), 0);
        std::sort(sa.begin(), sa.end(), [v](int a, int b) { return v.substr(a) < v.substr(b); });
        for (int s : sa) L += s == 0 ? '$' : t[s - 1];

        occ.assign(L.size() + 1, {});
        for (std::size_t r = 0; r < L.size(); ++r) {
            occ[r + 1] = occ[r];
            ++occ[r + 1][static_cast<unsigned char>(L[r])];
        }
        for (int c = 1; c < 256; ++c) C[c] = C[c - 1] + occ[L.size()][c - 1];
    }

    int count(const std::string& p, bool trace = false) const {
        int top = 0, bot = static_cast<int>(L.size());
        for (std::size_t i = p.size(); i-- > 0;) {
            unsigned char c = static_cast<unsigned char>(p[i]);
            top = C[c] + occ[top][c];
            bot = C[c] + occ[bot][c];
            if (trace) std::cout << "  after '" << p.substr(i) << "': [" << top << ", " << bot << ")\n";
            if (top >= bot) return 0;
        }
        return bot - top;
    }
};

int main() {
    FMIndex fm("GATAGACA$");
    std::cout << "BWT " << fm.L << '\n';
    std::cout << "GAC:\n";
    int n = fm.count("GAC", true);
    std::cout << "count = " << n << '\n';
    for (std::string p : {"A", "GA", "ATA", "TAG", "CAT"}) std::cout << p << ": " << fm.count(p) << '\n';
}
```

```output
BWT ACGTGAA$A
GAC:
  after 'C': [5, 6)
  after 'AC': [2, 3)
  after 'GAC': [6, 7)
count = 1
A: 4
GA: 2
ATA: 1
TAG: 1
CAT: 0
```

Compare with the suffix array table from two lessons ago. The search for `GAC` narrows the full range
`[0, 9)` to `[5, 6)`, the one row starting with `C` (`CA$`), then to `[2, 3)`, the row `ACA$`, and finally
to `[6, 7)`, the row `GACA$`. Each step prepends one character and jumps with the LF mapping.

## Shrinking the occurrence table: checkpoints

The full `Occ` table above stores one counter per character per row: for DNA, four 32-bit integers per base,
16 bytes per base, 50 GB for a human genome. Worse than the suffix array we were trying to beat!

The fix is **checkpoints**: store `Occ(c, r)` only for rows `r` that are multiples of some `K`, and count
the rest on the fly:

> `Occ(c, r) = Occ(c, K·⌊r/K⌋) + (number of c in L[K·⌊r/K⌋ .. r))`

That costs at most `K - 1` character comparisons per lookup. With `K = 128` the checkpoints take
4 × 4 bytes / 128 = 1/8 byte per base. Real implementations store `L` packed at 2 bits per base and count
the leftover stretch with bit tricks and a `popcount` instruction, so a lookup is a handful of machine
instructions.

```cpp run
#include <array>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

class CheckpointedOcc {
public:
    CheckpointedOcc(std::string L, int K) : L_(std::move(L)), K_(K) {
        std::array<int, 4> running{};
        for (std::size_t r = 0; r <= L_.size(); ++r) {
            if (r % static_cast<std::size_t>(K_) == 0) cp_.push_back(running);
            if (r < L_.size() && L_[r] != '$') ++running[code(L_[r])];
        }
    }

    // number of c in L[0..r)
    int occ(char c, std::size_t r) const {
        std::size_t base = r / static_cast<std::size_t>(K_);
        int n = cp_[base][code(c)];
        for (std::size_t i = base * static_cast<std::size_t>(K_); i < r; ++i) n += L_[i] == c;
        return n;
    }

    std::size_t checkpoints() const { return cp_.size(); }

private:
    static int code(char c) { return c == 'A' ? 0 : c == 'C' ? 1 : c == 'G' ? 2 : 3; }
    std::string L_;
    int K_;
    std::vector<std::array<int, 4>> cp_;
};

int main() {
    CheckpointedOcc occ("ACGTGAA$A", 4);
    std::cout << "checkpoints: " << occ.checkpoints() << '\n';
    for (std::size_t r = 0; r <= 9; ++r) std::cout << occ.occ('A', r) << ' ';
    std::cout << '\n';
}
```

```output
checkpoints: 3
0 1 1 1 1 1 2 3 3 4
```

## Finding *where*: a sampled suffix array

Backward search gives a range of rows. To report positions we need `SA[r]` for each row, and the whole suffix
array is exactly the 12 GB we wanted to avoid. Keep a **sample** instead: store `SA[r]` only when
`SA[r]` is a multiple of `s` (say every 32nd text position).

For an unsampled row, walk with the LF mapping. `LF(r)` is the row of the suffix that starts **one
position earlier** in the text. So after `k` LF steps we reach row `r'` with `SA[r'] = SA[r] - k`. Keep
stepping until the row is sampled:

> `SA[r] = SA[r'] + k`, where `r'` is the first sampled row reached after `k` LF steps.

Since every `s`-th text position is sampled, it takes fewer than `s` steps. Position 0 is always sampled
(0 is a multiple of everything), so we never step past the start of the text. The trade-off is explicit:
memory `n / s` integers, time up to `s` LF steps per reported occurrence.

## Putting it together: the size of a genome index

| Component | Bits per base (typical) | Human genome |
| --- | --- | --- |
| BWT, 2 bits per base | 2 | 0.8 GB |
| Occ checkpoints (K = 128) | 1 | 0.4 GB |
| Sampled SA (s = 32) | 1 | 0.4 GB |
| **Total** | **about 4** | **under 2 GB** |

Compare 12 GB for a plain suffix array and 60 GB for a suffix tree. That's why the FM-index runs on a
laptop.

## How short-read aligners use it

**Bowtie** (Langmead et al., 2009) searches each read backward through the FM-index. Real reads have
sequencing errors and real genomes differ from the reference, so exact matching isn't enough: when the
range becomes empty, Bowtie **backtracks**, substituting a different base at some position (preferring
positions where the base quality is low) and continuing the search. To keep backtracking cheap it also
indexes the **reversed** genome, so that mismatches can be explored in whichever half of the read is
cheaper.

**BWA** (Li and Durbin, 2009) started the same way (BWA-backtrack). Its successor **BWA-MEM** uses the
FM-index to find **seeds**: maximal exact matches between the read and the genome, found with a
bidirectional FM-index of the genome plus its reverse complement, so that one index serves both strands.
Seeds are chained, and the gaps between them are filled with banded **Smith–Waterman** alignment with
affine gap penalties, exactly the algorithms of the sequence-alignment module. **Bowtie 2** works the same
way: FM-index seeds, then SIMD-accelerated dynamic programming.

The pattern is the same in all of them: **the FM-index proposes candidate positions in O(m) time; dynamic
programming verifies and scores them.** Multi-mapping reads (those in repeats) show up as ranges with more
than one row, and aligners report a **mapping quality** that is low when the best hit is not much better
than the second best.

:::quiz
During backward search for `P`, the range `[top, bot)` becomes empty after processing `P[5..]`. What can
you conclude?

- [ ] `P[0..5)` does not occur in `T`.
- [x] `P[5..]` does not occur in `T`, so `P` doesn't either.
- [ ] `P` occurs exactly 5 times.
- [ ] You need to restart the search from `P[0]`.

The range after processing `P[i..]` holds the rows starting with `P[i..]`. If no row starts with `P[5..]`,
that suffix of the pattern is absent from the text, and so is any string containing it.
:::

:::quiz
With a suffix-array sample rate of `s = 16`, what is the maximum number of LF steps needed to recover one
`SA[r]`?

- [ ] 1
- [x] 15
- [ ] 16
- [ ] log₂ n

Text positions `0, 16, 32, ...` are sampled. From any position `p` you step back to `p - 1, p - 2, ...`
and reach a multiple of 16 after at most 15 steps.
:::

## Exercises

:::exercise Count from the BWT alone {easy}
You are given only the BWT `L` of `T$`. Build `C` and a full `Occ` table, then count each query pattern with
backward search.

**Input:** the BWT on the first line (letters `ACGT` and one `$`, length at most 10 000), then `q`, then `q`
patterns (non-empty, letters `ACGT`).
**Output:** one line per pattern: `<pattern> <count>`.

```cpp starter
#include <array>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string L;
    std::cin >> L;
    int q;
    std::cin >> q;
    for (int i = 0; i < q; ++i) {
        std::string p;
        std::cin >> p;
        std::cout << p << ' ' << 0 << '\n';
    }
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
    std::size_t n = L.size();
    std::vector<std::array<int, 256>> occ(n + 1);
    for (std::size_t r = 0; r < n; ++r) {
        occ[r + 1] = occ[r];
        ++occ[r + 1][static_cast<unsigned char>(L[r])];
    }
    std::array<int, 256> C{};
    for (int c = 1; c < 256; ++c) C[c] = C[c - 1] + occ[n][c - 1];

    int q;
    std::cin >> q;
    for (int i = 0; i < q; ++i) {
        std::string p;
        std::cin >> p;
        int top = 0, bot = static_cast<int>(n);
        for (std::size_t k = p.size(); k-- > 0 && top < bot;) {
            unsigned char c = static_cast<unsigned char>(p[k]);
            top = C[c] + occ[static_cast<std::size_t>(top)][c];
            bot = C[c] + occ[static_cast<std::size_t>(bot)][c];
        }
        std::cout << p << ' ' << (top < bot ? bot - top : 0) << '\n';
    }
}
```

```hint
`occ[r][c]` for `r` from `0` to `n` (inclusive): `occ[0]` is all zeros and `occ[r + 1]` is `occ[r]` plus
`L[r]`.
```

```hint
Process the pattern **from its last character to its first**:
`top = C[c] + occ[top][c]; bot = C[c] + occ[bot][c];`.
```

```stdin
ACGTGAA$A
5
A
GA
GAC
TAG
CAT
```

```expected
A 4
GA 2
GAC 1
TAG 1
CAT 0
```

```stdin
GGGGGGG$AAAAAAACCCCCCC
4
ACG
GACGA
CGACGACGACGACGACGACG
T
```

```expected
ACG 7
GACGA 5
CGACGACGACGACGACGACG 1
T 0
```

```stdin
AAAA$
3
A
AAAA
AAAAA
```

```expected hidden
A 4
AAAA 1
AAAAA 0
```
:::

:::exercise Occ with checkpoints {medium}
Implement `Occ(c, r)` with checkpoints: store the counts of `A`, `C`, `G`, `T` in `L[0..r)` only for rows
`r = 0, K, 2K, ...` (every multiple of `K` up to and including `n` if it is one), and count the leftover
stretch of `L` directly.

**Input:** the BWT `L` (letters `ACGT` and one `$`), the checkpoint interval `K` (`K >= 1`), then `q`, then
`q` queries `c r` with `c` one of `ACGT` and `0 <= r <= |L|`.
**Output:** first `checkpoints: N`, the number of stored checkpoint rows. Then one line per query with
`Occ(c, r)`.

```cpp starter
#include <array>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string L;
    int K;
    std::cin >> L >> K;
}
```

```cpp solution
#include <array>
#include <iostream>
#include <string>
#include <vector>

int code(char c) { return c == 'A' ? 0 : c == 'C' ? 1 : c == 'G' ? 2 : 3; }

int main() {
    std::string L;
    std::size_t K;
    std::cin >> L >> K;
    std::vector<std::array<int, 4>> cp;
    std::array<int, 4> running{};
    for (std::size_t r = 0; r <= L.size(); ++r) {
        if (r % K == 0) cp.push_back(running);
        if (r < L.size() && L[r] != '$') ++running[code(L[r])];
    }
    std::cout << "checkpoints: " << cp.size() << '\n';
    int q;
    std::cin >> q;
    for (int i = 0; i < q; ++i) {
        char c;
        std::size_t r;
        std::cin >> c >> r;
        std::size_t base = r / K;
        int n = cp[base][code(c)];
        for (std::size_t j = base * K; j < r; ++j) n += L[j] == c;
        std::cout << n << '\n';
    }
}
```

```hint
While scanning `L` once, push the running counts whenever `r % K == 0`, **before** adding `L[r]`, so that
checkpoint `j` holds the counts of `L[0 .. j·K)`.
```

```hint
For a query, start from checkpoint `r / K` and add the matches in `L[(r / K)·K .. r)`.
```

```stdin
ACGTGAA$A
4
5
A 0
A 9
G 5
T 4
C 2
```

```expected
checkpoints: 3
0
4
2
1
1
```

```stdin
GGGGGGG$AAAAAAACCCCCCC
5
4
G 22
A 15
A 8
C 16
```

```expected
checkpoints: 5
7
7
0
1
```

```stdin
TTTT$
1
3
T 5
T 2
A 5
```

```expected hidden
checkpoints: 6
4
2
0
```

```stdin
AC$G
10
2
G 4
A 1
```

```expected hidden
checkpoints: 1
1
1
```
:::

:::exercise Locate with a sampled suffix array {hard}
Build an FM-index for `T$` that keeps the suffix array only for rows whose value is a multiple of `s`. Answer
each query by backward search, then recover each position by walking LF steps to a sampled row.

Precisely: for a row `r` in the result range, if `SA[r]` is sampled, it costs 0 steps. Otherwise replace `r`
by `LF(r) = C[L[r]] + Occ(L[r], r)` and count one step, until you reach a sampled row `r'`; then the position
is `SA[r'] + steps`.

**Input:** the text `T` (letters `ACGT`, length at most 5000) and the sample rate `s` (`s >= 1`), then `q`,
then `q` patterns.
**Output:** one line per pattern: the pattern, a colon, the number of occurrences, the positions in increasing
order, and finally `steps=X` where `X` is the total number of LF steps spent on this pattern's
occurrences, all separated by single spaces. For example `GA: 2 0 4 steps=1`. With no occurrences:
`TT: 0 steps=0`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string t;
    int s;
    std::cin >> t >> s;
    t += '$';
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <iostream>
#include <numeric>
#include <string>
#include <string_view>
#include <vector>

int main() {
    std::string t;
    int s;
    std::cin >> t >> s;
    t += '$';
    std::string_view v = t;
    int n = static_cast<int>(t.size());
    std::vector<int> sa(n);
    std::iota(sa.begin(), sa.end(), 0);
    std::sort(sa.begin(), sa.end(), [v](int a, int b) { return v.substr(a) < v.substr(b); });

    std::string L;
    for (int x : sa) L += x == 0 ? '$' : t[x - 1];
    std::vector<int> sample(n, -1);                 // only multiples of s are kept
    for (int r = 0; r < n; ++r)
        if (sa[r] % s == 0) sample[r] = sa[r];
    sa.clear();                                     // from here on, only the sample is used

    std::vector<std::array<int, 256>> occ(n + 1);
    for (int r = 0; r < n; ++r) {
        occ[r + 1] = occ[r];
        ++occ[r + 1][static_cast<unsigned char>(L[r])];
    }
    std::array<int, 256> C{};
    for (int c = 1; c < 256; ++c) C[c] = C[c - 1] + occ[n][c - 1];
    auto lf = [&](int r) {
        unsigned char c = static_cast<unsigned char>(L[r]);
        return C[c] + occ[r][c];
    };

    int q;
    std::cin >> q;
    for (int i = 0; i < q; ++i) {
        std::string p;
        std::cin >> p;
        int top = 0, bot = n;
        for (std::size_t k = p.size(); k-- > 0 && top < bot;) {
            unsigned char c = static_cast<unsigned char>(p[k]);
            top = C[c] + occ[top][c];
            bot = C[c] + occ[bot][c];
        }
        std::vector<int> pos;
        long long steps = 0;
        for (int r = top; r < bot; ++r) {
            int row = r, k = 0;
            while (sample[row] < 0) {
                row = lf(row);
                ++k;
            }
            pos.push_back(sample[row] + k);
            steps += k;
        }
        std::sort(pos.begin(), pos.end());
        std::cout << p << ": " << pos.size();
        for (int x : pos) std::cout << ' ' << x;
        std::cout << " steps=" << steps << '\n';
    }
}
```

```hint
Build the full suffix array once to fill the sample, then **throw it away** and use only `sample[r]` (or
`-1` for unsampled rows). That way a bug can't hide behind the full array.
```

```hint
`LF(r)` moves from the row of suffix `p` to the row of suffix `p - 1`. So after `k` steps you've moved `k`
positions to the left, and the original position is the sampled value plus `k`.
```

```hint
If `top >= bot` after backward search, the pattern doesn't occur: print the count `0` and `steps=0`.
```

```stdin
GATAGACA 3
4
GA
A
ACA
TT
```

```expected
GA: 2 0 4 steps=1
A: 4 1 3 5 7 steps=4
ACA: 1 5 steps=2
TT: 0 steps=0
```

```stdin
ACGTACGTACGTACGT 4
3
ACGT
GTAC
T
```

```expected
ACGT: 4 0 4 8 12 steps=0
GTAC: 3 2 6 10 steps=6
T: 4 3 7 11 15 steps=12
```

```stdin
GATAGACA 1
2
A
GATAGACA
```

```expected hidden
A: 4 1 3 5 7 steps=0
GATAGACA: 1 0 steps=0
```

```stdin
TTAGGGTTAGGGTTAGGGCATTAGGG 5
4
TTAGGG
GGGT
CAT
AGGGTTAGGGC
```

```expected hidden
TTAGGG: 4 0 6 12 20 steps=3
GGGT: 2 3 9 steps=7
CAT: 1 18 steps=3
AGGGTTAGGGC: 1 8 steps=3
```
:::
