---
title: A Discrete-Event Scheduler Simulator
summary: Why simulate schedules, how a discrete-event simulator advances time from event to event, the tie-breaking rules that make it deterministic, drawing a Gantt chart, detecting deadline misses, and what simulation can and cannot prove.
---

## Why simulate

Analysis gives bounds; a **simulator** shows the actual schedule. It answers questions analysis can't easily
answer (what happens with these exact offsets? how does EDF behave when overloaded?), and it checks the
analysis itself: if the simulated response time of a task ever exceeds the RTA bound, one of them has a bug.
Scheduling tools used in industry and research are built around exactly this kind of simulator.

For **synchronous periodic** tasks with integer parameters and `D <= T`, the schedule repeats every
hyperperiod, and the synchronous release is the critical instant, so simulating `[0, H)` sees every
situation that can occur. With offsets, simulate `[0, max offset + 2H)`. A simulator can't prove anything
about sporadic arrivals or execution times shorter than the WCET (scheduling anomalies exist on some
platforms), so it complements analysis rather than replacing it.

## Discrete-event simulation

Stepping one time unit at a time is simple and fine for small horizons, but it wastes work when nothing
happens for long stretches. A **discrete-event** simulator jumps from one event to the next. Between two
events nothing changes: the same job runs (or the CPU idles). The events are:

- a **release**: the next job of some task arrives;
- a **completion**: the running job's remaining time runs out;
- a **deadline**: an unfinished job's absolute deadline passes.

The core loop:

```text
now = 0
loop:
    next = min(next release time, now + remaining time of the running job, next deadline, horizon)
    charge (next - now) to the running job (or to idle); now = next
    process everything that happens at `now`, in a fixed order
    choose the job to run
```

## Determinism: say exactly what happens at the same instant

Many things happen at the same time in a schedule with integer parameters, and the order matters. A
simulator must state its rules, and this module's simulators use these:

1. **Completions first.** A job whose remaining time reaches 0 at `now` completes at `now`.
2. **Deadlines next.** A job that completes exactly at its deadline has **met** it. Any job still unfinished
   when `now` reaches its absolute deadline has missed it.
3. **Releases next,** in task order.
4. **Then the scheduling decision**, with all of the above already applied. Fixed priority: the highest
   priority ready job wins; jobs of the same task run in release order. EDF: earliest absolute deadline,
   ties broken by task order, then by release order.

## A fixed-priority simulator with a Gantt chart

```cpp run
#include <algorithm>
#include <cstdio>
#include <numeric>
#include <string>
#include <vector>

struct Task { char name; long c, t; };
struct Job { std::size_t task; long release, remaining; };

int main() {
    std::vector<Task> tasks = {{'A', 1, 4}, {'B', 2, 6}, {'C', 3, 12}};   // priority order
    long h = 1;
    for (const Task& k : tasks) h = std::lcm(h, k.t);
    std::vector<std::string> rows(tasks.size(), std::string(static_cast<std::size_t>(h), '.'));
    std::vector<Job> ready;
    std::vector<long> worst(tasks.size(), 0);
    long now = 0;
    while (now < h) {
        for (std::size_t i = 0; i < tasks.size(); ++i)                       // releases at `now`
            if (now % tasks[i].t == 0) ready.push_back({i, now, tasks[i].c});
        // highest priority = lowest task index; same task: earliest release (stable order)
        auto best = std::min_element(ready.begin(), ready.end(), [](const Job& a, const Job& b) {
            return a.task != b.task ? a.task < b.task : a.release < b.release;
        });
        long nextRelease = h;
        for (const Task& k : tasks) nextRelease = std::min(nextRelease, (now / k.t + 1) * k.t);
        if (best == ready.end()) { now = nextRelease; continue; }              // idle until next release
        long until = std::min(nextRelease, now + best->remaining);
        for (long x = now; x < until; ++x) rows[best->task][static_cast<std::size_t>(x)] = '#';
        best->remaining -= until - now;
        now = until;
        if (best->remaining == 0) {
            worst[best->task] = std::max(worst[best->task], now - best->release);
            ready.erase(best);
        }
    }
    for (std::size_t i = 0; i < tasks.size(); ++i)
        std::printf("%c |%s| worst R = %ld\n", tasks[i].name, rows[i].c_str(), worst[i]);
}
```

