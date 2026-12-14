---
title: CRCs and Checksums
summary: What a cyclic redundancy check computes and why it catches burst errors, the parameter model (width, poly, init, reflection, xorout) and standard check values, bitwise and table-driven implementations of CRC-8, CRC-16/CCITT-FALSE, CRC-16/MODBUS and CRC-32, and how simple checksums compare.
---

Every link in this module can corrupt bits: noise on a UART cable, a marginal I2C pull-up, a flash cell
wearing out. Protocols detect corruption by appending a short value computed from the data; the receiver
recomputes it and compares. The question is which function to use, and the embedded answer is almost always
a **CRC**.

## What a CRC is

Treat the message as a long binary polynomial and divide it by a fixed **generator polynomial** using
carry-less (XOR) arithmetic; the CRC is the remainder. In code, division is a shift register: shift message
bits in, and whenever a 1 falls off the top, XOR in the polynomial.

```cpp
// CRC-8, poly 0x07 (x^8 + x^2 + x + 1), MSB first: the textbook bitwise loop.
std::uint8_t crc8(const std::uint8_t* data, std::size_t n) {
    std::uint8_t crc = 0x00;                                   // init
    for (std::size_t i = 0; i < n; ++i) {
        crc ^= data[i];                                        // bring in 8 message bits
        for (int b = 0; b < 8; ++b)
            crc = (crc & 0x80) ? static_cast<std::uint8_t>((crc << 1) ^ 0x07) : static_cast<std::uint8_t>(crc << 1);
    }
    return crc;                                                // xorout 0
}
```

Why CRCs are good at their job: a CRC with an `n`-bit generator detects **every burst error** of length `n`
or less, every single-bit error, every error with an odd number of flipped bits if the polynomial has `(x + 1)`
as a factor, and all 2-bit errors up to a length that depends on the polynomial. These are exactly the error
patterns real links produce. A CRC is **not** a cryptographic hash: anyone can forge data with a chosen CRC.
For firmware authenticity you need a signature.

## The parameter model

"CRC-16" is not one algorithm. Every CRC is described by the parameters popularized by Ross Williams's
"painless guide" and catalogued in Greg Cook's CRC RevEng catalogue:

| Parameter | Meaning |
| --- | --- |
| `width` | number of bits (8, 16, 32...) |
| `poly` | generator polynomial without its top bit, in normal (MSB-first) form |
| `init` | register value before the first byte |
| `refin` | process each input byte LSB first (reflected) |
| `refout` | reflect the final register before `xorout` |
| `xorout` | XORed into the result |
| `check` | the CRC of the ASCII string `"123456789"`: the test vector |

| Name | width | poly | init | refin/refout | xorout | check |
| --- | --- | --- | --- | --- | --- | --- |
| CRC-8 (SMBus) | 8 | 0x07 | 0x00 | false | 0x00 | **0xF4** |
| CRC-8/MAXIM-DOW (1-Wire) | 8 | 0x31 | 0x00 | true | 0x00 | **0xA1** |
| CRC-16/CCITT-FALSE (IBM-3740) | 16 | 0x1021 | 0xFFFF | false | 0x0000 | **0x29B1** |
| CRC-16/XMODEM | 16 | 0x1021 | 0x0000 | false | 0x0000 | **0x31C3** |
| CRC-16/MODBUS | 16 | 0x8005 | 0xFFFF | true | 0x0000 | **0x4B37** |
| CRC-32 (Ethernet, zlib, PNG) | 32 | 0x04C11DB7 | 0xFFFFFFFF | true | 0xFFFFFFFF | **0xCBF43926** |

**Always verify an implementation against the check value.** A CRC that is "almost right" (wrong init,
reflection forgotten) still looks like a random number, and only the check value tells you.

Reflected CRCs are usually implemented with the bit-reversed polynomial and a right shift (`0xA001` for
CRC-16/MODBUS, `0xEDB88320` for CRC-32), which processes bytes LSB first without reversing anything explicitly.

> **Pitfall:** Microcontroller hardware CRC units often default to a CRC-32 polynomial **without**
> reflection and final XOR, so their output differs from zlib's `crc32()` for the same data. Newer units
> can be configured; check the reference manual before assuming compatibility with a PC tool.

## Table-driven CRCs

The bitwise loop costs 8 iterations per byte. Precompute what those 8 iterations do for each of the 256
possible top bytes, and each byte becomes one table lookup:

```cpp run
#include <array>
#include <cstdint>
#include <cstdio>
#include <string_view>

// Reflected CRC-32 (poly 0x04C11DB7, reversed 0xEDB88320): table built at compile time.
constexpr std::array<std::uint32_t, 256> makeTable() {
    std::array<std::uint32_t, 256> t{};
    for (std::uint32_t i = 0; i < 256; ++i) {
        std::uint32_t c = i;
        for (int b = 0; b < 8; ++b) c = (c & 1) ? (c >> 1) ^ 0xEDB88320u : c >> 1;
        t[i] = c;
    }
    return t;
}
constexpr auto kTable = makeTable();

std::uint32_t crc32(std::string_view s) {
    std::uint32_t crc = 0xFFFFFFFFu;
    for (unsigned char c : s) crc = (crc >> 8) ^ kTable[(crc ^ c) & 0xFF];
    return crc ^ 0xFFFFFFFFu;
}

// Non-reflected CRC-16/CCITT-FALSE, bitwise for comparison.
std::uint16_t crc16ccitt(std::string_view s) {
    std::uint16_t crc = 0xFFFF;
    for (unsigned char c : s) {
        crc ^= static_cast<std::uint16_t>(c << 8);
        for (int b = 0; b < 8; ++b)
            crc = (crc & 0x8000) ? static_cast<std::uint16_t>((crc << 1) ^ 0x1021) : static_cast<std::uint16_t>(crc << 1);
    }
    return crc;
}

int main() {
    std::printf("CRC-32(\"123456789\")        = %08X\n", static_cast<unsigned>(crc32("123456789")));
    std::printf("CRC-16/CCITT-FALSE(...)    = %04X\n", static_cast<unsigned>(crc16ccitt("123456789")));
    std::printf("CRC-32(\"\")                 = %08X\n", static_cast<unsigned>(crc32("")));
    std::printf("table[1] = %08X, table[128] = %08X\n", static_cast<unsigned>(kTable[1]), static_cast<unsigned>(kTable[128]));
}
```

```output
CRC-32("123456789")        = CBF43926
CRC-16/CCITT-FALSE(...)    = 29B1
CRC-32("")                 = 00000000
table[1] = 77073096, table[128] = EDB88320
```

The 1 KB table is a classic size/speed trade: on a small MCU a 16-entry **nibble table** (64 bytes for
CRC-32, two lookups per byte) is a good compromise, and "slicing-by-8" (8 KB of tables) is the fast option on
big cores.

A useful property: if the receiver runs the CRC over the message **including** the transmitted CRC (in the
right byte order), the result is a constant (zero for CRCs with `xorout = 0` and no reflection mismatch, a
fixed "residue" otherwise). Some protocols check frames that way.

## Checksums vs CRCs

| Method | Cost | Misses |
| --- | --- | --- |
| **Sum** of bytes (mod 256) | trivial | reordered bytes, compensating errors, many 2-bit errors |
| **XOR** of bytes (LRC) | trivial | reordering, any even number of flips in the same bit column |
| **Fletcher-16** (two running sums mod 255) | cheap | catches reordering; weaker than a CRC on bursts; cannot tell `0x00` from `0xFF` |
| **Internet checksum** (one's-complement sum of 16-bit words) | cheap | reordering of 16-bit words |
| **CRC** | a table lookup per byte, or hardware | detects all bursts up to its width; much stronger overall |

Simple checksums survive in protocols designed when every cycle counted (NMEA 0183 uses XOR, Intel HEX uses a
sum). For anything new, use a CRC of adequate width for the frame length.

:::quiz
An implementation of CRC-16/MODBUS returns `0x29B1` for `"123456789"`. What is most likely wrong?

- [x] It is actually computing CRC-16/CCITT-FALSE: wrong polynomial and reflection
- [ ] Nothing: `0x29B1` is the MODBUS check value
- [ ] Only the final XOR is wrong
- [ ] The bytes were processed in reverse order

`0x29B1` is the check value of CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF, not reflected). MODBUS uses poly
0x8005, reflected, and its check value is `0x4B37`.
:::

:::exercise CRC-8 of messages {easy}
Compute CRC-8 (poly `0x07`, init `0x00`, not reflected, xorout `0x00`) for each input line.

**Input:** lines of text (possibly with spaces; process every byte of the line, not the newline).

