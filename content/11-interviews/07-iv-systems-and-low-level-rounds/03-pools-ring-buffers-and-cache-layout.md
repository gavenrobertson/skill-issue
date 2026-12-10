---
title: Pools, Ring Buffers and Cache-Friendly Layout
summary: Two data structures every low-latency and embedded team asks you to write - a fixed-block memory pool with an intrusive free list and a power-of-two ring buffer with wrapping counters - plus the cache questions that come with them, AoS versus SoA, hot/cold splitting and false sharing.
---

Game engines, trading systems and firmware avoid the general-purpose heap on hot paths: `malloc` takes a
lock or a thread cache lookup, its latency has a long tail, and it fragments memory over days of uptime.
The replacements are simple structures with `O(1)` operations, and interviewers ask you to write them on
the spot. The Systems track's memory-management module builds more allocators in depth; here are the two
that come up most, and the cache questions that follow.

## A fixed-block pool

All blocks have the same size, so there is no fragmentation and no searching. The trick is the **intrusive
free list**: a free block's own bytes store the pointer to the next free block, so the bookkeeping costs no
extra memory.

```cpp run
#include <cstddef>
#include <iostream>
#include <new>

class FixedPool {
public:
    FixedPool(std::size_t blockSize, std::size_t count)
        : blockSize_(blockSize < sizeof(void*) ? sizeof(void*) : blockSize),
          storage_(static_cast<std::byte*>(::operator new(blockSize_ * count))) {
        for (std::size_t i = count; i-- > 0;) push(storage_ + i * blockSize_);   // block 0 ends up on top
    }
    ~FixedPool() { ::operator delete(storage_); }
    FixedPool(const FixedPool&) = delete;
    FixedPool& operator=(const FixedPool&) = delete;

    void* allocate() {
        if (!head_) return nullptr;            // or throw std::bad_alloc
        Node* n = head_;
        head_ = n->next;
        return n;
    }
    void deallocate(void* p) { push(static_cast<std::byte*>(p)); }
    std::size_t index(void* p) const { return (static_cast<std::byte*>(p) - storage_) / blockSize_; }

private:
    struct Node { Node* next; };
    void push(std::byte* p) { head_ = ::new (p) Node{head_}; }

    std::size_t blockSize_;
    std::byte* storage_;
    Node* head_ = nullptr;
};

int main() {
    FixedPool pool(24, 3);
    void* a = pool.allocate();
    void* b = pool.allocate();
    std::cout << "a=" << pool.index(a) << " b=" << pool.index(b) << '\n';
    pool.deallocate(a);
    void* c = pool.allocate();                 // LIFO: the block just freed comes back first (warm in cache)
    void* d = pool.allocate();
    void* e = pool.allocate();                 // exhausted
    std::cout << "c=" << pool.index(c) << " d=" << pool.index(d) << " e=" << (e ? "block" : "nullptr") << '\n';
}
```

```output
a=0 b=1
c=0 d=2 e=nullptr
```

Points interviewers probe:

- **Alignment:** blocks must be a multiple of the strictest alignment you'll store; `::operator new`
  returns memory aligned for any fundamental type, and the block size keeps each block aligned.
- **LIFO reuse** is deliberate: the most recently freed block is the most likely to still be in cache.
- **Double free** silently corrupts the list (the block appears twice and gets handed out twice). Debug
  builds keep an "allocated" bitmap and check it; the exercise below does exactly that.
- **Thread safety:** a mutex, a per-thread pool, or a lock-free stack (which brings the ABA problem).

## A ring buffer with wrapping counters

A fixed-capacity FIFO over an array. The clean implementation keeps two **unsigned counters that only ever
increase**: `head` (items ever popped) and `tail` (items ever pushed). Then:

- `size = tail - head`, which is correct even after the counters wrap around `2^32`, because unsigned
  subtraction is modular;
- empty is `size == 0`, full is `size == capacity`: no wasted slot and no extra flag;
- with a **power-of-two** capacity the slot is `counter & (capacity - 1)`, a single AND instead of a
  division.

