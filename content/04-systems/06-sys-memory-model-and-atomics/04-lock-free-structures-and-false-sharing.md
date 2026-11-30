---
title: Lock-Free Structures, ABA and False Sharing
summary: A single-producer/single-consumer ring buffer with acquire/release indices, the Treiber stack, why lock-free pop is hard (use-after-free and the ABA problem) and how tagged indices fix it, and how false sharing silently serializes "independent" counters.
---

## The SPSC ring buffer

When exactly **one** thread produces and **one** thread consumes, you can pass data between them with no
locks and no CAS at all, just two indices with acquire/release. This *single-producer/single-consumer*
(SPSC) queue is the workhorse of audio engines, network stacks and loggers.

Design:

- A fixed array of `N` slots, with `N` a **power of two** so that `counter & (N - 1)` replaces the slower
  `counter % N`.
- `tail_`: how many items were ever pushed (written only by the producer).
- `head_`: how many items were ever popped (written only by the consumer).
- The counters only grow; `tail_ - head_` is the number of items inside (unsigned arithmetic makes this
  correct even when the counters wrap around).

The synchronization is two message-passing pairs:

- The producer writes the slot, **then** publishes `tail_` with a release store. The consumer acquires
  `tail_`, so it sees the slot's contents.
- The consumer reads the slot, **then** publishes `head_` with a release store. The producer acquires
  `head_` before reusing the slot, so it never overwrites an item that's still being read.

```cpp run
#include <array>
#include <atomic>
#include <cstddef>
#include <iostream>
#include <optional>
#include <thread>

template <typename T, std::size_t N>
class SpscRing {
    static_assert(N > 0 && (N & (N - 1)) == 0, "capacity must be a power of two");
public:
    bool try_push(const T& v) {                        // producer thread only
        const std::size_t tail = tail_.load(std::memory_order_relaxed);   // our own variable
        const std::size_t head = head_.load(std::memory_order_acquire);   // consumer's progress
        if (tail - head == N) return false;            // full
        slots_[tail & (N - 1)] = v;
        tail_.store(tail + 1, std::memory_order_release);   // publish the slot
        return true;
    }
    std::optional<T> try_pop() {                       // consumer thread only
        const std::size_t head = head_.load(std::memory_order_relaxed);
        const std::size_t tail = tail_.load(std::memory_order_acquire);
        if (head == tail) return std::nullopt;         // empty
        T v = slots_[head & (N - 1)];
        head_.store(head + 1, std::memory_order_release);   // free the slot
        return v;
    }
private:
    alignas(64) std::atomic<std::size_t> head_{0};     // separate cache lines: see "false sharing"
    alignas(64) std::atomic<std::size_t> tail_{0};
    std::array<T, N> slots_{};
};

int main() {
    SpscRing<int, 8> ring;
    long long sum = 0;
    int received = 0;
    std::thread consumer([&] {
        while (received < 100000) {
            if (auto v = ring.try_pop()) {
                sum += *v;
                ++received;
            } else {
                std::this_thread::yield();              // empty: let the producer run
            }
        }
    });
    for (int i = 1; i <= 100000; ++i)
        while (!ring.try_push(i)) std::this_thread::yield();   // full: wait for the consumer
    consumer.join();
    std::cout << received << " items, sum " << sum << '\n';
}
```

```output
100000 items, sum 5000050000
```

Why it's correct with only two loads and a store per operation:

- Each index has a **single writer**, so plain load + store (no CAS) is enough to update it; the owner
  can even read its own index with `relaxed`.
- Slots are never accessed by both threads at once: the producer only writes slots in `[tail, head + N)`,
  the consumer only reads slots in `[head, tail)`, and the acquire/release pairs make sure each side sees
  the other's latest progress before touching a slot.

> **Tip:** Production SPSC queues add one more trick: the producer keeps a **cached copy** of `head_` and
> only reloads the atomic when the cached value says the queue is full (and vice versa for the consumer).
> Most operations then touch no cache line owned by the other thread at all.

## The Treiber stack

With several producers, a simple lock-free structure is the **Treiber stack**: a singly linked list whose
`head` is an atomic pointer. Push is a CAS loop:

```cpp
struct Node { int value; Node* next; };
std::atomic<Node*> head{nullptr};

void push(int v) {
    Node* n = new Node{v, head.load(std::memory_order_relaxed)};
    while (!head.compare_exchange_weak(n->next, n,                  // on failure, n->next = current head
                                       std::memory_order_release,   // publish n's contents
                                       std::memory_order_relaxed)) {
    }
}
```

Push is completely safe: the new node is private until the CAS publishes it.

