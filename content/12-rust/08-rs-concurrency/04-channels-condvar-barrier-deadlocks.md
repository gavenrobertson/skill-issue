---
title: Channels, Condvar, Barrier and Deadlocks
summary: mpsc channels next to a hand-rolled C++ blocking queue, bounded channels and backpressure, Condvar next to std::condition_variable, Barrier next to std::barrier, and why deadlocks are still possible in Rust and how lock ordering prevents them.
---

## Message passing

"Do not communicate by sharing memory; share memory by communicating." Instead of several threads locking
the same data, each piece of data is **owned** by one thread at a time and **sent** to the next. The C++
standard library has no channel type, so every C++ codebase has its own blocking queue. Rust ships one:
`std::sync::mpsc` (multi-producer, single-consumer).

:::compare Producer and consumer
```cpp run
#include <condition_variable>
#include <deque>
#include <iostream>
#include <mutex>
#include <optional>
#include <thread>

template <class T>
class Channel {
    std::mutex m;
    std::condition_variable cv;
    std::deque<T> q;
    bool closed = false;
public:
    void send(T v) {
        { std::lock_guard g(m); q.push_back(std::move(v)); }
        cv.notify_one();
    }
    void close() {
        { std::lock_guard g(m); closed = true; }
        cv.notify_all();
    }
    std::optional<T> recv() {
        std::unique_lock g(m);
        cv.wait(g, [&] { return !q.empty() || closed; });
        if (q.empty()) return std::nullopt;
        T v = std::move(q.front());
        q.pop_front();
        return v;
    }
};

int main() {
    Channel<int> ch;
    std::jthread producer([&ch] {
        for (int i = 1; i <= 5; ++i) ch.send(i * i);
        ch.close(); // forget this and the consumer waits forever
    });
    int sum = 0;
    while (auto v = ch.recv()) sum += *v;
    std::cout << "sum of squares: " << sum << '\n';
}
```

```output
sum of squares: 55
```

```rust run
use std::sync::mpsc;
use std::thread;

fn main() {
    let (tx, rx) = mpsc::channel();
    let producer = thread::spawn(move || {
        for i in 1..=5 {
            tx.send(i * i).unwrap();
        }
        // tx is dropped here: the channel closes itself
    });
    let sum: i32 = rx.iter().sum(); // ends when every Sender is gone
    println!("sum of squares: {sum}");
    producer.join().unwrap();
}
```

```output
sum of squares: 55
```
:::

The 30-line C++ queue is a fine piece of code, but you have to write it, test it, and remember `close()`.
In Rust:

- `mpsc::channel()` returns a `(Sender<T>, Receiver<T>)` pair. `send` moves the value into the channel, so
  the sending thread can no longer touch it: ownership transfer is checked, not conventional.
- The channel closes **automatically** when the last `Sender` is dropped (RAII again). `recv()` then
  returns `Err(RecvError)`, and iterating `rx` (or `for v in rx`) simply ends.
- `send` fails with `Err(SendError(value))` if the `Receiver` is gone, handing the value back.
- `T` must be `Send`; you cannot accidentally ship an `Rc` to another thread.

### Several producers

`Sender` is `Clone`. Each producer gets its own clone; the channel stays open until **all** of them are
dropped, including the original:

```rust run
use std::sync::mpsc;
use std::thread;

fn main() {
    let (tx, rx) = mpsc::channel::<(usize, u64)>();
    for id in 0..3 {
        let tx = tx.clone();
        thread::spawn(move || {
            let sum = (1..=10u64).map(|x| x * (id as u64 + 1)).sum();
            tx.send((id, sum)).unwrap();
        });
    }
    drop(tx); // otherwise the loop below never ends: main still holds a Sender
    let mut results: Vec<(usize, u64)> = rx.iter().collect();
    results.sort(); // arrival order depends on scheduling; sort before printing
    for (id, sum) in results {
        println!("producer {id}: {sum}");
    }
}
```

```output
producer 0: 55
producer 1: 110
producer 2: 165
```

