---
title: "Memory, Reliability and Power: Rapid Fire"
summary: Thirty-five quick questions on heap-free memory management, pools and arenas, stacks and linker sections, hard faults, watchdogs, brown-out, firmware updates, sleep modes, battery math, optimization flags, caches and fixed point, for drilling until the answers are instant.
---

Answer each one in under 30 seconds, out loud if you can. The calculations are the kind interviewers ask you to
do on a whiteboard: do them in your head or on paper, not with a calculator. Miss one? Read the explanation,
and redo the whole page tomorrow.

## Memory

:::quiz
The two main reasons firmware avoids `malloc`/`free` at runtime are:

- [x] Fragmentation over long uptimes, and unbounded or hard-to-bound allocation time
- [ ] `malloc` is not thread-safe, and it's missing from embedded C libraries
- [ ] It uses too much flash, and it's slower than the stack
- [ ] Compilers can't optimize code that uses it

Plus: failures at runtime are hard to handle safely. Allocating once at init is fine.
:::

:::quiz
What kind of fragmentation does a fixed-block pool suffer from?

- [ ] External only
- [x] Internal only (an object smaller than the block wastes the rest)
- [ ] Both
- [ ] Neither

Any free block fits any request, so there's no external fragmentation; the unused tail of each block is the
internal kind.
:::

:::quiz
What are the time complexities of `alloc` and `free` in a fixed-block pool with an intrusive free list?

- [x] O(1) and O(1)
- [ ] O(n) and O(1)
- [ ] O(log n) and O(log n)
- [ ] O(1) and O(n)

Pop the head of the list, push onto the head. That determinism is why RTOSes use pools for messages.
:::

:::quiz
What does `(x + 3) & ~3u` evaluate to for `x = 9`?

- [ ] 9
- [ ] 8
- [x] 12
- [ ] 16

It rounds up to a multiple of 4 (a power of two): 12 & ~3 = 12. Rounding up to 8 would be `(x + 7) & ~7u`.
:::

:::quiz
On a typical 32-bit ARM (or 64-bit) target, what are `sizeof` of these three structs?

```cpp
struct A { std::uint16_t a; std::uint8_t b; };
struct B { std::uint8_t a; std::uint64_t b; };
struct C { std::uint8_t a, b, c; };
```

- [ ] 3, 9, 3
- [x] 4, 16, 3
- [ ] 4, 12, 4
- [ ] 4, 16, 4

A: 2 + 1 + 1 padding (alignment 2). B: `uint64_t` is 8-aligned on ARM EABI and x86-64, so 1 + 7 padding + 8. C:
only bytes, alignment 1, no padding.
:::

:::quiz
Which section holds a global `std::uint8_t frame[1024];` with no initializer?

- [ ] `.data`
- [x] `.bss`
- [ ] `.rodata`
- [ ] `.text`

Zero-initialized (and default-initialized) statics go in `.bss`: RAM only, zeroed by startup code, no flash
image.
:::

:::quiz
Removing `const` from a 4 KB lookup table that's initialized with values changes the memory use how?

- [ ] Nothing changes
- [x] It now also takes 4 KB of RAM (`.data`), in addition to its flash image
- [ ] It moves from RAM to flash
- [ ] It saves 4 KB of flash

Const initialized data lives in flash only. Non-const must be writable, so it lives in RAM and its initial
values are copied from flash at startup.
:::

:::quiz
What does the startup code do before `main`? (Select all that apply.)

- [x] Copy `.data` initial values from flash to RAM
- [x] Zero `.bss`
- [x] Run C++ static constructors
- [ ] Fill the heap with zeros

The order matters too: constructors run after `.data`/`.bss` are set up, which is why they may use other
globals' initial values (but not other constructors' results across translation units: the static
initialization order problem).
:::

:::quiz
What's the most reliable way to catch a task stack overflow at the moment it happens?

- [ ] A canary word checked at each context switch
- [ ] Watermarking
- [x] An MPU guard region below the stack (or ARMv8-M stack limit registers)
- [ ] Making the stack bigger

Canaries and watermarks detect after the fact. An MPU no-access region or `PSPLIM` faults on the offending
access.
:::

:::quiz
Which C++ facilities allocate from the heap by default? (Select all that apply.)

- [x] `std::vector::push_back`
- [x] `std::string` holding a long string
- [ ] `std::array<int, 64>`
- [x] `std::function` holding a large capture

`std::array` is just an in-place C array. Small-string and small-buffer optimizations avoid the heap only for
small contents, and their thresholds are implementation-defined.
:::

## Faults, watchdogs and updates

:::quiz
On a Cortex-M4, which fault does a MemManage, BusFault or UsageFault escalate to when it isn't enabled?

