---
title: "Mock: The Code Review Round"
summary: A 60-minute code review interview - five realistic snippets (a UART ISR, an SPI DMA call, timeout math, RTOS tasks sharing a bus, a register driver) with 28 find-the-bug, pick-the-fix and rate-the-severity questions, a buggy ISR ring buffer to fix until the tests pass, and a scorecard on giving review feedback that is specific, ranked and kind.
---

More and more embedded teams replace one coding round with a **code review round**: you get a printout
or a shared screen with code "from a colleague's pull request" and 30-45 minutes to review it. It tests
what a mid-level engineer does every day, and it's hard to fake: the bugs are the ones that only show up
on hardware, under load, or after 49 days.

How to run this mock: read each snippet for **3-4 minutes** and write down every issue you see, with a
severity, *before* you open the questions. Then answer the questions and compare. Score yourself on how
many of the issues you found unprompted.

## Timing plan

| Minutes | Segment | What to aim for |
| --- | --- | --- |
| 0-3 | Introductions | Mention how reviews work on your current team |
| 3-38 | Five snippets, about 7 minutes each | Find, rank, and explain each issue; propose a fix |
| 38-55 | Fix the ring buffer | Make the failing tests pass; explain each change |
| 55-60 | Summary and questions | Give the "review summary" you'd post on the PR |

A good review comment names the line, the failure scenario, the severity and a fix: "Line 14:
`lineReady` isn't `volatile` or atomic, so at `-O2` the wait loop can be compiled into an infinite loop.
Blocking: make it `std::atomic<bool>`." The questions below follow that shape.

## Snippet 1: UART receive path

The ISR fills a buffer; the main loop processes a line when one is complete.

```cpp
static std::uint8_t rxBuf[64];
static std::uint8_t rxHead = 0;        // written by the ISR
static std::uint8_t rxTail = 0;        // written by the main loop
static bool lineReady = false;         // set by the ISR on '\n'
static std::uint32_t rxErrors = 0;

extern "C" void USART2_IRQHandler() {
    std::uint32_t sr = USART2->SR;
    if (sr & USART_SR_ORE) {
        rxErrors++;                                    // (A)
    }
    if (sr & USART_SR_RXNE) {
        std::uint8_t c = USART2->DR;
        rxBuf[rxHead] = c;
        rxHead = (rxHead + 1) % 64;                    // (B)
        if (c == '\n') lineReady = true;
        printf("rx %c\n", c);                          // (C)
    }
}

int main() {
    uartInit();
    for (;;) {
        while (!lineReady) { }                         // (D)
        lineReady = false;
        processLine();
        if (rxErrors > 0) {
            log("overruns: %u", rxErrors);
            rxErrors = 0;                              // (E)
        }
    }
}
```

:::quiz
What's the most serious bug at line (D)?

- [ ] The loop wastes power; it should use `__WFI()`
- [x] `lineReady` is neither `volatile` nor atomic, so the compiler may read it once and turn the loop into an infinite loop
- [ ] `lineReady` should be an `int`
- [ ] The loop should have a timeout

Without `volatile` or `std::atomic`, the compiler may assume nothing inside the empty loop changes the
flag. It typically works at `-O0` and hangs at `-O2`. Power (`__WFI`) is a valid secondary comment.
:::

:::quiz
Which fix for (D) is correct and portable C++?

- [ ] `static volatile bool lineReady` and nothing else, on every architecture
- [x] `static std::atomic<bool> lineReady{false};` (lock-free for `bool` on Cortex-M), with the producer storing after the data is written
- [ ] Add `asm("nop")` inside the loop
- [ ] Make `processLine` an `inline` function

On a single-core Cortex-M, `volatile` works in practice, but `std::atomic` also gives the ordering
guarantee that the buffer writes happen before the flag is seen. Mentioning both, and why, is the
strong answer.
:::

:::quiz
Why is the `printf` at (C) a problem? (Select all that apply.)

