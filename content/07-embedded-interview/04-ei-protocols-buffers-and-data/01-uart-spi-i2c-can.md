---
title: UART, SPI, I2C and CAN
summary: The serial-bus comparison every embedded interview asks for - wires, clocking, duplex, addressing and speed - plus UART framing and baud-rate math, SPI modes, I2C start/stop, ACK/NACK, clock stretching, pull-ups and arbitration, and CAN priorities, termination and error handling.
---

"Compare UART, SPI and I2C" is close to guaranteed, and CAN follows at any automotive or industrial company.
Know the table cold, then know one level deeper for each bus: how a byte looks on the wire, and what goes wrong.

## The comparison table

| | UART | SPI | I2C | CAN |
|---|---|---|---|---|
| Signal wires | TX, RX (+ GND) | SCLK, MOSI, MISO, one CS per device | SDA, SCL | CANH, CANL (differential) |
| Clock | None: asynchronous, both sides agree on a baud rate | Master drives SCLK | Master drives SCL (slaves may stretch) | None: bit timing resynchronized on edges |
| Duplex | Full | Full (every clock shifts a bit each way) | Half | Half |
| Topology | Point to point | One master, many slaves (star of CS lines) | Multi-master, multi-slave bus | Multi-master bus |
| Addressing | None | Chip select line | 7-bit (or 10-bit) address in the first byte | No node addresses: message IDs, which are also priorities |
| Acknowledge | None | None | ACK/NACK bit after every byte | ACK slot: any receiver confirms the frame |
| Typical speed | 9600 bps .. a few Mbps | 1 .. 50+ MHz | 100 k, 400 k, 1 M, 3.4 Mbps | 125 k .. 1 Mbps (CAN FD data phase up to ~5-8 Mbps) |
| Distance | Short (TTL); long with RS-232/RS-485 transceivers | On-board, centimeters | On-board, limited by bus capacitance (400 pF) | Tens to hundreds of meters (40 m at 1 Mbps) |
| Error detection | Optional parity bit | None | ACK only | CRC-15, bit monitoring, stuffing, form checks, error counters |

How to choose, the way interviewers want it phrased:

- **SPI** for throughput (displays, flash, fast ADCs), when you can spare a CS pin per device.
- **I2C** for many slow peripherals on two wires (sensors, EEPROMs, PMICs), at the cost of speed and some
  protocol complexity.
- **UART** for point-to-point links: debug consoles, GPS and modem modules, links between two MCUs; over
  RS-485 for long multi-drop industrial links (Modbus).
- **CAN** for robust multi-node networks in electrically noisy places (vehicles, machines), where message
  priority and error confinement matter.

:::quiz
Which buses are full duplex?

- [x] UART
- [x] SPI
- [ ] I2C
- [ ] CAN

UART has separate TX and RX lines, and SPI shifts one bit out on MOSI and one bit in on MISO per clock. I2C and
CAN share one data path (SDA, or the differential pair).
:::

:::quiz
A board has six sensors 10 cm from the MCU, each producing a few readings per second, and only two pins are
free. Which bus fits best?

- [ ] SPI
- [x] I2C
- [ ] UART
- [ ] CAN

Two wires, addressing built in, and plenty of speed for slow sensors. SPI would need a chip select per sensor;
UART is point to point; CAN needs transceivers and is meant for longer, noisier links.
:::

## UART

A UART frame on an idle-high line: **one start bit (0)**, 5 to 9 **data bits, LSB first**, an optional
**parity** bit, and **1 or 2 stop bits (1)**. "8N1" means 8 data bits, no parity, 1 stop bit: 10 bit times per
byte, so the payload rate is `baud / 10` bytes per second. 115200 baud carries 11,520 bytes/s.

The receiver has no clock. It detects the falling edge of the start bit and then samples each bit near its
middle, typically using **16x oversampling** (majority vote of 3 samples around the center). Because it
resynchronizes only on the start bit, timing error accumulates over the frame: by the last stop bit the sample
point may drift by up to half a bit. That limits the **total baud mismatch** between the two sides to a few
percent (roughly 3 to 5% for 8N1, depending on the sampling scheme). Interview rule of thumb: keep each side
within about **2%**.

**Baud rate generator.** With 16x oversampling, the divider is `USARTDIV = f_clk / baud` (STM32 stores it in
`BRR`, in 1/16 units on older parts). The divider is rounded, so the actual baud differs from the requested one:

```cpp run
#include <cstdint>
#include <iomanip>
#include <iostream>

int main() {
    for (std::uint64_t clk : {16'000'000u, 8'000'000u, 14'745'600u}) {
        const std::uint64_t baud = 115200;
        std::uint64_t brr = (clk + baud / 2) / baud;                       // rounded divider
        std::uint64_t ratio = (clk * 10000 + brr * baud / 2) / (brr * baud);  // actual/requested, x10000
        double errPct = (static_cast<double>(ratio) - 10000) / 100;
        std::cout << clk << " Hz: BRR " << brr << ", error " << std::fixed << std::setprecision(2) << errPct << "%\n";
    }
}
```

```output
16000000 Hz: BRR 139, error -0.08%
8000000 Hz: BRR 69, error 0.64%
14745600 Hz: BRR 128, error 0.00%
```

That's why "baud-rate crystals" like 14.7456 MHz exist: they divide exactly into the standard rates.

Other UART facts to have ready:

- **Parity** (even or odd) detects any single-bit error but no double-bit error. Errors the hardware reports:
  **framing** (stop bit read as 0), **parity**, **overrun** (a new byte arrived before the old one was read),
  **noise**. A line held low for longer than a frame is a **break**.
- **Flow control:** hardware `RTS`/`CTS` lines, or software XON/XOFF bytes.
- **Physical layers:** TTL/CMOS levels between chips; RS-232 (inverted, about +/-12 V, point to point);
  RS-485 (differential, half duplex, multi-drop, up to about 1200 m, needs a driver-enable pin switched at the
  right time).

:::quiz
A UART runs at 115200 baud, 8N1. What is the maximum payload throughput?

- [ ] 14,400 bytes/s
- [x] 11,520 bytes/s
- [ ] 12,800 bytes/s
- [ ] 115,200 bytes/s

Each byte costs 10 bit times (start + 8 data + stop): `115200 / 10 = 11520`.
:::

:::quiz
How many bytes per second can 9600 baud carry with 8E1 framing (even parity, one stop bit)?

- [ ] 1200
- [ ] 960
- [x] About 872
- [ ] About 800

Start + 8 data + parity + stop = 11 bits per byte: `9600 / 11 ~ 872.7`.
:::

:::quiz
A UART is clocked at 8 MHz with 16x oversampling and set to 115200 baud. The divider is rounded to 69. What is
the baud-rate error, approximately?

- [ ] -0.08%
- [x] +0.64%
- [ ] +3.5%
- [ ] 0%

`8000000 / 69 = 115942`, which is `0.64%` fast. Acceptable, but it eats into the few-percent total budget
shared with the other side's error.
:::

:::quiz
The ASCII letter `A` is `0x41`. Which bit sequence appears on the TX line for one 8N1 frame (first bit on the
left)?

- [ ] `0010000011`
- [x] `0100000101`
- [ ] `1010000010`
- [ ] `0010000010`

Start bit `0`, then the data **LSB first**: `0x41 = 0100 0001`, sent as `1,0,0,0,0,0,1,0`; then the stop bit
`1`.
:::

:::quiz
What does this print?

```cpp
#include <bit>
#include <iostream>
int main() {
    for (unsigned b : {0x5Au, 0x07u, 0x00u}) {
        unsigned even = std::popcount(b) % 2;     // parity bit for EVEN parity
        std::cout << even;
    }
    std::cout << '\n';
}
```

- [ ] `101`
- [x] `010`
- [ ] `011`
- [ ] `110`

With even parity, the parity bit makes the total number of 1s even: it is 1 exactly when the data has an odd
number of ones. `0x5A` has 4 (bit 0), `0x07` has 3 (bit 1), `0x00` has 0 (bit 0).
:::

## SPI

SPI is a pair of shift registers connected in a ring. The master pulls a slave's **CS low**, then toggles
SCLK; on every clock one bit goes out on MOSI and one comes back on MISO, usually MSB first. To read, the master
has to send something (dummy bytes, often `0xFF` or `0x00`). There is no addressing, acknowledgement or flow
control in the protocol: devices define their own command bytes on top.

The four **SPI modes** come from two bits:

| Mode | CPOL (idle clock) | CPHA | Data sampled on |
|---|---|---|---|
| 0 | 0 (low) | 0 | Rising edge (the first edge) |
| 1 | 0 (low) | 1 | Falling edge (the second edge) |
| 2 | 1 (high) | 0 | Falling edge (the first edge) |
| 3 | 1 (high) | 1 | Rising edge (the second edge) |

CPHA = 0 samples on the **leading** edge of each clock pulse; CPHA = 1 on the **trailing** edge. Modes 0 and 3
are by far the most common. A mode mismatch typically shows up as data shifted by one bit.

Other SPI points: MISO must be tri-stated by deselected slaves (a misbehaving slave corrupts the bus);
**daisy chaining** passes data through several devices on one CS; QSPI uses 4 data lines for flash; and the max
clock is usually limited by the slowest device and by trace length.

