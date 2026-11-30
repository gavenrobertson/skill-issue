---
title: Endianness and Portable Serialization
summary: Byte order and std::endian, writing your own byteswap (std::byteswap is C++23), reading and writing integers from byte buffers in a way that works on every machine, and why you must never memcpy a struct into a file or a socket.
---

## Byte order

A 32-bit integer occupies 4 bytes. **Which byte comes first in memory** is the machine's *endianness*:

| Value `0x12345678` | byte 0 | byte 1 | byte 2 | byte 3 |
| --- | --- | --- | --- | --- |
| little-endian (x86, ARM in practice, RISC-V) | `78` | `56` | `34` | `12` |
| big-endian ("network byte order", some old CPUs) | `12` | `34` | `56` | `78` |

Inside the program, endianness is invisible: `x >> 8` means the same on every machine. It only shows up
when you look at an object's **bytes**: writing it to a file or socket, or reading bytes that came from
one. File formats and protocols therefore always specify a byte order: PNG, TCP/IP headers and Java class
files are big-endian; ZIP, BMP, most of Windows and almost every modern custom format are little-endian.

C++20 tells you the native order with `std::endian` from `<bit>`:

```cpp run
#include <bit>
#include <cstddef>
#include <cstdint>
#include <iomanip>
#include <iostream>

int main() {
    if constexpr (std::endian::native == std::endian::little) std::cout << "little-endian machine\n";
    else if constexpr (std::endian::native == std::endian::big) std::cout << "big-endian machine\n";
    else std::cout << "mixed-endian machine\n";

    const std::uint32_t x = 0x12345678;
    const auto* bytes = reinterpret_cast<const unsigned char*>(&x);   // viewing bytes via unsigned char is allowed
    for (int i = 0; i < 4; ++i) std::cout << std::hex << std::setw(2) << std::setfill('0') << +bytes[i] << ' ';
    std::cout << '\n';
}
```

```output
little-endian machine
78 56 34 12
```

(The output above is what every machine this course runs on prints.) Inspecting an object through an
`unsigned char*`, `char*` or `std::byte*` is one of the few legal kinds of type punning.

## Swapping bytes

C++23 adds `std::byteswap`. In C++20, write it yourself with shifts and masks. Compilers recognize this
pattern and emit a single `bswap` instruction:

```cpp run
#include <cstdint>
#include <iostream>

constexpr std::uint32_t byteswap32(std::uint32_t x) {
    return (x >> 24) | ((x >> 8) & 0x0000FF00u) | ((x << 8) & 0x00FF0000u) | (x << 24);
}
static_assert(byteswap32(0x12345678u) == 0x78563412u);

int main() {
    std::cout << std::hex << byteswap32(0x12345678u) << ' ' << byteswap32(byteswap32(0xCAFEBABEu)) << '\n';
}
```

```output
78563412 cafebabe
```

GCC and Clang also offer `__builtin_bswap16/32/64`.

## The portable way: assemble from bytes

The classic approach is "read the bytes into an integer, then byteswap if the host's order differs from
the file's". It works, but needs `#if`s or `if constexpr` and is easy to get wrong. There's a simpler way
that never mentions the host's endianness: **build the value from bytes with shifts**. The shifts say
which byte is the most significant, which is a property of the *format*, not of the machine:

```cpp
std::uint32_t load_le32(const std::uint8_t* p) {   // little-endian in the data
    return std::uint32_t{p[0]} | std::uint32_t{p[1]} << 8 | std::uint32_t{p[2]} << 16 | std::uint32_t{p[3]} << 24;
}
std::uint32_t load_be32(const std::uint8_t* p) {   // big-endian in the data
    return std::uint32_t{p[0]} << 24 | std::uint32_t{p[1]} << 16 | std::uint32_t{p[2]} << 8 | std::uint32_t{p[3]};
}
void store_le32(std::uint8_t* p, std::uint32_t v) {
    p[0] = static_cast<std::uint8_t>(v);
    p[1] = static_cast<std::uint8_t>(v >> 8);
    p[2] = static_cast<std::uint8_t>(v >> 16);
    p[3] = static_cast<std::uint8_t>(v >> 24);
}
```

This code is correct on every machine, has no alignment requirements (it reads bytes one at a time), and
optimizing compilers turn `load_le32` into a single `mov` on x86 and `load_be32` into `mov` + `bswap`.

