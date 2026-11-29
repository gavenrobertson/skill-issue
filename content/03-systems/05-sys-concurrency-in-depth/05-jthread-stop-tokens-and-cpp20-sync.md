---
title: jthread, Stop Tokens, Latches, Barriers and Semaphores
summary: C++20's cooperative cancellation (std::jthread, stop_source, stop_token, stop_callback, interruptible waits) and its synchronization primitives (std::latch, std::barrier with completion functions, counting and binary semaphores).
---

## `std::jthread`: joins itself, and can be asked to stop

Foundations introduced `std::jthread` as "a thread that joins in its destructor". Its second feature is
**cooperative cancellation**. Every `jthread` owns a `std::stop_source`. If the thread's function takes a
`std::stop_token` as its **first** parameter, the `jthread` passes one in automatically, and the function
can poll it:

```cpp run
#include <atomic>
#include <iostream>
#include <stop_token>
#include <thread>

int main() {
    std::atomic<long long> iterations{0};
    {
        std::jthread worker([&iterations](std::stop_token token) {
            while (!token.stop_requested()) {       // poll: "should I stop?"
                iterations.fetch_add(1, std::memory_order_relaxed);
            }
        });
        while (iterations.load() < 1000) { }        // let it run for a while
        // worker's destructor: request_stop(), then join()
    }
    std::cout << "stopped after at least 1000 iterations: " << (iterations.load() >= 1000) << '\n';
}
```

```output
stopped after at least 1000 iterations: 1
```

Cancellation is **cooperative**: nothing is interrupted by force. The thread decides where it's safe to
stop (between work items, never in the middle of updating a data structure). That's the only sane model;
killing a thread at an arbitrary point would leave locks held and invariants broken.

The pieces:

| Type | Role |
| --- | --- |
| `std::stop_source` | owns the stop state; `request_stop()` sets it (returns `true` the first time) |
| `std::stop_token` | a read-only view: `stop_requested()`, `stop_possible()` |
| `std::stop_callback` | registers a callback that runs when stop is requested |

`jt.request_stop()`, `jt.get_stop_source()` and `jt.get_stop_token()` give access to a `jthread`'s own
stop state. You can also create a standalone `std::stop_source` and hand its `get_token()` to many
threads, to cancel a whole group at once.

### `stop_callback`

A `std::stop_callback cb(token, f)` runs `f` when a stop is requested, **in the thread that calls
`request_stop()`**. If the stop was already requested when the callback is constructed, `f` runs
immediately in the constructing thread. Destroying the callback unregisters it. It's the tool for
waking up something that is blocked in a way that doesn't know about tokens:

```cpp run
#include <iostream>
#include <stop_token>

int main() {
    std::stop_source source;
    std::stop_token token = source.get_token();

    std::stop_callback cb(token, [] { std::cout << "callback: stop requested\n"; });
    std::cout << "requesting...\n";
    const bool first = source.request_stop();      // runs cb right here, in this thread
    std::cout << "first request: " << first << '\n';
    const bool second = source.request_stop();     // already stopped: returns false
    std::cout << "second request: " << second << '\n';

    std::stop_callback late(token, [] { std::cout << "late callback runs immediately\n"; });
}
```

```output
requesting...
callback: stop requested
first request: 1
second request: 0
late callback runs immediately
```

### Interruptible waits

A thread blocked in `cv.wait(...)` won't see a stop request until someone notifies it. C++20 gives
`std::condition_variable_any` a `wait` overload that takes a stop token and wakes up when stop is
requested:

```cpp run
#include <condition_variable>
#include <iostream>
#include <mutex>
#include <queue>
#include <stop_token>
#include <thread>

int main() {
    std::mutex m;
    std::condition_variable_any work_cv;     // _any: has the stop_token overload of wait
    std::condition_variable done_cv;         // main waits here for "all processed"
    std::queue<int> jobs;
    int processed = 0;

    std::jthread worker([&](std::stop_token st) {
        std::unique_lock lock(m);
        while (true) {
            // returns false if stop was requested while the predicate is still false
            if (!work_cv.wait(lock, st, [&] { return !jobs.empty(); })) return;
            jobs.pop();
            ++processed;
            done_cv.notify_one();            // main waits for a DIFFERENT condition: tell it
        }
    });

    for (int i = 0; i < 5; ++i) {
        {
            std::lock_guard lock(m);
            jobs.push(i);
        }
        work_cv.notify_one();
    }
    {
        std::unique_lock lock(m);
        done_cv.wait(lock, [&] { return processed == 5; });
    }
    worker.request_stop();   // wakes the worker's wait, although nobody notifies work_cv
    worker.join();
    std::cout << "processed " << processed << '\n';
}
```

