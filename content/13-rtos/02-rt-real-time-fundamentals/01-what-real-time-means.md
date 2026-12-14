---
title: What Real-Time Means
summary: Real-time as correctness in time, hard, firm and soft deadlines, release, response time, latency and jitter, worst-case execution time and why it is hard to know, and the periodic, sporadic and aperiodic task models used everywhere else in this track.
---

## Correct, and on time

A **real-time system** is one whose correctness depends not only on the values it computes but also on
*when* it produces them. An airbag controller that decides correctly to fire, 40 ms after the collision, has
failed. A real-time system is not necessarily *fast*; it is **predictable**: it can guarantee that its
responses happen within known bounds, every time, including the worst case.

That changes how you think about performance. A desktop program is judged by its average speed; a
real-time program is judged by its **worst** case. A loop that takes 10 µs on average and 2 ms once a day
is a fine desktop loop and a broken control loop.

## Hard, firm and soft

Deadlines are classified by what happens when one is missed:

| Kind | A missed deadline means | Examples |
| --- | --- | --- |
| **Hard** | system failure, possibly catastrophic | airbag firing, ABS brake modulation, pacemaker pacing, motor commutation |
| **Firm** | the late result is worthless and is discarded, but the system survives occasional misses | a video frame decoded after its display time, a sensor sample too old to use |
| **Soft** | the result is still useful, but its value drops the later it is | UI responsiveness, logging, network statistics |

Most real systems mix all three: a drone's attitude controller is hard, its video downlink is firm, its
telemetry log is soft. The job of the designer (and of the scheduler) is to make sure the hard ones are
never compromised by the others.

## The vocabulary of timing

Each activation of a task is a **job**. For a job:

- **release time** `r`: when the job becomes ready to run (a timer fires, a packet arrives);
- **start time** `s`: when it first gets the CPU;
- **finish time** `f`: when it completes;
- **relative deadline** `D`: how long after release it must finish; the **absolute deadline** is `d = r + D`;
- **response time** `R = f - r`: release to completion, including all the time spent waiting and preempted;
- **lateness** `L = f - d`: negative if early (the slack), positive if late; **tardiness** is `max(0, L)`.

Two related words describe the system's reaction to events:

- **Latency**: the delay from an event to the start of the response. *Interrupt latency* is the time from
  a hardware signal to the first instruction of its handler (on Cortex-M3/M4 the core needs 12 cycles in
  the best case, plus whatever delays the system adds, such as interrupts being masked).
- **Jitter**: the *variation* of a timing quantity across jobs. A control loop that samples every 1000 µs,
  but sometimes at 990 and sometimes at 1015, has 25 µs of sampling jitter. Jitter degrades control quality
  and audio, often more than a constant delay would, because a constant delay can be compensated.

```cpp run
#include <algorithm>
#include <cstdio>
#include <vector>

struct Job { long release, start, finish; };

int main() {
    // A 1000 us periodic task observed for five jobs (times in microseconds).
    const long period = 1000, deadline = 400;
    std::vector<Job> jobs = {{0, 20, 310}, {1000, 1005, 1290}, {2000, 2100, 2450}, {3000, 3010, 3300}, {4000, 4040, 4380}};
    long minStart = 1 << 30, maxStart = 0, minR = 1 << 30, maxR = 0;
    for (std::size_t k = 0; k < jobs.size(); ++k) {
        const Job& j = jobs[k];
        long latency = j.start - j.release, response = j.finish - j.release;
        minStart = std::min(minStart, latency);
        maxStart = std::max(maxStart, latency);
        minR = std::min(minR, response);
        maxR = std::max(maxR, response);
        std::printf("job %zu: released %4ld, start latency %3ld, response %3ld, lateness %+4ld%s\n", k, j.release, latency, response,
                    response - deadline, response > deadline ? "  MISS" : "");
    }
    std::printf("start jitter %ld us, response jitter %ld us, period %ld us\n", maxStart - minStart, maxR - minR, period);
}
```

```output
job 0: released    0, start latency  20, response 310, lateness  -90
job 1: released 1000, start latency   5, response 290, lateness -110
job 2: released 2000, start latency 100, response 450, lateness  +50  MISS
job 3: released 3000, start latency  10, response 300, lateness -100
job 4: released 4000, start latency  40, response 380, lateness  -20
start jitter 95 us, response jitter 160 us, period 1000 us
```

## Worst-case execution time

