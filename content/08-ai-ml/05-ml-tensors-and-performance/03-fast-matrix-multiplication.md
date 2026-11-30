---
title: Fast Matrix Multiplication
summary: Why the naive triple loop is slow, how the i-k-j loop order and cache blocking fix memory access, and how to split a matmul across std::thread workers so the result is bit-for-bit identical for any thread count.
---

Almost all the time in a neural network is spent in **matrix multiplication** (GEMM: GEneral Matrix
Multiply). Dense layers are matmuls, attention is matmuls, and convolutions are usually turned into
matmuls (next lesson). PyTorch hands them to MKL, oneDNN or OpenBLAS on a CPU and to cuBLAS on an NVIDIA
GPU; llama.cpp's ggml has hand-written SIMD kernels for each quantized format. The algorithm is the
same school one you know; the difference between a slow and a fast version is entirely about
**memory access**.

## The cost model

`C = A · B` with `A` of shape `M x K` and `B` of shape `K x N` does `M * N * K` multiply-adds, which is
`2MNK` floating-point operations (FLOPs). A 4096-cube matmul is 137 GFLOP. A modern core can do tens
of GFLOP/s with SIMD, so the arithmetic takes seconds at most. The question is whether you can feed
the arithmetic units: main memory delivers data far slower than the core consumes it, so a good kernel
reuses each value from **cache** as many times as possible.

Two facts about caches drive everything below:

- Memory moves in **cache lines** of 64 bytes (16 floats, 8 doubles). Touching one element loads its
  neighbors for free, so stride-1 access is cheap and large strides waste most of each line.
- Caches are small: roughly 32-48 KB of L1 data cache per core, about 1-2 MB of L2. Data you reuse soon
  stays there; data you reuse much later has been evicted.

## The naive loop and its problem

```cpp
for (i = 0; i < M; ++i)
    for (j = 0; j < N; ++j)
        for (k = 0; k < K; ++k)
            C[i][j] += A[i][k] * B[k][j];      // B walked down a column: stride N
```

The inner loop reads `A[i][k]` with stride 1 (good) and `B[k][j]` with stride `N` (bad): every
iteration touches a new cache line of `B`, and uses one element of it. For large `N`, most of the time
is spent waiting for memory.

## Reorder the loops: i-k-j

Swap the two inner loops. Now `A[i][k]` is a constant for the inner loop, and both `B[k][...]` and
`C[i][...]` are walked with stride 1:

```cpp
for (i = 0; i < M; ++i)
    for (k = 0; k < K; ++k) {
        double a = A[i][k];
        for (j = 0; j < N; ++j)
            C[i][j] += a * B[k][j];            // two stride-1 streams: vectorizes well
    }
```

Same arithmetic, same result for each `C[i][j]`: every element still accumulates its products in
the order `k = 0, 1, 2, ...`. Only the order in which **different** elements are updated changes. The
inner loop is now a "scaled vector add" (an AXPY), which the compiler turns into SIMD instructions.

## Cache blocking (tiling)

i-k-j still streams through all of `B` once per row of `A`. If `B` doesn't fit in cache, it is
re-read from memory `M` times. **Blocking** splits the matrices into tiles of `T x T` and multiplies
tile by tile, so a tile of `B` is reused for `T` rows of `A` while it is still in cache:

```cpp
for (i0 = 0; i0 < M; i0 += T)
    for (k0 = 0; k0 < K; k0 += T)
        for (j0 = 0; j0 < N; j0 += T)
            // the small i-k-j loops over one tile, clamped at the matrix edges
            for (i = i0; i < min(i0 + T, M); ++i)
                for (k = k0; k < min(k0 + T, K); ++k)
                    for (j = j0; j < min(j0 + T, N); ++j)
                        C[i][j] += A[i][k] * B[k][j];
```

Note the **`k0` loop sits outside `j0`**: for a fixed `C[i][j]`, the `k` values are still visited in
increasing order (tile `k0 = 0` first, then `k0 = T`, ...), so blocked i-k-j produces bit-identical
results to plain i-k-j. Real BLAS libraries (BLIS, OpenBLAS, MKL) go further with several levels of
blocking for L1, L2 and L3, pack tiles into contiguous buffers, and use a hand-written **micro-kernel**
that keeps a small block of `C` (say 6 x 16) entirely in SIMD registers.

