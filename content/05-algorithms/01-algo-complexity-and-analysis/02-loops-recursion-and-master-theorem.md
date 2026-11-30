---
title: Analyzing Loops, Recursion and the Master Theorem
summary: Read the complexity off loop nests (dependent, logarithmic, square-root and harmonic loops), turn recursive code into recurrences, solve them with recursion trees and the Master theorem, and know when the theorem does not apply.
---

## Loops

For loops, the rule is simple: **count how many times the innermost statement runs**, as a sum over
the outer iterations. The patterns below cover almost everything you will meet.

| Pattern | Iterations | Complexity |
| --- | --- | --- |
| `for (i = 0; i < n; ++i)` then a separate `for (j = 0; j < m; ++j)` | `n + m` | `Θ(n + m)` |
| `for i < n` containing `for j < m` | `n·m` | `Θ(n·m)` |
| `for i < n` containing `for (j = i + 1; j < n; ++j)` | `n(n−1)/2` | `Θ(n²)` |
| `for (i = 1; i < n; i *= 2)` or `while (n > 0) n /= 2;` | `⌈log₂ n⌉` | `Θ(log n)` |
| `for (i = 1; i * i <= n; ++i)` | `⌊√n⌋` | `Θ(√n)` |
| `for i in 1..n` containing `for (j = i; j <= n; j += i)` | `n/1 + n/2 + … + n/n` | `Θ(n log n)` |
| `for (i = 1; i < n; i *= 2)` containing `for j < i` | `1 + 2 + 4 + … < 2n` | `Θ(n)` |

The **harmonic** row deserves a closer look. The inner loop visits the multiples of `i`, so it runs
`⌊n/i⌋` times, and `n/1 + n/2 + … + n/n = n·(1 + 1/2 + … + 1/n) = n·Hₙ ≈ n ln n`. This is the loop
behind the sieve of Eratosthenes and "for every divisor" precomputations, and it is cheap: `Θ(n log n)`,
not `Θ(n²)`.

The **last** row is the opposite trap: the outer loop runs `log n` times and the inner loop up to `n`
times, but multiplying them overestimates. The inner counts form a geometric series, which is always
`Θ(its largest term)`.

> **Tip:** When the inner loop's range depends on the outer variable, never just multiply the maximum
> counts. Write the sum and evaluate it. Multiplying gives a correct **upper** bound, but often not a
> tight one.

### Hidden loops

A single line can hide a loop. These all cost `Θ(length)` per call:

```cpp
s = s + c;                 // copies all of s: building a string this way in a loop is Θ(n²); use s += c
std::string t = s.substr(i, k);         // copies k characters
std::vector<int> w = v;                 // copies the vector (also: passing a vector by value)
v.insert(v.begin(), x);                 // shifts every element
std::find(v.begin(), v.end(), x);       // linear scan
std::strlen(p);                         // walks to the '\0'; in a loop condition it reruns every time
```

`v.size()`, `s.size()`, `v.back()` and `v.push_back(x)` (amortized, next lesson) are `O(1)`.

## Recursion: write the recurrence

For a recursive function, let `T(n)` be its cost on input size `n`. Then read the recurrence straight
off the code: **one term per recursive call, plus the work done outside the calls**.

| Code shape | Recurrence | Solution |
| --- | --- | --- |
| binary search: one call on half, O(1) extra | `T(n) = T(n/2) + 1` | `Θ(log n)` |
| linear recursion: one call on `n − 1`, O(1) extra | `T(n) = T(n−1) + 1` | `Θ(n)` |
| selection-sort-like: one call on `n − 1`, O(n) extra | `T(n) = T(n−1) + n` | `Θ(n²)` |
| merge sort: two calls on halves, O(n) merge | `T(n) = 2T(n/2) + n` | `Θ(n log n)` |
| tree traversal: two calls on halves, O(1) extra | `T(n) = 2T(n/2) + 1` | `Θ(n)` |
| subsets: two calls on `n − 1` | `T(n) = 2T(n−1) + 1` | `Θ(2ⁿ)` |
| naive Fibonacci | `T(n) = T(n−1) + T(n−2) + 1` | `Θ(φⁿ)`, `φ ≈ 1.618` |

