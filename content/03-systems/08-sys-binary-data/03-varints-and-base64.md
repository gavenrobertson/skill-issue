---
title: Varints, Zigzag and Base64
summary: Compact and text-safe encodings - hex, LEB128 variable-length integers (as used by Protocol Buffers, WebAssembly and DWARF) with safe decoding, zigzag encoding for signed values, and Base64 with padding and validation.
---

## Hex: the debugging encoding

Hexadecimal writes each byte as two digits `0-9a-f`. It doubles the size, but it's trivially readable and
reversible, which makes it the standard way to show binary data in logs, tests and debuggers:

```cpp
constexpr char digits[] = "0123456789abcdef";
for (std::uint8_t b : bytes) out << digits[b >> 4] << digits[b & 0xF];   // high nibble, then low
```

Decoding maps each character back to its value (`'0'..'9'`, `'a'..'f'`, `'A'..'F'`) and must reject
anything else and odd lengths.

## Variable-length integers (LEB128)

Most integers in real data are small: lengths, counts, IDs, deltas. Storing every one as a fixed 8 bytes
wastes space. A **varint** uses as many bytes as the value needs. The most common scheme, **unsigned
LEB128** (Little-Endian Base 128, used by Protocol Buffers, WebAssembly, DWARF debug info and Android's
DEX), works like this:

- split the value into 7-bit groups, least significant group first;
- emit each group as a byte, with the high bit (`0x80`) set if **more bytes follow**.

| Value | Groups (7 bits, low first) | Bytes |
| --- | --- | --- |
| `0` | `0000000` | `00` |
| `1` | `0000001` | `01` |
| `127` | `1111111` | `7f` |
| `128` | `0000000`, `0000001` | `80 01` |
| `300` | `0101100`, `0000010` | `ac 02` |
| `2^64 - 1` | nine groups of `1111111`, then `0000001` | `ff ff ff ff ff ff ff ff ff 01` (10 bytes) |

```cpp run
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <vector>

void put_varint(std::vector<std::uint8_t>& out, std::uint64_t v) {
    while (v >= 0x80) {
        out.push_back(static_cast<std::uint8_t>(v | 0x80));   // low 7 bits + "more follows"
        v >>= 7;
    }
    out.push_back(static_cast<std::uint8_t>(v));              // last byte: high bit clear
}

int main() {
    for (std::uint64_t v : {0ull, 127ull, 128ull, 300ull, 16384ull, ~0ull}) {
        std::vector<std::uint8_t> out;
        put_varint(out, v);
        std::cout << std::setw(20) << v << ':';
        for (auto b : out) std::cout << ' ' << std::hex << std::setw(2) << std::setfill('0') << +b;
        std::cout << std::dec << std::setfill(' ') << '\n';
    }
}
```

```output
                   0: 00
                 127: 7f
                 128: 80 01
                 300: ac 02
               16384: 80 80 01
18446744073709551615: ff ff ff ff ff ff ff ff ff 01
```

### Decoding safely

Decoding reverses it: take the low 7 bits of each byte, shift them into place (`7 * i`), and stop at a
byte without the high bit. Real decoders must also handle **malicious or corrupt input**:

- **Truncation**: the data ends while the last byte still says "more follows".
- **Too long**: a `uint64_t` needs at most 10 bytes. An 11th byte would shift by 70 bits, which is
  undefined behavior on a 64-bit integer.
- **Overflow**: in the 10th byte only the lowest bit is usable (`9 * 7 = 63` bits come before it).
- **Non-canonical** encodings like `80 00` (zero in two bytes) are accepted by most decoders but rejected
  by strict ones, because they allow two different encodings of the same value.

```cpp
// Returns false on truncated or invalid input; advances pos past the varint on success.
bool get_varint(const std::vector<std::uint8_t>& in, std::size_t& pos, std::uint64_t& out) {
    std::uint64_t v = 0;
    for (int i = 0; i < 10; ++i) {
        if (pos >= in.size()) return false;                   // truncated
        const std::uint8_t b = in[pos++];
        if (i == 9 && b > 1) return false;                    // would overflow 64 bits
        v |= std::uint64_t{b & 0x7Fu} << (7 * i);
        if (!(b & 0x80)) { out = v; return true; }
    }
    return false;                                             // more than 10 bytes
}
```

## Zigzag: varints for signed numbers

