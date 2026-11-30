---
title: "Concurrency in Depth: Challenges"
summary: Hard concurrent programs with deterministic results - an ordered pipeline over bounded queues, a parallel word counter, a barrier-based parallel scan, a dependency-graph executor on a thread pool, and a depth-limited parallel merge sort.
---

These problems are small but real concurrent programs. Each one has a single correct output no matter how
the threads are scheduled, and your job is to make sure that's true: no data races, no lost wakeups, no
shutdown hangs, and results combined in a deterministic order. A solution that "usually works" isn't
finished.

General rules for all problems: keep thread counts as specified (never more than 8), join (or let
`jthread` join) every thread before `main` returns, and print only from one thread at a time.

> **Tip:** Compile your solutions locally with `-fsanitize=thread` (ThreadSanitizer). It reports data
> races that happen to give the right answer in a test run.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
std::string s;
std::mutex m;
auto add = [&](char c) {
    std::this_thread::sleep_for(std::chrono::milliseconds(c == 'a' ? 50 : 0));
    std::lock_guard lock(m);
    s += c;
};
std::async(std::launch::async, add, 'a');
std::async(std::launch::async, add, 'b');
std::cout << s << '\n';
```

- [ ] `ba` (the second task doesn't sleep, so it finishes first)
- [x] `ab`, every time
- [ ] `ab` or `ba`, depending on timing
- [ ] An empty line: `main` doesn't wait for the tasks

Each discarded `std::async` future is a temporary destroyed at the end of its statement, and that
destructor **waits** for the task. So the first task runs to completion before the second one starts.
:::

:::quiz
A class has these members, in this order. Its worker thread pops from `queue_` until stop is requested.
Which statement is true about destruction?

```cpp
class Service {
    std::jthread worker_;            // started in the constructor, uses the members below
    std::mutex m_;
    std::condition_variable_any cv_;
    std::queue<Job> queue_;
};
```

- [ ] It's fine: `jthread` requests stop and joins in its destructor.
- [x] It's broken: members are destroyed in reverse order, so `queue_`, `cv_` and `m_` die while the worker may still use them.
- [ ] It's broken because `jthread` must be the only member.
- [ ] It doesn't compile.

Members are destroyed in **reverse** declaration order, so `worker_` is destroyed (stopped and joined)
**last**, after the objects it's using. Declare the thread as the **last** member, so it's joined first.
:::

## Problems

:::exercise Ordered parallel pipeline {hard}
Build a three-stage pipeline connected by **bounded blocking queues**:

1. `main` reads the input lines and pushes `(line number, text)` into the first queue.
2. `W` worker threads pop lines, analyze them, and push `(line number, result)` into the second queue.
3. One **writer** thread pops results and prints them **in input order**. Results arrive out of order,
   so the writer keeps a reorder buffer (for example a `std::map` keyed by line number) and prints a
   line as soon as it and all earlier lines are available.

Shutdown must be clean: after the last line, `main` closes the first queue; when all workers have
finished, the second queue is closed; the writer drains it and exits. Then `main` prints the totals.

The analysis of a line: `words` is the number of whitespace-separated tokens; `longest` is the
**first** longest token, or `-` if there are none.

**Input:** `W Q` on the first line (`1 <= W <= 4` workers, `1 <= Q` queue capacity for both queues), then
any number of lines (possibly blank).
**Output:** for each line `N: words=W longest=X` (numbered from 1), then `lines L words T`.

```cpp starter
#include <iostream>
#include <string>

int main() {
}
```

```cpp solution
#include <condition_variable>
#include <cstddef>
#include <deque>
#include <iostream>
#include <map>
#include <mutex>
#include <optional>
#include <sstream>
#include <string>
#include <thread>
#include <utility>
#include <vector>

template <typename T>
class BoundedQueue {
public:
    explicit BoundedQueue(std::size_t capacity) : capacity_(capacity) {}
    bool push(T value) {
        std::unique_lock lock(m_);
        not_full_.wait(lock, [&] { return closed_ || items_.size() < capacity_; });
        if (closed_) return false;
        items_.push_back(std::move(value));
        lock.unlock();
        not_empty_.notify_one();
        return true;
    }
    std::optional<T> pop() {
        std::unique_lock lock(m_);
        not_empty_.wait(lock, [&] { return closed_ || !items_.empty(); });
        if (items_.empty()) return std::nullopt;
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
        not_full_.notify_all();
        not_empty_.notify_all();
    }
private:
    std::mutex m_;
    std::condition_variable not_full_, not_empty_;
    std::deque<T> items_;
    std::size_t capacity_;
    bool closed_ = false;
};

