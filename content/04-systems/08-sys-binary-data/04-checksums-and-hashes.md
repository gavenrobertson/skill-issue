---
title: Checksums and Hashes
summary: Detecting corrupted data - why simple sums are weak, Adler-32 (zlib), CRC-32 (Ethernet, ZIP, PNG, gzip) bit by bit and table-driven, FNV-1a for hash tables, and what none of them protect against.
---

## Detecting accidental corruption

Bits flip: on disks, in RAM, on networks, in buggy copy code. A **checksum** is a small value computed
from the data and stored or sent with it. The receiver recomputes it; a mismatch proves the data changed.
(A match doesn't prove it didn't, but a good checksum makes undetected corruption astronomically
unlikely for the kinds of errors that actually happen.)

What makes a checksum good is which errors it's **guaranteed** to catch:

| Checksum | Size | Guarantees / notes |
| --- | --- | --- |
| byte sum, XOR | 8-32 bits | misses reordered bytes and many double errors; nearly useless |
| Adler-32 | 32 bits | fast; weak on very short messages (zlib) |
| CRC-32 | 32 bits | catches **all** single-bit errors, all double-bit errors up to a long distance, all odd numbers of bit errors, and all **burst** errors up to 32 bits (Ethernet, ZIP, PNG, gzip) |
| CRC-32C | 32 bits | a better polynomial, with a hardware instruction on x86 (SSE 4.2) and ARM (iSCSI, ext4, Btrfs) |
| SHA-256 | 256 bits | a **cryptographic** hash: also resists deliberate tampering |

> **Warning:** CRCs, Adler-32 and FNV are **not** security mechanisms. Anyone who can change the data can
> recompute the checksum (and for CRCs, can even forge a chosen value with 4 bytes of their choice). To
> detect *malicious* modification you need a cryptographic MAC (HMAC-SHA-256) or a signature.

## Adler-32

Adler-32 (used inside zlib streams) keeps two 16-bit sums modulo 65521 (the largest prime below `2^16`):
`A` is 1 plus the sum of the bytes, `B` is the sum of the successive values of `A`. Because `B` weights
each byte by its distance from the end, swapping two bytes changes the result, unlike a plain sum.

```cpp
std::uint32_t adler32(std::string_view data) {
    std::uint32_t a = 1, b = 0;
    for (unsigned char c : data) {
        a = (a + c) % 65521;
        b = (b + a) % 65521;
    }
    return (b << 16) | a;
}
```

