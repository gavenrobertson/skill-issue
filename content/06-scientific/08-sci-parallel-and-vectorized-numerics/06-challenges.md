---
title: "Parallel & Vectorized Numerics: Challenges"
summary: Hard problems where parallel and SIMD code must still give one well-defined answer, from statistics that are bit-identical for 1 to 8 threads and parallel Monte Carlo with independent streams to a barrier-synchronized heat stencil, an SSE2 Mandelbrot renderer and parallel power iteration.
---

Every problem here is graded on **exact** output, even though it runs on several threads or SIMD lanes. That's
possible only because each specification fixes the order of every floating-point operation that matters:
fixed chunks, fixed combination trees, fixed lane assignments. Threads may only decide **who** computes what,
never **what** is computed. Use at most 8 threads, no data races (each thread writes only its own elements,
or synchronize properly), and join everything before printing.

The course PRNG (`Rng` with `uniform01()` and `bounded(n)`) is exactly as in "Deterministic Random Numbers".

## Warm-up: predict the output

:::quiz
Eight threads each add their partial sum to a shared `std::atomic<double> total` with a CAS loop (or C++20's
`total.fetch_add(partial)`). Which statement is true?

- [ ] The result is always identical, because atomics prevent races.
- [x] There's no data race, but the order of the additions depends on which thread finishes first, so the last bits can change from run to run.
- [ ] It's undefined behavior.
- [ ] `std::atomic<double>` doesn't exist.

Atomicity guarantees that no update is lost, not **in which order** the updates happen. Floating-point
addition is order-sensitive, so collect the partials in an array and combine them in a fixed order after joining.
:::

:::quiz
An SSE2 loop sums an array as two lanes (`lane0` = even indices, `lane1` = odd indices) and returns
`lane0 + lane1`. A scalar loop over the same array computes `s0 += x[i]` for even `i`, `s1 += x[i]` for odd `i`,
and returns `s0 + s1`. Compiled at `-O1` for x86-64 (no FMA), are the results equal?

- [x] Yes, bit for bit: both perform exactly the same IEEE operations in the same order.
- [ ] No, SIMD arithmetic is less precise.
- [ ] Only if the array length is even.

SSE2 `addpd` rounds each lane exactly like scalar `addsd`. Same operations in the same order give the same
bits, which is what makes SIMD kernels testable against scalar references with `==`.
:::

## Problems

:::exercise Statistics identical for 1 to 8 threads {hard}
Compute the mean and the sample variance of `n` values with a parallel two-pass algorithm whose result is
bit-identical for **every** thread count, and prove it by running it for `T = 1, 2, ..., 8`.

Data (sequential, before any thread starts): `x[i] = uniform01() * 100 - 30` for `i = 0 .. n-1`.

Both passes use chunks of exactly `4096` elements (the last chunk may be shorter). Chunk `c` is processed by
thread `c % T` and summed left to right starting from `0.0`. The chunk results `s[0 .. m-1]` are combined
**after joining** with the pairwise tree

```
tree(l, r) = s[l]                              if r - l == 1
           = tree(l, mid) + tree(mid, r)       otherwise, with mid = l + (r - l) / 2
```

- Pass 1: chunk sums of `x[i]`; `mean = tree(0, m) / n`.
- Pass 2: chunk sums of `(x[i] - mean) * (x[i] - mean)`; `var = tree(0, m) / (n - 1)`.

**Input:** `seed n` (`2 <= n <= 10^6`).
**Output:** for each `T` from 1 to 8 a line `T=t mean M var V` (`M` and `V` with `std::setprecision(17)`), then
`identical yes` if all eight lines agree on both values (and `identical no` otherwise; a correct program never
prints that).

```cpp starter
#include <iostream>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <functional>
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

constexpr std::size_t CHUNK = 4096;

double tree(const std::vector<double>& s, std::size_t l, std::size_t r) {
    if (r - l == 1) return s[l];
    const std::size_t mid = l + (r - l) / 2;
    return tree(s, l, mid) + tree(s, mid, r);
}

// Sums f(x[i]) per chunk with T threads, then combines with the pairwise tree.
double chunked_sum(const std::vector<double>& x, std::size_t threads, const std::function<double(double)>& f) {
    const std::size_t n = x.size(), m = (n + CHUNK - 1) / CHUNK;
    std::vector<double> s(m, 0.0);
    {
        std::vector<std::jthread> pool;
        for (std::size_t t = 0; t < threads; ++t)
            pool.emplace_back([&, t] {
                for (std::size_t c = t; c < m; c += threads) {
                    double acc = 0.0;
                    for (std::size_t i = c * CHUNK; i < std::min(n, (c + 1) * CHUNK); ++i) acc += f(x[i]);
                    s[c] = acc;
                }
            });
    }
    return tree(s, 0, m);
}

int main() {
    std::uint64_t seed;
    std::size_t n;
    std::cin >> seed >> n;
    Rng rng(seed);
    std::vector<double> x(n);
    for (auto& v : x) v = rng.uniform01() * 100 - 30;
    const double dn = static_cast<double>(n);
    std::vector<double> means, vars;
    std::cout << std::setprecision(17);
    for (std::size_t threads = 1; threads <= 8; ++threads) {
        const double mean = chunked_sum(x, threads, [](double v) { return v; }) / dn;
        const double var = chunked_sum(x, threads, [mean](double v) { return (v - mean) * (v - mean); }) / (dn - 1);
        means.push_back(mean);
        vars.push_back(var);
        std::cout << "T=" << threads << " mean " << mean << " var " << var << '\n';
    }
    const bool same = std::all_of(means.begin(), means.end(), [&](double v) { return v == means[0]; }) &&
                      std::all_of(vars.begin(), vars.end(), [&](double v) { return v == vars[0]; });
    std::cout << "identical " << (same ? "yes" : "no") << '\n';
}
```

```hint
Write one function "chunk sums with `T` threads, then tree" and call it for both passes. Pass 2 needs the
final `mean`, so it can only start after pass 1 has been joined and combined.
```

```hint
The tree must split at `mid = l + (r - l) / 2` exactly; a different split point (or a left-to-right loop)
is a different order and gives different last bits.
```

```hint
Compare the eight results with `==`. Bit-identical is the goal, so no tolerance is involved.
```

```stdin
1 10
```

```expected
T=1 mean 19.006352194027478 var 621.58126412551667
T=2 mean 19.006352194027478 var 621.58126412551667
T=3 mean 19.006352194027478 var 621.58126412551667
T=4 mean 19.006352194027478 var 621.58126412551667
T=5 mean 19.006352194027478 var 621.58126412551667
T=6 mean 19.006352194027478 var 621.58126412551667
T=7 mean 19.006352194027478 var 621.58126412551667
T=8 mean 19.006352194027478 var 621.58126412551667
identical yes
```

```stdin
2024 1000000
```

```expected
T=1 mean 19.958247056429713 var 833.87613909344907
T=2 mean 19.958247056429713 var 833.87613909344907
T=3 mean 19.958247056429713 var 833.87613909344907
T=4 mean 19.958247056429713 var 833.87613909344907
T=5 mean 19.958247056429713 var 833.87613909344907
T=6 mean 19.958247056429713 var 833.87613909344907
T=7 mean 19.958247056429713 var 833.87613909344907
T=8 mean 19.958247056429713 var 833.87613909344907
identical yes
```

```stdin
7 2
```

```expected hidden
T=1 mean 18.966385582673695 var 889.6827191020044
T=2 mean 18.966385582673695 var 889.6827191020044
T=3 mean 18.966385582673695 var 889.6827191020044
T=4 mean 18.966385582673695 var 889.6827191020044
T=5 mean 18.966385582673695 var 889.6827191020044
T=6 mean 18.966385582673695 var 889.6827191020044
T=7 mean 18.966385582673695 var 889.6827191020044
T=8 mean 18.966385582673695 var 889.6827191020044
identical yes
```

```stdin
99 12288
```

```expected hidden
T=1 mean 19.689462293429443 var 817.15529967317696
T=2 mean 19.689462293429443 var 817.15529967317696
T=3 mean 19.689462293429443 var 817.15529967317696
T=4 mean 19.689462293429443 var 817.15529967317696
T=5 mean 19.689462293429443 var 817.15529967317696
T=6 mean 19.689462293429443 var 817.15529967317696
T=7 mean 19.689462293429443 var 817.15529967317696
T=8 mean 19.689462293429443 var 817.15529967317696
identical yes
```

```stdin
5 12289
```

```expected hidden
T=1 mean 20.05435239936881 var 823.08349063106107
T=2 mean 20.05435239936881 var 823.08349063106107
T=3 mean 20.05435239936881 var 823.08349063106107
T=4 mean 20.05435239936881 var 823.08349063106107
T=5 mean 20.05435239936881 var 823.08349063106107
T=6 mean 20.05435239936881 var 823.08349063106107
T=7 mean 20.05435239936881 var 823.08349063106107
T=8 mean 20.05435239936881 var 823.08349063106107
identical yes
```

```checks
must std::(j)?thread :: Compute the chunk sums with threads.
```
:::

:::exercise Parallel Monte Carlo with independent streams {hard}
Estimate pi with `N` samples on `T` threads so that the answer doesn't depend on `T`. The trick used by
real parallel Monte Carlo codes: give every **block** of work its own random stream, determined by the
block's index, not by the thread that happens to run it.

- The samples are split into blocks of `B` (the last block may be shorter); block `k` has samples
  `k*B .. min(N, (k+1)*B) - 1`.
- Block `k` uses its own generator `Rng(seed + k)` (unsigned 64-bit addition, wrapping around). For each of
  its samples it draws `x = uniform01()`, then `y = uniform01()`; the sample is a hit if `x*x + y*y < 1`.
- Block `k` is processed by thread `k % T`. Each thread counts its hits; the counts are added after joining.

**Input:** `seed N B T` (`1 <= N <= 2 * 10^7`, `1 <= B`, `1 <= T <= 8`).
**Output:** `blocks K`, `hits H`, `pi P` (`P = 4H/N` with 6 digits after the decimal point).

```cpp starter
#include <iostream>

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
    std::uint64_t seed, n, block, threads;
    std::cin >> seed >> n >> block >> threads;
    const std::uint64_t blocks = (n + block - 1) / block;
    std::vector<std::uint64_t> hits(threads, 0);
    {
        std::vector<std::jthread> pool;
        for (std::uint64_t t = 0; t < threads; ++t)
            pool.emplace_back([&, t] {
                std::uint64_t local = 0;
                for (std::uint64_t k = t; k < blocks; k += threads) {
                    Rng rng(seed + k);
                    const std::uint64_t count = std::min(block, n - k * block);
                    for (std::uint64_t s = 0; s < count; ++s) {
                        const double x = rng.uniform01();
                        const double y = rng.uniform01();
                        if (x * x + y * y < 1.0) ++local;
                    }
                }
                hits[t] = local;
            });
    }
    std::uint64_t total = 0;
    for (auto h : hits) total += h;
    std::cout << "blocks " << blocks << "\nhits " << total << "\npi " << std::fixed << std::setprecision(6)
              << 4.0 * static_cast<double>(total) / static_cast<double>(n) << '\n';
}
```

```hint
Create the generator **inside** the block loop: `Rng rng(seed + k)`. A generator per thread would make the
random numbers depend on which blocks a thread happens to get.
```

```hint
Hit counts are integers, so adding the per-thread counts in any order gives the same total.
```

```stdin
1 1000 100 1
```

```expected
blocks 10
hits 764
pi 3.056000
```

```stdin
1 1000 100 3
```

```expected
blocks 10
hits 764
pi 3.056000
```

```stdin
2024 10000000 65536 8
```

```expected hidden
blocks 153
hits 7854645
pi 3.141858
```

```stdin
2024 10000000 65536 5
```

```expected hidden
blocks 153
hits 7854645
pi 3.141858
```

```stdin
18446744073709551615 7 3 4
```

```expected hidden
blocks 3
hits 6
pi 3.428571
```

```checks
must std::(j)?thread :: Process the blocks with threads.
```
:::

:::exercise Heat stencil with a barrier {hard}
Run the explicit 2-D heat scheme on an `R x C` grid with `T` threads that stay alive for the whole simulation
and synchronize with a `std::barrier` after every step:

```
new(i, j) = u(i, j) + r * (u(i-1, j) + u(i+1, j) + u(i, j-1) + u(i, j+1) - 4 * u(i, j))
```

