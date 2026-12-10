---
title: Knapsack, LIS and Two-String DP
summary: The three DP shapes that cover most "medium" rounds - 0/1 and unbounded knapsack with the one-array loop-direction trick, longest increasing subsequence in O(n log n), and the LCS / edit-distance table with its two-row optimization.
---

Three table shapes cover a large share of DP interview questions. Learn to spot each from the wording and
to write it from memory, including the space-optimized form.

## Knapsack: "pick a subset with a budget"

Whenever the statement says "choose some items" and there is a **capacity**, **target sum** or **budget**,
think knapsack. The state is `dp[i][w]`: the best value using the first `i` items with capacity `w`. The
transition is "skip item `i`, or take it":

```text
dp[i][w] = max(dp[i-1][w], dp[i-1][w - weight[i]] + value[i])
```

The space follow-up is the famous one. Row `i` only reads row `i-1`, so one array suffices, **but the
direction of the inner loop decides which problem you solve**:

- **0/1 knapsack** (each item at most once): loop `w` **downwards**. When you read `dp[w - weight]`, it
  still holds the previous row's value, so item `i` can't be counted twice.
- **Unbounded knapsack** (unlimited copies): loop `w` **upwards**. Reading the already-updated
  `dp[w - weight]` is exactly "take item `i` again".

```cpp run
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    std::vector<int> weight{1, 3, 4}, value{15, 20, 30};
    const int cap = 4;
    std::vector<int> once(cap + 1, 0), many(cap + 1, 0);
    for (std::size_t i = 0; i < weight.size(); ++i) {
        for (int w = cap; w >= weight[i]; --w) once[w] = std::max(once[w], once[w - weight[i]] + value[i]);
        for (int w = weight[i]; w <= cap; ++w) many[w] = std::max(many[w], many[w - weight[i]] + value[i]);
    }
    std::cout << "0/1: " << once[cap] << ", unbounded: " << many[cap] << '\n';
}
```

```output
0/1: 35, unbounded: 60
```

Many questions are knapsack in disguise: "partition into two equal-sum halves" (can we reach `sum/2`?),
"assign `+` or `-` to each number to hit a target" (shift the target, then count subsets), "fewest coins"
(unbounded, min instead of max). Say the reduction out loud; that is the insight being tested.

## Longest increasing subsequence

The `O(n^2)` DP (`lis[i] = 1 + max lis[j]` over `j < i` with `a[j] < a[i]`) is what most candidates
write. The follow-up is "can you do better?", and the answer is **patience sorting**: keep `tails[k]` = the
smallest possible tail of an increasing subsequence of length `k + 1`. `tails` is sorted, so each new element
either extends the longest one or replaces the first tail that is `>=` it (found with `lower_bound`):

```cpp run
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    std::vector<int> a{10, 9, 2, 5, 3, 7, 101, 18, 4, 19};
    std::vector<int> tails;
    for (int x : a) {
        auto it = std::lower_bound(tails.begin(), tails.end(), x);   // strictly increasing
        if (it == tails.end()) tails.push_back(x);
        else *it = x;
    }
    std::cout << "LIS length " << tails.size() << "; tails:";
    for (int t : tails) std::cout << ' ' << t;
    std::cout << '\n';
}
```

```output
LIS length 5; tails: 2 3 4 18 19
```

Two things interviewers probe here:

- `tails` is **not** an LIS: here it is `2 3 4 18 19`, but `4` comes after `18` in the input, so it is
  not even a subsequence. Only its **length** is meaningful. To reconstruct an actual LIS, store for each
  element the index of its predecessor (the element in the previous pile) at insertion time.
- For **non-decreasing** subsequences use `upper_bound` instead of `lower_bound`. Mixing these up is the
  most common bug.

## Two strings: LCS and edit distance

"Longest common subsequence", "edit distance", "is `s3` an interleaving of `s1` and `s2`", "minimum
deletions to make two strings equal": all use `dp[i][j]` over **prefixes** `a[0..i)` and `b[0..j)`, with
transitions from the three neighbours `(i-1, j)`, `(i, j-1)` and `(i-1, j-1)`.

```text
edit[i][j] = edit[i-1][j-1]                                   if a[i-1] == b[j-1]
           = 1 + min(edit[i-1][j],      // delete a[i-1]
                     edit[i][j-1],      // insert b[j-1]
                     edit[i-1][j-1])    // replace
```

The space follow-up keeps two rows (or one row plus a saved diagonal, like the square problem in the
previous lesson):

