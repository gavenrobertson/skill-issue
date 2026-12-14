---
title: volatile and Fixed-Width Integers
summary: What volatile guarantees and what it does not (atomicity, ordering, thread safety), fixed-width integer types, integer promotion and the usual arithmetic conversions, and the overflow and shift pitfalls that bite register and sensor code.
---

## Why the compiler needs to be told

Consider a loop that waits for a UART to finish sending, by polling a status register:

```cpp
std::uint32_t* const UART_SR = reinterpret_cast<std::uint32_t*>(0x40011000);
constexpr std::uint32_t TXE = 1u << 7;

void wait_tx() {
    while ((*UART_SR & TXE) == 0) {}   // BUG: not volatile
}
```

As far as the optimizer knows, `*UART_SR` is ordinary memory that nothing in this loop changes. It may read
it once, and if the bit was 0, turn the loop into `for (;;) {}`. With `-O0` the code "works", and with `-O2`
the product hangs, which is the classic embedded bug. The fix is to say that the object can change, or be
observed, outside the program's control:

```cpp
volatile std::uint32_t* const UART_SR = reinterpret_cast<volatile std::uint32_t*>(0x40011000);
```

## What volatile guarantees

An access through a volatile glvalue is an **observable side effect**, like I/O. The compiler must:

- perform **every** read and write the program does, exactly as many times as written: no caching a value
  in a register, no merging two writes, no deleting a write whose value is never read (writing `1` to a
  "start conversion" register twice may start two conversions);
- keep volatile accesses **in program order relative to each other**;
- use the access size of the type where the hardware allows it (a `volatile std::uint32_t` is read with one
  32-bit load, which matters for registers that react to the width of the access).

## What volatile does NOT guarantee

This list is the important part.

