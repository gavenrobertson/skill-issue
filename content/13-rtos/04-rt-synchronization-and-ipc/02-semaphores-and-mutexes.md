---
title: Semaphores and Mutexes
summary: Binary semaphores for signalling, counting semaphores for events and resource pools, blocking with timeouts and the priority-ordered wait queue, mutexes with ownership and recursion, why a semaphore is not a mutex, and the FreeRTOS and Zephyr APIs.
---

## The semaphore

A **semaphore** is a counter plus a queue of waiting tasks, with two operations:

- **take** (Dijkstra's P, `xSemaphoreTake`, `k_sem_take`): if the count is positive, decrement it and
  continue; otherwise block until it becomes positive or a **timeout** expires.
- **give** (V, `xSemaphoreGive`, `k_sem_give`): if tasks are waiting, wake one of them (it gets the token);
  otherwise increment the count, up to a maximum.

Give never blocks, so it can be called from interrupt handlers (FreeRTOS has a separate
`xSemaphoreGiveFromISR`, which tells the ISR whether a context switch is needed; Zephyr's `k_sem_give` is
ISR-safe as is).

A **binary semaphore** has a maximum count of 1. Its classic use is **signalling**: an interrupt handler does
the minimum and gives the semaphore; a task waiting on it does the real work at task level:

```c
// FreeRTOS: deferred interrupt processing
static SemaphoreHandle_t adc_ready;            // created with xSemaphoreCreateBinary(): starts empty

void ADC_IRQHandler(void) {
    BaseType_t woken = pdFALSE;
    latest_sample = ADC1->DR;                  // reading DR also clears the interrupt flag on many parts
    xSemaphoreGiveFromISR(adc_ready, &woken);
    portYIELD_FROM_ISR(woken);                 // switch right away if the waiting task has higher priority
}

void adc_task(void *arg) {
    for (;;) {
        if (xSemaphoreTake(adc_ready, pdMS_TO_TICKS(10)) == pdTRUE) process(latest_sample);
        else report_timeout();                 // no conversion for 10 ms: the sensor is stuck
    }
}
```

Two gives before a take leave the count at 1, not 2: a binary semaphore **merges** events, like an interrupt
pending bit. When every event matters, use a **counting semaphore** (`xSemaphoreCreateCounting(max,
initial)`, or a Zephyr `k_sem` with a limit above 1), which counts them. Counting semaphores also manage
**pools**: initialize to N for N identical buffers; take one before use, give it back after.

```c
// Zephyr: a semaphore with initial count 0 and limit 10
K_SEM_DEFINE(rx_frames, 0, 10);

void uart_isr(const struct device *dev, void *user) { /* ... */ k_sem_give(&rx_frames); }

void rx_thread(void) {
    while (1) {
        if (k_sem_take(&rx_frames, K_MSEC(100)) == 0) handle_frame();
        else idle_line();                      // -EAGAIN after 100 ms
    }
}
```

## Who wakes up first

When several tasks wait on the same object, a real-time kernel does **not** wake them in arrival order by
default: it wakes the **highest-priority** waiter, and uses arrival order only among equal priorities.
FreeRTOS and Zephyr both order their wait lists this way. FIFO wake-up would let a low-priority task that
happened to block first take the token from an urgent one: a small priority inversion built into the kernel.

## Timeouts

Every blocking call takes a timeout: 0 (just try), a number of ticks, or forever (`portMAX_DELAY`,
`K_FOREVER`). Real-time code almost never waits forever: a timeout turns "the sensor died" or "the other task
deadlocked" from a silent hang into a detectable, handleable error. The timeout has the resolution of the
tick, as with delays.

## The mutex

A **mutex** (mutual exclusion lock) looks like a binary semaphore that starts at 1, but it has **ownership**:
the task that takes it owns it, and only the owner may give it back. Ownership enables three things a
semaphore can't do:

1. **Error checking**: releasing a mutex you don't hold is a bug the kernel can report.
2. **Recursion**: an owner can take it again (a recursive mutex counts the depth and is released when the
   count returns to zero). FreeRTOS has a separate recursive type (`xSemaphoreCreateRecursiveMutex`,
   `xSemaphoreTakeRecursive`); Zephyr's `k_mutex` is reentrant by design.
3. **Priority inheritance**: when a high-priority task blocks on a mutex, the kernel knows which task to
   boost: the owner. The next lesson shows why that matters.

```c
// FreeRTOS
SemaphoreHandle_t bus = xSemaphoreCreateMutex();
if (xSemaphoreTake(bus, pdMS_TO_TICKS(5)) == pdTRUE) {
    i2c_transfer(...);
    xSemaphoreGive(bus);
}

// Zephyr
K_MUTEX_DEFINE(bus);
if (k_mutex_lock(&bus, K_MSEC(5)) == 0) {
    i2c_transfer(...);
    k_mutex_unlock(&bus);
}
```

> **Pitfall:** Don't use a binary semaphore for mutual exclusion. It works in a test, but it has no owner, so
> the kernel can't apply priority inheritance, and any task can "unlock" it by mistake. Use semaphores for
> **signalling** and **counting**, mutexes for **exclusion**. And never take a mutex in an ISR: an ISR can't
> block, and a mutex's owner must be a task.

## A counting semaphore with a priority-ordered wait queue

```cpp run
#include <cstdio>
#include <string>
#include <vector>

struct Waiter { std::string task; int prio; };

class CountingSemaphore {
public:
    CountingSemaphore(int count, int max) : count_(count), max_(max) {}
    void take(const std::string& task, int prio) {
        if (count_ > 0) { --count_; std::printf("%s takes (count %d)\n", task.c_str(), count_); return; }
        // insert after every waiter of higher or equal priority: priority order, FIFO among equals
        auto it = waiters_.begin();
        while (it != waiters_.end() && it->prio >= prio) ++it;
        waiters_.insert(it, {task, prio});
        std::printf("%s blocks\n", task.c_str());
    }
    void give() {
        if (!waiters_.empty()) {
            std::printf("give: %s wakes with the token\n", waiters_.front().task.c_str());
            waiters_.erase(waiters_.begin());
        } else if (count_ < max_) {
            std::printf("give: count %d\n", ++count_);
        } else {
            std::printf("give: already at max, event lost\n");
        }
    }
private:
    int count_, max_;
    std::vector<Waiter> waiters_;
};

int main() {
    CountingSemaphore buffers(2, 2);
    buffers.take("log", 1);
    buffers.take("net", 2);
    buffers.take("ui", 1);     // pool empty: blocks
    buffers.take("ctrl", 3);   // blocks, but goes ahead of ui
    buffers.give();
    buffers.give();
    buffers.give();
    buffers.give();
    buffers.give();
}
```

```output
log takes (count 1)
net takes (count 0)
ui blocks
ctrl blocks
give: ctrl wakes with the token
give: ui wakes with the token
give: count 1
give: count 2
give: already at max, event lost
```

:::quiz
An ISR gives a binary semaphore three times before the waiting task gets to run. How many times does the
task's `xSemaphoreTake` succeed without blocking, counting from the first one?

- [x] 1
- [ ] 3
- [ ] 0
- [ ] 2

A binary semaphore's count saturates at 1, so the three events merge into one. A counting semaphore (or a
queue) is needed if each event must be processed.
:::

