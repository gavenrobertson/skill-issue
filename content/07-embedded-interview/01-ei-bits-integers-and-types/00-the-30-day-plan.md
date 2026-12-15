---
title: The 30-Day Plan
summary: How embedded C++ interviews for a mid-level role are run, what they grade, and a day-by-day schedule from today to interview day, with a diagnostic quiz to find your weak spots.
---

This track is built for one job: walking into an embedded C++ interview for a role asking for **3-4 years of
experience** and being ready for every round. Each day below is one lesson, about 90 minutes to 2 hours. Weeks
1-3 rebuild the knowledge; week 4 turns it into interview performance.

## What the interview loop usually looks like

Loops vary by company, but most mid-level embedded loops are built from these rounds:

| Round | What happens | What they grade |
|---|---|---|
| Recruiter or phone screen | Rapid questions: `volatile`, `static`, interrupts, SPI vs I2C, mutex vs semaphore | Fast, correct, confident answers |
| Live coding | Bit manipulation, a ring buffer, `memcpy`/`atoi`, a parser or state machine, sometimes a classic DSA problem | Correct code, edge cases, talking through it, testing it |
| Embedded deep dive | Interrupts, RTOS, memory, drivers, "what happens when..." | Real understanding, not memorized definitions |
| Debugging | "The board resets every few hours. What do you do?" | A methodical process and knowing your tools |
| System design | "Design a battery-powered sensor logger" | Requirements, constraints, tradeoffs, failure modes |
| Behavioral | Past projects, a hard bug, a disagreement, ownership | Evidence that you have done 3-4 years of this |

