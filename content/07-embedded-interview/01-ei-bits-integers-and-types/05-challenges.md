---
title: "Bits, Integers and Types: Challenges"
summary: Hard interview-style problems - three CRC algorithms and Modbus frame checking, an MSB-first bit stream writer and reader, an RMS meter with no floating point, and a memory-dump inspector with endianness, alignment faults and exact Q15 printing.
---

These are the take-home and on-site versions of week 1: each one is the kind of utility a firmware
engineer actually writes, and each has edge cases that the hidden tests check. Give yourself 45 minutes per
problem, as in a real round, and write the edge cases down before you code.

## Warm-up: predict the output

:::quiz
What does this print (32-bit `int`)?

```cpp
std::uint8_t a = 0xF0;
std::uint8_t b = ~a >> 4;
std::cout << +b << ' ' << ((~a >> 4) & 0xFF) << '\n';
```

- [ ] `15 15`
- [x] `240 240`
- [ ] `15 240`
- [ ] `255 15`

The author wanted the inverted high nibble, `0x0F`. But `a` promotes to the `int` 240 first, and `~240` is
`0xFFFFFF0F` (-241). The arithmetic shift right by 4 gives `0xFFFFFFF0` (-16), whose low byte is `0xF0`.
Both expressions print 240. Writing `static_cast<std::uint8_t>(~a) >> 4` gives 15.
:::

:::quiz
What does this print (C++20, 32-bit `int`)?

```cpp
std::uint16_t x = 0x8000;
std::int32_t y = x << 16;
std::uint32_t z = static_cast<std::uint32_t>(x) << 16;
std::cout << y << ' ' << z << '\n';
```

- [ ] `-2147483648 -2147483648`
- [ ] `2147483648 2147483648`
- [x] `-2147483648 2147483648`
- [ ] `0 2147483648`

`x` promotes to the **signed** `int` 32768, and `32768 << 16` is 2^31, which shifts into the sign bit: in
C++20 that is defined and gives `INT_MIN`; in C and in C++17 it is undefined behavior. Converting to
`std::uint32_t` before the shift keeps everything unsigned.
:::

## Problems

:::exercise CRC engine {hard}
Implement three CRCs used in embedded protocols, bit by bit (no tables needed), and check Modbus RTU frames.

**Algorithms.** Process the bytes in order.

- `ccitt` (CRC-16/CCITT-FALSE): `crc = 0xFFFF`. For each byte: `crc ^= byte << 8`, then 8 times: if bit 15
  is set, `crc = (crc << 1) ^ 0x1021`, otherwise `crc = crc << 1`; keep 16 bits. No final XOR.
- `modbus` (CRC-16/MODBUS): `crc = 0xFFFF`. For each byte: `crc ^= byte`, then 8 times: if bit 0 is set,
  `crc = (crc >> 1) ^ 0xA001`, otherwise `crc = crc >> 1`. No final XOR.
- `crc32` (the Ethernet / zlib CRC): `crc = 0xFFFFFFFF`, then the same as `modbus` with 32 bits and
  `0xEDB88320`. Finally `crc ^= 0xFFFFFFFF`.

**Input:** one command per line:

- `ALG hex BYTES`: `BYTES` is hex digits (2 per byte, either case), or `-` for no bytes.
- `ALG text STRING`: the CRC of the ASCII characters after the single space that follows `text`, up to
  the end of the line (it may contain spaces).
- `check BYTES`: a Modbus RTU frame whose last two bytes are the CRC of the rest, **low byte first**. Print
  `OK`, or `BAD expected 0xXXXX got 0xXXXX` (expected = computed from the data, got = from the frame), or
  `BAD too short` if the frame has fewer than 3 bytes.

**Output:** a CRC as `0x` and 4 (16-bit) or 8 (32-bit) uppercase hex digits.

