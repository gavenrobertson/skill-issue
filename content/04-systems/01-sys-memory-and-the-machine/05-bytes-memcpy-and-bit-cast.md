---
title: Bytes, memcpy, bit_cast and Strict Aliasing
summary: The rules for looking at an object's raw bytes without undefined behavior: std::byte, which pointer casts are legal, the strict aliasing rule and how the optimizer exploits it, memcpy and std::bit_cast for type punning, and reading values out of byte buffers safely.
---

## Why this matters

Systems code lives at the boundary between typed objects and raw bytes: a network packet arrives as a
`char` buffer and you need the `std::uint32_t` at offset 4; a hash function wants the bits of a `double`;
a file format stores floats in little-endian order. The obvious solution, casting a pointer, is often
**undefined behavior**, and modern optimizers really do break code that does it. This lesson gives you
the rules and the tools that are always correct.

## The strict aliasing rule

C++ says you may only read or write an object through a glvalue (a reference or dereferenced pointer)
of its own type, with a few exceptions. Through a `T*` you may access:

- an object of type `T` (ignoring `const`/`volatile`),
- the signed or unsigned variant of `T` (`int` through `unsigned*` is fine),
- **any** object through `char`, `unsigned char` or `std::byte` (these may *alias* everything).

Everything else, such as reading a `float` through an `int*` or a `long` through a `double*`, is
undefined behavior. This lets the compiler assume that pointers of unrelated types never point to the
same memory, which enables important optimizations. Look at what GCC does at `-O2`:

```cpp
int f(int* i, float* x) {
    *i = 1;
    *x = 0.0f;       // can't modify *i: a float store can't change an int
    return *i;       // so the compiler returns the constant 1 without reloading
}

int g(int* i, int* j) {
    *i = 1;
    *j = 0;          // j might point to the same int as i
    return *i;       // must reload
}
```

```text
f(int*, float*):
    mov   DWORD PTR [rdi], 1
    mov   eax, 1                  ; return 1, no reload
    mov   DWORD PTR [rsi], 0x0
    ret
g(int*, int*):
    mov   DWORD PTR [rdi], 1
    mov   DWORD PTR [rsi], 0
    mov   eax, DWORD PTR [rdi]    ; reload: the stores may alias
    ret
```

If you call `f(p, reinterpret_cast<float*>(p))`, it returns 1 even though the int now holds 0. That's the
danger of type punning through pointer casts: the code may "work" at `-O0` and silently break at `-O2`.

```cpp
float x = 1.0f;
std::uint32_t bits = *reinterpret_cast<std::uint32_t*>(&x);   // UB: strict aliasing violation

union Pun { float f; std::uint32_t u; };
Pun p;
p.f = 1.0f;
std::uint32_t bits2 = p.u;     // UB in C++ (reading an inactive union member); legal in C,
                               // and GCC documents it as an extension, but don't rely on it
```

GCC's `-fno-strict-aliasing` turns the optimization off (the Linux kernel builds with it), and
`-Wstrict-aliasing` catches some violations, but neither makes the code portable.

## The correct tools

### Viewing bytes: `unsigned char` and `std::byte`

Reading any object's bytes through `unsigned char*` or `std::byte*` is always allowed. `std::byte`
(C++17, `<cstddef>`) is a type that *is* a byte and nothing else: it supports only bitwise operations, so
you can't accidentally do arithmetic on it or print it as a character.

```cpp run
#include <cstddef>
#include <iostream>

int main() {
    std::byte b{0b1010'0101};
    b |= std::byte{0x0f};                 // bitwise operators work
    b <<= 1;                              // so do shifts (the result is still 8 bits)
    // b + 1;                             // error: no arithmetic on std::byte
    std::cout << std::to_integer<int>(b) << '\n';

    double d = 1.0;
    const auto* bytes = reinterpret_cast<const std::byte*>(&d);   // legal: std::byte may alias anything
    for (std::size_t i = 0; i < sizeof d; ++i) std::cout << std::to_integer<int>(bytes[i]) << ' ';
    std::cout << '\n';
}
```

```output
94
0 0 0 0 0 0 240 63
```

