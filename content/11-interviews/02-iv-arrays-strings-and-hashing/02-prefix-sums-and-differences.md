---
title: Prefix Sums and Difference Arrays
summary: Range sums in O(1), the prefix-sum-plus-hash-map pattern that counts subarrays with negative numbers, remainders and the negative-modulo trap, first-occurrence maps for longest subarrays, and difference arrays for batches of range updates.
---

A **prefix sum** array `P` with `P[0] = 0` and `P[i+1] = P[i] + a[i]` turns every subarray sum into a
subtraction: `sum(a[l..r]) = P[r+1] - P[l]`. That one identity is behind a surprising number of interview
questions, because it converts a question about **subarrays** (pairs `l, r`) into a question about **pairs
of prefix sums**, and pairs of values are what hash maps are good at.

## From subarrays to pairs of prefix sums

*"Count the subarrays whose sum is exactly `k`. Values may be negative."* The sliding window from lesson 1
fails because of the negatives. Rewrite the condition: `P[r+1] - P[l] = k` means `P[l] = P[r+1] - k`. So
scan the prefix sums left to right and, at each one, ask a hash map **how many earlier prefix sums equal
`current - k`**:

```cpp run
#include <iostream>
#include <unordered_map>
#include <vector>

long long countSumK(const std::vector<int>& a, long long k) {
    std::unordered_map<long long, long long> seen = {{0, 1}};   // the empty prefix
    long long prefix = 0, count = 0;
    for (int x : a) {
        prefix += x;
        if (auto it = seen.find(prefix - k); it != seen.end()) count += it->second;
        ++seen[prefix];
    }
    return count;
}

int main() {
    std::cout << countSumK({1, 1, 1}, 2) << '\n';           // [1,1] twice
    std::cout << countSumK({3, 4, -7, 3, 1, 3, 1, -4, -2, -2}, 7) << '\n';
    std::cout << countSumK({0, 0, 0}, 0) << '\n';           // every subarray: 6
}
```

```output
2
3
6
```

