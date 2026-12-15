---
title: "Mock Interview 1: Drivers and Buses"
summary: Day 28 - a full simulated 60-minute embedded C++ interview - a 10-question screening round, a GPIO driver against simulated registers (medium), an I2C logic-analyzer trace decoder (hard), a smart-lock firmware design question with a model answer, and the scorecard interviewers fill in.
---

Run this as a real interview: set a timer, close the lessons, talk out loud (record yourself if you can),
and only read the hints and the model answer afterwards. This loop is typical of a mid-level role at a
company that builds devices: one interviewer, one hour, a little of everything.

## Timing plan

| Minutes | Segment | What to aim for |
| --- | --- | --- |
| 0-3 | Introductions | Your 60-second summary: current role, the product, what you own |
| 3-12 | Screening questions | 10 quick answers, under a minute each |
| 12-27 | Coding 1 (medium) | Clarify, code, test out loud in 15 minutes |
| 27-45 | Coding 2 (hard) | List the edge cases first; working code beats perfect code |
| 45-57 | Design | Requirements, block diagram, tasks, failure modes |
| 57-60 | Your questions | Two prepared questions |

## Screening round

Answer each in under a minute, out loud, before you click.

:::quiz
What does `volatile` guarantee for a memory-mapped register access?

- [x] Every access in the source is performed, in order relative to other volatile accesses, and not cached in a register
- [ ] The access is atomic
- [ ] The access is ordered with respect to non-volatile memory accesses
- [ ] Other cores see the write immediately

`volatile` stops the compiler from removing, merging or reordering volatile accesses. It gives no
atomicity, no ordering against ordinary variables and no hardware memory barrier.
:::

:::quiz
What does `const volatile std::uint32_t* const STATUS` describe?

- [ ] A constant that the compiler may fold
- [x] A fixed pointer to a read-only register whose value can change by itself (a hardware status register)
- [ ] A contradiction that doesn't compile
- [ ] A register the program writes but never reads

`const`: this code must not write it. `volatile`: it changes outside the program's control, so every read
goes to the hardware. The trailing `const` makes the pointer itself fixed.
:::

:::quiz
Which of these belong in an ISR? (Select all that apply.)

- [x] Clearing the interrupt flag
- [x] Copying the received byte into a ring buffer
- [ ] Formatting a log message with `printf`
- [ ] Waiting for a mutex

Keep ISRs short and non-blocking: acknowledge, move data, signal a task. `printf` is slow and often not
reentrant; blocking calls are illegal in ISRs in most RTOSes (use the `FromISR` APIs to signal).
:::

:::quiz
A local `static int count = 0;` inside a function on a microcontroller lives where?

- [ ] On the stack
- [x] In `.bss` (static storage), initialized once by the startup code
- [ ] In flash
- [ ] On the heap

Function-local statics have static storage duration: zero-initialized ones go in `.bss`, which the
startup code clears before `main`. (A non-trivial initializer would run on the first call, with a
thread-safe guard unless `-fno-threadsafe-statics` is used.)
:::

:::quiz
Where does `static const std::uint16_t table[256] = {...};` typically end up on a Cortex-M?

- [ ] Copied into RAM at startup
- [x] In flash (`.rodata`), read directly without using RAM
- [ ] On the stack
- [ ] In EEPROM

Constant data with constant initializers is placed in `.rodata`, which the linker script puts in flash.
Drop the `const` and it moves to `.data`, costing both flash (initial values) and RAM.
:::

:::quiz
What do I2C's ACK and NACK bits mean?

- [ ] ACK is sent by the master after every byte
- [x] After each byte, the receiver pulls SDA low (ACK) to accept it; leaving it high (NACK) signals no device at that address, a refused byte, or the master ending a read
- [ ] NACK means a bus collision
- [ ] They are optional in fast mode

The receiver of the byte drives the 9th bit. A master reading data NACKs the last byte it wants before
the STOP.
:::

