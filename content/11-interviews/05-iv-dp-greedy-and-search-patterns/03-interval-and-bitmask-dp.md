---
title: Interval DP and Bitmask DP
summary: The two "hard round" DP shapes - dp over a range [l, r] filled by increasing length with the "which action happens last" trick, and dp over subsets of n <= 20 items with bit operations - plus how to tell from the constraints which one is expected.
---

When a "hard" DP question appears, it is very often one of two shapes. The constraints usually give it
away: `n <= 500` on a sequence with merging, splitting or bursting suggests **interval DP** in `O(n^3)`;
`n <= 16..20` with "visit all", "assign each", "use every" suggests **bitmask DP** in `O(2^n * n)` or
`O(2^n * n^2)`.

## Interval DP

State: `dp[l][r]` = the best answer for the sub-array `a[l..r]`. Transition: try every **split point**
`k` in the range and combine two smaller intervals plus the cost of the operation that joins them.
Because a range depends on strictly shorter ranges, fill by **increasing length**:

```cpp
for (int len = 2; len <= n; ++len)
    for (int l = 0; l + len - 1 < n; ++l) {
        int r = l + len - 1;
        for (int k = l; k < r; ++k)
            dp[l][r] = std::min(dp[l][r], dp[l][k] + dp[k + 1][r] + cost(l, k, r));
    }
```

A canonical example: adjacent piles of stones are merged two at a time, and merging costs the total size of
the two piles. The **last** merge joins `a[l..k]` and `a[k+1..r]` and always costs `sum(l..r)`,
whichever `k`:

```cpp run
#include <algorithm>
#include <climits>
#include <iostream>
#include <vector>

int main() {
    std::vector<long long> a{4, 1, 2, 7, 3};
    int n = static_cast<int>(a.size());
    std::vector<long long> prefix(n + 1, 0);
    for (int i = 0; i < n; ++i) prefix[i + 1] = prefix[i] + a[i];
    std::vector<std::vector<long long>> dp(n, std::vector<long long>(n, 0));
    for (int len = 2; len <= n; ++len)
        for (int l = 0; l + len - 1 < n; ++l) {
            int r = l + len - 1;
            dp[l][r] = LLONG_MAX;
            for (int k = l; k < r; ++k)
                dp[l][r] = std::min(dp[l][r], dp[l][k] + dp[k + 1][r] + prefix[r + 1] - prefix[l]);
        }
    std::cout << "minimum merge cost " << dp[0][n - 1] << '\n';
}
```

```output
minimum merge cost 37
```

### The "last action" trick

The hard part of interval DP is choosing **what `k` means**. In "burst balloons" (bursting balloon `i`
earns `left * a[i] * right` where `left`/`right` are its current neighbours), splitting on the **first**
balloon burst does not work: after bursting it, the two sides become neighbours and are no longer
independent. Splitting on the **last** balloon burst in `(l, r)` does work: while everything else in the
range is being burst, `l` and `r` are still standing, so both sides are independent subproblems with known
borders. When the obvious split creates interactions, flip it to "what happens last". Interviewers use
this exact question to see whether you find that flip.

## Bitmask DP

With `n <= 20` you can afford a state for every **subset**, represented as the bits of an integer: bit `i`
set means item `i` is in the set. The operations you need, which you should be able to write without
thinking:

| Operation | Code |
| --- | --- |
| is `i` in `mask`? | `mask >> i & 1` |
| add `i` | `mask \| (1 << i)` |
| remove `i` | `mask & ~(1 << i)` |
| size of the set | `std::popcount(unsigned(mask))` |
| iterate the submasks of `m` | `for (int s = m; s; s = (s - 1) & m)` |
| full set | `(1 << n) - 1` |

The typical state is `dp[mask]` ("the best way to have handled exactly the items in `mask`") or
`dp[mask][last]` when the order matters (shortest Hamiltonian path: which nodes are visited, and where we
are now). Here is assignment: `n` workers, `n` jobs, `cost[w][j]`; worker number `popcount(mask)` takes the
next job, so `mask` alone (which jobs are taken) is enough state:

