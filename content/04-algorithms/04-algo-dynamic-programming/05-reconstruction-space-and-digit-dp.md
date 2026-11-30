---
title: Reconstruction, Saving Space and Digit DP
summary: Recover an optimal solution, not just its value, including canonical tie-breaks like "lexicographically smallest"; shrink tables to one or two rows; and count numbers up to 10^18 with a property using digit DP.
---

## Reconstructing a solution

A DP table holds optimal **values**. To print an optimal **solution** (the path, the items, the
alignment), walk back through the table and, at each state, find a transition that achieves the stored
value. Two ways:

1. **Store the choice.** Next to `dp[state]`, record which transition won (`split[i][j]` in matrix
   chain, a parent index in LIS). Reconstruction is then a simple pointer walk.
2. **Re-derive the choice.** Keep only the values, and at each state test the transitions again: one
   whose value plus its cost equals `dp[state]` is a valid step. No extra memory, a little more code.

### Canonical answers

When several optimal solutions exist, a problem with automatic grading must say **which** one to print,
for instance "the lexicographically smallest". Think about which direction to reconstruct in:

- Walking **backwards** from the final state, as in the LCS lesson, decides the **last** step first.
  Preferring the smaller choice there does not make the whole answer lexicographically smallest.
- To minimize lexicographically you must decide the **first** step first. So compute the DP over
  **suffixes** ("the best value from this state to the end"), then walk **forward** from the start, at
  each step taking the smallest choice that is still optimal.

**Example:** in a grid, move from the top-left to the bottom-right with steps `D` (down) and `R`
(right), minimizing the sum of the visited cells. Among all cheapest paths, print the lexicographically
smallest move string (`D < R`).

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::vector<long long>> g{{1, 3, 1}, {1, 5, 1}, {4, 2, 1}};
    int R = 3, C = 3;
    const long long INF = 1LL << 60;
    // best[r][c] = cheapest cost from (r, c) to the end, including both cells.
    std::vector<std::vector<long long>> best(R + 1, std::vector<long long>(C + 1, INF));
    for (int r = R - 1; r >= 0; --r)
        for (int c = C - 1; c >= 0; --c)
            best[r][c] = g[r][c] + (r == R - 1 && c == C - 1 ? 0 : std::min(best[r + 1][c], best[r][c + 1]));
    std::string path;
    for (int r = 0, c = 0; r != R - 1 || c != C - 1;) {
        long long rest = best[r][c] - g[r][c];        // what the remaining path must cost
        if (best[r + 1][c] == rest) { path += 'D'; ++r; }   // try the smaller letter first
        else { path += 'R'; ++c; }
    }
    std::cout << best[0][0] << ' ' << path << '\n';
}
```

```output
7 RRDD
```

The out-of-range row and column are filled with `INF`, so they are never chosen.

## Saving space

A table is often much larger than what each step needs.

- **Rolling rows.** If row `i` only reads row `i − 1` (LCS, edit distance, grid paths), keep two rows
  and swap them: `O(m)` instead of `O(n·m)` memory. Two strings of length `10⁵` need a 40 GB table, but
  two rows of 400 KB.
- **One row, in the right direction.** The 0/1 knapsack updates a single array downward, the
  unbounded knapsack upward (previous lesson).
- **Keep only what the transition reads.** Fibonacci needs two numbers; a "last `k` values" recurrence
  needs a ring buffer of `k`.

```cpp
// LCS length in O(m) memory.
std::vector<int> prev(m + 1, 0), cur(m + 1, 0);
for (std::size_t i = 1; i <= n; ++i) {
    for (std::size_t j = 1; j <= m; ++j)
        cur[j] = a[i - 1] == b[j - 1] ? prev[j - 1] + 1 : std::max(prev[j], cur[j - 1]);
    std::swap(prev, cur);
}
// answer: prev[m]
```

The price: the table is gone, so you can no longer reconstruct the solution by walking back. When you
need both little memory **and** the solution, **Hirschberg's algorithm** combines rolling rows with
divide and conquer (find where an optimal path crosses the middle row, recurse on both halves) to get
an LCS or an alignment in `O(n·m)` time and `O(n + m)` space.

## Digit DP

"How many integers in `[L, R]` have property P?", with `R` up to `10¹⁸`. You can't test them one by
one, but most digit-based properties only depend on a small **summary** of the digits seen so far.
**Digit DP** builds the numbers digit by digit, from the most significant, counting all numbers `≤ N`
at once:

- Answer `[L, R]` as `count(R) − count(L − 1)`, where `count(N)` covers `[0, N]`.
- **State:** the position, the property summary (digit sum mod `k`, the previous digit, …), and a flag
  **tight**: "the digits so far equal `N`'s prefix", which limits the next digit to `N`'s digit at
  this position. Once a smaller digit is placed, the number is "free" and later digits range over
  `0..9`.
- Sometimes a flag **started** distinguishes leading zeros from real zeros (it matters for properties
  like "no two adjacent equal digits": `007` is really `7`).

Example: count `x` in `[0, N]` whose digit sum is divisible by `k`.

```cpp run
#include <cstring>
#include <iostream>
#include <string>
#include <vector>

std::string digits;
int k;
long long memo[20][100];        // memo[pos][sum mod k] for the free (non-tight) case; -1 = unknown

// Count ways to fill positions pos.. such that the total digit sum is 0 mod k.
long long go(std::size_t pos, int mod, bool tight) {
    if (pos == digits.size()) return mod == 0 ? 1 : 0;
    if (!tight && memo[pos][mod] != -1) return memo[pos][mod];
    int limit = tight ? digits[pos] - '0' : 9;
    long long total = 0;
    for (int d = 0; d <= limit; ++d) total += go(pos + 1, (mod + d) % k, tight && d == limit);
    if (!tight) memo[pos][mod] = total;
    return total;
}

long long count_upto(long long N) {
    if (N < 0) return 0;
    digits = std::to_string(N);
    std::memset(memo, -1, sizeof memo);       // memo depends on N's length: reset per call
    return go(0, 0, true);
}

int main() {
    k = 3;
    std::cout << count_upto(100) - count_upto(0) << '\n';                  // 1..100: multiples of 3
    std::cout << count_upto(1'000'000'000'000'000'000LL) << '\n';
}
```

```output
33
333333333333333334
```

The states are `19 positions × k remainders` (the tight path is a single chain), each with 10
transitions: tiny. Memoizing only the **non-tight** states is the standard trick: tight states occur
once per position, so there is nothing to reuse, and keeping them out of the memo keeps it independent
of `N`'s digits after the current position.

:::quiz
You need the lexicographically smallest optimal path in a grid DP. Which plan works?

- [ ] Fill the table from the start, then walk back from the end preferring the smaller letter.
- [x] Fill a table of "best cost from here to the end", then walk forward from the start, taking the smallest letter that stays optimal.
- [ ] Sort all optimal paths.
- [ ] Use a rolling array.

Lexicographic order is decided by the **first** letters, so they must be chosen first, and each choice
needs to know whether the rest can still be completed optimally: that's exactly the suffix table.
:::

:::quiz
In the digit DP above, why is `tight` not part of the memo key?

- [ ] Because `tight` is always false.
- [x] Tight states form a single chain (one per position), so they are never revisited; memoizing only free states is enough.
- [ ] Because it would make the memo too large.
- [ ] It's a bug: the results would be wrong.

There is only one way to stay tight: copy `N`'s digits. So each position has at most one tight state,
visited once. Free states, on the other hand, are reached from many prefixes and are worth caching.
:::

## Exercises

:::exercise LCS with two rows {easy}
Compute the length of the longest common subsequence of two strings using only two rows of the table
(`O(m)` memory).

**Input:** two lines with strings of lowercase letters (`1 ≤ length ≤ 5000`).
**Output:** the LCS length.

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
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string a, b;
    std::cin >> a >> b;
    std::size_t n = a.size(), m = b.size();
    std::vector<int> prev(m + 1, 0), cur(m + 1, 0);
    for (std::size_t i = 1; i <= n; ++i) {
        for (std::size_t j = 1; j <= m; ++j)
            cur[j] = a[i - 1] == b[j - 1] ? prev[j - 1] + 1 : std::max(prev[j], cur[j - 1]);
        std::swap(prev, cur);
    }
    std::cout << prev[m] << '\n';
}
```

```hint
Row `i` of the LCS table reads only row `i − 1` (and the cell to its left in row `i`). Keep `prev` and
`cur`, fill `cur`, then swap. `cur[0]` stays 0 for every row.
```

```stdin
abcbdab
bdcaba
```

```expected
4
```

```stdin
a
b
```

```expected
0
```

```stdin
aaaa
aa
```

```expected hidden
2
```

```stdin
dccbdacdcdbabdcbcbabacdaaabaddadbcbabadddddaabcccdcacbcccbaddaabdadbabbacadcdcadcbccdddbbdcbbbaccbbaabacbaccabddccdbdcaccdbccaaabcdbbbddacaddadbccdbabaaadbdacbccdabdbadccacbaccbdcbabdddbacdbcabacccbdcbbcbddbddabdddaaccacdccbbdbbcdadccdcdcbbcadddccdddddbbbcacaccbcbacaabbbbcbbcaacdbdaabddcdcddacabdcaddcabcabadaaabaaabdbdcdcbdacacbcadbcabbaddcdccddcbcabcdcbdcccdaadbcbcdcccccdabdbcccbcccdacaacbdacbdbcabbbcabbdcdbdddddccbbdccdcbaacdcdbdcbcddabadacbbbaddcabbbdccbbbabcadadbadcaddcdaaddacdbacaccbcdcdaaccccaaaababbbbcbdabcddcbcacddbbacccadcdccacaccbacbbaaabdccadbcccacdbbaaddbbddcbbbddbabdbbcacddaddbbbbabcbabddbbadbbdbcbccadbcadadbbdbaaaabdcbadabcabdacabaaacccccabdaddcccaaccbccddcaaadabbddddaabdbdccbaabcddcbbadbacdacdccacccaacdbcbadbbabcaabacacbbdaaacdbbbdcdabbcdaaadaabcacbddacaadaaddcdddbddbbadcbbdcabbbabddbddbbcdcbdbaabcdcdcddaaaaabbaaadddaddabcabdaccdbdbcbabbddbbaaabddcadddabbcddaccabbdbaadaccbbaaddacaabcdbbdcaadccdbdcabcdbdcbababbdacaacddbbcdbdbbbcccdcdbcbbbbcaaaddbcdacbddddcccdccadbcdacbdcbbcadbbccdaabddcabddcdcbacabdaddabddddbbbdcdcaddcabaacabbaadbcacadcbaccaacdddaddcdbadcddbccbacbaccbacbacaabcdaadccabcdadcbcdadadcaacacccacbccdadccacadaaacdaadacbcabdbdcddcbdababacdaacddbacdccdabcabccbbcbbcadaaabddccdcbcbaabbcccdadbadcbdcdbbddbbccaaacdacaabccccbbbdcabdbbdddbdbacabacbcddbccacaacbacaddcbcaccbdbacabbdbcbadcabdbaabbdbaadbdbdabbccbaabccdcbbabbdbcacaacdadbacccdacbaccdbacabadddbaabbcdcdcabaacdabbacccccddacbdccbcdbdababbaaaadcacbbccbacacbcbbadddbddcacbcbabcaabccdbbcbdccbccdcccbadcbcdbcadcdcbdbdcdabdaadabbacccaabbadaccccdbcbbdaadccbbbdabcbdddabcbbbdbbcbabdcdaacabcabbbcaabccaaddcdcaadbdcdaddddacbcaabaaabbdcabcdaaacbddababdbbddbbdababacbacdbbddddbdbbaabcaccdaadcaacbbdccdcaaccacdacbdbabcbcdacdabddaabcccddcdbbbccacdbbababccbabcdaddbacabadbdadccddcaaabacbdbaaaddcadaabbdcccdcbddbdcbdcabaaadabbddacbcaacabcabaacaaccaacbbababbabccabccbbdacddbbdcdaabaaabcbaccadcbdbbcaccbbacdbaaddbddaaccdaccdadcbacabcdbbddbcbcdcacdccbabaacbabccdadcbabcccbdcbbaaddacdcadcdcbcaaccbbacccacdccccacdacbaaccddbbccbbcbccbbcddbabacaccdcabbcacbbbcbddaadabcccccbaccbdaadcbbccaaccdcadadadaccbbaabcabdabddbcdacaccdaadcbacbbbbbcddcdbadbbbaadcbacabadcabbbbbdcddcdbbcdbbdcababcabcaaccdcacdbbccdddcdbdbccbbaccbacdababbdabbcdccacbcabddcacbccaadaacacdbdbcbadabdbadacbddaddbddcbbabbcbdabddcaddbcddbcdcacdcddbbdaaadadcbbddddbccdbbababddabdaabaadcdaadbcdcadcdaacbccdaddaaababcccdbdbbabddbacbcdccddcabadaacbdbdacdcbabacdbbdbabccdcaacaaddaddcdbccdacdadbcddccaabbccdabaaadbddcddaadaccdadccaaaadbcdddcccdcbadbddcdcccbcccaddacccadaacadaadbcbdbaadabbccabcdddaccdabadcadcacbdaabdcadacdcaacbcbbcddaaaaaacadbdacbabcaaddabdbbdaabddccaadaaabdddddcbbaaababbccddbbabaccaaadccccacacdbcbddaadabaabbccdacaaaaacbcaacddbdccdaadadcddcaccdaacbdbcbccbccadcdddabcbdbbbcdbabddcbcddddacaacbabbdbacdccabbbccbdabbbdbccbabbbcabdccdbaacaacdbcaccadcaccccdacbbdcbabddabbcaababdbbcdbbcccdbdbdccdcbdbabacbbbbccbbddbcbbccaddbdaddddbccbabccaadaccbbaabcdabdddabbbaddacbbcaddaabbbcdcbccacadaacaacbdbbcaddcbcdcbbbcbbccbccdabbbbbdadcddabbbcbbdbbbddcacabaaaccdbccadacbccbaacbdbddbcbcccbcacddcdaabbacccaadccadddcdaabbcadcbcacddbdbbbbabbbbbcabacaccbdbdddaccbcbcaacaadbcadcbaaabbaabacadcbdabbdbdbdcabcbbbacbcaaddccbdbddddaaababbbbddcbbcacaadcaadddddbdccdadbdabdaccbcccdadacabbbcccbacbbbaadabccdabbddaabbdcbdddbbbbdaabbdcddcdbcadaddbdacbdaacdabcdbadcdadacddbbdccaacdaaccadbdbadbdcdbdacddddbbcadccbdbabcdbaadbadabccccacccbbbddcabacddcaaccddcccaacbcadcabcacaddcaddbccababbcddabdaccabbdcbbdabdbabadcdabbaabdbdddcaaabacaadbddaabadadcbcaadabaaccbdddacdaaacdadadabddbddbaacccbcaacdccdddabadbbbcbabbdbadcdbddbdabccadaccbbddbdbdccaaadcbcdddaacadddccacbddbbacbbbccddbabdabbbbbdcccaddababbadaccdddbddabbabdaabbacabbaabacccadcaacdddacdacddaccbccbbbdbbdadbbacccabbadaadaacbcdbdadcbababcdbbbddbddcacccabaddbdcdbbdbbcccdddbdccaabdbdbabaabcbdbbaabcdbcbdacdcdbdcaadcdcacbbbddccbdaacdccbdabcccabddcacbdbbadcdcbabdbbdbddcbbaacdaabbdadbaabccbabaaadbadaddccabcdcbcdaccbccdbbdbccdadbcdcbddacdaabbaaabdddaddadcbbdabcdcabccaacacdcadbcaaacccadbacdbcacdcababdcbdcdaabccaabcdcbcbcaaccadccbddcaabcbdbdaadadbdbdcdbbbacbccadabaacacbacbadbcbacbcadcddbbacbdcbbbcbbddcbdaddccadcaddabdaacbbcbbbcdccbbbaddccbbdddcaadcaccadacabaaacddccdabcaaadcbbbacadaacdddaddbbcadddbccbcccabbdbdcbacadbbcbbbaadccbadbbbcbdaadaadccadbadaaaccacbacbcbddadabbccbbdcbbdbcadababbcbddabdcadbdabdcbcbdaccbdcadcbaddbcacbaadbcabcacccdbbaaabbcccadacdcbbcbbbbabcbcdabcbbbcdabadadabbcdbdbbcddccccbbdcbacbcbdbdcdcdddddbdcccadcbacbdbabaddbccccbdbabaccadccadacadcacdbdadcbdcbbdcadbcccbbdddddcdbbabaddcdccbadbccacbcbadbacdadbddcbdcbddbadacbbcdbbaccaacccdacbccccdcbdddaaaacddcbccadcdcaadadcdaabbdaccacdabdbabcdbadcdbdcddddddbcdaacaccdbdcccbcbccacccabbbbadbddbddccbdcaabdbbabcadccdddbdbdcdcbcbaacababbcbcbcadccdadadacdaadddadaacbbddbcbdadbcbabcadcdcddbccddaccaabdbdcdbcccdbdbaabdadabbacaccccdbaddbabcadacccccdaccbddccbacbabdadcacdcbcdacdbbdaccbbaadcccdaccbdcadabbabacccccbacddbbdcdaacbababbcbaddbddcdaddddcbadaacdddabcbaadacbbcbababbabbdaacbddccbcccccbadcabadaddbcadbadbbbacacccbaaacbbbbdacdbabbabaaaccbbabccddbaabcaadadcccdbcabcabddaabadbdda
dbacbaaadbbaabcabccbdcaddcbaddaabcaaaadbcdcbdccacaccdbcddcdabddadccdabcdbddddabcaacbbcdcddacbdaddaaacaacdbbabdcbbcdbccabaccabbdbacccadacabddcbdabcdbcdccabcadcacaacbaacdbdbcdbbccaaaccabdbadbacdbbdbcbdcabaadbadcbaccdbddbccdabcacacdccbcbcbabcaacacbbbabdbcbbabadbdbddbcbddcdadcdacbbbcddacadddcdaddbbacdbababbacbabcddbadcbbcbdddcbdaaaabacabcbbaccaacababdcbbdbaabadddabccbbcdddbdccbdadbcccddccddcddcdadacbacddddccabbbcbcbdccacdcdcdbcacbccbbadcdcbbaadcdbbcbaddbcbccabdadbcbcbabadbcbdcadcbcdbbcbbbdcdcaadddcdacaabdddccdcbdacbaaaabcdcadccacacadccbdabbdcacbcbdcbdbabcacbabdbdabbcaadbbbaccbcbbbabdcddbdcacdadadbbadcaaaabdcccaacacaacacbddbdbdcddacadcbacacdcacabcbcddbcaaaddaabbbbdbbbdacdbddcaaadddaacbbbbcaccadddadadbbbacabcadaacbdaccacaddddabbaadacddbdacacddabbaaddccdbbdaaccbbacbacacbccdccccccddbbbdddaaaccbabdbcadbbdbadcbbacbabddbabdbccccdbaaccadccbacbbcbdbcabbabacddbddcdbbcaccbbcccdbaabcddaadabbbbdddddcccbaccadcdbaadadcaaabdaaccbaccaddadbcdabdbadcbcdcdcdbbdddcadddabbcaabdadabbccabbbbbaaadccbaacacbbdcddacbbcdccbcccabdcadbdcbadcbbaccaabbabcbddaabcdcbcadaabadadcdbbdbcccddcdacdaabdacaacdbbcaccaabcbaccbaccdbbdabccbddcadbdbabbdaabaaddbdcacdcbbdadccdbaddbbbcdcbcaddcdccabbdbbadccbdbdaccbdcacdcdabcbcccadbddcbadaaacbdddbdadbddbccdbaddddcdcadcdbbacbdccadccbddbdbaaddcccdacdacdbcbbacbddccacaacccdcaacababcbcccbacbadcdcaabadbabdbacccbbabdbadcadbcbaaaadaccadccdaddaaabbaacbcddabcccbabbabacccbbdccbbbbcabcbdabaaabbabbcdddcadccdddccbcaccbbdcdaccdbbcccadbbadcacbacadabadcbdabbcdcdcaabadbbcdbdbbdbbcdabdddaaabbdabbdcdddccdbccadacbaaabbaadbbaccccbcdaaddbddbbdcbccaadabacabbddbabbddccbdbcbcadcbbadbdaaacbcccaabdacdbbbcbaacbbcdbacbcddabcccbccadadcddbbdabbbbdbcbbbdcbaabddcdbbaaccbbaccbaaadbaacbccaccadbdddbdbcdacabadddcccddabdddcdcdbdacacaabcaacabcacdbdadbdcdddcabaabaaccccbaabacdadabacbccaaccbcabaaccaadcabdcdcdabccccdcaccabdadbaccbccbddbddaaaadbbbcaacadbdcbccaddbbbbbaddcbaacaddccbdadbcbcbcdbdddaaaaaacbacddaaaccbdbbbdabacdcbddddccaaabdbcaaaadaacaccbdcdaacaacacbcacdbcadddabccaabbcdbdbbdcccbcacdaddaccdbbddccacadadcdaabcacdcdaabbcdddabaccdbdbcdbadbdddccddaaacccbabdaddcadcccbbcbadabbbabdbacaacadbbccddaabdaccccadcdccbbbdddcbcacbbaaadaadcbdabcdccadbbadbcccdaadadbbddccbabccacbabacacddcddbdbdcbbbbbcccdabbbbdcadabadabbacbcadbbbabdccaaddcacaabddbbcabbaaacddbdcbcbaaccdbaababcaadadcacaacabddcbaacaacccdbcaabcbcbdabdbcaabbabbcabaacaabdbbcbcaabddcaaacbcaddcccbbcbbaccabadccccccbadccddddcddbdcabbcdbdccdbdadaccdaaabcbdcbbdbbbdddacabcbdadbcbdbccbdabaaacbdaaaaacaababdcbcccdbdccaaacdcaddaccbbccaacbacdccddaddbccaaaaaadbbcddbbabdbbddcacdddacbdacbdbccccdddbdbcbacccaddadabbaadcdbcaabacdbcbcdcacaaaccbadbabdaacbbabadbcccaaadcaacaaabacbbbabababcbddcbacaadadbbccbdcccdccbacdcaaaacdbaacdbdaaaabdbcacdbccdddadcccdccdbcaadacabbaacbdbbaabbdacbcaabcabdbacdaaaacbbcaaaacaabbdadbddbbdacdbbdabdcadcdddcaadbacbcabcdaddcbccbcbcaaddbcaacaabdccbcbadcddcddcadcccabddbaadccbbdacccbadaabdbccbcdbabbcddacbcddddaddadacabccddbbdccdccdbcdaaddddaccdacbcabbadbddbcbcbdcadbbcaacbcccdbcdabcbacbabbaadcabbcddbcadaacdaabbaaaacdabbaccdabdcccaaabddadbbacbaaaccbadbdddaddbdccbcabadaddabbdcdbccabddaadccdcabdbdbbdacbadadbbccadddaadbaadcdadadbbdabbbdbcbbcdaccdaadbdacbcdddaacacaacdbbbaacbdbadaaaaabaccaacadcbbcacddabdadaabacaacabaddadbddaabbdcdcacdbccacdaccbcabacadddbbaaaaaddccaadadccaaaabaadcaccbbdbdadaddbaaddaddabcbcacbdccbbdbcababcbcdbadbacbcbcbbbabdbacadabdaaabaacccbdadbacbadaabbdabbdaccaadbabcddbabcdcdcbcabcbcbdbdbdbcabaaddaccdddccbdccbdcdbddbbdabbdcbcacccbdcdaaaadbbbdcadabcbbddadcbbacddabadbdccbddbdadbcacabbddbbdbcbdddadbbaabcdbcbbccbaaccadbcacbdaabcdbbdcabddbadcbbcaadbdbdccdbbdbccbccdbcadadcabddbbacbbdabbaabaaacbdbcccbbbbcddcacdbaadaadcadcbbdabdcdbbacccadddaacddcbbadbaabdcdbdbdaccadbcdbcddddcbabaabcbbaacdddcacddccacccacccbdbcaddccbbaabaaddacbbdaabdadbbccccccadcadbcdaccddcacabdbcacaabdabdbccadbdadbdadabccaaacccccddbbbdbdbdcbdadabdcdcadadcdacadbaadcccbacbdbcbbddcddbdcabbddbadacbbbcbccbaacccadcadaabcdbcdbacdbdcbabaadaabcbaaddabddcababdbcbbcccbcadbdadaddaaacddcdcabbacccbcddacaddcabdbbabbabacdaaacddababaacacbcadbaacbbbdadaadccaddbaccabaaadacdccddacbddcdcabbcaadbcccdaccdcbcdbddaddbdbabbbcadbdaaddbccbbbbdcbbdadbcbdbcbcaaaaaaacdacbacbdcbcacabbaccddabdabbaadccdbbcaabacaccbaccabdccaabdcadabbbdadccddbabcbcdcdaacddccbbbaabccdbaaacdccdbdbdacdbdbddbbccccdcbdaaccaacabcbcbaabcaddcaddacbddbcdcdddbbccdcddaabacaccccdbaccdbbaabdaaacbadbaaadbcdacbddccbcbabababaccbddbacbbacdcaaabcdbabababcddcdaabdbbaabddaaccddccbbbbbaccabdbdcbbabacacaadbadabdcbaccadcadacccdaaacbbacacaabaacdccbacadbcddabdddabbbaabdcdaaddabcbccddaabdbbdccbacbcaccabaabbaabadaaadcbcdbabccadbdbcbcbadcdbdccbbcdcccbaadadbcdaabccdcbbcdbbbcacbcbccabbadbdddcadccadaacbaaabaccccddbaacddaadddbccbdccadbcdbbaabcbbadbddddcaadbaddcdcdcdbbaaaddddcddbabddbaabacaaccadaaaaaacdaacccdcabccaadccdcabaddabddcbddccbcbddbcaabcbdddcdddcdbadcabbcdddbcbbcabbdacdaaccacbcbaadacaccacbbbbdbcdacdbcbdacbadbaacbabacbcaddcadcdbddcddddbadaaccaddadbbbbaabbbcdaccbdacacdbbbaccaaacdadcccbddbccbaacbaddacbdbdcbcddacbddabadbcccadcabaaaccbaaccadaacbcbaaabdbddccacbcddddbdadcbbcacddacbdcbcbcbdcccdbcadbaaabaabcaadbcaaadbaaada
```

```expected hidden
3255
```
:::

:::exercise Cheapest path, smallest route {medium}
Walk from the top-left to the bottom-right cell of a grid, moving only down (`D`) or right (`R`),
minimizing the sum of all visited cells (including both ends). Print the minimum cost and, among all
cheapest routes, the **lexicographically smallest** move string.

