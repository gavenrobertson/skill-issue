---
title: "Coroutines: Challenges"
summary: Hard problems built on hand-written coroutine types. A lazy generator pipeline with a pull counter, a virtual-time event loop, a bounded channel between producer and consumer jobs, a lazy k-way merge, and a push-driven protocol parser.
---

These problems ask you to build coroutine machinery yourself: no `std::generator`, no libraries.
Each one is a small but real program, the kind of thing coroutines are actually used for: lazy data
pipelines, cooperative schedulers, channels, and parsers that read like straight-line code.

The starters are just a skeleton. You'll need to write (or copy from the lessons) a `Generator<T>`, a
`Job` type or a push-style coroutine type. Several problems print **how much work was done** (values
pulled, ticks elapsed), so a solution that computes eagerly or pulls one value too many fails the
hidden tests even if the visible values are right.

## Warm-up: predict the output

:::quiz
`Generator` is the type from lesson 3 (lazy start, `begin()` resumes once). What does this print?

```cpp
Generator<int> g() {
    std::cout << "a";
    co_yield 1;
    std::cout << "b";
    co_yield 2;
    std::cout << "c";
}

int main() {
    auto gen = g();
    std::cout << "x";
    for (int v : gen) std::cout << v;
    std::cout << "y";
}
```

- [ ] `a1b2cxy`
- [x] `xa1b2cy`
- [ ] `xa1b2y`
- [ ] `x1a2bcy`

Nothing runs at the call (lazy start), so `x` comes first. `begin()` runs to the first `co_yield`
(`a`), the loop prints `1`, `++` runs to the second (`b`), prints `2`, and the next `++` runs to the end
(`c`), after which the iterator equals the sentinel and the loop exits.
:::

:::quiz
A FIFO round-robin scheduler runs jobs `A` and `B` (spawned in that order). Each job prints its name,
does `co_await sched.yield();`, prints its name in lower case, and ends. What is printed?

- [ ] `AaBb`
- [x] `ABab`
- [ ] `ABba`
- [ ] `AB` only: yielded jobs are never resumed

`A` runs and re-queues itself behind `B`. `B` runs and re-queues itself behind `A`. Then `A` resumes
(`a`) and finishes, then `B` (`b`).
:::

## Problems

:::exercise Lazy sequence pipeline {hard}
Build a lazy pipeline out of **generators**. A source generator produces numbers, and each operation
is a generator adaptor that takes the previous generator **by value** and yields transformed values.

**Input:**

- Line 1: the source, one of:
  - `naturals` → `1 2 3 ...` (infinite)
  - `primes` → `2 3 5 7 ...` (infinite)
  - `fib` → `0 1 1 2 3 5 ...` (infinite)
  - `collatz N` → the Collatz sequence of `N`, including `N` and the final `1`
  - `range A B` → `A, A+1, ..., B-1`
- Line 2: `m`, the number of operations, then `m` lines, applied in order:
  - `take K`: the first `K` values
  - `skip K`: everything except the first `K` values
  - `filter even` / `filter odd`
  - `map square` / `map neg` / `map inc` (`x*x`, `-x`, `x+1`)
  - `takewhile_lt X`: values while they are `< X`, stopping at the first one that isn't
  - `pairsum`: the sums of neighbours: `x1+x2, x2+x3, ...` (nothing for fewer than 2 values)

**Output:** two lines. The resulting values separated by spaces (or `empty`), then `pulled P`, where `P`
is the number of values the **source** produced. Every stage must be lazy: it pulls from its input
only when it needs another value to produce its next output. In particular `take K` must not pull
anything after its `K`-th value (and nothing at all for `K = 0`).

The tests guarantee that the output is finite and every value fits in a `long long`.

**Example:** `primes` / `2` / `filter odd` / `take 5` prints `3 5 7 11 13` and `pulled 6` (the source
also produced `2`, which the filter dropped).

```cpp starter
#include <coroutine>
#include <exception>
#include <iostream>
#include <string>

int main() {
    std::string source;
    std::cin >> source;
}
```

