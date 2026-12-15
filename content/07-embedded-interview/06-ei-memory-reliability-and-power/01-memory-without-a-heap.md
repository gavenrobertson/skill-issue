---
title: Memory Without a Heap
summary: Why embedded code avoids malloc after initialization, static allocation, fixed-block pools, arena and bump allocators, placement new and std::pmr, sizing stacks and detecting overflow with canaries, watermarks and MPU guards, flash versus RAM, linker sections and memory budgets.
---

"Do you use dynamic memory in your firmware?" is a trick question with a right answer: **"Not after
initialization, and here's why and what I use instead."** Interviewers then check that you know the
alternatives (static allocation, pools, arenas), can size a stack, and know where your variables end up in
flash and RAM.

## Why no malloc after init

The usual rule in safety-related and long-running firmware (MISRA, AUTOSAR and most company coding standards
say some version of it) is: **allocate everything at startup, or statically, and never free.** The reasons,
in the order interviewers like:

1. **Fragmentation.** A general-purpose heap that allocates and frees blocks of different sizes ends up with
   free memory split into holes. After days of uptime an allocation can fail even though the total free
   memory is more than enough. There's no garbage collector or compaction to fix it.
2. **Non-deterministic timing.** `malloc` may walk free lists; its worst-case time is hard to bound, which is
   unacceptable in a real-time path.
3. **Failure you can't handle.** What does a motor controller do when `malloc` returns null at runtime?
   Memory exhaustion found by static analysis at build time beats one found in the field.
4. **Thread and ISR safety.** The standard heap needs locking, and you can't call it from an ISR.

"Never use the heap" is the over-simplified answer. Allocating once during init (building tables, creating
RTOS objects) is fine and common: it behaves like static allocation with a runtime-chosen size. FreeRTOS
lets you choose: `heap_1` only allocates and never frees, `heap_4` coalesces free blocks, and
`configSUPPORT_STATIC_ALLOCATION` with the `...Static()` create functions removes the heap entirely.

:::quiz
Why do embedded coding standards forbid `malloc`/`free` after initialization? (Select all that apply.)

- [x] Fragmentation can make an allocation fail after long uptime even with enough total free memory
- [x] The worst-case execution time of allocation is hard to bound
- [x] An allocation failure at runtime is hard to recover from safely
- [ ] `malloc` doesn't exist on microcontrollers

Newlib and other C libraries provide `malloc` on MCUs; the problem is the behaviour over time, not
availability. Allocating once at startup avoids all three issues.
:::

:::quiz
A 1024-byte heap holds four 256-byte blocks. Blocks 1 and 3 are freed (512 bytes free in total). A request for
512 bytes arrives. What happens with a typical first-fit heap?

- [ ] It succeeds; 512 bytes are free
- [x] It fails: the free memory is two separate 256-byte holes, not one contiguous 512-byte block
- [ ] The heap compacts blocks 2 and 4 together
- [ ] It succeeds only if blocks 1 and 3 were freed in that order

That's **external fragmentation**. C/C++ heaps can't move live blocks, because pointers to them exist, so
holes between live blocks can only merge with neighbouring free blocks.
:::

## The alternatives

**Static allocation.** Globals, `static` members and function-local statics, sized at compile time:
`std::array<Sample, 64>`, a fixed-capacity queue, RTOS objects created with static buffers. The linker
tells you at build time whether it fits.

**Fixed-block pools.** N blocks of one size, with a free list threaded through the free blocks themselves.
`alloc` pops the head, `free` pushes it back: O(1), deterministic, and **no external fragmentation**, because
any free block satisfies any request. The cost is **internal fragmentation** (a 40-byte message in a 64-byte
block wastes 24 bytes), so systems use a few pools of different block sizes. Pools are how RTOSes and network
stacks manage message buffers.

