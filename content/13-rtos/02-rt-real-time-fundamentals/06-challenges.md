---
title: "Real-Time Fundamentals: Challenges"
summary: Hard problems - a tick-driven RTOS kernel running task scripts with delays, delay-until, yields and time slicing, a foreground/background superloop with lost events, a kernel trace analyzer, and a Cortex-M stack-usage model with basic, extended and padded exception frames.
---

Each problem is a piece of tooling you would actually use around a real-time system: a kernel model to try
priority designs, a latency model of a superloop, a trace analyzer, and a stack-depth calculator. The rules
are spelled out completely, including what happens when two things occur at the same tick.

## Warm-up: predict the output

:::quiz
A fixed-priority preemptive kernel (larger number = higher priority) runs three jobs, one tick of CPU at a
time. `L` (priority 1) is released at 0 and needs 4 ticks; `M` (priority 2) is released at 1 and needs 2;
`H` (priority 3) is released at 2 and needs 1. At which tick does `L` finish (the end of its last tick)?

- [ ] 4
- [ ] 5
- [x] 7
- [ ] 6

Timeline: tick 0 L, tick 1 M (preempts L), tick 2 H (preempts M), tick 3 M, ticks 4-6 L. L's last tick is
tick 6, so it finishes at time 7: its response time is 7 although it needs only 4 ticks of CPU.
:::

:::quiz
A task with period 10 runs `work(); xTaskDelayUntil(&last, 10);` and its work takes 4, 13, 4 and 4 ticks in
successive iterations, starting at time 0 with `last = 0`. When do iterations 2, 3 and 4 start?

- [ ] 10, 30, 40
- [x] 10, 23, 30
- [ ] 10, 24, 38
- [ ] 14, 27, 31

Iteration 2 starts at 10. It ends at 23; the next wake time, 20, is in the past, so the task doesn't block
and starts iteration 3 at 23, with the reference now 20. Iteration 3 ends at 27 and the next wake time is
30, so iteration 4 starts at 30, back on the grid.
:::

## Problems

:::exercise Tick-driven RTOS kernel {hard}
Simulate a fixed-priority preemptive kernel running tasks whose bodies are infinite loops of kernel calls.

**Input:**

- `slicing on` or `slicing off` (first line).
- For each task: `task NAME PRIO` (larger is higher), then its loop body, one operation per line, then
  `end`. Operations: `run N` (use `N >= 1` ticks of CPU), `delay N` (block for `N >= 1` ticks, like
  `vTaskDelay`), `until P` (delay-until with period `P`), `yield`. Every body contains at least one `run`.
  After the last operation the body starts again from the first.
- `simulate T`: run ticks `0` to `T - 1`. Last line.

**Ready lists:** one FIFO list per priority; the task at the head of the highest non-empty list is the one
that runs. All tasks start ready, in declaration order. A task stays at the head of its list while running.

**Each tick `t`:**

1. **Wake:** blocked tasks whose wake time is `t` become ready (appended to the back of their list), in
   declaration order.
2. **Time slice:** if slicing is on and `t > 0`, and the task that ran during tick `t - 1` is still ready and
   its list has more than one task, move it from the head to the back of its list.
3. **Run:** select the head of the highest non-empty list (or idle) and let it execute operations:
   - `run N`: it uses this tick (the operation completes after `N` ticks spent on it; then the next operation
     follows). The tick is over.
   - `delay N`: it blocks with wake time `t + N`, leaves its list, and the kernel selects again for this tick.
   - `until P`: its reference time (initially 0) increases by `P`. If the reference is greater than `t`, it
     blocks until the reference time (as for `delay`) and the kernel selects again; otherwise it continues
     with its next operation.
   - `yield`: it moves to the back of its list and the kernel selects again (possibly the same task).

   Operations other than `run` take no time. The task that used the tick is recorded (`idle` if none).

**Output:** the timeline as segments of consecutive ticks with the same task, `[START,END) NAME`, then one
line per task in declaration order, `NAME ran R ticks`, then `idle I ticks`.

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

struct Op {
    std::string kind;
    long n = 0;
};

