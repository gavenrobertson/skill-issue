---
title: What a Coroutine Really Is
summary: Functions that can suspend and resume. Stackless coroutines, suspension points, the coroutine frame, the three keywords, and driving a coroutine by hand with std::coroutine_handle.
---

## Functions that can pause

An ordinary function (a *subroutine*) has a simple life: it is called, it runs to the end, it returns,
and its local variables are gone. A **coroutine** is a function that can stop part-way through,
hand control back to whoever resumed it, and later **continue from exactly where it stopped**, with
all of its local variables intact.

The Foundations tour showed `std::generator` (C++23) from the outside. This module opens the box. In
C++20 the language gives you only the *machinery*: three keywords and a protocol between the compiler
and a few library-defined types. Every coroutine type (a generator, an async task, a lazy value) is
something **you** (or a library) write on top of that protocol. Once you understand it, coroutine
code stops looking like magic.

## Stackless: what gets saved, and where

C++ coroutines are **stackless**. When a coroutine suspends, it doesn't keep a whole call stack
alive. Instead, the compiler moves everything that must survive the suspension (parameters, locals
that are live across the suspension, the current "position" in the body, and a **promise object**)
into a **coroutine frame**, which is usually allocated on the heap.

```
 caller's stack                 heap
 ┌──────────────┐              ┌───────────────────────────────┐
 │ main()       │  handle ───► │ coroutine frame               │
 │  Resumable r │              │   resume point: #2            │
 └──────────────┘              │   promise object              │
                               │   parameters (copied/moved)   │
                               │   locals alive across co_await│
                               └───────────────────────────────┘
```

Two consequences matter all the time:

- **A coroutine can only suspend in its own body**, at a `co_await` / `co_yield` (a *suspension
  point*). A normal function that the coroutine calls cannot suspend "on its behalf". (Stackful
  coroutines and fibers, such as Boost.Context, can; they keep a separate stack per coroutine, which
  costs more memory.)
- **The frame outlives the call.** When the coroutine first suspends, the call expression returns to
  the caller, but the frame stays alive until someone **destroys** it. Managing that lifetime is
  your job, and it's where most coroutine bugs come from (lesson 5).

The compiler may elide the heap allocation when it can prove the frame doesn't outlive the caller
(HALO, "heap allocation elision optimization"), but you can't rely on it.

## What makes a function a coroutine

There is no `coroutine` keyword. A function becomes a coroutine because its body uses at least one of:

| Keyword | Meaning |
| --- | --- |
| `co_await expr` | possibly suspend until `expr` is "ready", then continue (and maybe get a value) |
| `co_yield expr` | hand out a value and suspend (shorthand for `co_await promise.yield_value(expr)`) |
| `co_return;` / `co_return expr;` | finish the coroutine (optionally with a result) |

Some functions can **never** be coroutines: `main`, constructors, destructors, `constexpr` and
`consteval` functions, functions with C-style varargs (`...`), and functions with a deduced return type
(`auto`). Inside a coroutine, a plain `return` is not allowed; you write `co_return`.

## The return type must know how to be a coroutine

The caller sees a coroutine as a normal function: `Resumable steps();` returns a `Resumable`. The
compiler looks inside the return type for a nested type named **`promise_type`** (formally it asks
`std::coroutine_traits<Resumable>::promise_type`). If there isn't one, you get an error:

```cpp compile-error
#include <coroutine>

int not_a_coroutine_type() {
    co_await std::suspend_always{};   // error: unable to find the promise type for this coroutine
}

int main() { return not_a_coroutine_type(); }
```

The **promise** is an object living inside the frame that customizes the coroutine's behavior. The
minimum it must provide:

| Member | Called when | Purpose |
| --- | --- | --- |
| `get_return_object()` | at the very start | builds the value the caller receives |
| `initial_suspend()` | before the body runs | return `std::suspend_always` to start *lazily*, `std::suspend_never` to run eagerly |
| `final_suspend() noexcept` | after the body finishes | suspend at the end (so the owner can still inspect the frame) or not |
| `return_void()` or `return_value(v)` | on `co_return` | where results go |
| `unhandled_exception()` | when the body throws | store or rethrow the exception |

`std::suspend_always` and `std::suspend_never` (from `<coroutine>`) are the two trivial *awaitables*:
one always suspends, the other never does. Lesson 2 shows how they work.

## std::coroutine_handle: the remote control

`std::coroutine_handle<Promise>` is a non-owning pointer to a coroutine frame. It is what you use to
drive the coroutine from outside:

| Operation | Effect |
| --- | --- |
| `h.resume()` or `h()` | continue running from the last suspension point until the next one |
| `h.done()` | `true` if it is suspended at its **final** suspension point |
| `h.destroy()` | destroy the frame (runs destructors of the live locals, frees memory) |
| `h.promise()` | reference to the promise (only for `coroutine_handle<Promise>`) |
| `coroutine_handle<P>::from_promise(p)` | get the handle back from a promise |
| `std::coroutine_handle<>` | the type-erased version (`coroutine_handle<void>`): resume/done/destroy only |

Because the handle is non-owning, the return type normally **owns** it RAII-style: destroy in the
destructor, delete copying, allow moving. Here is the smallest useful coroutine type, plus a coroutine
that we drive step by step:

```cpp run
#include <coroutine>
#include <exception>
#include <iostream>
#include <utility>

class Resumable {
public:
    struct promise_type {
        Resumable get_return_object() {
            return Resumable{std::coroutine_handle<promise_type>::from_promise(*this)};
        }
        std::suspend_always initial_suspend() noexcept { return {}; }   // start suspended (lazy)
        std::suspend_always final_suspend() noexcept { return {}; }     // stay alive at the end
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };

    explicit Resumable(std::coroutine_handle<promise_type> h) : h_(h) {}
    Resumable(Resumable&& other) noexcept : h_(std::exchange(other.h_, {})) {}
    Resumable(const Resumable&) = delete;
    Resumable& operator=(const Resumable&) = delete;
    ~Resumable() { if (h_) h_.destroy(); }

    void resume() { if (!h_.done()) h_.resume(); }
    bool done() const { return h_.done(); }

private:
    std::coroutine_handle<promise_type> h_;
};

Resumable steps() {
    std::cout << "  step 1\n";
    co_await std::suspend_always{};       // suspension point #1
    std::cout << "  step 2\n";
    co_await std::suspend_always{};       // suspension point #2
    std::cout << "  step 3 (finishing)\n";
}                                         // falling off the end = co_return;

int main() {
    Resumable r = steps();                // nothing printed yet: initial_suspend suspended it
    std::cout << "created\n";
    while (!r.done()) {
        std::cout << "main: resume\n";
        r.resume();
    }
    std::cout << "main: done\n";
}                                         // ~Resumable destroys the frame
```

```output
created
main: resume
  step 1
main: resume
  step 2
main: resume
  step 3 (finishing)
main: done
```

Follow the control flow: calling `steps()` creates the frame, the promise, and the `Resumable`, then
hits the initial suspension and **returns to `main`** without running any of the body. Each
`resume()` runs the body up to the next suspension point. After the last step the coroutine reaches
`final_suspend`, which suspends, so `done()` becomes `true` and the frame still exists until the
destructor calls `destroy()`.

> **Pitfall:** Calling `resume()` on a coroutine that is `done()` (or that was destroyed) is undefined
> behavior. That's why `Resumable::resume` checks first.

## Locals survive suspension

Local variables live in the frame, so their values are preserved between resumes. Here a running
total survives three suspensions:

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

Co running_total(int limit) {
    int total = 0;                              // lives in the frame, not on a stack
    for (int i = 1; i <= limit; ++i) {
        total += i;
        std::cout << "  i=" << i << " total=" << total << '\n';
        co_await std::suspend_always{};
    }
    std::cout << "  finished with " << total << '\n';
}

int main() {
    Co c = running_total(3);
    int resumes = 0;
    while (!c.h.done()) {
        c.h.resume();
        ++resumes;
    }
    std::cout << "resumed " << resumes << " times\n";
}
```

```output
  i=1 total=1
  i=2 total=3
  i=3 total=6
  finished with 6
resumed 4 times
```

Notice the count: three suspensions inside the loop, plus one final resume that leaves the loop and
reaches the final suspension point. **n suspension points executed means n + 1 resumes** when the
coroutine starts lazily. (Getting values *out* of a coroutine cleanly goes through the promise; that's
lesson 2.)

## Eager versus lazy

`initial_suspend` decides whether the body starts running during the call (**eager**,
`std::suspend_never`) or waits for the first `resume()` (**lazy**, `std::suspend_always`). Lazy is the
usual choice for generators and tasks: nothing happens until someone asks, and the caller gets a chance
to set things up (for example, to register a continuation) before the body runs.

```cpp run
#include <coroutine>
#include <exception>
#include <iostream>
#include <utility>

