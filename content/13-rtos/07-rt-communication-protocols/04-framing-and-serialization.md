---
title: Framing and Serialization
summary: Finding message boundaries in a byte stream - length prefixes, SLIP and HDLC-style byte stuffing, and COBS with its fixed overhead - and turning structs into bytes without undefined behaviour, using explicit shifts, memcpy and a defined byte order.
---

A UART or a TCP socket delivers a stream of bytes with no boundaries. Before you can check a CRC or parse a
field you need to know where a message starts and ends, and you need both ends to agree on how a 32-bit
number becomes four bytes. This lesson covers both halves.

## Three ways to frame

| Approach | How | Weakness |
| --- | --- | --- |
| **Length prefix** | `SOF LEN payload CRC` | a corrupted `LEN` makes the receiver swallow the wrong number of bytes; recovery needs a resync strategy (next lesson) |
| **Delimiter + escaping** | a reserved byte marks the end; occurrences in the data are escaped | overhead depends on the data: worst case doubles the size |
| **COBS** | delimiter `0x00`, zeros removed from the data by encoding | at most 1 byte of overhead per 254 bytes, always |

### SLIP

SLIP (RFC 1055) is the simplest escaping scheme: `END = 0xC0` terminates a frame; inside the data, `0xC0`
becomes `0xDB 0xDC` and `0xDB` (`ESC`) becomes `0xDB 0xDD`. Many implementations also send an `END` before the
frame to flush line noise. HDLC and PPP use the same idea with a `0x7E` flag and `0x7D` escape (followed by
the byte XOR `0x20`).

### COBS

**Consistent Overhead Byte Stuffing** (Cheshire and Baker) removes every zero from the data, so `0x00` can be
used as an unambiguous delimiter. The encoded data is a sequence of blocks; each starts with a **code byte**
`n` (1 to 255) followed by `n - 1` non-zero data bytes:

- code `n < 0xFF`: the `n - 1` bytes are followed by a zero in the original data (except at the very end of the
  message, where the final implicit zero is dropped);
- code `0xFF`: 254 data bytes with **no** zero after them (a long run without zeros).

```text
data:     11 22 00 33           encoded: 03 11 22 02 33       (then the 00 delimiter)
data:     00                    encoded: 01 01
data:     11 00 00              encoded: 02 11 01 01
```

Overhead is exactly 1 byte for messages up to 254 bytes, which makes buffer sizing trivial, and decoding is a
single pass with no lookahead. A receiver resynchronizes at the next `0x00` no matter what garbage came before.

## Serializing without undefined behaviour

The tempting approach is to `memcpy` (or worse, cast) a struct to bytes and send it. Problems:

- **padding**: the compiler inserts padding bytes between members for alignment, and their values are
  unspecified (leaking stack data onto the wire);
- **byte order**: x86 and Arm (as normally configured) are little-endian, many protocols are big-endian
  ("network byte order");
- **layout**: member sizes and alignment differ between compilers and targets; bit-field layout is
  implementation-defined;
- **casting** a byte buffer to `const Header*` breaks alignment requirements (a fault on Cortex-M0, which has
  no unaligned access) and strict aliasing rules.

`#pragma pack(1)` fixes padding but not byte order, and produces slow unaligned accesses. The portable approach
is to serialize **field by field** with shifts, which is correct on any host:

```cpp run
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <vector>

void putU16be(std::vector<std::uint8_t>& out, std::uint16_t v) {
    out.push_back(static_cast<std::uint8_t>(v >> 8));
    out.push_back(static_cast<std::uint8_t>(v));
}
void putU32le(std::vector<std::uint8_t>& out, std::uint32_t v) {
    for (int i = 0; i < 4; ++i) out.push_back(static_cast<std::uint8_t>(v >> (8 * i)));
}
std::uint32_t getU32le(const std::uint8_t* p) {
    return std::uint32_t{p[0]} | std::uint32_t{p[1]} << 8 | std::uint32_t{p[2]} << 16 | std::uint32_t{p[3]} << 24;
}

int main() {
    std::vector<std::uint8_t> buf;
    putU16be(buf, 0x1234);
    putU32le(buf, 0xAABBCCDD);
    std::int16_t temp = -250;                           // signed values: convert to unsigned first
    putU16be(buf, static_cast<std::uint16_t>(temp));
    for (auto b : buf) std::printf("%02X ", b);
    std::printf("\n");
    std::printf("read back %08X\n", static_cast<unsigned>(getU32le(buf.data() + 2)));
    std::uint16_t raw = static_cast<std::uint16_t>(buf[6] << 8 | buf[7]);
    std::printf("temp back %d\n", static_cast<int>(static_cast<std::int16_t>(raw)));
    // memcpy is the safe way to reinterpret bytes as a native integer (host byte order!):
    std::uint32_t native;
    std::memcpy(&native, buf.data() + 2, 4);
    std::printf("native load %08X on this little-endian host\n", static_cast<unsigned>(native));
}
```

