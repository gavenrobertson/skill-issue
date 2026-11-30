---
title: Data-Parallel Loops and Deterministic Reductions
summary: Split numeric loops across threads, avoid false sharing, and discover why a parallel floating-point sum changes with the thread count, and how a fixed partition and a fixed combination order make it reproducible.
---

The Concurrency in Depth module covered threads, chunking and data races in general. This module applies
them to numerical kernels, where there's a twist that general-purpose code rarely meets: **the answer of a
parallel floating-point computation can depend on how you split the work**.

## Data parallelism

Most numeric kernels apply the same operation to many independent elements: scale a vector, evaluate a
function on a grid, compute the force on each particle. That's **data parallelism**: split the index range
into chunks and give each thread one.

```cpp
// chunk t of k over [0, n): sizes differ by at most one, larger chunks first
std::pair<std::size_t, std::size_t> chunk(std::size_t n, std::size_t k, std::size_t t) {
    const std::size_t base = n / k, extra = n % k;
    const std::size_t begin = t * base + std::min(t, extra);
    return {begin, begin + base + (t < extra ? 1 : 0)};
}
```

A **map** (each output depends on one input) parallelizes perfectly: each thread writes its own range of
the output, there's nothing to share, and the result is identical for any number of threads. A
**reduction** (sum, max, dot product) is different: every thread computes a **partial** result for its
chunk, and the partials are combined at the end.

```cpp run
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <thread>
#include <utility>
#include <vector>

std::pair<std::size_t, std::size_t> chunk(std::size_t n, std::size_t k, std::size_t t) {
    const std::size_t base = n / k, extra = n % k;
    const std::size_t begin = t * base + std::min(t, extra);
    return {begin, begin + base + (t < extra ? 1 : 0)};
}

double parallel_sum(const std::vector<double>& x, std::size_t threads) {
    std::vector<double> partial(threads, 0.0);
    {
        std::vector<std::jthread> pool;
        for (std::size_t t = 0; t < threads; ++t)
            pool.emplace_back([&, t] {
                const auto [begin, end] = chunk(x.size(), threads, t);
                double local = 0;                       // accumulate in a register...
                for (std::size_t i = begin; i < end; ++i) local += x[i];
                partial[t] = local;                     // ...and write the shared slot once
            });
    }                                                   // jthreads join here
    double total = 0;
    for (double p : partial) total += p;                // combine in thread order
    return total;
}

int main() {
    std::vector<double> x(1'000'000);
    for (std::size_t i = 0; i < x.size(); ++i) x[i] = 1.0 / static_cast<double>(i + 1);   // harmonic series
    std::cout.precision(17);
    for (std::size_t t = 1; t <= 4; ++t) std::cout << t << " threads: " << parallel_sum(x, t) << '\n';
}
```

```output
1 threads: 14.392726722864989
2 threads: 14.392726722865813
3 threads: 14.392726722865703
4 threads: 14.39272672286587
```

Run it as often as you like: each line is always the same, because each thread count gives a fixed
partition and the partials are combined in a fixed order. But the lines **differ from each other** in the
last digits. Floating-point addition isn't associative, and every thread count adds the numbers in a
different grouping. Nothing is wrong; it's just that "the sum" isn't a single well-defined `double` unless
you also specify the order.

That matters in practice: a simulation that gives different results on 4 and on 8 cores is hard to debug,
can't be regression-tested bit for bit, and in chaotic systems (weather, N-body) the tiny differences grow
until the runs disagree completely.

> **Note:** Integer reductions don't have this problem: integer addition (including wrap-around of
> unsigned types) **is** associative, so any partition gives the same result. Many reproducibility
> techniques are about turning floating-point sums into integer sums (lesson 5).

## Making the reduction reproducible

The partition must not depend on the number of threads. Split the data into **fixed chunks** (say 4096
elements, a size chosen once and for all), compute each chunk's sum **left to right**, and combine the chunk
sums **in chunk order** (or with a fixed tree). Threads only decide **who** computes which chunk, not
**what** is computed:

```cpp
constexpr std::size_t CHUNK = 4096;
const std::size_t chunks = (n + CHUNK - 1) / CHUNK;
std::vector<double> chunk_sum(chunks);
// thread t handles chunks t, t + T, t + 2T, ...   (any assignment works)
for (std::size_t c = t; c < chunks; c += T) {
    double s = 0;
    for (std::size_t i = c * CHUNK; i < std::min(n, (c + 1) * CHUNK); ++i) s += x[i];
    chunk_sum[c] = s;
}
// after joining: total = chunk_sum[0] + chunk_sum[1] + ... in this order
```

Now the result is bit-identical for 1, 2, 7 or 64 threads, and on any machine with IEEE arithmetic.
It's generally **not** identical to the plain sequential loop (that's just yet another order), and that's
fine: what you want is one well-defined answer.

Choosing the chunk size:

- big enough that a chunk's work dwarfs the overhead of scheduling it (thousands of elements),
- small enough that there are many more chunks than threads, so the load balances,
- fixed: it's part of the definition of your result, like the seed of a random number generator.

## False sharing

In the first example each thread accumulates into a **local** variable and writes `partial[t]` once.
Writing `partial[t] += x[i]` in the loop instead would be correct (each thread has its own element), but
slow: `partial[0]` and `partial[1]` sit in the same 64-byte cache line, so every write by one core
invalidates that line in the other cores' caches. This **false sharing** can make the parallel loop slower
than the sequential one. Remedies: accumulate locally (best), or pad each slot to its own cache line:

```cpp
struct alignas(64) Padded { double value; };            // one cache line per slot
std::vector<Padded> partial(threads);
```