struct Task {
    std::string name;
    int prio = 0;
    std::vector<Op> ops;
    std::size_t pc = 0;
    long remaining = 0, wake = -1, ref = 0, ran = 0;
    bool blocked = false;
};

std::vector<Task> tasks;
std::map<int, std::deque<int>> lists;

void append(int i) { lists[tasks[static_cast<std::size_t>(i)].prio].push_back(i); }
void removeTask(int i) {
    auto& l = lists[tasks[static_cast<std::size_t>(i)].prio];
    for (auto it = l.begin(); it != l.end(); ++it)
        if (*it == i) { l.erase(it); return; }
}
void rotate(int i) {
    removeTask(i);
    append(i);
}
int headOfHighest() {
    for (auto it = lists.rbegin(); it != lists.rend(); ++it)
        if (!it->second.empty()) return it->second.front();
    return -1;
}

int main() {
    bool slicing = false;
    long total = 0;
    std::string line;
    bool inTask = false;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string w;
        if (!(in >> w)) continue;
        if (w == "slicing") { in >> w; slicing = w == "on"; }
        else if (w == "task") {
            Task t;
            in >> t.name >> t.prio;
            tasks.push_back(t);
            inTask = true;
        } else if (w == "end") inTask = false;
        else if (w == "simulate") in >> total;
        else if (inTask) {
            Op op;
            op.kind = w;
            in >> op.n;
            tasks.back().ops.push_back(op);
        }
    }
    for (std::size_t i = 0; i < tasks.size(); ++i) append(static_cast<int>(i));
    std::vector<int> timeline;
    int prev = -1;
    for (long t = 0; t < total; ++t) {
        for (std::size_t i = 0; i < tasks.size(); ++i)
            if (tasks[i].blocked && tasks[i].wake == t) {
                tasks[i].blocked = false;
                append(static_cast<int>(i));
            }
        if (slicing && t > 0 && prev >= 0 && !tasks[static_cast<std::size_t>(prev)].blocked &&
            lists[tasks[static_cast<std::size_t>(prev)].prio].size() > 1)
            rotate(prev);
        int used = -1;
        while (used < 0) {
            int cur = headOfHighest();
            if (cur < 0) break;
            Task& task = tasks[static_cast<std::size_t>(cur)];
            bool reselect = false;
            while (!reselect) {
                const Op& op = task.ops[task.pc];
                if (op.kind == "run") {
                    if (task.remaining == 0) task.remaining = op.n;
                    if (--task.remaining == 0) task.pc = (task.pc + 1) % task.ops.size();
                    used = cur;
                    ++task.ran;
                    break;
                }
                task.pc = (task.pc + 1) % task.ops.size();
                if (op.kind == "delay") {
                    task.blocked = true;
                    task.wake = t + op.n;
                    removeTask(cur);
                    reselect = true;
                } else if (op.kind == "until") {
                    task.ref += op.n;
                    if (task.ref > t) {
                        task.blocked = true;
                        task.wake = task.ref;
                        removeTask(cur);
                        reselect = true;
                    }
                } else if (op.kind == "yield") {
                    rotate(cur);
                    reselect = true;
                }
            }
        }
        timeline.push_back(used);
        prev = used;
    }
    long idle = 0;
    for (std::size_t s = 0; s < timeline.size();) {
        std::size_t e = s;
        while (e < timeline.size() && timeline[e] == timeline[s]) ++e;
        std::cout << '[' << s << ',' << e << ") " << (timeline[s] < 0 ? "idle" : tasks[static_cast<std::size_t>(timeline[s])].name) << '\n';
        if (timeline[s] < 0) idle += static_cast<long>(e - s);
        s = e;
    }
    for (const Task& t : tasks) std::cout << t.name << " ran " << t.ran << " ticks\n";
    std::cout << "idle " << idle << " ticks\n";
}
```

```hint
Structure the tick as three phases exactly as specified. The "run" phase is a loop: select a task, let it
execute zero-time operations until it either uses the tick (`run`) or gives up the CPU (`delay`, a blocking
`until`, `yield`), and in the latter case select again.
```

```hint
A `run N` operation needs a counter of remaining ticks in the task, separate from the program counter, so
that it can be preempted halfway and continue later.
```

```stdin
slicing off
task ctrl 3
run 2
until 5
end
task log 1
run 4
end
simulate 15
```

```expected
[0,2) ctrl
[2,5) log
[5,7) ctrl
[7,10) log
[10,12) ctrl
[12,15) log
ctrl ran 6 ticks
log ran 9 ticks
idle 0 ticks
```

```stdin
slicing on
task a 2
run 3
end
task b 2
run 1
delay 2
end
task c 1
run 1
end
simulate 10
```

```expected
[0,1) a
[1,2) b
[2,5) a
[5,6) b
[6,9) a
[9,10) b
a ran 7 ticks
b ran 3 ticks
c ran 0 ticks
idle 0 ticks
```

```stdin
slicing off
task x 2
run 1
yield
end
task y 2
run 2
yield
end
task z 1
run 1
end
simulate 8
```

```expected hidden
[0,1) x
[1,3) y
[3,4) x
[4,6) y
[6,7) x
[7,8) y
x ran 3 ticks
y ran 5 ticks
z ran 0 ticks
idle 0 ticks
```

```stdin
slicing on
task fast 5
run 1
until 3
end
task slow 5
run 7
until 20
end
task bg 1
run 1
end
simulate 21
```

```expected hidden
[0,1) fast
[1,3) slow
[3,4) fast
[4,6) slow
[6,7) fast
[7,9) slow
[9,10) fast
[10,11) slow
[11,12) bg
[12,13) fast
[13,15) bg
[15,16) fast
[16,18) bg
[18,19) fast
[19,20) bg
[20,21) slow
fast ran 7 ticks
slow ran 8 ticks
bg ran 6 ticks
idle 0 ticks
```
:::

:::exercise Superloop event latency {hard}
Model a foreground/background design: interrupt handlers set flags, and a superloop polls the flags and runs
the matching background handlers. Measure the latency of every event and find the ones that were lost.

**Input:**

- `mode roundrobin` or `mode restart`, and `poll P`: checking a flag that is not set costs `P` time.
- `handler NAME COST`: background handlers, in loop order. Running a handler costs `COST`.
- `event T NAME`: at time `T` an interrupt sets `NAME`'s flag. Events are listed in non-decreasing time
  order.

**Loop:** time starts at 0; the loop checks the handlers in order, starting with the first. Checking a
handler at time `now`: its flag is set if an event for it has arrived (`T <= now`) and not yet been
consumed. If the flag is set, the handler **clears the flag** and runs from `now` to `now + COST`; the event
that set the flag is *handled* at `now`. If the flag is not set, the check costs `P`. In `roundrobin` mode the
loop then continues with the next handler (wrapping around); in `restart` mode, after a handler **runs**, the
next check is the first handler again (after a flag that was not set, it continues with the next handler).

**Lost events:** an event that arrives while its flag is already set (an earlier event arrived and has not
been consumed) is lost. Events that arrive at the same time as a check are processed before the check, in
input order. An event arriving while its handler is running (after the flag was cleared) sets the flag
again normally.

The simulation stops at the first check at which no flag is set and no events are left to arrive.

**Output:** for each event in input order: `NAME@T handled at S, latency L` or `NAME@T lost`. Then for each
handler in loop order: `NAME: max latency M` (or `NAME: no events handled`). Finally `end at TIME` (the time
of the stopping check).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

struct Handler {
    std::string name;
    long cost;
    int pending = -1;   // index of the event that set the flag, or -1
    long maxLatency = -1;
};

struct Event {
    long time;
    std::string name;
    long handled = -1;
    bool lost = false;
};

int main() {
    std::string kind, mode = "roundrobin";
    long poll = 0;
    std::vector<Handler> handlers;
    std::vector<Event> events;
    while (std::cin >> kind) {
        if (kind == "mode") std::cin >> mode;
        else if (kind == "poll") std::cin >> poll;
        else if (kind == "handler") {
            Handler h;
            std::cin >> h.name >> h.cost;
            handlers.push_back(h);
        } else if (kind == "event") {
            Event e;
            std::cin >> e.time >> e.name;
            events.push_back(e);
        }
    }
    auto find = [&](const std::string& n) {
        for (std::size_t i = 0; i < handlers.size(); ++i)
            if (handlers[i].name == n) return i;
        return handlers.size();
    };
    std::size_t nextEvent = 0;
    auto deliver = [&](long now) {
        while (nextEvent < events.size() && events[nextEvent].time <= now) {
            Handler& h = handlers[find(events[nextEvent].name)];
            if (h.pending >= 0) events[nextEvent].lost = true;
            else h.pending = static_cast<int>(nextEvent);
            ++nextEvent;
        }
    };
    long now = 0;
    std::size_t idx = 0;
    if (handlers.empty()) return 0;
    for (;;) {
        deliver(now);
        bool anyPending = false;
        for (const Handler& h : handlers) anyPending = anyPending || h.pending >= 0;
        if (!anyPending && nextEvent == events.size()) break;
        Handler& h = handlers[idx];
        if (h.pending >= 0) {
            Event& e = events[static_cast<std::size_t>(h.pending)];
            e.handled = now;
            h.maxLatency = std::max(h.maxLatency, now - e.time);
            h.pending = -1;
            // events during the handler's run are delivered at the next check (time order is preserved)
            now += h.cost;
            idx = mode == "restart" ? 0 : (idx + 1) % handlers.size();
        } else {
            now += poll;
            idx = (idx + 1) % handlers.size();
        }
    }
    for (const Event& e : events) {
        std::cout << e.name << '@' << e.time;
        if (e.lost) std::cout << " lost\n";
        else std::cout << " handled at " << e.handled << ", latency " << e.handled - e.time << '\n';
    }
    for (const Handler& h : handlers) {
        if (h.maxLatency < 0) std::cout << h.name << ": no events handled\n";
        else std::cout << h.name << ": max latency " << h.maxLatency << '\n';
    }
    std::cout << "end at " << now << '\n';
}
```

