---
title: "Scheduling Theory: Challenges"
summary: Hard problems - sensitivity analysis with binary search over response-time analysis, exact analysis for deadlines longer than periods using busy periods, a polling server for aperiodic requests, and preemption-threshold scheduling.
---

These problems extend the module's analyses and simulators in the directions real projects need: how much
margin a design has, deadlines longer than periods, aperiodic work, and limited preemption.

## Warm-up: predict the output

:::quiz
What does this response-time iteration print for the lowest-priority task?

```cpp
// higher-priority tasks: (C=2, T=5) and (C=1, T=8); the task itself has C=3
long r = 3, next;
while (true) {
    next = 3 + (r + 4) / 5 * 2 + (r + 7) / 8 * 1;
    std::cout << next << ' ';
    if (next == r) break;
    r = next;
}
```

- [ ] `6 6`
- [x] `6 8 8`
- [ ] `6 8 10 10`
- [ ] `6 7 8 8`

`r=3`: `3 + 1*2 + 1*1 = 6`. `r=6`: `3 + 2*2 + 1 = 8`. `r=8`: `3 + 2*2 + 1 = 8`, the fixed point, which is
printed before the loop stops.
:::

:::quiz
Tasks `A (C=2, T=5)` and `B (C=4, T=7)`, both with `D = T`, released together at 0. Under rate-monotonic
priorities, what happens to B's first job?

- [ ] It finishes at 6
- [ ] It finishes at 7, exactly on time
- [x] It finishes at 8, missing its deadline at 7
- [ ] It is never started

A runs 0-2, B runs 2-5, A preempts at 5 and runs 5-7, B finishes its last unit at 8. Under EDF, B's
deadline (7) is earlier than A's second job's (10), so B would run 5-6 and finish on time.
:::

## Problems

:::exercise Sensitivity analysis {hard}
How much margin does a design have? Find, by binary search over response-time analysis, how much each task's
WCET could grow, and by how much all WCETs could be scaled together.

**Input:** one task per line, `NAME C T D` with `D <= T`. Priorities are deadline-monotonic (ascending `D`,
ties in input order).

**Schedulability test:** RTA without blocking or jitter: for each task in priority order iterate
`R = C + sum over higher-priority tasks of ceil(R / T_j) * C_j` from `R = C`, failing as soon as `R > D`.

**Output:**

1. `baseline: schedulable` or `baseline: not schedulable`. If not schedulable, stop.
2. For each task in **input** order: `NAME: C can grow to X (+Y)`, where `X` is the largest WCET for this task
   alone (all others unchanged) that keeps the set schedulable, and `Y = X - C`. Search `X` between `C` and
   `D` (schedulability is monotonic in `C`).
3. `scaling: S%` with `S` the largest integer from 100 to 10000 such that the set with every
   `C' = ceil(C * S / 100)` is schedulable.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string name;
    long c, t, d;
    while (std::cin >> name >> c >> t >> d) {
    }
    std::cout << "baseline: schedulable\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

struct Task {
    std::string name;
    long c, t, d;
};

bool schedulable(const std::vector<Task>& byPrio) {
    for (std::size_t i = 0; i < byPrio.size(); ++i) {
        long r = byPrio[i].c;
        for (;;) {
            long next = byPrio[i].c;
            for (std::size_t j = 0; j < i; ++j) next += (r + byPrio[j].t - 1) / byPrio[j].t * byPrio[j].c;
            if (next > byPrio[i].d) return false;
            if (next == r) break;
            r = next;
        }
    }
    return true;
}