```cpp run
#include <algorithm>
#include <chrono>
#include <cstddef>
#include <iostream>
#include <vector>

using Mat = std::vector<double>;   // row-major n x n

void naive(const Mat& a, const Mat& b, Mat& c, std::size_t n) {
    for (std::size_t i = 0; i < n; ++i)
        for (std::size_t j = 0; j < n; ++j) {
            double s = 0;
            for (std::size_t k = 0; k < n; ++k) s += a[i * n + k] * b[k * n + j];
            c[i * n + j] = s;
        }
}

void ikj(const Mat& a, const Mat& b, Mat& c, std::size_t n) {
    std::fill(c.begin(), c.end(), 0.0);
    for (std::size_t i = 0; i < n; ++i)
        for (std::size_t k = 0; k < n; ++k) {
            double aik = a[i * n + k];
            for (std::size_t j = 0; j < n; ++j) c[i * n + j] += aik * b[k * n + j];
        }
}

void blocked(const Mat& a, const Mat& b, Mat& c, std::size_t n, std::size_t t) {
    std::fill(c.begin(), c.end(), 0.0);
    for (std::size_t i0 = 0; i0 < n; i0 += t)
        for (std::size_t k0 = 0; k0 < n; k0 += t)
            for (std::size_t j0 = 0; j0 < n; j0 += t)
                for (std::size_t i = i0; i < std::min(i0 + t, n); ++i)
                    for (std::size_t k = k0; k < std::min(k0 + t, n); ++k) {
                        double aik = a[i * n + k];
                        for (std::size_t j = j0; j < std::min(j0 + t, n); ++j) c[i * n + j] += aik * b[k * n + j];
                    }
}

template <typename F>
double millis(F f) {
    auto t0 = std::chrono::steady_clock::now();
    f();
    return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
}

int main() {
    const std::size_t n = 320;
    Mat a(n * n), b(n * n), c1(n * n), c2(n * n), c3(n * n);
    for (std::size_t i = 0; i < n * n; ++i) a[i] = double(i % 7) - 3, b[i] = double(i % 5) - 2;
    std::cout << "naive   " << millis([&] { naive(a, b, c1, n); }) << " ms\n";
    std::cout << "i-k-j   " << millis([&] { ikj(a, b, c2, n); }) << " ms\n";
    std::cout << "blocked " << millis([&] { blocked(a, b, c3, n, 64); }) << " ms\n";
    std::cout << "same result: " << std::boolalpha << (c1 == c2 && c2 == c3) << '\n';
}
```

Sample output (your numbers will differ; on bigger matrices the gaps grow):

```
naive   41.8 ms
i-k-j   12.6 ms
blocked 11.9 ms
same result: true
```

At this size `B` (800 KB) still mostly fits in L2, so blocking adds little over i-k-j; at 2048 x 2048
the naive loop is often 10-20x slower than a blocked one. (Here the results are identical because the
inputs are small integers, which doubles represent exactly.)

## Multithreading without changing the answer

The easiest safe way to parallelize a matmul is to give each thread a **contiguous range of rows of
`C`**. Thread `t` of `T` computes rows `[t*M/T, (t+1)*M/T)` (integer division). Every element of `C` is
written by exactly one thread, so:

- there is **no data race**: threads read the shared `A` and `B` and write disjoint parts of `C`;
- each `C[i][j]` is still accumulated in the same `k` order by one thread, so the result is
  **bit-for-bit identical** to the single-threaded version, for any `T`.

Contrast this with splitting the `K` dimension: each thread computes a partial sum, and the partial sums
must be added at the end. That changes the rounding, so the result depends on `T` unless you fix the
chunking. Split the dimension that doesn't need a reduction whenever you can.

