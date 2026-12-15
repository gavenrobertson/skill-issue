---
title: Bit Manipulation
summary: Day 1. Set, clear, toggle and test, masks and register fields, popcount, power-of-two and lowest-set-bit tricks, reversing bits, swapping nibbles and rotating, with the edge cases interviewers probe and the spoken answers they expect.
---

Almost every embedded interview opens with bits. The questions are short ("set bit 5 of this register",
"count the ones", "is it a power of two?"), so the bar is high: the interviewer expects correct code on the
first try, **unsigned** types, no undefined shifts, and a one-sentence explanation of why it works. Today
you drill the whole family until it is automatic.

## The four single-bit operations

```cpp
reg |=  (1u << n);          // set bit n
reg &= ~(1u << n);          // clear bit n
reg ^=  (1u << n);          // toggle bit n
bool on = (reg >> n) & 1u;  // test bit n   (or: (reg & (1u << n)) != 0)
```

Three details separate a good answer from a weak one:

- **`1u`, not `1`.** `1` is a signed `int`; `1 << 31` gives a negative number (and was undefined before
  C++20, still is in C). With `1u` every bit position up to 31 is a plain unsigned value. For a 64-bit
  register write `std::uint64_t{1} << n` or `1ull << n`: `1u << 40` is undefined because `1u` is only
  32 bits wide.
- **Clear needs the complement of the mask**, not a shifted zero. `reg &= (0 << n)` clears everything.
- **Testing returns 0 or 1, or zero/non-zero.** `reg & (1u << 7)` is `128`, not `1`. Storing that in a
  `std::uint8_t` is fine, but in a `bool` field of a packed struct or a comparison `== 1` it is a bug.

In C code you will see macros like `#define BIT(n) (1u << (n))`. The parentheses are not decoration: they
are the difference between correct code and the quiz below.

:::quiz
A codebase defines `#define BIT(n) 1u << n` (no parentheses). What does `reg &= ~BIT(2);` do?

- [ ] Clears bit 2 only
- [x] Clears bits 0, 1 and 2
- [ ] Clears every bit except bit 2
- [ ] It does not compile

It expands to `reg &= ~1u << 2;`. Unary `~` binds tighter than `<<`, so this is `(~1u) << 2`, which is
`0xFFFFFFF8`: bits 0, 1 and 2 are clear in the mask, so all three get cleared. Always write
`#define BIT(n) (1u << (n))`, or better, a `constexpr` function.
:::

:::quiz
Which line correctly **clears** bit 3 of `std::uint32_t reg` and leaves every other bit unchanged?

- [ ] `reg &= (0u << 3);`
- [ ] `reg |= ~(1u << 3);`
- [x] `reg &= ~(1u << 3);`
- [ ] `reg ^= (1u << 3);`

`~(1u << 3)` is all ones except bit 3, so AND-ing keeps every bit except bit 3. `0u << 3` is just 0 and
wipes the register; the `|=` version sets almost every bit; XOR toggles, which only clears the bit if it
was already set.
:::

## Masks and multi-bit fields

A **field** is a group of adjacent bits: "bits 8 to 10 select the clock prescaler". With position `pos` and
width `w`:

```cpp
const std::uint32_t mask = ((1u << w) - 1u) << pos;   // w ones, moved into place (needs w < 32)
std::uint32_t value = (reg & mask) >> pos;            // extract
reg = (reg & ~mask) | ((value << pos) & mask);        // insert: clear the field, then OR the new value
```

Every part of the insert is load-bearing:

1. **Clear first.** OR-ing `0b01` into a field that holds `0b10` gives `0b11`.
2. **Mask the shifted value.** If the caller passes a value wider than the field, `value << pos` spills
   into the neighbouring field. `& mask` truncates it (or assert that it fits, which is usually better).
3. **Full-width fields.** `1u << 32` is undefined, so `w == 32` needs its own branch:
   `w >= 32 ? 0xFFFFFFFFu : (1u << w) - 1u`.