```output
12 34 DD CC BB AA FF 06
read back AABBCCDD
temp back -250
native load AABBCCDD on this little-endian host
```

Shifts describe the **wire** format and never depend on the host's endianness, so the same code works on a
big-endian target. C++20 adds `std::endian` to detect the host order and C++23 adds `std::byteswap`, but with
shifts you rarely need either. Compilers recognize these shift patterns and emit single load or byte-swap
instructions where the target supports them.

:::quiz
What does SLIP encode the two data bytes `DB C0` as (without the leading and trailing `END`)?

- [x] `DB DD DB DC`
- [ ] `DB DC DB DD`
- [ ] `DB C0`
- [ ] `DD DC`

Each special byte is escaped separately: `DB` (ESC) becomes `DB DD`, and `C0` (END) becomes `DB DC`.
:::

:::exercise SLIP encoder and decoder {easy}
Encode and decode SLIP frames.

**Input:** lines `encode HEX` or `decode HEX` (bytes as uppercase hex pairs without spaces; `HEX` can be `-`
for an empty payload in `encode`).

**Encode:** escape `C0` as `DB DC` and `DB` as `DB DD`, and append `C0`. **Decode:** the input is one frame that
must end with `C0` (the final byte); `DB DC` becomes `C0`, `DB DD` becomes `DB`. Errors: `missing END` if the
last byte is not `C0`, `bad escape` if `DB` is followed by anything other than `DC`/`DD` (or by nothing),
`unexpected END` if `C0` appears before the last byte.

**Output:** the resulting bytes as uppercase hex pairs separated by spaces (`(empty)` for an empty decode),
or `error: MESSAGE`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string op, hex;
    while (std::cin >> op >> hex) {
        std::cout << hex << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

std::vector<std::uint8_t> parse(const std::string& hex) {
    std::vector<std::uint8_t> v;
    if (hex == "-") return v;
    for (std::size_t i = 0; i + 1 < hex.size(); i += 2) v.push_back(static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16)));
    return v;
}

void print(const std::vector<std::uint8_t>& v) {
    if (v.empty()) { std::cout << "(empty)\n"; return; }
    for (std::size_t i = 0; i < v.size(); ++i) std::printf(i ? " %02X" : "%02X", v[i]);
    std::printf("\n");
    std::fflush(stdout);
}

