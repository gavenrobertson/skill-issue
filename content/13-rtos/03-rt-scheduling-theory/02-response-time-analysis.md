---
title: Response-Time Analysis
summary: The critical instant, exact response-time analysis with the fixed-point iteration R = C + sum of ceil(R/T_j) C_j in integer arithmetic, why it converges, what it proves, and Audsley's optimal priority assignment algorithm.
---

## The worst case is when everything arrives at once

The utilization bounds of the last lesson are quick but pessimistic. **Response-time analysis** (RTA)
computes, for each task, its exact **worst-case response time** `R_i`, and the task set is schedulable
exactly when `R_i <= D_i` for every task.

It rests on Liu and Layland's **critical instant** theorem: under fixed-priority preemptive scheduling, a
task's longest response time occurs when one of its jobs is released **at the same time as a job of every
higher-priority task**, and those tasks then release jobs as fast as they can. Any other alignment gives
the higher-priority tasks less opportunity to interfere. So we only need to analyze that one scenario.

## The recurrence

Take task `i`, released at the critical instant at time 0. By time `R` it must have received its own
`C_i`, plus all the CPU time of higher-priority jobs released in `[0, R)`. A higher-priority task `j`
releases `ceil(R / T_j)` jobs in that window, each needing `C_j`. The response time is the smallest `R > 0`
that satisfies:

```text
R_i = C_i + sum over j in hp(i) of ceil(R_i / T_j) * C_j
```

`R_i` appears on both sides, so it is solved by **fixed-point iteration** (Joseph and Pandya, 1986; Audsley
et al., 1993):

```text
R(0)   = C_i
R(k+1) = C_i + sum of ceil(R(k) / T_j) * C_j
stop when R(k+1) == R(k)  -> R_i = R(k)       (schedulable if <= D_i)
  or when R(k+1) > D_i     -> deadline miss
```

The sequence never decreases (the right side grows with `R`), and it is bounded when the utilization of
the tasks involved is below 1, so it terminates. Everything is integers; `ceil(a / b)` for positive
integers is `(a + b - 1) / b`. No floating point is involved anywhere, which is part of why RTA is used for
certification.

```cpp run
#include <cstdio>
#include <vector>

struct Task { const char* name; long c, t, d; };

long ceil_div(long a, long b) { return (a + b - 1) / b; }

int main() {
    // Priority order: index 0 is the highest. U = 0.833: both closed-form tests give up on this set.
    std::vector<Task> tasks = {{"t1", 1, 4, 4}, {"t2", 2, 6, 6}, {"t3", 3, 12, 12}};
    for (std::size_t i = 0; i < tasks.size(); ++i) {
        long r = tasks[i].c, next = 0;
        std::printf("%s: R = %ld", tasks[i].name, r);
        for (;;) {
            next = tasks[i].c;
            for (std::size_t j = 0; j < i; ++j) next += ceil_div(r, tasks[j].t) * tasks[j].c;
            if (next == r || next > tasks[i].d) break;
            r = next;
            std::printf(" -> %ld", r);
        }
        if (next > tasks[i].d) std::printf(" -> %ld > D = %ld: MISS\n", next, tasks[i].d);
        else std::printf("  (fixed point, D = %ld: ok)\n", tasks[i].d);
    }
}
```

```output
t1: R = 1  (fixed point, D = 4: ok)
t2: R = 2 -> 3  (fixed point, D = 6: ok)
t3: R = 3 -> 6 -> 7 -> 9 -> 10  (fixed point, D = 12: ok)
```

`t3`'s worst response is 10, within its deadline of 12. The set is schedulable, although its utilization is
above both bounds of the previous lesson.

## What RTA proves, and what it assumes

RTA is **exact** (necessary and sufficient) for the model: independent, preemptive, fixed-priority tasks
with `D_i <= T_i`, synchronous release possible, zero overheads. If it says `R_3 = 10`, there really is a
scenario with response time 10, and none longer. In practice you extend it with the terms real systems
need, covered in later lessons: **blocking** from shared resources, **release jitter**, and the kernel's
own **overheads** (context switch time is often added to each `C`, and the tick handler modelled as the
highest-priority task).

