---
title: "Mock Interview 2: Firmware Internals and Updates"
summary: Day 29 - a second full 60-minute embedded C++ interview - a 10-question screening round on startup code, linker sections, NVIC priorities, atomics and C++ for MCUs, Q15 fixed-point math (medium), a bootloader that validates A/B images with CRC-32 and decides what to boot (hard), a fleet logging design question with a model answer, and the scorecard.
---

Same rules as the first mock: timer on, lessons closed, talk out loud, hints and model answer only
afterwards. This loop leans toward firmware internals: what happens before `main`, how interrupts are
prioritized, numeric code without an FPU, and updates in the field.

## Timing plan

| Minutes | Segment | What to aim for |
| --- | --- | --- |
| 0-3 | Introductions | 60-second summary; mention one project you'd like to be asked about |
| 3-12 | Screening questions | 10 crisp answers |
| 12-27 | Coding 1 (medium) | Fixed-point arithmetic with saturation, tested at the extremes |
| 27-45 | Coding 2 (hard) | Image validation and boot decision; say the failure cases first |
| 45-57 | Design | A fleet-wide logging subsystem |
| 57-60 | Your questions | Two prepared questions |

## Screening round

:::quiz
On a Cortex-M, what does the reset handler do before calling `main`? (Select all that apply.)

- [x] Copy the initial values of `.data` from flash to RAM
- [x] Zero `.bss`
- [x] Run static constructors (C++ global objects), often through `__libc_init_array`
- [ ] Allocate the stack with `malloc`

The initial stack pointer comes from the first word of the vector table, loaded by hardware. Clock setup
(`SystemInit`) usually runs early too. Code that runs before `.data` and `.bss` are initialized must not
rely on globals.
:::

:::quiz
`int counter = 5;` at namespace scope. Where do the bytes of `counter` live on a microcontroller?

- [ ] Only in flash
- [ ] Only in RAM
- [x] In RAM (`.data`) at run time, with its initial value stored in flash and copied at startup
- [ ] On the stack of `main`

Initialized mutable globals cost both: flash for the initial image and RAM for the variable. Zero-initialized
globals (`.bss`) cost only RAM.
:::

:::quiz
On Cortex-M, interrupt A has priority 1 and interrupt B has priority 5. Which preempts which?

- [x] A can preempt B: lower numbers are more urgent
- [ ] B can preempt A: higher numbers are more urgent
- [ ] Neither; Cortex-M doesn't nest interrupts
- [ ] It depends on the order they were enabled

On the NVIC a numerically lower priority value is more urgent. Equal-priority interrupts don't preempt each
other. (Group/subpriority settings split the bits; only the group part decides preemption.)
:::

:::quiz
Why is setting `BASEPRI` often better than disabling all interrupts (`PRIMASK`) for a critical section on a
Cortex-M4?

- [ ] It's faster to set
- [x] It masks only interrupts at or below a chosen urgency, so very urgent interrupts (motor control, safety) still run
- [ ] It also stops the DMA
- [ ] `PRIMASK` doesn't exist on Cortex-M4

FreeRTOS uses `BASEPRI` (`configMAX_SYSCALL_INTERRUPT_PRIORITY`) for exactly this. Interrupts above that
level must not call RTOS APIs. Cortex-M0 has no `BASEPRI`, only `PRIMASK`.
:::

:::quiz
On a Cortex-M0, is `std::atomic<int>::fetch_add` lock-free?

- [ ] Yes, Cortex-M0 has `LDREX`/`STREX`
- [x] No: Armv6-M has no exclusive-access instructions, so read-modify-write atomics need a library implementation (typically disabling interrupts)
- [ ] Atomics don't compile for Cortex-M0
- [ ] Only for `char`

Plain aligned loads and stores are atomic on all Cortex-M, but read-modify-write needs `LDREX`/`STREX`
(Armv7-M and later). On M0, toolchains call helper functions, which you may have to provide.
:::

:::quiz
CAN frames with IDs `0x120` and `0x0F5` start transmitting at the same moment. What happens?

