---
title: "Genome Indexing: Challenges"
summary: Hard problems that put suffix arrays, LCP arrays, the BWT and the FM-index to work, from mapping FASTA reads on both strands to inverting run-length BWTs and seed-and-vote read mapping.
---

These problems are **hard**: each is a small piece of a real read mapper or genome-analysis tool. You get a
precise specification, examples and a bare skeleton; the design is up to you. Hidden tests cover the edge
cases. All of them can be solved with the code from this module's lessons (a suffix array built by sorting
is fast enough for every input here), plus the FASTA parsing and reverse complements from earlier modules.

## Warm-up: predict the output

:::quiz
What is the BWT of `ACGT$`?

- [ ] `$TGCA`
- [x] `T$ACG`
- [ ] `ACGT$`
- [ ] `TACG$`

The sorted rotations are `$ACGT`, `ACGT$`, `CGT$A`, `GT$AC`, `T$ACG`. Their last characters spell `T$ACG`.
A text with no repeated context gives a BWT with no runs at all.
:::

:::quiz
A text `T` has length 20, so `T$` has 21 rows. You run backward search for the **empty** pattern (the loop
body never executes). What range do you get, and what count?

- [ ] `[0, 0)`, count 0
- [ ] `[1, 21)`, count 20
- [x] `[0, 21)`, count 21
- [ ] It's undefined.

The search starts with the full range `[0, n)` with `n = 21`. The empty string is a prefix of every row,
**including** the `$` row, so it "occurs" 21 times: once at each of the 21 positions of `T$`. Guard against
empty patterns if your caller doesn't expect that.
:::

## Problems

:::exercise Mapping FASTA reads on both strands {hard}
Write the counting core of a read mapper. The input is all FASTA: the **first** record is the reference
genome, every following record is a read. For each read, count its exact occurrences on the forward strand
and the occurrences of its **reverse complement** (the read came from the other strand).

Details:
- A record is a header line starting with `>` followed by zero or more sequence lines. The record's
  **name** is the first word of the header after `>`.
- Reference genomes are often **soft-masked**: repeats are written in lowercase. Convert everything to
  uppercase before indexing.
- The reference may contain `N` (an unknown base). Reads contain only `ACGT`, so they never match an `N`.
- Occurrences may overlap. A read that is its own reverse complement is counted on both strands.

**Input:** FASTA text as described. The reference has at most 20 000 bases, there are at most 2000 reads, each
1 to 100 bases.
**Output:** for each read, in input order, a line `<name> +<f> -<r>` with the forward and reverse-complement
counts. Then a final line `mapped: M/Q`, where `Q` is the number of reads and `M` the number with `f + r > 0`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <cctype>
#include <iostream>
#include <numeric>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

struct Record {
    std::string name, seq;
};

class FMIndex {
public:
    explicit FMIndex(std::string t) {
        t += '$';
        std::string_view v = t;
        std::vector<int> sa(t.size());
        std::iota(sa.begin(), sa.end(), 0);
        std::sort(sa.begin(), sa.end(), [v](int a, int b) { return v.substr(a) < v.substr(b); });
        for (int s : sa) L_ += s == 0 ? '$' : t[static_cast<std::size_t>(s - 1)];
        occ_.assign(L_.size() + 1, {});
        for (std::size_t r = 0; r < L_.size(); ++r) {
            occ_[r + 1] = occ_[r];
            ++occ_[r + 1][code(L_[r])];
        }
        for (int c = 1; c < 6; ++c) C_[c] = C_[c - 1] + occ_[L_.size()][c - 1];
    }

    int count(const std::string& p) const {
        int top = 0, bot = static_cast<int>(L_.size());
        for (std::size_t k = p.size(); k-- > 0 && top < bot;) {
            int c = code(p[k]);
            top = C_[c] + occ_[static_cast<std::size_t>(top)][c];
            bot = C_[c] + occ_[static_cast<std::size_t>(bot)][c];
        }
        return top < bot ? bot - top : 0;
    }

private:
    // alphabet in sorted order: $ < A < C < G < N < T
    static int code(char c) {
        switch (c) {
            case '$': return 0;
            case 'A': return 1;
            case 'C': return 2;
            case 'G': return 3;
            case 'N': return 4;
            default: return 5;
        }
    }
    std::string L_;
    std::array<int, 6> C_{};
    std::vector<std::array<int, 6>> occ_;
};