:::quiz
A sensor's datasheet says SPI mode 3. What are CPOL and CPHA?

- [ ] CPOL=0, CPHA=0
- [ ] CPOL=0, CPHA=1
- [ ] CPOL=1, CPHA=0
- [x] CPOL=1, CPHA=1

Mode = `CPOL * 2 + CPHA`. Mode 3: the clock idles high and data is sampled on the second (rising) edge.
A mode mismatch typically gives data shifted by one bit.
:::

:::quiz
Why do many embedded C++ codebases compile with `-fno-exceptions -fno-rtti`?

- [ ] Exceptions don't work on ARM
- [x] To avoid the code size of unwind tables and runtime support, and the non-deterministic cost of throwing
- [ ] Because RTTI makes virtual functions slower
- [ ] Because the C++ standard forbids exceptions in embedded code

Exception support pulls in unwinding code and tables (tens of KB) and throwing has unbounded time. Errors
are returned instead (error codes, `std::expected` in C++23 or a hand-written equivalent).
:::

:::quiz
What does a virtual function cost on a Cortex-M?

- [ ] Nothing: it's resolved at compile time
- [x] A vtable pointer per object, a vtable in flash per class, and an indirect call (which usually prevents inlining)
- [ ] A heap allocation per call
- [ ] It requires RTTI

The cost is small and predictable, which is why virtual interfaces are common for HAL abstraction. When
the type is known at compile time, templates (or CRTP) avoid the indirection.
:::

:::quiz
The watchdog is kicked from a 1 ms timer interrupt. What is wrong with that?

- [ ] Nothing, it guarantees the watchdog never fires
- [x] The timer ISR keeps running even when the main loop or every task is stuck, so the watchdog never detects the hang
- [ ] Timer interrupts can't access the watchdog
- [ ] It wears out the watchdog

The watchdog must be kicked from a point that proves the system is healthy: typically a supervisor that
kicks only after every task has checked in.
:::

## Coding 1 (medium): GPIO driver

