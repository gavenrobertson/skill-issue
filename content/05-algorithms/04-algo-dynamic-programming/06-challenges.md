---
title: "Dynamic Programming: Challenges"
summary: Six contest problems where the hard part is the state. Nested envelopes via LIS, a knapsack with a billion capacity, elevator rides over subsets, the best meeting point of a tree by rerooting, a two-modulus digit DP and cutting a stick in the cheapest order.
---

In every problem below the obvious DP (or the obvious brute force) is far too big. The work is in
choosing a **different state**: sort first and the 2D problem becomes LIS; index by value instead of
weight; store a pair per subset; compute all roots at once; track two remainders; split by the last
cut. Some inputs come from the course generator:

```cpp
std::uint64_t state = seed;
auto next = [&state]() -> std::uint64_t {
    state = state * 6364136223846793005ULL + 1442695040888963407ULL;
    return state >> 33;
};
```

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
std::vector<int> dp(5, 0);
dp[0] = 1;
for (int c : {1, 2})
    for (int v = 4; v >= c; --v) dp[v] += dp[v - c];
std::cout << dp[4];
```

- [x] `0`
- [ ] `3`
- [ ] `5`
- [ ] `1`

The downward loop is the 0/1 version: each value is used at most once, so `dp[4]` counts subsets of
`{1, 2}` with sum 4. There are none. With an upward loop it would count the multisets `1111`, `112`,
`22`: 3.
:::

:::quiz
Patience sorting (strict LIS) processes `5 1 6 2 7 3 8`. What is the final size of `tails`, and what
are its contents?

- [ ] 3, `1 2 3`
- [x] 4, `1 2 3 8`
- [ ] 4, `5 6 7 8`
- [ ] 7, the whole array

`5` → `[5]`, `1` → `[1]`, `6` → `[1,6]`, `2` → `[1,2]`, `7` → `[1,2,7]`, `3` → `[1,2,3]`,
`8` → `[1,2,3,8]`. The LIS length is 4 (for example `5 6 7 8`), but the final `tails` holds the smallest
possible tail for each length.
:::

## Problems

:::exercise Nested envelopes {hard}
Envelope `i` has width `w[i]` and height `h[i]`. Envelope `a` fits inside envelope `b` if
`w[a] < w[b]` **and** `h[a] < h[b]` (no rotation). Find the largest number of envelopes that can be
nested one inside the next.

The envelopes are generated in order `i = 0 … n−1`, two calls each: `w = next() % M + 1`, then
`h = next() % M + 1`.

**Input:** `n M seed` (`1 ≤ n ≤ 2·10⁵`, `1 ≤ M ≤ 10⁹`, `0 ≤ seed < 2⁶⁴`).
**Output:** the length of the longest chain.

**Example.** `6 5 4` generates `(2,3) (5,2) (1,3) (2,4) (5,2) (1,5)`. The longest chains have 2
envelopes, for example `(1,3)` inside `(2,4)`.

The `O(n²)` "longest chain ending here" DP needs `4·10¹⁰` steps. Reduce the problem to a 1D LIS.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t n, M, seed;
    std::cin >> n >> M >> seed;
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <utility>
#include <vector>

int main() {
    std::uint64_t n, M, seed;
    std::cin >> n >> M >> seed;
    std::uint64_t state = seed;
    auto next = [&state]() -> std::uint64_t {
        state = state * 6364136223846793005ULL + 1442695040888963407ULL;
        return state >> 33;
    };
    std::vector<std::pair<long long, long long>> env(n);
    for (auto& [w, h] : env) {
        w = static_cast<long long>(next() % M + 1);
        h = static_cast<long long>(next() % M + 1);
    }
    // Width ascending; for EQUAL widths, height descending, so two envelopes of the same
    // width can never both appear in a strictly increasing sequence of heights.
    std::sort(env.begin(), env.end(), [](const auto& a, const auto& b) {
        return a.first != b.first ? a.first < b.first : a.second > b.second;
    });
    std::vector<long long> tails;
    for (const auto& e : env) {
        auto it = std::lower_bound(tails.begin(), tails.end(), e.second);   // strict LIS on heights
        if (it == tails.end()) tails.push_back(e.second);
        else *it = e.second;
    }
    std::cout << tails.size() << '\n';
}
```