std::string reverse_complement(const std::string& s) {
    std::string r(s.rbegin(), s.rend());
    for (char& c : r) c = c == 'A' ? 'T' : c == 'T' ? 'A' : c == 'C' ? 'G' : c == 'G' ? 'C' : c;
    return r;
}

int main() {
    std::vector<Record> recs;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;
        if (line[0] == '>') {
            std::string name = line.substr(1);
            name = name.substr(0, name.find_first_of(" \t"));
            recs.push_back({name, ""});
        } else if (!recs.empty()) {
            for (char c : line) recs.back().seq += static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
        }
    }
    if (recs.empty()) return 0;
    FMIndex fm(recs[0].seq);
    int mapped = 0;
    for (std::size_t i = 1; i < recs.size(); ++i) {
        int f = fm.count(recs[i].seq), r = fm.count(reverse_complement(recs[i].seq));
        if (f + r > 0) ++mapped;
        std::cout << recs[i].name << " +" << f << " -" << r << '\n';
    }
    std::cout << "mapped: " << mapped << '/' << recs.size() - 1 << '\n';
}
```

```hint
Parse first, index second: collect all records into a `std::vector`, uppercase the sequence lines as you
append them, then build one FM-index (or suffix array) of record 0.
```

```hint
The index alphabet is `$ A C G N T` (in ASCII order). A 6-letter alphabet works exactly like the 4-letter
one: `C` and `Occ` just have 6 columns.
```

```hint
The name ends at the first space or tab: `name.substr(0, name.find_first_of(" \t"))` works even when there
is no space (`npos` means "to the end").
```

```stdin
>chrT test reference
GCTAAAGACAATTACATAACATACACGTCAGCACGAAACTTGTTGGCC
cagtgtgaatcgcttaagggttaagtaagtgtgATGCATACGCCTTTAC
TTGCTGTGTCCACCCCATCGGACTGGCATTTTTATTACACTCAGAAACAGAAC
>r1 forward read
ACAATTACAT
>r2 from the minus strand
AGCGATTCACAC
>r3
ACA
>r4
GGGGGGGG
>r5 spans a soft-mask boundary
AAGTAAGTGTGATGCATAC
```

```expected
r1 +1 -0
r2 +0 -1
r3 +6 -5
r4 +0 -0
r5 +1 -0
mapped: 4/5
```

```stdin
>ref
ACGTNNNNACGT
>palindrome
ACGT
>across_N
GTAC
>tiny
T
```

```expected
palindrome +2 -2
across_N +0 -0
tiny +2 -2
mapped: 2/3
```

```stdin
>chr1
aaaaaaaaaa
>a3
AAA
>t3
TTT
>c
C
```

```expected hidden
a3 +8 -0
t3 +0 -8
c +0 -0
mapped: 2/3
```

```stdin
>chrM fragment
TTTCCTCATGCAATTCAAAACCATGTCCGTAATGTAGGCGAAATAGTAAACC
ATTTTACGGAGGATACCAAATTCCTCCTTATTCAGGACCTAACCTGAGGTAA
ACCAGGTCTCTCCGCCCCCTTATAAAAGCTGTTGCACCTAGCCAAGTTCAAC
>q1
GGTTTACTAT
>q2
CCTCCTTATTCAGG
>q3
ATAT
>q4
GG
>q5
TTGAACTTGGCTAGGTGCAACAGC
```

```expected hidden
q1 +0 -1
q2 +1 -0
q3 +0 -0
q4 +6 -17
q5 +0 -1
mapped: 4/5
```
:::

:::exercise Inverting a run-length BWT {hard}
Large BWTs are stored **run-length encoded**: as a list of runs `(character, length)`. Decode the runs, check
that they form a valid BWT, and invert it with the LF mapping.

A string `L` (over `A C G T $`) is a valid BWT exactly when it contains **exactly one** `$` and the LF walk
started at row 0 reads `|L| - 1` characters before it reads the `$`. (In a valid BWT the walk visits every
row once; reading `$` earlier means the walk closed a cycle without covering the whole string.)

**Input:** the number of runs `R`, then `R` lines `c len` with `c` one of `ACGT$` and `len >= 1`. Adjacent runs
may repeat a character. The decoded length is at most 200 000.
**Output:** the original text `T` (without `$`) on one line, or `invalid` if the decoded string is not a valid
BWT. If `L` is just `$`, `T` is empty: print an empty line.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int runs;
    std::cin >> runs;
}
```

