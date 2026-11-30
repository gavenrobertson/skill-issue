---
title: Branch Prediction and Branchless Code
summary: Why an unpredictable if can cost more than the work inside it, the sorted-versus-unsorted experiment, branchless techniques (conditional moves, masks, arithmetic on booleans, lookup tables), [[likely]] and [[unlikely]], and when branchless code is slower.
---

## Pipelines guess

A CPU core works on many instructions at once: while one instruction executes, the next ones are already
being fetched and decoded, 15 to 20 pipeline stages deep, and a modern out-of-order core keeps a window of
hundreds of instructions in flight. When it reaches a conditional branch, it can't wait to know which way
it goes, so the **branch predictor** guesses and the core runs ahead **speculatively**. A correct guess
costs nothing. A wrong guess means throwing away all the speculative work and restarting from the right
place: about **15-20 cycles** per misprediction.

Predictors are very good at patterns: always taken, never taken, alternating, "taken every 4th time",
correlations with recent branches. They're helpless against **random** data. So the cost of an `if` depends
far more on its *predictability* than on its condition.

## The classic experiment

Summing the elements above a threshold is the same work on sorted and unsorted data, but on unsorted data
the branch goes randomly either way:

```cpp run
#include <algorithm>
#include <chrono>
#include <cstdint>
#include <iostream>
#include <vector>

long long sum_big(const std::vector<int>& v) {
    long long s = 0;
    for (int x : v)
        if (x >= 128) s += x;   // the branch in question
    return s;
}

int main() {
    std::vector<int> data(2'000'000);
    std::uint32_t r = 1;
    for (int& d : data) d = static_cast<int>((r = r * 1664525u + 1013904223u) >> 24);   // 0..255
    auto sorted = data;
    std::sort(sorted.begin(), sorted.end());

    for (auto* v : {&data, &sorted}) {
        const auto t0 = std::chrono::steady_clock::now();
        long long s = 0;
        for (int rep = 0; rep < 10; ++rep) s += sum_big(*v);
        const auto t1 = std::chrono::steady_clock::now();
        std::cout << (v == &data ? "random: " : "sorted: ") << s << " in "
                  << std::chrono::duration_cast<std::chrono::milliseconds>(t1 - t0).count() << " ms\n";
    }
}
```

Your timings will differ, and **the compiler may remove the difference**: at `-O2`, GCC often turns this
`if` into a branch-free conditional move or vectorizes the loop, and then both inputs run equally fast.
That's the point of the next section. (On this site's settings and `-O1` you'll usually see the random
input run several times slower.)

## Branchless techniques

The idea: instead of choosing which code to **run**, compute both candidates and choose the **value**.
There is no jump to mispredict.

**Conditional moves.** `cond ? a : b` on simple values often compiles to `cmov` (x86) or `csel` (ARM),
which selects without branching. `std::min` and `std::max` usually do too.

**Booleans are integers.** A comparison yields 0 or 1, which you can multiply or add:

```cpp
s += (x >= 128) * x;          // add x or 0
count += (x < limit);         // count without an if
```

**Masks.** `-(int)cond` is all ones (`-1`) when `cond` is true and 0 otherwise, so `mask & value` selects:

```cpp
const int mask = -static_cast<int>(x >= 128);   // 0xFFFFFFFF or 0
s += x & mask;
const int abs_x = (x ^ (x >> 31)) - (x >> 31);  // branchless abs (arithmetic shift of negative ints is defined since C++20)
```

**Lookup tables.** Replace a chain of `if`s on a small input domain with an array indexed by the input:
`static constexpr int score[256] = {...}; total += score[byte];`.

```cpp run
#include <iostream>
#include <vector>

int main() {
    std::vector<int> v{5, 200, 130, 7, 128, 255, 0, 127};
    long long branchy = 0, mul = 0, masked = 0;
    for (int x : v) {
        if (x >= 128) branchy += x;
        mul += (x >= 128) * x;
        masked += x & -static_cast<int>(x >= 128);
    }
    std::cout << branchy << ' ' << mul << ' ' << masked << '\n';
}
```

```output
713 713 713
```

### A branchless binary search

Binary search on random queries mispredicts about half its branches. This version replaces the `if` with
a conditional move: the loop runs a fixed number of iterations for a given size, and the only decision
is *which value* `base` takes:

```cpp
// Returns the first index i with v[i] >= key (like std::lower_bound), for sorted v.
std::size_t lower_bound_branchless(const std::vector<int>& v, int key) {
    if (v.empty()) return 0;
    const int* base = v.data();
    std::size_t n = v.size();
    while (n > 1) {
        const std::size_t half = n / 2;
        base = (base[half - 1] < key) ? base + half : base;   // cmov, not a jump
        n -= half;
    }
    return static_cast<std::size_t>(base - v.data()) + (*base < key);
}
```