- [ ] Both are corrupted and retransmitted
- [x] `0x0F5` wins arbitration; the other node stops transmitting and retries after the frame
- [ ] `0x120` wins because it's larger
- [ ] The bus enters bus-off

During arbitration, a dominant bit (0) overrides a recessive one (1). The lower ID has a 0 where the other
has a 1 first, so it wins without any corruption: lower ID means higher priority.
:::

:::quiz
A UART reports framing errors on every byte received from a new GPS module. Most likely?

- [ ] Wrong parity setting only
- [x] A baud rate mismatch (or the line is inverted), so the stop bit isn't where the receiver expects it
- [ ] The receive buffer is too small
- [ ] Missing flow control

A framing error means the stop bit was sampled as 0. Wrong baud rate is the usual cause; check with a
logic analyzer's UART decoder at the expected rate.
:::

:::quiz
What is CRTP used for in embedded C++?

- [ ] Runtime type identification
- [x] Static polymorphism: a base template calls the derived class's methods without virtual functions
- [ ] Making classes copyable
- [ ] Placing objects in flash

`template <typename D> struct Driver { void start() { static_cast<D*>(this)->hwStart(); } };` resolves
at compile time, allows inlining and needs no vtable. The cost is that there is no common runtime base
type.
:::

:::quiz
In Q15 fixed point, what value does the integer `-32768` represent, and what is the largest value?

- [ ] -1.0 and +1.0
- [x] -1.0 and 32767/32768 (about 0.99997)
- [ ] -0.5 and +0.5
- [ ] -32768.0 and 32767.0

Q15 stores `x * 32768` in an `int16_t`. +1.0 is not representable, which is why `-1 * -1` must saturate.
:::

:::quiz
Why receive a 2 Mbit/s UART stream with DMA instead of an interrupt per byte?

- [ ] DMA has lower latency per byte
- [x] At about 200 000 bytes per second, per-byte interrupts would cost a large share of the CPU and risk overruns; DMA moves bytes without CPU involvement
- [ ] Interrupts can't read the UART data register
- [ ] DMA checks the CRC

Combine circular DMA with the UART idle-line interrupt to process variable-length messages promptly.
:::

## Coding 1 (medium): Q15 arithmetic

"We have no FPU. Implement Q15 add, multiply and a small FIR with saturation." Clarify: rounding mode
(round half up is typical), saturation versus wrap (saturation for signal processing), accumulator width.

:::exercise Q15 fixed-point toolkit {medium}
Implement Q15 operations on `std::int16_t` (value = raw / 32768):

- `add A B`, `sub A B`: saturating (clamp to `[-32768, 32767]`).
- `mul A B`: `(A * B + 0x4000) >> 15` computed in 32 bits (round half up), then saturated. Only
  `-32768 * -32768` overflows.
- `fir N C1..CN X1..XN`: `sum(Ci * Xi)` in a **64-bit** accumulator, then `(acc + 0x4000) >> 15`,
  saturated to 16 bits.
- `toq F`: convert a decimal `F` to Q15: `F * 32768` rounded to the nearest integer (halves away from
  zero), saturated.
- `tof A`: print `A / 32768.0` with 5 decimals.

**Input:** one command per line, raw values as decimal integers. **Output:** the raw `int16_t` result (or
the decimal for `tof`).

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "add") {
            int a, b;
            std::cin >> a >> b;
            std::cout << static_cast<std::int16_t>(a + b) << '\n';   // wraps instead of saturating
        } else {
            std::string rest;
            std::getline(std::cin, rest);
            std::cout << 0 << '\n';
        }
    }
}
```

```cpp solution
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

using q15 = std::int16_t;

q15 sat(std::int64_t v) {
    if (v > INT16_MAX) return INT16_MAX;
    if (v < INT16_MIN) return INT16_MIN;
    return static_cast<q15>(v);
}

