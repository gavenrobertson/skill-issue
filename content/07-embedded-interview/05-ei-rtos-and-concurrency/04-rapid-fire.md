---
title: "RTOS and Concurrency: Rapid Fire"
summary: Thirty-seven quick questions on scheduling, context switches, semaphores and mutexes, priority inversion, deadlock, ISR-safe APIs, atomics, memory ordering and lock-free buffers, for drilling until the answers are instant.
---

This is a drill. Answer each question in under 30 seconds, out loud if you can, as you would in a phone
screen. If you miss one, reread the explanation, then come back tomorrow and do the whole page again. The
goal is that none of these makes you pause.

## Scheduling

:::quiz
In a preemptive fixed-priority RTOS, which task runs?

- [ ] The one that has waited longest
- [x] The highest-priority task that is Ready
- [ ] The highest-priority task, even if it's Blocked
- [ ] Each task in turn, one tick each

That's the whole scheduling rule. Waiting time only matters among equal priorities with time slicing.
:::

:::quiz
A task calls a blocking queue receive on an empty queue with a timeout. How much CPU does it use while
waiting?

- [x] None; it is on a waiting list until data arrives or the timeout expires
- [ ] One check per tick
- [ ] It spins at its own priority
- [ ] It depends on the queue length

Blocked tasks are not scheduled at all. The kernel moves them to Ready when a send or the timeout happens.
:::

:::quiz
In FreeRTOS, what priority does the idle task have, and does a larger number mean higher priority?

- [x] 0, and yes, larger numbers are higher priority
- [ ] 0, and no, smaller numbers are higher priority
- [ ] The highest priority, so it can clean up
- [ ] It has no priority

FreeRTOS: idle is `tskIDLE_PRIORITY` (0), larger is more urgent. Zephyr is the opposite (smaller is higher),
which is worth mentioning if asked.
:::

:::quiz
What does the RTOS tick interrupt do? (Select all that apply.)

- [x] Advances the kernel's tick count
- [x] Moves tasks whose delay or timeout expired to Ready
- [x] Triggers round-robin among equal-priority Ready tasks, if time slicing is on
- [ ] Is the only moment a higher-priority task can preempt

Event-driven preemption (an ISR or a task making a higher-priority task Ready) happens immediately, not at
the tick.
:::

:::quiz
Why is PendSV configured as the **lowest**-priority exception on Cortex-M RTOS ports?

- [ ] So that context switches happen as rarely as possible
- [x] So the context switch runs only after all other pending interrupts have finished, never in the middle of an ISR
- [ ] Because SysTick must have the highest priority
- [ ] It's required by the C standard

The switch is pended from ISRs or the tick and actually happens when the last nested interrupt returns,
switching between task contexts cleanly.
:::

:::quiz
A periodic task runs `for (;;) { work(); vTaskDelay(10); }` and `work()` takes 3 ticks. What is its actual
period?

- [ ] 10 ticks
- [x] About 13 ticks, and it drifts if `work()` varies
- [ ] 7 ticks
- [ ] 3 ticks

A relative delay starts counting when it's called. Use an absolute delay (`vTaskDelayUntil` /
`xTaskDelayUntil`) to get a fixed 10-tick period.
:::

:::quiz
The Liu and Layland bound for **two** tasks is about:

- [ ] 0.693
- [ ] 0.757
- [x] 0.828
- [ ] 1.0

`2 * (sqrt(2) - 1) = 0.828`. For 3 tasks 0.780, approaching ln 2 = 0.693 for many tasks.
:::

:::quiz
Tasks (C=2, T=10), (C=3, T=15), (C=5, T=25). Total utilization?

- [ ] 0.50
- [x] 0.60
- [ ] 0.70
- [ ] 0.40

0.2 + 0.2 + 0.2 = 0.6, under the 3-task bound (0.780), so rate-monotonic scheduling is guaranteed to work.
:::

