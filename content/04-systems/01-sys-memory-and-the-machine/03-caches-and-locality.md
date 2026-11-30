---
title: The Cost of Memory: Caches and Locality
summary: Why memory access time varies by a factor of a hundred, how caches are organized into lines and sets, spatial and temporal locality, loop order, AoS versus SoA, and how to reason about cache misses without a stopwatch.
---

## Memory is far away

A modern CPU core can execute several instructions per nanosecond, but fetching a value from main memory
(DRAM) takes around **100 nanoseconds**. If every load went to DRAM, the CPU would spend almost all its
time waiting. The fix is a hierarchy of **caches**: small, fast memories close to the core that keep
copies of recently used data.

| Level | Typical size (per core) | Latency (approximate) |
| --- | --- | --- |
| registers | a few hundred bytes | 0 cycles |
| L1 data cache | 32 to 48 KiB | ~4 cycles (~1 ns) |
| L2 cache | 512 KiB to 2 MiB | ~12 cycles (~4 ns) |
| L3 cache (shared by cores) | 8 to 64 MiB total | ~40 cycles (~15 ns) |
| DRAM | gigabytes | ~200+ cycles (~80 to 100 ns) |

These numbers vary by CPU, but the *ratios* are what matter: an L1 hit is about **100 times** cheaper
than a trip to DRAM. For data-heavy code, how you touch memory often matters more than how many
instructions you execute.

## Cache lines

Caches don't store individual bytes. They move memory in fixed-size blocks called **cache lines**:
**64 bytes** on x86-64 (and most ARM cores). When you read one `int`, the hardware fetches the whole
64-byte line containing it; the next 15 `int`s are then already in L1.

C++17 exposes the line size as a compile-time hint in `<new>`:

```cpp run
#include <iostream>
#include <new>

int main() {
    // GCC on x86-64: both are 64
    std::cout << std::hardware_destructive_interference_size << '\n';   // keep apart: avoid false sharing
    std::cout << std::hardware_constructive_interference_size << '\n';  // keep together: share a line
}
```

```output
64
64
```

Which line holds an address? Exactly like pages, it's a split of the address bits: with 64-byte lines,
`addr / 64` (or `addr >> 6`) is the **line number** and `addr % 64` the offset within the line. An
8-byte value at address 60 covers bytes 60 to 67, so it **straddles** lines 0 and 1, and touching it
costs two lines. Alignment rules exist partly to prevent that.

## How a cache finds a line: sets and ways

A cache with room for `N` lines can't search all of them on every access, so it restricts where each
line may live. The line number is split again:

```text
 address:  ┌───────────── tag ─────────────┬──── set index ────┬── offset ──┐
           │ which line is this?           │ which set to look │ byte in    │
           │ (stored and compared)         │ in                │ the line   │
           └───────────────────────────────┴───────────────────┴────────────┘
 line number = address / line_size          set = line number % number_of_sets
                                            tag = line number / number_of_sets
```

- **Direct-mapped:** each set holds one line (1 way). Simple, but two hot lines that map to the same set
  keep evicting each other.
- **W-way set-associative:** each set holds `W` lines; a new line evicts one of them, usually the least
  recently used (LRU). Real L1 caches are 8- to 12-way.
- **Fully associative:** one set; any line can go anywhere (TLBs are often close to this).

A 32 KiB, 8-way cache with 64-byte lines has `32768 / 64 = 512` lines in `512 / 8 = 64` sets.

Misses come in three kinds (the "three Cs"):

| Miss | Cause | Cure |
| --- | --- | --- |
| **Compulsory** | first touch of a line | prefetching, touching less data |
| **Capacity** | working set bigger than the cache | smaller data, blocking/tiling |
| **Conflict** | too many hot lines map to the same set | different strides, padding, more ways |

## Locality

Caches only help if programs reuse what's cached. Two patterns make that happen:

- **Spatial locality:** after touching an address, touch its neighbors. Sequential scans over arrays use
  every byte of every line fetched, and the hardware **prefetcher** notices the pattern and fetches lines
  before you ask.
- **Temporal locality:** touch the same data again soon, while it's still cached.

The classic illustration is a 2D array. C++ arrays are **row-major**: `a[i][j]` and `a[i][j + 1]` are
neighbors in memory, while `a[i + 1][j]` is a whole row away.

