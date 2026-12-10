---
title: Monotonic Stacks and Deques
summary: Keeping a stack or deque sorted by popping dominated elements - next greater and next smaller elements, the amortized O(n) argument, the largest rectangle in a histogram, and window maxima and minima with a monotonic deque.
---

A **monotonic stack** is an ordinary stack with one rule: before pushing, pop every element that the new
one makes irrelevant, so the stack stays sorted. It answers "for each element, what is the **nearest**
element to the left or right that is greater (or smaller)?" for the whole array in `O(n)`, a question
whose brute force is `O(n²)`.

## Next greater element

Scan left to right with a stack of **indices whose answer is not known yet**. Their values are decreasing
from bottom to top (a larger value would already have resolved the smaller ones below it). When `a[i]`
arrives, every index on top with a smaller value has just found its next greater element: `a[i]`.

```cpp run
#include <iostream>
#include <vector>

int main() {
    std::vector<int> a = {2, 1, 2, 4, 3, 1, 5};
    int n = static_cast<int>(a.size());
    std::vector<int> nextGreater(n, -1), stack;   // stack of indices, values decreasing
    for (int i = 0; i < n; ++i) {
        while (!stack.empty() && a[stack.back()] < a[i]) {
            nextGreater[stack.back()] = a[i];
            stack.pop_back();
        }
        stack.push_back(i);
    }
    for (int i = 0; i < n; ++i) std::cout << a[i] << "->" << nextGreater[i] << ' ';
    std::cout << '\n';
}
```

```output
2->4 1->2 2->4 4->5 3->5 1->5 5->-1
```

**Why it is `O(n)`, not `O(n²)`:** the inner `while` can run many times for one `i`, but every index is
pushed once and popped at most once, so the total number of pops over the whole scan is at most `n`. This
amortized argument is the one sentence interviewers want when they ask for the complexity, because the
nested loop *looks* quadratic.

The four variants differ only in the comparison and the scan direction:

| Want | Scan | Pop while |
| --- | --- | --- |
| next greater to the right | left to right | `a[top] < a[i]` |
| next smaller to the right | left to right | `a[top] > a[i]` |
| previous greater to the left | left to right | `a[top] <= a[i]`, then the top (if any) is the answer |
| previous smaller to the left | left to right | `a[top] >= a[i]`, then the top is the answer |

With **duplicates**, decide whether "greater" means strictly greater and test it: `<` versus `<=` in the pop
condition is the most common bug in these problems.

## Largest rectangle in a histogram

*"Bars of width 1 have heights `h[i]`. Find the largest rectangle inside the histogram."* For each bar, the
widest rectangle of exactly its height extends left and right until the first **smaller** bar on each side.
One monotonic stack (increasing heights) finds both boundaries: when bar `i` pops bar `top`, then `i` is
`top`'s right boundary and the new top of the stack is its left boundary.

```cpp run
#include <algorithm>
#include <iostream>
#include <vector>

long long largestRectangle(const std::vector<int>& h) {
    int n = static_cast<int>(h.size());
    std::vector<int> stack;                       // indices with increasing heights
    long long best = 0;
    for (int i = 0; i <= n; ++i) {
        int cur = i == n ? 0 : h[i];              // a sentinel bar of height 0 flushes the stack
        while (!stack.empty() && h[stack.back()] >= cur) {
            int height = h[stack.back()];
            stack.pop_back();
            int left = stack.empty() ? -1 : stack.back();
            best = std::max(best, 1LL * height * (i - left - 1));
        }
        stack.push_back(i);
    }
    return best;
}

int main() {
    std::cout << largestRectangle({2, 1, 5, 6, 2, 3}) << '\n';
    std::cout << largestRectangle({2, 4}) << '\n';
    std::cout << largestRectangle({3, 3, 3}) << '\n';
}
```

```output
10
4
9
```

This one is a favorite at hard-level onsites, and it is the building block for "maximal rectangle of 1s in
a binary matrix" (run it on each row's histogram of consecutive 1s: `O(R·C)`).

## Monotonic deque: window maxima

*"The maximum of every window of size `k`."* A heap gives `O(n log n)`; the expected answer is `O(n)` with
a **deque of indices** whose values are decreasing from front to back. The front is always the current
window's maximum. When `a[i]` arrives, pop from the **back** every smaller-or-equal value (they can never be
a maximum again while `a[i]` is in the window), and pop from the **front** the index that left the window.
(The **Algorithms** track, module 2, derives this; here is the interview version.)

