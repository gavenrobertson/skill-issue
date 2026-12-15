---
title: "Mock: The 30-Minute Phone Screen"
summary: A timed 30-minute phone screen for an embedded C++ role - 25 rapid-fire questions across C/C++, volatile/static/const, pointers, bits, interrupts, RTOS, protocols and debugging tools, one 10-minute live-coding problem on register bit fields, and what the screener is listening for.
---

The phone screen (or video screen) is the first technical filter. It's usually 30 minutes with one
engineer working down a list of questions, sometimes followed by a short shared-editor coding problem.
Nobody expects depth here: they're checking that you know the basics cold, answer crisply and don't
bluff. A wrong answer said confidently hurts more than "I'm not sure, but I'd expect X because Y".

Run it like the real thing: a 30-minute timer, answer each question **out loud before you click**, and
don't scroll ahead.

## Timing plan

| Minutes | Segment | What to aim for |
| --- | --- | --- |
| 0-2 | Introductions | A 45-second summary: role, product, the hardware you touched, one thing you owned end to end |
| 2-17 | Rapid fire | Most screens ask 12-20 of these; drill all 25. Answer in 20-40 seconds: the fact, then one sentence of "why" |
| 17-27 | Live coding | One small function in a shared editor; say your edge cases before typing |
| 27-30 | Your questions | One about the hardware and team, one about what the next round covers |

When you practice alone, allow about a minute per question, then try again a few days later and get
the whole list under 15 minutes.

## Rapid fire: C and C++ basics

:::quiz
What does `static` mean on a function or global variable at file scope?

- [ ] It's allocated on the stack
- [x] Internal linkage: the name is visible only in that translation unit
- [ ] It can't be modified
- [ ] It's initialized on every call

At file scope `static` hides the name from other `.cpp` files (an unnamed namespace does the same in
C++). Inside a function it means something else: static storage duration, initialized once.
:::

:::quiz
Which declaration gives a pointer that cannot be pointed somewhere else, but through which the data can be changed?

- [ ] `const int* p`
- [ ] `int const* p`
- [x] `int* const p`
- [ ] `const int* const p`

Read right to left: `int* const p` is "p is a const pointer to int". `const int*` and `int const*` are the
same thing: a pointer to const int, which can be reseated but not written through.
:::

:::quiz
When do you need `volatile`? (Select all that apply.)

- [x] A memory-mapped hardware register
- [x] A flag written in an ISR and polled in a loop in `main`
- [ ] A variable shared between two threads on a multicore system, for synchronization
- [ ] Every global variable

`volatile` makes the compiler perform every access, which is what MMIO and an ISR-set flag need. For
synchronization between threads you need atomics or a mutex: `volatile` gives neither atomicity nor
memory ordering.
:::

:::quiz
An ISR does `ticks++;` on a `volatile std::uint32_t ticks;` and `main` also does `ticks -= 10;`. Is that safe?

- [ ] Yes, `volatile` makes it safe
- [x] No: both are read-modify-write sequences; the ISR can fire between main's load and store, and one update is lost
- [ ] Yes, because 32-bit accesses are atomic on a 32-bit MCU
- [ ] No, because `volatile` variables can't be modified in an ISR

A single aligned 32-bit load or store is atomic on a Cortex-M, but `-=` is load, subtract, store. Protect
main's update with a short critical section (mask the interrupt) or use `std::atomic` with an
atomic read-modify-write.
:::

:::quiz
What does this print?

```cpp
std::uint8_t a = 200, b = 100;
auto c = a + b;
std::cout << c << ' ' << sizeof(c);
```

- [ ] `44 1`
- [x] `300 4`
- [ ] `300 1`
- [ ] `44 4`

Integer promotion: both `uint8_t` operands are promoted to `int` before the addition, so `c` is an `int`
holding 300. The wrap to 44 only happens if you store the result back into a `uint8_t`.
:::

:::quiz
What does `std::cout << (-1 < 0u);` print?

- [ ] `1`
- [x] `0`
- [ ] It doesn't compile
- [ ] Undefined behavior

With an `int` and an `unsigned int`, the `int` is converted to unsigned: `-1` becomes `0xFFFFFFFF`, which is
not less than `0`. GCC warns with `-Wsign-compare`. Classic source of "loop never runs" bugs.
:::

