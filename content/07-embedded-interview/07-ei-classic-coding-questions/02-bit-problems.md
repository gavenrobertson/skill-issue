---
title: Bit Problems
summary: Day 23 - the bit-twiddling questions in every embedded loop - counting set bits three ways, reversing bits, powers of two, the XOR single-number trick, swap without a temporary (and why not to), extracting and inserting register fields, parity and endian swaps - with the integer-promotion and shift traps each one hides.
---

Bit questions are the embedded equivalent of "reverse a linked list". They take five minutes when you
know the idioms and they expose two kinds of gap: not knowing the idiom, and knowing it but writing
undefined behavior (shifting by the width, shifting a signed value into the sign bit in C, forgetting
that `uint8_t` is promoted to `int`). Use `std::uint32_t` and unsigned literals (`1u`) for everything
and say why out loud.

## The idioms to know cold

| Expression | Meaning |
| --- | --- |
| `x & (1u << n)` | test bit `n` |
| `x \|= 1u << n` / `x &= ~(1u << n)` / `x ^= 1u << n` | set / clear / toggle bit `n` |
| `x & (x - 1)` | clear the lowest set bit |
| `x & (0u - x)` (or `x & -x`) | isolate the lowest set bit |
| `x && !(x & (x - 1))` | `x` is a power of two |
| `(1u << w) - 1` | mask of the low `w` bits (only for `w < 32`!) |
| `(x >> pos) & mask` | extract a field |
| `(x & ~(mask << pos)) \| ((v & mask) << pos)` | insert a field |

C++20 adds `<bit>`: `std::popcount`, `std::has_single_bit`, `std::bit_ceil`, `std::countl_zero`,
`std::rotl`, `std::byteswap` (C++23). Mention them, then implement by hand because that is the question.

## Count set bits

Three answers, and you should be able to give all three:

1. **Loop over all bits:** `while (x) { c += x & 1; x >>= 1; }`: up to 32 iterations.
2. **Kernighan:** `while (x) { x &= x - 1; ++c; }`: one iteration per **set** bit. Best when bits are
   sparse.
3. **Lookup table:** 16-entry nibble table (or 256-entry byte table, 256 bytes of flash): 8 (or 4)
   lookups, branch-free.

Bonus: the parallel "SWAR" version (`x - ((x >> 1) & 0x55555555)` and so on) is constant time, and
Cortex-M has no popcount instruction, so this is what `__builtin_popcount` compiles to there.

## Reverse bits, powers of two

**Reverse bits:** loop 32 times, `r = (r << 1) | (x & 1); x >>= 1;`, or swap halves, then bytes, then
nibbles, pairs and single bits with masks (5 steps). ARM has `RBIT` in one instruction
(`__RBIT()` in CMSIS).

**Power of two:** `x && !(x & (x - 1))`. The bug everyone writes is forgetting `x != 0`.
**Next power of two** (smallest `p >= x`): subtract 1, smear the highest bit right
(`x |= x >> 1; x |= x >> 2; ... x |= x >> 16;`), add 1. Edge cases: `x = 0` (returns 0 with that code;
decide what you want) and `x > 2^31` (no answer fits in 32 bits).

## XOR tricks

`a ^ a == 0` and `a ^ 0 == a`, and XOR is commutative, so XOR-ing a list where every value appears
twice except one leaves that one. `O(n)` time, `O(1)` space. The follow-up "two values appear once":
XOR everything to get `a ^ b`, pick any set bit of it (`x & -x`), and split the list into two groups by
that bit; each group has one of the two.

**Swap without a temporary:** `a ^= b; b ^= a; a ^= b;` works, but say why you would not use it:

- If `a` and `b` are the **same object** (swapping `arr[i]` with `arr[j]` when `i == j`), the result is 0.
- It is a dependency chain of three instructions; a temporary is a register rename and usually free.
- It is unreadable. `std::swap` is the answer.

## Register fields

A register value like `0xA5C3_1F00` packs several fields. Extracting `width` bits at `pos`:

