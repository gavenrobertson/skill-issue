---
title: The Promise, the Handle and Awaiters
summary: What the compiler turns a coroutine body into, step by step. The promise_type hooks, co_return and co_yield as promise calls, the awaiter protocol (await_ready, await_suspend, await_resume), conditional suspension, and exceptions.
---

## The coroutine, desugared

When the compiler sees a coroutine body, it rewrites it into roughly the following. This pseudo-code is
the single most useful thing to memorize about C++ coroutines; every coroutine type is just a choice of
what these calls do.

```cpp
ReturnType some_coroutine(Params... params) {
    // 1. allocate the frame (operator new, unless elided), copy/move params into it
    promise_type promise;                          // constructed inside the frame
    ReturnType result = promise.get_return_object();
    // (result is handed back to the caller at the FIRST suspension or at the end)

    co_await promise.initial_suspend();
    try {
        // ... the body you wrote ...
        //   co_return expr;  ==>  promise.return_value(expr); goto final;
        //   co_return;       ==>  promise.return_void();      goto final;
        //   co_yield expr;   ==>  co_await promise.yield_value(expr);
    } catch (...) {
        promise.unhandled_exception();
    }
final:
    co_await promise.final_suspend();              // must be noexcept
    // 2. if we get here (final_suspend didn't suspend): destroy promise, params, free frame
}
```

So a coroutine type controls its behavior entirely through its promise:

- **what the caller gets** (`get_return_object`),
- **whether it starts eagerly or lazily** (`initial_suspend`),
- **where results and yielded values go** (`return_value` / `return_void` / `yield_value`),
- **what happens to exceptions** (`unhandled_exception`),
- **what happens at the end** (`final_suspend`).

A promise must have **either** `return_void` **or** `return_value`, not both. If the promise has a
constructor taking the same parameters as the coroutine, it is called with them (useful for allocators
or for coroutines that are member functions); otherwise the default constructor is used.

## The awaiter protocol

Every `co_await expr` (including the hidden ones around `initial_suspend` and `final_suspend`) turns
into calls on an **awaiter** object:

```cpp
auto&& awaiter = /* expr, possibly transformed (see below) */;
if (!awaiter.await_ready()) {
    // the coroutine is now suspended: its state is saved in the frame
    awaiter.await_suspend(handle_to_this_coroutine);   // may decide what runs next
    // <--- resume point: execution continues here on h.resume()
}
auto value = awaiter.await_resume();                   // the result of the co_await expression
```

| Member | Question it answers |
| --- | --- |
| `bool await_ready()` | "Is the result already available, so we can skip suspending?" |
| `await_suspend(std::coroutine_handle<P> h)` | "We are suspended; what now?" Store `h` somewhere so someone can resume it later. |
| `await_resume()` | "We're running again; what is the value of the `co_await` expression?" |

`await_suspend` can return three kinds of things:

| Return type | Meaning |
| --- | --- |
| `void` | stay suspended; control returns to whoever resumed us |
| `bool` | `true`: stay suspended. `false`: **don't** suspend after all, continue immediately |
| `std::coroutine_handle<>` | stay suspended and **resume that other coroutine** right away (symmetric transfer, lesson 4) |

The two library awaiters are tiny:

```cpp
struct suspend_always {
    constexpr bool await_ready() const noexcept { return false; }
    constexpr void await_suspend(std::coroutine_handle<>) const noexcept {}
    constexpr void await_resume() const noexcept {}
};
struct suspend_never {
    constexpr bool await_ready() const noexcept { return true; }
    constexpr void await_suspend(std::coroutine_handle<>) const noexcept {}
    constexpr void await_resume() const noexcept {}
};
```

## Watching the protocol run

This program logs every promise hook and every awaiter call. Read the output next to the desugared
pseudo-code above:

