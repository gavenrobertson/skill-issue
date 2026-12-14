---
title: "Communication Protocols: Challenges"
summary: Hard problems - a Modbus RTU server with silence-based framing and exceptions, a bit-exact CAN frame encoder and decoder with CRC-15 and stuffing, an SPI decoder for logic-analyzer samples in all four modes, and a COBS telemetry link with CRC-32 and sequence-gap detection.
---

Each problem is a complete protocol component of the kind you would find in production firmware or in a
protocol analyzer. The specs are long because protocols are: implement them field by field, and test the error
paths as carefully as the happy path.

## Warm-up: predict the output

:::quiz
This runs on x86-64 (little-endian). What does it print?

```cpp
#include <cstdint>
#include <cstdio>
#include <cstring>
int main() {
    std::uint32_t v = 0x11223344;
    unsigned char b[4];
    std::memcpy(b, &v, 4);
    std::printf("%02X %02X %02X %02X\n", b[0], b[1], b[2], b[3]);
}
```

- [ ] `11 22 33 44`
- [x] `44 33 22 11`
- [ ] `22 11 44 33`
- [ ] It depends on the compiler's optimization level

`memcpy` copies the object representation, which on a little-endian machine stores the least significant byte
first. That is exactly why wire formats should be written with shifts instead.
:::

:::quiz
Using the standard CRC-32 (init `0xFFFFFFFF`, reflected, xorout `0xFFFFFFFF`), what is the CRC of an empty
message?

- [x] `0x00000000`
- [ ] `0xFFFFFFFF`
- [ ] `0xCBF43926`
- [ ] Undefined

With no input the register stays at the initial `0xFFFFFFFF`, and the final XOR with `0xFFFFFFFF` turns it into 0.
:::

## Problems

:::exercise Modbus RTU server {hard}
Implement a Modbus RTU server (slave): frame the incoming bytes by silence, validate them, execute functions
`0x03`, `0x06` and `0x10` on a register bank, and produce replies and exceptions.

**Input:**

- `server ADDR registers N`: this server's address and `N` holding registers (0 to `N-1`), all initially 0.
- optional `init REG VALUE` lines.
- lines `T HEX`: the bytes of `HEX` arrive at times `T, T+1, T+2, ...` (one character time each). Lines are in
  time order and never overlap.

**Framing:** for consecutive bytes arriving at `p` and `n`, let `d = n - p`. If `d >= 5` (a silence of at least
3.5 character times) the frame ended at `p`. If `d` is 3 or 4 (silence over 1.5 but under 3.5 character times),
the current frame is **broken**. The last frame ends at the end of input.

**Processing a frame** that ended at time `T` (its last byte), in this order:

1. broken: print `T dropped (gap)`;
2. fewer than 4 bytes: `T dropped (short)`;
3. CRC-16/MODBUS mismatch (CRC low byte first): `T dropped (crc)`;
4. address is neither `ADDR` nor 0: print nothing;
5. execute: function `0x03` (data: start, quantity), `0x06` (register, value), `0x10` (start, quantity, byte
   count, values), all 16-bit big-endian. Checks, in order:
   - unknown function: exception `01`;
   - wrong data length for the function (`0x03`/`0x06`: exactly 4 data bytes; `0x10`: at least 5, and
     `byte count == 2 * quantity == remaining bytes`), or quantity out of range (`0x03`: 1..125, `0x10`:
     1..123): exception `03`;
   - any register outside `0..N-1`: exception `02`.
   On success `0x03` replies `ADDR 03 BYTECOUNT VALUES...`, `0x06` echoes the request, `0x10` replies
   `ADDR 10 START QUANTITY`.
6. Broadcast (address 0): execute writes but never reply; print `T broadcast` if it succeeded, and nothing if
   it failed or was a read.

A reply prints `T reply HEX` (uppercase hex pairs, no spaces, CRC appended low byte first); an exception reply is
`ADDR (FUNCTION|0x80) CODE CRC`.

