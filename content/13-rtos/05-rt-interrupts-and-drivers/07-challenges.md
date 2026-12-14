---
title: "Interrupts and Drivers: Challenges"
summary: Hard problems - a UART receive path with masking, overruns and line assembly, interrupt response-time analysis, circular DMA reception with idle-line detection and deferred callbacks, and an ISR-to-task latency simulator combining the NVIC with a priority scheduler.
---

These problems combine the module with the scheduling and synchronization ideas from earlier in the
track. Each is a precise model: implement it exactly as written, rule by rule, and pay attention to the
ordering rules at a single time point. That is where real interrupt bugs hide too.

## Warm-up: predict the output

:::quiz
CMSIS's `NVIC_SetPriority` stores `(priority << (8 - __NVIC_PRIO_BITS)) & 0xFF`. On a chip with 4 priority
bits, what does this program print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    unsigned priority = 17;                                   // meant: "less urgent than 15"
    std::uint8_t reg = static_cast<std::uint8_t>((priority << 4) & 0xFFu);
    std::cout << (reg >> 4) << '\n';
}
```

- [ ] `17`
- [ ] `15`
- [x] `1`
- [ ] It does not compile

`17 << 4` is `0x110`; masking keeps `0x10`, which reads back as priority 1: one of the **most** urgent
levels. Out-of-range priorities wrap silently, which is why ports assert on them.
:::

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    std::uint8_t head = 3, tail = 250;
    std::cout << head - tail << ' ' << static_cast<unsigned>(static_cast<std::uint8_t>(head - tail)) << '\n';
}
```

- [ ] `9 9`
- [x] `-247 9`
- [ ] `4294967049 9`
- [ ] `9 -247`

Both operands are promoted to `int`, so the first subtraction is `3 - 250 = -247`. Converting back to
`std::uint8_t` wraps it modulo 256 to 9: the correct fill level of the ring.
:::

## Problems

:::exercise UART receive path {hard}
Simulate the receive path of a UART: a one-byte data register with an overrun flag, an ISR that moves
bytes into a ring buffer, task-level critical sections that delay the ISR, and a handler task that
assembles lines.

**Input:** the first line is `rx ring C batch K` (ring capacity `C >= 1`, the task handles up to `K >= 1`
bytes per run). Then events in non-decreasing time order, applied in input order:

- `T byte X`: a byte arrives. `X` is one printable non-space character, or `NL` for a newline.
- `T mask` / `T unmask`: the task disables / re-enables interrupts (not nested: masking twice is the same as
  once, and one `unmask` re-enables).
- `T task`: the handler task runs once.

**Hardware:** the data register holds one byte and an `RXNE` flag. When a byte arrives while `RXNE` is
already set, the new byte is **lost**: print `T overrun`. Otherwise the byte is stored and `RXNE` is set.

**ISR:** whenever `RXNE` is set and interrupts are not masked (right after a byte arrives, or at `unmask`),
the ISR runs: it reads the byte (clearing `RXNE`) and pushes it into the ring; if the ring is full the byte is
dropped: print `T drop X` (`NL` for a newline).

**Task:** pops up to `K` bytes from the ring, in order. Each non-newline byte is appended to the current line;
a newline prints `T line "TEXT"` and starts a new, empty line.

**Output:** the lines above, then
`accepted A overruns O drops D buffered B partial P rxne R` where `A` counts bytes pushed into the ring, `B`
is the number of bytes still in the ring, `P` the length of the unfinished line, and `R` is 1 if a byte is
still waiting in the data register.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "accepted 0 overruns 0 drops 0 buffered 0 partial 0 rxne 0\n";
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <string>

