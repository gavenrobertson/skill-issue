---
title: Coroutine Lifetime Pitfalls
summary: What lives in the coroutine frame and what doesn't. Parameters copied versus referenced, dangling references to temporaries, lambda captures that die, this in member coroutines, references into the frame, destroying suspended coroutines, and design rules that prevent all of it.
---

## The core rule

A coroutine's body runs **later** than the call that created it, possibly much later, and possibly
after the caller's stack frame is gone. Everything the body touches must still be alive at that point.
The compiler helps only partly:

| Thing | Where it lives | Safe after the call returns? |
| --- | --- | --- |
| parameters passed **by value** | moved (or copied) into the frame | yes |
| parameters passed **by reference** (`T&`, `const T&`, `T&&`) | the *reference* is copied into the frame, not the object | only if the referent outlives the coroutine |
| views as parameters (`std::string_view`, `std::span`, pointers) | the view is copied, the data is not | only if the data outlives the coroutine |
| locals of the body | in the frame | yes, until the frame is destroyed |
| a lambda's **captures** | in the lambda object, **not** the frame | only if the lambda object outlives the coroutine |
| `this` in a member coroutine | the pointer is in the frame | only if the object outlives the coroutine |

## Watching parameters move into the frame

```cpp run
#include <coroutine>
#include <exception>
#include <iostream>
#include <iterator>
#include <memory>
#include <string>
#include <utility>

template <typename T>
class Generator {
public:
    struct promise_type {
        const T* current = nullptr;
        std::exception_ptr error;
        Generator get_return_object() { return Generator{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        std::suspend_always yield_value(const T& v) noexcept { current = std::addressof(v); return {}; }
        void return_void() noexcept {}
        void unhandled_exception() noexcept { error = std::current_exception(); }
    };
    using handle_type = std::coroutine_handle<promise_type>;
    class iterator {
    public:
        using value_type = T;
        using difference_type = std::ptrdiff_t;
        iterator() = default;
        explicit iterator(handle_type h) : h_(h) {}
        const T& operator*() const { return *h_.promise().current; }
        iterator& operator++() { h_.resume(); check(); return *this; }
        void operator++(int) { ++*this; }
        friend bool operator==(const iterator& it, std::default_sentinel_t) noexcept { return !it.h_ || it.h_.done(); }
        void check() const { if (h_.done() && h_.promise().error) std::rethrow_exception(h_.promise().error); }
    private:
        handle_type h_{};
    };
    explicit Generator(handle_type h) : h_(h) {}
    Generator(Generator&& o) noexcept : h_(std::exchange(o.h_, {})) {}
    ~Generator() { if (h_) h_.destroy(); }
    iterator begin() { h_.resume(); iterator it{h_}; it.check(); return it; }
    std::default_sentinel_t end() const noexcept { return {}; }
private:
    handle_type h_;
};

struct Noisy {
    std::string name;
    explicit Noisy(std::string n) : name(std::move(n)) { std::cout << "  construct " << name << '\n'; }
    Noisy(const Noisy& o) : name(o.name + "'") { std::cout << "  copy -> " << name << '\n'; }
    Noisy(Noisy&& o) noexcept : name(o.name + "*") { std::cout << "  move -> " << name << '\n'; }
    ~Noisy() { std::cout << "  destroy " << name << '\n'; }
};

Generator<int> by_value(Noisy n) {
    std::cout << "  body sees " << n.name << '\n';
    co_yield 1;
}

int main() {
    std::cout << "call\n";
    auto g = by_value(Noisy{"arg"});
    std::cout << "call returned\n";
    for (int x : g) (void)x;
    std::cout << "end of main\n";
}
```

```output
call
  construct arg
  move -> arg*
  destroy arg
call returned
  body sees arg*
end of main
  destroy arg*
```

The argument was **moved into the frame** (`arg*`), and the original was destroyed when the call
expression ended, before the body ever ran. The body works with the frame's copy, which dies with the
frame. If the parameter had been `const Noisy&`, only the reference would have been stored, and the
body would have read the destroyed temporary: undefined behavior.