**Output:** the lines above, then `registers` followed by the first `min(N, 8)` register values in decimal.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    int addr, n;
    std::cin >> w >> addr >> w >> n;
    std::cout << "registers\n";
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

using Bytes = std::vector<std::uint8_t>;

std::uint16_t crcModbus(const Bytes& d, std::size_t n) {
    std::uint16_t crc = 0xFFFF;
    for (std::size_t k = 0; k < n; ++k) {
        crc ^= d[k];
        for (int i = 0; i < 8; ++i) crc = (crc & 1) ? static_cast<std::uint16_t>((crc >> 1) ^ 0xA001) : static_cast<std::uint16_t>(crc >> 1);
    }
    return crc;
}

int main() {
    std::string w;
    int addr;
    long n;
    std::cin >> w >> addr >> w >> n;
    std::vector<long> regs(n, 0);
    struct Byte { long t; std::uint8_t v; };
    std::vector<Byte> stream;
    std::string first;
    while (std::cin >> first) {
        if (first == "init") {
            long r, v;
            std::cin >> r >> v;
            regs[r] = v;
            continue;
        }
        long t = std::stol(first);
        std::string hex;
        std::cin >> hex;
        for (std::size_t i = 0; i + 1 < hex.size(); i += 2)
            stream.push_back({t + static_cast<long>(i / 2), static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16))});
    }
    auto reply = [&](long t, Bytes r) {
        std::uint16_t c = crcModbus(r, r.size());
        r.push_back(static_cast<std::uint8_t>(c & 0xFF));
        r.push_back(static_cast<std::uint8_t>(c >> 8));
        std::cout << t << " reply ";
        for (auto b : r) std::printf("%02X", b);
        std::fflush(stdout);
        std::cout << '\n';
    };
    auto handle = [&](long t, const Bytes& f, bool broken) {
        if (broken) { std::cout << t << " dropped (gap)\n"; return; }
        if (f.size() < 4) { std::cout << t << " dropped (short)\n"; return; }
        std::uint16_t c = crcModbus(f, f.size() - 2);
        if (f[f.size() - 2] != (c & 0xFF) || f.back() != (c >> 8)) { std::cout << t << " dropped (crc)\n"; return; }
        int a = f[0], fn = f[1];
        if (a != addr && a != 0) return;
        Bytes data(f.begin() + 2, f.end() - 2);
        auto u16 = [&](std::size_t i) { return long(data[i]) << 8 | data[i + 1]; };
        int exc = 0;
        Bytes ok{static_cast<std::uint8_t>(a), static_cast<std::uint8_t>(fn)};
        if (fn == 0x03) {
            if (data.size() != 4 || u16(2) < 1 || u16(2) > 125) exc = 3;
            else if (u16(0) + u16(2) > n) exc = 2;
            else {
                ok.push_back(static_cast<std::uint8_t>(2 * u16(2)));
                for (long r = u16(0); r < u16(0) + u16(2); ++r) {
                    ok.push_back(static_cast<std::uint8_t>(regs[r] >> 8));
                    ok.push_back(static_cast<std::uint8_t>(regs[r] & 0xFF));
                }
            }
        } else if (fn == 0x06) {
            if (data.size() != 4) exc = 3;
            else if (u16(0) >= n) exc = 2;
            else {
                regs[u16(0)] = u16(2);
                ok.insert(ok.end(), data.begin(), data.end());
            }
        } else if (fn == 0x10) {
            if (data.size() < 5) exc = 3;
            else {
                long start = u16(0), qty = u16(2), count = data[4];
                if (qty < 1 || qty > 123 || count != 2 * qty || static_cast<long>(data.size()) - 5 != count) exc = 3;
                else if (start + qty > n) exc = 2;
                else {
                    for (long i = 0; i < qty; ++i) regs[start + i] = long(data[5 + 2 * i]) << 8 | data[6 + 2 * i];
                    ok.insert(ok.end(), data.begin(), data.begin() + 4);
                }
            }
        } else {
            exc = 1;
        }
        if (a == 0) {
            if (exc == 0 && fn != 0x03) std::cout << t << " broadcast\n";
            return;
        }
        if (exc) reply(t, {static_cast<std::uint8_t>(a), static_cast<std::uint8_t>(fn | 0x80), static_cast<std::uint8_t>(exc)});
        else reply(t, ok);
    };
    Bytes frame;
    bool broken = false;
    for (std::size_t i = 0; i < stream.size(); ++i) {
        if (i > 0) {
            long d = stream[i].t - stream[i - 1].t;
            if (d >= 5) {
                handle(stream[i - 1].t, frame, broken);
                frame.clear();
                broken = false;
            } else if (d >= 3) {
                broken = true;
            }
        }
        frame.push_back(stream[i].v);
    }
    if (!stream.empty()) handle(stream.back().t, frame, broken);
    std::cout << "registers";
    for (long i = 0; i < std::min(n, 8L); ++i) std::cout << ' ' << regs[i];
    std::cout << '\n';
}
```

```hint
First turn the input into a list of (time, byte) pairs, then split it into frames using the gap rules. Only
then validate and execute each frame; keeping framing and execution separate makes both easy to test.
```

```hint
Remember the order of checks for exceptions: unknown function first, then malformed data or quantity (03), then
addresses (02). A real server must answer a malformed request with an exception, not silence.
```

```stdin
server 17 registers 10
init 2 500
0 110300000003075B
20 1106000100039B9A
40 1106000100039A9B
60 110300000003075B
80 050300000001858E
100 110300
105 000001869A
```

```expected
7 reply 1103060000000001F4ECA2
27 dropped (crc)
47 reply 1106000100039A9B
67 reply 1103060000000301F41CA2
109 dropped (gap)
registers 0 3 500 0 0 0 0 0
```

```stdin
server 1 registers 4
0 01030000000AC5CD
20 01050000FF008C3A
40 01100001000204000700088264
60 000600000063C832
80 01030000000045CA
100 0103
120 0110000000010400010002239D
140 0103000000044409
```

```expected
7 reply 018302C0F1
27 reply 0185018350
52 reply 0110000100021008
67 broadcast
87 reply 0183030131
101 dropped (short)
132 reply 0190030C01
147 reply 0103080063000700080000F2D3
registers 99 7 8 0
```

```stdin
server 5 registers 3
0 00030000000185DB
20 050600030001B98E
40 051000000000004C90
60 050600010002098EFC
80 0506
85 00000001498E
100 05060002123424F9
112 050300000003044F
```

```expected hidden
27 reply 0586028260
48 reply 0590034DC0
68 reply 05860343A0
90 dropped (gap)
107 reply 05060002123424F9
119 reply 0503060000000012341EC2
registers 0 0 4660
```
:::

:::exercise CAN frame encoder and decoder {hard}
Build the exact bit sequence of a classic CAN data frame with a standard identifier, including CRC-15 and bit
stuffing, and decode such bit sequences back with full error checking.

**Frame (unstuffed):** SOF `0`, 11 ID bits (MSB first), RTR `0`, IDE `0`, r0 `0`, DLC (4 bits, MSB first), the data
bytes (each MSB first), then the 15-bit CRC (MSB first). That part is **stuffed** (rule: after 5 equal bits,
insert the complement, which counts toward the next run). Then, unstuffed: CRC delimiter `1`, ACK slot, ACK
delimiter `1`, and 7 EOF bits `1`.

**CRC-15:** register starts at 0; for each bit `b` of the unstuffed sequence from SOF through the last data bit:
`next = b XOR bit14(crc)`; `crc = (crc << 1) & 0x7FFF`; if `next` then `crc ^= 0x4599`.

**Input:** lines of two kinds:

- `encode ID DATA`: `ID` in hex (`0x000`-`0x7FF`), `DATA` hex pairs (`-` for none, at most 8 bytes). The ACK slot
  is `1` (as transmitted). Print `BITS (N bits, S stuff)`.
- `decode BITS`: a received frame. Destuff while parsing the fields up to the end of the CRC (the DLC tells how
  many data bytes follow; a DLC above 8 means 8 bytes). Then read the tail without destuffing. Report the first
  error found:
  - `stuff error` (6 equal bits in the stuffed region),
  - `truncated` (input ends early),
  - `form error` (SOF, CRC delimiter, ACK delimiter or any EOF bit has the wrong value, or RTR/IDE/r0 are not 0),
  - `crc error`,
  - otherwise `ID 0xIII DLC D DATA HEX ack|noack` (`HEX` uppercase pairs or `-`; `ack` if the ACK slot is `0`,
  i.e. some receiver acknowledged).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string op, a;
    while (std::cin >> op >> a) {
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

void appendBits(std::string& s, unsigned v, int n) {
    for (int i = n - 1; i >= 0; --i) s += ((v >> i) & 1) ? '1' : '0';
}

unsigned crc15(const std::string& bits) {
    unsigned crc = 0;
    for (char c : bits) {
        unsigned next = unsigned(c - '0') ^ ((crc >> 14) & 1);
        crc = (crc << 1) & 0x7FFF;
        if (next) crc ^= 0x4599;
    }
    return crc;
}

struct Destuffer {
    const std::string& in;
    std::size_t pos = 0;
    int run = 0;
    char last = 0;
    std::string error;
    int read() {                                    // next destuffed bit, or -1 on error
        if (run == 5) {
            if (pos >= in.size()) { error = "truncated"; return -1; }
            char b = in[pos++];
            if (b == last) { error = "stuff error"; return -1; }
            last = b;
            run = 1;
        }
        if (pos >= in.size()) { error = "truncated"; return -1; }
        char b = in[pos++];
        run = b == last ? run + 1 : 1;
        last = b;
        return b - '0';
    }
    long field(int n, std::string& raw) {
        long v = 0;
        for (int i = 0; i < n; ++i) {
            int b = read();
            if (b < 0) return -1;
            raw += char('0' + b);
            v = v << 1 | b;
        }
        return v;
    }
};

int main() {
    std::string op, a;
    while (std::cin >> op >> a) {
        if (op == "encode") {
            std::string data;
            std::cin >> data;
            unsigned id = std::stoul(a, nullptr, 16);
            std::vector<unsigned> bytes;
            if (data != "-")
                for (std::size_t i = 0; i + 1 < data.size(); i += 2) bytes.push_back(std::stoul(data.substr(i, 2), nullptr, 16));
            std::string raw = "0";
            appendBits(raw, id, 11);
            raw += "000";
            appendBits(raw, static_cast<unsigned>(bytes.size()), 4);
            for (unsigned b : bytes) appendBits(raw, b, 8);
            appendBits(raw, crc15(raw), 15);
            std::string out;
            int run = 0, stuff = 0;
            char last = 0;
            for (char b : raw) {
                out += b;
                run = b == last ? run + 1 : 1;
                last = b;
                if (run == 5) {
                    char s = b == '0' ? '1' : '0';
                    out += s;
                    ++stuff;
                    last = s;
                    run = 1;
                }
            }
            out += "1111111111";            // CRC delimiter, ACK slot (recessive), ACK delimiter, EOF x7
            std::cout << out << " (" << out.size() << " bits, " << stuff << " stuff)\n";
            continue;
        }
        Destuffer d{a, 0, 0, 0, {}};
        std::string raw;
        std::string error;
        long sof = d.field(1, raw), id = -1, ctrl = -1, dlc = -1, crc = -1;
        if (sof >= 0) id = d.field(11, raw);
        if (id >= 0) ctrl = d.field(3, raw);
        if (ctrl >= 0) dlc = d.field(4, raw);
        std::string hex;
        int nbytes = dlc > 8 ? 8 : static_cast<int>(dlc);
        for (int i = 0; dlc >= 0 && i < nbytes && d.error.empty(); ++i) {
            long b = d.field(8, raw);
            if (b < 0) break;
            static const char* digits = "0123456789ABCDEF";
            hex += digits[(b >> 4) & 15];
            hex += digits[b & 15];
        }
        std::string crcRaw;
        if (d.error.empty()) crc = d.field(15, crcRaw);
        if (!d.error.empty()) { std::cout << d.error << '\n'; continue; }
        std::string tail = a.substr(d.pos);
        if (tail.size() < 10) { std::cout << "truncated\n"; continue; }
        bool form = sof == 0 && ctrl == 0 && tail[0] == '1' && tail[2] == '1' && tail.substr(3, 7) == "1111111";
        if (!form) { std::cout << "form error\n"; continue; }
        if (static_cast<long>(crc15(raw)) != crc) { std::cout << "crc error\n"; continue; }
        std::printf("ID 0x%03lX DLC %ld DATA %s %s\n", id, dlc, hex.empty() ? "-" : hex.c_str(), tail[1] == '0' ? "ack" : "noack");
        std::fflush(stdout);
    }
}
```

