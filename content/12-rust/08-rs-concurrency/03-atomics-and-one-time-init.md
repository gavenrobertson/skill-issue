---
title: Atomics, Memory Ordering and One-Time Init
summary: std::sync::atomic next to std::atomic, the shared C++20 memory model and its orderings, compare-and-swap loops, atomics in statics instead of static mut, and OnceLock and LazyLock next to function-local statics.
---

## Same hardware, same memory model

Rust did not invent a memory model: it adopted the **C++20 memory model** wholesale. `AtomicU64`, `AtomicBool`,
`AtomicUsize`, `AtomicPtr<T>` and friends in `std::sync::atomic` are the same machine operations as
`std::atomic<T>`, and `Ordering` has the same variants as `std::memory_order`, minus `consume`:

| C++ `std::memory_order` | Rust `std::sync::atomic::Ordering` |
| --- | --- |
| `memory_order_relaxed` | `Relaxed` |
| `memory_order_acquire` | `Acquire` |
| `memory_order_release` | `Release` |
| `memory_order_acq_rel` | `AcqRel` |
| `memory_order_seq_cst` | `SeqCst` |
| `memory_order_consume` | (none) |

Two surface differences:

- Rust atomics are **separate types** (`AtomicI32`, not `Atomic<i32>`), with no operator overloading: there
  is no `count++`, you write `count.fetch_add(1, Ordering::Relaxed)`.
- Every operation takes an **explicit** ordering. C++ defaults to `seq_cst` when you omit it; Rust makes you
  choose, so the choice is visible in code review.

:::compare A relaxed event counter
```cpp run
#include <atomic>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::atomic<long> hits{0};
    std::vector<std::jthread> ts;
    for (int t = 0; t < 4; ++t)
        ts.emplace_back([&hits] {
            for (int i = 0; i < 2500; ++i)
                hits.fetch_add(1, std::memory_order_relaxed);
        });
    ts.clear(); // joins all jthreads
    std::cout << hits.load() << '\n';
}
```

```output
10000
```

```rust run
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;

fn main() {
    let hits = AtomicU64::new(0);
    thread::scope(|s| {
        for _ in 0..4 {
            s.spawn(|| {
                for _ in 0..2500 {
                    hits.fetch_add(1, Ordering::Relaxed);
                }
            });
        }
    });
    println!("{}", hits.load(Ordering::Relaxed));
}
```

```output
10000
```
:::

Note that the Rust threads share `hits` by plain `&` reference: atomics are `Sync` and all their methods take
`&self`. Atomics are interior mutability, made thread-safe by the hardware instead of by a lock.

`Relaxed` is right here because the only thing that matters is the final count, and the scope's join already
synchronizes the threads with `main`. `Relaxed` guarantees atomicity of each operation, nothing about the
order of other memory accesses.

## Release and acquire: publishing data

The classic pattern: one thread writes data, then sets a flag with `Release`; another thread waits for the
flag with `Acquire`, after which it is guaranteed to see the data. A release store **synchronizes-with** an
acquire load that reads its value.

:::compare Publishing a result through a flag
```cpp run
#include <atomic>
#include <iostream>
#include <thread>

int payload = 0;                 // plain, non-atomic data
std::atomic<bool> ready{false};

int main() {
    std::jthread producer([] {
        payload = 42;                                  // 1. write the data
        ready.store(true, std::memory_order_release);  // 2. publish
    });
    while (!ready.load(std::memory_order_acquire)) {}  // 3. wait
    std::cout << payload << '\n';                      // 4. guaranteed 42
}
```

```output
42
```

```rust run
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::thread;

static PAYLOAD: AtomicU64 = AtomicU64::new(0);
static READY: AtomicBool = AtomicBool::new(false);

fn main() {
    let producer = thread::spawn(|| {
        PAYLOAD.store(42, Ordering::Relaxed);    // 1. write the data
        READY.store(true, Ordering::Release);    // 2. publish
    });
    while !READY.load(Ordering::Acquire) {       // 3. wait
        std::hint::spin_loop();
    }
    println!("{}", PAYLOAD.load(Ordering::Relaxed)); // 4. guaranteed 42
    producer.join().unwrap();
}
```