:::quiz
A device's datasheet says "CPOL = 1, CPHA = 1". Which statement is right?

- [ ] Mode 1: clock idles low, data sampled on the falling edge
- [x] Mode 3: clock idles high, data sampled on the rising (trailing) edge
- [ ] Mode 2: clock idles high, data sampled on the falling edge
- [ ] Mode 3: clock idles low, data sampled on the rising edge

`CPOL = 1` means SCLK idles high, so each pulse is falling then rising. `CPHA = 1` samples on the second
(trailing) edge, the rising one.
:::

:::quiz
To read 4 bytes from an SPI sensor after sending a 1-byte command, how many bytes does the master clock in
total, and why?

- [ ] 1: the slave sends the 4 bytes by itself after the command
- [x] 5: the slave can only send while the master clocks, so the master sends 4 dummy bytes
- [ ] 4: the command and the data overlap
- [ ] 8: each byte needs a request and a response

Only the master generates the clock. Every byte read requires a byte written, even if it's a dummy.
:::

## I2C

Both lines are **open-drain with pull-up resistors**: devices only pull low or release (the wired-AND from the
GPIO lesson). That one fact explains most of the protocol:

- **START:** SDA falls while SCL is high. **STOP:** SDA rises while SCL is high. During data, SDA only
  changes while SCL is low, so these two can't be confused with data.
- **Address byte:** the 7-bit address followed by the R/W bit (0 = write, 1 = read). Address `0x48`
  becomes `0x90` for a write and `0x91` for a read.
- **ACK/NACK:** after every 8 data bits, the **receiver** drives the 9th bit: low (ACK) or released (NACK). A
  NACK after the address means no device answered. When the master reads, it ACKs every byte except the
  **last**, which it NACKs to tell the slave to stop driving SDA, then sends STOP.
- **Repeated START:** a START without a STOP before it. Used for "write the register address, then read",
  so no other master can grab the bus in between.
- **Clock stretching:** a slave that needs time holds SCL low; the master waits until SCL actually goes high.
- **Arbitration:** two masters starting at once both drive SDA. A master that releases SDA (sending 1) but
  reads 0 has lost, and backs off. Nothing is corrupted, since the winner sent exactly what is on the bus.
- **Pull-ups:** the rise time is set by `R * C_bus`. Faster modes and more capacitance need smaller resistors
  (typically 10 k at 100 kHz down to about 2.2 k at 400 kHz, or less), which costs more current when the line is
  low.
- **Stuck bus:** if a slave was reset mid-transfer it may hold SDA low forever. Recovery: toggle SCL up to 9
  times until SDA is released, then send a STOP.

A register read of 2 bytes costs START, address+W (9 clocks), register (9), repeated START, address+R (9),
two data bytes (18), STOP: 45 clocks, about 112 us at 400 kHz.

:::quiz
What is the first byte on the wire when a master reads from a device at 7-bit address `0x48`?

- [ ] `0x48`
- [ ] `0x49`
- [ ] `0x90`
- [x] `0x91`

The address goes in the top 7 bits and the R/W bit (1 = read) in bit 0: `(0x48 << 1) | 1 = 0x91`.
:::

:::quiz
A master reads 3 bytes from an EEPROM. Who drives the acknowledge bit after each data byte, and what is it?

- [ ] The EEPROM: ACK, ACK, ACK
- [ ] The master: ACK, ACK, ACK
- [x] The master: ACK, ACK, NACK
- [ ] The EEPROM: ACK, ACK, NACK

The receiver acknowledges. When reading, that's the master, and it NACKs the last byte so the slave releases
SDA and the master can generate STOP.
:::

:::quiz
What is I2C clock stretching?

- [ ] The master lowering the bus speed when errors occur
- [x] A slave holding SCL low to make the master wait until it is ready
- [ ] Extending the STOP condition to release the bus
- [ ] Using a repeated START instead of STOP

The master releases SCL and must wait until it really goes high. A master or driver that doesn't support
stretching breaks with slow devices.
:::

## CAN

CAN uses a differential pair with a **120 Ohm terminating resistor at each end** of the bus (so you measure about
60 Ohm between CANH and CANL with power off). A bit is **dominant (0)** when any node drives the pair apart, or
**recessive (1)** when all nodes let it go: a wired-AND, like I2C.

**Frames carry IDs, not addresses.** An 11-bit (CAN 2.0A) or 29-bit (2.0B) identifier names the *content*
("engine RPM"); every node receives every frame and filters by ID in hardware. Classic CAN carries 0 to 8 data
bytes, CAN FD up to 64 with a faster data phase.

