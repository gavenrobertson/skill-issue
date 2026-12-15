---
title: Endianness and Fixed-Point
summary: Day 3. Byte order, detecting it and swapping it, serializing to big-endian buffers without memcpy-ing structs, fixed-width and least/fast integer types, and Q-format fixed-point arithmetic with rounding and saturation, the way interviewers ask about them.
---

Two topics today that come up whenever firmware talks to the outside world. **Endianness** questions start
with "what's in memory?" and end with "write a function that reads a 32-bit big-endian value from a byte
buffer". **Fixed-point** questions start with "your MCU has no FPU, how do you compute this?" and end with
"what happens when you multiply -1.0 by -1.0 in Q15?" Both have one correct pattern that you should be able
to write without thinking.

## Byte order

A multi-byte integer is stored in consecutive bytes. **Little-endian** puts the least significant byte at
the lowest address; **big-endian** puts the most significant byte first.

| `0x12345678` at address `A` | `A` | `A+1` | `A+2` | `A+3` |
| --- | --- | --- | --- | --- |
| little-endian (x86, Cortex-M, RISC-V, ESP32) | `78` | `56` | `34` | `12` |
| big-endian (network byte order, many protocols, PowerPC, some DSPs) | `12` | `34` | `56` | `78` |

Things worth saying in an interview:

- Almost every MCU you'll meet is little-endian (Cortex-M can be built big-endian, but nearly never is).
- **Network byte order is big-endian**: IP, TCP and UDP headers, and many protocols on top (Modbus
  registers, most CAN databases with "Motorola" signals, many sensor register maps that send the high byte
  first).
- Endianness is about **byte** order in memory. Bit order within a byte is not observable from C++ (shifts
  are defined on values), and `x >> 8` means the same thing on every machine.

**Detecting it.** C++20: `std::endian::native == std::endian::little` from `<bit>`, at compile time. Before
that, the classic runtime check copies an integer into bytes and looks at the first one:

```cpp run
#include <bit>
#include <cstdint>
#include <cstdio>
#include <cstring>

int main() {
    const std::uint32_t x = 0x12345678;
    unsigned char bytes[4];
    std::memcpy(bytes, &x, sizeof x);                       // inspecting the object representation is always allowed
    std::printf("in memory: %02X %02X %02X %02X\n", bytes[0], bytes[1], bytes[2], bytes[3]);
    std::printf("little-endian (runtime): %s\n", bytes[0] == 0x78 ? "yes" : "no");
    std::printf("little-endian (C++20):   %s\n", std::endian::native == std::endian::little ? "yes" : "no");
}
```

```output
in memory: 78 56 34 12
little-endian (runtime): yes
little-endian (C++20):   yes
```

> **Note:** The "union of `uint32_t` and `uint8_t[4]`" trick is common in C, where it is allowed. In C++
> reading a union member other than the last one written is undefined behavior (GCC documents that it
> supports it, but you should not rely on that in an interview answer). `std::memcpy`, a cast to
> `unsigned char*`, or `std::bit_cast` are the correct ways. Day 5 covers type punning in detail.

:::quiz
On a little-endian machine, `std::uint32_t x = 0x01020304;` and
`const unsigned char* p = reinterpret_cast<const unsigned char*>(&x);`. What is `p[0]`?

- [ ] `1`
- [x] `4`
- [ ] `0x01020304`
- [ ] Undefined behavior

Little-endian stores the least significant byte (`0x04`) at the lowest address. Accessing any object
through `unsigned char*` (or `char*`, or `std::byte*`) is always allowed, so this is not UB.
:::

:::quiz
"Network byte order" means:

- [ ] Little-endian, because most hosts are little-endian
- [x] Big-endian, most significant byte first
- [ ] Whatever order the sender uses, announced in the header
- [ ] The bit order on the wire, least significant bit first

