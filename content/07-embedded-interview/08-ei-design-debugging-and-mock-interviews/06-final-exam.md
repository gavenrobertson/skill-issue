---
title: Final Exam
summary: Day 30 - the readiness check - 50 questions across the whole track - bits, integers and undefined behavior, volatile and memory layout, C++ for embedded, interrupts and drivers, protocols, ring buffers and CRCs, RTOS and concurrency, memory, reliability and power, debugging and design - with a score guide that tells you what to review before the interview.
---

This is the last day. Take the exam in one sitting, without notes, about **40 minutes** (under a minute
per question). Explain each answer to yourself out loud before you click: in the interview, the
explanation is what's graded.

**Score guide:**

- **45-50:** interview-ready. Spend the remaining time on a mock interview and on your project stories.
- **38-44:** solid. Re-read the sections you missed and redo their quizzes tomorrow.
- **Below 38:** pick the two weakest sections below and spend a day on each before the interview.

Assume a 32-bit Cortex-M target with 32-bit `int` unless a question says otherwise. Predict-the-output
snippets were checked with `g++ -std=c++20`.

## Bits

:::quiz
`unsigned v = 12; std::cout << (v & -v);` What is printed?

- [ ] `12`
- [ ] `8`
- [x] `4`
- [ ] `1`

`v & -v` isolates the lowest set bit. `12` is `0b1100`, lowest set bit `0b100` = 4.
:::

:::quiz
Which statement sets bit 5 of `reg` without changing any other bit?

- [ ] `reg = 1u << 5;`
- [x] `reg |= 1u << 5;`
- [ ] `reg &= 1u << 5;`
- [ ] `reg ^= 1u << 5;`

`=` overwrites everything, `&=` clears all other bits, `^=` toggles (clears it if already set).
:::

:::quiz
Which clears bits 4 to 7 of `reg` and keeps the others?

- [ ] `reg &= 0xF0u;`
- [x] `reg &= ~0xF0u;`
- [ ] `reg |= ~0xF0u;`
- [ ] `reg ^= 0x0Fu;`

`~0xF0u` has every bit set except 4-7. The first option keeps only bits 4-7.
:::

:::quiz
What is `(0xABCDu >> 8) & 0xF`?

- [ ] `0xA`
- [x] `0xB`
- [ ] `0xC`
- [ ] `0xAB`

Shifting right by 8 gives `0xAB`; masking with `0xF` keeps the low nibble `0xB`: that's bits [11:8].
:::

:::quiz
How many bits are set in `0xF0F0`?

- [ ] 4
- [x] 8
- [ ] 12
- [ ] 16

Each `F` nibble has 4 set bits and there are two of them.
:::

## Integers and undefined behavior

:::quiz
Which of these is undefined behavior? (Select all that apply.)

- [x] `int x = INT_MAX; x + 1;`
- [ ] `unsigned u = UINT_MAX; u + 1;`
- [x] `std::uint32_t v = 1; v << 32;`
- [ ] `std::uint8_t b = 300;`

Signed overflow and shifting by the width or more are UB. Unsigned arithmetic wraps by definition, and
converting 300 to `uint8_t` is a well-defined modular conversion (44).
:::

:::quiz
What does this print?

```cpp
std::uint32_t x = 5, y = 7;
std::cout << x - y << '\n';
```

- [ ] `-2`
- [x] `4294967294`
- [ ] `0`
- [ ] Undefined behavior

Unsigned subtraction wraps modulo 2^32. That's exactly why `now - start` works across a timer wrap.
:::

:::quiz
What does this print (C++20)?

```cpp
std::int8_t a = -128;
std::int8_t b = -a;
std::cout << +b << '\n';
```

- [ ] `128`
- [x] `-128`
- [ ] `127`
- [ ] Undefined behavior

`-a` is computed in `int` (128, no overflow). Converting 128 to `int8_t` is modular since C++20 (and
implementation-defined before, giving the same result on every common compiler): -128.
:::

:::quiz
`int i = -1; unsigned u = 0; if (i < u) ...` What happens?

- [ ] The condition is true
- [x] The condition is false: `i` converts to `4294967295`
- [ ] Undefined behavior
- [ ] Compile error

The usual arithmetic conversions turn `int` into `unsigned`. `-Wsign-compare` warns; C++20's
`std::cmp_less` compares the mathematical values.
:::

:::quiz
A timeout check must survive a 32-bit tick counter wrapping. Which is correct?

- [ ] `if (now >= deadline)`
- [x] `if (static_cast<std::int32_t>(now - deadline) >= 0)`
- [ ] `if (deadline - now < 0)` with `uint32_t` operands
- [ ] `if (now > start + timeout)`