> **Pitfall:** Forgetting `drop(tx)` is the Rust version of forgetting `close()`: the receiving loop waits
> forever for a sender that will never send. The program hangs rather than misbehaving, which at least makes
> the bug obvious.

Messages from **one** sender arrive in the order sent; messages from different senders interleave in
whatever order the threads run. Tag messages with an id or index and sort, as above, whenever the output
must be deterministic.

### Bounded channels and backpressure

`mpsc::channel()` is unbounded: a fast producer can fill memory. `mpsc::sync_channel(n)` holds at most
`n` messages; `send` blocks while it is full, which slows the producer to the consumer's pace. With
`sync_channel(0)`, every `send` waits until a `recv` takes the value (a "rendezvous").

```rust run
use std::sync::mpsc;
use std::thread;

fn main() {
    let (tx, rx) = mpsc::sync_channel::<String>(2);
    let producer = thread::spawn(move || {
        for word in ["alpha", "beta", "gamma", "delta"] {
            tx.send(word.to_uppercase()).unwrap(); // blocks while 2 are queued
        }
    });
    for w in rx {
        println!("{w}");
    }
    producer.join().unwrap();
}
```

```output
ALPHA
BETA
GAMMA
DELTA
```

Other receiving methods: `try_recv()` (never blocks) and `recv_timeout(d)`. For several **consumers**, wrap
the receiver in `Arc<Mutex<Receiver<T>>>` (the exercises do this), or use a multi-consumer channel crate
such as `crossbeam-channel` in real projects.

## Condvar

When a thread must wait for a **condition on shared state**, not for a message, use `Condvar`, the
counterpart of `std::condition_variable`. It always works together with a `Mutex`.

:::compare Waiting for a condition
```cpp run
#include <condition_variable>
#include <iostream>
#include <mutex>
#include <thread>
#include <vector>

int main() {
    std::mutex m;
    std::condition_variable cv;
    int done = 0;
    std::vector<std::jthread> workers;
    for (int i = 0; i < 4; ++i)
        workers.emplace_back([&] {
            { std::lock_guard g(m); ++done; }
            cv.notify_one();
        });
    std::unique_lock g(m);
    cv.wait(g, [&] { return done == 4; }); // loops on spurious wakeups
    std::cout << "all " << done << " workers finished\n";
}
```

```output
all 4 workers finished
```

```rust run
use std::sync::{Condvar, Mutex};
use std::thread;

fn main() {
    let state = (Mutex::new(0), Condvar::new());
    thread::scope(|s| {
        for _ in 0..4 {
            s.spawn(|| {
                *state.0.lock().unwrap() += 1;
                state.1.notify_one();
            });
        }
        let (m, cv) = &state;
        let done = cv.wait_while(m.lock().unwrap(), |d| *d < 4).unwrap();
        println!("all {} workers finished", *done);
    });
}
```

```output
all 4 workers finished
```
:::

The API differs in one revealing way: C++'s `cv.wait(lock, pred)` takes the lock by reference and the
predicate reads the shared variable through a capture. Rust's `cv.wait_while(guard, pred)` takes the
**guard by value** and gives it back, and the predicate receives `&mut T`: the protected data is only
reachable through the guard. Both loop on spurious wakeups. `wait` (without a predicate) and
`wait_timeout` exist as well; a plain `wait` must be called in a loop that rechecks the condition, exactly
as in C++.

## Barrier

A barrier makes `N` threads wait for each other before any continues, which is how phased algorithms keep
in step. C++20 added `std::barrier`; Rust has `std::sync::Barrier`.

:::compare Phases in lockstep
```cpp run
#include <barrier>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    const int n = 3;
    std::vector<int> phase1(n), phase2(n);
    std::barrier sync(n);
    {
        std::vector<std::jthread> ts;
        for (int i = 0; i < n; ++i)
            ts.emplace_back([&, i] {
                phase1[i] = (i + 1) * 10;
                sync.arrive_and_wait(); // nobody reads phase1 before all have written
                int total = 0;
                for (int x : phase1) total += x;
                phase2[i] = total + i;
            });
    }
    for (int x : phase2) std::cout << x << ' ';
    std::cout << '\n';
}
```