int main() {
    std::vector<Task> tasks;
    std::string name;
    long c, t, d;
    while (std::cin >> name >> c >> t >> d) tasks.push_back({name, c, t, d});
    std::vector<std::size_t> order(tasks.size());
    for (std::size_t i = 0; i < order.size(); ++i) order[i] = i;
    std::stable_sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) { return tasks[a].d < tasks[b].d; });
    auto check = [&](const std::vector<Task>& set) {
        std::vector<Task> byPrio;
        for (std::size_t i : order) byPrio.push_back(set[i]);
        return schedulable(byPrio);
    };
    if (!check(tasks)) {
        std::cout << "baseline: not schedulable\n";
        return 0;
    }
    std::cout << "baseline: schedulable\n";
    for (std::size_t i = 0; i < tasks.size(); ++i) {
        long lo = tasks[i].c, hi = tasks[i].d;   // lo is known to be schedulable
        while (lo < hi) {
            long mid = lo + (hi - lo + 1) / 2;
            std::vector<Task> trial = tasks;
            trial[i].c = mid;
            if (check(trial)) lo = mid;
            else hi = mid - 1;
        }
        std::cout << tasks[i].name << ": C can grow to " << lo << " (+" << lo - tasks[i].c << ")\n";
    }
    long lo = 100, hi = 10000;
    while (lo < hi) {
        long mid = lo + (hi - lo + 1) / 2;
        std::vector<Task> trial = tasks;
        for (Task& k : trial) k.c = (k.c * mid + 99) / 100;
        if (check(trial)) lo = mid;
        else hi = mid - 1;
    }
    std::cout << "scaling: " << lo << "%\n";
}
```

```hint
Write `schedulable(tasks)` once. Both searches are the same binary search for the largest value that still
passes: keep `lo` passing and `hi` as the upper limit, and use `mid = lo + (hi - lo + 1) / 2` so the loop
always makes progress.
```

```stdin
t1 1 4 4
t2 2 6 6
t3 3 12 12
```

```expected
baseline: schedulable
t1: C can grow to 1 (+0)
t2: C can grow to 3 (+1)
t3: C can grow to 5 (+2)
scaling: 100%
```

```stdin
ctrl 2 10 5
comm 3 20 20
log 10 100 100
```

```expected
baseline: schedulable
ctrl: C can grow to 5 (+3)
comm: C can grow to 14 (+11)
log: C can grow to 65 (+55)
scaling: 200%
```

```stdin
a 2 5 5
b 4 7 7
```

```expected
baseline: not schedulable
```

```stdin
x 1 10 10
y 1 10 10
z 1 10 10
w 1 1000 1000
```

```expected hidden
baseline: schedulable
x: C can grow to 7 (+6)
y: C can grow to 7 (+6)
z: C can grow to 7 (+6)
w: C can grow to 700 (+699)
scaling: 300%
```
:::

:::exercise Deadlines longer than periods {hard}
When `D > T`, a task can have several jobs in progress, and the first job is no longer necessarily the
worst. Implement the exact busy-period analysis for arbitrary deadlines (Lehoczky, 1990; Tindell et al.).

**Input:** one task per line, `NAME C T D`, in priority order (first is highest). Deadlines may exceed periods.

**Analysis** of task `i` (with `hp` the tasks above it). For `q = 0, 1, 2, ...`:

```text
w(q) = (q + 1) * C_i + sum over j in hp of ceil(w(q) / T_j) * C_j     (fixed point, starting at (q+1)*C_i)
R(q) = w(q) - q * T_i
```

Stop after the first `q` with `w(q) <= (q + 1) * T_i` (the busy period ended before the next job's release).
The worst-case response time is the largest `R(q)`. If, during any iteration, `w` exceeds
`q * T_i + D_i` (job `q` would miss its deadline), or the utilization of tasks `0..i` is at least 1 (decide it
exactly with integers), stop and report a miss.

**Output** for each task: `NAME: R(0)=X R(1)=Y ... -> R=MAX ok` (listing every `R(q)` computed), or
`NAME: miss` (for a miss found during the iteration, list the `R(q)` values completed before it, then
` -> miss`; with a utilization of 1 or more, print `NAME: overloaded`). Finally `schedulable` or
`not schedulable`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string name;
    long c, t, d;
    while (std::cin >> name >> c >> t >> d) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <numeric>
#include <string>
#include <vector>

struct Task {
    std::string name;
    long long c, t, d;
};

int main() {
    std::vector<Task> tasks;
    std::string name;
    long long c, t, d;
    while (std::cin >> name >> c >> t >> d) tasks.push_back({name, c, t, d});
    bool ok = true;
    for (std::size_t i = 0; i < tasks.size(); ++i) {
        const Task& me = tasks[i];
        // exact utilization test of tasks 0..i: sum C_j * (L / T_j) >= L ?
        long long l = 1;
        for (std::size_t j = 0; j <= i; ++j) l = std::lcm(l, tasks[j].t);
        long long num = 0;
        for (std::size_t j = 0; j <= i; ++j) num += tasks[j].c * (l / tasks[j].t);
        std::cout << me.name << ":";
        if (num >= l) {
            std::cout << " overloaded\n";
            ok = false;
            continue;
        }
        long long worst = 0;
        bool miss = false;
        for (long long q = 0;; ++q) {
            long long w = (q + 1) * me.c;
            for (;;) {
                long long next = (q + 1) * me.c;
                for (std::size_t j = 0; j < i; ++j) next += (w + tasks[j].t - 1) / tasks[j].t * tasks[j].c;
                if (next - q * me.t > me.d) { miss = true; break; }
                if (next == w) break;
                w = next;
            }
            if (miss) break;
            long long r = w - q * me.t;
            std::cout << " R(" << q << ")=" << r;
            worst = std::max(worst, r);
            if (w <= (q + 1) * me.t) break;
        }
        if (miss) {
            std::cout << " -> miss\n";
            ok = false;
        } else {
            std::cout << " -> R=" << worst << " ok\n";
        }
    }
    std::cout << (ok ? "schedulable" : "not schedulable") << '\n';
}
```

