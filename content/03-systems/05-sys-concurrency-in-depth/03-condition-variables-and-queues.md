---
title: Condition Variables and Bounded Queues
summary: Waiting for a condition without burning CPU, why every wait needs a predicate (spurious and lost wakeups), notify_one versus notify_all, and building a bounded blocking queue with clean shutdown for producer/consumer pipelines.
---

## Waiting is a problem

A thread often has to wait until something becomes true: "the queue is not empty", "all workers are
ready", "shutdown was requested". There are three ways to wait, and two of them are bad:

```cpp
// 1. Busy-wait: burns a whole core doing nothing useful.
while (!ready) { }

// 2. Sleep-poll: wastes less CPU, but adds latency and still wakes up for nothing.
while (!ready) std::this_thread::sleep_for(std::chrono::milliseconds(1));

// 3. Block until notified: a condition variable.
std::unique_lock lock(m);
cv.wait(lock, [&] { return ready; });
```

(The first two also have a data race if `ready` is a plain `bool`.) A **condition variable** lets a
thread sleep inside the kernel until another thread says "something changed, have a look".

## How `wait` works

A `std::condition_variable` (from `<condition_variable>`) is always used together with a mutex and some
**shared state** protected by that mutex. The condition variable itself holds no state: it's only a
place to sleep.

`cv.wait(lock)` does three things:

1. **atomically** unlocks the mutex and puts the thread to sleep (no other thread can sneak in between),
2. sleeps until notified (or for no reason at all, see below),
3. locks the mutex again before returning.

```cpp run
#include <condition_variable>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>

std::mutex m;
std::condition_variable cv;
std::string message;          // the shared state, protected by m
bool ready = false;

int main() {
    std::thread consumer([] {
        std::unique_lock lock(m);
        cv.wait(lock, [] { return ready; });   // sleep until ready is true
        std::cout << "got: " << message << '\n';
    });

    {
        std::lock_guard lock(m);   // change the state UNDER the mutex...
        message = "hello";
        ready = true;
    }
    cv.notify_one();               // ...then wake a waiter
    consumer.join();
}
```

```output
got: hello
```

It doesn't matter whether the consumer reaches `wait` before or after `main` sets `ready`: the predicate
is checked first, so a consumer that arrives late doesn't wait at all.

### Spurious wakeups

`wait` may return **without anyone calling notify**. This is allowed by the standard (and by POSIX)
because it makes condition variables cheaper to implement. A wakeup also doesn't mean the condition is
still true: another thread may have woken first and consumed the item. So never write:

```cpp
std::unique_lock lock(m);
if (queue.empty()) cv.wait(lock);   // BUG: may return with the queue still empty
auto item = queue.front();          // UB on an empty queue
```

Always re-check the condition in a loop. The predicate overload does exactly that:

```cpp
cv.wait(lock, [&] { return !queue.empty(); });
// is equivalent to
while (!(!queue.empty())) cv.wait(lock);
```

### Lost wakeups

A notification is not stored anywhere. If nobody is waiting when `notify_one()` is called, it's simply
lost. The predicate saves you, **as long as the state change and the predicate check are both done
under the mutex**. This version is broken even though `ready` is atomic:

```cpp
std::atomic<bool> ready{false};

// waiter                                     // notifier
std::unique_lock lock(m);
// checks predicate: ready is false
                                              ready = true;      // no lock taken!
                                              cv.notify_one();   // nobody is waiting yet: lost
cv.wait(lock);  // goes to sleep... forever
```

The waiter checked the predicate and was about to sleep when the notifier changed the state and
notified. If the notifier had to take the mutex to change `ready`, it would have had to wait until the
waiter was actually asleep (`wait` releases the mutex atomically with going to sleep), and the
notification would have reached it.

> **Pitfall:** "The flag is atomic, so I don't need the mutex" is the most common condition variable bug.
> Modify the shared state while holding the mutex, even if it's a `std::atomic`. The notify call itself
> may be made with or without the lock held.

### Timeouts

