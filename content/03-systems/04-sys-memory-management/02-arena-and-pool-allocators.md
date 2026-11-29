---
title: Arena and Pool Allocators
summary: Two allocators that beat malloc when you know something about your objects. Bump allocation and alignment arithmetic, arenas with markers and chained blocks, fixed-size pools with intrusive free lists, and debugging aids such as poisoning and double-free detection.
---

## Why write your own allocator?

`malloc` is general: any size, any order of frees, any thread. That generality costs headers, searches,
locks and fragmentation. If you know more about your allocations, you can do much better:

| You know that... | Use | Allocation | Free |
| --- | --- | --- | --- |
| objects die together (one request, one frame, one parse) | **arena** (bump allocator) | a pointer increment | everything at once |
| objects die in reverse order | **stack allocator** (an arena with markers) | a pointer increment | rewind to a marker |
| objects all have the same size | **pool** (fixed-size allocator) | pop from a free list | push onto the free list |

Compilers (one arena per translation unit), game engines (one arena per frame), web servers (one per
request) and databases (one per query) all use these.

## Alignment arithmetic

Every allocator has to hand out addresses that are multiples of the requested alignment `a`, a power of two.
Rounding `x` up to a multiple of `a` is pure bit manipulation:

```cpp
constexpr std::size_t align_up(std::size_t x, std::size_t a) {   // a must be a power of two
    return (x + a - 1) & ~(a - 1);
}
// align_up(13, 8) == 16, align_up(16, 8) == 16, align_up(0, 64) == 0
```

`a - 1` is a mask of the low bits (for `a = 8`, `0b111`); adding it and clearing those bits rounds up. The
standard library has `std::align(alignment, size, ptr, space)` in `<memory>`, which does the same for a pointer
and a remaining-space counter. For pointers you round the *address*: convert to `std::uintptr_t`, round, and
compute the adjusted pointer from the original one.

## The arena (bump allocator)

An arena owns one big buffer and a single offset. Allocating rounds the offset up to the alignment, returns
that address and advances the offset by the size. There's no per-allocation header and no free list:

```cpp run
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <new>

class Arena {
public:
    Arena(std::byte* buffer, std::size_t capacity) : base_(buffer), capacity_(capacity) {}

    void* allocate(std::size_t size, std::size_t align = alignof(std::max_align_t)) {
        const auto addr = reinterpret_cast<std::uintptr_t>(base_) + offset_;
        const std::size_t padding = (align - addr % align) % align;
        if (padding + size > capacity_ - offset_) return nullptr;    // out of space (no overflow possible)
        offset_ += padding;
        void* p = base_ + offset_;
        offset_ += size;
        return p;
    }

    template <typename T, typename... Args>
    T* make(Args&&... args) {                   // allocate and construct (placement new: next lesson)
        void* p = allocate(sizeof(T), alignof(T));
        return p ? new (p) T{static_cast<Args&&>(args)...} : nullptr;
    }

    std::size_t used() const { return offset_; }
    std::size_t offset_of(const void* p) const { return static_cast<const std::byte*>(p) - base_; }
    void reset() { offset_ = 0; }               // "free" everything at once

private:
    std::byte* base_;
    std::size_t capacity_;
    std::size_t offset_ = 0;
};

struct Point { double x, y; };

int main() {
    alignas(64) std::byte storage[256];
    Arena arena(storage, sizeof storage);

    char* name = static_cast<char*>(arena.allocate(5, 1));
    Point* p = arena.make<Point>(1.5, -2.0);    // needs alignment 8: 3 padding bytes skipped
    int* counts = static_cast<int*>(arena.allocate(10 * sizeof(int), alignof(int)));

    std::cout << "name at " << arena.offset_of(name) << ", point at " << arena.offset_of(p)
              << ", counts at " << arena.offset_of(counts) << ", used " << arena.used() << '\n';
    std::cout << "point = (" << p->x << ", " << p->y << ")\n";
    std::cout << "too big: " << (arena.allocate(1000) == nullptr ? "nullptr" : "?") << '\n';
    arena.reset();
    std::cout << "after reset, used " << arena.used() << '\n';
}
```

