---
title: Fixed-Block Memory Pools
summary: Why fixed-size block pools are the allocator of choice in real-time systems, a free list threaded through the blocks for O(1) allocate and free, statistics and high-water marks, double-free and bad-pointer detection, ISR safety, and size-class pools.
---

If dynamic allocation is unavoidable (messages of varying lifetime, network buffers, events), the
real-time answer is a **memory pool**: a fixed number of fixed-size blocks. Every RTOS has one: Zephyr's
`k_mem_slab`, ThreadX block pools (`tx_block_allocate`), µC/OS memory partitions (`OSMemGet`), RTEMS
partitions. FreeRTOS has none built in, which is why every FreeRTOS project ends up writing one.

Pools fix every problem of the general heap:

| Problem | Pool |
| --- | --- |
| fragmentation | impossible: every block is interchangeable |
| unbounded time | allocate and free are **O(1)**: pop and push on a free list |
| sizing | you choose the count per block size, and the high-water mark tells you if it was right |
| failure | still possible, but only by exhausting *this* pool, which you can test deterministically |

The cost is **internal fragmentation**: a 40-byte message in a 64-byte block wastes 24 bytes. Several
pools of different block sizes (size classes) keep that bounded.

## A free list inside the blocks

A free block holds no user data, so the pool stores the free list **in the blocks themselves**: each free
block contains the index (or pointer) of the next free block. No extra memory, no search:

```cpp run
#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <iostream>

template <std::size_t BlockSize, std::size_t Count>
class Pool {
    static_assert(BlockSize >= sizeof(std::uint16_t), "a free block must hold a link");
public:
    Pool() {
        for (std::size_t i = 0; i < Count; ++i) setLink(i, i + 1 < Count ? i + 1 : kNone);
        head_ = 0;
    }
    void* allocate() {                                 // O(1): pop the head of the free list
        if (head_ == kNone) { ++failures_; return nullptr; }
        std::size_t i = head_;
        head_ = link(i);
        if (++used_ > highWater_) highWater_ = used_;
        return &storage_[i * BlockSize];
    }
    bool release(void* p) {                            // O(1): push onto the free list
        auto addr = reinterpret_cast<std::uintptr_t>(p);         // compare addresses as integers:
        auto base = reinterpret_cast<std::uintptr_t>(storage_.data());   // p may not point into the pool
        if (addr < base || addr >= base + BlockSize * Count || (addr - base) % BlockSize != 0) return false;
        std::size_t i = (addr - base) / BlockSize;
        setLink(i, head_);
        head_ = static_cast<std::uint16_t>(i);
        --used_;
        return true;
    }
    std::size_t used() const { return used_; }
    std::size_t highWater() const { return highWater_; }
    std::size_t failures() const { return failures_; }
    std::size_t indexOf(const void* p) const {
        return static_cast<std::size_t>(static_cast<const std::byte*>(p) - storage_.data()) / BlockSize;
    }
private:
    static constexpr std::uint16_t kNone = 0xFFFF;
    std::uint16_t link(std::size_t i) const { std::uint16_t v; std::memcpy(&v, &storage_[i * BlockSize], sizeof v); return v; }
    void setLink(std::size_t i, std::size_t next) {
        auto v = static_cast<std::uint16_t>(next);
        std::memcpy(&storage_[i * BlockSize], &v, sizeof v);
    }
    alignas(std::max_align_t) std::array<std::byte, BlockSize * Count> storage_{};
    std::uint16_t head_ = 0;
    std::size_t used_ = 0, highWater_ = 0, failures_ = 0;
};

int main() {
    Pool<32, 4> pool;
    void* a = pool.allocate();
    void* b = pool.allocate();
    void* c = pool.allocate();
    std::cout << "blocks " << pool.indexOf(a) << ' ' << pool.indexOf(b) << ' ' << pool.indexOf(c) << '\n';
    pool.release(b);
    void* d = pool.allocate();                         // LIFO: reuses the block just freed
    std::cout << "reused block " << pool.indexOf(d) << '\n';
    pool.allocate();
    std::cout << "fifth: " << (pool.allocate() ? "ok" : "null") << '\n';
    std::cout << "used " << pool.used() << ", high water " << pool.highWater() << ", failures " << pool.failures() << '\n';
    int local = 0;
    std::cout << "release foreign pointer: " << (pool.release(&local) ? "accepted" : "rejected") << '\n';
    (void)a; (void)c;
}
```

```output
blocks 0 1 2
reused block 1
fifth: null
used 4, high water 4, failures 1
release foreign pointer: rejected
```

The free list is **LIFO**: the most recently freed block is reused first, which is good for caches. The
link is read and written with `std::memcpy` because the block's bytes are raw storage, not a `uint16_t`
object.

