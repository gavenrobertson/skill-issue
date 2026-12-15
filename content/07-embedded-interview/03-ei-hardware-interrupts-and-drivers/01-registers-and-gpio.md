---
title: Registers and GPIO
summary: Memory-mapped I/O and what volatile really promises, the read-modify-write hazard and the set/reset (BSRR) fix, write-1-to-clear flags, typed register abstractions in C++, and GPIO modes, pulls, open-drain and active-low signals.
---

Almost every embedded interview starts at the bottom: "how do you turn on an LED?", "what does `volatile`
do?", "why does this flag never clear?". The interviewer is checking that you know a peripheral is just
memory with side effects, and that you know the three or four ways that goes wrong.

## Memory-mapped I/O

On a microcontroller, peripherals are controlled through **registers** that live at fixed addresses in
the normal address space. On an STM32, for example, the GPIOA block starts at `0x40020000` and its output
data register `ODR` is at offset `0x14`. Writing that address drives the pins; it is not RAM.

```cpp
#include <cstdint>

// Classic C style: a pointer to a fixed address.
#define GPIOA_ODR (*reinterpret_cast<volatile std::uint32_t*>(0x40020014u))

void led_on() { GPIOA_ODR = GPIOA_ODR | (1u << 5); }
```

Two things make register access different from normal memory:

- **Every access is an event.** Reading a UART data register pops a byte from its FIFO. Reading a
  status register can clear flags. Writing the same value twice can start two transfers.
- **The value changes behind the program's back.** A status bit flips when the hardware finishes,
  without any code writing it.

That is why register pointers are `volatile`. `volatile` tells the compiler: every read and write in the
source must happen, exactly as many times as written, in the order written relative to other volatile
accesses. Without it, this poll loop is compiled into a single read followed by an infinite loop:

```cpp
while ((UART_SR & TXE) == 0) { }   // without volatile: reads once, spins forever
```

What `volatile` does **not** do is just as important, and it is the follow-up question:

| `volatile` guarantees | `volatile` does **not** guarantee |
|---|---|
| Each access is performed (no caching in a register) | Atomicity: `x++` is still read, add, write |
| No merging or eliding of accesses | Ordering against non-volatile accesses |
| Program order among volatile accesses | Ordering seen by another core or DMA (no barrier) |

For data shared with an ISR or another core you still need atomics, a critical section or a barrier.
`volatile` is for "this memory is a device", not for "this variable is shared".

:::quiz
A poll loop `while (!(STATUS & READY)) {}` hangs forever with `-O2` but works at `-O0`. `STATUS` is a
plain `std::uint32_t&` bound to the register address. What is the most likely cause?

- [ ] The hardware never sets READY at higher optimization levels
- [x] Without `volatile` the compiler reads the register once and turns the loop into `while (true)`
- [ ] `-O2` reorders the loop after the code that follows it
- [ ] The bitwise AND is optimized away because `READY` is a constant

The compiler sees no write to `STATUS` inside the loop, so it may hoist the load out of it. `volatile`
forces a real load on every iteration.
:::

:::quiz
Which statement about `volatile` is correct?

- [ ] It makes `counter++` on a shared variable atomic on single-core MCUs
- [ ] It inserts a memory barrier so DMA sees the latest data
- [x] It guarantees each volatile access in the source is performed, in program order relative to other volatile accesses
- [ ] It is required for every variable shared between two threads

`volatile` is about the compiler not removing or reordering device accesses. It provides no atomicity and
no hardware ordering; threads should use `std::atomic` or a mutex.
:::

## The read-modify-write hazard

`ODR |= (1u << 5)` is three operations: **load** ODR, OR in the bit, **store** ODR. If an interrupt runs
between the load and the store and changes a different bit of the same register, the store writes back the
stale value and silently undoes the ISR's change.

```text
main:  load ODR (0b0000)                      ISR: ODR = ODR | 0b1000  -> 0b1000
main:  OR bit 5 -> 0b100000
main:  store 0b100000                         <- bit 3 (set by the ISR) is lost
```

The same hazard exists for any register shared between contexts: GPIO outputs, interrupt-enable masks,
timer control registers. Fixes, in order of preference:

1. **Hardware set/reset registers.** STM32's `BSRR` is write-only: writing 1 to bit `n` (0..15) sets pin
   `n`, writing 1 to bit `n + 16` resets pin `n`, and zero bits do nothing. One store, no read, so it cannot
   race. If both the set and reset bit of the same pin are written, **set wins**. Other vendors call these
   `SET`/`CLR`/`TGL` aliases (NXP, Microchip `OUTSET`/`OUTCLR`).
2. **Bit-banding** (Cortex-M3/M4 only): each bit of the peripheral region has an alias word; writing the
   alias changes one bit atomically. Gone on Cortex-M7 and M33, so don't build on it.
3. **A short critical section** around the read-modify-write (disable interrupts, modify, restore).
4. **Ownership:** only one context ever writes that register.

```cpp run
#include <cstdint>
#include <iostream>

// Host model of a GPIO port: BSRR writes are applied to ODR the way the hardware does it.
struct Port {
    std::uint16_t odr = 0;
    void write_bsrr(std::uint32_t v) {
        std::uint16_t set = v & 0xFFFFu, reset = (v >> 16) & 0xFFFFu;
        odr = static_cast<std::uint16_t>((odr & ~reset) | set);   // set wins over reset
    }
};

int main() {
    Port p;
    p.write_bsrr((1u << 3) | (1u << 5));          // set pins 3 and 5
    std::cout << std::hex << p.odr << '\n';
    p.write_bsrr(1u << (5 + 16));                 // reset pin 5 only
    std::cout << p.odr << '\n';
    p.write_bsrr((1u << 3) | (1u << (3 + 16)));   // both for pin 3: set wins
    std::cout << p.odr << '\n';
}
```

```output
28
8
8
```

:::quiz
Main code runs `GPIOA->ODR |= (1u << 5);`. An ISR that can preempt it runs `GPIOA->ODR |= (1u << 3);`.
Both bits start at 0. What end states are possible?

- [x] Bits 3 and 5 both set
- [x] Only bit 5 set
- [ ] Only bit 3 set
- [ ] Neither bit set

If the ISR runs between main's load and store, main writes back its stale copy plus bit 5, erasing bit 3.
Main's own bit can't be lost because main's store always happens last. Using `BSRR` removes the race.
:::

:::quiz
You need to set pin 3 and reset pin 12 of a port in one atomic write to `BSRR`. What value do you write?

- [ ] `0x00001008`
- [x] `0x10000008`
- [ ] `0x00081000`
- [ ] `0x10080000`

Set bits are 0..15 (`1 << 3 = 0x8`); reset bits are 16..31, so pin 12 resets with `1 << 28 = 0x10000000`.
:::

:::quiz
What does an interviewer want to hear when you say "I'd use BSRR instead of `ODR |=`"?

- [ ] That BSRR is faster because it has no wait states
- [x] That a single write-only store cannot be interrupted halfway, so there is no lost update from a concurrent ISR
- [ ] That ODR is read-only on most parts
- [ ] That BSRR enables the pin's output driver

The point is atomicity: a write-only set/reset register turns a three-step read-modify-write into one
store. Speed is a side benefit.
:::

## Write-1-to-clear and other access types

Datasheets annotate every register field with an access type, and interviewers love the odd ones:

| Type | Meaning |
|---|---|
| `rw` | Normal read/write |
| `r` | Read only; writes ignored |
| `w` | Write only; reads return 0 or garbage (`BSRR`) |
| `rc_w1` (W1C) | Write 1 to clear the bit; writing 0 has no effect |
| `rc_w0` | Write 0 to clear; writing 1 has no effect |
| `rc_r` (read-to-clear) | Reading the register clears the flag |

**Write-1-to-clear** status registers exist precisely so you can clear one flag without a read-modify-write:
`SR = FLAG_A;` clears flag A and leaves every other flag alone, because the zeros do nothing.

The classic bug is treating a W1C register like a normal one:

```cpp
SR |= FLAG_A;     // reads SR (A and B set), writes A|B back: clears BOTH A and B
SR &= ~FLAG_A;    // writes 1s to every other set flag: clears everything EXCEPT A
SR = 0;           // does nothing at all: the flag stays set and the interrupt fires again forever
```

The first loses event B. The last causes an **interrupt storm**: the ISR returns with the flag still
pending, so it re-enters immediately and the main loop never runs again.

