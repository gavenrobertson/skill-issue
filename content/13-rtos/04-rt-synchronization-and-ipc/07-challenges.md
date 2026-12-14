---
title: "Synchronization and IPC: Challenges"
summary: Hard problems - a preemptive kernel with blocking message queues, the banker's algorithm for deadlock avoidance, a zero-copy buffer pool with reference counts, and an event-group barrier with timeouts and its stale-bit trap.
---

These problems put the module's primitives together: a kernel whose tasks talk only through queues,
deadlock avoidance instead of prevention, zero-copy buffers whose ownership is tracked by reference counts,
and the barrier pattern with its failure modes.

## Warm-up: predict the output

:::quiz
A queue of capacity 2 starts empty. What does this sequence print?

```cpp
std::deque<int> q;
auto send = [&](int v) { if (q.size() < 2) q.push_back(v); else std::cout << "drop " << v << ' '; };
auto sendFront = [&](int v) { if (q.size() < 2) q.push_front(v); else std::cout << "drop " << v << ' '; };
send(1);
sendFront(2);
send(3);
std::cout << q.front() << ' ';
q.pop_front();
send(4);
for (int v : q) std::cout << v << ' ';
```

- [ ] `drop 3 1 1 4`
- [x] `drop 3 2 1 4`
- [ ] `2 1 3 4`
- [ ] `drop 3 2 4 1`

After `send(1)` and `sendFront(2)` the queue is `2 1`, full, so 3 is dropped. The front is 2; after popping
it, 4 goes to the back: `1 4`.
:::

:::quiz
An event group starts at 0. Task A waits for bits `0x3` (all) with clear on exit; task B waits for bit `0x2`
(any) with clear on exit. Then `set(0x1)` and `set(0x2)` happen. What is the value after the second set?

- [ ] `0x2`
- [ ] `0x1`
- [x] `0x0`
- [ ] `0x3`

After the first set the value is `0x1`: A needs both bits and B needs bit 1, so nobody wakes. The second set
makes it `0x3`; both A and B are satisfied by that value and both wake. Their clear-on-exit masks (`0x3` and
`0x2`) are applied afterwards, leaving `0x0`.
:::

## Problems

:::exercise Message-queue kernel {hard}
Simulate a preemptive fixed-priority kernel whose tasks communicate only through blocking queues.

**Input:**

- `run H`: simulate ticks `0` to `H - 1` at most.
- `queue NAME CAPACITY` lines.
- Task definitions: `task NAME PRIO`, then one operation per line, then `end`. Operations:
  `compute N` (N ticks of CPU), `send Q MSG`, `recv Q`, `delay N` (N ≥ 1). A task finishes after its last
  operation. All tasks are ready at time 0.

**Each tick `t`:**

1. Delayed tasks whose wake time is at most `t` become ready (`t: TASK wakes`), in definition order.
2. If no task is ready: stop if every task has finished, or if none is delayed (print `t: deadlock`).
   Otherwise the CPU is idle this tick.
3. Repeatedly pick the ready task with the highest priority (ties: earlier definition) and perform its
   current operation, **re-picking after every zero-time operation** (so a task woken by a send preempts
   the sender at once):
   - `send Q MSG`: if receivers are waiting on `Q`, print `t: TASK sent MSG to Q`, and the first waiting
     receiver gets it (`t: RECEIVER received MSG from Q`) and becomes ready, its `recv` done. Else if `Q` has
     room, the message is appended (`t: TASK sent MSG to Q`). Else the task blocks:
     `t: TASK blocks sending MSG to Q`.
   - `recv Q`: if `Q` is not empty, take the front message (`t: TASK received MSG from Q`); then, if senders
     are waiting, the first one's message is appended (`t: SENDER sent MSG to Q`) and it becomes ready, its
     `send` done. If `Q` is empty, the task blocks: `t: TASK blocks on Q`.
   - `delay N`: the task sleeps until `t + N`: `t: TASK delays until W`.
   - `compute`: the task runs for this tick, which ends the picking for tick `t`.
   Waiting senders and receivers of a queue are ordered by priority (higher first), then by when they
   started waiting.
4. A task finishes as soon as it completes its last operation: at `t + 1` if that was the last tick of a
   `compute`, at `t` otherwise. Print `TIME: TASK finished`.

The simulation ends at tick `E`: when everything finished, at a deadlock, or at `H`.

**Output:** the log lines in order, then one row per task, `NAME |...|`, with names padded to the longest,
showing ticks `0` to `E - 1`: `#` running, `-` ready but not running, `b` blocked on a queue, `z` delayed,
`.` finished. Then `NAME: finished at X`, or `NAME: blocked on Q`, `NAME: delayed`, `NAME: ready`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

struct Task {
    std::string name;
    int prio;
    std::vector<std::vector<std::string>> ops;
};

