---
title: Registers, Bits and Memory-Mapped I/O
summary: Setting, clearing, toggling and testing bits, masks and multi-bit fields, memory-mapped peripheral registers in CMSIS style, simulating them on the host, and type-safe register abstractions with templates and constexpr.
---

## Bit manipulation, all of it

A peripheral register is a 32-bit word whose bits mean things: bit 5 turns on pin 5, bits 8-9 select a
clock divider. Four operations on single bits cover most code:

```cpp
reg |= (1u << n);          // set bit n
reg &= ~(1u << n);         // clear bit n
reg ^= (1u << n);          // toggle bit n
bool on = (reg >> n) & 1u; // test bit n (or: (reg & (1u << n)) != 0)
```

A **field** is a group of adjacent bits. With position `pos` and width `w`:

```cpp
const std::uint32_t mask = ((1u << w) - 1u) << pos;      // w ones, shifted into place (w < 32)
std::uint32_t value = (reg & mask) >> pos;               // extract
reg = (reg & ~mask) | ((value << pos) & mask);           // insert: clear the field, then OR in the value
```

The insert must clear the field first: OR-ing a new value into a field that held `0b10` and should become
`0b01` gives `0b11`. And `(1u << 32)` is undefined, so a field as wide as the register needs a special
case (`w == 32 ? 0xFFFFFFFFu : ...`).

C++20's `<bit>` header adds portable versions of instructions that MCUs have in hardware:
`std::popcount` (count set bits), `std::countl_zero` (count leading zeros, the `CLZ` instruction on
Cortex-M3 and up), `std::countr_zero`, `std::has_single_bit` (is it a power of two), `std::rotl` and
`std::rotr`. You'll use `countl_zero` to build an O(1) scheduler in the next module.

```cpp run
#include <bit>
#include <cstdint>
#include <cstdio>

constexpr std::uint32_t field_mask(unsigned pos, unsigned width) {
    return (width >= 32 ? 0xFFFFFFFFu : ((1u << width) - 1u)) << pos;
}

int main() {
    std::uint32_t reg = 0;
    reg |= 1u << 5;                                        // set bit 5
    reg |= 1u << 0;                                        // set bit 0
    reg ^= 1u << 0;                                        // toggle it back off
    constexpr std::uint32_t div_mask = field_mask(8, 2);   // bits 8-9
    reg = (reg & ~div_mask) | ((3u << 8) & div_mask);      // divider field = 3
    std::printf("reg       = 0x%08X\n", static_cast<unsigned>(reg));
    std::printf("bit 5     = %u\n", static_cast<unsigned>((reg >> 5) & 1u));
    std::printf("divider   = %u\n", static_cast<unsigned>((reg & div_mask) >> 8));
    std::printf("popcount  = %d\n", std::popcount(reg));
    std::printf("highest   = bit %d\n", 31 - std::countl_zero(reg));
    std::printf("lowest    = bit %d\n", std::countr_zero(reg));
}
```

```output
reg       = 0x00000320
bit 5     = 1
divider   = 3
popcount  = 3
highest   = bit 9
lowest    = bit 5
```

## Memory-mapped registers on a real chip

Vendors describe each peripheral as a struct whose members are laid out exactly like the hardware
registers, and a macro that casts the peripheral's base address to a pointer to that struct. This is the
**CMSIS** style (Cortex Microcontroller Software Interface Standard), here for an STM32F4 GPIO port:

```c
#define __IO volatile

typedef struct {
    __IO uint32_t MODER;    // 0x00 mode: 2 bits per pin (input, output, alternate, analog)
    __IO uint32_t OTYPER;   // 0x04 output type: push-pull or open-drain
    __IO uint32_t OSPEEDR;  // 0x08 output speed
    __IO uint32_t PUPDR;    // 0x0C pull-up / pull-down: 2 bits per pin
    __IO uint32_t IDR;      // 0x10 input data (read-only)
    __IO uint32_t ODR;      // 0x14 output data
    __IO uint32_t BSRR;     // 0x18 bit set/reset (write-only)
    __IO uint32_t LCKR;     // 0x1C configuration lock
    __IO uint32_t AFR[2];   // 0x20 alternate function selection
} GPIO_TypeDef;

#define GPIOA ((GPIO_TypeDef *) 0x40020000UL)

// Blink PA5: enable the port's clock, make pin 5 an output, toggle it.
RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN;
GPIOA->MODER = (GPIOA->MODER & ~(3u << (5 * 2))) | (1u << (5 * 2));
for (;;) {
    GPIOA->BSRR = 1u << 5;          // pin 5 high
    delay();
    GPIOA->BSRR = 1u << (5 + 16);   // pin 5 low
    delay();
}
```

