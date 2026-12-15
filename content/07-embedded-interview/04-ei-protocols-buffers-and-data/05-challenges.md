---
title: "Protocols, Buffers and Data: Challenges"
summary: Interview-length protocol problems - a SLIP stream decoder with CRC-8 checks, a Modbus RTU server with CRC-16 and exception responses, an I2C bus decoder working from sampled SCL/SDA waveforms, and a CAN signal decoder handling byte order, sign extension and scaling.
---

These four problems are the kind you get as a take-home or as the long coding round at a company that ships
connected devices. Each combines framing, a checksum, byte order and a state machine. Read the spec twice; the
edge cases in the hidden tests are the ones real devices hit in the field.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    std::uint16_t crc = 0x8001;
    auto a = crc << 1;
    std::uint16_t b = crc << 1;
    std::cout << std::hex << a << ' ' << b << '\n';
}
```

- [ ] `2 2`
- [x] `10002 2`
- [ ] `10002 10002`
- [ ] `8001 2`

`crc` is promoted to `int`, so `a` is the `int` `0x10002`: the bit shifted out of the top is still there. Only
storing it back in a `std::uint16_t` drops it. A CRC loop that keeps its register in `auto` or `int` silently
grows extra bits; cast or mask after every shift.
:::

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    std::uint8_t counter = 254;                  // free-running ring counter
    for (int i = 0; i < 4; ++i) {
        std::cout << counter % 10 << ' ';        // slot in a 10-element ring
        ++counter;
    }
    std::cout << '\n';
}
```

- [ ] `4 5 6 7`
- [x] `4 5 0 1`
- [ ] `4 5 6 0`
- [ ] `254 255 0 1`

After 255 the counter wraps to 0, and the slot jumps from 5 back to 0 instead of continuing to 6. With a
non-power-of-two capacity, free-running counters corrupt the ring at every wrap.
:::

## Problems

:::exercise SLIP stream with CRC-8 {hard}
Decode a SLIP byte stream into frames, where the last byte of every frame is a CRC-8 of the bytes before it.

**Input:** the first line is `slip max M`. The rest is the received byte stream in hex, spread over any number
of lines.

**SLIP decoding:** `C0` (END) ends a frame. `DB` (ESC) followed by `DC` means a data byte `C0`, and followed by
`DD` means a data byte `DB`. Any other byte after `DB` is a **bad escape**: the frame is marked bad and that byte
is discarded, except that if it is `C0` it still ends the frame. All other bytes are data. If a frame would get
more than `M` decoded bytes (CRC included), it is marked **overflow** and further bytes are not stored.

**When a frame ends** (at `C0`):

- if it is marked bad, print `bad escape` (this takes precedence) or `overflow`;
- otherwise, if it has 0 decoded bytes, ignore it silently (back-to-back `C0`s are normal);
- otherwise, if it has fewer than 2 bytes, print `runt`;
- otherwise check the CRC: CRC-8 with polynomial `0x07`, initial value `0x00`, no reflection, no final XOR,
  over all bytes except the last, compared with the last byte. Print `frame P1 P2 ...` (the payload without the
  CRC, uppercase hex) or `crc error`.

If the stream ends in the middle of a frame (decoded bytes or a mark, or a pending escape), print `incomplete`.