:::quiz
`sizeof(S)` for `struct S { char a; int b; char c; };` on a typical 32-bit ARM or x86-64 ABI?

- [ ] 6
- [ ] 8
- [x] 12
- [ ] 16

`b` must be 4-byte aligned, so 3 padding bytes follow `a`; the struct's size must be a multiple of its
alignment (4), so 3 more follow `c`: 1 + 3 + 4 + 1 + 3 = 12. Ordering the members largest first gives 8.
:::

:::quiz
Inside `void f(int a[5])`, what is `sizeof(a)`?

- [ ] `5 * sizeof(int)`
- [x] `sizeof(int*)`: an array parameter is really a pointer
- [ ] 5
- [ ] It doesn't compile

Arrays decay to pointers when passed, and the `[5]` in a parameter is ignored. Pass a size, a
`std::span`, or a reference to an array (`int (&a)[5]`) instead.
:::

:::quiz
Why do embedded teams often ban `new`/`malloc` after initialization?

- [ ] The heap is slower than the stack
- [x] Fragmentation can make an allocation fail after days of uptime, and allocation time isn't bounded
- [ ] Microcontrollers don't have heaps
- [ ] `new` always throws on embedded targets

The danger is a failure that appears only after a long run with a particular allocation pattern. Static
allocation, pools of fixed-size blocks, or allocating everything once at startup avoid it.
:::

:::quiz
What is a reentrant function?

- [ ] A function that calls itself
- [x] One that can be safely interrupted and called again (from an ISR or another task) before the first call finishes
- [ ] A function marked `inline`
- [ ] A function that uses only global variables

Reentrant functions use only their parameters and locals (or protect shared state). `strtok` (hidden
static state) and most `printf` implementations are not reentrant.
:::

## Rapid fire: bits and memory

:::quiz
How do you clear bit `n` of `reg`?

- [ ] `reg &= (1u << n);`
- [x] `reg &= ~(1u << n);`
- [ ] `reg ^= (1u << n);`
- [ ] `reg |= ~(1u << n);`

AND with a mask that has every bit set except `n`. `^=` toggles, which is wrong if you don't know the
current value. Use `1u`, not `1`: `1 << 31` overflows a signed `int`.
:::

:::quiz
Which expression is true exactly when unsigned `x` is a power of two?

- [ ] `x & (x - 1)`
- [x] `x && !(x & (x - 1))`
- [ ] `!(x & (x + 1))`
- [ ] `x % 2 == 0`

`x & (x - 1)` clears the lowest set bit; it is zero only if `x` had at most one bit set. The `x &&` excludes
zero.
:::

:::quiz
What does this print?

```cpp
std::uint8_t v = 0x81;
v = static_cast<std::uint8_t>((v << 1) | (v >> 7));
std::cout << std::hex << +v;
```

- [ ] `2`
- [x] `3`
- [ ] `102`
- [ ] `81`

It's a rotate left by one: `0x81 << 1` is `0x102` (as an `int`), `0x81 >> 7` is `1`, OR gives `0x103`, and
the cast keeps the low byte `0x03`. The unary `+` prints the number instead of a character. (C++20 has
`std::rotl` in `<bit>`.)
:::

:::quiz
The 32-bit value `0x12345678` is stored at address `0x2000` on a little-endian MCU. What byte is at `0x2000`?

- [ ] `0x12`
- [x] `0x78`
- [ ] `0x56`
- [ ] It depends on the compiler

Little-endian stores the least significant byte at the lowest address. Network byte order (and many
sensor registers) is big-endian, so you assemble multi-byte fields explicitly with shifts.
:::

## Rapid fire: interrupts and RTOS

:::quiz
What increases interrupt latency? (Select all that apply.)

- [x] Long critical sections with interrupts disabled
- [x] A higher-priority ISR that is already running
- [x] Flash wait states or a cache miss when fetching the vector and handler
- [ ] Declaring the ISR's variables `volatile`

Latency is time from the event to the first instruction of the handler. Masked sections and higher
priorities block it; memory speed affects the fetch. `volatile` affects code inside the handler, not
the entry.
:::

:::quiz
A low-priority task holds a mutex; a high-priority task waits for it; a medium-priority task runs for a long time. What is this and the usual fix?