int main() {
    std::string w;
    std::size_t cap, batch;
    std::cin >> w >> w >> cap >> w >> batch;
    std::deque<char> ring;
    bool rxne = false, masked = false;
    char dr = 0;
    long accepted = 0, overruns = 0, drops = 0;
    std::string current;
    auto isr = [&](long t) {
        if (!rxne || masked) return;
        rxne = false;
        if (ring.size() == cap) {
            std::cout << t << " drop " << (dr == '\n' ? std::string("NL") : std::string(1, dr)) << '\n';
            ++drops;
        } else {
            ring.push_back(dr);
            ++accepted;
        }
    };
    long t;
    std::string kind;
    while (std::cin >> t >> kind) {
        if (kind == "byte") {
            std::string x;
            std::cin >> x;
            char b = x == "NL" ? '\n' : x[0];
            if (rxne) {
                std::cout << t << " overrun\n";
                ++overruns;
            } else {
                dr = b;
                rxne = true;
                isr(t);
            }
        } else if (kind == "mask") {
            masked = true;
        } else if (kind == "unmask") {
            masked = false;
            isr(t);
        } else if (kind == "task") {
            for (std::size_t i = 0; i < batch && !ring.empty(); ++i) {
                char b = ring.front();
                ring.pop_front();
                if (b == '\n') {
                    std::cout << t << " line \"" << current << "\"\n";
                    current.clear();
                } else {
                    current += b;
                }
            }
        }
    }
    std::cout << "accepted " << accepted << " overruns " << overruns << " drops " << drops << " buffered "
              << ring.size() << " partial " << current.size() << " rxne " << (rxne ? 1 : 0) << '\n';
}
```

```hint
There are two places the ISR can run: immediately after a byte arrives (if not masked) and at `unmask` (if a
byte is waiting). Put the ISR body in one function and call it from both.
```

```hint
An overrun loses the **new** byte: the data register keeps the old one, which the ISR will still deliver.
```

```stdin
rx ring 8 batch 4
0 byte h
1 byte i
2 byte NL
3 task
4 byte o
5 mask
6 byte k
7 byte !
8 unmask
9 byte NL
10 task
11 task
```

```expected
3 line "hi"
7 overrun
10 line "ok"
accepted 6 overruns 1 drops 0 buffered 0 partial 0 rxne 0
```

```stdin
rx ring 3 batch 2
0 byte a
1 byte b
2 byte c
3 byte d
4 byte NL
5 task
6 byte e
7 byte NL
8 task
9 task
10 task
```

```expected
3 drop d
4 drop NL
9 line "abce"
accepted 5 overruns 0 drops 2 buffered 0 partial 0 rxne 0
```

```stdin
rx ring 4 batch 10
0 byte NL
1 mask
1 byte x
2 byte y
3 task
4 mask
5 byte z
6 task
```

```expected hidden
2 overrun
3 line ""
5 overrun
accepted 1 overruns 2 drops 0 buffered 0 partial 0 rxne 1
```

```stdin
rx ring 2 batch 1
0 byte a
0 mask
0 byte b
0 unmask
0 byte NL
0 byte c
0 task
0 task
0 byte NL
0 task
0 task
```

```expected hidden
0 drop NL
0 drop c
0 line "ab"
accepted 3 overruns 0 drops 2 buffered 0 partial 0 rxne 0
```
:::

:::exercise Interrupt response-time analysis {hard}
Compute worst-case response times for a set of interrupt handlers with the classic fixed-point iteration
from response-time analysis, adapted to the NVIC.

**Input:** the first line is `mask B`: the longest time (in cycles) any code keeps interrupts masked. Then
lines `isr NAME PRIO C T`: priority (smaller is more urgent), worst-case execution time `C >= 1` and minimum
inter-arrival time `T >= 1`, which is also the deadline. The IRQ number is the order of the `isr` lines.

**Model,** for each ISR `i`:

- `hp(i)`: every other ISR `j` with `PRIO_j < PRIO_i`, or with `PRIO_j == PRIO_i` and a smaller IRQ number
  (it wins ties, so it can be served first).
- Blocking `B_i = max(B, C_k)` over the ISRs `k` with `PRIO_k == PRIO_i` and a **larger** IRQ number (one of
  them may already be running and cannot be preempted), or just `B` if there are none.
- Start with `R = B_i + C_i + sum over hp(i) of C_j` and repeat
  `R' = B_i + C_i + sum over hp(i) of ceil(R / T_j) * C_j` until `R' == R` (converged) or `R' > T_i`
  (missed).

