---
title: "Mock: Silicon Vendor Drivers and BSP"
summary: A full 60-minute loop at a microcontroller vendor's software team - a screening round on register maps, clock trees, startup code, linker scripts, DMA and errata, a PLL clock-tree calculator (medium), a scatter-gather DMA descriptor engine simulator (hard), a portable SPI driver API design question with a model answer, follow-ups and a scorecard.
---

This loop is modeled on the team at a chip company that writes the SDK: the HAL, the low-level
drivers, the startup files and the examples that thousands of customers build on. The bar is
different from a product team's. Your code will run on boards you'll never see, in configurations you
didn't imagine, compiled by three different toolchains. Interviewers listen for **API thinking**
(what will a customer do wrong with this?), **precision about the hardware** (what exactly happens on
this register write?) and **compatibility** (how do we change this without breaking anyone?).

Timer on, lessons closed, talk out loud.

## Timing plan

| Minutes | Segment | What to aim for |
| --- | --- | --- |
| 0-3 | Introductions | Mention any driver, BSP or SDK you've written or ported |
| 3-12 | Screening round | 10 precise answers; say "it depends on the reference manual" when it does |
| 12-27 | Coding 1 (medium) | Clock-tree search with every constraint checked |
| 27-45 | Coding 2 (hard) | DMA descriptor engine; ask about snapshot and error semantics first |
| 45-57 | Design | A portable SPI driver API for an MCU family |
| 57-60 | Your questions | Ask how they handle errata and API deprecation |

## Screening round

:::quiz
A status register has write-1-to-clear (W1C) flags. A driver clears the RX-overrun flag with `SR |= OVR_FLAG;`. What's wrong?

- [ ] Nothing: OR-ing sets the bit, which clears it
- [x] The read-modify-write writes back 1 for every other flag that happened to be set, clearing pending events the driver never handled
- [ ] W1C registers cannot be written from C++
- [ ] It needs `volatile` on the flag constant

For W1C registers, write only the bit you mean to clear: `SR = OVR_FLAG;`. Zeros have no effect. This is
one of the classic SDK bugs: it loses interrupts under load and passes every simple test.
:::

:::quiz
A customer reports that writes to a UART's registers "do nothing" right after `main` starts. What's the first thing to check?

- [ ] The baud rate
- [x] Whether the peripheral's bus clock is enabled in the clock controller (RCC or equivalent) before its registers are accessed
- [ ] Whether the UART ISR is declared `extern "C"`
- [ ] Whether the stack is large enough

On most MCUs a peripheral whose clock is gated ignores writes or reads as zero (or faults). Some parts
also need a short delay or a dummy read-back after enabling the clock before the peripheral responds;
vendors document this in the reference manual or errata.
:::

:::quiz
On a Cortex-M, what are the first two words of the vector table?

- [ ] The reset handler address, then the NMI handler address
- [x] The initial main stack pointer value, then the reset handler address
- [ ] A magic number, then a CRC
- [ ] The HardFault handler, then the reset handler

The core loads `MSP` from word 0 and the PC from word 1 on reset, so the reset handler runs with a
valid stack before any code executes. (Thumb function addresses have bit 0 set.)
:::

:::quiz
What does the reset handler in a typical vendor startup file do before calling `main`? (Select all that apply.)

- [x] Copy `.data` initial values from flash (load address) to RAM (run address)
- [x] Zero `.bss`
- [x] Call system and clock initialization, and run static constructors (for example through `__libc_init_array`)
- [ ] Enable every peripheral clock

Global constructors run before `main`, which is why a C++ global that touches a peripheral in its
constructor can run before the clocks are configured: a classic SDK support ticket.
:::

:::quiz
In a GNU linker script, `.data : { ... } > RAM AT > FLASH` means what?

- [x] The section's run address (VMA) is in RAM, but its initial contents are stored at a load address (LMA) in flash, and startup code must copy them
- [ ] The section is placed in both memories and kept in sync by hardware
- [ ] The section is in flash and RAM is used as a cache
- [ ] It's a syntax error: a section can have only one region

