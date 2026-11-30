---
title: "Binary Data & Formats: Challenges"
summary: Hard binary-format problems - a strict varint and zigzag codec, a validating Base64 codec, a table-driven CRC-32 tool with streaming and frame checks, a bit-packed stream writer and reader, and a versioned record file with a checksum that survives corruption tests.
---

These are the building blocks of real file formats and protocols, each with the error handling that
separates a toy from something you can feed untrusted data. Specifications are exact, because binary
formats are unforgiving: one bit in the wrong place and nothing else works. The hidden tests are mostly
about malformed input.

Wherever you convert hex input to bytes, reject odd lengths and non-hex characters.

## Warm-up: predict the output

:::quiz
What does this print on x86-64?

```cpp
std::uint32_t x = 0x01020304;
unsigned char b[4];
std::memcpy(b, &x, 4);
std::uint32_t be = std::uint32_t{b[0]} << 24 | std::uint32_t{b[1]} << 16 | std::uint32_t{b[2]} << 8 | b[3];
std::cout << std::hex << be;
```

- [ ] `1020304`
- [x] `4030201`
- [ ] `10203040`
- [ ] It depends on the compiler.

`memcpy` copies the bytes in memory order, which on a little-endian machine is `04 03 02 01`. Reading
them back as big-endian makes `0x04030201`. That's a byte swap: on a big-endian machine the same code
would print `1020304`.
:::

:::quiz
Which of these is the Base64 encoding of the two bytes `ff ff`?

- [ ] `//8`
- [x] `//8=`
- [ ] `////`
- [ ] `/w==`

16 bits are padded to 18: `111111 111111 111100`, which is `/`, `/`, `8`, and one `=` for the missing
third byte. `////` would decode to three bytes, and `/w==` to the single byte `ff`.
:::

## Problems

:::exercise Strict varint codec {hard}
Implement unsigned LEB128 varints and zigzag-encoded signed varints, with a **strict** decoder that
reports exactly what is wrong with bad input.

Commands, one per line:

| Command | Output |
| --- | --- |
| `enc N1 N2 ...` | the unsigned varints of the numbers (up to `2^64 - 1`) concatenated, as lowercase hex, or `(empty)` |
| `zenc N1 N2 ...` | the same for signed numbers (full `std::int64_t` range) through zigzag |
| `dec HEX` | the decoded unsigned values separated by spaces, or `(empty)` |
| `zdec HEX` | the decoded signed values |

The decoder reads varints back to back until the data ends. The first problem stops decoding and prints
`error: KIND at offset K` instead of any values, where `K` is the byte offset where the bad varint
**starts**:

- `truncated`: the data ends while the continuation bit is still set;
- `overflow`: the varint doesn't fit in 64 bits: the 10th byte is greater than `01` (this also covers
  varints longer than 10 bytes, since the 10th byte would then have its continuation bit set);
- `non-canonical`: a varint of more than one byte whose last byte is `00` (a redundant zero group, as in
  `80 00`); the single byte `00` (zero) is fine.

Invalid hex prints `error: bad hex`. `dec` with no argument decodes nothing: `(empty)`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
}
```

```cpp solution
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <vector>

void put_varint(std::vector<std::uint8_t>& out, std::uint64_t v) {
    while (v >= 0x80) {
        out.push_back(static_cast<std::uint8_t>(v | 0x80));
        v >>= 7;
    }
    out.push_back(static_cast<std::uint8_t>(v));
}

enum class Status { ok, truncated, overflow, non_canonical };

Status get_varint(const std::vector<std::uint8_t>& in, std::size_t& pos, std::uint64_t& out) {
    std::uint64_t v = 0;
    for (int i = 0; i < 10; ++i) {
        if (pos >= in.size()) return Status::truncated;
        const std::uint8_t b = in[pos++];
        if (i == 9 && b > 1) return Status::overflow;          // bits beyond 64, or an 11th byte
        v |= std::uint64_t{b & 0x7Fu} << (7 * i);
        if (!(b & 0x80)) {
            if (i > 0 && b == 0) return Status::non_canonical;  // e.g. 80 00: a redundant zero group
            out = v;
            return Status::ok;
        }
    }
    return Status::overflow;   // unreachable: the 10th byte either ends or fails above
}

std::uint64_t zigzag(std::int64_t n) {
    return (static_cast<std::uint64_t>(n) << 1) ^ static_cast<std::uint64_t>(n >> 63);
}
std::int64_t unzigzag(std::uint64_t z) { return static_cast<std::int64_t>((z >> 1) ^ (~(z & 1) + 1)); }

