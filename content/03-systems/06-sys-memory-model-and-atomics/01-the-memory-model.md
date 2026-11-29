---
title: The C++ Memory Model
summary: Why threads don't see each other's writes in the order you expect, and the rules that say when they do - sequenced-before, synchronizes-with, happens-before, modification order - plus what std::atomic guarantees and what it doesn't.
---

## Your program is not executed in the order you wrote it

Single-threaded code behaves **as if** it ran statement by statement. Behind that "as if", both the
compiler and the CPU reorder, merge and delete memory operations whenever no single-threaded program
could tell the difference. Another thread *can* tell the difference.

**The compiler** keeps values in registers, moves loads out of loops and reorders independent stores.
With a plain `bool`, this loop may compile into an infinite loop, because the compiler may assume no one
else changes `ready` (that would be a data race, and data races don't exist in valid programs):

```cpp
bool ready = false;          // plain bool shared between threads: a data race
void wait_for_ready() {
    while (!ready) { }       // may become: if (!ready) for (;;) {}
}
```

**The CPU** has store buffers, caches and out-of-order execution. On x86, a core's stores sit in a
**store buffer** for a while before other cores see them, so a later load can effectively happen before an
earlier store (the only reordering x86 allows). ARM and POWER reorder far more: loads with loads, stores
with stores, and different cores can see two independent stores in different orders.

So "what does another thread see?" can't be answered by reading your source code top to bottom. The C++
**memory model** answers it with a few precise relations. They're worth learning exactly, because every
atomic and lock you'll ever write is justified by them.

## The relations

### Sequenced-before

Within **one thread**, evaluation A is *sequenced before* B if A is evaluated first according to the
language's evaluation-order rules: the previous statement before the next, the left operand of `,` or
`&&` before the right, function arguments before the function body. This is the single-thread order.

### Synchronizes-with

Some operations in **different threads** create an ordering edge between them. A *synchronizes-with*
edge goes from:

| From (in thread 1) | To (in thread 2) |
| --- | --- |
| a **release** store to an atomic `x` (or a read-modify-write) | an **acquire** load of `x` that **reads the value it stored** |
| `m.unlock()` | the next `m.lock()` of the same mutex |
| the `std::thread` constructor | the start of the new thread's function |
| the end of the thread function | the `join()` that waits for it |
| `promise.set_value()`, `latch.count_down()`, `sem.release()`... | the `get()` / `wait()` / `acquire()` that observes it |

The atomics row is the foundation; the others are implemented with it. Note the important condition: the
acquire load must **read the value written** by the release store (or a later value in its release
sequence). A load that reads an older value synchronizes with nothing.

### Happens-before

*Happens-before* is the combination: A happens before B if A is sequenced before B, or A
synchronizes with B, or there's a chain of those edges from A to B (it's transitive).

The fundamental guarantee: **if a write happens before a read of the same location, the read sees that
write (or a later one).** Everything else follows.

```cpp run
#include <atomic>
#include <iostream>
#include <string>
#include <thread>

std::string payload;                 // plain data
std::atomic<bool> ready{false};      // the synchronization variable

int main() {
    std::thread producer([] {
        payload = "computed result";                        // (1)
        ready.store(true, std::memory_order_release);       // (2) (1) is sequenced before (2)
    });
    std::thread consumer([] {
        while (!ready.load(std::memory_order_acquire)) { }  // (3) reads true: (2) synchronizes with (3)
        std::cout << payload << '\n';                       // (4) (1) happens before (4): no data race
    });
    producer.join();
    consumer.join();
}
```

```output
computed result
```

Chain: (1) sequenced-before (2), (2) synchronizes-with (3), (3) sequenced-before (4). So (1) happens before
(4), and the consumer is guaranteed to see the complete string, even though `payload` itself is not
atomic. This **message-passing** pattern is the most important one in this module.

### Data race, precisely

Two accesses to the same memory location **conflict** if at least one is a write. A program has a
**data race** if two conflicting accesses happen in different threads, at least one is not atomic, and
neither happens before the other. A data race is undefined behavior. In the example above, (1) and (4)
conflict, but (1) happens before (4), so there's no race.

> **Note:** "Memory location" means a scalar object or a maximal sequence of adjacent bit-fields. Two
> different `char`s in the same struct are different locations, so two threads may write them
> concurrently. Two bit-fields in the same run are the **same** location.

### Modification order