```output
processed 5
```

Without the stop-token overload, `request_stop()` would set the flag but the worker would sleep in
`wait` forever, because nobody notifies it. The overload registers a `stop_callback` internally that
wakes the waiter. Note the two condition variables: the worker waits for "there is a job", `main` waits
for "everything is processed". Different conditions, different notifications.

## `std::latch`: a one-shot countdown

A `std::latch` (from `<latch>`) is created with a count. Threads call `count_down()` to decrement it and
`wait()` to block until it reaches zero. It **can't be reset**: once open, it stays open.

| Member | Meaning |
| --- | --- |
| `count_down(n = 1)` | decrement, don't wait |
| `wait()` | block until the count is zero |
| `arrive_and_wait(n = 1)` | decrement, then wait |
| `try_wait()` | `true` if the count is already zero |

Typical uses: "wait until all workers have finished initializing" or "start everyone at the same
moment" (each worker does `arrive_and_wait()`).

```cpp run
#include <iostream>
#include <latch>
#include <thread>
#include <vector>

int main() {
    const int n = 4;
    std::latch ready(n);
    std::vector<int> tables(n);
    std::vector<std::jthread> workers;
    for (int i = 0; i < n; ++i)
        workers.emplace_back([&, i] {
            tables[i] = (i + 1) * 100;   // "initialize"
            ready.count_down();          // report in, then keep running
            // ... could continue with other work here ...
        });
    ready.wait();                        // all tables are written, and visible, after this
    int total = 0;
    for (int t : tables) total += t;
    std::cout << "all ready, total " << total << '\n';
}
```

```output
all ready, total 1000
```

`count_down()` *synchronizes with* the `wait()` that returns, so writes made before `count_down()` are
visible after `wait()`.

## `std::barrier`: a reusable meeting point

A `std::barrier` (from `<barrier>`) is for algorithms that run in **phases**: every thread does its part of
phase 1, waits until all threads are done, then all start phase 2, and so on. Unlike a latch it resets
itself after each phase.

Its optional **completion function** runs exactly once per phase, on one of the threads, after everyone
has arrived and **before** anyone is released. It's the place for "between phases" work like swapping
buffers or checking for convergence. It must be `noexcept`.

```cpp run
#include <barrier>
#include <iostream>
#include <string>
#include <thread>
#include <vector>

int main() {
    const int workers = 3;
    std::vector<int> value(workers, 1);
    std::vector<std::string> log;

    int phase = 0;
    std::barrier sync(workers, [&]() noexcept {       // runs once per phase, all others waiting
        int sum = 0;
        for (int v : value) sum += v;
        log.push_back("phase " + std::to_string(phase++) + " sum " + std::to_string(sum));
    });

    std::vector<std::jthread> threads;
    for (int id = 0; id < workers; ++id)
        threads.emplace_back([&, id] {
            for (int step = 0; step < 3; ++step) {
                value[id] *= (id + 2);                 // each thread touches only its slot
                sync.arrive_and_wait();                // wait for the others (and the completion)
            }
        });
    threads.clear();                                   // jthread destructors join

    for (const auto& line : log) std::cout << line << '\n';
}
```

```output
phase 0 sum 9
phase 1 sum 29
phase 2 sum 99
```

`arrive_and_drop()` arrives and also removes the thread from future phases (for workers that finish
early). `arrive()` arrives without waiting and returns a token you can `wait()` on later.

:::quiz
Which statements about `std::barrier`'s completion function are true?

- [x] It runs once per phase, after all threads have arrived.
- [x] No thread is released from `arrive_and_wait()` until it has finished.
- [ ] It runs on a separate, dedicated thread.
- [ ] It runs once, when the barrier is destroyed.

The completion function runs on one of the participating threads (unspecified which) while the others
wait. That's why it can safely read and modify data the workers wrote in the phase that just ended.
:::

## Semaphores

A **counting semaphore** holds a number of permits. `acquire()` takes one (blocking while there are
none), `release(n = 1)` gives permits back. `std::counting_semaphore<Max>` (from `<semaphore>`) takes the
maximum count as a template parameter and the initial count as a constructor argument;
`std::binary_semaphore` is `counting_semaphore<1>`.

Two typical uses:

- **Limit concurrency**: at most `N` threads may use a resource (database connections, GPU slots) at once.
- **Signal** between threads: unlike a mutex, a semaphore has no owner, so one thread can `release()`
  what another `acquire()`s. A `binary_semaphore` starting at 0 is a lightweight "wake up" signal.

```cpp run
#include <iostream>
#include <semaphore>
#include <thread>

std::binary_semaphore ping{0}, pong{0};   // both start "empty"

int main() {
    int rally = 0;
    std::jthread other([&] {
        for (int i = 0; i < 3; ++i) {
            ping.acquire();               // wait for main's signal
            ++rally;
            pong.release();               // signal back
        }
    });
    for (int i = 0; i < 3; ++i) {
        ++rally;
        ping.release();
        pong.acquire();
    }
    std::cout << "rally " << rally << '\n';
}
```

```output
rally 6
```

`release()` *synchronizes with* the `acquire()` that takes its permit, so the two threads' increments of
`rally` never race.

| Need | Use |
| --- | --- |
| protect data | `mutex` |
| wait for a condition on shared state | `condition_variable` + `mutex` |
| wait for N events, once | `latch` |
| repeated phases with N threads | `barrier` |
| cap concurrent users / signal without shared state | `counting_semaphore` |
| cancel a thread | `jthread` + `stop_token` |

:::quiz
What does `std::jthread`'s destructor do if the thread is still running?

- [ ] Calls `std::terminate`, like `std::thread`.
- [ ] Detaches the thread.
- [x] Calls `request_stop()`, then `join()`.
- [ ] Forcibly kills the thread.

The stop request is only a flag. If the thread function never checks its `stop_token`, the `join()`
waits for it to finish normally.
:::

:::exercise Wait for initialization with a latch {easy}
Start `k` worker threads. Worker `i` computes the sum of the integers in the `i`-th chunk of the input
(chunks as in the first lesson: sizes differ by at most one, larger first), writes it to slot `i`, and
counts down a `std::latch`. `main` waits on the latch, then prints every slot and the total. Use
`std::jthread` so the threads are joined automatically.

**Input:** `k` (`1 <= k <= 8`), `n` (`n >= 0`), then `n` integers.
**Output:** `k` lines `part i: s`, then `total t`.

```cpp starter
#include <iostream>
#include <latch>
#include <thread>
#include <vector>

int main() {
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <latch>
#include <thread>
#include <vector>

int main() {
    std::size_t k, n;
    std::cin >> k >> n;
    std::vector<long long> data(n);
    for (auto& x : data) std::cin >> x;

    std::vector<long long> parts(k, 0);
    std::latch done(static_cast<std::ptrdiff_t>(k));
    std::vector<std::jthread> workers;
    const std::size_t base = n / k, extra = n % k;
    std::size_t begin = 0;
    for (std::size_t i = 0; i < k; ++i) {
        const std::size_t end = begin + base + (i < extra ? 1 : 0);
        workers.emplace_back([&, i, begin, end] {
            long long s = 0;
            for (std::size_t j = begin; j < end; ++j) s += data[j];
            parts[i] = s;
            done.count_down();
        });
        begin = end;
    }
    done.wait();
    long long total = 0;
    for (std::size_t i = 0; i < k; ++i) {
        std::cout << "part " << i << ": " << parts[i] << '\n';
        total += parts[i];
    }
    std::cout << "total " << total << '\n';
}
```

```hint
`std::latch done(k);` then each worker calls `done.count_down()` after writing its slot, and `main`
calls `done.wait()` before reading any slot.
```

```stdin
2 5
1 2 3 4 5
```

```expected
part 0: 6
part 1: 9
total 15
```

```stdin
3 1
-7
```

```expected
part 0: -7
part 1: 0
part 2: 0
total -7
```

```stdin
4 8
1000000000000 1 2 3 -4 5 6 7
```

```expected hidden
part 0: 1000000000001
part 1: 5
part 2: 1
part 3: 13
total 1000000000020
```

```checks
must std::latch :: Synchronize with a std::latch.
must std::jthread :: Use std::jthread for the workers.
mustnot \.join\(\) :: Let std::jthread join for you, and use the latch to wait for the results.
```
:::

:::exercise Phased smoothing with a barrier {medium}
Smooth an array in `R` phases using `K` threads and a `std::barrier`. Thread `t` owns the `t`-th chunk of
cells (chunk rule as before). In each phase, every cell becomes
`(left + 2 * self + right) / 4` (integer division, `left`/`right` are the neighbours from the
**previous phase**; at the ends, the missing neighbour is replaced by the cell itself).

