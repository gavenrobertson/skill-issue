---
title: Interrupts and the NVIC
summary: What happens between a peripheral raising a line and your handler running on a Cortex-M, the vector table, priorities and priority grouping, preemption and nesting, tail-chaining and late arrival, masking with PRIMASK and BASEPRI, and how an RTOS fits on top.
---

So far your tasks have run because the scheduler chose them. An **interrupt** is the other way code gets
to run: a peripheral (a timer, a UART, a GPIO edge, a DMA controller) signals the CPU, and the CPU stops
what it is doing, runs a handler, and returns. Interrupts are how firmware reacts within microseconds
instead of whenever a polling loop gets round to it, and they are where most of the hard embedded bugs
live. This lesson builds the precise model; the rest of the module uses it.

We use the **Arm Cortex-M** family as the reference because it dominates 32-bit microcontrollers and its
interrupt controller, the **NVIC** (Nested Vectored Interrupt Controller), is the model RTOS ports are
written against. Other cores (RISC-V with CLIC/PLIC, AVR, Xtensa) differ in details, not in the ideas.

## Exceptions, IRQs and the vector table

On Cortex-M everything that diverts the CPU is an **exception**. Each has an exception number:

| Number | Exception | Priority |
| --- | --- | --- |
| 1 | Reset | -3 (fixed) |
| 2 | NMI | -2 (fixed) |
| 3 | HardFault | -1 (fixed) |
| 4-6 | MemManage, BusFault, UsageFault (not on ARMv6-M) | configurable |
| 11 | SVCall (`svc` instruction) | configurable |
| 14 | PendSV (software-requested, used for context switches) | configurable |
| 15 | SysTick (the core timer, usually the RTOS tick) | configurable |
| 16 + n | external interrupt **IRQn** from a peripheral | configurable |

The **vector table** is an array of words: entry 0 is the initial stack pointer, entry `k` is the address
of the handler for exception `k`. It sits at address 0 at reset and can be moved with the `VTOR`
register (a bootloader relocates it before jumping to the application). In a CMSIS startup file it is
just an array of function pointers placed in a dedicated section:

```cpp
// Target code (GCC, Cortex-M): the linker script puts .isr_vector at the start of flash.
extern "C" void Reset_Handler();
extern "C" void HardFault_Handler();
extern "C" void SysTick_Handler();
extern "C" void USART2_IRQHandler();
extern std::uint32_t _estack;               // defined by the linker script

using Handler = void (*)();
__attribute__((section(".isr_vector"), used))
const Handler vector_table[] = {
    reinterpret_cast<Handler>(&_estack),    // 0: initial MSP
    Reset_Handler,                           // 1
    nullptr,                                 // 2: NMI (default handler in real code)
    HardFault_Handler,                       // 3
    // ... 4..15 ...
    // 16 + USART2_IRQn:
    USART2_IRQHandler,
};
```

Because the hardware itself saves the caller-saved registers, a handler is an **ordinary C/C++ function**
with no special prologue. On entry the core pushes eight words onto the current stack (R0-R3, R12, LR,
PC, xPSR; more with an FPU context), loads a special `EXC_RETURN` value into LR, and jumps to the
handler. When the handler returns to that magic LR value, the core unstacks and resumes.

> **Note:** Arm quotes an interrupt latency of 12 cycles on Cortex-M3/M4 (16 on Cortex-M0) from the
> interrupt being asserted to the first handler instruction, assuming zero-wait-state memory. Flash wait
> states, bus contention and code that masks interrupts all add to it. The worst case is what matters.

## Enabling an interrupt

