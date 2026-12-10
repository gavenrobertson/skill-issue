---
title: "Arrays, Strings & Hashing: Challenges"
summary: A timed phone-screen-style round - counting subarrays with sums in a range, the fewest swaps to group ones in a circle, the best two non-overlapping windows, and the longest substring in which every letter appears at least k times.
---

This round simulates **two back-to-back phone screens: 60 minutes for four problems**, about 15 minutes
each. For each one, say (or write down) the pattern you recognize before coding, and the signal in the
statement that told you. Every problem has a hidden test at the maximum size, where only the intended
complexity survives. After solving, prepare an answer to the **Follow-up**.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
std::vector<int> a = {2, -3, 4};
int m = 3, count = 0;
long long prefix = 0;
std::vector<int> seen(m, 0);
seen[0] = 1;
for (int x : a) {
    prefix += x;
    count += seen[((prefix % m) + m) % m]++;
}
std::cout << count;
```

- [ ] `0`
- [ ] `1`
- [x] `2`
- [ ] It reads out of bounds

The prefix sums are `2, -1, 3`, with normalized remainders `2, 2, 0`. The second `2` matches the first
(the subarray `[-3]`), and the final `0` matches the empty prefix (the whole array, sum `3`). Without the
`+ m` normalization, `-1 % 3` would be `-1`: a negative index.
:::

:::quiz
`s = "abcabcbb"`. A variable window keeps the longest substring with **no repeated character**. Which
substring does it report first as the longest?

- [x] `abc`
- [ ] `bca`
- [ ] `cab`
- [ ] `cb`

The first window of length 3 is `abc` (indices 0-2). Later windows `bca`, `cab` and `abc` have the same
length, so an implementation that updates only on a strictly longer window keeps `abc`.
:::

## Problems

:::exercise Subarray sums in a range {hard}
Count the contiguous subarrays of a **non-negative** array whose sum lies in `[L, R]`.

**Input:** either `n L R` followed by `n` integers, or `gen n M L R seed`, in which case
`a[i] = next() % (M + 1)` for `i = 0..n-1` with the track's splitmix64 `next()`.
`1 ≤ n ≤ 2·10⁵`, `0 ≤ a[i] ≤ 10⁹`, `0 ≤ L ≤ R ≤ 10¹⁸`.

**Output:** the number of pairs `i ≤ j` with `L ≤ a[i] + ... + a[j] ≤ R`.

**Example:** `5 3 6` / `1 2 3 4 5` prints `6`: `[1,2]`, `[3]`, `[1,2,3]`, `[4]`, `[2,3]`, `[5]`.

Enumerating subarrays is `O(n²)` and times out on the hidden `gen` test with `n = 2·10⁵`. The count itself
can reach 2·10¹⁰.

**Follow-up:** What if values can be negative? (The window breaks: count pairs of prefix sums
`P[l] ∈ [P[r] - R, P[r] - L]` with merge sort or a Fenwick tree over compressed values, `O(n log n)`.)

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    // parse either "n L R" + values or "gen n M L R seed"
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

// Number of subarrays with sum <= limit (values are non-negative); limit < 0 gives 0.
long long atMost(const std::vector<long long>& a, long long limit) {
    if (limit < 0) return 0;
    long long count = 0, sum = 0;
    for (int right = 0, left = 0; right < static_cast<int>(a.size()); ++right) {
        sum += a[right];
        while (sum > limit) sum -= a[left++];
        count += right - left + 1;            // every subarray ending at right, starting in [left, right]
    }
    return count;
}

int main() {
    std::string first;
    std::cin >> first;
    std::vector<long long> a;
    long long L, R;
    if (first == "gen") {
        long long n, M;
        std::uint64_t state;
        std::cin >> n >> M >> L >> R >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (long long i = 0; i < n; ++i) a.push_back(static_cast<long long>(next() % static_cast<std::uint64_t>(M + 1)));
    } else {
        a.resize(std::stoi(first));
        std::cin >> L >> R;
        for (auto& x : a) std::cin >> x;
    }
    std::cout << atMost(a, R) - atMost(a, L - 1) << '\n';
}
```

```hint
"Sum in `[L, R]`" = "sum `≤ R`" minus "sum `≤ L - 1`". Counting subarrays with sum at most a limit is a
variable window when values are non-negative.
```

```hint
With the window `[left, right]` as long as possible for each `right`, all `right - left + 1` subarrays that
end at `right` and start inside the window qualify.
```

```stdin
5 3 6
1 2 3 4 5
```

```expected
6
```

```stdin
4 0 0
0 0 1 0
```

```expected
4
```

```stdin
3 100 200
1 2 3
```

```expected hidden
0
```

```stdin
6 5 5
5 0 0 5 0 5
```

```expected hidden
11
```

```stdin
gen 200000 1000 100000 1000000 3
```

```expected hidden
358321321
```

```stdin
gen 200000 1000000000 0 1000000000000000000 4
```

```expected hidden
20000100000
```
:::

