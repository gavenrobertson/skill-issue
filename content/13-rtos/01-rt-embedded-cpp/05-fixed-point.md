---
title: Fixed-Point Arithmetic
summary: Representing fractions in integers with Q formats, Q15 and Q16.16, adding and multiplying with widening, rounding and saturation, dividing, converting to and from decimal exactly, and when a hardware FPU changes the picture.
---

## Why not just use float?

Many microcontrollers have no floating-point unit. Cortex-M0, M0+ and M3 cores don't; Cortex-M4F and
M33 parts usually have a single-precision FPU; some Cortex-M7 parts add double precision. Without an FPU,
every `float` operation is a library call costing tens of cycles or more, and `double` is worse. Even with
an FPU:

- `double` arithmetic is still done in software on a single-precision FPU, and a stray `3.0` literal
  (instead of `3.0f`) silently promotes a whole expression to `double`;
- the FPU's 32 extra registers make context switches and interrupt entry more expensive (Cortex-M uses
  **lazy stacking** to reserve space for them but save them only if the handler actually uses the FPU);
- results can differ between optimization levels and compilers, which makes host testing harder.

Signal processing, control loops and sensor math were done in **fixed point** long before MCUs had FPUs,
and still are where it matters.

## Q formats

A fixed-point number is an integer with an implied scale factor of `2^-n`. The notation **Qm.n** means `m`
integer bits (plus a sign bit for signed formats, by the common convention) and `n` fractional bits.

| Format | Storage | Value of raw integer `r` | Range | Resolution |
| --- | --- | --- | --- | --- |
| Q15 (Q0.15) | `std::int16_t` | `r / 32768` | `-1` to `1 - 2^-15` | about `0.0000305` |
| Q31 | `std::int32_t` | `r / 2^31` | `-1` to `1 - 2^-31` | about `4.7e-10` |
| Q16.16 | `std::int32_t` | `r / 65536` | `-32768` to `32768 - 2^-16` | about `0.0000153` |
| Q8.8 | `std::int16_t` | `r / 256` | `-128` to `128 - 1/256` | `0.0039` |

So `0.5` in Q15 is `16384`, `-0.25` is `-8192`, and `1.0` **cannot be represented** (the largest value is
`32767 / 32768`). In Q16.16, `3.25` is `3 * 65536 + 16384 = 212992`.

Converting a constant: `raw = round(x * 2^n)`. Do it at compile time:

```cpp
constexpr std::int16_t to_q15(double x) {        // only ever called in constant expressions
    double scaled = x * 32768.0;
    return static_cast<std::int16_t>(scaled >= 0 ? scaled + 0.5 : scaled - 0.5);
}
constexpr std::int16_t kAlpha = to_q15(0.125);   // 4096, computed by the compiler
```

## Adding: same format, watch for overflow

Two numbers in the same Q format add as plain integers: `a/2^n + b/2^n = (a + b)/2^n`. The sum of two Q15
values can leave the range (`0.75 + 0.5 = 1.25`), and plain integer wraparound turns it into a large
**negative** number: an audio click, or a motor command flipping direction. DSP code therefore
**saturates**: the result is clamped to the largest or smallest representable value. Compute in a wider
type, then clamp:

```cpp
std::int16_t q15_add_sat(std::int16_t a, std::int16_t b) {
    std::int32_t s = std::int32_t{a} + b;            // cannot overflow in 32 bits
    return static_cast<std::int16_t>(std::clamp<std::int32_t>(s, -32768, 32767));
}
```

Cortex-M4 and up have instructions for exactly this (`QADD`, `QADD16`, `SSAT`), and CMSIS-DSP exposes them
through functions such as `arm_add_q15`.

## Multiplying: widen, shift back, round

The product of two Q15 values has 30 fractional bits: `(a/2^15)(b/2^15) = ab/2^30`. To get back to Q15,
multiply in 32 bits and shift right by 15. Plain shifting **truncates toward minus infinity** (since C++20,
`>>` on a negative number is defined as an arithmetic shift, which is floor division by a power of two).
Adding half an LSB first, `1 << 14`, makes it **round to nearest** (with exact halves rounded up):

