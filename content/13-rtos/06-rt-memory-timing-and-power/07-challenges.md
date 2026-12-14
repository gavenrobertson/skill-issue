---
title: "Memory, Timing and Power: Challenges"
summary: Hard problems - a FreeRTOS-style timer service task with a bounded command queue and late callbacks, delayed-task lists on a wrapping 16-bit tick with vTaskDelayUntil semantics, a stack-overflow monitor with painted stacks and two detection methods, and a battery-life estimate for a tickless system that must feed its watchdog.
---

These problems put the module's mechanisms under realistic pressure: a timer daemon that falls behind, a
tick counter that wraps mid-run, stacks that overflow into each other, and a battery budget where every
wake-up counts. Implement the rules exactly; the hidden tests target the edges.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    std::uint16_t start = 65530, now = 4;
    std::cout << now - start << ' ' << static_cast<std::uint16_t>(now - start) << '\n';
}
```

- [ ] `10 10`
- [x] `-65526 10`
- [ ] `4294901770 10`
- [ ] `65526 10`

Both operands are promoted to `int` before subtracting, giving `4 - 65530 = -65526`. Only after converting
back to `std::uint16_t` does the modular arithmetic produce the 10 elapsed ticks.
:::

:::quiz
A periodic timer has a 10-tick period and first expires at tick 10. Its callback always runs 2 ticks late,
and the (buggy) code reloads it from the time the callback ran. What does this print?

```cpp
#include <iostream>
int main() {
    long expiry = 10;
    for (int i = 0; i < 3; ++i) {
        long ranAt = expiry + 2;        // the daemon is always 2 ticks late
        std::cout << ranAt << ' ';
        expiry = ranAt + 10;            // BUG: should be expiry + 10
    }
}
```

- [ ] `12 22 32`
- [x] `12 24 36`
- [ ] `12 20 30`
- [ ] `10 20 30`

Each late callback pushes the whole schedule back by 2 ticks, and the error accumulates. Reloading from the
previous expiry would give `12 22 32`: late, but without drift.
:::

## Problems

:::exercise Timer service task {hard}
Simulate a FreeRTOS-style timer daemon: applications send timer commands through a bounded queue, and a
single daemon task processes the commands and runs the callbacks, which take time and make later timers
late.

**Input:**

- `queue Q`: command queue capacity.
- `timer NAME oneshot|periodic PERIOD COST`: a stopped timer whose callback keeps the daemon busy for `COST`
  ticks (`COST >= 0`).
- events `T start NAME`, `T stop NAME`, `T reset NAME` (non-decreasing `T`), and a final `E end`.

**Commands** are sent at their time `T`: if the queue already holds `Q` commands print
`T NAME CMD failed (queue full)`; otherwise the command is queued **with its send time**. When processed,
`start` and `reset` (identical here) remove the timer if active and insert it with expiry `sendTime + PERIOD`
(FreeRTOS computes the expiry from the time the command was **sent**); `stop` removes it.

**Active timers** are kept sorted by expiry; a timer inserted with an expiry equal to existing ones goes after
them.

**Daemon.** At each tick `t` from 0 to `E`, after the commands sent at `t` are queued, if the daemon is not
busy:

1. it processes **all** queued commands in FIFO order (instantly);
2. then, if the first active timer has `expiry <= t`, it removes it, prints
   `t NAME callback (late L)` with `L = t - expiry`, re-inserts it with `expiry + PERIOD` if periodic, and
   is busy for `COST` ticks (it next looks at tick `t + COST`; with `COST = 0` it handles the next expired
   timer immediately, repeating step 2 at the same tick).

**Output:** the lines above, then `max late X` (0 if no callback ran) and `active:` followed by ` NAME@EXPIRY`
in list order (or ` none`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "max late 0\nactive: none\n";
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <list>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Def { bool periodic; long period, cost; };
struct Cmd { long t; std::string op, name; };
struct Active { std::string name; long expiry; };

int main() {
    std::size_t qcap = 1;
    long endTime = 0;
    std::map<std::string, Def> defs;
    std::vector<Cmd> events;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "queue") in >> qcap;
        else if (first == "timer") {
            std::string name, mode;
            Def d;
            in >> name >> mode >> d.period >> d.cost;
            d.periodic = mode == "periodic";
            defs[name] = d;
        } else if (first == "end") in >> endTime;
        else {
            Cmd c;
            c.t = std::stol(first);
            in >> c.op >> c.name;
            if (c.op == "end") endTime = c.t;
            else events.push_back(c);
        }
    }
    std::deque<Cmd> queue;
    std::list<Active> active;
    auto remove = [&](const std::string& n) {
        for (auto it = active.begin(); it != active.end(); ++it)
            if (it->name == n) { active.erase(it); return; }
    };
    auto insert = [&](const std::string& n, long expiry) {
        auto it = active.begin();
        while (it != active.end() && it->expiry <= expiry) ++it;
        active.insert(it, {n, expiry});
    };
    long busyUntil = 0, maxLate = 0;
    std::size_t next = 0;
    for (long t = 0; t <= endTime; ++t) {
        for (; next < events.size() && events[next].t == t; ++next) {
            if (queue.size() >= qcap) std::cout << t << ' ' << events[next].name << ' ' << events[next].op << " failed (queue full)\n";
            else queue.push_back(events[next]);
        }
        if (t < busyUntil) continue;
        while (!queue.empty()) {
            Cmd c = queue.front();
            queue.pop_front();
            remove(c.name);
            if (c.op != "stop") insert(c.name, c.t + defs[c.name].period);
        }
        while (!active.empty() && active.front().expiry <= t) {
            Active a = active.front();
            active.pop_front();
            const Def& d = defs[a.name];
            long late = t - a.expiry;
            if (late > maxLate) maxLate = late;
            std::cout << t << ' ' << a.name << " callback (late " << late << ")\n";
            if (d.periodic) insert(a.name, a.expiry + d.period);
            if (d.cost > 0) {
                busyUntil = t + d.cost;
                break;
            }
        }
    }
    std::cout << "max late " << maxLate << "\nactive:";
    if (active.empty()) std::cout << " none";
    for (const Active& a : active) std::cout << ' ' << a.name << '@' << a.expiry;
    std::cout << '\n';
}
```