> **Pitfall:** Writing `p[3] << 24` with `p` a `const std::uint8_t*` promotes `p[3]` to **`int`**: for
> bytes `>= 0x80` that shifts a 1 into the sign bit of a 32-bit `int`. That's well-defined in C++20 (it
> wraps), but for 64-bit loads `p[7] << 56` on an `int` is undefined. Convert each byte to the target
> unsigned type **before** shifting, as above.

**Signed integers**: convert to the unsigned type of the same width and serialize that; converting back
(`static_cast<std::int32_t>(u)`) is well-defined two's complement since C++20.
**Floats**: `std::bit_cast<std::uint32_t>(f)` gives the IEEE 754 bits; serialize those.

:::quiz
The bytes `01 02 03 04` are read as a 32-bit **big-endian** integer. What is its value?

- [x] `0x01020304`
- [ ] `0x04030201`
- [ ] `0x02010403`
- [ ] It depends on the machine.

Big-endian means the first byte is the most significant. The answer is the same on every machine: the
byte order belongs to the data format.
:::

## Never `memcpy` a struct onto the wire

It's tempting to write a struct to a file in one call:

```cpp
struct Header { std::uint8_t version; std::uint32_t count; double scale; };
Header h{1, 42, 0.5};
file.write(reinterpret_cast<const char*>(&h), sizeof h);   // DON'T
```

Everything about this is fragile:

- **Padding**: there are 3 bytes after `version` and possibly more elsewhere, with **indeterminate**
  contents. The file differs from run to run and may leak memory contents (passwords have been leaked this
  way).
- **Endianness**: a big-endian reader gets different numbers.
- **Sizes and alignment** vary: `long` is 8 bytes on Linux and 4 on Windows; `bool`, `enum` and `double`
  layout are ABI choices; a different compiler or flag (`#pragma pack`, `-m32`) changes the layout.
- **Pointers** and anything that owns memory (`std::string`, `std::vector`) are meaningless outside the
  process.
- **Versioning**: adding a field changes every offset, and old files can't be read anymore.

Instead, **serialize field by field** into a byte buffer, with explicit widths and a documented byte
order. A small writer/reader pair makes that pleasant:

```cpp run
#include <bit>
#include <cstddef>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

class Writer {
public:
    void u8(std::uint8_t v) { buf_.push_back(v); }
    void u16(std::uint16_t v) { for (int i = 0; i < 2; ++i) buf_.push_back(static_cast<std::uint8_t>(v >> (8 * i))); }
    void u32(std::uint32_t v) { for (int i = 0; i < 4; ++i) buf_.push_back(static_cast<std::uint8_t>(v >> (8 * i))); }
    void u64(std::uint64_t v) { for (int i = 0; i < 8; ++i) buf_.push_back(static_cast<std::uint8_t>(v >> (8 * i))); }
    void i32(std::int32_t v) { u32(static_cast<std::uint32_t>(v)); }
    void f64(double v) { u64(std::bit_cast<std::uint64_t>(v)); }
    void str(const std::string& s) {                     // length-prefixed
        u16(static_cast<std::uint16_t>(s.size()));
        buf_.insert(buf_.end(), s.begin(), s.end());
    }
    const std::vector<std::uint8_t>& bytes() const { return buf_; }
private:
    std::vector<std::uint8_t> buf_;
};

class Reader {
public:
    explicit Reader(const std::vector<std::uint8_t>& b) : buf_(b) {}
    std::uint8_t u8() { need(1); return buf_[pos_++]; }
    std::uint16_t u16() { return static_cast<std::uint16_t>(le(2)); }
    std::uint32_t u32() { return static_cast<std::uint32_t>(le(4)); }
    std::uint64_t u64() { return le(8); }
    std::int32_t i32() { return static_cast<std::int32_t>(u32()); }
    double f64() { return std::bit_cast<double>(u64()); }
    std::string str() {
        const std::size_t n = u16();
        need(n);
        std::string s(buf_.begin() + static_cast<std::ptrdiff_t>(pos_), buf_.begin() + static_cast<std::ptrdiff_t>(pos_ + n));
        pos_ += n;
        return s;
    }
private:
    void need(std::size_t n) const {                     // never read past the end
        if (buf_.size() - pos_ < n) throw std::runtime_error("truncated input");
    }
    std::uint64_t le(int n) {
        need(static_cast<std::size_t>(n));
        std::uint64_t v = 0;
        for (int i = 0; i < n; ++i) v |= std::uint64_t{buf_[pos_++]} << (8 * i);
        return v;
    }
    const std::vector<std::uint8_t>& buf_;
    std::size_t pos_ = 0;
};

int main() {
    Writer w;
    w.u8(1);           // version
    w.i32(-2);         // a signed field
    w.f64(0.5);
    w.str("hi");
    for (auto b : w.bytes()) std::cout << std::hex << std::setw(2) << std::setfill('0') << +b << ' ';
    std::cout << std::dec << '\n';

    Reader r(w.bytes());
    const int version = r.u8();
    const int delta = r.i32();
    const double scale = r.f64();
    const std::string name = r.str();
    std::cout << version << ' ' << delta << ' ' << scale << ' ' << name << '\n';
    try {
        r.u32();
    } catch (const std::exception& e) {
        std::cout << "error: " << e.what() << '\n';
    }
}
```

