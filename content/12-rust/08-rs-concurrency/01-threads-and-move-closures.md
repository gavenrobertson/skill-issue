---
title: Threads, join and move Closures
summary: std::thread::spawn and JoinHandle next to std::thread and std::jthread, returning values from threads, move closures and the 'static bound, scoped threads, and what happens when a thread panics.
---

## Spawning and joining

Both languages map a thread object onto one operating-system thread. The shapes are almost the same: you
hand the library a callable and get back a handle you can wait on.

:::compare Spawn, then join
```cpp run
#include <iostream>
#include <thread>

int main() {
    int result = 0;
    std::thread t([&result] {
        int sum = 0;
        for (int i = 1; i <= 100; ++i) sum += i;
        result = sum; // a thread has no return value
    });
    t.join();
    std::cout << "sum = " << result << '\n';
}
```

```output
sum = 5050
```

```rust run
use std::thread;

fn main() {
    let handle = thread::spawn(|| {
        let mut sum = 0;
        for i in 1..=100 {
            sum += i;
        }
        sum // the closure's value is the thread's result
    });
    let result = handle.join().unwrap();
    println!("sum = {result}");
}
```

```output
sum = 5050
```
:::

Three differences are already visible:

- **Return values.** `std::thread` discards whatever the callable returns; you write the result through a
  captured reference (or use `std::async` and a `std::future`). `thread::spawn` returns a
  `JoinHandle<T>`, and `join()` hands back the closure's `T`.
- **`join()` returns a `Result`.** It is `Result<T, Box<dyn Any + Send>>`: `Err` means the thread panicked.
  That is why the example calls `unwrap()`.
- **No reference capture.** The C++ lambda captured `result` by reference. The Rust closure captures nothing
  from `main` at all, because `spawn` refuses closures that borrow local variables (more below).

## Forgetting to join

What happens if you never call `join`?

| | C++ `std::thread` | C++20 `std::jthread` | Rust `JoinHandle` |
| --- | --- | --- | --- |
| handle destroyed while thread runs | `std::terminate()` | destructor requests stop, then joins | thread is **detached**, keeps running |
| `main` returns while thread runs | (already terminated) | (already joined) | process exits, thread is killed |

```cpp
#include <thread>
int main() {
    std::thread t([] { /* work */ });
}   // t is still joinable here: the destructor calls std::terminate()
```

Rust chose the C++ `detach()` behaviour as the default for a dropped handle, which is memory safe because
the thread cannot borrow anything that dies with `main` (the closure must be `'static`). If you want
`jthread`'s "always join at end of scope", use **scoped threads**, below.

> **Pitfall:** A Rust program whose `main` returns while spawned threads still run simply exits; the threads'
> remaining output never appears. Always `join` handles whose work you need.

## move closures and the 'static bound

The signature of `spawn` explains its rules:

```rust
pub fn spawn<F, T>(f: F) -> JoinHandle<T>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static;
```

`F: 'static` means the closure may not hold references to anything that could be destroyed before the
thread finishes, and the compiler cannot know when a detached thread finishes. So borrowing a local fails:

```rust compile-error
use std::thread;

fn main() {
    let names = vec!["ada", "grace"];
    let handle = thread::spawn(|| {
        println!("{}", names.len()); // borrows `names`
    });
    handle.join().unwrap();
}
```

```text
error[E0373]: closure may outlive the current function, but it borrows `names`, which is owned by the current function
help: to force the closure to take ownership of `names` (and any other referenced variables), use the `move` keyword
```

The fix is a `move` closure, which moves the captured values into the closure (and so into the thread):

:::compare Giving a thread its data
```cpp run
#include <iostream>
#include <string>
#include <thread>
#include <utility>
#include <vector>

int main() {
    std::vector<std::string> names = {"ada", "grace", "barbara"};
    // init-capture moves the vector into the lambda
    std::thread t([names = std::move(names)] {
        std::cout << names.size() << " names, first " << names[0] << '\n';
    });
    t.join();
    // names is now "valid but unspecified"; reading it compiles
    std::cout << "after move: " << names.size() << '\n';
}
```