struct Result {
    std::size_t words = 0;
    std::string longest;
};

Result analyze(const std::string& line) {
    Result r;
    std::istringstream in(line);
    std::string w;
    while (in >> w) {
        ++r.words;
        if (w.size() > r.longest.size()) r.longest = w;
    }
    return r;
}

int main() {
    std::size_t W, Q;
    std::cin >> W >> Q;
    std::string line;
    std::getline(std::cin, line);   // rest of the first line

    BoundedQueue<std::pair<std::size_t, std::string>> lines(Q);
    BoundedQueue<std::pair<std::size_t, Result>> results(Q);

    std::size_t total_lines = 0, total_words = 0;
    std::thread writer([&] {
        std::map<std::size_t, Result> pending;   // reorder buffer
        std::size_t next = 1;
        while (auto r = results.pop()) {
            pending.emplace(r->first, std::move(r->second));
            for (auto it = pending.find(next); it != pending.end(); it = pending.find(next)) {
                const Result& res = it->second;
                std::cout << next << ": words=" << res.words << " longest="
                          << (res.longest.empty() ? "-" : res.longest) << '\n';
                ++total_lines;
                total_words += res.words;
                pending.erase(it);
                ++next;
            }
        }
    });

    std::vector<std::thread> workers;
    for (std::size_t i = 0; i < W; ++i)
        workers.emplace_back([&] {
            while (auto item = lines.pop()) results.push({item->first, analyze(item->second)});
        });

    std::size_t seq = 0;
    while (std::getline(std::cin, line)) lines.push({++seq, line});
    lines.close();
    for (auto& w : workers) w.join();
    results.close();
    writer.join();
    std::cout << "lines " << total_lines << " words " << total_words << '\n';
}
```

```hint
Reuse the bounded queue from the lesson for both stages, with `close()` and a `pop()` that returns
`std::nullopt` once the queue is closed and empty.
```

```hint
The shutdown order is what makes it terminate: `lines.close()` only after reading everything, join the
workers, **then** `results.close()`, then join the writer. Closing `results` while a worker might still
push would lose results.
```

```hint
In the writer: after inserting a result into the map, loop "while the map contains `next`: print it,
erase it, `++next`".
```

```stdin
2 3
the quick brown fox

  jumps   over
the lazy dog again and again
supercalifragilistic
```

```expected
1: words=4 longest=quick
2: words=0 longest=-
3: words=2 longest=jumps
4: words=6 longest=again
5: words=1 longest=supercalifragilistic
lines 5 words 13
```

```stdin
4 1



ab cd
```

```expected
1: words=0 longest=-
2: words=0 longest=-
3: words=0 longest=-
4: words=2 longest=ab
lines 4 words 2
```

```stdin
3 2
```

```expected hidden
lines 0 words 0
```

```stdin
3 2
mu zeta mu mu

delta lambda alpha gamma beta zeta theta
eta iota beta
alpha mu delta
epsilon gamma eta gamma beta gamma
gamma gamma alpha alpha delta delta gamma
epsilon zeta
iota lambda lambda
gamma mu delta
epsilon alpha zeta eta gamma gamma
beta zeta epsilon kappa

beta epsilon zeta epsilon theta
gamma theta theta mu gamma

alpha mu zeta eta

zeta eta kappa alpha theta alpha
kappa delta
delta
zeta iota zeta iota epsilon theta beta
epsilon alpha eta beta delta
iota kappa zeta gamma zeta
mu iota beta epsilon
epsilon gamma beta lambda gamma
theta gamma mu alpha
kappa
alpha delta mu kappa zeta epsilon
lambda eta gamma alpha lambda alpha theta
delta gamma mu kappa gamma
beta gamma eta zeta gamma alpha
epsilon gamma theta kappa gamma iota
theta mu mu zeta theta epsilon epsilon
eta gamma beta eta iota gamma lambda
zeta gamma beta theta epsilon iota iota
beta zeta mu kappa lambda

