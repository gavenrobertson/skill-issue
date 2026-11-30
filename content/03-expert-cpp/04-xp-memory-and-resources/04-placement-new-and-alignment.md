---
title: Placement New, Manual Destruction and Alignment
summary: Constructing objects in raw storage correctly - placement new and construct_at, destroying in reverse, rolling back partially constructed arrays, the uninitialized memory algorithms - and alignment from alignof and padding to over-aligned new and std::align.
---

## Separating allocation from construction

`new T(args)` does two things: it **allocates** storage (by calling `operator new`) and **constructs** a
`T` in it. `delete p` destroys and then deallocates. Containers, pools, arenas, `std::optional` and
`std::variant` need the two steps separately: get a big block of raw memory once, and create and destroy
objects in it as needed. Module 1 introduced the tools; this lesson is about using them correctly when
several objects and exceptions are involved.

| Step | Tool |
| --- | --- |
| allocate raw storage | `::operator new(bytes)` / `::operator new(bytes, std::align_val_t{a})`, an `alignas(T) std::byte` buffer, an allocator |
| construct an object in it | `::new (static_cast<void*>(p)) T(args...)` (placement new) or `std::construct_at(p, args...)` (C++20, usable in `constexpr`) |
| destroy the object | `p->~T()` or `std::destroy_at(p)` |
| deallocate | `::operator delete(p)` (matching the allocation), or let the buffer go out of scope |

Two details in the placement new spelling matter. The leading `::` makes sure the **global** placement
form is used even if `T` declares its own `operator new`, and the cast to `void*` makes sure the standard
`void*` overload is selected (and works for pointers to `const`). `std::construct_at` does both for you.

Never `delete` an object created with placement new: it wasn't allocated by `new T`. Never construct into
storage that still holds a live non-trivial object without destroying it first.

## Many objects, and exceptions

Constructing `n` objects in a raw buffer is a loop, and any constructor in that loop may throw. If the
`k`-th one throws, objects `0..k-1` are alive and must be destroyed before the exception continues, or
their resources leak. Destroy them in **reverse** order, the same way arrays and containers do:

```cpp
template <class T>
T* construct_n(void* storage, std::size_t n, const T& value) {
    T* first = static_cast<T*>(storage);
    std::size_t built = 0;
    try {
        for (; built < n; ++built) std::construct_at(first + built, value);
    } catch (...) {
        while (built > 0) std::destroy_at(first + --built);   // roll back, newest first
        throw;
    }
    return first;
}
```

The standard library has these loops ready-made in `<memory>`, all with this rollback built in:

| Algorithm | Constructs in raw storage by |
| --- | --- |
| `std::uninitialized_copy(first, last, out)`, `_copy_n` | copying a range |
| `std::uninitialized_move(first, last, out)`, `_move_n` | moving a range |
| `std::uninitialized_fill(first, last, value)`, `_fill_n` | copying one value |
| `std::uninitialized_default_construct(_n)` | default-initialization (no zeroing for trivial types) |
| `std::uninitialized_value_construct(_n)` | value-initialization (`T()`: zeroes trivial types) |
| `std::destroy(first, last)`, `std::destroy_n(first, n)` | calling destructors (front to back) |

(The standard says `std::destroy` runs front to back; when the order matters to you, as in the exercises
below, write the reverse loop.)

## Alignment

Every type has an **alignment** requirement, a power of two: objects of that type must live at an address
that's a multiple of it. `alignof(T)` tells you what it is. The compiler inserts **padding** between
members so each is aligned, and pads the end so that arrays of the type stay aligned. `alignas(N)` raises
the alignment of a type or variable:

```cpp run
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <memory>
#include <new>

struct Padded { char a; double b; char c; int d; };
struct Packed { double b; int d; char a; char c; };
struct alignas(64) CacheLine { int counter; };

int main() {
    std::cout << "alignof: char " << alignof(char) << ", int " << alignof(int) << ", double " << alignof(double)
              << ", max_align_t " << alignof(std::max_align_t) << ", CacheLine " << alignof(CacheLine) << '\n';
    std::cout << "sizeof: Padded " << sizeof(Padded) << ", Packed " << sizeof(Packed) << ", CacheLine " << sizeof(CacheLine) << '\n';
    std::cout << "Padded offsets: a=" << offsetof(Padded, a) << " b=" << offsetof(Padded, b)
              << " c=" << offsetof(Padded, c) << " d=" << offsetof(Padded, d) << '\n';
    auto p = std::make_unique<CacheLine>();          // C++17: new calls the aligned operator new
    std::cout << "heap CacheLine aligned to 64: " << (reinterpret_cast<std::uintptr_t>(p.get()) % 64 == 0) << '\n';
}
```

```output
alignof: char 1, int 4, double 8, max_align_t 16, CacheLine 64
sizeof: Padded 24, Packed 16, CacheLine 64
Padded offsets: a=0 b=8 c=16 d=20
heap CacheLine aligned to 64: 1
```

(Values for x86-64; other platforms differ.) Ordering members from the largest alignment to the smallest
removes most padding: `Padded` and `Packed` hold the same members, but one is 50% bigger.

### Over-aligned types and `new`

A type whose alignment is greater than `alignof(std::max_align_t)` (16 on x86-64) is **over-aligned**.
Before C++17, `new CacheLine` ignored the extra alignment. Since C++17, `new` calls
`operator new(std::size_t, std::align_val_t)` for over-aligned types, and `std::allocator` does the same,
so `std::vector<CacheLine>` and `std::make_unique<CacheLine>()` are correctly aligned.

Over-alignment is mostly used to avoid **false sharing**: two counters updated by different threads that
live in the same 64-byte cache line make the cores fight over that line, even though they never touch the
same variable. `alignas(64)` on each counter gives each its own line. (C++17's
`std::hardware_destructive_interference_size` names the right value portably, but GCC warns when it's
used in headers because the value may differ between compiler flags, so many code bases just write 64.)

### Aligning by hand: `std::align`

When carving objects out of a byte buffer yourself (an arena, a pool, a serialization buffer), you must
round the address up to each object's alignment. `std::align(alignment, size, ptr, space)` does it: if an
object of `size` bytes fits after aligning `ptr`, it advances `ptr` to the aligned address, reduces `space`
by the padding it skipped, and returns the new pointer; otherwise it returns `nullptr` and changes nothing.

```cpp run
#include <cstddef>
#include <iostream>
#include <memory>
int main() {
    alignas(64) std::byte buf[64];
    void* p = buf + 1;                 // a misaligned cursor
    std::size_t space = sizeof buf - 1;
    if (void* q = std::align(alignof(double), sizeof(double), p, space)) {
        std::cout << "double fits at offset " << static_cast<std::byte*>(q) - buf << ", space left " << space << '\n';
    }
}
```

```output
double fits at offset 8, space left 56
```

The buffer itself is `alignas(64)`, so offsets from its start are reproducible. For a buffer of plain
`std::byte` (alignment 1), only the **address** determines how much padding is needed.

> **Note:** `std::aligned_storage` and `std::aligned_union` (C++11) are deprecated since C++23. Write
> `alignas(T) std::byte buf[sizeof(T)];` instead.

:::quiz
`struct S { char c; int i; char d; };` On a typical 64-bit platform, what are `sizeof(S)` and
`alignof(S)`?

- [ ] 6 and 1
- [ ] 6 and 4
- [x] 12 and 4
- [ ] 16 and 8

`c` is at offset 0; `i` needs a multiple of 4, so 3 bytes of padding put it at 4; `d` is at 8. The
struct's alignment is its strictest member's (4), so its size rounds up from 9 to 12. Reordering to
`int i; char c; char d;` gives 8.
:::

:::quiz
Raw storage holds 5 objects constructed in a loop. The constructor of the 4th one throws. What must the
code do to avoid leaks and undefined behavior?