### The recursion tree

To **solve** a recurrence, draw the tree of calls, write the non-recursive work next to each node,
and add up the tree level by level.

For merge sort, `T(n) = 2T(n/2) + n`:

```
level 0:                 n                      → n
level 1:         n/2           n/2              → n
level 2:      n/4   n/4     n/4   n/4           → n
  ...                                              ...
level log₂n:  1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1   → n
```

Every level costs `n` in total, and there are `log₂ n + 1` levels, so `T(n) = Θ(n log n)`. The program
below checks this by computing the recurrence exactly.

```cpp run
#include <iostream>

// T(n) = 2 T(n/2) + n, T(1) = 0, evaluated literally for powers of two.
long long T(long long n) { return n == 1 ? 0 : 2 * T(n / 2) + n; }

int main() {
    for (int k = 1; k <= 20; k += 4) {
        long long n = 1LL << k;
        std::cout << "n=2^" << k << "  T(n)=" << T(n) << "  n*log2(n)=" << n * k << '\n';
    }
}
```

```output
n=2^1  T(n)=2  n*log2(n)=2
n=2^5  T(n)=160  n*log2(n)=160
n=2^9  T(n)=4608  n*log2(n)=4608
n=2^13  T(n)=106496  n*log2(n)=106496
n=2^17  T(n)=2228224  n*log2(n)=2228224
```

They agree exactly: for powers of two, `T(n) = n log₂ n`.

The tree also explains the other shapes. If the per-level cost **shrinks** geometrically
(`T(n) = T(n/2) + n`: levels cost `n, n/2, n/4, …`), the root dominates and `T(n) = Θ(n)`. If it
**grows** geometrically (`T(n) = 4T(n/2) + n`: levels cost `n, 2n, 4n, …`), the leaves dominate:
there are `4^(log₂ n) = n²` of them, so `T(n) = Θ(n²)`.

## The Master theorem

That three-way split (root dominates, all levels equal, leaves dominate) is exactly the Master theorem.
For recurrences of the form

```
T(n) = a·T(n/b) + f(n)        a ≥ 1 subproblems, each of size n/b, plus f(n) extra work
```

compare `f(n)` with the number of leaves, `n^(log_b a)`, called the **critical exponent**:

| Case | Condition | Result | Who dominates |
| --- | --- | --- | --- |
| 1 | `f(n) = O(n^c)` with `c < log_b a` | `T(n) = Θ(n^(log_b a))` | the leaves |
| 2 | `f(n) = Θ(n^(log_b a) · logᵏ n)`, `k ≥ 0` | `T(n) = Θ(n^(log_b a) · logᵏ⁺¹ n)` | every level equally |
| 3 | `f(n) = Ω(n^c)` with `c > log_b a`, and `a·f(n/b) ≤ q·f(n)` for some `q < 1` | `T(n) = Θ(f(n))` | the root |

| Algorithm | `a, b, f(n)` | `log_b a` | Case | `T(n)` |
| --- | --- | --- | --- | --- |
| binary search | `1, 2, 1` | 0 | 2 (k = 0) | `Θ(log n)` |
| merge sort | `2, 2, n` | 1 | 2 (k = 0) | `Θ(n log n)` |
| tree traversal | `2, 2, 1` | 1 | 1 | `Θ(n)` |
| Karatsuba multiplication | `3, 2, n` | ≈ 1.585 | 1 | `Θ(n^1.585)` |
| Strassen matrix multiplication | `7, 2, n²` | ≈ 2.807 | 1 | `Θ(n^2.807)` |
| `2T(n/2) + n²` | `2, 2, n²` | 1 | 3 | `Θ(n²)` |
| `2T(n/2) + n log n` | `2, 2, n log n` | 1 | 2 (k = 1) | `Θ(n log² n)` |

**When the theorem does not apply:**

- **Subtract-style** recurrences, `T(n) = T(n − 1) + f(n)`: just sum, `T(n) = f(1) + … + f(n)`.
- **Unequal splits**, `T(n) = T(n/3) + T(2n/3) + n`: use the recursion tree. Each level costs at most
  `n` and the longest path has `log_{3/2} n` levels, so `T(n) = Θ(n log n)` (the general tool is the
  Akra–Bazzi theorem).
