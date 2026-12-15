---
title: Power and Performance
summary: Sleep modes and wake sources, tickless idle, duty cycling and battery-life arithmetic, clock gating, size versus speed and the -O levels, inlining and unrolling trade-offs, measuring with cycle counters and GPIO toggles, caches, DMA coherency and alignment, and avoiding floating point on cores without an FPU.
---

Power and performance questions test whether you can **reason with numbers**. "This sensor runs on a coin
cell, how long does it last?", "how would you measure how long this ISR takes?", "why did this float
calculation make the loop ten times slower?". Interviewers often hand you a whiteboard calculation; get the
units right and say your assumptions out loud.

## Sleep modes and wake sources

The single biggest lever on battery life is **how much time the MCU spends asleep**. The Cortex-M core gives
you the instructions; the vendor defines the modes:

- `WFI` (wait for interrupt) stops the core clock until an interrupt arrives; `WFE` waits for an event.
  Setting `SLEEPDEEP` in the System Control Register before `WFI` requests the vendor's deep-sleep mode instead.
  `SLEEPONEXIT` returns to sleep automatically after an ISR, for purely interrupt-driven designs.
- Vendor modes trade current for **wake-up latency** and **what survives**. The names differ by vendor (for
  example, STM32 calls them Sleep, Stop and Standby/Shutdown): light sleep keeps everything and wakes in a few
  cycles; deeper modes stop the high-speed clocks and most peripherals, keep RAM, and take microseconds to
  restart the oscillator; the deepest keep only a few backup registers and wake through a **reset**.
- **Wake sources** shrink as you go deeper: from any interrupt, to an RTC alarm, low-power timer, some external
  pins and a few low-power peripherals, down to a wake pin or RTC only.

The answer interviewers want: "pick the deepest mode whose wake-up latency and lost state the application can
tolerate, and remember that transitions cost energy too, so short idle gaps favour light sleep." That
**break-even** reasoning is what the hard exercise below computes.

## Tickless idle

