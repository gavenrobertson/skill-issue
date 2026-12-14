---
title: Drivers, HALs and Host Testing
summary: Memory-mapped register blocks, read-modify-write and clear-on-read hazards, an interrupt-driven UART driver with software ring buffers, hardware abstraction layers, and how to test drivers on the host against fake registers and simulated peripherals.
---

A **driver** is the code that turns a peripheral's registers into an API the rest of the firmware can use
without knowing about bits: `uart.write("hello")` instead of "wait for bit 7 of the status register, then
store to offset 4". This lesson writes one against a simulated UART, which is also how you test real
drivers without hardware.

## Register blocks

Peripherals appear as **memory-mapped registers** at fixed addresses. The idiomatic C/C++ view is a
struct overlaid on the address, with `volatile` members so every access really happens:

```cpp
// Target code: an STM32-style USART register block (offsets from the reference manual).
struct UsartRegs {
    volatile std::uint32_t SR;     // 0x00 status
    volatile std::uint32_t DR;     // 0x04 data (write = transmit, read = receive)
    volatile std::uint32_t BRR;    // 0x08 baud rate
    volatile std::uint32_t CR1;    // 0x0C control 1
    volatile std::uint32_t CR2;    // 0x10 control 2
    volatile std::uint32_t CR3;    // 0x14 control 3
};
static_assert(offsetof(UsartRegs, CR1) == 0x0C);

inline UsartRegs* const USART2 = reinterpret_cast<UsartRegs*>(0x4000'4400);

namespace sr  { constexpr std::uint32_t TXE = 1u << 7, TC = 1u << 6, RXNE = 1u << 5, ORE = 1u << 3; }
namespace cr1 { constexpr std::uint32_t UE = 1u << 13, TXEIE = 1u << 7, RXNEIE = 1u << 5, TE = 1u << 3, RE = 1u << 2; }
```

(`reinterpret_cast` of an integer to a pointer is not allowed in a `constexpr` variable, hence the
`inline const`. CMSIS headers use a macro for the same thing.)

Registers are not memory, and their side effects bite:

- **Read-modify-write is not atomic.** `USART2->CR1 |= cr1::TXEIE;` is a load, an OR and a store. If an
  ISR modifies the same register in between, one update is lost: protect it with a critical section, or
  use hardware set/clear registers where the chip has them (GPIO `BSRR` on STM32, `SET`/`CLR` aliases on
  NXP parts) and bit-banding on Cortex-M3/M4.
- **Reads can have side effects.** On many UARTs reading `DR` clears `RXNE`, and the sequence "read SR then
  read DR" clears the overrun flag. A debugger window showing the registers can clear flags just by
  reading them.
- **Write-1-to-clear** flags (W1C) are cleared by writing a 1; `REG |= FLAG` on a W1C register clears
  **every** flag that was set. Write only the bit you mean: `REG = FLAG`.
- **Reserved bits** must often be written with their reset value: read-modify-write preserves them,
  plain writes may not.

## An interrupt-driven UART driver

The classic structure: software ring buffers decouple the application from the byte rate.

```cpp
// Target code: TX half of an interrupt-driven UART driver.
class Uart {
public:
    std::size_t write(std::span<const std::uint8_t> data) {     // task context, never blocks
        std::size_t n = 0;
        while (n < data.size() && tx_.push(data[n])) ++n;
        CriticalSection cs;                                     // CR1 is also written by the ISR
        regs_->CR1 |= cr1::TXEIE;                               // "interrupt me when DR is empty"
        return n;                                               // caller learns how much fit
    }
    void irq() {                                                // called from USART2_IRQHandler
        if ((regs_->SR & sr::TXE) && (regs_->CR1 & cr1::TXEIE)) {
            if (auto b = tx_.pop()) regs_->DR = *b;             // writing DR clears TXE
            else regs_->CR1 &= ~cr1::TXEIE;                     // nothing left: stop the interrupt
        }
        if (regs_->SR & sr::RXNE) {
            std::uint8_t b = static_cast<std::uint8_t>(regs_->DR);    // reading DR clears RXNE
            if (!rx_.push(b)) ++rxDropped_;
        }
    }
private:
    UsartRegs* regs_;
    SpscRing<std::uint8_t, 256> tx_, rx_;                       // from the earlier lesson
    std::uint32_t rxDropped_ = 0;
};
```

The key trick is `TXEIE`. `TXE` is a **level**: it stays set as long as the data register is empty, so with
`TXEIE` set the interrupt fires again and again. The driver turns it on when it has data and off when the
ring is empty; otherwise the CPU would be stuck re-entering an ISR with nothing to send.

## Hardware abstraction layers

Real code bases put layers between the application and the registers:

| Layer | Example |
| --- | --- |
| Application | "send a telemetry frame" |
| Device driver API | `uart_write()`, Zephyr's `uart_poll_out`/`uart_irq_*`, CMSIS-Driver `ARM_USART_Send` |
| HAL / low-level layer | STM32 HAL and LL drivers, NXP MCUXpresso SDK, Nordic nrfx |
| Registers | CMSIS device headers (`USART2->CR1`) |

Zephyr goes further: the hardware description lives in a **devicetree**, and drivers are bound to it at
build time, so the same application binary logic runs on boards with different pin and peripheral
assignments.

A HAL buys portability and saves you from reading every register description, at the cost of code size,
sometimes surprising latency (vendor HAL ISRs can be long), and an abstraction that may not expose the one
feature you need. Plenty of production firmware uses the vendor's thin LL layer or raw registers for hot
paths and the HAL elsewhere.

## Testing drivers on the host

Driver logic (ring buffers, state machines, error handling, the `TXEIE` dance) is ordinary code; only
the register accesses touch hardware. Make the register block a **parameter** and you can run that logic
on your PC thousands of times per second:

1. **Fake registers:** in a test, the driver gets a pointer to a plain `UsartRegs` object in RAM instead of
   `0x40004400`. The test pre-loads status bits and checks what the driver wrote. Cheap, but a plain struct
   cannot model side effects such as "reading DR clears RXNE".
2. **Simulated peripheral:** the driver accesses registers through a small interface (or a template
   parameter) that the test implements with a model: a write to `DR` pushes into a simulated FIFO, the model
   clears `TXE`, and a simulated clock shifts bytes out. This is what the exercise below builds.
3. **On target**: the same tests cross-compiled and run on the board, then hardware-in-the-loop tests
   (next module).

```cpp run
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

struct UsartRegs { std::uint32_t SR, DR, BRR, CR1; };   // on the host: plain memory

// A register-access policy that logs every write: the test's window into the driver.
struct LoggingRegs {
    UsartRegs r{};
    std::vector<std::string> log;
    void write(const char* name, std::uint32_t& reg, std::uint32_t v) {
        reg = v;
        log.push_back(std::string(name) + " <- " + std::to_string(v));
    }
};

// Driver code under test: written once, used with real or logging registers.
template <typename Regs>
void uartInit(Regs& regs, std::uint32_t clockHz, std::uint32_t baud) {
    regs.write("CR1", regs.r.CR1, 0);                                  // disable while configuring
    regs.write("BRR", regs.r.BRR, (clockHz + baud / 2) / baud);        // rounded divider
    regs.write("CR1", regs.r.CR1, (1u << 13) | (1u << 3) | (1u << 2)); // UE | TE | RE
}

int main() {
    LoggingRegs fake;
    uartInit(fake, 16'000'000, 115'200);
    for (const std::string& line : fake.log) std::cout << line << '\n';
    std::cout << (fake.r.BRR == 139 ? "PASS" : "FAIL") << ": BRR for 115200 baud at 16 MHz\n";
}
```

```output
CR1 <- 0
BRR <- 139
CR1 <- 8204
PASS: BRR for 115200 baud at 16 MHz
```

> **Tip:** Keep the hardware-specific layer as thin as possible and push every decision into
> hardware-independent code. The thinner the layer you can't test on the host, the fewer bugs you will
> chase with a debugger attached.

:::quiz
A status register has write-1-to-clear flags. The driver wants to clear only the `TC` flag (bit 6). Which
is correct?

- [ ] `regs->ICR |= (1u << 6);`
- [x] `regs->ICR = (1u << 6);`
- [ ] `regs->ICR &= ~(1u << 6);`
- [ ] `regs->ICR = 0;`

`|=` reads the register (all set flags read as 1) and writes them all back as 1, clearing every flag. With
W1C semantics, writing 0 to a bit has no effect, so a plain store of the one bit clears exactly that flag.
:::

:::quiz
An interrupt-driven UART driver enables `TXEIE` in `write()` but never disables it. The TX ring runs
empty. What happens?

- [ ] Nothing: the interrupt only fires on the empty transition
- [x] The ISR keeps firing because TXE stays set, starving everything less urgent
- [ ] The UART sends 0x00 bytes
- [ ] The hardware disables the interrupt automatically

TXE is a level that stays asserted while the data register is empty. With its interrupt enabled, the
NVIC sees a pending request again each time the ISR returns.
:::

:::exercise Register field helpers {easy}
Implement the bit-field helpers every driver needs, on a simulated 32-bit register.

**Input:** commands, one per line; the register starts at `0`:

- `set POS WIDTH VALUE`: write `VALUE` into the field of `WIDTH` bits starting at bit `POS`, leaving the
  other bits unchanged. If `VALUE` does not fit in `WIDTH` bits, print `error: VALUE does not fit in WIDTH bits`
  and change nothing.
- `get POS WIDTH`: print the field's value in decimal.
- `bitset BIT`, `bitclear BIT`, `bittoggle BIT`: set, clear or toggle one bit.
- `show`: print the register as `0x` followed by 8 uppercase hex digits.

`POS + WIDTH <= 32` and `1 <= WIDTH <= 32` always hold.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::uint32_t reg = 0;
    std::string cmd;
    while (std::cin >> cmd) {
    }
    (void)reg;
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

std::uint32_t fieldMask(unsigned width) { return width >= 32 ? 0xFFFFFFFFu : (1u << width) - 1; }

int main() {
    std::uint32_t reg = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "set") {
            unsigned pos, width;
            std::uint64_t value;
            std::cin >> pos >> width >> value;
            if (value > fieldMask(width)) {
                std::cout << "error: " << value << " does not fit in " << width << " bits\n";
                continue;
            }
            std::uint32_t mask = fieldMask(width) << pos;
            reg = (reg & ~mask) | ((static_cast<std::uint32_t>(value) << pos) & mask);
        } else if (cmd == "get") {
            unsigned pos, width;
            std::cin >> pos >> width;
            std::cout << ((reg >> pos) & fieldMask(width)) << '\n';
        } else if (cmd == "bitset" || cmd == "bitclear" || cmd == "bittoggle") {
            unsigned bit;
            std::cin >> bit;
            std::uint32_t m = 1u << bit;
            if (cmd == "bitset") reg |= m;
            else if (cmd == "bitclear") reg &= ~m;
            else reg ^= m;
        } else if (cmd == "show") {
            char buf[16];
            std::snprintf(buf, sizeof buf, "0x%08X", static_cast<unsigned>(reg));
            std::cout << buf << '\n';
        }
    }
}
```

```hint
The field mask is `((1 << WIDTH) - 1) << POS`, but `1u << 32` is undefined behaviour: handle `WIDTH == 32`
separately (the mask is all ones).
```

```hint
Clear the field first, then OR in the new value: `reg = (reg & ~mask) | (value << pos);`.
```

```stdin
set 12 2 2
set 0 4 9
show
get 12 2
get 0 4
bitset 31
bittoggle 0
show
set 4 3 8
bitclear 31
show
```

```expected
0x00002009
2
9
0x80002008
error: 8 does not fit in 3 bits
0x00002008
```

```stdin
set 0 32 4294967295
show
set 8 8 0
show
get 0 32
get 24 8
bittoggle 31
get 28 4
set 0 32 4294967296
```

```expected hidden
0xFFFFFFFF
0xFFFF00FF
4294902015
255
7
error: 4294967296 does not fit in 32 bits
```

```checks
must <<\s*pos|<<\s*\w*[Pp]os :: Shift the mask and value into position.
```
:::

:::exercise Interrupt-driven UART on a simulated peripheral {hard}
Write both a simulated UART transmitter (with a hardware TX FIFO and a shift register) and an
interrupt-driven driver for it, and run them from an event script.

**Input:** the first line is `uart fifo F baud B ring C`: hardware FIFO depth `F >= 1`, `B >= 1` ticks to
shift out one byte, software TX ring capacity `C >= 1`. Then events `T write TEXT` (non-decreasing `T`;
`TEXT` has no spaces).

**Peripheral:** a FIFO of up to `F` bytes and a shifter that is idle or sending one byte. `TXE` is "FIFO has
space" (`size < F`). A byte written to the data register goes into the FIFO; whenever the shifter is idle
and the FIFO is not empty, the FIFO's oldest byte moves into the shifter immediately, finishing `B` ticks
later.

**Driver:** `write(TEXT)` copies as many bytes as fit into the software ring (capacity `C`), prints
`T write A/L` (accepted / length), and sets `TXEIE`. The ISR runs while `TXEIE && TXE`; each entry either
moves one byte from the ring to the data register or, if the ring is empty, clears `TXEIE` and prints
`T txeie off`.

**At each tick `T`, in this order:**

1. If the shifter finishes a byte at `T`, the byte goes on the wire; then the shifter loads the next byte
   from the FIFO if there is one.
2. Apply the writes at `T` in input order.
3. Run ISR entries while `TXEIE` and `TXE` (each entry counted).

Ticks run from 0 until the last event has been applied and everything is idle (ring and FIFO empty,
shifter idle, `TXEIE` clear).

**Output:** the lines above, then `wire TEXT` (every byte that went on the wire, in order; `wire -` if none),
`last byte at T` (`-` if none) and `isr entries E`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    int fifo, baud, ring;
    std::cin >> w >> w >> fifo >> w >> baud >> w >> ring;
    std::cout << "wire -\nlast byte at -\nisr entries 0\n";
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <optional>
#include <string>
#include <vector>

// The simulated peripheral.
class SimUart {
public:
    SimUart(std::size_t depth, long ticksPerByte) : depth_(depth), ticks_(ticksPerByte) {}
    bool txe() const { return fifo_.size() < depth_; }
    void writeDR(char b, long now) {
        fifo_.push_back(b);
        load(now);
    }
    // Advance to tick `now`: a byte may complete.
    void tick(long now) {
        if (shifting_ && doneAt_ == now) {
            wire_ += shifter_;
            last_ = now;
            shifting_ = false;
            load(now);
        }
    }
    bool idle() const { return !shifting_ && fifo_.empty(); }
    const std::string& wire() const { return wire_; }
    std::optional<long> last() const { return last_; }
private:
    void load(long now) {
        if (shifting_ || fifo_.empty()) return;
        shifter_ = fifo_.front();
        fifo_.pop_front();
        shifting_ = true;
        doneAt_ = now + ticks_;
    }
    std::size_t depth_;
    long ticks_;
    std::deque<char> fifo_;
    bool shifting_ = false;
    char shifter_ = 0;
    long doneAt_ = 0;
    std::string wire_;
    std::optional<long> last_;
};

// The driver.
class UartDriver {
public:
    UartDriver(SimUart& hw, std::size_t cap) : hw_(hw), cap_(cap) {}
    void write(const std::string& text, long now) {
        std::size_t n = 0;
        while (n < text.size() && ring_.size() < cap_) ring_.push_back(text[n++]);
        std::cout << now << " write " << n << '/' << text.size() << '\n';
        txeie_ = true;
    }
    void serviceInterrupts(long now) {
        while (txeie_ && hw_.txe()) {
            ++entries_;
            if (ring_.empty()) {
                txeie_ = false;
                std::cout << now << " txeie off\n";
            } else {
                hw_.writeDR(ring_.front(), now);
                ring_.pop_front();
            }
        }
    }
    bool idle() const { return ring_.empty() && !txeie_; }
    long entries() const { return entries_; }
private:
    SimUart& hw_;
    std::size_t cap_;
    std::deque<char> ring_;
    bool txeie_ = false;
    long entries_ = 0;
};

int main() {
    std::string w;
    std::size_t fifo, ring;
    long baud;
    std::cin >> w >> w >> fifo >> w >> baud >> w >> ring;
    std::vector<std::pair<long, std::string>> events;
    long t;
    std::string text;
    while (std::cin >> t >> w >> text) events.push_back({t, text});

    SimUart hw(fifo, baud);
    UartDriver drv(hw, ring);
    std::size_t next = 0;
    for (long now = 0; next < events.size() || !hw.idle() || !drv.idle(); ++now) {
        hw.tick(now);
        while (next < events.size() && events[next].first == now) drv.write(events[next++].second, now);
        drv.serviceInterrupts(now);
    }
    std::cout << "wire " << (hw.wire().empty() ? "-" : hw.wire()) << '\n';
    std::cout << "last byte at " << (hw.last() ? std::to_string(*hw.last()) : "-") << '\n';
    std::cout << "isr entries " << drv.entries() << '\n';
}
```

