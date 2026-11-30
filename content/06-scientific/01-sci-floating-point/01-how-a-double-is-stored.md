---
title: How a Double Is Stored
summary: The IEEE 754 binary64 and binary32 formats bit by bit - sign, biased exponent and fraction, the hidden bit, subnormals, infinities and NaNs - inspected with std::bit_cast, hex-float literals and std::numeric_limits.
---

## Why `0.1` is not `0.1`

Every scientific program eventually prints something like this:

```cpp run
#include <iostream>
#include <format>

int main() {
    double x = 0.1 + 0.2;
    std::cout << (x == 0.3) << '\n';
    std::cout << std::format("{:.20f}\n", x);
    std::cout << std::format("{:.20f}\n", 0.3);
}
```

```output
0
0.30000000000000004441
0.29999999999999998890
```

Nothing is broken. A `double` stores numbers in **binary** scientific notation with a fixed number of
binary digits, and `0.1` (like `1/3` in decimal) has an infinitely repeating binary expansion. The
literal `0.1` is rounded to the *nearest* representable number, so are `0.2` and `0.3`, and so is the
result of the addition. The rest of this module is about understanding those roundings well enough to
control them.

Almost every machine you will ever use implements **IEEE 754**, the standard that fixes the formats and
says that `+ - * /` and `sqrt` must be **correctly rounded**: the result is the exact mathematical answer,
rounded once to a representable number. That guarantee is what makes floating point predictable, and it
is why the programs in this track print the same digits on every x86-64 and ARM machine.

## Binary scientific notation

A normal IEEE number is

```
value = (-1)^sign  x  1.fraction (binary)  x  2^(exponent - bias)
```

| Format | C++ type | Bits | Sign | Exponent | Fraction | Bias | Precision |
| --- | --- | --- | --- | --- | --- | --- | --- |
| binary32 | `float` | 32 | 1 | 8 | 23 | 127 | 24 bits (about 7.2 decimal digits) |
| binary64 | `double` | 64 | 1 | 11 | 52 | 1023 | 53 bits (about 15.9 decimal digits) |

- The **sign** bit is 1 for negative numbers.
- The **exponent** field is stored with a **bias** so it is always a non-negative integer: a field of
  `1023` means 2^0, `1024` means 2^1, `1022` means 2^-1.
- The **fraction** (also called the significand field or mantissa) holds the bits after the binary point.
  The leading `1.` is not stored: since a normal number always starts with a 1 bit, IEEE drops it and
  gets one bit of precision for free (the **hidden bit**). So a `double` has 52 stored bits but 53 bits of
  precision.

For example `-6.5` is `-110.1` in binary, which is `-1.101 x 2^2`: sign 1, exponent field `1023 + 2 = 1025`,
fraction `1010000...0`.

## Looking at the bits with `std::bit_cast`

C++20's `std::bit_cast` (in `<bit>`) reinterprets the bytes of one trivially copyable type as another of
the same size, without undefined behavior (unlike pointer casts or reading the inactive member of a union):

```cpp run
#include <bit>
#include <cstdint>
#include <format>
#include <iostream>

void show(double x) {
    const auto bits = std::bit_cast<std::uint64_t>(x);
    const auto sign = bits >> 63;
    const auto exponent = (bits >> 52) & 0x7FF;             // 11 bits
    const auto fraction = bits & ((std::uint64_t{1} << 52) - 1);   // low 52 bits
    std::cout << std::format("{:>6} = {:016x}  sign {}  exponent {} (2^{})  fraction {:013x}\n", x, bits,
                             sign, exponent, static_cast<int>(exponent) - 1023, fraction);
}

int main() {
    show(1.0);
    show(-6.5);
    show(0.1);
    show(1024.0);
}
```

```output
     1 = 3ff0000000000000  sign 0  exponent 1023 (2^0)  fraction 0000000000000
  -6.5 = c01a000000000000  sign 1  exponent 1025 (2^2)  fraction a000000000000
   0.1 = 3fb999999999999a  sign 0  exponent 1019 (2^-4)  fraction 999999999999a
  1024 = 4090000000000000  sign 0  exponent 1033 (2^10)  fraction 0000000000000
```

Read the fraction of `0.1` in hex: `999999999999a`. The pattern `1001 1001 1001 ...` repeats forever, and
the last hex digit was rounded **up** from `9...` to `a`. That is the rounding you saw in the first program:
the stored `0.1` is slightly *larger* than one tenth.

The same works for `float` with `std::uint32_t`, an 8-bit exponent (`>> 23 & 0xFF`, bias 127) and a 23-bit
fraction. `std::bit_cast<double>(bits)` goes the other way and builds a double from a bit pattern.