```cpp solution
#include <coroutine>
#include <exception>
#include <iostream>
#include <iterator>
#include <memory>
#include <string>
#include <utility>
#include <vector>

template <typename T>
class Generator {
public:
    struct promise_type {
        const T* current = nullptr;
        std::exception_ptr error;
        Generator get_return_object() { return Generator{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        std::suspend_always yield_value(const T& v) noexcept { current = std::addressof(v); return {}; }
        void return_void() noexcept {}
        void unhandled_exception() noexcept { error = std::current_exception(); }
    };
    using handle_type = std::coroutine_handle<promise_type>;
    class iterator {
    public:
        using value_type = T;
        using difference_type = std::ptrdiff_t;
        iterator() = default;
        explicit iterator(handle_type h) : h_(h) {}
        const T& operator*() const { return *h_.promise().current; }
        iterator& operator++() { h_.resume(); check(); return *this; }
        void operator++(int) { ++*this; }
        friend bool operator==(const iterator& it, std::default_sentinel_t) noexcept { return !it.h_ || it.h_.done(); }
        void check() const { if (h_.done() && h_.promise().error) std::rethrow_exception(h_.promise().error); }
    private:
        handle_type h_{};
    };
    explicit Generator(handle_type h) : h_(h) {}
    Generator(Generator&& o) noexcept : h_(std::exchange(o.h_, {})) {}
    Generator& operator=(Generator&& o) noexcept { if (this != &o) { if (h_) h_.destroy(); h_ = std::exchange(o.h_, {}); } return *this; }
    ~Generator() { if (h_) h_.destroy(); }
    iterator begin() { h_.resume(); iterator it{h_}; it.check(); return it; }
    std::default_sentinel_t end() const noexcept { return {}; }
private:
    handle_type h_;
};

using Gen = Generator<long long>;
long long pulled = 0;

Gen naturals() { for (long long i = 1;; ++i) { ++pulled; co_yield i; } }
Gen range(long long a, long long b) { for (long long i = a; i < b; ++i) { ++pulled; co_yield i; } }
Gen fib() {
    long long a = 0, b = 1;
    while (true) { ++pulled; co_yield a; long long n = a + b; a = b; b = n; }
}
Gen collatz(long long n) {
    while (true) {
        ++pulled;
        co_yield n;
        if (n == 1) co_return;
        n = n % 2 == 0 ? n / 2 : 3 * n + 1;
    }
}
Gen primes() {
    std::vector<long long> found;
    for (long long c = 2;; ++c) {
        bool prime = true;
        for (long long p : found) {
            if (p * p > c) break;
            if (c % p == 0) { prime = false; break; }
        }
        if (prime) { found.push_back(c); ++pulled; co_yield c; }
    }
}

Gen take(Gen g, long long k) {
    if (k <= 0) co_return;
    for (long long x : g) { co_yield x; if (--k == 0) co_return; }
}
Gen skip(Gen g, long long k) {
    for (long long x : g) { if (k > 0) { --k; continue; } co_yield x; }
}
Gen filter_parity(Gen g, bool even) {
    for (long long x : g) if ((x % 2 == 0) == even) co_yield x;
}
Gen map_op(Gen g, std::string op) {
    for (long long x : g) {
        if (op == "square") co_yield x * x;
        else if (op == "neg") co_yield -x;
        else co_yield x + 1;
    }
}
Gen takewhile_lt(Gen g, long long limit) {
    for (long long x : g) { if (x >= limit) co_return; co_yield x; }
}
Gen pairsum(Gen g) {
    bool have = false;
    long long prev = 0;
    for (long long x : g) {
        if (have) co_yield prev + x;
        prev = x;
        have = true;
    }
}

Gen make_source(const std::string& src) {
    if (src == "naturals") return naturals();
    if (src == "primes") return primes();
    if (src == "fib") return fib();
    if (src == "collatz") { long long n; std::cin >> n; return collatz(n); }
    long long a, b;
    std::cin >> a >> b;
    return range(a, b);
}

int main() {
    std::string src;
    std::cin >> src;
    Gen g = make_source(src);
    int m;
    std::cin >> m;
    for (int i = 0; i < m; ++i) {
        std::string op;
        std::cin >> op;
        if (op == "take") { long long k; std::cin >> k; g = take(std::move(g), k); }
        else if (op == "skip") { long long k; std::cin >> k; g = skip(std::move(g), k); }
        else if (op == "filter") { std::string p; std::cin >> p; g = filter_parity(std::move(g), p == "even"); }
        else if (op == "map") { std::string f; std::cin >> f; g = map_op(std::move(g), f); }
        else if (op == "takewhile_lt") { long long x; std::cin >> x; g = takewhile_lt(std::move(g), x); }
        else if (op == "pairsum") g = pairsum(std::move(g));
    }
    bool first = true;
    for (long long x : g) {
        if (!first) std::cout << ' ';
        std::cout << x;
        first = false;
    }
    std::cout << (first ? "empty" : "") << '\n';
    std::cout << "pulled " << pulled << '\n';
}
```