template <typename Initial>
struct Co {
    struct promise_type {
        Co get_return_object() { return Co{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        Initial initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    std::coroutine_handle<promise_type> h;
    explicit Co(std::coroutine_handle<promise_type> handle) : h(handle) {}
    Co(Co&& o) noexcept : h(std::exchange(o.h, {})) {}
    ~Co() { if (h) h.destroy(); }
};

Co<std::suspend_never> eager()  { std::cout << "eager body runs\n"; co_return; }
Co<std::suspend_always> lazy()  { std::cout << "lazy body runs\n";  co_return; }

int main() {
    std::cout << "calling eager\n";
    auto e = eager();
    std::cout << "calling lazy\n";
    auto l = lazy();
    std::cout << "resuming lazy\n";
    l.h.resume();
    std::cout << std::boolalpha << e.h.done() << ' ' << l.h.done() << '\n';
}
```

```output
calling eager
eager body runs
calling lazy
resuming lazy
lazy body runs
true true
```

## final_suspend: why suspend at the end?

If `final_suspend` returns `std::suspend_never`, the frame **destroys itself** as soon as the body
finishes. Then any handle you still hold dangles, and calling `done()` or `destroy()` on it is undefined
behavior. Suspending at the end (`std::suspend_always`) keeps the frame alive so the owner can read
results out of the promise and destroy the frame at a well-defined time. Almost every real coroutine
type suspends finally. `final_suspend` must be `noexcept`: an exception escaping it couldn't be
handled anywhere sensible.

## Common mistakes

- **Forgetting the return type needs a `promise_type`.** Error: *unable to find the promise type for
  this coroutine*.
- **Using `return` in a coroutine.** Error: *a 'return' statement is not allowed in coroutine; did you
  mean 'co_return'?*
- **Leaking the frame.** A raw `coroutine_handle` doesn't destroy anything. Wrap it in an owning type.
- **Resuming a finished coroutine.** Check `done()` first.
- **Flowing off the end of a coroutine whose promise has no `return_void()`.** Undefined behavior,
  exactly like flowing off the end of a non-void function.

```cpp compile-error
#include <coroutine>
#include <exception>

struct R {
    struct promise_type {
        R get_return_object() { return {}; }
        std::suspend_never initial_suspend() noexcept { return {}; }
        std::suspend_never final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
};

R oops() {
    co_await std::suspend_never{};
    return R{};   // error: a 'return' statement is not allowed in coroutine; did you mean 'co_return'?
}

int main() { oops(); }
```

:::quiz
`gen` is a lazy coroutine (`initial_suspend` returns `std::suspend_always`, `final_suspend` returns
`std::suspend_always`) whose body contains a loop that executes `co_await std::suspend_always{}`
exactly 4 times. How many times must you call `resume()` before `done()` becomes `true`?

- [ ] 4
- [x] 5
- [ ] 6
- [ ] 3

The first resume starts the body (it was suspended at the initial suspension point) and runs to the
first `co_await`. Each of the next three resumes runs to the next `co_await`, and the fifth runs from
the last `co_await` to the final suspension point: 4 suspensions + 1.
:::

:::quiz
Which statements about C++20 coroutines are true? (select all that apply)

- [x] The coroutine's live locals are stored in a coroutine frame, usually on the heap.
- [ ] A normal function called by a coroutine can suspend the coroutine.
- [x] Whether a function is a coroutine is decided by its body, not its declaration.
- [x] `std::coroutine_handle` does not own the frame; someone must call `destroy()`.

C++ coroutines are stackless: only the coroutine's own body can contain suspension points. The caller
can't tell from a declaration like `Task f();` whether `f` is implemented as a coroutine.
:::

:::exercise Tick until done {easy}
Write a coroutine `ticker(int n)` that, for `i` from 1 to `n`, prints `tick i` and then suspends with
`co_await std::suspend_always{}`. After the loop it prints `ticker done`.

`main` is already written: it creates the coroutine and, while it isn't done, prints `main` and resumes
it.

**Input:** one integer `n` (`0 <= n <= 20`).
**Output:** the interleaved trace. For `n = 2`:

```
main
tick 1
main
tick 2
main
ticker done
```

```cpp starter
#include <coroutine>
#include <exception>
#include <iostream>
#include <utility>

class Resumable {
public:
    struct promise_type {
        Resumable get_return_object() {
            return Resumable{std::coroutine_handle<promise_type>::from_promise(*this)};
        }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    explicit Resumable(std::coroutine_handle<promise_type> h) : h_(h) {}
    Resumable(Resumable&& other) noexcept : h_(std::exchange(other.h_, {})) {}
    ~Resumable() { if (h_) h_.destroy(); }
    void resume() { if (!h_.done()) h_.resume(); }
    bool done() const { return h_.done(); }
private:
    std::coroutine_handle<promise_type> h_;
};

Resumable ticker(int n) {
    // TODO: print "tick i" and suspend, n times; then print "ticker done"
    (void)n;
    co_return;
}

int main() {
    int n;
    std::cin >> n;
    Resumable r = ticker(n);
    while (!r.done()) {
        std::cout << "main\n";
        r.resume();
    }
}
```

```cpp solution
#include <coroutine>
#include <exception>
#include <iostream>
#include <utility>

class Resumable {
public:
    struct promise_type {
        Resumable get_return_object() {
            return Resumable{std::coroutine_handle<promise_type>::from_promise(*this)};
        }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    explicit Resumable(std::coroutine_handle<promise_type> h) : h_(h) {}
    Resumable(Resumable&& other) noexcept : h_(std::exchange(other.h_, {})) {}
    ~Resumable() { if (h_) h_.destroy(); }
    void resume() { if (!h_.done()) h_.resume(); }
    bool done() const { return h_.done(); }
private:
    std::coroutine_handle<promise_type> h_;
};

Resumable ticker(int n) {
    for (int i = 1; i <= n; ++i) {
        std::cout << "tick " << i << '\n';
        co_await std::suspend_always{};
    }
    std::cout << "ticker done\n";
}

int main() {
    int n;
    std::cin >> n;
    Resumable r = ticker(n);
    while (!r.done()) {
        std::cout << "main\n";
        r.resume();
    }
}
```

```hint
The loop body is two statements: print, then `co_await std::suspend_always{};`. The coroutine
continues right after the `co_await` on the next resume.
```

```stdin
2
```

```expected
main
tick 1
main
tick 2
main
ticker done
```

```stdin
0
```

```expected
main
ticker done
```

```stdin
4
```

```expected hidden
main
tick 1
main
tick 2
main
tick 3
main
tick 4
main
ticker done
```

```checks
must co_await :: Suspend with co_await std::suspend_always{}.
```
:::

:::exercise Two coroutines, one thread {medium}
Run two coroutines **alternately** on one thread. Coroutine `worker(name, n)` prints `name i` for
`i = 1..n`, suspending after each line. `main` must resume `A` then `B`, then `A` then `B`, and so on,
**skipping** a coroutine that is already done, until both are done. Finally print `both done`.

Write both `worker` and the scheduling loop in `main`. Use the `Resumable` type as given.

**Input:** two integers `a` and `b`: the number of steps of worker `A` and worker `B` (each `0..10`).
**Output:** one line per step, then `both done`. For `3 1`:

```
A 1
B 1
A 2
A 3
both done
```

```cpp starter
#include <coroutine>
#include <exception>
#include <iostream>
#include <string>
#include <utility>

class Resumable {
public:
    struct promise_type {
        Resumable get_return_object() {
            return Resumable{std::coroutine_handle<promise_type>::from_promise(*this)};
        }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    explicit Resumable(std::coroutine_handle<promise_type> h) : h_(h) {}
    Resumable(Resumable&& other) noexcept : h_(std::exchange(other.h_, {})) {}
    ~Resumable() { if (h_) h_.destroy(); }
    void resume() { if (!h_.done()) h_.resume(); }
    bool done() const { return h_.done(); }
private:
    std::coroutine_handle<promise_type> h_;
};

// TODO: Resumable worker(std::string name, int n)

int main() {
    int a, b;
    std::cin >> a >> b;
    std::cout << "both done\n";
}
```

```cpp solution
#include <coroutine>
#include <exception>
#include <iostream>
#include <string>
#include <utility>

class Resumable {
public:
    struct promise_type {
        Resumable get_return_object() {
            return Resumable{std::coroutine_handle<promise_type>::from_promise(*this)};
        }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
    explicit Resumable(std::coroutine_handle<promise_type> h) : h_(h) {}
    Resumable(Resumable&& other) noexcept : h_(std::exchange(other.h_, {})) {}
    ~Resumable() { if (h_) h_.destroy(); }
    void resume() { if (!h_.done()) h_.resume(); }
    bool done() const { return h_.done(); }
private:
    std::coroutine_handle<promise_type> h_;
};

Resumable worker(std::string name, int n) {
    for (int i = 1; i <= n; ++i) {
        std::cout << name << ' ' << i << '\n';
        co_await std::suspend_always{};
    }
}

int main() {
    int a, b;
    std::cin >> a >> b;
    Resumable wa = worker("A", a);
    Resumable wb = worker("B", b);
    while (!wa.done() || !wb.done()) {
        wa.resume();
        wb.resume();
    }
    std::cout << "both done\n";
}
```

```hint
Take `name` **by value**: the coroutine starts lazily, and a reference parameter would refer to a
temporary `std::string` that is gone by the time the body runs (lesson 5 explains this trap).
```

```hint
`Resumable::resume()` already ignores finished coroutines, so the loop can be
`while (!wa.done() || !wb.done()) { wa.resume(); wb.resume(); }`.
```

```stdin
3 1
```

```expected
A 1
B 1
A 2
A 3
both done
```

```stdin
0 0
```

```expected
both done
```

```stdin
2 2
```

```expected hidden
A 1
B 1
A 2
B 2
both done
```

```stdin
0 3
```

```expected hidden
B 1
B 2
B 3
both done
```

```checks
must co_await :: Suspend the workers with co_await.
must \.resume\s*\( :: Drive the coroutines with resume().
```
:::