(`std::hardware_destructive_interference_size` from `<new>` gives the line size portably, but GCC warns
that its value may change between compiler versions when it's used in a header.)

:::quiz
A parallel sum of `double` values with `T` threads and a block partition gives slightly different results
for `T = 2` and `T = 3`. What's the most likely cause?

- [ ] A data race.
- [x] The two partitions add the numbers in a different grouping, and floating-point addition isn't associative.
- [ ] The threads run in a different order each time.
- [ ] `double` isn't thread-safe.

If the result were also different between two runs with the **same** `T`, a race (or an unordered
combination step) would be the suspect. Reproducible-per-`T` but different-across-`T` is the signature of
partition-dependent rounding.
:::

:::quiz
Which change makes a parallel floating-point sum give the same bits for every thread count?

- [ ] Use `std::atomic<double>` and add every element to it.
- [ ] Sort the partial sums before adding them.
- [x] Split the data into chunks of a fixed size, sum each chunk in order, and add the chunk sums in chunk order.
- [ ] Use more threads.

Atomic additions happen in whatever order the threads arrive, so they're non-deterministic (and slow). Sorting
the partials doesn't help when the partials themselves depend on the partition. Fixed chunks make the whole
computation independent of the thread count.
:::

:::exercise Parallel integer sum {easy}
Sum `n` integers with `T` threads using the block partition from the lesson (chunk sizes differ by at most
one, larger chunks first). Each thread computes its partial sum into a local variable and stores it once.

**Input:** `T n` (`1 <= T <= 8`, `0 <= n <= 10^6`), then `n` integers (`|x| <= 10^9`).
**Output:** one line per thread `thread t: [begin, end) sum s`, then `total S`.

```cpp starter
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::size_t threads, n;
    std::cin >> threads >> n;
    std::vector<long long> x(n);
    for (auto& v : x) std::cin >> v;
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::size_t threads, n;
    std::cin >> threads >> n;
    std::vector<long long> x(n);
    for (auto& v : x) std::cin >> v;
    std::vector<long long> partial(threads, 0);
    std::vector<std::size_t> begin(threads), end(threads);
    const std::size_t base = n / threads, extra = n % threads;
    for (std::size_t t = 0; t < threads; ++t) {
        begin[t] = t * base + std::min(t, extra);
        end[t] = begin[t] + base + (t < extra ? 1 : 0);
    }
    {
        std::vector<std::jthread> pool;
        for (std::size_t t = 0; t < threads; ++t)
            pool.emplace_back([&, t] {
                long long local = 0;
                for (std::size_t i = begin[t]; i < end[t]; ++i) local += x[i];
                partial[t] = local;
            });
    }
    long long total = 0;
    for (std::size_t t = 0; t < threads; ++t) {
        std::cout << "thread " << t << ": [" << begin[t] << ", " << end[t] << ") sum " << partial[t] << '\n';
        total += partial[t];
    }
    std::cout << "total " << total << '\n';
}
```

```hint
Compute all ranges before starting the threads, so printing them later is trivial. Join (or let
`std::jthread` join) **before** reading `partial`.
```

```hint
Capture `t` by value in the lambda (`[&, t]`): capturing the loop variable by reference is a data race and
usually gives every thread the same, wrong `t`.
```

```stdin
3 10
1 2 3 4 5 6 7 8 9 10
```

```expected
thread 0: [0, 4) sum 10
thread 1: [4, 7) sum 18
thread 2: [7, 10) sum 27
total 55
```

```stdin
4 2
-5 7
```

```expected
thread 0: [0, 1) sum -5
thread 1: [1, 2) sum 7
thread 2: [2, 2) sum 0
thread 3: [2, 2) sum 0
total 2
```

```stdin
1 0
```

```expected hidden
thread 0: [0, 0) sum 0
total 0
```

```stdin
8 9
1000000000 1000000000 1000000000 1000000000 1000000000 1000000000 1000000000 1000000000 -1
```

```expected hidden
thread 0: [0, 2) sum 2000000000
thread 1: [2, 3) sum 1000000000
thread 2: [3, 4) sum 1000000000
thread 3: [4, 5) sum 1000000000
thread 4: [5, 6) sum 1000000000
thread 5: [6, 7) sum 1000000000
thread 6: [7, 8) sum 1000000000
thread 7: [8, 9) sum -1
total 7999999999
```

```checks
must std::(j)?thread :: Use std::thread or std::jthread.
```
:::

:::exercise Reproducible parallel sum {medium}
Sum `n` pseudo-random doubles so that the result is **bit-identical for every thread count**.

Generate the data first, sequentially, with the course PRNG: `x[i] = uniform01() - 0.5` for `i = 0 .. n-1`.
Then split the indices into chunks of exactly `C = 1000` elements (the last chunk may be shorter). Chunk `c`
is assigned to thread `c % T`; each chunk is summed left to right starting from `0.0`. After joining, add the
chunk sums in chunk order, starting from `0.0`. Also compute the plain sequential sum (left to right over all
elements) for comparison.

**Input:** `seed n T` (`1 <= n <= 2 * 10^6`, `1 <= T <= 8`).
**Output:** `chunked S1` and `sequential S2`, printed with `std::setprecision(17)` (default float format).
Because the order of every addition is specified, `S1` is determined to the last bit, independently of `T`.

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
    std::uint64_t seed;
    std::size_t n, threads;
    std::cin >> seed >> n >> threads;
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
    std::vector<double> x(n);
    for (auto& v : x) v = rng.uniform01() - 0.5;

    constexpr std::size_t C = 1000;
    const std::size_t chunks = (n + C - 1) / C;
    std::vector<double> chunk_sum(chunks, 0.0);
    {
        std::vector<std::jthread> pool;
        for (std::size_t t = 0; t < threads; ++t)
            pool.emplace_back([&, t] {
                for (std::size_t c = t; c < chunks; c += threads) {
                    double s = 0.0;
                    for (std::size_t i = c * C; i < std::min(n, (c + 1) * C); ++i) s += x[i];
                    chunk_sum[c] = s;
                }
            });
    }
    double chunked = 0.0;
    for (double s : chunk_sum) chunked += s;
    double sequential = 0.0;
    for (double v : x) sequential += v;
    std::cout << std::setprecision(17) << "chunked " << chunked << "\nsequential " << sequential << '\n';
}
```

```hint
Each thread loops over its chunks `c = t, t + T, t + 2T, ...` and writes `chunk_sum[c]`: different threads
write different elements, so there's no race, and no locks are needed.
```

```hint
Don't combine the chunk sums inside the threads (for example into a shared total): the order of those
additions would depend on scheduling. Combine after joining, in chunk order.
```

```stdin
1 10000 1
```

```expected
chunked -22.609183510921774
sequential -22.609183510921866
```

```stdin
1 10000 7
```

```expected
chunked -22.609183510921774
sequential -22.609183510921866
```

```stdin
2024 1000000 3
```

```expected hidden
chunked -417.52943570281252
sequential -417.52943570282565
```

```stdin
2024 1000000 8
```

```expected hidden
chunked -417.52943570281252
sequential -417.52943570282565
```

```stdin
5 999 4
```

```expected hidden
chunked -5.3676761726973945
sequential -5.3676761726973945
```

```checks
must std::(j)?thread :: Use threads for the chunk sums.
```
:::

:::exercise Parallel histogram {medium}
Build a histogram of `n` pseudo-random values in parallel without any locks. Generate the values first,
sequentially: `v[i] = bounded(B)` with the course PRNG. Then split the indices with the block partition into
`T` ranges; each thread counts its range into its **own** local histogram, and after joining the local
histograms are added together.

**Input:** `seed n B T` (`1 <= n <= 2 * 10^6`, `1 <= B <= 1000`, `1 <= T <= 8`).
**Output:** the `B` counts on one line, separated by spaces, then `max bin j count c` for the fullest bin
(the smallest `j` on ties).

```cpp starter
#include <bit>
#include <cstdint>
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
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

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
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