```output
42
```
:::

The orderings mean exactly the same in both programs. The difference is in **what the language lets you
share**: C++ shares a plain global `int payload` between threads, and correctness rests on the
release/acquire reasoning being right. Safe Rust cannot share a plain mutable global at all, so the payload
is an atomic too (a `Relaxed` one: the flag provides the ordering). To publish a non-atomic value you would
use a `Mutex`, a channel or `OnceLock`; hand-written release/acquire around plain data needs `unsafe` (an
`UnsafeCell`), which is how those types are implemented.

> **Warning:** Orderings are as hard to get right in Rust as in C++. The compiler guarantees there is no
> **data race** (no non-atomic access racing with another), but a wrong ordering on atomics is still a
> logic bug, and `Relaxed` used where `Acquire` was needed still breaks on ARM even if it works on x86.
> When unsure, `SeqCst` is the safe default; better still, use a lock or a channel.

## Compare-and-swap

Read-modify-write operations: `swap`, `fetch_add`, `fetch_sub`, `fetch_and`, `fetch_or`, `fetch_xor`,
`fetch_max`, `fetch_min`, and the general one, `compare_exchange(current, new, success_order,
failure_order)`, which returns `Ok(previous)` if it stored `new` and `Err(actual)` otherwise.

:::compare A CAS loop: atomic "multiply by"
```cpp run
#include <atomic>
#include <iostream>
#include <thread>
#include <vector>

void atomic_mul(std::atomic<long>& a, long k) {
    long cur = a.load(std::memory_order_relaxed);
    // on failure, compare_exchange_weak updates cur with the actual value
    while (!a.compare_exchange_weak(cur, cur * k, std::memory_order_relaxed)) {}
}

int main() {
    std::atomic<long> v{1};
    {
        std::vector<std::jthread> ts;
        for (long k : {2, 3, 5, 7}) ts.emplace_back([&v, k] { atomic_mul(v, k); });
    }
    std::cout << v.load() << '\n';
}
```

```output
210
```

```rust run
use std::sync::atomic::{AtomicI64, Ordering};
use std::thread;

fn atomic_mul(a: &AtomicI64, k: i64) {
    let mut cur = a.load(Ordering::Relaxed);
    // on failure, compare_exchange_weak returns the actual value in Err
    while let Err(actual) = a.compare_exchange_weak(cur, cur * k, Ordering::Relaxed, Ordering::Relaxed) {
        cur = actual;
    }
}

fn main() {
    let v = AtomicI64::new(1);
    thread::scope(|s| {
        for k in [2, 3, 5, 7] {
            let v = &v;
            s.spawn(move || atomic_mul(v, k));
        }
    });
    println!("{}", v.load(Ordering::Relaxed));
}
```

```output
210
```
:::

C++ writes the actual value back through the `expected` reference parameter; Rust returns it in the
`Err`, which is easier to read. `fetch_update` wraps this loop for you:
`v.fetch_update(Relaxed, Relaxed, |x| Some(x * k))`. As in C++, the `_weak` version may fail spuriously and
belongs in a loop; `compare_exchange` (C++ `_strong`) does not.

## Globals without static mut

A C++ global `int counter;` is mutable by anyone. Rust's `static mut` is the equivalent, and every access
to it is `unsafe`; edition 2024 goes further and **denies** taking references to a `static mut`:

```rust compile-error
static mut COUNTER: u64 = 0;

fn main() {
    unsafe {
        COUNTER += 1;
        let r = &COUNTER; // error in edition 2024: shared reference to mutable static
        println!("{r}");
    }
}
```

The idiomatic replacements need no `unsafe` at all, because they are `Sync`:

- an **atomic** in a plain `static` (as in the publish example above),
- a `static M: Mutex<T> = Mutex::new(...)` (`Mutex::new` is a `const fn`),
- `OnceLock` / `LazyLock` for values computed once at run time.

## OnceLock and LazyLock vs function-local statics

C++11 guarantees that a function-local `static` is initialized exactly once, even when several threads reach
it at the same time ("magic statics"). Rust has two library types for the same job:

- `LazyLock<T>` (Rust 1.80): a static with an initializer closure, run on first access.
- `OnceLock<T>` (Rust 1.70): a cell you `set` or `get_or_init` once, when the initializer needs arguments.

:::compare A lookup table built once
```cpp run
#include <atomic>
#include <iostream>
#include <thread>
#include <vector>

std::atomic<int> builds{0};

const std::vector<bool>& sieve() {
    static const std::vector<bool> table = [] { // thread-safe, runs once
        builds.fetch_add(1);
        std::vector<bool> p(100, true);
        p[0] = p[1] = false;
        for (int i = 2; i * i < 100; ++i)
            if (p[i]) for (int j = i * i; j < 100; j += i) p[j] = false;
        return p;
    }();
    return table;
}

int main() {
    std::vector<int> found(4);
    {
        std::vector<std::jthread> ts;
        for (int t = 0; t < 4; ++t)
            ts.emplace_back([&found, t] {
                for (int n = t * 25; n < t * 25 + 25; ++n) found[t] += sieve()[n];
            });
    }
    for (int f : found) std::cout << f << ' ';
    std::cout << "| builds: " << builds << '\n';
}
```

```output
9 6 6 4 | builds: 1
```

```rust run
use std::sync::LazyLock;
use std::sync::atomic::{AtomicU32, Ordering};
use std::thread;

static BUILDS: AtomicU32 = AtomicU32::new(0);

static SIEVE: LazyLock<Vec<bool>> = LazyLock::new(|| { // thread-safe, runs once
    BUILDS.fetch_add(1, Ordering::Relaxed);
    let mut p = vec![true; 100];
    p[0] = false;
    p[1] = false;
    let mut i = 2;
    while i * i < 100 {
        if p[i] { for j in (i * i..100).step_by(i) { p[j] = false; } }
        i += 1;
    }
    p
});

fn main() {
    let found: Vec<usize> = thread::scope(|s| {
        let hs: Vec<_> = (0..4)
            .map(|t| s.spawn(move || (t * 25..t * 25 + 25).filter(|&n| SIEVE[n]).count()))
            .collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });
    println!("{found:?} | builds: {}", BUILDS.load(Ordering::Relaxed));
}
```

```output
[9, 6, 6, 4] | builds: 1
```
:::

Same guarantee, same cost model (a fast "already initialized?" check on every access, a lock only during
the first one). `LazyLock` dereferences to the value, so `SIEVE[n]` just works. Unlike a C++ function-local
static, a `static` in Rust is **never dropped**: there is no exit-time destructor and no "static
destruction order fiasco".

`OnceLock` is the version you fill in yourself, for example from data read at run time:

```rust run
use std::sync::OnceLock;

static CONFIG: OnceLock<String> = OnceLock::new();

fn config() -> &'static str {
    CONFIG.get().map(|s| s.as_str()).unwrap_or("<unset>")
}

fn main() {
    println!("before: {}", config());
    CONFIG.set("verbose=1".to_string()).unwrap();
    println!("after: {}", config());
    // a second set fails and hands the value back
    println!("second set: {:?}", CONFIG.set("verbose=0".to_string()));
    // get_or_init runs the closure only if empty
    println!("{}", CONFIG.get_or_init(|| "ignored".to_string()));
}
```

```output
before: <unset>
after: verbose=1
second set: Err("verbose=0")
verbose=1
```

:::quiz
Which ordering pair makes the "publish data through a flag" pattern correct?

- [ ] `Relaxed` store of the flag, `Relaxed` load of the flag
- [x] `Release` store of the flag, `Acquire` load of the flag
- [ ] `Acquire` store of the flag, `Release` load of the flag
- [x] `SeqCst` store of the flag, `SeqCst` load of the flag

Release on the writer and acquire on the reader create the happens-before edge. `SeqCst` is stronger than
both, so it also works. An acquire **store** or a release **load** is not allowed at all (it panics in Rust,
it is undefined in C++).
:::

:::quiz
In edition 2024, which of these globals compiles in safe code and can be incremented from several threads?

- [ ] `static mut N: u64 = 0;`
- [x] `static N: AtomicU64 = AtomicU64::new(0);`
- [x] `static N: Mutex<u64> = Mutex::new(0);`
- [ ] `static N: Cell<u64> = Cell::new(0);`