```cpp run
#include <algorithm>
#include <iostream>
#include <numeric>
#include <string>
#include <vector>

int editDistance(const std::string& a, const std::string& b) {
    std::vector<int> prev(b.size() + 1), cur(b.size() + 1);
    std::iota(prev.begin(), prev.end(), 0);           // edit("", b[0..j)) = j inserts
    for (std::size_t i = 1; i <= a.size(); ++i) {
        cur[0] = static_cast<int>(i);                 // delete everything
        for (std::size_t j = 1; j <= b.size(); ++j)
            cur[j] = a[i - 1] == b[j - 1] ? prev[j - 1] : 1 + std::min({prev[j], cur[j - 1], prev[j - 1]});
        std::swap(prev, cur);
    }
    return prev[b.size()];
}

int main() {
    std::cout << editDistance("horse", "ros") << ' ' << editDistance("intention", "execution") << ' '
              << editDistance("", "abc") << '\n';
}
```

```output
3 5 3
```

> **Tip:** If memory must be `O(min(n, m))`, swap the arguments so the shorter string indexes the row.
> Mentioning that unprompted is a cheap way to look senior.

:::quiz
You optimize 0/1 knapsack to one array but write the capacity loop **upwards**
(`for (w = weight[i]; w <= cap; ++w)`). What does the code now compute?

- [ ] The same answer, just slower
- [x] The unbounded knapsack answer (items may be reused)
- [ ] A wrong answer that is always smaller
- [ ] It reads out of bounds

Going upwards, `dp[w - weight[i]]` was already updated in this pass, i.e. it may already include item `i`,
so the item can be taken again.
:::

:::quiz
To find the longest **non-decreasing** subsequence with the `tails` method, which call replaces the
`lower_bound`?

- [ ] `std::lower_bound` with `std::greater<>`
- [x] `std::upper_bound`
- [ ] `std::binary_search`
- [ ] `std::equal_range(...).first`

An equal element must **extend** a run ending in that value, so it should replace the first tail strictly
greater than it: that is `upper_bound`.
:::

:::exercise Target sum {medium}
Put a `+` or `-` in front of each number so that the expression equals `T`. Count the ways.

**Input:** `n T`, then `n` integers (`n <= 100`, each `0 <= a_i <= 1000`, `|T| <= 10^5`).

**Output:** the number of sign assignments, modulo `1000000007`. Zeros count twice (`+0` and `-0` are
different assignments).

**Example:** `1 1 1 1 1` with `T = 3` has 5 ways.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    long long t;
    std::cin >> n >> t;
    std::vector<int> a(n);
    for (auto& x : a) std::cin >> x;
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int n;
    long long t;
    std::cin >> n >> t;
    std::vector<int> a(n);
    long long sum = 0;
    for (auto& x : a) {
        std::cin >> x;
        sum += x;
    }
    // plus - minus = t and plus + minus = sum, so plus = (sum + t) / 2.
    if (t > sum || t < -sum || (sum + t) % 2 != 0) {
        std::cout << 0 << '\n';
        return 0;
    }
    const long long MOD = 1'000'000'007;
    long long target = (sum + t) / 2;
    std::vector<long long> ways(target + 1, 0);
    ways[0] = 1;
    for (int x : a)
        for (long long w = target; w >= x; --w) ways[w] = (ways[w] + ways[w - x]) % MOD;
    std::cout << ways[target] << '\n';
}
```

```hint
Let `P` be the sum of the numbers with `+` and `M` of those with `-`. Then `P - M = T` and `P + M = S`
(the total), so `P = (S + T) / 2`. Count the subsets with sum `P`.
```

```hint
Subset-sum **counting** is 0/1 knapsack with `+` instead of `max`: `ways[w] += ways[w - x]`, with the
capacity loop going downwards. If `S + T` is odd or `|T| > S`, the answer is 0.
```

```stdin
5 3
1 1 1 1 1
```

```expected
5
```

```stdin
3 1
0 0 1
```

```expected
4
```

```stdin
2 5
1 2
```

```expected hidden
0
```

```stdin
4 -2
1 2 3 4
```

```expected hidden
2
```
:::

:::exercise Interleaving strings {medium}
`s3` is an interleaving of `s1` and `s2` if it can be formed by merging the characters of both strings
while keeping each string's own order. For each query decide whether it is.

**Input:** lines `s1 s2 s3`; use `-` for an empty string. Lengths `<= 1000`.

**Output:** `true` or `false` per line.

**Example:** `aabcc dbbca aadbbcbcac` is `true`; `aabcc dbbca aadbbbaccc` is `false`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string a, b, c;
    while (std::cin >> a >> b >> c) std::cout << "false\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

bool interleaves(const std::string& a, const std::string& b, const std::string& c) {
    if (a.size() + b.size() != c.size()) return false;
    // ok[j] = a[0..i) and b[0..j) interleave to c[0..i+j)
    std::vector<char> ok(b.size() + 1, 0);
    for (std::size_t i = 0; i <= a.size(); ++i)
        for (std::size_t j = 0; j <= b.size(); ++j) {
            if (i == 0 && j == 0) ok[j] = 1;
            else {
                bool fromA = i > 0 && ok[j] && a[i - 1] == c[i + j - 1];
                bool fromB = j > 0 && ok[j - 1] && b[j - 1] == c[i + j - 1];
                ok[j] = fromA || fromB;
            }
        }
    return ok[b.size()];
}

int main() {
    std::string a, b, c;
    while (std::cin >> a >> b >> c) {
        auto clean = [](std::string& s) { if (s == "-") s.clear(); };
        clean(a);
        clean(b);
        clean(c);
        std::cout << (interleaves(a, b, c) ? "true" : "false") << '\n';
    }
}
```