```cpp run
#include <cstdint>
#include <cstdio>

constexpr std::uint32_t ones(unsigned w) { return w >= 32 ? 0xFFFFFFFFu : (1u << w) - 1u; }

constexpr std::uint32_t get_field(std::uint32_t reg, unsigned pos, unsigned w) {
    return (reg >> pos) & ones(w);
}

constexpr std::uint32_t set_field(std::uint32_t reg, unsigned pos, unsigned w, std::uint32_t v) {
    const std::uint32_t mask = ones(w) << pos;
    return (reg & ~mask) | ((v << pos) & mask);
}

int main() {
    std::uint32_t cr = 0;
    cr |= 1u << 0;                    // EN
    cr |= 1u << 4;                    // IRQ enable
    cr = set_field(cr, 8, 3, 5);      // prescaler (bits 8-10) = 5
    std::printf("cr        = 0x%08X\n", static_cast<unsigned>(cr));
    std::printf("prescaler = %u\n", static_cast<unsigned>(get_field(cr, 8, 3)));
    cr = set_field(cr, 8, 3, 2);      // replace, not merge
    std::printf("prescaler = %u\n", static_cast<unsigned>(get_field(cr, 8, 3)));
    cr = set_field(cr, 8, 3, 9);      // 0b1001 is too wide: truncated to 0b001
    std::printf("cr        = 0x%08X\n", static_cast<unsigned>(cr));
    std::printf("whole reg = 0x%08X\n", static_cast<unsigned>(get_field(cr, 0, 32)));
    static_assert(set_field(0, 28, 4, 0xF) == 0xF0000000u);
}
```

```output
cr        = 0x00000511
prescaler = 5
prescaler = 2
cr        = 0x00000111
whole reg = 0x00000111
```

:::quiz
What does this print?

```cpp
std::uint32_t reg = 0xABCD1234;
std::printf("%X\n", static_cast<unsigned>((reg >> 12) & 0xFu));
```

- [ ] `4`
- [x] `1`
- [ ] `D`
- [ ] `1234`

Shifting right by 12 drops the low three hex digits (`234`), leaving `0xABCD1`; `& 0xF` keeps the lowest
nibble, `1`. Each hex digit is 4 bits, so "shift by 12" means "skip three digits".
:::

:::quiz
Spot the bug: `reg = (reg & ~(0x7u << 8)) | (mode << 8);` sets the 3-bit MODE field. The caller passes
`mode = 12`. What happens?

- [ ] MODE becomes 12
- [ ] MODE becomes 0 because 12 does not fit
- [x] MODE becomes 4 and bit 11, in the neighbouring field, gets set
- [ ] The register is unchanged

`12` is `0b1100`. Shifted by 8 it sets bits 10 and 11. Bit 10 is the top of MODE (so MODE reads `0b100`,
which is 4) and bit 11 belongs to whatever field is next. Mask the value (`(mode << 8) & (0x7u << 8)`) or
assert that it fits.
:::

## Hardware registers: read-modify-write is not atomic

On a real MCU `reg` is a `volatile std::uint32_t` at a fixed address, and `reg |= x` is three instructions:
load, OR, store. If an interrupt modifies the same register between the load and the store, its change is
lost. Interviewers love to ask "what's wrong with `GPIOA->ODR |= 1u << 5;` if an ISR also writes ODR?"
The answers they want: disable interrupts around it (a critical section), use an atomic hardware
alternative such as STM32's set/reset register (`GPIOA->BSRR = 1u << 5;` sets, `1u << (5 + 16)` resets,
with a single store), or bit-banding on Cortex-M3/M4. Day 4 covers `volatile` in depth.

:::quiz
An interviewer asks why STM32 GPIO has a separate `BSRR` (bit set/reset) register when you could just
write `ODR |= mask`. What do they want to hear?

- [ ] `BSRR` is faster because it is closer to the CPU
- [x] A write to `BSRR` changes only the chosen pins in one store, so there is no read-modify-write that an interrupt can corrupt
- [ ] `ODR` is read-only
- [ ] `BSRR` avoids the need for `volatile`

`|=` on `ODR` is load, modify, store; an ISR that changes another pin in between gets its change
overwritten. Writing a `1` to a `BSRR` bit sets (or resets) exactly that pin and writing `0` does nothing,
so a single store is enough and it is interrupt-safe. You still need `volatile`.
:::

## The classic tricks

For an unsigned `x`:

| Expression | Result | Why it works |
| --- | --- | --- |
| `x & (x - 1)` | `x` with its lowest set bit cleared | `x - 1` flips the lowest `1` and every `0` below it |
| `x & (0u - x)` | only the lowest set bit | two's complement negation keeps the lowest `1` and flips everything above |
| `x != 0 && (x & (x - 1)) == 0` | `x` is a power of two | exactly one bit is set |
| `x \| (x + 1)` | lowest `0` bit set | the mirror image of the first row |
| `(x + (a - 1)) & ~(a - 1)` | `x` rounded up to a multiple of `a` (a power of two) | used for alignment, buffer sizes |