- [x] It can take far longer than one character time at the baud rate, causing the very overruns the code counts
- [x] Many `printf` implementations aren't reentrant and may lock or allocate, which is unsafe in an ISR
- [ ] `printf` cannot print characters
- [ ] It changes the value of `c`

At 115200 baud a character arrives every ~87 us. A formatted print over a UART takes much longer, and it
may wait on the very same UART. Move logging out of the ISR.
:::

:::quiz
Line (B) wraps the index, but what's missing?

- [ ] Nothing, `% 64` is correct
- [x] A full check: when the main loop is slow, the ISR overwrites unread data and the reader sees a corrupted line
- [ ] The modulo should be `% 63`
- [ ] `rxHead` must be 32 bits

When `(rxHead + 1) % 64 == rxTail`, the buffer is full. The ISR should drop the byte and count it, so
the problem is visible instead of silently corrupting data.
:::

:::quiz
At (E), the main loop reads `rxErrors`, logs it and sets it to 0. What can happen?

- [ ] Nothing, it's a single variable
- [x] The ISR increments the counter between the read and the zeroing, and that increment is lost
- [ ] The counter overflows
- [ ] The log prints garbage

A read-then-reset of a variable shared with an ISR is a lost-update race. Fixes: disable the interrupt
briefly around the read-and-clear, use `exchange(0)` on a `std::atomic<std::uint32_t>`, or have the
reader keep its own "last seen" copy and compute the difference.
:::

:::quiz
How severe is the race at (E) compared with (D)?

- [ ] Both are equally severe
- [x] (D) is blocking (the product can hang); (E) is minor (a diagnostic counter can undercount) but should still be fixed
- [ ] (E) is more severe because it's a race
- [ ] Neither matters on a single core

Ranking matters in a review. Spending ten minutes on the counter while missing the hang is a weak
signal; mentioning the counter as "minor, worth fixing" after the hang is a strong one.
:::

## Snippet 2: configuring a sensor over SPI with DMA

```cpp
bool sensorWriteConfig(std::uint8_t reg, std::uint8_t value) {
    std::uint8_t frame[2] = {static_cast<std::uint8_t>(reg | 0x80), value};
    spiDmaStart(frame, sizeof frame);       // returns at once; the DMA runs in the background
    return true;
}

void spiDmaStart(const std::uint8_t* buf, std::size_t len) {
    DMA1_Stream4->M0AR = reinterpret_cast<std::uint32_t>(buf);
    DMA1_Stream4->NDTR = len;
    DMA1_Stream4->CR |= DMA_SxCR_EN;
}
```

:::quiz
What's the critical bug?

- [ ] `reg | 0x80` should be `reg & 0x7F`
- [x] `frame` lives on the stack and the function returns while the DMA is still reading it; the DMA then sends whatever later overwrites that stack memory
- [ ] `sizeof frame` is 8 on a 32-bit system
- [ ] DMA can't send 2 bytes

A buffer handed to an asynchronous DMA must outlive the transfer: a static or member buffer, or wait
for completion before returning. This bug often "works" in testing because nothing overwrites the stack
quickly, and fails intermittently in the field.
:::

:::quiz
`sensorWriteConfig` always returns `true`. What's the review comment?

- [x] It reports success before the transfer has happened and ignores whether the DMA was already busy; return a status, and either wait for completion or document that completion is signaled by a callback
- [ ] It should return `false` instead
- [ ] It should throw an exception
- [ ] Return values don't matter in firmware

A function that can't fail shouldn't return `bool`; one that can fail must report it. Here a previous
transfer may still be running, in which case writing `M0AR` and `NDTR` is either ignored by the hardware
or corrupts the transfer in progress.
:::

:::quiz
On a Cortex-M7 with the D-cache enabled, what else does this transmit path need before enabling the DMA?

- [ ] Invalidate the cache lines of `frame`
- [x] Clean (write back) the cache lines covering the buffer, so the DMA reads the data the CPU wrote, not stale RAM; or use a non-cacheable buffer
- [ ] Nothing: DMA reads through the cache
- [ ] Disable the cache globally

