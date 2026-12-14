---
title: Deadlock
summary: The four conditions for deadlock, the classic lock-order deadlock between two tasks, prevention by global lock ordering and by priority ceilings, timeouts as detection, wait-for graphs, and lock-order validators that find deadlocks that haven't happened yet.
---

## Two tasks, two mutexes

The textbook deadlock needs nothing exotic:

```c
void logger_task(void *arg) {                    // priority 2
    xSemaphoreTake(uart_mutex, portMAX_DELAY);
    xSemaphoreTake(flash_mutex, portMAX_DELAY);  // wants flash while holding uart
    /* copy a log record from flash to the UART */
    xSemaphoreGive(flash_mutex);
    xSemaphoreGive(uart_mutex);
}

void update_task(void *arg) {                    // priority 3
    xSemaphoreTake(flash_mutex, portMAX_DELAY);
    xSemaphoreTake(uart_mutex, portMAX_DELAY);   // wants uart while holding flash
    /* write a firmware chunk received on the UART to flash */
    xSemaphoreGive(uart_mutex);
    xSemaphoreGive(flash_mutex);
}
```

If the logger takes `uart_mutex` and is then preempted by the update task, which takes `flash_mutex`, each
task now waits for the mutex the other one holds. With `portMAX_DELAY` (wait forever) neither ever runs again,
and since neither ever gives anything back, every other task that needs the UART or the flash joins them.
The rest of the system keeps running, which is what makes deadlocks in embedded systems hard to spot: the
watchdog is still kicked by a healthy task while logging and updates are silently dead.

The interleaving that triggers it can be rare (the logger has to be preempted in the few instructions
between its two takes), so the bug survives testing and appears in the field.

## The four conditions

Coffman, Elphick and Shoshani (1971) listed four conditions that must **all** hold for a deadlock:

1. **Mutual exclusion:** a resource can be held by one task at a time.
2. **Hold and wait:** a task holds resources while waiting for others.
3. **No preemption:** a resource can't be taken away from its holder; the holder must release it.
4. **Circular wait:** there is a cycle of tasks, each waiting for a resource held by the next.

Prevention means breaking one of them, and in practice the fourth is the one you break:

- **Global lock ordering.** Rank all mutexes (say `flash` before `uart`) and require every task to take them
  in increasing rank. A cycle would need some task to take a lower-ranked mutex while holding a higher-ranked
  one, which the rule forbids. This is the standard rule in kernels and embedded code alike, and it is cheap:
  it costs a comment, a review checklist item, or a checker (below).
- **Take everything at once** (breaks hold and wait): take all needed resources in one atomic step, or
  release everything and retry when one is unavailable. With a try-lock this becomes:
  "take A; try B; if B is busy, give A back, wait a bit, start over". It works but risks **livelock**, where
  tasks keep backing off in lockstep, and it wastes CPU time that the schedulability analysis must cover.
- **Avoid nesting.** Often the cleanest fix: copy the data out under one mutex, release it, then take the
  other. The logger above can read the record into a local buffer under `flash_mutex` and print it under
  `uart_mutex` afterwards.
- **Priority ceilings.** On a single core, the priority ceiling protocols from the previous lesson prevent
  deadlock as a side effect: once a task takes any mutex its priority is at least the ceiling of that mutex,
  so no other task that uses that mutex can start until it is released. This only covers mutexes that use the
  protocol, and it does not extend to multicore.

## Timeouts: detection the cheap way

RTOS APIs let every blocking call take a timeout (`xSemaphoreTake(m, pdMS_TO_TICKS(50))`,
`k_mutex_lock(&m, K_MSEC(50))`). A timeout doesn't prevent a deadlock, but it turns "silently dead forever"
into an error path you can log, count and recover from. Two cautions:

- The recovery must release everything the task holds, or it just moves the problem.
- A timeout is not an analysis. If the timeout is shorter than the legitimate worst-case blocking time, it
  fires in normal operation; if it is much longer, the system stays stuck that long. Pick it from the
  response-time analysis, not by guessing.