```cpp
std::uint32_t mask = (width == 32) ? 0xFFFFFFFFu : ((1u << width) - 1u);
std::uint32_t field = (reg >> pos) & mask;
```

The `width == 32` special case is the trap: `1u << 32` is undefined behavior (shifting by the width or
more), and on x86 it actually yields `1` because the hardware masks the shift count. Inserting is a
read-modify-write: clear the field, then OR in the new value masked to the width (so an oversized value
can't corrupt the neighbors).

Why not C bit-fields for registers? The order of bit-fields within a unit, padding and whether an access
is done as a byte or a word are implementation-defined. Vendor headers use masks and shifts for that
reason.

## Parity and endianness

**Parity** (is the number of set bits odd?): fold with XOR, `x ^= x >> 16; x ^= x >> 8; x ^= x >> 4;
x ^= x >> 2; x ^= x >> 1; return x & 1;`. Used for UART parity bits and simple error detection.

**Endian swap:** `(x >> 24) | ((x >> 8) & 0xFF00) | ((x << 8) & 0xFF0000) | (x << 24)`. Network byte order
is big-endian; ARM Cortex-M and x86 are little-endian. Better than swapping: **assemble from bytes**,
`(b[0] << 24) | (b[1] << 16) | ...`, which works on any host without knowing its endianness and never does
an unaligned load. Detecting host endianness: `std::endian::native` (C++20), or `memcpy` a `uint32_t` 1 into
bytes and check the first one (not a pointer cast that breaks aliasing rules).

Go deeper: [Bit manipulation](#/learn/iv-systems-and-low-level-rounds/bit-manipulation).

## Interview answers

**"Count the set bits in a 32-bit integer."**
"The simple way loops over all 32 bits. Better is Kernighan's trick: `x &= x - 1` clears the lowest set
bit, so the loop runs once per set bit. For constant time I'd use a nibble or byte lookup table, or the
SWAR bit-parallel version. In real code I'd use `std::popcount`, which compiles to `POPCNT` on x86 and to
the SWAR sequence on a Cortex-M."

**"How do you check that a number is a power of two?"**
"A power of two has exactly one bit set, and `x - 1` flips that bit and sets all the lower ones, so
`x & (x - 1)` is zero. Zero also passes that test, so it's `x != 0 && (x & (x - 1)) == 0`."

**"Swap two variables without a temporary."**
"XOR swap: `a ^= b; b ^= a; a ^= b;`. But I wouldn't ship it: if both refer to the same variable it zeroes
it, it's a serial dependency chain, and the compiler does better with a temporary. I'd use `std::swap`."

**"Extract bits 4 to 9 from a register value."**
"That's a field of width 6 at position 4: `(reg >> 4) & 0x3F`. In general the mask is `(1u << width) - 1`
except when the width is 32, because shifting by the full width is undefined. To write the field I
read, clear it with `~(mask << pos)`, OR in the new value masked to the width, and write back, and if an
interrupt can touch the same register I'd do that read-modify-write with interrupts masked or use the
hardware's set/clear registers."

## Quizzes

:::quiz
What does `x & (x - 1)` do?

- [ ] Isolates the lowest set bit
- [x] Clears the lowest set bit
- [ ] Clears the highest set bit
- [ ] Tests whether `x` is odd

`x - 1` flips the lowest set bit and every zero below it. AND-ing removes that bit and leaves the rest.
`x & -x` isolates the lowest set bit instead.
:::

:::quiz
`bool isPow2(std::uint32_t x) { return (x & (x - 1)) == 0; }` Which input gives the wrong answer?

- [x] `0`
- [ ] `1`
- [ ] `0x80000000`
- [ ] `6`

`0 & 0xFFFFFFFF` is 0, so it says 0 is a power of two. Add `x != 0 &&`. `1` is `2^0` and correctly
returns true.
:::

:::quiz
How many loop iterations does Kernighan's popcount take for `x = 0x80000001`?

- [ ] 32
- [ ] 31
- [x] 2
- [ ] 1

One iteration per set bit. A shift-and-test loop would take 32 iterations here (until `x` becomes 0).
:::

:::quiz
`std::uint32_t mask = (1u << width) - 1;` What happens when `width` is 32?

- [ ] `mask` is `0xFFFFFFFF`
- [ ] `mask` is `0`
- [x] Undefined behavior: shifting by the width of the type or more
- [ ] Compile error

On x86 the hardware masks the count to 5 bits, so you often get `1 - 1 = 0`, a silent wrong answer.
Special-case `width == 32`, or compute `0xFFFFFFFFu >> (32 - width)` for `width >= 1`.
:::

:::quiz
What does this print?

```cpp
int x = 5;
int& y = x;
x ^= y; y ^= x; x ^= y;
std::cout << x << '\n';
```

- [ ] `5`
- [x] `0`
- [ ] `10`
- [ ] Undefined behavior

`x` and `y` are the same object, so the first `x ^= y` sets it to 0 and it stays 0. This is the
`swap(arr[i], arr[j])` with `i == j` bug.
:::

:::quiz
What does this print (32-bit `int`)?

```cpp
std::uint8_t a = 0x0F;
auto b = ~a;
std::cout << sizeof(b) << ' ' << b << '\n';
```

- [ ] `1 240`
- [x] `4 -16`
- [ ] `1 -16`
- [ ] `4 240`

`a` is promoted to `int` before `~`, so `b` is an `int` with value `~15 = -16`. To get `0xF0` you need
`static_cast<std::uint8_t>(~a)`. This bites when comparing `~reg8 == 0xF0`: it is always false.
:::

:::quiz
Which expression tests whether bit 31 of a `std::uint32_t reg` is set, in a way that is correct in both C
and every C++ standard?

- [ ] `reg & (1 << 31)`
- [x] `reg & (1u << 31)`
- [ ] `reg & 0x80000000 == 0x80000000`
- [ ] `reg >> 31 == 1` with `int reg`

`1 << 31` shifts into the sign bit of an `int`: undefined in C and C++ before C++20 (C++20 defines it as
`INT_MIN`). Using `1u` avoids the question. The third option parses as `reg & (0x80000000 == 0x80000000)`
because `==` binds tighter than `&`.
:::

:::quiz
You need `uint32_t` from 4 bytes received big-endian over the network, on a little-endian Cortex-M.
Which is the most portable code?

- [ ] `*reinterpret_cast<std::uint32_t*>(buf)` then byte-swap
- [x] `(std::uint32_t(b[0]) << 24) | (std::uint32_t(b[1]) << 16) | (std::uint32_t(b[2]) << 8) | b[3]`
- [ ] A union of `uint32_t` and `uint8_t[4]`
- [ ] `std::memcpy` into a `uint32_t` and use it directly

Assembling from bytes is correct on any host endianness and has no alignment or aliasing problems. The
cast may be a misaligned load (a fault on Cortex-M0) and violates strict aliasing; union punning is
undefined in C++; `memcpy` without a swap gives the little-endian interpretation.
:::

:::quiz
After `x |= x >> 1; x |= x >> 2; x |= x >> 4; x |= x >> 8; x |= x >> 16;` with `x = 0x00012345`, what is
`x`?

- [ ] `0x00012345`
- [ ] `0x00020000`
- [x] `0x0001FFFF`
- [ ] `0xFFFFFFFF`

The highest set bit (bit 16) is smeared into every lower position. Add 1 and you get the next power of
two above, `0x00020000`; that is the "next power of two" algorithm (after first subtracting 1 so exact
powers map to themselves).
:::

:::quiz
Every value in an array appears twice except one. Which solution uses `O(1)` extra space and `O(n)` time?

- [ ] Sort, then scan for a value without a neighbor
- [ ] Count occurrences in an `std::unordered_map`
- [x] XOR all the values together
- [ ] Sum the values and subtract twice the sum of the distinct values

Pairs cancel under XOR (`a ^ a == 0`), leaving the single value. Sorting is `O(n log n)`; the map and
the "distinct values" approach need `O(n)` memory.
:::

:::quiz
What does the XOR fold `x ^= x >> 16; x ^= x >> 8; x ^= x >> 4; x ^= x >> 2; x ^= x >> 1;` leave in bit 0?

- [ ] The lowest set bit
- [x] The parity: 1 if the number of set bits is odd
- [ ] The popcount modulo 4
- [ ] The top bit

Each step XORs the upper half onto the lower half, so bit 0 ends up as the XOR of all 32 bits.
:::

:::quiz
Why do vendor register headers use masks and shifts instead of C++ bit-fields?

- [ ] Bit-fields cannot be `volatile`
- [x] Bit-field order, padding and the access width are implementation-defined
- [ ] Bit-fields are slower to compile
- [ ] Bit-fields cannot be wider than 8 bits

A bit-field can be `volatile`, but whether `field : 3` sits at the top or the bottom of the word, and
whether writing it does a byte or a word access, depends on the compiler and ABI. Peripherals often
require full-word accesses.
:::

:::quiz
What is `std::int8_t s = -128; s >> 1` in C++20?

- [ ] `64`
- [x] `-64`
- [ ] `192`
- [ ] Undefined behavior

`s` is promoted to `int` (-128), and since C++20 right shift of a negative value is defined as
arithmetic (sign-extending): -64. Before C++20 it was implementation-defined (but arithmetic on every
mainstream compiler).
:::

## Exercises

:::exercise Count set bits three ways {easy}
Implement three population counts and print all three for each input:

- `popLoop`: test the low bit and shift, until `x` is 0
- `popKernighan`: repeatedly clear the lowest set bit with `x &= x - 1`
- `popTable`: use a 16-entry table indexed by nibbles

Don't use `std::popcount`, `__builtin_popcount` or `std::bitset`.

**Input:** unsigned 32-bit values in decimal, one per line.

**Output:** `LOOP KERNIGHAN TABLE` for each value (all three must be equal).

```cpp starter
#include <cstdint>
#include <iostream>

int popLoop(std::uint32_t x) { (void)x; return 0; }
int popKernighan(std::uint32_t x) { (void)x; return 0; }
int popTable(std::uint32_t x) { (void)x; return 0; }

int main() {
    unsigned long long v;
    while (std::cin >> v) {
        auto x = static_cast<std::uint32_t>(v);
        std::cout << popLoop(x) << ' ' << popKernighan(x) << ' ' << popTable(x) << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>

int popLoop(std::uint32_t x) {
    int c = 0;
    while (x) {
        c += static_cast<int>(x & 1u);
        x >>= 1;
    }
    return c;
}

int popKernighan(std::uint32_t x) {
    int c = 0;
    while (x) {
        x &= x - 1;
        ++c;
    }
    return c;
}

int popTable(std::uint32_t x) {
    static const std::uint8_t nib[16] = {0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4};
    int c = 0;
    for (int i = 0; i < 8; ++i, x >>= 4) c += nib[x & 0xFu];
    return c;
}

int main() {
    unsigned long long v;
    while (std::cin >> v) {
        auto x = static_cast<std::uint32_t>(v);
        std::cout << popLoop(x) << ' ' << popKernighan(x) << ' ' << popTable(x) << '\n';
    }
}
```

```hint
The table is the popcount of 0 to 15: `0 1 1 2 1 2 2 3 1 2 2 3 2 3 3 4`.
```

```checks
mustnot popcount|bitset :: Count the bits yourself.
must &=?\s*\(?\s*x\s*-\s*1 :: Use Kernighan's x & (x - 1) in popKernighan.
```

```stdin
0
7
4294967295
```

```expected
0 0 0
3 3 3
32 32 32
```

```stdin
2147483648
2863311530
1
305419896
```

```expected hidden
1 1 1
16 16 16
1 1 1
13 13 13
```
:::

:::exercise Reverse the bits of a register {medium}
Write `std::uint32_t reverseBits(std::uint32_t x)` so that bit 0 becomes bit 31, bit 1 becomes bit 30,
and so on, and `std::uint8_t reverseByte(std::uint8_t b)`. No library helpers.

**Input:** 32-bit values in hex (no `0x`), one per line.

**Output:** for each value: the reversed 32-bit value as 8 uppercase hex digits, a space, then the
reversed **low byte** as 2 uppercase hex digits.

```cpp starter
#include <cstdint>
#include <iomanip>
#include <iostream>

std::uint32_t reverseBits(std::uint32_t x) { return x; }
std::uint8_t reverseByte(std::uint8_t b) { return b; }

int main() {
    std::uint32_t x;
    std::cout << std::uppercase << std::hex << std::setfill('0');
    while (std::cin >> std::hex >> x) {
        std::cout << std::setw(8) << reverseBits(x) << ' ' << std::setw(2)
                  << static_cast<unsigned>(reverseByte(static_cast<std::uint8_t>(x))) << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>

std::uint32_t reverseBits(std::uint32_t x) {
    // Swap progressively smaller groups: halves, bytes, nibbles, pairs, bits.
    x = (x >> 16) | (x << 16);
    x = ((x >> 8) & 0x00FF00FFu) | ((x & 0x00FF00FFu) << 8);
    x = ((x >> 4) & 0x0F0F0F0Fu) | ((x & 0x0F0F0F0Fu) << 4);
    x = ((x >> 2) & 0x33333333u) | ((x & 0x33333333u) << 2);
    x = ((x >> 1) & 0x55555555u) | ((x & 0x55555555u) << 1);
    return x;
}

std::uint8_t reverseByte(std::uint8_t b) {
    std::uint8_t r = 0;
    for (int i = 0; i < 8; ++i) {
        r = static_cast<std::uint8_t>((r << 1) | (b & 1u));
        b = static_cast<std::uint8_t>(b >> 1);
    }
    return r;
}

int main() {
    std::uint32_t x;
    std::cout << std::uppercase << std::hex << std::setfill('0');
    while (std::cin >> std::hex >> x) {
        std::cout << std::setw(8) << reverseBits(x) << ' ' << std::setw(2)
                  << static_cast<unsigned>(reverseByte(static_cast<std::uint8_t>(x))) << '\n';
    }
}
```

```hint
Simple version: 32 times, `r = (r << 1) | (x & 1); x >>= 1;`.
```

```hint
Fast version: swap the 16-bit halves, then the bytes within each half with mask `0x00FF00FF`, then
nibbles (`0x0F0F0F0F`), pairs (`0x33333333`) and single bits (`0x55555555`).
```

```stdin
1
80000000
12345678
```

```expected
80000000 80
00000001 00
1E6A2C48 1E
```

```stdin
0
FFFFFFFF
F0
A5A5A5A5
```

```expected hidden
00000000 00
FFFFFFFF FF
0F000000 0F
A5A5A5A5 A5
```
:::

:::exercise Powers of two {easy}
Write `bool isPow2(std::uint32_t x)` and `std::uint32_t nextPow2(std::uint32_t x)`, the smallest power of
two that is `>= x`, with `nextPow2(0) == 1`. Inputs to `nextPow2` are at most `2^31`. Use bit tricks, not
a loop that multiplies by 2, and not `<bit>`.

**Input:** values in decimal, one per line.

**Output:** `yes` or `no`, a space, then `nextPow2(x)`.

```cpp starter
#include <cstdint>
#include <iostream>

bool isPow2(std::uint32_t x) { return (x & (x - 1)) == 0; }

std::uint32_t nextPow2(std::uint32_t x) {
    std::uint32_t p = 1;
    while (p < x) p *= 2;
    return p;
}

int main() {
    std::uint32_t x;
    while (std::cin >> x) std::cout << (isPow2(x) ? "yes" : "no") << ' ' << nextPow2(x) << '\n';
}
```

```cpp solution
#include <cstdint>
#include <iostream>

bool isPow2(std::uint32_t x) { return x != 0 && (x & (x - 1)) == 0; }

std::uint32_t nextPow2(std::uint32_t x) {
    if (x == 0) return 1;
    --x;                     // so exact powers map to themselves
    x |= x >> 1;
    x |= x >> 2;
    x |= x >> 4;
    x |= x >> 8;
    x |= x >> 16;            // every bit below the highest set bit is now 1
    return x + 1;
}

int main() {
    std::uint32_t x;
    while (std::cin >> x) std::cout << (isPow2(x) ? "yes" : "no") << ' ' << nextPow2(x) << '\n';
}
```

```hint
Is zero a power of two? Your `isPow2` must say no.
```

```hint
Subtract 1, smear the highest set bit into every lower position with `x |= x >> k` for k = 1, 2, 4, 8,
16, then add 1.
```

```checks
mustnot \*=\s*2|<<=\s*1|bit_ceil|has_single_bit|popcount :: Use the smear trick instead of a doubling loop.
must x\s*>>\s*16 :: Smear down to bit 0 with shifts up to 16.
```

```stdin
1
5
64
```

```expected
yes 1
no 8
yes 64
```

```stdin
0
2147483648
1073741825
3
```

```expected hidden
no 1
yes 2147483648
no 2147483648
no 4
```
:::

:::exercise Find the lone values {medium}
A diagnostic log lists sensor IDs; every healthy sensor appears exactly twice. Find the faulty ones
using `O(1)` extra memory (no maps, sets, sorting or extra arrays).

**Input:** `K N` then `N` unsigned 32-bit IDs. `K` is 1 or 2: the number of IDs that appear exactly once;
all other IDs appear exactly twice.

**Output:** the `K` lone IDs in increasing order, separated by a space.

```cpp starter
#include <cstdint>
#include <iostream>
#include <vector>

int main() {
    int k;
    std::size_t n;
    std::cin >> k >> n;
    std::vector<std::uint32_t> ids(n);
    for (auto& v : ids) std::cin >> v;
    std::uint32_t x = 0;
    for (auto v : ids) x ^= v;
    std::cout << x << '\n';     // correct only for K = 1
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <vector>

int main() {
    int k;
    std::size_t n;
    std::cin >> k >> n;
    std::vector<std::uint32_t> ids(n);   // the input itself; no extra storage below
    for (auto& v : ids) std::cin >> v;
    std::uint32_t all = 0;
    for (auto v : ids) all ^= v;
    if (k == 1) {
        std::cout << all << '\n';
        return 0;
    }
    std::uint32_t bit = all & (0u - all);   // a bit where the two lone values differ
    std::uint32_t a = 0, b = 0;
    for (auto v : ids) (v & bit ? a : b) ^= v;
    if (a > b) std::swap(a, b);
    std::cout << a << ' ' << b << '\n';
}
```

```hint
XOR of everything is `a ^ b` when two values are lone. Since `a != b`, it has at least one set bit, and
`a` and `b` differ at that bit.
```

```hint
Split the IDs into two groups by that bit and XOR each group separately: pairs still cancel within a
group, and each group holds exactly one lone value.
```

```checks
mustnot map|set<|sort|count\( :: Use XOR, not containers or sorting.
```

```stdin
1 5
4 1 2 1 2
```

```expected
4
```

```stdin
2 6
1 2 1 3 2 5
```

```expected
3 5
```

```stdin
2 4
0 4294967295 7 7
```

```expected hidden
0 4294967295
```

```stdin
1 1
0
```

```expected hidden
0
```
:::

:::exercise Register field extract and insert {medium}
Write `std::uint32_t getField(std::uint32_t reg, unsigned pos, unsigned width)` and
`std::uint32_t setField(std::uint32_t reg, unsigned pos, unsigned width, std::uint32_t value)` for
`1 <= width <= 32` and `pos + width <= 32`. `setField` writes only the low `width` bits of `value` and
must not change bits outside the field. Watch out for `width == 32`.

**Input:** the initial register value (hex, no `0x`), then commands:

- `get POS WIDTH` prints the field in hex.
- `set POS WIDTH VALUE` (`VALUE` in hex) updates the register and prints it as 8 hex digits.

**Output:** uppercase hex; `get` prints without leading zeros.

```cpp starter
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>

std::uint32_t getField(std::uint32_t reg, unsigned pos, unsigned width) {
    return (reg >> pos) & ((1u << width) - 1u);
}

std::uint32_t setField(std::uint32_t reg, unsigned pos, unsigned width, std::uint32_t value) {
    (void)width;
    return reg | (value << pos);
}

int main() {
    std::uint32_t reg;
    std::cin >> std::hex >> reg;
    std::cout << std::uppercase << std::hex;
    std::string cmd;
    unsigned pos, width;
    while (std::cin >> cmd >> std::dec >> pos >> width) {
        if (cmd == "get") {
            std::cout << getField(reg, pos, width) << '\n';
        } else {
            std::uint32_t v;
            std::cin >> std::hex >> v;
            reg = setField(reg, pos, width, v);
            std::cout << std::setw(8) << std::setfill('0') << reg << '\n';
        }
    }
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>

std::uint32_t maskOf(unsigned width) {
    return width >= 32 ? 0xFFFFFFFFu : ((1u << width) - 1u);   // 1u << 32 would be UB
}

std::uint32_t getField(std::uint32_t reg, unsigned pos, unsigned width) {
    return (reg >> pos) & maskOf(width);
}

std::uint32_t setField(std::uint32_t reg, unsigned pos, unsigned width, std::uint32_t value) {
    std::uint32_t m = maskOf(width);
    return (reg & ~(m << pos)) | ((value & m) << pos);
}

int main() {
    std::uint32_t reg;
    std::cin >> std::hex >> reg;
    std::cout << std::uppercase << std::hex;
    std::string cmd;
    unsigned pos, width;
    while (std::cin >> cmd >> std::dec >> pos >> width) {
        if (cmd == "get") {
            std::cout << getField(reg, pos, width) << '\n';
        } else {
            std::uint32_t v;
            std::cin >> std::hex >> v;
            reg = setField(reg, pos, width, v);
            std::cout << std::setw(8) << std::setfill('0') << reg << '\n';
        }
    }
}
```

```hint
Insert = clear then OR: `(reg & ~(mask << pos)) | ((value & mask) << pos)`. Masking `value` keeps an
oversized value out of the neighboring fields.
```

```hint
`(1u << 32)` is undefined. Special-case a width of 32 (the mask is all ones).
```

```stdin
A5C31F00
get 8 8
get 28 4
set 8 8 42
set 0 4 F
get 0 32
```

```expected
1F
A
A5C34200
A5C3420F
A5C3420F
```

```stdin
00000000
set 4 4 1FF
get 4 4
set 0 32 DEADBEEF
get 16 16
set 31 1 0
set 0 1 2
get 0 32
```

```expected hidden
000000F0
F
DEADBEEF
DEAD
5EADBEEF
5EADBEEE
5EADBEEE
```
:::

:::exercise Byte order and parity {medium}
Implement for a serial protocol:

- `std::uint16_t bswap16(std::uint16_t)` and `std::uint32_t bswap32(std::uint32_t)`
- `std::uint32_t readBE32(const std::uint8_t* p)`: assemble a big-endian value from 4 bytes (portable on
  any host)
- `int parity(std::uint32_t)`: 1 if the number of set bits is odd, else 0, using XOR folding (no loop
  over the 32 bits, no popcount)

No `std::byteswap`, `__builtin_bswap*`, `htonl`/`ntohl` or `std::popcount`.

**Input:** commands:

- `swap16 X` and `swap32 X` (X in hex) print the result as 4 or 8 uppercase hex digits.
- `be B0 B1 B2 B3` (bytes in hex) prints `readBE32` as 8 hex digits.
- `parity X` (hex) prints `odd` or `even`.

```cpp starter
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>

std::uint16_t bswap16(std::uint16_t x) { return x; }
std::uint32_t bswap32(std::uint32_t x) { return x; }
std::uint32_t readBE32(const std::uint8_t* p) { return p[0]; }
int parity(std::uint32_t x) { return static_cast<int>(x & 1u); }

int main() {
    std::string cmd;
    std::cout << std::uppercase << std::hex << std::setfill('0');
    while (std::cin >> cmd) {
        if (cmd == "swap16") {
            unsigned x;
            std::cin >> std::hex >> x;
            std::cout << std::setw(4) << bswap16(static_cast<std::uint16_t>(x)) << '\n';
        } else if (cmd == "swap32") {
            std::uint32_t x;
            std::cin >> std::hex >> x;
            std::cout << std::setw(8) << bswap32(x) << '\n';
        } else if (cmd == "be") {
            std::uint8_t b[4];
            for (auto& v : b) { unsigned t; std::cin >> std::hex >> t; v = static_cast<std::uint8_t>(t); }
            std::cout << std::setw(8) << readBE32(b) << '\n';
        } else if (cmd == "parity") {
            std::uint32_t x;
            std::cin >> std::hex >> x;
            std::cout << (parity(x) ? "odd" : "even") << '\n';
        }
    }
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>

std::uint16_t bswap16(std::uint16_t x) {
    return static_cast<std::uint16_t>((x >> 8) | (x << 8));
}

std::uint32_t bswap32(std::uint32_t x) {
    return (x >> 24) | ((x >> 8) & 0x0000FF00u) | ((x << 8) & 0x00FF0000u) | (x << 24);
}

std::uint32_t readBE32(const std::uint8_t* p) {
    return (std::uint32_t{p[0]} << 24) | (std::uint32_t{p[1]} << 16) | (std::uint32_t{p[2]} << 8) | p[3];
}

int parity(std::uint32_t x) {
    x ^= x >> 16;
    x ^= x >> 8;
    x ^= x >> 4;
    x ^= x >> 2;
    x ^= x >> 1;
    return static_cast<int>(x & 1u);
}

int main() {
    std::string cmd;
    std::cout << std::uppercase << std::hex << std::setfill('0');
    while (std::cin >> cmd) {
        if (cmd == "swap16") {
            unsigned x;
            std::cin >> std::hex >> x;
            std::cout << std::setw(4) << bswap16(static_cast<std::uint16_t>(x)) << '\n';
        } else if (cmd == "swap32") {
            std::uint32_t x;
            std::cin >> std::hex >> x;
            std::cout << std::setw(8) << bswap32(x) << '\n';
        } else if (cmd == "be") {
            std::uint8_t b[4];
            for (auto& v : b) { unsigned t; std::cin >> std::hex >> t; v = static_cast<std::uint8_t>(t); }
            std::cout << std::setw(8) << readBE32(b) << '\n';
        } else if (cmd == "parity") {
            std::uint32_t x;
            std::cin >> std::hex >> x;
            std::cout << (parity(x) ? "odd" : "even") << '\n';
        }
    }
}
```

```hint
`bswap16`: `x << 8` promotes to `int` and has bits above 16; cast the result back to `uint16_t`.
```

```hint
`p[0] << 24` promotes `p[0]` to `int`: for a byte of `0x80` or more that shifts into the sign bit. Convert
to `std::uint32_t` before shifting.
```

```checks
mustnot byteswap|__builtin|htonl|ntohl|htons|ntohs|popcount :: Do the byte and bit work yourself.
```

```stdin
swap16 1234
swap32 12345678
be DE AD BE EF
parity 7
parity 3
```

```expected
3412
78563412
DEADBEEF
odd
even
```

```stdin
swap16 00FF
swap32 000000FF
be 80 00 00 01
parity 0
parity FFFFFFFF
parity 80000000
```

```expected hidden
FF00
FF000000
80000001
even
even
odd
```
:::
