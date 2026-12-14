---
title: ISR Rules and Deferred Processing
summary: What an interrupt handler may and may not do and why, the FreeRTOS FromISR APIs and the "higher priority task woken" protocol, and how to split work into a tiny top half and a deferred bottom half running in a task.
---

An interrupt handler runs *outside* the scheduler. It borrows whatever stack is current (on Cortex-M with
an RTOS, the main stack), it cannot be suspended, and while it runs every less urgent interrupt and every
task waits. Those three facts produce all the rules.

## The rules, and the reason for each

| Rule | Why |
| --- | --- |
| **Keep it short.** Read the hardware, clear the cause, hand off, return. | Every microsecond in an ISR is added latency for everything less urgent, and lost CPU for every task. |
| **Never block.** No `vTaskDelay`, no waiting on a queue, semaphore or mutex. | There is no task to put to sleep: the scheduler cannot switch away from an ISR. A blocking call either asserts, corrupts the kernel, or deadlocks. |
| **No mutexes**, not even "try" variants. | A mutex has an owner task and priority inheritance; an ISR is not a task. |
| **No heap.** No `malloc`, `new`, `std::vector::push_back`, `std::string`. | Allocators take locks (deadlock if the interrupted code held one), are not reentrant, and have unbounded run time. |
| **No `printf`/iostreams.** | Slow, usually non-reentrant, often blocking on a UART. Log a binary record into a ring buffer instead. |
| **Only call ISR-safe APIs**: the `...FromISR()` family in FreeRTOS, the documented ISR-callable subset in Zephyr. | The task versions may block and assume a task context. |
| **Share data safely** (next lesson). | The ISR can fire between any two instructions of a task. |
| **Mind the FPU.** | On Cortex-M4F/M7 a handler that touches floating point makes the core stack the FPU registers too (lazy stacking reduces the cost, but it is not free). |

Exceptions in an ISR are also a bad idea: unwinding is slow and unbounded, and many embedded builds use
`-fno-exceptions` anyway.

## FromISR APIs and "higher priority task woken"

Giving a semaphore or sending to a queue from an ISR may unblock a task that is **more urgent** than the
task the ISR interrupted. That task should run the moment the ISR returns, not at the next tick. But the
ISR cannot switch context in the middle of itself, so FreeRTOS splits the work:

1. Each `...FromISR()` call takes a `BaseType_t*` and sets it to `pdTRUE` if it unblocked a task more
   urgent than the one that was running.
2. At the very end, the ISR passes the flag to `portYIELD_FROM_ISR()`, which, if set, **pends PendSV**.
   PendSV has the lowest priority, so the actual context switch happens after this and every other nested
   ISR has returned: straight into the newly woken task.

```cpp
// Target code (FreeRTOS on Cortex-M): a UART receive ISR, top half only.
extern QueueHandle_t rxQueue;

extern "C" void USART2_IRQHandler() {
    BaseType_t woken = pdFALSE;
    while (USART2->SR & USART_SR_RXNE) {                  // drain the hardware FIFO
        std::uint8_t byte = static_cast<std::uint8_t>(USART2->DR);   // reading DR clears RXNE
        if (xQueueSendFromISR(rxQueue, &byte, &woken) != pdPASS) {
            ++rxOverflows;                                 // never block: count and drop
        }
    }
    portYIELD_FROM_ISR(woken);                             // switch on exit if needed
}
```

> **Pitfall:** Forgetting `portYIELD_FROM_ISR` is not a crash: the woken task simply runs at the next tick
> or the next time the interrupted task blocks. Systems "work" but with latency jitter of up to one tick,
> which is exactly the kind of bug that survives testing.

The same idea exists everywhere: Zephyr's ISR-callable `k_sem_give()` and `k_msgq_put()` with `K_NO_WAIT`
reschedule on ISR exit automatically, and in ThreadX the kernel handles it inside `tx_..._put` called from
an ISR.

## Deferred interrupt processing

Since ISRs must be short, real work is **deferred** to a task. Linux calls the two parts the *top half*
(the hard IRQ handler) and the *bottom half* (softirqs, tasklets, workqueues, threaded IRQs). In an RTOS
the bottom half is usually a dedicated **handler task** whose priority you choose:

```cpp
// Target code (FreeRTOS): direct-to-task notification, the cheapest deferral mechanism.
static TaskHandle_t adcTask;

extern "C" void ADC_IRQHandler() {
    BaseType_t woken = pdFALSE;
    latestSample = ADC1->DR;                      // top half: read and clear
    vTaskNotifyGiveFromISR(adcTask, &woken);      // increment the task's notification value
    portYIELD_FROM_ISR(woken);
}

void adcTaskFn(void*) {
    for (;;) {
        // pdTRUE: clear the count to 0 on exit (handle "at least one event")
        // pdFALSE: decrement by one (handle exactly one event per call)
        std::uint32_t n = ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
        processSamples(n);                         // bottom half: filtering, logging, protocol...
    }
}
```

Choosing the mechanism:

| Mechanism | Carries | Notes |
| --- | --- | --- |
| Task notification (`vTaskNotifyGiveFromISR`) | a count (or bits, or a 32-bit value) | fastest and smallest; one receiving task |
| Binary semaphore | "something happened" | gives while already given are **lost** |
| Counting semaphore | a count of events | does not lose events up to its maximum |
| Queue (`xQueueSendFromISR`) | copies of data items | fixed capacity; full means drop or count |
| `xTimerPendFunctionCallFromISR` | a function + 2 args run in the timer daemon task | no dedicated task needed; shares the daemon's priority |
| Zephyr `k_work_submit` | a work item run by a work-queue thread | the standard Zephyr bottom half |

