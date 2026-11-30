---
title: Quantization and Low-Precision Numbers
summary: Store weights in 8 bits with a scale and zero point, multiply int8 matrices with int32 accumulation, measure the dequantization error, and convert float32 to bfloat16 and float16 by bit manipulation with round-to-nearest-even.
---

A 7-billion-parameter model in 32-bit floats is 28 GB. In 16-bit floats it is 14 GB, in 8-bit integers
7 GB, in llama.cpp's 4-bit formats about 4 GB, which fits on a laptop. Smaller numbers also mean less
memory traffic per token (and the previous lessons showed that memory traffic is usually the bottleneck),
and integer SIMD instructions (x86 VNNI, ARM `sdot`) do more multiply-adds per cycle than float ones.
**Quantization** trades a little accuracy for all of that.

## Symmetric int8 quantization

Map real values `x` to integers `q` in `[-127, 127]` with a single **scale**:

```
scale = max|x| / 127
q     = clamp(round(x / scale), -127, 127)
x_hat = q * scale                       (dequantized value)
```

The largest-magnitude value maps to `±127`, zero maps to exactly `0`, and each value is off by at most
`scale / 2` (half a step). We use `-127` rather than `-128` as the lower bound to keep the range
symmetric, which simplifies the matmul below; most libraries do the same for weights.

The scale can be per **tensor** (one scale for all weights), per **channel** (one per output row of a
weight matrix, the usual choice for weights because rows can have very different ranges), or per
**block** (ggml's `Q8_0` stores blocks of 32 values with one 16-bit float scale `d = max|x| / 127` each,
so an outlier only hurts its own block).

## Affine (asymmetric) quantization

Activations after a ReLU are all non-negative; spending half of the int8 codes on negative values wastes
them. **Affine** quantization adds a **zero point** so that the code range covers `[min, max]`:

```
lo = min(min(x), 0)         hi = max(max(x), 0)        (the range must contain 0)
scale      = (hi - lo) / 255
zero_point = clamp(round(-lo / scale), 0, 255)
q          = clamp(round(x / scale) + zero_point, 0, 255)       (uint8)
x_hat      = (q - zero_point) * scale
```

Why must the range contain 0? Because zero has to be represented **exactly**: padding in convolutions,
masked positions and ReLU outputs are zeros, and if 0 became `0.0037` every padded pixel would add a
bias. With the zero point, real 0 is the integer `zero_point` exactly.

This is the scheme of ONNX's `QuantizeLinear`/`DequantizeLinear` and `QLinearMatMul`, PyTorch's
`quint8` tensors (fbgemm on x86, qnnpack/XNNPACK on ARM), and TFLite's int8 models.

## Quantized matrix multiplication

With symmetric quantization, `A ≈ sA * qA` and `B ≈ sB * qB`, so

```
C[i][j] = sum_k A[i][k] B[k][j]  ≈  sA * sB * sum_k qA[i][k] * qB[k][j]
```

