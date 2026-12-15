---
title: Interrupts and ISRs
summary: The interrupt lifecycle on a Cortex-M (vector table, NVIC priorities, preemption, tail-chaining), the rules for writing ISRs, sharing data safely with volatile, atomics and critical sections, torn 64-bit reads, latency, reentrancy and deferring work out of the ISR.
---

"Walk me through what happens when an interrupt fires" is one of the most common embedded interview
questions. A good answer goes from the pin to the handler and back in about a minute, and then the follow-ups
start: what can't you do in an ISR, how do you share data with it, and what races can you see in this code.

## The lifecycle of an interrupt

Using a Cortex-M as the reference (most interviewers do):

1. **The peripheral raises a request.** A UART receives a byte and sets `RXNE`; with its interrupt enable
   bit set, it asserts its IRQ line.
2. **The NVIC marks the IRQ pending.** If the IRQ is enabled in the NVIC and its priority is **higher
   (numerically lower)** than the current execution priority, and it is not masked by `PRIMASK`/`BASEPRI`,
   the core takes it.
3. **Exception entry, done by hardware.** The core pushes 8 registers onto the stack (`R0`-`R3`, `R12`,
   `LR`, `PC`, `xPSR`), loads the handler address from the **vector table** and puts a special
   `EXC_RETURN` value in `LR`. That is 12 cycles on a Cortex-M3/M4 with zero-wait-state memory. Because the
   hardware saves exactly the registers the C calling convention lets a function clobber, an ISR is an
   ordinary C/C++ function: no `__attribute__((interrupt))` needed on Cortex-M.
4. **The handler runs.** It must clear the peripheral's flag, or the IRQ stays pending and fires again.
5. **Exception return.** Branching to `EXC_RETURN` makes the hardware pop the frame and resume the
   interrupted code.

**The vector table** is an array of words at the address in `VTOR` (0 or the start of flash at reset):
entry 0 is the initial stack pointer, entry 1 the reset handler, entries 2..15 the system exceptions
(NMI, HardFault, SVCall, PendSV, SysTick...), and **IRQ `n` is entry `16 + n`**, at `VTOR + 4 * (16 + n)`.

**Priorities.** On Cortex-M, **a lower number is more urgent**. Only the top bits are implemented (4 bits
on STM32, so 16 levels, stored in the high nibble). Priorities can be split into a **preemption priority**
(decides who may interrupt whom) and a **subpriority** (only breaks ties between pending IRQs). Two
interrupts with the same preemption priority never preempt each other.

**Optimizations the hardware does**, which interviewers mention to see if you've read past the basics:

- **Tail-chaining:** if another IRQ is pending when a handler returns, the core skips the unstack/restack
  and jumps straight to the next handler (6 cycles instead of 12 + 12).
- **Late arrival:** if a more urgent IRQ arrives during the stacking of a less urgent one, the core uses the
  same stack frame and runs the urgent handler first.
- **Lazy FPU stacking:** with the FPU in use, space for the FP registers is reserved but they are only saved
  if the handler actually touches the FPU.

:::quiz
On a Cortex-M, IRQ A has priority 1 and IRQ B has priority 3. B is running when A becomes pending. What
happens?

- [x] A preempts B immediately; B resumes when A returns
- [ ] A waits until B returns, because B is already running
- [ ] B is aborted and restarted after A
- [ ] It depends on the subpriority of B

Lower number means more urgent, and a strictly more urgent preemption priority preempts. Subpriority only
matters between IRQs of the same preemption priority.
:::

:::quiz
IRQ C (priority 2) is running when IRQ D, also priority 2, becomes pending. What happens?

- [ ] D preempts C because it arrived later
- [x] D stays pending and runs when C returns, typically by tail-chaining
- [ ] D is lost because the NVIC can only hold one pending IRQ per priority level
- [ ] C is preempted only if D has a lower IRQ number

Equal preemption priorities never nest. D waits; when C exits, the core tail-chains into D without restoring
and re-saving the context.
:::

:::quiz
`VTOR` is `0x08000000`. Where is the vector for IRQ number 6?

- [ ] `0x08000018`
- [x] `0x08000058`
- [ ] `0x08000060`
- [ ] `0x08000006`