A 1 kHz RTOS tick wakes the CPU 1000 times a second, even when nothing is due for the next 500 ms. **Tickless
idle** (FreeRTOS `configUSE_TICKLESS_IDLE`, Zephyr's tickless kernel) fixes it: when the idle task runs, the
kernel computes how long until the next task needs to wake, stops the periodic tick, programs a low-power
timer for that time, and sleeps. On wake-up (from that timer or any other interrupt) it **corrects the tick
count** by the time actually slept. Interview follow-ups: the low-power timer's resolution limits accuracy;
an early wake by an unrelated interrupt must account for partial time; and very short idle periods aren't
worth suppressing the tick for.

:::quiz
What does tickless idle change?

- [ ] It removes the RTOS tick entirely, so delays stop working
- [x] When nothing is due for a while, the kernel stops the periodic tick, sleeps until the next deadline on a low-power timer, then adjusts the tick count by the time slept
- [ ] It makes the tick faster to reduce latency
- [ ] It moves the tick into the idle task

Delays and timeouts still work in ticks; the kernel just doesn't wake up for ticks where nothing happens.
:::

:::quiz
An MCU draws 4 mA when running (including during mode transitions). Its idle gap is 500 µs. Option 1: light
sleep at 1.2 mA, no transition time. Option 2: deep sleep at 20 µA, but entering and leaving takes 300 µs
spent at the running current. Which uses less charge for this gap?

- [ ] Deep sleep, because 20 µA is much less than 1.2 mA
- [x] Light sleep: 600 nC versus about 1204 nC
- [ ] They're equal
- [ ] Neither; staying awake is cheaper

Light: 1.2 mA x 500 µs = 600 nC. Deep: 4 mA x 300 µs + 20 µA x 200 µs = 1200 + 4 = 1204 nC. Deep sleep only
pays off for gaps long enough to amortize the transition: here, longer than roughly 1 ms.
:::

## Duty cycling and battery-life arithmetic

Most battery devices are **duty-cycled**: asleep most of the time, briefly awake to measure and transmit. The
arithmetic interviewers expect:

```text
average current = sum(I_phase * t_phase) / period
battery life     = usable capacity / average current
```

with consistent units (µA and hours: `mAh * 1000 / µA = hours`). Example: sleep at 2 µA for 990 ms, active at
5 mA for 10 ms, every second:

```text
average = (2 * 990 + 5000 * 10) / 1000 = 51.98 µA
1000 mAh / 51.98 µA = 1000 * 1000 / 51.98 h = 19 238 h = about 2.2 years
```

Notice that the 1% active time uses 96% of the charge: to save power, **shorten or slow down the active
phase first** (fewer wake-ups, less radio time, faster processing then sleep). Then say what the naive formula
ignores: self-discharge, temperature, the cut-off voltage, and peak current limits (a coin cell's capacity
drops sharply under high pulse loads, so radios often need a capacitor). That's why real designs **derate**
the capacity, typically using 70 to 85% of the nominal value.

:::quiz
A device sleeps at 2 µA for 990 ms and is active at 5 mA for 10 ms, repeating every second, on a 1000 mAh
battery. Roughly how long does it last (ignoring derating)?

- [ ] About 23 days
- [ ] About 57 years
- [x] About 2.2 years
- [ ] About 200 hours

Average current is (2 x 990 + 5000 x 10) / 1000 = 51.98 µA; 1000 mAh / 0.05198 mA is about 19 240 hours,
or 2.2 years. The common mistake is to forget the active phase (57 years at 2 µA) or to mix up mA and µA.
:::

:::quiz
A sensor sleeps at 3 µA, wakes once a minute, measures for 800 ms at 1.5 mA, then transmits for 200 ms at
12 mA. Which phase dominates the battery drain?

- [ ] Sleep, because it lasts 59 seconds
- [ ] Measurement
- [x] Transmission
- [ ] They're about equal

Charge per minute: sleep 3 µA x 59 s = 177 µC, measure 1.5 mA x 0.8 s = 1200 µC, transmit 12 mA x 0.2 s =
2400 µC. The radio uses about 64% of the charge, so sending less often (batching readings) is the biggest
win.
:::

:::quiz
A 220 mAh coin cell must last 2 years (17 520 hours) with 80% usable capacity. What is the maximum average
current?

- [ ] About 12.6 µA
- [x] About 10.0 µA
- [ ] About 100 µA
- [ ] About 1 µA

Usable charge is 0.8 x 220 = 176 mAh; 176 mAh / 17 520 h = 0.01005 mA, about 10 µA. A budget like this then
gets split between sleep current and each active phase.
:::

## Clocks and clock gating

Dynamic power in CMOS is roughly proportional to `C * V^2 * f`. That gives you three knobs:

- **Clock gating:** each peripheral has a clock-enable bit; turn off the clocks (and power domains) of
  everything you're not using. A forgotten enabled peripheral clock is a classic "why is sleep current 300 µA
  instead of 3 µA" bug, along with floating GPIO inputs and debug interfaces left powered.
- **Frequency and voltage scaling:** lower frequency (and the lower core voltage it allows) reduces power.
- **Race to idle:** but running slower makes the active phase longer. Since static leakage and the
  peripherals' baseline current keep flowing while awake, it's often better to run fast, finish, and sleep
  deeply. Which wins depends on the part; measure.

:::quiz
A board's sleep current is 350 µA instead of the 5 µA in the datasheet. Which are likely culprits? (Select
all that apply.)

- [x] Peripheral clocks or regulators left enabled before sleeping
- [x] Floating GPIO inputs, or pins driving LEDs or pull-ups
- [x] The debug probe or debug-in-sleep options keeping clocks running
- [ ] The RTOS tick rate being too slow

Sleep current problems are usually about what's left on. Measure with the debugger disconnected, set unused
pins to analog or a defined level, and gate every clock you don't need.
:::

## Size versus speed

Compiler options interviewers expect you to know (GCC/Clang):

