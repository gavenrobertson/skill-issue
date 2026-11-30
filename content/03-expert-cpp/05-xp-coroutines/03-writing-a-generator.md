---
title: Writing Generator<T> From Scratch
summary: Build a complete, range-compatible generator type step by step. Yielding without copies, an iterator plus sentinel, exception propagation, infinite lazy sequences, generator pipelines, recursive generators, and how C++23's std::generator compares.
---

## The goal

We want to write code like this, in C++20, with no library help:

```cpp
Generator<long long> fibonacci() {
    long long a = 0, b = 1;
    while (true) {
        co_yield a;
        long long next = a + b;
        a = b;
        b = next;
    }
}

for (long long x : fibonacci() | std::views::take(10)) std::cout << x << ' ';
```

To get there, `Generator<T>` needs four parts:

1. a **promise** whose `yield_value` makes the yielded value available and suspends,
2. **ownership** of the coroutine frame (RAII: destroy in the destructor, move-only),
3. an **iterator** whose `++` resumes the coroutine and whose `*` reads the current value,
4. a **sentinel** that compares equal to the iterator once the coroutine is done.

## The complete type

```cpp run
#include <coroutine>
#include <exception>
#include <iostream>
#include <iterator>
#include <memory>
#include <ranges>
#include <utility>

template <typename T>
class Generator {
public:
    struct promise_type {
        const T* current = nullptr;          // points at the value being yielded
        std::exception_ptr error;

        Generator get_return_object() {
            return Generator{std::coroutine_handle<promise_type>::from_promise(*this)};
        }
        std::suspend_always initial_suspend() noexcept { return {}; }   // lazy
        std::suspend_always final_suspend() noexcept { return {}; }
        std::suspend_always yield_value(const T& value) noexcept {
            current = std::addressof(value);  // no copy: the value lives in the frame while we're suspended
            return {};
        }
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
        iterator& operator++() {
            h_.resume();
            rethrow_if_failed();
            return *this;
        }
        void operator++(int) { ++*this; }

        friend bool operator==(const iterator& it, std::default_sentinel_t) noexcept {
            return !it.h_ || it.h_.done();
        }

        void rethrow_if_failed() const {
            if (h_.done() && h_.promise().error) std::rethrow_exception(h_.promise().error);
        }

    private:
        handle_type h_{};
    };

    explicit Generator(handle_type h) : h_(h) {}
    Generator(Generator&& other) noexcept : h_(std::exchange(other.h_, {})) {}
    Generator& operator=(Generator&& other) noexcept {
        if (this != &other) {
            if (h_) h_.destroy();
            h_ = std::exchange(other.h_, {});
        }
        return *this;
    }
    Generator(const Generator&) = delete;
    Generator& operator=(const Generator&) = delete;
    ~Generator() { if (h_) h_.destroy(); }

    iterator begin() {
        h_.resume();                         // run to the first co_yield (or the end)
        iterator it{h_};
        it.rethrow_if_failed();
        return it;
    }
    std::default_sentinel_t end() const noexcept { return {}; }

private:
    handle_type h_;
};

static_assert(std::input_iterator<Generator<int>::iterator>);
static_assert(std::ranges::input_range<Generator<int>>);

Generator<long long> fibonacci() {
    long long a = 0, b = 1;
    while (true) {
        co_yield a;
        long long next = a + b;
        a = b;
        b = next;
    }
}

Generator<int> range(int first, int last) {
    for (int i = first; i < last; ++i) co_yield i;
}

int main() {
    for (long long x : fibonacci() | std::views::take(10)) std::cout << x << ' ';
    std::cout << '\n';

    for (int x : range(1, 20) | std::views::filter([](int v) { return v % 3 == 0; })
                              | std::views::transform([](int v) { return v * v; }))
        std::cout << x << ' ';
    std::cout << '\n';

    for (int x : range(5, 5)) std::cout << x << ' ';   // empty: the loop body never runs
    std::cout << "(empty)\n";
}
```

```output
0 1 1 2 3 5 8 13 21 34 
9 36 81 144 225 324 
(empty)
```

Let's go through the design decisions.

### Yielding by pointer

`yield_value` stores a **pointer** to the yielded object instead of copying it. That's safe because of
when things die: when you write `co_yield a;`, `a` is a local in the frame, which is alive while the
coroutine is suspended. When you write `co_yield x * 2;`, the temporary lives until the end of the full
expression containing the `co_yield`, and that full expression doesn't end until the coroutine is
**resumed**. Either way, the consumer reads `*current` while the coroutine is paused, which is exactly
the window in which the object exists.

### The iterator drives the coroutine