**Output:** in input order, `NAME: R (deadline T_i)` when converged with `R <= T_i`, or
`NAME: MISSED (deadline T_i)` otherwise. Then `utilization U.U%` where the per-mille value is the sum over
all ISRs of `floor(C * 1000 / T)`, printed as in `123` -> `12.3`. Finally `schedulable` if nothing was missed,
else `not schedulable`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long mask;
    std::cin >> w >> mask;
    std::cout << "utilization 0.0%\nschedulable\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

struct Isr {
    std::string name;
    long prio, c, t;
};

int main() {
    std::string w;
    long mask;
    std::cin >> w >> mask;
    std::vector<Isr> isrs;
    Isr x;
    while (std::cin >> w >> x.name >> x.prio >> x.c >> x.t) isrs.push_back(x);

    bool allOk = true;
    long permille = 0;
    for (std::size_t i = 0; i < isrs.size(); ++i) {
        const Isr& me = isrs[i];
        permille += me.c * 1000 / me.t;
        std::vector<const Isr*> hp;
        long block = mask;
        for (std::size_t j = 0; j < isrs.size(); ++j) {
            if (j == i) continue;
            const Isr& o = isrs[j];
            if (o.prio < me.prio || (o.prio == me.prio && j < i)) hp.push_back(&o);
            else if (o.prio == me.prio && j > i) block = std::max(block, o.c);
        }
        long r = block + me.c;
        for (const Isr* o : hp) r += o->c;
        bool ok = r <= me.t;
        while (ok) {
            long next = block + me.c;
            for (const Isr* o : hp) next += (r + o->t - 1) / o->t * o->c;
            if (next > me.t) ok = false;
            else if (next == r) break;
            r = next;
        }
        if (ok) std::cout << me.name << ": " << r << " (deadline " << me.t << ")\n";
        else std::cout << me.name << ": MISSED (deadline " << me.t << ")\n";
        allOk = allOk && ok;
    }
    std::cout << "utilization " << permille / 10 << '.' << permille % 10 << "%\n";
    std::cout << (allOk ? "schedulable" : "not schedulable") << '\n';
}
```

```hint
The iteration is monotonic: `R` never decreases from one step to the next, so it either reaches a fixed
point or passes the deadline. Check the starting value against the deadline too.
```

```hint
`ceil(R / T)` counts how many times a more urgent handler can be released within a window of length `R`
(it may arrive at the very start of the window, and again every `T`).
```

```stdin
mask 20
isr systick 2 30 1000
isr uart 1 40 200
isr adc 2 50 500
isr gpio 3 100 2000
```

```expected
systick: 120 (deadline 1000)
uart: 60 (deadline 200)
adc: 140 (deadline 500)
gpio: 280 (deadline 2000)
utilization 38.0%
schedulable
```

```stdin
mask 5
isr fast 0 4 10
isr slow 1 5 12
```

```expected
fast: 9 (deadline 10)
slow: MISSED (deadline 12)
utilization 81.6%
not schedulable
```

```stdin
mask 0
isr a 4 10 100
isr b 4 30 100
isr c 4 20 100
isr d 0 1 5
```

```expected hidden
a: 50 (deadline 100)
b: 75 (deadline 100)
c: 75 (deadline 100)
d: 1 (deadline 5)
utilization 80.0%
schedulable
```
:::

:::exercise Circular DMA reception with idle detection {hard}
Model the standard high-rate UART receive scheme: circular DMA into a buffer, with half-transfer,
transfer-complete and idle-line events, handled by a deferred callback that reads whatever the DMA has
written so far.

**Input:** the first line is `dma size S idle G latency D` (`S >= 2` even, `G >= 1`, `D >= 0`). Then
events `T rx TEXT`: the characters of `TEXT` arrive one per tick at `T, T+1, ...`. Bursts never overlap (each
starts after the previous one's last byte).

**DMA:** a byte arriving at tick `t` is written to `buf[pos]` and `pos = (pos + 1) % S`. If `pos` became
`S/2` an **HT** event occurs at `t`; if it became `0`, a **TC** event occurs at `t`.

**Idle line:** if the last byte arrived at tick `L` and no byte arrives at ticks `L+1 .. L+G`, an **IDLE** event
occurs at `L + G`.

**Callback:** each event queues a callback that runs at `event tick + D`. Callbacks run in event order. A
callback reads the **current** `pos` (as of its run time), and delivers the new bytes since the previous
callback. Let `W` be the total bytes written and `R` the total delivered so far:

- if `W - R > S`, the DMA lapped the reader: print `T overrun lost N` with `N = W - R - S`, and set
  `R = W - S` (the whole buffer, oldest first starting at `pos`, is still valid);
- then, if `W > R`, print `T EVENT "DATA"` with the `W - R` bytes ending just before `pos`, and set `R = W`.
  If there is nothing new, print nothing.

**Ordering at one tick:** the byte arriving at that tick (and its HT/TC event), then an IDLE event due at that
tick, then the callbacks due at that tick.

**Output:** the lines above, then `received W delivered R overruns O` (`O` counts overrun lines).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long size, idle, latency;
    std::cin >> w >> w >> size >> w >> idle >> w >> latency;
    std::cout << "received 0 delivered 0 overruns 0\n";
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::string w;
    long size, idle, latency;
    std::cin >> w >> w >> size >> w >> idle >> w >> latency;
    std::map<long, char> bytes;     // arrival tick -> byte
    long t;
    std::string text;
    long lastTick = -1;
    while (std::cin >> t >> w >> text) {
        for (std::size_t i = 0; i < text.size(); ++i) bytes[t + static_cast<long>(i)] = text[i];
        lastTick = t + static_cast<long>(text.size()) - 1;
    }
    std::vector<char> buf(size, 0);
    long pos = 0, written = 0, delivered = 0, overruns = 0, lastByte = -1;
    std::deque<std::pair<long, std::string>> callbacks;   // (run tick, event name)
    for (long now = 0; now <= lastTick + idle || !callbacks.empty(); ++now) {
        auto it = bytes.find(now);
        if (it != bytes.end()) {
            buf[pos] = it->second;
            pos = (pos + 1) % size;
            ++written;
            lastByte = now;
            if (pos == size / 2) callbacks.push_back({now + latency, "HT"});
            if (pos == 0) callbacks.push_back({now + latency, "TC"});
        }
        if (lastByte >= 0 && now == lastByte + idle) callbacks.push_back({now + latency, "IDLE"});
        while (!callbacks.empty() && callbacks.front().first == now) {
            std::string ev = callbacks.front().second;
            callbacks.pop_front();
            if (written - delivered > size) {
                long lost = written - delivered - size;
                std::cout << now << " overrun lost " << lost << '\n';
                ++overruns;
                delivered = written - size;
            }
            if (written > delivered) {
                long n = written - delivered;
                std::string data;
                for (long k = n; k >= 1; --k) data += buf[((pos - k) % size + size) % size];
                std::cout << now << ' ' << ev << " \"" << data << "\"\n";
                delivered = written;
            }
        }
    }
    std::cout << "received " << written << " delivered " << delivered << " overruns " << overruns << '\n';
}
```