int main() {
    std::vector<Task> tasks;
    std::string word;
    long horizon = 0;
    while (std::cin >> word) {
        if (word == "run") std::cin >> horizon;
        else if (word == "queue") { std::string n; std::size_t c; std::cin >> n >> c; }
        else if (word == "task") {
            Task t;
            std::cin >> t.name >> t.prio;
            std::string op;
            while (std::cin >> op && op != "end") {
                std::vector<std::string> v = {op};
                std::string a, b;
                if (op == "send") { std::cin >> a >> b; v.push_back(a); v.push_back(b); }
                else { std::cin >> a; v.push_back(a); }
                t.ops.push_back(v);
            }
            tasks.push_back(t);
        }
    }
    // TODO: simulate
    for (const auto& t : tasks) std::cout << t.name << ": ready\n";
}
```

```cpp solution
#include <algorithm>
#include <deque>
#include <iostream>
#include <map>
#include <string>
#include <vector>

enum class State { ready, blockedSend, blockedRecv, delayed, finished };

struct Task {
    std::string name;
    int prio;
    std::vector<std::vector<std::string>> ops;
    std::size_t pc = 0;
    long remaining = 0;      // ticks left in the current compute (0 = not started)
    State state = State::ready;
    long wake = 0, finishedAt = -1;
    std::string queue;       // the queue it is blocked on
    std::string row;
};

struct Queue {
    std::size_t capacity = 0;
    std::deque<std::string> msgs;
    std::vector<int> senders, receivers;   // task indices in wait order
};