Every guarantee in this track rests on knowing each task's **WCET**, `C`: the longest time the code can
take to run *without interruption*, over every possible input and hardware state. That is harder than it
sounds:

- the path through the code depends on the input (a loop that runs 3 times usually and 300 times for one
  malformed packet);
- caches, branch predictors and flash prefetch buffers make the same instructions take different times
  depending on what ran before;
- flash wait states, bus contention with DMA, and memory shared with other cores add delays.

There are two ways to get a number. **Measurement**: run the code under many conditions, record the
longest time (with a cycle counter such as the Cortex-M DWT `CYCCNT`, or a GPIO pin toggled around the code
and a logic analyzer), and add a safety margin. It's practical but can only show times that actually
happened. **Static analysis**: tools analyze the binary with a model of the processor and compute a safe
upper bound. It's sound but needs a precise processor model and often gives pessimistic numbers. Safety
standards for avionics and automotive generally expect justified WCET bounds, and simple, predictable
hardware (small MCUs without caches) is chosen partly because it makes WCET easy.

> **Tip:** Code written for real-time systems avoids things whose worst case is unknown or huge: unbounded
> loops, recursion, heap allocation, and algorithms with good average but bad worst-case complexity (like
> quicksort or hash tables with adversarial inputs).

## Periodic, sporadic and aperiodic tasks

Scheduling theory describes the workload as a set of **tasks**, each releasing an endless series of jobs:

- **Periodic** task `(C, T, D)`: a job is released exactly every `T` time units (optionally with an initial
  **offset** or phase `O`), each needs up to `C` of CPU time, and must finish within `D` of its release.
  Control loops and sampling are periodic. If `D = T` the deadline is **implicit**.
- **Sporadic** task: jobs arrive at irregular times, but with a known **minimum inter-arrival time** `T`.
  A button press, a CAN message with a guaranteed minimum spacing, an interrupt with a hardware rate limit.
  For analysis, a sporadic task behaves at worst like a periodic one with period `T`.
- **Aperiodic** task: arrivals with no known minimum spacing. No hard guarantee is possible (a burst could
  be arbitrarily dense), so aperiodic work is served in the background or by a budgeted **server** task,
  and must never be allowed to starve the guaranteed tasks.

The **utilization** of a task is `U = C / T`, the fraction of the CPU it needs in the long run. The total
utilization `U = sum of C_i / T_i` must be at most 1 on one CPU, but as the scheduling theory module shows,
`U <= 1` alone does not guarantee that every deadline is met with fixed priorities.

:::quiz
A video decoder must deliver a frame every 33 ms. A frame that is ready late is dropped and the previous
one stays on screen. What kind of deadline is this?

- [ ] Hard
- [x] Firm
- [ ] Soft
- [ ] Not a deadline

The late result is useless and discarded, but missing an occasional frame doesn't break the system: a firm
deadline.
:::

:::quiz
A periodic task with `T = 10 ms` starts at 0.2, 10.1, 20.9 and 30.4 ms after time zero. Its releases are at
0, 10, 20 and 30 ms. What is its start jitter?

- [ ] 0.1 ms
- [x] 0.8 ms
- [ ] 10.7 ms
- [ ] 0.9 ms

The start latencies are 0.2, 0.1, 0.9 and 0.4 ms. Jitter is the spread: 0.9 - 0.1 = 0.8 ms.
:::

:::exercise Deadline audit {easy}
Audit a log of completed jobs against their deadlines.

**Input:** one job per line: `TASK KIND RELEASE DEADLINE FINISH`, where `KIND` is `hard`, `firm` or
`soft`, `DEADLINE` is the relative deadline, and all times are integers.

**Output:** for each job, `TASK@RELEASE: ` followed by:

- `met, slack S` if `FINISH <= RELEASE + DEADLINE` (with `S` the absolute deadline minus the finish time);
- otherwise, with lateness `L = FINISH - (RELEASE + DEADLINE)`: `FAILURE, late by L` for hard,
  `discarded, late by L` for firm, `late by L` for soft.