```output
A |#...#...#...| worst R = 1
B |.##...##....| worst R = 3
C |...#.#...#..| worst R = 10
```

The simulated worst response of C is 10: exactly the RTA result for this set from the response-time lesson,
which is what the critical instant theorem predicts for a synchronous release.

## Deadline misses and what to do with a late job

When a job misses its deadline, the system (and the simulator) needs a policy:

- **continue**: the late job keeps running and finishes late; later jobs of the same task queue behind it.
  This is what a plain RTOS does, and it can make a temporary overload last a long time.
- **abort** (or *skip*): the late job is discarded at its deadline. Right for firm deadlines (a stale video
  frame), and it stops the backlog from growing.

Both are useful to simulate: the first shows how far an overload propagates, the second how many results are
lost.

:::quiz
Under the simulator rules above, a job with absolute deadline 20 has its last unit of execution from 19 to
20. Did it miss its deadline?

- [ ] Yes, it was still running at 20
- [x] No: completions are processed before deadline checks, so it completed at 20
- [ ] It depends on whether another job is released at 20
- [ ] Only under EDF

The rules process completions first. A job that completes exactly at its deadline has met it.
:::

:::quiz
Why is simulating one hyperperiod from a synchronous release enough to find every task's worst-case response
time, for periodic tasks with `D <= T` under fixed priorities?

- [x] The synchronous release is the critical instant, and the schedule repeats every hyperperiod
- [ ] Because every task runs exactly once per hyperperiod
- [ ] Because jitter is zero at the hyperperiod boundary
- [ ] It isn't: you need two hyperperiods

The worst case of each task happens at the critical instant, which is time 0 in a synchronous simulation,
and everything after one hyperperiod repeats. With offsets or `D > T` this argument no longer holds as is.
:::

:::exercise Fixed-priority Gantt chart {medium}
Simulate synchronous periodic tasks under preemptive fixed-priority scheduling over one hyperperiod and draw
the schedule.

**Input:** one task per line, `NAME C T`, in priority order (first is highest). Deadlines are implicit
(`D = T`); the hyperperiod is at most 200.