Two details deserve attention:

- **Every member is volatile**, for the reasons of the previous lesson.
- **`BSRR` exists to avoid read-modify-write.** Writing a 1 to bit `n` (0-15) sets pin `n`; writing a 1 to
  bit `n + 16` resets it; zeros do nothing. A single store changes exactly the pins you name, so an
  interrupt that changes other pins of the same port can't be overwritten. If a write sets both the set and
  reset bit of a pin, set wins. Many peripherals have such registers, and many status registers are
  **write-1-to-clear** (W1C): writing a 1 clears the flag, writing 0 leaves it alone, so `SR = FLAG` clears
  only `FLAG` while `SR |= FLAG` would clear every flag that happened to be set.

## Registers in the sandbox

There is no peripheral at `0x40020000` here, so we put the register block in an ordinary static buffer. The
driver code doesn't change: it gets a pointer to a struct of volatile words and reads and writes it.

```cpp run
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <new>

struct GpioRegs {
    volatile std::uint32_t MODER, OTYPER, OSPEEDR, PUPDR, IDR, ODR, BSRR, LCKR;
};
static_assert(offsetof(GpioRegs, ODR) == 0x14, "layout must match the reference manual");
static_assert(offsetof(GpioRegs, BSRR) == 0x18);

// The "silicon": a static, suitably aligned buffer with a GpioRegs object created in it.
alignas(GpioRegs) static std::byte gpioa_memory[sizeof(GpioRegs)];
GpioRegs* const GPIOA = new (gpioa_memory) GpioRegs{};

// Driver code: exactly what you would write for the real chip.
void make_output(GpioRegs* port, unsigned pin) {
    port->MODER = (port->MODER & ~(3u << (pin * 2))) | (1u << (pin * 2));
}

int main() {
    make_output(GPIOA, 5);
    make_output(GPIOA, 13);
    GPIOA->ODR = GPIOA->ODR | (1u << 5);
    std::printf("MODER = 0x%08X\n", static_cast<unsigned>(GPIOA->MODER));
    std::printf("ODR   = 0x%08X\n", static_cast<unsigned>(GPIOA->ODR));
}
```

```output
MODER = 0x04000400
ODR   = 0x00000020
```

The `static_assert(offsetof(...))` lines are worth copying into real projects: a missing reserved word in a
hand-written register struct shifts every later register, and the compiler can catch it.

A plain struct only stores values. Real registers *react*: a write to `BSRR` changes `ODR`, reading a
status register may clear it. To simulate that, model the peripheral as a class with `read(offset)` and
`write(offset, value)`, the way a bus sees it, and put the hardware behavior inside. You'll build one in
the last exercise of this lesson.

## Type-safe registers with templates

Raw masks and shifts are easy to get wrong: the wrong shift, a field written to the wrong register, a value
too wide for its field, a write to a read-only register. Templates and `constexpr` can turn all of these
into **compile errors** at no run-time cost. The idea, used by libraries such as Kvasir and many in-house
HALs, is to describe each field as a type:

```cpp run
#include <array>
#include <cstdint>
#include <cstdio>

enum class Access { ReadOnly, WriteOnly, ReadWrite };

std::array<volatile std::uint32_t, 4> mmio{};  // simulated register file (word index = address)

template <std::size_t Index, Access A>
struct Register {
    static constexpr Access access = A;
    static std::uint32_t read() requires(A != Access::WriteOnly) { return mmio[Index]; }
    static void write(std::uint32_t v) requires(A != Access::ReadOnly) { mmio[Index] = v; }
};

template <typename Reg, unsigned Pos, unsigned Width, typename T = std::uint32_t>
struct Field {
    static_assert(Width >= 1 && Pos + Width <= 32, "field must fit in the register");
    static constexpr std::uint32_t mask = (Width == 32 ? 0xFFFFFFFFu : ((1u << Width) - 1u)) << Pos;

    static T get() { return static_cast<T>((Reg::read() & mask) >> Pos); }
    static void set(T value) {
        Reg::write((Reg::read() & ~mask) | ((static_cast<std::uint32_t>(value) << Pos) & mask));
    }
};

// Describe a timer's control register once; misuse is now a compile error.
enum class CountDir : std::uint32_t { Up = 0, Down = 1 };
using TIM_CR1 = Register<0, Access::ReadWrite>;
using TIM_SR = Register<1, Access::ReadOnly>;
using CEN = Field<TIM_CR1, 0, 1>;
using DIR = Field<TIM_CR1, 4, 1, CountDir>;
using CKD = Field<TIM_CR1, 8, 2>;

int main() {
    DIR::set(CountDir::Down);
    CKD::set(2);
    CEN::set(1);
    std::printf("CR1 = 0x%08X\n", static_cast<unsigned>(TIM_CR1::read()));
    std::printf("dir down? %s\n", DIR::get() == CountDir::Down ? "yes" : "no");
    std::printf("CKD mask = 0x%08X\n", static_cast<unsigned>(CKD::mask));
}
```

```output
CR1 = 0x00000211
dir down? yes
CKD mask = 0x00000300
```

The field's mask is a compile-time constant, so `CKD::set(2)` compiles to the same load-AND-OR-store you
would write by hand. Writing to a read-only register doesn't compile, because the `requires` clause removes
`write`:

```cpp compile-error
#include <array>
#include <cstdint>

std::array<volatile std::uint32_t, 4> mmio{};

template <std::size_t Index, bool ReadOnly>
struct Register {
    static std::uint32_t read() { return mmio[Index]; }
    static void write(std::uint32_t v) requires(!ReadOnly) { mmio[Index] = v; }
};

using STATUS = Register<1, true>;

int main() {
    STATUS::write(0);   // error: the constraint !ReadOnly is not satisfied
}
```

The same technique can check at compile time that a constant value fits its field (pass it as a template
parameter and `static_assert`), and give fields `enum class` value types so `DIR::set(3)` is rejected.

:::quiz
`SR` is a write-1-to-clear status register. Flags `OVR` (bit 3) and `RXNE` (bit 5) are both set. Which
statement clears **only** `OVR`?

- [ ] `SR |= 1u << 3;`
- [x] `SR = 1u << 3;`
- [ ] `SR &= ~(1u << 3);`
- [ ] `SR ^= 1u << 3;`

`SR |= 1u << 3` reads both flags and writes both back as 1s, clearing both. `SR &= ~(1u << 3)` writes 1 to
`RXNE` (clearing it) and 0 to `OVR` (no effect). Only writing exactly the bit you want to clear is right.
:::

:::quiz
What does `(reg & ~mask) | (value << pos)` produce if `value` is wider than the field?

- [ ] The value is truncated to the field width
- [x] The extra high bits of `value` spill into the neighbouring bits above the field
- [ ] A compile error
- [ ] The field is left unchanged

Nothing limits `value << pos` to the field, so its extra bits overwrite the field's neighbours. AND with the
mask after shifting, or reject too-wide values (at compile time if you can).
:::

:::exercise Bit operations {easy}
Apply bit operations to a 32-bit register value.

**Input:** the first token is the initial value in hex (`0x` prefix). Then commands: `set N`, `clear N`,
`toggle N`, `test N` (with `0 <= N <= 31`) and `print`.