```cpp starter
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
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

std::uint16_t ccitt(const std::vector<std::uint8_t>& d) {
    std::uint16_t crc = 0xFFFF;
    for (std::uint8_t b : d) {
        crc ^= static_cast<std::uint16_t>(b << 8);
        for (int i = 0; i < 8; ++i)
            crc = static_cast<std::uint16_t>((crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1);
    }
    return crc;
}

std::uint16_t modbus(const std::vector<std::uint8_t>& d) {
    std::uint16_t crc = 0xFFFF;
    for (std::uint8_t b : d) {
        crc ^= b;
        for (int i = 0; i < 8; ++i) crc = static_cast<std::uint16_t>((crc & 1) ? (crc >> 1) ^ 0xA001 : crc >> 1);
    }
    return crc;
}

std::uint32_t crc32(const std::vector<std::uint8_t>& d) {
    std::uint32_t crc = 0xFFFFFFFFu;
    for (std::uint8_t b : d) {
        crc ^= b;
        for (int i = 0; i < 8; ++i) crc = (crc & 1) ? (crc >> 1) ^ 0xEDB88320u : crc >> 1;
    }
    return crc ^ 0xFFFFFFFFu;
}

std::vector<std::uint8_t> from_hex(const std::string& h) {
    std::vector<std::uint8_t> out;
    if (h == "-") return out;
    for (std::size_t i = 0; i + 1 < h.size(); i += 2)
        out.push_back(static_cast<std::uint8_t>(std::stoul(h.substr(i, 2), nullptr, 16)));
    return out;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        const auto sp = line.find(' ');
        const std::string alg = line.substr(0, sp);
        std::string rest = sp == std::string::npos ? "" : line.substr(sp + 1);
        if (alg == "check") {
            const auto f = from_hex(rest);
            if (f.size() < 3) { std::printf("BAD too short\n"); continue; }
            const std::vector<std::uint8_t> data(f.begin(), f.end() - 2);
            const std::uint16_t want = modbus(data);
            const std::uint16_t got = static_cast<std::uint16_t>(f[f.size() - 2] | (f[f.size() - 1] << 8));
            if (want == got) std::printf("OK\n");
            else std::printf("BAD expected 0x%04X got 0x%04X\n", static_cast<unsigned>(want), static_cast<unsigned>(got));
            continue;
        }
        const auto sp2 = rest.find(' ');
        const std::string mode = rest.substr(0, sp2);
        const std::string arg = sp2 == std::string::npos ? "" : rest.substr(sp2 + 1);
        std::vector<std::uint8_t> d = mode == "hex" ? from_hex(arg) : std::vector<std::uint8_t>(arg.begin(), arg.end());
        if (alg == "ccitt") std::printf("0x%04X\n", static_cast<unsigned>(ccitt(d)));
        else if (alg == "modbus") std::printf("0x%04X\n", static_cast<unsigned>(modbus(d)));
        else std::printf("0x%08X\n", static_cast<unsigned>(crc32(d)));
    }
}
```

```hint
The standard check string `123456789` gives `0x29B1` for CCITT-FALSE, `0x4B37` for Modbus and `0xCBF43926`
for CRC-32. Test those first.
```

```hint
Keep the 16-bit CRCs in `std::uint16_t` and cast after every shift: `crc << 1` is computed in `int`, so the
bit shifted out of bit 15 lands in bit 16 instead of disappearing.
```

```stdin
ccitt text 123456789
modbus text 123456789
crc32 text 123456789
check 01030000000AC5CD
check 01030000000AC5CE
```

```expected
0x29B1
0x4B37
0xCBF43926
OK
BAD expected 0xCDC5 got 0xCEC5
```

```stdin
ccitt hex -
modbus hex -
crc32 hex -
crc32 text hello world
ccitt hex 00
modbus hex ff
```

```expected
0xFFFF
0xFFFF
0x00000000
0x0D4A1185
0xE1F0
0x00FF
```

```stdin
check 0102
check 010380
crc32 hex 00000000
ccitt text A
check 1106006B0003760B
modbus hex 1106006B0003
crc32 text The quick brown fox jumps over the lazy dog
```

