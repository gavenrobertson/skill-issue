---
title: Measuring Correctly
summary: How to time code with std::chrono without fooling yourself - warm-up, repetitions, min and median, keeping the optimizer from deleting your benchmark - and why Big-O is only half the story once constant factors and small inputs enter the picture.
---

## Rule zero: measure, don't guess

Programmers are famously bad at guessing where time goes. The slow part is rarely where you expect,
and "optimizations" made on intuition often make code slower and always make it harder to read. The
workflow of performance engineering is:

1. **Measure** the real program on realistic input, and find the hot spot (a profiler such as `perf`
   on Linux shows where time goes, function by function and even instruction by instruction).
2. **Form a hypothesis** about why it's slow (too much work? cache misses? branch mispredictions?
   allocations? lock contention?).
3. **Change one thing** and measure again. Keep it only if it's measurably better.

This module teaches the hypotheses: how caches, branches, allocations and the optimizer affect speed.
This lesson teaches the measuring, because a wrong measurement is worse than none.

## Timing with `std::chrono`

Use `std::chrono::steady_clock`: it's **monotonic** (never jumps backwards when the system clock is
adjusted). `system_clock` is wall-clock time and can jump; `high_resolution_clock` is usually an alias of
one of the two, so don't rely on it.

```cpp run
#include <chrono>
#include <iostream>
#include <numeric>
#include <vector>

int main() {
    std::vector<int> v(1'000'000);
    std::iota(v.begin(), v.end(), 0);

    const auto start = std::chrono::steady_clock::now();
    const long long sum = std::accumulate(v.begin(), v.end(), 0LL);
    const auto stop = std::chrono::steady_clock::now();

    const std::chrono::duration<double, std::micro> us = stop - start;   // floating-point microseconds
    const auto ns = std::chrono::duration_cast<std::chrono::nanoseconds>(stop - start);
    std::cout << "sum " << sum << " took " << us.count() << " us (" << ns.count() << " ns)\n";
}
```

This prints a timing, so your numbers will differ every run. That variation is the first lesson: **one
measurement means almost nothing.**

## Why single measurements lie

- **Warm-up.** The first run pays for page faults (the OS maps memory lazily), cold caches, cold branch
  predictors and lazy initialization. Run the code a few times before measuring.
- **Noise.** Other processes, interrupts, CPU frequency changes (turbo boost, thermal throttling) all add
  time, never subtract it. Repeat many times and report the **minimum** (the run with the least
  interference: best for comparing two versions of a micro-benchmark) and the **median** (robust typical
  time). The mean is dragged up by outliers.
- **Timer resolution and overhead.** `now()` costs tens of nanoseconds. Never time a single tiny
  operation; time a loop of many and divide.
- **Unrealistic input.** Data that fits in cache, sorted data, or the same key every time can be
  dramatically faster than production data.

## The optimizer deletes your benchmark

The compiler only has to preserve *observable behavior*. A result that's never used is dead code, and
a loop over constants can be computed at compile time:

```cpp
auto start = std::chrono::steady_clock::now();
long long sum = 0;
for (int i = 0; i < 1'000'000; ++i) sum += i;   // at -O2: sum = 499999500000, computed at compile time
auto stop = std::chrono::steady_clock::now();    // ...or deleted entirely if sum is never used
```

Benchmarks report "0 ns" this way all the time. Defenses:

- **Use the result**: print it, or fold it into a checksum you print.
- **Hide the input from the compiler**: read it from input, or generate it at run time.
- **A "do not optimize" barrier.** Benchmark libraries (Google Benchmark, nanobench) provide
  `DoNotOptimize(value)`, built on an empty inline-assembly statement that the compiler must assume reads
  the value and touches memory:

```cpp
template <typename T>
inline void do_not_optimize(T const& value) {
    asm volatile("" : : "r,m"(value) : "memory");   // GCC/Clang: "value is used, memory may change"
}
```