int main() {
    std::string op, hex;
    while (std::cin >> op >> hex) {
        auto in = parse(hex);
        std::vector<std::uint8_t> out;
        if (op == "encode") {
            for (auto b : in) {
                if (b == 0xC0) { out.push_back(0xDB); out.push_back(0xDC); }
                else if (b == 0xDB) { out.push_back(0xDB); out.push_back(0xDD); }
                else out.push_back(b);
            }
            out.push_back(0xC0);
            print(out);
            continue;
        }
        std::string error;
        if (in.empty() || in.back() != 0xC0) error = "missing END";
        for (std::size_t i = 0; error.empty() && i + 1 < in.size(); ++i) {
            if (in[i] == 0xC0) error = "unexpected END";
            else if (in[i] == 0xDB) {
                std::uint8_t n = i + 2 < in.size() ? in[i + 1] : 0;
                if (n == 0xDC) out.push_back(0xC0);
                else if (n == 0xDD) out.push_back(0xDB);
                else error = "bad escape";
                ++i;
            } else {
                out.push_back(in[i]);
            }
        }
        if (!error.empty()) {
            std::cout << "error: " << error << '\n';
            std::cout.flush();
        } else {
            print(out);
        }
    }
}
```

```hint
When decoding, stop before the final `C0`: it is the terminator, not data. An escape byte must have a partner
*before* that terminator.
```

```stdin
encode 0102C003DB
decode 0102DBDC03DBDDC0
encode -
decode C0
```

```expected
01 02 DB DC 03 DB DD C0
01 02 C0 03 DB
C0
(empty)
```

```stdin
decode 0102
decode 01DBC0
decode 01C002C0
decode DB01C0
```

```expected hidden
error: missing END
error: bad escape
error: unexpected END
error: bad escape
```
:::

:::exercise COBS encoder and decoder {medium}
Implement COBS encoding and decoding with validation.

**Input:** lines `encode HEX` or `decode HEX` (uppercase hex pairs; `-` means no bytes). Encoded data is given
**without** the trailing `00` delimiter, and encoder output must not include it either.

**Decode errors:** `zero byte in encoded data` if a `00` appears, `truncated block` if a code byte promises more
bytes than remain.

**Output:** uppercase hex pairs separated by spaces (`(empty)` for no bytes), or `error: MESSAGE`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string op, hex;
    while (std::cin >> op >> hex) {
        std::cout << "(empty)\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

using Bytes = std::vector<std::uint8_t>;

Bytes parse(const std::string& hex) {
    Bytes v;
    if (hex == "-") return v;
    for (std::size_t i = 0; i + 1 < hex.size(); i += 2) v.push_back(static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16)));
    return v;
}

std::string show(const Bytes& v) {
    if (v.empty()) return "(empty)";
    static const char* d = "0123456789ABCDEF";
    std::string s;
    for (std::size_t i = 0; i < v.size(); ++i) {
        if (i) s += ' ';
        s += d[v[i] >> 4];
        s += d[v[i] & 15];
    }
    return s;
}

Bytes encode(const Bytes& in) {
    Bytes out{0};                       // placeholder for the first code byte
    std::size_t codePos = 0;
    std::uint8_t code = 1;
    for (std::uint8_t b : in) {
        if (b == 0) {
            out[codePos] = code;
            codePos = out.size();
            out.push_back(0);
            code = 1;
            continue;
        }
        out.push_back(b);
        if (++code == 0xFF) {
            out[codePos] = code;
            codePos = out.size();
            out.push_back(0);
            code = 1;
        }
    }
    out[codePos] = code;
    return out;
}

Bytes decode(const Bytes& in) {
    Bytes out;
    std::size_t i = 0;
    while (i < in.size()) {
        std::uint8_t code = in[i++];
        if (code == 0) throw std::runtime_error("zero byte in encoded data");
        for (int k = 1; k < code; ++k) {
            if (i >= in.size()) throw std::runtime_error("truncated block");
            if (in[i] == 0) throw std::runtime_error("zero byte in encoded data");
            out.push_back(in[i++]);
        }
        if (code != 0xFF && i < in.size()) out.push_back(0);
    }
    return out;
}

int main() {
    std::string op, hex;
    while (std::cin >> op >> hex) {
        try {
            Bytes in = parse(hex);
            std::cout << show(op == "encode" ? encode(in) : decode(in)) << '\n';
        } catch (const std::exception& e) {
            std::cout << "error: " << e.what() << '\n';
        }
    }
}
```

```hint
Encoding: remember where the current block's code byte is, and count bytes since then. On a zero (or after 254
non-zero bytes) write the count into that position and start a new block.
```

```hint
Decoding: read a code `n`, copy `n - 1` bytes, then append a zero **unless** the code was `0xFF` or you are at
the end of the input.
```

```stdin
encode 11220033
encode 112233
encode 00
encode 110000
encode -
decode 0311220233
decode 0101
decode 02110101
```

```expected
03 11 22 02 33
04 11 22 33
01 01
02 11 01 01
01
11 22 00 33
00
11 00 00
```

```stdin
decode 041122
decode 0211000133
decode 01
encode 0000
```

```expected hidden
error: truncated block
error: zero byte in encoded data
(empty)
01 01 01
```
:::

:::exercise Telemetry record serializer {medium}
Serialize and parse a fixed telemetry record with an explicit wire format, in either byte order.

**Record (11 bytes):** `version` u8, `seq` u16, `temp` i16 (hundredths of a degree), `uptime` u32 (seconds),
`status` u16, in that order with no padding. Multi-byte fields use the byte order given per line.

**Input:** lines of two kinds:

- `pack be|le VERSION SEQ TEMP UPTIME STATUS`: print the 11 bytes as uppercase hex pairs without spaces.
- `unpack be|le HEX`: if `HEX` is not exactly 11 bytes print `error: expected 11 bytes, got N`; otherwise print
  `version V seq S temp T.TT uptime U status 0xSSSS`, where `T.TT` is the temperature in degrees with exactly
  two decimals (e.g. `-2.50`, `0.05`, `-0.07`) and `SSSS` is 4 uppercase hex digits.

**Requirement:** serialize with shifts, not by copying a struct.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string op, order;
    while (std::cin >> op >> order) {
        std::string rest;
        std::getline(std::cin, rest);
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

struct Writer {
    std::vector<std::uint8_t> bytes;
    bool be;
    void put(std::uint32_t v, int n) {
        for (int i = 0; i < n; ++i) {
            int shift = be ? 8 * (n - 1 - i) : 8 * i;
            bytes.push_back(static_cast<std::uint8_t>(v >> shift));
        }
    }
};

struct Reader {
    const std::vector<std::uint8_t>& bytes;
    bool be;
    std::size_t pos = 0;
    std::uint32_t get(int n) {
        std::uint32_t v = 0;
        for (int i = 0; i < n; ++i) {
            int shift = be ? 8 * (n - 1 - i) : 8 * i;
            v |= std::uint32_t{bytes[pos++]} << shift;
        }
        return v;
    }
};

int main() {
    std::string op, order;
    while (std::cin >> op >> order) {
        bool be = order == "be";
        if (op == "pack") {
            unsigned version, seq, status;
            long temp;
            unsigned long uptime;
            std::cin >> version >> seq >> temp >> uptime >> status;
            Writer w{{}, be};
            w.put(version, 1);
            w.put(seq, 2);
            w.put(static_cast<std::uint16_t>(static_cast<std::int16_t>(temp)), 2);
            w.put(static_cast<std::uint32_t>(uptime), 4);
            w.put(status, 2);
            for (auto b : w.bytes) std::printf("%02X", b);
            std::printf("\n");
        } else {
            std::string hex;
            std::cin >> hex;
            std::vector<std::uint8_t> bytes;
            for (std::size_t i = 0; i + 1 < hex.size(); i += 2) bytes.push_back(static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16)));
            if (bytes.size() != 11) {
                std::printf("error: expected 11 bytes, got %zu\n", bytes.size());
                continue;
            }
            Reader r{bytes, be};
            unsigned version = r.get(1), seq = r.get(2);
            int temp = static_cast<std::int16_t>(static_cast<std::uint16_t>(r.get(2)));
            unsigned long uptime = r.get(4);
            unsigned status = r.get(2);
            int whole = temp / 100, frac = temp % 100;
            if (frac < 0) frac = -frac;
            std::printf("version %u seq %u temp %s%d.%02d uptime %lu status 0x%04X\n", version, seq,
                        (temp < 0 && whole == 0) ? "-" : "", whole, frac, uptime, status);
        }
    }
}
```

```hint
Write one `put(value, size)` that emits bytes in the chosen order (big-endian: most significant byte first),
and one matching `get(size)`. A signed 16-bit value goes through `std::uint16_t` on the way out and back
through `std::int16_t` on the way in.
```

```hint
Formatting hundredths: `temp / 100` and `abs(temp % 100)`, but `-7` hundredths has a whole part of 0, so the
minus sign must be printed separately in that case.
```

```stdin
pack be 1 258 -250 86400 3
pack le 1 258 -250 86400 3
unpack be 010102FF06000151800003
unpack le 01020106FF805101000300
unpack be 0102
```

```expected
010102FF06000151800003
01020106FF805101000300
version 1 seq 258 temp -2.50 uptime 86400 status 0x0003
version 1 seq 258 temp -2.50 uptime 86400 status 0x0003
error: expected 11 bytes, got 2
```

```stdin
pack be 255 65535 32767 4294967295 65535
unpack le 07FFFFF9FF00000000ADDE
unpack be 000000FFF9000000010000
```

```expected hidden
FFFFFF7FFFFFFFFFFFFFFF
version 7 seq 65535 temp -0.07 uptime 0 status 0xDEAD
version 0 seq 0 temp -0.07 uptime 1 status 0x0000
```

```checks
must <<|>> :: Serialize with explicit shifts.
mustnot memcpy\s*\(\s*&\s*\w+\s*,|reinterpret_cast :: Do not copy or cast whole structs.
```
:::