Transmit: clean before starting. Receive: invalidate after completion. On cores without a data cache
(Cortex-M0/M3/M4) this isn't needed, but the review should ask which core the code targets.
:::

:::quiz
Which rewrite is correct for a single outstanding transfer at a time?

- [ ] Make `frame` `const`
- [x] Use a `static` (or driver-owned) buffer, return `BUSY` if the stream is still enabled, copy the bytes in, then start the DMA
- [ ] Add `volatile` to `frame`
- [ ] Call `spiDmaStart` twice to make sure

`volatile` doesn't extend a lifetime. A driver-owned buffer plus a busy check removes both the dangling
pointer and the overlapping-transfer bug.
:::

## Snippet 3: timeouts and time conversion

```cpp
volatile std::uint32_t g_ms = 0;           // incremented by SysTick at 1 kHz

bool waitForReady(std::uint32_t timeoutMs) {
    std::uint32_t deadline = g_ms + timeoutMs;
    while (!(SENSOR->STATUS & READY)) {
        if (g_ms > deadline) return false;                 // (F)
    }
    return true;
}

std::uint32_t cyclesToUs(std::uint32_t cycles) {
    return cycles * 1000000u / SystemCoreClock;            // (G) SystemCoreClock = 168000000
}
```

:::quiz
What goes wrong at (F)?

- [ ] Nothing: unsigned arithmetic can't overflow
- [x] When `g_ms + timeoutMs` wraps past 2^32 (after about 49.7 days of uptime), `deadline` is small and `g_ms > deadline` is true at once, so the wait fails immediately
- [ ] `g_ms` should be signed
- [ ] The loop can't see `g_ms` change

Unsigned overflow is well-defined (it wraps), which is exactly why the comparison breaks. The wrap-safe
idiom compares elapsed time: `std::uint32_t start = g_ms; ... if (g_ms - start >= timeoutMs)`.
:::

:::quiz
Which condition is wrap-safe?

- [ ] `if (g_ms >= start + timeoutMs)`
- [x] `if (static_cast<std::uint32_t>(g_ms - start) >= timeoutMs)`
- [ ] `if (static_cast<std::int32_t>(g_ms) > static_cast<std::int32_t>(deadline))`
- [ ] `if (g_ms / 1000 > deadline / 1000)`

The difference of two `uint32_t` values is the elapsed time modulo 2^32, which is correct as long as the
real elapsed time is under 2^32 ms.
:::

:::quiz
At (G), above how many cycles does `cycles * 1000000u` overflow 32 bits?

- [ ] Above 1 000 000
- [x] Above 4294 (about 25.6 us at 168 MHz)
- [ ] Above 168 000 000
- [ ] It never overflows because the result is divided

4 294 967 295 / 1 000 000 ≈ 4294. The multiplication happens first, in 32 bits. Fix:
`static_cast<std::uint64_t>(cycles) * 1000000u / SystemCoreClock`, or divide first with
`cycles / (SystemCoreClock / 1000000u)` (exact here because 168 MHz is a whole number of MHz).
:::

:::quiz
`waitForReady` busy-waits on `SENSOR->STATUS`. What's a reasonable secondary review comment?

- [x] In an RTOS task, a busy-wait burns CPU that lower-priority tasks need; poll with a short sleep or use the sensor's data-ready interrupt
- [ ] Busy-waiting is never acceptable
- [ ] The status register should be read only once
- [ ] Busy-waiting is faster, so it's always preferred

In bare-metal init code a bounded busy-wait is fine. Calibrate the comment to the context, and mark it
as a suggestion rather than a blocker.
:::

## Snippet 4: RTOS tasks sharing an I2C bus

