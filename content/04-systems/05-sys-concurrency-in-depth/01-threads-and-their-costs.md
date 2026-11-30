---
title: Threads and Their Costs
summary: What a thread really costs, how to split work so threads don't fight, the difference between a data race and a race condition, and how to design interfaces that are safe to call from many threads.
---

In Foundations you started threads, joined them and protected shared data with a mutex. This module is
about doing that **well**: knowing what threads cost, choosing the right locking strategy, waiting
without wasting CPU, and building the standard tools (bounded queues, thread pools, barriers) yourself
so you understand what the library versions do.

> **Note:** Every runnable program in this module prints **deterministic** output: threads write into
> their own slots, results are combined after `join()`, and only one thread prints. That's not just to
> make the tests work. "Compute in parallel, combine at the end" is also the design that is easiest to
> get right and usually the fastest.

## What a thread costs

A `std::thread` on Linux is a real kernel thread. Creating one is a system call (`clone`), and the
kernel has to set up a scheduler entry and a **stack** (8 MiB of reserved address space by default,
committed page by page as it's touched). Typical costs on a desktop machine:

| Operation | Rough cost |
| --- | --- |
| function call | ~1 ns |
| uncontended `mutex` lock + unlock | ~15-25 ns |
| contended lock handoff between cores | ~100 ns to several µs |
| context switch | ~1-5 µs |
| create + join a thread | ~10-50 µs |

So a thread only pays off when it has **tens of microseconds of work or more** to do. Spawning a thread
per tiny task is a classic way to make a program slower with more cores.

This benchmark creates a thread for each of many tiny tasks and compares it with doing the work inline.
It prints timings, so your numbers will differ from run to run (and there's no output shown here):

```cpp run
#include <chrono>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    constexpr int tasks = 200;
    std::vector<long long> results(tasks);
    auto work = [&](int i) { results[i] = static_cast<long long>(i) * i; };

    auto t0 = std::chrono::steady_clock::now();
    for (int i = 0; i < tasks; ++i) work(i);
    auto t1 = std::chrono::steady_clock::now();

    for (int i = 0; i < tasks; ++i) {
        std::thread t(work, i);   // one thread per tiny task: a terrible idea
        t.join();
    }
    auto t2 = std::chrono::steady_clock::now();

    using us = std::chrono::microseconds;
    std::cout << "inline:          " << std::chrono::duration_cast<us>(t1 - t0).count() << " us\n";
    std::cout << "thread per task: " << std::chrono::duration_cast<us>(t2 - t1).count() << " us\n";
    std::cout << "check: " << results[tasks - 1] << '\n';
}
```

The second loop is usually thousands of times slower. The fix is to create a **few** threads and give
each a big chunk of work, or to reuse threads with a **thread pool** (later in this module).

### How many threads?

`std::thread::hardware_concurrency()` returns the number of hardware threads (cores × SMT), or **0** if
it can't tell. For CPU-bound work, more threads than that is **oversubscription**: the OS time-slices
them, you pay for context switches and the threads evict each other's data from the caches.

```cpp
unsigned n = std::thread::hardware_concurrency();
if (n == 0) n = 2;            // "unknown": pick a sane default
n = std::min(n, 8u);          // and cap it; more threads than work is pointless
```

For I/O-bound work (threads that mostly wait for disk or network) more threads than cores can make
sense, but in that case an event loop or async I/O usually scales better.

## Splitting work: chunks and private results

The simplest parallel pattern: split `n` items into `k` contiguous chunks, give each thread one chunk,
let it write its result into **its own slot**, and combine after joining. If `n` isn't divisible by `k`,
give the first `n % k` chunks one extra item, so chunk sizes differ by at most one:

```cpp run
#include <cstddef>
#include <iostream>
#include <numeric>
#include <thread>
#include <vector>

int main() {
    std::vector<int> data(1'000'003);
    std::iota(data.begin(), data.end(), 1);

    const std::size_t k = 4;
    const std::size_t base = data.size() / k, extra = data.size() % k;
    std::vector<long long> partial(k);   // one slot per thread: no sharing, no locks
    std::vector<std::thread> threads;

    std::size_t begin = 0;
    for (std::size_t t = 0; t < k; ++t) {
        const std::size_t end = begin + base + (t < extra ? 1 : 0);
        threads.emplace_back([&data, &partial, t, begin, end] {
            long long sum = 0;                       // accumulate in a local...
            for (std::size_t i = begin; i < end; ++i) sum += data[i];
            partial[t] = sum;                        // ...and write the slot once
        });
        begin = end;
    }
    for (auto& th : threads) th.join();              // join BEFORE reading partial

    std::cout << std::accumulate(partial.begin(), partial.end(), 0LL) << '\n';
}
```

```output
500003500006
```

Two details matter for performance:

- Each thread sums into a **local variable** and writes its slot once. Writing `partial[t] += data[i]`
  in the loop works, but adjacent slots share a 64-byte cache line, so the cores keep stealing that
  line from each other (**false sharing**, covered in the atomics module).
- The lambda captures `t`, `begin` and `end` **by value**. Capturing the loop variables by reference
  would be a data race: the main thread changes them while the worker reads them.

## Data races vs race conditions

These two terms sound alike but mean different things, and mixing them up leads to wrong fixes.

A **data race** is a precise, language-level term: two threads access the same memory location, at
least one access is a write, at least one is not atomic, and neither access *happens before* the other
(no mutex, join or atomic synchronization orders them). A data race is **undefined behavior**: the
compiler may assume it never happens, so the program can do anything, not just "get a slightly wrong
number".

```cpp
int counter = 0;                       // plain int, shared
std::thread a([&] { ++counter; });     // write
std::thread b([&] { ++counter; });     // write, unordered with a's: DATA RACE (UB)
```

A **race condition** is a logic bug: the result depends on the timing or interleaving of threads in a
way you didn't intend. A program can have a race condition **without** any data race:

```cpp
std::atomic<int> balance{100};

bool withdraw(int amount) {
    if (balance.load() >= amount) {    // 1. check   (atomic, no data race)
        balance -= amount;             // 2. act     (atomic, no data race)
        return true;
    }
    return false;
}
// Two threads call withdraw(80): both can pass the check before either subtracts.
// The balance ends at -60. Every access was atomic; the logic is still broken.
```

Each operation is atomic, but the **check-then-act** pair is not. Making every variable atomic does not
make a program correct; the invariant ("balance never goes negative") has to be protected as a unit.
Two correct fixes:

```cpp
// Fix 1: one critical section covers both the check and the act.
std::mutex m;
int balance = 100;
bool withdraw(int amount) {
    std::lock_guard lock(m);
    if (balance < amount) return false;
    balance -= amount;
    return true;
}

// Fix 2: a compare-exchange loop (atomics module): retry if someone changed it meanwhile.
std::atomic<int> abalance{100};
bool withdraw_cas(int amount) {
    int cur = abalance.load();
    do {
        if (cur < amount) return false;
    } while (!abalance.compare_exchange_weak(cur, cur - amount));
    return true;
}
```

:::quiz
Two threads run `if (flag.load()) { flag.store(false); ++work_done; }` where `flag` is a
`std::atomic<bool>` that starts `true` and `work_done` is a `std::atomic<int>`. Which statements are true?

- [x] There is no data race in this code.
- [x] There is a race condition: `work_done` can end up as 2.
- [ ] Because every variable is atomic, `work_done` always ends up as 1.
- [ ] It's undefined behavior.

All accesses are atomic, so there's no data race and no UB. But both threads can load `true` before
either stores `false`, so both "claim" the work. `flag.exchange(false)` returns the old value and sets the
new one in **one** atomic step; `if (flag.exchange(false)) ++work_done;` is correct.
:::

## Interface races: thread-safe pieces, unsafe whole

Wrapping every member function of a class in a mutex does not make the class safe to use. Consider a
stack where `empty()`, `top()` and `pop()` each lock internally:

```cpp
if (!s.empty()) {          // thread A: true, one element left
                           // thread B: pops the last element here
    int v = s.top();       // thread A: top() of an empty stack: UB
    s.pop();
}
```

Each call is safe; the **sequence** isn't, because another thread can run between the calls. The fix is
to change the interface so that one call does the whole job under one lock:

```cpp run
#include <iostream>
#include <mutex>
#include <optional>
#include <thread>
#include <vector>

class SafeStack {
public:
    void push(int v) {
        std::lock_guard lock(m_);
        items_.push_back(v);
    }
    // check + read + remove in ONE critical section
    std::optional<int> try_pop() {
        std::lock_guard lock(m_);
        if (items_.empty()) return std::nullopt;
        int v = items_.back();
        items_.pop_back();
        return v;
    }
private:
    std::mutex m_;
    std::vector<int> items_;
};

int main() {
    SafeStack s;
    for (int i = 1; i <= 1000; ++i) s.push(i);

    long long sums[2] = {0, 0};
    int counts[2] = {0, 0};
    auto drain = [&](int id) {
        while (auto v = s.try_pop()) {
            sums[id] += *v;
            ++counts[id];
        }
    };
    std::thread a(drain, 0), b(drain, 1);
    a.join();
    b.join();
    // who popped what varies; the totals never do
    std::cout << counts[0] + counts[1] << " items, sum " << sums[0] + sums[1] << '\n';
}
```

```output
1000 items, sum 500500
```

This is why `std::stack::pop()` returns `void` and why concurrent containers offer `try_pop`, `push_or_fail`,
`get_or_insert` style operations instead of "check, then act" pairs.

## Exceptions don't cross threads by themselves

If an exception escapes a thread's function, the program calls `std::terminate`. To report errors from a
worker, catch inside the thread and hand the exception to the joiner as a `std::exception_ptr`:

```cpp run
#include <exception>
#include <iostream>
#include <stdexcept>
#include <thread>
#include <vector>

int main() {
    std::vector<std::exception_ptr> errors(3);
    std::vector<std::thread> threads;
    for (int i = 0; i < 3; ++i) {
        threads.emplace_back([i, &errors] {
            try {
                if (i == 1) throw std::runtime_error("worker 1 failed");
            } catch (...) {
                errors[i] = std::current_exception();   // capture, don't let it escape
            }
        });
    }
    for (auto& t : threads) t.join();

    for (int i = 0; i < 3; ++i) {
        if (!errors[i]) { std::cout << i << ": ok\n"; continue; }
        try {
            std::rethrow_exception(errors[i]);          // rethrow in the joining thread
        } catch (const std::exception& e) {
            std::cout << i << ": " << e.what() << '\n';
        }
    }
}
```

```output
0: ok
1: worker 1 failed
2: ok
```

`std::future` (later in this module) does exactly this for you.

## `thread_local`

A `thread_local` variable has one instance **per thread**, created when the thread first uses it and
destroyed when the thread exits. It's useful for per-thread caches, buffers and random number
generators, and for counters you merge later. It is not shared, so it needs no lock:

```cpp
thread_local std::vector<char> scratch;   // each thread gets its own reusable buffer
```

:::quiz
What happens when this function returns?

```cpp
void start() {
    std::thread t([] { /* work */ });
}   // t goes out of scope here
```

- [ ] The thread is detached and keeps running.
- [ ] The destructor waits for the thread to finish.
- [x] `std::terminate` is called because `t` is still joinable.
- [ ] Nothing: the thread is cancelled.

Destroying a joinable `std::thread` calls `std::terminate`. You must `join()` or `detach()` first.
`std::jthread` (later lesson) joins in its destructor instead.
:::

:::exercise Even chunk ranges {easy}
Write a function that splits `n` items into `k` contiguous chunks whose sizes differ by **at most one**,
with the larger chunks first (the first `n % k` chunks get one extra item). This is the split you'll use
to hand work to threads.

**Input:** `n` and `k` (`n >= 0`, `k >= 1`).
**Output:** `k` lines, one per chunk: `chunk i: [begin, end)` with `i` starting at 0. Empty chunks are
printed too (their `begin` equals their `end`).

```cpp starter
#include <cstddef>
#include <iostream>

int main() {
    std::size_t n, k;
    std::cin >> n >> k;
    // print the k chunks
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <utility>
#include <vector>

std::vector<std::pair<std::size_t, std::size_t>> chunks(std::size_t n, std::size_t k) {
    std::vector<std::pair<std::size_t, std::size_t>> out;
    const std::size_t base = n / k, extra = n % k;
    std::size_t begin = 0;
    for (std::size_t i = 0; i < k; ++i) {
        const std::size_t end = begin + base + (i < extra ? 1 : 0);
        out.emplace_back(begin, end);
        begin = end;
    }
    return out;
}

int main() {
    std::size_t n, k;
    std::cin >> n >> k;
    std::size_t i = 0;
    for (auto [b, e] : chunks(n, k)) std::cout << "chunk " << i++ << ": [" << b << ", " << e << ")\n";
}
```

```hint
`base = n / k` items each, plus one more for the first `extra = n % k` chunks. Keep a running `begin`
and compute `end = begin + base + (i < extra ? 1 : 0)`.
```

```stdin
10 3
```

```expected
chunk 0: [0, 4)
chunk 1: [4, 7)
chunk 2: [7, 10)
```

```stdin
2 4
```

```expected
chunk 0: [0, 1)
chunk 1: [1, 2)
chunk 2: [2, 2)
chunk 3: [2, 2)
```

```stdin
0 2
```

```expected hidden
chunk 0: [0, 0)
chunk 1: [0, 0)
```

```stdin
12 4
```

```expected hidden
chunk 0: [0, 3)
chunk 1: [3, 6)
chunk 2: [6, 9)
chunk 3: [9, 12)
```
:::

:::exercise Parallel statistics {medium}
Compute the **sum**, **minimum** and **maximum** of a list of integers using `k` threads. Split the list
into `k` chunks as in the previous exercise; each thread computes the statistics of its chunk into its
own result slot, and `main` combines the slots after joining. Threads whose chunk is empty must not
affect the result.

**Input:** `k` (`1 <= k <= 8`), then `n` (`n >= 1`), then `n` integers (each fits in 32 bits).
**Output:** `sum S min A max B` on one line.

```cpp starter
#include <iostream>
#include <thread>
#include <vector>

int main() {
    int k, n;
    std::cin >> k >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    // start k threads, then combine their results
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <limits>
#include <thread>
#include <vector>

struct Stats {
    long long sum = 0;
    int min = std::numeric_limits<int>::max();
    int max = std::numeric_limits<int>::min();
    bool empty = true;
};

int main() {
    std::size_t k, n;
    std::cin >> k >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;

    std::vector<Stats> slots(k);
    std::vector<std::thread> threads;
    const std::size_t base = n / k, extra = n % k;
    std::size_t begin = 0;
    for (std::size_t t = 0; t < k; ++t) {
        const std::size_t end = begin + base + (t < extra ? 1 : 0);
        threads.emplace_back([&v, &slots, t, begin, end] {
            Stats s;
            for (std::size_t i = begin; i < end; ++i) {
                s.sum += v[i];
                s.min = std::min(s.min, v[i]);
                s.max = std::max(s.max, v[i]);
                s.empty = false;
            }
            slots[t] = s;
        });
        begin = end;
    }
    for (auto& th : threads) th.join();

    Stats total;
    for (const Stats& s : slots) {
        if (s.empty) continue;
        total.sum += s.sum;
        total.min = std::min(total.min, s.min);
        total.max = std::max(total.max, s.max);
    }
    std::cout << "sum " << total.sum << " min " << total.min << " max " << total.max << '\n';
}
```

```hint
Give each thread a `Stats` slot in a `std::vector<Stats>` and capture `t`, `begin` and `end` by value.
Initialize `min` with the largest `int` and `max` with the smallest, and track whether a slot saw any
element at all.
```

```hint
The sum of a million large ints doesn't fit in an `int`: use `long long` for it.
```

```stdin
3
7
5 -2 9 4 4 0 1
```

```expected
sum 21 min -2 max 9
```

```stdin
8
3
-5 -7 -6
```

```expected
sum -18 min -7 max -5
```

```stdin
2
4
2147483647 2147483647 -2147483648 2147483647
```

```expected hidden
sum 4294967293 min -2147483648 max 2147483647
```

```checks
must std::thread :: Use std::thread to process the chunks in parallel.
must \.join\(\) :: Join the threads before combining their results.
```
:::

:::exercise Withdrawals without a race {medium}
An account starts with balance `B`. `T` threads each try to withdraw `A` units `M` times. A withdrawal
succeeds only if the balance is **at least** `A` at that moment; otherwise it fails and changes nothing.
The balance must never go negative.

Which individual attempts succeed depends on timing, but the **totals** don't: write the withdrawal as a
single operation (a mutex around check-and-subtract, or a `compare_exchange` loop) so that every run
prints the same thing. Count successes per thread in private counters and add them up after joining.

**Input:** `B A T M` (`0 <= B <= 10^9`, `1 <= A`, `1 <= T <= 8`, `0 <= M <= 10000`).
**Output:** `ok X failed Y balance Z`.

```cpp starter
#include <iostream>
#include <mutex>
#include <thread>
#include <vector>

int main() {
    long long B, A;
    int T, M;
    std::cin >> B >> A >> T >> M;
    // T threads, each tries to withdraw A, M times
}
```

```cpp solution
#include <iostream>
#include <mutex>
#include <thread>
#include <vector>

class Account {
public:
    explicit Account(long long balance) : balance_(balance) {}
    bool withdraw(long long amount) {
        std::lock_guard lock(m_);      // check and act under ONE lock
        if (balance_ < amount) return false;
        balance_ -= amount;
        return true;
    }
    long long balance() {
        std::lock_guard lock(m_);
        return balance_;
    }
private:
    std::mutex m_;
    long long balance_;
};

int main() {
    long long B, A;
    int T, M;
    std::cin >> B >> A >> T >> M;
    Account acc(B);
    std::vector<long long> ok(T, 0);
    std::vector<std::thread> threads;
    for (int t = 0; t < T; ++t) {
        threads.emplace_back([&acc, &ok, t, A, M] {
            long long mine = 0;
            for (int i = 0; i < M; ++i)
                if (acc.withdraw(A)) ++mine;
            ok[t] = mine;
        });
    }
    for (auto& th : threads) th.join();
    long long total = 0;
    for (long long x : ok) total += x;
    std::cout << "ok " << total << " failed " << static_cast<long long>(T) * M - total << " balance "
              << acc.balance() << '\n';
}
```

```hint
The bug to avoid is "check, then act" as two separate steps. Put `if (balance < amount) return false;
balance -= amount;` inside one `std::lock_guard` scope.
```

```hint
The number of successes is `min(T*M, B / A)` no matter how the threads interleave, which is why the
output is deterministic when the code is correct.
```

```stdin
100 30 2 5
```

```expected
ok 3 failed 7 balance 10
```

```stdin
1000000 1 4 10000
```

```expected
ok 40000 failed 0 balance 960000
```

```stdin
7 8 3 100
```

```expected hidden
ok 0 failed 300 balance 7
```

```stdin
20000 1 8 5000
```

```expected hidden
ok 20000 failed 20000 balance 0
```

```checks
must std::thread :: Run the withdrawals on std::thread workers.
must mutex|compare_exchange :: Make check-and-withdraw one operation with a mutex or compare_exchange.
```
:::
