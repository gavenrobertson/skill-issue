---
title: Send, Sync and Shared State
summary: Why a data race is a compile error in Rust, the Send and Sync marker traits, Arc<Mutex<T>> next to shared_ptr and std::mutex, MutexGuard as RAII, lock poisoning, and RwLock next to std::shared_mutex.
---

## The data race that compiles

A **data race** is two threads accessing the same memory at the same time, at least one of them writing,
without synchronization. In C++ it is undefined behavior, and the compiler accepts it without a word:

:::compare Two threads, one counter
```cpp
#include <iostream>
#include <thread>

int main() {
    long count = 0;
    {
        std::jthread a([&] { for (int i = 0; i < 100000; ++i) ++count; });
        std::jthread b([&] { for (int i = 0; i < 100000; ++i) ++count; });
    }
    std::cout << count << '\n'; // UB: any value, often < 200000
}
```

```rust compile-error
use std::thread;

fn main() {
    let mut count = 0;
    thread::scope(|s| {
        s.spawn(|| for _ in 0..100000 { count += 1; });
        s.spawn(|| for _ in 0..100000 { count += 1; });
    });
    println!("{count}");
}
```
:::

The C++ program compiles warning-free with `-Wall -Wextra` and prints a different number from run to run
(or, at higher optimization levels, the compiler may legally turn each loop into a single `count += 100000`
that still races). ThreadSanitizer can find it at run time if a test happens to exercise it.

The Rust program is rejected:

```text
error[E0499]: cannot borrow `count` as mutable more than once at a time
```

No new rule was needed for this. It is the ordinary borrowing rule, "one `&mut` **or** any number of `&`",
applied across threads. A data race needs two simultaneous accesses with at least one write, which is exactly
what aliasing XOR mutability forbids.

## Send and Sync

The borrow checker handles references. For **types** that hide shared state inside them, such as
reference-counted pointers or cells, Rust uses two marker traits:

- **`T: Send`**: a value of type `T` can be **moved** to another thread.
- **`T: Sync`**: a `&T` can be **shared** with another thread (precisely: `T: Sync` iff `&T: Send`).

They are **auto traits**: the compiler implements them for your struct automatically when all its fields
have them. Almost everything is both. The interesting exceptions:

| Type | Send | Sync | Why |
| --- | --- | --- | --- |
| `Rc<T>` | no | no | non-atomic reference count |
| `Arc<T>` (`T: Send + Sync`) | yes | yes | atomic reference count |
| `Cell<T>`, `RefCell<T>` | yes (if `T: Send`) | no | unsynchronized interior mutability |
| `Mutex<T>` (`T: Send`) | yes | yes | the lock makes sharing safe |
| `MutexGuard<'_, T>` | no | yes (if `T: Sync`) | some platforms require unlocking on the locking thread |
| raw pointers `*const T`, `*mut T` | no | no | the compiler can't know what they point to |

`thread::spawn` requires `F: Send`, so a closure that captures an `Rc` cannot be spawned:

:::compare Reference counting across threads
```cpp run
#include <iostream>
#include <memory>
#include <thread>

int main() {
    // shared_ptr always uses an atomic count: safe to copy across threads,
    // but every copy pays for an atomic increment, even in single-threaded code
    auto config = std::make_shared<int>(42);
    std::thread t([config] { std::cout << "worker sees " << *config << '\n'; });
    t.join();
    std::cout << "use_count " << config.use_count() << '\n';
}
```

```output
worker sees 42
use_count 1
```

```rust compile-error
use std::rc::Rc;
use std::thread;

fn main() {
    // Rc's count is not atomic, so Rc is !Send
    let config = Rc::new(42);
    let c = Rc::clone(&config);
    let t = thread::spawn(move || println!("worker sees {c}"));
    t.join().unwrap();
}
```
:::

```text
error[E0277]: `Rc<i32>` cannot be sent between threads safely
   = help: within `{closure}`, the trait `Send` is not implemented for `Rc<i32>`
```

C++ has one `shared_ptr` and makes everyone pay for atomics. Rust has two pointers, `Rc` (cheap, one thread)
and `Arc` (atomic, any thread), and the compiler tells you when you picked the wrong one. Replacing `Rc` with
`std::sync::Arc` makes the program compile.

## Arc<Mutex<T>>: the data lives inside the lock

