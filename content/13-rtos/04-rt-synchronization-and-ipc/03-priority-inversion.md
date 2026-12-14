---
title: Priority Inversion
summary: How a medium-priority task can delay a high-priority one indefinitely through a mutex, the Mars Pathfinder resets of 1997, priority inheritance and its transitive chains, the priority ceiling protocols, what FreeRTOS, Zephyr, POSIX and OSEK provide, and a simulator that shows the inversion and its fixes.
---

## The problem

Three tasks: **H** (high priority), **M** (medium) and **L** (low). H and L share data protected by a mutex;
M has nothing to do with it.

```text
time:   0    1    2    3    4    5    6    7    8    9   10
L:      lock ##   .    .    .    .    .    .    .    ## unlock
H:                lock-> BLOCKED (L holds the mutex) ..............  runs
M:                     ##   ##   ##   ##   ##   ##   (preempts L, which can't finish)
```

1. L locks the mutex and starts its critical section.
2. H is released, preempts L, tries to lock the mutex and blocks. So far this is expected: H waits for L's
   short critical section. That bounded wait is **blocking**, and RTA accounts for it.
3. M is released. It has a higher priority than L, so it preempts L. L can't finish its critical section, so
   H keeps waiting, now for **M**, a task of *lower* priority with which it shares nothing.

H's wait is no longer bounded by a critical section; it lasts as long as M (and any other medium-priority
task) wants to run. This is **unbounded priority inversion**.

## Mars Pathfinder, 1997

The best-known case happened on Mars. NASA's Mars Pathfinder lander touched down on 4 July 1997, and a few
days into the mission it began experiencing total system resets, each one losing time and data. The software
ran on the VxWorks RTOS. As described afterwards by the flight software team (Glenn Reeves of JPL), the
mechanism was the three-task pattern above:

- a high-priority **bus management** task ran frequently to move data over the spacecraft's "information
  bus", a shared memory area protected by a mutex;
- a low-priority **meteorological data** task occasionally published data on the bus, taking the mutex;
- a medium-priority **communications** task ran for comparatively long stretches.

When the communications task preempted the meteorological task while it held the mutex, the bus management
task stayed blocked. A watchdog-like check noticed that the bus management cycle had not completed in time,
concluded that something had gone badly wrong, and reset the system.

The team reproduced the problem on an identical ground testbed with the VxWorks tracing enabled. The mutex
in question had been created with **priority inheritance disabled**. Because the flight software allowed
parameters to be changed in flight, they uploaded a patch that enabled priority inheritance for that mutex,
and the resets stopped. The lessons often drawn: priority inversion is real, the protocol choice matters, and
debugging and patching facilities in the field saved the mission.

## Fix 1: priority inheritance

Under the **priority inheritance protocol** (PIP), when a task blocks on a mutex, the mutex's owner
**inherits** the blocked task's priority (if higher than its own) until it releases the mutex. In the example,
L runs its critical section at H's priority, so M can't preempt it; L releases the mutex, drops back to its
own priority, and H runs. H's waiting is bounded by L's critical section again.

Details that make PIP more subtle than it looks:

- **It is transitive.** If L holds mutex A and is itself blocked on mutex B owned by L2, then L2 must inherit
  too (it's what's blocking H, indirectly). Kernels walk the chain.
- **Blocking can still add up.** H can be blocked once per lower-priority task that holds a mutex H needs, one
  after another (**chained blocking**), so its blocking bound is a sum.
- **It does not prevent deadlock.** Two tasks locking two mutexes in opposite orders still deadlock.
- **Restoring the priority** when a task holding several mutexes releases one of them is fiddly. FreeRTOS
  uses a simplified approach: the inherited priority is only fully dropped when the task holds no mutexes
  at all.

FreeRTOS mutexes (`xSemaphoreCreateMutex`) use priority inheritance, and so does Zephyr's `k_mutex`. POSIX
offers it as `PTHREAD_PRIO_INHERIT`. Binary semaphores have no owner, so no inheritance: another reason not
to use them for mutual exclusion.

## Fix 2: priority ceilings

The **priority ceiling** protocols give each mutex a **ceiling**: the highest priority of any task that
ever locks it (known at design time). Two variants:

- The **original priority ceiling protocol** (Sha, Rajkumar and Lehoczky, 1990): a task may lock a mutex
  only if its priority is higher than the ceilings of all mutexes currently locked by *other* tasks;
  otherwise it blocks, and the blocker inherits its priority.
