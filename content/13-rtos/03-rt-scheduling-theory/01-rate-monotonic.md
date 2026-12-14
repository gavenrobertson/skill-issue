---
title: Rate-Monotonic Scheduling
summary: The classic periodic task model, rate-monotonic priority assignment and why it is optimal among fixed priorities, utilization, the Liu and Layland bound n(2^(1/n) - 1), why it is only sufficient, harmonic task sets, and the tighter hyperbolic bound with an exact integer test.
---

## The question

An RTOS gives you fixed priorities; it doesn't tell you **which** priorities to give, or whether the tasks
will then meet their deadlines. **Schedulability analysis** answers that *before* the system runs, from the
tasks' parameters alone. This module covers the core results, which are used in practice for automotive,
avionics and industrial controllers.

The classic model (Liu and Layland, 1973) makes simplifying assumptions, which later lessons relax:

- `n` independent periodic tasks on one CPU, each with WCET `C_i` and period `T_i`;
- implicit deadlines: each job must finish before the next release (`D_i = T_i`);
- all tasks are released together at time 0 (the **synchronous** case);
- tasks don't share resources or block, and context switches take no time;
- preemptive fixed-priority scheduling.

## Rate-monotonic priorities

**Rate-monotonic (RM)** assignment gives the highest priority to the task with the shortest period (the
highest rate). Liu and Layland proved it is **optimal among fixed-priority assignments** for this model: if
any fixed-priority assignment meets all deadlines, RM does too. So for implicit-deadline periodic tasks you
never need to search for priorities; sort by period.

Intuitively, a task with a short period has little time between release and deadline, so making it wait for
a long-period task is what causes misses. Notice that RM ignores how *important* a task is. A critical task
with a long period gets a low priority under RM, and that's correct for meeting deadlines: the analysis
guarantees it still meets its deadline. Priorities express urgency, not importance.

## Utilization and the Liu and Layland bound

The **utilization** of the task set is `U = sum of C_i / T_i`. `U > 1` means the CPU is overloaded and some
deadline will be missed under any scheduler. `U <= 1` is not enough for fixed priorities, but Liu and Layland
proved a sufficient bound:

> A set of `n` tasks is schedulable under RM if `U <= n (2^(1/n) - 1)`.

| `n` | bound |
| --- | --- |
| 1 | 1.0000 |
| 2 | 0.8284 |
| 3 | 0.7798 |
| 4 | 0.7568 |
| 5 | 0.7435 |
| 10 | 0.7177 |
| infinity | ln 2 = 0.6931 |

So any task set with utilization up to about 69% is schedulable under RM, however many tasks it has.

```cpp run
#include <cmath>
#include <cstdio>
#include <initializer_list>

int main() {
    for (int n : {1, 2, 3, 4, 5, 10, 100}) std::printf("n = %3d  bound = %.4f\n", n, n * (std::pow(2.0, 1.0 / n) - 1.0));
    std::printf("limit    ln 2  = %.4f\n", std::log(2.0));
}
```

```output
n =   1  bound = 1.0000
n =   2  bound = 0.8284
n =   3  bound = 0.7798
n =   4  bound = 0.7568
n =   5  bound = 0.7435
n =  10  bound = 0.7177
n = 100  bound = 0.6956
limit    ln 2  = 0.6931
```

## Sufficient, not necessary

The bound is **sufficient**: below it, schedulability is guaranteed. Above it, the test says nothing; the
set may well be schedulable. The extreme case is a **harmonic** task set, where every period divides every
longer period (like 10, 20, 40 ms): it is schedulable under RM for any `U <= 1`. Real systems often choose
harmonic periods for exactly this reason.

The next lesson gives an **exact** test (response-time analysis). The utilization bound remains useful as a
quick check that needs nothing but a sum, for example in an admission test that runs on the device when a
new task is added.

> **Pitfall:** Comparing a utilization computed in floating point against the irrational bound is fine for
> a quick answer, but never decide a borderline case with it: the rounding of `C/T` sums can go either way.
> When the answer must be exact, rearrange the test into integer arithmetic, as the hyperbolic bound below
> allows.

## The hyperbolic bound

Bini, Buttazzo and Buttazzo (2003) found a tighter test for RM, still in closed form:

> A set of tasks is schedulable under RM if `product of (U_i + 1) <= 2`.