The common buggy alternatives wrap `head` and `tail` at `capacity` themselves and then can't tell full from
empty (both have `head == tail`), or compute the size with signed arithmetic. The single-producer
single-consumer version becomes lock-free by making the two counters atomics: the producer only writes
`tail` (release), the consumer only writes `head` (release), each reads the other's with acquire.

## Cache-friendly layout

A cache line is **64 bytes** on x86-64 and most ARM cores; memory moves in whole lines. So the cost of a
loop is roughly the number of distinct lines it touches, and layout decides that number.

**AoS vs SoA.** An array of structs (`struct Particle { float x, y, z, vx, vy, vz, mass, ttl; }`, 32 bytes)
is natural, but a loop that only reads `x` still drags every particle's other 28 bytes through the cache. A
struct of arrays (`std::vector<float> x, y, ...`) makes that loop read only `x`'s bytes, and it vectorizes
trivially. The general move is **hot/cold splitting**: keep the fields the hot loop touches together, and
move the rest elsewhere.

```cpp run
#include <iostream>

int main() {
    const long n = 1'000'000, line = 64;
    const long aosStride = 32;                    // bytes per particle in the AoS layout
    long aosLines = n * aosStride / line;         // reading x pulls in every line of the array
    long soaLines = n * 4 / line;                 // reading x touches only the x array
    std::cout << "lines touched to sum x: AoS " << aosLines << ", SoA " << soaLines << '\n';
}
```

```output
lines touched to sum x: AoS 500000, SoA 62500
```

**False sharing.** Two threads that write **different** variables located on the **same cache line**
slow each other down as if they shared data: each write needs the line in exclusive state, so the line
ping-pongs between the cores' caches. Classic case: an array of per-thread counters
`long counters[8]`, all within one line. The fix is to give each hot, independently written variable its own
line: `struct alignas(64) PaddedCounter { long value; };` (`sizeof` is then 64), or
`std::hardware_destructive_interference_size` from `<new>`. (GCC warns when you use that constant in a
header, because its value may differ between compiler flags, which would change the ABI; many codebases just
write 64.) Read-mostly data shared by all threads is fine on one line: it's **writes** that cause the
traffic.

:::quiz
Eight threads each increment their own element of `std::atomic<long> counters[8]` in a tight loop. Adding
`alignas(64)` to a wrapper struct around each counter makes the program several times faster. Why?

- [ ] Aligned atomics use a faster instruction
- [x] The counters shared one or two cache lines, so every increment invalidated the line in the other
  cores' caches (false sharing)
- [ ] Padding lets the compiler vectorize the increments
- [ ] Unaligned atomics are emulated with a lock

Eight 8-byte counters fit in one 64-byte line. Each core's write needs exclusive ownership of the line, so
it bounces between cores. One counter per line removes the contention.
:::

:::quiz
A ring buffer uses `std::uint32_t head, tail` that only increase, and capacity 8. After a long run,
`tail = 3` (it wrapped) and `head = 4294967293`. How many items are in the buffer?

- [ ] It's corrupted: `tail < head`
- [x] 6
- [ ] 4294967290
- [ ] 2

`tail - head` in unsigned 32-bit arithmetic is `3 - 4294967293 mod 2^32 = 6`. That is why the counters
never need resetting, as long as the capacity divides `2^32` (a power of two).
:::

:::exercise Fixed-block pool with double-free detection {medium}
Implement `FixedPool(blockSize, count)` over one contiguous allocation, with an intrusive LIFO free list.
Initially the free list hands out blocks in index order `0, 1, 2, ...`. `allocate()` returns a pointer or
`nullptr` when exhausted; `deallocate(p)` returns `false` (and changes nothing) if `p` is not the start of a
currently allocated block of this pool: a double free, a pointer into the middle of a block, or a foreign
pointer. Keep one bit (or byte) per block to know which are allocated. All operations `O(1)`.

**Input:** first line `pool BLOCKSIZE COUNT` (`BLOCKSIZE` is a multiple of 8, at least 8). Then commands:

- `alloc NAME`: prints `NAME -> block K` or `NAME -> out of memory`
- `free NAME`: frees the block `NAME` was given; prints `freed block K` or `rejected`
- `freeoff NAME OFF`: tries to free `NAME`'s pointer plus `OFF` bytes; prints `freed block K` or `rejected`
- `freeforeign`: tries to free a pointer to a local variable; prints `freed ...` or `rejected`
- `stats`: `used U free F`

A name that was given `out of memory` holds a null pointer; freeing it prints `rejected`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <map>
#include <new>
#include <string>

class FixedPool {
public:
    FixedPool(std::size_t blockSize, std::size_t count) : blockSize_(blockSize), count_(count) {}
    void* allocate() { return nullptr; }
    bool deallocate(void*) { return false; }
    std::size_t index(void*) const { return 0; }
    std::size_t used() const { return 0; }
    std::size_t capacity() const { return count_; }

private:
    std::size_t blockSize_, count_;
};

int main() {
    std::string word;
    std::size_t blockSize, count;
    std::cin >> word >> blockSize >> count;
    FixedPool pool(blockSize, count);
    std::map<std::string, void*> names;
    std::string cmd;
    auto tryFree = [&](void* p) {
        std::size_t k = p ? pool.index(p) : 0;
        if (p && pool.deallocate(p)) std::cout << "freed block " << k << '\n';
        else std::cout << "rejected\n";
    };
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::string n; std::cin >> n;
            void* p = pool.allocate();
            names[n] = p;
            if (p) std::cout << n << " -> block " << pool.index(p) << '\n';
            else std::cout << n << " -> out of memory\n";
        } else if (cmd == "free") {
            std::string n; std::cin >> n;
            tryFree(names[n]);
        } else if (cmd == "freeoff") {
            std::string n; std::size_t off; std::cin >> n >> off;
            void* p = names[n];
            tryFree(p ? static_cast<std::byte*>(p) + off : nullptr);
        } else if (cmd == "freeforeign") {
            long local = 0;
            tryFree(&local);
        } else if (cmd == "stats") {
            std::cout << "used " << pool.used() << " free " << pool.capacity() - pool.used() << '\n';
        }
    }
}
```

```cpp solution
#include <cstddef>
#include <functional>
#include <iostream>
#include <map>
#include <new>
#include <string>
#include <vector>

class FixedPool {
public:
    FixedPool(std::size_t blockSize, std::size_t count)
        : blockSize_(blockSize), count_(count),
          storage_(static_cast<std::byte*>(::operator new(blockSize * count))), allocated_(count, 0) {
        for (std::size_t i = count; i-- > 0;) push(storage_ + i * blockSize_);
    }
    ~FixedPool() { ::operator delete(storage_); }
    FixedPool(const FixedPool&) = delete;
    FixedPool& operator=(const FixedPool&) = delete;

    void* allocate() {
        if (!head_) return nullptr;
        Node* n = head_;
        head_ = n->next;
        allocated_[index(n)] = 1;
        ++used_;
        return n;
    }

    bool deallocate(void* p) {
        auto* b = static_cast<std::byte*>(p);
        std::less<> before;   // total order even for pointers into unrelated objects
        if (!p || before(b, storage_) || !before(b, storage_ + blockSize_ * count_)) return false;
        std::size_t offset = static_cast<std::size_t>(b - storage_);
        if (offset % blockSize_ != 0) return false;        // middle of a block
        std::size_t k = offset / blockSize_;
        if (!allocated_[k]) return false;                  // double free
        allocated_[k] = 0;
        --used_;
        push(b);
        return true;
    }

    std::size_t index(void* p) const { return static_cast<std::size_t>(static_cast<std::byte*>(p) - storage_) / blockSize_; }
    std::size_t used() const { return used_; }
    std::size_t capacity() const { return count_; }

private:
    struct Node { Node* next; };
    void push(std::byte* p) { head_ = ::new (static_cast<void*>(p)) Node{head_}; }

    std::size_t blockSize_, count_;
    std::byte* storage_;
    std::vector<unsigned char> allocated_;
    Node* head_ = nullptr;
    std::size_t used_ = 0;
};