`wait_for` and `wait_until` take a timeout. With a predicate, they return the predicate's final value,
so `false` means "timed out and the condition is still false":

```cpp
if (!cv.wait_for(lock, std::chrono::milliseconds(50), [&] { return done; })) {
    // timed out
}
```

:::quiz
Why must the predicate be re-checked after `cv.wait(lock)` returns?

- [x] `wait` can return spuriously, without any notify.
- [x] Another thread may have woken up first and changed the state back.
- [ ] Because `wait` returns without re-locking the mutex.
- [ ] It doesn't need to be: `notify_one` guarantees the condition is true.

`wait` always re-locks the mutex before returning, but neither a spurious wakeup nor a "stolen" wakeup
guarantees the condition holds. The predicate loop handles both.
:::

## `notify_one` vs `notify_all`

- `notify_one()` wakes (at most) one waiting thread. Use it when **any** waiter can handle the change
  and only one can make progress: one item was pushed, so one consumer should wake.
- `notify_all()` wakes every waiter. Use it when the change may matter to **all** of them (shutdown,
  "the barrier opened") or when waiters wait for **different** conditions on the same condition variable.

The second case is subtle. If producers wait for "not full" and consumers wait for "not empty" on the
**same** condition variable, a `notify_one()` meant for a consumer can wake a producer instead, which
sees its condition is still false and goes back to sleep: the notification is wasted and the program can
hang. Either use `notify_all()`, or (better) one condition variable per condition.

## A bounded blocking queue

The workhorse of producer/consumer designs is a **bounded** queue: `push` blocks while it's full, `pop`
blocks while it's empty. The bound is what gives you **backpressure**: a fast producer can't fill memory
with work that slow consumers haven't processed.

It also needs a way to **shut down**. `close()` means "no more items will come": pushes after closing
fail, and consumers drain what's left, then get "no item" instead of blocking forever.

```cpp run
#include <condition_variable>
#include <cstddef>
#include <deque>
#include <iostream>
#include <mutex>
#include <optional>
#include <thread>
#include <vector>

template <typename T>
class BoundedQueue {
public:
    explicit BoundedQueue(std::size_t capacity) : capacity_(capacity) {}

    bool push(T value) {
        std::unique_lock lock(m_);
        not_full_.wait(lock, [&] { return closed_ || items_.size() < capacity_; });
        if (closed_) return false;              // nobody will pop it
        items_.push_back(std::move(value));
        lock.unlock();                          // wake the consumer after unlocking...
        not_empty_.notify_one();                // ...so it doesn't block on our mutex right away
        return true;
    }

    std::optional<T> pop() {
        std::unique_lock lock(m_);
        not_empty_.wait(lock, [&] { return closed_ || !items_.empty(); });
        if (items_.empty()) return std::nullopt;   // closed and drained
        T value = std::move(items_.front());
        items_.pop_front();
        lock.unlock();
        not_full_.notify_one();
        return value;
    }

    void close() {
        {
            std::lock_guard lock(m_);
            closed_ = true;
        }
        not_full_.notify_all();                 // EVERY waiter must re-check
        not_empty_.notify_all();
    }

private:
    std::mutex m_;
    std::condition_variable not_full_, not_empty_;   // one condition variable per condition
    std::deque<T> items_;
    std::size_t capacity_;
    bool closed_ = false;
};

int main() {
    BoundedQueue<int> q(4);
    std::vector<long long> sums(3, 0);

    std::vector<std::thread> consumers;
    for (int c = 0; c < 3; ++c)
        consumers.emplace_back([&q, &sums, c] {
            while (auto v = q.pop()) sums[c] += *v;   // until closed and empty
        });

    std::thread producer([&q] {
        for (int i = 1; i <= 1000; ++i) q.push(i);
    });
    producer.join();
    q.close();                                        // after the last push
    for (auto& t : consumers) t.join();

    std::cout << "total " << sums[0] + sums[1] + sums[2] << '\n';
    std::cout << "push after close: " << q.push(5) << '\n';
}
```

```output
total 500500
push after close: 0
```