```hint
Write the encoder first and use its output to test the decoder. The decoder is easiest with a "destuffer" object
that returns one destuffed bit at a time and remembers the run length, so field parsing never sees stuff bits.
```

```hint
The CRC is computed over the **unstuffed** bits from SOF through the data, and the received CRC field must be
destuffed too; only the 10 tail bits are read raw.
```

```stdin
encode 0x123 1122
encode 0x000 -
encode 0x7FF FF
```

```expected
00010010001100000110000100010010001000001100101101111111111111 (62 bits, 2 stuff)
00000100000100000100000100000100000100001111111111 (50 bits, 6 stuff)
011111011111010000010111110111110111010000101011111111111 (57 bits, 5 stuff)
```

```stdin
decode 00010010001100000110000100010010001000001100101101111011111111
decode 00000100000100000100000100000100000100001111111111
decode 00010010001100000110000100010011001000001100101101111111111111
```

```expected
ID 0x123 DLC 2 DATA 1122 ack
ID 0x000 DLC 0 DATA - noack
crc error
```

```stdin
decode 011111011111010000010111110111110111010000101011011111111
decode 00010010001100000110000100010010001000001100101101111111
decode 00010010001100000110000100010010001000001100101101111111111110
decode 0000000
decode 00010010001101000110000100010010001000001100101101111111111111
```

