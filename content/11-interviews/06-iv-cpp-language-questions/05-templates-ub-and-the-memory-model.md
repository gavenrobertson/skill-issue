---
title: Const, ODR, Templates, UB and the Memory Model
summary: The rest of the knowledge round - const correctness and mutable, the meanings of static and inline and the one-definition rule, SFINAE versus concepts, undefined behavior and why the optimizer exploits it, exceptions and noexcept, data races, atomics and memory orders - plus writing optional and a thread-safe bounded queue.
---

This lesson collects the remaining topics that come up in almost every C++ knowledge round. Each section
gives the answer you should be able to say in under a minute, and the detail that the follow-up question
will be about.

## const correctness

- `const T*` (or `T const*`): pointer to const, you can't modify the pointee. `T* const`: const pointer,
  you can't reseat it. Read right to left.
- A **const member function** promises not to change the object's observable state; it can be called on
  const objects and through `const&`. Overload on const to return `const T&` / `T&` (as `operator[]` does).
- `mutable` members (a cache, a mutex) may change inside const functions: **logical** constness rather
  than bitwise.
- Since C++11 the standard library assumes `const` member functions are **safe to call concurrently**. If
  yours mutates a cache, protect it with a mutex (also `mutable`).

## static, inline and the ODR

`static` has three unrelated meanings, a reliable interview question:

| Where | Meaning |
| --- | --- |
| namespace-scope variable or function | **internal linkage**: private to this translation unit (prefer an unnamed namespace) |
| local variable | **static storage duration**: initialized the first time control passes through, **thread-safely** since C++11 ("magic statics"), destroyed at exit |
| class member | one per class, not per object |

The **one-definition rule**: every function and variable used must be defined exactly once in the whole
program, except that inline functions, inline variables (C++17), class definitions and templates may be
defined in several translation units **if all definitions are identical**. `inline` today means "multiple
definitions allowed", not "please inline". Violating the ODR (two different `struct Config` in two `.cpp`
files, a header compiled with different macros) is undefined behavior with **no diagnostic required**: the
linker typically keeps one definition silently. The Systems track's linking module shows this in detail.

## Templates: SFINAE versus concepts

Both let you write "this overload only applies to types with property P". **SFINAE** (substitution
failure is not an error) works by making the signature ill-formed for other types, usually with
`std::enable_if_t`; it works, produces unreadable errors, and can't express "more specialized". **Concepts**
(C++20) state the requirement directly, give readable errors, and overloads constrained by a more specific
concept win (subsumption):

```cpp run
#include <concepts>
#include <iostream>
#include <string>
#include <type_traits>

// C++17 style
template <class T, std::enable_if_t<std::is_integral_v<T>, int> = 0>
std::string kindOld(T) { return "integral"; }
template <class T, std::enable_if_t<!std::is_integral_v<T>, int> = 0>
std::string kindOld(T) { return "other"; }

// C++20 style: the more constrained overload wins, no need to negate conditions
template <class T> std::string kind(T) { return "other"; }
template <std::integral T> std::string kind(T) { return "integral"; }
template <std::signed_integral T> std::string kind(T) { return "signed integral"; }

template <class T>
concept HasSize = requires(const T& t) {
    { t.size() } -> std::convertible_to<std::size_t>;
};

int main() {
    std::cout << kindOld(1) << ", " << kindOld(1.5) << '\n';
    std::cout << kind(1) << ", " << kind(1u) << ", " << kind(1.5) << '\n';
    std::cout << std::boolalpha << HasSize<std::string> << ' ' << HasSize<int> << '\n';
}
```

```output
integral, other
signed integral, integral, other
true false
```

Template code is instantiated where it is used, so its definition must be visible: templates live in
headers (or are explicitly instantiated). That's the answer to "why can't I put my template in a .cpp?"

## Undefined behavior

UB means the standard places **no requirements** on the program: not "it crashes", not "it returns
garbage", nothing. The list to recite: signed integer overflow, out-of-bounds access, dereferencing null or
dangling pointers, use after free, reading an uninitialized variable, data races, violating strict aliasing
(accessing an object through an unrelated pointer type), shifting by a negative amount or by the width or
more, modifying a string literal or a `const` object, flowing off the end of a non-void function, and
infinite loops without side effects.