```hint
Job `q` of the busy period is released at `q * T_i`, so its deadline is `q * T_i + D_i`. The iteration for
`w(q)` misses as soon as `w - q * T_i > D_i`.
```

```hint
The loop over `q` ends when the level-`i` busy period ends: `w(q) <= (q + 1) * T_i` means the processor
finished all of task `i`'s work before its next job arrived.
```

```stdin
t1 26 70 70
t2 62 100 120
```

```expected
t1: R(0)=26 -> R=26 ok
t2: R(0)=114 R(1)=102 R(2)=116 R(3)=104 R(4)=118 R(5)=106 R(6)=94 -> R=118 ok
schedulable
```

```stdin
t1 26 70 70
t2 62 100 115
```

```expected
t1: R(0)=26 -> R=26 ok
t2: R(0)=114 R(1)=102 -> miss
not schedulable
```

```stdin
a 1 4 4
b 2 6 6
c 3 12 12
```

```expected
a: R(0)=1 -> R=1 ok
b: R(0)=3 -> R=3 ok
c: R(0)=10 -> R=10 ok
schedulable
```

```stdin
p 3 5 5
q 3 6 10
```

```expected
p: R(0)=3 -> R=3 ok
q: overloaded
not schedulable
```

```stdin
hi 52 100 100
lo 52 140 200
```

```expected hidden
hi: R(0)=52 -> R=52 ok
lo: R(0)=156 R(1)=120 -> R=156 ok
schedulable
```

```stdin
x 2 4 4
y 3 7 20
z 1 100 100
```

```expected hidden
x: R(0)=2 -> R=2 ok
y: R(0)=7 -> R=7 ok
z: R(0)=20 -> R=20 ok
schedulable
```

```stdin
m 4 10 10
n 7 12 30
```

```expected hidden
m: R(0)=4 -> R=4 ok
n: R(0)=15 R(1)=14 R(2)=13 R(3)=12 -> R=15 ok
schedulable
```
:::

:::exercise Polling server {hard}
Aperiodic requests (operator commands, diagnostic queries) have no minimum inter-arrival time, so they can't
be given a fixed priority directly without endangering the periodic tasks. A **polling server** is a
periodic task with a budget that serves them. Simulate one alongside periodic tasks.

**Input:**

- `server PRIO CS TS`: the server's priority, budget `CS` and period `TS`.
- `task NAME PRIO C T`: periodic tasks released at `0, T, 2T, ...` with deadline `T` (priorities are all
  distinct, larger is higher, including the server's).
- `request NAME TIME C`: an aperiodic request arriving at `TIME` needing `C` units, in non-decreasing time
  order.
- `horizon H`: the last line.

**Each time unit `t` from 0 to `H - 1`:**

1. Requests arriving at `t` join the FIFO request queue.
2. Periodic jobs are released (`t % T == 0`). A periodic job still unfinished at its deadline is reported
   as `t: NAME job K missed` (at that release, in task input order) and continues.
3. If `t % TS == 0`, the server's budget is set to `CS` if the queue is non-empty, otherwise to 0 (a polling
   server doesn't keep its budget for later).
4. Among the periodic tasks with unfinished jobs, and the server if it has budget left and the queue is
   non-empty, the one with the highest priority runs for this unit. A task's jobs run in release order.
5. If the server ran: the budget and the front request's remaining time each decrease by 1. If the request
   finishes, print `t+1: NAME done R=X` (response time from its arrival). If the queue is now empty, the
   budget drops to 0.

**Output:** the event lines in time order, then `NAME: R=X` for each request in input order (or
`NAME: unfinished`), and `server busy B of H`.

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
#include <deque>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Periodic {
    std::string name;
    int prio;
    long c, t;
    std::deque<std::pair<long, long>> jobs;   // (index, remaining)
};

struct Request {
    std::string name;
    long arrival, remaining, finish = -1;
};

