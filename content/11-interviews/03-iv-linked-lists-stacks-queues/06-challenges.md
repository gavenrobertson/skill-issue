---
title: "Linked Lists, Stacks & Queues: Challenges"
summary: A timed onsite-style round - the largest all-ones rectangle in a grid, the sum of all subarray minimums, a text editor with a cursor, and the shortest subarray with sum at least K when values can be negative.
---

This is a mock **onsite coding round: 90 minutes for four hard problems**, the equivalent of two
45-minute interviews with two problems each. Before coding, say which structure each problem needs and the
invariant it maintains (for a monotonic stack: "the stack holds indices with strictly increasing values").
Every problem has hidden tests at the maximum size. Read each **Follow-up** after solving: it is the
interviewer's next question.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
std::list<int> l = {1, 2, 3, 4};
auto it = std::next(l.begin(), 2);     // points at 3
l.splice(l.begin(), l, it);
l.push_back(5);
std::cout << *it << ' ' << l.front() << ' ' << l.size();
```

- [x] `3 3 5`
- [ ] `3 1 5`
- [ ] Undefined behavior: `it` was invalidated by `splice`
- [ ] `4 3 5`

`splice` moves the node without invalidating `it`, and `push_back` on a list invalidates nothing. The list
is now `3 1 2 4 5`.
:::

:::quiz
A monotonic stack computes, for every index, the previous **smaller** element. For the array `2 2 2`, which
pop condition makes each element's "previous smaller" equal to `-1` (none), as intended?

- [x] Pop while `a[top] >= a[i]`
- [ ] Pop while `a[top] > a[i]`
- [ ] Either; the result is the same
- [ ] Pop while `a[top] < a[i]`

With `>`, equal elements stay on the stack and the second `2` would report the first `2` as its "previous
smaller" element, which isn't smaller. Equal values must be popped.
:::

## Problems

:::exercise Maximal rectangle of ones {hard}
Find the area of the largest axis-aligned rectangle containing only `1`s in a binary grid.

**Input:** either `R C` followed by `R` lines of `C` characters (`0` or `1`), or `gen R C P seed`, in which
case cell `(r, c)` is `1` if `next() % 100 < P`, generated row by row, left to right, with the track's
splitmix64 `next()`. `1 ≤ R, C ≤ 2000`, `0 ≤ P ≤ 100`.

**Output:** the maximum area.

**Example:**

```text
4 5
10100
10111
11111
10010
```

prints `6` (rows 2-3, columns 3-5).

The hidden `gen` tests use `2000 × 2000` grids: aim for `O(R·C)`. Treat each row as the base of a
histogram whose bar heights count the consecutive `1`s ending in that row, and run the largest-rectangle
stack on each row.

**Follow-up:** The largest **square** of `1`s (a one-line DP). And: the number of all-ones sub-rectangles.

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
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::string first;
    std::cin >> first;
    int R, C;
    bool generated = first == "gen";
    int P = 0;
    std::uint64_t state = 0;
    if (generated) std::cin >> R >> C >> P >> state;
    else {
        R = std::stoi(first);
        std::cin >> C;
    }
    auto next = [&state]() -> std::uint64_t {
        std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    };
    std::vector<int> height(C + 1, 0), stack;   // height[C] stays 0: a sentinel bar
    long long best = 0;
    std::string row;
    for (int r = 0; r < R; ++r) {
        if (!generated) std::cin >> row;
        for (int c = 0; c < C; ++c) {
            bool one = generated ? static_cast<int>(next() % 100) < P : row[c] == '1';
            height[c] = one ? height[c] + 1 : 0;
        }
        stack.clear();
        for (int c = 0; c <= C; ++c) {
            while (!stack.empty() && height[stack.back()] >= height[c]) {
                long long h = height[stack.back()];
                stack.pop_back();
                int left = stack.empty() ? -1 : stack.back();
                best = std::max(best, h * (c - left - 1));
            }
            stack.push_back(c);
        }
    }
    std::cout << best << '\n';
}
```

```hint
`height[c]` for the current row is `height[c] + 1` if the cell is `1`, else `0`. The answer is the maximum
over all rows of "largest rectangle in the histogram `height`".
```

```hint
In generated mode, consume `next()` for every cell in row-major order, even for cells you don't otherwise
need: the sequence must stay in sync.
```

```stdin
4 5
10100
10111
11111
10010
```

```expected
6
```

```stdin
1 1
0
```

```expected
0
```

```stdin
3 4
1111
1111
1111
```

```expected hidden
12
```

```stdin
5 6
011110
111111
110111
111011
011111
```

```expected hidden
8
```

```stdin
gen 2000 2000 80 1
```

```expected hidden
80
```

```stdin
gen 2000 2000 99 2
```

```expected hidden
1482
```
:::

:::exercise Sum of subarray minimums {hard}
Compute the sum of `min(a[i..j])` over **all** contiguous subarrays, modulo `1 000 000 007`.

