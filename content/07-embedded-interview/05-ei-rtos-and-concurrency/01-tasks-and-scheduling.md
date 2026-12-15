---
title: Tasks and Scheduling
summary: The RTOS scheduling questions every embedded interview asks - task states, preemptive priority scheduling, the tick and time slicing, what a context switch saves on a Cortex-M, superloop versus RTOS, rate-monotonic priorities with the utilization bound and response-time analysis, per-task stacks and the idle task.
---

Almost every embedded interview with an RTOS on the job description has a scheduling block. It usually
opens with "walk me through what happens when a higher-priority task becomes ready" and then drills into
whichever answer was vague. At 3-4 years of experience the interviewer expects you to know the vocabulary
cold, reason about timing on a whiteboard, and have opinions about when an RTOS is overkill.

## Task states

An RTOS task is a function with its own stack and a **task control block** (TCB) that holds its priority,
its state, and its saved stack pointer. Every kernel uses roughly the same state machine (FreeRTOS names
shown):

| State | Meaning | How it gets there |
|---|---|---|
| **Running** | Owns the CPU. Exactly one per core. | Picked by the scheduler |
| **Ready** | Could run, but a task of higher (or equal, waiting its turn) priority is running | Created, unblocked, or preempted |
| **Blocked** | Waiting for an event: a delay, a queue, a semaphore, a notification, usually with a timeout | Called a blocking API |
| **Suspended** | Out of scheduling until explicitly resumed; no timeout | `vTaskSuspend` |

The answer interviewers want: **a blocked task uses no CPU at all.** It is not polling; it sits on a list
(the delayed list, or the queue's waiting list) and the kernel moves it back to Ready when the event or
timeout happens. A common wrong answer is "the task sleeps in a loop checking the queue".

> **Note:** "Preempted" is not a separate state: a preempted task is simply Ready. Zephyr uses slightly
> different names (for example "pending" for blocked on an object), but the model is the same.

## Preemptive priority scheduling

The core rule of a preemptive fixed-priority RTOS fits in one sentence: **the highest-priority Ready task
always runs.** Everything else follows from it:

- When an event makes a higher-priority task Ready (an ISR gives a semaphore, a lower task sends to a
  queue, a delay expires on a tick), the kernel switches to it **immediately**, not at the next tick. From an
  ISR, the switch happens when the ISR returns (in FreeRTOS, via `portYIELD_FROM_ISR`).
- A running task keeps the CPU until it blocks, or a higher-priority task becomes Ready.
- **Priority numbering differs between kernels.** In FreeRTOS a larger number is a higher priority and the
  idle task is 0. In Zephyr a *smaller* number is a higher priority, and negative priorities are cooperative
  (not preemptible by other threads). Saying "it depends on the kernel, in FreeRTOS higher is more
  important" scores points.

**The tick** is a periodic timer interrupt (SysTick on Cortex-M, often 1 kHz). On each tick the kernel
increments its tick count, moves tasks whose delay expired from Blocked to Ready, and, if **time slicing**
is enabled, rotates between Ready tasks of **equal** priority. Time slicing never lets a lower-priority task
run while a higher one is Ready. In FreeRTOS both behaviours are configuration options
(`configUSE_PREEMPTION`, `configUSE_TIME_SLICING`); with preemption off the kernel is cooperative and tasks
switch only when they block or yield.

Delays are counted in ticks, so their resolution is one tick: a relative delay of 1 tick at 1 kHz can end
anywhere from almost 0 to 1 ms after the call, depending on where in the tick period you called it. That
is why "delay(1) to wait at least 1 ms" is a classic bug, and why periodic tasks use an **absolute**
delay (`vTaskDelayUntil` / `xTaskDelayUntil` in FreeRTOS) so their period doesn't drift by the task's own
execution time.

## What a context switch saves

"What exactly gets saved in a context switch?" separates people who have read about RTOSes from people
who have debugged one. On a Cortex-M3/M4/M7 port:

1. **Hardware stacking.** On any exception entry the core pushes 8 words onto the current stack: `R0-R3`,
   `R12`, `LR`, `PC` and `xPSR` (32 bytes). If the FPU is in use, the extended frame adds `S0-S15`, `FPSCR`
   and a reserved word (lazy stacking can defer the actual FPU writes).
2. **The kernel's switch handler** (usually **PendSV**, set to the lowest exception priority so it runs
   after all other interrupts) pushes the callee-saved registers `R4-R11` (and `S16-S31` if the task used
   the FPU), stores the stack pointer (`PSP`) into the outgoing task's TCB, picks the next task, loads its
   saved `PSP`, pops its `R4-R11`, and returns from the exception, which unstacks the hardware frame.