```cpp run
#include <coroutine>
#include <exception>
#include <iostream>
#include <utility>

struct Traced {
    struct promise_type {
        int result = 0;
        promise_type() { std::cout << "promise constructed\n"; }
        ~promise_type() { std::cout << "promise destroyed\n"; }
        Traced get_return_object() {
            std::cout << "get_return_object\n";
            return Traced{std::coroutine_handle<promise_type>::from_promise(*this)};
        }
        std::suspend_always initial_suspend() noexcept { std::cout << "initial_suspend\n"; return {}; }
        std::suspend_always final_suspend() noexcept { std::cout << "final_suspend\n"; return {}; }
        void return_value(int v) { std::cout << "return_value(" << v << ")\n"; result = v; }
        void unhandled_exception() { std::terminate(); }
    };
    std::coroutine_handle<promise_type> h;
    explicit Traced(std::coroutine_handle<promise_type> handle) : h(handle) {}
    Traced(Traced&& o) noexcept : h(std::exchange(o.h, {})) {}
    ~Traced() { if (h) h.destroy(); }
};

struct LoudAwaiter {
    bool ready;
    bool await_ready() const noexcept {
        std::cout << "  await_ready -> " << std::boolalpha << ready << '\n';
        return ready;
    }
    void await_suspend(std::coroutine_handle<>) const noexcept { std::cout << "  await_suspend\n"; }
    int await_resume() const noexcept { std::cout << "  await_resume\n"; return 10; }
};

Traced compute() {
    std::cout << "body starts\n";
    int a = co_await LoudAwaiter{false};   // really suspends
    int b = co_await LoudAwaiter{true};    // ready: no suspension at all
    co_return a + b;
}

int main() {
    Traced t = compute();
    std::cout << "main: first resume\n";
    t.h.resume();
    std::cout << "main: second resume\n";
    t.h.resume();
    std::cout << "main: result " << t.h.promise().result << '\n';
}
```

```output
promise constructed
get_return_object
initial_suspend
main: first resume
body starts
  await_ready -> false
  await_suspend
main: second resume
  await_resume
  await_ready -> true
  await_resume
return_value(20)
final_suspend
main: result 20
promise destroyed
```

Things to notice:

- `get_return_object` runs **before** `initial_suspend`, so the caller's object exists before any of
  the body runs.
- After `await_suspend` returns (with `void`), `resume()` in `main` **returns**. The next `resume()`
  continues inside the same `co_await`, at `await_resume`.
- The second `co_await` never suspends because `await_ready` said `true`. That's the fast path for
  "the value is already here".
- The result is read through the handle, `t.h.promise().result`, while the coroutine sits at its final
  suspension point. The promise dies with the frame, in `destroy()`.

> **Note:** The awaiter object lives **in the coroutine frame** while the coroutine is suspended
> inside that `co_await`. That's why an awaiter can safely store the handle (or anything else) in a
> member during `await_suspend` and read it in `await_resume`.

## Awaitable versus awaiter

The thing after `co_await` is an **awaitable**; the object with the three methods is the **awaiter**.
Usually they're the same object, but the compiler gets the awaiter in up to two steps:

1. If the promise has a member `await_transform(expr)`, the expression is replaced by
   `promise.await_transform(expr)`. This lets a coroutine type decide what can be awaited inside it
   (for example, a task type could make `co_await 5ms` mean "sleep" or forbid awaiting unknown types).
2. If the result has an `operator co_await()` (member or free), it is called to get the awaiter.

```cpp
struct Ticks { int n; };
struct SleepAwaiter { int n; bool await_ready() const noexcept { return n <= 0; } /* ... */ };
SleepAwaiter operator co_await(Ticks t) { return SleepAwaiter{t.n}; }   // co_await Ticks{3}
```

## co_yield is a call to yield_value

`co_yield expr` is exactly `co_await promise.yield_value(expr)`. The promise stores (or points to) the
value and returns an awaiter, usually `std::suspend_always`, so the coroutine pauses with the value
available for the consumer:

```cpp run
#include <coroutine>
#include <exception>
#include <iostream>
#include <utility>

struct IntStream {
    struct promise_type {
        int current = 0;
        IntStream get_return_object() { return IntStream{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        std::suspend_always yield_value(int v) noexcept { current = v; return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    std::coroutine_handle<promise_type> h;
    explicit IntStream(std::coroutine_handle<promise_type> handle) : h(handle) {}
    IntStream(IntStream&& o) noexcept : h(std::exchange(o.h, {})) {}
    ~IntStream() { if (h) h.destroy(); }

    bool next() { h.resume(); return !h.done(); }   // run to the next co_yield (or the end)
    int value() const { return h.promise().current; }
};

IntStream powers_of_two(int count) {
    int p = 1;
    for (int i = 0; i < count; ++i) {
        co_yield p;            // promise.yield_value(p), then suspend
        p *= 2;
    }
}

int main() {
    IntStream s = powers_of_two(6);
    while (s.next()) std::cout << s.value() << ' ';
    std::cout << '\n';
}
```

```output
1 2 4 8 16 32 
```

That's already a working generator. Lesson 3 turns it into a proper template with iterators so it
works with range-for and `std::views`.

## Conditional suspension: await_suspend returning bool

Sometimes you only know whether to suspend **after** you have the handle, for example when you try to
register it with something that might already be finished. Returning `false` from `await_suspend`
cancels the suspension and the coroutine keeps running. This awaiter suspends only every third time:

```cpp run
#include <coroutine>
#include <exception>
#include <iostream>
#include <utility>

struct Co {
    struct promise_type {
        Co get_return_object() { return Co{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    std::coroutine_handle<promise_type> h;
    explicit Co(std::coroutine_handle<promise_type> handle) : h(handle) {}
    Co(Co&& o) noexcept : h(std::exchange(o.h, {})) {}
    ~Co() { if (h) h.destroy(); }
};

struct EveryThird {
    int& counter;
    bool await_ready() const noexcept { return false; }
    bool await_suspend(std::coroutine_handle<>) noexcept {
        return ++counter % 3 == 0;          // true = suspend, false = keep going
    }
    void await_resume() const noexcept {}
};

Co work(int& counter) {
    for (int i = 1; i <= 7; ++i) {
        std::cout << i << ' ';
        co_await EveryThird{counter};
    }
}

int main() {
    int counter = 0;
    Co c = work(counter);
    while (!c.h.done()) {
        c.h.resume();
        std::cout << "| ";
    }
    std::cout << '\n';
}
```

```output
1 2 3 | 4 5 6 | 7 | 
```

## Exceptions

If the body throws, the exception is caught by the hidden `try` and `promise.unhandled_exception()` runs
inside the `catch`. The usual implementation saves it with `std::current_exception()` and rethrows it
in the consumer, where it can be handled:

```cpp run
#include <coroutine>
#include <exception>
#include <iostream>
#include <stdexcept>
#include <utility>

struct Lazy {
    struct promise_type {
        int value = 0;
        std::exception_ptr error;
        Lazy get_return_object() { return Lazy{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_value(int v) noexcept { value = v; }
        void unhandled_exception() noexcept { error = std::current_exception(); }
    };
    std::coroutine_handle<promise_type> h;
    explicit Lazy(std::coroutine_handle<promise_type> handle) : h(handle) {}
    Lazy(Lazy&& o) noexcept : h(std::exchange(o.h, {})) {}
    ~Lazy() { if (h) h.destroy(); }

    int get() {
        if (!h.done()) h.resume();                       // run the body on first use
        if (h.promise().error) std::rethrow_exception(h.promise().error);
        return h.promise().value;
    }
};

Lazy checked_div(int a, int b) {
    if (b == 0) throw std::domain_error("division by zero");
    co_return a / b;
}

int main() {
    std::cout << checked_div(17, 5).get() << '\n';
    try {
        std::cout << checked_div(1, 0).get() << '\n';
    } catch (const std::exception& e) {
        std::cout << "caught: " << e.what() << '\n';
    }
}
```

