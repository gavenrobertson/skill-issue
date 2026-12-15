---
title: "RTOS and Concurrency: Challenges"
summary: Hard, interview-style problems - an RTOS software timer service with callbacks, a priority-inheritance log comparing precise and simplified restore, deferred interrupt handling with a bounded queue, and response-time analysis with blocking under the priority ceiling protocol.
---

These are the longer problems: the kind a take-home or a 45-minute "design and code it" round asks for.
Give yourself about 40 minutes each, write the spec's edge cases down before you code, and only look at the
hints when you're stuck.

## Warm-up: predict the output

:::quiz
Three tasks on a preemptive fixed-priority kernel (larger number = higher priority), each running once: L
(priority 1, released at 0, needs 3 ticks), M (priority 2, released at 1, needs 2 ticks), H (priority 3,
released at 2, needs 2 ticks). Which task runs in each tick, starting at 0?

- [ ] `LLLMMHH`
- [ ] `LMMHHLL`
- [x] `LMHHMLL`
- [ ] `LHHMMLL`

L starts; M preempts it at 1; H preempts M at 2 and runs 2 ticks; then M finishes its last tick (5th tick
overall), and L runs its remaining 2 ticks. Every release of a higher-priority task preempts immediately.
:::

:::quiz
What does this print?

```cpp
std::counting_semaphore<4> s{2};
int ok = 0;
for (int i = 0; i < 3; ++i) ok += s.try_acquire();
s.release(2);
ok += s.try_acquire();
ok += s.try_acquire();
ok += s.try_acquire();
std::cout << ok << '\n';
```

- [ ] `3`
- [x] `4`
- [ ] `5`
- [ ] `6`

The first loop gets 2 of 3 (the count starts at 2). `release(2)` adds 2 permits, so two of the next three
`try_acquire` calls succeed. 2 + 2 = 4. `try_acquire` never blocks.
:::

## Problems

