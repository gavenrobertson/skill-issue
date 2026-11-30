---
title: Testing Against a Brute Force
summary: Stress testing, the single most effective debugging technique for algorithms. Write an obviously correct slow solution, a random generator and a comparison loop; shrink the failing case; test exhaustively when the input space is small; and know the edge cases judges love.
---

## Why your sample tests pass and the judge says "wrong answer"

The examples in a problem statement are small and friendly. Hidden tests are not: they contain `n = 1`,
all-equal arrays, values at the limits, negative numbers and adversarial orders. When a solution fails
and you can't see the failing test, staring at the code rarely helps. **Generating** the failing test
does.

**Stress testing** needs three pieces:

1. **A brute force**: the simplest solution you can't get wrong, regardless of speed. Try every pair,
   every subset, every permutation.
2. **A generator**: random **small** inputs from a seed. Small is essential: when a test fails, you
   want an input of 5 numbers, not 50 000.
3. **A comparison loop**: run both on thousands of inputs and stop at the first disagreement.

Here is all of it in one file. The "fast" function is Kadane's maximum-subarray algorithm with a
classic bug.

```cpp run
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <random>
#include <vector>

// Maximum sum of a non-empty contiguous subarray.
long long fast(const std::vector<int>& a) {            // Kadane, with a bug
    long long best = 0, cur = 0;
    for (int x : a) {
        cur = std::max<long long>(0, cur + x);
        best = std::max(best, cur);
    }
    return best;
}

long long brute(const std::vector<int>& a) {           // all O(n^2) subarrays
    long long best = a[0];
    for (std::size_t i = 0; i < a.size(); ++i) {
        long long sum = 0;
        for (std::size_t j = i; j < a.size(); ++j) {
            sum += a[j];
            best = std::max(best, sum);
        }
    }
    return best;
}

int main() {
    std::mt19937 rng(12345);                           // fixed seed: reproducible
    for (int iter = 1; iter <= 10000; ++iter) {
        int n = 1 + rng() % 5;                         // tiny inputs
        std::vector<int> a(n);
        for (int& x : a) x = static_cast<int>(rng() % 11) - 5;   // values in [-5, 5]
        if (fast(a) != brute(a)) {
            std::cout << "mismatch on iteration " << iter << ": n=" << n << ", a =";
            for (int x : a) std::cout << ' ' << x;
            std::cout << "\nfast=" << fast(a) << " brute=" << brute(a) << '\n';
            return 0;
        }
    }
    std::cout << "all tests passed\n";
}
```

```output
mismatch on iteration 1: n=1, a = -1
fast=0 brute=-1
```

The counterexample is an array of only negative numbers: the bugged Kadane may "choose" the empty
subarray with sum 0, which the problem forbids. Once you see the input, the fix is obvious (start
`best` at `a[0]`, and let `cur` restart at `x` instead of `0`).

> **Tip:** Use `rng() % k` (or your own generator) instead of `std::uniform_int_distribution` in stress
> tests. `std::mt19937` produces the same numbers on every compiler, so a failing seed is reproducible
> everywhere.

### As separate programs

In contests you usually keep `sol.cpp`, `brute.cpp` and `gen.cpp` (which takes the seed as a
command-line argument) and drive them from the shell:

```
for i in $(seq 1 10000); do
    ./gen $i > in.txt
    ./sol < in.txt > out1.txt
    ./brute < in.txt > out2.txt
    if ! cmp -s out1.txt out2.txt; then echo "seed $i"; cat in.txt; break; fi
done
```

Your real solution stays untouched, which matters when the bug is in input parsing.

### Shrinking

When a random test fails on `n = 8`, reduce it before debugging: decrease the generator's `n` and value
range until it still fails, or delete elements one at a time while it keeps failing. The smallest
counterexample usually points straight at the bug.

## Exhaustive testing

When the input space is small, don't sample: **try everything**. All arrays of length up to 6 with
values in `[0, 3]` are only about 5 000 inputs, and checking all of them gives far more confidence than
a million random ones of size 1000. Two classic results make exhaustive checks surprisingly strong:

- **The 0-1 principle.** A network of compare-and-swap operations sorts every input if and only if it
  sorts every sequence of 0s and 1s. So `2ⁿ` binary tests replace infinitely many.
- For a coin system, if greedy change-making is ever suboptimal, the **smallest** counterexample is
  below the sum of the two largest coins. A finite check settles it.

## Edge cases judges love

Before submitting, run your solution mentally (or for real) on:

| Category | Examples |
| --- | --- |
| Smallest sizes | `n = 0` if allowed, `n = 1`, `n = 2` |
| Structure | all equal, strictly increasing, strictly decreasing, alternating |
| Values | zeros, negatives, all negative, the maximum allowed values |
| Overflow | sums or products of maximum values: do they fit in `int`? in `long long`? |
| Boundaries | queries at the first and last index, empty ranges, `k = 0`, `k = n` |
| Answers | "no solution" cases, ties between several optimal answers |
| Performance | maximum `n` with the worst structure (sorted input for a naive quicksort) |