```cpp solution
#include <array>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int runs;
    std::cin >> runs;
    std::string L;
    for (int i = 0; i < runs; ++i) {
        char c;
        std::size_t len;
        std::cin >> c >> len;
        L.append(len, c);
    }
    std::array<int, 256> count{};
    std::vector<int> rank(L.size());
    for (std::size_t r = 0; r < L.size(); ++r) rank[r] = count[static_cast<unsigned char>(L[r])]++;
    if (count[static_cast<unsigned char>('$')] != 1) {
        std::cout << "invalid\n";
        return 0;
    }
    std::array<int, 256> C{};
    for (int c = 1; c < 256; ++c) C[c] = C[c - 1] + count[c - 1];

    std::string t(L.size() - 1, ' ');
    std::size_t r = 0;
    for (std::size_t k = t.size(); k-- > 0;) {
        char c = L[r];
        if (c == '$') {
            std::cout << "invalid\n";
            return 0;
        }
        t[k] = c;
        r = static_cast<std::size_t>(C[static_cast<unsigned char>(c)] + rank[r]);
    }
    std::cout << t << '\n';
}
```

```hint
Decode with `L.append(len, c)`. Then it's the inversion from the BWT lesson, with two extra checks: count the
`$`s before you start, and stop with `invalid` if the walk reads a `$` too early.
```

```hint
Why is it enough to check that `$` isn't read early? LF is a permutation, and the row whose last character
is `$` maps to row 0. So the cycle through row 0 passes the `$` row right before closing. If the first
`|L| - 1` reads avoid it, the cycle has length `|L|`, which is every row.
```

```stdin
14
A 2
T 3
A 2
T 8
A 2
G 1
C 6
G 2
A 8
G 14
C 3
T 8
G 7
$ 1
```

```expected
TTAGGGTTAGGGTTAGGGTTAGGGTTAGGGTTAGGGTTAGGGTTAGGGCCCTAACCCTAACCCTAA
```

```stdin
8
A 1
C 1
T 1
G 1
A 1
$ 1
T 1
A 1
```

```expected
GATTACA
```

```stdin
3
A 1
$ 1
C 1
```

```expected
invalid
```

```stdin
7
T 1
$ 1
T 24
A 25
C 25
T 1
G 25
```

```expected hidden
ACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTT
```

```stdin
1
$ 1
```

```expected hidden

```

```stdin
3
A 2
$ 1
$ 1
```

```expected hidden
invalid
```

```stdin
1
A 5
```

```expected hidden
invalid
```
:::

:::exercise Up to k mismatches with backtracking {hard}
Bowtie-style **backtracking search**: find every position where a pattern matches the text with at most `k`
mismatches (substitutions only, no gaps), by running backward search and, at each step, trying **every**
base, not just the pattern's base, while paying one mismatch for each substitution.

A recursive function `search(i, top, bot, mm)` with "the pattern suffix `P[i+1..]` has been matched with `mm`
mismatches, giving rows `[top, bot)`" tries each base `c` of `ACGT` for position `i`, narrows the range with
`c`, adds 1 to `mm` if `c != P[i]`, and recurses if the range is non-empty and `mm <= k`. When `i` runs past
the start of the pattern, every row in the range is a hit with `mm` mismatches. Use a full suffix array to
turn rows into positions.