- [ ] Deadlock; fixed by a timeout
- [x] Priority inversion; fixed by priority inheritance on the mutex
- [ ] Starvation; fixed by round-robin scheduling
- [ ] A race condition; fixed by `volatile`

The medium task preempts the low task, so the high task waits on both. Priority inheritance temporarily
raises the holder to the waiter's priority. (Priority ceiling is the other standard fix.)
:::

:::quiz
Mutex versus binary semaphore: which statement is right?

- [ ] They are the same thing with different names
- [x] A mutex has an owner (only the locker may unlock) and usually priority inheritance; a semaphore is a signal anyone can give, for example from an ISR
- [ ] A semaphore can't be used from an ISR
- [ ] A mutex can be given from an ISR to wake a task

Use a mutex to protect a resource and a semaphore (or a direct task notification) to signal an event.
Taking a mutex in an ISR is not allowed in most RTOSes.
:::

:::quiz
In a preemptive priority-based RTOS, what happens when an ISR makes a higher-priority task ready?

- [ ] The task runs at the next tick
- [x] When the ISR exits, the scheduler switches straight to the higher-priority task (if the ISR requested a context switch)
- [ ] The currently running task finishes first
- [ ] The task runs only when the idle task runs

On FreeRTOS, for example, the `FromISR` API returns a "higher priority task woken" flag and the ISR ends
with `portYIELD_FROM_ISR`, so the switch happens on exit (via PendSV on Cortex-M).
:::

:::quiz
Two tasks each need mutexes A and B. What prevents deadlock most simply?

- [ ] Giving both tasks the same priority
- [x] Always acquiring the locks in the same global order (A then B) in every task
- [ ] Making the mutexes recursive
- [ ] Using `volatile` on the shared data

Deadlock needs a cycle of waits. A fixed lock order makes a cycle impossible. Timeouts help detect the
problem, but don't prevent it.
:::

## Rapid fire: protocols

:::quiz
A UART is configured 115200 8N1. Roughly how many bytes per second can it move?

- [ ] 14400
- [x] 11520
- [ ] 115200
- [ ] 12800

Each byte costs 10 bit times: start bit, 8 data bits, no parity, 1 stop bit. 115200 / 10 = 11520 bytes/s.
:::

:::quiz
Which are true of I2C compared with SPI? (Select all that apply.)

- [x] I2C uses two open-drain lines with pull-ups and addresses devices on the bus
- [x] SPI is full duplex and uses a chip select per device
- [ ] I2C is generally faster than SPI
- [ ] SPI has a built-in acknowledgement bit

I2C: fewer wires, addressing, ACK/NACK, typically 100 kHz to 1 MHz. SPI: more wires, no addressing or
ACK, but tens of MHz and full duplex.
:::

:::quiz
Two CAN nodes start transmitting at the same time with IDs `0x120` and `0x0F5`. What happens?

- [ ] Both frames collide and both nodes retry later
- [x] `0x0F5` wins arbitration (a lower ID has dominant zeros earlier) and the other node backs off and retries without corrupting anything
- [ ] `0x120` wins because it's larger
- [ ] The bus enters an error state

Dominant (0) overrides recessive (1). A node that sends recessive but reads dominant stops transmitting.
Arbitration is lossless, so the lower ID is the higher priority.
:::

## Rapid fire: debugging tools

:::quiz
A Cortex-M lands in `HardFault_Handler`. What do you look at first?

