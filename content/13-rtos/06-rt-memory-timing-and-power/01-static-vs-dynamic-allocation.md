---
title: Static vs Dynamic Allocation
summary: Why long-running firmware avoids the general-purpose heap, the FreeRTOS heap_1 to heap_5 schemes and their trade-offs, fragmentation with a worked example, static creation of kernel objects, and keeping C++ from allocating behind your back.
---

A desktop program that runs out of memory gets an exception or gets killed and restarted. A pacemaker,
an engine controller or a sensor node that has been running for 400 days cannot. Embedded memory
management is mostly about making **allocation failure impossible by construction**, or at least
detectable at a predictable point.

## What goes wrong with a heap

- **Fragmentation.** After many allocations and frees of different sizes, free memory is scattered in
  small holes. A request can fail even though the *total* free memory is plenty. On a system that runs for
  months, "it worked in the lab for a day" proves nothing.
- **Non-deterministic timing.** A general allocator searches free lists; the time depends on history.
  Hard real-time code needs bounded execution time.
- **Locking.** The heap is shared by all tasks, so `malloc` takes a lock or suspends the scheduler, adding
  latency and making it unusable from ISRs.
- **Failure handling.** Every allocation needs a failure path, and failure paths that run once a year are
  untested code.

This is why many coding standards forbid dynamic allocation after initialization (for example, JSF AV C++
rule 206 does exactly that, and MISRA guidelines restrict heap use), and why the most common pattern in
firmware is: **allocate everything at startup, never free**.

## The FreeRTOS heap schemes

FreeRTOS does not use `malloc` directly. The kernel calls `pvPortMalloc`/`vPortFree`, and you link exactly
one of five implementations (or your own):

| Scheme | Behaviour | Use when |
| --- | --- | --- |
| `heap_1` | allocate only, **no free**; a bump pointer over a static array | objects are created at startup and never deleted: the most common case, and fully deterministic |
| `heap_2` | best-fit with free, but **does not coalesce** adjacent free blocks | legacy; superseded by `heap_4` |
| `heap_3` | wraps the toolchain's `malloc`/`free`, suspending the scheduler around them | you must share the C library heap |
| `heap_4` | first-fit, **coalesces** adjacent free blocks on free | objects are created and deleted at run time |
| `heap_5` | like `heap_4`, but the heap can span **several non-contiguous regions** (`vPortDefineHeapRegions`) | internal SRAM plus external SDRAM, or several RAM banks |

All but `heap_3` carve from an array of `configTOTAL_HEAP_SIZE` bytes (`heap_5` from the regions you
define). `xPortGetFreeHeapSize()` reports current free space and `xPortGetMinimumEverFreeHeapSize()` the
**low-water mark**, which is the number to watch in long tests. Define `configUSE_MALLOC_FAILED_HOOK` and a
`vApplicationMallocFailedHook()` so a failure stops loudly instead of returning a null handle that
something dereferences later.

## Static creation

Every FreeRTOS object can instead be created in memory **you** provide, when
`configSUPPORT_STATIC_ALLOCATION` is 1:

```cpp
// Target code (FreeRTOS): no heap involved at all.
static StackType_t  sensorStack[256];
static StaticTask_t sensorTcb;
static std::uint8_t queueStorage[16 * sizeof(Reading)];
static StaticQueue_t queueCb;

void createObjects() {
    TaskHandle_t t = xTaskCreateStatic(sensorTask, "sensor", 256, nullptr, 3, sensorStack, &sensorTcb);
    QueueHandle_t q = xQueueCreateStatic(16, sizeof(Reading), queueStorage, &queueCb);
    configASSERT(t && q);
}
```

With `configSUPPORT_DYNAMIC_ALLOCATION` set to 0 the heap disappears entirely, and the linker's memory map
shows every byte the system will ever use: if it links, it fits. Zephyr encourages the same style with
`K_THREAD_DEFINE`, `K_MSGQ_DEFINE` and friends, which allocate statically at build time.

## Fragmentation, concretely

```cpp run
#include <iostream>
#include <string>
#include <vector>

// A tiny first-fit heap over 64 bytes, in 8-byte units, no headers: just enough to see fragmentation.
struct Block { int start, size; bool used; };

int alloc(std::vector<Block>& heap, int size) {
    for (std::size_t i = 0; i < heap.size(); ++i) {
        if (heap[i].used || heap[i].size < size) continue;
        if (heap[i].size > size) heap.insert(heap.begin() + i + 1, {heap[i].start + size, heap[i].size - size, false});
        heap[i].size = size;
        heap[i].used = true;
        return heap[i].start;
    }
    return -1;
}

void release(std::vector<Block>& heap, int start) {
    for (Block& b : heap)
        if (b.start == start) b.used = false;   // no coalescing, like heap_2
}

void show(const std::vector<Block>& heap) {
    std::string map;
    int freeTotal = 0;
    for (const Block& b : heap) {
        map += std::string(b.size / 8, b.used ? '#' : '.');
        if (!b.used) freeTotal += b.size;
    }
    std::cout << map << "  free " << freeTotal << '\n';
}

int main() {
    std::vector<Block> heap{{0, 64, false}};
    std::vector<int> ptrs;
    for (int i = 0; i < 8; ++i) ptrs.push_back(alloc(heap, 8));
    show(heap);
    for (int i = 0; i < 8; i += 2) release(heap, ptrs[i]);   // free every other block
    show(heap);
    std::cout << "alloc 16 -> " << alloc(heap, 16) << " (32 bytes free, but no 16-byte hole)\n";
}
```