- `begin()` resumes once to reach the first `co_yield` (the coroutine started suspended).
- `operator++` resumes to the next `co_yield`.
- `operator*` reads the promise's current value.
- Comparing with the **sentinel** `std::default_sentinel_t` asks "is the coroutine done?". A range whose
  `end()` returns a different type from `begin()` is perfectly fine for range-for since C++17, and the
  C++20 ranges library is built around it.

To be a C++20 `std::input_iterator`, the type needs `value_type`, `difference_type`, a `const`
`operator*`, pre-increment returning `iterator&`, and some post-increment (for input iterators it may
return `void`). The `static_assert`s check that, which is what makes `std::views::take` and friends
accept our generator. (The next module looks at these concepts in depth.)

A generator is a **single-pass** range: once you've moved past a value it's gone, and calling `begin()`
twice would resume the coroutine again. That's what "input range" means.

### Ownership

The generator **owns** the frame: move-only, destroy in the destructor. When you pipe a temporary
generator into `std::views::take`, the view library moves it into an `owning_view`, so the frame lives
as long as the pipeline.

> **Pitfall:** Forgetting `= delete` on the copy operations would let two `Generator`s share one
> handle and both destroy it: a double free. Declaring the move constructor already suppresses the
> implicit copy operations, but spelling it out documents the intent.

### Exceptions

If the body throws, `unhandled_exception` stores it and the coroutine finishes. The iterator notices
the coroutine is done and rethrows in the consumer, at the `++` (or `begin()`) that triggered it:

```cpp
Generator<int> parse_all(std::vector<std::string> words) {
    for (const auto& w : words) co_yield std::stoi(w);   // may throw std::invalid_argument
}

try {
    for (int x : parse_all({"1", "2", "oops", "4"})) std::cout << x << ' ';   // prints 1 2
} catch (const std::invalid_argument&) {
    std::cout << "bad number\n";
}
```

## Laziness you can see

A generator computes **only what is consumed**. Logging inside the body makes it visible:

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
    Generator& operator=(Generator&& o) noexcept { if (this != &o) { if (h_) h_.destroy(); h_ = std::exchange(o.h_, {}); } return *this; }
    ~Generator() { if (h_) h_.destroy(); }
    iterator begin() { h_.resume(); iterator it{h_}; it.check(); return it; }
    std::default_sentinel_t end() const noexcept { return {}; }
private:
    handle_type h_;
};

Generator<int> naturals() {
    for (int i = 1;; ++i) {
        std::cout << "[make " << i << "] ";
        co_yield i;
    }
}

int main() {
    auto g = naturals();
    std::cout << "created\n";
    for (int x : g) {
        std::cout << "use " << x << '\n';
        if (x == 3) break;            // the rest is never computed
    }
}
```

```output
created
[make 1] use 1
[make 2] use 2
[make 3] use 3
```

`naturals()` is infinite, but that's harmless: the frame is simply destroyed, mid-loop, when `g` goes
out of scope.

## Pipelines of generators

A generator can take **another generator by value** and transform it. The input generator is moved into
the new coroutine's frame, so the whole chain owns itself, and values are pulled through one at a time,
from the consumer back to the source. No intermediate container is ever built.

```cpp
template <typename T, typename Pred>
Generator<T> filter(Generator<T> source, Pred keep) {
    for (const T& x : source)
        if (keep(x)) co_yield x;
}

template <typename T, typename F>
Generator<T> map(Generator<T> source, F f) {
    for (const T& x : source) co_yield f(x);
}

template <typename T>
Generator<T> take(Generator<T> source, int n) {
    if (n <= 0) co_return;
    for (const T& x : source) {
        co_yield x;
        if (--n == 0) co_return;     // stop BEFORE pulling another value from the source
    }
}

// primes below 100, squared, first five:
for (long long p : take(map(filter(range(2, 100), is_prime), square), 5)) ...
```

Notice the `take` detail: checking the count **after** yielding, rather than at the top of the loop,
means `take` never asks its source for one extra element. With an expensive (or side-effecting) source
that matters. `std::views::take` has the same property.

## Recursive generators

A generator can loop over another generator and re-yield its values. That makes tree traversals read
naturally:

```cpp
struct Node { int value; std::unique_ptr<Node> left, right; };

