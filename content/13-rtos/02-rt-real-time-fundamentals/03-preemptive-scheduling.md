---
title: Preemptive Priority Scheduling
summary: Why an RTOS, the exact rules of fixed-priority preemptive scheduling, task states and their transitions, the idle task, the tick interrupt, delays versus delay-until, and tickless idle, with FreeRTOS and Zephyr code.
---

## What an RTOS gives you

An RTOS lets you write each activity as its own **task** (a *thread* in Zephyr's terms): a function with its
own stack, usually an infinite loop that waits for something, does its work, and waits again.

```c
// FreeRTOS: a 1 kHz control task and a low-priority logger, each written as if it owned the CPU.
static void control_task(void *arg) {
    TickType_t last = xTaskGetTickCount();
    for (;;) {
        read_sensors();
        run_control_law();
        vTaskDelayUntil(&last, pdMS_TO_TICKS(1));   // sleep until the next 1 ms boundary
    }
}

static void logger_task(void *arg) {
    for (;;) {
        LogRecord rec;
        xQueueReceive(log_queue, &rec, portMAX_DELAY);  // block until there is something to log
        write_to_flash(&rec);                            // slow: may take 20 ms
    }
}

int main(void) {
    xTaskCreate(control_task, "ctrl", 256, NULL, 3, NULL);   // priority 3 (higher)
    xTaskCreate(logger_task,  "log",  512, NULL, 1, NULL);   // priority 1 (lower)
    vTaskStartScheduler();                                    // never returns
}
```

The logger's 20 ms flash write no longer delays the control loop: when the control task's next period
starts, the scheduler **preempts** the logger in the middle of its write, runs the control task, and
resumes the logger afterwards. The two tasks' timing is decoupled, which a superloop can't achieve.

## The rules, precisely

**Fixed-priority preemptive scheduling** is defined by a few rules, and every RTOS in this track's examples
(FreeRTOS, Zephyr, VxWorks, ThreadX, RTEMS) implements them:

1. Every task has a **priority**, assigned by the designer.
2. At every instant, the CPU runs **the highest-priority task that is ready to run**.
3. When a task with a higher priority than the running one becomes ready (because a delay expired, an
   interrupt gave a semaphore, or the running task sent a message), the scheduler **switches immediately**:
   if it happened in an interrupt handler, the switch happens as the handler returns.
4. Among ready tasks of **equal** priority, the running one keeps the CPU until it blocks or yields, or,
   with **time slicing** enabled, until the next tick, when the next equal-priority task gets a turn
   (round-robin).

Watch out for numbering conventions. In **FreeRTOS**, a larger number is a higher priority, and the idle
task has priority 0. In **Zephyr**, a *smaller* number is a higher priority; threads with negative
priorities are **cooperative** (never preempted by other threads, only by interrupts) and non-negative ones
are preemptible. In FreeRTOS, `configUSE_PREEMPTION` and `configUSE_TIME_SLICING` (both normally 1) control
rules 3 and 4.

What the rules do **not** promise matters as much: there is no fairness. A high-priority task that never
blocks starves everything below it forever. Priorities are a design tool for urgency, not for importance or
for sharing the CPU.

## Task states

| State | Meaning |
| --- | --- |
| **Running** | executing on the CPU (exactly one task per core) |
| **Ready** | able to run, waiting only for the CPU |
| **Blocked** | waiting for an event (a delay to expire, a semaphore, a queue item, a notification), usually with a timeout; Zephyr calls these *pending* or *sleeping* |
| **Suspended** | explicitly taken out of scheduling (`vTaskSuspend`, `k_thread_suspend`) until resumed; no timeout |

```text
               preempted / yield
         +----------------------------+
         v                            |
      READY ---- selected ------> RUNNING
         ^                            |
         | event or timeout     waits for event or delay
         |                            v
         +------------------------ BLOCKED
   (suspend from any state -> SUSPENDED; resume -> READY)
```

A task only becomes Running by being **selected** from Ready; a blocked task that gets its event goes to
Ready first, and then runs if it's the highest priority.

When nothing is ready, the kernel runs the **idle task**, created automatically at the lowest priority. It
never blocks, so there's always something to run. Its hook is the natural place to enter a low-power sleep
(`__WFI()` on Cortex-M) until the next interrupt.

## The tick

Most RTOS kernels keep time with a periodic **tick** interrupt, on Cortex-M usually the **SysTick** timer
built into the core, typically at 1000 Hz (`configTICK_RATE_HZ`). On each tick the kernel:

1. increments the tick count;
2. moves tasks whose delay or timeout has expired from the delayed list to Ready;
3. if time slicing is on and another task of the running task's priority is ready, rotates to it;
4. if any of this made a higher-priority task ready, requests a context switch.

Timeouts are counted in ticks, so their **resolution** is one tick. `vTaskDelay(1)` called just before a
tick boundary may return almost immediately; called just after one, it waits nearly a full tick. A delay of
`n` ticks lasts between `n - 1` and `n` tick periods (plus any time waiting for the CPU afterwards).

## Delay versus delay-until

A periodic task that sleeps with a relative delay drifts:

```c
for (;;) { do_work(); vTaskDelay(10); }   // period = work time + 10 ticks, and the work time varies
```

The period is the work time plus 10 ticks, and it changes whenever the work time changes. **Delay-until**
sleeps until an *absolute* time computed from the previous wake time, so the releases stay on a fixed grid:

```c
TickType_t last = xTaskGetTickCount();
for (;;) { do_work(); vTaskDelayUntil(&last, 10); }   // wakes at last+10, last+20, ... exactly
```

In current FreeRTOS versions the function is `xTaskDelayUntil`, which returns whether the task actually
blocked: if the work overran and the next wake time is already in the past, it returns immediately without
blocking, and the reference time still advances by one period, so later periods catch up to the grid.
Zephyr expresses the same with `k_sleep(K_TIMEOUT_ABS_MS(...))` or a periodic `k_timer`.

## Tickless idle

A 1 kHz tick wakes the CPU a thousand times a second even when the next task isn't due for two seconds,
which wastes energy on battery-powered devices. In **tickless idle** mode (FreeRTOS
`configUSE_TICKLESS_IDLE`; Zephyr's kernel is tickless on most platforms), when only the idle task can run,
the kernel computes how many ticks until the next task must wake, programs a timer for that moment, stops
the periodic tick, and sleeps. When it wakes (because of that timer or any other interrupt), it reads how
much time actually passed and advances the tick count by that amount at once, processing the delayed list
as if the ticks had happened. Applications see the same timing; the CPU just skipped the useless wakeups.
The *Memory, Timing and Power* module covers sleep modes in depth.

## A preemptive schedule in a simulation

This simulator applies the rules tick by tick: tasks become ready at their release times and need some
ticks of CPU; at each tick the highest-priority ready task runs for one tick.

```cpp run
#include <cstdio>
#include <string>
#include <vector>

struct Job { char name; int priority; int release; int remaining; };

int main() {
    // logger (low priority) starts a 6-tick job at 0; control (high) needs 2 ticks at 2 and at 7.
    std::vector<Job> jobs = {{'L', 1, 0, 6}, {'C', 3, 2, 2}, {'C', 3, 7, 2}};
    std::string timeline;
    for (int t = 0; t < 12; ++t) {
        Job* best = nullptr;
        for (Job& j : jobs)
            if (j.release <= t && j.remaining > 0 && (!best || j.priority > best->priority)) best = &j;
        timeline += best ? best->name : '.';
        if (best) --best->remaining;
    }
    std::printf("tick      012345678901\n");
    std::printf("running   %s\n", timeline.c_str());
}
```

```output
tick      012345678901
running   LLCCLLLCCL..
```

The logger's job, released at 0 and needing 6 ticks, finishes at tick 11 instead of tick 6: it was
preempted twice. The control task's jobs each ran the moment they were released. `.` is the idle task.

:::quiz
In FreeRTOS with preemption and time slicing on, tasks A and B both have priority 2 and are ready; C has
priority 1 and is ready. A is running. What happens at the next tick?

- [ ] C gets a turn, so it isn't starved
- [x] B runs, because time slicing rotates among ready tasks of the running task's priority
- [ ] A keeps running until it blocks
- [ ] The idle task runs

Time slicing shares the CPU only among tasks of the **same** priority as the running one. C runs only when
both A and B are blocked.
:::

:::quiz
A task runs `do_work(); vTaskDelay(10);` in a loop, and `do_work` takes 3 ticks. Ignoring preemption, what
is its period?

- [ ] 10 ticks
- [x] About 13 ticks
- [ ] 7 ticks
- [ ] It depends only on the tick rate

`vTaskDelay` is relative to the moment it is called, after the work, so the period is the work time plus
the delay. `vTaskDelayUntil` would give exactly 10.
:::

:::exercise Task state machine {medium}
Implement the task state machine and the selection rule of a fixed-priority preemptive kernel.

**Rules:**

- Tasks are `Ready`, `Running`, `Blocked` or `Suspended`. There is always an implicit idle task (not
  printed) that runs when no task is ready.
- The ready tasks of each priority form a FIFO queue. A task that becomes ready (created, woken, resumed) is
  added to the **back** of its priority's queue. A running task that is **preempted** goes to the **front**
  of its queue (the POSIX `SCHED_FIFO` rule). A task that **yields** goes to the back.
- After every command, the scheduler compares the running task with the front of the highest-priority
  non-empty queue: if there is no running task, or the queued task's priority is **strictly** higher, it
  switches (the old running task, if any, is preempted). Higher numbers are higher priorities.

**Commands:**

- `create NAME PRIO`: a new ready task.
- `block NAME`: only the running task can block; otherwise print `error: NAME is not running`.
- `wake NAME`: a blocked task becomes ready; otherwise `error: NAME is not blocked`.
- `suspend NAME`: a task that is not suspended becomes suspended (removed from wherever it was);
  otherwise `error: NAME is already suspended`.
- `resume NAME`: a suspended task becomes ready; otherwise `error: NAME is not suspended`.
- `yield`: the running task (if any) goes to the back of its queue and gives up the CPU, then the scheduler
  picks the front of the highest-priority queue (which may be the same task).
- `show`: print every task in creation order as `NAME:STATE`, space-separated.

Whenever the running task changes (to another task or to idle), print `switch FROM -> TO`, using `idle` for
the idle task.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <map>
#include <string>
#include <vector>

enum class State { Ready, Running, Blocked, Suspended };

struct Task {
    std::string name;
    int prio;
    State state;
};

std::vector<Task> tasks;
std::map<int, std::deque<int>> ready;   // priority -> FIFO of task indices
int running = -1;

int find(const std::string& name) {
    for (std::size_t i = 0; i < tasks.size(); ++i)
        if (tasks[i].name == name) return static_cast<int>(i);
    return -1;
}

std::string nameOf(int i) { return i < 0 ? "idle" : tasks[static_cast<std::size_t>(i)].name; }

void removeFromReady(int i) {
    auto& q = ready[tasks[static_cast<std::size_t>(i)].prio];
    for (auto it = q.begin(); it != q.end(); ++it)
        if (*it == i) { q.erase(it); return; }
}

void makeReady(int i, bool front) {
    tasks[static_cast<std::size_t>(i)].state = State::Ready;
    auto& q = ready[tasks[static_cast<std::size_t>(i)].prio];
    if (front) q.push_front(i);
    else q.push_back(i);
}

int highestQueued() {
    for (auto it = ready.rbegin(); it != ready.rend(); ++it)
        if (!it->second.empty()) return it->second.front();
    return -1;
}

void switchTo(int next) {
    int prev = running;
    if (next >= 0) {
        removeFromReady(next);
        tasks[static_cast<std::size_t>(next)].state = State::Running;
    }
    running = next;
    if (prev != next) std::cout << "switch " << nameOf(prev) << " -> " << nameOf(next) << '\n';
}

void schedule() {
    int cand = highestQueued();
    if (running < 0) {
        if (cand >= 0) switchTo(cand);
        return;
    }
    if (cand >= 0 && tasks[static_cast<std::size_t>(cand)].prio > tasks[static_cast<std::size_t>(running)].prio) {
        int prev = running;
        makeReady(prev, true);   // preempted: front of its queue
        running = prev;          // so switchTo reports the right "from"
        switchTo(cand);
    }
}

int main() {
    std::string cmd, name;
    while (std::cin >> cmd) {
        if (cmd == "create") {
            int prio;
            std::cin >> name >> prio;
            tasks.push_back({name, prio, State::Ready});
            makeReady(static_cast<int>(tasks.size()) - 1, false);
        } else if (cmd == "block") {
            std::cin >> name;
            int i = find(name);
            if (i < 0 || i != running) { std::cout << "error: " << name << " is not running\n"; continue; }
            tasks[static_cast<std::size_t>(i)].state = State::Blocked;
            switchTo(highestQueued());
        } else if (cmd == "wake") {
            std::cin >> name;
            int i = find(name);
            if (i < 0 || tasks[static_cast<std::size_t>(i)].state != State::Blocked) { std::cout << "error: " << name << " is not blocked\n"; continue; }
            makeReady(i, false);
        } else if (cmd == "suspend") {
            std::cin >> name;
            int i = find(name);
            if (i < 0 || tasks[static_cast<std::size_t>(i)].state == State::Suspended) {
                std::cout << "error: " << name << " is already suspended\n";
                continue;
            }
            if (tasks[static_cast<std::size_t>(i)].state == State::Ready) removeFromReady(i);
            tasks[static_cast<std::size_t>(i)].state = State::Suspended;
            if (i == running) switchTo(highestQueued());
        } else if (cmd == "resume") {
            std::cin >> name;
            int i = find(name);
            if (i < 0 || tasks[static_cast<std::size_t>(i)].state != State::Suspended) { std::cout << "error: " << name << " is not suspended\n"; continue; }
            makeReady(i, false);
        } else if (cmd == "yield") {
            if (running >= 0) {
                int prev = running;
                makeReady(prev, false);
                running = prev;
                switchTo(highestQueued());
            }
        } else if (cmd == "show") {
            static const char* names[] = {"Ready", "Running", "Blocked", "Suspended"};
            for (std::size_t i = 0; i < tasks.size(); ++i)
                std::cout << (i ? " " : "") << tasks[i].name << ':' << names[static_cast<int>(tasks[i].state)];
            std::cout << '\n';
            continue;
        }
        schedule();
    }
}
```

```hint
Keep `running` separate from the ready queues: the running task is in no queue. Preempting puts it back at
the front of its queue; yielding puts it at the back.
```

```hint
A single `schedule()` call after every command implements the "strictly higher priority" rule. `block`,
`suspend` of the running task and `yield` pick the next task themselves, because the CPU is free.
```

```stdin
create low 1
create mid 2
show
create high 3
block high
block mid
wake high
show
yield
suspend high
resume high
show
```

```expected
switch idle -> low
switch low -> mid
low:Ready mid:Running
switch mid -> high
switch high -> mid
switch mid -> low
switch low -> high
low:Ready mid:Blocked high:Running
switch high -> low
switch low -> high
low:Ready mid:Blocked high:Running
```

```stdin
create a 2
create b 2
create c 2
yield
yield
create d 5
suspend b
yield
block c
block a
show
wake a
resume b
resume b
block d
show
```

```expected
switch idle -> a
switch a -> b
switch b -> c
switch c -> d
error: c is not running
error: a is not running
a:Ready b:Suspended c:Ready d:Running
error: a is not blocked
error: b is not suspended
switch d -> c
a:Ready b:Ready c:Running d:Blocked
```

```stdin
block x
create t 1
block t
wake t
wake t
suspend t
suspend t
show
resume t
show
```

```expected hidden
error: x is not running
switch idle -> t
switch t -> idle
switch idle -> t
error: t is not blocked
switch t -> idle
error: t is already suspended
t:Suspended
switch idle -> t
t:Running
```
:::

:::exercise Delay versus delay-until {medium}
Compare the release times of a periodic task that uses a relative delay with one that uses delay-until.

**Input:** the first line is `period P`; the second line lists the execution times of successive jobs. The
task is alone on the CPU (never preempted) and job 0 starts at time 0.

**Relative delay:** each job starts when the previous one's delay ends: `start[k+1] = start[k] + exec[k] + P`.

**Delay-until** (FreeRTOS `xTaskDelayUntil` semantics): keep a reference `ref`, initially 0. After job `k`
finishes at `finish = start[k] + exec[k]`: `ref = ref + P`; if `ref > finish`, the task blocks until `ref`
and job `k+1` starts at `ref`; otherwise it doesn't block and job `k+1` starts at `finish` (and `ref` keeps
its new value).

**Output:** a header `job delay until`, then one line per job `K S1 S2` with the start time under each
scheme, and finally `drift D` where `D` is the relative-delay start of the last job minus `(jobs - 1) * P`,
and `late J` where `J` is the number of jobs (after job 0) that the delay-until task started after
`K * P`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string word;
    long period;
    std::cin >> word >> period;
    std::vector<long> exec;
    for (long e; std::cin >> e;) exec.push_back(e);
    std::cout << "job delay until\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string word;
    long period;
    std::cin >> word >> period;
    std::vector<long> exec;
    for (long e; std::cin >> e;) exec.push_back(e);
    std::vector<long> relative(exec.size()), until(exec.size());
    long ref = 0;
    int late = 0;
    for (std::size_t k = 0; k < exec.size(); ++k) {
        if (k > 0) {
            relative[k] = relative[k - 1] + exec[k - 1] + period;
            long finish = until[k - 1] + exec[k - 1];
            ref += period;
            until[k] = ref > finish ? ref : finish;
            if (until[k] > static_cast<long>(k) * period) ++late;
        }
    }
    std::cout << "job delay until\n";
    for (std::size_t k = 0; k < exec.size(); ++k) std::cout << k << ' ' << relative[k] << ' ' << until[k] << '\n';
    long last = static_cast<long>(exec.size()) - 1;
    std::cout << "drift " << relative.back() - last * period << '\n';
    std::cout << "late " << late << '\n';
}
```

```hint
In the delay-until scheme, `ref` advances by exactly `P` every job, whether or not the task blocked. That
is what lets it catch up after an overrun.
```

```stdin
period 10
3 3 3 3 3
```

```expected
job delay until
0 0 0
1 13 10
2 26 20
3 39 30
4 52 40
drift 12
late 0
```

```stdin
period 10
2 14 9 2 2 2
```

```expected
job delay until
0 0 0
1 12 10
2 36 24
3 55 33
4 67 40
5 79 50
drift 29
late 2
```

```stdin
period 5
25 1 1 1 1 1 1 1
```

```expected hidden
job delay until
0 0 0
1 30 25
2 36 26
3 42 27
4 48 28
5 54 29
6 60 30
7 66 35
drift 31
late 5
```
:::