| Flag | Meaning |
|---|---|
| `-O0` | No optimization; easy debugging, large and slow |
| `-Og` | Optimize while keeping debugging reasonable |
| `-O1`, `-O2` | Increasing optimization; `-O2` is the usual "release" choice |
| `-O3` | More aggressive: more inlining, vectorization, unrolling; bigger code |
| `-Os` | Optimize for size; very common in flash-limited firmware |
| `-Oz` | Even smaller than `-Os` (Clang, and GCC 12+) |

Plus the embedded staples: `-ffunction-sections -fdata-sections` with `-Wl,--gc-sections` to drop unused code,
**LTO** (`-flto`) for cross-file inlining and dead-code removal, and the map file to see what's big.

**Inlining** removes call overhead and enables further optimization, but copies the body to every call site:
inlining a 200-byte function called from 50 places costs up to 10 KB of flash, and on cores with an
instruction cache, bigger code can be **slower**. **Loop unrolling** trades size for fewer branches. Both are
decisions to make with measurements, which is the real answer to most performance questions.

:::quiz
Why might `-O3` produce **slower** code than `-O2` on a Cortex-M7 with a 16 KB instruction cache?

- [ ] `-O3` disables the cache
- [x] More inlining and unrolling make the hot code bigger, causing more instruction cache misses
- [ ] `-O3` doesn't use the FPU
- [ ] It never does; `-O3` is always faster

Code size is a performance property once there's a cache or slow flash with wait states. Measure the hot paths
at both levels.
:::

## Measuring: cycle counters and GPIO toggles

"How would you measure how long this function or ISR takes?" Good answers, from cheap to elaborate:

- **GPIO toggle + oscilloscope or logic analyzer:** set a pin at entry, clear at exit. Costs a couple of
  cycles, shows the duration, the period, and the **jitter** over thousands of occurrences, and works in ISRs.
- **The DWT cycle counter** (`DWT->CYCCNT`, on Cortex-M3 and up; enable trace in `CoreDebug->DEMCR` and the
  counter in `DWT->CTRL`): read it before and after; cycles / clock frequency = time. It's a 32-bit counter that
  wraps (after about 26.8 s at 160 MHz), so compute differences with unsigned subtraction.
- **Trace tools:** RTOS-aware tracing (for example SEGGER SystemView or Percepio Tracealyzer) and ITM/SWO
  output, for whole-system timelines.
- **Not** `printf` with timestamps in the measured path: it changes the timing you're measuring.

Always measure the **worst case**, not the average: caches cold, the longest input, with interrupts firing.

:::quiz
`DWT->CYCCNT` reads 1 000 000 before a function and 1 007 200 after, on a 72 MHz core. How long did it take?

- [ ] 7.2 ms
- [x] 100 µs
- [ ] 72 µs
- [ ] 10 µs

7200 cycles / 72 000 000 cycles per second = 0.0001 s = 100 µs.
:::

:::quiz
Why compute cycle-counter differences as `uint32_t end - start`?

- [ ] Because the counter counts down
- [x] Unsigned subtraction gives the right elapsed count even when the counter wrapped between the two reads
- [ ] To convert to microseconds
- [ ] Because `int` is slower on ARM

Modular arithmetic: if `start = 0xFFFFFF00` and `end = 0x00000100`, `end - start` as `uint32_t` is `0x200`, the
correct 512 cycles (provided less than one full wrap elapsed).
:::

## Caches, DMA and alignment

On cores with a data cache (Cortex-M7, application processors), **DMA and the cache don't see each other**:

- Before a DMA **transmit** from memory, **clean** (write back) the buffer's cache lines so the DMA reads what the
  CPU wrote.
- After a DMA **receive** into memory, **invalidate** the buffer's lines before the CPU reads it, or it may read
  stale cached data.
- Align DMA buffers to the cache line size (32 bytes on Cortex-M7) and pad them to whole lines, or
  invalidating can destroy neighbouring variables that share a line. Alternatives: place DMA buffers in a
  non-cacheable MPU region or in a tightly coupled memory (TCM) that the DMA can reach.