std::optional<std::vector<std::uint8_t>> from_hex(std::string_view hex) {
    auto nib = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
    };
    if (hex.size() % 2) return std::nullopt;
    std::vector<std::uint8_t> out;
    for (std::size_t i = 0; i < hex.size(); i += 2) {
        const int hi = nib(hex[i]), lo = nib(hex[i + 1]);
        if (hi < 0 || lo < 0) return std::nullopt;
        out.push_back(static_cast<std::uint8_t>(hi << 4 | lo));
    }
    return out;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "enc" || cmd == "zenc") {
            std::vector<std::uint8_t> out;
            std::string tok;
            while (in >> tok) {
                if (cmd == "enc") put_varint(out, std::stoull(tok));
                else put_varint(out, zigzag(std::stoll(tok)));
            }
            static constexpr char digits[] = "0123456789abcdef";
            std::string hex;
            for (auto b : out) {
                hex += digits[b >> 4];
                hex += digits[b & 0xF];
            }
            std::cout << (hex.empty() ? "(empty)" : hex) << '\n';
        } else if (cmd == "dec" || cmd == "zdec") {
            std::string hex;
            in >> hex;
            const auto bytes = from_hex(hex);
            if (!bytes) {
                std::cout << "error: bad hex\n";
                continue;
            }
            std::vector<std::string> values;
            std::size_t pos = 0;
            std::string error;
            while (pos < bytes->size()) {
                const std::size_t start = pos;
                std::uint64_t v = 0;
                const Status s = get_varint(*bytes, pos, v);
                if (s != Status::ok) {
                    error = s == Status::truncated ? "truncated" : s == Status::overflow ? "overflow" : "non-canonical";
                    error = "error: " + error + " at offset " + std::to_string(start);
                    break;
                }
                values.push_back(cmd == "dec" ? std::to_string(v) : std::to_string(unzigzag(v)));
            }
            if (!error.empty()) {
                std::cout << error << '\n';
                continue;
            }
            if (values.empty()) std::cout << "(empty)";
            for (std::size_t i = 0; i < values.size(); ++i) std::cout << (i ? " " : "") << values[i];
            std::cout << '\n';
        }
    }
}
```

```hint
Write `get_varint(bytes, pos, out)` returning a status enum. Remember the starting offset **before**
calling it, so the error message can report where the bad varint begins.
```

```hint
Check the 10th byte (`i == 9`) **before** shifting it into place: `7 * 9 = 63`, so only its lowest bit is
still inside the 64-bit value, and shifting more bits would silently lose them.
```

```stdin
enc 1 300 0
dec 01ac0200
zenc -1 1 -64 64
zdec 0102037f8001
```

```expected
01ac0200
1 300 0
01027f8001
-1 1 -2 -64 64
```

```stdin
dec ac
dec 8000
dec 01ac
dec ffffffffffffffffff01
dec ffffffffffffffffff02
dec ffffffffffffffffffff01
dec 0g
dec
enc
```

```expected
error: truncated at offset 0
error: non-canonical at offset 0
error: truncated at offset 1
18446744073709551615
error: overflow at offset 0
error: overflow at offset 0
error: bad hex
(empty)
(empty)
```

```stdin
enc 18446744073709551615 9223372036854775808 127 128
zenc -9223372036854775808 9223372036854775807 0
zdec ffffffffffffffffff01feffffffffffffffff01
dec 7f800180
dec 00000000
dec 808001
dec 80808000
zdec 03
```

```expected hidden
ffffffffffffffffff01808080808080808080017f8001
ffffffffffffffffff01feffffffffffffffff0100
-9223372036854775808 9223372036854775807
error: truncated at offset 3
0 0 0 0
16384
error: non-canonical at offset 0
-2
```
:::

:::exercise Validating Base64 codec {hard}
Implement standard Base64 (RFC 4648 alphabet `A-Z a-z 0-9 + /`, with `=` padding) with a decoder that
accepts only **canonical** input.

Commands (the argument is everything after the first space, possibly empty):

| Command | Output |
| --- | --- |
| `text TEXT` | the Base64 encoding of the bytes of `TEXT` |
| `enc HEX` | the Base64 encoding of the bytes given in hex (an even number of hex digits) |
| `dec B64` | the decoded bytes as lowercase hex, `(empty)` for empty input, or an error |

Decoding errors, checked in this order:

1. `error: bad length` if the length isn't a multiple of 4;
2. scanning groups of 4 from the left: a `=` is only allowed as the last character, or as the last two
   characters, of the **final** group; any other `=` gives `error: bad padding`; any other character
   outside the alphabet gives `error: bad character at K` (`K` = its 0-based position);
3. `error: bad padding` if the bits dropped by the padding aren't all zero (`TR==` would hide a non-zero
   bit; the canonical form of that byte is `TQ==`).

```cpp starter
#include <iostream>
#include <string>

int main() {
}
```

```cpp solution
#include <array>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

constexpr char kAlphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