```hint
Deliver all events with `T <= now` at the start of each check, in input order. An event is lost exactly when
its handler's flag is still set at delivery time.
```

```hint
Delivering events lazily at each check is correct even for events that arrived while a handler was running:
the flag of the running handler was cleared when it started, so the order of arrivals relative to that
clearing is preserved.
```

```stdin
mode roundrobin
poll 1
handler uart 3
handler adc 2
handler display 10
event 0 display
event 1 uart
event 2 uart
event 5 adc
event 20 uart
```

```expected
display@0 handled at 2, latency 2
uart@1 handled at 12, latency 11
uart@2 lost
adc@5 handled at 15, latency 10
uart@20 handled at 21, latency 1
uart: max latency 11
adc: max latency 10
display: max latency 2
end at 24
```

```stdin
mode restart
poll 1
handler uart 3
handler adc 2
handler display 10
event 0 display
event 1 uart
event 2 uart
event 5 adc
event 20 uart
```

```expected
display@0 handled at 2, latency 2
uart@1 handled at 12, latency 11
uart@2 lost
adc@5 handled at 16, latency 11
uart@20 handled at 21, latency 1
uart: max latency 11
adc: max latency 11
display: max latency 2
end at 24
```

```stdin
mode restart
poll 2
handler a 5
handler b 1
event 0 a
event 3 a
event 4 b
event 9 a
event 9 b
event 10 b
```

