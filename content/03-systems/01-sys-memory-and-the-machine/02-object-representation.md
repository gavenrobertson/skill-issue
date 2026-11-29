---
title: Object Representation, Alignment and Endianness
summary: How C++ objects become bytes: sizeof and alignof on x86-64, why structs get padding and how to avoid it, empty classes and vptrs, two's complement, and the byte order of multi-byte values.
---

## Every object is a sequence of bytes

To the machine, a C++ object is just `sizeof(T)` consecutive bytes starting at some address. Its
**object representation** is those bytes; its **value representation** is the subset of bits that
actually determine its value (the rest is **padding**). Systems code constantly crosses between the two
views: writing structs to files, parsing network packets, laying out data for the cache. To do that
correctly you need to know three things: how big things are, where they may start (alignment), and in
which order their bytes are stored (endianness).

## Sizes and alignment on x86-64 Linux

The standard only gives minimums (an `int` is at least 16 bits). Each platform's **ABI** fixes the
actual numbers. On x86-64 Linux (the *LP64* model: `long` and pointers are 64-bit) they are:

| Type | `sizeof` | `alignof` |
| --- | --- | --- |
| `char`, `signed char`, `unsigned char`, `bool`, `std::byte` | 1 | 1 |
| `short` | 2 | 2 |
| `int`, `float`, `char32_t`, `wchar_t` | 4 | 4 |
| `long`, `long long`, `double`, `std::size_t`, any pointer | 8 | 8 |
| `long double` | 16 | 16 |
| `std::max_align_t` | 32 | 16 |

> **Note:** 64-bit Windows uses *LLP64*: `long` is 4 bytes there. Code that must be portable uses
> `std::int64_t`, `std::uint32_t` and friends from `<cstdint>`, which have the same size everywhere.

**Alignment** is the rule that an object of type `T` must start at an address that is a multiple of
`alignof(T)`. CPUs load data in aligned chunks; an `int` that straddles two chunks (or two cache lines,
or two pages) needs two loads, cannot be accessed atomically, and on some architectures faults outright.
`alignof` is always a power of two, and `sizeof(T)` is always a multiple of `alignof(T)`, so that every
element of a `T[]` array is aligned too.

## Structs and padding

The compiler lays out members **in declaration order**, placing each one at the next offset that
satisfies its alignment, and inserts unused **padding bytes** where needed. The struct's alignment is the
largest member alignment, and its size is rounded up to a multiple of that (**tail padding**).

```cpp run
#include <cstddef>
#include <iostream>

struct Bad {       // offset
    char a;        // 0
                   // 1..3   padding (b must start at a multiple of 4)
    int b;         // 4..7
    char c;        // 8
                   // 9..11  tail padding (size must be a multiple of alignof = 4)
};

struct Good {
    int b;         // 0..3
    char a;        // 4
    char c;        // 5
                   // 6..7   tail padding
};

struct Mixed {
    char tag;      // 0
    double value;  // 8   (7 bytes of padding before it)
    short count;   // 16
};                 // size 24: 5 bytes of tail padding

int main() {
    std::cout << "Bad:   sizeof " << sizeof(Bad) << ", alignof " << alignof(Bad)
              << ", c at " << offsetof(Bad, c) << '\n';
    std::cout << "Good:  sizeof " << sizeof(Good) << ", alignof " << alignof(Good) << '\n';
    std::cout << "Mixed: sizeof " << sizeof(Mixed) << ", value at " << offsetof(Mixed, value)
              << ", count at " << offsetof(Mixed, count) << '\n';
    Mixed arr[4];
    std::cout << "Mixed[4]: " << sizeof(arr) << " bytes\n";
}
```

```output
Bad:   sizeof 12, alignof 4, c at 8
Good:  sizeof 8, alignof 4
Mixed: sizeof 24, value at 8, count at 16
Mixed[4]: 96 bytes
```

`offsetof(Type, member)` (from `<cstddef>`) gives a member's byte offset. It's only guaranteed to work for
**standard-layout** types (no virtual functions, all members with the same access, and so on).

The rule of thumb that falls out: **declare members from largest alignment to smallest**. Then nothing
ever needs padding except possibly at the end. That matters when you have millions of objects: `Bad` is
50% bigger than `Good`, which means 50% more cache misses when you scan an array of them.

The compiler never reorders members for you, because the order is part of the type's ABI: other code
(and `offsetof`, and files written by older versions) depends on it.

### Controlling alignment

`alignas(N)` raises an object's or member's alignment (never lowers it). The classic use is giving a
hot variable a cache line of its own:

```cpp run
#include <iostream>

struct alignas(64) Counter {    // every Counter starts on a 64-byte boundary
    long value = 0;
};

struct Buffer {
    alignas(16) unsigned char bytes[10];   // 16-byte aligned storage, e.g. for SIMD loads
    int used = 0;
};

int main() {
    std::cout << sizeof(Counter) << ' ' << alignof(Counter) << '\n';
    std::cout << sizeof(Buffer) << ' ' << alignof(Buffer) << '\n';
}
```

```output
64 64
16 16
```

GCC also has `__attribute__((packed))` (and MSVC `#pragma pack`), which removes padding entirely. It's
tempting for matching a file format byte for byte, but members become misaligned: the compiler has to use
slower byte-wise access, and taking a pointer or reference to a packed member is dangerous (GCC warns
"taking address of packed member may result in an unaligned pointer value"). Prefer reading a byte buffer
with `std::memcpy` into a normal struct (see "Bytes, memcpy and bit_cast").

```cpp
struct __attribute__((packed)) Header {   // sizeof(Header) == 7, alignof == 1
    char tag;
    std::uint32_t length;     // at offset 1: misaligned
    std::uint16_t flags;
};
```

### Empty classes, vptrs and `[[no_unique_address]]`

```cpp run
#include <iostream>

struct Empty {};
struct Base { virtual ~Base() = default; int x = 0; };   // has a hidden vptr
struct WithEmpty { Empty e; int x; };
struct Compact { [[no_unique_address]] Empty e; int x; };  // C++20
struct Derived : Empty { int x; };                         // empty base optimization

int main() {
    std::cout << "Empty " << sizeof(Empty) << '\n'
              << "Base " << sizeof(Base) << '\n'
              << "WithEmpty " << sizeof(WithEmpty) << '\n'
              << "Compact " << sizeof(Compact) << '\n'
              << "Derived " << sizeof(Derived) << '\n';
}
```

```output
Empty 1
Base 16
WithEmpty 8
Compact 4
Derived 4
```

- An empty class still has size 1, because two distinct objects must have distinct addresses.
- A class with virtual functions carries a hidden **vptr** (8 bytes on x86-64, at offset 0 in the Itanium
  C++ ABI used by GCC and Clang) pointing to its class's vtable. That's why `Base` is 16, not 4.
- As a member, an empty class costs a byte plus padding; as a **base class** it costs nothing (the
  *empty base optimization*), and `[[no_unique_address]]` gives members the same treatment. Standard
  library containers use this for stateless allocators and comparators.

## Integers: two's complement

Since C++20, signed integers are guaranteed to be **two's complement**: `-1` is all one bits, and the
value of an `N`-bit pattern is the unsigned value minus `2^N` if the top bit is set. Conversions between
signed and unsigned of the same size keep the bits and reinterpret them. (Signed *overflow* in arithmetic
is still undefined behavior; unsigned arithmetic wraps modulo `2^N`.)

```cpp run
#include <cstdint>
#include <iostream>

int main() {
    std::int8_t a = -1;
    std::int8_t b = -128;
    std::cout << int(static_cast<std::uint8_t>(a)) << ' ' << int(static_cast<std::uint8_t>(b)) << '\n';
    std::uint8_t c = 200;
    std::cout << int(static_cast<std::int8_t>(c)) << '\n';        // 200 - 256
    std::uint32_t u = 0;
    --u;                                                            // wraps: well defined
    std::cout << u << '\n';
}
```

```output
255 128
-56
4294967295
```

## Endianness: the order of the bytes

A 4-byte `std::uint32_t` holding `0x12345678` occupies 4 consecutive addresses. Which byte goes first?

- **Little-endian** (x86-64, ARM in practice, RISC-V): the *least* significant byte at the lowest
  address: `78 56 34 12`.
- **Big-endian** ("network byte order", many file formats, some older CPUs): the *most* significant
  byte first: `12 34 56 78`.

C++20 lets you ask with `std::endian` from `<bit>`, and you can look at an object's bytes by copying them
into an array of `unsigned char` (always allowed; the "Bytes" lesson explains why):

```cpp run
#include <array>
#include <bit>
#include <cstdint>
#include <cstring>
#include <iomanip>
#include <iostream>

int main() {
    if constexpr (std::endian::native == std::endian::little) std::cout << "little-endian\n";
    else if constexpr (std::endian::native == std::endian::big) std::cout << "big-endian\n";

    std::uint32_t x = 0x12345678;
    std::array<unsigned char, sizeof x> bytes;
    std::memcpy(bytes.data(), &x, sizeof x);

    std::cout << std::hex << std::setfill('0');
    for (unsigned char b : bytes) std::cout << std::setw(2) << int(b) << ' ';
    std::cout << '\n';
}
```

