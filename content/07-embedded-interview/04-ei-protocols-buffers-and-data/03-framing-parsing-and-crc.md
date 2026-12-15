---
title: Framing, Parsing and CRCs
summary: Turning a byte stream into packets - start bytes and length fields, byte stuffing with SLIP and COBS - writing a byte-at-a-time parser state machine with timeouts and resynchronization, checksums versus CRCs with bitwise and table-driven implementations, and endianness-safe serialization.
---

A UART, a TCP socket or a USB CDC link gives you a **stream of bytes** with no boundaries. Every embedded
product invents a small protocol on top, and interviewers like to ask you to design or parse one: "the device
sends packets like this; write the receiver". The questions are always the same: how do you find the start, how
do you know the length, how do you detect corruption, and how do you recover after garbage.

## Framing

Four common designs:

| Design | Example | Strength | Weakness |
|---|---|---|---|
| Fixed length | Every packet is 16 bytes | Trivial | Wasteful; a lost byte shifts all later packets |
| Start byte + length | `AA LEN payload CRC` | Simple, efficient, binary-safe | The start byte can appear inside the payload; a corrupted length swallows later frames |
| Delimiter + escaping | SLIP, HDLC (`7E ... 7E`) | The delimiter never appears inside a frame, so resync is instant | Escaping can double the size in the worst case |
| COBS | `encoded bytes ... 00` | Zero is the delimiter, overhead at most 1 byte per 254 | A little more code |

**Start byte + length** is what most people write first. Protect it: put the length **under the CRC**, reject
lengths above the maximum immediately, and use an **inter-byte timeout** so a truncated frame doesn't make the
parser eat the next frame as its payload.

**Byte stuffing (SLIP, RFC 1055):** `END = 0xC0` marks frame boundaries. Inside a frame, a data byte `0xC0` is
sent as `DB DC`, and `0xDB` (the escape) as `DB DD`. HDLC/PPP does the same with `0x7E` and escape `0x7D`
(followed by the byte XOR `0x20`). The receiver can always resync at the next delimiter; the cost is a
variable, data-dependent size (worst case 2x).

**COBS (Consistent Overhead Byte Stuffing)** removes every zero from the data, so `0x00` can be the delimiter.
The data is split at each zero; each block is replaced by a **code byte** (the distance to the next zero, i.e.
block length + 1) followed by the block's non-zero bytes. A code of `0xFF` means 254 non-zero bytes with no zero
after them. Overhead is fixed and small: 1 byte, plus 1 per 254 bytes.

```text
data:     11 22 00 33          (4 bytes)
COBS:     03 11 22 02 33 00    (03 = "2 bytes, then a zero"; 02 = "1 byte, then end"; 00 = delimiter)
```

:::quiz
Why should a start-byte-plus-length protocol have an inter-byte timeout?

- [ ] To limit the baud rate
- [x] If a frame is truncated, the parser would otherwise treat the start of the next frame as the rest of the payload and lose it too
- [ ] Because the CRC can't be checked without one
- [ ] To give the sender time to compute the CRC

Without a timeout, a lost byte desynchronizes the parser until garbage happens to look like a valid frame. A gap
longer than the inter-byte timeout tells the parser to go back to hunting for a start byte.
:::

:::quiz
SLIP-encode the bytes `01 C0 DB` as one frame, with an `END` byte at the end only.

- [ ] `01 C0 DB C0`
- [x] `01 DB DC DB DD C0`
- [ ] `C0 01 DB DC DB DD`
- [ ] `01 DB C0 DB DB C0`

`0xC0` becomes `DB DC`, `0xDB` becomes `DB DD`, and `C0` ends the frame. (Many implementations also send an
`END` before the frame to flush line noise.)
:::

:::quiz
COBS-encode `11 00 22`, including the trailing delimiter.

- [ ] `11 00 22 00`
- [ ] `03 11 00 22 00`
- [x] `02 11 02 22 00`
- [ ] `01 11 01 22 00`

Split at the zero: block `11` followed by a zero gets code `02`; the final block `22` (ending at the end of
the data) also gets code `02`. Then the `00` delimiter.
:::