```output
########  free 0
.#.#.#.#  free 32
alloc 16 -> -1 (32 bytes free, but no 16-byte hole)
```

Coalescing (as in `heap_4`) only helps when freed neighbours are **adjacent**; it cannot move live objects
out of the way. The robust fixes are structural: allocate only at startup, use fixed-size pools (next
lesson), or give each subsystem its own arena that is reset as a whole.

## Keeping C++ honest

Much of the standard library allocates: `std::vector`, `std::string`, `std::function` (beyond its small
buffer), `std::shared_ptr`, exceptions. Options used in practice:

- containers with **fixed capacity**: `std::array`, the Embedded Template Library (`etl::vector<T, N>`),
  or C++26's `std::inplace_vector` once your toolchain has it;
- `std::pmr` containers over a `monotonic_buffer_resource` whose upstream is
  `std::pmr::null_memory_resource()`, so exceeding the budget fails loudly instead of falling back to the
  heap;
- replacing the global `operator new` with one that calls the RTOS allocator, or that **traps** after
  initialization, so a stray allocation is caught in testing;
- building with `-fno-exceptions -fno-rtti` where the code base allows it.

:::quiz
A system creates all its tasks and queues at boot and never deletes anything. Which FreeRTOS heap scheme
fits best?

- [x] `heap_1`
- [ ] `heap_2`
- [ ] `heap_3`
- [ ] `heap_5`

With no frees, a bump allocator is smallest, fastest and deterministic, and fragmentation cannot happen.
(Static allocation with no heap at all is the other good answer.)
:::

:::quiz
`xPortGetFreeHeapSize()` reports 6 KB free, but creating a task with a 2 KB stack fails. What is the most
likely cause?

- [ ] The heap scheme cannot allocate stacks
- [x] Fragmentation: no single free block is 2 KB or larger
- [ ] Stacks must be allocated from ISR context
- [ ] The free-size function counts only the largest block

Total free space says nothing about the largest contiguous block. `heap_4` coalesces adjacent free blocks,
but holes between live objects remain.
:::

:::exercise A heap_1 bump allocator {easy}
Implement a `heap_1`-style allocator: allocation only, aligned, with statistics.

**Input:** the first line is `heap SIZE align A` (`A` is a power of two). Then commands:

- `alloc N` (`N >= 1`): round `N` up to a multiple of `A`; if it fits in the remaining space, print
  `alloc N -> OFFSET` (the offset of the block) and advance; otherwise print `alloc N -> NULL`.
- `free OFFSET`: print `free not supported`.
- `stats`: print `used U free F failed X`.

