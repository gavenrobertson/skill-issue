---
title: "Bits, Integers and Types: Rapid Fire"
summary: Day 7 review. Thirty-four rapid-fire interview questions on bit tricks, operator precedence, integer promotion and conversions, undefined behavior, literal types, endianness and fixed-point. Aim for under a minute each.
---

This is the format of a phone screen's warm-up: a snippet, ten seconds of reading, an answer and a reason.
Work through them without running anything. Unless a question says otherwise, assume a 64-bit Linux host
with 32-bit `int`, C++20, and the usual headers included. When you miss one, reread the explanation and
the matching section of days 1 to 3, then come back tomorrow and do the whole set again.

## Bits and masks

:::quiz
What does this print?

```cpp
unsigned x = 0b1010;
x |= 1u << 2;
x &= ~(1u << 1);
std::cout << x << '\n';
```

- [ ] `10`
- [ ] `14`
- [x] `12`
- [ ] `8`

`0b1010` with bit 2 set is `0b1110` (14); clearing bit 1 gives `0b1100`, which is 12.
:::

:::quiz
What does `std::cout << (5 ^ 3);` print?

- [ ] `8`
- [x] `6`
- [ ] `125`
- [ ] `2`

`^` is XOR, not exponentiation: `101 ^ 011 = 110`, which is 6.
:::

:::quiz
What does `std::printf("%u\n", ~0u >> 28);` print?

- [ ] `0`
- [ ] `1`
- [x] `15`
- [ ] `268435455`

`~0u` is 32 ones; shifting an unsigned value right brings in zeros, leaving the top 4 ones as the low 4
bits: 15.
:::

:::quiz
What does this print?

```cpp
std::uint8_t a = 0x80;
std::cout << (a << 1) << '\n';
```

- [ ] `0`
- [x] `256`
- [ ] `128`
- [ ] Undefined behavior

`a` is promoted to `int` before the shift, so nothing is lost: `128 << 1` is the `int` 256. You only get 0
if you store the result back into a `std::uint8_t`.
:::

:::quiz
A programmer wants to test bit 7: `if (b & 0x80 == 0x80)`. What does the condition actually compute?

- [ ] `(b & 0x80) == 0x80`, as intended
- [x] `b & (0x80 == 0x80)`, which is `b & 1`: it tests bit 0
- [ ] It does not compile
- [ ] `(b & 0x80) != 0`

`==` binds tighter than `&`, `|` and `^` (a historical accident from C). Always parenthesize bitwise
operations inside comparisons. GCC warns with `-Wparentheses`.
:::

:::quiz
What does `std::cout << (1 << 3 + 1);` print?

- [ ] `9`
- [x] `16`
- [ ] `8`
- [ ] `4`

`+` binds tighter than `<<`, so this is `1 << 4`, which is 16. Another reason to parenthesize everything in
mask macros.
:::

:::quiz
A register's bits 4 to 7 hold a field. Which expression reads it?

- [x] `(reg >> 4) & 0xF`
- [ ] `reg & 0xF0 >> 4`
- [ ] `reg >> 4 & 0xF0`
- [ ] `(reg & 0xF) << 4`

Shift the field down, then keep 4 bits. The second option parses as `reg & (0xF0 >> 4)`, which is
`reg & 0xF`: the wrong field. `(reg & 0xF0) >> 4` would also be correct.
:::

:::quiz
What does `std::cout << (7 & -7);` print?

- [ ] `0`
- [x] `1`
- [ ] `7`
- [ ] `-7`

`x & -x` isolates the lowest set bit. 7 is `0b111`, so its lowest set bit is worth 1. (On `int` this is
fine for every value except `INT_MIN`, where `-x` overflows.)
:::

:::quiz
What does this print?

```cpp
std::cout << std::popcount(255u) + std::countr_zero(8u) << ' ' << std::bit_width(5u) << '\n';
```

- [x] `11 3`
- [ ] `11 4`
- [ ] `8 3`
- [ ] `10 3`