:::exercise Software timer service {hard}
Implement the core of an RTOS software timer service (like FreeRTOS's timer task): one-shot and
auto-reload timers, with callbacks that can start or stop other timers.

**Input:** commands, one per line. Time starts at 0.

- `create NAME PERIOD MODE` or `create NAME PERIOD MODE then ACTION TARGET`: `MODE` is `oneshot` or `auto`;
  the optional callback `ACTION` is `start` or `stop`, applied to timer `TARGET` whenever `NAME` fires. New
  timers are dormant. `PERIOD >= 1`.
- `start NAME` / `reset NAME`: the timer becomes active and expires at `now + PERIOD` (restarting it if it was
  already active).
- `stop NAME`: the timer becomes dormant.
- `period NAME P`: change the period to `P` and (re)start the timer from now.
- `advance N`: let `N` ticks pass, one at a time.

**Each tick:** `now` increases by 1. Then, repeatedly, the active timer with `expiry == now` that was
**created first** fires: print `t=NOW: NAME fired`; an auto-reload timer's next expiry becomes
`expiry + PERIOD` (no drift), a one-shot timer becomes dormant; then its callback runs (a `start` sets the
target's expiry to `now + its PERIOD`; a `stop` makes it dormant, so it won't fire even if it was due now).
Repeat until no active timer is due at `now`.

**Output:** the fire lines, then one line per timer in creation order: `NAME: fired K, next at E` if active,
or `NAME: fired K, dormant`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        // create / start / reset / stop / period / advance
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Timer {
    std::string name;
    long period;
    bool autoReload;
    std::string action, target;   // optional callback action: start/stop TARGET
    bool active = false;
    long expiry = 0;
    long fired = 0;
};

std::vector<Timer> timers;
std::map<std::string, std::size_t> byName;
long now = 0;

void start(Timer& t) {
    t.active = true;
    t.expiry = now + t.period;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "create") {
            Timer t;
            std::string mode, then;
            in >> t.name >> t.period >> mode;
            t.autoReload = mode == "auto";
            if (in >> then >> t.action >> t.target) {}
            byName[t.name] = timers.size();
            timers.push_back(t);
        } else if (cmd == "start" || cmd == "reset") {
            std::string n;
            in >> n;
            start(timers[byName[n]]);
        } else if (cmd == "stop") {
            std::string n;
            in >> n;
            timers[byName[n]].active = false;
        } else if (cmd == "period") {
            std::string n;
            long p;
            in >> n >> p;
            Timer& t = timers[byName[n]];
            t.period = p;
            start(t);
        } else if (cmd == "advance") {
            long n;
            in >> n;
            for (long step = 0; step < n; ++step) {
                ++now;
                // fire every timer due now, earliest-created first; re-scan after each callback
                for (;;) {
                    Timer* due = nullptr;
                    for (Timer& t : timers)
                        if (t.active && t.expiry == now) { due = &t; break; }
                    if (!due) break;
                    ++due->fired;
                    std::cout << "t=" << now << ": " << due->name << " fired\n";
                    if (due->autoReload) due->expiry += due->period;
                    else due->active = false;
                    if (!due->action.empty()) {
                        Timer& other = timers[byName[due->target]];
                        if (due->action == "start") start(other);
                        else other.active = false;
                    }
                }
            }
        }
    }
    for (const Timer& t : timers) {
        std::cout << t.name << ": fired " << t.fired << ", ";
        if (t.active) std::cout << "next at " << t.expiry << '\n';
        else std::cout << "dormant\n";
    }
}
```

```hint
Store the timers in a vector in creation order and keep a name-to-index map. "The first created timer that
is due" is then the first match in a linear scan.
```

```hint
Auto-reload timers add the period to the old expiry, not to `now`: that's what keeps a 5-tick blink at
5, 10, 15 even if the timer task runs late.
```

```stdin
create blink 5 auto
create debounce 3 oneshot
start blink
advance 4
start debounce
advance 8
```

```expected
t=5: blink fired
t=7: debounce fired
t=10: blink fired
blink: fired 2, next at 15
debounce: fired 1, dormant
```

```stdin
create led 2 auto
create watchdog 10 oneshot
start led
start watchdog
advance 6
reset watchdog
advance 9
stop led
advance 10
```

```expected
t=2: led fired
t=4: led fired
t=6: led fired
t=8: led fired
t=10: led fired
t=12: led fired
t=14: led fired
t=16: watchdog fired
led: fired 7, dormant
watchdog: fired 1, dormant
```

```stdin
create a 3 auto then start b
create b 2 oneshot then stop a
create c 3 auto
start a
start c
advance 9
```

```expected hidden
t=3: a fired
t=3: c fired
t=5: b fired
t=6: c fired
t=9: c fired
a: fired 1, dormant
b: fired 1, dormant
c: fired 3, next at 12
```

```stdin
create t 4 auto
start t
advance 6
period t 3
advance 7
create never 1 oneshot
```

```expected hidden
t=4: t fired
t=9: t fired
t=12: t fired
t: fired 3, next at 15
never: fired 0, dormant
```

```stdin
create self 2 auto then start self
start self
advance 7
```

```expected hidden
t=2: self fired
t=4: self fired
t=6: self fired
self: fired 3, next at 8
```
:::

:::exercise Priority inheritance log {hard}
Track effective priorities under priority inheritance with several mutexes, and compare a precise
implementation with the simplified rule some kernels use.

**Input:** `mode precise` or `mode simple`, `task NAME PRIO` lines (larger is higher), then operations
`lock TASK MUTEX` and `unlock TASK MUTEX`. The input never creates a cycle of waiting tasks.

**Operations** (print one line each):

- Any operation from a task that is blocked: `TASK is blocked, ignored`.
- `lock` of a free mutex: `TASK locks M`. Of a mutex it already holds: `TASK already holds M, ignored`.
  Of a mutex another task holds: the task blocks, `TASK blocks on M (owner O)`.
- `unlock` of a mutex the task doesn't hold: `TASK does not hold M, ignored`. Otherwise
  `TASK unlocks M`; if tasks are waiting for `M`, the one with the highest **effective** priority (earliest to
  block on ties) gets it and stops waiting, and the line ends with `, W acquires`.

**Effective priorities** are recomputed after every operation that wasn't ignored. A task's *floor* is its
base priority, except in `simple` mode, where a task that still holds at least one mutex keeps its current
effective priority if that is higher (it only drops back to its base when it holds nothing). Then effective
priorities are the smallest values with: `eff(T) >= floor(T)`, and `eff(owner of M) >= eff(W)` for every task `W`
waiting on `M` (inheritance is transitive). After recomputing, print `  T: priority OLD -> NEW` (two leading
spaces) for each task whose value changed, in declaration order.

**Output:** the lines above, then `final:` followed by ` NAME=EFF` for every task in declaration order.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        // mode / task / lock / unlock
    }
    std::cout << "final:\n";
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
    int base, eff;
    std::string waitingFor;   // mutex it is blocked on, or empty
    long blockedAt = 0;       // order in which it started waiting
};

std::vector<Task> tasks;
std::map<std::string, int> owner;   // mutex -> task index
std::map<std::string, int> idx;
bool precise = true;

int heldCount(int t) {
    int n = 0;
    for (const auto& [m, o] : owner) n += o == t;
    return n;
}

// Recompute effective priorities to a fixed point; print the changes.
void recompute() {
    std::vector<int> floor(tasks.size()), eff(tasks.size());
    for (std::size_t i = 0; i < tasks.size(); ++i) {
        int t = static_cast<int>(i);
        floor[i] = tasks[i].base;
        if (!precise && heldCount(t) > 0) floor[i] = std::max(tasks[i].base, tasks[i].eff);
        eff[i] = floor[i];
    }
    for (bool changed = true; changed;) {
        changed = false;
        for (std::size_t w = 0; w < tasks.size(); ++w) {
            if (tasks[w].waitingFor.empty()) continue;
            auto o = owner.find(tasks[w].waitingFor);
            if (o == owner.end()) continue;
            std::size_t h = static_cast<std::size_t>(o->second);
            if (eff[w] > eff[h]) { eff[h] = eff[w]; changed = true; }
        }
    }
    for (std::size_t i = 0; i < tasks.size(); ++i) {
        if (eff[i] != tasks[i].eff)
            std::cout << "  " << tasks[i].name << ": priority " << tasks[i].eff << " -> " << eff[i] << '\n';
        tasks[i].eff = eff[i];
    }
}

int main() {
    std::string cmd;
    long order = 0;
    while (std::cin >> cmd) {
        if (cmd == "mode") {
            std::string m;
            std::cin >> m;
            precise = m == "precise";
            continue;
        }
        if (cmd == "task") {
            Task t;
            std::cin >> t.name >> t.base;
            t.eff = t.base;
            idx[t.name] = static_cast<int>(tasks.size());
            tasks.push_back(t);
            continue;
        }
        std::string tn, m;
        std::cin >> tn >> m;
        int t = idx[tn];
        Task& k = tasks[static_cast<std::size_t>(t)];
        if (!k.waitingFor.empty()) {
            std::cout << tn << " is blocked, ignored\n";
            continue;
        }
        if (cmd == "lock") {
            auto o = owner.find(m);
            if (o == owner.end()) {
                owner[m] = t;
                std::cout << tn << " locks " << m << '\n';
            } else if (o->second == t) {
                std::cout << tn << " already holds " << m << ", ignored\n";
                continue;
            } else {
                k.waitingFor = m;
                k.blockedAt = order++;
                std::cout << tn << " blocks on " << m << " (owner " << tasks[static_cast<std::size_t>(o->second)].name << ")\n";
            }
        } else {
            auto o = owner.find(m);
            if (o == owner.end() || o->second != t) {
                std::cout << tn << " does not hold " << m << ", ignored\n";
                continue;
            }
            owner.erase(o);
            int next = -1;
            for (std::size_t i = 0; i < tasks.size(); ++i) {
                if (tasks[i].waitingFor != m) continue;
                if (next < 0) { next = static_cast<int>(i); continue; }
                const Task& b = tasks[static_cast<std::size_t>(next)];
                if (tasks[i].eff > b.eff || (tasks[i].eff == b.eff && tasks[i].blockedAt < b.blockedAt))
                    next = static_cast<int>(i);
            }
            std::cout << tn << " unlocks " << m;
            if (next >= 0) {
                tasks[static_cast<std::size_t>(next)].waitingFor.clear();
                owner[m] = next;
                std::cout << ", " << tasks[static_cast<std::size_t>(next)].name << " acquires";
            }
            std::cout << '\n';
        }
        recompute();
    }
    std::cout << "final:";
    for (const Task& k : tasks) std::cout << ' ' << k.name << '=' << k.eff;
    std::cout << '\n';
}
```

