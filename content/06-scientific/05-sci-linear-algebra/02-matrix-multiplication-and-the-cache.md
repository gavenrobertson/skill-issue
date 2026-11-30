---
title: Matrix Multiplication and the Cache
summary: The same O(n^3) product can run ten times faster or slower depending on loop order; learn why i-k-j beats i-j-k, and how cache blocking (tiling) keeps the working set in cache.
---

## The product

For an `m x n` matrix `A` and an `n x p` matrix `B`, the product `C = AB` is the `m x p` matrix with

```
C(i, j) = sum over k of A(i, k) * B(k, j)
```

That's `m * p` dot products of length `n`: `2mnp` floating-point operations (flops), or `2n^3` for square
matrices. Unlike the matrix-vector product, every element of `A` and `B` is used `n` times. With `3n^2`
numbers and `2n^3` operations there is plenty of **reuse**, so a well-written multiply is limited by
arithmetic, not memory. A badly written one is limited by memory anyway, and that difference is what this
lesson is about.

## Six loop orders, one result

The textbook loop nest is `i`, `j`, `k`:

```cpp
for (std::size_t i = 0; i < m; ++i)
    for (std::size_t j = 0; j < p; ++j) {
        double sum = 0;
        for (std::size_t k = 0; k < n; ++k) sum += a(i, k) * b(k, j);
        c(i, j) = sum;
    }
```

The three loops can be nested in any of `3! = 6` orders and still compute the same `C` (for integers,
exactly the same; for floating point see the note below). What changes is the **memory access pattern of
the innermost loop**, because that's where nearly all the time goes. With row-major storage:

| Inner loop | `A(i, k)` stride | `B(k, j)` stride | `C(i, j)` stride | Verdict |
| --- | --- | --- | --- | --- |
| `k` (`ijk`, `jik`) | 1 | `p` (walks down a column) | 0 | one cache miss per `B` element |
| `j` (`ikj`, `kij`) | 0 | 1 | 1 | everything streams: fast |
| `i` (`jki`, `kji`) | `n` | 0 | `p` | two columns walked: slowest |

A cache line holds 64 bytes, i.e. 8 doubles. A stride-1 walk uses all 8 values of every line it loads; a
stride-`p` walk (for large `p`) loads a whole line to use **one** value, and by the time it comes back for
the neighbor, the line has been evicted. That's the "i-j-k is slow" effect.

The **i-k-j** order fixes it by hoisting `A(i, k)` out of the inner loop:

```cpp
for (std::size_t i = 0; i < m; ++i)
    for (std::size_t k = 0; k < n; ++k) {
        const double aik = a(i, k);            // stays in a register
        for (std::size_t j = 0; j < p; ++j)
            c(i, j) += aik * b(k, j);          // row k of B and row i of C, both stride 1
    }
```

`C` must start at zero. The inner loop is an `axpy` ("a times x plus y") over contiguous rows, which the
compiler can also vectorize at `-O2`/`-O3`.

