---
title: "Design, Debugging and Mock Interviews: Challenges"
summary: Four hard problems that turn debugging and design knowledge into code - a Cortex-M HardFault report generator, a fixed-priority scheduler simulator that finds deadline misses, a worst-case stack analyzer that knows interrupts use the main stack, and a watchdog supervisor - plus two predict-the-output traps about tick wraparound and packed structs.
---

The last set of problems. Each one is a tool an embedded team actually builds or uses, and each one
checks that you know the system-level facts behind it (exception frames, preemption, stack usage,
watchdog strategy), not just the code.

**Budget: 30-35 minutes per problem.** Before coding, write down the facts the problem depends on and
the edge cases; that's what an interviewer would ask you to talk through.

:::exercise HardFault report {hard}
Write the analysis part of a HardFault handler that runs on the host from a captured register dump.

**Input:** one or more dumps, each ending with a line `end`. Inside a dump, lines are
`CFSR X`, `HFSR X`, `MMFAR X`, `BFAR X`, `MSP X`, `PSP X`, `EXC_RETURN X` (hex, no `0x`, each exactly
once) and any number of `mem ADDR W0 W1 ...` lines giving consecutive 32-bit words of memory starting at
`ADDR` (hex, word-aligned).

**Output** for dump `K` (1-based):

1. `dump K`
2. If `EXC_RETURN` is not one of `FFFFFFF1`, `FFFFFFF9`, `FFFFFFFD`, `FFFFFFE1`, `FFFFFFE9`,
   `FFFFFFED`: print `invalid EXC_RETURN` and skip to step 4. Otherwise print
   `stack: SP MODE, FRAME frame` where `SP` is `PSP` if bit 2 is set else `MSP`, `MODE` is `thread` if
   bit 3 is set else `handler`, and `FRAME` is `basic` if bit 4 is set else `extended` (FPU state
   stacked).
3. The stacked frame starts at the selected stack pointer: `R0, R1, R2, R3, R12, LR, PC, xPSR` are the 8
   words at offsets 0, 4, ..., 28. If all 8 words are present in the `mem` lines, print
   `pc=0xXXXXXXXX lr=0xXXXXXXXX xpsr=0xXXXXXXXX`; otherwise `frame unreadable`.
4. `faults:` followed by the names of the set bits, in this order, separated by spaces, or ` none`:
   `CFSR` bits 0 `IACCVIOL`, 1 `DACCVIOL`, 3 `MUNSTKERR`, 4 `MSTKERR`, 5 `MLSPERR`, 8 `IBUSERR`,
   9 `PRECISERR`, 10 `IMPRECISERR`, 11 `UNSTKERR`, 12 `STKERR`, 13 `LSPERR`, 16 `UNDEFINSTR`,
   17 `INVSTATE`, 18 `INVPC`, 19 `NOCP`, 20 `STKOF`, 24 `UNALIGNED`, 25 `DIVBYZERO`; then `HFSR` bits 1
   `VECTTBL`, 30 `FORCED`, 31 `DEBUGEVT`.
5. If `CFSR` bit 7 (`MMARVALID`) is set: `mmfar=0xXXXXXXXX`. If bit 15 (`BFARVALID`) is set:
   `bfar=0xXXXXXXXX`.