**Output:** the lines above, then `frames F errors E` (everything except `frame` lines and ignored empty frames
is an error).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    int m;
    std::cin >> w >> w >> m;
    unsigned b;
    while (std::cin >> std::hex >> b) {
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

std::uint8_t crc8(const std::uint8_t* p, std::size_t n) {
    std::uint8_t crc = 0;
    for (std::size_t i = 0; i < n; ++i) {
        crc ^= p[i];
        for (int k = 0; k < 8; ++k)
            crc = (crc & 0x80) ? static_cast<std::uint8_t>((crc << 1) ^ 0x07) : static_cast<std::uint8_t>(crc << 1);
    }
    return crc;
}

int main() {
    std::string w;
    std::size_t maxLen;
    std::cin >> w >> w >> maxLen;
    std::vector<std::uint8_t> frame;
    bool esc = false, badEscape = false, overflow = false;
    long frames = 0, errors = 0;
    auto store = [&](std::uint8_t b) {
        if (frame.size() == maxLen) overflow = true;
        else frame.push_back(b);
    };
    auto finish = [&]() {
        if (badEscape || overflow) {
            std::cout << (badEscape ? "bad escape" : "overflow") << '\n';
            ++errors;
        } else if (frame.empty()) {
            // empty frame between ENDs: ignore
        } else if (frame.size() < 2) {
            std::cout << "runt\n";
            ++errors;
        } else if (crc8(frame.data(), frame.size() - 1) != frame.back()) {
            std::cout << "crc error\n";
            ++errors;
        } else {
            std::cout << "frame";
            for (std::size_t i = 0; i + 1 < frame.size(); ++i)
                std::cout << ' ' << std::hex << std::uppercase << std::setw(2) << std::setfill('0')
                          << static_cast<unsigned>(frame[i]) << std::dec << std::setfill(' ');
            std::cout << '\n';
            ++frames;
        }
        frame.clear();
        esc = badEscape = overflow = false;
    };
    unsigned v;
    while (std::cin >> std::hex >> v) {
        std::uint8_t b = static_cast<std::uint8_t>(v);
        if (esc) {
            esc = false;
            if (b == 0xDC) store(0xC0);
            else if (b == 0xDD) store(0xDB);
            else {
                badEscape = true;
                if (b == 0xC0) finish();
            }
            continue;
        }
        if (b == 0xC0) finish();
        else if (b == 0xDB) esc = true;
        else store(b);
    }
    if (!frame.empty() || esc || badEscape || overflow) {
        std::cout << "incomplete\n";
        ++errors;
    }
    std::cout << "frames " << frames << " errors " << errors << '\n';
}
```

```hint
Keep the state small: the decoded bytes so far, an "escape pending" flag, and two error marks. Decide what to
print only when `C0` arrives.
```

```hint
A frame needs at least one payload byte plus its CRC. A single decoded byte is a `runt`, even when it happens to
be a valid CRC of nothing.
```

```stdin
slip max 4
C0 01 02 03 48 C0 C0 DB DC DB DD 10
D0 C0 55 AD C0 05 C0 11 DB 12 13 C0 00 C0
```

```expected
frame 01 02 03
frame C0 DB 10
crc error
runt
bad escape
runt
frames 2 errors 4
```

```stdin
slip max 5
AA AA AA AA 69 C0 AA AA AA AA AA 47 C0 DB DD 0F C0 C0 C0 01 02 DB C0 7E 7D C0 09 08
```

```expected hidden
frame AA AA AA AA
overflow
frame DB
bad escape
frame 7E
incomplete
frames 3 errors 3
```

```stdin
slip max 3
DB
```

```expected hidden
incomplete
frames 0 errors 1
```
:::

:::exercise Modbus RTU server {hard}
Implement the request handling of a Modbus RTU slave with holding registers: CRC check, addressing, two
function codes, exception responses and broadcasts.

**Input:** the first line is `server A regs N`: the server's address (hex) and its number of 16-bit holding
registers (all start at 0). Each following line is one received request: `req B1 B2 ...` (hex bytes; framing
by line silence is already done).

**Frame format:** `ADDR FUNC DATA... CRC_LO CRC_HI`. The CRC is CRC-16/MODBUS (polynomial `0x8005` reflected,
i.e. shift right and XOR `0xA001`; initial value `0xFFFF`; no final XOR) over everything before it, sent **low
byte first**. 16-bit values inside the data are big-endian.

**Processing, in this order:**

1. Fewer than 4 bytes: `no response (malformed)`.
2. Wrong CRC: `no response (crc)`.
3. `ADDR` is neither `A` nor `00` (broadcast): `no response (other address)`.
4. Execute the function:
   - `03` read holding registers: data is `START_HI START_LO COUNT_HI COUNT_LO` (frame length exactly 8,
     else `no response (malformed)`). `COUNT` must be 1..125, else exception `03`. `START + COUNT` must be
     `<= N`, else exception `02`. Response: `ADDR 03 BYTECOUNT` then the registers, big-endian, then the CRC.
   - `06` write single register: data is `REG_HI REG_LO VAL_HI VAL_LO` (length exactly 8, else malformed).
     `REG` must be `< N`, else exception `02`. Write it; the response echoes the request frame exactly.
   - Any other function: exception `01`.
   - An exception response is `ADDR (FUNC | 80) CODE` plus the CRC.
5. If `ADDR` was `00`, the server executes writes but never responds: print `no response (broadcast)`.

**Output:** per request, `-> B1 B2 ...` (the full response, uppercase hex, CRC included) or the `no response`
line. At the end, every non-zero register as `reg I = 0xVVVV` (index in decimal, ascending).

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string w, line;
    unsigned addr, n;
    std::cin >> w >> std::hex >> addr >> std::dec >> w >> n;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
        std::cout << "no response (crc)\n";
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

using Bytes = std::vector<std::uint8_t>;

std::uint16_t crc_modbus(const Bytes& b, std::size_t n) {
    std::uint16_t crc = 0xFFFF;
    for (std::size_t i = 0; i < n; ++i) {
        crc ^= b[i];
        for (int k = 0; k < 8; ++k) crc = (crc & 1) ? static_cast<std::uint16_t>((crc >> 1) ^ 0xA001) : crc >> 1;
    }
    return crc;
}

void with_crc(Bytes& b) {
    std::uint16_t c = crc_modbus(b, b.size());
    b.push_back(c & 0xFF);
    b.push_back(c >> 8);
}

int main() {
    std::string w, line;
    unsigned addr, n;
    std::cin >> w >> std::hex >> addr >> std::dec >> w >> n;
    std::getline(std::cin, line);
    std::vector<std::uint16_t> regs(n, 0);
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        if (!(in >> w)) continue;
        Bytes f;
        unsigned v;
        while (in >> std::hex >> v) f.push_back(static_cast<std::uint8_t>(v));
        if (f.size() < 4) {
            std::cout << "no response (malformed)\n";
            continue;
        }
        std::uint16_t c = crc_modbus(f, f.size() - 2);
        if (f[f.size() - 2] != (c & 0xFF) || f[f.size() - 1] != (c >> 8)) {
            std::cout << "no response (crc)\n";
            continue;
        }
        if (f[0] != addr && f[0] != 0) {
            std::cout << "no response (other address)\n";
            continue;
        }
        std::uint8_t func = f[1];
        Bytes resp{f[0]};
        auto exception = [&](std::uint8_t code) {
            resp = {f[0], static_cast<std::uint8_t>(func | 0x80), code};
        };
        bool malformed = false;
        if (func == 0x03 || func == 0x06) {
            if (f.size() != 8) {
                malformed = true;
            } else {
                unsigned a = (f[2] << 8) | f[3], b = (f[4] << 8) | f[5];
                if (func == 0x03) {
                    if (b < 1 || b > 125) exception(0x03);
                    else if (a + b > n) exception(0x02);
                    else {
                        resp.push_back(0x03);
                        resp.push_back(static_cast<std::uint8_t>(2 * b));
                        for (unsigned i = a; i < a + b; ++i) {
                            resp.push_back(regs[i] >> 8);
                            resp.push_back(regs[i] & 0xFF);
                        }
                    }
                } else {
                    if (a >= n) exception(0x02);
                    else {
                        regs[a] = static_cast<std::uint16_t>(b);
                        resp = Bytes(f.begin(), f.end() - 2);
                    }
                }
            }
        } else {
            exception(0x01);
        }
        if (malformed) {
            std::cout << "no response (malformed)\n";
            continue;
        }
        if (f[0] == 0) {
            std::cout << "no response (broadcast)\n";
            continue;
        }
        with_crc(resp);
        std::cout << "->";
        for (auto b : resp)
            std::cout << ' ' << std::hex << std::uppercase << std::setw(2) << std::setfill('0')
                      << static_cast<unsigned>(b) << std::dec << std::setfill(' ');
        std::cout << '\n';
    }
    for (unsigned i = 0; i < n; ++i)
        if (regs[i])
            std::cout << "reg " << i << " = 0x" << std::hex << std::uppercase << std::setw(4) << std::setfill('0')
                      << regs[i] << std::dec << std::setfill(' ') << '\n';
}
```

```hint
Verify your CRC against the classic example from the Modbus specification: the request
`11 03 00 6B 00 03` is followed by the CRC bytes `76 87`.
```

```hint
Build every response without its CRC first, then append the CRC in one place, low byte first. Exception
responses go through the same path.
```

```stdin
server 11 regs 120
req 11 06 00 6B 12 34 F7 F1
req 11 06 00 6C AB CD F5 E2
req 11 03 00 6B 00 03 76 87
req 11 03 00 76 00 03 E6 81
req 11 05 00 01 FF 00 DF 6A
req 22 03 00 00 00 01 83 59
req 11 03 00 00 00 01 86 00
req 00 06 00 01 00 2A 58 04
req 11 03 00 00 00 02 C6 9B
req 11 03 00 00 00 00 47 5A
req 11 03 00 00 F5 18
req 11 03
```

```expected
-> 11 06 00 6B 12 34 F7 F1
-> 11 06 00 6C AB CD F5 E2
-> 11 03 06 12 34 AB CD 00 00 EF D8
-> 11 83 02 C1 34
-> 11 85 01 82 95
no response (other address)
no response (crc)
no response (broadcast)
-> 11 03 04 00 00 00 2A 6A 2D
-> 11 83 03 00 F4
no response (malformed)
no response (malformed)
reg 1 = 0x002A
reg 107 = 0x1234
reg 108 = 0xABCD
```

```stdin
server 01 regs 5
req 01 03 00 00 00 7E C5 EA
req 01 03 00 04 00 01 C5 CB
req 01 06 00 04 FF FF C9 BB
req 01 03 00 03 00 02 34 0B
req 01 06 00 05 00 01 58 0B
req 00 03 00 00 00 01 85 DB
req 00 2B 0E EE F4
req 01 2B 0E BF 34
req 01 83 02 C0 F1
```

```expected hidden
-> 01 83 03 01 31
-> 01 03 02 00 00 B8 44
-> 01 06 00 04 FF FF C9 BB
-> 01 03 04 00 00 FF FF FB 83
-> 01 86 02 C3 A1
no response (broadcast)
no response (broadcast)
-> 01 AB 01 9E F0
-> 01 83 01 80 F0
reg 4 = 0xFFFF
```

```stdin
server F7 regs 2
req F7 06 00 01 80 00 AD 5C
req F7 06 00 02 00 01 FD 5C
req F7 03 00 00 00 02 D0 9D
req F7 03 00 01 00 02 81 5D
req F7 03 00 01 00 01 00 9D 90
req 11 03 00 00 00 01 86 9A
```

```expected hidden
-> F7 06 00 01 80 00 AD 5C
-> F7 86 02 23 93
-> F7 03 04 00 00 80 00 0D FC
-> F7 83 02 20 C3
no response (malformed)
no response (other address)
reg 1 = 0x8000
```
:::

:::exercise I2C bus decoder {hard}
Decode I2C traffic from a logic analyzer capture: find START, repeated START and STOP conditions, sample bits on
the clock, and print the transactions.

**Input:** two lines, `scl SAMPLES` and `sda SAMPLES`: strings of `0`/`1` of equal length, one character per
sample.

**Decoding,** comparing each sample `i` with the previous sample `i - 1`:

1. If SCL rose (`0` then `1`), sample SDA at `i` as one bit (only while a transaction is open; otherwise ignore
   it).
2. Otherwise, if SCL was `1` in both samples and SDA fell: a START. If a transaction is already open, it's a
   repeated START: print `RESTART`; otherwise print `START`. Either way the next byte is an address byte.
3. Otherwise, if SCL was `1` in both samples and SDA rose: a STOP. Print `STOP` and close the transaction. (A
   STOP with no open transaction is ignored.)

The clock pulse that carries a repeated START or a STOP has a rising edge of its own, so at those conditions one
pending bit is normal: it is discarded silently. If **2 or more** bits of an unfinished byte are pending at a
repeated START or a STOP, print `error: incomplete byte` first. Either way the pending bits are discarded.

Bits come in groups of 9: 8 data bits MSB first, then the acknowledge bit (`0` = `ACK`, `1` = `NACK`). The
first byte after a START or RESTART is printed as `addr 0xAA R|W ACK|NACK` (`AA` = the top 7 bits, `R` when the
lowest bit is 1); the other bytes as `data 0xDD ACK|NACK`. Hex digits are uppercase.

**Output:** the lines above, then `transactions T bytes B` where `T` counts `STOP`s and `B` counts complete
9-bit groups (addresses and data).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w, scl, sda;
    std::cin >> w >> scl >> w >> sda;
    std::cout << "transactions 0 bytes 0\n";
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::string w, scl, sda;
    std::cin >> w >> scl >> w >> sda;
    bool open = false, expectAddr = false;
    int bits = 0;
    unsigned value = 0;
    long transactions = 0, bytes = 0;
    auto hex2 = [](unsigned v) {
        std::cout << "0x" << std::hex << std::uppercase << std::setw(2) << std::setfill('0') << v << std::dec
                  << std::setfill(' ');
    };
    for (std::size_t i = 1; i < scl.size(); ++i) {
        bool c0 = scl[i - 1] == '1', c1 = scl[i] == '1';
        bool d0 = sda[i - 1] == '1', d1 = sda[i] == '1';
        if (!c0 && c1) {
            if (!open) continue;
            if (bits < 8) value = (value << 1) | (d1 ? 1u : 0u);
            if (++bits == 9) {
                const char* ack = d1 ? "NACK" : "ACK";
                if (expectAddr) {
                    std::cout << "addr ";
                    hex2(value >> 1);
                    std::cout << ((value & 1) ? " R " : " W ") << ack << '\n';
                    expectAddr = false;
                } else {
                    std::cout << "data ";
                    hex2(value);
                    std::cout << ' ' << ack << '\n';
                }
                ++bytes;
                bits = 0;
                value = 0;
            }
        } else if (c0 && c1 && d0 && !d1) {
            if (open && bits >= 2) std::cout << "error: incomplete byte\n";
            std::cout << (open ? "RESTART" : "START") << '\n';
            open = true;
            expectAddr = true;
            bits = 0;
            value = 0;
        } else if (c0 && c1 && !d0 && d1) {
            if (!open) continue;
            if (bits >= 2) std::cout << "error: incomplete byte\n";
            std::cout << "STOP\n";
            ++transactions;
            open = false;
            bits = 0;
            value = 0;
        }
    }
    std::cout << "transactions " << transactions << " bytes " << bytes << '\n';
}
```

```hint
Look only at transitions between consecutive samples. SDA is allowed to change only while SCL is low, so any
SDA edge while SCL stays high is a START or a STOP.
```

```hint
Keep a bit counter from 0 to 9. The 9th bit isn't data: it's the acknowledge, and it completes the byte. The
condition's own clock edge is why exactly one leftover bit before a STOP is expected.
```

```stdin
scl 111001100110011001100110011001100110011001100110011001100110011001100110011001100110011001100110011001100110011001100110011001100110011001100110011001100110011001100110011001100110011001100111
sda 110011110000000011110000000000000000000000000000000000000000000000001111000011001111000000001111000000000000111100000000000000001111111100000000111100000000111100000000000000000000000011110011
```

```expected
START
addr 0x48 W ACK
data 0x01 ACK
RESTART
addr 0x48 R ACK
data 0x19 ACK
data 0x40 NACK
STOP
transactions 1 bytes 5
```

```stdin
scl 1101100110011011100110011001100110011001100110011001100111100110011001100110011001100110011001100110011001100111111
sda 1111110000111111001111000011110000000000000000000011110011000000000011111111111111110000000000001111111100000011111
```

```expected
START
addr 0x50 W NACK
STOP
START
addr 0x1E W ACK
error: incomplete byte
STOP
transactions 2 bytes 2
```

```stdin
scl 111001100110011001100110011001100110011001100110011001100110011001100110011001100110011001100110011001100110011001111001100110011001100110011001100110011001100110011001100110011001100110011001100110011001100110011001100110011001100111
sda 110011110000111100000000000000001111000011111111111111111111111111111111000000000000000000000000000000000000111100110000000000111100000000000000000000000000001111111111111111111111110000000011000000000011110000000000000000111111110011
```

```expected hidden
START
addr 0x50 R ACK
data 0xFF ACK
data 0x00 NACK
STOP
START
addr 0x10 W ACK
data 0x7E ACK
RESTART
addr 0x10 R NACK
STOP
transactions 2 bytes 6
```
:::

:::exercise CAN signal decoder {hard}
Extract signals from CAN frames the way a DBC-driven decoder does: bit positions, byte order, sign extension,
scaling, and frames that are too short.

**Input:** first, signal definitions: `signal NAME ORDER START LEN TYPE FACTOR OFFSET` where `ORDER` is `le` or
`be`, `0 <= START`, `1 <= LEN`, `START + LEN <= 64`, `TYPE` is `u` (unsigned) or `s` (two's complement signed),
and `FACTOR`, `OFFSET` are integers. Then frames: `frame DLC B0 B1 ... B(DLC-1)` with `0 <= DLC <= 8` and the
bytes in hex.

**Bit numbering:** missing bytes (index `>= DLC`) count as 0 when building the 64-bit value.

- `le`: `X = B0 | B1 << 8 | ... | B7 << 56`. Bit `k` of `X` lives in byte `k / 8`.
- `be`: `X = B0 << 56 | B1 << 48 | ... | B7`. Bit `k` of `X` lives in byte `7 - k / 8`.

The raw value is `(X >> START)` masked to `LEN` bits; for `s`, a raw value with its top bit (bit `LEN - 1`)
set is negative (subtract `2^LEN`). The physical value is `raw * FACTOR + OFFSET` (it fits in 64 bits).

A signal is `n/a` in a frame if any of the bytes holding its bits has an index `>= DLC`.

**Output:** per frame, numbered from 1: `frame K:` followed by ` NAME=VALUE` for every signal in definition
order (`NAME=n/a` when unavailable).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    int k = 0;
    while (std::cin >> kind) {
        std::string rest;
        std::getline(std::cin, rest);
        if (kind == "frame") std::cout << "frame " << ++k << ":\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Signal {
    std::string name, order, type;
    int start, len;
    long long factor, offset;
};

int main() {
    std::vector<Signal> sigs;
    std::string line;
    int frameNo = 0;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "signal") {
            Signal s;
            in >> s.name >> s.order >> s.start >> s.len >> s.type >> s.factor >> s.offset;
            sigs.push_back(s);
            continue;
        }
        int dlc;
        in >> dlc;
        std::uint8_t b[8] = {};
        for (int i = 0; i < dlc; ++i) {
            unsigned v;
            in >> std::hex >> v;
            b[i] = static_cast<std::uint8_t>(v);
        }
        std::uint64_t le = 0, be = 0;
        for (int i = 0; i < 8; ++i) {
            le |= std::uint64_t{b[i]} << (8 * i);
            be |= std::uint64_t{b[i]} << (8 * (7 - i));
        }
        std::cout << "frame " << ++frameNo << ':';
        for (const auto& s : sigs) {
            int first = s.start / 8, last = (s.start + s.len - 1) / 8;   // byte offsets within X
            int needByte = s.order == "le" ? last : 7 - first;             // highest byte index used
            std::cout << ' ' << s.name << '=';
            if (needByte >= dlc) {
                std::cout << "n/a";
                continue;
            }
            std::uint64_t x = s.order == "le" ? le : be;
            std::uint64_t mask = s.len == 64 ? ~std::uint64_t{0} : (std::uint64_t{1} << s.len) - 1;
            std::uint64_t raw = (x >> s.start) & mask;
            long long value;
            if (s.type == "s" && s.len < 64 && (raw >> (s.len - 1)) & 1) value = static_cast<long long>(raw) - (1LL << s.len);
            else value = static_cast<long long>(raw);
            std::cout << value * s.factor + s.offset;
        }
        std::cout << '\n';
    }
}
```