```output
3
caught: division by zero
```

The throw happens inside `resume()`, the coroutine reaches its final suspension point with the
exception stored, and `get()` rethrows it in the caller's context.

:::quiz
In what order are these called for a lazy coroutine that is resumed once and runs to `co_return 5;`?

- [ ] `initial_suspend`, `get_return_object`, `return_value`, `final_suspend`
- [x] `get_return_object`, `initial_suspend`, `return_value`, `final_suspend`
- [ ] `get_return_object`, `initial_suspend`, `final_suspend`, `return_value`
- [ ] `get_return_object`, `return_value`, `initial_suspend`, `final_suspend`

The return object is created first (the caller needs something to hold), then the initial suspension
point is reached. `co_return 5;` calls `return_value(5)` and then jumps to the final suspension point.
:::

:::quiz
An awaiter's `await_ready()` returns `false` and its `await_suspend(h)` returns `false`. What happens?

- [ ] The coroutine stays suspended until someone resumes it.
- [x] The coroutine continues immediately and `await_resume()` is called.
- [ ] `await_suspend` is called again.
- [ ] The coroutine is destroyed.

A `bool`-returning `await_suspend` gets the last word: `false` means "don't suspend after all", so
execution continues right away with `await_resume()`.
:::

:::exercise Deliver a result with co_return {easy}
`Lazy` is a lazily started coroutine type that should deliver one `long long` result. Its promise
currently **throws the result away**, and `get()` always returns `0`. Fix it:

- `return_value` must store the value in the promise,
- `get()` must resume the coroutine if it hasn't finished yet, then return the stored value.

Then write the coroutine `digit_sum(long long n)` so that it `co_return`s the sum of the decimal
digits of `n`.

**Input:** one non-negative integer `n` (up to 18 digits).
**Output:** the digit sum, followed by a newline.

```cpp starter
#include <coroutine>
#include <exception>
#include <iostream>
#include <utility>

struct Lazy {
    struct promise_type {
        Lazy get_return_object() { return Lazy{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_value(long long) noexcept {}          // TODO: store it
        void unhandled_exception() { std::terminate(); }
    };
    std::coroutine_handle<promise_type> h;
    explicit Lazy(std::coroutine_handle<promise_type> handle) : h(handle) {}
    Lazy(Lazy&& o) noexcept : h(std::exchange(o.h, {})) {}
    ~Lazy() { if (h) h.destroy(); }

    long long get() { return 0; }                          // TODO
};

Lazy digit_sum(long long n) {
    (void)n;
    co_return 0;                                           // TODO
}

int main() {
    long long n;
    std::cin >> n;
    std::cout << digit_sum(n).get() << '\n';
}
```

```cpp solution
#include <coroutine>
#include <exception>
#include <iostream>
#include <utility>

struct Lazy {
    struct promise_type {
        long long value = 0;
        Lazy get_return_object() { return Lazy{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_value(long long v) noexcept { value = v; }
        void unhandled_exception() { std::terminate(); }
    };
    std::coroutine_handle<promise_type> h;
    explicit Lazy(std::coroutine_handle<promise_type> handle) : h(handle) {}
    Lazy(Lazy&& o) noexcept : h(std::exchange(o.h, {})) {}
    ~Lazy() { if (h) h.destroy(); }

    long long get() {
        if (!h.done()) h.resume();
        return h.promise().value;
    }
};

Lazy digit_sum(long long n) {
    long long sum = 0;
    do {
        sum += n % 10;
        n /= 10;
    } while (n > 0);
    co_return sum;
}

int main() {
    long long n;
    std::cin >> n;
    std::cout << digit_sum(n).get() << '\n';
}
```