- [ ] nothing: the storage is raw memory, so there is nothing to clean up
- [ ] call `delete[]` on the storage
- [x] destroy the 3 objects that were constructed (newest first), release the storage if it owns it, and rethrow
- [ ] destroy all 5 objects, then rethrow

Objects 1 to 3 are alive and may own resources, so their destructors must run. Object 4 never finished
construction (its constructor cleans up its own members), and object 5 never existed: destroying them
would be undefined behavior. `delete[]` is wrong for storage that wasn't allocated with `new[]`.
:::

:::exercise Compute the layout {easy}
Simulate how a compiler lays out a struct. Each input line lists member types from this table:

| type | `char` | `short` | `int` | `float` | `double` | `ptr` |
| --- | --- | --- | --- | --- | --- | --- |
| size and alignment | 1 | 2 | 4 | 4 | 8 | 8 |

Rules: each member goes at the next offset that's a multiple of its alignment; the struct's alignment is
the largest member alignment; its size is rounded up to a multiple of that alignment.

**Output** for each line: one line per member, `TYPE @OFFSET`, followed by ` (+P)` if `P > 0` padding bytes
were inserted before it; then `size S align A`, followed by ` (+T tail)` if `T > 0` bytes of tail padding;
then `sorted S2`: the size if the members were reordered by **decreasing alignment** (keeping the input
order among equal alignments). Each line has at least one member. Also `static_assert` in your solution
that your algorithm agrees with the compiler on at least one real struct.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << "size 0 align 1\nsorted 0\n";
    }
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Field { std::string type; std::size_t size; };

constexpr std::size_t size_of(std::string_view t) {
    if (t == "char") return 1;
    if (t == "short") return 2;
    if (t == "int" || t == "float") return 4;
    return 8;   // double, ptr
}

constexpr std::size_t round_up(std::size_t n, std::size_t a) { return (n + a - 1) / a * a; }

struct Layout { std::vector<std::size_t> offsets; std::size_t end = 0, align = 1, size = 0; };

Layout layout(const std::vector<Field>& fields) {
    Layout l;
    for (const Field& f : fields) {
        std::size_t off = round_up(l.end, f.size);   // size == alignment for these types
        l.offsets.push_back(off);
        l.end = off + f.size;
        l.align = std::max(l.align, f.size);
    }
    l.size = round_up(l.end, l.align);
    return l;
}

// Check the algorithm against the real compiler for one struct (x86-64 sizes).
struct Real { char a; double b; char c; int d; };
static_assert(sizeof(Real) == 24 && alignof(Real) == 8);
static_assert(round_up(round_up(round_up(1, 8) + 8 + 1, 4) + 4, 8) == sizeof(Real));

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::vector<Field> fields;
        for (std::string t; in >> t;) fields.push_back({t, size_of(t)});
        if (fields.empty()) continue;
        Layout l = layout(fields);
        std::size_t prev_end = 0;
        for (std::size_t i = 0; i < fields.size(); ++i) {
            std::cout << fields[i].type << " @" << l.offsets[i];
            if (l.offsets[i] > prev_end) std::cout << " (+" << l.offsets[i] - prev_end << ')';
            std::cout << '\n';
            prev_end = l.offsets[i] + fields[i].size;
        }
        std::cout << "size " << l.size << " align " << l.align;
        if (l.size > l.end) std::cout << " (+" << l.size - l.end << " tail)";
        std::cout << '\n';
        std::vector<Field> sorted = fields;
        std::stable_sort(sorted.begin(), sorted.end(), [](const Field& a, const Field& b) { return a.size > b.size; });
        std::cout << "sorted " << layout(sorted).size << '\n';
    }
}
```

```hint
Rounding up `n` to a multiple of `a` is `(n + a - 1) / a * a`. Keep the running end offset: each member's
offset is `round_up(end, align)`, and the new end is `offset + size`.
```

```hint
`std::stable_sort` with "larger alignment first" keeps the original order among members with the same
alignment.
```

```stdin
char double char int
int char
```

```expected
char @0
double @8 (+7)
char @16
int @20 (+3)
size 24 align 8
sorted 16
int @0
char @4
size 8 align 4 (+3 tail)
sorted 8
```

```stdin
char
short char ptr float
double double
char short char int char
```

```expected hidden
char @0
size 1 align 1
sorted 1
short @0
char @2
ptr @8 (+5)
float @16
size 24 align 8 (+4 tail)
sorted 16
double @0
double @8
size 16 align 8
sorted 16
char @0
short @2 (+1)
char @4
int @8 (+3)
char @12
size 16 align 4 (+3 tail)
sorted 12
```

```checks
must static_assert :: Check your algorithm against the compiler with static_assert.
```
:::

:::exercise Construct all or nothing {medium}
Write the two building blocks of every container:

- `template <class T> T* construct_n(void* storage, std::size_t n, const T& value)`: copy-construct `n`
  objects in raw storage. If a copy throws, destroy the ones already built **newest first** and rethrow;
- `template <class T> void destroy_reverse(T* first, std::size_t n)`: destroy `n` objects, last first.

Don't use the `std::uninitialized_*` algorithms (write the loops).

`Tracer` (given) prints `copy ID` when copy-constructed (each copy gets the next id: 1, 2, 3, ...), and
`destroy ID` when destroyed; the copy whose id equals the global `fail_at` prints `copy ID throws` and
throws instead. `main` (given) reads lines `N FAIL_AT`, allocates raw storage for `N` tracers, calls
`construct_n` with a prototype tracer (id 0), and prints `built N` (then destroys them with
`destroy_reverse`) or `failed`. The prototype dies at the end of each line.

```cpp starter
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <stdexcept>