The first 16 entries are the stack pointer and the system exceptions, so IRQ 6 is entry 22:
`0x08000000 + 22 * 4 = 0x08000058`.
:::

:::quiz
What do Cortex-M cores save automatically on exception entry?

- [ ] All 16 core registers
- [x] `R0`-`R3`, `R12`, `LR`, `PC` and `xPSR`
- [ ] Only `PC` and `xPSR`
- [ ] Nothing; the handler's prologue saves what it needs

These are the caller-saved registers of the AAPCS calling convention, so the compiler-generated handler
saves `R4`-`R11` itself if it uses them, exactly like any function. That's why ISRs can be plain functions.
:::

## The rules for ISRs

An ISR borrows the CPU from whatever was running, at a priority above every task. The rules all follow
from that:

| Rule | Why |
|---|---|
| Keep it short | Every cycle adds latency to lower-priority IRQs and all tasks |
| Never block (no mutex wait, no `delay`, no busy-wait on a slow event) | Nothing below it can run to release what you wait for: deadlock or a huge stall |
| No heap (`new`, `malloc`) | Not reentrant (may be interrupted while holding the heap lock), non-deterministic time |
| No `printf` / logging to a UART | Slow, often uses the heap and locks, not reentrant |
| Use only ISR-safe APIs (`xQueueSendFromISR`) | Normal RTOS calls may block or assume task context |
| Clear the interrupt source | Otherwise the IRQ fires again on return (interrupt storm) |
| Avoid floating point if you can | Extra stacking time with lazy FP context saving, and a dependency on FPU setup |

The pattern that satisfies all of them is **deferred processing** ("top half / bottom half"): the ISR does
only what must happen right now (read the data register before the next byte overwrites it, clear the flag,
timestamp the event), hands the rest to a task or the main loop through a flag, counter or queue, and
returns.

```cpp
void USART2_IRQHandler() {
    if (USART2->SR & USART_SR_RXNE) {
        std::uint8_t b = static_cast<std::uint8_t>(USART2->DR);   // reading DR clears RXNE
        if (!rx_ring.push(b)) ++rx_overflows;                     // lock-free SPSC ring, never blocks
        BaseType_t woken = pdFALSE;
        vTaskNotifyGiveFromISR(rx_task, &woken);                  // wake the parser task
        portYIELD_FROM_ISR(woken);                                // switch on exit if it's more urgent
    }
}
```

:::quiz
Which of these are acceptable inside an ISR? Select all that apply.

- [x] Pushing a byte into a lock-free single-producer ring buffer
- [ ] `std::printf("got %d\n", b);`
- [x] `xQueueSendFromISR(q, &evt, &woken);`
- [ ] `std::vector<int>::push_back` on a global vector
- [ ] `xSemaphoreTake(mutex, portMAX_DELAY);`
- [x] Storing to a `std::atomic<std::uint32_t>` that is lock-free

`printf` is slow and non-reentrant; `push_back` may allocate; taking a mutex can block. Lock-free structures
and the `FromISR` APIs are designed for interrupt context.
:::

:::quiz
An ISR clears its peripheral's flag as its very last instruction, and on a fast Cortex-M4 the handler
sometimes runs twice per event. What is the most likely explanation?

- [ ] The NVIC always runs each handler twice unless the IRQ is edge-triggered
- [x] The write to the peripheral hasn't taken effect when the handler returns, so the IRQ line is still asserted and the IRQ is re-pended
- [ ] Tail-chaining replays the last handler
- [ ] The compiler reordered the flag clear before the handler body

Peripheral writes go through bus bridges and write buffers. If the clear lands after the exception return,
the NVIC still sees the request. Clear the flag early in the handler, or read the register back (or use a
`DSB`) before returning. ARM documents this exact case.
:::

## Sharing data with an ISR

Three tools, in increasing cost:

**1. A single aligned word written by one side.** A `std::atomic<bool>` or `std::atomic<std::uint32_t>`
(lock-free on Cortex-M), or a `volatile` word in older C code. Aligned 32-bit loads and stores are single
instructions, so they can't tear.

**2. Read-modify-write on shared data.** `count++` in the ISR and `count -= handled` in main is a lost-update
race even on one core, because each is load, modify, store. Use a critical section in main, or
`std::atomic::fetch_add`/`fetch_sub` (which compile to `LDREX`/`STREX` loops on ARMv7-M).

