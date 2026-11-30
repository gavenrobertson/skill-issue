---
title: Bits and Bit Manipulation
summary: Working with individual bits safely - unsigned types, shifts and their traps, integer promotion, the standard bit tricks (masks, fields, lowest set bit, powers of two), the C++20 <bit> header, std::bitset, and why bit-fields don't belong in file formats.
---

Every file format, network protocol, compression algorithm and hash function works on bits and bytes.
This module is about handling raw binary data correctly and portably. It starts with the smallest unit.

## Use unsigned, fixed-width types

For bit manipulation, use the fixed-width unsigned types from `<cstdint>`: `std::uint8_t`,
`std::uint16_t`, `std::uint32_t`, `std::uint64_t`. Unsigned arithmetic is defined to wrap around modulo
`2^N`, and right shifts of unsigned values always shift in zeros. Plain `int` has a platform-dependent
width and signed overflow is undefined behavior.

> **Note:** Since C++20, signed integers are guaranteed to be two's complement, `-1 << 1` is `-2`, and
> right-shifting a negative number is an arithmetic shift (copies the sign bit). Signed *overflow* in
> arithmetic is still UB, though, so unsigned types remain the safe default for bit work.

## Shifts and their traps

```cpp
std::uint32_t x = 1u << 31;      // fine: bit 31 of an unsigned
std::uint64_t y = 1u << 40;      // BUG: 1u is 32 bits, shifting by 40 is undefined behavior
std::uint64_t z = std::uint64_t{1} << 40;   // correct
std::uint32_t w = x << 32;       // UB: shift count must be < the width of the (promoted) type
```

Shifting by a negative amount or by at least the type's width is undefined, not "zero". A function that
takes a shift count from data must check it.

### Integer promotion

Arithmetic on types smaller than `int` (`std::uint8_t`, `std::uint16_t`, `char`, `short`) first
**promotes** them to `int`. That surprises people in two ways:

```cpp run
#include <cstdint>
#include <iostream>

int main() {
    std::uint8_t b = 0xF0;
    std::cout << ~b << '\n';                                  // int: ~0x000000F0 = -241
    std::cout << static_cast<int>(static_cast<std::uint8_t>(~b)) << '\n';   // truncate back: 15
    std::cout << (b << 4) << '\n';                            // int 3840, no truncation to 8 bits
    std::uint8_t c = static_cast<std::uint8_t>(b << 4);       // explicitly truncate: 0
    std::cout << static_cast<int>(c) << '\n';
    std::cout << static_cast<int>(b) << ' ' << +b << '\n';    // printing a uint8_t needs a cast (or unary +)
}
```

```output
-241
15
3840
0
240 240
```

Two more consequences: `std::uint8_t` is usually `unsigned char`, so `std::cout << b` prints it as a
**character**; and `std::uint16_t a = 0xFFFF; a * a` is computed as `int` and overflows (UB!) on platforms
with 32-bit `int`. Cast to a wide unsigned type first: `std::uint32_t{a} * a`.

## The standard bit tricks

| Task | Expression (for unsigned `x`) |
| --- | --- |
| set bit `i` | `x \| (1u << i)` |
| clear bit `i` | `x & ~(1u << i)` |
| toggle bit `i` | `x ^ (1u << i)` |
| test bit `i` | `(x >> i) & 1u` |
| low `n` bits mask (`n < 32`) | `(1u << n) - 1` |
| extract field of `len` bits at `pos` | `(x >> pos) & ((1u << len) - 1)` |
| lowest set bit (isolated) | `x & -x` (or `x & (~x + 1)`) |
| clear lowest set bit | `x & (x - 1)` |
| is a power of two (`x != 0`) | `(x & (x - 1)) == 0` |
| round down to multiple of `2^k` | `x & ~((1u << k) - 1)` |

"Clear the lowest set bit" gives a neat loop over the set bits of a mask:

```cpp run
#include <bit>
#include <cstdint>
#include <iostream>

int main() {
    std::uint32_t mask = 0b1010'0110;            // digit separators work in binary literals
    while (mask) {
        std::cout << std::countr_zero(mask) << ' ';   // index of the lowest set bit
        mask &= mask - 1;                             // clear it
    }
    std::cout << '\n';

    // insert the value 0b101 into bits 4..6 of a register value
    std::uint32_t reg = 0xFFFF'FFFF;
    const std::uint32_t pos = 4, len = 3, field = 0b101;
    const std::uint32_t m = ((1u << len) - 1) << pos;
    reg = (reg & ~m) | ((field << pos) & m);
    std::cout << std::hex << reg << '\n';
}
```

```output
1 2 5 7
ffffffdf
```

## The `<bit>` header (C++20)

C++20 standardized the operations every CPU has an instruction for. They take **unsigned** integer types
only (passing an `int` doesn't compile, on purpose):

| Function | Result for `x = 0b0010'1100` (an `std::uint8_t`) |
| --- | --- |
| `std::popcount(x)` | number of set bits: 3 |
| `std::countr_zero(x)` | trailing zeros: 2 |
| `std::countl_zero(x)` | leading zeros: 2 |
| `std::countr_one(x)`, `std::countl_one(x)` | trailing / leading ones: 0, 0 |
| `std::bit_width(x)` | bits needed to represent `x`: 6 (that is, `floor(log2(x)) + 1`) |
| `std::has_single_bit(x)` | is a power of two: `false` |
| `std::bit_floor(x)`, `std::bit_ceil(x)` | power of two below / above: 32, 64 |
| `std::rotl(x, s)`, `std::rotr(x, s)` | rotate left / right |
| `std::bit_cast<To>(from)` | reinterpret the bytes of an object as another type of the same size |
| `std::endian::native` | `std::endian::little` or `big` (next lesson) |

```cpp run
#include <bit>
#include <cstdint>
#include <iostream>

int main() {
    const std::uint8_t x = 0b0010'1100;
    std::cout << std::popcount(x) << ' ' << std::countr_zero(x) << ' ' << std::countl_zero(x) << ' '
              << std::bit_width(x) << ' ' << std::has_single_bit(x) << ' ' << +std::bit_floor(x) << ' '
              << +std::bit_ceil(x) << '\n';
    std::cout << std::hex << std::rotl(std::uint32_t{0x12345678}, 8) << '\n';

    const float f = 1.0f;
    const auto bits = std::bit_cast<std::uint32_t>(f);   // the IEEE 754 encoding of 1.0f
    std::cout << bits << '\n';
}
```

```output
3 2 2 6 0 32 64
34567812
3f800000
```

`std::bit_cast` is the correct way to look at the bits of a `float`. The older tricks (casting a `float*`
to `std::uint32_t*`, or writing one member of a `union` and reading another) are undefined behavior in
C++ (strict aliasing). `std::memcpy` into an integer also works and is what `bit_cast` does under the hood.

## `std::bitset`

`std::bitset<N>` is a fixed-size array of bits with set operations, counting and conversion to a string
of `0`s and `1`s. It's handy for printing binary and for flag sets larger than 64 bits:

```cpp run
#include <bitset>
#include <iostream>

int main() {
    std::bitset<8> b(0b1011'0001);
    std::cout << b << ' ' << b.count() << ' ' << b.test(4) << '\n';
    b.flip(0).set(2);
    std::cout << b << ' ' << b.to_ulong() << '\n';
    std::cout << (std::bitset<8>("1100") | std::bitset<8>("0101")) << '\n';
}
```

```output
10110001 4 1
10110100 180
00001101
```

## Bit-fields: convenient but not portable

```cpp
struct Flags {
    unsigned ready : 1;
    unsigned mode : 3;
    unsigned count : 12;
};
```

Bit-fields pack small integers into a word, and the compiler writes the masking code for you. But the
**order** of the fields within the word, the size of the storage unit and the padding are
implementation-defined, so a bit-field struct is not a description of a file format or a hardware register
layout that you can rely on across compilers. For data that leaves the program, write explicit shifts and
masks. (Also remember that two bit-fields in the same word are the same "memory location" for threads.)

:::quiz
`std::uint8_t a = 200, b = 100;` What is `a + b`?

- [ ] `44` (wraps around modulo 256)
- [x] `300`, of type `int`
- [ ] Undefined behavior: unsigned overflow
- [ ] `255` (saturates)

Both operands are promoted to `int` before the addition, so the result is the `int` 300. It only wraps to
44 if you store it back into a `std::uint8_t`.
:::

:::quiz
For `std::uint32_t x = 0b1011'0000;`, what is `x & -x`?

- [ ] `0b1011'0000`
- [x] `0b0001'0000`
- [ ] `0b1010'0000`
- [ ] It doesn't compile: you can't negate an unsigned.

Negating an unsigned is well-defined (`2^32 - x`). In two's complement, `-x` flips all bits above the
lowest set bit, so `x & -x` isolates that bit: 16. `x & (x - 1)` would instead clear it, giving
`0b1010'0000`.
:::

:::exercise Bit toolkit {easy}
Start with `x = 0` (an `std::uint32_t`) and apply commands. Bit indices are `0..31`.

| Command | Effect / output |
| --- | --- |
| `set i` / `clear i` / `toggle i` | change bit `i` |
| `test i` | print `1` or `0` |
| `show` | print `x` as 8 lowercase hex digits with leading zeros, then the number of set bits, the index of the lowest set bit and the index of the highest set bit (`-` for both when `x == 0`) |

Use `std::popcount`, `std::countr_zero` and `std::bit_width` (or `std::countl_zero`).

**Output format for `show`:** `0000002c bits=3 low=2 high=5`.

```cpp starter
#include <bit>
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::uint32_t x = 0;
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::uint32_t x = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "show") {
            std::cout << std::hex << std::setw(8) << std::setfill('0') << x << std::dec << " bits=" << std::popcount(x);
            if (x == 0) std::cout << " low=- high=-\n";
            else std::cout << " low=" << std::countr_zero(x) << " high=" << std::bit_width(x) - 1 << '\n';
            continue;
        }
        unsigned i;
        std::cin >> i;
        const std::uint32_t bit = std::uint32_t{1} << i;
        if (cmd == "set") x |= bit;
        else if (cmd == "clear") x &= ~bit;
        else if (cmd == "toggle") x ^= bit;
        else if (cmd == "test") std::cout << ((x >> i) & 1u) << '\n';
    }
}
```

```hint
The highest set bit is `std::bit_width(x) - 1` (or `31 - std::countl_zero(x)`).
```

```hint
`std::setw` only applies to the next output, but `std::hex` and `std::setfill` stay in effect: switch back
with `std::dec` before printing the counts.
```

```stdin
set 2
set 3
set 5
show
test 3
clear 3
test 3
show
```

```expected
0000002c bits=3 low=2 high=5
1
0
00000024 bits=2 low=2 high=5
```

```stdin
show
toggle 31
toggle 0
show
toggle 31
show
```

```expected
00000000 bits=0 low=- high=-
80000001 bits=2 low=0 high=31
00000001 bits=1 low=0 high=0
```

```stdin
set 31
set 30
set 16
clear 7
test 16
test 15
show
```

```expected hidden
1
0
c0010000 bits=3 low=16 high=31
```

```checks
must std::popcount :: Count the bits with std::popcount.
must std::countr_zero :: Find the lowest set bit with std::countr_zero.
```
:::

:::exercise Pack RGB565 {medium}
Many displays store colors in 16 bits as **RGB565**: 5 bits of red (bits 15-11), 6 bits of green (bits
10-5) and 5 bits of blue (bits 4-0). Converting from 8-bit channels keeps the **top** bits:
`r5 = r >> 3`, `g6 = g >> 2`, `b5 = b >> 3`.

Converting back must map the full range to the full range (`31 -> 255`, not `248`), which is done by
**bit replication**: `r8 = (r5 << 3) | (r5 >> 2)`, `g8 = (g6 << 2) | (g6 >> 4)`, and the same as red for blue.

**Input:** lines `r g b` (each `0..255`) until end of input.
**Output:** per line, the packed value as `0x` + 4 uppercase hex digits, then the unpacked channels:
`0xF81F -> 255 0 255`.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    int r, g, b;
    while (std::cin >> r >> g >> b) {
    }
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>

std::uint16_t pack565(std::uint8_t r, std::uint8_t g, std::uint8_t b) {
    return static_cast<std::uint16_t>(((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3));
}

void unpack565(std::uint16_t p, int& r, int& g, int& b) {
    const int r5 = (p >> 11) & 0x1F, g6 = (p >> 5) & 0x3F, b5 = p & 0x1F;
    r = (r5 << 3) | (r5 >> 2);
    g = (g6 << 2) | (g6 >> 4);
    b = (b5 << 3) | (b5 >> 2);
}

int main() {
    int r, g, b;
    while (std::cin >> r >> g >> b) {
        const std::uint16_t p = pack565(static_cast<std::uint8_t>(r), static_cast<std::uint8_t>(g),
                                        static_cast<std::uint8_t>(b));
        int r2, g2, b2;
        unpack565(p, r2, g2, b2);
        std::cout << "0x" << std::hex << std::uppercase << std::setw(4) << std::setfill('0') << p << std::dec
                  << " -> " << r2 << ' ' << g2 << ' ' << b2 << '\n';
    }
}
```

```hint
Extract the fields with shifts and masks: red is `(p >> 11) & 0x1F`, green `(p >> 5) & 0x3F`, blue `p & 0x1F`.
```

```hint
The result of `|` on `std::uint8_t`s is an `int`; cast the packed value to `std::uint16_t` explicitly.
```

```stdin
255 0 255
0 0 0
255 255 255
```

```expected
0xF81F -> 255 0 255
0x0000 -> 0 0 0
0xFFFF -> 255 255 255
```

```stdin
128 64 32
```

```expected
0x8204 -> 132 65 33
```

```stdin
7 3 8
200 100 50
1 254 129
```

```expected hidden
0x0001 -> 0 0 8
0xCB26 -> 206 101 49
0x07F0 -> 0 255 132
```
:::

:::exercise All k-subsets in order {medium}
Print every `n`-bit mask with exactly `k` bits set, in increasing numeric order, using **Gosper's hack**
to jump from one mask to the next without looping over all `2^n` values:

```
c = x & -x            // lowest set bit
r = x + c             // add it: the lowest block of ones carries into the next 0
x = (((r ^ x) >> 2) / c) | r   // move the remaining ones of the block back to the bottom
```

Start at the smallest mask (`k` low bits set) and stop when the mask reaches `2^n` or more.

**Input:** `n k` (`1 <= n <= 20`, `0 <= k <= n`).
**Output:** each mask as `n` binary digits (most significant first), one per line, then `count C`. For
`k = 0` the only mask is all zeros.

```cpp starter
#include <bitset>
#include <cstdint>
#include <iostream>

int main() {
    int n, k;
    std::cin >> n >> k;
}
```

```cpp solution
#include <bitset>
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    int n, k;
    std::cin >> n >> k;
    const std::uint32_t limit = std::uint32_t{1} << n;
    long long count = 0;
    auto print = [n](std::uint32_t x) { std::cout << std::bitset<32>(x).to_string().substr(32 - n) << '\n'; };
    if (k == 0) {
        print(0);
        count = 1;
    } else {
        for (std::uint32_t x = (std::uint32_t{1} << k) - 1; x < limit;) {
            print(x);
            ++count;
            const std::uint32_t c = x & -x;
            const std::uint32_t r = x + c;
            x = (((r ^ x) >> 2) / c) | r;
        }
    }
    std::cout << "count " << count << '\n';
}
```

```hint
`std::bitset<32>(x).to_string()` gives 32 digits; keep the last `n` with `substr(32 - n)`.
```

```hint
`k = 0` is special: `x & -x` is 0 for `x = 0`, and Gosper's step would divide by zero.
```

```stdin
4 2
```

```expected
0011
0101
0110
1001
1010
1100
count 6
```

```stdin
3 3
```

```expected
111
count 1
```

```stdin
5 0
```

```expected hidden
00000
count 1
```

```stdin
6 1
```

```expected hidden
000001
000010
000100
001000
010000
100000
count 6
```

```stdin
5 3
```

```expected hidden
00111
01011
01101
01110
10011
10101
10110
11001
11010
11100
count 10
```

```checks
must &\s*-\s*\w|&\s*\(\s*~ :: Isolate the lowest set bit with x & -x.
```
:::