int main() {
    std::string word;
    std::size_t blockSize, count;
    std::cin >> word >> blockSize >> count;
    FixedPool pool(blockSize, count);
    std::map<std::string, void*> names;
    std::string cmd;
    auto tryFree = [&](void* p) {
        std::size_t k = p ? pool.index(p) : 0;
        if (p && pool.deallocate(p)) std::cout << "freed block " << k << '\n';
        else std::cout << "rejected\n";
    };
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::string n; std::cin >> n;
            void* p = pool.allocate();
            names[n] = p;
            if (p) std::cout << n << " -> block " << pool.index(p) << '\n';
            else std::cout << n << " -> out of memory\n";
        } else if (cmd == "free") {
            std::string n; std::cin >> n;
            tryFree(names[n]);
        } else if (cmd == "freeoff") {
            std::string n; std::size_t off; std::cin >> n >> off;
            void* p = names[n];
            tryFree(p ? static_cast<std::byte*>(p) + off : nullptr);
        } else if (cmd == "freeforeign") {
            long local = 0;
            tryFree(&local);
        } else if (cmd == "stats") {
            std::cout << "used " << pool.used() << " free " << pool.capacity() - pool.used() << '\n';
        }
    }
}
```

```hint
Build the free list by pushing blocks from the **last** to the first, so block 0 is on top. A free
block's first bytes hold a `Node { Node* next; }`; allocation pops the head, deallocation pushes.
```

```hint
Validate before pushing: inside the pool's range (compare with `std::less<>` to be safe with foreign
pointers), offset a multiple of the block size, and currently marked allocated. Only then clear the mark
and push.
```

```checks
mustnot \bmalloc\s*\(|\bnew\s+\w+\s*\[ :: Carve the blocks out of one ::operator new allocation.
```

```stdin
pool 16 3
alloc a
alloc b
alloc c
alloc d
free b
alloc e
stats
free a
free a
stats
```

```expected
a -> block 0
b -> block 1
c -> block 2
d -> out of memory
freed block 1
e -> block 1
used 3 free 0
freed block 0
rejected
used 2 free 1
```

```stdin
pool 32 4
alloc x
alloc y
freeoff y 8
freeoff y 32
freeforeign
free y
free x
alloc z
alloc w
free nobody
stats
```

```expected hidden
x -> block 0
y -> block 1
rejected
rejected
rejected
freed block 1
freed block 0
z -> block 0
w -> block 1
rejected
used 2 free 2
```
:::

:::exercise Ring buffer with wrapping counters {medium}
Implement `RingBuffer<T, N>` (`N` a power of two) with `std::uint32_t` counters `head` and `tail` that
only ever increase (and wrap around `2^32`): `push` (returns `false` when full), `pop` (returns
`std::optional<T>`), `front`, `size`, `empty`, `full`. Index the array with `counter & (N - 1)`.

To test the wrap-around, the harness can start both counters at any value.

**Input:** first line `start S` (initial value of both counters, `0 <= S < 2^32`). Then commands:
`push X`, `pop`, `front`, `size`, `counters`. The buffer is `RingBuffer<int, 4>`.

**Output:** `push X` prints `ok` or `full`; `pop` prints the value or `empty`; `front` prints the value
or `empty`; `size` prints the size; `counters` prints `head H tail T`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <optional>
#include <string>

template <class T, std::size_t N>
class RingBuffer {
public:
    explicit RingBuffer(std::uint32_t start) : head_(start), tail_(start) {}
    bool push(const T& x) {
        if (size() == N) return false;
        data_[tail_ % N] = x;
        ++tail_;
        return true;
    }
    std::optional<T> pop() {
        if (size() == 0) return std::nullopt;
        return data_[head_++ % N];
    }
    std::optional<T> front() const { return size() ? std::optional<T>(data_[head_ % N]) : std::nullopt; }
    std::size_t size() const { return tail_ >= head_ ? tail_ - head_ : 0; }   // breaks after wrap-around
    std::uint32_t head() const { return head_; }
    std::uint32_t tail() const { return tail_; }

private:
    T data_[N]{};
    std::uint32_t head_, tail_;
};

int main() {
    std::string cmd;
    std::uint32_t start;
    std::cin >> cmd >> start;
    RingBuffer<int, 4> rb(start);
    while (std::cin >> cmd) {
        if (cmd == "push") { int x; std::cin >> x; std::cout << (rb.push(x) ? "ok" : "full") << '\n'; }
        else if (cmd == "pop") { auto v = rb.pop(); if (v) std::cout << *v << '\n'; else std::cout << "empty\n"; }
        else if (cmd == "front") { auto v = rb.front(); if (v) std::cout << *v << '\n'; else std::cout << "empty\n"; }
        else if (cmd == "size") std::cout << rb.size() << '\n';
        else if (cmd == "counters") std::cout << "head " << rb.head() << " tail " << rb.tail() << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <optional>
#include <string>

template <class T, std::size_t N>
class RingBuffer {
    static_assert(N > 0 && (N & (N - 1)) == 0, "capacity must be a power of two");
    static constexpr std::uint32_t kMask = static_cast<std::uint32_t>(N - 1);

public:
    explicit RingBuffer(std::uint32_t start) : head_(start), tail_(start) {}
    bool push(const T& x) {
        if (full()) return false;
        data_[tail_ & kMask] = x;
        ++tail_;                       // unsigned: wraps modulo 2^32, which is fine
        return true;
    }
    std::optional<T> pop() {
        if (empty()) return std::nullopt;
        T v = data_[head_ & kMask];
        ++head_;
        return v;
    }
    std::optional<T> front() const { return empty() ? std::nullopt : std::optional<T>(data_[head_ & kMask]); }
    std::size_t size() const { return static_cast<std::uint32_t>(tail_ - head_); }   // modular difference
    bool empty() const { return tail_ == head_; }
    bool full() const { return size() == N; }
    std::uint32_t head() const { return head_; }
    std::uint32_t tail() const { return tail_; }

private:
    T data_[N]{};
    std::uint32_t head_, tail_;
};

int main() {
    std::string cmd;
    std::uint32_t start;
    std::cin >> cmd >> start;
    RingBuffer<int, 4> rb(start);
    while (std::cin >> cmd) {
        if (cmd == "push") { int x; std::cin >> x; std::cout << (rb.push(x) ? "ok" : "full") << '\n'; }
        else if (cmd == "pop") { auto v = rb.pop(); if (v) std::cout << *v << '\n'; else std::cout << "empty\n"; }
        else if (cmd == "front") { auto v = rb.front(); if (v) std::cout << *v << '\n'; else std::cout << "empty\n"; }
        else if (cmd == "size") std::cout << rb.size() << '\n';
        else if (cmd == "counters") std::cout << "head " << rb.head() << " tail " << rb.tail() << '\n';
    }
}
```

```hint
`tail - head` computed in `std::uint32_t` is the number of items even when `tail` has wrapped past zero
and `head` hasn't. Don't compare the counters with `<` or `>=`.
```

```hint
Because `N` divides `2^32`, `counter & (N - 1)` keeps selecting the right slot across the wrap.
```

```checks
must &\s*\(?\s*N\s*-\s*1|kMask|mask :: Index with a power-of-two mask.
```

```stdin
start 0
push 1
push 2
pop
push 3
size
front
counters
```

```expected
ok
ok
1
ok
2
2
head 1 tail 3
```

```stdin
start 4294967294
push 10
push 20
push 30
push 40
push 50
size
counters
pop
pop
pop
size
pop
pop
counters
```

```expected
ok
ok
ok
ok
full
4
head 4294967294 tail 2
10
20
30
1
40
empty
head 2 tail 2
```

```stdin
start 4294967295
push 7
counters
front
size
pop
front
push 8
push 9
pop
counters
```

```expected hidden
ok
head 4294967295 tail 0
7
1
7
empty
ok
ok
8
head 1 tail 2
```
:::