**Popcount** (count set bits) has three answers, and naming all three is the senior version:

- **Kernighan's loop**: `for (n = 0; x; ++n) x &= x - 1;` runs once per set bit.
- **Lookup table**: 256 entries, one per byte, four lookups for 32 bits. Fast but costs 256 bytes of flash.
- **Hardware / standard library**: C++20 `std::popcount(x)` (and `__builtin_popcount` in GCC) compiles to a
  single instruction where one exists. Cortex-M has no popcount instruction, so it becomes a short
  bit-parallel sequence; mention that if asked about cost.

The bit-parallel ("SWAR") version is worth recognizing, since interviewers sometimes write it on the board
and ask what it does:

```cpp
x = x - ((x >> 1) & 0x55555555u);                  // 2-bit sums
x = (x & 0x33333333u) + ((x >> 2) & 0x33333333u);  // 4-bit sums
x = (x + (x >> 4)) & 0x0F0F0F0Fu;                  // 8-bit sums
return (x * 0x01010101u) >> 24;                    // add the four bytes in the top byte
```

```cpp run
#include <bit>
#include <cstdint>
#include <cstdio>

int popcount_kernighan(std::uint32_t x) {
    int n = 0;
    for (; x != 0; x &= x - 1) ++n;   // clears one set bit per iteration
    return n;
}

int popcount_swar(std::uint32_t x) {
    x = x - ((x >> 1) & 0x55555555u);
    x = (x & 0x33333333u) + ((x >> 2) & 0x33333333u);
    x = (x + (x >> 4)) & 0x0F0F0F0Fu;
    return static_cast<int>((x * 0x01010101u) >> 24);
}

bool is_pow2(std::uint32_t x) { return x != 0 && (x & (x - 1)) == 0; }

int main() {
    const std::uint32_t vals[] = {0, 1, 0x80u, 0xF0F0u, 0xFFFFFFFFu, 96};
    for (std::uint32_t v : vals) {
        std::printf("0x%08X pop=%d/%d/%d pow2=%d lowbit=0x%X\n", static_cast<unsigned>(v),
                    popcount_kernighan(v), popcount_swar(v), std::popcount(v), is_pow2(v) ? 1 : 0,
                    static_cast<unsigned>(v & (0u - v)));
    }
}
```

```output
0x00000000 pop=0/0/0 pow2=0 lowbit=0x0
0x00000001 pop=1/1/1 pow2=1 lowbit=0x1
0x00000080 pop=1/1/1 pow2=1 lowbit=0x80
0x0000F0F0 pop=8/8/8 pow2=0 lowbit=0x10
0xFFFFFFFF pop=32/32/32 pow2=0 lowbit=0x1
0x00000060 pop=2/2/2 pow2=0 lowbit=0x20
```

:::quiz
A candidate writes `bool is_pow2(unsigned x) { return (x & (x - 1)) == 0; }`. What is wrong?

- [ ] Nothing, it is the standard answer
- [x] It returns `true` for `x = 0`
- [ ] It returns `false` for `x = 1`
- [ ] `x - 1` is undefined behavior when `x = 0`

For `x = 0`, `x - 1` wraps to `0xFFFFFFFF` (unsigned wraparound is defined), and `0 & anything` is 0, so the
function claims 0 is a power of two. Add `x != 0 &&`. Interviewers ask about this edge case almost every
time.
:::

:::quiz
What is `x & (0u - x)` for `x = 40`?

- [ ] `40`
- [ ] `32`
- [x] `8`
- [ ] `2`

40 is `0b101000`. The lowest set bit is bit 3, worth 8. (Written `x & -x` on an unsigned type it means the
same thing; on a signed `int` it overflows for `INT_MIN`.)
:::

:::quiz
How many times does the loop body run in Kernighan's popcount `for (; x; x &= x - 1) ++n;` for
`x = 0x80000001`?

- [ ] 32
- [ ] 31
- [x] 2
- [ ] 1

Each iteration clears exactly one set bit, so the loop runs once per set bit, here 2. That is the whole
point of the trick compared to testing all 32 positions.
:::

## Reverse, swap nibbles, rotate

These three show up as "write a function that..." questions.