(The bytes of `1.0` are `00 00 00 00 00 00 f0 3f` in hex: little-endian, so the sign and exponent live
in the last byte.) `std::as_bytes(std::span{...})` gives you a `std::span<const std::byte>` over any
contiguous range, the modern way to hand an object's bytes to a function.

### Type punning: `std::memcpy` and `std::bit_cast`

To reinterpret the bits of one type as another, **copy** them. `std::memcpy` between two trivially
copyable objects of the same size is well defined, and compilers recognize the pattern: a 4-byte memcpy
compiles to a single `mov`, with no function call.

```cpp
std::uint32_t load_u32(const unsigned char* p) {
    std::uint32_t v;
    std::memcpy(&v, p, sizeof v);     // works for any alignment of p
    return v;                         // GCC -O2: mov eax, DWORD PTR [rdi]; ret
}
```

C++20's `std::bit_cast<To>(from)` (header `<bit>`) does the same in one expression, is `constexpr`, and
checks at compile time that both types are trivially copyable and have the same size:

```cpp run
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>

int main() {
    for (float f : {1.0f, -2.0f, 0.1f, 0.0f, -0.0f}) {
        auto bits = std::bit_cast<std::uint32_t>(f);
        std::cout << std::setw(5) << f << " = 0x" << std::hex << std::setw(8) << std::setfill('0')
                  << bits << std::dec << std::setfill(' ') << '\n';
    }
    constexpr double d = std::bit_cast<double>(0x4000000000000000ull);   // works at compile time
    static_assert(d == 2.0);
    std::cout << d << '\n';
}
```

```output
    1 = 0x3f800000
   -2 = 0xc0000000
  0.1 = 0x3dcccccd
    0 = 0x00000000
   -0 = 0x80000000
2
```

```cpp compile-error
#include <bit>
#include <cstdint>

int main() {
    double d = 1.0;
    auto bits = std::bit_cast<std::uint32_t>(d);   // error: sizes differ (8 vs 4)
    return static_cast<int>(bits);
}
```

### Reading values out of a byte buffer

Two separate problems hide in "read the `uint32` at offset 4":

1. **Aliasing and alignment.** `*reinterpret_cast<const std::uint32_t*>(buf + 4)` violates strict aliasing
   (no `uint32_t` object exists there) and may be **misaligned**. x86-64 tolerates misaligned loads, but
   it's still UB, UBSan reports it, and the vectorizer may emit instructions that do fault on it.
2. **Byte order.** The buffer's format has an endianness that may not match the machine's.

`memcpy` solves the first; shifts solve both at once, portably:

```cpp run
#include <cstdint>
#include <cstring>
#include <iostream>

std::uint32_t read_le32(const unsigned char* p) {     // portable: no aliasing, alignment or endianness assumptions
    return std::uint32_t(p[0]) | std::uint32_t(p[1]) << 8 | std::uint32_t(p[2]) << 16 | std::uint32_t(p[3]) << 24;
}

std::uint32_t read_be32(const unsigned char* p) {
    return std::uint32_t(p[0]) << 24 | std::uint32_t(p[1]) << 16 | std::uint32_t(p[2]) << 8 | std::uint32_t(p[3]);
}

int main() {
    const unsigned char packet[] = {0xff, 0x01, 0x00, 0x00, 0x00, 0x2a, 0x00, 0x00, 0x80, 0x3f};

    std::cout << read_le32(packet + 1) << '\n';     // offset 1: misaligned, still fine
    std::cout << read_be32(packet + 2) << '\n';

    float f;
    std::uint32_t bits = read_le32(packet + 6);    // a little-endian float in the packet
    std::memcpy(&f, &bits, sizeof f);
    std::cout << f << '\n';
}
```

```output
1
42
1
```

> **Tip:** Don't be afraid of the shifts being slow. GCC and Clang recognize `read_le32` as a single
> 32-bit load on little-endian machines, and `read_be32` as a load plus a `bswap` instruction.

## Objects need lifetimes, not just bytes

Even with correct casts, you can only use an object that **exists**. Bytes from `malloc` or a `char`
buffer aren't automatically a `Widget`. C++20 relaxed this for **implicit-lifetime types** (scalars,
arrays, and aggregates/trivial classes): operations like `malloc`, `std::memcpy` into storage, and
starting the lifetime of a `char`/`std::byte` array implicitly create such objects when needed. For
everything else (a type with a constructor that does real work, a `std::string`), you must construct it
with placement `new` (see the "Memory Management" module).