**Rules:** jobs are released at `0, T, 2T, ...`. At each time unit, the highest-priority task with an
unfinished job runs it (a task's jobs run in release order). A job that is still unfinished at its deadline
(the next release) **continues** running later, and the newly released job waits behind it.

**Output:**

- a ruler line: 6 spaces, then for each time unit `t` the digit `t % 10`;
- one row per task: the name padded with spaces to 5 characters, a space, then per time unit `#` if the task
  runs, `-` if it has an unfinished released job but doesn't run, `.` otherwise;
- one line per deadline miss, in time order (ties in task order): `miss: NAME job K at D` (jobs numbered
  from 0, `D` the deadline);
- for a job still unfinished at the end of the hyperperiod: `unfinished: NAME job K`;
- finally `misses: N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string name;
    long c, t;
    while (std::cin >> name >> c >> t) {
    }
    std::cout << "misses: 0\n";
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <numeric>
#include <string>
#include <utility>
#include <vector>

struct Task {
    std::string name;
    long c, t;
    std::deque<std::pair<long, long>> jobs;   // (job index, remaining)
    std::string row;
};

int main() {
    std::vector<Task> tasks;
    std::string name;
    long c, t;
    while (std::cin >> name >> c >> t) tasks.push_back({name, c, t, {}, ""});
    long h = 1;
    for (const Task& k : tasks) h = std::lcm(h, k.t);
    std::vector<std::string> misses;
    long missCount = 0;
    for (long now = 0; now < h; ++now) {
        for (Task& k : tasks) {
            if (now % k.t != 0) continue;
            // job now/T - 1 is due now: still queued means it missed
            for (const auto& [idx, rem] : k.jobs)
                if (now > 0 && idx == now / k.t - 1) {
                    misses.push_back("miss: " + k.name + " job " + std::to_string(idx) + " at " + std::to_string(now));
                    ++missCount;
                }
            k.jobs.push_back({now / k.t, k.c});
        }
        bool ran = false;
        for (Task& k : tasks) {
            if (!ran && !k.jobs.empty()) {
                k.row += '#';
                ran = true;
                if (--k.jobs.front().second == 0) k.jobs.pop_front();
            } else {
                k.row += k.jobs.empty() ? '.' : '-';
            }
        }
    }
    std::string ruler = "      ";
    for (long x = 0; x < h; ++x) ruler += static_cast<char>('0' + x % 10);
    std::cout << ruler << '\n';
    for (const Task& k : tasks) {
        std::string label = k.name;
        while (label.size() < 5) label += ' ';
        std::cout << label << ' ' << k.row << '\n';
    }
    // jobs due exactly at the end of the hyperperiod are checked here
    for (const Task& k : tasks)
        for (const auto& [idx, rem] : k.jobs)
            if ((idx + 1) * k.t == h) {
                misses.push_back("miss: " + k.name + " job " + std::to_string(idx) + " at " + std::to_string(h));
                ++missCount;
            }
    for (const std::string& m : misses) std::cout << m << '\n';
    for (const Task& k : tasks)
        for (const auto& [idx, rem] : k.jobs) std::cout << "unfinished: " << k.name << " job " << idx << '\n';
    std::cout << "misses: " << missCount << '\n';
}
```

```hint
Step one time unit at a time: release jobs at `now`, then give the unit to the first task (in priority
order) that has a pending job. Keep each task's pending jobs in a queue of `(index, remaining)`.
```

```hint
A job `K` of a task misses its deadline if it is still in the queue when the release of job `K + 1` (time
`(K + 1) * T`) is processed. The deadline of the last jobs coincides with the end of the hyperperiod: check
those after the loop.
```

```stdin
A 1 4
B 2 6
C 3 12
```

```expected
      012345678901
A     #...#...#...
B     -##...##....
C     ---#-#---#..
misses: 0
```

```stdin
fast 2 5
slow 4 7
```

```expected
      01234567890123456789012345678901234
fast  ##...##...##...##...##...##...##...
slow  --###--###--###--###.-###--###--##.
miss: slow job 0 at 7
misses: 1
```

```stdin
x 3 4
y 2 8
```

```expected hidden
      01234567
x     ###.###.
y     ---#---#
misses: 0
```
:::

:::exercise EDF simulator with deadline misses {hard}
Write a deterministic EDF simulator with release offsets and a choice of overload policy.

**Input:** the first line is `horizon H policy P` with `P` either `continue` or `abort`. Each following line
is a task `NAME C T D O` (execution time, period, relative deadline, offset); task order is input order.
Job `k` (from 0) of a task is released at `O + k * T` with absolute deadline `O + k * T + D`.

**Simulation,** at each integer time `t` from 0 to `H` (stepping one unit at a time is fine):

1. **Completions:** the running job that has just finished its last unit completes at `t`. Print
   `t: NAME#k done R=X` (`X` = `t` minus the release time).
2. **Deadlines:** each unfinished job with absolute deadline `t` misses: print `t: NAME#k missed` (task order).
   Under `abort` the job is removed; under `continue` it remains (and isn't reported again).
3. If `t == H`, stop.
4. **Releases** at `t`, in task order.
5. **Decision:** the candidate is the ready job with the earliest absolute deadline, ties broken by task
   order, then by job index. If a job is running and the candidate's deadline is **not strictly earlier**
   than the running job's deadline, the running job continues. Otherwise the candidate runs. Whenever the
   running job changes, print `t: NAME#k runs`, or `t: idle` when the CPU becomes idle (only when changing
   from a job to no job). At `t = 0` with nothing ready, print nothing.
6. The chosen job (if any) executes during `[t, t + 1)`.

**Output:** the event lines, then for each task: `NAME: released R, done D, missed M, worst W` where `W` is
the largest response time of a completed job (`-` if none).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w, policy;
    long horizon;
    std::cin >> w >> horizon >> w >> policy;
    std::string name;
    long c, t, d, o;
    while (std::cin >> name >> c >> t >> d >> o) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Task {
    std::string name;
    long c, t, d, o;
    long released = 0, done = 0, missed = 0, worst = -1;
};

struct Job {
    std::size_t task;
    long index, release, deadline, remaining;
    bool missed = false;
};

int main() {
    std::string w, policy;
    long horizon;
    std::cin >> w >> horizon >> w >> policy;
    std::vector<Task> tasks;
    Task k;
    while (std::cin >> k.name >> k.c >> k.t >> k.d >> k.o) tasks.push_back(k);
    std::vector<Job> jobs;   // unfinished jobs
    int running = -1;        // index into jobs
    std::pair<long, long> lastId{-1, -1};   // (task, job index) that ran last, or idle
    auto label = [&](const Job& j) { return tasks[j.task].name + "#" + std::to_string(j.index); };
    for (long t = 0;; ++t) {
        // 1. completions
        if (running >= 0 && jobs[static_cast<std::size_t>(running)].remaining == 0) {
            Job& j = jobs[static_cast<std::size_t>(running)];
            Task& task = tasks[j.task];
            std::cout << t << ": " << label(j) << " done R=" << t - j.release << '\n';
            ++task.done;
            task.worst = std::max(task.worst, t - j.release);
            jobs.erase(jobs.begin() + running);
            running = -1;
        }
        // 2. deadlines, in task order (then job index)
        std::vector<std::size_t> due;
        for (std::size_t i = 0; i < jobs.size(); ++i)
            if (jobs[i].deadline == t && !jobs[i].missed) due.push_back(i);
        std::sort(due.begin(), due.end(), [&](std::size_t a, std::size_t b) {
            return jobs[a].task != jobs[b].task ? jobs[a].task < jobs[b].task : jobs[a].index < jobs[b].index;
        });
        for (std::size_t i : due) {
            std::cout << t << ": " << label(jobs[i]) << " missed\n";
            ++tasks[jobs[i].task].missed;
            jobs[i].missed = true;
        }
        if (policy == "abort") {
            for (std::size_t i = jobs.size(); i-- > 0;)
                if (jobs[i].missed) {
                    if (static_cast<int>(i) == running) running = -1;
                    else if (static_cast<int>(i) < running) --running;
                    jobs.erase(jobs.begin() + static_cast<long>(i));
                }
        }
        if (t == horizon) break;
        // 4. releases
        for (std::size_t i = 0; i < tasks.size(); ++i) {
            Task& task = tasks[i];
            if (t >= task.o && (t - task.o) % task.t == 0) {
                long idx = (t - task.o) / task.t;
                jobs.push_back({i, idx, t, t + task.d, task.c});
                ++task.released;
            }
        }
        // 5. decision
        int cand = -1;
        for (std::size_t i = 0; i < jobs.size(); ++i) {
            if (cand < 0) { cand = static_cast<int>(i); continue; }
            const Job& a = jobs[i];
            const Job& b = jobs[static_cast<std::size_t>(cand)];
            if (a.deadline != b.deadline ? a.deadline < b.deadline : a.task != b.task ? a.task < b.task : a.index < b.index)
                cand = static_cast<int>(i);
        }
        int next = running;
        if (running < 0) next = cand;
        else if (cand >= 0 && jobs[static_cast<std::size_t>(cand)].deadline < jobs[static_cast<std::size_t>(running)].deadline) next = cand;
        // compare job identities: the running index is lost after a completion or an abort
        std::pair<long, long> id = next < 0 ? std::pair<long, long>{-1, -1}
                                            : std::pair<long, long>{static_cast<long>(jobs[static_cast<std::size_t>(next)].task),
                                                                    jobs[static_cast<std::size_t>(next)].index};
        if (id != lastId) {
            if (next >= 0) std::cout << t << ": " << label(jobs[static_cast<std::size_t>(next)]) << " runs\n";
            else std::cout << t << ": idle\n";
        }
        lastId = id;
        running = next;
        // 6. execute one unit
        if (running >= 0) --jobs[static_cast<std::size_t>(running)].remaining;
    }
    for (const Task& task : tasks) {
        std::cout << task.name << ": released " << task.released << ", done " << task.done << ", missed " << task.missed << ", worst ";
        if (task.worst < 0) std::cout << '-';
        else std::cout << task.worst;
        std::cout << '\n';
    }
}
```

```hint
Keep the unfinished jobs in a vector and the index of the running one. After a completion or an abort the
running index becomes "none", so the decision step treats the CPU as free and picks the candidate.
```

```hint
The "not strictly earlier" rule means a job with an equal deadline never preempts the running job, even if
it comes from an earlier task. Only the choice of a job for a free CPU uses the full tie-breaking order.
```

```stdin
horizon 14 policy continue
A 2 5 5 0
B 4 7 7 0
```

```expected
0: A#0 runs
2: A#0 done R=2
2: B#0 runs
6: B#0 done R=6
6: A#1 runs
8: A#1 done R=3
8: B#1 runs
12: B#1 done R=5
12: A#2 runs
14: A#2 done R=4
A: released 3, done 3, missed 0, worst 4
B: released 2, done 2, missed 0, worst 6
```

```stdin
horizon 12 policy continue
X 3 4 4 0
Y 3 6 6 0
```

```expected
0: X#0 runs
3: X#0 done R=3
3: Y#0 runs
6: Y#0 done R=6
6: X#1 runs
8: X#1 missed
9: X#1 done R=5
9: X#2 runs
12: X#2 done R=4
12: Y#1 missed
X: released 3, done 3, missed 1, worst 5
Y: released 2, done 1, missed 1, worst 6
```

```stdin
horizon 12 policy abort
X 3 4 4 0
Y 3 6 6 0
```

```expected
0: X#0 runs
3: X#0 done R=3
3: Y#0 runs
6: Y#0 done R=6
6: X#1 runs
8: X#1 missed
8: X#2 runs
11: X#2 done R=3
11: Y#1 runs
12: Y#1 missed
X: released 3, done 2, missed 1, worst 3
Y: released 2, done 1, missed 1, worst 6
```

```stdin
horizon 20 policy continue
p 2 10 10 3
q 2 10 6 0
r 1 5 2 1
```

```expected hidden
0: q#0 runs
1: r#0 runs
2: r#0 done R=1
2: q#0 runs
3: q#0 done R=3
3: p#0 runs
5: p#0 done R=2
5: idle
6: r#1 runs
7: r#1 done R=1
7: idle
10: q#1 runs
11: r#2 runs
12: r#2 done R=1
12: q#1 runs
13: q#1 done R=3
13: p#1 runs
15: p#1 done R=2
15: idle
16: r#3 runs
17: r#3 done R=1
17: idle
p: released 2, done 2, missed 0, worst 2
q: released 2, done 2, missed 0, worst 3
r: released 4, done 4, missed 0, worst 1
```

```stdin
horizon 9 policy abort
long 5 9 4 0
short 1 3 3 1
```

```expected hidden
0: long#0 runs
4: long#0 missed
4: short#0 missed
4: short#1 runs
5: short#1 done R=1
5: idle
7: short#2 runs
8: short#2 done R=1
8: idle
long: released 1, done 0, missed 1, worst -
short: released 3, done 2, missed 1, worst 1
```
:::