```output
60 61 62 
```

```rust run
use std::sync::{Barrier, Mutex};
use std::thread;

fn main() {
    let n = 3;
    let phase1: Vec<Mutex<i32>> = (0..n).map(|_| Mutex::new(0)).collect();
    let sync = Barrier::new(n);
    let phase2: Vec<i32> = thread::scope(|s| {
        let hs: Vec<_> = (0..n)
            .map(|i| {
                let (phase1, sync) = (&phase1, &sync);
                s.spawn(move || {
                    *phase1[i].lock().unwrap() = (i as i32 + 1) * 10;
                    sync.wait(); // nobody reads phase1 before all have written
                    let total: i32 = phase1.iter().map(|m| *m.lock().unwrap()).sum();
                    total + i as i32
                })
            })
            .collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });
    println!("{phase2:?}");
}
```

```output
[60, 61, 62]
```
:::

The C++ version writes `phase1[i]` and reads all of `phase1` from different threads with no lock: it is
correct only because the barrier orders the accesses, and the compiler takes your word for it. Rust can't
see that a barrier separates the phases, so each slot gets a (never contended) `Mutex`; an
`AtomicI32` per slot would also work. `Barrier::wait` returns a `BarrierWaitResult` whose `is_leader()`
is true for exactly one thread per phase, handy for "one thread does the bookkeeping".

## Deadlocks are still possible

Rust's guarantees are about **memory safety and data races**. A deadlock is neither, and the compiler does
not prevent it. The classic: two threads take the same two locks in opposite orders.

```rust
// DEADLOCKS (sometimes): do not run
use std::sync::Mutex;
use std::thread;

fn main() {
    let a = Mutex::new(100);
    let b = Mutex::new(100);
    thread::scope(|s| {
        s.spawn(|| for _ in 0..10000 {
            let mut x = a.lock().unwrap(); // a, then b
            let mut y = b.lock().unwrap();
            *x -= 1; *y += 1;
        });
        s.spawn(|| for _ in 0..10000 {
            let mut y = b.lock().unwrap(); // b, then a
            let mut x = a.lock().unwrap();
            *y -= 1; *x += 1;
        });
    });
}
```

Thread 1 holds `a` and waits for `b`; thread 2 holds `b` and waits for `a`. Both wait forever. The same code
in C++ deadlocks the same way.

The fix is the same in both languages: **always acquire locks in one global order**. For locks identified by
index, lock the lower index first:

:::compare Transfers without deadlock
```cpp run
#include <iostream>
#include <mutex>
#include <thread>
#include <vector>

struct Account { std::mutex m; long balance = 100; };

void transfer(std::vector<Account>& acc, std::size_t from, std::size_t to, long amt) {
    if (from == to) return; // locking the same mutex twice is UB
    // C++17: std::scoped_lock locks several mutexes with a deadlock-avoidance algorithm
    std::scoped_lock lock(acc[from].m, acc[to].m);
    acc[from].balance -= amt;
    acc[to].balance += amt;
}

int main() {
    std::vector<Account> acc(2);
    {
        std::jthread t1([&] { for (int i = 0; i < 10000; ++i) transfer(acc, 0, 1, 1); });
        std::jthread t2([&] { for (int i = 0; i < 10000; ++i) transfer(acc, 1, 0, 1); });
    }
    std::cout << acc[0].balance << ' ' << acc[1].balance << '\n';
}
```

```output
100 100
```

```rust run
use std::sync::Mutex;
use std::thread;

fn transfer(acc: &[Mutex<i64>], from: usize, to: usize, amt: i64) {
    if from == to {
        return; // locking the same Mutex twice would deadlock or panic
    }
    // lock in index order, whichever direction the money flows
    let (lo, hi) = if from < to { (from, to) } else { (to, from) };
    let mut g_lo = acc[lo].lock().unwrap();
    let mut g_hi = acc[hi].lock().unwrap();
    let (src, dst) = if from < to { (&mut g_lo, &mut g_hi) } else { (&mut g_hi, &mut g_lo) };
    **src -= amt;
    **dst += amt;
}

fn main() {
    let acc = [Mutex::new(100), Mutex::new(100)];
    thread::scope(|s| {
        s.spawn(|| for _ in 0..10000 { transfer(&acc, 0, 1, 1) });
        s.spawn(|| for _ in 0..10000 { transfer(&acc, 1, 0, 1) });
    });
    println!("{} {}", *acc[0].lock().unwrap(), *acc[1].lock().unwrap());
}
```