```cpp
struct Header { std::uint32_t magic; std::uint16_t version; };     // implicit-lifetime type

alignas(Header) unsigned char buf[sizeof(Header)];
read_from_file(buf, sizeof buf);
Header h;
std::memcpy(&h, buf, sizeof h);              // always correct: copy into a real Header

auto* p = reinterpret_cast<Header*>(buf);    // gray zone before C++23; C++23 adds
                                             // std::start_lifetime_as<Header>(buf) to make it explicit
```

And `memcpy` only works for **trivially copyable** types. Copying the bytes of a `std::string` or a
`std::vector` duplicates their internal pointers; destroying both copies frees the same buffer twice.

## Cheat sheet

| Goal | Do | Don't |
| --- | --- | --- |
| Look at an object's bytes | `reinterpret_cast<const unsigned char*>` / `std::byte*`, `std::as_bytes` | cast to `std::uint16_t*` |
| Reinterpret bits as another type | `std::bit_cast`, `std::memcpy` | pointer casts, unions |
| Read an integer from a buffer | shifts (portable byte order), or `memcpy` + byte swap | `*(uint32_t*)(buf + off)` |
| Get bits of a float | `std::bit_cast<std::uint32_t>(f)` | `*(int*)&f` |
| Copy a non-trivial object | its copy constructor | `memcpy` |

:::quiz
Through which pointer types may you legally **read** the bytes of an `int` object? (select all that apply)

- [x] `unsigned char*`
- [x] `std::byte*`
- [x] `char*`
- [ ] `std::uint16_t*`
- [x] `unsigned int*`

`char`, `unsigned char` and `std::byte` may alias any object, and the unsigned variant of a type may
alias the signed one. Reading an `int` through `std::uint16_t*` violates strict aliasing.
:::

:::quiz
`std::bit_cast<std::uint64_t>(3.0)` (where `3.0` is a `double`) is:

- [x] well defined, and usable in a `constexpr` context
- [ ] undefined behavior
- [ ] a compile error, because `double` is not an integer type

Both types are trivially copyable and 8 bytes, so `bit_cast` is valid and even `constexpr`. It returns the
IEEE-754 bit pattern `0x4008000000000000`.
:::

:::exercise Float anatomy {easy}
An IEEE-754 `float` is 32 bits: 1 sign bit, 8 exponent bits, 23 mantissa (fraction) bits. Take floats
apart with `std::bit_cast`.

**Input:** floats until the input ends.
**Output:** one line per float: `hex=0xHHHHHHHH sign=S exponent=E mantissa=0xMMMMMM`, where `HHHHHHHH`
is all 32 bits (8 lowercase hex digits), `S` is the sign bit (`0` or `1`), `E` the raw biased exponent
in decimal (bits 23 to 30), and `MMMMMM` the 23 mantissa bits as 6 lowercase hex digits.

Example: `1` prints `hex=0x3f800000 sign=0 exponent=127 mantissa=0x000000`.

```cpp starter
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>

int main() {
    float f;
    while (std::cin >> f) {
        std::cout << "hex=0x00000000 sign=0 exponent=0 mantissa=0x000000\n";
    }
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>

int main() {
    float f;
    while (std::cin >> f) {
        const auto bits = std::bit_cast<std::uint32_t>(f);
        const std::uint32_t sign = bits >> 31;
        const std::uint32_t exponent = (bits >> 23) & 0xff;
        const std::uint32_t mantissa = bits & 0x7fffff;
        std::cout << std::hex << std::setfill('0') << "hex=0x" << std::setw(8) << bits << std::dec
                  << " sign=" << sign << " exponent=" << exponent << std::hex << " mantissa=0x"
                  << std::setw(6) << mantissa << std::dec << '\n';
    }
}
```

```hint
`auto bits = std::bit_cast<std::uint32_t>(f);` then use shifts and masks: the exponent is
`(bits >> 23) & 0xff`, the mantissa `bits & 0x7fffff`.
```

```stdin
1
-2.5
```