The sum is pure **integer** arithmetic. Each product of two int8 values fits in 16 bits (at most
`127 * 127 = 16129`), so the sum is accumulated in **int32**: it can't overflow until `K` exceeds
`2^31 / 16129`, about 133,000 terms. After the integer GEMM, one float multiply per output element
dequantizes it. (A fully integer pipeline would instead **requantize** the int32 result to int8 with
the output's scale, so the next layer also gets int8 input; TensorRT and TFLite do that.)

```cpp run
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

struct QTensor {
    std::vector<std::int8_t> q;
    double scale;
};

QTensor quantize_symmetric(const std::vector<double>& x) {
    double amax = 0;
    for (double v : x) amax = std::max(amax, std::abs(v));
    QTensor t{{}, amax > 0 ? amax / 127 : 1.0};
    for (double v : x) t.q.push_back(static_cast<std::int8_t>(std::clamp(std::round(v / t.scale), -127.0, 127.0)));
    return t;
}

int main() {
    const int M = 2, K = 4, N = 3;
    std::vector<double> a{0.8, -0.25, 0.6, 1.27,
                          -0.4, 0.33, -1.1, 0.05};
    std::vector<double> b{0.3, -0.7, 0.2,
                          0.95, 0.1, -0.4,
                          -0.6, 0.45, 0.8,
                          0.12, -0.33, 0.5};
    QTensor qa = quantize_symmetric(a), qb = quantize_symmetric(b);
    double max_err = 0;
    for (int i = 0; i < M; ++i) {
        for (int j = 0; j < N; ++j) {
            std::int32_t acc = 0;                          // int32 accumulator
            double ref = 0;
            for (int k = 0; k < K; ++k) {
                acc += std::int32_t{qa.q[i * K + k]} * std::int32_t{qb.q[k * N + j]};
                ref += a[i * K + k] * b[k * N + j];
            }
            double c = qa.scale * qb.scale * acc;          // dequantize once per element
            max_err = std::max(max_err, std::abs(c - ref));
            std::cout << std::format("C[{}][{}]: int32 acc {:6} -> {:>7}   float reference {:>7}\n", i, j, acc,
                                     fmt(c, 4), fmt(ref, 4));
        }
    }
    std::cout << "max |error| = " << fmt(max_err, 4) << '\n';
}
```

```output
C[0][0]: int32 acc  -2743 -> -0.2052   float reference -0.2051
C[0][1]: int32 acc  -9833 -> -0.7355   float reference -0.7341
C[0][2]: int32 acc  18414 ->  1.3774   float reference  1.3750
C[1][0]: int32 acc  11471 ->  0.8581   float reference  0.8595
C[1][1]: int32 acc  -2631 -> -0.1968   float reference -0.1985
C[1][2]: int32 acc -14264 -> -1.0670   float reference -1.0670
max |error| = 0.0024
```

The errors are a few thousandths, because one scale per tensor is coarse; per-channel scales and larger `K`
(errors partly cancel in long sums) do better. Real int8 inference typically loses well under 1% accuracy
on CNNs, and LLMs usually keep their quality down to about 4 bits per weight with block-wise scales.

> **Pitfall:** `std::int8_t * std::int8_t` is computed in `int` (integer promotion), so it doesn't
> overflow. But storing the sum in an `int16_t`, or `std::uint8_t` arithmetic on zero-point-shifted
> values, does. SIMD instructions have the same trap: x86's `pmaddubsw` multiplies unsigned by signed
> 8-bit values and **saturates** pairs to 16 bits, which is why some kernels limit weights to 7 bits.

## Low-precision floats: fp16 and bf16

Training and GPU inference mostly use 16-bit **floats** instead of integers:

| Format | Sign | Exponent | Mantissa | Range | Precision |
| --- | --- | --- | --- | --- | --- |
| float32 | 1 | 8 (bias 127) | 23 | ~`1e±38` | ~7 digits |
| **bfloat16** | 1 | 8 (bias 127) | 7 | same as float32 | ~2-3 digits |
| **float16** (IEEE half) | 1 | 5 (bias 15) | 10 | max 65504 | ~3-4 digits |

**bfloat16** ("brain float", from Google) is simply the **top 16 bits of a float32**: same exponent, so
any float32 value is in range, and training rarely overflows. **float16** keeps more mantissa bits but
overflows above 65504, so fp16 training needs loss scaling.

Converting float32 to bf16 by **truncating** the low 16 bits would always round toward zero, a bias that
accumulates. Hardware and libraries round to **nearest, ties to even** (RNE), and the bit trick is
elegant:

```cpp
std::uint16_t float_to_bf16(float f) {
    std::uint32_t bits = std::bit_cast<std::uint32_t>(f);
    if ((bits & 0x7FFFFFFFu) > 0x7F800000u)              // NaN: keep it a (quiet) NaN
        return static_cast<std::uint16_t>((bits >> 16) | 0x0040u);
    std::uint32_t lsb = (bits >> 16) & 1u;                // lowest bit that survives
    bits += 0x7FFFu + lsb;                                // round to nearest, ties to even
    return static_cast<std::uint16_t>(bits >> 16);
}
float bf16_to_float(std::uint16_t h) { return std::bit_cast<float>(std::uint32_t{h} << 16); }
```

Why it works: the discarded low half is a number from `0x0000` to `0xFFFF`. Adding `0x7FFF` carries into
the kept half exactly when the discarded part is **more than half** (`> 0x8000`). When it is exactly
half (`0x8000`), adding `0x7FFF + lsb` carries only if the kept part is odd, which rounds it up to
even. A carry out of the mantissa correctly bumps the exponent, and the largest finite floats round up
to the infinity pattern `0x7F80`, which is the right RNE answer.

`std::bit_cast` (C++20, `<bit>`) reinterprets the bits of a value as another type of the same size. It
replaces the old `memcpy` and `union` tricks; casting a `float*` to `std::uint32_t*` and dereferencing
it is undefined behavior (it breaks the strict aliasing rule).

float16 conversion follows the same principle but the exponent must be **re-biased** (127 to 15), values
too large become infinity, and values too small become **subnormal** halves with a variable amount of
mantissa shifted out. You'll build it in the challenges. (C++23 adds `std::float16_t` and
`std::bfloat16_t` in `<stdfloat>`; GCC supports them on x86-64, but you still need to understand the
bits to write a quantized file loader.)