- **Gaps between the cases**, `T(n) = 2T(n/2) + n / log n`: `f` is smaller than `n` but not by a
  polynomial factor, so neither case 1 nor case 2 fits. The tree gives `Θ(n log log n)`.

> **Note:** Floors and ceilings (`T(⌊n/2⌋) + T(⌈n/2⌉)`) never change the Θ result for these
> recurrences. You can analyze `n` as an exact power of `b`.

:::quiz
What is the solution of `T(n) = 4T(n/2) + n²`?

- [ ] `Θ(n²)`
- [x] `Θ(n² log n)`
- [ ] `Θ(n³)`
- [ ] `Θ(n⁴)`

`a = 4`, `b = 2`, so the critical exponent is `log₂ 4 = 2`, and `f(n) = n²` matches it exactly: case 2
with `k = 0`. Every level of the tree costs `n²` and there are `log n` levels.
:::

:::quiz
What is the complexity of this function?

```cpp
int g(int n) {
    if (n <= 1) return 1;
    int s = 0;
    for (int i = 0; i < n; ++i) s += i;
    return s + g(n / 2) + g(n / 2);
}
```

- [ ] `Θ(n)`
- [x] `Θ(n log n)`
- [ ] `Θ(n²)`
- [ ] `Θ(2ⁿ)`

Two calls on `n/2` plus a linear loop: `T(n) = 2T(n/2) + n`, merge sort's recurrence. If the code
stored `g(n / 2)` in a variable and used it twice, it would be `T(n) = T(n/2) + n = Θ(n)`.
:::

:::quiz
Which loop nest is `Θ(n log n)`?

- [ ] `for (i = 1; i <= n; i *= 2) for (j = 1; j <= i; ++j)`
- [x] `for (i = 1; i <= n; ++i) for (j = i; j <= n; j += i)`
- [ ] `for (i = 1; i * i <= n; ++i) for (j = 1; j <= n; ++j)`
- [x] `for (i = 1; i <= n; ++i) for (j = 1; j <= n; j *= 2)`

The first is a geometric series, `Θ(n)`. The second is the harmonic loop, `n·Hₙ = Θ(n log n)`. The
third is `√n · n = Θ(n^1.5)`. The fourth multiplies two independent counts: `n · log n`.
:::

## Exercises

:::exercise Counting the calls {easy}
How many times is `fib` called (including the first call) when you evaluate `fib(n)`?

```cpp
long long fib(int n) {
    if (n <= 1) return n;
    return fib(n - 1) + fib(n - 2);
}
```

Running it for `n = 80` would make about `10¹⁷` calls. Instead, write a recurrence for the number of
calls `C(n)` and evaluate it with a loop.

**Input:** one integer `n` (`0 ≤ n ≤ 80`).
**Output:** the number of calls.

```cpp starter
#include <iostream>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    // C(0) = C(1) = 1 (the call itself), C(n) = 1 + C(n-1) + C(n-2).
    std::vector<long long> calls(n + 2);
    calls[0] = calls[1] = 1;
    for (int i = 2; i <= n; ++i) calls[i] = 1 + calls[i - 1] + calls[i - 2];
    std::cout << calls[n] << '\n';
}
```

```hint
A call with `n ≤ 1` makes no further calls, so `C(0) = C(1) = 1`. A call with `n ≥ 2` is itself one
call plus everything `fib(n−1)` and `fib(n−2)` cause: `C(n) = 1 + C(n−1) + C(n−2)`.
```

```hint
Fill an array from small `n` upward. The values grow like `1.618ⁿ`: use `long long`.
```

```stdin
4
```

```expected
9
```

```stdin
0
```

```expected
1
```

```stdin
80
```

```expected hidden
75778124746287811
```

```checks
mustnot fib\s*\(\s*n\s*-\s*1\s*\) :: Don't call the exponential fib itself; evaluate the recurrence for C(n).
```
:::

:::exercise The exact merge sort recurrence {medium}
Merge sort on `n` elements splits into halves of sizes `⌊n/2⌋` and `⌈n/2⌉`. Its cost is defined by