The linker emits symbols such as `_sidata`, `_sdata`, `_edata` (names vary by vendor) so the startup code
knows where to copy from and to.
:::

:::quiz
On a Cortex-M7 with the data cache enabled, a DMA receives into a RAM buffer and the CPU then reads stale data. What's the correct fix?

- [ ] Mark the buffer `volatile`
- [x] Invalidate the D-cache lines covering the buffer after the DMA completes (and align and size the buffer to cache lines), or place the buffer in a non-cacheable region via the MPU
- [ ] Clean the D-cache before reading
- [ ] Disable interrupts during the DMA

`volatile` affects the compiler, not the cache. For transmit buffers you *clean* (write back) before
starting the DMA; for receive buffers you *invalidate* after it completes. Buffers that share a cache line
with other data can lose that data on invalidate, hence the alignment rule (32-byte lines on the M7).
:::

:::quiz
An erratum says: "On silicon revision A, the ADC's first conversion after wake-up may be wrong." How should an SDK handle it?

- [ ] Tell customers to read the errata sheet
- [ ] Always discard the first conversion on every revision, silently
- [x] Implement the documented workaround in the driver, guarded by a check of the silicon revision (or applied unconditionally if it's harmless), with a comment naming the erratum ID
- [ ] Fix it by raising the ADC clock

Customers shouldn't each rediscover the erratum. Naming the erratum in the code lets someone remove the
workaround later and explains the odd code to reviewers. Revision IDs are usually readable from a debug
or device ID register.
:::

:::quiz
A HAL's public header has `struct UartConfig { uint32_t baud; uint8_t parity; };`, and customers declare it on their stack. Version 2 adds a `uint8_t flowControl` field. What can break?

- [ ] Nothing, adding a field is always compatible
- [x] Precompiled binaries built against v1 pass a smaller struct (ABI break), and source that doesn't set the new field may leave it uninitialized
- [ ] Only the field order matters
- [ ] The compiler will reject old code

Common defenses: a `uartConfigDefaults()` function (or `= {}` documented as required), a `size` or
`version` field the driver checks, or opaque handles allocated by the library. Source compatibility and
binary compatibility are separate promises; say which one you're making.
:::

:::quiz
Why are default interrupt handlers in vendor startup files usually declared `__attribute__((weak))` aliases of one `Default_Handler`?

- [x] So that an application can override any handler just by defining a function with the same name, and unhandled interrupts land in one place that's easy to catch in a debugger
- [ ] Weak symbols run faster
- [ ] So that the linker removes unused handlers
- [ ] Because interrupt handlers can't be strong symbols

A strong definition replaces the weak one at link time. A common gotcha: a misspelled handler name (or a
C++ handler missing `extern "C"`, so its name is mangled) silently leaves the weak default in place, and
the first interrupt spins in `Default_Handler`.
:::

:::quiz
A driver must wait for a peripheral's `READY` bit. Which is the best SDK implementation?

- [ ] `while (!(REG & READY)) {}`
- [x] Poll with a timeout (counted in a time base the SDK documents) and return an error code if it expires
- [ ] `delay_ms(10);` then assume it's ready
- [ ] Enable an interrupt and return immediately without telling the caller

An unbounded wait turns a hardware fault (unclocked peripheral, missing crystal) into a hang that the
customer can't diagnose. A timeout plus a specific error code (`TIMEOUT`) is debuggable.
:::

## Coding 1 (medium): clock-tree calculator

"Customers keep asking our support team which PLL values hit their target frequency. Write the
function our configuration tool uses." Ask: which constraints come from the datasheet, is an exact match
required, what's the tie-break, does USB matter?

:::exercise PLL clock-tree calculator {medium}
An MCU (loosely modeled on a common Cortex-M4 family) derives the system clock from an external crystal
`HSE` through a PLL:

- `vin = HSE / M` with `M` in `2..63`; `M` must divide `HSE` exactly and `vin` must be within
  `1 000 000..2 000 000` Hz.
- `vco = vin * N` with `N` in `50..432`; `vco` must be within `100 000 000..432 000 000` Hz.
- `sys = vco / P` with `P` in `{2, 4, 6, 8}`; `sys` must equal the target **exactly**.
- USB needs 48 MHz exactly: `vco / Q == 48 000 000` for some `Q` in `2..15` (exact division).

Search `M` ascending, then `P` ascending (`N` is then determined). Among valid configurations, choose
the **first one that can also make 48 MHz**; if none can, choose the first valid one.

Then derive: the APB1 prescaler is the smallest of `1, 2, 4, 8, 16` that makes `sys / div <= 42 MHz`,
the APB2 prescaler the smallest that makes `sys / div <= 84 MHz` (exact, not rounded), and flash wait
states `ws = (sys - 1) / 30 000 000` (integer division).

**Input:** lines `HSE_HZ TARGET_HZ`.

**Output** per line:
`M=<m> N=<n> P=<p> vco=<vco> sys=<sys> apb1=/<d1> apb2=/<d2> ws=<ws> usb=Q<q>` (or `usb=none`),
or `no solution`, or `error: target out of range` if the target is 0 or above 168 MHz.

```cpp starter
#include <cstdint>
#include <iostream>

using u64 = std::uint64_t;

constexpr u64 MHz = 1000000;

int main() {
    u64 hse, target;
    while (std::cin >> hse >> target) {
        // TODO: search M, N, P within the constraints, prefer a configuration with a
        // 48 MHz USB clock, compute the bus prescalers and flash wait states.
        u64 m = hse / MHz, p = 2, n = target * p / MHz;
        std::cout << "M=" << m << " N=" << n << " P=" << p << " vco=" << target * p << " sys=" << target
                  << " apb1=/1 apb2=/1 ws=0 usb=none\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>

using u64 = std::uint64_t;

struct PllConfig {
    u64 m = 0, n = 0, p = 0, q = 0;   // q == 0: 48 MHz not reachable
    u64 vco = 0, sys = 0;
};

constexpr u64 MHz = 1000000;

// Search M ascending, then P ascending. The first configuration that can also make
// 48 MHz wins; if none can, the first valid configuration wins.
bool findPll(u64 hse, u64 target, PllConfig& out) {
    bool haveAny = false;
    PllConfig first;
    for (u64 m = 2; m <= 63; ++m) {
        if (hse % m != 0) continue;
        u64 vin = hse / m;
        if (vin < 1 * MHz || vin > 2 * MHz) continue;
        for (u64 p = 2; p <= 8; p += 2) {
            u64 vco = target * p;
            if (vco % vin != 0) continue;
            u64 n = vco / vin;
            if (n < 50 || n > 432 || vco < 100 * MHz || vco > 432 * MHz) continue;
            PllConfig c{m, n, p, 0, vco, target};
            for (u64 q = 2; q <= 15; ++q)
                if (vco % q == 0 && vco / q == 48 * MHz) c.q = q;
            if (c.q) { out = c; return true; }
            if (!haveAny) { first = c; haveAny = true; }
        }
    }
    if (haveAny) out = first;
    return haveAny;
}

u64 busDivider(u64 sys, u64 limit) {
    for (u64 d = 1; d <= 16; d *= 2)
        if (sys <= limit * d) return d;   // sys / d <= limit, without rounding
    return 16;
}

int main() {
    u64 hse, target;
    while (std::cin >> hse >> target) {
        if (target == 0 || target > 168 * MHz) {
            std::cout << "error: target out of range\n";
            continue;
        }
        PllConfig c;
        if (!findPll(hse, target, c)) {
            std::cout << "no solution\n";
            continue;
        }
        std::cout << "M=" << c.m << " N=" << c.n << " P=" << c.p << " vco=" << c.vco << " sys=" << c.sys
                  << " apb1=/" << busDivider(c.sys, 42 * MHz) << " apb2=/" << busDivider(c.sys, 84 * MHz)
                  << " ws=" << (c.sys - 1) / (30 * MHz) << " usb=";
        if (c.q) std::cout << 'Q' << c.q << '\n';
        else std::cout << "none\n";
    }
}
```

```hint
Loop `M`, skip it unless `HSE % M == 0` and `vin` is in range; loop `P`; then `N = target * P / vin` must
divide exactly and be in range. Use 64-bit unsigned arithmetic: `target * P` doesn't fit in 32 bits.
```

```hint
Remember the first valid configuration in case none supports USB, but keep searching for one that does.
```

```stdin
8000000 168000000
8000000 72000000
25000000 100000000
12000000 180000000
16000000 84000000
```

```expected
M=4 N=168 P=2 vco=336000000 sys=168000000 apb1=/4 apb2=/2 ws=5 usb=Q7
M=4 N=72 P=2 vco=144000000 sys=72000000 apb1=/2 apb2=/1 ws=2 usb=Q3
M=16 N=128 P=2 vco=200000000 sys=100000000 apb1=/4 apb2=/2 ws=3 usb=none
error: target out of range
M=8 N=168 P=4 vco=336000000 sys=84000000 apb1=/2 apb2=/1 ws=2 usb=Q7
```

```stdin
8000000 48000000
25000000 168000000
26000000 120000000
7000000 16000000
1000000 50000000
32000000 25000000
8000000 0
8000000 13000000
```

```expected hidden
M=4 N=96 P=4 vco=192000000 sys=48000000 apb1=/2 apb2=/1 ws=1 usb=Q4
M=25 N=336 P=2 vco=336000000 sys=168000000 apb1=/4 apb2=/2 ws=5 usb=Q7
M=13 N=120 P=2 vco=240000000 sys=120000000 apb1=/4 apb2=/2 ws=3 usb=Q5
M=7 N=128 P=8 vco=128000000 sys=16000000 apb1=/1 apb2=/1 ws=0 usb=none
no solution
M=16 N=50 P=4 vco=100000000 sys=25000000 apb1=/1 apb2=/1 ws=0 usb=none
error: target out of range
M=4 N=52 P=8 vco=104000000 sys=13000000 apb1=/1 apb2=/1 ws=0 usb=none
```

```stdin
24000000 144000000
50000000 40000000
19200000 96000000
8000000 168000001
```

```expected hidden
M=12 N=144 P=2 vco=288000000 sys=144000000 apb1=/4 apb2=/2 ws=4 usb=Q6
M=25 N=120 P=6 vco=240000000 sys=40000000 apb1=/1 apb2=/1 ws=1 usb=Q5
M=10 N=100 P=2 vco=192000000 sys=96000000 apb1=/4 apb2=/2 ws=3 usb=Q4
error: target out of range
```
:::

The real-world point: a 25 MHz crystal (common for Ethernet) can't make 100 MHz *and* 48 MHz from this
PLL, which is why parts add a second PLL or customers pick a different crystal. A tool that says "no
USB clock possible" early saves a board respin.

## Coding 2 (hard): DMA linked-descriptor engine

"Our new DMA controller supports linked descriptors. Before the RTL is final, we want a C++ model to
write drivers against." Ask: when is a descriptor fetched, what happens if software edits it while the
channel runs, what does a bus error do, can chains loop?

:::exercise DMA scatter-gather engine {hard}
Model one DMA channel moving bytes inside a 1024-byte memory (addresses `0x000..0x3FF`, all zero at
the start) using a table of 16 descriptors.

**Commands** (one per line; addresses are hex, other numbers decimal):

- `write ADDR B1 B2 ...`: store hex bytes starting at `ADDR`.
- `desc ID SRC DST LEN NEXT FLAGS`: define descriptor `ID` (0-15). `NEXT` is the next descriptor's ID
  or `-1` for end of chain. `FLAGS` is a string of `S` (increment source), `D` (increment destination),
  `I` (interrupt on completion), or `-` for none. A fixed address models a peripheral data register.
- `start ID`: print `error: busy` if the channel is busy; otherwise load descriptor `ID`.
- `run N`: run `N` bus cycles. A global cycle counter starts at 0 and increases by 1 per cycle, busy or
  not.
- `abort`: if busy, print `aborted desc ID remaining R` and stop; otherwise `error: idle`.
- `status`: `busy desc ID remaining R` or `idle`.
- `dump ADDR LEN`: print `0xAAA: XX XX ...` (3 and 2 uppercase hex digits).

**Loading** descriptor `ID` takes no cycles. If it isn't defined (or out of range), print
`error: no desc ID` and stop; if its `LEN` is 0, print `error: zero length desc ID` and stop. Otherwise
the channel copies the descriptor (a **snapshot**: later `desc` commands don't affect a transfer already
loaded, but do affect future loads) and becomes busy.

**Each cycle** while busy (cycle number `C`): if the current source or destination address is
`>= 0x400`, print `bus error desc ID addr 0xAAA at cycle C` (checking the source first) and stop.
Otherwise copy one byte from source to destination, increment the addresses per the flags, and decrement
the remaining count. When it reaches 0: if `I` is set print `irq desc ID at cycle C`; then if `NEXT` is
`-1` print `done at cycle C` and stop, else load `NEXT` (chains may loop: a circular buffer).

```cpp starter
#include <array>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>

constexpr unsigned MEM_SIZE = 1024;
constexpr int MAX_DESC = 16;

struct Descriptor {
    unsigned src = 0, dst = 0, len = 0;
    int next = -1;
    bool incSrc = false, incDst = false, irq = false;
    bool defined = false;
};

int main() {
    std::array<std::uint8_t, MEM_SIZE> mem{};
    std::array<Descriptor, MAX_DESC> table{};
    unsigned long long cycle = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "write") {
            unsigned addr, b;
            in >> std::hex >> addr;
            while (in >> b) mem[addr++ % MEM_SIZE] = static_cast<std::uint8_t>(b);
        } else if (cmd == "dump") {
            unsigned addr, len;
            in >> std::hex >> addr >> std::dec >> len;
            char buf[16];
            std::snprintf(buf, sizeof buf, "0x%03X:", addr);
            std::cout << buf;
            for (unsigned i = 0; i < len; ++i) {
                std::snprintf(buf, sizeof buf, " %02X", mem[(addr + i) % MEM_SIZE]);
                std::cout << buf;
            }
            std::cout << '\n';
        }
        // TODO: desc, start, run, abort, status
    }
    (void)table;
    (void)cycle;
}
```

```cpp solution
#include <array>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>

constexpr unsigned MEM_SIZE = 1024;
constexpr int MAX_DESC = 16;

struct Descriptor {
    unsigned src = 0, dst = 0, len = 0;
    int next = -1;
    bool incSrc = false, incDst = false, irq = false;
    bool defined = false;
};

class DmaChannel {
    std::array<std::uint8_t, MEM_SIZE>& mem_;
    const std::array<Descriptor, MAX_DESC>& table_;
    bool busy_ = false;
    int id_ = -1;
    Descriptor cur_;     // snapshot: the hardware fetched it when it was loaded
    unsigned remaining_ = 0;

    void halt() { busy_ = false; id_ = -1; }

    // Fetch a descriptor into the channel. Costs no cycles.
    void load(int id) {
        if (id < 0 || id >= MAX_DESC || !table_[id].defined) {
            std::cout << "error: no desc " << id << '\n';
            return halt();
        }
        if (table_[id].len == 0) {
            std::cout << "error: zero length desc " << id << '\n';
            return halt();
        }
        busy_ = true;
        id_ = id;
        cur_ = table_[id];
        remaining_ = cur_.len;
    }

public:
    DmaChannel(std::array<std::uint8_t, MEM_SIZE>& mem, const std::array<Descriptor, MAX_DESC>& t)
        : mem_(mem), table_(t) {}

    void start(int id) {
        if (busy_) { std::cout << "error: busy\n"; return; }
        load(id);
    }
    void abort() {
        if (!busy_) { std::cout << "error: idle\n"; return; }
        std::cout << "aborted desc " << id_ << " remaining " << remaining_ << '\n';
        halt();
    }
    void status() const {
        if (busy_) std::cout << "busy desc " << id_ << " remaining " << remaining_ << '\n';
        else std::cout << "idle\n";
    }
    // One bus cycle: move one byte.
    void cycle(unsigned long long c) {
        if (!busy_) return;
        for (unsigned a : {cur_.src, cur_.dst}) {
            if (a >= MEM_SIZE) {
                char buf[64];
                std::snprintf(buf, sizeof buf, "bus error desc %d addr 0x%03X at cycle %llu", id_, a, c);
                std::cout << buf << '\n';
                return halt();
            }
        }
        mem_[cur_.dst] = mem_[cur_.src];
        if (cur_.incSrc) ++cur_.src;
        if (cur_.incDst) ++cur_.dst;
        if (--remaining_ > 0) return;
        if (cur_.irq) std::cout << "irq desc " << id_ << " at cycle " << c << '\n';
        if (cur_.next < 0) {
            std::cout << "done at cycle " << c << '\n';
            return halt();
        }
        load(cur_.next);
    }
};

int main() {
    std::array<std::uint8_t, MEM_SIZE> mem{};
    std::array<Descriptor, MAX_DESC> table{};
    DmaChannel ch(mem, table);
    unsigned long long cycle = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "write") {
            unsigned addr, b;
            in >> std::hex >> addr;
            while (in >> b) mem[addr++ % MEM_SIZE] = static_cast<std::uint8_t>(b);
        } else if (cmd == "desc") {
            int id;
            Descriptor d;
            std::string flags;
            in >> id >> std::hex >> d.src >> d.dst >> std::dec >> d.len >> d.next >> flags;
            d.incSrc = flags.find('S') != std::string::npos;
            d.incDst = flags.find('D') != std::string::npos;
            d.irq = flags.find('I') != std::string::npos;
            d.defined = true;
            table[id] = d;   // the channel's active copy is unaffected
        } else if (cmd == "start") {
            int id;
            in >> id;
            ch.start(id);
        } else if (cmd == "run") {
            unsigned long long n;
            in >> n;
            for (unsigned long long i = 0; i < n; ++i) ch.cycle(++cycle);
        } else if (cmd == "abort") {
            ch.abort();
        } else if (cmd == "status") {
            ch.status();
        } else if (cmd == "dump") {
            unsigned addr, len;
            in >> std::hex >> addr >> std::dec >> len;
            char buf[16];
            std::snprintf(buf, sizeof buf, "0x%03X:", addr);
            std::cout << buf;
            for (unsigned i = 0; i < len; ++i) {
                std::snprintf(buf, sizeof buf, " %02X", mem[(addr + i) % MEM_SIZE]);
                std::cout << buf;
            }
            std::cout << '\n';
        }
    }
}
```

```hint
Separate the descriptor *table* (what software writes) from the channel's *current* descriptor (what
the hardware fetched). Copy on load, and increment the copy's addresses.
```

```hint
Overlapping copies are moved byte by byte, forward: copying `0x010..0x012` to `0x011..0x013` smears the
first byte. That's what real DMA does; `memmove` semantics are a software convenience.
```

```stdin
write 000 48 44 52
write 100 11 22 33 44 55
desc 0 000 200 3 1 SD
desc 1 100 203 5 -1 SDI
start 0
status
run 4
status
dump 200 8
run 10
dump 200 8
status
```

```expected
busy desc 0 remaining 3
busy desc 1 remaining 4
0x200: 48 44 52 11 00 00 00 00
irq desc 1 at cycle 8
done at cycle 8
0x200: 48 44 52 11 22 33 44 55
idle
```

```stdin
desc 2 3F0 300 4 3 DI
desc 3 3F0 304 4 2 DI
start 2
write 3F0 A1
run 1
write 3F0 A2
run 1
start 3
write 3F0 A3
run 1
desc 2 3F0 310 2 3 D
write 3F0 A4
run 1
write 3F0 B1
run 1
write 3F0 B2
run 1
status
write 3F0 B3
run 1
write 3F0 B4
run 1
write 3F0 C1
run 1
write 3F0 C2
run 1
status
run 1
dump 300 8
dump 310 2
abort
abort
```

```expected hidden
error: busy
irq desc 2 at cycle 4
busy desc 3 remaining 2
irq desc 3 at cycle 8
busy desc 3 remaining 4
0x300: A1 A2 A3 A4 C2 B2 B3 B4
0x310: C1 C2
aborted desc 3 remaining 3
error: idle
```

```stdin
start 5
run 3
abort
write 010 01 02 03 04
desc 0 010 011 3 1 SDI
desc 1 020 030 0 -1 SD
start 0
run 5
dump 010 4
status
desc 4 3FC 3FE 4 -1 SD
start 4
run 10
status
desc 6 3FE 100 4 -1 SD
write 3FE 7E 7F
start 6
run 3
desc 7 000 3FF 1 9 S
start 7
run 1
status
desc 8 3FF 3FF 2 -1 -
start 8
run 1
status
run 1
```

```expected hidden
error: no desc 5
error: idle
irq desc 0 at cycle 6
error: zero length desc 1
0x010: 01 01 01 01
idle
bus error desc 4 addr 0x400 at cycle 11
idle
bus error desc 6 addr 0x400 at cycle 21
error: no desc 9
idle
busy desc 8 remaining 1
done at cycle 24
```
:::

The second test is a UART receive ring made of two descriptors pointing at each other, each raising an
interrupt when its half fills: the "half-transfer / transfer-complete" pattern. It also edits a
descriptor while it's active; on real hardware that's a race unless the reference manual defines when
descriptors are fetched, which is exactly the question to ask.

## Design (12 minutes): a portable SPI driver API

"We ship 40 microcontrollers in one family. Some have 1 SPI, some 6; some have FIFOs, some DMA, one has
a quad-SPI mode. Design the SPI driver API that every customer will use for the next ten years."

### Model answer

**Clarifying questions:** Who are the users (bare-metal customers, RTOS customers, our own middleware)?
Which toolchains and languages (most vendor SDKs must stay usable from C, so a C API with an optional
C++ wrapper)? Is binary compatibility promised (precompiled libraries) or only source compatibility?
Do we need power management (sleep during transfers)?

**Layering:** a thin register-level layer per IP version (inline functions or macros generated from the
register description files), and a portable driver on top. The driver talks to an *IP version*, not a
part number: parts that share the same SPI block share the code, and a capability structure describes
the differences (FIFO depth, max frame size, DMA support, quad mode).

**API shape:**

- `spiInit(handle, &config)` with a config struct obtained from `spiGetDefaultConfig(&config)`, so new
  fields get safe defaults; or opaque handles with setters.
- Transfers described by a struct: tx buffer, rx buffer (either may be null), length, frame size,
  chip-select behavior, flags. One entry point per mode: blocking with timeout, interrupt-driven with a
  completion callback, DMA with a callback.
- Every function returns a status enum (`OK`, `BUSY`, `TIMEOUT`, `INVALID_ARG`, `UNSUPPORTED`); no
  `assert`-and-hang in release builds.
- Callbacks are documented as running in interrupt context, with a user context pointer.
- Chip select: hardware NSS where available, otherwise a GPIO callback; configurable delays between CS
  and the first clock because many slave devices need them.
- No dynamic allocation; the caller owns the handle storage.

**Concurrency:** the driver isn't thread-safe by itself (documented), and an optional RTOS adaptation
layer adds a mutex per bus plus "lock bus, transfer, unlock" helpers. Bus sharing between devices with
different modes and speeds requires reconfiguring per transfer, which the transfer struct supports.

**Portability and errata:** `spiGetCapabilities()` lets middleware adapt at run time; unsupported
features return `UNSUPPORTED` instead of silently ignoring a flag. Errata workarounds live in the
IP-version layer, keyed by revision.

**Versioning:** semantic versioning of the SDK; deprecate before removing (a deprecated attribute plus
one release of overlap); a `size` or `version` field in config structs if binary compatibility is
promised; a changelog per driver.

**Testing:** host-side unit tests against a mocked register file (catches wrong bits and W1C mistakes);
hardware-in-the-loop on one board per IP version, with a loopback or a reference slave, in every mode
and at the maximum clock; static analysis and MISRA-style checks because customers will ask.

:::quiz
Why base the driver on the SPI block's IP version instead of on the part number?

- [x] Many parts reuse the same peripheral block; keying on the IP version shares one tested implementation and adds new parts by mapping them to an existing version
- [ ] Part numbers are confidential
- [ ] The compiler can't see part numbers
- [ ] IP versions make the code smaller on every part

Vendors typically have dozens of parts and a handful of versions of each peripheral. Testing per IP
version is tractable; testing per part across every mode isn't.
:::

:::quiz
A customer passes a transfer flag for quad-SPI mode on a part that doesn't support it. What should the driver do?

- [ ] Ignore the flag and do a normal transfer
- [x] Return an `UNSUPPORTED` (or invalid-argument) status without touching the hardware
- [ ] Crash with an assert in all builds
- [ ] Emulate quad mode by bit-banging

Silently ignoring flags produces corrupted data that takes days to debug. A clear error at the call is
cheap.
:::

:::quiz
The DMA completion callback is called from the DMA interrupt. Which statement belongs in the driver documentation? (Select all that apply.)

- [x] The callback runs in interrupt context: don't block, and use ISR-safe RTOS calls to signal tasks
- [x] A user context pointer is passed back so one callback can serve several devices
- [ ] The callback may call `spiTransferBlocking` on the same bus
- [ ] The callback runs in the caller's thread

Re-entering a blocking transfer from the completion interrupt of the same bus deadlocks or corrupts
the driver state. Spelling out the context prevents a large class of support tickets.
:::

:::quiz
Which change to a public SDK function is source-compatible for existing callers?

- [ ] Adding a new required parameter
- [ ] Changing a parameter from `uint8_t` to a new `enum class`
- [x] Adding a new function `spiTransferEx()` with the extra options and keeping the old one as a wrapper
- [ ] Renaming the function and its header

The "add a new function, keep the old one, deprecate it later" pattern lets customers migrate on their
own schedule.
:::

### Follow-up questions

**"How do you test a driver for 40 parts with limited boards?"** Group parts by IP version and test
one representative of each on hardware; run the register-level unit tests (mocked registers) for every
part's configuration in CI; add a smoke test on more parts before a release; track coverage of modes,
not just lines.

**"A customer says your SPI driver is too slow for their display."** Measure first: per-byte interrupt
overhead and CS toggling between bytes are the usual suspects. Offer DMA mode, a "keep CS asserted"
flag for multi-part transfers, and frame sizes larger than 8 bits; show numbers from a logic analyzer.

**"Why would a vendor provide both a full HAL and a low-level (LL) layer?"** The HAL is easy and portable
but costs code size and cycles; the LL layer is a thin, inline register interface for customers who need
tight timing or minimal flash. Both should come from the same register description so they don't
drift.

## Scorecard

| Area | Strong signal | Weak signal |
| --- | --- | --- |
| Hardware precision | W1C, clock gating, cache maintenance and startup order explained exactly | "Just set the bit" |
| Coding | Every constraint checked, 64-bit math, snapshot semantics asked about | Overflow in `target * P`, descriptor edits leak into active transfers |
| API thinking | Defaults functions, status codes, documented callback context | Booleans everywhere, silent ignores, hangs on timeout |
| Compatibility | Separates source and binary compatibility; deprecation plan | "We'll just update the header" |
| Testing | Mocked register files plus HIL per IP version | "We test on the eval board" |
| Communication | Asks what the reference manual guarantees | Assumes hardware behavior |

Mid-level hires at a vendor are expected to own a driver end to end: register code, examples,
documentation and customer issues. Bring a story about a hardware bug you found and how you proved it
was the silicon and not your code.
