---
title: Futures, Tasks and Thread Pools
summary: Promises and futures as one-shot channels, shared_future for broadcasting, the traps of std::async, packaged_task, and designing a thread pool with a task queue, results, idle waiting and clean shutdown.
---

## Promise and future: a one-shot channel

A `std::promise<T>` and its `std::future<T>` (from `<future>`) form a channel that carries **exactly one**
value, or one exception, from one thread to another. The producer keeps the promise, the consumer
keeps the future:

```cpp run
#include <future>
#include <iostream>
#include <stdexcept>
#include <thread>

void parse(std::promise<int> result, const char* text) {
    try {
        result.set_value(std::stoi(text));           // fulfil the promise...
    } catch (...) {
        result.set_exception(std::current_exception());   // ...or break it with an error
    }
}

int main() {
    for (const char* text : {"42", "oops"}) {
        std::promise<int> p;
        std::future<int> f = p.get_future();          // get the future BEFORE moving the promise
        std::thread t(parse, std::move(p), text);     // promises are move-only
        try {
            const int v = f.get();                    // blocks until set; rethrows exceptions
            std::cout << "value " << v << '\n';
        } catch (const std::exception& e) {
            std::cout << "error: " << e.what() << '\n';
        }
        t.join();
    }
}
```

```output
value 42
error: stoi
```

The rules:

- `get()` blocks until the value is ready, and can be called **once** (it moves the value out). After
  that `f.valid()` is `false`, and calling `get()` again is undefined behavior.
- `set_value` / `set_exception` can be called once; a second call throws `std::future_error`
  (`promise_already_satisfied`).
- If the promise is destroyed without being satisfied, the future gets a `std::future_error` with code
  `broken_promise`. That's how a consumer learns the producer died.
- `std::promise<void>` carries no value: just "it happened", a handy one-shot signal.
- `f.wait_for(duration)` returns `std::future_status::ready`, `timeout` or `deferred` without consuming
  the value.

### `shared_future`: one value, many readers

A `std::future` has a single owner. `f.share()` turns it into a `std::shared_future`, which is copyable,
and whose `get()` can be called by any number of threads (it returns a `const&`). A
`shared_future<void>` makes a neat **starting gun**: all workers wait on copies of it, and one
`set_value()` releases them all at once.

```cpp run
#include <future>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::promise<int> start;
    std::shared_future<int> go = start.get_future().share();

    std::vector<long long> results(4);
    std::vector<std::thread> workers;
    for (int i = 0; i < 4; ++i)
        workers.emplace_back([go, &results, i] {         // each worker holds its own COPY
            const int base = go.get();                   // all block here until set_value
            results[i] = static_cast<long long>(base) * (i + 1);
        });

    start.set_value(10);                                 // release everyone
    for (auto& w : workers) w.join();
    for (long long r : results) std::cout << r << ' ';
    std::cout << '\n';
}
```

```output
10 20 30 40
```

> **Pitfall:** Several threads calling `get()` on the **same** `shared_future` object is a data race
> (its member functions are not synchronized with each other). Give each thread its own copy, as the
> lambda capture `[go]` above does.

## The traps of `std::async`

`std::async(policy, f, args...)` runs `f` and returns a future for its result. Two things surprise
people:

1. With the default policy (`std::launch::async | std::launch::deferred`) the implementation may choose
   **deferred**: `f` doesn't run at all until someone calls `get()` or `wait()`, and then it runs on the
   calling thread. If you need concurrency, say `std::launch::async`.
2. The future returned by `std::async` **blocks in its destructor** until the task finishes. A
   discarded future is destroyed at the end of the full expression, so this "fire and forget" code runs
   the tasks one after another:

```cpp
std::async(std::launch::async, slow_task);   // temporary future destroyed here: waits!
std::async(std::launch::async, slow_task);   // starts only after the first one finished
```

Also, every `std::launch::async` call typically creates a new thread. For many small tasks you want a
pool of reusable threads instead.

:::quiz
`f` is a `std::future<int>` returned by `std::async(std::launch::deferred, compute)`. When does
`compute` run?