**Input:** the text `T` (letters `ACGT`, length at most 5000), then `k` (`0 <= k <= 3`), then `q`, then `q`
patterns (letters `ACGT`, length 1 to 50).
**Output:** for each pattern a line: the pattern, a colon, the number of hit positions, then each hit as
`pos(mm)` in increasing order of position, all separated by single spaces. For example
`GATA: 2 0(0) 4(2)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string t;
    int k, q;
    std::cin >> t >> k >> q;
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <iostream>
#include <numeric>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

struct Index {
    std::vector<int> sa;
    std::string L;
    std::array<int, 256> C{};
    std::vector<std::array<int, 256>> occ;
};

void search(const Index& ix, const std::string& p, int i, int top, int bot, int mm, int k,
            std::vector<std::pair<int, int>>& hits) {
    if (i < 0) {
        for (int r = top; r < bot; ++r) hits.emplace_back(ix.sa[static_cast<std::size_t>(r)], mm);
        return;
    }
    for (char base : {'A', 'C', 'G', 'T'}) {
        int cost = mm + (base != p[static_cast<std::size_t>(i)] ? 1 : 0);
        if (cost > k) continue;
        unsigned char c = static_cast<unsigned char>(base);
        int t2 = ix.C[c] + ix.occ[static_cast<std::size_t>(top)][c];
        int b2 = ix.C[c] + ix.occ[static_cast<std::size_t>(bot)][c];
        if (t2 < b2) search(ix, p, i - 1, t2, b2, cost, k, hits);
    }
}

int main() {
    std::string t;
    int k, q;
    std::cin >> t >> k >> q;
    t += '$';
    std::string_view v = t;
    Index ix;
    ix.sa.resize(t.size());
    std::iota(ix.sa.begin(), ix.sa.end(), 0);
    std::sort(ix.sa.begin(), ix.sa.end(), [v](int a, int b) { return v.substr(a) < v.substr(b); });
    for (int s : ix.sa) ix.L += s == 0 ? '$' : t[static_cast<std::size_t>(s - 1)];
    ix.occ.assign(ix.L.size() + 1, {});
    for (std::size_t r = 0; r < ix.L.size(); ++r) {
        ix.occ[r + 1] = ix.occ[r];
        ++ix.occ[r + 1][static_cast<unsigned char>(ix.L[r])];
    }
    for (int c = 1; c < 256; ++c) ix.C[c] = ix.C[c - 1] + ix.occ[ix.L.size()][c - 1];

    for (int j = 0; j < q; ++j) {
        std::string p;
        std::cin >> p;
        std::vector<std::pair<int, int>> hits;
        search(ix, p, static_cast<int>(p.size()) - 1, 0, static_cast<int>(ix.L.size()), 0, k, hits);
        std::sort(hits.begin(), hits.end());
        std::cout << p << ": " << hits.size();
        for (auto [pos, mm] : hits) std::cout << ' ' << pos << '(' << mm << ')';
        std::cout << '\n';
    }
}
```

```hint
Each distinct string of length `|P|` reached by the recursion is a different path, so each text position is
reported **once**: you don't need to deduplicate. Just sort the hits by position at the end.
```

```hint
Never substitute `$`: try only `A C G T`. A row range can never "match through" the sentinel, so hits never
run past the end of the text.
```

```hint
Pruning is what keeps backtracking fast: stop as soon as the range is empty or the mismatch budget is
exceeded.
```

```stdin
GATAGACA
2
3
GATA
TAG
CCCC
```

```expected
GATA: 3 0(0) 2(2) 4(1)
TAG: 3 0(2) 2(0) 4(2)
CCCC: 0
```

```stdin
ACGTACGTTCGTACGA
1
3
ACGT
TCGT
AAAA
```

```expected
ACGT: 4 0(0) 4(0) 8(1) 12(1)
TCGT: 3 0(1) 4(1) 8(0)
AAAA: 0
```

```stdin
AAAAAAAA
0
2
AAA
AAAAAAAAA
```

```expected hidden
AAA: 6 0(0) 1(0) 2(0) 3(0) 4(0) 5(0)
AAAAAAAAA: 0
```

```stdin
GCTAAAGACAATTACATAACATACACGTCAGCACGAAACTTGTTGGCCCAGTGTGAATCGCTTAAGGGTTAAGTAAGTGTGATGCATACGCC
3
4
ACATACAC
TTAAGGGTTAAG
GGGGGGGGGGGG
A
```

```expected hidden
ACATACAC: 6 3(3) 7(3) 9(3) 13(3) 18(0) 83(2)
TTAAGGGTTAAG: 1 61(0)
GGGGGGGGGGGG: 0
A: 92 0(1) 1(1) 2(1) 3(0) 4(0) 5(0) 6(1) 7(0) 8(1) 9(0) 10(0) 11(1) 12(1) 13(0) 14(1) 15(0) 16(1) 17(0) 18(0) 19(1) 20(0) 21(1) 22(0) 23(1) 24(0) 25(1) 26(1) 27(1) 28(1) 29(0) 30(1) 31(1) 32(0) 33(1) 34(1) 35(0) 36(0) 37(0) 38(1) 39(1) 40(1) 41(1) 42(1) 43(1) 44(1) 45(1) 46(1) 47(1) 48(1) 49(0) 50(1) 51(1) 52(1) 53(1) 54(1) 55(0) 56(0) 57(1) 58(1) 59(1) 60(1) 61(1) 62(1) 63(0) 64(0) 65(1) 66(1) 67(1) 68(1) 69(1) 70(0) 71(0) 72(1) 73(1) 74(0) 75(0) 76(1) 77(1) 78(1) 79(1) 80(1) 81(0) 82(1) 83(1) 84(1) 85(0) 86(1) 87(0) 88(1) 89(1) 90(1) 91(1)
```
:::