**3. Anything bigger than a word** (a struct, a 64-bit counter on a 32-bit core, two related variables):
a critical section, a lock-free queue, or a sequence-number scheme.

A **critical section** on a single core means masking interrupts. Save and restore the previous state so
critical sections can nest:

```cpp
struct CriticalSection {            // RAII: interrupts restored even on an early return
    std::uint32_t saved = __get_PRIMASK();
    CriticalSection() { __disable_irq(); }
    ~CriticalSection() { __set_PRIMASK(saved); }   // NOT __enable_irq(): the caller may have had them off
};
```

`BASEPRI` masks only interrupts at or below a priority level, which keeps the most urgent ones (motor
control, safety) running. FreeRTOS's `taskENTER_CRITICAL` uses it that way.

### Torn reads of a 64-bit counter

A 32-bit core reads a 64-bit value with two loads. If the ISR increments the counter between them and the
low half wraps, you get a value that never existed:

```cpp run
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t ticks = 0x00000001FFFFFFFFull;          // incremented by a timer ISR
    auto lo = static_cast<std::uint32_t>(ticks);           // main reads the low word...
    ticks += 1;                                            // ...the ISR fires and increments...
    auto hi = static_cast<std::uint32_t>(ticks >> 32);     // ...main reads the high word
    std::uint64_t seen = (std::uint64_t{hi} << 32) | lo;
    std::cout << std::hex << "seen 0x" << seen << ", real values 0x1ffffffff then 0x" << ticks << '\n';
}
```

```output
seen 0x2ffffffff, real values 0x1ffffffff then 0x200000000
```

The reading is off by `2^32`, about 50 days at 1 kHz: a classic "the scheduler jumped" field bug. Fixes:

- Disable interrupts around the two reads (simple, costs a little latency).
- **Read high, low, high again** and retry if the high word changed. Lock-free, and the ISR never waits.
- `std::atomic<std::uint64_t>` is **not** lock-free on ARMv7-M (there's no 64-bit exclusive load/store), so
  the library falls back to a lock, which is unusable from an ISR. Check `is_always_lock_free`.

:::quiz
A timer ISR increments `std::uint64_t ticks`. Main reads the low word, then the high word. `ticks` is
`0x00000003FFFFFFFF` and the ISR runs once between the two reads. What does main see?

- [ ] `0x00000003FFFFFFFF`
- [ ] `0x0000000400000000`
- [x] `0x00000004FFFFFFFF`
- [ ] `0x0000000300000000`

Low word read as `0xFFFFFFFF`, then the counter becomes `0x0000000400000000`, and the high word reads 4.
:::

:::quiz
Main does `pending -= n;` and an ISR does `pending++;` on a `volatile std::uint32_t pending`. What's
wrong?

- [ ] Nothing: `volatile` makes both operations atomic on a single-core MCU
- [x] Main's read-modify-write can be interrupted between its load and store, losing the ISR's increment
- [ ] The ISR's increment can tear because the variable is 32 bits
- [ ] `volatile` forbids compound assignment

Both are load, modify, store. If the ISR runs inside main's sequence, main stores a value computed from the
old count. Use `std::atomic::fetch_sub` or a critical section in main (the ISR side is safe as long as
nothing preempts it that also writes `pending`).
:::

:::quiz
Why does the RAII critical section restore the saved `PRIMASK` instead of calling `__enable_irq()` in its
destructor?

- [ ] `__enable_irq()` is slower
- [x] If the caller already had interrupts disabled, enabling them on exit would break the caller's critical section
- [ ] `__enable_irq()` can't be called from a destructor
- [ ] Restoring PRIMASK also clears pending interrupts

Critical sections nest: a function that uses one may be called from inside another. Save and restore keeps
the outer one intact.
:::

## Latency, nesting and reentrancy

**Interrupt latency** is the time from the event to the first instruction of the handler. On a quiet
Cortex-M4 it is 12 cycles, but the **worst case** is what matters, and it adds up:

- the longest section with interrupts disabled (critical sections, other ISRs' masked regions);
- the longest handler of equal or higher priority that may be running (and those that may preempt yours);
- flash wait states, bus contention, and an RTOS that masks interrupts in its kernel.

Interviewers want you to say that **you control the worst case by keeping critical sections and ISRs short**,
and that you measure it (toggle a GPIO at handler entry and scope it against the event, or read the cycle
counter `DWT->CYCCNT`). **Jitter** is the variation in that latency.

**Nested interrupts** happen when a more urgent IRQ preempts a running handler. Each level costs a stack
frame, so the **main stack must be sized for the worst-case nesting depth** (sum of the deepest frames at each
priority level that can nest). Using fewer distinct priority levels limits nesting.

**Reentrancy:** a function is reentrant if it can be interrupted and called again (from an ISR or another
thread) before the first call finishes, and both calls still work. Functions that use **static or global
state** without protection are not: `strtok`, a `format_message()` that writes into a static buffer, a heap
allocator. A function called from both main and an ISR must be reentrant.

:::quiz
`const char* fmt(int v)` formats `v` into a `static char buf[16]` and returns `buf`. Main calls
`log(fmt(a))` and an ISR calls `fmt(b)`. What can go wrong?

- [ ] Nothing: each call gets its own copy of `buf`
- [x] The ISR can overwrite `buf` while main is still using it, so main logs the ISR's value or a mix
- [ ] The ISR can't call a function that main also calls
- [ ] The static buffer is re-initialized on every call

A static buffer is shared by all callers, so the function is not reentrant. Pass the buffer in from the
caller instead.
:::

:::quiz
An engineer measures 12 cycles of latency for a GPIO interrupt on a scope, and promises that as the
worst case. What has been missed?

- [ ] The NVIC adds a random delay to every interrupt
- [x] Critical sections and equal-or-higher-priority handlers that may be running when the event arrives
- [ ] Nothing: Cortex-M latency is deterministic
- [ ] Tail-chaining makes later interrupts slower

12 cycles is the best case. The worst case adds the longest interrupt-masked region and the handlers that can
run before yours.
:::

## Races between the ISR and the main loop

The bug interviewers show most often is a main loop that waits for a flag set by an ISR:

```cpp
volatile bool data_ready = false;
void ADC_IRQHandler() { latest = ADC1->DR; data_ready = true; }

int main() {
    for (;;) {
        if (!data_ready) __WFI();      // sleep until an interrupt
        data_ready = false;            // (1)
        process(latest);
    }
}
```

Two problems:

- **Lost wakeup:** if the interrupt fires after the `!data_ready` test but before `__WFI()` executes, the
  core goes to sleep with the data already waiting, and sleeps until some unrelated interrupt. Fix:
  disable interrupts, test the flag, then `__WFI()` with interrupts still disabled: on Cortex-M a pending
  interrupt still wakes `WFI` even with `PRIMASK` set, and the handler runs as soon as you re-enable.
- **Lost events:** a single `bool` can't count. If two conversions finish before main runs, one is dropped
  silently, and `latest` may be overwritten while `process` reads it. Use a counter or a queue when every
  event matters, and copy the data inside a critical section.

```cpp run
#include <iostream>
#include <string>

int main() {
    // Timeline: 'i' = an interrupt, 'm' = one pass of the main loop.
    const std::string timeline = "iimiiimim";
    bool flag = false;
    int counter = 0, viaFlag = 0, viaCounter = 0, interrupts = 0;
    for (char c : timeline) {
        if (c == 'i') { ++interrupts; flag = true; ++counter; }
        else {
            if (flag) { flag = false; ++viaFlag; }
            viaCounter += counter;
            counter = 0;
        }
    }
    std::cout << interrupts << " interrupts, flag saw " << viaFlag << ", counter saw " << viaCounter << '\n';
}
```

```output
6 interrupts, flag saw 3, counter saw 6
```

:::quiz
What does this print?

```cpp
#include <iostream>
int main() {
    bool flag = false;
    int handled = 0;
    const char* t = "imiimmiii";
    for (const char* p = t; *p; ++p) {
        if (*p == 'i') flag = true;
        else if (flag) { flag = false; ++handled; }
    }
    std::cout << handled << (flag ? " pending" : " idle") << '\n';
}
```

- [ ] `6 idle`
- [ ] `3 pending`
- [x] `2 pending`
- [ ] `2 idle`

The two `m`s after the first and second groups each handle one event; the second `m` of `mm` sees no flag.
The final `iii` leaves the flag set: 6 interrupts, 2 handled, one pending.
:::

:::quiz
`if (!ready) __WFI();` sometimes sleeps for seconds even though the ISR has already set `ready`. Which fix
is correct on a Cortex-M?

- [ ] Make `ready` an `std::atomic<bool>`
- [ ] Add a `__DSB()` before `__WFI()`
- [x] Disable interrupts, test `ready`, execute `__WFI()` with interrupts still disabled, then re-enable
- [ ] Replace `__WFI()` with a busy loop of 1000 iterations

The race is between the test and the sleep. `WFI` wakes on a **pending** interrupt even while `PRIMASK`
masks it, so testing with interrupts off closes the window without missing the event.
:::

:::quiz
An interviewer asks "how do you get data from an ISR to the application?". What do they want to hear?

- [ ] "Make all shared variables `volatile`"
- [x] "Do the minimum in the ISR and hand the data to a task through a lock-free queue or an ISR-safe RTOS primitive, protecting anything multi-word"
- [ ] "Call the application callback directly from the ISR so there's no delay"
- [ ] "Use a global mutex"

Deferred processing plus a safe handoff mechanism is the expected answer. Mention flags for single events,
counters when the count matters, queues when the data matters.
:::

## Interview answers

**"What happens when an interrupt occurs?"**
"The peripheral sets its flag and asserts its IRQ. The NVIC marks it pending, and if it's enabled and more
urgent than what's running, the core stacks R0-R3, R12, LR, PC and xPSR, fetches the handler from the vector
table at VTOR plus 4 times (16 plus the IRQ number), and jumps there with an EXC_RETURN code in LR. The
handler clears the source and does the minimum; on return the hardware unstacks, or tail-chains straight
into the next pending interrupt."

**"What shouldn't you do in an ISR?"**
"Anything slow or blocking: no waiting on mutexes or delays, no heap allocation, no printf, no non-reentrant
library calls, and only the FromISR RTOS APIs. Keep it short, clear the flag, capture the data, and defer
the processing to a task through a queue or a notification."

**"How do you share a 64-bit timestamp with an ISR on a 32-bit MCU?"**
"The read takes two loads, so it can tear when the low word wraps between them. Either read it inside a
short critical section that saves and restores PRIMASK, or read the high word, the low word, the high word
again and retry if it changed. I wouldn't use `std::atomic<uint64_t>` there because on ARMv7-M it isn't lock
free."

**"What's interrupt latency and how do you keep it low?"**
"Time from the event to the first handler instruction. The fixed hardware part is about 12 cycles on an M4;
the worst case is dominated by the longest interrupt-disabled region and by higher-priority handlers. So I
keep critical sections and ISRs short, use BASEPRI to leave urgent IRQs unmasked, and measure with a GPIO
toggle or the cycle counter."

:::exercise Torn 64-bit counter read {easy}
A 64-bit tick counter lives in two 32-bit registers, `HI` and `LO`. Implement the naive reader and the
"high, low, high" reader against a simulated ISR that increments the counter in the middle of the read.

**Input:** one test per line: `V K`. `V` is the counter's starting value (decimal, fits in 64 bits, and
`V + 1` does too). The reader's register accesses are numbered 1, 2, 3, ... and the ISR increments the counter
by 1 immediately **after** access number `K` (`K = 0` means it never fires). Each line starts a fresh
counter and a fresh access count, and each reader is run separately.

- **naive:** read `LO`, then `HI`.
- **safe:** repeat { read `HI`, read `LO`, read `HI` again } until both `HI` reads are equal.

**Output:** per line, `naive 0xA safe 0xB`, with uppercase hex and no leading zeros.

```cpp starter
#include <cstdint>
#include <iostream>

struct Counter {
    std::uint64_t value;
    int k, accesses = 0;
    std::uint32_t access(bool high) {
        std::uint32_t v = high ? static_cast<std::uint32_t>(value >> 32) : static_cast<std::uint32_t>(value);
        if (++accesses == k) ++value;   // the ISR fires right after this access
        return v;
    }
};

int main() {
    std::uint64_t v;
    int k;
    while (std::cin >> v >> k) {
        std::cout << std::hex << std::uppercase << "naive 0x" << v << " safe 0x" << v << std::dec << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>

struct Counter {
    std::uint64_t value;
    int k, accesses = 0;
    std::uint32_t access(bool high) {
        std::uint32_t v = high ? static_cast<std::uint32_t>(value >> 32) : static_cast<std::uint32_t>(value);
        if (++accesses == k) ++value;   // the ISR fires right after this access
        return v;
    }
};

std::uint64_t naive(Counter c) {
    std::uint32_t lo = c.access(false);
    std::uint32_t hi = c.access(true);
    return (std::uint64_t{hi} << 32) | lo;
}

std::uint64_t safe(Counter c) {
    std::uint32_t h1, lo, h2;
    do {
        h1 = c.access(true);
        lo = c.access(false);
        h2 = c.access(true);
    } while (h1 != h2);
    return (std::uint64_t{h1} << 32) | lo;
}

int main() {
    std::uint64_t v;
    int k;
    while (std::cin >> v >> k) {
        Counter c{v, k};
        std::cout << std::hex << std::uppercase << "naive 0x" << naive(c) << " safe 0x" << safe(c) << std::dec
                  << '\n';
    }
}
```

```hint
Pass the `Counter` **by value** to each reader so each one starts from the same state and its own access
count.
```

```hint
If the two `HI` reads match, no carry into the high word happened between them, so the `LO` read in the
middle belongs to that `HI`.
```

```stdin
8589934591 1
8589934591 0
8589934591 2
8589934591 3
```

```expected
naive 0x2FFFFFFFF safe 0x200000000
naive 0x1FFFFFFFF safe 0x1FFFFFFFF
naive 0x1FFFFFFFF safe 0x200000000
naive 0x1FFFFFFFF safe 0x1FFFFFFFF
```

```stdin
4294967295 1
100 1
0 5
18446744069414584319 2
```

```expected hidden
naive 0x1FFFFFFFF safe 0x100000000
naive 0x64 safe 0x65
naive 0x0 safe 0x0
naive 0xFFFFFFFEFFFFFFFF safe 0xFFFFFFFF00000000
```

```checks
must \bwhile\s*\( :: The safe reader needs a retry loop.
```
:::

:::exercise Flag, counter or queue {medium}
Compare the three ways an ISR hands events to the main loop by running them side by side on the same
timeline.

**Input:** the first line is `queue N` (`N >= 1`). Then events, one per line:

- `irq D`: an interrupt with a data value `D` (an integer).
- `main`: one pass of the main loop.

**Strategies:**

- **flag:** the ISR sets `pending = true` and `last = D`. Main, if `pending`, clears it and handles `last`.
- **counter:** the ISR does `count++` and `last = D`. Main handles `count` events (it only knows `last`) and
  resets `count` to 0.
- **queue:** a FIFO of capacity `N`. The ISR pushes `D`, or drops it if the queue is full. Main pops and
  handles everything.

**Output:** for each `main`, one line `main: flag F | counter C | queue Q` where `F` is the handled value or
`-`, `C` is the number of events counted (`0` if none), and `Q` is the handled values separated by spaces or
`-`. At the end: `irqs I flag F counter C queue Q dropped X`, where `F`, `C`, `Q` are the total numbers of
events each strategy handled and `X` the number the queue dropped.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    int n;
    std::cin >> word >> n;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "irq") {
            int d;
            std::cin >> d;
        } else {
            std::cout << "main: flag - | counter 0 | queue -\n";
        }
    }
    std::cout << "irqs 0 flag 0 counter 0 queue 0 dropped 0\n";
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <string>