zeta iota mu lambda
theta epsilon mu mu
```

```expected hidden
1: words=4 longest=zeta
2: words=0 longest=-
3: words=7 longest=lambda
4: words=3 longest=iota
5: words=3 longest=alpha
6: words=6 longest=epsilon
7: words=7 longest=gamma
8: words=2 longest=epsilon
9: words=3 longest=lambda
10: words=3 longest=gamma
11: words=6 longest=epsilon
12: words=4 longest=epsilon
13: words=0 longest=-
14: words=5 longest=epsilon
15: words=5 longest=gamma
16: words=0 longest=-
17: words=4 longest=alpha
18: words=0 longest=-
19: words=6 longest=kappa
20: words=2 longest=kappa
21: words=1 longest=delta
22: words=7 longest=epsilon
23: words=5 longest=epsilon
24: words=5 longest=kappa
25: words=4 longest=epsilon
26: words=5 longest=epsilon
27: words=4 longest=theta
28: words=1 longest=kappa
29: words=6 longest=epsilon
30: words=7 longest=lambda
31: words=5 longest=delta
32: words=6 longest=gamma
33: words=6 longest=epsilon
34: words=7 longest=epsilon
35: words=7 longest=lambda
36: words=7 longest=epsilon
37: words=5 longest=lambda
38: words=0 longest=-
39: words=4 longest=lambda
40: words=4 longest=epsilon
lines 40 words 166
```

```checks
must std::condition_variable :: Build blocking queues with std::condition_variable.
must std::thread|std::jthread :: Run the workers and the writer on their own threads.
mustnot sleep_for|yield :: Block on condition variables instead of polling.
```
:::

:::exercise Parallel word frequency {hard}
Count word frequencies with `T` threads. Split the **lines** of the text into `T` chunks (sizes differ by at
most one, larger chunks first). Each thread counts the words of its chunk into its **own**
`std::unordered_map` (no shared map, no locks while counting); after joining, merge the maps.

A word is a maximal run of ASCII letters `A-Z a-z`, compared case-insensitively (print it in lowercase).
Everything else (digits, apostrophes, punctuation, spaces) separates words, so `don't` is the two words
`don` and `t`, and `x42y` is `x` and `y`.

**Input:** `T K` on the first line (`1 <= T <= 8`, `K >= 0`), then the text (any number of lines).
**Output:** `total N distinct D`, then the `K` most frequent words as `word count`, ordered by count
(highest first) and then alphabetically. Print fewer if there are fewer than `K` distinct words.

```cpp starter
#include <iostream>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <string>
#include <thread>
#include <unordered_map>
#include <utility>
#include <vector>

using Counts = std::unordered_map<std::string, long long>;

void count_words(const std::vector<std::string>& lines, std::size_t begin, std::size_t end, Counts& out) {
    std::string word;
    for (std::size_t i = begin; i < end; ++i) {
        for (char c : lines[i] + ' ') {   // the extra space flushes the last word
            if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) {
                word += static_cast<char>(c | 0x20);   // ASCII lowercase
            } else if (!word.empty()) {
                ++out[word];
                word.clear();
            }
        }
    }
}

int main() {
    std::size_t T, K;
    std::cin >> T >> K;
    std::string line;
    std::getline(std::cin, line);
    std::vector<std::string> lines;
    while (std::getline(std::cin, line)) lines.push_back(line);

    std::vector<Counts> local(T);   // one private map per thread: no locks while counting
    std::vector<std::thread> threads;
    const std::size_t n = lines.size(), base = n / T, extra = n % T;
    std::size_t begin = 0;
    for (std::size_t t = 0; t < T; ++t) {
        const std::size_t end = begin + base + (t < extra ? 1 : 0);
        threads.emplace_back(count_words, std::cref(lines), begin, end, std::ref(local[t]));
        begin = end;
    }
    for (auto& th : threads) th.join();

    Counts total = std::move(local[0]);
    for (std::size_t t = 1; t < T; ++t)
        for (auto& [w, c] : local[t]) total[w] += c;

    std::vector<std::pair<std::string, long long>> ranked(total.begin(), total.end());
    std::sort(ranked.begin(), ranked.end(), [](const auto& a, const auto& b) {
        return a.second != b.second ? a.second > b.second : a.first < b.first;
    });
    long long words = 0;
    for (const auto& [w, c] : ranked) words += c;
    std::cout << "total " << words << " distinct " << ranked.size() << '\n';
    for (std::size_t i = 0; i < std::min(K, ranked.size()); ++i)
        std::cout << ranked[i].first << ' ' << ranked[i].second << '\n';
}
```