q15 qadd(q15 a, q15 b) { return sat(std::int32_t{a} + b); }
q15 qsub(q15 a, q15 b) { return sat(std::int32_t{a} - b); }
q15 qmul(q15 a, q15 b) {
    std::int32_t p = std::int32_t{a} * b;        // Q30, fits: |p| <= 2^30
    return sat((p + 0x4000) >> 15);               // C++20: arithmetic shift
}
q15 fir(const std::vector<q15>& c, const std::vector<q15>& x) {
    std::int64_t acc = 0;                         // up to N * 2^30: needs more than 32 bits
    for (std::size_t i = 0; i < c.size(); ++i) acc += std::int64_t{c[i]} * x[i];
    return sat((acc + 0x4000) >> 15);
}
q15 toQ15(double f) { return sat(static_cast<std::int64_t>(std::llround(f * 32768.0))); }

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "add" || cmd == "sub" || cmd == "mul") {
            int a, b;
            std::cin >> a >> b;
            auto x = static_cast<q15>(a), y = static_cast<q15>(b);
            q15 r = cmd == "add" ? qadd(x, y) : cmd == "sub" ? qsub(x, y) : qmul(x, y);
            std::cout << r << '\n';
        } else if (cmd == "fir") {
            std::size_t n;
            std::cin >> n;
            std::vector<q15> c(n), x(n);
            for (auto& v : c) { int t; std::cin >> t; v = static_cast<q15>(t); }
            for (auto& v : x) { int t; std::cin >> t; v = static_cast<q15>(t); }
            std::cout << fir(c, x) << '\n';
        } else if (cmd == "toq") {
            double f;
            std::cin >> f;
            std::cout << toQ15(f) << '\n';
        } else if (cmd == "tof") {
            int a;
            std::cin >> a;
            std::printf("%.5f\n", a / 32768.0);
            std::fflush(stdout);
        }
    }
}
```

```hint
Do every operation in a wider type and clamp once at the end: `int32_t` for add, sub and mul, `int64_t`
for the FIR accumulator.
```

```hint
`std::llround` rounds halves away from zero. Saturate after rounding, so `toq 1.0` gives 32767.
```

```checks
must int64_t :: The FIR accumulator needs 64 bits.
```

```stdin
add 30000 10000
add -30000 -10000
sub 100 -200
mul 16384 16384
mul -32768 -32768
fir 2 16384 16384 32767 32767
toq 0.5
tof -16384
```

```expected
32767
-32768
300
8192
32767
32767
16384
-0.50000
```

```stdin
mul -32768 32767
mul 1 1
mul -1 16384
sub -32768 1
add 32767 -32768
fir 4 32767 32767 32767 32767 32767 32767 32767 32767
fir 3 -32768 -32768 -32768 32767 32767 32767
toq 1.0
toq -1.0
toq -0.00001
toq 0.25
tof 32767
```

```expected hidden
-32767
0
0
-32768
-1
32767
-32768
32767
-32768
0
8192
0.99997
```
:::

## Coding 2 (hard): bootloader image selection

"Our bootloader has two slots. Write the part that validates each image and decides what to boot." Say
the failure cases before coding: truncated header, bad magic, length mismatch, bad CRC, version rollback,
a new image that keeps crashing.

:::exercise Choose the boot slot {hard}
Each slot holds an image: a 14-byte header followed by the payload. Header (little-endian):

| Offset | Size | Field |
| --- | --- | --- |
| 0 | 4 | magic `49 4D 47 31` ("IMG1") |
| 4 | 2 | version (`uint16`) |
| 6 | 4 | payload length (`uint32`) |
| 10 | 4 | CRC-32 of the payload (`uint32`) |

CRC-32 is the common one (as in zlib/Ethernet): reflected, polynomial `0xEDB88320`, initial value
`0xFFFFFFFF`, final XOR `0xFFFFFFFF` (the CRC of the ASCII string `123456789` is `CBF43926`).

**Input:** one or more scenarios, each three lines:

```
minver V
slot A STATE ATTEMPTS BYTES...
slot B STATE ATTEMPTS BYTES...
```

`STATE` is `empty` (no bytes follow), `confirmed` or `pending` (a new image on trial). `ATTEMPTS` counts
boots of a pending image that didn't confirm.

**Output:** for each scenario, `== scenario K` (1-based), then one validation line per slot in order:

- `X: empty`
- `X: invalid (short header)` if fewer than 14 bytes, else `(bad magic)`, else `(length mismatch)` if the
  byte count isn't `14 + length`, else `(bad crc)`
- `X: rejected vVER < min MINVER` for a valid image older than `minver` (anti-rollback)
- `X: valid vVER`

then, for every **valid** pending slot with `ATTEMPTS >= 3`: `X: rollback after N attempts` (it's not
bootable). Finally the decision among the bootable slots (valid, not rejected, and either confirmed or
pending with fewer than 3 attempts): the highest version wins; on equal versions confirmed beats pending,
then `A` beats `B`. Print `boot X (confirmed)` or `boot X (pending, attempt N)` where `N = ATTEMPTS + 1`;
or `recovery` if nothing is bootable.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    int k = 0;
    while (std::getline(std::cin, line)) {
        if (line.rfind("minver", 0) == 0) std::cout << "== scenario " << ++k << "\nrecovery\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

std::uint32_t crc32(const std::uint8_t* p, std::size_t n) {
    std::uint32_t crc = 0xFFFFFFFFu;
    for (std::size_t i = 0; i < n; ++i) {
        crc ^= p[i];
        for (int k = 0; k < 8; ++k) crc = (crc & 1u) ? (crc >> 1) ^ 0xEDB88320u : crc >> 1;
    }
    return crc ^ 0xFFFFFFFFu;
}

std::uint32_t le32(const std::uint8_t* p) {
    return std::uint32_t{p[0]} | std::uint32_t{p[1]} << 8 | std::uint32_t{p[2]} << 16 | std::uint32_t{p[3]} << 24;
}

struct Slot {
    char name;
    std::string state;
    int attempts = 0;
    std::vector<std::uint8_t> bytes;
    bool valid = false;
    unsigned version = 0;
};

Slot parseSlot(const std::string& line) {
    std::istringstream in(line);
    std::string word, name;
    Slot s;
    in >> word >> name >> s.state;
    s.name = name[0];
    if (s.state != "empty") {
        in >> s.attempts;
        unsigned x;
        while (in >> std::hex >> x) s.bytes.push_back(static_cast<std::uint8_t>(x));
    }
    return s;
}

// Prints the validation line; sets s.valid and s.version for a valid, accepted image.
void validate(Slot& s, unsigned minver) {
    std::cout << s.name << ": ";
    if (s.state == "empty") { std::cout << "empty\n"; return; }
    const auto& b = s.bytes;
    if (b.size() < 14) { std::cout << "invalid (short header)\n"; return; }
    if (b[0] != 0x49 || b[1] != 0x4D || b[2] != 0x47 || b[3] != 0x31) { std::cout << "invalid (bad magic)\n"; return; }
    unsigned version = b[4] | (b[5] << 8);
    std::uint32_t len = le32(&b[6]), crc = le32(&b[10]);
    if (b.size() - 14 != len) { std::cout << "invalid (length mismatch)\n"; return; }
    if (crc32(b.data() + 14, len) != crc) { std::cout << "invalid (bad crc)\n"; return; }
    if (version < minver) { std::cout << "rejected v" << version << " < min " << minver << '\n'; return; }
    s.valid = true;
    s.version = version;
    std::cout << "valid v" << version << '\n';
}

int main() {
    std::string l1, l2, l3;
    int k = 0;
    while (std::getline(std::cin, l1) && std::getline(std::cin, l2) && std::getline(std::cin, l3)) {
        std::cout << "== scenario " << ++k << '\n';
        unsigned minver = static_cast<unsigned>(std::stoul(l1.substr(7)));
        Slot slots[2] = {parseSlot(l2), parseSlot(l3)};
        for (auto& s : slots) validate(s, minver);
        const Slot* best = nullptr;
        for (auto& s : slots) {
            if (!s.valid) continue;
            if (s.state == "pending" && s.attempts >= 3) {
                std::cout << s.name << ": rollback after " << s.attempts << " attempts\n";
                continue;
            }
            bool better = !best || s.version > best->version ||
                          (s.version == best->version && s.state == "confirmed" && best->state != "confirmed");
            if (better) best = &s;
        }
        if (!best) std::cout << "recovery\n";
        else if (best->state == "confirmed") std::cout << "boot " << best->name << " (confirmed)\n";
        else std::cout << "boot " << best->name << " (pending, attempt " << best->attempts + 1 << ")\n";
    }
}
```