```output
little-endian
78 56 34 12
```

Endianness only matters when bytes cross a boundary: written to a file, sent over a network, or
reinterpreted. Arithmetic like `x >> 8` or `x & 0xff` works on *values*, so it gives the same answer on
every machine. That is the key to portable code: **build and take apart multi-byte values with shifts**,
never by assuming a byte order:

```cpp
// portable: the same bytes on every machine
void put_be32(unsigned char* out, std::uint32_t v) {
    out[0] = v >> 24; out[1] = v >> 16; out[2] = v >> 8; out[3] = v;
}
std::uint32_t get_le32(const unsigned char* in) {
    return in[0] | (in[1] << 8) | (in[2] << 16) | (std::uint32_t(in[3]) << 24);
}
```

C++23 adds `std::byteswap` to reverse the bytes of an integer; GCC also has `__builtin_bswap32/64`.

## Padding bytes have no value

Padding bytes are not initialized and are not copied reliably, so two structs with equal members can
have different bytes. Never compare structs with `std::memcmp` or hash their raw bytes, unless
`std::has_unique_object_representations_v<T>` is true (no padding, no floating point quirks):

```cpp run
#include <iostream>
#include <type_traits>

struct Padded { char c; int i; };
struct Dense { int a; int b; };

int main() {
    std::cout << std::boolalpha
              << std::has_unique_object_representations_v<Padded> << ' '
              << std::has_unique_object_representations_v<Dense> << ' '
              << std::has_unique_object_representations_v<float> << '\n';
}
```

```output
false true false
```

(`float` is `false` because `+0.0` and `-0.0` compare equal but have different bits.) Writing a padded
struct straight to a file also leaks whatever happened to be in the padding: a classic source of
information leaks in kernels and network protocols.

## Common mistakes

- **Assuming `sizeof(long) == 8`** in portable code, or `sizeof(int) == 4` on exotic platforms. Use fixed-width types.
- **Adding up member sizes** to get a struct's size. Padding makes `sizeof` larger; use `sizeof` and `offsetof`.
- **`memcmp`-ing or hashing structs with padding.**
- **Writing structs to disk or the network with `write(fd, &s, sizeof s)`.** That bakes in padding,
  endianness and the compiler's layout. Serialize each field explicitly.
- **Packed structs** to "fix" alignment: misaligned members, slow access and unaligned pointers.

:::quiz
On x86-64 Linux, what are `sizeof` of these two structs?

```cpp
struct A { char c; double d; char e; };
struct B { double d; char c; char e; };
```

- [ ] 10 and 10
- [ ] 16 and 16
- [x] 24 and 16
- [ ] 24 and 10

In `A`, `d` must start at offset 8 (7 padding bytes after `c`), `e` is at 16, and the size rounds up to
24. In `B`, `d` is at 0, `c` and `e` at 8 and 9, and the size rounds up to 16 (a multiple of 8).
:::

:::quiz
On x86-64, `std::uint32_t x = 0x0A0B0C0D;` is stored at address `p`. What is the byte at `p + 1`?

- [ ] `0x0A`
- [ ] `0x0B`
- [x] `0x0C`
- [ ] `0x0D`

x86-64 is little-endian: the least significant byte `0x0D` is at `p`, then `0x0C`, `0x0B`, `0x0A`.
:::

:::exercise Bytes of an integer {easy}
Print the bytes of 32-bit unsigned integers in both byte orders, computed **with shifts and masks**
(so your answer doesn't depend on the machine's own byte order).

**Input:** unsigned 32-bit integers in decimal, until the input ends.
**Output:** one line per number: `LE: b0 b1 b2 b3 BE: b0 b1 b2 b3`, each byte as two lowercase hex digits.
`LE` is the little-endian order (least significant byte first), `BE` the big-endian order.

Example: `305419896` (`0x12345678`) prints `LE: 78 56 34 12 BE: 12 34 56 78`.