**Bitwise arbitration.** Nodes start transmitting together after the bus is idle and monitor the bus bit by bit
through the ID. A node sending recessive (1) that reads dominant (0) has lost: it stops and retries after the
frame. The **lowest ID wins**, and the winning frame is not damaged (non-destructive arbitration). So the ID is
also the **priority**. After the ID comes the RTR bit: a data frame (dominant) beats a remote request with the
same ID. Two nodes must never send different data with the same ID.

**Error handling:** every node checks bit monitoring, **bit stuffing** (after 5 identical bits the
transmitter inserts one opposite bit, so edges keep receivers in sync), the CRC-15, frame form and the ACK slot.
A node detecting an error sends an **error frame**, and the frame is retransmitted automatically. Each node keeps
a transmit and a receive error counter (TEC/REC; a transmit error adds 8, a successful frame subtracts 1):

- **error active** (both < 128): normal, sends active (dominant) error flags;
- **error passive** (either >= 128): sends only passive (recessive) error flags and waits extra between frames;
- **bus off** (TEC > 255): the node disconnects itself so a faulty node can't jam the network. It can rejoin
  only after 128 occurrences of 11 recessive bits.

:::quiz
Three nodes start sending at the same time with IDs `0x123`, `0x0FF` and `0x120`. Which frame wins
arbitration?

- [ ] `0x123`: the highest ID has priority
- [x] `0x0FF`
- [ ] `0x120`
- [ ] None: the frames collide and all three retry

Dominant is 0, so the lowest numeric ID wins. Comparing MSB first, `0x0FF` has a 0 in bit 8 where the others
have 1.
:::

:::quiz
You measure the resistance between CANH and CANL on an unpowered, correctly terminated bus. What do you
expect?

- [ ] 120 Ohm
- [x] 60 Ohm
- [ ] 240 Ohm
- [ ] Open circuit

Two 120 Ohm terminators in parallel. 120 Ohm means one is missing; about 40 Ohm means there's an extra one.
:::

:::quiz
A CAN node's transmit error counter goes above 255. What happens?

- [ ] It becomes error passive
- [x] It goes bus-off and stops transmitting until it recovers
- [ ] It resets the microcontroller
- [ ] It switches to a lower bit rate

Error passive starts at 128; above 255 the node removes itself from the bus. Recovery requires software to
request it (on most controllers) and 128 x 11 recessive bits on the bus.
:::

:::quiz
Why does CAN insert a stuff bit after five identical consecutive bits?

- [ ] To mark the end of the identifier
- [x] To guarantee edges often enough for receivers to resynchronize their bit timing
- [ ] To add redundancy for error correction
- [ ] To leave time for arbitration

There is no clock line, so receivers resync on recessive-to-dominant edges. Stuffing bounds the time between
edges; a violation (six equal bits) is itself detected as an error.
:::

## Interview answers

**"Compare UART, SPI and I2C."**
"UART is asynchronous and point to point: TX and RX, no clock, both ends agree on a baud rate, framing with
start and stop bits, full duplex. SPI is synchronous with a master clock, full duplex, fast, tens of MHz, but no
addressing or ACK, and one chip select per device. I2C is two open-drain wires with pull-ups, half duplex,
multi-device with 7-bit addresses and an ACK after every byte, slower: 100 or 400 kHz typically. I pick SPI for
throughput, I2C for many slow devices on few pins, UART for module links and consoles."

**"What are SPI modes?"**
"CPOL is the idle level of the clock and CPHA chooses whether data is sampled on the leading or the trailing
edge. Mode 0 idles low and samples on rising edges; mode 3 idles high and samples on rising edges too, which is
why many devices support both. A mismatch usually shows up as values shifted by one bit."

**"Walk me through an I2C register read."**
"START, then the address with the write bit, the slave ACKs; send the register number, ACK; repeated START; the
address with the read bit, ACK; then the slave sends bytes and I ACK each one except the last, which I NACK; then
STOP. The lines are open-drain with pull-ups, which is what allows clock stretching and multi-master
arbitration."

**"How does CAN decide who transmits?"**
"Bitwise arbitration on the identifier. Dominant is 0 and wins on the wire, every node monitors what it sends,
and a node that sends recessive but sees dominant drops out. So the lowest ID wins without corrupting the frame,
and the ID doubles as the priority. Errors are detected with stuffing, CRC and bit monitoring, and the error
counters move a bad node to error passive and finally bus-off."

:::exercise UART baud-rate calculator {easy}
Compute the baud-rate divider of a 16x-oversampling UART, the resulting error and the payload throughput.

