---
title: Mutexes, Semaphores and Priority Inversion
summary: Binary and counting semaphores versus mutexes (ownership, recursion, priority inheritance), priority inversion and the Mars Pathfinder story, inheritance versus ceiling protocols, the four deadlock conditions and lock ordering, queues, mailboxes, event flags and task notifications, and what you may call from an ISR.
---

"What's the difference between a mutex and a semaphore?" is probably the single most common embedded
interview question. It's a filter: the weak answer is "a mutex is a binary semaphore", the strong answer is
about **ownership** and what ownership buys you. From there interviewers move to priority inversion
(nearly always with the Mars Pathfinder story), deadlock, and which primitive you'd pick for a given job.

## Semaphores

A **semaphore** is a counter with two operations: *take* (decrement, or block while it is 0) and *give*
(increment, or wake a waiting task). It has **no owner**: any task, or an ISR, can give it.

- A **binary semaphore** counts 0 or 1. It is a **signal**: "an event happened". The classic use is ISR to
  task: the ISR gives, the handler task blocks on take. Giving it twice before anyone takes still leaves 1, so
  **events can be lost** if they arrive faster than they're handled.
- A **counting semaphore** counts up to a maximum. Two uses: **counting events** (each give is one event, none
  lost up to the maximum) and **managing a pool of N identical resources** (initialize to N, take one to use a
  buffer, give it back).

## Mutexes

A **mutex** is for **mutual exclusion**: protecting a shared resource so only one task uses it at a time.
It looks like a binary semaphore that starts at 1, but it has an **owner**, the task that locked it, and
that changes everything:

- **Only the owner may unlock it.** Many kernels check this and fail the call otherwise.
- The kernel knows whom to boost, so mutexes implement **priority inheritance** (FreeRTOS, Zephyr `k_mutex`,
  POSIX with `PTHREAD_PRIO_INHERIT`). A binary semaphore can't: it has no owner to boost.
- A **recursive** mutex lets the owner lock it again, keeping a count; it's released when the count returns
  to 0. A normal mutex locked twice by its owner deadlocks (or returns an error, depending on the kernel).
  FreeRTOS has separate recursive mutexes (`xSemaphoreCreateRecursiveMutex`, taken with
  `xSemaphoreTakeRecursive`); `std::recursive_mutex` is the standard C++ equivalent. Recursive locking is
  usually a design smell: it hides who really owns the invariant.
- **Mutexes can't be used from an ISR.** An ISR can't block, and it isn't a task that could inherit a
  priority. Signal from ISRs with semaphores, queues or notifications instead.

The crisp version: **semaphores are for signalling and counting; mutexes are for mutual exclusion, and the
difference is ownership.**

:::quiz
What is the most important difference between a mutex and a binary semaphore?

- [ ] A mutex is faster
- [x] A mutex has an owner: only the locking task may unlock it, which enables priority inheritance
- [ ] A binary semaphore can only be used from ISRs
- [ ] There is none; a mutex is a binary semaphore initialized to 1

Ownership is the whole point. It lets the kernel detect wrong unlocks, implement recursion, and boost the
owner's priority when a higher-priority task waits. "A mutex is just a binary semaphore" is the answer
interviewers are filtering out.
:::

:::quiz
A UART ISR gives a **binary** semaphore for each received byte, and a task takes it and reads one byte each
time. Bytes arrive in bursts of 4 while the task is busy. What happens?

- [ ] The task wakes 4 times
- [x] The task wakes once; three events are lost
- [ ] The ISR blocks until the task takes the semaphore
- [ ] The semaphore overflows and crashes

A binary semaphore saturates at 1: four gives before a take still mean one take succeeds. Use a counting
semaphore, or better, have the ISR push bytes into a queue or ring buffer and use the signal only as "there
is data".
:::

:::quiz
Which is the right primitive to manage a pool of 4 identical DMA buffers shared by several tasks?

- [ ] A mutex
- [ ] A binary semaphore
- [x] A counting semaphore initialized to 4 (plus a way to pick a free buffer)
- [ ] An event group

Taking the counting semaphore reserves one of the 4 buffers and blocks when all are in use; giving returns
one. You still need a free list or bitmask (protected briefly) to know *which* buffer is free.
:::

:::quiz
What happens here with a normal (non-recursive) FreeRTOS-style mutex?