```output
01 fe ff ff ff 00 00 00 00 00 00 e0 3f 02 00 68 69
1 -2 0.5 hi
error: truncated input
```

Notice the `need()` check: a reader of external data must **never trust it**. Every length and count read
from a file must be checked against the bytes that are actually there, before using it to index or to
allocate.

:::quiz
Why is `file.write(reinterpret_cast<const char*>(&header), sizeof header)` a bad way to save a struct
`{ std::uint8_t a; std::uint32_t b; }`?

- [x] The 3 padding bytes after `a` have indeterminate values, so the file isn't reproducible and may leak data.
- [x] A reader on a machine with a different byte order (or a different ABI) gets wrong values.
- [ ] It's always undefined behavior to write an object's bytes.
- [ ] `sizeof header` is 5, so the last byte is lost.

Looking at an object's bytes through `char*` is allowed, so it's not UB by itself. The problem is that the
bytes are an implementation detail (padding, byte order, sizes), not a format. `sizeof` is 8 here.
:::

:::exercise Byte swaps by hand {easy}
Implement `byteswap16`, `byteswap32` and `byteswap64` with shifts and masks (no `std::byteswap`, no
`__builtin_bswap`), as `constexpr` functions with a `static_assert` each.

**Input:** lines `width value` with `width` 16, 32 or 64 and `value` in hexadecimal (no prefix).
**Output:** the swapped value in lowercase hex, zero-padded to `width / 4` digits.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    int width;
    std::uint64_t value;
    while (std::cin >> width >> std::hex >> value >> std::dec) {
    }
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>

constexpr std::uint16_t byteswap16(std::uint16_t x) { return static_cast<std::uint16_t>((x >> 8) | (x << 8)); }

constexpr std::uint32_t byteswap32(std::uint32_t x) {
    return (x >> 24) | ((x >> 8) & 0x0000FF00u) | ((x << 8) & 0x00FF0000u) | (x << 24);
}

constexpr std::uint64_t byteswap64(std::uint64_t x) {
    return (std::uint64_t{byteswap32(static_cast<std::uint32_t>(x))} << 32) | byteswap32(static_cast<std::uint32_t>(x >> 32));
}

static_assert(byteswap16(0x1234) == 0x3412);
static_assert(byteswap32(0x12345678u) == 0x78563412u);
static_assert(byteswap64(0x0102030405060708ull) == 0x0807060504030201ull);

int main() {
    int width;
    std::uint64_t value;
    while (std::cin >> width >> std::hex >> value >> std::dec) {
        std::uint64_t r = 0;
        if (width == 16) r = byteswap16(static_cast<std::uint16_t>(value));
        else if (width == 32) r = byteswap32(static_cast<std::uint32_t>(value));
        else r = byteswap64(value);
        std::cout << std::hex << std::setw(width / 4) << std::setfill('0') << r << std::dec << '\n';
    }
}
```

```hint
A 64-bit swap is two 32-bit swaps with the halves exchanged.
```

```hint
In `byteswap16`, `x << 8` promotes to `int` and keeps the high byte in bits 16-23; the cast back to
`std::uint16_t` drops it.
```

```stdin
16 1234
32 12345678
64 0102030405060708
```

```expected
3412
78563412
0807060504030201
```

```stdin
32 ff
16 ff00
64 0
```

```expected
ff000000
00ff
0000000000000000
```

```stdin
64 deadbeefcafebabe
32 80000001
16 1
```

```expected hidden
bebafecaefbeadde
01000080
0100
```

```checks
mustnot std::byteswap|__builtin_bswap :: Implement the swaps yourself with shifts and masks.
must static_assert :: Test each function at compile time with static_assert.
```
:::

:::exercise Decode fields from a byte buffer {medium}
A buffer of raw bytes is given in hex. Answer queries that read a field of a given type at a byte offset,
assembling the value from bytes with shifts (no `memcpy`, no pointer casts), so the code doesn't depend
on the host's byte order.

Types: `u16le`, `u16be`, `u32le`, `u32be`, `i32le`, `i32be`, `u64le`, `u64be`, `f32le` (an IEEE 754 float,
converted with `std::bit_cast`).

**Input:** `n`, then `n` bytes as two-digit hex numbers, then queries `type offset` until end of input.
**Output:** per query, the value in decimal (floats with `std::setprecision(7)` default formatting), or
`out of range` if the field doesn't fit in the buffer.

```cpp starter
#include <bit>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
}
```

```cpp solution
#include <bit>
#include <cstddef>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

