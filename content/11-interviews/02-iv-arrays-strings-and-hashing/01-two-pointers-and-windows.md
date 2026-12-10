---
title: Two Pointers and Sliding Windows
summary: Opposite-end pointers on sorted data, the fixed-size window, the variable window that grows and shrinks, the follow-ups interviewers attach to each, and the signals in a problem statement that point to them.
---

Two pointers and sliding windows turn many `O(n²)` "check every pair / every subarray" brute forces into
`O(n)`. The idea is the same in every variant: **two indices that only move forward**, so the total work is
bounded by `2n` steps. (The **Algorithms** track, module 2, proves why these work; here we focus on
spotting them and defending them in an interview.)

## Opposite ends

When the input is **sorted** (or sorting it is allowed) and you look for a pair, start one pointer at each
end. At every step, one of the two pointers can be ruled out *for every remaining partner*, so you move it.

The interview classic is **container with most water**: heights `h[0..n-1]` are vertical lines; pick two
that, with the x-axis, hold the most water, `min(h[i], h[j]) · (j - i)`. The array isn't sorted, yet two
pointers still work, and the interviewer will ask you to justify the move:

> "The width only shrinks as the pointers move in. If `h[i] < h[j]`, every container using line `i` with a
> partner inside `(i, j]` is limited by `h[i]` and narrower than the current one, so it can't beat it.
> Line `i` is done; move `i`."

```cpp run
#include <algorithm>
#include <iostream>
#include <vector>

long long maxWater(const std::vector<int>& h) {
    int i = 0, j = static_cast<int>(h.size()) - 1;
    long long best = 0;
    while (i < j) {
        best = std::max(best, 1LL * std::min(h[i], h[j]) * (j - i));
        if (h[i] < h[j]) ++i;
        else --j;            // equal heights: moving either one is safe
    }
    return best;
}

int main() {
    std::cout << maxWater({1, 8, 6, 2, 5, 4, 8, 3, 7}) << '\n';
    std::cout << maxWater({1, 1}) << '\n';
    std::cout << maxWater({4, 3, 2, 1, 4}) << '\n';
}
```

```output
49
1
16
```

**Follow-ups you should expect:** "Prove it doesn't skip the optimum" (the argument above). "What if the
array were sorted?" (then the answer is trivially at a known pair). "What about 3Sum?" (fix one element,
two-pointer the rest: `O(n²)`).

## Same direction: read and write pointers

A second family moves both pointers left to right: a fast **read** pointer scans every element and a slow
**write** pointer marks where the next kept element goes. Removing duplicates from a sorted array in place,
or merging two sorted arrays, are this shape. Lesson 4 uses it for in-place tricks.

## Fixed-size windows

"Maximum sum / average / count over every window of length `k`" is a fixed window: add the element
entering on the right, remove the one leaving on the left, and you never recompute a window from scratch.
`O(n)` instead of `O(n·k)`.

```cpp run
#include <iostream>
#include <vector>

int main() {
    std::vector<int> a = {1, 12, -5, -6, 50, 3};
    int k = 4;
    long long sum = 0, best = 0;
    for (int i = 0; i < static_cast<int>(a.size()); ++i) {
        sum += a[i];                      // enters
        if (i >= k) sum -= a[i - k];      // leaves
        if (i == k - 1 || (i >= k && sum > best)) best = sum;
    }
    std::cout << "best sum of " << k << " consecutive: " << best << '\n';
}
```

```output
best sum of 4 consecutive: 51
```

## Variable windows

"The longest (or shortest) contiguous subarray / substring such that *condition*" is a variable window,
**provided the condition is monotone**: if a window is valid, every window inside it is valid too (for
"longest"), so once a window becomes invalid, growing it further can't help. The template:

```cpp
int best = 0;
for (int right = 0, left = 0; right < n; ++right) {
    add(a[right]);                        // grow the window on the right
    while (!valid()) remove(a[left++]);   // shrink from the left until valid again
    best = std::max(best, right - left + 1);
}
```

Each element is added once and removed at most once: `O(n)` total, whatever the inner `while` looks like.
The state that `add`, `remove` and `valid` share is usually a counter, a sum, or a frequency array.

Example: the longest substring with **at most two distinct characters**.