The Internet protocols send multi-byte fields most significant byte first. `htonl` / `ntohl` ("host to
network long") convert; on a big-endian host they do nothing, on a little-endian host they swap.
:::

## Swapping bytes

```cpp
std::uint16_t bswap16(std::uint16_t x) { return static_cast<std::uint16_t>((x << 8) | (x >> 8)); }

std::uint32_t bswap32(std::uint32_t x) {
    return  (x << 24) |
           ((x <<  8) & 0x00FF0000u) |
           ((x >>  8) & 0x0000FF00u) |
            (x >> 24);
}
```

Compilers recognize this pattern and emit a single instruction (`REV` on Cortex-M3 and up, `bswap` on x86).
The library versions are `__builtin_bswap32` (GCC/Clang), and C++23's `std::byteswap`. Interviewers want
the shift-and-mask version first, then the name of the instruction.

## Serializing: shifts, not memcpy

The interview question is usually "read a 32-bit big-endian length from this packet buffer" or "write this
reading into a big-endian frame". The right answer works on **values** with shifts, so it is correct on any
host, needs no alignment, and has no `#ifdef`:

```cpp run
#include <cstddef>
#include <cstdint>
#include <cstdio>

void put_be32(std::uint8_t* p, std::uint32_t v) {
    p[0] = static_cast<std::uint8_t>(v >> 24);
    p[1] = static_cast<std::uint8_t>(v >> 16);
    p[2] = static_cast<std::uint8_t>(v >> 8);
    p[3] = static_cast<std::uint8_t>(v);
}

std::uint32_t get_be32(const std::uint8_t* p) {
    return (std::uint32_t{p[0]} << 24) | (std::uint32_t{p[1]} << 16) |   // widen BEFORE shifting
           (std::uint32_t{p[2]} << 8) | std::uint32_t{p[3]};
}

std::uint16_t get_le16(const std::uint8_t* p) {
    return static_cast<std::uint16_t>(p[0] | (p[1] << 8));
}

int main() {
    std::uint8_t frame[8] = {};
    put_be32(frame + 1, 0xDEADBEEF);            // unaligned offset: no problem with byte stores
    for (std::uint8_t b : frame) std::printf("%02X ", static_cast<unsigned>(b));
    std::printf("\n");
    std::printf("read back: 0x%08X\n", static_cast<unsigned>(get_be32(frame + 1)));
    const std::uint8_t le[] = {0x34, 0x12};
    std::printf("le16: 0x%04X\n", static_cast<unsigned>(get_le16(le)));
}
```

```output
00 DE AD BE EF 00 00 00 
read back: 0xDEADBEEF
le16: 0x1234
```

Why not `std::memcpy(&frame[1], &value, 4)` or `*(std::uint32_t*)(frame + 1) = value`?

- The bytes come out in **host** order, so the protocol changes with the CPU.
- The pointer cast is an **unaligned** access, which faults on Cortex-M0 and on many DSPs (and is UB in C++
  anyway, as is the aliasing).
- Sending a whole `struct` with `memcpy` also sends **padding** and depends on the compiler's layout.

:::quiz
On a target where `int` is **16 bits**, what is wrong with
`std::uint32_t v = (p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3];` where `p` is `const std::uint8_t*`?

- [ ] Nothing, the result is assigned to a 32-bit variable
- [x] `p[0]` promotes to a 16-bit `int`, so `p[0] << 24` and `p[1] << 16` shift by at least the width: undefined behavior
- [ ] It reads the bytes in little-endian order
- [ ] It only fails when `p` is unaligned

The shifts happen in the promoted type of `p[i]`, which is `int`, before anything is converted to 32 bits.
Even on a 32-bit-`int` target, `p[0] << 24` with `p[0] >= 0x80` shifts into the sign bit (undefined before
C++20 and in C). Write `std::uint32_t{p[0]} << 24`.
:::

:::quiz
A colleague sends a sensor record over UART with `uart_write(&rec, sizeof rec);` where `rec` is a
`struct { std::uint8_t id; std::uint32_t value; }`. Which problems does the receiver face? (Pick all that
apply.)

- [x] 3 bytes of padding after `id` are sent too (usually `sizeof rec` is 8)
- [x] `value` is in the sender's byte order
- [x] A receiver compiled by another compiler or for another CPU may lay the struct out differently
- [ ] UART reverses the byte order of every 32-bit word

Sending raw structs bakes the compiler's layout and the CPU's endianness into the protocol. Serialize field
by field with shifts into a byte buffer instead (or at the very least, pack the struct and fix the byte
order, but field-by-field is the answer interviewers want).
:::

## Fixed-width integer types

`<cstdint>` gives three families, and "which one should you use?" is a common question:

| Type | Guarantee | Use for |
| --- | --- | --- |
| `std::int32_t`, `std::uint16_t`, ... | exactly N bits, no padding (two's complement for signed) | registers, wire formats, files |
| `std::int_least16_t`, ... | the smallest type with at least N bits | storage where exact width doesn't matter |
| `std::int_fast16_t`, ... | the "fastest" type with at least N bits | loop counters, local arithmetic |
| `std::intptr_t`, `std::uintptr_t` | can hold a converted pointer | address arithmetic, register addresses |

Two facts candidates often miss: the exact-width types are **optional** (a DSP with 16-bit `char` has no
`std::uint8_t`), while the `least` and `fast` types always exist; and on Cortex-M, `std::uint_fast16_t` is
usually 32 bits, because 32-bit arithmetic avoids extra instructions to truncate results. For `printf`, use
the `<cinttypes>` macros (`PRIu32`, `PRIx64`) because `std::uint32_t` is `unsigned long` on some targets and
`unsigned int` on others.

:::quiz
Which of these types is the C++ standard allowed to **not provide** on an exotic platform?

- [x] `std::uint8_t`
- [ ] `std::uint_least8_t`
- [ ] `std::uint_fast8_t`
- [ ] `unsigned char`

The exact-width types exist only if the platform has an integer type of exactly that width without
padding. Some DSPs (TI C2000, for instance) have 16-bit `char`, so they have no 8-bit type at all. The
`least` and `fast` variants are mandatory.
:::

## Fixed-point: Q formats

Many MCUs (Cortex-M0/M3, small DSP cores) have no floating-point unit, and software float is slow and big.
Fixed-point stores a real number as an integer with an implied scale of `2^-n`. **Qm.n** means `m` integer
bits and `n` fractional bits (conventions differ on whether `m` includes the sign bit; say which you use).

| Format | Storage | Range | Resolution |
| --- | --- | --- | --- |
| Q15 (Q1.15, Q0.15) | `std::int16_t` | -1.0 to +0.999969 | 2^-15 ≈ 0.0000305 |
| Q31 | `std::int32_t` | -1.0 to just under +1.0 | 2^-31 |
| Q8.8 | `std::int16_t` | -128.0 to +127.996 | 1/256 |
| Q16.16 | `std::int32_t` | -32768.0 to +32767.99998 | 1/65536 |

The real value of raw integer `r` is `r / 2^n`. So in Q15, `0x4000` (16384) is 0.5, `0x7FFF` is the largest
value just below 1.0, and `0x8000` (-32768) is exactly -1.0. Note the asymmetry: **+1.0 is not
representable in Q15**.

- **Add / subtract**: same format in, same format out, just integer addition. It can overflow, so DSP code
  **saturates** (clamps to the max or min) instead of wrapping: a wrapped audio sample clicks, a saturated
  one just clips.
- **Multiply**: Q15 × Q15 gives a Q30 product in 32 bits. Shift right by 15 to get back to Q15. Add half an
  LSB (`1 << 14`) before shifting to round instead of truncate. Saturate the result: `-1.0 × -1.0 = +1.0`
  does not fit.
- **Divide**: shift the dividend up by `n` first, in a wider type, then divide: `(int32_t{a} << 15) / b`.
  Division by zero and results outside the range need handling.
- **Mixing formats**: Q4.12 × Q1.15 is a Q5.27 product; shift by however many fractional bits you want to
  drop.

```cpp run
#include <cstdint>
#include <cstdio>

using q15 = std::int16_t;

q15 sat16(std::int32_t v) {
    if (v > INT16_MAX) return INT16_MAX;
    if (v < INT16_MIN) return INT16_MIN;
    return static_cast<q15>(v);
}

q15 q15_add(q15 a, q15 b) { return sat16(std::int32_t{a} + b); }

q15 q15_mul(q15 a, q15 b) {
    std::int32_t p = std::int32_t{a} * b;     // Q30 product, cannot overflow 32 bits
    p += 1 << 14;                             // round to nearest (half up)
    return sat16(p >> 15);                    // back to Q15, saturating
}

q15 q15_div(q15 a, q15 b) {                   // assumes b != 0
    return sat16((std::int32_t{a} * 32768) / b);
}

double to_double(q15 x) { return x / 32768.0; }

int main() {
    const q15 half = 0x4000, quarter = 0x2000, minus_one = INT16_MIN;
    std::printf("0.5 * 0.5   = %d (%.6f)\n", q15_mul(half, half), to_double(q15_mul(half, half)));
    std::printf("0.5 + 0.5   = %d (saturated)\n", q15_add(half, half));
    std::printf("-1 * -1     = %d (saturated, +1.0 does not exist)\n", q15_mul(minus_one, minus_one));
    std::printf("0.25 / 0.5  = %d (%.6f)\n", q15_div(quarter, half), to_double(q15_div(quarter, half)));
    std::printf("1 * 1 LSB   = %d (truncation would give 0)\n", q15_mul(1, half));
    std::printf("-1 >> 1     = %d, -1 / 2 = %d\n", -1 >> 1, -1 / 2);
}
```

```output
0.5 * 0.5   = 8192 (0.250000)
0.5 + 0.5   = 32767 (saturated)
-1 * -1     = 32767 (saturated, +1.0 does not exist)
0.25 / 0.5  = 16384 (0.500000)
1 * 1 LSB   = 1 (truncation would give 0)
-1 >> 1     = -1, -1 / 2 = 0
```

The last line is a subtle interview point: shifting a negative number right **rounds toward minus
infinity** (C++20 makes the shift arithmetic), while `/` truncates **toward zero**. Truncating with `>>`
therefore biases every result downward by half an LSB on average, which accumulates in filters. Adding
`1 << (n - 1)` before the shift fixes it.

:::quiz
In Q15, what real value does the raw `std::int16_t` value `0x4000` represent?

- [ ] 0.25
- [x] 0.5
- [ ] 16384.0
- [ ] 1.0

The value is `raw / 2^15 = 16384 / 32768 = 0.5`. `0x2000` is 0.25 and `0x7FFF` is 0.999969.
:::

:::quiz
In Q8.8 stored in an `std::int16_t`, what is the raw value of 1.5?

- [ ] `0x0015`
- [ ] `0x0150`
- [x] `0x0180`
- [ ] `0x1500`

Multiply by `2^8 = 256`: `1.5 * 256 = 384 = 0x0180`. The high byte is the integer part (1) and the low
byte the fraction (`0x80` = 128/256 = 0.5).
:::

:::quiz
A Q15 multiply is written `q15 r = (a * b) >> 15;` with `a = b = -32768` (both -1.0). What is the problem?

- [ ] `a * b` overflows a 32-bit `int`
- [x] The true result +1.0 is `32768`, which does not fit in a `std::int16_t`; without saturation it wraps to -1.0
- [ ] `>> 15` is undefined for negative numbers
- [ ] Nothing, the result is `32767`

`a * b` is `1073741824` (2^30), which fits in a 32-bit `int`. Shifting gives `32768`, one more than
`INT16_MAX`, and converting that to `std::int16_t` gives `-32768`: -1.0 × -1.0 = -1.0. This is the one
product in Q15 that overflows, and DSP instruction sets have saturating multiplies for exactly this case.
:::

:::quiz
Why is a Q16.16 multiply written `static_cast<std::int32_t>((std::int64_t{a} * b) >> 16)` rather than
`(a * b) >> 16` with `std::int32_t a, b`?

- [ ] Shifting an `std::int32_t` by 16 is undefined
- [x] The product of two 32-bit values needs up to 64 bits; computing it in 32 bits overflows (UB) for most inputs
- [ ] It is faster, because 64-bit multiplies are a single instruction everywhere
- [ ] To round the result

Q16.16 × Q16.16 is a Q32.32 product. Even `2.0 * 2.0` (`131072 * 131072 = 2^34`) overflows 32 bits. Widen
first, multiply, then shift back down (and saturate if the result can exceed the range). Cortex-M3 and up
have `SMULL` for a 32×32→64 multiply, so it is cheap.
:::

:::quiz
What is the resolution (the value of one LSB) of a Q4.12 number?

- [ ] 1/16
- [ ] 1/1024
- [x] 1/4096
- [ ] 1/65536

12 fractional bits give steps of `2^-12 = 1/4096 ≈ 0.000244`. The 4 integer bits (including the sign) give
a range of -8.0 to just under +8.0.
:::

## Interview answers

- **"What is endianness, and where does it matter in firmware?"** "It's the order in which a multi-byte
  value's bytes are stored. Most MCUs are little-endian, while network protocols and many sensors are
  big-endian. It matters whenever bytes cross a boundary: communication buffers, files, memory dumps,
  sharing memory with a DSP. I handle it by serializing with shifts, which is endian-independent, instead
  of casting buffers to structs."
- **"How do you check endianness?"** "In C++20, `std::endian::native`. Otherwise store a known integer and
  look at its first byte through `unsigned char*` or `memcpy`."
- **"How would you do math without an FPU?"** "Fixed-point: pick a Q format whose range and resolution fit
  the signal, store values as scaled integers, and remember that multiplies need a wider intermediate
  and a shift back, with rounding and saturation. Additions are plain integer adds, but they need
  saturation too."
- **"What's the catch with Q15?"** "The range is asymmetric: -1.0 exists, +1.0 doesn't, so -1 times -1
  must saturate to 0x7FFF. And truncating with an arithmetic shift rounds toward minus infinity, which
  biases results, so I add half an LSB before shifting."

## Exercises

:::exercise Byte swapping {easy}
Implement the byte-swap functions yourself with shifts and masks (no `__builtin_bswap`, no
`std::byteswap`).

**Input:** lines `swap16 X`, `swap32 X` or `swap64 X`, where `X` is hex with a `0x` prefix and fits in the
given width.

**Output:** the swapped value as `0x` followed by 4, 8 or 16 uppercase hex digits.

```cpp starter
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    std::string op, hex;
    while (std::cin >> op >> hex) {
        std::uint64_t x = std::stoull(hex, nullptr, 16);
        // TODO: swap the bytes
        if (op == "swap16") std::printf("0x%04llX\n", static_cast<unsigned long long>(x));
        else if (op == "swap32") std::printf("0x%08llX\n", static_cast<unsigned long long>(x));
        else std::printf("0x%016llX\n", static_cast<unsigned long long>(x));
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

std::uint16_t swap16(std::uint16_t x) { return static_cast<std::uint16_t>((x << 8) | (x >> 8)); }

std::uint32_t swap32(std::uint32_t x) {
    return (x << 24) | ((x << 8) & 0x00FF0000u) | ((x >> 8) & 0x0000FF00u) | (x >> 24);
}

std::uint64_t swap64(std::uint64_t x) {
    return (std::uint64_t{swap32(static_cast<std::uint32_t>(x))} << 32) | swap32(static_cast<std::uint32_t>(x >> 32));
}

int main() {
    std::string op, hex;
    while (std::cin >> op >> hex) {
        std::uint64_t x = std::stoull(hex, nullptr, 16);
        if (op == "swap16") std::printf("0x%04X\n", static_cast<unsigned>(swap16(static_cast<std::uint16_t>(x))));
        else if (op == "swap32") std::printf("0x%08X\n", static_cast<unsigned>(swap32(static_cast<std::uint32_t>(x))));
        else std::printf("0x%016llX\n", static_cast<unsigned long long>(swap64(x)));
    }
}
```

```hint
For 32 bits: byte 0 moves up by 24, byte 1 up by 8, byte 2 down by 8, byte 3 down by 24. Mask the middle
two after shifting.
```

```hint
A 64-bit swap is two 32-bit swaps with the halves exchanged.
```

```stdin
swap16 0x1234
swap32 0x12345678
swap64 0x0102030405060708
```

```expected
0x3412
0x78563412
0x0807060504030201
```

```stdin
swap16 0x00FF
swap32 0xFF000000
swap32 0x00000000
swap64 0xDEADBEEF00000001
swap16 0x8001
```

```expected hidden
0xFF00
0x000000FF
0x00000000
0x01000000EFBEADDE
0x0180
```

```checks
mustnot __builtin_bswap :: Write the swap with shifts and masks.
mustnot byteswap :: Write the swap with shifts and masks.
```
:::

:::exercise Pack and unpack wire formats {medium}
Implement a tiny version of a serialization helper, like Python's `struct` module, for the formats a
firmware protocol uses.

**Formats:** a format string starts with `>` (big-endian) or `<` (little-endian), followed by one letter per
field: `B` = `u8`, `H` = `u16`, `I` = `u32`, `b` = `i8`, `h` = `i16`, `i` = `i32`. Signed fields use two's
complement.

**Input:** one command per line:

- `pack FMT V1 V2 ...`: one decimal value per field, each in range for its type. Print the bytes as one
  string of uppercase hex digits (2 per byte, no spaces).
- `unpack FMT HEX`: `HEX` is a string of hex digits (2 per byte, either case). If the number of bytes is not
  the size of the format, print `error: expected N bytes, got M`. Otherwise print the decoded field values
  in decimal, separated by single spaces.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd, fmt;
    while (std::cin >> cmd >> fmt) {
        std::string rest;
        std::getline(std::cin, rest);
        std::cout << "TODO\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int size_of(char c) { return (c == 'B' || c == 'b') ? 1 : (c == 'H' || c == 'h') ? 2 : 4; }

int main() {
    std::string cmd, fmt;
    while (std::cin >> cmd >> fmt) {
        std::string rest;
        std::getline(std::cin, rest);
        std::istringstream in(rest);
        const bool big = fmt[0] == '>';
        const std::string fields = fmt.substr(1);
        int total = 0;
        for (char c : fields) total += size_of(c);
        if (cmd == "pack") {
            std::vector<std::uint8_t> out;
            for (char c : fields) {
                long long v;
                in >> v;
                const std::uint32_t raw = static_cast<std::uint32_t>(v);   // two's complement for negatives
                const int n = size_of(c);
                for (int i = 0; i < n; ++i) {
                    const int shift = big ? 8 * (n - 1 - i) : 8 * i;
                    out.push_back(static_cast<std::uint8_t>(raw >> shift));
                }
            }
            for (std::uint8_t b : out) std::printf("%02X", static_cast<unsigned>(b));
            std::printf("\n");
        } else {
            std::string hex;
            in >> hex;
            const int got = static_cast<int>(hex.size() / 2);
            if (got != total || hex.size() % 2) {
                std::printf("error: expected %d bytes, got %d\n", total, got);
                continue;
            }
            std::vector<std::uint8_t> bytes;
            for (std::size_t i = 0; i < hex.size(); i += 2)
                bytes.push_back(static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16)));
            std::size_t pos = 0;
            for (std::size_t f = 0; f < fields.size(); ++f) {
                const char c = fields[f];
                const int n = size_of(c);
                std::uint32_t raw = 0;
                for (int i = 0; i < n; ++i) {
                    const int shift = big ? 8 * (n - 1 - i) : 8 * i;
                    raw |= std::uint32_t{bytes[pos + i]} << shift;
                }
                pos += n;
                long long value = raw;
                if (c == 'b') value = static_cast<std::int8_t>(raw);
                else if (c == 'h') value = static_cast<std::int16_t>(raw);
                else if (c == 'i') value = static_cast<std::int32_t>(raw);
                std::printf("%s%lld", f ? " " : "", value);
            }
            std::printf("\n");
        }
    }
}
```

```hint
Write one loop that handles both byte orders: for byte `i` of an `n`-byte field, the shift is
`8 * (n - 1 - i)` for big-endian and `8 * i` for little-endian.
```

```hint
To decode a signed field, assemble the raw unsigned bits, then convert to `std::int8_t`, `std::int16_t` or
`std::int32_t`; since C++20 that conversion is defined to reinterpret the bits as two's complement.
```

```stdin
pack >HI 4660 3735928559
pack <HI 4660 3735928559
pack >bhi -1 -2 -3
unpack >HI 1234DEADBEEF
unpack <bH ff3412
unpack >I 0102
```

```expected
1234DEADBEEF
3412EFBEADDE
FFFFFEFFFFFFFD
4660 3735928559
-1 4660
error: expected 4 bytes, got 2
```

```stdin
pack >B 0
pack <i 2147483647
pack >i -2147483648
unpack >h 8000
unpack <h 0080
unpack >BBBB 00ff7F80
unpack <I ffffffff
unpack >i FFFFFFFF
unpack >H 123456
```

```expected hidden
00
FFFFFF7F
80000000
-32768
-32768
0 255 127 128
4294967295
-1
error: expected 2 bytes, got 3
```
:::

:::exercise Fixed-point calibration and filter {hard}
A sensor driver on an FPU-less MCU calibrates each raw ADC sample with a gain and an offset, then smooths
it with an exponential moving average, all in fixed point. Implement it bit-exactly.

**Input:** the first line is `gain G offset O alpha A`:

- `G` is the gain in **Q2.14** as a raw `std::int16_t` (16384 means 1.0; it may be negative).
- `O` is an offset in raw counts, an `std::int16_t`.
- `A` is the filter coefficient in **Q15**, from 0 to 32767.

Each following line is one raw sample, an `std::int16_t` in decimal.

**Processing, per sample `s`:**

1. `p = (s - O) * G`, computed exactly. The calibrated value is `c = (p + 8192) >> 14` (an arithmetic shift:
   round to nearest, halves toward plus infinity), **saturated** to the `std::int16_t` range. Count every
   sample where saturation changed the value.
2. The filter state `y` is set to `c` for the first sample. For later samples,
   `y = y + ((A * (c - y) + 16384) >> 15)`, again an arithmetic shift.
3. Print `c y`.

After the last sample print `saturated N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long g, o, a;
    std::cin >> w >> g >> w >> o >> w >> a;
    long s;
    while (std::cin >> s) {
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string w;
    std::int64_t g, o, a;
    std::cin >> w >> g >> w >> o >> w >> a;
    std::int64_t s;
    std::int64_t y = 0;
    bool first = true;
    int saturated = 0;
    while (std::cin >> s) {
        const std::int64_t p = (s - o) * g;            // up to about 2^31 in magnitude: use 64 bits
        std::int64_t c = (p + 8192) >> 14;             // arithmetic shift: round half up
        if (c > INT16_MAX) { c = INT16_MAX; ++saturated; }
        else if (c < INT16_MIN) { c = INT16_MIN; ++saturated; }
        if (first) { y = c; first = false; }
        else y += (a * (c - y) + 16384) >> 15;
        std::cout << c << ' ' << y << '\n';
    }
    std::cout << "saturated " << saturated << '\n';
}
```

```hint
`s - O` can be as large as 65535 in magnitude, and multiplying by a 16-bit gain gets close to 2^31. Compute
the products in `std::int64_t` so nothing overflows, then shift and saturate.
```

```hint
With `A = 0` the filter never moves from the first sample; with `A = 32767` it almost follows the input.
Use these to sanity-check your update rule.
```

```stdin
gain 16384 offset 0 alpha 16384
100
200
200
-100
```

```expected
100 100
200 150
200 175
-100 38
saturated 0
```

```stdin
gain 32767 offset -100 alpha 8192
0
16383
-16500
1
```

```expected
200 200
32767 8342
-32768 -1935
202 -1401
saturated 2
```

```stdin
gain -16384 offset 32767 alpha 0
-32768
32767
0
```

```expected hidden
32767 32767
0 32767
32767 32767
saturated 1
```

```stdin
gain 16384 offset 0 alpha 32767
-3
-2
-1
5
```

```expected hidden
-3 -3
-2 -2
-1 -1
5 5
saturated 0
```

```stdin
gain 8192 offset 1 alpha 1
2
3
4
```

```expected hidden
1 1
1 1
2 1
saturated 0
```
:::

Go deeper: [Fixed-point arithmetic](#/learn/rt-embedded-cpp/fixed-point) and
[Memory layout and classic C functions](#/learn/iv-systems-and-low-level-rounds/memory-layout-and-classic-c-functions).