:::quiz
Tasks H (C=1, T=3) and L (C=3, T=8), rate-monotonic. L's worst-case response time?

- [ ] 3
- [ ] 4
- [x] 5
- [ ] 8

Start at 3 + 1 = 4. Then 3 + ceil(4/3)*1 = 5 (H is released twice in the window [0, 4)). Then
3 + ceil(5/3)*1 = 5 again: converged at 5, within the period of 8. On a timeline: H [0,1), L [1,3), H [3,4),
L [4,5).
:::

:::quiz
Which statement about rate-monotonic priority assignment is correct?

- [x] Shorter period gets higher priority
- [ ] Longer execution time gets higher priority
- [ ] The most safety-critical task gets the highest priority
- [ ] Priorities are assigned at random and adjusted in testing

RM is optimal among fixed-priority assignments for independent tasks with deadline = period.
:::

## Semaphores, mutexes and IPC

:::quiz
Which primitive has an **owner**?

- [ ] Binary semaphore
- [ ] Counting semaphore
- [x] Mutex
- [ ] Event group

Ownership is what enables priority inheritance, recursion and "only the owner unlocks".
:::

:::quiz
Best primitive for "the ISR tells the handler task a frame arrived", in FreeRTOS?

- [ ] A mutex
- [x] A direct-to-task notification (or a binary semaphore)
- [ ] An event group with 32 bits
- [ ] A global `bool` polled by the task

Notifications are the lightest ISR-to-single-task signal; a binary semaphore is the portable equivalent. A
polled `bool` wastes CPU.
:::

:::quiz
A counting semaphore starts at 0 with max 5. An ISR gives it 3 times before the task runs. How many times
can the task take it without blocking?

- [ ] 1
- [x] 3
- [ ] 5
- [ ] 0

Counting semaphores remember events up to their maximum. A binary semaphore would have remembered only one.
:::

:::quiz
What's the risk of a **recursive** mutex?

- [ ] It can't be used with priority inheritance
- [x] It hides re-entrancy: code can re-lock while the protected data is in an inconsistent state mid-update
- [ ] It uses more stack per lock
- [ ] It can only be locked twice

If function A locks, breaks an invariant, and calls B, which locks again and assumes the invariant holds, the
recursive lock silently lets B see broken state. Prefer a locked public API and unlocked internal helpers.
:::

:::quiz
A FreeRTOS "mailbox" holding only the latest sensor value is typically built as:

- [ ] A counting semaphore
- [x] A queue of length 1, written with `xQueueOverwrite` and read with `xQueuePeek`
- [ ] A mutex around a global
- [ ] An event group

Overwrite replaces the single item, peek reads it without removing it, so every reader sees the latest value.
:::

:::quiz
What does this print? (`overwrite` replaces the single item; `peek` reads it without removing.)

```cpp
overwrite(1);
overwrite(2);
int seen = peek();
overwrite(3);
std::cout << seen << peek() << '\n';
```

- [ ] `13`
- [x] `23`
- [ ] `12`
- [ ] `33`

The first peek sees 2 (1 was overwritten). Then 3 replaces it.
:::

:::quiz
An event group has value `0`. The code does `bits |= 0x5; bits &= ~0x1u; bits |= 0x8;`. Printed in hex, what is
it?

- [ ] `d`
- [x] `c`
- [ ] `5`
- [ ] `e`

`0x5` (bits 0 and 2), clear bit 0 leaves `0x4`, set bit 3 gives `0xC`.
:::

:::quiz
Which can a task **not** use a FreeRTOS task notification for?

- [ ] A lightweight binary semaphore
- [ ] A counting semaphore
- [ ] Sending a 32-bit value
- [x] Letting several tasks wait on the same notification

A notification belongs to one task; only that task can wait on it. For many waiters use a semaphore, queue
or event group.
:::

:::quiz
An ISR wants to send to a queue that is full. What can it do?

