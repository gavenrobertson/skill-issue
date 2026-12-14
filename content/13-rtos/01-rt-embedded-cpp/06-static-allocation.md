---
title: Static Allocation and Placement New
summary: Designing firmware with no heap after startup, static and constinit objects, alignment, constructing objects in reserved storage with placement new, ending their lifetimes explicitly, monotonic arenas, and how FreeRTOS supports fully static allocation.
---

## Allocate everything up front

The safest amount of heap allocation in a long-running device is **none after initialization**. The
usual design rules:

1. Size everything at compile time: the number of connections, the queue depths, the buffer sizes. The
   linker then tells you whether the program fits, at build time, as you saw in the first lesson.
2. Objects that live forever are **static**: globals, class statics, or function-local statics.
3. Objects created at startup in an order that depends on configuration are constructed **in reserved
   static storage** with placement new, or carved from a **monotonic arena** that is never freed.
4. Objects that come and go at run time (messages, packets) come from **fixed-size pools**: arrays of
   equal-sized blocks with a free list, which allocate and free in constant time and cannot fragment. The
   *Memory, Timing and Power* module of this track builds them.

The reward: a worst-case RAM figure that is known at link time, no allocation failures in the field, and
no time spent in `malloc`.

## Static objects and their initialization

A global of a type with a `constexpr` constructor and constant arguments is **constant-initialized**: its
bytes are computed by the compiler and placed in `.data` or `.bss`, so it is ready before any code runs.
Anything else is **dynamically initialized** by a constructor that runs from the startup code, and the
order between translation units is unspecified (the "static initialization order fiasco"). C++20's
`constinit` makes the compiler *prove* constant initialization:

```cpp
struct RingIndex { constexpr RingIndex() = default; unsigned head = 0, tail = 0; };

constinit RingIndex uart_rx_index;      // guaranteed: no constructor runs at startup
constinit std::uint32_t boot_flags = 0x5A;
// constinit std::string name = "x";   // error: std::string's constructor is not constant here
```

Function-local statics (`static Driver d;` inside a function) are initialized on first call. The compiler
protects that with a thread-safe guard (calls to `__cxa_guard_acquire`), which needs an RTOS-aware
implementation on a target; some projects disable it with `-fno-threadsafe-statics` and initialize such
objects before the scheduler starts.

## Placement new: constructing in storage you own

Sometimes an object must exist in static storage but be constructed later: a driver that needs run-time
configuration, or one of several alternative objects chosen at startup. Reserve raw, correctly aligned
bytes and construct into them with **placement new**:

```cpp run
#include <cstddef>
#include <cstdio>
#include <memory>
#include <new>

struct Uart {
    explicit Uart(unsigned baud) : baud(baud) { std::printf("Uart(%u) constructed\n", baud); }
    ~Uart() { std::printf("Uart(%u) destroyed\n", baud); }
    unsigned baud;
};

alignas(Uart) static std::byte uart_storage[sizeof(Uart)];   // static RAM, no object yet

int main() {
    unsigned baud_from_config = 115200;
    Uart* uart = new (uart_storage) Uart(baud_from_config);  // placement new: no allocation
    std::printf("using uart at %u baud\n", uart->baud);
    uart->~Uart();                                           // end its lifetime explicitly

    Uart* again = std::construct_at(reinterpret_cast<Uart*>(uart_storage), 9600u);   // C++20 spelling
    std::printf("using uart at %u baud\n", again->baud);
    std::destroy_at(again);
}
```

```output
Uart(115200) constructed
using uart at 115200 baud
Uart(115200) destroyed
Uart(9600) constructed
using uart at 9600 baud
Uart(9600) destroyed
```

The rules that keep this correct:

- **Alignment.** The storage must be aligned for the type: `alignas(T)`. Misaligned access is undefined
  behavior in C++, and on hardware it is not hypothetical: Cortex-M0 and M0+ fault on any unaligned word
  access, and even Cortex-M3/M4, which allow unaligned plain loads and stores, fault on unaligned
  multi-word and doubleword instructions (`LDM`, `STM`, `LDRD`).