```cpp
SemaphoreHandle_t i2cLock;   // xSemaphoreCreateBinary(), given once at startup

void telemetryTask(void*) {               // priority 1
    for (;;) {
        xSemaphoreTake(i2cLock, portMAX_DELAY);
        readAllSensors();                 // about 8 ms of I2C traffic
        xSemaphoreGive(i2cLock);
        vTaskDelay(pdMS_TO_TICKS(100));
    }
}

void motorTask(void*) {                   // priority 5, must run every 2 ms
    for (;;) {
        xSemaphoreTake(i2cLock, portMAX_DELAY);
        readCurrentSensor();              // about 100 us
        xSemaphoreGive(i2cLock);
        updateMotor();
        vTaskDelay(pdMS_TO_TICKS(2));     // (H)
    }
}

void wifiTask(void*);                     // priority 3, sometimes busy for 20 ms

extern "C" void EXTI0_IRQHandler() {
    xSemaphoreTake(i2cLock, 0);           // (I)
    readButtonExpander();                 // I2C transfer
    xSemaphoreGive(i2cLock);
}
```

:::quiz
The motor task occasionally misses its deadline by more than 20 ms. What's the mechanism?

- [ ] The tick rate is too low
- [x] Priority inversion: telemetry (1) holds the lock, motor (5) waits for it, and wifi (3) preempts telemetry for up to 20 ms; a binary semaphore has no priority inheritance
- [ ] The motor task's stack is too small
- [ ] `vTaskDelay` is broken

This is the textbook unbounded priority inversion. With a mutex (`xSemaphoreCreateMutex()` in FreeRTOS),
telemetry would inherit priority 5 while holding the lock and wifi couldn't preempt it.
:::

:::quiz
Even with a proper mutex, what's still wrong for the motor task?

- [ ] Nothing, priority inheritance fixes everything
- [x] Telemetry holds the bus for about 8 ms per cycle, so the motor task can still be blocked for up to 8 ms, longer than its 2 ms period
- [ ] The mutex should be recursive
- [ ] The motor task's priority should be lower

Priority inheritance bounds the blocking time to the longest critical section, but 8 ms is still too
long. Fixes: shorter critical sections (lock per sensor read), a separate bus for the current sensor, or
a bus-manager task that serves requests with priorities.
:::

:::quiz
What's wrong at (I)? (Select all that apply.)

