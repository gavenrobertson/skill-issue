---
title: Parallel Scans, Matrix Multiply and Execution Policies
summary: Two classic parallel kernels, the two-pass prefix sum and row-partitioned matrix multiplication, how to keep both reproducible, and what the standard parallel algorithms (std::execution::par and friends) do and don't promise.
---

## Parallel prefix sums

The inclusive prefix sum (`out[i] = x[0] + ... + x[i]`) looks inherently sequential: each output depends on
the previous one. The standard **two-pass** algorithm parallelizes it anyway:

1. split the array into chunks and, in parallel, compute each chunk's **local** prefix sums (and its total);
2. compute the **offset** of each chunk: the exclusive prefix sum of the chunk totals (cheap, sequential,
   one value per chunk);
3. in parallel, add each chunk's offset to all of its elements.

The Concurrency in Depth challenges implement it for integers with a `std::barrier`. For floating point, look
at what element `i` ends up as: `offset(chunk) + (x[begin] + ... + x[i])`, a different grouping than the
sequential `(((x[0] + x[1]) + x[2]) + ...)`. So the parallel scan **is not bit-identical to the sequential
one**, and with a thread-count-dependent partition it isn't identical across thread counts either. The fix is
the same as for reductions: chunk boundaries of a **fixed size**, independent of the number of threads.

Pass 1 and pass 3 each touch every element once, so the parallel scan does about twice the memory traffic of
the sequential scan. With `T` threads it's at best about `T / 2` times faster, and in practice it's often
limited by memory bandwidth.

## Parallel matrix multiplication

Matrix multiplication is the opposite case: so much independent work that parallelizing is easy. Give each
thread a block of **rows of `C`**. Row `i` of `C` needs row `i` of `A` and all of `B`, which every thread only
reads, and each thread writes only its own rows: no races, no locks, no reduction.

```cpp
// thread t computes rows [begin, end) of C, in i-k-j order
for (std::size_t i = begin; i < end; ++i)
    for (std::size_t k = 0; k < n; ++k) {
        const double aik = a[i * n + k];
        for (std::size_t j = 0; j < p; ++j) c[i * p + j] += aik * b[k * p + j];
    }
```

Each `C(i, j)` is computed by exactly one thread, in the same order (`k = 0, 1, ...`) as the sequential loop,
so the result is **bit-identical for every thread count**. Splitting the `k` loop across threads instead
would need a reduction per entry and would change the rounding.

Two performance notes:

- Partition by rows of `C`, not by columns: row blocks are contiguous in memory, so threads never write to
  the same cache line (except possibly at block boundaries, which is negligible).
- Combine with the tiling from the Linear Algebra module: each thread tiles its own row block. Large dense
  products scale almost perfectly with cores because they're compute-bound; matrix-vector products don't,
  because they're limited by memory bandwidth, which all cores share.

## The standard parallel algorithms

C++17 added **execution policies** to most `<algorithm>` and `<numeric>` functions:

| Policy (`<execution>`) | Meaning |
| --- | --- |
| `std::execution::seq` | sequential, like the classic overload |
| `std::execution::par` | may run on several threads |
| `std::execution::par_unseq` | may run on several threads **and** vectorize (interleave iterations on one thread) |
| `std::execution::unseq` (C++20) | may vectorize, single thread |

```cpp
#include <algorithm>
#include <execution>
#include <numeric>

std::sort(std::execution::par, v.begin(), v.end());
double s = std::reduce(std::execution::par, x.begin(), x.end(), 0.0);
double d = std::transform_reduce(std::execution::par_unseq, a.begin(), a.end(), b.begin(), 0.0);   // dot product
std::for_each(std::execution::par, idx.begin(), idx.end(), [&](std::size_t i) { y[i] = f(x[i]); });
```

Things to know before relying on them:

- **`std::reduce` and `std::transform_reduce` may combine elements in any order and grouping.** That's
  what makes them parallelizable, and it means a floating-point `std::reduce` can give different bits from
  run to run, between thread counts and between library versions. `std::accumulate` has a fixed
  left-to-right order (and no policy overload).