**Swap the nibbles of a byte**: `static_cast<std::uint8_t>((b << 4) | (b >> 4))`. The cast matters: `b`
promotes to `int`, so `b << 4` has bits above bit 7 that must be dropped.

**Reverse the bits of a 32-bit word.** The loop version is fine to start with
(`r = (r << 1) | (x & 1); x >>= 1;` 32 times). The follow-up is "do it in O(log n) steps": swap adjacent
bits, then adjacent pairs, then nibbles, then bytes, then half-words. A 256-entry table per byte is the
other answer.

**Rotate.** `(x << n) | (x >> (32 - n))` is the textbook answer and has a bug: for `n = 0` it shifts by 32,
which is undefined. Mask the count: `(x << (n & 31)) | (x >> ((32 - n) & 31))`, which compilers turn into
a single `ROR` instruction. C++20 has `std::rotl` / `std::rotr`.

```cpp run
#include <cstdint>
#include <cstdio>

std::uint32_t reverse_bits(std::uint32_t x) {
    x = ((x >> 1) & 0x55555555u) | ((x & 0x55555555u) << 1);   // swap adjacent bits
    x = ((x >> 2) & 0x33333333u) | ((x & 0x33333333u) << 2);   // swap pairs
    x = ((x >> 4) & 0x0F0F0F0Fu) | ((x & 0x0F0F0F0Fu) << 4);   // swap nibbles
    x = ((x >> 8) & 0x00FF00FFu) | ((x & 0x00FF00FFu) << 8);   // swap bytes
    return (x >> 16) | (x << 16);                              // swap half-words
}

std::uint8_t swap_nibbles(std::uint8_t b) { return static_cast<std::uint8_t>((b << 4) | (b >> 4)); }

std::uint32_t rotl(std::uint32_t x, unsigned n) {
    return (x << (n & 31)) | (x >> ((32 - n) & 31));            // safe for n = 0 and n >= 32
}

int main() {
    std::printf("reverse(0x00000001) = 0x%08X\n", static_cast<unsigned>(reverse_bits(0x00000001u)));
    std::printf("reverse(0x12345678) = 0x%08X\n", static_cast<unsigned>(reverse_bits(0x12345678u)));
    std::printf("swap_nibbles(0xA7)  = 0x%02X\n", static_cast<unsigned>(swap_nibbles(0xA7)));
    std::printf("rotl(0x80000001, 1) = 0x%08X\n", static_cast<unsigned>(rotl(0x80000001u, 1)));
    std::printf("rotl(0x12345678, 0) = 0x%08X\n", static_cast<unsigned>(rotl(0x12345678u, 0)));
    std::printf("rotl(0x12345678, 36) = 0x%08X\n", static_cast<unsigned>(rotl(0x12345678u, 36)));
}
```

```output
reverse(0x00000001) = 0x80000000
reverse(0x12345678) = 0x1E6A2C48
swap_nibbles(0xA7)  = 0x7A
rotl(0x80000001, 1) = 0x00000003
rotl(0x12345678, 0) = 0x12345678
rotl(0x12345678, 36) = 0x23456781
```

:::quiz
What is the 8-bit rotate-left by 1 of `0x81`?

- [ ] `0x02`
- [x] `0x03`
- [ ] `0x102`
- [ ] `0xC0`

`0x81` is `1000'0001`. Rotating left moves the top bit around to the bottom: `0000'0011`, which is `0x03`.
A plain shift would give `0x02` (and `0x102` before truncating to 8 bits).
:::

:::quiz
A candidate writes `std::uint32_t rotr(std::uint32_t x, unsigned n) { return (x >> n) | (x << (32 - n)); }`
for `n` in `0..31`. Which input breaks it?

- [x] `n = 0`
- [ ] `n = 1`
- [ ] `n = 16`
- [ ] `n = 31`

With `n = 0` the second shift is `x << 32`: shifting by the width of the type is undefined behavior. On x86
the hardware masks the count, so `x << 32` acts like `x << 0` and the result happens to look right, which
is why the bug survives testing on a PC. Mask the count with `& 31`.
:::

:::quiz
What does this print?

```cpp
std::uint8_t b = 0xA7;
auto s = (b << 4) | (b >> 4);
std::printf("0x%X\n", static_cast<unsigned>(s));
```

- [ ] `0x7A`
- [x] `0xA7A`
- [ ] `0x70`
- [ ] `0xA70A`