```output
3 names, first ada
after move: 0
```

```rust run
use std::thread;

fn main() {
    let names = vec!["ada", "grace", "barbara"];
    // move: the closure takes ownership of `names`
    let t = thread::spawn(move || {
        println!("{} names, first {}", names.len(), names[0]);
    });
    t.join().unwrap();
    // println!("{}", names.len()); // error[E0382]: borrow of moved value
    println!("after move: names is gone");
}
```

```output
3 names, first ada
after move: names is gone
```
:::

In C++, `[&]` would also have compiled, and if the thread had been detached or outlived `names`, it would
read freed memory. The moved-from vector is still usable (it happens to be empty with libstdc++). In Rust,
the moved-from variable is simply unusable, and the borrow version does not compile.

To share read-only data with several threads without copying it for each one, move an `Arc` clone into each
closure (the next lesson). To give each thread its **own** piece, move the piece:

```rust run
use std::thread;

fn main() {
    let data: Vec<u64> = (1..=12).collect();
    let mut handles = Vec::new();
    for chunk in data.chunks(4) {
        let chunk = chunk.to_vec(); // an owned copy of this chunk
        handles.push(thread::spawn(move || chunk.iter().sum::<u64>()));
    }
    // join in spawn order, so the output order never depends on scheduling
    for (i, h) in handles.into_iter().enumerate() {
        println!("chunk {i}: {}", h.join().unwrap());
    }
}
```

```output
chunk 0: 10
chunk 1: 26
chunk 2: 42
```

> **Tip:** Collect handles into a `Vec`, then join them in order. The threads still run concurrently; only
> the printing happens in a fixed order. This is how every exercise in this module stays deterministic.

## Scoped threads: Rust's jthread

`std::thread::scope` (stable since Rust 1.63) creates a scope in which spawned threads **may borrow** local
variables, because the scope joins all of them before it returns. It is the safe equivalent of capturing by
reference in a `jthread` that you know will be joined in time, except that the compiler checks it.

:::compare Borrowing from the parent
```cpp run
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::vector<int> v = {3, 1, 4, 1, 5, 9, 2, 6};
    long left = 0, right = 0;
    {
        std::size_t mid = v.size() / 2;
        std::jthread a([&] { for (std::size_t i = 0; i < mid; ++i) left += v[i]; });
        std::jthread b([&] { for (std::size_t i = mid; i < v.size(); ++i) right += v[i]; });
    } // both jthreads join here
    std::cout << left << " + " << right << " = " << left + right << '\n';
}
```

```output
9 + 22 = 31
```

```rust run
use std::thread;

fn main() {
    let v = vec![3, 1, 4, 1, 5, 9, 2, 6];
    let (lo, hi) = v.split_at(v.len() / 2);
    let (left, right) = thread::scope(|s| {
        let a = s.spawn(|| lo.iter().sum::<i64>());
        let b = s.spawn(|| hi.iter().sum::<i64>());
        (a.join().unwrap(), b.join().unwrap())
    }); // every thread spawned on `s` is joined here
    println!("{left} + {right} = {}", left + right);
}
```

```output
9 + 22 = 31
```
:::

Both programs are correct. The difference is what happens when someone edits them: in C++, if `a` and `b`
both wrote to `left`, or if the `jthread`s were moved out of the block, it would still compile. In Rust, two
threads mutably borrowing the same variable is a borrow error, and a scoped thread cannot escape its scope.

`thread::scope` returns whatever its closure returns. Threads you don't explicitly join are joined
automatically at the end of the scope; if any of them panicked, `scope` itself panics after joining them all.

## When a thread panics

A panic unwinds **only the thread that panicked**. Its `JoinHandle::join` returns `Err` carrying the panic
payload, and the rest of the program carries on. (In C++, an exception escaping a thread's function calls
`std::terminate()` for the whole process; you must catch it inside the thread and pass it out with
`std::exception_ptr`.)