`popcount(255)` is 8, `countr_zero(8)` is 3 (8 is `0b1000`), and `bit_width(5)` is the number of bits
needed for `0b101`, which is 3.
:::

:::quiz
Which expression rounds an unsigned `x` **up** to the next multiple of 8 (leaving multiples of 8 alone)?

- [ ] `x & ~7u`
- [x] `(x + 7) & ~7u`
- [ ] `(x | 7) + 1`
- [ ] `x + (8 - x % 8)`

Add one less than the alignment, then clear the low bits. `x & ~7u` rounds down; `(x | 7) + 1` and the last
option both move a multiple of 8 up to the next one.
:::

:::quiz
For which type is `x % 8 == (x & 7)` true for **every** value?

- [x] `unsigned int`
- [ ] `int`
- [ ] Both
- [ ] Neither

For negative `int`s, `%` keeps the sign of the dividend (`-1 % 8` is `-1`) while `& 7` gives 7. Compilers
turn `% 8` into `& 7` only for unsigned operands; for signed ones they need extra instructions, which is a
small reason to use unsigned types for indices into power-of-two ring buffers.
:::

:::quiz
What does `std::cout << std::rotl(0x80000001u, 4);` print (in decimal)?

- [ ] `16`
- [x] `24`
- [ ] `17`
- [ ] `8`

Rotating left by 4: bit 31 moves to bit 3 (worth 8) and bit 0 moves to bit 4 (worth 16): 24.
:::

## Promotion, conversions and literals

:::quiz
What does this print?

```cpp
int i = -1;
unsigned short s = 1;
unsigned u = 1;
std::cout << (i < s) << (i < u) << '\n';
```

- [ ] `00`
- [x] `10`
- [ ] `01`
- [ ] `11`

`unsigned short` promotes to `int`, so the first comparison is `-1 < 1` in `int`: true. `unsigned int` does
not promote, so in the second `-1` converts to `4294967295`: false. Same-looking code, different results.
:::

:::quiz
What does this print?

```cpp
long long ll = -1;
unsigned u = 1;
std::cout << (ll < u) << '\n';
```

- [x] `1`
- [ ] `0`
- [ ] It depends on endianness
- [ ] Undefined behavior

`long long` is wider than `unsigned int` and can represent all its values, so `u` converts to `long long`
and the comparison is `-1 < 1`. If `ll` were a `long` on a 32-bit target (same width as `unsigned`), the
answer would flip to 0.
:::

:::quiz
What does this print?

```cpp
unsigned u = 0;
std::cout << (u - 1 < 5) << '\n';
```

- [ ] `1`
- [x] `0`
- [ ] Undefined behavior
- [ ] It does not compile

`u - 1` wraps to `4294967295`, which is not less than 5. Defined, but almost never what the author meant.
:::

:::quiz
What does `std::cout << sizeof('a') << ' ' << sizeof(std::uint8_t{1} + std::uint8_t{1});` print in C++?

- [ ] `4 1`
- [ ] `1 1`
- [x] `1 4`
- [ ] `4 4`

In C++, a character literal has type `char` (size 1); in C it has type `int` (size 4), a classic C/C++
difference. Adding two `std::uint8_t` values gives an `int`, size 4.
:::

:::quiz
What does this print?

```cpp
std::int8_t c = -1;
std::cout << static_cast<unsigned>(c) << '\n';
```

- [ ] `255`
- [x] `4294967295`
- [ ] `-1`
- [ ] `1`

Converting `-1` to `unsigned int` gives `2^32 - 1`, regardless of how narrow the source type was: the
conversion is by value (modulo 2^32), and the value is -1. To get 255, convert to `std::uint8_t` first.
:::

:::quiz
What does `std::cout << static_cast<std::uint8_t>(300) + 0;` print?

- [ ] `300`
- [x] `44`
- [ ] `,` (the character with code 44)
- [ ] Undefined behavior