**Output:** `test N` prints `bit N = 0` or `bit N = 1`; `print` prints the value as `0x` followed by 8
uppercase hex digits.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string text, cmd;
    std::cin >> text;
    std::uint32_t reg = static_cast<std::uint32_t>(std::stoul(text, nullptr, 16));
    unsigned n;
    while (std::cin >> cmd) {
        if (cmd == "print") { std::cout << reg << '\n'; continue; }
        std::cin >> n;
        // set / clear / toggle / test
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    std::string text, cmd;
    std::cin >> text;
    std::uint32_t reg = static_cast<std::uint32_t>(std::stoul(text, nullptr, 16));
    unsigned n;
    while (std::cin >> cmd) {
        if (cmd == "print") { std::printf("0x%08X\n", static_cast<unsigned>(reg)); continue; }
        std::cin >> n;
        if (cmd == "set") reg |= 1u << n;
        else if (cmd == "clear") reg &= ~(1u << n);
        else if (cmd == "toggle") reg ^= 1u << n;
        else if (cmd == "test") std::printf("bit %u = %u\n", n, static_cast<unsigned>((reg >> n) & 1u));
    }
}
```

```hint
Use `1u << n`, not `1 << n`: bit 31 of a signed `1` is the sign bit.
```

```stdin
0x00000000
set 0
set 5
print
toggle 5
toggle 7
test 5
test 7
print
```

```expected
0x00000021
bit 5 = 0
bit 7 = 1
0x00000081
```

```stdin
0xFFFFFFFF
clear 31
clear 0
test 31
test 30
print
set 31
toggle 16
print
```

```expected hidden
bit 31 = 0
bit 30 = 1
0x7FFFFFFE
0xFFFEFFFE
```

```checks
must << :: Build bit masks with shifts.
```
:::

:::exercise Typed register fields {medium}
Describe a timer control register with a **template** `Field` type and drive it from commands. The layout
is fixed (it is the "datasheet"):

| Field | Bits | Width |
| --- | --- | --- |
| `CEN` (counter enable) | 0 | 1 |
| `UDIS` (update disable) | 1 | 1 |
| `DIR` (direction) | 4 | 1 |
| `CMS` (center-aligned mode) | 5-6 | 2 |
| `CKD` (clock division) | 8-9 | 2 |
| `PSC` (prescaler) | 16-31 | 16 |

**Input:** the first token is the register's initial value in hex. Then commands:

- `set FIELD VALUE` (decimal): if `VALUE` does not fit in the field's width, print
  `error: VALUE does not fit in FIELD (W bits)` and leave the register unchanged; otherwise write it,
  keeping every other bit.
- `get FIELD`: print `FIELD = VALUE` in decimal.
- `show`: print `CR = 0xXXXXXXXX` (8 uppercase hex digits).
- an unknown field name prints `error: unknown field NAME`.

Each field must be a distinct instantiation of a class template parameterized by position and width, with
its mask computed at compile time.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

std::uint32_t cr = 0;

template <unsigned Pos, unsigned Width>
struct Field {
    // static constexpr mask, get(), fits(v), set(v)
};

int main() {
    std::string text, cmd, name;
    std::cin >> text;
    cr = static_cast<std::uint32_t>(std::stoul(text, nullptr, 16));
    while (std::cin >> cmd) {
        if (cmd == "show") { std::cout << "CR = " << cr << '\n'; continue; }
        std::cin >> name;
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

std::uint32_t cr = 0;

template <unsigned Pos, unsigned Width>
struct Field {
    static_assert(Width >= 1 && Pos + Width <= 32);
    static constexpr std::uint32_t max = Width == 32 ? 0xFFFFFFFFu : (1u << Width) - 1u;
    static constexpr std::uint32_t mask = max << Pos;
    static constexpr unsigned width = Width;
    static std::uint32_t get() { return (cr & mask) >> Pos; }
    static bool fits(std::uint64_t v) { return v <= max; }
    static void set(std::uint32_t v) { cr = (cr & ~mask) | ((v << Pos) & mask); }
};

using CEN = Field<0, 1>;
using UDIS = Field<1, 1>;
using DIR = Field<4, 1>;
using CMS = Field<5, 2>;
using CKD = Field<8, 2>;
using PSC = Field<16, 16>;
static_assert(CMS::mask == 0x60u && PSC::mask == 0xFFFF0000u);

template <typename F>
void apply(const std::string& cmd, const std::string& name, std::uint64_t value) {
    if (cmd == "get") {
        std::cout << name << " = " << F::get() << '\n';
    } else if (!F::fits(value)) {
        std::cout << "error: " << value << " does not fit in " << name << " (" << F::width << " bits)\n";
    } else {
        F::set(static_cast<std::uint32_t>(value));
    }
}

int main() {
    std::string text, cmd, name;
    std::cin >> text;
    cr = static_cast<std::uint32_t>(std::stoul(text, nullptr, 16));
    while (std::cin >> cmd) {
        if (cmd == "show") { std::printf("CR = 0x%08X\n", static_cast<unsigned>(cr)); continue; }
        std::cin >> name;
        std::uint64_t value = 0;
        if (cmd == "set") std::cin >> value;
        if (name == "CEN") apply<CEN>(cmd, name, value);
        else if (name == "UDIS") apply<UDIS>(cmd, name, value);
        else if (name == "DIR") apply<DIR>(cmd, name, value);
        else if (name == "CMS") apply<CMS>(cmd, name, value);
        else if (name == "CKD") apply<CKD>(cmd, name, value);
        else if (name == "PSC") apply<PSC>(cmd, name, value);
        else std::cout << "error: unknown field " << name << '\n';
    }
}
```