### Why pop is hard

The obvious pop is broken in two different ways:

```cpp
Node* pop() {   // BROKEN
    Node* old = head.load(std::memory_order_acquire);
    while (old && !head.compare_exchange_weak(old, old->next)) { }   // (1) reads old->next
    return old;   // caller deletes it later
}
```

1. **Use-after-free.** Between loading `old` and reading `old->next`, another thread may pop `old` and
   `delete` it. Reading `old->next` then reads freed memory.
2. **The ABA problem.** Suppose the stack is `A -> B -> C`. Thread 1 loads `old = A` and `old->next = B`,
   and is preempted before its CAS. Thread 2 pops `A`, pops `B` (deletes it), then pushes a new node that
   the allocator happens to place **at A's old address**. The stack is now `A' -> C`. Thread 1 resumes:
   its CAS compares `head` with `A`, and it matches (same address!), so it installs `B`, a freed node, as
   the new head. The value went A, then something else, then A again, and CAS can't tell.

CAS compares **bits**, not history. Any lock-free algorithm that reuses memory (or values) has to deal with
ABA. The standard fixes:

| Technique | Idea |
| --- | --- |
| **tagged pointers / version counters** | store a counter next to the pointer and increment it on every change; the CAS compares both, so `A` with tag 5 doesn't match `A` with tag 7 |
| **hazard pointers** | a thread announces "I'm reading node X" in a shared slot; nodes are only freed when no slot names them (C++26 adds `std::hazard_pointer`) |
| **epoch-based reclamation / RCU** | freed nodes wait until every thread has passed a quiescent point (C++26 adds `std::rcu`) |
| **never free nodes** | recycle them through a pool, which still needs tags against ABA |

### A tagged, index-based stack

A portable way to get tags: keep nodes in a fixed pool, refer to them by a 32-bit **index** instead of a
pointer, and pack `index` and a 32-bit `tag` into one 64-bit atomic, which x86-64 can CAS natively.
Nodes are never freed (they go back to a free list in the same pool), which solves use-after-free, and the
tag solves ABA:

```cpp run
#include <atomic>
#include <cstdint>
#include <iostream>
#include <thread>
#include <vector>

class TaggedStack {
public:
    // A stack of node indices; 0 means "null". The pool is shared with other stacks.
    struct Node {
        std::atomic<std::uint32_t> next{0};   // atomic: a stale reader may load it while it's rewritten
        int value = 0;
    };

    explicit TaggedStack(std::vector<Node>& pool) : pool_(pool) {}

    void push(std::uint32_t idx) {
        std::uint64_t old = head_.load(std::memory_order_relaxed);
        for (;;) {
            pool_[idx].next.store(index(old), std::memory_order_relaxed);
            const std::uint64_t desired = pack(idx, tag(old) + 1);   // new tag on every change
            if (head_.compare_exchange_weak(old, desired, std::memory_order_release, std::memory_order_relaxed))
                return;
        }
    }

    std::uint32_t pop() {   // returns 0 if empty
        std::uint64_t old = head_.load(std::memory_order_acquire);
        for (;;) {
            const std::uint32_t idx = index(old);
            if (idx == 0) return 0;
            const std::uint32_t next = pool_[idx].next.load(std::memory_order_relaxed);   // may be stale...
            const std::uint64_t desired = pack(next, tag(old) + 1);
            if (head_.compare_exchange_weak(old, desired, std::memory_order_acquire, std::memory_order_acquire))
                return idx;   // ...but then the tag has changed and this CAS fails
        }
    }

private:
    static std::uint64_t pack(std::uint32_t idx, std::uint32_t tag) { return (std::uint64_t{tag} << 32) | idx; }
    static std::uint32_t index(std::uint64_t v) { return static_cast<std::uint32_t>(v); }
    static std::uint32_t tag(std::uint64_t v) { return static_cast<std::uint32_t>(v >> 32); }

    std::vector<Node>& pool_;
    std::atomic<std::uint64_t> head_{0};
};