The follow-up is "why doesn't the compiler just do something reasonable?" Because the optimizer **assumes
UB never happens** and derives facts from it: since `i + 1` can't overflow, `i + 1 > i` is always true; since
`*p` was dereferenced, `p` isn't null, so a later `if (!p)` is dead code. These deductions make normal code
faster, and they make UB-containing code behave in ways no single line explains. Tools: `-fsanitize=address,
undefined`, `-Wall -Wextra`, and evaluating code in a `constexpr` context, where the compiler must reject UB.

## Exceptions and noexcept

- Guarantees: **nothrow** (never throws), **strong** (on failure, state is unchanged), **basic** (on
  failure, invariants hold and nothing leaks). Every function should offer at least basic.
- Throwing out of a `noexcept` function calls `std::terminate`: no unwinding guarantee, no catching.
  Destructors are implicitly `noexcept`, so a destructor that throws during normal destruction
  terminates the program.
- `noexcept` is part of the contract that generic code queries (`std::is_nothrow_move_constructible`), which
  is why `vector` reallocation copies instead of moving without it (lesson 2).
- Cost: on mainstream ABIs, the non-throwing path has zero runtime cost (table-based unwinding); throwing is
  expensive (microseconds). Hence "exceptions for exceptional cases".

## The memory model in two minutes

- Two accesses to the same memory location, at least one a write, from different threads, **not ordered by
  happens-before**, are a **data race**: undefined behavior. `volatile` doesn't help; it's for memory-mapped
  I/O, not threads.
- Happens-before is created by synchronization: unlocking a mutex synchronizes with the next lock of it;
  `thread::join` and starting a thread synchronize; and a **release** store to an atomic synchronizes with an
  **acquire** load that reads the stored value.
- `std::atomic<T>` operations are never data races. The memory order says what **other** memory they order:
  `seq_cst` (default; one total order of all seq_cst operations), `acquire`/`release` (pairwise
  publication), `relaxed` (atomicity only: counters, statistics).

```cpp run
#include <atomic>
#include <iostream>
#include <thread>

int payload = 0;                     // plain, non-atomic data
std::atomic<bool> ready{false};

int main() {
    std::thread producer([] {
        payload = 42;                                      // 1. write the data
        ready.store(true, std::memory_order_release);      // 2. publish
    });
    std::thread consumer([] {
        while (!ready.load(std::memory_order_acquire)) {}  // 3. wait for the flag
        std::cout << "payload " << payload << '\n';        // 4. guaranteed to see 42
    });
    producer.join();
    consumer.join();
}
```

```output
payload 42
```

The release store "happens after" write 1, the acquire load that sees `true` synchronizes with it, so
read 4 happens after write 1: no race, and it must print 42. With `relaxed` on both, the program would
have a data race on `payload`. The Systems track's memory-model module goes much further (fences, CAS
loops, lock-free structures).

:::quiz
What does this print with optimizations on (GCC or Clang, `-O2`)?

```cpp
bool check(int x) { return x + 1 > x; }
int main() { std::cout << check(INT_MAX); }
```

- [ ] `0`, because `INT_MAX + 1` wraps to `INT_MIN`
- [x] `1` in practice, and the standard allows anything
- [ ] It doesn't compile
- [ ] It always traps with an overflow error

Signed overflow is UB, so the compiler may assume `x + 1 > x` always holds and fold `check` to `return
true;`. With `-fsanitize=undefined` you get a runtime report instead.
:::

:::quiz
Which statements about a function-local `static` variable are true? (Select all.)

- [x] It is initialized the first time control passes through its declaration
- [x] Its initialization is thread-safe since C++11
- [ ] It is initialized before `main` starts, like a global
- [ ] Every call of the function re-initializes it
- [x] It is destroyed after `main` returns

"Magic statics": lazy, thread-safe initialization (the compiler inserts a guard), static storage duration,
destroyed in reverse order of construction at exit. The Meyers singleton relies on exactly this.
:::

