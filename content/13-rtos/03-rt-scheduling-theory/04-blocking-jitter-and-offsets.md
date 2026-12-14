---
title: Blocking, Jitter and Offsets
summary: Extending response-time analysis to real systems - blocking terms from shared resources and non-preemptive sections, the priority-ceiling bound, release jitter and where it comes from, and release offsets, which break the critical instant assumption.
---

## Blocking

RTA so far assumed a task can only be delayed by **higher**-priority tasks. In real systems a lower-priority
task can delay a higher one too, whenever it holds something the higher one needs or can't be preempted:

- it holds a **mutex** protecting shared data that the high-priority task now wants;
- it runs a **non-preemptive section**: interrupts or the scheduler disabled while it updates a structure;
- it is a device driver in the middle of an operation that must not be interrupted.

Time a task spends waiting for a lower-priority task is called **blocking**, and RTA accounts for it with a
term `B_i`, the longest time task `i` can be blocked:

```text
R_i = C_i + B_i + sum over j in hp(i) of ceil(R_i / T_j) * C_j
```

`B_i` adds once, not per release: it happens at the start of the busy period, before higher-priority
interference piles on. The lowest-priority task has `B = 0`, since nothing below it can block it.

How large `B_i` is depends on the **resource access protocol**, which the next module builds and simulates.
The result needed here:

- With the **priority ceiling protocol** (the original PCP or the immediate ceiling variant), each resource
  has a *ceiling*: the highest priority of any task that uses it. A task can be blocked **at most once**, for
  the duration of **one** critical section of a lower-priority task, on a resource whose ceiling is at
  least its own priority:

  ```text
  B_i = max { length of a critical section of task k on resource r :
              prio(k) < prio(i) and ceiling(r) >= prio(i) }
  ```

- With **priority inheritance**, a task can be blocked once per lower-priority task (or per resource) it may
  meet, so the bound is a **sum** of such sections rather than a maximum, and chains of blocking are
  possible.
- With **non-preemptive sections** (disabling interrupts or the scheduler instead of using a mutex), any
  lower-priority task's section can block any higher task, regardless of what data it touches: `B_i` is the
  longest such section of all lower-priority tasks. This is why critical sections that mask interrupts must
  be very short.

## Release jitter

The analysis assumed a task becomes ready exactly at its period boundary. Often it doesn't:

- in a **tick-driven** kernel, a task due at 10.3 ms becomes ready at the 11 ms tick;
- a task released by a **message** (a CAN frame, a packet) becomes ready when the message has arrived,
  which varies with bus traffic;
- a task released by **another task's** completion inherits that task's response-time variation.

The maximum delay between a task's nominal arrival and the moment it is actually ready is its **release
jitter** `J`. Jitter hurts in two ways. The task's own response, measured from its arrival, includes the
jitter. And worse, jobs of a jittery *higher-priority* task can arrive closer together than `T` (one late,
the next on time), which increases the interference on lower tasks. The extended analysis (Audsley, Burns,
Tindell and others, early 1990s):

```text
w_i = C_i + B_i + sum over j in hp(i) of ceil((w_i + J_j) / T_j) * C_j
R_i = w_i + J_i
```

## Offsets

Tasks are sometimes released with fixed **offsets** (phases): the control task at 0, 10, 20 ms and the
telemetry task at 5, 15, 25 ms, so they never compete. RTA ignores offsets and assumes the critical instant
where everything is released together, which **may never occur**. It remains a *safe* bound but can be
very pessimistic:

```cpp run
#include <cstdio>
#include <string>

int main() {
    // A: C=4, T=10, offset 0, high priority.  B: C=4, T=10, D=5, offset 5, low priority.
    // Synchronous RTA for B: R = 4 + ceil(R/10)*4 = 8 > D = 5 -> "unschedulable".
    std::string chart;
    int aLeft = 0, bLeft = 0, bRelease = 0, worstB = 0;
    for (int t = 0; t < 30; ++t) {
        if (t % 10 == 0) aLeft = 4;
        if (t % 10 == 5) { bLeft = 4; bRelease = t; }
        if (aLeft > 0) { --aLeft; chart += 'A'; }
        else if (bLeft > 0) {
            --bLeft;
            chart += 'B';
            if (bLeft == 0 && t + 1 - bRelease > worstB) worstB = t + 1 - bRelease;
        } else chart += '.';
    }
    std::printf("%s\nworst response of B with offsets: %d (D = 5)\n", chart.c_str(), worstB);
}
```

```output
AAAA.BBBB.AAAA.BBBB.AAAA.BBBB.
worst response of B with offsets: 4 (D = 5)
```