Two details interviewers check: the map starts with `{0: 1}` (so subarrays starting at index 0 are
counted), and the map is updated **after** the lookup (so a subarray can't be empty).

### Variants of the same idea

| Question | Store in the map | Look up |
| --- | --- | --- |
| count subarrays with sum `k` | count of each prefix sum | `prefix - k` |
| count subarrays with sum divisible by `m` | count of each `prefix mod m` | the same remainder |
| longest subarray with sum `k` | **first index** of each prefix sum | `prefix - k`, length `i - first` |
| longest subarray with equal 0s and 1s | first index (map 0 to -1, 1 to +1) | the same prefix |

### The negative-modulo trap

In C++, `%` truncates toward zero, so `-7 % 3` is `-1`, not `2`. Two prefix sums with the same
*mathematical* remainder can then land in different buckets. Normalize every remainder:

```cpp run
#include <iostream>

int main() {
    int m = 3;
    for (int x : {7, -7, -3, -1}) {
        int raw = x % m;
        int fixed = ((x % m) + m) % m;
        std::cout << x << " % " << m << " = " << raw << ", normalized " << fixed << '\n';
    }
}
```

```output
7 % 3 = 1, normalized 1
-7 % 3 = -1, normalized 2
-3 % 3 = 0, normalized 0
-1 % 3 = -1, normalized 2
```

:::quiz
You need the **longest** subarray whose sum is `k` (values can be negative). What should the hash map
store for each prefix sum?

- [ ] How many times it occurred
- [x] The first index where it occurred
- [ ] The last index where it occurred
- [ ] The subarray itself

To make `i - j` as large as possible for a fixed end `i`, you want the **earliest** start `j`. Only insert a
prefix sum if it isn't in the map yet.
:::

## Difference arrays: many range updates, one read

The reverse problem: many updates "add `v` to every element in `[l, r]`", then read the final array once.
Doing each update element by element is `O(n)` per update. A **difference array** `D` records only the
change at the boundaries, `D[l] += v` and `D[r+1] -= v`, and one prefix sum over `D` at the end rebuilds
the array. `O(1)` per update, `O(n)` total.

The interview classic is **car pooling**: a car with `capacity` seats drives east; trip `i` picks up
`p` passengers at kilometre `from` and drops them at `to`. Can it do every trip?

```cpp run
#include <iostream>
#include <vector>

bool canCarpool(const std::vector<std::vector<int>>& trips, int capacity) {
    std::vector<long long> diff(1001, 0);        // kilometres 0..1000
    for (const auto& t : trips) {
        diff[t[1]] += t[0];                      // board at `from`
        diff[t[2]] -= t[0];                      // leave at `to` (seat is free again at `to`)
    }
    long long load = 0;
    for (long long d : diff)
        if ((load += d) > capacity) return false;
    return true;
}

int main() {
    std::cout << std::boolalpha;
    std::cout << canCarpool({{2, 1, 5}, {3, 3, 7}}, 4) << '\n';
    std::cout << canCarpool({{2, 1, 5}, {3, 3, 7}}, 5) << '\n';
    std::cout << canCarpool({{2, 1, 5}, {3, 5, 7}}, 3) << '\n';
}
```

```output
false
true
true
```

> **Note:** If the coordinates are huge (up to 10⁹) but there are few events, don't allocate a 10⁹ array:
> sort the `(position, delta)` events and sweep them, or use a `std::map<int, long long>` as a sparse
> difference array. Interviewers often ask exactly this as the follow-up.

## How to recognize this pattern

- "Sum of a **subarray**" queried many times → prefix sums.
- "**Count** / **longest** subarrays with sum `= k`" or "divisible by `m`", **with negative values**
  allowed → prefix sums + hash map (count → counts, longest → first index).
- "Equal number of X and Y" → map them to `+1`/`-1` and look for equal prefix sums.
- "Add `v` to a **range**" many times, read at the end, or "maximum overlap / load at any point" →
  difference array or a sweep over sorted events.
- 2D: "sum of a sub-rectangle" → 2D prefix sums (see the **Algorithms** track, module 2).

## Exercises

:::exercise Pivot index {easy}
**Input:** `n` (`1 ≤ n ≤ 10⁵`), then `n` integers with `|a[i]| ≤ 10⁹`.

**Output:** the **leftmost** index `i` (0-based) such that the sum of the elements strictly to its left
equals the sum of the elements strictly to its right, or `-1` if there is none. (An empty side sums to
0.)

**Examples:** `1 7 3 6 5 6` prints `3` (`1+7+3 = 5+6 = 11`); `2 1 -1` prints `0`.

Compute the total once, then scan with a running left sum: `right = total - left - a[i]`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    std::cout << -1 << '\n';
}
```

```cpp solution
#include <iostream>
#include <numeric>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    long long total = std::accumulate(a.begin(), a.end(), 0LL), left = 0;
    for (int i = 0; i < n; ++i) {
        if (left == total - left - a[i]) {
            std::cout << i << '\n';
            return 0;
        }
        left += a[i];
    }
    std::cout << -1 << '\n';
}
```

```stdin
6
1 7 3 6 5 6
```

```expected
3
```

```stdin
3
2 1 -1
```

```expected
0
```

```stdin
3
1 2 3
```

```expected hidden
-1
```

```stdin
1
5
```

```expected hidden
0
```

```stdin
5
1000000000 1000000000 7 1000000000 1000000000
```

```expected hidden
2
```
:::

:::exercise Subarrays divisible by K {medium}
**Input:** `n` and `k` (`1 ≤ n ≤ 10⁵`, `2 ≤ k ≤ 10⁴`), then `n` integers with `|a[i]| ≤ 10⁴`.

**Output:** the number of non-empty contiguous subarrays whose sum is divisible by `k`.

**Example:** `n = 6, k = 5`, `4 5 0 -2 -3 1` prints `7`.

Two prefix sums with the **same remainder mod `k`** bound a subarray divisible by `k`. Count remainders,
normalizing negatives. The answer can exceed 2³¹ (all zeros, `n = 10⁵`).

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n, k;
    std::cin >> n >> k;
    std::vector<int> a(n);
    for (auto& x : a) std::cin >> x;
    long long count = 0;
    std::cout << count << '\n';
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int n, k;
    std::cin >> n >> k;
    std::vector<long long> remainderCount(k, 0);
    remainderCount[0] = 1;                       // the empty prefix
    long long prefix = 0, count = 0;
    for (int i = 0; i < n; ++i) {
        long long x;
        std::cin >> x;
        prefix = ((prefix + x) % k + k) % k;      // normalized remainder
        count += remainderCount[prefix]++;
    }
    std::cout << count << '\n';
}
```