:::quiz
Thread A writes `int x = 1;` and then does `flag.store(true, std::memory_order_relaxed);`. Thread B spins
on `flag.load(std::memory_order_relaxed)` until it is true and then reads `x`. Is B guaranteed to read 1?

- [ ] Yes: the flag was set after `x` was written
- [x] No: relaxed operations don't create happens-before, so the read of `x` is a data race
- [ ] Yes on x86, so it is fine in practice
- [ ] Only if `x` is `volatile`

Relaxed atomics are atomic but impose no ordering on other memory. The fix is release on the store and
acquire on the load. (x86 happens to keep this order in hardware, but the **compiler** may still reorder,
and the program has UB either way.)
:::

:::exercise Concept-based describe {easy}
Write a set of `describe` function templates, constrained with concepts, that turn values into text:

- any `std::integral` type except `bool`: `int(N)`; `bool`: `bool(true)` / `bool(false)`
- anything convertible to `std::string_view`: `str("TEXT")`
- a `std::pair`: `pair(A, B)` with both parts described recursively
- any other range (has `begin`/`end`) whose elements are describable: `[A, B, C]` (empty: `[]`)

The harness reads values and calls `describe`; you write the overloads. The checks require a `requires`
clause or a constrained template parameter.

**Input:** lines `int N`, `bool 0|1`, `str WORD`, `vec N v1 ... vN` (a `std::vector<int>`),
`pairs N k1 v1 ...` (a `std::vector<std::pair<std::string, long>>`), `nested` (a fixed
`std::vector<std::vector<int>>`: `{{1, 2}, {}, {3}}`).

**Output:** one description per line.

```cpp starter
#include <iostream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

template <class T>
std::string describe(const T&) {
    return "?";
}

int main() {
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "int") { long long n; std::cin >> n; std::cout << describe(n) << '\n'; }
        else if (kind == "bool") { int b; std::cin >> b; std::cout << describe(b != 0) << '\n'; }
        else if (kind == "str") { std::string s; std::cin >> s; std::cout << describe(s) << '\n'; }
        else if (kind == "vec") {
            int n; std::cin >> n; std::vector<int> v(n);
            for (auto& x : v) std::cin >> x;
            std::cout << describe(v) << '\n';
        } else if (kind == "pairs") {
            int n; std::cin >> n; std::vector<std::pair<std::string, long>> v(n);
            for (auto& [k, x] : v) std::cin >> k >> x;
            std::cout << describe(v) << '\n';
        } else if (kind == "nested") {
            std::vector<std::vector<int>> v{{1, 2}, {}, {3}};
            std::cout << describe(v) << '\n';
        }
    }
}
```

```cpp solution
#include <concepts>
#include <iostream>
#include <ranges>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

template <class T>
concept StringLike = std::convertible_to<const T&, std::string_view>;

template <class T>
concept NonBoolIntegral = std::integral<T> && !std::same_as<T, bool>;

template <class T>
struct IsPair : std::false_type {};
template <class A, class B>
struct IsPair<std::pair<A, B>> : std::true_type {};

std::string describe(bool b) { return b ? "bool(true)" : "bool(false)"; }

template <NonBoolIntegral T>
std::string describe(T n) { return "int(" + std::to_string(n) + ")"; }

template <StringLike T>
std::string describe(const T& s) { return "str(\"" + std::string(std::string_view(s)) + "\")"; }

template <class T>
    requires IsPair<T>::value
std::string describe(const T& p);

template <std::ranges::range R>
    requires(!StringLike<R>)
std::string describe(const R& r);

template <class T>
    requires IsPair<T>::value
std::string describe(const T& p) {
    return "pair(" + describe(p.first) + ", " + describe(p.second) + ")";
}

template <std::ranges::range R>
    requires(!StringLike<R>)
std::string describe(const R& r) {
    std::string out = "[";
    bool first = true;
    for (const auto& x : r) {
        if (!first) out += ", ";
        out += describe(x);
        first = false;
    }
    return out + "]";
}

int main() {
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "int") { long long n; std::cin >> n; std::cout << describe(n) << '\n'; }
        else if (kind == "bool") { int b; std::cin >> b; std::cout << describe(b != 0) << '\n'; }
        else if (kind == "str") { std::string s; std::cin >> s; std::cout << describe(s) << '\n'; }
        else if (kind == "vec") {
            int n; std::cin >> n; std::vector<int> v(n);
            for (auto& x : v) std::cin >> x;
            std::cout << describe(v) << '\n';
        } else if (kind == "pairs") {
            int n; std::cin >> n; std::vector<std::pair<std::string, long>> v(n);
            for (auto& [k, x] : v) std::cin >> k >> x;
            std::cout << describe(v) << '\n';
        } else if (kind == "nested") {
            std::vector<std::vector<int>> v{{1, 2}, {}, {3}};
            std::cout << describe(v) << '\n';
        }
    }
}
```

