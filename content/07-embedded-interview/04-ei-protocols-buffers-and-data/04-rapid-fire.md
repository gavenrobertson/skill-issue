---
title: "Protocols, Buffers and Data: Rapid Fire"
summary: Thirty-plus quick questions on UART, SPI, I2C and CAN, ring buffers and DMA, framing, CRCs and byte order - the short-answer round you should be able to answer in seconds.
---

Short questions, short answers, the way a phone screen runs them. Do the whole page in one sitting, note
every miss, and reread that section of the lesson. Repeat in two days and again before the interview.

## UART

:::quiz
What level is the UART start bit, and what level does the line idle at?

- [x] Start bit 0, idle 1
- [ ] Start bit 1, idle 0
- [ ] Start bit 1, idle 1
- [ ] It depends on the parity setting

The line idles high (mark), and the falling edge of the start bit is what the receiver synchronizes on.
:::

:::quiz
Which data bit does a UART send first?

- [x] The least significant bit
- [ ] The most significant bit
- [ ] It's configurable on every UART and has no default
- [ ] The parity bit

UARTs send LSB first. SPI and I2C are usually MSB first.
:::

:::quiz
How long does one 8N1 byte take at 57600 baud?

- [ ] 17.4 us
- [ ] 139 us
- [x] About 174 us
- [ ] About 1.74 ms

10 bit times: `10 / 57600 s = 173.6 us`.
:::

:::quiz
The UART reports an **overrun** error. What happened?

- [ ] The stop bit was read as 0
- [x] A new byte was completely received before software read the previous one, so a byte was lost
- [ ] The parity bit didn't match
- [ ] The baud rates differ by more than 5%

The receive register (or FIFO) was full. The fix is faster servicing: a higher interrupt priority, a FIFO, or
DMA.
:::

:::quiz
What is the main advantage of RS-485 over RS-232?

- [ ] It's full duplex on two wires
- [x] Differential signalling: long cables, noise immunity, and many devices on one bus
- [ ] It doesn't need a transceiver
- [ ] It has a built-in clock line

RS-485 reaches about 1200 m and supports multi-drop (Modbus RTU, DMX). The usual two-wire form is half duplex,
so firmware toggles a driver-enable pin.
:::

## SPI

:::quiz
How many signal wires does a standard 4-wire SPI bus with 3 slaves need?

- [ ] 4
- [ ] 5
- [x] 6
- [ ] 12

SCLK, MOSI and MISO are shared; each slave needs its own chip select: `3 + 3 = 6`.
:::

:::quiz
In SPI mode 0, what is the clock level when the bus is idle?

- [x] Low
- [ ] High
- [ ] High impedance
- [ ] It toggles continuously

Mode 0 is `CPOL = 0` (idle low), `CPHA = 0` (sample on the rising, leading edge).
:::

:::quiz
SPI has no acknowledge. How does firmware usually check that a device is present and wired correctly?

- [ ] It checks for a NACK on MISO
- [x] It reads an identification register (a "WHO_AM_I" or JEDEC ID) and compares it with the expected value
- [ ] It measures the CS line
- [ ] It can't

With no device, MISO usually reads all 0s or all 1s. A known ID value proves the link works, including the SPI
mode.
:::

:::quiz
A chip select stays low between two transactions meant for different commands, and the device ignores the
second one. Why?

- [ ] SPI requires a delay of one byte between commands
- [x] Many devices start a new command only on the falling edge of CS, so the second command was taken as more data of the first
- [ ] The clock polarity changed
- [ ] MISO was not tri-stated

CS framing matters: the device's state machine resets when CS goes high.
:::

## I2C

:::quiz
How many 7-bit I2C addresses are normally usable for devices?

- [ ] 128
- [x] 112
- [ ] 127
- [ ] 256

16 addresses are reserved (`0x00`-`0x07` for general call, START byte, CBUS and others, `0x78`-`0x7F` for
10-bit addressing and future use).
:::

:::quiz
Why does a register read use a **repeated START** between the write of the register number and the read?

- [ ] Because a STOP would reset the register pointer in every device
- [x] It keeps the bus, so no other master can start a transaction between the two parts
- [ ] It doubles the speed
- [ ] A STOP can't be followed by a read