**Input:** one query per line: `CLK BAUD FORMAT`, where `FORMAT` is three characters: data bits (`5`-`9`),
parity (`N`, `E` or `O`) and stop bits (`1` or `2`), e.g. `8N1`.

**Computation** (integer arithmetic, rounding halves up):

- `BRR = round(CLK / BAUD)`. If `BRR < 16`, print `CLK BAUD FORMAT: impossible`.
- The error in hundredths of a percent is `E = round(CLK * 10000 / (BRR * BAUD)) - 10000`.
- The frame has 1 start bit + data bits + 1 parity bit unless `N` + stop bits.
- Throughput is `floor(BAUD / frame bits)` bytes per second.
- The link is `ok` if `|E| <= 200` (2%), otherwise `too far`.

**Output:** `CLK BAUD FORMAT: BRR=B error S.SS% frame F bits T B/s ok`, where the error is printed with a sign
(`+` or `-`, `+` for zero) and exactly two decimals, e.g. `-0.08%`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::uint64_t clk, baud;
    std::string fmt;
    while (std::cin >> clk >> baud >> fmt) {
        std::cout << clk << ' ' << baud << ' ' << fmt << ": BRR=" << clk / baud << " error +0.00% frame 10 bits "
                  << baud / 10 << " B/s ok\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdlib>
#include <iomanip>
#include <iostream>
#include <string>

std::uint64_t div_round(std::uint64_t a, std::uint64_t b) { return (a + b / 2) / b; }

int main() {
    std::uint64_t clk, baud;
    std::string fmt;
    while (std::cin >> clk >> baud >> fmt) {
        std::cout << clk << ' ' << baud << ' ' << fmt << ": ";
        std::uint64_t brr = div_round(clk, baud);
        if (brr < 16) {
            std::cout << "impossible\n";
            continue;
        }
        long long e = static_cast<long long>(div_round(clk * 10000, brr * baud)) - 10000;
        int bits = 1 + (fmt[0] - '0') + (fmt[1] == 'N' ? 0 : 1) + (fmt[2] - '0');
        long long a = std::llabs(e);
        std::cout << "BRR=" << brr << " error " << (e < 0 ? '-' : '+') << a / 100 << '.' << std::setw(2)
                  << std::setfill('0') << a % 100 << std::setfill(' ') << "% frame " << bits << " bits "
                  << baud / bits << " B/s " << (a <= 200 ? "ok" : "too far") << '\n';
    }
}
```

```hint
Keep everything in 64-bit integers: `CLK * 10000` exceeds 32 bits for any realistic clock.
```

```hint
Print the error's sign separately and then the absolute value, as `abs / 100`, a dot, and `abs % 100` padded to
two digits.
```

```stdin
16000000 115200 8N1
8000000 115200 8E1
14745600 9600 7O2
```

```expected
16000000 115200 8N1: BRR=139 error -0.08% frame 10 bits 11520 B/s ok
8000000 115200 8E1: BRR=69 error +0.64% frame 11 bits 10472 B/s ok
14745600 9600 7O2: BRR=1536 error +0.00% frame 11 bits 872 B/s ok
```

```stdin
1000000 115200 8N1
16000000 1000000 8N1
4000000 230400 9N2
48000000 3000000 8N1
```

```expected hidden
1000000 115200 8N1: impossible
16000000 1000000 8N1: BRR=16 error +0.00% frame 10 bits 100000 B/s ok
4000000 230400 9N2: BRR=17 error +2.12% frame 12 bits 19200 B/s too far
48000000 3000000 8N1: BRR=16 error +0.00% frame 10 bits 300000 B/s ok
```
:::

:::exercise UART frame decoder {medium}
Decode a sampled UART line into bytes, checking parity and stop bits and resynchronizing after errors.

**Input:** the first line is the format, e.g. `8E1` (data bits 5-8, parity `N`/`E`/`O`, stop bits 1 or 2).
The second line is the line state sampled once per bit time: a string of `0`/`1` characters (ideal sampling,
the line idles at `1`).

**Receiver:**

- In the **idle** state, a `0` is a start bit. Then read the data bits (LSB first), the parity bit if any, and
  the stop bits.
- If any stop bit is `0`: if the start bit, all data bits, the parity bit (if any) and all stop bits were `0`,
  print `break`; otherwise print `framing error`. Then wait until the line reads `1` before looking for the next
  start bit.
- Otherwise print the byte as `0xHH` (two uppercase hex digits), followed by ` parity error` if the parity bit
  is wrong (`E`: data ones + parity bit is even; `O`: odd).
- If the samples end in the middle of a frame, print `incomplete`.

**Output:** one line per frame as above, then `bytes B errors E` where `B` counts frames printed as a byte
without a parity error and `E` counts everything else (parity errors, framing errors, breaks and incomplete
frames).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string fmt, line;
    std::cin >> fmt >> line;
    std::cout << "bytes 0 errors 0\n";
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::string fmt, line;
    std::cin >> fmt >> line;
    int dataBits = fmt[0] - '0', stopBits = fmt[2] - '0';
    char parity = fmt[1];
    int frameLen = 1 + dataBits + (parity == 'N' ? 0 : 1) + stopBits;
    long bytes = 0, errors = 0;
    std::size_t i = 0;
    while (i < line.size()) {
        if (line[i] == '1') {
            ++i;
            continue;
        }
        if (i + frameLen > line.size()) {
            std::cout << "incomplete\n";
            ++errors;
            break;
        }
        std::string f = line.substr(i, frameLen);
        unsigned value = 0;
        int ones = 0;
        for (int b = 0; b < dataBits; ++b) {
            if (f[1 + b] == '1') {
                value |= 1u << b;
                ++ones;
            }
        }
        std::size_t p = 1 + dataBits;
        bool parityOk = true;
        if (parity != 'N') {
            int total = ones + (f[p] == '1');
            parityOk = parity == 'E' ? total % 2 == 0 : total % 2 == 1;
            ++p;
        }
        bool stopOk = true;
        for (int s = 0; s < stopBits; ++s)
            if (f[p + s] == '0') stopOk = false;
        i += frameLen;
        if (!stopOk) {
            bool allZero = f.find('1') == std::string::npos;
            std::cout << (allZero ? "break" : "framing error") << '\n';
            ++errors;
            while (i < line.size() && line[i] == '0') ++i;   // wait for idle
            continue;
        }
        std::cout << "0x" << std::hex << std::uppercase << std::setw(2) << std::setfill('0') << value << std::dec;
        if (!parityOk) {
            std::cout << " parity error";
            ++errors;
        } else {
            ++bytes;
        }
        std::cout << '\n';
    }
    std::cout << "bytes " << bytes << " errors " << errors << '\n';
}
```

```hint
Once you see a start bit, take the whole frame (`1 + data + parity + stop` samples) at once and decode it field
by field.
```

```hint
After a framing error the receiver must not treat the remaining low samples as new start bits: skip until the
line returns to `1`.
```

```stdin
8N1
111010000010111001111110100000000010000000010001101111111111
```

```expected
0x41
0x7E
0x00
framing error
0xFF
bytes 4 errors 1
```

```stdin
8E1
0000100100101001011011000000000000000111010101010010101
```

```expected
0x48
0x69 parity error
break
0x55
incomplete
bytes 2 errors 3
```

```stdin
7O2
11011111101110010010010110000000011101111111111000000000001
```

```expected hidden
0x3F
framing error
0x00
0x7F parity error
break
bytes 2 errors 3
```
:::

:::exercise CAN arbitration and error confinement {hard}
Simulate CAN nodes competing for the bus: bitwise arbitration on the identifier and RTR bit, automatic
retransmission after errors, and the transmit error counter with error-passive and bus-off states.

**Input:** all lines describe the initial situation (nothing happens until the input is read):

- `msg NODE ID [rtr]`: append a frame to `NODE`'s transmit queue (FIFO). `ID` is an 11-bit hex identifier;
  `rtr` marks a remote frame, otherwise it's a data frame.
- `fail NODE K`: the next `K` frames that `NODE` sends after **winning** arbitration fail with a bit error.

**Rounds:** while any node that is not bus-off has a queued frame, run a round (numbered from 1). Every such node
transmits its queue head. The arbitration field is the 11 ID bits, MSB first, then the RTR bit (0 for data, 1
for remote). At each bit the bus carries the AND of the transmitted bits; a node that sends 1 and reads 0 loses
at that bit index (0..11) and stops.

- If one node is left, it wins. If it has pending failures, the frame fails: its TEC increases by 8 and the
  frame stays at the head of its queue. Otherwise the frame is delivered and removed, and TEC decreases by 1 (not
  below 0).
- If several nodes are left (identical ID and type), print a collision, and each of them removes its head frame
  (no TEC change).

**Output per round**, in this order:

- the winner: `R: NODE 0xIII data ok`, `R: NODE 0xIII rtr ok`, `R: NODE 0xIII data error TEC=T`, or
  `R: collision 0xIII NODES` with the colliding node names sorted and separated by spaces (IDs as 3 uppercase hex
  digits);
- then the losers sorted by losing bit index, then name: `R: NODE lost at bit K`;
- then the winner's state change, if any: `R: NODE error-passive` when TEC goes from below 128 to at least 128,
  `R: NODE error-active` when it goes back below 128, `R: NODE bus-off` when TEC exceeds 255 (the node then
  stops transmitting forever).

Finally, per node in order of first appearance: `NODE TEC=T STATE queued Q`, with `STATE` one of
`error-active`, `error-passive`, `bus-off`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
        std::string rest;
        std::getline(std::cin, rest);
    }
}
```

```cpp solution
#include <algorithm>
#include <deque>
#include <iomanip>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Frame {
    unsigned id;
    bool rtr;
};