```hint
Give the template `static constexpr` members for the mask and the maximum value, and static functions that
read and write the global register through them. A small function template `apply<F>(...)` then handles
one command for any field.
```

```stdin
0x00000000
set CEN 1
set CMS 2
set PSC 7199
show
get CMS
set CKD 4
set DIR 1
get PSC
show
```

```expected
CR = 0x1C1F0041
CMS = 2
error: 4 does not fit in CKD (2 bits)
PSC = 7199
CR = 0x1C1F0051
```

```stdin
0xFFFFFFFF
set PSC 0
set CMS 1
get CEN
set FOO 1
get CMS
set UDIS 2
show
```

```expected hidden
CEN = 1
error: unknown field FOO
CMS = 1
error: 2 does not fit in UDIS (1 bits)
CR = 0x0000FFBF
```

```checks
must template\s*<\s*unsigned :: Make Field a class template parameterized by position and width.
must constexpr :: Compute masks at compile time.
```
:::

:::exercise GPIO port model {hard}
Build a host-side model of a 16-pin GPIO port so that driver code can be tested without hardware. The
firmware side accesses it only through register reads and writes; the test bench can also drive the pins
from outside.

**Registers** (32-bit, all start at 0):

- `MODER`: 2 bits per pin (pin `n` uses bits `2n+1:2n`): `0` input, `1` output, `2` alternate function,
  `3` analog. Read/write.
- `PUPDR`: 2 bits per pin: `0` no pull, `1` pull-up, `2` pull-down (`3` behaves like `0`). Read/write.
- `ODR`: output data, bits 0-15 (writes to bits 16-31 are ignored; they read as 0). Read/write.
- `BSRR`: write-only. For each pin, if bit `n` is 1 the `ODR` bit is set; else if bit `n + 16` is 1 it is
  cleared (set wins). Reads return 0.
- `IDR`: read-only; writes print `ignored write to IDR`. Bit `n` is the pin's current level as defined
  below (1 for high, 0 otherwise), bits 16-31 are 0.

**Pin level** of pin `n`: in output mode, the `ODR` bit. In input mode: the level driven from outside if
any (`drive`), else `1` with pull-up, `0` with pull-down, else **floating**. Alternate and analog pins are
not digital: they read 0 in `IDR`.

**Commands:**

- `write REG HEX`: write a register (`HEX` with `0x` prefix).
- `read REG`: print `REG = 0xXXXXXXXX` (8 uppercase hex digits).
- `drive PIN LEVEL`: the outside world drives an input pin: `LEVEL` is `0`, `1`, or `z` (stop driving).
- `pins`: print 16 characters for pins 15 down to 0: `0`/`1` for a digital pin (output or input with a
  defined level), `z` for a floating input, `f` for an alternate-function pin, `a` for analog.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <array>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