Many devices also accept a STOP there, but the repeated START makes the write-then-read atomic on a multi-master
bus.
:::

:::quiz
After an MCU reset in the middle of a transfer, SDA is stuck low. What's the standard recovery?

- [ ] Power-cycle the whole board
- [x] Toggle SCL (up to 9 pulses) until the slave releases SDA, then generate a STOP
- [ ] Drive SDA high with a push-pull output
- [ ] Send a NACK

The slave is still in the middle of sending a byte. Clocking it out lets it finish and release the line.
:::

:::quiz
At 400 kHz, I2C communication fails intermittently, and a scope shows slowly rising, rounded edges. What's the
likely fix?

- [ ] Larger pull-up resistors
- [x] Smaller pull-up resistors (or less bus capacitance)
- [ ] Switching SDA to push-pull
- [ ] Increasing the clock to 1 MHz

The rise time is about `R * C`. A smaller resistor charges the bus capacitance faster, at the cost of more
current when the line is low.
:::

:::quiz
How long does one byte (including its ACK bit) take on a 100 kHz I2C bus?

- [ ] 80 us
- [x] 90 us
- [ ] 100 us
- [ ] 10 us

9 clocks per byte at 10 us each.
:::

## CAN

:::quiz
On a CAN bus, which logical value is dominant?

- [x] 0
- [ ] 1
- [ ] Neither: the bus is symmetric
- [ ] It depends on the transceiver

Dominant (0) overrides recessive (1). That's what makes bitwise arbitration work.
:::

:::quiz
How many identifier bits do standard and extended CAN frames have?

- [ ] 8 and 16
- [x] 11 and 29
- [ ] 11 and 32
- [ ] 16 and 29

CAN 2.0A uses 11-bit IDs, CAN 2.0B adds an 18-bit extension for 29 bits.
:::

:::quiz
What is the maximum data payload of a classic CAN frame, and of a CAN FD frame?

- [ ] 8 and 16 bytes
- [x] 8 and 64 bytes
- [ ] 64 and 256 bytes
- [ ] 4 and 8 bytes

Classic CAN carries 0 to 8 data bytes; CAN FD up to 64, with a faster bit rate in the data phase.
:::

:::quiz
Who sets the ACK bit on a successfully transmitted CAN frame?

- [ ] The node the message is addressed to
- [x] Any node that received the frame correctly
- [ ] The transmitter itself
- [ ] The bus master

CAN has no destination address. A missing ACK means no other node received it correctly, which is typical when
a node is alone on the bus (or the bit rate is wrong).
:::

:::quiz
A CAN node's transmit error counter reaches 128. What is its state?

- [ ] Error active
- [x] Error passive
- [ ] Bus off
- [ ] Reset

Error passive from 128; bus off above 255.
:::

## Ring buffers and DMA

:::quiz
A ring buffer has capacity 64 and free-running counters. What mask turns a counter into a slot index?

- [ ] `64`
- [x] `63` (`0x3F`)
- [ ] `0x40`
- [ ] `65`