**Output:** for each line, `CRC-8 = 0xHH` (uppercase hex).

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::uint8_t crc = 0;
        std::cout << "CRC-8 = " << int(crc) << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::uint8_t crc = 0;
        for (unsigned char c : line) {
            crc ^= c;
            for (int b = 0; b < 8; ++b)
                crc = (crc & 0x80) ? static_cast<std::uint8_t>((crc << 1) ^ 0x07) : static_cast<std::uint8_t>(crc << 1);
        }
        std::printf("CRC-8 = 0x%02X\n", static_cast<unsigned>(crc));
    }
}
```

```hint
Verify with the check value first: the line `123456789` must give `0xF4`.
```

```stdin
123456789
hello
A
```

```expected
CRC-8 = 0xF4
CRC-8 = 0x92
CRC-8 = 0xC0
```

```stdin
The quick brown fox
0
```

```expected hidden
CRC-8 = 0x29
CRC-8 = 0x90
```
:::

:::exercise Generic table-driven CRC engine {medium}
Implement one table-driven CRC routine that handles any CRC of width 8 to 32 from its parameters, and verify
it against the catalogue.

**Input:** lines `WIDTH POLY INIT REFIN REFOUT XOROUT TEXT`: `POLY`, `INIT` and `XOROUT` in hex (with `0x`),
`REFIN`/`REFOUT` as `true`/`false`, and `TEXT` a word without spaces (the bytes to checksum).

**Output:** for each line, the CRC as `0x` followed by `ceil(WIDTH / 4)` uppercase hex digits.

**Requirement:** build a 256-entry table for each parameter set and process the data one byte per lookup.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int width;
    std::string poly, init, refin, refout, xorout, text;
    while (std::cin >> width >> poly >> init >> refin >> refout >> xorout >> text) {
        std::cout << "0x0\n";
    }
}
```

```cpp solution
#include <array>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

std::uint64_t reflect(std::uint64_t v, int bits) {
    std::uint64_t r = 0;
    for (int i = 0; i < bits; ++i)
        if (v & (std::uint64_t{1} << i)) r |= std::uint64_t{1} << (bits - 1 - i);
    return r;
}

int main() {
    int width;
    std::string poly, init, refin, refout, xorout, text;
    while (std::cin >> width >> poly >> init >> refin >> refout >> xorout >> text) {
        const std::uint64_t mask = (std::uint64_t{1} << width) - 1;
        const std::uint64_t p = std::stoull(poly, nullptr, 16), top = std::uint64_t{1} << (width - 1);
        const bool ri = refin == "true", ro = refout == "true";
        // MSB-first table: the register is kept "normal"; reflected input is handled by reflecting each byte.
        std::array<std::uint64_t, 256> table{};
        for (std::uint64_t i = 0; i < 256; ++i) {
            std::uint64_t c = i << (width - 8);
            for (int b = 0; b < 8; ++b) c = (c & top) ? ((c << 1) ^ p) & mask : (c << 1) & mask;
            table[i] = c;
        }
        std::uint64_t crc = std::stoull(init, nullptr, 16) & mask;
        for (unsigned char ch : text) {
            std::uint64_t byte = ri ? reflect(ch, 8) : ch;
            crc = ((crc << 8) & mask) ^ table[((crc >> (width - 8)) ^ byte) & 0xFF];
        }
        if (ro) crc = reflect(crc, width);
        crc = (crc ^ std::stoull(xorout, nullptr, 16)) & mask;
        std::printf("0x%0*llX\n", (width + 3) / 4, static_cast<unsigned long long>(crc));
    }
}
```

```hint
The simplest general design keeps the register in normal (MSB-first) orientation: reflect each input byte when
`REFIN` is true, and reflect the final register when `REFOUT` is true. The table entry for byte `i` is the
register after shifting `i << (WIDTH - 8)` through 8 steps of the bitwise algorithm.
```

```hint
Mask with `(1 << WIDTH) - 1` after every shift, using a 64-bit type so `WIDTH = 32` does not overflow.
```

```stdin
8 0x07 0x00 false false 0x00 123456789
8 0x31 0x00 true true 0x00 123456789
16 0x1021 0xFFFF false false 0x0000 123456789
16 0x1021 0x0000 false false 0x0000 123456789
16 0x8005 0xFFFF true true 0x0000 123456789
32 0x04C11DB7 0xFFFFFFFF true true 0xFFFFFFFF 123456789
```

```expected
0xF4
0xA1
0x29B1
0x31C3
0x4B37
0xCBF43926
```

```stdin
16 0x8005 0x0000 true true 0x0000 123456789
16 0x1021 0x0000 true true 0x0000 123456789
32 0x1EDC6F41 0xFFFFFFFF true true 0xFFFFFFFF 123456789
32 0x04C11DB7 0xFFFFFFFF false false 0xFFFFFFFF 123456789
12 0x80F 0x000 false true 0x000 123456789
```

```expected hidden
0xBB3D
0x2189
0xE3069283
0xFC891918
0xDAF
```