- **`par_unseq` forbids synchronization** inside the callable: no mutexes, no allocation, no anything that
  might block, because iterations can be interleaved on one thread. Violating that is undefined behavior.
- **Exceptions** escaping the callable call `std::terminate`.
- **Implementation:** GCC's libstdc++ implements the parallel policies on top of **Intel TBB**. You need
  TBB installed and must link with `-ltbb`; without it, the code still compiles in recent versions but runs
  sequentially. MSVC has its own thread pool; libc++'s support is newer and partial. The in-browser IDE
  doesn't have TBB, so the policy examples here are shown but not run.
- They give you no control over the partition or the number of threads, so for **reproducible** numerics
  you still write the chunking yourself (or use a library with deterministic modes, such as TBB's
  `parallel_deterministic_reduce`).

:::quiz
A colleague replaces `std::accumulate(x.begin(), x.end(), 0.0)` with
`std::reduce(std::execution::par, x.begin(), x.end(), 0.0)` and the regression test that compares results
bit for bit starts failing intermittently. Why?

- [ ] `std::reduce` has a bug.
- [x] `std::reduce` is allowed to group and reorder the additions, and with a parallel policy the grouping can vary between runs.
- [ ] `std::reduce` uses `float` internally.
- [ ] The initial value must be `0.0f`.

`std::reduce` requires an associative and commutative operation precisely so it can split and reorder the
work. Floating-point `+` is only approximately associative, so the last bits change with the grouping.
:::

:::quiz
In a parallel matrix multiply, each thread computes a block of rows of `C` with the `i-k-j` loop. Are the
results identical for 1 and 8 threads?

- [x] Yes: each entry is computed entirely by one thread, with the same `k` order as the sequential loop.
- [ ] No: the threads interleave their additions into `C`.
- [ ] Only if the matrix size is a multiple of 8.

Threads never touch the same entry of `C`, and within an entry the order of additions is the same as in the
sequential code. Only the **assignment of rows to threads** changes, which doesn't affect any value.
:::

:::exercise Parallel matrix-vector product {easy}
Compute `y = A x` for an integer matrix with `T` threads, each computing a contiguous block of rows (block
partition: sizes differ by at most one, larger blocks first).

**Input:** `T m n` (`1 <= T <= 8`), then `A` (`m` rows of `n` integers), then `x` (`n` integers); `|values| <= 10^6`.
**Output:** the `m` entries of `y`, separated by spaces, then `rows per thread` and the `T` block sizes.

```cpp starter
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::size_t threads, m, n;
    std::cin >> threads >> m >> n;
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::size_t threads, m, n;
    std::cin >> threads >> m >> n;
    std::vector<long long> a(m * n), x(n), y(m, 0);
    for (auto& v : a) std::cin >> v;
    for (auto& v : x) std::cin >> v;
    const std::size_t base = m / threads, extra = m % threads;
    {
        std::vector<std::jthread> pool;
        for (std::size_t t = 0; t < threads; ++t)
            pool.emplace_back([&, t] {
                const std::size_t begin = t * base + std::min(t, extra);
                const std::size_t end = begin + base + (t < extra ? 1 : 0);
                for (std::size_t i = begin; i < end; ++i) {
                    long long sum = 0;
                    for (std::size_t j = 0; j < n; ++j) sum += a[i * n + j] * x[j];
                    y[i] = sum;
                }
            });
    }
    for (std::size_t i = 0; i < m; ++i) std::cout << (i ? " " : "") << y[i];
    std::cout << "\nrows per thread";
    for (std::size_t t = 0; t < threads; ++t) std::cout << ' ' << base + (t < extra ? 1 : 0);
    std::cout << '\n';
}
```

```hint
Each thread writes only `y[begin .. end)`, so no synchronization is needed beyond joining.
```

```stdin
2 3 2
1 2
3 4
5 6
1 -1
```

