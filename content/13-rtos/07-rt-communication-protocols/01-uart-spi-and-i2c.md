---
title: UART, SPI and I2C
summary: The three buses on every microcontroller board, at the bit level - UART framing with start, parity and stop bits and the errors a receiver reports, SPI clock polarity and phase, and I2C addressing, ACK/NACK, repeated starts and clock stretching, decoded from transaction logs.
---

Almost every sensor, radio, memory chip and debug console talks to a microcontroller over one of three
serial interfaces. Drivers configure them, but when something goes wrong you end up looking at a logic
analyzer trace, and you need to read it bit by bit. This lesson builds that reading skill in code.

## UART

A UART (universal asynchronous receiver/transmitter) sends bytes over one wire per direction with **no clock
line**: both sides agree on a baud rate in advance.

```text
idle  start  d0 d1 d2 d3 d4 d5 d6 d7  parity  stop   idle
 1      0    ── data, LSB first ──     (opt)    1      1
```

- The line **idles high**. A **start bit** (0) marks the beginning of a frame; the receiver resynchronizes
  on its falling edge, then samples each bit near its middle (typically using 16x oversampling).
- 5 to 9 **data bits**, **least significant bit first**.
- An optional **parity** bit: even parity makes the total number of 1s (data + parity) even; odd makes it odd.
- 1 or 2 **stop bits** (1). The common format **8N1** is 10 bit times per byte, so 115200 baud carries 11,520
  bytes per second.

Because there is no clock, the two sides' clocks must match closely: the error accumulates over the frame
and the last bit must still be sampled inside its bit period. Total mismatch of a few percent is the usual
budget, which is why a UART clocked from an imprecise internal RC oscillator can fail at high baud rates.

Receivers report errors per frame: **framing error** (the stop bit was 0), **parity error**, **overrun** (a
byte arrived before the previous one was read), **noise** (samples within a bit disagreed), and **break** (the
line held at 0 for longer than a whole frame, often used deliberately as a sync or reset signal, e.g. by LIN).

Electrically, "UART" says nothing about voltage: TTL/CMOS levels between chips, RS-232 (inverted, ±3 to
±15 V) to a PC port, RS-485 (differential, multi-drop, half-duplex) for long industrial buses such as Modbus.

## SPI

SPI is a synchronous, **full-duplex** bus driven by one controller: a clock (SCLK), data out (MOSI, also
called COPI or SDO), data in (MISO, CIPO or SDI), and one active-low **chip select** per peripheral. Every
clock cycle shifts one bit out **and** one bit in, so reading means sending something (often dummy `0xFF`
bytes). There are no addresses, no acknowledgements and no standard beyond these conventions, which makes SPI
simple and fast (tens of MHz) but means every device's datasheet defines its own command protocol.

The four **modes** combine clock polarity (CPOL, the idle clock level) and phase (CPHA, which edge samples):

| Mode | CPOL | CPHA | Idle clock | Data sampled on |
| --- | --- | --- | --- | --- |
| 0 | 0 | 0 | low | rising edge (first edge) |
| 1 | 0 | 1 | low | falling edge (second edge) |
| 2 | 1 | 0 | high | falling edge (first edge) |
| 3 | 1 | 1 | high | rising edge (second edge) |

A mode mismatch typically gives data that is shifted by one bit or garbled only at certain speeds. Mode 0
and 3 are the most common; most devices send the most significant bit first.

## I2C

I2C uses two **open-drain** lines with pull-up resistors, SDA (data) and SCL (clock): any device can pull a
line low, nobody drives it high. That makes multi-device buses with addresses, acknowledgements and even
multiple controllers possible on two wires, at 100 kHz (standard mode), 400 kHz (fast mode) or 1 MHz (fast mode
plus).

- **START**: SDA falls while SCL is high. **STOP**: SDA rises while SCL is high. Data only changes while SCL is
  low, so these two conditions are unambiguous.
- After START, the controller sends a **7-bit address** and a **R/W bit** (0 = write, 1 = read), MSB first.
- Every byte is followed by a 9th clock: the **receiver** pulls SDA low to **ACK**, or leaves it high to
  **NACK**. A NACK after the address means no device answered (or it is busy). When the controller reads, it
  ACKs every byte it wants more of and NACKs the last one before the STOP.