The usual way to share **mutable** state is `Arc<Mutex<T>>`: `Arc` for shared ownership, `Mutex` for
exclusive access.

:::compare A shared, locked counter
```cpp run
#include <iostream>
#include <memory>
#include <mutex>
#include <thread>
#include <vector>

struct Shared {
    std::mutex m;
    long count = 0; // protected by m, by convention only
};

int main() {
    auto shared = std::make_shared<Shared>();
    std::vector<std::thread> ts;
    for (int t = 0; t < 4; ++t)
        ts.emplace_back([shared] {
            for (int i = 0; i < 1000; ++i) {
                std::lock_guard<std::mutex> lock(shared->m);
                ++shared->count;
            }
        });
    for (auto& t : ts) t.join();
    std::cout << shared->count << '\n';
}
```

```output
4000
```

```rust run
use std::sync::{Arc, Mutex};
use std::thread;

fn main() {
    // the counter is *inside* the mutex
    let shared = Arc::new(Mutex::new(0_i64));
    let mut ts = Vec::new();
    for _ in 0..4 {
        let shared = Arc::clone(&shared);
        ts.push(thread::spawn(move || {
            for _ in 0..1000 {
                let mut count = shared.lock().unwrap();
                *count += 1;
            } // guard dropped: unlocked
        }));
    }
    for t in ts {
        t.join().unwrap();
    }
    println!("{}", *shared.lock().unwrap());
}
```

```output
4000
```
:::

The C++ comment says it all: `count` is protected by `m` **by convention only**. Any function can write
`++shared->count` without the lock and the compiler will not notice (Clang's `-Wthread-safety` annotations
can catch some cases). In Rust, `Mutex<i64>` owns the `i64`, and the **only** way to reach it is
`lock()`, which returns a `MutexGuard` that dereferences to the data. Forgetting the lock is not a bug you can
write.

### MutexGuard is lock_guard

`MutexGuard` is an RAII guard just like `std::lock_guard` / `std::unique_lock`: dropping it unlocks. That
gives you the same scoping tools:

```rust run
use std::sync::Mutex;

fn main() {
    let log = Mutex::new(Vec::new());

    // 1. Lock for one statement: the temporary guard is dropped at the semicolon
    log.lock().unwrap().push("first");

    // 2. Lock for a block
    {
        let mut g = log.lock().unwrap();
        g.push("second");
        g.push("third");
    }

    // 3. Unlock early with drop(), like unique_lock::unlock()
    let mut g = log.lock().unwrap();
    g.push("fourth");
    let n = g.len();
    drop(g);
    println!("{n} entries, lock free again: {}", log.try_lock().is_ok());

    // 4. With exclusive access (&mut Mutex or ownership), no locking is needed at all
    let entries = log.into_inner().unwrap();
    println!("{}", entries.join(", "));
}
```

```output
4 entries, lock free again: true
first, second, third, fourth
```

> **Pitfall:** A guard lives until the end of its scope. `let x = m.lock().unwrap();` at the top of a long
> function holds the lock for the whole function, exactly like a `lock_guard` would. In a `match` or
> `if let` on `m.lock().unwrap().something()`, the temporary guard lives until the end of the whole
> `match`; edition 2024 shortened this for `if let` (the guard is dropped before the `else` branch), but
> keep lock scopes explicit and short anyway.

`Mutex::get_mut(&mut self)` and `into_inner(self)` skip locking entirely when the borrow checker already
proves you have exclusive access. C++ has no equivalent: you lock anyway, or you comment that you don't need
to.

## Poisoning

If a thread panics **while holding** a `MutexGuard`, the guard's destructor still unlocks the mutex during
unwinding, but it also marks the mutex **poisoned**: the data may be half-updated. Every later `lock()`
returns `Err(PoisonError)`, which is why you see `lock().unwrap()` everywhere: by default, a panic in one
thread propagates to the next thread that touches the same data.

```rust run
use std::sync::{Arc, Mutex};
use std::thread;

fn main() {
    let balances = Arc::new(Mutex::new(vec![100, 50]));
    let b = Arc::clone(&balances);
    let r = thread::spawn(move || {
        let mut g = b.lock().unwrap();
        g[0] -= 30;              // money left account 0...
        panic!("crash mid-transfer"); // ...but never reached account 1
    })
    .join();
    println!("worker panicked: {}", r.is_err());

    match balances.lock() {
        Ok(_) => println!("lock ok"),
        Err(poisoned) => {
            // the data is still reachable, if you decide it is usable
            let g = poisoned.into_inner();
            println!("poisoned; data is {:?}", *g);
        }
    }
    println!("still poisoned: {}", balances.is_poisoned());
}
```