Then a summary line: `met M, missed X, hard failures H`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string task, kind;
    long release, deadline, finish;
    while (std::cin >> task >> kind >> release >> deadline >> finish) {
        std::cout << task << '@' << release << ": met\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string task, kind;
    long release, deadline, finish;
    int met = 0, missed = 0, hard = 0;
    while (std::cin >> task >> kind >> release >> deadline >> finish) {
        long absolute = release + deadline;
        std::cout << task << '@' << release << ": ";
        if (finish <= absolute) {
            std::cout << "met, slack " << absolute - finish << '\n';
            ++met;
            continue;
        }
        long late = finish - absolute;
        ++missed;
        if (kind == "hard") {
            std::cout << "FAILURE, late by " << late << '\n';
            ++hard;
        } else if (kind == "firm") {
            std::cout << "discarded, late by " << late << '\n';
        } else {
            std::cout << "late by " << late << '\n';
        }
    }
    std::cout << "met " << met << ", missed " << missed << ", hard failures " << hard << '\n';
}
```

```hint
Compute the absolute deadline `RELEASE + DEADLINE` first; finishing exactly at it counts as met, with
slack 0.
```

```stdin
brake hard 0 5 4
video firm 0 33 30
brake hard 10 5 15
video firm 33 33 70
log soft 0 100 180
brake hard 20 5 26
```

```expected
brake@0: met, slack 1
video@0: met, slack 3
brake@10: met, slack 0
video@33: discarded, late by 4
log@0: late by 80
brake@20: FAILURE, late by 1
met 3, missed 3, hard failures 1
```

```stdin
ui soft 5 10 15
```

```expected hidden
ui@5: met, slack 0
met 1, missed 0, hard failures 0
```
:::

:::exercise Latency and jitter report {medium}
Compute timing statistics for periodic tasks from a trace of job start and finish events, the way a
tracing tool reports them.

**Input:** first, task declarations `task NAME PERIOD OFFSET`: job `k` (from 0) of the task is released at
`OFFSET + k * PERIOD`. Then events `start NAME K TIME` and `finish NAME K TIME` (job `K` of task `NAME`
started or finished at `TIME`). Every job that has a `finish` event also has a `start` event, possibly
listed later.

**Output:** for each declared task, in declaration order, considering only jobs that finished:

- if none finished: `NAME: no jobs`;
- otherwise `NAME: jobs N, latency MIN..MAX, response MIN..MAX, start jitter J1, response jitter J2`,
  where latency is `start - release`, response is `finish - release`, and each jitter is `MAX - MIN` of that
  quantity.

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
#include <string>
#include <utility>
#include <vector>

struct Task {
    std::string name;
    long period, offset;
    std::map<long, long> start, finish;   // job index -> time
};

int main() {
    std::vector<Task> tasks;
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "task") {
            Task t;
            std::cin >> t.name >> t.period >> t.offset;
            tasks.push_back(t);
            continue;
        }
        std::string name;
        long k, time;
        std::cin >> name >> k >> time;
        for (Task& t : tasks)
            if (t.name == name) (kind == "start" ? t.start : t.finish)[k] = time;
    }
    for (const Task& t : tasks) {
        if (t.finish.empty()) {
            std::cout << t.name << ": no jobs\n";
            continue;
        }
        long minL = 0, maxL = 0, minR = 0, maxR = 0;
        bool first = true;
        for (const auto& [k, f] : t.finish) {
            long release = t.offset + k * t.period;
            long latency = t.start.at(k) - release, response = f - release;
            if (first) {
                minL = maxL = latency;
                minR = maxR = response;
                first = false;
            }
            minL = std::min(minL, latency);
            maxL = std::max(maxL, latency);
            minR = std::min(minR, response);
            maxR = std::max(maxR, response);
        }
        std::cout << t.name << ": jobs " << t.finish.size() << ", latency " << minL << ".." << maxL << ", response " << minR << ".."
                  << maxR << ", start jitter " << maxL - minL << ", response jitter " << maxR - minR << '\n';
    }
}
```

```hint
Store start and finish times per task in maps keyed by job index, and compute the statistics after the
whole trace is read (events may arrive out of order).
```

```stdin
task ctrl 1000 0
task telem 5000 200
start ctrl 0 10
finish ctrl 0 250
start ctrl 1 1000
finish ctrl 1 1180
start telem 0 260
start ctrl 2 2050
finish ctrl 2 2300
finish telem 0 1900
```

```expected
ctrl: jobs 3, latency 0..50, response 180..300, start jitter 50, response jitter 120
telem: jobs 1, latency 60..60, response 1700..1700, start jitter 0, response jitter 0
```

```stdin
task a 10 5
task b 7 0
finish a 2 40
start a 2 31
finish a 0 9
start a 0 5
start b 0 0
```

```expected hidden
a: jobs 2, latency 0..6, response 4..15, start jitter 6, response jitter 11
b: no jobs
```
:::