```cpp run
#include <cstddef>
#include <functional>
#include <iostream>
#include <thread>
#include <vector>

using Mat = std::vector<double>;

void rows_ikj(const Mat& a, const Mat& b, Mat& c, std::size_t k_dim, std::size_t n,
              std::size_t row_begin, std::size_t row_end) {
    for (std::size_t i = row_begin; i < row_end; ++i)
        for (std::size_t k = 0; k < k_dim; ++k) {
            double aik = a[i * k_dim + k];
            for (std::size_t j = 0; j < n; ++j) c[i * n + j] += aik * b[k * n + j];
        }
}

Mat parallel_matmul(const Mat& a, const Mat& b, std::size_t m, std::size_t k, std::size_t n, std::size_t threads) {
    Mat c(m * n, 0.0);
    std::vector<std::thread> pool;
    for (std::size_t t = 0; t < threads; ++t) {
        std::size_t r0 = t * m / threads, r1 = (t + 1) * m / threads;
        pool.emplace_back(rows_ikj, std::cref(a), std::cref(b), std::ref(c), k, n, r0, r1);
    }
    for (auto& th : pool) th.join();     // join before reading c: the joins synchronize
    return c;
}

int main() {
    const std::size_t m = 37, k = 53, n = 29;
    Mat a(m * k), b(k * n);
    for (std::size_t i = 0; i < a.size(); ++i) a[i] = double((i * 7919) % 1000) / 997.0 - 0.5;
    for (std::size_t i = 0; i < b.size(); ++i) b[i] = double((i * 104729) % 1000) / 991.0 - 0.5;
    Mat ref = parallel_matmul(a, b, m, k, n, 1);
    for (std::size_t t : {2, 3, 4, 8}) {
        Mat c = parallel_matmul(a, b, m, k, n, t);
        std::cout << t << " threads: bit-identical to 1 thread: " << std::boolalpha << (c == ref) << '\n';
    }
}
```

```output
2 threads: bit-identical to 1 thread: true
3 threads: bit-identical to 1 thread: true
4 threads: bit-identical to 1 thread: true
8 threads: bit-identical to 1 thread: true
```

The values here have long binary fractions, so any change in the order of additions would show up.