(Fast implementations take the `% 65521` only every few thousand bytes, which is safe as long as the sums
can't overflow 32 bits: up to 5552 bytes at a time.)

## CRC-32

A **cyclic redundancy check** treats the message as a giant binary polynomial and takes the remainder of
dividing it by a fixed **generator polynomial**, in arithmetic where addition is XOR (no carries). The
math is what gives CRCs their guarantees; the implementation is just shifts and XORs.

The standard CRC-32 (ISO-HDLC, as in zlib, PNG, gzip, ZIP and Ethernet) has these parameters:

- polynomial `0x04C11DB7`, processed **bit-reflected** (least significant bit first), which makes the
  reflected constant `0xEDB88320`;
- initial value `0xFFFFFFFF`, and the final value is XORed with `0xFFFFFFFF`;
- the standard **check value**: the CRC of the ASCII string `"123456789"` is `0xCBF43926`.

Bit by bit: XOR the byte into the low bits of the register, then 8 times shift right, XORing in the
polynomial whenever the bit shifted out was 1:

```cpp
std::uint32_t crc32_bitwise(std::string_view data) {
    std::uint32_t crc = 0xFFFFFFFF;
    for (unsigned char c : data) {
        crc ^= c;
        for (int k = 0; k < 8; ++k) crc = (crc >> 1) ^ (0xEDB88320u & (~(crc & 1) + 1));   // branchless "if (crc & 1)"
    }
    return crc ^ 0xFFFFFFFF;
}
```

### Table-driven CRC

The inner 8-step loop only depends on the low 8 bits of the register, so precompute its effect for all
256 possible bytes once. Then each byte costs one table lookup, a shift and an XOR:

```cpp run
#include <array>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string_view>

constexpr std::array<std::uint32_t, 256> make_crc_table() {
    std::array<std::uint32_t, 256> t{};
    for (std::uint32_t i = 0; i < 256; ++i) {
        std::uint32_t c = i;
        for (int k = 0; k < 8; ++k) c = (c & 1) ? (c >> 1) ^ 0xEDB88320u : c >> 1;
        t[i] = c;
    }
    return t;
}
constexpr auto crc_table = make_crc_table();   // computed by the compiler

// Streaming interface: crc = crc32_update(crc, chunk) for each chunk, starting from 0.
std::uint32_t crc32_update(std::uint32_t crc, std::string_view data) {
    crc ^= 0xFFFFFFFF;
    for (unsigned char c : data) crc = crc_table[(crc ^ c) & 0xFF] ^ (crc >> 8);
    return crc ^ 0xFFFFFFFF;
}

int main() {
    std::cout << std::hex << std::setfill('0');
    std::cout << std::setw(8) << crc32_update(0, "123456789") << '\n';                       // the check value
    std::cout << std::setw(8) << crc32_update(crc32_update(0, "12345"), "6789") << '\n';      // in two chunks
    std::cout << std::setw(8) << crc32_update(0, "") << ' ' << std::setw(8) << crc32_update(0, "a") << '\n';
}
```

```output
cbf43926
cbf43926
00000000 e8b7be43
```

The XORs with `0xFFFFFFFF` at the start and end of `crc32_update` cancel between chunks, so feeding the
data in pieces gives the same result as all at once: exactly what you need for files and network streams.
Faster implementations process 4, 8 or 16 bytes per step with several tables ("slicing-by-8"), or use the
CPU's carry-less multiply instruction.

## FNV-1a: a hash for hash tables

Hash tables need a hash that is fast and spreads similar keys well, not error-detection guarantees.
**FNV-1a** is a tiny, decent choice: for each byte, XOR it into the state, then multiply by a fixed prime.

| Variant | Offset basis | Prime |
| --- | --- | --- |
| 32-bit | `2166136261` (`0x811C9DC5`) | `16777619` (`0x01000193`) |
| 64-bit | `14695981039346656037` (`0xCBF29CE484222325`) | `1099511628211` (`0x100000001B3`) |

```cpp
std::uint32_t fnv1a32(std::string_view s) {
    std::uint32_t h = 2166136261u;
    for (unsigned char c : s) {
        h ^= c;
        h *= 16777619u;   // unsigned: wraps modulo 2^32, exactly what we want
    }
    return h;
}
```

Use **unsigned** arithmetic: the multiplication overflows on purpose. (A `std::uint16_t` state would be
promoted to `int` and could overflow as a *signed* multiplication: undefined behavior.) For hash tables
facing untrusted keys, prefer a seeded hash like SipHash, so attackers can't precompute colliding keys.

:::quiz
Which corruption is a 32-bit CRC **guaranteed** to detect?

- [x] Any single flipped bit.
- [x] Any burst of errors confined to 32 consecutive bits.
- [ ] Any change at all.
- [ ] An attacker who changes the data and the stored CRC.

No 32-bit value can detect every change (there are only `2^32` possible CRCs). But the algebra guarantees
detection of all single-bit errors and all bursts up to the CRC's width, which are the common physical
failure modes. Against an attacker, a CRC gives no protection at all.
:::

:::quiz
`std::uint16_t h = 40000; h = h * 3;` What happens?

- [ ] `h` becomes `120000 mod 65536 = 54464`, computed in 16-bit arithmetic.
- [x] `h * 3` is computed as `int` (120000, no overflow), then converted back: `h` is 54464.
- [ ] Undefined behavior: unsigned overflow.
- [ ] It doesn't compile.

`h` is promoted to `int` first, so the multiplication is 32-bit and doesn't overflow here; converting
120000 to `std::uint16_t` wraps modulo 65536. With `h = 60000` and `h * h`, though, the `int`
multiplication **would** overflow (UB), which is why hash code should use at least 32-bit unsigned types.
:::

:::exercise FNV-1a hashes {easy}
Compute the 32-bit and 64-bit FNV-1a hashes of each input line (the bytes of the line, without the
newline).

**Input:** lines until end of input.
**Output:** per line, the two hashes as lowercase hex with leading zeros (8 and 16 digits), separated by a
space.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>
#include <string_view>

std::uint32_t fnv1a32(std::string_view s) {
    std::uint32_t h = 2166136261u;
    for (unsigned char c : s) {
        h ^= c;
        h *= 16777619u;
    }
    return h;
}

std::uint64_t fnv1a64(std::string_view s) {
    std::uint64_t h = 14695981039346656037ull;
    for (unsigned char c : s) {
        h ^= c;
        h *= 1099511628211ull;
    }
    return h;
}

int main() {
    std::string line;
    std::cout << std::hex << std::setfill('0');
    while (std::getline(std::cin, line))
        std::cout << std::setw(8) << fnv1a32(line) << ' ' << std::setw(16) << fnv1a64(line) << '\n';
}
```

```hint
XOR first, then multiply (that's the "1a"; FNV-1 multiplies first). Iterate over `unsigned char`s so bytes
above 127 aren't sign-extended.
```

```stdin
a
hello world
```

```expected
e40c292c af63dc4c8601ec8c
d58b3fa7 779a65e7023cd2e7
```

```stdin

123456789
```

```expected
811c9dc5 cbf29ce484222325
bb86b11c 06d5573923c6cdfc
```

```stdin
The quick brown fox jumps over the lazy dog
Wikipedia
```

```expected hidden
048fff90 f3f9b7f5e7e47110
a1f3dd10 4510c56d4ae02c70
```
:::

:::exercise Adler-32 {medium}
Compute the Adler-32 checksum of each line, and also of the whole input (all lines concatenated **with**
their newline characters, as if it were one file), using a streaming implementation: an `Adler32` class
with `update(std::string_view)` and `value()` that you feed line by line.

**Input:** lines until end of input (every line, including the last, is followed by a newline in the
"file").
**Output:** per line, its checksum as 8 lowercase hex digits; then `file XXXXXXXX`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>
#include <string_view>

class Adler32 {
public:
    void update(std::string_view data) {
        for (unsigned char c : data) {
            a_ = (a_ + c) % 65521;
            b_ = (b_ + a_) % 65521;
        }
    }
    std::uint32_t value() const { return (b_ << 16) | a_; }
private:
    std::uint32_t a_ = 1, b_ = 0;
};

int main() {
    Adler32 file;
    std::string line;
    std::cout << std::hex << std::setfill('0');
    while (std::getline(std::cin, line)) {
        Adler32 one;
        one.update(line);
        std::cout << std::setw(8) << one.value() << '\n';
        file.update(line);
        file.update("\n");
    }
    std::cout << "file " << std::setw(8) << file.value() << '\n';
}
```

```hint
`A` starts at **1**, `B` at 0. The result is `(B << 16) | A`, so the checksum of an empty input is
`00000001`.
```

```stdin
Wikipedia
```

```expected
11e60398
file 158803a2
```

```stdin
123456789

hello world
```

```expected
091e01de
00000001
1a0b045d
file 42b60658
```

```stdin
ab
ba
```

```expected hidden
012600c4
012700c4
file 0650019b
```
:::

:::exercise CRC-32 catches every single-bit error {medium}
Implement the **bitwise** CRC-32 from the lesson (reflected polynomial `0xEDB88320`, initial value and
final XOR `0xFFFFFFFF`). For each input line, print its CRC, then demonstrate the single-bit guarantee:
flip each bit of the line's bytes one at a time, recompute the CRC, and count how many of these corrupted
versions have a **different** CRC from the original (it should always be all of them).

**Input:** lines until end of input.
**Output:** per line, `XXXXXXXX detected D/T` with the CRC in lowercase hex and `T = 8 * length`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <cstddef>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>
#include <string_view>

std::uint32_t crc32(std::string_view data) {
    std::uint32_t crc = 0xFFFFFFFF;
    for (unsigned char c : data) {
        crc ^= c;
        for (int k = 0; k < 8; ++k) crc = (crc >> 1) ^ (0xEDB88320u & (~(crc & 1) + 1));
    }
    return crc ^ 0xFFFFFFFF;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        const std::uint32_t original = crc32(line);
        std::size_t detected = 0;
        for (std::size_t i = 0; i < line.size(); ++i) {
            for (int bit = 0; bit < 8; ++bit) {
                std::string corrupted = line;
                corrupted[i] = static_cast<char>(corrupted[i] ^ (1 << bit));
                if (crc32(corrupted) != original) ++detected;
            }
        }
        std::cout << std::hex << std::setw(8) << std::setfill('0') << original << std::dec << " detected "
                  << detected << '/' << line.size() * 8 << '\n';
    }
}
```

```hint
`crc ^= byte`, then 8 times: if the low bit is 1, `crc = (crc >> 1) ^ 0xEDB88320`, else `crc >>= 1`. Don't
forget the final `^ 0xFFFFFFFF`. Check your code against the standard value: `"123456789"` gives
`cbf43926`.
```

```stdin
123456789
a
```

```expected
cbf43926 detected 72/72
e8b7be43 detected 8/8
```

```stdin

hello world
```

```expected
00000000 detected 0/0
0d4a1185 detected 88/88
```

```stdin
The quick brown fox jumps over the lazy dog
Wikipedia
```

```expected hidden
414fa339 detected 344/344
adaac02e detected 72/72
```

```checks
must 0xEDB88320|0xedb88320 :: Use the reflected CRC-32 polynomial 0xEDB88320.
```
:::
