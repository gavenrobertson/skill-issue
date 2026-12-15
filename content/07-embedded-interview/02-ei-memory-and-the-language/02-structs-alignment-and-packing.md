---
title: Structs, Alignment and Packing
summary: Day 5. Alignment and padding rules, sizeof puzzles and how to compute them in your head, reordering members, packed structs and what they cost, bit-fields and why they are not portable for registers, unions and type punning (memcpy and std::bit_cast versus undefined behavior), and strict aliasing.
---

"What is `sizeof` this struct?" is the most common whiteboard question in embedded interviews after bit
manipulation. It tests whether you know the alignment rules, and the follow-ups ("how do you make it
smaller?", "what does `packed` cost?", "can I map this struct onto a register block or a received packet?")
test whether you have shipped firmware. Two rules and a handful of facts cover all of it.

## The two rules

Every type has an **alignment** (`alignof(T)`): its address must be a multiple of it. For built-in types
it is usually the size: `char` 1, `std::uint16_t` 2, `int`/`float`/`std::uint32_t` 4. `double` and
`std::uint64_t` are 8 on x86-64 and on ARM (AAPCS), but 4 inside structs on 32-bit x86 Linux. Pointers are
4 on a 32-bit MCU and 8 on a 64-bit host.

1. **Each member is placed at the next offset that is a multiple of its alignment.** The gap is padding.
2. **The struct's size is rounded up to a multiple of its own alignment**, which is the largest member
   alignment. That tail padding makes every element of an array correctly aligned.

```cpp run
#include <cstddef>
#include <cstdint>
#include <cstdio>

struct Bad {           // offsets: a 0, (3 pad), b 4, c 8, (3 pad) -> 12
    char a;
    std::int32_t b;
    char c;
};

struct Good {          // b 0, a 4, c 5, (2 pad) -> 8
    std::int32_t b;
    char a;
    char c;
};

struct Mixed {         // a 0, (1 pad), b 2, c 4, (3 pad), d 8 -> 16
    std::uint8_t a;
    std::uint16_t b;
    std::uint8_t c;
    double d;
};

int main() {
    std::printf("Bad   size %zu align %zu, offsetof(b) %zu, offsetof(c) %zu\n", sizeof(Bad), alignof(Bad),
                offsetof(Bad, b), offsetof(Bad, c));
    std::printf("Good  size %zu align %zu\n", sizeof(Good), alignof(Good));
    std::printf("Mixed size %zu align %zu, offsetof(d) %zu\n", sizeof(Mixed), alignof(Mixed), offsetof(Mixed, d));
    Bad arr[3];
    std::printf("Bad[3] is %zu bytes\n", sizeof arr);
}
```

```output
Bad   size 12 align 4, offsetof(b) 4, offsetof(c) 8
Good  size 8 align 4
Mixed size 16 align 8, offsetof(d) 8
Bad[3] is 36 bytes
```

**Reducing padding**: order members by decreasing alignment (8-byte, then 4, 2, 1). When every member's
size is a multiple of its alignment (true for built-in types and arrays of them), this leaves only tail
padding. Grouping fields that are used together (for cache lines, or so a DMA descriptor is contiguous)
sometimes matters more than the last few bytes; say so if asked.

:::quiz
On a 64-bit host, what is `sizeof(S)`?

```cpp
struct S {
    char a;
    int b;
    char c;
};
```

- [ ] 6
- [ ] 8
- [x] 12
- [ ] 16

`a` at 0, three bytes of padding, `b` at 4, `c` at 8, then three bytes of tail padding so the size (12) is a
multiple of the alignment (4). Moving `c` next to `a` gives 8.
:::

:::quiz
On a 64-bit host, what is `sizeof(T)`?

```cpp
struct T {
    std::uint8_t a;
    std::uint16_t b;
    std::uint8_t c;
};
```

- [ ] 4
- [x] 6
- [ ] 8
- [ ] 5

`a` at 0, one byte of padding, `b` at 2, `c` at 4, and one byte of tail padding to reach a multiple of 2.
:::

:::quiz
On a 64-bit host, what is `sizeof(U)`?

```cpp
struct U {
    char tag[5];
    int value;
};
```

- [ ] 9
- [x] 12
- [ ] 16
- [ ] 10

An array has the alignment of its element, so `tag` needs no padding before it and occupies bytes 0 to 4.
`value` needs a multiple of 4, so it goes at 8 after three bytes of padding: 12 bytes, already a multiple
of 4.
:::

:::quiz
On a 32-bit Cortex-M (AAPCS), what are `sizeof` and `alignof` of `struct { char c; double d; }`?

- [ ] 12 and 4
- [x] 16 and 8
- [ ] 9 and 1
- [ ] 12 and 8

AAPCS gives `double` 8-byte alignment, so `d` goes at offset 8 and the struct is 16 bytes, aligned to 8. On
32-bit x86 Linux (i386 System V) a `double` inside a struct is only 4-aligned, giving 12. Exactly the kind of
difference that breaks a struct shared between an MCU and a PC tool.
:::

:::quiz
On a 64-bit host, `struct Node { std::uint32_t id; Node* next; std::uint16_t flags; };` is 24 bytes. What
is the smallest size you can get by reordering the members?

- [ ] 14
- [x] 16
- [ ] 20
- [ ] 24

Largest alignment first: `next` (8) at 0, `id` at 8, `flags` at 12, which is 14 bytes of data rounded up to
a multiple of 8: 16. On a 32-bit MCU the pointer is 4 bytes and the original order is already 12.
:::

## Packed structs and what they cost

`struct __attribute__((packed)) Header { ... };` (GCC/Clang) or `#pragma pack(push, 1)` removes all padding
and sets the alignment to 1. People use it to overlay a struct on a received packet. Interviewers want you
to list the costs:

- **Unaligned access.** Members may sit at odd addresses. Cortex-M0/M0+ have no unaligned access at all;
  Cortex-M3/M4/M7 support it for plain `LDR`/`STR` but not for `LDRD`, `LDM` or `STM`, and may have it
  disabled. The compiler knows the struct is packed and emits byte loads (slower, larger code), so direct
  member access works.
- **Pointers to members are a trap.** `std::uint32_t* p = &hdr.length;` creates a normal pointer to a
  possibly misaligned object; code using `p` does not know it must use byte loads. GCC warns with
  `-Waddress-of-packed-member`.
- **It fixes padding, not byte order.** The packet is still big-endian on the wire.
- **Not portable.** The attribute is a compiler extension, and layout still depends on the compiler for
  bit-fields and enums.

The robust alternative for wire formats is to parse field by field with shifts (day 3), or `std::memcpy`
each field out of the buffer.

:::quiz
`struct __attribute__((packed)) P { std::uint8_t a; std::uint32_t b; };`. What is `sizeof(P)`, and which
statements are true? (Pick all that apply.)

- [x] `sizeof(P)` is 5
- [x] `b` is at offset 1, so it is misaligned whenever the struct starts at an aligned address
- [x] Accessing `p.b` directly works because the compiler emits unaligned-safe code
- [ ] Passing `&p.b` to a function taking `std::uint32_t*` is always safe
- [ ] Packing also converts `b` to network byte order

The compiler knows `p.b` is in a packed struct, but a plain `std::uint32_t*` has no such information:
code using it may use an aligned load and fault (Cortex-M0) or silently misbehave with `LDRD`/`LDM`.
:::

## Bit-fields

```cpp
struct Ctrl {
    std::uint32_t enable : 1;
    std::uint32_t mode   : 3;
    std::uint32_t        : 4;     // unnamed: reserved bits
    std::uint32_t prescaler : 8;
};
```

Bit-fields are pleasant to read, and in an interview you should explain why most embedded teams don't use
them to describe hardware registers. Almost everything about their layout is **implementation-defined**:

- the **order** of allocation within a unit (GCC allocates from the least significant bit on little-endian
  targets and from the most significant bit on big-endian ones);
- whether a field can **straddle** a storage-unit boundary;
- the size of the **access** the compiler uses (it may read a byte, a half-word or a word, but some registers
  only accept 32-bit accesses; GCC's `-fstrict-volatile-bitfields` exists for this);
- whether a plain `int` bit-field is signed.

And every write is a hidden **read-modify-write** of the whole unit, which is wrong for registers with
write-1-to-clear bits (writing back a 1 you just read clears a flag you didn't mean to touch). You also
cannot take the address of a bit-field. Masks and shifts with named constants (day 1), or a typed register
abstraction, are fully specified. Bit-fields are fine for compact **internal** data that never crosses a
compiler or ABI boundary.

:::quiz
Why do many embedded coding standards forbid bit-fields for describing hardware registers? (Pick all that
apply.)

- [x] The allocation order of bits within the storage unit is implementation-defined
- [x] The width of the load/store the compiler generates is not guaranteed, but some registers require 32-bit accesses
- [x] Writing one field is a read-modify-write of the unit, which can clear write-1-to-clear flags
- [ ] Bit-fields cannot be wider than 8 bits
- [ ] Bit-fields are not allowed in C++

All three true statements are real bugs people have shipped. Bit-fields can be up to the width of their
type, and they are standard C and C++.
:::

:::quiz
On GCC for x86-64 or ARM (little-endian), `struct F { std::uint32_t a : 30; std::uint32_t b : 4; };`.
What is `sizeof(F)`?

- [ ] 4
- [ ] 5
- [x] 8
- [ ] 34

`a` takes bits 0 to 29 of the first 32-bit unit. `b` would straddle the unit boundary, and for a
non-packed struct this ABI starts it in the next unit instead, so `F` is two 32-bit units. This is an ABI
rule, not a language rule, which is exactly the problem.
:::

## Unions and type punning

A union's members share storage; its size is the largest member, rounded up to the largest alignment. The
classic embedded uses are variant messages (with a tag saying which member is active) and "looking at the
bytes of something".

**In C, reading a union member other than the one last written ("type punning") is allowed. In C++ it is
undefined behavior**: only the active member may be read. GCC documents that it supports union punning as
an extension, so you'll see it in code, but the portable C++ ways are:

- `std::memcpy(&dst, &src, sizeof dst);`: well-defined, and compilers turn it into a register move.
- C++20 `std::bit_cast<To>(from)`: the same thing as an expression, `constexpr`, and it checks that the
  sizes match.
- Reading any object's bytes through `unsigned char*`, `char*` or `std::byte*` is always allowed.

```cpp run
#include <bit>
#include <cstdint>
#include <cstdio>
#include <cstring>

int main() {
    const float f = 1.0f;
    std::uint32_t bits1;
    std::memcpy(&bits1, &f, sizeof bits1);              // well-defined
    const auto bits2 = std::bit_cast<std::uint32_t>(f);  // well-defined, C++20
    std::printf("1.0f = 0x%08X 0x%08X\n", static_cast<unsigned>(bits1), static_cast<unsigned>(bits2));

    const float back = std::bit_cast<float>(0x40490FDBu);
    std::printf("0x40490FDB = %.5f\n", static_cast<double>(back));

    const std::uint8_t packet[] = {0x00, 0x01, 0x02, 0x03, 0x04};
    std::uint32_t word;
    std::memcpy(&word, packet + 1, sizeof word);         // no alignment or aliasing problem
    std::printf("bytes 1..4 as a host-order word: 0x%08X\n", static_cast<unsigned>(word));
}
```

```output
1.0f = 0x3F800000 0x3F800000
0x40490FDB = 3.14159
bytes 1..4 as a host-order word: 0x04030201
```

## Strict aliasing

The rule behind all of this: you may access an object only through an lvalue of its own type (or a
signed/unsigned variant, or `char`/`unsigned char`/`std::byte`). The optimizer assumes that pointers to
unrelated types never point to the same memory:

```cpp
int f(int* i, float* x) {
    *i = 1;
    *x = 0.0f;      // compiler assumes this cannot modify *i
    return *i;      // so it may just return 1
}
```

So `std::uint32_t v = *reinterpret_cast<std::uint32_t*>(buffer);` on a `std::uint8_t buffer[]` breaks the
rule (and may also be unaligned). Embedded code bases often build with `-fno-strict-aliasing` (the Linux
kernel does) because so much legacy code puns pointers; in an interview, say that you know the rule, use
`memcpy`/`bit_cast`, and know the flag.

:::quiz
Which ways of getting the bit pattern of a `float` are well-defined in C++20? (Pick all that apply.)

- [ ] `union { float f; std::uint32_t u; } x; x.f = 1.0f; return x.u;`
- [ ] `return *reinterpret_cast<std::uint32_t*>(&f);`
- [x] `std::uint32_t u; std::memcpy(&u, &f, 4); return u;`
- [x] `return std::bit_cast<std::uint32_t>(f);`

The union version is fine in C and supported by GCC as an extension, but it is UB in standard C++. The
`reinterpret_cast` version violates strict aliasing. `memcpy` and `std::bit_cast` copy the object
representation, which is always allowed, and both compile to a single move.
:::

:::quiz
A driver does `auto* hdr = reinterpret_cast<const std::uint32_t*>(rx_buf + 3);` on a `std::uint8_t rx_buf[64]`
and reads `*hdr`. What problems does an interviewer expect you to point out? (Pick all that apply.)

- [x] The address is probably not 4-byte aligned: this faults on Cortex-M0 and is UB in C++
- [x] Reading `std::uint8_t` storage through a `std::uint32_t` lvalue violates strict aliasing
- [x] The value is in host byte order, which may not be the protocol's byte order
- [ ] Nothing, as long as `rx_buf` is `volatile`

Three separate bugs in one line. `std::memcpy` fixes the first two; assembling the value with shifts fixes
all three.
:::

:::quiz
What does `sizeof` give for an empty struct `struct E {};` in C++, and why?

- [ ] 0, because it has no members
- [x] 1, because distinct objects must have distinct addresses
- [ ] 4, the size of a word
- [ ] It does not compile

Every complete object needs a unique address, so an empty class has size 1. As a base class it can take no
space (the empty base optimization), and C++20's `[[no_unique_address]]` allows the same for members.
:::

## Interview answers

- **"Why does the compiler add padding to structs?"** "Each member must be at an address that's a multiple
  of its alignment, so the CPU can load it with one aligned access; and the struct size is rounded up to
  its alignment so array elements stay aligned. I minimize it by ordering members from largest alignment to
  smallest."
- **"What's wrong with packed structs?"** "They remove padding, so members can be misaligned. The compiler
  generates slower byte-wise access for direct member use, but a pointer to a packed member is a normal
  pointer and can fault, for example on a Cortex-M0. They also don't fix endianness and aren't portable.
  For wire formats I serialize field by field."
- **"Should I use bit-fields for registers?"** "I don't: the bit order, straddling and access width are
  implementation-defined, and every write is a read-modify-write, which breaks write-1-to-clear bits. I use
  masks and shifts or a typed register wrapper."
- **"How do you reinterpret a float as an integer?"** "`std::bit_cast` in C++20, or `memcpy` before that.
  Union punning is fine in C but undefined in C++, and pointer casts break strict aliasing."

## Exercises

:::exercise Struct layout {easy}
Compute the layout of a struct the way a 64-bit compiler does.

**Input:** member lines `TYPE NAME`, in declaration order, until end of input. Types and their size (equal
to their alignment): `char` 1, `bool` 1, `uint8_t` 1, `int16_t` 2, `uint16_t` 2, `int` 4, `uint32_t` 4,
`float` 4, `double` 8, `uint64_t` 8, `ptr` 8.

**Output:** one line per member, `NAME offset O`, then a line `padding P` with the total number of padding
bytes (including tail padding), then `sizeof S alignof A`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string type, name;
    while (std::cin >> type >> name) {
        std::cout << name << " offset 0\n";
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

int main() {
    const std::map<std::string, std::size_t> sizes = {{"char", 1}, {"bool", 1},     {"uint8_t", 1}, {"int16_t", 2},
                                                      {"uint16_t", 2}, {"int", 4},  {"uint32_t", 4}, {"float", 4},
                                                      {"double", 8},   {"uint64_t", 8}, {"ptr", 8}};
    std::size_t offset = 0, align = 1, used = 0;
    std::string type, name;
    while (std::cin >> type >> name) {
        const std::size_t sz = sizes.at(type);
        offset = (offset + sz - 1) / sz * sz;   // round up to the member's alignment
        std::cout << name << " offset " << offset << '\n';
        offset += sz;
        used += sz;
        if (sz > align) align = sz;
    }
    const std::size_t size = (offset + align - 1) / align * align;
    std::cout << "padding " << size - used << '\n';
    std::cout << "sizeof " << size << " alignof " << align << '\n';
}
```

```hint
Keep a running offset. Before placing a member, round the offset up to a multiple of its alignment:
`(offset + a - 1) / a * a`. At the end, round the total up to the largest alignment seen.
```

```stdin
char a
int b
char c
```

```expected
a offset 0
b offset 4
c offset 8
padding 6
sizeof 12 alignof 4
```

```stdin
uint8_t flags
ptr next
uint16_t len
uint8_t kind
double value
bool valid
```

```expected hidden
flags offset 0
next offset 8
len offset 16
kind offset 18
value offset 24
valid offset 32
padding 19
sizeof 40 alignof 8
```

```stdin
uint16_t x
```

```expected hidden
x offset 0
padding 0
sizeof 2 alignof 2
```
:::

:::exercise Decode GCC bit-fields {medium}
Figure out where GCC puts `std::uint32_t` bit-fields on a little-endian target, then decode raw words with
that layout. (This is exactly the knowledge you need to explain why bit-fields don't belong on registers:
a big-endian target would put them elsewhere.)

**The ABI's rules** for a struct whose members are all `std::uint32_t` bit-fields: storage units are
consecutive 32-bit words. Fields are allocated in declaration order, starting at bit 0 (the least
significant bit) of word 0. A field that does not fit in the bits left in the current word starts at bit 0
of the next word (it never straddles). A field of width 0 (named `_`) ends the current word: the next field
starts in a new word, unless the current word is still empty. The struct's size is 4 bytes per word that
contains at least one bit of a field.

**Input:** first, lines `field NAME W` with `0 <= W <= 32`. Then lines `decode H1 H2 ...`, with one hex word
(with `0x` prefix) per word of the struct.

**Output:** first the layout: for each field with `W > 0`, `NAME: word K bits LO-HI` (e.g. `bits 3-5`),
then `sizeof N`. Then for each `decode` line, the field values in declaration order as `NAME=V` (decimal),
separated by single spaces.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        std::string a, b;
        std::cin >> a >> b;
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Field {
    std::string name;
    unsigned width, word = 0, lo = 0;
};

int main() {
    std::vector<Field> fields;
    std::vector<std::string> decodes;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "field") {
            Field f;
            in >> f.name >> f.width;
            fields.push_back(f);
        } else {
            decodes.push_back(line.substr(line.find(' ') + 1));
        }
    }
    unsigned word = 0, used = 0;   // bits used in the current word
    for (Field& f : fields) {
        if (f.width == 0) {
            if (used > 0) { ++word; used = 0; }
            continue;
        }
        if (used + f.width > 32) { ++word; used = 0; }
        f.word = word;
        f.lo = used;
        used += f.width;
    }
    const unsigned words = used > 0 ? word + 1 : word;
    for (const Field& f : fields)
        if (f.width > 0) std::cout << f.name << ": word " << f.word << " bits " << f.lo << '-' << f.lo + f.width - 1 << '\n';
    std::cout << "sizeof " << 4 * words << '\n';
    for (const std::string& d : decodes) {
        std::istringstream in(d);
        std::vector<std::uint32_t> w;
        for (std::string h; in >> h;) w.push_back(static_cast<std::uint32_t>(std::stoul(h, nullptr, 16)));
        bool first = true;
        for (const Field& f : fields) {
            if (f.width == 0) continue;
            const std::uint32_t mask = f.width == 32 ? 0xFFFFFFFFu : (1u << f.width) - 1u;
            std::cout << (first ? "" : " ") << f.name << '=' << ((w[f.word] >> f.lo) & mask);
            first = false;
        }
        std::cout << '\n';
    }
}
```

```hint
Track the current word and how many of its bits are used. A field goes at bit `used` if
`used + W <= 32`; otherwise it moves to the next word.
```

```hint
Careful with the size: if the last thing was a width-0 field that already moved you to a fresh, empty
word, that empty word doesn't count.
```

```stdin
field enable 1
field mode 3
field _ 0
field prescaler 8
decode 0x0000000B 0x000000FF
```

```expected
enable: word 0 bits 0-0
mode: word 0 bits 1-3
prescaler: word 1 bits 0-7
sizeof 8
enable=1 mode=5 prescaler=255
```

```stdin
field a 30
field b 4
field c 28
decode 0xFFFFFFFF 0x0000001F
decode 0x40000001 0xFFFFFFF0
```

```expected
a: word 0 bits 0-29
b: word 1 bits 0-3
c: word 1 bits 4-31
sizeof 8
a=1073741823 b=15 c=1
a=1 b=0 c=268435455
```

```stdin
field _ 0
field x 32
field _ 0
field y 16
field z 16
field _ 0
decode 0xDEADBEEF 0x12345678
```

```expected hidden
x: word 0 bits 0-31
y: word 1 bits 0-15
z: word 1 bits 16-31
sizeof 8
x=3735928559 y=22136 z=4660
```
:::

:::exercise Layout engine with nesting and pragma pack {hard}
Build a struct layout engine that handles everything an interviewer can throw at you: arrays, nested
structs, `#pragma pack(N)`, and "what's the smallest this struct can be?"

**Input:** struct definitions followed by queries.

- `struct NAME` or `struct NAME pack N` (`N` is 1, 2, 4 or 8) starts a definition; `end` finishes it.
- Inside, member lines `TYPE NAME` or `TYPE NAME[COUNT]`. `TYPE` is a built-in type, or a struct defined
  earlier. Built-in sizes (equal to alignment, 64-bit host): `char` 1, `uint8_t` 1, `uint16_t` 2,
  `int16_t` 2, `int` 4, `uint32_t` 4, `float` 4, `double` 8, `uint64_t` 8, `ptr` 8.
- `layout NAME`: print the layout.
- `best NAME`: print the smallest size reachable by reordering `NAME`'s members (members keep their types,
  including array counts, and the struct keeps its pack value).

**Rules:** an array has its element's alignment and `COUNT` times its size. A struct's natural alignment is
the largest effective alignment of its members, and its size is rounded up to that. With `pack N`, each
member's effective alignment is `min(natural alignment, N)`. Members are placed at the next multiple of
their effective alignment.

**Output for `layout`:** `struct NAME size S align A`, then for each member in order a line
`  OFFSET NAME` (offset in decimal, two leading spaces), preceded by a line `  OFFSET (pad K)` whenever
there is a gap of `K` bytes before it, and followed at the end by a `(pad K)` line at the end offset if
there is tail padding.

**Output for `best`:** `best NAME S`, then the member names in an order that achieves it, separated by
spaces: sort by effective alignment, largest first, keeping the original order among equal alignments.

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
#include <sstream>
#include <string>
#include <vector>

struct Member {
    std::string name;
    std::size_t size, align;   // align is the natural alignment
};

struct Struct {
    std::vector<Member> members;
    std::size_t pack = 0;      // 0 means no pragma pack
};

std::map<std::string, std::pair<std::size_t, std::size_t>> types = {
    {"char", {1, 1}}, {"uint8_t", {1, 1}}, {"uint16_t", {2, 2}}, {"int16_t", {2, 2}}, {"int", {4, 4}},
    {"uint32_t", {4, 4}}, {"float", {4, 4}}, {"double", {8, 8}}, {"uint64_t", {8, 8}}, {"ptr", {8, 8}}};
std::map<std::string, Struct> structs;

std::size_t eff(const Struct& s, const Member& m) { return s.pack ? std::min(m.align, s.pack) : m.align; }
std::size_t up(std::size_t v, std::size_t a) { return (v + a - 1) / a * a; }

struct Placed {
    std::vector<std::size_t> offsets;
    std::size_t size, align;
};

Placed place(const Struct& s, const std::vector<Member>& order) {
    Placed p{{}, 0, 1};
    std::size_t off = 0;
    for (const Member& m : order) {
        const std::size_t a = eff(s, m);
        off = up(off, a);
        p.offsets.push_back(off);
        off += m.size;
        p.align = std::max(p.align, a);
    }
    p.size = up(off, p.align);
    return p;
}

int main() {
    std::string line;
    std::string current;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string w;
        if (!(in >> w)) continue;
        if (w == "struct") {
            in >> current;
            structs[current] = Struct{};
            std::string kw;
            if (in >> kw && kw == "pack") in >> structs[current].pack;
        } else if (w == "end") {
            const Placed p = place(structs[current], structs[current].members);
            types[current] = {p.size, p.align};
            current.clear();
        } else if (w == "layout" || w == "best") {
            std::string name;
            in >> name;
            const Struct& s = structs[name];
            if (w == "layout") {
                const Placed p = place(s, s.members);
                std::cout << "struct " << name << " size " << p.size << " align " << p.align << '\n';
                std::size_t end = 0;
                for (std::size_t i = 0; i < s.members.size(); ++i) {
                    if (p.offsets[i] > end) std::cout << "  " << end << " (pad " << p.offsets[i] - end << ")\n";
                    std::cout << "  " << p.offsets[i] << ' ' << s.members[i].name << '\n';
                    end = p.offsets[i] + s.members[i].size;
                }
                if (p.size > end) std::cout << "  " << end << " (pad " << p.size - end << ")\n";
            } else {
                std::vector<Member> order = s.members;
                std::stable_sort(order.begin(), order.end(),
                                 [&](const Member& a, const Member& b) { return eff(s, a) > eff(s, b); });
                const Placed p = place(s, order);
                std::cout << "best " << name << ' ' << p.size << '\n';
                for (std::size_t i = 0; i < order.size(); ++i) std::cout << (i ? " " : "") << order[i].name;
                std::cout << '\n';
            }
        } else {
            std::string name;
            in >> name;
            std::size_t count = 1;
            if (auto br = name.find('['); br != std::string::npos) {
                count = std::stoul(name.substr(br + 1));
                name = name.substr(0, br);
            }
            const auto [size, align] = types.at(w);
            structs[current].members.push_back({name, size * count, align});
        }
    }
}
```

```hint
Write one function that places a list of members (in a given order) and returns the offsets, size and
alignment. `layout` calls it with the declared order and `best` with the sorted order. When a definition
ends, record the struct's size and alignment as a new type.
```

```hint
With every size a multiple of its alignment, sorting by alignment (largest first) leaves no internal
padding, so it is optimal. `std::stable_sort` keeps equal-alignment members in their original order.
```

```stdin
struct Point
int16_t x
int16_t y
end
struct Sample
uint8_t id
double t
uint8_t ch
Point pos
uint32_t flags
end
layout Point
layout Sample
best Sample
```

```expected
struct Point size 4 align 2
  0 x
  2 y
struct Sample size 32 align 8
  0 id
  1 (pad 7)
  8 t
  16 ch
  17 (pad 1)
  18 pos
  22 (pad 2)
  24 flags
  28 (pad 4)
best Sample 24
t flags pos id ch
```

```stdin
struct Wire pack 1
uint8_t sof
uint32_t len
uint16_t crc
end
struct Holder
char c
Wire w
end
layout Wire
layout Holder
best Wire
```

```expected
struct Wire size 7 align 1
  0 sof
  1 len
  5 crc
struct Holder size 8 align 1
  0 c
  1 w
best Wire 7
sof len crc
```

```stdin
struct Half pack 2
char a
double d
char b[3]
ptr p
end
struct Outer
char tag
Half h[2]
uint16_t n
end
layout Half
best Half
layout Outer
best Outer
```

```expected hidden
struct Half size 22 align 2
  0 a
  1 (pad 1)
  2 d
  10 b
  13 (pad 1)
  14 p
best Half 20
d p a b
struct Outer size 48 align 2
  0 tag
  1 (pad 1)
  2 h
  46 n
best Outer 48
h n tag
```
:::

Go deeper: [Memory layout and classic C functions](#/learn/iv-systems-and-low-level-rounds/memory-layout-and-classic-c-functions),
[Registers and bits](#/learn/rt-embedded-cpp/registers-and-bits) and
[Templates, UB and the memory model](#/learn/iv-cpp-language-questions/templates-ub-and-the-memory-model).