```hint
Because the latency is the same for every event, callbacks become due in the order they were queued: a
FIFO of (due tick, event name) is enough.
```

```hint
The new data is the last `W - R` bytes written, i.e. buffer positions `pos - (W - R)` up to `pos - 1`,
modulo `S`. Keep the counters `W` and `R` as plain totals; never try to infer them from `pos` alone.
```

```stdin
dma size 8 idle 2 latency 0
0 rx hello
10 rx world!!
```

```expected
3 HT "hell"
6 IDLE "o"
12 TC "wor"
16 HT "ld!!"
received 12 delivered 12 overruns 0
```

```stdin
dma size 8 idle 2 latency 3
0 rx hello
10 rx world!!
20 rx x
```

```expected
6 HT "hello"
15 TC "world!"
19 HT "!"
21 IDLE "x"
received 13 delivered 13 overruns 0
```

```stdin
dma size 4 idle 3 latency 5
0 rx abcdefghij
```

```expected hidden
6 overrun lost 3
6 HT "defg"
8 TC "hi"
10 HT "j"
received 10 delivered 10 overruns 1
```
:::

:::exercise ISR-to-task latency simulator {hard}
Simulate the full path from an interrupt to the task that handles it: NVIC nesting for the handlers, then a
preemptive priority scheduler for the tasks they notify.