```output
name at 0, point at 8, counts at 24, used 64
point = (1.5, -2)
too big: nullptr
after reset, used 0
```

What you give up:

- **No individual free.** Memory comes back only on `reset` (or destruction of the arena). An arena for
  long-lived objects with mixed lifetimes just grows.
- **No destructors.** `reset` doesn't run destructors; objects that own resources (a `std::string` with a heap
  buffer, a file handle) must be destroyed explicitly first, or not placed in the arena at all. Arenas are
  ideal for trivially destructible data: nodes of a syntax tree that point into each other, temporary arrays.

What you gain: allocation in a handful of instructions, zero per-object overhead, perfect locality (objects
allocated together sit together), and freeing a million objects in O(1).

### Markers: a stack allocator

Record the offset as a **marker**, allocate scratch data, then rewind to the marker. That frees the most
recent allocations in LIFO order, like the call stack:

```cpp
std::size_t mark = arena.used();
auto* tmp = static_cast<float*>(arena.allocate(n * sizeof(float), alignof(float)));
compute(tmp, n);
arena.rewind(mark);        // tmp is gone; everything allocated before `mark` is intact
```

### Growing: chained blocks

A fixed buffer eventually runs out. Real arenas keep a **list of blocks**: when the current block can't fit a
request, allocate a new block (typically doubling the block size, and at least as big as the request) and
continue bumping in it. Memory is still released all at once by freeing every block. That's exactly what
`std::pmr::monotonic_buffer_resource` does (lesson after next), and the challenges build one.

## The pool (fixed-size allocator)

A pool manages `N` blocks of one size `S`. Free blocks form a singly linked **free list**, and the link is
stored **inside the free block itself** (an *intrusive* free list), so the pool needs no memory beyond the
blocks:

```text
 blocks:   [ 0 ][ 1 ][ 2 ][ 3 ][ 4 ]        free list: head -> 2 -> 4 -> 0 -> end
            next  used next  used next      (each free block's first bytes hold the next index)
            =end       =4         =0
```

- **allocate:** pop the head (O(1)); fails only when the list is empty.
- **deallocate:** push the block onto the head (O(1)). The most recently freed block is reused first (LIFO),
  which is good for the cache: it's probably still hot.
- No headers, no searching, and **no external fragmentation**: every free block fits every request.

```cpp run
#include <cstddef>
#include <cstring>
#include <iostream>
#include <vector>

class Pool {
public:
    Pool(std::size_t block_size, std::size_t count)
        : block_size_(block_size < sizeof(std::size_t) ? sizeof(std::size_t) : block_size),
          storage_(block_size_ * count) {
        for (std::size_t i = 0; i < count; ++i) set_next(i, i + 1 < count ? i + 1 : npos);   // 0 -> 1 -> ... -> end
        head_ = count ? 0 : npos;
    }

    void* allocate() {
        if (head_ == npos) return nullptr;
        std::size_t i = head_;
        head_ = next_of(i);
        return &storage_[i * block_size_];
    }

    void deallocate(void* p) {
        std::size_t i = (static_cast<std::byte*>(p) - storage_.data()) / block_size_;
        set_next(i, head_);
        head_ = i;
    }

    std::size_t index_of(const void* p) const { return (static_cast<const std::byte*>(p) - storage_.data()) / block_size_; }

private:
    static constexpr std::size_t npos = static_cast<std::size_t>(-1);
    // The link lives in the free block's first bytes. memcpy avoids alignment and aliasing problems.
    void set_next(std::size_t i, std::size_t next) { std::memcpy(&storage_[i * block_size_], &next, sizeof next); }
    std::size_t next_of(std::size_t i) const {
        std::size_t next;
        std::memcpy(&next, &storage_[i * block_size_], sizeof next);
        return next;
    }

    std::size_t block_size_;
    std::vector<std::byte> storage_;
    std::size_t head_;
};

int main() {
    Pool pool(24, 4);
    void* a = pool.allocate();
    void* b = pool.allocate();
    void* c = pool.allocate();
    std::cout << "a=" << pool.index_of(a) << " b=" << pool.index_of(b) << " c=" << pool.index_of(c) << '\n';
    pool.deallocate(a);
    pool.deallocate(c);
    void* d = pool.allocate();                  // LIFO: gets c's block back
    void* e = pool.allocate();                  // then a's
    void* f = pool.allocate();                  // then the never-used block 3
    std::cout << "d=" << pool.index_of(d) << " e=" << pool.index_of(e) << " f=" << pool.index_of(f) << '\n';
    std::cout << "exhausted: " << (pool.allocate() == nullptr) << '\n';
    (void)b;
}
```