Points worth copying:

- **Two condition variables**, so a pop only wakes a producer and a push only wakes a consumer.
- `close()` uses `notify_all()`: every sleeping thread must notice the shutdown.
- `pop()` checks `items_.empty()` *after* waiting, not `closed_`: a closed queue still hands out the
  items that were pushed before closing.
- The **shutdown order** is: join the producers, then close, then join the consumers. Closing before the
  producers finish would drop their remaining items.

> **Tip:** Notifying after unlocking avoids a "hurry up and wait": the woken thread would otherwise wake
> up only to block on the mutex the notifier still holds. Both are correct; GCC's implementation makes
> the difference small, but the habit is good.

:::quiz
In the bounded queue, what goes wrong if `close()` used `not_empty_.notify_one()` instead of
`notify_all()`, with three consumers blocked in `pop()`?

- [ ] Nothing: one consumer wakes up and tells the others.
- [x] Only one consumer wakes; the other two can sleep forever and `join()` hangs.
- [ ] The queue loses items.
- [ ] It's a data race.

Nothing else will ever notify `not_empty_` again after the queue is closed, so the consumers that
weren't woken stay asleep. Shutdown is the textbook case for `notify_all`.
:::

:::exercise One-shot event {easy}
Implement an `Event` class: `set()` marks it as set and wakes all waiters; `wait()` blocks until it's set
(returning immediately if it already is). Use a `std::mutex`, a `std::condition_variable` and a `bool`.

`main` reads `n` numbers, starts `3` worker threads that each **wait for the event** and then compute
something from the shared numbers, then fills the shared vector and sets the event. Worker 0 computes
the sum, worker 1 the minimum, worker 2 the maximum, each into its own result variable.

**Input:** `n` (`n >= 1`), then `n` integers.
**Output:** three lines: `sum S`, `min A`, `max B`.

```cpp starter
#include <condition_variable>
#include <iostream>
#include <mutex>
#include <thread>
#include <vector>

class Event {
public:
    void set() {}
    void wait() {}
};

int main() {
}
```

```cpp solution
#include <algorithm>
#include <condition_variable>
#include <iostream>
#include <mutex>
#include <numeric>
#include <thread>
#include <vector>

class Event {
public:
    void set() {
        {
            std::lock_guard lock(m_);
            set_ = true;
        }
        cv_.notify_all();   // every waiter must wake
    }
    void wait() {
        std::unique_lock lock(m_);
        cv_.wait(lock, [this] { return set_; });
    }
private:
    std::mutex m_;
    std::condition_variable cv_;
    bool set_ = false;
};

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> input(n);
    for (auto& x : input) std::cin >> x;

    Event go;
    std::vector<long long> data;          // filled before go.set(): set/wait order the accesses
    long long sum = 0, mn = 0, mx = 0;
    std::thread a([&] { go.wait(); sum = std::accumulate(data.begin(), data.end(), 0LL); });
    std::thread b([&] { go.wait(); mn = *std::min_element(data.begin(), data.end()); });
    std::thread c([&] { go.wait(); mx = *std::max_element(data.begin(), data.end()); });

    data = input;
    go.set();
    a.join();
    b.join();
    c.join();
    std::cout << "sum " << sum << "\nmin " << mn << "\nmax " << mx << '\n';
}
```

```hint
`wait()` is `std::unique_lock lock(m_); cv_.wait(lock, [this] { return set_; });`. `set()` changes
`set_` under the mutex and then calls `notify_all()`.
```

```hint
Why is reading `data` in the workers safe? Writing `data` happens before `set()` unlocks the mutex, and
the worker's `wait()` locks the same mutex afterwards, so the write *happens before* the read.
```

```stdin
5
3 9 -4 7 0
```

```expected
sum 15
min -4
max 9
```

```stdin
1
42
```

```expected
sum 42
min 42
max 42
```

```stdin
4
-1000000000000 5 -3 1000000000000
```

```expected hidden
sum 2
min -1000000000000
max 1000000000000
```

