---
title: Mutexes and Lock Strategies
summary: Every standard mutex and lock type and when to use it, how deadlocks happen and the three ways to prevent them (scoped_lock, a global lock order, lock hierarchies), lock granularity, and call_once.
---

## The mutex family

All standard mutexes live in `<mutex>` (and `<shared_mutex>`). They differ in what extra operations they
allow:

| Type | Extra abilities | Use it for |
| --- | --- | --- |
| `std::mutex` | none | the default; fastest and smallest |
| `std::timed_mutex` | `try_lock_for`, `try_lock_until` | giving up after a timeout |
| `std::recursive_mutex` | the same thread may lock it again | legacy code; usually a design smell |
| `std::shared_mutex` | `lock_shared` for many readers at once | read-mostly data |
| `std::shared_timed_mutex` | shared + timeouts | rare |

You almost never call `lock()` / `unlock()` directly. If the code between them throws or returns early,
the mutex stays locked forever. Use an RAII **lock** object instead:

| Lock | What it does |
| --- | --- |
| `std::lock_guard<M>` | locks in the constructor, unlocks in the destructor. Nothing else. |
| `std::unique_lock<M>` | like `lock_guard`, but can unlock early, relock, be moved, defer or try locking; required by `condition_variable` |
| `std::scoped_lock<M...>` | locks **any number** of mutexes at once without deadlock (C++17) |
| `std::shared_lock<M>` | takes a **shared** (reader) lock on a `shared_mutex` |

With class template argument deduction you can write `std::lock_guard lock(m);` without `<std::mutex>`.

### `unique_lock` options

`std::unique_lock` takes an optional tag that says what to do in the constructor:

```cpp
std::unique_lock a(m);                    // lock now (blocks)
std::unique_lock b(m, std::defer_lock);   // don't lock yet; call b.lock() later
std::unique_lock c(m, std::try_to_lock);  // try once; check c.owns_lock()
m.lock();
std::unique_lock d(m, std::adopt_lock);   // already locked by me: just take ownership

a.unlock();                               // release early (e.g. before slow work)
a.lock();                                 // and lock again
```

Here another thread tries the lock while `main` holds it, and again after `main` releases it:

```cpp run
#include <chrono>
#include <iostream>
#include <mutex>
#include <thread>

int main() {
    std::timed_mutex m;
    bool got_it = true;

    std::unique_lock mine(m);                              // main holds the mutex
    std::thread a([&] {
        std::unique_lock attempt(m, std::try_to_lock);     // one try, never blocks
        got_it = attempt.owns_lock();
    });
    a.join();
    std::cout << "while held: " << got_it << '\n';

    mine.unlock();                                         // release early
    std::thread b([&] {
        std::unique_lock attempt(m, std::chrono::milliseconds(100));   // try_lock_for
        got_it = attempt.owns_lock();
    });
    b.join();
    std::cout << "after unlock: " << got_it << '\n';
}
```

```output
while held: 0
after unlock: 1
```

> **Warning:** Calling `lock()` or `try_lock()` on a non-recursive mutex that the **calling thread
> already owns** is undefined behavior (usually a self-deadlock), even for `try_lock`. Test whether
> *another* thread holds a lock, never your own thread.

### Why `recursive_mutex` is a smell

A recursive mutex lets the same thread lock it again (it keeps a count). It's tempting when a public
member function that locks calls another public member function that also locks. The better design is
to split each operation into a public function that locks and a private one that assumes the lock is
held:

```cpp
class Inventory {
public:
    void add(int n) { std::lock_guard lock(m_); add_locked(n); }
    void add_twice(int n) { std::lock_guard lock(m_); add_locked(n); add_locked(n); }
private:
    void add_locked(int n) { count_ += n; }   // precondition: m_ is held
    std::mutex m_;
    int count_ = 0;
};
```

A recursive mutex hides the fact that an invariant may be broken when the inner call runs.

## Readers and writers: `shared_mutex`

When data is read far more often than written, a `std::shared_mutex` lets **any number of readers**
hold it together (`std::shared_lock`), while a writer (`std::unique_lock` or `lock_guard`) gets it
exclusively:

