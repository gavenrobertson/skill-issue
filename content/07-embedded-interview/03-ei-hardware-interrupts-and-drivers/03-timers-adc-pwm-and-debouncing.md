---
title: Timers, ADC, PWM and Debouncing
summary: The arithmetic interviewers expect you to do on a whiteboard - prescaler and auto-reload for a target frequency, PWM duty and resolution, input capture across counter wrap, ADC counts to volts and back, Nyquist and aliasing - plus time-based debouncing, polling versus interrupts and what a watchdog is for.
---

This day is mostly arithmetic. Interviewers hand you a clock frequency and ask for register values, or give
you an ADC reading and ask what voltage it means. The numbers are easy; the traps are the off-by-ones (`+1`
on prescalers), integer overflow in the conversion, and unsigned wrap-around.

## Timers and prescalers

A hardware timer is a counter clocked from the timer clock `f_clk` through a **prescaler**. On STM32-style
timers:

- the counter ticks at `f_tick = f_clk / (PSC + 1)`;
- it counts `0, 1, ..., ARR` and then wraps (an **update event**, usually an interrupt), so one period is
  `ARR + 1` ticks;
- **`f_update = f_clk / ((PSC + 1) * (ARR + 1))`**.

Both registers hold "value minus one". That `+1` is the most common mistake in interviews and in real
firmware (a 1 kHz tick that is really 999 Hz).

**Recipe for a target frequency `f`:** compute the total division `N = f_clk / f`, then split it into
`(PSC + 1) * (ARR + 1)` with both factors at most 65536 for 16-bit registers. Pick a round tick rate when you
can (1 MHz is popular: `PSC + 1 = f_clk / 1 MHz`), and otherwise keep `ARR` large for fine resolution.

```cpp run
#include <cstdint>
#include <iostream>

int main() {
    const std::uint64_t clk = 84'000'000;                  // timer clock
    const std::uint64_t psc = 83, arr = 999;
    std::uint64_t tick = clk / (psc + 1);
    std::uint64_t update = clk / ((psc + 1) * (arr + 1));
    std::cout << "tick " << tick << " Hz, update " << update << " Hz\n";

    // Longest period of a 16-bit timer: both registers at their maximum.
    std::uint64_t maxTicks = 65536ull * 65536ull;
    std::cout << "max period " << maxTicks / clk << "." << (maxTicks % clk) * 100 / clk << " s\n";
}
```

```output
tick 1000000 Hz, update 1000 Hz
max period 51.13 s
```

> **Pitfall:** On many STM32 parts the timer clock is **twice** the APB bus clock whenever the APB prescaler
> is not 1. A timer on a 42 MHz APB1 runs at 84 MHz. Read the clock tree before trusting your math.

:::quiz
A timer clock is 84 MHz. With `PSC = 83` and `ARR = 999`, what is the update (overflow) frequency?

- [ ] 1.0012 kHz
- [x] 1 kHz
- [ ] 84 kHz
- [ ] 1 MHz

`84 MHz / 84 = 1 MHz` tick, and `1 MHz / 1000 = 1 kHz`. Both registers are "minus one".
:::

:::quiz
You need a 50 Hz servo signal with 1 microsecond resolution from a 72 MHz timer clock. Which values?

- [ ] `PSC = 72`, `ARR = 20000`
- [x] `PSC = 71`, `ARR = 19999`
- [ ] `PSC = 71`, `ARR = 20000`
- [ ] `PSC = 7199`, `ARR = 199`

`72 MHz / 72 = 1 MHz` (1 us per tick), and 20000 ticks is 20 ms = 50 Hz. The last option also gives 50 Hz but
with 100 us resolution, too coarse for a servo's 1 to 2 ms pulse.
:::

:::quiz
With a 16 MHz timer clock and 16-bit `PSC` and `ARR`, what is the slowest possible update rate, roughly?

- [ ] Once per 4.1 ms
- [ ] Once per 0.27 s
- [x] Once per 268 s
- [ ] Once per 65.5 s

`65536 * 65536 / 16 MHz = 4294967296 / 16000000 ~ 268.4 s`. For longer intervals, count updates in software
or chain timers.
:::

## PWM