**Input,** in any order before the events:

- `isr NAME PRIO DURATION TASK`: an ISR with NVIC priority `PRIO` (smaller is more urgent) that runs for
  `DURATION >= 1` ticks and, when it ends, gives one notification to `TASK`. The IRQ number is the order of
  the `isr` lines.
- `task NAME PRIO COST`: a task with RTOS priority `PRIO` (**larger** is more urgent, as in FreeRTOS) that
  needs `COST >= 1` ticks per notification.

Then events `T irq NAME` (non-decreasing `T`).

**Model.** Time advances in unit steps; at each time point `t = 0, 1, 2, ...`:

1. **Completions** of the step `[t-1, t)`: if the running ISR has used its `DURATION`, it ends and gives a
   notification (carrying the raise time of that ISR instance) to its task. If the running task finished its
   job, print `t TASK done latency L` with `L = t - raise time` of the notification it consumed.
2. **Raises** at `t`, in input order: if the ISR is already pending, print `t NAME lost`; otherwise it
   becomes pending with raise time `t` (an ISR may be pending while an earlier instance is active).
3. **ISR dispatch:** the best pending ISR (most urgent, then lowest IRQ number) starts if it is strictly more
   urgent than the active ISR on top of the nesting stack, or if no ISR is active.
4. **Run:** if any ISR is active, the top one runs during `[t, t+1)`. Otherwise, choose a task: among tasks
   with a job in progress or at least one notification, the highest `PRIO`; on a tie, a task with a job in
   progress first, then the earliest declared. If it has no job in progress it starts one, consuming its
   oldest notification. It runs during `[t, t+1)`.

The simulation ends when all events are applied and no ISR is active or pending and no task has work.

**Output:** the `done` and `lost` lines in order, then for each task in declaration order
`TASK: jobs J max latency M` (`M = 0` with no jobs).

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
#include <deque>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct IsrDef {
    std::string name, task;
    long prio, duration;
    bool pending = false;
    long pendingRaise = 0;
};
struct ActiveIsr {
    int idx;
    long remaining, raise;
};
struct Task {
    std::string name;
    long prio, cost;
    std::deque<long> notes;      // raise times
    bool inJob = false;
    long remaining = 0, jobRaise = 0, jobs = 0, maxLatency = 0;
};