```hint
Sort by width. Then a chain is a subsequence with strictly increasing heights... almost: envelopes of
**equal** width must not both be used.
```

```hint
Sort equal widths by **decreasing** height. Then any strictly increasing run of heights takes at most
one envelope per width, and the answer is exactly the strict LIS of the height sequence, in
`O(n log n)` with patience sorting.
```

```stdin
6 5 4
```

```expected
2
```

```stdin
1 1000000000 7
```

```expected
1
```

```stdin
1000 1 3
```

```expected hidden
1
```

```stdin
200000 1000000000 99
```

```expected hidden
885
```

```stdin
200000 1000 2024
```

```expected hidden
590
```


:::

:::exercise A knapsack with a huge bag {hard}
`n` items, item `i` with weight `w[i]` and value `v[i]`; the bag holds total weight at most `W`. Each
item can be taken at most once. Maximize the total value.

**Input:** `n W` (`1 ≤ n ≤ 100`, `1 ≤ W ≤ 10⁹`), then `n` lines `w v` (`1 ≤ w ≤ 10⁹`,
`1 ≤ v ≤ 1000`).
**Output:** the maximum total value.

The usual table indexed by capacity would have `10⁹` columns. But the values are small: the total value
is at most `10⁵`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    long long W;
    std::cin >> n >> W;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    int n;
    long long W;
    std::cin >> n >> W;
    std::vector<long long> w(n);
    std::vector<int> v(n);
    int total = 0;
    for (int i = 0; i < n; ++i) {
        std::cin >> w[i] >> v[i];
        total += v[i];
    }
    // lightest[x] = minimum weight of a subset with total value exactly x.
    const long long INF = 1LL << 62;
    std::vector<long long> lightest(total + 1, INF);
    lightest[0] = 0;
    for (int i = 0; i < n; ++i)
        for (int x = total; x >= v[i]; --x)                    // 0/1: downward
            if (lightest[x - v[i]] != INF) lightest[x] = std::min(lightest[x], lightest[x - v[i]] + w[i]);
    int best = 0;
    for (int x = 0; x <= total; ++x)
        if (lightest[x] <= W) best = x;
    std::cout << best << '\n';
}
```

```hint
Swap the roles of weight and value. Let `lightest[x]` be the minimum total weight of a subset whose
total value is exactly `x`. That table has only `Σv ≤ 10⁵` entries.
```

```hint
It's a 0/1 knapsack over values: `lightest[x] = min(lightest[x], lightest[x − v] + w)` with `x`
descending. "Impossible" is a huge sentinel, and only exact values are reachable, so start with
`lightest[0] = 0` and everything else impossible.
```

```hint
The answer is the largest `x` with `lightest[x] ≤ W`. Weights add up to `10¹¹`: `long long`.
```

```stdin
3 8
3 30
4 50
5 60
```

```expected
90
```

```stdin
1 1000000000
1000000000 10
```

```expected
10
```

```stdin
1 5
6 1000
```

```expected hidden
0
```

```stdin
6 15
6 5
5 6
6 4
6 6
3 5
7 2
```

```expected hidden
17
```

```stdin
100 1000000000
144272510 583
909925048 822
820096754 65
273878288 121
531969375 780
482637353 484
699642631 389
846885254 215
100780964 500
30437867 915
897395949 400
464680098 623
818492002 786
2261354 713
478230860 273
774747712 822
245631565 606
109765576 924
340837477 32
23968185 27
697444856 555
9883728 962
946217655 391
737106431 222
453244222 744
31182306 541
238039616 783
470178217 962
532374342 567
250272527 354
247891064 694
234914347 780
493495462 976
311150635 949
23074398 427
899342504 939
597488274 945
689658325 103
199615330 645
777001468 881
318246765 124
797947651 341
961616758 739
763636350 513
453233943 520
891244036 933
719735123 195
325739464 291
630909865 997
947554610 512
908597560 964
542544370 403
632436359 874
37071830 492
260640057 762
856206295 414
444866270 681
185765287 376
589268180 904
754884266 795
724223643 756
402334308 89
471331462 680
545918790 111
835846393 168
559353362 861
422254447 380
525804416 751
31755874 481
46694124 316
755250768 869
660147978 608
620811652 404
694878647 175
181026749 515
243672114 13
827342928 205
579409819 943
923729114 562
249297218 415
551658123 353
909954311 592
379325247 471
976842009 276
707826513 562
653849523 981
783187488 6
411983602 803
920142114 841
951528078 961
795109486 525
868807355 133
556926567 797
602753420 211
457511383 973
60261935 493
934166292 374
612032127 568
214575939 964
541939477 424
```

```expected hidden
8640
```

```stdin
100 1000000000
926756583 971
911666163 58
98338421 87
387682510 856
181552146 754
868616384 686
916797691 316
270135511 621
227868216 622
38369566 596
731482526 163
462428005 654
422551571 823
776328311 881
546607010 973
399496699 558
477658549 515
288021300 923
38573450 892
29468690 373
499175977 955
341949325 930
408037916 434
957551638 906
564522741 169
601843423 182
253535583 237
25617421 181
349119566 178
146777705 523
547848685 369
551621329 691
601177652 187
959465133 457
855514450 425
788557812 538
973447513 931
819142056 373
847985072 608
379875879 371
922308595 985
478640783 166
809605709 410
767887428 757
495431669 671
569465117 256
526148445 286
993030873 511
537773999 528
892842620 816
380023224 678
947953960 466
966046151 925
495008046 360
609568673 744
988197283 571
777145290 468
522491960 675
238167759 964
348608793 835
751159321 856
178315967 898
974893682 632
287910462 792
978584499 492
332390878 311
858197688 724
892352299 517
603645523 531
544770104 668
661219038 603
436659159 320
784829980 213
524959310 525
393631866 957
734688326 639
947114967 78
842114075 841
366638722 744
9042862 930
875163458 196
799704362 109
63091883 589
701056701 51
293238605 606
243327645 699
940051487 938
114102229 773
560882648 140
916914327 273
262886336 845
226000037 967
945517469 62
454104367 920
769831117 778
34223451 59
389077770 369
184555814 256
722376394 25
89016609 118
```

```expected hidden
7222
```


:::

:::exercise Elevator rides {hard}
`n` people with weights `w[0] … w[n−1]` want to reach the top floor. The elevator carries total weight
at most `X` per ride. What is the minimum number of rides? (Every person weighs at most `X`.)

**Input:** `n X` (`1 ≤ n ≤ 20`, `1 ≤ X ≤ 10⁹`), then `n` weights (`1 ≤ wᵢ ≤ X`).
**Output:** the minimum number of rides.

Trying all `20!` orders is impossible, and greedy packings can be wrong. Use DP over subsets, storing
**two** numbers per subset.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    long long X;
    std::cin >> n >> X;
}
```