- A **repeated START** (a START without a STOP before it) lets the controller switch direction while keeping
  the bus. Reading a register is the classic pattern:

```text
S  0x48+W  ACK  0x01 (register)  ACK  Sr  0x48+R  ACK  [0x1F]  ACK  [0xA0]  NACK  P
```

- A peripheral that needs time may hold SCL low (**clock stretching**); the controller must wait for SCL to
  actually rise.
- Address byte as transmitted: `(address << 1) | rw`. So the 7-bit address 0x48 becomes 0x90 for writes and
  0x91 for reads, and some datasheets quote these 8-bit forms, which confuses everybody.

> **Tip:** If a peripheral was reset mid-transfer while driving SDA low, the bus hangs with SDA stuck low.
> The standard recovery is to toggle SCL up to 9 times until the device releases SDA, then send a STOP.

```cpp run
#include <iostream>
#include <string>

// Encode one byte as a UART frame: start, 8 data bits LSB first, even parity, one stop bit.
std::string frame8E1(unsigned char byte) {
    std::string bits = "0";
    int ones = 0;
    for (int i = 0; i < 8; ++i) {
        int b = (byte >> i) & 1;
        ones += b;
        bits += char('0' + b);
    }
    bits += (ones % 2) ? '1' : '0';   // even parity: make the total count of 1s even
    bits += '1';
    return bits;
}

int main() {
    for (unsigned char c : std::string("A\x03")) std::cout << int(c) << ": " << frame8E1(c) << '\n';
    // I2C address byte for a write and a read to 0x48:
    std::cout << std::hex << "0x48 write 0x" << ((0x48 << 1) | 0) << ", read 0x" << ((0x48 << 1) | 1) << '\n';
}
```

```output
65: 01000001001
3: 01100000001
0x48 write 0x90, read 0x91
```

:::quiz
A UART is configured for 8E1 at 9600 baud. How many bytes per second can it carry at most?

- [ ] 1200
- [x] 872
- [ ] 960
- [ ] 1066

8E1 is 1 start + 8 data + 1 parity + 1 stop = 11 bits per byte: 9600 / 11 = 872.7.
:::

:::quiz
An I2C controller sends START and the address byte `0xA1`. What is it doing?

- [ ] Writing to device 0xA1
- [x] Reading from device 0x50
- [ ] Writing to device 0x50
- [ ] Reading from device 0xA0

The low bit is R/W (1 = read) and the 7-bit address is the upper seven bits: `0xA1 >> 1 = 0x50`, a typical
EEPROM address.
:::

:::exercise UART frame encoder {easy}
Encode bytes as UART frames in several formats.

**Input:** lines `FORMAT TEXT`, where `FORMAT` is `DPS`: data bits `D` (5 to 8), parity `P` (`N`, `E` or `O`)
and stop bits `S` (1 or 2), e.g. `8N1`, `7E1`, `8O2`. `TEXT` has no spaces.