- [ ] NMI
- [x] HardFault
- [ ] PendSV
- [ ] Reset

The configurable faults must be enabled in `SHCSR`; otherwise (or on a fault inside a fault handler) they
escalate, and `HFSR.FORCED` is set.
:::

:::quiz
`CFSR` shows `STKERR` (BusFault on exception stacking) or `MSTKERR`. What's the most likely root cause?

- [ ] A divide by zero
- [x] A stack overflow: the core couldn't push the exception frame
- [ ] A bad interrupt priority
- [ ] An undefined instruction

Stacking faults mean the stack pointer pointed at invalid or protected memory when the exception tried to push
the frame: classic stack overflow (or a corrupted SP).
:::

:::quiz
EXC_RETURN in the fault handler is `0xFFFFFFF9`. Where was the fault and which stack has the frame?

- [ ] Handler mode, MSP
- [x] Thread mode, MSP
- [ ] Thread mode, PSP
- [ ] An ISR, PSP

Bit 3 set: thread mode. Bit 2 clear: MSP. Typical for bare-metal code without an RTOS (or before the scheduler
started).
:::

:::quiz
What makes `IMPRECISERR` hard to debug?

- [ ] It has no status bit
- [x] The failing write was buffered, so the stacked PC points past the instruction that caused it
- [ ] It only happens in ISRs
- [ ] It resets the chip immediately

Disable write buffering temporarily (Cortex-M3/M4 `ACTLR.DISDEFWBUF`) to turn it into a precise fault.
:::

:::quiz
Which is the **wrong** place to kick the watchdog in an RTOS system?

- [ ] A supervisor task that checks every task's heartbeat
- [x] A periodic timer interrupt
- [ ] A timer callback that verifies all tasks' check-in flags first
- [ ] The main loop of a bare-metal system that has only one loop

A timer ISR keeps running while every task is deadlocked, so the watchdog never fires.
:::

:::quiz
After a reset, how does firmware know a watchdog caused it?

- [ ] It can't
- [x] It reads the MCU's reset-cause flags (and clears them), and logs the cause
- [ ] The watchdog writes to flash before resetting
- [ ] The stack still contains the old frame

Every MCU has a reset-cause register (watchdog, brown-out, software, pin, power-on). Logging it is the cheapest
field diagnostic there is.
:::

:::quiz
What does a brown-out reset (BOR) do?

- [ ] Resets the chip on every power-up
- [x] Holds or puts the chip in reset while the supply is below a safe threshold, so it never runs on bad voltage
- [ ] Saves RAM to flash on power loss
- [ ] Lowers the clock speed when the battery is low

Without BOR, a sagging supply can make the CPU execute garbage or corrupt a flash write in progress.
:::

:::quiz
A CRC-32 on a firmware image protects against:

- [x] Accidental corruption (bit errors, truncated downloads)
- [ ] Malicious modification
- [ ] Installing an older version
- [ ] Running out of flash

Anyone can recompute a CRC. Authenticity needs a cryptographic signature; old versions need anti-rollback.
:::

:::quiz
During an A/B update, power is cut while the new image is half written to slot B. What happens at the next
boot?

- [ ] The device is bricked
- [x] Slot B fails verification, and the bootloader boots the untouched image in slot A
- [ ] The bootloader boots the half image and patches it
- [ ] The device boots slot B in a degraded mode

That's the whole point of A/B: the running image is never modified during the update.
:::

:::quiz
MISRA C++:2023 is best described as:

- [ ] A safety certification for products
- [x] A set of coding guidelines for safety-related C++ (C++17), incorporating much of AUTOSAR C++14
- [ ] A static analysis tool
- [ ] An RTOS API standard

Guidelines enforced by tools, with documented deviations, used within processes like ISO 26262.
:::

## Power and performance

:::quiz
A device draws 10 mA for 1 s every minute and 10 µA the rest of the time. Average current?

- [ ] About 10 µA
- [x] About 177 µA
- [ ] About 1 mA
- [ ] About 5 mA

(10 000 µA x 1 s + 10 µA x 59 s) / 60 s = (10 000 + 590) / 60 = 176.5 µA. The 1-second burst dominates.
:::

:::quiz
A 2000 mAh battery, 80% usable, powers a device averaging 100 µA. How long does it last?

- [ ] 2000 hours
- [x] 16 000 hours (about 1.8 years)
- [ ] 20 000 hours
- [ ] 1600 hours

0.8 x 2000 mAh = 1600 mAh; 1600 / 0.1 mA = 16 000 h.
:::

:::quiz
What does `WFI` do on a Cortex-M?

- [ ] Disables all interrupts
- [x] Stops the core clock until an interrupt (or debug event) occurs; with `SLEEPDEEP` set, enters the deep sleep mode
- [ ] Waits for the watchdog
- [ ] Resets the core