int main() {
    int serverPrio = 0;
    long cs = 0, ts = 1, horizon = 0;
    std::vector<Periodic> tasks;
    std::vector<Request> requests;
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "server") std::cin >> serverPrio >> cs >> ts;
        else if (kind == "task") {
            Periodic p;
            std::cin >> p.name >> p.prio >> p.c >> p.t;
            tasks.push_back(p);
        } else if (kind == "request") {
            Request r;
            std::cin >> r.name >> r.arrival >> r.remaining;
            requests.push_back(r);
        } else if (kind == "horizon") std::cin >> horizon;
    }
    std::deque<std::size_t> queue;
    std::size_t nextReq = 0;
    long budget = 0, busy = 0;
    for (long t = 0; t < horizon; ++t) {
        while (nextReq < requests.size() && requests[nextReq].arrival == t) queue.push_back(nextReq++);
        for (Periodic& p : tasks) {
            if (t % p.t != 0) continue;
            for (const auto& [idx, rem] : p.jobs)
                if (t > 0 && idx == t / p.t - 1) std::cout << t << ": " << p.name << " job " << idx << " missed\n";
            p.jobs.push_back({t / p.t, p.c});
        }
        if (t % ts == 0) budget = queue.empty() ? 0 : cs;
        int bestPrio = -1;
        Periodic* best = nullptr;
        bool server = false;
        for (Periodic& p : tasks)
            if (!p.jobs.empty() && p.prio > bestPrio) { bestPrio = p.prio; best = &p; }
        if (budget > 0 && !queue.empty() && serverPrio > bestPrio) server = true;
        if (server) {
            ++busy;
            --budget;
            Request& r = requests[queue.front()];
            if (--r.remaining == 0) {
                r.finish = t + 1;
                std::cout << t + 1 << ": " << r.name << " done R=" << r.finish - r.arrival << '\n';
                queue.pop_front();
                if (queue.empty()) budget = 0;
            }
        } else if (best) {
            if (--best->jobs.front().second == 0) best->jobs.pop_front();
        }
    }
    for (const Request& r : requests) {
        if (r.finish < 0) std::cout << r.name << ": unfinished\n";
        else std::cout << r.name << ": R=" << r.finish - r.arrival << '\n';
    }
    std::cout << "server busy " << busy << " of " << horizon << '\n';
}
```

```hint
The server is just one more candidate in the priority comparison, eligible only while it has budget and the
queue isn't empty. Everything special about a polling server is in step 3 (replenish only if there is work)
and at the end of step 5 (lose the budget when the queue empties).
```

```stdin
server 3 2 5
task ctrl 4 1 4
task log 1 3 10
request cmd1 1 1
request cmd2 2 3
request cmd3 12 1
horizon 25
```

```expected
6: cmd1 done R=5
12: cmd2 done R=10
16: cmd3 done R=4
cmd1: R=5
cmd2: R=10
cmd3: R=4
server busy 5 of 25
```

```stdin
server 1 3 6
task hi 5 2 6
request a 0 2
request b 1 2
request c 7 1
horizon 20
```

```expected
4: a done R=4
9: b done R=8
10: c done R=3
a: R=4
b: R=8
c: R=3
server busy 5 of 20
```

```stdin
server 9 1 4
task t 2 3 4
request x 0 3
request y 5 1
horizon 16
```

```expected hidden
9: x done R=9
13: y done R=8
x: R=9
y: R=8
server busy 4 of 16
```

```stdin
server 2 1 10
task big 1 9 10
request r 3 1
horizon 12
```

```expected hidden
11: r done R=8
r: R=8
server busy 1 of 12
```
:::

:::exercise Preemption thresholds {hard}
ThreadX and several automotive kernels support **preemption-threshold** scheduling: each task has a priority
and a threshold at least as high. Once a task starts running, only tasks with a priority **higher than its
threshold** can preempt it. Thresholds equal to priorities give fully preemptive scheduling; thresholds at
the maximum give non-preemptive scheduling; values in between trade responsiveness for fewer preemptions and
less stack. Simulate it.

**Input:** one task per line, `NAME C T PRIO THRESHOLD` (`THRESHOLD >= PRIO`, priorities distinct, larger is
higher), then `horizon H`. Jobs are released at `0, T, 2T, ...` with deadline at the next release.

**Each time unit `t` from 0 to `H - 1`:**

1. Releases; a job still unfinished at its deadline is reported as `t: NAME job K missed` (in task input
   order) and continues running later.
2. If a job is running (started and not finished), find the ready job with the highest priority among the
   *other* tasks: if its priority is greater than the running job's **threshold**, it preempts (the
   preempted job keeps its progress and waits). Otherwise the running job continues.
3. If no job is running, the highest-priority ready job starts (or resumes).
4. The running job executes one unit; if it finishes, it stops running. A task's jobs run in release order.

**Output:** the miss lines, then for each task a row `NAME |...|` with `#` for every unit it ran and `.`
otherwise, then `NAME: worst R=X, preemptions P` per task (worst response of completed jobs, `-` if none;
`P` counts how many times one of its jobs was preempted). Finally `total preemptions N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string name;
    while (std::cin >> name) {
    }
}
```

