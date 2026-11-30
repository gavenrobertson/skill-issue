---
title: Memory Orders and Litmus Tests
summary: What relaxed, acquire, release, acq_rel and seq_cst each guarantee, shown with the classic litmus tests (message passing, store buffering, IRIW), plus fences, release sequences and a practical rule for choosing an order.
---

## Six orders, three levels

Every atomic operation takes an optional `std::memory_order` argument. They come in three strength levels:

| Order | Applies to | Guarantees |
| --- | --- | --- |
| `memory_order_relaxed` | any operation | atomicity and per-variable modification order. **No** ordering with other variables. |
| `memory_order_release` | stores, RMW | everything before it (in this thread) is visible to whoever acquires this value |
| `memory_order_acquire` | loads, RMW | everything after it sees what the releasing thread did before its release |
| `memory_order_acq_rel` | RMW (`exchange`, `fetch_add`, CAS) | both acquire and release |
| `memory_order_seq_cst` | any operation (the default) | acquire/release **plus** a single total order of all seq_cst operations |
| `memory_order_consume` | loads | a weaker acquire for dependent data; discouraged, compilers treat it as acquire |

The best way to understand them is with **litmus tests**: tiny two- or three-thread programs where you
ask "which final values are possible?". In all of them, `x` and `y` are `std::atomic<int>` starting at 0,
and `r1`, `r2` are thread-local results.

## Litmus 1: message passing (MP)

```cpp
// Thread 1                          // Thread 2
x.store(1, ORDER_A);                 r1 = y.load(ORDER_D);
y.store(1, ORDER_B);                 r2 = x.load(ORDER_C);
// Can we end with r1 == 1 && r2 == 0 ("saw the flag but not the data")?
```

| Orders | `r1 == 1 && r2 == 0` possible? |
| --- | --- |
| all `relaxed` | **yes**: nothing orders `x` relative to `y` |
| store `y` release, load `y` acquire | **no**: the acquire that reads 1 synchronizes with the release |
| all `seq_cst` | **no** |