**Output:** as above.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long size, align;
    std::cin >> w >> size >> w >> align;
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string w;
    long size, align;
    std::cin >> w >> size >> w >> align;
    long next = 0, failed = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            long n;
            std::cin >> n;
            long rounded = (n + align - 1) & ~(align - 1);
            if (rounded <= size - next) {
                std::cout << "alloc " << n << " -> " << next << '\n';
                next += rounded;
            } else {
                std::cout << "alloc " << n << " -> NULL\n";
                ++failed;
            }
        } else if (cmd == "free") {
            long off;
            std::cin >> off;
            std::cout << "free not supported\n";
        } else if (cmd == "stats") {
            std::cout << "used " << next << " free " << size - next << " failed " << failed << '\n';
        }
    }
}
```

```hint
Rounding up to a power-of-two alignment: `(n + a - 1) & ~(a - 1)`.
```

```stdin
heap 64 align 8
alloc 10
alloc 8
alloc 1
stats
alloc 40
alloc 24
free 0
stats
```

```expected
alloc 10 -> 0
alloc 8 -> 16
alloc 1 -> 24
used 32 free 32 failed 0
alloc 40 -> NULL
alloc 24 -> 32
free not supported
used 56 free 8 failed 1
```

```stdin
heap 16 align 4
alloc 16
alloc 1
stats
```

```expected hidden
alloc 16 -> 0
alloc 1 -> NULL
used 16 free 0 failed 1
```
:::

:::exercise First-fit heap with coalescing {hard}
Implement a `heap_4`-style allocator: first fit by address, block splitting, and coalescing of adjacent
free blocks, with headers and statistics.

**Input:** the first line is `heap SIZE header H` (`SIZE` and `H` are multiples of 8). Then commands:

- `alloc NAME N` (`N >= 1`): the block needs `need = H + roundup8(N)` bytes. Take the **lowest-address**
  free block with `size >= need`. If `size - need >= H + 8`, split it: the allocated block is the first
  `need` bytes and the rest stays free; otherwise allocate the whole block. Print `NAME = P` where
  `P = block start + H` is the user pointer offset. If no block fits, print `NAME = NULL`.
- `free NAME`: free that block and merge it with a free block immediately before and/or after it. Print
  `free NAME`. If `NAME` is not currently allocated (unknown, failed or already freed), print
  `NAME: invalid free`.
- `stats`: print `free F largest L blocks B min-ever M`: total size of free blocks (including headers), the
  largest free block, the number of free blocks, and the smallest value `F` has ever had.
- `map`: print the blocks in address order as `[start size used|free]` separated by spaces.

The heap starts as one free block `[0 SIZE free]`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long size, header;
    std::cin >> w >> size >> w >> header;
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <iterator>
#include <list>
#include <map>
#include <string>

struct Block {
    long start, size;
    bool used;
};

int main() {
    std::string w;
    long size, header;
    std::cin >> w >> size >> w >> header;
    std::list<Block> blocks{{0, size, false}};
    std::map<std::string, long> live;     // name -> block start
    long minEver = size;
    auto freeTotal = [&] {
        long f = 0;
        for (const Block& b : blocks)
            if (!b.used) f += b.size;
        return f;
    };
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::string name;
            long n;
            std::cin >> name >> n;
            long need = header + (n + 7) / 8 * 8;
            auto it = std::find_if(blocks.begin(), blocks.end(), [&](const Block& b) { return !b.used && b.size >= need; });
            if (it == blocks.end()) {
                std::cout << name << " = NULL\n";
                continue;
            }
            if (it->size - need >= header + 8) {
                blocks.insert(std::next(it), Block{it->start + need, it->size - need, false});
                it->size = need;
            }
            it->used = true;
            live[name] = it->start;
            std::cout << name << " = " << it->start + header << '\n';
            minEver = std::min(minEver, freeTotal());
        } else if (cmd == "free") {
            std::string name;
            std::cin >> name;
            auto l = live.find(name);
            if (l == live.end()) {
                std::cout << name << ": invalid free\n";
                continue;
            }
            auto it = std::find_if(blocks.begin(), blocks.end(), [&](const Block& b) { return b.start == l->second; });
            live.erase(l);
            it->used = false;
            auto nx = std::next(it);
            if (nx != blocks.end() && !nx->used) {
                it->size += nx->size;
                blocks.erase(nx);
            }
            if (it != blocks.begin()) {
                auto pv = std::prev(it);
                if (!pv->used) {
                    pv->size += it->size;
                    blocks.erase(it);
                }
            }
            std::cout << "free " << name << '\n';
        } else if (cmd == "stats") {
            long largest = 0, count = 0;
            for (const Block& b : blocks)
                if (!b.used) {
                    largest = std::max(largest, b.size);
                    ++count;
                }
            std::cout << "free " << freeTotal() << " largest " << largest << " blocks " << count << " min-ever " << minEver << '\n';
        } else if (cmd == "map") {
            bool first = true;
            for (const Block& b : blocks) {
                std::cout << (first ? "" : " ") << '[' << b.start << ' ' << b.size << ' ' << (b.used ? "used" : "free") << ']';
                first = false;
            }
            std::cout << '\n';
        }
    }
}
```

```hint
A `std::list<Block>` kept in address order makes splitting (insert after) and coalescing (erase a
neighbour) easy and keeps iterators to other blocks valid.
```

```hint
Merge with the **next** block first, then with the previous one: after merging into the previous block, the
current block no longer exists.
```

```stdin
heap 128 header 8
alloc a 10
alloc b 8
alloc c 30
map
free b
alloc d 4
map
free a
free d
map
stats
```

```expected
a = 8
b = 32
c = 48
[0 24 used] [24 16 used] [40 40 used] [80 48 free]
free b
d = 32
[0 24 used] [24 16 used] [40 40 used] [80 48 free]
free a
free d
[0 40 free] [40 40 used] [80 48 free]
free 88 largest 48 blocks 2 min-ever 48
```

```stdin
heap 64 header 8
alloc a 8
alloc b 8
alloc c 8
alloc d 8
free a
free c
alloc big 20
stats
free b
alloc big2 20
map
free b
free zzz
```

```expected
a = 8
b = 24
c = 40
d = 56
free a
free c
big = NULL
free 32 largest 16 blocks 2 min-ever 0
free b
big2 = 8
[0 32 used] [32 16 free] [48 16 used]
b: invalid free
zzz: invalid free
```

```stdin
heap 96 header 16
alloc x 1
alloc y 9
alloc z 40
alloc w 1
map
free y
free x
stats
alloc v 20
map
```

```expected hidden
x = 16
y = 40
z = NULL
w = 72
[0 24 used] [24 32 used] [56 40 used]
free y
free x
free 56 largest 56 blocks 1 min-ever 0
v = 16
[0 56 used] [56 40 used]
```
:::