The answers are only as good as the `C` values. An RTA result with measured WCETs is evidence; with
statically bounded WCETs it is a proof.

## Optimal priority assignment

RM (shortest period first) is optimal when `D = T`, and deadline-monotonic (next lesson) when `D <= T`. When
the model gets richer, for example with release jitter, these simple rules can fail where another priority
order succeeds, and trying all `n!` orders is hopeless beyond a handful of tasks.

**Audsley's algorithm** (1991) finds a feasible order whenever one exists, with at most `n(n+1)/2` tests. It
fills priorities from the **lowest** up:

```text
unassigned = all tasks
for level = lowest .. highest:
    find a task in unassigned that meets its deadline when every OTHER unassigned task
    has a higher priority than it
    if none: no feasible priority assignment exists
    give it this level; remove it from unassigned
```

It works because of a property RTA has: a task's response time depends on **which** tasks are above it,
not on their order among themselves. So when testing a candidate for the lowest free level, "all others are
higher" is exactly its final situation, and if several candidates pass, picking any of them can't hurt the
others (each one only removes interference from the remaining tasks).

:::quiz
Task `i` has `C_i = 2` and one higher-priority task with `C = 1`, `T = 3`. What is `R_i`?

- [ ] 2
- [x] 3
- [ ] 4
- [ ] 5

`R = 2 -> 2 + ceil(2/3)*1 = 3 -> 2 + ceil(3/3)*1 = 3`. Fixed point: 3. The higher-priority job released at
time 3 comes exactly when task `i` is done, so it doesn't interfere.
:::

:::quiz
Why does RTA only need to analyze the case where all tasks are released at time 0?

- [ ] Because tasks are always released together in practice
- [x] Because that alignment (the critical instant) maximizes the interference from higher-priority tasks
- [ ] Because the hyperperiod starts at 0
- [ ] Because the analysis would not converge otherwise

The critical instant theorem says the worst case for each task occurs when it is released together with
all higher-priority tasks. (With fixed offsets that alignment may never occur, and RTA is then pessimistic.)
:::

:::exercise Interference in a window {easy}
Compute how much higher-priority work can arrive in a window starting at a critical instant.

**Input:** the first line is the window length `W`. Each following line is a higher-priority task `NAME C T`.

**Output:** for each task, `NAME: K releases, I time` where `K = ceil(W / T)` and `I = K * C`; then
`total interference X` and, with `X` compared to `W`, either `window is fully used` (if `X >= W`) or
`idle time in window at least W - X` (print the number).

```cpp starter
#include <iostream>
#include <string>

int main() {
    long w;
    std::cin >> w;
    std::string name;
    long c, t;
    while (std::cin >> name >> c >> t) {
        std::cout << name << ": " << w / t << " releases\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    long w;
    std::cin >> w;
    std::string name;
    long c, t, total = 0;
    while (std::cin >> name >> c >> t) {
        long k = (w + t - 1) / t;
        total += k * c;
        std::cout << name << ": " << k << " releases, " << k * c << " time\n";
    }
    std::cout << "total interference " << total << '\n';
    if (total >= w) std::cout << "window is fully used\n";
    else std::cout << "idle time in window at least " << w - total << '\n';
}
```

```hint
A job released at time 0 counts, and so does one released at any time strictly before `W`: that's
`ceil(W / T)` jobs, which is `(W + T - 1) / T` in integer arithmetic.
```

```stdin
10
a 1 4
b 2 5
```

```expected
a: 3 releases, 3 time
b: 2 releases, 4 time
total interference 7
idle time in window at least 3
```

```stdin
12
x 1 3
y 2 4
z 1 12
```

```expected
x: 4 releases, 4 time
y: 3 releases, 6 time
z: 1 releases, 1 time
total interference 11
idle time in window at least 1
```

```stdin
1
fast 1 1000
```

```expected hidden
fast: 1 releases, 1 time
total interference 1
window is fully used
```
:::

:::exercise Response-time analysis {medium}
Implement exact response-time analysis for fixed-priority tasks.

**Input:** one task per line, `NAME C T D`, in priority order (the first line has the highest priority).
`D <= T`.