```cpp run
#include <iostream>
#include <map>
#include <mutex>
#include <shared_mutex>
#include <string>
#include <thread>
#include <vector>

class Config {
public:
    std::string get(const std::string& key) const {
        std::shared_lock lock(m_);           // many readers at once
        auto it = values_.find(key);
        return it == values_.end() ? "?" : it->second;
    }
    void set(const std::string& key, std::string value) {
        std::unique_lock lock(m_);           // writers are exclusive
        values_[key] = std::move(value);
    }
private:
    mutable std::shared_mutex m_;            // mutable: get() is const but must lock
    std::map<std::string, std::string> values_;
};

int main() {
    Config c;
    c.set("mode", "fast");
    c.set("level", "3");

    std::vector<std::string> seen(4);
    std::vector<std::thread> readers;
    for (int i = 0; i < 4; ++i)
        readers.emplace_back([&c, &seen, i] { seen[i] = c.get(i % 2 ? "mode" : "level"); });
    for (auto& t : readers) t.join();
    for (const auto& s : seen) std::cout << s << ' ';
    std::cout << '\n';
}
```

```output
3 fast 3 fast
```

> **Tip:** A `shared_mutex` is bigger and slower per operation than a `mutex`. It only wins when the
> read-side critical sections are long enough, and there are enough concurrent readers, to make the
> extra cost worth it. Measure before switching.

## Deadlock

A **deadlock** happens when threads wait for each other in a cycle. The classic case is two locks taken
in opposite orders:

```cpp
// Thread 1                       // Thread 2
std::lock_guard a(m1);            std::lock_guard b(m2);
std::lock_guard b(m2); // waits   std::lock_guard a(m1); // waits: cycle, forever
```

A deadlock needs four things at once: mutual exclusion, holding one resource while waiting for another,
no preemption (nobody can take a lock away), and a **cycle** of waiting. You break deadlocks by making a
cycle impossible. Three standard strategies:

### 1. Lock everything at once with `std::scoped_lock`

`std::scoped_lock(m1, m2, ...)` (and the older `std::lock(m1, m2)`) locks all the mutexes using a
deadlock-avoidance algorithm: it locks one, *tries* the others, and if any try fails it releases
everything and starts again, blocking on the one that was busy. The order you list them in doesn't
matter:

```cpp run
#include <iostream>
#include <mutex>
#include <thread>
#include <vector>

struct Account {
    std::mutex m;
    long long balance = 0;
};

void transfer(Account& from, Account& to, long long amount) {
    if (&from == &to) return;                       // locking the same mutex twice would deadlock
    std::scoped_lock lock(from.m, to.m);            // both, in a deadlock-free way
    from.balance -= amount;
    to.balance += amount;
}

int main() {
    Account a, b;
    a.balance = 1000;
    b.balance = 1000;
    // opposite directions at the same time: the textbook deadlock, made safe
    std::thread t1([&] { for (int i = 0; i < 10000; ++i) transfer(a, b, 1); });
    std::thread t2([&] { for (int i = 0; i < 10000; ++i) transfer(b, a, 2); });
    t1.join();
    t2.join();
    std::cout << a.balance << ' ' << b.balance << '\n';
}
```

```output
11000 -9000
```

> **Pitfall:** `std::scoped_lock lock(m, m);` with the **same** mutex twice is undefined behavior (in
> practice, it deadlocks). Any API that takes "two objects to lock" must handle the case where they are
> the same object.

### 2. A global lock order

When you can't take all the locks at the same moment (you discover the second lock only after reading
data under the first), give every mutex a fixed **rank** and always lock in increasing rank order. A
common trick when locking two objects of the same type is to order them by address:

```cpp
void transfer(Account& x, Account& y, long long amount) {
    Account* first = std::less<Account*>{}(&x, &y) ? &x : &y;   // std::less gives a total order on pointers
    Account* second = first == &x ? &y : &x;
    std::lock_guard l1(first->m);
    std::lock_guard l2(second->m);
    // ...
}
```

### 3. A lock hierarchy that checks itself

In a large program, a convention like "lock in rank order" gets broken by accident. A **hierarchical
mutex** enforces it at run time: each mutex has a level, and a thread may only lock a mutex whose level
is **lower** than every level it currently holds. Violations throw immediately (in every run) instead of
deadlocking once a month in production. The per-thread "what do I hold" state is a `thread_local`:

```cpp run
#include <iostream>
#include <mutex>
#include <stdexcept>

class HierarchicalMutex {
public:
    explicit HierarchicalMutex(unsigned level) : level_(level) {}
    void lock() {
        if (level_ >= current_) throw std::logic_error("lock hierarchy violated");
        m_.lock();
        previous_ = current_;    // remember what to restore on unlock
        current_ = level_;
    }
    void unlock() {
        current_ = previous_;
        m_.unlock();
    }
private:
    std::mutex m_;
    unsigned level_;
    unsigned previous_ = 0;
    static thread_local unsigned current_;   // lowest level this thread holds
};
thread_local unsigned HierarchicalMutex::current_ = ~0u;   // holding nothing: anything is allowed

HierarchicalMutex high(1000), low(10);

int main() {
    {
        std::lock_guard a(high);
        std::lock_guard b(low);        // 10 < 1000: fine
        std::cout << "high then low: ok\n";
    }
    try {
        std::lock_guard b(low);
        std::lock_guard a(high);       // 1000 > 10: refused
    } catch (const std::logic_error& e) {
        std::cout << "low then high: " << e.what() << '\n';
    }
}
```

```output
high then low: ok
low then high: lock hierarchy violated
```

It satisfies the *Lockable* requirements (`lock`, `unlock`; add `try_lock` for `std::lock`), so it works
with `lock_guard` and `unique_lock`. In the second block, `b`'s destructor still runs during unwinding
and unlocks `low`.

:::quiz
Thread 1 runs `std::scoped_lock l(a, b);` and thread 2 runs `std::scoped_lock l(b, a);` at the same
time. What can happen?

- [ ] They can deadlock because the order differs.
- [x] Both eventually get the locks, one after the other.
- [ ] It doesn't compile: the arguments must be in the same order everywhere.
- [ ] Undefined behavior.

`std::scoped_lock` with several mutexes uses a deadlock-avoidance algorithm (like `std::lock`), so the
order of the arguments doesn't matter. Mixing it with code that takes `a` and `b` one at a time in
the opposite order, though, can still deadlock.
:::

## Granularity: hold locks briefly

Contention, not the lock itself, is what makes locking slow. Rules of thumb:

- **Never do slow work under a lock**: I/O, allocation-heavy work, calls into unknown user code
  (callbacks can try to take your lock, or another one, and deadlock).
- **Copy out, then work**: lock, copy or `std::swap` the data into a local, unlock, then process.
- **Shard**: instead of one lock for a whole hash map, use `N` maps each with its own mutex and pick the
  shard with `hash(key) % N`. Threads touching different shards never contend.

```cpp
std::vector<Event> batch;
{
    std::lock_guard lock(m_);
    batch.swap(pending_);       // O(1) under the lock
}
for (const Event& e : batch) handle(e);   // slow part, no lock held
```

## Initialization exactly once

`std::call_once(flag, f)` runs `f` exactly once even if many threads call it at the same time; the
others wait until it's done. If `f` throws, the flag stays unset and the next caller tries again.

```cpp run
#include <iostream>
#include <mutex>
#include <thread>
#include <vector>

std::once_flag init_flag;
int init_count = 0;

void ensure_init() {
    std::call_once(init_flag, [] { ++init_count; });   // runs once, others wait for it
}

int main() {
    std::vector<std::thread> ts;
    for (int i = 0; i < 4; ++i) ts.emplace_back(ensure_init);
    for (auto& t : ts) t.join();
    std::cout << "initialized " << init_count << " time(s)\n";
}
```

```output
initialized 1 time(s)
```

A function-local `static` gets the same guarantee for free (since C++11, "magic statics"):
`static Logger& instance() { static Logger l; return l; }` is thread-safe.

:::quiz
Which of these is the best fix for a class whose public `save()` locks `m_` and then calls the public
`size()`, which also locks `m_` (deadlocking)?

- [ ] Change `m_` to a `std::recursive_mutex`.
- [ ] Unlock `m_` in `save()` before calling `size()`, then lock it again.
- [x] Move the body of `size()` into a private `size_locked()` that assumes the lock is held, and call that from both.
- [ ] Use `std::try_to_lock` in `size()`.

Splitting "lock" from "do the work" keeps the locking in one place per public operation and makes the
precondition explicit. Unlocking in the middle of `save()` opens a window where another thread can see
or change half-updated state.
:::