> **Note:** Pass references to `std::thread` with `std::ref`/`std::cref`: the thread constructor
> **copies** its arguments, so passing `c` directly would give each thread a private copy, the threads
> would write into those copies, and the result would be all zeros. (The code also wouldn't compile here,
> because `rows_ikj` takes `Mat&` and a copied temporary can't bind to it.)

> **Tip:** Threads have a startup cost of tens of microseconds. For a tiny matmul, one thread is faster
> than eight. Libraries use a persistent thread pool and only parallelize above a size threshold; ggml
> keeps its worker threads spinning between operations of the graph for this reason.

:::quiz
In the i-k-j loop order, what does the innermost loop do?

- [ ] computes one dot product `C[i][j] = sum_k A[i][k] * B[k][j]`
- [x] adds `A[i][k]` times row `k` of `B` into row `i` of `C`
- [ ] adds `B[k][j]` times column `k` of `A` into column `j` of `C`
- [ ] transposes `B` so the dot product is stride 1

With `i` and `k` fixed, `A[i][k]` is a scalar and `j` walks along row `k` of `B` and row `i` of `C`:
a scaled vector addition with two stride-1 streams.
:::

:::quiz
A 100-row matmul is split across 8 threads with the rule rows `[t*M/T, (t+1)*M/T)`. Which statements
are true? (Select all that apply.)

- [x] thread 0 gets rows `[0, 12)` and thread 7 gets rows `[87, 100)`
- [x] the result is bit-identical to the single-threaded i-k-j result
- [ ] threads must lock a mutex around each write to `C`
- [ ] the result depends on which thread finishes first

`0*100/8 = 0`, `1*100/8 = 12`; `7*100/8 = 87`, `8*100/8 = 100`. Each element of `C` belongs to one
thread and is summed in the same `k` order, so no locks are needed and timing can't change the result.
:::

:::exercise Loop order i-k-j {easy}
Multiply two integer matrices using the **i-k-j** loop order.

**Input:** `M K N`, then `A` (`M` rows of `K` integers), then `B` (`K` rows of `N` integers).
**Output:** `C = A · B`, `M` rows of `N` integers separated by spaces.

```cpp starter
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    std::size_t m, k, n;
    std::cin >> m >> k >> n;
    std::vector<long long> a(m * k), b(k * n), c(m * n, 0);
    for (auto& x : a) std::cin >> x;
    for (auto& x : b) std::cin >> x;
    // i-k-j loops here
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    std::size_t m, k, n;
    std::cin >> m >> k >> n;
    std::vector<long long> a(m * k), b(k * n), c(m * n, 0);
    for (auto& x : a) std::cin >> x;
    for (auto& x : b) std::cin >> x;
    for (std::size_t i = 0; i < m; ++i)
        for (std::size_t p = 0; p < k; ++p) {
            long long aip = a[i * k + p];
            for (std::size_t j = 0; j < n; ++j) c[i * n + j] += aip * b[p * n + j];
        }
    for (std::size_t i = 0; i < m; ++i) {
        for (std::size_t j = 0; j < n; ++j) std::cout << (j ? " " : "") << c[i * n + j];
        std::cout << '\n';
    }
}
```

```hint
Element `(r, c)` of a row-major `R x C` matrix is at `r * C + c`. So `A[i][p]` is `a[i * k + p]` and
`B[p][j]` is `b[p * n + j]`.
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
-4
5
```

```expected
-20
```

```stdin
3 2 4
1 0
0 1
-2 3
1 2 3 4
5 6 7 8
```

```expected hidden
1 2 3 4
5 6 7 8
13 14 15 16
```
:::

:::exercise Tiled matrix multiply {medium}
Multiply two integer matrices with **cache blocking**: loop over tiles in the order `i0`, `k0`, `j0`
(tile size `T`), and inside a tile use i-k-j, clamping the loops at the matrix edges.

**Input:** `M K N T`, then `A` and `B` as in the previous exercise.
**Output:** `C` (`M` rows), then a line `tiles: X` where `X` is the number of `(i0, k0, j0)` tile
triples your loops executed.

```cpp starter
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    std::size_t m, k, n, t;
    std::cin >> m >> k >> n >> t;
    std::vector<long long> a(m * k), b(k * n), c(m * n, 0);
    for (auto& x : a) std::cin >> x;
    for (auto& x : b) std::cin >> x;
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    std::size_t m, k, n, t;
    std::cin >> m >> k >> n >> t;
    std::vector<long long> a(m * k), b(k * n), c(m * n, 0);
    for (auto& x : a) std::cin >> x;
    for (auto& x : b) std::cin >> x;
    long long tiles = 0;
    for (std::size_t i0 = 0; i0 < m; i0 += t)
        for (std::size_t k0 = 0; k0 < k; k0 += t)
            for (std::size_t j0 = 0; j0 < n; j0 += t) {
                ++tiles;
                std::size_t i1 = std::min(i0 + t, m), k1 = std::min(k0 + t, k), j1 = std::min(j0 + t, n);
                for (std::size_t i = i0; i < i1; ++i)
                    for (std::size_t p = k0; p < k1; ++p) {
                        long long aip = a[i * k + p];
                        for (std::size_t j = j0; j < j1; ++j) c[i * n + j] += aip * b[p * n + j];
                    }
            }
    for (std::size_t i = 0; i < m; ++i) {
        for (std::size_t j = 0; j < n; ++j) std::cout << (j ? " " : "") << c[i * n + j];
        std::cout << '\n';
    }
    std::cout << "tiles: " << tiles << '\n';
}
```

```hint
Six nested loops: three over tile origins (step `T`), three inside the tile. The inner bounds are
`std::min(i0 + T, M)` and so on, so partial tiles at the edges work.
```

```hint
The tile count is `ceil(M/T) * ceil(K/T) * ceil(N/T)`. If your count is different, a loop is stepping
wrong.
```

```stdin
2 3 2 2
1 2 3
4 5 6
7 8
9 10
11 12
```

```expected
58 64
139 154
tiles: 2
```

```stdin
3 3 3 1
1 2 3
4 5 6
7 8 9
1 0 0
0 1 0
0 0 1
```

```expected
1 2 3
4 5 6
7 8 9
tiles: 27
```

```stdin
3 4 5 3
1 -1 2 0
3 1 -2 4
0 2 1 -1
1 2 3 4 5
-1 0 1 0 -1
2 2 2 2 2
0 1 0 1 0
```

```expected hidden
6 6 6 8 10
-2 6 6 12 10
0 1 4 1 0
tiles: 4
```

```stdin
1 2 3 8
2 -3
1 2 3
4 5 6
```

```expected hidden
-10 -11 -12
tiles: 1
```

```checks
must std::min :: Clamp the tile loops at the matrix edges with std::min.
```
:::

:::exercise Row-partitioned threads {medium}
Multiply two generated matrices with `T` threads, giving thread `t` the rows `[t*M/T, (t+1)*M/T)` of
`C` (integer division). The matrices are

```
A[i][k] = (i * 7 + k * 3) % 11 - 5        (i < M, k < K)
B[k][j] = (k * 5 + j * 2) % 13 - 6        (k < K, j < N)
```

**Input:** `M K N T` (`1 <= T <= 8`, sizes up to 200).
**Output:** one line per thread, `thread t: rows [r0, r1)`, then `checksum: S` where
`S = sum over all i, j of C[i][j] * ((i + 2 * j) % 7 + 1)` (use `long long`).

```cpp starter
#include <cstddef>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::size_t m, k, n, t;
    std::cin >> m >> k >> n >> t;
}
```

```cpp solution
#include <cstddef>
#include <functional>
#include <iostream>
#include <thread>
#include <vector>

using Mat = std::vector<long long>;

void rows(const Mat& a, const Mat& b, Mat& c, std::size_t k, std::size_t n, std::size_t r0, std::size_t r1) {
    for (std::size_t i = r0; i < r1; ++i)
        for (std::size_t p = 0; p < k; ++p) {
            long long aip = a[i * k + p];
            for (std::size_t j = 0; j < n; ++j) c[i * n + j] += aip * b[p * n + j];
        }
}

int main() {
    std::size_t m, k, n, t;
    std::cin >> m >> k >> n >> t;
    Mat a(m * k), b(k * n), c(m * n, 0);
    for (std::size_t i = 0; i < m; ++i)
        for (std::size_t p = 0; p < k; ++p) a[i * k + p] = static_cast<long long>((i * 7 + p * 3) % 11) - 5;
    for (std::size_t p = 0; p < k; ++p)
        for (std::size_t j = 0; j < n; ++j) b[p * n + j] = static_cast<long long>((p * 5 + j * 2) % 13) - 6;

    std::vector<std::thread> pool;
    for (std::size_t w = 0; w < t; ++w) {
        std::size_t r0 = w * m / t, r1 = (w + 1) * m / t;
        std::cout << "thread " << w << ": rows [" << r0 << ", " << r1 << ")\n";
        pool.emplace_back(rows, std::cref(a), std::cref(b), std::ref(c), k, n, r0, r1);
    }
    for (auto& th : pool) th.join();

    long long sum = 0;
    for (std::size_t i = 0; i < m; ++i)
        for (std::size_t j = 0; j < n; ++j)
            sum += c[i * n + j] * static_cast<long long>((i + 2 * j) % 7 + 1);
    std::cout << "checksum: " << sum << '\n';
}
```

```hint
Compute `(i * 7 + k * 3) % 11` with unsigned `std::size_t` (it is never negative), convert to
`long long`, **then** subtract 5. Subtracting first in unsigned arithmetic would wrap around.
```

```hint
Start all threads first, then join them all. Joining each thread right after creating it would run them
one after another.
```

```hint
When `T > M`, some threads get an empty range like `[2, 2)`. That is fine: their loop does nothing.
```

```stdin
4 3 5 2
```

```expected
thread 0: rows [0, 2)
thread 1: rows [2, 4)
checksum: -92
```

```stdin
3 4 2 5
```

```expected
thread 0: rows [0, 0)
thread 1: rows [0, 1)
thread 2: rows [1, 1)
thread 3: rows [1, 2)
thread 4: rows [2, 3)
checksum: 260
```

```stdin
200 150 120 8
```

```expected hidden
thread 0: rows [0, 25)
thread 1: rows [25, 50)
thread 2: rows [50, 75)
thread 3: rows [75, 100)
thread 4: rows [100, 125)
thread 5: rows [125, 150)
thread 6: rows [150, 175)
thread 7: rows [175, 200)
checksum: -688
```

```stdin
7 1 1 3
```

```expected hidden
thread 0: rows [0, 2)
thread 1: rows [2, 4)
thread 2: rows [4, 7)
checksum: -168
```

```checks
must std::(thread|jthread) :: Run the rows on std::thread (or std::jthread) workers.
```
:::