In edge-aligned PWM (mode 1, counting up), the output is high while `CNT < CCR` and low for the rest of the
period. So:

- **frequency** is the timer's update frequency, `f_clk / ((PSC + 1) * (ARR + 1))`;
- **duty cycle** `= CCR / (ARR + 1)`: `CCR = 0` is always low, `CCR >= ARR + 1` is always high;
- **resolution** is `ARR + 1` steps, i.e. `log2(ARR + 1)` bits.

Frequency and resolution trade off against each other: with `PSC = 0`, `ARR + 1 = f_clk / f_pwm`. At 72 MHz a
20 kHz motor PWM (above hearing) has 3600 steps, a bit under 12 bits. **Center-aligned** mode counts up then
down, which halves the frequency for the same `ARR` and places pulses symmetrically, which motor control
needs to sample current in the middle of a pulse.

Common uses: LED dimming (eyes see average brightness; use a gamma table because perception is not linear),
motor speed (with an H-bridge), servos (the **pulse width**, 1 to 2 ms every 20 ms, encodes the angle, not the
duty cycle), buzzers (the frequency is the pitch), and cheap DACs (PWM followed by an RC low-pass filter).

:::quiz
`ARR = 999`, `CCR = 250`, edge-aligned PWM mode 1. What is the duty cycle?

- [x] 25%
- [ ] 25.03%
- [ ] 75%
- [ ] 24.97%

The period is `ARR + 1 = 1000` ticks, and the output is high for `CCR = 250` of them.
:::

:::quiz
A 72 MHz timer with `PSC = 0` generates 20 kHz PWM. How many distinct duty-cycle steps are there?

- [ ] 1024
- [x] 3600
- [ ] 4096
- [ ] 65536

`72 MHz / 20 kHz = 3600 = ARR + 1`, so about 11.8 bits of resolution. If you need more, lower the
frequency or use a part with a high-resolution timer.
:::

## Input capture

In **input capture** mode the timer copies `CNT` into a capture register on an input edge, in hardware, so the
timestamp has no interrupt-latency jitter. Measuring a frequency: capture two consecutive rising edges and
take the difference.

With a 16-bit counter that difference must be computed **modulo 2^16**, which unsigned arithmetic does for
free, as long as at most one wrap happened between the edges. But C++ promotes `std::uint16_t` operands to
`int`, so you must cast the result back:

```cpp run
#include <cstdint>
#include <iostream>

int main() {
    std::uint16_t first = 65000, second = 1500;           // the counter wrapped between the edges
    auto wrong = second - first;                            // int: -63500
    auto right = static_cast<std::uint16_t>(second - first);
    std::cout << wrong << ' ' << right << '\n';
    const std::uint32_t tick = 1'000'000;                   // 1 MHz timer
    std::cout << "frequency " << tick / right << " Hz\n";
}
```

```output
-63500 2036
frequency 491 Hz
```

For periods longer than one counter wrap, count **overflow** (update) events in software and use
`overflows * 65536 + capture` as an extended timestamp. Measuring a high frequency is better done by
**counting edges** over a fixed gate time, since capturing each edge would need an interrupt per edge.

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    std::uint16_t a = 100, b = 65436;
    std::uint16_t d = a - b;
    std::cout << d << ' ' << (a - b) << '\n';
}
```

- [ ] `200 200`
- [x] `200 -65336`
- [ ] `65336 -65336`
- [ ] It doesn't compile: narrowing conversion

`a - b` is computed in `int` (`-65336`); storing it in a `std::uint16_t` reduces it modulo 65536 to 200. The
assignment is not a narrowing error because it is not brace-initialization.
:::

## ADC conversions

An `n`-bit ADC with reference `Vref` maps `0 .. Vref` onto codes `0 .. 2^n - 1`. One **LSB** is
`Vref / 2^n`: for 12 bits and 3.3 V that is about 0.806 mV.

- **Counts to voltage:** `V = code * Vref / 2^n`. Some vendor examples divide by `2^n - 1` so that the top
  code maps exactly to `Vref`; the difference is under one LSB. Say which one you use.
- **Voltage to counts:** `code = V * 2^n / Vref`, clamped to `2^n - 1`.
- **Do it in integers:** `mV = code * 3300 / 4096` fits easily in 32 bits (`4095 * 3300 < 2^24`). Multiply
  before dividing, or you lose all the precision: `code / 4096 * 3300` is 0 for every code below 4096.
- **Voltage dividers:** to measure a battery above `Vref`, divide it down with two resistors. With
  `R1` on top and `R2` to ground, `V_adc = V_bat * R2 / (R1 + R2)`; undo that factor in software.

**Sampling.** The **Nyquist** criterion: to represent a signal you must sample at more than twice its highest
frequency component. Anything above `fs / 2` doesn't disappear, it **aliases**: a 900 Hz tone sampled at
1 kHz looks exactly like a 100 Hz tone. That's why an analog **anti-aliasing low-pass filter** sits in front
of the ADC, and why you can't fix aliasing in software after the fact.

Other things interviewers like to hear: the sample-and-hold capacitor needs enough **sampling time** for the
source impedance (high-impedance dividers need longer sampling or a buffer capacitor); **oversampling and
averaging** `4^k` samples gains `k` bits of resolution if there is some noise; and **ratiometric**
measurement (sensor powered from `Vref`) cancels reference drift.

```cpp run
#include <cstdint>
#include <iostream>