```cpp starter
#include <cstdint>
#include <iomanip>
#include <iostream>

int main() {
    std::uint32_t x;
    while (std::cin >> x) {
        std::cout << "LE: BE:\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>

int main() {
    std::uint32_t x;
    while (std::cin >> x) {
        unsigned bytes[4];
        for (int i = 0; i < 4; ++i) bytes[i] = (x >> (8 * i)) & 0xff;   // bytes[0] = least significant

        std::cout << std::hex << std::setfill('0') << "LE:";
        for (int i = 0; i < 4; ++i) std::cout << ' ' << std::setw(2) << bytes[i];
        std::cout << " BE:";
        for (int i = 3; i >= 0; --i) std::cout << ' ' << std::setw(2) << bytes[i];
        std::cout << std::dec << '\n';
    }
}
```

```hint
Byte `i` (counting from the least significant) is `(x >> (8 * i)) & 0xff`.
```

```hint
`std::setw(2)` only applies to the next output, so repeat it before each byte; `std::setfill('0')` is sticky.
```

```stdin
305419896
```

```expected
LE: 78 56 34 12 BE: 12 34 56 78
```

```stdin
0
4294967295
1
256
```

```expected hidden
LE: 00 00 00 00 BE: 00 00 00 00
LE: ff ff ff ff BE: ff ff ff ff
LE: 01 00 00 00 BE: 00 00 00 01
LE: 00 01 00 00 BE: 00 00 01 00
```

```checks
must >> :: Extract the bytes with shifts.
mustnot memcpy|reinterpret_cast|bit_cast :: Use shifts and masks, not the machine's own representation.
```
:::

:::exercise Struct layout calculator {medium}
Compute a struct's layout exactly like GCC does on x86-64 Linux.