constexpr std::array<std::int8_t, 256> make_reverse() {
    std::array<std::int8_t, 256> r{};
    for (auto& x : r) x = -1;
    for (int i = 0; i < 64; ++i) r[static_cast<unsigned char>(kAlphabet[i])] = static_cast<std::int8_t>(i);
    return r;
}
constexpr auto kReverse = make_reverse();

std::string encode(const std::vector<std::uint8_t>& in) {
    std::string out;
    out.reserve((in.size() + 2) / 3 * 4);
    for (std::size_t i = 0; i < in.size(); i += 3) {
        const std::size_t n = std::min<std::size_t>(3, in.size() - i);
        std::uint32_t v = std::uint32_t{in[i]} << 16;
        if (n > 1) v |= std::uint32_t{in[i + 1]} << 8;
        if (n > 2) v |= in[i + 2];
        out += kAlphabet[v >> 18];
        out += kAlphabet[(v >> 12) & 63];
        out += n > 1 ? kAlphabet[(v >> 6) & 63] : '=';
        out += n > 2 ? kAlphabet[v & 63] : '=';
    }
    return out;
}

// returns the decoded bytes, or sets err
std::optional<std::vector<std::uint8_t>> decode(std::string_view s, std::string& err) {
    if (s.size() % 4) {
        err = "bad length";
        return std::nullopt;
    }
    std::vector<std::uint8_t> out;
    for (std::size_t i = 0; i < s.size(); i += 4) {
        const bool last = i + 4 == s.size();
        int pad = 0;
        if (last) pad = (s[i + 3] == '=') + (s[i + 3] == '=' && s[i + 2] == '=');
        std::uint32_t v = 0;
        for (std::size_t k = 0; k < 4; ++k) {
            const char c = s[i + k];
            if (k >= 4 - static_cast<std::size_t>(pad)) {   // an allowed padding position
                v <<= 6;
                continue;
            }
            const int d = kReverse[static_cast<unsigned char>(c)];
            if (d < 0) {
                err = c == '=' ? "bad padding" : "bad character at " + std::to_string(i + k);
                return std::nullopt;
            }
            v = (v << 6) | static_cast<std::uint32_t>(d);
        }
        // the bits that padding drops must be zero (canonical encoding)
        if ((pad == 1 && (v & 0xFF)) || (pad == 2 && (v & 0xFFFF))) {
            err = "bad padding";
            return std::nullopt;
        }
        out.push_back(static_cast<std::uint8_t>(v >> 16));
        if (pad < 2) out.push_back(static_cast<std::uint8_t>(v >> 8));
        if (pad < 1) out.push_back(static_cast<std::uint8_t>(v));
    }
    return out;
}

std::string to_hex(const std::vector<std::uint8_t>& b) {
    static constexpr char d[] = "0123456789abcdef";
    std::string s;
    for (auto x : b) {
        s += d[x >> 4];
        s += d[x & 0xF];
    }
    return s;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        const std::size_t sp = line.find(' ');
        const std::string cmd = line.substr(0, sp);
        const std::string arg = sp == std::string::npos ? "" : line.substr(sp + 1);
        if (cmd == "text") {
            std::cout << encode(std::vector<std::uint8_t>(arg.begin(), arg.end())) << '\n';
        } else if (cmd == "enc") {
            std::vector<std::uint8_t> bytes;
            for (std::size_t i = 0; i + 1 < arg.size(); i += 2) bytes.push_back(static_cast<std::uint8_t>(std::stoul(arg.substr(i, 2), nullptr, 16)));
            std::cout << encode(bytes) << '\n';
        } else if (cmd == "dec") {
            std::string err;
            const auto r = decode(arg, err);
            if (!r) std::cout << "error: " << err << '\n';
            else if (r->empty()) std::cout << "(empty)\n";
            else std::cout << to_hex(*r) << '\n';
        }
    }
}
```

```hint
Decode with a 256-entry reverse table (`constexpr`, `-1` for characters outside the alphabet), indexed by
`static_cast<unsigned char>(c)`.
```

```hint
For the final group, count the padding first (0, 1 or 2 `=` at the end). One `=` means the group carries
2 bytes, and the lowest 2 bits of the 18 data bits must be zero; two `=` mean 1 byte, and the lowest 4 of
the 12 data bits must be zero.
```

```stdin
text Man
text Ma
text M
enc 00ff10
enc fbff
dec TWFu
dec TWE=
dec TQ==
```

```expected
TWFu
TWE=
TQ==
AP8Q
+/8=
4d616e
4d61
4d
```

```stdin
dec
dec TQ=
dec TR==
dec TWF=
dec T===
dec =QQQ
dec TQ==TQ==
dec TW-u
dec ////
```

```expected
(empty)
error: bad length
error: bad padding
error: bad padding
error: bad padding
error: bad padding
error: bad padding
error: bad character at 2
ffffff
```

```stdin
text hello, world
text 
enc 
enc 000000
enc ffffffffff
dec AAAA
dec //8=
dec //9=
dec aGVsbG8sIHdvcmxk
dec aGVsbG8 
dec aGVs*G8=
```

```expected hidden
aGVsbG8sIHdvcmxk