int main() {
    const std::uint32_t vrefMv = 3300, full = 4096;          // 12-bit ADC
    for (std::uint32_t code : {0u, 1241u, 2048u, 4095u}) {
        std::uint32_t mv = code * vrefMv / full;              // multiply first
        std::cout << code << " -> " << mv << " mV\n";
    }
    std::uint32_t code = 2600;                               // battery through a 100k/100k divider
    std::cout << "battery " << code * vrefMv / full * 2 << " mV\n";
}
```

```output
0 -> 0 mV
1241 -> 999 mV
2048 -> 1650 mV
4095 -> 3299 mV
battery 4188 mV
```

:::quiz
A 12-bit ADC with a 3.3 V reference returns 3103. Which voltage is it measuring, approximately?

- [ ] 2.25 V
- [x] 2.50 V
- [ ] 2.75 V
- [ ] 3.10 V

`3103 * 3300 / 4096 ~ 2500 mV`.
:::

:::quiz
A battery is measured through `R1 = 200 kOhm` (top) and `R2 = 100 kOhm` (bottom) into a 12-bit, 3.0 V
reference ADC. The reading is 2048. What is the battery voltage?

- [ ] 1.5 V
- [ ] 3.0 V
- [x] 4.5 V
- [ ] 6.0 V

`V_adc = 2048 * 3.0 / 4096 = 1.5 V`. The divider passes `100 / 300 = 1/3`, so the battery is `4.5 V`.
:::

:::quiz
Which C++ expression correctly converts a 12-bit `code` (as `std::uint32_t`) to millivolts with a 3300 mV
reference?

- [ ] `code / 4096 * 3300`
- [x] `code * 3300 / 4096`
- [ ] `code * (3300 / 4096)`
- [ ] `(code >> 12) * 3300`

Integer division truncates, so divide last. `3300 / 4096` is 0 in integer arithmetic, and `code / 4096` is 0
for every 12-bit code.
:::

:::quiz
A 900 Hz sine wave is sampled at 1 kHz with no anti-aliasing filter. What frequency appears in the samples?

- [ ] 900 Hz
- [x] 100 Hz
- [ ] 1900 Hz
- [ ] Nothing: the samples are all zero

The alias of `f` sampled at `fs` is `|f - k * fs|` for the nearest multiple: `|900 - 1000| = 100 Hz`.
:::

:::quiz
How many samples must you average (with some noise present) to gain 2 extra bits of resolution by
oversampling?

- [ ] 2
- [ ] 4
- [x] 16
- [ ] 256

Each extra bit costs a factor of 4 in samples (noise averages down with the square root of N), so 2 bits
need `4^2 = 16`.
:::

## Debouncing, polling and interrupts

A mechanical button bounces for a few milliseconds when pressed or released. The debouncing styles
interviewers expect you to name, and to be able to code:

| Method | How it works | Trade-off |
|---|---|---|
| **Stable time** | Accept a new level only after it has been unchanged for `D` ms | Adds `D` ms of delay to every press |
| **Lockout** | Accept the first edge immediately, then ignore the input for `D` ms | Instant response, but a single noise spike is taken as a press |
| **Integrator / counter** | Sample every tick, count towards the new level, accept at a threshold | Robust against noise, cheap, runs from a periodic tick |
| **Hardware** | RC filter plus a Schmitt-trigger input | No code, costs parts |

Debounce from a **periodic timer tick** (1 to 10 ms) or from timestamps, never with a busy-wait delay inside
an edge ISR.

**Polling vs interrupts.** Interrupts give low latency and let the CPU sleep, but cost entry overhead and
can storm at high event rates (a bouncing button, a fast encoder). Polling is simple and deterministic,
wastes CPU when nothing happens, and its latency is up to one poll period. Rules of thumb: rare, urgent events
use interrupts; very frequent events use polling, DMA or hardware counters; noisy mechanical inputs use
periodic sampling.

**Watchdog.** A hardware timer that resets the MCU unless software "kicks" it before it expires. Kick it from
the main loop (or a supervisor task) only after confirming every task has checked in, **never from a timer
ISR**, which keeps running happily while the main loop is deadlocked. A **window watchdog** also resets on a
kick that comes too early, catching a loop that runs away. Store a reset-cause flag so the next boot can log
that the watchdog fired.

:::quiz
A button handler uses the "lockout" method with `D = 20 ms`. What is its main weakness compared to waiting
for 20 ms of stable input?

- [ ] It adds 20 ms of delay to every press
- [x] A single short noise spike is reported as a press
- [ ] It can't detect releases
- [ ] It needs an interrupt per bounce

Lockout reacts to the first edge, which is great for latency, but it can't tell a press from a glitch. The
stable-time method rejects glitches shorter than `D` at the cost of `D` ms of delay.
:::

:::quiz
Where should a watchdog be kicked in a main-loop firmware?

- [ ] In the SysTick ISR, so it's kicked at a steady rate
- [x] In the main loop, after every monitored activity has reported progress
- [ ] Right before entering any long loop
- [ ] At the start of every ISR

Kicking from an ISR proves only that interrupts still fire. The point is to detect a main loop or task that
has stopped making progress.
:::

:::quiz
A quadrature encoder on a motor produces 200,000 edges per second. Which approach is most appropriate?

- [ ] A GPIO edge interrupt per edge
- [ ] Polling both pins from the main loop
- [x] The timer's hardware encoder mode, which counts edges without CPU involvement
- [ ] A 1 kHz timer tick that samples the pins

200,000 interrupts per second would consume most of the CPU, and polling at that rate is impossible. Most MCU
timers decode quadrature in hardware.
:::

## Interview answers

**"Configure a timer for a 1 kHz interrupt from an 84 MHz clock."**
"The update rate is the clock over `(PSC + 1)(ARR + 1)`. I want a division of 84,000. A round tick is
convenient, so `PSC = 83` gives 1 MHz and `ARR = 999` gives 1000 ticks per period: exactly 1 kHz. I'd double
check the timer clock in the clock tree, because on STM32 it's doubled when the APB prescaler isn't 1."

**"How do you convert an ADC reading to millivolts?"**
"`code * Vref_mV / 2^n` in integer math, multiplying first so I don't lose precision, and checking the product
fits: for 12 bits and 3300 mV it's under 2^24. If there's a divider in front, I multiply by
`(R1 + R2) / R2` too, and I'd calibrate against the internal reference if accuracy matters."

**"What is aliasing?"**
"Sampling can't distinguish a frequency `f` from `f` plus or minus multiples of the sample rate. Any content
above half the sample rate folds back as a lower frequency and can't be removed afterwards, so you sample at
more than twice the highest frequency of interest and put an analog low-pass filter before the ADC."

**"How do you debounce a button?"**
"I don't use the raw edge interrupt for the logic. I sample the pin from a 1 to 5 ms tick and accept a new
level once it's been stable for about 20 ms, or use a saturating integrator if the line is noisy. If I need
instant response I accept the first edge and lock out for the debounce time. An edge interrupt is fine to wake
the system from sleep, then I switch to sampling."

:::exercise Timer prescaler calculator {easy}
Compute `PSC` and `ARR` for a 16-bit timer and report the frequency you actually get.

**Input:** one query per line: `CLK F`, the timer clock and the target update frequency in Hz
(`1 <= F <= CLK <= 10^9`).

**Method:**

1. `N = round(CLK / F)`, rounding halves up: `N = (CLK + F / 2) / F` in integer division (`F / 2` also
   rounds down).
2. If `N > 65536 * 65536`, print `CLK F impossible`.
3. Otherwise `PSC = ceil(N / 65536) - 1` and `ARR = round(N / (PSC + 1)) - 1`, rounding the same way.
4. The actual frequency in milli-hertz is `round(CLK * 1000 / ((PSC + 1) * (ARR + 1)))`.

**Output:** `CLK F -> PSC=P ARR=A actual=X.YYY Hz`, where `X.YYY` is the milli-hertz value with exactly three
decimals.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t clk, f;
    while (std::cin >> clk >> f) {
        std::uint64_t psc = 0, arr = clk / f;
        std::cout << clk << ' ' << f << " -> PSC=" << psc << " ARR=" << arr << " actual=0.000 Hz\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>

std::uint64_t div_round(std::uint64_t a, std::uint64_t b) { return (a + b / 2) / b; }

int main() {
    std::uint64_t clk, f;
    while (std::cin >> clk >> f) {
        std::cout << clk << ' ' << f << " -> ";
        std::uint64_t n = div_round(clk, f);
        if (n > 65536ull * 65536ull) {
            std::cout << "impossible\n";
            continue;
        }
        std::uint64_t psc = (n + 65535) / 65536 - 1;
        std::uint64_t arr = div_round(n, psc + 1) - 1;
        std::uint64_t mhz = div_round(clk * 1000, (psc + 1) * (arr + 1));
        std::cout << "PSC=" << psc << " ARR=" << arr << " actual=" << mhz / 1000 << '.' << std::setw(3)
                  << std::setfill('0') << mhz % 1000 << std::setfill(' ') << " Hz\n";
    }
}
```