```rust run
use std::thread;

fn main() {
    let handles: Vec<_> = [10, 0, 5]
        .into_iter()
        .map(|d| thread::spawn(move || 100 / d)) // 100 / 0 panics
        .collect();
    for (i, h) in handles.into_iter().enumerate() {
        match h.join() {
            Ok(v) => println!("worker {i}: {v}"),
            Err(_) => println!("worker {i}: panicked"),
        }
    }
}
```

```output
worker 0: 10
worker 1: panicked
worker 2: 20
```

The panic message (`attempt to divide by zero`) goes to standard error, so it does not appear in the output
above. A panic is for bugs, not for expected failures: a worker that can fail normally should return a
`Result`, which then travels through `join` as `Ok(Err(e))`.

## Naming threads and other knobs

`thread::Builder` configures a thread before spawning it, like the platform-specific attributes you would
set through `pthread_attr_t` in C++:

```rust run
use std::thread;

fn main() {
    let h = thread::Builder::new()
        .name("parser".to_string())
        .stack_size(256 * 1024)
        .spawn(|| thread::current().name().unwrap().to_uppercase())
        .unwrap(); // spawning itself can fail (io::Result)
    println!("{}", h.join().unwrap());
}
```

```output
PARSER
```

Other useful functions: `thread::sleep(Duration)`, `thread::yield_now()`, `thread::current().id()`, and
`thread::available_parallelism()` (the counterpart of `std::thread::hardware_concurrency()`). Their values
depend on the machine, so programs in this course never print them.

:::quiz
What does this print?

```rust
use std::thread;
fn main() {
    let hs: Vec<_> = (1..=3).map(|i| thread::spawn(move || i * i)).collect();
    let v: Vec<i32> = hs.into_iter().map(|h| h.join().unwrap()).rev().collect();
    println!("{v:?}");
}
```

- [ ] It depends on which thread finishes first
- [x] `[9, 4, 1]`
- [ ] `[1, 4, 9]`
- [ ] It does not compile, because `i` is borrowed

The results are taken from the handles in a fixed order, whatever the scheduling, then reversed. `move`
copies `i` into each closure.
:::

:::quiz
Which statements about `std::thread::scope` are true?

- [x] Threads spawned in the scope may borrow local variables of the enclosing function
- [x] All threads spawned in the scope are joined before `scope` returns
- [ ] Threads spawned in the scope must be `'static`
- [ ] If a scoped thread panics and is not joined explicitly, the panic is silently ignored

Scoped threads are joined automatically; if an un-joined one panicked, `scope` panics too once all threads
have finished.
:::

:::exercise Chunked parallel sum {easy}
Split a list of numbers into chunks and sum each chunk on its own thread.

**Input:** a line with `N K`, then `N` integers (each fits in `i64`). `K >= 1` is the chunk size.
**Output:** for each chunk, in order, `chunk I: SUM` (I starts at 0), then `total: T`. If `N` is 0, print
only `total: 0`.

Spawn one thread per chunk with `thread::spawn` and a `move` closure, then join the handles in order.

```rust starter
use std::io::Read;
use std::thread;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let (n, k) = (nums[0] as usize, nums[1] as usize);
    let data = nums[2..2 + n].to_vec();
    // spawn a thread per chunk of size k and print its sum
    let _ = (data, k, thread::current());
    println!("total: 0");
}
```

```rust solution
use std::io::Read;
use std::thread;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let (n, k) = (nums[0] as usize, nums[1] as usize);
    let data = nums[2..2 + n].to_vec();
    let handles: Vec<_> = data
        .chunks(k)
        .map(|c| {
            let c = c.to_vec();
            thread::spawn(move || c.iter().sum::<i64>())
        })
        .collect();
    let mut total = 0;
    for (i, h) in handles.into_iter().enumerate() {
        let s = h.join().unwrap();
        println!("chunk {i}: {s}");
        total += s;
    }
    println!("total: {total}");
}
```