```cpp run
#include <algorithm>
#include <iostream>
#include <string>

int longestTwoDistinct(const std::string& s) {
    int freq[256] = {};
    int distinct = 0, best = 0;
    for (int right = 0, left = 0; right < static_cast<int>(s.size()); ++right) {
        if (freq[static_cast<unsigned char>(s[right])]++ == 0) ++distinct;
        while (distinct > 2)
            if (--freq[static_cast<unsigned char>(s[left++])] == 0) --distinct;
        best = std::max(best, right - left + 1);
    }
    return best;
}

int main() {
    std::cout << longestTwoDistinct("eceba") << ' ' << longestTwoDistinct("ccaabbb") << ' '
              << longestTwoDistinct("") << '\n';
}
```

```output
3 5 0
```

> **Pitfall:** windows break when the condition isn't monotone. "Longest subarray with sum exactly `k`"
> with **negative numbers** allowed is *not* a window problem: adding an element can decrease the sum, so
> "invalid now" doesn't mean "invalid if extended". That one needs prefix sums and a hash map (lesson 3).
> Say this in the interview when the interviewer changes "positive integers" to "integers".

:::quiz
"Given an array of **positive** integers and a target `S`, find the length of the shortest contiguous
subarray whose sum is at least `S`." Which approach fits?

- [ ] Sort, then two pointers from both ends
- [x] A variable sliding window: grow right, shrink left while the sum stays ≥ `S`
- [ ] A fixed window of every possible length
- [ ] Hash map of prefix sums only

The elements are positive, so extending a window only increases its sum: the monotone condition a window
needs. Sorting would destroy contiguity.
:::

:::quiz
Same problem, but the integers can be **negative**. What changes?

- [ ] Nothing, the window still works
- [x] The window no longer works: shrinking can increase the sum, so you need prefix sums with a monotonic deque or an ordered structure
- [ ] Sorting the array first fixes it
- [ ] Use a fixed window of length `S`

With negatives, "the window's sum dropped below `S`" doesn't imply that a longer window starting at the
same place is also below `S`. The monotonicity is gone.
:::

## How to recognize this pattern

- **Contiguous** subarray or substring + "longest", "shortest", "at most `k`" or "every window of size
  `k`" → sliding window. Check the condition is monotone (non-negative values, "at most" constraints).
- A **pair or triple** in a **sorted** array (or one you may sort) with a sum/difference condition → two
  pointers from the ends.
- "In place", "without extra space", "remove/compact elements" → read/write pointers.
- The brute force is "for every `i`, for every `j > i`" and the inner loop's work for `i + 1` overlaps the
  work for `i` → reuse it with a moving left pointer.

## Exercises

:::exercise Most vowels in a window {easy}
**Input:** a lowercase string `s` (`1 ≤ |s| ≤ 10⁵`) and an integer `k` (`1 ≤ k ≤ |s|`).

**Output:** the maximum number of vowels (`a e i o u`) in any substring of `s` of length exactly `k`.

**Example:** `abciiidef 3` prints `3` (`"iii"`).

Use a fixed window: `O(|s|)`, not `O(|s| · k)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string s;
    int k;
    std::cin >> s >> k;
    int best = 0;
    std::cout << best << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>

bool isVowel(char c) { return c == 'a' || c == 'e' || c == 'i' || c == 'o' || c == 'u'; }

int main() {
    std::string s;
    int k;
    std::cin >> s >> k;
    int count = 0, best = 0;
    for (int i = 0; i < static_cast<int>(s.size()); ++i) {
        count += isVowel(s[i]);
        if (i >= k) count -= isVowel(s[i - k]);
        if (i >= k - 1) best = std::max(best, count);
    }
    std::cout << best << '\n';
}
```

```stdin
abciiidef 3
```

```expected
3
```

```stdin
leetcode 3
```

```expected
2
```

```stdin
rhythm 2
```

```expected hidden
0
```

```stdin
aeiou 5
```

```expected hidden
5
```
:::

:::exercise Longest run after k replacements {medium}
**Input:** a string `s` of uppercase letters (`1 ≤ |s| ≤ 10⁵`) and `k` (`0 ≤ k ≤ |s|`).

**Output:** the length of the longest substring that can be turned into a single repeated letter by
changing **at most `k`** of its characters.

**Examples:** `ABAB 2` prints `4`; `AABABBA 1` prints `4` (`"ABBB"` → `"BBBB"`).

A window is valid when `length - (count of its most frequent letter) ≤ k`. Keep a frequency array for the
window. (Interview follow-up worth knowing: you never need to *decrease* the stored maximum frequency when
shrinking, because only a larger maximum can produce a longer answer.)

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string s;
    int k;
    std::cin >> s >> k;
    std::cout << k << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>