```cpp run
#include <algorithm>
#include <bit>
#include <climits>
#include <iostream>
#include <vector>

int main() {
    std::vector<std::vector<int>> cost{{9, 2, 7, 8}, {6, 4, 3, 7}, {5, 8, 1, 8}, {7, 6, 9, 4}};
    int n = static_cast<int>(cost.size());
    std::vector<int> dp(1 << n, INT_MAX);
    dp[0] = 0;
    for (int mask = 0; mask < (1 << n); ++mask) {
        if (dp[mask] == INT_MAX) continue;
        int worker = std::popcount(static_cast<unsigned>(mask));
        if (worker == n) continue;
        for (int job = 0; job < n; ++job)
            if (!(mask >> job & 1))
                dp[mask | 1 << job] = std::min(dp[mask | 1 << job], dp[mask] + cost[worker][job]);
    }
    std::cout << "minimum assignment cost " << dp[(1 << n) - 1] << '\n';
}
```

```output
minimum assignment cost 13
```

That is `O(2^n * n)` instead of the `O(n!)` brute force: `2^20 * 20` is about 20 million steps, fine;
`20!` is not. Saying that comparison out loud justifies the approach.

> **Pitfall:** `1 << n` is an `int`; for `n >= 31` it overflows. Bitmask DP never gets near that, but if
> you use masks for other things, write `1ULL << i`.

:::quiz
Which loop order is correct for `dp[l][r]` that depends on `dp[l][k]` and `dp[k+1][r]` for `l <= k < r`?

- [ ] `for l in 0..n-1: for r in l..n-1`
- [x] `for len in 1..n: for l: r = l + len - 1`
- [ ] `for r in 0..n-1: for l in 0..r`
- [ ] Any order works with memoization, so any order works with tabulation

Increasing length guarantees both halves (strictly shorter) are already final. Plain `l` increasing would
read `dp[k+1][r]` before row `k+1` is computed. (`r` increasing with `l` **decreasing** would also work.)
:::

:::quiz
A problem has `n = 18` items and the natural state is `dp[mask][last]` with an `O(n)` transition. Roughly
how many basic steps is that?

- [ ] About 5 thousand
- [ ] About 300 thousand
- [x] About 85 million
- [ ] About 6 trillion

`2^18 * 18 * 18 = 262144 * 324`, about 85 million: a fraction of a second in C++. The factorial brute
force (`18!`, about `6.4 * 10^15`) is hopeless.
:::

:::exercise Palindrome partitioning with fewest cuts {medium}
Cut a string into pieces so that every piece is a palindrome. Return the minimum number of cuts.

**Input:** one string per line (lowercase, length `<= 2000`).

**Output:** the minimum number of cuts per line.

**Examples:** `aab` needs `1` cut (`aa|b`); `a` needs `0`; `abcba` needs `0`.

Aim for `O(n^2)` time.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string s;
    while (std::cin >> s) std::cout << s.size() - 1 << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string s;
    while (std::cin >> s) {
        int n = static_cast<int>(s.size());
        // pal[l][r]: s[l..r] is a palindrome; filled so pal[l+1][r-1] is known.
        std::vector<std::vector<char>> pal(n, std::vector<char>(n, 0));
        std::vector<int> cuts(n);   // cuts[r] = min cuts for s[0..r]
        for (int r = 0; r < n; ++r) {
            cuts[r] = r;
            for (int l = 0; l <= r; ++l) {
                if (s[l] == s[r] && (r - l < 2 || pal[l + 1][r - 1])) {
                    pal[l][r] = 1;
                    cuts[r] = l == 0 ? 0 : std::min(cuts[r], cuts[l - 1] + 1);
                }
            }
        }
        std::cout << cuts[n - 1] << '\n';
    }
}
```

```hint
Two tables. `pal[l][r]` is a palindrome check in `O(1)` from `pal[l+1][r-1]`. `cuts[r]` = the minimum cuts
for the prefix ending at `r`: if `s[l..r]` is a palindrome, the last piece can be exactly that, costing
`cuts[l-1] + 1` (or 0 if `l == 0`).
```

```hint
Iterating `r` outward and `l` from `0` to `r` makes `pal[l+1][r-1]` available: it belongs to column `r-1`,
which was finished in the previous outer iteration.
```

```stdin
aab
a
abcba
```

```expected
1
0
0
```

```stdin
abcd
aabbaacdc
ababbbabbababa
```

```expected hidden
3
1
3
```
:::

:::exercise Partition into k equal-sum subsets {medium}
Can the numbers be split into `k` non-empty groups with equal sums (every number used exactly once)?

**Input:** test cases until end of input: `n k`, then `n` positive integers (`n <= 16`, `k <= n`, values
`<= 10^4`).

**Output:** `yes` or `no` per test case.

**Example:** `4 3 2 3 5 2 1` with `k = 4` gives `yes` (`5`, `1+4`, `2+3`, `2+3`).

Use a bitmask DP, not plain backtracking: the tests include cases where naive search is slow.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n, k;
    while (std::cin >> n >> k) {
        std::vector<int> a(n);
        for (auto& x : a) std::cin >> x;
        std::cout << "no\n";
    }
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int n, k;
    while (std::cin >> n >> k) {
        std::vector<int> a(n);
        long long sum = 0;
        for (auto& x : a) {
            std::cin >> x;
            sum += x;
        }
        if (sum % k != 0) {
            std::cout << "no\n";
            continue;
        }
        int target = static_cast<int>(sum / k);
        // fill[mask] = sum in the current (partially filled) group after using exactly mask,
        // or -1 if mask cannot be used in a valid order.
        std::vector<int> fill(1 << n, -1);
        fill[0] = 0;
        for (int mask = 0; mask < (1 << n); ++mask) {
            if (fill[mask] < 0) continue;
            for (int i = 0; i < n; ++i) {
                if (mask >> i & 1) continue;
                if (fill[mask] + a[i] > target) continue;
                int next = mask | 1 << i;
                if (fill[next] < 0) fill[next] = (fill[mask] + a[i]) % target;
            }
        }
        std::cout << (fill[(1 << n) - 1] == 0 ? "yes" : "no") << '\n';
    }
}
```