Three switches must all be on for IRQn to fire: the **peripheral** must generate the request (e.g. the
UART's `RXNEIE` bit), the **NVIC** must enable the line (`NVIC_EnableIRQ`), and the core must not mask
it (`PRIMASK`/`BASEPRI`, below). Forgetting any one of them is the classic "my handler never runs".

```cpp
// Target code with CMSIS:
USART2->CR1 |= USART_CR1_RXNEIE;      // 1. peripheral: interrupt on "receive register not empty"
NVIC_SetPriority(USART2_IRQn, 6);     // 2. priority (smaller number = more urgent)
NVIC_EnableIRQ(USART2_IRQn);          //    and enable the line in the NVIC
__enable_irq();                       // 3. clear PRIMASK (usually already clear)
```

Each IRQ line has a **pending** bit and an **active** bit in the NVIC. Raising the line sets *pending*;
when the handler starts, *pending* clears and *active* sets; when it returns, *active* clears. If the line
is raised again while the IRQ is already pending, nothing new happens: **one pending bit remembers one
event**. Two edges before the handler runs are seen as one. That is why handlers drain a FIFO in a loop
instead of reading exactly one byte.

## Priorities

Every configurable exception has an 8-bit priority field, but chips implement only the top few bits
(`__NVIC_PRIO_BITS`: 4 on most STM32 parts, 3 on many others). With 4 bits there are 16 levels, and
the value written to the register is `priority << (8 - 4)`. CMSIS's `NVIC_SetPriority` does that shift
for you; FreeRTOS's `configMAX_SYSCALL_INTERRUPT_PRIORITY` is written in the **shifted** form, which
trips up many ports.

**Lower numbers are more urgent.** Priority 0 beats priority 5.

The field can be split by `PRIGROUP` into a **group (preemption) priority** (upper bits) and a
**subpriority** (lower bits):

- Only the **group priority** decides preemption: a pending exception preempts the running one only if
  its group priority is **strictly** more urgent.
- When several pending exceptions could run, the most urgent group wins, then the most urgent
  subpriority, then the **lowest exception number**.

Most RTOS ports (FreeRTOS included) ask you to assign all bits to group priority, so that there are no
subpriorities and the model is simply "a smaller number preempts a larger one".

```cpp run
#include <cstdint>
#include <iostream>

// Split a priority (the CMSIS value, 0 .. 2^bits-1) into group and subpriority.
struct Split { unsigned group, sub; std::uint8_t reg; };

Split split(unsigned prio, unsigned bits, unsigned groupBits) {
    unsigned subBits = bits - groupBits;
    return {prio >> subBits, prio & ((1u << subBits) - 1), static_cast<std::uint8_t>(prio << (8 - bits))};
}

int main() {
    const unsigned bits = 4, groupBits = 2;     // 4 implemented bits: 2 group + 2 sub
    for (unsigned p : {0u, 5u, 6u, 15u}) {
        Split s = split(p, bits, groupBits);
        std::cout << "priority " << p << ": register 0x" << std::hex << unsigned(s.reg) << std::dec
                  << ", group " << s.group << ", sub " << s.sub << '\n';
    }
    // 5 = group 1 sub 1, 6 = group 1 sub 2: same group, so neither preempts the other.
    std::cout << "5 preempts 6? " << (split(5, bits, groupBits).group < split(6, bits, groupBits).group ? "yes" : "no") << '\n';
    std::cout << "0 preempts 6? " << (split(0, bits, groupBits).group < split(6, bits, groupBits).group ? "yes" : "no") << '\n';
}
```

```output
priority 0: register 0x0, group 0, sub 0
priority 5: register 0x50, group 1, sub 1
priority 6: register 0x60, group 1, sub 2
priority 15: register 0xf0, group 3, sub 3
5 preempts 6? no
0 preempts 6? yes
```

## Preemption, nesting, tail-chaining and late arrival

The **current execution priority** is that of the handler running (or "lower than everything" in thread
mode). An exception that becomes pending:

- **preempts** if its group priority is more urgent than the current execution priority: the core stacks
  the running handler's context and starts the new one. Handlers **nest**, as deep as there are distinct
  group priorities.
- otherwise **waits** pending until the execution priority drops below it.

When a handler returns and another exception is pending that can run, the core **tail-chains**: it skips
the pointless unstack-then-restack and jumps straight into the next handler (6 cycles on Cortex-M3/M4
instead of 12 + 12). Only when nothing more urgent than the stacked context is pending does it unstack
and **resume** the preempted handler or the thread.

**Late arrival** is the mirror image: if a more urgent exception arrives *while* the core is still stacking
for a less urgent one, the core finishes the stacking (the saved state is the same) and starts the more
urgent handler first; the other one tail-chains afterwards.

```text
priority          time ──────────────────────────────────────────►
  UART (2)                ┌──────┐
  TIM  (5)          ┌─────┘      └───┐┌────────┐        TIM preempted by UART,
  thread       ─────┘                └┘        └─────   resumed, then ADC tail-chains
  ADC  (5)                            (pending)          (same group: waits, then chains)
```

## Masking: PRIMASK, BASEPRI and critical sections

| Mechanism | Effect |
| --- | --- |
| `PRIMASK = 1` (`__disable_irq()`, `cpsid i`) | blocks every configurable exception: only NMI and HardFault get through |
| `BASEPRI = x` (not on ARMv6-M) | blocks exceptions whose priority value is `>= x`; more urgent ones still preempt |
| `FAULTMASK = 1` | also blocks HardFault-level escalation; rarely used |

FreeRTOS on Cortex-M3 and up uses **BASEPRI**: its critical sections mask only interrupts at or below
`configMAX_SYSCALL_INTERRUPT_PRIORITY`, so interrupts **more urgent** than that are never delayed by the
kernel at all. The price is a rule you must follow:

> **Warning:** An ISR that calls any FreeRTOS `...FromISR()` function must have a priority value
> numerically **greater than or equal to** `configMAX_SYSCALL_INTERRUPT_PRIORITY` (that is, equally or
> less urgent). A more urgent ISR may run during a kernel critical section, so if it touched kernel
> structures it would corrupt them. With `configASSERT` defined, the port checks this at run time.

Zephyr expresses the same idea with "zero-latency interrupts" (`IRQ_ZERO_LATENCY`), which are never masked
by the kernel and may not call kernel APIs.

## Flags, edges and spurious re-entry

Most peripheral interrupts are **level-like**: the peripheral keeps requesting while its status flag is
set. If the handler does not clear the cause (read the data register, write the clear-flag register), the
IRQ is pending again the moment the handler returns, and the CPU loops in the handler forever.

> **Pitfall:** Clearing a flag as the **last** instruction of a handler can be too late. On cores with
> write buffers the store may not reach the peripheral before the exception return, so the line still
> looks asserted and the handler runs a second time with nothing to do. Clear flags early, or read the
> register back (or use `__DSB()`) before returning.

:::quiz
With 4 priority bits all used for group priority, an ISR at priority 6 is running. Which of these
becomes pending and immediately preempts it?

- [x] An IRQ at priority 2
- [ ] An IRQ at priority 6 with a lower IRQ number
- [ ] An IRQ at priority 9
- [ ] SysTick at priority 15

Only a strictly more urgent (numerically smaller) group priority preempts. Equal priority waits, whatever
the IRQ number; the IRQ number only breaks ties among pending exceptions.
:::

:::quiz
A GPIO line produces three edges while its ISR is masked by a critical section. When the critical section
ends, how many times does the ISR run (assuming the GPIO peripheral itself does not count edges)?

- [x] Once
- [ ] Three times
- [ ] Zero times: masked interrupts are discarded
- [ ] It depends on the subpriority

The NVIC has a single pending bit per IRQ. Masking delays the interrupt but the three edges collapse into
one pending request.
:::

:::exercise Priority grouping calculator {easy}
Compute how the NVIC sees interrupt priorities for a chip that implements `B` priority bits, `G` of which
are used for group (preemption) priority.

**Input:** the first line is `bits B group G` (`1 <= B <= 8`, `0 <= G <= B`). Then lines of two kinds:

- `prio NAME P`: an interrupt named `NAME` with CMSIS priority `P`.
- `query X Y`: can interrupt `X` preempt interrupt `Y` (both previously declared with a valid priority)?

**Rules:** with `S = B - G` subpriority bits, `group = P >> S`, `sub = P & (2^S - 1)`, and the register
byte is `P << (8 - B)`. `P` is valid if `0 <= P < 2^B`. `X` preempts `Y` when `group(X) < group(Y)`.

**Output:** for `prio`: `NAME: reg 0xHH group G sub S` (register byte as exactly two lowercase hex
digits), or `NAME: invalid priority` (and the name stays undeclared). For `query`: `X preempts Y: yes` or
`no`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    unsigned bits, groupBits;
    std::cin >> word >> bits >> word >> groupBits;
    std::string kind;
    while (std::cin >> kind) {
        // handle "prio NAME P" and "query X Y"
    }
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <map>
#include <string>

int main() {
    std::string word;
    unsigned bits, groupBits;
    std::cin >> word >> bits >> word >> groupBits;
    const unsigned subBits = bits - groupBits;
    std::map<std::string, unsigned> prio;
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "prio") {
            std::string name;
            long p;
            std::cin >> name >> p;
            if (p < 0 || p >= (1L << bits)) {
                std::cout << name << ": invalid priority\n";
                continue;
            }
            unsigned up = static_cast<unsigned>(p);
            prio[name] = up;
            char reg[3];
            std::snprintf(reg, sizeof reg, "%02x", (up << (8 - bits)) & 0xFFu);
            std::cout << name << ": reg 0x" << reg << " group " << (up >> subBits) << " sub "
                      << (up & ((1u << subBits) - 1)) << '\n';
        } else if (kind == "query") {
            std::string x, y;
            std::cin >> x >> y;
            bool yes = (prio[x] >> subBits) < (prio[y] >> subBits);
            std::cout << x << " preempts " << y << ": " << (yes ? "yes" : "no") << '\n';
        }
    }
}
```

```hint
Group priority is just the top `G` bits of the `B`-bit value: shift right by the number of subpriority
bits. The subpriority is what the shift discarded: mask with `(1 << S) - 1`.
```

```hint
Print the register byte with `std::snprintf(buf, sizeof buf, "%02x", value)` or with
`std::hex << std::setw(2) << std::setfill('0')`.
```

```stdin
bits 4 group 2
prio uart 5
prio timer 6
prio adc 1
prio dma 15
query uart timer
query adc timer
query timer adc
```

```expected
uart: reg 0x50 group 1 sub 1
timer: reg 0x60 group 1 sub 2
adc: reg 0x10 group 0 sub 1
dma: reg 0xf0 group 3 sub 3
uart preempts timer: no
adc preempts timer: yes
timer preempts adc: no
```

```stdin
bits 3 group 0
prio a 0
prio b 7
prio c 8
prio d -1
query a b
```

```expected
a: reg 0x00 group 0 sub 0
b: reg 0xe0 group 0 sub 7
c: invalid priority
d: invalid priority
a preempts b: no
```

```stdin
bits 8 group 8
prio hi 0
prio lo 255
prio mid 128
query hi lo
query mid lo
query lo lo
```

```expected hidden
hi: reg 0x00 group 0 sub 0
lo: reg 0xff group 255 sub 0
mid: reg 0x80 group 128 sub 0
hi preempts lo: yes
mid preempts lo: yes
lo preempts lo: no
```
:::

:::exercise NVIC preemption simulator {hard}
Simulate a single-core NVIC with nesting, preemption, tail-chaining and pending-bit merging.

**Input:** the first line is `irqs N`, followed by `N` lines `NAME PRIORITY DURATION`. The IRQ number is
the line's index (0-based). `PRIORITY` is a group priority (smaller is more urgent; no subpriorities) and
`DURATION >= 1` is how many time units the handler runs (excluding time spent preempted). Then events
`T NAME`, meaning the IRQ is raised at time `T` (non-decreasing).

**Model:** each IRQ has a *pending* bit and can be *active* (running or preempted) at most once. Raising
an IRQ whose pending bit is already set prints `T NAME merged` and has no other effect. Raising an IRQ that
is active but not pending sets its pending bit (it will run again later). The **execution priority** is the
priority of the handler on top of the stack (thread mode is less urgent than everything).

**At each time `T`, in this order:**

1. If the running handler has completed its `DURATION` at `T`, it ends: print `T end NAME` and pop it.
2. Apply the raises at `T` in input order.
3. Pick the best pending IRQ (most urgent priority, then lowest IRQ number). If its priority is **strictly**
   more urgent than the execution priority, clear its pending bit, push it and print:
   - `T tail-chain NAME` if a handler ended at this `T` (step 1),
   - otherwise `T NAME preempts OTHER` if a handler `OTHER` is running,
   - otherwise `T start NAME`.
4. If a handler ended at `T` and nothing was dispatched in step 3, print `T resume NAME` for the handler now
   on top of the stack, or `T thread` if the stack is empty.

Only one IRQ can be dispatched per time point. Time then advances to the next raise or the next
completion, whichever comes first. After the last event, continue until the stack is empty and nothing is
pending.

**Output:** the lines above, then `done T` with the time the CPU returned to thread mode for the last
time (or `done 0` if nothing ever ran).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    int n;
    std::cin >> word >> n;
    // read the IRQ table, then the events, and simulate
    std::cout << "done 0\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Irq {
    std::string name;
    int prio;
    long duration;
    bool pending = false;
    long remaining = 0;
};

int main() {
    std::string word;
    int n;
    std::cin >> word >> n;
    std::vector<Irq> irqs(n);
    std::map<std::string, int> byName;
    for (int i = 0; i < n; ++i) {
        std::cin >> irqs[i].name >> irqs[i].prio >> irqs[i].duration;
        byName[irqs[i].name] = i;
    }
    std::vector<std::pair<long, int>> events;
    long t;
    std::string name;
    while (std::cin >> t >> name) events.push_back({t, byName[name]});

    std::vector<int> stack;            // active handlers, top = running
    std::size_t next = 0;
    long now = 0, lastThread = 0;
    auto anyPending = [&] {
        for (const Irq& q : irqs)
            if (q.pending) return true;
        return false;
    };
    while (next < events.size() || !stack.empty() || anyPending()) {
        // Advance time to the next interesting point.
        long tNext = -1;
        if (next < events.size()) tNext = events[next].first;
        if (!stack.empty()) {
            long done = now + irqs[stack.back()].remaining;
            if (tNext < 0 || done < tNext) tNext = done;
        }
        if (tNext < 0) tNext = now;    // only pending work left: dispatch now
        if (!stack.empty()) irqs[stack.back()].remaining -= tNext - now;
        now = tNext;

        bool ended = false;
        if (!stack.empty() && irqs[stack.back()].remaining == 0) {
            std::cout << now << " end " << irqs[stack.back()].name << '\n';
            stack.pop_back();
            ended = true;
        }
        while (next < events.size() && events[next].first == now) {
            Irq& q = irqs[events[next].second];
            if (q.pending) std::cout << now << ' ' << q.name << " merged\n";
            else q.pending = true;
            ++next;
        }
        int best = -1;
        for (int i = 0; i < n; ++i)
            if (irqs[i].pending && (best < 0 || irqs[i].prio < irqs[best].prio)) best = i;
        bool dispatched = false;
        if (best >= 0 && (stack.empty() || irqs[best].prio < irqs[stack.back()].prio)) {
            if (ended) std::cout << now << " tail-chain " << irqs[best].name << '\n';
            else if (!stack.empty()) std::cout << now << ' ' << irqs[best].name << " preempts " << irqs[stack.back()].name << '\n';
            else std::cout << now << " start " << irqs[best].name << '\n';
            irqs[best].pending = false;
            irqs[best].remaining = irqs[best].duration;
            stack.push_back(best);
            dispatched = true;
        }
        if (ended && !dispatched) {
            if (stack.empty()) {
                std::cout << now << " thread\n";
                lastThread = now;
            } else {
                std::cout << now << " resume " << irqs[stack.back()].name << '\n';
            }
        }
    }
    std::cout << "done " << lastThread << '\n';
}
```