```expected hidden
a@0 handled at 0, latency 0
a@3 handled at 5, latency 2
b@4 handled at 17, latency 13
a@9 handled at 10, latency 1
b@9 lost
b@10 lost
a: max latency 2
b: max latency 13
end at 18
```

```stdin
mode roundrobin
poll 1
handler only 4
handler never 1
event 0 only
event 2 only
event 3 only
event 4 only
event 30 only
```

```expected hidden
only@0 handled at 0, latency 0
only@2 handled at 5, latency 3
only@3 lost
only@4 lost
only@30 handled at 30, latency 0
only: max latency 3
never: no events handled
end at 34
```
:::

:::exercise Kernel trace analyzer {hard}
RTOS tracing tools record kernel events with timestamps and then compute statistics. Write the analysis
part.

**Input:** first `task NAME DEADLINE` declarations (relative deadlines). Then trace events with
non-decreasing timestamps:

- `T release NAME`: a job of `NAME` is released (jobs of a task complete in release order);
- `T run NAME`: `NAME` gets the CPU (whatever was running stops running);
- `T done NAME`: the running task `NAME` completes its oldest pending job and stops running; the CPU is idle
  until the next `run`;
- `T end`: the end of the trace (last line).

The trace starts at time 0 with the CPU idle.

**Statistics:** CPU time per task (time between its `run` and the next `run`, `done` or `end`); idle time;
**preemptions**: a `run X` while another task `Y` was running counts one preemption of `Y`; per job, the
response time `done - release`, and a deadline miss when it is greater than the task's deadline. Jobs still
pending at `end` count as `unfinished`.