> **Note:** `release` converts the pointers to `std::uintptr_t` before comparing them. Subtracting or
> ordering two pointers that do not point into the same array is undefined behaviour in C++, and a
> validity check exists precisely for pointers that might not.

## Statistics and debugging

A pool you cannot observe is a pool you cannot size. Keep, per pool:

- **used** and **high-water mark** (maximum ever used): size the pool from the high-water mark measured
  under worst-case load, plus a margin;
- **failures**: should stay at zero; alert on the first one;
- in debug builds, a per-block **allocated bit** to catch **double frees** (freeing a block that is already
  free corrupts the free list: the block appears twice and is handed out to two owners) and frees of
  pointers that are not block-aligned or not from this pool;
- optionally a **fill pattern** written on free (e.g. `0xDD`) so use-after-free shows up as garbage instead
  of plausible old data.

## ISR safety

Allocating from an ISR (a receive ISR grabbing a buffer, say) is one of the few places dynamic memory in
an ISR is acceptable, because a pool is O(1). The push and pop must then be atomic with respect to every
context using the pool: wrap them in a short critical section. A lock-free free list with compare-and-swap is
possible but suffers from the **ABA problem** (the head is popped and pushed back between your load and
your CAS); a critical section of a few instructions is simpler and fast enough on a single core.

:::quiz
A pool has 8 blocks. Its high-water mark after a week-long stress test is 8 and its failure count is 3.
What should you conclude?

- [ ] The pool is sized correctly: it was fully used
- [x] The pool was too small under that load; allocations failed
- [ ] The failures are double frees
- [ ] Nothing: high-water marks are only estimates

Reaching the capacity *and* recording failures means demand exceeded supply. Size it from the observed
demand plus margin, or reduce the demand.
:::

:::exercise Pool with diagnostics {medium}
Implement a fixed-block pool with an O(1) LIFO free list and full diagnostics.

**Input:** the first line is `pool N`: `N` blocks, numbered `0 .. N-1`. The initial free list is `0, 1, ..., N-1`
(block 0 is handed out first). Commands:

- `alloc NAME`: pop the free list; print `NAME -> block I`, or `NAME -> NULL` if empty (a failure).
- `free NAME`: if `NAME` currently owns a block, push that block on the **front** of the free list and print
  `free NAME (block I)`. If `NAME` owned a block that it already freed, print `NAME: double free`. If
  `NAME` never got a block, print `NAME: invalid pointer`.
- `stats`: print `used U free F high-water H failures X`.

A name can be reused: a successful `alloc NAME` makes it the owner of a new block again.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    int n;
    std::cin >> w >> n;
    std::string cmd, name;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::string w;
    int n;
    std::cin >> w >> n;
    const int none = -1;
    std::vector<int> next(n);
    for (int i = 0; i < n; ++i) next[i] = i + 1 < n ? i + 1 : none;
    int head = n > 0 ? 0 : none;
    int used = 0, highWater = 0, failures = 0;
    struct Owner { int block; bool live; };
    std::map<std::string, Owner> owners;
    std::string cmd, name;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::cin >> name;
            if (head == none) {
                std::cout << name << " -> NULL\n";
                ++failures;
                continue;
            }
            int b = head;
            head = next[b];
            ++used;
            if (used > highWater) highWater = used;
            owners[name] = {b, true};
            std::cout << name << " -> block " << b << '\n';
        } else if (cmd == "free") {
            std::cin >> name;
            auto it = owners.find(name);
            if (it == owners.end()) {
                std::cout << name << ": invalid pointer\n";
            } else if (!it->second.live) {
                std::cout << name << ": double free\n";
            } else {
                int b = it->second.block;
                next[b] = head;
                head = b;
                --used;
                it->second.live = false;
                std::cout << "free " << name << " (block " << b << ")\n";
            }
        } else if (cmd == "stats") {
            std::cout << "used " << used << " free " << n - used << " high-water " << highWater << " failures " << failures << '\n';
        }
    }
}
```

```hint
Use an array `next[i]` as the free list links (in a real pool they live inside the free blocks) and a
`head` index. Allocation pops `head`; free sets `next[b] = head; head = b;`.
```

```hint
Remember per name whether its block is still live, so a second free can be reported as a double free
instead of corrupting the list.
```

```stdin
pool 3
alloc a
alloc b
free a
alloc c
alloc d
alloc e
stats
free b
free b
free zz
alloc f
stats
```

```expected
a -> block 0
b -> block 1
free a (block 0)
c -> block 0
d -> block 2
e -> NULL
used 3 free 0 high-water 3 failures 1
free b (block 1)
b: double free
zz: invalid pointer
f -> block 1
used 3 free 0 high-water 3 failures 1
```

```stdin
pool 4
alloc x
alloc y
alloc z
free y
free x
alloc p
alloc q
alloc r
alloc x
stats
free x
free x
alloc s
stats
```

```expected hidden
x -> block 0
y -> block 1
z -> block 2
free y (block 1)
free x (block 0)
p -> block 0
q -> block 1
r -> block 3
x -> NULL
used 4 free 0 high-water 4 failures 1
x: double free
x: double free
s -> NULL
used 4 free 0 high-water 4 failures 2
```
:::

:::exercise Size-class pools {medium}
Serve variable-size requests from several fixed-block pools (size classes) and measure internal
fragmentation.

**Input:** lines `class SIZE COUNT` (in increasing `SIZE` order) define the pools. Then commands:

- `alloc NAME BYTES`: use the smallest class whose `SIZE >= BYTES`. If that class has no free block, try the
  next larger classes in order. Within a class, take the **lowest-numbered** free block. Print
  `NAME: SIZE#I`, adding ` (fallback)` if a larger class than the best fit was used. If `BYTES` is larger
  than every class print `NAME: too large`; if every suitable class is full print `NAME: out of memory`.