A complete mini-harness: warm up, repeat, report min and median, and consume the result. (Timings again,
so no fixed output.)

```cpp run
#include <algorithm>
#include <chrono>
#include <cstdint>
#include <iostream>
#include <vector>

template <typename T>
inline void do_not_optimize(T const& value) {
    asm volatile("" : : "r,m"(value) : "memory");
}

template <typename F>
void bench(const char* name, F f, int reps = 21) {
    for (int i = 0; i < 3; ++i) do_not_optimize(f());   // warm-up
    std::vector<double> ns;
    for (int i = 0; i < reps; ++i) {
        const auto t0 = std::chrono::steady_clock::now();
        do_not_optimize(f());
        const auto t1 = std::chrono::steady_clock::now();
        ns.push_back(std::chrono::duration<double, std::nano>(t1 - t0).count());
    }
    std::sort(ns.begin(), ns.end());
    std::cout << name << ": min " << ns.front() / 1000 << " us, median " << ns[ns.size() / 2] / 1000 << " us\n";
}

int main() {
    std::vector<std::uint32_t> data(200'000);
    std::uint32_t x = 12345;
    for (auto& d : data) d = x = x * 1664525u + 1013904223u;   // run-time data the compiler can't fold

    bench("sum", [&] {
        std::uint64_t s = 0;
        for (auto d : data) s += d;
        return s;
    });
    bench("sum of odd", [&] {
        std::uint64_t s = 0;
        for (auto d : data)
            if (d & 1) s += d;
        return s;
    });
}
```

> **Note:** Always benchmark optimized builds (`-O2` or `-O3`, plus `-DNDEBUG` if you use `assert`).
> Debug builds can be 10 to 100 times slower, and not uniformly so: what's slow at `-O0` says little about
> what's slow at `-O2`.

:::quiz
A benchmark of a function `f(int)` reports 0.3 ns per call, faster than one CPU cycle. What's the most
likely explanation?

- [ ] The CPU executed many calls in parallel.
- [x] The compiler inlined `f`, saw the result was unused (or constant), and removed the work.
- [ ] `steady_clock` has too low a resolution.
- [ ] The function was cached.

Sub-cycle "timings" are the classic sign of dead-code elimination or constant folding. Consume the result
(print it, or pass it to a `do_not_optimize` barrier) and make the input unknown at compile time.
:::

## Big-O versus constant factors

Big-O describes how cost **grows**; it hides the constant factors, and for small and medium `n` the
constants decide. Some facts that surprise people:

- **Linear search beats binary search** on small sorted arrays (up to roughly 32-64 elements): it's a
  tight, predictable, vectorizable loop, while binary search mispredicts a branch every step.
- **Insertion sort beats merge sort** for tiny inputs, which is why every production sort (introsort in
  `std::sort`, Timsort) switches to insertion sort below about 16 elements.
- **A sorted `std::vector` with binary search beats `std::map`** for lookups in read-mostly data: the same
  O(log n), but contiguous memory instead of a pointer chase through scattered nodes.
- **`std::list` loses to `std::vector`** even for insertions in the middle, unless the list is huge and
  you already hold the iterator: finding the position in a list is a cache miss per node.

Counting operations is a good way to see constants without timing noise. Here insertion sort does far
fewer comparisons than merge sort on an almost sorted input, despite being O(n²):

