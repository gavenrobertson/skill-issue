---
title: const-Correctness, noexcept and Contracts
summary: Make const part of the interface, including const overloads and logical constness with mutable. What noexcept promises, why move operations must be noexcept for containers to use them, conditional noexcept, the Lakos rule, and expressing preconditions with assertions and checking macros.
---

## const is part of the interface

`const` on a member function is a promise to callers: "calling this doesn't change the observable
state of the object". It is also what lets your class be used through `const` references, which is how
most code passes objects around. A class that forgets `const` on its accessors is unusable from any
function taking `const T&`:

```cpp compile-error
#include <string>

class User {
public:
    explicit User(std::string n) : name_(std::move(n)) {}
    const std::string& name() { return name_; }        // forgot const
private:
    std::string name_;
};

std::size_t name_length(const User& u) {
    return u.name().size();   // error: passing 'const User' as 'this' argument discards qualifiers
}

int main() { return static_cast<int>(name_length(User{"ann"})); }
```

Guidelines:

- **Every member function that doesn't modify observable state is `const`.** Decide this when you
  write the function, not when the first `const` caller breaks.
- **Provide `const` and non-`const` overloads** when a function returns access to internals:
  `T& operator[](size_t)` and `const T& operator[](size_t) const`. The `const` one returns `const T&`
  (or a value), so constness propagates to what the caller can reach.
- **Return by value or `const&`, not `&`, from `const` functions.** A `const` function returning a
  non-const reference to a member breaks the promise.
- **Don't `const`-qualify by-value parameters in declarations** (`void f(const int x)` means nothing to
  callers) and don't return `const` values (it disables move from the result).

(C++23's "deducing `this`", `auto&& get(this auto&& self)`, lets one function template replace the
`const`/non-`const` overload pair.)

### Logical constness and mutable

Sometimes a `const` function needs to modify an internal detail that isn't part of the observable
state: a cache, a lazily computed value, a mutex, an access counter. Mark those members `mutable`:

```cpp run
#include <iostream>
#include <numeric>
#include <optional>
#include <vector>

class Series {
public:
    void add(double x) {
        values_.push_back(x);
        cached_mean_.reset();                      // invalidate the cache on every real change
    }
    double mean() const {                          // observably const...
        if (!cached_mean_) {                       // ...but fills a cache on first use
            ++computations_;
            cached_mean_ = values_.empty() ? 0.0
                         : std::accumulate(values_.begin(), values_.end(), 0.0) / static_cast<double>(values_.size());
        }
        return *cached_mean_;
    }
    int computations() const { return computations_; }

private:
    std::vector<double> values_;
    mutable std::optional<double> cached_mean_;    // not part of the observable state
    mutable int computations_ = 0;
};

int main() {
    Series s;
    s.add(2);
    s.add(4);
    const Series& view = s;
    std::cout << view.mean() << ' ' << view.mean() << ' ' << view.mean() << '\n';
    s.add(9);
    std::cout << view.mean() << ", computed " << view.computations() << " times\n";
}
```

```output
3 3 3
5, computed 2 times
```

> **Warning:** `const` member functions are assumed to be safe to call **concurrently** (the standard
> library relies on this for `const` operations). A `mutable` cache breaks that unless it is protected
> by a `mutable std::mutex` or made atomic.

## noexcept: a promise, enforced brutally

`noexcept` on a function says it will not throw. If an exception tries to escape anyway,
`std::terminate()` is called: no unwinding to the caller, no catch block. So `noexcept` is a strong
promise, and in return callers can rely on it:

- **Containers move only if moving is `noexcept`.** When `std::vector` grows, it must keep the strong
  exception guarantee: if relocating an element throws halfway, the old buffer must still be intact.
  With a throwing move constructor that's impossible, so the vector **copies** instead
  (`std::move_if_noexcept`). Forgetting `noexcept` on a move constructor silently turns every
  reallocation into a full copy:

```cpp run
#include <iostream>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

template <bool NoexceptMove>
struct Item {
    static inline int copies = 0, moves = 0;
    std::string data = "payload";
    Item() = default;
    Item(const Item& o) : data(o.data) { ++copies; }
    Item(Item&& o) noexcept(NoexceptMove) : data(std::move(o.data)) { ++moves; }
};

template <bool B>
void grow(const char* label) {
    std::vector<Item<B>> v;
    for (int i = 0; i < 100; ++i) v.emplace_back();      // reallocates several times
    std::cout << label << ": " << Item<B>::copies << " copies, " << Item<B>::moves << " moves\n";
}

template <typename T>
void swap_values(T& a, T& b) noexcept(std::is_nothrow_move_constructible_v<T> &&
                                      std::is_nothrow_move_assignable_v<T>) {
    T tmp = std::move(a);
    a = std::move(b);
    b = std::move(tmp);
}

int main() {
    grow<false>("move may throw  ");
    grow<true>("move is noexcept");

    int x = 1, y = 2;
    std::string s, t;
    std::cout << std::boolalpha << noexcept(swap_values(x, y)) << ' ' << noexcept(swap_values(s, t)) << ' '
              << noexcept(std::declval<std::vector<int>&>().push_back(1)) << '\n';
}
```

```output
move may throw  : 127 copies, 0 moves
move is noexcept: 0 copies, 127 moves
true true false
```

(127 = 1 + 2 + 4 + ... + 64: libstdc++ doubles the capacity, relocating every element each time.)

The second half shows the **`noexcept` operator**, which asks at compile time whether an expression
can throw, and **conditional `noexcept`**: `noexcept(condition)` makes a template exactly as
`noexcept` as the operations it uses. `push_back` can throw (`std::bad_alloc`), so it is not `noexcept`.

### What to mark noexcept

| Mark `noexcept` | Leave it off |
| --- | --- |
| move constructors and move assignment (almost always possible) | functions that allocate or call things that may fail |
| `swap` functions | functions with **preconditions** (narrow contracts), see below |
| destructors (implicitly `noexcept` already) | anything where a future implementation might need to throw |
| simple accessors, `size()`, `empty()`, comparisons that can't fail | virtual functions, unless every override can keep the promise |

`noexcept` is part of the function's type and its contract: removing it later can break callers that
depended on it (for example via `std::is_nothrow_move_constructible`). Adding it later is safe.

### The Lakos rule: narrow contracts aren't noexcept

A function has a **wide contract** if it accepts every input (`size()`, `std::vector::at`), and a
**narrow contract** if some inputs are forbidden (preconditions: `operator[]` requires `i < size()`,
`front()` requires `!empty()`). Calling a narrow-contract function out of contract is a bug, and its
behavior is undefined. The Lakos rule says: **don't mark narrow-contract functions `noexcept`**, even if
the implementation never throws. That keeps the option to build a checking variant that *throws* on a
violated precondition, so a test harness can verify that violations are detected. The standard library
follows the rule (`vector::operator[]` is not `noexcept`; `vector::size()` is).

## Contracts: preconditions, postconditions, invariants