**Rules:** for each task iterate `R(0) = C`, `R(k+1) = C + sum over higher-priority tasks of
ceil(R(k) / T_j) * C_j`, in integers, until `R(k+1) == R(k)` (converged) or `R(k+1) > D` (miss).

**Output:** for each task, `NAME: R=X after K iterations` when it converged, where `K` is the number of
times the formula was evaluated (including the final one that confirmed the fixed point), or
`NAME: R>D (R=X after K iterations)` when it missed, with `X` the first value that exceeded `D`. The last
line is `schedulable` or `not schedulable`. Keep analyzing the remaining tasks after a miss.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string name;
    long c, t, d;
    while (std::cin >> name >> c >> t >> d) {
        std::cout << name << ": R=" << c << '\n';
    }
}
```

```cpp solution
#include <iostream>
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
    bool ok = true;
    for (std::size_t i = 0; i < tasks.size(); ++i) {
        long r = tasks[i].c;
        int iterations = 0;
        for (;;) {
            long next = tasks[i].c;
            for (std::size_t j = 0; j < i; ++j) next += (r + tasks[j].t - 1) / tasks[j].t * tasks[j].c;
            ++iterations;
            if (next > tasks[i].d) {
                std::cout << tasks[i].name << ": R>D (R=" << next << " after " << iterations << " iterations)\n";
                ok = false;
                break;
            }
            if (next == r) {
                std::cout << tasks[i].name << ": R=" << r << " after " << iterations << " iterations\n";
                break;
            }
            r = next;
        }
    }
    std::cout << (ok ? "schedulable" : "not schedulable") << '\n';
}
```

```hint
For the highest-priority task there are no interfering tasks: the first evaluation gives `C` again, so it
converges after 1 iteration with `R = C`.
```

```stdin
t1 1 4 4
t2 2 6 6
t3 3 12 12
```

```expected
t1: R=1 after 1 iterations
t2: R=3 after 2 iterations
t3: R=10 after 5 iterations
schedulable
```

```stdin
a 2 5 5
b 4 7 7
```

```expected
a: R=2 after 1 iterations
b: R>D (R=8 after 2 iterations)
not schedulable
```

```stdin
h 3 10 5
m 4 20 20
l 5 40 40
x 6 100 30
```

```expected
h: R=3 after 1 iterations
m: R=7 after 2 iterations
l: R=15 after 3 iterations
x: R=28 after 4 iterations
schedulable
```

```stdin
p 1 2 2
q 1 4 4
r 1 8 8
s 1 16 16
```

```expected hidden
p: R=1 after 1 iterations
q: R=2 after 2 iterations
r: R=4 after 3 iterations
s: R=8 after 5 iterations
schedulable
```
:::

:::exercise Audsley's optimal priority assignment {hard}
Use Audsley's algorithm to find a feasible priority order for tasks with **release jitter**, a case where
deadline-monotonic order is not always optimal.

**Input:** one task per line: `NAME C T D J` with `D <= T` and jitter `J >= 0` (a job may become ready up to
`J` after its nominal release).

**Schedulability of task `i` given a set `HP` of higher-priority tasks:** iterate
`w(0) = C_i`, `w(k+1) = C_i + sum over j in HP of ceil((w(k) + J_j) / T_j) * C_j` until it converges; the
response time is `R_i = w + J_i`. The task is schedulable if `R_i <= D_i`; stop iterating as soon as
`w(k+1) + J_i > D_i` (unschedulable).

**Output:**

1. `DM: ` followed by the task names in deadline-monotonic order (ascending `D`, ties in input order), then
   ` -> schedulable` or ` -> fails at NAME` (the first task, from highest priority, that is unschedulable
   with all tasks before it in this order as higher priority).
2. Audsley's algorithm, from the lowest priority level up; at each level try the unassigned tasks **in input
   order** and pick the first that is schedulable when all other unassigned tasks are higher priority. For
   each level print `level L: NAME (R=X)`, with levels numbered `0` for the lowest. If no task fits, print
   `level L: none fits` and then `no feasible priority assignment`, and stop.
3. If all levels were assigned: `order: ` with the names from highest to lowest priority.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string name;
    long c, t, d, j;
    while (std::cin >> name >> c >> t >> d >> j) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

struct Task {
    std::string name;
    long c, t, d, j;
};

std::vector<Task> tasks;

// Response time of task i with the given higher-priority set, or -1 if it misses its deadline.
long response(std::size_t i, const std::vector<std::size_t>& hp) {
    const Task& me = tasks[i];
    long w = me.c;
    for (;;) {
        long next = me.c;
        for (std::size_t j : hp) next += (w + tasks[j].j + tasks[j].t - 1) / tasks[j].t * tasks[j].c;
        if (next + me.j > me.d) return -1;
        if (next == w) return w + me.j;
        w = next;
    }
}

int main() {
    std::string name;
    long c, t, d, j;
    while (std::cin >> name >> c >> t >> d >> j) tasks.push_back({name, c, t, d, j});

    std::vector<std::size_t> dm(tasks.size());
    for (std::size_t i = 0; i < dm.size(); ++i) dm[i] = i;
    std::stable_sort(dm.begin(), dm.end(), [](std::size_t a, std::size_t b) { return tasks[a].d < tasks[b].d; });
    std::cout << "DM:";
    for (std::size_t i : dm) std::cout << ' ' << tasks[i].name;
    std::string fail;
    for (std::size_t k = 0; k < dm.size() && fail.empty(); ++k) {
        std::vector<std::size_t> hp(dm.begin(), dm.begin() + static_cast<long>(k));
        if (response(dm[k], hp) < 0) fail = tasks[dm[k]].name;
    }
    std::cout << (fail.empty() ? " -> schedulable" : " -> fails at " + fail) << '\n';

    std::vector<std::size_t> unassigned = dm;
    std::sort(unassigned.begin(), unassigned.end());   // input order
    std::vector<std::size_t> lowToHigh;
    for (std::size_t level = 0; level < tasks.size(); ++level) {
        bool placed = false;
        for (std::size_t idx = 0; idx < unassigned.size(); ++idx) {
            std::size_t cand = unassigned[idx];
            std::vector<std::size_t> hp;
            for (std::size_t other : unassigned)
                if (other != cand) hp.push_back(other);
            long r = response(cand, hp);
            if (r >= 0) {
                std::cout << "level " << level << ": " << tasks[cand].name << " (R=" << r << ")\n";
                lowToHigh.push_back(cand);
                unassigned.erase(unassigned.begin() + static_cast<long>(idx));
                placed = true;
                break;
            }
        }
        if (!placed) {
            std::cout << "level " << level << ": none fits\nno feasible priority assignment\n";
            return 0;
        }
    }
    std::cout << "order:";
    for (auto it = lowToHigh.rbegin(); it != lowToHigh.rend(); ++it) std::cout << ' ' << tasks[*it].name;
    std::cout << '\n';
}
```