`b` promotes to `int` before shifting, so `b << 4` is `0xA70` with nothing cut off, and OR-ing `0xA` gives
`0xA7A`. `auto` deduces `int`. Casting to `std::uint8_t` (or masking with `0xFF`) is what drops the high
nibble and gives `0x7A`.
:::

:::quiz
The "XOR swap" `a ^= b; b ^= a; a ^= b;` is used in a function `void swap(int& a, int& b)`. What happens if
it is called as `swap(v[i], v[j])` with `i == j`?

- [ ] The element is unchanged
- [x] The element becomes 0
- [ ] It is a compile error
- [ ] The element is doubled

When `a` and `b` are the same object, the first line computes `x ^ x = 0`, and it stays 0 from then on.
The XOR swap is a party trick: it is slower than a temporary on any modern CPU and breaks on aliasing. Say
so if asked.
:::

## Interview answers

Short, spoken answers you can give without code:

- **"How do you set, clear and toggle a bit?"** "OR with `1u << n` to set, AND with the complement to clear,
  XOR to toggle. I use an unsigned literal so bit 31 is safe, and on a hardware register I remember that
  `|=` is a read-modify-write, which is not atomic with respect to interrupts."
- **"How do you check whether a number is a power of two?"** "`x && !(x & (x - 1))`: subtracting one flips
  the lowest set bit and everything below it, so the AND is zero only if there was exactly one bit. The
  `x &&` handles zero. In C++20 there's `std::has_single_bit`."
- **"Fastest way to count set bits?"** "Use the hardware instruction through `std::popcount` or
  `__builtin_popcount`. Without one, Kernighan's loop costs one iteration per set bit, a byte lookup table
  trades 256 bytes of flash for four lookups, and the SWAR version is constant time with no table."
- **"How would you reverse the bits of a word?"** "A loop that shifts bits out of one end and into the
  other is O(32). The faster way swaps progressively larger groups with masks, five steps for 32 bits. Or
  a byte lookup table. Some cores have an instruction for it, like `RBIT` on Cortex-M3 and up."

## Exercises

:::exercise Register bit commands {easy}
Simulate a 32-bit control register that starts at 0.

**Input:** one command per line:

- `set N`, `clear N`, `toggle N`: change bit `N` (`0 <= N <= 31`), print nothing.
- `test N`: print `bit N = B` where `B` is `0` or `1`.
- `print`: print the register as `0x` followed by 8 uppercase hex digits.

```cpp starter
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    std::uint32_t reg = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "print") {
            std::printf("0x%08X\n", static_cast<unsigned>(reg));
            continue;
        }
        unsigned n;
        std::cin >> n;
        // TODO: set, clear, toggle, test
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    std::uint32_t reg = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "print") {
            std::printf("0x%08X\n", static_cast<unsigned>(reg));
            continue;
        }
        unsigned n;
        std::cin >> n;
        const std::uint32_t bit = 1u << n;
        if (cmd == "set") reg |= bit;
        else if (cmd == "clear") reg &= ~bit;
        else if (cmd == "toggle") reg ^= bit;
        else if (cmd == "test") std::printf("bit %u = %u\n", n, static_cast<unsigned>((reg >> n) & 1u));
    }
}
```

```hint
Build the mask once with `1u << n`. Clearing uses `&= ~mask`.
```

```stdin
set 0
set 5
print
test 5
test 4
toggle 0
toggle 4
print
clear 5
print
```

```expected
0x00000021
bit 5 = 1
bit 4 = 0
0x00000030
0x00000010
```

```stdin
set 31
test 31
print
toggle 31
toggle 30
clear 0
print
```

```expected hidden
bit 31 = 1
0x80000000
0x40000000
```

```checks
must << :: Build the bit mask with a shift.
```
:::

:::exercise Bit tricks toolkit {medium}
Implement the classic bit functions yourself, the way an interviewer asks for them (no `<bit>` functions
and no compiler builtins).

**Input:** one query per line. `X` is a 32-bit value written in hex with a `0x` prefix; `N` is a decimal
number from 0 to 1000.