```output
worker panicked: true
poisoned; data is [70, 50]
still poisoned: true
```

C++ has no poisoning. If an exception leaves a `lock_guard` scope, the mutex is unlocked and the next thread
cheerfully reads the broken invariant. `Mutex::clear_poison()` lets you reset the flag after repairing the
data.

> **Note:** Poisoning only happens on panic. Since most programs treat a panic as fatal, `lock().unwrap()`
> (propagate the panic) is the usual choice; recover with `into_inner()` only when you can actually check or
> repair the data.

## RwLock: many readers or one writer

`RwLock<T>` is `std::shared_mutex` with the data inside: `read()` gives a `RwLockReadGuard` (`&T`, many at
once), `write()` gives a `RwLockWriteGuard` (`&mut T`, exclusive).

:::compare Read-mostly configuration
```cpp run
#include <iostream>
#include <map>
#include <mutex>
#include <shared_mutex>
#include <string>
#include <thread>
#include <vector>

std::shared_mutex m;
std::map<std::string, int> limits = {{"cpu", 2}, {"mem", 512}};

int main() {
    {
        std::unique_lock w(m); // exclusive
        limits["cpu"] = 4;
    }
    std::vector<int> seen(3);
    {
        std::vector<std::jthread> readers;
        for (int i = 0; i < 3; ++i)
            readers.emplace_back([&seen, i] {
                std::shared_lock r(m); // shared
                seen[i] = limits.at("cpu") * 100 + limits.size();
            });
    }
    for (int s : seen) std::cout << s << ' ';
    std::cout << '\n';
}
```

```output
402 402 402 
```

```rust run
use std::collections::BTreeMap;
use std::sync::RwLock;
use std::thread;

fn main() {
    let limits = RwLock::new(BTreeMap::from([("cpu", 2), ("mem", 512)]));
    {
        let mut w = limits.write().unwrap(); // exclusive
        w.insert("cpu", 4);
    }
    let seen: Vec<usize> = thread::scope(|s| {
        let hs: Vec<_> = (0..3)
            .map(|_| s.spawn(|| {
                let r = limits.read().unwrap(); // shared
                r["cpu"] * 100 + r.len()
            }))
            .collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });
    println!("{seen:?}");
}
```

```output
[402, 402, 402]
```
:::

Use `RwLock` only when reads dominate and are long enough to matter: it is more expensive than a `Mutex`
per operation, and whether waiting writers are preferred over new readers depends on the platform. For a
value that is written once and then only read, `OnceLock` (next lesson) is better than either.

:::quiz
Which of these types can be moved into a closure passed to `std::thread::spawn`?

- [x] `Arc<Mutex<Vec<i32>>>`
- [ ] `Rc<Vec<i32>>`
- [x] `Vec<String>`
- [ ] `&Vec<i32>` borrowed from a local variable in `main`

`spawn` requires `Send + 'static`. `Rc` is not `Send`; a borrow of a local is not `'static` (it would be fine
with `thread::scope`).
:::

:::quiz
A thread panics while holding a `MutexGuard`. What does the next `m.lock()` on another thread return?

- [ ] It blocks forever, because the mutex was never unlocked
- [x] `Err(PoisonError)`, from which the guard can still be extracted with `into_inner()`
- [ ] `Ok(guard)`, exactly as if nothing had happened
- [ ] It panics immediately inside `lock()`

The guard is dropped during unwinding, so the mutex is unlocked, but it is marked poisoned. `lock()` reports
that with `Err`; the `unwrap()` that usually follows is what turns it into a panic.
:::

:::exercise Shared ledger {easy}
Several tellers post transactions to one shared balance.

**Input:** a first line with the starting balance, then one line per teller, each a list of signed amounts
(a line may be empty).
**Output:** `teller I posted N` for each teller in input order (I starts at 1, N is the number of amounts on
its line), then `balance: B`.

Each teller is a thread spawned with `thread::spawn`; the balance is an `Arc<Mutex<i64>>` and each amount
is added under the lock.