```hint
The daemon is a single worker: remember the tick until which it is busy. While busy, commands keep arriving
and can overflow the queue; nothing else happens.
```

```hint
Because start/reset compute the expiry from the **send** time, a command processed late can insert a timer
that is already expired; step 2 then runs it immediately with a positive lateness.
```

```stdin
queue 2
timer led periodic 10 1
timer slow oneshot 5 12
timer retry oneshot 3 0
0 start led
0 start slow
5 start retry
6 start retry
7 stop led
8 start retry
30 end
```

```expected
5 slow callback (late 0)
8 retry start failed (queue full)
17 retry callback (late 8)
max late 8
active: none
```

```stdin
queue 4
timer a periodic 4 3
timer b periodic 4 0
0 start a
0 start b
16 end
```

```expected
4 a callback (late 0)
7 b callback (late 3)
8 a callback (late 0)
11 b callback (late 3)
12 a callback (late 0)
15 b callback (late 3)
16 a callback (late 0)
max late 3
active: b@16 a@20
```

```stdin
queue 1
timer x oneshot 2 0
timer y oneshot 2 0
timer z periodic 1 5
0 start z
1 start x
2 start y
3 reset x
4 stop z
5 start y
6 stop y
20 end
```

```expected hidden
1 z callback (late 0)
3 x reset failed (queue full)
4 z stop failed (queue full)
5 y start failed (queue full)
6 y stop failed (queue full)
6 z callback (late 4)
11 x callback (late 8)
11 z callback (late 8)
16 y callback (late 12)
16 z callback (late 12)
max late 12
active: z@5
```
:::

:::exercise Delayed lists on a wrapping tick {hard}
Implement FreeRTOS-style delayed-task lists on a 16-bit tick counter: a current list and an overflow list
that swap when the tick wraps, plus `vTaskDelayUntil` semantics.

**Input:** the first line is `start S` (the tick value at step 0). Then commands at steps (non-decreasing), and
a final `K end`:

- `STEP delay NAME D` (`1 <= D <= 65535`): wake at `W = (tick + D) mod 65536`.
- `STEP delayuntil NAME PREV INC`: wake at `W = (PREV + INC) mod 65536`, but only if the wake time is in the
  future, decided exactly like FreeRTOS:
  - if `tick < PREV` (the tick wrapped since `PREV`): delay only if `W < PREV` and `W > tick`;
  - otherwise: delay if `W < PREV` or `W > tick`.
  If it should not delay, print `STEP NAME no delay (deadline missed)`.
- A delaying task goes into the **overflow list** if `W < tick` (its wake time wrapped), otherwise into the
  **current list**. Both lists are sorted by `W`, a new entry going after equal ones.

**Each step `k` from 0 to `K`:**

1. If `k > 0`, the tick increments modulo 65536. If it becomes 0, the lists swap (the overflow list becomes the
   current list, and the old current list, which is empty by then, becomes the overflow list): print
   `k tick wrapped`.
2. Wake every task at the front of the current list with `W == tick`, in order: print `k wake NAME at W`.
3. Apply the commands at step `k` in input order.

**Output:** the lines above, then `current:` and `overflow:` lines listing ` NAME@W` in order (or ` none`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    unsigned start;
    std::cin >> w >> start;
    std::cout << "current: none\noverflow: none\n";
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <list>
#include <sstream>
#include <string>
#include <vector>

struct Entry { std::string name; std::uint16_t wake; };

void insert(std::list<Entry>& l, const Entry& e) {
    auto it = l.begin();
    while (it != l.end() && it->wake <= e.wake) ++it;
    l.insert(it, e);
}

void print(const char* label, const std::list<Entry>& l) {
    std::cout << label << ':';
    if (l.empty()) std::cout << " none";
    for (const Entry& e : l) std::cout << ' ' << e.name << '@' << e.wake;
    std::cout << '\n';
}

int main() {
    std::string w;
    unsigned start;
    std::cin >> w >> start;
    std::getline(std::cin, w);
    struct Cmd { long step; std::string op, name; unsigned a, b; };
    std::vector<Cmd> cmds;
    long endStep = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        Cmd c{0, "", "", 0, 0};
        if (!(in >> c.step >> c.op)) continue;
        if (c.op == "end") { endStep = c.step; break; }
        in >> c.name >> c.a >> c.b;
        cmds.push_back(c);
    }
    std::list<Entry> current, overflow;
    auto tick = static_cast<std::uint16_t>(start);
    std::size_t next = 0;
    for (long k = 0; k <= endStep; ++k) {
        if (k > 0) {
            ++tick;
            if (tick == 0) {
                std::swap(current, overflow);
                std::cout << k << " tick wrapped\n";
            }
        }
        while (!current.empty() && current.front().wake == tick) {
            std::cout << k << " wake " << current.front().name << " at " << current.front().wake << '\n';
            current.pop_front();
        }
        for (; next < cmds.size() && cmds[next].step == k; ++next) {
            const Cmd& c = cmds[next];
            std::uint16_t wake;
            if (c.op == "delay") {
                wake = static_cast<std::uint16_t>(tick + c.a);
            } else {
                auto prev = static_cast<std::uint16_t>(c.a);
                wake = static_cast<std::uint16_t>(prev + c.b);
                bool shouldDelay = tick < prev ? (wake < prev && wake > tick) : (wake < prev || wake > tick);
                if (!shouldDelay) {
                    std::cout << k << ' ' << c.name << " no delay (deadline missed)\n";
                    continue;
                }
            }
            insert(wake < tick ? overflow : current, {c.name, wake});
        }
    }
    print("current", current);
    print("overflow", overflow);
}
```

```hint
Keep the tick as `std::uint16_t` so `++tick` wraps by itself, and compute wake times with a cast back to
`std::uint16_t` (the addition happens in `int`).
```

```hint
The `delayuntil` conditions are FreeRTOS's own: they treat "the tick wrapped since PREV" and "the wake time
wrapped" as separate cases so that a deadline that already passed is never mistaken for one 65536 ticks in
the future.
```

```stdin
start 65530
0 delay a 3
0 delay b 10
1 delay c 5
2 delayuntil d 65530 4
3 delayuntil e 65530 2
12 end
```

```expected
3 wake a at 65533
3 e no delay (deadline missed)
4 wake d at 65534
6 tick wrapped
6 wake c at 0
10 wake b at 4
current: none
overflow: none
```

```stdin
start 65534
0 delay x 1
0 delay y 2
0 delay z 65535
1 delayuntil w 65530 10
3 delayuntil v 65534 2
3 delayuntil u 0 5
3 end
```

```expected
1 wake x at 65535
2 tick wrapped
2 wake y at 0
3 v no delay (deadline missed)
current: w@4 u@5 z@65533
overflow: none
```

```stdin
start 100
0 delay p 65535
0 delay q 65436
1 delayuntil r 50 49
1 delayuntil s 50 100
5 delayuntil t 65000 1000
10 end
```

```expected hidden
1 r no delay (deadline missed)
current: s@150 t@464
overflow: q@0 p@99
```
:::

:::exercise Stack overflow monitor {hard}
Simulate painted task stacks laid out next to each other in RAM, stack growth and shrinkage, overflows that
corrupt the neighbouring stack, the FreeRTOS method-1 and method-2 checks at context switches, and an optional
MPU guard.

**Input:**

- `guard on|off`
- `stack NAME SIZE` lines (words). Stacks are laid out in declaration order from **low to high** address;
  each grows **down** from its top. The stack below task `i` belongs to task `i - 1` (the first task has
  "heap" below it).
- events (non-decreasing `T`): `T NAME push N`, `T NAME pop N`, `T switch NAME`; a final `end`.

**Model:** each task has a depth (words in use, starting at 0) and a maximum depth.

- `push N`: depth += N. If the depth exceeds `SIZE`:
  - with `guard on`: print `T NAME MPU fault` and the task is **halted** (its depth is set back to what it
    was before the push; all later events for it are ignored);
  - with `guard off`: the `depth - SIZE` excess words are written into the **top** of the stack below. Record,
    for that neighbour, the largest number of corrupted words so far.
- `pop N`: depth -= N (never below 0).
- `switch NAME` (ignored if halted): print `T check NAME: ` followed by `overflow (method 1)` if its current
  depth exceeds `SIZE`, else `overflow (method 2)` if its **maximum** depth ever exceeded `SIZE - 4` (the
  last 4 words lost their pattern), else `ok`.

**Output:** the lines above, then per task in declaration order:
`NAME: max D of SIZE, watermark W` where `W = max(SIZE - maxDepth, 0)`, followed by ` (halted)` if halted and
` (corrupted K by NAME2)` if the task above overflowed into it (largest `K`; `NAME2` is the task above). If
the lowest task overflowed into the heap, print `heap corrupted K` last.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Stack {
    std::string name;
    long size, depth = 0, maxDepth = 0, corrupted = 0;
    bool halted = false;
};

int main() {
    bool guard = false;
    std::vector<Stack> stacks;
    long heapCorrupted = 0;
    auto find = [&](const std::string& n) -> int {
        for (std::size_t i = 0; i < stacks.size(); ++i)
            if (stacks[i].name == n) return static_cast<int>(i);
        return -1;
    };
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "end") break;
        if (first == "guard") {
            std::string v;
            in >> v;
            guard = v == "on";
        } else if (first == "stack") {
            Stack s;
            in >> s.name >> s.size;
            stacks.push_back(s);
        } else {
            long t = std::stol(first);
            std::string a, b;
            in >> a >> b;
            if (a == "switch") {
                int i = find(b);
                Stack& s = stacks[i];
                if (s.halted) continue;
                std::cout << t << " check " << s.name << ": ";
                if (s.depth > s.size) std::cout << "overflow (method 1)\n";
                else if (s.maxDepth > s.size - 4) std::cout << "overflow (method 2)\n";
                else std::cout << "ok\n";
                continue;
            }
            long n;
            in >> n;
            int i = find(a);
            Stack& s = stacks[i];
            if (s.halted) continue;
            if (b == "pop") {
                s.depth = std::max(0L, s.depth - n);
                continue;
            }
            long before = s.depth;
            s.depth += n;
            if (s.depth > s.size && guard) {
                std::cout << t << ' ' << s.name << " MPU fault\n";
                s.halted = true;
                s.depth = before;
                continue;
            }
            s.maxDepth = std::max(s.maxDepth, s.depth);
            if (s.depth > s.size) {
                long excess = s.depth - s.size;
                if (i == 0) heapCorrupted = std::max(heapCorrupted, excess);
                else stacks[i - 1].corrupted = std::max(stacks[i - 1].corrupted, excess);
            }
        }
    }
    for (std::size_t i = 0; i < stacks.size(); ++i) {
        const Stack& s = stacks[i];
        std::cout << s.name << ": max " << s.maxDepth << " of " << s.size << ", watermark " << std::max(s.size - s.maxDepth, 0L);
        if (s.halted) std::cout << " (halted)";
        if (s.corrupted > 0) std::cout << " (corrupted " << s.corrupted << " by " << stacks[i + 1].name << ')';
        std::cout << '\n';
    }
    if (heapCorrupted > 0) std::cout << "heap corrupted " << heapCorrupted << '\n';
}
```