**Alignment and layout:** Cortex-M3/M4/M7 handle unaligned single loads and stores (slower), but not
multi-word ones like `LDM`/`LDRD`; Cortex-M0 faults on any unaligned access. Struct member order affects
padding, which matters when you have thousands of records:

```cpp run
#include <cstdint>
#include <iostream>

struct Unordered {
    std::uint8_t flags;
    std::uint32_t timestamp;
    std::uint8_t channel;
    std::uint16_t value;
};

struct Ordered {   // largest members first: same data, less padding
    std::uint32_t timestamp;
    std::uint16_t value;
    std::uint8_t flags;
    std::uint8_t channel;
};

int main() {
    std::cout << "Unordered: " << sizeof(Unordered) << " bytes\n";
    std::cout << "Ordered:   " << sizeof(Ordered) << " bytes\n";
    std::cout << "1000 records save " << 1000 * (sizeof(Unordered) - sizeof(Ordered)) << " bytes of RAM\n";
}
```

```output
Unordered: 12 bytes
Ordered:   8 bytes
1000 records save 4000 bytes of RAM
```

:::quiz
On a Cortex-M7 with the data cache enabled, a UART DMA receives into `rxBuf`, and the CPU then reads stale
bytes. What's the fix?

- [ ] Make `rxBuf` `volatile`
- [x] Invalidate the D-cache lines covering `rxBuf` after the DMA completes (with the buffer cache-line aligned and sized), or put it in a non-cacheable region
- [ ] Clean the cache before reading
- [ ] Use a smaller buffer

`volatile` stops the compiler caching values in registers; it doesn't affect the hardware cache. Invalidate
after receive, clean before transmit.
:::

:::quiz
What is `sizeof` of this struct on a typical 32-bit ARM target (4-byte `uint32_t` alignment)?

```cpp
struct Record {
    std::uint8_t flags;
    std::uint32_t timestamp;
    std::uint8_t channel;
    std::uint16_t value;
};
```

- [ ] 8
- [ ] 9
- [x] 12
- [ ] 16

`flags` at 0, 3 bytes padding, `timestamp` at 4, `channel` at 8, 1 byte padding, `value` at 10, total 12
(a multiple of the 4-byte alignment). Ordering members largest-first gives 8.
:::

## Floating point on small cores

- Cortex-M0/M0+/M3 have **no FPU**: every `float` operation is a library call, tens to hundreds of cycles.
- Cortex-M4F and most M33s have a **single-precision** FPU only: `float` is fast, but **`double` is still
  emulated in software**. The trap: `1.5` is a `double` literal, so `float y = x * 1.5;` promotes `x` to
  `double`, multiplies in software and converts back. Write `1.5f`, and compile with `-Wdouble-promotion`
  (and `-fsingle-precision-constant` if you must).
- Using the FPU in tasks makes context switches more expensive (more registers to save; lazy stacking
  mitigates it) and ISRs that use it must be careful too.
- Without an FPU, use **integer or fixed-point arithmetic**: scale to integer units (millivolts, not volts),
  or use Q formats (Q15: a 16-bit value representing -1 to just under +1, multiplying in 32 bits and shifting
  back by 15, with rounding and saturation).

```cpp run
#include <cstdint>
#include <iostream>

// Convert a 12-bit ADC reading (0..4095, 3.3 V full scale) to millivolts without floating point.
constexpr std::uint32_t adcToMillivolts(std::uint32_t raw) {
    return (raw * 3300u + 2047u) / 4095u;   // +2047 rounds to nearest
}

static_assert(adcToMillivolts(0) == 0);
static_assert(adcToMillivolts(4095) == 3300);

int main() {
    for (std::uint32_t raw : {0u, 1u, 1241u, 2048u, 4095u})
        std::cout << raw << " -> " << adcToMillivolts(raw) << " mV\n";
}
```