```cpp
constexpr int N = 4096;
static float a[N][N];

float sum_rows() {                  // inner loop walks along a row: sequential, every line fully used
    float s = 0;
    for (int i = 0; i < N; ++i)
        for (int j = 0; j < N; ++j) s += a[i][j];
    return s;
}

float sum_cols() {                  // inner loop jumps N * 4 bytes each step: a new line every access
    float s = 0;
    for (int j = 0; j < N; ++j)
        for (int i = 0; i < N; ++i) s += a[i][j];
    return s;
}
```

Same instructions, same result, but on a typical machine (sample timing, yours will differ):

```text
sum_rows:  14 ms
sum_cols: 210 ms
```

We can't print timings in a verified example, but we *can* count misses. This program simulates a tiny
direct-mapped cache and replays both traversal orders through it:

```cpp run
#include <cstdint>
#include <iostream>
#include <vector>

// A direct-mapped cache: `lines` slots, each remembering which memory line it holds.
class DirectMappedCache {
public:
    DirectMappedCache(std::size_t lines, std::size_t line_size)
        : line_size_(line_size), slots_(lines, UINT64_MAX) {}

    bool access(std::uint64_t addr) {          // returns true on a hit
        std::uint64_t line = addr / line_size_;
        std::uint64_t& slot = slots_[line % slots_.size()];
        if (slot == line) return true;
        slot = line;                           // miss: load the line, evicting whatever was there
        return false;
    }

private:
    std::size_t line_size_;
    std::vector<std::uint64_t> slots_;
};

int main() {
    constexpr int N = 64;                      // a 64 x 64 matrix of 4-byte floats = 16 KiB
    auto address = [](int i, int j) { return std::uint64_t(i * N + j) * 4; };

    for (bool by_rows : {true, false}) {
        DirectMappedCache cache(64, 64);       // 64 lines of 64 bytes = a 4 KiB cache
        int misses = 0;
        for (int outer = 0; outer < N; ++outer)
            for (int inner = 0; inner < N; ++inner)
                if (!cache.access(by_rows ? address(outer, inner) : address(inner, outer))) ++misses;
        std::cout << (by_rows ? "row order:    " : "column order: ") << misses << " misses out of "
                  << N * N << " accesses\n";
    }
}
```

```output
row order:    256 misses out of 4096 accesses
column order: 4096 misses out of 4096 accesses
```

Row order misses once per line (every 16th float); column order misses on *every* access, because each
column step lands on a new line, and by the time the next column wants that line again it has been
evicted.

## Data layout: AoS vs SoA

How you arrange fields decides how much of each fetched line is useful:

```cpp
struct Particle {               // Array of Structures (AoS): 32 bytes each
    float x, y, z;
    float vx, vy, vz;
    int id;
    bool alive;
};
std::vector<Particle> particles;

// Summing only x touches all 32 bytes of each particle to use 4: 1/8 of every line is useful.

struct Particles {              // Structure of Arrays (SoA)
    std::vector<float> x, y, z, vx, vy, vz;
    std::vector<int> id;
    std::vector<bool> alive;
};
// Summing x now streams through one dense array: every byte of every line is useful,
// and the compiler can vectorize the loop with SIMD instructions.
```

AoS is natural when you usually use all fields of one object together; SoA wins when hot loops touch one
or two fields of many objects. Game engines, databases (column stores) and scientific codes lean on SoA
for exactly this reason.

## Pointer chasing

A `std::vector<int>` is one contiguous block; a `std::list<int>` or a tree spreads its nodes across the
heap. Walking a list means each step loads a pointer, and the next address isn't known until that load
finishes: the prefetcher can't help and every node may be a cache miss. That's why `std::vector` usually
beats `std::list` even for insert-in-the-middle workloads where the list "should" win by big-O, and why
`std::unordered_map` (one node per element) is slower than open-addressing hash tables.

## Writes and multiple cores

Caches are **write-back**: a write modifies the cached line and marks it **dirty**; the line is written
to memory only when it is evicted. With several cores, a **coherence protocol** (MESI and variants)
keeps each line's copies consistent: before a core writes, every other core's copy of that line is
invalidated. If two threads write *different* variables that happen to share one line, the line bounces
between cores on every write: **false sharing**. Padding hot per-thread data to
`std::hardware_destructive_interference_size` with `alignas` avoids it. The concurrency modules of this
track cover this in depth.

## Common mistakes

- **Optimizing instruction counts while ignoring memory.** A cache miss costs as much as hundreds of
  arithmetic operations.
- **Column-order loops over row-major data**, or strides of a large power of two (which also cause
  conflict misses, since every access maps to the same few sets).