- [ ] Immediately, on a new thread.
- [ ] Immediately, on the calling thread.
- [x] When `f.get()` or `f.wait()` is first called, on the thread that calls it.
- [ ] Never: deferred tasks must be started with `f.start()`.

A deferred task is lazy evaluation: it runs synchronously in whichever thread first asks for the result.
`f.wait_for(...)` on it returns `std::future_status::deferred` without running it.
:::

## `std::packaged_task`: a callable with a future attached

A `std::packaged_task<R(Args...)>` wraps a callable. Calling the task runs the callable and stores its
return value (or the exception it throws) into a shared state; `get_future()` gives you the matching
future. It separates **what** to run from **where and when** it runs, which is exactly what a task queue
needs:

```cpp run
#include <future>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::vector<std::future<long long>> results;
    std::vector<std::thread> threads;
    for (int n : {10, 20, 30}) {
        std::packaged_task<long long()> task([n] {
            long long s = 0;
            for (int i = 1; i <= n; ++i) s += i;
            return s;
        });
        results.push_back(task.get_future());
        threads.emplace_back(std::move(task));         // a std::thread can run it (it's move-only)
    }
    for (auto& f : results) std::cout << f.get() << '\n';   // in submission order
    for (auto& t : threads) t.join();
}
```

```output
55
210
465
```

## Designing a thread pool

A thread pool keeps `N` worker threads alive and feeds them tasks through a queue. Foundations built a
small one; here are the design decisions behind a real one.

**The task type.** Workers run `std::function<void()>`. Since `std::function` must be copyable and
`packaged_task` isn't, `submit` wraps the task in a `std::shared_ptr` (C++23 adds the move-only
`std::move_only_function`, which removes the need).

**Submitting with a result.** `submit(f)` creates a `packaged_task<R()>`, keeps its future, queues a
small lambda that calls it, and returns the future. Exceptions travel through the future for free.

**Shutdown.** The destructor sets `stopping`, wakes every worker, and joins them. Workers keep taking
tasks until the queue is **empty and** `stopping` is set, so queued work is finished (draining). A pool
that should instead *cancel* pending work would clear the queue first.

**Waiting until idle.** "All submitted work is done" means the queue is empty **and** no worker is in the
middle of a task. Tracking only the queue is a classic bug: the last task has been popped but is still
running. Keep an `active` counter, updated under the same mutex.

```cpp run
#include <condition_variable>
#include <cstddef>
#include <functional>
#include <future>
#include <iostream>
#include <memory>
#include <mutex>
#include <queue>
#include <thread>
#include <type_traits>
#include <vector>

class ThreadPool {
public:
    explicit ThreadPool(std::size_t n) {
        for (std::size_t i = 0; i < n; ++i) workers_.emplace_back([this] { run(); });
    }
    ~ThreadPool() {
        {
            std::lock_guard lock(m_);
            stopping_ = true;
        }
        work_cv_.notify_all();
        for (auto& w : workers_) w.join();   // workers drain the queue first
    }

    template <typename F>
    auto submit(F f) -> std::future<std::invoke_result_t<F>> {
        using R = std::invoke_result_t<F>;
        auto task = std::make_shared<std::packaged_task<R()>>(std::move(f));
        std::future<R> result = task->get_future();
        {
            std::lock_guard lock(m_);
            queue_.push([task] { (*task)(); });
        }
        work_cv_.notify_one();
        return result;
    }

    void wait_idle() {
        std::unique_lock lock(m_);
        idle_cv_.wait(lock, [this] { return queue_.empty() && active_ == 0; });
    }

private:
    void run() {
        for (;;) {
            std::function<void()> job;
            {
                std::unique_lock lock(m_);
                work_cv_.wait(lock, [this] { return stopping_ || !queue_.empty(); });
                if (queue_.empty()) return;            // stopping and drained
                job = std::move(queue_.front());
                queue_.pop();
                ++active_;                             // popped AND running: still busy
            }
            job();                                     // run WITHOUT holding the lock
            {
                std::lock_guard lock(m_);
                --active_;
                if (queue_.empty() && active_ == 0) idle_cv_.notify_all();
            }
        }
    }

    std::mutex m_;
    std::condition_variable work_cv_, idle_cv_;
    std::queue<std::function<void()>> queue_;
    std::vector<std::thread> workers_;
    std::size_t active_ = 0;
    bool stopping_ = false;
};

int main() {
    ThreadPool pool(3);
    std::vector<std::future<int>> squares;
    for (int i = 1; i <= 5; ++i) squares.push_back(pool.submit([i] { return i * i; }));
    for (auto& f : squares) std::cout << f.get() << ' ';
    std::cout << '\n';

    auto failing = pool.submit([]() -> int { throw std::runtime_error("task failed"); });
    try {
        failing.get();
    } catch (const std::exception& e) {
        std::cout << "caught: " << e.what() << '\n';
    }

    std::vector<int> slots(8, 0);
    for (int i = 0; i < 8; ++i) pool.submit([&slots, i] { slots[i] = i * 10; });
    pool.wait_idle();                       // every slot is written now
    int sum = 0;
    for (int s : slots) sum += s;
    std::cout << "sum after idle: " << sum << '\n';
}
```

