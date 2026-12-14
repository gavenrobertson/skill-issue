---
title: Critical Sections
summary: Why shared data needs protection on a single core, and the three tools for it - masking interrupts (PRIMASK and BASEPRI), locking the scheduler, and mutexes - with their costs, nesting, the rules about what may be called inside, and the FreeRTOS and Zephyr APIs.
---

## One core is enough to have a race

A microcontroller usually has one core, so two tasks never execute at the same instant. Data races still
happen, because execution can be **interrupted** between any two instructions: by an interrupt handler, or
(through the tick or an interrupt that readies a task) by a higher-priority task. Any read-modify-write of
shared data is at risk:

```c
// task code                         // UART receive interrupt
rx_count = rx_count + 1;             rx_count = rx_count + 1;
//  ldr r0, [rx_count]   <- interrupt here: the ISR's increment is overwritten below
//  adds r0, #1
//  str r0, [rx_count]
```

A **critical section** is a stretch of code that must not be interleaved with other code touching the same
data. There are three ways to build one, and choosing between them is a real-time design decision, because
each one delays something else.

## Tool 1: masking interrupts

The bluntest tool: stop interrupts from being taken. On Cortex-M, `CPSID i` (CMSIS `__disable_irq()`) sets
**PRIMASK**, which blocks every interrupt with configurable priority; `CPSIE i` (`__enable_irq()`) clears it.
Interrupts that arrive meanwhile stay **pending** and are taken as soon as the mask is lifted, unless the
same interrupt fired twice, in which case its single pending bit merges both into one.

Masking interrupts also stops the tick and every interrupt-driven task switch, so it protects against tasks
**and** interrupt handlers, at the price of adding the section's length to the latency of **every**
interrupt in the system. Keep such sections to a few dozen instructions.

Cortex-M3 and above have a finer tool, **BASEPRI**: it masks only interrupts at or below a chosen priority.
FreeRTOS uses it for `taskENTER_CRITICAL()`: interrupts at or below `configMAX_SYSCALL_INTERRUPT_PRIORITY`
(the ones allowed to call the kernel) are masked, while more urgent interrupts that never call the kernel
keep running with no added latency. On Cortex-M0, which has no BASEPRI, the port uses PRIMASK.

Critical sections nest, so the kernel keeps a **nesting counter** (FreeRTOS `uxCriticalNesting`): only the
outermost exit unmasks interrupts. In an ISR, the variant that saves and restores the previous mask is used:

```c
// FreeRTOS, in a task:
taskENTER_CRITICAL();
shared.head = next;
taskEXIT_CRITICAL();

// FreeRTOS, in an interrupt handler:
UBaseType_t saved = taskENTER_CRITICAL_FROM_ISR();
shared.head = next;
taskEXIT_CRITICAL_FROM_ISR(saved);

// Zephyr: irq_lock() returns a key that restores the previous state; it nests naturally.
unsigned int key = irq_lock();
shared.head = next;
irq_unlock(key);
```

## Tool 2: locking the scheduler

If the data is shared only between **tasks**, interrupts can keep running: it's enough to stop the
scheduler from switching tasks. FreeRTOS has `vTaskSuspendAll()` / `xTaskResumeAll()`, Zephyr
`k_sched_lock()` / `k_sched_unlock()`. Interrupts are still serviced; if one readies a higher-priority task,
the switch is held back until the scheduler is unlocked.

The cost moves from interrupt latency to **task** latency: every task, however urgent, waits for the locked
section to end. And it doesn't protect against ISRs at all. You must not block while the scheduler is locked
(in FreeRTOS, calling a blocking API with the scheduler suspended is an error), since nothing else can run to
release you.

## Tool 3: a mutex

A **mutex** protects data only from the tasks that use **the same mutex**. Unrelated tasks, of any priority,
keep running; interrupts are unaffected. A task that finds the mutex taken **blocks**, which costs two
context switches, but costs nothing to anyone else. Mutexes can't be used from ISRs (an ISR can't block), and
they bring their own real-time problem, **priority inversion**, the subject of a later lesson.

## Choosing

| Tool | Protects against | Who is delayed | Max length | Can block inside? |
| --- | --- | --- | --- | --- |
| interrupts masked | ISRs and tasks | every interrupt and task | microseconds | no |
| scheduler locked | tasks only | every task | short | no |
| mutex | tasks using the same mutex | only those tasks | as long as needed | yes |

Rules of thumb used in practice: data shared with an ISR needs interrupt masking (or a lock-free design,
covered in the *Interrupts and Drivers* module); a few instructions shared between tasks can use a critical
section; anything longer, or anything that calls functions of unknown duration, uses a mutex.

## A lost update, simulated