:::exercise Shortest unique substrings {hard}
When designing PCR primers or hybridization probes you want sequence that occurs **exactly once** in the
genome. Find the **shortest unique substrings** of a genome: the minimum length `L` such that some substring
of length `L` occurs exactly once, and every substring of that length that occurs exactly once.

Use the suffix array and LCP array of `T$`: the shortest prefix of the suffix in row `r` that no other suffix
shares has length `max(LCP[r], LCP[r+1]) + 1` (take `LCP[n] = 0` past the last row). It counts only if it fits
inside `T`, without the `$`.

**Input:** a text `T` (letters `ACGT`, length 1 to 5000).
**Output:** a line `length L`, then one line `pos substring` for each start position `pos` of a unique
substring of length `L`, in increasing order of `pos`.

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
    int len = static_cast<int>(t.size());
    t += '$';
    std::string_view v = t;
    int n = static_cast<int>(t.size());
    std::vector<int> sa(n), rank(n), lcp(n + 1, 0);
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
    // unique[p] = length of the shortest unique substring starting at p, or 0 if none fits in T
    std::vector<int> unique(len, 0);
    int best = len + 1;
    for (int r = 0; r < n; ++r) {
        int p = sa[r];
        if (p == len) continue;            // the "$" suffix
        int u = std::max(lcp[r], lcp[r + 1]) + 1;
        if (p + u <= len) {
            unique[p] = u;
            best = std::min(best, u);
        }
    }
    std::cout << "length " << best << '\n';
    for (int p = 0; p < len; ++p)
        if (unique[p] == best) std::cout << p << ' ' << t.substr(static_cast<std::size_t>(p), static_cast<std::size_t>(best)) << '\n';
}
```

```hint
A substring starting at `p` of length `u` is unique iff no other suffix shares its first `u` characters.
The suffixes that share the most with suffix `p` are its neighbours in the suffix array, so `u` must exceed
both `LCP[rank[p]]` and `LCP[rank[p] + 1]`.
```

```hint
The whole text `T` is always unique, so an answer always exists. A unique substring of length exactly `L`
starts at `p` iff the shortest unique substring starting at `p` has length exactly `L` (it can't be shorter,
since `L` is the minimum).
```

```stdin
ATATGCATAT
```

```expected
length 1
4 G
5 C
```

```stdin
AAAA
```

```expected
length 4
0 AAAA
```

```stdin
G
```

```expected hidden
length 1
0 G
```

```stdin
ACGTACGTTGCA
```

```expected hidden
length 2
3 TA
7 TT
8 TG
9 GC
10 CA
```

```stdin
CAGCAGCAGCAG
```

```expected hidden
length 8
2 GCAGCAGC
```
:::

:::exercise Seed-and-vote read mapper {hard}
Real aligners don't look up a whole read at once: they look up short exact **seeds** and let the hits
**vote** for where the read belongs. Implement a simple seed-and-vote mapper on top of a suffix array.

For a read `R` of length `m` and seed length `k`:

1. Seeds are the substrings at offsets `o = 0, k, 2k, ...` with `o + k <= m` (non-overlapping; a shorter
   leftover at the end is ignored).
2. For every exact occurrence `p` of a seed in the reference, the read would start at **diagonal**
   `d = p - o`. Count a vote for `d` only if the whole read fits: `0 <= d` and `d + m <= |T|`.
3. Rank candidate diagonals by **votes, descending**, ties by **diagonal, ascending**. Go through them in that
   order and pick the first whose Hamming distance between `R` and `T[d .. d+m)` is at most `D`.

**Input:** the reference `T` (letters `ACGT`, length at most 10 000), then `k` and `D`, then `q`, then `q`
reads (letters `ACGT`, length at least `k`).
**Output:** one line per read, numbered from 1: `read<i> pos=<d> mm=<h> votes=<v>` for the chosen diagonal,
or `read<i> unmapped` if no candidate qualifies (including when no seed votes at all).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string t;
    int k, D, q;
    std::cin >> t >> k >> D >> q;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <numeric>
#include <string>
#include <string_view>
#include <vector>

int main() {
    std::string t;
    int k, D, q;
    std::cin >> t >> k >> D >> q;
    std::string text = t + '$';
    std::string_view v = text;
    std::vector<int> sa(text.size());
    std::iota(sa.begin(), sa.end(), 0);
    std::sort(sa.begin(), sa.end(), [v](int a, int b) { return v.substr(a) < v.substr(b); });
    long long n = static_cast<long long>(t.size());

    for (int i = 1; i <= q; ++i) {
        std::string read;
        std::cin >> read;
        long long m = static_cast<long long>(read.size());
        std::map<long long, int> votes;
        for (long long o = 0; o + k <= m; o += k) {
            std::string_view seed = std::string_view(read).substr(static_cast<std::size_t>(o), static_cast<std::size_t>(k));
            auto cut = [&](int s) { return v.substr(static_cast<std::size_t>(s), seed.size()); };
            auto lo = std::lower_bound(sa.begin(), sa.end(), seed, [&](int s, std::string_view x) { return cut(s) < x; });
            auto hi = std::upper_bound(sa.begin(), sa.end(), seed, [&](std::string_view x, int s) { return x < cut(s); });
            for (auto it = lo; it != hi; ++it) {
                long long d = *it - o;
                if (d >= 0 && d + m <= n) ++votes[d];
            }
        }
        std::vector<std::pair<int, long long>> cand;   // (-votes, diagonal) sorts as required
        for (auto [d, c] : votes) cand.emplace_back(-c, d);
        std::sort(cand.begin(), cand.end());
        bool done = false;
        for (auto [negVotes, d] : cand) {
            int h = 0;
            for (long long j = 0; j < m; ++j) h += read[static_cast<std::size_t>(j)] != t[static_cast<std::size_t>(d + j)];
            if (h <= D) {
                std::cout << "read" << i << " pos=" << d << " mm=" << h << " votes=" << -negVotes << '\n';
                done = true;
                break;
            }
        }
        if (!done) std::cout << "read" << i << " unmapped\n";
    }
}
```

