---
title: "Mock: Automotive ECU Team"
summary: A 60-minute mock for an automotive ECU software team - CAN and CAN FD, DBC signals, AUTOSAR, MISRA, ISO 26262 and watchdogs in the screening round, a CAN signal packer with Intel and Motorola byte order (medium), an E2E protection checker with CRC, counter and timeout (hard), and a window-lift controller design with a model answer.
---

This loop is modeled on a tier-1 supplier or carmaker team that writes body or chassis ECU software.
Expect the interviewer to care about determinism, standards vocabulary and signals on the bus more than
clever algorithms. You aren't expected to have memorized ISO 26262, but you should know what an ASIL is,
why MISRA exists and how a CAN signal is laid out.

## Timing plan

| Minutes | Segment | What to aim for |
| --- | --- | --- |
| 0-3 | Introductions | Your summary; mention any bus, safety or standards work |
| 3-12 | Screening questions | 10 answers, under a minute each |
| 12-27 | Coding 1 (medium) | CAN signal pack/unpack: draw the bit layout before coding |
| 27-45 | Coding 2 (hard) | E2E checker: write the status table first, then the code |
| 45-57 | Design | Window lift with anti-pinch: requirements, states, faults, timing |
| 57-60 | Your questions | Ask about their toolchain (AUTOSAR stack, static analysis, HIL) |

## Screening round

:::quiz
Why does CAN insert a stuff bit after five consecutive identical bits?