```expected hidden
ID 0x7FF DLC 1 DATA FF ack
truncated
form error
stuff error
stuff error
```
:::

:::exercise SPI logic-analyzer decoder {hard}
Decode SPI transactions from logic-analyzer samples, for any of the four SPI modes.

**Input:** the first line is `spi mode M order msb|lsb` (`M` = 0 to 3). Each following line is one sample: a
4-character string of `0`/`1` for `CS SCLK MOSI MISO` (CS active low). Samples are taken much faster than the
clock, so every clock edge shows up as a change of `SCLK` between consecutive samples.

**Decoder:**

- A **transaction** runs from a sample where CS goes `1 -> 0` (the first sample counts if it has CS = 0) to the
  sample where CS goes `0 -> 1` (or the end of input).
- When a transaction starts, if `SCLK` is not at the idle level for the mode (`CPOL`), print
  `warning: clock not idle at CS assert`.
- During a transaction, on each **sampling edge** read MOSI and MISO from the sample **after** the edge (the
  sample where SCLK has its new value). The sampling edge is rising for modes 0 and 3, falling for modes 1
  and 2.
- Every 8 bits form a byte (`msb`: first bit is the most significant; `lsb`: first bit is the least
  significant).
- When the transaction ends, print `MOSI: HH HH ...` and `MISO: HH HH ...` (uppercase; `-` if no complete
  byte), then `incomplete byte (K bits)` if bits are left over.