```hint
Recompute from scratch each time: start every task at its floor, then repeatedly push each waiter's value
to the owner of the mutex it waits on until nothing changes. With no cycles this terminates quickly.
```

```hint
Remember to compare waiters by effective priority, not base priority, when handing over a mutex.
```

```stdin
mode precise
task low 1
task mid 5
task high 9
lock low bus
lock high bus
unlock low bus
unlock high bus
```

```expected
low locks bus
high blocks on bus (owner low)
  low: priority 1 -> 9
low unlocks bus, high acquires
  low: priority 9 -> 1
high unlocks bus
final: low=1 mid=5 high=9
```

```stdin
mode precise
task L 1
task M 4
task H 8
lock L a
lock L b
lock M b
lock H a
unlock L a
unlock L b
```

```expected
L locks a
L locks b
M blocks on b (owner L)
  L: priority 1 -> 4
H blocks on a (owner L)
  L: priority 4 -> 8
L unlocks a, H acquires
  L: priority 8 -> 4
L unlocks b, M acquires
  L: priority 4 -> 1
final: L=1 M=4 H=8
```

```stdin
mode simple
task L 1
task M 4
task H 8
lock L a
lock L b
lock M b
lock H a
unlock L a
unlock L b
```

```expected hidden
L locks a
L locks b
M blocks on b (owner L)
  L: priority 1 -> 4
H blocks on a (owner L)
  L: priority 4 -> 8
L unlocks a, H acquires
L unlocks b, M acquires
  L: priority 8 -> 1
final: L=1 M=4 H=8
```