A negative `int64_t` converted to `uint64_t` is a huge number (`-1` is `2^64 - 1`), so it takes the full
10 bytes as a varint. **Zigzag encoding** (Protocol Buffers' `sint32`/`sint64`) maps signed values to
unsigned ones so that small magnitudes stay small:

| Signed | 0 | -1 | 1 | -2 | 2 | ... | `INT64_MAX` | `INT64_MIN` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Zigzag | 0 | 1 | 2 | 3 | 4 | ... | `2^64 - 2` | `2^64 - 1` |

```cpp
std::uint64_t zigzag(std::int64_t n) {
    return (static_cast<std::uint64_t>(n) << 1) ^ static_cast<std::uint64_t>(n >> 63);   // n >> 63: all 0s or all 1s
}
std::int64_t unzigzag(std::uint64_t z) {
    return static_cast<std::int64_t>((z >> 1) ^ (~(z & 1) + 1));   // ~(z&1)+1 == -(z&1): all 1s if odd
}
```

The shift `n >> 63` is an arithmetic shift of a signed value (well-defined since C++20), producing all
ones for negative `n`. Shifting the **unsigned** value left avoids undefined behavior on signed overflow.

> **Note:** DWARF and WebAssembly use **SLEB128** for signed values instead: the same 7-bit groups, but the
> value is sign-extended from the last group's bit 6. Both work; zigzag is simpler to get right.

:::quiz
How many bytes does the unsigned LEB128 encoding of `16383` (`2^14 - 1`) take, and of `16384`?

- [ ] 2 and 2
- [x] 2 and 3
- [ ] 3 and 3
- [ ] 1 and 2

Each byte carries 7 bits. `16383` needs 14 bits: two bytes (`ff 7f`). `16384` needs 15 bits: three bytes
(`80 80 01`).
:::

## Base64: binary as text

Some channels only carry text: JSON, XML, email, URLs, HTTP headers, PEM certificates. **Base64** (RFC
4648) encodes every **3 bytes** as **4 characters** from a 64-character alphabet:
`A-Z`, `a-z`, `0-9`, `+`, `/`. Each character carries 6 bits:

```
bytes:   M        a        n
bits:    01001101 01100001 01101110
groups:  010011 010110 000101 101110
values:  19     22     5      46
chars:   T      W      F      u        ->  "TWFu"
```

If the input length isn't a multiple of 3, the last group is padded with zero bits and the output with
`=`: one leftover byte gives 2 characters + `==`, two leftover bytes give 3 characters + `=`. So the output
length is always `4 * ceil(n / 3)`, and the overhead is 33%.

```cpp run
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <string>
#include <string_view>

std::string base64_encode(std::string_view in) {
    static constexpr char table[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    out.reserve((in.size() + 2) / 3 * 4);
    std::size_t i = 0;
    for (; i + 3 <= in.size(); i += 3) {
        const std::uint32_t v = std::uint32_t{static_cast<unsigned char>(in[i])} << 16 |
                                std::uint32_t{static_cast<unsigned char>(in[i + 1])} << 8 |
                                static_cast<unsigned char>(in[i + 2]);
        out += table[v >> 18];
        out += table[(v >> 12) & 63];
        out += table[(v >> 6) & 63];
        out += table[v & 63];
    }
    const std::size_t rest = in.size() - i;
    if (rest) {
        std::uint32_t v = std::uint32_t{static_cast<unsigned char>(in[i])} << 16;
        if (rest == 2) v |= std::uint32_t{static_cast<unsigned char>(in[i + 1])} << 8;
        out += table[v >> 18];
        out += table[(v >> 12) & 63];
        out += rest == 2 ? table[(v >> 6) & 63] : '=';
        out += '=';
    }
    return out;
}

int main() {
    for (const char* s : {"Man", "Ma", "M", "", "hello, world"}) std::cout << '"' << s << "\" -> " << base64_encode(s) << '\n';
}
```

```output
"Man" -> TWFu
"Ma" -> TWE=
"M" -> TQ==
"" ->
"hello, world" -> aGVsbG8sIHdvcmxk
```

Note the casts to `unsigned char`: `char` is signed on x86, so a byte like `0xFF` would otherwise become a
negative `int` and sign-extend into the high bits.

Decoding reverses the table (a 256-entry lookup array of 6-bit values, with an "invalid" marker), takes
4 characters at a time, and must validate: the length is a multiple of 4, every character is in the
alphabet, `=` only appears at the end (at most two), and the bits dropped by padding are zero. The
**URL-safe** variant (`base64url`) uses `-` and `_` instead of `+` and `/`, and often omits the padding.

:::quiz
How long is the Base64 encoding (with padding) of a 10-byte input?

- [ ] 13
- [ ] 14
- [x] 16
- [ ] 20

10 bytes are 3 full groups (12 characters) plus 1 leftover byte, which becomes 2 characters and `==`:
16 characters, `4 * ceil(10 / 3)`.
:::

:::exercise Hex encode and decode {easy}
Implement `to_hex` (bytes to lowercase hex) and `from_hex` (hex to bytes, accepting both cases). `from_hex`
must reject odd lengths and invalid characters.

**Input:** commands until end of input: `enc TEXT` encodes the bytes of the rest of the line after the
space (may be empty or contain spaces); `dec HEX` decodes a hex string and prints the bytes as text.
**Output:** the result, or `error` for invalid hex.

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
#include <iostream>
#include <optional>
#include <string>
#include <string_view>

std::string to_hex(std::string_view bytes) {
    static constexpr char digits[] = "0123456789abcdef";
    std::string out;
    out.reserve(bytes.size() * 2);
    for (char ch : bytes) {
        const auto b = static_cast<unsigned char>(ch);
        out += digits[b >> 4];
        out += digits[b & 0xF];
    }
    return out;
}

int nibble(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

std::optional<std::string> from_hex(std::string_view hex) {
    if (hex.size() % 2) return std::nullopt;
    std::string out;
    for (std::size_t i = 0; i < hex.size(); i += 2) {
        const int hi = nibble(hex[i]), lo = nibble(hex[i + 1]);
        if (hi < 0 || lo < 0) return std::nullopt;
        out += static_cast<char>(hi << 4 | lo);
    }
    return out;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        const std::string_view cmd = std::string_view(line).substr(0, 3);
        const std::string_view arg = line.size() > 4 ? std::string_view(line).substr(4) : std::string_view();
        if (cmd == "enc") {
            std::cout << to_hex(arg) << '\n';
        } else if (cmd == "dec") {
            auto r = from_hex(arg);
            std::cout << (r ? *r : "error") << '\n';
        }
    }
}
```

```hint
High nibble `b >> 4`, low nibble `b & 0xF`. Convert each `char` to `unsigned char` first, or bytes above
127 give negative indices.
```

```stdin
enc Hi!
dec 486921
enc hello world
```

```expected
486921
Hi!
68656c6c6f20776f726c64
```

```stdin
dec 4A4b
dec 123
dec zz
enc 
```

```expected
JK
error
error

```

```stdin
dec 
enc ~
dec 7E7e
dec 4g
```

```expected hidden

7e
~~
error
```
:::

:::exercise LEB128 encoder {medium}
Encode unsigned 64-bit integers as LEB128 varints and also decode your output again (with the safe
decoder from the lesson) to check the round trip.

**Input:** unsigned integers (up to `2^64 - 1`) until end of input.
**Output:** per number, `N -> bytes (k bytes)` with the bytes in lowercase two-digit hex separated by
spaces, then a last line `total T bytes, round trip ok` (or `round trip FAILED`).

```cpp starter
#include <cstdint>
#include <iostream>
#include <vector>

int main() {
    std::uint64_t v;
    while (std::cin >> v) {
    }
}
```

```cpp solution
#include <cstddef>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <vector>

void put_varint(std::vector<std::uint8_t>& out, std::uint64_t v) {
    while (v >= 0x80) {
        out.push_back(static_cast<std::uint8_t>(v | 0x80));
        v >>= 7;
    }
    out.push_back(static_cast<std::uint8_t>(v));
}

bool get_varint(const std::vector<std::uint8_t>& in, std::size_t& pos, std::uint64_t& out) {
    std::uint64_t v = 0;
    for (int i = 0; i < 10; ++i) {
        if (pos >= in.size()) return false;
        const std::uint8_t b = in[pos++];
        if (i == 9 && b > 1) return false;
        v |= std::uint64_t{b & 0x7Fu} << (7 * i);
        if (!(b & 0x80)) {
            out = v;
            return true;
        }
    }
    return false;
}

int main() {
    std::vector<std::uint64_t> values;
    std::vector<std::uint8_t> all;
    std::uint64_t v;
    while (std::cin >> v) {
        values.push_back(v);
        std::vector<std::uint8_t> one;
        put_varint(one, v);
        std::cout << v << " ->";
        for (auto b : one) std::cout << ' ' << std::hex << std::setw(2) << std::setfill('0') << +b << std::dec;
        std::cout << " (" << one.size() << (one.size() == 1 ? " byte)\n" : " bytes)\n");
        all.insert(all.end(), one.begin(), one.end());
    }
    std::size_t pos = 0;
    bool ok = true;
    for (std::uint64_t expected : values) {
        std::uint64_t got = 0;
        ok = ok && get_varint(all, pos, got) && got == expected;
    }
    ok = ok && pos == all.size();
    std::cout << "total " << all.size() << " bytes, round trip " << (ok ? "ok" : "FAILED") << '\n';
}
```

```hint
`v | 0x80` keeps the low 7 bits of `v` and sets the continuation bit; the cast to `std::uint8_t` drops the
rest.
```

```hint
Decode the concatenation of all encodings in one pass: each varint knows where it ends, which is why they
can be packed back to back without separators.
```

```stdin
1
300
0
```

```expected
1 -> 01 (1 byte)
300 -> ac 02 (2 bytes)
0 -> 00 (1 byte)
total 4 bytes, round trip ok
```

```stdin
127
128
16383
16384
```

```expected
127 -> 7f (1 byte)
128 -> 80 01 (2 bytes)
16383 -> ff 7f (2 bytes)
16384 -> 80 80 01 (3 bytes)
total 8 bytes, round trip ok
```

```stdin
18446744073709551615
9223372036854775808
4294967296
```

```expected hidden
18446744073709551615 -> ff ff ff ff ff ff ff ff ff 01 (10 bytes)
9223372036854775808 -> 80 80 80 80 80 80 80 80 80 01 (10 bytes)
4294967296 -> 80 80 80 80 10 (5 bytes)
total 25 bytes, round trip ok
```

```stdin
```

```expected hidden
total 0 bytes, round trip ok
```
:::

:::exercise Zigzag varints {medium}
Encode signed 64-bit integers with **zigzag** followed by LEB128, and compare the size with encoding the
plain two's complement value (cast to `std::uint64_t`) as a varint.

**Input:** signed integers (full `std::int64_t` range) until end of input.
**Output:** per number, `N zigzag=Z bytes=k plain=p` where `Z` is the zigzag value, `k` the size of its
varint and `p` the size of the plain varint, then the decoded value check: `total zigzag K plain P`, and
`decode ok` if unzigzag(zigzag(n)) == n for every input (else `decode FAILED`).

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::int64_t n;
    while (std::cin >> n) {
    }
}
```

```cpp solution
#include <cstddef>
#include <cstdint>
#include <iostream>

std::uint64_t zigzag(std::int64_t n) {
    return (static_cast<std::uint64_t>(n) << 1) ^ static_cast<std::uint64_t>(n >> 63);
}

std::int64_t unzigzag(std::uint64_t z) {
    return static_cast<std::int64_t>((z >> 1) ^ (~(z & 1) + 1));
}

std::size_t varint_size(std::uint64_t v) {
    std::size_t n = 1;
    while (v >= 0x80) {
        v >>= 7;
        ++n;
    }
    return n;
}

int main() {
    std::int64_t n;
    std::size_t total_z = 0, total_p = 0;
    bool ok = true;
    while (std::cin >> n) {
        const std::uint64_t z = zigzag(n);
        const std::size_t kz = varint_size(z), kp = varint_size(static_cast<std::uint64_t>(n));
        total_z += kz;
        total_p += kp;
        ok = ok && unzigzag(z) == n;
        std::cout << n << " zigzag=" << z << " bytes=" << kz << " plain=" << kp << '\n';
    }
    std::cout << "total zigzag " << total_z << " plain " << total_p << '\n' << (ok ? "decode ok" : "decode FAILED") << '\n';
}
```

```hint
`n >> 63` (on the signed value) is 0 for non-negative `n` and all ones for negative `n`; XORing with it
flips all bits of negative numbers. Shift the **unsigned** copy left, so `INT64_MIN << 1` isn't signed
overflow.
```

```hint
`~(z & 1) + 1` is `-(z & 1)` written without negating an unsigned: all ones if `z` is odd, else 0.
```

```stdin
0
-1
1
-2
63
-64
64
```

```expected
0 zigzag=0 bytes=1 plain=1
-1 zigzag=1 bytes=1 plain=10
1 zigzag=2 bytes=1 plain=1
-2 zigzag=3 bytes=1 plain=10
63 zigzag=126 bytes=1 plain=1
-64 zigzag=127 bytes=1 plain=10
64 zigzag=128 bytes=2 plain=1
total zigzag 8 plain 34
decode ok
```

```stdin
9223372036854775807
-9223372036854775808
```

```expected
9223372036854775807 zigzag=18446744073709551614 bytes=10 plain=9
-9223372036854775808 zigzag=18446744073709551615 bytes=10 plain=10
total zigzag 20 plain 19
decode ok
```

```stdin
-300
300
-1000000
```

```expected hidden
-300 zigzag=599 bytes=2 plain=10
300 zigzag=600 bytes=2 plain=2
-1000000 zigzag=1999999 bytes=3 plain=10
total zigzag 7 plain 22
decode ok
```
:::
