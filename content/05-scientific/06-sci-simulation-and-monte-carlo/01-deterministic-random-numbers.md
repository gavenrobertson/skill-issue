---
title: Deterministic Random Numbers
summary: Simulations need randomness you can reproduce bit for bit; implement splitmix64 and xoshiro256** exactly, turn their output into doubles and bounded integers, and learn why std:: distributions give different numbers on different standard libraries.
---

## Random, but reproducible

A simulation that uses random numbers should still be **reproducible**: run it twice with the same seed and
you must get the same result, on your laptop, on the cluster, next year. Otherwise you can't debug it
("it crashed once, at step 41 million"), test it, or let a reviewer check your figures.

That's why scientific codes use **pseudo-random number generators** (PRNGs): deterministic functions that
turn a small **state** into a long sequence of numbers that pass statistical tests for randomness. Same
seed, same sequence. The non-deterministic `std::random_device` is only for choosing a seed when you
*don't* want reproducibility.

## What the C++ standard does and doesn't promise

`<random>` splits the job into two parts:

- **Engines** (`std::mt19937`, `std::mt19937_64`, `std::minstd_rand`, ...) produce raw integers. Their
  algorithms are **fully specified**: the standard even states that the 10000th output of a
  default-constructed `std::mt19937` is `4123659995`. Every library gives the same sequence.
- **Distributions** (`std::uniform_int_distribution`, `std::uniform_real_distribution`,
  `std::normal_distribution`, ...) turn those integers into values with a given distribution. Their
  algorithms are **not specified**, only the resulting distribution. libstdc++ (GCC), libc++ (Clang) and
  Microsoft's library use different algorithms, consume different numbers of engine outputs, and give
  different values.

So this program prints the same first line everywhere, but its second line depends on the standard library:

```cpp run
#include <iostream>
#include <random>

int main() {
    std::mt19937 engine(42);
    std::cout << engine() << '\n';                      // specified: 1608637542 everywhere

    std::mt19937 engine2(42);
    std::uniform_int_distribution<int> die(1, 6);
    std::normal_distribution<double> normal(0.0, 1.0);
    std::cout << die(engine2) << ' ' << normal(engine2) << '\n';   // library-specific
}
```

```output
1608637542
3 -1.11188
```

That second line is what GCC's libstdc++ prints; libc++ and Microsoft's library print other values.

`std::shuffle`, `std::sample` and `std::rand` aren't portable either. If results must match across
platforms (or match a grader), write the whole chain yourself: a specified engine **and** specified
conversions. That's what the rest of this lesson does, and every simulation in this module uses it.

> **Note:** `std::mt19937` is portable, but it has a 2.5 KB state, is slow to seed properly and fails some
> modern statistical tests. Small, fast generators like xoshiro256** are the usual choice in new code.

## splitmix64

splitmix64 (Steele, Lea and Flood) is a tiny generator with a 64-bit state: add a constant (the golden
ratio in fixed point), then scramble the result with a fixed "mixing" function. All arithmetic is on
`std::uint64_t`, so overflow wraps around (well-defined for unsigned types):

```cpp
std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}
```

It's statistically decent and its main job is **seeding**: it turns any 64-bit seed, even `0` or `1`, into
well-mixed values, which is exactly what bigger generators need for their initial state.

## xoshiro256**

xoshiro256** (Blackman and Vigna, 2018) has a 256-bit state of four `std::uint64_t` words, a period of
`2^256 - 1`, passes all standard test batteries, and needs only shifts, rotations, XORs and two multiplies
per number. `std::rotl` (from `<bit>`, C++20) is a bit rotation.

```cpp
class Xoshiro256 {
public:
    using result_type = std::uint64_t;

    explicit Xoshiro256(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);   // 4 consecutive splitmix64 outputs
    }

    std::uint64_t operator()() {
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

    static constexpr std::uint64_t min() { return 0; }
    static constexpr std::uint64_t max() { return ~std::uint64_t{0}; }

private:
    std::uint64_t s_[4];
};
```

The state must not be all zero (it would stay zero forever). Seeding through splitmix64 makes that
practically impossible. `result_type`, `min()` and `max()` make the class a standard
*UniformRandomBitGenerator*, so it plugs into `<random>` and `<algorithm>` if you ever want that.

## From 64 random bits to the numbers you need

**A double in `[0, 1)`.** A `double` has a 53-bit significand. Take the top 53 bits and scale them:

```cpp
double uniform01(Xoshiro256& rng) { return static_cast<double>(rng() >> 11) * 0x1.0p-53; }
```

`0x1.0p-53` is a hexadecimal floating literal (C++17) for exactly `2^-53`. The result is one of the
`2^53` equally spaced values `k / 2^53`; it can be `0.0` but never `1.0`. The conversion and the scaling are
exact, so the value is the same on every IEEE machine. (Dividing a full 64-bit value by `2^64` is a common
bug: rounding can produce exactly `1.0`.)