Generator<int> inorder(const Node* n) {
    if (!n) co_return;
    for (int x : inorder(n->left.get())) co_yield x;
    co_yield n->value;
    for (int x : inorder(n->right.get())) co_yield x;
}
```

The cost: every value travels up through every level, so a value at depth `d` costs `d` resumes.
For a balanced tree that's fine (`O(log n)` per element); for a degenerate, list-shaped tree it's
`O(n)` per element. C++23's `std::generator` solves this with `co_yield std::ranges::elements_of(inner)`,
which hands control directly to the inner generator.

## C++23 std::generator

C++23 adds `std::generator<Ref, Value = void, Allocator = void>` in `<generator>`. It is what you just
built, plus: a reference type you can choose (`std::generator<const std::string&>`), `elements_of` for
efficient recursion, allocator support, and it is a proper `std::ranges::view`. When your compiler
supports it, prefer it. Hand-rolled generators remain useful on C++20 toolchains and as the model for
other coroutine types: a task is "a generator that yields at most one value, asynchronously".

:::quiz
`take` is written as below. With `source = naturals()` (which logs every value it makes) and `n = 2`,
how many values does `naturals()` make?

```cpp
template <typename T>
Generator<T> take(Generator<T> source, int n) {
    for (const T& x : source) {
        if (n-- == 0) co_return;
        co_yield x;
    }
}
```

- [ ] 2
- [x] 3
- [ ] 4
- [ ] infinitely many

This version checks the count only **after** pulling the next value: it yields 1 and 2, then pulls 3
from the source, sees `n == 0` and stops. That third element is wasted work, and for a source with side
effects (reading input, logging) it is a visible bug. Checking right after the `co_yield` fixes it.
:::

:::quiz
Why is it safe for `yield_value(const T& v)` to store `&v` even when the coroutine does
`co_yield a + b;` (a temporary)?

- [ ] Temporaries in coroutines are always heap allocated forever.
- [x] The temporary lives until the end of the full expression, which only ends after the coroutine is resumed.
- [ ] It isn't safe; the generator must copy the value.
- [ ] The compiler converts the temporary into a static variable.

The full expression containing `co_yield` spans the suspension, so the temporary is destroyed only
after the consumer has read it and resumed the coroutine.
:::

:::exercise Countdown generator {easy}
Using the `Generator<T>` provided, write `countdown(int n)` that yields `n, n-1, ..., 1` (nothing if
`n <= 0`). `main` prints every value followed by a space, then `liftoff`.

**Input:** one integer `n`.
**Output:** the values and `liftoff` on one line. For `3`: `3 2 1 liftoff`.

```cpp starter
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

Generator<int> countdown(int n) {
    (void)n;
    co_return;   // TODO: co_yield n, n-1, ..., 1
}

int main() {
    int n;
    std::cin >> n;
    for (int x : countdown(n)) std::cout << x << ' ';
    std::cout << "liftoff\n";
}
```

```cpp solution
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

Generator<int> countdown(int n) {
    for (int i = n; i >= 1; --i) co_yield i;
}

int main() {
    int n;
    std::cin >> n;
    for (int x : countdown(n)) std::cout << x << ' ';
    std::cout << "liftoff\n";
}
```

```hint
`for (int i = n; i >= 1; --i) co_yield i;` is the whole body.
```

```stdin
3
```

```expected
3 2 1 liftoff
```

```stdin
0
```

```expected
liftoff
```

```stdin
-4
```

```expected hidden
liftoff
```

```checks
must co_yield :: Produce the values with co_yield.
```
:::

:::exercise Collatz with views {medium}
The **Collatz sequence** of `n` repeats: if `n` is even, `n = n / 2`, otherwise `n = 3n + 1`, until it
reaches `1`. Write a generator `collatz(long long n)` that yields every term **including** the starting
value and the final `1` (for `n = 1` it yields just `1`).

Then, in `main`, read `n` and `k` and print:

1. the first `k` terms, separated by spaces (all of them if there are fewer than `k`), using
   `std::views::take` on the generator,
2. on a second line, `length L` where `L` is the total number of terms (iterate a **fresh**
   generator: a generator is single-pass).

**Input:** `n k` with `1 <= n <= 10^9`, `0 <= k`.
**Output:** two lines. For `6 4`:

```
6 3 10 5
length 9
```

```cpp starter
#include <coroutine>
#include <exception>
#include <iostream>
#include <iterator>
#include <memory>
#include <ranges>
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
    Generator& operator=(Generator&& o) noexcept { if (this != &o) { if (h_) h_.destroy(); h_ = std::exchange(o.h_, {}); } return *this; }
    ~Generator() { if (h_) h_.destroy(); }
    iterator begin() { h_.resume(); iterator it{h_}; it.check(); return it; }
    std::default_sentinel_t end() const noexcept { return {}; }
private:
    handle_type h_;
};

// TODO: Generator<long long> collatz(long long n)