## Pitfall 1: reference parameters and temporaries

This looks innocent and is a classic bug:

```cpp
Generator<char> chars(const std::string& s) {        // BAD for a lazy coroutine
    for (char c : s) co_yield c;
}

std::string make() { return "hello"; }

for (char c : chars(make())) std::cout << c;          // UB: the temporary string died before the first resume
auto g = chars("literal");                            // UB too: a temporary std::string is created for the call
```

The call creates a temporary `std::string`, binds the reference, creates the frame and suspends
(lazy start), and returns. At the end of the full expression the temporary is destroyed. When the loop
resumes the coroutine, `s` refers to a dead object. The same applies to `std::string_view`,
`std::span`, raw pointers, and iterators passed in: the coroutine only keeps the *view*.

**Rules:**

- Take parameters of lazy coroutines **by value** (`std::string s`, `std::vector<int> v`). Callers who
  want to avoid a copy can `std::move` into it.
- If you must take a reference (a huge object you know outlives the coroutine), make it hard to misuse:
  delete the rvalue overload so temporaries don't compile.

```cpp compile-error
#include <coroutine>
#include <exception>
#include <string>

struct Gen {
    struct promise_type {
        Gen get_return_object() { return {}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        std::suspend_always yield_value(char) noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
};

Gen chars(const std::string& s) { for (char c : s) co_yield c; }
Gen chars(const std::string&&) = delete;     // temporaries are rejected at compile time

int main() {
    chars(std::string("temporary"));         // error: use of deleted function 'Gen chars(const std::string&&)'
}
```

> **Note:** *Eager* coroutines (`initial_suspend` returns `suspend_never`) run up to their first
> suspension during the call, so reading a reference parameter before the first `co_await` is fine;
> reading it *after* is the same bug. Don't build designs that depend on that subtlety.

## Pitfall 2: lambda captures

A lambda's captures are data members of the closure object. A coroutine lambda's body reaches them
through the closure's `this` pointer, which is all that gets stored in the frame. If the closure is a
temporary, the captures die at the end of the statement:

```cpp
auto g = [data = std::vector{1, 2, 3}]() -> Generator<int> {
    for (int x : data) co_yield x;      // reads the closure's member through a dangling this
}();                                    // the closure temporary is destroyed HERE
for (int x : g) ...                     // UB
```

The fix is to pass the state as **parameters** (which are moved into the frame) and leave the capture
list empty:

```cpp
auto make = [](std::vector<int> data) -> Generator<int> {
    for (int x : data) co_yield x;      // data lives in the frame
};
auto g = make(std::vector{1, 2, 3});    // safe
```

(Keeping a named closure alive for as long as the coroutine also works, but it's easy to break during
refactoring. C++23's "deducing this", `[x](this auto self) -> Generator<int>`, lets a lambda take a copy
of itself as a parameter, which also solves it.)

## Pitfall 3: `this` in member coroutines

A member function coroutine stores `this`, not the object:

```cpp
class Sensor {
    std::vector<double> samples_;
public:
    Generator<double> smoothed() const {               // the frame keeps `this`
        for (std::size_t i = 1; i < samples_.size(); ++i)
            co_yield (samples_[i - 1] + samples_[i]) / 2;
    }
};

Generator<double> g = Sensor{load()}.smoothed();      // UB later: the temporary Sensor is gone
```

Either document that the object must outlive the generator, or make the coroutine a free function
(or `static`) taking what it needs by value. For tasks spawned on a scheduler, this is the most common
real-world crash: a job captured `this` of an object that was destroyed before the event loop got around
to resuming it. Production code often uses `std::shared_ptr` (`shared_from_this()`) to keep the object
alive for as long as the job.

## Pitfall 4: references *into* the frame

The generator hands out `const T&` to the yielded object. That reference points **into the frame** and
is only meaningful until the next resume. Holding on to it shows the *next* values, or dangles once the
frame is destroyed:

```cpp run
#include <coroutine>
#include <exception>
#include <iostream>
#include <iterator>
#include <memory>
#include <utility>

template <typename T>
class Generator {
public:
    struct promise_type {
        const T* current = nullptr;
        std::exception_ptr error;
        Generator get_return_object() { return Generator{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        std::suspend_always yield_value(const T& v) noexcept { current = std::addressof(v); return {}; }
        void return_void() noexcept {}
        void unhandled_exception() noexcept { error = std::current_exception(); }
    };
    using handle_type = std::coroutine_handle<promise_type>;
    class iterator {
    public:
        using value_type = T;
        using difference_type = std::ptrdiff_t;
        iterator() = default;
        explicit iterator(handle_type h) : h_(h) {}
        const T& operator*() const { return *h_.promise().current; }
        iterator& operator++() { h_.resume(); check(); return *this; }
        void operator++(int) { ++*this; }
        friend bool operator==(const iterator& it, std::default_sentinel_t) noexcept { return !it.h_ || it.h_.done(); }
        void check() const { if (h_.done() && h_.promise().error) std::rethrow_exception(h_.promise().error); }
    private:
        handle_type h_{};
    };
    explicit Generator(handle_type h) : h_(h) {}
    Generator(Generator&& o) noexcept : h_(std::exchange(o.h_, {})) {}
    ~Generator() { if (h_) h_.destroy(); }
    iterator begin() { h_.resume(); iterator it{h_}; it.check(); return it; }
    std::default_sentinel_t end() const noexcept { return {}; }
private:
    handle_type h_;
};

struct Guard {
    const char* what;
    ~Guard() { std::cout << "  cleanup " << what << '\n'; }
};

Generator<int> counting() {
    Guard g{"counting"};            // a local with a destructor, living in the frame
    for (int i = 0;; ++i) co_yield i;
}

int main() {
    std::cout << "reference into the frame\n";
    {
        auto gen = counting();
        auto it = gen.begin();
        const int& first = *it;     // refers to the loop variable i inside the frame
        std::cout << "  first = " << first << '\n';
        ++it;
        ++it;
        std::cout << "  first = " << first << "  (it followed i)\n";
        int copy = *it;             // copy values you want to keep
        std::cout << "  copy = " << copy << '\n';
    }                               // frame destroyed: `first` would now dangle

    std::cout << "abandoning a generator\n";
    {
        auto gen = counting();
        for (int x : gen) {
            if (x == 2) break;      // suspended forever at co_yield...
        }
        std::cout << "  leaving scope\n";
    }                               // ...until ~Generator destroys the frame: locals are destroyed properly
    std::cout << "done\n";
}
```

```output
reference into the frame
  first = 0
  first = 2  (it followed i)
  copy = 2
  cleanup counting
abandoning a generator
  leaving scope
  cleanup counting
done
```

Two lessons in one program:

- **Copy what you keep.** `const int& first = *it;` is a reference to the frame's `i`. Storing yielded
  references in a container, or returning them from a function, is a bug waiting to happen.
- **Destroying a suspended coroutine is fine and well-defined.** `destroy()` runs the destructors of
  every local that is alive at the current suspension point, in reverse order, just like stack
  unwinding. That's why RAII inside coroutines works even when nobody finishes them. (Code after the
  suspension point, though, never runs, so don't put "must run" cleanup there; put it in a
  destructor.)

## Pitfall 5: handles that outlive frames

- Never `resume()` or `destroy()` a handle whose frame was already destroyed, and never `resume()` a
  coroutine that is `done()`.
- A scheduler that stores raw handles must not outlive (or out-run) the owners of those frames. In
  the previous lesson the scheduler **owned** the jobs, which avoids the problem.
- With `final_suspend` returning `suspend_never`, the frame frees itself at the end. Any handle copy
  becomes dangling at that moment, including the one inside your `Task` object. Only use that for
  fire-and-forget coroutines whose handle nobody keeps.

## Pitfall 6: things that don't survive a suspension

- **Locks.** Holding a `std::lock_guard` across `co_await` blocks everyone else for as long as the
  coroutine is suspended, and if a multi-threaded scheduler resumes the coroutine on another thread, it
  unlocks a mutex it doesn't own (undefined behavior). Release locks before suspending.