This is the pattern from the previous lesson. Release/acquire is the minimum that makes it work. On x86
even relaxed happens to work in hardware (x86 doesn't reorder stores with stores or loads with loads),
but the **compiler** may still reorder relaxed operations, and ARM hardware really does. Code that's
"correct on x86" with relaxed is a bug waiting for a new compiler or a phone.

## Litmus 2: store buffering (SB)

```cpp
// Thread 1                          // Thread 2
x.store(1, ORDER);                   y.store(1, ORDER);
r1 = y.load(ORDER);                  r2 = x.load(ORDER);
// Can we end with r1 == 0 && r2 == 0?
```

Intuitively impossible: whichever store "happens first", the other thread's load comes after it. But:

| Orders | `r1 == 0 && r2 == 0` possible? |
| --- | --- |
| `relaxed` | yes |
| release stores, acquire loads | **yes**, even on x86 |
| `seq_cst` | **no** |

Acquire/release only constrains things **after an acquire** and **before a release**. A store followed
by a load of a *different* variable is not ordered by them at all. In hardware, each core's store sits
in its store buffer while its load goes to memory and reads the old 0. Only `seq_cst` forbids this: all
seq_cst operations form one total order consistent with each thread's program order, and in any such
order one of the stores comes before the other thread's load. On x86, a seq_cst store is compiled to
`xchg` (or `mov` + `mfence`), which drains the store buffer; that's the cost of seq_cst.

This experiment runs the SB test many times with release/acquire and with seq_cst and counts how often
both loads saw 0. The first count varies from run to run (and may be 0 if your machine runs the threads
on one core), the second is always 0:

```cpp run
#include <atomic>
#include <iostream>
#include <thread>

std::atomic<int> x, y;
std::atomic<int> round_no{0}, finished{0};
int r1, r2;

template <std::memory_order Store, std::memory_order Load>
int store_buffering(int rounds) {
    int both_zero = 0;
    round_no = 0;
    finished = 0;
    std::thread t1([&] {
        for (int i = 1; i <= rounds; ++i) {
            while (round_no.load() != i) std::this_thread::yield();   // wait for the start signal
            x.store(1, Store);
            r1 = y.load(Load);
            finished.fetch_add(1);
        }
    });
    std::thread t2([&] {
        for (int i = 1; i <= rounds; ++i) {
            while (round_no.load() != i) std::this_thread::yield();
            y.store(1, Store);
            r2 = x.load(Load);
            finished.fetch_add(1);
        }
    });
    for (int i = 1; i <= rounds; ++i) {
        x = 0;
        y = 0;
        round_no.store(i);                                    // go!
        while (finished.load() != 2 * i) std::this_thread::yield();
        if (r1 == 0 && r2 == 0) ++both_zero;
    }
    t1.join();
    t2.join();
    return both_zero;
}

int main() {
    const int rounds = 20000;
    std::cout << "release/acquire: both zero "
              << store_buffering<std::memory_order_release, std::memory_order_acquire>(rounds) << " times\n";
    std::cout << "seq_cst:         both zero "
              << store_buffering<std::memory_order_seq_cst, std::memory_order_seq_cst>(rounds) << " times\n";
}
```

`r1` and `r2` are plain `int`s, but there's no data race: each is written before the thread's seq_cst
`finished.fetch_add` and read by `main` after its seq_cst load observes that increment.

> **Note:** SB is the litmus test behind **Dekker's** and **Peterson's** mutual exclusion algorithms
> ("set my flag, then check yours"). They are only correct with seq_cst; with acquire/release both threads
> can enter the critical section. You'll implement Peterson's lock in an exercise below.

:::quiz
In the store-buffering test with `memory_order_release` stores and `memory_order_acquire` loads, which
outcomes `(r1, r2)` are possible?

- [x] `(0, 1)`
- [x] `(1, 0)`
- [x] `(1, 1)`
- [x] `(0, 0)`

All four. `(0, 0)` needs each load to run before the other thread's store becomes visible, which
acquire/release allows (a store is not ordered before a later load of a different variable). Only
`seq_cst` everywhere rules out `(0, 0)`.
:::

## Litmus 3: independent reads of independent writes (IRIW)

```cpp
// T1: x.store(1);   T2: y.store(1);
// T3: a = x.load(); b = y.load();     // sees x first?
// T4: c = y.load(); d = x.load();     // sees y first?
// Can we get a == 1, b == 0, c == 1, d == 0?
```

That outcome means T3 saw "x was written before y" and T4 saw "y was written before x": the two readers
**disagree** on the order of two independent writes. With acquire loads, this is allowed (and real on
POWER). With seq_cst, it's forbidden: there's one global order everyone agrees on.

## Relaxed: when it's enough

Relaxed operations are perfect when the atomic variable doesn't **guard** any other data:

- statistics and event counters that are read after `join()` (the join synchronizes),
- a unique ID generator (`next_id.fetch_add(1, relaxed)`: every caller still gets a distinct value,
  because read-modify-write operations always read the latest value in the modification order),
- the "increment" half of reference counting (decrement needs more, see below).

```cpp run
#include <atomic>
#include <iostream>
#include <set>
#include <thread>
#include <vector>

int main() {
    std::atomic<int> next_id{0};
    std::vector<std::vector<int>> ids(4);
    std::vector<std::thread> ts;
    for (int t = 0; t < 4; ++t)
        ts.emplace_back([&, t] {
            for (int i = 0; i < 1000; ++i) ids[t].push_back(next_id.fetch_add(1, std::memory_order_relaxed));
        });
    for (auto& th : ts) th.join();

    std::set<int> all;
    for (const auto& v : ids) all.insert(v.begin(), v.end());
    std::cout << "distinct ids: " << all.size() << ", smallest " << *all.begin() << ", largest "
              << *all.rbegin() << '\n';
}
```

```output
distinct ids: 4000, smallest 0, largest 3999
```

### Release sequences and reference counting

A release store **heads a release sequence**: later read-modify-write operations on the same atomic (by
any thread, with any order) continue it. An acquire that reads a value written anywhere in the sequence
still synchronizes with the release. That's what makes the standard reference-count decrement work:

```cpp
void release_ref(Obj* p) {
    if (p->refs.fetch_sub(1, std::memory_order_acq_rel) == 1)   // release: my uses are done
        delete p;                                               // acquire: everyone else's uses are done
}
```

Every thread's decrement *releases* its previous uses of the object; the thread that brings the count to
zero *acquires* all of them before deleting. Increments can be relaxed: you can only increment a count
you already hold.

## Fences

`std::atomic_thread_fence(order)` adds ordering without being attached to a particular variable:

- a **release fence** followed by a relaxed store acts like a release store (for whoever acquires that
  store),
- a relaxed load followed by an **acquire fence** acts like an acquire load,
- `atomic_thread_fence(seq_cst)` is a full barrier (on x86, `mfence`).

```cpp
// producer                                   // consumer
data = 42;                                    while (!flag.load(std::memory_order_relaxed)) { }
std::atomic_thread_fence(std::memory_order_release);
flag.store(true, std::memory_order_relaxed);  std::atomic_thread_fence(std::memory_order_acquire);
                                              use(data);   // sees 42
```

Fences are useful when one acquire should cover many relaxed loads (check several flags, then fence
once), but they're harder to reason about. Prefer ordering on the operations themselves.

## Choosing an order

1. Start with the default **seq_cst**. It's correct for every pattern above.
2. Relax only where it matters (measured!), and write down **which** synchronizes-with edge each
   acquire/release pair creates. If you can't name the edge, keep seq_cst.
3. Use relaxed only for variables that guard nothing.

On x86, acquire loads and release stores are plain `mov`s, the same as relaxed; only seq_cst stores and
read-modify-writes cost extra. On ARM, acquire/release are cheaper than seq_cst, and relaxed is cheaper
still.

:::quiz
A counter `hits` is incremented with `hits.fetch_add(1, std::memory_order_relaxed)` by 4 threads, 1000
times each. `main` joins the threads, then prints `hits.load(std::memory_order_relaxed)`. What is printed?

- [x] Always 4000.
- [ ] Usually 4000, but sometimes less, because relaxed operations can be lost.
- [ ] Anything up to 4000: relaxed loads may see stale values.
- [ ] It's undefined behavior.

Relaxed read-modify-writes are still atomic: none are lost. And `join()` synchronizes with the end of
each thread, so the final load (in `main`, after the joins) sees every increment.
:::

:::exercise Mailbox with sequence numbers {easy}
Pass messages from a producer thread to a consumer thread **one at a time** through a single plain
`long long` slot, using two atomics and only release/acquire ordering:

- the producer, for message `i` (1-based): waits until `ack == i - 1` (acquire), writes the slot, then
  stores `seq = i` (release);
- the consumer, for message `i`: waits until `seq == i` (acquire), reads the slot, records
  `value * 2`, then stores `ack = i` (release).

Spin with `std::this_thread::yield()` inside the wait loops so the program also runs well on a single
core.

**Input:** `n` (`n >= 0`), then `n` integers.
**Output:** the consumer's recorded values on one line (empty line if `n == 0`).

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
    std::size_t n;
    std::cin >> n;
    std::vector<long long> in(n);
    for (auto& x : in) std::cin >> x;

    long long slot = 0;                 // plain data, handed over by seq/ack
    std::atomic<std::size_t> seq{0}, ack{0};
    std::vector<long long> received;

    std::thread producer([&] {
        for (std::size_t i = 1; i <= n; ++i) {
            while (ack.load(std::memory_order_acquire) != i - 1) std::this_thread::yield();
            slot = in[i - 1];
            seq.store(i, std::memory_order_release);
        }
    });
    std::thread consumer([&] {
        for (std::size_t i = 1; i <= n; ++i) {
            while (seq.load(std::memory_order_acquire) != i) std::this_thread::yield();
            received.push_back(slot * 2);
            ack.store(i, std::memory_order_release);
        }
    });
    producer.join();
    consumer.join();
    for (std::size_t i = 0; i < received.size(); ++i) std::cout << (i ? " " : "") << received[i];
    std::cout << '\n';
}
```

```hint
Two edges per message: the producer's `seq.store(i, release)` synchronizes with the consumer's acquire
load that reads `i` (so the consumer sees the slot), and the consumer's `ack.store(i, release)`
synchronizes with the producer's acquire load (so the producer's next write doesn't race with the
consumer's read).
```

```stdin
4
1 2 3 4
```

```expected
2 4 6 8
```

```stdin
1
-21
```

```expected
-42
```

```stdin
0
```

```expected hidden