**Output:** for each task in declaration order:
`NAME: cpu C, jobs J, worst response W, misses M, preempted P, unfinished U`, where `W` is `-` if no job
completed. Then `idle I` and `utilization X%` with `X = busy * 100 / end time`, rounded down (busy is the
total CPU time of all tasks).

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
#include <deque>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Task {
    std::string name;
    long deadline;
    std::deque<long> pending;
    long cpu = 0, jobs = 0, worst = -1, misses = 0, preempted = 0;
};

int main() {
    std::vector<Task> tasks;
    auto find = [&](const std::string& n) -> Task* {
        for (Task& t : tasks)
            if (t.name == n) return &t;
        return nullptr;
    };
    std::string line;
    Task* running = nullptr;
    long since = 0, idle = 0, endTime = 0;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "task") {
            Task t;
            in >> t.name >> t.deadline;
            tasks.push_back(t);
            continue;
        }
        long time = std::stol(first);
        std::string ev, name;
        in >> ev >> name;
        // account for the interval [since, time)
        if (ev == "run" || ev == "done" || ev == "end") {
            if (running) running->cpu += time - since;
            else idle += time - since;
            since = time;
        }
        if (ev == "release") {
            find(name)->pending.push_back(time);
        } else if (ev == "run") {
            Task* next = find(name);
            if (running && running != next) ++running->preempted;
            running = next;
        } else if (ev == "done") {
            Task* t = find(name);
            long r = time - t->pending.front();
            t->pending.pop_front();
            ++t->jobs;
            t->worst = std::max(t->worst, r);
            if (r > t->deadline) ++t->misses;
            running = nullptr;
        } else if (ev == "end") {
            endTime = time;
            break;
        }
    }
    long busy = 0;
    for (const Task& t : tasks) {
        busy += t.cpu;
        std::cout << t.name << ": cpu " << t.cpu << ", jobs " << t.jobs << ", worst response ";
        if (t.worst < 0) std::cout << '-';
        else std::cout << t.worst;
        std::cout << ", misses " << t.misses << ", preempted " << t.preempted << ", unfinished " << t.pending.size() << '\n';
    }
    std::cout << "idle " << idle << '\n';
    std::cout << "utilization " << (endTime > 0 ? busy * 100 / endTime : 0) << "%\n";
}
```

```hint
Keep "who is running" and "since when". Every `run`, `done` and `end` closes the current interval and
charges it to the running task or to idle.
```

```stdin
task ctrl 4
task comm 10
task log 50
0 release ctrl
0 release log
0 run ctrl
2 done ctrl
2 run log
3 release comm
3 run comm
5 release ctrl
5 run ctrl
7 done ctrl
7 run comm
9 done comm
9 run log
14 done log
20 end
```

```expected
ctrl: cpu 4, jobs 2, worst response 2, misses 0, preempted 0, unfinished 0
comm: cpu 4, jobs 1, worst response 6, misses 0, preempted 1, unfinished 0
log: cpu 6, jobs 1, worst response 14, misses 0, preempted 1, unfinished 0
idle 6
utilization 70%
```

```stdin
task a 5
task b 3
0 release a
0 release a
0 run a
4 done a
4 run a
6 release b
6 run b
10 done b
10 run a
12 done a
12 release b
13 end
```

```expected
a: cpu 8, jobs 2, worst response 12, misses 1, preempted 1, unfinished 0
b: cpu 4, jobs 1, worst response 4, misses 1, preempted 0, unfinished 1
idle 1
utilization 92%
```

```stdin
task x 1
task y 1
0 end
```

```expected hidden
x: cpu 0, jobs 0, worst response -, misses 0, preempted 0, unfinished 0
y: cpu 0, jobs 0, worst response -, misses 0, preempted 0, unfinished 0
idle 0
utilization 0%
```

```stdin
task p 10
task q 10
1 release p
1 release q
2 run p
3 run q
4 run p
5 run q
6 done q
6 run p
7 done p
7 release p
10 run p
11 release q
12 end
```

```expected hidden
p: cpu 5, jobs 1, worst response 6, misses 0, preempted 2, unfinished 1
q: cpu 2, jobs 1, worst response 5, misses 0, preempted 1, unfinished 1
idle 5
utilization 58%
```
:::

:::exercise Exception stack depth {hard}
Compute how much main-stack and task-stack space a Cortex-M program needs under nested interrupts, with
basic and extended (FPU) exception frames and alignment padding.

**Input** (addresses in hex with `0x`, sizes in decimal bytes):

- `msp ADDR LIMIT`: initial main stack pointer and its lowest allowed address.
- `task NAME PSP FPU`: a task with its current process stack pointer; `FPU` is `yes` if it uses the FPU.
- `run NAME`: thread mode now runs this task (only when no exception is active).
- `enter NAME FPU USES`: an exception handler `NAME` is entered (it preempts whatever runs); `FPU` says
  whether the handler uses the FPU, and `USES` how many bytes of the main stack it uses for its own locals
  once entered.
- `exit`: the most recently entered active handler returns.

**Exception entry:** the frame is pushed on the stack of the interrupted context: the current task's PSP if
no handler is active, else the MSP. The frame is 104 bytes (extended) if the interrupted context uses the
FPU (the task's or the interrupted handler's `FPU` flag), else 32 bytes. If that stack pointer is not a
multiple of 8, it is first decremented by 4 (padding). Then the frame is pushed, and finally the handler's
`USES` bytes are taken from the MSP. **Exit** restores both stack pointers to their values before the entry.

**Output:** for each `enter`, `enter NAME: frame F on STACK at 0xXXXXXXXX, msp 0xXXXXXXXX` where `F` is
`basic`, `extended`, `basic+pad` or `extended+pad`, `STACK` is `PSP` or `MSP`, the first address is the
frame's address (the stack pointer after pushing it), and `msp` is the main stack pointer after the handler's
locals. If at any point the MSP goes below `LIMIT`, print `MSP overflow in NAME` and stop.

At the end, print `max msp usage N bytes` (initial MSP minus the lowest MSP seen) and, for each task in
declaration order, `NAME max psp usage N bytes` (its initial PSP minus its lowest PSP).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

struct Task {
    std::string name;
    std::uint32_t initial, psp, lowest;
    bool fpu;
};

struct Active {
    std::string name;
    bool fpu;
    std::uint32_t savedMsp, savedPsp;
};

int main() {
    std::uint32_t msp = 0, limit = 0, initialMsp = 0, lowestMsp = 0;
    std::vector<Task> tasks;
    std::vector<Active> active;
    std::size_t current = 0;
    std::string cmd;
    auto hex = [](const std::string& s) { return static_cast<std::uint32_t>(std::stoul(s, nullptr, 16)); };
    while (std::cin >> cmd) {
        if (cmd == "msp") {
            std::string a, l;
            std::cin >> a >> l;
            msp = initialMsp = lowestMsp = hex(a);
            limit = hex(l);
        } else if (cmd == "task") {
            Task t;
            std::string psp, fpu;
            std::cin >> t.name >> psp >> fpu;
            t.initial = t.psp = t.lowest = hex(psp);
            t.fpu = fpu == "yes";
            tasks.push_back(t);
        } else if (cmd == "run") {
            std::string name;
            std::cin >> name;
            for (std::size_t i = 0; i < tasks.size(); ++i)
                if (tasks[i].name == name) current = i;
        } else if (cmd == "enter") {
            std::string name, fpu;
            std::uint32_t uses;
            std::cin >> name >> fpu >> uses;
            Task& task = tasks[current];
            bool onPsp = active.empty();
            bool extended = onPsp ? task.fpu : active.back().fpu;
            Active a{name, fpu == "yes", msp, task.psp};
            std::uint32_t& sp = onPsp ? task.psp : msp;
            bool pad = sp % 8 != 0;
            if (pad) sp -= 4;
            sp -= extended ? 104 : 32;
            std::uint32_t frame = sp;
            msp -= uses;
            if (onPsp) task.lowest = std::min(task.lowest, task.psp);
            lowestMsp = std::min(lowestMsp, msp);
            std::printf("enter %s: frame %s%s on %s at 0x%08X, msp 0x%08X\n", name.c_str(), extended ? "extended" : "basic", pad ? "+pad" : "",
                        onPsp ? "PSP" : "MSP", static_cast<unsigned>(frame), static_cast<unsigned>(msp));
            if (msp < limit) {
                std::printf("MSP overflow in %s\n", name.c_str());
                return 0;
            }
            active.push_back(a);
        } else if (cmd == "exit") {
            if (active.empty()) continue;
            msp = active.back().savedMsp;
            tasks[current].psp = active.back().savedPsp;
            active.pop_back();
        }
    }
    std::printf("max msp usage %u bytes\n", static_cast<unsigned>(initialMsp - lowestMsp));
    for (const Task& t : tasks) std::printf("%s max psp usage %u bytes\n", t.name.c_str(), static_cast<unsigned>(t.initial - t.lowest));
}
```