for interior cells (`1 <= i <= R-2`, `1 <= j <= C-2`); border cells keep their initial values. The interior
**rows** are split among the threads with the block partition (sizes differ by at most one, larger blocks first;
some threads may get no rows). Each step reads the current buffer and writes the other one; the swap of the two
buffers happens exactly once per step, in the barrier's completion function.

**Input:** `R C r S T` (`1 <= R, C <= 200`, `0 < r <= 0.25`, `0 <= S <= 1000`, `1 <= T <= 8`), then `R` rows of `C` numbers.
**Output:** the grid after `S` steps with 3 digits after the decimal point (no `-0.000`), then `sum Q`, the sum
of all cells in row-major order, with 3 digits after the decimal point.

```cpp starter
#include <barrier>
#include <iostream>
#include <thread>
#include <vector>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <barrier>
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <thread>
#include <utility>
#include <vector>

int main() {
    std::size_t rows, cols, steps, threads;
    double r;
    std::cin >> rows >> cols >> r >> steps >> threads;
    std::vector<double> a(rows * cols);
    for (auto& v : a) std::cin >> v;
    std::vector<double> b = a;                        // borders live in both buffers
    std::vector<double>* cur = &a;
    std::vector<double>* nxt = &b;
    const std::size_t interior = rows >= 2 ? rows - 2 : 0;
    const std::size_t base = interior / threads, extra = interior % threads;
    std::barrier sync(static_cast<std::ptrdiff_t>(threads), [&]() noexcept { std::swap(cur, nxt); });
    {
        std::vector<std::jthread> pool;
        for (std::size_t t = 0; t < threads; ++t)
            pool.emplace_back([&, t] {
                const std::size_t begin = 1 + t * base + std::min(t, extra);
                const std::size_t end = begin + base + (t < extra ? 1 : 0);
                for (std::size_t s = 0; s < steps; ++s) {
                    const std::vector<double>& u = *cur;
                    std::vector<double>& w = *nxt;
                    for (std::size_t i = begin; i < end; ++i)
                        for (std::size_t j = 1; j + 1 < cols; ++j) {
                            const std::size_t k = i * cols + j;
                            w[k] = u[k] + r * (u[k - cols] + u[k + cols] + u[k - 1] + u[k + 1] - 4 * u[k]);
                        }
                    sync.arrive_and_wait();           // everyone done -> swap -> next step
                }
            });
    }
    const std::vector<double>& u = *cur;
    std::cout << std::fixed << std::setprecision(3);
    double sum = 0;
    for (std::size_t i = 0; i < rows; ++i) {
        for (std::size_t j = 0; j < cols; ++j) {
            const double v = u[i * cols + j];
            sum += v;
            std::cout << (j ? " " : "") << (std::fabs(v) < 0.0005 ? 0.0 : v);
        }
        std::cout << '\n';
    }
    std::cout << "sum " << (std::fabs(sum) < 0.0005 ? 0.0 : sum) << '\n';
}
```

```hint
Construct the barrier with the number of threads and a `noexcept` completion function that swaps two buffer
pointers. Inside the step, read the pointers **after** the previous `arrive_and_wait()` returned.
```

```hint
Threads with no rows must still call `arrive_and_wait()` every step, or everyone else waits forever.
```

```hint
Each cell is computed by exactly one thread with the same formula in every run, so the result can't depend on
`T`; only the assignment of rows changes.
```

```stdin
5 5 0.2 10 2
100 100 100 100 100
0 0 0 0 0
0 0 0 0 0
0 0 0 0 0
0 0 0 0 0
```

```expected
100.000 100.000 100.000 100.000 100.000
0.000 41.584 50.878 41.584 0.000
0.000 16.966 22.477 16.966 0.000
0.000 5.893 8.053 5.893 0.000
0.000 0.000 0.000 0.000 0.000
sum 710.294
```

```stdin
5 5 0.2 10 8
100 100 100 100 100
0 0 0 0 0
0 0 0 0 0
0 0 0 0 0
0 0 0 0 0
```

```expected
100.000 100.000 100.000 100.000 100.000
0.000 41.584 50.878 41.584 0.000
0.000 16.966 22.477 16.966 0.000
0.000 5.893 8.053 5.893 0.000
0.000 0.000 0.000 0.000 0.000
sum 710.294
```

```stdin
2 3 0.25 50 4
1 2 3
4 5 6
```

```expected hidden
1.000 2.000 3.000
4.000 5.000 6.000
sum 21.000
```

```stdin
4 6 0.25 0 3
1 2 3 4 5 6
6 0 0 0 0 1
1 0 9 0 0 6
6 5 4 3 2 1
```

```expected hidden
1.000 2.000 3.000 4.000 5.000 6.000
6.000 0.000 0.000 0.000 0.000 1.000
1.000 0.000 9.000 0.000 0.000 6.000
6.000 5.000 4.000 3.000 2.000 1.000
sum 65.000
```

```stdin
6 7 0.125 300 3
0 0 0 0 0 0 0
0 0 0 0 0 0 0
80 0 0 0 0 0 -40
80 0 0 0 0 0 -40
0 0 0 0 0 0 0
0 0 0 0 0 0 0
```

```expected hidden
0.000 0.000 0.000 0.000 0.000 0.000 0.000
0.000 10.696 7.278 2.597 -1.564 -4.462 0.000
80.000 35.505 15.820 4.675 -4.391 -16.284 -40.000
80.000 35.505 15.820 4.675 -4.391 -16.284 -40.000
0.000 10.696 7.278 2.597 -1.564 -4.462 0.000
0.000 0.000 0.000 0.000 0.000 0.000 0.000
sum 179.740
```

```checks
must std::barrier|barrier< :: Synchronize the steps with std::barrier.
must arrive_and_wait :: Wait at the barrier after each step.
```
:::

:::exercise SSE2 Mandelbrot {hard}
Render the Mandelbrot set in ASCII, computing **two pixels at a time** with SSE2 (`__m128d`) or a 16-byte GCC
vector type. Pixel `(i, j)` (column `i`, row `j`, row 0 at the top) uses

```
dx = (xmax - xmin) / W,       dy = (ymax - ymin) / H         (computed once)
cr = xmin + (i + 0.5) * dx,   ci = ymax - (j + 0.5) * dy
```

and the iteration, with these exact operations (the escape test happens before each update):

```
zr = 0, zi = 0, k = 0
while k < maxit and zr*zr + zi*zi <= 4:
    t  = (zr*zr - zi*zi) + cr
    zi = (2*zr)*zi + ci
    zr = t
    k  = k + 1
```

Pixels whose iterations are chaotic near the boundary are extremely sensitive to rounding, so use exactly these
operations; SSE2 performs them with the same IEEE rounding as scalar code (and there is no FMA). Process columns
in pairs `(i, i+1)`; if `W` is odd, compute the last column with scalar code (or a vector with a duplicate lane).

**Input:** `W H maxit xmin xmax ymin ymax` (`1 <= W, H <= 200`, `1 <= maxit <= 1000`).
**Output:** `H` lines of `W` characters: `#` if `k == maxit`, otherwise the character `".,:;-=+*"[k % 8]`; then
`total K`, the sum of `k` over all pixels.

```cpp starter
#include <emmintrin.h>
#include <iostream>

int main() {
}
```

```cpp solution
#include <cstddef>
#include <emmintrin.h>
#include <iostream>
#include <string>

int main() {
    int w, h, maxit;
    double xmin, xmax, ymin, ymax;
    std::cin >> w >> h >> maxit >> xmin >> xmax >> ymin >> ymax;
    const double dx = (xmax - xmin) / w, dy = (ymax - ymin) / h;
    const char* palette = ".,:;-=+*";
    long long total = 0;
    for (int j = 0; j < h; ++j) {
        const double ci_s = ymax - (j + 0.5) * dy;
        std::string line(static_cast<std::size_t>(w), ' ');
        for (int i = 0; i < w; i += 2) {
            const double cr0 = xmin + (i + 0.5) * dx;
            const double cr1 = i + 1 < w ? xmin + (i + 1.5) * dx : cr0;     // duplicate lane for odd W
            const __m128d cr = _mm_set_pd(cr1, cr0), ci = _mm_set1_pd(ci_s);
            const __m128d four = _mm_set1_pd(4.0), two = _mm_set1_pd(2.0), one = _mm_set1_pd(1.0);
            __m128d zr = _mm_setzero_pd(), zi = _mm_setzero_pd(), count = _mm_setzero_pd();
            for (int k = 0; k < maxit; ++k) {
                const __m128d zr2 = _mm_mul_pd(zr, zr), zi2 = _mm_mul_pd(zi, zi);
                const __m128d active = _mm_cmple_pd(_mm_add_pd(zr2, zi2), four);
                if (_mm_movemask_pd(active) == 0) break;                  // both lanes escaped
                count = _mm_add_pd(count, _mm_and_pd(active, one));        // count only active lanes
                const __m128d t = _mm_add_pd(_mm_sub_pd(zr2, zi2), cr);
                zi = _mm_add_pd(_mm_mul_pd(_mm_mul_pd(two, zr), zi), ci);
                zr = t;
            }
            // an escaped lane keeps iterating, but its count no longer changes: once |z|^2 > 4 it never comes
            // back below (and if it overflows to inf/NaN, the comparison is false as well)
            double counts[2];
            _mm_storeu_pd(counts, count);
            for (int lane = 0; lane < 2 && i + lane < w; ++lane) {
                const int k = static_cast<int>(counts[lane]);
                total += k;
                line[static_cast<std::size_t>(i + lane)] = k == maxit ? '#' : palette[k % 8];
            }
        }
        std::cout << line << '\n';
    }
    std::cout << "total " << total << '\n';
}
```

```hint
Keep a per-lane counter vector and add `active AND 1.0` each iteration, where `active` is the comparison mask
`zr*zr + zi*zi <= 4`. Stop the loop when no lane is active (`_mm_movemask_pd(active) == 0`) or after `maxit` iterations.
```

```hint
`_mm_set_pd(hi, lo)` takes the **high** lane first: `_mm_set_pd(cr1, cr0)` puts column `i` in lane 0.
```

```hint
Write a scalar version first and compare: with the exact operations above, the SIMD and scalar counts must be
identical for every pixel.
```

```stdin
40 16 50 -2.2 0.8 -1.2 1.2
```

```expected
,,,,,,,:::::;;;;;;;;;;;---*=---;;:::::::
,,,,,,:::;;;;;;;;;;;----==*+.+---;;;::::
,,,,,::;;;;;;;;;;-----==+:;##.+==--;;;::
,,,,:;;;;;;;;;;----=+:=,-=-##=:,**.-;;;;
,,,,;;;;;;;;--====++.-############.=-;;;
,,,;;;;---=+*.*;.*.,=#############=,--;;
,,,;----===*,:####=:###############*--;;
,,,===++**;*-#####################.=--;;
,,,===++**;*-#####################.=--;;
,,,;----===*,:####=:###############*--;;
,,,;;;;---=+*.*;.*.,=#############=,--;;
,,,,;;;;;;;;--====++.-############.=-;;;
,,,,:;;;;;;;;;;----=+:=,-=-##=:,**.-;;;;
,,,,,::;;;;;;;;;;-----==+:;##.+==--;;;::
,,,,,,:::;;;;;;;;;;;----==*+.+---;;;::::
,,,,,,,:::::;;;;;;;;;;;---*=---;;:::::::
total 9272
```

```stdin
7 3 20 -2 1 -1 1
```

```expected
;;-;#=;
#####.;
;;-;#=;
total 225
```

```stdin
1 1 1000 -2 2 -2 2
```

```expected hidden
#
total 1000
```

```stdin
60 24 200 -0.75 -0.73 0.09 0.11
```

```expected hidden
=+++*..:.*+,=::.:########+##################################
++**.,::#+#-##-##;##########################################
*.:-=+,,##..=*##############################################
.:=;-*=######,**############################################
*.:#-::+***,#-:#=-#####+####################################
**.,,;;=+*;#:#.,,-+:+:######################################
**..,,:;+,=:,+--;-.*########################################
**...,;=+;;*.**+**;=+#*=####################################
*...,:-#:##*=####.=#.,######################################
..,,::*##-=#,++:######=#####################################
.,:=.*,=#####;##############################################
:+#.:#######=,#*############################################
,:+=;:*;#=;,:#*=####+#######################################
,,:;-=*.:::===+.;#,=########################################
,,::;-=:**=;,..::###########################################
,:::;+=#*#.=-,-,##.#-#######################################
,::;-=.=+#=+####+#*;########################################
:;;-=*;.-+:*################################################
++#.:.######################################################
;=;:,###.#-::#####.#########################################
;-=+*,:=-:-,,;+,*###########################################
;--=+*+=:.+=-+##############################################
;--=*:#*.+:,=;#.############################################
--=++##;#;,#+###############################################
total 246140
```