```

```stdin
6
1000000000000 0 -1 7 7 3
```

```expected hidden
2000000000000 0 -2 14 14 6
```

```checks
must memory_order_release :: Publish each message with a release store.
must memory_order_acquire :: Wait with acquire loads.
mustnot memory_order_seq_cst :: Release/acquire is enough here.
mustnot std::mutex :: Use only the two atomics.
```
:::

:::exercise Double-checked lazy initialization {medium}
An expensive lookup table should be built **once**, on first use, by whichever thread needs it first,
and the fast path (table already built) should cost a single acquire load, without locking.

Implement `get_table()` with the **double-checked locking** pattern on a
`std::atomic<const Table*>`: acquire-load the pointer; if it's null, lock a mutex, load it again (another
thread may have built it while you waited), and if it's still null build the table and publish it with a
release store. Count how many times the table is constructed.

The table holds `t[i] = (i * i) % 1000` for `i` in `[0, 100000)`. `T` threads each answer their share of
the queries (query `q` goes to thread `q % T`), writing answers into slots.

**Input:** `T` (`1 <= T <= 8`), `q`, then `q` indices in `[0, 100000)`.
**Output:** the answers, one per line, then `constructed C`.

```cpp starter
#include <atomic>
#include <iostream>
#include <mutex>
#include <thread>
#include <vector>