:::quiz
What is the worst-case size of a 1000-byte payload after COBS encoding, not counting the delimiter?

- [ ] 2000 bytes
- [ ] 1001 bytes
- [x] 1004 bytes
- [ ] 1254 bytes

One code byte at the start, plus one extra code byte for every 254 non-zero bytes: `1000 + ceil(1000 / 254)`
= 1004. That bounded overhead is why COBS is popular for fixed-size DMA buffers.
:::

## Byte-at-a-time parsers

Bytes arrive one at a time from an ISR or a DMA buffer, so the parser is a **state machine** that consumes one
byte per call and never blocks:

```cpp
enum class State { WaitStart, Length, Payload, CrcHi, CrcLo };

void Parser::feed(std::uint8_t b, std::uint32_t now) {
    if (state_ != State::WaitStart && now - lastByte_ > kTimeout) state_ = State::WaitStart;   // resync
    lastByte_ = now;
    switch (state_) {
    case State::WaitStart: if (b == 0xAA) state_ = State::Length; break;
    case State::Length:
        if (b > kMaxPayload) { ++badLength_; state_ = State::WaitStart; break; }
        len_ = b; pos_ = 0; crc_ = crc16_update(0xFFFF, b);
        state_ = len_ ? State::Payload : State::CrcHi; break;
    case State::Payload:
        buf_[pos_++] = b; crc_ = crc16_update(crc_, b);
        if (pos_ == len_) state_ = State::CrcHi; break;
    case State::CrcHi: rxCrc_ = b << 8; state_ = State::CrcLo; break;
    case State::CrcLo:
        rxCrc_ |= b;
        if (rxCrc_ == crc_) on_frame({buf_.data(), len_}); else ++crcErrors_;
        state_ = State::WaitStart; break;
    }
}
```

Points interviewers look for:

- **Bounds:** the length is checked against the buffer size **before** anything is copied. A parser that trusts
  the length field is a buffer overflow.
- **Incremental CRC:** computed as bytes arrive, so validation costs nothing extra at the end.
- **Resynchronization:** on a CRC error, the simple parser goes back to `WaitStart` and continues with the next
  byte. A more robust one re-scans the bytes it just consumed for another start byte, because a real frame may
  have started inside the bad one.
- **Timeouts** use the wrap-safe `now - last > timeout` form.
- **Where it runs:** the ISR pushes bytes into a ring buffer; a task drains the ring into the parser. Parsing in
  the ISR is possible but makes the ISR long and the callback context awkward.

:::quiz
A parser reads `LEN` and copies `LEN` bytes into a 64-byte buffer without checking it. What does an
interviewer call this?

- [ ] A framing error
- [x] A buffer overflow: a corrupted or malicious length writes past the buffer
- [ ] A CRC weakness
- [ ] Acceptable, because the CRC will fail afterwards

The CRC is checked after the copy, too late. Validate every length field against the buffer capacity first.
:::

:::quiz
After a CRC error on a frame starting with `0xAA`, a simple parser resumes searching at the byte after the bad
frame's CRC. What can it miss?