std::uint64_t load(const std::vector<std::uint8_t>& b, std::size_t off, int width, bool little) {
    std::uint64_t v = 0;
    for (int i = 0; i < width; ++i) {
        const std::uint64_t byte = b[off + static_cast<std::size_t>(i)];
        v |= byte << (8 * (little ? i : width - 1 - i));
    }
    return v;
}

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<std::uint8_t> buf(n);
    for (auto& b : buf) {
        unsigned x;
        std::cin >> std::hex >> x;
        b = static_cast<std::uint8_t>(x);
    }
    std::cin >> std::dec;
    std::string type;
    std::size_t off;
    while (std::cin >> type >> off) {
        const int width = type[1] == '1' ? 2 : type[1] == '3' ? 4 : 8;   // u16 / u32, i32, f32 / u64
        const bool little = type.ends_with("le");
        if (off > buf.size() || buf.size() - off < static_cast<std::size_t>(width)) {
            std::cout << "out of range\n";
            continue;
        }
        const std::uint64_t v = load(buf, off, width, little);
        if (type[0] == 'i') std::cout << static_cast<std::int32_t>(static_cast<std::uint32_t>(v)) << '\n';
        else if (type[0] == 'f') std::cout << std::setprecision(7) << std::bit_cast<float>(static_cast<std::uint32_t>(v)) << '\n';
        else std::cout << v << '\n';
    }
}
```

```hint
One helper does all integer types: `load(buf, offset, width, little)` ORs each byte into place, at shift
`8 * i` for little-endian and `8 * (width - 1 - i)` for big-endian. Convert the byte to `std::uint64_t`
before shifting.
```

```hint
Check the range without overflow: `off > size || size - off < width`. Computing `off + width > size` can
wrap around for huge offsets.
```

```stdin
8
01 02 03 04 05 06 07 08
u16le 0
u16be 0
u32le 0
u32be 4
u64le 0
u64be 0
u32le 5
```

```expected
513
258
67305985
84281096
578437695752307201
72623859790382856
out of range
```

```stdin
8
ff ff ff ff 00 00 80 3f
i32le 0
i32be 0
u32le 0
f32le 4
u16be 6
```

```expected
-1
-1
4294967295
1
32831
```

```stdin
6
fe ff ff 7f db 0f
i32le 0
i32be 0
i32le 2
u16le 4
u64le 0
u16be 18446744073709551615
f32le 1
```

```expected hidden
2147483646
-16777345
266043391
4059
out of range
out of range
-7.205759e+16
```

```checks
mustnot memcpy|reinterpret_cast :: Assemble values from bytes with shifts, not memcpy or pointer casts.
must bit_cast :: Convert the float bits with std::bit_cast.
```
:::

:::exercise Serialize a record {medium}
Serialize this record to bytes **field by field**, little-endian, in this order: `id` (`u32`), `dept`
(`i16`), `salary` (`f64`, its IEEE 754 bits as a `u64`), `name` (a `u16` byte length, then the bytes),
`active` (`u8`, 0 or 1). Print the bytes in hex, then deserialize them into a fresh record and print it
back, proving the round trip.

```cpp
struct Employee {
    std::uint32_t id;
    std::int16_t dept;
    double salary;
    std::string name;
    bool active;
};
```

**Input:** lines `id dept salary active name...` (the name is the rest of the line after one space and may
contain spaces).
**Output:** per record, the bytes as lowercase two-digit hex separated by spaces, then
`id=I dept=D salary=S active=A name="N"` from the decoded record (salary with default formatting).

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

struct Employee {
    std::uint32_t id;
    std::int16_t dept;
    double salary;
    std::string name;
    bool active;
};

int main() {
}
```