```checks
must std::condition_variable :: Implement the event with a std::condition_variable.
must \.wait\s*\(\s*\w+\s*,  :: Wait with a predicate so spurious wakeups are handled.
must notify_all :: set() must wake every waiter.
```
:::

:::exercise Bounded queue with shutdown {medium}
Implement a `BoundedQueue<int>` with **blocking** `push` (waits while full; returns `false` if the queue
is closed) and `pop` (waits while empty; returns `std::nullopt` once the queue is closed **and** empty),
plus `close()`. Also record the **largest number of items** the queue ever held, so you can check the
bound is respected.

Run `P` producer threads and `C` consumer threads. Producer `p` pushes the input numbers whose
positions `i` (0-based) satisfy `i % P == p`, in order. Consumers pop until `pop` returns `nullopt`,
counting and summing what they get into per-consumer slots. After all producers have joined, close the
queue; then join the consumers, then try one more `push`.

**Input:** `capacity P C` (all `>= 1`, `P, C <= 4`), then `n`, then `n` integers.
**Output:**

```
items N
sum S
bounded yes
late push rejected
```

where `bounded` is `yes` if the largest size ever seen was `<= capacity`, and the last line is printed
if the push after `close()` returned `false` (otherwise `late push accepted`).

```cpp starter
#include <condition_variable>
#include <deque>
#include <iostream>
#include <mutex>
#include <optional>
#include <thread>
#include <vector>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <condition_variable>
#include <cstddef>
#include <deque>
#include <iostream>
#include <mutex>
#include <optional>
#include <thread>
#include <vector>

class BoundedQueue {
public:
    explicit BoundedQueue(std::size_t capacity) : capacity_(capacity) {}
    bool push(int v) {
        std::unique_lock lock(m_);
        not_full_.wait(lock, [&] { return closed_ || items_.size() < capacity_; });
        if (closed_) return false;
        items_.push_back(v);
        max_seen_ = std::max(max_seen_, items_.size());
        lock.unlock();
        not_empty_.notify_one();
        return true;
    }
    std::optional<int> pop() {
        std::unique_lock lock(m_);
        not_empty_.wait(lock, [&] { return closed_ || !items_.empty(); });
        if (items_.empty()) return std::nullopt;
        int v = items_.front();
        items_.pop_front();
        lock.unlock();
        not_full_.notify_one();
        return v;
    }
    void close() {
        {
            std::lock_guard lock(m_);
            closed_ = true;
        }
        not_full_.notify_all();
        not_empty_.notify_all();
    }
    std::size_t max_seen() {
        std::lock_guard lock(m_);
        return max_seen_;
    }
private:
    std::mutex m_;
    std::condition_variable not_full_, not_empty_;
    std::deque<int> items_;
    std::size_t capacity_;
    std::size_t max_seen_ = 0;
    bool closed_ = false;
};

int main() {
    std::size_t capacity;
    int P, C, n;
    std::cin >> capacity >> P >> C >> n;
    std::vector<int> input(n);
    for (int& x : input) std::cin >> x;

    BoundedQueue q(capacity);
    std::vector<long long> sums(C, 0), counts(C, 0);
    std::vector<std::thread> consumers, producers;
    for (int c = 0; c < C; ++c)
        consumers.emplace_back([&, c] {
            while (auto v = q.pop()) {
                sums[c] += *v;
                ++counts[c];
            }
        });
    for (int p = 0; p < P; ++p)
        producers.emplace_back([&, p] {
            for (int i = p; i < n; i += P) q.push(input[i]);
        });
    for (auto& t : producers) t.join();
    q.close();
    for (auto& t : consumers) t.join();

    long long items = 0, sum = 0;
    for (int c = 0; c < C; ++c) {
        items += counts[c];
        sum += sums[c];
    }
    std::cout << "items " << items << "\nsum " << sum << "\nbounded " << (q.max_seen() <= capacity ? "yes" : "no")
              << "\nlate push " << (q.push(1) ? "accepted" : "rejected") << '\n';
}
```