300 modulo 256 is 44. Adding `0` promotes the `std::uint8_t` to `int`, so `std::cout` prints a number, not
a character (a common trick; `+x` does the same).
:::

:::quiz
What does `std::cout << std::uint8_t{65};` print?

- [ ] `65`
- [x] `A`
- [ ] `0x41`
- [ ] It does not compile

`std::uint8_t` is a typedef for `unsigned char`, and `operator<<` prints character types as characters.
Cast to `unsigned` or `int` (or write `+x`) to print the number.
:::

:::quiz
What does this print?

```cpp
std::uint16_t a = 65535;
a++;
std::int16_t s = 32767;
s++;
std::cout << a << ' ' << s << '\n';
```

- [x] `0 -32768`
- [ ] `65536 32768`
- [ ] `0`, then undefined behavior for `s`
- [ ] `65535 32767`

Both are promoted to `int`, incremented without overflow (65536 and 32768 fit in a 32-bit `int`), and
converted back. Conversion to unsigned is modulo 2^16, and since C++20 conversion to a signed type is too
(it was implementation-defined before). Neither is UB, which surprises many candidates.
:::

:::quiz
On 64-bit Linux, what is the type of the literal `2147483648` (no suffix)?

- [ ] `unsigned int`
- [ ] `int`, overflowed
- [x] `long`
- [ ] `long long`

A decimal literal without a suffix gets the first of `int`, `long`, `long long` that can hold it; it never
becomes unsigned. 2^31 does not fit in `int`, so it is `long` (64 bits on LP64). The hexadecimal
`0x80000000` is different: hex literals may also become unsigned, so it is `unsigned int`.
:::

:::quiz
What is the type of the literal `0xFFFFFFFF` on a platform with 32-bit `int`?

- [x] `unsigned int`
- [ ] `int`, with value -1
- [ ] `long`
- [ ] `long long`

For hexadecimal and octal literals the candidate list is `int`, `unsigned int`, `long`, `unsigned long`,
... and `0xFFFFFFFF` does not fit in `int` but fits in `unsigned int`. That is why `-1 == 0xFFFFFFFF` is
true: the `-1` converts to unsigned.
:::

:::quiz
What does `std::cout << (3 / 2 * 2.0) << ' ' << (3 / 2.0 * 2) << '\n';` print?

- [x] `2 3`
- [ ] `3 3`
- [ ] `2 2`
- [ ] `3 2`

Operators of equal precedence group left to right. `3 / 2` is the integer 1, then `1 * 2.0` is 2. In the
second, `3 / 2.0` is 1.5 and times 2 is 3.
:::

## Undefined behavior

:::quiz
Which of these has **undefined** behavior (32-bit `int`, C++20)?

- [x] `INT_MAX + 1`
- [ ] `UINT_MAX + 1u`
- [ ] `static_cast<unsigned char>(300)`
- [ ] `static_cast<std::int8_t>(200)`

Only signed arithmetic overflow is UB. Unsigned arithmetic wraps, and conversions to unsigned are modulo
2^N; conversions to signed types are also modulo 2^N since C++20 (implementation-defined before).
:::

:::quiz
Which of these shifts is **defined** for `std::uint32_t x = 1;` and `int n = 32;`?

- [ ] `x << n`
- [ ] `x >> n`
- [ ] `x << -1`
- [x] `static_cast<std::uint64_t>(x) << n`

Shifting by a negative amount or by at least the width of the promoted left operand is UB, in both
directions. Widening `x` to 64 bits first makes a shift by 32 legal.
:::

:::quiz
Which compiler option makes GCC **detect** signed overflow at run time and report it?

- [ ] `-Wall -Wextra`
- [ ] `-fwrapv`
- [x] `-fsanitize=undefined`
- [ ] `-O0`

UBSan instruments arithmetic and prints a diagnostic when it overflows. `-fwrapv` instead *defines* signed
overflow to wrap (hiding the bug), warnings only catch what is visible at compile time, and `-O0` only
makes the UB less likely to be exploited.
:::

