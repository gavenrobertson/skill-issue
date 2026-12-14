---
title: Debouncing Inputs
summary: Why mechanical contacts bounce, why edge interrupts are the wrong tool for raw buttons, and how counter, integrator and shift-register debouncers turn a noisy sampled signal into clean press, release, click and long-press events.
---

Press a button and the contacts do not close once: they hit, rebound and chatter for a while before they
settle. On a scope the line toggles tens or hundreds of times over the first few milliseconds (worn or
cheap switches can be much worse). Firmware that counts edges counts every one of them, so a single press
becomes a burst of "presses".

## Why not just use an edge interrupt?

A GPIO edge interrupt on a raw button fires **once per bounce**: an interrupt storm, each one stealing CPU
and possibly starving more important ISRs. Edge interrupts are fine for clean digital signals (another
chip's data-ready line). For mechanical inputs the robust pattern is:

1. **Sample** the pin periodically from a timer (every 1 to 10 ms is typical), or use the first edge only
   to *wake* the system and then switch to sampling.
2. Feed the samples to a **debouncer** that only accepts a new level once it has been stable long enough.
3. Generate **events** (press, release, click, long press) from the debounced level.

Sampling also acts as a crude low-pass filter for electrical noise, and the debounce time is now a
number in your code instead of an RC constant on the board.

## Counter debouncer

Keep the debounced (stable) state and a counter. Each sample that differs from the stable state increments
the counter; a sample that agrees resets it. When the counter reaches `N`, accept the new state.

```cpp
struct CounterDebouncer {
    int threshold;          // N consecutive disagreeing samples
    bool stable = false;
    int count = 0;
    bool sample(bool raw) {             // returns true when the stable state changes
        if (raw == stable) { count = 0; return false; }
        if (++count < threshold) return false;
        stable = raw;
        count = 0;
        return true;
    }
};
```

With a 1 ms sample period and `N = 10`, a level must hold for 10 ms. Any single glitch resets the count,
which is strict: a noisy line that is "mostly 1" may never be accepted.

## Integrator debouncer

The **integrator** is more forgiving: a counter moves up by one on each 1-sample and down by one on each 0,
saturating at `0` and `MAX`. The output only switches to 1 when the integrator hits `MAX` and only back to
0 when it hits `0`. Between the two it keeps its previous value: **hysteresis**. Occasional noise only slows
the transition down instead of restarting it.

```cpp run
#include <iostream>
#include <string>

int main() {
    // A press with bounce at the start, one noise spike in the middle, then a release with bounce.
    const std::string raw = "0010110111110111111111101000100000000";
    const int N = 4, MAX = 4;

    bool cStable = false; int cCount = 0;     // counter debouncer
    bool iOut = false; int integ = 0;         // integrator debouncer
    std::string counterOut, integOut;
    for (char ch : raw) {
        bool s = ch == '1';
        if (s == cStable) cCount = 0;
        else if (++cCount == N) { cStable = s; cCount = 0; }
        counterOut += cStable ? '1' : '0';

        integ += s ? 1 : -1;
        if (integ < 0) integ = 0;
        if (integ > MAX) integ = MAX;
        if (integ == MAX) iOut = true;
        if (integ == 0) iOut = false;
        integOut += iOut ? '1' : '0';
    }
    std::cout << "raw        " << raw << '\n'
              << "counter    " << counterOut << '\n'
              << "integrator " << integOut << '\n';
}
```

```output
raw        0010110111110111111111101000100000000
counter    0000000000111111111111111111111100000
integrator 0000000001111111111111111111110000000
```

Both reject the bounce and the spike. The counter had to wait for an unbroken run of four 1s; the
integrator accepted "mostly 1s" one tick earlier, because the isolated 0s only pushed it back by one step
instead of restarting it. The price is that with heavy noise the integrator drifts slowly towards its
limits, so its reaction time is less predictable.

## Shift-register debouncer

Jack Ganssle's widely copied version keeps the last 8 (or 16) samples in an integer and accepts a level
only when **all** of them agree. It is tiny and branch-light:

```cpp
std::uint8_t history = 0;
bool stable = false;
void sample(bool raw) {
    history = static_cast<std::uint8_t>((history << 1) | raw);
    if (history == 0xFF) stable = true;
    else if (history == 0x00) stable = false;     // anything in between: keep the old state
}
```

For a whole port of buttons, **vertical counters** run one debouncer per bit using bitwise operations on
a 32-bit word, so debouncing 32 inputs costs a few instructions per tick.

## From levels to events

Applications rarely want levels; they want events. Built on the debounced level, with the tick at which
it changed:

- **press** / **release**: the debounced edges;
- **click**: a release that came before the long-press time;
- **long press**: emitted once, *while still held*, when the hold time reaches a threshold (so the user
  gets feedback without releasing);
- **auto-repeat**: after the long press, emitted every `R` ticks while held (think volume buttons).

All of it is a small state machine run from the same periodic tick, with no blocking and no timers per
button.

> **Pitfall:** Do not debounce in the ISR of a GPIO edge with a busy-wait (`delay_ms(20)` inside the
> handler). That blocks every lower-priority interrupt and all tasks for the debounce time. Sample from a
> timer tick, or defer to a task.

:::quiz
A counter debouncer with `N = 3` sees the samples `1 1 0 1 1 1` starting from a stable 0. On which sample
(1-based) does the stable state become 1?

- [ ] 3
- [x] 6
- [ ] 5
- [ ] Never

The 0 at sample 3 resets the count; samples 4, 5 and 6 are the three consecutive 1s.
:::

:::exercise Counter debouncer {easy}
Implement the counter debouncer and report every change of the debounced state.

**Input:** a threshold `N` (`N >= 1`) and a string of `0`/`1` samples, one per tick (ticks are numbered
from 0).

**Rules:** the stable state starts at `0` and the counter at `0`. For each sample: if it equals the stable
state, the counter resets to 0; otherwise the counter increases and, when it reaches `N`, the stable state
flips and the counter resets.

**Output:** for each change, `tick T: pressed` (to 1) or `tick T: released` (to 0); then
`changes C, final S`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int n;
    std::string samples;
    std::cin >> n >> samples;
    std::cout << "changes 0, final 0\n";
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    int n;
    std::string samples;
    std::cin >> n >> samples;
    bool stable = false;
    int count = 0, changes = 0;
    for (std::size_t t = 0; t < samples.size(); ++t) {
        bool s = samples[t] == '1';
        if (s == stable) {
            count = 0;
            continue;
        }
        if (++count < n) continue;
        stable = s;
        count = 0;
        ++changes;
        std::cout << "tick " << t << ": " << (stable ? "pressed" : "released") << '\n';
    }
    std::cout << "changes " << changes << ", final " << (stable ? 1 : 0) << '\n';
}
```

```hint
Remember to reset the counter after a flip, otherwise the next change is accepted too early.
```

```stdin
3 0101101110111100011000
```

```expected
tick 8: pressed
tick 16: released
changes 2, final 0
```

```stdin
1 0110
```

```expected
tick 1: pressed
tick 3: released
changes 2, final 0
```

```stdin
5 1111011110000011111
```

```expected hidden
tick 18: pressed
changes 1, final 1
```
:::

:::exercise Multi-channel integrator {medium}
Debounce several inputs with integrator debouncers and report each channel's transitions.

**Input:** the first line is `max M` (`M >= 1`). Each following line is `NAME SAMPLES`, a channel and its
`0`/`1` samples, one per tick from tick 0.

**Rules:** per channel the integrator starts at 0 and the output at 0. For each sample, add 1 for a `1` or
subtract 1 for a `0`, clamped to `[0, M]`. If the integrator equals `M` the output becomes 1; if it equals 0
the output becomes 0; otherwise it keeps its value.

**Output:** per channel, in input order: `NAME: ` followed by its transitions as `+T` (output went to 1 at
tick `T`) or `-T` (went to 0), separated by spaces, or `none` if there were none; then ` (final V)` with the
final output. Example: `start: +5 -20 (final 0)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word, name, samples;
    int m;
    std::cin >> word >> m;
    while (std::cin >> name >> samples) {
        std::cout << name << ": none (final 0)\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string word, name, samples;
    int m;
    std::cin >> word >> m;
    while (std::cin >> name >> samples) {
        int integ = 0;
        bool out = false;
        std::string events;
        for (std::size_t t = 0; t < samples.size(); ++t) {
            integ += samples[t] == '1' ? 1 : -1;
            if (integ < 0) integ = 0;
            if (integ > m) integ = m;
            bool next = integ == m ? true : integ == 0 ? false : out;
            if (next != out) {
                if (!events.empty()) events += ' ';
                events += (next ? '+' : '-') + std::to_string(t);
                out = next;
            }
        }
        std::cout << name << ": " << (events.empty() ? "none" : events) << " (final " << (out ? 1 : 0) << ")\n";
    }
}
```

```hint
The hysteresis is the "otherwise it keeps its value" part: between 0 and `M`, the output does not depend on
the integrator at all.
```

```stdin
max 3
start 0110111011100001000100
stop 1111
noisy 0101010101010101
```

```expected
start: +5 -13 (final 0)
stop: +2 (final 1)
noisy: none (final 0)
```

```stdin
max 1
a 0101
b 1110001
```

```expected hidden
a: +1 -2 +3 (final 1)
b: +0 -3 +6 (final 1)
```
:::

:::exercise Button events {hard}
Turn raw samples of one button into debounced `press`/`release` plus `click`, `long` and `repeat`
events, the way a UI driver would.

**Input:** the first line is `config debounce D long L repeat R` (all `>= 1`). The rest are pairs
`LEVEL COUNT`: the raw pin reads `LEVEL` (0 or 1) for the next `COUNT` ticks. Ticks are numbered from 0.

**Rules:**

1. A counter debouncer with threshold `D` (as in the first exercise; stable state starts at 0) produces
   the debounced level. A change to 1 at tick `T` prints `T press` and sets `P = T`; a change to 0 prints
   `T release`.
2. While the debounced level is 1, at the tick where `T - P == L` print `T long`; then at every tick where
   `T - P == L + k*R` (`k >= 1`) print `T repeat`. These checks happen **after** step 1 for the same tick
   (so nothing is printed at the press tick itself, since `L >= 1`).
3. On release, if no `long` was printed for this press, print `T click` right after `T release`.

**Output:** the event lines in tick order, then `presses N clicks C longs G repeats E`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    int d, l, r;
    std::cin >> w >> w >> d >> w >> l >> w >> r;
    std::cout << "presses 0 clicks 0 longs 0 repeats 0\n";
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string w;
    long d, l, r;
    std::cin >> w >> w >> d >> w >> l >> w >> r;
    bool stable = false, longDone = false;
    long count = 0, pressTick = 0, t = 0;
    long presses = 0, clicks = 0, longs = 0, repeats = 0;
    int level;
    long run;
    while (std::cin >> level >> run) {
        for (long i = 0; i < run; ++i, ++t) {
            bool s = level == 1;
            if (s == stable) {
                count = 0;
            } else if (++count == d) {
                stable = s;
                count = 0;
                if (stable) {
                    std::cout << t << " press\n";
                    ++presses;
                    pressTick = t;
                    longDone = false;
                } else {
                    std::cout << t << " release\n";
                    if (!longDone) {
                        std::cout << t << " click\n";
                        ++clicks;
                    }
                }
            }
            if (stable) {
                long held = t - pressTick;
                if (held == l) {
                    std::cout << t << " long\n";
                    ++longs;
                    longDone = true;
                } else if (held > l && (held - l) % r == 0) {
                    std::cout << t << " repeat\n";
                    ++repeats;
                }
            }
        }
    }
    std::cout << "presses " << presses << " clicks " << clicks << " longs " << longs << " repeats " << repeats << '\n';
}
```