- **Size.** `sizeof(T)` bytes, at least. For an array of objects, `sizeof(T) * N`.
- **Use the pointer placement new returns.** It points to the new object. Getting a pointer to the object
  *later* by casting the storage address (`reinterpret_cast<Uart*>(uart_storage)`) is technically only
  valid after wrapping it in `std::launder`; keeping the returned pointer avoids the question. (Passing the
  cast address to `std::construct_at` is fine: it only names where to build.)
- **Destroy explicitly.** Nothing calls the destructor for you. Call `p->~T()` or `std::destroy_at(p)`
  before reusing the storage or when the object should end, and never call `delete` on it: the memory was
  never allocated with `new`.
- **Don't construct twice.** Constructing a new object over a live one skips the old destructor (leaking
  whatever it owned). Track whether the storage is occupied.

These rules are exactly what `std::optional<T>` implements internally, and it does so without the heap.
Writing your own small version (the first exercise) is the best way to internalize them.

## Monotonic arenas

Startup code often builds data structures whose sizes depend on configuration read from flash. A
**monotonic arena** (a "bump allocator") hands out consecutive, aligned chunks of one static buffer and
never frees individual chunks. Allocation is a few instructions: align the offset up, check the limit,
advance. Because nothing is freed, nothing fragments. The C++17 standard library has the same idea as
`std::pmr::monotonic_buffer_resource`.

Aligning an offset up to a power of two `a` is a classic bit trick: `(offset + a - 1) & ~(a - 1)`.

```cpp run
#include <cstddef>
#include <cstdio>
#include <initializer_list>

constexpr std::size_t align_up(std::size_t offset, std::size_t align) {
    return (offset + align - 1) & ~(align - 1);   // align must be a power of two
}

int main() {
    for (std::size_t off : {0u, 1u, 4u, 5u, 13u})
        std::printf("offset %2zu -> align 4: %2zu, align 8: %2zu\n", off, align_up(off, 4), align_up(off, 8));
}
```

```output
offset  0 -> align 4:  0, align 8:  0
offset  1 -> align 4:  4, align 8:  8
offset  4 -> align 4:  4, align 8:  8
offset  5 -> align 4:  8, align 8:  8
offset 13 -> align 4: 16, align 8: 16
```

## Static allocation in an RTOS

RTOS kernels were traditionally built around a heap: `xTaskCreate` allocates the task's stack and its
control block. FreeRTOS also offers fully static variants when `configSUPPORT_STATIC_ALLOCATION` is 1:
you provide the memory, and the kernel never calls its allocator for that object.

```c
#define STACK_WORDS 256
static StackType_t sensor_stack[STACK_WORDS];
static StaticTask_t sensor_tcb;

void start(void) {
    TaskHandle_t h = xTaskCreateStatic(sensor_task, "sensor", STACK_WORDS, NULL,
                                       tskIDLE_PRIORITY + 2, sensor_stack, &sensor_tcb);
    (void)h;
    vTaskStartScheduler();
}
```

Queues (`xQueueCreateStatic`), semaphores and timers have the same `...Static` variants. Zephyr goes
further: kernel objects are normally defined statically with macros such as `K_THREAD_STACK_DEFINE`,
`K_SEM_DEFINE` and `K_MSGQ_DEFINE`, so their memory is reserved by the linker.

:::quiz
`alignas(Motor) static std::byte buf[sizeof(Motor)]; Motor* m = new (buf) Motor{};` Later the code runs
`delete m;`. What happens?

- [ ] The destructor runs and the memory returns to the static buffer
- [x] Undefined behavior: `delete` would hand static memory to the heap allocator
- [ ] Nothing; `delete` on placement-new objects is ignored
- [ ] A compile error

`delete` calls the destructor *and* frees the memory with `operator delete`, but this memory never came
from `operator new`. Call `m->~Motor()` (or `std::destroy_at(m)`) instead.
:::

:::quiz
Which declaration is guaranteed not to run any code at startup?

