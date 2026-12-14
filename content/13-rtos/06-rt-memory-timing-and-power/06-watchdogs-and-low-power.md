---
title: Watchdogs and Low Power
summary: Independent and window watchdogs, why kicking from a timer interrupt defeats the purpose, a supervisor task with task check-ins, reset-cause handling, sleep modes and wake-up sources, and tickless idle with sleep durations computed from the next timer expiry.
---

Two topics that look unrelated share one idea: **time passing while the software is not running normally**.
A watchdog resets the chip when software stops making progress; low-power modes stop the clock when the
software has nothing to do. Both have to be designed together, because a sleeping system still has to feed
its watchdog.

## Watchdogs

A watchdog is a hardware down-counter that **resets the chip** when it reaches zero. Software must
periodically reload ("kick", "feed", "refresh") it to prove it is alive.

- **Independent watchdog** (STM32 `IWDG`, similar on most MCUs): clocked from its own low-speed oscillator,
  so it keeps running if the main clock fails. On many parts it cannot be stopped once started, not even
  by a debugger unless a freeze bit is set.
- **Window watchdog** (STM32 `WWDG`): a refresh is only accepted inside a **window**. Kicking **too early**
  also resets: this catches software stuck in a tight loop that kicks the dog over and over.

## Kicking it right

The naive approach, kicking from a periodic timer interrupt, proves only that the timer interrupt works.
Tasks can be deadlocked, starved or stuck in an infinite loop while the ISR happily kicks forever.

The robust pattern is a **supervisor** (or "watchdog manager") task:

1. Every monitored task **checks in** (sets its bit in an event group or a flags word) at least once per
   its own deadline.
2. The supervisor wakes periodically and kicks the hardware watchdog **only if every task checked in**
   within its deadline; then it clears the bits.
3. If any task is late, the supervisor stops kicking (optionally logs which task, to no-init RAM), and the
   hardware resets the system.

```cpp
// Target code (FreeRTOS): supervisor with an event group.
constexpr EventBits_t ALL = SENSOR_BIT | COMMS_BIT | CONTROL_BIT;

void supervisor(void*) {
    for (;;) {
        EventBits_t got = xEventGroupWaitBits(checkins, ALL, pdTRUE /*clear*/, pdTRUE /*all*/, pdMS_TO_TICKS(500));
        if ((got & ALL) == ALL) IWDG->KR = 0xAAAA;        // reload key
        else recordLateTasks(~got & ALL);                  // don't kick: the reset will follow
    }
}
```

After a reset, read the **reset-cause** register (e.g. `RCC->CSR` on STM32 has a flag for the independent
watchdog) to tell a watchdog reset from a power-on, count consecutive watchdog resets in RAM that survives
reset, and drop into a safe or recovery mode after too many.

## Low-power modes

Names differ by vendor, but the ladder is the same:

| Mode (STM32 naming) | What stops | Wake-up | Typical use |
| --- | --- | --- | --- |
| **Sleep** | CPU clock only (`WFI`/`WFE`) | any interrupt | idle between ticks |
| **Stop** (deep sleep) | most clocks; RAM and registers kept | EXTI lines, RTC, low-power timer | idle for milliseconds to seconds |
| **Standby / shutdown** | almost everything; RAM lost (except backup domain) | wake-up pins, RTC, reset | long sleeps, battery devices |

On Cortex-M, `WFI` enters sleep, and setting `SLEEPDEEP` in the System Control Register makes it a deep
sleep; `SLEEPONEXIT` returns to sleep automatically after an ISR, for purely interrupt-driven designs. The
deeper the mode, the lower the current and the longer (and more energy-costly) the wake-up. Note that an
independent watchdog typically keeps counting in Stop mode, so the system must wake in time to kick it, or
use a part where the watchdog can be frozen in low-power modes.

## Tickless idle

A periodic 1 kHz tick wakes the CPU 1,000 times per second even when nothing is due: a large share of a
battery device's energy. **Tickless idle** stops the periodic tick when the system is idle:

1. The idle task computes how long until the next thing that must happen: the earliest **delayed task
   wake-up** or **timer expiry**.