```hint
Add a `long long value = 0;` member to `promise_type`, assign it in `return_value`, and read it in
`get()` through `h.promise().value`.
```

```hint
The coroutine is lazy: until somebody calls `h.resume()`, the body hasn't run. `get()` should call
`h.resume()` only if `!h.done()`.
```

```stdin
12345
```

```expected
15
```

```stdin
0
```

```expected
0
```

```stdin
999999999999999999
```

```expected hidden
162
```

```checks
must co_return\s+\w :: Deliver the result with co_return.
must \.promise\s*\(\s*\) :: Read the result through the handle's promise().
```
:::

:::exercise Suspend only on negatives {medium}
Write an awaiter `PauseIf` whose `await_suspend` returns **`bool`**: the coroutine suspends only when
the awaiter's flag is `true`. `await_ready` must always return `false`, so the decision is made in
`await_suspend`.

The coroutine `process(std::vector<int> xs)` prints each number on its own line and then executes
`co_await PauseIf{x < 0}`. `main` is written: it counts resumes and prints `resume k` before each one.

**Input:** `n`, then `n` integers.
**Output:** the trace. For `4` / `5 -1 7 -2`:

```
resume 1
5
-1
resume 2
7
-2
resume 3
```

```cpp starter
#include <coroutine>
#include <exception>
#include <iostream>
#include <utility>
#include <vector>

struct Co {
    struct promise_type {
        Co get_return_object() { return Co{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    std::coroutine_handle<promise_type> h;
    explicit Co(std::coroutine_handle<promise_type> handle) : h(handle) {}
    Co(Co&& o) noexcept : h(std::exchange(o.h, {})) {}
    ~Co() { if (h) h.destroy(); }
};

// TODO: struct PauseIf

Co process(std::vector<int> xs) {
    for (int x : xs) {
        std::cout << x << '\n';
        co_await std::suspend_always{};   // TODO: only pause on negatives
    }
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> xs(n);
    for (int& x : xs) std::cin >> x;
    Co c = process(xs);
    int k = 0;
    while (!c.h.done()) {
        std::cout << "resume " << ++k << '\n';
        c.h.resume();
    }
}
```

```cpp solution
#include <coroutine>
#include <exception>
#include <iostream>
#include <utility>
#include <vector>

struct Co {
    struct promise_type {
        Co get_return_object() { return Co{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    std::coroutine_handle<promise_type> h;
    explicit Co(std::coroutine_handle<promise_type> handle) : h(handle) {}
    Co(Co&& o) noexcept : h(std::exchange(o.h, {})) {}
    ~Co() { if (h) h.destroy(); }
};

struct PauseIf {
    bool pause;
    bool await_ready() const noexcept { return false; }
    bool await_suspend(std::coroutine_handle<>) const noexcept { return pause; }
    void await_resume() const noexcept {}
};

Co process(std::vector<int> xs) {
    for (int x : xs) {
        std::cout << x << '\n';
        co_await PauseIf{x < 0};
    }
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> xs(n);
    for (int& x : xs) std::cin >> x;
    Co c = process(xs);
    int k = 0;
    while (!c.h.done()) {
        std::cout << "resume " << ++k << '\n';
        c.h.resume();
    }
}
```

```hint
`bool await_suspend(std::coroutine_handle<>) const noexcept { return pause; }`: returning `false`
resumes the coroutine immediately, as if it had never suspended.
```

```stdin
4
5 -1 7 -2
```

```expected
resume 1
5
-1
resume 2
7
-2
resume 3
```

```stdin
3
1 2 3
```

```expected
resume 1
1
2
3
```

```stdin
0
```

```expected hidden
resume 1
```

```stdin
3
-1 -2 -3
```

```expected hidden
resume 1
-1
resume 2
-2
resume 3
-3
resume 4
```

```checks
must bool\s+await_suspend :: await_suspend must return bool.
must PauseIf\s*\{ :: Await a PauseIf{...} in the coroutine.
```
:::