```expected
hex=0x3f800000 sign=0 exponent=127 mantissa=0x000000
hex=0xc0200000 sign=1 exponent=128 mantissa=0x200000
```

```stdin
0.1
-0
0
3.40282347e38
1e-45
```

```expected hidden
hex=0x3dcccccd sign=0 exponent=123 mantissa=0x4ccccd
hex=0x80000000 sign=1 exponent=0 mantissa=0x000000
hex=0x00000000 sign=0 exponent=0 mantissa=0x000000
hex=0x7f7fffff sign=0 exponent=254 mantissa=0x7fffff
hex=0x00000001 sign=0 exponent=0 mantissa=0x000001
```

```checks
must bit_cast :: Use std::bit_cast to get the bits.
mustnot reinterpret_cast|union :: Don't pun through pointers or unions.
```
:::

:::exercise Decode a packet {medium}
Read fields out of a binary packet without undefined behavior.

**Input:** `n`, then `n` bytes as two-digit hex numbers. Then commands until the input ends, each
`TYPE OFFSET` (offset in decimal):

| `TYPE` | Field |
| --- | --- |
| `u8` | unsigned 8-bit |
| `u16le`, `u16be` | unsigned 16-bit, little- / big-endian |
| `u32le`, `u32be` | unsigned 32-bit, little- / big-endian |
| `i32le` | signed 32-bit two's complement, little-endian |
| `f32le` | IEEE-754 float, little-endian |

**Output:** one line per command: the value in decimal (floats with default `std::cout` formatting), or
`out of bounds` if the field doesn't fit entirely inside the packet.

Assemble values from bytes with shifts (so it works on any machine), and convert bit patterns with
`std::bit_cast` or `std::memcpy`. No pointer casts.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<unsigned char> packet;
    for (int i = 0; i < n; ++i) {
        unsigned value;
        std::cin >> std::hex >> value;
        packet.push_back(static_cast<unsigned char>(value));
    }
    std::cin >> std::dec;
    std::string type;
    std::size_t offset;
    while (std::cin >> type >> offset) {
        std::cout << int(packet[offset]) << '\n';
    }
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <iostream>
#include <map>
#include <string>
#include <vector>

std::uint32_t read(const std::vector<unsigned char>& p, std::size_t off, std::size_t width, bool little) {
    std::uint32_t v = 0;
    for (std::size_t i = 0; i < width; ++i) {
        std::size_t shift = little ? 8 * i : 8 * (width - 1 - i);
        v |= std::uint32_t(p[off + i]) << shift;
    }
    return v;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<unsigned char> packet;
    for (int i = 0; i < n; ++i) {
        unsigned value;
        std::cin >> std::hex >> value;
        packet.push_back(static_cast<unsigned char>(value));
    }
    std::cin >> std::dec;

    const std::map<std::string, std::size_t> widths{
        {"u8", 1}, {"u16le", 2}, {"u16be", 2}, {"u32le", 4}, {"u32be", 4}, {"i32le", 4}, {"f32le", 4}};

    std::string type;
    std::size_t offset;
    while (std::cin >> type >> offset) {
        const std::size_t width = widths.at(type);
        if (offset > packet.size() || packet.size() - offset < width) {   // no overflow in offset + width
            std::cout << "out of bounds\n";
            continue;
        }
        const bool little = type.ends_with("le") || type == "u8";
        const std::uint32_t raw = read(packet, offset, width, little);
        if (type == "i32le") std::cout << std::bit_cast<std::int32_t>(raw) << '\n';
        else if (type == "f32le") std::cout << std::bit_cast<float>(raw) << '\n';
        else std::cout << raw << '\n';
    }
}
```

```hint
One helper `read(packet, offset, width, little_endian)` that ORs bytes together with shifts covers every
integer type. For big-endian, the first byte is the most significant.
```

```hint
Signed and float fields have the same bits as `u32le`: convert the `std::uint32_t` with
`std::bit_cast<std::int32_t>` or `std::bit_cast<float>`.
```

```hint
Bounds: the field needs `offset + width <= n`. Offsets can be huge, so compare as
`offset > n || n - offset < width` to avoid overflow.
```

```stdin
10
ff 01 00 00 00 2a 00 00 80 3f
u8 0
u32le 1
u32be 2
u16le 0
u16be 0
f32le 6
```

```expected
255
1
42
511
65281
1
```

```stdin
4
fe ff ff ff
i32le 0
u32le 0
u16be 2
u32le 1
u8 3
u8 4
```

```expected hidden
-2
4294967294
65535
out of bounds
255
out of bounds
```

```stdin
8
00 00 c0 7f 00 00 00 c0
f32le 4
i32le 4
u16le 7
u16le 18446744073709551615
```

```expected hidden
-2
-1073741824
out of bounds
out of bounds
```

```checks
mustnot reinterpret_cast :: Don't cast pointers: assemble the value from bytes.
```
:::

:::exercise Walking the float line {hard}
Because of the way IEEE-754 is designed, the bit patterns of finite floats of the **same sign** are
ordered like the floats themselves: the next float above a positive `x` has bits `bits(x) + 1`. Use that
to step through floats and to measure distances in **ULPs** (units in the last place: the number of
representable floats between two values).

**Input:** commands until the input ends (all values are finite floats, never NaN):

| Command | Output |
| --- | --- |
| `next X` | the smallest float greater than `X` |
| `prev X` | the largest float less than `X` |
| `ulps A B` | the number of steps from `A` to `B` (always non-negative); `+0` and `-0` count as the same point |

Print floats with `std::setprecision(9)` (enough digits to identify every float uniquely). Tests never
step past the largest finite float.

Work on the bits with `std::bit_cast`; don't use `std::nextafter`.

```cpp starter
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::cout << std::setprecision(9);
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