`counter & (N - 1)` for a power-of-two `N`.
:::

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    std::uint32_t head = 2, tail = 0xFFFFFFFEu;
    std::cout << head - tail << ' ' << ((head - tail) & 7u) << '\n';
}
```

- [ ] `-4294967292 4`
- [x] `4 4`
- [ ] `4294967300 4`
- [ ] `4 0`

32-bit unsigned subtraction wraps: `2 - 0xFFFFFFFE = 4` modulo `2^32`. No promotion problem here, because
`std::uint32_t` is not narrower than `int`.
:::

:::quiz
Why isn't a `volatile` head index enough to make an ISR-to-task ring buffer correct?

- [ ] `volatile` variables can't be indices
- [x] The compiler may move the non-volatile write of the element after the volatile write of `head`
- [ ] `volatile` makes the ISR slower
- [ ] It is enough on any single-core MCU

`volatile` only orders volatile accesses among themselves. A release store on an atomic (or a compiler barrier)
orders the element write before the index update.
:::

:::quiz
What does the DMA half-transfer interrupt let you do with a circular buffer?

- [ ] Stop the DMA halfway
- [x] Process the first half while the DMA fills the second half
- [ ] Change the buffer size on the fly
- [ ] Double the DMA throughput

Half-transfer and transfer-complete interrupts turn one circular buffer into a ping-pong pair.
:::

:::quiz
A DMA channel in circular mode reaches the end of its buffer. What happens?

- [ ] It stops and waits for software
- [x] It reloads the start address and count and continues from the beginning
- [ ] It raises a bus fault
- [ ] It reverses direction

That's what makes it suitable for continuous streams such as ADC sampling or UART reception.
:::

:::quiz
Before starting a DMA **transmit** from a cacheable buffer on a Cortex-M7, what must software do?

- [x] Clean (flush) the buffer's cache lines so RAM holds the latest data
- [ ] Invalidate the buffer's cache lines
- [ ] Disable the cache
- [ ] Nothing: the DMA reads through the cache

The CPU's writes may still sit in the write-back cache. Clean before transmit, invalidate after receive.
:::

## Framing, CRCs and byte order

:::quiz
What is the CRC-32 (the zip/Ethernet variant) of the ASCII string `"123456789"`?

- [ ] `0x29B1`
- [x] `0xCBF43926`
- [ ] `0xFFFFFFFF`
- [ ] `0x4B37`

The standard check value. `0x29B1` is CRC-16/CCITT-FALSE and `0x4B37` is CRC-16/MODBUS.
:::

:::quiz
Which byte is the SLIP frame delimiter (`END`)?

- [ ] `0x00`
- [ ] `0x7E`
- [x] `0xC0`
- [ ] `0xDB`

`0xDB` is SLIP's escape byte; `0x7E` is the HDLC flag; `0x00` is the COBS delimiter.
:::

:::quiz
What is the XOR checksum of the bytes `12 34 12 34`, and what does it show?

- [ ] `0x46`: XOR checksums are strong
- [x] `0x00`: identical byte pairs cancel, so the checksum can't see them
- [ ] `0x8C`
- [ ] `0xFF`

`0x12 ^ 0x34 ^ 0x12 ^ 0x34 = 0`. Any even number of flips in the same bit position goes unnoticed.
:::

:::quiz
On a little-endian host, what does this print?

```cpp
#include <cstdint>
#include <cstdio>
int main() {
    std::uint16_t v = 0xABCD;
    const auto* p = reinterpret_cast<const unsigned char*>(&v);
    std::printf("%02X%02X\n", p[0], p[1]);
}
```

- [ ] `ABCD`
- [x] `CDAB`
- [ ] `00CD`
- [ ] It's undefined behaviour

Inspecting any object through `unsigned char*` is allowed. Little-endian puts the low byte `CD` first.
:::

:::quiz
Why do careful decoders write `std::uint32_t{p[0]} << 24` instead of `p[0] << 24` for a `std::uint8_t* p`?

- [ ] It's faster
- [x] `p[0]` is promoted to `int`, and shifting `0x80` or more into bit 31 overflowed `int` (undefined before C++20) and gives a negative value
- [ ] `<<` doesn't work on `std::uint8_t`
- [ ] The cast changes the byte order

Widen to the unsigned target type first, then shift. C++20 defined signed left shifts, but the intermediate is
still a negative `int`.
:::

:::quiz
Which C++ facility tells you the host byte order at compile time?

- [ ] `std::byteswap`
- [x] `std::endian::native` (C++20, in `<bit>`)
- [ ] `htonl`
- [ ] `sizeof(int)`

`std::byteswap` (C++23) swaps bytes; `htonl` is POSIX and converts at run time.
:::

:::quiz
A byte-at-a-time parser sees a gap longer than the inter-byte timeout in the middle of a frame. What should it
do?

- [ ] Keep waiting for the rest of the frame
- [x] Discard the partial frame and go back to hunting for a start byte
- [ ] Assume the missing bytes are zero
- [ ] Request a retransmission of the whole stream

The timeout is the resync mechanism: a sender doesn't pause mid-frame, so a gap means something was lost.
:::

:::quiz
Which errors can slip past a 16-bit CRC?

- [ ] A single flipped bit
- [ ] A burst of 10 corrupted bits
- [x] Some error patterns spread over more than 16 bits (about 1 in 65536 of random corruptions)
- [ ] An odd number of bit errors, with a polynomial divisible by `x + 1`

All bursts up to the width and all single-bit errors are guaranteed to be caught; beyond that, detection is
probabilistic.
:::