- [ ] `static std::vector<int> v(10);`
- [x] `constinit std::array<int, 10> table{};`
- [ ] `static Driver d(read_config());`
- [ ] `const std::string name = "dev";`

`constinit` requires constant initialization, checked by the compiler. The others call constructors (and
some allocate) during startup.
:::

:::exercise In-place optional {medium}
Implement a small `StaticOptional<T>` that holds at most one `T` in internal storage, using **placement
new** and explicit destructor calls, then drive it with a `Sensor` type that logs its lifetime.

`Sensor` has an integer `id`. Its constructor prints `construct ID`, its destructor `destroy ID`.

**Input:** commands, one per line:

- `emplace ID`: if a sensor is held, destroy it first; then construct `Sensor(ID)` in place.
- `reset`: destroy the held sensor, if any (otherwise do nothing).
- `show`: print `holding ID` or `empty`.

When the input ends, the optional itself goes out of scope and must destroy anything it still holds. Print
`end of input` before that happens.

`StaticOptional` must use internal storage (no heap) and placement new.

```cpp starter
#include <iostream>
#include <string>

struct Sensor {
    explicit Sensor(int id) : id(id) { std::cout << "construct " << id << '\n'; }
    ~Sensor() { std::cout << "destroy " << id << '\n'; }
    int id;
};

template <typename T>
class StaticOptional {
public:
    // emplace, reset, has_value, operator->, destructor
};

int main() {
    StaticOptional<Sensor> slot;
    std::string cmd;
    while (std::cin >> cmd) {
    }
    std::cout << "end of input\n";
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <new>
#include <string>
#include <utility>

struct Sensor {
    explicit Sensor(int id) : id(id) { std::cout << "construct " << id << '\n'; }
    ~Sensor() { std::cout << "destroy " << id << '\n'; }
    int id;
};

template <typename T>
class StaticOptional {
public:
    StaticOptional() = default;
    StaticOptional(const StaticOptional&) = delete;
    StaticOptional& operator=(const StaticOptional&) = delete;
    ~StaticOptional() { reset(); }

    template <typename... Args>
    T& emplace(Args&&... args) {
        reset();
        ptr_ = new (storage_) T(std::forward<Args>(args)...);
        return *ptr_;
    }
    void reset() {
        if (ptr_) {
            ptr_->~T();
            ptr_ = nullptr;
        }
    }
    bool has_value() const { return ptr_ != nullptr; }
    T* operator->() { return ptr_; }

private:
    alignas(T) std::byte storage_[sizeof(T)];
    T* ptr_ = nullptr;
};

int main() {
    StaticOptional<Sensor> slot;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "emplace") {
            int id;
            std::cin >> id;
            slot.emplace(id);
        } else if (cmd == "reset") {
            slot.reset();
        } else if (cmd == "show") {
            if (slot.has_value()) std::cout << "holding " << slot->id << '\n';
            else std::cout << "empty\n";
        }
    }
    std::cout << "end of input\n";
}
```

```hint
Keep `alignas(T) std::byte storage_[sizeof(T)]` and a `T*` that is null when empty. `emplace` calls
`reset()` first, then `ptr_ = new (storage_) T(...)`.
```

```stdin
show
emplace 7
show
emplace 9
reset
reset
show
emplace 3
```

```expected
empty
construct 7
holding 7
destroy 7
construct 9
destroy 9
empty
construct 3
end of input
destroy 3
```

```stdin
reset
show
```

```expected hidden
empty
end of input
```

```checks
must new\s*\(\s*\w+ :: Construct the object with placement new into the internal storage.
mustnot \b(malloc|make_unique|make_shared|optional)\b :: Implement the storage yourself, without the heap or std::optional.
must alignas :: Align the storage for T.
```
:::

:::exercise Monotonic startup arena {medium}
Implement the startup allocator of a firmware image: a monotonic arena over a fixed buffer, with
**marks** that let initialization code roll back temporary allocations.

**Input:** the first line is `arena SIZE`. Then commands:

- `alloc NAME BYTES ALIGN`: `ALIGN` must be a power of two (1, 2, 4, ...); otherwise print
  `NAME: bad alignment ALIGN`. Align the current offset up to `ALIGN`; if `aligned + BYTES > SIZE`, print
  `NAME: out of memory (need BYTES at OFFSET, SIZE - OFFSET free)` with `OFFSET` the aligned offset, and
  change nothing. Otherwise print `NAME: [START, END)` with `END = START + BYTES`, and advance.
- `mark`: push the current offset on a stack.
- `release`: pop the most recent mark and roll the offset back to it, printing `release to OFFSET`. With
  no mark, print `release: no mark`.

At the end print `used OFFSET of SIZE, high water H`, where `H` is the largest offset ever reached.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word, cmd;
    std::size_t size;
    std::cin >> word >> size;
    std::size_t offset = 0;
    while (std::cin >> cmd) {
    }
    std::cout << "used " << offset << " of " << size << '\n';
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>
#include <vector>

class Arena {
public:
    explicit Arena(std::size_t size) : size_(size) {}
    void alloc(const std::string& name, std::size_t bytes, std::size_t align) {
        if (align == 0 || (align & (align - 1)) != 0) {
            std::cout << name << ": bad alignment " << align << '\n';
            return;
        }
        std::size_t start = (offset_ + align - 1) & ~(align - 1);
        if (start > size_ || bytes > size_ - start) {
            std::size_t avail = start > size_ ? 0 : size_ - start;
            std::cout << name << ": out of memory (need " << bytes << " at " << start << ", " << avail << " free)\n";
            return;
        }
        offset_ = start + bytes;
        if (offset_ > high_) high_ = offset_;
        std::cout << name << ": [" << start << ", " << offset_ << ")\n";
    }
    void mark() { marks_.push_back(offset_); }
    void release() {
        if (marks_.empty()) { std::cout << "release: no mark\n"; return; }
        offset_ = marks_.back();
        marks_.pop_back();
        std::cout << "release to " << offset_ << '\n';
    }
    void report() const { std::cout << "used " << offset_ << " of " << size_ << ", high water " << high_ << '\n'; }

private:
    std::size_t size_, offset_ = 0, high_ = 0;
    std::vector<std::size_t> marks_;
};

int main() {
    std::string word, cmd;
    std::size_t size;
    std::cin >> word >> size;
    Arena arena(size);
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::string name;
            std::size_t bytes, align;
            std::cin >> name >> bytes >> align;
            arena.alloc(name, bytes, align);
        } else if (cmd == "mark") {
            arena.mark();
        } else if (cmd == "release") {
            arena.release();
        }
    }
    arena.report();
}
```

```hint
`x` is a power of two exactly when `x != 0 && (x & (x - 1)) == 0`.
```

```hint
Compare `bytes > size - start` rather than `start + bytes > size` once you know `start <= size`; the
second form can overflow for huge requests.
```

```stdin
arena 256
alloc tcb 92 4
alloc stack 128 8
alloc flag 1 1
alloc table 64 4
alloc lut 24 4
```

```expected
tcb: [0, 92)
stack: [96, 224)
flag: [224, 225)
table: out of memory (need 64 at 228, 28 free)
lut: [228, 252)
used 252 of 256, high water 252
```

```stdin
arena 100
alloc a 10 4
mark
alloc tmp1 50 16
alloc tmp2 30 3
release
alloc b 8 8
release
alloc c 200 1
```

```expected
a: [0, 10)
tmp1: [16, 66)
tmp2: bad alignment 3
release to 10
b: [16, 24)
release: no mark
c: out of memory (need 200 at 24, 76 free)
used 24 of 100, high water 66
```

```stdin
arena 64
mark
alloc x 1 1
mark
alloc y 60 2
alloc z 3 32
release
release
alloc w 64 64
alloc v 1 1
```

```expected hidden
x: [0, 1)
y: [2, 62)
z: out of memory (need 3 at 64, 0 free)
release to 1
release to 0
w: [0, 64)
v: out of memory (need 1 at 64, 0 free)
used 64 of 64, high water 64
```
:::