```hint
Validate in the order the spec lists the checks, and never read a header field before checking that the
14 header bytes exist. Compare `size - 14` with the length (after checking `size >= 14`) to avoid unsigned
wraparound.
```

```hint
Bitwise CRC-32: `crc ^= byte;` then 8 times `crc = (crc & 1) ? (crc >> 1) ^ 0xEDB88320 : crc >> 1;`,
starting from `0xFFFFFFFF` and inverting at the end.
```

```stdin
minver 1
slot A confirmed 0 49 4D 47 31 03 00 06 00 00 00 DA 57 A7 16 61 70 70 2D 76 33
slot B pending 0 49 4D 47 31 04 00 07 00 00 00 89 F5 3A B7 61 70 70 2D 76 34 21
minver 1
slot A confirmed 0 49 4D 47 31 03 00 06 00 00 00 DA 57 A7 16 61 70 70 2D 76 33
slot B pending 3 49 4D 47 31 04 00 07 00 00 00 89 F5 3A B7 61 70 70 2D 76 34 21
```

```expected
== scenario 1
A: valid v3
B: valid v4
boot B (pending, attempt 1)
== scenario 2
A: valid v3
B: valid v4
B: rollback after 3 attempts
boot A (confirmed)
```

```stdin
minver 1
slot A confirmed 0 49 4D 47 31 03 00 06 00 00 00 DA 57 A7 16 61 70 70 2D 76 33
slot B pending 1 49 4D 47 31 04 00 07 00 00 00 88 F5 3A B7 61 70 70 2D 76 34 21
minver 1
slot A confirmed 0 49 4D 47
slot B confirmed 0 49 4D 47 30 05 00 01 00 00 00 83 16 DC 8C 78
minver 3
slot A confirmed 0 49 4D 47 31 02 00 06 00 00 00 4C 67 A0 61 61 70 70 2D 76 32
slot B empty
minver 0
slot A empty
slot B pending 2 49 4D 47 31 05 00 04 00 00 00 67 BA 8E EB 78 79 7A
```