- **Thread-local state.** After a resume you may be on a different thread, so `thread_local` variables
  and thread IDs can change across a `co_await` in multi-threaded runtimes.
- **References returned by `await_resume`.** If an awaiter returns a reference to its own member, the
  awaiter (a temporary in the `co_await` full expression) is destroyed at the end of that statement.

:::quiz
Which of these lazy generators can be used safely as `for (auto x : f(make_vector())) ...`, where
`make_vector()` returns a `std::vector<int>` by value? (select all that apply)

- [x] `Generator<int> f(std::vector<int> v)`
- [ ] `Generator<int> f(const std::vector<int>& v)`
- [ ] `Generator<int> f(std::span<const int> v)`
- [ ] `Generator<int> f(std::vector<int>&& v)`

Only the by-value parameter is moved into the frame. The reference, the rvalue reference, and the
span all keep pointing at the temporary vector, which is destroyed at the end of the full expression
that created the generator, before the first resume. (The range-for keeps the *generator* alive, not
the vector.)
:::

:::quiz
A generator is abandoned while suspended at a `co_yield` inside a loop, and its owner destroys the
frame. A `std::string` and a `std::ofstream` are locals declared before the loop. What happens to them?

- [ ] Nothing: their destructors never run because the coroutine never finished.
- [x] Their destructors run, in reverse order of construction, during `destroy()`.
- [ ] Undefined behavior: you may not destroy a suspended coroutine.
- [ ] Only the trivially destructible locals are cleaned up.

Destroying a suspended coroutine is like unwinding: every object alive at that suspension point is
destroyed. The file is closed properly.
:::

:::exercise Own your parameters {easy}
Write a generator `words(std::string text)` that yields each word of `text`. Words are separated by one
or more spaces; leading and trailing spaces produce no empty words. Take the parameter **by value**:
`main` calls `words(next_line())`, where `next_line()` returns a temporary, so a reference or a
`std::string_view` parameter would dangle.

`main` prints each word in brackets on one line, followed by ` (N words)`.

**Input:** one line of text.
**Output:** for `  to be   or not ` → `[to][be][or][not] (4 words)`.

```cpp starter
#include <coroutine>
#include <exception>
#include <iostream>
#include <iterator>
#include <memory>
#include <string>
#include <utility>

template <typename T>
class Generator {
public:
    struct promise_type {
        const T* current = nullptr;
        std::exception_ptr error;
        Generator get_return_object() { return Generator{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        std::suspend_always yield_value(const T& v) noexcept { current = std::addressof(v); return {}; }
        void return_void() noexcept {}
        void unhandled_exception() noexcept { error = std::current_exception(); }
    };
    using handle_type = std::coroutine_handle<promise_type>;
    class iterator {
    public:
        using value_type = T;
        using difference_type = std::ptrdiff_t;
        iterator() = default;
        explicit iterator(handle_type h) : h_(h) {}
        const T& operator*() const { return *h_.promise().current; }
        iterator& operator++() { h_.resume(); check(); return *this; }
        void operator++(int) { ++*this; }
        friend bool operator==(const iterator& it, std::default_sentinel_t) noexcept { return !it.h_ || it.h_.done(); }
        void check() const { if (h_.done() && h_.promise().error) std::rethrow_exception(h_.promise().error); }
    private:
        handle_type h_{};
    };
    explicit Generator(handle_type h) : h_(h) {}
    Generator(Generator&& o) noexcept : h_(std::exchange(o.h_, {})) {}
    ~Generator() { if (h_) h_.destroy(); }
    iterator begin() { h_.resume(); iterator it{h_}; it.check(); return it; }
    std::default_sentinel_t end() const noexcept { return {}; }
private:
    handle_type h_;
};

std::string next_line() {
    std::string line;
    std::getline(std::cin, line);
    return line;
}

Generator<std::string> words(std::string text) {
    (void)text;
    co_return;   // TODO
}

int main() {
    int count = 0;
    for (const std::string& w : words(next_line())) {
        std::cout << '[' << w << ']';
        ++count;
    }
    std::cout << " (" << count << " words)\n";
}
```

