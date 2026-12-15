---
title: Atomics and Lock-Free Code
summary: std::atomic and the four memory orders explained the way interviewers want them, data races versus race conditions, why volatile is not atomic, disabling interrupts versus atomics on a single-core MCU, LDREX/STREX, the SPSC lock-free ring buffer, ABA, double-checked locking, and condition variables with spurious wake-ups.
---

Concurrency questions in embedded interviews come from two directions. The **MCU direction**: "this counter
is shared between an ISR and the main loop, is it safe?", "what does `volatile` do?", "how do you make a
critical section on a Cortex-M?". The **C++ direction**: "explain `memory_order_acquire`", "write a
lock-free queue", "why does this double-checked lock break?". A mid-level candidate should handle both and
know where they meet.

## Data race versus race condition

These are different, and interviewers check that you know it:

- A **data race** (a C++ term) is two threads accessing the same non-atomic memory location concurrently,
  at least one writing, with no happens-before ordering between them. It is **undefined behaviour**: the
  compiler may assume it never happens, cache values in registers, tear writes, or reorder.
- A **race condition** is a logic bug where the result depends on timing. It can happen with no data race
  at all: two threads each atomically check a balance and then atomically withdraw, and together overdraw it.

Atomics remove data races. Only correct design (making check-and-act one atomic step, or holding a lock
across it) removes race conditions.

:::quiz
Two threads do `if (balance.load() >= 100) balance.fetch_sub(100);` on a `std::atomic<int> balance{150}`.
Which is true?

- [ ] It's a data race, so it's undefined behaviour
- [x] There is no data race, but there is a race condition: both can pass the check and the balance can go to -50
- [ ] It's correct because every access is atomic
- [ ] It's correct only with `memory_order_seq_cst`

Each operation is atomic, so no UB. But check-then-act is two operations; another thread can act in between.
Fix it with a compare-exchange loop (subtract only if the value you checked is still there) or a mutex
around both steps.
:::

## std::atomic in five minutes

`std::atomic<T>` makes every operation on the object indivisible and free of data races. The operations
interviewers expect you to know:

```cpp
std::atomic<int> n{0};
n.store(5);                       // write
int v = n.load();                 // read
int old = n.fetch_add(1);         // read-modify-write, returns the OLD value; n++ is the same
int prev = n.exchange(9);         // swap in 9, get the old value
int expected = 9;
bool ok = n.compare_exchange_strong(expected, 10);   // if n == expected: n = 10, true
                                                      // else: expected = n (current value), false
```

The **compare-exchange loop** is the universal lock-free pattern: read, compute, try to commit, retry if
someone else changed it first:

```cpp
void atomicMax(std::atomic<int>& a, int v) {
    int cur = a.load();
    while (cur < v && !a.compare_exchange_weak(cur, v)) {
        // cur was reloaded by the failed CAS; loop re-checks
    }
}
```

`compare_exchange_weak` may fail spuriously (it maps directly onto LDREX/STREX-style instructions), so it is
used in loops; `_strong` doesn't fail spuriously and is for one-shot checks. `is_lock_free()` tells you
whether the hardware does it natively or the library uses a hidden lock.

```cpp run
#include <atomic>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::atomic<int> hits{0};
    std::vector<std::thread> workers;
    for (int t = 0; t < 4; ++t)
        workers.emplace_back([&] {
            for (int i = 0; i < 100000; ++i) hits.fetch_add(1, std::memory_order_relaxed);
        });
    for (auto& w : workers) w.join();
    std::cout << "hits = " << hits.load() << '\n';
    std::cout << "lock-free: " << std::boolalpha << hits.is_lock_free() << '\n';
}
```

```output
hits = 400000
lock-free: true
```

(Whether a type is lock-free depends on the target: this prints `true` on the x86 machines that run these
examples; on a Cortex-M0 most read-modify-write operations are not lock-free, see below.)

:::quiz
What does this print?

```cpp
std::atomic<int> x{5};
int expected = 4;
bool ok = x.compare_exchange_strong(expected, 10);
std::cout << ok << ' ' << x << ' ' << expected << '\n';
ok = x.compare_exchange_strong(expected, 10);
std::cout << ok << ' ' << x << ' ' << expected << '\n';
```

- [ ] `0 5 4` then `0 5 4`
- [x] `0 5 5` then `1 10 5`
- [ ] `1 10 4` then `0 10 10`
- [ ] `0 5 4` then `1 10 4`