```stdin
200 100 300 -2.1 0.9 -1.2 1.2
```

```expected hidden
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;:::::::::::::::::::::::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;--------------------;;;;;;;;;;;;;;;;;:::::::::::::::::::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-------------=========----------;;;;;;;;;;;;;;::::::::::::::::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;--------------==+:,***=======----------;;;;;;;;;;;;;;:::::::::::::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,,,,::::::::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;---------------===++*,--.*+=======-----------;;;;;;;;;;;;;;::::::::::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,,,::::::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;----------------=====+++.,:,.*++++====-------------;;;;;;;;;;;;;::::::::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;------------------======+++*,.,-.*+++++++==-------------;;;;;;;;;;;;;;:::::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-------------------=======+++*:=*-:...**.:.+==--------------;;;;;;;;;;;;;;:::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;--------------------========+++**.,:=.;,:;;-+,*+==---------------;;;;;;;;;;;;;;:::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;---------------------=========++***.,,-+;=;=--,**++===--------------;;;;;;;;;;;;;;;:::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;----------------------=========++***..,:;-+:=;:,.**++====---------------;;;;;;;;;;;;;;;:::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,:::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;----------------------==========++***...,:-.*-=;:,.**+++=====--------------;;;;;;;;;;;;;;;;:::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-----------------------==========++**.,,,:,,,+.*.,=,..**++=======--------------;;;;;;;;;;;;;;;::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,:::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-----------------------==========+++*.,.=;;;=.-###::*:,,,,*++========-------------;;;;;;;;;;;;;;;;::::::::::::::::::
,,,,,,,,,,,,,,,,,,,:::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;------------------------=========+++*.--:=+++,;+.###:,*-;-.*.*++=========------------;;;;;;;;;;;;;;;;;::::::::::::::::
,,,,,,,,,,,,,,,,,,,:::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;------------------------========+++++**.:-=***.-#######.-.++.+,**++===========----------;;;;;;;;;;;;;;;;;:::::::::::::::
,,,,,,,,,,,,,,,,,,:::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;------------------------======++++++++**..,:;*,############..:+=:.**++============---------;;;;;;;;;;;;;;;;;;:::::::::::::
,,,,,,,,,,,,,,,,,::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-----------------------======+++++++++****..,:-:.,############=:-:,.***++++===========--------;;;;;;;;;;;;;;;;;;::::::::::::
,,,,,,,,,,,,,,,,,:::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-----------------------=====++++++++++*****...,=**,#############==-;,..***++++++==========-------;;;;;;;;;;;;;;;;;;:::::::::::
,,,,,,,,,,,,,,,,:::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;----------------------=====+++++++++********..,,:;-:,#############.;=:,...****+++++++++++=====------;;;;;;;;;;;;;;;;;;::::::::::
,,,,,,,,,,,,,,,:::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;--------------------======+*****.,,...****...,,,::;-*;;############;=-;:,,....***++++++++++**++==-----;;;;;;;;;;;;;;;;;;:::::::::
,,,,,,,,,,,,,,,::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;------------------========++,-;:,::*,;,...,,-;;-;:;;-=+.=,##########;.+--;::,,:=-,.**********.:;:+==-----;;;;;;;;;;;;;;;;;;;:::::::
,,,,,,,,,,,,,,::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-----------------=========+++*.:=;*;:;=;:,,,::+:*=+=*,.+:--*--######+.=;,...+:--,.:::...*****..,,=,*+==-----;;;;;;;;;;;;;;;;;;;::::::
,,,,,,,,,,,,,,:::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;---------------===========++++**.,;*;-:;*.*=;;;=:.#,--*#,###################;*#..;**,,,,,,,,,,,,:-,+,.*+==-----;;;;;;;;;;;;;;;;;;;:::::
,,,,,,,,,,,,,:::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-------------==============+++++**.--=.+;#::--*+*::,###############################*##*,=;:::-#-.-;-*.-;:*===----;;;;;;;;;;;;;;;;;;;;::::
,,,,,,,,,,,,,::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;------------================++++++***.,:;+:=#####+:=#-###################################-+*:=-=-*.+:;;.:+:.*====----;;;;;;;;;;;;;;;;;;;;:::
,,,,,,,,,,,,::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;----------===================+++++++**..,,;*+,#####=##########################################:*..######-;+*=.++===-----;;;;;;;;;;;;;;;;;;;:::
,,,,,,,,,,,,:::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;--------=====================++++++++**...,:;*,-##################################################.=######-+;,.*++====----;;;;;;;;;;;;;;;;;;;;::
,,,,,,,,,,,:::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-------=======================+++++++++**..,::;;=*:+*########################################################-.=.**++====-----;;;;;;;;;;;;;;;;;;;;:
,,,,,,,,,,,:::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-------========================+++++++++**.,,;.;-=,;-:########################################################;*+;,.**+++====----;;;;;;;;;;;;;;;;;;;;;
,,,,,,,,,,:::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-------=========================+++++++++***.:;:-=;;,:-#########################################################,.=;:,.**+++====-----;;;;;;;;;;;;;;;;;;;;
,,,,,,,,,,::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;---------==+**+++++++++++========++++++++++*****..,+---,##=###########################################################,+=+,..**+++===------;;;;;;;;;;;;;;;;;;;
,,,,,,,,,,::;;;;;;;;;;;;;;;;;;;;;;;;;;----------===++*.:,.++++++++++++++++++++++********...,:;=,;################################################################+-;;,....*+===------;;;;;;;;;;;;;;;;;;;
,,,,,,,,,::;;;;;;;;;;;;;;;;;;;;;;-------------====+++*.:+,.***********.,.**************....,:;=*:,################################################################:.-;:,:;-*+==-------;;;;;;;;;;;;;;;;;;
,,,,,,,,,::;;;;;;;;;;;;;;;;;---------------======++++*,;=:....*****...:+*...*********.....,;-;;:.,#################################################################:.-,=+#:.+===------;;;;;;;;;;;;;;;;;;
,,,,,,,,,:;;;;;;;;;;;;;;-----------------========++++.=-:;:,,,,:,.,,,:-+;:,,,...........,,:.+.##;##################################################################-###;==,,+===------;;;;;;;;;;;;;;;;;;
,,,,,,,,::;;;;;;;;;;;------------------=========++++*..:,:+*,;=+;:,::-.;.+=:::::,,,,,,,,,:;-*-,########################################################################-*+:*+===-------;;;;;;;;;;;;;;;;;
,,,,,,,,:;;;;;;;;;--------------------==========++++**..:;-+*-=;*;-;;=+.*,:===.-;:,,,,,:::-*;.-#####################################################################-:*-,.*++===-------;;;;;;;;;;;;;;;;;
,,,,,,,,:;;;;;;;--------------------============+++***..,:;-*;-=-;,*=-:=##;;,:;;=-+;::::;-=;=########################################################################.+:,.*++===--------;;;;;;;;;;;;;;;;
,,,,,,,,;;;;;;--------------------=============+++****.,,,-+,=;###-.-#,;*##:,;#:;:;=-;;;--+,.########################################################################-+;:-*++===--------;;;;;;;;;;;;;;;;
,,,,,,,,;;;;;--------------------=============++******.,,;-+,:##################++.-;+===+..,##########################################################################;=-.++===--------;;;;;;;;;;;;;;;;
,,,,,,,:;;;--------------------==============++******.::;;=+,++####################,+=*++*:.##########################################################################-=::*+====--------;;;;;;;;;;;;;;;;
,,,,,,,:;;--------------------=============++**.....,:=**--=*#########################=,.,;##########################################################################+=:.*++====---------;;;;;;;;;;;;;;;
,,,,,,,;;-------------------============+++*,;,..,,,,:;=.::###########################-;;;:##########################################################################+*:.*+=====---------;;;;;;;;;;;;;;;
,,,,,,,;;------------------=====+++++++++**..=+:::,:;;;+.+;############################:.*-#########################################################################.+-:*++=====---------;;;;;;;;;;;;;;;
,,,,,,,;-----------------==+++++++++++*****.,:=*=;--+==*.,###############################-##########################################################################,.,.*++=====---------;;;;;;;;;;;;;;;
,,,,,,,------==-------==++++++++++++******.,,:;+=,,,;-,:*################################=#########################################################################:=,.*+++=====---------;;;;;;;;;;;;;;;
,,,,,,,--=======++++*..****++++++*******.,,,,-=+:*#*#;.:,#########################################################################################################=.,.*+++======---------;;;;;;;;;;;;;;;
,,,,,,,======+++++***,;,***....;,....,,,.-;;-*;:;;######-########################################################################################################=:,.**+++======---------;;;;;;;;;;;;;;;
,,,,,,,++*=***.*...,:*+.:,,:::;=;:;;:;.-==*+*;;#=##############################################################################################################.-:,..**+++======---------;;;;;;;;;;;;;;;
,,,,,,,++*=***.*...,:*+.:,,:::;=;:;;:;.-==*+*;;#=##############################################################################################################.-:,..**+++======---------;;;;;;;;;;;;;;;
,,,,,,,======+++++***,;,***....;,....,,,.-;;-*;:;;######-########################################################################################################=:,.**+++======---------;;;;;;;;;;;;;;;
,,,,,,,--=======++++*..****++++++*******.,,,,-=+:*#*#;.:,#########################################################################################################=.,.*+++======---------;;;;;;;;;;;;;;;
,,,,,,,------==-------==++++++++++++******.,,:;+=,,,;-,:*################################=#########################################################################:=,.*+++=====---------;;;;;;;;;;;;;;;
,,,,,,,;-----------------==+++++++++++*****.,:=*=;--+==*.,###############################-##########################################################################,.,.*++=====---------;;;;;;;;;;;;;;;
,,,,,,,;;------------------=====+++++++++**..=+:::,:;;;+.+;############################:.*-#########################################################################.+-:*++=====---------;;;;;;;;;;;;;;;
,,,,,,,;;-------------------============+++*,;,..,,,,:;=.::###########################-;;;:##########################################################################+*:.*+=====---------;;;;;;;;;;;;;;;
,,,,,,,:;;--------------------=============++**.....,:=**--=*#########################=,.,;##########################################################################+=:.*++====---------;;;;;;;;;;;;;;;
,,,,,,,:;;;--------------------==============++******.::;;=+,++####################,+=*++*:.##########################################################################-=::*+====--------;;;;;;;;;;;;;;;;
,,,,,,,,;;;;;--------------------=============++******.,,;-+,:##################++.-;+===+..,##########################################################################;=-.++===--------;;;;;;;;;;;;;;;;
,,,,,,,,;;;;;;--------------------=============+++****.,,,-+,=;###-.-#,;*##:,;#:;:;=-;;;--+,.########################################################################-+;:-*++===--------;;;;;;;;;;;;;;;;
,,,,,,,,:;;;;;;;--------------------============+++***..,:;-*;-=-;,*=-:=##;;,:;;=-+;::::;-=;=########################################################################.+:,.*++===--------;;;;;;;;;;;;;;;;
,,,,,,,,:;;;;;;;;;--------------------==========++++**..:;-+*-=;*;-;;=+.*,:===.-;:,,,,,:::-*;.-#####################################################################-:*-,.*++===-------;;;;;;;;;;;;;;;;;
,,,,,,,,::;;;;;;;;;;;------------------=========++++*..:,:+*,;=+;:,::-.;.+=:::::,,,,,,,,,:;-*-,########################################################################-*+:*+===-------;;;;;;;;;;;;;;;;;
,,,,,,,,,:;;;;;;;;;;;;;;-----------------========++++.=-:;:,,,,:,.,,,:-+;:,,,...........,,:.+.##;##################################################################-###;==,,+===------;;;;;;;;;;;;;;;;;;
,,,,,,,,,::;;;;;;;;;;;;;;;;;---------------======++++*,;=:....*****...:+*...*********.....,;-;;:.,#################################################################:.-,=+#:.+===------;;;;;;;;;;;;;;;;;;
,,,,,,,,,::;;;;;;;;;;;;;;;;;;;;;;-------------====+++*.:+,.***********.,.**************....,:;=*:,################################################################:.-;:,:;-*+==-------;;;;;;;;;;;;;;;;;;
,,,,,,,,,,::;;;;;;;;;;;;;;;;;;;;;;;;;;----------===++*.:,.++++++++++++++++++++++********...,:;=,;################################################################+-;;,....*+===------;;;;;;;;;;;;;;;;;;;
,,,,,,,,,,::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;---------==+**+++++++++++========++++++++++*****..,+---,##=###########################################################,+=+,..**+++===------;;;;;;;;;;;;;;;;;;;
,,,,,,,,,,:::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-------=========================+++++++++***.:;:-=;;,:-#########################################################,.=;:,.**+++====-----;;;;;;;;;;;;;;;;;;;;
,,,,,,,,,,,:::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-------========================+++++++++**.,,;.;-=,;-:########################################################;*+;,.**+++====----;;;;;;;;;;;;;;;;;;;;;
,,,,,,,,,,,:::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-------=======================+++++++++**..,::;;=*:+*########################################################-.=.**++====-----;;;;;;;;;;;;;;;;;;;;:
,,,,,,,,,,,,:::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;--------=====================++++++++**...,:;*,-##################################################.=######-+;,.*++====----;;;;;;;;;;;;;;;;;;;;::
,,,,,,,,,,,,::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;----------===================+++++++**..,,;*+,#####=##########################################:*..######-;+*=.++===-----;;;;;;;;;;;;;;;;;;;:::
,,,,,,,,,,,,,::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;------------================++++++***.,:;+:=#####+:=#-###################################-+*:=-=-*.+:;;.:+:.*====----;;;;;;;;;;;;;;;;;;;;:::
,,,,,,,,,,,,,:::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-------------==============+++++**.--=.+;#::--*+*::,###############################*##*,=;:::-#-.-;-*.-;:*===----;;;;;;;;;;;;;;;;;;;;::::
,,,,,,,,,,,,,,:::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;---------------===========++++**.,;*;-:;*.*=;;;=:.#,--*#,###################;*#..;**,,,,,,,,,,,,:-,+,.*+==-----;;;;;;;;;;;;;;;;;;;:::::
,,,,,,,,,,,,,,::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-----------------=========+++*.:=;*;:;=;:,,,::+:*=+=*,.+:--*--######+.=;,...+:--,.:::...*****..,,=,*+==-----;;;;;;;;;;;;;;;;;;;::::::
,,,,,,,,,,,,,,,::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;------------------========++,-;:,::*,;,...,,-;;-;:;;-=+.=,##########;.+--;::,,:=-,.**********.:;:+==-----;;;;;;;;;;;;;;;;;;;:::::::
,,,,,,,,,,,,,,,:::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;--------------------======+*****.,,...****...,,,::;-*;;############;=-;:,,....***++++++++++**++==-----;;;;;;;;;;;;;;;;;;:::::::::
,,,,,,,,,,,,,,,,:::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;----------------------=====+++++++++********..,,:;-:,#############.;=:,...****+++++++++++=====------;;;;;;;;;;;;;;;;;;::::::::::
,,,,,,,,,,,,,,,,,:::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-----------------------=====++++++++++*****...,=**,#############==-;,..***++++++==========-------;;;;;;;;;;;;;;;;;;:::::::::::
,,,,,,,,,,,,,,,,,::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-----------------------======+++++++++****..,:-:.,############=:-:,.***++++===========--------;;;;;;;;;;;;;;;;;;::::::::::::
,,,,,,,,,,,,,,,,,,:::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;------------------------======++++++++**..,:;*,############..:+=:.**++============---------;;;;;;;;;;;;;;;;;;:::::::::::::
,,,,,,,,,,,,,,,,,,,:::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;------------------------========+++++**.:-=***.-#######.-.++.+,**++===========----------;;;;;;;;;;;;;;;;;:::::::::::::::
,,,,,,,,,,,,,,,,,,,:::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;------------------------=========+++*.--:=+++,;+.###:,*-;-.*.*++=========------------;;;;;;;;;;;;;;;;;::::::::::::::::
,,,,,,,,,,,,,,,,,,,,:::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-----------------------==========+++*.,.=;;;=.-###::*:,,,,*++========-------------;;;;;;;;;;;;;;;;::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-----------------------==========++**.,,,:,,,+.*.,=,..**++=======--------------;;;;;;;;;;;;;;;::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,:::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;----------------------==========++***...,:-.*-=;:,.**+++=====--------------;;;;;;;;;;;;;;;;:::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;----------------------=========++***..,:;-+:=;:,.**++====---------------;;;;;;;;;;;;;;;:::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;---------------------=========++***.,,-+;=;=--,**++===--------------;;;;;;;;;;;;;;;:::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;--------------------========+++**.,:=.;,:;;-+,*+==---------------;;;;;;;;;;;;;;:::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-------------------=======+++*:=*-:...**.:.+==--------------;;;;;;;;;;;;;;:::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;------------------======+++*,.,-.*+++++++==-------------;;;;;;;;;;;;;;:::::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,,,::::::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;----------------=====+++.,:,.*++++====-------------;;;;;;;;;;;;;::::::::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,,,,::::::::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;---------------===++*,--.*+=======-----------;;;;;;;;;;;;;;::::::::::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;--------------==+:,***=======----------;;;;;;;;;;;;;;:::::::::::::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;-------------=========----------;;;;;;;;;;;;;;::::::::::::::::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;--------------------;;;;;;;;;;;;;;;;;:::::::::::::::::::::::::::::::::::::::::::::
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,:::::::::::::::::::::::::::::;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;:::::::::::::::::::::::::::::::::::::::::::::::::
total 1363934
```