Vendor configuration decides what deep sleep means (which clocks stop, what stays powered).
:::

:::quiz
Why is the deepest sleep mode not always the best choice for a short idle gap?

- [x] Entering and leaving it takes time and energy (oscillator start-up, restoring state), which can exceed the savings for short gaps
- [ ] Deep sleep uses more current than light sleep
- [ ] Interrupts can't wake from deep sleep
- [ ] The RTOS forbids it

Break-even time: below it, light sleep wins. Tickless idle implementations pick the mode from the expected idle
time.
:::

:::quiz
Dynamic CMOS power is roughly proportional to:

- [ ] `V * f`
- [x] `C * V^2 * f`
- [ ] `f^2`
- [ ] `C / V`

Voltage matters quadratically, which is why lowering frequency (to allow a lower core voltage) saves more than
the frequency alone suggests.
:::

:::quiz
Which GCC flag optimizes for code size?

- [ ] `-O3`
- [ ] `-Og`
- [x] `-Os`
- [ ] `-ffast-math`

`-Oz` (Clang, GCC 12+) is even more aggressive about size. Add `-ffunction-sections -fdata-sections` and
`-Wl,--gc-sections`.
:::

:::quiz
`-ffunction-sections -fdata-sections` with `-Wl,--gc-sections` does what?

- [ ] Speeds up the code
- [x] Puts each function and object in its own section so the linker can drop the unused ones
- [ ] Enables LTO
- [ ] Splits the binary into overlays

Without it, the linker can only drop whole object files, and one used function keeps its whole file alive.
:::

:::quiz
A core runs at 168 MHz. The DWT cycle counter advances by 16 800 across a function. Its duration?

- [ ] 16.8 µs
- [x] 100 µs
- [ ] 1 ms
- [ ] 10 µs

16 800 / 168 000 000 s = 0.0001 s.
:::

:::quiz
What's the cheapest way to see an ISR's duration **and** its jitter over thousands of runs?

- [ ] `printf` a timestamp at entry and exit
- [x] Toggle a GPIO at entry and exit and watch it on a logic analyzer or scope
- [ ] Single-step it in the debugger
- [ ] Count instructions in the disassembly

A pin costs a couple of cycles, doesn't disturb timing, and shows every occurrence.
:::

:::quiz
On a Cortex-M7, before starting a DMA **transmit** from a cached buffer the CPU just filled, you must:

- [x] Clean (write back) the buffer's D-cache lines
- [ ] Invalidate the buffer's D-cache lines
- [ ] Disable interrupts
- [ ] Nothing

Otherwise the latest data may still sit in the cache and the DMA reads stale RAM. Receive is the opposite:
invalidate after the DMA writes.
:::

:::quiz
What is `mul(16384, 16384)` in Q15 (multiply in 32 bits, add `1 << 14`, shift right 15)?

- [ ] 16384
- [x] 8192
- [ ] 268435456
- [ ] 4096

16384 is 0.5 in Q15; 0.5 x 0.5 = 0.25 = 8192.
:::

:::quiz
On a Cortex-M4F, which line triggers slow software floating point?

- [ ] `float y = x * 0.5f;`
- [x] `float y = x * 0.5;`
- [ ] `int y = x >> 1;`
- [ ] `float y = x + x;`

`0.5` is a `double`, so `x` is promoted and the multiply runs in emulated double precision. `-Wdouble-promotion`
catches it.
:::

:::quiz
An M0+ (no FPU) must convert a 12-bit ADC reading to millivolts (3300 mV full scale). The best approach is:

- [ ] `float mv = raw * 3.3f / 4095.0f * 1000.0f;`
- [x] `std::uint32_t mv = (raw * 3300u + 2047u) / 4095u;`
- [ ] `double mv = raw * 0.805860806;`
- [ ] A 4096-entry lookup table of floats

Integer math with rounding is exact enough, small and fast. The float version pulls in a software float library
and costs far more cycles.
:::

:::quiz
Why can larger code (more inlining) be slower?

- [ ] Inlined code skips optimizations
- [x] It can overflow the instruction cache or prefetch buffer, and on flash with wait states every miss costs cycles
- [ ] Function calls are free on ARM
- [ ] The linker reorders inlined code

On MCUs running from flash, the flash accelerator or cache is small; hot loops that fit run much faster than ones
that don't.
:::

:::quiz
A board's sleep current is 10x the datasheet value. What's the **first** thing to try?

- [ ] Replace the MCU
- [x] Measure with the debugger disconnected, and check for enabled peripheral clocks, floating or driven pins, and external parts still powered
- [ ] Raise the RTOS tick rate
- [ ] Switch to `-O3`

Sleep current is a whole-board property. The datasheet number assumes everything else is off.
:::
