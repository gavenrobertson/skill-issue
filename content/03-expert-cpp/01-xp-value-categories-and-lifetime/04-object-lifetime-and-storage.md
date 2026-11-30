---
title: Object Lifetime and Storage
summary: Storage versus objects, when lifetime begins and ends, trivial and implicit-lifetime types, type punning done right with memcpy and std::bit_cast, and an intuition for std::launder.
---

## Storage is not an object

C++ separates two things that most languages blur together:

- **Storage**: bytes of memory with an address, a size and an alignment. A stack frame, a global, a
  `malloc` block, a `std::byte` array.
- **An object**: a typed thing *living in* storage, with a **lifetime**. Its lifetime begins when its
  initialization completes and ends when its destructor starts (or, for types with a trivial destructor,
  when the storage is released or reused).

Storage can exist without any object in it (a fresh `malloc` block), and it can hold a sequence of
different objects over time (a `std::optional<T>`'s buffer, a memory pool slot). Most of the time the
language creates and destroys objects for you, tied to the storage: a local variable gets its storage and
its object at the same moment. When you manage them separately, as containers, allocators and
`std::optional` do, the rules below are what keep the program defined.

Using an object outside its lifetime is undefined behavior, even if the bytes are still there:

```cpp
std::string* p;
{
    std::string s = "hi";
    p = &s;
}               // s's lifetime ends here (and its storage is released)
p->size();      // UB: no object at *p anymore

alignas(std::string) std::byte buf[sizeof(std::string)];
std::string* q = reinterpret_cast<std::string*>(buf);
q->size();      // UB: storage exists, but no std::string object was ever created there
```

Storage duration decides when storage comes and goes: **automatic** (block scope), **static** (globals,
`static` locals, from program start or first use until exit), **thread** (`thread_local`) and **dynamic**
(`new`/`delete`, `malloc`/`free`, allocators).

## Trivial types

How much ceremony an object needs depends on what its special members do. The type traits in
`<type_traits>` ask the relevant questions:

```cpp run
#include <iomanip>
#include <iostream>
#include <memory>
#include <string>
#include <type_traits>

struct Point { int x, y; };
struct Named { std::string name; };
struct WithCtor { int v; WithCtor() : v(0) {} };
struct WithDtor { int v; ~WithDtor() {} };
struct Virt { virtual ~Virt() = default; };

template <typename T>
void row(const char* name) {
    auto yn = [](bool b) { return b ? "yes" : "no"; };
    std::cout << std::left << std::setw(22) << name
              << std::setw(8) << yn(std::is_trivially_copyable_v<T>)
              << std::setw(8) << yn(std::is_trivially_default_constructible_v<T>)
              << std::setw(8) << yn(std::is_trivially_destructible_v<T>)
              << yn(std::is_standard_layout_v<T>) << '\n';
}

int main() {
    std::cout << std::left << std::setw(22) << "type" << "copy    ctor    dtor    standard-layout\n";
    row<int>("int");
    row<Point>("Point");
    row<Named>("Named");
    row<WithCtor>("WithCtor");
    row<WithDtor>("WithDtor");
    row<Virt>("Virt");
    row<std::unique_ptr<int>>("std::unique_ptr<int>");
}
```

```output
type                  copy    ctor    dtor    standard-layout
int                   yes     yes     yes     yes
Point                 yes     yes     yes     yes
Named                 no      no      no      yes
WithCtor              yes     no      yes     yes
WithDtor              no      no      no      yes
Virt                  no      no      no      no
std::unique_ptr<int>  no      no      no      yes
```

- **Trivially copyable** (no user-provided copy/move operations or destructor, no virtual anything):
  copying the bytes with `std::memcpy` produces a valid copy. This is the requirement for `memcpy`,
  `std::bit_cast`, sending a struct over a socket as raw bytes, and `std::atomic<T>`.
- **Trivially default constructible**: default initialization does nothing at all. `Point p;` leaves `x`
  and `y` with **indeterminate** values, and reading them is undefined behavior (C++26 downgrades this to
  "erroneous behavior" but you should still never do it). Write `Point p{};` to zero it.
- **Trivially destructible**: the destructor does nothing, so the object can simply be abandoned. Its
  lifetime ends when its storage is reused or released.
- **Standard layout**: members are laid out in declaration order with no hidden members, so it is
  compatible with C, and `offsetof` works on it.

A user-provided destructor, even an empty one like `~WithDtor() {}`, makes a type non-trivial. Write
`= default` (or nothing) if you don't need one.

## Type punning: the right way

"Look at the bits of this `float` as an integer" is a common need (hashing, serialization, bit tricks).
Two popular ways to do it are undefined behavior in C++:

```cpp
float f = 1.0f;
std::uint32_t a = *reinterpret_cast<std::uint32_t*>(&f);  // UB: strict aliasing violation

union U { float f; std::uint32_t i; } u;
u.f = 1.0f;
std::uint32_t b = u.i;                                     // UB in C++: i is not the active member
```

The **strict aliasing rule** says you may access an object only through a glvalue of its own type
(ignoring `const`/signedness), or through `char`, `unsigned char` or `std::byte`. The optimizer relies on
it: it assumes a `float*` and an `int*` never point to the same object, and reorders or deletes loads
and stores accordingly. Code like the above "works" until it doesn't, typically at `-O2`.

The defined ways are copying the bytes. `std::memcpy` has always worked, and C++20's `std::bit_cast`
(in `<bit>`) does it as an expression, in a `constexpr` function if you like:

```cpp run
#include <bit>
#include <cstdint>
#include <cstring>
#include <iostream>

int main() {
    float f = 1.0f;

    std::uint32_t viaMemcpy;
    std::memcpy(&viaMemcpy, &f, sizeof f);   // the compiler turns this into a single move

    auto viaBitCast = std::bit_cast<std::uint32_t>(f);

    constexpr auto c = std::bit_cast<std::uint32_t>(-2.0f);   // works at compile time too
    static_assert(c == 0xC0000000u);

    std::cout << std::hex << viaMemcpy << ' ' << viaBitCast << ' ' << c << '\n';
}
```

```output
3f800000 3f800000 c0000000
```

`std::bit_cast<To>(from)` requires both types to be trivially copyable and of the same size, and it
checks that at compile time. Reading raw bytes of *any* object through `unsigned char*` or `std::byte*` is
always allowed, which is why `memcpy` itself is legal.

## Implicit-lifetime types

Before C++20, this widely used C-style code was technically undefined, because no `Point` object was ever
created in the `malloc`ed memory:

```cpp run
#include <cstdlib>
#include <iostream>

struct Point { int x, y; };

int main() {
    auto* p = static_cast<Point*>(std::malloc(2 * sizeof(Point)));
    if (!p) return 1;
    p[0].x = 1; p[0].y = 2;      // C++20: the Points were created implicitly by malloc
    p[1] = {3, 4};
    std::cout << p[0].x + p[0].y + p[1].x + p[1].y << '\n';
    std::free(p);
}
```

```output
10
```

C++20 (P0593) made it defined by introducing **implicit-lifetime types**: scalars, arrays, aggregates
without a user-provided destructor, and classes with a trivial eligible constructor and a trivial,
non-deleted destructor. Certain operations **implicitly create** objects of such types in the storage they
touch, whichever objects the program goes on to use: `std::malloc`/`calloc`/`realloc`, `operator new`,
`std::memcpy`/`std::memmove`, and starting the lifetime of an `unsigned char`/`std::byte` array.

So `memcpy`ing network bytes into a `Header` variable, or into `malloc`ed storage, is fine for an
implicit-lifetime `Header`. `std::string` is not implicit-lifetime: for it you must run a constructor.
(C++23 adds `std::start_lifetime_as<T>(p)` to explicitly start the lifetime of an implicit-lifetime `T` in
existing bytes without copying, for memory-mapped files and the like.)

## Creating objects in storage you own

For non-trivial types, objects are created explicitly in storage with **placement new**, or its C++20
spelling `std::construct_at` (in `<memory>`, usable in `constexpr`), and destroyed with an explicit
destructor call or `std::destroy_at`. Module 4 covers this in depth; here is the shape, with the one
subtle point that `std::launder` exists for:

```cpp run
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <string>

int main() {
    alignas(std::string) std::byte buf[sizeof(std::string)];   // storage only

    std::string* p = std::construct_at(reinterpret_cast<std::string*>(buf), "first");
    std::cout << *p << '\n';
    std::destroy_at(p);                                       // lifetime ends; storage remains

    ::new (static_cast<void*>(buf)) std::string("second");    // a new object in the same storage
    // We didn't keep the pointer that placement new returned. The address `buf` points to the
    // byte array, not to the string, so we need std::launder to get a usable std::string*.
    std::string* q = std::launder(reinterpret_cast<std::string*>(buf));
    std::cout << *q << '\n';
    std::destroy_at(q);
}
```

```output
first
second
```

### What `std::launder` is for

A pointer in C++ is not just an address: the abstract machine tracks **which object** it points to.
`reinterpret_cast<std::string*>(buf)` has the right address, but it still "points to" the `std::byte`
array, and the optimizer may assume no `std::string` lives there. `std::launder(ptr)` says: "there is an
object of this type at this address, give me a pointer to **it**". You need it when:

- you get the pointer from the **storage** (a byte buffer, a `void*`) instead of keeping the pointer that
  `new`/`construct_at` returned, which is the common case in type-erased and container code;
- you replace an object with one of a **different type**, or replace a base-class subobject, and want to
  reach the new object through an old pointer.

When you replace an object with another of the **same type** in the same storage (a complete object, not a
base subobject), old pointers and names automatically refer to the new object: the standard calls this
*transparently replaceable*. C++20 made this hold even for classes with `const` or reference members,
which used to be the textbook launder example.

The simplest rule: **keep the pointer that placement new returns** whenever you can. Containers like
`std::vector` do exactly that. Reach for `std::launder` only when you must recompute the pointer from the
storage, as `std::optional`-like classes with a `std::byte` buffer do.

:::quiz
Which ways of reading the bit pattern of a `double d` as a `std::uint64_t` are well-defined C++20?

- [ ] `*reinterpret_cast<std::uint64_t*>(&d)`
- [x] `std::bit_cast<std::uint64_t>(d)`
- [x] `std::uint64_t u; std::memcpy(&u, &d, sizeof u);`
- [ ] writing `d` to one member of a union and reading the other member

Only copying the object representation is defined: `memcpy` or `std::bit_cast`. The `reinterpret_cast`
version breaks strict aliasing, and union punning reads an inactive member (defined in C, not in C++).
Compilers optimize all four into the same instruction, so the correct ones cost nothing.
:::

:::quiz
`struct Rec { int id; ~Rec() {} };` Which statement is true?

- [ ] `Rec` is trivially copyable because its destructor does nothing
- [x] `Rec` is not trivially copyable, so `std::memcpy` between two `Rec` objects is undefined behavior
- [ ] `Rec` is an implicit-lifetime type
- [ ] `std::bit_cast<int>(Rec{1})` compiles

"Trivial" is about how the special member is **declared**, not what its body does. A user-provided
destructor, even empty, makes `Rec` non-trivially-destructible and non-trivially-copyable, which also
rules out `std::bit_cast`. A class with a user-provided destructor isn't implicit-lifetime either. Delete
the destructor (or write `~Rec() = default;`) and all of these become fine.
:::

:::exercise Bits of a float {easy}
Read `float` values and print their IEEE-754 bit pattern and fields. Use `std::bit_cast` (no
`reinterpret_cast`, no unions).

A 32-bit float is: 1 **sign** bit (bit 31), 8 **exponent** bits (30..23) and 23 **mantissa** bits (22..0).

**Input:** float values, whitespace-separated. **Output:** for each, one line
`HHHHHHHH sign=S exp=E mant=M`: the bits as 8 lowercase hex digits (with leading zeros), then the three
fields in decimal.

```cpp starter
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>

int main() {
    float f;
    while (std::cin >> f) {
        std::uint32_t bits = 0;   // TODO: the bit pattern of f
        std::cout << std::hex << std::setw(8) << std::setfill('0') << bits << std::dec
                  << " sign=" << 0 << " exp=" << 0 << " mant=" << 0 << '\n';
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
        auto bits = std::bit_cast<std::uint32_t>(f);
        std::uint32_t sign = bits >> 31;
        std::uint32_t exp = (bits >> 23) & 0xFFu;
        std::uint32_t mant = bits & 0x7FFFFFu;
        std::cout << std::hex << std::setw(8) << std::setfill('0') << bits << std::dec
                  << " sign=" << sign << " exp=" << exp << " mant=" << mant << '\n';
    }
}
```

```hint
`auto bits = std::bit_cast<std::uint32_t>(f);` then shift and mask: `bits >> 31`,
`(bits >> 23) & 0xFF`, `bits & 0x7FFFFF`.
```

```stdin
1 -2.5 0.1
```

```expected
3f800000 sign=0 exp=127 mant=0
c0200000 sign=1 exp=128 mant=2097152
3dcccccd sign=0 exp=123 mant=5033165
```

```stdin
0 -0 1e-40 3.4e38
```

```expected hidden
00000000 sign=0 exp=0 mant=0
80000000 sign=1 exp=0 mant=0
000116c2 sign=0 exp=0 mant=71362
7f7fc99e sign=0 exp=254 mant=8374686
```

```checks
must std::bit_cast :: Use std::bit_cast to get the bits.
mustnot reinterpret_cast|\bunion\b :: Don't pun through reinterpret_cast or a union: that's undefined behavior.
```
:::

:::exercise Pack and unpack {medium}
`Record` is a trivially copyable struct. Serialize records into a byte buffer and read them back, using
only `std::memcpy` (never cast the buffer's bytes to `Record*`: the records sit at **unaligned** offsets,
and no `Record` object lives in the buffer).

The buffer layout is one header byte holding the record count, followed by the records' raw bytes back to
back, so record `i` starts at offset `1 + i * sizeof(Record)`.

Write:

- `std::vector<unsigned char> pack(const std::vector<Record>&)`,
- `Record read_at(const std::vector<unsigned char>& buf, std::size_t i)`,
- `void patch_score(std::vector<unsigned char>& buf, std::size_t i, float score)`, which overwrites just
  the `score` field of record `i` in place (use `offsetof(Record, score)`).

Also `static_assert` that `Record` is trivially copyable.

**Input:** `n`, then `n` lines `id score tag` (tag is exactly 3 letters), then patch lines `i score` until
the end. **Output:** `bytes=B count=C` for the packed buffer (before patching), then after applying the
patches, every record read back from the buffer as `id score tag`, in order.

```cpp starter
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <string>
#include <type_traits>
#include <vector>

struct Record {
    std::int32_t id;
    float score;
    char tag[4];   // 3 letters + '\0'
};

std::vector<unsigned char> pack(const std::vector<Record>& recs) {
    return std::vector<unsigned char>(1, static_cast<unsigned char>(recs.size()));
}

Record read_at(const std::vector<unsigned char>&, std::size_t) {
    return Record{};
}

void patch_score(std::vector<unsigned char>&, std::size_t, float) {}

int main() {
    int n;
    std::cin >> n;
    std::vector<Record> recs;
    for (int k = 0; k < n; ++k) {
        Record r{};
        std::string tag;
        std::cin >> r.id >> r.score >> tag;
        std::memcpy(r.tag, tag.c_str(), 4);
        recs.push_back(r);
    }
    std::vector<unsigned char> buf = pack(recs);
    std::cout << "bytes=" << buf.size() << " count=" << int(buf[0]) << '\n';
    std::size_t i;
    float s;
    while (std::cin >> i >> s) patch_score(buf, i, s);
    for (std::size_t k = 0; k < buf[0]; ++k) {
        Record r = read_at(buf, k);
        std::cout << r.id << ' ' << r.score << ' ' << r.tag << '\n';
    }
}
```

```cpp solution
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <string>
#include <type_traits>
#include <vector>

struct Record {
    std::int32_t id;
    float score;
    char tag[4];   // 3 letters + '\0'
};
static_assert(std::is_trivially_copyable_v<Record>, "memcpy needs a trivially copyable type");

std::vector<unsigned char> pack(const std::vector<Record>& recs) {
    std::vector<unsigned char> buf(1 + recs.size() * sizeof(Record));
    buf[0] = static_cast<unsigned char>(recs.size());
    for (std::size_t i = 0; i < recs.size(); ++i)
        std::memcpy(buf.data() + 1 + i * sizeof(Record), &recs[i], sizeof(Record));
    return buf;
}

Record read_at(const std::vector<unsigned char>& buf, std::size_t i) {
    Record r;   // a real Record object; memcpy fills in its bytes
    std::memcpy(&r, buf.data() + 1 + i * sizeof(Record), sizeof(Record));
    return r;
}

void patch_score(std::vector<unsigned char>& buf, std::size_t i, float score) {
    std::memcpy(buf.data() + 1 + i * sizeof(Record) + offsetof(Record, score), &score, sizeof score);
}

int main() {
    int n;
    std::cin >> n;
    std::vector<Record> recs;
    for (int k = 0; k < n; ++k) {
        Record r{};
        std::string tag;
        std::cin >> r.id >> r.score >> tag;
        std::memcpy(r.tag, tag.c_str(), 4);
        recs.push_back(r);
    }
    std::vector<unsigned char> buf = pack(recs);
    std::cout << "bytes=" << buf.size() << " count=" << int(buf[0]) << '\n';
    std::size_t i;
    float s;
    while (std::cin >> i >> s) patch_score(buf, i, s);
    for (std::size_t k = 0; k < buf[0]; ++k) {
        Record r = read_at(buf, k);
        std::cout << r.id << ' ' << r.score << ' ' << r.tag << '\n';
    }
}
```

```hint
`std::memcpy(dest, src, n)` copies bytes between any two locations, aligned or not. For packing,
`memcpy(buf.data() + 1 + i * sizeof(Record), &recs[i], sizeof(Record))`.
```

```hint
To read, declare a real `Record r;` and `memcpy` the bytes into `&r`. For the patch, the field's offset is
`1 + i * sizeof(Record) + offsetof(Record, score)`.
```

```stdin
2
7 1.5 abc
42 -3 xyz
```

```expected
bytes=25 count=2
7 1.5 abc
42 -3 xyz
```

```stdin
3
1 0.25 aaa
2 0.5 bbb
3 0.75 ccc
1 99.5
2 -1
1 100
```

```expected hidden
bytes=37 count=3
1 0.25 aaa
2 100 bbb
3 -1 ccc
```

```stdin
0
```

```expected hidden
bytes=1 count=0
```

```checks
must static_assert\s*\(\s*std::is_trivially_copyable :: static_assert that Record is trivially copyable.
must offsetof\s*\(\s*Record\s*,\s*score\s*\) :: Patch the field at offsetof(Record, score).
mustnot reinterpret_cast|bit_cast :: Use std::memcpy for every access to the buffer.
```
:::

:::exercise A slot for one object {medium}
Write a class template `Slot<T>` that holds **at most one** `T` in a raw buffer, with manual lifetime
management:

- storage: `alignas(T) std::byte buf_[sizeof(T)];` and a `bool full_`;
- `template <class... Args> T& emplace(Args&&... args)`: destroys the current object (if any), then
  constructs a new one in the buffer from the forwarded arguments;
- `void reset()`: destroys the object, if any;
- `T& get()`: the current object (only called when full); `bool full() const`;
- the destructor destroys the object, if any. Make `Slot` non-copyable.

Get the object's pointer from the buffer with `std::launder(reinterpret_cast<T*>(buf_))`, and use
`std::construct_at` / `std::destroy_at` (or placement new and an explicit destructor call).

`main` (given) uses a `Slot<Tracer>`; `Tracer` prints `+NAME` when constructed and `-NAME` when
destroyed. **Input:** commands `put NAME`, `show`, `clear`. `show` prints `holding NAME` or `empty`.
At the end `main` prints `bye` and the slot is destroyed.

```cpp starter
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <string>
#include <utility>

struct Tracer {
    std::string name;
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << '+' << name << '\n'; }
    ~Tracer() { std::cout << '-' << name << '\n'; }
};

template <typename T>
class Slot {
    alignas(T) std::byte buf_[sizeof(T)];
    bool full_ = false;
public:
    template <typename... Args>
    T& emplace(Args&&... args) {
        return *reinterpret_cast<T*>(buf_);   // TODO
    }
    void reset() {}
    T& get() { return *reinterpret_cast<T*>(buf_); }
    bool full() const { return full_; }
};

int main() {
    Slot<Tracer> slot;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "put") {
            std::string name;
            std::cin >> name;
            slot.emplace(name);
        } else if (cmd == "show") {
            if (slot.full()) std::cout << "holding " << slot.get().name << '\n';
            else std::cout << "empty\n";
        } else if (cmd == "clear") {
            slot.reset();
        }
    }
    std::cout << "bye\n";
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <string>
#include <utility>

struct Tracer {
    std::string name;
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << '+' << name << '\n'; }
    ~Tracer() { std::cout << '-' << name << '\n'; }
};

template <typename T>
class Slot {
    alignas(T) std::byte buf_[sizeof(T)];
    bool full_ = false;

    T* ptr() { return std::launder(reinterpret_cast<T*>(buf_)); }
public:
    Slot() = default;
    Slot(const Slot&) = delete;
    Slot& operator=(const Slot&) = delete;
    ~Slot() { reset(); }

    template <typename... Args>
    T& emplace(Args&&... args) {
        reset();
        T* p = std::construct_at(reinterpret_cast<T*>(buf_), std::forward<Args>(args)...);
        full_ = true;   // only after construction succeeded
        return *p;
    }
    void reset() {
        if (full_) {
            full_ = false;
            std::destroy_at(ptr());
        }
    }
    T& get() { return *ptr(); }
    bool full() const { return full_; }
};

int main() {
    Slot<Tracer> slot;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "put") {
            std::string name;
            std::cin >> name;
            slot.emplace(name);
        } else if (cmd == "show") {
            if (slot.full()) std::cout << "holding " << slot.get().name << '\n';
            else std::cout << "empty\n";
        } else if (cmd == "clear") {
            slot.reset();
        }
    }
    std::cout << "bye\n";
}
```

```hint
`emplace` = `reset();` then `std::construct_at(reinterpret_cast<T*>(buf_), std::forward<Args>(args)...)`,
then `full_ = true`. Setting the flag last means a throwing constructor leaves the slot correctly empty.
```

```hint
Don't forget the destructor: `~Slot() { reset(); }`. Without it, the last object is never destroyed
(its `-NAME` line never prints).
```

```stdin
put a
show
put b
show
```

```expected
+a
holding a
-a
+b
holding b
bye
-b
```

```stdin
show
clear
put x
clear
show
clear
```

```expected hidden
empty
+x
-x
empty
bye
```

```stdin
put one
put two
put three
clear
put four
```

```expected hidden
+one
-one
+two
-two
+three
-three
+four
bye
-four
```

```checks
must std::launder :: Get the pointer from the buffer with std::launder.
must construct_at|new\s*\( :: Construct the object in the buffer (std::construct_at or placement new).
mustnot std::optional|std::unique_ptr :: Manage the lifetime yourself.
```
:::