```hint
Keep a stack of active handlers, each with its *remaining* run time. Only the top one's remaining time
decreases. The next time point is the earlier of the next raise and `now + remaining(top)`.
```

```hint
A pending IRQ can only become dispatchable when something changes: a raise, or a handler ending. So you
only need to make a scheduling decision at those time points, and at most one dispatch per point is
possible because you always pick the most urgent pending IRQ first.
```

```stdin
irqs 3
uart 2 3
timer 5 10
adc 5 4
0 timer
2 uart
4 adc
6 uart
7 uart
8 uart
```

```expected
0 start timer
2 uart preempts timer
5 end uart
5 resume timer
6 uart preempts timer
8 uart merged
9 end uart
9 tail-chain uart
12 end uart
12 resume timer
19 end timer
19 tail-chain adc
23 end adc
23 thread
done 23
```

```stdin
irqs 2
a 3 2
b 3 2
0 b
0 a
```

```expected
0 start a
2 end a
2 tail-chain b
4 end b
4 thread
done 4
```

```stdin
irqs 4
low 7 6
mid 4 3
high 1 2
same 4 1
0 low
1 mid
2 high
2 same
4 low
5 low
10 high
11 high
11 mid
20 same
```

```expected hidden
0 start low
1 mid preempts low
2 high preempts mid
4 end high
4 resume mid
5 low merged
6 end mid
6 tail-chain same
7 end same
7 resume low
10 high preempts low
12 end high
12 tail-chain high
14 end high
14 tail-chain mid
17 end mid
17 resume low
19 end low
19 tail-chain low
20 same preempts low
21 end same
21 resume low
26 end low
26 thread
done 26
```
:::