int main() {
    std::string word;
    std::size_t n;
    std::cin >> word >> n;
    bool pending = false;
    int last = 0, count = 0;
    std::deque<int> q;
    long irqs = 0, totFlag = 0, totCounter = 0, totQueue = 0, dropped = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "irq") {
            int d;
            std::cin >> d;
            ++irqs;
            pending = true;
            last = d;
            ++count;
            if (q.size() < n) q.push_back(d);
            else ++dropped;
        } else if (cmd == "main") {
            std::cout << "main: flag ";
            if (pending) {
                pending = false;
                std::cout << last;
                ++totFlag;
            } else {
                std::cout << '-';
            }
            std::cout << " | counter " << count << " | queue";
            totCounter += count;
            count = 0;
            if (q.empty()) std::cout << " -";
            while (!q.empty()) {
                std::cout << ' ' << q.front();
                q.pop_front();
                ++totQueue;
            }
            std::cout << '\n';
        }
    }
    std::cout << "irqs " << irqs << " flag " << totFlag << " counter " << totCounter << " queue " << totQueue
              << " dropped " << dropped << '\n';
}
```

```hint
Keep all three strategies' state separately and update all of them on every `irq`. The flag strategy
handles at most one event per main pass, no matter how many interrupts happened.
```

```stdin
queue 2
irq 10
main
irq 11
irq 12
irq 13
main
main
irq 14
main
```

```expected
main: flag 10 | counter 1 | queue 10
main: flag 13 | counter 3 | queue 11 12
main: flag - | counter 0 | queue -
main: flag 14 | counter 1 | queue 14
irqs 5 flag 3 counter 5 queue 4 dropped 1
```

```stdin
queue 1
main
irq -5
irq 7
irq 9
main
irq 3
irq 3
main
```

```expected hidden
main: flag - | counter 0 | queue -
main: flag 9 | counter 3 | queue -5
main: flag 3 | counter 2 | queue 3
irqs 5 flag 2 counter 5 queue 2 dropped 3
```
:::

:::exercise Nested interrupt timeline {hard}
Simulate how a Cortex-M style interrupt controller schedules a set of interrupt requests on one CPU, with
preemption, nesting and tail-chaining, and report latencies.

**Input:** lines `irq NAME PRIO ARRIVAL DURATION`: the request becomes pending at time `ARRIVAL` and its
handler needs `DURATION >= 1` time units of CPU. Smaller `PRIO` is more urgent. Each line is one request
(names are unique). Times are integers.

**Rules:**

- The CPU runs the main loop when no handler is active. A pending request starts immediately if the CPU is
  in the main loop.
- A pending request **preempts** the running handler only if its `PRIO` is **strictly smaller**. The
  preempted handler is stacked and resumes later from where it stopped.
- When several requests are pending, choose the smallest `PRIO`, then the earliest `ARRIVAL`, then the
  earlier line in the input.
- When a handler ends, the CPU chooses between the best pending request and the top of the stack: the
  pending one starts (tail-chaining) only if its `PRIO` is strictly smaller than the stacked handler's (or
  the stack is empty); otherwise the stacked handler resumes.
- At one time instant, handle the end of the running handler first, then make the requests arriving at
  that instant pending, then decide what runs.

**Output:** events in time order:

- `T start NAME`, `T end NAME`,
- `T preempt NAME by OTHER` (printed just before `T start OTHER`),
- `T resume NAME`.

Then, per request in input order, `NAME latency L response R` (`L = start - ARRIVAL`,
`R = end - ARRIVAL`), and finally `max depth D`: the largest number of handlers active at once (running
plus stacked).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w, name;
    long prio, arrival, duration;
    while (std::cin >> w >> name >> prio >> arrival >> duration) {
    }
    std::cout << "max depth 0\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <limits>
#include <string>
#include <vector>

struct Req {
    std::string name;
    long prio, arrival, duration;
    long remaining = 0, start = -1, end = -1;
    bool pending = false, done = false;
};

int main() {
    std::vector<Req> reqs;
    std::string w;
    Req r;
    while (std::cin >> w >> r.name >> r.prio >> r.arrival >> r.duration) {
        r.remaining = r.duration;
        reqs.push_back(r);
    }
    const long INF = std::numeric_limits<long>::max();
    std::vector<int> stack;       // preempted handlers
    int running = -1;
    std::size_t maxDepth = 0;
    long t = 0;
    auto bestPending = [&]() {
        int best = -1;
        for (int i = 0; i < static_cast<int>(reqs.size()); ++i) {
            if (!reqs[i].pending) continue;
            if (best < 0 || reqs[i].prio < reqs[best].prio ||
                (reqs[i].prio == reqs[best].prio && reqs[i].arrival < reqs[best].arrival))
                best = i;
        }
        return best;
    };
    auto startReq = [&](int i) {
        reqs[i].pending = false;
        if (reqs[i].start < 0) reqs[i].start = t;
        std::cout << t << " start " << reqs[i].name << '\n';
        running = i;
        maxDepth = std::max(maxDepth, stack.size() + 1);
    };
    std::size_t finished = 0;
    while (finished < reqs.size()) {
        // 1. the running handler may end now
        bool justEnded = false;
        if (running >= 0 && reqs[running].remaining == 0) {
            reqs[running].end = t;
            reqs[running].done = true;
            std::cout << t << " end " << reqs[running].name << '\n';
            running = -1;
            ++finished;
            justEnded = true;
        }
        // 2. arrivals
        for (auto& q : reqs)
            if (q.arrival == t && !q.done && !q.pending && q.start < 0) q.pending = true;
        // 3. dispatch
        int b = bestPending();
        if (running >= 0) {
            if (b >= 0 && reqs[b].prio < reqs[running].prio) {
                std::cout << t << " preempt " << reqs[running].name << " by " << reqs[b].name << '\n';
                stack.push_back(running);
                startReq(b);
            }
        } else if (justEnded || b >= 0) {
            if (b >= 0 && (stack.empty() || reqs[b].prio < reqs[stack.back()].prio)) {
                startReq(b);
            } else if (!stack.empty()) {
                running = stack.back();
                stack.pop_back();
                std::cout << t << " resume " << reqs[running].name << '\n';
            }
        }
        if (finished == reqs.size()) break;
        // 4. advance to the next interesting time
        long next = INF;
        if (running >= 0) next = t + reqs[running].remaining;
        for (auto& q : reqs)
            if (q.arrival > t) next = std::min(next, q.arrival);
        if (next == INF) break;
        if (running >= 0) reqs[running].remaining -= next - t;
        t = next;
    }
    for (auto& q : reqs)
        std::cout << q.name << " latency " << q.start - q.arrival << " response " << q.end - q.arrival << '\n';
    std::cout << "max depth " << maxDepth << '\n';
}
```