The unsigned difference wraps correctly; interpreting it as signed tells which side of the deadline you
are, as long as intervals are under 2^31 ticks. `deadline - now < 0` on unsigned values is never true.
:::

## volatile and memory layout

:::quiz
A counter is incremented with `++count` in an ISR and in the main loop, and declared `volatile int count`.
Is it safe?

- [ ] Yes, `volatile` makes the increment atomic
- [x] No: `++` is still a load, add and store, and the ISR can run in between
- [ ] Yes on single-core MCUs
- [ ] Only if `count` is `static`

`volatile` only forces the accesses to happen. Use a critical section or an atomic read-modify-write
(`std::atomic` with `LDREX`/`STREX` on Armv7-M).
:::

:::quiz
On a 32-bit ARM target, what are `sizeof` these two structs?

```cpp
struct S { std::uint8_t a; std::uint32_t b; std::uint16_t c; };
struct T { std::uint32_t b; std::uint16_t c; std::uint8_t a; };
```

- [ ] 7 and 7
- [ ] 8 and 8
- [x] 12 and 8
- [ ] 12 and 12

`S`: `a` at 0, 3 padding, `b` at 4, `c` at 8, 2 tail padding = 12. `T`: 4 + 2 + 1 + 1 padding = 8.
Sorting members by decreasing alignment minimizes padding.
:::

:::quiz
Where do these end up on a typical Cortex-M build? `const std::uint8_t lut[256] = {...};` and
`std::uint8_t buf[256];` (both at namespace scope)

- [ ] Both in RAM
- [x] `lut` in flash (`.rodata`), `buf` in RAM (`.bss`)
- [ ] `lut` in RAM (`.data`), `buf` in flash
- [ ] Both on the stack

Constant data stays in flash; zero-initialized mutable data goes in `.bss`, cleared at startup.
:::

:::quiz
What's the correct way to get the bit pattern of a `float` as a `std::uint32_t`?

- [ ] `*reinterpret_cast<std::uint32_t*>(&f)`
- [ ] A union with a `float` and a `uint32_t` member
- [x] `std::memcpy(&u, &f, sizeof u)` or C++20 `std::bit_cast<std::uint32_t>(f)`
- [ ] `static_cast<std::uint32_t>(f)`

The pointer cast violates strict aliasing; union punning is undefined in C++ (allowed in C); `static_cast`
converts the value (3.7f becomes 3). `memcpy` and `bit_cast` copy the bits and optimize to a register move.
:::

:::quiz
A packed struct (`__attribute__((packed))`) places a `uint32_t` at offset 1. What's the risk?

- [ ] The struct gets bigger
- [x] Accesses to that member are unaligned: slower code, a fault on cores like Cortex-M0, and taking its address gives a misaligned pointer
- [ ] It can't be used with `memcpy`
- [ ] None, the compiler always handles it

The compiler generates safe byte accesses when it knows the member is packed, but a pointer to the member
loses that knowledge. For wire formats, serializing field by field is safer.
:::

## C++ for embedded

:::quiz
What does this give you on a microcontroller?

```cpp
constexpr auto table = [] {
    std::array<std::uint8_t, 256> t{};
    for (int i = 0; i < 256; ++i) t[i] = static_cast<std::uint8_t>(i * 7);
    return t;
}();
```

- [ ] A table computed at startup in RAM
- [x] A table computed by the compiler, stored as constant data (flash), with no startup cost
- [ ] A compile error: lambdas can't be `constexpr`
- [ ] A table on the stack

`constexpr` lambdas (C++17) and `std::array` let the compiler generate lookup tables (CRC, sine, gamma)
from code instead of pasted literals.
:::

:::quiz
Why is `std::function` often avoided in firmware?

- [ ] It doesn't compile with `-fno-exceptions`
- [x] It may heap-allocate for larger callables, and its type erasure adds size and an indirect call
- [ ] It's slower than a virtual function in all cases
- [ ] It's not part of C++20

Alternatives: function pointers with a `void*` context, templates, or a fixed-capacity callable with
in-place storage (such as `etl::delegate` or `inplace_function`).
:::

:::quiz
What overhead does `std::array<int, 8>` have compared to `int[8]`?

- [x] None in size or speed; it adds value semantics, `.size()` and bounds-checked `.at()`
- [ ] A heap allocation
- [ ] A size field
- [ ] Virtual function calls

It's a struct wrapping a C array. `.at()` throws on an out-of-range index, which matters when exceptions
are disabled (it typically aborts); use `operator[]` with your own checks.
:::