int main() {
    std::vector<Task> tasks;
    std::map<std::string, Queue> queues;
    std::string word;
    long horizon = 0;
    while (std::cin >> word) {
        if (word == "run") std::cin >> horizon;
        else if (word == "queue") { std::string n; std::cin >> n >> queues[n].capacity; }
        else if (word == "task") {
            Task t;
            std::cin >> t.name >> t.prio;
            std::string op;
            while (std::cin >> op && op != "end") {
                std::vector<std::string> v = {op};
                std::string a, b;
                if (op == "send") { std::cin >> a >> b; v.push_back(a); v.push_back(b); }
                else { std::cin >> a; v.push_back(a); }
                t.ops.push_back(v);
            }
            tasks.push_back(t);
        }
    }

    auto addWaiter = [&](std::vector<int>& list, int i) {
        auto pos = std::find_if(list.begin(), list.end(), [&](int o) { return tasks[o].prio < tasks[i].prio; });
        list.insert(pos, i);
    };
    // advance past a completed operation; finish if it was the last one
    auto advance = [&](int i, long when) {
        Task& k = tasks[i];
        ++k.pc;
        if (k.pc == k.ops.size()) {
            k.state = State::finished;
            k.finishedAt = when;
            std::cout << when << ": " << k.name << " finished\n";
        }
    };
    for (std::size_t i = 0; i < tasks.size(); ++i)
        if (tasks[i].ops.empty()) { tasks[i].state = State::finished; tasks[i].finishedAt = 0; }

    long end = horizon;
    for (long t = 0; t < horizon; ++t) {
        for (auto& k : tasks)
            if (k.state == State::delayed && k.wake <= t) {
                k.state = State::ready;
                std::cout << t << ": " << k.name << " wakes\n";
            }
        bool anyReady = false, anyDelayed = false, allDone = true;
        for (const auto& k : tasks) {
            anyReady |= k.state == State::ready;
            anyDelayed |= k.state == State::delayed;
            allDone &= k.state == State::finished;
        }
        if (allDone) { end = t; break; }
        if (!anyReady && !anyDelayed) {
            std::cout << t << ": deadlock\n";
            end = t;
            break;
        }
        int running = -1;
        while (true) {
            int best = -1;
            for (std::size_t i = 0; i < tasks.size(); ++i)
                if (tasks[i].state == State::ready && (best < 0 || tasks[i].prio > tasks[best].prio))
                    best = static_cast<int>(i);
            if (best < 0) break;
            Task& k = tasks[best];
            const auto& op = k.ops[k.pc];
            if (op[0] == "compute") {
                if (k.remaining == 0) k.remaining = std::stol(op[1]);
                running = best;
                if (--k.remaining == 0) advance(best, t + 1);
                break;
            }
            if (op[0] == "delay") {
                k.wake = t + std::stol(op[1]);
                std::cout << t << ": " << k.name << " delays until " << k.wake << '\n';
                k.state = State::delayed;
                advance(best, t);
                continue;
            }
            Queue& q = queues[op[1]];
            if (op[0] == "send") {
                const std::string& msg = op[2];
                if (!q.receivers.empty()) {
                    int r = q.receivers.front();
                    q.receivers.erase(q.receivers.begin());
                    std::cout << t << ": " << k.name << " sent " << msg << " to " << op[1] << '\n';
                    std::cout << t << ": " << tasks[r].name << " received " << msg << " from " << op[1] << '\n';
                    tasks[r].state = State::ready;
                    advance(best, t);
                    advance(r, t);
                } else if (q.msgs.size() < q.capacity) {
                    q.msgs.push_back(msg);
                    std::cout << t << ": " << k.name << " sent " << msg << " to " << op[1] << '\n';
                    advance(best, t);
                } else {
                    k.state = State::blockedSend;
                    k.queue = op[1];
                    addWaiter(q.senders, best);
                    std::cout << t << ": " << k.name << " blocks sending " << msg << " to " << op[1] << '\n';
                }
            } else {   // recv
                if (!q.msgs.empty()) {
                    std::cout << t << ": " << k.name << " received " << q.msgs.front() << " from " << op[1] << '\n';
                    q.msgs.pop_front();
                    advance(best, t);
                    if (!q.senders.empty()) {
                        int s = q.senders.front();
                        q.senders.erase(q.senders.begin());
                        const std::string& smsg = tasks[s].ops[tasks[s].pc][2];
                        q.msgs.push_back(smsg);
                        std::cout << t << ": " << tasks[s].name << " sent " << smsg << " to " << op[1] << '\n';
                        tasks[s].state = State::ready;
                        advance(s, t);
                    }
                } else {
                    k.state = State::blockedRecv;
                    k.queue = op[1];
                    addWaiter(q.receivers, best);
                    std::cout << t << ": " << k.name << " blocks on " << op[1] << '\n';
                }
            }
        }
        for (std::size_t i = 0; i < tasks.size(); ++i) {
            Task& k = tasks[i];
            char c = '.';
            if (static_cast<int>(i) == running) c = '#';
            else if (k.state == State::ready) c = '-';
            else if (k.state == State::blockedSend || k.state == State::blockedRecv) c = 'b';
            else if (k.state == State::delayed) c = 'z';
            k.row += c;
        }
    }

    std::size_t width = 0;
    for (const auto& k : tasks) width = std::max(width, k.name.size());
    for (const auto& k : tasks)
        std::cout << k.name << std::string(width - k.name.size(), ' ') << " |"
                  << k.row.substr(0, static_cast<std::size_t>(end)) << "|\n";
    for (const auto& k : tasks) {
        std::cout << k.name << ": ";
        if (k.state == State::finished) std::cout << "finished at " << k.finishedAt << '\n';
        else if (k.state == State::delayed) std::cout << "delayed\n";
        else if (k.state == State::ready) std::cout << "ready\n";
        else std::cout << "blocked on " << k.queue << '\n';
    }
}
```

```hint
Keep, per task, a program counter into its operations and the ticks left of the current `compute`. Every
zero-time operation either advances the program counter or blocks the task; either way, go back and pick
again.
```

```hint
A send that hands its message straight to a waiting receiver completes two operations: the sender's `send`
and the receiver's `recv`. Advance both program counters (either task may finish right there).
```

```hint
Rows are built at the end of each tick from each task's state then, so a task woken by a send late in the
tick still shows `-` (or `#`) for that tick.
```

```stdin
run 30
queue q 1
task prod 2
compute 1
send q a
send q b
send q c
compute 1
send q d
end
task cons 1
recv q
compute 2
recv q
compute 2
recv q
recv q
compute 1
end
```

```expected
1: prod sent a to q
1: prod blocks sending b to q
1: cons received a from q
1: prod sent b to q
1: prod blocks sending c to q
3: cons received b from q
3: prod sent c to q
4: prod blocks sending d to q
6: cons received c from q
6: prod sent d to q
6: prod finished
6: cons received d from q
7: cons finished
prod |#bb#bb.|
cons |-##-###|
prod: finished at 6
cons: finished at 7
```

```stdin
run 20
queue ab 1
queue ba 1
task alice 2
compute 1
recv ba
send ab hello
end
task bob 1
compute 1
recv ab
send ba hi
end
```

```expected
1: alice blocks on ba
2: bob blocks on ab
3: deadlock
alice |#bb|
bob   |-#b|
alice: blocked on ba
bob: blocked on ab
```

```stdin
run 40
queue cmd 1
queue rsp 1
task ui 1
compute 1
send cmd c1
send cmd c2
send cmd c3
recv rsp
recv rsp
compute 2
end
task ctrl 3
recv cmd
compute 2
send rsp r1
recv cmd
compute 1
delay 3
recv cmd
send rsp r2
end
task log 2
delay 2
compute 3
end
```

```expected hidden
0: ctrl blocks on cmd
0: log delays until 2
1: ui sent c1 to cmd
1: ctrl received c1 from cmd
2: log wakes
3: ctrl sent r1 to rsp
3: ctrl blocks on cmd
6: log finished
6: ui sent c2 to cmd
6: ctrl received c2 from cmd
7: ctrl delays until 10
7: ui sent c3 to cmd
7: ui received r1 from rsp
7: ui blocks on rsp
10: ctrl wakes
10: ctrl received c3 from cmd
10: ctrl sent r2 to rsp
10: ui received r2 from rsp
10: ctrl finished
12: ui finished
ui   |#------bbb##|
ctrl |b##bbb#zzz..|
log  |zz-###......|
ui: finished at 12
ctrl: finished at 10
log: finished at 6
```

```stdin
run 12
queue q 3
task fast 5
delay 4
send q x
delay 4
send q y
end
task slow 1
compute 10
recv q
recv q
recv q
end
```

```expected hidden
0: fast delays until 4
4: fast wakes
4: fast sent x to q
4: fast delays until 8
8: fast wakes
8: fast sent y to q
8: fast finished
10: slow received x from q
10: slow received y from q
10: slow blocks on q
11: deadlock
fast |zzzzzzzz...|
slow |##########b|
fast: finished at 8
slow: blocked on q
```
:::

:::exercise Banker's algorithm {hard}
Implement Dijkstra's banker's algorithm: grant a resource request only if the system stays in a **safe
state**, one where some order lets every process obtain its maximum claim and finish.

**Input:** `total A B ...` (units of each resource type), then `process NAME MAX...` lines (each process's
maximum claim, same number of values), then commands:

- `NAME request R...`
- `NAME release R...`
- `NAME finish`: the process releases everything it holds and leaves the system.

Vectors are printed as `(a b c)`. Allocations start at zero. `need = max - allocation`.

**Rules,** for each command:

- A command by a process that has finished: `NAME has finished`.
- `request`: if `allocation + R` exceeds the maximum in some component:
  `NAME request (R): exceeds its claim`. Else if `R` exceeds what is available in some component:
  `NAME request (R): must wait`. Else tentatively grant it and run the safety check: starting with
  `work = available`, repeatedly take the **first** process (in definition order) that has not finished,
  is not yet in the order, and has `need <= work`; add its allocation to `work` and append it. If every
  remaining process gets into the order, the request is granted:
  `NAME request (R): granted, safe order P1 P2 ...`; otherwise it is undone:
  `NAME request (R): denied, unsafe`.
- `release`: if `R` exceeds the allocation in some component, `NAME release (R): more than held`; else
  `NAME release (R): available (V)`.
- `finish`: `NAME finished: available (V)`.

At the end print one line per process, `NAME: alloc (A) need (N)` or `NAME: finished`, then
`available (V)`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    std::vector<long> total;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        in >> first;
        if (first == "total") {
            long v;
            while (in >> v) total.push_back(v);
        }
        // TODO: processes and commands
    }
    std::cout << "available (";
    for (std::size_t i = 0; i < total.size(); ++i) std::cout << (i ? " " : "") << total[i];
    std::cout << ")\n";
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

using Vec = std::vector<long>;

std::string show(const Vec& v) {
    std::string s = "(";
    for (std::size_t i = 0; i < v.size(); ++i) s += (i ? " " : "") + std::to_string(v[i]);
    return s + ")";
}

bool lessEq(const Vec& a, const Vec& b) {
    for (std::size_t i = 0; i < a.size(); ++i)
        if (a[i] > b[i]) return false;
    return true;
}

struct Process {
    std::string name;
    Vec max, alloc;
    bool finished = false;
};

int main() {
    std::string line;
    Vec available;
    std::vector<Process> procs;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first, cmd;
        if (!(in >> first)) continue;
        if (first == "total") {
            long v;
            while (in >> v) available.push_back(v);
            continue;
        }
        if (first == "process") {
            Process p;
            in >> p.name;
            long v;
            while (in >> v) p.max.push_back(v);
            p.alloc.assign(p.max.size(), 0);
            procs.push_back(p);
            continue;
        }
        in >> cmd;
        Process* p = nullptr;
        for (auto& q : procs)
            if (q.name == first) p = &q;
        if (p == nullptr) continue;
        if (p->finished) { std::cout << first << " has finished\n"; continue; }
        Vec r;
        long v;
        while (in >> v) r.push_back(v);
        const std::size_t n = available.size();

        if (cmd == "finish") {
            for (std::size_t i = 0; i < n; ++i) { available[i] += p->alloc[i]; p->alloc[i] = 0; }
            p->finished = true;
            std::cout << first << " finished: available " << show(available) << '\n';
        } else if (cmd == "release") {
            if (!lessEq(r, p->alloc)) {
                std::cout << first << " release " << show(r) << ": more than held\n";
                continue;
            }
            for (std::size_t i = 0; i < n; ++i) { available[i] += r[i]; p->alloc[i] -= r[i]; }
            std::cout << first << " release " << show(r) << ": available " << show(available) << '\n';
        } else {   // request
            Vec after(n);
            for (std::size_t i = 0; i < n; ++i) after[i] = p->alloc[i] + r[i];
            std::cout << first << " request " << show(r) << ": ";
            if (!lessEq(after, p->max)) { std::cout << "exceeds its claim\n"; continue; }
            if (!lessEq(r, available)) { std::cout << "must wait\n"; continue; }
            for (std::size_t i = 0; i < n; ++i) { available[i] -= r[i]; p->alloc[i] += r[i]; }

            Vec work = available;
            std::vector<bool> done(procs.size(), false);
            std::vector<std::string> order;
            std::size_t remaining = 0;
            for (const auto& q : procs) remaining += q.finished ? 0 : 1;
            bool progress = true;
            while (progress) {
                progress = false;
                for (std::size_t j = 0; j < procs.size(); ++j) {
                    const Process& q = procs[j];
                    if (q.finished || done[j]) continue;
                    Vec need(n);
                    for (std::size_t i = 0; i < n; ++i) need[i] = q.max[i] - q.alloc[i];
                    if (!lessEq(need, work)) continue;
                    for (std::size_t i = 0; i < n; ++i) work[i] += q.alloc[i];
                    done[j] = true;
                    order.push_back(q.name);
                    progress = true;
                    break;   // restart from the first process
                }
            }
            if (order.size() == remaining) {
                std::cout << "granted, safe order";
                for (const auto& s : order) std::cout << ' ' << s;
                std::cout << '\n';
            } else {
                for (std::size_t i = 0; i < n; ++i) { available[i] += r[i]; p->alloc[i] -= r[i]; }
                std::cout << "denied, unsafe\n";
            }
        }
    }
    for (const auto& p : procs) {
        if (p.finished) { std::cout << p.name << ": finished\n"; continue; }
        Vec need(p.max.size());
        for (std::size_t i = 0; i < need.size(); ++i) need[i] = p.max[i] - p.alloc[i];
        std::cout << p.name << ": alloc " << show(p.alloc) << " need " << show(need) << '\n';
    }
    std::cout << "available " << show(available) << '\n';
}
```

