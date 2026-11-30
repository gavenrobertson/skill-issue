---
title: Explicit SIMD with Vector Extensions and SSE2
summary: When the auto-vectorizer can't or won't, write the SIMD code yourself, portably with GCC vector extensions or precisely with SSE2 intrinsics, including loads, tails, horizontal sums and comparisons with masks.
---

The auto-vectorizer is great when it works, but it's fragile: an innocent change makes it give up, it doesn't
run at `-O1` (the IDE's level), and it won't reorder floating-point reductions. Writing SIMD explicitly gives
you control over exactly which operations run, in which lanes, in which order. On x86-64, **SSE2** is part of
the baseline instruction set: every x86-64 CPU has it, so code that uses only SSE2 runs everywhere without any
special compiler flags. (AVX, AVX2 and AVX-512 need `-mavx2` etc. and a runtime CPU check before you use them.)

## GCC vector extensions

GCC and Clang let you declare a vector type with the `vector_size` attribute (the size in **bytes**):

```cpp
typedef double v2d __attribute__((vector_size(16)));   // 2 doubles: one SSE2 register
typedef int v4i __attribute__((vector_size(16)));      // 4 ints
```

Such types support the ordinary operators **element by element**, and the compiler emits SIMD instructions for
whatever the target supports (falling back to scalar code if nothing fits, so the code stays portable):

```cpp run
#include <cstring>
#include <iostream>

typedef double v2d __attribute__((vector_size(16)));
typedef int v4i __attribute__((vector_size(16)));

int main() {
    v2d a = {1.5, 2.0}, b = {4.0, -1.0};
    v2d c = a * b + 1.0;                       // a scalar operand is broadcast to all lanes
    std::cout << c[0] << ' ' << c[1] << '\n';  // lanes are accessed with []

    v4i x = {1, 5, 3, 8}, y = {4, 4, 4, 4};
    v4i mask = x > y;                          // comparisons give -1 (all bits set) or 0 per lane
    v4i picked = mask ? x : y;                 // a vector select (C++ only), here: elementwise max
    for (int i = 0; i < 4; ++i) std::cout << mask[i] << ' ';
    std::cout << '\n';
    for (int i = 0; i < 4; ++i) std::cout << picked[i] << ' ';
    std::cout << '\n';

    const double data[3] = {10, 20, 30};
    v2d loaded;
    std::memcpy(&loaded, data + 1, sizeof loaded);   // unaligned load, compiled to one movupd
    std::cout << loaded[0] + loaded[1] << '\n';
}
```

```output
7 -1
0 -1 0 -1
4 5 4 8
50
```

Two rules:

- **Don't cast a `double*` to `v2d*`** to load data. A `v2d` must be 16-byte aligned, and the cast breaks the
  aliasing rules; both are undefined behavior. `std::memcpy` into a vector variable is the safe idiom, and the
  compiler turns it into a single unaligned load (`movupd`).
- Shuffles between lanes use `__builtin_shuffle(v, mask)` (GCC) or `__builtin_shufflevector` (Clang).

## SSE2 intrinsics

Intrinsics are functions that map one-to-one onto machine instructions. SSE2's live in `<emmintrin.h>`
(`<immintrin.h>` includes all x86 sets). The types are `__m128d` (2 doubles), `__m128` (4 floats) and `__m128i`
(integers of any width). The most useful functions for doubles:

| Intrinsic | Does |
| --- | --- |
| `_mm_loadu_pd(p)` / `_mm_storeu_pd(p, v)` | load / store 2 doubles from any address |
| `_mm_load_pd(p)` | load from a 16-byte aligned address (crashes otherwise) |
| `_mm_set1_pd(x)`, `_mm_setzero_pd()`, `_mm_set_pd(hi, lo)` | broadcast, zero, build (note: high lane first!) |
| `_mm_add_pd`, `_mm_sub_pd`, `_mm_mul_pd`, `_mm_div_pd`, `_mm_sqrt_pd` | lane-wise arithmetic (correctly rounded, like scalar) |
| `_mm_min_pd`, `_mm_max_pd` | lane-wise min / max |
| `_mm_cmplt_pd(a, b)` + `_mm_movemask_pd(m)` | compare to a mask, then collect the lanes' sign bits into an `int` |
| `_mm_unpackhi_pd(v, v)`, `_mm_cvtsd_f64(v)` | move the high lane down, read the low lane |

And for 32-bit integers: `_mm_loadu_si128` (takes a `const __m128i*`), `_mm_add_epi32`, `_mm_sub_epi32`,
`_mm_cmpgt_epi32`, `_mm_and_si128`, `_mm_set1_epi32`, `_mm_movemask_epi8` (16 bits, 4 per 32-bit lane).
SSE2 has no 32-bit integer multiply that keeps the low halves (`_mm_mullo_epi32` is SSE4.1), a common surprise.

A dot product with two lanes, plus the scalar **tail** for odd `n`:

```cpp
#include <emmintrin.h>

double dot_sse2(const double* a, const double* b, std::size_t n) {
    __m128d acc = _mm_setzero_pd();                       // lane 0: even i, lane 1: odd i
    std::size_t i = 0;
    for (; i + 2 <= n; i += 2)
        acc = _mm_add_pd(acc, _mm_mul_pd(_mm_loadu_pd(a + i), _mm_loadu_pd(b + i)));
    const double lane0 = _mm_cvtsd_f64(acc);
    const double lane1 = _mm_cvtsd_f64(_mm_unpackhi_pd(acc, acc));
    double result = lane0 + lane1;                       // horizontal sum, in a fixed order
    for (; i < n; ++i) result += a[i] * b[i];             // tail
    return result;
}
```

Because SSE2 arithmetic is IEEE-754 and correctly rounded, exactly like scalar SSE2 math, this function gives
the **same bits** as the scalar code "lane `i % 2`, then combine, then tail". That's the payoff of choosing the
order explicitly: you can test the SIMD kernel against a simple scalar reference with `==`.

> **Pitfall:** FMA (fused multiply-add, `a * b + c` with a single rounding) is **not** part of SSE2. With
> `-mfma` or `-march=native`, GCC may contract `a * b + c` into an FMA, changing the last bits; pass
> `-ffp-contract=off` to forbid that. Reproducible kernels either always or never use FMA,
> explicitly.

## Masks instead of branches

SIMD lanes can't take different branches, so conditionals become **masks**. Counting the elements greater than
a threshold, 4 ints at a time:

```cpp
const __m128i t = _mm_set1_epi32(threshold);
int count = 0;
for (; i + 4 <= n; i += 4) {
    const __m128i v = _mm_loadu_si128(reinterpret_cast<const __m128i*>(x + i));
    const int bits = _mm_movemask_epi8(_mm_cmpgt_epi32(v, t));   // 4 bits per lane that passed
    count += std::popcount(static_cast<unsigned>(bits)) / 4;
}
```

`reinterpret_cast` to `const __m128i*` is the documented way to call `_mm_loadu_si128` (the type is declared
with `__may_alias__`, so this particular cast is allowed). Summing selected values works the same way: `AND` the
mask with the values (`_mm_and_si128`) and add the result, so lanes that failed contribute zero.

## Which one to use?

- **Vector extensions**: portable across architectures (the same code compiles for ARM NEON), readable, but
  limited to what operators can express.
- **Intrinsics**: full control and every special instruction, but tied to one instruction set.
- **`std::experimental::simd`** (in GCC's `<experimental/simd>`, standardized as `std::simd` in C++26): portable
  types with a fixed or native width. Libraries like Highway, xsimd and Eigen wrap all of this for you.

:::quiz
With SSE2, how many `double` values does one `__m128d` register hold, and how many `float` values fit in a `__m128`?

- [ ] 1 and 2
- [x] 2 and 4
- [ ] 4 and 8
- [ ] 8 and 16

The registers are 128 bits wide: 2 x 64-bit doubles or 4 x 32-bit floats. AVX widens them to 256 bits.
:::

:::quiz
What's wrong with `v2d v = *reinterpret_cast<const v2d*>(data + 1);` for a `double data[]`?

- [ ] Nothing, it's the fastest way to load.
- [x] `data + 1` is generally not 16-byte aligned, and accessing a `double` array through a `v2d` lvalue breaks strict aliasing: undefined behavior either way.
- [ ] Vector types can't be assigned.

Use `std::memcpy(&v, data + 1, sizeof v)` (or `_mm_loadu_pd`); compilers turn it into one unaligned load
instruction, without the UB.
:::

:::exercise Vectorized a*x + b {easy}
Compute `y[i] = a * x[i] + b` for an array of 32-bit integers using a GCC **vector extension** type with 4
`int` lanes (`typedef int v4i __attribute__((vector_size(16)));`). Process 4 elements per iteration (load them
with `std::memcpy`), and handle the remaining `n % 4` elements with a scalar loop.

**Input:** `n a b` (`0 <= n <= 10^6`), then `n` integers. All values and results fit in an `int`.
**Output:** the `n` results separated by spaces (an empty line if `n = 0`).

```cpp starter
#include <cstring>
#include <iostream>
#include <vector>

typedef int v4i __attribute__((vector_size(16)));

int main() {
    std::size_t n;
    int a, b;
    std::cin >> n >> a >> b;
}
```

```cpp solution
#include <cstddef>
#include <cstring>
#include <iostream>
#include <vector>

typedef int v4i __attribute__((vector_size(16)));

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::size_t n;
    int a, b;
    std::cin >> n >> a >> b;
    std::vector<int> x(n), y(n);
    for (auto& v : x) std::cin >> v;
    std::size_t i = 0;
    for (; i + 4 <= n; i += 4) {
        v4i v;
        std::memcpy(&v, x.data() + i, sizeof v);
        const v4i r = v * a + b;                   // a and b are broadcast
        std::memcpy(y.data() + i, &r, sizeof r);
    }
    for (; i < n; ++i) y[i] = a * x[i] + b;         // tail
    for (std::size_t k = 0; k < n; ++k) std::cout << (k ? " " : "") << y[k];
    std::cout << '\n';
}
```

```hint
`v * a + b` works directly: GCC broadcasts the scalars to all four lanes.
```

```hint
Copy the vector back with `std::memcpy(y.data() + i, &r, sizeof r)`; never cast `int*` to `v4i*`.
```

```stdin
6 3 -1
1 2 3 4 5 6
```

```expected
2 5 8 11 14 17
```

```stdin
0 5 5
```

```expected

```

```stdin
3 -2 7
10 -10 0
```

```expected hidden
-13 27 7
```

```stdin
9 1 1
1 2 3 4 5 6 7 8 9
```

```expected hidden
2 3 4 5 6 7 8 9 10
```

```checks
must vector_size :: Use a GCC vector extension type.
must memcpy :: Load and store the vectors with std::memcpy.
```
:::

:::exercise SSE2 dot product {medium}
Implement the dot product with SSE2 intrinsics in exactly this order: an `__m128d` accumulator starting at
zero; for each pair of elements `i, i+1` (while `i + 2 <= n`) add `a[i..i+1] * b[i..i+1]` lane-wise; then
`result = lane0 + lane1`; then add the tail element `a[n-1] * b[n-1]` if `n` is odd. Generate the data with
the course PRNG: all of `a` first, then all of `b`, each `uniform01() - 0.5`.

**Input:** `seed n` (`1 <= n <= 2 * 10^6`).
**Output:** `dot X` printed with `std::setprecision(17)`. The order of every operation is specified, so the
result is determined to the last bit.

```cpp starter
#include <bit>
#include <cstdint>
#include <emmintrin.h>
#include <iomanip>
#include <iostream>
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
#include <bit>
#include <cstddef>
#include <cstdint>
#include <emmintrin.h>
#include <iomanip>
#include <iostream>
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

double dot_sse2(const double* a, const double* b, std::size_t n) {
    __m128d acc = _mm_setzero_pd();
    std::size_t i = 0;
    for (; i + 2 <= n; i += 2) acc = _mm_add_pd(acc, _mm_mul_pd(_mm_loadu_pd(a + i), _mm_loadu_pd(b + i)));
    double result = _mm_cvtsd_f64(acc) + _mm_cvtsd_f64(_mm_unpackhi_pd(acc, acc));
    if (i < n) result += a[i] * b[i];
    return result;
}

int main() {
    std::uint64_t seed;
    std::size_t n;
    std::cin >> seed >> n;
    Rng rng(seed);
    std::vector<double> a(n), b(n);
    for (auto& v : a) v = rng.uniform01() - 0.5;
    for (auto& v : b) v = rng.uniform01() - 0.5;
    std::cout << "dot " << std::setprecision(17) << dot_sse2(a.data(), b.data(), n) << '\n';
}
```

```hint
`_mm_cvtsd_f64(v)` reads lane 0; `_mm_unpackhi_pd(v, v)` moves lane 1 into lane 0 so you can read it the same way.
```

```hint
The tail is added **after** the two lanes are combined. Adding it to lane 0 first would be a different order.
```

```stdin
1 8
```

```expected
dot -0.0062772206709414968
```

```stdin
1 7
```

```expected
dot -0.19641678241006405
```

```stdin
3 1
```

```expected hidden
dot 0.026800123449990495
```

```stdin
42 2000000
```

```expected hidden
dot 135.93615724057244
```

```checks
must _mm_mul_pd :: Multiply with SSE2 intrinsics.
must _mm_add_pd :: Accumulate with SSE2 intrinsics.
```
:::

:::exercise Count and sum above a threshold {medium}
For each query threshold `t`, count the elements `x[i] > t` and sum them, processing 4 `int`s at a time with
SSE2 integer intrinsics: compare with `_mm_cmpgt_epi32`, count the passing lanes from `_mm_movemask_epi8`, and
add the passing values by `AND`-ing them with the mask into a vector accumulator of 32-bit lanes. Handle the
`n % 4` tail with scalar code.

**Input:** `n q` (`1 <= n <= 10^6`, `q <= 20`), then `n` integers in `[-1000, 1000]`, then `q` thresholds.
**Output:** for each threshold `t: count c sum s`. (Each lane sums at most `n/4` values of at most 1000, so the
32-bit lanes can't overflow; combine the lane sums in a `long long`.)

```cpp starter
#include <emmintrin.h>
#include <iostream>
#include <vector>

int main() {
    std::size_t n, q;
    std::cin >> n >> q;
}
```

```cpp solution
#include <bit>
#include <cstddef>
#include <emmintrin.h>
#include <iostream>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::size_t n, q;
    std::cin >> n >> q;
    std::vector<int> x(n);
    for (auto& v : x) std::cin >> v;
    for (std::size_t k = 0; k < q; ++k) {
        int threshold;
        std::cin >> threshold;
        const __m128i t = _mm_set1_epi32(threshold);
        __m128i acc = _mm_setzero_si128();
        long long count = 0;
        std::size_t i = 0;
        for (; i + 4 <= n; i += 4) {
            const __m128i v = _mm_loadu_si128(reinterpret_cast<const __m128i*>(x.data() + i));
            const __m128i mask = _mm_cmpgt_epi32(v, t);
            count += std::popcount(static_cast<unsigned>(_mm_movemask_epi8(mask))) / 4;
            acc = _mm_add_epi32(acc, _mm_and_si128(mask, v));
        }
        alignas(16) int lanes[4];
        _mm_store_si128(reinterpret_cast<__m128i*>(lanes), acc);
        long long sum = static_cast<long long>(lanes[0]) + lanes[1] + lanes[2] + lanes[3];
        for (; i < n; ++i)
            if (x[i] > threshold) {
                ++count;
                sum += x[i];
            }
        std::cout << threshold << ": count " << count << " sum " << sum << '\n';
    }
}
```

```hint
`_mm_cmpgt_epi32` sets a lane to all ones (`-1`) when it passes. `_mm_movemask_epi8` returns one bit per
**byte**, so each passing 32-bit lane contributes 4 set bits.
```

```hint
`mask AND value` is the value in passing lanes and `0` elsewhere, so adding it to an accumulator sums exactly
the selected elements.
```

```stdin
10 3
1 5 -3 8 0 7 2 9 -1 4
0 5 100
```

```expected
0: count 7 sum 36
5: count 3 sum 24
100: count 0 sum 0
```

```stdin
3 2
-1000 1000 0
-1001 1000
```

```expected
-1001: count 3 sum 0
1000: count 0 sum 0
```

```stdin
1 1
7
6
```

```expected hidden
6: count 1 sum 7
```

```stdin
8 2
1000 1000 1000 1000 -1000 -1000 -1000 -1000
999 -1000
```

```expected hidden
999: count 4 sum 4000
-1000: count 4 sum 4000
```

```checks
must _mm_cmpgt_epi32 :: Compare four lanes at once with _mm_cmpgt_epi32.
```
:::