**An integer in `[0, n)`.** `rng() % n` is **biased** when `n` doesn't divide `2^64`: small remainders are
slightly more likely. For a 64-bit generator the bias is tiny, but the classic **multiply-shift** (Lemire)
mapping is both faster (no division) and better behaved:

```cpp
std::uint64_t bounded(Xoshiro256& rng, std::uint64_t n) {
    return static_cast<std::uint64_t>((static_cast<unsigned __int128>(rng()) * n) >> 64);
}
```

It treats the random value as a fraction `x / 2^64` and multiplies by `n`, taking the integer part. Its bias
is at most `n / 2^64`, far below anything a simulation can detect. (Lemire's full method adds a rare
rejection step to make it exactly uniform.) `unsigned __int128` is a GCC/Clang extension.

> **Note:** These exact definitions (splitmix64 seeding, xoshiro256**, `uniform01`, `bounded`) are "the
> course PRNG". Problems in this track say "use the course PRNG with seed S", and your output only matches
> if you implement them **exactly**, including the order in which you draw numbers.

```cpp run
#include <bit>
#include <cstdint>
#include <iostream>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Xoshiro256 {
public:
    explicit Xoshiro256(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t operator()() {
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

private:
    std::uint64_t s_[4];
};

int main() {
    std::uint64_t state = 0;
    std::cout << std::hex << "splitmix64(0): " << splitmix64(state) << ' ' << splitmix64(state) << '\n';
    Xoshiro256 rng(42);
    std::cout << std::dec << "xoshiro256**(42): " << rng() << ' ' << rng() << '\n';
    std::cout << "uniform01: " << static_cast<double>(rng() >> 11) * 0x1.0p-53 << '\n';
}
```

```output
splitmix64(0): e220a8397b1dcdaf 6e789e6aa1b965f4
xoshiro256**(42): 1546998764402558742 6990951692964543102
uniform01: 0.680043
```

The first line is the published test vector for splitmix64 with seed `0`: `e220a8397b1dcdaf`,
`6e789e6aa1b965f4`. Checking such **known-answer values** is the first test for any PRNG you implement.

:::quiz
A program uses `std::mt19937 rng(7)` and `std::uniform_real_distribution<double> u(0, 1)`. It's compiled
once with GCC/libstdc++ and once with Clang/libc++. What's guaranteed?

- [ ] Both print the same values of `u(rng)`.
- [x] Both produce the same raw `rng()` sequence, but `u(rng)` may differ.
- [ ] Neither the engine nor the distribution is portable.
- [ ] The values are the same only on the same CPU.

Engines are specified bit for bit; distributions only have a specified *distribution*, and implementations
use different algorithms (and may draw a different number of raw values per sample).
:::

:::quiz
Why does `uniform01` use `rng() >> 11` instead of `rng() / 18446744073709551616.0` (that is, `/ 2^64`)?

- [ ] Shifting is required by the C++ standard.
- [x] Converting a 64-bit integer to `double` rounds; values near `2^64` round up to `2^64`, giving exactly `1.0`.
- [ ] Division is not allowed on `std::uint64_t`.
- [ ] The two are identical.

A `double` holds 53 significant bits. `rng() >> 11` is at most `2^53 - 1`, which converts exactly, and
multiplying by `2^-53` is exact. A full 64-bit value can round up to `2^64`, and `2^64 / 2^64 = 1.0` breaks
the `[0, 1)` promise (and, e.g., a later `log(1 - u)`).
:::

:::exercise splitmix64 {easy}
Implement splitmix64 exactly as given in the lesson and print its first `k` outputs for a given seed.

**Input:** `seed k` (`seed` is an unsigned 64-bit integer, `0 <= k <= 1000`).
**Output:** `k` lines, each one output as an unsigned decimal integer.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t seed;
    int k;
    std::cin >> seed >> k;
    // print k splitmix64 outputs
}
```

```cpp solution
#include <cstdint>
#include <iostream>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

int main() {
    std::uint64_t seed;
    int k;
    std::cin >> seed >> k;
    for (int i = 0; i < k; ++i) std::cout << splitmix64(seed) << '\n';
}
```

```hint
The state is advanced **first** (`state += 0x9e37...`), and the scrambled copy is returned; the state
itself is never scrambled.
```

```hint
Use `std::uint64_t` everywhere: with signed types the multiplications would overflow, which is undefined behavior.
```

```stdin
0 3
```

```expected
16294208416658607535
7960286522194355700
487617019471545679
```

```stdin
18446744073709551615 2
```

```expected
16490336266968443936
16834447057089888969
```

```stdin
1234567 5
```

```expected hidden
6457827717110365317
3203168211198807973
9817491932198370423
4593380528125082431
16408922859458223821
```
:::

:::exercise The course PRNG {medium}
Implement the course PRNG: xoshiro256** seeded with four splitmix64 outputs, `uniform01` and `bounded`,
all exactly as in the lesson. Then print, in this order (each value drawn from the same generator):

1. the next 3 raw outputs, on one line separated by spaces;
2. the next 3 values of `uniform01`, with 9 digits after the decimal point, on one line;
3. the next 10 values of `bounded(n)`, on one line.

**Input:** `seed n` (`1 <= n <= 10^18`).
**Output:** the three lines described above.

```cpp starter
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>