```hint
Keep a stack of active handlers. Each entry remembers the MSP and the current task's PSP from before the
exception, which makes `exit` trivial and exact (padding included).
```

```hint
Whether the frame is extended depends on the **interrupted** context, not on the handler being entered: the
handler's own `FPU` flag matters only for the handlers that preempt it.
```

```stdin
msp 0x20008000 0x20007E00
task sensor 0x20001000 no
task filter 0x20002000 yes
run sensor
enter SysTick no 16
exit
run filter
enter ADC_IRQ yes 40
enter UART_IRQ no 24
enter HardFault no 8
exit
exit
exit
```

```expected
enter SysTick: frame basic on PSP at 0x20000FE0, msp 0x20007FF0
enter ADC_IRQ: frame extended on PSP at 0x20001F98, msp 0x20007FD8
enter UART_IRQ: frame extended on MSP at 0x20007F70, msp 0x20007F58
enter HardFault: frame basic on MSP at 0x20007F38, msp 0x20007F30
max msp usage 208 bytes
sensor max psp usage 32 bytes
filter max psp usage 104 bytes
```

```stdin
msp 0x20008000 0x20007F00
task t 0x20000FFC no
run t
enter A no 12
enter B yes 20
enter C no 4
exit
exit
exit
enter D no 0
exit
```