Mutexes also deadlock with *themselves*: a task that takes a non-recursive mutex it already holds waits for
itself forever (FreeRTOS `xSemaphoreTake` on a mutex the caller holds simply blocks; Zephyr's `k_mutex` is
recursive, so it does not). And blocking inside an interrupt handler is not allowed at all: an ISR waiting
for a task can never be satisfied, since the task can't run until the ISR returns.

## Wait-for graphs

With single-owner resources such as mutexes, the state of the system is a **wait-for graph**: an edge from
task A to task B means "A waits for a mutex that B owns". A deadlock is exactly a cycle in this graph. Since
a blocked task waits for one mutex at a time and each mutex has at most one owner, every task has at most one
outgoing edge, so detecting the cycle is just following the chain from the task that just blocked.

The simulation below runs two tasks one operation at a time (the order is the script), and detects the
cycle when it closes:

```cpp run
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::map<std::string, std::string> owner;      // mutex -> task
    std::map<std::string, std::string> waitsFor;   // task -> mutex
    struct Step { std::string task, op, mutex; };
    std::vector<Step> script = {
        {"logger", "take", "uart"},
        {"update", "take", "flash"},   // preempts the logger between its two takes
        {"update", "take", "uart"},
        {"logger", "take", "flash"},
    };
    for (const Step& s : script) {
        auto it = owner.find(s.mutex);
        if (it == owner.end()) {
            owner[s.mutex] = s.task;
            std::cout << s.task << " takes " << s.mutex << '\n';
            continue;
        }
        waitsFor[s.task] = s.mutex;
        std::cout << s.task << " waits for " << s.mutex << " (held by " << it->second << ")\n";
        // follow the chain task -> owner of the mutex it waits for -> ...
        std::string path = s.task, cur = it->second;
        for (int hops = 0; hops < 10; ++hops) {
            path += " -> " + cur;
            if (cur == s.task) { std::cout << "deadlock: " << path << '\n'; break; }
            auto w = waitsFor.find(cur);
            if (w == waitsFor.end()) break;           // cur is running: no cycle
            cur = owner[w->second];
        }
    }
}
```

```output
logger takes uart
update takes flash
update waits for uart (held by logger)
logger waits for flash (held by update)
deadlock: logger -> update -> logger
```

Detection at run time is what a debugger plugin or a kernel option does; desktop operating systems and
databases also *recover* by killing a victim. An embedded system rarely has a sensible victim, so detection is
mainly a diagnostic: log it, then reset into a safe state.

## Finding deadlocks that haven't happened

The interleaving that closes the cycle may never occur on the test bench. A **lock-order validator** doesn't
need it to: every time a task takes mutex B while holding A, it records the edge A → B in a graph of *lock
classes*, across all tasks and all time. If an edge would close a cycle in that graph, some interleaving can
deadlock, even if this run didn't. The logger taking `uart` then `flash` records uart → flash; the update task
taking them in the other order, even an hour later, closes the cycle.

Linux's **lockdep** is the well-known implementation of this idea; it also tracks interrupt contexts (a lock
taken both in an ISR and in task code with interrupts enabled is a deadlock waiting to happen). On a small
RTOS you can get much of the value by logging take/give events on the test bench (or from a trace tool) and
running a validator offline, which is the hard exercise below.

:::quiz
A team requires every task to take mutexes in a fixed global order. Which deadlock condition does that break?

- [ ] Mutual exclusion
- [ ] Hold and wait
- [ ] No preemption
- [x] Circular wait

Tasks still hold mutexes while waiting for others, but a cycle of waits would need some task to take mutexes
out of order.
:::

:::quiz
A task waiting on a mutex with a 50 ms timeout gets `pdFALSE` back. What should the error path do before
retrying?

- [ ] Retry immediately: the timeout proves there is no deadlock
- [x] Release every mutex it still holds, so the tasks waiting for those can make progress
- [ ] Raise its own priority so it wins next time
- [ ] Nothing, the RTOS released its other mutexes when the timeout expired

A timeout only ends the wait. Mutexes the task already holds stay held until it gives them back, and the
tasks blocked on them stay blocked.
:::