```rust starter
use std::io::BufRead;
use std::sync::{Arc, Mutex};

fn main() {
    let mut lines = std::io::stdin().lock().lines().map(|l| l.unwrap());
    let start: i64 = lines.next().unwrap().trim().parse().unwrap();
    let balance = Arc::new(Mutex::new(start));
    // spawn one teller thread per remaining line
    println!("balance: {}", *balance.lock().unwrap());
}
```

```rust solution
use std::io::BufRead;
use std::sync::{Arc, Mutex};
use std::thread;

fn main() {
    let mut lines = std::io::stdin().lock().lines().map(|l| l.unwrap());
    let start: i64 = lines.next().unwrap().trim().parse().unwrap();
    let balance = Arc::new(Mutex::new(start));
    let mut handles = Vec::new();
    for line in lines {
        let amounts: Vec<i64> = line.split_whitespace().map(|t| t.parse().unwrap()).collect();
        let balance = Arc::clone(&balance);
        handles.push(thread::spawn(move || {
            for a in &amounts {
                *balance.lock().unwrap() += a;
            }
            amounts.len()
        }));
    }
    for (i, h) in handles.into_iter().enumerate() {
        println!("teller {} posted {}", i + 1, h.join().unwrap());
    }
    println!("balance: {}", *balance.lock().unwrap());
}
```

```hint
Clone the `Arc` **before** the `move` closure, once per thread: `let balance = Arc::clone(&balance);`.
```

```stdin
100
10 -20 30
5

-100
```

```expected
teller 1 posted 3
teller 2 posted 1
teller 3 posted 0
teller 4 posted 1
balance: 25
```

```stdin
0
```

```expected
balance: 0
```

```checks
must Arc::clone|\.clone\(\) :: Give each thread its own Arc handle.
must \.lock\(\) :: Update the balance under the mutex.
must thread::spawn :: Use thread::spawn for the tellers.
```
:::

:::exercise Port a locked word index {medium}
Port this C++ program to Rust. Each line is indexed by its own thread, all threads add to one shared map
behind a mutex.

```cpp
#include <iostream>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

struct Index {
    std::mutex m;
    std::map<std::string, std::set<int>> lines; // word -> line numbers
};

int main() {
    auto index = std::make_shared<Index>();
    std::vector<std::thread> ts;
    int n = 0;
    for (std::string line; std::getline(std::cin, line);) {
        int no = ++n;
        ts.emplace_back([index, line, no] {
            std::istringstream in(line);
            for (std::string w; in >> w;) {
                std::lock_guard<std::mutex> g(index->m);
                index->lines[w].insert(no);
            }
        });
    }
    for (auto& t : ts) t.join();
    for (const auto& [w, ls] : index->lines) {
        std::cout << w << ':';
        for (int l : ls) std::cout << ' ' << l;
        std::cout << '\n';
    }
}
```

**Output:** exactly what the C++ program prints: every word in byte order, followed by the distinct line
numbers it appears on in increasing order. Use `Arc<Mutex<BTreeMap<String, BTreeSet<usize>>>>` and
`thread::spawn`.

```rust starter
use std::io::BufRead;

fn main() {
    for (i, line) in std::io::stdin().lock().lines().enumerate() {
        let line = line.unwrap();
        println!("{}: {}", line, i + 1);
    }
}
```

```rust solution
use std::collections::{BTreeMap, BTreeSet};
use std::io::BufRead;
use std::sync::{Arc, Mutex};
use std::thread;

type Index = BTreeMap<String, BTreeSet<usize>>;

fn main() {
    let index: Arc<Mutex<Index>> = Arc::new(Mutex::new(BTreeMap::new()));
    let mut ts = Vec::new();
    for (i, line) in std::io::stdin().lock().lines().enumerate() {
        let line = line.unwrap();
        let index = Arc::clone(&index);
        ts.push(thread::spawn(move || {
            for w in line.split_whitespace() {
                index.lock().unwrap().entry(w.to_string()).or_default().insert(i + 1);
            }
        }));
    }
    for t in ts {
        t.join().unwrap();
    }
    let index = index.lock().unwrap();
    for (w, ls) in index.iter() {
        let nums: Vec<String> = ls.iter().map(|l| l.to_string()).collect();
        println!("{w}: {}", nums.join(" "));
    }
}
```

```hint
`BTreeMap` and `BTreeSet` iterate in sorted order, like `std::map` and `std::set`. Don't use `HashMap`: its
order changes from run to run.
```