int main() {
    long long n;
    int k;
    std::cin >> n >> k;
}
```

```cpp solution
#include <coroutine>
#include <exception>
#include <iostream>
#include <iterator>
#include <memory>
#include <ranges>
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
    Generator& operator=(Generator&& o) noexcept { if (this != &o) { if (h_) h_.destroy(); h_ = std::exchange(o.h_, {}); } return *this; }
    ~Generator() { if (h_) h_.destroy(); }
    iterator begin() { h_.resume(); iterator it{h_}; it.check(); return it; }
    std::default_sentinel_t end() const noexcept { return {}; }
private:
    handle_type h_;
};

Generator<long long> collatz(long long n) {
    while (true) {
        co_yield n;
        if (n == 1) co_return;
        n = (n % 2 == 0) ? n / 2 : 3 * n + 1;
    }
}

int main() {
    long long n;
    int k;
    std::cin >> n >> k;

    bool first = true;
    for (long long x : collatz(n) | std::views::take(k)) {
        if (!first) std::cout << ' ';
        std::cout << x;
        first = false;
    }
    std::cout << '\n';

    long long length = 0;
    for ([[maybe_unused]] long long x : collatz(n)) ++length;
    std::cout << "length " << length << '\n';
}
```

```hint
Yield first, then check for `1`, then step: that way both the start and the final `1` are produced,
and `n = 1` yields exactly one term.
```

```hint
`collatz(n) | std::views::take(k)` works because the generator is an input range. For the length,
loop over a second `collatz(n)` and count.
```

```stdin
6 4
```

```expected
6 3 10 5
length 9
```

```stdin
1 5
```

```expected
1
length 1
```

```stdin
27 0
```

```expected hidden

length 112
```

```stdin
7 100
```

```expected hidden
7 22 11 34 17 52 26 13 40 20 10 5 16 8 4 2 1
length 17
```

```checks
must co_yield :: Produce the terms with co_yield.
must views::take :: Use std::views::take for the first k terms.
```
:::

:::exercise Generator adaptors {medium}
Write two **generator adaptors**, each taking a `Generator<long long>` **by value**:

- `running_sum(g)` yields the prefix sums of `g`: `x1, x1+x2, x1+x2+x3, ...`
- `every_nth(g, n)` yields the 1st, (n+1)-th, (2n+1)-th, ... values of `g` (indices `0, n, 2n, ...`).

A source `range(a, b)` yielding `a, a+1, ..., b-1` is provided. `main` must print
`every_nth(running_sum(range(a, b)), n)`, values separated by spaces, or `empty` if there are none.

**Input:** `a b n` with `a <= b`, `n >= 1`.
**Output:** one line. For `1 8 3` the prefix sums of `1..7` are `1 3 6 10 15 21 28`, and every 3rd from
the first is `1 10 28`.

```cpp starter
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

Generator<long long> range(long long a, long long b) {
    for (long long i = a; i < b; ++i) co_yield i;
}

// TODO: running_sum and every_nth

int main() {
    long long a, b;
    int n;
    std::cin >> a >> b >> n;
    std::cout << "empty\n";
}
```

```cpp solution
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

Generator<long long> range(long long a, long long b) {
    for (long long i = a; i < b; ++i) co_yield i;
}

Generator<long long> running_sum(Generator<long long> g) {
    long long sum = 0;
    for (long long x : g) {
        sum += x;
        co_yield sum;
    }
}

Generator<long long> every_nth(Generator<long long> g, int n) {
    int index = 0;
    for (long long x : g) {
        if (index % n == 0) co_yield x;
        ++index;
    }
}

int main() {
    long long a, b;
    int n;
    std::cin >> a >> b >> n;
    bool first = true;
    for (long long x : every_nth(running_sum(range(a, b)), n)) {
        if (!first) std::cout << ' ';
        std::cout << x;
        first = false;
    }
    std::cout << (first ? "empty" : "") << '\n';
}
```

```hint
Each adaptor is a coroutine with a range-for over its input: `for (long long x : g) { ...; co_yield ...; }`.
Taking `g` by value moves the source generator into the adaptor's frame, so it lives exactly as long
as needed.
```

```stdin
1 8 3
```

```expected
1 10 28
```

```stdin
5 5 2
```

```expected
empty
```

```stdin
-3 4 1
```

```expected hidden
-3 -5 -6 -6 -5 -3 0
```

```stdin
10 13 5
```

```expected hidden
10
```

```checks
must co_yield :: The adaptors must be coroutines that co_yield.
must running_sum\s*\(\s*Generator :: running_sum must take a Generator by value.
must every_nth\s*\(\s*Generator :: every_nth must take a Generator by value.
```
:::