Hex output is uppercase with 8 digits.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string key;
    int k = 0;
    while (std::cin >> key) {
        if (key == "end") std::cout << "dump " << ++k << "\nfaults: none\n";
        else std::cin.ignore(1 << 20, '\n');
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <map>
#include <sstream>
#include <string>

std::string hex8(std::uint32_t v) {
    char b[11];
    std::snprintf(b, sizeof b, "0x%08X", static_cast<unsigned>(v));
    return b;
}

struct Dump {
    std::map<std::string, std::uint32_t> reg;
    std::map<std::uint32_t, std::uint32_t> mem;   // word address -> value
};

void report(int k, const Dump& d) {
    std::cout << "dump " << k << '\n';
    auto r = [&](const char* n) { return d.reg.at(n); };
    std::uint32_t exc = r("EXC_RETURN");
    const std::uint32_t valid[] = {0xFFFFFFF1, 0xFFFFFFF9, 0xFFFFFFFD, 0xFFFFFFE1, 0xFFFFFFE9, 0xFFFFFFED};
    bool ok = false;
    for (auto v : valid) ok = ok || v == exc;
    if (!ok) {
        std::cout << "invalid EXC_RETURN\n";
    } else {
        bool psp = exc & (1u << 2), thread = exc & (1u << 3), basic = exc & (1u << 4);
        std::cout << "stack: " << (psp ? "PSP" : "MSP") << ' ' << (thread ? "thread" : "handler") << ", "
                  << (basic ? "basic" : "extended") << " frame\n";
        std::uint32_t sp = psp ? r("PSP") : r("MSP");
        std::uint32_t frame[8];
        bool readable = true;
        for (std::uint32_t i = 0; i < 8; ++i) {
            auto it = d.mem.find(sp + 4 * i);
            if (it == d.mem.end()) { readable = false; break; }
            frame[i] = it->second;
        }
        if (readable)
            std::cout << "pc=" << hex8(frame[6]) << " lr=" << hex8(frame[5]) << " xpsr=" << hex8(frame[7]) << '\n';
        else
            std::cout << "frame unreadable\n";
    }
    struct Bit { int bit; const char* name; };
    const Bit cfsrBits[] = {{0, "IACCVIOL"}, {1, "DACCVIOL"}, {3, "MUNSTKERR"}, {4, "MSTKERR"}, {5, "MLSPERR"},
                            {8, "IBUSERR"}, {9, "PRECISERR"}, {10, "IMPRECISERR"}, {11, "UNSTKERR"},
                            {12, "STKERR"}, {13, "LSPERR"}, {16, "UNDEFINSTR"}, {17, "INVSTATE"},
                            {18, "INVPC"}, {19, "NOCP"}, {20, "STKOF"}, {24, "UNALIGNED"}, {25, "DIVBYZERO"}};
    const Bit hfsrBits[] = {{1, "VECTTBL"}, {30, "FORCED"}, {31, "DEBUGEVT"}};
    std::uint32_t cfsr = r("CFSR"), hfsr = r("HFSR");
    std::cout << "faults:";
    bool any = false;
    for (auto b : cfsrBits)
        if (cfsr >> b.bit & 1u) { std::cout << ' ' << b.name; any = true; }
    for (auto b : hfsrBits)
        if (hfsr >> b.bit & 1u) { std::cout << ' ' << b.name; any = true; }
    std::cout << (any ? "" : " none") << '\n';
    if (cfsr & (1u << 7)) std::cout << "mmfar=" << hex8(r("MMFAR")) << '\n';
    if (cfsr & (1u << 15)) std::cout << "bfar=" << hex8(r("BFAR")) << '\n';
}

int main() {
    Dump d;
    int k = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string key;
        if (!(in >> key)) continue;
        if (key == "end") {
            report(++k, d);
            d = Dump{};
        } else if (key == "mem") {
            std::uint32_t addr, w;
            in >> std::hex >> addr;
            while (in >> w) {
                d.mem[addr] = w;
                addr += 4;
            }
        } else {
            std::uint32_t v;
            in >> std::hex >> v;
            d.reg[key] = v;
        }
    }
}
```

```hint
`EXC_RETURN` bit 2: 1 = process stack (PSP). Bit 3: 1 = return to thread mode. Bit 4: 0 = the frame
includes FPU state (extended frame). The basic frame is `R0 R1 R2 R3 R12 LR PC xPSR`, so the stacked
PC is the 7th word (offset 24).
```

```hint
Store memory as a map from word address to value; the frame is readable only if all 8 addresses
`sp, sp + 4, ..., sp + 28` are present.
```

```stdin
CFSR 00000082
HFSR 40000000
MMFAR 00000000
BFAR 00000000
MSP 20007F00
PSP 20001000
EXC_RETURN FFFFFFFD
mem 20001000 00000001 00000002 00000003 00000004 0000000C 08001235 08001A40 61000000
end
CFSR 02000000
HFSR 40000000
MMFAR 00000000
BFAR 00000000
MSP 20007FE0
PSP 20001000
EXC_RETURN FFFFFFF9
mem 20007FE0 0000000A 00000000 00000000 00000000 00000000 08000301 08000420 21000000
end
```

```expected
dump 1
stack: PSP thread, basic frame
pc=0x08001A40 lr=0x08001235 xpsr=0x61000000
faults: DACCVIOL FORCED
mmfar=0x00000000
dump 2
stack: MSP thread, basic frame
pc=0x08000420 lr=0x08000301 xpsr=0x21000000
faults: DIVBYZERO FORCED
```

```stdin
CFSR 00008200
HFSR 00000000
MMFAR 00000000
BFAR 40021018
MSP 20007F00
PSP 20002000
EXC_RETURN FFFFFFED
mem 20002000 1 2 3 4 5 08004001 08004010
end
CFSR 00000000
HFSR 00000002
MMFAR 00000000
BFAR 00000000
MSP 20008000
PSP 00000000
EXC_RETURN FFFFFFF1
mem 20008000 0 0 0 0 0 FFFFFFFF 00000000 01000003
end
CFSR 00010000
HFSR 40000000
MMFAR 00000000
BFAR 00000000
MSP 20008000
PSP 20001000
EXC_RETURN 08001234
end
```

```expected hidden
dump 1
stack: PSP thread, extended frame
frame unreadable
faults: PRECISERR
bfar=0x40021018
dump 2
stack: MSP handler, basic frame
pc=0x00000000 lr=0xFFFFFFFF xpsr=0x01000003
faults: VECTTBL
dump 3
invalid EXC_RETURN
faults: UNDEFINSTR FORCED
```

```stdin
CFSR 0303FFBB
HFSR C0000002
MMFAR E000ED00
BFAR 00000004
MSP 20000010
PSP 20000000
EXC_RETURN FFFFFFE1
mem 20000000 A B C D E F 10 11
mem 20000020 1 2 3 4 5 6
mem 20000010 21 22 23 24
end
```

```expected hidden
dump 1
stack: MSP handler, extended frame
pc=0x00000003 lr=0x00000002 xpsr=0x00000004
faults: IACCVIOL DACCVIOL MUNSTKERR MSTKERR MLSPERR IBUSERR PRECISERR IMPRECISERR UNSTKERR STKERR LSPERR UNDEFINSTR INVSTATE UNALIGNED DIVBYZERO VECTTBL FORCED DEBUGEVT
mmfar=0xE000ED00
bfar=0x00000004
```
:::

:::exercise Fixed-priority scheduler simulator {hard}
Simulate a preemptive fixed-priority scheduler tick by tick to find deadline misses that a quick
utilization check might miss (or confirm).

**Input:** `n L`, then `n` lines `NAME C T PRIO`: each task releases a job at `t = 0, T, 2T, ...`; each
job needs `C` ticks of CPU and must finish by its next release (deadline `release + T`). A higher `PRIO`
number is more urgent; equal priorities favor the task listed first. Simulate ticks `t = 0 .. L-1`.

At each time `t`, in this order:

1. For every task (in input order) whose unfinished job has its deadline at `t`: print `t=T NAME miss`
   and drop that job.
2. Release new jobs for tasks with `t % T == 0`.
3. Run the highest-priority task with an unfinished job for one tick (that tick covers `[t, t+1)`); a job
   finishes when it has received `C` ticks, and its response time is `t + 1 - release`. If nothing is
   ready, the CPU is idle for that tick.

Jobs still unfinished at time `L` are not reported. After the simulation print, per task in input order,
`NAME worst=R` (the maximum response time of its completed jobs, or `NAME worst=-` if none completed),
then `idle=I` (idle ticks).

Constraints: `n <= 8`, `L <= 10^6`, `C <= T`, at most 200 misses in a test.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int n;
    long L;
    std::cin >> n >> L;
    // TODO
    std::cout << "idle=" << L << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

struct Task {
    std::string name;
    long c, t;
    int prio;
    bool active = false;   // has an unfinished job
    long release = 0, done = 0, worst = -1;
};

int main() {
    int n;
    long L;
    std::cin >> n >> L;
    std::vector<Task> tasks(static_cast<std::size_t>(n));
    for (auto& t : tasks) std::cin >> t.name >> t.c >> t.t >> t.prio;
    long idle = 0;
    for (long now = 0; now < L; ++now) {
        for (auto& t : tasks)
            if (t.active && t.release + t.t == now) {
                std::cout << "t=" << now << ' ' << t.name << " miss\n";
                t.active = false;
            }
        for (auto& t : tasks)
            if (now % t.t == 0) {
                t.active = true;
                t.release = now;
                t.done = 0;
            }
        Task* run = nullptr;
        for (auto& t : tasks)
            if (t.active && (!run || t.prio > run->prio)) run = &t;   // strict >: earlier wins ties
        if (!run) {
            ++idle;
            continue;
        }
        if (++run->done == run->c) {
            run->active = false;
            long resp = now + 1 - run->release;
            if (resp > run->worst) run->worst = resp;
        }
    }
    for (auto& t : tasks) {
        std::cout << t.name << " worst=";
        if (t.worst < 0) std::cout << '-';
        else std::cout << t.worst;
        std::cout << '\n';
    }
    std::cout << "idle=" << idle << '\n';
}
```