```hint
`ceil(a / b)` in integers is `(a + b - 1) / b`. Choosing the **smallest** prescaler that makes `ARR` fit
keeps `ARR` as large as possible, which gives the finest resolution.
```

```hint
Print milli-hertz as `mhz / 1000`, a dot, then `mhz % 1000` padded to 3 digits with `std::setw(3)` and
`std::setfill('0')`.
```

```stdin
84000000 1000
72000000 50
16000000 7
```

```expected
84000000 1000 -> PSC=1 ARR=41999 actual=1000.000 Hz
72000000 50 -> PSC=21 ARR=65454 actual=50.000 Hz
16000000 7 -> PSC=34 ARR=65305 actual=7.000 Hz
```

```stdin
1000000 1000000
48000000 3
8000000 1
1000 1
100000000 33333
```

```expected hidden
1000000 1000000 -> PSC=0 ARR=0 actual=1000000.000 Hz
48000000 3 -> PSC=244 ARR=65305 actual=3.000 Hz
8000000 1 -> PSC=122 ARR=65040 actual=1.000 Hz
1000 1 -> PSC=0 ARR=999 actual=1.000 Hz
100000000 33333 -> PSC=0 ARR=2999 actual=33333.333 Hz
```

```checks
must 65536 :: The 16-bit register limit (65536) should appear in your calculation.
```
:::