Every access to a `static mut` is `unsafe`. A `static` must be `Sync`: atomics and mutexes are, `Cell` is
not, so the last one does not compile.
:::

:::exercise Counting multiples with an atomic {easy}
Count, in parallel, how many numbers in a list are divisible by `D`.

**Input:** `N T D` on the first line (`T >= 1` threads, `D >= 1`), then `N` non-negative integers.
**Output:** `T` lines `thread I: C` (the count found by thread `I`, which handles positions with
`p % T == I`), then `total: X`.

Each thread adds every hit to one shared `AtomicU64` with `fetch_add`, and also returns its own count.
Use `thread::scope`.

```rust starter
use std::io::Read;
use std::sync::atomic::{AtomicU64, Ordering};

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<u64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let (n, t, d) = (v[0] as usize, v[1] as usize, v[2]);
    let nums = &v[3..3 + n];
    let total = AtomicU64::new(0);
    let _ = (nums, t, d);
    println!("total: {}", total.load(Ordering::Relaxed));
}
```

```rust solution
use std::io::Read;
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<u64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let (n, t, d) = (v[0] as usize, v[1] as usize, v[2]);
    let nums = &v[3..3 + n];
    let total = AtomicU64::new(0);
    let counts: Vec<u64> = thread::scope(|s| {
        let hs: Vec<_> = (0..t)
            .map(|i| {
                let total = &total;
                s.spawn(move || {
                    let mut mine = 0;
                    for &x in nums.iter().skip(i).step_by(t) {
                        if x % d == 0 {
                            total.fetch_add(1, Ordering::Relaxed);
                            mine += 1;
                        }
                    }
                    mine
                })
            })
            .collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });
    for (i, c) in counts.iter().enumerate() {
        println!("thread {i}: {c}");
    }
    println!("total: {}", total.load(Ordering::Relaxed));
}
```

```hint
A `move` closure that should share `total` instead of moving it: bind a reference first,
`let total = &total;`, and move the reference.
```

```stdin
8 3 3
3 4 6 9 10 12 1 0
```

```expected
thread 0: 2
thread 1: 1
thread 2: 2
total: 5
```

```stdin
0 2 5
```

```expected
thread 0: 0
thread 1: 0
total: 0
```

```checks
must fetch_add :: Count hits with fetch_add on the shared atomic.
must thread::scope :: Use thread::scope.
mustnot Mutex :: An atomic is enough here.
```
:::

:::exercise Atomic minimum and maximum {medium}
Track the smallest and largest value seen by several threads, using two `AtomicI64`s updated with
**compare-and-swap loops** (do not use `fetch_min` / `fetch_max`, write the loop yourself).

**Input:** `T` (threads, at least 1) and then any number of integers (possibly none). Thread `i` handles the
positions with `p % T == i`.
**Output:** `min M max X` or, if there are no numbers, `empty`.

```rust starter
use std::io::Read;
use std::sync::atomic::{AtomicI64, Ordering};

fn update_min(a: &AtomicI64, x: i64) {
    // CAS loop: replace the stored value while x is smaller
    let _ = (a, x, Ordering::Relaxed);
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let lo = AtomicI64::new(i64::MAX);
    for &x in &v[1..] {
        update_min(&lo, x);
    }
    println!("min {} max 0", lo.load(Ordering::Relaxed));
}
```