## Compiler help

Debug builds can catch bugs that random tests only trigger silently:

```
g++ -std=c++20 -O1 -g -fsanitize=address,undefined -D_GLIBCXX_DEBUG sol.cpp
```

- `-fsanitize=address` reports out-of-bounds accesses and use-after-free.
- `-fsanitize=undefined` reports signed overflow, bad shifts and other undefined behavior.
- `-D_GLIBCXX_DEBUG` makes libstdc++ check `operator[]` bounds, iterator validity and comparator
  consistency (it detects many strict-weak-ordering bugs in `std::sort`).
- `assert(cond)` from `<cassert>` documents and checks invariants; it is removed with `-DNDEBUG`.

:::quiz
Your fast solution and brute force agree on 100 000 random tests with `n ≤ 1000` and values up to
`10⁹`, but the judge reports "wrong answer". What is the most likely gap in your testing?

- [x] Random large inputs rarely contain the special structures (n = 1, all equal, duplicates) that break the code.
- [ ] 100 000 tests is too few: use 10 million.
- [ ] The brute force must be wrong.
- [x] The judge's tests may hit limits (maximum values, maximum n) that the generator never produces.

Random tests with large ranges almost never generate duplicates or tiny arrays. Use **small** `n` and a
**small** value range (so collisions and equal elements are common), plus hand-written extreme cases
for overflow and maximum sizes.
:::

## Exercises

:::exercise Fix Kadane {easy}
The starter contains the bugged Kadane from the lesson. Fix it so it prints the maximum sum of a
**non-empty** contiguous subarray, also when every element is negative.

**Input:** `n` (`1 ≤ n ≤ 2·10⁵`), then `n` integers (`|aᵢ| ≤ 10⁹`).
**Output:** the maximum subarray sum.

```cpp starter
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    long long best = 0, cur = 0;
    for (long long x : a) {
        cur = std::max(0LL, cur + x);
        best = std::max(best, cur);
    }
    std::cout << best << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    // cur = best sum of a subarray ending exactly here (non-empty).
    long long best = a[0], cur = a[0];
    for (int i = 1; i < n; ++i) {
        cur = std::max(a[i], cur + a[i]);   // extend, or start fresh at a[i]
        best = std::max(best, cur);
    }
    std::cout << best << '\n';
}
```

```hint
`cur` must be the best sum of a subarray that **ends at the current element** and is non-empty, so it
is either `x` alone or `cur + x`. It can never be the empty sum 0.
```

```stdin
5
-2 3 -1 4 -10
```

```expected
6
```

```stdin
3
-5 -2 -7
```

```expected
-2
```

```stdin
1
-1000000000
```

```expected hidden
-1000000000
```

```stdin
4
1000000000 1000000000 -1 1000000000
```

```expected hidden
2999999999
```
:::

:::exercise When greedy change fails {medium}
To pay an amount with as few coins as possible, the greedy method repeatedly takes the largest coin
that fits. It is optimal for euro coins but not for every coin system: with coins `{1, 3, 4}`, greedy
pays 6 as `4 + 1 + 1` (3 coins) but `3 + 3` uses 2.

Test greedy against an exact method on **every** amount from 1 to `L` and report the smallest amount
where greedy uses more coins than necessary.

**Input:** `k` and `L` (`1 ≤ k ≤ 20`, `1 ≤ L ≤ 10⁵`), then `k` distinct coin values in increasing order,
the first of which is `1` (each value at most `10⁵`).
**Output:** `x g o` (the smallest bad amount, greedy's coin count, the optimal coin count), or
`greedy is optimal up to L` (with the number `L`).

The exact method is a small dynamic program: `best[x] = 1 + min(best[x − c])` over coins `c ≤ x`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int k, L;
    std::cin >> k >> L;
    std::vector<int> coins(k);
    for (int& c : coins) std::cin >> c;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    int k, L;
    std::cin >> k >> L;
    std::vector<int> coins(k);
    for (int& c : coins) std::cin >> c;

    // Exact answer for every amount: best[x] = 1 + min over coins c <= x of best[x - c].
    std::vector<int> best(L + 1, 0);
    for (int x = 1; x <= L; ++x) {
        best[x] = x;                                   // x coins of value 1
        for (int c : coins)
            if (c <= x) best[x] = std::min(best[x], best[x - c] + 1);
    }
    // Greedy also satisfies a recurrence: take the largest coin that fits.
    std::vector<int> greedy(L + 1, 0);
    int largest = 0;                                   // index of the largest coin <= x
    for (int x = 1; x <= L; ++x) {
        while (largest + 1 < k && coins[largest + 1] <= x) ++largest;
        greedy[x] = greedy[x - coins[largest]] + 1;
        if (greedy[x] != best[x]) {
            std::cout << x << ' ' << greedy[x] << ' ' << best[x] << '\n';
            return 0;
        }
    }
    std::cout << "greedy is optimal up to " << L << '\n';
}
```

```hint
Compute the optimum for all amounts at once with the DP from the statement: `O(L·k)` in total.
```

```hint
Greedy for `x` takes the largest coin `c ≤ x` and then pays `x − c` greedily, so
`greedy[x] = 1 + greedy[x − c]`. Fill it in the same loop and compare.
```

```stdin
3 100
1 3 4
```

```expected
6 3 2
```

```stdin
8 1000
1 2 5 10 20 50 100 200
```

```expected
greedy is optimal up to 1000
```

```stdin
1 5
1
```

```expected hidden
greedy is optimal up to 5
```

```stdin
4 100000
1 7 23 99991
```

```expected hidden
28 6 4
```

```stdin
3 30
1 10 25
```

```expected hidden
30 6 3
```
:::

:::exercise Check a sorting network {hard}
A **sorting network** on `n` wires is a fixed sequence of comparators. Comparator `(i, j)` with
`i < j` compares the values on wires `i` and `j` and swaps them if needed so that wire `i` holds the
smaller one. Networks are used in hardware and SIMD code because the sequence of operations doesn't
depend on the data.

Decide whether a given network sorts **every** input into non-decreasing order (wire 0 smallest). By
the **0-1 principle** it suffices to test all `2ⁿ` inputs made of 0s and 1s.

**Input:** `n` and `m` (`1 ≤ n ≤ 16`, `0 ≤ m ≤ 100`), then `m` lines `i j` (`0 ≤ i < j < n`), applied in
the given order.
**Output:** `sorts` if the network sorts every 0-1 input. Otherwise the first failing input as a string
of `n` characters (wire 0 first), where inputs are tried in lexicographic order `00…0`, `00…01`, …,
`11…1`.

```cpp starter
#include <iostream>