- [ ] To mark the end of a frame
- [x] To guarantee edges for receivers to resynchronize their bit timing (there's no separate clock line)
- [ ] To encrypt the payload
- [ ] To give lower IDs priority

After five equal bits the transmitter inserts one of the opposite level; receivers remove it. Six equal
bits in a row in the stuffed region is a stuff error. A side effect: the frame length on the wire
depends on the data, which matters for worst-case bus load calculations.
:::

:::quiz
What does CAN FD add over classic CAN? (Select all that apply.)

- [x] Up to 64 data bytes per frame instead of 8
- [x] An optional faster bit rate for the data phase (bit rate switch)
- [x] A stronger CRC (17 or 21 bits) for the longer frames
- [ ] Guaranteed delivery with acknowledgement from the destination node

Arbitration still runs at the nominal rate so it works over the whole bus; the data phase can switch
to a faster rate (often 2 to 5 Mbit/s). The ACK slot only means "some node received it correctly", not
that a specific receiver got it.
:::

:::quiz
A CAN node's transmit error counter keeps rising. Which states does it pass through? (Select all that apply.)

- [x] Error active, then error passive once a counter exceeds 127
- [x] Bus-off once the transmit error counter exceeds 255; it stops transmitting
- [ ] It resets the MCU automatically
- [ ] It switches to a different CAN ID

Fault confinement stops a broken node from jamming the bus. Leaving bus-off needs 128 occurrences of 11
recessive bits; the application decides when to request recovery (and usually reports a diagnostic
trouble code).
:::

:::quiz
A DBC signal has raw value 1234, factor 0.1 and offset -40. What is the physical value?

- [ ] 12.34
- [x] 83.4
- [ ] 163.4
- [ ] 1194

physical = raw * factor + offset = 123.4 - 40 = 83.4. Encoding goes the other way: raw = (physical -
offset) / factor, rounded, then range-checked against the signal's bit length.
:::

:::quiz
What does this print?

```cpp
std::uint8_t raw = 0xF6;
int temp = static_cast<std::int8_t>(raw) / 2 - 40;
std::cout << temp;
```

- [ ] `83`
- [ ] `-5`
- [x] `-45`
- [ ] `163`

`0xF6` as a signed 8-bit value is -10 (C++20 defines the conversion as modular; before that it was
implementation-defined but did the same on every common compiler). -10 / 2 - 40 = -45. Forgetting the
signed cast gives 246 / 2 - 40 = 83, a typical signed-signal decoding bug.
:::

:::quiz
What is MISRA C++?

- [ ] A compiler for safety-critical C++
- [x] A set of coding guidelines that restrict the language to a safer subset; projects check them with static analysis and document deviations
- [ ] A part of ISO 26262 that's legally required
- [ ] A runtime library

ISO 26262 asks for language subsets and coding guidelines; MISRA is the usual choice. MISRA C++:2023 is
the current edition (it targets C++17). Rules are classified (for example mandatory, required and
advisory), and a justified deviation is allowed for required rules.
:::

:::quiz
What determines a hazard's ASIL in ISO 26262? (Select all that apply.)

- [x] Severity of the possible harm
- [x] Exposure: how often the driving situation occurs
- [x] Controllability: whether a typical driver can avoid the harm
- [ ] The number of lines of code in the ECU

The hazard analysis and risk assessment rates S, E and C and maps them to QM or ASIL A to D (D is the
most demanding). The ASIL then drives the methods required: reviews, coverage, analysis, independence.
:::

:::quiz
In the AUTOSAR Classic Platform, what is the RTE?

- [ ] The real-time kernel
- [x] The generated layer that connects application software components to each other and to the basic software, according to the configured ports and interfaces
- [ ] The CAN driver
- [ ] The bootloader

The layers are application software components (SWCs), the RTE, and basic software (BSW: OS, communication
stack, memory stack, diagnostics, MCAL drivers). SWCs talk through ports, so they can be mapped to
different ECUs without code changes.
:::

:::quiz
The ECU uses a **window** watchdog. What's different from a simple watchdog?

- [ ] It has a longer timeout
- [x] Refreshing too early is also a fault, so a task stuck in a tight loop that keeps kicking is caught
- [ ] It can be disabled at runtime
- [ ] It only resets the CAN peripheral

A window watchdog must be serviced inside a time window. Safety ECUs often also use an external
watchdog or a question-and-answer watchdog on a separate monitoring chip, so a dead clock in the main MCU
can't stop it.
:::

:::quiz
Why do automotive ECUs avoid dynamic memory allocation after startup? (Select all that apply.)

- [x] Allocation time and failure aren't bounded, which breaks worst-case timing arguments
- [x] Fragmentation can cause failures after long uptime that testing never reproduces
- [x] Coding guidelines restrict it (MISRA C:2012 bans the standard heap functions; MISRA C++:2023 advises against dynamic memory)
- [ ] Heap memory is slower to access than static memory

Everything is sized at compile time: static buffers, fixed queues and pools. Safety arguments need
bounded memory and time, and "we never ran out in test" isn't an argument.
:::

## Coding 1 (medium): CAN signal packer

"We decode signals from a DBC. Write the code that extracts and inserts a signal of any length and
start bit, for both byte orders." Ask: how are bits numbered? Is the Motorola start bit the MSB or the
LSB? (In DBC files it's the MSB, which surprises everyone once.) Draw the frame as 8 rows of 8 bits
before you code.

:::exercise Pack and unpack CAN signals {medium}
An 8-byte CAN frame has bits numbered 0 to 63: frame bit `k` is bit `k % 8` of byte `k / 8`, where bit 0
is the least significant bit of a byte. A signal has a start bit, a length (1 to 64) and a byte order:

- **Intel** (little-endian): `start` is the signal's least significant bit; signal bit `i` is frame bit
  `start + i`.
- **Motorola** (big-endian, DBC convention): `start` is the signal's **most significant** bit. Moving
  toward less significant bits, go down one bit within the byte; after bit 0 of a byte, continue at bit 7
  of the next byte (frame bit `k` with `k % 8 == 0` is followed by `k + 15`). For example, Motorola start 7,
  length 16 is byte 0 (high) then byte 1 (low).

Implement `getSignal` and `setSignal` (return `false` without changing anything if any bit falls outside
the frame, or `start`/`len` are out of range) and `signExtend`, which interprets the low `len` bits as
two's complement. `setSignal` must leave every other bit of the frame unchanged.

**Input:** commands

- `frame HEX`: 16 hex digits, byte 0 first
- `get ORDER START LEN u|s`: print the signal (unsigned, or signed via `signExtend`)
- `set ORDER START LEN VALUE`: write a decimal value (negative values are stored as two's complement)
- `dump`: print the 8 bytes in uppercase hex separated by spaces

`ORDER` is `intel` or `motorola`. The harness range-checks values (`error: value out of range`) and
prints `error: signal outside frame` when your functions return `false`.

```cpp starter
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

enum class Order { Intel, Motorola };

// ---- your code ----
// Frame bit k is bit (k % 8) of byte (k / 8); bit 0 is the LSB of byte 0.
// Return false (and change nothing) if the signal doesn't fit in the 8-byte frame.
bool getSignal(const std::uint8_t frame[8], Order order, int start, int len, std::uint64_t& raw) {
    // TODO: Intel and Motorola layouts
    raw = frame[start / 8];
    return true;
}

bool setSignal(std::uint8_t frame[8], Order order, int start, int len, std::uint64_t raw) {
    // TODO
    return false;
}

std::int64_t signExtend(std::uint64_t raw, int len) {
    // TODO: interpret the low `len` bits as two's complement
    return static_cast<std::int64_t>(raw);
}
// ---- end of your code ----

int main() {
    std::uint8_t frame[8] = {};
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "frame") {
            std::string hex;
            std::cin >> hex;
            for (int i = 0; i < 8; ++i) frame[i] = static_cast<std::uint8_t>(std::stoul(hex.substr(i * 2, 2), nullptr, 16));
            continue;
        }
        if (cmd == "dump") {
            for (int i = 0; i < 8; ++i) {
                char b[4];
                std::snprintf(b, sizeof b, "%02X", static_cast<unsigned>(frame[i]));
                std::cout << b << (i < 7 ? ' ' : '\n');
            }
            continue;
        }
        std::string ord;
        int start, len;
        std::cin >> ord >> start >> len;
        const Order order = ord == "intel" ? Order::Intel : Order::Motorola;
        if (cmd == "get") {
            std::string sign;
            std::cin >> sign;
            std::uint64_t raw = 0;
            if (!getSignal(frame, order, start, len, raw)) std::cout << "error: signal outside frame\n";
            else if (sign == "s") std::cout << signExtend(raw, len) << '\n';
            else std::cout << raw << '\n';
        } else {
            std::string text;
            std::cin >> text;
            bool neg = text[0] == '-';
            std::uint64_t mag = std::stoull(neg ? text.substr(1) : text);
            if (len < 1 || len > 64) {
                std::cout << "error: signal outside frame\n";
                continue;
            }
            std::uint64_t maxU = len == 64 ? ~std::uint64_t{0} : (std::uint64_t{1} << len) - 1;
            std::uint64_t maxNeg = std::uint64_t{1} << (len - 1);   // |most negative|
            if ((!neg && mag > maxU) || (neg && mag > maxNeg)) {
                std::cout << "error: value out of range\n";
                continue;
            }
            std::uint64_t raw = neg ? (~mag + 1) & maxU : mag;
            if (!setSignal(frame, order, start, len, raw)) std::cout << "error: signal outside frame\n";
        }
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

enum class Order { Intel, Motorola };

// ---- your code ----
// Frame bit k is bit (k % 8) of byte (k / 8); bit 0 is the LSB of byte 0.
// Fills pos[0..len-1] with the frame bit of each signal bit, from the signal's LSB up.
// Returns false if any bit falls outside the 64-bit frame.
bool layout(Order order, int start, int len, int pos[64]) {
    if (len < 1 || len > 64 || start < 0 || start > 63) return false;
    if (order == Order::Intel) {
        if (start + len > 64) return false;
        for (int i = 0; i < len; ++i) pos[i] = start + i;    // LSB at start, upwards
        return true;
    }
    int p = start;                                            // Motorola: start is the MSB
    for (int i = len - 1; i >= 0; --i) {
        if (p > 63) return false;
        pos[i] = p;
        p = (p % 8 == 0) ? p + 15 : p - 1;                    // walk down a byte, then on to the next byte's bit 7
    }
    return true;
}

bool getSignal(const std::uint8_t frame[8], Order order, int start, int len, std::uint64_t& raw) {
    int pos[64];
    if (!layout(order, start, len, pos)) return false;
    raw = 0;
    for (int i = 0; i < len; ++i)
        if ((frame[pos[i] / 8] >> (pos[i] % 8)) & 1u) raw |= std::uint64_t{1} << i;
    return true;
}

bool setSignal(std::uint8_t frame[8], Order order, int start, int len, std::uint64_t raw) {
    int pos[64];
    if (!layout(order, start, len, pos)) return false;
    for (int i = 0; i < len; ++i) {
        const auto bit = static_cast<std::uint8_t>(1u << (pos[i] % 8));
        if ((raw >> i) & 1u) frame[pos[i] / 8] |= bit;
        else frame[pos[i] / 8] &= static_cast<std::uint8_t>(~bit);
    }
    return true;
}

std::int64_t signExtend(std::uint64_t raw, int len) {
    if (len == 64) return static_cast<std::int64_t>(raw);
    const std::uint64_t sign = std::uint64_t{1} << (len - 1);
    return static_cast<std::int64_t>((raw ^ sign) - sign);     // two's complement trick
}
// ---- end of your code ----

int main() {
    std::uint8_t frame[8] = {};
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "frame") {
            std::string hex;
            std::cin >> hex;
            for (int i = 0; i < 8; ++i) frame[i] = static_cast<std::uint8_t>(std::stoul(hex.substr(i * 2, 2), nullptr, 16));
            continue;
        }
        if (cmd == "dump") {
            for (int i = 0; i < 8; ++i) {
                char b[4];
                std::snprintf(b, sizeof b, "%02X", static_cast<unsigned>(frame[i]));
                std::cout << b << (i < 7 ? ' ' : '\n');
            }
            continue;
        }
        std::string ord;
        int start, len;
        std::cin >> ord >> start >> len;
        const Order order = ord == "intel" ? Order::Intel : Order::Motorola;
        if (cmd == "get") {
            std::string sign;
            std::cin >> sign;
            std::uint64_t raw = 0;
            if (!getSignal(frame, order, start, len, raw)) std::cout << "error: signal outside frame\n";
            else if (sign == "s") std::cout << signExtend(raw, len) << '\n';
            else std::cout << raw << '\n';
        } else {
            std::string text;
            std::cin >> text;
            bool neg = text[0] == '-';
            std::uint64_t mag = std::stoull(neg ? text.substr(1) : text);
            if (len < 1 || len > 64) {
                std::cout << "error: signal outside frame\n";
                continue;
            }
            std::uint64_t maxU = len == 64 ? ~std::uint64_t{0} : (std::uint64_t{1} << len) - 1;
            std::uint64_t maxNeg = std::uint64_t{1} << (len - 1);   // |most negative|
            if ((!neg && mag > maxU) || (neg && mag > maxNeg)) {
                std::cout << "error: value out of range\n";
                continue;
            }
            std::uint64_t raw = neg ? (~mag + 1) & maxU : mag;
            if (!setSignal(frame, order, start, len, raw)) std::cout << "error: signal outside frame\n";
        }
    }
}
```

```hint
Compute the list of frame bit positions once (signal LSB first), then `get` and `set` are both one loop.
For Motorola, walk from the MSB at `start`: `p = (p % 8 == 0) ? p + 15 : p - 1`, filling the list from
the end.
```

```hint
Sign extension without branches: with `sign = 1 << (len - 1)`, the value is `(raw ^ sign) - sign`. Use
`std::uint64_t` shifts, and special-case `len == 64`.
```

```stdin
frame 1234000000000000
get intel 0 16 u
get motorola 7 16 u
get motorola 3 12 u
set motorola 7 16 -2
dump
get motorola 7 16 s
```

```expected
13330
4660
564
FF FE 00 00 00 00 00 00
-2
```

```stdin
frame 0000000000000000
set intel 4 8 -128
dump
get intel 4 8 s
get intel 4 8 u
set motorola 0 9 511
dump
get motorola 0 9 u
get motorola 57 10 u
set motorola 57 10 1
get intel 60 8 u
set intel 4 8 256
set intel 4 8 -129
```

```expected hidden
00 08 00 00 00 00 00 00
-128
128
01 FF 00 00 00 00 00 00
511
error: signal outside frame
error: signal outside frame
error: signal outside frame
error: value out of range
error: value out of range
```

```stdin
frame FFFFFFFFFFFFFFFF
set motorola 23 12 0
dump
set intel 0 64 1
dump
get intel 0 64 s
set intel 0 64 -1
get intel 0 64 u
get motorola 63 2 s
get motorola 64 1 u
get intel 0 0 u
```

```expected hidden
FF FF 00 0F FF FF FF FF
01 00 00 00 00 00 00 00
1
18446744073709551615
-1
error: signal outside frame
error: signal outside frame
```
:::

## Coding 2 (hard): E2E protection checker

"Safety-relevant signals carry a CRC and a rolling counter, as in AUTOSAR E2E protection. Write the
receive-side checker." This is a simplified profile (not byte-exact to any AUTOSAR profile), but the
logic is the real one: detect corruption, repetition, loss and delay, and only give data to the
application while the channel is trustworthy. Write the status table on the whiteboard first.

:::exercise E2E-protected message checker {hard}
Message bytes: `B0` is a CRC, the low 4 bits of `B1` are a rolling counter (0 to 15, wrapping), and the
rest is data. The CRC is CRC-8/SAE-J1850 (polynomial `0x1D`, initial value `0xFF`, no reflection, final
XOR `0xFF`; the `crc8` function is given) over the 16-bit data ID, **low byte first**, followed by
bytes `B1` to the end. The data ID is configured, not transmitted, so a message from the wrong sender
fails the CRC.

For each received message, determine a status:

- CRC mismatch: `ERROR` (bad).
- Otherwise, if there's no reference counter yet (start, or after a timeout): `INITIAL` (good).
- Otherwise, with `delta = (counter - last counter) mod 16`: `0` is `REPEATED` (neutral); `1` is `OK`
  (good); `2` to `MAXDELTA` is `OK_LOST` (good, `delta - 1` messages lost); larger is `WRONG_SEQUENCE`
  (bad).

Every status except `ERROR` and `REPEATED` makes that counter the reference and refreshes the timeout
timer (the time of the last accepted message, initially time 0). **Timeout:** when the current time
minus that last accepted time exceeds `TIMEOUT`, print `T TIMEOUT` once (until a message is accepted
again); it's a bad event and clears the reference counter. Check for a timeout on every `tick` **and**
before processing each `rx`.

**Validity:** the signal starts invalid. Good events increment a run counter; it becomes valid when the
run reaches `OKNEEDED`. Any bad event resets the run and makes it invalid. Neutral events change nothing.

**Input:** `config ID MAXDELTA TIMEOUT OKNEEDED` (ID in hex) first, then `rx T B0 B1 ...` (hex bytes,
at least two) and `tick T` lines, with non-decreasing times in ms.

**Output:** for each `rx`, `T STATUS`, plus ` lost=N` for `OK_LOST`, plus ` deliver` if the event was
good and the signal is valid after it. Then, on a validity change (from an `rx` or a timeout), a line
`T state VALID` or `T state INVALID`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

// CRC-8/SAE-J1850: poly 0x1D, init 0xFF, no reflection, final XOR 0xFF.
std::uint8_t crc8(const std::vector<std::uint8_t>& bytes) {
    std::uint8_t crc = 0xFF;
    for (std::uint8_t b : bytes) {
        crc ^= b;
        for (int i = 0; i < 8; ++i)
            crc = static_cast<std::uint8_t>((crc & 0x80u) ? (crc << 1) ^ 0x1Du : crc << 1);
    }
    return static_cast<std::uint8_t>(crc ^ 0xFFu);
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        // TODO: config, rx, tick
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

// CRC-8/SAE-J1850: poly 0x1D, init 0xFF, no reflection, final XOR 0xFF.
std::uint8_t crc8(const std::vector<std::uint8_t>& bytes) {
    std::uint8_t crc = 0xFF;
    for (std::uint8_t b : bytes) {
        crc ^= b;
        for (int i = 0; i < 8; ++i)
            crc = static_cast<std::uint8_t>((crc & 0x80u) ? (crc << 1) ^ 0x1Du : crc << 1);
    }
    return static_cast<std::uint8_t>(crc ^ 0xFFu);
}

class E2eChecker {
    unsigned dataId_, maxDelta_, okNeeded_;
    std::int64_t timeout_;
    bool synced_ = false;         // we have a reference counter
    unsigned lastCtr_ = 0;
    std::int64_t lastValid_ = 0;  // time of the last accepted (CRC-good, not repeated) message
    bool timedOut_ = false;
    bool valid_ = false;          // may the application use the signal?
    unsigned goodRun_ = 0;

    // Feeds one good or bad event into the validity state machine.
    // Returns the state-change line to print, or "".
    std::string event(std::int64_t t, bool good) {
        if (good) {
            if (++goodRun_ >= okNeeded_ && !valid_) {
                valid_ = true;
                return std::to_string(t) + " state VALID\n";
            }
        } else {
            goodRun_ = 0;
            if (valid_) {
                valid_ = false;
                return std::to_string(t) + " state INVALID\n";
            }
        }
        return "";
    }

public:
    E2eChecker(unsigned id, unsigned maxDelta, std::int64_t timeout, unsigned okNeeded)
        : dataId_(id), maxDelta_(maxDelta), okNeeded_(okNeeded), timeout_(timeout) {}

    void tick(std::int64_t t) {
        if (!timedOut_ && t - lastValid_ > timeout_) {
            timedOut_ = true;
            synced_ = false;  // resynchronize on the next good message
            std::cout << t << " TIMEOUT\n" << event(t, false);
        }
    }

    void receive(std::int64_t t, const std::vector<std::uint8_t>& msg) {
        tick(t);
        std::vector<std::uint8_t> covered{static_cast<std::uint8_t>(dataId_ & 0xFFu),
                                          static_cast<std::uint8_t>(dataId_ >> 8)};
        covered.insert(covered.end(), msg.begin() + 1, msg.end());

        std::string status;
        int verdict = 0;  // +1 good, -1 bad, 0 neutral
        unsigned lost = 0;
        if (crc8(covered) != msg[0]) {
            status = "ERROR";
            verdict = -1;
        } else {
            const unsigned ctr = msg[1] & 0x0Fu;
            const unsigned delta = (ctr - lastCtr_) & 0x0Fu;  // modulo-16 distance
            if (!synced_) {
                status = "INITIAL";
                verdict = 1;
            } else if (delta == 0) {
                status = "REPEATED";
            } else if (delta == 1) {
                status = "OK";
                verdict = 1;
            } else if (delta <= maxDelta_) {
                status = "OK_LOST";
                lost = delta - 1;
                verdict = 1;
            } else {
                status = "WRONG_SEQUENCE";
                verdict = -1;
            }
            if (status != "REPEATED") {
                synced_ = true;
                lastCtr_ = ctr;
                lastValid_ = t;
                timedOut_ = false;
            }
        }
        const std::string change = verdict != 0 ? event(t, verdict > 0) : "";
        std::cout << t << ' ' << status;
        if (lost) std::cout << " lost=" << lost;
        if (verdict > 0 && valid_) std::cout << " deliver";
        std::cout << '\n' << change;
    }
};

int main() {
    std::optional<E2eChecker> chk;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "config") {
            unsigned id = 0, maxDelta = 0, okNeeded = 0;
            std::int64_t timeout = 0;
            in >> std::hex >> id >> std::dec >> maxDelta >> timeout >> okNeeded;
            chk.emplace(id, maxDelta, timeout, okNeeded);
            continue;
        }
        std::int64_t t = 0;
        in >> t;
        if (cmd == "tick") {
            chk->tick(t);
        } else {
            std::vector<std::uint8_t> msg;
            std::string b;
            while (in >> b) msg.push_back(static_cast<std::uint8_t>(std::stoul(b, nullptr, 16)));
            chk->receive(t, msg);
        }
    }
}
```

```hint
Keep: `synced`, `lastCtr`, `lastValidTime`, `timedOut`, `valid`, `goodRun`. The counter distance is
`(ctr - lastCtr) & 0x0F`: unsigned wrap-around makes `0 - 15` come out as 1.
```

```hint
An `ERROR` must not update the reference counter: after `5 OK, 6 ERROR, 7`, the last accepted counter
is still 5, so message 7 is `OK_LOST lost=1`. That's correct: message 6 never arrived intact.
```

```stdin
config 1A2 2 100 3
rx 10 A9 00 12 34
rx 20 3B 01 12 35
rx 30 90 02 12 36
rx 40 02 03 12 37
rx 50 02 03 12 37
rx 60 A1 05 12 39
rx 70 0B 06 12 3A
rx 80 98 07 12 3B
rx 90 4D 08 12 3C
rx 100 DF 09 12 3D
```

```expected
10 INITIAL
20 OK
30 OK deliver
30 state VALID
40 OK deliver
50 REPEATED
60 OK_LOST lost=1 deliver
70 ERROR
70 state INVALID
80 OK_LOST lost=1
90 OK
100 OK deliver
100 state VALID
```

```stdin
config 0310 3 50 2
tick 40
tick 51
tick 60
rx 70 AD 3E AA
rx 80 3D 0F AB
rx 90 CD 00 AC
rx 100 9C 01 AD
rx 110 9C 01 AD
rx 130 9C 01 AD
rx 150 9C 01 AD
tick 151
tick 160
rx 170 8A 09 B0
rx 180 43 0A B1
rx 190 05 0F B2
rx 200 23 02 B3
rx 210 5D 06 B4
rx 220 0C 07 B5
```

```expected hidden
51 TIMEOUT
70 INITIAL
80 OK deliver
80 state VALID
90 OK deliver
100 OK deliver
110 REPEATED
130 REPEATED
150 REPEATED
151 TIMEOUT
151 state INVALID
170 INITIAL
180 OK deliver
180 state VALID
190 WRONG_SEQUENCE
190 state INVALID
200 OK_LOST lost=2
210 WRONG_SEQUENCE
220 OK
```

```stdin
config 7 1 30 1
rx 0 7B 00
rx 10 06 01 01 02 03 04 05 06
rx 20 64 03 01
rx 30 BA 04 02
rx 40 95 05 03
rx 50 EB 05 03
rx 100 6C 06 04
rx 105 83 08 04
tick 136
tick 200
rx 201 D3 09 05
rx 202 D2 09 05
```

```expected hidden
0 INITIAL deliver
0 state VALID
10 OK deliver
20 WRONG_SEQUENCE
20 state INVALID
30 OK deliver
30 state VALID
40 ERROR
40 state INVALID
50 OK deliver
50 state VALID
100 TIMEOUT
100 state INVALID
100 INITIAL deliver
100 state VALID
105 WRONG_SEQUENCE
105 state INVALID
136 TIMEOUT
201 ERROR
202 INITIAL deliver
202 state VALID
```
:::

## Design (12 minutes): a power window lift with anti-pinch

"Design the software for a door ECU's power window: switch inputs, a DC motor through an H-bridge,
one-touch up and down, and anti-pinch. The window must never trap a hand." Try it first: requirements,
states, sensing, timing, faults, the safe state. Then read the model answer.

### Model answer

**Clarifying questions:** What sensing exists: Hall sensors on the motor, or only motor current (ripple
counting)? Which switches (local, driver's door over LIN or CAN)? Required pinch force and reaction
time from the customer specification (legal limits exist for pinch force in many markets; ask which
apply)? Is there an ASIL rating for anti-pinch (often it's QM or a low ASIL, but the supplier's safety
analysis decides)? Behavior at low battery voltage and at ignition off?

**Sensing and position:** count Hall pulses (or current ripples) to know the window position and speed.
Learn the end stops (normalization) after the battery is reconnected: until normalized, one-touch up and
anti-pinch are disabled and the window only moves while the switch is held.

**States:** `Idle`, `MovingUp`, `MovingDown`, `AutoUp`, `AutoDown`, `Reversing`, `Blocked`,
`NotNormalized`. One owner (a state machine in one task) gets events from switches, CAN, sensors and
timers; the motor output is only set by this state machine.

**Anti-pinch:** in the pinch zone (for example from 4 mm to 200 mm below the top seal), compare the motor
speed or current against a learned force profile for that position. A drop in speed beyond a threshold
means an obstacle: stop and reverse a fixed distance within the required reaction time. Compensate for
battery voltage, temperature and the seal region (more force is normal at the top), otherwise you get
false reversals in winter.

**Timing:** a 1 to 2 ms periodic task samples the sensors; reaction from detection to motor reversal
must be bounded (tens of ms), so the decision runs in the periodic task, not in a background loop.
Worst-case execution time is measured and budgeted.

**Faults and safe state:** Hall sensor lost (no pulses while powered): stop, set `NotNormalized`, log a
DTC. Motor overcurrent or thermal limit: stop, block for a cooldown. Switch stuck: ignore after a
timeout. CAN timeout on remote commands: stop remote-commanded motion. Watchdog reset: on restart the
motor is off, position is suspect, so require normalization. The safe state is "motor off"; for the
pinch case it's "reverse, then off".

**Testing:** model-in-the-loop for the pinch algorithm with recorded current traces, HIL with a real
motor and a force gauge at several temperatures and voltages, fault injection on sensors and the bus,
and MISRA plus static analysis in CI.

### Check yourself: automotive details

:::quiz
Which faults is an E2E check (CRC with data ID, counter, timeout) designed to detect? (Select all that apply.)

- [x] Corrupted data from a bad gateway or memory
- [x] Repeated, lost or out-of-order messages
- [x] A message that stops arriving or arrives too late
- [x] A message from the wrong sender (masquerade), via the data ID in the CRC
- [ ] A sender that computes the wrong value but transmits it correctly

E2E protects communication between software components, end to end through the bus and gateways. It
can't detect a correct transmission of a wrong value: that's the sender's own safety mechanisms' job.
:::

:::quiz
How do anti-pinch systems commonly detect an obstacle without a force sensor?

- [ ] With a camera on the window
- [x] By watching the motor: a speed drop from Hall pulses or a rise in motor current, compared with a learned profile for that position
- [ ] By measuring the window glass temperature
- [ ] They don't; only pinch strips work

The motor is the force sensor: more load means lower speed and higher current. The learned profile
covers normal friction along the travel, so only an unusual deviation triggers reversal.
:::

:::quiz
What is "freedom from interference" in ISO 26262?

- [ ] Shielding cables against EMI
- [x] Showing that lower-ASIL or QM software can't corrupt higher-ASIL software, in memory, timing or communication
- [ ] Making sure two ECUs don't use the same CAN ID
- [ ] A requirement that all software is ASIL D

Mixed-criticality ECUs need it: memory partitioning (an MPU), timing protection (budgets and
supervision) and protected communication (for example E2E). Otherwise everything would have to be
developed to the highest ASIL present.
:::

:::quiz
What does ASIL decomposition allow?

- [ ] Splitting a function across two ECUs to save cost, with no other conditions
- [x] Implementing an ASIL requirement with redundant, sufficiently independent elements of lower ASIL (for example ASIL D as ASIL B(D) + ASIL B(D))
- [ ] Lowering the ASIL if the code is tested more
- [ ] Ignoring hardware faults

The independence of the two elements must be shown (no common cause failures). The decomposed parts
keep the original ASIL in brackets, because some activities still follow the original ASIL.
:::

## Scorecard

| Area | Strong signal | Weak signal |
| --- | --- | --- |
| Bus knowledge | Arbitration, stuffing, error states, FD; drew the Motorola bit walk correctly | Confused byte order with bit order; "CAN is like UART" |
| Coding | One position list for get and set; handled length 64 and signed values; clean modulo arithmetic | Separate copy-pasted loops per order; `1 << 64` |
| Safety mindset | Status table before code; asked what happens after an error and a timeout | Treated E2E as "check the CRC" only |
| Standards literacy | Knew what ASIL, MISRA, AUTOSAR layers are for, and said when unsure | Name-dropping without meaning, or claiming certification experience they lack |
| Design | Safe state defined, normalization, timing bound, false-positive handling | No fault handling; motor control from multiple places |
| Communication | Thought out loud and stated assumptions | Silent until the code was "done" |

**Follow-up questions they may ask:**

- *"How would you show the 2 ms task always meets its deadline?"* Measure worst-case execution time on
  target with instrumentation (or a trace tool) across worst-case inputs, add margin, and check
  schedulability with response-time analysis for all tasks at their priorities; run deadline
  supervision in production (AUTOSAR OS timing protection or a watchdog with deadline checks).
- *"What is UDS and a DTC?"* Unified Diagnostic Services (ISO 14229) is the request/response
  diagnostic protocol used by testers and workshops (read data, clear DTCs, reflash, security access).
  A diagnostic trouble code records a detected fault with status bits and freeze-frame data.
- *"Why might Motorola signals still be in new DBCs?"* Many legacy signals and big-endian ECUs used it,
  and message layouts are shared across platforms for years; your code must handle both.