- [x] The ISR calls the task-level API; ISRs must use the `FromISR` variants (and a mutex can't be used from an ISR at all)
- [x] It ignores the return value: with timeout 0 the take can fail, and the ISR then uses the bus anyway and gives a lock it doesn't hold
- [x] It performs a slow I2C transfer inside an ISR; it should defer the work to a task (for example with a task notification)
- [ ] It should use `portMAX_DELAY` instead of 0

Blocking in an ISR is never an option. The usual pattern: the ISR notifies a task, and the task takes
the mutex and reads the expander.
:::

:::quiz
At (H), why does `vTaskDelay(pdMS_TO_TICKS(2))` give an inaccurate 2 ms period?

- [ ] `pdMS_TO_TICKS` rounds up
- [x] The delay is relative to when the call is made, so the loop body's execution time (and any blocking) is added to every period, causing drift; `vTaskDelayUntil` / `xTaskDelayUntil` keeps a fixed period
- [ ] Delays shorter than 10 ms are ignored
- [ ] The motor task should never delay

Also check the tick rate: with a 1 kHz tick, a 2 tick delay means between 1 and 2 ms depending on where
in the tick the call happens.
:::

:::quiz
How would you rank the issues in snippet 4 for the PR summary?

- [ ] All issues are equal: list them in line order
- [x] Blocking: the ISR misuse at (I) and the inversion (binary semaphore); major: the 8 ms critical section vs a 2 ms deadline; minor: relative delay drift
- [ ] Minor: everything, since it usually works
- [ ] Only the ISR issue matters

Ranked, specific feedback lets the author fix the dangerous things first. "Usually works" is how
priority inversion bugs reach the field.
:::

## Snippet 5: a register-level driver

```cpp
// ADC1->CR: bits [6:4] SAMPLE_TIME (3 bits), bit 1 CONT, bit 0 START
void adcSetSampleTime(std::uint32_t st) {
    ADC1->CR = (ADC1->CR & ~(0x3u << 4)) | (st << 4);         // (J)
}

// called from the main loop AND from the TIM2 interrupt
void ledOn(int n)  { GPIOB->ODR |= (1u << n); }               // (K)
void ledOff(int n) { GPIOB->ODR &= ~(1u << n); }

extern "C" void TIM2_IRQHandler() {
    doPeriodicWork();
    TIM2->SR = ~TIM_SR_UIF;                                   // (L) last line of the ISR
}

std::uint16_t adcRead() {
    ADC1->CR |= ADC_CR_START;
    while (!(ADC1->SR & ADC_SR_EOC)) { }                      // (M)
    return static_cast<std::uint16_t>(ADC1->DR);
}
```

:::quiz
What's wrong at (J)?

- [ ] Nothing
- [x] The mask `0x3` covers only 2 of the 3 field bits, so bit 6 is never cleared; and `st` isn't masked, so a bad value spills into other bits
- [ ] It should use `ADC1->CR |= st << 4`
- [ ] The shift should be 3

Correct: `(ADC1->CR & ~(0x7u << 4)) | ((st & 0x7u) << 4)`. Named constants (`SAMPLE_TIME_Pos`,
`SAMPLE_TIME_Msk`) generated from the register description prevent this whole class of bug.
:::

:::quiz
`ledOn`/`ledOff` are called from both the main loop and the TIM2 ISR. What's the bug at (K)?

- [ ] `ODR` is read-only
- [x] `ODR |= ...` is a read-modify-write; if the ISR changes another pin between the main loop's read and write, the main loop writes back the stale value and undoes the ISR's change
- [ ] The shift overflows for pin 15
- [ ] LEDs need PWM

Use the atomic set/reset register (`BSRR` on STM32-style GPIO), or bit-banding on parts that have it,
or a short critical section.
:::

:::quiz
The TIM2 interrupt sometimes runs twice per timer period. Why could (L) cause that?

- [ ] Writing `~TIM_SR_UIF` clears every other flag
- [x] The flag is cleared on the last line; the write can still be in flight through the bus when the exception returns, so the NVIC sees the interrupt still pending and re-enters the ISR
- [ ] The timer is configured for twice the frequency
- [ ] `doPeriodicWork` re-enables the interrupt

Clear the flag at the start of the ISR, or follow the clear with a read-back of the register or a `DSB`
before returning. (Writing `~FLAG` is the right technique for this kind of status register, where
writing 0 clears a bit and writing 1 has no effect; check the reference manual for each register.)
:::

:::quiz
What's the main risk at (M)?

- [x] If the ADC isn't clocked or the conversion never completes, the loop hangs forever with no diagnostic; it needs a timeout and an error return
- [ ] `EOC` is cleared by reading `DR`, so the loop always exits
- [ ] The cast to 16 bits loses data
- [ ] It should use `|=` instead of reading the status

Unbounded hardware waits turn hardware faults into hangs that the watchdog then hides as "random
resets".
:::

:::quiz
`adcRead` is also called from two tasks. Which comment is most useful?

- [ ] Rename it to `readAdc`
- [x] It isn't reentrant: two callers can interleave start and read and get each other's result; document it as single-caller or protect it with a mutex
- [ ] It should be `inline`
- [ ] It should return `int`

Concurrency contracts belong in the review: who may call this, from which context.
:::

## Severity and process

:::quiz
Which issues are usually "blocking" (must fix before merge) in an embedded review? (Select all that apply.)

- [x] A buffer passed to an asynchronous DMA that goes out of scope
- [x] A flag shared with an ISR that isn't `volatile`/atomic
- [x] A blocking RTOS call inside an ISR
- [ ] A variable name you'd have chosen differently

Style and naming are worth a "nit:" comment. Memory lifetime, data races and ISR misuse cause field
failures.
:::

:::quiz
Which review comment is the most useful?

- [ ] "This looks wrong."
- [ ] "Did you even test this?"
- [x] "Line 42: `frame` is on the stack but the DMA reads it after we return. Blocking. Suggest a static buffer plus a busy check; happy to pair on it."
- [ ] "Rewrite this module."

Specific (line and scenario), ranked (blocking), actionable (a fix), and kind. Interviewers listen for
this tone as much as for the bug.
:::

:::quiz
You suspect a bug but aren't sure, for example about whether the reference manual allows writing a register while the peripheral is enabled. What do you write?

- [ ] Nothing, to avoid looking wrong
- [ ] "This is a bug" with confidence
- [x] A question that states the concern and the evidence needed: "Is writing NDTR allowed while the stream is enabled? RM section X suggests it's ignored; can we check?"
- [ ] Ask someone else to review instead

Asking a precise question is a strength. In the interview, it shows that you know where the uncertainty
is and how to resolve it.
:::

:::quiz
A colleague's PR fixes a bug but adds no test. What's a good review response?

- [ ] Approve: the fix is obviously right
- [x] Ask for a regression test that fails without the fix (a host-side unit test against simulated hardware if possible), or an explanation of why one isn't practical
- [ ] Reject the PR
- [ ] Write the test yourself without telling them

A failing-then-passing test proves the fix and prevents the bug from returning. The coding exercise
below is exactly that: make the tests pass.
:::

## Fix the ring buffer (hard)

"Here's the ring buffer from our UART driver. The tests fail. Review it, then fix it." Read the code
first and list the bugs *before* running the tests; then confirm each one with a test.

:::exercise Fix the ISR ring buffer {hard}
The starter is the team's single-producer single-consumer ring buffer (the UART interrupt calls `push`,
the main loop calls `pop`) plus a test harness. It compiles, but several functions are wrong. Fix
`RingBuffer` so that it behaves as specified; don't change the harness.