- [ ] Nothing
- [x] A real frame whose start byte was inside the bad frame (for example, when the bad frame's length byte was corrupted)
- [ ] The next frame's CRC
- [ ] Frames longer than the bad one

If a byte was dropped, the "frame" the parser assembled may span the start of the next real frame. Re-scanning
from the byte after the bad start byte recovers it.
:::

## Checksums and CRCs

**Simple checksums** are cheap and weak:

- an 8-bit **sum** (often sent as its two's complement so the receiver's total is 0) misses reordered bytes and
  many multi-bit errors;
- an **XOR** of all bytes misses any even number of flips in the same bit position;
- **Fletcher** and **Adler** add a second, position-weighted sum, which catches reordering.

A **CRC** treats the message as a polynomial over GF(2) and takes the remainder of dividing it by a generator
polynomial. In practice: shift bits through a register and XOR in the polynomial whenever a 1 falls out the top.
A well-chosen `n`-bit CRC detects **all single-bit errors, all double-bit errors** (up to a length depending on
the polynomial), **all odd numbers of bit errors** (if the polynomial has `x + 1` as a factor), and **all burst
errors up to `n` bits** long. It's not cryptographic: anyone can forge a matching CRC.

A CRC is fully specified by: **width, polynomial, initial value, input reflection, output reflection, final
XOR**. Get one of these wrong and nothing matches, which is why every catalogue lists the **check value**: the
CRC of the ASCII string `"123456789"`.

| Name | Poly | Init | Reflected | Final XOR | Check |
|---|---|---|---|---|---|
| CRC-8 (SMBus) | `0x07` | `0x00` | no | `0x00` | `0xF4` |
| CRC-16/CCITT-FALSE | `0x1021` | `0xFFFF` | no | `0x0000` | `0x29B1` |
| CRC-16/MODBUS | `0x8005` | `0xFFFF` | yes | `0x0000` | `0x4B37` |
| CRC-32 (Ethernet, zip) | `0x04C11DB7` | `0xFFFFFFFF` | yes | `0xFFFFFFFF` | `0xCBF43926` |

Reflected CRCs process bits LSB first; the bitwise code then shifts right and uses the bit-reversed polynomial
(`0xA001` for MODBUS, `0xEDB88320` for CRC-32).

**Implementations**, the trade-off interviewers ask about:

- **Bitwise:** 8 shift/XOR steps per byte, tiny code, no table. Fine for short messages.
- **Table-driven:** precompute the CRC of every byte value (256 entries) once, then one lookup, one shift and
  one XOR per byte. Roughly 8x faster; the table costs 256 x width bytes of flash (1 KB for CRC-32).
- **Nibble table:** 16 entries, two lookups per byte: a middle ground for small MCUs.
- **Hardware CRC unit:** most MCUs have one, often fed by DMA. Check that its configuration matches the
  standard you need.

```cpp run
#include <array>
#include <cstdint>
#include <iostream>
#include <string_view>

std::uint16_t crc16_ccitt_bitwise(std::string_view data) {
    std::uint16_t crc = 0xFFFF;
    for (unsigned char byte : data) {
        crc ^= static_cast<std::uint16_t>(byte << 8);
        for (int i = 0; i < 8; ++i)
            crc = (crc & 0x8000) ? static_cast<std::uint16_t>((crc << 1) ^ 0x1021) : static_cast<std::uint16_t>(crc << 1);
    }
    return crc;
}

constexpr std::array<std::uint32_t, 256> make_crc32_table() {
    std::array<std::uint32_t, 256> t{};
    for (std::uint32_t i = 0; i < 256; ++i) {
        std::uint32_t c = i;
        for (int k = 0; k < 8; ++k) c = (c & 1) ? (c >> 1) ^ 0xEDB88320u : c >> 1;
        t[i] = c;
    }
    return t;
}
constexpr auto kCrc32Table = make_crc32_table();         // computed at compile time, lives in flash

std::uint32_t crc32(std::string_view data) {
    std::uint32_t crc = 0xFFFFFFFFu;
    for (unsigned char byte : data) crc = (crc >> 8) ^ kCrc32Table[(crc ^ byte) & 0xFF];
    return crc ^ 0xFFFFFFFFu;
}

int main() {
    std::cout << std::hex << std::uppercase;
    std::cout << "CRC-16/CCITT-FALSE " << crc16_ccitt_bitwise("123456789") << '\n';
    std::cout << "CRC-32             " << crc32("123456789") << '\n';
}
```

```output
CRC-16/CCITT-FALSE 29B1
CRC-32             CBF43926
```

The `constexpr` table generator is a nice C++ point: the table is computed by the compiler, so there's no
startup cost and no hand-pasted magic numbers.

:::quiz
Which error does an 8-bit additive checksum fail to detect?

- [ ] A single flipped bit
- [x] Two bytes swapped in position
- [ ] One byte changed from `0x00` to `0x01`
- [ ] A dropped byte with a non-zero value

Addition is commutative, so reordering doesn't change the sum. Fletcher's checksum and CRCs are
position-sensitive.
:::

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    const std::uint8_t data[] = {0x80, 0x90, 0x10};
    std::uint8_t sum = 0;
    for (auto b : data) sum = static_cast<std::uint8_t>(sum + b);
    std::uint8_t check = static_cast<std::uint8_t>(-sum);
    std::cout << std::hex << +sum << ' ' << +check << ' ' << +static_cast<std::uint8_t>(sum + check) << '\n';
}
```

- [ ] `120 e0 0`
- [x] `20 e0 0`
- [ ] `20 20 40`
- [ ] `20 df ff`

`0x80 + 0x90 + 0x10 = 0x120`, which is `0x20` modulo 256. The two's-complement checksum is `0x100 - 0x20 =
0xE0`, so data plus checksum sums to 0: the receiver just checks for zero.
:::

:::quiz
Two devices both claim to use "CRC-16" but never agree on a single packet. What's the most likely cause?

- [ ] One of them has a hardware fault
- [x] They use different CRC-16 parameters (polynomial, initial value, reflection or final XOR)
- [ ] CRC-16 is not deterministic
- [ ] The baud rates differ

There are dozens of CRC-16 variants. Compare the check value for `"123456789"` on both sides to pin down the
parameters.
:::

:::quiz
A table-driven CRC-32 uses a 256-entry table. How much memory does it take, and what does it buy?

- [ ] 256 bytes; it makes the CRC stronger
- [x] 1 KB; one lookup per byte instead of eight shift/XOR steps
- [ ] 4 KB; it allows processing 4 bytes at once
- [ ] 1 KB; it's required for reflected CRCs

256 entries of 4 bytes. It trades flash for roughly 8x fewer operations per byte; the CRC value is identical.
:::

:::quiz
Which errors is a standard 16-bit CRC guaranteed to detect?

- [x] Any single-bit error
- [x] Any burst error of 16 bits or fewer
- [ ] Any error at all in a message shorter than 64 KB
- [ ] Deliberate tampering by an attacker

Bursts up to the CRC width are always caught. Longer or scattered errors slip through with probability about
`2^-16`, and an attacker can recompute the CRC, so use a MAC for security.
:::

## Serialization and endianness

**Little-endian** stores the least significant byte at the lowest address (ARM Cortex-M, x86, RISC-V); 
**big-endian** stores the most significant byte first ("network byte order", most older protocols, Modbus
registers, CAN signals in Motorola format). A protocol must define its byte order, and code must not depend on
the host's.

**Don't `memcpy` structs onto the wire.** The layout of a struct depends on the compiler: padding between
members, the host's byte order, the size of `int` and `enum`, and bit-field ordering (implementation-defined).
Even `#pragma pack` only fixes the padding. Serialize **field by field** with shifts, which produce the same
bytes on every host:

```cpp run
#include <cstdint>
#include <cstdio>

void put_u16_le(std::uint8_t* p, std::uint16_t v) { p[0] = v & 0xFF; p[1] = v >> 8; }
void put_u32_be(std::uint8_t* p, std::uint32_t v) {
    p[0] = v >> 24; p[1] = (v >> 16) & 0xFF; p[2] = (v >> 8) & 0xFF; p[3] = v & 0xFF;
}
std::uint16_t get_u16_le(const std::uint8_t* p) { return static_cast<std::uint16_t>(p[0] | (p[1] << 8)); }
std::uint32_t get_u32_be(const std::uint8_t* p) {
    return (std::uint32_t{p[0]} << 24) | (std::uint32_t{p[1]} << 16) | (std::uint32_t{p[2]} << 8) | p[3];
}

int main() {
    std::uint8_t buf[7];
    buf[0] = 0x01;                              // message type
    put_u16_le(buf + 1, 0xBEEF);               // unaligned field: fine, we write bytes
    put_u32_be(buf + 3, 0x11223344u);
    for (std::size_t i = 0; i < sizeof buf; ++i) std::printf(i ? " %02X" : "%02X", buf[i]);
    std::printf("\n%04X %08X\n", get_u16_le(buf + 1), static_cast<unsigned>(get_u32_be(buf + 3)));
    std::int16_t temp = static_cast<std::int16_t>(get_u16_le(buf + 1));   // signed field: reinterpret the bits
    std::printf("%d\n", temp);
}
```