```hint
`count += seen[r]++` adds the number of earlier prefixes with remainder `r`, then records this one.
```

```stdin
6 5
4 5 0 -2 -3 1
```

```expected
7
```

```stdin
1 9
5
```

```expected
0
```

```stdin
5 3
-1 -2 -3 1 2
```

```expected hidden
6
```

```stdin
8 2
0 0 0 0 0 0 0 0
```

```expected hidden
36
```
:::

:::exercise Longest balanced binary subarray {hard}
**Input:** either `n` followed by `n` values, each `0` or `1`, or the line `gen n seed`, in which case
`a[i] = next() % 2` for `i = 0..n-1` with the track's splitmix64 `next()`. `1 ≤ n ≤ 2·10⁵`.

**Output:** `LENGTH START`: the length of the longest contiguous subarray with as many 0s as 1s, and the
0-based start of the **leftmost** such subarray. If there is none, print `0 -1`.

**Examples:** `0 1 0` prints `2 0`; `0 0 1 0 0 0 1 1` prints `6 2`.

Checking every subarray is `O(n²)` and times out on the hidden `gen` test with `n = 2·10⁵`.

**Follow-up:** Return *all* the longest subarrays' starts. Then: three symbols `0, 1, 2` that must all
appear equally often. (Hint: key the map on the pair of differences `(c1 - c0, c2 - c0)`.)

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    std::vector<int> a;
    if (first == "gen") {
        std::uint64_t n, state;
        std::cin >> n >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (std::uint64_t i = 0; i < n; ++i) a.push_back(static_cast<int>(next() % 2));
    } else {
        a.resize(std::stoi(first));
        for (auto& x : a) std::cin >> x;
    }
    std::cout << "0 -1\n";
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    std::vector<int> a;
    if (first == "gen") {
        std::uint64_t n, state;
        std::cin >> n >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (std::uint64_t i = 0; i < n; ++i) a.push_back(static_cast<int>(next() % 2));
    } else {
        a.resize(std::stoi(first));
        for (auto& x : a) std::cin >> x;
    }
    int n = static_cast<int>(a.size());
    // balance ranges over [-n, n]: an array indexed by balance + n beats a hash map here
    std::vector<int> firstIndex(2 * n + 1, -2);
    firstIndex[n] = -1;                           // balance 0 before the first element
    int balance = 0, bestLen = 0, bestStart = -1;
    for (int i = 0; i < n; ++i) {
        balance += a[i] == 1 ? 1 : -1;
        int& f = firstIndex[balance + n];
        if (f == -2) {
            f = i;
        } else if (i - f > bestLen) {             // strictly longer: keeps the leftmost on ties
            bestLen = i - f;
            bestStart = f + 1;
        }
    }
    std::cout << bestLen << ' ' << bestStart << '\n';
}
```

```hint
Map `0` to `-1` and `1` to `+1`. A subarray is balanced exactly when the running balance is the same
before it and at its end. For the longest one ending at `i`, start right after the **first** index with
the same balance.
```

```hint
Scanning `i` from left to right and updating only on a **strictly** longer length keeps the earliest end;
with the earliest start for that end, that is the leftmost longest subarray.
```

```stdin
3
0 1 0
```

```expected
2 0
```

```stdin
8
0 0 1 0 0 0 1 1
```

```expected
6 2
```

```stdin
4
1 1 1 1
```

```expected hidden
0 -1
```

```stdin
6
1 0 1 0 1 0
```

```expected hidden
6 0
```

```stdin
gen 200000 5
```

```expected hidden
172578 15491
```
:::