```output
1 4 9 16 25
caught: task failed
sum after idle: 280
```

Note that `submit`'s result is ignored in the last loop: unlike `std::async`'s futures, futures from a
`packaged_task` **don't** block in their destructor.

> **Warning:** A task that **waits** for another task submitted to the same pool can deadlock: if every
> worker is busy waiting, nobody is left to run the tasks they're waiting for (**pool starvation**).
> Either don't block inside pool tasks, or make waiting tasks help by running queued work themselves
> (the idea behind work-stealing schedulers).

:::quiz
A pool's `wait_idle()` waits for `queue_.empty()` only, without an `active_` counter. What can happen?

- [x] `wait_idle()` returns while the last tasks are still running, so their results aren't visible yet.
- [ ] It never returns.
- [ ] Nothing: a popped task has already finished.
- [ ] It doesn't compile.

A worker pops a task (the queue becomes empty) and only then runs it. Between the pop and the end of the
task the queue is empty but the work isn't done; reading the results then is a data race.
:::

:::exercise Promises as one-shot channels {easy}
For each input line, start a thread that receives a `std::promise<long long>` and computes the **digit
sum** of the line's text, which should be a non-negative integer of any length. If the text contains
anything other than digits (or is empty), the thread must store an exception with the message
`bad number` using `set_exception`.

Start all the threads first, keeping their futures, then print the results **in input order**, then
join the threads.

**Input:** lines of text until end of input.
**Output:** for each line, the digit sum, or `error: bad number`.

```cpp starter
#include <future>
#include <iostream>
#include <string>
#include <thread>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <future>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

void digit_sum(std::promise<long long> p, std::string text) {
    try {
        if (text.empty()) throw std::invalid_argument("bad number");
        long long sum = 0;
        for (char c : text) {
            if (c < '0' || c > '9') throw std::invalid_argument("bad number");
            sum += c - '0';
        }
        p.set_value(sum);
    } catch (...) {
        p.set_exception(std::current_exception());
    }
}

int main() {
    std::vector<std::future<long long>> results;
    std::vector<std::thread> threads;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::promise<long long> p;
        results.push_back(p.get_future());
        threads.emplace_back(digit_sum, std::move(p), line);
    }
    for (auto& f : results) {
        try {
            const long long v = f.get();
            std::cout << v << '\n';
        } catch (const std::exception& e) {
            std::cout << "error: " << e.what() << '\n';
        }
    }
    for (auto& t : threads) t.join();
}
```

```hint
Call `p.get_future()` **before** `std::move(p)` into the thread: after the move, `p` is empty.
```

```hint
Inside the thread, wrap the work in `try { ... } catch (...) { p.set_exception(std::current_exception()); }`.
`f.get()` in `main` rethrows it.
```

```stdin
12345
999999999999999999999999
0
```

```expected
15
216
0
```

```stdin
42
4 2
-7

x
```

```expected
6
error: bad number
error: bad number
error: bad number
error: bad number
```

```stdin
00000000000000000000000000000000000000000000000001
```

```expected hidden
1
```

```checks
must std::promise :: Send each result through a std::promise.
must set_exception :: Report bad input with set_exception.
```
:::