> **Pitfall:** `*reinterpret_cast<std::uint64_t*>(&x)` and type punning through a `union` are undefined
> behavior in C++ (they happen to work in GCC, which is why old code is full of them). Use `std::bit_cast`
> or `std::memcpy`.

## Hexadecimal floating-point

Decimal is a bad language for binary numbers. Since C++17 you can write **hex-float literals** whose value
is exact: `0x1.8p3` means `1.8` (hex) `x 2^3`, that is `1.5 x 8 = 12`. The exponent after `p` is a
**decimal** power of two. `std::format("{:a}", x)` prints that form (without the `0x`), and so does
`std::hexfloat` on a stream:

```cpp run
#include <format>
#include <iostream>

int main() {
    constexpr double twelve = 0x1.8p3;
    constexpr double tenth = 0x1.999999999999ap-4;     // exactly the double nearest 0.1
    std::cout << twelve << ' ' << (tenth == 0.1) << '\n';
    std::cout << std::format("{:a} {:a} {:a}\n", 0.1, 1.0, -0.75);
    std::cout << std::hexfloat << 1e-3 << '\n';
}
```

```output
12 1
1.999999999999ap-4 1p+0 -1.8p-1
0x1.0624dd2f1a9fcp-10
```

Hex floats are how numerical libraries write constants that must be exact to the last bit (coefficients of
polynomial approximations to `sin`, for instance).

## The special encodings

The exponent fields `0` and `2047` (all ones) are reserved:

| Exponent field | Fraction | Meaning | Value |
| --- | --- | --- | --- |
| `0` | `0` | zero | `+0.0` or `-0.0` (depending on the sign bit) |
| `0` | not `0` | **subnormal** | `(-1)^s x 0.fraction x 2^-1022` (no hidden bit) |
| `1` to `2046` | anything | normal | `(-1)^s x 1.fraction x 2^(e-1023)` |
| `2047` | `0` | infinity | `+inf` or `-inf` |
| `2047` | not `0` | NaN | "not a number" (quiet if the top fraction bit is 1) |

**Subnormals** (also called denormals) fill the gap between the smallest normal number `2^-1022` and zero
with evenly spaced values, the smallest being `2^-1074`. They make `x - y == 0` equivalent to `x == y`
(*gradual underflow*), at the price of losing precision as they get smaller, and on many CPUs arithmetic
on them is dozens of times slower. Zero has two encodings, and NaN has millions (the fraction can carry
a "payload"). The lesson on special values covers how they behave in arithmetic.

```cpp run
#include <bit>
#include <cstdint>
#include <format>
#include <iostream>
#include <limits>

int main() {
    using L = std::numeric_limits<double>;
    for (double x : {0.0, -0.0, L::denorm_min(), L::min(), L::max(), L::infinity(), L::quiet_NaN()})
        std::cout << std::format("{:016x}  {}\n", std::bit_cast<std::uint64_t>(x), x);
}
```

```output
0000000000000000  0
8000000000000000  -0
0000000000000001  5e-324
0010000000000000  2.2250738585072014e-308
7fefffffffffffff  1.7976931348623157e+308
7ff0000000000000  inf
7ff8000000000000  nan
```

## `std::numeric_limits`

`<limits>` describes every arithmetic type. For floating-point types the important members are:

| Member | `double` | Meaning |
| --- | --- | --- |
| `digits` | `53` | bits of precision (including the hidden bit) |
| `digits10` | `15` | decimal digits that always survive decimal -> double -> decimal |
| `max_digits10` | `17` | decimal digits needed so double -> decimal -> double is exact |
| `epsilon()` | `2^-52` | gap between `1.0` and the next double (next lesson) |
| `min()` | `2^-1022` | smallest **positive normal** number |
| `denorm_min()` | `2^-1074` | smallest positive subnormal |
| `lowest()` | `-max()` | most negative finite value |
| `max()` | `(2 - 2^-52) x 2^1023` | largest finite value, about `1.8e308` |
| `infinity()`, `quiet_NaN()` | | the special values (check `has_infinity`, `has_quiet_NaN`) |
| `is_iec559` | `true` | the type really is IEEE 754 |
| `min_exponent`, `max_exponent` | `-1021`, `1024` | exponent range in the "`0.1xxx x 2^e`" convention |

```cpp run
#include <iostream>
#include <limits>

template <typename T>
void describe(const char* name) {
    using L = std::numeric_limits<T>;
    std::cout << name << ": digits " << L::digits << ", digits10 " << L::digits10 << ", max_digits10 "
              << L::max_digits10 << ", epsilon " << L::epsilon() << ", min " << L::min() << ", max "
              << L::max() << ", iec559 " << L::is_iec559 << '\n';
}

int main() {
    describe<float>("float");
    describe<double>("double");
}
```