```hint
Use an event-driven loop: the next interesting time is the minimum of "the running handler finishes" and
"the next arrival". At each time, apply the three steps in the order the rules give.
```

```hint
Keep preempted handlers on a stack. When a handler ends, compare the best pending request with the **top of
the stack**, not with the handler that just ended: that comparison is what decides between tail-chaining and
resuming.
```

```stdin
irq uart 3 0 10
irq timer 1 4 3
irq adc 2 5 2
irq gpio 3 6 1
```

```expected
0 start uart
4 preempt uart by timer
4 start timer
7 end timer
7 start adc
9 end adc
9 resume uart
15 end uart
15 start gpio
16 end gpio
uart latency 0 response 15
timer latency 0 response 3
adc latency 2 response 4
gpio latency 9 response 10
max depth 2
```

```stdin
irq a 2 0 5
irq b 2 1 5
irq c 2 1 1
```

```expected
0 start a
5 end a
5 start b
10 end b
10 start c
11 end c
a latency 0 response 5
b latency 4 response 9
c latency 9 response 10
max depth 1
```

```stdin
irq low 5 0 20
irq mid 3 2 10
irq high 1 3 2
irq mid2 3 4 1
irq top 0 10 1
irq late 4 40 2
```

```expected hidden
0 start low
2 preempt low by mid
2 start mid
3 preempt mid by high
3 start high
5 end high
5 resume mid
10 preempt mid by top
10 start top
11 end top
11 resume mid
15 end mid
15 start mid2
16 end mid2
16 resume low
34 end low
40 start late
42 end late
low latency 0 response 34
mid latency 0 response 13
high latency 0 response 2
mid2 latency 11 response 12
top latency 0 response 1
late latency 0 response 2
max depth 3
```
:::

Go deeper: [Interrupts and the NVIC](#/learn/rt-interrupts-and-drivers/interrupts-and-the-nvic),
[ISR rules and deferred processing](#/learn/rt-interrupts-and-drivers/isr-rules-and-deferred-processing) and
[Sharing data with ISRs](#/learn/rt-interrupts-and-drivers/sharing-data-with-isrs).