```cpp solution
#include <iostream>
#include <utility>
#include <vector>

int main() {
    int n;
    long long X;
    std::cin >> n >> X;
    std::vector<long long> w(n);
    for (auto& x : w) std::cin >> x;
    // best[mask] = (rides, weight in the last ride), minimized lexicographically, for
    // transporting exactly the people in mask. The last ride is the one still open.
    std::vector<std::pair<int, long long>> best(1u << n, {n + 1, 0});
    best[0] = {1, 0};                                          // one empty ride is open
    for (unsigned mask = 1; mask < (1u << n); ++mask)
        for (int p = 0; p < n; ++p) {
            if (!(mask >> p & 1)) continue;
            auto [rides, last] = best[mask ^ (1u << p)];       // p boards last
            if (last + w[p] <= X) last += w[p];                // fits in the open ride
            else { ++rides; last = w[p]; }                     // needs a new ride
            if (std::make_pair(rides, last) < best[mask]) best[mask] = {rides, last};
        }
    std::cout << best[(1u << n) - 1].first << '\n';
}
```

```hint
Think of people boarding one at a time, in some order, each joining the current ride if they fit and
starting a new ride otherwise. Any optimal packing arises from some order.
```

```hint
For a set of people already transported, only two numbers matter for the future: the number of rides
used, and the weight in the last (still open) ride. Fewer rides is better; with equal rides, a lighter
last ride is better. So store the lexicographically smallest pair per mask.
```