> **Pitfall:** Read-to-clear registers mean a debugger watch window or a stray `printf` of the register can
> clear the very flag you are debugging. Many vendors also require a specific *sequence* (read SR, then read
> DR) to clear a flag: follow the reference manual exactly.

:::quiz
A W1C status register reads `0b0110` (flags 1 and 2 pending). The ISR handles flag 1 and then executes
`SR |= 0b0010;`. What does SR read afterwards, assuming no new events?

- [ ] `0b0100`
- [x] `0b0000`
- [ ] `0b0110`
- [ ] `0b0010`

`SR |= 0b0010` reads `0b0110`, ORs to `0b0110`, and writes that: two 1 bits, so both flags clear. Flag 2
was never handled: a lost event. The correct write is `SR = 0b0010`.
:::

:::quiz
A timer's status flags are `rc_w0` (write 0 to clear, writing 1 has no effect). Which statement clears
only the update flag `UIF` (bit 0), with no race against flags the hardware sets concurrently?

- [ ] `TIM2->SR = 0;`
- [ ] `TIM2->SR &= ~UIF;`
- [x] `TIM2->SR = ~UIF;`
- [ ] `TIM2->SR |= UIF;`

`SR = ~UIF` writes 0 only to bit 0 and 1 everywhere else, which is ignored. `SR = 0` clears every flag.
`SR &= ~UIF` is a read-modify-write: a flag that the hardware sets between the read and the write gets
written back as 0 and is lost. `SR |= UIF` clears nothing. Always check the access type before writing.
:::

## Register abstractions in C++

Interviewers at C++ shops ask how you would wrap registers so the code is safe and still compiles to a
single load or store. Common answers, from simplest to most typed:

**1. A struct overlay.** Lay out the registers as `volatile` members and point a struct at the base
address. Check the layout with `static_assert`, because a missed reserved word shifts everything after it.

```cpp
struct GpioRegs {
    volatile std::uint32_t MODER;     // 0x00
    volatile std::uint32_t OTYPER;    // 0x04
    volatile std::uint32_t OSPEEDR;   // 0x08
    volatile std::uint32_t PUPDR;     // 0x0C
    volatile std::uint32_t IDR;       // 0x10
    volatile std::uint32_t ODR;       // 0x14
    volatile std::uint32_t BSRR;      // 0x18
};
static_assert(offsetof(GpioRegs, BSRR) == 0x18);

inline GpioRegs* const GPIOA = reinterpret_cast<GpioRegs*>(0x40020000u);   // not constexpr!
```

**2. Address as a template parameter.** `reinterpret_cast` is **not allowed in a constant expression**,
so you cannot write `constexpr auto* p = reinterpret_cast<...>(addr)`. Keep the address itself as a
`constexpr std::uintptr_t` (or template argument) and cast at the point of access. It still compiles to one
instruction:

```cpp
template <std::uintptr_t Addr>
struct Reg32 {
    static volatile std::uint32_t& ref() { return *reinterpret_cast<volatile std::uint32_t*>(Addr); }
    static std::uint32_t read() { return ref(); }
    static void write(std::uint32_t v) { ref() = v; }
};
using GpioA_Bsrr = Reg32<0x40020018u>;
```

**3. Typed fields.** A field type knows its position and width, so callers cannot shift by the wrong
amount, and an `enum class` restricts the values:

```cpp run
#include <cstdint>
#include <iostream>

template <unsigned Pos, unsigned Width>
struct Field {
    static_assert(Width >= 1 && Pos + Width <= 32, "field must fit in the register");
    static constexpr std::uint32_t mask = (Width == 32 ? 0xFFFFFFFFu : ((1u << Width) - 1u)) << Pos;
    static std::uint32_t read(const volatile std::uint32_t& r) { return (r & mask) >> Pos; }
    static void write(volatile std::uint32_t& r, std::uint32_t v) { r = (r & ~mask) | ((v << Pos) & mask); }
};

enum class PinMode : std::uint32_t { Input = 0, Output = 1, Alternate = 2, Analog = 3 };

template <unsigned Pin>
void set_mode(volatile std::uint32_t& moder, PinMode m) {
    static_assert(Pin < 16);
    Field<Pin * 2, 2>::write(moder, static_cast<std::uint32_t>(m));   // MODER: 2 bits per pin
}

int main() {
    volatile std::uint32_t moder = 0xA8000000u;   // reset value of GPIOA MODER on an STM32F4
    set_mode<5>(moder, PinMode::Output);
    set_mode<0>(moder, PinMode::Analog);
    std::cout << std::hex << std::uppercase << moder << '\n';
    std::cout << Field<10, 2>::read(moder) << '\n';
}
```