```hint
Per task, keep: is a job active, its release time, ticks done, worst response. Each tick, pick the
active task with the highest priority (strictly greater, so earlier tasks win ties).
```

```hint
Check deadlines **before** releasing the next job: a job whose deadline is `t` is a miss even though a
new job of the same task is released at `t`.
```

```stdin
2 20
ctrl 2 5 2
log 4 10 1
```

```expected
ctrl worst=2
log worst=8
idle=4
```

```stdin
2 20
log 4 10 2
ctrl 2 5 1
```

```expected hidden
t=5 ctrl miss
t=15 ctrl miss
log worst=4
ctrl worst=2
idle=6
```

```stdin
3 24
a 1 4 3
b 2 6 2
c 3 12 1
```

```expected hidden
a worst=1
b worst=3
c worst=10
idle=4
```

```stdin
3 1000000
x 3 5 5
y 2 100 1
z 1 7 4
```

```expected hidden
x worst=3
y worst=10
z worst=4
idle=237142
```
:::

:::exercise Worst-case stack analyzer {hard}
Estimate stack needs from a call graph, the way `-fstack-usage` output plus a call graph is used to size
RTOS stacks. Facts this models (Cortex-M with an RTOS): **tasks run on the process stack (PSP)**; when an
interrupt arrives, the hardware pushes a **32-byte exception frame** onto the stack in use (the task's),
and the **interrupt handler then runs on the main stack (MSP)**. Interrupts of different priorities can
nest, each pushing its frame onto the MSP.

**Input** lines:

- `fn NAME FRAME`: function `NAME` uses `FRAME` bytes of stack itself
- `call A B`: `A` may call `B` (each function is declared with `fn` before it appears in a `call`)
- `task NAME ENTRY SIZE`: a task whose entry function is `ENTRY` and whose stack is `SIZE` bytes
- `isr NAME ENTRY PRIO`: an interrupt handler with an entry function and a priority level

The **depth** of a function is its frame plus the maximum depth of the functions it may call (0 if none).
If a cycle is reachable from a function, its depth is unbounded.

**Output**, in input order of the tasks:

- `TASK unbounded (recursion)` if the entry's depth is unbounded; otherwise `TASK worst=W size=S ok`
  or `TASK worst=W size=S OVERFLOW` where `W = depth(entry) + 32` (room for one exception frame).

Then one line for the main stack: interrupts at the same priority can't nest, so the worst case is the sum,
over each distinct priority level, of `32 + the largest depth among that level's handlers`. Print
`msp worst=W`, or `msp unbounded (recursion)` if any handler's depth is unbounded, or `msp worst=0` if
there are no interrupts.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
        // TODO
        std::cin.ignore(1 << 20, '\n');
    }
    std::cout << "msp worst=0\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Graph {
    std::map<std::string, long> frame;
    std::map<std::string, std::vector<std::string>> calls;
    std::map<std::string, long> memo;   // computed depths; -1 = unbounded
    std::map<std::string, int> state;   // 0 unvisited, 1 on the DFS path, 2 done

    long depth(const std::string& f) {
        if (state[f] == 2) return memo[f];
        if (state[f] == 1) return -1;   // back edge: a cycle
        state[f] = 1;
        long best = 0;
        bool unbounded = false;
        for (const auto& g : calls[f]) {
            long d = depth(g);
            if (d < 0) unbounded = true;
            else best = std::max(best, d);
        }
        state[f] = 2;
        memo[f] = unbounded ? -1 : frame[f] + best;
        return memo[f];
    }
};