- A **precondition** is what must be true when the function is called (caller's responsibility):
  `index < size()`, "the pointer is not null", "the range is sorted".
- A **postcondition** is what the function guarantees when it returns (callee's responsibility):
  "the result is sorted", "the size grew by one".
- A **class invariant** holds whenever no member function is running: "`size_ <= capacity_`",
  "`denominator_ != 0`".

C++20 has no contract syntax yet (C++26 adds `pre(...)`, `post(...)` and `contract_assert(...)`), so you
express them in documentation and check them with assertions. `assert` from `<cassert>` aborts with the
expression text, file and line, and compiles to nothing when `NDEBUG` is defined (release builds).
Teams usually wrap it in their own macro, so they can choose per build whether a violation aborts,
throws (for tests), or logs:

```cpp run
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

struct ContractViolation : std::logic_error {
    using std::logic_error::logic_error;
};

// Stringize the condition with #cond; __func__ names the enclosing function.
#define EXPECTS(cond)                                                                   \
    do {                                                                                \
        if (!(cond))                                                                    \
            throw ContractViolation(std::string("precondition failed in ") + __func__ + \
                                    ": " #cond);                                        \
    } while (false)

double average(const std::vector<double>& v) {
    EXPECTS(!v.empty());
    double sum = 0;
    for (double x : v) sum += x;
    return sum / static_cast<double>(v.size());
}

int percent(int part, int whole) {
    EXPECTS(whole > 0);
    EXPECTS(part >= 0 && part <= whole);
    return part * 100 / whole;
}

int main() {
    std::cout << average({1, 2, 6}) << '\n';
    std::cout << percent(3, 4) << '\n';
    try {
        percent(5, 4);
    } catch (const ContractViolation& e) {
        std::cout << e.what() << '\n';
    }
    try {
        average({});
    } catch (const ContractViolation& e) {
        std::cout << e.what() << '\n';
    }
}
```

```output
3
75
precondition failed in percent: part >= 0 && part <= whole
precondition failed in average: !v.empty()
```

Macro details that matter:

- **`#cond`** turns the macro argument into a string literal, so the message shows the exact source
  text; adjacent string literals (`": " #cond`) are concatenated by the compiler.
- **`do { ... } while (false)`** makes the macro a single statement that requires a semicolon and
  works correctly inside `if`/`else` without braces.
- **`__func__`** is a predefined variable in every function holding its name. (`<source_location>`'s
  `std::source_location::current()` gives file, line and function in C++20 without macros.)

:::quiz
A class has a move constructor that is **not** `noexcept` (but works fine). What happens when a
`std::vector` of it grows beyond its capacity?

- [ ] The program doesn't compile.
- [ ] `std::terminate` is called if the move throws.
- [x] The vector copies the existing elements into the new buffer (if the type is copyable).
- [ ] The vector moves the elements anyway, because moving is faster.

To keep the strong exception guarantee, `std::vector` uses `std::move_if_noexcept`: a potentially
throwing move is used only when the type can't be copied at all.
:::

:::quiz
Which functions follow the Lakos rule if marked `noexcept`? (select all that apply)

- [x] `std::size_t size() const`
- [ ] `T& operator[](std::size_t i)` with the precondition `i < size()`
- [x] `void swap(Buffer& other)` that exchanges two pointers
- [ ] `const T& front() const` with the precondition `!empty()`

The rule reserves `noexcept` for wide contracts. `operator[]` and `front()` have preconditions, so they
stay without `noexcept`, leaving room for a checked build that throws on violations.
:::

:::exercise Make it const-correct {easy}
This program doesn't compile: `report` takes the sensor by `const&`, but `Sensor`'s read-only member
functions aren't `const`, and `max()` updates a cache. Fix it:

- add `const` to every member function that doesn't change the observable state,
- make the cache members `mutable` so `max()` can stay `const`.

Don't change `report` or `main`.

**Input:** `n`, then `n` readings. **Output:** as printed by `report`.

```cpp starter broken
#include <algorithm>
#include <iostream>
#include <optional>
#include <string>
#include <vector>

class Sensor {
public:
    explicit Sensor(std::string name) : name_(std::move(name)) {}
    void record(int value) {
        readings_.push_back(value);
        cached_max_.reset();
    }
    const std::string& name() { return name_; }
    std::size_t count() { return readings_.size(); }
    int max() {
        if (!cached_max_) {
            ++scans_;
            cached_max_ = readings_.empty() ? 0 : *std::ranges::max_element(readings_);
        }
        return *cached_max_;
    }
    int scans() { return scans_; }
private:
    std::string name_;
    std::vector<int> readings_;
    std::optional<int> cached_max_;
    int scans_ = 0;
};

void report(const Sensor& s) {
    std::cout << s.name() << ": " << s.count() << " readings, max " << s.max()
              << " (max again " << s.max() << ")\n";
}

int main() {
    Sensor s("probe");
    int n;
    std::cin >> n;
    for (int i = 0; i < n; ++i) {
        int v;
        std::cin >> v;
        s.record(v);
    }
    report(s);
    s.record(1000);
    report(s);
    std::cout << "scans: " << s.scans() << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <optional>
#include <string>
#include <vector>

class Sensor {
public:
    explicit Sensor(std::string name) : name_(std::move(name)) {}
    void record(int value) {
        readings_.push_back(value);
        cached_max_.reset();
    }
    const std::string& name() const { return name_; }
    std::size_t count() const { return readings_.size(); }
    int max() const {
        if (!cached_max_) {
            ++scans_;
            cached_max_ = readings_.empty() ? 0 : *std::ranges::max_element(readings_);
        }
        return *cached_max_;
    }
    int scans() const { return scans_; }
private:
    std::string name_;
    std::vector<int> readings_;
    mutable std::optional<int> cached_max_;
    mutable int scans_ = 0;
};

void report(const Sensor& s) {
    std::cout << s.name() << ": " << s.count() << " readings, max " << s.max()
              << " (max again " << s.max() << ")\n";
}

int main() {
    Sensor s("probe");
    int n;
    std::cin >> n;
    for (int i = 0; i < n; ++i) {
        int v;
        std::cin >> v;
        s.record(v);
    }
    report(s);
    s.record(1000);
    report(s);
    std::cout << "scans: " << s.scans() << '\n';
}
```

```hint
The compiler error says *passing 'const Sensor' as 'this' argument discards qualifiers*: add `const`
after the parameter list of `name`, `count`, `max` and `scans`.
```

```hint
Inside a `const` member function every data member is `const`. Declaring `cached_max_` and `scans_` as
`mutable` exempts them.
```

```stdin
3
5 -2 9
```

```expected
probe: 3 readings, max 9 (max again 9)
probe: 4 readings, max 1000 (max again 1000)
scans: 2
```

```stdin
0
```

```expected hidden
probe: 0 readings, max 0 (max again 0)
probe: 1 readings, max 1000 (max again 1000)
scans: 2
```

```checks
must int\s+max\s*\(\s*\)\s*const :: max() must be a const member function.
must mutable :: Use mutable for the cache.
```
:::

:::exercise noexcept moves, no copies {medium}
`Record`'s move constructor is correct but not declared `noexcept`, so `std::vector` copies records
when it grows. Fix the class so that growing the vector **moves**: declare the move constructor and
move assignment `noexcept`, and add `static_assert(std::is_nothrow_move_constructible_v<Record>);`.
Don't call `reserve` (the point is to make reallocation cheap, not to avoid it).

**Input:** `n`. `main` pushes `n` records and prints `size N, copies C`.

```cpp starter
#include <iostream>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

struct Record {
    static inline int copies = 0;
    std::string payload = std::string(64, '*');
    Record() = default;
    Record(const Record& o) : payload(o.payload) { ++copies; }
    Record& operator=(const Record& o) { payload = o.payload; ++copies; return *this; }
    Record(Record&& o) : payload(std::move(o.payload)) {}
    Record& operator=(Record&& o) { payload = std::move(o.payload); return *this; }
};

int main() {
    int n;
    std::cin >> n;
    std::vector<Record> v;
    for (int i = 0; i < n; ++i) v.push_back(Record{});
    std::cout << "size " << v.size() << ", copies " << Record::copies << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

struct Record {
    static inline int copies = 0;
    std::string payload = std::string(64, '*');
    Record() = default;
    Record(const Record& o) : payload(o.payload) { ++copies; }
    Record& operator=(const Record& o) { payload = o.payload; ++copies; return *this; }
    Record(Record&& o) noexcept : payload(std::move(o.payload)) {}
    Record& operator=(Record&& o) noexcept { payload = std::move(o.payload); return *this; }
};

static_assert(std::is_nothrow_move_constructible_v<Record>);

int main() {
    int n;
    std::cin >> n;
    std::vector<Record> v;
    for (int i = 0; i < n; ++i) v.push_back(Record{});
    std::cout << "size " << v.size() << ", copies " << Record::copies << '\n';
}
```

```hint
Moving a `std::string` can't throw, so the move constructor can honestly promise `noexcept`.
`std::vector` checks `std::is_nothrow_move_constructible` when it reallocates.
```

```stdin
5
```

```expected
size 5, copies 0
```

```stdin
1000
```

```expected
size 1000, copies 0
```

```stdin
0
```

```expected hidden
size 0, copies 0
```

```checks
must Record\s*\(\s*Record\s*&&\s*\w*\s*\)\s*noexcept :: Declare the move constructor noexcept.
must static_assert\s*\(\s*std::is_nothrow_move_constructible_v :: Assert the type is nothrow move constructible.
mustnot reserve :: Don't avoid reallocation with reserve.
```
:::

:::exercise A precondition macro {medium}
Write a macro `EXPECTS(cond)` that, when `cond` is false, throws a `ContractViolation` (derived from
`std::logic_error`) whose message is `FUNCTION: COND`, with `FUNCTION` from `__func__` and `COND` the
condition's source text (use `#cond`). Wrap it in `do { ... } while (false)`.

Use it to guard two functions:

- `long long isqrt(long long n)`: precondition `n >= 0`; returns the floor of the square root,
- `int digit_at(const std::string& s, std::size_t i)`: preconditions `i < s.size()` and
  `std::isdigit(static_cast<unsigned char>(s[i])) != 0` (written exactly like that), returning the
  digit's value.

`main` catches violations and prints `violation: MESSAGE`.

**Input:** commands until end of input: `isqrt N` or `digit S I`. **Output:** the result or the violation.

```cpp starter
#include <cctype>
#include <iostream>
#include <stdexcept>
#include <string>

struct ContractViolation : std::logic_error {
    using std::logic_error::logic_error;
};

// TODO: #define EXPECTS(cond) ...

long long isqrt(long long n) {
    long long r = 0;
    while ((r + 1) * (r + 1) <= n) ++r;
    return r;
}

int digit_at(const std::string& s, std::size_t i) {
    return s[i] - '0';
}

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        try {
            if (cmd == "isqrt") {
                long long n;
                std::cin >> n;
                std::cout << isqrt(n) << '\n';
            } else {
                std::string s;
                std::size_t i;
                std::cin >> s >> i;
                std::cout << (i < s.size() ? digit_at(s, i) : -1) << '\n';
            }
        } catch (const ContractViolation& e) {
            std::cout << "violation: " << e.what() << '\n';
        }
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <stdexcept>
#include <string>

struct ContractViolation : std::logic_error {
    using std::logic_error::logic_error;
};

#define EXPECTS(cond)                                                          \
    do {                                                                       \
        if (!(cond)) throw ContractViolation(std::string(__func__) + ": " #cond); \
    } while (false)

long long isqrt(long long n) {
    EXPECTS(n >= 0);
    long long r = 0;
    while ((r + 1) * (r + 1) <= n) ++r;
    return r;
}

int digit_at(const std::string& s, std::size_t i) {
    EXPECTS(i < s.size());
    EXPECTS(std::isdigit(static_cast<unsigned char>(s[i])) != 0);
    return s[i] - '0';
}

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        try {
            if (cmd == "isqrt") {
                long long n;
                std::cin >> n;
                std::cout << isqrt(n) << '\n';
            } else {
                std::string s;
                std::size_t i;
                std::cin >> s >> i;
                std::cout << digit_at(s, i) << '\n';
            }
        } catch (const ContractViolation& e) {
            std::cout << "violation: " << e.what() << '\n';
        }
    }
}
```

```hint
`#cond` produces a string literal of the argument's tokens, and `": " #cond` concatenates two literals.
`std::string(__func__) + ...` builds the rest of the message.
```

```hint
`main`'s `digit` branch in the starter avoids calling `digit_at` with a bad index. Once `digit_at`
checks its own precondition, call it directly and let the violation propagate.
```

```stdin
isqrt 17
isqrt -4
digit 2024 2
digit 2024 9
digit ab1 0
```

```expected
4
violation: isqrt: n >= 0
2
violation: digit_at: i < s.size()
violation: digit_at: std::isdigit(static_cast<unsigned char>(s[i])) != 0
```

```stdin
isqrt 0
isqrt 1000000
digit 7 0
```

```expected hidden
0
1000
7
```

```checks
must define\s+EXPECTS\s*\(\s*cond\s*\) :: Define the EXPECTS(cond) macro.
must #\s*cond :: Stringize the condition with #cond.
must __func__ :: Name the function with __func__.
must while\s*\(\s*(false|0)\s*\) :: Wrap the macro body in do { ... } while (false).
```
:::