:::quiz
Symmetric int8 quantization of `[0.5, -2.54, 1.0]`. What are the scale and the quantized values?

- [ ] scale `0.02`, values `25 -128 50`
- [x] scale `0.02`, values `25 -127 50`
- [ ] scale `0.01`, values `50 -254 100`
- [ ] scale `0.04`, values `13 -64 25`

`max|x| = 2.54`, so `scale = 2.54 / 127 = 0.02`. Then `0.5 / 0.02 = 25`, `-2.54 / 0.02 = -127` and
`1.0 / 0.02 = 50`. All three are exact multiples of the scale, so they dequantize exactly (up to the
binary representation of 0.02); in general the error is at most half a step, `0.01`.
:::

:::quiz
Which float32 bit patterns does `float_to_bf16` turn into bf16 `0x3F80` (the value 1.0)? (Select all
that apply.)

- [x] `0x3F800000` (exactly 1.0)
- [x] `0x3F807FFF` (slightly above 1, discarded part below half)
- [x] `0x3F808000` (exactly halfway; kept part `0x3F80` is even)
- [ ] `0x3F818000` (exactly halfway; kept part `0x3F81` is odd)

For `0x3F808000`: `lsb = 0`, `0x3F808000 + 0x7FFF = 0x3F80FFFF`, top half `0x3F80`. For `0x3F818000`:
`lsb = 1`, `+ 0x8000` gives `0x3F820000`, so it rounds up to the even `0x3F82`.
:::

:::exercise Symmetric int8 quantization {easy}
Quantize a vector with one symmetric int8 scale and report the worst dequantization error.

`scale = max|x| / 127` (use `scale = 1` if all values are 0), `q = clamp(round(x / scale), -127, 127)`
with `std::round` (halves away from zero), error `= |x - q * scale|`.

**Input:** `n`, then `n` real numbers.
**Output:**

```
scale: S        (6 decimals)
q: q1 q2 ...
max error: E    (6 decimals)
```

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<double> x(n);
    for (auto& v : x) std::cin >> v;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<double> x(n);
    for (auto& v : x) std::cin >> v;
    double amax = 0;
    for (double v : x) amax = std::max(amax, std::abs(v));
    double scale = amax > 0 ? amax / 127 : 1.0;
    std::cout << "scale: " << fmt(scale, 6) << "\nq:";
    double err = 0;
    for (double v : x) {
        double q = std::clamp(std::round(v / scale), -127.0, 127.0);
        std::cout << ' ' << static_cast<int>(q);
        err = std::max(err, std::abs(v - q * scale));
    }
    std::cout << "\nmax error: " << fmt(err, 6) << '\n';
}
```

```hint
Find `max|x|` with `std::abs` first; only then can you compute the scale and quantize.
```

```stdin
5
0.31 -1.7 0.02 1.05 -0.66
```

```expected
scale: 0.013386
q: 23 -127 1 78 -49
max error: 0.006614
```

```stdin
3
0 0 0
```

```expected
scale: 1.000000
q: 0 0 0
max error: 0.000000
```

```stdin
6
12.7 -3.33 0.049 6.2 -12.6 0.7
```

```expected hidden
scale: 0.100000
q: 127 -33 0 62 -126 7
max error: 0.049000
```
:::

:::exercise Affine uint8 quantization {medium}
Quantize a vector to `uint8` with a scale and a zero point, then dequantize it.

```
lo = min(min(x), 0), hi = max(max(x), 0), scale = (hi - lo) / 255   (scale = 1 if hi == lo)
zero_point = clamp(round(-lo / scale), 0, 255)
q = clamp(round(x / scale) + zero_point, 0, 255)
x_hat = (q - zero_point) * scale
```

Use `std::round`.

**Input:** `n`, then `n` real numbers.
**Output:**

```
scale: S             (6 decimals)
zero_point: Z
q: q1 q2 ...
dequantized: d1 d2 ... (4 decimals each)
max error: E         (6 decimals)
```

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<double> x(n);
    for (auto& v : x) std::cin >> v;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<double> x(n);
    for (auto& v : x) std::cin >> v;
    double lo = 0, hi = 0;
    for (double v : x) lo = std::min(lo, v), hi = std::max(hi, v);
    double scale = hi > lo ? (hi - lo) / 255 : 1.0;
    int zp = static_cast<int>(std::clamp(std::round(-lo / scale), 0.0, 255.0));
    std::vector<int> q;
    for (double v : x) q.push_back(static_cast<int>(std::clamp(std::round(v / scale) + zp, 0.0, 255.0)));

    std::cout << "scale: " << fmt(scale, 6) << "\nzero_point: " << zp << "\nq:";
    for (int v : q) std::cout << ' ' << v;
    std::cout << "\ndequantized:";
    double err = 0;
    for (int i = 0; i < n; ++i) {
        double back = (q[i] - zp) * scale;
        err = std::max(err, std::abs(back - x[i]));
        std::cout << ' ' << fmt(back, 4);
    }
    std::cout << "\nmax error: " << fmt(err, 6) << '\n';
}
```