With the offset, B always finds the CPU free and responds in 4. Exact analysis with offsets is harder (for
synchronous periodic tasks the schedule repeats every hyperperiod, so simulating one hyperperiod after the
largest offset is exact, which the next lesson's simulator does). Offsets are also fragile: they only hold
if all releases come from the **same clock**. Two tasks triggered by different interrupt sources drift
relative to each other, and sooner or later they line up at the critical instant.

:::quiz
Under the priority ceiling protocol, a high-priority task shares resource R1 with a low task (critical
section 3) and resource R2 with a medium task (critical section 5). Both lower tasks are lower priority.
What is its blocking term?

- [ ] 8
- [x] 5
- [ ] 3
- [ ] 0

PCP guarantees blocking by at most one critical section, so `B` is the longest one that can block it: 5.
Under priority inheritance it could be blocked by both in turn, so the bound would be 8.
:::

:::quiz
A higher-priority task has `C = 2`, `T = 10` and release jitter `J = 3`. In a window of length 8 starting
when a lower task is released, how many of its jobs can interfere, according to the jitter-aware formula?

- [ ] 1
- [x] 2
- [ ] 3
- [ ] 0

`ceil((8 + 3) / 10) = 2`. One job released late (at the start of the window) and the next one on time, 7
later, both fall in the window, although the period is 10.
:::

:::exercise Blocking terms {medium}
Compute each task's blocking term under the priority ceiling protocol, and under the alternative of making
every critical section non-preemptive.

**Input:** lines `task NAME PRIO` (larger is higher, all distinct) and `cs TASK RESOURCE LENGTH` (task
`TASK` has a critical section of that length on `RESOURCE`; a task may have several).

**Output:**

1. `ceiling RESOURCE = P` for each resource, sorted by name: the highest priority of the tasks that use it.
2. For each task from highest to lowest priority:
   `NAME: pcp B (FROM), nonpreemptive N (FROM)` where `B` is the longest critical section of a
   lower-priority task on a resource whose ceiling is at least `NAME`'s priority, and `N` is the longest
   critical section of any lower-priority task. `FROM` is `TASK.RESOURCE` of the section that gave the value
   (the first one in input order among equals), or `-` when the value is 0 because there is no such section.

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
#include <vector>

struct Cs {
    std::string task, res;
    long len;
};

int main() {
    std::map<std::string, int> prio;
    std::vector<std::string> order;
    std::vector<Cs> sections;
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "task") {
            std::string name;
            int p;
            std::cin >> name >> p;
            prio[name] = p;
            order.push_back(name);
        } else if (kind == "cs") {
            Cs c;
            std::cin >> c.task >> c.res >> c.len;
            sections.push_back(c);
        }
    }
    std::map<std::string, int> ceiling;
    for (const Cs& c : sections) {
        auto it = ceiling.find(c.res);
        int p = prio[c.task];
        if (it == ceiling.end() || it->second < p) ceiling[c.res] = p;
    }
    for (const auto& [res, p] : ceiling) std::cout << "ceiling " << res << " = " << p << '\n';
    std::stable_sort(order.begin(), order.end(), [&](const std::string& a, const std::string& b) { return prio[a] > prio[b]; });
    for (const std::string& name : order) {
        long b = 0, n = 0;
        std::string bFrom = "-", nFrom = "-";
        for (const Cs& c : sections) {
            if (prio[c.task] >= prio[name]) continue;
            if (c.len > n) { n = c.len; nFrom = c.task + "." + c.res; }
            if (ceiling[c.res] >= prio[name] && c.len > b) { b = c.len; bFrom = c.task + "." + c.res; }
        }
        std::cout << name << ": pcp " << b << " (" << bFrom << "), nonpreemptive " << n << " (" << nFrom << ")\n";
    }
}
```

```hint
Compute all ceilings first (one pass over the critical sections). Then, for each task, scan the sections of
strictly lower-priority tasks twice: once with the ceiling condition, once without.
```

```stdin
task ctrl 3
task comm 2
task log 1
cs ctrl bus 2
cs comm bus 4
cs comm buf 3
cs log buf 6
cs log flash 9
```

```expected
ceiling buf = 2
ceiling bus = 3
ceiling flash = 1
ctrl: pcp 4 (comm.bus), nonpreemptive 9 (log.flash)
comm: pcp 6 (log.buf), nonpreemptive 9 (log.flash)
log: pcp 0 (-), nonpreemptive 0 (-)
```

```stdin
task a 10
task b 5
cs b x 7
```

```expected
ceiling x = 5
a: pcp 0 (-), nonpreemptive 7 (b.x)
b: pcp 0 (-), nonpreemptive 0 (-)
```

```stdin
task h 3
task m 2
task l 1
cs l r1 4
cs m r1 4
cs l r2 8
cs h r1 1
```

```expected hidden
ceiling r1 = 3
ceiling r2 = 1
h: pcp 4 (l.r1), nonpreemptive 8 (l.r2)
m: pcp 4 (l.r1), nonpreemptive 8 (l.r2)
l: pcp 0 (-), nonpreemptive 0 (-)
```
:::

:::exercise Complete response-time analysis {hard}
Put it all together: derive blocking terms from critical sections under the priority ceiling protocol,
then run response-time analysis with blocking and release jitter.

**Input:** lines `task NAME PRIO C T D J` (larger `PRIO` is higher, all distinct; `D <= T`) and
`cs TASK RESOURCE LENGTH` (critical sections, each no longer than the task's `C`).

**Analysis,** for each task from highest to lowest priority:

- `B` is the PCP blocking term defined in the previous exercise.
- Iterate `w(0) = C + B`, `w(k+1) = C + B + sum over higher-priority tasks j of
  ceil((w(k) + J_j) / T_j) * C_j` until it converges; `R = w + J`. Stop as soon as `w(k+1) + J > D`.

**Output:** for each task, highest priority first: `NAME: B=X R=Y ok` (or `NAME: B=X R>D` if it missed).
Then `slack` lines for the tasks that met their deadline: `NAME slack D-R`. Finally `schedulable` or
`not schedulable`.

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
#include <vector>

struct Task {
    std::string name;
    int prio;
    long c, t, d, j;
};

struct Cs {
    std::string task, res;
    long len;
};

int main() {
    std::vector<Task> tasks;
    std::vector<Cs> sections;
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "task") {
            Task k;
            std::cin >> k.name >> k.prio >> k.c >> k.t >> k.d >> k.j;
            tasks.push_back(k);
        } else if (kind == "cs") {
            Cs c;
            std::cin >> c.task >> c.res >> c.len;
            sections.push_back(c);
        }
    }
    std::map<std::string, int> prio, ceiling;
    for (const Task& k : tasks) prio[k.name] = k.prio;
    for (const Cs& c : sections) ceiling[c.res] = std::max(ceiling.count(c.res) ? ceiling[c.res] : prio[c.task], prio[c.task]);
    std::stable_sort(tasks.begin(), tasks.end(), [](const Task& a, const Task& b) { return a.prio > b.prio; });
    bool ok = true;
    std::vector<std::pair<std::string, long>> slack;
    for (std::size_t i = 0; i < tasks.size(); ++i) {
        const Task& me = tasks[i];
        long b = 0;
        for (const Cs& c : sections)
            if (prio[c.task] < me.prio && ceiling[c.res] >= me.prio) b = std::max(b, c.len);
        long w = me.c + b;
        bool miss = false;
        for (;;) {
            long next = me.c + b;
            for (std::size_t k = 0; k < i; ++k) next += (w + tasks[k].j + tasks[k].t - 1) / tasks[k].t * tasks[k].c;
            if (next + me.j > me.d) { miss = true; break; }
            if (next == w) break;
            w = next;
        }
        std::cout << me.name << ": B=" << b;
        if (miss) {
            std::cout << " R>D\n";
            ok = false;
        } else {
            std::cout << " R=" << w + me.j << " ok\n";
            slack.push_back({me.name, me.d - (w + me.j)});
        }
    }
    for (const auto& [name, s] : slack) std::cout << name << " slack " << s << '\n';
    std::cout << (ok ? "schedulable" : "not schedulable") << '\n';
}
```

