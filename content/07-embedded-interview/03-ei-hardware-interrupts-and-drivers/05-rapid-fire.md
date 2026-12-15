---
title: "Hardware, Interrupts and Drivers: Rapid Fire"
summary: Thirty-plus quick questions on bits, registers, GPIO, interrupts, timers, ADC, PWM, debouncing and driver design - the short-answer round interviewers use to calibrate you.
---

Phone screens and the first ten minutes of on-sites are often a quick-fire round: short questions, one-line
answers, no code to write. Go through these fast; any one you miss, reread that section of the lesson. Then
come back two days later and do them again.

## Bits and registers

:::quiz
Which expression clears bit `n` of `reg` and leaves the others unchanged?

- [ ] `reg |= ~(1u << n);`
- [x] `reg &= ~(1u << n);`
- [ ] `reg ^= (1u << n);`
- [ ] `reg &= (1u << n);`

AND with a mask that has a single 0 at position `n`. `^=` toggles; `&= (1u << n)` clears everything else.
:::

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    std::uint8_t m = 0x0F;
    std::uint8_t r = ~m;
    std::cout << +r << ' ' << (~m) << '\n';
}
```

- [ ] `240 240`
- [x] `240 -16`
- [ ] `-16 -16`
- [ ] `15 240`

`~m` promotes `m` to `int` first: `~0x0000000F` is `-16`. Stored back into a `std::uint8_t` it becomes `0xF0`
= 240. The unary `+` prints it as a number instead of a character.
:::

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    std::uint8_t x = 0x80;
    auto y = x << 1;
    std::cout << y << ' ' << sizeof(y) << '\n';
}
```

- [ ] `0 1`
- [x] `256 4`
- [ ] `256 1`
- [ ] `0 4`

`x` is promoted to `int` before the shift, so nothing is lost and `y` is an `int` (4 bytes on this
platform). Assign back to a `std::uint8_t` and you get 0.
:::

:::quiz
In C++20, what is `-8 >> 1` for a 32-bit `int`?

- [x] `-4`, guaranteed
- [ ] `-4` on most compilers, but implementation-defined
- [ ] `2147483644`
- [ ] Undefined behaviour

C++20 specified two's complement and made right shift of negative values arithmetic. Before C++20 it was
implementation-defined (but `-4` everywhere in practice).
:::

:::quiz
How many times does the loop body run for `x = 0xF0F0`?

```cpp
int count = 0;
while (x) { x &= x - 1; ++count; }
```

- [ ] 4
- [x] 8
- [ ] 16
- [ ] 12

`x &= x - 1` clears the lowest set bit, so the loop counts set bits (Kernighan's popcount). `0xF0F0` has
eight.
:::

:::quiz
What does declaring a register as `volatile const std::uint32_t` express?

- [ ] Its value never changes
- [x] The program may not write it, but its value can change at any time and every read must be performed
- [ ] It's stored in flash
- [ ] The compiler may cache it because it is `const`

`const` restricts the program; `volatile` says something else (hardware) changes it. That's exactly an input
data register or a read-only status register.
:::

:::quiz
`GPIOA->BSRR = 1u << 21;` on an STM32. What happens?

- [ ] Pin 21 is set
- [x] Pin 5 is reset (driven low)
- [ ] Pin 5 is set
- [ ] Nothing: BSRR only has 16 bits

Bits 16..31 are the reset half: bit `16 + n` resets pin `n`, so bit 21 resets pin 5.
:::

:::quiz
A status register's flag is documented as `rc_w1`. How do you clear flag 2 only?

- [x] `SR = 1u << 2;`
- [ ] `SR |= 1u << 2;`
- [ ] `SR &= ~(1u << 2);`
- [ ] `SR = 0;`

Write-1-to-clear: write a 1 in that bit only. `|=` writes back every other pending flag as 1 and clears them
too; `&= ~` and `= 0` write zeros, which do nothing.
:::

:::quiz
Why does `static_assert(offsetof(UartRegs, DR) == 0x04);` appear in a register struct definition?

- [ ] It makes the struct `volatile`
- [x] It catches a layout mistake (a missing reserved word or wrong type) at compile time
- [ ] It's required for `reinterpret_cast` to work
- [ ] It reserves the address in the linker script

One wrong member size shifts every register after it, and the bug looks like "the peripheral ignores me".
The assert makes the layout match the datasheet or fail the build.
:::

## GPIO

:::quiz
Which output configuration lets several devices share one line without risk of a short circuit?

- [ ] Push-pull with a pull-down
- [x] Open-drain with a pull-up
- [ ] Push-pull with a pull-up
- [ ] Analog mode

Open-drain devices only pull low or let go, so nobody ever drives high against someone pulling low. I2C and
shared interrupt lines use this.
:::

:::quiz
Internal pull-up resistors on typical microcontrollers are roughly what size?

- [ ] Around 10 Ohm
- [ ] Around 1 kOhm
- [x] Tens of kOhm (around 30 to 50 kOhm)
- [ ] Several megaohm

They're weak by design: enough to define a level with no load, too weak for fast I2C at high capacitance,
where you add external pull-ups of a few kOhm.
:::

:::quiz
A signal is named `nRESET`. What does that tell you?

- [ ] It has no reset function
- [x] It is active low: the device is held in reset while the line is at 0 V
- [ ] It must be driven push-pull
- [ ] It is an input only

`n`, `#`, `_n`, `_B` or an overbar all mean active low.
:::

:::quiz
What is the main purpose of the alternate-function mode of a GPIO pin?

- [ ] To make the pin 5 V tolerant
- [ ] To read analog voltages
- [x] To connect the pin to a peripheral such as a UART, SPI or timer channel
- [ ] To enable the internal pull-up

The peripheral drives the pin directly instead of the output data register.
:::

## Interrupts

:::quiz
On a Cortex-M with 4 priority bits, which priority value is the most urgent?

- [x] 0
- [ ] 15
- [ ] 255
- [ ] 1

Lower numbers are more urgent. (Only Reset, NMI and HardFault have fixed negative priorities above all
configurable ones.)
:::

:::quiz
How many bytes does a Cortex-M push on exception entry when the FPU context isn't saved?

- [ ] 16
- [x] 32
- [ ] 64
- [ ] 104

Eight 32-bit registers: `R0`-`R3`, `R12`, `LR`, `PC`, `xPSR`. With an FP context it grows to 26 words (104
bytes), which is what lazy stacking tries to avoid.
:::

:::quiz
What happens if an ISR returns without clearing its peripheral's interrupt flag (for a level-triggered
source)?