// Map a float to an integer that is ordered the same way as the floats:
// positives keep their bits, negatives become the negated magnitude. +0 and -0 both map to 0.
std::int64_t ordered(float f) {
    const auto bits = std::bit_cast<std::uint32_t>(f);
    const std::int64_t magnitude = bits & 0x7fffffff;
    return (bits >> 31) ? -magnitude : magnitude;
}

float from_ordered(std::int64_t k) {
    const std::uint32_t magnitude = static_cast<std::uint32_t>(k < 0 ? -k : k);
    return std::bit_cast<float>(k < 0 ? (magnitude | 0x80000000u) : magnitude);
}

int main() {
    std::cout << std::setprecision(9);
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "next" || cmd == "prev") {
            float x;
            std::cin >> x;
            std::int64_t k = ordered(x) + (cmd == "next" ? 1 : -1);
            std::cout << from_ordered(k) << '\n';
        } else if (cmd == "ulps") {
            float a, b;
            std::cin >> a >> b;
            std::int64_t d = ordered(a) - ordered(b);
            std::cout << (d < 0 ? -d : d) << '\n';
        }
    }
}
```

```hint
Map each float to a signed integer that sorts the same way: for a positive float, its bits; for a
negative float, minus its magnitude bits (`bits & 0x7fffffff`). Then `next` is `+1`, `prev` is `-1`, and
`ulps` is the absolute difference.
```

```hint
With that mapping both zeros become `0`. Going from `0` downward gives `-1`, which maps back to the
negative float with magnitude bits `1`: the smallest negative denormal, about `-1.4e-45`.
```

```hint
Use a 64-bit integer for the mapped values: the distance between the largest negative and largest
positive float doesn't fit in 32 bits.
```

```stdin
next 1
prev 1
ulps 1 1.00000012
ulps 1 2
```

```expected
1.00000012
0.99999994
1
8388608
```

```stdin
next 0
prev 0
next -0
prev -1.40129846e-45
ulps -0 0
ulps -1 1
```

```expected hidden
1.40129846e-45
-1.40129846e-45
1.40129846e-45
-2.80259693e-45
0
2130706432
```

```stdin
next -1
prev -1
next 3.40282326e38
ulps 3.40282347e38 -3.40282347e38
ulps 0.1 0.2
next 16777216
```

```expected hidden
-0.99999994
-1.00000012
3.40282347e+38
4278190078
8388608
16777218
```

```checks
must bit_cast :: Work on the bit patterns with std::bit_cast.
mustnot nextafter|nexttoward :: Step through the bits yourself instead of calling std::nextafter.
```
:::
