---
title: In-Place Array Tricks
summary: The O(1)-extra-space techniques interviewers ask for by name - read/write pointers, the Dutch national flag three-way partition, cyclic sort for values in 1..n, and rotation by three reversals - with the invariants you should state while coding them.
---

"Can you do it **in place**, with `O(1)` extra space?" is the follow-up that turns an easy hash-set
solution into a real question. In-place algorithms are short but easy to get subtly wrong, so the habit
that matters most here is **stating the invariant**: what is true about each region of the array between
the pointers, before and after every step.

## Read and write pointers

The simplest in-place pattern: `read` scans every element, `write` marks where the next element you keep
goes. Invariant: **`a[0..write)` holds exactly the kept elements seen so far, in order.**

```cpp run
#include <iostream>
#include <vector>

// Remove duplicates from a sorted array in place; return the new length.
int dedupeSorted(std::vector<int>& a) {
    int write = 0;
    for (int read = 0; read < static_cast<int>(a.size()); ++read)
        if (write == 0 || a[read] != a[write - 1]) a[write++] = a[read];
    return write;
}

int main() {
    std::vector<int> a = {0, 0, 1, 1, 1, 2, 2, 3, 3, 4};
    int len = dedupeSorted(a);
    for (int i = 0; i < len; ++i) std::cout << a[i] << ' ';
    std::cout << "(length " << len << ")\n";
}
```

```output
0 1 2 3 4 (length 5)
```

"Allow each value at most twice" is the same loop with `a[read] != a[write - 2]`: a nice follow-up that
checks whether you understood the invariant or memorized the code.

## Dutch national flag: three-way partition

*"Sort an array of 0s, 1s and 2s in one pass, in place."* (Dijkstra's Dutch national flag problem; it is
also the partition step of 3-way quicksort.) Keep three pointers and four regions:

```text
[0, lo)      all 0s
[lo, mid)    all 1s
[mid, hi]    not yet examined
(hi, n)      all 2s
```

Look at `a[mid]`: a 0 is swapped to `lo` (both advance), a 1 just extends the middle (`mid` advances), a 2 is
swapped to `hi` and `hi` retreats, but `mid` stays, because the element swapped in from `hi` hasn't been
examined yet. That last detail is the classic bug.

```cpp run
#include <iostream>
#include <utility>
#include <vector>

void sortColors(std::vector<int>& a) {
    int lo = 0, mid = 0, hi = static_cast<int>(a.size()) - 1;
    while (mid <= hi) {
        if (a[mid] == 0) std::swap(a[lo++], a[mid++]);
        else if (a[mid] == 1) ++mid;
        else std::swap(a[mid], a[hi--]);   // don't advance mid: the new a[mid] is unexamined
    }
}

int main() {
    std::vector<int> a = {2, 0, 2, 1, 1, 0, 2, 0};
    sortColors(a);
    for (int x : a) std::cout << x << ' ';
    std::cout << '\n';
}
```

```output
0 0 0 1 1 2 2 2
```

The same partition works for any three-way split: "less than `p`, equal to `p`, greater than `p`".

## Cyclic sort: values in `1..n`

When an array of length `n` holds values in `1..n` (or `0..n-1`), each value has a **home**: value `v`
belongs at index `v - 1`. Swap every element to its home until the current position holds its own value or
a value that can't be placed. Each swap puts one value home for good, so there are at most `n` swaps:
`O(n)` time, `O(1)` space. Afterwards, any index `i` that doesn't hold `i + 1` reveals a missing value, and
the value sitting there is a duplicate.

```cpp run
#include <iostream>
#include <utility>
#include <vector>

int main() {
    std::vector<int> a = {3, 1, 3, 4, 2, 6};   // values 1..6; one is duplicated, one is missing
    int n = static_cast<int>(a.size());
    for (int i = 0; i < n; ++i)
        while (a[i] != i + 1 && a[a[i] - 1] != a[i]) std::swap(a[i], a[a[i] - 1]);
    for (int i = 0; i < n; ++i)
        if (a[i] != i + 1) std::cout << "missing " << i + 1 << ", duplicate " << a[i] << '\n';
}
```

```output
missing 5, duplicate 3
```

> **Pitfall:** The guard `a[a[i] - 1] != a[i]` (the home already holds this value) is what stops an
> infinite loop on duplicates. And write `std::swap(a[i], a[a[i] - 1])`, never with a temporary that
> re-reads `a[i]` after modifying it.

## Rotation by three reversals