```output
0 -> 0 mV
1 -> 1 mV
1241 -> 1000 mV
2048 -> 1650 mV
4095 -> 3300 mV
```

:::quiz
On a Cortex-M4F (single-precision FPU), why is this line slow?

```cpp
float scaled = reading * 0.001;
```

- [ ] `float` multiplication is emulated on the M4F
- [x] `0.001` is a `double`, so the multiply happens in emulated double precision and is converted back
- [ ] The compiler can't multiply by constants
- [ ] It isn't slow

Write `0.001f`. `-Wdouble-promotion` flags exactly this mistake, and it's one of the most common performance
bugs on M4F parts.
:::

## Common wrong answers

- "Battery life = capacity / sleep current." The active phases usually dominate.
- "Use the deepest sleep mode always." Transition energy and wake latency can make it worse for short gaps.
- "Measure with `printf` timestamps." Measurement changes the timing; use a pin or the cycle counter.
- "`volatile` fixes DMA cache problems." It doesn't touch the hardware cache.
- "Floats are fine, the M4 has an FPU." For `float`, yes; `double` is still software.

## Interview answers

**"Estimate the battery life of this sensor node."**
"I'd list each phase with its current and duration over one period: sleep, measurement, radio. Average
current is the charge per period divided by the period. Then usable capacity over average current: for a
1000 mAh cell derated to 80%, at 50 µA that's 800 mAh / 0.05 mA = 16 000 hours, a bit under two years. Then
I'd look at which phase dominates; it's usually the radio, so I'd batch transmissions. And I'd verify on the
bench with a current profiler, because sleep currents in datasheets assume everything else is off."

**"How do you measure the execution time of an ISR?"**
"Toggle a GPIO at entry and exit and look at it on a logic analyzer: I get the duration, the jitter and how
often it runs, with almost no overhead. For a single function in code I'd read the DWT cycle counter before and
after, subtracting as unsigned 32-bit to survive wrap-around, and divide by the core clock. I measure the worst
case with caches cold and other interrupts active, not just the average."

**"How do you make firmware smaller?"**
"Look at the map file first to see what's actually big. Then `-Os`, function and data sections with
`--gc-sections`, LTO; remove `printf` and floating-point formatting from the image (a big one); make tables
`const` so they're not copied to RAM; avoid template bloat by moving type-independent code out of templates; and
check that no exceptions, RTTI or iostreams are pulled in."

:::exercise Battery life calculator {easy}
Compute the average current and battery life of a duty-cycled device.

**Input:** `battery MAH`, `usable PERCENT`, then `phase NAME CURRENT_UA DURATION_MS` lines; the phases repeat in
order forever.

**Output:**

```text
period <sum of durations, 0 decimals> ms
average current <sum(I * t) / period, 2 decimals> uA
  <NAME>: <share of the charge per period, 1 decimal>% of charge     (one line per phase)
life <MAH * PERCENT / 100 * 1000 / average, 1 decimal> hours (<hours / 24, 1 decimal> days)
```

Use `double` and `printf`-style rounding.

```cpp starter
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
        // battery / usable / phase
    }
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

struct Phase {
    std::string name;
    double microamps, millis;
};

int main() {
    double mah = 0, usable = 100;
    std::vector<Phase> phases;
    std::string word;
    while (std::cin >> word) {
        if (word == "battery") std::cin >> mah;
        else if (word == "usable") std::cin >> usable;
        else if (word == "phase") {
            Phase p;
            std::cin >> p.name >> p.microamps >> p.millis;
            phases.push_back(p);
        }
    }
    double period = 0, charge = 0;   // ms, uA*ms
    for (const Phase& p : phases) {
        period += p.millis;
        charge += p.microamps * p.millis;
    }
    double average = charge / period;                       // uA
    double hours = mah * usable / 100.0 * 1000.0 / average; // mAh -> uAh, divided by uA
    std::printf("period %.0f ms\n", period);
    std::printf("average current %.2f uA\n", average);
    for (const Phase& p : phases)
        std::printf("  %s: %.1f%% of charge\n", p.name.c_str(), 100.0 * p.microamps * p.millis / charge);
    std::printf("life %.1f hours (%.1f days)\n", hours, hours / 24.0);
}
```