int main() {
    const int threads = 4, per_thread = 2000;
    std::vector<TaggedStack::Node> pool(threads * per_thread + 1);   // node 0 is the null sentinel
    TaggedStack free_list(pool), stack(pool);
    for (std::uint32_t i = 1; i < pool.size(); ++i) free_list.push(i);

    std::vector<long long> popped_sum(threads, 0);
    std::vector<std::thread> ts;
    for (int t = 0; t < threads; ++t)
        ts.emplace_back([&, t] {
            for (int round = 0; round < 3; ++round) {             // push and pop, reusing nodes
                for (int i = 1; i <= per_thread; ++i) {
                    std::uint32_t n = free_list.pop();            // "allocate"
                    pool[n].value = i;
                    stack.push(n);
                }
                for (int i = 0; i < per_thread; ++i) {
                    std::uint32_t n = stack.pop();
                    popped_sum[t] += pool[n].value;
                    free_list.push(n);                            // "free": recycled, never deleted
                }
            }
        });
    for (auto& th : ts) th.join();
    long long total = 0;
    for (long long s : popped_sum) total += s;
    std::cout << "popped sum " << total << " (expected " << 3LL * threads * per_thread * (per_thread + 1) / 2
              << ")\n";
}
```

```output
popped sum 24012000 (expected 24012000)
```

A 32-bit tag can in theory wrap around back to the same value while a thread is preempted (after 4
billion operations), so the protection is probabilistic, but with astronomically good odds. Writing
`pool[n].value` without atomics is safe because the node belongs to exactly one thread between a
successful pop and the next push, and those CASes are acquire/release.

:::quiz
Thread 1 is in `pop()` of the naive pointer-based Treiber stack, holding `old = A` and `next = B`. Which
sequence by other threads makes thread 1's CAS succeed **and corrupt** the stack?

- [ ] Another thread pushes `C`.
- [ ] Another thread pops `A`.
- [x] Another thread pops `A`, pops `B`, frees `B`, and pushes a new node that reuses `A`'s address.
- [ ] Another thread pops `A` and pushes it back immediately, without popping `B`.

If only `C` was pushed, the head is `C` and the CAS fails. If `A` was popped, the CAS fails. If `A` was
pushed back unchanged, `A->next` is still `B` and the CAS installs the correct head (harmless ABA). Only
when the head returns to `A` while `B` is gone does the stale `next` corrupt the stack.
:::

## False sharing

Caches don't move bytes, they move **cache lines** (64 bytes on x86 and most ARM; 128 on Apple M-series).
To write a line, a core needs exclusive ownership of it. If two cores write two **different** variables
that happen to share a line, the line bounces between their caches on every write, and the "independent"
updates run about as slowly as if they were contended on one variable. That's **false sharing**.

```cpp run
#include <atomic>
#include <chrono>
#include <iostream>
#include <thread>
#include <vector>

struct Packed {
    std::atomic<long long> value{0};            // 8 bytes: 8 counters share one line
};
struct alignas(64) Padded {
    std::atomic<long long> value{0};            // each counter gets its own line
};

template <typename Counter>
long long run(int threads) {
    std::vector<Counter> counters(threads);
    auto start = std::chrono::steady_clock::now();
    std::vector<std::thread> ts;
    for (int t = 0; t < threads; ++t)
        ts.emplace_back([&counters, t] {
            for (int i = 0; i < 2'000'000; ++i) counters[t].value.fetch_add(1, std::memory_order_relaxed);
        });
    for (auto& th : ts) th.join();
    return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - start).count();
}

int main() {
    std::cout << "sizeof(Packed) = " << sizeof(Packed) << ", sizeof(Padded) = " << sizeof(Padded) << '\n';
    std::cout << "packed: " << run<Packed>(4) << " ms\n";
    std::cout << "padded: " << run<Padded>(4) << " ms\n";
}
```

Your numbers will differ (and on a single core there's no difference at all), but on a multi-core machine
the padded version is typically several times faster, even though both do exactly the same work.

Fixes:

- **Pad and align** hot per-thread data to the cache line size: `struct alignas(64) Slot { ... };`. Since
  C++17, `std::vector` allocates over-aligned types correctly.
- **Accumulate locally** and write the shared slot once at the end (what every example in the previous
  module did).
- `std::hardware_destructive_interference_size` (in `<new>`, C++17) names the line size for you, but GCC
  warns when it's used in a way that could change the ABI between compiler flags, so many projects just use
  `64` (or `128` for Apple silicon).

Also keep **read-mostly** data away from frequently **written** data: a lock's state and the data it
protects being on the same line is fine (they're used together), but a frequently incremented
statistics counter next to a read-only configuration pointer slows down every reader.

:::exercise Ring buffer index arithmetic {medium}
Before building a concurrent ring buffer, get the index arithmetic right. Implement a single-threaded
ring buffer of `int` with a power-of-two capacity, using two **`std::uint32_t` counters** `head` and
`tail` that only ever increase (and wrap around after `2^32 - 1`), exactly like the SPSC queue: size is
`tail - head`, the slot of counter `c` is `c & (capacity - 1)`.

Both counters start at a given value `start`, so the tests can check that your code survives the
wrap-around.

**Input:** `capacity start` (`capacity` a power of two, `1 <= capacity <= 1024`;
`0 <= start <= 4294967295`), then commands until end of input:

| Command | Output |
| --- | --- |
| `push x` | `full` if full, otherwise nothing |
| `pop` | the oldest value, or `empty` |
| `size` | the current number of items |

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::uint32_t capacity, start;
    std::cin >> capacity >> start;
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

class Ring {
public:
    Ring(std::uint32_t capacity, std::uint32_t start)
        : slots_(capacity), mask_(capacity - 1), head_(start), tail_(start) {}
    bool push(int v) {
        if (size() == slots_.size()) return false;
        slots_[tail_ & mask_] = v;
        ++tail_;   // wraps from 4294967295 to 0: unsigned arithmetic is modular
        return true;
    }
    bool pop(int& out) {
        if (head_ == tail_) return false;
        out = slots_[head_ & mask_];
        ++head_;
        return true;
    }
    std::uint32_t size() const { return tail_ - head_; }   // correct even after tail_ wrapped
private:
    std::vector<int> slots_;
    std::uint32_t mask_, head_, tail_;
};

int main() {
    std::uint32_t capacity, start;
    std::cin >> capacity >> start;
    Ring ring(capacity, start);
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            int x;
            std::cin >> x;
            if (!ring.push(x)) std::cout << "full\n";
        } else if (cmd == "pop") {
            int v;
            if (ring.pop(v)) std::cout << v << '\n';
            else std::cout << "empty\n";
        } else if (cmd == "size") {
            std::cout << ring.size() << '\n';
        }
    }
}
```