- [ ] Reflash and hope it goes away
- [x] The stacked exception frame (PC, LR) and the fault status registers (CFSR, HFSR, and MMFAR/BFAR when they're valid)
- [ ] The UART log only
- [ ] The linker map file only

The stacked PC points at (or near) the faulting instruction; CFSR says why (bus fault, usage fault such
as an unaligned access or divide by zero, MPU violation). Then use the map file to find the function.
:::

:::quiz
An I2C bus works on the bench but fails with long cables. Which tool tells you most about why?

- [ ] A logic analyzer
- [x] An oscilloscope, to see the slow rise times, ringing and noise on SDA/SCL
- [ ] A debugger breakpoint
- [ ] More `printf`s

A logic analyzer shows digital levels after thresholding, so it hides analog problems. A scope shows
the actual edges: too-weak pull-ups and cable capacitance stretch the rise time.
:::

:::quiz
How can you find out how much stack a task really uses? (Select all that apply.)

- [x] Fill the stack with a known pattern at startup and later check how much was overwritten (a high-water mark)
- [x] Static analysis of the call graph (for example GCC's `-fstack-usage` plus a call-tree tool)
- [x] An MPU guard region below the stack that faults on overflow
- [ ] Look at `sizeof` of the task function

Stack painting gives the observed worst case; static analysis gives a bound (when there's no recursion
or function pointers it can't follow); the MPU guard turns an overflow into an immediate fault instead
of silent corruption.
:::

## Live coding (10 minutes): register fields

"Write helpers to read and write a bit field inside a 32-bit register value." This is a warm-up: they
want correct masks, no undefined shifts, and you saying the edge cases out loud. Before you type, ask:
can a field be the full 32 bits? Is position 0 the least significant bit? What happens when the value
doesn't fit?

:::exercise Read and write a register bit field {medium}
Implement four functions (the harness parses the input and prints for you):

- `bool fieldOk(unsigned pos, unsigned width)`: a field is valid when `1 <= width <= 32`, `pos <= 31` and
  `pos + width <= 32`. Bit 0 is the least significant bit.
- `std::uint32_t getField(std::uint32_t reg, unsigned pos, unsigned width)`: the field's value, shifted
  down to bit 0.
- `bool valueFits(std::uint32_t value, unsigned width)`: whether `value` fits in `width` bits.
- `std::uint32_t setField(std::uint32_t reg, unsigned pos, unsigned width, std::uint32_t value)`: `reg`
  with the field replaced by `value` and every other bit unchanged.

Careful: `1u << 32` is undefined behavior, and a full-width field (`width` 32) is allowed.

**Input:** lines `get REG POS WIDTH` or `set REG POS WIDTH VALUE` (`REG` and `VALUE` in hex, `POS` and
`WIDTH` in decimal).

**Output:** for `get`, the field as `0x` plus uppercase hex without leading zeros; for `set`, the new
register as `0x` plus 8 uppercase hex digits. Invalid fields print `error: bad field`; a value that
doesn't fit prints `error: value too wide`.

```cpp starter
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

// ---- your code ----
// pos + width must fit in 32 bits; width is 1..32.
bool fieldOk(unsigned pos, unsigned width) {
    return pos + width <= 32;
}

std::uint32_t getField(std::uint32_t reg, unsigned pos, unsigned width) {
    return reg >> pos;
}

bool valueFits(std::uint32_t value, unsigned width) {
    return true;
}

std::uint32_t setField(std::uint32_t reg, unsigned pos, unsigned width, std::uint32_t value) {
    return reg | (value << pos);
}
// ---- end of your code ----

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        std::uint32_t reg = 0, value = 0;
        unsigned pos = 0, width = 0;
        std::cin >> std::hex >> reg >> std::dec >> pos >> width;
        if (cmd == "set") std::cin >> std::hex >> value >> std::dec;
        if (!fieldOk(pos, width)) {
            std::cout << "error: bad field\n";
            continue;
        }
        char buf[16];
        if (cmd == "get") {
            std::snprintf(buf, sizeof buf, "0x%X", static_cast<unsigned>(getField(reg, pos, width)));
        } else {
            if (!valueFits(value, width)) {
                std::cout << "error: value too wide\n";
                continue;
            }
            std::snprintf(buf, sizeof buf, "0x%08X", static_cast<unsigned>(setField(reg, pos, width, value)));
        }
        std::cout << buf << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

// ---- your code ----
// Mask of `width` ones starting at bit 0. width is 1..32.
std::uint32_t lowMask(unsigned width) {
    return width >= 32 ? 0xFFFFFFFFu : (1u << width) - 1u;   // 1u << 32 is undefined
}

bool fieldOk(unsigned pos, unsigned width) {
    return width >= 1 && width <= 32 && pos < 32 && pos + width <= 32;
}

std::uint32_t getField(std::uint32_t reg, unsigned pos, unsigned width) {
    return (reg >> pos) & lowMask(width);
}

bool valueFits(std::uint32_t value, unsigned width) {
    return value <= lowMask(width);
}

std::uint32_t setField(std::uint32_t reg, unsigned pos, unsigned width, std::uint32_t value) {
    const std::uint32_t mask = lowMask(width) << pos;
    return (reg & ~mask) | ((value << pos) & mask);
}
// ---- end of your code ----

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        std::uint32_t reg = 0, value = 0;
        unsigned pos = 0, width = 0;
        std::cin >> std::hex >> reg >> std::dec >> pos >> width;
        if (cmd == "set") std::cin >> std::hex >> value >> std::dec;
        if (!fieldOk(pos, width)) {
            std::cout << "error: bad field\n";
            continue;
        }
        char buf[16];
        if (cmd == "get") {
            std::snprintf(buf, sizeof buf, "0x%X", static_cast<unsigned>(getField(reg, pos, width)));
        } else {
            if (!valueFits(value, width)) {
                std::cout << "error: value too wide\n";
                continue;
            }
            std::snprintf(buf, sizeof buf, "0x%08X", static_cast<unsigned>(setField(reg, pos, width, value)));
        }
        std::cout << buf << '\n';
    }
}
```

```hint
Build the mask once: `width` ones at the bottom, shifted to `pos`. For `width == 32` the mask is
`0xFFFFFFFF`; special-case it instead of shifting by 32.
```

```hint
`setField` is `(reg & ~mask) | ((value << pos) & mask)`: clear the field, then OR in the new value.
```

```checks
must ~ :: Clear the old field with an inverted mask.
```

```stdin
get 12345678 8 8
set 12345678 8 8 AB
set 0 4 3 7
set FFFFFFFF 4 3 0
get 80000000 31 1
```

```expected
0x56
0x1234AB78
0x00000070
0xFFFFFF8F
0x1
```

```stdin
get DEADBEEF 0 32
set 12345678 0 32 CAFEF00D
set 0 28 4 F
set 0 28 4 10
get 1 0 0
get 1 31 2
set 1 32 1 1
set AAAAAAAA 1 1 0
```

```expected hidden
0xDEADBEEF
0xCAFEF00D
0xF0000000
error: value too wide
error: bad field
error: bad field
error: bad field
0xAAAAAAA8
```

```stdin
get 0000F000 12 4
set 0000F000 12 4 5
set 00000000 0 1 2
get FFFFFFFF 16 16
```

```expected hidden
0xF
0x00005000
error: value too wide
0xFFFF
```
:::

Talk through it like this while you code: "I'll make the mask with a helper so the 32-bit case is in
one place. `set` clears then ORs. I'll test a field at bit 0, one touching bit 31, the full register,
and a value one too large."

## What they're listening for

| Signal | Strong | Weak |
| --- | --- | --- |
| Accuracy | Right answer first time, with the reason in one sentence | Long hedged answers that circle the point |
| Honesty | "I haven't used that, but I'd expect..." and a sensible guess | Confident and wrong; bluffing a term |
| Precision | Says "read-modify-write", "integer promotion", "internal linkage" | "It makes it, like, safe" |
| Embedded instinct | Mentions ISRs, alignment, timing, hardware when relevant | Answers as if it's a desktop program |
| Coding | Edge cases named before typing; `1u` not `1`; tested width 32 | Off-by-one in the mask; never ran an example |
| Experience | Short concrete stories: "we hit priority inversion on a motor controller..." | Only definitions |

Screens usually pass candidates with no red flags and mostly crisp answers. Two or three "I'm not
sure" answers are fine; one confidently wrong answer on `volatile` or interrupts is often a reject.

**Follow-ups a screener may add:**

- *"When is `volatile` not enough?"* When the access must be atomic (read-modify-write, 64-bit values on
  a 32-bit core) or ordered with other memory (use atomics, critical sections or barriers).
- *"What's a memory barrier for on a Cortex-M?"* `DMB`/`DSB` make sure memory accesses complete in order,
  for example before enabling DMA on a buffer you just wrote, or after writing a register that must take
  effect before the next instruction; `ISB` flushes the pipeline after changing things like the vector
  table offset or MPU settings.
- *"How do you debounce a button?"* Sample it periodically (say every 5 ms) and accept a new state only
  after it's stable for N samples, rather than acting on every edge interrupt.