```output
01 EF BE 11 22 33 44
BEEF 11223344
-16657
```

Related questions:

- **Unaligned access:** `*reinterpret_cast<std::uint32_t*>(buf + 3)` is undefined behaviour (alignment and
  strict aliasing), and on a Cortex-M0 it's a HardFault. Use shifts or `std::memcpy` into a local.
- **Floats:** copy the bits with `std::bit_cast<std::uint32_t>(f)` (C++20), then serialize the integer.
- **Library help:** `std::endian::native` (C++20) tells you the host order at compile time; `std::byteswap`
  is C++23; `htons`/`ntohl` exist on POSIX.
- **Signed values:** serialize the two's complement bit pattern; on receive, convert the unsigned value back
  with a cast (well-defined since C++20).

:::quiz
On a little-endian machine, what does this print?

```cpp
#include <cstdint>
#include <cstdio>
#include <cstring>
int main() {
    std::uint32_t v = 0x11223344u;
    std::uint8_t b[4];
    std::memcpy(b, &v, sizeof v);
    std::printf("%02X %02X\n", b[0], b[3]);
}
```

- [ ] `11 44`
- [x] `44 11`
- [ ] `33 22`
- [ ] It's undefined behaviour

Little-endian stores the least significant byte (`0x44`) at the lowest address. On a big-endian machine the
answer would be `11 44`, which is why this code doesn't belong in a protocol.
:::

:::quiz
Bytes `0x12 0x34` arrive for a big-endian 16-bit field, in `p[0]` and `p[1]` (`const std::uint8_t*`). Which
expression decodes it correctly on any host?

- [ ] `*reinterpret_cast<const std::uint16_t*>(p)`
- [x] `static_cast<std::uint16_t>((p[0] << 8) | p[1])`
- [ ] `static_cast<std::uint16_t>(p[0] | (p[1] << 8))`
- [ ] `ntohs(p[0])`

Big-endian means the first byte is the most significant. The `reinterpret_cast` depends on the host's byte
order and alignment and violates strict aliasing.
:::

:::quiz
Why is sending `struct Packet { std::uint8_t type; std::uint32_t value; };` with `memcpy` a bad idea?

- [x] The compiler inserts padding after `type`, so the struct is usually 8 bytes, not 5
- [x] `value` is stored in the host's byte order
- [ ] `memcpy` can't copy structs
- [x] A different compiler or target may lay it out differently

The wire format would depend on the compiler and the CPU. Define the bytes explicitly and serialize field by
field.
:::

## Interview answers

**"Design a packet format for a UART link."**
"A start byte, a length, a type, the payload, and a CRC-16 over everything after the start byte, sent
big-endian. The receiver is a byte-at-a-time state machine with a maximum length check and an inter-byte timeout
for resync. If the payload can contain anything and I want instant resync, I'd use COBS with 0x00 as the
delimiter instead, since its overhead is bounded."

**"Checksum or CRC?"**
"A CRC. A simple sum misses reordering and many multi-bit errors. A 16-bit CRC catches all single and double
bit errors and every burst up to 16 bits, and with a table or the MCU's CRC peripheral it's cheap. I'd name the
exact variant and check it against the standard check value of '123456789'."

**"Bitwise or table-driven CRC?"**
"Bitwise is eight shift-XORs per byte with no table, fine for small messages or tight flash. Table-driven is one
lookup per byte for 256 entries of flash: 512 bytes for CRC-16, 1 KB for CRC-32. A nibble table is the
compromise. In C++ I'd generate the table with a constexpr function."

**"How do you handle endianness?"**
"The protocol defines the byte order, and I serialize each field with shifts and masks, never by memcpy of a
struct, because padding and host byte order would leak into the wire format. Shifts produce the same bytes on
any CPU, and also avoid unaligned access."

:::exercise CRC-8 {easy}
Implement the bitwise CRC-8 used by SMBus: polynomial `0x07`, initial value `0x00`, no reflection, no final
XOR.

**Input:** one message per line, either `text STRING` (the ASCII bytes of `STRING`, no spaces) or
`hex B1 B2 ...` (bytes in hex; `hex` alone is an empty message).

