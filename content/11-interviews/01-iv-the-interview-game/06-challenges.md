---
title: "The Interview Game: Challenges"
summary: A timed online-assessment round - strict string-to-integer parsing, the k-th cell of a huge spiral, products of all other elements modulo a prime, and at most two stock trades - where overflow, edge cases and complexity decide the score.
---

This is a mock **online assessment**. Give yourself **75 minutes** for the four problems, the typical
budget for a four-problem OA, and work the way the judge scores you: every problem has hidden tests aimed
at edge cases and at the maximum input size. Before coding each one, write down its edge cases and the
largest value every variable can hold. Read the **Follow-up** after solving: it is the question an
interviewer would ask next, so have an answer ready.

## Warm-up: predict the output

:::quiz
What does this print? (Since C++17, the operands of a chain of `<<` are evaluated left to right.)

```cpp
std::map<char, int> m;
for (char c : std::string("hello")) m[c]++;
std::cout << m.size() << ' ' << m['z'] << ' ' << m.size();
```

- [ ] `4 0 4`
- [x] `4 0 5`
- [ ] `5 0 5`
- [ ] `4 1 5`

`"hello"` has four distinct letters. Reading `m['z']` inserts `'z'` with value 0, so the second `m.size()`,
evaluated after it, is 5.
:::

:::quiz
What does this print for an empty vector `v`?

```cpp
std::cout << (v.size() - 1 > 0) << ' ' << (static_cast<int>(v.size()) - 1 > 0);
```

- [ ] `0 0`
- [x] `1 0`
- [ ] `1 1`
- [ ] `0 1`

`v.size() - 1` is unsigned and wraps to 2⁶⁴ - 1, which is greater than 0. Converting the size to `int`
first gives `-1 > 0`, false.
:::

## Problems

:::exercise Strict atoi {hard}
Implement the string-to-integer conversion that a C library would do, with these exact rules. For each
line:

1. Skip leading **space characters** (`' '` only; any other character, including a tab, stops the
   skipping).
2. Read an optional single sign, `+` or `-`.
3. Read decimal digits until the first non-digit or the end of the line. Leading zeros are allowed and
   there may be any number of digits.
4. If no digit was read, the result is `0`.
5. Clamp the value to the 32-bit range `[-2147483648, 2147483647]`.

**Input:** any number of lines (each up to 200 characters, possibly empty).

**Output:** one integer per line.

**Examples:** `42` → `42`; `   -42` → `-42`; `4193 with words` → `4193`; `words and 987` → `0`;
`-91283472332` → `-2147483648`; `+-12` → `0`.

**Follow-up:** Can you do it without any integer type wider than `int`? (Before `value = value * 10 + d`,
check whether `value > (INT_MAX - d) / 10`.) And what would you clarify first in a real interview:
whitespace definition, overflow behavior, what "no digits" returns?

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << 0 << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <string>

int myAtoi(const std::string& s) {
    const long long kMax = 2147483647LL, kMin = -2147483648LL;
    std::size_t i = 0;
    while (i < s.size() && s[i] == ' ') ++i;
    int sign = 1;
    if (i < s.size() && (s[i] == '+' || s[i] == '-')) {
        if (s[i] == '-') sign = -1;
        ++i;
    }
    long long value = 0;
    while (i < s.size() && s[i] >= '0' && s[i] <= '9') {
        value = value * 10 + (s[i] - '0');
        if (value > kMax + 1) value = kMax + 1;   // saturate: keeps value small however many digits follow
        ++i;
    }
    long long result = sign * value;
    if (result > kMax) result = kMax;
    if (result < kMin) result = kMin;
    return static_cast<int>(result);
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << myAtoi(line) << '\n';
}
```

```hint
A string of 200 digits overflows any integer type, so you can't just accumulate and clamp at the end.
Saturate while accumulating: once the magnitude exceeds 2147483648, keep it there.
```

```hint
The negative range is one larger than the positive one: `-2147483648` is valid but `2147483648` is not.
Accumulating the magnitude up to `2147483648` and applying the sign at the end handles both.
```

```stdin
42
   -42