```output
a=0 b=1 c=2
d=2 e=0 f=3
exhausted: 1
```

Pools are the classic allocator for **nodes**: linked lists, trees, graph vertices, particles, network
connections. A `std::list` or `std::map` whose allocator draws nodes from a pool avoids `malloc` entirely.
For several object sizes, use one pool per size class: that's how the fast paths of real `malloc`
implementations (tcache, jemalloc's slabs) work.

## Debugging custom allocators

Custom allocators hide bugs from the tools that would catch them with `malloc` (AddressSanitizer doesn't know
your arena's blocks are "freed"). Cheap defenses:

- **Poison** freed memory with a pattern (`0xDD`) so use-after-free reads visibly wrong values.
- **Track state** in debug builds: a bitmap of allocated pool blocks turns a double free or a foreign pointer
  into an immediate error instead of a corrupted free list (a double free in a pool makes the same block
  appear twice in the list, and later two owners get the same memory).
- **Canaries** after each arena allocation detect overruns when the arena is reset.
- ASan has an API (`ASAN_POISON_MEMORY_REGION`) so custom allocators can mark memory as unusable.

## Common mistakes

- **Forgetting alignment**, or computing it from the offset instead of the actual address when the buffer
  itself isn't aligned.
- **Overflow in the bounds check**: `offset + padding + size > capacity` can wrap around for huge `size`;
  compare against the remaining space instead.
- **Putting objects with destructors in an arena** and then just resetting it.
- **Double free into a pool**: silently corrupts the free list.
- **Using a pool block smaller than a pointer** for the intrusive link.

:::quiz
An arena has used 13 bytes of a 64-byte buffer whose start is 64-byte aligned. Where does `allocate(8, 8)`
place the object, and what is `used()` afterwards?

- [ ] At 13; used 21
- [x] At 16; used 24
- [ ] At 8; used 16
- [ ] At 16; used 21

The offset is rounded up to the next multiple of 8 (16), the object occupies 16 to 23, and the bump offset
becomes 24. The 3 bytes between 13 and 16 are padding.
:::

:::quiz
A pool of 4 blocks starts with all blocks free (list 0, 1, 2, 3). You allocate `a`, `b`, `c` (blocks 0, 1, 2),
then free `b`, then free `a`. Which block does the next allocation return?

- [x] 0
- [ ] 1
- [ ] 3

Freed blocks are pushed onto the head of the free list: after freeing `b` then `a`, the list is
`0 -> 1 -> 3`. The most recently freed block (0) comes back first.
:::

:::exercise Align up {easy}
Implement `align_up(x, a)` with bit operations and report the padding it adds.

**Input:** pairs `X A` (`A` a power of two) until the input ends.
**Output:** one line per pair: `align_up(X, A) = R (padding P)`.

```cpp starter
#include <cstdint>
#include <iostream>

std::uint64_t align_up(std::uint64_t x, std::uint64_t a) {
    return x;
}

int main() {
    std::uint64_t x, a;
    while (std::cin >> x >> a) {
        std::uint64_t r = align_up(x, a);
        std::cout << "align_up(" << x << ", " << a << ") = " << r << " (padding " << r - x << ")\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>

std::uint64_t align_up(std::uint64_t x, std::uint64_t a) {
    return (x + a - 1) & ~(a - 1);
}

int main() {
    std::uint64_t x, a;
    while (std::cin >> x >> a) {
        std::uint64_t r = align_up(x, a);
        std::cout << "align_up(" << x << ", " << a << ") = " << r << " (padding " << r - x << ")\n";
    }
}
```

```hint
`a - 1` has the low `log2(a)` bits set. Add it, then clear those bits with `& ~(a - 1)`.
```

```stdin
13 8
16 8
0 64
```

```expected
align_up(13, 8) = 16 (padding 3)
align_up(16, 8) = 16 (padding 0)
align_up(0, 64) = 0 (padding 0)
```

```stdin
1 1
63 64
65 64
4097 4096
7 2
```

```expected hidden
align_up(1, 1) = 1 (padding 0)
align_up(63, 64) = 64 (padding 1)
align_up(65, 64) = 128 (padding 63)
align_up(4097, 4096) = 8192 (padding 4095)
align_up(7, 2) = 8 (padding 1)
```

```checks
must & :: Use a bit mask to round.
mustnot % :: Do it with bit operations, not the % operator.
```
:::

:::exercise Arena with markers {medium}
Implement a bump arena over a real buffer, with markers for LIFO rewinding.

The arena owns `alignas(64) std::byte buffer[C]` (use a `std::vector<std::byte>` or array; offsets are
measured from the buffer's start, which you may assume is 64-byte aligned, so aligning offsets is enough).

| Command | Effect | Output |
| --- | --- | --- |
| `alloc SIZE ALIGN` | round the offset up to `ALIGN`, allocate `SIZE` bytes | `alloc SIZE ALIGN -> OFFSET`, or `alloc SIZE ALIGN -> out of memory` (the arena is unchanged) |
| `mark` | push the current offset as a marker | `mark K = OFFSET` (`K` counts markers currently on the stack, from 1) |
| `rewind` | pop the last marker and move the offset back to it | `rewind to OFFSET`, or `rewind: no marker` |
| `reset` | offset 0, all markers dropped | `reset` |
| `used` | | `used OFFSET of C` |

**Input:** `C`, then commands until the input ends.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t capacity;
    std::cin >> capacity;
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>
#include <vector>

class Arena {
public:
    explicit Arena(std::size_t capacity) : capacity_(capacity) {}

    // returns the offset, or -1 when it doesn't fit
    long allocate(std::size_t size, std::size_t align) {
        const std::size_t start = (offset_ + align - 1) & ~(align - 1);
        if (start > capacity_ || size > capacity_ - start) return -1;
        offset_ = start + size;
        return static_cast<long>(start);
    }
    std::size_t mark() {
        markers_.push_back(offset_);
        return markers_.size();
    }
    bool rewind() {
        if (markers_.empty()) return false;
        offset_ = markers_.back();
        markers_.pop_back();
        return true;
    }
    void reset() {
        offset_ = 0;
        markers_.clear();
    }
    std::size_t used() const { return offset_; }
    std::size_t capacity() const { return capacity_; }

private:
    std::size_t capacity_;
    std::size_t offset_ = 0;
    std::vector<std::size_t> markers_;
};

int main() {
    std::size_t capacity;
    std::cin >> capacity;
    Arena arena(capacity);
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::size_t size, align;
            std::cin >> size >> align;
            long off = arena.allocate(size, align);
            std::cout << "alloc " << size << ' ' << align << " -> ";
            if (off < 0) std::cout << "out of memory\n";
            else std::cout << off << '\n';
        } else if (cmd == "mark") {
            std::size_t k = arena.mark();
            std::cout << "mark " << k << " = " << arena.used() << '\n';
        } else if (cmd == "rewind") {
            if (arena.rewind()) std::cout << "rewind to " << arena.used() << '\n';
            else std::cout << "rewind: no marker\n";
        } else if (cmd == "reset") {
            arena.reset();
            std::cout << "reset\n";
        } else if (cmd == "used") {
            std::cout << "used " << arena.used() << " of " << arena.capacity() << '\n';
        }
    }
}
```

```hint
Check for "out of memory" **before** changing the offset: a failed allocation must leave the arena exactly
as it was (alignment padding included).
```

```hint
Compare `size > capacity - start` (after checking `start <= capacity`) instead of `start + size > capacity`,
so that huge sizes can't overflow.
```

```stdin
64
alloc 5 1
alloc 8 8
mark
alloc 20 4
alloc 40 16
used
rewind
alloc 32 32
used
```

```expected
alloc 5 1 -> 0
alloc 8 8 -> 8
mark 1 = 16
alloc 20 4 -> 16
alloc 40 16 -> out of memory
used 36 of 64
rewind to 16
alloc 32 32 -> 32
used 64 of 64
```

```stdin
16
rewind
mark
mark
alloc 16 1
alloc 1 1
rewind
used
rewind
rewind
alloc 3 4
alloc 18446744073709551615 1
reset
used
```

```expected hidden
rewind: no marker
mark 1 = 0
mark 2 = 0
alloc 16 1 -> 0
alloc 1 1 -> out of memory
rewind to 0
used 0 of 16
rewind to 0
rewind: no marker
alloc 3 4 -> 0
alloc 18446744073709551615 1 -> out of memory
reset
used 0 of 16
```

```stdin
100
alloc 0 64
alloc 1 64
alloc 1 64
alloc 1 64
used
```

```expected hidden
alloc 0 64 -> 0
alloc 1 64 -> 0
alloc 1 64 -> 64
alloc 1 64 -> out of memory
used 65 of 100
```
:::

:::exercise Pool with double-free detection {hard}
Implement a fixed-size pool whose free list is stored **inside the free blocks** (`std::memcpy` the next
index into the block's first bytes), plus a debug bitmap that catches misuse before it corrupts the list.

The pool has `N` blocks of `S` bytes (`S >= 8`), all free at the start, with the free list `0 -> 1 -> ... -> N-1`.

| Command | Effect | Output |
| --- | --- | --- |
| `alloc` | pop the head of the free list | `alloc -> I`, or `alloc -> pool exhausted` |
| `free I` | push block `I` onto the head | `free I`; or `free I: invalid block` (not in `0..N-1`), `free I: double free` (already free): the pool is unchanged |
| `write I TEXT` | copy `TEXT` (at most `S` bytes, truncated) into allocated block `I` | `write I`, or `write I: block is free` / `write I: invalid block` |
| `read I` | print the text in allocated block `I` (up to the first zero byte or `S` bytes) | `read I: TEXT`, or the same errors as `write` |
| `stats` | | `used U free F head H` (`H` = the block the next `alloc` returns, or `none`) |

Blocks are not cleared on `alloc`: a block written, freed and reallocated may show garbage at its start (the
free-list link). Tests only `read` blocks after writing them.

**Input:** `S N`, then commands until the input ends.

```cpp starter
#include <cstring>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t block_size, count;
    std::cin >> block_size >> count;
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <cstring>
#include <iostream>
#include <string>
#include <vector>

class Pool {
public:
    static constexpr std::size_t npos = static_cast<std::size_t>(-1);

    Pool(std::size_t block_size, std::size_t count)
        : block_size_(block_size), count_(count), storage_(block_size * count), allocated_(count, false) {
        for (std::size_t i = 0; i < count; ++i) set_next(i, i + 1 < count ? i + 1 : npos);
        head_ = count ? 0 : npos;
    }

    std::size_t allocate() {
        if (head_ == npos) return npos;
        const std::size_t i = head_;
        head_ = next_of(i);
        allocated_[i] = true;
        ++used_;
        return i;
    }

    // 0 ok, 1 invalid, 2 double free
    int deallocate(std::size_t i) {
        if (i >= count_) return 1;
        if (!allocated_[i]) return 2;
        allocated_[i] = false;
        set_next(i, head_);
        head_ = i;
        --used_;
        return 0;
    }

    // 0 ok, 1 invalid, 2 free block
    int check(std::size_t i) const { return i >= count_ ? 1 : !allocated_[i] ? 2 : 0; }
    char* block(std::size_t i) { return &storage_[i * block_size_]; }
    std::size_t block_size() const { return block_size_; }
    std::size_t used() const { return used_; }
    std::size_t count() const { return count_; }
    std::size_t head() const { return head_; }

private:
    void set_next(std::size_t i, std::size_t next) { std::memcpy(block(i), &next, sizeof next); }
    std::size_t next_of(std::size_t i) {
        std::size_t next;
        std::memcpy(&next, block(i), sizeof next);
        return next;
    }

    std::size_t block_size_, count_;
    std::vector<char> storage_;
    std::vector<bool> allocated_;      // debug bitmap
    std::size_t head_;
    std::size_t used_ = 0;
};

int main() {
    std::size_t block_size, count;
    std::cin >> block_size >> count;
    Pool pool(block_size, count);
    auto report = [](const std::string& what, long i, int err) {
        std::cout << what << ' ' << i << (err == 1 ? ": invalid block\n" : ": block is free\n");
    };
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::size_t i = pool.allocate();
            if (i == Pool::npos) std::cout << "alloc -> pool exhausted\n";
            else std::cout << "alloc -> " << i << '\n';
        } else if (cmd == "free") {
            long i;
            std::cin >> i;
            int r = i < 0 ? 1 : pool.deallocate(static_cast<std::size_t>(i));
            if (r == 0) std::cout << "free " << i << '\n';
            else std::cout << "free " << i << (r == 1 ? ": invalid block\n" : ": double free\n");
        } else if (cmd == "write") {
            long i;
            std::string text;
            std::cin >> i >> text;
            int r = i < 0 ? 1 : pool.check(static_cast<std::size_t>(i));
            if (r) { report("write", i, r); continue; }
            char* b = pool.block(static_cast<std::size_t>(i));
            std::memset(b, 0, pool.block_size());
            std::memcpy(b, text.data(), std::min(text.size(), pool.block_size()));
            std::cout << "write " << i << '\n';
        } else if (cmd == "read") {
            long i;
            std::cin >> i;
            int r = i < 0 ? 1 : pool.check(static_cast<std::size_t>(i));
            if (r) { report("read", i, r); continue; }
            const char* b = pool.block(static_cast<std::size_t>(i));
            std::size_t len = 0;
            while (len < pool.block_size() && b[len] != '\0') ++len;
            std::cout << "read " << i << ": " << std::string(b, len) << '\n';
        } else if (cmd == "stats") {
            std::cout << "used " << pool.used() << " free " << pool.count() - pool.used() << " head ";
            if (pool.head() == Pool::npos) std::cout << "none\n";
            else std::cout << pool.head() << '\n';
        }
    }
}
```

```hint
Keep the free list's head as a block index, and store each free block's "next" index in its first 8 bytes
with `std::memcpy` (a `std::size_t` with a sentinel value for "end of list").
```

```hint
The debug bitmap (`std::vector<bool>`, one flag per block) is checked **before** touching the free list. Pushing
a block that is already free would put it in the list twice, and two later `alloc`s would return it.
```

```hint
When writing a text shorter than the block, clear the block first (or write a terminating zero) so that `read`
doesn't print leftover bytes.
```

```stdin
16 3
alloc
alloc
write 0 hello
write 1 world
read 0
free 0
stats
alloc
alloc
alloc
stats
```

```expected
alloc -> 0
alloc -> 1
write 0
write 1
read 0: hello
free 0
used 1 free 2 head 0
alloc -> 0
alloc -> 2
alloc -> pool exhausted
used 3 free 0 head none
```

```stdin
8 2
free 0
alloc
free 0
free 0
free 2
free -1
stats
alloc
alloc
write 1 truncatedtext
read 1
write 0 ok
read 0
read 5
```

```expected hidden
free 0: double free
alloc -> 0
free 0
free 0: double free
free 2: invalid block
free -1: invalid block
used 0 free 2 head 0
alloc -> 0
alloc -> 1
write 1
read 1: truncate
write 0
read 0: ok
read 5: invalid block
```

```stdin
8 4
alloc
alloc
alloc
alloc
free 1
free 3
free 0
stats
alloc
alloc
alloc
stats
write 2 x
free 2
read 2
write 2 y
```

```expected hidden
alloc -> 0
alloc -> 1
alloc -> 2
alloc -> 3
free 1
free 3
free 0
used 1 free 3 head 0
alloc -> 0
alloc -> 3
alloc -> 1
used 4 free 0 head none
write 2
free 2
read 2: block is free
write 2: block is free
```

```checks
must memcpy :: Store the free-list links inside the blocks with std::memcpy.
```
:::