:::exercise Concurrent phone book lookups {easy}
Build a phone book that many threads can read at the same time. Store it in a class with a
`std::shared_mutex`: `add` takes an exclusive lock, `find` takes a `std::shared_lock`.

`main` first adds all entries, then answers the queries with **4 reader threads**: query `i` is handled
by thread `i % 4`, which writes its answer into slot `i` of a results vector. Print the results in query
order after joining.

**Input:** `n`, then `n` lines `name number`; then `q`, then `q` names.
**Output:** for each query, the number, or `unknown`.  If a name was added more than once, the last
number wins.

```cpp starter
#include <iostream>
#include <map>
#include <shared_mutex>
#include <string>
#include <thread>
#include <vector>

int main() {
    // read entries, then answer queries with 4 reader threads
}
```

```cpp solution
#include <iostream>
#include <map>
#include <mutex>
#include <shared_mutex>
#include <string>
#include <thread>
#include <vector>

class PhoneBook {
public:
    void add(const std::string& name, const std::string& number) {
        std::unique_lock lock(m_);
        book_[name] = number;
    }
    std::string find(const std::string& name) const {
        std::shared_lock lock(m_);
        auto it = book_.find(name);
        return it == book_.end() ? "unknown" : it->second;
    }
private:
    mutable std::shared_mutex m_;
    std::map<std::string, std::string> book_;
};

int main() {
    PhoneBook pb;
    int n;
    std::cin >> n;
    for (int i = 0; i < n; ++i) {
        std::string name, number;
        std::cin >> name >> number;
        pb.add(name, number);
    }
    int q;
    std::cin >> q;
    std::vector<std::string> queries(q), answers(q);
    for (auto& s : queries) std::cin >> s;

    std::vector<std::thread> readers;
    for (int t = 0; t < 4; ++t) {
        readers.emplace_back([&, t] {
            for (int i = t; i < q; i += 4) answers[i] = pb.find(queries[i]);
        });
    }
    for (auto& r : readers) r.join();
    for (const auto& a : answers) std::cout << a << '\n';
}
```

```hint
Mark the mutex `mutable` so that a `const` member function can lock it.
```

```hint
Thread `t` handles queries `t, t + 4, t + 8, ...`. Each thread writes only its own slots of the
answers vector, so writing the answers needs no lock.
```

```stdin
3
ada 555-1234
linus 555-0000
grace 555-9999
4
grace
bjarne
ada
grace
```

```expected
555-9999
unknown
555-1234
555-9999
```

```stdin
2
x 1
x 2
1
x
```

```expected
2
```

```stdin
0
3
a
b
c
```

```expected hidden
unknown
unknown
unknown
```

```checks
must std::shared_mutex :: Protect the phone book with a std::shared_mutex.
must std::shared_lock :: Readers should take a std::shared_lock.
must std::thread :: Answer the queries on reader threads.
```
:::

:::exercise Deadlock-free transfers {medium}
A bank has `N` accounts, each with its **own** `std::mutex`. `T` threads each run a list of transfers in
order. A transfer `from to amount` moves `amount` from one account to another; balances may go negative
(no overdraft check), so the final balances don't depend on the interleaving.

Two transfers in opposite directions running at the same time must not deadlock, so lock both accounts
with `std::scoped_lock`. Watch out for transfers where `from == to`: they change nothing, and locking
the same mutex twice is undefined behavior.

**Input:** `N T`, then `N` starting balances, then `K`, then `K` lines `t from to amount`, meaning thread
`t` (`0 <= t < T`) performs this transfer. Each thread performs its transfers in input order.
**Output:** the final balances separated by spaces, then a line `total X`.