**Input:** `R C` (`1 ≤ R, C ≤ 500`), then `R` rows of `C` integers (`0 ≤ v ≤ 10⁹`).
**Output:** the cost and the move string separated by a space (for a 1×1 grid the move string is empty,
so print only the cost).

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int R, C;
    std::cin >> R >> C;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int R, C;
    std::cin >> R >> C;
    std::vector<std::vector<long long>> g(R, std::vector<long long>(C));
    for (auto& row : g)
        for (auto& v : row) std::cin >> v;
    const long long INF = 1LL << 62;
    std::vector<std::vector<long long>> best(R + 1, std::vector<long long>(C + 1, INF));
    for (int r = R - 1; r >= 0; --r)
        for (int c = C - 1; c >= 0; --c)
            best[r][c] = g[r][c] + (r == R - 1 && c == C - 1 ? 0 : std::min(best[r + 1][c], best[r][c + 1]));
    std::string path;
    for (int r = 0, c = 0; r != R - 1 || c != C - 1;) {
        long long rest = best[r][c] - g[r][c];
        if (best[r + 1][c] == rest) { path += 'D'; ++r; }
        else { path += 'R'; ++c; }
    }
    std::cout << best[0][0];
    if (!path.empty()) std::cout << ' ' << path;
    std::cout << '\n';
}
```

```hint
Compute `best[r][c]` = cheapest cost from `(r, c)` to the end, filling from the bottom-right corner.
Pad an extra row and column with a huge value so the edges need no special cases.
```

```hint
Walk forward from `(0, 0)`. Moving down is allowed if `best[r+1][c]` equals what's left
(`best[r][c] − g[r][c]`); prefer it, since `D < R`. Otherwise move right.
```

```stdin
3 3
1 3 1
1 5 1
4 2 1
```

```expected
7 RRDD
```

```stdin
1 1
5
```

```expected
5
```

```stdin
2 2
0 0
0 0
```

```expected hidden
0 DR
```

```stdin
1 4
1 2 3 4
```

```expected hidden
10 RRR
```

```stdin
200 200
2 2 1 1 1 1 1 1 0 1 2 0 3 1 0 2 1 0 2 3 3 1 2 2 1 3 3 2 3 2 0 2 2 3 1 3 3 1 2 1 1 2 2 2 3 2 2 3 1 3 1 1 1 2 1 0 3 3 3 0 3 0 1 1 3 3 2 1 3 2 2 1 2 1 1 3 1 0 0 2 2 1 2 1 1 0 1 1 0 3 0 3 2 0 0 1 2 0 3 2 2 0 3 2 0 0 2 2 1 3 3 1 1 2 0 3 1 1 2 3 1 2 3 1 2 1 2 3 1 2 3 0 2 3 3 0 0 0 0 2 1 3 3 3 2 0 2 3 1 1 0 0 2 1 1 2 2 3 2 0 2 1 0 2 3 3 3 0 2 2 1 0 2 1 1 0 1 1 0 3 2 0 2 2 1 0 1 1 3 1 3 0 0 0 1 2 3 2 1 2
2 0 2 0 0 1 0 0 2 0 2 3 1 2 0 0 0 2 3 3 3 3 2 1 1 3 2 0 0 2 2 2 1 1 2 3 1 3 3 2 1 3 3 1 3 3 1 0 0 3 1 1 0 0 1 2 0 3 0 1 3 0 0 1 2 1 0 3 2 1 3 0 0 1 2 0 3 2 1 0 3 1 0 0 2 1 3 2 1 2 1 2 0 2 1 1 1 0 0 1 0 3 2 3 3 3 0 3 2 2 3 0 1 2 3 0 3 3 2 0 3 3 3 3 0 0 2 1 0 1 2 2 1 3 2 0 1 0 0 1 0 3 1 2 1 0 1 1 0 0 1 3 1 3 0 3 1 0 0 2 0 1 0 3 2 3 2 1 2 2 3 2 2 1 0 0 1 0 0 2 1 1 2 0 0 3 3 0 0 3 1 3 1 3 2 2 0 0 3 0
0 2 3 0 3 1 0 1 1 2 1 3 3 0 2 2 2 2 1 0 1 1 1 3 0 3 0 3 3 1 1 3 0 3 3 2 3 3 2 0 1 3 1 0 3 3 0 3 1 0 1 0 1 3 0 3 2 3 0 2 1 3 3 1 3 1 3 3 0 3 3 1 1 3 1 0 0 0 3 3 3 1 3 0 3 3 3 0 0 0 3 1 1 0 0 3 1 3 3 0 3 0 1 2 3 1 1 1 0 1 0 2 1 3 1 3 0 1 0 3 0 0 0 3 1 1 0 0 3 1 3 2 1 3 1 1 1 0 3 1 3 3 1 2 2 3 0 0 3 3 1 1 2 0 3 1 2 0 1 3 2 1 3 0 3 2 0 1 0 2 3 0 0 0 0 2 0 1 3 3 0 3 0 2 2 0 3 3 0 1 2 1 0 1 0 3 2 3 2 3
1 3 1 0 3 2 0 0 2 3 1 3 0 0 3 0 3 2 1 0 2 0 2 3 0 1 2 0 2 3 0 3 1 3 0 2 1 1 2 3 1 2 3 1 0 0 2 1 0 1 1 2 2 3 2 0 0 1 2 0 1 1 0 3 3 3 2 2 2 0 3 2 1 3 0 3 1 0 0 1 0 2 1 1 0 2 3 1 1 2 0 0 2 3 3 3 3 3 0 2 3 1 2 2 3 3 0 1 0 2 0 2 2 3 3 3 1 0 1 3 0 1 0 3 3 3 1 3 0 2 3 3 0 2 1 2 3 2 1 2 2 2 2 1 0 2 0 1 1 2 2 2 0 3 0 1 3 3 3 2 3 0 0 2 1 1 0 0 0 0 3 1 1 1 3 1 2 0 3 0 0 3 3 0 3 2 0 2 2 1 0 3 0 3 0 2 3 1 2 3
1 2 3 3 2 2 3 1 2 0 0 3 1 3 2 2 3 1 3 0 3 3 0 2 2 2 0 3 0 0 2 1 1 0 3 0 1 3 3 1 0 0 0 1 0 1 2 2 0 3 3 0 2 3 1 0 0 3 2 3 1 1 1 0 0 2 0 0 2 1 2 2 3 2 1 1 2 1 2 2 0 3 1 0 1 1 3 3 2 0 0 0 0 2 3 0 3 2 2 3 0 1 2 2 1 2 3 2 2 3 3 3 1 1 0 1 3 1 3 1 1 0 2 1 2 0 3 2 2 0 1 0 3 2 3 1 2 0 0 3 1 2 1 0 0 0 3 1 1 3 1 3 2 1 0 0 3 1 3 1 3 2 2 1 3 0 3 2 0 2 2 3 3 1 2 1 2 1 2 1 2 3 1 2 2 3 0 3 3 2 3 0 3 0 0 0 3 0 1 0
0 3 0 3 3 2 0 0 1 2 3 0 2 2 0 2 1 1 3 1 1 1 1 2 3 1 2 2 3 0 2 0 2 0 1 2 1 0 0 2 1 0 0 2 0 0 1 1 0 3 1 2 0 0 3 2 1 2 3 1 0 2 2 1 3 0 0 1 3 0 0 0 2 1 2 3 3 2 1 2 1 2 0 3 0 3 0 2 0 3 3 2 0 1 2 0 3 3 3 2 1 2 0 2 3 1 2 2 1 0 2 1 1 1 0 0 2 1 0 3 2 2 1 3 3 3 2 1 0 2 0 2 0 1 3 0 3 1 1 3 1 2 1 1 0 3 0 3 2 3 2 1 1 0 2 1 0 1 1 3 2 3 3 1 3 2 1 1 2 2 0 0 1 1 2 2 2 2 3 3 1 0 2 0 3 2 3 1 2 2 3 2 3 0 3 2 3 3 1 0
0 1 0 2 1 1 1 1 0 0 1 0 3 3 2 2 3 0 1 3 3 1 3 2 0 1 0 2 3 3 3 1 1 1 3 2 0 0 2 0 1 0 0 1 2 0 1 3 1 3 3 2 2 3 0 3 0 0 0 0 2 3 0 0 2 3 3 0 2 3 2 3 3 2 0 2 1 2 2 1 3 3 0 2 1 1 1 2 3 0 3 1 2 2 3 1 1 2 0 3 0 3 1 2 3 3 3 2 0 2 0 0 3 1 3 2 3 0 1 1 0 3 2 1 2 1 0 2 2 0 2 3 3 3 1 1 1 0 1 0 2 0 1 2 2 0 1 3 1 1 3 2 1 1 1 1 2 3 1 0 2 3 2 2 0 3 3 1 1 2 0 1 1 3 2 2 1 1 1 2 2 2 2 1 0 0 1 2 0 1 1 0 2 0 0 1 1 0 0 1
2 2 3 2 0 3 2 0 3 3 2 2 3 1 0 0 2 3 2 2 2 3 1 3 0 0 2 0 3 1 0 2 0 2 2 2 3 3 3 1 1 0 0 3 0 0 3 3 3 0 1 1 0 1 1 2 1 2 2 1 3 3 1 0 3 2 3 1 3 1 0 2 3 2 1 0 2 1 2 2 2 2 0 3 1 1 3 3 0 2 3 3 1 2 3 1 0 1 3 1 0 1 3 1 0 2 2 1 3 3 2 0 1 3 2 0 2 0 3 1 2 1 2 0 3 2 3 0 3 3 2 0 2 2 0 1 1 0 1 3 1 0 1 1 0 1 1 1 1 3 2 3 2 1 0 0 3 1 2 2 3 1 3 3 2 0 1 0 1 3 2 0 0 1 2 0 3 2 0 1 2 0 1 2 1 3 1 0 2 0 2 0 1 2 0 3 0 1 3 3
2 2 2 2 1 3 3 3 2 2 1 1 1 1 3 0 3 2 2 2 0 1 3 1 3 3 0 2 3 3 1 0 2 2 2 1 2 2 1 0 1 3 1 0 2 3 1 2 2 1 3 0 1 1 0 3 3 0 2 2 2 1 2 1 3 0 0 2 0 2 2 2 1 3 2 1 1 3 1 0 0 2 2 1 2 2 3 3 2 0 1 2 1 3 1 1 1 3 0 0 3 0 2 3 3 1 3 3 3 3 2 3 0 0 3 1 3 1 3 1 1 2 1 0 0 1 0 1 3 3 3 0 1 1 3 2 3 3 3 2 0 3 1 1 0 2 0 3 2 0 0 3 3 3 3 2 1 3 3 1 1 0 3 2 2 2 1 1 0 2 2 3 1 2 2 1 0 1 2 0 0 2 3 1 1 3 0 2 1 1 0 3 3 1 0 3 0 0 0 1
1 1 3 2 2 2 3 0 3 2 2 1 0 1 1 1 1 2 2 2 3 1 1 3 2 3 1 1 0 0 0 2 2 2 3 1 3 0 1 3 3 1 1 0 0 0 2 3 2 3 1 1 0 3 2 2 2 3 1 2 1 3 2 0 0 1 0 0 3 3 3 1 2 3 0 2 0 3 0 0 3 2 3 3 1 1 2 1 1 3 1 2 1 3 2 1 0 0 0 3 0 3 1 1 3 0 2 3 1 1 0 1 3 2 1 0 2 3 2 3 3 1 3 2 3 1 3 3 2 1 0 1 3 2 3 3 0 2 2 3 1 0 0 2 2 0 2 3 1 2 3 0 2 2 1 2 3 0 1 2 3 3 0 0 1 2 3 2 0 0 0 0 0 0 0 3 1 0 1 1 3 3 3 3 2 1 0 3 2 0 3 0 0 2 1 1 1 3 1 0
1 0 0 1 1 1 1 0 2 1 0 1 1 2 0 0 2 3 1 1 1 0 1 0 2 0 1 3 2 2 1 2 2 1 0 0 1 3 2 1 3 0 3 1 1 0 0 0 1 3 0 0 3 0 1 0 0 2 2 3 2 3 2 2 1 0 0 1 1 1 2 3 3 3 1 0 2 0 3 0 2 0 1 1 0 1 1 3 2 1 2 0 2 1 1 3 3 3 3 0 3 0 1 1 0 0 2 0 1 1 1 3 3 1 3 0 0 2 3 3 3 3 2 0 0 3 1 2 3 3 2 0 2 1 3 1 0 3 3 3 0 2 2 2 2 1 0 0 3 1 2 3 2 0 1 2 2 1 1 2 3 1 1 0 3 2 0 3 2 0 3 3 2 1 2 0 2 3 0 1 1 1 0 3 1 2 3 0 2 2 1 1 3 2 0 2 1 2 3 0
2 1 1 0 1 1 2 2 1 1 1 2 2 1 0 3 0 2 3 1 2 0 0 2 2 3 0 3 1 2 0 0 1 3 2 3 0 3 0 3 0 1 1 2 0 2 3 3 0 3 2 0 2 1 3 2 1 0 0 2 3 0 0 3 2 3 1 2 1 1 0 2 1 2 0 2 0 0 0 1 2 3 0 3 0 3 2 0 2 2 3 3 3 2 1 1 3 1 0 2 3 1 0 0 3 3 0 3 3 0 0 3 2 3 0 0 3 3 1 2 2 1 3 1 2 3 0 3 1 0 2 3 3 0 1 2 3 1 1 0 0 2 3 3 0 3 2 3 2 3 3 0 2 3 3 1 1 1 3 2 1 1 0 1 0 2 2 1 1 1 3 0 3 1 0 3 3 2 0 2 2 2 1 0 3 3 0 0 2 0 2 0 2 3 2 3 1 2 1 1
1 0 0 2 3 1 2 1 0 2 3 2 0 0 2 3 1 1 1 3 1 3 0 1 2 0 0 0 3 0 0 3 3 1 3 3 1 3 0 1 0 1 0 3 1 2 3 2 2 3 0 0 3 1 0 1 3 2 3 1 3 3 3 0 3 0 0 3 0 2 2 0 1 1 3 3 1 0 0 3 3 2 2 0 3 1 1 1 3 2 3 3 0 3 2 0 2 0 0 1 2 2 0 3 2 2 1 2 2 0 0 3 0 2 0 3 0 2 0 3 2 0 1 3 1 1 0 2 1 1 1 3 0 0 2 3 3 3 1 3 1 2 3 0 2 3 0 1 2 1 2 2 0 1 1 2 3 1 3 3 1 3 2 1 2 0 3 3 0 1 0 3 1 2 2 1 0 3 1 1 3 1 2 3 0 0 1 2 3 0 1 2 3 3 2 1 3 3 1 3
3 2 0 2 1 3 1 2 2 0 0 3 0 1 0 0 3 3 3 0 3 3 2 0 3 1 0 1 1 1 0 1 2 1 3 0 0 1 0 2 3 1 3 3 0 2 2 1 0 2 3 1 2 2 0 0 2 0 2 2 2 1 0 2 3 1 1 2 3 0 0 2 2 3 2 1 0 2 2 2 0 3 3 2 3 2 1 0 1 1 2 0 3 3 3 1 1 1 3 0 0 1 1 2 3 3 0 0 2 0 1 2 1 3 3 3 1 2 2 0 1 0 1 3 1 0 1 0 3 0 2 3 3 1 1 1 0 2 0 3 0 0 0 3 1 2 2 2 2 3 0 2 0 1 1 3 2 1 1 2 0 0 0 3 1 3 3 2 3 0 0 2 1 3 3 3 1 2 1 2 3 0 3 1 2 1 1 1 2 0 3 1 1 2 0 2 3 1 3 1
2 2 3 2 2 0 3 0 2 3 0 2 2 1 1 1 3 3 2 2 3 1 1 0 2 2 1 0 0 2 0 2 1 2 1 3 1 1 1 0 0 0 2 2 2 2 1 3 0 0 3 2 2 2 2 1 0 1 2 2 0 1 3 0 3 1 0 2 1 0 2 0 2 1 0 1 2 0 2 0 0 2 0 1 0 3 0 1 1 2 0 2 1 2 3 3 0 1 2 1 2 1 1 1 1 1 0 0 3 1 3 1 2 2 1 3 1 3 2 1 1 3 3 2 2 2 3 0 0 0 1 1 2 2 2 3 3 2 0 0 1 1 0 2 0 0 1 1 3 2 1 1 3 1 1 3 0 3 1 1 0 0 3 0 2 1 2 1 3 3 2 2 1 3 2 3 1 2 1 1 1 0 1 0 3 1 3 3 2 0 1 1 0 1 1 3 1 0 1 2
3 3 1 3 3 1 2 3 0 1 0 1 0 0 0 1 1 2 1 0 3 0 3 3 1 0 3 2 3 3 1 3 3 3 1 2 1 1 1 1 2 1 0 3 1 2 2 2 0 1 1 2 1 0 1 1 2 3 1 2 3 1 2 1 0 1 1 2 2 3 3 1 1 3 1 2 3 1 2 1 0 3 0 0 1 1 0 3 2 3 2 2 2 0 3 0 0 3 1 3 2 1 3 2 0 2 0 1 0 1 3 1 3 3 0 2 2 3 1 3 3 3 0 0 1 1 0 3 0 0 3 0 2 2 3 0 1 1 2 2 0 1 0 3 2 1 1 2 1 0 1 2 3 0 1 2 1 2 2 3 0 0 1 0 3 3 1 0 2 3 3 3 3 2 0 2 0 3 0 0 3 1 3 1 0 0 0 0 2 3 1 0 2 0 1 2 1 3 0 3
3 2 3 1 2 0 1 3 3 1 1 2 2 3 3 3 3 1 1 2 3 2 1 1 0 2 3 2 0 0 0 0 2 1 1 2 0 0 0 3 0 3 2 0 1 2 1 2 2 1 0 0 1 1 0 1 0 0 2 2 2 3 1 0 1 3 0 1 3 2 1 1 0 0 3 3 3 1 0 1 1 3 3 1 1 0 0 1 2 3 0 1 3 0 3 2 3 1 0 0 1 1 0 1 1 0 1 0 2 0 0 3 1 3 1 3 0 2 1 2 2 3 1 2 2 0 1 3 2 1 2 0 0 0 3 2 0 3 0 1 2 0 1 0 0 1 1 1 2 0 3 1 1 0 2 0 3 2 2 1 3 2 3 3 2 0 1 2 1 0 1 3 0 0 2 3 0 1 0 2 0 2 3 3 2 2 3 3 0 1 0 0 2 1 3 0 3 0 3 2
2 2 1 0 1 1 2 2 3 2 3 2 1 0 2 3 2 0 3 0 1 2 0 3 3 0 2 1 0 1 3 0 1 2 3 0 0 2 2 0 1 3 1 0 0 1 1 2 3 0 3 3 0 1 3 2 2 2 3 1 3 1 2 1 3 3 3 0 3 1 3 2 3 0 3 1 2 0 2 0 2 3 1 1 0 1 1 0 0 0 0 0 3 2 0 3 3 3 3 3 0 2 1 2 2 1 0 0 1 0 0 0 0 1 2 3 0 0 2 3 2 2 3 1 0 2 3 3 2 2 2 1 1 0 0 3 2 3 2 3 3 3 3 2 1 3 0 0 2 2 0 2 3 0 3 0 3 0 0 2 0 0 1 0 3 3 3 0 0 3 3 0 0 2 3 3 0 0 1 2 1 0 1 1 2 1 0 2 1 2 1 2 2 3 0 3 2 3 0 0
2 0 2 0 3 2 1 2 0 2 1 3 2 1 3 2 1 0 2 0 3 0 3 0 0 0 2 1 1 2 2 3 2 2 3 3 0 0 2 1 0 1 0 3 2 0 3 1 2 0 2 3 0 1 1 1 2 2 3 3 1 0 1 3 3 0 0 3 1 1 3 2 0 0 2 3 3 3 3 2 2 0 1 0 0 0 0 1 0 1 3 2 1 1 2 2 2 0 1 1 1 0 1 2 2 0 1 1 0 0 2 0 2 2 1 2 2 3 0 0 1 0 0 0 0 1 2 1 2 3 2 1 3 3 1 2 0 3 0 3 2 2 3 3 1 0 3 3 2 2 0 3 2 2 3 2 0 2 0 2 2 3 3 3 3 0 1 3 2 1 3 0 3 2 0 3 1 0 3 1 0 3 3 0 1 2 1 0 1 1 0 0 1 3 3 1 2 1 0 2
1 2 0 2 0 2 3 3 3 0 0 3 0 1 3 2 0 1 2 1 1 0 1 2 1 3 2 1 2 0 2 0 0 2 2 1 1 2 3 2 0 3 0 1 1 2 2 3 2 1 2 0 1 2 2 3 1 1 3 2 1 1 3 3 0 0 2 3 0 2 2 0 2 0 3 0 2 1 3 1 0 2 1 1 3 3 2 2 1 3 1 1 1 1 2 3 1 1 2 2 0 1 2 1 0 1 3 0 1 2 2 2 3 0 3 1 3 2 3 3 2 0 2 1 0 1 1 3 3 1 3 3 1 3 0 2 0 2 2 1 1 3 0 2 3 2 3 1 2 0 2 0 2 0 2 3 0 2 0 3 2 2 3 2 2 0 1 3 3 2 0 2 3 1 0 1 2 2 0 1 1 3 3 3 1 3 3 1 1 1 1 0 3 2 1 1 0 2 0 3
3 1 2 2 0 3 2 3 2 2 0 2 1 2 0 0 3 0 3 1 1 3 1 2 2 2 2 1 3 1 0 1 3 2 0 0 0 0 2 0 1 1 1 1 1 2 2 3 3 1 1 2 3 3 2 1 0 1 0 0 2 2 1 3 2 2 0 3 2 2 2 1 0 2 3 1 0 1 2 1 3 0 3 3 2 2 2 1 3 3 0 0 2 2 3 3 3 1 3 3 0 0 2 2 0 1 0 0 2 1 3 1 1 0 0 1 3 1 0 0 2 0 3 1 3 1 1 2 2 2 2 0 3 1 2 1 2 1 2 2 2 2 3 3 2 0 2 2 1 2 3 0 3 0 3 3 0 1 1 1 2 1 1 3 1 3 0 2 0 3 0 3 3 3 0 2 3 1 1 0 0 0 2 3 3 2 1 1 0 3 0 1 0 2 2 3 0 0 2 3
3 2 1 0 1 0 1 2 3 0 1 0 2 2 0 0 1 3 0 2 0 3 1 3 1 3 1 2 2 3 1 0 3 0 2 0 1 2 0 1 0 1 2 1 2 2 2 0 2 1 3 1 1 0 2 0 0 0 2 0 0 0 3 0 2 0 3 0 2 0 2 0 1 3 2 2 2 1 3 1 0 3 2 1 3 2 1 1 1 0 2 0 3 1 1 0 2 3 3 2 0 0 3 1 3 1 1 3 0 2 0 0 0 0 3 2 3 3 3 2 0 0 0 2 1 0 0 1 1 0 0 0 3 2 3 1 1 3 0 2 0 1 2 2 0 3 0 0 2 0 1 0 1 1 2 2 0 3 3 3 1 1 3 0 1 0 2 0 3 0 3 2 0 0 3 1 3 3 1 1 3 1 0 0 0 1 1 0 1 1 3 3 1 2 2 3 1 3 3 1
1 2 2 1 1 1 0 3 2 3 0 0 1 2 0 0 1 3 3 0 3 1 0 0 0 1 1 1 2 1 2 0 3 1 0 0 2 2 2 1 3 3 2 2 0 3 2 0 0 3 1 2 0 0 1 1 3 1 1 1 1 2 0 3 3 1 0 3 3 3 2 2 3 0 0 2 1 1 0 3 3 2 0 0 2 0 1 0 3 3 3 2 2 2 1 3 2 1 1 2 2 1 3 1 0 2 3 0 1 2 2 1 1 0 1 3 0 2 3 2 3 0 1 1 3 0 1 2 1 3 0 1 1 2 1 1 0 3 3 0 3 2 0 2 3 3 0 1 0 0 0 1 3 1 3 0 3 1 0 0 2 0 2 3 1 1 2 1 3 0 1 3 3 3 1 1 3 0 1 2 0 3 1 0 3 3 2 0 3 0 1 2 3 2 1 2 1 1 0 0
1 3 0 3 2 2 0 3 3 1 2 0 0 1 0 2 3 3 0 1 2 0 0 1 2 2 3 3 2 1 1 1 1 2 3 2 0 2 1 0 2 1 1 1 2 0 2 3 2 3 1 0 3 0 0 0 1 2 3 0 2 0 1 0 1 2 3 1 0 0 3 2 2 2 2 3 0 3 2 1 1 0 1 2 2 3 0 1 1 1 0 0 0 2 1 1 2 3 3 1 1 2 0 1 3 1 0 1 0 1 2 2 3 0 0 3 3 1 2 2 1 2 0 3 2 3 1 1 2 3 0 0 2 3 3 0 0 1 2 2 2 3 3 2 1 1 3 3 2 0 1 3 1 1 0 2 3 0 2 2 1 0 3 3 3 1 2 2 1 0 0 1 3 0 0 3 1 1 3 3 1 3 0 1 0 1 2 2 2 2 0 1 3 3 3 0 1 0 0 3
2 3 2 0 2 3 2 1 3 1 1 3 0 1 1 0 1 3 2 0 0 0 0 0 0 0 3 1 1 2 0 0 2 1 3 0 2 2 0 3 0 3 3 0 2 1 2 3 3 2 0 0 3 2 0 2 3 2 0 3 2 2 0 0 2 3 1 0 0 2 0 1 1 0 3 2 3 3 2 2 2 3 1 1 1 0 2 0 3 2 2 2 3 2 3 3 0 1 2 3 2 1 0 1 3 0 0 2 3 1 0 0 3 1 0 0 3 1 3 0 1 3 3 3 0 2 1 2 0 1 1 2 0 1 2 3 2 2 1 3 3 2 2 0 0 0 3 2 1 3 0 1 2 1 2 3 2 2 3 3 0 1 2 3 1 1 3 3 2 0 1 0 2 1 0 1 1 2 1 3 0 1 1 3 2 3 0 2 1 1 1 3 3 3 2 0 2 1 2 2
2 2 3 0 3 1 2 1 1 1 2 1 3 0 1 0 1 0 3 1 0 0 1 0 2 3 0 2 3 3 1 0 1 2 2 3 2 1 1 0 2 2 2 1 1 0 1 0 3 0 2 0 1 1 0 3 0 2 0 0 3 3 2 1 2 1 2 0 2 2 2 1 0 2 0 3 0 3 2 1 3 3 3 3 3 0 3 2 2 0 2 3 3 2 2 1 2 2 0 0 2 3 3 2 3 0 3 3 3 1 1 3 0 3 3 2 2 3 0 3 0 3 2 2 2 1 1 1 1 0 0 1 0 1 0 0 3 0 2 2 0 3 2 3 2 1 1 1 2 0 2 0 0 1 2 0 3 3 2 0 3 0 2 3 1 1 2 0 2 1 3 0 1 0 3 3 3 3 2 1 3 3 2 2 3 2 1 2 2 1 2 3 0 0 1 2 1 0 3 2
2 3 1 0 3 1 3 2 0 0 0 1 1 2 3 0 0 1 2 2 2 0 1 3 2 1 1 0 3 2 2 3 3 1 2 2 0 3 3 1 2 2 1 3 0 2 2 1 0 3 0 3 0 3 0 1 3 0 1 3 2 1 2 1 3 0 2 3 1 0 1 2 2 3 1 1 0 1 1 1 3 0 2 3 1 0 3 0 2 2 2 3 1 2 1 0 3 3 0 3 1 1 2 0 3 2 0 2 2 1 1 3 1 2 1 2 2 3 2 2 3 3 0 0 0 1 1 3 0 3 1 3 1 2 3 0 3 2 3 0 0 3 1 0 2 0 0 0 2 1 2 3 0 3 1 3 3 0 0 0 3 1 1 3 1 0 3 1 1 3 0 1 3 3 3 2 0 1 3 3 1 3 3 2 1 1 0 0 2 2 0 3 3 0 0 1 0 1 2 1
3 0 2 2 2 3 0 0 2 2 0 0 2 2 0 0 1 0 1 3 1 3 0 1 2 1 3 2 2 1 0 2 1 2 2 2 2 1 3 1 0 2 3 0 0 2 0 1 2 1 1 1 0 0 0 3 1 0 2 3 1 0 3 3 0 0 1 0 2 2 0 2 3 3 0 0 2 0 0 2 2 0 3 3 0 0 0 2 2 2 1 1 1 3 1 1 1 2 2 3 0 0 3 3 2 3 2 0 1 1 3 0 3 3 2 1 2 3 1 3 0 3 2 0 3 0 2 3 0 0 3 2 0 0 3 0 0 2 2 0 0 0 3 3 1 3 0 0 0 1 2 0 1 2 2 2 0 2 1 1 0 3 3 2 2 2 1 2 1 2 0 0 1 2 0 0 3 2 3 2 3 2 3 3 3 3 2 0 3 2 1 0 3 1 3 0 1 3 2 2
3 0 1 0 3 0 3 1 3 0 0 0 2 1 3 2 2 0 3 0 0 2 2 0 2 1 1 3 3 1 1 1 3 3 3 0 2 3 2 2 0 1 2 0 0 0 1 3 2 3 3 3 1 1 0 3 0 2 3 3 1 1 0 3 3 3 3 2 3 2 1 1 3 0 3 2 1 0 2 2 1 3 3 1 3 1 2 0 2 3 0 2 1 0 3 1 2 2 2 1 3 2 3 0 3 2 3 2 3 2 1 0 2 3 2 3 0 0 1 0 2 0 3 3 3 3 3 1 1 3 1 1 3 0 3 2 2 1 0 1 3 1 3 1 2 1 3 0 3 3 3 0 3 1 2 0 2 3 0 0 1 0 2 1 2 3 3 1 0 0 2 0 3 1 0 3 0 3 0 2 2 0 3 0 2 2 1 3 2 0 1 1 3 2 1 1 1 3 0 0
2 1 1 3 0 3 3 3 0 2 3 1 3 0 2 3 1 1 2 3 3 1 3 1 2 2 2 0 1 1 1 2 0 3 2 0 2 0 0 2 3 0 1 2 2 0 0 2 1 3 0 1 3 3 2 3 0 2 1 0 2 2 3 1 2 0 0 1 2 1 2 3 0 2 3 0 2 0 3 2 3 1 1 2 1 0 3 0 2 2 2 0 2 2 0 0 2 2 3 2 1 1 2 2 1 1 1 1 1 3 1 1 1 3 2 2 0 1 1 1 0 0 1 2 3 1 1 0 0 2 2 1 1 3 0 0 2 2 0 1 2 1 0 2 2 0 2 2 0 2 1 2 1 0 3 1 3 3 3 1 2 0 0 2 0 3 2 1 1 0 2 0 0 1 1 2 3 3 3 3 3 1 3 2 3 2 0 0 3 2 2 2 2 2 3 0 3 0 0 3
3 3 3 0 1 1 1 1 0 0 1 0 0 0 1 2 1 0 1 1 1 0 1 0 2 2 0 3 2 3 1 3 3 1 0 3 3 1 1 1 1 2 0 2 1 1 2 2 1 1 1 3 1 1 3 1 3 0 2 2 2 2 1 0 2 1 2 2 2 3 1 2 2 2 3 0 2 3 2 0 3 1 2 0 1 0 1 0 2 2 0 1 1 1 1 1 2 3 0 3 0 1 3 0 3 0 0 1 0 2 0 1 2 2 3 1 0 1 1 1 1 2 1 2 3 2 3 0 0 2 2 0 2 3 3 2 3 2 0 3 2 1 3 3 3 1 0 1 0 3 3 2 1 3 3 2 2 3 2 1 1 0 1 2 3 3 0 1 2 0 3 3 1 1 1 3 0 2 0 2 2 2 2 2 1 0 3 1 0 3 2 0 0 1 0 1 1 0 2 2
2 1 1 0 1 2 1 1 1 3 0 3 0 2 1 0 2 3 1 3 1 2 2 1 2 3 3 2 3 1 2 0 1 1 1 2 1 0 2 3 0 2 2 3 2 1 1 2 0 1 0 3 3 0 2 0 3 3 3 3 2 2 2 2 2 2 3 0 3 2 3 0 2 0 2 0 2 3 2 0 3 3 0 0 0 3 1 3 0 2 2 2 3 2 2 3 3 3 2 0 3 0 0 2 1 2 1 0 2 3 2 3 0 3 2 0 1 1 2 1 1 2 0 3 1 0 3 2 1 0 0 3 0 0 0 3 1 3 2 0 2 0 0 3 0 2 2 0 0 2 0 2 0 1 1 0 0 0 2 3 1 1 0 0 1 1 0 0 0 1 0 1 1 1 0 1 1 1 0 3 0 2 2 1 0 3 3 1 3 2 0 1 3 1 0 1 0 3 1 1
3 3 0 2 3 1 2 0 2 0 3 3 3 2 1 3 0 1 2 2 2 3 0 1 1 3 1 1 2 2 1 1 1 0 3 3 2 3 0 1 1 1 2 3 1 2 1 3 0 1 3 3 0 3 0 2 3 3 0 0 3 3 0 2 0 2 3 3 0 0 3 0 0 2 2 3 0 2 1 2 3 1 0 1 1 3 0 1 0 0 1 3 1 0 2 1 1 3 0 3 3 2 1 3 0 3 3 0 1 1 1 3 1 2 2 2 0 3 0 3 1 3 2 2 1 0 0 1 2 0 3 1 0 2 0 1 0 2 2 1 1 0 1 1 3 1 2 2 2 3 1 0 0 3 0 3 1 3 1 0 2 0 0 2 1 1 2 3 2 1 3 2 2 1 2 0 1 0 3 3 3 2 3 0 0 0 1 3 0 3 3 2 3 1 3 2 1 0 1 3
0 1 0 3 0 0 3 3 2 3 0 3 2 0 3 2 3 3 0 0 2 2 3 1 2 2 1 3 0 3 1 3 0 2 2 0 2 0 2 0 0 1 3 2 3 0 0 2 1 3 2 1 3 0 0 3 1 0 1 1 0 2 2 2 1 0 1 2 2 3 0 2 1 3 1 3 0 2 2 3 0 0 2 0 2 3 0 3 0 1 1 3 3 2 3 0 3 2 3 2 1 1 1 0 3 1 3 2 2 0 1 3 1 1 2 1 3 3 2 0 2 3 1 3 0 1 1 0 2 3 1 2 2 3 2 2 2 3 1 0 2 1 1 1 0 0 0 3 2 2 3 3 3 3 3 1 0 0 0 1 2 3 3 2 1 3 1 0 2 1 2 1 3 2 0 1 0 0 1 1 1 1 2 1 2 3 1 1 3 1 3 3 0 1 1 3 0 0 2 2
0 0 1 0 1 3 0 2 2 2 3 0 0 2 1 2 0 2 1 2 2 2 3 2 1 0 2 0 1 3 1 2 1 2 0 3 3 3 3 0 2 3 0 0 0 2 2 1 0 2 0 1 0 2 0 0 0 2 1 3 1 0 0 2 2 0 1 2 2 1 1 3 2 1 2 1 3 0 3 2 2 1 1 2 3 1 1 2 1 3 1 2 3 3 2 2 3 3 0 2 0 0 2 1 2 0 2 1 1 2 0 2 0 0 3 0 2 2 2 1 3 2 1 0 1 0 2 0 1 1 2 3 3 0 0 0 2 3 2 1 2 1 1 0 2 1 3 0 2 0 1 2 1 2 0 2 0 2 3 0 3 0 3 1 1 3 0 0 2 3 3 2 0 2 0 0 1 0 0 0 2 2 1 0 2 0 3 3 1 1 1 2 0 0 3 3 0 3 3 2
0 1 1 3 3 3 2 1 0 1 2 1 2 0 2 2 0 2 2 3 2 0 2 2 0 3 1 3 2 2 0 2 0 0 2 2 3 1 3 0 1 3 3 3 1 3 0 0 2 1 2 2 0 1 3 0 1 0 3 3 0 1 0 2 2 1 0 1 3 0 1 3 1 2 0 3 2 1 3 0 0 1 3 2 2 3 2 1 3 0 1 3 2 1 0 2 2 1 2 0 3 2 0 3 2 2 2 0 3 2 2 2 1 2 3 1 1 2 0 1 1 3 1 2 1 3 0 3 1 1 1 2 3 0 2 3 1 1 1 1 3 0 0 0 2 0 2 3 2 2 3 3 3 0 0 0 3 1 0 0 3 3 3 2 3 3 2 3 2 1 3 2 1 0 3 2 2 0 0 3 2 3 1 0 0 3 2 1 1 3 0 2 3 0 2 0 0 0 2 2
1 1 1 0 1 3 0 0 1 1 1 1 0 0 2 1 3 3 0 1 1 2 3 1 0 1 0 0 3 2 3 2 3 1 1 2 3 3 3 2 3 1 3 3 3 3 3 1 3 2 3 0 2 0 0 2 0 3 3 2 1 3 2 2 3 2 2 1 2 3 0 3 1 1 1 3 3 0 1 2 1 3 3 0 0 3 0 3 1 2 1 3 1 2 1 0 3 3 1 2 3 1 1 1 2 1 0 3 3 2 0 1 0 3 1 0 3 2 3 3 2 2 0 2 1 1 0 0 3 0 2 1 0 3 0 1 3 1 0 2 2 1 0 1 2 0 2 3 0 1 1 3 0 3 3 2 2 2 3 1 0 1 3 3 1 0 2 2 2 3 3 0 2 2 1 2 1 0 0 0 3 0 2 2 0 3 2 1 3 1 1 1 2 1 1 0 2 0 1 0
0 0 2 3 2 2 1 3 2 1 3 1 2 1 2 2 0 1 0 1 3 3 3 1 3 1 3 1 1 2 3 3 3 2 3 1 0 1 0 0 1 0 1 1 1 3 1 3 2 3 3 3 2 1 3 1 1 1 1 0 2 3 2 0 0 2 0 3 1 2 0 2 0 2 2 0 0 1 1 2 3 2 1 3 2 3 3 0 3 3 1 1 0 2 0 1 0 0 2 3 0 0 1 3 2 0 1 0 0 2 2 1 1 3 1 3 3 2 0 1 0 0 3 0 1 2 3 1 1 2 3 0 1 0 1 1 0 2 3 1 3 1 1 3 3 3 3 0 1 0 1 0 3 0 1 2 1 0 1 1 0 3 1 0 1 3 0 2 0 0 1 3 2 2 0 1 2 0 1 2 3 2 0 1 2 2 3 3 0 3 1 1 3 0 1 3 2 0 2 3
2 0 0 3 3 2 0 1 1 1 0 1 3 2 1 1 3 0 0 3 0 0 0 2 1 3 0 0 0 1 2 3 3 2 1 1 3 1 3 3 3 2 1 2 3 0 2 1 2 1 1 2 2 2 0 3 3 1 2 2 1 0 3 3 3 2 2 0 2 1 3 2 0 1 1 2 0 1 3 3 3 2 1 0 2 1 1 0 3 0 0 0 1 0 1 3 2 3 3 2 2 2 2 1 1 2 2 3 1 1 2 0 2 0 1 1 0 2 0 3 3 1 1 3 1 1 0 3 3 3 3 3 3 3 0 3 3 1 3 3 3 1 0 0 1 0 3 3 0 3 0 3 2 2 3 0 2 0 1 0 1 1 2 1 0 2 2 1 3 2 3 0 3 1 2 2 3 3 3 1 2 1 0 3 3 0 3 3 0 0 3 1 2 3 0 1 0 1 3 2
2 3 1 3 2 0 3 0 3 2 3 3 3 3 3 2 0 3 2 2 2 1 0 2 0 3 2 1 0 2 1 1 2 0 1 1 3 0 3 2 0 0 2 0 1 2 0 3 1 3 1 0 3 3 1 1 2 3 2 0 2 2 2 3 2 2 3 3 0 1 3 1 1 3 3 0 2 0 1 1 0 3 3 1 0 0 1 2 3 0 0 3 2 0 0 3 0 3 0 0 1 2 0 1 3 0 1 3 0 2 2 0 0 2 2 3 0 1 0 1 0 0 3 1 1 2 2 1 2 0 0 1 0 3 2 1 0 1 2 1 2 0 0 1 0 1 1 1 0 0 2 1 3 1 2 1 0 3 3 0 0 2 3 2 1 3 0 0 1 0 3 3 1 0 1 0 1 1 0 0 3 2 2 2 2 2 3 1 3 2 3 1 1 1 3 3 1 3 1 0
2 0 0 0 2 3 0 0 2 3 0 2 1 0 2 1 0 0 2 1 0 3 1 0 2 1 1 1 2 3 2 0 0 2 1 0 1 2 3 2 0 3 3 1 1 0 2 3 2 3 3 0 0 2 2 2 3 2 2 0 0 2 2 0 0 1 3 1 2 2 2 1 2 0 1 0 3 2 1 0 0 3 2 0 2 1 1 2 1 2 3 1 3 0 2 0 0 3 0 1 2 1 2 3 1 0 3 3 3 2 0 2 0 0 3 3 3 3 0 1 2 0 1 1 3 1 3 3 3 2 1 1 3 3 1 0 3 1 3 3 1 2 1 1 1 3 3 3 2 2 0 2 0 1 2 1 0 3 3 3 2 0 3 2 3 0 3 2 1 3 3 0 3 0 1 3 3 0 0 1 2 3 3 3 3 1 1 3 0 0 3 0 0 2 2 3 3 0 1 2
3 1 3 2 0 0 1 2 0 0 0 3 1 3 3 1 2 1 0 3 3 3 3 2 2 2 1 2 2 2 2 3 3 0 1 1 2 2 1 3 0 1 1 2 2 1 0 3 1 3 2 2 0 2 1 0 1 3 3 1 3 0 1 2 0 2 1 3 1 1 3 2 0 2 3 2 0 0 0 3 3 3 3 0 3 1 1 1 2 2 0 3 3 1 2 3 3 3 0 0 2 2 3 1 0 3 3 0 0 2 2 1 0 2 2 1 0 0 0 0 0 1 1 1 2 3 2 2 3 1 2 3 3 3 3 1 2 3 2 0 2 1 1 2 1 2 3 1 1 3 2 3 2 0 0 0 3 1 2 3 2 1 3 0 3 1 0 2 3 3 1 3 3 1 3 1 0 2 3 1 0 1 2 1 0 0 0 2 2 0 2 2 3 1 3 2 0 1 0 2
3 0 2 2 1 2 3 0 0 3 0 1 3 0 3 3 1 3 2 3 1 3 3 0 0 0 2 1 1 0 2 1 0 3 3 1 3 3 3 2 2 1 1 1 0 3 0 1 1 3 2 2 1 3 0 1 2 2 1 2 3 2 0 3 2 2 1 3 2 2 1 1 0 1 2 2 3 1 1 1 2 0 1 0 0 0 0 3 2 1 3 3 1 0 3 3 1 3 2 2 0 3 0 3 1 2 2 0 3 2 0 1 1 2 1 2 1 2 1 0 1 3 0 3 0 3 2 0 0 1 1 0 0 3 1 1 0 3 1 0 1 0 1 1 3 1 3 2 0 3 3 1 1 1 3 2 2 2 3 2 2 0 0 0 0 1 0 1 1 3 0 1 3 1 2 1 2 0 2 3 0 2 1 1 1 1 1 0 2 3 3 3 3 2 2 1 1 1 2 0
2 2 1 1 2 1 3 3 0 3 3 1 1 1 2 2 2 0 1 1 1 3 1 2 0 2 3 1 2 3 0 1 3 1 2 2 3 2 2 0 3 3 0 1 1 0 2 2 3 2 0 3 3 3 2 0 0 2 2 2 2 3 2 0 2 0 2 0 2 2 0 3 2 0 2 3 0 0 2 0 3 0 2 2 3 1 3 1 2 2 2 1 0 0 0 3 0 1 2 1 2 3 0 1 1 3 1 1 3 3 2 2 1 1 1 3 0 1 0 3 2 1 3 0 0 1 0 1 0 1 3 3 2 1 3 3 0 1 0 0 3 1 3 0 2 1 2 3 2 1 3 3 3 0 2 0 0 3 2 2 0 0 2 1 1 0 0 1 2 1 2 3 2 3 0 2 2 3 2 0 0 0 3 3 2 1 3 2 3 3 1 0 0 2 3 1 2 3 0 1
1 2 1 0 2 2 3 0 1 3 1 3 3 1 1 1 2 3 3 1 2 1 0 1 0 0 2 0 2 3 0 0 0 3 1 3 2 0 3 0 3 1 0 3 0 2 3 3 1 3 2 1 3 3 1 2 0 2 1 0 0 3 0 2 0 3 1 1 3 1 1 1 2 1 2 0 0 2 3 2 1 3 1 3 0 0 3 1 3 1 2 0 2 2 3 1 3 1 1 0 1 1 1 0 3 3 2 2 3 3 3 2 0 3 3 2 2 1 1 2 2 3 1 0 1 3 0 1 2 1 0 0 1 3 3 2 2 1 1 0 3 3 2 3 3 0 1 0 1 3 3 1 3 2 1 0 3 1 3 1 0 3 3 1 0 3 1 3 1 1 1 2 3 1 0 0 0 1 3 3 3 3 0 1 3 0 3 3 0 2 0 0 3 1 0 1 1 2 1 3
0 0 3 0 2 3 2 1 1 3 1 0 0 3 3 2 1 1 0 0 0 0 0 2 0 0 0 0 1 2 3 3 0 3 3 1 3 3 2 1 3 3 1 3 1 3 0 2 1 1 1 1 2 3 1 1 2 1 3 0 2 3 0 0 2 3 2 0 1 2 2 0 2 1 0 2 0 0 1 1 0 1 0 3 3 3 2 2 0 3 3 3 3 3 1 3 1 0 1 1 3 0 2 1 3 0 2 0 2 3 3 2 0 3 3 3 3 3 1 2 3 3 3 0 1 2 1 3 3 3 1 0 0 3 0 3 1 2 3 0 2 0 2 0 0 3 0 2 1 1 3 1 1 1 2 3 3 0 0 0 0 1 0 1 3 0 0 2 1 2 3 2 0 2 3 1 0 3 2 3 3 0 1 0 0 3 1 0 0 1 1 0 0 2 1 0 0 1 2 3
0 2 2 1 0 2 3 3 0 0 2 0 1 1 2 2 1 2 2 1 2 2 1 0 1 0 3 2 2 0 3 1 3 3 0 1 0 2 0 0 3 2 0 0 1 2 0 0 0 1 3 3 2 0 2 3 2 2 3 3 0 3 1 3 0 3 3 1 0 0 3 0 2 0 0 2 2 0 2 0 3 0 3 3 2 3 2 2 2 0 0 0 2 3 1 3 3 3 3 1 1 3 3 1 2 2 0 1 3 0 0 1 1 0 0 0 3 2 1 3 1 1 2 0 0 3 1 2 0 1 2 2 0 3 3 1 2 2 2 3 3 3 3 0 0 2 1 3 3 1 1 1 2 0 2 2 3 1 0 2 3 3 2 2 2 1 3 2 1 3 2 3 2 1 2 0 0 0 0 3 1 0 2 0 0 2 3 3 1 0 0 0 1 3 0 2 0 3 2 3
1 2 1 2 2 1 2 0 1 1 2 0 1 2 2 0 3 2 0 1 1 2 1 2 3 3 0 0 1 1 0 1 3 1 3 3 1 0 3 3 2 3 1 2 3 0 1 3 1 3 1 3 0 0 2 2 3 2 3 3 0 1 3 0 3 1 1 0 0 1 1 0 3 3 1 1 2 0 1 3 3 2 2 2 3 2 1 1 3 1 2 1 0 3 1 0 3 3 0 1 3 1 3 3 2 0 2 1 2 0 2 0 0 0 0 2 1 2 1 3 1 0 0 0 3 0 0 0 1 1 3 3 3 3 0 3 0 1 1 3 2 1 1 2 2 2 1 2 2 1 2 1 0 1 2 3 1 1 3 1 0 0 1 3 1 1 3 0 1 2 3 0 0 3 2 2 3 0 1 1 3 0 2 2 0 2 1 1 1 1 3 3 2 3 2 2 3 2 2 1
2 2 2 3 0 3 0 0 2 3 1 2 3 2 1 3 1 1 0 3 1 2 1 2 2 0 3 3 3 3 0 2 0 3 1 2 3 3 1 1 1 2 1 1 2 1 0 0 3 2 3 2 1 2 0 1 3 0 3 1 3 0 2 2 3 1 0 2 1 1 1 3 0 1 0 3 1 2 0 2 2 0 2 1 1 0 3 3 1 1 0 1 0 0 2 0 3 3 2 0 1 2 3 0 2 2 1 1 3 1 1 1 1 2 3 3 3 2 2 1 1 0 3 1 3 2 0 2 3 3 3 3 1 2 1 2 0 0 0 0 3 3 0 3 0 3 2 3 2 1 2 3 0 3 2 1 3 1 2 2 2 0 3 3 1 0 0 3 0 0 3 1 0 2 3 3 2 0 2 1 0 2 0 0 2 0 2 2 0 1 2 1 0 0 3 3 0 1 3 1
0 3 1 2 2 2 0 0 0 1 2 3 0 0 1 1 3 1 0 0 0 2 0 0 0 1 3 1 1 2 1 2 1 0 3 3 0 2 0 2 3 1 2 3 3 1 3 0 2 2 0 1 2 1 1 3 1 3 0 2 1 2 1 1 2 2 2 2 2 1 3 1 3 3 3 3 0 2 3 0 1 1 3 2 2 0 1 1 0 0 1 3 0 0 0 0 2 3 2 1 2 1 0 1 3 3 1 0 2 3 0 3 1 2 3 0 2 2 2 2 2 3 0 2 0 0 2 3 2 3 2 3 3 1 0 0 3 3 1 2 0 2 0 3 0 0 2 0 3 0 1 0 0 0 1 0 2 1 0 2 0 1 3 3 1 2 1 3 0 1 2 1 2 0 3 1 2 3 1 0 1 0 2 1 3 2 1 3 1 1 2 0 2 0 3 1 3 2 1 2
1 2 2 3 0 3 3 0 3 3 0 0 0 2 1 0 0 3 2 1 3 1 2 2 0 2 3 0 1 3 0 1 2 3 3 1 2 1 1 2 0 0 2 2 3 1 3 0 2 3 2 3 0 0 1 0 1 3 2 0 3 0 0 2 3 3 2 2 1 2 1 2 2 0 3 2 3 2 3 3 0 2 2 0 2 1 0 2 1 0 1 1 0 1 2 3 1 3 3 2 1 2 0 1 0 2 3 2 0 3 1 1 0 3 3 2 3 0 1 2 0 2 1 0 1 3 1 0 0 3 3 3 0 0 2 2 0 0 0 2 2 0 3 1 3 3 1 3 1 1 0 1 1 3 2 3 0 1 1 0 2 1 1 0 0 0 1 3 2 3 0 3 2 1 1 3 2 2 3 2 1 3 1 2 3 0 1 3 3 0 1 2 2 2 2 0 1 3 0 2
0 0 1 3 0 0 2 1 1 2 1 2 2 3 2 0 0 2 3 2 3 1 1 2 3 0 1 1 1 3 1 2 1 2 0 2 3 1 3 3 2 2 3 0 3 0 3 2 2 3 3 2 2 2 3 2 0 3 0 1 3 2 0 1 3 0 1 2 2 2 2 0 1 2 3 0 0 3 0 0 0 1 0 2 1 2 0 1 1 2 2 2 2 1 0 3 1 2 0 2 1 1 1 3 1 1 1 3 1 1 1 2 0 0 3 2 2 2 0 2 2 1 3 3 1 3 2 2 0 2 1 3 0 2 1 2 0 3 1 1 1 0 3 2 0 0 2 3 0 3 1 0 1 3 1 1 1 0 0 3 1 1 0 3 1 2 3 0 2 3 0 1 3 0 1 2 3 0 0 2 3 2 0 2 0 1 2 0 2 1 2 0 2 1 2 3 0 1 2 0
1 2 1 0 3 1 0 1 1 1 2 2 0 1 3 1 2 2 0 0 2 3 3 1 3 1 3 1 2 3 3 0 0 1 2 0 1 2 0 2 3 2 1 3 0 2 1 3 0 3 3 2 2 3 1 2 2 0 2 0 3 2 0 1 2 2 1 0 1 3 3 0 1 3 1 1 1 1 2 1 2 1 2 3 2 2 0 0 3 1 0 2 1 3 3 0 0 0 3 1 2 1 3 1 1 1 2 1 0 0 2 3 2 3 3 2 1 2 1 2 0 3 1 2 1 1 3 0 2 2 3 3 1 1 2 0 0 1 3 0 3 3 3 3 0 1 2 2 3 0 2 1 3 2 1 0 1 1 0 3 0 0 1 2 3 3 0 2 0 2 2 0 2 1 2 2 1 2 1 2 3 3 3 0 2 2 1 2 1 2 2 2 0 1 3 1 0 3 3 0
0 0 2 0 3 0 0 1 0 0 0 3 1 3 1 2 1 0 3 3 1 1 0 3 0 1 2 1 2 1 3 3 2 3 1 0 3 0 3 3 2 0 1 3 1 2 2 0 0 2 1 3 2 2 3 3 0 3 0 0 1 0 0 2 3 0 2 3 0 1 2 2 3 1 2 2 1 3 0 3 1 1 2 0 2 1 0 0 3 2 1 0 2 2 2 3 3 3 1 3 3 2 2 3 3 1 0 0 1 1 3 2 2 0 0 0 0 3 2 3 1 1 3 3 1 0 3 2 1 2 0 1 0 0 1 1 1 1 1 2 3 2 3 1 0 0 3 2 3 2 3 1 2 2 3 1 3 2 2 0 0 2 2 1 3 1 3 0 1 0 1 2 3 3 1 1 2 2 0 0 0 0 1 1 3 1 0 3 2 3 2 0 1 2 1 0 2 1 0 1
0 1 1 1 1 0 3 1 2 3 1 0 0 2 3 2 3 0 1 1 0 2 1 1 1 1 1 0 0 2 1 0 3 3 2 0 1 2 3 1 0 2 3 1 2 3 3 2 3 2 3 3 2 1 2 1 1 0 2 3 3 3 2 0 2 0 0 0 1 0 2 1 1 1 0 1 3 3 2 0 2 0 1 2 0 3 2 3 2 2 2 1 3 0 3 3 3 2 2 0 2 2 1 1 3 0 1 0 3 2 1 1 2 2 2 0 3 3 3 3 0 3 0 0 3 3 3 2 3 3 0 3 1 2 1 1 2 0 2 2 2 1 1 1 1 3 0 0 1 3 0 2 3 3 3 2 0 2 0 0 1 0 2 2 1 1 2 0 3 2 0 0 0 1 1 2 1 0 1 3 3 1 0 2 1 2 0 3 0 2 2 0 1 1 2 3 2 2 1 2
1 2 3 3 0 1 1 3 0 2 2 2 1 2 1 2 1 3 1 2 1 0 3 3 1 2 1 2 0 3 3 0 1 1 3 1 0 1 1 2 2 2 2 2 0 3 2 1 0 2 1 1 3 2 3 0 3 3 0 0 1 2 1 1 1 2 1 2 1 3 0 2 2 2 0 3 1 3 3 1 1 3 1 3 2 2 0 3 1 3 1 3 3 1 0 2 0 0 3 1 2 0 2 2 0 3 0 3 2 1 2 2 3 3 0 0 0 1 1 3 2 2 0 2 3 0 2 1 3 0 0 2 3 3 1 1 1 1 2 1 1 0 0 2 3 0 1 0 0 3 2 1 0 2 3 0 0 2 0 0 0 2 3 3 2 1 2 3 0 0 0 1 3 0 2 1 2 3 1 2 2 3 2 3 3 3 2 0 0 0 1 2 3 2 0 3 3 0 3 3
0 1 1 1 2 2 3 1 2 2 0 0 3 3 2 3 0 0 1 3 0 2 1 3 0 2 1 1 1 3 1 1 1 2 3 2 1 1 2 3 3 3 0 3 3 3 2 1 2 0 2 1 1 3 1 1 0 0 2 1 3 3 3 2 3 2 0 2 0 1 0 3 0 3 3 2 0 2 3 3 1 2 1 3 3 2 0 1 1 2 0 2 0 0 0 3 3 2 3 0 2 2 3 2 3 0 1 0 3 0 3 1 3 3 2 0 2 1 3 1 3 1 1 0 1 1 2 1 2 1 3 3 1 0 0 3 0 1 2 3 2 2 3 0 0 1 1 0 1 3 2 0 1 2 0 1 3 1 3 1 2 1 0 3 1 1 3 1 2 3 2 1 0 1 0 0 3 1 2 1 3 1 2 0 2 1 2 0 1 0 0 2 1 2 1 1 0 1 3 2
3 3 3 1 3 1 1 1 2 3 3 0 1 0 3 0 0 1 1 0 3 0 2 0 3 2 0 0 3 0 0 3 2 2 1 0 3 0 0 3 2 1 3 0 1 3 0 2 3 1 1 1 3 2 1 2 1 1 0 0 3 1 2 3 0 0 3 0 1 1 0 3 0 2 1 2 3 1 2 3 2 2 1 0 0 3 1 1 3 2 2 0 2 0 1 0 1 3 3 2 3 3 0 0 3 2 1 0 0 1 2 2 1 1 0 1 2 1 0 3 1 3 1 3 1 2 2 2 0 3 0 1 3 2 3 1 0 0 0 0 3 1 1 3 3 3 3 2 2 3 2 1 0 0 3 3 0 0 0 3 3 2 3 1 0 3 3 3 0 0 0 3 3 1 2 0 2 2 2 1 2 0 0 2 3 3 1 0 1 1 3 0 3 1 0 3 0 0 1 2
3 3 2 0 3 2 3 2 3 3 3 0 0 2 2 3 3 1 3 0 2 2 0 2 2 0 3 3 1 0 2 2 0 0 3 3 3 0 2 2 1 0 3 3 2 1 3 1 1 0 1 0 2 2 3 2 0 3 3 1 2 0 0 3 2 2 2 0 0 2 0 1 0 2 3 1 1 3 0 3 1 1 1 3 1 2 0 2 2 3 3 0 0 0 3 1 0 2 2 1 3 3 1 1 2 2 3 2 3 3 2 3 3 2 3 2 3 1 0 3 2 3 3 2 2 0 2 3 2 3 1 3 2 1 0 0 2 1 1 1 0 1 1 0 3 3 2 2 3 3 0 0 0 1 1 2 2 2 1 0 0 3 2 2 0 1 3 3 2 1 1 3 2 0 1 0 3 1 0 0 2 1 2 3 2 2 2 3 2 3 0 0 3 3 0 2 1 0 1 1
2 0 0 3 1 0 0 3 1 0 0 0 1 3 0 1 2 3 3 0 2 3 0 0 1 2 2 3 3 0 0 1 3 2 2 0 2 3 3 2 3 0 2 2 0 2 2 3 1 3 2 3 1 3 3 0 1 0 2 1 2 1 1 3 3 3 3 3 0 3 0 3 3 3 3 3 1 0 0 0 0 0 3 3 1 1 2 0 0 1 2 3 2 0 2 3 3 2 3 0 3 2 3 2 3 1 3 1 3 3 1 1 0 3 0 1 3 2 2 1 0 2 0 1 0 1 0 2 3 3 2 3 3 3 1 0 1 2 2 1 0 0 2 2 0 0 1 3 3 1 2 1 3 0 3 3 1 3 3 1 1 1 3 1 1 1 1 3 2 3 0 3 2 2 0 2 2 1 0 1 3 3 0 2 3 1 0 1 1 0 2 0 0 0 3 3 1 0 3 2
1 2 0 2 0 2 1 1 0 0 2 2 0 0 2 1 2 2 0 3 2 2 2 2 0 1 2 2 0 1 0 1 1 3 2 1 3 3 3 3 3 1 3 3 3 1 3 2 1 0 0 1 3 2 2 2 3 0 3 2 3 3 0 0 3 2 1 0 2 0 2 3 2 3 1 3 1 2 0 1 0 3 2 0 0 3 0 3 2 2 3 2 0 0 2 3 0 0 3 1 0 1 1 2 2 3 1 2 2 1 1 1 0 0 2 0 3 2 1 0 0 0 1 2 1 0 2 3 0 2 2 0 3 1 0 1 2 1 0 0 3 0 0 2 2 3 1 0 0 3 2 0 2 3 3 3 1 2 0 2 3 1 2 2 1 0 1 1 2 1 1 3 3 3 3 2 1 0 0 1 0 2 2 1 1 2 0 3 3 3 0 3 2 1 2 0 1 0 2 3
3 1 1 2 0 2 0 3 2 1 0 2 0 2 3 0 0 3 0 1 0 0 1 0 2 3 1 3 3 0 0 0 3 2 1 1 0 1 3 1 3 3 2 1 3 2 3 0 2 1 0 2 3 1 3 2 2 3 0 0 1 0 0 1 2 2 1 0 2 2 1 3 1 3 0 3 0 3 1 3 2 2 2 1 1 3 3 3 3 3 2 0 0 0 1 1 3 2 1 0 3 1 3 2 1 3 2 3 0 0 3 2 2 2 1 2 0 1 0 0 1 3 1 1 3 2 3 1 3 0 0 0 3 2 2 1 0 2 3 0 3 1 0 1 1 2 1 1 1 0 3 2 0 2 0 0 2 1 0 1 2 1 2 3 1 1 1 1 0 2 3 0 2 3 3 1 1 3 3 1 0 3 1 3 2 3 1 2 1 3 1 2 1 0 0 1 1 0 1 3
2 0 1 2 3 3 1 2 1 0 2 0 3 1 2 0 1 0 2 1 2 3 1 1 3 1 0 1 3 0 0 0 0 2 2 3 0 1 0 0 3 0 3 1 3 3 0 0 1 3 3 3 2 0 3 3 0 2 2 1 1 2 0 3 3 1 2 0 0 3 0 2 3 2 1 2 0 2 0 3 1 0 2 3 1 1 0 2 2 1 2 1 1 2 1 3 3 2 0 1 3 0 2 3 3 1 3 3 2 3 1 0 2 0 2 2 3 0 2 3 0 0 1 0 0 3 2 2 0 0 0 3 0 1 1 0 0 2 2 3 3 2 0 1 3 1 0 1 0 2 3 0 2 2 2 0 3 3 1 1 2 1 2 0 3 1 0 0 0 2 0 0 0 1 1 0 1 1 1 0 1 2 1 3 2 0 2 0 1 1 2 0 0 1 2 2 2 0 0 1
3 0 0 0 2 3 3 2 2 2 1 0 3 0 0 0 2 3 1 3 1 2 1 1 1 1 3 1 1 0 1 0 3 0 1 2 1 2 1 2 1 0 2 3 2 0 0 2 1 3 0 0 3 1 3 0 0 2 3 1 0 2 1 3 2 0 0 3 0 0 1 2 3 1 3 3 0 1 3 1 3 1 1 1 0 1 2 3 1 3 0 0 0 3 3 3 2 0 1 2 2 0 0 1 2 2 3 1 1 0 2 3 3 0 3 0 0 3 1 1 0 1 1 3 3 1 0 0 2 2 2 0 2 3 1 0 2 2 1 1 0 2 2 1 1 0 1 3 2 3 2 3 1 2 0 2 0 3 3 2 1 0 0 2 0 3 3 0 2 1 1 0 3 1 3 3 1 0 1 1 1 0 3 1 1 1 1 1 1 2 0 2 0 0 3 3 0 3 1 0
1 2 0 3 2 2 0 3 2 2 3 2 3 0 2 1 1 1 2 3 3 0 0 3 1 1 1 1 1 3 2 0 2 1 0 2 0 3 0 3 1 2 2 1 3 2 0 1 3 0 1 2 3 0 1 0 0 2 0 0 2 1 3 0 2 2 2 1 3 0 3 1 3 2 3 2 3 2 1 0 1 1 0 1 2 3 2 1 0 2 2 3 0 2 1 3 2 1 1 2 2 2 1 3 2 2 3 2 1 0 3 0 0 2 0 0 2 0 0 1 0 0 0 2 1 1 2 1 3 1 0 3 3 2 2 2 3 3 2 1 1 0 3 2 1 0 1 1 0 1 1 1 0 1 0 2 2 3 0 3 0 0 1 2 0 1 3 0 3 2 2 2 3 2 1 2 0 0 1 3 1 0 1 3 1 0 2 1 1 1 2 1 2 1 0 2 2 2 3 0
2 1 1 1 3 3 1 0 1 1 3 2 0 2 0 3 3 3 3 1 1 0 2 0 3 2 2 1 2 0 3 2 3 2 2 0 3 2 3 3 2 0 0 0 2 3 2 3 2 1 2 1 3 0 1 3 1 3 2 2 2 1 2 3 1 2 1 3 2 3 3 3 3 2 1 3 3 2 3 3 3 1 2 3 3 2 3 1 2 2 1 2 1 2 2 1 3 3 0 3 0 3 2 3 3 1 0 1 0 1 3 0 2 0 3 3 1 1 2 3 3 2 3 2 0 0 2 0 0 1 3 3 3 0 1 0 0 0 3 0 0 1 1 0 1 2 1 3 0 3 0 0 1 1 1 1 2 3 2 2 0 0 2 3 2 0 3 3 0 0 3 0 0 2 3 2 3 1 2 3 1 3 0 2 2 3 3 2 3 1 0 0 1 1 2 0 1 2 2 2
3 1 3 0 2 1 2 2 2 2 1 1 3 0 0 2 1 2 1 1 1 0 1 2 3 0 0 2 1 0 0 2 0 2 1 0 1 1 2 3 1 1 1 3 0 0 3 1 0 0 1 0 3 1 2 3 3 0 1 3 1 0 3 0 0 2 0 2 3 2 0 0 2 0 2 0 2 3 3 3 0 3 2 1 3 1 1 0 3 2 3 2 1 0 1 1 0 0 0 2 1 0 3 0 0 0 3 3 2 3 2 0 0 2 2 0 3 3 3 1 3 1 0 0 2 0 1 1 0 3 3 0 3 0 2 2 2 2 0 1 2 3 2 1 1 0 2 0 3 2 3 3 0 0 2 0 1 1 3 3 3 1 2 2 2 2 0 2 2 1 0 3 3 1 3 1 3 1 1 1 0 2 1 0 3 3 0 0 1 2 2 3 2 0 0 2 1 3 0 1
3 0 1 2 0 2 2 3 0 0 0 0 2 2 2 2 1 0 0 0 0 1 2 3 3 1 0 0 3 0 0 1 3 1 2 0 3 2 0 0 0 2 0 0 2 3 3 1 1 2 0 1 0 0 0 0 0 3 0 2 1 0 1 2 3 1 1 0 2 1 2 1 2 0 0 3 3 1 3 2 0 1 3 2 3 2 3 2 3 1 1 0 0 3 0 3 2 2 1 0 3 1 2 1 0 0 2 1 3 1 2 0 3 3 0 2 2 0 0 2 1 0 2 1 3 3 1 1 2 2 1 1 3 0 0 0 0 3 1 3 1 0 2 1 3 2 3 2 0 2 0 3 3 1 2 0 2 0 0 1 1 2 1 1 2 0 0 0 1 2 1 3 0 3 3 3 3 0 2 0 2 0 1 3 0 2 3 1 1 0 1 3 1 3 2 0 0 1 1 3
1 3 2 1 3 2 1 2 1 2 1 1 2 2 1 1 1 2 1 0 2 2 0 0 0 2 1 2 1 1 3 0 2 0 2 0 1 3 1 1 0 3 3 1 0 3 2 3 1 0 3 3 2 1 0 2 0 1 3 0 1 3 2 1 1 0 0 1 2 1 3 1 3 0 2 0 3 1 0 2 3 1 3 2 3 2 3 3 0 1 2 1 0 2 0 3 0 1 3 3 1 0 3 1 2 3 3 0 3 3 1 2 2 2 1 1 1 2 0 0 1 2 1 3 2 1 0 2 1 1 0 2 2 3 0 1 0 1 1 0 2 1 2 1 3 3 1 1 3 2 1 3 3 2 2 0 2 0 2 3 2 2 1 0 3 1 2 0 0 0 0 0 0 2 0 1 0 3 1 3 1 0 2 3 2 0 3 0 2 3 3 0 0 3 2 3 1 3 1 0
3 0 1 2 2 3 2 3 1 3 3 3 1 0 3 2 1 1 0 1 2 1 3 2 3 0 1 2 1 2 0 2 3 3 1 1 0 2 1 0 3 0 1 1 1 2 1 0 0 1 1 0 3 3 0 2 1 1 1 3 1 0 2 1 2 3 1 2 3 1 2 0 3 0 3 3 0 2 0 2 3 2 3 2 1 1 3 1 2 0 2 3 2 1 2 1 3 2 3 1 3 3 0 1 1 2 3 1 2 0 1 2 2 1 3 0 3 3 3 1 1 0 0 0 2 3 1 1 1 2 1 2 1 0 2 3 0 0 1 2 0 0 0 3 0 0 1 0 1 1 3 2 2 2 0 3 3 0 2 0 2 3 3 0 2 1 3 2 0 2 2 3 1 0 2 0 3 0 3 1 3 3 0 1 2 3 2 0 3 0 0 3 3 0 2 0 1 1 1 2
2 2 1 1 0 0 1 1 0 1 1 0 3 1 3 0 2 1 1 0 3 1 0 1 2 2 2 0 3 1 2 0 2 3 1 1 3 3 2 3 1 0 3 3 3 0 1 1 2 2 1 3 1 1 0 0 3 1 3 0 1 1 0 0 2 2 0 3 3 1 3 2 2 1 3 0 1 2 1 3 2 3 1 0 2 2 3 3 2 2 1 1 0 2 3 2 3 1 3 1 1 3 2 3 2 2 2 1 1 2 0 3 2 1 3 0 3 1 3 0 0 3 0 0 0 0 2 2 0 3 2 0 3 2 3 0 1 3 3 1 1 2 3 3 3 3 2 0 3 0 1 1 0 3 0 3 0 0 2 2 2 1 0 0 0 2 1 3 0 0 1 0 0 0 0 0 2 1 1 0 2 1 2 0 2 3 2 2 1 3 1 0 2 1 2 1 1 2 1 0
2 3 0 1 1 0 1 3 0 2 2 0 3 2 0 3 1 0 3 2 0 1 1 2 2 0 1 2 1 0 0 0 1 2 2 3 2 2 1 3 3 0 3 2 3 3 1 2 1 3 3 3 2 3 1 1 2 2 2 2 1 0 3 2 3 0 3 0 1 1 1 2 3 3 0 3 3 1 1 0 0 3 2 1 2 3 3 0 0 0 3 0 2 2 0 0 3 2 3 0 3 2 0 3 3 0 0 1 3 2 3 3 1 3 3 2 1 3 3 3 2 0 2 3 0 1 2 0 2 1 1 3 2 0 2 0 1 2 0 0 1 2 1 3 2 3 2 3 3 2 0 2 2 1 3 2 1 0 3 1 0 0 3 2 0 2 0 1 3 0 1 3 1 3 2 1 1 0 0 1 3 2 0 3 3 3 1 3 0 3 1 1 1 2 0 0 0 2 1 2
1 2 0 3 3 2 1 0 0 0 3 2 2 3 3 1 2 2 0 1 3 2 2 2 0 0 2 1 0 2 0 3 3 1 3 0 0 2 1 3 3 0 0 2 0 1 1 3 1 0 2 1 3 0 0 0 1 0 0 2 0 0 2 0 3 3 0 1 0 1 2 3 2 3 2 0 0 3 3 1 0 0 0 3 3 0 3 2 2 2 3 3 0 1 2 2 0 3 1 0 3 0 2 3 3 0 0 0 0 1 3 2 1 2 0 0 0 3 1 0 2 1 3 3 3 0 0 3 2 3 1 2 2 2 1 0 1 3 1 2 3 0 0 3 2 1 0 2 0 2 0 0 0 2 2 2 2 0 1 2 3 0 3 0 0 3 0 2 0 0 3 3 2 1 1 2 3 0 0 1 1 1 1 3 0 0 1 1 3 0 2 2 3 3 2 0 2 3 1 3
0 2 3 2 2 2 0 1 3 2 1 1 1 0 1 3 3 1 3 3 2 3 0 1 1 1 1 0 3 2 0 1 2 3 2 0 1 3 3 2 3 3 1 0 0 3 0 1 3 0 1 3 2 2 3 2 3 0 0 0 0 2 1 1 2 3 0 0 0 1 3 2 1 0 0 2 1 0 0 0 2 1 2 3 2 1 1 3 1 1 0 1 0 2 1 1 0 2 2 0 2 3 0 1 3 2 1 3 3 1 1 2 0 2 1 2 2 0 2 1 2 3 0 0 3 2 1 3 3 1 2 2 0 2 0 0 2 3 1 0 2 1 0 1 2 2 2 3 0 0 2 3 1 1 2 1 2 2 2 0 1 3 2 3 0 2 0 0 2 1 1 2 2 1 3 2 0 3 1 1 0 1 2 1 2 2 2 2 1 2 1 1 2 0 1 3 3 1 0 1
3 3 0 3 2 1 0 2 1 0 2 0 3 2 0 0 1 3 0 3 3 2 0 3 1 3 2 3 3 2 3 1 1 3 2 0 0 1 3 1 0 2 3 2 2 1 3 1 1 3 2 3 0 1 1 2 0 3 1 1 2 0 3 3 2 0 1 0 0 3 0 3 0 3 0 0 1 0 2 1 1 2 2 3 1 2 2 2 3 1 2 2 1 1 1 3 0 0 1 2 3 3 2 2 0 3 0 3 1 1 0 1 1 3 2 3 2 1 2 3 2 0 0 3 1 3 0 2 3 0 3 0 3 3 0 0 1 2 2 0 2 0 1 2 2 2 0 0 0 2 2 0 0 0 1 2 3 1 3 2 0 2 3 2 3 2 1 0 0 3 2 3 2 0 3 2 0 0 3 0 2 1 2 1 3 3 2 0 1 2 1 1 1 3 3 1 1 2 0 2
1 0 0 0 3 2 2 1 2 2 2 0 0 2 3 3 0 1 1 2 2 2 0 3 0 0 1 1 0 0 3 1 2 2 2 3 3 0 0 0 3 0 1 3 2 1 1 3 3 3 1 2 3 1 1 2 2 1 0 0 0 1 3 3 3 1 1 3 3 3 0 2 2 2 0 0 0 2 2 2 3 1 3 2 1 1 3 0 0 0 0 0 3 0 0 2 1 0 0 1 1 3 3 1 0 1 1 3 3 2 3 1 3 0 2 0 2 3 0 1 0 0 1 0 1 2 3 2 1 3 1 3 1 0 2 3 1 0 0 3 1 1 2 1 0 0 3 2 3 0 1 2 2 3 0 2 1 0 0 3 0 2 0 2 3 1 1 3 3 3 3 1 2 3 2 0 3 2 2 2 3 2 1 2 1 2 1 3 1 2 0 3 1 3 0 0 2 1 1 2
1 3 1 0 0 2 2 0 2 1 1 3 3 0 1 3 2 0 1 1 0 0 3 0 3 2 2 1 0 1 1 2 2 0 2 0 3 0 1 1 1 1 2 0 2 2 3 3 0 1 2 0 2 2 2 0 3 3 1 1 0 3 0 3 2 3 0 2 3 2 1 2 2 1 3 1 1 3 1 3 1 3 0 2 2 0 3 0 2 0 1 3 3 2 2 3 0 1 2 3 2 0 3 3 0 1 1 1 1 1 0 3 0 0 0 1 2 0 1 0 3 2 3 2 3 0 0 3 0 1 3 1 1 2 1 1 1 2 0 2 3 0 1 3 1 3 1 2 2 0 1 1 3 0 2 0 1 3 3 2 2 1 2 2 3 2 3 3 2 2 0 1 0 0 1 0 3 1 1 0 2 3 0 0 0 0 0 2 1 0 1 0 0 0 2 1 1 2 3 1
0 0 1 1 2 1 0 3 3 0 0 2 3 0 3 2 1 2 0 1 1 2 0 1 0 0 1 3 2 2 1 3 3 1 2 0 3 3 2 3 2 0 3 1 2 2 2 1 2 0 2 1 0 1 1 3 1 3 2 1 3 0 1 1 2 0 0 3 0 0 2 2 1 1 2 1 2 1 3 2 3 1 2 3 2 2 0 2 2 2 2 2 0 1 3 1 1 3 1 1 0 0 2 0 1 1 0 3 1 3 2 3 0 2 0 1 0 3 0 1 3 2 3 2 3 3 2 3 3 2 3 1 3 0 2 2 3 0 3 2 3 1 0 3 0 3 1 0 2 0 1 1 2 1 2 0 1 3 0 3 1 2 0 0 2 0 1 0 1 1 0 1 1 0 1 2 2 0 0 3 1 3 3 2 2 1 3 3 1 1 0 1 3 0 1 3 3 2 2 3
3 0 0 2 3 3 2 1 0 0 3 3 0 2 0 1 0 2 3 2 0 0 3 3 1 0 0 2 3 2 1 0 2 3 0 2 2 1 2 2 0 1 2 2 2 0 0 2 2 3 2 3 1 3 0 3 3 3 0 2 0 2 1 0 2 0 2 3 2 3 1 1 2 3 2 1 1 1 2 2 0 1 2 0 3 1 1 2 3 1 1 1 1 0 2 1 0 2 2 3 1 1 2 2 0 3 0 0 0 1 0 3 3 0 3 2 2 3 1 1 2 1 0 1 1 0 3 2 2 0 0 0 0 2 0 3 3 1 2 0 2 0 2 0 1 2 0 1 1 1 1 1 1 3 0 2 1 3 1 3 2 3 3 3 3 1 0 0 0 3 0 2 1 2 2 3 0 2 0 0 0 1 0 2 3 0 1 2 0 3 0 1 2 3 0 1 0 3 1 1
3 1 0 3 2 0 1 0 3 1 1 2 2 1 3 1 3 0 3 1 3 0 2 0 0 0 2 1 1 3 2 2 2 3 0 0 1 1 2 0 0 2 0 2 1 2 1 0 0 1 1 1 2 0 1 3 0 2 0 0 2 0 0 1 2 0 1 2 3 1 0 1 2 3 2 2 3 3 1 0 0 2 2 1 3 2 2 3 1 1 2 2 2 0 3 3 3 2 0 2 3 1 1 2 3 3 0 1 1 2 2 1 3 0 1 1 0 3 1 3 2 0 3 3 2 2 0 0 3 2 0 0 0 2 2 2 2 2 0 3 3 3 0 1 0 2 0 3 1 2 0 3 3 0 1 0 3 3 0 0 1 3 1 0 2 2 3 2 3 0 3 3 0 1 3 0 3 2 2 3 3 0 3 3 0 1 2 1 2 2 3 1 0 2 0 1 2 2 1 3
1 1 0 0 3 2 1 1 0 1 0 3 1 3 2 2 2 1 0 0 0 2 1 2 3 2 2 3 1 0 1 1 1 0 3 3 1 2 1 1 1 2 1 1 1 1 0 3 1 2 1 3 2 1 1 2 3 2 2 3 3 2 2 1 1 2 3 0 1 1 2 2 3 1 3 3 1 2 1 3 0 1 3 3 3 2 1 0 1 1 2 0 0 1 0 3 1 2 1 2 0 1 2 0 1 3 3 1 0 0 1 2 2 1 1 1 3 0 0 1 0 1 1 0 2 0 3 3 3 0 1 3 0 2 3 1 2 3 3 3 1 2 0 3 0 3 1 1 0 2 1 1 3 1 2 2 3 1 3 3 2 0 3 1 0 0 0 1 2 3 1 3 0 2 1 1 1 0 2 2 1 0 2 0 2 2 1 0 3 3 0 3 0 0 2 3 1 1 1 1
3 0 1 1 0 2 1 0 0 2 0 0 0 3 3 3 1 2 1 0 1 1 1 0 2 3 3 2 0 2 0 3 1 3 2 0 3 2 1 0 2 2 3 0 2 3 2 0 2 2 3 2 2 2 2 2 1 1 0 0 0 1 1 2 2 3 2 0 0 3 0 2 1 2 3 3 0 1 1 1 0 1 3 1 1 2 3 2 2 2 1 1 0 2 2 1 3 1 1 3 2 0 0 3 2 3 2 1 3 1 0 2 1 3 0 2 1 1 2 3 3 1 2 1 1 3 2 1 2 1 2 3 1 3 0 3 0 0 3 2 3 0 3 1 1 3 0 3 1 2 0 2 0 1 0 0 3 1 2 1 1 1 0 3 0 2 2 2 0 2 3 1 1 1 0 2 0 1 1 1 2 0 0 2 1 2 3 0 3 0 1 2 1 0 2 2 2 2 3 0
3 2 2 0 3 3 3 1 3 2 0 2 1 2 1 1 3 3 1 1 3 3 3 2 1 3 1 3 3 3 3 0 0 2 3 1 3 3 0 1 2 2 3 0 2 3 1 0 2 3 0 0 2 0 1 0 2 0 0 3 1 1 2 1 2 1 2 1 3 1 1 0 2 2 3 0 2 0 3 3 2 2 2 2 2 0 1 2 1 3 1 3 1 0 1 1 3 2 3 1 0 3 2 2 0 1 1 3 1 1 0 3 3 1 0 2 3 2 1 3 0 0 0 1 1 1 0 3 1 3 3 2 2 3 1 0 3 2 3 0 3 2 0 3 2 1 2 0 0 0 2 2 3 3 1 2 2 2 1 2 2 0 3 1 3 3 2 2 1 2 3 1 3 1 1 0 1 0 3 0 2 3 3 0 3 3 3 1 0 0 0 1 2 1 1 0 3 0 1 3
2 3 1 3 3 1 3 0 1 1 1 1 2 1 2 0 0 1 1 3 2 0 3 3 0 2 3 3 3 3 1 0 3 0 1 0 2 0 3 3 2 2 1 1 3 0 1 2 1 2 3 2 0 1 3 0 1 1 2 2 2 3 3 0 3 2 2 2 1 0 3 2 0 1 1 1 3 1 0 1 2 2 1 1 2 0 3 2 3 0 0 0 0 3 3 0 0 2 3 2 2 0 2 2 2 0 1 0 3 2 2 2 2 3 0 2 3 1 3 3 3 3 0 0 2 0 2 0 1 3 2 0 2 3 1 2 1 3 1 0 3 0 1 1 3 2 0 1 1 2 0 0 0 1 0 0 3 1 3 3 3 0 2 3 2 2 0 2 0 3 2 1 3 0 0 0 2 0 3 0 3 3 0 0 2 3 2 2 2 1 0 0 0 1 1 3 3 0 3 1
1 2 0 1 3 2 0 2 1 1 3 2 2 0 0 1 3 3 2 1 1 3 1 1 3 2 1 1 2 0 2 0 1 0 1 3 3 0 2 2 3 2 3 2 3 2 0 3 3 3 0 2 3 0 1 2 0 3 1 0 1 2 0 3 0 3 2 3 1 3 2 1 0 1 2 3 3 3 0 0 2 2 1 0 0 2 2 3 1 3 3 2 2 3 2 2 0 0 3 2 2 1 0 3 1 1 3 0 3 0 3 1 3 1 0 1 3 3 3 0 3 3 0 0 0 3 2 1 0 1 1 3 1 2 2 3 0 0 0 2 2 3 0 2 0 3 3 2 1 2 0 1 2 1 1 3 0 3 2 3 0 0 1 3 3 0 0 0 1 0 2 0 0 0 1 2 3 2 3 3 3 2 1 2 3 3 1 0 0 0 0 3 2 0 0 0 2 3 2 2
3 3 0 1 1 3 2 1 2 3 0 0 3 3 1 3 0 0 3 2 0 0 3 3 0 3 0 2 2 3 0 1 3 0 2 1 3 3 2 2 3 3 1 2 0 0 1 0 1 0 2 1 0 0 1 3 2 1 3 3 3 3 2 2 0 0 0 2 1 0 2 2 1 2 3 2 1 3 2 1 0 2 0 2 2 1 0 0 0 0 2 1 3 3 3 2 0 1 3 0 3 1 0 1 2 3 2 2 0 0 1 2 1 3 1 3 1 2 0 0 1 2 3 1 2 0 3 1 2 0 1 2 0 1 2 1 1 2 2 3 1 0 1 1 3 3 2 0 1 2 3 3 1 1 2 1 1 1 2 3 0 3 0 0 0 1 2 2 1 2 3 2 2 1 1 0 2 0 0 0 3 2 0 2 0 1 3 0 2 3 3 3 1 1 3 0 3 0 2 0
3 2 1 3 1 3 2 0 1 1 2 1 0 2 0 1 0 2 3 2 0 3 3 0 2 2 3 1 3 3 1 2 1 3 2 2 2 0 0 3 3 0 0 0 3 0 3 2 0 1 1 2 3 0 0 3 1 3 0 0 1 3 2 2 0 3 2 1 1 0 3 0 1 3 0 3 1 3 1 3 2 0 2 0 2 2 1 1 3 3 1 1 1 3 3 1 1 2 0 0 0 1 1 0 3 0 0 2 2 0 1 2 0 3 0 3 1 2 1 2 3 0 2 0 1 2 3 2 2 2 3 1 2 3 3 3 2 3 1 0 2 3 1 2 2 0 2 0 1 2 3 0 0 1 0 1 2 3 1 3 1 0 2 0 3 3 0 3 0 2 2 1 3 0 2 2 1 1 1 2 3 1 3 2 0 3 0 1 3 2 1 1 2 3 1 0 1 0 3 0
2 2 3 0 1 1 2 2 2 2 1 3 1 1 3 3 2 1 3 2 3 2 3 3 2 3 1 0 1 0 2 0 3 2 2 0 0 2 1 3 1 1 1 3 2 2 3 2 1 2 1 2 2 3 2 0 0 2 3 1 1 3 1 1 1 2 3 0 3 3 2 3 1 1 3 0 0 2 0 2 3 2 1 3 1 1 2 2 2 1 1 3 0 0 1 3 3 1 1 2 1 3 1 3 3 0 3 2 1 2 3 2 3 0 2 0 3 3 1 1 2 0 1 0 3 2 2 2 2 0 0 3 1 2 0 2 1 2 3 2 1 0 2 2 3 3 0 0 2 2 0 3 3 2 1 3 1 2 3 3 1 1 0 0 0 0 3 2 2 3 0 2 3 1 1 1 3 0 1 2 2 1 1 3 2 3 2 1 2 1 3 2 0 2 1 3 0 3 1 2
3 0 2 0 0 3 2 1 0 1 3 2 1 3 3 2 1 3 3 3 0 0 1 2 3 0 3 3 3 2 0 1 3 1 2 0 2 2 2 0 2 2 0 1 3 0 3 3 1 2 3 0 2 3 1 0 0 2 1 0 2 1 2 3 2 1 3 0 0 2 2 3 2 3 2 0 3 2 2 2 3 0 2 3 1 3 1 2 0 1 3 3 2 2 3 0 3 0 1 0 0 1 1 1 0 3 0 1 2 1 2 0 1 1 0 0 2 0 2 1 3 1 3 1 0 3 2 1 3 2 2 0 2 0 0 0 1 0 0 2 1 2 3 2 2 3 3 0 0 2 1 0 2 0 0 2 3 1 3 2 1 2 2 3 0 3 3 2 1 2 3 3 3 3 0 0 0 3 2 0 3 0 2 2 2 3 0 3 2 1 1 2 3 3 1 3 1 0 0 0
1 3 3 3 3 2 1 3 0 0 3 0 3 0 2 3 1 0 2 3 3 3 1 3 0 2 2 0 2 3 0 2 1 3 2 2 1 0 1 0 1 3 0 1 2 1 0 0 0 2 2 2 3 2 1 3 0 0 2 2 1 0 3 3 0 1 3 0 3 0 2 3 0 0 3 0 2 3 3 2 0 1 0 3 0 2 0 0 2 0 0 1 3 1 3 3 2 1 2 1 2 0 3 0 2 3 1 1 3 2 2 2 1 3 1 1 3 1 1 1 0 2 1 3 2 2 2 1 3 0 3 1 1 2 1 1 0 2 3 1 2 0 1 1 3 1 2 3 0 1 2 2 0 0 0 1 0 2 1 2 0 3 2 3 3 2 1 1 3 3 3 2 0 1 3 3 1 0 1 2 1 3 3 0 3 1 3 2 2 1 1 1 2 0 1 0 3 1 2 2
0 2 2 1 1 3 0 2 3 0 3 2 1 1 1 1 3 1 1 0 2 0 3 2 2 0 0 1 3 2 0 3 1 0 0 1 1 3 3 3 3 1 0 0 3 2 3 0 0 1 0 2 1 1 1 2 0 2 1 0 2 0 2 3 0 0 0 2 2 2 1 3 0 2 3 1 3 2 0 2 2 0 1 0 1 1 3 1 2 3 3 2 2 0 3 1 2 0 2 2 2 0 0 2 3 2 0 1 2 0 3 3 1 1 1 2 1 3 3 2 3 0 3 0 2 3 0 0 1 1 2 3 0 1 2 3 1 0 1 1 2 3 0 3 1 0 0 0 2 1 0 3 1 1 1 3 1 0 1 1 2 2 1 1 2 1 1 1 0 0 0 2 2 0 0 1 3 3 2 3 1 0 2 3 2 1 1 0 0 2 3 3 3 0 1 3 1 0 1 0
1 3 1 2 1 3 3 3 2 2 2 1 0 0 3 3 2 0 3 0 0 1 3 3 2 2 2 3 1 0 0 1 3 3 0 3 0 0 1 1 1 2 2 3 0 1 3 3 0 0 2 2 2 0 0 1 3 1 0 2 3 1 1 2 2 2 1 1 2 0 3 2 2 0 1 1 1 3 0 0 1 3 3 3 1 1 1 2 0 0 3 1 2 2 0 0 0 0 2 2 3 1 1 0 0 2 0 1 2 1 1 3 1 0 0 2 2 2 1 1 2 3 1 2 0 0 1 1 2 3 2 1 3 0 2 2 0 3 2 2 2 2 3 1 1 3 2 1 1 1 0 1 2 2 2 3 3 3 0 0 2 1 0 0 0 0 2 2 0 0 1 0 1 3 0 1 0 3 0 2 0 3 0 3 2 0 0 0 3 3 1 3 2 3 3 0 2 2 3 3
3 0 1 2 1 3 1 1 1 2 0 3 2 1 1 2 3 2 1 3 3 1 3 1 3 2 1 2 1 1 0 3 0 3 1 2 0 3 1 1 0 2 0 2 0 1 0 2 1 1 0 0 2 3 2 0 2 1 0 1 0 0 3 0 3 0 1 1 2 0 1 1 2 2 1 3 2 0 0 1 2 0 1 0 2 0 0 2 2 1 2 2 1 1 2 3 1 1 0 2 0 1 3 0 0 0 2 3 3 1 2 1 2 1 1 1 0 1 1 2 1 2 3 1 1 3 3 1 2 2 3 1 0 3 0 3 0 3 0 3 0 3 3 1 2 3 2 1 0 2 3 0 0 0 1 2 1 0 3 1 3 3 0 3 3 2 1 3 0 1 0 2 1 2 0 2 3 1 3 2 0 3 1 0 2 3 0 2 1 3 0 3 3 3 0 1 0 3 2 2
2 0 0 2 1 3 2 1 3 3 0 2 1 1 3 2 3 0 1 2 3 0 3 2 1 0 0 2 1 2 1 1 1 1 1 3 3 0 2 0 0 0 1 0 3 3 0 0 3 0 1 1 3 2 0 2 2 2 1 1 2 3 2 1 0 1 0 2 3 3 3 0 0 0 0 0 0 1 0 0 3 3 0 2 0 0 0 2 0 2 3 0 0 2 0 2 3 0 3 0 2 2 0 0 2 2 2 0 1 2 0 1 1 2 2 1 3 2 1 2 2 2 3 2 0 3 3 0 0 0 3 0 2 0 3 3 3 0 1 3 0 3 2 0 3 0 3 0 1 2 3 1 1 3 1 3 0 1 2 2 0 0 3 3 1 1 1 2 1 0 2 2 1 2 1 2 0 2 0 2 3 2 1 3 2 0 3 2 2 0 2 2 3 0 3 3 0 1 0 3
1 0 3 2 0 2 1 3 0 1 3 3 1 2 2 0 2 0 3 3 3 0 1 3 0 3 3 3 2 2 2 0 0 1 1 2 1 2 0 1 3 3 0 2 3 1 1 3 3 3 1 0 3 0 3 3 0 3 3 2 0 1 1 3 0 2 1 0 3 2 0 3 2 3 1 3 0 3 0 3 2 0 2 1 2 3 1 0 2 0 2 1 1 3 2 3 2 0 2 0 1 1 0 1 2 2 0 3 0 1 1 1 0 3 0 1 2 3 3 0 2 0 2 2 0 3 2 3 2 1 1 0 3 2 1 0 0 2 3 1 1 3 0 2 0 1 3 1 1 0 0 1 1 0 3 1 2 2 0 1 1 0 0 2 0 3 0 2 3 0 0 2 3 0 3 2 2 1 0 1 1 2 3 2 2 0 0 3 3 0 2 2 1 2 0 0 3 0 3 0
2 2 0 2 1 0 0 0 1 2 0 2 3 2 2 1 1 2 1 1 1 0 0 1 0 0 0 1 0 2 0 0 0 0 1 2 1 2 0 3 3 2 0 2 2 3 3 1 1 0 1 3 2 3 3 0 2 0 0 3 0 3 1 0 2 2 2 3 1 1 3 2 3 2 2 1 3 2 1 0 3 0 3 0 0 2 1 3 3 2 3 3 2 0 0 2 2 0 1 0 2 2 2 1 1 1 2 3 1 3 0 3 1 2 2 2 2 3 1 3 3 0 2 2 1 1 2 2 0 3 1 2 1 2 2 3 0 3 0 2 3 2 2 1 2 3 2 3 0 1 1 2 3 2 2 3 3 2 2 0 1 0 3 0 1 0 2 1 2 0 1 0 2 2 2 3 2 3 2 1 3 1 1 0 1 1 2 2 2 3 0 0 3 3 0 3 0 1 3 1
1 3 2 0 0 0 3 1 2 2 2 1 2 2 3 2 1 2 0 2 2 0 1 0 2 2 3 2 0 3 1 2 2 1 0 0 1 3 0 3 3 0 1 0 3 2 1 1 3 1 2 3 2 1 3 0 0 0 2 2 3 0 3 2 1 2 1 1 1 3 2 1 0 3 3 1 0 1 0 3 0 0 0 1 3 2 1 0 2 1 3 2 2 0 3 0 0 2 1 1 1 2 1 3 1 2 0 2 2 0 3 0 3 1 2 3 3 2 2 3 0 3 1 0 0 3 0 2 2 0 0 0 0 2 2 3 0 3 3 0 3 3 1 2 3 3 2 3 2 3 2 3 1 2 0 0 1 3 0 1 1 1 3 2 0 2 0 1 3 2 0 3 2 3 0 0 1 1 1 1 0 0 2 1 2 2 0 0 1 3 3 1 1 3 3 3 3 2 1 0
3 3 1 2 1 0 0 3 3 0 1 0 0 0 3 0 0 2 1 2 3 1 0 0 0 0 1 2 1 2 2 1 0 0 1 2 0 2 1 1 1 3 0 1 1 3 1 3 3 2 1 1 0 1 0 1 3 0 1 2 2 3 1 0 3 3 3 1 0 3 1 1 2 1 1 1 3 3 0 2 2 2 0 0 3 3 3 1 1 3 1 1 3 3 2 0 0 0 3 0 2 1 1 2 2 0 0 1 0 2 1 0 0 1 3 1 1 3 0 3 3 1 3 2 0 1 2 2 2 3 2 3 1 2 3 2 1 1 0 3 0 2 3 0 1 1 1 1 3 3 2 2 3 0 2 3 1 2 3 1 0 3 1 2 3 2 1 1 2 1 0 0 3 2 2 2 1 2 0 3 2 2 1 1 1 2 2 3 0 2 3 2 0 1 1 3 3 3 2 2
0 2 3 3 0 3 3 1 3 1 0 1 2 0 2 2 3 1 2 1 3 1 3 0 1 3 2 3 1 0 1 0 3 1 2 2 1 2 3 2 3 2 0 0 2 2 1 3 2 1 3 3 2 3 3 2 2 3 2 1 3 1 3 0 0 0 0 3 2 2 2 2 0 3 0 1 1 2 0 1 3 0 3 3 0 0 0 1 2 3 1 1 3 0 3 1 3 3 1 0 0 0 1 2 0 1 1 2 2 0 1 1 1 3 2 3 1 1 3 2 1 0 2 2 1 3 2 2 1 0 1 3 2 2 0 0 1 0 2 1 3 2 2 3 3 3 1 3 1 3 3 3 0 0 2 2 3 2 1 0 2 0 0 2 0 0 0 3 2 2 1 1 1 2 0 0 2 0 0 3 0 3 2 3 1 0 2 2 0 1 2 0 0 1 0 1 1 3 3 3
1 3 3 2 1 3 1 1 0 2 3 1 3 2 0 2 1 2 3 2 0 3 2 0 3 1 3 1 0 3 0 0 1 0 1 3 2 0 0 0 3 2 2 2 2 1 1 0 0 2 0 2 2 3 3 1 2 1 2 0 3 1 3 0 1 2 1 3 3 3 3 0 3 0 3 3 0 2 1 3 0 1 3 3 2 1 2 3 3 0 3 0 2 0 0 1 0 2 0 3 1 0 1 1 1 3 2 2 0 2 3 2 0 3 0 0 0 3 0 0 0 2 0 2 0 2 3 1 2 3 1 2 1 0 0 2 2 3 2 2 2 2 1 3 1 1 3 2 3 2 3 1 0 3 0 2 0 2 2 2 2 3 1 2 2 0 3 1 2 1 0 0 0 0 1 1 2 0 0 2 3 0 0 1 1 3 2 2 0 0 1 3 1 1 3 2 0 0 3 2
2 1 3 2 2 2 1 1 0 0 2 0 1 0 3 2 1 0 0 1 3 3 2 0 3 3 1 1 2 3 2 2 2 0 2 0 3 0 2 1 1 2 1 3 2 0 1 3 3 3 2 2 0 2 0 1 1 2 2 1 0 1 2 3 2 1 0 1 0 3 2 3 2 3 2 1 1 1 0 1 0 0 0 3 1 1 1 1 0 1 2 0 1 1 1 1 0 3 0 2 1 1 1 2 3 2 2 2 1 1 2 3 3 2 2 1 1 0 2 1 1 1 2 2 2 0 2 1 0 0 3 1 0 3 1 3 2 0 1 0 2 0 0 0 0 2 3 3 2 0 3 3 0 2 2 2 1 3 2 1 2 1 3 1 2 0 3 1 1 1 1 0 3 0 0 1 1 0 2 0 2 0 1 2 3 1 2 2 0 2 3 0 1 2 1 3 1 3 2 2
1 3 2 3 1 3 2 2 0 0 1 0 3 0 0 2 0 3 3 2 0 1 2 1 3 2 3 2 3 0 1 0 2 1 2 2 2 2 2 3 3 3 3 1 1 1 1 0 3 1 2 3 2 1 2 3 0 2 2 3 0 3 0 1 2 1 1 0 2 3 1 2 1 2 3 0 3 1 1 0 0 2 3 1 3 1 3 2 1 1 2 2 3 2 3 0 0 1 2 3 2 1 1 0 3 3 2 3 2 3 1 3 1 3 2 3 1 1 2 3 1 3 1 1 1 1 3 1 0 1 1 2 3 3 0 3 0 3 3 1 2 1 3 3 1 1 2 1 2 1 2 2 1 3 1 3 3 1 0 3 0 3 3 2 0 2 1 3 3 0 2 0 1 1 0 2 1 1 1 2 2 0 2 3 0 2 0 1 1 0 2 3 0 3 0 3 2 3 1 0
0 1 3 2 2 2 2 2 1 2 1 0 2 0 0 0 0 0 0 3 0 2 1 1 1 1 2 2 3 3 2 1 2 2 1 1 2 2 1 2 0 2 2 3 0 2 2 1 0 1 2 1 1 1 2 0 3 1 1 1 2 0 1 2 0 0 0 2 0 2 1 3 1 3 0 1 3 1 0 1 2 2 2 1 0 3 2 1 2 2 0 1 1 0 2 3 1 2 1 2 3 0 1 2 2 0 3 1 3 2 3 2 3 3 0 1 1 1 1 2 1 0 1 3 2 3 3 2 2 0 1 3 1 0 0 1 2 2 3 1 1 1 3 2 1 0 0 2 3 2 3 2 2 1 3 3 1 0 3 1 0 3 3 2 2 3 2 1 2 2 1 1 2 0 2 2 3 0 1 2 3 0 0 3 1 1 2 2 3 1 3 3 0 2 1 2 3 1 2 1
2 3 3 1 1 0 0 3 3 0 3 1 3 3 0 0 1 1 1 1 2 0 3 3 3 1 3 3 2 3 1 2 1 0 0 2 0 0 2 3 2 3 1 3 1 3 3 3 2 3 3 3 0 3 2 1 0 0 2 0 0 0 1 1 1 1 1 1 0 0 0 0 3 1 0 1 2 3 1 1 3 2 2 1 3 3 0 0 1 1 3 1 0 1 0 3 0 2 3 3 3 3 3 3 1 2 0 2 1 3 2 3 2 0 2 2 2 3 1 3 0 2 3 2 2 1 3 2 1 2 2 1 1 1 0 2 0 0 3 1 3 0 0 0 3 1 0 0 0 3 2 1 3 2 0 3 1 1 0 3 1 2 1 2 3 1 0 3 1 1 1 3 3 1 0 3 3 0 3 0 1 2 2 3 0 2 2 2 2 2 3 2 0 1 3 3 0 2 3 2
0 0 3 2 1 1 2 3 1 3 2 1 2 3 2 0 3 0 1 0 1 2 1 3 3 0 2 1 2 0 0 0 0 0 3 1 3 2 1 3 1 2 2 1 2 0 1 0 1 1 1 1 3 0 1 0 1 2 0 0 2 3 1 1 1 1 0 3 3 3 2 3 2 0 2 1 0 0 1 1 2 3 3 0 0 0 0 3 3 3 3 0 2 1 2 2 2 1 1 3 1 1 3 3 1 3 3 0 0 1 0 3 3 0 2 1 0 0 1 0 3 3 3 2 2 3 2 1 2 0 3 0 0 0 0 1 2 0 0 0 0 2 1 2 1 0 3 2 1 1 2 1 3 1 2 3 3 2 1 0 1 0 0 2 1 3 1 0 3 2 2 1 3 1 0 2 1 0 2 0 2 3 0 0 3 2 2 2 3 2 0 3 3 0 2 0 2 0 1 1
1 2 1 2 2 2 2 3 0 2 2 2 1 1 3 0 3 3 3 2 3 3 1 0 1 3 1 0 2 2 2 0 1 0 2 1 1 2 0 3 1 2 3 3 0 0 2 2 1 1 0 0 0 2 0 0 2 1 1 1 3 1 1 2 3 1 0 1 0 0 1 1 2 1 2 3 1 2 1 3 2 0 2 1 0 3 3 0 3 2 2 3 0 3 2 1 1 3 3 3 1 1 0 1 0 2 1 1 1 3 1 2 1 0 1 0 1 0 0 1 3 1 2 1 3 3 2 2 3 0 3 2 0 2 1 2 0 0 1 1 0 2 3 2 0 2 1 3 2 0 3 1 3 1 1 1 2 2 1 2 3 1 1 0 3 3 3 3 0 3 2 0 2 1 0 0 3 3 2 2 1 1 0 0 3 1 3 2 2 1 3 1 1 1 1 3 2 3 0 1
1 0 1 0 3 3 0 0 2 2 2 1 1 3 3 2 0 0 1 3 2 2 3 2 2 0 2 1 3 3 2 0 3 3 0 3 2 2 2 1 0 0 3 0 0 1 2 2 1 0 1 2 2 2 1 0 1 1 0 2 1 1 3 2 0 0 0 3 2 3 0 0 3 1 0 1 3 3 1 3 3 1 3 1 3 1 1 3 3 0 2 3 0 1 2 3 2 2 3 3 0 3 0 2 1 1 2 2 3 3 1 2 3 0 3 0 3 0 3 2 3 2 2 0 2 0 0 2 0 2 3 0 0 3 3 1 0 2 3 2 2 2 1 1 0 1 0 0 0 3 2 0 1 3 3 1 3 2 1 0 3 3 1 3 3 2 3 0 1 3 3 1 2 2 3 2 2 3 0 1 1 1 2 3 3 1 1 1 0 1 3 2 3 0 0 3 0 0 2 0
2 3 3 0 2 1 2 3 3 1 2 1 3 1 2 0 1 2 0 3 0 3 0 1 3 3 0 3 3 3 1 1 0 3 3 1 0 3 2 0 2 3 2 1 3 0 2 1 3 1 0 0 0 3 3 1 2 0 1 3 0 3 3 0 1 0 3 0 3 1 3 0 1 1 3 2 1 2 3 3 3 2 0 2 1 0 1 3 0 3 3 2 2 2 1 3 0 1 0 0 2 3 0 0 2 3 2 2 3 1 1 1 0 2 0 1 2 2 2 1 2 3 1 1 3 3 3 1 1 0 1 1 1 1 2 3 0 3 1 0 0 1 0 0 3 0 0 0 2 1 1 1 2 0 3 1 2 2 0 3 3 3 1 2 2 1 2 3 0 3 1 2 1 3 2 3 2 3 2 1 1 3 3 0 0 3 3 1 1 1 2 3 1 2 0 3 3 0 1 1
2 1 2 3 1 1 2 2 3 3 2 3 0 2 3 0 2 3 1 3 2 2 0 2 0 0 0 0 0 3 3 3 0 2 0 1 3 0 1 3 0 0 0 0 2 3 3 2 1 1 3 3 1 1 2 0 2 1 2 1 2 1 1 3 1 0 3 0 2 0 1 1 1 1 2 1 3 2 1 2 3 2 3 3 0 1 0 0 3 2 0 1 1 2 2 3 2 2 0 3 0 1 3 1 2 2 1 2 1 2 3 3 2 1 1 2 3 0 2 2 3 3 0 0 1 0 0 0 0 3 1 3 3 3 1 1 2 3 2 3 1 0 0 3 3 0 1 3 2 3 3 2 2 2 3 0 1 2 0 0 3 0 3 0 2 2 1 2 0 3 3 2 0 3 2 3 1 1 0 0 0 3 0 1 1 1 1 0 2 1 2 2 2 2 0 1 3 0 2 3
2 2 3 2 2 0 2 2 2 0 3 3 2 0 0 3 1 0 1 1 3 1 3 0 1 2 2 3 3 0 3 0 1 1 0 1 0 0 2 3 1 0 1 0 3 0 2 1 0 0 0 1 1 0 2 2 2 3 2 2 0 0 0 0 2 3 0 3 3 1 3 1 1 0 1 2 0 2 1 0 3 0 2 2 3 1 0 0 1 1 2 0 2 1 2 0 3 1 3 0 2 2 2 1 2 0 0 2 2 0 0 3 1 1 3 3 0 3 0 0 1 1 1 2 2 3 3 2 2 0 0 3 2 1 0 1 3 1 3 3 0 3 2 2 1 0 0 2 2 1 2 3 0 1 2 0 1 0 2 0 0 1 0 2 2 0 2 3 3 1 0 0 0 2 0 2 3 0 0 3 3 3 3 0 0 2 0 1 0 2 1 0 3 0 2 2 0 2 0 3
3 3 2 3 0 1 2 3 0 3 3 3 3 0 1 0 1 0 3 1 0 1 3 0 2 3 0 3 3 1 2 3 3 3 3 1 2 1 3 0 1 3 1 2 1 1 3 3 0 3 3 2 3 3 0 3 3 2 1 1 0 0 1 2 1 2 2 1 0 1 1 2 3 3 1 1 0 0 2 2 3 3 2 0 3 3 1 2 3 3 1 0 1 2 0 0 2 2 3 0 1 0 2 1 1 2 2 3 3 0 1 1 3 2 2 3 3 3 2 2 3 0 2 3 1 1 1 0 1 1 1 1 0 3 2 2 3 0 3 2 2 2 0 1 1 3 0 0 2 0 0 1 1 2 2 1 3 0 3 3 3 2 0 3 1 1 3 2 0 2 3 3 2 2 2 3 0 3 3 3 2 2 0 0 3 2 0 0 2 0 2 0 0 3 2 0 0 0 1 0
1 1 1 0 0 2 1 1 1 3 3 3 3 1 0 3 1 1 1 3 1 2 1 3 3 2 3 0 1 2 0 0 3 1 3 2 2 0 0 3 3 1 1 1 2 0 2 3 1 1 0 2 1 1 1 0 0 2 0 3 3 3 3 2 0 1 3 2 2 3 3 3 0 1 1 2 0 1 3 2 3 2 0 3 3 1 0 3 1 0 1 0 0 0 0 2 3 2 1 2 3 0 0 3 1 2 1 0 1 0 0 1 0 2 3 1 0 3 3 3 1 2 1 3 3 3 2 1 3 1 0 2 0 2 1 1 3 2 2 2 2 1 3 2 0 1 0 1 1 2 2 0 0 2 3 3 1 1 1 3 2 2 0 3 0 3 0 0 1 1 2 1 1 0 1 2 0 3 2 3 0 1 3 3 0 3 2 1 2 0 2 1 1 1 2 0 3 0 0 0
2 0 0 3 1 2 3 0 0 1 0 2 2 2 1 2 1 3 3 0 3 2 1 1 1 2 1 1 0 2 2 1 3 2 0 2 1 0 3 1 2 3 3 3 2 2 0 0 0 2 0 3 3 2 1 1 3 2 1 3 2 0 1 0 1 3 2 0 2 2 1 2 1 2 0 1 3 0 1 2 1 0 3 3 0 2 1 2 2 1 1 0 0 0 3 3 3 3 0 2 0 0 3 0 2 1 1 2 3 2 0 1 0 3 2 2 0 2 0 0 0 3 1 1 1 3 1 0 3 2 0 2 1 0 0 3 2 2 2 2 1 2 1 0 2 0 3 0 0 3 2 2 1 0 3 2 2 2 1 1 1 0 3 1 0 0 2 2 3 3 2 2 0 3 0 3 0 3 1 1 2 2 0 3 2 1 0 1 0 1 0 3 0 2 1 0 2 0 1 3
0 3 0 3 3 2 2 2 3 1 1 0 3 3 0 2 1 3 3 1 1 1 2 1 0 3 2 1 0 3 0 1 2 0 3 2 2 0 3 1 2 0 0 0 1 1 2 2 2 2 1 3 0 3 0 0 1 2 2 3 2 1 0 0 2 0 0 3 3 2 2 0 3 1 1 1 2 0 3 1 2 1 1 2 3 2 3 3 0 3 2 3 2 0 2 3 0 0 0 0 0 3 0 2 3 2 0 0 2 0 0 1 3 1 3 2 3 1 0 3 0 0 1 1 2 1 0 0 2 1 1 2 0 3 0 1 3 1 0 0 1 3 2 0 3 0 2 2 1 1 2 2 0 2 3 3 0 2 2 0 0 1 0 1 1 3 3 1 2 0 3 1 2 1 1 1 2 1 3 2 3 0 3 0 2 1 0 3 3 3 0 2 1 0 2 2 1 1 0 0
2 3 1 2 0 0 1 2 0 0 2 1 0 1 0 3 3 3 0 3 2 3 0 0 0 1 2 1 1 2 3 3 1 3 0 0 2 0 3 2 0 0 2 3 0 0 3 1 0 3 0 0 3 1 3 2 1 1 1 1 0 0 2 2 3 0 0 0 2 3 2 0 3 1 0 0 2 0 3 1 3 2 0 1 3 1 3 2 3 1 1 3 1 1 1 0 0 3 1 1 3 0 2 1 2 1 3 0 1 0 3 2 1 2 3 3 2 2 0 1 3 0 3 0 3 3 3 0 1 1 3 0 0 3 2 3 1 3 0 2 1 0 1 2 3 1 1 1 2 1 3 1 2 2 0 1 1 3 2 3 2 1 3 1 0 3 3 0 1 0 2 0 1 3 2 2 2 0 2 1 1 2 1 2 0 1 3 3 2 1 1 2 2 2 0 1 2 0 1 1
0 2 3 0 3 2 0 2 0 0 2 2 2 0 0 1 0 2 0 2 0 1 2 2 3 1 0 1 2 0 3 1 2 2 1 0 3 2 2 1 1 3 1 1 0 2 3 1 2 1 0 0 2 2 0 1 3 3 1 1 2 1 3 3 2 0 1 2 2 1 3 1 1 1 0 2 3 0 0 0 2 3 1 2 2 2 1 1 3 1 1 1 1 3 2 2 3 2 2 2 0 0 0 1 0 2 3 1 0 3 2 0 3 2 0 0 1 1 3 0 2 3 0 2 3 3 0 0 2 1 0 1 0 1 1 3 2 0 1 1 1 1 2 3 1 1 1 0 1 1 1 2 2 2 1 3 1 0 1 1 1 1 0 2 2 0 3 0 3 2 1 2 1 2 1 2 1 1 0 0 2 1 0 0 2 0 3 0 3 1 2 1 3 2 0 2 3 0 1 0
0 3 0 3 2 3 2 0 3 2 1 1 1 2 0 2 2 1 2 0 2 1 3 2 0 2 0 2 0 0 3 1 0 1 2 1 1 1 3 3 3 2 2 2 0 3 2 3 2 2 2 0 2 2 2 0 3 3 0 1 1 0 1 2 3 1 0 0 0 0 1 3 0 1 2 0 0 3 0 0 3 3 0 1 3 2 2 3 1 0 0 1 3 2 0 0 3 3 2 2 0 1 0 2 0 1 1 1 3 2 3 3 0 1 2 3 2 2 0 1 3 1 1 0 1 1 3 3 2 3 1 1 0 1 3 0 3 3 3 0 2 3 1 1 1 1 2 0 2 3 1 1 3 1 3 2 3 3 1 1 3 0 3 2 2 0 1 3 2 1 0 0 1 0 0 0 0 3 2 3 2 0 1 2 1 0 3 0 0 3 2 0 2 1 0 3 2 1 0 0
2 3 0 1 0 1 0 0 2 2 2 0 1 3 0 1 3 3 0 2 2 1 0 2 0 1 0 1 3 3 0 2 0 3 2 2 0 2 1 0 2 1 2 2 2 1 2 0 2 1 3 2 3 3 1 3 1 1 1 0 0 0 0 1 1 1 0 2 2 2 0 2 0 0 1 2 1 2 1 3 3 3 1 1 2 2 1 3 3 3 1 3 3 1 3 1 3 3 1 0 3 0 0 2 1 2 1 2 2 0 1 0 3 2 3 0 3 3 3 1 3 1 2 1 3 1 3 3 0 1 0 0 2 0 3 0 1 0 3 2 2 1 0 2 0 1 2 0 3 1 0 1 1 0 2 3 1 1 1 2 2 2 3 2 2 1 0 0 0 1 3 2 0 3 3 0 3 2 0 2 1 2 1 2 2 0 2 2 1 2 2 0 3 2 0 2 0 2 1 2
3 0 1 3 1 3 1 2 3 2 0 2 1 0 3 3 1 2 1 1 2 1 2 1 1 2 3 2 1 3 0 1 3 0 1 3 0 1 2 3 3 2 3 0 2 0 1 2 2 0 3 1 0 3 3 1 0 1 3 0 0 0 1 3 1 0 1 3 1 1 3 1 2 2 1 3 1 3 0 1 0 0 0 2 2 1 1 2 0 3 1 3 0 1 1 0 3 2 3 3 0 1 1 1 0 2 1 2 1 1 3 1 1 2 2 1 2 0 2 0 2 1 0 1 2 3 2 3 2 3 2 1 3 3 1 0 3 1 0 3 3 0 1 1 3 2 2 0 2 2 0 1 1 1 2 0 2 1 1 2 2 0 3 0 0 2 3 1 0 1 1 1 2 2 0 3 3 1 0 1 2 1 3 2 2 0 1 3 1 0 0 2 1 3 1 2 1 1 1 1
0 2 0 2 1 0 0 1 2 3 3 3 0 1 0 3 3 3 0 2 3 2 0 0 1 1 3 1 3 2 0 2 3 1 2 1 1 0 2 1 0 1 3 0 2 2 2 1 3 2 2 0 2 2 3 1 3 0 3 0 1 2 3 0 2 1 1 3 1 3 1 2 0 1 0 2 1 1 2 0 2 1 1 0 0 2 3 1 2 0 0 3 3 3 0 3 0 3 1 1 0 3 2 2 2 1 2 2 2 2 2 2 0 2 0 3 1 2 0 0 3 2 2 2 2 2 2 3 3 2 3 1 0 2 3 1 3 1 0 3 0 3 0 2 1 2 0 2 2 1 2 2 1 3 2 1 1 2 1 1 1 2 0 3 2 2 0 2 0 2 0 0 3 0 1 0 1 3 3 3 0 1 0 1 0 0 0 3 2 0 1 3 3 0 0 2 3 2 3 0
0 3 3 0 0 2 1 1 3 1 2 1 3 1 2 2 1 2 0 1 0 0 3 3 3 2 3 3 1 1 1 1 2 3 3 3 1 3 3 3 0 2 3 2 3 0 0 3 0 0 1 3 1 3 1 2 0 1 3 2 3 3 0 0 1 2 2 0 1 0 1 3 1 3 3 3 3 0 0 1 3 0 0 1 3 3 2 3 0 0 0 1 2 0 2 0 2 1 2 1 2 2 1 2 0 2 1 0 2 3 1 0 1 0 0 3 0 0 1 0 1 2 1 3 0 2 0 0 0 0 3 2 1 1 1 0 3 2 3 1 3 1 1 1 3 2 2 1 3 0 1 2 1 1 0 1 0 0 1 3 2 3 3 3 1 2 2 0 0 3 0 1 2 0 2 0 2 2 1 3 3 2 0 2 1 0 2 3 1 3 0 0 1 1 3 1 2 1 2 0
3 2 0 1 0 3 2 0 0 0 0 0 2 1 2 1 3 0 1 0 3 2 0 2 1 0 3 3 2 2 1 3 2 0 3 1 2 2 2 3 0 3 0 2 0 3 1 1 2 0 2 2 3 3 0 0 3 1 2 3 0 2 3 3 3 2 1 3 0 0 1 3 3 3 2 3 2 3 2 2 0 1 3 3 0 1 2 2 2 3 3 3 3 0 0 1 1 3 1 1 3 3 2 2 1 2 2 2 2 2 0 3 3 0 1 2 3 0 1 1 2 1 2 3 2 1 1 1 0 0 1 1 3 2 1 0 0 1 1 2 1 2 0 1 1 0 0 3 3 2 1 2 2 2 2 2 0 1 3 0 0 3 0 0 2 1 3 1 3 3 2 1 2 2 0 3 3 0 2 1 0 1 0 1 3 2 0 2 1 2 0 2 3 1 3 2 0 2 0 1
1 0 3 2 1 1 2 3 2 2 3 1 1 1 1 1 0 1 2 2 0 2 0 3 2 1 1 1 2 2 1 3 2 0 2 3 3 0 0 3 3 0 1 0 2 0 1 0 2 3 3 1 3 1 3 0 3 2 1 2 2 1 2 2 1 2 2 0 1 2 2 3 1 1 1 3 0 2 2 1 0 2 3 0 3 1 0 2 2 2 3 2 0 2 0 0 0 3 0 0 0 1 1 3 1 0 0 2 2 1 0 2 3 1 2 3 2 1 0 2 3 3 1 1 3 2 2 1 2 0 3 2 1 0 3 3 1 0 3 3 2 0 2 1 0 0 2 2 1 3 0 0 3 2 0 2 0 3 1 3 0 3 3 2 2 3 3 0 2 0 3 2 3 2 3 2 0 0 1 0 1 3 2 1 2 1 3 0 2 1 0 0 0 2 1 1 2 0 1 3
3 3 1 1 2 2 0 1 2 3 2 2 3 0 1 3 3 1 1 0 1 1 2 3 0 1 1 2 0 2 2 3 1 1 1 0 2 3 2 2 1 0 2 1 2 1 2 3 3 1 3 3 2 1 1 3 2 2 1 3 0 0 1 2 0 0 3 0 2 3 0 0 3 0 1 3 0 1 2 1 3 1 2 0 0 0 3 2 2 3 0 1 1 0 2 2 2 2 1 1 3 0 3 0 3 1 2 3 0 0 1 3 3 3 0 1 3 3 2 1 3 3 2 3 3 0 2 1 0 2 1 2 1 1 0 1 3 0 2 2 3 1 0 3 3 3 3 3 1 2 3 1 0 2 1 1 1 0 1 2 1 1 0 3 1 0 3 0 3 1 0 1 1 0 2 3 0 0 0 3 3 2 2 3 0 1 3 1 3 2 2 2 3 1 1 1 0 0 2 0
3 3 3 1 2 3 0 0 0 2 1 3 1 0 2 1 2 2 2 1 0 1 3 3 0 2 1 3 2 1 1 0 2 2 1 3 0 1 2 3 2 2 1 3 1 3 3 1 2 1 0 1 1 2 3 2 0 1 3 1 1 2 1 1 0 1 3 1 0 0 0 3 2 1 0 3 0 3 1 3 2 3 2 2 3 1 0 3 2 0 3 2 1 2 0 0 2 2 3 3 1 2 0 1 0 3 2 2 3 2 1 2 2 3 0 3 0 2 0 3 0 1 2 3 0 2 3 2 1 1 3 2 0 3 3 3 2 3 1 3 2 0 1 0 2 3 3 3 3 2 3 2 2 0 1 3 2 3 3 2 0 3 2 1 1 1 0 0 1 1 2 1 0 2 2 2 3 1 1 3 3 3 1 3 0 3 3 2 3 3 2 1 3 1 2 3 0 0 2 0
0 2 2 3 0 3 1 1 1 0 3 3 0 2 3 0 3 1 3 1 2 3 0 1 2 0 0 0 3 2 0 0 3 0 1 1 2 0 2 3 1 3 0 2 3 0 0 1 1 0 3 0 1 3 2 3 1 2 2 0 3 2 0 2 2 1 2 0 1 1 0 0 1 0 3 1 3 1 1 2 2 2 3 0 2 0 0 2 2 3 2 3 0 3 0 3 3 1 0 0 2 3 3 2 1 0 0 0 3 1 1 3 2 0 1 2 1 0 3 0 1 2 0 3 1 3 0 2 1 3 1 2 2 0 0 3 0 1 2 3 3 3 0 3 1 3 3 2 3 1 0 3 1 3 0 0 3 0 0 3 2 1 3 2 0 1 3 2 0 1 3 3 0 0 2 3 0 1 3 2 1 3 3 1 3 3 2 0 1 3 0 3 1 3 2 0 3 2 2 3
2 0 0 1 0 0 2 2 0 3 3 2 0 0 0 3 0 0 3 1 2 2 2 1 0 3 2 2 1 1 3 0 3 1 1 2 3 2 3 1 2 0 1 2 3 1 2 3 1 2 1 3 2 2 3 0 2 3 0 0 3 0 3 2 3 3 1 3 3 3 0 0 1 1 3 1 1 3 0 1 3 3 0 0 0 2 3 0 3 0 3 1 0 3 1 1 3 0 3 2 2 1 3 0 1 0 3 3 1 2 2 2 3 3 2 0 1 2 3 2 3 2 3 2 1 0 2 1 3 3 1 0 3 0 3 1 0 2 2 0 3 3 3 1 3 2 0 3 1 1 1 3 3 1 0 2 0 0 1 0 3 2 2 2 2 3 0 2 2 2 0 1 3 2 2 1 3 0 1 3 3 3 0 0 0 0 2 0 0 3 1 2 2 0 2 3 3 1 1 0
2 2 2 3 0 3 3 3 3 3 0 3 0 1 3 2 1 3 1 0 3 1 1 0 2 0 2 0 3 3 1 3 1 2 2 1 0 3 1 3 2 0 1 3 0 0 2 0 2 0 3 0 2 3 2 2 3 1 1 2 1 0 1 0 2 1 0 2 1 3 1 1 3 1 0 2 2 2 1 0 0 1 0 0 0 1 2 1 2 3 0 3 0 3 2 3 0 1 1 0 2 2 0 1 1 1 2 1 3 2 0 2 0 2 1 3 2 1 3 1 3 2 0 3 1 3 3 1 2 1 1 2 3 1 1 3 2 2 3 1 3 0 2 2 0 3 0 3 3 3 0 0 1 1 1 0 2 1 0 3 0 3 0 0 2 3 2 3 3 3 0 0 1 2 1 0 3 2 0 3 1 1 1 1 3 2 2 0 3 1 0 3 0 3 1 0 1 2 2 0
1 3 1 0 3 2 2 1 1 3 0 1 0 1 3 2 0 0 0 0 0 2 1 2 1 1 0 3 1 2 2 2 2 0 2 2 1 2 1 3 1 1 2 0 0 2 0 3 0 1 3 0 2 3 1 0 1 3 3 3 1 2 1 1 0 3 0 0 1 3 3 1 3 0 1 1 0 0 2 3 3 0 1 0 2 3 2 1 0 2 3 0 0 0 1 0 0 0 2 3 2 2 1 2 0 3 0 1 1 3 0 0 2 0 3 0 0 0 3 2 0 2 2 1 0 2 2 3 2 3 3 0 0 3 1 0 3 0 2 0 1 0 0 2 0 0 2 0 2 1 2 2 1 3 2 1 3 3 2 0 1 3 0 2 1 0 1 1 3 2 1 2 0 3 2 3 0 3 0 1 2 3 2 2 0 3 2 0 0 0 3 1 2 0 3 1 2 0 1 1
1 2 0 1 2 0 0 0 3 1 1 3 0 3 1 0 0 0 1 3 3 0 1 2 2 0 3 1 1 3 3 0 2 3 3 3 1 1 2 0 1 2 3 1 1 0 1 0 2 3 1 0 3 1 1 2 1 2 2 0 2 0 1 1 0 0 3 3 1 1 1 0 1 2 3 1 3 2 3 2 3 3 3 3 0 1 2 3 2 2 0 3 3 3 2 3 1 2 0 2 3 1 0 2 2 0 2 0 2 3 0 0 1 0 0 3 3 2 1 0 3 2 2 0 2 1 0 2 3 1 3 3 1 3 0 0 3 2 2 0 1 0 2 1 2 3 2 1 0 0 2 1 1 2 1 2 3 2 3 1 3 2 1 1 1 2 1 2 3 0 3 1 2 0 2 2 3 3 3 0 0 3 3 0 3 0 3 0 2 2 0 2 0 3 3 3 3 0 3 1
0 0 0 0 3 1 3 2 2 3 1 0 3 3 1 1 2 0 0 0 2 2 1 3 3 2 3 2 0 2 1 1 2 2 2 0 3 3 0 2 1 2 2 1 1 1 0 1 1 2 1 3 2 0 2 1 3 2 3 3 0 3 1 2 2 2 0 1 2 3 1 2 3 1 2 2 3 2 0 0 0 3 1 2 0 0 1 2 3 3 0 0 1 2 1 3 0 3 3 2 0 0 0 2 2 2 0 0 3 2 0 3 3 0 0 0 3 2 1 3 0 1 0 3 1 1 3 2 1 1 2 1 1 3 1 2 1 1 2 1 1 2 2 1 2 2 0 0 0 3 2 3 1 1 2 0 0 3 3 2 1 1 2 2 0 0 3 3 2 0 2 3 0 0 0 1 2 3 1 1 1 1 2 2 2 3 2 0 0 0 2 3 3 3 1 1 1 0 0 0
3 0 1 0 1 3 0 0 1 0 0 2 0 3 2 0 2 0 3 3 3 2 0 2 1 0 0 1 2 1 3 2 1 2 0 2 3 1 2 0 0 0 2 1 3 2 1 3 2 3 3 0 1 2 2 2 1 0 0 1 1 1 3 2 2 0 3 2 1 2 3 1 1 3 2 2 0 1 0 1 3 3 0 1 3 1 2 3 2 1 3 2 0 0 2 3 3 3 0 0 0 2 2 3 3 1 2 2 3 1 0 3 1 0 3 3 1 0 1 3 2 1 1 2 0 0 3 2 1 0 1 0 0 2 1 3 3 2 2 3 3 2 1 0 1 0 3 2 3 2 2 1 1 1 3 3 3 3 0 2 2 2 2 2 2 0 1 1 0 2 0 3 1 1 1 1 1 1 3 0 0 2 3 2 1 2 1 0 3 3 0 2 3 0 0 2 2 0 1 2
3 3 2 3 3 1 1 1 3 0 0 0 0 3 1 3 0 1 0 0 3 2 3 1 1 3 2 3 0 0 2 3 3 2 0 0 1 1 2 3 3 3 3 3 3 0 1 3 3 1 3 1 0 1 0 2 3 2 1 3 0 3 2 2 1 3 3 1 3 0 3 0 0 3 2 0 3 3 2 0 3 3 0 0 0 2 3 1 1 2 0 3 3 0 3 2 2 3 0 0 0 1 1 3 2 3 0 3 0 1 1 3 0 0 0 2 3 0 1 3 1 0 1 2 2 3 2 1 3 1 0 2 1 3 2 3 0 3 2 1 0 2 0 3 2 1 0 2 3 3 0 0 3 3 1 1 1 0 2 2 1 1 0 2 1 1 0 3 0 0 0 3 3 1 2 0 3 2 1 1 1 3 3 0 2 1 2 1 2 1 1 2 3 0 0 2 3 3 2 1
3 2 0 3 0 3 3 2 2 3 3 1 2 0 3 1 0 3 2 3 0 3 2 3 3 0 2 2 2 3 3 0 2 0 3 3 1 2 0 0 1 0 1 3 1 1 3 2 0 3 1 2 3 3 1 0 0 3 0 2 1 0 2 1 2 2 0 1 1 0 3 3 3 2 1 2 3 3 2 0 1 0 3 3 1 2 1 0 0 2 3 3 3 2 1 0 1 0 0 1 3 3 1 3 3 1 3 2 1 0 2 2 0 2 2 3 1 3 0 2 3 0 1 3 3 2 1 3 2 3 3 3 1 1 1 2 3 3 2 0 3 2 2 3 0 0 1 3 0 1 2 2 2 2 3 3 2 0 0 1 0 0 2 1 0 2 3 0 3 0 0 0 1 2 3 3 0 0 0 2 0 3 1 1 3 0 0 3 1 0 0 1 3 0 1 2 3 2 1 1
1 3 1 1 3 1 2 1 1 2 0 3 3 1 1 3 2 2 0 0 1 2 2 2 2 3 0 0 2 3 0 1 1 2 1 3 1 0 2 2 1 3 0 0 3 2 1 3 3 3 0 2 2 1 3 2 2 0 0 0 1 3 2 0 1 3 2 1 0 0 3 2 0 2 2 1 3 3 1 0 0 0 2 1 0 0 0 0 1 2 1 2 0 3 3 0 2 0 1 2 2 2 3 1 2 1 0 1 1 2 1 0 2 0 1 1 1 1 2 0 1 1 2 2 3 3 1 2 1 0 3 0 1 0 3 2 2 2 0 3 2 2 2 2 1 1 3 0 2 1 3 1 1 3 1 0 3 1 2 1 1 1 1 1 1 2 3 3 1 1 0 2 3 2 0 1 0 1 1 1 0 1 1 3 3 1 0 2 0 0 0 0 2 2 3 3 0 2 0 0
3 1 1 3 3 1 0 3 2 3 2 0 0 0 1 2 1 0 3 1 2 2 0 1 3 3 1 0 2 1 0 1 3 3 2 1 1 1 0 1 2 1 1 1 0 0 3 3 1 3 0 1 1 1 3 3 1 3 1 2 2 3 2 3 0 1 1 2 3 3 0 1 2 0 3 3 3 3 2 2 1 0 2 2 3 2 2 2 0 1 2 3 3 1 2 1 2 0 2 3 2 2 2 0 1 1 2 2 2 3 0 0 0 0 1 0 1 3 2 0 2 2 1 1 2 0 2 2 3 0 2 2 2 0 1 3 2 3 3 1 1 1 1 2 0 2 1 1 0 0 0 2 1 2 0 2 3 2 3 2 0 2 0 1 2 2 3 3 0 2 2 0 1 0 3 1 0 1 1 2 3 0 3 0 0 3 0 1 3 2 2 0 1 3 0 0 2 1 0 1
2 1 3 2 2 1 2 3 2 2 0 2 2 1 2 0 2 0 3 1 1 0 1 3 1 1 1 1 1 3 1 2 2 2 2 3 3 3 1 2 1 1 0 2 0 1 1 1 3 3 1 3 2 2 1 3 3 3 0 0 1 0 3 0 3 3 1 2 2 3 2 3 2 0 3 1 1 1 2 1 2 1 2 0 2 3 2 1 0 3 2 3 3 1 0 3 3 3 2 3 3 3 2 1 0 3 3 2 2 3 3 2 2 2 1 2 2 0 0 3 0 1 2 0 2 2 3 2 2 0 2 2 1 1 2 3 0 3 1 2 2 2 0 2 1 1 1 3 0 3 0 2 0 1 1 3 0 3 2 0 3 3 2 3 2 0 1 3 3 0 2 1 2 1 1 0 0 3 3 3 3 3 2 0 0 0 0 3 0 2 3 0 3 2 3 3 1 0 3 0
2 3 0 1 2 1 3 2 1 2 2 3 3 2 1 0 2 2 0 2 1 2 2 0 0 3 2 0 0 0 0 0 3 2 3 3 1 0 0 2 0 2 2 0 2 2 2 2 3 1 0 2 3 3 1 3 2 1 2 1 0 0 0 1 1 0 2 1 1 3 1 3 0 3 1 0 0 3 0 2 0 2 1 1 1 0 1 2 3 3 3 1 1 3 3 1 2 1 0 3 0 3 1 1 3 3 1 3 3 1 1 1 0 0 3 3 3 0 3 2 1 2 0 1 1 0 2 2 2 3 3 2 3 0 1 3 1 3 0 3 2 0 0 3 2 0 1 0 3 0 1 2 2 3 1 2 2 0 3 2 2 0 1 0 3 3 1 1 0 2 3 0 1 1 3 2 1 2 1 3 0 1 3 2 1 0 3 3 0 1 1 1 1 3 0 1 2 0 1 2
3 3 0 1 1 0 2 3 2 3 3 0 2 2 0 3 0 2 0 3 1 0 3 2 1 2 2 1 1 3 2 2 1 0 2 0 3 3 1 1 0 1 0 1 3 0 2 1 1 2 0 0 3 1 2 0 0 2 3 3 1 1 1 3 3 0 3 1 2 3 2 0 3 1 1 1 1 0 1 3 3 2 2 2 1 3 2 0 3 3 0 2 3 3 3 1 3 2 3 3 3 2 3 3 1 0 3 3 3 1 1 3 3 0 1 1 3 0 2 3 0 3 3 0 3 2 3 1 1 3 2 3 2 1 0 2 1 3 2 3 3 0 2 2 0 0 3 1 0 0 0 3 1 1 2 1 1 1 1 0 0 0 2 2 0 0 3 3 1 2 3 2 3 1 1 1 1 3 0 1 0 2 2 1 1 3 1 3 0 2 2 2 0 2 3 1 3 0 1 1
1 3 0 1 2 2 3 3 0 0 1 3 1 1 1 0 1 2 3 0 3 1 3 3 3 0 1 2 0 2 0 0 0 1 3 0 2 2 1 3 2 0 3 2 2 3 3 2 1 2 3 3 1 2 2 0 1 3 0 3 1 3 3 0 2 1 0 2 0 2 0 0 1 3 2 2 0 1 1 1 2 3 3 2 0 3 3 1 0 1 3 3 1 1 1 2 2 1 3 2 2 1 3 2 0 2 1 0 2 3 3 0 2 0 3 1 0 2 3 0 0 2 3 1 1 3 0 2 0 2 0 0 2 2 2 2 3 1 1 3 0 0 2 1 3 2 0 1 0 1 0 1 0 3 1 3 0 1 1 3 1 3 0 1 1 1 2 2 2 3 1 3 2 2 2 2 2 3 1 3 0 2 0 0 1 2 3 1 1 3 1 1 2 2 3 1 0 1 1 0
3 2 1 3 1 1 2 1 3 2 3 3 3 3 3 2 1 1 3 1 2 3 1 0 2 1 3 2 1 3 2 1 0 2 2 2 2 0 2 0 0 1 2 2 2 2 2 1 0 3 1 1 1 1 3 1 2 3 3 2 1 3 3 2 1 3 0 2 0 3 2 1 3 3 2 2 2 2 0 2 2 0 2 2 2 0 1 3 1 2 1 2 2 0 2 2 1 1 0 0 1 1 1 3 3 2 0 0 0 2 2 1 0 0 2 3 2 2 2 1 1 1 1 2 1 1 3 1 0 3 1 1 2 0 1 1 3 0 0 1 3 1 2 0 3 3 2 0 2 0 0 3 3 1 1 1 1 2 2 1 1 1 1 1 2 1 0 1 1 3 1 2 0 2 0 0 0 3 0 3 2 2 2 3 1 2 2 0 0 2 3 0 3 1 1 1 1 3 3 1
0 1 2 2 0 1 3 1 3 0 3 0 2 0 0 0 1 3 0 2 0 2 3 0 3 2 3 0 2 3 3 1 3 1 3 0 0 0 2 0 0 2 2 1 0 2 0 0 3 0 1 1 1 0 2 0 1 2 2 0 1 1 0 0 3 0 0 2 2 2 2 2 0 1 2 1 3 3 3 0 1 0 0 0 0 1 3 2 3 2 3 0 3 2 1 3 2 0 1 1 2 1 3 3 1 0 2 1 1 2 0 2 1 3 2 1 3 3 2 1 2 2 0 1 0 3 0 2 2 0 2 1 1 3 2 2 3 2 2 3 1 2 2 3 3 3 3 3 2 1 1 3 2 3 0 1 1 2 2 2 2 2 3 3 3 2 1 3 3 3 3 3 2 2 1 3 1 1 1 2 3 1 3 1 1 1 3 1 0 1 3 0 1 3 3 0 2 1 2 1
3 2 0 2 0 0 3 0 2 2 1 2 0 2 1 3 0 0 1 0 2 3 2 2 0 1 2 3 1 2 3 1 3 2 1 1 1 3 0 2 0 1 2 2 2 0 2 1 3 1 0 1 2 0 0 0 2 0 3 3 3 2 3 1 1 2 2 1 0 3 1 2 0 1 3 1 0 2 2 0 3 2 1 1 2 0 1 2 2 3 0 0 2 3 2 1 1 2 3 0 1 0 1 1 1 2 1 2 1 0 3 1 3 0 1 3 1 0 2 3 3 0 0 1 2 2 1 0 3 1 0 2 2 3 3 1 1 2 2 3 2 0 3 0 1 2 0 1 3 2 3 2 0 2 3 0 1 2 1 0 2 2 2 3 3 1 0 2 0 2 3 1 1 3 0 1 3 1 2 0 0 2 1 2 2 3 1 2 2 3 2 1 1 3 1 0 0 1 0 1
0 1 0 3 3 0 3 2 1 0 1 0 3 0 3 0 0 3 0 3 2 0 3 0 2 2 0 3 2 3 3 3 0 1 0 1 3 2 0 2 0 1 2 2 1 3 0 2 3 0 2 3 1 3 2 1 1 2 2 0 2 3 2 2 0 3 1 1 3 3 0 3 1 1 3 1 2 1 2 3 1 1 3 0 0 1 0 0 0 1 3 1 1 3 0 2 1 2 3 2 3 3 0 1 1 3 3 1 3 2 3 0 0 2 0 1 0 3 2 3 3 3 3 2 0 3 3 3 0 3 3 0 3 2 0 3 0 3 2 0 1 2 3 3 1 2 3 3 3 1 3 3 1 0 1 0 0 1 1 1 3 2 0 2 3 0 0 1 2 3 2 0 0 3 3 3 1 1 3 0 2 0 0 1 1 2 3 0 0 3 3 1 2 3 3 3 0 2 2 3
0 1 1 3 2 2 0 0 0 1 0 3 0 1 3 0 2 3 2 0 1 0 2 1 2 1 0 0 1 0 1 1 3 1 1 1 0 2 0 0 2 2 3 2 3 1 2 2 2 3 3 3 3 3 2 2 2 0 0 0 0 0 2 1 2 0 2 3 1 3 1 2 0 3 1 3 0 3 0 2 2 1 3 0 1 1 1 3 1 0 3 2 3 3 3 3 2 2 2 2 3 1 3 2 3 0 1 3 1 0 3 0 1 3 3 2 2 3 2 2 1 0 3 2 3 0 0 3 3 1 2 2 1 2 0 2 3 1 3 2 1 2 1 0 2 1 1 1 1 2 0 1 0 1 3 1 1 1 0 3 0 2 0 1 3 0 0 2 0 1 3 1 1 1 0 0 0 2 3 1 2 1 3 1 1 3 1 3 1 2 2 3 0 3 3 0 3 0 1 0
0 0 3 2 3 3 0 2 1 1 2 3 2 3 2 0 0 0 1 3 3 3 2 2 1 0 2 2 3 1 3 1 3 0 3 2 1 2 1 1 1 2 2 1 2 0 1 2 0 1 1 1 2 1 0 2 3 0 0 2 1 2 0 1 3 1 0 3 3 3 2 3 3 1 2 1 3 0 0 1 3 3 3 3 3 3 1 3 0 2 3 2 3 1 0 2 0 3 0 1 1 3 1 0 1 2 1 0 1 0 3 1 0 2 0 3 1 3 3 0 2 0 0 3 2 0 1 2 3 2 3 0 0 1 2 0 1 2 3 1 3 3 1 0 1 3 3 1 1 1 2 3 0 0 3 3 0 1 3 2 3 3 1 3 1 0 0 0 0 3 1 1 3 2 3 1 0 1 0 3 1 1 1 2 1 0 0 1 0 2 0 1 2 0 3 3 0 2 2 0
0 2 2 3 2 1 3 0 0 0 1 3 0 0 0 0 0 2 2 3 0 0 1 0 2 3 0 1 3 2 2 2 1 3 0 0 0 3 3 3 3 0 3 3 1 2 3 2 3 0 2 2 2 3 0 3 1 3 3 3 0 2 3 1 2 0 3 1 3 1 3 3 1 0 2 2 0 3 3 2 3 2 2 2 1 3 3 1 1 0 2 1 1 2 3 1 2 2 3 0 3 3 1 3 1 2 3 3 1 2 1 1 2 1 1 3 2 3 3 0 0 1 0 3 0 2 3 2 3 3 2 3 1 2 2 0 1 1 1 0 1 0 0 3 0 0 1 1 0 1 2 3 3 1 2 0 3 2 0 2 1 2 0 0 3 3 1 2 1 0 2 3 2 0 0 2 2 2 1 2 3 3 0 2 1 3 3 1 3 0 2 1 3 3 3 3 0 0 3 3
0 3 3 0 0 2 0 0 3 1 3 2 0 3 3 2 0 2 0 0 1 0 3 1 0 0 3 0 1 0 3 3 2 2 1 3 3 2 0 0 1 0 2 0 3 3 2 3 3 2 0 2 1 3 2 0 0 3 0 3 2 3 1 3 3 0 3 1 0 3 2 3 0 0 3 2 1 0 0 3 3 2 1 2 0 3 3 1 3 1 0 2 1 2 3 2 0 1 0 1 1 0 2 2 3 3 0 3 1 1 0 0 3 3 3 2 0 2 3 1 0 0 2 1 1 0 0 3 1 0 1 3 1 0 2 0 2 1 0 2 0 2 2 1 1 0 3 2 1 2 3 1 1 3 3 3 3 2 3 3 2 0 0 0 0 2 1 1 2 3 2 1 2 2 2 3 3 0 3 3 1 3 0 2 2 2 1 3 2 0 1 3 3 0 1 3 2 1 1 0
1 0 3 0 1 1 2 0 1 1 1 2 2 0 3 3 1 1 1 3 3 3 0 0 2 1 0 0 3 3 2 3 0 2 3 3 2 2 3 2 2 0 1 2 1 0 3 0 3 1 1 1 3 1 3 1 0 2 0 1 2 3 2 1 3 0 2 3 3 3 1 2 1 0 3 2 3 1 2 2 3 2 1 3 2 1 0 3 1 2 3 3 3 3 2 3 3 2 1 3 1 0 1 2 0 2 0 2 3 1 3 2 1 1 3 0 1 1 3 0 1 0 2 3 1 0 3 3 1 1 2 3 0 2 2 3 1 0 3 0 1 3 1 1 1 3 0 0 3 2 1 0 1 1 0 1 2 0 0 3 1 3 1 2 1 1 2 2 3 1 0 0 0 0 3 0 1 0 1 3 2 2 0 3 3 1 1 2 2 1 3 0 0 2 0 0 0 1 3 1
2 1 0 1 1 1 3 1 3 2 1 2 1 1 2 0 2 1 2 3 3 0 2 2 3 2 3 2 3 3 2 3 3 2 0 2 3 1 2 1 0 3 1 0 2 2 0 0 0 1 0 1 1 3 1 3 3 0 1 3 2 2 0 3 0 0 1 2 2 3 3 1 3 0 3 0 2 3 3 2 2 0 2 1 3 1 3 0 1 2 0 2 3 2 1 3 0 2 0 0 2 2 2 1 3 2 2 2 2 1 0 3 1 1 0 0 3 1 0 0 1 1 1 1 1 0 1 3 3 0 1 2 1 0 0 1 2 2 3 2 0 1 1 3 1 1 2 2 3 1 3 3 2 0 3 3 3 1 3 0 2 0 1 3 2 3 3 1 2 0 1 3 3 2 3 0 1 2 2 1 0 1 2 2 0 0 3 1 0 3 0 0 2 1 2 1 3 0 3 3
1 2 1 2 1 0 1 0 0 3 3 2 3 0 2 1 0 3 3 1 2 0 0 2 0 3 0 3 2 2 0 1 0 2 2 1 3 1 3 3 2 0 2 0 3 2 1 2 1 3 3 0 1 1 1 0 3 0 0 2 3 3 1 0 0 3 0 1 1 0 2 2 2 1 2 1 3 3 0 3 1 3 2 3 2 0 3 2 1 3 1 1 3 1 3 2 1 3 1 3 0 0 3 3 1 0 0 1 0 1 3 1 1 1 2 3 2 0 0 1 0 3 0 2 0 0 1 2 3 3 0 3 3 1 2 2 2 2 0 0 0 3 1 2 3 2 3 0 3 1 0 0 3 0 0 1 1 2 3 1 0 3 1 0 0 1 3 0 1 1 2 0 1 1 1 2 1 2 3 2 1 2 3 2 0 2 1 1 2 0 0 2 3 0 3 1 0 1 2 3
2 0 1 1 0 0 2 2 0 0 0 2 3 0 1 3 3 2 3 3 3 3 1 2 0 3 3 0 2 0 0 3 1 3 2 0 0 1 1 0 1 3 1 2 0 1 2 3 2 2 0 3 1 1 0 3 3 0 1 3 2 1 1 0 2 1 0 3 3 3 3 3 1 2 2 0 1 1 2 3 0 1 2 2 1 2 3 2 0 2 3 1 1 1 3 1 1 1 2 2 1 2 2 3 3 2 3 0 3 2 0 3 3 3 2 2 2 0 3 1 1 1 1 0 3 0 0 3 3 3 1 0 0 0 1 0 1 0 0 1 0 0 0 2 2 1 0 1 0 2 0 0 3 3 2 0 1 0 3 3 1 2 0 1 0 0 2 1 2 2 1 2 0 3 1 0 0 1 2 3 0 1 3 1 0 2 0 1 1 0 0 3 1 0 0 1 3 3 1 0
0 3 0 0 0 2 1 1 1 3 1 1 3 0 3 0 2 2 1 3 2 2 0 3 3 0 1 1 1 2 3 3 0 1 2 2 2 3 2 0 1 2 1 3 3 2 3 1 1 3 1 1 3 1 2 2 1 1 1 3 1 1 2 3 1 1 0 0 3 2 0 2 1 0 0 2 0 0 1 2 3 1 0 1 0 0 1 2 1 2 3 1 0 3 3 0 1 0 3 3 2 0 3 2 2 0 3 3 3 0 1 1 1 1 3 1 1 3 3 3 0 0 0 2 2 1 0 1 1 0 2 2 1 1 1 0 2 1 1 3 1 3 3 0 2 1 0 3 3 1 3 3 2 0 1 0 0 1 0 1 3 3 1 2 1 2 3 1 3 3 3 0 0 2 0 3 2 2 0 3 0 1 3 1 1 0 0 1 1 0 2 0 1 1 0 3 2 1 3 0
2 3 0 3 3 2 3 3 1 3 0 2 2 0 3 0 2 3 2 1 3 0 2 1 1 2 1 2 2 0 1 2 1 3 1 0 0 0 1 3 2 1 2 1 1 2 2 0 3 2 1 0 2 1 3 2 3 0 3 2 3 2 0 2 1 3 2 0 3 3 3 1 3 1 0 0 0 3 0 3 0 2 0 0 0 1 1 0 2 3 1 0 3 1 2 3 3 2 2 2 1 2 1 3 3 1 2 1 1 1 0 2 0 3 0 1 2 1 1 2 2 0 0 1 2 0 1 3 1 2 1 2 1 1 0 0 2 0 3 3 1 1 1 3 1 0 0 0 3 0 0 3 1 1 3 1 2 0 2 2 2 0 1 2 0 3 3 1 0 1 1 3 3 2 1 0 0 2 2 3 0 0 2 3 0 2 1 1 1 2 2 2 2 3 0 3 2 3 0 3
3 1 1 1 0 1 2 1 2 3 1 0 0 3 2 3 0 0 3 2 0 1 2 0 0 3 1 2 3 0 3 2 2 1 1 2 3 1 3 2 2 3 0 1 0 3 3 2 0 3 0 0 0 0 1 3 0 3 3 1 0 2 2 1 2 0 2 0 1 3 3 1 2 3 3 3 1 0 3 1 1 3 2 1 3 2 3 1 3 0 0 3 2 0 0 3 1 3 1 1 3 3 1 0 3 2 0 3 3 3 3 0 0 1 0 1 0 0 0 3 1 2 3 0 0 1 2 0 0 2 0 1 3 2 1 1 1 0 2 1 3 0 0 1 3 1 1 1 2 3 3 1 0 3 0 1 1 3 3 0 1 1 1 1 2 3 3 1 2 0 1 3 2 2 2 1 3 2 3 3 1 1 0 0 2 0 0 3 0 0 0 1 0 1 2 1 3 3 1 0
0 1 0 0 0 3 1 0 3 2 3 0 0 0 1 1 2 0 0 2 3 3 2 2 1 1 0 3 3 2 1 3 0 2 2 2 2 3 3 0 3 2 3 3 1 0 2 0 1 0 3 2 0 1 3 0 3 1 1 2 1 2 2 3 2 3 0 2 1 3 0 2 1 2 0 1 1 0 2 2 1 3 2 2 1 2 3 0 3 1 2 0 1 1 1 2 0 1 2 2 2 3 2 1 2 1 0 2 3 0 2 3 3 1 0 2 2 0 3 3 2 1 0 0 3 0 1 1 0 2 2 3 1 3 3 0 3 0 2 3 1 3 1 2 0 3 3 0 0 3 0 1 3 2 0 1 1 0 1 2 2 2 1 0 0 1 3 2 0 2 0 0 1 1 2 3 0 3 2 1 1 2 1 2 0 3 3 2 0 0 1 0 1 3 3 3 2 1 3 3
0 0 2 1 2 2 2 3 2 1 3 3 3 2 0 3 1 2 0 0 2 0 0 3 2 3 1 2 3 1 3 1 0 1 0 1 2 3 1 1 3 1 2 1 3 1 2 2 0 1 2 0 0 3 1 2 0 3 2 0 3 0 1 3 0 3 0 3 3 1 2 2 0 1 3 0 0 2 0 1 2 1 2 2 2 2 0 0 2 0 1 3 0 0 2 2 1 1 0 0 0 1 2 0 3 2 0 2 3 0 2 1 0 0 0 2 1 3 0 0 3 2 3 1 3 2 0 0 2 3 0 0 3 1 2 3 1 2 1 0 1 2 1 1 2 0 1 1 1 3 2 3 2 0 3 0 2 3 2 0 2 3 1 1 2 2 2 2 3 2 3 0 3 1 0 3 1 3 1 1 2 2 1 3 1 0 3 3 3 2 0 0 3 0 1 3 1 3 3 2
1 1 0 1 2 1 1 0 3 3 1 2 3 3 3 1 3 0 1 3 3 1 0 2 2 3 2 2 1 3 2 0 2 0 3 1 3 1 2 0 2 1 3 3 2 0 1 0 0 1 3 2 0 1 2 0 2 1 3 1 3 3 1 3 0 2 2 1 0 2 2 1 1 0 2 0 0 1 2 3 1 2 1 0 0 2 3 2 3 0 2 1 0 1 2 0 2 0 1 2 2 1 0 1 1 1 0 3 0 2 1 3 0 1 0 0 2 0 1 1 0 3 1 2 1 1 2 2 3 0 2 0 1 2 0 3 2 0 0 0 1 1 3 0 0 1 3 1 2 2 3 1 1 2 0 3 2 2 1 2 3 3 1 2 3 0 2 3 1 0 0 0 1 0 0 3 0 3 1 0 2 0 3 0 0 0 0 0 2 0 3 3 2 0 1 1 2 0 2 0
3 3 3 1 1 2 0 1 2 3 3 1 1 2 3 2 3 3 2 2 0 1 0 0 3 1 1 0 3 1 1 2 3 3 2 2 0 2 0 0 0 3 1 3 0 3 1 0 2 2 1 0 2 1 1 3 2 3 1 1 1 3 3 2 0 2 1 2 2 0 1 1 1 1 0 0 2 0 0 2 1 3 0 1 3 2 3 1 2 2 0 2 3 1 2 2 0 2 2 3 2 3 1 2 3 0 3 3 1 0 1 3 1 0 1 3 0 1 1 1 2 0 1 2 0 0 1 0 2 0 3 3 0 3 0 2 0 3 2 0 3 3 0 2 1 2 0 1 0 2 2 0 0 0 3 2 1 2 0 3 2 2 3 3 0 3 2 3 3 3 2 1 0 1 2 1 3 1 1 0 0 1 0 1 3 3 0 1 0 0 2 0 0 1 3 2 0 0 0 3
2 1 2 0 0 0 0 1 3 2 3 2 3 1 3 3 0 1 0 1 0 2 1 3 3 2 2 3 3 0 2 0 1 3 2 2 3 1 2 1 0 1 0 3 0 2 2 3 2 1 1 1 1 2 0 0 2 2 2 1 0 3 2 3 0 0 0 2 1 1 2 3 3 1 1 2 3 2 1 0 0 0 0 2 0 0 1 3 1 1 1 2 0 1 0 1 0 2 0 3 0 3 3 0 2 0 3 1 3 2 0 0 0 1 0 0 1 2 0 3 1 3 2 1 1 2 0 1 1 1 0 0 0 3 2 2 0 2 0 1 2 0 0 1 0 3 1 3 2 0 0 0 3 0 1 2 1 0 0 2 3 3 3 3 0 2 3 2 2 0 2 2 1 3 0 3 1 2 2 3 3 0 1 3 2 0 2 0 0 2 0 1 0 1 3 3 1 3 2 1
3 0 3 0 0 0 0 1 3 3 0 0 2 3 3 1 0 3 1 0 3 1 2 2 1 3 2 3 2 0 2 1 1 0 3 0 1 0 0 1 1 2 0 1 0 0 3 3 3 3 2 1 1 1 0 3 2 1 3 3 0 1 1 0 3 3 3 2 1 3 3 1 1 1 0 0 0 1 2 0 2 3 0 1 1 3 2 1 3 3 0 2 0 0 1 0 3 0 0 3 3 3 2 2 0 3 2 1 1 2 2 3 1 1 1 3 0 0 3 3 3 3 2 1 2 3 0 3 1 0 0 0 3 1 0 2 3 2 2 2 2 0 0 0 1 0 0 2 2 3 1 3 0 2 3 3 1 3 3 0 1 0 0 3 1 3 1 0 3 3 3 2 1 3 2 3 3 3 2 1 0 1 1 0 2 1 0 0 1 0 2 0 1 3 0 2 0 2 1 3
3 2 0 0 1 1 3 0 1 0 1 0 2 0 0 0 3 0 0 3 2 3 0 3 2 1 2 0 1 1 1 3 0 2 0 3 3 0 2 2 2 3 1 0 3 0 2 2 3 0 0 3 0 2 2 1 2 3 3 2 2 2 3 0 1 1 1 0 2 0 0 3 2 1 3 2 3 3 1 3 1 1 1 0 2 0 3 0 1 1 2 1 2 3 0 1 2 2 2 3 1 0 0 3 3 2 0 0 2 0 3 1 0 1 2 2 1 1 2 0 2 1 0 0 3 0 3 0 2 0 2 2 2 1 2 2 3 1 0 3 0 1 3 3 3 2 1 3 3 2 3 2 1 0 2 3 1 0 0 0 2 2 1 0 2 0 1 0 0 2 3 0 2 3 2 2 3 2 2 2 1 0 1 2 0 2 3 3 0 3 1 0 1 1 1 2 0 0 1 2
3 0 3 3 2 3 3 0 2 0 1 1 0 1 3 2 2 0 1 3 2 0 0 0 1 1 3 1 3 3 1 3 1 3 2 3 2 1 0 1 0 1 3 1 1 1 2 3 0 1 0 3 3 2 2 0 0 0 1 2 1 2 0 1 2 1 3 1 1 3 3 0 2 0 1 2 2 3 1 0 2 1 3 0 0 2 2 3 2 2 0 1 2 1 1 3 3 3 1 2 0 0 0 3 0 2 0 0 0 0 0 2 3 3 3 3 2 0 3 1 1 1 0 1 3 3 0 3 3 3 0 2 0 0 3 2 1 3 1 2 2 0 0 1 2 3 2 3 0 2 3 3 3 2 1 0 3 2 0 0 1 2 2 2 3 3 3 1 0 0 1 2 3 3 0 1 0 0 3 0 3 3 2 1 1 2 0 0 2 0 0 0 0 1 3 2 2 2 2 3
2 0 0 2 1 3 2 2 2 1 2 2 0 2 3 0 0 1 0 0 3 1 3 2 0 2 0 3 2 3 1 3 0 2 1 0 1 0 2 1 2 0 0 3 2 2 1 3 3 2 1 3 2 3 3 2 2 1 3 2 3 2 0 1 3 2 1 3 0 2 2 3 2 3 3 1 3 1 1 3 0 2 3 0 0 2 1 3 3 3 2 0 1 1 0 1 1 2 0 3 1 0 3 3 2 2 1 2 2 2 0 0 1 0 2 2 2 3 3 2 1 0 3 3 1 3 3 3 2 2 1 0 0 0 0 0 2 1 3 1 3 0 0 0 1 1 2 2 0 3 2 0 1 0 0 2 2 2 1 1 1 2 2 1 2 0 3 2 2 1 3 3 3 3 1 3 3 2 3 2 2 0 0 2 1 1 0 0 0 3 0 0 1 1 0 1 0 1 3 2
0 0 1 0 3 3 1 3 0 1 0 2 3 1 3 0 0 2 1 2 3 3 1 1 0 3 3 3 0 0 1 1 0 0 2 2 1 1 1 2 2 3 3 1 0 2 1 1 2 3 2 0 3 0 0 0 1 1 1 1 1 1 1 0 3 0 2 1 0 3 3 0 2 3 3 1 0 2 2 3 2 1 2 1 1 0 0 2 1 3 2 1 2 0 3 3 1 3 1 1 1 3 3 1 3 3 3 3 0 2 1 2 0 3 2 3 3 1 1 2 0 3 1 0 2 0 2 0 3 0 1 3 2 0 0 1 2 1 1 2 3 2 0 1 3 1 2 2 3 1 2 1 2 1 2 0 2 2 2 2 2 0 0 2 2 2 2 2 1 1 0 2 3 0 2 2 3 1 0 2 3 0 1 3 1 2 0 1 1 3 0 0 0 3 0 0 2 2 3 0
2 2 2 3 0 0 3 1 0 0 1 0 1 2 0 1 3 1 3 1 3 0 3 1 0 2 2 3 0 1 1 0 3 0 0 1 0 2 2 2 3 1 2 3 3 1 3 3 1 2 3 2 2 0 1 1 1 2 0 0 0 0 1 3 1 0 0 2 0 0 0 2 3 3 3 1 2 2 3 3 3 3 1 0 1 0 1 0 0 1 3 0 3 1 3 3 2 2 3 2 1 1 1 2 0 3 0 0 2 3 2 1 3 2 1 0 3 1 0 3 1 1 0 0 2 0 1 0 2 3 3 2 3 0 1 0 3 0 1 3 1 2 0 3 0 0 0 1 2 0 1 2 2 1 2 1 0 0 1 1 0 1 2 1 0 3 1 3 2 3 2 1 2 2 1 1 1 3 2 2 2 1 0 1 2 0 3 3 1 3 0 3 2 2 1 0 3 1 3 1
1 2 0 0 2 3 1 2 0 1 2 1 1 0 0 2 0 3 0 1 0 1 0 3 0 3 1 0 1 3 1 3 0 3 0 0 0 0 0 1 1 0 0 0 2 3 3 0 3 1 3 1 0 3 0 2 2 3 2 0 3 2 0 1 0 3 1 2 2 3 3 2 1 1 1 0 3 0 2 3 0 1 2 0 3 3 3 1 1 3 1 2 0 0 2 3 2 1 2 1 3 0 0 1 3 1 3 2 3 1 2 0 1 0 3 1 1 1 2 0 3 1 2 2 3 3 0 2 0 1 0 1 3 0 1 0 0 2 2 1 2 2 3 1 2 1 3 0 2 1 1 2 0 1 1 1 0 1 3 2 1 3 0 3 2 3 2 0 1 0 2 1 1 3 0 0 2 1 0 3 0 0 3 1 2 0 1 1 2 2 2 0 0 1 3 2 1 3 3 3
2 3 2 0 2 0 2 2 2 0 2 0 2 1 0 0 2 1 0 0 0 3 1 0 1 0 3 2 0 2 3 1 1 1 2 0 0 3 2 0 2 2 2 0 1 0 0 2 2 2 2 0 1 0 0 2 1 1 1 3 1 2 2 3 0 1 3 1 1 1 2 0 1 2 0 0 0 0 0 1 2 0 1 0 3 3 0 0 3 3 2 1 2 0 3 1 1 1 0 2 3 1 1 2 2 2 0 0 0 3 1 1 3 3 2 2 2 0 3 2 0 1 3 2 2 2 2 3 1 0 1 1 1 3 0 0 3 0 1 3 0 1 1 1 1 3 3 1 2 0 3 2 2 1 3 0 0 2 1 1 2 1 0 3 0 1 2 3 1 3 0 2 2 1 3 2 1 1 2 0 3 2 1 1 3 1 0 1 1 2 2 3 1 0 1 2 0 3 3 1
1 3 1 0 3 1 2 1 3 3 1 2 2 1 2 1 2 0 2 0 2 0 2 3 2 2 2 3 3 0 3 2 3 3 0 1 2 1 2 3 1 1 3 2 3 0 0 1 2 2 3 2 1 3 3 0 1 0 2 3 1 3 0 3 0 1 2 0 0 0 0 0 3 0 3 3 3 0 0 3 1 1 0 2 2 3 1 2 0 1 0 2 1 0 3 0 2 3 0 2 3 2 1 3 2 1 0 0 1 3 1 0 1 1 0 2 2 2 1 2 1 0 2 2 1 0 0 0 3 3 0 1 1 0 2 3 1 2 2 3 0 2 3 2 0 3 1 0 1 3 1 0 2 1 0 2 3 2 0 0 2 0 1 1 1 1 3 0 0 3 1 2 3 0 1 2 0 3 1 1 0 0 2 0 0 3 2 2 2 2 0 2 1 1 1 1 3 1 0 2
2 1 1 1 0 1 0 0 2 2 1 2 1 0 3 3 3 1 0 1 1 2 1 0 0 1 0 2 0 2 0 0 0 3 2 2 1 0 1 0 1 2 2 0 2 2 1 2 0 1 2 2 3 2 2 1 0 0 1 0 1 1 3 1 0 2 2 0 0 2 3 2 2 1 1 0 1 3 2 2 3 2 0 3 2 1 3 0 1 3 1 2 3 1 1 2 2 0 3 2 3 0 1 3 3 0 1 1 1 3 1 3 2 1 0 2 3 1 3 1 0 3 1 2 3 2 1 2 1 0 0 2 3 2 3 0 2 1 2 2 0 0 1 3 3 0 1 0 1 2 2 1 1 2 3 2 3 1 1 3 3 2 1 2 0 3 1 2 2 3 3 3 1 3 2 1 0 1 2 3 1 2 1 2 2 2 1 0 1 0 0 2 3 0 0 1 2 3 3 1
0 3 2 3 0 3 0 1 1 0 0 3 1 1 0 0 0 3 0 3 3 3 1 3 1 3 0 2 3 0 2 3 2 1 0 0 3 3 2 3 3 0 2 2 0 0 3 0 0 0 2 0 1 0 3 3 2 0 3 1 0 0 0 0 2 0 2 1 2 2 1 1 2 0 3 2 2 2 1 3 2 3 0 1 0 3 3 3 1 3 2 0 0 0 3 0 3 0 0 1 2 2 0 2 1 0 0 1 3 0 1 3 1 2 2 2 3 0 2 2 0 3 3 3 1 0 2 0 2 2 0 1 1 2 1 2 3 0 1 1 2 1 1 0 3 1 2 0 2 2 1 0 2 1 3 0 3 3 1 1 3 3 3 3 3 1 0 0 0 1 0 1 3 0 2 3 3 3 0 2 1 1 3 1 2 0 0 0 3 3 0 1 0 1 2 1 0 0 2 2
0 3 2 3 3 2 0 1 1 1 0 3 0 2 0 3 1 0 0 1 2 3 2 3 0 0 1 1 3 2 2 1 2 1 2 0 2 3 1 0 1 2 1 0 3 0 1 2 0 2 0 0 3 3 3 2 0 2 3 2 1 1 0 1 0 1 0 3 1 2 3 2 0 3 3 1 1 3 1 3 1 0 2 3 2 3 3 1 2 0 0 0 3 0 1 3 1 0 0 0 2 0 1 1 1 2 2 3 1 2 3 2 3 0 1 2 0 0 0 3 0 0 1 1 1 1 2 2 0 0 0 3 0 1 0 2 1 0 3 1 3 1 3 3 3 0 3 1 3 0 2 2 0 0 2 2 0 0 0 2 3 3 2 1 0 2 3 0 0 1 2 2 0 0 3 2 2 2 2 0 2 1 3 2 0 3 0 1 0 3 3 0 2 0 3 0 3 2 0 3
3 3 0 0 0 1 3 2 0 2 2 3 2 3 1 0 0 2 0 0 1 0 1 0 3 1 0 1 1 1 2 0 3 1 0 0 3 3 3 2 0 0 0 3 1 3 3 0 0 2 2 3 0 0 1 3 2 1 0 2 0 1 3 0 1 3 3 2 1 3 0 1 1 2 2 0 1 3 3 1 1 3 2 1 2 1 1 0 3 1 3 0 3 2 1 3 3 0 3 3 0 0 0 2 0 1 0 0 3 3 3 0 1 2 1 1 3 2 1 2 3 3 2 1 1 0 0 0 2 0 3 3 0 0 3 3 2 0 0 0 1 3 1 1 2 0 0 0 2 2 2 3 2 3 0 1 3 0 2 0 1 1 0 3 2 0 1 2 3 0 0 1 0 3 0 2 2 0 3 1 2 3 2 0 3 2 1 0 2 3 3 1 0 2 2 1 1 1 3 2
1 2 3 1 0 1 1 3 1 3 3 2 0 2 2 0 1 0 1 3 0 3 1 1 3 0 3 3 2 1 0 3 0 3 0 1 1 1 2 0 0 1 1 1 3 0 3 0 1 0 1 0 0 2 2 1 3 2 2 1 1 1 0 3 1 0 0 2 2 1 2 0 2 2 1 2 1 2 2 1 1 0 1 0 0 3 3 0 0 2 0 2 0 2 3 2 1 1 0 0 0 1 3 2 2 3 1 2 3 2 2 1 0 3 1 3 2 3 0 1 2 2 0 3 0 2 3 1 0 2 0 1 2 3 2 0 3 2 1 1 3 0 1 1 2 1 2 0 0 0 2 1 1 1 2 2 3 1 1 0 2 1 1 1 3 3 3 0 1 2 2 0 1 0 0 0 2 0 1 0 3 1 1 3 2 3 3 0 1 0 0 1 3 3 0 1 2 1 1 2
2 2 2 2 0 3 2 3 2 2 0 0 2 2 3 1 2 0 1 3 0 2 1 1 3 3 2 1 3 0 0 2 0 1 3 1 1 0 3 2 2 2 2 1 0 0 0 2 2 0 1 3 3 1 3 1 3 3 2 0 0 3 0 1 1 0 1 0 3 3 0 0 1 3 3 0 2 1 0 3 2 2 2 3 2 0 0 2 3 3 2 3 3 0 3 1 0 0 0 0 3 0 3 1 3 1 3 1 3 3 3 0 1 1 1 2 0 0 2 0 0 3 0 3 0 0 2 3 2 1 2 3 0 0 3 0 2 3 1 1 1 2 3 1 0 0 1 1 3 1 1 2 3 1 1 3 3 1 2 1 1 3 2 3 1 3 1 1 0 3 3 2 2 2 2 3 0 3 1 3 1 0 2 0 3 0 1 0 3 1 1 0 1 1 1 0 3 1 2 0
3 0 2 0 2 2 1 3 2 3 1 2 1 3 3 3 0 2 2 1 0 1 2 0 3 0 0 1 3 2 3 1 0 1 3 3 1 2 1 0 2 0 3 0 2 0 0 3 1 2 3 2 0 3 3 0 0 0 1 0 3 3 2 0 2 1 0 2 0 0 1 0 2 3 1 0 0 3 0 0 3 1 0 2 0 1 3 0 2 2 3 3 2 1 2 3 1 3 0 2 1 3 1 3 0 1 1 1 3 1 1 1 0 1 2 0 1 3 1 3 3 2 2 3 1 3 3 1 3 0 3 2 3 2 2 0 0 1 3 3 2 2 1 2 0 1 2 2 1 1 1 0 1 0 3 0 1 2 3 2 3 1 2 3 2 2 3 0 2 0 1 3 0 2 0 2 0 2 2 2 3 2 3 0 2 3 3 1 0 3 1 1 2 1 3 3 1 1 1 2
1 1 3 3 1 3 1 3 0 1 0 0 2 2 0 3 0 2 2 3 0 2 2 0 0 3 1 1 3 0 2 1 2 2 2 0 1 1 3 2 2 0 2 2 1 2 3 3 2 0 0 2 1 3 2 1 3 2 3 3 0 0 2 0 2 3 0 0 3 1 2 0 0 0 1 0 1 0 3 1 3 3 2 3 1 0 3 3 1 2 1 3 2 3 2 0 2 1 0 1 0 1 3 1 3 0 3 3 3 2 3 1 1 1 3 0 0 2 1 3 3 3 0 2 0 3 0 1 1 2 3 0 2 2 3 0 0 3 2 1 1 1 3 3 3 3 1 3 3 3 0 2 3 1 0 2 3 2 1 1 1 1 1 3 1 2 1 2 0 2 2 3 3 2 3 2 3 3 3 2 0 1 0 3 1 1 0 0 0 2 1 3 3 0 1 2 3 2 1 3
3 3 1 1 3 1 3 1 1 0 0 0 1 0 3 1 3 1 2 1 3 2 2 0 3 0 2 1 3 1 1 0 2 3 3 0 1 1 1 0 2 1 0 2 3 1 1 1 1 2 2 3 0 2 0 3 2 1 0 3 2 1 3 3 2 1 0 3 0 2 0 3 1 3 3 1 3 0 0 3 1 2 3 2 2 1 1 3 1 3 3 0 3 1 3 3 1 3 0 0 1 0 2 0 3 3 3 2 0 1 2 1 0 2 1 0 2 1 1 0 2 3 3 2 2 0 1 1 2 1 3 1 0 1 1 3 2 3 3 1 1 0 0 1 1 2 3 2 3 2 3 0 1 3 0 0 1 2 3 1 2 3 3 1 3 3 0 0 0 1 0 0 0 0 1 0 0 2 1 0 3 1 3 1 3 2 3 2 2 2 1 1 0 1 0 0 3 3 2 2
2 3 3 3 3 0 1 3 1 2 1 1 2 1 3 2 2 1 0 0 1 3 0 1 3 2 3 3 3 3 0 0 1 1 2 1 0 1 1 2 2 2 3 1 3 3 1 3 3 0 2 3 0 1 3 3 0 0 0 3 1 0 2 1 2 2 2 2 3 2 0 1 3 2 3 0 3 2 1 1 2 2 2 2 1 3 1 2 3 2 1 2 2 2 2 1 3 3 0 1 1 0 2 2 1 1 1 1 1 1 1 0 3 1 0 1 2 0 2 0 3 1 0 2 3 2 2 1 0 2 2 3 1 3 0 2 1 2 1 3 3 1 3 2 3 3 3 2 1 3 2 0 3 0 2 0 3 3 3 3 3 0 2 0 0 3 2 3 0 0 2 3 1 1 0 1 1 2 0 1 3 0 3 2 1 1 0 3 2 0 3 3 2 1 1 3 0 3 1 1
2 3 3 1 3 2 3 3 0 1 1 1 1 2 2 3 2 0 1 3 1 2 3 1 1 3 3 2 3 0 2 2 0 3 0 3 1 2 3 3 0 0 1 1 3 3 1 2 0 2 2 0 0 3 3 2 2 2 0 0 0 3 1 3 3 1 3 2 0 0 0 0 1 1 2 0 3 3 2 2 0 1 3 0 0 1 0 0 1 0 1 2 0 2 2 2 3 2 2 2 2 0 3 2 2 0 1 1 3 3 2 0 0 0 1 2 3 0 2 2 2 0 2 3 3 3 1 2 3 3 2 3 0 0 3 1 3 1 2 2 0 2 3 1 0 0 1 0 3 0 0 3 2 3 2 3 0 1 3 0 2 0 1 2 1 2 2 1 0 1 1 1 0 1 1 1 1 1 1 1 3 2 1 2 1 3 0 3 3 3 3 2 2 1 1 3 0 0 2 3
3 1 1 0 2 1 1 3 1 0 0 2 2 2 0 3 1 2 1 3 1 2 1 1 2 3 0 1 1 3 1 2 0 3 0 1 0 0 3 2 0 2 2 2 3 0 1 0 1 0 0 0 1 1 3 2 1 1 1 0 2 1 1 3 2 0 2 3 2 0 1 2 0 3 2 0 3 0 1 1 1 0 1 1 0 1 2 3 3 3 0 3 1 1 3 3 1 3 3 3 1 0 2 0 0 1 3 1 1 0 0 1 3 3 2 2 3 2 1 3 3 2 3 0 1 0 3 0 3 0 3 3 3 1 0 0 2 1 2 0 2 3 1 2 2 3 2 0 0 1 0 3 0 1 1 2 3 2 0 3 3 0 0 1 2 2 3 3 0 2 1 3 1 2 3 3 2 3 0 2 1 1 0 3 2 3 1 3 1 2 3 3 2 2 0 3 2 3 2 1
2 2 1 2 3 0 2 2 1 2 3 0 1 2 1 0 0 1 1 2 3 2 2 2 1 1 1 1 0 2 0 3 3 1 1 2 2 1 3 0 3 0 0 0 2 3 3 0 0 2 1 2 0 3 0 0 1 0 3 3 1 3 2 2 0 0 0 3 3 1 2 1 1 3 1 0 2 1 2 1 2 1 3 1 0 3 0 0 3 3 1 1 0 2 3 3 2 0 1 2 3 0 2 1 3 2 0 2 0 1 1 0 2 1 3 1 0 3 2 2 1 1 1 2 2 0 3 1 3 3 0 3 3 1 0 1 2 2 1 1 3 0 2 2 1 3 2 3 0 2 3 0 3 2 1 0 3 2 3 2 1 2 2 1 2 3 1 1 3 3 2 2 3 0 3 2 0 1 0 3 3 0 2 1 0 3 0 1 2 2 1 0 3 3 1 3 1 2 2 0
2 0 2 0 2 0 1 1 0 1 3 1 0 1 2 2 0 1 1 3 3 3 2 2 3 1 3 3 1 3 0 2 2 2 2 2 1 2 2 2 1 0 2 0 2 3 2 2 3 3 0 1 3 2 3 1 2 3 0 3 1 2 0 2 3 1 1 1 1 3 2 0 0 2 1 1 0 1 3 2 3 0 1 3 2 1 3 0 1 0 3 0 0 1 0 1 0 1 1 1 0 1 1 3 3 1 0 0 1 3 0 1 1 0 2 2 2 1 3 3 2 3 0 1 3 2 3 2 2 0 3 2 3 2 2 2 2 2 2 3 1 2 0 3 1 2 3 0 3 3 3 2 2 1 2 3 2 0 1 3 2 2 2 2 3 2 3 0 1 2 0 0 0 0 1 2 0 2 3 2 0 3 1 1 3 3 0 3 2 2 1 2 0 0 0 3 1 3 0 1
3 3 1 2 3 1 3 0 1 3 3 0 0 3 1 2 0 2 1 3 2 0 2 1 3 1 3 2 1 3 2 3 1 2 0 1 3 1 0 0 1 3 3 2 2 2 2 0 3 2 0 3 3 0 3 0 1 1 3 3 2 1 3 1 1 1 3 0 2 0 2 1 0 3 1 0 2 3 1 3 3 1 0 0 3 2 0 3 2 2 3 1 0 1 3 3 0 2 3 0 3 1 3 1 1 0 3 0 3 0 1 1 3 2 3 0 1 2 1 0 2 0 2 1 1 0 0 0 2 0 1 3 1 1 1 1 1 1 0 0 0 2 0 2 2 3 0 2 3 3 2 3 3 3 0 0 3 2 3 1 2 2 2 3 0 0 0 3 0 3 1 0 2 0 0 0 0 3 1 3 0 2 2 1 2 1 0 3 2 3 3 0 1 3 3 3 2 0 0 0
2 3 2 1 0 1 2 3 1 0 2 2 2 2 0 3 1 3 3 1 1 2 0 1 2 3 3 0 1 3 3 2 2 0 2 1 1 1 0 2 1 3 1 1 2 1 1 0 0 3 3 0 3 1 2 1 1 3 3 2 0 0 2 0 0 2 0 1 0 2 2 0 3 1 0 0 0 3 2 2 0 3 1 1 2 2 2 1 0 2 0 3 3 0 3 2 3 3 1 3 2 2 0 2 3 0 3 3 1 2 1 1 3 2 2 0 3 2 0 0 2 2 0 0 1 2 1 0 1 2 2 2 0 2 2 0 2 2 3 3 1 1 1 3 3 2 3 0 2 3 3 2 0 3 1 3 1 1 0 1 3 2 2 0 0 1 1 3 0 3 0 2 0 0 0 3 1 2 1 0 2 0 2 2 0 3 2 0 1 2 2 1 1 2 1 1 0 3 2 3
3 3 3 0 2 1 0 2 2 2 2 0 3 3 0 1 0 2 1 2 2 0 0 1 3 2 0 2 2 2 3 0 2 0 3 0 2 0 0 3 3 2 2 2 1 1 0 3 3 3 3 0 0 0 1 2 2 3 1 0 2 1 1 2 2 3 2 1 0 1 0 0 3 3 1 1 3 2 2 2 3 1 1 0 2 1 2 3 3 2 3 0 2 1 2 1 3 3 2 1 0 2 0 1 3 1 2 1 1 3 0 3 2 2 3 2 1 1 1 2 1 2 3 3 3 0 1 2 0 0 3 0 2 1 1 1 0 3 3 3 2 2 3 2 2 1 0 3 3 3 3 3 3 2 1 2 3 0 3 3 1 1 1 0 2 3 3 3 2 2 2 0 2 3 2 0 3 2 2 0 1 3 0 0 1 1 0 2 0 3 0 2 3 2 0 3 3 3 2 0
3 0 1 1 0 3 1 3 3 3 2 1 0 3 1 0 1 2 3 0 0 1 2 2 1 0 0 1 2 1 1 2 1 3 2 3 3 1 0 3 2 3 1 3 2 2 1 1 2 3 1 0 3 3 2 3 2 1 1 2 2 0 1 3 3 3 3 1 0 3 2 2 3 2 2 2 0 3 0 1 1 2 2 3 3 2 2 0 1 3 0 1 1 1 3 1 2 2 3 2 3 0 3 0 0 3 1 0 2 0 3 0 3 2 2 2 2 0 3 1 2 0 3 1 0 0 2 3 1 0 2 1 0 1 1 0 3 3 0 0 0 1 2 1 3 3 0 1 1 0 1 3 3 3 2 1 0 0 3 2 3 1 2 3 0 0 2 2 3 2 1 0 3 0 2 0 2 0 3 3 0 0 2 2 3 2 1 0 1 3 0 2 1 1 1 1 3 0 0 0
2 0 3 0 0 2 1 3 3 3 3 3 2 0 2 0 0 3 3 3 0 1 2 2 1 3 0 0 0 1 3 1 1 1 1 0 2 0 0 2 1 3 3 0 2 3 1 2 1 3 1 1 1 2 0 1 2 2 2 2 2 0 1 0 3 2 0 0 3 2 0 0 3 1 3 1 2 3 0 1 1 0 0 3 2 3 3 3 3 1 2 3 2 2 0 3 2 2 0 0 2 2 0 2 1 2 2 3 2 0 1 0 0 1 0 0 1 1 1 2 2 3 1 3 2 3 0 0 0 3 2 0 0 0 2 3 1 1 3 1 1 0 2 0 0 2 2 1 0 0 1 1 1 3 0 2 2 0 3 2 0 1 2 0 0 3 2 1 2 1 3 2 0 3 0 1 1 1 2 0 1 0 3 1 3 2 0 3 2 0 0 0 3 2 2 1 3 3 3 2
2 1 3 1 0 3 2 0 2 2 1 0 1 3 2 2 0 2 1 2 0 3 3 2 1 0 1 0 2 3 0 2 1 2 2 1 2 2 0 2 2 3 2 3 1 0 2 3 2 1 2 2 3 3 1 1 2 1 1 3 2 2 1 0 3 2 1 3 2 0 0 2 0 3 3 1 1 0 3 2 1 2 3 3 1 1 0 2 0 0 3 3 3 2 0 3 0 1 2 0 0 3 1 3 3 1 2 1 2 1 3 1 0 1 2 0 1 3 1 0 3 1 0 0 0 3 3 2 2 3 0 1 2 0 2 1 3 1 1 2 1 3 3 1 3 0 3 0 3 0 2 1 2 3 1 0 1 3 0 3 2 0 1 1 2 0 0 1 3 3 1 3 1 0 3 3 3 1 1 0 3 1 0 2 3 0 0 2 3 2 1 2 1 1 2 0 3 0 0 2
3 2 1 3 2 0 2 1 1 1 2 1 1 0 0 0 3 2 2 3 0 2 0 0 0 1 1 0 1 3 1 1 0 1 0 1 2 1 2 0 0 1 3 3 1 0 2 2 2 1 2 1 0 0 1 2 0 3 2 1 3 1 3 0 2 3 2 0 3 0 1 3 3 3 2 3 2 3 2 1 2 0 2 0 0 3 2 3 3 2 2 2 0 3 2 3 0 0 0 1 0 2 1 3 0 2 2 1 3 1 0 2 1 1 1 3 3 1 2 0 0 1 0 3 1 3 3 0 3 1 1 1 3 3 3 0 1 2 1 0 1 0 2 0 0 0 3 1 1 0 1 2 1 3 3 1 3 2 2 0 1 1 3 3 0 0 0 2 0 2 2 2 3 1 0 3 1 3 2 2 2 2 2 2 2 0 1 2 1 3 0 1 1 1 2 2 2 1 3 3
0 0 3 2 2 3 0 1 1 2 2 2 2 3 1 3 1 0 3 3 0 3 3 2 0 0 2 3 3 3 0 0 1 3 0 2 3 1 1 0 2 3 2 1 2 0 3 2 3 0 0 2 3 0 3 1 3 3 3 1 0 1 3 2 3 1 2 0 1 1 1 2 2 1 3 0 2 3 3 2 1 1 3 2 0 2 2 0 0 1 1 2 2 1 0 1 2 1 0 0 0 2 0 0 2 2 0 1 1 0 2 2 0 3 2 2 0 1 0 1 2 2 3 0 3 1 0 0 2 1 3 1 2 1 2 0 0 0 3 1 1 3 1 3 3 2 1 3 0 1 1 3 3 3 3 0 1 2 3 2 0 3 0 0 1 2 3 1 0 1 2 1 2 2 0 2 1 3 3 3 3 2 2 1 3 2 2 3 3 3 1 2 3 0 2 0 2 2 1 3
1 1 1 2 0 3 3 3 3 3 2 0 3 2 0 1 1 0 0 3 1 2 1 2 3 3 0 2 1 1 0 3 2 1 1 0 1 3 3 3 3 2 2 2 0 1 0 2 2 1 1 2 3 3 2 3 3 3 2 1 3 0 0 1 2 2 0 1 3 3 2 2 2 1 3 1 3 0 2 3 1 3 0 3 1 3 0 1 2 1 2 3 2 1 0 3 3 3 2 2 2 2 1 3 1 1 0 2 3 3 0 0 1 0 1 1 0 2 3 2 1 3 2 1 3 0 3 3 2 0 3 0 2 1 1 2 0 1 1 3 2 0 2 3 1 3 2 0 3 1 2 3 1 3 1 1 1 3 3 2 0 3 0 1 3 1 2 2 3 2 0 1 2 1 3 0 1 0 3 0 3 1 0 3 2 0 3 0 2 0 2 1 1 3 2 1 2 0 3 1
3 3 2 3 2 2 1 2 0 0 2 3 3 3 3 0 2 1 3 2 2 1 2 0 2 1 1 3 3 0 3 0 0 0 3 1 3 0 3 3 2 2 1 0 0 1 3 1 1 1 3 1 2 3 2 1 2 2 1 1 0 2 1 3 1 1 1 2 0 0 1 3 2 1 0 3 2 2 2 3 3 2 3 3 1 3 2 1 1 2 0 1 0 0 2 2 2 3 0 2 2 2 1 3 0 3 3 1 0 2 0 1 1 1 2 3 2 3 1 2 2 2 1 3 2 1 2 1 0 0 1 2 2 0 1 1 0 0 0 1 1 1 2 3 1 2 1 3 1 2 2 0 0 3 2 0 1 0 1 3 1 0 3 1 2 2 2 0 0 2 1 3 3 2 3 1 3 2 0 0 0 2 3 1 0 3 1 2 2 2 0 1 2 1 3 3 1 0 0 1
0 3 1 1 3 3 1 3 3 0 0 1 3 1 2 1 1 2 3 2 1 1 0 2 0 3 0 0 1 0 0 0 0 3 1 0 2 2 1 2 2 0 1 0 3 1 2 0 0 3 0 3 0 3 3 2 2 1 1 1 3 1 1 0 0 2 1 1 1 0 1 1 1 3 0 0 2 0 1 0 2 1 3 1 1 2 3 3 2 1 2 0 3 3 2 2 0 0 0 1 3 1 3 2 1 1 2 1 2 2 0 2 1 2 2 1 3 3 2 3 1 2 2 3 2 1 0 2 0 1 0 3 1 2 2 0 1 2 1 2 2 2 1 2 1 3 2 3 0 1 0 1 1 1 2 3 0 3 2 2 2 3 3 0 1 3 1 0 1 1 3 0 3 1 1 2 2 2 3 1 0 0 3 1 1 0 3 1 2 3 3 0 1 2 0 2 0 0 2 0
3 3 1 3 2 1 2 3 3 2 3 1 3 3 2 0 0 1 3 3 3 3 1 1 2 1 3 3 2 3 0 2 2 3 2 2 1 1 1 2 0 3 2 0 1 3 3 0 3 1 1 1 1 0 3 2 2 0 0 2 0 1 1 2 2 3 3 0 2 3 1 1 1 0 2 2 2 0 1 3 3 0 3 1 2 1 2 2 0 3 1 1 1 3 2 2 3 1 2 2 1 3 1 2 1 3 2 0 0 2 1 0 1 3 1 3 1 3 1 0 1 1 0 2 1 1 0 1 2 3 1 1 3 3 3 2 0 0 0 0 1 3 2 1 2 1 0 1 0 1 3 1 3 2 2 2 3 3 3 2 2 1 2 1 2 1 2 3 0 2 3 3 3 0 2 1 0 0 2 2 3 2 3 1 3 0 2 1 0 1 2 0 0 0 1 3 1 1 3 1
3 3 2 1 3 3 2 1 0 2 2 0 0 2 1 0 1 0 3 1 2 2 0 0 1 0 2 3 2 1 0 2 0 0 3 0 1 2 1 2 3 2 3 1 2 3 3 1 1 2 3 3 1 3 3 2 2 3 2 2 2 3 3 1 2 3 3 1 2 2 1 0 0 1 2 1 3 1 3 2 2 1 0 3 2 0 0 2 0 0 2 0 3 0 2 3 0 0 1 3 1 0 3 3 3 2 1 2 1 0 1 0 3 1 2 3 0 1 3 3 3 3 1 3 2 2 2 2 2 3 3 3 2 2 2 0 2 1 3 1 0 2 2 2 2 0 0 3 3 2 2 0 0 3 2 0 1 2 3 1 1 0 1 0 0 0 1 1 0 1 2 3 2 3 1 1 0 1 2 3 2 2 3 3 3 2 0 3 0 0 1 2 1 3 0 3 1 2 1 3
0 2 1 2 3 3 2 2 1 0 2 3 2 1 1 3 2 2 0 3 1 2 1 2 3 0 3 1 2 3 3 2 3 2 0 2 0 1 1 2 3 2 0 0 1 2 0 3 0 3 1 1 2 2 3 0 2 3 3 3 0 0 1 3 2 1 3 0 3 3 1 0 2 2 2 2 0 3 1 2 1 1 3 2 2 2 3 2 1 0 0 0 1 0 2 2 3 1 3 3 1 2 2 3 3 1 0 3 1 2 3 3 3 3 1 1 1 2 1 2 0 2 2 1 0 3 1 1 1 2 2 2 3 1 2 0 1 3 0 1 2 2 0 2 3 0 1 1 2 2 1 3 1 3 2 2 2 1 0 0 0 1 1 2 3 2 0 2 0 3 2 1 2 2 0 0 2 1 1 2 0 0 2 3 2 0 3 2 3 3 3 1 3 1 1 2 0 2 1 1
2 1 1 0 1 2 1 2 1 2 1 3 3 2 2 0 1 1 3 3 3 2 2 3 2 3 1 1 1 1 2 3 0 3 0 0 2 2 3 3 3 1 0 3 3 0 2 2 3 2 1 3 1 1 3 3 2 2 1 2 0 2 3 0 3 0 0 0 2 1 3 1 3 3 2 0 1 3 2 2 0 3 1 3 3 1 2 0 2 1 2 1 1 2 3 1 2 2 2 3 2 0 3 1 2 1 0 0 1 3 1 0 1 0 2 0 3 2 2 0 2 2 2 3 3 2 1 0 0 2 0 0 3 3 3 0 1 3 1 3 0 1 1 3 2 2 0 2 2 3 1 0 2 3 2 2 2 1 0 1 2 1 2 1 0 1 1 3 2 3 0 3 3 1 2 2 2 3 3 0 0 0 0 0 2 0 3 2 0 2 2 3 1 0 1 0 0 1 3 2
0 1 1 2 1 1 1 2 2 3 0 3 1 3 0 2 1 2 2 0 0 0 3 3 1 0 0 0 3 1 3 0 1 0 0 1 3 2 2 3 3 0 2 3 2 0 0 2 1 1 2 2 1 0 3 1 0 2 1 3 2 0 3 0 2 1 3 2 3 2 3 2 3 1 3 2 3 1 1 3 1 3 1 1 1 0 2 0 1 3 1 2 0 0 2 0 1 0 0 0 0 0 2 0 3 3 3 0 3 0 2 0 0 2 3 2 1 2 2 2 2 0 0 3 0 2 2 1 2 0 0 1 0 0 3 1 0 3 2 0 3 1 1 1 1 2 3 0 2 0 2 1 0 1 0 3 2 1 0 2 0 0 0 0 2 3 2 0 3 3 2 0 1 3 0 1 0 0 3 3 2 2 1 2 3 0 1 2 1 1 2 2 0 3 0 3 2 1 2 0
0 2 0 3 1 1 1 1 0 0 1 3 0 1 2 0 2 2 2 3 1 3 1 1 0 2 1 0 3 2 0 2 1 3 3 3 3 0 3 3 3 2 0 0 0 3 2 2 0 2 3 2 0 1 0 3 2 1 2 1 3 2 1 1 1 2 1 1 0 0 2 1 0 1 1 3 0 1 2 3 1 1 3 1 1 3 0 3 3 3 2 0 3 0 0 1 0 0 0 3 0 1 1 3 3 1 2 2 0 0 2 3 2 1 0 1 2 0 2 2 2 3 3 1 0 2 1 1 0 2 1 1 1 1 2 3 1 2 0 0 1 1 0 0 0 1 2 1 3 0 3 3 3 1 0 1 0 1 1 0 2 1 2 0 2 0 3 3 0 3 2 1 3 0 2 0 1 1 1 3 1 1 2 2 3 2 3 2 2 0 2 1 1 1 0 2 3 3 0 3
```

```expected hidden
235 DRRRRRRDDRDDDDDDDDDRDRRDDDDDDDDDRDRDRDRRDDRRDDDRDDDDDDDDRRRRDDRDDRDDDRRRDDDDDDDDDRDDDRDDRDDDRDDRRRDRDDDDDDDDDRRDRRDRDDDRRDRDDDDDRRRRRRRRRRDRDRDRDDRDRDRRDDRRDRDDDRRRDDDDDDDRRRRDRDDDRRRDRRDRDDDDRDDDRRRRDRRRRRRDRRRRRDRDRRRRRRRDDRRRDRRRRRRDDDDRRRDDDDDDDDDDDDDRDRRDDDDDRDDRRRDDRDRRDRRDRDRDDDRDRDRDDRRRDDDRRRRDRRRDDRDRRRRDDRRDRRDDRRRRDRDRDDRRRRRRDRRDRRRRDRRRRRRDRRRDRRRDRRRRRRRDRRDRRDDDDDRDDRRRDDDRRRDRDR
```


:::

:::exercise Digit sum exactly S {medium}
Count the integers `x` with `0 ≤ x ≤ N` whose decimal digit sum is exactly `S`.

**Input:** `N S` (`0 ≤ N ≤ 10¹⁸`, `0 ≤ S ≤ 200`).
**Output:** the count.

```cpp starter
#include <iostream>
#include <string>