The simulation below interleaves a task's increment (load, add, store) with an interrupt handler's
increment, exactly as the hardware could.

```cpp run
#include <cstdio>

int counter = 0;
void isr() { counter = counter + 1; }   // ISRs aren't interrupted by tasks: one atomic step here

// The task increments 3 times; an interrupt fires before step `irqBefore` (steps: load=0, add=1, store=2, ...).
int run(int irqBefore, bool masked) {
    counter = 0;
    bool pending = false;
    for (int k = 0; k < 3; ++k) {
        int reg = 0;
        for (int step = 0; step < 3; ++step) {
            int global = 3 * k + step;
            if (global == irqBefore) {
                if (masked && step != 0) pending = true;   // inside a critical section: held back
                else isr();
            }
            if (step == 0) reg = counter;          // load
            else if (step == 1) reg = reg + 1;     // add
            else counter = reg;                    // store
        }
        if (pending) { isr(); pending = false; }  // taken when the section ends
    }
    return counter;
}

int main() {
    std::printf("unprotected, irq before step 1: counter = %d (expected 4)\n", run(1, false));
    std::printf("unprotected, irq before step 3: counter = %d (expected 4)\n", run(3, false));
    std::printf("masked,      irq before step 1: counter = %d (expected 4)\n", run(1, true));
}
```

```output
unprotected, irq before step 1: counter = 3 (expected 4)
unprotected, irq before step 3: counter = 4 (expected 4)
masked,      irq before step 1: counter = 4 (expected 4)
```

The bug appears only when the interrupt hits between the load and the store, which may be one execution in a
million: exactly the kind of bug that passes every test and fails in the field.

:::quiz
A task and an ISR both update a shared ring buffer index. Which protection is sufficient in the task?