```checks
must _mm_|vector_size :: Compute two pixels at a time with SSE2 or a vector extension type.
```
:::

:::exercise Parallel power iteration {hard}
The **power iteration** finds the dominant eigenvalue of a matrix: repeat `y = A x`, `x = y / ||y||`, and the
**Rayleigh quotient** `x · (A x)` converges to the eigenvalue of largest magnitude (for a symmetric matrix).
Implement it for a sparse matrix in CSR with `T` threads, reproducibly:

- Build CSR from the triplets (repeated positions are added; within a row, entries in increasing column order).
- `x` starts as all ones. Each of the `K` iterations: `y = A x` (rows split among threads with the block
  partition; each row summed in increasing column order), then `norm = sqrt(dot(y, y))`, then `x = y / norm`
  (element by element).
- `dot(u, v)` uses fixed chunks of 256 indices: chunk `c` is handled by thread `c % T`, summed left to right from
  `0.0`, and the chunk sums are added in chunk order after joining.
- If `norm == 0` in iteration `k` (1-based), print `zero vector at iteration k` and stop.
- After `K` iterations, `lambda = dot(x, A x)` with the same `dot`.

**Input:** `n t K T` (`1 <= n <= 10^5`, `1 <= K <= 1000`, `1 <= T <= 8`), then `t` triplets `i j v`.
**Output:** `lambda L` (6 digits after the decimal point), then the first `min(n, 5)` entries of `x` on one
line (6 digits, no `-0.000000`).

```cpp starter
#include <iostream>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <thread>
#include <tuple>
#include <vector>

struct Csr {
    std::size_t n = 0;
    std::vector<std::size_t> row_ptr, col;
    std::vector<double> val;
};

template <typename F>
void parallel_for_threads(std::size_t threads, F body) {
    std::vector<std::jthread> pool;
    for (std::size_t t = 0; t < threads; ++t) pool.emplace_back([&, t] { body(t); });
}

void spmv(const Csr& a, const std::vector<double>& x, std::vector<double>& y, std::size_t threads) {
    const std::size_t base = a.n / threads, extra = a.n % threads;
    parallel_for_threads(threads, [&](std::size_t t) {
        const std::size_t begin = t * base + std::min(t, extra);
        const std::size_t end = begin + base + (t < extra ? 1 : 0);
        for (std::size_t i = begin; i < end; ++i) {
            double s = 0;
            for (std::size_t p = a.row_ptr[i]; p < a.row_ptr[i + 1]; ++p) s += a.val[p] * x[a.col[p]];
            y[i] = s;
        }
    });
}

double dot(const std::vector<double>& u, const std::vector<double>& v, std::size_t threads) {
    constexpr std::size_t CH = 256;
    const std::size_t n = u.size(), m = (n + CH - 1) / CH;
    std::vector<double> part(m, 0.0);
    parallel_for_threads(threads, [&](std::size_t t) {
        for (std::size_t c = t; c < m; c += threads) {
            double s = 0.0;
            for (std::size_t i = c * CH; i < std::min(n, (c + 1) * CH); ++i) s += u[i] * v[i];
            part[c] = s;
        }
    });
    double total = 0.0;
    for (double p : part) total += p;
    return total;
}

int main() {
    std::size_t n, t, iterations, threads;
    std::cin >> n >> t >> iterations >> threads;
    std::vector<std::tuple<std::size_t, std::size_t, double>> ts(t);
    for (auto& [i, j, v] : ts) std::cin >> i >> j >> v;
    std::sort(ts.begin(), ts.end(), [](const auto& p, const auto& q) {
        return std::tie(std::get<0>(p), std::get<1>(p)) < std::tie(std::get<0>(q), std::get<1>(q));
    });
    Csr a;
    a.n = n;
    a.row_ptr.assign(n + 1, 0);
    for (std::size_t k = 0; k < ts.size();) {
        const std::size_t i = std::get<0>(ts[k]), j = std::get<1>(ts[k]);
        double sum = 0;
        while (k < ts.size() && std::get<0>(ts[k]) == i && std::get<1>(ts[k]) == j) sum += std::get<2>(ts[k++]);
        a.col.push_back(j);
        a.val.push_back(sum);
        ++a.row_ptr[i + 1];
    }
    for (std::size_t i = 0; i < n; ++i) a.row_ptr[i + 1] += a.row_ptr[i];

    std::vector<double> x(n, 1.0), y(n);
    for (std::size_t it = 1; it <= iterations; ++it) {
        spmv(a, x, y, threads);
        const double norm = std::sqrt(dot(y, y, threads));
        if (norm == 0) {
            std::cout << "zero vector at iteration " << it << '\n';
            return 0;
        }
        for (std::size_t i = 0; i < n; ++i) x[i] = y[i] / norm;
    }
    spmv(a, x, y, threads);
    const double lambda = dot(x, y, threads);
    std::cout << std::fixed << std::setprecision(6) << "lambda " << (std::fabs(lambda) < 5e-7 ? 0.0 : lambda) << '\n';
    for (std::size_t i = 0; i < std::min<std::size_t>(n, 5); ++i)
        std::cout << (i ? " " : "") << (std::fabs(x[i]) < 5e-7 ? 0.0 : x[i]);
    std::cout << '\n';
}
```

```hint
SpMV needs no special care: every `y[i]` is computed by one thread in a fixed order. The dot products are the
only reductions, and fixed 256-element chunks make them independent of `T`.
```

```hint
Summing duplicates can produce an explicit `0` entry; keeping it in CSR is fine (it contributes `0 * x`).
```

```hint
If `A x` is the zero vector (for example, `A` is nilpotent like `[[0, 1], [0, 0]]`), normalizing would divide
by zero: detect `norm == 0` first.
```

```stdin
2 4 50 2
0 0 2
0 1 1
1 0 1
1 1 2
```

```expected
lambda 3.000000
0.707107 0.707107
```

```stdin
2 4 50 1
0 0 2
0 1 1
1 0 1
1 1 2
```

```expected
lambda 3.000000
0.707107 0.707107
```

```stdin
2 1 10 3
0 1 1
```

```expected hidden
zero vector at iteration 2
```

```stdin
1 2 5 8
0 0 -1.5
0 0 -1.5
```

```expected hidden
lambda -3.000000
-1.000000
```