```output
100 100
```
:::

C++ has `std::scoped_lock` (and `std::lock`), which acquires several mutexes at once with a back-off
algorithm. Rust's standard library has no multi-lock function, so you impose the order yourself, which is
also the approach that scales to locks taken in different functions.

Other ways to deadlock in Rust, all of which compile:

- **Locking the same `Mutex` twice in one thread** (`std::sync::Mutex` is not recursive). The documentation
  says this "might panic or deadlock"; in C++ it is undefined behavior.
- **Holding a guard longer than you think**, e.g. a guard bound with `let` at the top of a function that
  later calls something that locks the same mutex.
- **A channel cycle**: two threads each blocked in `recv` waiting for the other, or a `sync_channel` that
  is full while the consumer waits for the producer.
- **Joining a thread that waits for you.**

:::quiz
What happens when this runs?

```rust
let (tx, rx) = std::sync::mpsc::channel();
for i in 0..3 {
    let tx = tx.clone();
    std::thread::spawn(move || tx.send(i).unwrap());
}
let total: i32 = rx.iter().sum();
println!("{total}");
```

- [ ] It prints `3`
- [ ] It prints a value that depends on scheduling
- [x] It never finishes
- [ ] It does not compile, because `tx` is moved in the loop

The original `tx` is still alive in `main`, so the channel never closes and `rx.iter()` waits forever after
the third message. Add `drop(tx);` before the loop.
:::

:::quiz
Which of these can still happen in safe Rust?

- [x] A deadlock between two threads that lock two mutexes in opposite orders
- [ ] A data race on a `Vec` shared between two threads
- [x] A thread blocking forever on `recv()` because a `Sender` was never dropped
- [ ] Reading a value protected by a `Mutex` without locking it

Safe Rust rules out data races and unsynchronized access to locked data. Deadlocks and other liveness bugs
are logic errors the type system does not see.
:::

:::exercise Parsing pipeline {easy}
Build a two-stage pipeline with a channel. A **reader** thread parses each input line as an `i64` and sends
it through an `mpsc` channel; lines that are not valid integers are skipped. The **main** thread receives the
numbers and prints a running total.

**Input:** any lines.
**Output:** `+N = TOTAL` for each received number, in input order, then `count: C`.

```rust starter
use std::io::BufRead;
use std::sync::mpsc;

fn main() {
    let lines: Vec<String> = std::io::stdin().lock().lines().map(|l| l.unwrap()).collect();
    let (tx, rx) = mpsc::channel::<i64>();
    // spawn the reader thread, which owns `lines` and `tx`
    drop((tx, lines));
    for _ in rx {}
    println!("count: 0");
}
```

```rust solution
use std::io::BufRead;
use std::sync::mpsc;
use std::thread;

fn main() {
    let lines: Vec<String> = std::io::stdin().lock().lines().map(|l| l.unwrap()).collect();
    let (tx, rx) = mpsc::channel::<i64>();
    let reader = thread::spawn(move || {
        for line in lines {
            if let Ok(n) = line.trim().parse::<i64>() {
                tx.send(n).unwrap();
            }
        }
    });
    let (mut total, mut count) = (0, 0);
    for n in rx {
        total += n;
        count += 1;
        println!("{n:+} = {total}");
    }
    reader.join().unwrap();
    println!("count: {count}");
}
```

```hint
`format!("{n:+}")` prints the sign of a number, including `+` for positive values and zero.
```

```stdin
10
abc
-3
 7
```

```expected
+10 = 10
-3 = 7
+7 = 14
count: 3
```

```stdin
nothing here
```