:::exercise Group the ones {hard}
A **circular** binary array has `n` cells. One swap exchanges the values of any two cells (not necessarily
adjacent). What is the minimum number of swaps needed so that all the `1`s form one contiguous block
(contiguous around the circle)?

**Input:** either `n` followed by `n` values (`0` or `1`), or `gen n P seed`, in which case
`a[i] = (next() % 100 < P) ? 1 : 0` for `i = 0..n-1` with the track's splitmix64 `next()`.
`1 ≤ n ≤ 2·10⁵`, `0 ≤ P ≤ 100`.

**Output:** the minimum number of swaps.

**Examples:** `0 1 0 1 1 0 0` prints `1`; `0 1 1 1 0 0 1 1 0` prints `2`; `1 1 0 0 1` prints `0` (the block
wraps around).

Trying every target block and counting its zeros from scratch is `O(n²)` and times out on the hidden `gen`
tests with `n = 2·10⁵`.

**Follow-up:** Now a swap may only exchange **adjacent** cells, and the array is not circular. (The block's
optimal position is anchored at the median one: a different pattern entirely.)

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    std::vector<int> a;
    if (first == "gen") {
        long long n, P;
        std::uint64_t state;
        std::cin >> n >> P >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (long long i = 0; i < n; ++i) a.push_back(static_cast<long long>(next() % 100) < P ? 1 : 0);
    } else {
        a.resize(std::stoi(first));
        for (auto& x : a) std::cin >> x;
    }
    int n = static_cast<int>(a.size());
    int k = 0;
    for (int x : a) k += x;
    if (k == 0) {
        std::cout << 0 << '\n';
        return 0;
    }
    // Fixed window of length k over the circle: index i % n.
    int ones = 0, best = 0;
    for (int i = 0; i < n + k - 1; ++i) {
        ones += a[i % n];
        if (i >= k) ones -= a[(i - k) % n];
        if (i >= k - 1) best = std::max(best, ones);
    }
    std::cout << k - best << '\n';
}
```

```hint
If there are `k` ones, the final block is some window of length `k`. The swaps needed for a window are the
zeros inside it (each swaps with a one outside). So: the fixed window of length `k` with the most ones.
```

```hint
For a circular array, slide over indices `0 .. n + k - 2` and read `a[i % n]`, or conceptually concatenate
the array with itself.
```

```stdin
7
0 1 0 1 1 0 0
```

```expected
1
```

```stdin
9
0 1 1 1 0 0 1 1 0
```

```expected
2
```

```stdin
5
1 1 0 0 1
```

```expected
0
```

```stdin
4
0 0 0 0
```

```expected hidden
0
```

```stdin
3
1 1 1
```

```expected hidden
0
```

```stdin
gen 200000 50 8
```

```expected hidden
49841
```

```stdin
gen 200000 3 9
```

```expected hidden
5804
```
:::

:::exercise Two non-overlapping windows {hard}
Choose two **non-overlapping** contiguous subarrays, one of length exactly `A` and one of length exactly
`B` (in either order), to maximize the sum of their elements.

**Input:** either `n A B` followed by `n` integers, or `gen n A B seed`, in which case
`a[i] = next() % 2000000001 - 1000000000` (signed 64-bit, after the remainder) for `i = 0..n-1` with the
track's splitmix64 `next()`. `1 ≤ A, B`, `A + B ≤ n ≤ 2·10⁵`, `|a[i]| ≤ 10⁹`.

**Output:** the maximum total.

**Examples:** `9 1 2` / `0 6 5 2 2 5 1 9 4` prints `20` (`[9]` and `[6, 5]`); `5 2 2` / `-1 -2 -3 -4 -5`
prints `-10`.

Trying every pair of windows is `O(n²)` and times out on the hidden `gen` test with `n = 2·10⁵`. The total
can reach 2·10¹⁴.

**Follow-up:** Three non-overlapping windows of the same length `k`, returning the lexicographically
smallest start indices (LeetCode's "Maximum Sum of 3 Non-Overlapping Subarrays").

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string first;
    std::cin >> first;
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <algorithm>
#include <climits>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

// Best total with an A-window entirely before a B-window.
long long bestOrdered(const std::vector<long long>& P, int A, int B) {
    int n = static_cast<int>(P.size()) - 1;
    long long bestA = LLONG_MIN, best = LLONG_MIN;
    for (int end = A + B; end <= n; ++end) {               // the B-window is [end - B, end)
        bestA = std::max(bestA, P[end - B] - P[end - B - A]);  // best A-window ending by end - B
        best = std::max(best, bestA + P[end] - P[end - B]);
    }
    return best;
}

int main() {
    std::string first;
    std::cin >> first;
    std::vector<long long> a;
    int A, B;
    if (first == "gen") {
        long long n;
        std::uint64_t state;
        std::cin >> n >> A >> B >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (long long i = 0; i < n; ++i) a.push_back(static_cast<long long>(next() % 2000000001ULL) - 1000000000LL);
    } else {
        a.resize(std::stoi(first));
        std::cin >> A >> B;
        for (auto& x : a) std::cin >> x;
    }
    std::vector<long long> P(a.size() + 1, 0);
    for (std::size_t i = 0; i < a.size(); ++i) P[i + 1] = P[i] + a[i];
    std::cout << std::max(bestOrdered(P, A, B), bestOrdered(P, B, A)) << '\n';
}
```