**Output:** per line, the CRC as `0xHH` (two uppercase hex digits).

```cpp starter
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        in >> kind;
        std::vector<std::uint8_t> bytes;
        // TODO: fill bytes, compute the CRC
        std::cout << "0x00\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

std::uint8_t crc8(const std::vector<std::uint8_t>& data) {
    std::uint8_t crc = 0x00;
    for (std::uint8_t b : data) {
        crc ^= b;
        for (int i = 0; i < 8; ++i)
            crc = (crc & 0x80) ? static_cast<std::uint8_t>((crc << 1) ^ 0x07) : static_cast<std::uint8_t>(crc << 1);
    }
    return crc;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        std::vector<std::uint8_t> bytes;
        if (kind == "text") {
            std::string s;
            in >> s;
            for (char c : s) bytes.push_back(static_cast<std::uint8_t>(c));
        } else {
            unsigned v;
            while (in >> std::hex >> v) bytes.push_back(static_cast<std::uint8_t>(v));
        }
        std::cout << "0x" << std::hex << std::uppercase << std::setw(2) << std::setfill('0')
                  << static_cast<unsigned>(crc8(bytes)) << std::dec << '\n';
    }
}
```

```hint
For a non-reflected CRC of width 8, XOR each byte into the register, then 8 times: if the top bit is set, shift
left and XOR the polynomial; otherwise just shift left. Keep the register 8 bits wide (cast after the shift).
```

```hint
Check yourself with the catalogue check value: the CRC-8 of `123456789` must be `0xF4`.
```

```stdin
text 123456789
text hello
hex
hex 00
hex FF
```

```expected
0xF4
0x92
0x00
0x00
0xF3
```

```stdin
hex 07
text A
hex 01 02 03 04 05 06 07 08
hex F4
```

```expected hidden
0x15
0xC0
0x3E
0xC2
```

```checks
must 0x07 :: Use the CRC-8 polynomial 0x07.
must << :: A non-reflected CRC shifts left.
```
:::

:::exercise COBS encoder and decoder {medium}
Implement Consistent Overhead Byte Stuffing.

**Input:** one command per line:

- `enc B1 B2 ...`: encode the bytes (hex; possibly none) and print the encoded bytes **followed by the `00`
  delimiter**.
- `dec B1 B2 ...`: decode one encoded frame given **without** its delimiter, and print the original bytes, or
  `error` if the frame is invalid.

**Encoding:** split the data at each `00` byte. Each block of non-zero bytes is written as a code byte equal to
its length + 1, followed by the bytes. A block that ends because of a zero means "a zero follows" when
decoding; the last block (ending at the end of the data) does not. A run of 254 non-zero bytes is written with
code `FF` and the next block starts right after it **without** an implied zero. (So the empty message encodes to
`01 00`.)

**Decoding:** read a code `c`, copy the next `c - 1` bytes, then append a `00` if `c != FF` and this is not the
end of the frame. It's an `error` if the frame contains a `00`, if a code needs more bytes than remain, or if the
frame is empty.

**Output:** bytes as two uppercase hex digits separated by spaces, or `(empty)` for a decoded empty message.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        in >> cmd;
        std::cout << (cmd == "enc" ? "00" : "error") << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

using Bytes = std::vector<std::uint8_t>;

Bytes cobs_encode(const Bytes& in) {
    Bytes out;
    std::size_t codePos = out.size();
    out.push_back(0);                       // placeholder for the first code byte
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
    out.push_back(0);                       // delimiter
    return out;
}

std::optional<Bytes> cobs_decode(const Bytes& in) {
    if (in.empty()) return std::nullopt;
    Bytes out;
    std::size_t i = 0;
    while (i < in.size()) {
        std::uint8_t code = in[i++];
        if (code == 0) return std::nullopt;
        if (i + (code - 1) > in.size()) return std::nullopt;
        for (int k = 1; k < code; ++k) {
            if (in[i] == 0) return std::nullopt;
            out.push_back(in[i++]);
        }
        if (code != 0xFF && i < in.size()) out.push_back(0);
    }
    return out;
}

