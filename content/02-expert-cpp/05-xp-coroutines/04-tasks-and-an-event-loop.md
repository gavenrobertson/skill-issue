---
title: Tasks, Symmetric Transfer and an Event Loop
summary: A lazy Task<T> that can co_await other tasks, continuations and why await_suspend should return a handle (symmetric transfer), std::noop_coroutine, and a deterministic single-threaded scheduler that runs many jobs round-robin.
---

## From generators to tasks

A generator is pulled by its consumer. A **task** is the other big family: a coroutine that computes
**one** result and that **other coroutines can `co_await`**. When task `A` does
`int x = co_await B();`, three things must happen:

1. `A` suspends,
2. `B` starts running,
3. when `B` finishes, `A` is resumed with `B`'s result.

The piece of state that makes step 3 possible is the **continuation**: the handle of the coroutine
waiting for `B`, stored in `B`'s promise. Real async libraries (Asio, cppcoro, libunifex, `std::execution`
in C++26) are built on exactly this idea. Instead of callbacks nested five levels deep, you write
straight-line code with `co_await` at the points where you'd wait.

## A Task<T>

```cpp
template <typename T>
class Task {
public:
    struct promise_type {
        std::optional<T> value;
        std::exception_ptr error;
        std::coroutine_handle<> continuation = std::noop_coroutine();   // who to resume when we finish

        Task get_return_object() { return Task{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }   // lazy: start when awaited

        struct FinalAwaiter {
            bool await_ready() const noexcept { return false; }
            std::coroutine_handle<> await_suspend(std::coroutine_handle<promise_type> h) const noexcept {
                return h.promise().continuation;                        // jump back to the awaiter
            }
            void await_resume() const noexcept {}
        };
        FinalAwaiter final_suspend() noexcept { return {}; }

        void return_value(T v) { value = std::move(v); }
        void unhandled_exception() noexcept { error = std::current_exception(); }
    };
    using handle_type = std::coroutine_handle<promise_type>;

    explicit Task(handle_type h) : h_(h) {}
    Task(Task&& o) noexcept : h_(std::exchange(o.h_, {})) {}
    Task(const Task&) = delete;
    ~Task() { if (h_) h_.destroy(); }

    // A Task is itself an awaiter:
    bool await_ready() const noexcept { return false; }
    std::coroutine_handle<> await_suspend(std::coroutine_handle<> awaiting) noexcept {
        h_.promise().continuation = awaiting;   // remember who is waiting for us
        return h_;                              // ...and start running *this* task right now
    }
    T await_resume() {
        if (h_.promise().error) std::rethrow_exception(h_.promise().error);
        return std::move(*h_.promise().value);
    }

private:
    handle_type h_;
};
```

Read the life of `int x = co_await child();` inside `parent`:

1. `child()` creates the child's frame, which suspends immediately (lazy) and returns a `Task`.
2. `co_await` on that `Task`: `await_ready` is `false`, so `parent` suspends and
   `await_suspend(parent_handle)` runs. It stores `parent_handle` as the child's continuation and
   **returns the child's handle**, which means "resume the child now".
3. The child runs to `co_return v;` → `return_value(v)` → `final_suspend`. The `FinalAwaiter` returns
   the continuation, so `parent` is resumed.