```expected hidden
BAD too short
BAD expected 0x807E got 0x8003
0x2144DF1C
0xB915
BAD expected 0x87BA got 0x0B76
0x87BA
0x414FA339
```
:::

:::exercise Bit stream writer and reader {hard}
Compressed sensor logs and radio packets pack values into exactly as many bits as they need. Implement an
MSB-first bit writer and reader.

**Writer.** The writer holds a sequence of bits, initially empty.

- `write W V`: append the `W`-bit unsigned value `V` (`1 <= W <= 32`, `0 <= V < 2^W`), most significant
  bit first.
- `writes W V`: append the `W`-bit two's complement encoding of the signed value `V`
  (`-2^(W-1) <= V < 2^(W-1)`).
- `flush`: pad with 0 bits up to a whole number of bytes, print the bytes as uppercase hex digits with no
  spaces followed by ` (N bits)` where `N` is the number of bits before padding, then empty the writer.
  With no bits written, `flush` prints just `(0 bits)`.

Bit 0 of the stream is bit 7 (the most significant bit) of the first byte.

**Reader.** `load HEX` replaces the reader's data with the given bytes and resets the read position to bit 0.

- `read W`: read `W` bits (`1 <= W <= 32`) as an unsigned value and print it.
- `reads W`: read `W` bits as a two's complement value and print it.
- `align`: skip to the next byte boundary (no-op if already on one).
- If fewer than `W` bits remain, `read` and `reads` print `error: end of stream` and do not move.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

struct BitWriter {
    std::vector<std::uint8_t> bytes;
    std::size_t bits = 0;
    void put(std::uint32_t v, unsigned w) {
        for (unsigned i = w; i-- > 0;) {
            if (bits % 8 == 0) bytes.push_back(0);
            if ((v >> i) & 1u) bytes.back() |= static_cast<std::uint8_t>(0x80u >> (bits % 8));
            ++bits;
        }
    }
};

struct BitReader {
    std::vector<std::uint8_t> bytes;
    std::size_t pos = 0;
    std::size_t left() const { return bytes.size() * 8 - pos; }
    std::uint32_t get(unsigned w) {
        std::uint32_t v = 0;
        for (unsigned i = 0; i < w; ++i, ++pos) v = (v << 1) | ((bytes[pos / 8] >> (7 - pos % 8)) & 1u);
        return v;
    }
};