**Input:** one member per line, `TYPE NAME`, until the input ends. `TYPE` is one of `char`, `bool`,
`short`, `int`, `float`, `long`, `double`, `pointer`, optionally followed by an array size in brackets
with no spaces, like `int[3]` (an array has the element's alignment and `N` times its size).

**Output:** one line per member, `NAME: offset O, size S`, in declaration order. Before a member that
needs padding print `(P bytes padding)`, and after the last member, if the size has to be rounded up,
print `(P bytes tail padding)`. Finish with `sizeof=S alignof=A`. A struct with no members is an empty
class: `sizeof=1 alignof=1`.

```text
char a        ->  a: offset 0, size 1
int b             (3 bytes padding)
char c            b: offset 4, size 4
                  c: offset 8, size 1
                  (3 bytes tail padding)
                  sizeof=12 alignof=4
```

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string type, name;
    while (std::cin >> type >> name) {
        std::cout << name << ": offset 0, size 0\n";
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

int main() {
    const std::map<std::string, std::size_t> sizes{
        {"char", 1}, {"bool", 1}, {"short", 2}, {"int", 4},
        {"float", 4}, {"long", 8}, {"double", 8}, {"pointer", 8}};

    std::size_t offset = 0, align = 1;
    bool any = false;
    std::string type, name;
    while (std::cin >> type >> name) {
        std::size_t count = 1;
        if (auto bracket = type.find('['); bracket != std::string::npos) {
            count = std::stoul(type.substr(bracket + 1));
            type = type.substr(0, bracket);
        }
        std::size_t a = sizes.at(type);              // alignment == size for every scalar here
        std::size_t padding = (a - offset % a) % a;
        if (padding) std::cout << '(' << padding << " bytes padding)\n";
        offset += padding;
        std::cout << name << ": offset " << offset << ", size " << a * count << '\n';
        offset += a * count;
        if (a > align) align = a;
        any = true;
    }
    if (!any) offset = 1;                            // empty class
    std::size_t tail = (align - offset % align) % align;
    if (tail) std::cout << '(' << tail << " bytes tail padding)\n";
    std::cout << "sizeof=" << offset + tail << " alignof=" << align << '\n';
}
```

```hint
The padding needed to bring `offset` up to a multiple of `a` is `(a - offset % a) % a`.
```

```hint
The struct's alignment is the largest member alignment; its size is the end of the last member rounded
up to a multiple of that.
```

```stdin
char a
int b
char c
```

```expected
a: offset 0, size 1
(3 bytes padding)
b: offset 4, size 4
c: offset 8, size 1
(3 bytes tail padding)
sizeof=12 alignof=4
```

```stdin
double d
char c
short s
int i
```

```expected hidden
d: offset 0, size 8
c: offset 8, size 1
(1 bytes padding)
s: offset 10, size 2
i: offset 12, size 4
sizeof=16 alignof=8
```

```stdin
char tag
char[13] name
pointer next
bool flag
```

```expected hidden
tag: offset 0, size 1
name: offset 1, size 13
(2 bytes padding)
next: offset 16, size 8
flag: offset 24, size 1
(7 bytes tail padding)
sizeof=32 alignof=8
```

```stdin
```

```expected hidden
sizeof=1 alignof=1
```
:::

:::exercise Pack the structs {hard}
You're auditing a codebase's data structures. For each struct, report its size, its alignment, how many
bytes are wasted on padding, and the smallest size it could have if its members were reordered.

**Input:** one or more struct definitions until the input ends. Each starts with a line `struct NAME`,
then member lines `TYPE MEMBER`, then a line `end`. `TYPE` is a scalar (`char`, `bool`, `short`, `int`,
`float`, `long`, `double`, `pointer`, with x86-64 sizes) **or the name of a struct defined earlier**,
optionally with an array size like `int[3]` or `Point[4]`. A struct member keeps its own layout (size and
alignment); only the members of the struct being analyzed may be reordered. Structs can be empty.

**Output:** one line per struct, in input order:

```text
NAME: sizeof=S alignof=A padding=P best=B
```

`padding` is `sizeof` minus the sum of the member sizes. `best` is the smallest `sizeof` achievable by
reordering this struct's members.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Layout {
    std::size_t size;
    std::size_t align;
};

std::size_t round_up(std::size_t n, std::size_t a) { return (n + a - 1) / a * a; }

// lays members out in the given order and returns the struct's layout
Layout lay_out(const std::vector<Layout>& members) {
    std::size_t offset = 0, align = 1;
    for (const Layout& m : members) {
        offset = round_up(offset, m.align) + m.size;
        align = std::max(align, m.align);
    }
    if (members.empty()) return {1, 1};
    return {round_up(offset, align), align};
}

int main() {
    std::map<std::string, Layout> types{
        {"char", {1, 1}}, {"bool", {1, 1}}, {"short", {2, 2}}, {"int", {4, 4}},
        {"float", {4, 4}}, {"long", {8, 8}}, {"double", {8, 8}}, {"pointer", {8, 8}}};

    std::string word;
    while (std::cin >> word) {           // word == "struct"
        std::string name;
        std::cin >> name;
        std::vector<Layout> members;
        std::string type;
        while (std::cin >> type && type != "end") {
            std::string member;
            std::cin >> member;
            std::size_t count = 1;
            if (auto bracket = type.find('['); bracket != std::string::npos) {
                count = std::stoul(type.substr(bracket + 1));
                type = type.substr(0, bracket);
            }
            Layout t = types.at(type);
            members.push_back({t.size * count, t.align});
        }
        Layout actual = lay_out(members);
        std::size_t used = 0;
        for (const Layout& m : members) used += m.size;

        // largest alignment first: every offset is then automatically aligned
        std::stable_sort(members.begin(), members.end(),
                         [](const Layout& a, const Layout& b) { return a.align > b.align; });
        Layout best = lay_out(members);

        std::cout << name << ": sizeof=" << actual.size << " alignof=" << actual.align
                  << " padding=" << actual.size - used << " best=" << best.size << '\n';
        types[name] = actual;
    }
}
```

```hint
Write one function that lays out a list of `(size, align)` members in order. Then you can call it for the
declared order and for a reordered list.
```

```hint
Sorting members by decreasing alignment is optimal here: every size is a multiple of its alignment and
alignments are powers of two, so each member then starts exactly where the previous one ends.
```

```hint
An empty struct has size 1, so its padding is 1 (it has no members), and it's still size 1 when used as a
member. Arrays of structs: `Point[4]` has `4 * sizeof(Point)` bytes and `alignof(Point)`.
```

```stdin
struct Bad
char a
int b
char c
end
struct Mixed
char tag
double value
short count
end
```

```expected
Bad: sizeof=12 alignof=4 padding=6 best=8
Mixed: sizeof=24 alignof=8 padding=13 best=16
```

```stdin
struct Point
float x
float y
end
struct Node
char kind
Point[3] pts
pointer next
short id
char[3] flags
end
```

```expected hidden
Point: sizeof=8 alignof=4 padding=0 best=8
Node: sizeof=48 alignof=8 padding=10 best=40
```

```stdin
struct Empty
end
struct Holder
Empty e
int x
Empty f
end
```

```expected hidden
Empty: sizeof=1 alignof=1 padding=1 best=1
Holder: sizeof=12 alignof=4 padding=6 best=8
```

```stdin
struct Tight
long a
int b
short c
char d
char e
end
```

```expected hidden
Tight: sizeof=16 alignof=8 padding=0 best=16
```
:::