Each thread writes its new values into a second buffer and then calls `arrive_and_wait()`. The barrier's
**completion function** swaps the buffers and records the phase's total into a log. `main` prints the log
and the final array after the threads are joined.

**Input:** `K R` (`1 <= K <= 8`, `R >= 0`), `n` (`n >= 1`), then `n` non-negative integers.
**Output:** `phase p: total` for `p = 1..R`, then the final array on one line.

```cpp starter
#include <barrier>
#include <iostream>
#include <thread>
#include <vector>

int main() {
}
```

```cpp solution
#include <barrier>
#include <cstddef>
#include <iostream>
#include <string>
#include <thread>
#include <utility>
#include <vector>

int main() {
    std::size_t K, n;
    int R;
    std::cin >> K >> R >> n;
    std::vector<long long> cur(n), next(n);
    for (auto& x : cur) std::cin >> x;

    std::vector<std::string> log;
    int phase = 0;
    std::barrier sync(static_cast<std::ptrdiff_t>(K), [&]() noexcept {
        std::swap(cur, next);
        long long total = 0;
        for (long long x : cur) total += x;
        log.push_back("phase " + std::to_string(++phase) + ": " + std::to_string(total));
    });

    {
        std::vector<std::jthread> threads;
        const std::size_t base = n / K, extra = n % K;
        std::size_t begin = 0;
        for (std::size_t t = 0; t < K; ++t) {
            const std::size_t end = begin + base + (t < extra ? 1 : 0);
            threads.emplace_back([&, begin, end] {
                for (int r = 0; r < R; ++r) {
                    for (std::size_t i = begin; i < end; ++i) {
                        const long long left = i > 0 ? cur[i - 1] : cur[i];
                        const long long right = i + 1 < n ? cur[i + 1] : cur[i];
                        next[i] = (left + 2 * cur[i] + right) / 4;
                    }
                    sync.arrive_and_wait();
                }
            });
            begin = end;
        }
    }   // join

    for (const auto& line : log) std::cout << line << '\n';
    for (std::size_t i = 0; i < n; ++i) std::cout << (i ? " " : "") << cur[i];
    std::cout << '\n';
}
```

```hint
Threads with an **empty** chunk must still call `arrive_and_wait()` every phase, or the barrier never
completes. Writing the loop as "for each phase: process my (possibly empty) range, then arrive" handles
that automatically.
```

```hint
Swap the buffers inside the completion function, not in the workers: it runs exactly once per phase,
while every worker is blocked.
```

```stdin
2 2
5
0 0 16 0 0
```

```expected
phase 1: 16
phase 2: 16
1 4 6 4 1
```

```stdin
3 0
2
9 4
```

```expected
9 4
```

```stdin
8 3
3
100 0 100
```

```expected hidden
phase 1: 200
phase 2: 198
phase 3: 197
66 65 66
```

```stdin
3 4
7
1000 0 0 0 0 0 1000
```

```expected hidden
phase 1: 2000
phase 2: 1998
phase 3: 1995
phase 4: 1994
491 327 144 70 144 327 491
```

```checks
must std::barrier :: Synchronize the phases with a std::barrier.
must arrive_and_wait :: Each worker should arrive_and_wait at the end of a phase.
```
:::

:::exercise Cap concurrency with a semaphore {medium}
`N` jobs must run on `N` separate threads, but at most `L` of them may be inside the "critical resource"
at the same time. Guard the resource with a `std::counting_semaphore<8>` initialized to `L`.

Inside the resource, a job increments a shared `std::atomic<int>` "in use" counter, updates a shared
maximum (use a `std::mutex` or an atomic compare-exchange loop), computes its result (job `i` with input
`x` computes `x * x`), decrements the counter and releases the semaphore.

**Input:** `L` (`1 <= L <= 8`), `N` (`0 <= N <= 8`), then `N` integers.
**Output:** `results:` followed by the results in job order, then `max in use <= L: yes` (or `no`).