int main() {
    long long N;
    int S;
    std::cin >> N >> S;
}
```

```cpp solution
#include <cstring>
#include <iostream>
#include <string>

std::string digits;
long long memo[20][201];

long long go(std::size_t pos, int remaining, bool tight) {
    if (remaining < 0) return 0;
    if (pos == digits.size()) return remaining == 0 ? 1 : 0;
    if (!tight && memo[pos][remaining] != -1) return memo[pos][remaining];
    int limit = tight ? digits[pos] - '0' : 9;
    long long total = 0;
    for (int d = 0; d <= limit; ++d) total += go(pos + 1, remaining - d, tight && d == limit);
    if (!tight) memo[pos][remaining] = total;
    return total;
}

int main() {
    long long N;
    int S;
    std::cin >> N >> S;
    digits = std::to_string(N);
    std::memset(memo, -1, sizeof memo);
    std::cout << go(0, S, true) << '\n';
}
```

```hint
State: position, the digit sum still needed, and whether you're still tight against `N`. Leading zeros
are harmless here (they add 0 to the sum), so numbers with fewer digits are just padded with zeros.
```

```hint
A remaining sum below zero is a dead end. The largest digit sum of a number up to `10¹⁸` is
`9 · 18 = 162`, so for `S > 162` the answer is 0, and the recursion finds that by itself.
```

```stdin
20 2
```

```expected
3
```

```stdin
0 0
```

```expected
1
```

```stdin
1000000000000000000 1
```

```expected hidden
19
```

```stdin
999999999999999999 162
```

```expected hidden
1
```

```stdin
123456789012345678 81
```

```expected hidden
3758699080191385
```

```stdin
5 200
```

```expected hidden
0
```


:::

:::exercise No equal neighbors {hard}
Count the integers `x` with `L ≤ x ≤ R` whose decimal representation (without leading zeros) has no two
adjacent equal digits. For example `121` and `7` count, `100` and `33` don't. `0` counts.

**Input:** `L R` (`0 ≤ L ≤ R ≤ 10¹⁸`).
**Output:** the count.

```cpp starter
#include <iostream>