void print(const Bytes& b) {
    if (b.empty()) {
        std::cout << "(empty)\n";
        return;
    }
    for (std::size_t i = 0; i < b.size(); ++i)
        std::cout << (i ? " " : "") << std::hex << std::uppercase << std::setw(2) << std::setfill('0')
                  << static_cast<unsigned>(b[i]) << std::dec;
    std::cout << '\n';
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        Bytes bytes;
        unsigned v;
        while (in >> std::hex >> v) bytes.push_back(static_cast<std::uint8_t>(v));
        if (cmd == "enc") {
            print(cobs_encode(bytes));
        } else {
            auto d = cobs_decode(bytes);
            if (d) print(*d);
            else std::cout << "error\n";
        }
    }
}
```

```hint
Encode with a "code position": reserve a placeholder byte, copy non-zero bytes after it while counting, and
when you hit a zero (or reach 254 bytes) write the count into the placeholder and reserve a new one.
```

```hint
When decoding, the implied zero is appended only between blocks: not after the last block, and not after a
`FF` block.
```

```stdin
enc 11 22 00 33
enc 11 00 22
enc
enc 00
enc 00 00
dec 03 11 22 02 33
dec 01 01
dec 01
dec 03 11
dec 02 00
```

```expected
03 11 22 02 33 00
02 11 02 22 00
01 00
01 01 00
01 01 01 00
11 22 00 33
00
(empty)
error
error
```

```stdin
enc 01 02 00 00 03
dec 03 01 02 01 02 03
enc 00 11 00
dec 01 02 11 01
dec
dec 05 01 02
```

```expected hidden
03 01 02 01 02 03 00
01 02 00 00 03
01 02 11 01 00
00 11 00
error
error
```
:::

:::exercise Frame parser with timeout and CRC {hard}
Write the receive side of a binary protocol: a byte-at-a-time state machine with a maximum length, an
inter-byte timeout and a CRC-16/CCITT-FALSE check.

**Frame format:** `AA LEN PAYLOAD... CRC_HI CRC_LO`. `LEN` is one byte (the payload length). The CRC is
CRC-16/CCITT-FALSE (polynomial `0x1021`, initial value `0xFFFF`, no reflection, no final XOR) computed over the
`LEN` byte and the payload, sent big-endian.

**Input:** the first line is `max M timeout T`. Then one byte per line: `TIME BYTE` (time in ms, non-decreasing;
the byte in hex).

**Parser rules,** applied per byte:

1. If the parser is inside a frame (not waiting for a start byte) and `TIME - (time of the previous byte) > T`,
   print `TIME timeout` and go back to waiting **before** handling this byte.
2. Waiting: `AA` starts a frame; any other byte is ignored.
3. After `AA`, the next byte is `LEN`. If `LEN > M`, print `TIME bad length LEN` (decimal) and go back to
   waiting.
4. Then `LEN` payload bytes, then the two CRC bytes. When the second CRC byte arrives, print
   `TIME frame P1 P2 ...` (payload bytes in uppercase hex, or `TIME frame (empty)`) if the CRC matches, or
   `TIME crc error` otherwise. Either way, go back to waiting.

If the input ends inside a frame, print `incomplete`.

**Output:** the lines above, then `frames F errors E` (timeouts, bad lengths, CRC errors and an incomplete
frame are errors).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long maxLen, timeout;
    std::cin >> w >> maxLen >> w >> timeout;
    long t;
    unsigned b;
    while (std::cin >> t >> std::hex >> b >> std::dec) {
    }
    std::cout << "frames 0 errors 0\n";
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

std::uint16_t crc16_update(std::uint16_t crc, std::uint8_t byte) {
    crc ^= static_cast<std::uint16_t>(byte << 8);
    for (int i = 0; i < 8; ++i)
        crc = (crc & 0x8000) ? static_cast<std::uint16_t>((crc << 1) ^ 0x1021) : static_cast<std::uint16_t>(crc << 1);
    return crc;
}

enum class State { Wait, Len, Payload, CrcHi, CrcLo };

int main() {
    std::string w;
    long maxLen, timeout;
    std::cin >> w >> maxLen >> w >> timeout;
    State st = State::Wait;
    long last = 0, frames = 0, errors = 0;
    std::size_t len = 0;
    std::vector<std::uint8_t> payload;
    std::uint16_t crc = 0, rx = 0;
    long t;
    unsigned v;
    while (std::cin >> t >> std::hex >> v >> std::dec) {
        std::uint8_t b = static_cast<std::uint8_t>(v);
        if (st != State::Wait && t - last > timeout) {
            std::cout << t << " timeout\n";
            ++errors;
            st = State::Wait;
        }
        last = t;
        switch (st) {
        case State::Wait:
            if (b == 0xAA) st = State::Len;
            break;
        case State::Len:
            if (b > maxLen) {
                std::cout << t << " bad length " << static_cast<unsigned>(b) << '\n';
                ++errors;
                st = State::Wait;
                break;
            }
            len = b;
            payload.clear();
            crc = crc16_update(0xFFFF, b);
            st = len ? State::Payload : State::CrcHi;
            break;
        case State::Payload:
            payload.push_back(b);
            crc = crc16_update(crc, b);
            if (payload.size() == len) st = State::CrcHi;
            break;
        case State::CrcHi:
            rx = static_cast<std::uint16_t>(b << 8);
            st = State::CrcLo;
            break;
        case State::CrcLo:
            rx = static_cast<std::uint16_t>(rx | b);
            if (rx == crc) {
                std::cout << t << " frame";
                if (payload.empty()) std::cout << " (empty)";
                for (auto p : payload)
                    std::cout << ' ' << std::hex << std::uppercase << std::setw(2) << std::setfill('0')
                              << static_cast<unsigned>(p) << std::dec << std::setfill(' ');
                std::cout << '\n';
                ++frames;
            } else {
                std::cout << t << " crc error\n";
                ++errors;
            }
            st = State::Wait;
            break;
        }
    }
    if (st != State::Wait) {
        std::cout << "incomplete\n";
        ++errors;
    }
    std::cout << "frames " << frames << " errors " << errors << '\n';
}
```