```hint
Never compare the counters with `<` or `>=`: after `tail` wraps to a small number it's "less than"
`head`. Only use `tail - head` (the size) and `head == tail` (empty).
```

```hint
Keep the counters as `std::uint32_t`. In `int` arithmetic, overflow would be undefined behavior; in
unsigned arithmetic, it's well-defined wrap-around modulo `2^32`.
```

```stdin
4 0
push 1
push 2
size
pop
push 3
push 4
push 5
push 6
size
pop
pop
pop
pop
pop
```

```expected
2
1
full
4
2
3
4
5
empty
```

```stdin
2 4294967294
push 10
push 20
push 30
size
pop
push 40
size
pop
pop
size
```

```expected
full
2
10
2
20
40
0
```

```stdin
1 4294967295
pop
push 7
push 8
size
pop
push 9
pop
size
```

```expected hidden
empty
full
1
7
9
0
```

```stdin
8 4294967290
push 1
push 2
push 3
push 4
push 5
push 6
push 7
push 8
push 9
size
pop
pop
push 10
push 11
size
pop
pop
pop
pop
pop
pop
pop
pop
pop
```

```expected hidden
full
8
1
2
8
3
4
5
6
7
8
10
11
empty
```

```checks
must uint32_t :: Use std::uint32_t counters so the tests exercise wrap-around.
```
:::

:::exercise Lock-free push, ordered drain {medium}
Implement the push half of a Treiber stack (`std::atomic<Node*> head`, a CAS loop, release on success)
and let `T` threads push concurrently. Thread `t` pushes the values given on input line `t`, in order.
After joining, pop everything **single-threaded** (no concurrency, so a plain walk is fine), delete the
nodes, and check the result:

- the number of nodes and their sum,
- that for every thread, its values appear in **reverse** push order (a stack is LIFO, and a thread's own
  pushes are ordered by its own CASes, however the threads interleave).

Each value is tagged with its thread id so you can check the order.

**Input:** `T` (`1 <= T <= 8`), then `T` lines, each `k` followed by `k` integers.
**Output:** `nodes N sum S`, then `per-thread order ok` (or `per-thread order broken`).

```cpp starter
#include <atomic>
#include <iostream>
#include <thread>
#include <vector>

struct Node {
    int thread;
    long long value;
    Node* next;
};

int main() {
}
```