At 3-4 years they expect more than a new graduate: you should explain **why** (why no heap after init, why
`volatile` isn't enough for sharing with an ISR), name **tradeoffs**, and have **stories** from real projects.

## How to use each day

1. **10 minutes:** retry the quizzes you missed yesterday.
2. **40 minutes:** read the lesson and answer every quiz *before* reading the explanation.
3. **40 minutes:** solve the exercises without looking at the solution. Time yourself: aim for under 20 minutes
   on easy and medium problems.
4. **10 minutes:** say the "Interview answers" out loud, in your own words. Talking is a skill you can train.
5. **Optional:** one problem from the "Extra" column, for the general coding round.

Keep a notes file of every quiz you got wrong and every concept you couldn't explain. Days 7, 14 and 21 are for
clearing that list.

## The schedule

### Week 1: The language at the metal

| Day | Lesson | Extra |
|---|---|---|
| 1 | [Bit manipulation](#/learn/ei-bits-integers-and-types/bit-manipulation) | [Two pointers and windows](#/learn/iv-arrays-strings-and-hashing/two-pointers-and-windows) |
| 2 | [Integer rules and undefined behavior](#/learn/ei-bits-integers-and-types/integer-rules-and-undefined-behavior) | [Hashing patterns](#/learn/iv-arrays-strings-and-hashing/hashing-patterns) |
| 3 | [Endianness and fixed point](#/learn/ei-bits-integers-and-types/endianness-and-fixed-point) | [String manipulation](#/learn/iv-arrays-strings-and-hashing/string-manipulation) |
| 4 | [Volatile, const and static](#/learn/ei-memory-and-the-language/volatile-const-and-static) | [Linked lists in C++](#/learn/iv-linked-lists-stacks-queues/linked-lists-in-cpp) |
| 5 | [Structs, alignment and packing](#/learn/ei-memory-and-the-language/structs-alignment-and-packing) | [Fast and slow pointers](#/learn/iv-linked-lists-stacks-queues/fast-and-slow-pointers) |
| 6 | [Pointers, arrays and function pointers](#/learn/ei-memory-and-the-language/pointers-arrays-and-function-pointers), then [C++ for embedded](#/learn/ei-memory-and-the-language/cpp-for-embedded) | [Stacks](#/learn/iv-linked-lists-stacks-queues/stacks) |
| 7 | **Review:** [Rapid fire 1](#/learn/ei-bits-integers-and-types/rapid-fire), [Rapid fire 2](#/learn/ei-memory-and-the-language/rapid-fire), then the [week 1](#/learn/ei-bits-integers-and-types/challenges) and [week 2](#/learn/ei-memory-and-the-language/challenges) module challenges | Clear your notes file |

### Week 2: Hardware, drivers and data

| Day | Lesson | Extra |
|---|---|---|
| 8 | [Registers and GPIO](#/learn/ei-hardware-interrupts-and-drivers/registers-and-gpio) | [Queues and design](#/learn/iv-linked-lists-stacks-queues/queues-and-design) |
| 9 | [Interrupts and ISRs](#/learn/ei-hardware-interrupts-and-drivers/interrupts-and-isrs) | [Tree traversal patterns](#/learn/iv-trees-and-graphs/tree-traversal-patterns) |
| 10 | [Timers, ADC, PWM and debouncing](#/learn/ei-hardware-interrupts-and-drivers/timers-adc-pwm-and-debouncing), then [Driver design and testing](#/learn/ei-hardware-interrupts-and-drivers/driver-design-and-testing) | [Graph modeling and BFS](#/learn/iv-trees-and-graphs/graph-modeling-and-bfs) |
| 11 | [UART, SPI, I2C and CAN](#/learn/ei-protocols-buffers-and-data/uart-spi-i2c-can) | [Prefix sums](#/learn/iv-arrays-strings-and-hashing/prefix-sums-and-differences) |
| 12 | [Ring buffers and DMA](#/learn/ei-protocols-buffers-and-data/ring-buffers-and-dma) | [Pools, ring buffers and cache layout](#/learn/iv-systems-and-low-level-rounds/pools-ring-buffers-and-cache-layout) |
| 13 | [Framing, parsing and CRC](#/learn/ei-protocols-buffers-and-data/framing-parsing-and-crc) | [Heaps, top-k and binary search](#/learn/iv-dp-greedy-and-search-patterns/heaps-top-k-and-binary-search-on-the-answer) |
| 14 | **Review:** [Rapid fire 3](#/learn/ei-hardware-interrupts-and-drivers/rapid-fire), [Rapid fire 4](#/learn/ei-protocols-buffers-and-data/rapid-fire), then both module challenges ([drivers](#/learn/ei-hardware-interrupts-and-drivers/challenges), [protocols](#/learn/ei-protocols-buffers-and-data/challenges)) | Clear your notes file |

### Week 3: RTOS, concurrency and robustness

| Day | Lesson | Extra |
|---|---|---|
| 15 | [Tasks and scheduling](#/learn/ei-rtos-and-concurrency/tasks-and-scheduling) | [Recognizing DP](#/learn/iv-dp-greedy-and-search-patterns/recognizing-dp) |
| 16 | [Mutexes, semaphores and priority inversion](#/learn/ei-rtos-and-concurrency/mutexes-semaphores-and-priority-inversion) | [Concurrency rounds](#/learn/iv-systems-and-low-level-rounds/concurrency-rounds) |
| 17 | [Atomics and lock-free](#/learn/ei-rtos-and-concurrency/atomics-and-lock-free) | [Value semantics and move](#/learn/iv-cpp-language-questions/value-semantics-and-move) |
| 18 | [Memory without a heap](#/learn/ei-memory-reliability-and-power/memory-without-a-heap) | [Smart pointers from scratch](#/learn/iv-cpp-language-questions/smart-pointers-from-scratch) |
| 19 | [Faults, watchdogs and updates](#/learn/ei-memory-reliability-and-power/faults-watchdogs-and-updates) | [Objects, polymorphism and initialization](#/learn/iv-cpp-language-questions/objects-polymorphism-and-initialization) |
| 20 | [Power and performance](#/learn/ei-memory-reliability-and-power/power-and-performance) | [Templates, UB and the memory model](#/learn/iv-cpp-language-questions/templates-ub-and-the-memory-model) |
| 21 | **Review:** [Rapid fire 5](#/learn/ei-rtos-and-concurrency/rapid-fire), [Rapid fire 6](#/learn/ei-memory-reliability-and-power/rapid-fire), then both module challenges ([RTOS](#/learn/ei-rtos-and-concurrency/challenges), [reliability](#/learn/ei-memory-reliability-and-power/challenges)) | Clear your notes file |

### Week 4: Interview performance

| Day | Lesson | Extra |
|---|---|---|
| 22 | [Memory and string functions](#/learn/ei-classic-coding-questions/memory-and-string-functions) | Redo any missed day-1 to day-6 exercise |
| 23 | [Bit problems](#/learn/ei-classic-coding-questions/bit-problems) | [Bit manipulation](#/learn/iv-systems-and-low-level-rounds/bit-manipulation) |
| 24 | [Data structures without a heap](#/learn/ei-classic-coding-questions/data-structures-without-a-heap) | [Memory layout and classic C functions](#/learn/iv-systems-and-low-level-rounds/memory-layout-and-classic-c-functions) |
| 25 | [Parsing and state machines](#/learn/ei-classic-coding-questions/parsing-and-state-machines), then [Rapid fire 7](#/learn/ei-classic-coding-questions/rapid-fire) | [Testing out loud](#/learn/iv-the-interview-game/testing-out-loud) |
| 26 | [Debugging scenarios](#/learn/ei-design-debugging-and-mock-interviews/debugging-scenarios), then [Behavioral and experience questions](#/learn/ei-design-debugging-and-mock-interviews/behavioral-and-experience-questions) | Write your 5 STAR stories |
| 27 | [Embedded system design](#/learn/ei-design-debugging-and-mock-interviews/embedded-system-design) | [Classic coding challenges](#/learn/ei-classic-coding-questions/challenges) |
| 28 | [Mock interview 1](#/learn/ei-design-debugging-and-mock-interviews/mock-interview-1), timed at 60 minutes | Review every mistake |
| 29 | [Mock interview 2](#/learn/ei-design-debugging-and-mock-interviews/mock-interview-2), timed, then the [final challenges](#/learn/ei-design-debugging-and-mock-interviews/challenges) | Review every mistake |
| 30 | [Final exam](#/learn/ei-design-debugging-and-mock-interviews/final-exam) | Redo every quiz in your notes file, then rest |

### Mock interviews: one every few days

The [Mock Interview Gauntlet](#/learn/ei-mock-interview-gauntlet/phone-screen) module adds ten more full mock
interviews, each in the style of a different kind of employer. Doing them only in the last week is too late:
treat each one like the real thing (timer on, notes closed, talk out loud), and space them out.

| When | Mock |
|---|---|
| Day 7 | [The 30-minute phone screen](#/learn/ei-mock-interview-gauntlet/phone-screen) (redo it on day 21 and compare) |
| Day 14 | The domain mock closest to the job you're applying for: [automotive](#/learn/ei-mock-interview-gauntlet/automotive), [consumer IoT](#/learn/ei-mock-interview-gauntlet/consumer-iot-and-wearables), [medical](#/learn/ei-mock-interview-gauntlet/medical-devices), [aerospace](#/learn/ei-mock-interview-gauntlet/aerospace-and-defense), [robotics](#/learn/ei-mock-interview-gauntlet/robotics-and-motor-control), [silicon vendor](#/learn/ei-mock-interview-gauntlet/silicon-vendor-drivers-and-bsp) or [embedded Linux](#/learn/ei-mock-interview-gauntlet/embedded-linux) |
| Day 21 | A second domain mock, then the phone screen again |
| Day 25 | [The code review round](#/learn/ei-mock-interview-gauntlet/code-review-round) |
| Day 26 | [The live debugging round](#/learn/ei-mock-interview-gauntlet/debugging-round) |
| Days 28-29 | Mock interviews 1 and 2 as scheduled, plus one more domain mock if you have the energy |
| After day 30 | Every remaining mock, then the [gauntlet challenges](#/learn/ei-mock-interview-gauntlet/challenges), until the interview |

If you know the company's industry, do its domain mock twice: once early to find the gaps, once in the final
week to confirm they're closed.

If you have less than a month, keep days 1, 2, 4, 5, 9, 12, 16, 17, 18, 22-24 and 26-30. If you have the
weekends free, use them to retake the rapid-fire lessons: repetition is what makes answers come out fast under
pressure.

## Diagnostic: where are you starting?

Answer these honestly before day 1. Each one maps to a week; the ones you miss tell you where to spend extra
time.

:::quiz
(Week 1) Which expression clears bit 3 of `reg` and leaves the other bits unchanged?

- [ ] `reg &= (1u << 3);`
- [x] `reg &= ~(1u << 3);`
- [ ] `reg |= ~(1u << 3);`
- [ ] `reg ^= (1u << 3);`

`~(1u << 3)` is all ones except bit 3, so AND-ing keeps everything else and forces bit 3 to 0. `^=` toggles the
bit, which only clears it if it was already set.
:::

:::quiz
(Week 1) What does this print on a platform with 32-bit `int`?

```cpp
unsigned int a = 1;
int b = -1;
std::cout << (b < a ? "less" : "not less") << '\n';
```

- [ ] `less`
- [x] `not less`
- [ ] It does not compile.
- [ ] The behavior is undefined.

The usual arithmetic conversions turn `b` into `unsigned int`, so `-1` becomes `4294967295`, which is not less
than `1`. Compilers warn about this with `-Wsign-compare`; it is one of the most common interview traps.
:::

:::quiz
(Week 1) A variable is updated in an interrupt handler and read in the main loop. What does `volatile` on that
variable guarantee?

- [ ] Reads and writes are atomic.
- [ ] The main loop and the ISR can never race on it.
- [x] Every access in the source is performed as a real memory access; the compiler cannot cache it in a register or remove it.
- [ ] The variable is placed in a special memory section.

`volatile` only stops the compiler from optimizing accesses away. It gives no atomicity and no ordering with
other non-volatile accesses, so multi-word data or read-modify-write sequences still need a critical section or
an atomic.
:::

:::quiz
(Week 1) On a typical 64-bit host, what is `sizeof(S)`?

```cpp
struct S { char a; int b; char c; };
```

- [ ] 6
- [ ] 8
- [x] 12
- [ ] 16

`b` needs 4-byte alignment, so 3 padding bytes follow `a`; after `c`, 3 more pad the struct to a multiple of its
alignment (4). Reordering to `int b; char a; char c;` gives 8.
:::

:::quiz
(Week 2) Which statement about SPI and I2C is correct?

- [ ] I2C is full duplex; SPI is half duplex.
- [x] SPI selects devices with a chip-select line per device; I2C addresses devices on a shared two-wire bus.
- [ ] Both need pull-up resistors on every line.
- [ ] SPI devices acknowledge each byte; I2C devices do not.

I2C uses open-drain SDA and SCL with pull-ups, 7-bit (or 10-bit) addresses and an ACK bit per byte. SPI is
push-pull, full duplex, has no acknowledgment and uses a separate chip select for each device.
:::

:::quiz
(Week 2) A ring buffer has capacity 8, uses a `head` and a `tail` index, and treats `head == tail` as empty. What
is the usual way to also detect "full"?

- [ ] Full is also `head == tail`.
- [x] Keep one slot empty (full when `(head + 1) % 8 == tail`), or keep a separate count.
- [ ] Full can never happen if the reader is fast enough.
- [ ] Use a mutex.

With only two indices, empty and full look identical. The two standard fixes are to sacrifice one slot or to
track a count (or free-running indices that are masked on use).
:::

:::quiz
(Week 3) Task L (low priority) holds a mutex that task H (high priority) needs. Task M (medium priority) becomes
ready and runs for a long time. H misses its deadline. What is this called, and what is the standard fix?

- [ ] Deadlock; acquire locks in a fixed order.
- [ ] Starvation; use round-robin scheduling.
- [x] Unbounded priority inversion; priority inheritance (or a priority ceiling) on the mutex.
- [ ] A race condition; make the mutex `volatile`.

While L holds the mutex, M preempts it, so H waits on M indirectly. Priority inheritance temporarily raises L to
H's priority so M can't preempt it. This is the bug that reset the Mars Pathfinder lander.
:::

:::quiz
(Week 3) Why do many embedded coding standards forbid `malloc` and `new` after initialization?

- [ ] They are not available in C++ on microcontrollers.
- [x] Allocation time and failure are hard to bound, and fragmentation can make a long-running device fail after days or weeks.
- [ ] Heap memory is slower to read than stack memory.
- [ ] They use too much flash.

The problem is predictability: a general-purpose allocator can take a variable amount of time and can fail with
free memory available because it is fragmented. Static allocation and fixed-block pools make the worst case
known.
:::

:::quiz
(Week 4) In a live coding round you are asked to implement `memcpy`. What should you do *first*?

- [ ] Start typing the fastest word-at-a-time version.
- [x] Ask about the constraints: can the regions overlap, what should happen with `n == 0` or null pointers, does it need to be fast or just correct.
- [ ] Say that `std::copy` is better and refuse.
- [ ] Write the tests.

Interviewers grade the conversation as much as the code. Clarifying overlap (which is `memmove`'s job), edge
cases and goals shows experience, and it gives you a correct spec before you write a line.
:::

:::quiz
(Week 4) A device works with a debug build (`-O0`) but hangs with `-O2`. Which cause is the most likely first
suspect?

- [ ] The compiler has a bug.
- [x] A variable shared with an ISR or hardware is missing `volatile` (or proper atomics), so the optimizer hoisted the read out of a loop.
- [ ] The flash is too small.
- [ ] `-O2` disables interrupts.

At higher optimization the compiler may keep a value in a register and never re-read it. Other common causes are
uninitialized variables and timing changes that expose a race, but a missing `volatile` on a polled flag is the
classic answer.
:::

Missed the week 1 questions? Spend the extra time from the "Extra" column there instead. Missed week 3? Read
the RTOS track's [priority inversion](#/learn/rt-synchronization-and-ipc/priority-inversion) lesson before day 16.