int main() {
    std::vector<IsrDef> isrs;
    std::vector<Task> tasks;
    std::map<std::string, int> isrIdx, taskIdx;
    std::vector<std::pair<long, int>> events;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "isr") {
            IsrDef d;
            in >> d.name >> d.prio >> d.duration >> d.task;
            isrIdx[d.name] = static_cast<int>(isrs.size());
            isrs.push_back(d);
        } else if (first == "task") {
            Task k;
            in >> k.name >> k.prio >> k.cost;
            taskIdx[k.name] = static_cast<int>(tasks.size());
            tasks.push_back(k);
        } else {
            std::string w, name;
            in >> w >> name;
            events.push_back({std::stol(first), isrIdx[name]});
        }
    }
    std::vector<ActiveIsr> stack;
    int running = -1;            // task that ran during the previous step
    std::size_t next = 0;
    auto work = [&] {
        if (next < events.size() || !stack.empty()) return true;
        for (const IsrDef& d : isrs)
            if (d.pending) return true;
        for (const Task& k : tasks)
            if (k.inJob || !k.notes.empty()) return true;
        return false;
    };
    for (long t = 0; work(); ++t) {
        // 1. completions
        if (!stack.empty() && stack.back().remaining == 0) {
            ActiveIsr a = stack.back();
            stack.pop_back();
            tasks[taskIdx[isrs[a.idx].task]].notes.push_back(a.raise);
        }
        if (running >= 0 && tasks[running].inJob && tasks[running].remaining == 0) {
            Task& k = tasks[running];
            long lat = t - k.jobRaise;
            std::cout << t << ' ' << k.name << " done latency " << lat << '\n';
            k.inJob = false;
            ++k.jobs;
            if (lat > k.maxLatency) k.maxLatency = lat;
        }
        running = -1;
        // 2. raises
        while (next < events.size() && events[next].first == t) {
            IsrDef& d = isrs[events[next].second];
            if (d.pending) std::cout << t << ' ' << d.name << " lost\n";
            else {
                d.pending = true;
                d.pendingRaise = t;
            }
            ++next;
        }
        // 3. dispatch
        int best = -1;
        for (int i = 0; i < static_cast<int>(isrs.size()); ++i)
            if (isrs[i].pending && (best < 0 || isrs[i].prio < isrs[best].prio)) best = i;
        if (best >= 0 && (stack.empty() || isrs[best].prio < isrs[stack.back().idx].prio)) {
            isrs[best].pending = false;
            stack.push_back({best, isrs[best].duration, isrs[best].pendingRaise});
        }
        // 4. run
        if (!stack.empty()) {
            --stack.back().remaining;
            continue;
        }
        int pick = -1;
        for (int i = 0; i < static_cast<int>(tasks.size()); ++i) {
            const Task& k = tasks[i];
            if (!k.inJob && k.notes.empty()) continue;
            if (pick < 0 || k.prio > tasks[pick].prio || (k.prio == tasks[pick].prio && k.inJob && !tasks[pick].inJob)) pick = i;
        }
        if (pick >= 0) {
            Task& k = tasks[pick];
            if (!k.inJob) {
                k.inJob = true;
                k.remaining = k.cost;
                k.jobRaise = k.notes.front();
                k.notes.pop_front();
            }
            --k.remaining;
            running = pick;
        }
    }
    for (const Task& k : tasks) std::cout << k.name << ": jobs " << k.jobs << " max latency " << k.maxLatency << '\n';
}
```

```hint
Keep the two worlds separate: a nesting stack of active ISRs (each with remaining ticks and the raise time
it carries), and per task a FIFO of notification raise times plus the job in progress. Tasks only run when
the ISR stack is empty.
```

```hint
A task preempted by a more urgent task keeps its job in progress. A task "finishes" at a time point only if
it was the one that ran during the previous step, so remember which task ran.
```

```stdin
isr uart 2 1 rx
isr tim 5 2 ctl
task rx 3 2
task ctl 2 3
0 irq tim
1 irq uart
```

```expected
5 rx done latency 4
8 ctl done latency 8
rx: jobs 1 max latency 4
ctl: jobs 1 max latency 8
```

```stdin
isr a 3 2 worker
task worker 1 3
0 irq a
0 irq a
1 irq a
2 irq a
3 irq a
```

```expected
0 a lost
2 a lost
9 worker done latency 9
12 worker done latency 11
15 worker done latency 12
worker: jobs 3 max latency 12
```

```stdin
task low 1 4
task high 5 2
task peer 1 1
isr evL 6 1 low
isr evH 1 1 high
isr evP 6 1 peer
0 irq evL
0 irq evP
2 irq evH
3 irq evH
10 irq evP
10 irq evL
```

```expected hidden
6 high done latency 4
8 high done latency 5
14 low done latency 14
18 low done latency 8
19 peer done latency 19
20 peer done latency 10
low: jobs 2 max latency 14
high: jobs 2 max latency 5
peer: jobs 2 max latency 19
```
:::
