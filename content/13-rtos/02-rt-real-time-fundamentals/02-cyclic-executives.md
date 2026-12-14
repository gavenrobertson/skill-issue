---
title: Superloops and Cyclic Executives
summary: The superloop and foreground/background designs, their response-time problems, and the cyclic executive - a timer-driven static schedule of major and minor frames - with the frame-size constraints, frame overruns, and a tick-driven implementation.
---

## The superloop

The simplest embedded program is one infinite loop that calls everything in turn:

```cpp
int main() {
    init_hardware();
    for (;;) {
        read_sensors();      // 0.2 ms
        run_control();       // 0.5 ms
        update_display();    // 3 ms (sometimes 12 ms, when it redraws everything)
        handle_buttons();    // 0.1 ms
    }
}
```

It is easy to understand, needs no RTOS, and has no concurrency bugs, because nothing runs concurrently.
Its timing, however, is an accident: `run_control` runs once per loop iteration, so its period is the
**sum of all the other functions' execution times**, which varies from 3.8 ms to 12.8 ms in this example.
Adding a feature anywhere slows the control loop everywhere.

**Foreground/background** improves the response to events: interrupt handlers (the *foreground*) do the
urgent minimum (read the byte, timestamp the edge, set a flag) and the loop (the *background*) does the
rest when it gets to it. The worst-case latency of any background work is still a full loop iteration.

**A timed superloop** adds a timer: each iteration starts by waiting for the next tick, so the loop runs at a
fixed rate as long as one iteration fits in one tick. That's the first step toward a cyclic executive.

## The cyclic executive

A **cyclic executive** runs a schedule computed **offline**, as a table. Time is divided into **minor
frames** of length `f`, started by a periodic timer interrupt. A fixed number of minor frames form a
**major frame**, normally equal to the **hyperperiod** `H`, the least common multiple of all task periods;
after one major frame, the schedule repeats. Each minor frame runs a fixed list of jobs, to completion, one
after another:

```text
periods: A every 5 ms, B every 10 ms, C every 20 ms     f = 5 ms, H = 20 ms
frame 0 (0-5 ms):    A B C
frame 1 (5-10 ms):   A
frame 2 (10-15 ms):  A B
frame 3 (15-20 ms):  A
```

Cyclic executives fly. They were the standard design for avionics and are still used in safety-critical
systems, because they are completely deterministic: you can read the table and know what the CPU is doing
at any moment, and jobs never preempt each other, so they need no locks.

Here is a tick-driven executive. The tick is simulated: in firmware, `on_tick` would be the timer interrupt
handler and the loop body would wait for it with `__WFI()` (wait for interrupt).

```cpp run
#include <array>
#include <cstdio>
#include <span>

using Job = void (*)(long now);
void task_a(long now) { std::printf("  %2ld ms: A (sample sensors)\n", now); }
void task_b(long now) { std::printf("  %2ld ms: B (control law)\n", now); }
void task_c(long now) { std::printf("  %2ld ms: C (telemetry)\n", now); }

// The schedule table: one row of jobs per minor frame.
constexpr Job frame0[] = {task_a, task_b, task_c};
constexpr Job frame1[] = {task_a};
constexpr Job frame2[] = {task_a, task_b};
constexpr Job frame3[] = {task_a};
constexpr std::array<std::span<const Job>, 4> table = {frame0, frame1, frame2, frame3};

constexpr long kTickMs = 1, kMinorFrameTicks = 5;

int main() {
    long tick = 0;
    std::size_t frame = 0;
    for (int i = 0; i < 40; ++i) {     // 40 simulated 1 ms ticks = two major frames
        if (tick % kMinorFrameTicks == 0) {
            std::printf("minor frame %zu\n", frame);
            for (Job job : table[frame]) job(tick * kTickMs);
            frame = (frame + 1) % table.size();
        }
        ++tick;                        // on target: __WFI() until the timer interrupt
    }
}
```

