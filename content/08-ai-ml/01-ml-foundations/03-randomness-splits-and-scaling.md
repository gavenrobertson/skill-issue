---
title: Randomness, Splits and Scaling
summary: The track's reproducible PRNG (splitmix64, uniform doubles, Fisher-Yates shuffles), shuffled train/test splits, k-fold indices, and min-max and standardization scaling fitted on training data only.
---

## Why ML needs randomness, and why it must be reproducible

Randomness is everywhere in ML: shuffling the data before splitting it, choosing the order of training
examples, initializing a neural network's weights, picking starting centroids for clustering. But a
program whose results change every run is impossible to debug, compare or grade. The answer is a
**pseudo-random number generator** (PRNG): a deterministic function that produces numbers that *look*
random, starting from a **seed**. Same seed, same sequence, on every machine.

C++ has `<random>`, but it is not enough for reproducible results across compilers. The **engines**
(`std::mt19937`, `std::mt19937_64`) are specified exactly, so they produce the same integers everywhere. The
**distributions** (`std::uniform_real_distribution`, `std::uniform_int_distribution`, `std::normal_distribution`)
are not: the standard only says what distribution they must follow, and libstdc++, libc++ and MSVC turn the
engine's integers into numbers differently. The same seed gives different doubles on different standard
libraries. `std::shuffle` has the same problem.

So this track defines its own generator, small enough to type from memory and specified down to the last
bit. **Every exercise that needs randomness uses exactly this code.**

## splitmix64