```stdin
400 1238 300 3
105 105 2.6
91 90 0.37
219 220 -0.19
350 351 0.39
18 17 -0.87
359 360 0.09
108 108 2.42
226 227 -0.31
77 76 0.29
4 3 -0.58
75 76 0.05
372 372 1.03
252 251 -0.77
153 153 2.12
103 102 -0.28
294 295 -0.75
315 315 1.4
329 329 1.21
336 336 1.29
239 238 -0.72
193 194 -0.56
7 8 -0.53
9 10 0.8
337 336 -0.62
98 97 -0.16
288 287 -0.76
129 129 2.24
166 167 0.31
116 116 2.57
124 123 -0.35
362 363 -0.42
17 18 -0.87
382 381 0.91
77 78 0.23
249 250 -0.25
357 358 0.39
165 166 -0.92
192 192 1.88
82 81 0.95
330 329 0.63
121 122 0.2
230 229 0.94
52 52 2.84
253 253 1.75
317 317 1.41
2 3 -0.51
33 34 -0.15
255 254 -0.85
145 146 0.97
224 223 0.56
294 294 1.34
376 375 0.59
154 153 0.05
111 112 0.22
251 252 -0.77
26 26 3.01
275 275 1.7
239 239 1.7
12 13 0.24
278 278 1.69
369 369 1.01
318 317 -0.33
175 176 -0.37
178 178 2.13
118 118 2.58
153 152 -0.42
356 357 -0.09
152 151 0.07
123 123 2.33
242 241 0.54
47 46 0.04
41 40 -0.32
195 195 2.18
300 299 -0.75
304 305 -1.0
348 349 -0.72
62 62 2.54
282 283 -0.8
332 332 1.28
245 244 0.2
340 339 0.87
204 205 0.96
32 31 -0.51
283 282 -0.8
250 250 1.74
209 210 -0.71
21 20 0.46
66 65 -0.06
109 108 0.31
350 350 1.06
19 19 2.78
385 384 -0.22
379 379 1.03
127 126 -0.49
275 276 0.21
364 364 0.99
198 197 -0.58
254 254 1.78
152 152 2.41
388 388 1.02
171 170 -0.27
326 325 0.25
8 7 -0.53
213 214 0.39
40 39 -0.97
120 120 2.53
197 198 -0.58
246 247 0.95
158 159 0.4
193 193 2.14
0 1 0.92
132 132 2.36
64 64 2.66
156 156 2.18
298 298 1.5
204 203 0.82
246 246 1.92
253 252 -0.45
360 361 0.06
249 248 0.21
344 343 0.97
301 300 -0.64
333 333 0.5
130 131 0.5
329 328 -0.8
294 293 0.69
177 178 -0.27
238 239 -0.72
114 113 0.74
24 25 0.38
272 271 -0.11
328 329 -0.8
83 82 0.88
199 199 2.1
358 359 0.77
335 334 0.02
355 356 0.78
296 297 0.38
3 3 3.18
298 297 0.57
366 366 -0.25
262 261 0.76
187 188 0.2
81 81 2.61
235 235 1.86
308 309 0.88
154 155 0.65
19 18 -0.02
354 353 0.34
167 168 -0.28
289 288 0.14
288 288 1.57
65 65 2.76
29 28 0.02
258 257 -0.02
367 366 0.25
90 91 0.37
330 330 1.29
73 74 0.01
150 150 2.39
185 186 -0.32
149 150 -0.74
379 379 0.5
166 166 2.21
359 359 1.26
366 367 0.25
227 227 1.87
295 296 -0.33
366 366 0.5
356 355 0.78
274 273 0.79
66 66 2.63
174 175 0.42
255 256 -0.23
348 347 0.61
345 344 -0.39
32 32 2.64
147 146 -0.27
311 312 -0.56
228 228 1.93
395 394 0.34
248 247 0.51
171 172 -0.26
380 381 -0.25
62 61 -0.69
231 231 1.83
110 109 0.99
218 218 1.82
134 135 0.76
349 348 -0.72
115 116 0.21
289 289 1.59
330 331 0.77
44 44 2.82
66 67 -0.28
306 307 0.6
23 24 0.53
87 87 2.51
248 248 1.94
373 374 -0.59
164 164 2.37
225 224 0.43
88 87 0.92
142 143 -0.17
346 346 1.4
352 352 1.09
288 289 0.14
367 368 0.06
291 291 1.39
183 182 -0.42
397 397 0.87
144 144 2.44
107 106 -0.26
368 368 1.3
96 96 2.35
280 279 -0.62
60 60 2.74
312 312 1.58
285 284 0.14
396 396 1.05
157 157 2.16
217 216 -0.55
173 173 2.19
56 57 0.52
277 276 0.82
340 341 0.02
175 174 0.42
138 138 2.16
90 89 0.23
117 116 0.31
364 365 0.16
286 285 -0.12
108 107 0.59
223 222 0.31
354 354 1.17
100 101 0.01
321 322 0.24
216 215 -0.02
57 57 -0.25
282 281 -0.42
247 248 0.51
256 256 1.65
252 252 1.94
164 163 0.26
8 8 2.77
233 234 -0.52
369 370 0.25
68 68 2.64
264 263 0.03
5 5 2.96
306 305 0.97
220 220 1.78
229 229 2.0
144 145 0.85
290 290 1.5
235 236 -0.6
9 8 -0.47
202 202 1.92
141 141 2.45
149 148 0.36
211 210 0.9
31 32 -0.51
365 366 0.96
314 315 -0.23
188 187 0.2
80 80 2.49
364 363 -0.77
343 343 1.4
380 380 1.1
101 102 0.78
115 115 2.26
45 46 -0.83
266 267 -0.68
321 321 1.42
362 361 0.52
224 225 0.43
221 222 -0.62
271 271 -0.25
273 273 1.75
186 185 -0.32
396 397 0.77
146 145 0.97
104 103 0.58
84 83 0.03
123 122 -0.41
136 135 -0.04
349 350 0.2
260 259 0.9
396 395 0.04
302 302 1.51
13 13 2.89
231 230 0.23
116 115 0.21
144 143 0.16
295 294 -0.75
397 397 0.5
297 296 0.38
167 166 0.31
323 323 1.48
201 201 1.8
270 270 1.68
40 40 2.91
258 259 0.26
272 272 1.51
86 86 2.71
98 99 0.66
198 198 1.94
11 12 0.98
27 28 -0.7
214 214 1.81
374 373 -0.59
277 278 0.43
303 302 0.33
338 338 1.17
224 224 1.88
32 33 -0.31
243 244 0.33
252 253 -0.45
133 133 2.47
293 294 0.69
222 221 -0.62
301 301 1.47
187 186 0.47
95 95 2.66
112 113 -0.83
96 97 0.47
237 237 1.72
83 84 0.03
5 6 -0.01
111 111 2.3
336 335 0.26
71 71 2.59
101 100 0.01
36 35 -0.65
68 69 -0.78
44 43 -0.16
352 353 -0.45
92 92 2.67
121 121 2.48
151 152 0.07
173 174 -0.92
130 129 -0.41
21 22 -0.43
149 149 2.25
83 83 2.73
192 193 0.59
39 38 0.53
173 172 -0.25
176 176 1.93
70 71 -0.95
152 153 -0.42
151 150 -0.0
182 182 2.23
255 255 1.66
397 398 -0.48
56 56 2.91
162 161 0.16
167 167 2.36
219 218 0.04
223 224 0.56
332 331 0.33
388 387 -0.53
14 13 0.32
62 63 0.16
114 114 2.59
387 387 1.21
343 342 0.95
120 119 -0.27
140 141 -0.88
77 77 2.42
395 396 0.04
143 144 0.16
66 66 0.5
190 191 -0.65
304 304 1.66
58 58 2.58
325 326 0.25
51 50 -0.72
232 232 1.96
53 54 -0.99
333 333 1.53
216 217 -0.55
248 249 0.21
320 321 -0.8
365 364 0.16
339 340 0.87
312 312 0.5
342 342 1.34
17 16 0.16
94 93 -0.14
329 330 0.63
287 286 -0.94
394 394 0.85
271 270 0.9
263 263 1.76
55 56 -0.93
79 79 2.78
327 328 -0.97
192 191 0.65
114 115 0.85
34 35 0.67
135 135 2.42
30 30 2.85
184 185 -0.0
131 130 0.5
391 390 0.72
323 322 -0.15
15 16 0.3
327 326 0.88
22 21 -0.43
266 265 -0.05
223 223 2.03
72 72 2.48
381 380 -0.25
67 66 -0.28
172 171 -0.26
313 314 -0.42
378 378 0.95
309 309 1.38
218 217 0.39
289 290 -0.11
237 236 0.13
61 60 -0.01
183 183 2.23
170 170 2.04
245 245 1.77
297 298 0.57
162 162 2.04
64 63 -0.75
315 316 -0.42
307 306 0.6
177 176 -0.53
136 136 0.5
127 128 -0.14
354 355 0.94
363 363 1.34
259 258 0.26
243 243 1.93
345 345 1.08
72 73 0.94
59 58 0.94
262 262 1.71
206 205 0.02
296 295 -0.33
2 1 0.41
25 24 0.38
97 96 0.47
373 372 -0.25
297 297 0.5
126 126 2.23
43 44 -0.16
362 362 0.99
189 188 -0.06
155 156 -0.75
18 18 3.09
3 2 -0.51
57 57 0.5
331 331 1.47
57 57 2.91
383 383 1.15
391 391 1.21
29 29 2.68
102 102 2.45
97 98 -0.16
16 16 3.08
3 4 -0.58
128 128 2.47
305 306 0.97
31 30 0.4
364 364 0.5
67 68 -0.6
169 170 -0.66
45 44 -0.42
246 245 0.1
69 70 0.42
44 45 -0.42
216 216 2.0
231 232 -0.56
313 312 -0.68
265 264 -0.2
208 209 -0.15
308 307 0.12
57 56 0.52
24 24 2.72
202 203 0.71
385 385 1.0
199 198 0.95
316 315 -0.42
357 356 -0.09
189 189 2.01
142 142 2.34
318 319 -0.38
157 156 -0.93
66 66 -0.25
61 61 2.68
310 310 1.62
284 283 -0.63
90 90 2.69
57 58 0.16
347 346 0.06
331 332 0.33
387 388 -0.53
398 399 0.38
319 318 -0.38
328 328 1.45
86 85 -0.41
111 110 0.57
247 246 0.95
161 161 2.07
36 37 -0.67
285 285 1.66
318 318 1.5
30 29 0.81
326 326 1.39
181 180 0.48
205 204 0.96
29 30 0.81
166 165 -0.92
84 85 0.91
37 36 -0.67
163 164 0.26
342 343 0.95
132 133 0.47
249 249 1.76
290 289 -0.11
234 233 -0.52
202 201 0.63
390 390 1.1
119 118 0.72
174 173 -0.92
46 45 -0.83
379 380 0.77
235 234 0.45
323 324 0.99
35 35 2.98
374 375 -0.41
254 253 -0.6
305 304 -1.0
20 21 0.46
206 206 1.96
176 175 -0.37
271 271 0.5
135 134 0.76
135 136 -0.04
262 263 0.33
67 67 2.56
315 314 -0.23
368 367 0.06
206 207 0.97
7 7 2.8
268 268 1.66
193 192 0.59
10 11 -0.77
58 59 0.94
257 256 -0.03
186 186 2.1
283 283 1.43
398 398 0.82
261 262 0.76
38 38 2.69
360 360 1.33
228 229 0.82
254 255 -0.85
264 264 1.68
181 182 -0.48
113 113 2.42
326 327 0.88
181 181 2.13
138 137 0.86
299 300 -0.75
103 104 0.58
309 310 -0.56
89 89 2.47
163 163 2.16
185 185 2.14
4 4 3.04
327 327 1.19
48 48 2.76
172 173 -0.25
50 49 -0.87
84 84 2.63
31 31 2.73
244 245 0.2
49 50 -0.87
145 145 2.35
146 146 2.27
333 333 -0.25
172 172 2.26
65 66 -0.06
87 88 0.92
297 297 1.55
384 384 1.1
105 104 -0.5
76 75 0.05
213 212 0.31
37 37 2.88
35 34 0.67
94 95 0.06
76 77 0.29
184 184 2.13
160 159 -0.71
106 106 2.6
196 197 -0.93
126 125 -0.3
190 190 2.13
158 158 2.15
237 238 -0.11
382 382 1.22
399 399 0.84
99 100 -0.42
15 14 0.38
138 139 -0.35
208 208 2.12
381 381 1.16
390 389 -0.88
339 338 -0.46
117 117 2.34
157 158 0.89
123 124 -0.35
311 311 1.61
265 265 1.65
234 234 1.72
56 55 -0.93
290 291 -0.34
24 23 0.53
201 202 0.63
171 171 2.08
328 327 -0.97
355 355 1.15
226 225 0.31
241 242 0.54
292 292 1.53
358 357 0.39
273 274 0.79
79 78 0.49
100 100 2.62
379 379 -0.25
291 292 -0.61
238 237 -0.11
10 10 2.9
16 15 0.3
273 272 -0.68
125 124 -0.77
92 93 0.21
25 25 0.5
95 96 -0.46
160 161 -0.84
304 303 -0.7
13 12 0.24
96 95 -0.46
116 117 0.31
10 9 0.8
177 177 -0.25
65 64 0.45
325 325 1.43
46 46 2.61
54 53 -0.99
142 141 0.17
322 323 -0.15
265 266 -0.05
269 269 1.82
80 81 -0.41
397 396 0.77
34 33 -0.15
134 133 0.12
261 260 -0.06
394 393 -0.62
278 277 0.43
233 233 1.7
209 208 -0.15
312 311 -0.56
340 340 1.45
42 42 2.68
353 353 1.32
302 301 -0.45
186 187 0.47
139 140 -0.66
106 105 0.19
63 63 2.67
69 68 -0.78
79 80 0.96
387 386 0.0
182 183 -0.42
229 230 0.94
100 99 -0.42
258 258 1.83
52 53 -0.3
299 298 0.35
99 99 2.41
312 312 -0.25
102 101 0.78
240 241 0.84
380 379 0.77
314 313 -0.42
226 226 1.7
371 372 0.84
343 344 0.97
230 230 1.9
395 395 0.98
161 162 0.16
148 147 0.06
302 303 0.33
73 72 0.94
361 362 0.52
372 371 0.84
154 154 2.34
317 318 -0.33
361 360 0.06
174 174 1.99
389 388 -0.48
98 98 2.36
363 364 -0.77
8 9 -0.47
309 308 0.88
26 25 0.9
257 258 -0.02
104 105 -0.5
197 196 -0.93
377 376 0.74
78 77 0.23
53 53 2.92
88 88 2.7
346 345 -0.46
259 259 1.89
195 194 -0.49
60 61 -0.01
179 179 2.16
381 382 0.91
151 151 2.43
360 359 0.09
85 86 -0.41
236 235 -0.6
250 249 -0.25
262 262 -0.25
129 130 -0.41
163 162 0.93
161 160 -0.84
194 193 -0.56
375 375 1.21
256 257 -0.03
105 106 0.19
1 2 0.41
303 303 1.65
269 270 0.47
357 357 1.41
266 266 1.79
386 386 1.0
81 80 -0.41
213 213 1.84
241 240 0.84
177 177 0.5
298 299 0.35
243 242 -0.23
170 169 -0.66
133 134 0.12
220 221 0.39
271 271 1.69
87 86 -0.61
227 228 0.77
351 350 0.39
36 36 2.78
28 27 -0.7
148 148 2.18
128 129 -0.8
54 55 -0.58
211 211 2.01
118 119 0.72
46 47 0.04
272 273 -0.68
337 338 -0.18
232 231 -0.56
75 75 2.52
279 280 -0.62
281 280 0.3
270 269 0.47
18 19 -0.02
375 374 -0.41
336 336 -0.25
333 334 0.74
33 32 -0.31
313 313 1.29
385 386 -0.47
268 269 0.39
353 352 -0.45
375 376 0.59
129 128 -0.8
58 57 0.16
239 240 0.19
85 85 2.69
121 120 0.63
104 104 2.58
341 340 0.02
281 281 1.65
208 207 0.96
75 74 -0.6
81 82 0.95
85 84 0.91
351 352 0.52
182 181 -0.48
217 218 0.39
17 17 2.77
370 371 -0.33
69 69 2.75
158 157 0.89
351 351 1.33
60 59 -0.83
359 358 0.77
23 22 0.76
126 127 -0.49
348 348 1.18
11 11 2.85
389 390 -0.88
376 376 1.15
277 277 1.64
377 378 0.49
48 47 0.62
25 25 -0.25
250 251 0.16
63 62 0.16
180 179 0.57
341 341 1.4
316 317 -0.12
136 137 0.87
80 79 0.96
356 356 1.07
342 341 -0.67
367 367 1.24
274 274 1.57
26 27 0.01
20 20 2.93
291 290 -0.34
287 287 1.5
140 139 -0.66
137 138 0.86
122 121 0.2
334 334 1.5
162 163 0.93
50 50 -0.25
22 23 0.76
117 118 -0.92
107 107 2.58
300 301 -0.64
141 140 -0.88
219 219 1.95
165 165 2.37
92 91 0.46
371 370 -0.33
141 142 0.17
372 373 -0.25
207 207 2.05
155 155 2.28
38 39 0.53
227 226 -0.31
338 339 -0.46
270 271 0.9
195 196 -0.61
97 97 2.42
340 340 0.5
168 169 0.3
271 272 -0.11
353 354 0.34
183 184 -0.11
286 286 1.68
241 241 1.75
370 370 0.97
2 2 2.82
110 110 2.62
393 392 0.46
41 41 2.66
101 101 2.41
59 59 2.68
133 132 0.47
47 47 2.71
347 348 0.61
232 233 0.22
13 14 0.32
73 73 2.74
35 36 -0.65
240 240 1.94
146 147 -0.27
221 221 1.98
253 254 -0.6
382 383 0.61
191 192 0.65
292 293 0.14
175 175 2.28
220 219 -0.19
39 39 2.73
312 313 -0.68
122 122 2.32
316 316 1.25
204 204 1.78
203 202 0.71
1 0 0.92
137 137 2.51
230 231 0.23
242 242 1.64
189 190 0.09
76 76 2.72
169 169 2.15
132 131 -0.9
347 347 1.31
263 264 0.03
368 369 0.38
383 384 0.61
199 200 0.48
49 49 2.95
339 339 1.5
256 255 -0.23
310 309 -0.56
393 393 1.14
113 112 -0.83
168 167 -0.28
165 164 -0.78
200 201 0.28
70 69 0.42
23 23 2.74
115 114 0.85
146 146 0.5
280 281 0.3
14 15 0.38
364 364 -0.25
119 119 2.47
43 42 -0.18
336 337 -0.62
376 377 0.74
191 191 1.9
244 243 0.33
276 277 0.82
391 392 -0.28
215 216 -0.02
130 130 2.22
244 244 1.76
325 324 -0.92
214 215 -0.94
322 322 1.45
168 168 2.34
52 51 0.15
15 15 2.92
119 120 -0.27
335 336 0.26
247 247 1.65
212 213 0.31
283 284 -0.63
386 385 -0.47
25 26 0.9
389 389 1.05
267 267 1.51
109 110 0.99
345 346 -0.46
328 328 0.5
346 347 0.06
55 55 2.88
369 368 0.38
311 310 0.18
225 226 0.31
236 237 0.13
86 87 -0.61
125 125 2.46
45 45 2.61
338 337 -0.18
236 236 1.9
284 285 0.14
113 114 0.74
74 75 -0.6
108 109 0.31
63 64 -0.75
180 181 0.48
263 262 0.33
159 159 2.25
212 211 -0.31
14 14 2.87
42 41 -0.13
319 319 1.6
320 320 1.43
150 151 -0.0
27 26 0.01
89 90 0.23
156 157 -0.93
127 127 2.32
371 371 1.08
386 387 0.0
139 139 2.27
7 6 0.66
344 344 1.33
274 275 0.06
178 177 -0.27
143 142 -0.17
148 149 0.36
136 136 2.35
9 9 2.92
70 70 2.69
139 138 -0.35
103 103 2.67
194 194 2.08
118 117 -0.92
383 382 0.61
379 378 -0.23
334 335 0.02
261 261 1.8
350 349 0.2
170 171 -0.27
53 52 -0.3
335 335 1.24
143 143 2.46
324 324 1.46
12 11 0.98
340 340 -0.25
71 72 -0.14
267 266 -0.68
228 227 0.77
190 189 0.09
58 58 -0.25
43 43 2.76
39 40 -0.97
4 5 -0.08
30 31 0.4
260 261 -0.06
71 70 -0.95
363 362 -0.42
27 27 2.74
159 158 0.4
269 268 0.39
110 111 0.57
287 288 -0.76
137 136 0.87
191 190 -0.65
355 354 0.94
207 206 0.97
215 214 -0.94
281 282 -0.42
134 134 2.26
102 103 -0.28
293 292 0.14
303 304 -0.7
93 92 0.21
178 179 -0.4
352 351 0.52
112 112 2.51
28 28 2.87
203 204 0.82
212 212 1.98
61 62 -0.69
128 127 -0.14
205 206 0.02
267 268 0.85
112 111 0.22
145 144 0.85
11 10 -0.77
234 235 0.45
198 199 0.95
218 219 0.04
217 217 1.87
58 58 0.5
264 265 -0.2
321 320 -0.8
370 369 0.25
89 88 -0.38
307 308 0.12
88 89 -0.38
324 323 0.99
366 365 0.96
5 4 -0.08
341 342 -0.67
28 29 0.02
297 297 -0.25
384 383 0.61
388 389 -0.48
222 223 0.31
282 282 1.46
125 126 -0.3
194 195 -0.49
49 48 0.42
25 25 2.96
64 65 0.45
188 188 2.04
295 295 1.5
82 82 2.54
308 308 1.6
242 243 -0.23
93 93 2.48
74 73 0.01
310 311 0.18
399 398 0.38
107 108 0.59
20 19 0.89
284 284 1.57
50 50 0.5
209 209 1.81
260 260 1.69
393 394 -0.62
122 123 -0.41
378 379 -0.23
314 314 1.6
176 177 -0.53
120 121 0.63
68 67 -0.6
95 94 0.06
99 98 0.66
147 148 0.06
279 278 -0.12
150 149 -0.74
12 12 2.77
82 83 0.88
19 20 0.89
203 203 1.95
275 274 0.06
124 124 2.39
200 199 0.48
179 178 -0.4
392 391 -0.28
307 307 1.47
106 107 -0.26
332 333 -0.83
207 208 0.96
215 215 1.75
197 197 2.1
59 60 -0.83
140 140 2.4
201 200 0.28
262 262 0.5
394 395 0.34
358 358 1.31
147 147 2.4
74 74 2.71
6 7 0.66
398 397 -0.48
384 385 -0.22
392 393 0.46
365 365 1.25
51 52 0.15
180 180 2.21
50 50 2.56
169 168 0.3
0 0 2.89
306 306 1.42
322 321 0.24
196 195 -0.61
210 210 2.03
286 287 -0.94
222 222 2.01
259 260 0.9
233 232 0.22
268 267 0.85
50 51 -0.72
349 349 1.41
331 330 0.77
333 332 -0.83
257 257 1.58
334 333 0.74
238 238 2.01
285 286 -0.12
214 213 0.39
94 94 2.53
78 78 2.77
278 279 -0.12
179 180 0.57
392 392 0.91
296 296 1.53
78 79 0.49
33 33 2.74
211 212 -0.31
300 300 1.33
336 336 0.5
48 49 0.42
42 43 -0.18
164 165 -0.78
159 160 -0.71
366 366 1.36
317 316 -0.12
210 209 -0.71
344 345 -0.39
251 250 0.16
185 184 -0.0
55 54 -0.58
146 146 -0.25
377 377 1.11
34 34 2.78
196 196 1.87
177 177 2.06
378 377 0.49
21 21 3.05
397 397 -0.25
337 337 1.16
301 302 -0.45
124 125 -0.77
91 92 0.46
324 325 -0.92
54 54 2.86
72 71 -0.14
373 373 1.16
156 155 -0.75
131 132 -0.9
22 22 2.83
292 291 -0.61
6 5 -0.01
1 1 2.85
40 41 -0.32
279 279 1.69
188 189 -0.06
221 220 0.39
210 211 0.9
160 160 2.28
200 200 2.03
305 305 1.63
37 38 0.95
328 328 -0.25
361 361 1.38
131 131 2.19
225 225 1.8
153 154 0.05
51 51 2.7
47 48 0.62
293 293 1.38
184 183 -0.11
91 91 2.72
280 280 1.62
374 374 1.11
205 205 1.81
229 228 0.82
320 319 0.82
136 136 -0.25
245 246 0.1
38 37 0.95
155 154 0.65
276 275 0.21
251 251 1.79
319 320 0.82
299 299 1.47
16 17 0.16
6 6 2.85
276 276 1.53
109 109 2.57
41 42 -0.13
390 391 0.72
93 94 -0.14
187 187 2.01
240 239 0.19
```