So the "context" is: **all general-purpose registers, the PC, the status register, the stack pointer, and
FPU registers if used**. The task's stack itself is not copied; each task already has its own. The TCB
stores just the saved stack pointer. A typical switch takes a few hundred cycles or less; the exact cost
depends on the port and the FPU.

```cpp run
#include <cstdint>
#include <iostream>

// The 8 words a Cortex-M core pushes on exception entry, lowest address first.
struct ExceptionFrame {
    std::uint32_t r0, r1, r2, r3, r12, lr, pc, xpsr;
};

// What a typical port pushes in software in PendSV, below the hardware frame.
struct SoftwareFrame {
    std::uint32_t r4, r5, r6, r7, r8, r9, r10, r11;
};

int main() {
    std::cout << "hardware frame: " << sizeof(ExceptionFrame) << " bytes\n";
    std::cout << "software frame: " << sizeof(SoftwareFrame) << " bytes\n";
    std::cout << "per-task context (no FPU): " << sizeof(ExceptionFrame) + sizeof(SoftwareFrame) << " bytes\n";
}
```

```output
hardware frame: 32 bytes
software frame: 32 bytes
per-task context (no FPU): 64 bytes
```

:::quiz
On a Cortex-M4 without the FPU in use, which registers does the **hardware** push on exception entry?

- [ ] `R0-R12`, `SP`, `LR`, `PC`
- [x] `R0-R3`, `R12`, `LR`, `PC`, `xPSR`
- [ ] `R4-R11` only
- [ ] Nothing; the RTOS saves everything in software

The hardware frame is the 8 caller-saved words (the ones the AAPCS says a called function may clobber),
which is what lets an ISR be an ordinary C function. The callee-saved `R4-R11` are saved by the context
switch code, because a normal function would preserve them anyway.
:::

:::quiz
A task at priority 3 is running. An ISR gives a semaphore that a priority-5 task (FreeRTOS numbering) was
blocked on. When does the priority-5 task run?

- [ ] At the next tick interrupt
- [x] As soon as the ISR returns, provided the ISR requests a context switch (e.g. `portYIELD_FROM_ISR`)
- [ ] When the priority-3 task blocks or yields
- [ ] Immediately, in the middle of the ISR

Preemption is event-driven, not tick-driven. In FreeRTOS the `...FromISR` call reports via
`pxHigherPriorityTaskWoken` that a higher-priority task was woken, and `portYIELD_FROM_ISR` pends the
switch so it happens on ISR exit. Forgetting that yield is a classic bug: the task then waits until the
next tick or the next switch for some other reason.
:::

:::quiz
With a 1 kHz tick, a task calls a relative delay of 1 tick. How long does it actually block?

- [ ] Exactly 1 ms
- [ ] At least 1 ms
- [x] Anywhere from a tiny fraction of a millisecond up to about 1 ms
- [ ] 2 ms, because delays are rounded up

The delay ends at the next tick interrupt, and the call may have happened just before it. If you need at
least N ms, delay N + 1 ticks, or use a hardware timer for anything sub-tick.
:::

:::quiz
Two tasks at the **same** priority are both always Ready (they never block), with preemption and time
slicing enabled. What happens?

- [ ] The one created first runs forever
- [x] They alternate, switching on each tick
- [ ] Neither runs; equal priorities deadlock
- [ ] The idle task runs between them