int next_id = 1, fail_at = 0;

struct Tracer {
    int id;
    explicit Tracer(int i) : id(i) {}
    Tracer(const Tracer&) : id(next_id++) {
        if (id == fail_at) {
            std::cout << "copy " << id << " throws\n";
            throw std::runtime_error("copy failed");
        }
        std::cout << "copy " << id << '\n';
    }
    ~Tracer() { std::cout << "destroy " << id << '\n'; }
};

template <class T>
T* construct_n(void* storage, std::size_t n, const T& value) {
    T* first = static_cast<T*>(storage);
    for (std::size_t i = 0; i < n; ++i) std::construct_at(first + i, value);
    return first;
}

template <class T>
void destroy_reverse(T*, std::size_t) {}

int main() {
    std::size_t n;
    while (std::cin >> n >> fail_at) {
        next_id = 1;
        void* raw = ::operator new(n * sizeof(Tracer));
        {
            Tracer proto(0);
            try {
                Tracer* p = construct_n(raw, n, proto);
                std::cout << "built " << n << '\n';
                destroy_reverse(p, n);
            } catch (const std::runtime_error&) {
                std::cout << "failed\n";
            }
        }
        ::operator delete(raw);
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <stdexcept>

int next_id = 1, fail_at = 0;

struct Tracer {
    int id;
    explicit Tracer(int i) : id(i) {}
    Tracer(const Tracer&) : id(next_id++) {
        if (id == fail_at) {
            std::cout << "copy " << id << " throws\n";
            throw std::runtime_error("copy failed");
        }
        std::cout << "copy " << id << '\n';
    }
    ~Tracer() { std::cout << "destroy " << id << '\n'; }
};

template <class T>
void destroy_reverse(T* first, std::size_t n) {
    while (n > 0) std::destroy_at(first + --n);
}

template <class T>
T* construct_n(void* storage, std::size_t n, const T& value) {
    T* first = static_cast<T*>(storage);
    std::size_t built = 0;
    try {
        for (; built < n; ++built) std::construct_at(first + built, value);
    } catch (...) {
        destroy_reverse(first, built);
        throw;
    }
    return first;
}

int main() {
    std::size_t n;
    while (std::cin >> n >> fail_at) {
        next_id = 1;
        void* raw = ::operator new(n * sizeof(Tracer));
        {
            Tracer proto(0);
            try {
                Tracer* p = construct_n(raw, n, proto);
                std::cout << "built " << n << '\n';
                destroy_reverse(p, n);
            } catch (const std::runtime_error&) {
                std::cout << "failed\n";
            }
        }
        ::operator delete(raw);
    }
}
```

```hint
Count how many objects were successfully constructed. In the `catch (...)`, destroy exactly those (from
`built - 1` down to `0`) and `throw;` to rethrow the same exception.
```

```hint
The object whose constructor threw was never alive, so it must not be destroyed: its id never appears
in a `destroy` line.
```

```stdin
3 0
3 2
```

```expected
copy 1
copy 2
copy 3
built 3
destroy 3
destroy 2
destroy 1
destroy 0
copy 1
copy 2 throws
destroy 1
failed
destroy 0
```

```stdin
4 4
2 1
0 0
```

```expected hidden
copy 1
copy 2
copy 3
copy 4 throws
destroy 3
destroy 2
destroy 1
failed
destroy 0
copy 1 throws
failed
destroy 0
built 0
destroy 0
```

```checks
mustnot uninitialized_ :: Write the construction loop yourself.
must catch\s*\(\s*\.\.\.\s*\) :: Catch everything, roll back, and rethrow.
must throw\s*; :: Rethrow the original exception with throw;
```
:::

:::exercise An aligned bump arena {medium}
Write `Arena<N>`, a bump allocator over an internal `alignas(64) std::byte buf_[N]` buffer:

- `void* allocate(std::size_t size, std::size_t align)`: use `std::align` to find the next suitably
  aligned address after the bytes already used; return it and mark `size` bytes as used, or return
  `nullptr` (changing nothing) if it doesn't fit;
- `template <class T, class... A> T* create(A&&... args)`: allocate `sizeof(T)` bytes aligned to
  `alignof(T)` and construct a `T` there (return `nullptr` if it doesn't fit). Remember how to destroy it:
  keep up to 16 records `{void* object, void (*destroy)(void*)}`;
- `void reset()`: destroy the created objects **newest first**, then mark the whole buffer free;
- the destructor calls `reset()`; `std::size_t used() const`. The arena is not copyable.

`main` (given) uses an `Arena<128>`: `alloc SIZE ALIGN` (raw bytes), `point X Y` (`create<Point>`, two
`double`s), `name W` (`create<Named>(W)`; `Named` holds a `std::string` and prints `~Named W` when
destroyed), `used`, `reset`. Allocations print `offset O` (from the start of the buffer) or
`out of memory`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <memory>
#include <string>
#include <utility>

struct Point { double x, y; };
struct Named {
    std::string name;
    explicit Named(std::string n) : name(std::move(n)) {}
    ~Named() { std::cout << "~Named " << name << '\n'; }
};

template <std::size_t N>
class Arena {
    alignas(64) std::byte buf_[N];
    std::size_t used_ = 0;
public:
    void* allocate(std::size_t size, std::size_t) {
        if (used_ + size > N) return nullptr;
        void* p = buf_ + used_;
        used_ += size;
        return p;
    }
    template <class T, class... A>
    T* create(A&&...) { return nullptr; }
    void reset() { used_ = 0; }
    std::size_t used() const { return used_; }
    const std::byte* base() const { return buf_; }
};

int main() {
    Arena<128> arena;
    auto report = [&](const void* p) {
        if (!p) std::cout << "out of memory\n";
        else std::cout << "offset " << static_cast<const std::byte*>(p) - arena.base() << '\n';
    };
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::size_t size, align;
            std::cin >> size >> align;
            report(arena.allocate(size, align));
        } else if (cmd == "point") {
            double x, y;
            std::cin >> x >> y;
            report(arena.create<Point>(x, y));
        } else if (cmd == "name") {
            std::string w;
            std::cin >> w;
            report(arena.create<Named>(w));
        } else if (cmd == "used") {
            std::cout << "used " << arena.used() << " of 128\n";
        } else if (cmd == "reset") {
            arena.reset();
            std::cout << "reset\n";
        }
    }
    std::cout << "end\n";
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <memory>
#include <string>
#include <utility>

struct Point { double x, y; };
struct Named {
    std::string name;
    explicit Named(std::string n) : name(std::move(n)) {}
    ~Named() { std::cout << "~Named " << name << '\n'; }
};

template <std::size_t N>
class Arena {
    struct Record {
        void* object;
        void (*destroy)(void*);
    };
    alignas(64) std::byte buf_[N];
    std::size_t used_ = 0;
    Record records_[16];
    std::size_t count_ = 0;

public:
    Arena() = default;
    Arena(const Arena&) = delete;
    Arena& operator=(const Arena&) = delete;
    ~Arena() { reset(); }

    void* allocate(std::size_t size, std::size_t align) {
        void* p = buf_ + used_;
        std::size_t space = N - used_;
        if (!std::align(align, size, p, space)) return nullptr;
        used_ = static_cast<std::size_t>(static_cast<std::byte*>(p) - buf_) + size;
        return p;
    }

    template <class T, class... A>
    T* create(A&&... args) {
        if (count_ == 16) return nullptr;
        std::size_t saved = used_;
        void* p = allocate(sizeof(T), alignof(T));
        if (!p) return nullptr;
        T* obj;
        try {
            obj = std::construct_at(static_cast<T*>(p), std::forward<A>(args)...);
        } catch (...) {
            used_ = saved;   // give the bytes back
            throw;
        }
        records_[count_++] = Record{obj, [](void* o) { std::destroy_at(static_cast<T*>(o)); }};
        return obj;
    }

    void reset() {
        while (count_ > 0) {
            --count_;
            records_[count_].destroy(records_[count_].object);
        }
        used_ = 0;
    }
    std::size_t used() const { return used_; }
    const std::byte* base() const { return buf_; }
};

int main() {
    Arena<128> arena;
    auto report = [&](const void* p) {
        if (!p) std::cout << "out of memory\n";
        else std::cout << "offset " << static_cast<const std::byte*>(p) - arena.base() << '\n';
    };
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::size_t size, align;
            std::cin >> size >> align;
            report(arena.allocate(size, align));
        } else if (cmd == "point") {
            double x, y;
            std::cin >> x >> y;
            report(arena.create<Point>(x, y));
        } else if (cmd == "name") {
            std::string w;
            std::cin >> w;
            report(arena.create<Named>(w));
        } else if (cmd == "used") {
            std::cout << "used " << arena.used() << " of 128\n";
        } else if (cmd == "reset") {
            arena.reset();
            std::cout << "reset\n";
        }
    }
    std::cout << "end\n";
}
```

```hint
`std::align` needs a `void*&` cursor and a `std::size_t&` space: start them at `buf_ + used_` and
`N - used_`. On success, the new `used_` is the aligned offset plus `size`.
```

```hint
A destroy record can use a captureless lambda converted to a function pointer:
`[](void* o) { std::destroy_at(static_cast<T*>(o)); }`, created inside `create<T>` where `T` is known.
```

```stdin
alloc 1 1
alloc 8 8
point 1 2
used
alloc 4 16
```

```expected
offset 0
offset 8
offset 16
used 32 of 128
offset 32
end
```

```stdin
name ann
alloc 3 1
name bob
used
reset
used
alloc 200 1
alloc 128 64
alloc 1 1
```

```expected hidden
offset 0
offset 32
offset 40
used 72 of 128
~Named bob
~Named ann
reset
used 0 of 128
out of memory
offset 0
out of memory
end
```

```stdin
alloc 5 1
alloc 1 64
alloc 63 1
name zed
reset
alloc 2 2
point 0 0
name amy
used
```

```expected hidden
offset 0
offset 64
offset 65
out of memory
reset
offset 0
offset 8
offset 24
used 56 of 128
end
~Named amy
```

```checks
must std::align :: Align allocations with std::align.
must alignas\s*\(\s*64\s*\) :: Keep the buffer aligned to 64.
mustnot \bmalloc\b|new\s+std::byte :: Allocate from the internal buffer only.
```
:::