AAAA
//////8=
000000
ffff
error: bad padding
68656c6c6f2c20776f726c64
error: bad character at 7
error: bad character at 4
```
:::

:::exercise CRC-32 tool {hard}
Build a small CRC-32 utility around a **table-driven** implementation whose 256-entry table is computed at
compile time (`constexpr`), with a `static_assert` that the CRC of `"123456789"` is `0xCBF43926`. Wrap the
state in a streaming class (`update(bytes)` any number of times, then `value()`).

Commands (the argument is everything after the first space):

| Command | Output |
| --- | --- |
| `text TEXT` | CRC of the bytes of `TEXT` |
| `hex HEX` | CRC of the bytes given in hex |
| `stream K` | the next `K` lines are chunks of one message (without their newlines); after each chunk, print `after chunk i: CRC` for everything so far |
| `check HEX` | the bytes are a **frame**: payload followed by the payload's CRC as 4 bytes, little-endian; print `ok` or `corrupt`, or `error: frame too short` if there are fewer than 4 bytes |

CRCs are printed as 8 lowercase hex digits. Bad hex prints `error: bad hex`.

```cpp starter
#include <array>
#include <cstdint>
#include <iostream>
#include <string>

int main() {
}
```

```cpp solution
#include <array>
#include <cstddef>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <vector>

constexpr std::array<std::uint32_t, 256> make_table() {
    std::array<std::uint32_t, 256> t{};
    for (std::uint32_t i = 0; i < 256; ++i) {
        std::uint32_t c = i;
        for (int k = 0; k < 8; ++k) c = (c & 1) ? (c >> 1) ^ 0xEDB88320u : c >> 1;
        t[i] = c;
    }
    return t;
}
constexpr auto kTable = make_table();

class Crc32 {
public:
    void update(const std::uint8_t* p, std::size_t n) {
        for (std::size_t i = 0; i < n; ++i) state_ = kTable[(state_ ^ p[i]) & 0xFF] ^ (state_ >> 8);
    }
    void update(std::string_view s) { update(reinterpret_cast<const std::uint8_t*>(s.data()), s.size()); }
    std::uint32_t value() const { return state_ ^ 0xFFFFFFFFu; }
private:
    std::uint32_t state_ = 0xFFFFFFFFu;
};

constexpr std::uint32_t crc_of(std::string_view s) {
    std::uint32_t c = 0xFFFFFFFFu;
    for (char ch : s) c = kTable[(c ^ static_cast<unsigned char>(ch)) & 0xFF] ^ (c >> 8);
    return c ^ 0xFFFFFFFFu;
}
static_assert(crc_of("123456789") == 0xCBF43926u);   // the standard check value, at compile time

std::optional<std::vector<std::uint8_t>> from_hex(std::string_view hex) {
    auto nib = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
    };
    if (hex.size() % 2) return std::nullopt;
    std::vector<std::uint8_t> out;
    for (std::size_t i = 0; i < hex.size(); i += 2) {
        const int hi = nib(hex[i]), lo = nib(hex[i + 1]);
        if (hi < 0 || lo < 0) return std::nullopt;
        out.push_back(static_cast<std::uint8_t>(hi << 4 | lo));
    }
    return out;
}

void print_crc(std::uint32_t c) { std::cout << std::hex << std::setw(8) << std::setfill('0') << c << std::dec << '\n'; }

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        const std::size_t sp = line.find(' ');
        const std::string cmd = line.substr(0, sp);
        const std::string arg = sp == std::string::npos ? "" : line.substr(sp + 1);
        if (cmd == "text") {
            Crc32 c;
            c.update(arg);
            print_crc(c.value());
        } else if (cmd == "hex" || cmd == "check") {
            const auto bytes = from_hex(arg);
            if (!bytes) {
                std::cout << "error: bad hex\n";
                continue;
            }
            if (cmd == "hex") {
                Crc32 c;
                c.update(bytes->data(), bytes->size());
                print_crc(c.value());
                continue;
            }
            if (bytes->size() < 4) {
                std::cout << "error: frame too short\n";
                continue;
            }
            const std::size_t n = bytes->size() - 4;
            Crc32 c;
            c.update(bytes->data(), n);
            std::uint32_t stored = 0;
            for (int i = 0; i < 4; ++i) stored |= std::uint32_t{(*bytes)[n + static_cast<std::size_t>(i)]} << (8 * i);
            std::cout << (c.value() == stored ? "ok" : "corrupt") << '\n';
        } else if (cmd == "stream") {
            const int k = std::stoi(arg);
            Crc32 c;
            for (int i = 0; i < k && std::getline(std::cin, line); ++i) {
                c.update(line);
                std::cout << "after chunk " << i + 1 << ": ";
                print_crc(c.value());
            }
        }
    }
}
```

```hint
The streaming class keeps the register **without** the final XOR: start at `0xFFFFFFFF`, update per byte
with `state = table[(state ^ byte) & 0xFF] ^ (state >> 8)`, and return `state ^ 0xFFFFFFFF` from
`value()` without modifying the state.
```

```hint
In `check`, the stored CRC is `b[n] | b[n+1] << 8 | b[n+2] << 16 | b[n+3] << 24` where `n` is the size
minus 4.
```

```stdin
text 123456789
text 
hex 313233343536373839
stream 3
1234