Time slicing round-robins between Ready tasks of equal priority at each tick. With time slicing disabled
(in FreeRTOS, `configUSE_TIME_SLICING 0`), the running one would keep the CPU until it blocks or yields.
And because neither blocks, nothing at a lower priority, including the idle task, ever runs.
:::

## Superloop or RTOS?

A **superloop** (bare metal) is `main` running `for (;;) { pollA(); pollB(); pollC(); }` with ISRs setting
flags or filling buffers. Interviewers love asking when you'd choose it, because there is no single right
answer and they want trade-offs.

| | Superloop | RTOS |
|---|---|---|
| Response to an event | Worst case: one full loop pass | Bounded by higher-priority work only |
| Long-running work | Must be chopped into state machines by hand | Just write blocking code in a task |
| RAM | One stack | One stack per task plus TCBs and kernel objects |
| Determinism / analysis | Easy to reason about, easy to test | Needs priority design and analysis |
| Failure modes | Missed deadlines when one step grows | Priority inversion, deadlock, stack overflow per task |
| Certification / footprint | Minimal | A certified RTOS or more evidence needed |

A good answer: "For a small device with a handful of activities and loose timing, a superloop plus
interrupts (or a **cyclic executive** with fixed time slots) is simpler and easier to certify. Once I have
several activities with different rates and deadlines, or blocking I/O like a network stack, an RTOS
pays for itself, because it decouples the response time of urgent work from the length of everything else."

:::quiz
A superloop calls `readSensors()` (2 ms), `updateDisplay()` (5 ms) and `handleComms()` (3 ms) in a loop. An
ISR sets a flag that `handleComms()` checks. What is the worst-case delay before the flag is handled?

- [ ] 3 ms
- [ ] 5 ms
- [x] About 10 ms
- [ ] 2 ms

If the flag is set just after `handleComms()` checked it, the loop must run `readSensors`, `updateDisplay`
and `handleComms` again: about one full loop period. Every function you add to the loop adds to every
event's worst-case latency, which is the core argument for an RTOS (or for handling the urgent part in the
ISR).
:::

## Rate-monotonic scheduling

How do you assign priorities? For independent periodic tasks with deadlines equal to their periods,
**rate-monotonic** (RM) assignment is optimal among fixed-priority schemes: **the shorter the period, the
higher the priority.** (Deadline-monotonic generalizes it to shorter deadline, higher priority.) If any
fixed-priority assignment can schedule the set, RM can.

The quick check is the **Liu and Layland utilization bound**. Utilization is `U = sum(Ci / Ti)` (execution
time over period). With `n` tasks, the set is guaranteed schedulable under RM if

```text
U <= n * (2^(1/n) - 1)        n=1: 1.000   n=2: 0.828   n=3: 0.780   n=4: 0.757   n -> inf: ln 2 = 0.693
```

What interviewers want you to say about it:

- It is **sufficient, not necessary.** Above the bound the set may still be schedulable; you then run
  **response-time analysis** (RTA). Harmonic periods (each period divides the next) are schedulable up to
  `U = 1`.
- `U > 1` is never schedulable on one core, under any policy.
- It assumes independent tasks, no blocking, zero switch overhead, and deadlines equal to periods. Real
  systems add blocking time from shared resources and ISR load.

**Response-time analysis** computes each task's worst-case response time `R` by iterating

```text
R = C_i + sum over higher-priority tasks j of ceil(R / T_j) * C_j
```

starting from `R = C_i + sum C_j`, until it stops changing (schedulable if `R <= D_i`) or exceeds the
deadline. The `ceil` term counts how many times each higher-priority task can be released during the
window.

```cpp run
#include <cmath>
#include <cstdio>

int main() {
    for (int n = 1; n <= 6; ++n)
        std::printf("n=%d bound=%.3f\n", n, n * (std::pow(2.0, 1.0 / n) - 1.0));
}
```