```hint
A word can end at the very end of a line. Either flush the current word after the loop over a line's
characters, or append a separator to the line before scanning it.
```

```hint
Merging is single-threaded and happens after `join()`: `for (auto& [w, c] : local[t]) total[w] += c;`.
Then copy into a vector of pairs and sort with a comparator on `(count desc, word asc)`.
```

```stdin
3 3
The cat and the hat.
The CAT sat; the dog did not.
A dog, a cat, and THE end
```

```expected
total 19 distinct 10
the 5
cat 3
a 2
```

```stdin
2 10
Don't stop-believing! don't
42 is not a word, but x42y is two
```

```expected
total 15 distinct 12
don 2
is 2
t 2
a 1
believing 1
but 1
not 1
stop 1
two 1
word 1
```

```stdin
4 5
```

```expected hidden
total 0 distinct 0
```

```stdin
8 2
b a
A B
```

```expected hidden
total 4 distinct 2
a 2
b 2
```

```stdin
3 0
one two three
```

```expected hidden
total 3 distinct 3
```

```checks
must std::thread|std::jthread :: Count the chunks on separate threads.
must unordered_map :: Count into per-thread std::unordered_maps.
mustnot std::mutex :: Give each thread its own map and merge after joining, instead of locking a shared one.
```
:::

:::exercise Parallel prefix sums {hard}
Compute the **inclusive prefix sums** of an array (`out[i] = a[0] + ... + a[i]`) with `K` threads and a
single `std::barrier`, using the classic two-pass algorithm:

1. Each thread computes the prefix sums of its own chunk **in place** and records the chunk's total.
2. All threads `arrive_and_wait()`. The barrier's completion function computes, for each chunk, the sum
   of all chunks before it (an exclusive scan of the chunk totals).
3. Each thread adds its chunk's offset to every element of its chunk.

Chunks follow the usual rule (sizes differ by at most one, larger chunks first; some can be empty).

**Input:** `K` (`1 <= K <= 8`), `n` (`n >= 0`), then `n` integers (`|a[i]| <= 10^12`).
**Output:** the prefix sums on one line (an empty line if `n == 0`), then `total S` (0 for an empty array).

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
#include <thread>
#include <vector>

int main() {
    std::size_t K, n;
    std::cin >> K >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;

    std::vector<std::size_t> begins(K + 1, 0);
    const std::size_t base = n / K, extra = n % K;
    for (std::size_t t = 0; t < K; ++t) begins[t + 1] = begins[t] + base + (t < extra ? 1 : 0);

    std::vector<long long> chunk_total(K, 0), offset(K, 0);
    // phase 1 completion: exclusive scan of the chunk totals, done once by one thread
    std::barrier sync(static_cast<std::ptrdiff_t>(K), [&]() noexcept {
        long long running = 0;
        for (std::size_t t = 0; t < K; ++t) {
            offset[t] = running;
            running += chunk_total[t];
        }
    });
    {
        std::vector<std::jthread> threads;
        for (std::size_t t = 0; t < K; ++t)
            threads.emplace_back([&, t] {
                long long running = 0;
                for (std::size_t i = begins[t]; i < begins[t + 1]; ++i) v[i] = running += v[i];   // local scan
                chunk_total[t] = running;
                sync.arrive_and_wait();                                                     // offsets ready
                for (std::size_t i = begins[t]; i < begins[t + 1]; ++i) v[i] += offset[t];
            });
    }
    for (std::size_t i = 0; i < n; ++i) std::cout << (i ? " " : "") << v[i];
    std::cout << "\ntotal " << (n ? v[n - 1] : 0) << '\n';
}
```

```hint
Only the completion function touches all the chunk totals, and it runs while every worker is blocked
in `arrive_and_wait()`. Barrier phases give you all the ordering you need: no mutex, no atomics.
```

```hint
Every thread must arrive at the barrier, including threads whose chunk is empty. Otherwise the phase
never completes.
```

```stdin
2 6 1 2 3 4 5 6
```

```expected
1 3 6 10 15 21
total 21
```

```stdin
8 3 5 -5 7
```

```expected
5 0 7
total 7
```

```stdin
3 0
```

```expected hidden

