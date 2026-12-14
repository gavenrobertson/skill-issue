---
title: Time, Wraparound and Measurement
summary: Tick counters and when they overflow, wraparound-safe elapsed-time and deadline comparisons with unsigned arithmetic, extending a 32-bit counter to 64 bits safely, and measuring execution time with cycle counters, SysTick, GPIO toggling, logic analyzers and trace tools.
---

Every embedded system keeps time in a counter that eventually **wraps**: a 32-bit millisecond tick wraps
after 2^32 ms, about 49.7 days. That number is famous because devices that worked perfectly in every test
failed in the field after seven weeks of uptime. This lesson is about writing time code that is correct
across the wrap, and about measuring time at all.

## Counters and their periods

| Counter | Width and rate | Wraps after |
| --- | --- | --- |
| FreeRTOS tick (`TickType_t`), 1 kHz | 32 bits (or 16 on small ports) | 49.7 days (65.5 s with 16 bits) |
| Cortex-M `DWT->CYCCNT` at 168 MHz | 32 bits, counts up | 25.6 s |
| Cortex-M `SysTick` | 24 bits, counts **down** from a reload value | at the reload period (typically 1 ms) |
| hardware timer, 1 MHz | 16 bits | 65.5 ms |

## Comparing times across the wrap

The broken patterns compare absolute values:

```cpp
if (now >= deadline) { ... }              // BROKEN when deadline wrapped past 0 but now has not yet
if (now - start > timeout) { ... }        // fine... only if the subtraction is unsigned!
```

The correct patterns rely on **modular unsigned arithmetic**: `now - start` computed in the counter's own
unsigned type is the elapsed time, correct across one wrap, as long as the real interval is shorter than the
counter's period.

- **Elapsed / timeout:** `static_cast<std::uint32_t>(now - start) >= timeout`.
- **Is deadline A before B?** Interpret the difference as signed: `static_cast<std::int32_t>(a - b) < 0`.
  This is correct as long as the two times are less than half the period apart (2^31 ticks). It is the same
  trick as Linux's `time_after(a, b)` macro.