```cpp run
#include <iostream>
#include <vector>

long long comparisons = 0;
bool less(int a, int b) { ++comparisons; return a < b; }

void insertion_sort(std::vector<int>& v) {
    for (std::size_t i = 1; i < v.size(); ++i)
        for (std::size_t j = i; j > 0 && less(v[j], v[j - 1]); --j) std::swap(v[j], v[j - 1]);
}

void merge_sort(std::vector<int>& v, std::size_t lo, std::size_t hi, std::vector<int>& tmp) {
    if (hi - lo < 2) return;
    const std::size_t mid = (lo + hi) / 2;
    merge_sort(v, lo, mid, tmp);
    merge_sort(v, mid, hi, tmp);
    std::size_t i = lo, j = mid, k = lo;
    while (i < mid && j < hi) tmp[k++] = less(v[j], v[i]) ? v[j++] : v[i++];
    while (i < mid) tmp[k++] = v[i++];
    while (j < hi) tmp[k++] = v[j++];
    for (k = lo; k < hi; ++k) v[k] = tmp[k];
}

int main() {
    std::vector<int> almost(1000);
    for (int i = 0; i < 1000; ++i) almost[i] = i;
    std::swap(almost[10], almost[11]);
    std::swap(almost[500], almost[502]);

    auto a = almost;
    comparisons = 0;
    insertion_sort(a);
    std::cout << "insertion sort: " << comparisons << " comparisons\n";

    auto b = almost;
    std::vector<int> tmp(b.size());
    comparisons = 0;
    merge_sort(b, 0, b.size(), tmp);
    std::cout << "merge sort:     " << comparisons << " comparisons\n";
}
```

```output
insertion sort: 1003 comparisons
merge sort:     4934 comparisons
```

On random input the picture flips completely (insertion sort needs about n²/4 = 250 000 comparisons),
which is the other lesson: **performance depends on the data**, so benchmark with realistic data.

:::quiz
You replace a `std::map<int, int>` holding 50 entries with a `std::vector<std::pair<int, int>>` that you
search linearly. Lookups get faster. Why is that plausible, even though O(n) is "worse" than O(log n)?

- [x] 50 pairs fit in a few cache lines and are scanned sequentially, while each map node is a separate heap allocation reached by a pointer.
- [x] The linear scan's loop branch is predictable, and the compiler can vectorize the comparisons.
- [ ] `std::map` lookups are actually O(n).
- [ ] Vectors are always faster than maps.

For small `n`, the constant factors (cache misses per node, mispredicted branches) dominate. For 50 000
entries the map (or a sorted vector with binary search) would win easily.
:::

:::exercise Summarize benchmark samples {easy}
Benchmark tools turn raw samples into a few robust numbers. Given timing samples in nanoseconds, drop the
first `W` samples (warm-up), then print the **minimum**, the **median** and the **mean** of the rest.

The median of an even number of samples is the average of the two middle ones. Print the median and mean
with exactly one digit after the decimal point (`std::fixed`, `std::setprecision(1)`), and the minimum as
an integer.

**Input:** `n W` (`0 <= W < n`), then `n` non-negative integer samples.
**Output:** `min A median M mean E` on one line.

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    int n, W;
    std::cin >> n >> W;
}
```

```cpp solution
#include <algorithm>
#include <iomanip>
#include <iostream>
#include <numeric>
#include <vector>