- **Linked structures for hot data** where a contiguous array would do.
- **Measuring without warming up**, or with data that fits in cache when production data doesn't.

:::quiz
`int grid[1000][1000];` Which loop sums it fastest?

- [x] `for (i...) for (j...) s += grid[i][j];`
- [ ] `for (j...) for (i...) s += grid[i][j];`
- [ ] Both are the same speed because they do the same additions

C++ arrays are row-major, so with `j` in the inner loop consecutive iterations touch consecutive
addresses and use every byte of each cache line. The other order jumps 4000 bytes per step.
:::

:::quiz
A 32 KiB direct-mapped cache with 64-byte lines. Addresses `A` and `A + 32768` are accessed alternately,
forever. What happens?

- [ ] Both stay cached after the first two accesses
- [x] Every access misses
- [ ] Every other access misses

The cache has 512 lines, so lines whose numbers differ by 512 map to the same slot. `A + 32768` is exactly
512 lines later: the two addresses keep evicting each other (conflict misses). A 2-way cache would hold both.
:::

:::exercise Cache lines touched {easy}
Memory is moved in cache lines. For each access, work out which lines it touches.

**Input:** the line size `L` (a power of two), then pairs `ADDR SIZE` (decimal, `SIZE >= 1`) until the
input ends.
**Output:** one line per access: `lines F-T (N)`, where `F` and `T` are the first and last line numbers
touched (line number = address / L) and `N` is how many lines that is.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t line_size;
    std::cin >> line_size;
    std::uint64_t addr, size;
    while (std::cin >> addr >> size) {
        std::cout << "lines " << addr / line_size << '-' << addr / line_size << " (1)\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t line_size;
    std::cin >> line_size;
    std::uint64_t addr, size;
    while (std::cin >> addr >> size) {
        std::uint64_t first = addr / line_size;
        std::uint64_t last = (addr + size - 1) / line_size;   // the last byte touched is addr + size - 1
        std::cout << "lines " << first << '-' << last << " (" << last - first + 1 << ")\n";
    }
}
```

```hint
The access covers bytes `addr` through `addr + size - 1` inclusive. Using `addr + size` for the end is an
off-by-one that counts an extra line when the access ends exactly at a boundary.
```

```stdin
64
0 4
60 8
64 64
100 200
```

```expected
lines 0-0 (1)
lines 0-1 (2)
lines 1-1 (1)
lines 1-4 (4)
```

```stdin
64
63 1
63 2
128 64
0 1
```

```expected hidden
lines 0-0 (1)
lines 0-1 (2)
lines 2-2 (1)
lines 0-0 (1)
```

```stdin
16
15 17
32 16
```

```expected hidden
lines 0-1 (2)
lines 2-2 (1)
```
:::

:::exercise Direct-mapped cache simulator {medium}
Simulate a direct-mapped cache. It has `C / L` slots; an address's line number is `addr / L`, its slot is
`line % slots`, and the slot remembers which line it currently holds. An access hits if its slot holds its
line; otherwise it misses and the line replaces whatever was in the slot. The cache starts empty.

**Input:** the cache size `C` and the line size `L` (powers of two, `L <= C`), then addresses in
hexadecimal (no `0x` prefix) until the input ends.
**Output:** one line per access, `hit` or `miss`, then a final line `hits=H misses=M`.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t cache_size, line_size;
    std::cin >> cache_size >> line_size;
    std::uint64_t addr;
    while (std::cin >> std::hex >> addr) {
        std::cout << "miss\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <optional>
#include <vector>

int main() {
    std::uint64_t cache_size, line_size;
    std::cin >> cache_size >> line_size;
    std::vector<std::optional<std::uint64_t>> slots(cache_size / line_size);   // empty at start

    int hits = 0, misses = 0;
    std::uint64_t addr;
    while (std::cin >> std::hex >> addr) {
        std::uint64_t line = addr / line_size;
        auto& slot = slots[line % slots.size()];
        if (slot == line) {
            ++hits;
            std::cout << "hit\n";
        } else {
            ++misses;
            slot = line;
            std::cout << "miss\n";
        }
    }
    std::cout << std::dec << "hits=" << hits << " misses=" << misses << '\n';
}
```

```hint
Keep a `std::vector` with one entry per slot. `std::optional<std::uint64_t>` (or a sentinel value)
represents "empty" so that line 0 doesn't accidentally hit in a fresh cache.
```