```expected
count: 0
```

```checks
must mpsc :: Connect the stages with an mpsc channel.
must thread::spawn :: Run the reader on its own thread.
```
:::

:::exercise Port a worker pool {medium}
Port this C++ worker pool to Rust. Jobs go into a shared queue; `W` workers take jobs until the queue is
empty and post `(index, result)` pairs back; `main` prints the results in job order.

```cpp
#include <iostream>
#include <mutex>
#include <queue>
#include <string>
#include <thread>
#include <utility>
#include <vector>

int main() {
    int w;
    std::cin >> w;
    std::queue<std::pair<int, std::string>> jobs;
    int n = 0;
    for (std::string s; std::cin >> s;) jobs.push({n++, s});
    std::mutex jm, rm;
    std::vector<std::pair<int, std::string>> results;
    {
        std::vector<std::jthread> pool;
        for (int i = 0; i < w; ++i)
            pool.emplace_back([&] {
                for (;;) {
                    std::pair<int, std::string> job;
                    {
                        std::lock_guard g(jm);
                        if (jobs.empty()) return;
                        job = jobs.front();
                        jobs.pop();
                    }
                    std::string r(job.second.rbegin(), job.second.rend());
                    std::lock_guard g(rm);
                    results.push_back({job.first, r});
                }
            });
    }
    std::vector<std::string> ordered(n);
    for (auto& [i, r] : results) ordered[i] = r;
    for (int i = 0; i < n; ++i) std::cout << i << ' ' << ordered[i] << '\n';
}
```

**Input:** `W` (at least 1), then whitespace-separated ASCII words.
**Output:** exactly what the C++ program prints (each word reversed, numbered in input order).