```cpp
void logLine(const char* s) {
    xSemaphoreTake(logMutex, portMAX_DELAY);
    write(s);
    xSemaphoreGive(logMutex);
}

void logError(const char* s) {
    xSemaphoreTake(logMutex, portMAX_DELAY);
    logLine("ERROR: ");
    logLine(s);
    xSemaphoreGive(logMutex);
}
```

- [ ] It works; the mutex notices that the caller already owns it
- [x] `logError` deadlocks: the nested take blocks forever on a mutex the task itself holds
- [ ] It works but prints the lines out of order
- [ ] It fails to compile

A non-recursive mutex doesn't count. The fixes: a recursive mutex, or (better) an internal unlocked
`writeUnlocked()` helper that both public functions call while holding the lock once.
:::

## Priority inversion

**Priority inversion** happens when a high-priority task waits for a lower-priority one. A *bounded*
inversion is normal: H waits for L's short critical section. The dangerous case is **unbounded**:

1. L (low) locks a mutex.
2. H (high) becomes ready, preempts L, tries to lock, and blocks.
3. M (medium), which doesn't use the mutex at all, becomes ready and preempts L.

Now H waits for M, for as long as M wants to run, even though M has lower priority than H.

**Mars Pathfinder (1997)** is the story everyone tells. Days after landing, the lander began resetting
itself. The VxWorks-based flight software had a high-priority bus management task, a low-priority
meteorological task that occasionally took the mutex protecting the shared information bus, and a
medium-priority communications task that ran for long stretches. When communications preempted the
meteorological task while it held the mutex, the bus manager missed its deadline, a watchdog-style check
noticed, and the system reset. JPL reproduced it on a ground testbed with tracing, found the mutex was
created with **priority inheritance disabled**, and uploaded a patch to enable it. The resets stopped.

### The fixes

- **Priority inheritance:** while a higher-priority task waits on a mutex, the owner temporarily runs at
  the waiter's priority, so M can't preempt it. It's transitive (if the owner is itself waiting on another
  mutex, that owner is boosted too). It bounds the inversion but doesn't prevent deadlock, and blocking can
  chain across several mutexes.
- **Priority ceiling** (in particular the **immediate ceiling** protocol): each mutex has a ceiling equal to
  the highest priority of any task that uses it; locking it immediately raises the locker to the ceiling. On a
  single core a task is blocked at most once per job, for one critical section, and deadlock among these
  mutexes is impossible. The cost is that you must know every user's priority up front, and the boost happens
  even when nobody is contending. AUTOSAR/OSEK resources and POSIX `PTHREAD_PRIO_PROTECT` work this way.
- **Design fixes**, which interviewers like even more: keep critical sections short; don't share a mutex
  between very different priorities; hand the work to a single owner task via a queue so there's no lock at
  all; disable interrupts or the scheduler for a few instructions instead of using a mutex.

:::quiz
L (priority 1) holds a mutex. H (priority 8) and X (priority 5) are both blocked on it. Under priority
inheritance, what priority does L run at?

- [ ] 1
- [ ] 5
- [x] 8
- [ ] 6, the average of the waiters

The owner inherits the highest priority among the tasks blocked on the mutexes it holds. When L unlocks, the
mutex goes to the highest-priority waiter (H) and L drops back to 1.
:::

:::quiz
In the classic three-task inversion (L holds the lock, H waits for it), which task's execution makes H's
wait **unbounded**?

- [ ] L's critical section
- [x] M, a medium-priority task that never touches the lock but preempts L
- [ ] The idle task
- [ ] The tick interrupt

H waiting for L's critical section is expected and bounded. The unbounded part is any medium-priority work
that preempts L while H waits. Priority inheritance removes it by running L at H's priority.
:::

:::quiz
Which statements about the immediate priority ceiling protocol are true on a single-core system? (Select all
that apply.)

- [x] A task's priority is raised to the mutex's ceiling as soon as it locks it, even with no contention
- [x] It prevents deadlock among tasks that use only ceiling-protocol mutexes
- [ ] The ceiling is computed at runtime from the tasks currently waiting
- [x] A task can be blocked by lower-priority tasks for at most one critical section per job

The ceiling is a static property (highest priority of all potential users), fixed at design time. That
static knowledge is what buys the strong guarantees, and also why it fits statically configured systems
like AUTOSAR OS.
:::

## Deadlock