```hint
`entry(w.to_string()).or_default()` is the Rust spelling of `index->lines[w]`.
```

```stdin
to be or not to be
be quick
```

```expected
be: 1 2
not: 1
or: 1
quick: 2
to: 1
```

```stdin
B a b A

a
```

```expected hidden
A: 1
B: 1
a: 1 3
b: 1
```

```checks
must Mutex :: Share the index behind a Mutex.
must BTreeMap :: Use a BTreeMap for deterministic order.
mustnot HashMap :: HashMap iteration order is random; use BTreeMap.
```
:::

:::exercise Sharded word counter {hard}
One global lock becomes a bottleneck when many threads update a map. A common fix is **sharding**: `S`
independent `Mutex<BTreeMap<String, u64>>` shards, where a word always goes to shard
`(sum of its bytes) % S`. Different shards can then be updated in parallel.

**Input:** the first line has `T S`: the number of worker threads and shards. The remaining lines are text;
split all of it into words on whitespace and lowercase them (ASCII). Worker `i` (0-based) handles the words
whose position `p` in the whole text (0-based) satisfies `p % T == i`.
**Output:**

1. `shard J: W words, C total` for each shard `J` in order: `W` distinct words, `C` the sum of their counts.
2. `top: WORD COUNT` for up to 3 words with the highest counts (ties broken by the word in byte order),
   one per line.

Workers share the shards through an `Arc<Vec<Mutex<BTreeMap<String, u64>>>>`; the output must not depend on
scheduling.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut it = input.split_whitespace();
    let t: usize = it.next().unwrap().parse().unwrap();
    let s: usize = it.next().unwrap().parse().unwrap();
    println!("{t} threads, {s} shards");
}
```

```rust solution
use std::collections::BTreeMap;
use std::io::Read;
use std::sync::{Arc, Mutex};
use std::thread;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut it = input.split_whitespace();
    let t: usize = it.next().unwrap().parse().unwrap();
    let s: usize = it.next().unwrap().parse().unwrap();
    let words: Arc<Vec<String>> = Arc::new(it.map(|w| w.to_ascii_lowercase()).collect());
    let shards: Arc<Vec<Mutex<BTreeMap<String, u64>>>> =
        Arc::new((0..s).map(|_| Mutex::new(BTreeMap::new())).collect());
    let mut handles = Vec::new();
    for i in 0..t {
        let words = Arc::clone(&words);
        let shards = Arc::clone(&shards);
        handles.push(thread::spawn(move || {
            for w in words.iter().skip(i).step_by(t) {
                let k = w.bytes().map(|b| b as usize).sum::<usize>() % shards.len();
                *shards[k].lock().unwrap().entry(w.clone()).or_insert(0) += 1;
            }
        }));
    }
    for h in handles {
        h.join().unwrap();
    }
    let mut all: Vec<(String, u64)> = Vec::new();
    for (j, shard) in shards.iter().enumerate() {
        let m = shard.lock().unwrap();
        println!("shard {j}: {} words, {} total", m.len(), m.values().sum::<u64>());
        all.extend(m.iter().map(|(w, c)| (w.clone(), *c)));
    }
    all.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    for (w, c) in all.iter().take(3) {
        println!("top: {w} {c}");
    }
}
```

```hint
`words.iter().skip(i).step_by(t)` visits exactly the positions with `p % t == i`.
```

```hint
Lock only the shard you update, and only for one insertion. After joining, read the shards in index order
and sort the combined list by `(count descending, word ascending)`.
```

```stdin
2 3
the cat and The dog and THE bird
```

```expected
shard 0: 3 words, 5 total
shard 1: 1 words, 2 total
shard 2: 1 words, 1 total
top: the 3
top: and 2
top: bird 1
```

```stdin
4 1
b a
```

```expected
shard 0: 2 words, 2 total
top: a 1
top: b 1
```

```stdin
3 4
x y z x y x zz yy xx x
```

```expected hidden
shard 0: 3 words, 6 total
shard 1: 1 words, 2 total
shard 2: 2 words, 2 total
shard 3: 0 words, 0 total
top: x 4
top: y 2
top: xx 1
```

```checks
must Mutex :: Protect each shard with its own Mutex.
must Arc :: Share the shards between threads with Arc.
mustnot HashMap :: Use BTreeMap so the result does not depend on hashing.
```
:::