```cpp run
#include <algorithm>
#include <cstdint>
#include <cstdio>

std::int16_t q15_mul(std::int16_t a, std::int16_t b) {
    std::int32_t p = std::int32_t{a} * b;            // Q30
    p = (p + (1 << 14)) >> 15;                       // round to nearest, back to Q15
    return static_cast<std::int16_t>(std::clamp<std::int32_t>(p, -32768, 32767));
}

std::int16_t q15_mul_trunc(std::int16_t a, std::int16_t b) {
    return static_cast<std::int16_t>((std::int32_t{a} * b) >> 15);
}

int main() {
    const std::int16_t half = 16384, third = 10923, minus_one = -32768;
    std::printf("0.5 * 0.5        = %6d (expect 8192)\n", q15_mul(half, half));
    std::printf("third * third    = %6d rounded, %6d truncated\n", q15_mul(third, third), q15_mul_trunc(third, third));
    std::printf("-third * third   = %6d rounded, %6d truncated\n", q15_mul(-third, third), q15_mul_trunc(-third, third));
    std::printf("-1 * -1          = %6d (saturated: +1 is not representable)\n", q15_mul(minus_one, minus_one));
}
```

```output
0.5 * 0.5        =   8192 (expect 8192)
third * third    =   3641 rounded,   3641 truncated
-third * third   =  -3641 rounded,  -3642 truncated
-1 * -1          =  32767 (saturated: +1 is not representable)
```

Truncation biases every result downward by half an LSB on average. In a filter that runs thousands of
times a second, that bias accumulates into a measurable DC offset, which is why DSP code rounds.

`-1 * -1` is the one Q15 product that overflows: `+1.0` doesn't exist in Q15. Saturating multiply
instructions handle it; hand-written code must clamp.

Mixed formats work the same way. Multiplying Q16.16 by Q16.16 gives Q32.32 in a 64-bit integer; shift right
by 16 to get Q16.16. Multiplying a Q15 coefficient by a Q16.16 sample gives Q16.31; shift right by 15.

> **Pitfall:** Shifting right **before** multiplying (`(a >> 8) * (b >> 7)`) avoids the wide type but throws
> away precision, often all of it for small values. Widen first, shift once at the end.

## Dividing

`a / b` with both in Qn would cancel the scale factors. Pre-shift the dividend: `(std::int64_t{a} << n) / b`
gives a Qn quotient (truncated toward zero by C++ division). Division is slow on small cores (Cortex-M0 has
no divide instruction at all), so code that divides by a constant multiplies by its reciprocal instead.

## Printing fixed-point numbers exactly

Converting to `double` to print is fine on a PC, but it isn't needed: a Q16.16 value is an integer part plus
`frac / 65536`, and `frac * 1000000 / 65536` gives six decimal digits with integer math. Rounding, signs and
carries must be handled explicitly, as in this example (it rounds to 4 decimals, half up on the magnitude):

```cpp run
#include <cstdint>
#include <cstdio>
#include <cstdlib>

void print_q16(std::int32_t raw) {
    std::int64_t mag = std::llabs(std::int64_t{raw});
    std::int64_t scaled = (mag * 10000 * 2 + 65536) / (2 * 65536);   // magnitude * 10^4, rounded
    const char* sign = (raw < 0 && scaled != 0) ? "-" : "";
    std::printf("raw %11d = %s%lld.%04lld\n", raw, sign, static_cast<long long>(scaled / 10000),
                static_cast<long long>(scaled % 10000));
}

int main() {
    print_q16(212992);        // 3.25
    print_q16(-98304);        // -1.5
    print_q16(205887);        // pi, as close as Q16.16 gets
    print_q16(1);             // the smallest positive value
    print_q16(-3);            // rounds to zero: no "-0.0000"
}
```

```output
raw      212992 = 3.2500
raw      -98304 = -1.5000
raw      205887 = 3.1416
raw           1 = 0.0000
raw          -3 = 0.0000
```

:::quiz
What is `0.75` in Q15, and what does `0.75 + 0.75` give with saturating addition?

- [ ] `24576`; `49152`
- [x] `24576`; `32767`
- [ ] `24576`; `-16384`
- [ ] `0.75` cannot be represented in Q15

`0.75 * 32768 = 24576`. The sum `49152` does not fit in an `std::int16_t`; wrapping would give `-16384`
(that is `-0.5`), saturating gives the largest value, `32767`.
:::

:::quiz
Two Q16.16 numbers are multiplied as `std::int64_t{a} * b`. What format is the product, and how do you
get back to Q16.16?

- [ ] Q16.16; nothing to do
- [ ] Q32.32; shift left by 16
- [x] Q32.32; shift right by 16 (adding `1 << 15` first to round)
- [ ] Q8.8; shift left by 8

Fractional bits add up: 16 + 16 = 32. Dropping 16 of them returns to Q16.16.
:::