struct Table {
    std::vector<int> t;
};

int main() {
}
```

```cpp solution
#include <atomic>
#include <cstddef>
#include <iostream>
#include <mutex>
#include <thread>
#include <vector>

struct Table {
    std::vector<int> t;
};

std::atomic<const Table*> table_ptr{nullptr};
std::mutex table_m;
int constructed = 0;   // only touched under table_m

const Table& get_table() {
    const Table* p = table_ptr.load(std::memory_order_acquire);   // fast path
    if (!p) {
        std::lock_guard lock(table_m);
        p = table_ptr.load(std::memory_order_relaxed);   // the mutex already orders this
        if (!p) {
            auto* fresh = new Table;
            fresh->t.resize(100000);
            for (std::size_t i = 0; i < fresh->t.size(); ++i) fresh->t[i] = static_cast<int>(i * i % 1000);
            ++constructed;
            table_ptr.store(fresh, std::memory_order_release);   // publish the finished table
            p = fresh;
        }
    }
    return *p;
}

int main() {
    std::size_t T, q;
    std::cin >> T >> q;
    std::vector<std::size_t> queries(q);
    for (auto& x : queries) std::cin >> x;
    std::vector<int> answers(q);

    std::vector<std::thread> threads;
    for (std::size_t t = 0; t < T; ++t)
        threads.emplace_back([&, t] {
            for (std::size_t i = t; i < q; i += T) answers[i] = get_table().t[queries[i]];
        });
    for (auto& th : threads) th.join();

    for (int a : answers) std::cout << a << '\n';
    std::cout << "constructed " << constructed << '\n';
    delete table_ptr.load();
}
```

```hint
The second load can be relaxed because the mutex already orders it after any previous builder's store
(that builder released the mutex after storing). The first load must be acquire: it is the only thing
ordering the fast path's reads of the table after the builder's writes.
```

```hint
Publish the pointer only **after** the table is completely filled. Storing the pointer first and
filling the table afterwards lets another thread's fast path read a half-built table.
```

```stdin
4
5
0 1 99999 31623 500
```

```expected
0
1
1
129
0
constructed 1
```

```stdin
1
1
12345
```

```expected
25
constructed 1
```

```stdin
8
3
2 3 4
```

```expected hidden
4
9
16
constructed 1
```

```checks
must std::atomic :: Hold the table pointer in a std::atomic.
must memory_order_acquire :: The fast path needs an acquire load.
must memory_order_release :: Publish the table with a release store.
must std::mutex :: Builders serialize on a mutex.
```
:::

:::exercise Peterson's lock {medium}
Peterson's algorithm gives mutual exclusion between **two** threads using only loads and stores:

```cpp
// thread `me` (0 or 1), other = 1 - me
flag[me] = true;            // I want to enter
turn = other;               // but you go first if you also want to
while (flag[other] && turn == other) { /* wait */ }
// critical section
flag[me] = false;           // unlock
```

Implement it as a `PetersonLock` class with `lock(int me)` and `unlock(int me)` on `std::atomic<bool>`
flags and a `std::atomic<int>` turn, using the default **seq_cst** ordering (this is a store-buffering
pattern: "write my flag, then read yours", which acquire/release does not make safe). Yield in the wait
loop.

Two threads each add the numbers `1..N` to a shared **plain** `long long` total, `N` times one at a time,
each addition inside the lock.

**Input:** `N` (`0 <= N <= 20000`).
**Output:** `total X` (which must be `N * (N + 1)`).

```cpp starter
#include <atomic>
#include <iostream>
#include <thread>

