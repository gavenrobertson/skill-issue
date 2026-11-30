---
title: Input Sizes, Space and Fast I/O
summary: Turn the constraints of a problem into the complexity you need, estimate time and memory before writing code, make C++ I/O fast, read generated inputs, and avoid the classic time-limit traps.
---

## Constraints are hints

A judge typically allows **1 to 2 seconds**, and a modern CPU executes on the order of **10⁸ to 10⁹
simple operations per second** in tight, cache-friendly C++ code. A safe budget for planning is about
`10⁸` "steps" of your analysis. Plug the maximum `n` into your complexity and see if it fits:

| Maximum `n` | Feasible complexity | Typical techniques |
| --- | --- | --- |
| `n ≤ 10` to `12` | `O(n!)`, `O(n!·n)` | all permutations |
| `n ≤ 20` to `25` | `O(2ⁿ·n)` | all subsets, bitmask DP |
| `n ≤ 40` | `O(2^(n/2)·n)` | meet in the middle |
| `n ≤ 100` to `500` | `O(n³)` | interval DP, Floyd–Warshall |
| `n ≤ 2000` to `5000` | `O(n²)` | 2D DP, all pairs |
| `n ≤ 10⁵` to `10⁶` | `O(n log n)`, `O(n √n)` up to about `10⁵` | sorting, binary search, segment trees |
| `n ≤ 10⁷` to `10⁸` | `O(n)` with small constants | linear scans, counting, prefix sums |
| `n ≥ 10⁹` | `O(√n)`, `O(log n)`, `O(1)` | math, binary search on the answer, fast exponentiation |

Read the table **backwards** when you are stuck: "`n ≤ 2·10⁵`, so the intended solution is about
`n log n`, so it probably sorts, binary searches, or uses a balanced tree or heap." And "`n ≤ 20`"
almost always means exponential in `n`.

> **Tip:** Constraints of the form "the sum of `n` over all test cases is at most `2·10⁵`" mean your
> per-test cost must be proportional to **that test's** `n`. Clearing a fixed `10⁶`-element array for
> each of `10⁵` tests is `10¹¹` operations even though every test is tiny.

### Constant factors still matter

Big-O hides constants, and at the boundary of the table they decide between "accepted" and "time
limit exceeded":

- **Memory access patterns dominate.** A `std::vector` scan is many times faster than walking a
  `std::list` or a `std::map` of the same size, because contiguous memory is prefetched into cache.
  Traverse 2D arrays row by row (`a[i][j]` with `j` innermost).
- **`std::sort` + scanning** usually beats `std::map` for offline counting; `std::unordered_map` with
  `reserve` is in between and has worst-case inputs designed to collide.
- **Division and modulo** are 20 to 40 times slower than addition. Avoid them in the innermost loop
  when you can (for example, subtract the modulus instead of using `%` after an addition).
- **Floating-point `std::pow`** for integer powers is slow and inexact. Multiply, or use fast
  exponentiation.

## Space complexity

Memory is the second budget, usually **256 MB**. Count bytes before you allocate:

| Structure | Size |
| --- | --- |
| `std::vector<int>(10⁷)` | 40 MB |
| `std::vector<long long>(10⁷)` | 80 MB |
| `int dp[5000][5000]` | 100 MB |
| `int dp[10000][10000]` | 400 MB: too much, use two rows instead (rolling array, see the DP module) |
| `std::vector<bool>(10⁹)` | 125 MB: one bit per element |
| `std::map<int,int>` with `10⁶` entries | about 50 to 80 MB: each node has 3 pointers, a color and malloc overhead |

**Auxiliary space** is the memory an algorithm uses beyond its input: merge sort needs `Θ(n)` extra,
heap sort `O(1)`, quicksort `O(log n)` of stack on average.

**The call stack is space too.** Each recursive call uses a stack frame; the default stack is typically
8 MB on Linux and 1 MB on Windows. A recursion of depth `10⁶` (say, DFS on a path graph) can crash
with a segmentation fault even though the algorithm is linear. Convert deep recursions to loops with an
explicit `std::vector` stack when depth can reach about `10⁵` or more.

## Fast I/O in C++

By default, `std::cin` and `std::cout` are synchronized with C's `stdio` so that you can mix `scanf`
and `cin` safely, and `cin` is **tied** to `cout`, which flushes `cout` before every read. Both are
slow when you read or write hundreds of thousands of values. Two lines at the start of `main` fix it:

```cpp
int main() {
    std::ios::sync_with_stdio(false);   // C++ streams get their own buffers, no stdio sync
    std::cin.tie(nullptr);              // don't flush cout before every cin read
    // ... read with std::cin, write with std::cout ...
}
```

The other half is **output**:

- Write `'\n'`, not `std::endl`. `std::endl` writes a newline **and flushes**, turning one buffered
  write into a system call. Printing `10⁶` lines with `endl` can take seconds.
- After `sync_with_stdio(false)`, **don't mix** `printf`/`scanf` with `cout`/`cin`; their buffers are
  independent and the output order becomes unpredictable.
- In **interactive** problems (you print a query and read the judge's answer), you must flush after each
  query: `std::cout << q << std::endl;` or `std::cout.flush()`.

Reading into the right type is part of speed and correctness: `long long` when values or sums exceed
about `2·10⁹`. A product of two numbers up to `10⁵` is already `10¹⁰`.

```cpp
int a = 100000, b = 100000;
long long wrong = a * b;                    // int * int overflows BEFORE the conversion: UB
long long right = 1LL * a * b;              // promote first, then multiply: 10000000000
```

> **Pitfall:** `long long x = a * b;` does **not** compute in 64 bits. The multiplication happens in the
> type of the operands (`int`), overflows (undefined behavior), and only then is converted. Cast one
> operand first: `1LL * a * b` or `static_cast<long long>(a) * b`.

## Generated inputs

When a test would be too large to ship as a file, contest problems describe the input with a
**generator** instead: you read a few parameters and compute the array yourself. The challenges in this
track use this generator (a 64-bit linear congruential generator, the one from Knuth's MMIX):

```cpp
std::uint64_t state = seed;                         // from <cstdint>
auto next = [&state]() -> std::uint64_t {
    state = state * 6364136223846793005ULL + 1442695040888963407ULL;   // wraps mod 2^64: well defined
    return state >> 33;                             // the top 31 bits, a value in [0, 2^31)
};
```

Unsigned arithmetic wraps around modulo `2⁶⁴` by definition, so this is portable and deterministic. (The
same multiplication on **signed** integers would be undefined behavior.) For example, with seed `1`
and the rule `a[i] = next() % 100`:

```cpp run
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t state = 1;
    auto next = [&state]() -> std::uint64_t {
        state = state * 6364136223846793005ULL + 1442695040888963407ULL;
        return state >> 33;
    };
    for (int i = 0; i < 8; ++i) std::cout << next() % 100 << ' ';
    std::cout << '\n';
}
```

```output
74 53 96 70 34 95 30 2
```

> **Note:** Don't use `std::uniform_int_distribution` when outputs must be reproducible across compilers:
> the standard fixes the engines (`std::mt19937` produces the same sequence everywhere) but **not** the
> distributions, so libstdc++ and MSVC can map the same engine output to different numbers.

:::quiz
`n ≤ 2·10⁵`. Which complexities are comfortably fast enough?

- [x] `O(n log n)`
- [x] `O(n log² n)`
- [ ] `O(n²)`
- [x] `O(n √n)` with a small constant
- [ ] `O(2ⁿ)`

`n log₂ n ≈ 3.5·10⁶` and `n log² n ≈ 6·10⁷` are fine. `n √n ≈ 9·10⁷` is borderline but usually fine
with simple operations. `n² = 4·10¹⁰` would take a minute.
:::

:::quiz
A problem has `t ≤ 10⁵` test cases, with the sum of all `n` at most `2·10⁵`. Your solution does
`std::vector<int> cnt(1000001)` inside the test-case loop. What happens?

- [ ] Fine: the sum of `n` is small.
- [x] Too slow: about `10¹¹` element initializations in total.
- [ ] A compile error.
- [ ] Fine, because vectors are allocated lazily.

Constructing the vector zero-fills a million elements **per test**, independent of that test's `n`.
Allocate it once outside the loop and reset only the entries you touched, or size the structure by
the current `n`.
:::

## Exercises

:::exercise Fast sum {easy}
Read `n` integers and print their sum. There can be up to `10⁶` numbers, each up to `10⁹` in absolute
value, so turn on fast I/O and choose a type that cannot overflow.

**Input:** `n` (`1 ≤ n ≤ 10⁶`), then `n` integers.
**Output:** their sum.

```cpp starter
#include <iostream>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <iostream>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int n;
    std::cin >> n;
    long long sum = 0;              // up to 10^6 * 10^9 = 10^15
    for (int i = 0; i < n; ++i) {
        long long x;
        std::cin >> x;
        sum += x;
    }
    std::cout << sum << '\n';
}
```

```hint
The sum can reach `10¹⁵`, so `int` overflows. Add `std::ios::sync_with_stdio(false);` and
`std::cin.tie(nullptr);` at the start of `main`.
```

```stdin
3
1 2 3
```

```expected
6
```

```stdin
4
1000000000 1000000000 1000000000 -7
```

```expected hidden
2999999993
```

```checks
must sync_with_stdio\s*\(\s*false\s*\) :: Turn off stdio synchronization.
must tie\s*\(\s*(nullptr|0|NULL)\s*\) :: Untie cin from cout.
mustnot endl :: Use '\n' instead of std::endl.
```
:::

:::exercise Distinct values per test {medium}
Many test cases in one input. For each, print how many **distinct** values its array contains.

**Input:** `t` (`1 ≤ t ≤ 10⁵`). Then each test case: `n` (`1 ≤ n ≤ 2·10⁵`) and `n` integers
(`|aᵢ| ≤ 10⁹`). The sum of `n` over all test cases is at most `2·10⁵`.
**Output:** one line per test case with the number of distinct values.

Your per-test work must be proportional to that test's `n`, and the values are too large to index an
array with.

```cpp starter
#include <iostream>

int main() {
    int t;
    std::cin >> t;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int t;
    std::cin >> t;
    std::vector<int> a;                    // reused: capacity is kept between tests
    while (t--) {
        int n;
        std::cin >> n;
        a.resize(n);
        for (int& x : a) std::cin >> x;
        std::sort(a.begin(), a.end());
        std::cout << std::unique(a.begin(), a.end()) - a.begin() << '\n';
    }
}
```

```hint
Sort, then `std::unique` moves one copy of each run to the front and returns the new logical end.
That is `O(n log n)` per test, and it only touches that test's `n` elements.
```

```stdin
3
5
1 2 2 3 1
1
42
4
-1000000000 1000000000 -1000000000 1000000000
```

```expected
3
1
2
```

```stdin
2
3
7 7 7
6
6 5 4 3 2 1
```

```expected hidden
1
6
```

```checks
must sync_with_stdio\s*\(\s*false\s*\) :: Use fast I/O: there can be 10^5 test cases.
```
:::

:::exercise Equal pairs in a generated array {hard}
An array of `n` values is generated with the course generator from the lesson:

```cpp
std::uint64_t state = seed;
auto next = [&state]() -> std::uint64_t {
    state = state * 6364136223846793005ULL + 1442695040888963407ULL;
    return state >> 33;
};
// a[i] = next() % R, for i = 0, 1, ..., n-1 in this order
```

Count the pairs `i < j` with `a[i] == a[j]`.

**Input:** three integers `n seed R` (`1 ≤ n ≤ 10⁷`, `0 ≤ seed < 2⁶⁴`, `1 ≤ R ≤ 10⁶`).
**Output:** the number of equal pairs.

With `n = 10⁷`, an `O(n²)` pair check needs `5·10¹³` steps, and even sorting `10⁷` numbers is slower
than necessary. Use the constraint on `R`: `O(n + R)` time is enough.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t n, seed, R;
    std::cin >> n >> seed >> R;
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <vector>

int main() {
    std::uint64_t n, seed, R;
    std::cin >> n >> seed >> R;
    std::uint64_t state = seed;
    auto next = [&state]() -> std::uint64_t {
        state = state * 6364136223846793005ULL + 1442695040888963407ULL;
        return state >> 33;
    };
    std::vector<std::uint32_t> count(R, 0);
    long long pairs = 0;
    for (std::uint64_t i = 0; i < n; ++i) {
        std::uint64_t v = next() % R;
        pairs += count[v];          // a[i] pairs with every earlier equal value
        ++count[v];
    }
    std::cout << pairs << '\n';
}
```

```hint
Don't store the array at all. Keep `count[v]` = how many times `v` has appeared so far. The new
element forms a pair with each of those earlier occurrences.
```

```hint
The answer can be about `n²/2 = 5·10¹³`: use `long long` for it. Read `seed` into a `std::uint64_t`,
since it can be as large as `2⁶⁴ − 1`.
```

```stdin
5 1 3
```

```expected
6
```

```stdin
1 42 1
```

```expected
0
```

```stdin
10 7 1
```

```expected hidden
45
```

```stdin
10000000 18446744073709551615 1000000
```

```expected hidden
50010880
```

```stdin
10000000 123456789 1
```

```expected hidden
49999995000000
```

:::