total 0
```

```stdin
4 10 1000000000000 1000000000000 -1 -1 -1 -1 3 3 3 3
```

```expected hidden
1000000000000 2000000000000 1999999999999 1999999999998 1999999999997 1999999999996 1999999999999 2000000000002 2000000000005 2000000000008
total 2000000000008
```

```stdin
1 4 -1 -2 -3 -4
```

```expected hidden
-1 -3 -6 -10
total -10
```

```checks
must std::barrier :: Separate the two passes with a std::barrier.
mustnot std::mutex :: The barrier's phases are all the synchronization this needs.
```
:::

:::exercise Dependency graph executor {hard}
Run a graph of tasks on a **thread pool** with `W` workers. Task `i` has a base value and a list of tasks it
depends on; its value is

`value(i) = (base(i) + sum of value(d) for each dependency d) mod 1000000007`

A task may only run once all its dependencies have finished. Don't compute a topological order up front:
submit every task with no dependencies, and when a task finishes, decrement the "unfinished
dependencies" counter of each task that depends on it; whoever brings a counter to zero submits that
task. Wait until the pool is idle (queue empty and no task running).

Tasks that are on a dependency cycle, or depend (directly or indirectly) on one, never become ready.
Report them as `blocked`.

**Input:** `n W` (`n >= 1`, `1 <= W <= 4`), then `n` lines `base k d1 ... dk`: the base value
(`0 <= base < 1000000007`) and the `k` **distinct** dependencies of task `i` (0-based ids).
**Output:** `task i: value` or `task i: blocked` for each task in id order, then `completed C of n`.

```cpp starter
#include <iostream>
#include <vector>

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
            job();   // may submit more jobs: fine, submit takes the lock briefly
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

constexpr long long MOD = 1'000'000'007;

struct Task {
    long long base = 0;
    std::vector<std::size_t> deps, dependents;
    std::size_t remaining = 0;   // unfinished dependencies, protected by graph_m
    long long value = 0;
    bool done = false;
};