- [ ] The interrupt is disabled automatically
- [x] The interrupt is immediately taken again, over and over: the main code never runs
- [ ] The NVIC clears it after a timeout
- [ ] Nothing until the next event

The request is still asserted, so it's re-pended on exit and tail-chained right back into the handler.
:::

:::quiz
What does tail-chaining save?

- [ ] The time to fetch the vector
- [x] The unstacking and restacking between two back-to-back interrupts
- [ ] Flash memory for the vector table
- [ ] The cost of clearing the interrupt flag

The core jumps from one handler to the next pending one without restoring the interrupted context in between.
:::

:::quiz
What's the difference between masking with `PRIMASK` and with `BASEPRI`?

- [ ] There is none
- [x] `PRIMASK` blocks all configurable interrupts; `BASEPRI` blocks only those at or below a chosen priority
- [ ] `BASEPRI` also blocks NMI
- [ ] `PRIMASK` only works in privileged mode, `BASEPRI` in user mode

`BASEPRI` lets the most urgent interrupts keep running during a critical section. FreeRTOS uses it with
`configMAX_SYSCALL_INTERRUPT_PRIORITY`.
:::

:::quiz
Which function is safe to call from both main code and an ISR?

- [ ] One that formats into a `static` buffer
- [ ] `strtok`
- [x] One that only uses its parameters and local variables
- [ ] `malloc`

Reentrant functions keep no shared state. Static buffers, `strtok`'s hidden pointer and the heap's lists are
shared state.
:::

:::quiz
`std::atomic<std::uint64_t>` on a Cortex-M4. What is true?

- [ ] It's lock-free, using `LDREXD`
- [x] It isn't lock-free; operations go through a library fallback that you can't use safely from an ISR
- [ ] It doesn't compile
- [ ] It's lock-free only for loads

ARMv7-M has 32-bit exclusive loads and stores only. Check `std::atomic<T>::is_always_lock_free` before
sharing a type with an ISR.
:::

:::quiz
What's the most direct way to measure the interrupt latency of a GPIO interrupt?

- [ ] Count instructions in the disassembly
- [x] Toggle a spare GPIO at the start of the handler and measure the delay from the input edge on a scope or logic analyzer
- [ ] Use `printf` timestamps
- [ ] Read the NVIC latency register

A scope measures the real thing, including the worst case if you trigger on long delays. The `DWT` cycle
counter is the in-software alternative.
:::

## Timers, PWM, ADC and debouncing

:::quiz
48 MHz timer clock, `PSC = 47`, `ARR = 499`. What is the update frequency?

- [ ] 1 kHz
- [x] 2 kHz
- [ ] 2.004 kHz
- [ ] 100 kHz

`48 MHz / 48 = 1 MHz`, and `1 MHz / 500 = 2 kHz`.
:::