56789
```

```expected
cbf43926
00000000
cbf43926
after chunk 1: 9be3e0a3
after chunk 2: 9be3e0a3
after chunk 3: cbf43926
```

```stdin
check 6143beb7e8
check 6143beb7e9
check 61
check 616
hex
```

```expected
ok
corrupt
error: frame too short
error: bad hex
00000000
```

```stdin
text The quick brown fox jumps over the lazy dog
hex 00
hex ffffffff
check 00000000
check 1c00000000
stream 2
The quick brown fox 
jumps over the lazy dog
check 54686520717569636b2062726f776e20666f78206a756d7073206f76657220746865206c617a7920646f6739a34f41
```

```expected hidden
414fa339
d202ef8d
ffffffff
ok
corrupt
after chunk 1: 88b075e2
after chunk 2: 414fa339
ok
```

```checks
must constexpr :: Build the table at compile time with constexpr.
must static_assert :: Check the standard value with static_assert.
must 0xEDB88320|0xedb88320 :: Use the reflected CRC-32 polynomial.
```
:::

:::exercise Bit-packed fields {hard}
Compression formats, video codecs and network headers pack fields of arbitrary bit widths back to back.
Implement a `BitWriter` and a `BitReader` that store bits **most significant bit first**: the first field
occupies the highest bits of the first byte, and the last byte is padded with zero bits.

Commands:

- `pack W1:V1 W2:V2 ...` writes each value `Vi` with width `Wi` (`0 <= Wi <= 64`). Print
  `bits B bytes HEX` (lowercase hex of the packed bytes, `(empty)` if none). If a value doesn't fit in its
  width, print `error: value too wide in field i` (0-based) instead.
- `unpack HEX W1 W2 ...` reads fields of the given widths from the bytes (`-` means no bytes) and prints
  the values separated by spaces (`(none)` if there are no widths). If a field needs more bits than are
  left, print `error: out of data at field i` instead. Bad hex prints `error: bad hex`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
}
```

```cpp solution
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <vector>

class BitWriter {
public:
    // appends the low `width` bits of v, most significant bit first
    void write(std::uint64_t v, unsigned width) {
        for (unsigned i = width; i-- > 0;) {
            if (bits_ % 8 == 0) bytes_.push_back(0);
            if ((v >> i) & 1u) bytes_.back() |= static_cast<std::uint8_t>(0x80u >> (bits_ % 8));
            ++bits_;
        }
    }
    std::size_t bits() const { return bits_; }
    const std::vector<std::uint8_t>& bytes() const { return bytes_; }   // the last byte is zero-padded
private:
    std::vector<std::uint8_t> bytes_;
    std::size_t bits_ = 0;
};

class BitReader {
public:
    explicit BitReader(const std::vector<std::uint8_t>& b) : bytes_(b) {}
    std::optional<std::uint64_t> read(unsigned width) {
        if (bytes_.size() * 8 - pos_ < width) return std::nullopt;   // not enough bits left
        std::uint64_t v = 0;
        for (unsigned i = 0; i < width; ++i, ++pos_)
            v = (v << 1) | ((bytes_[pos_ / 8] >> (7 - pos_ % 8)) & 1u);
        return v;
    }
private:
    const std::vector<std::uint8_t>& bytes_;
    std::size_t pos_ = 0;
};

std::optional<std::vector<std::uint8_t>> from_hex(std::string_view hex) {
    auto nib = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
    };
    if (hex.size() % 2) return std::nullopt;
    std::vector<std::uint8_t> out;
    for (std::size_t i = 0; i < hex.size(); i += 2) {
        const int hi = nib(hex[i]), lo = nib(hex[i + 1]);
        if (hi < 0 || lo < 0) return std::nullopt;
        out.push_back(static_cast<std::uint8_t>(hi << 4 | lo));
    }
    return out;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "pack") {
            BitWriter w;
            std::string field;
            std::string error;
            int index = 0;
            while (in >> field) {
                const std::size_t colon = field.find(':');
                const unsigned width = static_cast<unsigned>(std::stoul(field.substr(0, colon)));
                const std::uint64_t value = std::stoull(field.substr(colon + 1));
                if (width < 64 && (value >> width) != 0) {   // value needs more than `width` bits
                    error = "error: value too wide in field " + std::to_string(index);
                    break;
                }
                w.write(value, width);
                ++index;
            }
            if (!error.empty()) {
                std::cout << error << '\n';
                continue;
            }
            static constexpr char d[] = "0123456789abcdef";
            std::string hex;
            for (auto b : w.bytes()) {
                hex += d[b >> 4];
                hex += d[b & 0xF];
            }
            std::cout << "bits " << w.bits() << " bytes " << (hex.empty() ? "(empty)" : hex) << '\n';
        } else if (cmd == "unpack") {
            std::string hex;
            in >> hex;
            if (hex == "-") hex.clear();   // "-" stands for no data
            const auto bytes = from_hex(hex);
            if (!bytes) {
                std::cout << "error: bad hex\n";
                continue;
            }
            BitReader r(*bytes);
            unsigned width;
            int index = 0;
            std::string out;
            bool failed = false;
            while (in >> width) {
                const auto v = r.read(width);
                if (!v) {
                    std::cout << "error: out of data at field " << index << '\n';
                    failed = true;
                    break;
                }
                out += (index ? " " : "") + std::to_string(*v);
                ++index;
            }
            if (!failed) std::cout << (out.empty() ? "(none)" : out) << '\n';
        }
    }
}
```