int main() {
    BitWriter wr;
    BitReader rd;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "write" || cmd == "writes") {
            unsigned w;
            long long v;
            std::cin >> w >> v;
            wr.put(static_cast<std::uint32_t>(v) & (w == 32 ? 0xFFFFFFFFu : (1u << w) - 1u), w);
        } else if (cmd == "flush") {
            for (std::uint8_t b : wr.bytes) std::printf("%02X", static_cast<unsigned>(b));
            std::printf("%s(%zu bits)\n", wr.bytes.empty() ? "" : " ", wr.bits);
            wr = BitWriter{};
        } else if (cmd == "load") {
            std::string hex;
            std::cin >> hex;
            rd = BitReader{};
            for (std::size_t i = 0; i + 1 < hex.size(); i += 2)
                rd.bytes.push_back(static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16)));
        } else if (cmd == "align") {
            rd.pos = (rd.pos + 7) / 8 * 8;
        } else {
            unsigned w;
            std::cin >> w;
            if (rd.left() < w) { std::printf("error: end of stream\n"); continue; }
            std::uint32_t v = rd.get(w);
            if (cmd == "read") {
                std::printf("%u\n", static_cast<unsigned>(v));
            } else {
                long long s = v;
                if ((v >> (w - 1)) & 1u) s -= 1LL << w;   // two's complement value of a w-bit field
                std::printf("%lld\n", s);
            }
        }
    }
}
```

```hint
Track positions in bits. Bit `k` of the stream lives in byte `k / 8`, at mask `0x80 >> (k % 8)`. Writing
or reading one bit at a time is fast enough here and much easier to get right than shifting whole words.
```

```hint
A `W`-bit field with its top bit set has the signed value `raw - 2^W`. Compute that in a 64-bit type so
`W = 32` works.
```

```stdin
write 3 5
write 5 1
write 4 15
writes 4 -1
flush
load A1FF
read 3
read 5
read 4
reads 4
read 1
```

```expected
A1FF (16 bits)
5
1
15
-1
error: end of stream
```

```stdin
write 1 1
flush
write 12 2748
writes 7 -64
flush
flush
load ABC800
read 12
reads 7
align
read 1
```

```expected
80 (1 bits)
ABC800 (19 bits)
(0 bits)
2748
-64
error: end of stream
```

```stdin
writes 32 -2147483648
write 32 4294967295
write 2 2
flush
load 80000000FFFFFFFF80
reads 32
read 32
align
read 2
reads 1
read 7
read 1
load 0F
read 4
align
read 1
```

```expected hidden
80000000FFFFFFFF80 (66 bits)
-2147483648
4294967295
2
0
error: end of stream
0
0
error: end of stream
```
:::

:::exercise RMS meter without floating point {hard}
An audio level meter runs on a Cortex-M0 with no FPU. Compute each block's RMS level, peak and clip count
using integers only (the checks reject `float`, `double` and `sqrt`).

**Input:** blocks of signed 16-bit samples, each introduced by a line:

- `block N` followed by `N` samples (decimal, separated by whitespace over any number of lines), or
- `gen N SEED`: `N` samples generated with splitmix64 (below), seeded with the decimal `SEED`; each sample is
  the top 16 bits of the next output, as an `std::int16_t`:
  `static_cast<std::int16_t>(next() >> 48)`.

`1 <= N <= 200000`.

```cpp
std::uint64_t state;   // = SEED
std::uint64_t next() {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
    return z ^ (z >> 31);
}
```

**Output:** for each block, `rms R peak P clipped C`, where:

- `R` is the RMS `sqrt(S / N)` with `S` the sum of the squared samples, **rounded to the nearest integer**
  (halves round up). It must be exact: `R` is the smallest integer with `(2R + 1)^2 * N > 4S`.
- `P` is the largest absolute sample value (it can be 32768).
- `C` is the number of samples equal to -32768 or 32767.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>

std::uint64_t state;
std::uint64_t next() {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
    return z ^ (z >> 31);
}

int main() {
    std::string kind;
    while (std::cin >> kind) {
        std::uint64_t n;
        std::cin >> n;
        if (kind == "gen") std::cin >> state;
        std::uint64_t sum = 0, peak = 0, clipped = 0;
        for (std::uint64_t i = 0; i < n; ++i) {
            std::int64_t s;
            if (kind == "gen") s = static_cast<std::int16_t>(next() >> 48);
            else std::cin >> s;
            sum += static_cast<std::uint64_t>(s * s);
            const std::uint64_t mag = static_cast<std::uint64_t>(s < 0 ? -s : s);
            if (mag > peak) peak = mag;
            if (s == -32768 || s == 32767) ++clipped;
        }
        // Smallest R with (2R+1)^2 * N > 4S; R is in [0, 32768].
        std::uint64_t lo = 0, hi = 32768;
        while (lo < hi) {
            const std::uint64_t mid = (lo + hi) / 2;
            if ((2 * mid + 1) * (2 * mid + 1) * n > 4 * sum) hi = mid;
            else lo = mid + 1;
        }
        std::cout << "rms " << lo << " peak " << peak << " clipped " << clipped << '\n';
    }
}
```

```hint
Rounding `sqrt(x)` to the nearest integer means finding `R` with `R - 0.5 <= sqrt(x) < R + 0.5`. Square
everything and multiply by 4 to stay in integers: `(2R - 1)^2 <= 4x < (2R + 1)^2`. With `x = S / N`, also
multiply by `N` so you never divide.
```

```hint
`S` can reach `200000 * 2^30`, about `2^48`: use `std::uint64_t`. The answer is between 0 and 32768, so a
binary search over `R` is plenty fast.
```

```stdin
block 4
100 -100 100 -100
block 2
3 4
block 3
32767 -32768 0
```