**splitmix64** (by Steele, Lea and Flood, with constants from Sebastiano Vigna's reference version) keeps a
single 64-bit state. Each call adds a fixed odd constant to the state (so the state visits all 2⁶⁴ values
before repeating) and then **scrambles** a copy of it with shifts, XORs and multiplications, so that
consecutive outputs look unrelated. Unsigned arithmetic in C++ wraps around modulo 2⁶⁴, which is exactly
what the algorithm wants (and is well defined, unlike signed overflow).

```cpp
#include <cstdint>
#include <utility>
#include <vector>

// The track's PRNG. Same seed => same numbers on every compiler and machine.
struct Rng {
    std::uint64_t state;
    explicit Rng(std::uint64_t seed) : state(seed) {}

    // next 64-bit output
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
    // uniform double in [0, 1): the top 53 bits of next(), times 2^-53
    double uniform() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }
    // uniform double in [lo, hi)
    double uniform(double lo, double hi) { return lo + (hi - lo) * uniform(); }
    // integer in [0, n), for n >= 1
    std::uint64_t below(std::uint64_t n) { return next() % n; }
};

// Fisher-Yates shuffle driven by Rng (use this, not std::shuffle)
template <typename T>
void shuffle(std::vector<T>& v, Rng& rng) {
    for (std::size_t i = v.size(); i > 1; --i) {
        const std::size_t j = rng.below(i);   // j in [0, i - 1]
        std::swap(v[i - 1], v[j]);
    }
}
```

The details, and why each one is exactly this way:

- **`uniform()`**: a `double` has a 53-bit significand, so it can represent every multiple of `2⁻⁵³` in `[0, 1)`
  exactly. `next() >> 11` keeps the top 53 bits (an integer below `2⁵³`, converted to `double` without
  rounding) and `0x1.0p-53` is the hexadecimal floating-point literal for `2⁻⁵³`. The product is exact: no
  rounding anywhere, so every platform gets the same bits. The result can be `0.0` but never `1.0`.
- **`below(n)`**: `next() % n` is very slightly biased (small remainders are a tiny bit more likely when `n`
  doesn't divide `2⁶⁴`), by at most `n / 2⁶⁴`. For the sizes in this track that is around `10⁻¹⁶`: irrelevant,
  and simplicity matters more here than perfection.
- **`shuffle`**: **Fisher-Yates** walks from the end of the array: position `i - 1` swaps with a uniformly
  chosen position among the first `i` (including itself). Each of the `n!` orders comes out with equal
  probability (up to the tiny bias of `below`). The loop's exact form matters for reproducibility: going
  upward instead, or calling `below(n)` every time, gives a different (and, for the latter, biased) shuffle.

Let's check the generator. With seed 0 the first output of splitmix64 is `0xe220a8397b1dcdaf`, a value you
can compare with any reference implementation.

```cpp run
#include <cstdint>
#include <format>
#include <iostream>
#include <utility>
#include <vector>

struct Rng {
    std::uint64_t state;
    explicit Rng(std::uint64_t seed) : state(seed) {}
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
    double uniform() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }
    double uniform(double lo, double hi) { return lo + (hi - lo) * uniform(); }
    std::uint64_t below(std::uint64_t n) { return next() % n; }
};

template <typename T>
void shuffle(std::vector<T>& v, Rng& rng) {
    for (std::size_t i = v.size(); i > 1; --i) std::swap(v[i - 1], v[rng.below(i)]);
}

int main() {
    Rng rng(0);
    for (int i = 0; i < 3; ++i) std::cout << std::format("{:#018x}\n", rng.next());

    Rng r42(42);
    for (int i = 0; i < 4; ++i) std::cout << std::format("{:.6f} ", r42.uniform());
    std::cout << '\n';

    std::vector<int> order{0, 1, 2, 3, 4, 5, 6, 7, 8, 9};
    Rng r7(7);
    shuffle(order, r7);
    for (int v : order) std::cout << v << ' ';
    std::cout << '\n';
}
```

```output
0xe220a8397b1dcdaf
0x6e789e6aa1b965f4
0x06c45d188009454f
0.741565 0.159910 0.278601 0.344191
8 1 5 9 0 4 3 2 6 7
```

> **Pitfall:** Don't create a new `Rng` inside a loop (`Rng(seed).uniform()` every iteration): you get the
> *same* first number every time. Create one generator, seed it once, and pass it **by reference** to
> everything that needs randomness. Passing it by value copies the state, so the copy and the original then
> produce the same numbers again.

## Shuffled train/test splits

Data files are often sorted: by date, by class, by whoever collected them. Taking the first 80% of rows as
training data would then train on one kind of example and test on another. The fix is to **shuffle the
indices**, then cut:

1. make the index list `0, 1, ..., n - 1`;
2. shuffle it with the seeded `Rng`;
3. the first `n_train` shuffled indices are the training set, the rest the test set.

Shuffling **indices** instead of the rows themselves keeps the data in place (rows can be big) and lets you
apply the same split to features and labels. The same idea gives **k-fold cross-validation**: shuffle the
indices once, then cut them into `k` consecutive folds of (almost) equal size.

## Feature scaling

Features often live on wildly different scales: a house's area is in the hundreds, its number of rooms is
single digits, and an income is in the tens of thousands. Many algorithms care:

- **distance-based methods** (k-nearest neighbours, k-means) would be dominated by the feature with the
  biggest numbers: a difference of 1 000 € swamps a difference of 3 rooms;
- **gradient descent** converges far more slowly when one weight needs huge steps and another tiny ones
  (module 3 shows why).

Two standard fixes, applied to each feature (column) separately:

**Min-max scaling** maps the column's range to `[0, 1]`:

```
x' = (x - min) / (max - min)
```

**Standardization** (z-scores) gives the column mean 0 and standard deviation 1:

```
mean  μ = (1/n) Σ xi
std   σ = sqrt( (1/n) Σ (xi - μ)² )
z     = (x - μ) / σ
```

A z-score says "how many standard deviations above the mean". We use the **population** standard
deviation (divide by `n`), as ML libraries do for scaling. If a column is constant, `max - min` and `σ` are 0
and the formulas divide by zero; the convention (used by every exercise here) is to output `0` for that
feature, since a constant feature carries no information anyway.

Min-max scaling is sensitive to outliers (one huge value squashes everything else near 0), and standardization
less so; standardization is the usual default.

## Fit on training data, apply everywhere

The minimum, maximum, mean and standard deviation are **parameters of the preprocessing**, and like model
parameters they must be learned from the **training data only**. You then apply the *same* numbers to the
validation and test data (and to real inputs in production, which are never seen in advance). Test values may
then fall outside `[0, 1]` after min-max scaling, or have a mean different from 0. That is correct: it is
exactly what will happen with real new data.

```cpp run
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

struct Standardizer {
    std::vector<double> mean, stdev;

    void fit(const std::vector<std::vector<double>>& X) {
        const std::size_t n = X.size(), d = X[0].size();
        mean.assign(d, 0.0);
        stdev.assign(d, 0.0);
        for (const auto& row : X)
            for (std::size_t j = 0; j < d; ++j) mean[j] += row[j] / static_cast<double>(n);
        for (const auto& row : X)
            for (std::size_t j = 0; j < d; ++j) stdev[j] += (row[j] - mean[j]) * (row[j] - mean[j]) / static_cast<double>(n);
        for (double& s : stdev) s = std::sqrt(s);
    }
    std::vector<double> transform(const std::vector<double>& x) const {
        std::vector<double> z(x.size());
        for (std::size_t j = 0; j < x.size(); ++j) z[j] = stdev[j] == 0 ? 0.0 : (x[j] - mean[j]) / stdev[j];
        return z;
    }
};

int main() {
    const std::vector<std::vector<double>> train{{50, 1}, {70, 2}, {90, 3}, {110, 2}};
    const std::vector<std::vector<double>> test{{80, 2}, {200, 5}};
    Standardizer s;
    s.fit(train);   // statistics from the training set only
    std::cout << std::format("mean {} {}, std {:.4f} {:.4f}\n", s.mean[0], s.mean[1], s.stdev[0], s.stdev[1]);
    for (const auto& x : test) {
        const auto z = s.transform(x);
        std::cout << std::format("({}, {}) -> ({:.4f}, {:.4f})\n", x[0], x[1], z[0], z[1]);
    }
}
```

```output
mean 80 2, std 22.3607 0.7071
(80, 2) -> (0.0000, 0.0000)
(200, 5) -> (5.3666, 4.2426)
```

The second test house is far outside the training range, and its z-scores (above 5 and 4) say so. A model
trained on this data will be extrapolating there, and the scaled features make that visible.

:::quiz
What does this print?

```cpp
Rng a(5);
Rng b = a;
a.next();
std::cout << (a.next() == b.next()) << ' ' << (a.next() == b.next());
```

- [ ] `1 1`
- [x] `0 0`
- [ ] `0 1`
- [ ] `1 0`

`b` is a copy of `a`'s state, so `b` produces the same sequence `s1, s2, s3, ...`. But `a` has already
used `s1`, so the first comparison is `s2 == s1` and the second `s3 == s2`. Both are false: every step of
splitmix64's scrambling is reversible, so different states always give different outputs, and a stream never
repeats a value within its period of 2⁶⁴ calls.
:::

:::quiz
You standardize a feature using statistics fitted on the training set. What can you say about the standardized
**test** values?

- [ ] They have mean exactly 0 and standard deviation exactly 1.
- [ ] They all lie between -1 and 1.
- [x] Their mean is close to 0 only if the test data resembles the training data; nothing is guaranteed.
- [ ] They must be refitted with the test set's own mean and standard deviation.

Only the **training** values are guaranteed to have mean 0 and standard deviation 1. Refitting on the test
set would be leakage (and would not be possible in production, where examples arrive one at a time).
:::

:::exercise First draws {easy}
Implement the track's `Rng` exactly as specified in this lesson and print some of its output.

**Input:** a seed `s` (an unsigned 64-bit integer) and a count `k`.
**Output:** `k` lines with the first `k` values of `next()` for a generator seeded with `s` (as unsigned
decimal integers), then one line with the next `k` values of `uniform()` from the **same** generator, each
printed with `std::format("{:.6f}")` and separated by single spaces.

```cpp starter
#include <cstdint>
#include <format>
#include <iostream>

int main() {
    std::uint64_t seed;
    int k;
    std::cin >> seed >> k;
}
```

```cpp solution
#include <cstdint>
#include <format>
#include <iostream>

struct Rng {
    std::uint64_t state;
    explicit Rng(std::uint64_t seed) : state(seed) {}
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
    double uniform() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }
};

int main() {
    std::uint64_t seed;
    int k;
    std::cin >> seed >> k;
    Rng rng(seed);
    for (int i = 0; i < k; ++i) std::cout << rng.next() << '\n';
    for (int i = 0; i < k; ++i) std::cout << (i ? " " : "") << std::format("{:.6f}", rng.uniform());
    std::cout << '\n';
}
```

```hint
Use `std::uint64_t` everywhere: the algorithm relies on unsigned arithmetic wrapping around modulo 2⁶⁴. The
constants need the `ULL` suffix.
```

```stdin
0 3
```

```expected
16294208416658607535
7960286522194355700
487617019471545679
0.970882 0.106347 0.327326
```

```stdin
42 2
```

```expected
13679457532755275413
2949826092126892291
0.278601 0.344191
```

```stdin
18446744073709551615 4
```

```expected hidden
16490336266968443936
16834447057089888969
4048727598324417001
7862637804313477842
0.705571 0.824672 0.942614 0.251429
```

```checks
must 0x9e3779b97f4a7c15 :: Use splitmix64's increment constant 0x9e3779b97f4a7c15.
must >>\s*11 :: Build uniform() from the top 53 bits: next() >> 11.
```
:::

:::exercise Min-max scaling {easy}
Fit min-max scaling on a training set and apply it to a test set.

For each feature `j`, compute `min_j` and `max_j` over the **training** rows. A value `x` of feature `j` is
scaled to `(x - min_j) / (max_j - min_j)`, or to `0` if `max_j == min_j`.

**Input:** `n m d`, then `n` training rows and `m` test rows, each of `d` numbers.
**Output:** the `m` scaled test rows, each value with `std::format("{:.4f}")`, separated by single spaces.
Test values outside the training range are **not** clipped.

```cpp starter
#include <format>
#include <iostream>
#include <vector>

int main() {
    std::size_t n, m, d;
    std::cin >> n >> m >> d;
}
```

```cpp solution
#include <algorithm>
#include <format>
#include <iostream>
#include <vector>

int main() {
    std::size_t n, m, d;
    std::cin >> n >> m >> d;
    std::vector<double> lo(d), hi(d);
    for (std::size_t i = 0; i < n; ++i)
        for (std::size_t j = 0; j < d; ++j) {
            double v;
            std::cin >> v;
            lo[j] = i == 0 ? v : std::min(lo[j], v);
            hi[j] = i == 0 ? v : std::max(hi[j], v);
        }
    for (std::size_t i = 0; i < m; ++i) {
        for (std::size_t j = 0; j < d; ++j) {
            double v;
            std::cin >> v;
            const double scaled = hi[j] == lo[j] ? 0.0 : (v - lo[j]) / (hi[j] - lo[j]);
            std::cout << (j ? " " : "") << std::format("{:.4f}", scaled);
        }
        std::cout << '\n';
    }
}
```

```hint
Initialize each column's min and max from the **first** training row (not from 0, which would be wrong for
all-positive or all-negative columns).
```

```stdin
3 2 2
10 1
20 3
30 5
15 5
40 0
```

```expected
0.2500 1.0000
1.5000 -0.2500
```

```stdin
2 1 3
5 -1 7
5 1 7
9 0 3
```

```expected hidden
0.0000 0.5000 0.0000
```

```stdin
4 3 1
-8
-2
-4
-6
-8
-5
0
```

```expected hidden
0.0000
0.5000
1.3333
```
:::

:::exercise Shuffle and split {medium}
Split `n` examples into a training and a test set reproducibly.

Create the index vector `0, 1, ..., n - 1`, shuffle it with the lesson's Fisher-Yates `shuffle` and an
`Rng` seeded with `s`, and then take the first `n_train = n - n * p / 100` shuffled indices (integer
division) as the training set and the remaining `n * p / 100` as the test set.

**Input:** `n s p`: the number of examples (`n >= 1`), the seed and the test percentage (`0 <= p <= 100`).
**Output:**

```
train: i1 i2 ...
test: j1 j2 ...
```

listing the indices **in shuffled order**, separated by single spaces. A set with no indices prints its
label and nothing else (`test:`).

```cpp starter
#include <cstdint>
#include <iostream>
#include <vector>

int main() {
    std::size_t n, p;
    std::uint64_t seed;
    std::cin >> n >> seed >> p;
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <utility>
#include <vector>

struct Rng {
    std::uint64_t state;
    explicit Rng(std::uint64_t seed) : state(seed) {}
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
    std::uint64_t below(std::uint64_t n) { return next() % n; }
};

template <typename T>
void shuffle(std::vector<T>& v, Rng& rng) {
    for (std::size_t i = v.size(); i > 1; --i) {
        const std::size_t j = rng.below(i);
        std::swap(v[i - 1], v[j]);
    }
}

int main() {
    std::size_t n, p;
    std::uint64_t seed;
    std::cin >> n >> seed >> p;
    std::vector<std::size_t> idx(n);
    for (std::size_t i = 0; i < n; ++i) idx[i] = i;
    Rng rng(seed);
    shuffle(idx, rng);

    const std::size_t n_train = n - n * p / 100;
    std::cout << "train:";
    for (std::size_t i = 0; i < n_train; ++i) std::cout << ' ' << idx[i];
    std::cout << "\ntest:";
    for (std::size_t i = n_train; i < n; ++i) std::cout << ' ' << idx[i];
    std::cout << '\n';
}
```

```hint
The shuffle loop must be exactly `for (i = n; i > 1; --i) swap(v[i - 1], v[rng.below(i)])`. Any other
variant (even a correct one) produces a different order.
```

```hint
Print a space **before** each index, right after the label. Then an empty set naturally prints just
`test:`.
```

```stdin
10 7 30
```

```expected
train: 8 1 5 9 0 4 3
test: 2 6 7
```

```stdin
5 123 0
```

```expected
train: 3 2 1 4 0
test:
```

```stdin
1 99 100
```

```expected hidden
train:
test: 0
```

```stdin
12 2024 25
```

```expected hidden
train: 3 10 9 6 4 5 0 2 7
test: 11 8 1
```

```checks
must below\s*\( :: Draw shuffle positions with Rng::below.
mustnot std::shuffle :: Use the track's Fisher-Yates shuffle, not std::shuffle (its output differs between standard libraries).
```
:::

:::exercise Standardize without leakage {medium}
Fit a standardizer on the training rows and apply it to the test rows.

For each feature `j`, compute the training mean `μ_j` and the **population** standard deviation `σ_j` (divide
by `n`). Transform every test value to `(x - μ_j) / σ_j`, or to `0` if `σ_j == 0`.

**Input:** `n m d`, then `n` training rows and `m` test rows, each of `d` numbers.
**Output:** first a line `mean: ...` with the `d` training means, then a line `std: ...` with the `d`
standard deviations, then the `m` transformed test rows. Every number is printed with
`std::format("{:.4f}")`, separated by single spaces; never print `-0.0000` (print `0.0000` instead).

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t n, m, d;
    std::cin >> n >> m >> d;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

std::string fixed4(double x) {
    std::string s = std::format("{:.4f}", x);
    return s == "-0.0000" ? "0.0000" : s;
}

void print_row(const char* label, const std::vector<double>& v) {
    if (label) std::cout << label;
    for (std::size_t j = 0; j < v.size(); ++j) std::cout << (j || label ? " " : "") << fixed4(v[j]);
    std::cout << '\n';
}

int main() {
    std::size_t n, m, d;
    std::cin >> n >> m >> d;
    std::vector<std::vector<double>> train(n, std::vector<double>(d));
    for (auto& row : train)
        for (double& v : row) std::cin >> v;

    std::vector<double> mean(d, 0.0), sd(d, 0.0);
    for (const auto& row : train)
        for (std::size_t j = 0; j < d; ++j) mean[j] += row[j];
    for (double& v : mean) v /= static_cast<double>(n);
    for (const auto& row : train)
        for (std::size_t j = 0; j < d; ++j) sd[j] += (row[j] - mean[j]) * (row[j] - mean[j]);
    for (double& v : sd) v = std::sqrt(v / static_cast<double>(n));

    print_row("mean:", mean);
    print_row("std:", sd);
    for (std::size_t i = 0; i < m; ++i) {
        std::vector<double> z(d);
        for (std::size_t j = 0; j < d; ++j) {
            double x;
            std::cin >> x;
            z[j] = sd[j] == 0 ? 0.0 : (x - mean[j]) / sd[j];
        }
        print_row(nullptr, z);
    }
}
```

```hint
Two passes over the training data: first the means, then the squared deviations from those means. (The
one-pass formula `E[x²] - E[x]²` is numerically fragile: it subtracts two large, nearly equal numbers.)
```

```hint
A test value equal to the training mean standardizes to exactly 0, but a mean computed by summing can be
off in the last bit, giving `-0.0000`. Format the number, and if the string is `"-0.0000"`, print
`"0.0000"`.
```

```stdin
4 2 2
50 1
70 2
90 3
110 2
80 2
200 5
```

```expected
mean: 80.0000 2.0000
std: 22.3607 0.7071
0.0000 0.0000
5.3666 4.2426
```

```stdin
3 2 2
0.1 4
0.2 4
0.3 4
0.2 4
0.4 3
```

```expected hidden
mean: 0.2000 4.0000
std: 0.0816 0.0000
0.0000 0.0000
2.4495 0.0000
```

```stdin
2 1 1
-3
3
0
```

```expected hidden
mean: 0.0000
std: 3.0000
0.0000
```
:::