```stdin
mode precise
task t1 1
task t2 3
task t3 6
task t4 9
lock t1 x
lock t2 y
lock t2 x
lock t3 y
lock t4 y
lock t3 z
unlock t1 x
unlock t2 x
unlock t2 y
unlock t2 y
unlock t4 y
```

```expected hidden
t1 locks x
t2 locks y
t2 blocks on x (owner t1)
  t1: priority 1 -> 3
t3 blocks on y (owner t2)
  t1: priority 3 -> 6
  t2: priority 3 -> 6
t4 blocks on y (owner t2)
  t1: priority 6 -> 9
  t2: priority 6 -> 9
t3 is blocked, ignored
t1 unlocks x, t2 acquires
  t1: priority 9 -> 1
t2 unlocks x
t2 unlocks y, t4 acquires
  t2: priority 9 -> 3
t2 does not hold y, ignored
t4 unlocks y, t3 acquires
final: t1=1 t2=3 t3=6 t4=9
```

```stdin
mode simple
task a 2
task b 7
task c 4
lock a m
lock a m
lock c m
lock b m
lock c n
unlock b m
unlock a m
unlock c m
unlock b m
```

```expected hidden
a locks m
a already holds m, ignored
c blocks on m (owner a)
  a: priority 2 -> 4
b blocks on m (owner a)
  a: priority 4 -> 7
c is blocked, ignored
b is blocked, ignored
a unlocks m, b acquires
  a: priority 7 -> 2
c is blocked, ignored
b unlocks m, c acquires
final: a=2 b=7 c=4
```
:::