**Input:** either `n` followed by `n` integers, or `gen n V seed`, in which case `a[i] = next() % V + 1` for
`i = 0..n-1` with the track's splitmix64 `next()`. `1 ≤ n ≤ 2·10⁵`, `1 ≤ a[i] ≤ 10⁹`.

**Output:** the sum modulo `1 000 000 007`.

**Example:** `3 1 2 4` prints `17`: the minimums of the ten subarrays are `3 1 2 4 1 1 2 1 1 1`.

There are about 2·10¹⁰ subarrays for `n = 2·10⁵`: enumerating them (`O(n²)`) times out on the hidden `gen`
tests. Count instead how many subarrays have `a[i]` as their minimum: `a[i]` is the minimum of every
subarray that starts after the previous smaller element and ends before the next smaller one. With
**duplicates**, make one side strict and the other non-strict, or equal minimums are counted twice.

**Follow-up:** Sum of `max - min` over all subarrays (LeetCode's "Sum of Subarray Ranges"). Then: the sum of
minimums of all subarrays of length exactly `k`.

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
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    std::vector<long long> a;
    if (first == "gen") {
        long long n, V;
        std::uint64_t state;
        std::cin >> n >> V >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (long long i = 0; i < n; ++i) a.push_back(static_cast<long long>(next() % static_cast<std::uint64_t>(V)) + 1);
    } else {
        a.resize(std::stoi(first));
        for (auto& x : a) std::cin >> x;
    }
    const long long MOD = 1000000007;
    int n = static_cast<int>(a.size());
    std::vector<int> left(n), right(n), stack;
    // left[i]: index of the previous element < a[i] (strict), or -1
    for (int i = 0; i < n; ++i) {
        while (!stack.empty() && a[stack.back()] >= a[i]) stack.pop_back();
        left[i] = stack.empty() ? -1 : stack.back();
        stack.push_back(i);
    }
    stack.clear();
    // right[i]: index of the next element <= a[i] (non-strict), or n
    for (int i = n - 1; i >= 0; --i) {
        while (!stack.empty() && a[stack.back()] > a[i]) stack.pop_back();
        right[i] = stack.empty() ? n : stack.back();
        stack.push_back(i);
    }
    long long total = 0;
    for (int i = 0; i < n; ++i) {
        long long count = 1LL * (i - left[i]) * (right[i] - i) % MOD;   // subarrays where a[i] is the min
        total = (total + a[i] % MOD * count) % MOD;
    }
    std::cout << total << '\n';
}
```

```hint
If `L` is the number of valid start positions (`i - prev`) and `R` the number of valid end positions
(`next - i`), then `a[i]` is the minimum of exactly `L · R` subarrays.
```

```hint
For `2 2`, the subarray `[2, 2]` must be credited to exactly one of the two `2`s. A strict comparison for the
previous smaller element and a non-strict one for the next smaller element does that.
```

```stdin
4
3 1 2 4
```

```expected
17
```

```stdin
5
11 81 94 43 3
```

```expected
444
```

```stdin
3
2 2 2
```

```expected hidden
12
```

```stdin
1
1000000000
```

```expected hidden
1000000000
```

```stdin
gen 200000 1000000000 61
```

```expected hidden
758679940
```

```stdin
gen 200000 3 62
```

```expected hidden
600253
```
:::

:::exercise Text editor with a cursor {hard}
Implement a text editor with a cursor.

**Input:** commands, one per line:

- `type TEXT`: insert `TEXT` (lowercase letters) at the cursor; the cursor ends up after it
- `delete K`: delete up to `K` characters to the left of the cursor; print the number actually deleted
- `left K` / `right K`: move the cursor up to `K` positions; then print the last `min(10, L)`
  characters to the left of the cursor, where `L` is the number of characters to its left (print an empty
  line if `L = 0`)
- `print`: print the whole text with a `|` at the cursor position

At most 10⁵ commands; the total typed length and the sum of all `K` are each at most 2·10⁶.

Every command must cost `O(length of its own input or output + K)`, independent of the document size:
inserting into the middle of a `std::string` is `O(document)` per command. Keep the text in **two
stacks**: characters left of the cursor, and characters right of it (reversed).

**Follow-up:** Add `undo`. And: which structure would you use if the cursor could jump to any absolute
position in `O(log n)`? (A rope or a balanced tree keyed by implicit position.)

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "type") {
            std::string text;
            std::cin >> text;
        } else if (cmd != "print") {
            long long k;
            std::cin >> k;
        }
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::string leftText, rightRev;   // rightRev holds the text right of the cursor, reversed
    std::string cmd;
    auto tail = [&]() {
        std::size_t n = std::min<std::size_t>(10, leftText.size());
        std::cout << leftText.substr(leftText.size() - n) << '\n';
    };
    while (std::cin >> cmd) {
        if (cmd == "type") {
            std::string text;
            std::cin >> text;
            leftText += text;
        } else if (cmd == "print") {
            std::cout << leftText << '|' << std::string(rightRev.rbegin(), rightRev.rend()) << '\n';
        } else {
            long long k;
            std::cin >> k;
            if (cmd == "delete") {
                long long d = std::min<long long>(k, static_cast<long long>(leftText.size()));
                leftText.resize(leftText.size() - d);
                std::cout << d << '\n';
            } else if (cmd == "left") {
                for (; k > 0 && !leftText.empty(); --k) {
                    rightRev.push_back(leftText.back());
                    leftText.pop_back();
                }
                tail();
            } else if (cmd == "right") {
                for (; k > 0 && !rightRev.empty(); --k) {
                    leftText.push_back(rightRev.back());
                    rightRev.pop_back();
                }
                tail();
            }
        }
    }
}
```