:::quiz
Which of these is undefined behavior for `int x = INT_MIN;`?

- [x] `x / -1`
- [x] `x % -1`
- [x] `-x`
- [ ] `x / 1`

The true results of `INT_MIN / -1` and `-INT_MIN` are `INT_MAX + 1`, which does not fit; C++ also makes
`INT_MIN % -1` undefined because it is defined in terms of the quotient. `std::abs(INT_MIN)` is UB for the
same reason.
:::

:::quiz
What does this print? (C++20.)

```cpp
std::cout << (-8 >> 1) << ' ' << (-8 / 3) << ' ' << (-8 % 3) << '\n';
```

- [x] `-4 -2 -2`
- [ ] `-4 -3 1`
- [ ] `2147483644 -2 -2`
- [ ] `-4 -2 2`

Right-shifting a negative `int` is arithmetic in C++20 (`-4`). Division truncates toward zero (`-2`) and
the remainder has the sign of the dividend (`-8 - (-2 * 3) = -2`).
:::

## Endianness and fixed-point

:::quiz
On a little-endian machine, what does this print?

```cpp
std::uint16_t v = 0xABCD;
unsigned char bytes[2];
std::memcpy(bytes, &v, 2);
std::printf("%02X %02X\n", bytes[0], bytes[1]);
```

- [x] `CD AB`
- [ ] `AB CD`
- [ ] `DC BA`
- [ ] It depends on the compiler

Little-endian stores the low byte first. Bits inside a byte are never reversed, so `DC BA` is never an
answer.
:::

:::quiz
Which of these reads a big-endian `std::uint16_t` from `const std::uint8_t* p` correctly on **any** host?

- [ ] `*reinterpret_cast<const std::uint16_t*>(p)`
- [x] `static_cast<std::uint16_t>((p[0] << 8) | p[1])`
- [ ] `static_cast<std::uint16_t>((p[1] << 8) | p[0])`
- [ ] `std::uint16_t v; std::memcpy(&v, p, 2);`

Shifting values is independent of the host's byte order. The cast and the `memcpy` give host order (and the
cast may be unaligned and violates aliasing); the third option reads little-endian.
:::

:::quiz
In Q15, what is the raw value `0xC000` (as an `std::int16_t`)?

- [ ] 0.75
- [x] -0.5
- [ ] -0.25
- [ ] 1.5

As a signed 16-bit value `0xC000` is -16384, and -16384 / 32768 = -0.5.
:::

:::quiz
With round-to-nearest, what is the Q15 product of `0x2000` and `0x2000`?

- [x] `2048` (`0x0800`)
- [ ] `8192` (`0x2000`)
- [ ] `4096` (`0x1000`)
- [ ] `0`

0.25 × 0.25 = 0.0625, and 0.0625 × 32768 = 2048. In integers: `(8192 * 8192 + 16384) >> 15 = 2048`.
:::

:::quiz
What does this print?

```cpp
bool b = 0x100;
std::uint8_t c = static_cast<std::uint8_t>(0x100);
std::cout << b << ' ' << +c << '\n';
```

- [ ] `0 0`
- [x] `1 0`
- [ ] `1 1`
- [ ] `256 0`

Converting to `bool` tests for non-zero (true), while converting to an 8-bit unsigned type keeps the low 8
bits (0). That difference is why `bool ready = reg & (1u << 8);` works but
`std::uint8_t ready = reg & (1u << 8);` is always 0.
:::

:::quiz
An interviewer asks "what's the fastest way to multiply an unsigned integer by 10 on an MCU without a
hardware multiplier?" Which answer is correct?

- [x] `(x << 3) + (x << 1)`
- [ ] `(x << 3) | (x << 1)`
- [ ] `x << 10`
- [ ] `(x << 4) - (x << 1) - x`

`8x + 2x = 10x`. OR is only equal to addition when the operands share no set bits, which is not true in
general (`x = 1` works, `x = 3` does not). Mention that compilers already do this strength reduction, so
the readable `x * 10` is usually best.
:::