```expected hidden
== scenario 1
A: valid v3
B: invalid (bad crc)
boot A (confirmed)
== scenario 2
A: invalid (short header)
B: invalid (bad magic)
recovery
== scenario 3
A: rejected v2 < min 3
B: empty
recovery
== scenario 4
A: empty
B: invalid (length mismatch)
recovery
```

```stdin
minver 1
slot A pending 0 49 4D 47 31 03 00 06 00 00 00 DA 57 A7 16 61 70 70 2D 76 33
slot B confirmed 0 49 4D 47 31 03 00 06 00 00 00 DA 57 A7 16 61 70 70 2D 76 33
minver 1
slot A confirmed 0 49 4D 47 31 03 00 06 00 00 00 DA 57 A7 16 61 70 70 2D 76 33
slot B confirmed 0 49 4D 47 31 03 00 06 00 00 00 DA 57 A7 16 61 70 70 2D 76 33
minver 1
slot A pending 2 49 4D 47 31 07 00 00 00 00 00 00 00 00 00
slot B confirmed 0 49 4D 47 31 01 00 03 00 00 00 E5 D4 5D 3F 6F 6C 64
minver 2
slot A pending 5 49 4D 47 31 07 00 00 00 00 00 00 00 00 00
slot B confirmed 0 49 4D 47 31 01 00 03 00 00 00 E5 D4 5D 3F 6F 6C 64
```

