---
title: Talking Through Complexity
summary: How to state time and space complexity the way interviewers expect, naming every variable, reading the constraints as a hint, spotting the hidden costs of C++ library calls, and the generated large inputs this track uses.
---

Every coding interview ends with *"What is the time and space complexity?"* and many begin there too:
the constraints tell you which complexity the interviewer is hoping for. Saying it well is a skill
separate from knowing it. (For the theory of Big-O, amortized analysis and recurrences, see the
**Algorithms** track, module 1.)

## Say it precisely

A good complexity statement names **every input variable**, gives **time and space separately**, and
says **what dominates**:

> "Sorting is `O(n log n)`, then one pass is `O(n)`, so `O(n log n)` time overall. Extra space is `O(n)`
> for the hash map; the output itself is not counted."

Common traps when stating complexity:

- **Collapsing variables.** A grid is `R × C`, not `n`. A list of `n` words of length up to `L` costs
  `O(n · L)` to read, and sorting them is `O(n log n · L)` because each comparison compares strings.
- **Forgetting the recursion stack.** A recursive DFS on a tree of height `h` uses `O(h)` space, which is
  `O(n)` for a degenerate (path-shaped) tree.
- **Average vs worst case.** `std::unordered_map` is `O(1)` *on average*; say so. Quicksort-like
  `std::nth_element` is linear on average.
- **Amortized costs.** `push_back` on a `std::vector` is amortized `O(1)` even though a single call can
  copy the whole buffer.
- **Output size.** Generating all subsets is `Ω(2ⁿ · n)` no matter how clever you are, because that is how
  big the output is.

## Constraints are a hint

Interviewers and judges choose the input limits so that the intended solution fits comfortably and the
naive one doesn't. A rough C++ budget is **10⁸ simple operations per second**:

| Largest `n` | Complexity that usually fits | Typical technique |
| --- | --- | --- |
| 10-12 | `O(n!)` | permutations, brute force |
| 20-25 | `O(2ⁿ)`, `O(2ⁿ · n)` | subsets, bitmask DP |
| 400-500 | `O(n³)` | triple loops, interval DP, Floyd-Warshall |
| 5 000-10 000 | `O(n²)` | all pairs, 2D DP |
| 10⁵-10⁶ | `O(n log n)` | sorting, heaps, binary search, ordered maps |
| 10⁷-10⁸ | `O(n)` | one pass, two pointers, hashing, prefix sums |
| beyond | `O(log n)`, `O(1)` | math, binary search on the answer |

When an interviewer says "`n` up to 10⁵", they are telling you that `O(n²)` is the brute force and that
they want `O(n log n)` or better. When they say "the array is small, at most 20", they are hinting at
exponential search.

:::quiz
A problem says `1 ≤ n ≤ 2·10⁵` and asks for the number of pairs `(i, j)` with some property. Which
approach should you aim for?

- [ ] Check all pairs: `n²/2 = 2·10¹⁰`, fine in C++
- [x] Something around `O(n log n)`, such as sorting plus binary search or two pointers
- [ ] Bitmask enumeration
- [ ] It depends only on the memory limit

`2·10¹⁰` simple operations is minutes, not seconds. The answer (the count) may be about `n²/2`, which still
fits in a `long long`, but you have to *count* the pairs without *enumerating* them.
:::

## Hidden costs in C++

Interviewers love asking "what is the complexity of *this line*?" because many innocent-looking calls are
linear:

| Code | Cost | Why |
| --- | --- | --- |
| `v.erase(v.begin())` | `O(n)` | shifts every remaining element left |
| `v.insert(v.begin(), x)` | `O(n)` | shifts every element right |
| `s = s + c;` | `O(len)` | builds a whole new string; use `s += c` (amortized `O(1)`) |
| `s.substr(i, k)` | `O(k)` | copies; `std::string_view` doesn't |
| `std::find(v.begin(), v.end(), x)` | `O(n)` | linear scan; a set is `O(log n)` |
| `m[key]` on `std::map` | `O(log n)` | a balanced tree, and it **inserts** missing keys |
| `std::count(...)`, `std::accumulate(...)` | `O(n)` | they read the whole range |
| passing `std::vector<int> v` by value | `O(n)` | copies; pass `const std::vector<int>&` |

A loop that calls any of these `n` times is `O(n²)`. The textbook trap is processing a queue with a
vector:

```cpp
while (!q.empty()) {
    int job = q.front();
    q.erase(q.begin());      // O(n) every time: the loop is O(n²)
    // ...
}
```

`std::deque` (or `std::queue`) pops from the front in `O(1)`; so does keeping a `head` index into the
vector instead of erasing.

:::quiz
What is the time complexity of this function, for a string of length `n`?

```cpp
std::string reversed(const std::string& s) {
    std::string out;
    for (char c : s) out = c + out;
    return out;
}
```

