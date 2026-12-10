---
title: async/await, Honestly
summary: What async fn really returns, the Future trait and poll, why Rust needs a runtime such as tokio and why none ships with std, C++20 coroutines side by side, and a tiny deterministic executor built from the standard library alone.
---

## Two kinds of concurrency

Threads give you concurrency by asking the operating system to switch between stacks. That costs a few
kilobytes to megabytes of stack per thread and a kernel context switch per switch. For a server holding
10,000 mostly idle connections, that is wasteful.

**async/await** is the other model: many tasks share a few threads, and a task gives up its thread
voluntarily at each `.await` where it would otherwise wait. Rust's version is built from three pieces:

1. **`async fn` / `async { }`** compile into a state machine that implements the `Future` trait.
2. **`Future::poll`** advances that state machine until it either finishes (`Poll::Ready(v)`) or has to wait
   (`Poll::Pending`).
3. An **executor** (a "runtime") decides which futures to poll and when, and a **reactor** wakes them when
   I/O or timers are ready.

Rust's standard library provides 1 and 2 but **not 3**. That is the honest headline: real async Rust needs a
crate such as **tokio** (by far the most used), async-std or smol. This site runs std-only programs, so we
can't use them; instead, this lesson builds a tiny executor to show what they do.

## Futures are lazy

```rust
pub trait Future {
    type Output;
    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output>;
}

pub enum Poll<T> { Ready(T), Pending }
```

Beware the name clash: C++'s `std::future<T>` and Rust's `Future` are different things.

:::compare Same name, different idea
```cpp run
#include <future>
#include <iostream>

int main() {
    // std::future is a handle to a result being computed *elsewhere*:
    // std::launch::async starts a thread right away
    std::future<int> f = std::async(std::launch::async, [] {
        std::cout << "computing on another thread\n";
        return 6 * 7;
    });
    std::cout << f.get() << '\n'; // blocks until the thread is done
}
```

```output
computing on another thread
42
```

```rust run
use std::pin::pin;
use std::task::{Context, Poll, Waker};

fn main() {
    // a Rust Future *is* the computation, and it is inert
    let f = async {
        println!("computing, only when polled");
        6 * 7
    };
    println!("future built, nothing ran");
    let mut f = pin!(f);
    let mut cx = Context::from_waker(Waker::noop());
    if let Poll::Ready(v) = f.as_mut().poll(&mut cx) {
        println!("{v}");
    }
}
```

```output
future built, nothing ran
computing, only when polled
42
```
:::

A C++ `std::future` is a **receiver** for a value some thread is already producing; `get()` blocks. A Rust
`Future` is the **work itself**, a value that does nothing until polled, and polling never blocks: it either
finishes or returns `Pending`. The closest Rust analogue of `std::async` + `std::future` is
`thread::spawn` + `JoinHandle`.

Calling an `async fn` runs **none** of its body: it just builds the state machine. Nothing happens until
someone polls it. C++20 coroutines can be written the same way (a coroutine whose `initial_suspend` returns
`std::suspend_always`), and C++ has no standard executor either (the senders/receivers framework,
`std::execution`, is C++26).

:::compare A lazy computation, resumed by hand
```cpp run
#include <coroutine>
#include <iostream>

struct Task {
    struct promise_type {
        int value = 0;
        Task get_return_object() { return Task{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; } // lazy
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_value(int v) { value = v; }
        void unhandled_exception() {}
    };
    explicit Task(std::coroutine_handle<promise_type> h) : h(h) {}
    Task(const Task&) = delete;
    ~Task() { h.destroy(); }
    std::coroutine_handle<promise_type> h;
};

Task countdown(int n) {
    int total = 0;
    for (int i = n; i > 0; --i) {
        std::cout << "  step " << i << '\n';
        total += i;
        co_await std::suspend_always{}; // give control back
    }
    co_return total;
}

int main() {
    Task t = countdown(3);
    std::cout << "created; nothing ran yet\n";
    int resumes = 0;
    while (!t.h.done()) { t.h.resume(); ++resumes; }
    std::cout << "result " << t.h.promise().value << " after " << resumes << " resumes\n";
}
```

