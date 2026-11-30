---
title: Summation Error and Compensated Sums
summary: How rounding errors accumulate when you add many numbers, why order matters, pairwise summation, Kahan's compensated summation and Neumaier's improvement, error-free transformations (TwoSum), and the compiler flags and algorithms that silently destroy them.
---

## How errors pile up

Adding `n` numbers left to right performs `n - 1` roundings, and each one can introduce a relative error of
`u` **of the running sum**. The classic bound for naive (recursive) summation is

```
|computed - exact|  <=  (n - 1) x u x (|x1| + |x2| + ... + |xn|)      (to first order)
```

In practice the errors are partly random and tend to grow like `sqrt(n) x u`, but systematic cases exist.
The bound also shows the two enemies: **many terms** (large `n`) and **cancellation** (when
`sum |xi|` is much larger than `|sum xi|`, the relative error of the result can be huge).

The **order** matters too. Every addition rounds relative to the *running sum*, so small terms added to a
large running sum lose their low bits, or vanish entirely. Here is the harmonic series `1 + 1/2 + 1/3 + ...`
in `float`, forwards and backwards:

```cpp run
#include <format>
#include <iostream>

int main() {
    const int n = 10'000'000;
    float forward = 0, backward = 0;
    double reference = 0;
    for (int i = 1; i <= n; ++i) forward += 1.0f / static_cast<float>(i);
    for (int i = n; i >= 1; --i) backward += 1.0f / static_cast<float>(i);
    for (int i = n; i >= 1; --i) reference += 1.0 / i;
    std::cout << std::format("forward  {:.6f}\nbackward {:.6f}\ndouble   {:.6f}\n", forward, backward, reference);
}
```

```output
forward  15.403683
backward 16.686031
double   16.695311
```

Forwards, the running sum reaches about 15.4 and from then on every `1/i` is smaller than half a gap of
the sum (`2^-20` near 16), so the sum **stops growing**: millions of terms are thrown away. Backwards, the
small terms are added first, while the sum is small.

> **Tip:** The cheapest fix for `float` data is to accumulate in a `double`. Its 29 extra bits absorb the
> errors of millions of additions. For `double` data the next options are below.

## Pairwise summation

Split the range in half, sum each half recursively, add the two results. Each value now takes part in only
about `log2(n)` additions, so the error bound drops from `n x u` to `log2(n) x u`. With a base case that
sums small blocks (8 to 128 elements) naively, it costs no more than a naive loop. NumPy's `sum` works this
way.

```cpp
double pairwise(const double* x, std::size_t n) {
    if (n <= 8) {
        double s = 0;
        for (std::size_t i = 0; i < n; ++i) s += x[i];
        return s;
    }
    const std::size_t half = n / 2;
    return pairwise(x, half) + pairwise(x + half, n - half);
}
```

## Error-free transformations

The rounding error of an addition is itself a double, and you can compute it **exactly**. For
`|a| >= |b|`, with `s = fl(a + b)`:

```
err = (a - s) + b         // exactly a + b - s  (Dekker's Fast2Sum)
```

so `a + b == s + err` holds *exactly*, with no rounding at all. Without knowing which operand is larger,
Knuth's **TwoSum** takes six operations:

```cpp
// s + e == a + b exactly (for finite values, round-to-nearest)
void two_sum(double a, double b, double& s, double& e) {
    s = a + b;
    const double bb = s - a;
    e = (a - (s - bb)) + (b - bb);
}
```

These are called **error-free transformations**, and they are the building blocks of compensated
algorithms and of "double-double" arithmetic (about 106 bits of precision from two doubles).

## Kahan summation

William Kahan's 1965 algorithm carries the lost low-order part of the sum in a **compensation** variable
`c` and feeds it back into the next addition:

```cpp
double sum = 0.0, c = 0.0;          // c: what was lost so far (with the opposite sign)
for (double x : values) {
    const double y = x - c;         // correct the next term by the previous loss
    const double t = sum + y;       // big + small: low bits of y are lost here...
    c = (t - sum) - y;              // ...and recovered here: (t - sum) is what was actually added
    sum = t;
}
```

The error bound becomes `2u x sum |xi|`, **independent of `n`** (plus a tiny `n^2 u^2` term). Ten million
additions are as accurate as two.

## Neumaier's improvement

Kahan's recovery `(t - sum) - y` is Fast2Sum and assumes `|sum| >= |y|`. When a term is larger than the
running sum, the lost bits belong to the *sum*, not to the term, and Kahan's compensation is wrong.
**Neumaier** (1974, also called Kahan-Babuska) uses whichever order is correct, and adds the accumulated
compensation once at the end:

```cpp
double sum = 0.0, c = 0.0;
for (double x : values) {
    const double t = sum + x;
    if (std::abs(sum) >= std::abs(x)) c += (sum - t) + x;   // lost low bits of x
    else c += (x - t) + sum;                                // lost low bits of sum
    sum = t;
}
const double result = sum + c;
```