The first CAS fails (5 != 4) and **writes the current value into `expected`**, so `expected` becomes 5. The
second CAS then succeeds. Forgetting that a failed CAS updates `expected` is the most common CAS bug.
:::

:::quiz
What does this print?

```cpp
std::atomic<int> a{1};
int r = a.fetch_add(3);
int s = ++a;
std::cout << r << ' ' << s << ' ' << a << '\n';
```

- [ ] `4 5 5`
- [x] `1 5 5`
- [ ] `1 4 5`
- [ ] `4 4 5`

`fetch_add` returns the value **before** the addition (1), leaving 4. Pre-increment on an atomic returns the
**new** value (5).
:::

## Memory ordering, interview edition

Atomicity alone isn't enough: compilers and CPUs reorder ordinary loads and stores. Memory orders say which
reorderings are allowed **around** an atomic operation.

| Order | Guarantee | Use it for |
|---|---|---|
| `relaxed` | Atomicity only. No ordering with other memory. | Counters and statistics nobody synchronizes on |
| `release` (on a store) | Every write before it is visible to whoever **acquires** this value | Publishing data: "it's ready" |
| `acquire` (on a load) | Reads after it see everything written before the matching release | Consuming published data |
| `acq_rel` | Both, for read-modify-write operations | Lock implementations, CAS-based handoffs |
| `seq_cst` (the default) | Acquire/release plus one global order of all seq_cst operations that all threads agree on | When in doubt; when several flags interact |

The one-sentence model to say out loud: **a release store "publishes" everything written before it; an
acquire load that reads that value "subscribes" and is guaranteed to see all of it.** That pairing creates
a *happens-before* edge, which is what makes the plain data accesses race-free.

```cpp run
#include <atomic>
#include <iostream>
#include <thread>

struct Reading {
    int temperature;
    int humidity;
};

Reading shared;                    // plain data, published by the flag
std::atomic<bool> ready{false};

int main() {
    std::thread producer([] {
        shared = {23, 41};                                // 1. write the data
        ready.store(true, std::memory_order_release);     // 2. publish it
    });
    std::thread consumer([] {
        while (!ready.load(std::memory_order_acquire)) {  // 3. wait for the flag
        }
        // 4. the acquire load saw the release store, so the data writes are visible
        std::cout << shared.temperature << " C, " << shared.humidity << " %\n";
    });
    producer.join();
    consumer.join();
}
```

```output
23 C, 41 %
```

With `relaxed` on both sides, the consumer could see `ready == true` and still read stale `shared` data,
because nothing orders the data writes before the flag. On x86 you'd rarely see it (strong hardware
ordering), on ARM you can, and the compiler is allowed to reorder either way: it's a data race on `shared`,
so it's UB regardless of the hardware.

:::quiz
In the message-passing example, the producer's flag store is changed to `memory_order_relaxed`, and the
consumer's load stays `acquire`. Is the program still correct?

- [ ] Yes, one side having acquire is enough
- [x] No: without a release store there is no synchronizes-with edge, so reading `shared` is a data race
- [ ] Yes, on any single-core CPU
- [ ] Yes, because `bool` is always atomic

Acquire and release work as a **pair**: an acquire load synchronizes with a release store whose value it
reads. Weaken either side and the happens-before edge disappears.
:::

:::quiz
Which is a reasonable place for `memory_order_relaxed`?

- [x] Incrementing a packets-received statistics counter that's read occasionally for a debug display
- [ ] The "data ready" flag of a producer-consumer handoff
- [ ] The lock flag of a spinlock
- [ ] The tail index of an SPSC ring buffer, written by the producer after filling a slot

Relaxed is fine when no other data depends on the value: you just need the count not to tear or lose
increments. Anything that *publishes* other memory (flags, locks, queue indices) needs release/acquire.
:::

## On a single-core MCU: ISRs, volatile and critical sections

On a single-core microcontroller the "other thread" is usually an **interrupt handler**. Three facts settle
most interview questions:

**1. `volatile` is not atomic, and doesn't order other memory.** `volatile` tells the compiler that every
access must really happen, in program order relative to other volatile accesses: right for memory-mapped
registers, and enough to stop a flag-polling loop from being optimized into an infinite loop. It does
**not** make `counter++` indivisible (it's still load, add, store) and doesn't order surrounding non-volatile
accesses. C++20 even deprecates `++`, `--` and compound assignment on volatile variables for this reason.
For data shared between an ISR and the main code, use `std::atomic` (or a critical section). For hardware
registers, keep `volatile`.

**2. A single aligned word load or store is atomic on Cortex-M**, but **read-modify-write isn't.** `flag =
true;` from an ISR is fine if it's `std::atomic<bool>`, which costs nothing extra there. `count++` on a
`uint32_t` compiles to `LDR`, `ADD`, `STR`; an interrupt between them loses an update. A 64-bit value on a
32-bit core is two loads, so a reader can see a **torn** value (half old, half new).

**3. Critical sections by masking interrupts.** The bare-metal fix for a read-modify-write shared with an ISR
is to disable interrupts around it, and to **restore the previous state** rather than blindly enabling, so
nesting works:

```cpp
std::uint32_t primask = __get_PRIMASK();   // CMSIS intrinsics
__disable_irq();                           // PRIMASK = 1: mask all configurable interrupts
sharedCount += n;                          // a few instructions only
__set_PRIMASK(primask);                    // restore: don't re-enable if the caller had them off
```

Keep it to a handful of instructions: masked time adds directly to the worst-case latency of every
interrupt. On Cortex-M3 and up, `BASEPRI` masks only interrupts at or below a priority level (FreeRTOS's
`taskENTER_CRITICAL` uses it, leaving the highest-priority interrupts running). Under an RTOS, a critical
section protects against both ISRs and other tasks, since the context switch is itself an interrupt.

**LDREX/STREX.** ARMv7-M (Cortex-M3/M4/M7) has exclusive load/store: `LDREX` reads a word and sets an
exclusive monitor, `STREX` writes only if nothing disturbed it and reports success. Taking an exception
between them clears the monitor, so `STREX` fails and the code retries. That's how `fetch_add` and
compare-exchange become lock-free without masking interrupts. ARMv6-M (Cortex-M0/M0+) has no exclusives, so
atomic read-modify-write there typically means the toolchain calls helper functions that mask interrupts,
which you may need to supply.

:::quiz
`volatile std::uint32_t ticks;` is incremented in a timer ISR (`ticks++`) and also in the main loop
(`ticks += 10` once in a while). Is it safe on a single-core Cortex-M4?

- [ ] Yes, `volatile` makes the accesses atomic
- [ ] Yes, because there's only one core
- [x] No: the main loop's read-modify-write can be interrupted between its load and store, losing the ISR's increment
- [ ] No, because `volatile` variables can't be used in ISRs

Single core doesn't help: the ISR can run between the main loop's `LDR` and `STR`. Make the main-loop update
a critical section (mask the interrupt), or use `std::atomic<std::uint32_t>` with `fetch_add` (LDREX/STREX
on an M4). The ISR's own `++` is safe from the main loop on a single core, since the main loop can't
interrupt the ISR.
:::

:::quiz
A 32-bit Cortex-M updates a `std::uint64_t timestamp` in an ISR, and a task reads it. What can the task
observe?

- [ ] Always either the old or the new value
- [x] A torn value: the low word from one update and the high word from another
- [ ] Nothing wrong: 64-bit accesses are atomic on all ARM cores
- [ ] A hard fault

A 64-bit load on a 32-bit core is two loads, and the ISR can run between them. Fixes: read with interrupts
masked, read high-low-high and retry if the high word changed, or use a sequence counter (a seqlock).
:::

:::quiz
Why must a critical section restore the saved `PRIMASK` instead of just calling `__enable_irq()` at the end?

- [ ] `__enable_irq()` is slower
- [x] If the caller already had interrupts disabled (a nested critical section), enabling them would break the caller's critical section
- [ ] `__enable_irq()` doesn't work inside ISRs
- [ ] PRIMASK must always be restored for the debugger

Code that might be called from inside another critical section (or from early startup with interrupts off)
must leave the mask the way it found it. RTOS critical-section macros keep a nesting count for the same
reason.
:::

:::quiz
On ARMv7-M, a `compare_exchange_weak` loop is built from `LDREX`/`STREX`. What happens if an interrupt fires
between the `LDREX` and the `STREX`?

- [ ] The interrupt is delayed until the `STREX` completes
- [x] The exclusive monitor is cleared, `STREX` reports failure, and the loop retries
- [ ] The `STREX` overwrites whatever the ISR wrote
- [ ] The core raises a fault

That's why it's lock-free without masking interrupts, and why `weak` can fail "spuriously": the value may
not have changed at all, but the reservation was lost.
:::

## The SPSC ring buffer

The lock-free structure every embedded interviewer asks for is the **single-producer single-consumer ring
buffer** (UART ISR to task, task to DMA, audio pipelines). It works without locks because each index has
exactly **one writer**:

- the **producer** writes the slot, then publishes it by storing `tail + 1` with **release**;
- the **consumer** reads `tail` with **acquire** (so the slot's contents are visible), reads the slot, then
  frees it by storing `head + 1` with **release**;
- the producer reads `head` with **acquire** before reusing a slot.

Using free-running counters and `index = counter % N` (a mask when `N` is a power of two) makes "full"
(`tail - head == N`) and "empty" (`tail == head`) unambiguous, so all `N` slots are usable. The other common
design keeps indices in `[0, N)` and wastes one slot to tell full from empty. With an ISR as the producer on a
single core, you need the same release/acquire discipline, mainly to stop the **compiler** reordering the slot
write after the index update.

```cpp run
#include <array>
#include <atomic>
#include <cstddef>
#include <iostream>
#include <thread>

template <typename T, std::size_t N>
class Spsc {
    static_assert((N & (N - 1)) == 0, "N must be a power of two");
public:
    bool push(const T& v) {                                    // producer thread only
        std::size_t t = tail_.load(std::memory_order_relaxed);
        if (t - head_.load(std::memory_order_acquire) == N) return false;
        buf_[t & (N - 1)] = v;
        tail_.store(t + 1, std::memory_order_release);
        return true;
    }
    bool pop(T& out) {                                         // consumer thread only
        std::size_t h = head_.load(std::memory_order_relaxed);
        if (h == tail_.load(std::memory_order_acquire)) return false;
        out = buf_[h & (N - 1)];
        head_.store(h + 1, std::memory_order_release);
        return true;
    }
private:
    std::array<T, N> buf_{};
    std::atomic<std::size_t> head_{0}, tail_{0};
};

int main() {
    Spsc<int, 64> q;
    long long sum = 0;
    std::thread consumer([&] {
        int v = 0;
        for (int received = 0; received < 100000;)
            if (q.pop(v)) { sum += v; ++received; }
    });
    for (int i = 1; i <= 100000;)
        if (q.push(i)) ++i;          // spin while full
    consumer.join();
    std::cout << "sum = " << sum << '\n';
}
```

```output
sum = 5000050000
```

It breaks with **two producers**: both read the same `tail`, both write the same slot. Multi-producer queues
need a CAS on the index plus per-slot sequence numbers, or a lock.

:::quiz
Why does the SPSC ring buffer need no lock or CAS?

- [ ] Because `std::atomic<std::size_t>` operations are always sequentially consistent
- [x] Because each index is written by only one side: `tail` by the producer, `head` by the consumer
- [ ] Because ring buffers can never be full
- [ ] Because the consumer always runs at a higher priority

Single-writer variables need no read-modify-write: the owner just loads and stores. Release/acquire on the
index updates carries the slot data across. A second producer would make `tail` multi-writer, and the design
falls apart.
:::

## ABA, double-checked locking and condition variables

**ABA** is the classic lock-free trap: a thread reads `A`, gets preempted, other threads change the value to
`B` and back to `A` (in a lock-free stack: pop node A, pop B, push A again, reusing A's memory), and the first
thread's CAS succeeds because it sees `A`, even though the structure changed underneath and its saved `next`
pointer is stale. Answers: tag the pointer with a version counter that's incremented on every change (CAS on
pointer + counter), use hazard pointers or epoch-based reclamation, or avoid reusing nodes while anyone might
hold them. At interview level, recognizing it and naming the version-counter fix is what's expected.

**Double-checked locking** lazily creates a singleton by checking a pointer, locking, checking again. With a
plain pointer it's broken: the pointer store can become visible before the object's constructor writes, so a
second thread sees a non-null pointer to a half-built object. Make the pointer `std::atomic` with
acquire/release, or better, use a function-local static (`static Driver d; return d;`), which C++11 makes
thread-safe. Embedded builds sometimes pass `-fno-threadsafe-statics` to save the guard code; then
initialize such objects before the scheduler starts.

**Condition variables** (host-side C++, or an RTOS that provides them) always need a **predicate loop**: a
wait can return **spuriously**, and a notification sent before you started waiting is not remembered (a
**lost wake-up**). Change the shared state while holding the mutex, then notify.

```cpp run
#include <condition_variable>
#include <iostream>
#include <mutex>
#include <queue>
#include <thread>

int main() {
    std::mutex m;
    std::condition_variable cv;
    std::queue<int> jobs;
    bool done = false;

    std::thread worker([&] {
        int total = 0;
        for (;;) {
            std::unique_lock lock(m);
            cv.wait(lock, [&] { return !jobs.empty() || done; });   // predicate: no lost or spurious wake-ups
            if (jobs.empty()) break;                                 // done and drained
            total += jobs.front();
            jobs.pop();
        }
        std::cout << "worker total = " << total << '\n';
    });
    for (int i = 1; i <= 10; ++i) {
        {
            std::lock_guard lock(m);
            jobs.push(i);
        }
        cv.notify_one();
    }
    {
        std::lock_guard lock(m);
        done = true;
    }
    cv.notify_one();
    worker.join();
}
```

```output
worker total = 55
```

:::quiz
What's wrong with this consumer?

```cpp
std::unique_lock lock(m);
if (q.empty()) cv.wait(lock);
int job = q.front();
q.pop();
```

- [ ] `cv.wait` doesn't release the mutex
- [x] A spurious wake-up (or another consumer winning) leaves the queue empty, and `front()` on an empty queue is undefined behaviour
- [ ] `unique_lock` can't be used with `condition_variable`
- [ ] Nothing

Use `while (q.empty()) cv.wait(lock);` or the predicate overload `cv.wait(lock, [&]{ return !q.empty(); })`.
:::

:::quiz
A lock-free stack pops by reading `top`, reading `top->next`, and doing `CAS(top, oldTop, next)`. Which
scenario is the ABA problem?

- [ ] Two threads push at the same time and one push is retried
- [x] Thread 1 reads top = A and next = B, is preempted; others pop A, pop B, push A back; thread 1's CAS succeeds and sets top to B, which is no longer in the stack
- [ ] The stack becomes empty while a thread is popping
- [ ] A thread pops the same node twice because CAS is weak

The CAS only compares the pointer value. A is "the same" pointer, but the stack changed. A version tag in
the CAS, or safe memory reclamation, is the fix.
:::

## Common wrong answers

- "`volatile` makes it thread-safe." It's for hardware registers; it gives neither atomicity nor ordering
  of other memory.
- "Single core, so no races." Interrupts and preemption interleave instructions just as well.
- "Always use `seq_cst` to be safe" as your *only* answer. Fine as a default, but you should be able to
  explain acquire/release and when relaxed is enough.
- "Lock-free means faster." It means no thread can block others by being suspended while holding a lock;
  it's often slower under contention, and much harder to get right.

## Interview answers

**"Explain acquire and release."**
"They're about ordering other memory around an atomic. A release store guarantees that all my earlier writes
become visible to any thread that reads that value with an acquire load; the acquire guarantees my later
reads can't move before it. Together they create a happens-before edge, so I can publish a buffer by writing
it and then storing a ready flag with release, and the consumer loads the flag with acquire and reads the
buffer safely. Relaxed is just atomicity, fine for statistics counters. Seq_cst adds a single global order,
and it's the default."

**"A variable is shared between an ISR and the main loop. How do you protect it?"**
"First, what kind of access. If it's a single aligned word written in one place, a `std::atomic` load and
store is enough, and on a Cortex-M that's just normal instructions with the compiler prevented from
caching or reordering. If it's a read-modify-write, or a multi-word structure, the main loop needs a short
critical section: save PRIMASK, disable interrupts, update, restore. Or use atomics with LDREX/STREX on an M3
and up. `volatile` alone doesn't do it: `x++` on a volatile is still three instructions. For streams of data
I'd use an SPSC ring buffer: the ISR only writes the tail, the main loop only writes the head."

**"Write a lock-free queue."**
"I'd ask how many producers and consumers. For one of each, a ring buffer with free-running head and tail
counters: the producer writes the slot then stores tail with release; the consumer loads tail with acquire,
reads the slot, stores head with release. Full when tail minus head equals the capacity. For multiple
producers I'd say that's much harder, needs CAS and per-slot sequence numbers to avoid ABA problems, and that
in most firmware a short critical section is the better engineering choice."

:::exercise Replay a lost update {easy}
Two threads, A and B, each increment a shared counter `K` times **non-atomically**. Each increment is three
micro-steps: **load** the counter into a register, **add** 1 to the register, **store** the register back.
Replay one interleaving and report the result.

**Input:** `K` and a schedule string of `A`/`B` letters. Each letter executes the next micro-step of that
thread; a letter for a thread that has finished all its increments is ignored. When the schedule runs out,
A finishes its remaining micro-steps, then B does.

**Output:** `final = X` and `lost updates = L` where `L = 2K - X`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    long k;
    std::string schedule;
    std::cin >> k >> schedule;
    // simulate each thread's load / add / store micro-steps
    std::cout << "final = 0\n";
}
```

```cpp solution
#include <iostream>
#include <string>

struct Thread {
    long left;      // increments still to do
    int step = 0;   // 0 = load next, 1 = add next, 2 = store next
    long reg = 0;
};

long shared = 0;

void stepOnce(Thread& t) {
    if (t.left == 0) return;   // finished: the letter is ignored
    if (t.step == 0) t.reg = shared;
    else if (t.step == 1) t.reg = t.reg + 1;
    else {
        shared = t.reg;
        --t.left;
    }
    t.step = (t.step + 1) % 3;
}

int main() {
    long k;
    std::string schedule;
    std::cin >> k >> schedule;
    Thread a{k}, b{k};
    for (char c : schedule) stepOnce(c == 'A' ? a : b);
    while (a.left > 0) stepOnce(a);
    while (b.left > 0) stepOnce(b);
    std::cout << "final = " << shared << '\n';
    std::cout << "lost updates = " << 2 * k - shared << '\n';
}
```

```hint
Give each thread a small state: increments left, which micro-step is next (0, 1, 2), and its register.
Only the store changes the shared counter.
```

```stdin
1 AAABBB
```

```expected
final = 2
lost updates = 0
```

```stdin
1 ABAB
```

```expected
final = 1
lost updates = 1
```

```stdin
2 AABBBAAAAB
```

```expected hidden
final = 3
lost updates = 1
```

```stdin
3 A
```

```expected hidden
final = 6
lost updates = 0
```

```stdin
2 ABBBBBBBBBBA
```

```expected hidden
final = 2
lost updates = 2
```
:::

:::exercise SPSC ring buffer {medium}
Implement the single-producer single-consumer queue with atomic indices. The tests drive it from one thread,
so they check the logic (full, empty, wrap-around); the memory orders are checked statically.

**Input:** the capacity `N` (all `N` slots must be usable), then operations: `push V`, `pop`, `size`.

**Output:** `push V: ok` or `push V: full`; `pop: V` or `pop: empty`; `size: S`.

Use `std::atomic` head and tail indices, with acquire loads of the other side's index and release stores of
your own.

```cpp starter
#include <atomic>
#include <cstddef>
#include <iostream>
#include <string>
#include <vector>

class SpscQueue {
public:
    explicit SpscQueue(std::size_t capacity) : buf_(capacity) {}
    bool push(long) { return false; }   // TODO
    bool pop(long&) { return false; }   // TODO
    std::size_t size() const { return 0; }

private:
    std::vector<long> buf_;
    std::atomic<std::size_t> head_{0}, tail_{0};
};

int main() {
    std::size_t capacity;
    std::cin >> capacity;
    SpscQueue q(capacity);
    std::string op;
    while (std::cin >> op) {
        if (op == "push") {
            long v;
            std::cin >> v;
            std::cout << "push " << v << (q.push(v) ? ": ok\n" : ": full\n");
        } else if (op == "pop") {
            long v;
            if (q.pop(v)) std::cout << "pop: " << v << '\n';
            else std::cout << "pop: empty\n";
        } else if (op == "size") {
            std::cout << "size: " << q.size() << '\n';
        }
    }
}
```

```cpp solution
#include <atomic>
#include <cstddef>
#include <iostream>
#include <string>
#include <vector>

// Single-producer single-consumer ring buffer. head_ is written only by the consumer,
// tail_ only by the producer. Both are free-running counters; index = counter % capacity.
class SpscQueue {
public:
    explicit SpscQueue(std::size_t capacity) : buf_(capacity) {}

    bool push(long v) {   // producer only
        std::size_t tail = tail_.load(std::memory_order_relaxed);
        std::size_t head = head_.load(std::memory_order_acquire);
        if (tail - head == buf_.size()) return false;           // full
        buf_[tail % buf_.size()] = v;
        tail_.store(tail + 1, std::memory_order_release);       // publish the slot
        return true;
    }

    bool pop(long& out) {   // consumer only
        std::size_t head = head_.load(std::memory_order_relaxed);
        std::size_t tail = tail_.load(std::memory_order_acquire);
        if (head == tail) return false;                          // empty
        out = buf_[head % buf_.size()];
        head_.store(head + 1, std::memory_order_release);       // give the slot back
        return true;
    }

    std::size_t size() const {
        return tail_.load(std::memory_order_acquire) - head_.load(std::memory_order_acquire);
    }

private:
    std::vector<long> buf_;
    std::atomic<std::size_t> head_{0}, tail_{0};
};

int main() {
    std::size_t capacity;
    std::cin >> capacity;
    SpscQueue q(capacity);
    std::string op;
    while (std::cin >> op) {
        if (op == "push") {
            long v;
            std::cin >> v;
            std::cout << "push " << v << (q.push(v) ? ": ok\n" : ": full\n");
        } else if (op == "pop") {
            long v;
            if (q.pop(v)) std::cout << "pop: " << v << '\n';
            else std::cout << "pop: empty\n";
        } else if (op == "size") {
            std::cout << "size: " << q.size() << '\n';
        }
    }
}
```

```hint
With free-running counters, the queue is full when `tail - head == N` and empty when `tail == head`. The slot
for a counter `c` is `c % N`. Unsigned subtraction stays correct even after the counters wrap.
```

```stdin
3
push 1
push 2
push 3
push 4
size
pop
push 5
pop
pop
pop
pop
size
```

```expected
push 1: ok
push 2: ok
push 3: ok
push 4: full
size: 3
pop: 1
push 5: ok
pop: 2
pop: 3
pop: 5
pop: empty
size: 0
```

```stdin
1
pop
push 7
push 8
pop
pop
push 9
size
```

```expected
pop: empty
push 7: ok
push 8: full
pop: 7
pop: empty
push 9: ok
size: 1
```

```stdin
5
push 1
push 2
push 3
push 4
pop
pop
pop
push 5
push 6
push 7
push 8
pop
pop
pop
push 9
push 10
push 11
push 12
pop
pop
pop
push 13
push 14
push 15
push 16
pop
pop
pop
push 17
push 18
push 19
push 20
pop
pop
pop
push 21
push 22
push 23
push 24
pop
pop
pop
push 25
push 26
push 27
push 28
pop
pop
pop
size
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
push 1: ok
push 2: ok
push 3: ok
push 4: ok
pop: 1
pop: 2
pop: 3
push 5: ok
push 6: ok
push 7: ok
push 8: ok
pop: 4
pop: 5
pop: 6
push 9: ok
push 10: ok
push 11: ok
push 12: full
pop: 7
pop: 8
pop: 9
push 13: ok
push 14: ok
push 15: ok
push 16: full
pop: 10
pop: 11
pop: 13
push 17: ok
push 18: ok
push 19: ok
push 20: full
pop: 14
pop: 15
pop: 17
push 21: ok
push 22: ok
push 23: ok
push 24: full
pop: 18
pop: 19
pop: 21
push 25: ok
push 26: ok
push 27: ok
push 28: full
pop: 22
pop: 23
pop: 25
size: 2
pop: 26
pop: 27
pop: empty
pop: empty
pop: empty
pop: empty
pop: empty
pop: empty
```

```checks
must std::atomic :: Use std::atomic indices.
must memory_order_release :: Publish your index with a release store.
must memory_order_acquire :: Read the other side's index with an acquire load.
```
:::

:::exercise Interleaving explorer {hard}
Interviewers love "two threads each run `counter++` twice; what final values are possible?" Answer it
exhaustively: count, for every possible final value, how many interleavings produce it.

**Input:** one line per thread: `thread` followed by its operations, each `inc` (non-atomic: two
micro-steps, **load** the counter into the thread's register, then **store** register + 1) or `ainc` (atomic
increment: one micro-step). A thread may have no operations. At most 3 threads and 14 micro-steps in total.

**Semantics:** the counter starts at 0. An interleaving is any order of all micro-steps that keeps each
thread's own steps in program order. Count every distinct interleaving of micro-steps.

**Output:** `schedules: N` (the total number of interleavings), then for each reachable final value in
increasing order `final V: COUNT`, then `min A, max B`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> threads;
    std::string line;
    while (std::getline(std::cin, line)) {
        // parse "thread inc ainc ..."
    }
    std::cout << "schedules: 0\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

// Micro-steps: 'L' load shared into the register, 'S' store register + 1, 'A' atomic increment.
std::vector<std::string> steps;   // one string of micro-steps per thread

struct State {
    std::vector<int> pc, reg;
    int shared = 0;
    bool operator<(const State& o) const {
        if (pc != o.pc) return pc < o.pc;
        if (reg != o.reg) return reg < o.reg;
        return shared < o.shared;
    }
};

std::map<State, std::map<int, long long>> memo;

// Number of schedules from `s` that end in each final value.
const std::map<int, long long>& explore(const State& s) {
    auto it = memo.find(s);
    if (it != memo.end()) return it->second;
    std::map<int, long long> result;
    bool any = false;
    for (std::size_t t = 0; t < steps.size(); ++t) {
        std::size_t pc = static_cast<std::size_t>(s.pc[t]);
        if (pc == steps[t].size()) continue;
        any = true;
        State n = s;
        char op = steps[t][pc];
        if (op == 'L') n.reg[t] = s.shared;
        else if (op == 'S') n.shared = s.reg[t] + 1;
        else n.shared = s.shared + 1;
        ++n.pc[t];
        for (const auto& [value, count] : explore(n)) result[value] += count;
    }
    if (!any) result[s.shared] = 1;
    return memo[s] = result;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word, micro;
        if (!(in >> word) || word != "thread") continue;
        while (in >> word) micro += (word == "inc") ? "LS" : "A";
        steps.push_back(micro);
    }
    State start;
    start.pc.assign(steps.size(), 0);
    start.reg.assign(steps.size(), 0);
    const auto& finals = explore(start);
    long long total = 0;
    for (const auto& [value, count] : finals) total += count;
    std::cout << "schedules: " << total << '\n';
    for (const auto& [value, count] : finals) std::cout << "final " << value << ": " << count << '\n';
    std::cout << "min " << finals.begin()->first << ", max " << finals.rbegin()->first << '\n';
}
```

```hint
The state of the system is (each thread's next micro-step, each thread's register, the counter). From a
state, try every thread that still has a step; at the end (no steps left) the result is the counter.
```

```hint
Memoize on the state, storing a map from final value to number of schedules, or the 3-thread tests will
take far too long: the number of interleavings grows like a multinomial coefficient.
```

```stdin
thread inc
thread inc
```

```expected
schedules: 6
final 1: 4
final 2: 2
min 1, max 2
```

```stdin
thread inc inc
thread inc inc
```

```expected
schedules: 70
final 2: 32
final 3: 32
final 4: 6
min 2, max 4
```

```stdin
thread ainc ainc
thread ainc
```

```expected hidden
schedules: 3
final 3: 3
min 3, max 3
```

```stdin
thread inc ainc
thread ainc inc
```

```expected hidden
schedules: 20
final 2: 5
final 3: 9
final 4: 6
min 2, max 4
```

```stdin
thread inc inc inc
thread inc inc inc
thread inc
```

```expected hidden
schedules: 84084
final 1: 2352
final 2: 6240
final 3: 26580
final 4: 31680
final 5: 14572
final 6: 2520
final 7: 140
min 1, max 7
```

```stdin
thread
thread inc
```

```expected hidden
schedules: 1
final 1: 1
min 1, max 1
```
:::

The second test is the famous answer: with two threads doing two non-atomic increments each, the final value
can be as low as **2**, not just 3 or 4.

Go deeper: [Critical sections](#/learn/rt-synchronization-and-ipc/critical-sections),
[Templates, UB and the memory model](#/learn/iv-cpp-language-questions/templates-ub-and-the-memory-model),
[Concurrency rounds](#/learn/iv-systems-and-low-level-rounds/concurrency-rounds).