:::quiz
Which is a good use of RAII in firmware?

- [ ] Allocating every object with `new`
- [x] A guard object that disables interrupts in its constructor and restores the previous state in its destructor
- [ ] Throwing exceptions from ISRs
- [ ] Using `shared_ptr` for peripheral registers

A scoped critical section can't be left locked by an early `return`. It should save and restore the
previous interrupt state (`PRIMASK`) so it nests correctly.
:::

:::quiz
Templates instantiated for many types are bloating flash. Which technique helps?

- [ ] Making every function `inline`
- [x] Moving type-independent code into a non-template base class or function, leaving a thin typed wrapper
- [ ] Adding `virtual` to every member
- [ ] Turning off optimization

The "thin template" idiom: for example, a `RingBuffer<T, N>` that delegates the index arithmetic to a
non-template core working on bytes and sizes. Also check the map file for duplicate instantiations.
:::

## Interrupts and drivers

:::quiz
An ISR for a **level-triggered** interrupt returns without clearing the peripheral's flag. What happens?

- [ ] Nothing, the NVIC clears it
- [x] The interrupt fires again immediately, starving everything else
- [ ] The interrupt is disabled automatically
- [ ] The core resets

The peripheral keeps requesting service. Clear the source flag in the ISR (and on some parts, make sure
the write has reached the peripheral before returning, for example by reading the register back).
:::

:::quiz
The main loop updates a 32-bit configuration word with `cfg = (cfg & ~MASK) | value;`, and an ISR also
modifies `cfg`. What's the fix?

- [ ] Make `cfg` `volatile`
- [x] Disable interrupts (or the specific interrupt) around the read-modify-write in the main loop
- [ ] Make the ISR lower priority
- [ ] Add a delay before the write

If the ISR runs between the read and the write, its change is overwritten. `volatile` doesn't prevent
that.
:::

:::quiz
A sensor produces a new sample every 10 us continuously; you need all of them in RAM. Which mechanism?

- [ ] Polling in the main loop
- [ ] An interrupt per sample
- [x] DMA into a circular double buffer, processing each half on its interrupt
- [ ] Reading on a 1 ms timer

100 000 interrupts per second is a large CPU load and risks overruns; polling ties up the CPU. DMA moves
samples with no per-sample software involvement.
:::

:::quiz
What does the `FromISR` variant of an RTOS call (for example `xQueueSendFromISR`) do differently?

- [ ] It blocks until space is available
- [x] It never blocks, and reports whether a higher-priority task was woken so the ISR can request a context switch on exit
- [ ] It runs the receiving task inside the ISR
- [ ] It disables all interrupts until the queue is read

ISRs can't block. The "higher priority task woken" flag lets the ISR yield at its end (`portYIELD_FROM_ISR`)
so the woken task runs immediately.
:::

:::quiz
A GPIO interrupt on a button fires 15 times for one press. What's the best fix?

- [ ] Increase the interrupt priority
- [x] Debounce: sample the pin from a periodic timer and accept a change after it's stable for several milliseconds
- [ ] Add a 20 ms delay inside the ISR
- [ ] Switch to edge-triggered interrupts

The contact bounces; it's already edge-triggered. Delays in ISRs block the system. Use the interrupt
only to start sampling (or to wake up).
:::

## Protocols

:::quiz
Why does I2C need pull-up resistors?

- [ ] To limit current into the MCU
- [x] SDA and SCL are open-drain: devices only pull low, and the resistors pull the lines high
- [ ] To terminate reflections like CAN
- [ ] Only for 10-bit addressing

Open drain lets any device pull the line low without short circuits, which enables clock stretching and
arbitration. The resistor value trades rise time against current.
:::

:::quiz
A 7-bit I2C address is `0x48`. What is the first byte on the wire for a **read**?

- [ ] `0x48`
- [ ] `0x90`
- [x] `0x91`
- [ ] `0x49`

The address is shifted left one bit and the R/W bit appended: `0x48 << 1 = 0x90` for write, `0x91` for
read. Datasheets sometimes print the 8-bit form, a common source of "device not found".
:::

:::quiz
UART at 115200 baud, 8N1. Roughly how many bytes per second can it carry?

- [ ] 14 400
- [x] 11 520
- [ ] 115 200
- [ ] 12 800

Each byte takes 10 bit times (start, 8 data, stop): 115200 / 10 = 11 520 bytes/s, about 87 us per byte.
:::

:::quiz
Which is true of SPI?

- [ ] It has device addresses on the bus
- [x] It's full duplex: every clock shifts a bit out on MOSI and in on MISO; devices are selected with chip-select lines
- [ ] It needs pull-up resistors
- [ ] It acknowledges each byte