```hint
Keep a count of bits written. Bit number `n` of the stream lives in byte `n / 8`, at mask `0x80 >> (n % 8)`.
Writing a value MSB first means looping `i` from `width - 1` down to 0 and appending bit `(v >> i) & 1`.
```

```hint
"Fits in `w` bits" is `w == 64 || (v >> w) == 0`. Don't evaluate `v >> 64`: shifting by the full width is
undefined behavior.
```

```stdin
pack 3:5 5:17 8:255
pack 1:1
pack 4:15 4:0 4:10
unpack b1ff 3 5 8
unpack 80 1 7
```

```expected
bits 16 bytes b1ff
bits 1 bytes 80
bits 12 bytes f0a0
5 17 255
1 0
```

```stdin
pack 64:18446744073709551615 1:1
pack 3:8
pack
unpack 80 1 8
unpack - 0
unpack ffffffffffffffff80 64 1
unpack 0g 1
```

```expected
bits 65 bytes ffffffffffffffff80
error: value too wide in field 0
bits 0 bytes (empty)
error: out of data at field 1
0
18446744073709551615 1
error: bad hex
```

```stdin
pack 0:0 7:127 0:0 9:256
pack 2:3 2:0 2:1 2:2 32:4294967295 6:63
pack 5:31 5:32
unpack ff 4 4 1
unpack 0123456789abcdef 4 8 12 16 24
unpack -
unpack 00 0 8 0
```

```expected hidden
bits 16 bytes ff00
bits 46 bytes c6fffffffffc
error: value too wide in field 1
error: out of data at field 2
0 18 837 26505 11259375
(none)
0 0 0
```
:::

:::exercise Versioned record file {hard}
Write and read a binary record file in a real temporary file, and make the reader survive corruption.

**Format** (all integers little-endian):

| Offset | Size | Field |
| --- | --- | --- |
| 0 | 4 | magic `TREC` |
| 4 | 2 | major version: 1 |
| 6 | 2 | minor version: 1 (any minor is accepted by the reader) |
| 8 | 4 | header size: 20 |
| 12 | 4 | record count |
| 16 | 4 | CRC-32 of the payload (every byte after the header) |
| 20 | ... | records: `u32 id`, `i64 value`, `u16 name length`, the name's bytes |

**Commands:**

| Command | Effect / output |
| --- | --- |
| `add ID VALUE NAME` | remember a record (`NAME` is one word) |
| `save` | write all remembered records to the file (replacing it): `saved N records, B bytes` |
| `load` | read and validate the file, then print `loaded N records` and each record as `  ID VALUE NAME` (two leading spaces), or an error |
| `poke OFF XX` | set the byte at offset `OFF` to the hex value `XX`: `poked byte OFF` |
| `trunc N` | cut the file to `N` bytes: `truncated to N bytes` |