```hint
State: `ok[i][j]` = the first `i` characters of `s1` and the first `j` of `s2` can form the first `i + j`
characters of `s3`. The last character of that prefix came either from `s1` or from `s2`.
```

```hint
A greedy "take from `s1` whenever it matches" fails on `aab`, `axy`, `aaxaby`: both strings start with
`a`, and only one choice works. That is why this needs DP.
```

```stdin
aabcc dbbca aadbbcbcac
aabcc dbbca aadbbbaccc
- - -
- abc abc
```

```expected
true
false
true
true
```

```stdin
aab axy aaxaby
abc def abdecf
abc def abcdefg
a - b
```

```expected hidden
true
true
false
false
```
:::

:::exercise Number of longest increasing subsequences {hard}
Return the length of the longest **strictly** increasing subsequence and how many distinct index sequences
achieve it.

**Input:** either `n` followed by `n` integers, or `gen n seed`, which generates
`a_i = splitmix64(state) % 1000` for `i = 0..n-1` (state starts at `seed`; the standard splitmix64 below).
`n <= 3000`.

```cpp
std::uint64_t splitmix64(std::uint64_t& x) {
    std::uint64_t z = (x += 0x9E3779B97F4A7C15ULL);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
}
```

**Output:** `length L, count C` where `C` is taken modulo `1000000007`.

**Example:** `1 3 5 4 7` gives `length 4, count 2` (`1 3 5 7` and `1 3 4 7`). `2 2 2 2 2` gives
`length 1, count 5`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string first;
    std::cin >> first;
    std::cout << "length 0, count 0\n";
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& x) {
    std::uint64_t z = (x += 0x9E3779B97F4A7C15ULL);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
}

int main() {
    std::string first;
    std::cin >> first;
    std::vector<long long> a;
    if (first == "gen") {
        std::size_t n;
        std::uint64_t seed;
        std::cin >> n >> seed;
        for (std::size_t i = 0; i < n; ++i) a.push_back(static_cast<long long>(splitmix64(seed) % 1000));
    } else {
        a.resize(std::stoul(first));
        for (auto& x : a) std::cin >> x;
    }
    const long long MOD = 1'000'000'007;
    std::size_t n = a.size();
    std::vector<int> len(n, 1);
    std::vector<long long> cnt(n, 1);
    int best = 0;
    for (std::size_t i = 0; i < n; ++i) {
        for (std::size_t j = 0; j < i; ++j) {
            if (a[j] >= a[i]) continue;
            if (len[j] + 1 > len[i]) {
                len[i] = len[j] + 1;
                cnt[i] = cnt[j];
            } else if (len[j] + 1 == len[i]) {
                cnt[i] = (cnt[i] + cnt[j]) % MOD;
            }
        }
        if (len[i] > best) best = len[i];
    }
    long long total = 0;
    for (std::size_t i = 0; i < n; ++i)
        if (len[i] == best) total = (total + cnt[i]) % MOD;
    std::cout << "length " << best << ", count " << total << '\n';
}
```

```hint
Extend the `O(n^2)` LIS with a second array: `cnt[i]` = number of longest increasing subsequences that
**end at** `i`. When a predecessor `j` gives a strictly longer length, reset `cnt[i] = cnt[j]`; when it
ties, add `cnt[j]`.
```

```hint
The answer sums `cnt[i]` over every `i` whose `len[i]` equals the overall maximum. For an empty input the
length is 0 and the count is 0.
```

```stdin
5
1 3 5 4 7
```

```expected
length 4, count 2
```

```stdin
5
2 2 2 2 2
```

```expected
length 1, count 5
```

```stdin
0
```

```expected hidden
length 0, count 0
```

```stdin
gen 3000 42
```

```expected hidden
length 101, count 368422225
```
:::