No addressing, no ACK, no flow control: the master clocks and the selected slave answers. To read, the
master must send (dummy) bytes.
:::

:::quiz
Two CAN nodes start sending at once with IDs `0x100` and `0x0FF`. Who wins?

- [ ] `0x100`
- [x] `0x0FF`
- [ ] Neither; both retry later
- [ ] The node that started first by a few nanoseconds

Dominant (0) bits override recessive (1) bits; the lower ID wins arbitration without destroying the frame.
:::

## Ring buffers and CRCs

:::quiz
An ISR is the only writer of `head` and the main loop the only writer of `tail` in a ring buffer. What
else is needed for it to be correct without disabling interrupts?

- [ ] Nothing at all
- [x] The indices must be read and written atomically (aligned words), and the data write must be visible before the index update (`std::atomic` with release/acquire, or at least a compiler barrier on a single core)
- [ ] A mutex
- [ ] A `count` variable shared by both

The single-writer property removes the read-modify-write race; ordering ensures the consumer never sees
the new `head` before the byte it covers.
:::

:::quiz
Why are CRCs preferred over a simple byte sum for detecting transmission errors?

- [ ] They're shorter
- [x] They detect every burst error up to the CRC width and catch errors a sum misses, such as swapped bytes
- [ ] They correct errors
- [ ] They're cryptographically secure

A sum can't see reordered bytes or compensating errors. A CRC of width `n` detects every burst of length
`n` or less (and all single-bit errors). It isn't a security measure: anyone can recompute it.
:::

:::quiz
Your CRC-16 doesn't match the device's, even though the polynomial is the same. What else must match?
(Select all that apply.)

- [x] The initial value
- [x] Input and output reflection (bit order)
- [x] The final XOR value
- [ ] The CPU's endianness when computing bytewise

A CRC "variant" is defined by width, polynomial, init, refin, refout and xorout (the Rocksoft model). The
check value of `"123456789"` identifies a variant. Byte-wise computation doesn't depend on host
endianness, but how the result is **transmitted** (byte order) must also match.
:::

:::quiz
A ring buffer has capacity 8 and uses `head`, `tail` and "one empty slot" to tell full from empty. How
many bytes can it hold?

- [ ] 8
- [x] 7
- [ ] 9
- [ ] 4

`head == tail` means empty, so full is `head + 1 == tail` (mod 8). Use a count or free-running indices to
use all 8.
:::

## RTOS and concurrency

:::quiz
What does a mutex have that a binary semaphore doesn't, in FreeRTOS?

- [ ] It can be given from an ISR
- [x] An owner, which enables priority inheritance (and recursive locking for recursive mutexes)
- [ ] It can be used for signaling between tasks
- [ ] It's faster

Use mutexes for mutual exclusion and semaphores (or task notifications) for signaling. Mutexes must not be
used from ISRs.
:::

:::quiz
Task 1 locks A then B; task 2 locks B then A. Occasionally both freeze. What's the standard fix?

- [ ] Raise task 1's priority
- [x] Always acquire the locks in the same global order
- [ ] Add a delay between the two locks
- [ ] Use binary semaphores instead

That's a lock-order deadlock. A global ordering makes the circular wait impossible; timeouts on lock
attempts help detect it.
:::

:::quiz
What is the classic pattern for heavy work triggered by an interrupt?

- [ ] Do all the work inside the ISR
- [x] Deferred processing: the ISR captures the minimum and notifies a task (semaphore, queue or task notification), which does the work
- [ ] Poll the interrupt flag from the idle task
- [ ] Disable interrupts while the work runs

Short ISRs keep interrupt latency low; the task runs at a priority you choose and can block and use any
API.
:::

:::quiz
Under rate-monotonic scheduling, which task gets the highest priority?

- [ ] The one with the longest execution time
- [x] The one with the shortest period
- [ ] The one created first
- [ ] The most important one by business value

Shorter period, higher priority: optimal among fixed-priority assignments when deadlines equal periods.
Criticality is handled separately (and sometimes conflicts, which is a design discussion).
:::

:::quiz
What does "tickless idle" do?

- [ ] Removes the scheduler
- [x] When all tasks are blocked, stops the periodic tick interrupt and sleeps until the next timed event, then corrects the tick count
- [ ] Runs tasks without a timer
- [ ] Increases the tick rate during idle

A 1 kHz tick wakes the CPU 1000 times per second for nothing; tickless idle is essential for
battery-powered RTOS designs.
:::

:::quiz
Two tasks share a `std::uint64_t` statistic on a Cortex-M4. One writes, one reads. Without protection,
what can the reader see?