:::exercise Debounce with timestamps {medium}
Implement the two time-based debouncers for an active-low button, driven by timestamped edges like a GPIO
edge interrupt would deliver.

**Input:** the first line is `mode stable D` or `mode lockout D` (`D >= 1` ms). Then lines `T L`: at time
`T` ms the raw pin level becomes `L` (0 or 1). Times are non-decreasing; a line whose `L` equals the current
raw level changes nothing. The last line is `end T`. The raw level and the debounced level both start at 1
(released).

**stable:** when the raw level has been different from the debounced level and unchanged for `D` ms, the
debounced level takes the raw value at that moment (the time of the last raw change plus `D`). If the next raw
change happens exactly at that moment, the acceptance happens first.

**lockout:** an edge at time `T` that is not inside a lockout window and makes the raw level differ from the
debounced level is accepted immediately at `T`, and starts a lockout window until `T + D` (edges at times
`< T + D` are not accepted, but the raw level still changes). When a window ends at time `E`, if the raw level
at `E` (before any edge at time `E` is applied) differs from the debounced level, it is accepted at `E` and a
new window starts until `E + D`.

Only events at times `<= end` happen.

**Output:** one line per debounced change, `T press` (to 0) or `T release` (to 1), then `presses N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w, mode;
    long d;
    std::cin >> w >> mode >> d;
    std::string a;
    while (std::cin >> a) {
        if (a == "end") {
            long t;
            std::cin >> t;
            break;
        }
        int level;
        std::cin >> level;
    }
    std::cout << "presses 0\n";
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string w, mode;
    long d;
    std::cin >> w >> mode >> d;
    int raw = 1, deb = 1;
    long since = 0;          // time of the last raw change
    long lockUntil = -1;     // lockout window end, -1 when none
    long presses = 0;
    auto accept = [&](long t, int level) {
        deb = level;
        if (deb == 0) ++presses;
        std::cout << t << (deb == 0 ? " press" : " release") << '\n';
    };
    // Process everything that happens strictly before or at time t, before the edge at t is applied.
    auto advance = [&](long t) {
        if (mode == "stable") {
            if (raw != deb && since + d <= t) accept(since + d, raw);
        } else {
            while (lockUntil >= 0 && lockUntil <= t) {
                long e = lockUntil;
                lockUntil = -1;
                if (raw != deb) {
                    accept(e, raw);
                    lockUntil = e + d;
                }
            }
        }
    };
    std::string a;
    while (std::cin >> a) {
        long t;
        if (a == "end") {
            std::cin >> t;
            advance(t);
            break;
        }
        t = std::stol(a);
        int level;
        std::cin >> level;
        advance(t);
        if (level == raw) continue;
        raw = level;
        since = t;
        if (mode == "lockout" && lockUntil < 0 && raw != deb) {
            accept(t, raw);
            lockUntil = t + d;
        }
    }
    std::cout << "presses " << presses << '\n';
}
```