class GpioPort {
public:
    std::uint32_t read(const std::string& reg) const {
        if (reg == "MODER") return moder_;
        if (reg == "PUPDR") return pupdr_;
        if (reg == "ODR") return odr_;
        if (reg == "IDR") return idr();
        return 0;   // BSRR and unknown registers read as 0
    }
    void write(const std::string& reg, std::uint32_t v) {
        if (reg == "MODER") moder_ = v;
        else if (reg == "PUPDR") pupdr_ = v;
        else if (reg == "ODR") odr_ = v & 0xFFFFu;
        else if (reg == "BSRR") {
            for (unsigned n = 0; n < 16; ++n) {
                if (v & (1u << n)) odr_ |= 1u << n;
                else if (v & (1u << (n + 16))) odr_ &= ~(1u << n);
            }
        } else if (reg == "IDR") std::cout << "ignored write to IDR\n";
    }
    void drive(unsigned pin, char level) { external_[pin] = level; }

    // '0', '1', 'z', 'f', 'a'
    char level(unsigned n) const {
        unsigned mode = (moder_ >> (2 * n)) & 3u;
        if (mode == 1) return (odr_ >> n) & 1u ? '1' : '0';
        if (mode == 2) return 'f';
        if (mode == 3) return 'a';
        if (external_[n] != 'z') return external_[n];
        unsigned pull = (pupdr_ >> (2 * n)) & 3u;
        if (pull == 1) return '1';
        if (pull == 2) return '0';
        return 'z';
    }

private:
    std::uint32_t idr() const {
        std::uint32_t v = 0;
        for (unsigned n = 0; n < 16; ++n)
            if (level(n) == '1') v |= 1u << n;
        return v;
    }
    std::uint32_t moder_ = 0, pupdr_ = 0, odr_ = 0;
    std::array<char, 16> external_ = [] {
        std::array<char, 16> a{};
        a.fill('z');
        return a;
    }();
};

int main() {
    GpioPort port;
    std::string cmd, reg, value;
    while (std::cin >> cmd) {
        if (cmd == "write") {
            std::cin >> reg >> value;
            port.write(reg, static_cast<std::uint32_t>(std::stoul(value, nullptr, 16)));
        } else if (cmd == "read") {
            std::cin >> reg;
            std::printf("%s = 0x%08X\n", reg.c_str(), static_cast<unsigned>(port.read(reg)));
            std::fflush(stdout);
        } else if (cmd == "drive") {
            unsigned pin;
            std::cin >> pin >> value;
            port.drive(pin, value[0]);
        } else if (cmd == "pins") {
            std::string s;
            for (int n = 15; n >= 0; --n) s += port.level(static_cast<unsigned>(n));
            std::cout << s << '\n';
        }
    }
}
```

```hint
Keep the external drive level per pin (`'0'`, `'1'` or `'z'`) separately from the registers. `IDR` is not
stored at all: compute it from `MODER`, `ODR`, `PUPDR` and the external levels whenever it is read.
```

```hint
For `BSRR`, loop over the 16 pins and check the set bit before the reset bit.
```

```stdin
write MODER 0x00000400
write BSRR 0x00000020
read ODR
read IDR
pins
write BSRR 0x00200000
read ODR
read BSRR
```

```expected
ODR = 0x00000020
IDR = 0x00000020
zzzzzzzzzz1zzzzz
ODR = 0x00000000
BSRR = 0x00000000
```

```stdin
write PUPDR 0x00000009
pins
drive 0 0
drive 2 1
read IDR
write MODER 0x000000F0
pins
write BSRR 0x00030003
read ODR
write IDR 0xFFFF
drive 0 z
read IDR
pins
```

```expected
zzzzzzzzzzzzzz01
IDR = 0x00000004
zzzzzzzzzzzzaa00
ODR = 0x00000003
ignored write to IDR
IDR = 0x00000001
zzzzzzzzzzzzaa01
```

```stdin
write MODER 0x55555555
write ODR 0xFFFFFFFF
read ODR
read IDR
write BSRR 0xFFFF00FF
read ODR
write MODER 0x5555AAAA
pins
drive 3 1
read IDR
write MODER 0x00000000
drive 15 1
pins
read MODER
```

```expected hidden
ODR = 0x0000FFFF
IDR = 0x0000FFFF
ODR = 0x000000FF
00000000ffffffff
IDR = 0x00000000
1zzzzzzzzzzz1zzz
MODER = 0x00000000
```
:::