:::exercise Saturating Q15 arithmetic {medium}
Implement the basic Q15 operations used by DSP code, with saturation and rounding.

**Input:** one operation per line, `OP A [B]`, with raw Q15 operands (integers from -32768 to 32767):

- `add A B`, `sub A B`: exact sum or difference, saturated;
- `mul A B`: `(A * B + 16384) >> 15` with an arithmetic shift (round to nearest, halves up), saturated;
- `neg A`: `-A`, saturated;
- `abs A`: `|A|`, saturated.

Saturation clamps to `[-32768, 32767]`.

**Output:** `OP A [B] = R`, followed by ` (saturated)` if the exact result had to be clamped.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string op;
    while (std::cin >> op) {
        std::int16_t a, b = 0;
        std::cin >> a;
        if (op != "neg" && op != "abs") std::cin >> b;
        std::int16_t r = static_cast<std::int16_t>(a + b);
        std::cout << op << ' ' << a << " = " << r << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>

struct Result {
    std::int16_t value;
    bool saturated;
};

Result saturate(std::int32_t v) {
    if (v > 32767) return {32767, true};
    if (v < -32768) return {-32768, true};
    return {static_cast<std::int16_t>(v), false};
}

int main() {
    std::string op;
    while (std::cin >> op) {
        std::int32_t a, b = 0;
        std::cin >> a;
        bool unary = op == "neg" || op == "abs";
        if (!unary) std::cin >> b;
        std::int32_t exact = 0;
        if (op == "add") exact = a + b;
        else if (op == "sub") exact = a - b;
        else if (op == "mul") exact = (a * b + (1 << 14)) >> 15;
        else if (op == "neg") exact = -a;
        else if (op == "abs") exact = a < 0 ? -a : a;
        Result r = saturate(exact);
        std::cout << op << ' ' << a;
        if (!unary) std::cout << ' ' << b;
        std::cout << " = " << r.value << (r.saturated ? " (saturated)" : "") << '\n';
    }
}
```

```hint
Read the operands into `std::int32_t`, compute the exact result there (nothing overflows 32 bits), then
clamp. Reading into `std::int16_t` directly works too, but don't do the arithmetic in 16 bits.
```

```stdin
add 16384 8192
add 24576 24576
sub -32768 1
mul 16384 16384
mul 10923 -10923
mul -32768 -32768
neg -32768
abs -100
```

```expected
add 16384 8192 = 24576
add 24576 24576 = 32767 (saturated)
sub -32768 1 = -32768 (saturated)
mul 16384 16384 = 8192
mul 10923 -10923 = -3641
mul -32768 -32768 = 32767 (saturated)
neg -32768 = 32767 (saturated)
abs -100 = 100
```

```stdin
mul 1 16384
mul -1 16384
mul 3 16384
mul -3 16384
sub 32767 -32768
add -32768 -32768
neg 0
abs -32768
mul 32767 32767
```

```expected hidden
mul 1 16384 = 1
mul -1 16384 = 0
mul 3 16384 = 2
mul -3 16384 = -1
sub 32767 -32768 = 32767 (saturated)
add -32768 -32768 = -32768 (saturated)
neg 0 = 0
abs -32768 = 32767 (saturated)
mul 32767 32767 = 32766
```
:::

:::exercise Q16.16 calculator {hard}
Build a calculator that does all its arithmetic in Q16.16, including parsing and printing decimals, with no
floating point at all.

**Input:** one expression per line: `A OP B` where `OP` is `+`, `-`, `*` or `/` and `A`, `B` are decimal
numbers with an optional `-` sign, an integer part, and an optional `.` followed by 1 to 9 digits (like
`3`, `-0.5`, `12.375`, `0.000001`). Their magnitudes are below 32768.

**Rules:**

1. **Parse** each number to the nearest Q16.16 raw value: `round(|x| * 65536)` with halves rounded up,
   computed exactly from the digits, then apply the sign.
2. **Compute** in 64-bit integers: `+` and `-` exactly; `*` as `(A * B + 32768) >> 16` (arithmetic shift);
   `/` as `(A * 65536) / B` with C++ integer division (truncating toward zero). Dividing by a raw value of
   0 prints `A OP B = error: division by zero`.
3. **Saturate** the result to the `std::int32_t` range.
4. **Print** `A OP B = D (raw R)` where `A` and `B` are echoed as given, `R` is the raw result in decimal,
   and `D` is the value rounded to 6 decimal places: take `round(|R| * 10^6 / 65536)` with halves rounded
   up, print it as `I.FFFFFF`, and put a `-` in front if `R` is negative and the rounded magnitude is not
   zero. Append ` (saturated)` if step 3 clamped.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string a, op, b;
    while (std::cin >> a >> op >> b) {
        std::cout << a << ' ' << op << ' ' << b << " = ?\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

std::int64_t parse_q16(const std::string& s) {
    std::size_t i = 0;
    bool negative = false;
    if (s[i] == '-') { negative = true; ++i; }
    std::int64_t whole = 0;
    while (i < s.size() && s[i] != '.') whole = whole * 10 + (s[i++] - '0');
    std::int64_t frac = 0, den = 1;
    if (i < s.size() && s[i] == '.')
        for (++i; i < s.size(); ++i) { frac = frac * 10 + (s[i] - '0'); den *= 10; }
    // round(frac * 65536 / den), halves up
    std::int64_t frac_raw = (2 * frac * 65536 + den) / (2 * den);
    std::int64_t raw = whole * 65536 + frac_raw;
    return negative ? -raw : raw;
}

std::string format_q16(std::int64_t raw) {
    std::int64_t mag = raw < 0 ? -raw : raw;
    std::int64_t scaled = (2 * mag * 1000000 + 65536) / (2 * 65536);
    char buf[48];
    std::snprintf(buf, sizeof buf, "%s%lld.%06lld", (raw < 0 && scaled != 0) ? "-" : "",
                  static_cast<long long>(scaled / 1000000), static_cast<long long>(scaled % 1000000));
    return buf;
}

int main() {
    std::string a, op, b;
    while (std::cin >> a >> op >> b) {
        std::int64_t x = parse_q16(a), y = parse_q16(b), r = 0;
        std::cout << a << ' ' << op << ' ' << b << " = ";
        if (op == "+") r = x + y;
        else if (op == "-") r = x - y;
        else if (op == "*") r = (x * y + 32768) >> 16;
        else {
            if (y == 0) { std::cout << "error: division by zero\n"; continue; }
            r = x * 65536 / y;
        }
        bool saturated = false;
        if (r > INT32_MAX) { r = INT32_MAX; saturated = true; }
        if (r < INT32_MIN) { r = INT32_MIN; saturated = true; }
        std::cout << format_q16(r) << " (raw " << r << ")" << (saturated ? " (saturated)" : "") << '\n';
    }
}
```

```hint
Parse the fractional digits as an integer `frac` with denominator `den = 10^digits`. The fractional raw
value is then `round(frac * 65536 / den)`, which you can compute exactly as `(2 * frac * 65536 + den) / (2 * den)`.
A fraction that rounds up to 65536 simply carries into the integer part when you add.
```

```hint
Printing: `round(|R| * 10^6 / 65536)` gives the magnitude in millionths. Its quotient and remainder by
`1000000` are the integer and fractional digits (print the fraction with `%06lld`).
```

```stdin
1.5 + 2.25
3.14159 * 2
-1 / 3
10 - 12.5
0.1 * 0.1
```

```expected
1.5 + 2.25 = 3.750000 (raw 245760)
3.14159 * 2 = 6.283173 (raw 411774)
-1 / 3 = -0.333328 (raw -21845)
10 - 12.5 = -2.500000 (raw -163840)
0.1 * 0.1 = 0.009995 (raw 655)
```

```stdin
30000 * 2
-30000 + -30000
5 / 0
0.00001 - 0
1 / 32768
-0.000001 * 1
```

```expected
30000 * 2 = 32767.999985 (raw 2147483647) (saturated)
-30000 + -30000 = -32768.000000 (raw -2147483648) (saturated)
5 / 0 = error: division by zero
0.00001 - 0 = 0.000015 (raw 1)
1 / 32768 = 0.000031 (raw 2)
-0.000001 * 1 = 0.000000 (raw 0)
```

```stdin
32767.99999 + 0
-0.5 * -0.5
-7.25 / 2
0.0000076294 + 0
0.0000076293 + 0
123.456 * -0.001
```

```expected hidden
32767.99999 + 0 = 32767.999985 (raw 2147483647)
-0.5 * -0.5 = 0.250000 (raw 16384)
-7.25 / 2 = -3.625000 (raw -237568)
0.0000076294 + 0 = 0.000015 (raw 1)
0.0000076293 + 0 = 0.000000 (raw 0)
123.456 * -0.001 = -0.124329 (raw -8148)
```

```checks
mustnot \b(float|double)\b :: Do all the arithmetic in integers: no float or double.
mustnot \b(stod|stof|atof|strtod)\s*\( :: Parse the decimals yourself.
```
:::