```hint
Accumulate the period (ms) and the charge (µA x ms). Average current is charge / period in µA, and
`mAh * 1000 / µA` gives hours.
```

```stdin
battery 1000
usable 100
phase sleep 2 990
phase active 5000 10
```

```expected
period 1000 ms
average current 51.98 uA
  sleep: 3.8% of charge
  active: 96.2% of charge
life 19238.2 hours (801.6 days)
```

```stdin
battery 220
usable 80
phase sleep 3 59000
phase measure 1500 800
phase radio 12000 200
```

```expected
period 60000 ms
average current 62.95 uA
  sleep: 4.7% of charge
  measure: 31.8% of charge
  radio: 63.5% of charge
life 2795.9 hours (116.5 days)
```

```stdin
battery 2400
usable 80
phase run 8000 1000
```

```expected hidden
period 1000 ms
average current 8000.00 uA
  run: 100.0% of charge
life 240.0 hours (10.0 days)
```

```stdin
battery 1000
usable 90
phase deep 1 9500
phase wake 600 400
phase tx 18000 100
```

```expected hidden
period 10000 ms
average current 204.95 uA
  deep: 0.5% of charge
  wake: 11.7% of charge
  tx: 87.8% of charge
life 4391.3 hours (183.0 days)
```
:::

:::exercise Q15 fixed-point math {medium}
Implement the basic Q15 operations used in DSP code on cores without an FPU. A Q15 value is an
`std::int16_t` `q` representing `q / 32768`.

**Input:** operations, one per line:

- `add A B`: saturating addition: the exact sum, clamped to `[-32768, 32767]`.
- `mul A B`: multiply into 32 bits, add `16384` (`1 << 14`), shift right arithmetically by 15, then clamp.
- `from X`: convert the decimal `X` to Q15: `round(X * 32768)` (halves away from zero, like `std::lround`),
  clamped.
- `to Q`: convert to decimal.

**Output:** `add A B = R`, `mul A B = R`, `from X = R` (echo `X` exactly as given in the input), and
`to Q = D` with `D` printed with 6 decimals.

```cpp starter
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    std::string op;
    while (std::cin >> op) {
        // add / mul / from / to
    }
}
```

```cpp solution
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

using q15 = std::int16_t;

q15 saturate(std::int32_t v) {
    if (v > INT16_MAX) return INT16_MAX;
    if (v < INT16_MIN) return INT16_MIN;
    return static_cast<q15>(v);
}

q15 add(q15 a, q15 b) { return saturate(std::int32_t{a} + b); }

q15 mul(q15 a, q15 b) {
    std::int32_t p = std::int32_t{a} * b;   // Q30
    return saturate((p + (1 << 14)) >> 15);  // round to nearest, back to Q15
}

q15 fromDouble(double x) { return saturate(static_cast<std::int32_t>(std::lround(x * 32768.0))); }

int main() {
    std::string op;
    while (std::cin >> op) {
        if (op == "add" || op == "mul") {
            int a, b;
            std::cin >> a >> b;
            q15 r = op == "add" ? add(static_cast<q15>(a), static_cast<q15>(b)) : mul(static_cast<q15>(a), static_cast<q15>(b));
            std::printf("%s %d %d = %d\n", op.c_str(), a, b, r);
        } else if (op == "from") {
            std::string text;
            std::cin >> text;
            std::printf("from %s = %d\n", text.c_str(), fromDouble(std::stod(text)));
        } else if (op == "to") {
            int q;
            std::cin >> q;
            std::printf("to %d = %.6f\n", q, q / 32768.0);
        }
    }
}
```

```hint
Do all intermediate math in `std::int32_t` and clamp once at the end. `-32768 * -32768` is `+1.0`, which
doesn't fit in Q15: that's the classic case saturation exists for.
```