```hint
Method 1 looks at the **current** depth, method 2 at the **maximum** depth (the pattern, once overwritten,
stays overwritten). An overflow that has been popped back is invisible to method 1 but not to method 2.
```

```hint
With the guard on, the faulting push never happens: restore the depth and do not update the maximum.
```

```stdin
guard off
stack idle 32
stack net 64
stack ui 48
1 net push 40
2 switch net
3 net push 22
4 net pop 30
5 switch net
6 ui push 50
7 switch ui
8 ui pop 10
9 switch ui
end
```

```expected
2 check net: ok
5 check net: overflow (method 2)
7 check ui: overflow (method 1)
9 check ui: overflow (method 2)
idle: max 0 of 32, watermark 32
net: max 62 of 64, watermark 2 (corrupted 2 by ui)
ui: max 50 of 48, watermark 0
```

```stdin
guard on
stack a 16
stack b 16
1 a push 10
2 a push 7
3 switch a
4 a push 1
5 switch a
6 b push 16
7 switch b
end
```

```expected
2 a MPU fault
7 check b: overflow (method 2)
a: max 10 of 16, watermark 6 (halted)
b: max 16 of 16, watermark 0
```

```stdin
guard off
stack a 8
stack b 8
1 a push 12
2 b push 9
3 b pop 9
4 b push 11
5 switch a
6 switch b
7 a pop 12
8 switch a
end
```