- The **immediate ceiling priority protocol** (ICPP, also "highest locker"): when a task locks a mutex, its
  priority is **immediately raised to the mutex's ceiling**, and restored on unlock. No task that could need
  the mutex can even start running while it is held.

On a single processor both guarantee that a task is blocked **at most once**, for the duration of **one**
critical section (the bound used in the scheduling theory module), and both make **deadlock impossible**
among the tasks using them. ICPP is simpler to implement and causes fewer context switches; its cost is that
the critical section always runs at the ceiling, even when no high-priority task wants the mutex. POSIX calls
it `PTHREAD_PRIO_PROTECT`; OSEK/AUTOSAR OS resources use it; Ada has it as ceiling locking.

## The inversion, simulated

```cpp run
#include <cstdio>
#include <string>
#include <vector>

// L: lock at 0, 4 ticks inside, unlock.  H: released at 1, needs the mutex for 1 tick.
// M: released at 2, runs 4 ticks, no mutex. Fixed priorities H=3 > M=2 > L=1.
std::string simulate(bool inherit) {
    int lLeft = 4, hLeft = 1, mLeft = 4;
    bool lHolds = true;
    std::string out;
    for (int t = 0; t < 10; ++t) {
        bool hReady = t >= 1 && hLeft > 0, mReady = t >= 2 && mLeft > 0, lReady = lLeft > 0;
        bool hBlocked = hReady && lHolds;
        int lPrio = (inherit && hBlocked) ? 3 : 1;
        char run = '.';
        if (hReady && !hBlocked) run = 'H';
        else if (mReady && 2 > lPrio) run = 'M';
        else if (lReady) run = 'L';
        else if (mReady) run = 'M';
        out += run;
        if (run == 'H') --hLeft;
        if (run == 'M') --mLeft;
        if (run == 'L' && --lLeft == 0) lHolds = false;
    }
    return out;
}

int main() {
    std::printf("no inheritance: %s\n", simulate(false).c_str());
    std::printf("inheritance:    %s\n", simulate(true).c_str());
}
```

```output
no inheritance: LLMMMMLLH.
inheritance:    LLLLHMMMM.
```

Without inheritance, H finishes at 9, after M's entire run. With inheritance, L's critical section runs at H's
priority, H finishes at 5, and M waits, as its priority says it should.

:::quiz
In the Pathfinder incident, which task's execution actually delayed the high-priority bus management task?

- [ ] Only the low-priority meteorological task, for its critical section
- [x] The medium-priority communications task, which preempted the mutex holder
- [ ] The watchdog
- [ ] The VxWorks scheduler itself

The bus manager waited for the mutex held by the meteorological task, which couldn't run because the
medium-priority communications task preempted it. That medium task's execution is the unbounded part.
:::

:::quiz
Under the immediate ceiling priority protocol, mutex `S` is used by tasks with priorities 2, 5 and 7. Task A
(priority 2) locks `S`. What is A's priority while it holds `S`?

- [ ] 2
- [ ] 5
- [x] 7
- [ ] It depends on which tasks are blocked on `S`

ICPP raises the locker to the mutex's ceiling, the highest priority of all its users, as soon as it locks it,
whether or not anyone is waiting.
:::

:::exercise Transitive priority inheritance {medium}
Compute every task's effective priority under priority inheritance, following blocking chains.

**Input:** `task NAME PRIO` lines, `owns TASK MUTEX` lines (the task holds the mutex) and `waits TASK MUTEX`
lines (the task is blocked on the mutex; a task waits on at most one mutex).

**Rules:** a task's effective priority is the maximum of its own priority and the effective priorities of all
tasks waiting on mutexes it owns. A task blocked on a mutex that nobody owns is just blocked.

If the "waits for a mutex owned by" relation contains a cycle, print `deadlock: A -> B -> ... -> A` starting
from the task of the cycle that comes first in declaration order (following "waits for the owner of"), and
nothing else.