```hint
Since C++20, `>>` on a negative signed integer is defined as an arithmetic shift (rounding toward minus
infinity), so `(p + (1 << 14)) >> 15` rounds halves up.
```

```stdin
from 0.5
from -0.25
mul 16384 16384
add 30000 10000
to 16384
```

```expected
from 0.5 = 16384
from -0.25 = -8192
mul 16384 16384 = 8192
add 30000 10000 = 32767
to 16384 = 0.500000
```

```stdin
mul -32768 -32768
mul -32768 32767
add -30000 -10000
from 1.0
from -1.0
from 1.5
```

```expected
mul -32768 -32768 = 32767
mul -32768 32767 = -32767
add -30000 -10000 = -32768
from 1.0 = 32767
from -1.0 = -32768
from 1.5 = 32767
```

```stdin
mul 3 16384
mul -3 16384
mul 1 16384
mul -1 16384
to -32768
to 1
from 0.1
from -0.000001
```

```expected hidden
mul 3 16384 = 2
mul -3 16384 = -1
mul 1 16384 = 1
mul -1 16384 = 0
to -32768 = -1.000000
to 1 = 0.000031
from 0.1 = 3277
from -0.000001 = 0
```

```stdin
mul 23170 23170
add 0 0
mul 0 -32768
to 32767
from 0.999
```

```expected hidden
mul 23170 23170 = 16383
add 0 0 = 0
mul 0 -32768 = 0
to 32767 = 0.999969
from 0.999 = 32735
```

```checks
mustnot \bfloat\b :: Q15 math must not use float.
```
:::

:::exercise Sleep mode planner {hard}
Decide which low-power mode to use for each idle gap of a timeline, the way a tickless idle hook does, and
compute the average current.

**Input:**

- `active UA`: current while running, and during mode transitions.
- `mode NAME UA LATENCY_US`: a low-power mode, its current, and its total entry plus exit time (spent at the
  active current).
- `horizon US`: the timeline is `[0, US)`.
- `busy START LEN`: the CPU is busy in `[START, START + LEN)`. Intervals may overlap, touch, have zero length, or
  extend past the horizon (clip them to `[0, horizon)`).

**Rules:** merge overlapping or touching busy intervals. Every maximal idle gap of positive length (in time
order) gets the mode with the **least charge** among modes whose latency fits in the gap
(`LATENCY <= gap`): `active * LATENCY + UA * (gap - LATENCY)`; on ties, the mode listed first. If no mode fits,
the CPU stays awake for the gap at the active current.

**Output:** for each gap, `gap START-END (LEN us): MODE` (or `stay awake`); then `NAME: N gaps` for each mode in
input order; `stay awake: N gaps`; then `busy B us of H, average current X uA` where `X` is the total charge
(busy time at the active current plus every gap's charge) divided by the horizon, with 2 decimals.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
        // active / mode / horizon / busy
    }
}
```

```cpp solution
#include <algorithm>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

struct Mode {
    std::string name;
    long microamps, latency;
    long used = 0;
};