:::quiz
Task L (priority 1) blocks on a semaphore, then task H (priority 5) blocks on it too. The semaphore is given
once. Which task runs with the token?

- [ ] L, because it was first in line
- [x] H, because real-time kernels wake the highest-priority waiter
- [ ] Both, one after the other
- [ ] Neither until the next tick

FreeRTOS and Zephyr order wait queues by priority, and only use arrival order among equal priorities.
:::

:::exercise Counting semaphore with timeouts {medium}
Simulate a counting semaphore used by tasks with priorities and tick timeouts.

**Input:** the first line is `sem COUNT MAX`. Then events with non-decreasing times:

- `T take TASK PRIO TIMEOUT`: `TIMEOUT` is a number of ticks (0 means don't wait) or `forever`.
- `T give`
- `T end`: the last line.

**Rules,** at each time `T`, first expire timeouts: every waiter whose deadline (take time + timeout) is at
most `T` gives up, printing `D: TASK timed out` with its deadline `D` (in order of deadline, then of priority,
higher first, then of arrival). Then process the events of time `T` in order:

- `take`: if the count is positive, decrement it and print `T: TASK took (count C)`. Otherwise, with timeout
  0, print `T: TASK failed`; else the task waits (`T: TASK waits`). Waiters are ordered by priority (higher
  first), then by arrival.
- `give`: if anyone is waiting, the first waiter receives the token (`T: TASK woke`); otherwise the count
  increases (`T: count C`), unless it is already `MAX` (`T: give ignored, count at max`).
- `end`: print `still waiting: NAMES` (space-separated, in wait order) or `still waiting: none`, and
  `final count C`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    int count, max;
    std::cin >> w >> count >> max;
    long t;
    std::string ev;
    while (std::cin >> t >> ev) {
        if (ev == "end") break;
    }
    std::cout << "final count " << count << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

struct Waiter {
    std::string task;
    int prio;
    long deadline;   // -1 = forever
    long seq;
};

int main() {
    std::string w;
    int count, max;
    std::cin >> w >> count >> max;
    std::vector<Waiter> waiters;   // kept in wait order
    long t, seq = 0;
    std::string ev;
    while (std::cin >> t >> ev) {
        std::vector<Waiter> expired;
        for (auto it = waiters.begin(); it != waiters.end();) {
            if (it->deadline >= 0 && it->deadline <= t) {
                expired.push_back(*it);
                it = waiters.erase(it);
            } else {
                ++it;
            }
        }
        std::sort(expired.begin(), expired.end(), [](const Waiter& a, const Waiter& b) {
            if (a.deadline != b.deadline) return a.deadline < b.deadline;
            if (a.prio != b.prio) return a.prio > b.prio;
            return a.seq < b.seq;
        });
        for (const Waiter& x : expired) std::cout << x.deadline << ": " << x.task << " timed out\n";
        if (ev == "end") {
            std::cout << "still waiting:";
            if (waiters.empty()) std::cout << " none";
            for (const Waiter& x : waiters) std::cout << ' ' << x.task;
            std::cout << "\nfinal count " << count << '\n';
            break;
        }
        if (ev == "take") {
            std::string task, timeout;
            int prio;
            std::cin >> task >> prio >> timeout;
            if (count > 0) {
                --count;
                std::cout << t << ": " << task << " took (count " << count << ")\n";
            } else if (timeout == "0") {
                std::cout << t << ": " << task << " failed\n";
            } else {
                Waiter x{task, prio, timeout == "forever" ? -1 : t + std::stol(timeout), seq++};
                auto it = waiters.begin();
                while (it != waiters.end() && it->prio >= prio) ++it;
                waiters.insert(it, x);
                std::cout << t << ": " << task << " waits\n";
            }
        } else if (ev == "give") {
            if (!waiters.empty()) {
                std::cout << t << ": " << waiters.front().task << " woke\n";
                waiters.erase(waiters.begin());
            } else if (count < max) {
                std::cout << t << ": count " << ++count << '\n';
            } else {
                std::cout << t << ": give ignored, count at max\n";
            }
        }
    }
}
```

```hint
Keep the waiters in a vector that is always in wake-up order: insert a new waiter after every waiter with a
priority greater than or equal to its own.
```

```hint
Expire timeouts before handling the events at the same time: a waiter whose timeout ends at 10 has given up
when a `give` arrives at 10.
```

```stdin
sem 1 3
0 take log 1 forever
1 take ui 2 5
2 take ctrl 5 10
3 give
4 give
5 take net 3 0
7 give
7 give
8 end
```

```expected
0: log took (count 0)
1: ui waits
2: ctrl waits
3: ctrl woke
4: ui woke
5: net failed
7: count 1
7: count 2
still waiting: none
final count 2
```

```stdin
sem 0 1
0 take a 1 4
0 take b 1 4
1 take c 2 3
4 give
5 give
5 give
6 end
```

```expected
0: a waits
0: b waits
1: c waits
4: c timed out
4: a timed out
4: b timed out
4: count 1
5: give ignored, count at max
5: give ignored, count at max
still waiting: none
final count 1
```

```stdin
sem 2 2
0 give
0 take x 1 0
0 take y 1 0
0 take z 1 0
3 take p 4 2
3 take q 4 2
3 take r 9 forever
5 give
9 end
```

```expected hidden
0: give ignored, count at max
0: x took (count 1)
0: y took (count 0)
0: z failed
3: p waits
3: q waits
3: r waits
5: p timed out
5: q timed out
5: r woke
still waiting: none
final count 0
```
:::

:::exercise Mutex ownership rules {medium}
Implement the ownership rules of normal and recursive mutexes, with priority-ordered waiters.

**Input:** declarations `task NAME PRIO` and `mutex NAME TYPE` (`normal` or `recursive`), then operations
`TASK lock M` and `TASK unlock M`.

**Rules:**

- A task that is blocked can't do anything: its operations print `error: TASK is blocked`.
- `lock` of a free mutex: the task becomes the owner (`TASK owns M`). Of a mutex the task already owns:
  recursive mutexes increase the lock depth (`TASK owns M (depth D)`); normal mutexes print
  `error: TASK would deadlock on M` and nothing changes. Of a mutex owned by another task: the task blocks
  (`TASK waits for M`); waiters are ordered by priority (higher first), then arrival.
- `unlock` by a task that is not the owner: `error: TASK does not own M`. By the owner: the depth decreases;
  if it is still positive print `TASK releases M (depth D)`. When it reaches 0: if there are waiters, the
  first one becomes the owner with depth 1 and is unblocked (`M passes to TASK`); otherwise `M is free`.

At the end, print each mutex in declaration order: `M: owner TASK depth D, waiting NAMES` or `M: free`
(`waiting` lists the waiters in order, or `-`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string a, b;
    while (std::cin >> a >> b) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Mutex {
    std::string name;
    bool recursive;
    std::string owner;
    int depth = 0;
    std::vector<std::string> waiters;
};

int main() {
    std::map<std::string, int> prio;
    std::map<std::string, bool> blocked;
    std::vector<Mutex> mutexes;
    auto find = [&](const std::string& n) -> Mutex& {
        for (Mutex& m : mutexes)
            if (m.name == n) return m;
        return mutexes.front();
    };
    std::string a, b, c;
    while (std::cin >> a >> b >> c) {
        if (a == "task") {
            prio[b] = std::stoi(c);
            continue;
        }
        if (a == "mutex") {
            mutexes.push_back({b, c == "recursive", "", 0, {}});
            continue;
        }
        const std::string& task = a;
        if (blocked[task]) {
            std::cout << "error: " << task << " is blocked\n";
            continue;
        }
        Mutex& m = find(c);
        if (b == "lock") {
            if (m.depth == 0) {
                m.owner = task;
                m.depth = 1;
                std::cout << task << " owns " << m.name << '\n';
            } else if (m.owner == task) {
                if (m.recursive) std::cout << task << " owns " << m.name << " (depth " << ++m.depth << ")\n";
                else std::cout << "error: " << task << " would deadlock on " << m.name << '\n';
            } else {
                auto it = m.waiters.begin();
                while (it != m.waiters.end() && prio[*it] >= prio[task]) ++it;
                m.waiters.insert(it, task);
                blocked[task] = true;
                std::cout << task << " waits for " << m.name << '\n';
            }
        } else if (b == "unlock") {
            if (m.depth == 0 || m.owner != task) {
                std::cout << "error: " << task << " does not own " << m.name << '\n';
                continue;
            }
            if (--m.depth > 0) {
                std::cout << task << " releases " << m.name << " (depth " << m.depth << ")\n";
            } else if (!m.waiters.empty()) {
                m.owner = m.waiters.front();
                m.waiters.erase(m.waiters.begin());
                m.depth = 1;
                blocked[m.owner] = false;
                std::cout << m.name << " passes to " << m.owner << '\n';
            } else {
                m.owner.clear();
                std::cout << m.name << " is free\n";
            }
        }
    }
    for (const Mutex& m : mutexes) {
        if (m.depth == 0) {
            std::cout << m.name << ": free\n";
            continue;
        }
        std::cout << m.name << ": owner " << m.owner << " depth " << m.depth << ", waiting";
        if (m.waiters.empty()) std::cout << " -";
        for (const std::string& w : m.waiters) std::cout << ' ' << w;
        std::cout << '\n';
    }
}
```

```hint
Every line has exactly three tokens (`task NAME PRIO`, `mutex NAME TYPE`, `TASK lock M`), so you can read
three strings per line and dispatch on the first one.
```

```stdin
task ui 1
task net 2
task ctrl 3
mutex bus normal
mutex log recursive
ui lock bus
ui lock bus
net lock bus
ctrl lock bus
net unlock bus
ui unlock bus
ctrl lock log
ctrl lock log
ctrl unlock log
ctrl unlock bus
net unlock bus
```

```expected
ui owns bus
error: ui would deadlock on bus
net waits for bus
ctrl waits for bus
error: net is blocked
bus passes to ctrl
ctrl owns log
ctrl owns log (depth 2)
ctrl releases log (depth 1)
bus passes to net
bus is free
bus: free
log: owner ctrl depth 1, waiting -
```

```stdin
task a 1
task b 1
mutex m recursive
a lock m
b lock m
b unlock m
a lock m
a unlock m
a unlock m
b unlock m
b unlock m
a unlock m
```

```expected hidden
a owns m
b waits for m
error: b is blocked
a owns m (depth 2)
a releases m (depth 1)
m passes to b
m is free
error: b does not own m
error: a does not own m
m: free
```
:::
