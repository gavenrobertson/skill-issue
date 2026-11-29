---
title: Big-O, Big-Θ and Big-Ω
summary: What asymptotic notation actually means, how to prove a bound with constants, the growth-rate hierarchy, and why best, worst and average case are a separate question from O, Θ and Ω.
---

## Why count steps instead of seconds?

Two programs that solve the same problem can differ by a factor of a million in speed, and that
factor usually has nothing to do with the compiler or the CPU. It comes from **how the number of
steps grows with the input size `n`**. Doubling `n` doubles the work of a linear scan, quadruples the
work of a nested double loop, and squares the work of a brute force over all subsets.

So instead of timing code, we describe it with a function `T(n)`: the number of basic steps
(comparisons, additions, array accesses) the algorithm performs on an input of size `n`. Then we throw
away everything that does not matter for large `n`: constant factors (which depend on the machine) and
lower-order terms (which are dwarfed). What remains is the **order of growth**.

```cpp run
#include <iostream>

// Count the basic steps of three algorithms instead of timing them.
long long linear(long long n) { long long c = 0; for (long long i = 0; i < n; ++i) ++c; return c; }

long long quadratic(long long n) {
    long long c = 0;
    for (long long i = 0; i < n; ++i)
        for (long long j = i + 1; j < n; ++j) ++c;    // every pair (i, j) once
    return c;
}

long long logarithmic(long long n) { long long c = 0; while (n > 1) { n /= 2; ++c; } return c; }

int main() {
    for (long long n : {10, 100, 1000, 10000}) {
        std::cout << "n=" << n << "  log: " << logarithmic(n) << "  linear: " << linear(n)
                  << "  pairs: " << quadratic(n) << '\n';
    }
}
```

```output
n=10  log: 3  linear: 10  pairs: 45
n=100  log: 6  linear: 100  pairs: 4950
n=1000  log: 9  linear: 1000  pairs: 499500
n=10000  log: 13  linear: 10000  pairs: 49995000
```

Every time `n` grows tenfold, the logarithmic count grows by about 3, the linear count by 10x and the
pair count by about 100x. That is the whole story of asymptotic analysis in one table.

## The three definitions

Let `f(n)` and `g(n)` be positive functions (step counts).

| Notation | Read as | Definition |
| --- | --- | --- |
| `f ∈ O(g)` | "f grows **at most** like g" | there are constants `c > 0` and `n₀` with `f(n) ≤ c·g(n)` for all `n ≥ n₀` |
| `f ∈ Ω(g)` | "f grows **at least** like g" | there are constants `c > 0` and `n₀` with `f(n) ≥ c·g(n)` for all `n ≥ n₀` |
| `f ∈ Θ(g)` | "f grows **exactly** like g" | `f ∈ O(g)` **and** `f ∈ Ω(g)` |

People write `f = O(g)`, but it really is a set membership: `O(n²)` is the set of all functions that
grow no faster than `n²`. The constants `c` and `n₀` are the key: they let you ignore the machine
(`c`) and small inputs (`n₀`).

**Example proof.** Claim: `f(n) = 3n² + 10n + 5` is `Θ(n²)`.

- Upper bound: for `n ≥ 1`, `10n ≤ 10n²` and `5 ≤ 5n²`, so `f(n) ≤ 3n² + 10n² + 5n² = 18n²`.
  Take `c = 18`, `n₀ = 1`.
- Lower bound: `f(n) ≥ 3n²` for all `n ≥ 1`. Take `c = 3`, `n₀ = 1`.

Both hold, so `f ∈ Θ(n²)`. Notice that the proof never needed the exact values of the constants to be
tight; any constants that work are fine.

**A useful shortcut: limits.** If `L = lim f(n)/g(n)` exists as `n → ∞`, then

- `0 < L < ∞` means `f ∈ Θ(g)`,
- `L = 0` means `f ∈ O(g)` but not `Ω(g)` (written `f ∈ o(g)`, "little-o": strictly slower),
- `L = ∞` means `f ∈ Ω(g)` but not `O(g)` (written `f ∈ ω(g)`).

For example `lim n log n / n² = lim log n / n = 0`, so `n log n ∈ o(n²)`.

> **Pitfall:** `O` is only an upper bound. "Binary search is O(n²)" is a **true** statement, just a
> useless one. In interviews and on contest sites, people say "O" when they mean the tight bound Θ.
> When you analyze your own code, aim for the tight bound, and say Θ when you have proved both sides.

## Cases versus bounds

"Worst case", "best case" and "average case" are **not** the same thing as O, Θ and Ω. A case picks
**which inputs** you look at; a bound describes **how a function grows**. You can combine them freely:

- Insertion sort, **worst case** (reversed input): `Θ(n²)`.
- Insertion sort, **best case** (already sorted input): `Θ(n)`.
- So "insertion sort is `O(n²)`" (on every input) and "insertion sort is `Ω(n)`" (on every input) are
  both true, but "insertion sort is `Θ(n²)`" is false without saying "in the worst case".