```expected
rms 100 peak 100 clipped 0
rms 4 peak 4 clipped 0
rms 26755 peak 32768 clipped 2
```

```stdin
block 1
0
block 1
-1
block 4
1 1 0 0
block 2
1 2
```

```expected
rms 0 peak 0 clipped 0
rms 1 peak 1 clipped 0
rms 1 peak 1 clipped 0
rms 2 peak 2 clipped 0
```

```stdin
gen 200000 42
block 5
-32768 -32768 -32768 -32768 -32768
gen 1 7
gen 1000 123456789
```

```expected hidden
rms 18938 peak 32768 clipped 6
rms 32768 peak 32768 clipped 5
rms 25547 peak 25547 clipped 0
rms 19269 peak 32677 clipped 0
```

```checks
mustnot \b(float|double|long double)\b :: No floating point: the target has no FPU.
mustnot \bsqrt :: Compute the square root with integers.
mustnot \bpow\s*\( :: Use integer arithmetic only.
```
:::

:::exercise Memory dump inspector {hard}
A debugger gives you raw memory; you have to interpret it the way the CPU would, including the faults.
Implement the inspector for a little Cortex-M0-like target that **faults on unaligned accesses**.

**Input:** first, one or more lines `mem BASE BYTES` defining memory: the bytes (hex digits, 2 per byte)
start at hex address `BASE`. Regions do not overlap. Then queries, one per line, with hex addresses:

- `u8 ADDR`, `i8 ADDR`: one byte, unsigned or signed.
- `u16 ADDR ORDER`, `i16 ADDR ORDER`, `u32 ADDR ORDER`, `i32 ADDR ORDER`: `ORDER` is `le` or `be`.
- `q15 ADDR ORDER`: a 16-bit signed Q15 value, printed as its real value with exactly 5 decimals, rounded to
  nearest with halves **away from zero** (for example `-0.50000`, `0.99997`, `-1.00000`, `0.00003`). A value
  that rounds to zero prints `0.00000` without a minus sign.
- `str ADDR`: the NUL-terminated string at `ADDR`, printed between double quotes. Bytes from 32 to 126 print
  as themselves; any other byte prints as `\xHH` (uppercase hex).

**Faults**, checked in this order: if `ADDR` is not a multiple of the access size (2 or 4; bytes and
strings never fault this way), print `unaligned access at 0xADDR`. If any byte the access needs is not in
a defined region, print `bus fault at 0xA` where `A` is the first missing byte's address. Addresses print as
`0x` and 8 uppercase hex digits.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <map>
#include <optional>
#include <string>

std::map<std::uint32_t, std::uint8_t> mem;

std::optional<std::uint8_t> byte_at(std::uint32_t a) {
    auto it = mem.find(a);
    if (it == mem.end()) return std::nullopt;
    return it->second;
}

void fault(const char* kind, std::uint32_t a) { std::printf("%s at 0x%08X\n", kind, static_cast<unsigned>(a)); }