```cpp run
#include <cmath>
#include <format>
#include <initializer_list>
#include <iostream>

int main() {
    const auto values = {1.0, 1e100, 1.0, -1e100};    // exact sum: 2
    double naive = 0, kahan = 0, kc = 0, neumaier = 0, nc = 0;
    for (double x : values) {
        naive += x;

        const double y = x - kc;
        const double t = kahan + y;
        kc = (t - kahan) - y;
        kahan = t;

        const double s = neumaier + x;
        nc += std::abs(neumaier) >= std::abs(x) ? (neumaier - s) + x : (x - s) + neumaier;
        neumaier = s;
    }
    std::cout << std::format("naive {}  kahan {}  neumaier {}\n", naive, kahan, neumaier + nc);
}
```

```output
naive 0  kahan 0  neumaier 2
```

## What destroys compensated sums

- **`-ffast-math`** (and `-fassociative-math`, which it implies) lets the compiler treat floating-point
  addition as associative. Then `(t - sum) - y` is "obviously" `((sum + y) - sum) - y = 0`, the compensation
  disappears, and Kahan becomes a naive loop, silently. Never compile compensated algorithms with it.
- **`std::reduce`** (and the parallel algorithms) may add the elements in **any** order and grouping, so the
  result can change between runs, compilers or thread counts. `std::accumulate` is strictly left to right.
- **x87 extended precision** (old 32-bit builds, or `long double`) keeps intermediates in 80-bit registers,
  which changes where rounding happens. On x86-64 GCC uses SSE, where every `double` operation rounds to
  `double`.

| Method | Error bound (relative to `sum abs(xi)`) | Cost per element |
| --- | --- | --- |
| naive | `(n - 1) u` | 1 add |
| pairwise | `~ log2(n) u` | ~1 add (plus recursion overhead) |
| Kahan | `2u + O(n u^2)` | 4 adds |
| Neumaier | `2u + O(n u^2)`, robust to large terms | 4 adds, 1 compare |
| accumulate `float` in `double` | `(n - 1) x 2^-53` relative to the `float` data | 1 add + conversion |

:::quiz
Why does compiling with `-ffast-math` break Kahan summation?

- [ ] It turns `double` into `float`.
- [x] It lets the compiler reassociate additions, so it simplifies the compensation `(t - sum) - y` to zero.
- [ ] It disables SSE instructions.
- [ ] It makes subtraction round toward zero.

Under fast-math the compiler may assume `(a + b) - a == b`, which is true for real numbers and exactly
what the compensation term relies on *not* being true for floating-point numbers.
:::

:::quiz
Which of these sums is guaranteed to add the elements strictly left to right?

- [x] `std::accumulate(v.begin(), v.end(), 0.0)`
- [ ] `std::reduce(v.begin(), v.end(), 0.0)`
- [ ] `std::reduce(std::execution::par, v.begin(), v.end(), 0.0)`
- [ ] All of them; the standard requires it for floating-point types.

`std::reduce` requires the operation to be associative and commutative and may regroup it however it
likes (that is what makes it parallelizable). For floating-point addition the result can differ.
:::

:::exercise Harmonic sums in float {easy}
Read `n` (`1 <= n <= 20000000`). Compute the harmonic sum `1/1 + 1/2 + ... + 1/n` three ways:

1. **forward** in `float`, `i = 1` up to `n`, adding `1.0f / i` (computed in `float`);
2. **backward** in `float`, `i = n` down to `1`;
3. **double**: backward, in `double`, adding `1.0 / i`.

**Output:** three lines `forward F`, `backward B`, `double D`, each value with `std::format("{:.6f}")`.

```cpp starter
#include <format>
#include <iostream>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <format>
#include <iostream>

int main() {
    int n;
    std::cin >> n;
    float forward = 0, backward = 0;
    double reference = 0;
    for (int i = 1; i <= n; ++i) forward += 1.0f / static_cast<float>(i);
    for (int i = n; i >= 1; --i) backward += 1.0f / static_cast<float>(i);
    for (int i = n; i >= 1; --i) reference += 1.0 / i;
    std::cout << std::format("forward {:.6f}\nbackward {:.6f}\ndouble {:.6f}\n", forward, backward, reference);
}
```

```hint
`1.0f / static_cast<float>(i)` keeps the division in `float`. Writing `1.0 / i` would compute in double and
convert the result back, which is not the same.
```

```stdin
10
```

```expected
forward 2.928968
backward 2.928968
double 2.928968
```

```stdin
1000000
```

```expected
forward 14.357358
backward 14.392652
double 14.392727
```

```stdin
1
```

```expected hidden
forward 1.000000
backward 1.000000
double 1.000000
```