```output
n=1 bound=1.000
n=2 bound=0.828
n=3 bound=0.780
n=4 bound=0.757
n=5 bound=0.743
n=6 bound=0.735
```

:::quiz
Three periodic tasks: (C=1, T=4), (C=2, T=8), (C=1, T=10). What is the total utilization, and does the
Liu and Layland test pass?

- [ ] 0.45, passes
- [x] 0.60, passes (bound for 3 tasks is about 0.780)
- [ ] 0.60, fails
- [ ] 0.85, fails

1/4 + 2/8 + 1/10 = 0.25 + 0.25 + 0.10 = 0.60, below 0.780, so RM is guaranteed to meet every deadline.
:::

:::quiz
Two tasks have a total utilization of 0.90 under rate-monotonic priorities. What can you conclude?

- [ ] The set is not schedulable, because 0.90 is above the 2-task bound of 0.828
- [x] Nothing yet: the bound is only sufficient, so run response-time analysis
- [ ] The set is schedulable, because 0.90 is below 1
- [ ] Switch to time slicing

Failing a sufficient test proves nothing. For example (C=1, T=2) and (C=2, T=5) have U = 0.9 and pass RTA:
the second task's response time starts at 2 + 1 = 3, then 2 + ceil(3/2)*1 = 4, then 2 + ceil(4/2)*1 = 4
again, which is within its period of 5.
:::

:::quiz
Tasks A (C=1, T=4), B (C=2, T=6) and C (C=3, T=13) are scheduled rate-monotonically. What is C's
worst-case response time?

- [ ] 6
- [ ] 9
- [x] 10
- [ ] It misses its deadline

Start at 1 + 2 + 3 = 6. Then 3 + ceil(6/4)*1 + ceil(6/6)*2 = 3 + 2 + 2 = 7; then 3 + 2 + ceil(7/6)*2 = 9; then
3 + ceil(9/4)*1 + ceil(9/6)*2 = 3 + 3 + 4 = 10; then 3 + 3 + 4 = 10 again. 10 <= 13, so C meets its deadline,
even though U = 0.814 is above the 3-task bound of 0.780.
:::

:::quiz
Rate-monotonic assignment for tasks with periods 50 ms (logging), 5 ms (motor control) and 20 ms (sensor
fusion). Which order is correct, highest priority first?

- [ ] logging, sensor fusion, motor control
- [x] motor control, sensor fusion, logging
- [ ] sensor fusion, motor control, logging
- [ ] It depends on which task is most important

RM ranks purely by rate: shortest period first. "Importance" is the classic wrong answer: giving the
important-but-slow task the top priority can make the fast tasks miss deadlines even though the system has
plenty of spare CPU. If something critical has a long period, give it a short deadline (deadline-monotonic)
instead of guessing.
:::

## Stacks and the idle task