```hint
Starting `lo` and `hi` at `0` (instead of at `x[0]`) automatically extends the range to contain zero.
```

```hint
For all-positive data `lo = 0`, so the zero point is `0` and the full `0..255` range covers `[0, max]`.
```

```stdin
5
-1.0 0.5 2.0 3.1 -0.2
```

```expected
scale: 0.016078
zero_point: 62
q: 0 93 186 255 50
dequantized: -0.9969 0.4984 1.9937 3.1031 -0.1929
max error: 0.007059
```

```stdin
4
0.3 1.2 2.55 0.07
```

```expected
scale: 0.010000
zero_point: 0
q: 30 120 255 7
dequantized: 0.3000 1.2000 2.5500 0.0700
max error: 0.000000
```

```stdin
4
-5.1 -0.4 -2.2 -3.3
```

```expected hidden
scale: 0.020000
zero_point: 255
q: 0 235 145 90
dequantized: -5.1000 -0.4000 -2.2000 -3.3000
max error: 0.000000
```

```stdin
2
0 0
```

```expected hidden
scale: 1.000000
zero_point: 0
q: 0 0
dequantized: 0.0000 0.0000
max error: 0.000000
```
:::

:::exercise float32 to bfloat16 {medium}
Convert float32 bit patterns to bfloat16 with round-to-nearest-even, and back.

Rules: if the input is a NaN (`(bits & 0x7FFFFFFF) > 0x7F800000`), the result is `(bits >> 16) | 0x0040`.
Otherwise add `0x7FFF + ((bits >> 16) & 1)` and keep the top 16 bits. Converting back puts the 16 bits
in the top half of a float32.

**Input:** `q`, then `q` float32 bit patterns in hexadecimal (like `3f800000`).
**Output:** for each, `bf16 HHHH -> float32 FFFFFFFF`, both in lowercase hex with leading zeros
(4 and 8 digits).

```cpp starter
#include <cstdint>
#include <format>
#include <iostream>

int main() {
    int q;
    std::cin >> q;
    while (q--) {
        std::uint32_t bits;
        std::cin >> std::hex >> bits;
    }
}
```

```cpp solution
#include <cstdint>
#include <format>
#include <iostream>

std::uint16_t to_bf16(std::uint32_t bits) {
    if ((bits & 0x7FFFFFFFu) > 0x7F800000u) return static_cast<std::uint16_t>((bits >> 16) | 0x0040u);
    std::uint32_t lsb = (bits >> 16) & 1u;
    bits += 0x7FFFu + lsb;
    return static_cast<std::uint16_t>(bits >> 16);
}

int main() {
    int q;
    std::cin >> q;
    while (q--) {
        std::uint32_t bits;
        std::cin >> std::hex >> bits;
        std::uint16_t h = to_bf16(bits);
        std::uint32_t back = std::uint32_t{h} << 16;
        std::cout << std::format("bf16 {:04x} -> float32 {:08x}\n", h, back);
    }
}
```

```hint
`std::cin >> std::hex >> bits` reads hexadecimal. `std::format("{:04x}", v)` prints lowercase hex padded
with zeros to 4 digits.
```

```hint
Check for NaN **before** rounding: adding `0x7FFF` to a NaN whose payload is only in the low bits would
turn it into infinity.
```

```stdin
4
3f800000
3f808000
3f818000
40490fdb
```

```expected
bf16 3f80 -> float32 3f800000
bf16 3f80 -> float32 3f800000
bf16 3f82 -> float32 3f820000
bf16 4049 -> float32 40490000
```

```stdin
4
3f80ffff
7f7fffff
ff800000
00000001
```

```expected
bf16 3f81 -> float32 3f810000
bf16 7f80 -> float32 7f800000
bf16 ff80 -> float32 ff800000
bf16 0000 -> float32 00000000
```

```stdin
4
7f800001
bf8c0000
80000000
3eaaaaab
```

```expected hidden
bf16 7fc0 -> float32 7fc00000
bf16 bf8c -> float32 bf8c0000
bf16 8000 -> float32 80000000
bf16 3eab -> float32 3eab0000
```
:::