Each atomic object has a single **modification order**: a total order of all writes to it that every
thread agrees on. Reads are **coherent** with it: once a thread has seen a value, it can never later see
an earlier value of the same atomic. This holds for every memory order, even `relaxed`. What relaxed does
**not** give you is any ordering between *different* variables.

:::quiz
Thread 1 runs `data = 42; flag.store(1, std::memory_order_release);`. Thread 2 runs
`if (flag.load(std::memory_order_acquire) == 1) std::cout << data;`, where `data` is a plain `int`.
Which statements are true?

- [x] If thread 2's load reads 1, it prints 42.
- [x] If thread 2's load reads 0, it doesn't touch `data`, so there is no data race.
- [ ] Thread 2 always prints 42.
- [ ] There is a data race on `data` because it's not atomic.

The acquire load that reads the released value creates the synchronizes-with edge, so `data = 42`
happens before the read. If the load reads 0 instead, the `if` skips the read, and no conflicting
access happens at all.
:::

## `std::atomic<T>`

`std::atomic<T>` (from `<atomic>`) makes every operation on the object **atomic** (indivisible: no thread
can see half of it) and lets you choose the **memory order**, i.e. what ordering it creates with the
surrounding non-atomic accesses. The default, `std::memory_order_seq_cst`, is the strongest.

| Operation | Meaning |
| --- | --- |
| `x.load()`, `x.store(v)` | read, write (also `T t = x;` and `x = v;`) |
| `x.exchange(v)` | write `v`, return the old value, in one step |
| `x.compare_exchange_weak/strong(expected, desired)` | if `x == expected` write `desired`, else load `x` into `expected` (next lesson) |
| `x.fetch_add(n)`, `fetch_sub`, `fetch_and`, `fetch_or`, `fetch_xor` | read-modify-write, return the old value (integers; add/sub also pointers, and floating point since C++20) |
| `++x`, `x++`, `x += n`, `x |= m`, ... | the same, returning the **new** (or for postfix, old) value |
| `x.wait(old)`, `x.notify_one()`, `x.notify_all()` | block until the value changes (C++20, later lesson) |

Operations combine individually, not as a group: `x = x + 1` is a load followed by a separate store,
and another thread's increment can slip in between. Use `++x` or `x.fetch_add(1)`.

```cpp run
#include <atomic>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::atomic<long long> total{0};
    std::atomic<int> maxSeen{0};
    std::vector<std::thread> ts;
    for (int t = 1; t <= 4; ++t)
        ts.emplace_back([&, t] {
            for (int i = 0; i < 1000; ++i) total.fetch_add(t);   // one indivisible add
            int old = maxSeen.exchange(t);                         // swap in t, get the previous value
            (void)old;                                             // which one it was depends on timing
        });
    for (auto& th : ts) th.join();
    std::cout << "total " << total.load() << '\n';
    std::cout << "lock-free int: " << std::atomic<int>::is_always_lock_free << '\n';
    std::cout << "lock-free pointer: " << std::atomic<int*>::is_always_lock_free << '\n';
}
```

```output
total 10000
lock-free int: 1
lock-free pointer: 1
```

### What can be atomic?

`std::atomic<T>` works for any **trivially copyable** `T`. For integers, pointers and small structs
(up to 8 bytes on x86-64) the operations compile to single lock-free instructions. For bigger types the
library may fall back to a hidden lock; `is_always_lock_free` (compile time) and `is_lock_free()` (run
time) tell you. Atomics are neither copyable nor movable: an atomic **is** a location in memory that
threads share, and copying it would make no sense.

> **Pitfall:** `volatile` is **not** a threading tool in C++. It prevents the compiler from removing or
> merging accesses (meant for memory-mapped hardware), but it gives no atomicity and no ordering between
> threads. Concurrent access to a `volatile int` is still a data race.

:::quiz
`std::atomic<int> x{0};` Two threads each run `x = x + 1;` once. What are the possible final values?

- [ ] Only 2.
- [x] 1 or 2.
- [ ] 0, 1 or 2.
- [ ] Anything: it's undefined behavior.

`x = x + 1` is an atomic load followed by an atomic store. Both threads can load 0 and both store 1. It's
not UB (every access is atomic), just a race condition. `++x` would always give 2.
:::