:::exercise Parallel map with packaged tasks {medium}
Write `parallel_map`: split the input into `k` chunks (sizes differing by at most one, larger chunks
first), wrap the processing of each chunk in a `std::packaged_task<std::vector<long long>()>`, run each
task on its own thread, and collect the chunks from the futures **in order**.

The function applied to each element `x` is `f(x) = x * x - 1`, but it throws
`std::domain_error("negative input " + std::to_string(x))` for negative `x`. If any chunk fails, print
`error in chunk i: <message>` for the **first failing chunk** (lowest `i`) instead of the results. Every
thread must still be joined.

**Input:** `k` (`1 <= k <= 8`), `n` (`n >= 0`), then `n` integers.
**Output:** the results separated by spaces on one line (an empty line if `n == 0`), or the error line.

```cpp starter
#include <future>
#include <iostream>
#include <thread>
#include <vector>

int main() {
}
```

```cpp solution
#include <cstddef>
#include <future>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

long long f(long long x) {
    if (x < 0) throw std::domain_error("negative input " + std::to_string(x));
    return x * x - 1;
}

int main() {
    std::size_t k, n;
    std::cin >> k >> n;
    std::vector<long long> in(n);
    for (auto& x : in) std::cin >> x;

    std::vector<std::future<std::vector<long long>>> parts;
    std::vector<std::thread> threads;
    const std::size_t base = n / k, extra = n % k;
    std::size_t begin = 0;
    for (std::size_t c = 0; c < k; ++c) {
        const std::size_t end = begin + base + (c < extra ? 1 : 0);
        std::packaged_task<std::vector<long long>()> task([&in, begin, end] {
            std::vector<long long> out;
            for (std::size_t i = begin; i < end; ++i) out.push_back(f(in[i]));
            return out;
        });
        parts.push_back(task.get_future());
        threads.emplace_back(std::move(task));
        begin = end;
    }

    std::vector<long long> result;
    std::string error;
    for (std::size_t c = 0; c < k; ++c) {
        try {
            auto part = parts[c].get();
            result.insert(result.end(), part.begin(), part.end());
        } catch (const std::exception& e) {
            if (error.empty()) error = "error in chunk " + std::to_string(c) + ": " + e.what();
        }
    }
    for (auto& t : threads) t.join();

    if (!error.empty()) {
        std::cout << error << '\n';
        return 0;
    }
    for (std::size_t i = 0; i < result.size(); ++i) std::cout << (i ? " " : "") << result[i];
    std::cout << '\n';
}
```

```hint
`std::thread t(std::move(task));` runs a packaged task on a thread. Get its future first.
```

```hint
Don't `return` from `main` as soon as you see an error: the other threads would still be joinable when
their `std::thread` objects are destroyed, which calls `std::terminate`. Join first, then print.
```

```stdin
2 5
1 2 3 4 5
```

```expected
0 3 8 15 24
```

```stdin
3 6
4 -2 1 -9 0 -5
```

```expected
error in chunk 0: negative input -2
```

```stdin
4 3
7 8 -1
```

```expected hidden
error in chunk 2: negative input -1
```

```stdin
3 0
```

```expected hidden

```

```stdin
1 2
1000000 0
```

```expected hidden
999999999999 -1
```

```checks
must packaged_task :: Wrap each chunk in a std::packaged_task.
mustnot std::async :: Run the tasks on threads you start yourself.
```
:::

:::exercise Pool rounds with wait_idle {medium}
Build a thread pool with `submit(std::function<void()>)` and `wait_idle()` (returns when the queue is
empty **and** no task is running), then use it to run a simulation in **rounds**.

An array of `n` integers evolves for `R` rounds. In each round, cell `i` becomes the sum of its left
neighbour, itself and its right neighbour **from the previous round** (missing neighbours count as 0),
modulo `1000003`. Submit one task per cell that reads the old array and writes the new one, call
`wait_idle()`, then swap the arrays. Use a pool of **3** workers for every round.

**Input:** `n R` (`n >= 1`, `R >= 0`), then `n` integers in `[0, 1000003)`.
**Output:** after each round, the round number and the sum of all cells (mod `1000003`) as
`round r: s`; then the final array on one line.