```expected hidden
5 check a: overflow (method 1)
6 check b: overflow (method 1)
8 check a: overflow (method 2)
a: max 12 of 8, watermark 0 (corrupted 3 by b)
b: max 11 of 8, watermark 0
heap corrupted 4
```
:::

:::exercise Battery life of a tickless node {hard}
Estimate the battery life of a sensor node that runs periodic jobs, sleeps tickless in between, and must wake
up to kick an independent watchdog that keeps running during sleep.

**Input:**

- `current run R sleep S` (µA while running and while sleeping)
- `wake W` (extra charge per wake-up from sleep, in µA·ms)
- `watchdog K` (the watchdog must be kicked at least every `K` ms)
- `battery B` (mAh)
- `job NAME period P cost C` lines (released at `0, P, 2P, ...`; each release needs `C` ms of CPU, `C < P`)
- `horizon H` (simulate `[0, H)` in whole ms)

**Model,** one ms at a time for `t = 0 .. H-1`:

1. All jobs released at `t` add their cost to the CPU's backlog (released jobs queue up; one CPU).
2. If the backlog is positive, the CPU **runs** during this ms (backlog decreases by 1). If it was asleep in the
   previous ms (or `t = 0`), this is a **job wake-up**. Every running ms kicks the watchdog (last kick = `t`).
3. Otherwise the CPU is **asleep** during this ms, unless `t - lastKick >= K`: then it wakes just to kick
   (a **watchdog wake-up**, last kick = `t`) and goes back to sleep; the ms still counts as asleep. At
   `t = 0`, last kick is 0.

**Charge** (µA·ms) = `runMs * R + sleepMs * S + wakeups * W`, with `wakeups` = job wake-ups + watchdog
wake-ups. Average current in µA = `charge / H`; battery life in hours = `B * 1000 * H / charge`.