class PetersonLock {
public:
    void lock(int) {}
    void unlock(int) {}
};

int main() {
}
```

```cpp solution
#include <atomic>
#include <iostream>
#include <thread>

class PetersonLock {
public:
    void lock(int me) {
        const int other = 1 - me;
        flag_[me].store(true);   // seq_cst: must not be reordered with the loads below
        turn_.store(other);
        while (flag_[other].load() && turn_.load() == other) std::this_thread::yield();
    }
    void unlock(int me) { flag_[me].store(false); }
private:
    std::atomic<bool> flag_[2] = {false, false};
    std::atomic<int> turn_{0};
};

int main() {
    long long N;
    std::cin >> N;
    PetersonLock lock;
    long long total = 0;   // protected by the Peterson lock
    auto work = [&](int me) {
        for (long long i = 1; i <= N; ++i) {
            lock.lock(me);
            total += i;
            lock.unlock(me);
        }
    };
    std::thread a(work, 0), b(work, 1);
    a.join();
    b.join();
    std::cout << "total " << total << '\n';
}
```

```hint
Leave out the memory order arguments (seq_cst). With release stores and acquire loads, both threads can
read the other's flag as `false` (the store-buffering outcome) and enter together.
```

```hint
Why is `total` safe without being atomic? The `flag_[me].store(false)` in `unlock` is a (seq_cst, so also
release) store; the other thread's next successful `lock` reads that `false` with a (seq_cst, so acquire)
load, which synchronizes with it.
```

```stdin
10
```

```expected
total 110
```

```stdin
0
```

```expected
total 0
```

```stdin
20000
```

```expected hidden
total 400020000
```

```checks
must std::atomic :: Build the lock from std::atomic flags and turn.
mustnot memory_order_(relaxed|acquire|release) :: Peterson's algorithm needs the default seq_cst ordering.
mustnot std::mutex :: Implement the lock yourself.
```
:::