struct Node {
    std::string name;
    std::deque<Frame> queue;
    int failures = 0, tec = 0;
    bool busOff = false;
};

std::string hex3(unsigned id) {
    std::ostringstream o;
    o << "0x" << std::hex << std::uppercase << std::setw(3) << std::setfill('0') << id;
    return o.str();
}

std::string state_of(const Node& n) {
    if (n.busOff) return "bus-off";
    return n.tec >= 128 ? "error-passive" : "error-active";
}

int main() {
    std::vector<Node> nodes;
    auto get = [&](const std::string& name) -> Node& {
        for (auto& n : nodes)
            if (n.name == name) return n;
        nodes.push_back(Node{name, {}, 0, 0, false});
        return nodes.back();
    };
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, name;
        if (!(in >> kind >> name)) continue;
        if (kind == "msg") {
            unsigned id;
            in >> std::hex >> id;
            std::string extra;
            bool rtr = static_cast<bool>(in >> extra) && extra == "rtr";
            get(name).queue.push_back({id, rtr});
        } else if (kind == "fail") {
            int k;
            in >> k;
            get(name).failures += k;
        }
    }
    for (int round = 1;; ++round) {
        std::vector<Node*> active;
        for (auto& n : nodes)
            if (!n.busOff && !n.queue.empty()) active.push_back(&n);
        if (active.empty()) break;
        std::vector<std::pair<int, std::string>> losers;
        for (int bit = 0; bit < 12 && active.size() > 1; ++bit) {
            auto sent = [&](Node* n) {
                const Frame& f = n->queue.front();
                return bit < 11 ? (f.id >> (10 - bit)) & 1u : (f.rtr ? 1u : 0u);
            };
            unsigned bus = 1;
            for (Node* n : active) bus &= sent(n);
            std::vector<Node*> still;
            for (Node* n : active) {
                if (sent(n) == 1 && bus == 0) losers.push_back({bit, n->name});
                else still.push_back(n);
            }
            active = still;
        }
        std::sort(losers.begin(), losers.end());
        const Frame f = active.front()->queue.front();
        std::string stateLine;
        if (active.size() > 1) {
            std::vector<std::string> names;
            for (Node* n : active) {
                names.push_back(n->name);
                n->queue.pop_front();
            }
            std::sort(names.begin(), names.end());
            std::cout << round << ": collision " << hex3(f.id);
            for (auto& s : names) std::cout << ' ' << s;
            std::cout << '\n';
        } else {
            Node& w = *active.front();
            std::string before = state_of(w);
            std::cout << round << ": " << w.name << ' ' << hex3(f.id) << (f.rtr ? " rtr " : " data ");
            if (w.failures > 0) {
                --w.failures;
                w.tec += 8;
                if (w.tec > 255) w.busOff = true;
                std::cout << "error TEC=" << w.tec << '\n';
            } else {
                w.queue.pop_front();
                w.tec = std::max(0, w.tec - 1);
                std::cout << "ok\n";
            }
            std::string after = state_of(w);
            if (after != before) stateLine = std::to_string(round) + ": " + w.name + ' ' + after + '\n';
        }
        for (auto& [bit, name] : losers) std::cout << round << ": " << name << " lost at bit " << bit << '\n';
        std::cout << stateLine;
    }
    for (auto& n : nodes)
        std::cout << n.name << " TEC=" << n.tec << ' ' << state_of(n) << " queued " << n.queue.size() << '\n';
}
```

```hint
Arbitrate one bit at a time over the 12-bit arbitration field. The bus value is the AND of what the remaining
nodes send; every node that sent 1 when the bus shows 0 drops out at that bit.
```

```hint
A failed frame stays at the head of the queue, so the same node competes with the same frame in the next round
(and may lose to a lower ID that was waiting).
```

```stdin
msg engine 0C0
msg brakes 020
msg dash 3FF
msg engine 0C0 rtr
msg dash 0C0 rtr
```

```expected
1: brakes 0x020 data ok
1: dash lost at bit 1
1: engine lost at bit 3
2: engine 0x0C0 data ok
2: dash lost at bit 1
3: engine 0x0C0 rtr ok
3: dash lost at bit 1
4: dash 0x3FF data ok
5: dash 0x0C0 rtr ok
engine TEC=0 error-active queued 0
brakes TEC=0 error-active queued 0
dash TEC=0 error-active queued 0
```

```stdin
msg a 100
msg b 101
fail a 2
msg c 7FF
msg c 7FF
```

```expected
1: a 0x100 data error TEC=8
1: c lost at bit 0
1: b lost at bit 10
2: a 0x100 data error TEC=16
2: c lost at bit 0
2: b lost at bit 10
3: a 0x100 data ok
3: c lost at bit 0
3: b lost at bit 10
4: b 0x101 data ok
4: c lost at bit 0
5: c 0x7FF data ok
6: c 0x7FF data ok
a TEC=15 error-active queued 0
b TEC=0 error-active queued 0
c TEC=0 error-active queued 0
```

```stdin
msg x 010
msg x 011
msg y 010
fail x 17
msg z 005 rtr
```

```expected hidden
1: z 0x005 rtr ok
1: x lost at bit 6
1: y lost at bit 6
2: collision 0x010 x y
3: x 0x011 data error TEC=8
4: x 0x011 data error TEC=16
5: x 0x011 data error TEC=24
6: x 0x011 data error TEC=32
7: x 0x011 data error TEC=40
8: x 0x011 data error TEC=48
9: x 0x011 data error TEC=56
10: x 0x011 data error TEC=64
11: x 0x011 data error TEC=72
12: x 0x011 data error TEC=80
13: x 0x011 data error TEC=88
14: x 0x011 data error TEC=96
15: x 0x011 data error TEC=104
16: x 0x011 data error TEC=112
17: x 0x011 data error TEC=120
18: x 0x011 data error TEC=128
18: x error-passive
19: x 0x011 data error TEC=136
20: x 0x011 data ok
x TEC=135 error-passive queued 0
y TEC=0 error-active queued 0
z TEC=0 error-active queued 0
```

```stdin
msg bad 001
fail bad 40
msg good 002
msg good 003
```

```expected hidden
1: bad 0x001 data error TEC=8
1: good lost at bit 9
2: bad 0x001 data error TEC=16
2: good lost at bit 9
3: bad 0x001 data error TEC=24
3: good lost at bit 9
4: bad 0x001 data error TEC=32
4: good lost at bit 9
5: bad 0x001 data error TEC=40
5: good lost at bit 9
6: bad 0x001 data error TEC=48
6: good lost at bit 9
7: bad 0x001 data error TEC=56
7: good lost at bit 9
8: bad 0x001 data error TEC=64
8: good lost at bit 9
9: bad 0x001 data error TEC=72
9: good lost at bit 9
10: bad 0x001 data error TEC=80
10: good lost at bit 9
11: bad 0x001 data error TEC=88
11: good lost at bit 9
12: bad 0x001 data error TEC=96
12: good lost at bit 9
13: bad 0x001 data error TEC=104
13: good lost at bit 9
14: bad 0x001 data error TEC=112
14: good lost at bit 9
15: bad 0x001 data error TEC=120
15: good lost at bit 9
16: bad 0x001 data error TEC=128
16: good lost at bit 9
16: bad error-passive
17: bad 0x001 data error TEC=136
17: good lost at bit 9
18: bad 0x001 data error TEC=144
18: good lost at bit 9
19: bad 0x001 data error TEC=152
19: good lost at bit 9
20: bad 0x001 data error TEC=160
20: good lost at bit 9
21: bad 0x001 data error TEC=168
21: good lost at bit 9
22: bad 0x001 data error TEC=176
22: good lost at bit 9
23: bad 0x001 data error TEC=184
23: good lost at bit 9
24: bad 0x001 data error TEC=192
24: good lost at bit 9
25: bad 0x001 data error TEC=200
25: good lost at bit 9
26: bad 0x001 data error TEC=208
26: good lost at bit 9
27: bad 0x001 data error TEC=216
27: good lost at bit 9
28: bad 0x001 data error TEC=224
28: good lost at bit 9
29: bad 0x001 data error TEC=232
29: good lost at bit 9
30: bad 0x001 data error TEC=240
30: good lost at bit 9
31: bad 0x001 data error TEC=248
31: good lost at bit 9
32: bad 0x001 data error TEC=256
32: good lost at bit 9
32: bad bus-off
33: good 0x002 data ok
34: good 0x003 data ok
bad TEC=256 bus-off queued 1
good TEC=0 error-active queued 0
```
:::

Go deeper: [UART, SPI and I2C](#/learn/rt-communication-protocols/uart-spi-and-i2c) and
[CAN bus](#/learn/rt-communication-protocols/can-bus) in the RTOS track.