It accepts every set the Liu and Layland bound accepts, and more. It can also be evaluated exactly with
integers: with `U_i = C_i / T_i`, the condition is

```text
product of (C_i + T_i) <= 2 * product of T_i
```

which needs no floating point at all (only wide enough integers: use 128 bits for many tasks).

```cpp run
#include <cstdio>
#include <vector>

struct Task { long c, t; };

int main() {
    std::vector<Task> tasks = {{1, 4}, {2, 6}, {3, 12}};   // U = 0.25 + 0.333 + 0.25 = 0.8333
    double u = 0;
    __int128 lhs = 1, rhs = 2;
    for (const Task& k : tasks) {
        u += static_cast<double>(k.c) / k.t;
        lhs *= k.c + k.t;
        rhs *= k.t;
    }
    std::printf("U = %.4f, Liu-Layland bound for 3 tasks = 0.7798 -> inconclusive\n", u);
    std::printf("hyperbolic: %lld <= %lld ? %s\n", static_cast<long long>(lhs), static_cast<long long>(rhs), lhs <= rhs ? "schedulable" : "inconclusive");
}
```

```output
U = 0.8333, Liu-Layland bound for 3 tasks = 0.7798 -> inconclusive
hyperbolic: 600 <= 576 ? inconclusive
```

Both closed-form tests give up on this set (`1.25 * 1.333 * 1.25 = 2.08 > 2`), yet it *is* schedulable: the
next lesson's exact analysis proves it.

:::quiz
Three tasks have utilizations 0.2, 0.3 and 0.25. What does the Liu and Layland test say about RM?

- [x] Schedulable, because 0.75 <= 0.7798
- [ ] Not schedulable, because 0.75 > 0.6931
- [ ] Inconclusive
- [ ] Schedulable only if the periods are harmonic

For `n = 3` the bound is 0.7798, and 0.75 is below it. The ln 2 limit applies as `n` grows without bound,
and it is lower than every finite-`n` bound, so using it is safe but pessimistic.
:::

:::quiz
A task set with `U = 0.95` fails the Liu and Layland test. What can you conclude?

- [ ] It will miss deadlines under RM
- [x] Nothing yet: the test is only sufficient, so an exact test is needed
- [ ] It will miss deadlines under any scheduler
- [ ] It is schedulable if the bound is computed with more precision

Above the bound the test is inconclusive. With harmonic periods, for instance, `U = 0.95` is schedulable
under RM.
:::

:::exercise Rate-monotonic priorities {easy}
Assign rate-monotonic priorities.

**Input:** one task per line: `NAME C T`.

**Rules:** sort by period, shortest first; tasks with equal periods keep their input order. With `n` tasks,
the first gets priority `n - 1` (highest, FreeRTOS style) and the last gets 0.

**Output:** one line per task, highest priority first: `prio P: NAME (T=T, U=X%)` where `X = C * 100 / T`
rounded down.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string name;
    long c, t;
    while (std::cin >> name >> c >> t) {
        std::cout << "prio 0: " << name << '\n';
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
    long c, t;
};

int main() {
    std::vector<Task> tasks;
    std::string name;
    long c, t;
    while (std::cin >> name >> c >> t) tasks.push_back({name, c, t});
    std::stable_sort(tasks.begin(), tasks.end(), [](const Task& a, const Task& b) { return a.t < b.t; });
    long prio = static_cast<long>(tasks.size()) - 1;
    for (const Task& k : tasks)
        std::cout << "prio " << prio-- << ": " << k.name << " (T=" << k.t << ", U=" << k.c * 100 / k.t << "%)\n";
}
```

```hint
`std::stable_sort` keeps equal elements in their original order, which is exactly the tie rule.
```

```stdin
telemetry 5 100
control 2 10
sample 1 5
logger 10 1000
```

```expected
prio 3: sample (T=5, U=20%)
prio 2: control (T=10, U=20%)
prio 1: telemetry (T=100, U=5%)
prio 0: logger (T=1000, U=1%)
```

```stdin
b 1 20
a 3 20
c 7 7
```

```expected hidden
prio 2: c (T=7, U=100%)
prio 1: b (T=20, U=5%)
prio 0: a (T=20, U=15%)
```

```checks
must stable_sort|stable :: Keep equal periods in input order (std::stable_sort).
```
:::

:::exercise Utilization bound tests {medium}
Run both closed-form RM tests on task sets.

**Input:** task sets separated by lines containing only `---`. Each task line is `C T` (positive integers,
at most 8 tasks per set, periods at most 10000).

**Output** for each set (numbered from 1):

```text
set K: n=N U=0.XXXX
  liu-layland bound 0.XXXX: VERDICT
  hyperbolic: VERDICT