```expected
-1 -1 -1
rows per thread 2 1
```

```stdin
4 2 3
1000000 1000000 1000000
-1 0 1
1000000 1000000 1000000
```

```expected
3000000000000 0
rows per thread 1 1 0 0
```

```stdin
3 7 1
1
2
3
4
5
6
7
-2
```

```expected hidden
-2 -4 -6 -8 -10 -12 -14
rows per thread 3 2 2
```

```checks
must std::(j)?thread :: Use threads.
```
:::

:::exercise Reproducible parallel prefix sums {medium}
Compute inclusive prefix sums of `n` doubles in parallel such that every output is **bit-identical for any
thread count**. Generate `x[i] = uniform01() - 0.25` sequentially with the course PRNG. Then:

1. Split the indices into chunks of exactly `C` elements (the last may be shorter). Chunk `c` goes to thread
   `c % T`, which computes its local inclusive scan: `local[begin] = x[begin]`,
   `local[i] = local[i-1] + x[i]`.
2. After joining, compute the chunk offsets sequentially: `offset[0] = 0.0`,
   `offset[c] = offset[c-1] + local[last element of chunk c-1]`.
3. In parallel again (same chunk assignment), `out[i] = offset[c] + local[i]` for every `i` in chunk `c`.

**Input:** `seed n C T` (`1 <= n <= 10^6`, `1 <= C`, `1 <= T <= 8`), then `q` and `q` indices.
**Output:** for each index `i`, a line `i: out[i]` printed with `std::setprecision(17)`.

```cpp starter
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <thread>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    double uniform01() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }

private:
    std::uint64_t s_[4];
};

int main() {
}
```

```cpp solution
#include <algorithm>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <thread>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    double uniform01() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }

private:
    std::uint64_t s_[4];
};

int main() {
    std::uint64_t seed;
    std::size_t n, chunk, threads;
    std::cin >> seed >> n >> chunk >> threads;
    Rng rng(seed);
    std::vector<double> x(n), local(n), out(n);
    for (auto& v : x) v = rng.uniform01() - 0.25;
    const std::size_t chunks = (n + chunk - 1) / chunk;
    auto run = [&](auto body) {
        std::vector<std::jthread> pool;
        for (std::size_t t = 0; t < threads; ++t)
            pool.emplace_back([&, t] {
                for (std::size_t c = t; c < chunks; c += threads) body(c, c * chunk, std::min(n, (c + 1) * chunk));
            });
    };
    run([&](std::size_t, std::size_t begin, std::size_t end) {     // pass 1: local scans
        local[begin] = x[begin];
        for (std::size_t i = begin + 1; i < end; ++i) local[i] = local[i - 1] + x[i];
    });
    std::vector<double> offset(chunks, 0.0);                       // pass 2: sequential offsets
    for (std::size_t c = 1; c < chunks; ++c) offset[c] = offset[c - 1] + local[c * chunk - 1];
    run([&](std::size_t c, std::size_t begin, std::size_t end) {   // pass 3: add offsets
        for (std::size_t i = begin; i < end; ++i) out[i] = offset[c] + local[i];
    });
    std::size_t q;
    std::cin >> q;
    std::cout << std::setprecision(17);
    for (std::size_t k = 0; k < q; ++k) {
        std::size_t i;
        std::cin >> i;
        std::cout << i << ": " << out[i] << '\n';
    }
}
```

```hint
The last element of chunk `c - 1` is at index `c * C - 1`, and its `local` value is that chunk's total.
```

```hint
In chunk 0 the offset is `0.0`, and `0.0 + local[i]` equals `local[i]` exactly, so the first chunk matches the
sequential scan bit for bit. Later chunks generally don't, and that's expected.
```

```stdin
1 10 4 2
4
0 3 4 9
```

```expected
0: 0.45292183315885048
3: 1.1887927551593345
4: 1.635971171719296
9: 2.4006352194027478
```

```stdin
1 10 4 5
4
0 3 4 9
```