- Quicksort with random pivots: `Θ(n log n)` **expected** (averaged over its own coin flips) for every
  input, `Θ(n²)` worst case.

Unless stated otherwise, complexity claims in this track are **worst case**, because a judge (or an
attacker) picks the input.

## Rules that do most of the work

- **Constants vanish:** `5n ∈ Θ(n)`, `n/100 ∈ Θ(n)`.
- **Lower-order terms vanish:** `n² + n log n + 1000 ∈ Θ(n²)`. In a sum, the fastest-growing term wins.
- **Products multiply:** a loop of `Θ(n)` iterations whose body is `Θ(log n)` is `Θ(n log n)`.
- **Sequences add:** sorting (`n log n`) followed by a scan (`n`) is `Θ(n log n + n) = Θ(n log n)`.
- **Log bases don't matter:** `log₂ n = log₁₀ n / log₁₀ 2`, a constant factor. Write just `log n`.
  (But exponent bases **do** matter: `4ⁿ = (2ⁿ)²` is not `Θ(2ⁿ)`.)
- **Several inputs, several variables:** a grid of `R` rows and `C` columns is `Θ(R·C)`, not `Θ(n²)`.
  Merging two sorted lists of lengths `n` and `m` is `Θ(n + m)`. Don't collapse variables that the
  problem keeps separate.

The growth hierarchy you should know by heart, slowest first:

```
1  <  log n  <  √n  <  n  <  n log n  <  n²  <  n³  <  2ⁿ  <  n!  <  nⁿ
```

Two facts worth remembering: any power of a log grows slower than any power of `n` (`(log n)¹⁰⁰ ∈
o(n^0.01)`), and any polynomial grows slower than any exponential (`n¹⁰⁰ ∈ o(1.01ⁿ)`). Also
`log(n!) ∈ Θ(n log n)` (Stirling), which is why comparison sorting cannot beat `n log n` (you will see
the proof in the next module).

:::quiz
Which statements are true? (`log` is base 2.)

- [x] `n log n ∈ O(n²)`
- [ ] `2ⁿ⁺¹ ∉ Θ(2ⁿ)`
- [x] `4ⁿ ∉ O(2ⁿ)`
- [x] `log(n³) ∈ Θ(log n)`
- [ ] `n² ∈ O(n log n)`

`2ⁿ⁺¹ = 2·2ⁿ` is a constant factor away from `2ⁿ`, so it **is** `Θ(2ⁿ)`. But `4ⁿ / 2ⁿ = 2ⁿ` is
unbounded, so `4ⁿ` is not `O(2ⁿ)`. `log(n³) = 3 log n`. And `n²/(n log n) = n / log n → ∞`.
:::

:::quiz
Insertion sort makes about `n²/2` comparisons on reversed input and `n − 1` on sorted input. Which
claim is correct **without** naming a case?

- [ ] Insertion sort is `Θ(n²)`.
- [x] Insertion sort is `O(n²)`.
- [ ] Insertion sort is `Θ(n)`.
- [ ] Insertion sort is `Ω(n²)`.

On every input the cost is at most about `n²/2`, so `O(n²)` holds for all inputs. `Ω(n²)` fails
because sorted inputs are linear, and `Θ(n)` fails because reversed inputs are quadratic. Only the
statement "**worst case** `Θ(n²)`" is tight.
:::

## Exercises

:::exercise Count the pairs {easy}
How many times does `work()` run in this loop nest?

```cpp
for (long long i = 0; i < n; ++i)
    for (long long j = i + 1; j < n; ++j)
        work();
```

Running the loops is not an option: `n` can be up to `10⁹`, so they would take `5·10¹⁷` steps.
Derive a closed formula instead and print it.

**Input:** one integer `n` (`1 ≤ n ≤ 10⁹`).
**Output:** the number of calls to `work()`.

```cpp starter
#include <iostream>

int main() {
    long long n;
    std::cin >> n;
    // print the number of (i, j) pairs with 0 <= i < j < n
}
```

```cpp solution
#include <iostream>

int main() {
    long long n;
    std::cin >> n;
    // Row i contributes n - 1 - i calls: (n-1) + (n-2) + ... + 0 = n(n-1)/2.
    std::cout << n * (n - 1) / 2 << '\n';
}
```

```hint
Row `i` of the outer loop makes `n − 1 − i` inner iterations. Add them up: `(n−1) + (n−2) + … + 1 + 0`.
```

```hint
The answer for `n = 10⁹` is about `5·10¹⁷`, far beyond `int`. Use `long long` for `n` itself so that
`n * (n - 1)` is computed in 64 bits.
```

```stdin
4
```

```expected
6
```

```stdin
1
```

```expected
0
```

```stdin
1000000000
```

```expected hidden
499999999500000000
```