4. `parent` continues in `await_resume`, which hands it `v` (or rethrows the child's exception). The
   temporary `Task` is destroyed at the end of the statement, destroying the child's frame.

`std::noop_coroutine()` returns a handle to a coroutine that does nothing when resumed. It's the
default continuation: if nobody awaits a task, finishing it "resumes nothing" and control returns to
whoever called `resume()`.

## Symmetric transfer: why return a handle?

You could write `await_suspend` the naive way:

```cpp
void await_suspend(std::coroutine_handle<> awaiting) noexcept {
    h_.promise().continuation = awaiting;
    h_.resume();                       // run the child INSIDE this call
}
// and in FinalAwaiter:
void await_suspend(std::coroutine_handle<promise_type> h) noexcept { h.promise().continuation.resume(); }
```

It works for small examples, but every `co_await` now **nests**: the parent's `resume()` calls the
child's body, whose final suspension calls the parent's body, which awaits the next child inside that
call, and so on. A loop that awaits a million tasks that complete immediately piles up a million
stack frames and crashes.

Returning a `std::coroutine_handle<>` from `await_suspend` is **symmetric transfer**: the current
coroutine suspends and the returned one is resumed *in its place*, like a tail call, so the stack
doesn't grow. The standard requires this to work without unbounded stack growth, and that's why
production task types always use it.

> **Note:** GCC implements symmetric transfer as a real tail call when optimizing (`-O2`). At `-O0` or
> `-O1`, very long synchronous chains (tens of thousands of nested awaits) can still overflow the stack.
> Clang and MSVC behave similarly at low optimization levels. Don't rely on unbounded depth in debug
> builds.

## Running tasks: a trace

At the top level there is no coroutine to `co_await` the task, so we resume it by hand. That works as
long as nothing in the chain suspends waiting for something external (the next section adds a
scheduler for that):

```cpp run
#include <coroutine>
#include <exception>
#include <iostream>
#include <optional>
#include <utility>

template <typename T>
class Task {
public:
    struct promise_type {
        std::optional<T> value;
        std::exception_ptr error;
        std::coroutine_handle<> continuation = std::noop_coroutine();
        Task get_return_object() { return Task{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        struct FinalAwaiter {
            bool await_ready() const noexcept { return false; }
            std::coroutine_handle<> await_suspend(std::coroutine_handle<promise_type> h) const noexcept {
                return h.promise().continuation;
            }
            void await_resume() const noexcept {}
        };
        FinalAwaiter final_suspend() noexcept { return {}; }
        void return_value(T v) { value = std::move(v); }
        void unhandled_exception() noexcept { error = std::current_exception(); }
    };
    using handle_type = std::coroutine_handle<promise_type>;
    explicit Task(handle_type h) : h_(h) {}
    Task(Task&& o) noexcept : h_(std::exchange(o.h_, {})) {}
    Task(const Task&) = delete;
    ~Task() { if (h_) h_.destroy(); }

    bool await_ready() const noexcept { return false; }
    std::coroutine_handle<> await_suspend(std::coroutine_handle<> awaiting) noexcept {
        h_.promise().continuation = awaiting;
        return h_;
    }
    T await_resume() {
        if (h_.promise().error) std::rethrow_exception(h_.promise().error);
        return std::move(*h_.promise().value);
    }
    T get() {                              // top-level driver for chains that never wait externally
        h_.resume();
        return await_resume();
    }
private:
    handle_type h_;
};

Task<int> leaf(int x) {
    std::cout << "    leaf(" << x << ")\n";
    co_return x * x;
}

Task<int> middle(int a, int b) {
    std::cout << "  middle start\n";
    int first = co_await leaf(a);           // separate statements: the order of evaluation
    int second = co_await leaf(b);          // of operands of + would be unspecified
    std::cout << "  middle got " << first << " and " << second << '\n';
    co_return first + second;
}

Task<int> top() {
    std::cout << "top start\n";
    int r = co_await middle(3, 4);
    std::cout << "top got " << r << '\n';
    co_return r * 10;
}

int main() {
    Task<int> t = top();
    std::cout << "nothing has run yet\n";
    int r = t.get();                       // the whole chain runs inside this call
    std::cout << "result " << r << '\n';
}
```

```output
nothing has run yet
top start
  middle start
    leaf(3)
    leaf(4)
  middle got 9 and 16
top got 25
result 250
```

The whole chain ran inside the one `t.get()` call, jumping between frames with symmetric transfer.

## A deterministic event loop

The real point of tasks is to suspend while **waiting** and let other work run. In a single thread,
the thing that decides what runs next is a **scheduler** (event loop): a queue of coroutine handles
that are ready to run.

- `spawn(job)`: put a new top-level job in the ready queue (and keep ownership of its frame),
- `co_await sched.yield()`: "I'm willing to let others run": the awaiter pushes the current handle to
  the back of the queue and suspends,
- `run()`: pop the front handle and resume it, until the queue is empty.

Because there is one thread and a FIFO queue, the interleaving is **completely deterministic**, which
makes it easy to test (and it's how many game engines run scripts, and how async runtimes work inside
each thread). Top-level work uses a small `Job` type, and jobs can still `co_await` `Task`s:

```cpp run
#include <coroutine>
#include <deque>
#include <exception>
#include <iostream>
#include <optional>
#include <string>
#include <utility>
#include <vector>

template <typename T>
class Task {
public:
    struct promise_type {
        std::optional<T> value;
        std::exception_ptr error;
        std::coroutine_handle<> continuation = std::noop_coroutine();
        Task get_return_object() { return Task{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        struct FinalAwaiter {
            bool await_ready() const noexcept { return false; }
            std::coroutine_handle<> await_suspend(std::coroutine_handle<promise_type> h) const noexcept {
                return h.promise().continuation;
            }
            void await_resume() const noexcept {}
        };
        FinalAwaiter final_suspend() noexcept { return {}; }
        void return_value(T v) { value = std::move(v); }
        void unhandled_exception() noexcept { error = std::current_exception(); }
    };
    using handle_type = std::coroutine_handle<promise_type>;
    explicit Task(handle_type h) : h_(h) {}
    Task(Task&& o) noexcept : h_(std::exchange(o.h_, {})) {}
    Task(const Task&) = delete;
    ~Task() { if (h_) h_.destroy(); }
    bool await_ready() const noexcept { return false; }
    std::coroutine_handle<> await_suspend(std::coroutine_handle<> awaiting) noexcept {
        h_.promise().continuation = awaiting;
        return h_;
    }
    T await_resume() {
        if (h_.promise().error) std::rethrow_exception(h_.promise().error);
        return std::move(*h_.promise().value);
    }
private:
    handle_type h_;
};

struct Job {                                  // a top-level, scheduler-owned coroutine
    struct promise_type {
        Job get_return_object() { return Job{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    std::coroutine_handle<promise_type> h;
    explicit Job(std::coroutine_handle<promise_type> handle) : h(handle) {}
    Job(Job&& o) noexcept : h(std::exchange(o.h, {})) {}
    ~Job() { if (h) h.destroy(); }
};

class Scheduler {
public:
    void spawn(Job job) {
        ready_.push_back(job.h);
        jobs_.push_back(std::move(job));      // the scheduler owns (and finally destroys) the frames
    }
    auto yield() {
        struct Awaiter {
            Scheduler& s;
            bool await_ready() const noexcept { return false; }
            void await_suspend(std::coroutine_handle<> h) const { s.ready_.push_back(h); }
            void await_resume() const noexcept {}
        };
        return Awaiter{*this};
    }
    void run() {
        while (!ready_.empty()) {
            std::coroutine_handle<> h = ready_.front();
            ready_.pop_front();
            h.resume();
        }
    }
private:
    std::deque<std::coroutine_handle<>> ready_;
    std::vector<Job> jobs_;
};

Task<int> slow_square(Scheduler& s, int x) {
    co_await s.yield();                       // a subtask can suspend too: its handle is queued
    co_return x * x;
}

Job worker(Scheduler& s, std::string name, int steps) {
    for (int i = 1; i <= steps; ++i) {
        std::cout << name << " step " << i << '\n';
        co_await s.yield();
    }
    int sq = co_await slow_square(s, steps);
    std::cout << name << " done, square " << sq << '\n';
}

int main() {
    Scheduler s;
    s.spawn(worker(s, "A", 3));
    s.spawn(worker(s, "B", 1));
    s.spawn(worker(s, "C", 2));
    s.run();
}
```

```output
A step 1
B step 1
C step 1
A step 2
C step 2
A step 3
B done, square 1
C done, square 4
A done, square 9
```

Trace `B` to see the machinery: after `B step 1` it yields. On its next turn its loop ends, it awaits
`slow_square`, symmetric transfer starts the subtask, and the subtask yields, so **the subtask's**
handle goes into the queue (not `B`'s). When that handle is resumed, the subtask finishes and its
final awaiter transfers straight back into `B`, which prints `B done`.

### Extending the loop: virtual time

Add a timer list to the scheduler and you have a full event loop. `co_await sched.sleep(n)` stores
`(now + n, handle)` in a `std::multimap` (ordered by wake time; equal keys keep insertion order). When
the ready queue is empty, `run()` advances `now` to the earliest wake time and moves every timer that
is due into the ready queue. Real event loops do the same with a real clock and with "socket became
readable" events from the operating system.

```cpp
void run() {
    while (!ready_.empty() || !timers_.empty()) {
        if (ready_.empty()) {
            now_ = timers_.begin()->first;                   // jump the clock forward
            while (!timers_.empty() && timers_.begin()->first <= now_) {
                ready_.push_back(timers_.begin()->second);
                timers_.erase(timers_.begin());
            }
        }
        auto h = ready_.front();
        ready_.pop_front();
        h.resume();
    }
}
```

:::quiz
In the scheduler example, a job runs `int sq = co_await slow_square(s, 2);` and `slow_square` does
`co_await s.yield();`. Which handle does the yield awaiter push into the ready queue?

- [ ] the job's handle
- [x] `slow_square`'s handle
- [ ] both handles
- [ ] none: subtasks can't yield

The awaiter receives the handle of the coroutine that executed the `co_await`, which is the subtask.
The job is not in the queue at all: it's parked as the subtask's continuation and will be resumed by
the subtask's final awaiter.
:::

:::quiz
What is the main benefit of returning a `std::coroutine_handle<>` from `await_suspend` instead of
calling `resume()` on it inside `await_suspend`?

- [ ] It makes the coroutine run on another thread.
- [ ] It avoids heap-allocating the coroutine frame.
- [x] Control transfers to the other coroutine without growing the call stack.
- [ ] It allows `await_resume` to return a value.

Symmetric transfer is a tail call between coroutines: the suspended coroutine's `await_suspend` call
is finished before the next coroutine runs, so long chains don't nest.
:::

:::exercise Wire up symmetric transfer {medium}
The `Task<T>` below is almost complete, but its two transfer points are stubs that return
`std::noop_coroutine()`, so an awaited task never starts. Fix them:

- `Task::await_suspend(awaiting)` must store `awaiting` as the task's continuation and return the
  task's own handle.
- `FinalAwaiter::await_suspend(h)` must return `h.promise().continuation`.

The program computes a sum by divide and conquer: `total(span)` awaits `total` of each half (leaves
are single elements, an empty span is `0`) and counts how many `total` coroutines were created.

**Input:** `n`, then `n` integers.
**Output:** `sum S` and `tasks T` on two lines. For `4` / `1 2 3 4`: `sum 10` and `tasks 7`.

```cpp starter
#include <coroutine>
#include <cstddef>
#include <exception>
#include <iostream>
#include <optional>
#include <span>
#include <utility>
#include <vector>

template <typename T>
class Task {
public:
    struct promise_type {
        std::optional<T> value;
        std::exception_ptr error;
        std::coroutine_handle<> continuation = std::noop_coroutine();
        Task get_return_object() { return Task{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        struct FinalAwaiter {
            bool await_ready() const noexcept { return false; }
            std::coroutine_handle<> await_suspend(std::coroutine_handle<promise_type>) const noexcept {
                return std::noop_coroutine();                // TODO
            }
            void await_resume() const noexcept {}
        };
        FinalAwaiter final_suspend() noexcept { return {}; }
        void return_value(T v) { value = std::move(v); }
        void unhandled_exception() noexcept { error = std::current_exception(); }
    };
    using handle_type = std::coroutine_handle<promise_type>;
    explicit Task(handle_type h) : h_(h) {}
    Task(Task&& o) noexcept : h_(std::exchange(o.h_, {})) {}
    Task(const Task&) = delete;
    ~Task() { if (h_) h_.destroy(); }

    bool await_ready() const noexcept { return false; }
    std::coroutine_handle<> await_suspend(std::coroutine_handle<>) noexcept {
        return std::noop_coroutine();                        // TODO
    }
    T await_resume() {
        if (h_.promise().error) std::rethrow_exception(h_.promise().error);
        return std::move(*h_.promise().value);
    }
    T get() {
        h_.resume();
        if (!h_.done() || !h_.promise().value) {
            std::cout << "task did not finish\n";
            return T{};
        }
        return await_resume();
    }
private:
    handle_type h_;
};

int created = 0;

Task<long long> total(std::span<const long long> xs) {
    ++created;
    if (xs.empty()) co_return 0;
    if (xs.size() == 1) co_return xs[0];
    std::size_t mid = xs.size() / 2;
    long long left = co_await total(xs.first(mid));
    long long right = co_await total(xs.subspan(mid));
    co_return left + right;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;
    Task<long long> t = total(v);
    std::cout << "sum " << t.get() << '\n';
    std::cout << "tasks " << created << '\n';
}
```

```cpp solution
#include <coroutine>
#include <cstddef>
#include <exception>
#include <iostream>
#include <optional>
#include <span>
#include <utility>
#include <vector>

template <typename T>
class Task {
public:
    struct promise_type {
        std::optional<T> value;
        std::exception_ptr error;
        std::coroutine_handle<> continuation = std::noop_coroutine();
        Task get_return_object() { return Task{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        struct FinalAwaiter {
            bool await_ready() const noexcept { return false; }
            std::coroutine_handle<> await_suspend(std::coroutine_handle<promise_type> h) const noexcept {
                return h.promise().continuation;
            }
            void await_resume() const noexcept {}
        };
        FinalAwaiter final_suspend() noexcept { return {}; }
        void return_value(T v) { value = std::move(v); }
        void unhandled_exception() noexcept { error = std::current_exception(); }
    };
    using handle_type = std::coroutine_handle<promise_type>;
    explicit Task(handle_type h) : h_(h) {}
    Task(Task&& o) noexcept : h_(std::exchange(o.h_, {})) {}
    Task(const Task&) = delete;
    ~Task() { if (h_) h_.destroy(); }

    bool await_ready() const noexcept { return false; }
    std::coroutine_handle<> await_suspend(std::coroutine_handle<> awaiting) noexcept {
        h_.promise().continuation = awaiting;
        return h_;
    }
    T await_resume() {
        if (h_.promise().error) std::rethrow_exception(h_.promise().error);
        return std::move(*h_.promise().value);
    }
    T get() {
        h_.resume();
        if (!h_.done() || !h_.promise().value) {
            std::cout << "task did not finish\n";
            return T{};
        }
        return await_resume();
    }
private:
    handle_type h_;
};

int created = 0;

Task<long long> total(std::span<const long long> xs) {
    ++created;
    if (xs.empty()) co_return 0;
    if (xs.size() == 1) co_return xs[0];
    std::size_t mid = xs.size() / 2;
    long long left = co_await total(xs.first(mid));
    long long right = co_await total(xs.subspan(mid));
    co_return left + right;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;
    Task<long long> t = total(v);
    std::cout << "sum " << t.get() << '\n';
    std::cout << "tasks " << created << '\n';
}
```

```hint
`Task::await_suspend` receives the **awaiting** coroutine. Save it in `h_.promise().continuation`, then
`return h_;` so the child starts immediately.
```

```hint
The final awaiter gets the finishing task's own handle `h`; return `h.promise().continuation`. For the
top-level task that is still `std::noop_coroutine()`, which makes `h_.resume()` in `get()` return.
```

```stdin
4
1 2 3 4
```

```expected
sum 10
tasks 7
```

```stdin
0
```

```expected
sum 0
tasks 1
```

```stdin
5
-5 10 -15 20 1000000000000
```

```expected hidden
sum 1000000000010
tasks 9
```

```checks
must continuation\s*=\s*\w :: Store the awaiting coroutine as the continuation.
must return\s+h\s*\.\s*promise\s*\(\s*\)\s*\.\s*continuation :: The final awaiter must transfer to the continuation.
```
:::

:::exercise Round-robin with a tick counter {medium}
Extend the scheduler. `Scheduler::run()` must count every `resume()` it performs in a member `ticks_`
(starting at 0, incremented **before** each resume), and expose it as `int ticks() const`.

Write the job `worker(Scheduler& s, std::string name, int steps)`: for `i = 1..steps` it prints
`name i/steps` and yields; after the loop it prints `name finished at tick T` with the current
`s.ticks()`. `main` must spawn one worker per input line, in input order, run the scheduler, and print
`total ticks T`.

**Input:** `k`, then `k` lines `name steps` (`steps >= 0`).
**Output:** the trace. For `2` / `A 2` / `B 1`:

```
A 1/2
B 1/1
A 2/2
B finished at tick 4
A finished at tick 5
total ticks 5
```

```cpp starter
#include <coroutine>
#include <deque>
#include <exception>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Job {
    struct promise_type {
        Job get_return_object() { return Job{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    std::coroutine_handle<promise_type> h;
    explicit Job(std::coroutine_handle<promise_type> handle) : h(handle) {}
    Job(Job&& o) noexcept : h(std::exchange(o.h, {})) {}
    ~Job() { if (h) h.destroy(); }
};

class Scheduler {
public:
    void spawn(Job job) {
        ready_.push_back(job.h);
        jobs_.push_back(std::move(job));
    }
    auto yield() {
        struct Awaiter {
            Scheduler& s;
            bool await_ready() const noexcept { return false; }
            void await_suspend(std::coroutine_handle<> h) const { s.ready_.push_back(h); }
            void await_resume() const noexcept {}
        };
        return Awaiter{*this};
    }
    void run() {
        while (!ready_.empty()) {
            std::coroutine_handle<> h = ready_.front();
            ready_.pop_front();
            h.resume();
        }
    }
private:
    std::deque<std::coroutine_handle<>> ready_;
    std::vector<Job> jobs_;
};

int main() {
    int k;
    std::cin >> k;
    Scheduler s;
    s.run();
}
```

```cpp solution
#include <coroutine>
#include <deque>
#include <exception>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Job {
    struct promise_type {
        Job get_return_object() { return Job{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    std::coroutine_handle<promise_type> h;
    explicit Job(std::coroutine_handle<promise_type> handle) : h(handle) {}
    Job(Job&& o) noexcept : h(std::exchange(o.h, {})) {}
    ~Job() { if (h) h.destroy(); }
};

class Scheduler {
public:
    void spawn(Job job) {
        ready_.push_back(job.h);
        jobs_.push_back(std::move(job));
    }
    auto yield() {
        struct Awaiter {
            Scheduler& s;
            bool await_ready() const noexcept { return false; }
            void await_suspend(std::coroutine_handle<> h) const { s.ready_.push_back(h); }
            void await_resume() const noexcept {}
        };
        return Awaiter{*this};
    }
    void run() {
        while (!ready_.empty()) {
            std::coroutine_handle<> h = ready_.front();
            ready_.pop_front();
            ++ticks_;
            h.resume();
        }
    }
    int ticks() const { return ticks_; }
private:
    std::deque<std::coroutine_handle<>> ready_;
    std::vector<Job> jobs_;
    int ticks_ = 0;
};

Job worker(Scheduler& s, std::string name, int steps) {
    for (int i = 1; i <= steps; ++i) {
        std::cout << name << ' ' << i << '/' << steps << '\n';
        co_await s.yield();
    }
    std::cout << name << " finished at tick " << s.ticks() << '\n';
}

int main() {
    int k;
    std::cin >> k;
    Scheduler s;
    for (int i = 0; i < k; ++i) {
        std::string name;
        int steps;
        std::cin >> name >> steps;
        s.spawn(worker(s, name, steps));
    }
    s.run();
    std::cout << "total ticks " << s.ticks() << '\n';
}
```

```hint
A worker with `steps` yields is resumed `steps + 1` times: once to start, and once after each yield.
So the total is the sum of `steps + 1` over all workers.
```

```hint
Spawn with `s.spawn(worker(s, name, steps));` inside the reading loop. `name` is taken by value, so the
coroutine frame keeps its own copy even though the local `name` changes on the next iteration.
```

```stdin
2
A 2
B 1
```

```expected
A 1/2
B 1/1
A 2/2
B finished at tick 4
A finished at tick 5
total ticks 5
```

```stdin
1
solo 0
```

```expected
solo finished at tick 1
total ticks 1
```

```stdin
3
x 1
y 3
z 0
```

```expected hidden
x 1/1
y 1/3
z finished at tick 3
x finished at tick 4
y 2/3
y 3/3
y finished at tick 7
total ticks 7
```

```stdin
0
```

```expected hidden
total ticks 0
```

```checks
must co_await\s+s\s*\.\s*yield :: Yield to the scheduler with co_await s.yield().
must ticks_ :: Count the resumes in a ticks_ member.
```
:::