On large arrays of random queries, this is often 2 to 3 times faster than a branchy version, and the
loop's memory loads can also be prefetched.

## When branchless loses

Branchless code always does the work of **both** sides. If the branch is predictable (error checks,
loop exits, data that's mostly one way), the branchy version does less work and costs nothing extra.
And a conditional move creates a **data dependency**: the next iteration can't start until the comparison
is known, whereas a correctly predicted branch lets the CPU run ahead. Branchless wins on unpredictable
conditions in tight loops; measure everywhere else.

## `[[likely]]` and `[[unlikely]]`

C++20 attributes tell the compiler which way a branch usually goes, so it can lay out the common path as
straight-line code and move the rare path out of the way:

```cpp
if (index >= size) [[unlikely]] {
    throw std::out_of_range("index");   // cold path, moved out of the hot loop
}
switch (op) {
    [[likely]] case Op::Add: ...
    case Op::Halt: ...
}
```

They don't change what the hardware predictor does at run time (it learns on its own), only code layout
and the compiler's cost decisions. Use them only where you've measured that it matters; a wrong hint makes
things worse.

:::quiz
A loop runs `if (v[i] < 0) ++negatives;` over a million elements. In which case does replacing it with
`negatives += (v[i] < 0);` likely make the loop **noticeably** faster?

- [ ] All elements are positive.
- [ ] The first half is negative, the second half positive.
- [x] Signs are random, about half negative.
- [ ] It never matters: the compiler always makes it branchless.

With random signs the branch mispredicts about half the time, costing ~15-20 cycles each. In the first
two cases the predictor is right almost always, so the branch is nearly free. (The compiler often does
this transformation itself, but not always, so it's worth knowing.)
:::

:::quiz
Which of these is **not** a branchless way to compute `max(a, b)` for `int`s (assuming no overflow)?

- [ ] `a ^ ((a ^ b) & -(a < b))`
- [ ] `a < b ? b : a` compiled to a conditional move
- [x] `if (a < b) return b; return a;` compiled with a jump
- [ ] `a - ((a - b) & ((a - b) >> 31))`

The third is the definition of a branch. The first selects with a mask, the last uses the sign bit of
`a - b` as a mask (it needs `a - b` not to overflow, and relies on C++20's arithmetic right shift).
:::

:::exercise Branchless clamp and sign {easy}
Implement two functions **without** `if`, `?:`, `switch`, loops or calls to `std::min`/`std::max`/`std::clamp`:

- `int sign(int x)`: `-1`, `0` or `1`. Hint: booleans are 0 or 1.
- `int clamp(int x, int lo, int hi)`: `x` limited to `[lo, hi]` (assume `lo <= hi`). Build a branchless
  `min` and `max` with masks first.

All values satisfy `|x| <= 10^9`, so differences don't overflow.

**Input:** lines `x lo hi` until end of input.
**Output:** for each line, `sign(x)` and `clamp(x, lo, hi)` separated by a space.

```cpp starter
#include <iostream>

int sign(int x) { return 0; }
int clamp(int x, int lo, int hi) { return x; }

int main() {
    int x, lo, hi;
    while (std::cin >> x >> lo >> hi) std::cout << sign(x) << ' ' << clamp(x, lo, hi) << '\n';
}
```

```cpp solution
#include <iostream>

int sign(int x) { return (x > 0) - (x < 0); }

int min_bl(int a, int b) { return b ^ ((a ^ b) & -static_cast<int>(a < b)); }
int max_bl(int a, int b) { return a ^ ((a ^ b) & -static_cast<int>(a < b)); }

int clamp(int x, int lo, int hi) { return min_bl(max_bl(x, lo), hi); }

int main() {
    int x, lo, hi;
    while (std::cin >> x >> lo >> hi) std::cout << sign(x) << ' ' << clamp(x, lo, hi) << '\n';
}
```

```hint
`(x > 0) - (x < 0)` is 1 - 0, 0 - 0 or 0 - 1.
```

```hint
`-static_cast<int>(a < b)` is all ones when `a < b`, else 0. Then `b ^ ((a ^ b) & mask)` is `a` when the
mask is all ones (`b ^ a ^ b`) and `b` when it's 0: that's `min`.
```

```stdin
5 0 10
-3 0 10
15 0 10
```

```expected
1 5
-1 0
1 10
```

```stdin
0 -5 5
7 7 7
-1000000000 -999999999 1000000000
```

```expected
0 0
1 7
-1 -999999999
```

```stdin
1000000000 -1000000000 999999999
-7 -7 -1
-6 -10 -8
```

```expected hidden
1 999999999
-1 -7
-1 -8
```

```checks
mustnot \bif\b|\?|\bswitch\b|\bfor\b :: No if, ?:, switch or for in your functions (main's while loop is fine).
mustnot std::(min|max|clamp)\b :: Build min and max yourself.
```
:::

:::exercise Count and sum below a limit {medium}
For each query limit `L`, count the elements `< L` and sum them, over an **unsorted** array, with a loop
body that contains **no branch**: use the comparison result as a 0/1 multiplier or a mask.

**Input:** `n`, then `n` integers, then `q`, then `q` limits.
**Output:** for each limit, `L: count C sum S`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;
    int q;
    std::cin >> q;
    while (q--) {
        long long L;
        std::cin >> L;
        long long count = 0, sum = 0;
        for (long long x : v) {
            const long long below = x < L;   // 0 or 1
            count += below;
            sum += x & -below;               // x or 0
        }
        std::cout << L << ": count " << count << " sum " << sum << '\n';
    }
}
```

```hint
`const long long below = x < L;` then `count += below;` and `sum += x * below;` (or `x & -below`).
```

```hint
Use `long long` for the values: the mask trick needs the mask to be as wide as the value.
```

```stdin
6
5 -2 9 0 3 8
3
4 100 -10
```

```expected
4: count 3 sum 1
100: count 6 sum 23
-10: count 0 sum 0
```

```stdin
0
1
5
```

```expected
5: count 0 sum 0
```

```stdin
5
-1000000000000 1000000000000 7 7 7
3
7 8 1000000000001
```

```expected hidden
7: count 1 sum -1000000000000
8: count 4 sum -999999999979
1000000000001: count 5 sum 21
```

```checks
mustnot \bif\b|\? :: Keep the loop branch-free: no if or ?:.
```
:::

:::exercise Branchless lower bound {medium}
Implement `lower_bound_branchless(const std::vector<int>& v, int key)` as in the lesson: it returns the
first index `i` with `v[i] >= key` (or `v.size()` if there's none), for a sorted `v`, with a loop whose
only decision is a conditional **value** (a ternary on pointers or indices that compiles to a conditional
move), not an `if`. Check every answer against `std::lower_bound`.

**Input:** `n`, then `n` integers in non-decreasing order, then `q`, then `q` keys.
**Output:** the index for each key, separated by spaces on one line, then `agree` if every answer equals
`std::lower_bound`'s (else `disagree`).

```cpp starter
#include <algorithm>
#include <iostream>
#include <vector>

std::size_t lower_bound_branchless(const std::vector<int>& v, int key) {
    return 0;
}

int main() {
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <vector>

std::size_t lower_bound_branchless(const std::vector<int>& v, int key) {
    if (v.empty()) return 0;
    const int* base = v.data();
    std::size_t n = v.size();
    while (n > 1) {
        const std::size_t half = n / 2;
        base = (base[half - 1] < key) ? base + half : base;
        n -= half;
    }
    return static_cast<std::size_t>(base - v.data()) + (*base < key);
}

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    int q;
    std::cin >> q;
    bool agree = true;
    for (int i = 0; i < q; ++i) {
        int key;
        std::cin >> key;
        const std::size_t got = lower_bound_branchless(v, key);
        const auto want = static_cast<std::size_t>(std::lower_bound(v.begin(), v.end(), key) - v.begin());
        agree = agree && got == want;
        std::cout << (i ? " " : "") << got;
    }
    std::cout << '\n' << (agree ? "agree" : "disagree") << '\n';
}
```

```hint
Invariant: the answer is in `[base, base + n]`. Each step compares `base[half - 1]` with the key: if it's
smaller, the first `half` elements are all too small, so move `base` forward by `half`. Either way, `n`
shrinks by `half`.
```

```hint
When `n` reaches 1, `base` points at the last candidate; the answer is `base` or `base + 1` depending on
`*base < key`. Treat the empty vector separately.
```

```stdin
7
1 3 3 5 8 13 21
6
0 3 4 21 22 13
```

```expected
0 1 3 6 7 5
agree
```

```stdin
0
2
5 -5
```

```expected
0 0
agree
```

```stdin
1
42
3
41 42 43
```

```expected hidden
0 0 1
agree
```

```stdin
10
2 2 2 2 2 2 2 2 2 2
4
1 2 3 -2147483648
```

```expected hidden
0 0 10 0
agree
```

```checks
mustnot \bif\s*\(\s*base|\bif\s*\(\s*v\s*\[|\bif\s*\(\s*\*\s*base :: Don't branch on the comparison: select the new base with a conditional value.
must std::lower_bound :: Compare your answers with std::lower_bound.
```
:::