| Query | Output |
| --- | --- |
| `pop X` | the number of set bits, in decimal |
| `low X` | the lowest set bit as a value, `0x` + 8 uppercase hex digits (`0x00000000` for 0) |
| `pow2 X` | `yes` if `X` is a power of two, otherwise `no` |
| `rev X` | `X` with its 32 bits reversed, as `0x` + 8 hex digits |
| `swapnib X` | `X` with the two nibbles of **each byte** swapped, as `0x` + 8 hex digits |
| `rotl X N`, `rotr X N` | `X` rotated left / right by `N` positions (`N` may exceed 31), as `0x` + 8 hex digits |

**Example:** `swapnib 0x12345678` prints `0x21436587`.

```cpp starter
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    std::string q, hex;
    while (std::cin >> q >> hex) {
        std::uint32_t x = static_cast<std::uint32_t>(std::stoul(hex, nullptr, 16));
        unsigned n = 0;
        if (q == "rotl" || q == "rotr") std::cin >> n;
        // TODO: answer the query
        std::printf("0x%08X\n", static_cast<unsigned>(x));
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

int pop(std::uint32_t x) {
    int n = 0;
    for (; x != 0; x &= x - 1) ++n;
    return n;
}

std::uint32_t rev(std::uint32_t x) {
    x = ((x >> 1) & 0x55555555u) | ((x & 0x55555555u) << 1);
    x = ((x >> 2) & 0x33333333u) | ((x & 0x33333333u) << 2);
    x = ((x >> 4) & 0x0F0F0F0Fu) | ((x & 0x0F0F0F0Fu) << 4);
    x = ((x >> 8) & 0x00FF00FFu) | ((x & 0x00FF00FFu) << 8);
    return (x >> 16) | (x << 16);
}

std::uint32_t rotl(std::uint32_t x, unsigned n) {
    n &= 31;
    return (x << n) | (x >> ((32 - n) & 31));
}

int main() {
    std::string q, hex;
    while (std::cin >> q >> hex) {
        std::uint32_t x = static_cast<std::uint32_t>(std::stoul(hex, nullptr, 16));
        unsigned n = 0;
        if (q == "rotl" || q == "rotr") std::cin >> n;
        std::uint32_t r = 0;
        if (q == "pop") { std::printf("%d\n", pop(x)); continue; }
        if (q == "pow2") { std::printf("%s\n", (x != 0 && (x & (x - 1)) == 0) ? "yes" : "no"); continue; }
        if (q == "low") r = x & (0u - x);
        else if (q == "rev") r = rev(x);
        else if (q == "swapnib") r = ((x & 0x0F0F0F0Fu) << 4) | ((x >> 4) & 0x0F0F0F0Fu);
        else if (q == "rotl") r = rotl(x, n);
        else if (q == "rotr") r = rotl(x, 32 - (n & 31));
        std::printf("0x%08X\n", static_cast<unsigned>(r));
    }
}
```

```hint
Swapping the nibbles of every byte at once: take the low nibbles with `x & 0x0F0F0F0F` and move them up by
4, take the high nibbles with `(x >> 4) & 0x0F0F0F0F`, and OR the two.
```

```hint
Rotating right by `n` is rotating left by `32 - n`. Reduce `n` modulo 32 first, and make sure a rotate by 0
never shifts by 32.
```

```stdin
pop 0xF0F0F0F0
low 0x00000028
pow2 0x00000040
pow2 0x00000060
rev 0x00000001
swapnib 0x12345678
rotl 0x80000001 1
rotr 0x00000003 1
```

```expected
16
0x00000008
yes
no
0x80000000
0x21436587
0x00000003
0x80000001
```

```stdin
pop 0x00000000
low 0x00000000
pow2 0x00000000
pow2 0x80000000
rev 0x12345678
rotl 0x12345678 0
rotr 0x12345678 32
rotl 0x12345678 36
rotr 0xDEADBEEF 1000
swapnib 0xFFFF0000
```

```expected hidden
0
0x00000000
no
yes
0x1E6A2C48
0x12345678
0x12345678
0x23456781
0xEFDEADBE
0xFFFF0000
```

```checks
mustnot std::(popcount|rotl|rotr|has_single_bit|countr_zero|bit_floor) :: Write the bit tricks yourself; that is the interview question.
mustnot __builtin :: Write the bit tricks yourself, without compiler builtins.
```
:::

:::exercise Signals in a CAN frame {hard}
A CAN frame carries up to 8 data bytes, and a database (a DBC file) describes **signals** packed into them
at arbitrary bit positions: "engine speed starts at bit 12 and is 16 bits long". Write the packer and
unpacker that firmware generates from such a database.