int main() {
    std::size_t n, W;
    std::cin >> n >> W;
    std::vector<long long> s(n);
    for (auto& x : s) std::cin >> x;
    s.erase(s.begin(), s.begin() + static_cast<std::ptrdiff_t>(W));   // drop the warm-up runs
    std::sort(s.begin(), s.end());

    const std::size_t m = s.size();
    const double median = m % 2 ? static_cast<double>(s[m / 2]) : (s[m / 2 - 1] + s[m / 2]) / 2.0;
    const double mean = static_cast<double>(std::accumulate(s.begin(), s.end(), 0LL)) / static_cast<double>(m);
    std::cout << std::fixed << std::setprecision(1) << "min " << s.front() << " median " << median << " mean "
              << mean << '\n';
}
```

```hint
Erase the first `W` elements **before** sorting (they're the first `W` in time order, not the largest).
```

```hint
Watch out for integer division when averaging the two middle samples: divide by `2.0`.
```

```stdin
7 2
900 850 120 100 130 110 400
```

```expected
min 100 median 120.0 mean 172.0
```

```stdin
4 0
10 20 30 41
```

```expected
min 10 median 25.0 mean 25.2
```

```stdin
1 0
5
```

```expected hidden
min 5 median 5.0 mean 5.0
```

```stdin
6 1
1000000000000 3 3 4 4 1000000000000
```

```expected hidden
min 3 median 4.0 mean 200000000002.8
```

```checks
must setprecision :: Format the median and mean with setprecision.
```
:::

:::exercise Comparisons of a hybrid sort {medium}
Count comparisons to see constant factors without timing noise. Implement a **hybrid merge sort**: like
the merge sort above, but ranges with fewer than `K` elements are sorted with insertion sort (the same
insertion sort as in the lesson: compare `v[j] < v[j-1]`, swap, move left). `K = 1` (or `2`) means plain
merge sort, since ranges of 0 or 1 elements need no work.

The merge step compares `v[j] < v[i]` (right element first) exactly as in the lesson, and stops comparing
when either half is exhausted. Count every comparison of two elements.

**Input:** `n`, then `n` integers, then `q`, then `q` cutoffs `K` (`K >= 1`).
**Output:** for each cutoff, `K=k: c comparisons`. Sort a fresh copy of the input for each cutoff.

```cpp starter
#include <iostream>
#include <vector>

int main() {
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <utility>
#include <vector>

long long comparisons = 0;
bool less(int a, int b) {
    ++comparisons;
    return a < b;
}

void insertion_sort(std::vector<int>& v, std::size_t lo, std::size_t hi) {
    for (std::size_t i = lo + 1; i < hi; ++i)
        for (std::size_t j = i; j > lo && less(v[j], v[j - 1]); --j) std::swap(v[j], v[j - 1]);
}

void hybrid_sort(std::vector<int>& v, std::size_t lo, std::size_t hi, std::vector<int>& tmp, std::size_t K) {
    if (hi - lo < 2) return;
    if (hi - lo < K) {
        insertion_sort(v, lo, hi);
        return;
    }
    const std::size_t mid = (lo + hi) / 2;
    hybrid_sort(v, lo, mid, tmp, K);
    hybrid_sort(v, mid, hi, tmp, K);
    std::size_t i = lo, j = mid, k = lo;
    while (i < mid && j < hi) tmp[k++] = less(v[j], v[i]) ? v[j++] : v[i++];
    while (i < mid) tmp[k++] = v[i++];
    while (j < hi) tmp[k++] = v[j++];
    for (k = lo; k < hi; ++k) v[k] = tmp[k];
}

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<int> input(n);
    for (int& x : input) std::cin >> x;
    int q;
    std::cin >> q;
    while (q--) {
        std::size_t K;
        std::cin >> K;
        std::vector<int> v = input, tmp(n);
        comparisons = 0;
        hybrid_sort(v, 0, n, tmp, K);
        std::cout << "K=" << K << ": " << comparisons << " comparisons\n";
    }
}
```

```hint
Order of checks in `hybrid_sort`: ranges of size 0 or 1 return immediately, then ranges smaller than `K`
use insertion sort, otherwise split at `mid = (lo + hi) / 2`.
```

```hint
Insertion sort on a sub-range must stop at `lo`, not at 0: the loop is `for (j = i; j > lo && less(v[j], v[j-1]); --j)`.
```

```stdin
8
5 2 7 1 8 3 6 4
3
1 4 16
```

```expected
K=1: 17 comparisons
K=4: 17 comparisons
K=16: 18 comparisons
```

```stdin
6
1 2 3 4 5 6
2
2 100
```

```expected
K=2: 7 comparisons
K=100: 5 comparisons
```

```stdin
0
2
1 8
```

```expected hidden
K=1: 0 comparisons
K=8: 0 comparisons
```

```stdin
10
9 8 7 6 5 4 3 2 1 0
4
1 3 6 11
```

```expected hidden
K=1: 19 comparisons
K=3: 19 comparisons
K=6: 25 comparisons
K=11: 45 comparisons
```
:::