```hint
`best[mask] = min over p in mask of add(best[mask without p], p)`. `2²⁰ · 20 ≈ 2·10⁷` steps.
```

```stdin
4 10
4 8 6 1
```

```expected
2
```

```stdin
1 5
5
```

```expected
1
```

```stdin
5 100
100 100 100 100 100
```

```expected hidden
5
```

```stdin
6 12
5 5 4 4 3 3
```

```expected hidden
2
```

```stdin
20 1000000000
255512576 636343333 584361683 140040411 397236330 983488254 648454208 509011112 671862058 623685184 70361079 650257552 14139018 975836328 899225579 503834391 278479250 591400508 251610957 205883658
```

```expected hidden
12
```

```stdin
20 100
27 29 23 43 32 35 24 22 22 20 32 37 49 29 45 44 21 27 36 37
```

```expected hidden
7
```


:::

:::exercise Best meeting point {hard}
A tree has nodes `1 … n`. For each `i ≥ 2`, node `i` is connected to its parent

```
p[i] = i − 1 − (next() % min(i − 1, K))
```

(calls for `i = 2, 3, …, n` in order; so `p[i] < i`, and `K = 1` makes the tree a path). Every edge has
length 1. Find the node whose **sum of distances to all other nodes** is smallest; if several nodes
tie, the smallest index. Print it and the sum.

**Input:** `n K seed` (`1 ≤ n ≤ 2·10⁵`, `1 ≤ K ≤ 2·10⁵`, `0 ≤ seed < 2⁶⁴`).
**Output:** the node and its sum of distances, separated by a space.

**Example.** `7 10 2` gives the parents `p[2..7] = 1 2 3 4 5 1`: a path `1-2-3-4-5-6` with node 7
hanging off node 1. Node 3 has distances `2 1 0 1 2 3 3`, sum 12, and no node does better: output
`3 12`.

A BFS from every node costs `O(n²)`. Compute all `n` sums with two passes (rerooting).

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t n, K, seed;
    std::cin >> n >> K >> seed;
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <vector>