**Output:** the lines above, then `transactions N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w, order;
    int mode;
    std::cin >> w >> w >> mode >> w >> order;
    std::cout << "transactions 0\n";
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string w, order;
    int mode;
    std::cin >> w >> w >> mode >> w >> order;
    const int cpol = mode >= 2 ? 1 : 0;
    const int sampleLevel = (mode == 0 || mode == 3) ? 1 : 0;    // SCLK level after a sampling edge
    const bool msb = order == "msb";
    std::vector<std::string> samples;
    for (std::string s; std::cin >> s;) samples.push_back(s);

    bool active = false;
    int prevClk = -1, transactions = 0, nbits = 0;
    unsigned curMosi = 0, curMiso = 0;
    std::vector<unsigned> mosi, miso;
    auto printBytes = [](const char* label, const std::vector<unsigned>& v) {
        std::printf("%s:", label);
        if (v.empty()) std::printf(" -");
        for (unsigned b : v) std::printf(" %02X", b);
        std::printf("\n");
    };
    auto finish = [&] {
        printBytes("MOSI", mosi);
        printBytes("MISO", miso);
        if (nbits) std::printf("incomplete byte (%d bits)\n", nbits);
        ++transactions;
        mosi.clear();
        miso.clear();
        nbits = 0;
        curMosi = curMiso = 0;
    };
    int prevCs = 1;
    for (const std::string& s : samples) {
        int cs = s[0] - '0', clk = s[1] - '0', mo = s[2] - '0', mi = s[3] - '0';
        if (!active && cs == 0 && prevCs == 1) {
            active = true;
            if (clk != cpol) std::printf("warning: clock not idle at CS assert\n");
        } else if (active && cs == 1) {
            finish();
            active = false;
        } else if (active && prevClk >= 0 && clk != prevClk && clk == sampleLevel) {
            if (msb) {
                curMosi = (curMosi << 1) | unsigned(mo);
                curMiso = (curMiso << 1) | unsigned(mi);
            } else {
                curMosi |= unsigned(mo) << nbits;
                curMiso |= unsigned(mi) << nbits;
            }
            if (++nbits == 8) {
                mosi.push_back(curMosi);
                miso.push_back(curMiso);
                curMosi = curMiso = 0;
                nbits = 0;
            }
        }
        prevClk = clk;
        prevCs = cs;
    }
    if (active) finish();
    std::printf("transactions %d\n", transactions);
}
```