```output
created; nothing ran yet
  step 3
  step 2
  step 1
result 6 after 4 resumes
```

```rust run
use std::future::Future;
use std::pin::{Pin, pin};
use std::task::{Context, Poll, Waker};

struct YieldNow(bool);
impl Future for YieldNow {
    type Output = ();
    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        if self.0 { return Poll::Ready(()); }
        self.0 = true;
        cx.waker().wake_by_ref(); // "poll me again"
        Poll::Pending // give control back
    }
}

async fn countdown(n: i32) -> i32 {
    let mut total = 0;
    for i in (1..=n).rev() {
        println!("  step {i}");
        total += i;
        YieldNow(false).await;
    }
    total
}

fn main() {
    let mut fut = pin!(countdown(3));
    println!("created; nothing ran yet");
    let mut cx = Context::from_waker(Waker::noop());
    let mut polls = 0;
    let result = loop {
        polls += 1;
        if let Poll::Ready(v) = fut.as_mut().poll(&mut cx) { break v; }
    };
    println!("result {result} after {polls} polls");
}
```

```output
created; nothing ran yet
  step 3
  step 2
  step 1
result 6 after 4 polls
```
:::

The two models are close relatives: both compilers turn the function into a state machine whose locals live
across suspension points. The differences:

- **Where the state lives.** A C++ coroutine frame is heap-allocated by default (compilers may elide it).
  A Rust future is an ordinary value whose size is known at compile time; it lives wherever you put it (here,
  on `main`'s stack via `pin!`), and nesting `async fn`s produces one combined state machine.
- **Who drives it.** C++ hands you a `coroutine_handle` and you call `resume()`; awaiters decide where to
  resume. Rust always drives a future through `poll`, and the future reports progress through `Poll`.
- **Library surface.** The C++ program needs a `promise_type` to exist at all. Rust's `async fn` needs
  nothing; the boilerplate is in the executor instead.

### Pin, briefly

A state machine that holds a reference to one of its own locals across an `.await` is **self-referential**:
moving it in memory would leave that reference dangling. `Pin<&mut Self>` is a pointer that promises the
pointee will not move again, which is why `poll` takes `self: Pin<&mut Self>` and why the executor pins the
future before polling it (`pin!` on the stack, or `Box::pin` on the heap). In everyday async code you rarely
write `Pin` yourself; you meet it when you implement `Future` by hand or store futures in collections.

### .await only works inside async

`.await` is a suspension point, so it only exists inside an `async` function or block:

```rust compile-error
async fn fetch() -> u32 {
    7
}

fn main() {
    let v = fetch().await; // main is not async
    println!("{v}");
}
```

```text
error[E0728]: `await` is only allowed inside `async` functions and blocks
```

With tokio you would write `#[tokio::main] async fn main()`, a macro that builds a runtime and calls
`block_on` on your `main`. That attribute is all the "magic" there is.

## Wakers: how a runtime avoids busy polling

Polling every future in a loop, as above, works but burns CPU. The `Context` passed to `poll` carries a
**`Waker`**. A future that returns `Pending` must arrange for `waker.wake()` to be called when it can make
progress (when a socket becomes readable, a timer fires, a channel gets a message). The executor then polls
**only woken tasks**. Here is a complete executor built on that idea, with a ready queue:

```rust run
use std::collections::VecDeque;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, Wake, Waker};

type Task = Pin<Box<dyn Future<Output = ()>>>;

struct TaskWaker {
    id: usize,
    ready: Arc<Mutex<VecDeque<usize>>>,
}
impl Wake for TaskWaker {
    fn wake(self: Arc<Self>) {
        self.ready.lock().unwrap().push_back(self.id); // reschedule this task
    }
}

struct YieldNow(bool);
impl Future for YieldNow {
    type Output = ();
    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        if self.0 {
            return Poll::Ready(());
        }
        self.0 = true;
        cx.waker().wake_by_ref();
        Poll::Pending
    }
}

fn run(tasks: Vec<Task>) {
    let ready = Arc::new(Mutex::new((0..tasks.len()).collect::<VecDeque<_>>()));
    let mut tasks: Vec<Option<Task>> = tasks.into_iter().map(Some).collect();
    loop {
        let Some(id) = ready.lock().unwrap().pop_front() else { break };
        let Some(task) = tasks[id].as_mut() else { continue };
        let waker = Waker::from(Arc::new(TaskWaker { id, ready: Arc::clone(&ready) }));
        if task.as_mut().poll(&mut Context::from_waker(&waker)).is_ready() {
            tasks[id] = None;
        }
    }
}

async fn worker(name: &'static str, steps: u32) {
    for i in 1..=steps {
        println!("{name} step {i}");
        YieldNow(false).await;
    }
    println!("{name} done");
}

fn main() {
    run(vec![Box::pin(worker("a", 2)), Box::pin(worker("b", 3)), Box::pin(worker("c", 1))]);
}
```

```output
a step 1
b step 1
c step 1
a step 2
b step 2
c done
a done
b step 3
b done
```

Everything here is single-threaded and deterministic: the order is fixed by the queue. A real runtime adds:

- a **reactor** that registers sockets and timers with the OS (`epoll`, `kqueue`, IOCP) and calls the right
  wakers when they are ready,
- several worker threads with **work stealing**, which is why tokio's `spawn` requires futures to be
  `Send + 'static` (a task may resume on a different thread),
- async versions of I/O, timers, channels and locks.

> **Pitfall:** In async code, never block the thread: `std::thread::sleep`, blocking file or socket reads,
> or a long computation inside a task stall **every** task on that worker thread. Runtimes provide async
> sleeps and `spawn_blocking` for such work. Likewise, holding a `std::sync::MutexGuard` across an `.await`
> makes the future `!Send` (tokio's `spawn` rejects it at compile time) and invites deadlocks.

## When to use which

| | Threads (`std::thread`) | async (runtime crate) |
| --- | --- | --- |
| good for | CPU-bound work, a handful of concurrent jobs | many concurrent I/O-bound tasks (servers, clients) |
| cost per task | an OS thread and its stack | a heap-allocated state machine, often a few hundred bytes |
| blocking calls | fine | must be avoided or moved to `spawn_blocking` |
| needs | std only | a runtime: tokio, smol, async-std, embassy (embedded) |

Recent additions worth knowing: `async fn` in traits (Rust 1.75) and async closures (`async || { ... }`,
Rust 1.85). A lot of library code is still written with explicit `impl Future` return types from before
those landed.

:::quiz
What does this program print?

```rust
async fn hello() { println!("hello"); }

fn main() {
    let f = hello();
    println!("made a future");
    drop(f);
}
```

- [ ] `hello` then `made a future`
- [x] only `made a future`
- [ ] `made a future` then `hello`
- [ ] nothing: it does not compile without a runtime

Calling an `async fn` only builds the future; its body runs when the future is polled. This one is dropped
without ever being polled (the compiler warns about an unused future only if you don't bind it).
:::

:::quiz
Why does `std` not include an async runtime?

- [x] A runtime involves design choices (threading model, I/O backend, timers, embedded vs server) that the language leaves to libraries
- [ ] Because `async fn` is an unstable feature
- [ ] Because `Future` is defined in the tokio crate
- [ ] Because Rust's futures are executed by the operating system

The `Future` trait and `async`/`.await` are in the language and `core`; executors are libraries. That is how
the same `async fn` code runs on tokio on a server and on embassy on a microcontroller.
:::

:::exercise A hand-written future {easy}
Implement `Future` for `Ticks`, a future that needs to be polled several times before it is ready. Each poll
while `left > 0` decrements `left`, calls `cx.waker().wake_by_ref()`, and returns `Poll::Pending`; once
`left` is 0, it returns `Poll::Ready(label)` where `label` is the stored string.

The given `block_on` polls a future until it is ready and reports how many polls it took.

**Input:** lines `LABEL N`.
**Output:** for each line, `LABEL ready after P polls`.

```rust starter
use std::future::Future;
use std::io::BufRead;
use std::pin::{Pin, pin};
use std::task::{Context, Poll, Waker};

struct Ticks {
    left: u32,
    label: String,
}

impl Future for Ticks {
    type Output = String;
    fn poll(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<String> {
        Poll::Ready(String::new())
    }
}

fn block_on<F: Future>(fut: F) -> (F::Output, u32) {
    let mut fut = pin!(fut);
    let mut cx = Context::from_waker(Waker::noop());
    let mut polls = 0;
    loop {
        polls += 1;
        if let Poll::Ready(v) = fut.as_mut().poll(&mut cx) {
            return (v, polls);
        }
    }
}

fn main() {
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let mut p = line.split_whitespace();
        let label = p.next().unwrap().to_string();
        let left: u32 = p.next().unwrap().parse().unwrap();
        let (out, polls) = block_on(Ticks { left, label });
        println!("{out} ready after {polls} polls");
    }
}
```

```rust solution
use std::future::Future;
use std::io::BufRead;
use std::pin::{Pin, pin};
use std::task::{Context, Poll, Waker};

struct Ticks {
    left: u32,
    label: String,
}

impl Future for Ticks {
    type Output = String;
    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<String> {
        if self.left == 0 {
            return Poll::Ready(std::mem::take(&mut self.label));
        }
        self.left -= 1;
        cx.waker().wake_by_ref();
        Poll::Pending
    }
}

fn block_on<F: Future>(fut: F) -> (F::Output, u32) {
    let mut fut = pin!(fut);
    let mut cx = Context::from_waker(Waker::noop());
    let mut polls = 0;
    loop {
        polls += 1;
        if let Poll::Ready(v) = fut.as_mut().poll(&mut cx) {
            return (v, polls);
        }
    }
}

fn main() {
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let mut p = line.split_whitespace();
        let label = p.next().unwrap().to_string();
        let left: u32 = p.next().unwrap().parse().unwrap();
        let (out, polls) = block_on(Ticks { left, label });
        println!("{out} ready after {polls} polls");
    }
}
```

```hint
To modify fields through `Pin<&mut Self>`, write `mut self: Pin<&mut Self>`. `Ticks` contains nothing
self-referential, so it is `Unpin` and `self.left -= 1` works directly.
```

```hint
`std::mem::take(&mut self.label)` moves the string out, leaving an empty one behind.
```

```stdin
quick 0
slow 3
```

```expected
quick ready after 1 polls
slow ready after 4 polls
```

```stdin
x 10
```

```expected
x ready after 11 polls
```

```checks
must impl\s+Future\s+for\s+Ticks :: Implement Future for Ticks.
must Poll::Pending :: Return Poll::Pending while ticks remain.
must wake_by_ref|\.wake\(\) :: Wake the task before returning Pending.
```
:::

:::exercise Round-robin executor {medium}
Write `run_round_robin`, an executor that polls a list of tasks **in order, one poll each per round**,
dropping each task as soon as it completes, until none remain. Then use it to run one task per input line.

Each task is the given `async fn task(name, steps)`: it prints `NAME k/STEPS` for `k = 1..=STEPS`, yielding
after each line, and finally prints `NAME finished`.

**Input:** lines `NAME STEPS` (STEPS >= 0).
**Output:** the interleaved trace, followed by `rounds: R`, the number of rounds the executor ran (a round
polls every remaining task once; with no tasks, R is 0).

```rust starter
use std::future::Future;
use std::io::BufRead;
use std::pin::Pin;
use std::task::{Context, Poll, Waker};

struct YieldNow(bool);
impl Future for YieldNow {
    type Output = ();
    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        if self.0 {
            return Poll::Ready(());
        }
        self.0 = true;
        cx.waker().wake_by_ref();
        Poll::Pending
    }
}

async fn task(name: String, steps: u32) {
    for k in 1..=steps {
        println!("{name} {k}/{steps}");
        YieldNow(false).await;
    }
    println!("{name} finished");
}

fn run_round_robin(tasks: Vec<Pin<Box<dyn Future<Output = ()>>>>) -> u32 {
    let _cx = Context::from_waker(Waker::noop());
    let _ = tasks;
    0
}

fn main() {
    let mut tasks: Vec<Pin<Box<dyn Future<Output = ()>>>> = Vec::new();
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let mut p = line.split_whitespace();
        let name = p.next().unwrap().to_string();
        let steps: u32 = p.next().unwrap().parse().unwrap();
        tasks.push(Box::pin(task(name, steps)));
    }
    println!("rounds: {}", run_round_robin(tasks));
}
```

```rust solution
use std::future::Future;
use std::io::BufRead;
use std::pin::Pin;
use std::task::{Context, Poll, Waker};

struct YieldNow(bool);
impl Future for YieldNow {
    type Output = ();
    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        if self.0 {
            return Poll::Ready(());
        }
        self.0 = true;
        cx.waker().wake_by_ref();
        Poll::Pending
    }
}

async fn task(name: String, steps: u32) {
    for k in 1..=steps {
        println!("{name} {k}/{steps}");
        YieldNow(false).await;
    }
    println!("{name} finished");
}

fn run_round_robin(mut tasks: Vec<Pin<Box<dyn Future<Output = ()>>>>) -> u32 {
    let mut cx = Context::from_waker(Waker::noop());
    let mut rounds = 0;
    while !tasks.is_empty() {
        rounds += 1;
        tasks.retain_mut(|t| t.as_mut().poll(&mut cx).is_pending());
    }
    rounds
}

fn main() {
    let mut tasks: Vec<Pin<Box<dyn Future<Output = ()>>>> = Vec::new();
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let mut p = line.split_whitespace();
        let name = p.next().unwrap().to_string();
        let steps: u32 = p.next().unwrap().parse().unwrap();
        tasks.push(Box::pin(task(name, steps)));
    }
    println!("rounds: {}", run_round_robin(tasks));
}
```

```hint
`Vec::retain_mut` visits the elements in order and keeps those for which the closure returns `true`:
keep a task while `poll` returns `Pending`.
```

```stdin
web 2
db 1
```

```expected
web 1/2
db 1/1
web 2/2
db finished
web finished
rounds: 3
```

```stdin
idle 0
cron 1
```

```expected hidden
idle finished
cron 1/1
cron finished
rounds: 2
```

```stdin
```

```expected
rounds: 0
```

```checks
must \.poll\( :: Drive the tasks by calling poll.
mustnot thread :: The executor is single-threaded.
```
:::

:::exercise Virtual-time sleeps {hard}
Async runtimes provide timers. Build a tiny one with **virtual time**: a shared clock (`Rc<Cell<u64>>`) that
the executor advances, and a `Sleep` future that is ready once the clock reaches its deadline.

**Executor:** keep the tasks in input order. Repeat: poll every unfinished task once, in order (a task that
completes is removed); then, if tasks remain, advance the clock by 1. Start at time 0.

**Task** (one per input line `NAME D1 D2 ... Dk`, `k >= 0`, each `Di >= 0`): for each `Di` in order, print
`t=NOW NAME waits Di`, then sleep until `NOW + Di` (a sleep of 0 is ready on its first poll), then print
`t=NOW NAME woke`. At the end it prints `t=NOW NAME done` and returns the finish time.

**Output:** the trace, then `finish times: T1 T2 ...` with every task's finish time in **input order**
(collected by your executor; `finish times:` alone if there are no tasks).

```rust starter
use std::io::BufRead;

fn main() {
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        println!("{line}");
    }
    println!("finish times:");
}
```

```rust solution
use std::cell::Cell;
use std::future::Future;
use std::io::BufRead;
use std::pin::Pin;
use std::rc::Rc;
use std::task::{Context, Poll, Waker};

struct Sleep {
    clock: Rc<Cell<u64>>,
    until: u64,
}

impl Future for Sleep {
    type Output = ();
    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        if self.clock.get() >= self.until {
            Poll::Ready(())
        } else {
            cx.waker().wake_by_ref();
            Poll::Pending
        }
    }
}

async fn task(clock: Rc<Cell<u64>>, name: String, delays: Vec<u64>) -> u64 {
    for d in delays {
        println!("t={} {name} waits {d}", clock.get());
        let until = clock.get() + d;
        Sleep { clock: Rc::clone(&clock), until }.await;
        println!("t={} {name} woke", clock.get());
    }
    println!("t={} {name} done", clock.get());
    clock.get()
}

type Task = Pin<Box<dyn Future<Output = u64>>>;

fn run(clock: &Cell<u64>, tasks: Vec<Task>) -> Vec<u64> {
    let mut cx = Context::from_waker(Waker::noop());
    let mut results = vec![0; tasks.len()];
    let mut live: Vec<(usize, Task)> = tasks.into_iter().enumerate().collect();
    loop {
        live.retain_mut(|(i, t)| match t.as_mut().poll(&mut cx) {
            Poll::Ready(v) => {
                results[*i] = v;
                false
            }
            Poll::Pending => true,
        });
        if live.is_empty() {
            return results;
        }
        clock.set(clock.get() + 1);
    }
}

fn main() {
    let clock = Rc::new(Cell::new(0));
    let mut tasks: Vec<Task> = Vec::new();
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let mut p = line.split_whitespace();
        let Some(name) = p.next() else { continue };
        let delays: Vec<u64> = p.map(|t| t.parse().unwrap()).collect();
        tasks.push(Box::pin(task(Rc::clone(&clock), name.to_string(), delays)));
    }
    let results = run(&clock, tasks);
    let shown: Vec<String> = results.iter().map(|r| r.to_string()).collect();
    println!("finish times: {}", shown.join(" ").trim_end());
}
```

```hint
`Sleep` holds a clone of the `Rc<Cell<u64>>` clock and its deadline; `poll` compares `clock.get()` with the
deadline. Single-threaded executors can use `Rc` and `Cell`: nothing needs to be `Send`.
```

```hint
Keep `(index, task)` pairs in the live list so a finished task's result lands in its input position.
```

```stdin
fast 1
slow 2 0
```

```expected
t=0 fast waits 1
t=0 slow waits 2
t=1 fast woke
t=1 fast done
t=2 slow woke
t=2 slow waits 0
t=2 slow woke
t=2 slow done
finish times: 1 2
```

```stdin
a 0 0
b
```

```expected
t=0 a waits 0
t=0 a woke
t=0 a waits 0
t=0 a woke
t=0 a done
t=0 b done
finish times: 0 0
```

```stdin
long 3 1
short 1 1 1
mid 2
```

```expected hidden
t=0 long waits 3
t=0 short waits 1
t=0 mid waits 2
t=1 short woke
t=1 short waits 1
t=2 short woke
t=2 short waits 1
t=2 mid woke
t=2 mid done
t=3 long woke
t=3 long waits 1
t=3 short woke
t=3 short done
t=4 long woke
t=4 long done
finish times: 4 3 2
```

```stdin
```

```expected hidden
finish times:
```

```checks
must impl\s+Future\s+for :: Implement the sleep as a Future.
must \.await :: Await the sleeps inside an async fn.
mustnot thread::sleep :: Time is virtual: never block the thread.
```
:::