1. **Atomicity of read-modify-write.** `GPIO->ODR |= 1u << 5;` is a load, an OR, and a store. If an
   interrupt between the load and the store also changes `ODR`, its change is lost when the main code
   stores its stale copy back. Hardware often provides set/reset registers (like STM32's `BSRR`) for exactly
   this reason; otherwise you need a critical section.
2. **Atomicity of wide objects.** A `volatile std::uint64_t` on a 32-bit core is two loads; an interrupt can
   update it between them and you read half old and half new.
3. **Ordering of non-volatile accesses.** The compiler may move ordinary loads and stores across a volatile
   access. Filling a buffer with normal stores and then writing a volatile "start DMA" register does not
   guarantee, by itself, that the buffer stores happen first; you need a compiler barrier (or make the
   buffer accesses volatile too).
4. **Hardware ordering.** The CPU and the bus may also buffer or reorder. On Cortex-M, CMSIS provides
   `__DSB()` (data synchronization barrier) and `__ISB()` for cases such as making sure a write that
   disables an interrupt has taken effect before continuing.
5. **Synchronization between threads.** `volatile` is not `std::atomic`. Concurrent non-atomic access from
   two threads is a data race, volatile or not. For data shared between tasks, or between an ISR and a task,
   use `std::atomic` or a critical section; use `volatile` for memory-mapped hardware.

> **Note:** C++20 deprecated some uses of `volatile` that hide read-modify-write, such as `reg++` and
> `reg += 1` on a volatile object, and GCC warns about them (`-Wvolatile`). The bitwise compound assignments
> `|=`, `&=` and `^=`, used everywhere in register code, were un-deprecated by C++23 and do not warn.
> Writing `reg = reg | mask;` makes the read and the write explicit either way.

## Fixed-width integers

`int` is at least 16 bits. On 8-bit AVR and 16-bit MSP430 targets it **is** 16 bits; on Cortex-M it is 32.
Register code and protocol code need exact widths, so embedded C++ uses `<cstdint>`:

| Type | Meaning |
| --- | --- |
| `std::uint8_t`, `std::uint16_t`, `std::uint32_t`, `std::uint64_t` | exactly that many bits, unsigned |
| `std::int8_t` ... `std::int64_t` | exactly that many bits, two's complement |
| `std::uint_fast16_t` | the fastest type with at least 16 bits (often 32 on Cortex-M) |
| `std::uint_least8_t` | the smallest type with at least 8 bits |
| `std::uintptr_t` | an unsigned integer wide enough to hold a pointer |

## Integer promotion: arithmetic is never done in small types

Before any arithmetic, operands smaller than `int` (`std::uint8_t`, `std::int16_t`, `char`, `bool`) are
**promoted** to `int` (or to `unsigned int` if `int` cannot hold all their values, which happens to
`std::uint16_t` on a 16-bit-`int` target). Then the **usual arithmetic conversions** bring both operands to
a common type; if one is unsigned and at least as wide as `int`, the signed one is converted to unsigned.
This produces surprises:

```cpp run warns
#include <cstdint>
#include <cstdio>
#include <type_traits>

int main() {
    std::uint8_t a = 200, b = 100;
    auto sum = a + b;                       // int, not uint8_t
    static_assert(std::is_same_v<decltype(sum), int>);
    std::printf("a + b = %d\n", sum);       // 300, no wraparound
    std::uint8_t wrapped = static_cast<std::uint8_t>(a + b);
    std::printf("stored in uint8_t = %u\n", static_cast<unsigned>(wrapped));

    std::uint8_t mask = 0x0F;
    std::printf("~mask = 0x%X\n", static_cast<unsigned>(~mask));   // promoted first: 0xFFFFFFF0
    std::printf("~mask == 0xF0? %s\n", (~mask == 0xF0) ? "yes" : "no");
    std::printf("uint8_t(~mask) == 0xF0? %s\n", (static_cast<std::uint8_t>(~mask) == 0xF0) ? "yes" : "no");

    std::uint16_t x = 60000, y = 60000;
    std::uint32_t good = static_cast<std::uint32_t>(x) * y;   // widen BEFORE multiplying
    std::printf("60000 * 60000 = %u\n", static_cast<unsigned>(good));

    std::uint32_t bit31 = 1u << 31;          // 1u, not 1
    std::printf("1u << 31 = 0x%08X\n", static_cast<unsigned>(bit31));
}
```

```output
a + b = 300
stored in uint8_t = 44
~mask = 0xFFFFFFF0
~mask == 0xF0? no
uint8_t(~mask) == 0xF0? yes
60000 * 60000 = 3600000000
1u << 31 = 0x80000000
```

GCC even warns about the `~mask == 0xF0` line ("comparison of promoted bitwise complement of an unsigned
value with constant"), which is why this example is marked as one that warns. Each line hides a real bug
pattern:

- **`~` on a small type** gives a wide value with all the high bits set. Comparing it to an 8-bit constant
  fails; storing it back into the small type is fine.
- **`x * y` with two `std::uint16_t`**: both promote to (signed) `int`, and `60000 * 60000` overflows a
  32-bit `int`. Signed overflow is **undefined behavior**, even though both operands were unsigned. The
  cast to `std::uint32_t` before multiplying is required, not cosmetic.
- **`1 << 31`**: `1` is an `int`. Before C++20 this was undefined behavior; C++20 defines it (giving
  `INT_MIN`), but it is still undefined in C and still a negative `int`. Write `1u << n` for register bits.
- **Shifting by the width or more** (`x << 32` for a 32-bit `x`) is undefined behavior in every version.
  On ARM the hardware happens to give 0; on x86 it shifts by `n % 32`. Guard field widths of 32 explicitly.
- **Signed meets unsigned**: `-1 < 1u` is **false**, because `-1` converts to `0xFFFFFFFF`. `-Wall` enables
  `-Wsign-compare` for C++ and warns about this comparison; take the warning seriously.

> **Pitfall:** The same source can behave differently on a 16-bit-`int` target. `std::uint16_t a = 0xFFFF;
> a + 1` is `0x10000` on Cortex-M (an `int`) and `0` on AVR (an `unsigned int` with 16 bits). Code meant to
> be portable casts to the width it means: `static_cast<std::uint16_t>(a + 1)`.

## Conversions are defined, overflow is not

Converting an integer to an **unsigned** type is always defined: the value is reduced modulo 2^N. Since
C++20, converting to a **signed** type that cannot hold the value is also defined (modulo 2^N, which means
the bit pattern is reinterpreted as two's complement). What stays undefined is **arithmetic overflow** of
signed types. So `static_cast<std::int8_t>(200)` is `-56` and fine; `std::int32_t big = INT32_MAX; big + 1`
is undefined.

:::quiz
`volatile std::uint32_t* const REG = ...;` The main loop runs `*REG |= 0x4;` and an interrupt handler runs
`*REG |= 0x1;`. Which statement is true?

- [ ] `volatile` makes `|=` atomic, so both bits always end up set
- [x] If the interrupt fires between the load and the store of the main loop's `|=`, the interrupt's bit can be lost
- [ ] The compiler may skip the main loop's write if it never reads `*REG` again
- [ ] The interrupt handler's write is reordered after the main loop's write

`volatile` forces every access to happen, but `|=` is still three steps: load, OR, store. An interrupt that
runs between the load and the store has its update overwritten by the stale value.
:::

:::quiz
On Cortex-M (32-bit `int`), what is the type and value of `a - b` with `std::uint8_t a = 1, b = 2;`?

- [ ] `std::uint8_t`, 255
- [ ] `unsigned int`, 4294967295
- [x] `int`, -1
- [ ] It is undefined behavior

Both operands are promoted to `int` before the subtraction, so the result is the `int` value `-1`. Store it
into a `std::uint8_t` and you get 255.
:::

:::exercise Reinterpreting register values {easy}
A debugger shows registers as 32-bit hex values, but the field you care about may be a signed byte, an
unsigned half-word and so on. Print each value under several interpretations, using **casts** (no manual
two's complement arithmetic needed).

**Input:** 32-bit values in hex, one per line, with a `0x` prefix.

**Output:** for each, `0xXXXXXXXX u8=A i8=B u16=C i16=D i32=E`, where the hex is 8 uppercase digits, `u8`
and `i8` interpret the low 8 bits as unsigned and signed, `u16` and `i16` the low 16 bits, and `i32` all
32 bits as signed.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string text;
    while (std::cin >> text) {
        std::uint32_t v = static_cast<std::uint32_t>(std::stoul(text, nullptr, 16));
        // print it 5 ways
        std::cout << v << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    std::string text;
    while (std::cin >> text) {
        std::uint32_t v = static_cast<std::uint32_t>(std::stoul(text, nullptr, 16));
        std::printf("0x%08X u8=%u i8=%d u16=%u i16=%d i32=%ld\n", static_cast<unsigned>(v),
                    static_cast<unsigned>(static_cast<std::uint8_t>(v)), static_cast<int>(static_cast<std::int8_t>(v)),
                    static_cast<unsigned>(static_cast<std::uint16_t>(v)), static_cast<int>(static_cast<std::int16_t>(v)),
                    static_cast<long>(static_cast<std::int32_t>(v)));
    }
}
```

```hint
`static_cast<std::int8_t>(v)` keeps the low 8 bits and reinterprets them as signed (defined since C++20).
Then cast to `int` before printing, or `std::cout` prints an `std::int8_t` as a character.
```

```stdin
0x000000FF
0x12345678
0xFFFFFFFF
```

```expected
0x000000FF u8=255 i8=-1 u16=255 i16=255 i32=255
0x12345678 u8=120 i8=120 u16=22136 i16=22136 i32=305419896
0xFFFFFFFF u8=255 i8=-1 u16=65535 i16=-1 i32=-1
```

```stdin
0x00000000
0x80000080
0x7FFF8000
```

```expected hidden
0x00000000 u8=0 i8=0 u16=0 i16=0 i32=0
0x80000080 u8=128 i8=-128 u16=128 i16=128 i32=-2147483520
0x7FFF8000 u8=0 i8=0 u16=32768 i16=-32768 i32=2147450880
```
:::

:::exercise Scaling ADC readings {medium}
An ADC returns a raw count; firmware converts it to millivolts at the sensor input, which sits behind a
resistor divider. The intermediate products overflow 32 bits for realistic values, so choose your types
deliberately.

**Input:** the first line is `vref VREF bits BITS divider NUM DEN`: the reference voltage in millivolts
(up to 5000), the ADC resolution (8 to 24 bits) and the divider ratio `NUM/DEN` (the input voltage is
`NUM/DEN` times the voltage at the ADC pin; both up to 1,000,000). Each following line is a raw reading.

**Rules:** with `FULL = 2^BITS - 1`, a reading greater than `FULL` prints `RAW: out of range`. Otherwise
the input voltage is `RAW * VREF * NUM / (FULL * DEN)` millivolts, rounded to the nearest integer with
halves rounded up. Compute it exactly in integer arithmetic (the numerator fits in 64 bits for the stated
limits) and print `RAW: MV mV`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    unsigned vref, bits, num, den;
    std::cin >> w >> vref >> w >> bits >> w >> num >> den;
    unsigned raw;
    while (std::cin >> raw) {
        unsigned full = (1u << bits) - 1;
        std::cout << raw << ": " << raw / full * vref * num / den << " mV\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string w;
    std::uint64_t vref, bits, num, den;
    std::cin >> w >> vref >> w >> bits >> w >> num >> den;
    const std::uint64_t full = (std::uint64_t{1} << bits) - 1;
    std::uint64_t raw;
    while (std::cin >> raw) {
        if (raw > full) { std::cout << raw << ": out of range\n"; continue; }
        const std::uint64_t numer = raw * vref * num;
        const std::uint64_t denom = full * den;
        std::cout << raw << ": " << (2 * numer + denom) / (2 * denom) << " mV\n";
    }
}
```

```hint
Multiply everything in the numerator first, in `std::uint64_t`, then divide once. Dividing `RAW / FULL`
first gives 0 for every reading below full scale.
```

```hint
Round half up for a positive fraction `n / d`: `(2 * n + d) / (2 * d)`.
```

```stdin
vref 3300 bits 12 divider 1 1
0
4095
2048
1000
4096
```

```expected
0: 0 mV
4095: 3300 mV
2048: 1650 mV
1000: 806 mV
4096: out of range
```

```stdin
vref 3300 bits 16 divider 11 1
65535
32768
12345
```

```expected
65535: 36300 mV
32768: 18150 mV
12345: 6838 mV
```

```stdin
vref 5000 bits 24 divider 1000000 3
16777215
8388608
1
```

```expected hidden
16777215: 1666666667 mV
8388608: 833333383 mV
1: 99 mV
```
:::