```hint
Write an `advance(t)` step that handles everything due up to time `t` (a pending stable acceptance, or the
end of lockout windows) and call it before applying each edge and at `end`.
```

```hint
In lockout mode, the end of a window is itself an event: if the button was released during the window, the
release is only noticed when the window closes.
```

```stdin
mode stable 20
100 0
102 1
103 0
105 1
106 0
300 1
301 0
302 1
end 400
```

```expected
126 press
322 release
presses 1
```

```stdin
mode lockout 20
100 0
102 1
103 0
105 1
106 0
300 1
301 0
302 1
end 400
```

```expected
100 press
300 release
presses 1
```

```stdin
mode lockout 10
5 0
8 1
30 0
40 1
40 0
55 1
end 60
```

```expected hidden
5 press
15 release
30 press
40 release
50 press
60 release
presses 3
```

```stdin
mode stable 10
5 0
15 1
16 0
20 0
end 25
```

```expected hidden
15 press
presses 1
```
:::

:::exercise Input capture with overflow {hard}
Measure a PWM-like input signal with a 16-bit timer's input capture: period, frequency and duty cycle, with
counter overflows and glitch rejection.

**Input:** the first line is `timer HZ glitch G`: the timer ticks at `HZ`, and a rising edge less than `G`
ticks after the previous accepted rising edge is a glitch. Then events in the order they happened:

- `ovf`: the 16-bit counter wrapped from 65535 to 0.
- `rise C` / `fall C`: an edge captured with counter value `C` (0..65535).

The absolute time of an edge is `wraps * 65536 + C`, where `wraps` counts the `ovf` events so far.

**Rules:**

- `rise`: if there is no accepted rise yet, accept it as the reference and print nothing. Otherwise let
  `P = time - lastRise`. If `P < G`, print `glitch at T` (`T` = absolute time), ignore this rise **and the next
  `fall`**. Otherwise print a measurement for the cycle that just ended (below) and make this rise the start of
  a new cycle.