```cpp solution
#include <atomic>
#include <cstddef>
#include <iostream>
#include <thread>
#include <vector>

struct Node {
    int thread;
    long long value;
    Node* next;
};

std::atomic<Node*> head{nullptr};

void push(int thread, long long value) {
    Node* n = new Node{thread, value, head.load(std::memory_order_relaxed)};
    while (!head.compare_exchange_weak(n->next, n, std::memory_order_release, std::memory_order_relaxed)) {
    }
}

int main() {
    int T;
    std::cin >> T;
    std::vector<std::vector<long long>> lists(T);
    for (auto& l : lists) {
        std::size_t k;
        std::cin >> k;
        l.resize(k);
        for (auto& x : l) std::cin >> x;
    }

    std::vector<std::thread> ts;
    for (int t = 0; t < T; ++t)
        ts.emplace_back([&lists, t] {
            for (long long v : lists[t]) push(t, v);
        });
    for (auto& th : ts) th.join();

    // single-threaded from here on
    std::vector<std::vector<long long>> seen(T);
    long long nodes = 0, sum = 0;
    for (Node* n = head.load(std::memory_order_acquire); n;) {
        Node* next = n->next;
        ++nodes;
        sum += n->value;
        seen[n->thread].push_back(n->value);
        delete n;
        n = next;
    }
    head.store(nullptr);

    bool ok = true;
    for (int t = 0; t < T; ++t) {
        std::vector<long long> expected(lists[t].rbegin(), lists[t].rend());
        if (seen[t] != expected) ok = false;
    }
    std::cout << "nodes " << nodes << " sum " << sum << "\nper-thread order " << (ok ? "ok" : "broken") << '\n';
}
```

```hint
`head.compare_exchange_weak(n->next, n, ...)` is the whole loop body: on failure it stores the current
head into `n->next`, which is exactly what the next attempt needs.
```

```hint
Draining after `join()` is single-threaded, so walking the list with plain pointer reads is safe (the
joins synchronize with every push).
```

```stdin
2
3 1 2 3
2 10 20
```

```expected
nodes 5 sum 36
per-thread order ok
```

```stdin
3
0
1 -5
0
```

```expected
nodes 1 sum -5
per-thread order ok
```

```stdin
4
5 1 1 1 1 1
5 2 2 2 2 2
5 3 3 3 3 3
5 1000000000000 0 0 0 -1
```

```expected hidden
nodes 20 sum 1000000000029
per-thread order ok
```

```checks
must compare_exchange_(weak|strong) :: Push with a compare-exchange loop.
mustnot std::mutex :: Keep the push lock-free.
must delete :: Free the nodes after draining.
```
:::

:::exercise Padded per-thread counters {medium}
Count how often each of several letters occurs in a text, with **one thread per letter**. Each thread
scans the whole text and increments **its own** counter in a shared `std::vector` of counters, on every
match (deliberately not accumulating locally, so the counters really are hammered).

To avoid false sharing, make the counter type `struct alignas(64) Counter { long long value = 0; };` and
check with `static_assert` that its size is 64. Also print the distance in bytes between two adjacent
counters in the vector, to show they're on different cache lines.

**Input:** a line with the letters (2 to 8 distinct characters, no spaces), then the text (everything
after the first line, including newlines, but don't count `'\n'`).
**Output:** `X: count` per letter in input order, then `stride 64`.

```cpp starter
#include <iostream>
#include <string>
#include <thread>
#include <vector>

struct Counter {
    long long value = 0;
};

int main() {
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <iterator>
#include <string>
#include <thread>
#include <vector>

struct alignas(64) Counter {
    long long value = 0;
};
static_assert(sizeof(Counter) == 64, "one counter per cache line");

int main() {
    std::string letters;
    std::getline(std::cin, letters);
    std::string text(std::istreambuf_iterator<char>(std::cin), {});

    std::vector<Counter> counters(letters.size());
    std::vector<std::thread> ts;
    for (std::size_t i = 0; i < letters.size(); ++i)
        ts.emplace_back([&, i] {
            for (char c : text)
                if (c == letters[i]) ++counters[i].value;   // only thread i touches counters[i]
        });
    for (auto& t : ts) t.join();

    for (std::size_t i = 0; i < letters.size(); ++i) std::cout << letters[i] << ": " << counters[i].value << '\n';
    const auto stride = reinterpret_cast<const char*>(&counters[1]) - reinterpret_cast<const char*>(&counters[0]);
    std::cout << "stride " << stride << '\n';
}
```

```hint
`alignas(64)` on the struct makes both its alignment and (because size is a multiple of alignment) its
size 64, so consecutive vector elements start 64 bytes apart.
```

```hint
Read the rest of the input in one go with
`std::string text(std::istreambuf_iterator<char>(std::cin), {});`.
```

```stdin
ab
abracadabra
banana
```

```expected
a: 8
b: 3
stride 64
```

```stdin
xyz
nothing here
```

```expected
x: 0
y: 0
z: 0
stride 64
```

```stdin
eEt.
The tree. EEE eats Tea.
```

```expected hidden
e: 5
E: 3
t: 2
.: 2
stride 64
```

```checks
must alignas\s*\(\s*64\s*\) :: Align each counter to its own 64-byte cache line.
must static_assert :: Check the counter size at compile time.
```
:::