```cpp solution
#include <coroutine>
#include <exception>
#include <iostream>
#include <iterator>
#include <memory>
#include <string>
#include <utility>

template <typename T>
class Generator {
public:
    struct promise_type {
        const T* current = nullptr;
        std::exception_ptr error;
        Generator get_return_object() { return Generator{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        std::suspend_always yield_value(const T& v) noexcept { current = std::addressof(v); return {}; }
        void return_void() noexcept {}
        void unhandled_exception() noexcept { error = std::current_exception(); }
    };
    using handle_type = std::coroutine_handle<promise_type>;
    class iterator {
    public:
        using value_type = T;
        using difference_type = std::ptrdiff_t;
        iterator() = default;
        explicit iterator(handle_type h) : h_(h) {}
        const T& operator*() const { return *h_.promise().current; }
        iterator& operator++() { h_.resume(); check(); return *this; }
        void operator++(int) { ++*this; }
        friend bool operator==(const iterator& it, std::default_sentinel_t) noexcept { return !it.h_ || it.h_.done(); }
        void check() const { if (h_.done() && h_.promise().error) std::rethrow_exception(h_.promise().error); }
    private:
        handle_type h_{};
    };
    explicit Generator(handle_type h) : h_(h) {}
    Generator(Generator&& o) noexcept : h_(std::exchange(o.h_, {})) {}
    ~Generator() { if (h_) h_.destroy(); }
    iterator begin() { h_.resume(); iterator it{h_}; it.check(); return it; }
    std::default_sentinel_t end() const noexcept { return {}; }
private:
    handle_type h_;
};

std::string next_line() {
    std::string line;
    std::getline(std::cin, line);
    return line;
}

Generator<std::string> words(std::string text) {
    std::string current;
    for (char c : text) {
        if (c == ' ') {
            if (!current.empty()) {
                co_yield current;
                current.clear();
            }
        } else {
            current += c;
        }
    }
    if (!current.empty()) co_yield current;
}

int main() {
    int count = 0;
    for (const std::string& w : words(next_line())) {
        std::cout << '[' << w << ']';
        ++count;
    }
    std::cout << " (" << count << " words)\n";
}
```

```hint
Build the current word in a local `std::string` (it lives in the frame), `co_yield` it when you hit a
space, then clear it. Don't forget the last word when the text doesn't end with a space.
```

```stdin
  to be   or not 
```

```expected
[to][be][or][not] (4 words)
```

```stdin
hello
```

```expected
[hello] (1 words)
```

```stdin
     
```

```expected hidden
 (0 words)
```

```checks
must co_yield :: Yield the words with co_yield.
must words\s*\(\s*std::string\s+\w+\s*\) :: Take the text by value: words(std::string text).
mustnot string_view :: Don't use std::string_view here: it would dangle just like a reference.
```
:::

:::exercise A coroutine lambda without captures {medium}
Lambdas can be coroutines too, but their captures don't live in the frame. Write a coroutine **lambda
with an empty capture list** that takes its inputs as parameters:

```cpp
auto scaled = [](std::vector<long long> values, long long factor) -> Generator<long long> { ... };
```

It yields `value * factor` for each value, but **skips** results whose absolute value is greater than
`limit` (a third parameter). `main` reads the data, calls the lambda with a vector it just built (pass it
with `std::move`), and prints the results separated by spaces, or `none`.

**Input:** `n`, then `n` integers, then `factor` and `limit`.
**Output:** one line. For `4` / `1 -2 30 4` / `3 10`: `3 -6` (90 and 12 exceed 10).