:::exercise Lock ranking check {easy}
A project ranks its mutexes. Check the nested lock sequences of each task against the ranking.

**Input:** the first line is `order M1 M2 ... Mk` (lowest rank first). Then lines `NAME n X1 ... Xn`: task
`NAME` takes `X1`, then `X2` while still holding `X1`, and so on (all are held together at the end).

**Output,** one line per task:

- `NAME: ok` if every mutex has a higher rank than all mutexes taken before it in that task;
- otherwise `NAME: takes X while holding Y`, for the first `X` that breaks the rule, where `Y` is the
  highest-ranked mutex held at that point. Then, on the same line, ` (use: ...)` with the task's mutexes
  sorted by rank, space-separated.

Every mutex in a sequence appears in the `order` line, and no task takes the same mutex twice.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::istringstream order(line);
    std::string word;
    order >> word;   // "order"
    std::vector<std::string> ranked;
    while (order >> word) ranked.push_back(word);

    std::string name;
    int n;
    while (std::cin >> name >> n) {
        std::vector<std::string> seq(static_cast<std::size_t>(n));
        for (auto& s : seq) std::cin >> s;
        // TODO: check each mutex against the ones already held
        std::cout << name << ": ok\n";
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
    std::string line;
    std::getline(std::cin, line);
    std::istringstream order(line);
    std::string word;
    order >> word;   // "order"
    std::map<std::string, int> rank;
    int r = 0;
    while (order >> word) rank[word] = r++;

    std::string name;
    int n;
    while (std::cin >> name >> n) {
        std::vector<std::string> seq(static_cast<std::size_t>(n));
        for (auto& s : seq) std::cin >> s;
        int highest = -1;
        std::string highestName;
        std::string bad;
        for (const auto& m : seq) {
            if (rank[m] < highest) { bad = m; break; }
            highest = rank[m];
            highestName = m;
        }
        if (bad.empty()) {
            std::cout << name << ": ok\n";
            continue;
        }
        std::sort(seq.begin(), seq.end(),
                  [&](const std::string& a, const std::string& b) { return rank[a] < rank[b]; });
        std::cout << name << ": takes " << bad << " while holding " << highestName << " (use:";
        for (const auto& m : seq) std::cout << ' ' << m;
        std::cout << ")\n";
    }
}
```

```hint
Map each mutex name to its rank. Walking a sequence, remember the highest rank taken so far; the first
mutex with a lower rank is the violation.
```

```stdin
order flash uart spi
logger 2 uart flash
update 2 flash uart
sensor 3 flash uart spi
```

```expected
logger: takes flash while holding uart (use: flash uart)
update: ok
sensor: ok
```

```stdin
order a b c d e
t1 1 c
t2 4 a e b d
t3 3 b d c
t4 2 e d
t5 4 a b c e
```

```expected hidden
t1: ok
t2: takes b while holding e (use: a b d e)
t3: takes c while holding d (use: b c d)
t4: takes d while holding e (use: d e)
t5: ok
```
:::

:::exercise Wait-for graph {medium}
Simulate tasks taking and releasing mutexes, and detect deadlocks as they form.

**Input:** operations, one per line, `TASK lock M` or `TASK unlock M`, executed in order. Tasks and mutexes
come into existence when first named. Mutexes are not recursive. Waiters are served first come, first served.

**Rules:**

- An operation by a task that is currently blocked prints `TASK is blocked, ignored`.
- `lock` of a free mutex: the task owns it, `TASK takes M`. Of a mutex the task already owns:
  `TASK already holds M` (nothing changes). Otherwise the task blocks: print `TASK waits for M (held by O)`,
  then follow the wait-for chain from `TASK`: the owner `O`, then the owner of the mutex `O` waits for, and so
  on, until reaching a task that is not blocked (print nothing more), `TASK` itself (print
  `deadlock: TASK -> O -> ... -> TASK`), or a task already seen on this chain other than `TASK` (print
  `TASK is stuck behind a deadlock`).
- `unlock` of a mutex the task doesn't own: `TASK does not hold M, ignored`. Otherwise, if nobody waits,
  `TASK releases M`; else the first waiter takes it and is no longer blocked:
  `TASK releases M, W takes it`.
- At the end print `blocked: NAMES` with the blocked tasks in alphabetical order, or `blocked: none`.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<std::string, std::string> owner;   // mutex -> task
    std::string task, op, m;
    while (std::cin >> task >> op >> m) {
        if (op == "lock") {
            if (!owner.count(m)) {
                owner[m] = task;
                std::cout << task << " takes " << m << '\n';
            }
            // TODO: already held, blocking, wait-for chain
        } else {
            owner.erase(m);
            std::cout << task << " releases " << m << '\n';
        }
    }
    std::cout << "blocked: none\n";
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <map>
#include <set>
#include <string>

int main() {
    std::map<std::string, std::string> owner;                // mutex -> task
    std::map<std::string, std::deque<std::string>> waiters;  // mutex -> FIFO of tasks
    std::map<std::string, std::string> waitsFor;             // blocked task -> mutex
    std::string task, op, m;
    while (std::cin >> task >> op >> m) {
        if (waitsFor.count(task)) {
            std::cout << task << " is blocked, ignored\n";
            continue;
        }
        if (op == "lock") {
            auto it = owner.find(m);
            if (it == owner.end()) {
                owner[m] = task;
                std::cout << task << " takes " << m << '\n';
                continue;
            }
            if (it->second == task) {
                std::cout << task << " already holds " << m << '\n';
                continue;
            }
            waitsFor[task] = m;
            waiters[m].push_back(task);
            std::cout << task << " waits for " << m << " (held by " << it->second << ")\n";
            std::string path = task;
            std::set<std::string> seen = {task};
            std::string cur = it->second;
            while (true) {
                path += " -> " + cur;
                if (cur == task) { std::cout << "deadlock: " << path << '\n'; break; }
                if (seen.count(cur)) { std::cout << task << " is stuck behind a deadlock\n"; break; }
                seen.insert(cur);
                auto w = waitsFor.find(cur);
                if (w == waitsFor.end()) break;   // cur can run
                cur = owner[w->second];
            }
        } else {
            auto it = owner.find(m);
            if (it == owner.end() || it->second != task) {
                std::cout << task << " does not hold " << m << ", ignored\n";
                continue;
            }
            auto& q = waiters[m];
            if (q.empty()) {
                owner.erase(it);
                std::cout << task << " releases " << m << '\n';
            } else {
                std::string next = q.front();
                q.pop_front();
                it->second = next;
                waitsFor.erase(next);
                std::cout << task << " releases " << m << ", " << next << " takes it\n";
            }
        }
    }
    std::cout << "blocked:";
    if (waitsFor.empty()) std::cout << " none";
    for (const auto& [t, mx] : waitsFor) std::cout << ' ' << t;   // std::map: alphabetical
    std::cout << '\n';
}
```