In Rust, use two channels: a job channel whose `Receiver` the workers share through
`Arc<Mutex<Receiver<...>>>`, and a result channel each worker gets a `Sender` clone of.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut it = input.split_whitespace();
    let _w: usize = it.next().unwrap().parse().unwrap();
    for (i, word) in it.enumerate() {
        println!("{i} {word}");
    }
}
```

```rust solution
use std::io::Read;
use std::sync::{mpsc, Arc, Mutex};
use std::thread;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut it = input.split_whitespace();
    let w: usize = it.next().unwrap().parse().unwrap();
    let words: Vec<String> = it.map(String::from).collect();
    let n = words.len();

    let (job_tx, job_rx) = mpsc::channel::<(usize, String)>();
    let job_rx = Arc::new(Mutex::new(job_rx));
    let (res_tx, res_rx) = mpsc::channel::<(usize, String)>();
    let mut pool = Vec::new();
    for _ in 0..w {
        let job_rx = Arc::clone(&job_rx);
        let res_tx = res_tx.clone();
        pool.push(thread::spawn(move || loop {
            let job = job_rx.lock().unwrap().recv(); // guard dropped at the semicolon
            match job {
                Ok((i, s)) => res_tx.send((i, s.chars().rev().collect())).unwrap(),
                Err(_) => break,
            }
        }));
    }
    drop(res_tx);
    for (i, s) in words.into_iter().enumerate() {
        job_tx.send((i, s)).unwrap();
    }
    drop(job_tx);
    let mut ordered = vec![String::new(); n];
    for (i, r) in res_rx {
        ordered[i] = r;
    }
    for t in pool {
        t.join().unwrap();
    }
    for (i, r) in ordered.iter().enumerate() {
        println!("{i} {r}");
    }
}
```

```hint
Write `let job = rx.lock().unwrap().recv();` as its own statement, so the lock is released before the job is
processed. Inside `while let Ok(job) = rx.lock().unwrap().recv() { ... }` the guard would live for the whole
loop body and the workers would run one at a time.
```

```hint
Drop your own copies of both senders (`job_tx` after sending all jobs, `res_tx` before collecting results),
or the loops waiting on the channels never end.
```

```stdin
2
hello world rust
```

```expected
0 olleh
1 dlrow
2 tsur
```

```stdin
3
```

```expected
```

```stdin
1
ab c racecar xy
```

```expected hidden
0 ba
1 c
2 racecar
3 yx
```

```checks
must mpsc :: Use mpsc channels for jobs and results.
must Arc<Mutex<.*Receiver|Arc::new\(Mutex::new\( :: Share the job receiver as Arc<Mutex<Receiver<...>>>.
```
:::

:::exercise Deadlock-free transfers {hard}
Accounts `0..A` each hold a balance. `T` teller threads run transfers concurrently; each transfer locks the
two accounts involved. Make it deadlock-free with **lock ordering**, and handle the edge case of a transfer
from an account to itself (which must not deadlock or panic: it changes nothing).

**Input:**

- line 1: `A T`
- line 2: `A` starting balances
- then any number of lines `FROM TO AMOUNT`; transfer `k` (0-based, in input order) is performed by teller
  `k % T`, and each teller performs its transfers in input order.

Balances may go negative (so the final state does not depend on the interleaving).

**Output:** each final balance as `account I: B`, then `total: S`, then `transfers: N` where `N` counts
transfers with `FROM != TO`.

Use one `Mutex<i64>` per account (no global lock) and real threads.

```rust starter
use std::io::Read;
use std::sync::Mutex;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let a = v[0] as usize;
    let acc: Vec<Mutex<i64>> = v[2..2 + a].iter().map(|&b| Mutex::new(b)).collect();
    for (i, m) in acc.iter().enumerate() {
        println!("account {i}: {}", *m.lock().unwrap());
    }
}
```

```rust solution
use std::io::Read;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

fn transfer(acc: &[Mutex<i64>], from: usize, to: usize, amt: i64) -> bool {
    if from == to {
        return false;
    }
    let (lo, hi) = (from.min(to), from.max(to));
    let mut g_lo = acc[lo].lock().unwrap();
    let mut g_hi = acc[hi].lock().unwrap();
    if from < to {
        *g_lo -= amt;
        *g_hi += amt;
    } else {
        *g_hi -= amt;
        *g_lo += amt;
    }
    true
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let (a, t) = (v[0] as usize, v[1] as usize);
    let acc: Vec<Mutex<i64>> = v[2..2 + a].iter().map(|&b| Mutex::new(b)).collect();
    let jobs: Vec<(usize, usize, i64)> =
        v[2 + a..].chunks(3).map(|c| (c[0] as usize, c[1] as usize, c[2])).collect();
    let done = AtomicUsize::new(0);
    thread::scope(|s| {
        for k in 0..t {
            let (acc, jobs, done) = (&acc, &jobs, &done);
            s.spawn(move || {
                for &(from, to, amt) in jobs.iter().skip(k).step_by(t) {
                    if transfer(acc, from, to, amt) {
                        done.fetch_add(1, Ordering::Relaxed);
                    }
                }
            });
        }
    });
    let mut total = 0;
    for (i, m) in acc.iter().enumerate() {
        let b = *m.lock().unwrap();
        total += b;
        println!("account {i}: {b}");
    }
    println!("total: {total}");
    println!("transfers: {}", done.load(Ordering::Relaxed));
}
```

```hint
Lock `min(from, to)` first and `max(from, to)` second, then apply the amount in the right direction.
```

```hint
Check `from == to` **before** locking anything: `std::sync::Mutex` is not re-entrant.
```

```stdin
3 2
100 50 0
0 1 30
1 2 20
2 0 5
1 0 10
```

```expected
account 0: 85
account 1: 50
account 2: 15
total: 150
transfers: 4
```

```stdin
2 4
10 10
1 1 5
0 0 7
```

```expected
account 0: 10
account 1: 10
total: 20
transfers: 0
```

```stdin
4 3
0 0 0 0
0 3 1
3 0 1
1 2 5
2 1 5
0 1 100
1 0 100
3 3 9
2 3 4
3 2 4
0 2 50
```

```expected hidden
account 0: -50
account 1: 0
account 2: 50
account 3: 0
total: 0
transfers: 9
```

```checks
must Mutex<i64> :: Give every account its own Mutex<i64>.
must thread :: Run the tellers on real threads.
```
:::
