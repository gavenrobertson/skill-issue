---
title: Recognizing DP and the Three Rewrites
summary: The wording that signals dynamic programming, how to state a DP out loud in an interview, and the memoization to tabulation to O(1)-space progression on 1D and grid problems.
---

Most interviewers do not say "use dynamic programming". They describe a problem, wait, and watch whether
you recognize it. This module is about that recognition and about the **script** a strong candidate follows
once they have. For the theory and many more classic problems, the Algorithms track's
Dynamic Programming module goes deeper; here the focus is what to say and
write in 45 minutes.

## The signals

Read the question for these shapes:

| Wording | Usually means |
| --- | --- |
| "**how many ways** ..." | counting DP (sum over choices) |
| "**minimum cost / maximum profit** ..." | optimization DP (min/max over choices) |
| "**can we** / is it possible ..." | boolean DP (OR over choices) |
| "longest / shortest **subsequence**" | sequence DP over prefixes |
| "you **cannot pick adjacent** ...", "**at most k** ..." | extra state dimension |
| input size `n <= 20` with "choose a subset" | bitmask DP |
| input size `n <= 500` on a sequence with "merge / burst / split" | interval DP, `O(n^3)` |

And the decisive test: **if you write the brute-force recursion, do the same arguments come up again
and again?** If yes, it is DP. If each choice is made once and never revisited (always take the earliest
deadline, always take the largest coin that fits *for this coin system*) it may be greedy, which needs a
proof (lesson 4).

## Say the DP before you code it

Interviewers grade the reasoning as much as the code. State these four things, in this order, before
writing a loop:

1. **State:** "`dp[i]` is the best answer for the first `i` houses." Write the meaning in words.
2. **Transition:** "for house `i` I either skip it, `dp[i-1]`, or rob it, `dp[i-2] + a[i]`."
3. **Base cases:** "`dp[0] = 0`, `dp[1] = a[0]`."
4. **Answer and order:** "the answer is `dp[n]`, and I fill `i` increasing because `dp[i]` needs
   smaller indices."

Then the complexity: **states x transition cost**. Here `n` states, `O(1)` each: `O(n)` time.

## The three rewrites

The expected progression on a whiteboard is: recursion with memoization (closest to the definition, easy to
get right), then tabulation (no recursion depth, faster), then **space optimization** (the follow-up
interviewers almost always ask: "can you do it in O(1) memory?"). Here is all three for House Robber:
"adjacent houses can't both be robbed; maximize the loot".

```cpp run
#include <algorithm>
#include <functional>
#include <iostream>
#include <vector>

// 1. Top-down: the recursion, plus a cache.
long long robMemo(const std::vector<int>& a) {
    std::vector<long long> memo(a.size() + 1, -1);
    std::function<long long(std::size_t)> best = [&](std::size_t i) -> long long {  // best of first i
        if (i == 0) return 0;
        if (i == 1) return a[0];
        if (memo[i] != -1) return memo[i];
        return memo[i] = std::max(best(i - 1), best(i - 2) + a[i - 1]);
    };
    return best(a.size());
}

// 2. Bottom-up: same state, explicit order.
long long robTable(const std::vector<int>& a) {
    std::vector<long long> dp(a.size() + 1, 0);
    if (!a.empty()) dp[1] = a[0];
    for (std::size_t i = 2; i <= a.size(); ++i) dp[i] = std::max(dp[i - 1], dp[i - 2] + a[i - 1]);
    return dp[a.size()];
}

// 3. O(1) space: dp[i] only reads dp[i-1] and dp[i-2].
long long robRolling(const std::vector<int>& a) {
    long long prev2 = 0, prev1 = 0;      // dp[i-2], dp[i-1]
    for (int x : a) {
        long long cur = std::max(prev1, prev2 + x);
        prev2 = prev1;
        prev1 = cur;
    }
    return prev1;
}

int main() {
    std::vector<int> houses{2, 7, 9, 3, 1};
    std::cout << robMemo(houses) << ' ' << robTable(houses) << ' ' << robRolling(houses) << '\n';
}
```

```output
12 12 12
```

Notice how the rolling version falls out mechanically: look at which earlier cells the transition reads,
keep only those, and update them in the right order. The same trick applies to any DP whose row `i`
depends on a constant number of previous rows.

> **Tip:** `std::function` for a recursive lambda is fine in an interview and easy to read. If asked about
> its cost: it type-erases and may allocate; a templated lambda taking itself (`auto self`) or C++23
> "deducing this" avoids that.

## Grid DP and the rolling row

"Count paths from the top-left to the bottom-right moving only right or down" is the canonical 2D DP:
`dp[r][c] = dp[r-1][c] + dp[r][c-1]`. The space follow-up: a cell needs the cell **above** (the previous
row, same column) and the cell to the **left** (this row, already updated). One 1D array holds both if you
sweep columns left to right:

```cpp run
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> grid{
        "....",
        ".#..",
        "...#",
        "#...",
    };
    std::size_t cols = grid[0].size();
    std::vector<long long> row(cols, 0);     // row[c] = paths to (r, c)
    row[0] = 1;
    for (const std::string& line : grid) {
        for (std::size_t c = 0; c < cols; ++c) {
            if (line[c] == '#') row[c] = 0;            // blocked: no paths through here
            else if (c > 0) row[c] += row[c - 1];      // row[c] still holds "above"
        }
    }
    std::cout << "paths: " << row[cols - 1] << '\n';
}
```

```output
paths: 3
```

`row[c] += row[c - 1]` reads like the 2D formula once you know what each slot holds at that moment: before
the update, `row[c]` is the value from the row above; `row[c - 1]` was already updated this row. Explaining
that sentence clearly is exactly what the interviewer is listening for.

## Counting versus optimizing: the same skeleton

"Coin change" comes in two interview versions that differ only in the combining operator:

```cpp
// fewest coins to make amount: min over the last coin used
for (int a = 1; a <= amount; ++a)
    for (int c : coins)
        if (c <= a && best[a - c] != INF) best[a] = std::min(best[a], best[a - c] + 1);

// number of combinations: coins in the OUTER loop, so each multiset is counted once
for (int c : coins)
    for (int a = c; a <= amount; ++a) ways[a] += ways[a - c];
```

Swapping the loops in the counting version counts **ordered sequences** (1+2 and 2+1 separately), a
classic trick question.

:::quiz
`ways[0] = 1`, coins `{1, 2}`, amount `3`. With the **amount** loop outside and the coin loop inside
(`for a: for c: ways[a] += ways[a-c]`), what is `ways[3]`?

- [ ] 2
- [x] 3
- [ ] 4

With amounts outside, every order is counted: 1+1+1, 1+2, 2+1. That is 3 sequences, while the number of
combinations (coins outside) is 2.
:::

:::quiz
Which problem statement is **least** likely to need DP?

- [ ] "Return the number of ways to decode a digit string where 1-26 map to letters."
- [ ] "Can the string be segmented into words from the dictionary?"
- [x] "Return the maximum number of non-overlapping meetings you can attend."
- [ ] "Return the minimum number of edits to turn word A into word B."

Maximum non-overlapping intervals has a provable greedy (sort by end time, take whatever fits). The others
revisit the same suffixes or prefixes many times.
:::

:::exercise House robber in a circle {easy}
The houses are arranged in a **circle**: the first and last houses are adjacent too. Return the maximum
amount you can rob without robbing two adjacent houses.

**Input:** `n`, then `n` non-negative integers (`1 <= n <= 10^5`, values `<= 10^4`).

**Output:** the maximum loot.

**Examples:** `2 3 2` gives `3` (you cannot take both 2s). `1 2 3 1` gives `4`.

Use O(1) extra memory, as the interviewer will ask for it.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    // the linear version ignores the circle; fix it
    long long prev2 = 0, prev1 = 0;
    for (long long x : a) {
        long long cur = std::max(prev1, prev2 + x);
        prev2 = prev1;
        prev1 = cur;
    }
    std::cout << prev1 << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

long long robLine(const std::vector<long long>& a, std::size_t from, std::size_t to) {  // [from, to)
    long long prev2 = 0, prev1 = 0;
    for (std::size_t i = from; i < to; ++i) {
        long long cur = std::max(prev1, prev2 + a[i]);
        prev2 = prev1;
        prev1 = cur;
    }
    return prev1;
}

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    if (n == 1) {
        std::cout << a[0] << '\n';
        return 0;
    }
    // Either the first house is not robbed, or the last one is not.
    std::cout << std::max(robLine(a, 0, n - 1), robLine(a, 1, n)) << '\n';
}
```

```hint
In any valid choice, house `0` or house `n-1` is skipped. So the answer is the better of the linear
problem on `[0, n-2]` and the linear problem on `[1, n-1]`.
```

```hint
Watch `n == 1`: both ranges would be empty, but the single house can be robbed.
```

```stdin
3
2 3 2
```

```expected
3
```

```stdin
4
1 2 3 1
```

```expected
4
```

```stdin
1
7
```

```expected hidden
7
```

```stdin
6
5 1 1 5 1 5
```

```expected hidden
11
```
:::

:::exercise Word break {medium}
Given a dictionary and a string, decide whether the string can be split into a sequence of dictionary
words (words may be reused). If it can, also print the split that uses the **fewest words**; if several do,
print the one whose list of words is lexicographically smallest when compared word by word.

**Input:** `k`, then `k` dictionary words, then queries, one string per line until end of input. All
strings are lowercase, length `<= 300`, `k <= 1000`.

**Output:** per query, `yes: w1 w2 ...` or `no`.

**Example:** dictionary `apple pen applepen pine pineapple cats dog sand and cat`; `pineapplepenapple`
prints `yes: pine applepen apple` (3 words; `pineapple pen apple` is also 3 words but `pine` <
`pineapple`).

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int k;
    std::cin >> k;
    std::vector<std::string> dict(k);
    for (auto& w : dict) std::cin >> w;
    std::string s;
    while (std::cin >> s) std::cout << "no\n";
}
```

