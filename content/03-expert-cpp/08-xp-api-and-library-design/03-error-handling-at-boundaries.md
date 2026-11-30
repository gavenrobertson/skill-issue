---
title: Error Handling at API Boundaries
summary: Choosing between exceptions, error codes, std::optional and result types, and translating between them at module boundaries. std::error_code and std::from_chars, a hand-written Result<T, E> with value_or, map and and_then (std::expected arrives in C++23), and catch-all boundaries for noexcept and C APIs.
---

## Four ways to report failure

| Mechanism | Good for | Costs |
| --- | --- | --- |
| **exceptions** | rare, serious failures far from where they can be handled; constructors (which can't return errors); keeping the happy path clean | invisible control flow; not allowed in some codebases (games, embedded, `-fno-exceptions`); throwing is slow (fine if rare) |
| **error codes** (`std::error_code`, `enum`) | failures that are part of normal operation; hot paths; C interfaces; code built without exceptions | easy to ignore (use `[[nodiscard]]`); the result must travel through out-parameters or a pair |
| **`std::optional<T>`** | "there may be no value" when the reason is obvious (lookup misses) | carries no explanation |
| **result types** (`Result<T, E>`, C++23 `std::expected<T, E>`) | expected failures that need a reason, especially in pipelines of steps | every caller must unwrap; a different "colour" of function |

A useful rule of thumb from the Core Guidelines: **throw when a function can't do what its name
promises and the caller can't reasonably check beforehand**; use a return value when failure is a
normal, expected outcome (parsing user input, looking something up, trying a connection).

## Error codes, the standard way

`std::error_code` (in `<system_error>`) pairs an integer with a **category** that knows how to describe
it, so codes from different subsystems don't collide. Portable conditions are compared against
`std::errc` values:

```cpp run
#include <charconv>
#include <iostream>
#include <system_error>

int main() {
    std::error_code ec = std::make_error_code(std::errc::no_such_file_or_directory);
    std::cout << ec.value() << ' ' << ec.category().name() << ": " << ec.message() << '\n';
    std::cout << std::boolalpha << (ec == std::errc::no_such_file_or_directory) << ' '
              << static_cast<bool>(std::error_code{}) << '\n';       // a default code means "no error"

    // std::from_chars: a modern error-code API. No exceptions, no locale, no allocation.
    const char text[] = "123abc";
    int v = 0;
    auto [ptr, err] = std::from_chars(text, text + 6, v);
    std::cout << v << " stopped at '" << ptr << "' ok=" << (err == std::errc{}) << '\n';
}
```

```output
2 generic: No such file or directory
true false
123 stopped at 'abc' ok=true
```

`std::from_chars` reports `std::errc::invalid_argument` (no digits at all) or
`std::errc::result_out_of_range`, and returns a pointer to the first unparsed character, so *you*
decide whether trailing characters are an error. Compare that to `std::stoi`, which throws, accepts
leading whitespace and trailing garbage, and depends on the locale.

The standard filesystem library offers **both** styles for every operation:
`std::filesystem::file_size(p)` throws `filesystem_error`, while `file_size(p, ec)` reports through a
`std::error_code&` out-parameter. That dual API is a good pattern for libraries used in both kinds of
codebases.

## A Result<T, E> of our own

C++23 standardizes `std::expected<T, E>`: either a value of type `T` or an error of type `E`, with
monadic operations `and_then`, `transform`, `or_else`. It isn't available in C++20, but the core is
easy to write on top of `std::variant`. The `Err` wrapper tells the constructors apart even when `T`
and `E` are the same type:

```cpp run
#include <charconv>
#include <concepts>
#include <functional>
#include <iostream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>
#include <variant>

template <typename E>
struct Err {
    E error;
};

class BadResultAccess : public std::logic_error {
public:
    BadResultAccess() : std::logic_error("value() called on an error Result") {}
};

template <typename T, typename E>
class [[nodiscard]] Result {
public:
    Result(T value) : v_(std::in_place_index<0>, std::move(value)) {}
    template <typename G>
        requires std::constructible_from<E, G>
    Result(Err<G> e) : v_(std::in_place_index<1>, Err<E>{E(std::move(e.error))}) {}

    bool ok() const noexcept { return v_.index() == 0; }
    explicit operator bool() const noexcept { return ok(); }

    const T& value() const& {
        if (!ok()) throw BadResultAccess();
        return std::get<0>(v_);
    }
    T value() && {
        if (!ok()) throw BadResultAccess();
        return std::move(std::get<0>(v_));
    }
    const E& error() const& { return std::get<1>(v_).error; }   // precondition: !ok()

    template <typename U>
    T value_or(U&& fallback) const& {
        return ok() ? std::get<0>(v_) : static_cast<T>(std::forward<U>(fallback));
    }

    // map: T -> U, errors pass through unchanged
    template <typename F>
    auto map(F&& f) const& -> Result<std::invoke_result_t<F, const T&>, E> {
        if (ok()) return std::invoke(std::forward<F>(f), std::get<0>(v_));
        return Err<E>{error()};
    }

    // and_then: T -> Result<U, E>, for steps that can fail themselves
    template <typename F>
    auto and_then(F&& f) const& -> std::invoke_result_t<F, const T&> {
        if (ok()) return std::invoke(std::forward<F>(f), std::get<0>(v_));
        return Err<E>{error()};
    }

private:
    std::variant<T, Err<E>> v_;
};

Result<int, std::string> parse_int(std::string_view s) {
    int value = 0;
    auto [end, ec] = std::from_chars(s.data(), s.data() + s.size(), value);
    if (ec == std::errc::invalid_argument) return Err{"not a number: '" + std::string(s) + "'"};
    if (ec == std::errc::result_out_of_range) return Err{"out of range: '" + std::string(s) + "'"};
    if (end != s.data() + s.size()) return Err{"trailing characters in '" + std::string(s) + "'"};
    return value;
}

Result<int, std::string> check_port(int p) {
    if (p < 1 || p > 65535) return Err{"port " + std::to_string(p) + " outside 1..65535"};
    return p;
}

int main() {
    for (std::string_view text : {"8080", "http", "99999", "443x", "99999999999", "0"}) {
        auto port = parse_int(text).and_then(check_port);          // a step that can fail
        auto label = port.map([](int p) { return "port " + std::to_string(p); });   // a step that can't
        if (label) std::cout << label.value() << '\n';
        else std::cout << "error: " << label.error() << '\n';
    }
    std::cout << parse_int("12").value_or(-1) + parse_int("x").value_or(-1) << '\n';
    try {
        int v = parse_int("oops").value();                          // asking for a value that isn't there
        std::cout << v << '\n';
    } catch (const BadResultAccess& e) {
        std::cout << e.what() << '\n';
    }
}
```

```output
port 8080
error: not a number: 'http'
error: port 99999 outside 1..65535
error: trailing characters in '443x'
error: out of range: '99999999999'
error: port 0 outside 1..65535
11
value() called on an error Result
```

Design decisions:

- **`[[nodiscard]]` on the class**: every function returning a `Result` warns if its caller drops it.
- **Implicit construction** from `T` and from `Err<G>` keeps `return value;` and `return Err{...};`
  natural inside functions. The converting `Err<G>` constructor accepts `Err<const char*>` for a
  `std::string` error type.
- **`map`** applies a function that can't fail (`T -> U`) and wraps the result; **`and_then`** applies
  one that can (`T -> Result<U, E>`) without nesting results. Errors flow through untouched, so a
  pipeline reads as a list of steps and the error handling happens once at the end. (`std::expected`
  calls `map` `transform`.)
- **`value()` on an error throws**, like `std::optional::value()`. `error()` on a success is a
  precondition violation (undefined behavior), like `*opt` on an empty optional.

Without the monadic operations, the propagation pattern is the early return:

```cpp
Result<Config, std::string> load(std::string_view text) {
    auto port = parse_int(text);
    if (!port) return Err{port.error()};       // propagate
    // ... use port.value()
}
```

## Translating at the boundary

Different parts of a system often use different strategies, and **module boundaries** are where you
convert. Exceptions must never escape through:

- a **C interface** (`extern "C"` functions called from C, Python, or other languages),
- a **`noexcept`** function (it would call `std::terminate`),
- a **destructor**, a thread's entry function, or a callback invoked by a C library.

The standard shape of such a boundary is a `try` block around the whole body, with handlers that map
exception types to error codes and a final `catch (...)` so nothing unknown escapes:

```cpp
extern "C" int lib_parse(const char* text, int* out) noexcept {
    try {
        *out = parse_or_throw(text);
        return 0;
    } catch (const std::invalid_argument&) {
        return 1;                              // LIB_INVALID_INPUT
    } catch (const std::out_of_range&) {
        return 2;                              // LIB_OUT_OF_RANGE
    } catch (const std::bad_alloc&) {
        return 3;                              // LIB_NO_MEMORY
    } catch (...) {
        return 99;                             // LIB_INTERNAL_ERROR: never let it escape
    }
}
```

The opposite direction is just as common: a C++ wrapper around a C library checks every returned code
and **throws** a typed exception (or returns a `Result`), so the rest of the C++ code never sees raw
error integers.

:::quiz
Which situations call for a `Result`/`expected`-style return rather than an exception? (select all that apply)

- [x] Parsing a number typed by a user, where bad input is common.
- [ ] A constructor that can't acquire its resource.
- [x] Looking up a configuration key that may legitimately be missing, where the caller wants the reason.
- [ ] Running out of memory in the middle of a deep algorithm.

Expected, frequent failures that the immediate caller handles are what result types are for.
Constructors can't return a value at all, and rare catastrophic failures far from any handler are what
exceptions are for.
:::

:::quiz
`parse_int(s).and_then(check_port).map(format)`: `parse_int` fails. How many of `check_port` and
`format` are called?

- [x] Neither.
- [ ] Only `check_port`.
- [ ] Only `format`.
- [ ] Both, with a default value.

`and_then` and `map` only invoke their function when the result holds a value; otherwise they pass the
error along. That's what makes the chain short-circuit.
:::

:::exercise Write map and and_then {medium}
The `Result<T, E>` below lacks its two combinators. Implement them as `const&` member function
templates:

- `map(f)`: if `ok()`, return `Result<U, E>` holding `f(value)` (`U` is `f`'s return type);
  otherwise return the same error.
- `and_then(f)`: `f` returns a `Result<U, E>` itself; if `ok()` return `f(value)`, otherwise the same
  error.

Then process each input token with this pipeline and print `ok VALUE` or `error MESSAGE`:

```cpp
parse(token).and_then(require_even).map([](long long x) { return x / 2; })
```

`parse` and `require_even` are provided.

**Input:** whitespace-separated tokens until end of input. **Output:** one line per token.

```cpp starter
#include <charconv>
#include <concepts>
#include <functional>
#include <iostream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>
#include <variant>

template <typename E>
struct Err {
    E error;
};

class BadResultAccess : public std::logic_error {
public:
    BadResultAccess() : std::logic_error("value() called on an error Result") {}
};

template <typename T, typename E>
class [[nodiscard]] Result {
public:
    Result(T value) : v_(std::in_place_index<0>, std::move(value)) {}
    template <typename G>
        requires std::constructible_from<E, G>
    Result(Err<G> e) : v_(std::in_place_index<1>, Err<E>{E(std::move(e.error))}) {}

    bool ok() const noexcept { return v_.index() == 0; }
    explicit operator bool() const noexcept { return ok(); }

    const T& value() const& {
        if (!ok()) throw BadResultAccess();
        return std::get<0>(v_);
    }
    T value() && {
        if (!ok()) throw BadResultAccess();
        return std::move(std::get<0>(v_));
    }
    const E& error() const& { return std::get<1>(v_).error; }   // precondition: !ok()

    template <typename U>
    T value_or(U&& fallback) const& {
        return ok() ? std::get<0>(v_) : static_cast<T>(std::forward<U>(fallback));
    }

    // TODO: map and and_then

private:
    std::variant<T, Err<E>> v_;
};

Result<long long, std::string> parse(std::string_view s) {
    long long v = 0;
    auto [end, ec] = std::from_chars(s.data(), s.data() + s.size(), v);
    if (ec != std::errc{} || end != s.data() + s.size()) return Err{"bad number '" + std::string(s) + "'"};
    return v;
}

Result<long long, std::string> require_even(long long x) {
    if (x % 2 != 0) return Err{std::to_string(x) + " is odd"};
    return x;
}

int main() {
    std::string token;
    while (std::cin >> token) {
        auto r = parse(token);
        if (r) std::cout << "ok " << r.value() << '\n';
        else std::cout << "error " << r.error() << '\n';
    }
}
```

```cpp solution
#include <charconv>
#include <concepts>
#include <functional>
#include <iostream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>
#include <variant>

template <typename E>
struct Err {
    E error;
};

class BadResultAccess : public std::logic_error {
public:
    BadResultAccess() : std::logic_error("value() called on an error Result") {}
};

template <typename T, typename E>
class [[nodiscard]] Result {
public:
    Result(T value) : v_(std::in_place_index<0>, std::move(value)) {}
    template <typename G>
        requires std::constructible_from<E, G>
    Result(Err<G> e) : v_(std::in_place_index<1>, Err<E>{E(std::move(e.error))}) {}

    bool ok() const noexcept { return v_.index() == 0; }
    explicit operator bool() const noexcept { return ok(); }

    const T& value() const& {
        if (!ok()) throw BadResultAccess();
        return std::get<0>(v_);
    }
    T value() && {
        if (!ok()) throw BadResultAccess();
        return std::move(std::get<0>(v_));
    }
    const E& error() const& { return std::get<1>(v_).error; }   // precondition: !ok()

    template <typename U>
    T value_or(U&& fallback) const& {
        return ok() ? std::get<0>(v_) : static_cast<T>(std::forward<U>(fallback));
    }

    // map: T -> U, errors pass through unchanged
    template <typename F>
    auto map(F&& f) const& -> Result<std::invoke_result_t<F, const T&>, E> {
        if (ok()) return std::invoke(std::forward<F>(f), std::get<0>(v_));
        return Err<E>{error()};
    }

    // and_then: T -> Result<U, E>, for steps that can fail themselves
    template <typename F>
    auto and_then(F&& f) const& -> std::invoke_result_t<F, const T&> {
        if (ok()) return std::invoke(std::forward<F>(f), std::get<0>(v_));
        return Err<E>{error()};
    }

private:
    std::variant<T, Err<E>> v_;
};

Result<long long, std::string> parse(std::string_view s) {
    long long v = 0;
    auto [end, ec] = std::from_chars(s.data(), s.data() + s.size(), v);
    if (ec != std::errc{} || end != s.data() + s.size()) return Err{"bad number '" + std::string(s) + "'"};
    return v;
}

Result<long long, std::string> require_even(long long x) {
    if (x % 2 != 0) return Err{std::to_string(x) + " is odd"};
    return x;
}

int main() {
    std::string token;
    while (std::cin >> token) {
        auto r = parse(token).and_then(require_even).map([](long long x) { return x / 2; });
        if (r) std::cout << "ok " << r.value() << '\n';
        else std::cout << "error " << r.error() << '\n';
    }
}
```

```hint
The return type of `map` is `Result<std::invoke_result_t<F, const T&>, E>`. In the body,
`return std::invoke(f, std::get<0>(v_));` converts the `U` into a successful `Result`, and
`return Err<E>{error()};` builds the failure.
```

```hint
`and_then`'s return type is simply `std::invoke_result_t<F, const T&>`: the function already returns a
`Result`.
```

```stdin
10 7 abc -4 0
```

```expected
ok 5
error 7 is odd
error bad number 'abc'
ok -2
ok 0
```

```stdin
12x 9223372036854775807 9223372036854775808
```

```expected hidden
error bad number '12x'
error 9223372036854775807 is odd
error bad number '9223372036854775808'
```

```checks
must and_then\s*\( :: Implement and use and_then.
must map\s*\( :: Implement and use map.
must invoke_result_t :: Compute the result types with std::invoke_result_t.
```
:::

:::exercise Translate at the boundary {medium}
`evaluate(expr)` is an internal C++ function that **throws**: `std::invalid_argument` for malformed
input, `std::domain_error` for division by zero, `std::out_of_range` when the result doesn't fit in
an `int`. Write the C-style boundary function

```cpp
extern "C" int api_evaluate(const char* expr, int* result) noexcept;
```

that never lets an exception escape and returns `0` (success, `*result` set), `1` (invalid input),
`2` (math error), `3` (out of range), or `99` (anything else). `main` must call only `api_evaluate`.

**Input:** lines `A OP B` (integers and one of `+ - * /`). **Output:** per line, `0 RESULT` on success or
just the code.

```cpp starter
#include <iostream>
#include <limits>
#include <sstream>
#include <stdexcept>
#include <string>

int evaluate(const std::string& expr) {
    std::istringstream in(expr);
    long long a, b;
    char op;
    std::string rest;
    if (!(in >> a >> op >> b) || (in >> rest)) throw std::invalid_argument("malformed: " + expr);
    long long r;
    switch (op) {
        case '+': r = a + b; break;
        case '-': r = a - b; break;
        case '*': r = a * b; break;
        case '/':
            if (b == 0) throw std::domain_error("division by zero");
            r = a / b;
            break;
        default: throw std::invalid_argument("unknown operator");
    }
    if (r < std::numeric_limits<int>::min() || r > std::numeric_limits<int>::max())
        throw std::out_of_range("result too large");
    return static_cast<int>(r);
}

// TODO: extern "C" int api_evaluate(const char* expr, int* result) noexcept

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << evaluate(line) << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <limits>
#include <sstream>
#include <stdexcept>
#include <string>

int evaluate(const std::string& expr) {
    std::istringstream in(expr);
    long long a, b;
    char op;
    std::string rest;
    if (!(in >> a >> op >> b) || (in >> rest)) throw std::invalid_argument("malformed: " + expr);
    long long r;
    switch (op) {
        case '+': r = a + b; break;
        case '-': r = a - b; break;
        case '*': r = a * b; break;
        case '/':
            if (b == 0) throw std::domain_error("division by zero");
            r = a / b;
            break;
        default: throw std::invalid_argument("unknown operator");
    }
    if (r < std::numeric_limits<int>::min() || r > std::numeric_limits<int>::max())
        throw std::out_of_range("result too large");
    return static_cast<int>(r);
}

extern "C" int api_evaluate(const char* expr, int* result) noexcept {
    try {
        *result = evaluate(expr);
        return 0;
    } catch (const std::invalid_argument&) {
        return 1;
    } catch (const std::domain_error&) {
        return 2;
    } catch (const std::out_of_range&) {
        return 3;
    } catch (...) {
        return 99;
    }
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        int value = 0;
        int code = api_evaluate(line.c_str(), &value);
        if (code == 0) std::cout << "0 " << value << '\n';
        else std::cout << code << '\n';
    }
}
```

```hint
Put the entire body in `try { ... }` and add one `catch` per exception type, most specific first, and
finally `catch (...)`. Note that `std::domain_error` and `std::invalid_argument` both derive from
`std::logic_error`, so don't catch `std::logic_error` before them.
```

```stdin
2 + 3
7 / 0
x + 1
2000000000 * 2
```

```expected
0 5
2
1
3
```

```stdin
-8 / 3
1 % 2
5 - 9 extra
-2147483648 - 0
```

```expected hidden
0 -2
1
1
0 -2147483648
```

```checks
must extern\s+" :: Declare the boundary function extern "C".
must noexcept :: The boundary function must be noexcept.
must catch\s*\(\s*\.\.\.\s*\) :: Catch everything else with catch (...).
must api_evaluate\s*\(\s*line :: main must go through api_evaluate.
```
:::