```hint
Keep the previous sample's SCLK; an edge is a change between two consecutive samples. Whether it is a sampling
edge depends only on the **new** level: 1 for modes 0 and 3, 0 for modes 1 and 2.
```

```hint
Generate your own test traces: for mode 0, each bit is two samples, one with SCLK low (data set up) and one
with SCLK high (data sampled).
```

```stdin
spi mode 0 order msb
1000
0000
0011
0111
0001
0101
0001
0101
0011
0111
0011
0111
0011
0111
0011
0111
0011
0111
0001
0101
0001
0101
0001
0101
0000
0100
0001
0101
0001
0101
0001
0101
0001
0101
0000
0100
0001
0101
0000
0100
0000
0100
0000
0100
0000
0100
0000
0100
0000
0100
0000
1000
```

```expected
MOSI: 9F 00 00
MISO: FF EF 40
transactions 1
```

```stdin
spi mode 3 order lsb
1100
0000
0010
0110
0000
0100
0011
0111
0001
0101
0001
0101
0011
0111
0000
0100
0010
0110
0010
0110
0011
0111
0001
0101
0100
1100
0000
0100
1100
```

```expected
warning: clock not idle at CS assert
MOSI: A5
MISO: 3C
incomplete byte (3 bits)
warning: clock not idle at CS assert
MOSI: -
MISO: -
incomplete byte (1 bits)
transactions 2
```