```hint
A `std::map<long long, int>` from diagonal to votes keeps everything deterministic. Then copy the entries
into a vector of `(-votes, diagonal)` pairs: sorting that vector gives exactly the required order.
```

```hint
Find each seed's occurrences with the two binary searches from the suffix array lesson. A seed that occurs
in a repeat votes for many diagonals; that's fine, the true one usually collects votes from several seeds.
```

```hint
A read whose diagonal would start before 0 or run past the end of the reference cannot vote there: check
`d >= 0 && d + m <= |T|` before counting.
```

```stdin
GCTAAAGACAATTACATAACATACACGTCAGCACGAAACTTGTTGGCC
4 2
4
ACAATTACATAA
ACAATAACATAA
GGGGCCCCGGGG
TTGTTGGCC
```

```expected
read1 pos=7 mm=0 votes=3
read2 pos=7 mm=1 votes=2
read3 unmapped
read4 pos=39 mm=0 votes=2
```

```stdin
ACGTACGTACGTTTTTACGTACGA
4 1
3
ACGTACGA
TTTTACGT
ACGTACGTACGT
```

```expected
read1 pos=16 mm=0 votes=2
read2 pos=12 mm=0 votes=2
read3 pos=0 mm=0 votes=3
```

```stdin
AAAAAAAAAA
3 0
2
AAAAAAAAAAA
AAAAA
```

```expected hidden
read1 unmapped
read2 pos=0 mm=0 votes=1
```

```stdin
TTTCCTCATGCAATTCAAAACCATGTCCGTAATGTAGGCGAAATAGTAAACCATTTTACGGAGGATACCAAATTCCTCCTTATTCAGG
5 3
4
CATGCAATTGAAAACCATG
GGCGAAATAGTAAACCATTTTACGGAGG
CCAAATTCCTCCTTATTCAGGTT
GTAATGTAGGCGTTTTAGTAAAC
```

```expected hidden
read1 pos=6 mm=1 votes=2
read2 pos=36 mm=0 votes=5
read3 unmapped
read4 pos=28 mm=3 votes=3
```
:::