```hint
A `std::string` is also a range of `char`, so the range overload must exclude string-like types
(`requires (!StringLike<R>)`), or the call is ambiguous.
```

```hint
The pair and range overloads call each other recursively; **declare** both before defining either, so
each is visible inside the other's body. A plain non-template `describe(bool)` beats the templates for
`bool` arguments.
```

```checks
must requires|template\s*<\s*(std::)?\w+\s+T\s*> :: Constrain the overloads with concepts.
```

```stdin
int 42
bool 1
str hello
vec 3 1 2 3
```

```expected
int(42)
bool(true)
str("hello")
[int(1), int(2), int(3)]
```

```stdin
pairs 2 a 1 b -2
nested
vec 0
bool 0
int -7
```

```expected hidden
[pair(str("a"), int(1)), pair(str("b"), int(-2))]
[[int(1), int(2)], [], [int(3)]]
[]
bool(false)
int(-7)
```
:::

:::exercise Optional from scratch {medium}
Implement `Optional<T>`: either empty or holding one `T`, stored **inside** the object (no heap). Use a
suitably aligned byte buffer (`alignas(T) unsigned char buf[sizeof(T)]`) and placement new, plus a flag.

Required: default (empty) constructor, construction from `const T&`, copy and move constructors and
assignments (correct for every combination of empty and engaged, and self-assignment), `emplace(args...)`
(destroys the old value first), `reset()`, `has_value()`, `value()` (throws `BadOptionalAccess` when
empty), `value_or(fallback)`, `operator*`, and a destructor.

`Tracked` logs `+ID` (construct), `cID` (copy), `mID` (move), `-ID` (destroy).

**Input commands** (slots `o0..o4`): `emplace I ID`, `set I ID` (`o[I] = Optional<Tracked>(Tracked(ID))`),
`copy I J`, `move I J`, `reset I`, `get I` (prints `oI = ID` or `oI: bad access`), `or I ID`
(prints `oI or ID = X` using `value_or(Tracked(ID)).id`). At the end it prints `end` and destroys the
slots from 4 down to 0.

