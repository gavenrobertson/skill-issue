---
title: Deadline-Monotonic and EDF
summary: Deadlines shorter than periods and deadline-monotonic priorities, earliest-deadline-first dynamic scheduling and its optimality, the U <= 1 test, the processor demand criterion for constrained deadlines, overload behaviour, and where EDF exists in real kernels.
---

## Deadlines shorter than periods

Often a task must respond faster than it repeats: a sensor read every 100 ms whose actuator command must go
out within 20 ms of the read. That's a **constrained deadline**, `D < T`. Rate-monotonic priorities ignore
`D`, and can then fail where another order works.

**Deadline-monotonic (DM)** assignment (Leung and Whitehead, 1982) gives the highest priority to the task
with the shortest **relative deadline**. For independent periodic tasks with `D <= T` and synchronous
release it is optimal among fixed-priority assignments, the way RM is for `D = T` (RM is DM's special case).
Response-time analysis from the previous lesson applies unchanged: compute `R_i` in DM order and compare
with `D_i`.

## Earliest deadline first

Fixed priorities are a design-time decision. **Earliest deadline first (EDF)** decides at run time: at every
moment, run the ready **job** with the earliest **absolute** deadline. A task's jobs have different
urgencies depending on how close each one's deadline is.

EDF is **optimal** on a single processor (Dertouzos, 1974): for independent preemptible jobs, if any
scheduling algorithm can meet all deadlines, EDF does. For periodic tasks with implicit deadlines
(`D = T`), Liu and Layland proved the exact test:

> A periodic task set with `D_i = T_i` is schedulable under EDF if and only if `U <= 1`.

So EDF can use the CPU fully, where RM may need to leave up to about 30% idle to be safe. The set from the
last lesson's exercise that RM fails (`C=2,T=5` and `C=4,T=7`, `U = 0.971`) runs fine under EDF.

## Constrained deadlines: the processor demand test

With `D < T`, `U <= 1` is still necessary but no longer sufficient. The exact test (Baruah, Rosier and
Howell, 1990) counts **demand**: in any interval of length `t` starting at a synchronous release, the jobs
that are both released and due inside the interval need

```text
h(t) = sum over i of max(0, floor((t - D_i) / T_i) + 1) * C_i
```

of CPU time. The set is EDF-schedulable if and only if `h(t) <= t` for every `t > 0`. Since `h` only changes
at absolute deadlines `t = k T_i + D_i`, it's enough to check those points, up to a bound such as the
hyperperiod plus the largest deadline (tighter bounds exist, which practical tools use).

```cpp run
#include <cstdio>
#include <numeric>
#include <set>
#include <vector>

struct Task { long c, t, d; };

int main() {
    std::vector<Task> tasks = {{2, 5, 4}, {3, 8, 6}, {1, 10, 3}};
    long h = 1, dmax = 0;
    for (const Task& k : tasks) { h = std::lcm(h, k.t); dmax = std::max(dmax, k.d); }
    std::set<long> points;
    for (const Task& k : tasks)
        for (long d = k.d; d <= h + dmax; d += k.t) points.insert(d);
    for (long t : points) {
        long demand = 0;
        for (const Task& k : tasks)
            if (t >= k.d) demand += ((t - k.d) / k.t + 1) * k.c;
        std::printf("t=%2ld demand=%2ld %s\n", t, demand, demand <= t ? "ok" : "VIOLATION");
        if (t >= 19) break;   // print only the start of the list
    }
}
```

```output
t= 3 demand= 1 ok
t= 4 demand= 3 ok
t= 6 demand= 6 ok
t= 9 demand= 8 ok
t=13 demand= 9 ok
t=14 demand=14 ok
t=19 demand=16 ok
```

At `t = 6` and `t = 14` the demand equals the available time: zero slack, but no violation.

## Why fixed priorities still dominate

If EDF is optimal and uses the CPU better, why do FreeRTOS, Zephyr (by default), VxWorks and AUTOSAR OS
schedule by fixed priority?

- **Overload behaviour.** When a fixed-priority system is overloaded (a WCET was underestimated), the
  *lowest*-priority tasks miss their deadlines and the high-priority ones are protected. Under EDF, an
  overloaded job keeps its early deadline and keeps winning, so misses spread to tasks that were never
  overloaded; a single late job can cause a cascade of misses (the "domino effect").
- **Simplicity and predictability.** A priority is a number in the TCB; an O(1) bitmap picks the task. EDF
  needs the ready jobs sorted by deadline, and the "priority" of a task changes all the time, which makes
  traces harder to reason about and interrupts harder to integrate (interrupts are fixed-priority hardware).
- **Tooling and certification**, built around RTA.

EDF does exist in production kernels. Linux has `SCHED_DEADLINE` (EDF combined with a constant bandwidth
server that limits each task to its declared budget, which tames the overload problem). Zephyr has an
optional `CONFIG_SCHED_DEADLINE`, which uses deadlines set with `k_thread_deadline_set()` to order threads
of the **same** static priority.

:::quiz
Two tasks: A with `C=2, T=10, D=3` and B with `C=1, T=4, D=4`. Which order does deadline-monotonic choose?

- [x] A higher than B
- [ ] B higher than A
- [ ] Either; DM only looks at periods
- [ ] DM cannot handle D < T

DM sorts by relative deadline: A (3) before B (4), even though A's period is longer. RM would choose the
opposite order.
:::

:::quiz
Three tasks with `D = T` have `U = 0.98`. Which statement is true?

- [ ] Schedulable under both RM and EDF
- [x] Schedulable under EDF; RM needs an exact test to decide
- [ ] Not schedulable under any algorithm
- [ ] Schedulable under RM, not EDF

`U <= 1` is exact for EDF with implicit deadlines. For RM, 0.98 is above the Liu and Layland bound, so only
response-time analysis can tell.
:::

:::exercise Deadline-monotonic ordering {easy}
Compare the rate-monotonic and deadline-monotonic priority orders of a task set.

**Input:** one task per line: `NAME C T D`.

**Output:**

```text
RM: NAME NAME ...
DM: NAME NAME ...
```

highest priority first (RM sorts by `T`, DM by `D`; ties keep the input order). Then `same order` or
`orders differ at position K: RMNAME vs DMNAME` for the first position (from 1) where they differ.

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
    std::vector<Task> rm = tasks, dm = tasks;
    std::stable_sort(rm.begin(), rm.end(), [](const Task& a, const Task& b) { return a.t < b.t; });
    std::stable_sort(dm.begin(), dm.end(), [](const Task& a, const Task& b) { return a.d < b.d; });
    std::cout << "RM:";
    for (const Task& k : rm) std::cout << ' ' << k.name;
    std::cout << "\nDM:";
    for (const Task& k : dm) std::cout << ' ' << k.name;
    std::cout << '\n';
    for (std::size_t i = 0; i < tasks.size(); ++i)
        if (rm[i].name != dm[i].name) {
            std::cout << "orders differ at position " << i + 1 << ": " << rm[i].name << " vs " << dm[i].name << '\n';
            return 0;
        }
    std::cout << "same order\n";
}
```

```hint
Two copies of the vector and two `std::stable_sort` calls with different comparators.
```

```stdin
sensor 1 100 20
control 2 10 10
display 5 50 50
```

```expected
RM: control display sensor
DM: control sensor display
orders differ at position 2: display vs sensor
```

```stdin
a 1 5 5
b 1 10 10
c 1 20 20
```

```expected
RM: a b c
DM: a b c
same order
```

```stdin
x 1 10 4
y 1 10 4
z 1 4 4
```

```expected hidden
RM: z x y
DM: x y z
orders differ at position 1: z vs x
```
:::

:::exercise Processor demand test {medium}
Decide EDF schedulability of constrained-deadline task sets exactly.

**Input:** one task per line: `C T D` with `C <= D <= T` (at most 6 tasks, periods at most 100).

**Rules:**

1. Compute `U` exactly as a reduced fraction `P/Q` (use the least common multiple of the periods as the
   common denominator, then divide by the gcd). Print `U = P/Q`. If `U > 1`, print `overloaded` and stop.
2. Let `H` be the hyperperiod and `L = H + max D`. Check every absolute deadline `t = k * T_i + D_i <= L`
   (each distinct value once, in increasing order): `h(t) = sum over tasks with t >= D_i of
   (floor((t - D_i) / T_i) + 1) * C_i`. At the first `t` with `h(t) > t`, print
   `violation at t=T: demand H` and stop.
3. Otherwise print `EDF schedulable (checked N points up to L)` with `N` the number of distinct points
   checked.

```cpp starter
#include <iostream>