```hint
`data.chunks(k)` yields slices; turn each into an owned `Vec` with `to_vec()` before moving it into the
closure, because a spawned thread cannot borrow `data`.
```

```stdin
7 3
1 2 3 4 5 6 7
```

```expected
chunk 0: 6
chunk 1: 15
chunk 2: 7
total: 28
```

```stdin
0 4
```

```expected
total: 0
```

```stdin
4 10
-5 5 -1000000000000 7
```

```expected hidden
chunk 0: -999999999993
total: -999999999993
```

```checks
must thread::spawn :: Spawn the workers with thread::spawn.
must \bmove\s*\| :: Use a move closure to hand each thread its chunk.
must \.join\(\) :: Join every handle.
```
:::

:::exercise Port a jthread word census {medium}
Port this C++ program to Rust. Each line of input is analysed on its own thread; the threads borrow the
lines (no copies) and write into their own slot of a result vector.

```cpp
#include <iostream>
#include <string>
#include <thread>
#include <vector>

struct Stats { std::size_t words = 0, letters = 0, longest = 0; };

int main() {
    std::vector<std::string> lines;
    for (std::string l; std::getline(std::cin, l);) lines.push_back(l);
    std::vector<Stats> stats(lines.size());
    {
        std::vector<std::jthread> threads;
        for (std::size_t i = 0; i < lines.size(); ++i)
            threads.emplace_back([&, i] {
                std::size_t run = 0;
                for (char c : lines[i] + ' ') {
                    if (c == ' ') { if (run) ++stats[i].words; run = 0; }
                    else { ++run; ++stats[i].letters; if (run > stats[i].longest) stats[i].longest = run; }
                }
            });
    }
    for (std::size_t i = 0; i < lines.size(); ++i)
        std::cout << "line " << i + 1 << ": " << stats[i].words << " words, "
                  << stats[i].letters << " letters, longest " << stats[i].longest << '\n';
}
```

**Input:** any number of lines (words are separated by single or multiple spaces).
**Output:** exactly what the C++ program prints. Use `std::thread::scope` so the threads can borrow the
lines; let each thread **return** its statistics instead of writing into a shared vector.

```rust starter
use std::io::BufRead;

fn main() {
    let lines: Vec<String> = std::io::stdin().lock().lines().map(|l| l.unwrap()).collect();
    for (i, line) in lines.iter().enumerate() {
        // analyse `line` on a scoped thread
        println!("line {}: {} words", i + 1, line.len());
    }
}
```

```rust solution
use std::io::BufRead;
use std::thread;

struct Stats {
    words: usize,
    letters: usize,
    longest: usize,
}

fn analyse(line: &str) -> Stats {
    let words: Vec<&str> = line.split(' ').filter(|w| !w.is_empty()).collect();
    Stats {
        words: words.len(),
        letters: words.iter().map(|w| w.len()).sum(),
        longest: words.iter().map(|w| w.len()).max().unwrap_or(0),
    }
}

fn main() {
    let lines: Vec<String> = std::io::stdin().lock().lines().map(|l| l.unwrap()).collect();
    let stats: Vec<Stats> = thread::scope(|s| {
        let handles: Vec<_> = lines.iter().map(|l| s.spawn(move || analyse(l))).collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });
    for (i, st) in stats.iter().enumerate() {
        println!("line {}: {} words, {} letters, longest {}", i + 1, st.words, st.letters, st.longest);
    }
}
```

```hint
Inside `thread::scope(|s| ...)`, `s.spawn(move || analyse(l))` moves the **reference** `l` into the
closure. Moving a `&String` is fine: the scope guarantees the thread ends before `lines` is dropped.
```

```hint
Collect all the handles first, then join them. Joining inside the same `map` that spawns would run the
threads one after another.
```

```stdin
the quick brown fox
jumps over
```