**Output:** otherwise, for each task in declaration order: `NAME: base B, effective E` followed by
` (inherited from X)` naming the task whose own base priority is the source of the boost (the highest base
priority among the tasks transitively waiting on it; the first declared among equals) when `E > B`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind, a, b;
    while (std::cin >> kind >> a >> b) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> order;
    std::map<std::string, int> base;
    std::map<std::string, std::string> ownerOf, waitsOn;
    std::string kind, a, b;
    while (std::cin >> kind >> a >> b) {
        if (kind == "task") { order.push_back(a); base[a] = std::stoi(b); }
        else if (kind == "owns") ownerOf[b] = a;
        else if (kind == "waits") waitsOn[a] = b;
    }
    // next[t] = the task that t is (directly) waiting for, if any
    auto next = [&](const std::string& t) -> std::string {
        auto w = waitsOn.find(t);
        if (w == waitsOn.end()) return "";
        auto o = ownerOf.find(w->second);
        return o == ownerOf.end() ? "" : o->second;
    };
    for (const std::string& start : order) {
        std::vector<std::string> path;
        std::set<std::string> seen;
        std::string cur = start;
        while (!cur.empty() && !seen.count(cur)) {
            seen.insert(cur);
            path.push_back(cur);
            cur = next(cur);
        }
        if (cur.empty()) continue;
        // cur is on a cycle; report it starting from its first-declared member
        std::vector<std::string> cycle;
        std::string x = cur;
        do { cycle.push_back(x); x = next(x); } while (x != cur);
        std::string first;
        for (const std::string& t : order)
            for (const std::string& c : cycle)
                if (first.empty() && t == c) first = t;
        std::cout << "deadlock: " << first;
        x = next(first);
        while (true) {
            std::cout << " -> " << x;
            if (x == first) break;
            x = next(x);
        }
        std::cout << '\n';
        return 0;
    }
    // every task pushes its base priority down its chain
    std::map<std::string, int> eff = base;
    std::map<std::string, std::string> source;
    for (const std::string& t : order) {
        for (std::string cur = next(t); !cur.empty(); cur = next(cur)) {
            if (base[t] > eff[cur] || (base[t] == eff[cur] && eff[cur] > base[cur] && !source.count(cur))) {
                eff[cur] = base[t];
                source[cur] = t;
            }
        }
    }
    for (const std::string& t : order) {
        std::cout << t << ": base " << base[t] << ", effective " << eff[t];
        if (eff[t] > base[t]) std::cout << " (inherited from " << source[t] << ")";
        std::cout << '\n';
    }
}
```

```hint
Following "waits for the owner of" from any task gives a chain. With no cycles, the effective priority of a
task is simply the largest base priority among itself and all tasks whose chains pass through it: push each
task's base priority along its chain.
```

```stdin
task hi 9
task mid 5
task lo 1
task other 3
owns lo bus
owns mid log
waits hi log
waits mid bus
```

```expected
hi: base 9, effective 9
mid: base 5, effective 9 (inherited from hi)
lo: base 1, effective 9 (inherited from hi)
other: base 3, effective 3
```

```stdin
task a 4
task b 6
task c 2
task d 6
owns c m1
waits a m1
waits b m1
waits d m1
```

```expected
a: base 4, effective 4
b: base 6, effective 6
c: base 2, effective 6 (inherited from b)
d: base 6, effective 6
```

```stdin
task p 1
task q 2
task r 3
owns p x
owns q y
owns r z
waits p y
waits q z
waits r x
```

```expected hidden
deadlock: p -> q -> r -> p
```

```stdin
task solo 7
waits solo nobody
```

```expected hidden
solo: base 7, effective 7
```
:::

:::exercise Priority protocol simulator {hard}
Simulate tasks sharing mutexes under three protocols, `none`, `inherit` and `ceiling` (immediate ceiling),
and watch priority inversion appear and disappear.

**Input:** `protocol P`, then for each task `task NAME PRIO RELEASE` followed by its script, one operation per
line (`run N`, `lock M`, `unlock M`), then `end`. Each task runs its script once. Priorities are distinct
(larger is higher).

**Effective priority:** `none`: the base priority. `inherit`: the maximum of the base priority and the
effective priorities of all tasks blocked on mutexes it holds (transitively). `ceiling`: the maximum of the
base priority and the ceilings of the mutexes it holds, where a mutex's ceiling is the highest base priority of
any task whose script locks it.

**Each tick `t` (from 0 until all tasks have finished):**

1. Tasks with `RELEASE == t` become ready.
2. Pick the ready (released, not finished, not blocked) task with the highest effective priority. On a tie,
   the task that ran in the previous tick wins (equal priorities don't preempt); otherwise a task running
   *boosted* (effective priority above its base) beats one that isn't; otherwise the higher base priority wins.
3. It performs its **zero-time operations** at time `t`: `lock` of a free mutex takes it and continues;
   `lock` of a held mutex blocks the task (the kernel then picks again for this tick); `unlock` releases the
   mutex, which passes to the waiting task with the highest effective priority (that task becomes ready,
   holding the mutex, with its `lock` complete). A task that reaches the end of its script finishes at `t`
   and the kernel picks again. When the next operation is `run N`, the task uses this tick (counting down
   `N`).
4. Record the tick: the running task gets `#`; blocked tasks `b`; ready tasks not running `-`; others `.`.
5. If the running task's `run` operation completed in this tick, it immediately performs the zero-time
   operations that follow, at time `t + 1` (so an `unlock` right after a `run` happens at `t + 1`, and a task
   whose script ends there finishes at `t + 1`).