The second and third tests are the same trace: in `simple` mode L keeps priority 8 after releasing `a`
because it still holds `b`. That's a longer-than-necessary boost, harmless for correctness but a source of
surprising timing, and a good thing to mention when asked how your RTOS implements inheritance.

:::exercise Deferred interrupt handling {hard}
An ISR posts work items to a bounded queue; a handler task processes them. A higher-priority task sometimes
takes the CPU. Simulate it and report latencies and drops.

**Input:** `queue CAP` (queue capacity), `service S` (ticks of handler CPU time per item), any number of
`busy START LEN` lines (the higher-priority task owns the CPU during ticks `START` to `START + LEN - 1`), and
`irq T` lines (an interrupt posts one item at tick `T`). Items are numbered from 1 in order of arrival time,
input order among equal times.

**Each tick `t`**, starting at 0, until every item is done or dropped:

1. The ISR posts this tick's items in order. An item that finds the queue full is **dropped** (the ISR can't
   block). Then record the queue depth.
2. If the higher-priority task owns this tick, the handler doesn't run. Count the tick as a **preempted
   tick** if the handler had work (a current item or a non-empty queue).
3. Otherwise, if the handler has no current item and the queue isn't empty, it takes the front item (freeing
   its queue slot). If it has a current item, it works on it for this tick; an item that gets its `S`-th tick
   of work is done at `t + 1`.

**Output:** one line per item: `item K (t=A): done at D, latency L` (`L = D - A`) or `item K (t=A): dropped`.
Then `dropped N, max latency M, max depth Q, preempted ticks P` (`M` is 0 if nothing completed).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
        // queue / service / busy / irq
    }
}
```

```cpp solution
#include <algorithm>
#include <deque>
#include <iostream>
#include <string>
#include <vector>

struct Item {
    long arrival;
    long done = -1;
    bool dropped = false;
};