```stdin
20000000
```

```expected hidden
forward 15.403683
backward 17.390091
double 17.388459
```

```checks
must \bfloat\b :: Do the float sums in float.
```
:::

:::exercise Pairwise summation {medium}
Sum `n` copies of the double `x` in two ways and print both with `std::format("{:.10f}")`:

1. **naive**: one accumulator, left to right;
2. **pairwise**: if the range has at most 8 elements, sum it naively; otherwise split it into a first half
   of `size / 2` elements and the rest, and add the two pairwise sums.

Store the values in a `std::vector<double>` and implement pairwise summation recursively (with indices
or iterators), so that it would work for any data.

**Input:** `n x` with `0 <= n <= 2000000`.
**Output:** `naive A` and `pairwise B` on two lines.

```cpp starter
#include <format>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    double x;
    std::cin >> n >> x;
}
```

```cpp solution
#include <cstddef>
#include <format>
#include <iostream>
#include <vector>

double pairwise(const std::vector<double>& v, std::size_t lo, std::size_t hi) {
    if (hi - lo <= 8) {
        double s = 0;
        for (std::size_t i = lo; i < hi; ++i) s += v[i];
        return s;
    }
    const std::size_t mid = lo + (hi - lo) / 2;
    return pairwise(v, lo, mid) + pairwise(v, mid, hi);
}

int main() {
    std::size_t n;
    double x;
    std::cin >> n >> x;
    const std::vector<double> v(n, x);
    double naive = 0;
    for (double e : v) naive += e;
    std::cout << std::format("naive {:.10f}\npairwise {:.10f}\n", naive, pairwise(v, 0, n));
}
```

```hint
Write `double pairwise(const std::vector<double>& v, std::size_t lo, std::size_t hi)` for the half-open range
`[lo, hi)`, with `mid = lo + (hi - lo) / 2`.
```

```stdin
1000000 0.1
```

```expected
naive 100000.0000013329
pairwise 100000.0000000000
```

```stdin
7 0.1
```

```expected
naive 0.7000000000
pairwise 0.7000000000
```

```stdin
0 3.5
```

```expected hidden
naive 0.0000000000
pairwise 0.0000000000
```

```stdin
2000000 0.7
```

```expected hidden
naive 1399999.9999478997
pairwise 1400000.0000000000
```

```checks
must pairwise|recurs :: Implement the recursive pairwise sum.
```
:::

:::exercise Kahan versus Neumaier {medium}
Read `n` and then `n` doubles. Print the sum computed by three algorithms, each with
`std::format("{:.6f}")`:

1. **naive** left-to-right summation;
2. **Kahan** compensated summation;
3. **Neumaier** summation (add the compensation at the end).

**Output:** `naive A kahan B neumaier C` on one line.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

double naive_sum(const std::vector<double>& v) {
    double s = 0;
    for (double x : v) s += x;
    return s;
}

double kahan_sum(const std::vector<double>& v) {
    double sum = 0, c = 0;
    for (double x : v) {
        const double y = x - c;
        const double t = sum + y;
        c = (t - sum) - y;
        sum = t;
    }
    return sum;
}

double neumaier_sum(const std::vector<double>& v) {
    double sum = 0, c = 0;
    for (double x : v) {
        const double t = sum + x;
        if (std::abs(sum) >= std::abs(x)) c += (sum - t) + x;
        else c += (x - t) + sum;
        sum = t;
    }
    return sum + c;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<double> v(static_cast<std::size_t>(n));
    for (auto& x : v) std::cin >> x;
    std::cout << std::format("naive {:.6f} kahan {:.6f} neumaier {:.6f}\n", naive_sum(v), kahan_sum(v),
                             neumaier_sum(v));
}
```

```hint
Kahan: `y = x - c; t = sum + y; c = (t - sum) - y; sum = t;`
```

```hint
Neumaier: compute `t = sum + x`, then add the lost part to `c` using whichever of `sum` and `x` is larger in
magnitude as the "big" operand, and return `sum + c`.
```

```stdin
4
1 1e100 1 -1e100
```

```expected
naive 0.000000 kahan 0.000000 neumaier 2.000000
```

```stdin
3
1e16 1 -1e16
```

```expected
naive 0.000000 kahan 0.000000 neumaier 1.000000
```

```stdin
0
```

```expected hidden
naive 0.000000 kahan 0.000000 neumaier 0.000000
```

```stdin
6
1e16 1 1 1 1 -1e16
```

```expected hidden
naive 0.000000 kahan 4.000000 neumaier 4.000000
```

```stdin
5
3 1e20 -1e20 1e-3 4
```

```expected hidden
naive 4.001000 kahan 4.001000 neumaier 7.001000
```

```checks
must std::abs|fabs :: Neumaier needs to compare magnitudes.
```
:::