```hint
Compute the CRC incrementally: start from `0xFFFF` with the `LEN` byte, then update it with each payload byte.
When the CRC bytes arrive, there's nothing left to compute.
```

```hint
A frame that is cut short (missing its CRC) isn't detected by the CRC check: without a gap the parser simply
takes the next frame's first bytes as the CRC. That's the case the timeout exists for, and a test checks it.
```

```stdin
max 8 timeout 5
0 13
1 37
2 AA
3 03
4 01
5 02
6 03
7 7E
8 2D
9 AA
10 00
11 E1
12 F0
13 AA
14 02
15 AA
16 55
17 5A
18 18
29 AA
30 01
51 42
52 46
53 B8
54 AA
55 20
56 00
57 AA
58 04
59 10
60 10
61 10
62 10
63 D1
64 8C
```

```expected
8 frame 01 02 03
12 frame (empty)
18 crc error
51 timeout
55 bad length 32
64 frame 10 10 10 10
frames 3 errors 3
```

```stdin
max 2 timeout 5
0 AA
5 01
10 AA
15 3A
20 9E
25 AA
26 00
27 E1
28 F0
29 AA
30 01
31 01
32 AA
33 02
34 07
35 08
36 BA
37 63
```

```expected
20 frame AA
28 frame (empty)
33 crc error
frames 2 errors 1
```

```stdin
max 3 timeout 2
0 AA
1 02
2 AA
3 55
4 5A
5 19
6 AA
7 04
8 AA
9 01
10 42
11 46
14 B8
15 AA
16 03
17 00
18 FF
19 7E
20 83
21 BA
22 AA
```

```expected hidden
5 frame AA 55
7 bad length 4
14 timeout
21 frame 00 FF 7E
incomplete
frames 2 errors 3
```
:::

Go deeper: [Framing and serialization](#/learn/rt-communication-protocols/framing-and-serialization),
[CRCs and checksums](#/learn/rt-communication-protocols/crcs-and-checksums) and
[Protocol state machines](#/learn/rt-communication-protocols/protocol-state-machines).