- [ ] Block until there's room
- [x] Fail immediately (drop the item, or overwrite) and count the overflow
- [ ] Call `vTaskDelay` and retry
- [ ] Take a mutex and wait for the consumer

An ISR can never block. The `FromISR` send returns failure; your overflow policy and a drop counter are part of
a good answer.
:::

## Priority inversion and deadlock

:::quiz
Mars Pathfinder's resets were fixed by:

- [ ] Replacing VxWorks
- [ ] Removing the watchdog
- [x] Uploading a patch that enabled priority inheritance on the mutex involved
- [ ] Raising the priority of the meteorological task permanently

The mutex had been created with inheritance off. JPL reproduced the problem on a testbed and changed the
setting in flight.
:::

:::quiz
Under priority inheritance, when does the boosted owner drop back to its own priority?

- [ ] At the next tick
- [x] When it releases the mutex that the higher-priority task is waiting for (precisely, when no higher-priority task waits on any mutex it still holds)
- [ ] When the higher-priority task times out, never otherwise
- [ ] Never; the boost is permanent

The boost lasts only while it's needed. Kernels differ in how precisely they restore when several mutexes are
held (FreeRTOS uses a simplified rule).
:::

:::quiz
A mutex is used by tasks of priority 2, 6 and 9. Under the immediate ceiling protocol, what priority does the
priority-2 task run at while holding it?

- [ ] 2
- [ ] 6
- [x] 9
- [ ] 2, unless someone is waiting

The ceiling is the highest priority of any task that uses the mutex, applied immediately on lock.
:::

:::quiz
Which change does **not** help against unbounded priority inversion?

- [ ] Priority inheritance
- [ ] Priority ceiling
- [ ] Making the critical section a short interrupt-masked section instead of a mutex
- [x] Using a binary semaphore instead of the mutex

A binary semaphore has no owner, so the kernel can't boost anyone. It makes inversion worse, not better.
:::

:::quiz
Task A locks `spi` then `flash`. Task B locks `flash` then `spi`. What's the textbook fix?

- [ ] Give A a higher priority
- [x] Define a global order (say `spi` before `flash`) and make B follow it
- [ ] Enable priority inheritance
- [ ] Make both mutexes recursive

Circular wait is the condition to break. Priorities and inheritance don't change the acquisition order.
:::

:::quiz
Which is a deadlock even though only **one** task and one mutex are involved?

- [x] The task locks a non-recursive mutex, then calls a helper that locks it again
- [ ] The task locks and unlocks the mutex in a loop
- [ ] The task locks the mutex with a timeout
- [ ] The task deletes itself while holding nothing

A non-recursive mutex blocks the owner forever on the second lock (some kernels return an error instead).
:::

## Atomics and memory ordering

:::quiz
`volatile int x;` shared with an ISR. Which does `volatile` guarantee?

- [ ] `x++` is atomic
- [x] Each access in the source is really performed, not cached in a register or removed
- [ ] Non-volatile writes before `x = 1` are visible to the ISR first
- [ ] Ordering between cores

Volatile is for hardware registers and "don't optimize this access away". It doesn't make read-modify-write
atomic or order other memory.
:::

:::quiz
Which is **undefined behaviour** in C++?

- [x] A data race on a non-atomic `int`
- [ ] A race condition between two atomic operations
- [ ] Two threads reading the same non-atomic `int` with no writer
- [ ] A relaxed atomic increment from two threads

A data race (unsynchronized conflicting access, at least one a write, to a non-atomic object) is UB. Atomics,
even relaxed, never data-race; concurrent reads are fine.
:::

:::quiz
What does this print?

```cpp
std::atomic<int> x{0};
int a = x++;
int b = x.exchange(7);
int c = x.fetch_sub(2);
std::cout << a << b << c << x << '\n';
```

- [ ] `1175`
- [x] `0175`
- [ ] `0705`
- [ ] `0275`