int main() {
    Graph g;
    struct Task { std::string name, entry; long size; };
    std::vector<Task> tasks;
    std::map<int, std::vector<std::string>> isrByPrio;
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "fn") {
            std::string n;
            long f;
            std::cin >> n >> f;
            g.frame[n] = f;
            g.calls[n];
        } else if (kind == "call") {
            std::string a, b;
            std::cin >> a >> b;
            g.calls[a].push_back(b);
        } else if (kind == "task") {
            Task t;
            std::cin >> t.name >> t.entry >> t.size;
            tasks.push_back(t);
        } else if (kind == "isr") {
            std::string n, e;
            int p;
            std::cin >> n >> e >> p;
            isrByPrio[p].push_back(e);
        }
    }
    for (const auto& t : tasks) {
        long d = g.depth(t.entry);
        if (d < 0) {
            std::cout << t.name << " unbounded (recursion)\n";
            continue;
        }
        long w = d + 32;
        std::cout << t.name << " worst=" << w << " size=" << t.size << (w <= t.size ? " ok" : " OVERFLOW") << '\n';
    }
    long msp = 0;
    bool unbounded = false;
    for (const auto& [prio, entries] : isrByPrio) {
        long level = 0;
        for (const auto& e : entries) {
            long d = g.depth(e);
            if (d < 0) unbounded = true;
            else level = std::max(level, d);
        }
        msp += 32 + level;
    }
    if (unbounded) std::cout << "msp unbounded (recursion)\n";
    else std::cout << "msp worst=" << msp << '\n';
}
```

```hint
Depth-first search with three states per function (unvisited, on the current path, finished). Reaching
a function that is on the current path means a cycle. Memoize finished results: the graph is small, but
shared callees are common.
```

```hint
A cycle that is reachable from a function makes that function unbounded even if the cycle isn't on the
"deepest" path: recursion depth isn't known statically.
```

```stdin
fn main_loop 64
fn parse 128
fn crc 16
fn log 200
fn uart_isr 24
fn ring_push 8
call main_loop parse
call main_loop log
call parse crc
call uart_isr ring_push
task comms main_loop 512
task logger log 200
isr uart uart_isr 2
```

```expected
comms worst=296 size=512 ok
logger worst=232 size=200 OVERFLOW
msp worst=64
```

```stdin
fn a 10
fn b 20
fn c 30
fn d 5
call a b
call b c
call c b
call d a
fn e 100
task t1 a 1000
task t2 e 132
task t3 e 131
isr i1 e 1
isr i2 d 1
isr i3 e 3
```

```expected hidden
t1 unbounded (recursion)
t2 worst=132 size=132 ok
t3 worst=132 size=131 OVERFLOW
msp unbounded (recursion)
```

```stdin
fn x 1
fn y 2
call x y
call x y
task only x 35
isr i0 x 0
isr i5 y 5
isr i5b x 5
```

```expected hidden
only worst=35 size=35 ok
msp worst=70
```

```stdin
fn idle 40
task idle_task idle 64
```

```expected hidden
idle_task worst=72 size=64 OVERFLOW
msp worst=0
```
:::

:::exercise Watchdog supervisor {hard}
Hardware watchdogs should be kicked only when the **whole system** is healthy. A supervisor runs every
`P` ms and kicks the hardware watchdog only if every task has checked in within its own allowed interval.

**Input:** `W P` (hardware watchdog timeout and supervisor period, ms), then `n`, then `n` lines
`TASK INTERVAL`, then events `TIME checkin TASK` and a final `TIME end`, sorted by time
(`TIME <= 10^6`).

**Simulation** (time in ms, starting at 0; at time 0 every task counts as checked in and the watchdog as
kicked). For each `t` from 0 to the end time, in this order:

1. Apply the check-ins at time `t` (each sets that task's last check-in to `t`).
2. If `t > 0` and `t` is a multiple of `P`, the supervisor runs: every task with
   `t - lastCheckin > INTERVAL` is late; print `t=T late TASK` for each late task in input order. If no
   task is late, kick the watchdog (`lastKick = t`).
3. If `t - lastKick >= W`, the watchdog resets the device: print `t=T reset`, then set every task's last
   check-in and `lastKick` to `t` (the device restarts; later events in the input still apply).

Process time up to and including the `end` time, then print `resets=K`.

```cpp starter
#include <iostream>