```expected hidden
== scenario 1
A: valid v3
B: valid v3
boot B (confirmed)
== scenario 2
A: valid v3
B: valid v3
boot A (confirmed)
== scenario 3
A: valid v7
B: valid v1
boot A (pending, attempt 3)
== scenario 4
A: valid v7
B: rejected v1 < min 2
A: rollback after 5 attempts
recovery
```
:::

## Design (12 minutes): logging for a fleet

"We have 20 000 devices in the field (Cortex-M4, 256 KB RAM, 1 MB internal flash, 8 MB external SPI
flash, LTE modem). Design the logging and diagnostics subsystem so we can debug field issues."

Try it first, then compare.

### Model answer

**Clarify:** What do we need to answer from the logs: crashes, performance, usage? How much cellular data
per device per month (cost)? Privacy constraints? Must logs survive resets and power loss? Latency: real
time or daily upload?

**Requirements I'd propose:** structured events with timestamps and severity; crash records that survive
reset; logs persisted across power loss; configurable verbosity per module at run time; upload on a
schedule and on demand; bounded flash wear and bandwidth.

**Device-side architecture:**

- **Logging API** that is cheap at the call site: `LOG_WARN(MOD_COMMS, EVT_RETRY, attempt)`. Store binary
  records (event ID, timestamp, severity, a few arguments), not formatted strings; the format strings stay
  on the server, keyed by the firmware build ID. That's ten times smaller and avoids `printf` cost.
- **RAM ring buffer** written from any context (ISR-safe: a lock-free SPSC per producer or a short critical
  section), drained by a low-priority logging task.
- **Flash log** in the external flash as a log-structured ring of sectors: records with sequence number
  and CRC, erase-ahead, recovery scan at boot. Wear: 8 MB at, say, 100 KB per day wraps in 80 days, about
  4-5 erase cycles per sector per year, far below the 100 000 cycles NOR flash is typically rated for.
- **Crash record** in a no-init RAM section: fault registers, stacked PC/LR, task name, a few kilobytes of
  the latest log; written by the fault handler, persisted to flash and uploaded on the next boot. Plus
  the reset cause on every boot.
- **Metrics** (counters and histograms: resets by cause, retries, stack watermarks, heap minimum) updated
  in RAM and snapshotted hourly: they're far cheaper than logging every event.
- **Upload:** compressed batches over the existing secure channel, resumable, triggered daily or by a
  crash; acknowledged by the server before the device frees the flash space.

**Server side:** decode with the matching build's dictionary, index by device and firmware version,
dashboards for reset rate per version (that's how a staged rollout is judged), alerts on new crash
signatures.

**Failure modes:** flash full (overwrite the oldest, but never the unsent crash records), power loss
mid-write (CRC per record), logging storms (rate-limit per event ID), the logger itself crashing (keep it
simple, with a watchdog check-in), clock not set at boot (log monotonic uptime plus a boot counter, and
attach wall-clock time when known).

**Testing:** host tests of the record encoder and flash ring with a simulated flash that injects power
cuts at every write step; a soak test on a rig measuring flash erase counts.

## Scorecard

| Area | Strong signal | Weak signal |
| --- | --- | --- |
| Internals | Knew startup, sections, NVIC priorities and atomics on M0 vs M4 | Vague on what runs before `main` |
| Numeric code | Wider intermediate types, saturation, tested the extremes (`-32768 * -32768`) | Overflow in the accumulator, no edge tests |
| Robustness | Bounds checks before reading header fields, explicit failure paths | Read past the buffer on a truncated image |
| Update thinking | Spoke about signatures, rollback, anti-rollback without prompting | Only "check the CRC" |
| Design | Binary logging, power-loss-safe storage, bandwidth and wear budgets | "Use printf and send the text" |
| Communication | Structured, stated assumptions, checked in with the interviewer | Long silences, no summary |