```hint
Handle the two orders separately (A before B, then B before A) and take the larger. For "A before B",
scan the position of the B-window from left to right while keeping the best A-window that ends before it.
```

```hint
Prefix sums give each window's sum in `O(1)`. Initialize maxima with `LLONG_MIN`, not `0`: every window
can be negative.
```

```stdin
9 1 2
0 6 5 2 2 5 1 9 4
```

```expected
20
```

```stdin
5 2 2
-1 -2 -3 -4 -5
```

```expected
-10
```

```stdin
2 1 1
1000000000 -1000000000
```

```expected hidden
0
```

```stdin
10 3 2
3 8 1 3 2 1 8 9 0 2
```

```expected hidden
29
```

```stdin
gen 200000 1000 37 21
```

```expected hidden
77203180630
```
:::

:::exercise Every letter at least k times {hard}
Find the length of the longest substring in which **every letter that occurs** occurs at least `k` times.

**Input:** either `k s` (a lowercase string), or `gen n A R k seed`, in which case the string is built
from runs of equal letters with the track's splitmix64 `next()` (early letters are more common):

```cpp
while (s.size() < n) {
    std::uint64_t x = next() % A, y = next() % A;   // in this order
    char c = 'a' + std::min(x, y);
    long long r = next() % R + 1;
    s.append(std::min(r, n - s.size()), c);          // the last run is cut at length n
}
```

`1 ≤ |s| ≤ 2·10⁵`, `1 ≤ A ≤ 26`, `1 ≤ R ≤ 1000`, `1 ≤ k ≤ 2·10⁵`.

**Output:** the maximum length (`0` if no non-empty substring qualifies).

**Examples:** `3 aaabb` prints `3` (`"aaa"`); `2 ababbc` prints `5` (`"ababb"`).

The condition is **not** monotone (adding a letter can make an invalid window valid), so a plain sliding
window doesn't work, and checking all substrings is `O(n²)`: it times out on the hidden `gen` tests with
`n = 2·10⁵`. The trick: run a separate window for each `u = 1..26`, requiring the window to contain
**exactly `u` distinct letters**. With `u` fixed, the window is monotone again. `O(26 · n)`.

**Follow-up:** The divide-and-conquer solution splits at any letter that occurs fewer than `k` times in the
whole string. What is its worst-case complexity, and which input triggers it?

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string first;
    std::cin >> first;
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string first, s;
    long long k;
    std::cin >> first;
    if (first == "gen") {
        long long n, A, R;
        std::uint64_t state;
        std::cin >> n >> A >> R >> k >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        while (static_cast<long long>(s.size()) < n) {
            std::uint64_t x = next() % static_cast<std::uint64_t>(A), y = next() % static_cast<std::uint64_t>(A);
            char c = static_cast<char>('a' + std::min(x, y));
            long long r = static_cast<long long>(next() % static_cast<std::uint64_t>(R)) + 1;
            s.append(static_cast<std::size_t>(std::min(r, n - static_cast<long long>(s.size()))), c);
        }
    } else {
        k = std::stoll(first);
        std::cin >> s;
    }
    int n = static_cast<int>(s.size()), best = 0;
    for (int u = 1; u <= 26; ++u) {
        int count[26] = {};
        int distinct = 0, atLeastK = 0;
        for (int right = 0, left = 0; right < n; ++right) {
            int c = s[right] - 'a';
            if (count[c]++ == 0) ++distinct;
            if (count[c] == k) ++atLeastK;
            while (distinct > u) {
                int d = s[left++] - 'a';
                if (count[d] == k) --atLeastK;
                if (--count[d] == 0) --distinct;
            }
            if (distinct == u && atLeastK == u) best = std::max(best, right - left + 1);
        }
    }
    std::cout << best << '\n';
}
```

```hint
For a fixed number `u` of distinct letters, keep the longest window with at most `u` distinct letters, and
also track how many letters in it have reached `k`. The window qualifies when both counts equal `u`.
```

```hint
Careful with `k = 1`: a letter reaches `k` on its first occurrence, so the "reached `k`" counter must be
updated after incrementing the count, and decremented before the count drops below `k`.
```

```stdin
3 aaabb
```

```expected
3
```

```stdin
2 ababbc
```

```expected
5
```

```stdin
1 zyx
```

```expected hidden
3
```

```stdin
4 aabbccdd
```

```expected hidden
0
```

```stdin
2 bbaaacbd
```

```expected hidden
5
```

```stdin
gen 200000 26 100 420 12
```

```expected hidden
94208
```

```stdin
gen 200000 20 100 600 14
```

```expected hidden
47902
```

```stdin
gen 200000 26 100 300 15
```

```expected hidden
200000
```
:::