```checks
mustnot for\s*\([^;]*;[^;]*;[^)]*\)\s*\{?\s*for\b :: Don't simulate the loops; derive the formula.
```
:::

:::exercise Doubling loop {medium}
Here the outer loop variable doubles, and the inner loop runs `i` times:

```cpp
for (long long i = 1; i < n; i *= 2)
    for (long long j = 0; j < i; ++j)
        work();
```

Print how many times `work()` runs. This time `n` can be as large as `10¹⁸`, so the inner loop must not
be simulated, but the outer loop has only about 60 iterations, which is fine. Then think about what
the total is in Θ terms: is this loop nest `Θ(n log n)` or something smaller?

**Input:** one integer `n` (`1 ≤ n ≤ 10¹⁸`).
**Output:** the number of calls to `work()`.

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
    // The inner loop runs 1 + 2 + 4 + ... + 2^k, where 2^k is the largest power of two below n.
    // A geometric series is dominated by its last term, so the total is Θ(n), not Θ(n log n).
    long long total = 0;
    for (long long i = 1; i < n; i *= 2) total += i;
    std::cout << total << '\n';
}
```

```hint
The inner loop contributes `1 + 2 + 4 + …`: one term per outer iteration. Add the terms instead of
counting one by one.
```

```hint
`1 + 2 + … + 2ᵏ = 2ᵏ⁺¹ − 1`, less than `2n`. A geometric series is `Θ(its largest term)`, so the whole
nest is **linear**, a classic trap for people who multiply "log n outer iterations" by "n inner".
```

```stdin
5
```

```expected
7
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

```expected hidden
1023
```

```stdin
1000000000000000000
```

```expected hidden
1152921504606846975
```

```checks
mustnot \+\+\s*j|j\s*\+\+ :: Don't run the inner loop; add its iteration counts directly.
```
:::

:::exercise Order of growth {hard}
You are given `m` functions of the form

```
f(n) = k · cⁿ · nᵃ · (log n)ᵇ
```

each described by four integers `k c a b` (`k ≥ 1`, `c ≥ 1`, `a ≥ 0`, `b ≥ 0`). Sort them from slowest
to fastest growing **asymptotically**. Functions that are Θ of each other form one group.

**Input:** `m` (`1 ≤ m ≤ 1000`), then `m` lines `k c a b` (each value at most `10⁹`). Function `i`
is the `i`-th line, counting from 1.
**Output:** one line with the groups from slowest to fastest, separated by ` < `. Inside a group,
list the indices in increasing order separated by ` = `.

**Example.** For `5n²`, `n log n`, `2ⁿ`, `n²`, the line is `2 < 1 = 4 < 3`.

```cpp starter
#include <iostream>

int main() {
    int m;
    std::cin >> m;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <tuple>
#include <vector>

struct Fn {
    long long c, a, b;
    int index;
};

int main() {
    int m;
    std::cin >> m;
    std::vector<Fn> fs(m);
    for (int i = 0; i < m; ++i) {
        long long k;
        std::cin >> k >> fs[i].c >> fs[i].a >> fs[i].b;   // k is a constant factor: irrelevant
        fs[i].index = i + 1;
    }
    // An exponential base dominates any polynomial, a polynomial dominates any power of log.
    auto key = [](const Fn& f) { return std::tie(f.c, f.a, f.b); };
    std::sort(fs.begin(), fs.end(), [&](const Fn& x, const Fn& y) {
        if (key(x) != key(y)) return key(x) < key(y);
        return x.index < y.index;
    });
    for (int i = 0; i < m; ++i) {
        if (i > 0) std::cout << (key(fs[i]) == key(fs[i - 1]) ? " = " : " < ");
        std::cout << fs[i].index;
    }
    std::cout << '\n';
}
```

```hint
The coefficient `k` never matters. Which of `c`, `a`, `b` should you compare first? Compare
`2ⁿ` with `n¹⁰⁰⁰`, and `n` with `(log n)¹⁰⁰⁰`.
```

```hint
`c = 1` makes `cⁿ = 1`, so those functions are plain polylog-times-polynomial. Two functions are in the
same group exactly when their `(c, a, b)` triples are equal. Sorting by the tuple `(c, a, b, index)`
gives the order; then compare neighbors to decide between ` = ` and ` < `.
```

```stdin
4
5 1 2 0
1 1 1 1
1 2 0 0
1 1 2 0
```

```expected
2 < 1 = 4 < 3
```

```stdin
1
7 3 2 1
```

```expected
1
```

```stdin
6
1 1 0 0
1000000000 1 0 0
1 1 0 1000
1 1 1 0
1 2 1000000000 0
1 3 0 0
```

```expected hidden
1 = 2 < 3 < 4 < 5 < 6
```

```stdin
5
2 2 1 1
3 2 1 1
1 2 1 2
1 2 2 0
1 1 1000000000 1000000000
```

```expected hidden
5 < 1 = 2 < 3 < 4
```
:::