```cpp starter
#include <atomic>
#include <iostream>
#include <semaphore>
#include <thread>
#include <vector>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <atomic>
#include <iostream>
#include <mutex>
#include <semaphore>
#include <thread>
#include <vector>

int main() {
    int L, N;
    std::cin >> L >> N;
    std::vector<long long> in(N), out(N);
    for (auto& x : in) std::cin >> x;

    std::counting_semaphore<8> slots(L);
    std::atomic<int> in_use{0};
    std::mutex max_m;
    int max_in_use = 0;
    {
        std::vector<std::jthread> jobs;
        for (int i = 0; i < N; ++i)
            jobs.emplace_back([&, i] {
                slots.acquire();
                const int now = in_use.fetch_add(1) + 1;
                {
                    std::lock_guard lock(max_m);
                    max_in_use = std::max(max_in_use, now);
                }
                out[i] = in[i] * in[i];
                in_use.fetch_sub(1);
                slots.release();
            });
    }
    std::cout << "results:";
    for (long long r : out) std::cout << ' ' << r;
    std::cout << "\nmax in use <= L: " << (max_in_use <= L ? "yes" : "no") << '\n';
}
```

```hint
`std::counting_semaphore<8> slots(L);` creates a semaphore whose count can never exceed 8, starting at
`L`. `acquire()` before entering, `release()` after leaving.
```

```hint
`fetch_add(1) + 1` gives the value **after** this job's increment, which is the number of jobs inside
the resource at that moment.
```

```stdin
2 5
1 2 3 4 5
```

```expected
results: 1 4 9 16 25
max in use <= L: yes
```

```stdin
1 8
-1 -2 -3 -4 -5 -6 -7 -8
```

```expected
results: 1 4 9 16 25 36 49 64
max in use <= L: yes
```

```stdin
3 0
```

```expected hidden
results:
max in use <= L: yes
```

```stdin
8 3
1000000 0 -1000000
```

```expected hidden
results: 1000000000000 0 1000000000000
max in use <= L: yes
```

```checks
must std::counting_semaphore :: Limit concurrency with a std::counting_semaphore.
must \.acquire\(\) :: Acquire a permit before using the resource.
must \.release\(\) :: Release the permit afterwards.
```
:::

:::exercise Cancellable parallel search {medium}
Search an array for a target value with `K` `std::jthread`s, each scanning its own chunk. The target
occurs **at most once**. When a thread finds it, it records the index and calls `request_stop()` on a
shared `std::stop_source`; every thread checks its `std::stop_token` before each element and gives up
early once a stop has been requested.

**Input:** `K` (`1 <= K <= 8`), `target`, `n` (`n >= 0`), then `n` integers.
**Output:** `found at i` or `not found`, then `stopped: yes` if a stop was requested, else `stopped: no`.

```cpp starter
#include <iostream>
#include <stop_token>
#include <thread>
#include <vector>

int main() {
}
```

```cpp solution
#include <atomic>
#include <cstddef>
#include <iostream>
#include <stop_token>
#include <thread>
#include <vector>

int main() {
    std::size_t K, n;
    long long target;
    std::cin >> K >> target >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;

    std::stop_source stop;
    std::atomic<long long> found{-1};
    {
        std::vector<std::jthread> threads;
        const std::size_t base = n / K, extra = n % K;
        std::size_t begin = 0;
        for (std::size_t t = 0; t < K; ++t) {
            const std::size_t end = begin + base + (t < extra ? 1 : 0);
            threads.emplace_back([&, begin, end, token = stop.get_token()] {
                for (std::size_t i = begin; i < end; ++i) {
                    if (token.stop_requested()) return;     // someone else found it
                    if (v[i] == target) {
                        found.store(static_cast<long long>(i));
                        stop.request_stop();
                        return;
                    }
                }
            });
            begin = end;
        }
    }
    if (found.load() >= 0) std::cout << "found at " << found.load() << '\n';
    else std::cout << "not found\n";
    std::cout << "stopped: " << (stop.stop_requested() ? "yes" : "no") << '\n';
}
```

```hint
Create one `std::stop_source` and give every thread `stop.get_token()`. All tokens from the same
source see the same stop request.
```

```hint
Store the found index in a `std::atomic<long long>` (or write it under a mutex): it's written by a
worker and read by `main`. After the `jthread`s are joined, reading it is safe either way.
```

```stdin
3 7
6
1 5 9 7 3 2
```

```expected
found at 3
stopped: yes
```

```stdin
2 100
4
1 2 3 4
```

```expected
not found
stopped: no
```

```stdin
4 -5
0
```

```expected hidden
not found
stopped: no
```

```stdin
8 42
10
0 0 0 0 0 0 0 0 0 42
```

```expected hidden
found at 9
stopped: yes
```

```checks
must std::stop_source :: Share one std::stop_source between the threads.
must stop_requested :: Check the stop token while scanning.
must std::jthread :: Use std::jthread for the workers.
```
:::