Effective priorities are always computed from the current state (who owns what, who is blocked).

**Output:** one row per task: the name padded to the longest name, ` |`, the ticks, `|`; then
`NAME finished at T, response R` per task (`R = T - RELEASE`).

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
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Op {
    std::string kind, arg;
    long n = 0;
};

struct Task {
    std::string name;
    int prio;
    long release;
    std::vector<Op> ops;
    std::size_t pc = 0;
    long left = 0;
    bool blocked = false, finished = false;
    long finishTime = -1;
    std::string waitingFor, row;
};

std::vector<Task> tasks;
std::map<std::string, int> owner;    // mutex -> task index
std::map<std::string, int> ceiling;  // mutex -> ceiling
std::string protocol;

int effective(int i, int depth = 0) {
    const Task& t = tasks[static_cast<std::size_t>(i)];
    int e = t.prio;
    if (protocol == "ceiling") {
        for (const auto& [m, o] : owner)
            if (o == i) e = std::max(e, ceiling[m]);
    } else if (protocol == "inherit" && depth < 64) {
        for (std::size_t j = 0; j < tasks.size(); ++j)
            if (tasks[j].blocked && owner.count(tasks[j].waitingFor) && owner[tasks[j].waitingFor] == i)
                e = std::max(e, effective(static_cast<int>(j), depth + 1));
    }
    return e;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string w;
        if (!(in >> w)) continue;
        if (w == "protocol") in >> protocol;
        else if (w == "task") {
            Task t;
            in >> t.name >> t.prio >> t.release;
            tasks.push_back(t);
        } else if (w == "end") continue;
        else {
            Op op;
            op.kind = w;
            if (w == "run") in >> op.n;
            else in >> op.arg;
            tasks.back().ops.push_back(op);
        }
    }
    for (const Task& t : tasks)
        for (const Op& op : t.ops)
            if (op.kind == "lock") ceiling[op.arg] = std::max(ceiling.count(op.arg) ? ceiling[op.arg] : t.prio, t.prio);
    std::size_t done = 0;
    // Execute zero-time operations of task i at time `now`. Returns 'r' (next op is run), 'b' (blocked) or 'f' (finished).
    auto execZero = [&](int i, long now) {
        Task& k = tasks[static_cast<std::size_t>(i)];
        while (k.pc < k.ops.size() && k.ops[k.pc].kind != "run") {
            const Op& op = k.ops[k.pc];
            if (op.kind == "lock") {
                if (owner.count(op.arg)) {
                    k.blocked = true;
                    k.waitingFor = op.arg;
                    return 'b';
                }
                owner[op.arg] = i;
                ++k.pc;
            } else {   // unlock: pass the mutex to the highest-priority waiter
                owner.erase(op.arg);
                ++k.pc;
                int next = -1;
                for (std::size_t j = 0; j < tasks.size(); ++j)
                    if (tasks[j].blocked && tasks[j].waitingFor == op.arg && (next < 0 || effective(static_cast<int>(j)) > effective(next)))
                        next = static_cast<int>(j);
                if (next >= 0) {
                    Task& w = tasks[static_cast<std::size_t>(next)];
                    w.blocked = false;
                    w.waitingFor.clear();
                    owner[op.arg] = next;
                    ++w.pc;   // its lock operation is complete
                }
            }
        }
        if (k.pc == k.ops.size()) {
            k.finished = true;
            k.finishTime = now;
            ++done;
            return 'f';
        }
        return 'r';
    };
    int previous = -1;   // the task that ran in the previous tick
    for (long t = 0; done < tasks.size(); ++t) {
        int running = -1;
        bool runCompleted = false;
        for (;;) {
            int best = -1;
            for (std::size_t i = 0; i < tasks.size(); ++i) {
                const Task& k = tasks[i];
                if (k.release > t || k.finished || k.blocked) continue;
                if (best < 0) { best = static_cast<int>(i); continue; }
                int a = effective(static_cast<int>(i)), b = effective(best);
                const Task& o = tasks[static_cast<std::size_t>(best)];
                bool kBoost = a > k.prio, oBoost = b > o.prio;
                bool tieWin = static_cast<int>(i) == previous ||
                              (best != previous && (kBoost != oBoost ? kBoost : k.prio > o.prio));
                if (a > b || (a == b && tieWin)) best = static_cast<int>(i);
            }
            if (best < 0) break;
            if (execZero(best, t) != 'r') continue;   // blocked or finished: pick again
            Task& k = tasks[static_cast<std::size_t>(best)];
            if (k.left == 0) k.left = k.ops[k.pc].n;
            if (--k.left == 0) {
                ++k.pc;
                runCompleted = true;
            }
            running = best;
            break;
        }
        for (std::size_t i = 0; i < tasks.size(); ++i) {
            Task& k = tasks[i];
            char c = '.';
            if (static_cast<int>(i) == running) c = '#';
            else if (k.release <= t && !k.finished && k.blocked) c = 'b';
            else if (k.release <= t && !k.finished) c = '-';
            k.row += c;
        }
        // operations right after a completed run happen at the end of the tick
        if (runCompleted) execZero(running, t + 1);
        previous = running;
    }
    std::size_t width = 0;
    for (const Task& k : tasks) width = std::max(width, k.name.size());
    for (const Task& k : tasks) {
        std::string label = k.name;
        while (label.size() < width) label += ' ';
        std::cout << label << " |" << k.row << "|\n";
    }
    for (const Task& k : tasks) std::cout << k.name << " finished at " << k.finishTime << ", response " << k.finishTime - k.release << '\n';
}
```

```hint
Implement `effective(task)` as a function computed from the current state (owners, blocked tasks, protocol)
instead of storing inherited priorities; then nothing can get out of date when ownership changes.
```

```hint
Write one function that performs a task's zero-time operations at a given time and reports whether the task
now wants to run, is blocked, or finished. Call it when the task is picked (at `t`) and after a completed
`run` (at `t + 1`).
```

```stdin
protocol none
task L 1 0
lock bus
run 4
unlock bus
end
task H 3 1
lock bus
run 1
unlock bus
end
task M 2 2
run 4
end
```

```expected
L |##----##.|
H |.bbbbbbb#|
M |..####...|
L finished at 8, response 8
H finished at 9, response 8
M finished at 6, response 4
```

```stdin
protocol inherit
task L 1 0
lock bus
run 4
unlock bus
end
task H 3 1
lock bus
run 1
unlock bus
end
task M 2 2
run 4
end
```

```expected
L |####.....|
H |.bbb#....|
M |..---####|
L finished at 4, response 4
H finished at 5, response 4
M finished at 9, response 7
```

```stdin
protocol ceiling
task L 1 0
lock bus
run 4
unlock bus
end
task H 3 1
lock bus
run 1
unlock bus
end
task M 2 2
run 4
end
```

```expected
L |####.....|
H |.---#....|
M |..---####|
L finished at 4, response 4
H finished at 5, response 4
M finished at 9, response 7
```

```stdin
protocol inherit
task low 1 0
lock a
run 3
unlock a
run 1
end
task mid 2 1
lock b
run 2
lock a
run 1
unlock a
unlock b
end
task high 4 2
lock b
run 1
unlock b
end
task busy 3 3
run 3
end
```

```expected hidden
low  |#--##-----#|
mid  |.##bb#.....|
high |..bbbb#....|
busy |...----###.|
low finished at 11, response 11
mid finished at 6, response 5
high finished at 7, response 5
busy finished at 10, response 7
```

```stdin
protocol ceiling
task low 1 0
lock a
run 3
unlock a
run 1
end
task mid 2 1
lock b
run 2
lock a
run 1
unlock a
unlock b
end
task high 4 2
lock b
run 1
unlock b
end
task busy 3 3
run 3
end
```

```expected hidden
low  |##----#---#|
mid  |.------###.|
high |..#........|
busy |...###.....|
low finished at 11, response 11
mid finished at 10, response 9
high finished at 3, response 1
busy finished at 6, response 3
```
:::