`poke` and `trunc` print `error: offset out of range` if `OFF >= size` or `N > size` (a missing file has
size 0). `load` reports the first problem, checked in this order: `error: file too short` (fewer than 20
bytes, or no file), `error: bad magic`, `error: unsupported version` (major isn't 1),
`error: bad header size` (less than 20 or larger than the file), `error: checksum mismatch`,
`error: truncated record I` (record `I`, 0-based, doesn't fit in the remaining bytes), `error: trailing
bytes` (bytes left after `count` records).

Use one **unique** temporary file (in `std::filesystem::temp_directory_path()`, opened in binary mode) for
the whole run, and remove it before the program exits.

```cpp starter
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>

int main() {
}
```

```cpp solution
#include <array>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <random>
#include <stdexcept>
#include <string>
#include <system_error>
#include <vector>

// ---- CRC-32 -----------------------------------------------------------------------------------
constexpr std::array<std::uint32_t, 256> make_table() {
    std::array<std::uint32_t, 256> t{};
    for (std::uint32_t i = 0; i < 256; ++i) {
        std::uint32_t c = i;
        for (int k = 0; k < 8; ++k) c = (c & 1) ? (c >> 1) ^ 0xEDB88320u : c >> 1;
        t[i] = c;
    }
    return t;
}
constexpr auto kTable = make_table();

std::uint32_t crc32(const std::uint8_t* p, std::size_t n) {
    std::uint32_t c = 0xFFFFFFFFu;
    for (std::size_t i = 0; i < n; ++i) c = kTable[(c ^ p[i]) & 0xFF] ^ (c >> 8);
    return c ^ 0xFFFFFFFFu;
}

// ---- byte buffers ------------------------------------------------------------------------------
void put(std::vector<std::uint8_t>& out, std::uint64_t v, int n) {
    for (int i = 0; i < n; ++i) out.push_back(static_cast<std::uint8_t>(v >> (8 * i)));
}
void put_at(std::vector<std::uint8_t>& out, std::size_t pos, std::uint64_t v, int n) {
    for (int i = 0; i < n; ++i) out[pos + static_cast<std::size_t>(i)] = static_cast<std::uint8_t>(v >> (8 * i));
}
std::uint64_t get(const std::vector<std::uint8_t>& in, std::size_t pos, int n) {
    std::uint64_t v = 0;
    for (int i = 0; i < n; ++i) v |= std::uint64_t{in[pos + static_cast<std::size_t>(i)]} << (8 * i);
    return v;
}

// ---- temporary file ----------------------------------------------------------------------------
class TempFile {
public:
    TempFile() {
        std::random_device rd;
        const std::uint64_t id = (std::uint64_t{rd()} << 32) ^ rd();
        path_ = std::filesystem::temp_directory_path() / ("skill-issue-trec-" + std::to_string(id) + ".bin");
    }
    ~TempFile() {
        std::error_code ec;
        std::filesystem::remove(path_, ec);
    }
    TempFile(const TempFile&) = delete;
    TempFile& operator=(const TempFile&) = delete;
    const std::filesystem::path& path() const { return path_; }
private:
    std::filesystem::path path_;
};

std::vector<std::uint8_t> read_file(const std::filesystem::path& p) {
    std::ifstream in(p, std::ios::binary);
    if (!in) return {};
    const auto size = std::filesystem::file_size(p);
    std::vector<std::uint8_t> data(size);
    in.read(reinterpret_cast<char*>(data.data()), static_cast<std::streamsize>(size));
    return data;
}

void write_file(const std::filesystem::path& p, const std::vector<std::uint8_t>& data) {
    std::ofstream out(p, std::ios::binary | std::ios::trunc);
    out.write(reinterpret_cast<const char*>(data.data()), static_cast<std::streamsize>(data.size()));
    if (!out) throw std::runtime_error("write failed");
}

// ---- the format --------------------------------------------------------------------------------
struct Record {
    std::uint32_t id;
    std::int64_t value;
    std::string name;
};

constexpr std::size_t kHeaderSize = 20;

std::vector<std::uint8_t> encode(const std::vector<Record>& records) {
    std::vector<std::uint8_t> out{'T', 'R', 'E', 'C'};
    put(out, 1, 2);                  // major
    put(out, 1, 2);                  // minor
    put(out, kHeaderSize, 4);        // header size
    put(out, records.size(), 4);     // record count
    put(out, 0, 4);                  // payload CRC, patched below
    for (const Record& r : records) {
        put(out, r.id, 4);
        put(out, static_cast<std::uint64_t>(r.value), 8);
        put(out, r.name.size(), 2);
        out.insert(out.end(), r.name.begin(), r.name.end());
    }
    put_at(out, 16, crc32(out.data() + kHeaderSize, out.size() - kHeaderSize), 4);
    return out;
}

// returns an error message, or "" on success
std::string decode(const std::vector<std::uint8_t>& d, std::vector<Record>& out) {
    if (d.size() < kHeaderSize) return "file too short";
    if (d[0] != 'T' || d[1] != 'R' || d[2] != 'E' || d[3] != 'C') return "bad magic";
    if (get(d, 4, 2) != 1) return "unsupported version";
    const std::uint64_t header = get(d, 8, 4), count = get(d, 12, 4), crc = get(d, 16, 4);
    if (header < kHeaderSize || header > d.size()) return "bad header size";
    if (crc32(d.data() + header, d.size() - header) != crc) return "checksum mismatch";
    std::size_t pos = header;
    for (std::uint64_t i = 0; i < count; ++i) {
        if (d.size() - pos < 14) return "truncated record " + std::to_string(i);
        Record r;
        r.id = static_cast<std::uint32_t>(get(d, pos, 4));
        r.value = static_cast<std::int64_t>(get(d, pos + 4, 8));
        const std::size_t len = get(d, pos + 12, 2);
        pos += 14;
        if (d.size() - pos < len) return "truncated record " + std::to_string(i);
        r.name.assign(d.begin() + static_cast<std::ptrdiff_t>(pos), d.begin() + static_cast<std::ptrdiff_t>(pos + len));
        pos += len;
        out.push_back(std::move(r));
    }
    if (pos != d.size()) return "trailing bytes";
    return "";
}

int main() {
    TempFile file;
    std::vector<Record> pending;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "add") {
            Record r;
            std::cin >> r.id >> r.value >> r.name;
            pending.push_back(r);
        } else if (cmd == "save") {
            const auto bytes = encode(pending);
            write_file(file.path(), bytes);
            std::cout << "saved " << pending.size() << " records, " << bytes.size() << " bytes\n";
        } else if (cmd == "load") {
            std::vector<Record> records;
            const std::string err = decode(read_file(file.path()), records);
            if (!err.empty()) {
                std::cout << "error: " << err << '\n';
                continue;
            }
            std::cout << "loaded " << records.size() << " records\n";
            for (const Record& r : records) std::cout << "  " << r.id << ' ' << r.value << ' ' << r.name << '\n';
        } else if (cmd == "poke" || cmd == "trunc") {
            std::uint64_t n;
            std::cin >> n;
            unsigned value = 0;
            if (cmd == "poke") std::cin >> std::hex >> value >> std::dec;
            auto bytes = read_file(file.path());
            if ((cmd == "poke" && n >= bytes.size()) || (cmd == "trunc" && n > bytes.size())) {
                std::cout << "error: offset out of range\n";
                continue;
            }
            if (cmd == "poke") {
                bytes[n] = static_cast<std::uint8_t>(value);
                std::cout << "poked byte " << n << '\n';
            } else {
                bytes.resize(n);
                std::cout << "truncated to " << n << " bytes\n";
            }
            write_file(file.path(), bytes);
        }
    }
}
```

```hint
Build the whole file in a `std::vector<std::uint8_t>` first, with the CRC field set to 0, then compute the
CRC over `bytes[20..]` and patch it into offset 16. Write the buffer with one `write` call.
```

```hint
Implement `poke` and `trunc` as "read the whole file, modify the buffer, write it back". Simple, and
exactly the same file operations as `save` and `load`.
```

```hint
When reading records, compare against the bytes **remaining** (`size - pos < needed`) rather than
computing `pos + needed`, and only then read. A corrupt count or name length must lead to an error
message, never to an out-of-bounds read.
```

```stdin
load
add 1 100 alpha
add 2 -5 b
save
load
```

```expected
error: file too short
saved 2 records, 54 bytes
loaded 2 records
  1 100 alpha
  2 -5 b