```output
A8000403
1
```

Things to say about these abstractions in an interview:

- They are **zero-cost** when inlined: the compiler sees constant masks and folds them.
- `static_assert` catches out-of-range pins and field overflow at compile time.
- They still perform read-modify-write; types do not fix concurrency. Use BSRR or a critical section for
  registers that several contexts write.
- Integer-to-pointer `reinterpret_cast` is implementation-defined but is exactly what embedded compilers
  support for MMIO. For **type punning** normal memory (bytes to `float`), use `std::bit_cast` or `memcpy`,
  never `reinterpret_cast`, which breaks strict aliasing.
- Since C++20, `++` and `--` on a volatile are deprecated (GCC warns with `-Wvolatile`). C++23 restored
  `|=`, `&=` and `^=` on volatiles because register code depends on them. Write `r = r + 1` if you really
  mean an increment of a register.

:::quiz
`moder` holds `0xFFFFFFFF`. What does it hold after
`moder = (moder & ~(3u << 10)) | (1u << 10);`?

- [ ] `0xFFFFF3FF`
- [x] `0xFFFFF7FF`
- [ ] `0xFFFFFBFF`
- [ ] `0x00000400`

Clearing bits 10 and 11 gives `0xFFFFF3FF`; ORing `0x400` sets bit 10 back: `0xFFFFF7FF`. Pin 5's
mode field is now `01`, output.
:::

:::quiz
Which declaration compiles?

- [ ] `constexpr auto* odr = reinterpret_cast<volatile std::uint32_t*>(0x40020014u);`
- [x] `constexpr std::uintptr_t odr_addr = 0x40020014u;`
- [ ] `constexpr volatile std::uint32_t& odr = *reinterpret_cast<volatile std::uint32_t*>(0x40020014u);`
- [x] `inline auto* const odr = reinterpret_cast<volatile std::uint32_t*>(0x40020014u);`

`reinterpret_cast` is never a constant expression, so the two `constexpr` uses of it are ill-formed. A
`constexpr` integer address is fine, and so is a `const` (not `constexpr`) pointer initialized at run time
(which the optimizer still folds).
:::

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>
template <unsigned Pos, unsigned Width>
struct Field {
    static constexpr std::uint32_t mask = ((1u << Width) - 1u) << Pos;
    static std::uint32_t read(std::uint32_t r) { return (r & mask) >> Pos; }
};
int main() {
    std::uint32_t reg = 0x12345678u;
    std::cout << std::hex << Field<4, 8>::read(reg) << ' ' << Field<28, 4>::read(reg) << '\n';
}
```

- [x] `67 1`
- [ ] `56 1`
- [ ] `67 12`
- [ ] `78 2`

`Field<4, 8>` takes bits 4..11: `0x12345678 >> 4 = 0x1234567`, low byte `0x67`. `Field<28, 4>` is the top
nibble, `1`.
:::

## GPIO: modes, pulls, open-drain, active-low

A GPIO pin is configured with a handful of independent settings. Know what each one is for:

| Setting | Options | Use |
|---|---|---|
| Mode | input, output, alternate function, analog | Alternate hands the pin to a peripheral (UART TX, SPI SCK); analog disconnects the digital buffer for the ADC and saves power |
| Output type | push-pull, open-drain | Push-pull drives both 1 and 0; open-drain only pulls low or lets go |
| Pull | none, pull-up, pull-down | Weak internal resistors (tens of kOhm) that define a level when nothing drives the pin |
| Speed / slew | low .. very high | Faster edges cost EMI and current; use the slowest that works |

**Push-pull vs open-drain.** A push-pull output has a transistor to VDD and one to ground: it actively
drives both levels. An open-drain output only has the transistor to ground: writing 0 pulls the line low,
writing 1 **releases** it (high impedance), and a pull-up resistor brings it high. That gives you:

- **Wired-AND buses:** several devices share one line; any of them can pull it low and nobody fights.
  This is how I2C SDA/SCL and many interrupt lines (`INT`, active low, shared) work.
- **Level shifting:** pull up to a different voltage than the MCU's supply (if the pin is 5 V tolerant).
- Slow rising edges: the rise time is set by the pull-up resistor and bus capacitance (`t ~ R * C`), which
  is why I2C pull-ups get smaller at higher speeds.

Two push-pull outputs tied together that drive opposite levels make a short circuit: **contention**.

**Floating inputs.** An input with nothing driving it and no pull reads random values and can draw extra
current in the input buffer. Unused pins: configure them as analog or enable a pull.

**Active-low.** A signal is active low when its "asserted" state is 0 V, often marked with a bar, `#`,
`_n` or `n` prefix (`RESET#`, `nCS`, `INT_n`). The usual button circuit is active low: a pull-up holds the
pin at 1, and pressing the button shorts it to ground. Keep the inversion in **one** place (the board
support layer) so the application says `button.pressed()` and never thinks about voltage:

```cpp
struct Button {
    const volatile std::uint32_t& idr;
    unsigned pin;
    bool pressed() const { return ((idr >> pin) & 1u) == 0; }   // active low: 0 V means pressed
};
```

:::quiz
A button connects a pin to ground; the pin is an input with the internal pull-up enabled. What does the
input data register bit read while the button is held down?

- [x] 0
- [ ] 1
- [ ] Random: the pin floats while pressed
- [ ] It depends on the output data register

Pressing shorts the pin to ground through the switch; the weak pull-up loses. Released, the pull-up
reads 1. The button is active low.
:::

:::quiz
A pin is configured as an open-drain output with an external pull-up, and the code writes 1 to its ODR bit.
Another device on the same line is pulling it low. What level is on the line?

- [x] Low: open-drain "1" only releases the line, so the other device wins without any conflict
- [ ] High: the MCU's output overrides the other device
- [ ] Undefined: this is bus contention
- [ ] High impedance, which reads as 1

That is the whole point of open-drain: any device can pull the shared line low, nobody ever drives it
high, so there is no short. I2C clock stretching and arbitration rely on it.
:::

:::quiz
Why configure unused GPIO pins as analog (or with a pull) instead of leaving them as floating inputs?

- [ ] Analog mode makes the pin 5 V tolerant
- [x] A floating digital input can sit near the switching threshold, toggling and drawing extra current
- [ ] Floating inputs generate interrupts by default
- [ ] It is required for the ADC to work on other pins

The digital input buffer of a floating pin can oscillate between states, wasting power and adding noise.
Analog mode disconnects that buffer entirely.
:::