**Arena (bump / monotonic) allocators.** A pointer moves forward through a buffer; each allocation rounds up
for alignment and bumps the pointer. There's no per-object `free`, only "reset everything": perfect for
per-frame, per-request or init-time allocations. Also O(1).

**Placement new** constructs an object in storage you provide, which is how you get a C++ object with a
constructor into static memory without a heap, and with control over *when* it's constructed:

```cpp run
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <new>

struct UartDriver {
    std::uint32_t baud;
    explicit UartDriver(std::uint32_t b) : baud(b) { std::cout << "UartDriver(" << b << ")\n"; }
};

// Storage reserved at link time (in .bss), constructed when we choose.
alignas(UartDriver) static std::byte uartStorage[sizeof(UartDriver)];

int main() {
    UartDriver* uart = new (uartStorage) UartDriver(115200);   // placement new: no heap
    std::cout << "baud " << uart->baud << ", aligned: "
              << (reinterpret_cast<std::uintptr_t>(uart) % alignof(UartDriver) == 0) << '\n';
    uart->~UartDriver();   // only if it ever needs to be torn down
}
```

```output
UartDriver(115200)
baud 115200, aligned: 1
```

The `alignas` matters: a raw `std::byte` array is only byte-aligned, and constructing a `uint32_t`-containing
object at a misaligned address is undefined behaviour (and a fault on cores that don't support unaligned
access).

:::quiz
What's wrong with this?

```cpp
struct Motor { double rpm; std::uint32_t id; };
static std::uint8_t motorBuf[sizeof(Motor)];
Motor* m = new (motorBuf) Motor{0.0, 1};
```

- [ ] Placement new can't be used with static storage
- [ ] `sizeof(Motor)` is too small
- [x] `motorBuf` is only guaranteed 1-byte alignment, but `Motor` needs 8-byte alignment for its `double`
- [ ] The object can never be destroyed

Add `alignas(Motor)` to the buffer (or use a `union`, or `std::aligned_storage`'s modern replacement:
`alignas(T) std::byte buf[sizeof(T)]`). A misaligned `double` access is undefined behaviour and can fault.
:::

**`std::pmr`** (C++17) lets standard containers use your memory: a `monotonic_buffer_resource` over a static
buffer is an arena, and giving it `null_memory_resource()` as upstream forbids any heap fallback:

```cpp run
#include <array>
#include <cstddef>
#include <iostream>
#include <memory_resource>
#include <new>
#include <vector>

int main() {
    alignas(std::max_align_t) static std::array<std::byte, 256> storage;
    // All allocations come from `storage`; when it runs out, the upstream
    // null_memory_resource throws instead of silently falling back to the heap.
    std::pmr::monotonic_buffer_resource arena(storage.data(), storage.size(), std::pmr::null_memory_resource());
    std::pmr::vector<int> samples(&arena);
    samples.reserve(16);                       // 64 bytes from the arena
    for (int i = 0; i < 16; ++i) samples.push_back(i * i);
    std::cout << "last sample: " << samples.back() << '\n';
    try {
        std::pmr::vector<int> big(&arena);
        big.reserve(100);                      // 400 bytes: doesn't fit in what's left
    } catch (const std::bad_alloc&) {
        std::cout << "arena exhausted, no heap fallback\n";
    }
}
```

```output
last sample: 225
arena exhausted, no heap fallback
```

(Embedded builds often disable exceptions; then you'd use a resource that reports failure another way. The
point for interviews: you know how to give containers a fixed memory budget.)

:::quiz
A pool has 32 blocks of 64 bytes. It stores 40-byte messages. How many bytes are lost to internal
fragmentation when the pool is full?

- [ ] 0
- [ ] 24
- [x] 768
- [ ] 1280

Each block wastes 64 - 40 = 24 bytes; 32 * 24 = 768. That's the trade-off pools make for determinism and
zero external fragmentation.
:::

:::quiz
A bump arena starts at offset 0. It allocates 3 bytes (alignment 1), then 8 bytes (alignment 8), then 2 bytes
(alignment 2). At which offsets do the three blocks start?