int main() {
    long w, p;
    int n;
    std::cin >> w >> p >> n;
    std::cout << "resets=0\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

struct Ev {
    long t;
    std::string kind, task;
};

int main() {
    long w, p;
    int n;
    std::cin >> w >> p >> n;
    std::vector<std::string> names(static_cast<std::size_t>(n));
    std::vector<long> interval(static_cast<std::size_t>(n)), last(static_cast<std::size_t>(n), 0);
    for (int i = 0; i < n; ++i) std::cin >> names[i] >> interval[i];
    std::vector<Ev> evs;
    long endT = 0;
    Ev e;
    while (std::cin >> e.t >> e.kind) {
        if (e.kind == "checkin") std::cin >> e.task;
        else endT = e.t;
        evs.push_back(e);
    }
    long lastKick = 0;
    int resets = 0;
    std::size_t next = 0;
    for (long t = 0; t <= endT; ++t) {
        for (; next < evs.size() && evs[next].t == t; ++next) {
            if (evs[next].kind != "checkin") continue;
            for (int i = 0; i < n; ++i)
                if (names[i] == evs[next].task) last[i] = t;
        }
        if (t > 0 && t % p == 0) {
            bool healthy = true;
            for (int i = 0; i < n; ++i)
                if (t - last[i] > interval[i]) {
                    std::cout << "t=" << t << " late " << names[i] << '\n';
                    healthy = false;
                }
            if (healthy) lastKick = t;
        }
        if (t - lastKick >= w) {
            std::cout << "t=" << t << " reset\n";
            ++resets;
            lastKick = t;
            for (auto& l : last) l = t;
        }
    }
    std::cout << "resets=" << resets << '\n';
}
```

```hint
Step through every millisecond; the bounds are small. Keep `last[i]` per task and one `lastKick`.
```

```hint
After a reset everything restarts "healthy" at that time, so a task that stays silent will be late again
`INTERVAL` ms later and cause another reset `W` ms after the last kick.
```

```stdin
100 20
2
comms 50
sensor 30
10 checkin sensor
30 checkin sensor
45 checkin comms
50 checkin sensor
80 checkin sensor
95 checkin comms
110 checkin sensor
300 end
```

```expected
t=160 late comms
t=160 late sensor
t=180 late comms
t=180 late sensor
t=200 late comms
t=200 late sensor
t=220 late comms
t=220 late sensor
t=240 late comms
t=240 late sensor
t=240 reset
t=280 late sensor
t=300 late comms
t=300 late sensor
resets=1
```

```stdin
50 10
1
main 15
5 checkin main
15 checkin main
25 checkin main
100 end
```

```expected hidden
t=50 late main
t=60 late main
t=70 late main
t=80 late main
t=90 late main
t=90 reset
resets=1
```

```stdin
30 10
2
fast 10
slow 100
0 checkin fast
10 checkin fast
20 checkin fast
30 checkin fast
40 checkin fast
50 checkin fast
60 checkin fast
70 checkin fast
80 checkin fast
90 checkin fast
100 checkin fast
110 checkin fast
110 checkin slow
120 end
```

```expected hidden
resets=0
```

```stdin
10 20
1
t 5
40 end
```

```expected hidden
t=10 reset
t=20 late t
t=20 reset
t=30 reset
t=40 late t
t=40 reset
resets=4
```
:::

## Predict the output

:::quiz
A timeout started at `start` should expire 100 ticks later. What does this print?

```cpp
std::uint32_t start = 0xFFFFFFF0u, now = 0xFFFFFFF8u;
std::uint32_t deadline = start + 100u;
std::cout << (now - start) << ' ' << (now >= deadline) << ' '
          << (static_cast<std::int32_t>(now - deadline) >= 0) << '\n';
```

- [ ] `8 0 0`
- [x] `8 1 0`
- [ ] `8 1 1`
- [ ] `4294967288 0 0`

Only 8 ticks have elapsed, but `deadline` wrapped to `0x54`, so the naive `now >= deadline` says the
timeout already expired: a spurious timeout once every 2^32 ticks (49.7 days at 1 kHz). The elapsed-time
form and the signed-difference form are both correct.
:::

:::quiz
What does this print (x86-64 or ARM GCC)?

```cpp
struct __attribute__((packed)) P { std::uint8_t a; std::uint32_t b; };
struct Q { P p; std::uint8_t c; };
struct R { std::uint8_t a; std::uint32_t b; };
std::cout << sizeof(P) << ' ' << sizeof(Q) << ' ' << sizeof(R) << '\n';
```

- [ ] `5 8 8`
- [x] `5 6 8`
- [ ] `8 12 8`
- [ ] `5 5 8`

`P` has no padding and alignment 1, so it can sit at any address inside `Q` and needs no padding before
`c`: 5 + 1 = 6. `R` is normally aligned: 1 + 3 padding + 4. The `uint32_t` inside a `P` stored in an array
of `Q` lands on odd addresses: fine through the member access, a fault on Cortex-M0 through a plain
`uint32_t*`.
:::