```expected
line 1: 4 words, 16 letters, longest 5
line 2: 2 words, 9 letters, longest 5
```

```stdin
a  bb   ccc

   x
```

```expected hidden
line 1: 3 words, 6 letters, longest 3
line 2: 0 words, 0 letters, longest 0
line 3: 1 words, 1 letters, longest 1
```

```checks
must thread::scope :: Use std::thread::scope so the threads can borrow the lines.
must \.spawn\( :: Spawn one thread per line.
mustnot Mutex :: Each thread returns its result; no shared state is needed.
```
:::

:::exercise Workers that may panic {hard}
Run a batch of jobs, one thread per job, and report which ones panicked.

**Input:** one job per line:

- `div A B`: `A / B` on `i64` (panics when `B` is 0)
- `fact N`: `N!` as a `u64` computed by repeated multiplication (overflow panics, since overflow checks are on)
- `pow B E`: `B` to the power `E` as an `i64` using `i64::pow` (`E` fits in `u32`; overflow panics)

**Output:** for each job in input order, `job I: VALUE` or `job I: panicked` (I starts at 1), then a final
line `ok X, panicked Y`.

Do **not** pre-check for zero divisors or overflow: let the worker thread panic and detect it through
`join()`. (The panic messages appear on standard error; only standard output is checked.)

```rust starter
use std::io::BufRead;

fn main() {
    for (i, line) in std::io::stdin().lock().lines().enumerate() {
        let line = line.unwrap();
        println!("job {}: {}", i + 1, line);
    }
}
```

```rust solution
use std::io::BufRead;
use std::thread;

fn run(job: &str) -> i128 {
    let p: Vec<&str> = job.split_whitespace().collect();
    match p[0] {
        "div" => {
            let (a, b): (i64, i64) = (p[1].parse().unwrap(), p[2].parse().unwrap());
            (a / b) as i128
        }
        "fact" => {
            let n: u64 = p[1].parse().unwrap();
            let mut f: u64 = 1;
            for k in 1..=n {
                f *= k;
            }
            f as i128
        }
        _ => {
            let (b, e): (i64, u32) = (p[1].parse().unwrap(), p[2].parse().unwrap());
            b.pow(e) as i128
        }
    }
}

fn main() {
    let handles: Vec<_> = std::io::stdin()
        .lock()
        .lines()
        .map(|l| {
            let job = l.unwrap();
            thread::spawn(move || run(&job))
        })
        .collect();
    let (mut ok, mut bad) = (0, 0);
    for (i, h) in handles.into_iter().enumerate() {
        match h.join() {
            Ok(v) => {
                ok += 1;
                println!("job {}: {v}", i + 1);
            }
            Err(_) => {
                bad += 1;
                println!("job {}: panicked", i + 1);
            }
        }
    }
    println!("ok {ok}, panicked {bad}");
}
```

```hint
Make every job return the same type so all handles are `JoinHandle<T>` for one `T`; `i128` can hold every
`i64` and `u64` result.
```

```hint
`match handle.join() { Ok(v) => ..., Err(_) => ... }` distinguishes a normal return from a panic.
```

```stdin
div 17 5
div 1 0
fact 5
pow 2 10
```

```expected
job 1: 3
job 2: panicked
job 3: 120
job 4: 1024
ok 3, panicked 1
```

```stdin
fact 20
fact 21
pow -3 3
```

```expected
job 1: 2432902008176640000
job 2: panicked
job 3: -27
ok 2, panicked 1
```

```stdin
div -9223372036854775808 -1
pow 2 63
pow -2 63
fact 0
div -7 2
```

```expected hidden
job 1: panicked
job 2: panicked
job 3: -9223372036854775808
job 4: 1
job 5: -3
ok 3, panicked 2
```

```checks
must \.join\(\) :: Detect panics through JoinHandle::join.
mustnot checked_ :: Let the workers panic instead of pre-checking with checked_ operations.
mustnot catch_unwind :: Use the thread boundary (join) rather than catch_unwind.
```
:::