```stdin
spi mode 1 order msb
1000
0000
0100
0000
0101
0001
0100
0000
0101
0001
0100
0000
0101
0001
0100
0000
0111
0011
0111
0011
0100
0000
0101
0001
0100
0000
0101
0001
0100
0000
0101
0001
0100
0000
0000
1000
0000
0110
0010
0110
0010
0100
0000
0100
0000
0101
0001
0101
0001
0111
0011
0111
0011
0000
1000
```

```expected hidden
MOSI: 01 80
MISO: 55 AA
MOSI: C3
MISO: 0F
transactions 2
```
:::

:::exercise COBS telemetry link {hard}
Decode a stream of COBS-framed telemetry records protected by CRC-32, and track sequence numbers across loss and
wraparound.

**Stream:** hex pairs (uppercase, possibly split across lines and with spaces between groups; ignore whitespace).
Frames are COBS-encoded and each is terminated by `00`. Bytes after the last `00` are an unfinished frame: report
`unterminated (N bytes)` at the end if `N > 0`. Empty frames (two `00` in a row) are skipped silently.

**Record (after COBS decoding):** `seq` u16 little-endian, `type` u8, payload, then CRC-32 (standard, as in the
CRCs lesson) of `seq`, `type` and payload, little-endian.

**For each frame, in order, print one line starting with `#K ` (K counts frames from 1, including bad ones):**

- COBS decoding fails (a code byte promising more bytes than remain): `#K cobs error`;
- fewer than 7 bytes: `#K short`;
- CRC mismatch: `#K crc error`;
- otherwise check the sequence number (from the second valid record on) against `expected = last + 1` mod
  65536, with `gap = (seq - expected) mod 65536`: if `gap == 0` nothing; if `gap < 32768` add ` (lost N)` with
  `N = gap`; otherwise add ` (out of order)` and do **not** update `last`. Print the record:
  - type 1: `#K seq S temp T.TT` (payload: i16 LE hundredths of a degree, formatted like the serializer
    exercise: `-0.07`, `21.50`);
  - type 2: `#K seq S text "TEXT"` (payload: ASCII);
  - any other type: `#K seq S type T (N bytes)`.

**Output:** those lines, then the `unterminated` line if needed, then `valid V errors E lost L`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string hex, chunk;
    while (std::cin >> chunk) hex += chunk;
    std::cout << "valid 0 errors 0 lost 0\n";
}
```

```cpp solution
#include <array>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <optional>
#include <string>
#include <vector>

using Bytes = std::vector<std::uint8_t>;

std::uint32_t crc32(const Bytes& d, std::size_t n) {
    static const auto table = [] {
        std::array<std::uint32_t, 256> t{};
        for (std::uint32_t i = 0; i < 256; ++i) {
            std::uint32_t c = i;
            for (int b = 0; b < 8; ++b) c = (c & 1) ? (c >> 1) ^ 0xEDB88320u : c >> 1;
            t[i] = c;
        }
        return t;
    }();
    std::uint32_t crc = 0xFFFFFFFFu;
    for (std::size_t i = 0; i < n; ++i) crc = (crc >> 8) ^ table[(crc ^ d[i]) & 0xFF];
    return crc ^ 0xFFFFFFFFu;
}

std::optional<Bytes> cobsDecode(const Bytes& in) {
    Bytes out;
    std::size_t i = 0;
    while (i < in.size()) {
        std::uint8_t code = in[i++];
        for (int k = 1; k < code; ++k) {
            if (i >= in.size()) return std::nullopt;
            out.push_back(in[i++]);
        }
        if (code != 0xFF && i < in.size()) out.push_back(0);
    }
    return out;
}