int main() {
    std::uint64_t n, K, seed;
    std::cin >> n >> K >> seed;
    std::uint64_t state = seed;
    auto next = [&state]() -> std::uint64_t {
        state = state * 6364136223846793005ULL + 1442695040888963407ULL;
        return state >> 33;
    };
    std::vector<std::uint64_t> parent(n + 1, 0);
    for (std::uint64_t i = 2; i <= n; ++i) parent[i] = i - 1 - next() % std::min(i - 1, K);
    // Pass 1 (children before parents, i.e. decreasing index): subtree sizes and the sum of
    // distances from node 1, which is the sum of all depths.
    std::vector<long long> size(n + 1, 1), depth(n + 1, 0);
    for (std::uint64_t i = 2; i <= n; ++i) depth[i] = depth[parent[i]] + 1;   // parents first
    for (std::uint64_t i = n; i >= 2; --i) size[parent[i]] += size[i];
    std::vector<long long> sum(n + 1, 0);
    for (std::uint64_t i = 1; i <= n; ++i) sum[1] += depth[i];
    // Pass 2 (parents before children): moving the root from p to child c brings size[c] nodes
    // one step closer and the other n - size[c] nodes one step farther.
    long long N = static_cast<long long>(n);
    for (std::uint64_t i = 2; i <= n; ++i) sum[i] = sum[parent[i]] - size[i] + (N - size[i]);
    std::uint64_t best = 1;
    for (std::uint64_t i = 2; i <= n; ++i)
        if (sum[i] < sum[best]) best = i;
    std::cout << best << ' ' << sum[best] << '\n';
}
```

```hint
Root the tree at node 1. Because `p[i] < i`, increasing index order visits parents before children
and decreasing order visits children before parents: no DFS (and no deep recursion) needed, even for a
path of `2·10⁵` nodes.
```

```hint
First compute subtree sizes and `S(1)`, the sum of distances from node 1 (the sum of all depths).
Then, for a child `c` of `p`: `S(c) = S(p) − size[c] + (n − size[c])`.
```

```hint
Sums of distances reach about `n²/2 = 2·10¹⁰` on a path: `long long`. Ties go to the smallest index:
update the best only on a strictly smaller sum while scanning `1 … n`.
```

```stdin
7 10 2
```

```expected
3 12
```

```stdin
1 1 5
```

```expected
1 0
```

```stdin
2 1 9
```

```expected hidden
1 1
```

```stdin
200000 1 3
```

```expected hidden
100000 10000000000
```

```stdin
200000 200000 77
```

```expected hidden
2 2329025
```

```stdin
200000 3 18446744073709551615
```

```expected hidden
99994 4996433850
```


:::

:::exercise Divisible twice {hard}
Count the integers `x` with `L ≤ x ≤ R` such that **both** `x` and the sum of its decimal digits are
divisible by `K`.

**Input:** `L R K` (`1 ≤ L ≤ R ≤ 10¹⁸`, `1 ≤ K ≤ 100`).
**Output:** the count.

**Example.** `L = 1, R = 100, K = 3`: every multiple of 3 has a digit sum divisible by 3, so the answer
is the number of multiples of 3 up to 100: `33`. For `K = 7` and `[1, 100]` only `7`, `70` and `77` qualify.

```cpp starter
#include <iostream>