```hint
Start from the `Generator<T>` of lesson 3 and give it a move assignment operator, so you can rebuild
the pipeline in a loop: `g = take(std::move(g), k);`. The old generator's frame is moved into the new
coroutine's parameter, and `g` takes ownership of the new frame.
```

```hint
Count pulls in the **source** generators: `++pulled;` right before each `co_yield`.
```

```hint
Laziness traps: `take` must check its count right **after** `co_yield`, not before pulling the next
value; `take 0` must return before its range-for calls `begin()` on the input.
```

```stdin
primes
2
filter odd
take 5
```

```expected
3 5 7 11 13
pulled 6
```

```stdin
fib
2
skip 10
take 3
```

```expected
55 89 144
pulled 13
```

```stdin
naturals
1
take 0
```

```expected hidden
empty
pulled 0
```

```stdin
collatz 27
2
takewhile_lt 100
take 4
```

```expected hidden
27 82 41
pulled 4
```

```stdin
primes
3
map square
pairsum
take 4
```

```expected hidden
13 34 74 170
pulled 5
```

```stdin
range 5 5
0
```

```expected hidden
empty
pulled 0
```

```stdin
naturals
3
skip 3
filter odd
take 4
```

```expected hidden
5 7 9 11
pulled 11
```

```checks
must co_yield :: Build the sources and stages as coroutines with co_yield.
must coroutine_handle :: Write your own generator type on top of std::coroutine_handle.
mustnot std::generator :: std::generator is C++23; write the generator yourself.
```
:::

:::exercise Virtual-time event loop {hard}
Write a single-threaded **event loop** with virtual time that runs scripted jobs. Each job is a
coroutine that interprets its own script.

**Input:** `k`, then `k` lines. Each line is a job: a name, then a script of commands:

- `say WORD`: print `[t=T] NAME: WORD`, where `T` is the current virtual time,
- `sleep N` (`N >= 0`): suspend until time `now + N`,
- `yield`: go to the back of the ready queue.

When a job's script ends it prints `[t=T] NAME: done`.

**Scheduling rules (follow exactly):**