2. If that is long enough to be worth it, the RTOS programs a timer (often a low-power timer that runs in
   deep sleep) to wake at that point, and sleeps.
3. On wake-up (from that timer or from any other interrupt) it measures how long it really slept and
   advances the tick count by that much in one step.

FreeRTOS: `configUSE_TICKLESS_IDLE`, `configEXPECTED_IDLE_TIME_BEFORE_SLEEP` (at least 2 ticks), and a
port-supplied `portSUPPRESS_TICKS_AND_SLEEP()`; the sleep is also capped by the hardware timer's range (the
24-bit SysTick allows well under a second at high clock rates, which is why low-power ports use an LPTIM or
RTC instead). Zephyr's kernel is tickless when `CONFIG_TICKLESS_KERNEL` is enabled, as on most platforms.

```cpp run
#include <algorithm>
#include <iostream>
#include <vector>

// How long can the system sleep? Until the earliest wake-up, capped by the timer's range.
int main() {
    const long now = 1000, maxSleep = 500, minWorthIt = 2;
    std::vector<long> delayedTaskWakeups{1300, 4000};
    std::vector<long> timerExpiries{2500, 1700};
    long next = std::min(*std::min_element(delayedTaskWakeups.begin(), delayedTaskWakeups.end()),
                         *std::min_element(timerExpiries.begin(), timerExpiries.end()));
    long idle = next - now;
    if (idle < minWorthIt) std::cout << "stay awake: only " << idle << " ticks idle\n";
    else std::cout << "sleep " << std::min(idle, maxSleep) << " ticks (next event at " << next << ")\n";
}
```

```output
sleep 300 ticks (next event at 1300)
```

:::quiz
A firmware kicks its independent watchdog from the SysTick interrupt. One task deadlocks on two mutexes.
What happens?

- [x] Nothing: the watchdog keeps being kicked and the deadlock persists
- [ ] The watchdog resets the chip after its timeout
- [ ] The RTOS detects the deadlock and resets
- [ ] The SysTick interrupt stops

The tick interrupt keeps running regardless of task state, so the watchdog only proves that interrupts work.
Check-ins from the tasks themselves are what make a watchdog meaningful.
:::

:::quiz
A tickless system is idle at tick 5000. The next delayed task wakes at 5800, a software timer expires at
5350, and the low-power timer can sleep at most 1000 ticks. How long does it sleep (if nothing else wakes it)?

- [x] 350 ticks
- [ ] 800 ticks
- [ ] 1000 ticks
- [ ] 1 tick

The earliest event is the timer at 5350, which is within the hardware limit.
:::

:::exercise Window watchdog {easy}
Simulate a window watchdog with early-kick and timeout resets.

**Input:** the first line is `wwdg window W timeout T` (`1 <= W < T`). Then kick times `kick K` (non-decreasing)
and a final `end E`.

**Rules:** the watchdog starts (is "refreshed") at time 0. With `R` the last refresh time:

- a kick at time `K` with `K - R < W` is **too early**: print `K reset (early kick)`, and the watchdog restarts
  with `R = K`;
- otherwise it is accepted: `R = K` (print nothing);
- whenever the current time reaches `R + T` without an accepted kick, print `R+T reset (timeout)` and restart
  with `R = R + T`. Timeouts are checked **before** a kick at the same time, and can repeat (several
  timeouts in a row before the next kick or `end`).

Process until time `E` (a timeout exactly at `E` counts).

**Output:** the reset lines, then `resets N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long window, timeout;
    std::cin >> w >> w >> window >> w >> timeout;
    std::cout << "resets 0\n";
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string w;
    long window, timeout;
    std::cin >> w >> w >> window >> w >> timeout;
    long last = 0, resets = 0;
    auto timeoutsUntil = [&](long t) {
        while (last + timeout <= t) {
            last += timeout;
            std::cout << last << " reset (timeout)\n";
            ++resets;
        }
    };
    std::string kind;
    long t;
    while (std::cin >> kind >> t) {
        timeoutsUntil(t);
        if (kind == "end") break;
        if (t - last < window) {
            std::cout << t << " reset (early kick)\n";
            ++resets;
        }
        last = t;
    }
    std::cout << "resets " << resets << '\n';
}
```