4193 with words
words and 987
-91283472332
+-12
```

```expected
42
-42
4193
0
-2147483648
0
```

```stdin
2147483647
2147483648
-2147483648
-2147483649
  +0 123
```

```expected
2147483647
2147483647
-2147483648
-2147483648
0
```

```stdin

   
-
+
00000000000000000000000000000000000000000000000000000000000000000000000000000000000123
99999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999
-00000000000000000000000000000000000000000000000000000000000000000000000000000000000000002147483648
	7
3.99
- 5
```

```expected hidden
0
0
0
0
123
2147483647
-2147483648
0
3
0
```
:::

:::exercise Spiral position {hard}
The cells of an `R × C` grid are visited in **clockwise spiral order**: along the top row from left to
right, down the right column, along the bottom row from right to left, up the left column, then the same
for the next inner ring, and so on.

**Input:** `R C Q` (`1 ≤ R, C ≤ 10⁹`, `1 ≤ Q ≤ 10⁴`), then `Q` integers `k` (`1 ≤ k ≤ R·C`).

**Output:** for each `k`, the 1-based `row col` of the `k`-th visited cell.

**Example:** for a `3 × 4` grid the visit order is

```text
 1  2  3  4
10 11 12  5
 9  8  7  6
```

so `k = 6` prints `3 4` and `k = 11` prints `2 2`.

Simulating the walk is `O(R·C)`: hopeless for `10⁹ × 10⁹`. Each query must take `O(1)` or `O(log)` time.

**Follow-up:** Now invert it: given a cell `(row, col)`, return its position `k` in the spiral. Which of
your formulas carry over, and what is the largest intermediate value?

```cpp starter
#include <iostream>