- [ ] 0, 3, 11
- [x] 0, 8, 16
- [ ] 0, 4, 12
- [ ] 0, 8, 12

After the first block the offset is 3; rounding up to 8 gives 8; that block ends at 16, which is already
2-aligned. Rounding: `(offset + align - 1) & ~(align - 1)` for power-of-two alignments.
:::

:::quiz
What does `std::vector<int> v; v.push_back(1);` do that a no-heap firmware rule forbids?

- [ ] Nothing, `std::vector` lives on the stack
- [x] It allocates its buffer with `operator new`, from the heap, and reallocates as it grows
- [ ] It throws on every call
- [ ] It requires RTTI

The `vector` object is small, but its elements live on the heap. Alternatives: `std::array`, a
fixed-capacity vector (ETL's `etl::vector`, or your own), or a `std::pmr::vector` over a static buffer.
:::

## Stacks: sizing and overflow

Each RTOS task has its own stack, and a **stack overflow** silently corrupts whatever lies next to it (often
another task's stack or TCB), producing bugs far from the cause. Interviewers want a **method**:

1. **Static analysis.** GCC's `-fstack-usage` writes each function's frame size to `.su` files; combine with
   the call graph (`-fcallgraph-info` in newer GCC, or a tool) to get the worst path. It breaks on recursion
   and function pointers, which is one reason coding standards ban recursion.
2. **Measurement: watermarking.** Fill the stack with a known pattern at creation (FreeRTOS uses `0xA5`), run
   worst-case scenarios, and see how much was never overwritten. FreeRTOS's
   `uxTaskGetStackHighWaterMark()` returns that minimum free space (in words on most ports).
3. **Add margin** (commonly 20-50%) for paths you didn't exercise, and for exception frames: on Cortex-M an
   interrupt stacks 8 words (or 26 with FPU state) on the task's stack before switching to the main stack.
4. **Runtime detection.** A **canary** (a magic word at the end of the stack, checked at each context switch;
   FreeRTOS `configCHECK_FOR_STACK_OVERFLOW` methods 1 and 2 calling `vApplicationStackOverflowHook`) catches
   most overflows **after** they happen, and misses a large frame that jumps over the canary. An **MPU guard
   region** (a small no-access region below each stack) or the ARMv8-M **stack limit registers**
   (`PSPLIM`/`MSPLIM`) catch it **at the faulting instruction**, before the corruption.

:::quiz
FreeRTOS reports a task's stack high-water mark as 12 (words, on a 32-bit port), for a task created with 256
words. What does that mean?

- [ ] The task currently uses 12 words
- [x] At its worst so far, the task had only 12 words (48 bytes) left: it's close to overflowing
- [ ] The task has used 12% of its stack
- [ ] 12 overflows have been detected

The high-water mark is the minimum free stack observed since the task started. 12 words left out of 256 is
far too tight; an untested path or an interrupt frame could overflow it.
:::

:::quiz
Why can a stack canary miss an overflow?

- [ ] Canaries only work on the main stack
- [x] A function with a large local array can move the stack pointer past the canary and write beyond it without touching the canary word itself, and the check only runs at certain points (like context switches)
- [ ] The compiler removes canaries at `-O2`
- [ ] Canaries detect underflow, not overflow

Canaries are cheap and catch most overflows, but late and not always. An MPU guard region or stack limit
register traps the first access out of bounds.
:::

:::quiz
A task's deepest call path is `main` (48-byte frame) to `parse` (120) to `crc` (16). Interrupts push a
32-byte frame onto the task stack, and the context switch saves another 32 bytes. What's the minimum stack
before adding any margin?

- [ ] 184 bytes
- [ ] 216 bytes
- [x] 248 bytes
- [ ] 512 bytes

48 + 120 + 16 = 184 for the calls, plus 32 for an exception frame and 32 for the saved context: 248. Then add
a safety margin and verify with a watermark under worst-case tests.
:::

## Flash, RAM and linker sections

Where do variables live? The linker script maps the program's sections onto the chip's memories:

| Section | Contents | Flash | RAM |
|---|---|---|---|
| `.text` | Code | yes | no (unless copied to RAM for speed) |
| `.rodata` | `const` data, string literals, lookup tables | yes | no |
| `.data` | Initialized globals/statics with non-zero values | yes (initial values) | yes (the variables) |
| `.bss` | Zero-initialized or uninitialized globals/statics | no | yes |
| stack, heap | Runtime | no | yes |

At reset, the startup code copies `.data`'s initial image from flash into RAM and zeroes `.bss`, then calls
C++ static constructors, then `main`. Consequences interviewers ask about:

- `const int table[256] = {...}` costs only flash. Drop the `const` and it costs flash (initial values) **and**
  RAM. On a RAM-starved part that's a real optimization: make lookup tables `const` (or `constexpr`).
- A large zero-initialized buffer costs only RAM (`.bss`), not flash.
- `.noinit`-style sections hold variables that survive a soft reset uninitialized: useful for crash
  information (covered in the next lesson).
- The **map file** (`-Wl,-Map=out.map`) and `size`/`arm-none-eabi-size` (text, data, bss) tell you where the
  bytes went. A memory budget per component, checked in CI, catches growth early.

:::quiz
Which global costs **both** flash and RAM?

- [ ] `const std::uint8_t crcTable[256] = {...};`
- [ ] `std::uint8_t rxBuffer[512];`
- [x] `std::uint16_t calibration[8] = {100, 200, 300, 400, 500, 600, 700, 800};`
- [ ] `constexpr int kMaxTasks = 8;`

Non-const initialized data lives in RAM (`.data`) and its initial image lives in flash for the startup code to
copy. The `const` table is flash only, the zero-initialized buffer RAM only (`.bss`), and the `constexpr`
integer typically takes no storage at all.
:::

:::quiz
`arm-none-eabi-size` prints `text=48200 data=1200 bss=9800`. How much flash and how much static RAM does the
image use?

- [ ] Flash 48200, RAM 9800
- [x] Flash 49400, RAM 11000
- [ ] Flash 59200, RAM 1200
- [ ] Flash 48200, RAM 11000

Flash holds `text + data` (code, constants, and the initial values of `.data`); static RAM is `data + bss`.
The stacks may be inside `bss` or separate, depending on the linker script, so check the map file.
:::

## Common wrong answers

- "We don't use dynamic memory" while using `std::string`, `std::vector`, `std::function` with big captures, or
  `new` in a constructor. Know which standard types allocate.
- "Stack overflow is detected by the hardware." Only with an MPU guard or stack limit registers configured.
- "Just make every stack 4 KB." Multiplied by 15 tasks, that's often all your RAM. Measure and justify.
- "Pools have no fragmentation." No external fragmentation; internal fragmentation is real.

## Interview answers

**"How do you manage memory in your firmware?"**
"Everything is either static or allocated once during initialization. RTOS objects are created with static
buffers. For things that come and go, like message buffers, I use fixed-block pools: O(1), deterministic, no
external fragmentation, and pool exhaustion shows up as a counted, testable error. For temporary per-request
data an arena that's reset after each request. That way the linker tells me at build time whether RAM fits,
and there's no fragmentation after months of uptime."

**"How do you size a task's stack?"**
"I start from static analysis, `-fstack-usage` plus the call graph, to get the worst path, and add the
exception frame and context. Then I measure: the RTOS fills stacks with a pattern and I check the high-water
mark after running worst-case scenarios. I add a margin of 20 to 50 percent. And I turn on overflow detection:
the canary check in debug builds and, if the part has one, an MPU guard region or stack limit register so an
overflow faults at the bad instruction."

**"Where does a global variable live?"**
"Depends on its initializer and constness. Const data goes in `.rodata` in flash. Initialized non-const data
is in `.data`: RAM at runtime with its initial image in flash, copied by the startup code. Zero-initialized
data is in `.bss`, RAM only, zeroed at startup. So making a lookup table const saves RAM."

:::exercise Bump arena {easy}
Implement a bump allocator with alignment.

**Input:** `arena SIZE`, then commands: `alloc NAME BYTES ALIGN` (`ALIGN` is a power of two) and `reset`.

**Rules:** an allocation starts at the current offset rounded up to `ALIGN`. If the block doesn't fit
(`start + BYTES > SIZE`), print `NAME failed` and change nothing. Otherwise print `NAME at START` and move the
offset to `START + BYTES`. `reset` sets the offset to 0 and prints `reset`.

**Output:** the lines above, then `used U of SIZE, peak P` where `U` is the current offset and `P` the
largest offset ever reached.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>

int main() {
    std::size_t size;
    std::string word;
    std::cin >> word >> size;   // "arena SIZE"
    while (std::cin >> word) {
        // alloc NAME BYTES ALIGN / reset
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>

class Arena {
public:
    explicit Arena(std::size_t size) : size_(size) {}

    // Returns the offset of the new block, or -1 if it doesn't fit. align is a power of two.
    long alloc(std::size_t bytes, std::size_t align) {
        std::size_t start = (used_ + align - 1) & ~(align - 1);
        if (start > size_ || bytes > size_ - start) return -1;
        used_ = start + bytes;
        if (used_ > peak_) peak_ = used_;
        return static_cast<long>(start);
    }
    void reset() { used_ = 0; }
    std::size_t used() const { return used_; }
    std::size_t peak() const { return peak_; }
    std::size_t size() const { return size_; }

private:
    std::size_t size_, used_ = 0, peak_ = 0;
};

int main() {
    std::size_t size;
    std::string word;
    std::cin >> word >> size;   // "arena SIZE"
    Arena arena(size);
    while (std::cin >> word) {
        if (word == "alloc") {
            std::string name;
            std::size_t bytes, align;
            std::cin >> name >> bytes >> align;
            long off = arena.alloc(bytes, align);
            if (off < 0) std::cout << name << " failed\n";
            else std::cout << name << " at " << off << '\n';
        } else if (word == "reset") {
            arena.reset();
            std::cout << "reset\n";
        }
    }
    std::cout << "used " << arena.used() << " of " << arena.size() << ", peak " << arena.peak() << '\n';
}
```

```hint
Rounding up to a power-of-two alignment: `(offset + align - 1) & ~(align - 1)`. Check `start > size` before
computing `size - start`, or the unsigned subtraction wraps.
```

```stdin
arena 64
alloc a 3 1
alloc b 8 8
alloc c 2 2
alloc d 4 4
alloc e 40 4
```

```expected
a at 0
b at 8
c at 16
d at 20
e at 24
used 64 of 64, peak 64
```

```stdin
arena 32
alloc big 32 4
alloc one 1 1
reset
alloc x 5 1
alloc y 4 16
alloc z 12 4
```

```expected
big at 0
one failed
reset
x at 0
y at 16
z at 20
used 32 of 32, peak 32
```

```stdin
arena 16
alloc a 1 1
alloc b 1 16
alloc c 0 8
alloc d 15 1
```

```expected hidden
a at 0
b failed
c at 8
d failed
used 8 of 16, peak 8
```

```stdin
arena 100
alloc frame1 30 4
alloc frame2 50 8
reset
alloc frame3 10 4
```

```expected hidden
frame1 at 0
frame2 at 32
reset
frame3 at 0
used 10 of 100, peak 82
```
:::

:::exercise Fixed-block pool allocator {medium}
The classic embedded interview question: a fixed-block pool with an intrusive free list.

**Input:** `pool N` (N blocks, numbered `0` to `N-1`), then `alloc NAME` and `free NAME` lines. A name is
allocated at most once.

**Rules:** the free list starts as `0, 1, ..., N-1` (block 0 first). `alloc` takes the block at the head of
the free list; `free` pushes the block back onto the **head** (LIFO reuse, so the most recently freed block
is reused first, which is also the cache-friendly choice).

- `alloc NAME`: `NAME -> block K`, or `NAME failed: pool empty` (a failed allocation gives the name no block).
- `free NAME`: `free NAME -> block K`; `double free of NAME` if it was already freed; `free of unknown NAME` if it
  never got a block.

**Output:** the lines above, then `in use: U, free: F, peak: P, failures: X` (`P` = most blocks in use at once).

Keep the free list as "next index" links (as a real pool stores them inside the free blocks), not a
`std::set` or a search.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string word, name;
    int n;
    std::cin >> word >> n;   // "pool N"
    while (std::cin >> word >> name) {
        // alloc / free
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

// Fixed-block pool: the free list is threaded through an index array (as it would be
// through the free blocks themselves), so alloc and free are O(1) and never fragment.
class Pool {
public:
    explicit Pool(int n) : next_(static_cast<std::size_t>(n)), inUse_(static_cast<std::size_t>(n), false) {
        for (int i = 0; i < n; ++i) next_[static_cast<std::size_t>(i)] = i + 1 < n ? i + 1 : -1;
        head_ = n > 0 ? 0 : -1;
    }
    int alloc() {
        if (head_ < 0) return -1;
        int b = head_;
        head_ = next_[static_cast<std::size_t>(b)];
        inUse_[static_cast<std::size_t>(b)] = true;
        if (++used_ > peak_) peak_ = used_;
        return b;
    }
    bool free(int b) {
        if (b < 0 || b >= static_cast<int>(next_.size()) || !inUse_[static_cast<std::size_t>(b)]) return false;
        inUse_[static_cast<std::size_t>(b)] = false;
        next_[static_cast<std::size_t>(b)] = head_;   // push on the front: LIFO reuse
        head_ = b;
        --used_;
        return true;
    }
    int used() const { return used_; }
    int peak() const { return peak_; }
    int capacity() const { return static_cast<int>(next_.size()); }

private:
    std::vector<int> next_;
    std::vector<bool> inUse_;
    int head_ = -1, used_ = 0, peak_ = 0;
};

int main() {
    std::string word;
    int n;
    std::cin >> word >> n;   // "pool N"
    Pool pool(n);
    std::map<std::string, int> handles;   // name -> block, or -1 once freed
    int failures = 0;
    std::string name;
    while (std::cin >> word >> name) {
        if (word == "alloc") {
            int b = pool.alloc();
            if (b < 0) {
                ++failures;
                std::cout << name << " failed: pool empty\n";
            } else {
                handles[name] = b;
                std::cout << name << " -> block " << b << '\n';
            }
        } else if (word == "free") {
            auto it = handles.find(name);
            if (it == handles.end()) std::cout << "free of unknown " << name << '\n';
            else if (it->second < 0) std::cout << "double free of " << name << '\n';
            else {
                pool.free(it->second);
                std::cout << "free " << name << " -> block " << it->second << '\n';
                it->second = -1;
            }
        }
    }
    std::cout << "in use: " << pool.used() << ", free: " << pool.capacity() - pool.used() << ", peak: " << pool.peak()
              << ", failures: " << failures << '\n';
}
```

```hint
Keep `std::vector<int> next(N)` where `next[i]` is the block after `i` in the free list (`-1` at the end), and
`int head`. Popping: `b = head; head = next[b];`. Pushing: `next[b] = head; head = b;`.
```

```hint
To tell a double free from an unknown name, remember every name that ever got a block, and mark it freed
instead of forgetting it.
```

```stdin
pool 3
alloc a
alloc b
alloc c
alloc d
free b
alloc e
free a
free c
alloc f
alloc g
```

```expected
a -> block 0
b -> block 1
c -> block 2
d failed: pool empty
free b -> block 1
e -> block 1
free a -> block 0
free c -> block 2
f -> block 2
g -> block 0
in use: 3, free: 0, peak: 3, failures: 1
```

```stdin
pool 2
free ghost
alloc x
free x
free x
alloc y
alloc z
```

```expected
free of unknown ghost
x -> block 0
free x -> block 0
double free of x
y -> block 0
z -> block 1
in use: 2, free: 0, peak: 2, failures: 0
```

```stdin
pool 0
alloc a
free a
```

```expected hidden
a failed: pool empty
free of unknown a
in use: 0, free: 0, peak: 0, failures: 1
```

```stdin
pool 4
alloc p
alloc q
alloc r
free q
free p
alloc s
alloc t
alloc u
alloc v
free r
free t
```

```expected hidden
p -> block 0
q -> block 1
r -> block 2
free q -> block 1
free p -> block 0
s -> block 0
t -> block 1
u -> block 3
v failed: pool empty
free r -> block 2
free t -> block 1
in use: 2, free: 2, peak: 4, failures: 1
```

```checks
mustnot std::set :: Use an intrusive free list, not a std::set of free blocks.
```
:::

:::exercise Worst-case stack depth {hard}
Do what a static stack analyzer does: combine per-function frame sizes (as `-fstack-usage` reports them) with
the call graph to find each task's worst-case stack use.

**Input:**

- `overhead N`: bytes to add to every task's worst path (exception frame plus saved context).
- `func NAME FRAME` or `func NAME FRAME calls A B C ...`: a function's frame size in bytes and the functions it
  may call, in source order.
- `task NAME ENTRY SIZE`: a task, its entry function and its stack size in bytes.

**Rules:** a call path's depth is the sum of the frames along it. For each task (in input order), find the
deepest path from its entry function. When callees tie, the one listed **first** wins. Explore callees in
their listed order (depth-first). Then:

- If the search reaches a function with no `func` line: `TASK: unknown function NAME` (the first one found).
- If the search finds recursion (a function already on the current call path):
  `TASK: unbounded (recursion: F -> ... -> F)`, listing the cycle from the repeated function back to itself
  (the first cycle found).
- Otherwise, with `W = depth + overhead`: if `W > SIZE`, `TASK: worst W bytes via PATH, size SIZE, OVERFLOW by X`.
  Else the margin is `M = (SIZE - W) * 100 / SIZE` (integer division) and the line ends with
  `margin M% TIGHT` when `M < 25`, `margin M% OK` otherwise: `TASK: worst W bytes via PATH, size SIZE, margin M% OK`.
  `PATH` is the function names joined by ` -> `.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        // overhead / func / task
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Func {
    long frame = 0;
    std::vector<std::string> calls;
};

std::map<std::string, Func> funcs;

struct Result {
    long depth = 0;
    std::vector<std::string> path;
};

// Error state for the current task: "" or a message.
std::string error;
std::map<std::string, Result> memo;

Result deepest(const std::string& f, std::vector<std::string>& stack) {
    if (!error.empty()) return {};
    auto known = memo.find(f);
    if (known != memo.end()) return known->second;
    if (!funcs.count(f)) {
        error = "unknown function " + f;
        return {};
    }
    for (std::size_t i = 0; i < stack.size(); ++i)
        if (stack[i] == f) {
            std::string cyc;
            for (std::size_t j = i; j < stack.size(); ++j) cyc += stack[j] + " -> ";
            error = "unbounded (recursion: " + cyc + f + ")";
            return {};
        }
    stack.push_back(f);
    Result best;
    for (const std::string& callee : funcs[f].calls) {
        Result r = deepest(callee, stack);
        if (!error.empty()) return {};
        if (r.depth > best.depth || best.path.empty()) best = r;
    }
    stack.pop_back();
    Result mine;
    mine.depth = funcs[f].frame + best.depth;
    mine.path.push_back(f);
    mine.path.insert(mine.path.end(), best.path.begin(), best.path.end());
    memo[f] = mine;
    return mine;
}

int main() {
    long overhead = 0;
    std::vector<std::pair<std::string, std::pair<std::string, long>>> tasks;   // name, entry, size
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "overhead") in >> overhead;
        else if (kind == "func") {
            std::string name, word;
            Func f;
            in >> name >> f.frame;
            if (in >> word)   // "calls"
                for (std::string c; in >> c;) f.calls.push_back(c);
            funcs[name] = f;
        } else if (kind == "task") {
            std::string name, entry;
            long size;
            in >> name >> entry >> size;
            tasks.push_back({name, {entry, size}});
        }
    }
    for (const auto& [name, info] : tasks) {
        const auto& [entry, size] = info;
        error.clear();
        memo.clear();
        std::vector<std::string> stack;
        Result r = deepest(entry, stack);
        if (!error.empty()) {
            std::cout << name << ": " << error << '\n';
            continue;
        }
        long worst = r.depth + overhead;
        std::cout << name << ": worst " << worst << " bytes via ";
        for (std::size_t i = 0; i < r.path.size(); ++i) std::cout << (i ? " -> " : "") << r.path[i];
        std::cout << ", size " << size << ", ";
        if (worst > size) std::cout << "OVERFLOW by " << worst - size << '\n';
        else {
            long margin = (size - worst) * 100 / size;
            std::cout << "margin " << margin << "% " << (margin < 25 ? "TIGHT" : "OK") << '\n';
        }
    }
}
```

```hint
A depth-first search that returns (depth, path) for a function: its frame plus the best callee's result.
Keep the current call path in a vector to detect recursion, and memoize finished functions per task.
```

```stdin
overhead 64
func commsMain 48 calls parse send
func parse 120 calls crc
func send 64 calls uartWrite
func crc 16
func uartWrite 32
func ledMain 16 calls delay
func delay 8
task comms commsMain 512
task led ledMain 96
```

```expected
comms: worst 248 bytes via commsMain -> parse -> crc, size 512, margin 51% OK
led: worst 88 bytes via ledMain -> delay, size 96, margin 8% TIGHT
```

```stdin
overhead 32
func main 8 calls a b
func a 100
func b 60 calls c
func c 40
task t main 160
task u a 200
task v c 64
```

```expected
t: worst 140 bytes via main -> a, size 160, margin 12% TIGHT
u: worst 132 bytes via a, size 200, margin 34% OK
v: worst 72 bytes via c, size 64, OVERFLOW by 8
```

```stdin
overhead 0
func entry 10 calls walk
func walk 20 calls visit
func visit 30 calls walk
func safe 5
task tree entry 1024
task ok safe 8
task bad missing 100
```

```expected hidden
tree: unbounded (recursion: walk -> visit -> walk)
ok: worst 5 bytes via safe, size 8, margin 37% OK
bad: unknown function missing
```

```stdin
overhead 104
func run 24 calls log fft log
func log 200 calls fmt
func fmt 96
func fft 256 calls butterfly
func butterfly 40
task dsp run 1024
task tiny run 600
```

```expected hidden
dsp: worst 424 bytes via run -> log -> fmt, size 1024, margin 58% OK
tiny: worst 424 bytes via run -> log -> fmt, size 600, margin 29% OK
```
:::

Go deeper: [Static versus dynamic allocation](#/learn/rt-memory-timing-and-power/static-vs-dynamic-allocation),
[Fixed-block memory pools](#/learn/rt-memory-timing-and-power/fixed-block-memory-pools),
[Stacks and overflow detection](#/learn/rt-memory-timing-and-power/stacks-and-overflow-detection).