int main() {
    long active = 0, horizon = 0;
    std::vector<Mode> modes;
    std::vector<std::pair<long, long>> busy;
    std::string word;
    while (std::cin >> word) {
        if (word == "active") std::cin >> active;
        else if (word == "horizon") std::cin >> horizon;
        else if (word == "mode") {
            Mode m;
            std::cin >> m.name >> m.microamps >> m.latency;
            modes.push_back(m);
        } else if (word == "busy") {
            long s, l;
            std::cin >> s >> l;
            busy.push_back({std::max(0L, s), std::min(horizon, s + l)});
        }
    }
    std::sort(busy.begin(), busy.end());
    // Merge overlapping or touching busy intervals.
    std::vector<std::pair<long, long>> merged;
    for (const auto& b : busy) {
        if (b.first >= b.second) continue;
        if (!merged.empty() && b.first <= merged.back().second) merged.back().second = std::max(merged.back().second, b.second);
        else merged.push_back(b);
    }
    long long charge = 0;   // uA * us
    long busyTime = 0, cursor = 0, stayedAwake = 0;
    auto idle = [&](long start, long end) {
        long g = end - start;
        if (g <= 0) return;
        Mode* best = nullptr;
        long long bestCharge = 0;
        for (Mode& m : modes) {
            if (m.latency > g) continue;
            long long c = static_cast<long long>(active) * m.latency + static_cast<long long>(m.microamps) * (g - m.latency);
            if (!best || c < bestCharge) { best = &m; bestCharge = c; }
        }
        if (!best) {
            bestCharge = static_cast<long long>(active) * g;
            ++stayedAwake;
        } else {
            ++best->used;
        }
        charge += bestCharge;
        std::printf("gap %ld-%ld (%ld us): %s\n", start, end, g, best ? best->name.c_str() : "stay awake");
    };
    for (const auto& [s, e] : merged) {
        idle(cursor, s);
        busyTime += e - s;
        charge += static_cast<long long>(active) * (e - s);
        cursor = e;
    }
    idle(cursor, horizon);
    for (const Mode& m : modes) std::printf("%s: %ld gaps\n", m.name.c_str(), m.used);
    std::printf("stay awake: %ld gaps\n", stayedAwake);
    std::printf("busy %ld us of %ld, average current %.2f uA\n", busyTime, horizon, static_cast<double>(charge) / horizon);
}
```

```hint
Sort the clipped intervals by start, then merge: if the next one starts at or before the current end, extend
the end. The gaps are between consecutive merged intervals, plus before the first and after the last.
```

```hint
Charges get large (µA x µs over seconds): use `long long`.
```

```stdin
active 4000
horizon 10000
mode sleep 1200 0
mode stop 20 300
mode standby 2 2000
busy 0 500
busy 1000 200
busy 6000 1000
```

```expected
gap 500-1000 (500 us): sleep
gap 1200-6000 (4800 us): stop
gap 7000-10000 (3000 us): stop
sleep: 1 gaps
stop: 2 gaps
standby: 0 gaps
stay awake: 0 gaps
busy 1700 us of 10000, average current 994.40 uA
```

```stdin
active 1000
horizon 5000
mode stop 10 100
busy 3000 2500
busy 0 950
busy 900 100
busy 1050 0
```

```expected
gap 1000-3000 (2000 us): stop
stop: 1 gaps
stay awake: 0 gaps
busy 3000 us of 5000, average current 623.80 uA
```

```stdin
active 5000
horizon 1000
mode light 500 0
```

```expected hidden
gap 0-1000 (1000 us): light
light: 1 gaps
stay awake: 0 gaps
busy 0 us of 1000, average current 500.00 uA
```

```stdin
active 3000
horizon 20000
mode wfi 900 0
mode stop2 5 400
mode shutdown 1 5000
busy 100 100
busy 300 50
busy 2000 100
busy 9000 200
busy 9100 300
busy 15000 4000
```

```expected hidden
gap 0-100 (100 us): wfi
gap 200-300 (100 us): wfi
gap 350-2000 (1650 us): stop2
gap 2100-9000 (6900 us): stop2
gap 9400-15000 (5600 us): stop2
gap 19000-20000 (1000 us): wfi
wfi: 3 gaps
stop2: 3 gaps
shutdown: 0 gaps
stay awake: 0 gaps
busy 4650 us of 20000, average current 934.74 uA
```

```stdin
active 3000
horizon 5000000
mode stop2 5 400
mode shutdown 1 5000
busy 0 100
busy 150 50
```

```expected hidden
gap 100-150 (50 us): stay awake
gap 200-5000000 (4999800 us): shutdown
stop2: 0 gaps
shutdown: 1 gaps
stay awake: 1 gaps
busy 150 us of 5000000, average current 4.12 uA
```
:::

Go deeper: [Watchdogs and low power](#/learn/rt-memory-timing-and-power/watchdogs-and-low-power).