```hint
Keep three maps: mutex → owner, mutex → FIFO of waiters, blocked task → the mutex it waits for. Each blocked
task has exactly one outgoing edge (to the owner of its mutex), so the chain is a simple loop.
```

```hint
To recognise "stuck behind a deadlock", keep a set of the tasks seen on the current chain. Reaching one that
is not the starting task means you are on a cycle that doesn't include it.
```

```stdin
logger lock uart
update lock flash
update lock uart
logger lock flash
update unlock flash
```

```expected
logger takes uart
update takes flash
update waits for uart (held by logger)
logger waits for flash (held by update)
deadlock: logger -> update -> logger
update is blocked, ignored
blocked: logger update
```

```stdin
a lock m1
b lock m2
c lock m3
a lock m2
b lock m3
c unlock m3
b unlock m2
a unlock m1
a unlock m2
b unlock m3
c lock m3
b unlock m3
c unlock m3
```

```expected
a takes m1
b takes m2
c takes m3
a waits for m2 (held by b)
b waits for m3 (held by c)
c releases m3, b takes it
b releases m2, a takes it
a releases m1
a releases m2
b releases m3
c takes m3
b does not hold m3, ignored
c releases m3
blocked: none
```

```stdin
a lock x
a lock x
b unlock x
b lock y
c lock z
a lock y
b lock z
c lock x
d lock x
d unlock x
e lock w
e unlock w
```