:::quiz
What does this host-side model print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    volatile std::uint32_t sr = 0b1011;        // three W1C flags pending
    auto w1c = [&](std::uint32_t written) { sr = sr & ~written; };
    w1c(sr | 0b0001);                           // the buggy "sr |= FLAG0"
    std::cout << sr << ' ';
    sr = 0b1011;
    w1c(0b0001);                                // the correct "sr = FLAG0"
    std::cout << sr << '\n';
}
```

- [ ] `10 10`
- [x] `0 10`
- [ ] `0 0`
- [ ] `11 10`

The buggy version writes back every pending flag (`0b1011`) and clears them all. The correct version writes
only bit 0, leaving `0b1010` = 10.
:::

## Interview answers

**"What does volatile do, and when is it not enough?"**
"It tells the compiler that every access to that object is observable, so it must perform each read and
write I wrote, in order relative to other volatile accesses, and never cache the value in a register. I use
it for memory-mapped registers. It does not make anything atomic and it is not a memory barrier, so a
counter shared with an ISR still needs a critical section or `std::atomic`, and DMA or multicore sharing
needs barriers or cache maintenance."

**"How do you set a GPIO pin safely when ISRs also touch the port?"**
"`ODR |= bit` is a read-modify-write, so an ISR in the middle can have its update overwritten. I'd use the
port's set/reset register, `BSRR` on STM32, which is a single write-only store: bit n sets, bit n+16 resets,
zeros are ignored. If the hardware has no such register, I'd wrap the read-modify-write in a short critical
section or make one context own that register."

**"This status flag clears other flags when I clear it. Why?"**
"It's probably a write-1-to-clear register, and the code does `SR |= FLAG`. That reads all pending flags and
writes them back as ones, which clears them all. With W1C you write only the bit you want: `SR = FLAG`."

**"How would you model registers in C++?"**
"A struct of `volatile` members overlaid at the base address with `static_assert(offsetof(...))` checks, or
a register template on a `constexpr` address. On top, typed field templates with compile-time masks and
`enum class` values. Everything inlines to the same single load or store as hand-written C. Note that
`reinterpret_cast` can't appear in a `constexpr`, so I keep the address as an integer constant and cast at
access time."

:::exercise Register field helpers {easy}
Implement the bit-field helpers every driver needs and apply them to a simulated 32-bit register.

**Input:** the first line is the initial register value in hex (`0x...`). Each following line is a command:

- `set POS WIDTH VALUE`: write the decimal `VALUE` into the field of `WIDTH` bits starting at bit `POS`,
  leaving all other bits unchanged. Bits of `VALUE` above `WIDTH` are discarded.
- `get POS WIDTH`: print the field's value in decimal.
- `show`: print the register as `0x` followed by 8 uppercase hex digits.

`1 <= WIDTH` and `POS + WIDTH <= 32`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::uint32_t reg;
    std::cin >> std::hex >> reg >> std::dec;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "set") {
            unsigned pos, width, value;
            std::cin >> pos >> width >> value;
            // TODO: update the field
        } else if (cmd == "get") {
            unsigned pos, width;
            std::cin >> pos >> width;
            std::cout << 0 << '\n';   // TODO
        } else if (cmd == "show") {
            std::cout << "0x" << '\n';   // TODO
        }
    }
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>

std::uint32_t field_mask(unsigned pos, unsigned width) {
    std::uint64_t ones = (std::uint64_t{1} << width) - 1;   // 64-bit so width 32 works
    return static_cast<std::uint32_t>(ones << pos);
}

int main() {
    std::uint32_t reg;
    std::cin >> std::hex >> reg >> std::dec;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "set") {
            unsigned pos, width;
            std::uint64_t value;
            std::cin >> pos >> width >> value;
            std::uint32_t mask = field_mask(pos, width);
            reg = (reg & ~mask) | (static_cast<std::uint32_t>(value << pos) & mask);
        } else if (cmd == "get") {
            unsigned pos, width;
            std::cin >> pos >> width;
            std::cout << ((reg & field_mask(pos, width)) >> pos) << '\n';
        } else if (cmd == "show") {
            std::cout << "0x" << std::hex << std::uppercase << std::setw(8) << std::setfill('0') << reg
                      << std::dec << '\n';
        }
    }
}
```

```hint
Build the mask as `((1 << WIDTH) - 1) << POS`. Clear the field with `reg & ~mask`, then OR in
`(value << POS) & mask`. The `& mask` is what discards the extra high bits of `VALUE`.
```

```hint
`1u << 32` is undefined behaviour. Do the mask arithmetic in `std::uint64_t` so a 32-bit wide field works.
```

```stdin
0xA8000000
set 10 2 1
show
get 10 2
get 26 6
set 0 2 3
show
```

```expected
0xA8000400
1
42
0xA8000403
```

```stdin
0x00000000
set 4 4 255
show
set 0 32 3735928559
show
get 16 16
set 31 1 0
show
get 0 1
```

```expected hidden
0x000000F0
0xDEADBEEF
57005
0x5EADBEEF
1
```

```checks
must & ?~ :: Clear the field with a mask (`& ~mask`) before OR-ing in the new value.
```
:::

:::exercise Servicing a write-1-to-clear status register {medium}
Simulate an interrupt handler servicing an 8-bit W1C status register under three clearing policies, and
count the events that get lost.

**Input:** the first line is `policy P` where `P` is `exact`, `rmw` or `zero`. The status register `SR`
starts at 0. Then commands:

- `hw B`: the hardware sets flag `B` (0..7) in `SR`.
- `isr [B ...]`: the ISR runs. It reads `snap = SR`, handles every flag in `snap`, and prints
  `isr: handled` followed by the handled flags in ascending order as ` B` each, or `isr: handled none`.
  Then the hardware sets the listed flags `B ...` (they arrive after the read, while the ISR is running).
  Finally the ISR clears flags by **writing** `SR`, which is W1C (`SR = SR & ~written`):
  - `exact`: writes `snap`.
  - `rmw`: does `SR |= snap`, so it writes `SR | snap` using the **current** `SR`.
  - `zero`: writes 0.

  Every flag that this write clears but that was **not** in `snap` is lost (it was never handled).

**Output:** the `isr` lines, then `handled H lost L pending 0xNN`, where `H` counts handled flags over all
ISR runs, `L` counts lost flags, and `0xNN` is the final `SR` as two uppercase hex digits.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string word, policy, line;
    std::cin >> word >> policy;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        in >> cmd;
        // TODO
    }
    std::cout << "handled 0 lost 0 pending 0x00\n";
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string word, policy, line;
    std::cin >> word >> policy;
    std::getline(std::cin, line);
    std::uint8_t sr = 0;
    long handled = 0, lost = 0;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "hw") {
            int b;
            in >> b;
            sr = static_cast<std::uint8_t>(sr | (1u << b));
        } else if (cmd == "isr") {
            std::uint8_t snap = sr;
            std::cout << "isr: handled";
            if (snap == 0) std::cout << " none";
            for (int b = 0; b < 8; ++b)
                if (snap & (1u << b)) std::cout << ' ' << b;
            std::cout << '\n';
            handled += std::popcount(snap);
            int b;
            while (in >> b) sr = static_cast<std::uint8_t>(sr | (1u << b));
            std::uint8_t written = policy == "exact" ? snap : policy == "rmw" ? static_cast<std::uint8_t>(sr | snap) : 0;
            std::uint8_t cleared = sr & written;
            lost += std::popcount(static_cast<std::uint8_t>(cleared & ~snap));
            sr = static_cast<std::uint8_t>(sr & ~written);
        }
    }
    std::cout << "handled " << handled << " lost " << lost << " pending 0x" << std::hex << std::uppercase
              << std::setw(2) << std::setfill('0') << static_cast<unsigned>(sr) << '\n';
}
```

```hint
Model the W1C write as one function: `cleared = SR & written; SR &= ~written;`. Then "lost" is
`cleared & ~snap`: bits the write wiped out that the handler never looked at.
```

```hint
With `zero` nothing ever clears, so the next `isr` handles the same flags again. That is the interrupt
storm from the lesson.
```

```stdin
policy exact
hw 1
hw 4
isr 2
isr
isr
```

```expected
isr: handled 1 4
isr: handled 2
isr: handled none
handled 3 lost 0 pending 0x00
```

```stdin
policy rmw
hw 1
hw 4
isr 2
isr
hw 0
isr 0 7
```

```expected
isr: handled 1 4
isr: handled none
isr: handled 0
handled 3 lost 2 pending 0x00
```

```stdin
policy zero
hw 3
isr
isr 5
isr
```

```expected hidden
isr: handled 3
isr: handled 3
isr: handled 3 5
handled 4 lost 0 pending 0x28
```

```stdin
policy exact
isr 6
hw 6
isr 6
isr
```

```expected hidden
isr: handled none
isr: handled 6
isr: handled none
handled 1 lost 0 pending 0x00
```
:::

:::exercise GPIO port simulator {hard}
Simulate an 8-pin GPIO port: modes, pulls, an output data register, a set/reset register and external
devices on the pins, then resolve the voltage on every pin.

**Input:** commands, one per line. Initially every pin is `in` with pull `none`, the external side is `z`,
and `ODR = 0`.

- `mode P in|out|od`: input, push-pull output, or open-drain output.
- `pull P none|up|down`
- `ext P 0|1|z`: an external device drives pin `P` low, high, or not at all.
- `odr V`: write `ODR` (hex, 8 bits).
- `bsrr V`: write the set/reset register (hex, 16 bits): bit `n` sets ODR bit `n`, bit `n + 8` resets it,
  and if both are written for a pin, **set wins**.
- `levels`: print `levels ` followed by one character per pin, **pin 7 first**.
- `button P`: print `button P pressed`, `button P released` or `button P unknown` for an active-low button
  on pin `P` (level `0` is pressed, `1` released, anything else unknown).

**Level of a pin:** the MCU drives the pin low when the mode is `out` or `od` and its ODR bit is 0, and drives
it high when the mode is `out` and its ODR bit is 1 (an `od` pin with ODR 1 is released). Combine with the
external driver: if something drives high **and** something drives low, the level is `X` (contention).
Otherwise, if anything drives the pin, the level is that value. Otherwise the pull decides: `up` gives `1`,
`down` gives `0`, and `none` gives `?` (floating).

**Output:** the lines printed by `levels` and `button`, then `contention C floating F` counting the `X` and
`?` characters over all printed `levels` lines.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        std::string rest;
        std::getline(std::cin, rest);
    }
    std::cout << "contention 0 floating 0\n";
}
```