```hint
Build both 64-bit interpretations of the 8 bytes once per frame; then every signal is the same shift and mask,
only on a different `X`.
```

```hint
For `be`, the bits `START .. START+LEN-1` live in bytes `7 - (START+LEN-1)/8` up to `7 - START/8`; the
largest index, `7 - START/8`, is the one to compare with `DLC`.
```

```stdin
signal rpm le 0 16 u 1 0
signal temp le 16 8 s 1 -40
signal gear le 24 4 u 1 0
signal flags le 28 4 u 1 0
frame 4 E8 03 32 A3
frame 4 FF FF FF FF
frame 2 10 27
```

```expected
frame 1: rpm=1000 temp=10 gear=3 flags=10
frame 2: rpm=65535 temp=-41 gear=15 flags=15
frame 3: rpm=10000 temp=n/a gear=n/a flags=n/a
```

```stdin
signal speed be 48 16 u 10 0
signal torque be 32 12 s 1 0
signal status be 0 8 u 1 0
frame 8 01 F4 FF E0 00 00 00 07
frame 8 00 64 08 00 00 00 00 FF
frame 3 12 34 56
```

```expected
frame 1: speed=5000 torque=-32 status=7
frame 2: speed=1000 torque=-2048 status=255
frame 3: speed=46600 torque=n/a status=n/a
```

```stdin
signal neg le 0 64 s 1 0
signal bit le 63 1 s 1 0
signal mid be 20 9 s 2 -1
signal zero le 8 8 u 5 5
frame 8 FF FF FF FF FF FF FF FF
frame 8 00 00 00 00 00 10 00 00
frame 0
frame 1 AA
```

```expected hidden
frame 1: neg=-1 bit=-1 mid=-3 zero=1280
frame 2: neg=17592186044416 bit=0 mid=1 zero=5
frame 3: neg=n/a bit=n/a mid=n/a zero=n/a
frame 4: neg=n/a bit=n/a mid=n/a zero=n/a
```
:::