```
T(1) = 0
T(n) = T(⌊n/2⌋) + T(⌈n/2⌉) + n        for n ≥ 2
```

Compute `T(n)` exactly for `n` up to `10¹⁷`. A direct recursive implementation makes `Θ(n)` calls, far
too many. But look at the recursion tree: how many **different** arguments appear on each level?

**Input:** one integer `n` (`1 ≤ n ≤ 10¹⁷`).
**Output:** `T(n)`.

```cpp starter
#include <iostream>

int main() {
    long long n;
    std::cin >> n;
}
```

```cpp solution
#include <iostream>
#include <map>

std::map<long long, long long> memo;

long long T(long long n) {
    if (n == 1) return 0;
    if (auto it = memo.find(n); it != memo.end()) return it->second;
    long long r = T(n / 2) + T(n - n / 2) + n;
    memo[n] = r;
    return r;
}

int main() {
    long long n;
    std::cin >> n;
    std::cout << T(n) << '\n';
    std::cerr << memo.size() << " distinct arguments\n";   // about 2·log2(n)
}
```

```hint
On level `k` of the tree, every argument is either `⌊n/2ᵏ⌋` or `⌊n/2ᵏ⌋ + 1`. So there are at most
two distinct values per level and about `2 log₂ n` in total.
```

```hint
Memoize: keep a `std::map<long long, long long>` from `n` to `T(n)`, and return the stored value when
you see an argument again. `⌈n/2⌉` is `n - n / 2`.
```

```stdin
5
```

```expected
12
```

```stdin
1
```

```expected
0
```

```stdin
1024
```

```expected
10240
```

```stdin
100000000000000000
```

```expected hidden
5655884811924144128
```

```stdin
99999999999999999
```

```expected hidden
5655884811924144070
```

:::

:::exercise The harmonic loop {hard}
How many times does `work()` run?

```cpp
for (long long i = 1; i <= n; ++i)
    for (long long j = i; j <= n; j += i)
        work();
```

The inner loop runs `⌊n/i⌋` times, so the answer is `S(n) = ⌊n/1⌋ + ⌊n/2⌋ + … + ⌊n/n⌋`. Summing it
term by term takes `Θ(n)` time, which is too slow for `n = 10¹²`. Find an `O(√n)` method.

**Input:** one integer `n` (`1 ≤ n ≤ 10¹²`).
**Output:** `S(n)`.

```cpp starter
#include <iostream>

int main() {
    long long n;
    std::cin >> n;
}
```

```cpp solution
#include <iostream>

int main() {
    long long n;
    std::cin >> n;
    // floor(n / i) takes at most 2·sqrt(n) distinct values. For each value q, the indices
    // with floor(n / i) == q form one contiguous block [i, n / q]: add them all at once.
    long long total = 0;
    for (long long i = 1; i <= n;) {
        long long q = n / i;
        long long last = n / q;          // largest index with the same quotient
        total += q * (last - i + 1);
        i = last + 1;
    }
    std::cout << total << '\n';
}
```

```hint
List `⌊n/i⌋` for `n = 20`: `20 10 6 5 4 3 2 2 2 2 1 1 1 1 1 1 1 1 1 1`. Long runs of equal values.
For `i ≤ √n` there are at most `√n` values; for `i > √n`, the quotient is below `√n`, so again at most
`√n` distinct values.
```

```hint
If `q = ⌊n/i⌋`, the **last** index with the same quotient is `⌊n/q⌋`. Add `q · (block length)` and jump
straight past the block.
```

```hint
Alternative: `S(n) = 2·(⌊n/1⌋ + … + ⌊n/k⌋) − k²` with `k = ⌊√n⌋` (count lattice points under the
hyperbola `i·j ≤ n` and use symmetry). Either way, use `long long` everywhere.
```

```stdin
10
```

```expected
27
```

```stdin
1
```

```expected
1
```

```stdin
1000000
```

```expected hidden
13970034
```

```stdin
1000000000000
```

```expected hidden
27785452449086
```

```stdin
999999999989
```

```expected hidden
27785452448353
```


:::