```hint
Write two classes: `SimUart` (FIFO, shifter, `txe()`, `writeDR()`, `tick()`) and `UartDriver` (ring,
`TXEIE`, `write()`, the ISR loop). The driver may only use the peripheral through `txe()` and `writeDR()`,
like real code only uses registers.
```

```hint
The shifter loads from the FIFO in two places: when a byte finishes (step 1) and when a byte is written
while the shifter is idle. Both happen "immediately", at the same tick.
```

```stdin
uart fifo 2 baud 3 ring 8
0 write hello
```

```expected
0 write 5/5
9 txeie off
wire hello
last byte at 15
isr entries 6
```

```stdin
uart fifo 1 baud 2 ring 4
0 write abcdef
1 write XY
4 write Z
```

```expected
0 write 4/6
1 write 2/2
4 write 1/1
12 txeie off
wire abcdXYZ
last byte at 14
isr entries 8
```

```stdin
uart fifo 4 baud 1 ring 2
0 write ab
0 write cd
2 write ef
10 write g
```

```expected hidden
0 write 2/2
0 write 0/2
0 txeie off
2 write 2/2
2 txeie off
10 write 1/1
10 txeie off
wire abefg
last byte at 11
isr entries 8
```

```checks
must class|struct :: Model the peripheral and the driver as separate types.
```
:::