```expected hidden
a takes x
a already holds x
b does not hold x, ignored
b takes y
c takes z
a waits for y (held by b)
b waits for z (held by c)
c waits for x (held by a)
deadlock: c -> a -> b -> c
d waits for x (held by a)
d is stuck behind a deadlock
d is blocked, ignored
e takes w
e releases w
blocked: a b c d
```
:::

:::exercise Lock-order validator {hard}
Write an offline lock-order checker in the spirit of lockdep: it reads a trace of mutex operations from a run
that did **not** deadlock and reports every place where some other interleaving could.

**Input:** a trace, one operation per line, `TASK lock M` or `TASK unlock M`, numbered from line 1.

**Rules:** each task has a set of held mutexes, kept in the order it took them (unlocks may be out of order).
For each line:

- `unlock M` when the task doesn't hold `M`: print `line N: TASK unlocks M without holding it`, nothing else
  changes.
- `lock M` when the task already holds `M`: print `line N: TASK takes M twice` (recursive locking of a
  normal mutex), nothing else changes.
- Otherwise, for each held mutex `H`, in the order the task took them, consider the **order edge** `H -> M`.
  If the edge is already in the graph, nothing happens. If not, first search the graph for a path from `M`
  to `H`. If one exists, print
  `line N: TASK takes M while holding H, but M -> ... -> H was seen before` with the shortest path (breadth
  first; when several are equally short, take the one whose sequence of names is alphabetically smallest).
  Then add the edge either way. After all held mutexes are handled, `M` joins the held set.

At the end print `edges: E` (the number of edges), then each edge `A -> B` in alphabetical order, then
`problems: P` (the number of lines printed before).

Names are made of lowercase letters, digits and underscores.

```cpp starter
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

int main() {
    std::map<std::string, std::set<std::string>> graph;      // A -> {B, ...}
    std::map<std::string, std::vector<std::string>> held;    // task -> mutexes in order taken
    std::string task, op, m;
    while (std::cin >> task >> op >> m) {
        auto& h = held[task];
        if (op == "lock") {
            for (const auto& x : h) graph[x].insert(m);   // TODO: check for cycles first
            h.push_back(m);
        } else {
            // TODO: remove m from h
        }
    }
    std::size_t edges = 0;
    for (const auto& [a, bs] : graph) edges += bs.size();
    std::cout << "edges: " << edges << '\n';
    for (const auto& [a, bs] : graph)
        for (const auto& b : bs) std::cout << a << " -> " << b << '\n';
    std::cout << "problems: 0\n";
}
```

```cpp solution
#include <algorithm>
#include <deque>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

using Graph = std::map<std::string, std::set<std::string>>;

// Shortest path from -> to, alphabetically smallest among the shortest. Empty if none.
std::vector<std::string> shortestPath(const Graph& g, const std::string& from, const std::string& to) {
    // BFS visiting neighbours in alphabetical order. A node keeps the parent that discovered it first; since
    // each BFS level is processed in order of the (alphabetically smallest) paths that reach its nodes,
    // the first discovery gives the smallest path among the shortest.
    std::map<std::string, std::string> parent;
    std::deque<std::string> queue = {from};
    parent[from] = "";
    while (!queue.empty()) {
        std::string cur = queue.front();
        queue.pop_front();
        if (cur == to) break;
        auto it = g.find(cur);
        if (it == g.end()) continue;
        for (const auto& next : it->second) {
            if (parent.count(next)) continue;
            parent[next] = cur;
            queue.push_back(next);
        }
    }
    if (!parent.count(to)) return {};
    std::vector<std::string> path;
    for (std::string cur = to; !cur.empty(); cur = parent[cur]) path.push_back(cur);
    std::reverse(path.begin(), path.end());
    return path;
}

int main() {
    Graph graph;
    std::map<std::string, std::vector<std::string>> held;   // task -> mutexes in order taken
    std::string task, op, m;
    long line = 0, problems = 0;
    while (std::cin >> task >> op >> m) {
        ++line;
        auto& h = held[task];
        auto pos = std::find(h.begin(), h.end(), m);
        if (op == "unlock") {
            if (pos == h.end()) {
                std::cout << "line " << line << ": " << task << " unlocks " << m << " without holding it\n";
                ++problems;
            } else {
                h.erase(pos);
            }
            continue;
        }
        if (pos != h.end()) {
            std::cout << "line " << line << ": " << task << " takes " << m << " twice\n";
            ++problems;
            continue;
        }
        for (const auto& x : h) {
            if (graph.count(x) && graph[x].count(m)) continue;
            std::vector<std::string> path = shortestPath(graph, m, x);
            if (!path.empty()) {
                std::cout << "line " << line << ": " << task << " takes " << m << " while holding " << x
                          << ", but ";
                for (std::size_t i = 0; i < path.size(); ++i) std::cout << (i ? " -> " : "") << path[i];
                std::cout << " was seen before\n";
                ++problems;
            }
            graph[x].insert(m);
        }
        h.push_back(m);
    }
    std::size_t edges = 0;
    for (const auto& [a, bs] : graph) edges += bs.size();
    std::cout << "edges: " << edges << '\n';
    for (const auto& [a, bs] : graph)
        for (const auto& b : bs) std::cout << a << " -> " << b << '\n';
    std::cout << "problems: " << problems << '\n';
}
```