1. Time starts at `0`. All jobs start in the ready queue, in input order.
2. The loop always resumes the job at the **front** of the ready queue. Running a job takes no time.
3. A sleeping job is put on a timer list with its wake-up time. Time **only advances when the ready
   queue is empty**: then `now` jumps to the earliest wake-up time, and every job due at exactly that
   time moves to the ready queue, in the order in which they went to sleep. (So `sleep 0` means "after
   everything currently ready".)
4. When nothing is ready and nothing sleeps, print `finished at t=T`.

**Example:**

```
2
A say hi sleep 5 say back
B say yo yield say again sleep 2 say later
```

prints

```
[t=0] A: hi
[t=0] B: yo
[t=0] B: again
[t=2] B: later
[t=2] B: done
[t=5] A: back
[t=5] A: done
finished at t=5
```

```cpp starter
#include <coroutine>
#include <iostream>
#include <string>

int main() {
    int k;
    std::cin >> k;
}
```

```cpp solution
#include <coroutine>
#include <cstddef>
#include <deque>
#include <exception>
#include <iostream>
#include <map>
#include <sstream>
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

class EventLoop {
public:
    long long now() const { return now_; }
    void spawn(Job job) {
        ready_.push_back(job.h);
        jobs_.push_back(std::move(job));
    }
    auto yield() {
        struct Awaiter {
            EventLoop& loop;
            bool await_ready() const noexcept { return false; }
            void await_suspend(std::coroutine_handle<> h) const { loop.ready_.push_back(h); }
            void await_resume() const noexcept {}
        };
        return Awaiter{*this};
    }
    auto sleep(long long ticks) {
        struct Awaiter {
            EventLoop& loop;
            long long wake;
            bool await_ready() const noexcept { return false; }
            void await_suspend(std::coroutine_handle<> h) const { loop.timers_.emplace(wake, h); }
            void await_resume() const noexcept {}
        };
        return Awaiter{*this, now_ + ticks};
    }
    void run() {
        while (!ready_.empty() || !timers_.empty()) {
            if (ready_.empty()) {
                now_ = timers_.begin()->first;
                while (!timers_.empty() && timers_.begin()->first == now_) {
                    ready_.push_back(timers_.begin()->second);
                    timers_.erase(timers_.begin());
                }
            }
            std::coroutine_handle<> h = ready_.front();
            ready_.pop_front();
            h.resume();
        }
    }
private:
    long long now_ = 0;
    std::deque<std::coroutine_handle<>> ready_;
    std::multimap<long long, std::coroutine_handle<>> timers_;   // equal keys keep insertion order
    std::vector<Job> jobs_;
};

Job script(EventLoop& loop, std::string name, std::vector<std::string> tokens) {
    for (std::size_t i = 0; i < tokens.size(); ++i) {
        const std::string& cmd = tokens[i];
        if (cmd == "say") {
            std::cout << "[t=" << loop.now() << "] " << name << ": " << tokens[++i] << '\n';
        } else if (cmd == "sleep") {
            co_await loop.sleep(std::stoll(tokens[++i]));
        } else if (cmd == "yield") {
            co_await loop.yield();
        }
    }
    std::cout << "[t=" << loop.now() << "] " << name << ": done\n";
}

int main() {
    int k;
    std::cin >> k;
    std::string line;
    std::getline(std::cin, line);
    EventLoop loop;
    for (int i = 0; i < k; ++i) {
        std::getline(std::cin, line);
        std::istringstream in(line);
        std::string name, tok;
        in >> name;
        std::vector<std::string> tokens;
        while (in >> tok) tokens.push_back(tok);
        loop.spawn(script(loop, name, std::move(tokens)));
    }
    loop.run();
    std::cout << "finished at t=" << loop.now() << '\n';
}
```

```hint
Model it on the lesson's scheduler: a `std::deque` of ready handles, plus a
`std::multimap<long long, std::coroutine_handle<>>` of sleepers keyed by wake-up time. `emplace` into a
multimap puts equal keys after the existing ones, which gives you rule 3's ordering for free.
```

```hint
Each job's coroutine takes its name and its tokens **by value**: the reading loop reuses its local
variables, and the coroutines run only later, inside `run()`.
```

```stdin
2
A say hi sleep 5 say back
B say yo yield say again sleep 2 say later
```

```expected
[t=0] A: hi
[t=0] B: yo
[t=0] B: again
[t=2] B: later
[t=2] B: done
[t=5] A: back
[t=5] A: done
finished at t=5
```

```stdin
3
x sleep 3 say x1 sleep 0 say x2
y sleep 3 say y1 yield say y2
z say z0 sleep 0 say z1 sleep 10
```

```expected
[t=0] z: z0
[t=0] z: z1
[t=3] x: x1
[t=3] y: y1
[t=3] y: y2
[t=3] y: done
[t=3] x: x2
[t=3] x: done
[t=10] z: done
finished at t=10
```

```stdin
1
idle
```

```expected hidden
[t=0] idle: done
finished at t=0
```

```stdin
0
```

```expected hidden
finished at t=0
```

```stdin
3
a sleep 4 say a4 sleep 4 say a8
b sleep 8 say b8
c sleep 2 say c2 sleep 6 say c8 yield say c8b
```

```expected hidden
[t=2] c: c2
[t=4] a: a4
[t=8] b: b8
[t=8] b: done
[t=8] c: c8
[t=8] a: a8
[t=8] a: done
[t=8] c: c8b
[t=8] c: done
finished at t=8
```

```checks
must co_await :: Jobs must suspend with co_await.
must coroutine_handle :: Build the event loop on std::coroutine_handle.
```
:::

:::exercise Bounded channel {hard}
Connect producer and consumer coroutines with a **bounded channel** on a single-threaded round-robin
scheduler. This is the core of Go-style concurrency, done with C++20 coroutines.

**Input:** `C P` (capacity `C >= 1`, `P` producers), then `P` lines `NAME v1 v2 ...` (a producer and the
integers it sends, possibly none), then a line `Q N1 ... NQ` (the number of consumers and their names).

**Jobs.** Producers are spawned first (input order), then consumers (input order), all into a FIFO
ready queue; the scheduler always resumes the front job.

- A **producer** does, for each value: `co_await ch.send(v);` then prints `NAME sent v`. After its
  values it prints `NAME finished`. The **last** producer to finish then prints `channel closed` and
  closes the channel. (With `P = 0`, `channel closed` is printed and the channel closed before the
  scheduler starts.)
- A **consumer** loops: `auto v = co_await ch.recv();`. If it got a value, it prints `NAME got v` and
  does `co_await sched.yield();`. If the channel is closed and empty, it prints
  `NAME exits after K` (`K` = values it received) and ends.

**Channel rules** (these make the output deterministic):

- `send(v)`: if a receiver is waiting, give `v` directly to the **first** waiting receiver and put that
  receiver at the back of the ready queue; the sender doesn't suspend. Otherwise, if the buffer holds
  fewer than `C` values, append `v`; no suspension. Otherwise the sender suspends in a FIFO of waiting
  senders.
- `recv()`: if the buffer is non-empty, take its front value; then, if a sender is waiting, move the
  **first** waiting sender's value to the back of the buffer and put that sender at the back of the
  ready queue. No suspension. Otherwise, if the channel is closed, the result is "no value". Otherwise
  the receiver suspends in a FIFO of waiting receivers.
- `close()`: mark the channel closed and move every waiting receiver (in order) to the back of the
  ready queue; each gets "no value".

**Example:** `2 1` / `P 1 2 3 4 5` / `2 A B` prints:

```
P sent 1
P sent 2
A got 1
B got 2
P sent 3
P sent 4
A got 3
B got 4
P sent 5
P finished
channel closed
A got 5
B exits after 2
A exits after 3
```

```cpp starter
#include <coroutine>
#include <iostream>
#include <string>

int main() {
    int capacity, p;
    std::cin >> capacity >> p;
}
```

```cpp solution
#include <coroutine>
#include <cstddef>
#include <deque>
#include <exception>
#include <iostream>
#include <optional>
#include <sstream>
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
    void spawn(Job job) { post(job.h); jobs_.push_back(std::move(job)); }
    void post(std::coroutine_handle<> h) { ready_.push_back(h); }
    auto yield() {
        struct Awaiter {
            Scheduler& s;
            bool await_ready() const noexcept { return false; }
            void await_suspend(std::coroutine_handle<> h) const { s.post(h); }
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

class Channel {
public:
    Channel(Scheduler& s, std::size_t capacity) : sched_(s), capacity_(capacity) {}

    struct SendAwaiter {
        Channel& ch;
        int value;
        bool await_ready() {
            if (!ch.receivers_.empty()) {
                Receiver r = ch.receivers_.front();
                ch.receivers_.pop_front();
                *r.slot = value;
                ch.sched_.post(r.h);
                return true;
            }
            if (ch.buffer_.size() < ch.capacity_) {
                ch.buffer_.push_back(value);
                return true;
            }
            return false;
        }
        void await_suspend(std::coroutine_handle<> h) { ch.senders_.push_back({h, value}); }
        void await_resume() const noexcept {}
    };

    struct RecvAwaiter {
        Channel& ch;
        std::optional<int> result{};
        bool await_ready() {
            if (!ch.buffer_.empty()) {
                result = ch.buffer_.front();
                ch.buffer_.pop_front();
                if (!ch.senders_.empty()) {
                    Sender s = ch.senders_.front();
                    ch.senders_.pop_front();
                    ch.buffer_.push_back(s.value);
                    ch.sched_.post(s.h);
                }
                return true;
            }
            return ch.closed_;
        }
        void await_suspend(std::coroutine_handle<> h) { ch.receivers_.push_back({h, &result}); }
        std::optional<int> await_resume() const noexcept { return result; }
    };

    SendAwaiter send(int v) { return SendAwaiter{*this, v}; }
    RecvAwaiter recv() { return RecvAwaiter{*this}; }
    void close() {
        closed_ = true;
        while (!receivers_.empty()) {
            sched_.post(receivers_.front().h);
            receivers_.pop_front();
        }
    }

private:
    struct Sender { std::coroutine_handle<> h; int value; };
    struct Receiver { std::coroutine_handle<> h; std::optional<int>* slot; };
    Scheduler& sched_;
    std::size_t capacity_;
    std::deque<int> buffer_;
    std::deque<Sender> senders_;
    std::deque<Receiver> receivers_;
    bool closed_ = false;
};

int producers_left = 0;

Job producer(Channel& ch, std::string name, std::vector<int> values) {
    for (int v : values) {
        co_await ch.send(v);
        std::cout << name << " sent " << v << '\n';
    }
    std::cout << name << " finished\n";
    if (--producers_left == 0) {
        std::cout << "channel closed\n";
        ch.close();
    }
}

Job consumer(Scheduler& s, Channel& ch, std::string name) {
    int count = 0;
    while (true) {
        std::optional<int> v = co_await ch.recv();
        if (!v) break;
        ++count;
        std::cout << name << " got " << *v << '\n';
        co_await s.yield();
    }
    std::cout << name << " exits after " << count << '\n';
}

int main() {
    std::size_t capacity;
    int p;
    std::cin >> capacity >> p;
    std::string line;
    std::getline(std::cin, line);
    Scheduler s;
    Channel ch(s, capacity);
    producers_left = p;
    for (int i = 0; i < p; ++i) {
        std::getline(std::cin, line);
        std::istringstream in(line);
        std::string name;
        in >> name;
        std::vector<int> values;
        int v;
        while (in >> v) values.push_back(v);
        s.spawn(producer(ch, name, std::move(values)));
    }
    int q;
    std::cin >> q;
    for (int i = 0; i < q; ++i) {
        std::string name;
        std::cin >> name;
        s.spawn(consumer(s, ch, name));
    }
    if (p == 0) {
        std::cout << "channel closed\n";
        ch.close();
    }
    s.run();
}
```

```hint
Put the channel logic in the awaiters' `await_ready`: if the operation can complete right now, do it
and return `true` (no suspension). Only when it can't, return `false` and let `await_suspend` park the
handle in the right waiting queue.
```

```hint
A waiting receiver needs somewhere to receive its value. Let its `RecvAwaiter` (which lives in the
receiver's frame while it is suspended) hold a `std::optional<int> result`, and store a pointer to it
in the waiting-receivers queue. `send` writes through that pointer; `await_resume` returns it.
```

```stdin
2 1
P 1 2 3 4 5
2 A B
```

```expected
P sent 1
P sent 2
A got 1
B got 2
P sent 3
P sent 4
A got 3
B got 4
P sent 5
P finished
channel closed
A got 5
B exits after 2
A exits after 3
```

```stdin
1 1
P 1 2 3 4
3 A B C
```

```expected
P sent 1
A got 1
B got 2
P sent 2
P sent 3
P sent 4
P finished
channel closed
A got 4
B exits after 1
C got 3
A exits after 2
C exits after 1
```

```stdin
1 2
P 1 2
Q 10 20 30
1 C
```

```expected hidden
P sent 1
C got 1
P sent 2
P finished
C got 2
Q sent 10
C got 10
Q sent 20
C got 20
Q sent 30
Q finished
channel closed
C got 30
C exits after 5
```

```stdin
1 1
P
1 A
```

```expected hidden
P finished
channel closed
A exits after 0
```

```stdin
1 0
2 X Y
```

```expected hidden
channel closed
X exits after 0
Y exits after 0
```

```checks
must co_await :: Producers and consumers must co_await the channel operations.
must await_suspend :: Implement the channel operations as awaiters.
```
:::

:::exercise Lazy k-way merge {hard}
Merge `k` sorted sequences into one sorted sequence, **lazily**. Each input sequence is produced by its
own generator, and `merge` is a generator that takes a `std::vector` of generators by value.

**Input:** `k m`, then `k` lines, each `n x1 ... xn` (a sorted sequence, possibly empty).
**Output:** two lines:

1. the first `m` values of the merged sequence (all of them if there are fewer), separated by spaces,
   or `empty`;
2. `pulls p1 ... pk`, where `pi` is how many values source `i` has yielded.

**Laziness rules:** when the first merged value is requested, `merge` pulls one value from every source.
After it emits a value, it pulls the next value from **that** source only when the next merged value is
requested. When `m` values have been printed, nothing more is requested (and for `m = 0`, nothing at
all). On equal values, the source with the **smaller index** goes first.

**Example:** `3 5` / `3 1 4 9` / `2 2 3` / `4 1 5 6 7` prints `1 1 2 3 4` and `pulls 2 2 2`.

```cpp starter
#include <coroutine>
#include <iostream>
#include <vector>

int main() {
    int k;
    long long m;
    std::cin >> k >> m;
}
```

```cpp solution
#include <coroutine>
#include <cstddef>
#include <exception>
#include <iostream>
#include <iterator>
#include <memory>
#include <utility>
#include <vector>

template <typename T>
class Generator {
public:
    struct promise_type {
        const T* current = nullptr;
        std::exception_ptr error;
        Generator get_return_object() { return Generator{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        std::suspend_always yield_value(const T& v) noexcept { current = std::addressof(v); return {}; }
        void return_void() noexcept {}
        void unhandled_exception() noexcept { error = std::current_exception(); }
    };
    using handle_type = std::coroutine_handle<promise_type>;
    class iterator {
    public:
        using value_type = T;
        using difference_type = std::ptrdiff_t;
        iterator() = default;
        explicit iterator(handle_type h) : h_(h) {}
        const T& operator*() const { return *h_.promise().current; }
        iterator& operator++() { h_.resume(); check(); return *this; }
        void operator++(int) { ++*this; }
        friend bool operator==(const iterator& it, std::default_sentinel_t) noexcept { return !it.h_ || it.h_.done(); }
        void check() const { if (h_.done() && h_.promise().error) std::rethrow_exception(h_.promise().error); }
    private:
        handle_type h_{};
    };
    explicit Generator(handle_type h) : h_(h) {}
    Generator(Generator&& o) noexcept : h_(std::exchange(o.h_, {})) {}
    Generator& operator=(Generator&& o) noexcept { if (this != &o) { if (h_) h_.destroy(); h_ = std::exchange(o.h_, {}); } return *this; }
    ~Generator() { if (h_) h_.destroy(); }
    iterator begin() { h_.resume(); iterator it{h_}; it.check(); return it; }
    std::default_sentinel_t end() const noexcept { return {}; }
private:
    handle_type h_;
};

using Gen = Generator<long long>;
std::vector<long long> pulls;

Gen source(std::size_t id, std::vector<long long> values) {
    for (long long v : values) {
        ++pulls[id];
        co_yield v;
    }
}

Gen merge(std::vector<Gen> sources) {
    std::vector<Gen::iterator> its;
    its.reserve(sources.size());
    for (auto& g : sources) its.push_back(g.begin());   // one value from every source
    while (true) {
        std::size_t best = sources.size();
        for (std::size_t i = 0; i < its.size(); ++i) {
            if (its[i] == std::default_sentinel) continue;
            if (best == sources.size() || *its[i] < *its[best]) best = i;
        }
        if (best == sources.size()) co_return;
        co_yield *its[best];
        ++its[best];                                     // refill only when asked for the next value
    }
}

int main() {
    std::size_t k;
    long long m;
    std::cin >> k >> m;
    pulls.assign(k, 0);
    std::vector<Gen> sources;
    for (std::size_t i = 0; i < k; ++i) {
        std::size_t n;
        std::cin >> n;
        std::vector<long long> v(n);
        for (auto& x : v) std::cin >> x;
        sources.push_back(source(i, std::move(v)));
    }
    Gen merged = merge(std::move(sources));
    bool first = true;
    long long printed = 0;
    if (m > 0) {
        for (long long x : merged) {
            if (!first) std::cout << ' ';
            std::cout << x;
            first = false;
            if (++printed == m) break;
        }
    }
    std::cout << (first ? "empty" : "") << '\n';
    std::cout << "pulls";
    for (long long p : pulls) std::cout << ' ' << p;
    std::cout << '\n';
}
```

```hint
Inside `merge`, keep one iterator per source (`Generator<T>::iterator` is copyable and default
constructible). Calling `begin()` on each source pulls its first value; `++it` pulls the next.
```

```hint
The order of the two statements after choosing the minimum matters: `co_yield *its[best];` first, then
`++its[best];`. The increment then runs only when the consumer resumes `merge` for the next value.
```

```hint
In `main`, stop the loop with `break` as soon as `m` values are printed: incrementing the merged
iterator once more would trigger a refill.
```

```stdin
3 5
3 1 4 9
2 2 3
4 1 5 6 7
```

```expected
1 1 2 3 4
pulls 2 2 2
```

```stdin
2 0
2 1 2
1 0
```

```expected
empty
pulls 0 0
```

```stdin
3 100
0
2 5 5
0
```

```expected hidden
5 5
pulls 0 2 0
```

```stdin
2 3
3 1 1 1
3 1 1 1
```

```expected hidden
1 1 1
pulls 3 1
```

```stdin
4 6
3 -5 0 5
2 -10 10
0
3 -7 -6 100
```

```expected hidden
-10 -7 -6 -5 0 5
pulls 3 2 0 3
```

```checks
must co_yield :: merge must be a generator that co_yields.
must std::vector\s*<\s*Gen :: merge takes a std::vector of generators.
```
:::

:::exercise Push-driven frame parser {hard}
Parsers are often written as explicit state machines. With a coroutine that **receives** its input
through `co_await`, the parser becomes straight-line code. Write a push-style coroutine type (like
`Sink` from lesson 2) that is fed one token at a time with `push(token)` and finally with "end of
input".

**Protocol.** The input is a stream of whitespace-separated tokens:

- Outside a frame, `BEGIN` starts a frame; the next token (whatever it is) is the frame's **name**.
  Any other token outside a frame prints `skip TOKEN`.
- Inside a frame, integer tokens (an optional `-` followed by digits) are the frame's items. `END`
  closes the frame and prints `NAME: N items, sum S`. A `BEGIN` inside a frame prints `abort NAME` and
  starts a new frame. Any other token prints `bad TOKEN in NAME` and is ignored.
- At end of input inside a frame, print `incomplete NAME`. If the input ends right after a `BEGIN`
  (no name yet), print `incomplete ?`.
- Finally print `F frames`, the number of frames that were closed with `END`.

**Input:** tokens until end of input. **Output:** as described. Example input
`noise BEGIN a 1 2 3 END BEGIN b 5 x 7 END junk BEGIN c 4 BEGIN d END BEGIN e 9` prints:

```
skip noise
a: 3 items, sum 6
bad x in b
b: 2 items, sum 12
skip junk
abort c
d: 0 items, sum 0
incomplete e
3 frames
```

```cpp starter
#include <coroutine>
#include <iostream>
#include <string>

int main() {
    std::string token;
    while (std::cin >> token) {
    }
}
```

```cpp solution
#include <coroutine>
#include <cstddef>
#include <exception>
#include <iostream>
#include <optional>
#include <string>
#include <utility>

class Parser {
public:
    struct promise_type {
        std::optional<std::string> incoming;
        Parser get_return_object() { return Parser{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_never initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    explicit Parser(std::coroutine_handle<promise_type> h) : h_(h) {}
    Parser(Parser&& o) noexcept : h_(std::exchange(o.h_, {})) {}
    ~Parser() { if (h_) h_.destroy(); }

    void push(std::optional<std::string> token) {
        if (h_.done()) return;
        h_.promise().incoming = std::move(token);
        h_.resume();
    }
private:
    std::coroutine_handle<promise_type> h_;
};

struct NextToken {
    std::coroutine_handle<Parser::promise_type> h{};
    bool await_ready() const noexcept { return false; }
    void await_suspend(std::coroutine_handle<Parser::promise_type> handle) noexcept { h = handle; }
    std::optional<std::string> await_resume() { return std::move(h.promise().incoming); }
};

bool is_number(const std::string& s) {
    std::size_t i = (s.size() > 1 && s[0] == '-') ? 1 : 0;
    if (i == s.size()) return false;
    for (; i < s.size(); ++i)
        if (s[i] < '0' || s[i] > '9') return false;
    return true;
}

Parser frames() {
    int complete = 0;
    std::optional<std::string> tok = co_await NextToken{};
    while (tok) {
        if (*tok != "BEGIN") {
            std::cout << "skip " << *tok << '\n';
            tok = co_await NextToken{};
            continue;
        }
        std::optional<std::string> name = co_await NextToken{};
        if (!name) {
            std::cout << "incomplete ?\n";
            break;
        }
        long long sum = 0;
        int items = 0;
        while (true) {
            tok = co_await NextToken{};
            if (!tok) {
                std::cout << "incomplete " << *name << '\n';
                break;
            }
            if (*tok == "END") {
                std::cout << *name << ": " << items << " items, sum " << sum << '\n';
                ++complete;
                tok = co_await NextToken{};
                break;
            }
            if (*tok == "BEGIN") {
                std::cout << "abort " << *name << '\n';
                break;                      // tok is BEGIN: the outer loop starts a new frame
            }
            if (is_number(*tok)) {
                sum += std::stoll(*tok);
                ++items;
            } else {
                std::cout << "bad " << *tok << " in " << *name << '\n';
            }
        }
    }
    std::cout << complete << " frames\n";
}

int main() {
    Parser p = frames();
    std::string tok;
    while (std::cin >> tok) p.push(tok);
    p.push(std::nullopt);
}
```

```hint
Use `std::optional<std::string>` for the incoming token, with `std::nullopt` meaning end of input. The
promise stores it; an awaiter `NextToken` remembers the handle in `await_suspend` and returns the
promise's token from `await_resume`.
```

```hint
Start the parser **eagerly** (`initial_suspend` returns `std::suspend_never`) so it is already waiting
at its first `co_await` before the first `push`.
```

```hint
Inside a frame, a `BEGIN` both ends the current frame and starts the next one. Leave the token in your
"current token" variable and let the outer loop handle it, instead of reading another one.
```

```stdin
noise BEGIN a 1 2 3 END BEGIN b 5 x 7 END junk BEGIN c 4 BEGIN d END BEGIN e 9
```

```expected
skip noise
a: 3 items, sum 6
bad x in b
b: 2 items, sum 12
skip junk
abort c
d: 0 items, sum 0
incomplete e
3 frames
```

```stdin
```

```expected
0 frames
```

```stdin
BEGIN
```

```expected hidden
incomplete ?
0 frames
```

```stdin
END BEGIN END END END BEGIN neg -5 -10 - 3 END
```

```expected hidden
skip END
END: 0 items, sum 0
skip END
bad - in neg
neg: 3 items, sum -12
2 frames
```

```checks
must co_await :: The parser must receive its tokens with co_await.
must await_resume :: Write an awaiter that hands the token to the coroutine.
```
:::