int main() {
    int n, m;
    std::cin >> n >> m;
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    int n, m;
    std::cin >> n >> m;
    std::vector<std::pair<int, int>> comps(m);
    for (auto& [i, j] : comps) std::cin >> i >> j;

    // Input number v: wire w holds bit (n - 1 - w), so increasing v is lexicographic order.
    for (int v = 0; v < (1 << n); ++v) {
        std::vector<int> wire(n);
        for (int w = 0; w < n; ++w) wire[w] = (v >> (n - 1 - w)) & 1;
        for (auto [i, j] : comps)
            if (wire[i] > wire[j]) std::swap(wire[i], wire[j]);
        bool sorted = true;
        for (int w = 0; w + 1 < n; ++w)
            if (wire[w] > wire[w + 1]) sorted = false;
        if (!sorted) {
            std::string s;
            for (int w = 0; w < n; ++w) s += static_cast<char>('0' + ((v >> (n - 1 - w)) & 1));
            std::cout << s << '\n';
            return 0;
        }
    }
    std::cout << "sorts\n";
}
```

```hint
Loop over the integers `v` from `0` to `2ⁿ − 1`. If wire 0 takes the **most** significant bit of `v`,
increasing `v` enumerates the strings in exactly the lexicographic order the statement asks for.
```

```hint
Apply the comparators to a copy, then check that no 1 comes before a 0. `2¹⁶ · 100` comparator steps is
under `10⁷`: brute force is the intended solution here; the 0-1 principle is what makes it finite.
```

```stdin
3 3
0 1
1 2
0 1
```

```expected
sorts
```

```stdin
3 2
0 1
1 2
```

```expected
110
```

```stdin
1 0
```

```expected hidden
sorts
```

```stdin
2 0
```

```expected hidden
10
```

```stdin
4 5
0 1
2 3
0 2
1 3
1 2
```

```expected hidden
sorts
```

```stdin
4 5
0 1
2 3
0 2
1 3
0 3
```

```expected hidden
0101
```

```stdin
16 63
0 1
2 3
0 2
1 3
1 2
4 5
6 7
4 6
5 7
5 6
0 4
2 6
2 4
1 5
3 7
3 5
1 2
3 4
5 6
8 9
10 11
8 10
9 11
9 10
12 13
14 15
12 14
13 15
13 14
8 12
10 14
10 12
9 13
11 15
11 13
9 10
11 12
13 14
0 8
4 12
4 8
2 10
6 14
6 10
2 4
6 8
10 12
1 9
5 13
5 9
3 11
7 15
7 11
3 5
7 9
11 13
1 2
3 4
5 6
7 8
9 10
11 12
13 14
```

```expected hidden
sorts
```

```stdin
16 62
0 1
2 3
0 2
1 3
1 2
4 5
6 7
4 6
5 7
5 6
0 4
2 6
2 4
1 5
3 7
3 5
1 2
3 4
5 6
8 9
10 11
8 10
9 11
9 10
12 13
14 15
12 14
13 15
13 14
8 12
10 14
9 13
11 15
11 13
9 10
11 12
13 14
0 8
4 12
4 8
2 10
6 14
6 10
2 4
6 8
10 12
1 9
5 13
5 9
3 11
7 15
7 11
3 5
7 9
11 13
1 2
3 4
5 6
7 8
9 10
11 12
13 14
```

```expected hidden
0000000000110111
```
:::