```hint
Process the run-length input one tick at a time; the debouncer is exactly the counter debouncer from the
first exercise. The hold time is measured from the tick the **debounced** press was accepted, not from the
first raw 1.
```

```hint
"Repeat" ticks are `P + L + R`, `P + L + 2R`, ...: test `(held - L) % R == 0` for `held > L`.
```

```stdin
config debounce 3 long 10 repeat 4
0 2
1 1
0 1
1 5
0 3
1 30
0 5
```

```expected
6 press
11 release
11 click
14 press
24 long
28 repeat
32 repeat
36 repeat
40 repeat
44 release
presses 2 clicks 1 longs 1 repeats 4
```

```stdin
config debounce 1 long 3 repeat 1
1 3
0 1
1 4
0 1
```

```expected
0 press
3 release
3 click
4 press
7 long
8 release
presses 2 clicks 1 longs 1 repeats 0
```

```stdin
config debounce 4 long 5 repeat 2
1 3
0 1
1 3
0 2
1 4
0 3
1 1
0 1
1 20
```

```expected hidden
12 press
17 long
19 repeat
21 repeat
23 repeat
25 repeat
27 repeat
29 repeat
31 repeat
33 repeat
35 repeat
37 repeat
presses 1 clicks 0 longs 1 repeats 10
```
:::