// Reads n bytes and assembles them in the given order; returns false after printing a fault.
bool load(std::uint32_t a, int n, bool big, std::uint32_t& out) {
    if (a % static_cast<std::uint32_t>(n) != 0) { fault("unaligned access", a); return false; }
    out = 0;
    for (int i = 0; i < n; ++i) {
        auto b = byte_at(a + static_cast<std::uint32_t>(i));
        if (!b) { fault("bus fault", a + static_cast<std::uint32_t>(i)); return false; }
        const int shift = big ? 8 * (n - 1 - i) : 8 * i;
        out |= std::uint32_t{*b} << shift;
    }
    return true;
}

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        std::string addrText;
        std::cin >> addrText;
        const std::uint32_t a = static_cast<std::uint32_t>(std::stoul(addrText, nullptr, 16));
        if (cmd == "mem") {
            std::string hex;
            std::cin >> hex;
            for (std::size_t i = 0; i + 1 < hex.size(); i += 2)
                mem[a + static_cast<std::uint32_t>(i / 2)] = static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16));
            continue;
        }
        if (cmd == "str") {
            std::string out = "\"";
            bool ok = true;
            for (std::uint32_t p = a;; ++p) {
                auto b = byte_at(p);
                if (!b) { fault("bus fault", p); ok = false; break; }
                if (*b == 0) break;
                if (*b >= 32 && *b <= 126) out += static_cast<char>(*b);
                else {
                    char buf[8];
                    std::snprintf(buf, sizeof buf, "\\x%02X", static_cast<unsigned>(*b));
                    out += buf;
                }
            }
            if (ok) std::printf("%s\"\n", out.c_str());
            continue;
        }
        const int n = (cmd == "u8" || cmd == "i8") ? 1 : (cmd == "u32" || cmd == "i32") ? 4 : 2;
        bool big = false;
        if (n > 1) {
            std::string order;
            std::cin >> order;
            big = order == "be";
        }
        std::uint32_t raw;
        if (!load(a, n, big, raw)) continue;
        if (cmd == "u8" || cmd == "u16" || cmd == "u32") std::printf("%u\n", static_cast<unsigned>(raw));
        else if (cmd == "i8") std::printf("%d\n", static_cast<int>(static_cast<std::int8_t>(raw)));
        else if (cmd == "i16") std::printf("%d\n", static_cast<int>(static_cast<std::int16_t>(raw)));
        else if (cmd == "i32") std::printf("%ld\n", static_cast<long>(static_cast<std::int32_t>(raw)));
        else {
            // q15: value * 100000 / 32768, rounded half away from zero, as an exact integer.
            const std::int64_t v = static_cast<std::int16_t>(raw);
            const std::int64_t mag = v < 0 ? -v : v;
            const std::int64_t scaled = (mag * 100000 * 2 + 32768) / (2 * 32768);
            const bool neg = v < 0 && scaled != 0;
            std::printf("%s%lld.%05lld\n", neg ? "-" : "", static_cast<long long>(scaled / 100000),
                        static_cast<long long>(scaled % 100000));
        }
    }
}
```

```hint
Store memory as a map from address to byte; then "is this byte defined?" is a lookup, and regions never
need to be merged.
```

```hint
For exact Q15 printing, work with the magnitude: `scaled = round(|v| * 100000 / 32768)` in integers is
`(2 * |v| * 100000 + 32768) / 65536`. Print `scaled / 100000`, a dot, and `scaled % 100000` with 5 digits,
and add the sign back only if `scaled` is not zero.
```

```stdin
mem 20000000 78563412FF7F00804865790A00
u32 20000000 le
u32 20000000 be
i8 20000004
u16 20000004 le
i16 20000006 le
q15 20000006 le
str 20000008
u32 20000002 le
u8 2000000D
```

```expected
305419896
2018915346
-1
32767
-32768
-1.00000
"Hey\x0A"
unaligned access at 0x20000002
bus fault at 0x2000000D
```

```stdin
mem 00000100 0040FF7F0100FFFF
mem 00000108 41
q15 100 le
q15 102 le
q15 104 le
q15 106 le
q15 104 be
str 108
i32 104 le
u16 101 be
```

```expected
0.50000
0.99997
0.00003
-0.00003
0.00781
bus fault at 0x00000109
-65535
unaligned access at 0x00000101
```

```stdin
mem 08000000 DEADBEEF
mem 08000008 CAFEF00D
u32 08000000 be
u32 08000004 le
i32 08000008 be
u32 08000006 le
u16 08000002 be
q15 08000000 be
mem 10000000 FF00
str 10000000
str 10000001
mem 10000010 0000
q15 10000010 le
u16 10000010 be
```

```expected hidden
3735928559
bus fault at 0x08000004
-889262067
unaligned access at 0x08000006
48879
-0.26035
"\xFF"
""
0.00000
0
```
:::

Go deeper: [Fixed-point arithmetic](#/learn/rt-embedded-cpp/fixed-point) and
[Bit manipulation questions](#/learn/iv-systems-and-low-level-rounds/bit-manipulation).