Rotating an array right by `k` with `O(1)` extra space: reverse the whole array, then reverse the first `k`
elements, then the rest. (The standard library has it too: `std::rotate(first, middle, last)` makes
`middle` the new first element.)

```cpp run
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    std::vector<int> a = {1, 2, 3, 4, 5, 6, 7};
    int k = 3 % static_cast<int>(a.size());
    std::reverse(a.begin(), a.end());              // 7 6 5 4 3 2 1
    std::reverse(a.begin(), a.begin() + k);        // 5 6 7 4 3 2 1
    std::reverse(a.begin() + k, a.end());          // 5 6 7 1 2 3 4
    for (int x : a) std::cout << x << ' ';
    std::cout << '\n';

    std::vector<int> b = {1, 2, 3, 4, 5, 6, 7};
    std::rotate(b.begin(), b.end() - k, b.end());  // the element at end()-k becomes first
    for (int x : b) std::cout << x << ' ';
    std::cout << '\n';
}
```

```output
5 6 7 1 2 3 4
5 6 7 1 2 3 4
```

:::quiz
In the Dutch national flag loop, why doesn't `mid` advance after swapping a 2 with `a[hi]`?

- [ ] It is an optimization; advancing would also be correct
- [x] The element that arrives at `mid` came from the unexamined region and may be a 0 or a 2
- [ ] Because `hi` already moved, `mid` would skip the end
- [ ] To keep the sort stable

Everything in `[mid, hi]` is unexamined. The swapped-in value must be classified on the next iteration.
Advancing `mid` would leave, for example, a 0 in the middle of the 1s.
:::

:::quiz
An array of length `n` contains values from `1..n`. Which question does **not** have an `O(n)` time,
`O(1)` extra space cyclic-sort solution?

- [ ] Find all the values that are missing
- [ ] Find all the values that appear twice
- [ ] Find the smallest missing positive integer
- [x] Find the k-th smallest value in an arbitrary array of integers

Cyclic sort needs the values to *be* their own indices. Arbitrary integers have no home slot; the k-th
smallest needs quickselect (`std::nth_element`).
:::

## How to recognize this pattern

- "In place", "`O(1)` extra space", "modify the input array" → read/write pointers or swaps.
- Exactly **three categories** to separate in one pass → Dutch national flag.
- "Values are in the range `1..n`" (or `0..n`), "find the missing / duplicate" → cyclic sort, or the
  index-marking trick (flip the sign of `a[v - 1]`).
- "Rotate", "shift by `k`", circular arrays → three reversals or `std::rotate`; normalize `k` modulo `n`
  first (it can be larger than `n`, or negative).

## Exercises

:::exercise Move the zeros {easy}
**Input:** `n` (`1 ≤ n ≤ 10⁵`), then `n` integers.

**Output:** the array after moving every `0` to the end while keeping the **relative order** of the
non-zero elements, on one line separated by spaces.

**Example:** `0 1 0 3 12` prints `1 3 12 0 0`.

Do it in place with a write pointer: copy each non-zero element to `a[write++]`, then fill the rest with
zeros.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (auto& x : a) std::cin >> x;
    // move zeros to the end in place
    for (int i = 0; i < n; ++i) std::cout << (i ? " " : "") << a[i];
    std::cout << '\n';
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (auto& x : a) std::cin >> x;
    int write = 0;
    for (int read = 0; read < n; ++read)
        if (a[read] != 0) a[write++] = a[read];
    while (write < n) a[write++] = 0;
    for (int i = 0; i < n; ++i) std::cout << (i ? " " : "") << a[i];
    std::cout << '\n';
}
```

```stdin
5
0 1 0 3 12
```

```expected
1 3 12 0 0
```

```stdin
1
0
```

```expected
0
```

```stdin
6
4 -2 0 0 0 -1
```

```expected hidden
4 -2 -1 0 0 0
```
:::

:::exercise Rotate by k {medium}
**Input:** `n` and `k` (`1 ≤ n ≤ 10⁵`, `|k| ≤ 10¹⁸`), then `n` integers.

**Output:** the array rotated **right** by `k` positions (a negative `k` rotates left by `|k|`), on one
line.

**Examples:** `n = 7, k = 3`, `1 2 3 4 5 6 7` prints `5 6 7 1 2 3 4`; `k = -1` prints `2 3 4 5 6 7 1`.

Normalize `k` into `[0, n)` first. Careful: in C++, `-1 % 7` is `-1`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    long long k;
    std::cin >> n >> k;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    for (int i = 0; i < n; ++i) std::cout << (i ? " " : "") << a[i];
    std::cout << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    int n;
    long long k;
    std::cin >> n >> k;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    int r = static_cast<int>(((k % n) + n) % n);   // right rotation amount in [0, n)
    std::reverse(a.begin(), a.end());
    std::reverse(a.begin(), a.begin() + r);
    std::reverse(a.begin() + r, a.end());
    for (int i = 0; i < n; ++i) std::cout << (i ? " " : "") << a[i];
    std::cout << '\n';
}
```