```cpp run
#include <deque>
#include <iostream>
#include <vector>

int main() {
    std::vector<int> a = {1, 3, -1, -3, 5, 3, 6, 7};
    int k = 3;
    std::deque<int> dq;                                   // indices, values decreasing
    for (int i = 0; i < static_cast<int>(a.size()); ++i) {
        while (!dq.empty() && a[dq.back()] <= a[i]) dq.pop_back();
        dq.push_back(i);
        if (dq.front() <= i - k) dq.pop_front();          // left the window
        if (i >= k - 1) std::cout << a[dq.front()] << ' ';
    }
    std::cout << '\n';
}
```

```output
3 3 5 5 6 7
```

Two deques, one for the maximum and one for the minimum, let a **variable** window know its range
(`max - min`) in `O(1)`: the core of this lesson's hard exercise.

:::quiz
What is the time complexity of the next-greater-element loop above for an array of `n` elements?

- [ ] `O(n²)` in the worst case, because of the nested `while`
- [ ] `O(n log n)`
- [x] `O(n)`: each index is pushed once and popped at most once
- [ ] `O(n)` on average, `O(n²)` in the worst case

Count the pops over the whole run, not per iteration: at most `n` in total.
:::

:::quiz
Which problem is **not** a natural fit for a monotonic stack or deque?

- [ ] For each day, the number of days until a warmer day
- [ ] The maximum of every window of size `k`
- [ ] The largest rectangle in a histogram
- [x] The `k`-th largest element of an array

The first three ask about the nearest dominating element or a window extreme. The `k`-th largest needs
selection (`std::nth_element`) or a heap of size `k`.
:::

## How to recognize this pattern

- "Next / previous greater / smaller", "how many days until", "stock span", "visible people" → monotonic
  stack.
- "For each element, how far does it extend as the minimum / maximum" (rectangles, sum of subarray
  minimums, number of subarrays where it is the max) → previous and next smaller (or greater) boundaries.
- "Maximum / minimum of every window", "window where `max - min ≤ limit`" → monotonic deque(s).
- "Remove `k` digits to make the smallest number", "smallest subsequence with distinct letters" → a
  monotonic stack used greedily.

## Exercises

:::exercise Days until warmer {easy}
**Input:** `n` (`1 ≤ n ≤ 10⁵`), then `n` daily temperatures.

**Output:** for each day, the number of days you have to wait for a **strictly** warmer temperature, or `0`
if there is none; on one line separated by spaces.

**Example:** `73 74 75 71 69 72 76 73` prints `1 1 4 2 1 1 0 0`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<int> t(n), wait(n, 0);
    for (auto& x : t) std::cin >> x;
    // monotonic stack of indices
    for (int i = 0; i < n; ++i) std::cout << (i ? " " : "") << wait[i];
    std::cout << '\n';
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<int> t(n), wait(n, 0), stack;
    for (auto& x : t) std::cin >> x;
    for (int i = 0; i < n; ++i) {
        while (!stack.empty() && t[stack.back()] < t[i]) {
            wait[stack.back()] = i - stack.back();
            stack.pop_back();
        }
        stack.push_back(i);
    }
    for (int i = 0; i < n; ++i) std::cout << (i ? " " : "") << wait[i];
    std::cout << '\n';
}
```

```stdin
8
73 74 75 71 69 72 76 73
```

```expected
1 1 4 2 1 1 0 0
```

```stdin
4
30 40 50 60
```

```expected
1 1 1 0
```

```stdin
5
50 50 50 50 51
```

```expected hidden
4 3 2 1 0
```

```stdin
1
-5
```

```expected hidden
0
```
:::

:::exercise Next greater in a circle {medium}
The array is **circular**: after the last element comes the first one again.

**Input:** `n` (`1 ≤ n ≤ 10⁵`), then `n` integers.

**Output:** for each element, the first **strictly greater** element met when walking forward around the
circle (at most one full lap), or `-1`; on one line.

**Examples:** `1 2 1` prints `2 -1 2`; `1 2 3 4 3` prints `2 3 4 -1 4`.

Scan the array twice (indices `0..2n-1`, reading `a[i % n]`) with one monotonic stack; only push indices
during the first pass.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> a(n), ans(n, -1);
    for (auto& x : a) std::cin >> x;
    for (int i = 0; i < n; ++i) std::cout << (i ? " " : "") << ans[i];
    std::cout << '\n';
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> a(n), ans(n, -1);
    for (auto& x : a) std::cin >> x;
    std::vector<int> stack;
    for (int i = 0; i < 2 * n; ++i) {
        long long cur = a[i % n];
        while (!stack.empty() && a[stack.back()] < cur) {
            ans[stack.back()] = cur;
            stack.pop_back();
        }
        if (i < n) stack.push_back(i);
    }
    for (int i = 0; i < n; ++i) std::cout << (i ? " " : "") << ans[i];
    std::cout << '\n';
}
```