```cpp solution
#include <iostream>
#include <set>
#include <string>
#include <vector>

int main() {
    int k;
    std::cin >> k;
    std::set<std::string> dict;
    std::size_t maxLen = 0;
    for (int i = 0; i < k; ++i) {
        std::string w;
        std::cin >> w;
        dict.insert(w);
        maxLen = std::max(maxLen, w.size());
    }
    std::string s;
    while (std::cin >> s) {
        std::size_t n = s.size();
        const int INF = 1 << 29;
        // best[i] = fewest words to split the suffix s[i..]; INF if impossible
        std::vector<int> best(n + 1, INF);
        best[n] = 0;
        for (std::size_t i = n; i-- > 0;)
            for (std::size_t len = 1; len <= maxLen && i + len <= n; ++len)
                if (best[i + len] + 1 < best[i] && dict.count(s.substr(i, len))) best[i] = best[i + len] + 1;
        if (best[0] >= INF) {
            std::cout << "no\n";
            continue;
        }
        // Walk forward choosing the smallest word that keeps the count optimal.
        std::cout << "yes:";
        std::size_t i = 0;
        while (i < n) {
            std::string pick;
            for (std::size_t len = 1; len <= maxLen && i + len <= n; ++len) {
                std::string w = s.substr(i, len);
                if (best[i + len] == best[i] - 1 && dict.count(w) && (pick.empty() || w < pick)) pick = w;
            }
            std::cout << ' ' << pick;
            i += pick.size();
        }
        std::cout << '\n';
    }
}
```

```hint
The "can we" version: `ok[i]` = the suffix starting at `i` can be segmented. The "fewest words" version
replaces OR with min: `best[i] = 1 + min(best[i + len])` over dictionary words `s[i, i+len)`.
```

```hint
Computing the DP over **suffixes** makes reconstruction easy: from position `i`, any word `w` with
`best[i + |w|] == best[i] - 1` stays optimal, so greedily take the lexicographically smallest such word.
Comparing full word lists lexicographically is decided by the first word that differs, so the greedy is
exact.
```

```stdin
10
apple pen applepen pine pineapple cats dog sand and cat
pineapplepenapple
catsandog
catsanddog
applepenapple
```

```expected
yes: pine applepen apple
no
yes: cat sand dog
yes: applepen apple
```

```stdin
3
a aa aaa
aaaaaaa
b
aaab
```

```expected hidden
yes: a aaa aaa
no
no
```
:::

:::exercise Largest square of ones {medium}
Given a binary matrix, find the side of the largest all-`1` square, and the number of all-`1` squares of
any size (a 2x2 block of ones contains five: four 1x1 and one 2x2).

**Input:** `R C`, then `R` lines of `C` characters `0`/`1` (`R, C <= 1000`).

**Output:** `side S, squares N`.

Use `O(C)` extra memory.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int r, c;
    std::cin >> r >> c;
    std::string line;
    for (int i = 0; i < r; ++i) std::cin >> line;
    std::cout << "side 0, squares 0\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int r, c;
    std::cin >> r >> c;
    // dp[j] = side of the largest square whose bottom-right corner is (row, j)
    std::vector<int> dp(c + 1, 0);
    int best = 0;
    long long count = 0;
    for (int i = 0; i < r; ++i) {
        std::string line;
        std::cin >> line;
        int diag = 0;                       // dp value of (row-1, j-1) before it was overwritten
        for (int j = 1; j <= c; ++j) {
            int above = dp[j];
            if (line[j - 1] == '1') dp[j] = 1 + std::min({above, dp[j - 1], diag});
            else dp[j] = 0;
            diag = above;
            best = std::max(best, dp[j]);
            count += dp[j];                  // a corner with side s ends s squares
        }
    }
    std::cout << "side " << best << ", squares " << count << '\n';
}
```

```hint
`dp[r][c] = 1 + min(up, left, up-left)` when the cell is `1`. A square of side `s` ending at a cell means
squares of sides `1..s` also end there, so the total count is the sum of all `dp` values.
```

```hint
With one row array you lose the up-left value when you overwrite `dp[j-1]`; save the old `dp[j]` in a
variable before writing it, and it becomes the "diagonal" of the next column.
```

```stdin
4 5
10100
10111
11111
10010
```

```expected
side 2, squares 15
```

```stdin
3 3
111
111
111
```

```expected
side 3, squares 14
```

```stdin
2 3
000
000
```

```expected hidden
side 0, squares 0
```
:::