```hint
Use two condition variables, `not_full_` and `not_empty_`. `push` waits on
`closed_ || items_.size() < capacity_`; `pop` waits on `closed_ || !items_.empty()`.
```

```hint
After waking in `pop`, decide by `items_.empty()`, not by `closed_`: a closed queue must still hand out
the items that are left.
```

```hint
`close()` must `notify_all()` on **both** condition variables, otherwise some sleeping consumers never
wake up and `join()` hangs.
```

```stdin
2 2 2
6
1 2 3 4 5 6
```

```expected
items 6
sum 21
bounded yes
late push rejected
```

```stdin
1 4 4
3
-5 10 7
```

```expected
items 3
sum 12
bounded yes
late push rejected
```

```stdin
3 1 4
0
```

```expected hidden
items 0
sum 0
bounded yes
late push rejected
```

```stdin
1 3 1
9
100 200 300 400 500 600 700 800 900
```

```expected hidden
items 9
sum 4500
bounded yes
late push rejected
```

```checks
must std::condition_variable :: Block with std::condition_variable, not by polling.
mustnot sleep_for|yield :: Don't poll: wait on a condition variable.
must notify_all :: close() has to wake every waiting thread.
```
:::

:::exercise Taking turns {medium}
`K` threads take turns, round-robin: thread 0 appends its first word to a shared output, then thread 1
its first word, ..., then thread `K-1`, then thread 0 its second word, and so on. Every thread has the
same number of words `L`.

Use one `std::mutex`, one `std::condition_variable` and a shared `turn` counter: a thread waits until
`turn == its id`, appends one word, advances `turn` to the next thread, and notifies. Think carefully
about whether `notify_one` is enough when `K >= 3`.

**Input:** `K L` (`1 <= K <= 6`, `L >= 0`), then `K` lines of `L` words each (line `i` belongs to thread `i`).
**Output:** all words in the order they were appended, separated by single spaces, on one line
(an empty line if there are no words).

```cpp starter
#include <condition_variable>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

int main() {
}
```

```cpp solution
#include <condition_variable>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

int main() {
    int K, L;
    std::cin >> K >> L;
    std::vector<std::vector<std::string>> words(K, std::vector<std::string>(L));
    for (auto& line : words)
        for (auto& w : line) std::cin >> w;

    std::mutex m;
    std::condition_variable cv;
    int turn = 0;
    std::vector<std::string> out;

    std::vector<std::thread> threads;
    for (int id = 0; id < K; ++id) {
        threads.emplace_back([&, id] {
            for (int j = 0; j < L; ++j) {
                std::unique_lock lock(m);
                cv.wait(lock, [&] { return turn == id; });
                out.push_back(words[id][j]);
                turn = (turn + 1) % K;
                lock.unlock();
                cv.notify_all();   // notify_one might wake a thread whose turn it isn't
            }
        });
    }
    for (auto& t : threads) t.join();
    for (std::size_t i = 0; i < out.size(); ++i) std::cout << (i ? " " : "") << out[i];
    std::cout << '\n';
}
```

```hint
Every thread waits for a **different** condition (`turn == id`) on the same condition variable. That's
exactly when `notify_one` is wrong: it may wake a thread whose turn it isn't, which goes straight back to
sleep, and the thread whose turn it is is never woken.
```

```hint
Advance the turn with `turn = (turn + 1) % K` while still holding the lock.
```

```stdin
2 3
ping ping ping
pong pong pong
```

```expected
ping pong ping pong ping pong
```

```stdin
3 2
a1 a2
b1 b2
c1 c2
```

```expected
a1 b1 c1 a2 b2 c2
```

```stdin
5 4
0 5 10 15
1 6 11 16
2 7 12 17
3 8 13 18
4 9 14 19
```

```expected hidden
0 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19
```

```stdin
4 0
```

```expected hidden

```

```stdin
1 3
solo solo solo
```

```expected hidden
solo solo solo
```

```checks
must std::condition_variable :: Coordinate the turns with a std::condition_variable.
mustnot sleep_for|yield :: Don't poll: wait on the condition variable.
```
:::