```

```stdin
add 1 100 alpha
add 2 -5 b
save
poke 25 41
load
poke 25 00
load
poke 12 01
load
poke 12 03
load
poke 12 02
poke 8 13
load
poke 8 ff
load
poke 8 14
poke 4 02
load
poke 4 01
poke 6 07
load
trunc 40
load
```

```expected
saved 2 records, 54 bytes
poked byte 25
error: checksum mismatch
poked byte 25
loaded 2 records
  1 100 alpha
  2 -5 b
poked byte 12
error: trailing bytes
poked byte 12
error: truncated record 2
poked byte 12
poked byte 8
error: bad header size
poked byte 8
error: bad header size
poked byte 8
poked byte 4
error: unsupported version
poked byte 4
poked byte 6
loaded 2 records
  1 100 alpha
  2 -5 b
truncated to 40 bytes
error: checksum mismatch
```

```stdin
save
load
poke 20 00
trunc 21
trunc 19
load
add 4294967295 -9223372036854775808 x
add 0 9223372036854775807 longername
save
load
poke 37 ff
load
poke 37 00
poke 47 05
load
poke 47 0a
load
poke 0 74
load
```

```expected hidden
saved 0 records, 20 bytes
loaded 0 records
error: offset out of range
error: offset out of range
truncated to 19 bytes
error: file too short
saved 2 records, 59 bytes
loaded 2 records
  4294967295 -9223372036854775808 x
  0 9223372036854775807 longername
poked byte 37
error: checksum mismatch
poked byte 37
poked byte 47
error: checksum mismatch
poked byte 47
loaded 2 records
  4294967295 -9223372036854775808 x
  0 9223372036854775807 longername
poked byte 0
error: bad magic
```

```checks
must std::ios::binary :: Open the file in binary mode.
must temp_directory_path :: Put the file in the temporary directory.
must remove :: Remove the file when you're done.
```
:::