Here is a measurement you can run (the IDE shows your machine's timings, which will differ from the sample):

```cpp run
#include <algorithm>
#include <chrono>
#include <cstddef>
#include <iostream>
#include <vector>

using Clock = std::chrono::steady_clock;

int main() {
    const std::size_t n = 400;
    std::vector<double> a(n * n), b(n * n), c(n * n);
    for (std::size_t i = 0; i < n * n; ++i) {
        a[i] = static_cast<double>(i % 7);
        b[i] = static_cast<double>(i % 5);
    }

    auto t0 = Clock::now();
    for (std::size_t i = 0; i < n; ++i)
        for (std::size_t j = 0; j < n; ++j) {
            double sum = 0;
            for (std::size_t k = 0; k < n; ++k) sum += a[i * n + k] * b[k * n + j];
            c[i * n + j] = sum;
        }
    auto t1 = Clock::now();
    const double check1 = c[n * n - 1];

    std::fill(c.begin(), c.end(), 0.0);
    auto t2 = Clock::now();
    for (std::size_t i = 0; i < n; ++i)
        for (std::size_t k = 0; k < n; ++k) {
            const double aik = a[i * n + k];
            for (std::size_t j = 0; j < n; ++j) c[i * n + j] += aik * b[k * n + j];
        }
    auto t3 = Clock::now();

    using ms = std::chrono::duration<double, std::milli>;
    std::cout << "ijk: " << ms(t1 - t0).count() << " ms\n";
    std::cout << "ikj: " << ms(t3 - t2).count() << " ms\n";
    std::cout << "same result: " << (check1 == c[n * n - 1] ? "yes" : "no") << '\n';
}
```

Sample output (one machine, `-O1`):

```
ijk: 92.4 ms
ikj: 41.7 ms
same result: yes
```

The gap grows with `n` (at `n = 2000` it's often 5 to 10x) because a column of `B` stops fitting in cache.

> **Note:** For floating-point matrices, `ijk` and `ikj` add the terms of each `C(i, j)` in the same order
> (`k = 0, 1, 2, ...`), so they give bit-identical results. Orders or algorithms that split the `k` sum
> differently (several accumulators, Strassen, a parallel split over `k`) can change the last bits.

## Cache blocking (tiling)

Even `ikj` has a problem for large matrices: for every row `i` it streams **all** of `B` through the
cache. If `B` doesn't fit, it's re-read from main memory `m` times.

**Tiling** splits the matrices into `T x T` blocks and multiplies block by block, so that the three blocks
in use (one of `A`, `B`, `C`) fit in cache together and each loaded value is reused `T` times before it's
evicted:

```cpp
for (std::size_t ii = 0; ii < n; ii += T)
    for (std::size_t kk = 0; kk < n; kk += T)
        for (std::size_t jj = 0; jj < n; jj += T)
            // multiply block A[ii.., kk..] by block B[kk.., jj..] into C[ii.., jj..]
            for (std::size_t i = ii; i < std::min(ii + T, n); ++i)
                for (std::size_t k = kk; k < std::min(kk + T, n); ++k) {
                    const double aik = a(i, k);
                    for (std::size_t j = jj; j < std::min(jj + T, n); ++j) c(i, j) += aik * b(k, j);
                }
```

- `std::min(ii + T, n)` handles sizes that aren't multiples of `T`: the last block is smaller.
- Three `T x T` blocks of doubles take `24 T^2` bytes. `T = 32` (24 KiB) targets a 32 to 48 KiB L1 cache;
  `T = 64` to `128` targets L2. The best value is found by measuring.
- Because `kk` blocks run in increasing order, each `C(i, j)` still receives its terms in order
  `k = 0, 1, ...`: tiling here doesn't change floating-point results.

Real BLAS libraries (OpenBLAS, BLIS, MKL) go much further: several levels of blocking for L1, L2 and L3,
**packing** blocks into contiguous buffers, and a hand-written **register-blocked micro-kernel** that keeps
a small block of `C` (say 4 x 8) entirely in SIMD registers. They reach 80 to 95% of the CPU's peak flop
rate; a naive triple loop typically gets 1 to 10%. Asymptotically faster algorithms exist (Strassen is
`O(n^2.81)`), but they are less stable numerically and rarely pay off below very large `n`.

> **Tip:** Another classic trick is to multiply by the **transpose**: copy `B^T` once (`O(n^2)`), then
> `C(i, j)` is a dot product of two contiguous rows. It costs memory and a copy, and `ikj` usually does as well.

:::quiz
A square `n x n` matrix product with the textbook algorithm performs how many floating-point operations?

- [ ] `n^2`
- [ ] `n^3`
- [x] `2n^3`
- [ ] `3n^2`

There are `n^2` entries, each a dot product of length `n` with `n` multiplies and `n` additions (strictly
`n - 1` additions plus the initial value, but `2n^3` is the standard count).
:::

:::quiz
In `ikj` order with row-major storage, why is the innermost loop fast?

- [ ] It performs fewer multiplications than `ijk`.
- [x] It walks one row of `B` and one row of `C` contiguously, while `A(i, k)` stays in a register.
- [ ] It avoids writing to `C`.
- [ ] Because the compiler always vectorizes it at `-O0`.

The operation count is identical. What changes is that every cache line loaded is fully used, and the
loop has no loop-carried dependency through memory, so it also vectorizes well at higher optimization levels.
:::

:::exercise Inner-loop strides {easy}
For the product `C = AB` with `A` of size `m x n`, `B` of size `n x p`, all **row-major**, a loop order is
a permutation of `i`, `j`, `k` (outermost first). Print the stride, in elements, with which the
**innermost** loop moves through `A`, `B` and `C`, where `A` is indexed `(i, k)`, `B` is `(k, j)` and `C` is `(i, j)`.

**Input:** `m n p`, then `q`, then `q` loop orders such as `ijk`.
**Output:** for each order one line `order: A=sa B=sb C=sc`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    long long m, n, p;
    int q;
    std::cin >> m >> n >> p >> q;
    // for each order, look at its last letter
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    long long m, n, p;
    int q;
    std::cin >> m >> n >> p >> q;
    (void)m;   // the row count of A never appears in a row-major stride
    for (int t = 0; t < q; ++t) {
        std::string order;
        std::cin >> order;
        long long sa = 0, sb = 0, sc = 0;
        switch (order.back()) {
            case 'i': sa = n; sb = 0; sc = p; break;   // A(i,k): next row; C(i,j): next row
            case 'j': sa = 0; sb = 1; sc = 1; break;   // along rows of B and C
            case 'k': sa = 1; sb = p; sc = 0; break;   // along row of A, down column of B
        }
        std::cout << order << ": A=" << sa << " B=" << sb << " C=" << sc << '\n';
    }
}
```

```hint
Only the innermost index changes in the innermost loop. Moving `i` by one in a row-major `r x c` matrix
indexed `(i, *)` jumps a whole row: `c` elements. Moving the column index jumps 1. An index that doesn't
appear in the subscript gives stride 0.
```

```stdin
2 3 4
3
ijk ikj kji
```

```expected
ijk: A=1 B=4 C=0
ikj: A=0 B=1 C=1
kji: A=3 B=0 C=4
```

```stdin
100 200 300
6
ijk ikj jik jki kij kji
```

```expected hidden
ijk: A=1 B=300 C=0
ikj: A=0 B=1 C=1
jik: A=1 B=300 C=0
jki: A=200 B=0 C=300
kij: A=0 B=1 C=1
kji: A=200 B=0 C=300
```

```stdin
1 1 1
1
jki
```

```expected hidden
jki: A=1 B=0 C=1
```
:::

:::exercise Multiply in i-k-j order {easy}
Read two integer matrices and print their product, computed with the cache-friendly **i-k-j** loop order.

**Input:** `m n p`, then `A` (`m` rows of `n` integers), then `B` (`n` rows of `p` integers), `|value| <= 10^4`.
**Output:** `C = AB`, `m` rows of `p` integers separated by single spaces.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    std::size_t m, n, p;
    std::cin >> m >> n >> p;
    std::vector<long long> a(m * n), b(n * p), c(m * p, 0);
    // read a and b (row-major), compute c with loops i, k, j, print it
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    std::size_t m, n, p;
    std::cin >> m >> n >> p;
    std::vector<long long> a(m * n), b(n * p), c(m * p, 0);
    for (auto& v : a) std::cin >> v;
    for (auto& v : b) std::cin >> v;
    for (std::size_t i = 0; i < m; ++i)
        for (std::size_t k = 0; k < n; ++k) {
            const long long aik = a[i * n + k];
            for (std::size_t j = 0; j < p; ++j) c[i * p + j] += aik * b[k * p + j];
        }
    for (std::size_t i = 0; i < m; ++i) {
        for (std::size_t j = 0; j < p; ++j) std::cout << (j ? " " : "") << c[i * p + j];
        std::cout << '\n';
    }
}
```

```hint
`A(i, k)` is `a[i * n + k]`, `B(k, j)` is `b[k * p + j]`, `C(i, j)` is `c[i * p + j]`. Note the different
row lengths.
```

```stdin
2 3 2
1 2 3
4 5 6
7 8
9 10
11 12
```

```expected
58 64
139 154
```

```stdin
1 1 1
-3
4
```

```expected
-12
```

```stdin
3 1 3
1
-2
0
10000 -10000 5
```

```expected hidden
10000 -10000 5
-20000 20000 -10
0 0 0
```
:::

:::exercise Tiled matrix multiplication {medium}
Implement the **tiled** (cache-blocked) product of two `n x n` matrices with tile size `T`, handling `n`
that is not a multiple of `T`. To keep the input small, the matrices are generated:

```
A(i, j) = (7i + 3j) % 11 - 5        B(i, j) = (5i + 2j) % 13 - 6        (0-based i, j)
```

**Input:** `n T` (`1 <= n <= 200`, `1 <= T`).
**Output:** three lines:

```
blocks: <number of (ii, kk, jj) block triples your loops visit>
trace: <C(0,0) + C(1,1) + ... + C(n-1,n-1)>
corner: <C(n-1, 0)> <C(0, n-1)>
```

The block count must come from your tiled loops (count each innermost block multiplication).

```cpp starter
#include <iostream>
#include <vector>

int main() {
    std::size_t n, T;
    std::cin >> n >> T;
    // generate A and B, multiply them tile by tile, print the three lines
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    std::size_t n, T;
    std::cin >> n >> T;
    std::vector<long long> a(n * n), b(n * n), c(n * n, 0);
    for (std::size_t i = 0; i < n; ++i)
        for (std::size_t j = 0; j < n; ++j) {
            a[i * n + j] = static_cast<long long>((7 * i + 3 * j) % 11) - 5;
            b[i * n + j] = static_cast<long long>((5 * i + 2 * j) % 13) - 6;
        }
    long long blocks = 0;
    for (std::size_t ii = 0; ii < n; ii += T)
        for (std::size_t kk = 0; kk < n; kk += T)
            for (std::size_t jj = 0; jj < n; jj += T) {
                ++blocks;
                const std::size_t iend = std::min(ii + T, n), kend = std::min(kk + T, n), jend = std::min(jj + T, n);
                for (std::size_t i = ii; i < iend; ++i)
                    for (std::size_t k = kk; k < kend; ++k) {
                        const long long aik = a[i * n + k];
                        for (std::size_t j = jj; j < jend; ++j) c[i * n + j] += aik * b[k * n + j];
                    }
            }
    long long trace = 0;
    for (std::size_t i = 0; i < n; ++i) trace += c[i * n + i];
    std::cout << "blocks: " << blocks << '\n';
    std::cout << "trace: " << trace << '\n';
    std::cout << "corner: " << c[(n - 1) * n] << ' ' << c[n - 1] << '\n';
}
```

```hint
Six loops: three over block starts (`ii`, `kk`, `jj`, stepping by `T`) and three inside a block. Each
inner loop ends at `std::min(start + T, n)`, which is what makes the last, partial block work.
```

```hint
The number of blocks per dimension is `ceil(n / T)`, so the triple count is its cube. Note `T` can be
larger than `n`: then there is exactly one block.
```

```stdin
4 2
```

```expected
blocks: 8
trace: -23
corner: -39 -5
```

```stdin
7 3
```

```expected
blocks: 27
trace: -59
corner: -45 -54
```

```stdin
1 5
```

```expected hidden
blocks: 1
trace: 30
corner: 30 30
```

```stdin
200 32
```

```expected hidden
blocks: 343
trace: -66
corner: -87 -30
```

```checks
must std::min :: Clamp the end of each block with std::min so partial blocks work.
```
:::