```cpp solution
#include <algorithm>
#include <deque>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Task {
    std::string name;
    long c, t;
    int prio, threshold;
    std::deque<std::pair<long, long>> jobs;   // (index, remaining)
    std::string row;
    long worst = -1, preempted = 0;
};

int main() {
    std::vector<Task> tasks;
    std::string first;
    long horizon = 0;
    while (std::cin >> first) {
        if (first == "horizon") { std::cin >> horizon; break; }
        Task k;
        k.name = first;
        std::cin >> k.c >> k.t >> k.prio >> k.threshold;
        tasks.push_back(k);
    }
    int running = -1;
    long total = 0;
    for (long t = 0; t < horizon; ++t) {
        for (Task& k : tasks) {
            if (t % k.t != 0) continue;
            for (const auto& [idx, rem] : k.jobs)
                if (t > 0 && idx == t / k.t - 1) std::cout << t << ": " << k.name << " job " << idx << " missed\n";
            k.jobs.push_back({t / k.t, k.c});
        }
        int best = -1;
        for (std::size_t i = 0; i < tasks.size(); ++i) {
            if (static_cast<int>(i) == running || tasks[i].jobs.empty()) continue;
            if (best < 0 || tasks[i].prio > tasks[static_cast<std::size_t>(best)].prio) best = static_cast<int>(i);
        }
        if (running >= 0) {
            if (best >= 0 && tasks[static_cast<std::size_t>(best)].prio > tasks[static_cast<std::size_t>(running)].threshold) {
                ++tasks[static_cast<std::size_t>(running)].preempted;
                ++total;
                running = best;
            }
        } else {
            running = best;
        }
        for (std::size_t i = 0; i < tasks.size(); ++i) tasks[i].row += static_cast<int>(i) == running ? '#' : '.';
        if (running >= 0) {
            Task& k = tasks[static_cast<std::size_t>(running)];
            if (--k.jobs.front().second == 0) {
                k.worst = std::max(k.worst, t + 1 - k.jobs.front().first * k.t);
                k.jobs.pop_front();
                running = -1;
            }
        }
    }
    for (const Task& k : tasks) std::cout << k.name << " |" << k.row << "|\n";
    for (const Task& k : tasks) {
        std::cout << k.name << ": worst R=";
        if (k.worst < 0) std::cout << '-';
        else std::cout << k.worst;
        std::cout << ", preemptions " << k.preempted << '\n';
    }
    std::cout << "total preemptions " << total << '\n';
}
```

```hint
The only state beyond the job queues is "which task is running". When it finishes a job, it stops running,
so the next unit picks purely by priority, even if the same task has another job waiting.
```

```hint
Try the same task set three times: thresholds equal to priorities, thresholds all at the highest priority,
and something in between. The preemption counts and the worst responses move in opposite directions.
```

```stdin
A 1 4 3 3
B 2 6 2 2
C 3 12 1 1
horizon 12
```

```expected
A |#...#...#...|
B |.##...##....|
C |...#.#...#..|
A: worst R=1, preemptions 0
B: worst R=3, preemptions 0
C: worst R=10, preemptions 2
total preemptions 2
```

```stdin
A 1 4 3 3
B 2 6 2 3
C 3 12 1 3
horizon 12
```

```expected
A |#.....#..#..|
B |.##....##...|
C |...###......|
A: worst R=3, preemptions 0
B: worst R=3, preemptions 0
C: worst R=6, preemptions 0
total preemptions 0
```

```stdin
A 1 4 3 3
B 2 6 2 2
C 3 12 1 2
horizon 12
```

```expected
A |#...#...#...|
B |.##....#.#..|
C |...#.##.....|
A: worst R=1, preemptions 0
B: worst R=4, preemptions 1
C: worst R=7, preemptions 1
total preemptions 2
```

```stdin
hi 1 3 5 5
mid 2 8 3 4
lo 4 12 1 3
horizon 24
```

```expected hidden
hi |#..#..#..#..#..#..#..#..|
mid |.##.......##....##......|
lo |....##.##....##....##...|
hi: worst R=1, preemptions 0
mid: worst R=4, preemptions 0
lo: worst R=9, preemptions 2
total preemptions 2
```

```stdin
x 2 5 2 2
y 3 5 1 2
horizon 15
```

```expected hidden
x |##...##...##...|
y |..###..###..###|
x: worst R=2, preemptions 0
y: worst R=5, preemptions 0
total preemptions 0
```
:::
