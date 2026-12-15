---
title: Data Structures Without a Heap
summary: Day 24 - the containers embedded interviewers ask you to build with no malloc - a circular buffer class template, a static-capacity vector with placement new, a fixed-block allocator, an intrusive linked list, a fixed-size LRU cache and a moving-average filter - plus the full/empty, alignment, lifetime and overflow traps in each.
---

"No dynamic allocation after initialization" is a rule in most embedded codebases (MISRA C++, AUTOSAR,
JSF, and most company coding standards). The reasons, which you should be able to list in one breath:
**fragmentation** over months of uptime, **non-deterministic** allocation time, **failure handling**
(what does a pacemaker do when `new` throws?), and **memory budgeting** (the linker map should tell you
the worst case). So the classic coding question is "build me this container with a fixed capacity".

## How to approach these

- **Ask the capacity model:** compile-time (`template <typename T, std::size_t N>`) or runtime but bounded
  (a buffer passed in). Compile-time is the default answer in embedded C++.
- **Ask what happens when full:** reject the new item (return `false`), overwrite the oldest (logging),
  or assert. Say which you chose and why.
- **Ask about concurrency:** is it filled from an ISR and drained by the main loop? That changes the
  design (single-producer single-consumer, atomics, no shared counter).
- **Ask about element types:** trivially copyable `int`s, or objects with constructors? The latter
  needs raw storage and placement `new`.