```cpp starter
#include <iostream>
#include <mutex>
#include <thread>
#include <vector>

int main() {
    int N, T;
    std::cin >> N >> T;
    // read balances and transfers, run T threads
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <mutex>
#include <thread>
#include <vector>

struct Account {
    std::mutex m;
    long long balance = 0;
};

struct Transfer {
    int from, to;
    long long amount;
};

void transfer(Account& from, Account& to, long long amount) {
    if (&from == &to) return;
    std::scoped_lock lock(from.m, to.m);
    from.balance -= amount;
    to.balance += amount;
}

int main() {
    int N, T;
    std::cin >> N >> T;
    std::vector<std::unique_ptr<Account>> accounts;   // mutexes can't move: keep them in place
    for (int i = 0; i < N; ++i) {
        accounts.push_back(std::make_unique<Account>());
        std::cin >> accounts.back()->balance;
    }
    int K;
    std::cin >> K;
    std::vector<std::vector<Transfer>> work(T);
    for (int i = 0; i < K; ++i) {
        int t;
        Transfer tr;
        std::cin >> t >> tr.from >> tr.to >> tr.amount;
        work[t].push_back(tr);
    }

    std::vector<std::thread> threads;
    for (int t = 0; t < T; ++t) {
        threads.emplace_back([&accounts, &work, t] {
            for (const Transfer& tr : work[t]) transfer(*accounts[tr.from], *accounts[tr.to], tr.amount);
        });
    }
    for (auto& th : threads) th.join();

    long long total = 0;
    for (int i = 0; i < N; ++i) {
        if (i) std::cout << ' ';
        std::cout << accounts[i]->balance;
        total += accounts[i]->balance;
    }
    std::cout << "\ntotal " << total << '\n';
}
```

```hint
`std::mutex` is neither copyable nor movable, so a `std::vector<Account>` can't grow. Construct it with
its final size (`std::vector<Account> v(N)`) or store `std::unique_ptr<Account>`.
```

```hint
Group the transfers by thread first (`std::vector<std::vector<Transfer>>`), then start the threads.
```

```stdin
2 2
100 100
4
0 0 1 30
1 1 0 10
0 0 1 5
1 1 0 20
```

```expected
95 105
total 200
```

```stdin
3 3
0 0 0
3
0 0 1 7
1 1 2 7
2 2 0 7
```

```expected
0 0 0
total 0
```

```stdin
3 2
10 20 30
5
0 1 1 1000
1 2 2 5
0 0 2 4
1 2 0 1
0 1 1 3
```

```expected hidden
7 20 33
total 60
```

```checks
must std::scoped_lock :: Lock both accounts with std::scoped_lock.
must std::thread :: Run each thread's transfers on its own std::thread.
```
:::

:::exercise Lock hierarchy checker {hard}
Implement a **hierarchical mutex** like the one in the lesson, but with precise diagnostics instead of
exceptions, and use it to check scripts of lock operations.

There are `M` named mutexes, each with a level. A thread may lock mutex `X` only if `X`'s level is
**strictly lower** than the level of the most recently locked mutex it still holds (holding nothing,
anything goes). Each script runs on **its own `std::thread`**; scripts run one after another (start,
then join, before starting the next), and the "what does this thread hold" state must be per thread
(`thread_local`), since a new thread starts holding nothing.

**Input:** `M`, then `M` lines `name level`. Then the scripts: a line `thread` starts a new script
(numbered from 1), followed by lines `lock X` or `unlock X`.

**Output**, one line per operation, prefixed by the thread number and a colon:

| Operation | Output |
| --- | --- |
| `lock X` allowed | `T: lock X` (and it really locks the mutex) |
| `lock X` not allowed (including locking a mutex you already hold) | `T: refuse X (level a, holding b)` where `b` is the level of the most recently locked mutex held |
| `unlock X`, `X` is the most recently locked | `T: unlock X` |
| `unlock X`, held but not the most recent | `T: out of order X` (nothing changes) |
| `unlock X`, not held by this thread | `T: not held X` |

When a script ends while still holding mutexes, print `T: still holding A B ...` (oldest lock first),
and release them all (most recent first) before the thread exits.

```cpp starter
#include <iostream>
#include <mutex>
#include <string>
#include <thread>

int main() {
}
```