```output
minor frame 0
   0 ms: A (sample sensors)
   0 ms: B (control law)
   0 ms: C (telemetry)
minor frame 1
   5 ms: A (sample sensors)
minor frame 2
  10 ms: A (sample sensors)
  10 ms: B (control law)
minor frame 3
  15 ms: A (sample sensors)
minor frame 0
  20 ms: A (sample sensors)
  20 ms: B (control law)
  20 ms: C (telemetry)
minor frame 1
  25 ms: A (sample sensors)
minor frame 2
  30 ms: A (sample sensors)
  30 ms: B (control law)
minor frame 3
  35 ms: A (sample sensors)
```

(The printed times are the frame start: in reality B runs after A finishes, within the same frame.)

## Choosing the frame size

The minor frame length `f` can't be arbitrary. The classic constraints (as presented in Jane Liu's
*Real-Time Systems*), for tasks with execution time `C_i`, period `T_i` and relative deadline `D_i`:

1. **Every job fits in a frame**: `f >= C_i` for every task, because jobs are not preempted and must not
   cross a frame boundary.
2. **Frames line up with the hyperperiod**: `f` divides at least one period `T_i` evenly (then the major
   frame is a whole number of minor frames).
3. **There is a whole frame between release and deadline**: `2f - gcd(f, T_i) <= D_i` for every task. A job
   can be released just after a frame starts; the executive only notices it at the next frame boundary,
   and that next frame must end by the deadline.

Larger frames mean fewer timer interrupts and less overhead; smaller frames mean better responsiveness. A
task with a large `C` that violates constraint 1 must be **split** by hand into pieces (`C1a`, `C1b`) that
run in different frames: one of the main costs of the approach.

## Overruns

The table assumes every job takes at most its WCET. If a job runs longer, the frame **overruns** into the
next one. The executive detects this at the timer interrupt (the previous frame's "done" flag is not set)
and must apply a policy decided in advance: abort the late job, skip the rest of that frame's work, or let
it continue and start the next frame late. Each has consequences that must be analyzed: aborting can leave
data half-updated; continuing pushes the problem onto innocent tasks.

## The limits of static schedules

A cyclic executive is brittle. Change one period and the hyperperiod, the frame size and the whole table
may change. Sporadic events (a button, a message) can only be polled in a frame, so their latency is up to a
frame and their worst case must be reserved in every frame. Tasks with periods like 7 ms and 11 ms give a
hyperperiod of 77 ms and an awkward table. These problems motivate **priority-driven preemptive
scheduling**, which an RTOS provides, and which the next lessons build.

:::quiz
Tasks have periods 4, 6 and 10 ms. What is the hyperperiod?

- [ ] 20 ms
- [x] 60 ms
- [ ] 240 ms
- [ ] 2 ms

The hyperperiod is lcm(4, 6, 10) = 60 ms. (The product, 240, is a common mistake.)
:::

:::quiz
In a superloop, `update_display()` grows from 3 ms to 8 ms. What happens to the control function called in
the same loop?

- [ ] Nothing, it runs at the same rate
- [x] Its period grows by 5 ms, because it runs once per iteration
- [ ] It runs more often to compensate
- [ ] The display update is preempted

In a superloop, every function's period is the duration of one whole iteration. That coupling is the
fundamental problem with the design.
:::

:::exercise Hyperperiod {easy}
Compute the basic parameters of a cyclic schedule.

**Input:** one task per line: `NAME C T` (execution time and period, positive integers).

**Output:**

```text
hyperperiod H
NAME: J jobs, BUSY time
...
busy B of H (P%)
```

where `H` is the least common multiple of the periods, each task releases `J = H / T` jobs per hyperperiod
needing `J * C` time in total, `B` is the sum over all tasks, and `P = B * 100 / H` rounded down. Use 64-bit
integers.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string name;
    long c, t;
    while (std::cin >> name >> c >> t) {
    }
}
```

```cpp solution
#include <iostream>
#include <numeric>
#include <string>
#include <vector>