```expected
enter A: frame basic+pad on PSP at 0x20000FD8, msp 0x20007FF4
enter B: frame basic+pad on MSP at 0x20007FD0, msp 0x20007FBC
enter C: frame extended+pad on MSP at 0x20007F50, msp 0x20007F4C
enter D: frame basic+pad on PSP at 0x20000FD8, msp 0x20008000
max msp usage 180 bytes
t max psp usage 36 bytes
```

```stdin
msp 0x20000400 0x20000300
task main 0x20000800 yes
run main
enter I1 yes 100
enter I2 yes 4
enter I3 no 4
```

```expected hidden
enter I1: frame extended on PSP at 0x20000798, msp 0x2000039C
enter I2: frame extended+pad on MSP at 0x20000330, msp 0x2000032C
enter I3: frame extended+pad on MSP at 0x200002C0, msp 0x200002BC
MSP overflow in I3
```

```stdin
msp 0x10000000 0x0FFFFF00
task a 0x20000100 yes
task b 0x20000200 no
run b
enter X yes 4
enter Y no 0
exit
exit
run a
enter X yes 4
exit
run b
enter Z no 8
exit
```

```expected hidden
enter X: frame basic on PSP at 0x200001E0, msp 0x0FFFFFFC
enter Y: frame extended+pad on MSP at 0x0FFFFF90, msp 0x0FFFFF90
enter X: frame extended on PSP at 0x20000098, msp 0x0FFFFFFC
enter Z: frame basic on PSP at 0x200001E0, msp 0x0FFFFFF8
max msp usage 112 bytes
a max psp usage 104 bytes
b max psp usage 32 bytes
```
:::