A deadlock needs all four **Coffman conditions** at once:

1. **Mutual exclusion:** the resource can be held by only one task.
2. **Hold and wait:** a task holds one resource while waiting for another.
3. **No preemption:** a resource can't be taken away from its holder.
4. **Circular wait:** a cycle of tasks, each waiting for the next one's resource.

Break any one and deadlock is impossible. In practice you break **circular wait** with a **global lock
order** (always lock `uart` before `dma`, everywhere), or **hold and wait** by acquiring everything at once
or by using a timeout and backing off (take with a timeout, on failure release what you hold and retry).
Linux's **lockdep** does what the hard exercise below does: it records "B was locked while holding A" edges
at runtime and warns as soon as an order cycle appears, even if no deadlock actually happened yet.

Other RTOS deadlock shapes: a task waiting on a queue that only it fills; two tasks each waiting on a
queue the other should send to; a task taking a non-recursive mutex twice.

:::quiz
Task 1 runs `lock(A); lock(B); ... unlock(B); unlock(A);` and task 2 runs `lock(B); lock(A); ...`. Which change
reliably prevents the deadlock?

- [ ] Give task 1 a higher priority
- [ ] Enable priority inheritance on both mutexes
- [x] Make task 2 lock A before B, like task 1
- [ ] Add a `taskYIELD()` between the two locks

Priorities and inheritance don't break the cycle: with preemption, task 1 can still be interrupted between
its two locks. A consistent global order makes a cycle impossible.
:::

:::quiz
Which of these is **not** one of the four necessary conditions for deadlock?

- [ ] Hold and wait
- [ ] Circular wait
- [x] Priority inversion
- [ ] No preemption of resources

The four are mutual exclusion, hold and wait, no preemption and circular wait. Priority inversion is a
timing problem: everyone eventually makes progress, just too late.
:::

## Passing data instead of sharing it

Often the best answer to "how do you protect this shared data?" is "don't share it": give it to one task and
send that task messages.

