---
title: Protocol State Machines and Modbus RTU
summary: Parsing a byte stream with an explicit state machine, inter-byte timeouts, resynchronization after errors without losing good frames, and the Modbus RTU frame format, function codes, exceptions and CRC.
---

The previous lessons gave us frames, CRCs and serialization. This lesson puts them together in the component
that every embedded device with a serial link has: a **receiver state machine** that turns a stream of bytes,
which may contain noise, partial frames and gaps, into validated messages.

## The receiver as a state machine

For a typical length-prefixed frame `SOF LEN PAYLOAD CRC`, the receiver is in one of a few states:

```text
          SOF                 1..MAX            LEN bytes
 HUNT ───────────► LEN ───────────────► PAYLOAD ──────────► CRC ──► (check)
   ▲                 │ bad length                              │
   └─────────────────┴──────────── resync ◄────────────────────┘ crc error / timeout
```

It is driven **one byte at a time**, from the UART ISR's ring buffer or a DMA callback, and never blocks. Three
rules make it robust:

1. **Bound everything.** Reject a length above the maximum before collecting a single payload byte, so a
   corrupted length cannot make you wait for 60,000 bytes or overflow a buffer.
2. **Inter-byte timeout.** If the sender died mid-frame, the receiver must not stay in `PAYLOAD` forever.
   When the gap between two bytes of one frame exceeds a limit, discard the partial frame and go back to
   `HUNT`. Time comes from the tick (or the UART's receiver-timeout hardware), never from a blocking wait.
3. **Resynchronize smartly.** When a frame fails (bad CRC), the `SOF` you locked onto may have been a data byte
   that happened to equal `SOF`, and the **real** frame start may be inside the bytes you just consumed. Do not
   throw them away: rescan the bytes **after** the false `SOF` for the next candidate.

The third rule is the one people skip, and it is why some devices lose two or three good frames after a single
glitch.

## Modbus RTU

Modbus (from Modicon, 1979) is still one of the most common industrial protocols. Its RTU (binary, serial,
typically RS-485) frame is:

| Field | Size |
| --- | --- |
| address | 1 byte: 1 to 247 for a server (slave), 0 = broadcast (no reply) |
| function code | 1 byte |
| data | 0 to 252 bytes |
| CRC | 2 bytes: CRC-16/MODBUS, **low byte first** |

There is no length field and no start byte: frames are delimited by **silence**. A gap of at least **3.5
character times** ends a frame, and a gap of more than 1.5 character times inside a frame makes it invalid (for
baud rates above 19200, the specification fixes these at 1.75 ms and 0.75 ms). Data fields are **big-endian**,
while the CRC is sent low byte first: a frequent source of bugs.

Common function codes:

| Code | Request data | Response data |
| --- | --- | --- |
| `0x03` read holding registers | start address (2), quantity (2), 1 to 125 | byte count (1), register values (2 each) |
| `0x06` write single register | address (2), value (2) | echo of the request |
| `0x10` write multiple registers | start (2), quantity (2), byte count (1), values | start (2), quantity (2) |

An error response has the function code with the top bit set (`0x83` for a failed `0x03`) and one exception
code: `01` illegal function, `02` illegal data address, `03` illegal data value, `04` server device failure.

```cpp run
#include <cstdint>
#include <cstdio>
#include <vector>

std::uint16_t crcModbus(const std::vector<std::uint8_t>& d) {
    std::uint16_t crc = 0xFFFF;
    for (std::uint8_t b : d) {
        crc ^= b;
        for (int i = 0; i < 8; ++i) crc = (crc & 1) ? static_cast<std::uint16_t>((crc >> 1) ^ 0xA001) : static_cast<std::uint16_t>(crc >> 1);
    }
    return crc;
}

int main() {
    // Read 10 holding registers starting at 0 from server 1.
    std::vector<std::uint8_t> req{0x01, 0x03, 0x00, 0x00, 0x00, 0x0A};
    std::uint16_t crc = crcModbus(req);
    req.push_back(static_cast<std::uint8_t>(crc & 0xFF));    // low byte first
    req.push_back(static_cast<std::uint8_t>(crc >> 8));
    for (auto b : req) std::printf("%02X ", b);
    std::printf("\n");
    // Running the CRC over a whole valid frame, CRC included, gives 0.
    std::printf("residue %04X\n", static_cast<unsigned>(crcModbus(req)));
}
```

```output
01 03 00 00 00 0A C5 CD
residue 0000
```

:::quiz
A Modbus RTU frame's last two bytes are `C5 CD`. What CRC value did the sender compute?

- [ ] `0xC5CD`
- [x] `0xCDC5`
- [ ] `0x5CDC`
- [ ] It depends on the receiver's endianness

The CRC is transmitted low byte first, so the value is `0xCDC5`. (Everything else in Modbus is big-endian.)
:::

:::quiz
A receiver locks onto a byte `0xAA` (its start-of-frame value) that was really part of a previous frame's
payload. The CRC check of the "frame" fails. What should it do with the bytes it consumed?

- [ ] Discard them all and wait for the next `0xAA`
- [x] Rescan the bytes after the false start for a new start-of-frame
- [ ] Re-request the frame from the sender
- [ ] Treat the frame as valid if the length was plausible

The real start of the next frame may be among the consumed bytes. Rescanning them recovers it; discarding them
loses a good frame for every false lock.
:::

:::exercise Resynchronizing frame parser {hard}
Parse timestamped bytes into frames of the form `AA LEN PAYLOAD CRC`, with an inter-byte timeout and correct
resynchronization.

**Frame:** `0xAA`, a length byte `LEN` (valid: 1 to 16), `LEN` payload bytes, then CRC-8 (poly `0x07`, init
`0x00`) computed over the `LEN` byte and the payload.

**Input:** the first line is `timeout G`. Then lines `T HEX`: the bytes (uppercase hex pairs, no spaces) all
arrive at time `T` (non-decreasing).

**Parser:**

- **Timeout:** when a byte arrives from the input at time `T` while a frame is in progress and
  `T - (time of the previous input byte) > G`, print `T timeout (K bytes)` with `K` the number of bytes of the
  partial frame (including `AA`), drop them, and handle the new byte in the hunting state.
- **Hunting:** `AA` starts a frame; any other byte is skipped (counted).
- **Length:** if `LEN` is not 1..16, print `T bad length LEN` (decimal) and **rescan** the bytes after that
  frame's `AA` (just the `LEN` byte).
- **CRC:** if it matches print `T frame HEX` (payload as uppercase hex pairs, no spaces); otherwise print
  `T crc error` and **rescan** all the bytes after that frame's `AA` (`LEN`, payload, CRC byte).

Rescanning means feeding those bytes, in order, through the parser again (in the hunting state) before the next
input byte. Rescanned bytes are never subject to the timeout.

**Output:** the lines above, then `frames F crc-errors C length-errors L timeouts X skipped S`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long timeout;
    std::cin >> w >> timeout;
    std::cout << "frames 0 crc-errors 0 length-errors 0 timeouts 0 skipped 0\n";
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <deque>
#include <iostream>
#include <string>
#include <vector>

std::uint8_t crc8(const std::vector<std::uint8_t>& d, std::size_t from, std::size_t to) {
    std::uint8_t crc = 0;
    for (std::size_t i = from; i < to; ++i) {
        crc ^= d[i];
        for (int b = 0; b < 8; ++b) crc = (crc & 0x80) ? static_cast<std::uint8_t>((crc << 1) ^ 0x07) : static_cast<std::uint8_t>(crc << 1);
    }
    return crc;
}

int main() {
    std::string w;
    long timeout;
    std::cin >> w >> timeout;
    std::vector<std::uint8_t> frame;      // bytes of the frame in progress, starting with AA
    long frames = 0, crcErrors = 0, lenErrors = 0, timeouts = 0, skipped = 0;
    long lastInput = 0;
    bool any = false;

    std::deque<std::uint8_t> work;
    auto process = [&](long t) {
        while (!work.empty()) {
            std::uint8_t b = work.front();
            work.pop_front();
            if (frame.empty()) {
                if (b == 0xAA) frame.push_back(b);
                else ++skipped;
                continue;
            }
            frame.push_back(b);
            if (frame.size() == 2) {
                if (b < 1 || b > 16) {
                    std::cout << t << " bad length " << int(b) << '\n';
                    ++lenErrors;
                    std::vector<std::uint8_t> rest(frame.begin() + 1, frame.end());
                    frame.clear();
                    work.insert(work.begin(), rest.begin(), rest.end());
                }
                continue;
            }
            std::size_t total = 2 + frame[1] + 1;
            if (frame.size() < total) continue;
            if (crc8(frame, 1, total - 1) == frame.back()) {
                std::cout << t << " frame ";
                for (std::size_t i = 2; i + 1 < total; ++i) std::printf("%02X", frame[i]);
                std::fflush(stdout);
                std::cout << '\n';
                ++frames;
                frame.clear();
            } else {
                std::cout << t << " crc error\n";
                ++crcErrors;
                std::vector<std::uint8_t> rest(frame.begin() + 1, frame.end());
                frame.clear();
                work.insert(work.begin(), rest.begin(), rest.end());
            }
        }
    };

    long t;
    std::string hex;
    while (std::cin >> t >> hex) {
        for (std::size_t i = 0; i + 1 < hex.size(); i += 2) {
            auto b = static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16));
            if (!frame.empty() && any && t - lastInput > timeout) {
                std::cout << t << " timeout (" << frame.size() << " bytes)\n";
                ++timeouts;
                frame.clear();
            }
            lastInput = t;
            any = true;
            work.push_back(b);
            process(t);
        }
    }
    std::cout << "frames " << frames << " crc-errors " << crcErrors << " length-errors " << lenErrors << " timeouts "
              << timeouts << " skipped " << skipped << '\n';
}
```

```hint
Use a work queue: input bytes are appended one at a time, and a failed frame pushes its bytes after the `AA`
back onto the **front** of the queue. One loop that pops from the queue and runs the state machine handles both
input and rescans.
```

```hint
The timeout check belongs to the arrival of an **input** byte, before you hand it to the state machine; compare
with the arrival time of the previous input byte.
```

```hint
Build test frames with the CRC-8 from the CRCs lesson: for `AA 02 11 22`, the CRC covers `02 11 22`.
```

```stdin
timeout 5
0 00AA0211227A
1 AA01
2 41D5
3 AA02
10 AA0155B9
20 AA03AA0142DC
21 AA00AA0141D5
```

```expected
0 frame 1122
2 frame 41
10 timeout (2 bytes)
10 frame 55
20 crc error
20 frame 42
21 bad length 0
21 frame 41
frames 5 crc-errors 1 length-errors 1 timeouts 1 skipped 3
```

```stdin
timeout 3
0 AAAA0141D5
1 AA01
4 42DC
5 AA01
9 42DC
```

```expected
0 bad length 170
0 frame 41
4 frame 42
9 timeout (2 bytes)
frames 2 crc-errors 0 length-errors 1 timeouts 1 skipped 2
```

```stdin
timeout 2
0 AA02AA01
1 42DC
1 FF
5 AA01
9 42DC
9 AA11AA0142DC
```

```expected hidden
1 crc error
1 frame 42
9 timeout (2 bytes)
9 bad length 17
9 frame 42
frames 2 crc-errors 1 length-errors 1 timeouts 1 skipped 5
```
:::

:::exercise Modbus request builder {medium}
Build Modbus RTU request frames and check received frames' CRCs.

**Input:** commands, one per line:

- `read SLAVE START COUNT`: function `0x03`.
- `write SLAVE REG VALUE`: function `0x06`.
- `writemany SLAVE START V1 V2 ...`: function `0x10` with byte count `2 * N`.
- `check HEX`: a received frame (uppercase hex pairs, no spaces).

All numbers are decimal. **Validation** (print `error: MESSAGE`, checked in this order): `SLAVE` must be 1..247
(`bad slave`); `read` needs `1 <= COUNT <= 125` and `writemany` needs `1 <= N <= 123` (`bad quantity`);
`START + COUNT` (or `+ N`) must be `<= 65536` (`bad address range`); register numbers and values must be
`<= 65535` (`bad value`).

**Output:** each built frame as uppercase hex pairs separated by spaces, with the CRC-16/MODBUS appended low
byte first. For `check`: `crc ok` if the frame has at least 4 bytes and its last two bytes match, else
`crc bad (expected LL HH)` (or `crc bad (too short)` for fewer than 4 bytes).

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

void emit(Bytes f) {
    std::uint16_t c = crcModbus(f, f.size());
    f.push_back(static_cast<std::uint8_t>(c & 0xFF));
    f.push_back(static_cast<std::uint8_t>(c >> 8));
    for (std::size_t i = 0; i < f.size(); ++i) std::printf(i ? " %02X" : "%02X", f[i]);
    std::printf("\n");
}

void put16(Bytes& f, long v) {
    f.push_back(static_cast<std::uint8_t>(v >> 8));
    f.push_back(static_cast<std::uint8_t>(v & 0xFF));
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "check") {
            std::string hex;
            in >> hex;
            Bytes f;
            for (std::size_t i = 0; i + 1 < hex.size(); i += 2) f.push_back(static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16)));
            if (f.size() < 4) { std::printf("crc bad (too short)\n"); continue; }
            std::uint16_t c = crcModbus(f, f.size() - 2);
            if (f[f.size() - 2] == (c & 0xFF) && f.back() == (c >> 8)) std::printf("crc ok\n");
            else std::printf("crc bad (expected %02X %02X)\n", c & 0xFF, c >> 8);
            continue;
        }
        long slave, a;
        in >> slave >> a;
        std::vector<long> rest;
        for (long v; in >> v;) rest.push_back(v);
        auto error = [](const char* m) { std::printf("error: %s\n", m); };
        if (slave < 1 || slave > 247) { error("bad slave"); continue; }
        Bytes f{static_cast<std::uint8_t>(slave)};
        if (cmd == "read") {
            long count = rest.empty() ? 0 : rest[0];
            if (count < 1 || count > 125) { error("bad quantity"); continue; }
            if (a + count > 65536) { error("bad address range"); continue; }
            if (a < 0 || a > 65535) { error("bad value"); continue; }
            f.push_back(0x03);
            put16(f, a);
            put16(f, count);
        } else if (cmd == "write") {
            long value = rest.empty() ? -1 : rest[0];
            if (a < 0 || a > 65535 || value < 0 || value > 65535) { error("bad value"); continue; }
            f.push_back(0x06);
            put16(f, a);
            put16(f, value);
        } else if (cmd == "writemany") {
            long n = static_cast<long>(rest.size());
            if (n < 1 || n > 123) { error("bad quantity"); continue; }
            if (a + n > 65536) { error("bad address range"); continue; }
            bool ok = a >= 0 && a <= 65535;
            for (long v : rest) ok = ok && v >= 0 && v <= 65535;
            if (!ok) { error("bad value"); continue; }
            f.push_back(0x10);
            put16(f, a);
            put16(f, n);
            f.push_back(static_cast<std::uint8_t>(2 * n));
            for (long v : rest) put16(f, v);
        }
        emit(f);
    }
}
```

```hint
Addresses, quantities and values are big-endian (high byte first); only the CRC is low byte first.
```

```stdin
read 1 0 10
write 17 1 3
writemany 1 2 10 258
check 01030000000AC5CD
check 01030000000AC5CE
```

```expected
01 03 00 00 00 0A C5 CD
11 06 00 01 00 03 9A 9B
01 10 00 02 00 02 04 00 0A 01 02 D2 25
crc ok
crc bad (expected C5 CD)
```

```stdin
read 0 0 1
read 1 0 126
read 1 65530 10
write 1 70000 1
writemany 247 65535 1
check 0103
read 247 65535 1
```

```expected hidden
error: bad slave
error: bad quantity
error: bad address range
error: bad value
F7 10 FF FF 00 01 02 00 01 53 34
crc bad (too short)
F7 03 FF FF 00 01 90 B8
```
:::