```hint
Grant first, then check. If the check fails, undo exactly what you did: add the request back to
`available` and subtract it from the allocation.
```

```hint
"Take the first process that can finish, then start scanning from the beginning again" gives a unique order.
A finished process holds nothing and has left the system: it doesn't appear in the order.
```

```stdin
total 10 5 7
process p0 7 5 3
process p1 3 2 2
process p2 9 0 2
process p3 2 2 2
process p4 4 3 3
p0 request 0 1 0
p1 request 2 0 0
p2 request 3 0 2
p3 request 2 1 1
p4 request 0 0 2
p1 request 1 0 2
p4 request 3 3 0
p0 request 0 2 0
p3 request 1 1 1
```

```expected
p0 request (0 1 0): granted, safe order p0 p1 p2 p3 p4
p1 request (2 0 0): granted, safe order p0 p1 p2 p3 p4
p2 request (3 0 2): granted, safe order p1 p0 p2 p3 p4
p3 request (2 1 1): granted, safe order p1 p3 p0 p2 p4
p4 request (0 0 2): granted, safe order p1 p3 p0 p2 p4
p1 request (1 0 2): granted, safe order p1 p3 p0 p2 p4
p4 request (3 3 0): must wait
p0 request (0 2 0): denied, unsafe
p3 request (1 1 1): exceeds its claim
p0: alloc (0 1 0) need (7 4 3)
p1: alloc (3 0 2) need (0 2 0)
p2: alloc (3 0 2) need (6 0 0)
p3: alloc (2 1 1) need (0 1 1)
p4: alloc (0 0 2) need (4 3 1)
available (2 3 0)
```