struct Task {
    std::string name;
    long long c, t;
};

int main() {
    std::vector<Task> tasks;
    std::string name;
    long long c, t;
    while (std::cin >> name >> c >> t) tasks.push_back({name, c, t});
    long long h = 1;
    for (const Task& task : tasks) h = std::lcm(h, task.t);
    std::cout << "hyperperiod " << h << '\n';
    long long busy = 0;
    for (const Task& task : tasks) {
        long long jobs = h / task.t;
        busy += jobs * task.c;
        std::cout << task.name << ": " << jobs << " jobs, " << jobs * task.c << " time\n";
    }
    std::cout << "busy " << busy << " of " << h << " (" << busy * 100 / h << "%)\n";
}
```

```hint
`std::lcm` (from `<numeric>`, C++17) computes the least common multiple of two numbers; fold it over all
periods starting from 1.
```

```stdin
sample 1 5
control 2 10
telemetry 3 20
```

```expected
hyperperiod 20
sample: 4 jobs, 4 time
control: 2 jobs, 4 time
telemetry: 1 jobs, 3 time
busy 11 of 20 (55%)
```

```stdin
a 1 7
b 2 11
c 1 13
```

```expected
hyperperiod 1001
a: 143 jobs, 143 time
b: 91 jobs, 182 time
c: 77 jobs, 77 time
busy 402 of 1001 (40%)
```

```stdin
only 4 4
```

```expected hidden
hyperperiod 4
only: 1 jobs, 4 time
busy 4 of 4 (100%)
```

```checks
must \blcm\b|%|gcd :: Compute the least common multiple of the periods.
```
:::

:::exercise Frame size selection {medium}
Find the valid minor frame sizes for a cyclic executive.

**Input:** one task per line: `NAME C T D` (positive integers, `D <= T`).

**Candidates:** every positive integer `f` that divides at least one period `T_i` (constraint 2),
ascending. For each candidate, check the other two constraints:

1. `f >= C_i` for every task: otherwise print `f=F: too small for NAME` naming the first task (in input
   order) that fails.
2. `2f - gcd(f, T_i) <= D_i` for every task: otherwise print `f=F: misses deadline of NAME` (first failing
   task in input order).

Check constraint 1 first. If both hold, print `f=F: ok`. Finally print `best F` with the **largest** valid
frame size, or `no valid frame size`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string name;
    long c, t, d;
    while (std::cin >> name >> c >> t >> d) {
    }
    std::cout << "no valid frame size\n";
}
```

```cpp solution
#include <iostream>
#include <numeric>
#include <set>
#include <string>
#include <vector>

struct Task {
    std::string name;
    long c, t, d;
};

int main() {
    std::vector<Task> tasks;
    std::string name;
    long c, t, d;
    while (std::cin >> name >> c >> t >> d) tasks.push_back({name, c, t, d});
    std::set<long> candidates;
    for (const Task& task : tasks)
        for (long f = 1; f <= task.t; ++f)
            if (task.t % f == 0) candidates.insert(f);
    long best = 0;
    for (long f : candidates) {
        std::cout << "f=" << f << ": ";
        const Task* bad = nullptr;
        for (const Task& task : tasks)
            if (f < task.c) { bad = &task; break; }
        if (bad) { std::cout << "too small for " << bad->name << '\n'; continue; }
        for (const Task& task : tasks)
            if (2 * f - std::gcd(f, task.t) > task.d) { bad = &task; break; }
        if (bad) { std::cout << "misses deadline of " << bad->name << '\n'; continue; }
        std::cout << "ok\n";
        best = f;
    }
    if (best) std::cout << "best " << best << '\n';
    else std::cout << "no valid frame size\n";
}
```