**Specification** (`N` = 16 in the harness):

- Indices `head_` and `tail_` are 8-bit and **free-running**: they increase by 1 and wrap from 255 to 0.
  The slot used is `index & (N - 1)`. Because `N` divides 256, this stays consistent across the wrap.
- `count()` is the number of unread bytes, 0 to `N`, correct also after the indices wrap.
- `full()` is true when `count() == N` (all `N` slots are usable).
- `push(v)` returns `false` and changes nothing if the buffer is full; otherwise it stores `v` and
  advances `head_`.
- `pop(out)` returns `false` if empty; otherwise it reads the **oldest** byte and advances `tail_`.
- `peek(i, out)` reads the `i`-th unread byte (0 = oldest) without removing it; `false` if
  `i >= count()`.

**Harness commands:** `push V`, `pushn K START` (pushes `START`, `START+1`, ... mod 256), `pop`,
`popn K` (pops up to `K`, prints the count and the sum), `churn K` (`K` push-then-pop pairs, moving both
indices), `count`, `full`, `peek I`.

```cpp starter
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <string>

// Single-producer single-consumer byte ring buffer. In the firmware the UART RX
// interrupt calls push() and the main loop calls pop(). Indices run freely from
// 0 to 255 and wrap; N must be a power of two that divides 256.
template <std::size_t N>
class RingBuffer {
    static_assert(N >= 2 && N <= 128 && (N & (N - 1)) == 0, "N must be a power of two <= 128");
    std::uint8_t buf_[N] = {};
    std::uint8_t head_ = 0;   // next write position (free-running)
    std::uint8_t tail_ = 0;   // next read position (free-running)

public:
    bool push(std::uint8_t v) {
        buf_[head_ & (N - 1)] = v;
        head_++;
        return true;
    }
    bool pop(std::uint8_t& out) {
        if (head_ == tail_) return false;
        tail_++;
        out = buf_[tail_ & (N - 1)];
        return true;
    }
    std::size_t count() const { return head_ - tail_; }
    bool full() const { return count() == N - 1; }
    bool peek(std::size_t i, std::uint8_t& out) const {
        if (i > count()) return false;
        out = buf_[(tail_ + i) & (N - 1)];
        return true;
    }
};

// ---- test harness: do not change below this line ----
int main() {
    RingBuffer<16> rb;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            unsigned v;
            std::cin >> v;
            if (!rb.push(static_cast<std::uint8_t>(v))) std::cout << "full\n";
        } else if (cmd == "pushn") {
            unsigned k, start, failed = 0;
            std::cin >> k >> start;
            for (unsigned i = 0; i < k; ++i)
                if (!rb.push(static_cast<std::uint8_t>(start + i))) ++failed;
            std::cout << "pushed " << k - failed << " dropped " << failed << '\n';
        } else if (cmd == "pop") {
            std::uint8_t v;
            if (rb.pop(v)) std::cout << unsigned(v) << '\n';
            else std::cout << "empty\n";
        } else if (cmd == "popn") {
            unsigned k, got = 0, sum = 0;
            std::cin >> k;
            std::uint8_t v;
            for (unsigned i = 0; i < k && rb.pop(v); ++i) { ++got; sum += v; }
            std::cout << "popped " << got << " sum " << sum << '\n';
        } else if (cmd == "churn") {   // K single push/pop pairs: moves both indices
            unsigned k, errors = 0;
            std::cin >> k;
            for (unsigned i = 0; i < k; ++i) {
                std::uint8_t v = 0;
                if (!rb.push(static_cast<std::uint8_t>(i)) || !rb.pop(v) || v != static_cast<std::uint8_t>(i)) ++errors;
            }
            std::cout << "churn errors " << errors << '\n';
        } else if (cmd == "count") {
            std::cout << rb.count() << '\n';
        } else if (cmd == "full") {
            std::cout << (rb.full() ? "yes" : "no") << '\n';
        } else if (cmd == "peek") {
            std::size_t i;
            std::cin >> i;
            std::uint8_t v;
            if (rb.peek(i, v)) std::cout << unsigned(v) << '\n';
            else std::cout << "bad index\n";
        }
    }
}
```