- **State the complexity:** these should all be `O(1)` per operation, except LRU lookup if you use a
  linear scan (say so and say how you'd fix it).

## Circular buffer

The question with the most follow-ups in all of embedded interviewing. Two designs:

1. **Head, tail and a count.** Simple, `N` can be anything, but `count` is written by both producer and
   consumer, so it is not ISR-safe without a critical section.
2. **Free-running indices, `N` a power of two.** `head` only ever increments (producer), `tail` only ever
   increments (consumer); `size = head - tail` works even after the unsigned counters wrap; slot is
   `index & (N - 1)`. No count, no wasted slot, and each index has a single writer, which is what makes the
   SPSC lock-free version possible (with `std::atomic` and acquire/release ordering).

The third classic, "leave one slot empty so that `head == tail` means empty", wastes a slot but also has
single-writer indices; it's fine to mention.

```cpp
template <typename T, std::size_t N>
class RingBuffer {
    static_assert(N > 0 && (N & (N - 1)) == 0, "N must be a power of two");
    T buf_[N];
    std::size_t head_ = 0, tail_ = 0;           // free-running
public:
    bool push(const T& v) {
        if (head_ - tail_ == N) return false;   // full
        buf_[head_++ & (N - 1)] = v;
        return true;
    }
    bool pop(T& out) {
        if (head_ == tail_) return false;       // empty
        out = buf_[tail_++ & (N - 1)];
        return true;
    }
    std::size_t size() const { return head_ - tail_; }
};
```

Go deeper: [Pools, ring buffers and cache layout](#/learn/iv-systems-and-low-level-rounds/pools-ring-buffers-and-cache-layout).

## Static-capacity vector

`T buf[N]` default-constructs `N` objects up front, which is wrong for types with side effects or without
a default constructor. The correct storage is raw, aligned bytes:

```cpp
alignas(T) std::byte storage_[sizeof(T) * N];
std::size_t size_ = 0;
T* data() { return std::launder(reinterpret_cast<T*>(storage_)); }
// push_back: ::new (static_cast<void*>(storage_ + size_ * sizeof(T))) T(value); ++size_;
// pop_back:  data()[--size_].~T();
```

The interviewer is checking: placement `new`, explicit destructor calls, alignment (`alignas`, not the
deprecated `std::aligned_storage`), destroying everything in the destructor, and what `erase` does (shift
elements down with move assignment, destroy the last). This is what `etl::vector` and C++26's
`std::inplace_vector` do.

## Fixed-block allocator

`N` blocks of `S` bytes. The free list is stored **inside the free blocks themselves** (each free block
holds the index or address of the next one), so the bookkeeping costs nothing. Allocation pops the head of
the free list, freeing pushes onto it: `O(1)`, no external fragmentation, deterministic. Trade-offs:
internal fragmentation (a 10-byte request uses a 64-byte block), one block size per pool (use several pools
for several sizes), and freeing the same block twice corrupts the list, so debug builds keep a bitmap or a
canary to detect it. If an ISR allocates, the pop/push needs a critical section.

Go deeper: [Fixed-block memory pools](#/learn/rt-memory-timing-and-power/fixed-block-memory-pools).

## Intrusive linked list

The node links live **inside** the object (`struct Task { ...; Task* next; Task* prev; }`), so inserting
into a list never allocates, and removing an object you already have a pointer to is `O(1)`. This is how
RTOS kernels keep ready lists, timer lists and wait queues (FreeRTOS `ListItem_t`, Linux `list_head`).
Downsides to mention: an object can be in only as many lists as it has hooks, the list does not own its
elements (lifetime is your problem), and an object must be unlinked before it is destroyed.

## Fixed-size LRU cache

The textbook `O(1)` LRU is a hash map plus a doubly linked list. Without a heap: a fixed array of
entries, the linked list as **indices** into that array (`prev`/`next` as `int16_t`), and either a
fixed-size open-addressing hash table or, for small capacities (say 16-64), a linear scan, which is often
faster than hashing on a microcontroller. Say the trade-off out loud.

## Moving average filter

A window of the last `N` samples in a ring, plus a **running sum**: add the new sample, subtract the one
falling out. `O(1)` per sample instead of `O(N)`. Interview details:

- The sum needs a wider type: 64 samples of `int16_t` need 22 bits.
- Before the window is full, divide by the number of samples so far (or prefill and accept the ramp).
- With `N` a power of two, the division is a shift (for non-negative sums).
- Alternative: the **exponential moving average** `y += (x - y) >> k`, one state variable, no buffer.

## Interview answers

**"Write a circular buffer for UART receive."**
"Fixed capacity as a template parameter, power of two so I can mask instead of modulo. I keep free-running
head and tail indices: the ISR only writes head, the main loop only writes tail, so there's no shared
counter to race on; size is `head - tail`, which stays correct across unsigned wraparound. When it's full,
the ISR drops the byte and bumps an overflow counter, because blocking in an ISR isn't an option. To make
it properly lock-free between the ISR and the main loop I'd make the indices `std::atomic` with release
on the writer and acquire on the reader, or on a single-core MCU at least make sure the compiler can't
reorder the data write after the index update."

**"Why no heap in embedded?"**
"Fragmentation over long uptime, allocation time that isn't bounded, no good way to handle failure, and you
can't prove the worst-case memory use. So I allocate everything statically or at init and use pools with
fixed block sizes when I need dynamic lifetimes."

**"How would you implement a vector with no heap?"**
"Aligned raw byte storage for N elements, a size, placement new on push, explicit destructor on pop and in
the destructor. Never `T buf[N]`, because that constructs N objects up front. Push returns an error when
full instead of growing."

## Quizzes

:::quiz
A ring buffer uses `head`, `tail` and capacity `N` slots, with `head == tail` meaning empty and no count
variable. How many items can it hold at most?

- [ ] `N`
- [x] `N - 1`
- [ ] `N + 1`
- [ ] `N / 2`

If it could hold `N`, a full buffer would also have `head == tail`, indistinguishable from empty. So one
slot is left unused. The alternatives are a count or free-running indices.
:::

:::quiz
With free-running `std::uint32_t` indices and `N = 16`, `head = 3` and `tail = 4294967290` (the head has
wrapped around). What does `head - tail` give?

- [ ] A huge number; the buffer looks overfull
- [x] `9`, the correct size
- [ ] Undefined behavior
- [ ] A negative number

Unsigned arithmetic is modulo 2^32: `3 - 4294967290 = 9 (mod 2^32)`. That is why free-running indices
work, as long as the capacity divides 2^32 (a power of two).
:::

:::quiz
Why do power-of-two capacities matter for a ring buffer?

- [ ] The C++ standard requires it for arrays used as queues
- [x] `index & (N - 1)` replaces `index % N`, and free-running indices stay consistent across wraparound
- [ ] They make the buffer thread-safe
- [ ] They avoid the need for a `full` check

Modulo by a non-power-of-two is a division (slow on cores without a divider) and, worse, free-running
indices would jump when the counter wraps at 2^32, which isn't a multiple of `N`.
:::

:::quiz
A UART ISR pushes into a ring buffer with `head`, `tail` and `count`, and the main loop pops. Both
modify `count` with `++count` / `--count`. What can go wrong?

- [ ] Nothing, `++` is a single instruction
- [x] The read-modify-write of `count` can be interrupted between the load and the store, losing an update
- [ ] Only a problem on multi-core chips
- [ ] The compiler rejects the code without `volatile`

On a Cortex-M, `--count` in the main loop is a load, subtract and store. If the ISR runs `++count` in
between, the main loop stores a stale value. Use single-writer indices instead, or disable interrupts
around the update.
:::

:::quiz
Which storage is correct for a `StaticVector<T, N>` that must not construct elements until they are
pushed?

- [ ] `T data[N];`
- [ ] `std::array<T, N> data;`
- [x] `alignas(T) std::byte storage[sizeof(T) * N];`
- [ ] `std::byte storage[sizeof(T) * N];`

The first two construct `N` objects (and need a default constructor). Plain bytes without `alignas` may be
misaligned for `T`. `std::aligned_storage` also works but is deprecated in C++23.
:::

:::quiz
In a static vector built on raw storage, what must `pop_back` do?

- [ ] Just decrement the size
- [x] Decrement the size and call the element's destructor explicitly
- [ ] Call `delete` on the element
- [ ] Overwrite the slot with `T{}`

The element was created with placement `new`, so its lifetime ends only with an explicit `p->~T()`
(or `std::destroy_at(p)`). `delete` would try to free memory that wasn't allocated with `new`.
:::

:::quiz
Where does a fixed-block allocator keep its free list?

- [ ] In a separate `std::vector<void*>`
- [x] Inside the free blocks themselves: each free block stores the link to the next
- [ ] In a bitmap scanned on every allocation
- [ ] On the stack of the calling function

A free block isn't used for anything else, so its first bytes can hold the next pointer or index. That
makes allocate and free `O(1)` with no extra memory. (A bitmap also works but allocation becomes a scan.)
:::

:::quiz
What does a fixed-block pool **not** suffer from?

- [ ] Internal fragmentation
- [x] External fragmentation
- [ ] Double-free corruption
- [ ] Running out of blocks

All blocks are the same size, so any free block satisfies any request: no external fragmentation. It
does waste space inside blocks (internal fragmentation), and a double free still corrupts the free list.
:::

:::quiz
Why do RTOS kernels use intrusive lists for ready and wait queues?

- [ ] They are faster to traverse than arrays
- [x] Inserting and removing a task never allocates, and removal is `O(1)` given the task pointer
- [ ] They make tasks thread-safe automatically
- [ ] The C++ standard library is not allowed in kernels

The link fields live inside the task control block, so blocking or waking a task just relinks pointers:
deterministic and allocation-free, which a kernel needs.
:::

:::quiz
What is the main hazard of intrusive containers?

- [ ] They need a heap allocation per node
- [x] The container doesn't own the objects: destroying an object while it is still linked leaves a dangling node
- [ ] They only work with trivially copyable types
- [ ] Removal is `O(n)`

The list holds pointers into objects whose lifetime is managed elsewhere. Unlink before destroying, and
consider asserting on it in the destructor.
:::

:::quiz
A moving average of the last 64 samples of a 12-bit ADC keeps a running sum. What is the smallest
unsigned type that can hold the sum?

- [ ] `std::uint8_t`
- [x] `std::uint32_t` (the sum needs 18 bits, so `uint16_t` is not enough)
- [ ] `std::uint64_t`
- [ ] `float`

`64 * 4095 = 262080`, which needs 18 bits. `uint16_t` overflows; `uint32_t` is the natural choice.
:::

:::quiz
`y += (x - y) >> 3;` with `int y` is a common filter. What is it?

- [ ] A moving average of 8 samples
- [x] An exponential moving average with weight 1/8 on the new sample
- [ ] A median filter
- [ ] A high-pass filter

It needs one state variable and no buffer, and the shift replaces a division. Older samples decay by
7/8 each step instead of dropping out after `N` samples.
:::

:::quiz
An LRU cache with `O(1)` get and put needs which combination?

- [ ] A sorted array and binary search
- [x] A hash table for lookup and a doubly linked list for recency order
- [ ] A min-heap keyed on access time
- [ ] A singly linked list only

The hash finds the entry, the doubly linked list moves it to the front and evicts from the back in `O(1)`.
On an MCU with 16-32 entries, a linear scan for lookup is often fine: say so.
:::

## Exercises

:::exercise Ring buffer class template {medium}
Write `template <typename T, std::size_t N> class RingBuffer` with:

- `bool push(const T&)`: `false` (and no change) when full
- `bool pop(T&)`: `false` when empty
- `std::size_t size() const`, `bool empty() const`, `bool full() const`
- `bool peek(T&) const`: the oldest element without removing it

`N` must be a power of two (enforce it with `static_assert`), all `N` slots must be usable, and you must
not use a heap or standard containers inside the class. The harness uses `RingBuffer<int, 4>`.

**Input:** commands `push X`, `pop`, `peek`, `size`.

**Output:** `push` prints `ok` or `full`; `pop` and `peek` print the value or `empty`; `size` prints the
size.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>

template <typename T, std::size_t N>
class RingBuffer {
public:
    bool push(const T&) { return false; }
    bool pop(T&) { return false; }
    bool peek(T&) const { return false; }
    std::size_t size() const { return 0; }
    bool empty() const { return true; }
    bool full() const { return false; }
};

int main() {
    RingBuffer<int, 4> rb;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            int x;
            std::cin >> x;
            std::cout << (rb.push(x) ? "ok" : "full") << '\n';
        } else if (cmd == "pop" || cmd == "peek") {
            int v;
            bool got = cmd == "pop" ? rb.pop(v) : rb.peek(v);
            if (got) std::cout << v << '\n';
            else std::cout << "empty\n";
        } else if (cmd == "size") {
            std::cout << rb.size() << '\n';
        }
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>

template <typename T, std::size_t N>
class RingBuffer {
    static_assert(N > 0 && (N & (N - 1)) == 0, "N must be a power of two");
    T buf_[N]{};
    std::size_t head_ = 0;   // next write; only the producer changes it
    std::size_t tail_ = 0;   // next read; only the consumer changes it

public:
    bool push(const T& v) {
        if (full()) return false;
        buf_[head_ & (N - 1)] = v;
        ++head_;
        return true;
    }
    bool pop(T& out) {
        if (empty()) return false;
        out = buf_[tail_ & (N - 1)];
        ++tail_;
        return true;
    }
    bool peek(T& out) const {
        if (empty()) return false;
        out = buf_[tail_ & (N - 1)];
        return true;
    }
    std::size_t size() const { return head_ - tail_; }
    bool empty() const { return head_ == tail_; }
    bool full() const { return size() == N; }
};

int main() {
    RingBuffer<int, 4> rb;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            int x;
            std::cin >> x;
            std::cout << (rb.push(x) ? "ok" : "full") << '\n';
        } else if (cmd == "pop" || cmd == "peek") {
            int v;
            bool got = cmd == "pop" ? rb.pop(v) : rb.peek(v);
            if (got) std::cout << v << '\n';
            else std::cout << "empty\n";
        } else if (cmd == "size") {
            std::cout << rb.size() << '\n';
        }
    }
}
```

```hint
Free-running indices: never reset `head` or `tail`, just increment them. The slot is `index & (N - 1)`
and the size is `head - tail`.
```

```checks
must static_assert :: Enforce the power-of-two capacity at compile time.
mustnot std::vector|std::deque|std::queue|\bnew\b|malloc :: No heap or standard containers.
```

```stdin
push 1
push 2
push 3
push 4
push 5
size
pop
pop
push 6
peek
size
```

```expected
ok
ok
ok
ok
full
4
1
2
ok
3
3
```

```stdin
pop
peek
size
push -7
pop
pop
push 10
push 20
push 30
push 40
pop
push 50
pop
pop
pop
pop
pop
size
```

```expected hidden
empty
empty
0
ok
-7
empty
ok
ok
ok
ok
10
ok
20
30
40
50
empty
0
```
:::

:::exercise Moving average filter {easy}
Implement `template <std::size_t N> class MovingAverage` for `int16_t` samples with
`std::int16_t add(std::int16_t sample)`: store the sample and return the average of the last `N` samples
(or of all samples so far, before `N` have arrived), truncated toward zero (plain integer division).
Each `add` must be `O(1)`: keep a running sum in an `int32_t` instead of re-adding the window.

**Input:** `N` (one of 1, 4, 8), then samples.

**Output:** the average after each sample, separated by spaces, on one line.

```cpp starter
#include <cstddef>
#include <cstdint>
#include <iostream>

template <std::size_t N>
class MovingAverage {
public:
    std::int16_t add(std::int16_t sample) { return sample; }
};

template <std::size_t N>
void run() {
    MovingAverage<N> f;
    int s;
    bool first = true;
    while (std::cin >> s) {
        std::cout << (first ? "" : " ") << f.add(static_cast<std::int16_t>(s));
        first = false;
    }
    std::cout << '\n';
}

int main() {
    int n;
    std::cin >> n;
    if (n == 1) run<1>();
    else if (n == 4) run<4>();
    else run<8>();
}
```

```cpp solution
#include <cstddef>
#include <cstdint>
#include <iostream>

template <std::size_t N>
class MovingAverage {
    std::int16_t window_[N]{};
    std::size_t next_ = 0;
    std::size_t count_ = 0;
    std::int32_t sum_ = 0;   // wide enough for N * INT16 range

public:
    std::int16_t add(std::int16_t sample) {
        if (count_ == N) sum_ -= window_[next_];   // the oldest sample falls out
        else ++count_;
        window_[next_] = sample;
        sum_ += sample;
        next_ = (next_ + 1) % N;
        return static_cast<std::int16_t>(sum_ / static_cast<std::int32_t>(count_));
    }
};

template <std::size_t N>
void run() {
    MovingAverage<N> f;
    int s;
    bool first = true;
    while (std::cin >> s) {
        std::cout << (first ? "" : " ") << f.add(static_cast<std::int16_t>(s));
        first = false;
    }
    std::cout << '\n';
}

int main() {
    int n;
    std::cin >> n;
    if (n == 1) run<1>();
    else if (n == 4) run<4>();
    else run<8>();
}
```

```hint
Keep the last `N` samples in a small ring. On each sample: if the window is full, subtract the sample
being overwritten from the sum; then store the new one and add it.
```

```hint
`32767 * 8` doesn't fit in `int16_t`: the sum must be `int32_t`.
```

```checks
must int32_t :: Keep the running sum in a wider type.
```

```stdin
4
10 20 30 40 50 60
```

```expected
10 15 20 25 35 45
```

```stdin
8
32767 32767 32767 32767 32767 32767 32767 32767 32767 -32768
```

```expected hidden
32767 32767 32767 32767 32767 32767 32767 32767 32767 24575
```

```stdin
1
5 -3 0
```

```expected hidden
5 -3 0
```

```stdin
4
-1 -2 -3 -4 7
```

```expected hidden
-1 -1 -2 -2 0
```
:::

:::exercise Static-capacity vector {medium}
Write `template <typename T, std::size_t N> class StaticVector` that constructs elements only when they are
pushed, using aligned raw storage and placement `new`:

- `bool push_back(const T&)`: `false` when full
- `void pop_back()` (precondition: not empty)
- `void erase(std::size_t i)`: remove element `i`, shifting later elements down (move-assign them), and
  destroy the last slot
- `void clear()`, `std::size_t size() const`, `T& operator[](std::size_t)`
- the destructor destroys all live elements

The harness uses `StaticVector<Tracked, 4>`, where `Tracked` counts how many objects are alive; your
container must never construct an unused slot and must destroy every element it removes.

**Input:** commands `push X`, `pop`, `erase I` (valid index), `clear`, `show`.

**Output:** `push` prints `ok` or `full`; `show` prints the elements separated by spaces (or `-` when
empty), then ` | alive=K`. After the input ends and the vector is destroyed, the harness prints
`end alive=K`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <new>
#include <string>

struct Tracked {
    static inline int alive = 0;
    int v;
    explicit Tracked(int x) : v(x) { ++alive; }
    Tracked(const Tracked& o) : v(o.v) { ++alive; }
    Tracked& operator=(const Tracked& o) { v = o.v; return *this; }
    ~Tracked() { --alive; }
};

template <typename T, std::size_t N>
class StaticVector {
    std::size_t size_ = 0;
public:
    bool push_back(const T&) { return false; }
    void pop_back() {}
    void erase(std::size_t) {}
    void clear() {}
    std::size_t size() const { return size_; }
    T& operator[](std::size_t) { throw 0; }
};

int main() {
    {
        StaticVector<Tracked, 4> v;
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "push") {
                int x;
                std::cin >> x;
                std::cout << (v.push_back(Tracked(x)) ? "ok" : "full") << '\n';
            } else if (cmd == "pop") {
                v.pop_back();
            } else if (cmd == "erase") {
                std::size_t i;
                std::cin >> i;
                v.erase(i);
            } else if (cmd == "clear") {
                v.clear();
            } else if (cmd == "show") {
                if (v.size() == 0) std::cout << '-';
                for (std::size_t i = 0; i < v.size(); ++i) std::cout << (i ? " " : "") << v[i].v;
                std::cout << " | alive=" << Tracked::alive << '\n';
            }
        }
    }
    std::cout << "end alive=" << Tracked::alive << '\n';
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <string>

struct Tracked {
    static inline int alive = 0;
    int v;
    explicit Tracked(int x) : v(x) { ++alive; }
    Tracked(const Tracked& o) : v(o.v) { ++alive; }
    Tracked& operator=(const Tracked& o) { v = o.v; return *this; }
    ~Tracked() { --alive; }
};

template <typename T, std::size_t N>
class StaticVector {
    alignas(T) std::byte storage_[sizeof(T) * N];
    std::size_t size_ = 0;

    T* slot(std::size_t i) { return std::launder(reinterpret_cast<T*>(storage_ + i * sizeof(T))); }

public:
    StaticVector() = default;
    StaticVector(const StaticVector&) = delete;
    StaticVector& operator=(const StaticVector&) = delete;
    ~StaticVector() { clear(); }

    bool push_back(const T& value) {
        if (size_ == N) return false;
        ::new (static_cast<void*>(storage_ + size_ * sizeof(T))) T(value);
        ++size_;
        return true;
    }
    void pop_back() { std::destroy_at(slot(--size_)); }
    void erase(std::size_t i) {
        for (std::size_t k = i + 1; k < size_; ++k) *slot(k - 1) = std::move(*slot(k));
        pop_back();
    }
    void clear() {
        while (size_) pop_back();
    }
    std::size_t size() const { return size_; }
    T& operator[](std::size_t i) { return *slot(i); }
};

int main() {
    {
        StaticVector<Tracked, 4> v;
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "push") {
                int x;
                std::cin >> x;
                std::cout << (v.push_back(Tracked(x)) ? "ok" : "full") << '\n';
            } else if (cmd == "pop") {
                v.pop_back();
            } else if (cmd == "erase") {
                std::size_t i;
                std::cin >> i;
                v.erase(i);
            } else if (cmd == "clear") {
                v.clear();
            } else if (cmd == "show") {
                if (v.size() == 0) std::cout << '-';
                for (std::size_t i = 0; i < v.size(); ++i) std::cout << (i ? " " : "") << v[i].v;
                std::cout << " | alive=" << Tracked::alive << '\n';
            }
        }
    }
    std::cout << "end alive=" << Tracked::alive << '\n';
}
```

```hint
Storage: `alignas(T) std::byte storage_[sizeof(T) * N];`. Construct with
`::new (static_cast<void*>(storage_ + i * sizeof(T))) T(value);`.
```

```hint
Remove with an explicit destructor call: `std::destroy_at(ptr)` or `ptr->~T()`. `erase(i)` move-assigns
elements `i+1..size-1` one slot down, then destroys the (now moved-from) last element.
```

```checks
must alignas :: Align the raw storage for T.
must new\s*\( :: Construct elements with placement new.
mustnot T\s+\w+_?\s*\[\s*N\s*\]|std::array|std::vector :: Don't create N elements up front.
```

```stdin
show
push 1
push 2
push 3
show
erase 0
show
pop
show
```

```expected
- | alive=0
ok
ok
ok
1 2 3 | alive=3
2 3 | alive=2
2 | alive=1
end alive=0
```

```stdin
push 5
push 6
push 7
push 8
push 9
show
erase 3
erase 1
show
clear
show
push 42
push 43
```

```expected hidden
ok
ok
ok
ok
full
5 6 7 8 | alive=4
5 7 | alive=2
- | alive=0
ok
ok
end alive=0
```
:::

:::exercise Fixed-block allocator {medium}
Write a pool of `NBLOCKS = 6` blocks of `BLOCK = 16` bytes, kept in a static byte array, with the free
list stored **inside the free blocks** (the first bytes of a free block hold the index of the next free
block, or -1):

- `int alloc()`: pop the head of the free list and return the block index, or `-1` when none are free
- `bool release(int i)`: push block `i` onto the free list; return `false` (and change nothing) if `i` is
  out of range or the block is already free (keep one `bool` per block to detect double frees)

Initially the free list is `0, 1, 2, 3, 4, 5` in that order, so the first `alloc` returns 0. Freed blocks
go to the **front** of the list (LIFO). No `new`, `malloc` or standard containers.

**Input:** commands `alloc`, `free I`, `count` (number of free blocks: count them by walking the free list).

**Output:** `alloc` prints the index or `none`; `free` prints `ok` or `invalid`; `count` prints the number.

```cpp starter
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <string>

constexpr int NBLOCKS = 6;
constexpr std::size_t BLOCK = 16;

class Pool {
    alignas(std::int32_t) std::uint8_t mem_[NBLOCKS * BLOCK];
    int next_ = 0;
public:
    int alloc() { return next_ < NBLOCKS ? next_++ : -1; }
    bool release(int) { return true; }
    int freeCount() const { return NBLOCKS - next_; }
};

int main() {
    Pool p;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            int b = p.alloc();
            if (b < 0) std::cout << "none\n";
            else std::cout << b << '\n';
        } else if (cmd == "free") {
            int i;
            std::cin >> i;
            std::cout << (p.release(i) ? "ok" : "invalid") << '\n';
        } else if (cmd == "count") {
            std::cout << p.freeCount() << '\n';
        }
    }
}
```

```cpp solution
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <string>

constexpr int NBLOCKS = 6;
constexpr std::size_t BLOCK = 16;

class Pool {
    alignas(std::int32_t) std::uint8_t mem_[NBLOCKS * BLOCK];
    bool used_[NBLOCKS]{};
    std::int32_t head_ = 0;

    // The link lives in the first 4 bytes of a free block (memcpy: no aliasing problems).
    std::int32_t linkOf(int i) const {
        std::int32_t n;
        std::memcpy(&n, mem_ + static_cast<std::size_t>(i) * BLOCK, sizeof n);
        return n;
    }
    void setLink(int i, std::int32_t n) { std::memcpy(mem_ + static_cast<std::size_t>(i) * BLOCK, &n, sizeof n); }

public:
    Pool() {
        for (int i = 0; i < NBLOCKS; ++i) setLink(i, i + 1 < NBLOCKS ? i + 1 : -1);
    }
    int alloc() {
        if (head_ < 0) return -1;
        int b = head_;
        head_ = linkOf(b);
        used_[b] = true;
        return b;
    }
    bool release(int i) {
        if (i < 0 || i >= NBLOCKS || !used_[i]) return false;
        used_[i] = false;
        setLink(i, head_);
        head_ = i;
        return true;
    }
    int freeCount() const {
        int c = 0;
        for (std::int32_t b = head_; b >= 0; b = linkOf(b)) ++c;
        return c;
    }
};

int main() {
    Pool p;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            int b = p.alloc();
            if (b < 0) std::cout << "none\n";
            else std::cout << b << '\n';
        } else if (cmd == "free") {
            int i;
            std::cin >> i;
            std::cout << (p.release(i) ? "ok" : "invalid") << '\n';
        } else if (cmd == "count") {
            std::cout << p.freeCount() << '\n';
        }
    }
}
```

```hint
At construction, link every block to the next: block `i` stores `i + 1`, the last stores `-1`; the head
is 0. `alloc` takes the head and follows its link; `release` stores the old head in the block and makes
it the new head.
```

```hint
Read and write the link with `std::memcpy` into the block's bytes, so there's no aliasing or alignment
trouble.
```

```checks
mustnot \bnew\b|malloc|std::vector|std::list|std::stack|std::deque :: Keep everything in the static pool.
```

```stdin
alloc
alloc
alloc
free 1
alloc
count
free 1
free 1
```

```expected
0
1
2
ok
1
3
ok
invalid
```

```stdin
alloc
alloc
alloc
alloc
alloc
alloc
alloc
count
free 9
free -1
free 3
free 0
count
alloc
alloc
alloc
free 4
free 4
```

```expected hidden
0
1
2
3
4
5
none
0
invalid
invalid
ok
ok
2
0
3
none
ok
invalid
```
:::

:::exercise Intrusive ready list {medium}
An RTOS keeps ready tasks in an **intrusive** doubly linked list ordered by priority (higher number
first; equal priorities in FIFO order). Tasks live in a fixed array of 16 `Task` objects that contain
their own `prev`/`next` pointers; the list only links them.

Implement `insert(Task*)` (sorted, after all tasks of the same or higher priority), `remove(Task*)` in
`O(1)` (no search), and `popFront()`.

**Input:** commands:

- `ready ID PRIO`: task `ID` (0-15, not currently in the list) gets priority `PRIO` and is inserted.
- `block ID`: task `ID` (currently in the list) is removed.
- `run`: pop the front task and print `run ID`, or `idle` if the list is empty.
- `show`: print the IDs front to back separated by spaces, or `empty`.

```cpp starter
#include <iostream>
#include <string>

struct Task {
    int id = 0;
    int prio = 0;
    Task* prev = nullptr;
    Task* next = nullptr;
};

struct ReadyList {
    Task* head = nullptr;
    void insert(Task* t) {          // TODO: keep it sorted
        t->prev = nullptr;
        t->next = head;
        if (head) head->prev = t;
        head = t;
    }
    void remove(Task*) {}
    Task* popFront() { return nullptr; }
};

int main() {
    Task tasks[16];
    for (int i = 0; i < 16; ++i) tasks[i].id = i;
    ReadyList rl;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "ready") {
            int id, p;
            std::cin >> id >> p;
            tasks[id].prio = p;
            rl.insert(&tasks[id]);
        } else if (cmd == "block") {
            int id;
            std::cin >> id;
            rl.remove(&tasks[id]);
        } else if (cmd == "run") {
            Task* t = rl.popFront();
            if (t) std::cout << "run " << t->id << '\n';
            else std::cout << "idle\n";
        } else if (cmd == "show") {
            if (!rl.head) std::cout << "empty";
            for (Task* t = rl.head; t; t = t->next) std::cout << t->id << (t->next ? " " : "");
            std::cout << '\n';
        }
    }
}
```

```cpp solution
#include <iostream>
#include <string>

struct Task {
    int id = 0;
    int prio = 0;
    Task* prev = nullptr;
    Task* next = nullptr;
};

struct ReadyList {
    Task* head = nullptr;
    Task* tail = nullptr;

    void insert(Task* t) {
        // Find the first task with strictly lower priority; insert before it (FIFO among equals).
        Task* after = head;
        while (after && after->prio >= t->prio) after = after->next;
        t->next = after;
        t->prev = after ? after->prev : tail;
        if (t->prev) t->prev->next = t;
        else head = t;
        if (after) after->prev = t;
        else tail = t;
    }
    void remove(Task* t) {
        if (t->prev) t->prev->next = t->next;
        else head = t->next;
        if (t->next) t->next->prev = t->prev;
        else tail = t->prev;
        t->prev = t->next = nullptr;
    }
    Task* popFront() {
        Task* t = head;
        if (t) remove(t);
        return t;
    }
};

int main() {
    Task tasks[16];
    for (int i = 0; i < 16; ++i) tasks[i].id = i;
    ReadyList rl;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "ready") {
            int id, p;
            std::cin >> id >> p;
            tasks[id].prio = p;
            rl.insert(&tasks[id]);
        } else if (cmd == "block") {
            int id;
            std::cin >> id;
            rl.remove(&tasks[id]);
        } else if (cmd == "run") {
            Task* t = rl.popFront();
            if (t) std::cout << "run " << t->id << '\n';
            else std::cout << "idle\n";
        } else if (cmd == "show") {
            if (!rl.head) std::cout << "empty";
            for (Task* t = rl.head; t; t = t->next) std::cout << t->id << (t->next ? " " : "");
            std::cout << '\n';
        }
    }
}
```

```hint
Keep a `tail` pointer as well as `head`, so inserting at the end and removing the last task are easy to
get right.
```

```hint
`remove` never searches: relink `t->prev` and `t->next` to each other, and update `head`/`tail` when `t`
was at an end.
```

```checks
mustnot std::list|std::vector|std::map|std::set|\bnew\b :: The links live inside Task: no containers or allocation.
```

```stdin
ready 1 5
ready 2 7
ready 3 5
show
run
show
block 3
show
```

```expected
2 1 3
run 2
1 3
1
```

```stdin
run
show
ready 4 1
ready 5 1
ready 6 9
ready 7 1
block 5
show
block 6
block 7
show
run
run
ready 8 3
ready 9 3
block 9
ready 10 3
show
```

```expected hidden
idle
empty
6 4 7
4
run 4
idle
8 10
```
:::

:::exercise Fixed-size LRU cache {hard}
A sensor gateway caches calibration records: key and value are `uint32_t`. Implement an LRU cache with a
capacity `C` (1 to 64, given at runtime) in fixed arrays sized for 64 entries, with recency kept as a
doubly linked list of **array indices** (no pointers needed, no heap):

- `get K`: if present, mark it most recently used and print its value; otherwise print `miss`.
- `put K V`: insert or update `K` and mark it most recently used. If inserting a new key into a full
  cache, first evict the least recently used entry and print `evict KEY`; otherwise print nothing.

**Input:** `C` then commands; or `gen C Q KEYS SEED` for a stress test: `Q` operations generated with
the starter's `splitmix64`: for each operation draw `r = splitmix64(s)`; the key is `(r >> 8) % KEYS`;
if `r % 3 == 0` it's `put key (r >> 32)`, else `get key`. In gen mode print nothing per operation;
instead print `hits H misses M evictions E sum S` where `S` is the sum of all values returned by hits,
modulo 2^32.

`Q <= 200000`. Linear scan for lookup is acceptable at `C <= 64`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

std::uint64_t splitmix64(std::uint64_t& s) {
    std::uint64_t z = (s += 0x9e3779b97f4a7c15ull);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ull;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebull;
    return z ^ (z >> 31);
}

int main() {
    std::string first;
    std::cin >> first;
    // TODO
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>

std::uint64_t splitmix64(std::uint64_t& s) {
    std::uint64_t z = (s += 0x9e3779b97f4a7c15ull);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ull;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebull;
    return z ^ (z >> 31);
}

class Lru {
    static constexpr int MAX = 64;
    std::uint32_t key_[MAX], val_[MAX];
    int prev_[MAX], next_[MAX];
    int cap_, used_ = 0;
    int head_ = -1, tail_ = -1;   // head = most recent, tail = least recent

    void unlink(int i) {
        if (prev_[i] >= 0) next_[prev_[i]] = next_[i];
        else head_ = next_[i];
        if (next_[i] >= 0) prev_[next_[i]] = prev_[i];
        else tail_ = prev_[i];
    }
    void pushFront(int i) {
        prev_[i] = -1;
        next_[i] = head_;
        if (head_ >= 0) prev_[head_] = i;
        head_ = i;
        if (tail_ < 0) tail_ = i;
    }
    int find(std::uint32_t k) const {
        for (int i = head_; i >= 0; i = next_[i])
            if (key_[i] == k) return i;
        return -1;
    }

public:
    explicit Lru(int cap) : cap_(cap) {}

    bool get(std::uint32_t k, std::uint32_t& v) {
        int i = find(k);
        if (i < 0) return false;
        unlink(i);
        pushFront(i);
        v = val_[i];
        return true;
    }
    // Returns true and sets `evicted` when an entry was evicted.
    bool put(std::uint32_t k, std::uint32_t v, std::uint32_t& evicted) {
        int i = find(k);
        bool ev = false;
        if (i >= 0) {
            unlink(i);
        } else if (used_ < cap_) {
            i = used_++;
        } else {
            i = tail_;
            evicted = key_[i];
            ev = true;
            unlink(i);
        }
        key_[i] = k;
        val_[i] = v;
        pushFront(i);
        return ev;
    }
};

int main() {
    std::string first;
    std::cin >> first;
    if (first == "gen") {
        int c;
        long q;
        std::uint64_t keys, s;
        std::cin >> c >> q >> keys >> s;
        Lru lru(c);
        long hits = 0, misses = 0, evictions = 0;
        std::uint32_t sum = 0;
        for (long i = 0; i < q; ++i) {
            std::uint64_t r = splitmix64(s);
            auto key = static_cast<std::uint32_t>((r >> 8) % keys);
            if (r % 3 == 0) {
                std::uint32_t ev;
                if (lru.put(key, static_cast<std::uint32_t>(r >> 32), ev)) ++evictions;
            } else {
                std::uint32_t v;
                if (lru.get(key, v)) { ++hits; sum += v; }
                else ++misses;
            }
        }
        std::cout << "hits " << hits << " misses " << misses << " evictions " << evictions << " sum " << sum
                  << '\n';
        return 0;
    }
    Lru lru(std::stoi(first));
    std::string cmd;
    while (std::cin >> cmd) {
        std::uint32_t k;
        std::cin >> k;
        if (cmd == "get") {
            std::uint32_t v;
            if (lru.get(k, v)) std::cout << v << '\n';
            else std::cout << "miss\n";
        } else {
            std::uint32_t v, ev;
            std::cin >> v;
            if (lru.put(k, v, ev)) std::cout << "evict " << ev << '\n';
        }
    }
}
```

```hint
Arrays `key[64]`, `val[64]`, `prev[64]`, `next[64]` and indices `head` (most recent) and `tail` (least
recent), with -1 as "null". New entries take the next unused slot; once full, the slot of `tail` is
reused.
```

```hint
`get` and an update `put` both unlink the entry and push it to the front. Updating an existing key never
evicts.
```

```checks
mustnot std::list|std::map|unordered_map|std::vector|\bnew\b|malloc :: Use fixed arrays and index links only.
```

```stdin
2
put 1 100
put 2 200
get 1
put 3 300
get 2
get 3
put 1 111
get 1
```

```expected
100
evict 2
miss
300
111
```

```stdin
1
get 5
put 5 50
put 5 55
get 5
put 6 60
get 5
get 6
```

```expected hidden
miss
55
evict 5
miss
60
```

```stdin
3
put 1 1
put 2 2
put 3 3
get 1
put 4 4
get 2
put 2 22
get 3
get 1
get 4
```

```expected hidden
1
evict 2
miss
evict 3
miss
1
4
```

```stdin
gen 64 200000 100 7
```

```expected hidden
hits 85176 misses 47887 evictions 23908 sum 1114035417
```
:::