int main() {
    long long L, R;
    int K;
    std::cin >> L >> R >> K;
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

std::string digits;
int K;
std::vector<long long> memo;                     // [pos][num mod K][digit sum mod K], free states

long long go(std::size_t pos, int num, int sum, bool tight) {
    if (pos == digits.size()) return num == 0 && sum == 0 ? 1 : 0;
    std::size_t key = (pos * K + num) * K + sum;
    if (!tight && memo[key] != -1) return memo[key];
    int limit = tight ? digits[pos] - '0' : 9;
    long long total = 0;
    for (int d = 0; d <= limit; ++d)
        total += go(pos + 1, (num * 10 + d) % K, (sum + d) % K, tight && d == limit);
    if (!tight) memo[key] = total;
    return total;
}

long long count_upto(long long N) {              // good x in [0, N]; x = 0 is counted
    if (N < 0) return 0;
    digits = std::to_string(N);
    memo.assign(digits.size() * K * K, -1);
    return go(0, 0, 0, true);
}

int main() {
    long long L, R;
    std::cin >> L >> R >> K;
    std::cout << count_upto(R) - count_upto(L - 1) << '\n';
}
```

```hint
Digit DP for `count(N)` over `[0, N]`, then `count(R) − count(L − 1)`. Two remainders summarize
everything that matters: `x mod K` (appending digit `d` maps `r` to `(10r + d) mod K`) and
`digit sum mod K`.
```

```hint
States: `19 positions × K × K` remainders (free states only), 10 transitions each: about `2·10⁶` steps
for `K = 100`. Leading zeros don't change either remainder, so no "started" flag is needed. Since
`0` satisfies both conditions it is counted by `count(N)`, and it cancels in the subtraction because
`L ≥ 1`.
```

```stdin
1 100 3
```

```expected
33
```

```stdin
1 100 7
```

```expected
3
```

```stdin
1 1 1
```

```expected hidden
1
```

```stdin
1 1000000000000000000 1
```

```expected hidden
1000000000000000000
```

```stdin
1 1000000000000000000 100
```

```expected hidden
17659750681116
```

```stdin
123456789012 987654321098765 37
```

```expected hidden
823465414981
```

```stdin
999999999999999000 1000000000000000000 11
```

```expected hidden
9
```


:::

:::exercise Cutting a stick {hard}
A stick of length `ℓ` must be cut at `n` given positions (distances from its left end). Cutting a piece
costs the **current length of that piece**. The cuts can be made in any order. Find the minimum total
cost.

**Input:** `ℓ n` (`2 ≤ ℓ ≤ 10⁹`, `1 ≤ n ≤ 300`), then `n` distinct positions `0 < pᵢ < ℓ` in any order.
**Output:** the minimum total cost.

**Example.** `ℓ = 10`, cuts at `2 4 7`. Cutting at 4 first costs 10, then 2 (piece `[0,4]`) costs 4,
then 7 (piece `[4,10]`) costs 6: total 20, the minimum.

Trying all `n!` orders is hopeless. Think of the **first** cut made inside a piece: it splits the piece
into two independent smaller problems.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    long long len;
    int n;
    std::cin >> len >> n;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    long long len;
    int n;
    std::cin >> len >> n;
    std::vector<long long> p(n + 2);
    p[0] = 0;
    for (int i = 1; i <= n; ++i) std::cin >> p[i];
    p[n + 1] = len;
    std::sort(p.begin(), p.end());
    int m = n + 2;
    // cost[i][j] = cheapest way to make every cut strictly between marks i and j,
    // starting from the single piece [p[i], p[j]].
    std::vector<std::vector<long long>> cost(m, std::vector<long long>(m, 0));
    for (int gap = 2; gap < m; ++gap)
        for (int i = 0; i + gap < m; ++i) {
            int j = i + gap;
            long long best = -1;
            for (int k = i + 1; k < j; ++k) {                 // k = the first cut in this piece
                long long c = cost[i][k] + cost[k][j];
                if (best < 0 || c < best) best = c;
            }
            cost[i][j] = best + (p[j] - p[i]);               // that first cut costs the piece length
        }
    std::cout << cost[0][m - 1] << '\n';
}
```

```hint
Add the two ends as marks `0` and `ℓ` and sort all marks. A state is a pair of marks `(i, j)`: the
piece between them, with all cuts strictly inside still to be made.
```

```hint
Whichever cut `k` is made first in piece `(i, j)` costs `p[j] − p[i]` and leaves the independent pieces
`(i, k)` and `(k, j)`: `cost[i][j] = (p[j] − p[i]) + min over k of cost[i][k] + cost[k][j]`. Pieces with
no cuts inside cost 0.
```

```hint
Interval DP by increasing gap `j − i`: `O(n³) ≈ 2.7·10⁷` for `n = 300`. Costs reach
`300 · 10⁹`: `long long`.
```

```stdin
10 3
2 4 7
```

```expected
20
```

```stdin
2 1
1
```

```expected
2
```

```stdin
7 4
1 3 4 5
```

```expected hidden
16
```

```stdin
1000000000 3
999999999 1 500000000
```

```expected hidden
2000000000
```

```stdin
1000000000 300
668835602 274281999 796487719 384974576 853832590 741361656 903565517 794460043 700113704 990338921 569125962 31144124 902316928 499958519 833179166 267418254 696831126 55677007 967334543 168417828 121553982 399210080 503659049 932486209 264755563 408835700 583858779 109494178 616264658 267716823 14081255 785102537 232711849 438248860 300091912 195502253 983918345 931427112 822191442 418155133 171373720 818111198 855930070 77236115 149000379 663493192 662984595 477638688 136042266 141992543 1905741 935663723 5704941 224902079 830639915 231371143 178086999 936740705 178761348 310639064 336780591 213555787 578986790 940725540 727814930 671872681 219880331 195065244 741571142 211397263 959647821 411483094 320822141 23160840 387824739 445502693 178193953 156446234 283265920 69943233 356326043 323581869 877676898 647584428 629364388 3632596 639927526 727926355 759861483 362813999 70891066 332814794 381555611 878877095 328633994 516196210 747775077 339080272 198398754 516704312 507384190 756632725 189107502 61204285 275073152 24551706 805086273 384017389 907183951 434107471 19399867 589555068 845827562 449712323 393187587 404119288 621179860 903268234 9747846 486214197 50172862 759949648 194260820 669706762 211013537 127797350 811465797 264233680 998209798 879924082 496289230 369777159 550288407 380956301 958541235 563394293 269395331 832797400 496981150 116020886 633253599 803586289 838578567 856015629 394382381 923089750 317681345 39332859 464905176 97903640 223857342 365867367 550700763 655871080 389366152 985788612 159123851 365028765 296005249 992349634 754418239 585343956 98863004 335491025 736550207 340161396 328748686 190565312 857676641 83962568 673027574 159845843 774312854 739995577 332112192 519469609 173440937 773232437 52132496 86928238 644942179 572874272 991715270 435818946 34173428 254838239 795168625 637759936 369187765 887228053 268659716 489266674 698969895 452858438 156367976 59815184 983621971 685395580 35134143 860780631 529960525 358828727 900256592 222328867 140200425 785618693 605641508 142568207 676886083 962605272 846118809 444338440 114493745 181270022 466600081 400503159 160250972 63104469 907026119 451665014 316552976 151614935 486571380 989993552 666151556 915099344 181773656 560701917 486984852 524156734 739635289 783300054 341130200 514367916 294243409 312483154 504745446 433565583 968365310 157310015 120860757 404801469 882674835 570964208 192625239 673198506 536143399 931792016 363438801 193402703 95710572 528132826 292390781 553169099 839686476 588518459 931349490 539903692 387971095 67762549 843985316 853787726 832040489 381928685 745817582 630806473 712984379 36849244 815655885 328241893 390231883 600559187 756418446 717589762 301562596 896824053 521500537 284389590 826510055 741829923 768783359 315521230 365151024 697601638 191823321 623479812 914636907 12434640 509279873 587326999 830772325 269178799 349937755 721171099 293867147 497076953 310125110 876903118 537245780 695180123
```

```expected hidden
7767995070
```

```stdin
301 300
294 42 249 134 19 1 75 241 192 164 12 140 251 102 212 276 277 49 99 136 46 218 172 48 186 210 129 228 283 101 150 50 24 103 185 250 100 258 15 285 126 221 156 183 62 23 274 226 174 135 51 30 263 170 69 80 266 265 98 124 58 36 153 54 214 222 225 179 297 4 272 200 44 5 166 86 143 278 159 235 79 96 97 281 264 300 33 252 260 14 284 109 238 292 287 25 113 63 255 155 223 115 199 242 20 133 110 121 78 181 105 22 269 175 246 116 125 45 227 6 138 32 65 151 93 230 66 254 244 85 195 213 106 108 157 184 261 201 122 123 286 37 279 128 220 120 83 94 299 158 291 82 206 165 41 215 144 2 229 262 47 8 29 95 176 253 16 188 40 270 231 209 160 10 61 298 13 275 289 296 88 81 233 207 146 193 182 119 234 293 92 211 191 154 256 60 217 9 204 130 90 71 17 248 11 21 245 148 34 84 240 64 3 149 18 205 57 168 91 216 72 239 107 145 267 38 162 259 74 114 219 178 177 68 67 288 56 180 190 268 163 280 167 232 53 39 142 87 35 161 117 243 290 189 131 247 271 173 28 208 282 70 139 26 169 76 147 118 132 236 257 187 197 295 104 152 202 31 73 127 59 171 111 77 198 203 137 141 194 7 112 237 273 196 55 27 89 52 224 43
```

```expected hidden
2498
```


:::