```cpp solution
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <string>

// Single-producer single-consumer byte ring buffer. In the firmware the UART RX
// interrupt calls push() and the main loop calls pop(). Indices run freely from
// 0 to 255 and wrap; N must be a power of two that divides 256.
template <std::size_t N>
class RingBuffer {
    static_assert(N >= 2 && N <= 128 && (N & (N - 1)) == 0, "N must be a power of two <= 128");
    std::uint8_t buf_[N] = {};
    std::uint8_t head_ = 0;   // next write position (free-running)
    std::uint8_t tail_ = 0;   // next read position (free-running)

public:
    bool push(std::uint8_t v) {
        if (full()) return false;                 // never overwrite unread data
        buf_[head_ & (N - 1)] = v;
        head_ = static_cast<std::uint8_t>(head_ + 1);   // publish after the data is stored
        return true;
    }
    bool pop(std::uint8_t& out) {
        if (head_ == tail_) return false;
        out = buf_[tail_ & (N - 1)];              // read first, then advance
        tail_ = static_cast<std::uint8_t>(tail_ + 1);
        return true;
    }
    // head_ - tail_ promotes to int and goes negative after head_ wraps;
    // the difference must be taken modulo 256.
    std::size_t count() const { return static_cast<std::uint8_t>(head_ - tail_); }
    bool full() const { return count() == N; }   // free-running indices: all N slots usable
    bool peek(std::size_t i, std::uint8_t& out) const {
        if (i >= count()) return false;
        out = buf_[(tail_ + i) & (N - 1)];
        return true;
    }
};

// ---- test harness: do not change below this line ----
int main() {
    RingBuffer<16> rb;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            unsigned v;
            std::cin >> v;
            if (!rb.push(static_cast<std::uint8_t>(v))) std::cout << "full\n";
        } else if (cmd == "pushn") {
            unsigned k, start, failed = 0;
            std::cin >> k >> start;
            for (unsigned i = 0; i < k; ++i)
                if (!rb.push(static_cast<std::uint8_t>(start + i))) ++failed;
            std::cout << "pushed " << k - failed << " dropped " << failed << '\n';
        } else if (cmd == "pop") {
            std::uint8_t v;
            if (rb.pop(v)) std::cout << unsigned(v) << '\n';
            else std::cout << "empty\n";
        } else if (cmd == "popn") {
            unsigned k, got = 0, sum = 0;
            std::cin >> k;
            std::uint8_t v;
            for (unsigned i = 0; i < k && rb.pop(v); ++i) { ++got; sum += v; }
            std::cout << "popped " << got << " sum " << sum << '\n';
        } else if (cmd == "churn") {   // K single push/pop pairs: moves both indices
            unsigned k, errors = 0;
            std::cin >> k;
            for (unsigned i = 0; i < k; ++i) {
                std::uint8_t v = 0;
                if (!rb.push(static_cast<std::uint8_t>(i)) || !rb.pop(v) || v != static_cast<std::uint8_t>(i)) ++errors;
            }
            std::cout << "churn errors " << errors << '\n';
        } else if (cmd == "count") {
            std::cout << rb.count() << '\n';
        } else if (cmd == "full") {
            std::cout << (rb.full() ? "yes" : "no") << '\n';
        } else if (cmd == "peek") {
            std::size_t i;
            std::cin >> i;
            std::uint8_t v;
            if (rb.peek(i, v)) std::cout << unsigned(v) << '\n';
            else std::cout << "bad index\n";
        }
    }
}
```