:::quiz
`ARR = 199`, `CCR = 50` in edge-aligned PWM mode 1. Duty cycle?

- [ ] 25.1%
- [x] 25%
- [ ] 50%
- [ ] 75%

`CCR / (ARR + 1) = 50 / 200`.
:::

:::quiz
A 10-bit ADC with a 5.0 V reference reads 512. What is the input voltage?

- [ ] 1.25 V
- [x] 2.5 V
- [ ] 0.512 V
- [ ] 5.0 V

`512 * 5.0 / 1024 = 2.5 V`.
:::

:::quiz
What is the LSB size of a 16-bit ADC with a 2.5 V reference?

- [ ] 2.5 mV
- [ ] 0.61 mV
- [x] About 38 uV
- [ ] About 3.8 uV

`2.5 V / 65536 = 38.1 uV`. At that size, noise and layout matter more than the converter.
:::

:::quiz
To capture audio content up to 20 kHz, the minimum sample rate by Nyquist is:

- [ ] 20 kHz
- [x] More than 40 kHz
- [ ] 10 kHz
- [ ] 80 kHz

More than twice the highest frequency. CDs use 44.1 kHz to leave room for a realistic anti-aliasing filter.
:::

:::quiz
A button is sampled every 5 ms and a counter debouncer needs 4 consecutive equal samples. How long must
the new level be stable before it's accepted, at least?

- [ ] 5 ms
- [x] 20 ms (about, depending on sampling phase)
- [ ] 4 ms
- [ ] 40 ms

Four samples 5 ms apart: the new level is accepted 15 to 20 ms after it settles, depending on where the
edge falls between samples.
:::

:::quiz
Why sample a mechanical button from a timer rather than using a GPIO edge interrupt for the logic?

- [ ] Edge interrupts can't detect falling edges
- [x] Contact bounce would fire many interrupts per press, and sampling turns debouncing into simple counting
- [ ] Timer interrupts have lower latency
- [ ] GPIO interrupts can't wake the MCU

An edge interrupt is fine to wake from sleep; the debouncing itself belongs on a periodic tick.
:::

:::quiz
What does a window watchdog detect that a simple watchdog doesn't?

- [ ] A stuck ISR
- [x] Being kicked too early, e.g. by a runaway loop that kicks it repeatedly
- [ ] Stack overflow
- [ ] Brown-out

A window watchdog resets if the kick comes before the window opens, so a program stuck in a loop that
happens to contain the kick is still caught.
:::

## Driver design

:::quiz
Which C++ standard added `std::expected`?

- [ ] C++17
- [ ] C++20
- [x] C++23
- [ ] It's only in Boost

Before C++23 projects use a hand-rolled `Result`, `tl::expected`, or error codes.
:::

:::quiz
In a test, what is the difference between a **fake** and a **mock**?

- [x] A fake is a simple working implementation (an in-memory bus); a mock records calls and checks them against expectations
- [ ] There's no difference
- [ ] A mock runs on the target, a fake on the host
- [ ] A fake is generated by a framework, a mock is hand-written

Both replace the real dependency. Fakes are often simpler and less brittle for hardware: script the
responses, assert on results.
:::

:::quiz
A driver's completion callback is invoked from the DMA-complete ISR. What should its documentation tell
callers?

- [ ] Nothing: callbacks are always safe
- [x] It runs in interrupt context: keep it short, no blocking calls, only ISR-safe APIs
- [ ] It must call `__enable_irq()` before returning
- [ ] It must not touch any global variable

The callback inherits the ISR's context and rules. Many drivers instead signal a task and run the user
callback there.
:::

:::quiz
`HAL_StatusTypeDef st = HAL_I2C_Master_Transmit(...);` and `st` is never read. What tool catches this?

- [ ] `volatile`
- [x] Marking the status type or function `[[nodiscard]]` (and treating warnings as errors)
- [ ] `static_assert`
- [ ] `constexpr`

A discarded result is the most common error-handling bug in driver code.
:::

:::quiz
Why must every busy-wait on a hardware flag have a timeout?

- [ ] To save power
- [x] A disabled clock, a wiring fault or a stuck bus means the flag may never change, hanging the system
- [ ] Because the compiler removes infinite loops
- [ ] To let lower-priority interrupts run

Hardware fails in the field. The driver should report a timeout error and let the system recover, rather
than wait for the watchdog.
:::

:::quiz
What does a non-blocking `start_transfer()` usually return when called while a transfer is in progress?

- [ ] It silently restarts the transfer with the new buffer
- [x] A busy error (or it queues the request, if the driver supports queuing)
- [ ] It blocks until the previous transfer finishes
- [ ] It triggers a HardFault

Overwriting an in-flight transfer corrupts both. A clear `Busy` result lets the caller decide.
:::