**Rules:** for each character (its code's low `D` bits): a `0` start bit, the `D` data bits LSB first, then
the parity bit if any (`E`: total 1s in data + parity even; `O`: odd), then `S` stop bits `1`.

**Output:** for each line, the frames of its characters separated by single spaces, then ` (B bits)` with the
total number of bits.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string format, text;
    while (std::cin >> format >> text) {
        std::cout << "(0 bits)\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string format, text;
    while (std::cin >> format >> text) {
        int dataBits = format[0] - '0', stopBits = format[2] - '0';
        char parity = format[1];
        std::string out;
        std::size_t total = 0;
        for (unsigned char c : text) {
            std::string f = "0";
            int ones = 0;
            for (int i = 0; i < dataBits; ++i) {
                int b = (c >> i) & 1;
                ones += b;
                f += char('0' + b);
            }
            if (parity == 'E') f += (ones % 2) ? '1' : '0';
            if (parity == 'O') f += (ones % 2) ? '0' : '1';
            f += std::string(stopBits, '1');
            total += f.size();
            out += (out.empty() ? "" : " ") + f;
        }
        std::cout << out << " (" << total << " bits)\n";
    }
}
```

```hint
LSB first: bit `i` of the frame's data section is `(c >> i) & 1` for `i = 0, 1, ...`.
```

```hint
Odd parity is the opposite of even parity: if the data already has an odd number of 1s, the parity bit is 0.
```

```stdin
8N1 Hi
7E1 U
8O2 0
```

```expected
0000100101 0100101101 (20 bits)
0101010101 (10 bits)
000001100111 (12 bits)
```

```stdin
5N2 A
8E1 ~
```

```expected hidden
01000011 (8 bits)
00111111001 (11 bits)
```
:::

:::exercise UART receiver {medium}
Decode a sampled UART line (one sample per bit time) into bytes, reporting framing and parity errors and
breaks, and resynchronizing after errors.

**Input:** the first line is a format `DPS` as in the previous exercise. The rest of the input is the line
level, as `0`/`1` characters (possibly split across several lines; ignore whitespace).

**Receiver:** in the **idle** state it skips `1`s. A `0` is a start bit: it then reads the `D` data bits, the
parity bit (if any) and **one** stop bit (a receiver only checks the first stop bit). If the input ends before
the frame is complete, stop and print `incomplete frame`. Then:

- if the start bit, all data bits, parity and stop bit are all `0`: print `break`;
- else if the stop bit is `0`: print `framing error`;
- else if parity is wrong: print `parity error (0xHH)`;
- else print `0xHH` (the data value, two uppercase hex digits).

After a break or a framing error the receiver waits until it sees a `1` before looking for the next start
bit (it does not take the `0` of a stop bit as a new start bit). After a good frame or a parity error, it
returns to idle right away (any further stop bits are just idle `1`s).

**Output:** one line per frame, then `frames N errors E` (errors = break + framing + parity).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string format, chunk, line;
    std::cin >> format;
    while (std::cin >> chunk) line += chunk;
    std::cout << "frames 0 errors 0\n";
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    std::string format, chunk, line;
    std::cin >> format;
    while (std::cin >> chunk) line += chunk;
    int dataBits = format[0] - '0';
    char parity = format[1];
    std::size_t frameLen = 1 + dataBits + (parity == 'N' ? 0 : 1) + 1;
    int frames = 0, errors = 0;
    std::size_t i = 0;
    while (i < line.size()) {
        if (line[i] == '1') { ++i; continue; }
        if (i + frameLen > line.size()) {
            std::cout << "incomplete frame\n";
            break;
        }
        std::string f = line.substr(i, frameLen);
        i += frameLen;
        ++frames;
        unsigned value = 0;
        int ones = 0;
        for (int b = 0; b < dataBits; ++b)
            if (f[1 + b] == '1') { value |= 1u << b; ++ones; }
        bool stopOk = f.back() == '1';
        bool parityOk = true;
        if (parity != 'N') {
            int p = f[1 + dataBits] - '0';
            parityOk = parity == 'E' ? (ones + p) % 2 == 0 : (ones + p) % 2 == 1;
        }
        if (f.find('1') == std::string::npos) {
            std::cout << "break\n";
            ++errors;
        } else if (!stopOk) {
            std::cout << "framing error\n";
            ++errors;
        } else {
            char hex[8];
            std::snprintf(hex, sizeof hex, "0x%02X", value);
            if (!parityOk) {
                std::cout << "parity error (" << hex << ")\n";
                ++errors;
            } else {
                std::cout << hex << '\n';
            }
            continue;
        }
        while (i < line.size() && line[i] == '0') ++i;     // wait for the line to go high again
    }
    std::cout << "frames " << frames << " errors " << errors << '\n';
}
```

```hint
Read whole frames: once you see a start bit you know exactly how many bits follow. Only the error cases need
the extra "wait for a 1" step.
```

```stdin
8N1
1111 0000100101 11 0100101101 1111
```

```expected
0x48
0x69
frames 2 errors 0
```

```stdin
7E1
1 0101010100 1 0101010101 1 0000000000 000 1 0111111101 1
```

```expected
framing error
0x55
break
parity error (0x7F)
frames 4 errors 3
```

```stdin
8O1
11 00000000000 0 1 00001000001 1 0110
```

```expected hidden
break
0x08
incomplete frame
frames 2 errors 1
```
:::

:::exercise I2C transaction decoder {hard}
Decode an I2C bus log of START/STOP conditions and clocked bits into transactions, the way a logic
analyzer's protocol decoder does.

**Input:** whitespace-separated tokens: `S` (a START, or a repeated START if a transaction is in progress),
`P` (STOP), or a string of `0`/`1` characters, each one bit clocked on SDA. Bit strings can have any length;
they simply append bits.

**Decoder:**

- Outside a transaction, bits are ignored but counted; when the next `S` arrives (or the input ends), if any
  were ignored print `ignored N bits`.
- `S`: print `START` (or `RESTART` inside a transaction). The next 9 bits are the address byte (7-bit address,
  R/W bit) and its ACK bit: print `ADDR 0xHH W|R ACK|NACK` (address as 7 bits, two hex digits).
- Then every 9 bits are a data byte and its ACK bit: print `DATA 0xHH ACK|NACK`.
- After an address NACK, bits until the next `S`/`P` are ignored (not counted).
- `P`: print `STOP`; the transaction count increases.
- An `S` or `P` (or end of input) that arrives in the middle of a 9-bit group prints
  `ERROR incomplete byte (K bits)` first.
- End of input inside a transaction prints `ERROR missing STOP`.

ACK is bit value `0`, NACK is `1`. Hex digits are uppercase.

**Output:** the lines above, then `transactions N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string tok;
    while (std::cin >> tok) {
    }
    std::cout << "transactions 0\n";
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    bool inTx = false, haveAddr = false, skip = false;
    std::string bits;
    long ignored = 0, transactions = 0;
    auto hex = [](unsigned v) {
        char b[8];
        std::snprintf(b, sizeof b, "0x%02X", v);
        return std::string(b);
    };
    auto flushIncomplete = [&] {
        if (inTx && !skip && !bits.empty()) std::cout << "ERROR incomplete byte (" << bits.size() << " bits)\n";
        bits.clear();
    };
    auto flushIgnored = [&] {
        if (ignored) std::cout << "ignored " << ignored << " bits\n";
        ignored = 0;
    };
    std::string tok;
    while (std::cin >> tok) {
        if (tok == "S") {
            flushIncomplete();
            flushIgnored();
            std::cout << (inTx ? "RESTART" : "START") << '\n';
            inTx = true;
            haveAddr = false;
            skip = false;
        } else if (tok == "P") {
            flushIncomplete();
            if (inTx) {
                std::cout << "STOP\n";
                ++transactions;
            }
            inTx = false;
            skip = false;
        } else {
            for (char c : tok) {
                if (!inTx) { ++ignored; continue; }
                if (skip) continue;
                bits += c;
                if (bits.size() < 9) continue;
                unsigned byte = 0;
                for (int i = 0; i < 8; ++i) byte = (byte << 1) | unsigned(bits[i] - '0');
                bool ack = bits[8] == '0';
                bits.clear();
                if (!haveAddr) {
                    std::cout << "ADDR " << hex(byte >> 1) << ' ' << ((byte & 1) ? 'R' : 'W') << ' ' << (ack ? "ACK" : "NACK") << '\n';
                    haveAddr = true;
                    if (!ack) skip = true;
                } else {
                    std::cout << "DATA " << hex(byte) << ' ' << (ack ? "ACK" : "NACK") << '\n';
                }
            }
        }
    }
    flushIncomplete();
    if (inTx) std::cout << "ERROR missing STOP\n";
    flushIgnored();
    std::cout << "transactions " << transactions << '\n';
}
```

```hint
Accumulate bits in a string; every time it reaches 9 characters, decode one byte (MSB first) plus its ACK bit
and clear it. The first group after a (re)START is the address.
```

```hint
I2C is MSB first, unlike UART: `byte = (byte << 1) | bit` for the 8 bits in order.
```

```stdin
S 100100000 000000010 S 100100010 000111110 101000001 P
```

```expected
START
ADDR 0x48 W ACK
DATA 0x01 ACK
RESTART
ADDR 0x48 R ACK
DATA 0x1F ACK
DATA 0xA0 NACK
STOP
transactions 1
```

```stdin
11 S 1010000 01 0101010101 P S 01110110 0 1111 P 101
```

```expected
ignored 2 bits
START
ADDR 0x50 W NACK
STOP
START
ADDR 0x3B W ACK
ERROR incomplete byte (4 bits)
STOP
ignored 3 bits
transactions 2
```

```stdin
S 11010000 0 0000 0000 1 S 1101000 1 0 101
```

```expected hidden
START
ADDR 0x68 W ACK
DATA 0x00 NACK
RESTART
ADDR 0x68 R ACK
ERROR incomplete byte (3 bits)
ERROR missing STOP
transactions 0
```
:::
