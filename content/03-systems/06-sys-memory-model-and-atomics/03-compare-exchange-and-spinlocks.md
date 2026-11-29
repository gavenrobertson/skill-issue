---
title: Compare-Exchange, Spinlocks, wait/notify and atomic_ref
summary: The compare-exchange loop that every lock-free algorithm is built on, weak versus strong CAS, building a test-and-test-and-set spinlock, C++20 atomic wait and notify, and atomic operations on plain objects with std::atomic_ref.
---

## Compare-exchange

`fetch_add` and friends cover a few fixed operations. For anything else (multiply, max, "decrement but
not below zero", "push onto a linked list") you need **compare-and-swap** (CAS):

```cpp
bool x.compare_exchange_strong(T& expected, T desired);
bool x.compare_exchange_weak(T& expected, T desired);
```

In one atomic step: if `x == expected`, store `desired` and return `true`; otherwise **load the current
value into `expected`** and return `false`. That second half is what makes CAS convenient in loops: after a
failure, `expected` already holds the fresh value to retry with.

The **CAS loop**: read the current value, compute the new value from it, and try to install it; if
another thread changed the variable in between, the CAS fails, and you recompute from the value it loaded:

```cpp run
#include <atomic>
#include <iostream>
#include <thread>
#include <vector>

// Any "new = f(old)" update, atomically.
template <typename T, typename F>
T fetch_update(std::atomic<T>& a, F f) {
    T old = a.load(std::memory_order_relaxed);
    while (!a.compare_exchange_weak(old, f(old))) {
        // old was refreshed by the failed CAS; f(old) is recomputed next iteration
    }
    return old;
}

int main() {
    std::atomic<long long> product{1};
    std::atomic<int> best{0};
    std::vector<std::thread> ts;
    for (int t = 1; t <= 5; ++t)
        ts.emplace_back([&, t] {
            fetch_update(product, [t](long long p) { return p * t; });             // multiply
            fetch_update(best, [t](int b) { return b > t * 10 ? b : t * 10; });   // max
        });
    for (auto& th : ts) th.join();
    std::cout << product.load() << ' ' << best.load() << '\n';
}
```

```output
120 50
```

### Weak or strong?

`compare_exchange_weak` may **fail spuriously**: return `false` even though `x == expected`. On ARM and
POWER, CAS is built from a load-linked/store-conditional pair, and the store-conditional can fail for
unrelated reasons (an interrupt, a cache line eviction). `strong` hides that with an internal retry loop.

- Inside a retry loop anyway: use **weak** (cheaper on ARM, identical on x86).
- A single attempt whose failure means something ("someone else got there first"): use **strong**.

### Memory orders for CAS

CAS takes two orders: one for success (it's a read-modify-write) and one for failure (it's just a load):
`x.compare_exchange_weak(old, desired, std::memory_order_acq_rel, std::memory_order_acquire)`. The
failure order can't be `release` or `acq_rel`, because a failed CAS doesn't write.

### Progress guarantees

A CAS loop can retry forever in theory if other threads keep winning, but **some** thread always makes
progress: each failure means another thread's CAS succeeded. That's the definition of **lock-free**. A
**wait-free** algorithm guarantees that *every* thread finishes in a bounded number of steps
(`fetch_add` on x86 is wait-free). Code using a mutex is **blocking**: if the lock holder is descheduled,
everyone waits.

:::quiz
What does this print?

```cpp
std::atomic<int> x{5};
int expected = 3;
bool ok = x.compare_exchange_strong(expected, 10);
std::cout << ok << ' ' << x << ' ' << expected;
```

- [ ] `1 10 3`
- [x] `0 5 5`
- [ ] `0 5 3`
- [ ] `0 10 5`

`x` (5) doesn't equal `expected` (3), so nothing is stored, the call returns `false`, and the current
value 5 is written into `expected`.
:::

## Spinlocks

A spinlock is a lock whose waiters **busy-wait** instead of sleeping. The simplest one uses
`std::atomic_flag`, the only type guaranteed to be lock-free:

```cpp
class SpinLock {
public:
    void lock() {
        while (flag_.test_and_set(std::memory_order_acquire)) { }   // set it; spin while it was already set
    }
    void unlock() { flag_.clear(std::memory_order_release); }
private:
    std::atomic_flag flag_;   // C++20: default-initialized to clear
};
```

`lock` is an acquire, `unlock` a release: everything done inside the critical section is visible to the
next thread that acquires the lock (unlock synchronizes with the next successful `test_and_set`).

### Test-and-test-and-set

Every `test_and_set` is a **write**, even when it fails. The cache line holding the flag must be owned
exclusively by the core doing the write, so spinning waiters keep stealing that line from each other
and from the lock holder. A better spinlock spins on a **read**, which all waiters can do from their own
cached copy, and only tries the write when the lock looks free:

```cpp run
#include <atomic>
#include <iostream>
#include <mutex>
#include <thread>
#include <vector>

class SpinLock {
public:
    void lock() {
        for (;;) {
            if (!flag_.test_and_set(std::memory_order_acquire)) return;   // got it
            while (flag_.test(std::memory_order_relaxed)) {               // read-only spin (C++20 test())
                std::this_thread::yield();                                // be nice to a single core
            }
        }
    }
    bool try_lock() { return !flag_.test_and_set(std::memory_order_acquire); }
    void unlock() { flag_.clear(std::memory_order_release); }
private:
    std::atomic_flag flag_;
};

int main() {
    SpinLock lock;
    long long counter = 0;   // protected by lock
    std::vector<std::thread> ts;
    for (int t = 0; t < 4; ++t)
        ts.emplace_back([&] {
            for (int i = 0; i < 50000; ++i) {
                std::lock_guard guard(lock);   // lock()/unlock() make it Lockable
                ++counter;
            }
        });
    for (auto& th : ts) th.join();
    std::cout << counter << '\n';
}
```

```output
200000
```

> **Warning:** Spinlocks are a poor default in user-space code. If the thread holding the lock is
> preempted by the OS, every waiter burns its whole time slice for nothing. `std::mutex` on Linux already
> spins briefly before sleeping in the kernel (a *futex*), so it's usually as fast when uncontended and
> far better when contended. Spinlocks shine in kernels and in very short critical sections on dedicated
> cores. Real ones add a CPU "pause" hint (`_mm_pause()` on x86) and exponential backoff.

## Waiting on an atomic: `wait` and `notify` (C++20)

C++20 adds a futex-like interface to atomics: `x.wait(old)` blocks **while** `x == old` (it returns
immediately if the value is already different), and `x.notify_one()` / `x.notify_all()` wake waiters
after a change. Spurious wakeups are handled for you: `wait` re-checks the value and only returns once it
differs from `old`. This lets you build sleeping locks and events without a mutex and condition variable:

```cpp run
#include <atomic>
#include <iostream>
#include <thread>

int main() {
    std::atomic<int> state{0};
    int data = 0;

    std::thread waiter([&] {
        state.wait(0, std::memory_order_acquire);   // sleep while state == 0
        std::cout << "woke up, data = " << data << '\n';
    });

    data = 99;
    state.store(1, std::memory_order_release);      // change the value...
    state.notify_one();                             // ...then wake the waiter
    waiter.join();
}
```

```output
woke up, data = 99
```

> **Note:** `wait` compares the **value**, so it suffers from the ABA problem (next lesson): if the value
> changes to something else and back to `old` before the waiter checks, the waiter keeps sleeping.
> Use a counter that only grows (a "generation" number) when that matters.

## `std::atomic_ref`: atomic operations on a plain object

Sometimes the data lives in an ordinary array or struct that is accessed single-threaded most of the
time and concurrently only in one phase. `std::atomic_ref<T>` (C++20) applies atomic operations to an
existing, non-atomic object:

```cpp run
#include <atomic>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::vector<int> bins(4, 0);   // plain ints: cheap to fill, copy, print
    std::vector<std::thread> ts;
    for (int t = 0; t < 4; ++t)
        ts.emplace_back([&bins, t] {
            for (int i = 0; i < 1000; ++i) {
                std::atomic_ref<int> bin(bins[(i + t) % 4]);   // atomic view of one element
                bin.fetch_add(1, std::memory_order_relaxed);
            }
        });
    for (auto& th : ts) th.join();   // after this, plain access is safe again
    for (int b : bins) std::cout << b << ' ';
    std::cout << '\n';
}
```

```output
1000 1000 1000 1000
```

Rules for `atomic_ref`:

- While **any** `atomic_ref` to an object exists and other threads may use it, **all** concurrent accesses
  must go through `atomic_ref`. Mixing a plain read with an `atomic_ref` write is a data race.
- The object must be aligned to `std::atomic_ref<T>::required_alignment` (natural alignment for the usual
  types, so array elements are fine).
- `atomic_ref` is cheap to create: it's just a pointer, so making one per access is normal.

:::quiz
A thread calls `flag.wait(false)` on a `std::atomic<bool> flag` that is already `true`. What happens?

- [x] It returns immediately.
- [ ] It blocks until the next `notify_one()`.
- [ ] It blocks forever.
- [ ] Undefined behavior.

`wait(old)` blocks only while the value **equals** `old`. The value is `true`, which differs from
`false`, so there's nothing to wait for.
:::

:::exercise Atomic min and max with CAS {easy}
Write `fetch_max(std::atomic<long long>&, long long)` and `fetch_min(...)` with compare-exchange loops
that only write when the new value is better (don't CAS at all if the current value is already larger,
respectively smaller). `T` threads scan interleaved elements (thread `t` gets indices `t, t+T, ...`) and
update two shared atomics directly, element by element.

**Input:** `T` (`1 <= T <= 8`), `n` (`n >= 1`), then `n` integers.
**Output:** `min A max B`.

```cpp starter
#include <atomic>
#include <iostream>
#include <thread>
#include <vector>

void fetch_max(std::atomic<long long>& a, long long v) {}
void fetch_min(std::atomic<long long>& a, long long v) {}

int main() {
}
```

```cpp solution
#include <atomic>
#include <cstddef>
#include <iostream>
#include <limits>
#include <thread>
#include <vector>

void fetch_max(std::atomic<long long>& a, long long v) {
    long long cur = a.load(std::memory_order_relaxed);
    while (cur < v && !a.compare_exchange_weak(cur, v, std::memory_order_relaxed)) {
        // cur was reloaded; the loop condition re-checks whether v still wins
    }
}

void fetch_min(std::atomic<long long>& a, long long v) {
    long long cur = a.load(std::memory_order_relaxed);
    while (cur > v && !a.compare_exchange_weak(cur, v, std::memory_order_relaxed)) {
    }
}

int main() {
    std::size_t T, n;
    std::cin >> T >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;

    std::atomic<long long> mx{std::numeric_limits<long long>::min()};
    std::atomic<long long> mn{std::numeric_limits<long long>::max()};
    std::vector<std::thread> ts;
    for (std::size_t t = 0; t < T; ++t)
        ts.emplace_back([&, t] {
            for (std::size_t i = t; i < n; i += T) {
                fetch_max(mx, v[i]);
                fetch_min(mn, v[i]);
            }
        });
    for (auto& th : ts) th.join();
    std::cout << "min " << mn.load() << " max " << mx.load() << '\n';
}
```

```hint
Put the "is it still better?" test in the loop condition: `while (cur < v && !a.compare_exchange_weak(cur, v))`.
A failed CAS reloads `cur`, and if another thread already stored something larger the loop stops.
```

```hint
Start the maximum at `std::numeric_limits<long long>::min()` and the minimum at `max()`, so the first
element always wins.
```

```stdin
3
6
4 -2 17 8 17 -3
```

```expected
min -3 max 17
```

```stdin
8
1
-9223372036854775807
```

```expected
min -9223372036854775807 max -9223372036854775807
```

```stdin
2
5
9223372036854775807 0 0 0 -9223372036854775808
```

```expected hidden
min -9223372036854775808 max 9223372036854775807
```

```checks
must compare_exchange_(weak|strong) :: Update the atomics with a compare-exchange loop.
mustnot std::mutex :: Do it lock-free.
```
:::

:::exercise A test-and-test-and-set spinlock {medium}
Implement a `SpinLock` with `lock()`, `try_lock()` and `unlock()` (so it works with `std::lock_guard`)
on top of a `std::atomic_flag` or `std::atomic<bool>`. Its `lock()` must spin on a plain **read** while the
lock is taken (test-and-test-and-set) and yield inside that read loop.

Use it to protect a shared `std::map<std::string, int>`: `T` threads count the words of the input,
thread `t` taking words `t, t+T, t+2T, ...` (0-based word positions), each increment under the lock.

**Input:** `T` (`1 <= T <= 8`), then words until the end of input.
**Output:** `word count` lines in alphabetical order, then `words N`.

```cpp starter
#include <atomic>
#include <iostream>
#include <map>
#include <string>
#include <thread>
#include <vector>

class SpinLock {
public:
    void lock() {}
    bool try_lock() { return true; }
    void unlock() {}
};

int main() {
}
```

```cpp solution
#include <atomic>
#include <cstddef>
#include <iostream>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

class SpinLock {
public:
    void lock() {
        for (;;) {
            if (!locked_.exchange(true, std::memory_order_acquire)) return;   // test-and-set
            while (locked_.load(std::memory_order_relaxed)) std::this_thread::yield();   // test
        }
    }
    bool try_lock() {
        // cheap read first: don't write the cache line if it's obviously taken
        return !locked_.load(std::memory_order_relaxed) && !locked_.exchange(true, std::memory_order_acquire);
    }
    void unlock() { locked_.store(false, std::memory_order_release); }
private:
    std::atomic<bool> locked_{false};
};

int main() {
    std::size_t T;
    std::cin >> T;
    std::vector<std::string> words;
    std::string w;
    while (std::cin >> w) words.push_back(w);

    SpinLock lock;
    std::map<std::string, int> counts;
    std::vector<std::thread> ts;
    for (std::size_t t = 0; t < T; ++t)
        ts.emplace_back([&, t] {
            for (std::size_t i = t; i < words.size(); i += T) {
                std::lock_guard guard(lock);
                ++counts[words[i]];
            }
        });
    for (auto& th : ts) th.join();
    for (const auto& [word, c] : counts) std::cout << word << ' ' << c << '\n';
    std::cout << "words " << words.size() << '\n';
}
```

```hint
With `std::atomic<bool>`: `exchange(true, acquire)` returns the old value, so `false` means you got the
lock. While it's `true`, spin on `load(relaxed)` and only retry the `exchange` once it reads `false`.
```

```hint
`unlock()` must be a **release** store: it publishes the map updates made in the critical section to
the next thread that acquires the lock.
```

```stdin
2
the cat the hat the end
```

```expected
cat 1
end 1
hat 1
the 3
words 6
```

```stdin
8
a
```

```expected
a 1
words 1
```

```stdin
3
```

```expected hidden
words 0
```

```stdin
4
x y x y x y x y z Z z
```

```expected hidden
Z 1
x 4
y 4
z 2
words 11
```

```checks
must std::atomic(_flag)? :: Build the lock on std::atomic_flag or std::atomic<bool>.
must yield :: Yield while spinning.
mustnot std::mutex\b :: Implement the lock yourself instead of using std::mutex.
```
:::

:::exercise Histogram with atomic_ref {medium}
Fill a histogram stored in a **plain** `std::vector<long long>` from `T` threads, using
`std::atomic_ref<long long>` for every concurrent update (relaxed order is enough: nothing else is
published through the bins, and `join()` makes the final counts visible).

Value `x` falls into bin `x % B` (use the mathematical remainder, so negative values land in
`[0, B)` too: `((x % B) + B) % B`). Thread `t` processes the `t`-th chunk of the input.

**Input:** `B T` (`1 <= B <= 1000`, `1 <= T <= 8`), `n`, then `n` integers.
**Output:** one line per non-empty bin, `bin i: count`, in increasing `i`, then `total n`.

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
    long long B;
    std::size_t T, n;
    std::cin >> B >> T >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;

    std::vector<long long> bins(static_cast<std::size_t>(B), 0);
    std::vector<std::thread> ts;
    const std::size_t base = n / T, extra = n % T;
    std::size_t begin = 0;
    for (std::size_t t = 0; t < T; ++t) {
        const std::size_t end = begin + base + (t < extra ? 1 : 0);
        ts.emplace_back([&, begin, end] {
            for (std::size_t i = begin; i < end; ++i) {
                const auto b = static_cast<std::size_t>(((v[i] % B) + B) % B);
                std::atomic_ref<long long>(bins[b]).fetch_add(1, std::memory_order_relaxed);
            }
        });
        begin = end;
    }
    for (auto& th : ts) th.join();
    for (std::size_t i = 0; i < bins.size(); ++i)
        if (bins[i]) std::cout << "bin " << i << ": " << bins[i] << '\n';
    std::cout << "total " << n << '\n';
}
```

```hint
`std::atomic_ref<long long>(bins[b]).fetch_add(1, std::memory_order_relaxed);` creates a temporary atomic
view of the element and increments it.
```

```hint
In C++, `-7 % 3` is `-1`, not `2`. Fix the sign with `((x % B) + B) % B`.
```

```stdin
3 2
7
0 1 2 3 4 5 6
```

```expected
bin 0: 3
bin 1: 2
bin 2: 2
total 7
```

```stdin
4 3
5
-1 -5 8 -8 3
```

```expected
bin 0: 2
bin 3: 3
total 5
```

```stdin
1 8
3
-9223372036854775807 0 42
```

```expected hidden
bin 0: 3
total 3
```

```stdin
10 4
0
```

```expected hidden
total 0
```

```checks
must std::atomic_ref :: Update the plain bins through std::atomic_ref.
mustnot std::mutex :: No locks needed.
mustnot std::vector<\s*std::atomic :: Keep the bins as a plain vector and use atomic_ref.
```
:::

:::exercise A latch from atomic wait and notify {medium}
Build your own `Latch` class (like `std::latch`) from a single `std::atomic<int>` and C++20 atomic
waiting:

- `count_down()`: decrement with release semantics (use `fetch_sub`); the thread that brings the count to
  zero calls `notify_all()`.
- `wait()`: while the count is not zero, `wait` on the value you just read (with acquire semantics).

Use it like the latch exercise in the previous module: `k` worker threads each sum their chunk of the
input into a slot and count down; `main` waits on the latch and then reads the slots **before** joining
the workers (so the latch, not `join`, is what makes the slots visible).

**Input:** `k` (`1 <= k <= 8`), `n`, then `n` integers.
**Output:** `parts:` followed by the `k` partial sums, then `total S`.

```cpp starter
#include <atomic>
#include <iostream>
#include <thread>
#include <vector>