- [ ] `O(n)`
- [ ] `O(n log n)`
- [x] `O(n²)`
- [ ] `O(1)` amortized per character

`c + out` creates a new string of length `|out| + 1` on every iteration: `1 + 2 + ... + n = O(n²)`. Use
`std::string(s.rbegin(), s.rend())` or `std::reverse`.
:::

:::quiz
`words` holds `n` strings, each of length at most `L`. What does `std::sort(words.begin(), words.end())` cost?

- [ ] `O(n log n)`
- [x] `O(n log n · L)`
- [ ] `O(n · L)`
- [ ] `O(L log L)`

There are `O(n log n)` comparisons and each string comparison may read up to `L` characters.
:::

## Large inputs in this track: the generator

Interview judges test your code on inputs far too large to paste. Several problems in this track
therefore accept the input in two forms: either the values are listed, or a line like `gen n seed` asks you
to **generate** them with the **splitmix64** generator:

```cpp
std::uint64_t state = seed;                          // from <cstdint>
auto next = [&state]() -> std::uint64_t {
    std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
};
```

Unsigned arithmetic wraps around modulo 2⁶⁴ by definition, so the sequence is identical on every compiler
and platform (unlike `rand()` or `std::uniform_int_distribution`, whose results are not specified by the
standard). Each problem says how to turn `next()` into values, for example `a[i] = next() % 100`:

```cpp run
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t state = 42;
    auto next = [&state]() -> std::uint64_t {
        std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    };
    for (int i = 0; i < 10; ++i) std::cout << next() % 100 << ' ';
    std::cout << '\n';
}
```

```output
13 91 58 64 50 62 25 8 5 74
```

When a spec says "an `O(n²)` solution will time out", the hidden tests really do generate `n = 2·10⁵`
values: that is 2·10¹⁰ pair checks.

## Exercises

:::exercise Budget from constraints {medium}
Given `n`, decide which complexity class is the slowest one that still fits the budget of **10⁸
operations**.

The classes, from slowest to fastest, and their operation counts are:

| Class | Count |
| --- | --- |
| `O(n!)` | `n!` |
| `O(2^n)` | `2ⁿ` |
| `O(n^3)` | `n³` |
| `O(n^2)` | `n²` |
| `O(n log n)` | `n · max(1, ⌈log₂ n⌉)` |
| `O(n)` | `n` |
| `O(log n)` | `max(1, ⌈log₂ n⌉)` |

**Input:** several lines, each with one integer `n` (`1 ≤ n ≤ 10¹⁸`).

**Output:** for each `n`, the first class in the table whose count is `≤ 10⁸`, written exactly as in the
first column.

**Example:** `10` prints `O(n!)` (3 628 800 operations); `12` prints `O(2^n)` (`12!` is 479 001 600 but
`2¹²` is 4096).

Careful: `n³` overflows even `unsigned long long` for `n = 10⁷`, and `2ⁿ` for `n ≥ 64`. Compare without
overflowing: stop multiplying as soon as the product exceeds the budget.

```cpp starter
#include <iostream>

int main() {
    long long n;
    while (std::cin >> n) {
        std::cout << "O(n)\n";
    }
}
```

```cpp solution
#include <iostream>

const unsigned long long kBudget = 100000000ULL;

// product of `count` factors produced by f(i), or kBudget + 1 if it exceeds the budget
template <typename F>
unsigned long long cappedProduct(unsigned long long count, F f) {
    unsigned long long p = 1;
    for (unsigned long long i = 1; i <= count; ++i) {
        unsigned long long x = f(i);
        if (x > kBudget || p > kBudget / x) return kBudget + 1;
        p *= x;
    }
    return p;
}

unsigned long long ceilLog2(unsigned long long n) {
    unsigned long long k = 0;
    while ((1ULL << k) < n) ++k;   // n <= 10^18 < 2^60, so k stays below 64
    return k;
}

int main() {
    unsigned long long n;
    while (std::cin >> n) {
        unsigned long long lg = ceilLog2(n) == 0 ? 1 : ceilLog2(n);
        auto fits = [](unsigned long long c) { return c <= kBudget; };
        if (fits(cappedProduct(n, [](unsigned long long i) { return i; }))) std::cout << "O(n!)\n";
        else if (fits(cappedProduct(n, [](unsigned long long) { return 2ULL; }))) std::cout << "O(2^n)\n";
        else if (fits(cappedProduct(3, [n](unsigned long long) { return n; }))) std::cout << "O(n^3)\n";
        else if (fits(cappedProduct(2, [n](unsigned long long) { return n; }))) std::cout << "O(n^2)\n";
        else if (n <= kBudget && n * lg <= kBudget) std::cout << "O(n log n)\n";
        else if (n <= kBudget) std::cout << "O(n)\n";
        else std::cout << "O(log n)\n";
    }
}
```

```hint
To test `a * b <= B` without computing `a * b`, test `a <= B / b` (integer division, `b > 0`). Apply it at
every step of a running product.
```