int main() {
    std::size_t capacity = 1;
    long service = 1;
    std::vector<Item> items;
    std::vector<std::pair<long, long>> busy;   // [start, start + len)
    std::string word;
    while (std::cin >> word) {
        if (word == "queue") std::cin >> capacity;
        else if (word == "service") std::cin >> service;
        else if (word == "irq") {
            Item it;
            std::cin >> it.arrival;
            items.push_back(it);
        } else if (word == "busy") {
            long s, l;
            std::cin >> s >> l;
            busy.push_back({s, s + l});
        }
    }
    std::stable_sort(items.begin(), items.end(), [](const Item& a, const Item& b) { return a.arrival < b.arrival; });
    std::deque<std::size_t> q;
    std::size_t next = 0, finished = 0, maxDepth = 0;
    long current = -1, left = 0;
    long busyTicks = 0;
    for (long t = 0; finished < items.size(); ++t) {
        while (next < items.size() && items[next].arrival == t) {   // ISR posts
            if (q.size() == capacity) {
                items[next].dropped = true;
                ++finished;
            } else {
                q.push_back(next);
            }
            ++next;
        }
        maxDepth = std::max(maxDepth, q.size());
        bool cpuTaken = false;
        for (const auto& [s, e] : busy) cpuTaken = cpuTaken || (t >= s && t < e);
        if (cpuTaken) {
            if (current >= 0 || !q.empty()) ++busyTicks;
            continue;
        }
        if (current < 0 && !q.empty()) {
            current = static_cast<long>(q.front());
            q.pop_front();
            left = service;
        }
        if (current >= 0 && --left == 0) {
            items[static_cast<std::size_t>(current)].done = t + 1;
            ++finished;
            current = -1;
        }
    }
    long maxLatency = 0;
    std::size_t dropped = 0;
    for (std::size_t i = 0; i < items.size(); ++i) {
        const Item& it = items[i];
        std::cout << "item " << i + 1 << " (t=" << it.arrival << "): ";
        if (it.dropped) {
            std::cout << "dropped\n";
            ++dropped;
        } else {
            std::cout << "done at " << it.done << ", latency " << it.done - it.arrival << '\n';
            maxLatency = std::max(maxLatency, it.done - it.arrival);
        }
    }
    std::cout << "dropped " << dropped << ", max latency " << maxLatency << ", max depth " << maxDepth
              << ", preempted ticks " << busyTicks << '\n';
}
```

```hint
Sort the arrivals with `std::stable_sort` and walk through them with an index as time advances. The queue
holds item indices; the handler has a "current item" and the ticks left on it.
```

```stdin
queue 2
service 2
irq 0
irq 1
irq 2
irq 3
```

```expected
item 1 (t=0): done at 2, latency 2
item 2 (t=1): done at 4, latency 3
item 3 (t=2): done at 6, latency 4
item 4 (t=3): done at 8, latency 5
dropped 0, max latency 5, max depth 2, preempted ticks 0
```

```stdin
queue 3
service 1
busy 1 5
irq 0
irq 1
irq 1
irq 2
irq 3
irq 9
```

```expected
item 1 (t=0): done at 1, latency 1
item 2 (t=1): done at 7, latency 6
item 3 (t=1): done at 8, latency 7
item 4 (t=2): done at 9, latency 7
item 5 (t=3): dropped
item 6 (t=9): done at 10, latency 1
dropped 1, max latency 7, max depth 3, preempted ticks 5
```

```stdin
queue 1
service 3
irq 5
irq 5
irq 5
irq 0
```

```expected hidden
item 1 (t=0): done at 3, latency 3
item 2 (t=5): done at 8, latency 3
item 3 (t=5): dropped
item 4 (t=5): dropped
dropped 2, max latency 3, max depth 1, preempted ticks 0
```

```stdin
queue 4
service 2
busy 2 3
busy 8 2
irq 1
irq 2
irq 2
irq 6
irq 7
irq 8
irq 8
irq 8
```

```expected hidden
item 1 (t=1): done at 6, latency 5
item 2 (t=2): done at 8, latency 6
item 3 (t=2): done at 12, latency 10
item 4 (t=6): done at 14, latency 8
item 5 (t=7): done at 16, latency 9
item 6 (t=8): done at 18, latency 10
item 7 (t=8): dropped
item 8 (t=8): dropped
dropped 2, max latency 10, max depth 4, preempted ticks 5
```
:::

:::exercise Response times with blocking {hard}
Extend response-time analysis with blocking from shared resources under the immediate priority ceiling
protocol.

**Input:** `task NAME C T D` lines (execution time, period, deadline) and `cs TASK RESOURCE LEN` lines (the
task has a critical section of `LEN` ticks on `RESOURCE`; a task may have several).

**Rules:**

- Priorities are **deadline-monotonic**: shorter deadline is higher priority; equal deadlines keep input
  order (earlier is higher).
- A resource's **ceiling** is the highest-priority task that uses it.
- Task `i`'s **blocking time** `B` is the longest critical section of any **lower**-priority task on a
  resource whose ceiling is at least `i`'s priority (0 if none). Under the ceiling protocol, `i` can be blocked
  at most once, by one such section, even when `i` doesn't use that resource itself.
- Response time: start at `C_i + B_i + sum of C_j` over higher-priority tasks `j`, then iterate
  `R = C_i + B_i + sum of ceil(R / T_j) * C_j` until it stops changing. If `R` ever exceeds `D_i`, stop: miss.

**Output:** first `ceiling(RES) = TASK` for each resource in alphabetical order. Then one line per task in
priority order: `NAME: B=<b> R=<r> D=<d> OK` or `NAME: B=<b> R><d> MISS`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
        // task NAME C T D / cs TASK RESOURCE LEN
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
    long c, t, d;
    std::size_t rank = 0;   // 0 = highest priority
};

struct Section {
    std::string task, resource;
    long len;
};

int main() {
    std::vector<Task> tasks;
    std::vector<Section> sections;
    std::string word;
    while (std::cin >> word) {
        if (word == "task") {
            Task k;
            std::cin >> k.name >> k.c >> k.t >> k.d;
            tasks.push_back(k);
        } else if (word == "cs") {
            Section s;
            std::cin >> s.task >> s.resource >> s.len;
            sections.push_back(s);
        }
    }
    std::stable_sort(tasks.begin(), tasks.end(), [](const Task& a, const Task& b) { return a.d < b.d; });
    std::map<std::string, std::size_t> rankOf;
    for (std::size_t i = 0; i < tasks.size(); ++i) rankOf[tasks[i].name] = tasks[i].rank = i;
    // Ceiling of a resource: the highest priority (lowest rank) among its users.
    std::map<std::string, std::size_t> ceiling;
    for (const Section& s : sections) {
        std::size_t r = rankOf[s.task];
        auto it = ceiling.find(s.resource);
        if (it == ceiling.end() || r < it->second) ceiling[s.resource] = r;
    }
    for (const auto& [res, r] : ceiling) std::cout << "ceiling(" << res << ") = " << tasks[r].name << '\n';
    for (std::size_t i = 0; i < tasks.size(); ++i) {
        long b = 0;
        for (const Section& s : sections)
            if (rankOf[s.task] > i && ceiling[s.resource] <= i) b = std::max(b, s.len);
        long r = tasks[i].c + b;
        for (std::size_t j = 0; j < i; ++j) r += tasks[j].c;
        bool ok = true;
        for (;;) {
            if (r > tasks[i].d) { ok = false; break; }
            long next = tasks[i].c + b;
            for (std::size_t j = 0; j < i; ++j) next += (r + tasks[j].t - 1) / tasks[j].t * tasks[j].c;
            if (next == r) break;
            r = next;
        }
        std::cout << tasks[i].name << ": B=" << b;
        if (ok) std::cout << " R=" << r << " D=" << tasks[i].d << " OK\n";
        else std::cout << " R>" << tasks[i].d << " MISS\n";
    }
}
```