int main() {
    std::string hex, chunk;
    while (std::cin >> chunk) hex += chunk;
    Bytes stream;
    for (std::size_t i = 0; i + 1 < hex.size(); i += 2) stream.push_back(static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16)));

    long frameNo = 0, valid = 0, errors = 0, lost = 0;
    bool haveLast = false;
    std::uint16_t last = 0;
    Bytes cur;
    for (std::uint8_t b : stream) {
        if (b != 0) { cur.push_back(b); continue; }
        if (cur.empty()) continue;
        ++frameNo;
        auto rec = cobsDecode(cur);
        cur.clear();
        if (!rec) { std::printf("#%ld cobs error\n", frameNo); ++errors; continue; }
        const Bytes& r = *rec;
        if (r.size() < 7) { std::printf("#%ld short\n", frameNo); ++errors; continue; }
        std::size_t n = r.size() - 4;
        std::uint32_t want = std::uint32_t{r[n]} | std::uint32_t{r[n + 1]} << 8 | std::uint32_t{r[n + 2]} << 16 | std::uint32_t{r[n + 3]} << 24;
        if (crc32(r, n) != want) { std::printf("#%ld crc error\n", frameNo); ++errors; continue; }
        ++valid;
        auto seq = static_cast<std::uint16_t>(r[0] | r[1] << 8);
        std::string note;
        if (!haveLast) {
            haveLast = true;
            last = seq;
        } else {
            auto gap = static_cast<std::uint16_t>(seq - static_cast<std::uint16_t>(last + 1));
            if (gap == 0) last = seq;
            else if (gap < 32768) { note = " (lost " + std::to_string(gap) + ")"; lost += gap; last = seq; }
            else note = " (out of order)";
        }
        int type = r[2];
        Bytes payload(r.begin() + 3, r.begin() + static_cast<long>(n));
        std::printf("#%ld seq %u", frameNo, static_cast<unsigned>(seq));
        if (type == 1 && payload.size() == 2) {
            int t = static_cast<std::int16_t>(static_cast<std::uint16_t>(payload[0] | payload[1] << 8));
            int whole = t / 100, frac = t % 100;
            std::printf(" temp %s%d.%02d", (t < 0 && whole == 0) ? "-" : "", whole, frac < 0 ? -frac : frac);
        } else if (type == 2) {
            std::printf(" text \"%s\"", std::string(payload.begin(), payload.end()).c_str());
        } else {
            std::printf(" type %d (%zu bytes)", type, payload.size());
        }
        std::printf("%s\n", note.c_str());
    }
    if (!cur.empty()) std::printf("unterminated (%zu bytes)\n", cur.size());
    std::printf("valid %ld errors %ld lost %ld\n", valid, errors, lost);
}
```

```hint
Split the stream at `00` bytes first, then COBS-decode each piece, then validate the record. Three small
functions, three separate kinds of error.
```

```hint
Sequence arithmetic is the wraparound lesson again: compute the gap in `std::uint16_t` so that 65535 followed by
0 is a gap of 0, and a "gap" of 65535 means the record is one step **older** than expected.
```

```stdin
026408016608B4082E9600 026508024F4B9C109B0200 02680801F9FFDF14DE8600 0269090262616452D75A4900 02670A026C617465FC3ED3E700 0269080106FF1DC09A2800 0311
```

```expected
#1 seq 100 temp 21.50
#2 seq 101 text "OK"
#3 seq 104 temp -0.07 (lost 2)
#4 crc error
#5 seq 103 text "late" (out of order)
#6 seq 105 temp -2.50
unterminated (2 bytes)
valid 5 errors 1 lost 2
```

```stdin
00 0000 02070402BBAE021400 02070902647570E3C65D4B00
```

```expected
#1 seq 7 text ""
#2 seq 7 text "dup" (out of order)
valid 2 errors 0 lost 0
```

```stdin
09FEFF026129B9E6F100 09FFFF0262F68F53D000 00 01010702637C8DC9C700 020203090106023944CE6E00 0401020300 05112200 020302010105FAE7408000
```

```expected hidden
#1 seq 65534 text "a"
#2 seq 65535 text "b"
#3 seq 0 text "c"
#4 seq 2 type 9 (3 bytes) (lost 1)
#5 short
#6 cobs error
#7 seq 3 temp 0.00
valid 5 errors 2 lost 1
```
:::