int main() {
    long c, t, d;
    while (std::cin >> c >> t >> d) {
    }
    std::cout << "U = 0/1\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <numeric>
#include <set>
#include <vector>

struct Task {
    long long c, t, d;
};

int main() {
    std::vector<Task> tasks;
    long long c, t, d;
    while (std::cin >> c >> t >> d) tasks.push_back({c, t, d});
    long long h = 1, dmax = 0;
    for (const Task& k : tasks) {
        h = std::lcm(h, k.t);
        dmax = std::max(dmax, k.d);
    }
    long long num = 0;
    for (const Task& k : tasks) num += k.c * (h / k.t);
    long long g = std::gcd(num, h);
    std::cout << "U = " << num / g << '/' << h / g << '\n';
    if (num > h) {
        std::cout << "overloaded\n";
        return 0;
    }
    long long limit = h + dmax;
    std::set<long long> points;
    for (const Task& k : tasks)
        for (long long x = k.d; x <= limit; x += k.t) points.insert(x);
    for (long long x : points) {
        long long demand = 0;
        for (const Task& k : tasks)
            if (x >= k.d) demand += ((x - k.d) / k.t + 1) * k.c;
        if (demand > x) {
            std::cout << "violation at t=" << x << ": demand " << demand << '\n';
            return 0;
        }
    }
    std::cout << "EDF schedulable (checked " << points.size() << " points up to " << limit << ")\n";
}
```

```hint
A `std::set<long long>` of deadlines gives you the distinct points in increasing order for free.
```

```stdin
2 5 4
3 8 6
1 10 3
```

```expected
U = 7/8
EDF schedulable (checked 19 points up to 46)
```

```stdin
2 4 3
3 6 4
```

```expected
U = 1/1
violation at t=4: demand 5
```

```stdin
3 5 5
3 5 5
```

```expected
U = 6/5
overloaded
```

```stdin
1 4 1
1 6 2
2 12 3
```

```expected hidden
U = 7/12
violation at t=3: demand 4
```

```stdin
2 5 5
4 7 7
```

```expected hidden
U = 34/35
EDF schedulable (checked 13 points up to 42)
```
:::