```hint
After reading hex input, `std::cin` stays in hex mode, and so does `std::cout` if you used `std::hex` on
it. Print the final counts with `std::dec`.
```

```stdin
256 64
0
4
40
100
0
400
0
```

```expected
miss
hit
miss
miss
miss
miss
miss
hits=1 misses=6
```

```stdin
64 16
0
40
0
40
10
```

```expected hidden
miss
miss
miss
miss
miss
hits=0 misses=5
```

```stdin
1024 1024
0
3ff
400
0
```

```expected hidden
miss
hit
miss
miss
hits=1 misses=3
```
:::

:::exercise Set-associative cache with write-back {hard}
Simulate a realistic cache: `S` sets, `W` ways per set, `L`-byte lines, **LRU** replacement within each
set and **write-back** with dirty bits.

- line number = `addr / L`, set = `line % S`.
- A **read** (`R`) or **write** (`W`) that finds its line in the set is a hit. Either way, the line becomes
  the most recently used in its set; a write also marks it dirty.
- On a miss, if the set already holds `W` lines, the least recently used one is evicted. If it was dirty,
  it is written back to memory first. Then the new line is loaded (a write miss loads the line and marks it
  dirty: *write-allocate*).

**Input:** `S W L` (all powers of two), then commands `R ADDR` or `W ADDR` (ADDR in hex, no prefix) until
the input ends.
**Output:** one line per access:
- `hit`
- `miss`
- `miss evict 0xBASE` when a clean line was evicted
- `miss evict 0xBASE writeback` when a dirty line was evicted

where `BASE` is the evicted line's first byte address (`line * L`) in lowercase hex. Finish with
`hits=H misses=M writebacks=B`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::uint64_t sets, ways, line_size;
    std::cin >> sets >> ways >> line_size;
    std::string op;
    std::uint64_t addr;
    while (std::cin >> op >> std::hex >> addr) {
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <list>
#include <string>
#include <vector>

struct Line {
    std::uint64_t number;
    bool dirty;
};

int main() {
    std::uint64_t sets, ways, line_size;
    std::cin >> sets >> ways >> line_size;
    std::vector<std::list<Line>> cache(sets);   // each set: most recently used at the front

    int hits = 0, misses = 0, writebacks = 0;
    std::string op;
    std::uint64_t addr;
    while (std::cin >> op >> std::hex >> addr) {
        const bool write = op == "W";
        const std::uint64_t number = addr / line_size;
        std::list<Line>& set = cache[number % sets];

        auto it = set.begin();
        while (it != set.end() && it->number != number) ++it;
        if (it != set.end()) {
            ++hits;
            it->dirty = it->dirty || write;
            set.splice(set.begin(), set, it);
            std::cout << "hit\n";
            continue;
        }
        ++misses;
        std::cout << "miss";
        if (set.size() == ways) {
            const Line& victim = set.back();
            std::cout << " evict 0x" << std::hex << victim.number * line_size;
            if (victim.dirty) {
                ++writebacks;
                std::cout << " writeback";
            }
            set.pop_back();
        }
        std::cout << '\n';
        set.push_front(Line{number, write});
    }
    std::cout << std::dec << "hits=" << hits << " misses=" << misses << " writebacks=" << writebacks << '\n';
}
```

```hint
Give each set its own recency list, most recently used first. A hit moves the line to the front; the
victim is at the back.
```

```hint
A write hit sets the dirty bit, a read hit must **not** clear it. The dirty bit only goes away when the
line is evicted.
```

```hint
Print the victim's **base address** `line * L`, not the address that caused the miss.
```

```stdin
2 2 16
R 0
R 10
W 4
R 20
R 0
R 40
W 14
R 20
R 10
```

```expected
miss
miss
hit
miss
hit
miss evict 0x20
hit
miss evict 0x0 writeback
hit
hits=4 misses=5 writebacks=1
```

```stdin
1 1 64
W 0
R 3f
R 40
W 80
W c0
```

```expected hidden
miss
hit
miss evict 0x0 writeback
miss evict 0x40
miss evict 0x80 writeback
hits=1 misses=4 writebacks=2
```

```stdin
4 2 32
R 0
W 80
R 100
R 0
W 100
R 180
R 80
R 0
R 200
```

```expected hidden
miss
miss
miss evict 0x0
miss evict 0x80 writeback
hit
miss evict 0x0
miss evict 0x100 writeback
miss evict 0x180
miss evict 0x80
hits=1 misses=8 writebacks=2
```
:::