```cpp solution
#include <array>
#include <iostream>
#include <string>

struct Pin {
    std::string mode = "in", pull = "none";
    char ext = 'z';
};

int main() {
    std::array<Pin, 8> pins;
    unsigned odr = 0;
    long contention = 0, floating = 0;
    auto level = [&](int p) {
        const Pin& pin = pins[p];
        bool bit = (odr >> p) & 1u;
        bool drvLow = (pin.mode == "out" || pin.mode == "od") && !bit;
        bool drvHigh = pin.mode == "out" && bit;
        if (pin.ext == '0') drvLow = true;
        if (pin.ext == '1') drvHigh = true;
        if (drvLow && drvHigh) return 'X';
        if (drvLow) return '0';
        if (drvHigh) return '1';
        if (pin.pull == "up") return '1';
        if (pin.pull == "down") return '0';
        return '?';
    };
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "mode" || cmd == "pull") {
            int p;
            std::string v;
            std::cin >> p >> v;
            (cmd == "mode" ? pins[p].mode : pins[p].pull) = v;
        } else if (cmd == "ext") {
            int p;
            std::string v;
            std::cin >> p >> v;
            pins[p].ext = v[0];
        } else if (cmd == "odr") {
            std::cin >> std::hex >> odr >> std::dec;
            odr &= 0xFFu;
        } else if (cmd == "bsrr") {
            unsigned v;
            std::cin >> std::hex >> v >> std::dec;
            unsigned set = v & 0xFFu, reset = (v >> 8) & 0xFFu;
            odr = ((odr & ~reset) | set) & 0xFFu;
        } else if (cmd == "levels") {
            std::string s;
            for (int p = 7; p >= 0; --p) s += level(p);
            for (char c : s) {
                if (c == 'X') ++contention;
                if (c == '?') ++floating;
            }
            std::cout << "levels " << s << '\n';
        } else if (cmd == "button") {
            int p;
            std::cin >> p;
            char l = level(p);
            std::cout << "button " << p << ' ' << (l == '0' ? "pressed" : l == '1' ? "released" : "unknown") << '\n';
        }
    }
    std::cout << "contention " << contention << " floating " << floating << '\n';
}
```

```hint
Write one function that computes the level of a pin from its mode, ODR bit, pull and external driver, and
call it from both `levels` and `button`. Track "drives low" and "drives high" as two booleans; contention is
both being true.
```

```hint
Apply `bsrr` as `odr = (odr & ~reset) | set`: clearing first and setting second is exactly "set wins".
```

```stdin
mode 0 out
mode 1 od
pull 1 up
pull 2 up
levels
odr 3
levels
ext 2 0
button 2
ext 1 0
levels
```

```expected
levels ?????100
levels ?????111
button 2 pressed
levels ?????001
contention 0 floating 15
```

```stdin
pull 7 down
mode 6 out
bsrr 4040
levels
ext 6 0
levels
bsrr 4000
levels
button 5
```

```expected
levels 01??????
levels 0X??????
levels 00??????
button 5 unknown
contention 1 floating 18
```

```stdin
mode 3 od
ext 3 1
levels
odr ff
levels
mode 3 in
pull 3 up
ext 3 z
button 3
ext 3 0
button 3
mode 4 out
odr 10
ext 4 0
levels
```

```expected hidden
levels ????X???
levels ????1???
button 3 released
button 3 pressed
levels ???X0???
contention 2 floating 20
```
:::

Go deeper: [Registers and bits](#/learn/rt-embedded-cpp/registers-and-bits) in the RTOS track builds the
full typed-register layer.