```hint
Collect the candidates in a `std::set<long>` so they come out sorted and without duplicates.
```

```stdin
t1 1 4 4
t2 2 5 5
t3 2 20 20
```

```expected
f=1: too small for t2
f=2: ok
f=4: misses deadline of t2
f=5: misses deadline of t1
f=10: misses deadline of t1
f=20: misses deadline of t1
best 2
```

```stdin
a 1 15 14
b 2 20 20
c 3 22 22
```

```expected
f=1: too small for b
f=2: too small for c
f=3: ok
f=4: ok
f=5: ok
f=10: misses deadline of a
f=11: misses deadline of a
f=15: misses deadline of a
f=20: misses deadline of a
f=22: misses deadline of a
best 5
```

```stdin
big 5 8 8
small 1 4 4
```

```expected hidden
f=1: too small for big
f=2: too small for big
f=4: too small for big
f=8: misses deadline of small
no valid frame size
```
:::

:::exercise Cyclic executive with overruns {hard}
Simulate a cyclic executive whose jobs sometimes run longer than planned, under two overrun policies.

**Input:**

- `frame F count N policy P`: minor frame length `F`, `N` minor frames per major frame, policy `abort` or
  `continue`.
- `slot K JOB...`: the jobs of minor frame `K` (0-based), in execution order. Frames without a `slot` line
  are empty.
- `exec JOB T1 T2 ...`: the execution times of successive invocations of `JOB` (invocation 1 takes `T1`,
  and so on; after the last value, the list repeats from `T1`).
- `run M`: simulate `M` major frames, starting at time 0. This is the last line.

**Rules:** minor frame `k` (counting across major frames) has nominal start `k * F` and runs the jobs of slot
`k % N` one after another.

- **`abort`:** the frame starts at its nominal time. Jobs run in order; if a job would still be running at
  the next frame boundary, it is aborted there (it has used its invocation) and the frame's remaining jobs
  are skipped (they do *not* use an invocation).
- **`continue`:** the frame starts at `max(nominal start, end of the previous frame)` and all of its jobs run
  to completion.