```hint
Fill the groups one after another. For a set `mask` of used numbers, the groups before the current one are
full, so the current group's sum is `sum(mask) % target`. A number can be added if it doesn't overflow the
current group.
```

```hint
`dp[mask]` only needs to say whether `mask` is reachable (its partial sum is determined by `mask`). Visit
masks in increasing order: adding a bit always gives a larger number.
```

```stdin
7 4
4 3 2 3 5 2 1
4 3
1 2 3 4
```

```expected
yes
no
```

```stdin
16 4
1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 13
16 8
2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2
5 2
3 3 3 3 6
1 1
7
```

```expected hidden
no
yes
yes
yes
```
:::

:::exercise Burst balloons {hard}
Balloons `0..n-1` have numbers `a_i`. Bursting balloon `i` earns `left * a_i * right`, where `left` and
`right` are the numbers on its **current** neighbours (a missing neighbour counts as `1`). After bursting,
its neighbours become adjacent. Burst all balloons and maximize the total.

**Input:** test cases until end of input: `n`, then `n` integers (`0 <= n <= 300`, `0 <= a_i <= 100`).

**Output:** the maximum total per test case.

**Example:** `3 1 5 8` gives `167`: burst `1` (3*1*5), `5` (3*5*8), `3` (1*3*8), `8` (1*8*1) for
`15 + 120 + 24 + 8`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    while (std::cin >> n) {
        std::vector<long long> a(n);
        for (auto& x : a) std::cin >> x;
        std::cout << 0 << '\n';
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    int n;
    while (std::cin >> n) {
        std::vector<long long> v(n + 2, 1);   // sentinels of value 1 at both ends
        for (int i = 1; i <= n; ++i) std::cin >> v[i];
        int m = n + 2;
        // dp[l][r] = best for bursting everything strictly between l and r
        std::vector<std::vector<long long>> dp(m, std::vector<long long>(m, 0));
        for (int len = 2; len < m; ++len)
            for (int l = 0; l + len < m; ++l) {
                int r = l + len;
                for (int k = l + 1; k < r; ++k)   // k is burst LAST, so l and r are its neighbours
                    dp[l][r] = std::max(dp[l][r], dp[l][k] + dp[k][r] + v[l] * v[k] * v[r]);
            }
        std::cout << dp[0][m - 1] << '\n';
    }
}
```

```hint
Add a balloon with value `1` at each end, and define `dp[l][r]` over the **open** interval: everything
strictly between `l` and `r` gets burst, while `l` and `r` stay.
```

```hint
Choose `k`, the balloon in `(l, r)` that is burst **last**. At that moment its neighbours are exactly `l`
and `r`, and the two sides `(l, k)` and `(k, r)` were independent subproblems:
`dp[l][r] = max over k of dp[l][k] + dp[k][r] + v[l] * v[k] * v[r]`.
```

```stdin
4
3 1 5 8
```

```expected
167
```

```stdin
2
1 5
0
1
7
```

```expected
10
0
7
```

```stdin
5
0 0 0 0 0
6
9 76 64 21 97 60
3
100 100 100
```

```expected hidden
0
1086136
1010100
```
:::
