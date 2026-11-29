---
title: How malloc Works
summary: What happens between new and the kernel. Getting memory with brk and mmap, chunk headers and alignment, free lists and size classes, first-fit and best-fit, splitting and coalescing with boundary tags, internal and external fragmentation, and how glibc's allocator is organized.
---

## From `new` to the kernel

When you write `new Widget`, three layers cooperate:

1. The compiler calls `operator new(sizeof(Widget))` to get raw memory, then runs the constructor in it.
2. The default `operator new` calls `std::malloc`, and throws `std::bad_alloc` if it returns `nullptr`.
3. `malloc` (in glibc: **ptmalloc**) hands out pieces of big regions it got from the kernel, and asks for more
   only when it runs out.

The kernel only deals in whole pages, through two system calls:

- **`brk`/`sbrk`** move the "program break", the end of the classic heap segment, to grow or shrink one
  contiguous region;
- **`mmap`** maps a fresh anonymous region anywhere in the address space.

glibc serves small requests from the heap (and from per-thread arenas created with `mmap`) and gives each
large request (by default 128 KiB or more, the *mmap threshold*) its own `mmap`, which `free` returns to the
kernel immediately with `munmap`. Everything else stays inside the process after `free`, ready for reuse: a
program's memory usage as seen by the OS often doesn't drop after freeing.

## Chunks: what `malloc` really allocates

An allocator needs bookkeeping for every block: at least its size, so that `free(p)` knows how much to
release. glibc stores it in an 8-byte **header** right before the pointer it returns. The whole unit (header
plus your bytes plus padding) is a **chunk**:

```text
            chunk start                   p = malloc(n) points here
            │                             │
            ▼                             ▼
            ┌─────────────────────────────┬──────────────────────────────┬─────────┐
            │ size of chunk | flag bits   │ n bytes for you              │ padding │
            │ (8 bytes)                   │                              │         │
            └─────────────────────────────┴──────────────────────────────┴─────────┘
            chunk size = max(32, round_up(n + 8, 16))   on x86-64
```