The deferred task's **priority is the knob**: make it the most urgent task and the bottom half runs right
after the ISR (latency close to an ISR's, but other interrupts stay enabled); make it low and it soaks up
idle time.

```cpp run
#include <iostream>
#include <vector>

// A binary semaphore remembers at most one "give". A counting one remembers all of them.
struct Semaphore {
    unsigned count = 0, max;
    unsigned lost = 0;
    bool giveFromISR() {
        if (count == max) { ++lost; return false; }
        ++count;
        return true;
    }
    bool take() {
        if (count == 0) return false;
        --count;
        return true;
    }
};

int main() {
    Semaphore binary{0, 1}, counting{0, 10};
    // Three interrupts fire before the handler task gets the CPU.
    for (int i = 0; i < 3; ++i) {
        binary.giveFromISR();
        counting.giveFromISR();
    }
    int handledBinary = 0, handledCounting = 0;
    while (binary.take()) ++handledBinary;
    while (counting.take()) ++handledCounting;
    std::cout << "binary: handled " << handledBinary << ", lost " << binary.lost << '\n';
    std::cout << "counting: handled " << handledCounting << ", lost " << counting.lost << '\n';
}
```

```output
binary: handled 1, lost 2
counting: handled 3, lost 0
```

With a binary semaphore the bottom half must therefore **drain the source** (read the FIFO until empty,
check every status flag) instead of assuming one give means one event.

:::quiz
A FreeRTOS ISR calls `xSemaphoreGiveFromISR(sem, &woken)`, which unblocks a task more urgent than the one
that was interrupted. The ISR then returns **without** calling `portYIELD_FROM_ISR(woken)`. What happens?

- [ ] The kernel asserts: the yield is mandatory
- [x] The woken task runs later: at the next tick interrupt or when the interrupted task blocks
- [ ] The woken task never runs until the semaphore is given again
- [ ] The interrupted task is terminated

The task is ready; only the immediate context switch was skipped. The scheduler picks it up at its next
opportunity, which adds up to a tick of latency.
:::

:::quiz
Which of these may be called from a FreeRTOS ISR (with a valid interrupt priority)?

- [x] `xQueueSendFromISR`
- [ ] `xSemaphoreTake(mutex, 0)` on a mutex
- [x] `vTaskNotifyGiveFromISR`
- [ ] `vTaskDelay(1)`

Only the `FromISR` family is ISR-safe. Mutexes are never usable from an ISR (even with a zero timeout), and
nothing that delays or blocks is.
:::

:::exercise ISR safety audit {easy}
Write a small linter that checks the function calls made by interrupt handlers.

**Input:** lines `isr NAME` start a handler; each following line `call FUNC` is a call it makes, until the
next `isr` line or the end of input.

**Rules,** checked in this order for each call:

1. `FUNC` ends with `FromISR` or `FROM_ISR`: allowed.
2. `FUNC` is `malloc`, `calloc`, `realloc`, `free`, `new` or `delete`: violation `heap`.
3. `FUNC` is `printf`, `puts` or `fprintf`: violation `stdio`.
4. `FUNC` starts with `xQueue`, `xSemaphore`, `xTask`, `vTask`, `ulTask`, `xEventGroup` or `xTimer`:
   violation `use the FromISR variant`.
5. Anything else: allowed.

**Output:** for each handler in input order, one line per violation in call order:
`NAME: FUNC (REASON)`, or `NAME: ok` if it has none. Finally `violations N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind, name;
    while (std::cin >> kind >> name) {
    }
    std::cout << "violations 0\n";
}
```

```cpp solution
#include <iostream>
#include <set>
#include <string>
#include <vector>

bool endsWith(const std::string& s, const std::string& suffix) {
    return s.size() >= suffix.size() && s.compare(s.size() - suffix.size(), suffix.size(), suffix) == 0;
}

std::string reason(const std::string& f) {
    static const std::set<std::string> heap = {"malloc", "calloc", "realloc", "free", "new", "delete"};
    static const std::set<std::string> stdio = {"printf", "puts", "fprintf"};
    static const std::vector<std::string> rtos = {"xQueue", "xSemaphore", "xTask", "vTask", "ulTask", "xEventGroup", "xTimer"};
    if (endsWith(f, "FromISR") || endsWith(f, "FROM_ISR")) return "";
    if (heap.count(f)) return "heap";
    if (stdio.count(f)) return "stdio";
    for (const std::string& p : rtos)
        if (f.rfind(p, 0) == 0) return "use the FromISR variant";
    return "";
}

int main() {
    std::string kind, name, current;
    bool open = false;
    int inThis = 0, total = 0;
    auto close = [&] {
        if (open && inThis == 0) std::cout << current << ": ok\n";
    };
    while (std::cin >> kind >> name) {
        if (kind == "isr") {
            close();
            current = name;
            open = true;
            inThis = 0;
        } else if (kind == "call") {
            std::string r = reason(name);
            if (!r.empty()) {
                std::cout << current << ": " << name << " (" << r << ")\n";
                ++inThis;
                ++total;
            }
        }
    }
    close();
    std::cout << "violations " << total << '\n';
}
```

```hint
`s.rfind(prefix, 0) == 0` is a classic C++17 "starts with" (C++20 also has `s.starts_with(prefix)`).
Check the `FromISR` suffix **first**: `xQueueSendFromISR` also starts with `xQueue`.
```

```hint
A handler's `ok` line can only be printed once you know it has no violations, that is when the next `isr`
line arrives or the input ends.
```

```stdin
isr USART2_IRQHandler
call readByte
call xQueueSendFromISR
call portYIELD_FROM_ISR
isr EXTI0_IRQHandler
call printf
call xSemaphoreGive
call debounceStep
isr TIM2_IRQHandler
call malloc
```

```expected
USART2_IRQHandler: ok
EXTI0_IRQHandler: printf (stdio)
EXTI0_IRQHandler: xSemaphoreGive (use the FromISR variant)
TIM2_IRQHandler: malloc (heap)
violations 3
```

```stdin
isr Empty
isr ADC_IRQHandler
call vTaskNotifyGiveFromISR
call ulTaskNotifyTake
call new
call xTimerPendFunctionCallFromISR
call vTaskDelay
```

```expected hidden
Empty: ok
ADC_IRQHandler: ulTaskNotifyTake (use the FromISR variant)
ADC_IRQHandler: new (heap)
ADC_IRQHandler: vTaskDelay (use the FromISR variant)
violations 3
```

```checks
must \bendsWith\b|ends_with|rfind|compare\s*\( :: Compare suffixes and prefixes of the function name.
```
:::

:::exercise Binary vs counting deferral {medium}
Simulate an ISR that signals a handler task, and measure what a binary semaphore loses compared to a
counting one.

**Input:** the first line is `mode MODE cost C` where `MODE` is `binary` or `counting` and `C >= 1` is how
long the task needs to handle one event. Then lines `T irq` with non-decreasing times.

**Model:** the semaphore count starts at 0. A give in `binary` mode when the count is already 1 is
**lost** (print `T lost`); otherwise the count increases (counting mode has no maximum). Each successful
give remembers its arrival time `T` in a FIFO. The handler task is idle or busy until some time.

**At each time `T`, in this order:** a task whose busy period ends at `T` becomes idle; the irqs at `T` are
applied in input order; then, if the task is idle and the count is positive, it takes one (count - 1,
pop the oldest arrival time `A`), becomes busy until `T + C` and prints
`T handle #K latency L` where `K` counts handled events from 1 and `L = T - A`. Time advances to the next
irq or to the end of the busy period. Continue after the last irq until the count is 0.

**Output:** those lines, then `handled H lost X max latency M` (`M` is 0 if nothing was handled).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word, mode;
    long cost;
    std::cin >> word >> mode >> word >> cost;
    std::cout << "handled 0 lost 0 max latency 0\n";
}
```

```cpp solution
#include <algorithm>
#include <deque>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string word, mode;
    long cost;
    std::cin >> word >> mode >> word >> cost;
    std::vector<long> irqs;
    long t;
    while (std::cin >> t >> word) irqs.push_back(t);

    std::deque<long> arrivals;     // one entry per successful give: count == arrivals.size()
    std::size_t next = 0;
    long now = 0, busyUntil = -1, handled = 0, lost = 0, maxLatency = 0;
    while (next < irqs.size() || !arrivals.empty()) {
        long tNext = next < irqs.size() ? irqs[next] : busyUntil;
        if (busyUntil > now && busyUntil < tNext) tNext = busyUntil;
        if (tNext < now) tNext = now;
        now = tNext;
        bool idle = busyUntil <= now;
        while (next < irqs.size() && irqs[next] == now) {
            if (mode == "binary" && !arrivals.empty()) {
                std::cout << now << " lost\n";
                ++lost;
            } else {
                arrivals.push_back(now);
            }
            ++next;
        }
        if (idle && !arrivals.empty()) {
            long a = arrivals.front();
            arrivals.pop_front();
            ++handled;
            maxLatency = std::max(maxLatency, now - a);
            std::cout << now << " handle #" << handled << " latency " << now - a << '\n';
            busyUntil = now + cost;
        }
    }
    std::cout << "handled " << handled << " lost " << lost << " max latency " << maxLatency << '\n';
}
```

```hint
In binary mode the count can only be 0 or 1, so "the count" and "the FIFO of arrival times" are the same
thing: a give is lost exactly when the FIFO is not empty.
```

```hint
Times you need to visit: every irq time and every moment the task becomes idle. Take the smaller of the
next irq time and the end of the busy period (when it is in the future).
```

```stdin
mode binary cost 5
0 irq
1 irq
2 irq
3 irq
6 irq
20 irq
```

```expected
0 handle #1 latency 0
2 lost
3 lost
5 handle #2 latency 4
10 handle #3 latency 4
20 handle #4 latency 0
handled 4 lost 2 max latency 4
```

```stdin
mode counting cost 5
0 irq
1 irq
2 irq
3 irq
6 irq
20 irq
```

```expected
0 handle #1 latency 0
5 handle #2 latency 4
10 handle #3 latency 8
15 handle #4 latency 12
20 handle #5 latency 14
25 handle #6 latency 5
handled 6 lost 0 max latency 14
```

```stdin
mode binary cost 3
3 irq
3 irq
3 irq
6 irq
6 irq
```

```expected hidden
3 lost
3 lost
3 handle #1 latency 0
6 lost
6 handle #2 latency 0
handled 2 lost 3 max latency 0
```
:::