```cpp starter
#include <condition_variable>
#include <functional>
#include <iostream>
#include <mutex>
#include <queue>
#include <thread>
#include <vector>

class ThreadPool {
public:
    explicit ThreadPool(std::size_t) {}
    void submit(std::function<void()> f) { f(); }
    void wait_idle() {}
};

int main() {
}
```

```cpp solution
#include <condition_variable>
#include <cstddef>
#include <functional>
#include <iostream>
#include <mutex>
#include <queue>
#include <thread>
#include <utility>
#include <vector>

class ThreadPool {
public:
    explicit ThreadPool(std::size_t n) {
        for (std::size_t i = 0; i < n; ++i) workers_.emplace_back([this] { run(); });
    }
    ~ThreadPool() {
        {
            std::lock_guard lock(m_);
            stopping_ = true;
        }
        work_cv_.notify_all();
        for (auto& w : workers_) w.join();
    }
    void submit(std::function<void()> f) {
        {
            std::lock_guard lock(m_);
            queue_.push(std::move(f));
        }
        work_cv_.notify_one();
    }
    void wait_idle() {
        std::unique_lock lock(m_);
        idle_cv_.wait(lock, [this] { return queue_.empty() && active_ == 0; });
    }
private:
    void run() {
        for (;;) {
            std::function<void()> job;
            {
                std::unique_lock lock(m_);
                work_cv_.wait(lock, [this] { return stopping_ || !queue_.empty(); });
                if (queue_.empty()) return;
                job = std::move(queue_.front());
                queue_.pop();
                ++active_;
            }
            job();
            {
                std::lock_guard lock(m_);
                --active_;
                if (queue_.empty() && active_ == 0) idle_cv_.notify_all();
            }
        }
    }
    std::mutex m_;
    std::condition_variable work_cv_, idle_cv_;
    std::queue<std::function<void()>> queue_;
    std::vector<std::thread> workers_;
    std::size_t active_ = 0;
    bool stopping_ = false;
};

int main() {
    constexpr long long MOD = 1000003;
    std::size_t n;
    int R;
    std::cin >> n >> R;
    std::vector<long long> cur(n), next(n);
    for (auto& x : cur) std::cin >> x;

    ThreadPool pool(3);
    for (int r = 1; r <= R; ++r) {
        for (std::size_t i = 0; i < n; ++i) {
            pool.submit([&cur, &next, i, n] {
                long long v = cur[i];
                if (i > 0) v += cur[i - 1];
                if (i + 1 < n) v += cur[i + 1];
                next[i] = v % MOD;
            });
        }
        pool.wait_idle();
        std::swap(cur, next);
        long long s = 0;
        for (long long x : cur) s = (s + x) % MOD;
        std::cout << "round " << r << ": " << s << '\n';
    }
    for (std::size_t i = 0; i < n; ++i) std::cout << (i ? " " : "") << cur[i];
    std::cout << '\n';
}
```

```hint
Count running tasks in an `active_` member: increment it when a worker **pops** a job (under the lock),
decrement it after the job returns (under the lock), and notify `idle_cv_` when the queue is empty and
`active_` reaches 0.
```

```hint
The tasks capture the arrays by reference. Swapping them is only safe once `wait_idle()` has returned;
the mutex handoff in `wait_idle` is what makes the tasks' writes visible to `main`.
```

```stdin
5 2
1 0 0 0 1
```

```expected
round 1: 4
round 2: 10
2 2 2 2 2
```

```stdin
1 3
7
```

```expected
round 1: 7
round 2: 7
round 3: 7
7
```

```stdin
4 0
1 2 3 4
```

```expected hidden
1 2 3 4
```

```stdin
6 12
1000002 1 2 3 4 5
```

```expected hidden
round 1: 38
round 2: 105
round 3: 292
round 4: 815
round 5: 2279
round 6: 6379
round 7: 17864
round 8: 50040
round 9: 140189
round 10: 392772
round 11: 100478
round 12: 83410
275612 513098 669541 702601 587383 335184
```

```checks
must std::condition_variable :: Workers and wait_idle should block on condition variables.
must std::thread :: The pool owns real worker threads.
mustnot sleep_for|yield :: Don't poll: wait on a condition variable.
```
:::