int main() {
    long long L, R;
    std::cin >> L >> R;
}
```

```cpp solution
#include <cstring>
#include <iostream>
#include <string>

std::string digits;
long long memo[20][11];          // [pos][previous digit, or 10 = "not started yet"], free states only

long long go(std::size_t pos, int prev, bool tight) {
    if (pos == digits.size()) return 1;                    // a complete number (or 0, if never started)
    if (!tight && memo[pos][prev] != -1) return memo[pos][prev];
    int limit = tight ? digits[pos] - '0' : 9;
    long long total = 0;
    for (int d = 0; d <= limit; ++d) {
        if (d == prev) continue;                           // equal neighbors
        // A leading zero keeps the number "not started": it is not a real digit.
        int next = (prev == 10 && d == 0) ? 10 : d;
        total += go(pos + 1, next, tight && d == limit);
    }
    if (!tight) memo[pos][prev] = total;
    return total;
}

long long count_upto(long long N) {                        // how many good x in [0, N]
    if (N < 0) return 0;
    digits = std::to_string(N);
    std::memset(memo, -1, sizeof memo);
    return go(0, 10, true);
}

int main() {
    long long L, R;
    std::cin >> L >> R;
    std::cout << count_upto(R) - count_upto(L - 1) << '\n';
}
```

```hint
Answer `count(R) − count(L − 1)` with a digit DP for `count(N)` = good numbers in `[0, N]`. The state
needs the previous digit, to forbid repeating it.
```

```hint
Leading zeros are the trap: `0012` is the number `12`, and its two leading zeros are not "adjacent
equal digits". Use a special previous-digit value meaning "nothing placed yet"; while in that state,
placing `0` keeps you there.
```

```hint
The all-zeros path (never starting) represents the number 0, which is good: count it once. Check:
`[0, 100]` has 91 good numbers (`0–9`, then the 81 two-digit numbers without a repeated digit, and
`100` is bad).
```

```stdin
0 100
```

```expected
91
```

```stdin
10 12
```

```expected
2
```

```stdin
0 0
```

```expected hidden
1
```

```stdin
100 100
```

```expected hidden
0
```

```stdin
1 1000000000000000000
```

```expected hidden
168856464709124010
```

```stdin
123456789012345678 987654321098765432
```

```expected hidden
147488826146680544
```


:::