```hint
Sort the tasks by priority once; then "higher-priority tasks" are simply the ones before the current index.
```

```hint
Start the iteration at `C + B`, not at `C`: the blocking happens at the start of the busy period.
```

```stdin
task ctrl 3 2 10 10 0
task comm 2 3 20 15 2
task log 1 6 50 50 0
cs comm bus 1
cs ctrl bus 1
cs log flash 4
cs comm flash 2
```

```expected
ctrl: B=1 R=3 ok
comm: B=4 R=11 ok
log: B=0 R=13 ok
ctrl slack 7
comm slack 4
log slack 37
schedulable
```

```stdin
task a 2 3 8 8 0
task b 1 5 12 7 0
cs b r 2
cs a r 1
```

```expected
a: B=2 R=5 ok
b: B=0 R>D
a slack 3
not schedulable
```

```stdin
task t1 4 1 5 5 1
task t2 3 1 8 6 0
task t3 2 2 20 12 4
task t4 1 3 40 40 0
cs t4 can 3
cs t2 can 1
cs t3 log 2
cs t1 log 1
```

```expected hidden
t1: B=2 R=4 ok
t2: B=3 R=6 ok
t3: B=3 R=12 ok
t4: B=0 R=8 ok
t1 slack 1
t2 slack 0
t3 slack 0
t4 slack 32
schedulable
```

```stdin
task solo 1 5 10 6 2
```

```expected hidden
solo: B=0 R>D
not schedulable
```
:::