```cpp starter
#include <iostream>
#include <stdexcept>
#include <string>
#include <type_traits>
#include <utility>

struct Tracked {
    int id;
    explicit Tracked(int i) : id(i) { std::cout << '+' << id << '\n'; }
    Tracked(const Tracked& o) : id(o.id) { std::cout << 'c' << id << '\n'; }
    Tracked(Tracked&& o) noexcept : id(o.id) { std::cout << 'm' << id << '\n'; }
    Tracked& operator=(const Tracked&) = delete;
    ~Tracked() { std::cout << '-' << id << '\n'; }
};

struct BadOptionalAccess : std::exception {
    const char* what() const noexcept override { return "bad optional access"; }
};

template <class T>
class Optional {
public:
    Optional() = default;
    explicit Optional(const T&) {}
    template <class... Args> void emplace(Args&&...) {}
    void reset() {}
    bool has_value() const { return false; }
    T& value() { throw BadOptionalAccess(); }
    T value_or(T fallback) const { return fallback; }
};

int main() {
    {
        Optional<Tracked> o[5];
        std::string cmd;
        while (std::cin >> cmd) {
            int i, j;
            std::cin >> i;
            if (cmd == "emplace") { std::cin >> j; o[i].emplace(j); }
            else if (cmd == "set") { std::cin >> j; o[i] = Optional<Tracked>(Tracked(j)); }
            else if (cmd == "copy") { std::cin >> j; o[i] = o[j]; }
            else if (cmd == "move") { std::cin >> j; o[i] = std::move(o[j]); }
            else if (cmd == "reset") o[i].reset();
            else if (cmd == "get") {
                try { int id = o[i].value().id; std::cout << 'o' << i << " = " << id << '\n'; }
                catch (const BadOptionalAccess&) { std::cout << 'o' << i << ": bad access\n"; }
            } else if (cmd == "or") {
                std::cin >> j;
                int id = o[i].value_or(Tracked(j)).id;
                std::cout << 'o' << i << " or " << j << " = " << id << '\n';
            }
        }
        std::cout << "end\n";
    }
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <new>
#include <stdexcept>
#include <string>
#include <type_traits>
#include <utility>

struct Tracked {
    int id;
    explicit Tracked(int i) : id(i) { std::cout << '+' << id << '\n'; }
    Tracked(const Tracked& o) : id(o.id) { std::cout << 'c' << id << '\n'; }
    Tracked(Tracked&& o) noexcept : id(o.id) { std::cout << 'm' << id << '\n'; }
    Tracked& operator=(const Tracked&) = delete;
    ~Tracked() { std::cout << '-' << id << '\n'; }
};

struct BadOptionalAccess : std::exception {
    const char* what() const noexcept override { return "bad optional access"; }
};

template <class T>
class Optional {
public:
    Optional() noexcept = default;
    explicit Optional(const T& v) { emplace(v); }
    Optional(const Optional& o) {
        if (o.engaged_) emplace(*o);
    }
    Optional(Optional&& o) noexcept(std::is_nothrow_move_constructible_v<T>) {
        if (o.engaged_) emplace(std::move(*o));
    }
    Optional& operator=(const Optional& o) {
        if (this != &o) {
            if (o.engaged_) emplace(*o);   // T has no assignment here, so destroy + construct
            else reset();
        }
        return *this;
    }
    Optional& operator=(Optional&& o) noexcept(std::is_nothrow_move_constructible_v<T>) {
        if (this != &o) {
            if (o.engaged_) emplace(std::move(*o));
            else reset();
        }
        return *this;
    }
    ~Optional() { reset(); }

    template <class... Args>
    T& emplace(Args&&... args) {
        reset();
        T* p = ::new (static_cast<void*>(buf_)) T(std::forward<Args>(args)...);
        engaged_ = true;           // only after construction succeeded
        return *p;
    }
    void reset() noexcept {
        if (engaged_) {
            ptr()->~T();
            engaged_ = false;
        }
    }
    bool has_value() const noexcept { return engaged_; }
    T& value() {
        if (!engaged_) throw BadOptionalAccess();
        return *ptr();
    }
    T value_or(T fallback) const { return engaged_ ? T(*ptr()) : T(std::move(fallback)); }
    T& operator*() noexcept { return *ptr(); }
    const T& operator*() const noexcept { return *ptr(); }

private:
    T* ptr() noexcept { return std::launder(reinterpret_cast<T*>(buf_)); }
    const T* ptr() const noexcept { return std::launder(reinterpret_cast<const T*>(buf_)); }

    alignas(T) unsigned char buf_[sizeof(T)];
    bool engaged_ = false;
};

int main() {
    {
        Optional<Tracked> o[5];
        std::string cmd;
        while (std::cin >> cmd) {
            int i, j;
            std::cin >> i;
            if (cmd == "emplace") { std::cin >> j; o[i].emplace(j); }
            else if (cmd == "set") { std::cin >> j; o[i] = Optional<Tracked>(Tracked(j)); }
            else if (cmd == "copy") { std::cin >> j; o[i] = o[j]; }
            else if (cmd == "move") { std::cin >> j; o[i] = std::move(o[j]); }
            else if (cmd == "reset") o[i].reset();
            else if (cmd == "get") {
                try { int id = o[i].value().id; std::cout << 'o' << i << " = " << id << '\n'; }
                catch (const BadOptionalAccess&) { std::cout << 'o' << i << ": bad access\n"; }
            } else if (cmd == "or") {
                std::cin >> j;
                int id = o[i].value_or(Tracked(j)).id;
                std::cout << 'o' << i << " or " << j << " = " << id << '\n';
            }
        }
        std::cout << "end\n";
    }
}
```