```stdin
total 4
process a 3
process b 3
a request 2
b request 1
b request 1
a request 1
a finish
a request 1
b request 2
b release 5
b release 1
```

```expected
a request (2): granted, safe order a b
b request (1): granted, safe order a b
b request (1): denied, unsafe
a request (1): granted, safe order a b
a finished: available (3)
a has finished
b request (2): granted, safe order b
b release (5): more than held
b release (1): available (2)
a: finished
b: alloc (2) need (1)
available (2)
```

```stdin
total 6 4
process x 4 2
process y 3 3
process z 5 1
x request 2 1
y request 1 2
z request 2 0
z request 1 1
x request 1 1
y request 2 1
z request 0 1
x release 1 0
z request 1 0
y finish
z request 2 0
x finish
z request 1 0
z release 3 0
y request 1 1
```

```expected hidden
x request (2 1): granted, safe order x y z
y request (1 2): granted, safe order x y z
z request (2 0): denied, unsafe
z request (1 1): denied, unsafe
x request (1 1): granted, safe order x y z
y request (2 1): must wait
z request (0 1): must wait
x release (1 0): available (3 0)
z request (1 0): granted, safe order x y z
y finished: available (3 2)
z request (2 0): denied, unsafe
x finished: available (5 4)
z request (1 0): granted, safe order z
z release (3 0): more than held
y has finished
x: finished
y: finished
z: alloc (2 0) need (3 1)
available (4 4)
```
:::

:::exercise Zero-copy buffer pool {hard}
Large messages travel as buffer references, not copies. Track ownership with reference counts and catch the
classic mistakes.

**Input:** `pool N` (buffers `buf#0` to `buf#N-1`), then commands (handle names are per task, so two tasks
can both have a handle called `h`):

- `TASK alloc H`: take the lowest-numbered free buffer, with reference count 1, as the task's handle `H`.
- `TASK write H TEXT`, `TASK read H`
- `TASK send H Q`: put a reference to the buffer on queue `Q` (unbounded FIFO). The reference count grows by
  one; the task keeps its own handle.
- `TASK recv Q H`: take the oldest reference from `Q` as the task's handle `H` (the reference moves, the
  count doesn't change).
- `TASK release H`: drop the task's handle. The count drops by one; at zero the buffer returns to the pool,
  and its contents are erased.

**Rules and messages** (checked in this order; an error changes nothing):

- `alloc`/`recv` into a handle name the task is already using: `TASK: H already in use`.
- `write`/`read`/`send`/`release` of a handle the task doesn't have: `TASK: no handle H` (this is how
  double releases and use after release show up).
- `alloc` with no free buffer: `TASK: pool empty`. `recv` from an empty queue: `TASK: Q is empty`.
- `write` to a buffer whose count is above 1: `TASK: buf#i is shared, write refused` (someone else may be
  reading it).