- Every pointer `malloc` returns is aligned to **16 bytes** (`alignof(std::max_align_t)` on x86-64), so
  chunk sizes are multiples of 16, and the low bits of the size field are free for flags ("previous chunk in
  use", "this chunk was mmapped").
- The minimum chunk is 32 bytes: a free chunk must have room for the free-list pointers stored inside it.
- So `malloc(1)` costs 32 bytes, and you can actually use 24 of them. glibc's `malloc_usable_size` reports
  that (it's a non-standard extension; don't rely on it in real code):

```cpp run
#include <cstdlib>
#include <iostream>
#include <malloc.h>      // glibc: malloc_usable_size

int main() {
    // on x86-64 Linux with glibc
    for (std::size_t n : {1, 24, 25, 40, 100, 1000}) {
        void* p = std::malloc(n);
        std::cout << "malloc(" << n << "): usable " << malloc_usable_size(p) << " bytes\n";
        std::free(p);
    }
}
```

```output
malloc(1): usable 24 bytes
malloc(24): usable 24 bytes
malloc(25): usable 40 bytes
malloc(40): usable 40 bytes
malloc(100): usable 104 bytes
malloc(1000): usable 1000 bytes
```

That's **internal fragmentation**: memory inside a block that is allocated but not requested. Allocating
millions of 1-byte or 25-byte objects with `new` wastes more than half the memory, which is one reason custom
allocators exist.

## Free lists

After `free`, a chunk has to be found again by a later `malloc`. Since the chunk's payload is no longer in use,
the allocator stores list pointers **inside the free chunk itself**: a free list costs no extra memory.

To find a chunk of the right size quickly, allocators keep **several** free lists, each for a range of sizes
(**size classes** or **bins**). glibc has, roughly from fastest to slowest:

| Bin | Holds | Behavior |
| --- | --- | --- |
| **tcache** (per thread) | up to 7 chunks of each size, up to 1032 bytes | no locking at all: a pop from a thread-local list |
| fastbins | small chunks | LIFO lists, not merged with neighbors right away |
| small bins | one exact size per bin, up to 1 KiB | |
| large bins | ranges of sizes, kept sorted | best fit within the bin |
| unsorted bin | recently freed chunks | checked first; sorted into bins lazily |
| top chunk | the unused space at the end of the heap | split when no bin has a fit; grown with `brk` |

## Placement policies

When several free blocks are big enough, which one should `malloc` take?

- **First fit:** the first one found while walking the list. Fast, but tends to chop up the start of the heap.
- **Next fit:** first fit, but resume the walk where the last search ended.
- **Best fit:** the smallest block that is big enough, leaving the smallest leftover. Needs sorted structures
  to be fast; tends to minimize wasted space.

If the chosen block is much bigger than needed, it is **split**: the front part is returned, and the rest goes
back on a free list as a smaller free block.

## Coalescing and boundary tags

When a block is freed next to another free block, the two should be **coalesced** (merged) into one bigger
block. Otherwise the heap ends up as many small free pieces with no large one, a state called **external
fragmentation**: there are plenty of free bytes in total, but no single block large enough.

Merging with the **next** block is easy: its header is at `block + size`. Merging with the **previous** one is
the trick: allocators copy the size into a **footer** at the end of each free block (a *boundary tag*), so the
previous block's size can be read just before the current block's header. glibc only keeps footers in free
chunks and uses a "previous in use" bit in each header to know whether the footer is valid.

```cpp run
#include <iostream>
#include <vector>

// A toy first-fit allocator that only tracks blocks (no real memory), to show fragmentation.
struct Block {
    int offset, size;
    bool used;
};

std::vector<Block> heap{{0, 128, false}};

int alloc(int size) {
    for (std::size_t i = 0; i < heap.size(); ++i) {
        if (heap[i].used || heap[i].size < size) continue;
        if (heap[i].size > size) heap.insert(heap.begin() + i + 1, {heap[i].offset + size, heap[i].size - size, false});
        heap[i].size = size;
        heap[i].used = true;
        return heap[i].offset;
    }
    return -1;
}

void release(int offset, bool coalesce) {
    for (std::size_t i = 0; i < heap.size(); ++i) {
        if (heap[i].offset != offset) continue;
        heap[i].used = false;
        if (!coalesce) return;
        if (i + 1 < heap.size() && !heap[i + 1].used) {          // merge with the next block
            heap[i].size += heap[i + 1].size;
            heap.erase(heap.begin() + i + 1);
        }
        if (i > 0 && !heap[i - 1].used) {                        // merge with the previous block
            heap[i - 1].size += heap[i].size;
            heap.erase(heap.begin() + i);
        }
        return;
    }
}

void show(const char* label) {
    std::cout << label << ':';
    for (const Block& b : heap) std::cout << " [" << b.offset << '+' << b.size << (b.used ? " used]" : " free]");
    std::cout << '\n';
}

int main() {
    for (bool coalesce : {false, true}) {
        heap = {{0, 128, false}};
        int a = alloc(32), b = alloc(32), c = alloc(32);
        alloc(32);
        release(a, coalesce);
        release(b, coalesce);
        release(c, coalesce);
        show(coalesce ? "with coalescing   " : "without coalescing");
        std::cout << "  alloc(64) -> " << alloc(64) << '\n';
    }
}
```

```output
without coalescing: [0+32 free] [32+32 free] [64+32 free] [96+32 used]
  alloc(64) -> -1
with coalescing   : [0+96 free] [96+32 used]
  alloc(64) -> 0
```

Without coalescing, 96 bytes are free but a 64-byte request fails: external fragmentation in its purest form.

## What `malloc` costs

A `malloc`/`free` pair costs on the order of 20 to 100 ns when it hits a fast path (tcache), and much more
when it has to search bins, take a lock shared with other threads, or call into the kernel. Long-running
programs also suffer from fragmentation, which no general-purpose allocator can avoid entirely, because it
can't move live objects. Remedies, roughly in order of effort:

- **allocate less**: `reserve`, reuse buffers, store objects by value in contiguous containers;
- **swap the allocator**: jemalloc, tcmalloc and mimalloc are drop-in replacements (often via `LD_PRELOAD`)
  that scale better across threads;
- **specialize**: arenas and pools for objects with known lifetimes or sizes (next lesson), and `std::pmr` to
  plug them into standard containers.

## Related C++ details

- `new T[n]` stores the element count before the array for types with destructors, which is why `delete[]`
  must match `new[]`: mixing `delete` and `new[]` is undefined behavior.
- `operator new(size, std::align_val_t)` (C++17) serves over-aligned types like `struct alignas(64) Line`;
  `new` picks it automatically.
- `new (std::nothrow) T` returns `nullptr` instead of throwing. On Linux, allocation failure is rare anyway
  because of overcommit (first module).
- Replacing the global `operator new`/`operator delete` (defining them yourself, anywhere in the program) is
  allowed and is how leak counters and allocation profilers hook in.

## Common mistakes

- **Expecting `free` to give memory back to the OS.** Small chunks stay cached in the process.
- **Many tiny heap allocations** (a `std::list<char>`, a `new` per small object): 32 bytes or more each, plus
  a cache miss per node.
- **Mismatched `new[]`/`delete`, or `malloc`/`delete`.**
- **Assuming a freed block is "still fine" to read.** The allocator writes its free-list pointers into it.

:::quiz
On x86-64 glibc, how many bytes does a chunk for `malloc(24)` occupy, and for `malloc(25)`?

- [ ] 24 and 25
- [x] 32 and 48
- [ ] 32 and 32
- [ ] 40 and 48

Chunk size is `max(32, round_up(n + 8, 16))`: `24 + 8 = 32`, and `25 + 8 = 33` rounds up to 48.
:::

:::quiz
A heap has free blocks of 40, 120 and 64 bytes, in that order. A request for 60 bytes arrives. Which block
does first fit pick, and which does best fit pick?

- [ ] First fit: 40; best fit: 64
- [x] First fit: 120; best fit: 64
- [ ] First fit: 64; best fit: 64
- [ ] First fit: 120; best fit: 120

First fit takes the first block that is large enough (40 is too small, 120 fits). Best fit takes the smallest
block that fits: 64.
:::

:::exercise glibc chunk sizes {easy}
Compute the cost of `malloc(n)` on x86-64 glibc.

**Input:** request sizes `n >= 0` until the input ends.
**Output:** one line per request: `malloc(N): chunk C, usable U, wasted W`, where `C = max(32, round_up(N + 8, 16))`,
`U = C - 8` and `W = U - N`. Then a final line `total: requested R, chunks T` with the sums of `N` and of `C`.

```cpp starter
#include <iostream>

int main() {
    unsigned long n;
    while (std::cin >> n) {
        std::cout << "malloc(" << n << "): chunk " << n << ", usable " << n << ", wasted 0\n";
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>

int main() {
    unsigned long n, requested = 0, total = 0;
    while (std::cin >> n) {
        const unsigned long chunk = std::max(32ul, (n + 8 + 15) & ~15ul);
        const unsigned long usable = chunk - 8;
        std::cout << "malloc(" << n << "): chunk " << chunk << ", usable " << usable << ", wasted " << usable - n << '\n';
        requested += n;
        total += chunk;
    }
    std::cout << "total: requested " << requested << ", chunks " << total << '\n';
}
```

```hint
Rounding up to a multiple of 16 is `(x + 15) & ~15` (for unsigned `x`), because 16 is a power of two.
```

```stdin
1
24
25
```

```expected
malloc(1): chunk 32, usable 24, wasted 23
malloc(24): chunk 32, usable 24, wasted 0
malloc(25): chunk 48, usable 40, wasted 15
total: requested 50, chunks 112
```

```stdin
0
40
41
1000
4096
```

```expected hidden
malloc(0): chunk 32, usable 24, wasted 24
malloc(40): chunk 48, usable 40, wasted 0
malloc(41): chunk 64, usable 56, wasted 15
malloc(1000): chunk 1008, usable 1000, wasted 0
malloc(4096): chunk 4112, usable 4104, wasted 8
total: requested 5177, chunks 5264
```
:::

:::exercise Size-class report {medium}
Many allocators (jemalloc, tcmalloc, mimalloc) round every request up to a **size class** and keep one free
list per class. Use these classes:

- 16, 32, 48, 64, 80, 96, 112, 128 (steps of 16);
- then 160, 192, 224, 256, 320, 384, 448, 512, ... : between consecutive powers of two `2^k` and `2^(k+1)` (from
  128 upward), four evenly spaced classes, up to and including 4096;
- requests above 4096 are served directly by `mmap`, rounded up to a multiple of 4096 bytes.

A request of 0 bytes is treated as 1.

**Input:** request sizes until the input ends.
**Output:** one line per request: `N -> CLASS` (or `N -> mmap SIZE`). Then `requested R allocated A efficiency E%`,
with `E = 100 * R / A` printed with exactly one decimal (or `requested 0 allocated 0 efficiency 100.0%` if there
were no requests).

```cpp starter
#include <iostream>

int main() {
    unsigned long n;
    while (std::cin >> n) {
        std::cout << n << " -> " << n << '\n';
    }
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <vector>

int main() {
    std::vector<unsigned long> classes;
    for (unsigned long c = 16; c <= 128; c += 16) classes.push_back(c);
    for (unsigned long base = 128; base < 4096; base *= 2)
        for (int step = 1; step <= 4; ++step) classes.push_back(base + step * base / 4);

    unsigned long n, requested = 0, allocated = 0;
    while (std::cin >> n) {
        const unsigned long want = n == 0 ? 1 : n;
        unsigned long got = 0;
        for (unsigned long c : classes) {
            if (c >= want) {
                got = c;
                break;
            }
        }
        if (got) {
            std::cout << n << " -> " << got << '\n';
        } else {
            got = (want + 4095) / 4096 * 4096;
            std::cout << n << " -> mmap " << got << '\n';
        }
        requested += n;
        allocated += got;
    }
    const double efficiency = allocated ? 100.0 * static_cast<double>(requested) / static_cast<double>(allocated) : 100.0;
    char buf[32];
    std::snprintf(buf, sizeof buf, "%.1f", efficiency);
    std::cout << "requested " << requested << " allocated " << allocated << " efficiency " << buf << "%\n";
}
```

```hint
Build the table of classes once (a `std::vector`), then pick the first class `>= n`. Between 128 and 256
the four classes are 160, 192, 224, 256; between 256 and 512 they're 320, 384, 448, 512; and so on.
```

```hint
Print the percentage with `std::printf("%.1f")` or `std::fixed << std::setprecision(1)`.
```

```stdin
1
17
100
200
5000
```

```expected
1 -> 16
17 -> 32
100 -> 112
200 -> 224
5000 -> mmap 8192
requested 5318 allocated 8576 efficiency 62.0%
```

```stdin
0
16
129
513
4096
4097
3000
```

```expected hidden
0 -> 16
16 -> 16
129 -> 160
513 -> 640
4096 -> 4096
4097 -> mmap 8192
3000 -> 3072
requested 11851 allocated 16192 efficiency 73.2%
```

```stdin
```

```expected hidden
requested 0 allocated 0 efficiency 100.0%
```
:::

:::exercise Boundary-tag allocator {hard}
Write a real (if tiny) allocator whose bookkeeping lives **inside the memory it manages**, like glibc's.

The heap is a buffer of `H` bytes (`H` a multiple of 16, at least 32). It is divided into blocks, each a
multiple of 16 bytes and at least 32. Every block starts with an 8-byte **header** and ends with an 8-byte
**footer**, both holding the same `std::uint64_t`: the block size, with bit 0 set if the block is in use.
Store and load them in the buffer with `std::memcpy`. The payload (the pointer handed to the user) is the
block start + 8. Initially the whole heap is one free block.

- `alloc N` (`N >= 1`): the block size needed is `max(32, round_up(N + 16, 16))`. Walk the blocks from offset
  0 using the headers (**first fit**). If the chosen block is at least 32 bytes larger than needed, **split** it:
  the front becomes the allocated block, the rest a new free block. Print `alloc N -> P` with the payload
  offset, or `alloc N -> null`.
- `free P`: if no block's payload is at `P`, print `free P: invalid pointer`; if that block is already free,
  print `free P: double free`. Otherwise mark it free, **coalesce** with the next block if it is free, then
  with the previous block if it is free (read its footer, just before this block's header), and print `free P`.
- `dump`: print `heap:` followed by ` [OFFSET SIZE used]` or ` [OFFSET SIZE free]` for every block in order.

**Input:** `H`, then commands until the input ends.

```cpp starter
#include <cstdint>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t heap_size;
    std::cin >> heap_size;
    std::vector<unsigned char> heap(heap_size);
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>

class Heap {
public:
    explicit Heap(std::size_t size) : bytes_(size) { set_block(0, size, false); }

    long alloc(std::size_t n) {
        const std::size_t need = std::max<std::size_t>(32, (n + 16 + 15) / 16 * 16);
        for (std::size_t off = 0; off < bytes_.size(); off += size_at(off)) {
            const std::size_t size = size_at(off);
            if (used_at(off) || size < need) continue;
            if (size - need >= 32) {
                set_block(off, need, true);
                set_block(off + need, size - need, false);
            } else {
                set_block(off, size, true);
            }
            return static_cast<long>(off + 8);
        }
        return -1;
    }

    // 0 = ok, 1 = invalid pointer, 2 = double free
    int release(std::size_t payload) {
        std::size_t off = 0;
        while (off < bytes_.size() && off + 8 != payload) off += size_at(off);
        if (off >= bytes_.size()) return 1;
        if (!used_at(off)) return 2;
        std::size_t size = size_at(off);
        const std::size_t next = off + size;
        if (next < bytes_.size() && !used_at(next)) size += size_at(next);
        if (off > 0) {
            const std::uint64_t prev_footer = load(off - 8);
            if ((prev_footer & 1) == 0) {
                off -= prev_footer;
                size += prev_footer;
            }
        }
        set_block(off, size, false);
        return 0;
    }

    void dump() const {
        std::cout << "heap:";
        for (std::size_t off = 0; off < bytes_.size(); off += size_at(off))
            std::cout << " [" << off << ' ' << size_at(off) << (used_at(off) ? " used]" : " free]");
        std::cout << '\n';
    }

private:
    std::uint64_t load(std::size_t at) const {
        std::uint64_t v;
        std::memcpy(&v, bytes_.data() + at, sizeof v);
        return v;
    }
    void store(std::size_t at, std::uint64_t v) { std::memcpy(bytes_.data() + at, &v, sizeof v); }
    std::size_t size_at(std::size_t off) const { return static_cast<std::size_t>(load(off) & ~std::uint64_t{1}); }
    bool used_at(std::size_t off) const { return load(off) & 1; }
    void set_block(std::size_t off, std::size_t size, bool used) {
        const std::uint64_t tag = size | (used ? 1 : 0);
        store(off, tag);                 // header
        store(off + size - 8, tag);      // footer (boundary tag)
    }

    std::vector<unsigned char> bytes_;
};

int main() {
    std::size_t heap_size;
    std::cin >> heap_size;
    Heap heap(heap_size);
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::size_t n;
            std::cin >> n;
            long p = heap.alloc(n);
            if (p < 0) std::cout << "alloc " << n << " -> null\n";
            else std::cout << "alloc " << n << " -> " << p << '\n';
        } else if (cmd == "free") {
            std::size_t p;
            std::cin >> p;
            int r = heap.release(p);
            if (r == 1) std::cout << "free " << p << ": invalid pointer\n";
            else if (r == 2) std::cout << "free " << p << ": double free\n";
            else std::cout << "free " << p << '\n';
        } else if (cmd == "dump") {
            heap.dump();
        }
    }
}
```

```hint
Write four helpers first: `load(offset)` and `store(offset, value)` (each a `std::memcpy` of a
`std::uint64_t`), and `set_block(offset, size, used)` that writes both the header and the footer. Everything
else is built on them.
```

```hint
To walk the heap: `for (off = 0; off < H; off += size_at(off))`. `free` uses the same walk to check that `P` is
really a payload address.
```

```hint
Merge with the next block first (its header is at `off + size`), then check the previous block's footer at
`off - 8`: if it says free, the merged block starts at `off - prev_size`. Write the header and footer of the
final merged block once at the end.
```

```stdin
256
alloc 10
alloc 40
alloc 100
dump
free 40
dump
free 8
dump
alloc 50
dump
```

```expected
alloc 10 -> 8
alloc 40 -> 40
alloc 100 -> 104
heap: [0 32 used] [32 64 used] [96 128 used] [224 32 free]
free 40
heap: [0 32 used] [32 64 free] [96 128 used] [224 32 free]
free 8
heap: [0 96 free] [96 128 used] [224 32 free]
alloc 50 -> 8
heap: [0 96 used] [96 128 used] [224 32 free]
```

```stdin
128
alloc 200
alloc 112
dump
free 8
free 8
free 12
alloc 113
alloc 1
dump
```

```expected hidden
alloc 200 -> null
alloc 112 -> 8
heap: [0 128 used]
free 8
free 8: double free
free 12: invalid pointer
alloc 113 -> null
alloc 1 -> 8
heap: [0 32 used] [32 96 free]
```

```stdin
160
alloc 16
alloc 16
alloc 16
alloc 16
alloc 16
free 40
free 104
dump
free 72
dump
free 8
free 136
dump
```

```expected hidden
alloc 16 -> 8
alloc 16 -> 40
alloc 16 -> 72
alloc 16 -> 104
alloc 16 -> 136
free 40
free 104
heap: [0 32 used] [32 32 free] [64 32 used] [96 32 free] [128 32 used]
free 72
heap: [0 32 used] [32 96 free] [128 32 used]
free 8
free 136
heap: [0 160 free]
```

```checks
must memcpy :: Store the headers and footers inside the buffer with std::memcpy.
```
:::