```rust solution
use std::io::Read;
use std::sync::atomic::{AtomicI64, Ordering};
use std::thread;

fn update_min(a: &AtomicI64, x: i64) {
    let mut cur = a.load(Ordering::Relaxed);
    while x < cur {
        match a.compare_exchange_weak(cur, x, Ordering::Relaxed, Ordering::Relaxed) {
            Ok(_) => break,
            Err(actual) => cur = actual,
        }
    }
}

fn update_max(a: &AtomicI64, x: i64) {
    let mut cur = a.load(Ordering::Relaxed);
    while x > cur {
        match a.compare_exchange_weak(cur, x, Ordering::Relaxed, Ordering::Relaxed) {
            Ok(_) => break,
            Err(actual) => cur = actual,
        }
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let t = v[0] as usize;
    let nums = &v[1..];
    if nums.is_empty() {
        println!("empty");
        return;
    }
    let lo = AtomicI64::new(i64::MAX);
    let hi = AtomicI64::new(i64::MIN);
    thread::scope(|s| {
        for i in 0..t {
            let (lo, hi) = (&lo, &hi);
            s.spawn(move || {
                for &x in nums.iter().skip(i).step_by(t) {
                    update_min(lo, x);
                    update_max(hi, x);
                }
            });
        }
    });
    println!("min {} max {}", lo.load(Ordering::Relaxed), hi.load(Ordering::Relaxed));
}
```

```hint
Loop while the new value would still be an improvement over `cur`; on `Err(actual)` retry with the value
another thread stored.
```

```stdin
3
5 -2 17 8 0 -2 9
```

```expected
min -2 max 17
```

```stdin
4
```

```expected
empty
```

```stdin
2
-9223372036854775808 9223372036854775807 0
```

```expected hidden
min -9223372036854775808 max 9223372036854775807
```

```checks
must compare_exchange :: Write the compare-and-swap loop with compare_exchange or compare_exchange_weak.
mustnot fetch_(min|max) :: Write the CAS loop yourself instead of fetch_min/fetch_max.
must thread :: Do the work on several threads.
```
:::

:::exercise Port a magic static {medium}
Port this C++ program to Rust, replacing the function-local static with a `LazyLock` (or `OnceLock`).

```cpp
#include <atomic>
#include <iostream>
#include <map>
#include <string>

std::atomic<int> builds{0};

const std::map<std::string, int>& roman() {
    static const std::map<std::string, int> table = [] {
        builds.fetch_add(1);
        return std::map<std::string, int>{{"I", 1}, {"V", 5}, {"X", 10}, {"L", 50},
                                          {"C", 100}, {"D", 500}, {"M", 1000}};
    }();
    return table;
}

int value(const std::string& s) {
    int total = 0;
    for (std::size_t i = 0; i < s.size(); ++i) {
        int v = roman().at(std::string(1, s[i]));
        if (i + 1 < s.size() && v < roman().at(std::string(1, s[i + 1]))) total -= v;
        else total += v;
    }
    return total;
}

int main() {
    for (std::string s; std::cin >> s;) std::cout << s << " = " << value(s) << '\n';
    std::cout << "table built " << builds << " time(s)\n";
}
```

**Input:** Roman numerals separated by whitespace (only the letters `IVXLCDM`).
**Output:** exactly what the C++ program prints. The table must be built lazily: if there are no numerals,
it is never built and the last line says `0 time(s)`.

```rust starter
use std::collections::BTreeMap;
use std::io::Read;

fn roman() -> BTreeMap<char, i32> {
    BTreeMap::from([('I', 1), ('V', 5), ('X', 10), ('L', 50), ('C', 100), ('D', 500), ('M', 1000)])
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for s in input.split_whitespace() {
        let total: i32 = s.chars().map(|c| roman()[&c]).sum();
        println!("{s} = {total}");
    }
    println!("table built 0 time(s)");
}
```

```rust solution
use std::collections::BTreeMap;
use std::io::Read;
use std::sync::LazyLock;
use std::sync::atomic::{AtomicU32, Ordering};

static BUILDS: AtomicU32 = AtomicU32::new(0);

static ROMAN: LazyLock<BTreeMap<char, i32>> = LazyLock::new(|| {
    BUILDS.fetch_add(1, Ordering::Relaxed);
    BTreeMap::from([('I', 1), ('V', 5), ('X', 10), ('L', 50), ('C', 100), ('D', 500), ('M', 1000)])
});

fn value(s: &str) -> i32 {
    let digits: Vec<i32> = s.chars().map(|c| ROMAN[&c]).collect();
    let mut total = 0;
    for (i, &v) in digits.iter().enumerate() {
        if i + 1 < digits.len() && v < digits[i + 1] {
            total -= v;
        } else {
            total += v;
        }
    }
    total
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for s in input.split_whitespace() {
        println!("{s} = {}", value(s));
    }
    println!("table built {} time(s)", BUILDS.load(Ordering::Relaxed));
}
```