```hint
Write one function `response(task, higherPrioritySet)` that returns the response time or "miss". Both the
DM check and Audsley's algorithm are just different ways of calling it.
```

```hint
Jitter enters twice: the *interfering* task's jitter `J_j` inside the ceiling (its jobs can bunch up), and
the analyzed task's own `J_i` added to the result.
```

```stdin
a 1 7 4 3
b 4 17 9 0
c 1 5 3 0
```

```expected
DM: c a b -> fails at a
level 0: b (R=8)
level 1: c (R=2)
level 2: a (R=4)
order: a c b
```

```stdin
x 1 4 4 0
y 2 6 6 0
z 3 12 12 0
```

```expected
DM: x y z -> schedulable
level 0: z (R=10)
level 1: x (R=3)
level 2: y (R=2)
order: y x z
```

```stdin
p 3 6 4 0
q 3 6 4 0
```

```expected
DM: p q -> fails at q
level 0: none fits
no feasible priority assignment
```

```stdin
t1 3 12 6 0
t2 1 9 6 4
t3 2 20 15 8
t4 1 30 30 0
```

```expected hidden
DM: t1 t2 t3 t4 -> fails at t2
level 0: t4 (R=8)
level 1: t3 (R=15)
level 2: t1 (R=4)
level 3: t2 (R=5)
order: t2 t1 t3 t4
```

```stdin
only 5 10 10 4
```

```expected hidden
DM: only -> schedulable
level 0: only (R=9)
order: only
```
:::