- [ ] `vTaskSuspendAll()` / `xTaskResumeAll()`
- [ ] A mutex
- [x] `taskENTER_CRITICAL()` / `taskEXIT_CRITICAL()` (assuming the ISR's priority is one that the critical section masks)
- [ ] Nothing, because the CPU has a single core

Suspending the scheduler and mutexes only stop other tasks; the ISR can still run in the middle of the
update. Masking interrupts (at least the ISR's priority) is required.
:::

:::quiz
Why does FreeRTOS on Cortex-M3/M4 implement critical sections with BASEPRI instead of PRIMASK?

- [ ] BASEPRI is faster to write
- [x] So that interrupts above `configMAX_SYSCALL_INTERRUPT_PRIORITY`, which never call the kernel, are not delayed
- [ ] PRIMASK doesn't exist on those cores
- [ ] BASEPRI also suspends the scheduler

BASEPRI masks only interrupts at or below a threshold priority. The most urgent interrupts keep their latency,
as long as they don't use kernel services.
:::

:::exercise Nested critical sections {easy}
Model a kernel's nestable critical section with a nesting counter and pending interrupts.

**Input:** commands `enter`, `exit` and `irq NAME`.

**Rules:** `enter` increments the nesting count (interrupts become masked when it goes from 0 to 1).
`exit` decrements it; with a count of 0 it prints `error: unbalanced exit` and changes nothing. `irq NAME`
runs the handler immediately (`run NAME`) when the count is 0; otherwise the interrupt becomes pending
(`pend NAME`), unless `NAME` is already pending, in which case it is merged (`merged NAME`): one pending bit
per interrupt. When `exit` brings the count to 0, all pending handlers run in the order they became pending
(`run NAME` each).

**Output:** the lines above, and at the end `nesting N` (the final count).

```cpp starter
#include <iostream>
#include <string>

int main() {
    int nesting = 0;
    std::string cmd;
    while (std::cin >> cmd) {
    }
    std::cout << "nesting " << nesting << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int nesting = 0;
    std::vector<std::string> pending;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "enter") {
            ++nesting;
        } else if (cmd == "exit") {
            if (nesting == 0) { std::cout << "error: unbalanced exit\n"; continue; }
            if (--nesting == 0) {
                for (const std::string& name : pending) std::cout << "run " << name << '\n';
                pending.clear();
            }
        } else if (cmd == "irq") {
            std::string name;
            std::cin >> name;
            if (nesting == 0) std::cout << "run " << name << '\n';
            else if (std::find(pending.begin(), pending.end(), name) != pending.end()) std::cout << "merged " << name << '\n';
            else {
                pending.push_back(name);
                std::cout << "pend " << name << '\n';
            }
        }
    }
    std::cout << "nesting " << nesting << '\n';
}
```

```hint
Only the transition from 1 to 0 releases the pending interrupts. Keep them in a vector in arrival order and
check it before adding a name.
```

```stdin
irq uart
enter
irq uart
enter
irq timer
irq uart
exit
irq adc
exit
irq timer
exit
```

```expected
run uart
pend uart
pend timer
merged uart
pend adc
run uart
run timer
run adc
run timer
error: unbalanced exit
nesting 0
```

```stdin
exit
enter
enter
irq x
```

```expected hidden
error: unbalanced exit
pend x
nesting 2
```
:::

:::exercise Lost updates {medium}
Simulate a task incrementing a shared counter while interrupts arrive, with and without a critical section,
and count the lost updates.

**Input:** `protect yes` or `protect no`, then `task N` (the task performs `N` increments), then zero or more
`irq S NAME` lines (an interrupt `NAME` arrives just before task step `S`; listed in non-decreasing `S`).

**Model:** increment `k` (from 0) is three steps: load (step `3k`), add (`3k + 1`), store (`3k + 2`). An
interrupt handler does `counter += 1` in one indivisible step. Without protection, an interrupt arriving
before step `S` runs right before that step. With protection, each increment is a critical section: an
interrupt arriving before a load step (`S % 3 == 0`) runs immediately; one arriving before an add or store
step becomes **pending** and runs right after that increment's store. A pending interrupt that arrives again
before it ran is merged and **lost** (it never runs). Interrupts with `S >= 3N` run after the task finished,
in order.

**Output:** for each interrupt in input order: `NAME@S ran before step X` (with `X = 3N` for those that ran at
the end, or for a pending one, the step after the store), or `NAME@S merged`. Then
`counter C, expected E, lost L` where `E = N + number of interrupts` (every arrival is an intended update)
and `L = E - C`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w, protect;
    long n;
    std::cin >> w >> protect >> w >> n;
    std::cout << "counter " << n << ", expected " << n << ", lost 0\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

struct Irq {
    long step;
    std::string name;
    std::string result;
};

int main() {
    std::string w, protect;
    long n;
    std::cin >> w >> protect >> w >> n;
    std::vector<Irq> irqs;
    Irq q;
    while (std::cin >> w >> q.step >> q.name) irqs.push_back(q);
    bool masked = protect == "yes";
    long counter = 0, reg = 0;
    std::size_t next = 0;
    std::vector<std::size_t> pending;
    auto runIsr = [&](std::size_t i, long beforeStep) {
        ++counter;
        irqs[i].result = "ran before step " + std::to_string(beforeStep);
    };
    for (long s = 0; s < 3 * n; ++s) {
        while (next < irqs.size() && irqs[next].step == s) {
            if (!masked || s % 3 == 0) {
                runIsr(next, s);
            } else {
                bool dup = false;
                for (std::size_t p : pending) dup = dup || irqs[p].name == irqs[next].name;
                if (dup) irqs[next].result = "merged";
                else pending.push_back(next);
            }
            ++next;
        }
        if (s % 3 == 0) reg = counter;
        else if (s % 3 == 1) reg = reg + 1;
        else {
            counter = reg;
            for (std::size_t p : pending) runIsr(p, s + 1);
            pending.clear();
        }
    }
    for (; next < irqs.size(); ++next) runIsr(next, 3 * n);
    long expected = n + static_cast<long>(irqs.size());
    for (const Irq& i : irqs) std::cout << i.name << '@' << i.step << ' ' << i.result << '\n';
    std::cout << "counter " << counter << ", expected " << expected << ", lost " << expected - counter << '\n';
}
```

```hint
Step through `s = 0 .. 3N - 1`. Before executing step `s`, handle the interrupts that arrive at `s`; then do
the load, add or store into a "register" variable. Pending interrupts run right after a store.
```

```stdin
protect no
task 3
irq 1 uart
irq 3 timer
irq 8 uart
```

```expected
uart@1 ran before step 1
timer@3 ran before step 3
uart@8 ran before step 8
counter 4, expected 6, lost 2
```

```stdin
protect yes
task 3
irq 1 uart
irq 3 timer
irq 8 uart
```

```expected
uart@1 ran before step 3
timer@3 ran before step 3
uart@8 ran before step 9
counter 6, expected 6, lost 0
```

```stdin
protect yes
task 2
irq 1 a
irq 2 a
irq 2 b
irq 4 a
irq 6 c
irq 9 c
```

```expected hidden
a@1 ran before step 3
a@2 merged
b@2 ran before step 3
a@4 ran before step 6
c@6 ran before step 6
c@9 ran before step 6
counter 7, expected 8, lost 1
```

```stdin
protect no
task 1
irq 1 x
irq 2 y
```

```expected hidden
x@1 ran before step 1
y@2 ran before step 2
counter 1, expected 3, lost 2
```
:::