int main() {
    std::uint64_t seed, n;
    std::cin >> seed >> n;
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Xoshiro256 {
public:
    explicit Xoshiro256(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t operator()() {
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
    double uniform01() { return static_cast<double>((*this)() >> 11) * 0x1.0p-53; }
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>((*this)()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

int main() {
    std::uint64_t seed, n;
    std::cin >> seed >> n;
    Xoshiro256 rng(seed);
    for (int i = 0; i < 3; ++i) std::cout << (i ? " " : "") << rng();
    std::cout << '\n' << std::fixed << std::setprecision(9);
    for (int i = 0; i < 3; ++i) std::cout << (i ? " " : "") << rng.uniform01();
    std::cout << '\n';
    for (int i = 0; i < 10; ++i) std::cout << (i ? " " : "") << rng.bounded(n);
    std::cout << '\n';
}
```

```hint
Seeding: `for (auto& word : s) word = splitmix64(seed);` advances the seed variable four times, so the
four words are four consecutive splitmix64 outputs.
```

```hint
In `bounded`, cast the raw value to `unsigned __int128` **before** multiplying by `n`; the 128-bit product
is what makes the high 64 bits meaningful.
```

```stdin
42 6
```

```expected
1546998764402558742 6990951692964543102 12544586762248559009
0.924692945 0.991803914 0.769739460
4 5 4 3 4 1 4 1 4 5
```

```stdin
0 1
```

```expected
11091344671253066420 13793997310169335082 1900383378846508768
0.416589078 0.732996779 0.999748436
0 0 0 0 0 0 0 0 0 0
```

```stdin
2026 1000000000000000000
```

```expected hidden
10583478199052185109 5232962402658359512 14988153452874227418
0.893674651 0.812035291 0.788783171
833712834480009402 828889502392945209 861012632678792140 237871501050216799 965962599604481960 319662634977977950 872092251277530005 732294115935625503 474808116170642610 749207943866608094
```
:::

:::exercise Rolling dice fairly {medium}
Roll an `s`-sided die `N` times with the course PRNG (`face = 1 + bounded(s)`), count how often each face
appears, and compute **Pearson's chi-square statistic** to check uniformity:

```
chi2 = sum over faces of (count - E)^2 / E,    with E = N / s
```

For a fair die, `chi2` is typically around `s - 1`; a value far above suggests a biased generator.

**Input:** `seed s N` (`2 <= s <= 20`, `1 <= N <= 10^6`).
**Output:** one line with the `s` counts separated by spaces, then `chi2` with 3 digits after the decimal point.

```cpp starter
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>

int main() {
    std::uint64_t seed, s, n;
    std::cin >> seed >> s >> n;
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Xoshiro256 {
public:
    explicit Xoshiro256(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t operator()() {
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
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>((*this)()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

int main() {
    std::uint64_t seed, s, n;
    std::cin >> seed >> s >> n;
    Xoshiro256 rng(seed);
    std::vector<std::uint64_t> count(s, 0);
    for (std::uint64_t i = 0; i < n; ++i) ++count[rng.bounded(s)];
    const double expected = static_cast<double>(n) / static_cast<double>(s);
    double chi2 = 0;
    for (std::uint64_t f = 0; f < s; ++f) {
        const double d = static_cast<double>(count[f]) - expected;
        chi2 += d * d / expected;
        std::cout << (f ? " " : "") << count[f];
    }
    std::cout << '\n' << std::fixed << std::setprecision(3) << chi2 << '\n';
}
```

```hint
`bounded(s)` gives `0 .. s-1`, which is directly the index of the face's counter.
```

```hint
`E = N / s` is usually not an integer: compute it in `double`.
```

```stdin
1 6 600
```

```expected
87 110 95 121 100 87
9.040
```

```stdin
7 2 1
```

```expected
0 1
1.000
```

```stdin
99 20 1000000
```

```expected hidden
49787 49882 50345 49666 50040 50155 50057 50246 50143 49852 49920 50043 50282 50087 50133 49548 50196 49929 50132 49557
19.922
```

```checks
must __int128 :: Map to [0, s) with the multiply-shift bounded(), not with %.
```
:::