```output
float: digits 24, digits10 6, max_digits10 9, epsilon 1.19209e-07, min 1.17549e-38, max 3.40282e+38, iec559 1
double: digits 53, digits10 15, max_digits10 17, epsilon 2.22045e-16, min 2.22507e-308, max 1.79769e+308, iec559 1
```

> **Pitfall:** `std::numeric_limits<double>::min()` is **not** the most negative double. It is the
> smallest positive normal number (`2.2e-308`). A "find the maximum" loop that starts from `min()` fails
> for all-negative data; start from `lowest()` (or `-infinity()`) instead. For integer types `min()` *is*
> the most negative value, which is where the confusion comes from.

## Portable decomposition: `frexp`, `ldexp`, `ilogb`

`<cmath>` has functions that take a number apart without touching bits, and they also work for `long
double` and for formats that aren't IEEE:

- `std::frexp(x, &e)` returns `m` with `0.5 <= |m| < 1` and sets `e` so that `x == m * 2^e`.
- `std::ldexp(m, e)` (or `std::scalbn`) computes `m * 2^e` exactly (unless it overflows or underflows).
- `std::ilogb(x)` returns the unbiased exponent in the `1.xxx` convention: `ilogb(1.0) == 0`,
  `ilogb(0.1) == -4`. It handles subnormals correctly (`ilogb(denorm_min()) == -1074`).

```cpp run
#include <cmath>
#include <iostream>

int main() {
    int e = 0;
    double m = std::frexp(48.0, &e);              // 48 = 0.75 * 2^6
    std::cout << m << " * 2^" << e << '\n';
    std::cout << std::ldexp(0.75, 6) << ' ' << std::ilogb(48.0) << ' ' << std::ilogb(0.1) << '\n';
}
```

```output
0.75 * 2^6
48 5 -4
```

:::quiz
What is stored in the exponent field of the `double` `1.0`?

- [ ] `0`
- [ ] `1`
- [x] `1023`
- [ ] `1024`

`1.0 = 1.0 x 2^0`, and the field stores `0 + bias = 1023`, which is `0x3ff`. The bit pattern of `1.0` is
`3ff0000000000000`.
:::

:::quiz
Which statements about `std::numeric_limits<double>` are true?

- [x] `lowest()` is the most negative finite double.
- [ ] `min()` is the most negative finite double.
- [x] `digits` is 53 even though only 52 fraction bits are stored.
- [x] `denorm_min()` is smaller than `min()`.

`min()` is the smallest positive *normal* number. The hidden bit gives 53 bits of precision from 52
stored bits, and subnormals extend the range below `min()` down to `denorm_min() = 2^-1074`.
:::

:::exercise Decode a double {easy}
Read doubles from standard input until it ends. For each one print its three IEEE 754 fields:

```
sign=S exponent=E fraction=FFFFFFFFFFFFF
```

where `S` is the sign bit (`0` or `1`), `E` is the **biased** exponent field as a decimal number
(`0` to `2047`) and `FFFFFFFFFFFFF` is the 52-bit fraction as exactly 13 lowercase hex digits (with
leading zeros).

Use `std::bit_cast` to get the bits.

```cpp starter
#include <bit>
#include <cstdint>
#include <format>
#include <iostream>

int main() {
    double x;
    while (std::cin >> x) {
        // split std::bit_cast<std::uint64_t>(x) into its fields
    }
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <format>
#include <iostream>

int main() {
    double x;
    while (std::cin >> x) {
        const auto bits = std::bit_cast<std::uint64_t>(x);
        const auto sign = bits >> 63;
        const auto exponent = (bits >> 52) & 0x7FF;
        const auto fraction = bits & 0xFFFFFFFFFFFFFull;
        std::cout << std::format("sign={} exponent={} fraction={:013x}\n", sign, exponent, fraction);
    }
}
```

```hint
The sign is bit 63, the exponent is the 11 bits above bit 51, and the fraction is the low 52 bits:
`bits & 0xFFFFFFFFFFFFF` (13 hex `F`s).
```

```hint
`std::format("{:013x}", v)` prints `v` in lowercase hex, zero-padded to 13 characters.
```

```stdin
1.5
-6.5
0.1
```

```expected
sign=0 exponent=1023 fraction=8000000000000
sign=1 exponent=1025 fraction=a000000000000
sign=0 exponent=1019 fraction=999999999999a
```

```stdin
1
-0
1e300
3.75
```

```expected hidden
sign=0 exponent=1023 fraction=0000000000000
sign=1 exponent=0 fraction=0000000000000
sign=0 exponent=2019 fraction=7e43c8800759c
sign=0 exponent=1024 fraction=e000000000000
```