```cpp solution
#include <iostream>
#include <map>
#include <memory>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>
#include <utility>
#include <vector>

class HierarchicalMutex {
public:
    HierarchicalMutex(std::string name, unsigned level) : name_(std::move(name)), level_(level) {}

    // returns "" on success, or a diagnostic
    std::string try_lock_checked() {
        if (!held_.empty() && level_ >= held_.back()->level_)
            return "refuse " + name_ + " (level " + std::to_string(level_) + ", holding " +
                   std::to_string(held_.back()->level_) + ")";
        m_.lock();
        held_.push_back(this);
        return "";
    }
    std::string unlock_checked() {
        if (!held_.empty() && held_.back() == this) {
            held_.pop_back();
            m_.unlock();
            return "";
        }
        for (auto* h : held_)
            if (h == this) return "out of order " + name_;
        return "not held " + name_;
    }
    const std::string& name() const { return name_; }

    static std::vector<HierarchicalMutex*>& held() { return held_; }

private:
    std::mutex m_;
    std::string name_;
    unsigned level_;
    static thread_local std::vector<HierarchicalMutex*> held_;   // this thread's locks, oldest first
};
thread_local std::vector<HierarchicalMutex*> HierarchicalMutex::held_;

void run_script(int id, const std::vector<std::pair<std::string, std::string>>& ops,
                std::map<std::string, std::unique_ptr<HierarchicalMutex>>& mutexes, std::ostringstream& out) {
    for (const auto& [op, name] : ops) {
        HierarchicalMutex& m = *mutexes.at(name);
        std::string msg = op == "lock" ? m.try_lock_checked() : m.unlock_checked();
        out << id << ": " << (msg.empty() ? op + " " + name : msg) << '\n';
    }
    auto& held = HierarchicalMutex::held();
    if (!held.empty()) {
        out << id << ": still holding";
        for (auto* h : held) out << ' ' << h->name();
        out << '\n';
        while (!held.empty()) held.back()->unlock_checked();
    }
}

int main() {
    int M;
    std::cin >> M;
    std::map<std::string, std::unique_ptr<HierarchicalMutex>> mutexes;
    for (int i = 0; i < M; ++i) {
        std::string name;
        unsigned level;
        std::cin >> name >> level;
        mutexes[name] = std::make_unique<HierarchicalMutex>(name, level);
    }
    std::vector<std::vector<std::pair<std::string, std::string>>> scripts;
    std::string word;
    while (std::cin >> word) {
        if (word == "thread") {
            scripts.emplace_back();
        } else {
            std::string name;
            std::cin >> name;
            scripts.back().emplace_back(word, name);
        }
    }
    std::ostringstream out;
    for (std::size_t i = 0; i < scripts.size(); ++i) {
        std::thread t(run_script, static_cast<int>(i) + 1, std::cref(scripts[i]), std::ref(mutexes), std::ref(out));
        t.join();   // one script at a time: deterministic output
    }
    std::cout << out.str();
}
```

```hint
Keep a `static thread_local std::vector<HierarchicalMutex*>` of the mutexes this thread holds, oldest
first. Because a lock is only allowed below the current lowest level, that vector's levels are strictly
decreasing, and `back()` is both "most recent" and "lowest".
```

```hint
Locking a mutex you already hold is just a special case of the rule: its level is not strictly lower
than what you hold. Check the rule **before** calling `m_.lock()`, or the thread deadlocks on itself.
```

```hint
Pass shared objects to `std::thread` with `std::ref`/`std::cref`; it copies its arguments otherwise.
```

```stdin
3
db 100
cache 50
log 10
thread
lock db
lock cache
lock log
unlock log
unlock cache
unlock db
thread
lock log
lock db
unlock log
```

```expected
1: lock db
1: lock cache
1: lock log
1: unlock log
1: unlock cache
1: unlock db
2: lock log
2: refuse db (level 100, holding 10)
2: unlock log
```

```stdin
2
a 20
b 10
thread
lock a
lock a
lock b
unlock a
unlock b
unlock b
thread
unlock a
lock b
```

```expected
1: lock a
1: refuse a (level 20, holding 20)
1: lock b
1: out of order a
1: unlock b
1: not held b
1: still holding a
2: not held a
2: lock b
2: still holding b
```

```stdin
3
x 5
y 5
z 1
thread
lock x
lock y
lock z
unlock x
thread
lock y
lock z
unlock z
lock x
unlock y
lock x
unlock x
```

```expected hidden
1: lock x
1: refuse y (level 5, holding 5)
1: lock z
1: out of order x
1: still holding x z
2: lock y
2: lock z
2: unlock z
2: refuse x (level 5, holding 5)
2: unlock y
2: lock x
2: unlock x
```

```checks
must thread_local :: Track the held mutexes per thread with thread_local.
must std::thread :: Run each script on its own std::thread.
must std::mutex :: Wrap a real std::mutex.
```
:::