int main() {
    std::size_t n, W;
    std::cin >> n >> W;
    std::vector<Task> tasks(n);
    for (std::size_t i = 0; i < n; ++i) {
        std::size_t k;
        std::cin >> tasks[i].base >> k;
        tasks[i].deps.resize(k);
        for (auto& d : tasks[i].deps) {
            std::cin >> d;
            tasks[d].dependents.push_back(i);
        }
        tasks[i].remaining = k;
    }

    std::mutex graph_m;
    std::size_t completed = 0;
    {
        ThreadPool pool(W);
        std::function<void(std::size_t)> run_task = [&](std::size_t i) {
            long long v = tasks[i].base % MOD;
            for (std::size_t d : tasks[i].deps) v = (v + tasks[d].value) % MOD;   // deps are finished
            std::vector<std::size_t> ready;
            {
                std::lock_guard lock(graph_m);
                tasks[i].value = v;
                tasks[i].done = true;
                ++completed;
                for (std::size_t j : tasks[i].dependents)
                    if (--tasks[j].remaining == 0) ready.push_back(j);
            }
            for (std::size_t j : ready) pool.submit([&run_task, j] { run_task(j); });
        };
        // Collect the roots BEFORE submitting any: once a task runs, it changes other tasks'
        // counters, and a root scan running concurrently would see them hit 0 and submit them twice.
        std::vector<std::size_t> roots;
        for (std::size_t i = 0; i < n; ++i)
            if (tasks[i].remaining == 0) roots.push_back(i);
        for (std::size_t i : roots) pool.submit([&run_task, i] { run_task(i); });
        pool.wait_idle();
    }
    for (std::size_t i = 0; i < n; ++i) {
        std::cout << "task " << i << ": ";
        if (tasks[i].done) std::cout << tasks[i].value << '\n';
        else std::cout << "blocked\n";
    }
    std::cout << "completed " << completed << " of " << n << '\n';
}
```

```hint
Count down the dependencies **under a mutex** (or with an atomic `fetch_sub`), and collect the tasks
that became ready; submit them after releasing that lock.
```

```hint
A worker must submit the newly ready tasks **before** it reports itself as idle, otherwise
`wait_idle()` can see "queue empty, nothing running" in between and return too early. Submitting from
inside the task function guarantees that.
```

```hint
Find **all** the initially ready tasks first, and only then submit them. If you submit while still
scanning, a task that already ran may have brought another task's counter to zero, and your scan would
submit that task a second time.
```

```hint
Why may a task read `value(d)` of its dependencies without a lock? The dependency wrote it before
decrementing the counter under the mutex, and this task was submitted after that decrement. The mutex
and the pool's queue make the write *happen before* the read.
```

```stdin
5 2
1 0
2 1 0
3 1 0
4 2 1 2
10 0
```

```expected
task 0: 1
task 1: 3
task 2: 4
task 3: 11
task 4: 10
completed 5 of 5
```

```stdin
4 3
5 0
1 2 0 2
1 1 1
7 1 0
```

```expected
task 0: 5
task 1: blocked
task 2: blocked
task 3: 12
completed 2 of 4
```

```stdin
30 4
1 0
1 1 0
1 2 1 0
1 2 2 1
1 2 3 2
1 2 4 3
1 2 5 4
1 2 6 5
1 2 7 6
1 2 8 7
1 2 9 8
1 2 10 9
1 2 11 10
1 2 12 11
1 2 13 12
1 2 14 13
1 2 15 14
1 2 16 15
1 2 17 16
1 2 18 17
1 2 19 18
1 2 20 19
1 2 21 20
1 2 22 21
1 2 23 22
1 2 24 23
1 2 25 24
1 2 26 25
1 2 27 26
1 2 28 27
```

```expected hidden
task 0: 1
task 1: 2
task 2: 4
task 3: 7
task 4: 12
task 5: 20
task 6: 33
task 7: 54
task 8: 88
task 9: 143
task 10: 232
task 11: 376
task 12: 609
task 13: 986
task 14: 1596
task 15: 2583
task 16: 4180
task 17: 6764
task 18: 10945
task 19: 17710
task 20: 28656
task 21: 46367
task 22: 75024
task 23: 121392
task 24: 196417
task 25: 317810
task 26: 514228
task 27: 832039
task 28: 1346268
task 29: 2178308
completed 30 of 30
```

```stdin
8 3
1000000006 0
5 2 0 6
3 1 1
4 1 2
9 0
2 2 4 0
1 1 5
100 3 0 4 5
```

```expected hidden
task 0: 1000000006
task 1: 15
task 2: 18
task 3: 22
task 4: 9
task 5: 10
task 6: 11
task 7: 118
completed 8 of 8
```

```stdin
3 1
1 1 0
2 1 2
3 1 1
```

```expected hidden
task 0: blocked
task 1: blocked
task 2: blocked
completed 0 of 3
```

```checks
must std::condition_variable :: The pool's workers should block on a condition variable.
must std::thread|std::jthread :: The pool runs tasks on worker threads.
mustnot sleep_for|yield :: Don't poll for completion.
```
:::

:::exercise Depth-limited parallel merge sort {hard}
Sort an array with a parallel merge sort that uses `std::async(std::launch::async, ...)` but never creates
more than a fixed number of threads:

`sort(lo, hi, depth)`: if `depth == 0` or the range has **fewer than 4** elements, sort it with
`std::sort`. Otherwise split at `mid = lo + (hi - lo) / 2`, sort `[lo, mid)` in a new async task with
`depth - 1`, sort `[mid, hi)` in the **current** thread with `depth - 1`, wait for the task, and merge the
halves with `std::inplace_merge`.

Count the async tasks you start (an atomic counter, since tasks start tasks). With `D <= 3` that's at
most 7.

**Input:** `D` (`0 <= D <= 3`), `n` (`n >= 0`), then `n` integers.
**Output:** the sorted numbers on one line (an empty line if `n == 0`), then `async tasks: X`.

```cpp starter
#include <algorithm>
#include <future>
#include <iostream>
#include <vector>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <atomic>
#include <cstddef>
#include <future>
#include <iostream>
#include <vector>