```checks
must bit_cast :: Use std::bit_cast to read the bits.
```
:::

:::exercise Classify a bit pattern {medium}
Each input line holds a 64-bit pattern as 16 hex digits. Decide what `double` it encodes **using only the
fields** (sign, exponent, fraction), as in the table of special encodings, and print one line:

| Encoding | Output |
| --- | --- |
| zero | `+zero` or `-zero` |
| subnormal | `+subnormal` or `-subnormal` |
| normal | `+normal 2^K` or `-normal 2^K`, where `K` is the unbiased exponent (field minus 1023) |
| infinity | `+infinity` or `-infinity` |
| NaN | `nan` (no sign) |

Read the patterns with `std::cin >> std::hex >> bits` into a `std::uint64_t`.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t bits;
    while (std::cin >> std::hex >> bits) {
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t bits;
    while (std::cin >> std::hex >> bits) {
        const char sign = (bits >> 63) ? '-' : '+';
        const int exponent = static_cast<int>((bits >> 52) & 0x7FF);
        const std::uint64_t fraction = bits & 0xFFFFFFFFFFFFFull;
        if (exponent == 0x7FF) {
            if (fraction != 0) std::cout << "nan\n";
            else std::cout << sign << "infinity\n";
        } else if (exponent == 0) {
            std::cout << sign << (fraction == 0 ? "zero" : "subnormal") << '\n';
        } else {
            std::cout << sign << "normal 2^" << std::dec << exponent - 1023 << '\n';
        }
    }
}
```

```hint
Exponent field `0x7FF` means infinity (fraction 0) or NaN (fraction not 0). Exponent field 0 means zero
(fraction 0) or subnormal.
```

```hint
After `std::cin >> std::hex`, the stream stays in hex mode, and so would `std::cout` if you sent it
`std::hex`. Print the exponent with plain `std::cout << value` (decimal is the default for `cout`).
```

```stdin
3ff0000000000000
c010000000000000
0000000000000000
8000000000000000
7ff0000000000000
```

```expected
+normal 2^0
-normal 2^2
+zero
-zero
+infinity
```

```stdin
0000000000000001
800fffffffffffff
7ff8000000000000
fff0000000000000
0010000000000000
7fefffffffffffff
fff0000000000001
```

```expected hidden
+subnormal
-subnormal
nan
-infinity
+normal 2^-1022
+normal 2^1023
nan
```

```checks
must >>\s*52 :: Extract the exponent field by shifting the bits right by 52.
mustnot fpclassify|isnan|isinf :: Decide from the bit fields, not with <cmath> classification functions.
```
:::

:::exercise Powers of two from bits {medium}
Read integers `k` until the input ends. For each, **build** the double `2^k` directly from its bit pattern
with `std::bit_cast<double>` (no `pow`, `ldexp` or multiplication loops) and print it with
`std::format("{}", x)`, which prints the shortest decimal string that converts back to exactly `x`.

- For `-1022 <= k <= 1023` the number is normal: exponent field `k + 1023`, fraction 0.
- For `-1074 <= k < -1022` it is subnormal: exponent field 0 and a single fraction bit. Which one?
- For `k > 1023` print `inf`, and for `k < -1074` print `0` (the true value rounds to infinity or zero).

```cpp starter
#include <bit>
#include <cstdint>
#include <format>
#include <iostream>

int main() {
    long long k;
    while (std::cin >> k) {
    }
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <format>
#include <iostream>
#include <limits>

double power_of_two(long long k) {
    if (k > 1023) return std::numeric_limits<double>::infinity();
    if (k < -1074) return 0.0;
    std::uint64_t bits;
    if (k >= -1022) bits = static_cast<std::uint64_t>(k + 1023) << 52;
    else bits = std::uint64_t{1} << (k + 1074);    // subnormal: value = fraction * 2^-1074
    return std::bit_cast<double>(bits);
}

int main() {
    long long k;
    while (std::cin >> k) std::cout << std::format("{}\n", power_of_two(k));
}
```

```hint
A subnormal's value is `fraction x 2^-1074` (that's `0.fraction x 2^-1022` with the 52 fraction bits read as
an integer). So `2^k` needs fraction bit number `k + 1074`.
```

```stdin
0
10
-1
-4
```

```expected
1
1024
0.5
0.0625
```

```stdin
1023
1024
-1022
-1023
-1074
-1075
53
```

```expected hidden
8.98846567431158e+307
inf
2.2250738585072014e-308
1.1125369292536007e-308
5e-324
0
9007199254740992
```

```checks
must bit_cast\s*<\s*double :: Build the value with std::bit_cast<double>.
mustnot \bpow\s*\(|ldexp|scalbn|exp2 :: Construct the bits yourself instead of calling pow/ldexp.
```
:::