```cpp starter
#include <coroutine>
#include <exception>
#include <iostream>
#include <iterator>
#include <memory>
#include <utility>
#include <vector>

template <typename T>
class Generator {
public:
    struct promise_type {
        const T* current = nullptr;
        std::exception_ptr error;
        Generator get_return_object() { return Generator{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        std::suspend_always yield_value(const T& v) noexcept { current = std::addressof(v); return {}; }
        void return_void() noexcept {}
        void unhandled_exception() noexcept { error = std::current_exception(); }
    };
    using handle_type = std::coroutine_handle<promise_type>;
    class iterator {
    public:
        using value_type = T;
        using difference_type = std::ptrdiff_t;
        iterator() = default;
        explicit iterator(handle_type h) : h_(h) {}
        const T& operator*() const { return *h_.promise().current; }
        iterator& operator++() { h_.resume(); check(); return *this; }
        void operator++(int) { ++*this; }
        friend bool operator==(const iterator& it, std::default_sentinel_t) noexcept { return !it.h_ || it.h_.done(); }
        void check() const { if (h_.done() && h_.promise().error) std::rethrow_exception(h_.promise().error); }
    private:
        handle_type h_{};
    };
    explicit Generator(handle_type h) : h_(h) {}
    Generator(Generator&& o) noexcept : h_(std::exchange(o.h_, {})) {}
    ~Generator() { if (h_) h_.destroy(); }
    iterator begin() { h_.resume(); iterator it{h_}; it.check(); return it; }
    std::default_sentinel_t end() const noexcept { return {}; }
private:
    handle_type h_;
};

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;
    long long factor, limit;
    std::cin >> factor >> limit;
    std::cout << "none\n";
}
```

```cpp solution
#include <coroutine>
#include <exception>
#include <iostream>
#include <iterator>
#include <memory>
#include <utility>
#include <vector>

template <typename T>
class Generator {
public:
    struct promise_type {
        const T* current = nullptr;
        std::exception_ptr error;
        Generator get_return_object() { return Generator{std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_always final_suspend() noexcept { return {}; }
        std::suspend_always yield_value(const T& v) noexcept { current = std::addressof(v); return {}; }
        void return_void() noexcept {}
        void unhandled_exception() noexcept { error = std::current_exception(); }
    };
    using handle_type = std::coroutine_handle<promise_type>;
    class iterator {
    public:
        using value_type = T;
        using difference_type = std::ptrdiff_t;
        iterator() = default;
        explicit iterator(handle_type h) : h_(h) {}
        const T& operator*() const { return *h_.promise().current; }
        iterator& operator++() { h_.resume(); check(); return *this; }
        void operator++(int) { ++*this; }
        friend bool operator==(const iterator& it, std::default_sentinel_t) noexcept { return !it.h_ || it.h_.done(); }
        void check() const { if (h_.done() && h_.promise().error) std::rethrow_exception(h_.promise().error); }
    private:
        handle_type h_{};
    };
    explicit Generator(handle_type h) : h_(h) {}
    Generator(Generator&& o) noexcept : h_(std::exchange(o.h_, {})) {}
    ~Generator() { if (h_) h_.destroy(); }
    iterator begin() { h_.resume(); iterator it{h_}; it.check(); return it; }
    std::default_sentinel_t end() const noexcept { return {}; }
private:
    handle_type h_;
};

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;
    long long factor, limit;
    std::cin >> factor >> limit;

    auto scaled = [](std::vector<long long> values, long long f, long long lim) -> Generator<long long> {
        for (long long x : values) {
            long long r = x * f;
            if (r <= lim && r >= -lim) co_yield r;
        }
    };

    bool first = true;
    for (long long r : scaled(std::move(v), factor, limit)) {
        if (!first) std::cout << ' ';
        std::cout << r;
        first = false;
    }
    std::cout << (first ? "none" : "") << '\n';
}
```

```hint
A coroutine lambda needs an explicit return type: `[](...) -> Generator<long long> { ... }`. With an
empty capture list, everything the body uses comes from its parameters, which live in the frame.
```

```stdin
4
1 -2 30 4
3 10
```

```expected
3 -6
```

```stdin
3
100 200 300
1 5
```

```expected
none
```

```stdin
5
-4 0 4 -5 5
-2 8
```

```expected hidden
8 0 -8
```

```stdin
0
7 7
```

```expected hidden
none
```

```checks
must \[\s*\]\s*\( :: Use a lambda with an empty capture list [](...).
must ->\s*Generator :: Give the lambda the return type Generator<long long>.
must co_yield :: The lambda must co_yield its results.
must std::move :: Move the vector into the coroutine's parameter.
```
:::