```hint
Before handling an event at time `t`, apply every timeout that falls at or before `t` in a loop.
```

```stdin
wwdg window 40 timeout 100
kick 50
kick 120
kick 140
kick 200
end 400
```

```expected
140 reset (early kick)
300 reset (timeout)
400 reset (timeout)
resets 3
```

```stdin
wwdg window 10 timeout 20
kick 20
kick 30
kick 40
end 60
```

```expected hidden
20 reset (timeout)
20 reset (early kick)
60 reset (timeout)
resets 3
```
:::

:::exercise Supervisor with task check-ins {hard}
Simulate a watchdog manager: tasks check in, a supervisor kicks the hardware watchdog only when every task is
healthy, and the hardware resets the system when the kicks stop.

**Input:**

- `watchdog timeout W supervisor S`: hardware timeout `W` and supervisor period `S` (it runs at `S, 2S, 3S, ...`
  in absolute time).
- `task NAME deadline D` lines: each task must check in at least every `D`.
- events `T checkin NAME` (non-decreasing), and a final `end E`.

**State** (also the state right after a reset at time `X`): every task's last check-in is `X`, the last kick
is `X`.

**At each time `t` from 0 to `E`, in this order:**

1. Check-ins at `t` set that task's last check-in to `t`.
2. If `t` is a supervisor time (`t > 0` and `t % S == 0`): every task with `t - last > D` is **late**. If none
   are late, kick: last kick `= t`. Otherwise print `t late: NAME...` (late task names in declaration order,
   separated by spaces) and do not kick.
3. If `t - last kick >= W`, the watchdog fires: print `t RESET`, and reset the state with `X = t`.

**Output:** the lines above, then `resets N kicks K`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "resets 0 kicks 0\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