- Successes: `TASK: H = buf#i` (alloc), `TASK: H = buf#i from Q` (recv), `TASK: buf#i = TEXT` (write),
  `TASK: buf#i holds TEXT` (read; a buffer that was never written since allocation holds `(empty)`),
  `TASK: buf#i -> Q (refs R)` (send), `TASK: buf#i back to pool` or `TASK: buf#i released (refs R)`.

**At the end** print `free: F of N`, then each buffer still in use, in number order:
`buf#i refs R: HOLDERS`, where the holders are the `TASK:H` handles in alphabetical order (by task, then
handle) followed by `Q` for each reference waiting in a queue, in queue-name order (a queue appears once per
reference it holds), all space-separated.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    int n;
    std::cin >> word >> n;
    std::string task, cmd;
    while (std::cin >> task >> cmd) {
        std::string a, b;
        if (cmd == "alloc" || cmd == "read" || cmd == "release") std::cin >> a;
        else std::cin >> a >> b;
        // TODO
    }
    std::cout << "free: " << n << " of " << n << '\n';
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

struct Buffer {
    int refs = 0;
    std::string data;
};

int main() {
    std::string word;
    int n;
    std::cin >> word >> n;
    std::vector<Buffer> bufs(static_cast<std::size_t>(n));
    std::map<std::pair<std::string, std::string>, int> handles;   // (task, handle) -> buffer
    std::map<std::string, std::deque<int>> queues;
    auto name = [](int i) { return "buf#" + std::to_string(i); };

    std::string task, cmd;
    while (std::cin >> task >> cmd) {
        std::string a, b;
        if (cmd == "alloc" || cmd == "read" || cmd == "release") std::cin >> a;
        else std::cin >> a >> b;
        std::cout << task << ": ";

        if (cmd == "alloc" || cmd == "recv") {
            const std::string& h = cmd == "alloc" ? a : b;
            if (handles.count({task, h})) { std::cout << h << " already in use\n"; continue; }
            if (cmd == "alloc") {
                int found = -1;
                for (int i = 0; i < n && found < 0; ++i)
                    if (bufs[static_cast<std::size_t>(i)].refs == 0) found = i;
                if (found < 0) { std::cout << "pool empty\n"; continue; }
                bufs[static_cast<std::size_t>(found)].refs = 1;
                handles[{task, h}] = found;
                std::cout << h << " = " << name(found) << '\n';
            } else {
                auto& q = queues[a];
                if (q.empty()) { std::cout << a << " is empty\n"; continue; }
                int i = q.front();
                q.pop_front();
                handles[{task, h}] = i;
                std::cout << h << " = " << name(i) << " from " << a << '\n';
            }
            continue;
        }

        auto it = handles.find({task, a});
        if (it == handles.end()) { std::cout << "no handle " << a << '\n'; continue; }
        int i = it->second;
        Buffer& buf = bufs[static_cast<std::size_t>(i)];
        if (cmd == "write") {
            if (buf.refs > 1) { std::cout << name(i) << " is shared, write refused\n"; continue; }
            buf.data = b;
            std::cout << name(i) << " = " << b << '\n';
        } else if (cmd == "read") {
            std::cout << name(i) << " holds " << (buf.data.empty() ? "(empty)" : buf.data) << '\n';
        } else if (cmd == "send") {
            ++buf.refs;
            queues[b].push_back(i);
            std::cout << name(i) << " -> " << b << " (refs " << buf.refs << ")\n";
        } else {   // release
            handles.erase(it);
            if (--buf.refs == 0) {
                buf.data.clear();
                std::cout << name(i) << " back to pool\n";
            } else {
                std::cout << name(i) << " released (refs " << buf.refs << ")\n";
            }
        }
    }

    int freeCount = 0;
    for (const auto& b : bufs) freeCount += b.refs == 0 ? 1 : 0;
    std::cout << "free: " << freeCount << " of " << n << '\n';
    for (int i = 0; i < n; ++i) {
        if (bufs[static_cast<std::size_t>(i)].refs == 0) continue;
        std::cout << name(i) << " refs " << bufs[static_cast<std::size_t>(i)].refs << ':';
        for (const auto& [key, idx] : handles)
            if (idx == i) std::cout << ' ' << key.first << ':' << key.second;
        for (const auto& [qname, q] : queues)
            for (int idx : q)
                if (idx == i) std::cout << ' ' << qname;
        std::cout << '\n';
    }
}
```

```hint
Key the handles by the pair (task, handle name) in a `std::map`: iterating it then gives exactly the
alphabetical order the final report needs.
```

```hint
A queue holds buffer numbers. Sending increments the count because a new reference now exists; receiving
moves an existing reference from the queue to the task, so the count stays the same.
```

```stdin
pool 2
cam alloc f
cam write f frame1
cam send f net
cam send f disk
cam release f
net recv net f
net read f
net write f tamper
net release f
disk recv disk f
disk write f compressed
disk release f
disk release f
cam alloc f
cam read f
```

```expected
cam: f = buf#0
cam: buf#0 = frame1
cam: buf#0 -> net (refs 2)
cam: buf#0 -> disk (refs 3)
cam: buf#0 released (refs 2)
net: f = buf#0 from net
net: buf#0 holds frame1
net: buf#0 is shared, write refused
net: buf#0 released (refs 1)
disk: f = buf#0 from disk
disk: buf#0 = compressed
disk: buf#0 back to pool
disk: no handle f
cam: f = buf#0
cam: buf#0 holds (empty)
free: 1 of 2
buf#0 refs 1: cam:f
```

```stdin
pool 3
a alloc x
a alloc y
a alloc z
a alloc w
a send x q
a send x q
b recv q x
b recv q x
b recv q y
b read y
a release y
c alloc v
a write v hello
c write v hello
c send v r
a release x
```

```expected
a: x = buf#0
a: y = buf#1
a: z = buf#2
a: pool empty
a: buf#0 -> q (refs 2)
a: buf#0 -> q (refs 3)
b: x = buf#0 from q
b: x already in use
b: y = buf#0 from q
b: buf#0 holds (empty)
a: buf#1 back to pool
c: v = buf#1
a: no handle v
c: buf#1 = hello
c: buf#1 -> r (refs 2)
a: buf#0 released (refs 2)
free: 0 of 3
buf#0 refs 2: b:x b:y
buf#1 refs 2: c:v r
buf#2 refs 1: a:z
```

```stdin
pool 4
p alloc h
p write h one
p send h q1
p send h q2
p send h q1
p release h
p alloc h
p write h two
p send h q2
c1 recv q1 a
c1 recv q1 b
c1 read a
c1 read b
c1 release a
c2 recv q2 a
c2 recv q2 b
c2 read b
c2 write b changed
p release h
c2 write b changed
c2 read b
c2 release c
c2 release a
q alloc h
q alloc i
q alloc j
```

```expected hidden
p: h = buf#0
p: buf#0 = one
p: buf#0 -> q1 (refs 2)
p: buf#0 -> q2 (refs 3)
p: buf#0 -> q1 (refs 4)
p: buf#0 released (refs 3)
p: h = buf#1
p: buf#1 = two
p: buf#1 -> q2 (refs 2)
c1: a = buf#0 from q1
c1: b = buf#0 from q1
c1: buf#0 holds one
c1: buf#0 holds one
c1: buf#0 released (refs 2)
c2: a = buf#0 from q2
c2: b = buf#1 from q2
c2: buf#1 holds two
c2: buf#1 is shared, write refused
p: buf#1 released (refs 1)
c2: buf#1 = changed
c2: buf#1 holds changed
c2: no handle c
c2: buf#0 released (refs 1)
q: h = buf#2
q: i = buf#3
q: pool empty
free: 0 of 4
buf#0 refs 1: c1:b
buf#1 refs 1: c2:b
buf#2 refs 1: q:h
buf#3 refs 1: q:i
```
:::

:::exercise Barrier with timeouts {hard}
Simulate a rendezvous built on an event group, `xEventGroupSync`-style, including what happens when a
participant gives up.

**Input:** `task NAME BIT` lines (distinct bits 0-23); the barrier's mask is the union of these bits. Then
events with non-decreasing times `T`:

- `T sync TASK TIMEOUT`: the task sets its bit and waits until all bits of the mask are set (`TIMEOUT` in
  ticks, 0 means don't wait, or `forever`);
- `T clear TASK`: the task clears its own bit;
- `T end`.

Bit values are printed as `0x` and 6 uppercase hex digits.

**Rules.** Before each event, waiting tasks whose deadline (start of the wait plus timeout) is at most `T`
give up, in order of deadline and then of when they started waiting:
`D: TASK timed out (bits V), its bit stays set` with `V` the current value. The bit stays set because, as in
FreeRTOS, a sync that times out does not clear the bit the caller set. Then:

- `sync` by a task that is waiting: `T: TASK is blocked, ignored`.
- `sync`: set the task's bit. If all bits of the mask are now set, the barrier opens: count a new round and
  print `T: round K opens for NAMES`, with the waiting tasks in the order they started waiting followed by
  the caller; all of them continue, and the mask bits are cleared. Otherwise, with timeout 0:
  `T: TASK did not wait (bits V)`; else the task waits: `T: TASK waits (bits V)`.
- `clear`: clear the task's bit: `T: TASK cleared its bit (bits V)`.
- `end`: print `bits V`, `rounds K`, and `waiting: NAMES` in wait order, or `waiting: none`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    long t;
    while (std::cin >> word) {
        if (word == "task") {
            std::string name;
            int bit;
            std::cin >> name >> bit;
            continue;
        }
        t = std::stol(word);
        std::string ev;
        std::cin >> ev;
        if (ev == "end") break;
        std::string task, timeout;
        std::cin >> task;
        if (ev == "sync") std::cin >> timeout;
        std::cout << t << ": " << task << " waits (bits 0x000000)\n";
    }
    std::cout << "bits 0x000000\nrounds 0\nwaiting: none\n";
}
```