```hint
The second pass only resolves elements left on the stack from the first pass; it never pushes. Elements
still on the stack after both passes (the maximums) have no greater element.
```

```stdin
3
1 2 1
```

```expected
2 -1 2
```

```stdin
5
1 2 3 4 3
```

```expected
2 3 4 -1 4
```

```stdin
4
5 5 5 5
```

```expected hidden
-1 -1 -1 -1
```

```stdin
6
3 -1 -2 -1 0 2
```

```expected hidden
-1 0 -1 0 2 3
```
:::

:::exercise Calm subarrays {hard}
Find the longest contiguous subarray whose **maximum minus minimum is at most `limit`**.

**Input:** either `n limit` followed by `n` integers, or `gen n limit V seed`, in which case
`a[i] = next() % (V + 1)` for `i = 0..n-1` with the track's splitmix64 `next()`.
`1 ≤ n ≤ 2·10⁵`, `0 ≤ limit ≤ 10⁹`, `0 ≤ a[i] ≤ 10⁹`.

**Output:** `LENGTH START`: the length of the longest such subarray and the 0-based start of the
**leftmost** one.

**Examples:** `4 4` / `8 2 4 7` prints `2 1` (`[2, 4]`); `6 5` / `10 1 2 4 7 2` prints `4 2`
(`[2, 4, 7, 2]`).

A window works: shrinking can't increase `max - min`. Keep two monotonic deques (one for the maximum, one
for the minimum) so the window's range is known in `O(1)`. Recomputing max and min per window is `O(n²)`
and times out on the hidden `gen` tests with `n = 2·10⁵`.

**Follow-up:** Count the number of calm subarrays instead (every window position contributes
`right - left + 1`). And with an ordered `std::multiset` instead of deques, what is the complexity?

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string first;
    std::cin >> first;
    std::cout << "1 0\n";
}
```

```cpp solution
#include <cstdint>
#include <deque>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    std::vector<long long> a;
    long long limit;
    if (first == "gen") {
        long long n, V;
        std::uint64_t state;
        std::cin >> n >> limit >> V >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (long long i = 0; i < n; ++i) a.push_back(static_cast<long long>(next() % static_cast<std::uint64_t>(V + 1)));
    } else {
        a.resize(std::stoi(first));
        std::cin >> limit;
        for (auto& x : a) std::cin >> x;
    }
    std::deque<int> maxq, minq;   // indices; values decreasing in maxq, increasing in minq
    int bestLen = 0, bestStart = 0;
    for (int right = 0, left = 0; right < static_cast<int>(a.size()); ++right) {
        while (!maxq.empty() && a[maxq.back()] <= a[right]) maxq.pop_back();
        maxq.push_back(right);
        while (!minq.empty() && a[minq.back()] >= a[right]) minq.pop_back();
        minq.push_back(right);
        while (a[maxq.front()] - a[minq.front()] > limit) {
            ++left;
            if (maxq.front() < left) maxq.pop_front();
            if (minq.front() < left) minq.pop_front();
        }
        if (right - left + 1 > bestLen) {
            bestLen = right - left + 1;
            bestStart = left;
        }
    }
    std::cout << bestLen << ' ' << bestStart << '\n';
}
```

```hint
When the range exceeds `limit`, advance `left` one step at a time, and drop each deque's front if it fell
out of the window. Both deques' fronts are then the window's max and min again.
```

```hint
Updating the answer only on a strictly longer window keeps the leftmost one, because windows are found in
order of their right end and, for each right end, the window starts as far left as possible.
```

```stdin
4 4
8 2 4 7
```

```expected
2 1
```

```stdin
6 5
10 1 2 4 7 2
```

```expected
4 2
```

```stdin
8 0
4 2 2 2 4 4 2 2
```

```expected hidden
3 1
```

```stdin
1 0
1000000000
```

```expected hidden
1 0
```

```stdin
gen 200000 1000 100000 21
```

```expected hidden
4 110419
```

```stdin
gen 200000 5 1000 22
```

```expected hidden
3 17249
```
:::