- `free NAME`: return the block (names are always valid here). Print nothing.
- `report`: for each class `SIZE: used U/COUNT peak P`, then `requested R allocated A waste W` for the blocks
  currently in use (`R` = sum of requested bytes, `A` = sum of their class sizes, `W = A - R`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "class") {
            long size, count;
            std::cin >> size >> count;
        }
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct SizeClass {
    long size;
    std::vector<bool> used;
    long inUse = 0, peak = 0;
};
struct Allocation {
    std::size_t cls;
    long block, bytes;
};

int main() {
    std::vector<SizeClass> classes;
    std::map<std::string, Allocation> live;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "class") {
            long size, count;
            std::cin >> size >> count;
            classes.push_back({size, std::vector<bool>(count, false)});
        } else if (cmd == "alloc") {
            std::string name;
            long bytes;
            std::cin >> name >> bytes;
            std::size_t best = 0;
            while (best < classes.size() && classes[best].size < bytes) ++best;
            if (best == classes.size()) {
                std::cout << name << ": too large\n";
                continue;
            }
            bool done = false;
            for (std::size_t c = best; c < classes.size() && !done; ++c) {
                SizeClass& sc = classes[c];
                for (std::size_t i = 0; i < sc.used.size(); ++i) {
                    if (sc.used[i]) continue;
                    sc.used[i] = true;
                    if (++sc.inUse > sc.peak) sc.peak = sc.inUse;
                    live[name] = {c, static_cast<long>(i), bytes};
                    std::cout << name << ": " << sc.size << '#' << i << (c != best ? " (fallback)" : "") << '\n';
                    done = true;
                    break;
                }
            }
            if (!done) std::cout << name << ": out of memory\n";
        } else if (cmd == "free") {
            std::string name;
            std::cin >> name;
            auto it = live.find(name);
            if (it == live.end()) continue;
            SizeClass& sc = classes[it->second.cls];
            sc.used[it->second.block] = false;
            --sc.inUse;
            live.erase(it);
        } else if (cmd == "report") {
            for (const SizeClass& sc : classes)
                std::cout << sc.size << ": used " << sc.inUse << '/' << sc.used.size() << " peak " << sc.peak << '\n';
            long requested = 0, allocated = 0;
            for (const auto& [name, a] : live) {
                requested += a.bytes;
                allocated += classes[a.cls].size;
            }
            std::cout << "requested " << requested << " allocated " << allocated << " waste " << allocated - requested << '\n';
        }
    }
}
```

```hint
Find the best-fit class index first, then loop from it upwards. "Fallback" means the class you finally used
is not the best-fit one.
```

```stdin
class 16 2
class 64 2
class 256 1
alloc a 10
alloc b 16
alloc c 12
alloc d 60
alloc e 200
alloc f 1
alloc g 300
report
free b
alloc h 3
report
```

```expected
a: 16#0
b: 16#1
c: 64#0 (fallback)
d: 64#1
e: 256#0
f: out of memory
g: too large
16: used 2/2 peak 2
64: used 2/2 peak 2
256: used 1/1 peak 1
requested 298 allocated 416 waste 118
h: 16#1
16: used 2/2 peak 2
64: used 2/2 peak 2
256: used 1/1 peak 1
requested 285 allocated 416 waste 131
```

```stdin
class 32 3
alloc a 32
alloc b 33
alloc c 1
free a
alloc d 5
alloc e 5
alloc f 5
report
```

```expected hidden
a: 32#0
b: too large
c: 32#1
d: 32#0
e: 32#2
f: out of memory
32: used 3/3 peak 3
requested 11 allocated 96 waste 85
```
:::