```cpp solution
#include <algorithm>
#include <iomanip>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

std::string hex(unsigned long v) {
    std::ostringstream out;
    out << "0x" << std::uppercase << std::hex << std::setw(6) << std::setfill('0') << v;
    return out.str();
}

struct Waiter { std::string task; long deadline; };   // deadline -1 = forever

int main() {
    std::map<std::string, unsigned long> bitOf;
    unsigned long mask = 0, bits = 0;
    std::vector<Waiter> waiting;
    long rounds = 0;
    std::string word;
    while (std::cin >> word) {
        if (word == "task") {
            std::string name;
            int bit;
            std::cin >> name >> bit;
            bitOf[name] = 1ul << bit;
            mask |= 1ul << bit;
            continue;
        }
        long t = std::stol(word);
        std::string ev;
        std::cin >> ev;

        std::vector<Waiter> expired, keep;
        for (const auto& w : waiting) (w.deadline >= 0 && w.deadline <= t ? expired : keep).push_back(w);
        std::stable_sort(expired.begin(), expired.end(),
                         [](const Waiter& a, const Waiter& b) { return a.deadline < b.deadline; });
        for (const auto& w : expired)
            std::cout << w.deadline << ": " << w.task << " timed out (bits " << hex(bits)
                      << "), its bit stays set\n";
        waiting = keep;

        if (ev == "end") break;
        std::string task;
        std::cin >> task;
        if (ev == "clear") {
            bits &= ~bitOf[task];
            std::cout << t << ": " << task << " cleared its bit (bits " << hex(bits) << ")\n";
            continue;
        }
        std::string timeout;
        std::cin >> timeout;
        bool isWaiting = std::any_of(waiting.begin(), waiting.end(),
                                     [&](const Waiter& w) { return w.task == task; });
        if (isWaiting) { std::cout << t << ": " << task << " is blocked, ignored\n"; continue; }
        bits |= bitOf[task];
        if ((bits & mask) == mask) {
            ++rounds;
            std::cout << t << ": round " << rounds << " opens for";
            for (const auto& w : waiting) std::cout << ' ' << w.task;
            std::cout << ' ' << task << '\n';
            waiting.clear();
            bits &= ~mask;
        } else if (timeout == "0") {
            std::cout << t << ": " << task << " did not wait (bits " << hex(bits) << ")\n";
        } else {
            waiting.push_back({task, timeout == "forever" ? -1 : t + std::stol(timeout)});
            std::cout << t << ": " << task << " waits (bits " << hex(bits) << ")\n";
        }
    }
    std::cout << "bits " << hex(bits) << "\nrounds " << rounds << "\nwaiting:";
    if (waiting.empty()) std::cout << " none";
    for (const auto& w : waiting) std::cout << ' ' << w.task;
    std::cout << '\n';
}
```