"Here's a GPIO port's register map. Write a small driver: configure a pin's mode, write, toggle and read
it. Set and clear must be atomic." Clarify out loud: pin range, what happens on a write to an input pin,
whether toggle must be atomic too (it can't be with only BSRR: say so).

:::exercise GPIO driver on simulated registers {medium}
A 16-pin GPIO port has these registers (an STM32-like layout):

- `MODER`: 2 bits per pin (`pin * 2`): `00` input, `01` output, `10` alternate, `11` analog.
- `IDR` (read-only): the pin levels. For output pins it reflects `ODR`; for others, the external level.
- `ODR`: output levels. **The driver must not write `ODR`**: an ISR might be changing other pins.
- `BSRR` (write-only): writing bit `n` (0-15) sets pin `n`; writing bit `n + 16` clears pin `n`; zeros
  have no effect. This is atomic.

Implement:

- `void pinMode(GpioPort& p, int pin, unsigned mode)`: read-modify-write `MODER`, changing only that pin's
  two bits.
- `bool pinWrite(GpioPort& p, int pin, bool high)`: through `BSRR`; return `false` (no write) if the pin
  isn't an output.
- `bool pinToggle(GpioPort& p, int pin)`: read `ODR`, then set or clear through `BSRR`; `false` if not an
  output.
- `int pinRead(const GpioPort& p, int pin)`: the level from `IDR`.

The harness simulates the hardware after each call (and reports a violation if `ODR` was written
directly).

**Input:** commands `mode PIN M`, `set PIN`, `clear PIN`, `toggle PIN`, `ext HEX` (external levels of all
16 pins), `read PIN`, `dump`.

**Output:** `set`/`clear`/`toggle` print `error: pin N not output` on failure; `read` prints `0` or `1`;
`dump` prints `MODER=XXXXXXXX ODR=XXXX` in uppercase hex.

```cpp starter
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

struct GpioPort {
    volatile std::uint32_t MODER = 0;
    volatile std::uint32_t IDR = 0;
    volatile std::uint32_t ODR = 0;
    volatile std::uint32_t BSRR = 0;
};

// ---- driver: your code ----
void pinMode(GpioPort& p, int pin, unsigned mode) {
    p.MODER = mode << (pin * 2);
}
bool pinWrite(GpioPort& p, int pin, bool high) {
    if (high) p.ODR = p.ODR | (1u << pin);
    else p.ODR = p.ODR & ~(1u << pin);
    return true;
}
bool pinToggle(GpioPort& p, int pin) {
    p.ODR = p.ODR ^ (1u << pin);
    return true;
}
int pinRead(const GpioPort& p, int pin) {
    return static_cast<int>((p.ODR >> pin) & 1u);
}
// ---- end of driver ----

struct Hardware {
    std::uint32_t odrShadow = 0, external = 0;
    void step(GpioPort& p) {
        if (p.ODR != odrShadow) {
            std::cout << "violation: ODR written directly\n";
            p.ODR = odrShadow;
        }
        std::uint32_t bsrr = p.BSRR;
        odrShadow = (odrShadow | (bsrr & 0xFFFFu)) & ~(bsrr >> 16);
        p.ODR = odrShadow;
        p.BSRR = 0;
        std::uint32_t idr = 0;
        for (int pin = 0; pin < 16; ++pin) {
            unsigned m = (p.MODER >> (pin * 2)) & 3u;
            std::uint32_t src = m == 1u ? odrShadow : external;
            idr |= src & (1u << pin);
        }
        p.IDR = idr;
    }
};

int main() {
    GpioPort port;
    Hardware hw;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "ext") {
            std::cin >> std::hex >> hw.external >> std::dec;
        } else if (cmd == "dump") {
            char buf[40];
            std::snprintf(buf, sizeof buf, "MODER=%08X ODR=%04X", static_cast<unsigned>(port.MODER),
                          static_cast<unsigned>(port.ODR));
            std::cout << buf << '\n';
        } else {
            int pin;
            std::cin >> pin;
            if (cmd == "mode") {
                unsigned m;
                std::cin >> m;
                pinMode(port, pin, m);
            } else if (cmd == "read") {
                std::cout << pinRead(port, pin) << '\n';
            } else {
                bool ok = cmd == "set" ? pinWrite(port, pin, true)
                        : cmd == "clear" ? pinWrite(port, pin, false) : pinToggle(port, pin);
                if (!ok) std::cout << "error: pin " << pin << " not output\n";
            }
        }
        hw.step(port);
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

struct GpioPort {
    volatile std::uint32_t MODER = 0;
    volatile std::uint32_t IDR = 0;
    volatile std::uint32_t ODR = 0;
    volatile std::uint32_t BSRR = 0;
};

// ---- driver: your code ----
namespace {
bool isOutput(const GpioPort& p, int pin) { return ((p.MODER >> (pin * 2)) & 3u) == 1u; }
}

void pinMode(GpioPort& p, int pin, unsigned mode) {
    const unsigned shift = static_cast<unsigned>(pin) * 2u;
    std::uint32_t v = p.MODER;              // one read
    v &= ~(3u << shift);
    v |= (mode & 3u) << shift;
    p.MODER = v;                             // one write
}
bool pinWrite(GpioPort& p, int pin, bool high) {
    if (!isOutput(p, pin)) return false;
    p.BSRR = high ? (1u << pin) : (1u << (pin + 16));   // atomic set/reset, no ODR read-modify-write
    return true;
}
bool pinToggle(GpioPort& p, int pin) {
    if (!isOutput(p, pin)) return false;
    bool high = (p.ODR >> pin) & 1u;
    p.BSRR = high ? (1u << (pin + 16)) : (1u << pin);
    return true;
}
int pinRead(const GpioPort& p, int pin) {
    return static_cast<int>((p.IDR >> pin) & 1u);
}
// ---- end of driver ----

struct Hardware {
    std::uint32_t odrShadow = 0, external = 0;
    void step(GpioPort& p) {
        if (p.ODR != odrShadow) {
            std::cout << "violation: ODR written directly\n";
            p.ODR = odrShadow;
        }
        std::uint32_t bsrr = p.BSRR;
        odrShadow = (odrShadow | (bsrr & 0xFFFFu)) & ~(bsrr >> 16);
        p.ODR = odrShadow;
        p.BSRR = 0;
        std::uint32_t idr = 0;
        for (int pin = 0; pin < 16; ++pin) {
            unsigned m = (p.MODER >> (pin * 2)) & 3u;
            std::uint32_t src = m == 1u ? odrShadow : external;
            idr |= src & (1u << pin);
        }
        p.IDR = idr;
    }
};

int main() {
    GpioPort port;
    Hardware hw;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "ext") {
            std::cin >> std::hex >> hw.external >> std::dec;
        } else if (cmd == "dump") {
            char buf[40];
            std::snprintf(buf, sizeof buf, "MODER=%08X ODR=%04X", static_cast<unsigned>(port.MODER),
                          static_cast<unsigned>(port.ODR));
            std::cout << buf << '\n';
        } else {
            int pin;
            std::cin >> pin;
            if (cmd == "mode") {
                unsigned m;
                std::cin >> m;
                pinMode(port, pin, m);
            } else if (cmd == "read") {
                std::cout << pinRead(port, pin) << '\n';
            } else {
                bool ok = cmd == "set" ? pinWrite(port, pin, true)
                        : cmd == "clear" ? pinWrite(port, pin, false) : pinToggle(port, pin);
                if (!ok) std::cout << "error: pin " << pin << " not output\n";
            }
        }
        hw.step(port);
    }
}
```

```hint
`pinMode`: clear the two bits with `~(3u << (pin * 2))`, then OR in the new mode. Don't overwrite the
other pins' modes.
```

```hint
`BSRR = 1u << pin` sets, `BSRR = 1u << (pin + 16)` clears. Read inputs from `IDR`, not `ODR`.
```

```checks
must BSRR\s*= :: Set and clear pins through BSRR.
```

```stdin
mode 5 1
mode 3 1
dump
set 5
set 4
read 5
toggle 3
dump
ext 0010
read 4
clear 5
dump
```

```expected
MODER=00000440 ODR=0000
error: pin 4 not output
1
MODER=00000440 ODR=0028
1
MODER=00000440 ODR=0008
```

```stdin
mode 15 1
mode 0 1
mode 15 0
set 15
set 0
toggle 0
toggle 0
read 0
ext FFFF
read 15
read 0
mode 7 2
toggle 7
dump
```

```expected hidden
error: pin 15 not output
1
1
1
error: pin 7 not output
MODER=00008001 ODR=0001
```
:::

## Coding 2 (hard): I2C trace decoder

"We captured the I2C bus with a logic analyzer and exported the events. Decode the transactions." Ask:
what does a NACK on the address mean, how do repeated starts appear, what about a capture that starts or
ends mid-transaction?

:::exercise Decode an I2C capture {hard}
The capture is a sequence of tokens:

- `S`: START; `Sr`: repeated START; `P`: STOP
- `XX/A` or `XX/N`: a byte (two hex digits) followed by ACK or NACK

After `S` or `Sr`, the first byte is the address byte: 7-bit address `b >> 1`, direction `b & 1` (0 =
write, 1 = read). Following bytes are data until the next `Sr` or `P`. Decode into **segments** (one per
START/repeated START) and print each one when it ends (at `Sr` or `P`):

- Address NACKed: `nack 0xAA` (the address in two uppercase hex digits). Data bytes until the segment
  ends are ignored.
- Otherwise `write 0xAA: D1 D2 ...` or `read 0xAA: D1 D2 ...` (uppercase hex, `-` when there are no data
  bytes). For a **write**, if a data byte was NACKed by the slave, append ` (nack at byte K)` with `K` the
  1-based index of the first NACKed byte. NACKs in a read are normal and not reported.

Errors (print and continue):

- a byte outside any transaction (before the first `S` or after a `P`): `error: byte outside
  transaction` (once per such byte)
- `P` or `Sr` outside a transaction: `error: stray P` or `error: stray Sr`
- `S` while a transaction is open: end the current segment as if by `Sr`, then print
  `error: S inside transaction` and start the new segment
- input ending inside a transaction: end the segment as if by `P`, then print `error: truncated`

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string tok;
    while (std::cin >> tok) {
        // TODO
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

class I2cDecoder {
    bool open_ = false;        // between START and STOP
    bool haveAddr_ = false;
    bool addrNack_ = false;
    bool read_ = false;
    unsigned addr_ = 0;
    int firstNack_ = 0;
    std::vector<std::uint8_t> data_;

    static std::string hex2(unsigned v) {
        char b[3];
        std::snprintf(b, sizeof b, "%02X", v);
        return b;
    }
    void endSegment() {
        if (!haveAddr_) {
            // START immediately followed by STOP/Sr: nothing to report
        } else if (addrNack_) {
            std::cout << "nack 0x" << hex2(addr_) << '\n';
        } else {
            std::cout << (read_ ? "read" : "write") << " 0x" << hex2(addr_) << ':';
            if (data_.empty()) std::cout << " -";
            for (auto b : data_) std::cout << ' ' << hex2(b);
            if (!read_ && firstNack_) std::cout << " (nack at byte " << firstNack_ << ')';
            std::cout << '\n';
        }
        haveAddr_ = addrNack_ = false;
        firstNack_ = 0;
        data_.clear();
    }

public:
    void token(const std::string& t) {
        if (t == "S") {
            if (open_) {
                endSegment();
                std::cout << "error: S inside transaction\n";
            }
            open_ = true;
        } else if (t == "Sr") {
            if (!open_) { std::cout << "error: stray Sr\n"; return; }
            endSegment();
        } else if (t == "P") {
            if (!open_) { std::cout << "error: stray P\n"; return; }
            endSegment();
            open_ = false;
        } else {
            unsigned b = static_cast<unsigned>(std::stoul(t.substr(0, 2), nullptr, 16));
            bool ack = t.size() >= 4 && t[3] == 'A';
            if (!open_) { std::cout << "error: byte outside transaction\n"; return; }
            if (!haveAddr_) {
                haveAddr_ = true;
                addr_ = b >> 1;
                read_ = b & 1u;
                addrNack_ = !ack;
                return;
            }
            if (addrNack_) return;
            data_.push_back(static_cast<std::uint8_t>(b));
            if (!ack && !firstNack_) firstNack_ = static_cast<int>(data_.size());
        }
    }
    void finish() {
        if (open_) {
            endSegment();
            std::cout << "error: truncated\n";
        }
    }
};

int main() {
    I2cDecoder d;
    std::string tok;
    while (std::cin >> tok) d.token(tok);
    d.finish();
}
```

```hint
Model it as a small state machine: "idle" (no transaction), "expecting address", "in data". `Sr` ends a
segment but keeps the transaction open; `P` ends both.
```

```hint
Address byte `0x90` is address `0x48`, write; `0x91` is `0x48`, read. A register read is usually
`S 90/A 01/A Sr 91/A 1A/A 40/N P`: a write of the register number, then a read.
```

```stdin
S 90/A 01/A 60/A P
S 90/A 00/A Sr 91/A 1A/A 40/N P
S A0/N P
```

```expected
write 0x48: 01 60
write 0x48: 00
read 0x48: 1A 40
nack 0x50
```

```stdin
41/A
P
S 90/A 01/A 02/N 03/N P
S 91/A Sr
Sr
S 70/A S 71/A 55/N P
S 58/N 12/A 34/A P
S 90/A 05/A
```

```expected hidden
error: byte outside transaction
error: stray P
write 0x48: 01 02 03 (nack at byte 2)
read 0x48: -
error: S inside transaction
write 0x38: -
error: S inside transaction
read 0x38: 55
nack 0x2C
write 0x48: 05
error: truncated
```

```stdin
S P
S 20/A P
S FF/A 00/N P
Sr S
```

```expected hidden
write 0x10: -
read 0x7F: 00
error: stray Sr
error: truncated
```
:::

## Design (12 minutes): a smart door lock

"Design the firmware for a battery-powered smart door lock: it unlocks from a phone app over BLE or a
keypad code, runs on 4 AA batteries for a year, and must never lock someone out."

Try it yourself first: requirements, constraints, block diagram, tasks, failure modes, testing. Then read
the model answer.

### Model answer

**Clarifying questions:** How fast must it unlock (under 1 s from the button press)? How many unlocks a
day (say 20)? Is there an internet bridge or only a phone? Who provisions keys? What happens with a dead
battery (a mechanical key override)? Certification (BLE, security)?

**Constraints:** 4 AA cells give roughly 2500 mAh; one year is 8760 h, so the average budget is about
285 uA including the motor. The motor draws around 1 A for 300 ms per operation: 20 a day is about
1.7 mAh/day, a quarter of the budget. So the MCU and radio must average well under 100 uA: BLE
advertising at a slow interval (around 1 s) in the low tens of uA, MCU in stop mode between events.

**Block diagram:** BLE SoC (Cortex-M4 with radio, for example an nRF52-class part), keypad with wake-up
interrupt, H-bridge motor driver, position switches (locked/unlocked), current sense on the motor,
battery voltage divider to the ADC, buzzer/LED, secure element or the SoC's key storage, SWD for debug,
external flash for the event log.

**Software:** an RTOS is reasonable because the BLE stack usually requires one; tasks: BLE and
authentication, lock control (a state machine: `Locked`, `Unlocking`, `Unlocked`, `Locking`, `Jammed`,
`LowBattery`), keypad, and a supervisor/logging task. Events flow through queues into the lock state
machine, so it has one owner.

**Security:** never accept a static unlock command: challenge-response with per-user keys (or ECDH
session keys), replay protection with a counter or nonce, rate-limited keypad attempts with backoff,
signed firmware updates, debug port locked in production.

**Failure modes:** motor jams (current sense rises; stop, back off, report `Jammed`, never leave the
motor driven), position switch disagrees with expected state (retry once, then fault), battery low (warn
for weeks in advance through the app and beeps; at the critical threshold, keep enough energy reserved
for a final unlock and refuse to lock), brown-out during motor run (the motor is the largest load, so
check battery voltage under load), BLE stack crash (watchdog with per-task check-in; on reset, read the
position switches and recover the state instead of assuming it), lost phone (keypad and mechanical key).

**Testing:** lock state machine unit-tested on the host with simulated motor, switches and timing;
hardware-in-the-loop rig cycling the lock thousands of times at temperature extremes; power-profile
measurement in CI on a reference board; fuzzing of the BLE command parser.

## Scorecard

What the interviewer writes down after this loop:

| Area | Strong signal | Weak signal |
| --- | --- | --- |
| Fundamentals | `volatile`, ISRs, memory sections answered crisply with the "why" | Memorized phrases, wrong on follow-ups |
| Coding | Clarified first, clean RMW and atomic BSRR use, tested edge cases out loud | Silent coding, overwrote `MODER`, never tested |
| Robustness | Listed malformed-input cases for the decoder before coding | Only the happy path |
| Design | Drove with requirements and numbers, power budget, failure modes, security | Jumped to an MCU part number, no failure modes |
| Communication | Thought out loud, adapted to hints, concise | Rambled, argued with hints |
| Experience | Concrete examples from real hardware work | Only textbook knowledge |

A "hire" at mid-level typically needs strong signals in coding and fundamentals and no weak signal in
design or communication.