int main() {
    std::uint64_t seed;
    std::size_t n, bins, threads;
    std::cin >> seed >> n >> bins >> threads;
    Rng rng(seed);
    std::vector<std::uint32_t> v(n);
    for (auto& x : v) x = static_cast<std::uint32_t>(rng.bounded(bins));

    std::vector<std::vector<long long>> local(threads, std::vector<long long>(bins, 0));
    {
        std::vector<std::jthread> pool;
        const std::size_t base = n / threads, extra = n % threads;
        for (std::size_t t = 0; t < threads; ++t)
            pool.emplace_back([&, t] {
                const std::size_t begin = t * base + std::min(t, extra);
                const std::size_t end = begin + base + (t < extra ? 1 : 0);
                auto& h = local[t];                     // this thread's own histogram
                for (std::size_t i = begin; i < end; ++i) ++h[v[i]];
            });
    }
    std::vector<long long> total(bins, 0);
    for (const auto& h : local)
        for (std::size_t b = 0; b < bins; ++b) total[b] += h[b];
    std::size_t best = 0;
    for (std::size_t b = 0; b < bins; ++b) {
        std::cout << (b ? " " : "") << total[b];
        if (total[b] > total[best]) best = b;
    }
    std::cout << "\nmax bin " << best << " count " << total[best] << '\n';
}
```

```hint
Incrementing a shared histogram from several threads is a data race (and `++` on a shared `std::atomic`
would be correct but slow). Give each thread its own `std::vector<long long>` and merge after joining.
```

```hint
Integer counts are associative, so the merged result is the same for every `T`, without any special care.
```

```stdin
1 20 4 3
```

```expected
5 3 7 5
max bin 2 count 7
```

```stdin
7 1 1 8
```

```expected
1
max bin 0 count 1
```

```stdin
2024 2000000 10 8
```

```expected hidden
200406 200348 199414 200039 200817 199739 199820 199993 199303 200121
max bin 4 count 200817
```

```stdin
2024 2000000 10 1
```

```expected hidden
200406 200348 199414 200039 200817 199739 199820 199993 199303 200121
max bin 4 count 200817
```

```checks
must std::(j)?thread :: Count in parallel with threads.
```
:::