```hint
Lines start either with `task` or with a time; read the first word and decide.
```

```hint
The trap the problem demonstrates: when a task times out, its bit is still set, so the next round can open
without that task actually being at the barrier. The `clear` event is the fix applications use (clear your
own bit after a failed sync).
```

```stdin
task sensor 0
task filter 1
task logger 2
0 sync sensor 10
2 sync filter 10
5 sync logger 10
6 sync sensor 3
9 sync filter 0
12 sync logger 5
13 end
```

```expected
0: sensor waits (bits 0x000001)
2: filter waits (bits 0x000003)
5: round 1 opens for sensor filter logger
6: sensor waits (bits 0x000001)
9: sensor timed out (bits 0x000001), its bit stays set
9: filter did not wait (bits 0x000003)
12: round 2 opens for logger
bits 0x000000
rounds 2
waiting: none
```

```stdin
task a 0
task b 1
0 sync a 2
3 sync b forever
4 sync b 1
5 clear a
5 sync a 1
6 clear b
7 sync b 0
7 sync a forever
8 end
```

```expected
0: a waits (bits 0x000001)
2: a timed out (bits 0x000001), its bit stays set
3: round 1 opens for b
4: b waits (bits 0x000002)
5: b timed out (bits 0x000002), its bit stays set
5: a cleared its bit (bits 0x000002)
5: round 2 opens for a
6: b cleared its bit (bits 0x000000)
7: b did not wait (bits 0x000002)
7: round 3 opens for a
bits 0x000000
rounds 3
waiting: none
```

```stdin
task m 4
task n 8
task o 23
0 sync m 5
0 sync n 5
1 sync m 5
5 sync o 0
5 sync m forever
6 sync n 2
8 clear n
8 sync o 1
9 sync o forever
10 sync n 0
20 end
```

```expected hidden
0: m waits (bits 0x000010)
0: n waits (bits 0x000110)
1: m is blocked, ignored
5: m timed out (bits 0x000110), its bit stays set
5: n timed out (bits 0x000110), its bit stays set
5: round 1 opens for o
5: m waits (bits 0x000010)
6: n waits (bits 0x000110)
8: n timed out (bits 0x000110), its bit stays set
8: n cleared its bit (bits 0x000010)
8: o waits (bits 0x800010)
9: o timed out (bits 0x800010), its bit stays set
9: o waits (bits 0x800010)
10: round 2 opens for m o n
bits 0x000000
rounds 2
waiting: none
```

```stdin
task p 0
0 sync p 0
1 sync p forever
2 clear p
3 end
```

```expected hidden
0: round 1 opens for p
1: round 2 opens for p
2: p cleared its bit (bits 0x000000)
bits 0x000000
rounds 2
waiting: none
```
:::