int main() {
    std::string s;
    int k;
    std::cin >> s >> k;
    int freq[26] = {};
    int maxFreq = 0, best = 0;
    for (int right = 0, left = 0; right < static_cast<int>(s.size()); ++right) {
        maxFreq = std::max(maxFreq, ++freq[s[right] - 'A']);
        while (right - left + 1 - maxFreq > k) --freq[s[left++] - 'A'];
        best = std::max(best, right - left + 1);
    }
    std::cout << best << '\n';
}
```

```hint
The number of characters you must change in a window is its length minus the count of its most common
letter. Grow the window on the right; while that number exceeds `k`, shrink it from the left.
```

```stdin
ABAB 2
```

```expected
4
```

```stdin
AABABBA 1
```

```expected
4
```

```stdin
ABCDE 0
```

```expected hidden
1
```

```stdin
ABCDE 5
```

```expected hidden
5
```

```stdin
BAAAABBBBBBAAABBBBBBBAAABBCCCBBB 3
```

```expected hidden
16
```
:::

:::exercise Unique triplets summing to zero {hard}
Find all **distinct** triplets of values `(x, y, z)` with `x ≤ y ≤ z` that occur at three different
positions of the array and satisfy `x + y + z = 0`.

**Input:** either `n` followed by `n` integers, or the line `gen n V seed`, in which case
`a[i] = next() % (2V + 1) - V` (in signed 64-bit, after the remainder) for `i = 0..n-1`, with the track's
splitmix64 `next()`. `3 ≤ n ≤ 5000`, `|a[i]| ≤ 10⁹`.

**Output:** first line: the number of distinct triplets. Then the first `min(count, 5)` triplets in
lexicographic order, one per line as `x y z`.

**Example:** `-1 0 1 2 -1 -4` has two triplets, `-1 -1 2` and `-1 0 1`.

An `O(n³)` triple loop times out on the hidden `gen` test with `n = 5000`; sort, fix the first element
and run two pointers on the rest for `O(n²)`. Mind the sum: three values of 10⁹ overflow `int`.

**Follow-up:** How do you skip duplicates without a `std::set` of triplets? What changes for "closest sum to
a target" (3Sum Closest) or for four numbers (4Sum)?

```cpp starter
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
        for (long long i = 0; i < n; ++i)
            a.push_back(static_cast<long long>(next() % static_cast<std::uint64_t>(2 * V + 1)) - V);
    } else {
        a.resize(std::stoi(first));
        for (auto& x : a) std::cin >> x;
    }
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
        for (long long i = 0; i < n; ++i)
            a.push_back(static_cast<long long>(next() % static_cast<std::uint64_t>(2 * V + 1)) - V);
    } else {
        a.resize(std::stoi(first));
        for (auto& x : a) std::cin >> x;
    }
    std::sort(a.begin(), a.end());
    int n = static_cast<int>(a.size());
    long long count = 0;
    std::vector<std::vector<long long>> firstFew;
    for (int i = 0; i + 2 < n; ++i) {
        if (i > 0 && a[i] == a[i - 1]) continue;       // same first value: same triplets
        int lo = i + 1, hi = n - 1;
        while (lo < hi) {
            long long sum = a[i] + a[lo] + a[hi];
            if (sum < 0) {
                ++lo;
            } else if (sum > 0) {
                --hi;
            } else {
                ++count;
                if (firstFew.size() < 5) firstFew.push_back({a[i], a[lo], a[hi]});
                long long y = a[lo], z = a[hi];
                while (lo < hi && a[lo] == y) ++lo;       // skip duplicates of the middle value
                while (lo < hi && a[hi] == z) --hi;
            }
        }
    }
    std::cout << count << '\n';
    for (const auto& t : firstFew) std::cout << t[0] << ' ' << t[1] << ' ' << t[2] << '\n';
}
```

```hint
After sorting, triplets found with increasing first index `i`, and for each `i` with increasing middle
value, come out in lexicographic order already.
```

```hint
Skip duplicates in two places: equal values for the first element (`a[i] == a[i-1]`), and, after finding a
triplet, all copies of the middle and last values.
```

```stdin
6
-1 0 1 2 -1 -4
```

```expected
2
-1 -1 2
-1 0 1
```

```stdin
5
0 0 0 0 0
```

```expected
1
0 0 0
```

```stdin
3
1000000000 1000000000 -1000000000
```

```expected hidden
0
```

```stdin
10
-4 -2 -2 -2 0 1 2 2 2 6
```

```expected hidden
3
-4 -2 6
-4 2 2
-2 0 2
```

```stdin
gen 5000 3000 7
```

```expected hidden
813830
-2999 -1 3000
-2999 9 2990
-2999 11 2988
-2999 20 2979
-2999 21 2978
```
:::