```checks
must 256 :: Build a 256-entry lookup table.
```
:::

:::exercise Which check catches it? {medium}
Compare how well four integrity checks detect typical corruptions of a message.

**Input:** the first line is `msg HEX` (bytes as hex pairs, no spaces). Each following line is one corruption,
applied to the **original** message:

- `swap I J`: exchange bytes `I` and `J` (0-based);
- `flip I B`: flip bit `B` (0 = LSB) of byte `I`;
- `add I D`: add `D` to byte `I` and subtract `D` from byte `I + 1` (both modulo 256);
- `zero I`: set byte `I` to `0x00`, and byte `I + 1` to its old value plus the old value of byte `I` (mod 256).

**Checks:** `sum8` (sum of bytes mod 256), `xor8` (XOR of bytes), `fletcher16` (`s1 = (s1 + byte) % 255`,
`s2 = (s2 + s1) % 255`, starting at 0; value `(s2 << 8) | s1`), and `crc16` (CRC-16/CCITT-FALSE).

**Output:** for each corruption, the line as given, a colon, then for each check in the order above
` NAME=yes` if its value differs from the original message's value, else ` NAME=no`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w, hex;
    std::cin >> w >> hex;
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

using Bytes = std::vector<std::uint8_t>;

unsigned sum8(const Bytes& b) { unsigned s = 0; for (auto x : b) s = (s + x) & 0xFF; return s; }
unsigned xor8(const Bytes& b) { unsigned s = 0; for (auto x : b) s ^= x; return s; }
unsigned fletcher16(const Bytes& b) {
    unsigned s1 = 0, s2 = 0;
    for (auto x : b) { s1 = (s1 + x) % 255; s2 = (s2 + s1) % 255; }
    return (s2 << 8) | s1;
}
unsigned crc16(const Bytes& b) {
    std::uint16_t crc = 0xFFFF;
    for (auto x : b) {
        crc ^= static_cast<std::uint16_t>(x << 8);
        for (int i = 0; i < 8; ++i)
            crc = (crc & 0x8000) ? static_cast<std::uint16_t>((crc << 1) ^ 0x1021) : static_cast<std::uint16_t>(crc << 1);
    }
    return crc;
}

int main() {
    std::string w, hex;
    std::cin >> w >> hex;
    Bytes orig;
    for (std::size_t i = 0; i + 1 < hex.size(); i += 2) orig.push_back(static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16)));
    unsigned (*checks[4])(const Bytes&) = {sum8, xor8, fletcher16, crc16};
    const char* names[4] = {"sum8", "xor8", "fletcher16", "crc16"};
    std::string op;
    while (std::cin >> op) {
        Bytes m = orig;
        long a, b;
        std::string line = op;
        if (op == "zero") {
            std::cin >> a;
            line += ' ' + std::to_string(a);
            m[a + 1] = static_cast<std::uint8_t>(m[a + 1] + m[a]);
            m[a] = 0;
        } else {
            std::cin >> a >> b;
            line += ' ' + std::to_string(a) + ' ' + std::to_string(b);
            if (op == "swap") std::swap(m[a], m[b]);
            else if (op == "flip") m[a] ^= static_cast<std::uint8_t>(1u << b);
            else if (op == "add") {
                m[a] = static_cast<std::uint8_t>(m[a] + b);
                m[a + 1] = static_cast<std::uint8_t>(m[a + 1] - b);
            }
        }
        std::cout << line << ':';
        for (int i = 0; i < 4; ++i) std::cout << ' ' << names[i] << '=' << (checks[i](m) != checks[i](orig) ? "yes" : "no");
        std::cout << '\n';
    }
}
```

```hint
Write one function per check that takes the whole message, compute each on the original once, and compare
with the corrupted copy.
```

```stdin
msg 0102030405060708
swap 0 1
flip 3 0
add 2 5
flip 0 7
```

```expected
swap 0 1: sum8=no xor8=no fletcher16=yes crc16=yes
flip 3 0: sum8=yes xor8=yes fletcher16=yes crc16=yes
add 2 5: sum8=no xor8=yes fletcher16=yes crc16=yes
flip 0 7: sum8=yes xor8=yes fletcher16=yes crc16=yes
```

```stdin
msg 10FF203040
zero 0
swap 1 4
add 3 16
```

```expected hidden
zero 0: sum8=no xor8=yes fletcher16=yes crc16=yes
swap 1 4: sum8=no xor8=no fletcher16=yes crc16=yes
add 3 16: sum8=no xor8=no fletcher16=yes crc16=yes
```
:::