```hint
Storage: `alignas(T) unsigned char buf_[sizeof(T)]; bool engaged_ = false;`. Construct with
`::new (static_cast<void*>(buf_)) T(std::forward<Args>(args)...)`, destroy with `ptr()->~T()`, and get the
pointer with `std::launder(reinterpret_cast<T*>(buf_))`.
```

```hint
`Tracked` has no assignment operator, so assigning an engaged optional to an engaged optional must
destroy the old value and construct a new one (that is what `emplace` does). Set the flag only after the
constructor returns, so a throwing constructor leaves the optional empty.
```

```hint
A moved-from engaged `Optional` stays **engaged** (holding a moved-from `T`), exactly like
`std::optional`.
```

```checks
mustnot std::optional :: Implement it yourself.
must alignas :: Use an aligned byte buffer.
```

```stdin
emplace 0 1
get 0
get 1
copy 1 0
move 2 1
get 2
reset 0
get 0
or 0 9
or 2 9
```

```expected
+1
o0 = 1
o1: bad access
c1
m1
o2 = 1
-1
o0: bad access
+9
m9
-9
-9
o0 or 9 = 9
+9
c1
-1
-9
o2 or 9 = 1
end
-1
-1
```

```stdin
set 3 5
copy 3 3
move 3 3
get 3
emplace 3 6
copy 4 0
get 4
copy 0 3
reset 3
```

```expected hidden
+5
c5
m5
-5
-5
o3 = 5
-5
+6
o4: bad access
c6
-6
end
-6
```
:::

:::exercise Thread-safe bounded queue {hard}
Implement `BoundedQueue<T>`, the producer-consumer queue interviewers ask for: a fixed capacity, `push`
blocks while the queue is full, `pop` blocks while it is empty, and `close()` wakes everybody: after
closing, `push` returns `false`, and `pop` returns the remaining items and then `std::nullopt`.

Use one `std::mutex` and two `std::condition_variable`s (`notFull`, `notEmpty`), and always wait with a
predicate (spurious wake-ups). The queue also records the largest size it ever reached, so the test can
check that the capacity was respected.

The harness starts `P` producer threads, each pushing the integers `p*N+1 .. p*N+N`, and `C` consumer
threads that pop until `nullopt`, summing what they receive. When all producers have finished it closes the
queue. The printed result doesn't depend on scheduling.

**Input:** lines `capacity P C N`.

**Output:** per line `items X sum S max<=capacity yes|no closed-push false`, where the last field is the
result of one more `push` attempted after closing.

```cpp starter
#include <condition_variable>
#include <deque>
#include <iostream>
#include <mutex>
#include <optional>
#include <thread>
#include <vector>

template <class T>
class BoundedQueue {
public:
    explicit BoundedQueue(std::size_t capacity) : capacity_(capacity) {}
    bool push(T) { return false; }                 // TODO
    std::optional<T> pop() { return std::nullopt; }   // TODO
    void close() {}                                // TODO
    std::size_t maxSize() const { return maxSize_; }

private:
    std::size_t capacity_;
    std::size_t maxSize_ = 0;
    std::deque<T> items_;
};

int main() {
    std::size_t capacity;
    int producers, consumers;
    long long n;
    while (std::cin >> capacity >> producers >> consumers >> n) {
        BoundedQueue<long long> q(capacity);
        std::vector<long long> sums(consumers, 0), counts(consumers, 0);
        std::vector<std::thread> prod, cons;
        for (int c = 0; c < consumers; ++c)
            cons.emplace_back([&, c] {
                while (auto v = q.pop()) { sums[c] += *v; ++counts[c]; }
            });
        for (int p = 0; p < producers; ++p)
            prod.emplace_back([&, p] {
                for (long long i = 1; i <= n; ++i) q.push(p * n + i);
            });
        for (auto& t : prod) t.join();
        q.close();
        for (auto& t : cons) t.join();
        long long sum = 0, items = 0;
        for (int c = 0; c < consumers; ++c) { sum += sums[c]; items += counts[c]; }
        bool late = q.push(-1);
        std::cout << "items " << items << " sum " << sum << " max<=capacity "
                  << (q.maxSize() <= capacity ? "yes" : "no") << " closed-push " << std::boolalpha << late << '\n';
    }
}
```