```hint
Two `std::string`s used as stacks: `left` holds everything before the cursor in order; `right` holds
everything after the cursor in **reverse**, so the character just after the cursor is `right.back()`.
Moving the cursor pops from one and pushes onto the other.
```

```stdin
type leetcode
delete 4
type practice
left 8
right 3
print
delete 10
print
```

```expected
4
leet
leetpra
leetpra|ctice
7
|ctice
```

```stdin
left 5
right 1
delete 3
type a
print
left 1
type b
print
right 99
```

```expected


0
a|

b|a
ba
```

```stdin
type abcdefghijklmnopqrstuvwxyz
left 20
delete 3
right 2
type xyz
left 100
print
right 3
delete 1
print
```

```expected hidden
abcdef
3
abcgh

|abcghxyzijklmnopqrstuvwxyz
abc
1
ab|ghxyzijklmnopqrstuvwxyz
```
:::

:::exercise Shortest subarray with sum at least K {hard}
Find the length of the shortest non-empty contiguous subarray whose sum is **at least `K`**. Values can be
**negative**.

**Input:** either `n K` followed by `n` integers, or `gen n K V seed`, in which case
`a[i] = next() % (2V + 1) - V` (signed 64-bit, after the remainder) for `i = 0..n-1` with the track's
splitmix64 `next()`. `1 ≤ n ≤ 2·10⁵`, `|a[i]| ≤ 10⁹`, `1 ≤ K ≤ 10¹⁵`.

**Output:** the shortest length, or `-1` if no subarray qualifies.

**Examples:** `3 3` / `2 -1 2` prints `3`; `4 4` / `1 2 -1 3` prints `3` (`[2, -1, 3]`); `2 4` / `1 2`
prints `-1`.

The sliding window from module 2 fails with negative values, and checking all subarrays is `O(n²)`: it
times out on the hidden `gen` tests with `n = 2·10⁵`. Work on prefix sums `P` with a deque of indices whose
prefix sums are **increasing**:

- while `P[i] - P[front] ≥ K`, the front has found its shortest partner (`i`): record and pop it;
- while `P[back] ≥ P[i]`, pop the back: `i` is a later and lower start, so the back is never better.

**Follow-up:** Why can the front be popped once it is used? And why is `O(n log n)` with a sorted structure
or binary search over the deque also acceptable?

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string first;
    std::cin >> first;
    std::cout << -1 << '\n';
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <deque>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    std::vector<long long> a;
    long long K;
    if (first == "gen") {
        long long n, V;
        std::uint64_t state;
        std::cin >> n >> K >> V >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (long long i = 0; i < n; ++i)
            a.push_back(static_cast<long long>(next() % static_cast<std::uint64_t>(2 * V + 1)) - V);
    } else {
        a.resize(std::stoi(first));
        std::cin >> K;
        for (auto& x : a) std::cin >> x;
    }
    int n = static_cast<int>(a.size());
    std::vector<long long> P(n + 1, 0);
    for (int i = 0; i < n; ++i) P[i + 1] = P[i] + a[i];
    std::deque<int> dq;   // indices into P with increasing prefix sums
    int best = n + 1;
    for (int i = 0; i <= n; ++i) {
        while (!dq.empty() && P[i] - P[dq.front()] >= K) {
            best = std::min(best, i - dq.front());
            dq.pop_front();
        }
        while (!dq.empty() && P[dq.back()] >= P[i]) dq.pop_back();
        dq.push_back(i);
    }
    std::cout << (best == n + 1 ? -1 : best) << '\n';
}
```

```hint
The subarray `a[j..i-1]` has sum `P[i] - P[j]`. For a fixed end `i`, you want the **latest** start `j` with
`P[j] ≤ P[i] - K`.
```

```hint
A start `j` with `P[j] ≥ P[i]` for a later `i` is dominated: `i` is both later (shorter subarrays) and
lower (larger sums). That is why the deque's prefix sums increase from front to back.
```

```stdin
3 3
2 -1 2
```

```expected
3
```

```stdin
4 4
1 2 -1 3
```

```expected
3
```

```stdin
2 4
1 2
```

```expected
-1
```

```stdin
1 1000000000
1000000000
```

```expected hidden
1
```

```stdin
6 7
84 -37 32 40 95 -20
```

```expected hidden
1
```

```stdin
gen 200000 3000000000 1000000000 71
```

```expected hidden
4
```

```stdin
gen 200000 100000000000 1000000000 72
```

```expected hidden
2835
```
:::