```hint
After sorting by deadline, use the index as the priority rank (0 = highest). A resource's ceiling is then the
smallest rank among its users, and "ceiling at least `i`'s priority" means `ceiling rank <= i`.
```

```stdin
task ctrl 2 10 10
task comms 3 20 20
task log 5 50 50
cs log bus 3
cs ctrl bus 1
cs comms flash 4
cs log flash 2
```

```expected
ceiling(bus) = ctrl
ceiling(flash) = comms
ctrl: B=3 R=5 D=10 OK
comms: B=3 R=8 D=20 OK
log: B=0 R=10 D=50 OK
```

```stdin
task fast 1 4 4
task slow 2 12 12
task bg 3 30 30
cs bg spi 3
cs fast spi 1
```

```expected
ceiling(spi) = fast
fast: B=3 R=4 D=4 OK
slow: B=3 R=7 D=12 OK
bg: B=0 R=7 D=30 OK
```

```stdin
task a 1 5 3
task b 2 10 10
task c 3 20 15
cs c r 2
cs b r 1
```

```expected hidden
ceiling(r) = b
a: B=0 R=1 D=3 OK
b: B=2 R=5 D=10 OK
c: B=0 R=7 D=15 OK
```

```stdin
task only 4 10 6
cs only r 3
```

```expected hidden
ceiling(r) = only
only: B=0 R=4 D=6 OK
```

```stdin
task x 2 8 8
task y 2 8 8
task z 1 16 16
cs z q 5
cs x q 1
```

```expected hidden
ceiling(q) = x
x: B=5 R=7 D=8 OK
y: B=5 R>8 MISS
z: B=0 R=5 D=16 OK
```
:::

In the last test, `y` never touches `q` but still misses its deadline: `z` holds `q` at `x`'s ceiling, which
is above `y`. That's the price of the ceiling protocol's guarantees, and the reason to keep critical sections
on high-ceiling resources short.

Go deeper: [Response-time analysis](#/learn/rt-scheduling-theory/response-time-analysis),
[Priority inversion](#/learn/rt-synchronization-and-ipc/priority-inversion),
[Queues and mailboxes](#/learn/rt-synchronization-and-ipc/queues-and-mailboxes).