- `fall`: skip it if it must be ignored, or if there is no accepted rise yet. Otherwise, if the current
  cycle has no fall yet, record it (later falls in the same cycle are ignored).
- Measurement line: `period P freq F Hz duty D%`, where `F = round(HZ * 1000 / P)` milli-hertz printed with
  three decimals and `D = round(high * 1000 / P)` per-mille printed with one decimal (`high` = fall time minus
  the cycle's rise time). If the cycle had no fall, print `duty n/a` instead of `duty D%`. Rounding is halves up.

**Output:** the lines above, then `cycles N glitches M`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long hz, g;
    std::cin >> w >> hz >> w >> g;
    std::string ev;
    while (std::cin >> ev) {
        if (ev != "ovf") {
            long c;
            std::cin >> c;
        }
    }
    std::cout << "cycles 0 glitches 0\n";
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <string>

long long div_round(long long a, long long b) { return (a + b / 2) / b; }

int main() {
    std::string w;
    long long hz, g;
    std::cin >> w >> hz >> w >> g;
    long long wraps = 0, lastRise = -1, fallTime = -1;
    bool ignoreFall = false;
    long cycles = 0, glitches = 0;
    std::string ev;
    while (std::cin >> ev) {
        if (ev == "ovf") {
            ++wraps;
            continue;
        }
        long long c;
        std::cin >> c;
        long long t = wraps * 65536 + c;
        if (ev == "rise") {
            if (lastRise < 0) {
                lastRise = t;
                fallTime = -1;
                continue;
            }
            long long p = t - lastRise;
            if (p < g) {
                std::cout << "glitch at " << t << '\n';
                ++glitches;
                ignoreFall = true;
                continue;
            }
            long long mhz = div_round(hz * 1000, p);
            std::cout << "period " << p << " freq " << mhz / 1000 << '.' << std::setw(3) << std::setfill('0')
                      << mhz % 1000 << std::setfill(' ') << " Hz duty ";
            if (fallTime < 0) {
                std::cout << "n/a\n";
            } else {
                long long pm = div_round((fallTime - lastRise) * 1000, p);
                std::cout << pm / 10 << '.' << pm % 10 << "%\n";
            }
            ++cycles;
            lastRise = t;
            fallTime = -1;
        } else if (ev == "fall") {
            if (ignoreFall) {
                ignoreFall = false;
                continue;
            }
            if (lastRise < 0) continue;
            if (fallTime < 0) fallTime = t;
        }
    }
    std::cout << "cycles " << cycles << " glitches " << glitches << '\n';
}
```

```hint
Convert every capture into an absolute 64-bit time right away (`wraps * 65536 + C`). After that, periods and
high times are plain subtractions and you never have to think about the wrap again.
```

```hint
A rising edge that is rejected as a glitch must not become `lastRise`, and it must not clear the fall
recorded for the current cycle.
```

```stdin
timer 1000000 glitch 100
rise 1000
fall 1250
rise 2000
fall 2500
ovf
rise 1000
```

```expected
period 1000 freq 1000.000 Hz duty 25.0%
period 64536 freq 15.495 Hz duty 0.8%
cycles 2 glitches 0
```

```stdin
timer 16000000 glitch 50
rise 60000
fall 64000
ovf
rise 2000
ovf
ovf
rise 2000
fall 2010
```

```expected
period 7536 freq 2123.142 Hz duty 53.1%
period 131072 freq 122.070 Hz duty n/a
cycles 2 glitches 0
```

```stdin
timer 1000 glitch 10
fall 5
rise 100
rise 105
fall 106
fall 150
rise 200
fall 250
fall 260
rise 300
rise 303
fall 304
rise 400
```

```expected hidden
glitch at 105
period 100 freq 10.000 Hz duty 50.0%
period 100 freq 10.000 Hz duty 50.0%
glitch at 303
period 100 freq 10.000 Hz duty n/a
cycles 3 glitches 2
```
:::

Go deeper: [Debouncing inputs](#/learn/rt-interrupts-and-drivers/debouncing-inputs) covers counter,
integrator and shift-register debouncers and button event state machines.