:::exercise Feed values in with co_await {medium}
Coroutines can also **receive** values. Build a push-style consumer:

- `Sink::promise_type` already has a member `long long incoming`. `Sink::feed(v)` stores `v` there and
  resumes the coroutine.
- Write an awaiter `NextValue`: it always suspends, remembers the handle it was given in
  `await_suspend(std::coroutine_handle<Sink::promise_type> h)`, and its `await_resume()` returns
  `h.promise().incoming`.
- Write the coroutine `stats()`: forever, `co_await NextValue{}` to get the next number and print
  `count=C sum=S max=M` (running count, sum and maximum).

The `Sink` starts **eagerly** (`initial_suspend` is `std::suspend_never`), so creating it runs the body
up to its first `co_await`.

**Input:** integers until end of input.
**Output:** one line per number. For `3 -5 10`:

```
count=1 sum=3 max=3
count=2 sum=-2 max=3
count=3 sum=8 max=10
```

```cpp starter
#include <coroutine>
#include <exception>
#include <iostream>
#include <utility>

struct Sink {
    struct promise_type {
        long long incoming = 0;
        Sink get_return_object() { return Sink{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_never initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    std::coroutine_handle<promise_type> h;
    explicit Sink(std::coroutine_handle<promise_type> handle) : h(handle) {}
    Sink(Sink&& o) noexcept : h(std::exchange(o.h, {})) {}
    ~Sink() { if (h) h.destroy(); }

    void feed(long long v) {
        if (h.done()) return;
        h.promise().incoming = v;
        h.resume();
    }
};

// TODO: struct NextValue

Sink stats() {
    co_return;   // TODO
}

int main() {
    Sink s = stats();
    long long v;
    while (std::cin >> v) s.feed(v);
}
```

```cpp solution
#include <coroutine>
#include <exception>
#include <iostream>
#include <utility>

struct Sink {
    struct promise_type {
        long long incoming = 0;
        Sink get_return_object() { return Sink{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_never initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    std::coroutine_handle<promise_type> h;
    explicit Sink(std::coroutine_handle<promise_type> handle) : h(handle) {}
    Sink(Sink&& o) noexcept : h(std::exchange(o.h, {})) {}
    ~Sink() { if (h) h.destroy(); }

    void feed(long long v) {
        if (h.done()) return;
        h.promise().incoming = v;
        h.resume();
    }
};

struct NextValue {
    std::coroutine_handle<Sink::promise_type> h{};
    bool await_ready() const noexcept { return false; }
    void await_suspend(std::coroutine_handle<Sink::promise_type> handle) noexcept { h = handle; }
    long long await_resume() const noexcept { return h.promise().incoming; }
};

Sink stats() {
    long long count = 0, sum = 0, max = 0;
    while (true) {
        long long v = co_await NextValue{};
        ++count;
        sum += v;
        if (count == 1 || v > max) max = v;
        std::cout << "count=" << count << " sum=" << sum << " max=" << max << '\n';
    }
}

int main() {
    Sink s = stats();
    long long v;
    while (std::cin >> v) s.feed(v);
}
```

```hint
The awaiter object lives in the coroutine frame while the coroutine is suspended, so storing the handle
in a member during `await_suspend` and reading it in `await_resume` is safe.
```

```hint
Be careful with the first maximum: start from the first value, not from `0`, or all-negative input
prints the wrong maximum.
```

```stdin
3 -5 10
```

```expected
count=1 sum=3 max=3
count=2 sum=-2 max=3
count=3 sum=8 max=10
```

```stdin
-7 -2 -9
```

```expected hidden
count=1 sum=-7 max=-7
count=2 sum=-9 max=-2
count=3 sum=-18 max=-2
```

```stdin
```

```expected hidden
```

```checks
must await_resume :: Write an awaiter with await_resume.
must co_await\s+NextValue :: Receive values with co_await NextValue{}.
```
:::