```hint
There are five bugs: one each in `push`, `pop`, `count`, `full` and `peek`. The `count` one only appears after more than 256 bytes have gone through, which is why the
`churn` command exists.
```

```hint
`head_ - tail_` with two `std::uint8_t` operands is computed in `int` after integer promotion. When
`head_` has wrapped to 4 and `tail_` is 250, that's -246, which becomes a huge `std::size_t`. Cast the
difference back to `std::uint8_t`.
```

```stdin
push 10
push 20
push 30
count
peek 0
peek 2
peek 3
pop
pop
count
pushn 20 100
count
full
popn 3
push 7
pop
```

```expected
3
10
30
bad index
10
20
1
pushed 15 dropped 5
16
yes
popped 3 sum 231
102
```

```stdin
churn 250
count
pushn 10 1
count
full
peek 9
peek 10
popn 10
count
pushn 20 0
full
popn 20
pop
```

```expected hidden
churn errors 0
0
pushed 10 dropped 0
10
no
10
bad index
popped 10 sum 55
0
pushed 16 dropped 4
yes
popped 16 sum 120
empty
```

```stdin
pop
peek 0
count
push 255
pop
pop
churn 3
pushn 600 1
count
full
popn 16
count
full
churn 1000
pushn 16 9
peek 15
```

```expected hidden
empty
bad index
0
255
empty
churn errors 0
pushed 16 dropped 584
16
yes
popped 16 sum 136
0
no
churn errors 0
pushed 16 dropped 0
24
```
:::

When you explain the fix, also mention what the harness can't test: on the real target, `head_` must be
written by the ISR only *after* the byte is stored, and the main loop must see the indices change, so
the indices should be `std::atomic<std::uint8_t>` (or `volatile` plus a compiler barrier on a single
core). A single-threaded test passes either way; a review must catch it.

## Scorecard

How the interviewer grades a review round:

| Area | Strong signal | Weak signal |
| --- | --- | --- |
| Coverage | Finds the lifetime, race, ISR and overflow bugs unprompted | Finds only style issues or needs hints for each bug |
| Severity | Ranks blocking vs major vs minor, fixes the dangerous ones first | A flat list in line order |
| Specificity | Names the line, the failure scenario and when it happens ("after 49 days", "under load") | "This could be a problem" |
| Fixes | Proposes a concrete, minimal fix and how to test it | "Rewrite it" |
| Tone | Kind, collaborative, asks questions where unsure | Sarcastic, absolute, or silent |
| Fix exercise | Explains each bug before changing it; reruns tests; mentions what tests can't catch | Changes code until the tests pass by trial and error |

A useful structure for the closing summary: "Overall: good structure. Two blocking issues (DMA buffer
lifetime, ISR using the task API), two major (priority inversion, 8 ms critical section), three minor.
Suggested order of fixes and a test for each." That's what a team wants from a mid-level reviewer.