The frame is 8 bytes, all zero at the start. Bit `k` of the frame (`0 <= k <= 63`) is bit `k % 8` of byte
`k / 8` (the little-endian "Intel" layout), and a signal of length `LEN` starting at bit `START` occupies
bits `START` to `START + LEN - 1`, least significant bit first.

**Input:** one command per line, with `1 <= LEN <= 64` and `START + LEN <= 64`:

- `set START LEN VALUE`: store the decimal `VALUE` (between `-2^63` and `2^63 - 1`). A non-negative value
  fits if it is below `2^LEN`; a negative value fits if it is at least `-2^(LEN-1)` and is stored in two's
  complement. Every value fits when `LEN = 64`. If it does not fit, print
  `error: VALUE does not fit in LEN bits` and change nothing. Other bits of the frame never change.
- `getu START LEN`: print the signal as an unsigned decimal number.
- `gets START LEN`: print the signal as a signed (two's complement) decimal number.
- `dump`: print the 8 bytes, byte 0 first, as 2-digit uppercase hex separated by single spaces.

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
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

std::uint64_t ones(unsigned len) { return len >= 64 ? ~std::uint64_t{0} : (std::uint64_t{1} << len) - 1; }

int main() {
    std::uint64_t frame = 0;   // bit k of the frame is bit k of this integer
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "dump") {
            for (int i = 0; i < 8; ++i)
                std::printf("%s%02X", i ? " " : "", static_cast<unsigned>((frame >> (8 * i)) & 0xFF));
            std::printf("\n");
            continue;
        }
        unsigned start, len;
        std::cin >> start >> len;
        const std::uint64_t mask = ones(len);
        if (cmd == "set") {
            std::string text;
            std::cin >> text;
            const long long v = std::stoll(text);
            bool fits = true;
            if (len < 64) {
                if (v >= 0) fits = static_cast<std::uint64_t>(v) <= mask;
                else fits = v >= -(1LL << (len - 1));
            }
            if (!fits) {
                std::printf("error: %s does not fit in %u bits\n", text.c_str(), len);
                continue;
            }
            const std::uint64_t raw = static_cast<std::uint64_t>(v) & mask;
            frame = (frame & ~(mask << start)) | (raw << start);
        } else {
            std::uint64_t raw = (frame >> start) & mask;
            if (cmd == "getu") {
                std::printf("%llu\n", static_cast<unsigned long long>(raw));
            } else {
                if (len < 64 && ((raw >> (len - 1)) & 1)) raw |= ~mask;   // sign-extend
                std::printf("%lld\n", static_cast<long long>(static_cast<std::int64_t>(raw)));
            }
        }
    }
}
```

```hint
Treat the 8 bytes as one `std::uint64_t` whose bit `k` is frame bit `k`; then a signal is just a field.
Only `dump` needs to think about bytes.
```

```hint
The full-width case `LEN = 64` needs its own mask: `(1ULL << 64)` is undefined.
```

```hint
To sign-extend a `LEN`-bit value, check bit `LEN - 1`; if it is set, OR in `~mask` to fill the bits above
with ones, then convert to `std::int64_t` (defined since C++20).
```

```stdin
set 0 8 171
set 12 16 3000
set 28 4 -3
dump
getu 0 8
getu 12 16
gets 28 4
getu 28 4
```

```expected
AB 80 BB D0 00 00 00 00
171
3000
-3
13
```

```stdin
set 0 4 16
set 0 4 -9
set 0 4 -8
gets 0 4
getu 0 4
set 63 1 1
gets 63 1
dump
set 4 1 -1
getu 0 8
```

```expected
error: 16 does not fit in 4 bits
error: -9 does not fit in 4 bits
-8
8
-1
08 00 00 00 00 00 00 80
24
```

```stdin
set 0 64 -1
dump
getu 0 64
gets 0 64
set 8 16 0
dump
set 0 64 -9223372036854775808
gets 0 64
gets 60 4
set 1 63 4611686018427387904
dump
gets 1 63
```

```expected hidden
FF FF FF FF FF FF FF FF
18446744073709551615
-1
FF 00 00 FF FF FF FF FF
-9223372036854775808
-8
00 00 00 00 00 00 00 80
-4611686018427387904
```
:::

Go deeper: [Registers and bits](#/learn/rt-embedded-cpp/registers-and-bits) and
[Bit manipulation questions](#/learn/iv-systems-and-low-level-rounds/bit-manipulation).