```expected
0: 0.45292183315885048
3: 1.1887927551593345
4: 1.635971171719296
9: 2.4006352194027478
```

```stdin
2024 1000000 4096 3
3
4095 4096 999999
```

```expected hidden
4095: 1024.0082628939417
4096: 1024.6994196342719
999999: 249582.4705642974
```

```stdin
2024 1000000 4096 8
3
4095 4096 999999
```

```expected hidden
4095: 1024.0082628939417
4096: 1024.6994196342719
999999: 249582.4705642974
```

```stdin
9 5 100 4
1
4
```

```expected hidden
4: 0.78981450581002566
```

```checks
must std::(j)?thread :: Run the two parallel passes with threads.
```
:::

:::exercise Parallel matrix multiply {medium}
Multiply two `n x n` matrices with `T` threads, each computing a block of rows of `C` (block partition) in
`i-k-j` order, accumulating every product **directly** into `C(i, j)` for `k = 0, 1, ..., n-1` (so the result
is bit-identical for any `T`). The matrices are generated sequentially with the course PRNG: first all of
`A` in row-major order, then all of `B`, each entry `uniform01() * 2 - 1`.

**Input:** `seed n T` (`1 <= n <= 300`, `1 <= T <= 8`).
**Output:** `trace X` (the sum of the diagonal of `C`, added for `i = 0, 1, ...`), `corner C(n-1, 0)` and
`checksum S` (the sum of all entries of `C` in row-major order), each printed with `std::setprecision(17)`.

```cpp starter
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <thread>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    double uniform01() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }

private:
    std::uint64_t s_[4];
};

int main() {
}
```

```cpp solution
#include <algorithm>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <thread>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    double uniform01() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }

private:
    std::uint64_t s_[4];
};

int main() {
    std::uint64_t seed;
    std::size_t n, threads;
    std::cin >> seed >> n >> threads;
    Rng rng(seed);
    std::vector<double> a(n * n), b(n * n), c(n * n, 0.0);
    for (auto& v : a) v = rng.uniform01() * 2 - 1;
    for (auto& v : b) v = rng.uniform01() * 2 - 1;
    {
        const std::size_t base = n / threads, extra = n % threads;
        std::vector<std::jthread> pool;
        for (std::size_t t = 0; t < threads; ++t)
            pool.emplace_back([&, t] {
                const std::size_t begin = t * base + std::min(t, extra);
                const std::size_t end = begin + base + (t < extra ? 1 : 0);
                for (std::size_t i = begin; i < end; ++i)
                    for (std::size_t k = 0; k < n; ++k) {
                        const double aik = a[i * n + k];
                        for (std::size_t j = 0; j < n; ++j) c[i * n + j] += aik * b[k * n + j];
                    }
            });
    }
    double trace = 0, checksum = 0;
    for (std::size_t i = 0; i < n; ++i) trace += c[i * n + i];
    for (double v : c) checksum += v;
    std::cout << std::setprecision(17) << "trace " << trace << "\ncorner " << c[(n - 1) * n] << "\nchecksum " << checksum << '\n';
}
```

```hint
Generate both matrices before starting any thread: the generator is sequential, and its order is part of the
specification.
```

```hint
"Accumulate directly into `C(i, j)`" matters: summing a few products into a temporary first and adding the
temporary to `C(i, j)` groups the additions differently and changes the last bits.
```

```stdin
1 2 1
```

```expected
trace 0.070975713644786179
corner 0.24490864247411162
checksum 0.01686354012408485
```

```stdin
1 2 2
```

```expected
trace 0.070975713644786179
corner 0.24490864247411162
checksum 0.01686354012408485
```

```stdin
2024 300 1
```

```expected hidden
trace 103.06323564139723
corner -12.028719043034524
checksum 171.8094091407346
```

```stdin
2024 300 7
```

```expected hidden
trace 103.06323564139723
corner -12.028719043034524
checksum 171.8094091407346
```

```checks
must std::(j)?thread :: Partition the rows of C across threads.
```
:::