```cpp solution
#include <condition_variable>
#include <deque>
#include <iostream>
#include <mutex>
#include <optional>
#include <thread>
#include <vector>

template <class T>
class BoundedQueue {
public:
    explicit BoundedQueue(std::size_t capacity) : capacity_(capacity) {}

    bool push(T value) {
        std::unique_lock lock(m_);
        notFull_.wait(lock, [&] { return closed_ || items_.size() < capacity_; });
        if (closed_) return false;
        items_.push_back(std::move(value));
        if (items_.size() > maxSize_) maxSize_ = items_.size();
        lock.unlock();                  // notify without holding the lock: the woken thread can run at once
        notEmpty_.notify_one();
        return true;
    }

    std::optional<T> pop() {
        std::unique_lock lock(m_);
        notEmpty_.wait(lock, [&] { return closed_ || !items_.empty(); });
        if (items_.empty()) return std::nullopt;   // closed and drained
        T value = std::move(items_.front());
        items_.pop_front();
        lock.unlock();
        notFull_.notify_one();
        return value;
    }

    void close() {
        {
            std::lock_guard lock(m_);
            closed_ = true;
        }
        notFull_.notify_all();
        notEmpty_.notify_all();
    }

    std::size_t maxSize() const {
        std::lock_guard lock(m_);
        return maxSize_;
    }

private:
    mutable std::mutex m_;
    std::condition_variable notFull_, notEmpty_;
    std::size_t capacity_;
    std::size_t maxSize_ = 0;
    bool closed_ = false;
    std::deque<T> items_;
};

int main() {
    std::size_t capacity;
    int producers, consumers;
    long long n;
    while (std::cin >> capacity >> producers >> consumers >> n) {
        BoundedQueue<long long> q(capacity);
        std::vector<long long> sums(consumers, 0), counts(consumers, 0);
        std::vector<std::thread> prod, cons;
        for (int c = 0; c < consumers; ++c)
            cons.emplace_back([&, c] {
                while (auto v = q.pop()) { sums[c] += *v; ++counts[c]; }
            });
        for (int p = 0; p < producers; ++p)
            prod.emplace_back([&, p] {
                for (long long i = 1; i <= n; ++i) q.push(p * n + i);
            });
        for (auto& t : prod) t.join();
        q.close();
        for (auto& t : cons) t.join();
        long long sum = 0, items = 0;
        for (int c = 0; c < consumers; ++c) { sum += sums[c]; items += counts[c]; }
        bool late = q.push(-1);
        std::cout << "items " << items << " sum " << sum << " max<=capacity "
                  << (q.maxSize() <= capacity ? "yes" : "no") << " closed-push " << std::boolalpha << late << '\n';
    }
}
```

```hint
`push`: lock, `notFull_.wait(lock, [&]{ return closed_ || items_.size() < capacity_; })`, refuse if closed,
push, record the max size, then `notEmpty_.notify_one()`. `pop` is the mirror image, and returns
`nullopt` only when the queue is closed **and** empty, so no item is lost.
```

```hint
`close()` must wake **all** waiters on both condition variables (`notify_all`), or a consumer blocked on
an empty queue sleeps forever.
```

```checks
must condition_variable :: Block with condition variables.
must wait\s*\(\s*\w+\s*, :: Wait with a predicate.
```

```stdin
4 2 2 1000
1 1 1 100
```

```expected
items 2000 sum 2001000 max<=capacity yes closed-push false
items 100 sum 5050 max<=capacity yes closed-push false
```

```stdin
2 4 3 2500
16 8 8 1000
```

```expected
items 10000 sum 50005000 max<=capacity yes closed-push false
items 8000 sum 32004000 max<=capacity yes closed-push false
```

```stdin
1 3 1 0
3 1 4 5000
```

```expected hidden
items 0 sum 0 max<=capacity yes closed-push false
items 5000 sum 12502500 max<=capacity yes closed-push false
```
:::