```hint
`((k % n) + n) % n` maps any `k` (negative or larger than `n`) into `[0, n)`. Rotating right by `r` is
reverse all, reverse the first `r`, reverse the rest.
```

```stdin
7 3
1 2 3 4 5 6 7
```

```expected
5 6 7 1 2 3 4
```

```stdin
7 -1
1 2 3 4 5 6 7
```

```expected
2 3 4 5 6 7 1
```

```stdin
3 1000000000000000000
10 20 30
```

```expected hidden
30 10 20
```

```stdin
1 -5
42
```

```expected hidden
42
```

```stdin
4 -1000000000000000001
1 2 3 4
```

```expected hidden
2 3 4 1
```
:::

:::exercise First missing positive {hard}
Find the smallest positive integer that does **not** occur in the array, in `O(n)` time and `O(1)` extra
space (you may modify the array).

**Input:** either `n` followed by `n` integers (`|a[i]| ≤ 10⁹`), or the line `gen n seed`, in which case
the array is a shuffled permutation of `1..n` with one element overwritten:

```cpp
// a = 1, 2, ..., n
for (long long i = n - 1; i >= 1; --i) std::swap(a[i], a[next() % (i + 1)]);
a[next() % n] = -1;
```

with the track's splitmix64 `next()`. `1 ≤ n ≤ 2·10⁵`.

**Output:** the smallest missing positive integer.

**Examples:** `1 2 0` prints `3`; `3 4 -1 1` prints `2`; `7 8 9 11 12` prints `1`.

Checking each candidate `1, 2, 3, ...` with a scan is `O(n²)` and times out on the hidden `gen` test with
`n = 2·10⁵`. Sorting is `O(n log n)`: say why it doesn't meet the bar, then use cyclic sort (the answer is
always in `1..n+1`, so values outside that range can be ignored).

**Follow-up:** Do it without swapping, by marking presence with signs. What has to happen to the
non-positive values first?

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    std::vector<long long> a;
    if (first == "gen") {
        long long n;
        std::uint64_t state;
        std::cin >> n >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (long long i = 1; i <= n; ++i) a.push_back(i);
        for (long long i = n - 1; i >= 1; --i) std::swap(a[i], a[next() % (i + 1)]);
        a[next() % n] = -1;
    } else {
        a.resize(std::stoi(first));
        for (auto& x : a) std::cin >> x;
    }
    std::cout << 1 << '\n';
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    std::vector<long long> a;
    if (first == "gen") {
        long long n;
        std::uint64_t state;
        std::cin >> n >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (long long i = 1; i <= n; ++i) a.push_back(i);
        for (long long i = n - 1; i >= 1; --i) std::swap(a[i], a[next() % (i + 1)]);
        a[next() % n] = -1;
    } else {
        a.resize(std::stoi(first));
        for (auto& x : a) std::cin >> x;
    }
    long long n = static_cast<long long>(a.size());
    for (long long i = 0; i < n; ++i)
        while (a[i] >= 1 && a[i] <= n && a[a[i] - 1] != a[i]) std::swap(a[i], a[a[i] - 1]);
    long long answer = n + 1;
    for (long long i = 0; i < n; ++i)
        if (a[i] != i + 1) {
            answer = i + 1;
            break;
        }
    std::cout << answer << '\n';
}
```

```hint
Only values in `1..n` can affect the answer. Put each such value `v` at index `v - 1` by swapping; skip
values out of range and values whose home already holds them (duplicates).
```

```hint
After the placement pass, the first index `i` with `a[i] != i + 1` gives the answer `i + 1`. If every slot
is correct, the answer is `n + 1`.
```

```stdin
3
1 2 0
```

```expected
3
```

```stdin
4
3 4 -1 1
```

```expected
2
```

```stdin
5
7 8 9 11 12
```

```expected
1
```

```stdin
6
1 1 2 2 3 3
```

```expected hidden
4
```

```stdin
5
5 4 3 2 1
```

```expected hidden
6
```

```stdin
gen 200000 77
```

```expected hidden
136249
```
:::