std::atomic<int> spawned{0};

void parallel_sort(std::vector<long long>& v, std::size_t lo, std::size_t hi, int depth) {
    if (depth == 0 || hi - lo < 4) {
        std::sort(v.begin() + lo, v.begin() + hi);
        return;
    }
    const std::size_t mid = lo + (hi - lo) / 2;
    spawned.fetch_add(1, std::memory_order_relaxed);
    auto left = std::async(std::launch::async, parallel_sort, std::ref(v), lo, mid, depth - 1);
    parallel_sort(v, mid, hi, depth - 1);   // the current thread does the right half
    left.get();                             // wait (and rethrow, if it threw)
    std::inplace_merge(v.begin() + lo, v.begin() + mid, v.begin() + hi);
}

int main() {
    int D;
    std::size_t n;
    std::cin >> D >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;
    parallel_sort(v, 0, n, D);
    for (std::size_t i = 0; i < n; ++i) std::cout << (i ? " " : "") << v[i];
    std::cout << "\nasync tasks: " << spawned.load() << '\n';
}
```

```hint
Pass the vector to `std::async` with `std::ref(v)`: like `std::thread`, it copies its arguments
otherwise, and you'd sort a copy.
```

```hint
The two halves are disjoint ranges of the same vector, so the two threads never touch the same element.
`left.get()` both waits and makes the left half's writes visible before the merge.
```

```stdin
2 8 5 3 9 1 7 2 8 6
```

```expected
1 2 3 5 6 7 8 9
async tasks: 3
```

```stdin
3 9 9 8 7 6 5 4 3 2 1
```

```expected
1 2 3 4 5 6 7 8 9
async tasks: 3
```

```stdin
3 0
```

```expected hidden

async tasks: 0
```

```stdin
0 5 3 3 1 1 2
```

```expected hidden
1 1 2 3 3
async tasks: 0
```

```stdin
3 7 1 1 1 1 1 1 1
```

```expected hidden
1 1 1 1 1 1 1
async tasks: 2
```

```stdin
3 60 346313365102 -414281085200 -591383084630 489780539221 -256943019440 20066681734 331003054877 -265213496105 540246783736 597903480079 -629004935741 -69172932011 -629957827674 -887308595668 -711760675159 917729823035 -860025175590 515153692522 736814615526 953119606925 -552072800877 -507477906676 746873607221 956021545305 696888803725 -127220167663 -251468012620 -902033897499 555634935065 -987603007544 -94279988741 967330340052 861347843221 -692945436152 -480208097780 616731884785 872203777743 -993141600189 679852902091 -563722804254 876451040078 -273278420145 958540531455 -707583578631 99586638693 258789787999 183249495532 -562252954670 -847871796979 -577383228936 682075483664 537999518360 -679682197408 583163120463 -905689708350 -407061841004 501327553936 875210126831 637023797631 620355055633
```

```expected hidden
-993141600189 -987603007544 -905689708350 -902033897499 -887308595668 -860025175590 -847871796979 -711760675159 -707583578631 -692945436152 -679682197408 -629957827674 -629004935741 -591383084630 -577383228936 -563722804254 -562252954670 -552072800877 -507477906676 -480208097780 -414281085200 -407061841004 -273278420145 -265213496105 -256943019440 -251468012620 -127220167663 -94279988741 -69172932011 20066681734 99586638693 183249495532 258789787999 331003054877 346313365102 489780539221 501327553936 515153692522 537999518360 540246783736 555634935065 583163120463 597903480079 616731884785 620355055633 637023797631 679852902091 682075483664 696888803725 736814615526 746873607221 861347843221 872203777743 875210126831 876451040078 917729823035 953119606925 956021545305 958540531455 967330340052
async tasks: 7
```

```checks
must std::async :: Start the left half with std::async.
must launch::async :: Ask for real concurrency with std::launch::async.
must inplace_merge :: Merge the sorted halves with std::inplace_merge.
```
:::