- [ ] Always a correct value
- [x] A torn value: half from before and half from after a write, because 64-bit accesses are two 32-bit accesses
- [ ] Only stale but consistent values
- [ ] A HardFault

Protect it with a critical section or mutex, use a sequence counter, or keep the statistic at 32 bits.
:::

## Memory, reliability and power

:::quiz
Why do long-running embedded systems avoid `malloc`/`new` after initialization?

- [ ] The heap is slower than the stack
- [x] Fragmentation over time, unbounded allocation time, and failure that's hard to handle or test
- [ ] Heap memory can't be accessed by DMA
- [ ] The C++ standard forbids it

Static allocation and fixed-block pools give predictable memory use visible in the map file and
deterministic timing.
:::

:::quiz
What does a **windowed** watchdog catch that a normal one doesn't?

- [ ] Stack overflow
- [x] Kicking too early, for example code stuck in a fast loop that kicks the watchdog
- [ ] Brown-outs
- [ ] Clock failures

It resets if kicked before the window opens as well as after it closes, so a runaway loop that kicks
constantly is detected.
:::

:::quiz
NOR flash: what does erasing a sector do, and what can a write do?

- [ ] Erase sets bits to 0; writes can change 0 to 1
- [x] Erase sets every bit to 1; a write can only change 1s to 0s
- [ ] Erase and write can each flip any bit
- [ ] Erase is only needed once in the device's life

That's why updating a value in place requires erasing the whole sector, and why logs append to erased
space. Erase cycles are limited (often 10 000 to 100 000), hence wear leveling.
:::

:::quiz
A device must log to flash when the battery is nearly empty. What prevents flash corruption?

- [ ] Writing faster
- [x] Brown-out detection plus a firmware threshold: stop starting new erases or writes below a safe voltage
- [ ] Using a bigger buffer
- [ ] Disabling the watchdog

An erase or write interrupted by the supply collapsing can leave a sector in an undefined state. Use
the brown-out detector and check the voltage before long flash operations; design records to survive
interruption anyway.
:::

:::quiz
In the deepest sleep modes of most MCUs, what can typically wake the device? (Select all that apply.)

- [x] An RTC alarm
- [x] A configured wake-up pin or external interrupt
- [ ] Any UART byte at full speed with no data loss
- [ ] The SysTick timer

Deep sleep stops the main clocks, so SysTick and most peripherals stop. Many parts restart from reset on
the deepest modes, with only some backup RAM retained.
:::

## Debugging

:::quiz
After a HardFault on Cortex-M, how do you find the instruction that faulted?

- [ ] Read the `PC` register in the debugger at the fault handler
- [x] Read the stacked `PC` from the exception frame on the active stack (MSP or PSP per `EXC_RETURN`), then look it up in the map file or with `addr2line`
- [ ] Look at the last `printf`
- [ ] Single-step from reset

The live `PC` is inside the fault handler. The faulting instruction's address was pushed in the exception
frame (for imprecise bus faults it points somewhat later). `CFSR` tells you the kind of fault.
:::

:::quiz
A flag set in an ISR is never seen by the main loop in the release build only. First suspect?

- [ ] The ISR isn't enabled in release builds
- [x] The flag isn't `volatile` (or atomic), so the optimizer hoisted the read out of the loop
- [ ] The stack is too small
- [ ] The release build uses a different clock

The textbook debug-versus-release bug.
:::

:::quiz
You need to see the timing of 6 digital signals over 2 seconds and decode SPI between them. Which tool?

- [x] A logic analyzer
- [ ] A 2-channel oscilloscope
- [ ] `printf` over UART
- [ ] A multimeter

Many channels, long captures and protocol decoders are a logic analyzer's job. Use a scope when the
question is about voltage levels, edges or noise.
:::

## Design

:::quiz
In an OTA design, what makes a new image that crashes at startup recoverable?

- [ ] A CRC check before flashing
- [x] Keeping the old image in the other slot, booting the new one in a trial state, and rolling back if it doesn't confirm itself
- [ ] Erasing the old image first to make room
- [ ] A larger watchdog timeout

Validation proves integrity, not correctness. The trial-and-confirm pattern with a boot-attempt counter
makes a bad update self-healing.
:::

:::quiz
In a design round for a battery-powered product, what number should you compute early?

- [ ] The number of source files
- [x] The average current budget: usable battery capacity divided by the required lifetime
- [ ] The CPU clock frequency
- [ ] The flash size of the bootloader

The current budget decides the sleep strategy, MCU, radio, sampling rates and even the software
architecture.
:::