| Primitive | What it carries | Typical use |
|---|---|---|
| **Queue** (message queue) | N fixed-size items, FIFO, **copied** in and out | ISR to task data, producer-consumer |
| **Mailbox** | One latest value, overwritten (FreeRTOS: a length-1 queue with `xQueueOverwrite` / `xQueuePeek`; Zephyr's `k_mbox` is a different, synchronous exchange) | "Latest sensor reading" |
| **Event group / event flags** | Bits; wait for any or all of a set | Waiting for several conditions, startup sync |
| **Task notification** (FreeRTOS) | A 32-bit value in the receiving task's TCB | Lightweight ISR-to-task signal or counter |

Points interviewers probe:

- FreeRTOS queues copy **by value**. Sending a pointer to a stack local is a bug when the sender returns
  before the receiver reads it. For big items, send a pointer to a buffer whose ownership passes with the
  message (from a pool), never to a local.
- Task notifications are faster and smaller than a semaphore (no separate kernel object), but **only the
  owning task can wait** on its notification, so there's exactly one receiver.
- A full queue is a design decision: block the sender (with a timeout), drop the newest, or overwrite the
  oldest. An ISR can never block, so ISR senders must drop or overwrite, and count what they dropped.

:::quiz
A task sends `&reading` to a FreeRTOS queue created with item size `sizeof(Reading*)`, where `reading` is a
local variable, and then returns from the function. What's wrong?

- [ ] Nothing, queues copy the data
- [x] The queue copies only the pointer; the receiver may read a dead stack frame
- [ ] Queues can't hold pointers
- [ ] The queue will block forever

The queue copies whatever its item size says: here, a pointer. The `Reading` itself lives on the sender's
stack and is gone when the function returns. Send the struct by value, or a pointer to a buffer with a clear
owner.
:::

## What you may call from an ISR

An ISR runs outside any task, so it **must never block**. Rules worth stating in an interview:

- In FreeRTOS, ISRs use the `...FromISR` variants (`xQueueSendFromISR`, `xSemaphoreGiveFromISR`,
  `vTaskNotifyGiveFromISR`, ...). They never block, and they report through a `BaseType_t*` whether a
  higher-priority task was woken; you then call `portYIELD_FROM_ISR(woken)` so the switch happens on exit.
- Never call `vTaskDelay`, a blocking take, `malloc`, `printf` or a mutex function from an ISR.
- On Cortex-M ports, ISRs that call any FreeRTOS API must have a priority numerically at or below
  `configMAX_SYSCALL_INTERRUPT_PRIORITY` (that is, logically no more urgent). Interrupts above it are never
  masked by the kernel, so they get the lowest latency, but they can't use the API at all. Getting this
  wrong is a classic source of random corruption; recent FreeRTOS versions can `configASSERT` it.
- Keep ISRs short: acknowledge the hardware, grab the data, signal a task (**deferred interrupt
  processing**), return.

:::quiz
Which of these may be called from an ISR in FreeRTOS? (Select all that apply.)

- [x] `xQueueSendFromISR`
- [ ] `xSemaphoreTake(sem, portMAX_DELAY)`
- [x] `vTaskNotifyGiveFromISR`
- [ ] `xSemaphoreTake(mutex, 0)` on a mutex
- [ ] `vTaskDelay(1)`

Only the `FromISR` APIs are interrupt-safe. A blocking take or a delay would try to block the ISR, and
mutexes aren't usable from interrupts at all, even with a zero timeout, because of ownership and priority
inheritance.
:::

:::quiz
What is the interviewer looking for with "how would you get data from a 1 kHz ADC interrupt to a processing
task?"

- [ ] Process the samples inside the ISR so nothing is delayed
- [ ] Share a global array protected by a mutex taken in the ISR
- [x] ISR stores samples in a queue or ring buffer (or a DMA buffer) and signals the task, which blocks until data is ready; plus what happens when the buffer is full
- [ ] A task that polls the ADC register in a loop

Deferred processing: a minimal ISR, a lock-free hand-off (a FromISR queue send, a single-producer
single-consumer ring buffer, or DMA with half/full-transfer interrupts), and a task that blocks. Mentioning
the overflow policy and how you'd detect it is what makes the answer senior.
:::

## Common wrong answers

- "A mutex is a binary semaphore." Missing ownership, inheritance and the ISR rule.
- "Priority inheritance prevents deadlock." It doesn't; only ordering (or ceilings) does.
- "Just raise the low task's priority permanently." That changes the whole schedule; inheritance does it
  only while needed.
- "Use a mutex in the ISR with timeout 0." Mutexes are not ISR-safe.
- "Disable interrupts to protect everything." Fine for a few instructions, terrible for long sections: it adds
  that time to every interrupt's latency.

## Interview answers

**"Mutex versus semaphore?"**
"A semaphore is a counter without an owner, used for signalling or counting resources; an ISR can give it.
A mutex is for mutual exclusion and has an owner: only the task that locked it can unlock it. Because the
kernel knows the owner, it can do priority inheritance and recursive locking. So I use a binary semaphore or
a task notification for ISR-to-task signals, a counting semaphore for pools, and a mutex to protect shared
data between tasks, never in an ISR."

**"Explain priority inversion."**
"A low-priority task holds a lock, a high-priority task blocks on it, and a medium-priority task that
doesn't need the lock preempts the low one, so the high task effectively waits for the medium task with no
bound. That was the Mars Pathfinder reset bug in 1997: the mutex had priority inheritance off. Fixes are
priority inheritance, where the owner temporarily runs at the waiter's priority, or a priority ceiling,
where locking raises you to the highest priority of any user. And design-wise, short critical sections
and not sharing locks across very different priorities."

**"How do you avoid deadlocks?"**
"A deadlock needs mutual exclusion, hold-and-wait, no preemption and a circular wait. I break circular wait
with a documented global lock order, avoid holding a lock while calling out to unknown code or blocking on a
queue, and prefer passing messages to a single owner task. For defence in depth, lock with a timeout and
report it, so a deadlock becomes a logged error instead of a silent hang caught by the watchdog."

:::exercise Counting semaphore {easy}
Simulate a counting semaphore with a FIFO list of waiting tasks.

**Input:** `init COUNT MAX` on the first line, then operations, one per line:

- `take NAME`: if the count is above 0, decrement it and print `take NAME: ok, count C`; otherwise the task
  blocks: `take NAME: blocked`.
- `give`: if tasks are waiting, the first one gets the token directly (the count doesn't change):
  `give: wakes NAME, count C`. Otherwise, if the count is below `MAX`, increment it: `give: count C`.
  Otherwise `give: already at max MAX, ignored`.

At the end print `waiting:` followed by the names still blocked, space-separated, or ` none`.

```cpp starter
#include <deque>
#include <iostream>
#include <string>

int main() {
    std::string op;
    long count = 0, max = 0;
    std::deque<std::string> waiting;
    while (std::cin >> op) {
        // init / take / give
    }
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <string>

int main() {
    std::string op;
    long count = 0, max = 0;
    std::deque<std::string> waiting;
    while (std::cin >> op) {
        if (op == "init") {
            std::cin >> count >> max;
        } else if (op == "take") {
            std::string name;
            std::cin >> name;
            if (count > 0) {
                --count;
                std::cout << "take " << name << ": ok, count " << count << '\n';
            } else {
                waiting.push_back(name);
                std::cout << "take " << name << ": blocked\n";
            }
        } else if (op == "give") {
            if (!waiting.empty()) {
                std::cout << "give: wakes " << waiting.front() << ", count " << count << '\n';
                waiting.pop_front();
            } else if (count < max) {
                ++count;
                std::cout << "give: count " << count << '\n';
            } else {
                std::cout << "give: already at max " << max << ", ignored\n";
            }
        }
    }
    std::cout << "waiting:";
    if (waiting.empty()) std::cout << " none";
    for (const std::string& w : waiting) std::cout << ' ' << w;
    std::cout << '\n';
}
```

```stdin
init 2 2
take A
take B
take C
take D
give
give
give
give
```

```expected
take A: ok, count 1
take B: ok, count 0
take C: blocked
take D: blocked
give: wakes C, count 0
give: wakes D, count 0
give: count 1
give: count 2
waiting: none
```

```stdin
init 0 1
give
give
take rx
take rx
```

```expected
give: count 1
give: already at max 1, ignored
take rx: ok, count 0
take rx: blocked
waiting: rx
```

```stdin
init 3 5
give
give
give
take x
```

```expected hidden
give: count 4
give: count 5
give: already at max 5, ignored
take x: ok, count 4
waiting: none
```

```stdin
init 0 3
take t1
take t2
give
```

```expected hidden
take t1: blocked
take t2: blocked
give: wakes t1, count 0
waiting: t2
```
:::

The second test is a binary semaphore (`MAX` 1): the second give is lost, which is exactly the "events
lost" quiz above.

:::exercise Recursive mutex with priority waiters {medium}
Simulate a recursive mutex that hands itself to the highest-priority waiter.

**Input:** `task NAME PRIO` lines (larger is higher), then operations `lock NAME` and `unlock NAME`.

**Rules** (print one line per operation):

- An operation from a task that is currently blocked: `NAME is blocked, ignored`.
- `lock` when the mutex is free, or by its owner: it's taken (again), `NAME locks (depth D)`.
- `lock` when another task owns it: `NAME blocks (owner OWNER)`.
- `unlock` by a task that isn't the owner: `error: NAME does not own the mutex`.
- `unlock` by the owner with depth still above 0 afterwards: `NAME unlocks (depth D)`.
- The final `unlock`: if nobody waits, `NAME releases`; otherwise ownership passes (depth 1) to the waiter with
  the highest priority, the earliest to block among equals: `NAME releases, OTHER acquires`.

At the end print `owner: NAME depth D` or `owner: none`.

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::map<std::string, int> prio;
    std::string op, name;
    while (std::cin >> op >> name) {
        if (op == "task") {
            std::cin >> prio[name];
            continue;
        }
        // lock / unlock
    }
    std::cout << "owner: none\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::map<std::string, int> prio;
    std::vector<std::string> waiters;   // in arrival order
    std::string owner;
    int depth = 0;
    std::string op, name;
    while (std::cin >> op >> name) {
        if (op == "task") {
            std::cin >> prio[name];
            continue;
        }
        bool blocked = false;
        for (const std::string& w : waiters) blocked = blocked || w == name;
        if (blocked) {
            std::cout << name << " is blocked, ignored\n";
        } else if (op == "lock") {
            if (owner.empty() || owner == name) {
                owner = name;
                std::cout << name << " locks (depth " << ++depth << ")\n";
            } else {
                waiters.push_back(name);
                std::cout << name << " blocks (owner " << owner << ")\n";
            }
        } else if (op == "unlock") {
            if (owner != name) {
                std::cout << "error: " << name << " does not own the mutex\n";
            } else if (--depth > 0) {
                std::cout << name << " unlocks (depth " << depth << ")\n";
            } else if (waiters.empty()) {
                owner.clear();
                std::cout << name << " releases\n";
            } else {
                std::size_t best = 0;   // highest priority, earliest arrival on ties
                for (std::size_t i = 1; i < waiters.size(); ++i)
                    if (prio[waiters[i]] > prio[waiters[best]]) best = i;
                owner = waiters[best];
                waiters.erase(waiters.begin() + static_cast<long>(best));
                depth = 1;
                std::cout << name << " releases, " << owner << " acquires\n";
            }
        }
    }
    if (owner.empty()) std::cout << "owner: none\n";
    else std::cout << "owner: " << owner << " depth " << depth << '\n';
}
```

```hint
Keep the waiters in arrival order and search for the highest priority when the mutex is released, taking the
first one found on ties.
```

```stdin
task log 1
task ui 2
task ctrl 5
lock log
lock log
lock ui
lock ctrl
unlock log
unlock log
unlock ctrl
```

```expected
log locks (depth 1)
log locks (depth 2)
ui blocks (owner log)
ctrl blocks (owner log)
log unlocks (depth 1)
log releases, ctrl acquires
ctrl releases, ui acquires
owner: ui depth 1
```

```stdin
task a 1
task b 1
unlock a
lock a
unlock b
lock b
lock b
unlock a
```

```expected
error: a does not own the mutex
a locks (depth 1)
error: b does not own the mutex
b blocks (owner a)
b is blocked, ignored
a releases, b acquires
owner: b depth 1
```

```stdin
task x 3
task y 3
task z 3
lock x
lock y
lock z
unlock x
unlock y
unlock z
```

```expected hidden
x locks (depth 1)
y blocks (owner x)
z blocks (owner x)
x releases, y acquires
y releases, z acquires
z releases
owner: none
```

```stdin
task solo 4
lock solo
lock solo
lock solo
unlock solo
```

```expected hidden
solo locks (depth 1)
solo locks (depth 2)
solo locks (depth 3)
solo unlocks (depth 2)
owner: solo depth 2
```
:::

:::exercise Lock-order checker {hard}
Write a tiny **lockdep**: find potential deadlocks from lock-order inversions in a trace, even when no
deadlock actually happened.

**Input:** lines `THREAD lock M` and `THREAD unlock M`, numbered from 1.

**Rules:**

- Each thread holds a list of locks in acquisition order.
- `lock M` by a thread that already holds `M`: print `line N: T re-locks M (self-deadlock)` and ignore the line.
- Otherwise, for each lock `H` the thread holds (in acquisition order), the order edge `H -> M` is recorded
  ("M was taken while holding H"). When an edge is recorded for the **first** time, check whether the
  existing graph has a path `M -> ... -> H`. If it does, print
  `line N: potential deadlock: H -> M conflicts with <path>` where the path is the **shortest** one from `M`
  to `H` (breadth-first, visiting neighbours in alphabetical order), written `M -> X -> H`. Then add the edge.
  Then `M` joins the thread's held list.
- `unlock M` by a thread that doesn't hold `M`: `line N: T unlocks M which it does not hold`, ignored.
  Otherwise `M` is removed from its list (unlocking need not be in reverse order).

At the end, for each thread with locks still held, in alphabetical order: `T still holds A, B` (acquisition
order). Then `edges: E, potential deadlocks: D`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string thread, op, lock;
    while (std::cin >> thread >> op >> lock) {
    }
    std::cout << "edges: 0, potential deadlocks: 0\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <queue>
#include <set>
#include <string>
#include <vector>

std::map<std::string, std::set<std::string>> graph;   // edge a -> b: b was taken while holding a

// Shortest path from `from` to `to` (BFS, neighbours in alphabetical order); empty if none.
std::vector<std::string> path(const std::string& from, const std::string& to) {
    std::map<std::string, std::string> parent;
    std::queue<std::string> q;
    q.push(from);
    parent[from] = from;
    while (!q.empty()) {
        std::string cur = q.front();
        q.pop();
        if (cur == to) {
            std::vector<std::string> p;
            for (std::string x = to; x != from; x = parent[x]) p.push_back(x);
            p.push_back(from);
            std::reverse(p.begin(), p.end());
            return p;
        }
        for (const std::string& n : graph[cur])
            if (!parent.count(n)) {
                parent[n] = cur;
                q.push(n);
            }
    }
    return {};
}

int main() {
    std::map<std::string, std::vector<std::string>> held;   // thread -> locks in acquisition order
    std::string thread, op, lock;
    long line = 0, edges = 0, deadlocks = 0;
    while (std::cin >> thread >> op >> lock) {
        ++line;
        auto& h = held[thread];
        auto it = std::find(h.begin(), h.end(), lock);
        if (op == "lock") {
            if (it != h.end()) {
                std::cout << "line " << line << ": " << thread << " re-locks " << lock << " (self-deadlock)\n";
                continue;
            }
            for (const std::string& before : h) {
                if (graph[before].count(lock)) continue;
                std::vector<std::string> back = path(lock, before);
                if (!back.empty()) {
                    ++deadlocks;
                    std::cout << "line " << line << ": potential deadlock: " << before << " -> " << lock << " conflicts with ";
                    for (std::size_t i = 0; i < back.size(); ++i) std::cout << (i ? " -> " : "") << back[i];
                    std::cout << '\n';
                }
                graph[before].insert(lock);
                ++edges;
            }
            h.push_back(lock);
        } else {
            if (it == h.end()) {
                std::cout << "line " << line << ": " << thread << " unlocks " << lock << " which it does not hold\n";
                continue;
            }
            h.erase(it);
        }
    }
    for (const auto& [t, h] : held) {
        if (h.empty()) continue;
        std::cout << t << " still holds";
        for (std::size_t i = 0; i < h.size(); ++i) std::cout << (i ? ", " : " ") << h[i];
        std::cout << '\n';
    }
    std::cout << "edges: " << edges << ", potential deadlocks: " << deadlocks << '\n';
}
```

```hint
Use `std::map<std::string, std::set<std::string>>` for the graph: a `std::set` of neighbours is already
alphabetical, which makes the breadth-first search deterministic.
```

```hint
To rebuild the path, store each visited node's parent during the search, then walk back from the target.
```

```stdin
t1 lock uart
t1 lock dma
t1 unlock dma
t1 unlock uart
t2 lock dma
t2 lock uart
t2 unlock uart
t2 unlock dma
```

```expected
line 6: potential deadlock: dma -> uart conflicts with uart -> dma
edges: 2, potential deadlocks: 1
```

```stdin
a lock m1
a lock m2
a unlock m2
a unlock m1
b lock m1
b lock m2
b unlock m1
b unlock m2
```

```expected
edges: 1, potential deadlocks: 0
```

```stdin
t1 lock A
t1 lock B
t1 unlock B
t1 unlock A
t2 lock B
t2 lock C
t2 unlock C
t2 unlock B
t3 lock C
t3 lock A
t3 unlock A
t3 unlock C
```

```expected hidden
line 10: potential deadlock: C -> A conflicts with A -> B -> C
edges: 3, potential deadlocks: 1
```

```stdin
x lock spi
x lock spi
x unlock spi
x unlock i2c
y lock i2c
y lock flash
y lock spi
```

```expected hidden
line 2: x re-locks spi (self-deadlock)
line 4: x unlocks i2c which it does not hold
y still holds i2c, flash, spi
edges: 3, potential deadlocks: 0
```

```stdin
t1 lock a
t1 lock b
t1 lock c
t1 unlock c
t1 unlock b
t1 unlock a
t2 lock a
t2 lock c
t2 unlock c
t2 unlock a
t3 lock c
t3 lock b
t3 lock a
t3 unlock a
t3 unlock b
t3 unlock c
```

```expected hidden
line 12: potential deadlock: c -> b conflicts with b -> c
line 13: potential deadlock: c -> a conflicts with a -> c
line 13: potential deadlock: b -> a conflicts with a -> b
edges: 6, potential deadlocks: 3
```
:::

Go deeper: [Semaphores and mutexes](#/learn/rt-synchronization-and-ipc/semaphores-and-mutexes),
[Priority inversion](#/learn/rt-synchronization-and-ipc/priority-inversion),
[Deadlock](#/learn/rt-synchronization-and-ipc/deadlock),
[Queues and mailboxes](#/learn/rt-synchronization-and-ipc/queues-and-mailboxes),
[Event groups and notifications](#/learn/rt-synchronization-and-ipc/event-groups-and-notifications).
