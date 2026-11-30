---
title: Speedup, Amdahl's Law and Reproducibility
summary: Measure parallel speedup honestly, predict its limits with Amdahl's and Gustafson's laws, diagnose scaling with the Karp-Flatt metric, and make floating-point results independent of the thread count, up to exact integer accumulation.
---

## Measuring speedup

The **speedup** on `p` threads is `S(p) = T(1) / T(p)`, where `T` is the **wall-clock** time of the same
problem, and the **efficiency** is `E(p) = S(p) / p` (1.0 is perfect). Measuring it well takes some care
(the Performance Engineering module has the general rules):

- Time with `std::chrono::steady_clock`, around the parallel region **including** thread creation and joining:
  that overhead is part of the cost.
- Repeat and take the median or minimum; discard a warm-up run (page faults, cold caches, CPU frequency ramp).
- Compare against the best **sequential** program, not the parallel program run with one thread; otherwise
  parallel overheads inflate the speedup.
- Know your machine: "8 threads" on 4 cores with hyper-threading is not 8 cores, laptops throttle under load,
  and **memory bandwidth** is shared. A memory-bound kernel (vector add, SpMV, the explicit heat stencil)
  often stops scaling at 2 to 4 threads, while a compute-bound one (dense matmul, N-body) scales nearly linearly.

```cpp run
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstddef>
#include <iostream>
#include <thread>
#include <vector>

// A compute-bound kernel: lots of arithmetic per byte of memory.
double work(std::size_t begin, std::size_t end) {
    double s = 0;
    for (std::size_t i = begin; i < end; ++i) s += std::sqrt(static_cast<double>(i)) * 1e-6;
    return s;
}

int main() {
    const std::size_t n = 40'000'000;
    const unsigned hw = std::max(1u, std::thread::hardware_concurrency());
    double t1 = 0;
    for (unsigned threads : {1u, 2u, 4u}) {
        if (threads > hw) break;
        const auto start = std::chrono::steady_clock::now();
        std::vector<double> partial(threads);
        {
            std::vector<std::jthread> pool;
            for (unsigned t = 0; t < threads; ++t)
                pool.emplace_back([&, t] { partial[t] = work(n * t / threads, n * (t + 1) / threads); });
        }
        const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();
        if (threads == 1) t1 = ms;
        std::cout << threads << " threads: " << ms << " ms, speedup " << t1 / ms << '\n';
    }
}
```

Sample output (4-core machine):

```
1 threads: 61.8 ms, speedup 1
2 threads: 31.6 ms, speedup 1.96
4 threads: 16.4 ms, speedup 3.77
```

## Amdahl's law

If a fraction `f` of the sequential running time can be parallelized perfectly and the rest `1 - f` can't,
then on `p` processors

```
S(p) = 1 / ((1 - f) + f / p)         and         S(infinity) = 1 / (1 - f)
```

With `f = 0.95` the speedup can never exceed 20, no matter how many cores you add; with 16 cores it's 9.1
(efficiency 57%). The sequential part (reading input, a serial combination step, a single-threaded solver
phase) dominates quickly. **Amdahl's law is about strong scaling**: a fixed problem size on more processors.

## Gustafson's law

In practice, people use bigger machines to solve **bigger** problems. If the parallel part grows with the
machine while the serial part stays fixed, and `s` is the serial fraction of the time **on the parallel
machine**, the scaled speedup is

```
S(p) = s + (1 - s) * p        (weak scaling)
```

which grows without bound. Both laws are right; they answer different questions: "how much faster is this
job?" versus "how much bigger a job can I run in the same time?"

## The Karp-Flatt metric

Given a measured speedup `S` on `p > 1` processors, the **experimentally determined serial fraction** is

```
e = (1/S - 1/p) / (1 - 1/p)
```

It's what `1 - f` would have to be for Amdahl's law to produce the measured speedup. If `e` stays constant as
`p` grows, the limit is a genuine sequential part; if `e` **grows** with `p`, overheads that grow with the
number of threads (synchronization, load imbalance, memory contention) are the problem.

## Reproducibility across thread counts: the toolbox

Lesson 1 made reductions reproducible with **fixed chunks and a fixed combination order**. That's the most
common technique, but there are others, with different trade-offs:

| Technique | Same result for any thread count? | Same as sequential? | Cost |
| --- | --- | --- | --- |
| block partition by thread count | no | no | cheapest |
| fixed chunks, combine in chunk order | yes | no | as cheap; chunk size is part of the spec |
| fixed chunks, fixed pairwise tree | yes | no | also more accurate (error `O(log n)`) |
| Kahan / compensated sums per chunk | only with fixed chunks | no | ~4x the flops; more accurate, still order-dependent |
| exact accumulation (integers, fixed point, superaccumulators) | yes | yes (it's exact) | conversion cost; range limits |

**Exact accumulation** sidesteps rounding altogether: if every value is converted to an integer (for example
fixed point: `llround(x * 2^k)` for a suitable scale), integer addition is associative, so any partition, any
order and any thread count produce the same exact sum. With values whose magnitude and precision are known
(money in cents, coordinates in micrometers), fixed point is simple and fast. For arbitrary doubles,
**superaccumulators** (a long integer covering the whole exponent range, ~4200 bits) and libraries like
ReproBLAS give an exact or correctly rounded result.

:::quiz
A program spends 10% of its sequential time in a part that can't be parallelized. What's the best speedup it
can reach on 64 cores, according to Amdahl's law?

- [ ] 64
- [ ] 10
- [x] about 8.8
- [ ] about 6.4

`S = 1 / (0.1 + 0.9 / 64) = 1 / 0.1140625 ≈ 8.77`, and even infinitely many cores can't get past `1 / 0.1 = 10`.
:::

:::quiz
The Karp-Flatt metric of a code is 0.02 on 4 threads, 0.05 on 8 threads and 0.11 on 16 threads. What does that suggest?

- [ ] A fixed serial section of about 2% limits it.
- [x] Overheads that grow with the thread count (synchronization, contention, imbalance) limit it.
- [ ] It scales perfectly.

A constant `e` would point to a fixed sequential part. An `e` that grows with `p` means each added thread adds
cost, so look at locks, barriers, false sharing and memory bandwidth.
:::

:::exercise Amdahl's law {easy}
For a parallel fraction `f` and a list of processor counts, print the speedup predicted by Amdahl's law and
the resulting efficiency, and the asymptotic limit `1 / (1 - f)`.

**Input:** `f k` (`0 <= f < 1`), then `k` processor counts.
**Output:** for each `p`, a line `p=P speedup S efficiency E` (3 digits after the decimal point), then
`limit L` (3 digits).

```cpp starter
#include <iomanip>
#include <iostream>

int main() {
    double f;
    int k;
    std::cin >> f >> k;
}
```

```cpp solution
#include <iomanip>
#include <iostream>

int main() {
    double f;
    int k;
    std::cin >> f >> k;
    std::cout << std::fixed << std::setprecision(3);
    for (int i = 0; i < k; ++i) {
        int p;
        std::cin >> p;
        const double s = 1.0 / ((1.0 - f) + f / p);
        std::cout << "p=" << p << " speedup " << s << " efficiency " << s / p << '\n';
    }
    std::cout << "limit " << 1.0 / (1.0 - f) << '\n';
}
```

```hint
`S = 1 / ((1 - f) + f / p)` and `E = S / p`. Watch out for integer division if `p` is an `int`: `f / p` is
fine because `f` is a `double`.
```

```stdin
0.95 4
1 4 16 1024
```

```expected
p=1 speedup 1.000 efficiency 1.000
p=4 speedup 3.478 efficiency 0.870
p=16 speedup 9.143 efficiency 0.571
p=1024 speedup 19.636 efficiency 0.019
limit 20.000
```

```stdin
0 2
1 8
```

```expected
p=1 speedup 1.000 efficiency 1.000
p=8 speedup 1.000 efficiency 0.125
limit 1.000
```

```stdin
0.6 3
2 3 7
```

```expected hidden
p=2 speedup 1.429 efficiency 0.714
p=3 speedup 1.667 efficiency 0.556
p=7 speedup 2.059 efficiency 0.294
limit 2.500
```
:::

:::exercise Diagnose scaling with Karp-Flatt {medium}
Given measured wall-clock times, compute for each processor count `p > 1` the speedup `S = T(1) / T(p)`, the
efficiency `S / p` and the Karp-Flatt metric `e = (1/S - 1/p) / (1 - 1/p)`. Then classify the scaling: if the
largest `e` minus the smallest `e` is at most `0.01`, print `serial-limited` (the serial fraction is constant),
otherwise `overhead-limited`. The input contains the time for `p = 1` and at least one `p > 1`.

**Input:** `k`, then `k` lines `p T` with increasing `p`, the first one `p = 1`.
**Output:** for each `p > 1`, `p=P speedup S efficiency E karp-flatt e` (`S` and `E` with 3 digits, `e` with 4
digits after the decimal point), then the classification. (The test data keeps every value well away from
rounding ties and from the `0.01` boundary.)

```cpp starter
#include <iomanip>
#include <iostream>

int main() {
    int k;
    std::cin >> k;
}
```

```cpp solution
#include <algorithm>
#include <iomanip>
#include <iostream>

int main() {
    int k;
    std::cin >> k;
    int p1;
    double t1;
    std::cin >> p1 >> t1;
    double lo = 1e300, hi = -1e300;
    std::cout << std::fixed;
    for (int i = 1; i < k; ++i) {
        int p;
        double t;
        std::cin >> p >> t;
        const double s = t1 / t;
        const double e = (1.0 / s - 1.0 / p) / (1.0 - 1.0 / p);
        lo = std::min(lo, e);
        hi = std::max(hi, e);
        std::cout << "p=" << p << std::setprecision(3) << " speedup " << s << " efficiency " << s / p
                  << std::setprecision(4) << " karp-flatt " << e << '\n';
    }
    std::cout << (hi - lo <= 0.01 ? "serial-limited" : "overhead-limited") << '\n';
}
```

```hint
Compute `e` with `double` divisions: `1.0 / p`, not `1 / p`, which is `0` for every `p > 1`.
```

```stdin
4
1 100
2 52.5
4 28.75
8 16.875
```

```expected
p=2 speedup 1.905 efficiency 0.952 karp-flatt 0.0500
p=4 speedup 3.478 efficiency 0.870 karp-flatt 0.0500
p=8 speedup 5.926 efficiency 0.741 karp-flatt 0.0500
serial-limited
```

```stdin
4
1 120
4 36
8 25
16 21
```

```expected
p=4 speedup 3.333 efficiency 0.833 karp-flatt 0.0667
p=8 speedup 4.800 efficiency 0.600 karp-flatt 0.0952
p=16 speedup 5.714 efficiency 0.357 karp-flatt 0.1200
overhead-limited
```

```stdin
2
1 10
2 5
```

```expected hidden
p=2 speedup 2.000 efficiency 1.000 karp-flatt 0.0000
serial-limited
```
:::

:::exercise Exact fixed-point parallel sum {medium}
Sum `n` decimal amounts (each with at most 6 digits after the decimal point, `|x| <= 10^6`) **exactly** and
reproducibly with `T` threads: convert each amount to an integer number of micro-units with
`std::llround(x * 1e6)`, split the indices with the block partition, let each thread sum its block of integers,
and add the partial sums. Integer addition is associative, so the result is the same for every `T` and every
partition. Print it **without** going back to floating point.

For comparison, also print the plain sequential `double` sum (left to right) with `std::setprecision(17)`.

**Input:** `n T` (`1 <= n <= 10^6`, `1 <= T <= 8`), then `n` amounts.
**Output:** `exact S` with exactly 6 digits after the decimal point, formatted from the integer (e.g. `-0.000001`,
`12.500000`), then `double D`.

```cpp starter
#include <cmath>
#include <iomanip>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::size_t n, threads;
    std::cin >> n >> threads;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::size_t n, threads;
    std::cin >> n >> threads;
    std::vector<double> x(n);
    for (auto& v : x) std::cin >> v;
    std::vector<long long> micro(n);
    for (std::size_t i = 0; i < n; ++i) micro[i] = std::llround(x[i] * 1e6);
    std::vector<long long> partial(threads, 0);
    {
        const std::size_t base = n / threads, extra = n % threads;
        std::vector<std::jthread> pool;
        for (std::size_t t = 0; t < threads; ++t)
            pool.emplace_back([&, t] {
                const std::size_t begin = t * base + std::min(t, extra);
                const std::size_t end = begin + base + (t < extra ? 1 : 0);
                long long s = 0;
                for (std::size_t i = begin; i < end; ++i) s += micro[i];
                partial[t] = s;
            });
    }
    long long total = 0;
    for (long long p : partial) total += p;
    const long long mag = total < 0 ? -total : total;
    std::cout << "exact " << (total < 0 ? "-" : "") << mag / 1'000'000 << '.' << std::setw(6) << std::setfill('0')
              << mag % 1'000'000 << '\n';
    double plain = 0;
    for (double v : x) plain += v;
    std::cout << "double " << std::setprecision(17) << plain << '\n';
}
```

```hint
`x * 1e6` is within a tiny rounding error of an integer (the decimal input wasn't exact in binary), so
`std::llround` recovers the intended number of micro-units.
```

```hint
Format the integer by hand: sign, `|total| / 1000000`, a dot, then `|total| % 1000000` padded to 6 digits with
`std::setw(6) << std::setfill('0')`. Values between `-1` and `0` need the minus sign even though the integer
part is `0`.
```

```stdin
3 2
0.1 0.2 0.3
```

```expected
exact 0.600000
double 0.60000000000000009
```

```stdin
4 3
1000000 -999999.999999 0.000001 -0.000003
```

```expected
exact -0.000001
double -9.9999238550663028e-07
```

```stdin
5 8
0.1 0.1 0.1 0.1 -0.400001
```

```expected hidden
exact -0.000001
double -9.9999999997324451e-07
```

```stdin
6 1
123456.789012 -0.5 0.25 999999.999999 -999999.999999 7
```

```expected hidden
exact 123463.539012
double 123463.53901199996
```

```checks
must llround :: Convert to integers with std::llround.
must std::(j)?thread :: Sum the integer blocks with threads.
```
:::