:::exercise Atomic prime counter {easy}
Count the primes in `[1, N]` with `T` threads that share **one** `std::atomic<long long>` counter. Thread
`t` tests the numbers `t + 1, t + 1 + T, t + 1 + 2T, ...` (a strided split), and adds to the shared counter
with `fetch_add`. To keep contention low, each thread counts into a local variable and does a single
`fetch_add` at the end.

**Input:** `N T` (`0 <= N <= 200000`, `1 <= T <= 8`).
**Output:** `primes P`.

```cpp starter
#include <atomic>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    long long N;
    int T;
    std::cin >> N >> T;
}
```

```cpp solution
#include <atomic>
#include <iostream>
#include <thread>
#include <vector>

bool is_prime(long long n) {
    if (n < 2) return false;
    for (long long d = 2; d * d <= n; ++d)
        if (n % d == 0) return false;
    return true;
}

int main() {
    long long N;
    int T;
    std::cin >> N >> T;
    std::atomic<long long> count{0};
    std::vector<std::thread> threads;
    for (int t = 0; t < T; ++t)
        threads.emplace_back([&count, t, T, N] {
            long long local = 0;
            for (long long n = t + 1; n <= N; n += T)
                if (is_prime(n)) ++local;
            count.fetch_add(local);
        });
    for (auto& th : threads) th.join();
    std::cout << "primes " << count.load() << '\n';
}
```

```hint
`count.fetch_add(local);` adds atomically. Reading `count` after joining is safe either way; `join()`
synchronizes with the end of each thread.
```

```stdin
100 3
```

```expected
primes 25
```

```stdin
1 8
```

```expected
primes 0
```

```stdin
200000 7
```

```expected hidden
primes 17984
```

```stdin
2 1
```

```expected hidden
primes 1
```

```checks
must std::atomic :: Share one std::atomic counter.
must fetch_add :: Add to it with fetch_add.
mustnot std::mutex :: No mutex needed: the atomic does the job.
```
:::

:::exercise Message passing with release and acquire {medium}
Implement the message-passing pattern by hand. A **producer** thread reads nothing itself; `main` gives it
the input numbers. It computes, into a **plain** `std::vector<long long>`, the running sums of the
numbers, then sets a `std::atomic<bool>` flag with `memory_order_release`.

A **consumer** thread spins on the flag with `memory_order_acquire` loads until it's `true`, then reads the
vector (no lock!) and computes the maximum running sum and the index where it first occurs, into plain
variables that `main` prints after joining both threads.

**Input:** `n` (`n >= 1`), then `n` integers.
**Output:** `max running sum M at index I` (0-based).

```cpp starter
#include <atomic>
#include <iostream>
#include <thread>
#include <vector>

int main() {
}
```

```cpp solution
#include <atomic>
#include <cstddef>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<long long> input(n);
    for (auto& x : input) std::cin >> x;

    std::vector<long long> running;   // written by the producer, read by the consumer
    std::atomic<bool> ready{false};
    long long best = 0;
    std::size_t best_at = 0;

    std::thread producer([&] {
        long long s = 0;
        for (long long x : input) running.push_back(s += x);
        ready.store(true, std::memory_order_release);          // publish
    });
    std::thread consumer([&] {
        while (!ready.load(std::memory_order_acquire)) { }     // wait for the publication
        best = running[0];
        for (std::size_t i = 1; i < running.size(); ++i)
            if (running[i] > best) {
                best = running[i];
                best_at = i;
            }
    });
    producer.join();
    consumer.join();
    std::cout << "max running sum " << best << " at index " << best_at << '\n';
}
```

```hint
The producer's writes to the vector are sequenced before its release store. The consumer's acquire load
that reads `true` synchronizes with it, so all of those writes happen before the consumer's reads.
```

```hint
Use `>` (not `>=`) when updating the maximum so you keep the **first** index where it occurs.
```

```stdin
5
3 -1 4 -10 9
```

```expected
max running sum 6 at index 2
```

```stdin
3
-5 -1 -2
```

```expected
max running sum -5 at index 0
```

```stdin
6
1 -1 1 -1 1 -1
```

```expected hidden
max running sum 1 at index 0
```

```stdin
4
1000000000000 1000000000000 -1 1
```

```expected hidden
max running sum 2000000000000 at index 1
```

```checks
must memory_order_release :: Publish the data with a release store.
must memory_order_acquire :: Wait for it with acquire loads.
mustnot std::mutex :: Use the atomic flag instead of a mutex.
```
:::