```expected hidden
lambda 4.248840
-0.000002 -0.000002 -0.000005 0.000011 -0.000017
```

```stdin
400 1238 300 8
105 105 2.6
91 90 0.37
219 220 -0.19
350 351 0.39
18 17 -0.87
359 360 0.09
108 108 2.42
226 227 -0.31
77 76 0.29
4 3 -0.58
75 76 0.05
372 372 1.03
252 251 -0.77
153 153 2.12
103 102 -0.28
294 295 -0.75
315 315 1.4
329 329 1.21
336 336 1.29
239 238 -0.72
193 194 -0.56
7 8 -0.53
9 10 0.8
337 336 -0.62
98 97 -0.16
288 287 -0.76
129 129 2.24
166 167 0.31
116 116 2.57
124 123 -0.35
362 363 -0.42
17 18 -0.87
382 381 0.91
77 78 0.23
249 250 -0.25
357 358 0.39
165 166 -0.92
192 192 1.88
82 81 0.95
330 329 0.63
121 122 0.2
230 229 0.94
52 52 2.84
253 253 1.75
317 317 1.41
2 3 -0.51
33 34 -0.15
255 254 -0.85
145 146 0.97
224 223 0.56
294 294 1.34
376 375 0.59
154 153 0.05
111 112 0.22
251 252 -0.77
26 26 3.01
275 275 1.7
239 239 1.7
12 13 0.24
278 278 1.69
369 369 1.01
318 317 -0.33
175 176 -0.37
178 178 2.13
118 118 2.58
153 152 -0.42
356 357 -0.09
152 151 0.07
123 123 2.33
242 241 0.54
47 46 0.04
41 40 -0.32
195 195 2.18
300 299 -0.75
304 305 -1.0
348 349 -0.72
62 62 2.54
282 283 -0.8
332 332 1.28
245 244 0.2
340 339 0.87
204 205 0.96
32 31 -0.51
283 282 -0.8
250 250 1.74
209 210 -0.71
21 20 0.46
66 65 -0.06
109 108 0.31
350 350 1.06
19 19 2.78
385 384 -0.22
379 379 1.03
127 126 -0.49
275 276 0.21
364 364 0.99
198 197 -0.58
254 254 1.78
152 152 2.41
388 388 1.02
171 170 -0.27
326 325 0.25
8 7 -0.53
213 214 0.39
40 39 -0.97
120 120 2.53
197 198 -0.58
246 247 0.95
158 159 0.4
193 193 2.14
0 1 0.92
132 132 2.36
64 64 2.66
156 156 2.18
298 298 1.5
204 203 0.82
246 246 1.92
253 252 -0.45
360 361 0.06
249 248 0.21
344 343 0.97
301 300 -0.64
333 333 0.5
130 131 0.5
329 328 -0.8
294 293 0.69
177 178 -0.27
238 239 -0.72
114 113 0.74
24 25 0.38
272 271 -0.11
328 329 -0.8
83 82 0.88
199 199 2.1
358 359 0.77
335 334 0.02
355 356 0.78
296 297 0.38
3 3 3.18
298 297 0.57
366 366 -0.25
262 261 0.76
187 188 0.2
81 81 2.61
235 235 1.86
308 309 0.88
154 155 0.65
19 18 -0.02
354 353 0.34
167 168 -0.28
289 288 0.14
288 288 1.57
65 65 2.76
29 28 0.02
258 257 -0.02
367 366 0.25
90 91 0.37
330 330 1.29
73 74 0.01
150 150 2.39
185 186 -0.32
149 150 -0.74
379 379 0.5
166 166 2.21
359 359 1.26
366 367 0.25
227 227 1.87
295 296 -0.33
366 366 0.5
356 355 0.78
274 273 0.79
66 66 2.63
174 175 0.42
255 256 -0.23
348 347 0.61
345 344 -0.39
32 32 2.64
147 146 -0.27
311 312 -0.56
228 228 1.93
395 394 0.34
248 247 0.51
171 172 -0.26
380 381 -0.25
62 61 -0.69
231 231 1.83
110 109 0.99
218 218 1.82
134 135 0.76
349 348 -0.72
115 116 0.21
289 289 1.59
330 331 0.77
44 44 2.82
66 67 -0.28
306 307 0.6
23 24 0.53
87 87 2.51
248 248 1.94
373 374 -0.59
164 164 2.37
225 224 0.43
88 87 0.92
142 143 -0.17
346 346 1.4
352 352 1.09
288 289 0.14
367 368 0.06
291 291 1.39
183 182 -0.42
397 397 0.87
144 144 2.44
107 106 -0.26
368 368 1.3
96 96 2.35
280 279 -0.62
60 60 2.74
312 312 1.58
285 284 0.14
396 396 1.05
157 157 2.16
217 216 -0.55
173 173 2.19
56 57 0.52
277 276 0.82
340 341 0.02
175 174 0.42
138 138 2.16
90 89 0.23
117 116 0.31
364 365 0.16
286 285 -0.12
108 107 0.59
223 222 0.31
354 354 1.17
100 101 0.01
321 322 0.24
216 215 -0.02
57 57 -0.25
282 281 -0.42
247 248 0.51
256 256 1.65
252 252 1.94
164 163 0.26
8 8 2.77
233 234 -0.52
369 370 0.25
68 68 2.64
264 263 0.03
5 5 2.96
306 305 0.97
220 220 1.78
229 229 2.0
144 145 0.85
290 290 1.5
235 236 -0.6
9 8 -0.47
202 202 1.92
141 141 2.45
149 148 0.36
211 210 0.9
31 32 -0.51
365 366 0.96
314 315 -0.23
188 187 0.2
80 80 2.49
364 363 -0.77
343 343 1.4
380 380 1.1
101 102 0.78
115 115 2.26
45 46 -0.83
266 267 -0.68
321 321 1.42
362 361 0.52
224 225 0.43
221 222 -0.62
271 271 -0.25
273 273 1.75
186 185 -0.32
396 397 0.77
146 145 0.97
104 103 0.58
84 83 0.03
123 122 -0.41
136 135 -0.04
349 350 0.2
260 259 0.9
396 395 0.04
302 302 1.51
13 13 2.89
231 230 0.23
116 115 0.21
144 143 0.16
295 294 -0.75
397 397 0.5
297 296 0.38
167 166 0.31
323 323 1.48
201 201 1.8
270 270 1.68
40 40 2.91
258 259 0.26
272 272 1.51
86 86 2.71
98 99 0.66
198 198 1.94
11 12 0.98
27 28 -0.7
214 214 1.81
374 373 -0.59
277 278 0.43
303 302 0.33
338 338 1.17
224 224 1.88
32 33 -0.31
243 244 0.33
252 253 -0.45
133 133 2.47
293 294 0.69
222 221 -0.62
301 301 1.47
187 186 0.47
95 95 2.66
112 113 -0.83
96 97 0.47
237 237 1.72
83 84 0.03
5 6 -0.01
111 111 2.3
336 335 0.26
71 71 2.59
101 100 0.01
36 35 -0.65
68 69 -0.78
44 43 -0.16
352 353 -0.45
92 92 2.67
121 121 2.48
151 152 0.07
173 174 -0.92
130 129 -0.41
21 22 -0.43
149 149 2.25
83 83 2.73
192 193 0.59
39 38 0.53
173 172 -0.25
176 176 1.93
70 71 -0.95
152 153 -0.42
151 150 -0.0
182 182 2.23
255 255 1.66
397 398 -0.48
56 56 2.91
162 161 0.16
167 167 2.36
219 218 0.04
223 224 0.56
332 331 0.33
388 387 -0.53
14 13 0.32
62 63 0.16
114 114 2.59
387 387 1.21
343 342 0.95
120 119 -0.27
140 141 -0.88
77 77 2.42
395 396 0.04
143 144 0.16
66 66 0.5
190 191 -0.65
304 304 1.66
58 58 2.58
325 326 0.25
51 50 -0.72
232 232 1.96
53 54 -0.99
333 333 1.53
216 217 -0.55
248 249 0.21
320 321 -0.8
365 364 0.16
339 340 0.87
312 312 0.5
342 342 1.34
17 16 0.16
94 93 -0.14
329 330 0.63
287 286 -0.94
394 394 0.85
271 270 0.9
263 263 1.76
55 56 -0.93
79 79 2.78
327 328 -0.97
192 191 0.65
114 115 0.85
34 35 0.67
135 135 2.42
30 30 2.85
184 185 -0.0
131 130 0.5
391 390 0.72
323 322 -0.15
15 16 0.3
327 326 0.88
22 21 -0.43
266 265 -0.05
223 223 2.03
72 72 2.48
381 380 -0.25
67 66 -0.28
172 171 -0.26
313 314 -0.42
378 378 0.95
309 309 1.38
218 217 0.39
289 290 -0.11
237 236 0.13
61 60 -0.01
183 183 2.23
170 170 2.04
245 245 1.77
297 298 0.57
162 162 2.04
64 63 -0.75
315 316 -0.42
307 306 0.6
177 176 -0.53
136 136 0.5
127 128 -0.14
354 355 0.94
363 363 1.34
259 258 0.26
243 243 1.93
345 345 1.08
72 73 0.94
59 58 0.94
262 262 1.71
206 205 0.02
296 295 -0.33
2 1 0.41
25 24 0.38
97 96 0.47
373 372 -0.25
297 297 0.5
126 126 2.23
43 44 -0.16
362 362 0.99
189 188 -0.06
155 156 -0.75
18 18 3.09
3 2 -0.51
57 57 0.5
331 331 1.47
57 57 2.91
383 383 1.15
391 391 1.21
29 29 2.68
102 102 2.45
97 98 -0.16
16 16 3.08
3 4 -0.58
128 128 2.47
305 306 0.97
31 30 0.4
364 364 0.5
67 68 -0.6
169 170 -0.66
45 44 -0.42
246 245 0.1
69 70 0.42
44 45 -0.42
216 216 2.0
231 232 -0.56
313 312 -0.68
265 264 -0.2
208 209 -0.15
308 307 0.12
57 56 0.52
24 24 2.72
202 203 0.71
385 385 1.0
199 198 0.95
316 315 -0.42
357 356 -0.09
189 189 2.01
142 142 2.34
318 319 -0.38
157 156 -0.93
66 66 -0.25
61 61 2.68
310 310 1.62
284 283 -0.63
90 90 2.69
57 58 0.16
347 346 0.06
331 332 0.33
387 388 -0.53
398 399 0.38
319 318 -0.38
328 328 1.45
86 85 -0.41
111 110 0.57
247 246 0.95
161 161 2.07
36 37 -0.67
285 285 1.66
318 318 1.5
30 29 0.81
326 326 1.39
181 180 0.48
205 204 0.96
29 30 0.81
166 165 -0.92
84 85 0.91
37 36 -0.67
163 164 0.26
342 343 0.95
132 133 0.47
249 249 1.76
290 289 -0.11
234 233 -0.52
202 201 0.63
390 390 1.1
119 118 0.72
174 173 -0.92
46 45 -0.83
379 380 0.77
235 234 0.45
323 324 0.99
35 35 2.98
374 375 -0.41
254 253 -0.6
305 304 -1.0
20 21 0.46
206 206 1.96
176 175 -0.37
271 271 0.5
135 134 0.76
135 136 -0.04
262 263 0.33
67 67 2.56
315 314 -0.23
368 367 0.06
206 207 0.97
7 7 2.8
268 268 1.66
193 192 0.59
10 11 -0.77
58 59 0.94
257 256 -0.03
186 186 2.1
283 283 1.43
398 398 0.82
261 262 0.76
38 38 2.69
360 360 1.33
228 229 0.82
254 255 -0.85
264 264 1.68
181 182 -0.48
113 113 2.42
326 327 0.88
181 181 2.13
138 137 0.86
299 300 -0.75
103 104 0.58
309 310 -0.56
89 89 2.47
163 163 2.16
185 185 2.14
4 4 3.04
327 327 1.19
48 48 2.76
172 173 -0.25
50 49 -0.87
84 84 2.63
31 31 2.73
244 245 0.2
49 50 -0.87
145 145 2.35
146 146 2.27
333 333 -0.25
172 172 2.26
65 66 -0.06
87 88 0.92
297 297 1.55
384 384 1.1
105 104 -0.5
76 75 0.05
213 212 0.31
37 37 2.88
35 34 0.67
94 95 0.06
76 77 0.29
184 184 2.13
160 159 -0.71
106 106 2.6
196 197 -0.93
126 125 -0.3
190 190 2.13
158 158 2.15
237 238 -0.11
382 382 1.22
399 399 0.84
99 100 -0.42
15 14 0.38
138 139 -0.35
208 208 2.12
381 381 1.16
390 389 -0.88
339 338 -0.46
117 117 2.34
157 158 0.89
123 124 -0.35
311 311 1.61
265 265 1.65
234 234 1.72
56 55 -0.93
290 291 -0.34
24 23 0.53
201 202 0.63
171 171 2.08
328 327 -0.97
355 355 1.15
226 225 0.31
241 242 0.54
292 292 1.53
358 357 0.39
273 274 0.79
79 78 0.49
100 100 2.62
379 379 -0.25
291 292 -0.61
238 237 -0.11
10 10 2.9
16 15 0.3
273 272 -0.68
125 124 -0.77
92 93 0.21
25 25 0.5
95 96 -0.46
160 161 -0.84
304 303 -0.7
13 12 0.24
96 95 -0.46
116 117 0.31
10 9 0.8
177 177 -0.25
65 64 0.45
325 325 1.43
46 46 2.61
54 53 -0.99
142 141 0.17
322 323 -0.15
265 266 -0.05
269 269 1.82
80 81 -0.41
397 396 0.77
34 33 -0.15
134 133 0.12
261 260 -0.06
394 393 -0.62
278 277 0.43
233 233 1.7
209 208 -0.15
312 311 -0.56
340 340 1.45
42 42 2.68
353 353 1.32
302 301 -0.45
186 187 0.47
139 140 -0.66
106 105 0.19
63 63 2.67
69 68 -0.78
79 80 0.96
387 386 0.0
182 183 -0.42
229 230 0.94
100 99 -0.42
258 258 1.83
52 53 -0.3
299 298 0.35
99 99 2.41
312 312 -0.25
102 101 0.78
240 241 0.84
380 379 0.77
314 313 -0.42
226 226 1.7
371 372 0.84
343 344 0.97
230 230 1.9
395 395 0.98
161 162 0.16
148 147 0.06
302 303 0.33
73 72 0.94
361 362 0.52
372 371 0.84
154 154 2.34
317 318 -0.33
361 360 0.06
174 174 1.99
389 388 -0.48
98 98 2.36
363 364 -0.77
8 9 -0.47
309 308 0.88
26 25 0.9
257 258 -0.02
104 105 -0.5
197 196 -0.93
377 376 0.74
78 77 0.23
53 53 2.92
88 88 2.7
346 345 -0.46
259 259 1.89
195 194 -0.49
60 61 -0.01
179 179 2.16
381 382 0.91
151 151 2.43
360 359 0.09
85 86 -0.41
236 235 -0.6
250 249 -0.25
262 262 -0.25
129 130 -0.41
163 162 0.93
161 160 -0.84
194 193 -0.56
375 375 1.21
256 257 -0.03
105 106 0.19
1 2 0.41
303 303 1.65
269 270 0.47
357 357 1.41
266 266 1.79
386 386 1.0
81 80 -0.41
213 213 1.84
241 240 0.84
177 177 0.5
298 299 0.35
243 242 -0.23
170 169 -0.66
133 134 0.12
220 221 0.39
271 271 1.69
87 86 -0.61
227 228 0.77
351 350 0.39
36 36 2.78
28 27 -0.7
148 148 2.18
128 129 -0.8
54 55 -0.58
211 211 2.01
118 119 0.72
46 47 0.04
272 273 -0.68
337 338 -0.18
232 231 -0.56
75 75 2.52
279 280 -0.62
281 280 0.3
270 269 0.47
18 19 -0.02
375 374 -0.41
336 336 -0.25
333 334 0.74
33 32 -0.31
313 313 1.29
385 386 -0.47
268 269 0.39
353 352 -0.45
375 376 0.59
129 128 -0.8
58 57 0.16
239 240 0.19
85 85 2.69
121 120 0.63
104 104 2.58
341 340 0.02
281 281 1.65
208 207 0.96
75 74 -0.6
81 82 0.95
85 84 0.91
351 352 0.52
182 181 -0.48
217 218 0.39
17 17 2.77
370 371 -0.33
69 69 2.75
158 157 0.89
351 351 1.33
60 59 -0.83
359 358 0.77
23 22 0.76
126 127 -0.49
348 348 1.18
11 11 2.85
389 390 -0.88
376 376 1.15
277 277 1.64
377 378 0.49
48 47 0.62
25 25 -0.25
250 251 0.16
63 62 0.16
180 179 0.57
341 341 1.4
316 317 -0.12
136 137 0.87
80 79 0.96
356 356 1.07
342 341 -0.67
367 367 1.24
274 274 1.57
26 27 0.01
20 20 2.93
291 290 -0.34
287 287 1.5
140 139 -0.66
137 138 0.86
122 121 0.2
334 334 1.5
162 163 0.93
50 50 -0.25
22 23 0.76
117 118 -0.92
107 107 2.58
300 301 -0.64
141 140 -0.88
219 219 1.95
165 165 2.37
92 91 0.46
371 370 -0.33
141 142 0.17
372 373 -0.25
207 207 2.05
155 155 2.28
38 39 0.53
227 226 -0.31
338 339 -0.46
270 271 0.9
195 196 -0.61
97 97 2.42
340 340 0.5
168 169 0.3
271 272 -0.11
353 354 0.34
183 184 -0.11
286 286 1.68
241 241 1.75
370 370 0.97
2 2 2.82
110 110 2.62
393 392 0.46
41 41 2.66
101 101 2.41
59 59 2.68
133 132 0.47
47 47 2.71
347 348 0.61
232 233 0.22
13 14 0.32
73 73 2.74
35 36 -0.65
240 240 1.94
146 147 -0.27
221 221 1.98
253 254 -0.6
382 383 0.61
191 192 0.65
292 293 0.14
175 175 2.28
220 219 -0.19
39 39 2.73
312 313 -0.68
122 122 2.32
316 316 1.25
204 204 1.78
203 202 0.71
1 0 0.92
137 137 2.51
230 231 0.23
242 242 1.64
189 190 0.09
76 76 2.72
169 169 2.15
132 131 -0.9
347 347 1.31
263 264 0.03
368 369 0.38
383 384 0.61
199 200 0.48
49 49 2.95
339 339 1.5
256 255 -0.23
310 309 -0.56
393 393 1.14
113 112 -0.83
168 167 -0.28
165 164 -0.78
200 201 0.28
70 69 0.42
23 23 2.74
115 114 0.85
146 146 0.5
280 281 0.3
14 15 0.38
364 364 -0.25
119 119 2.47
43 42 -0.18
336 337 -0.62
376 377 0.74
191 191 1.9
244 243 0.33
276 277 0.82
391 392 -0.28
215 216 -0.02
130 130 2.22
244 244 1.76
325 324 -0.92
214 215 -0.94
322 322 1.45
168 168 2.34
52 51 0.15
15 15 2.92
119 120 -0.27
335 336 0.26
247 247 1.65
212 213 0.31
283 284 -0.63
386 385 -0.47
25 26 0.9
389 389 1.05
267 267 1.51
109 110 0.99
345 346 -0.46
328 328 0.5
346 347 0.06
55 55 2.88
369 368 0.38
311 310 0.18
225 226 0.31
236 237 0.13
86 87 -0.61
125 125 2.46
45 45 2.61
338 337 -0.18
236 236 1.9
284 285 0.14
113 114 0.74
74 75 -0.6
108 109 0.31
63 64 -0.75
180 181 0.48
263 262 0.33
159 159 2.25
212 211 -0.31
14 14 2.87
42 41 -0.13
319 319 1.6
320 320 1.43
150 151 -0.0
27 26 0.01
89 90 0.23
156 157 -0.93
127 127 2.32
371 371 1.08
386 387 0.0
139 139 2.27
7 6 0.66
344 344 1.33
274 275 0.06
178 177 -0.27
143 142 -0.17
148 149 0.36
136 136 2.35
9 9 2.92
70 70 2.69
139 138 -0.35
103 103 2.67
194 194 2.08
118 117 -0.92
383 382 0.61
379 378 -0.23
334 335 0.02
261 261 1.8
350 349 0.2
170 171 -0.27
53 52 -0.3
335 335 1.24
143 143 2.46
324 324 1.46
12 11 0.98
340 340 -0.25
71 72 -0.14
267 266 -0.68
228 227 0.77
190 189 0.09
58 58 -0.25
43 43 2.76
39 40 -0.97
4 5 -0.08
30 31 0.4
260 261 -0.06
71 70 -0.95
363 362 -0.42
27 27 2.74
159 158 0.4
269 268 0.39
110 111 0.57
287 288 -0.76
137 136 0.87
191 190 -0.65
355 354 0.94
207 206 0.97
215 214 -0.94
281 282 -0.42
134 134 2.26
102 103 -0.28
293 292 0.14
303 304 -0.7
93 92 0.21
178 179 -0.4
352 351 0.52
112 112 2.51
28 28 2.87
203 204 0.82
212 212 1.98
61 62 -0.69
128 127 -0.14
205 206 0.02
267 268 0.85
112 111 0.22
145 144 0.85
11 10 -0.77
234 235 0.45
198 199 0.95
218 219 0.04
217 217 1.87
58 58 0.5
264 265 -0.2
321 320 -0.8
370 369 0.25
89 88 -0.38
307 308 0.12
88 89 -0.38
324 323 0.99
366 365 0.96
5 4 -0.08
341 342 -0.67
28 29 0.02
297 297 -0.25
384 383 0.61
388 389 -0.48
222 223 0.31
282 282 1.46
125 126 -0.3
194 195 -0.49
49 48 0.42
25 25 2.96
64 65 0.45
188 188 2.04
295 295 1.5
82 82 2.54
308 308 1.6
242 243 -0.23
93 93 2.48
74 73 0.01
310 311 0.18
399 398 0.38
107 108 0.59
20 19 0.89
284 284 1.57
50 50 0.5
209 209 1.81
260 260 1.69
393 394 -0.62
122 123 -0.41
378 379 -0.23
314 314 1.6
176 177 -0.53
120 121 0.63
68 67 -0.6
95 94 0.06
99 98 0.66
147 148 0.06
279 278 -0.12
150 149 -0.74
12 12 2.77
82 83 0.88
19 20 0.89
203 203 1.95
275 274 0.06
124 124 2.39
200 199 0.48
179 178 -0.4
392 391 -0.28
307 307 1.47
106 107 -0.26
332 333 -0.83
207 208 0.96
215 215 1.75
197 197 2.1
59 60 -0.83
140 140 2.4
201 200 0.28
262 262 0.5
394 395 0.34
358 358 1.31
147 147 2.4
74 74 2.71
6 7 0.66
398 397 -0.48
384 385 -0.22
392 393 0.46
365 365 1.25
51 52 0.15
180 180 2.21
50 50 2.56
169 168 0.3
0 0 2.89
306 306 1.42
322 321 0.24
196 195 -0.61
210 210 2.03
286 287 -0.94
222 222 2.01
259 260 0.9
233 232 0.22
268 267 0.85
50 51 -0.72
349 349 1.41
331 330 0.77
333 332 -0.83
257 257 1.58
334 333 0.74
238 238 2.01
285 286 -0.12
214 213 0.39
94 94 2.53
78 78 2.77
278 279 -0.12
179 180 0.57
392 392 0.91
296 296 1.53
78 79 0.49
33 33 2.74
211 212 -0.31
300 300 1.33
336 336 0.5
48 49 0.42
42 43 -0.18
164 165 -0.78
159 160 -0.71
366 366 1.36
317 316 -0.12
210 209 -0.71
344 345 -0.39
251 250 0.16
185 184 -0.0
55 54 -0.58
146 146 -0.25
377 377 1.11
34 34 2.78
196 196 1.87
177 177 2.06
378 377 0.49
21 21 3.05
397 397 -0.25
337 337 1.16
301 302 -0.45
124 125 -0.77
91 92 0.46
324 325 -0.92
54 54 2.86
72 71 -0.14
373 373 1.16
156 155 -0.75
131 132 -0.9
22 22 2.83
292 291 -0.61
6 5 -0.01
1 1 2.85
40 41 -0.32
279 279 1.69
188 189 -0.06
221 220 0.39
210 211 0.9
160 160 2.28
200 200 2.03
305 305 1.63
37 38 0.95
328 328 -0.25
361 361 1.38
131 131 2.19
225 225 1.8
153 154 0.05
51 51 2.7
47 48 0.62
293 293 1.38
184 183 -0.11
91 91 2.72
280 280 1.62
374 374 1.11
205 205 1.81
229 228 0.82
320 319 0.82
136 136 -0.25
245 246 0.1
38 37 0.95
155 154 0.65
276 275 0.21
251 251 1.79
319 320 0.82
299 299 1.47
16 17 0.16
6 6 2.85
276 276 1.53
109 109 2.57
41 42 -0.13
390 391 0.72
93 94 -0.14
187 187 2.01
240 239 0.19
```

```expected hidden
lambda 4.248840
-0.000002 -0.000002 -0.000005 0.000011 -0.000017
```
:::