Every task has **its own stack**, because a preempted task's local variables, return addresses and saved
registers must survive while other tasks run. Sizing them is a real interview topic (covered in the memory
module); for now: stack per task = deepest call chain + locals + the context frame + any ISR stacking if
interrupts use the task stack (on Cortex-M, ISRs run on the main stack `MSP`, and tasks run on `PSP`, so
interrupts don't eat into task stacks beyond the 8-word frame).

The **idle task** is created by the kernel at the lowest priority and runs when nothing else is Ready. Facts
worth knowing:

- It must **never block**, since it has to be Ready whenever nothing else is.
- In FreeRTOS it frees the memory of tasks that deleted themselves, so starving it leaks memory.
- It is where low-power code goes: an idle hook that executes `WFI`, or tickless idle (see the power lesson).
- Measuring how often it runs is the cheap way to measure CPU load.

:::quiz
A high-priority task is written like this. What is the main problem?

```cpp
void commsTask(void*) {
    for (;;) {
        if (rxReady) {          // set by the UART ISR
            rxReady = false;
            processPacket();
        }
    }
}
```

- [ ] `rxReady` must be a `std::atomic<bool>` and then it's fine
- [x] It never blocks, so every lower-priority task (and the idle task) is starved
- [ ] Tasks can't contain infinite loops
- [ ] `processPacket()` will be preempted by the tick

A polling loop in a high-priority task burns 100% CPU. The fix is to **block** on the event: have the ISR
give a semaphore or send a task notification, and have the task wait on it. (The flag also needs
`volatile`/atomic treatment, but that's the secondary bug.)
:::

:::quiz
Which statements about the idle task are true? (Select all that apply.)

- [x] It runs at the lowest priority whenever no other task is Ready
- [x] It must never call a blocking API
- [ ] It runs once per tick to update the tick count
- [x] It's a natural place to enter a low-power sleep mode

The tick count is updated by the tick interrupt, not the idle task. The idle task's job is to exist when
nothing else is runnable (plus housekeeping such as freeing deleted tasks' memory in FreeRTOS, and the
idle hook).
:::

:::quiz
What does the interviewer want to hear when they ask "why not just give every task the same priority and
use time slicing?"

- [ ] That it's fine because the tick is fast enough
- [x] That response time then depends on how many tasks are Ready, so urgent work can't preempt and deadlines can't be guaranteed
- [ ] That RTOSes don't allow equal priorities
- [ ] That time slicing uses too much RAM

Round-robin gives fairness, not timeliness. With N busy tasks at one priority, an urgent event can wait up
to N-1 time slices. Priorities exist so that latency-critical work preempts everything less critical;
equal priorities are for genuinely equivalent background work.
:::

## Common wrong answers

- "The scheduler runs every tick and picks a task." Only time slicing and delay expiry are tick-driven;
  preemption on an event is immediate.
- "Higher priority means more CPU time." It means *earlier* CPU time. A high-priority task that blocks most
  of the time may use 1% of the CPU.
- "Use `vTaskDelay(period)` for a periodic task." The period then becomes `period + execution time` and
  drifts. Use the absolute-delay variant.
- "Priority = importance." Priority should follow deadlines (rate- or deadline-monotonic).

## Interview answers

**"What happens when a higher-priority task becomes ready?"**
"Something makes it Ready: an ISR gives a semaphore, another task sends to a queue, or its delay expires on a
tick. The kernel moves it from the Blocked list to the Ready list and sees that it outranks the running task,
so it pends a context switch. On Cortex-M that's PendSV at the lowest exception priority: it runs once any
ISRs finish, pushes `R4-R11` onto the current task's stack, saves the PSP in its TCB, loads the new task's
PSP, pops its registers, and the exception return restores the hardware-stacked `R0-R3`, `R12`, `LR`, `PC`,
`xPSR`. The new task resumes exactly where it was."

**"Superloop or RTOS for this product?"**
"I'd look at the number of independent activities and their deadlines. If it's a few things at one rate, a
superloop or a time-triggered cyclic executive is simpler, uses one stack and is easy to test. If I have
multiple rates, something long-running like a protocol stack, or an urgent event whose latency must not
depend on everything else, I'd use an RTOS and assign priorities rate-monotonically."

**"How would you check that a task set meets its deadlines?"**
"First the utilization: if it's over 1 it's impossible. If it's under the Liu and Layland bound for n tasks,
around 0.69 to 0.83, it's schedulable under rate-monotonic. Between the bound and 1 I'd do response-time
analysis, adding blocking time from shared resources and interrupt load. And I'd measure on target: trace
the worst-case execution times, and watch idle time."

:::exercise Rate-monotonic utilization test {easy}
Implement the Liu and Layland quick check.

**Input:** `n`, then `n` lines `NAME C T` (execution time and period, positive integers).

**Output:** three lines:

```text
U = <total utilization, 3 decimals>
bound(<n>) = <n * (2^(1/n) - 1), 3 decimals>
<verdict>
```

The verdict is `schedulable by the utilization bound` if `U <= bound`, `inconclusive: run response-time
analysis` if `bound < U <= 1`, and `not schedulable: U > 1` otherwise.

```cpp starter
#include <cmath>
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    int n;
    std::cin >> n;
    // read n tasks, sum C/T, compare with n * (2^(1/n) - 1)
}
```

```cpp solution
#include <cmath>
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    int n;
    std::cin >> n;
    double u = 0;
    for (int i = 0; i < n; ++i) {
        std::string name;
        double c, t;
        std::cin >> name >> c >> t;
        u += c / t;
    }
    double bound = n * (std::pow(2.0, 1.0 / n) - 1.0);
    std::printf("U = %.3f\n", u);
    std::printf("bound(%d) = %.3f\n", n, bound);
    if (u <= bound) std::printf("schedulable by the utilization bound\n");
    else if (u <= 1.0) std::printf("inconclusive: run response-time analysis\n");
    else std::printf("not schedulable: U > 1\n");
}
```

```hint
`std::pow(2.0, 1.0 / n)` computes the n-th root of 2. Use `double` for `C / T`, or the division truncates
to zero.
```

```stdin
3
sensor 1 4
control 2 10
log 3 20
```

```expected
U = 0.600
bound(3) = 0.780
schedulable by the utilization bound
```

```stdin
3
a 2 5
b 3 8
c 1 10
```

```expected
U = 0.875
bound(3) = 0.780
inconclusive: run response-time analysis
```

```stdin
2
x 3 4
y 2 5
```

```expected hidden
U = 1.150
bound(2) = 0.828
not schedulable: U > 1
```

```stdin
1
only 7 7
```

```expected hidden
U = 1.000
bound(1) = 1.000
schedulable by the utilization bound
```

```stdin
2
h 1 2
l 2 4
```

```expected hidden
U = 1.000
bound(2) = 0.828
inconclusive: run response-time analysis
```
:::

The last test is a harmonic set at `U = 1`: the bound can't prove it, but it is in fact schedulable, which
is what the next exercise checks.

:::exercise Response-time analysis {medium}
Compute the worst-case response time of every task under rate-monotonic priorities.

**Input:** `n`, then `n` lines `NAME C T`. Deadlines equal periods. Priorities are rate-monotonic: a
shorter period is a higher priority; equal periods keep the input order (earlier is higher).

**Algorithm:** for task `i`, start at `R = C_i + sum of C_j` over all higher-priority tasks `j`, then repeat
`R = C_i + sum of ceil(R / T_j) * C_j` until `R` stops changing. If `R` ever exceeds `T_i`, stop: the task
misses.

**Output:** one line per task in **priority order**: `NAME: R = <R> <= <T> OK`, or `NAME: R > <T> MISS`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

struct Task {
    std::string name;
    long c, t;
};

int main() {
    int n;
    std::cin >> n;
    std::vector<Task> tasks(static_cast<std::size_t>(n));
    for (Task& k : tasks) std::cin >> k.name >> k.c >> k.t;
    // sort by period, then iterate the RTA recurrence for each task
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
    int n;
    std::cin >> n;
    std::vector<Task> tasks(static_cast<std::size_t>(n));
    for (Task& k : tasks) std::cin >> k.name >> k.c >> k.t;
    // Rate-monotonic: shorter period = higher priority; stable keeps input order on ties.
    std::stable_sort(tasks.begin(), tasks.end(), [](const Task& a, const Task& b) { return a.t < b.t; });
    for (std::size_t i = 0; i < tasks.size(); ++i) {
        long r = tasks[i].c;
        for (std::size_t j = 0; j < i; ++j) r += tasks[j].c;
        bool ok = true;
        while (true) {
            if (r > tasks[i].t) { ok = false; break; }
            long next = tasks[i].c;
            for (std::size_t j = 0; j < i; ++j) next += (r + tasks[j].t - 1) / tasks[j].t * tasks[j].c;
            if (next == r) break;
            r = next;
        }
        if (ok) std::cout << tasks[i].name << ": R = " << r << " <= " << tasks[i].t << " OK\n";
        else std::cout << tasks[i].name << ": R > " << tasks[i].t << " MISS\n";
    }
}
```

```hint
`std::stable_sort` by period keeps equal periods in input order. Integer ceiling division:
`(r + t - 1) / t`.
```

```stdin
3
c 1 10
a 2 5
b 3 8
```

```expected
a: R = 2 <= 5 OK
b: R = 5 <= 8 OK
c: R = 8 <= 10 OK
```

```stdin
2
h 1 2
l 2 4
```

```expected
h: R = 1 <= 2 OK
l: R = 4 <= 4 OK
```

```stdin
3
x 3 4
y 1 5
z 1 9
```

```expected hidden
x: R = 3 <= 4 OK
y: R = 4 <= 5 OK
z: R > 9 MISS
```

```stdin
3
p 1 6
q 2 6
r 3 12
```

```expected hidden
p: R = 1 <= 6 OK
q: R = 3 <= 6 OK
r: R = 6 <= 12 OK
```

```stdin
4
t1 1 4
t2 1 5
t3 2 10
t4 3 20
```

```expected hidden
t1: R = 1 <= 4 OK
t2: R = 2 <= 5 OK
t3: R = 4 <= 10 OK
t4: R = 10 <= 20 OK
```

```checks
must stable_sort|sort :: Order the tasks by period first.
```
:::

:::exercise Tick scheduler with time slicing {hard}
Simulate a preemptive fixed-priority kernel with round-robin time slicing between equal priorities, tick by
tick.

**Input:** `slice Q` (ticks per time slice), `horizon H` (simulate ticks `0` to `H - 1`), then any number of
`task L PRIO PERIOD C OFFSET` lines: a one-character label, a priority (larger is higher), and a periodic job
of `C` ticks released at `OFFSET + k * PERIOD` for `k = 0, 1, ...`.

**Each tick `t`:**

1. **Releases**, in input order. If the task still has unfinished work from its previous job, print
   `t=<t>: <L> missed its deadline`, and abandon that job (remove the task from its ready queue). Then the new
   job (`C` ticks of work) is appended to the **back** of the FIFO ready queue of its priority.
2. The task at the **front** of the highest-priority non-empty queue runs for this tick. If no task is
   ready, the CPU is idle (`.`).
3. Afterwards: if the running task's job is done, it leaves the queue. Otherwise, if it has now run `Q`
   consecutive ticks, it moves to the back of its queue (its slice is used up). A task that does not run in a
   tick (preempted, waiting its turn, or idle) has its consecutive-tick count reset to 0.

**Output:** the miss lines as they happen, then `timeline: ` followed by one character per tick (the label or
`.`), then `context switches: N` where `N` counts ticks `t >= 1` whose occupant (a label or idle) differs
from tick `t - 1`'s, then per task in input order `L: jobs J, completed K, missed M` (`J` jobs released; a
job still running at the horizon is neither completed nor missed).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
        // slice Q / horizon H / task L PRIO PERIOD C OFFSET
    }
}
```

```cpp solution
#include <algorithm>
#include <deque>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Task {
    char label;
    int prio;
    long period, cost, offset;
    long left = 0;        // work left in the current job (0 = no active job)
    long used = 0;        // consecutive ticks used in the current slice
    long jobs = 0, completed = 0, missed = 0;
};

int main() {
    long slice = 1, horizon = 0;
    std::vector<Task> tasks;
    std::string word;
    while (std::cin >> word) {
        if (word == "slice") std::cin >> slice;
        else if (word == "horizon") std::cin >> horizon;
        else if (word == "task") {
            Task t{};
            std::cin >> t.label >> t.prio >> t.period >> t.cost >> t.offset;
            tasks.push_back(t);
        }
    }
    std::map<int, std::deque<int>, std::greater<int>> ready;   // priority -> FIFO of task indices
    std::string timeline;
    long switches = 0;
    for (long t = 0; t < horizon; ++t) {
        for (std::size_t i = 0; i < tasks.size(); ++i) {
            Task& k = tasks[i];
            if (t < k.offset || (t - k.offset) % k.period != 0) continue;
            auto& q = ready[k.prio];
            if (k.left > 0) {
                std::cout << "t=" << t << ": " << k.label << " missed its deadline\n";
                ++k.missed;
                q.erase(std::find(q.begin(), q.end(), static_cast<int>(i)));
            }
            ++k.jobs;
            k.left = k.cost;
            k.used = 0;
            q.push_back(static_cast<int>(i));
        }
        int run = -1;
        for (auto& [prio, q] : ready)
            if (!q.empty()) { run = q.front(); break; }
        char occupant = run < 0 ? '.' : tasks[static_cast<std::size_t>(run)].label;
        if (t > 0 && occupant != timeline.back()) ++switches;
        timeline += occupant;
        for (std::size_t i = 0; i < tasks.size(); ++i)
            if (static_cast<int>(i) != run) tasks[i].used = 0;
        if (run < 0) continue;
        Task& k = tasks[static_cast<std::size_t>(run)];
        auto& q = ready[k.prio];
        if (--k.left == 0) {
            ++k.completed;
            k.used = 0;
            q.pop_front();
        } else if (++k.used == slice) {
            k.used = 0;
            q.pop_front();
            q.push_back(run);
        }
    }
    std::cout << "timeline: " << timeline << '\n';
    std::cout << "context switches: " << switches << '\n';
    for (const Task& k : tasks)
        std::cout << k.label << ": jobs " << k.jobs << ", completed " << k.completed << ", missed " << k.missed << '\n';
}
```

```hint
Keep a `std::map<int, std::deque<int>, std::greater<int>>` from priority to a FIFO of task indices: the
first non-empty queue in the map is the highest priority.
```

```hint
Store each task's remaining work and its consecutive-tick count. Order matters inside a tick: releases,
pick, then complete/rotate.
```

```stdin
slice 2
horizon 12
task A 2 6 2 0
task B 1 12 3 0
task C 1 12 3 0
```

```expected
timeline: AABBCCAABC..
context switches: 6
A: jobs 2, completed 2, missed 0
B: jobs 1, completed 1, missed 0
C: jobs 1, completed 1, missed 0
```

```stdin
slice 4
horizon 10
task H 3 5 2 1
task M 2 10 3 0
task L 1 10 4 0
```

```expected
timeline: MHHMMLHHLL
context switches: 5
H: jobs 2, completed 2, missed 0
M: jobs 1, completed 1, missed 0
L: jobs 1, completed 0, missed 0
```

```stdin
slice 1
horizon 8
task X 1 8 3 0
task Y 1 8 3 0
```

```expected hidden
timeline: XYXYXY..
context switches: 6
X: jobs 1, completed 1, missed 0
Y: jobs 1, completed 1, missed 0
```

```stdin
slice 1
horizon 9
task F 2 3 2 0
task S 1 4 2 0
```

```expected hidden
t=4: S missed its deadline
t=8: S missed its deadline
timeline: FFSFFSFFS
context switches: 5
F: jobs 3, completed 3, missed 0
S: jobs 3, completed 0, missed 2
```

```stdin
slice 2
horizon 10
task P 1 4 3 0
task Q 1 5 3 0
```

```expected hidden
t=4: P missed its deadline
t=8: P missed its deadline
timeline: PPQQQPPQQP
context switches: 4
P: jobs 3, completed 0, missed 2
Q: jobs 2, completed 1, missed 0
```

```stdin
slice 3
horizon 6
```

```expected hidden
timeline: ......
context switches: 0
```
:::

Go deeper: [Preemptive scheduling](#/learn/rt-real-time-fundamentals/preemptive-scheduling),
[Context switching](#/learn/rt-real-time-fundamentals/context-switching),
[Cyclic executives](#/learn/rt-real-time-fundamentals/cyclic-executives),
[Rate-monotonic scheduling](#/learn/rt-scheduling-theory/rate-monotonic),
[Response-time analysis](#/learn/rt-scheduling-theory/response-time-analysis).