```

`U` and the bound `n(2^(1/n) - 1)` are printed with 4 decimals (the test data avoids values on a rounding
boundary). The Liu and Layland verdict is `schedulable` if `U <= bound`, otherwise `inconclusive`. The
hyperbolic verdict is `schedulable` if `product (C + T) <= 2 * product T`, computed **exactly** with 128-bit
integers, otherwise `inconclusive`. If `U > 1` (also decided exactly: `sum of C_i * (P / T_i) > P` with `P`
the product of the periods, in 128 bits), both verdicts are `overloaded` instead.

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
#include <cmath>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Task {
    long long c, t;
};

void report(int k, const std::vector<Task>& tasks) {
    int n = static_cast<int>(tasks.size());
    double u = 0;
    __int128 prodT = 1, prodCT = 1;
    for (const Task& x : tasks) {
        u += static_cast<double>(x.c) / static_cast<double>(x.t);
        prodT *= x.t;
        prodCT *= x.c + x.t;
    }
    __int128 num = 0;
    for (const Task& x : tasks) num += x.c * (prodT / x.t);
    bool overloaded = num > prodT;
    double bound = n * (std::pow(2.0, 1.0 / n) - 1.0);
    std::printf("set %d: n=%d U=%.4f\n", k, n, u);
    std::printf("  liu-layland bound %.4f: %s\n", bound, overloaded ? "overloaded" : (u <= bound ? "schedulable" : "inconclusive"));
    std::printf("  hyperbolic: %s\n", overloaded ? "overloaded" : (prodCT <= 2 * prodT ? "schedulable" : "inconclusive"));
}

int main() {
    std::vector<Task> tasks;
    std::string line;
    int k = 0;
    while (std::getline(std::cin, line)) {
        if (line == "---") {
            if (!tasks.empty()) report(++k, tasks);
            tasks.clear();
            continue;
        }
        std::istringstream in(line);
        Task t;
        if (in >> t.c >> t.t) tasks.push_back(t);
    }
    if (!tasks.empty()) report(++k, tasks);
}
```

```hint
`__int128` is a GCC and Clang extension that holds integers up to about 1.7e38; 8 factors of at most 20000
fit easily. Print with a cast to `long long` only when the value is known to fit, or don't print it at all.
```

```hint
The exact overload test multiplies everything by the product of the periods `P`: `U > 1` exactly when
`sum C_i * (P / T_i) > P`, and `P / T_i` is an integer.
```

```stdin
1 4
2 6
3 12
---
1 5
1 10
2 20
---
2 5
4 7
---
3 10
3 15
---
5 10
6 10
---
1 2
1 3
```

```expected
set 1: n=3 U=0.8333
  liu-layland bound 0.7798: inconclusive
  hyperbolic: inconclusive
set 2: n=3 U=0.4000
  liu-layland bound 0.7798: schedulable
  hyperbolic: schedulable
set 3: n=2 U=0.9714
  liu-layland bound 0.8284: inconclusive
  hyperbolic: inconclusive
set 4: n=2 U=0.5000
  liu-layland bound 0.8284: schedulable
  hyperbolic: schedulable
set 5: n=2 U=1.1000
  liu-layland bound 0.8284: overloaded
  hyperbolic: overloaded
set 6: n=2 U=0.8333
  liu-layland bound 0.8284: inconclusive
  hyperbolic: schedulable
```

```stdin
1 3
1 7
1 11
1 13
1 17
---
40 100
---
1 2
1 4
1 8
1 16
---
7 9
2 6
```

```expected hidden
set 1: n=5 U=0.7028
  liu-layland bound 0.7435: schedulable
  hyperbolic: schedulable
set 2: n=1 U=0.4000
  liu-layland bound 1.0000: schedulable
  hyperbolic: schedulable
set 3: n=4 U=0.9375
  liu-layland bound 0.7568: inconclusive
  hyperbolic: inconclusive
set 4: n=2 U=1.1111
  liu-layland bound 0.8284: overloaded
  hyperbolic: overloaded
```
:::