```hint
`static ROMAN: LazyLock<BTreeMap<char, i32>> = LazyLock::new(|| { ... });` and count builds in a
`static BUILDS: AtomicU32` incremented inside the closure.
```

```stdin
XIV MCMXCIV III
```

```expected
XIV = 14
MCMXCIV = 1994
III = 3
table built 1 time(s)
```

```stdin

```

```expected
table built 0 time(s)
```

```checks
must LazyLock|OnceLock :: Build the table once with LazyLock or OnceLock.
mustnot static\s+mut :: No static mut: use an atomic for the counter.
```
:::

:::exercise Dynamic work claiming {hard}
Static chunking is unfair when some items take much longer than others. **Dynamic scheduling** fixes that:
workers repeatedly claim the next unprocessed item index from a shared `AtomicUsize` with `fetch_add` until
the indices run out.

For each input number `n`, compute its **Collatz step count**: the number of steps of `n -> n/2` (even) or
`n -> 3n+1` (odd) needed to reach 1 (0 steps for `n = 1`).

**Input:** `T` (threads, at least 1), then any number of positive integers (each below 10^9; intermediate
values fit in `u64`).
**Output:** one line per number in input order, `n: steps`, then `longest: n (steps)` for the number with the
most steps (the earliest such number in the input if tied). With no numbers, print only `longest: none`.

Each worker records `(index, steps)` pairs for the items it claimed and returns them; `main` puts the
results in order. Item assignment to threads must come from `fetch_add`, so it varies between runs, but the
output must not.

```rust starter
use std::io::Read;
use std::sync::atomic::{AtomicUsize, Ordering};

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<u64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let next = AtomicUsize::new(0);
    let _ = (&v, next.load(Ordering::Relaxed));
    println!("longest: none");
}
```

```rust solution
use std::io::Read;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

fn collatz(mut n: u64) -> u32 {
    let mut steps = 0;
    while n != 1 {
        n = if n % 2 == 0 { n / 2 } else { 3 * n + 1 };
        steps += 1;
    }
    steps
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<u64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let t = v[0] as usize;
    let items = &v[1..];
    let next = AtomicUsize::new(0);
    let mut results = vec![0u32; items.len()];
    thread::scope(|s| {
        let hs: Vec<_> = (0..t)
            .map(|_| {
                let next = &next;
                s.spawn(move || {
                    let mut mine = Vec::new();
                    loop {
                        let i = next.fetch_add(1, Ordering::Relaxed);
                        if i >= items.len() {
                            break mine;
                        }
                        mine.push((i, collatz(items[i])));
                    }
                })
            })
            .collect();
        for h in hs {
            for (i, steps) in h.join().unwrap() {
                results[i] = steps;
            }
        }
    });
    let mut best: Option<usize> = None;
    for (i, (&n, &steps)) in items.iter().zip(&results).enumerate() {
        println!("{n}: {steps}");
        if best.is_none_or(|b| steps > results[b]) {
            best = Some(i);
        }
    }
    match best {
        Some(b) => println!("longest: {} ({})", items[b], results[b]),
        None => println!("longest: none"),
    }
}
```

```hint
`let i = next.fetch_add(1, Ordering::Relaxed);` returns the previous value, so every index is handed out
exactly once, to whichever thread asks first.
```

```hint
Index-tagged results make the output independent of who processed what: write each `(i, steps)` into
`results[i]` after joining.
```

```stdin
3
6 7 1 27
```

```expected
6: 8
7: 16
1: 0
27: 111
longest: 27 (111)
```

```stdin
2
```

```expected
longest: none
```

```stdin
5
3 5 6 837799 1 9 
```

```expected hidden
3: 7
5: 5
6: 8
837799: 524
1: 0
9: 19
longest: 837799 (524)
```

```stdin
1
5 32
```

```expected hidden
5: 5
32: 5
longest: 5 (5)
```

```checks
must fetch_add :: Claim work items with fetch_add on a shared AtomicUsize.
must AtomicUsize :: Use an AtomicUsize for the next-item index.
```
:::