int main() {
    long timeout = 0, period = 1, endTime = 0;
    std::vector<std::string> names;
    std::vector<long> deadline;
    std::map<long, std::vector<std::string>> checkins;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first, w;
        if (!(in >> first)) continue;
        if (first == "watchdog") in >> w >> timeout >> w >> period;
        else if (first == "task") {
            std::string name;
            long d;
            in >> name >> w >> d;
            names.push_back(name);
            deadline.push_back(d);
        } else if (first == "end") in >> endTime;
        else {
            std::string name;
            in >> w >> name;
            checkins[std::stol(first)].push_back(name);
        }
    }
    std::vector<long> last(names.size(), 0);
    long lastKick = 0, resets = 0, kicks = 0;
    for (long t = 0; t <= endTime; ++t) {
        auto it = checkins.find(t);
        if (it != checkins.end())
            for (const std::string& n : it->second)
                for (std::size_t i = 0; i < names.size(); ++i)
                    if (names[i] == n) last[i] = t;
        if (t > 0 && t % period == 0) {
            std::string late;
            for (std::size_t i = 0; i < names.size(); ++i)
                if (t - last[i] > deadline[i]) late += ' ' + names[i];
            if (late.empty()) {
                lastKick = t;
                ++kicks;
            } else {
                std::cout << t << " late:" << late << '\n';
            }
        }
        if (t - lastKick >= timeout) {
            std::cout << t << " RESET\n";
            ++resets;
            lastKick = t;
            for (long& l : last) l = t;
        }
    }
    std::cout << "resets " << resets << " kicks " << kicks << '\n';
}
```

```hint
Simulate every time unit from 0 to `E`; the input is small. Keep the check-ins in a map from time to the list
of names so they are applied at the right step.
```

```hint
A reset is a fresh start: every task gets the full deadline again from the reset time, and so does the
watchdog.
```

```stdin
watchdog timeout 250 supervisor 100
task sensor deadline 100
task comms deadline 300
50 checkin sensor
100 checkin sensor
190 checkin sensor
260 checkin comms
350 checkin sensor
450 checkin sensor
end 800
```

```expected
300 late: sensor
600 late: sensor comms
700 late: sensor comms
750 RESET
resets 1 kicks 5
```

```stdin
watchdog timeout 30 supervisor 10
task a deadline 10
10 checkin a
20 checkin a
30 checkin a
end 30
```

```expected
resets 0 kicks 3
```

```stdin
watchdog timeout 25 supervisor 10
task fast deadline 5
task slow deadline 40
5 checkin fast
10 checkin fast
15 checkin fast
20 checkin fast
30 checkin fast
40 checkin slow
40 checkin fast
45 checkin fast
50 checkin fast
end 75
```

```expected hidden
60 late: fast
70 late: fast
75 RESET
resets 1 kicks 5
```
:::

:::exercise Tickless idle planner {medium}
Decide, at each idle point, whether to keep ticking or sleep, and for how long, and count the wake-ups saved
compared with a periodic tick.

**Input:** the first line is `tickless threshold E maxsleep M` (`E >= 1`, `M >= 1`). Then lines
`busy START END` (non-overlapping, sorted, `START < END`) giving when the CPU is busy, and wake-up sources
`event T` (delayed-task wake-ups and timer expiries, any order). Finally `horizon H`: simulate `[0, H)`.

**Rules:** the CPU is idle outside the busy intervals. For each maximal idle stretch starting at `a`, the system
plans one sleep at a time: the next deadline `n` is the earliest of: the start of the next busy interval, the
next `event` time `> a` (an event at exactly `a` is already handled), and `H`. Let `d = n - a`.

- If `d < E`: print `a idle d (ticking)`, and the stretch costs `d` tick wake-ups; continue from `a + d`.
- Otherwise sleep `s = min(d, M)`: print `a sleep s`; it costs 1 wake-up; continue from `a + s`.

Continue until the stretch ends (the next busy interval starts or `H` is reached). In the periodic-tick system
every idle tick is one wake-up.

**Output:** the lines above, then `wakeups tickless X periodic Y`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long threshold, maxSleep;
    std::cin >> w >> w >> threshold >> w >> maxSleep;
    std::cout << "wakeups tickless 0 periodic 0\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string w;
    long threshold, maxSleep, horizon = 0;
    std::cin >> w >> w >> threshold >> w >> maxSleep;
    std::vector<std::pair<long, long>> busy;
    std::vector<long> events;
    while (std::cin >> w) {
        if (w == "busy") {
            long s, e;
            std::cin >> s >> e;
            busy.push_back({s, e});
        } else if (w == "event") {
            long t;
            std::cin >> t;
            events.push_back(t);
        } else if (w == "horizon") {
            std::cin >> horizon;
        }
    }
    std::sort(events.begin(), events.end());
    long tickless = 0, periodic = 0, t = 0;
    std::size_t b = 0;
    while (t < horizon) {
        if (b < busy.size() && t >= busy[b].first) {     // inside a busy interval: skip it
            t = std::max(t, busy[b].second);
            ++b;
            continue;
        }
        long stretchEnd = b < busy.size() ? std::min(busy[b].first, horizon) : horizon;
        long next = stretchEnd;
        auto ev = std::upper_bound(events.begin(), events.end(), t);
        if (ev != events.end()) next = std::min(next, *ev);
        long d = next - t;
        if (d < threshold) {
            std::cout << t << " idle " << d << " (ticking)\n";
            tickless += d;
            periodic += d;
            t += d;
        } else {
            long s = std::min(d, maxSleep);
            std::cout << t << " sleep " << s << '\n';
            ++tickless;
            periodic += s;
            t += s;
        }
    }
    std::cout << "wakeups tickless " << tickless << " periodic " << periodic << '\n';
}
```

```hint
Walk time forward with a cursor `t`. If `t` is at the start of a busy interval, jump to its end. Otherwise
find the next deadline with `std::upper_bound` on the sorted event times (strictly greater than `t`).
```

```stdin
tickless threshold 2 maxsleep 100
busy 0 5
busy 300 310
event 150
event 151
event 400
horizon 420
```

```expected
5 sleep 100
105 sleep 45
150 idle 1 (ticking)
151 sleep 100
251 sleep 49
310 sleep 90
400 sleep 20
wakeups tickless 7 periodic 405
```

```stdin
tickless threshold 5 maxsleep 1000
busy 2 4
event 6
horizon 10
```

```expected hidden
0 idle 2 (ticking)
4 idle 2 (ticking)
6 idle 4 (ticking)
wakeups tickless 8 periodic 8
```
:::