class Latch {
public:
    explicit Latch(int count) : count_(count) {}
    void count_down() {}
    void wait() {}
private:
    std::atomic<int> count_;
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

class Latch {
public:
    explicit Latch(int count) : count_(count) {}
    void count_down() {
        if (count_.fetch_sub(1, std::memory_order_acq_rel) == 1) count_.notify_all();
    }
    void wait() {
        int c = count_.load(std::memory_order_acquire);
        while (c != 0) {
            count_.wait(c, std::memory_order_acquire);   // sleeps while the value is still c
            c = count_.load(std::memory_order_acquire);
        }
    }
private:
    std::atomic<int> count_;
};

int main() {
    std::size_t k, n;
    std::cin >> k >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;

    std::vector<long long> parts(k, 0);
    Latch done(static_cast<int>(k));
    std::vector<std::thread> ts;
    const std::size_t base = n / k, extra = n % k;
    std::size_t begin = 0;
    for (std::size_t i = 0; i < k; ++i) {
        const std::size_t end = begin + base + (i < extra ? 1 : 0);
        ts.emplace_back([&, i, begin, end] {
            long long s = 0;
            for (std::size_t j = begin; j < end; ++j) s += v[j];
            parts[i] = s;
            done.count_down();
        });
        begin = end;
    }
    done.wait();
    long long total = 0;
    std::cout << "parts:";
    for (long long p : parts) {
        std::cout << ' ' << p;
        total += p;
    }
    std::cout << "\ntotal " << total << '\n';
    for (auto& t : ts) t.join();
}
```

```hint
Why `acq_rel` on the decrement? Each worker's decrement must *release* its slot write; the decrements form
a release sequence, so the acquire load in `wait()` that reads 0 synchronizes with all of them.
```

```hint
`count_.wait(c)` returns once the value is no longer `c`, but it may have dropped from 3 to 2, not to 0.
Reload and loop until it is 0.
```

```stdin
3
7
1 2 3 4 5 6 7
```

```expected
parts: 6 9 13
total 28
```

```stdin
4
2
10 -10
```

```expected
parts: 10 -10 0 0
total 0
```

```stdin
1
0
```

```expected hidden
parts: 0
total 0
```

```stdin
8
9
1 1 1 1 1 1 1 1 1000000000000
```

```expected hidden
parts: 2 1 1 1 1 1 1 1000000000000
total 1000000000008
```

```checks
must \.wait\s*\( :: Block with the atomic's wait().
must notify_all :: Wake the waiters with notify_all().
mustnot condition_variable|std::latch|std::barrier :: Build the latch from the atomic alone.
```
:::