`x++` returns 0 (x becomes 1), `exchange` returns 1 (x becomes 7), `fetch_sub` returns 7 (x becomes 5).
:::

:::quiz
What does this print?

```cpp
std::atomic<unsigned> c{0};
c -= 1;
std::cout << c.load() << '\n';
```

- [ ] `-1`
- [ ] `0`
- [x] `4294967295` (with a 32-bit `unsigned`)
- [ ] Undefined behaviour

Unsigned arithmetic wraps modulo 2^32, atomic or not. (Signed atomic arithmetic is also defined to wrap,
unlike plain signed overflow.)
:::

:::quiz
The default memory order of `std::atomic` operations is:

- [ ] `relaxed`
- [ ] `acquire` for loads and `release` for stores
- [x] `seq_cst`
- [ ] Implementation-defined

`x.store(1)` and `x.load()` are sequentially consistent unless you say otherwise.
:::

:::quiz
A producer writes a buffer, then sets `ready` with `memory_order_release`. The consumer must load `ready` with:

- [ ] `memory_order_relaxed`
- [x] `memory_order_acquire` (or `seq_cst`)
- [ ] `memory_order_release`
- [ ] Any order, since the store was release

Release and acquire pair up. A relaxed load gives no guarantee that the buffer writes are visible.
:::

:::quiz
Which Cortex-M cores lack `LDREX`/`STREX`?

- [ ] Cortex-M4
- [x] Cortex-M0 / M0+ (ARMv6-M)
- [ ] Cortex-M7
- [ ] Cortex-M3

ARMv6-M has no exclusive access instructions, so atomic read-modify-write needs interrupt masking (often in
library helper functions).
:::

:::quiz
In an SPSC ring buffer with free-running `uint32_t` counters, `head = 0xFFFFFFFE` and `tail = 2` (the tail
counter wrapped). How many items are in the queue?

- [ ] It's broken; tail is less than head
- [x] 4
- [ ] 2
- [ ] 0xFFFFFFFC

Unsigned subtraction wraps too: `2 - 0xFFFFFFFE = 4 (mod 2^32)`. That's why free-running unsigned counters
work across overflow, as long as the capacity divides 2^32 (a power of two) when you use `counter % N`.
:::

:::quiz
What does `compare_exchange_weak` do that `compare_exchange_strong` doesn't?

- [ ] It uses relaxed ordering
- [x] It may fail even when the value equals `expected` (spurious failure), so it belongs in a loop
- [ ] It doesn't update `expected` on failure
- [ ] It only works on `bool`

On LL/SC machines (LDREX/STREX) a lost reservation makes the store fail. In a retry loop that's harmless and
can be cheaper.
:::

:::quiz
Why does `cv.wait(lock, pred)` take a predicate?

- [ ] To make the wait time out
- [x] To re-check the condition after spurious wake-ups and to skip waiting if it's already true
- [ ] Because `notify_one` needs it
- [ ] To choose which thread wakes

The predicate overload is `while (!pred()) wait(lock);`, which handles spurious and lost wake-ups.
:::

:::quiz
A lock-free stack's CAS succeeds even though the stack changed underneath, because the top pointer went
A to B to A. This is:

- [ ] A torn read
- [ ] Priority inversion
- [x] The ABA problem
- [ ] A spurious wake-up

Fix: version-tagged pointers, hazard pointers, epoch reclamation, or don't reuse nodes concurrently.
:::

:::quiz
What does an interviewer want to hear for "how would you protect a 3-field struct shared between an ISR and a
task on a single-core MCU?"

- [ ] Make each field `volatile`
- [ ] Make each field `std::atomic`
- [x] A short critical section (mask that interrupt or all interrupts, saving and restoring the mask) around the task's multi-field read or write, or double-buffering / a sequence counter
- [ ] Use a mutex in both the ISR and the task

Per-field atomics still let the task read a mix of old and new fields. The struct must be read or written as
a unit. Mutexes are not ISR-safe.
:::