Since C++20, converting an out-of-range unsigned value to a signed type is defined as modular
(two's complement). Before C++20 it was implementation-defined, though every mainstream compiler already
behaved this way.

With narrow types, mind **integer promotion**: for `std::uint16_t a, b`, `a - b` is computed in `int`, so
you must cast the result back to `std::uint16_t` (or `std::int16_t`) before comparing.

```cpp run
#include <cstdint>
#include <iostream>

int main() {
    // A 16-bit tick that is about to wrap.
    std::uint16_t start = 65530, timeout = 10;
    for (std::uint16_t now : {std::uint16_t{65535}, std::uint16_t{2}, std::uint16_t{4}}) {
        bool naive = now >= start + timeout;                                 // promoted to int: 65540
        bool correct = static_cast<std::uint16_t>(now - start) >= timeout;
        std::cout << "now " << now << ": naive " << (naive ? "expired" : "waiting")
                  << ", correct " << (correct ? "expired" : "waiting") << '\n';
    }
    std::uint16_t a = 65000, b = 300;        // b is 836 ticks after a, across the wrap
    std::cout << "a before b? naive " << (a < b) << ", signed difference "
              << (static_cast<std::int16_t>(a - b) < 0) << '\n';
}
```

```output
now 65535: naive waiting, correct waiting
now 2: naive waiting, correct waiting
now 4: naive waiting, correct expired
a before b? naive 0, signed difference 1
```

At `now 4`, 10 ticks have passed (5 to reach 65535, then 0 to 4 across the wrap) and the correct version
reports expiry. The naive version compares against `start + timeout = 65540`, computed in `int`: a value a
16-bit counter never reaches, so that timeout would **never** expire. The last line shows ordering: `a < b`
says no, but `b` is 836 ticks after `a` across the wrap, and the signed difference gets it right.

## From 32 to 64 bits

Long uptimes are easier with a 64-bit time. A common construction: a 32-bit hardware counter plus a 32-bit
overflow count incremented by the counter's overflow ISR. Reading both halves is a **torn read** problem
(lesson 3 of the previous module); the classic lock-free fix re-reads the high half:

```cpp
std::uint64_t now64() {
    std::uint32_t hi, lo;
    do {
        hi = overflowCount;              // volatile / atomic, written by the overflow ISR
        lo = TIMER->CNT;
    } while (hi != overflowCount);       // an overflow happened in between: try again
    return (std::uint64_t{hi} << 32) | lo;
}
```

There is still a subtle case: the counter wrapped but the overflow ISR has not run yet (interrupts masked
by the caller). Robust implementations also check the timer's pending overflow flag.

## Measuring execution time

- **Cycle counter:** on Cortex-M3/M4/M7/M33, the DWT unit's `CYCCNT` counts core cycles. Enable it once
  (`CoreDebug->DEMCR |= TRCENA; DWT->CYCCNT = 0; DWT->CTRL |= CYCCNTENA;`), read it before and after, and
  subtract as `std::uint32_t`. Cortex-M0/M0+ have no CYCCNT; use a free-running hardware timer instead.
- **SysTick:** a 24-bit **down**-counter, so elapsed = `start - end` modulo the reload period, plus whole
  periods counted by the tick.
- **GPIO toggling:** set a pin at the start of an ISR and clear it at the end, then watch it on an
  oscilloscope or a **logic analyzer**. The overhead is one or two store instructions, it measures the real
  system without a debugger attached, and it shows **jitter** and rare outliers over millions of events
  (trigger on "pulse longer than X").
- **Trace:** the ITM/SWO port streams events with timestamps; ETM records instruction traces. RTOS-aware
  tools such as SEGGER SystemView and Percepio Tracealyzer record task switches, ISRs and API calls and
  draw timelines.

Whatever you use, measure the **maximum** over a long run, not the average: real-time behaviour is defined
by the worst case.

:::quiz
`std::uint32_t start = 0xFFFFFFF0; std::uint32_t now = 0x00000010;` What is `now - start`?

- [x] 32
- [ ] -4294967264
- [ ] 4294967264
- [ ] Undefined behaviour: unsigned overflow

Unsigned arithmetic is modular and never undefined: `0x10 - 0xFFFFFFF0 = 0x20 = 32` modulo 2^32, which is
exactly the elapsed ticks.
:::

:::exercise Wraparound-safe 16-bit timing {easy}
Answer timeout and ordering questions about a 16-bit tick counter, correctly across the wrap.

**Input:** queries, one per line:

- `elapsed NOW START TIMEOUT`: print `expired` if `(NOW - START) mod 65536 >= TIMEOUT`, else
  `remaining R` with `R = TIMEOUT - elapsed`.
- `order A B`: print `A before B`, `A after B` or `A same B` using the signed 16-bit difference `A - B`.

All values are in `0 .. 65535`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string q;
    while (std::cin >> q) {
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string q;
    while (std::cin >> q) {
        if (q == "elapsed") {
            unsigned now, start, timeout;
            std::cin >> now >> start >> timeout;
            auto elapsed = static_cast<std::uint16_t>(now - start);
            if (elapsed >= timeout) std::cout << "expired\n";
            else std::cout << "remaining " << timeout - elapsed << '\n';
        } else if (q == "order") {
            unsigned a, b;
            std::cin >> a >> b;
            auto diff = static_cast<std::int16_t>(static_cast<std::uint16_t>(a - b));
            std::cout << a << (diff < 0 ? " before " : diff > 0 ? " after " : " same ") << b << '\n';
        }
    }
}
```

```hint
Do the subtraction, then convert to `std::uint16_t` (for elapsed) or `std::int16_t` (for order). Do not
compare the raw values with `<`.
```

```stdin
elapsed 100 50 60
elapsed 4 65530 10
elapsed 2 65530 10
order 65000 300
order 300 65000
order 7 7
```

```expected
remaining 10
expired
remaining 2
65000 before 300
300 after 65000
7 same 7
```

```stdin
elapsed 0 0 0
elapsed 65535 0 65535
elapsed 32767 0 1
order 0 32767
order 0 32768
order 40000 7232
```

```expected hidden
expired
expired
expired
0 before 32767
0 before 32768
40000 before 7232
```

```checks
must int16_t :: Use the signed 16-bit difference for ordering.
```
:::

:::exercise Timing measurements {medium}
Turn raw timer readings into execution times and jitter statistics, for both an up-counting cycle counter and
a down-counting SysTick.

**Input:** the first line is `clock HZ`. Then lines:

- `dwt NAME START END`: 32-bit up-counter readings; elapsed cycles = `(END - START) mod 2^32`.
- `systick NAME RELOAD START END`: a down-counter that counts from `RELOAD` to 0 and reloads (period
  `RELOAD + 1` cycles); the interval is shorter than one period, so elapsed = `(START - END) mod (RELOAD + 1)`.

**Output:** for each line `NAME: C cycles = T ns` where `T = C * 1000000000 / HZ` (integer division). At the
end, for each `NAME` in order of first appearance: `NAME: n=K min=A max=B mean=M jitter=J` in cycles, where
`M` is the integer mean (floor) and `J = B - A`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    unsigned long long hz;
    std::cin >> w >> hz;
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Stats {
    unsigned long long n = 0, min = 0, max = 0, sum = 0;
};

int main() {
    std::string w;
    unsigned long long hz;
    std::cin >> w >> hz;
    std::vector<std::string> order;
    std::map<std::string, Stats> stats;
    std::string kind, name;
    while (std::cin >> kind >> name) {
        unsigned long long cycles = 0;
        if (kind == "dwt") {
            std::uint32_t start, end;
            std::cin >> start >> end;
            cycles = static_cast<std::uint32_t>(end - start);
        } else {
            unsigned long long reload, start, end;
            std::cin >> reload >> start >> end;
            unsigned long long period = reload + 1;
            cycles = (start + period - end) % period;
        }
        std::cout << name << ": " << cycles << " cycles = " << cycles * 1000000000ULL / hz << " ns\n";
        if (!stats.count(name)) order.push_back(name);
        Stats& s = stats[name];
        s.min = s.n ? std::min(s.min, cycles) : cycles;
        s.max = s.n ? std::max(s.max, cycles) : cycles;
        s.sum += cycles;
        ++s.n;
    }
    for (const std::string& nm : order) {
        const Stats& s = stats[nm];
        std::cout << nm << ": n=" << s.n << " min=" << s.min << " max=" << s.max << " mean=" << s.sum / s.n
                  << " jitter=" << s.max - s.min << '\n';
    }
}
```

```hint
For the up-counter, subtract in `std::uint32_t`. For the down-counter, the counter goes *down*, so the
elapsed count is `start - end`; add one period before taking the remainder to keep it non-negative.
```

```stdin
clock 168000000
dwt isr 1000 1168
dwt isr 4294967200 72
systick tick 167999 100000 50000
systick tick 167999 1000 167000
dwt isr 5 341
```

```expected
isr: 168 cycles = 1000 ns
isr: 168 cycles = 1000 ns
tick: 50000 cycles = 297619 ns
tick: 2000 cycles = 11904 ns
isr: 336 cycles = 2000 ns
isr: n=3 min=168 max=336 mean=224 jitter=168
tick: n=2 min=2000 max=50000 mean=26000 jitter=48000
```

```stdin
clock 1000000
dwt a 7 7
systick b 9 0 9
systick b 9 9 0
```

```expected hidden
a: 0 cycles = 0 ns
b: 1 cycles = 1000 ns
b: 9 cycles = 9000 ns
a: n=1 min=0 max=0 mean=0 jitter=0
b: n=2 min=1 max=9 mean=5 jitter=8
```
:::