**Output:**

```text
wakeups N (jobs J, watchdog G)
run X ms, sleep Y ms
average A.AAA uA
life D days H hours
```

The average has exactly three decimals, truncated (compute `charge * 1000 / H` in integers). The life is the
truncated number of hours, split into days and hours. If `charge` is 0, print `life infinite`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    while (std::cin >> w) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

struct Job { long period, cost; };

int main() {
    unsigned long long run = 0, sleep = 0, wakeCost = 0, wdg = 1, battery = 0, horizon = 0;
    std::vector<Job> jobs;
    std::string w;
    while (std::cin >> w) {
        if (w == "current") std::cin >> w >> run >> w >> sleep;
        else if (w == "wake") std::cin >> wakeCost;
        else if (w == "watchdog") std::cin >> wdg;
        else if (w == "battery") std::cin >> battery;
        else if (w == "job") {
            std::string name;
            Job j;
            std::cin >> name >> w >> j.period >> w >> j.cost;
            jobs.push_back(j);
        } else if (w == "horizon") std::cin >> horizon;
    }
    long backlog = 0, lastKick = 0;
    unsigned long long runMs = 0, sleepMs = 0, jobWakes = 0, wdgWakes = 0;
    bool wasRunning = false;
    for (long t = 0; t < static_cast<long>(horizon); ++t) {
        for (const Job& j : jobs)
            if (t % j.period == 0) backlog += j.cost;
        if (backlog > 0) {
            --backlog;
            if (!wasRunning) ++jobWakes;
            ++runMs;
            lastKick = t;
            wasRunning = true;
        } else {
            ++sleepMs;
            if (t - lastKick >= static_cast<long>(wdg)) {
                ++wdgWakes;
                lastKick = t;
            }
            wasRunning = false;
        }
    }
    unsigned long long wakeups = jobWakes + wdgWakes;
    unsigned long long charge = runMs * run + sleepMs * sleep + wakeups * wakeCost;
    std::cout << "wakeups " << wakeups << " (jobs " << jobWakes << ", watchdog " << wdgWakes << ")\n";
    std::cout << "run " << runMs << " ms, sleep " << sleepMs << " ms\n";
    unsigned long long avg = horizon ? charge * 1000 / horizon : 0;
    std::cout << "average " << avg / 1000 << '.' << (avg % 1000 < 100 ? "0" : "") << (avg % 1000 < 10 ? "0" : "") << avg % 1000 << " uA\n";
    if (charge == 0) {
        std::cout << "life infinite\n";
    } else {
        unsigned long long hours = battery * 1000 * horizon / charge;
        std::cout << "life " << hours / 24 << " days " << hours % 24 << " hours\n";
    }
}
```

```hint
Walk the horizon one millisecond at a time with a backlog counter; jobs released while others still run just
add to the backlog, which is what a single CPU does.
```

```hint
Print the three decimals with zero padding: 5 thousandths is `.005`, not `.5`.
```

```stdin
current run 5000 sleep 2
wake 50
watchdog 1000
battery 1000
job sample period 1000 cost 2
job report period 5000 cost 20
horizon 10000
```

```expected
wakeups 10 (jobs 10, watchdog 0)
run 60 ms, sleep 9940 ms
average 32.038 uA
life 1300 days 12 hours
```

```stdin
current run 4000 sleep 3
wake 100
watchdog 400
battery 250
job beacon period 2000 cost 1
horizon 4000
```

```expected
wakeups 10 (jobs 2, watchdog 8)
run 2 ms, sleep 3998 ms
average 5.248 uA
life 1984 days 16 hours
```

```stdin
current run 0 sleep 0
wake 0
watchdog 10
battery 100
horizon 50
```

```expected hidden
wakeups 4 (jobs 0, watchdog 4)
run 0 ms, sleep 50 ms
average 0.000 uA
life infinite
```

```stdin
current run 1000 sleep 1
wake 10
watchdog 3
battery 1
job a period 10 cost 3
horizon 30
```

```expected hidden
wakeups 9 (jobs 3, watchdog 6)
run 9 ms, sleep 21 ms
average 303.700 uA
life 0 days 3 hours
```
:::