```hint
`n!` grows so fast that for any `n ≥ 12` it exceeds the budget; the capped product stops after a few
steps, so even `n = 10¹⁸` is cheap.
```

```stdin
10
12
```

```expected
O(n!)
O(2^n)
```

```stdin
1
11
26
27
464
465
10000
10001
```

```expected
O(n!)
O(n!)
O(2^n)
O(n^3)
O(n^3)
O(n^2)
O(n^2)
O(n log n)
```

```stdin
4347826
4347827
100000000
100000001
1000000000000000000
2
```

```expected hidden
O(n log n)
O(n)
O(n)
O(log n)
O(log n)
O(n!)
```
:::

:::exercise Undo the front erases {medium}
The starter is a **correct** round-robin scheduler that is far too slow. Make it fast without changing what
it prints.

`n` jobs with ids `1..n` wait in a queue; job `i` needs `d[i]` time units. The scheduler repeatedly takes
the job at the front, runs it for one unit, and, if it still needs time, puts it at the back of the queue.
A job **finishes** when its last unit runs.

**Input:** either `n` followed by the `n` durations, or the line `gen n seed`, in which case the durations
are `d[i] = next() % 3 + 1` for `i = 1..n` in order, using the lesson's splitmix64 `next()`.
`1 ≤ n ≤ 2·10⁵`.

**Output:** two lines: the ids of the first `min(n, 10)` jobs to finish, separated by spaces, and the
checksum `Σ k · id_k` where `id_k` is the `k`-th job to finish (`k = 1..n`).

**Example:** durations `2 1 3` run as `1 2 3 1 3 3`: job 2 finishes first, then job 1, then job 3, so the
output is `2 1 3` and `1·2 + 2·1 + 3·3 = 13`.

The starter calls `erase(begin())` up to 6·10⁵ times on a vector of up to 2·10⁵ elements: about 10¹¹
element moves, which times out on the hidden `gen` test.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    std::vector<int> d;
    if (first == "gen") {
        std::uint64_t n, state;
        std::cin >> n >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (std::uint64_t i = 0; i < n; ++i) d.push_back(static_cast<int>(next() % 3 + 1));
    } else {
        int n = std::stoi(first);
        d.resize(n);
        for (auto& x : d) std::cin >> x;
    }
    std::vector<std::pair<int, int>> queue;   // (id, remaining)
    for (int i = 0; i < static_cast<int>(d.size()); ++i) queue.push_back({i + 1, d[i]});
    long long k = 0, checksum = 0;
    std::string firstTen;
    while (!queue.empty()) {
        auto [id, left] = queue.front();
        queue.erase(queue.begin());            // O(n) every time
        if (--left > 0) {
            queue.push_back({id, left});
        } else {
            ++k;
            checksum += k * id;
            if (k <= 10) firstTen += (k > 1 ? " " : "") + std::to_string(id);
        }
    }
    std::cout << firstTen << '\n' << checksum << '\n';
}
```

```cpp solution
#include <cstdint>
#include <deque>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string first;
    std::cin >> first;
    std::vector<int> d;
    if (first == "gen") {
        std::uint64_t n, state;
        std::cin >> n >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (std::uint64_t i = 0; i < n; ++i) d.push_back(static_cast<int>(next() % 3 + 1));
    } else {
        int n = std::stoi(first);
        d.resize(n);
        for (auto& x : d) std::cin >> x;
    }
    std::deque<std::pair<int, int>> queue;   // (id, remaining)
    for (int i = 0; i < static_cast<int>(d.size()); ++i) queue.push_back({i + 1, d[i]});
    long long k = 0, checksum = 0;
    std::string firstTen;
    while (!queue.empty()) {
        auto [id, left] = queue.front();
        queue.pop_front();                     // O(1)
        if (--left > 0) {
            queue.push_back({id, left});
        } else {
            ++k;
            checksum += k * id;
            if (k <= 10) firstTen += (k > 1 ? " " : "") + std::to_string(id);
        }
    }
    std::cout << firstTen << '\n' << checksum << '\n';
}
```

```hint
Only one line is the problem. Which container supports `O(1)` removal at the front *and* insertion at the
back?
```

```checks
mustnot erase\s*\(\s*\w+\s*\.\s*begin\s*\(\s*\)\s*\) :: Don't erase from the front of a vector: that is O(n) per call.
```

```stdin
3
2 1 3
```

```expected
2 1 3
13
```

```stdin
12
1 1 1 1 1 1 1 1 1 1 1 1
```

```expected
1 2 3 4 5 6 7 8 9 10
650
```

```stdin
gen 20 7
```

```expected hidden
1 2 3 4 6 8 13 15 16 5
2704
```

```stdin
gen 200000 2024
```

```expected hidden
3 13 15 17 18 20 23 24 25 28
2220009264211155
```
:::