```hint
Store the graph as `std::map<std::string, std::set<std::string>>`: iterating a `std::set` gives the
neighbours in alphabetical order, which is what the tie-break needs.
```

```hint
Breadth-first search finds a shortest path. If each node remembers the node that discovered it *first*, and
you expand neighbours in alphabetical order, the path you rebuild is the alphabetically smallest of the
shortest ones: nodes on each level are dequeued in the order of their smallest paths.
```

```hint
Check for the path *before* inserting the edge `H -> M`; otherwise every new edge would find itself.
```

```stdin
logger lock uart
logger lock flash
logger unlock flash
logger unlock uart
update lock flash
update lock uart
update unlock uart
update unlock flash
```

```expected
line 6: update takes uart while holding flash, but uart -> flash was seen before
edges: 2
flash -> uart
uart -> flash
problems: 1
```

```stdin
t1 lock a
t1 lock b
t1 unlock a
t1 lock c
t1 unlock b
t1 unlock c
t2 lock c
t2 lock d
t2 unlock c
t2 unlock d
t3 lock d
t3 lock a
t3 unlock a
t3 lock a
t3 unlock d
t3 unlock a
t3 unlock a
```

```expected
line 12: t3 takes a while holding d, but a -> b -> c -> d was seen before
line 17: t3 unlocks a without holding it
edges: 4
a -> b
b -> c
c -> d
d -> a
problems: 2
```

```stdin
t lock a
t lock b
t lock c
t unlock b
t unlock c
t unlock a
u lock a
u lock c
u unlock c
u unlock a
v lock c
v lock a
v unlock a
v unlock c
w lock b
w lock b
w unlock b
```

```expected hidden
line 12: v takes a while holding c, but a -> c was seen before
line 16: w takes b twice
edges: 4
a -> b
a -> c
b -> c
c -> a
problems: 2
```

```stdin
x lock m1
x lock m2
x lock m3
x unlock m3
x unlock m2
x unlock m1
y lock m2
y lock m4
y unlock m4
y unlock m2
z lock m4
z lock m3
z lock m1
z unlock m1
z unlock m3
z unlock m4
x lock m3
x lock m5
x unlock m5
x unlock m3
y lock m5
y lock m2
y unlock m2
y unlock m5
```

```expected hidden
line 13: z takes m1 while holding m4, but m1 -> m2 -> m4 was seen before
line 13: z takes m1 while holding m3, but m1 -> m3 was seen before
line 22: y takes m2 while holding m5, but m2 -> m3 -> m5 was seen before
edges: 9
m1 -> m2
m1 -> m3
m2 -> m3
m2 -> m4
m3 -> m1
m3 -> m5
m4 -> m1
m4 -> m3
m5 -> m2
problems: 3
```
:::