```cpp solution
#include <bit>
#include <cstddef>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Employee {
    std::uint32_t id;
    std::int16_t dept;
    double salary;
    std::string name;
    bool active;
};

void put(std::vector<std::uint8_t>& out, std::uint64_t v, int bytes) {
    for (int i = 0; i < bytes; ++i) out.push_back(static_cast<std::uint8_t>(v >> (8 * i)));
}

std::uint64_t get(const std::vector<std::uint8_t>& in, std::size_t& pos, int bytes) {
    std::uint64_t v = 0;
    for (int i = 0; i < bytes; ++i) v |= std::uint64_t{in[pos++]} << (8 * i);
    return v;
}

std::vector<std::uint8_t> serialize(const Employee& e) {
    std::vector<std::uint8_t> out;
    put(out, e.id, 4);
    put(out, static_cast<std::uint16_t>(e.dept), 2);
    put(out, std::bit_cast<std::uint64_t>(e.salary), 8);
    put(out, e.name.size(), 2);
    out.insert(out.end(), e.name.begin(), e.name.end());
    put(out, e.active ? 1 : 0, 1);
    return out;
}

Employee deserialize(const std::vector<std::uint8_t>& in) {
    std::size_t pos = 0;
    Employee e;
    e.id = static_cast<std::uint32_t>(get(in, pos, 4));
    e.dept = static_cast<std::int16_t>(static_cast<std::uint16_t>(get(in, pos, 2)));
    e.salary = std::bit_cast<double>(get(in, pos, 8));
    const std::size_t len = get(in, pos, 2);
    e.name.assign(in.begin() + static_cast<std::ptrdiff_t>(pos), in.begin() + static_cast<std::ptrdiff_t>(pos + len));
    pos += len;
    e.active = get(in, pos, 1) != 0;
    return e;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        Employee e;
        int active;
        in >> e.id >> e.dept >> e.salary >> active;
        e.active = active != 0;
        in.get();   // the single space before the name
        std::getline(in, e.name);

        const auto bytes = serialize(e);
        for (std::size_t i = 0; i < bytes.size(); ++i)
            std::cout << (i ? " " : "") << std::hex << std::setw(2) << std::setfill('0') << +bytes[i];
        std::cout << std::dec << '\n';

        const Employee d = deserialize(bytes);
        std::cout << "id=" << d.id << " dept=" << d.dept << " salary=" << d.salary << " active=" << d.active
                  << " name=\"" << d.name << "\"\n";
    }
}
```

```hint
Write one helper `put(out, value, nbytes)` that appends the low `nbytes` bytes of a `std::uint64_t`,
least significant first. Signed fields go through the unsigned type of the same width:
`static_cast<std::uint16_t>(e.dept)`.
```

```hint
Read the name with `in.get();` (skip the one space) followed by `std::getline(in, e.name)`, so names keep
their inner spaces.
```

```stdin
7 -2 1500.5 1 Ada
```

```expected
07 00 00 00 fe ff 00 00 00 00 00 72 97 40 03 00 41 64 61 01
id=7 dept=-2 salary=1500.5 active=1 name="Ada"
```

```stdin
4294967295 32767 0 0 Grace Hopper
1 -32768 -0.25 1 x
```

```expected
ff ff ff ff ff 7f 00 00 00 00 00 00 00 00 0c 00 47 72 61 63 65 20 48 6f 70 70 65 72 00
id=4294967295 dept=32767 salary=0 active=0 name="Grace Hopper"
01 00 00 00 00 80 00 00 00 00 00 00 d0 bf 01 00 78 01
id=1 dept=-32768 salary=-0.25 active=1 name="x"
```

```stdin
256 1 3.14159 1 
```

```expected hidden
00 01 00 00 01 00 6e 86 1b f0 f9 21 09 40 00 00 01
id=256 dept=1 salary=3.14159 active=1 name=""
```

```checks
must bit_cast :: Serialize the double through std::bit_cast.
mustnot memcpy|reinterpret_cast :: Write the fields one by one, not the raw struct.
```
:::