**Output:** one line per minor frame: `frame k @S: ` then each job that ran as `JOB[start-end]`
space-separated, using `JOB[start-ABORT]` for an aborted job (`start` is when it began). Then, in this
order and only when applicable: ` skipped JOB,JOB` (abort policy), ` late L` (continue policy, `L = S -
nominal start > 0`), and ` idle I` (time left in the frame before the next boundary, if positive, where the
frame ends at its last job's end). A frame with no jobs prints only these suffixes, under the same rules
(for example `frame 1 @5: idle 5`).

At the end print `aborted A, skipped S, max lateness L`.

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
#include <map>
#include <sstream>
#include <string>
#include <vector>

int main() {
    long frameLen = 1, count = 1, majors = 0;
    std::string policy = "abort";
    std::map<long, std::vector<std::string>> slots;
    std::map<std::string, std::vector<long>> exec;
    std::map<std::string, std::size_t> invocations;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, w;
        if (!(in >> kind)) continue;
        if (kind == "frame") in >> frameLen >> w >> count >> w >> policy;
        else if (kind == "slot") {
            long k;
            in >> k;
            for (std::string job; in >> job;) slots[k].push_back(job);
        } else if (kind == "exec") {
            std::string job;
            in >> job;
            for (long t; in >> t;) exec[job].push_back(t);
        } else if (kind == "run") in >> majors;
    }
    auto nextTime = [&](const std::string& job) {
        const std::vector<long>& times = exec[job];
        long t = times[invocations[job] % times.size()];
        ++invocations[job];
        return t;
    };
    long aborted = 0, skipped = 0, maxLate = 0, prevEnd = 0;
    for (long k = 0; k < majors * count; ++k) {
        long nominal = k * frameLen, boundary = nominal + frameLen;
        long start = policy == "continue" ? std::max(nominal, prevEnd) : nominal;
        long now = start;
        std::cout << "frame " << k << " @" << start << ":";
        std::vector<std::string> skippedJobs;
        bool stop = false;
        for (const std::string& job : slots[k % count]) {
            if (stop) { skippedJobs.push_back(job); continue; }
            long t = nextTime(job);
            if (policy == "abort" && now + t > boundary) {
                std::cout << ' ' << job << '[' << now << "-ABORT]";
                ++aborted;
                now = boundary;
                stop = true;
                continue;
            }
            std::cout << ' ' << job << '[' << now << '-' << now + t << ']';
            now += t;
        }
        if (!skippedJobs.empty()) {
            std::cout << " skipped ";
            for (std::size_t i = 0; i < skippedJobs.size(); ++i) std::cout << (i ? "," : "") << skippedJobs[i];
            skipped += static_cast<long>(skippedJobs.size());
        }
        if (start > nominal) {
            std::cout << " late " << start - nominal;
            maxLate = std::max(maxLate, start - nominal);
        }
        if (boundary > now) std::cout << " idle " << boundary - now;
        std::cout << '\n';
        prevEnd = now;
    }
    std::cout << "aborted " << aborted << ", skipped " << skipped << ", max lateness " << maxLate << '\n';
}
```

```hint
Keep an invocation counter per job and pick its execution time with `times[counter % times.size()]`.
Skipped jobs don't advance their counter.
```

```hint
In `continue` mode the only state that crosses frames is the time the previous frame ended.
```

```stdin
frame 5 count 4 policy abort
slot 0 A B C
slot 1 A
slot 2 A B
slot 3 A
exec A 1
exec B 2 2 4
exec C 1 3
run 2
```

```expected
frame 0 @0: A[0-1] B[1-3] C[3-4] idle 1
frame 1 @5: A[5-6] idle 4
frame 2 @10: A[10-11] B[11-13] idle 2
frame 3 @15: A[15-16] idle 4
frame 4 @20: A[20-21] B[21-25] C[25-ABORT]
frame 5 @25: A[25-26] idle 4
frame 6 @30: A[30-31] B[31-33] idle 2
frame 7 @35: A[35-36] idle 4
aborted 1, skipped 0, max lateness 0
```

```stdin
frame 5 count 4 policy continue
slot 0 A B C
slot 1 A
slot 2 A B
slot 3 A
exec A 1
exec B 2 2 4
exec C 1 3
run 2
```

```expected
frame 0 @0: A[0-1] B[1-3] C[3-4] idle 1
frame 1 @5: A[5-6] idle 4
frame 2 @10: A[10-11] B[11-13] idle 2
frame 3 @15: A[15-16] idle 4
frame 4 @20: A[20-21] B[21-25] C[25-28]
frame 5 @28: A[28-29] late 3 idle 1
frame 6 @30: A[30-31] B[31-33] idle 2
frame 7 @35: A[35-36] idle 4
aborted 0, skipped 0, max lateness 3
```

```stdin
frame 10 count 2 policy continue
slot 0 X
exec X 25 4
run 3
```

```expected hidden
frame 0 @0: X[0-25]
frame 1 @25: late 15
frame 2 @25: X[25-29] late 5 idle 1
frame 3 @30: idle 10
frame 4 @40: X[40-65]
frame 5 @65: late 15
aborted 0, skipped 0, max lateness 15
```

```stdin
frame 4 count 3 policy abort
slot 0 P Q
slot 2 R
exec P 3 5
exec Q 2
exec R 4 1
run 2
```

```expected hidden
frame 0 @0: P[0-3] Q[3-ABORT]
frame 1 @4: idle 4
frame 2 @8: R[8-12]
frame 3 @12: P[12-ABORT] skipped Q
frame 4 @16: idle 4
frame 5 @20: R[20-21] idle 3
aborted 2, skipped 1, max lateness 0
```
:::