int main() {
    long long R, C;
    int Q;
    std::cin >> R >> C >> Q;
    while (Q--) {
        long long k;
        std::cin >> k;
        std::cout << 1 << ' ' << 1 << '\n';
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <utility>

using ll = long long;

// Cells in rings 0..t-1: everything outside the inner (R-2t) x (C-2t) rectangle.
ll before(ll R, ll C, ll t) { return R * C - (R - 2 * t) * (C - 2 * t); }

std::pair<ll, ll> locate(ll R, ll C, ll k) {
    ll lo = 0, hi = (std::min(R, C) - 1) / 2;       // ring indices that exist
    while (lo < hi) {                                // largest ring t with before(t) < k
        ll mid = lo + (hi - lo + 1) / 2;
        if (before(R, C, mid) < k) lo = mid;
        else hi = mid - 1;
    }
    ll t = lo, o = k - before(R, C, t) - 1;           // 0-based offset inside ring t
    ll h = R - 2 * t, w = C - 2 * t;
    if (h == 1) return {t, t + o};                   // a single row
    if (w == 1) return {t + o, t};                   // a single column
    if (o < w) return {t, t + o};                    // top row
    o -= w;
    if (o < h - 1) return {t + 1 + o, t + w - 1};    // right column
    o -= h - 1;
    if (o < w - 1) return {t + h - 1, t + w - 2 - o};// bottom row
    o -= w - 1;
    return {t + h - 2 - o, t};                       // left column
}

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    ll R, C;
    int Q;
    std::cin >> R >> C >> Q;
    while (Q--) {
        ll k;
        std::cin >> k;
        auto [r, c] = locate(R, C, k);
        std::cout << r + 1 << ' ' << c + 1 << '\n';
    }
}
```

```hint
Ring `t` (0-based) is the border of the rectangle with corners `(t, t)` and `(R-1-t, C-1-t)`. The number
of cells in rings `0..t-1` is `R·C - (R-2t)(C-2t)`, which increases with `t`: binary search for the ring.
```

```hint
Inside a ring of height `h` and width `w`, the four sides have `w`, `h-1`, `w-1` and `h-2` cells. Rings
with `h = 1` or `w = 1` are a single line and must be handled separately.
```

```stdin
3 4 12
1 2 3 4 5 6 7 8 9 10 11 12
```

```expected
1 1
1 2
1 3
1 4
2 4
3 4
3 3
3 2
3 1
2 1
2 2
2 3
```

```stdin
1 5 3
1 3 5
```

```expected
1 1
1 3
1 5
```

```stdin
4 1 4
1 2 3 4
```

```expected hidden
1 1
2 1
3 1
4 1
```

```stdin
5 5 4
13 17 24 25
```

```expected hidden
5 1
2 2
3 2
3 3
```

```stdin
1000000000 1000000000 5
1 1000000000 1000000000000000000 999999999999999999 4000000000
```

```expected hidden
1 1
1 1000000000
500000001 500000000
500000001 500000001
2 5
```

```stdin
3 1000000000 3
2000000000 2999999999 3000000000
```

```expected hidden
3 2
2 999999998
2 999999999
```
:::

:::exercise Product of the others {hard}
For every index `i`, compute the product of all elements **except** `a[i]`, modulo `M = 1 000 000 007`.

**Input:** either `n` followed by `n` integers, or the line `gen n seed`, in which case
`a[i] = next() % 2000000001 - 1000000000` (computed in signed 64-bit after taking the remainder) for
`i = 0..n-1`, with the track's splitmix64 `next()`. `1 ≤ n ≤ 2·10⁵`, `|a[i]| ≤ 10⁹`.

**Output:** for explicit input, the `n` results on one line separated by spaces. For `gen` input, a single
checksum `Σ (i+1) · result[i]` taken modulo `M`. Each result is the mathematical product reduced into
`[0, M)` (so negative products become positive residues); the product of zero elements is `1`.

**Example:** `4` / `1 2 3 4` prints `24 12 8 6`; `3` / `-1 0 5` prints `0 1000000002 0`.

An `O(n²)` solution (multiply everything except `a[i]` for each `i`) times out on the hidden `gen` test
with `n = 2·10⁵`.

**Follow-up:** The interviewer forbids division. (Then zeros are no longer a special case, and neither is
the modulus.) Can you use `O(1)` extra space besides the output array?

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    std::vector<long long> a;
    bool generated = first == "gen";
    if (generated) {
        std::uint64_t n, state;
        std::cin >> n >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (std::uint64_t i = 0; i < n; ++i) a.push_back(static_cast<long long>(next() % 2000000001ULL) - 1000000000LL);
    } else {
        a.resize(std::stoi(first));
        for (auto& x : a) std::cin >> x;
    }
    // compute the results
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    const long long M = 1000000007;
    std::string first;
    std::cin >> first;
    std::vector<long long> a;
    bool generated = first == "gen";
    if (generated) {
        std::uint64_t n, state;
        std::cin >> n >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (std::uint64_t i = 0; i < n; ++i) a.push_back(static_cast<long long>(next() % 2000000001ULL) - 1000000000LL);
    } else {
        a.resize(std::stoi(first));
        for (auto& x : a) std::cin >> x;
    }
    int n = static_cast<int>(a.size());
    for (auto& x : a) x = ((x % M) + M) % M;           // residues in [0, M)
    std::vector<long long> result(n, 1);
    long long prefix = 1;
    for (int i = 0; i < n; ++i) {                       // result[i] = product of a[0..i-1]
        result[i] = prefix;
        prefix = prefix * a[i] % M;
    }
    long long suffix = 1;
    for (int i = n - 1; i >= 0; --i) {                  // times product of a[i+1..n-1]
        result[i] = result[i] * suffix % M;
        suffix = suffix * a[i] % M;
    }
    if (generated) {
        long long checksum = 0;
        for (int i = 0; i < n; ++i) checksum = (checksum + (i + 1) % M * result[i]) % M;
        std::cout << checksum << '\n';
    } else {
        for (int i = 0; i < n; ++i) std::cout << (i ? " " : "") << result[i];
        std::cout << '\n';
    }
}
```

```hint
Normalize negatives first: in C++, `-1 % M` is `-1`, not `M - 1`. Use `((x % M) + M) % M`.
```

```hint
`result[i] = (product of everything left of i) × (product of everything right of i)`. One pass left to
right writes the left products, one pass right to left multiplies in the right products.
```

```stdin
4
1 2 3 4
```

```expected
24 12 8 6
```

```stdin
3
-1 0 5
```

```expected
0 1000000002 0
```

```stdin
1
-7
```

```expected hidden
1
```

```stdin
5
0 3 0 4 -2
```

```expected hidden
0 0 0 0 0
```

```stdin
4
1000000000 -1000000000 999999999 2
```

```expected hidden
999999895 112 999999909 392
```

```stdin
gen 200000 99
```

```expected hidden
271137705
```
:::

:::exercise At most two trades {hard}
You know a stock's price on each of `n` days. You may complete **at most two** trades, each a buy followed
by a later sell; you must sell before you buy again (selling and buying on the same day is allowed). What
is the maximum total profit?

**Input:** either `n` followed by `n` prices, or `gen n seed`, in which case
`p[i] = next() % 1000000000 + 1` for `i = 0..n-1` with the track's splitmix64 `next()`.
`1 ≤ n ≤ 2·10⁵`, `1 ≤ p[i] ≤ 10⁹`.

**Output:** the maximum profit (`0` if no trade helps).

**Examples:** `3 3 5 0 0 3 1 4` prints `6` (buy at 0 and sell at 3, then buy at 1 and sell at 4);
`1 2 3 4 5` prints `4`; `7 6 4 3 1` prints `0`.

Trying every split day and solving each half with the single-trade algorithm is `O(n²)` and times out on
the hidden `gen` test with `n = 2·10⁵`. Note also that two trades can earn almost `2·10⁹`.

**Follow-up:** Generalize to at most `k` trades. What is the complexity, and what happens when `k ≥ n/2`?

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    std::vector<long long> p;
    if (first == "gen") {
        std::uint64_t n, state;
        std::cin >> n >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (std::uint64_t i = 0; i < n; ++i) p.push_back(static_cast<long long>(next() % 1000000000ULL) + 1);
    } else {
        p.resize(std::stoi(first));
        for (auto& x : p) std::cin >> x;
    }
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

int main() {
    std::string first;
    std::cin >> first;
    std::vector<long long> p;
    if (first == "gen") {
        std::uint64_t n, state;
        std::cin >> n >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (std::uint64_t i = 0; i < n; ++i) p.push_back(static_cast<long long>(next() % 1000000000ULL) + 1);
    } else {
        p.resize(std::stoi(first));
        for (auto& x : p) std::cin >> x;
    }
    // Best balance after each of the four actions: buy1, sell1, buy2, sell2.
    long long buy1 = LLONG_MIN / 2, sell1 = 0, buy2 = LLONG_MIN / 2, sell2 = 0;
    for (long long x : p) {
        buy1 = std::max(buy1, -x);
        sell1 = std::max(sell1, buy1 + x);
        buy2 = std::max(buy2, sell1 - x);
        sell2 = std::max(sell2, buy2 + x);
    }
    std::cout << sell2 << '\n';
}
```

```hint
Keep four running maxima: the best balance after the first buy, the first sell, the second buy and the
second sell. Each day, each one either stays or takes today's action on top of the previous stage.
```

```hint
Alternatively: `left[i]` = best single trade within days `0..i`, `right[i]` = best single trade within
days `i..n-1`; the answer is the maximum of `left[i] + right[i]`. Both arrays take one pass each.
```

```stdin
8
3 3 5 0 0 3 1 4
```

```expected
6
```

```stdin
5
1 2 3 4 5
```

```expected
4
```

```stdin
5
7 6 4 3 1
```

```expected
0
```

```stdin
1
5
```

```expected hidden
0
```

```stdin
6
1 1000000000 1 1000000000 1 1000000000
```

```expected hidden
1999999998
```

```stdin
gen 200000 31337
```

```expected hidden
1999959765
```
:::
