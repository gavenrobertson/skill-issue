---
title: "API & Library Design: Challenges"
summary: Hard problems about interfaces as much as algorithms. A config parser built from Result pipelines, a complete mini unit-test framework with filtering, a bank API with explicit error codes and all-or-nothing transfers, a versioned record format with inline namespaces, and a concept-checked plugin pipeline.
---

These problems are judged on two things: the output (hidden tests probe the error paths) and the
**shape of the code** (the checks require the API technique each problem is about). Treat each one as
a small library with a user: make invalid states hard to reach, report errors precisely, and keep the
boundary between "library" and "program" clean.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
struct Item {
    Item() = default;
    Item(const Item&) { std::cout << 'c'; }
    Item(Item&&) { std::cout << 'm'; }     // not noexcept
};

std::vector<Item> v;
v.reserve(1);
v.emplace_back();
v.emplace_back();                          // exceeds the capacity
```

- [ ] `m`
- [x] `c`
- [ ] `mm`
- [ ] nothing

Each `emplace_back()` constructs in place (no output). The second one reallocates and must relocate the
first element; since the move constructor may throw, `std::vector` copies it to keep the strong
exception guarantee: `c`.
:::

:::quiz
`#define SQUARE(x) x * x` and `int a = 3;`. What is `SQUARE(a + 1)`?

- [ ] `16`
- [x] `7`
- [ ] `10`
- [ ] It doesn't compile.

The macro expands textually to `a + 1 * a + 1`, which is `3 + 3 + 1 = 7`. Always parenthesize macro
parameters and the whole expansion: `#define SQUARE(x) ((x) * (x))`, and prefer a `constexpr`
function when you don't need the preprocessor's tricks (`#x`, `__LINE__`).
:::

## Problems

:::exercise Result-based config parser {hard}
Parse a configuration file into a typed `Config`, collecting **all** errors with line numbers. Every
value parser must return a `Result<T, std::string>` (write your own `Result`, or adapt the one from the
lessons; `std::expected` is C++23), and the port must be validated by chaining with `and_then`.

**Schema:**

| key | type | rules | default |
| --- | --- | --- | --- |
| `name` | string | non-empty; **required** | none |
| `port` | integer | `1..65535` | `8080` |
| `debug` | bool | exactly `true` or `false` | `false` |
| `tags` | list | comma-separated, each tag trimmed and non-empty; an empty value is an empty list | `[]` |

**Input:** config lines up to a line `---`, then query keys (whitespace-separated) until end of input.

- Lines are numbered from 1. Trim spaces/tabs. Skip blank lines and lines starting with `#`.
- A line without `=`, or with an empty key, is `line N: expected 'key = value'`. The key and the value
  are trimmed (the value is everything after the **first** `=`).
- Unknown key: `line N: unknown key 'K'`. A key that already appeared (even with an invalid value):
  `line N: duplicate key 'K'`.
- Invalid values: `line N: KEY: MESSAGE` with messages `must not be empty`, `not a number 'V'`,
  `X out of range 1..65535`, `expected true or false, got 'V'`, `empty tag`.
- After the last line, if `name` never appeared: `missing required key 'name'`.

**Output:** if there were errors, print them in order and then `config invalid (E errors)`, and ignore
the queries. Otherwise print `config ok` and answer each query: `name = V`, `port = V`,
`debug = true|false`, `tags = [a, b]`, each followed by ` (default)` if the key wasn't given (`name`
never is), or `no such key 'K'`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
    }
}
```

```cpp solution
#include <charconv>
#include <concepts>
#include <functional>
#include <iostream>
#include <map>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>
#include <variant>
#include <vector>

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

using Error = std::string;

std::string_view trim(std::string_view s) {
    while (!s.empty() && (s.front() == ' ' || s.front() == '\t')) s.remove_prefix(1);
    while (!s.empty() && (s.back() == ' ' || s.back() == '\t')) s.remove_suffix(1);
    return s;
}

Result<long long, Error> parse_int(std::string_view s) {
    long long v = 0;
    auto [end, ec] = std::from_chars(s.data(), s.data() + s.size(), v);
    if (ec != std::errc{} || end != s.data() + s.size() || s.empty()) return Err{"not a number '" + std::string(s) + "'"};
    return v;
}

auto in_range(long long lo, long long hi) {
    return [lo, hi](long long v) -> Result<long long, Error> {
        if (v < lo || v > hi)
            return Err{std::to_string(v) + " out of range " + std::to_string(lo) + ".." + std::to_string(hi)};
        return v;
    };
}

Result<bool, Error> parse_bool(std::string_view s) {
    if (s == "true") return true;
    if (s == "false") return false;
    return Err{"expected true or false, got '" + std::string(s) + "'"};
}

Result<std::string, Error> parse_name(std::string_view s) {
    if (s.empty()) return Err{std::string("must not be empty")};
    return std::string(s);
}

Result<std::vector<std::string>, Error> parse_tags(std::string_view s) {
    std::vector<std::string> tags;
    if (s.empty()) return tags;
    while (true) {
        auto comma = s.find(',');
        std::string_view tag = trim(s.substr(0, comma));
        if (tag.empty()) return Err{std::string("empty tag")};
        tags.emplace_back(tag);
        if (comma == std::string_view::npos) break;
        s.remove_prefix(comma + 1);
    }
    return tags;
}

struct Config {
    std::optional<std::string> name;
    std::optional<long long> port;
    std::optional<bool> debug;
    std::optional<std::vector<std::string>> tags;
};

// Store a successfully parsed value, or turn the error into a message for this key.
template <class T, class Slot>
std::optional<Error> store(Result<T, Error> r, std::string_view key, Slot& slot) {
    if (!r) return std::string(key) + ": " + r.error();
    slot = std::move(r).value();
    return std::nullopt;
}

std::optional<Error> apply(Config& c, std::string_view key, std::string_view value) {
    if (key == "name") return store(parse_name(value), key, c.name);
    if (key == "port") return store(parse_int(value).and_then(in_range(1, 65535)), key, c.port);
    if (key == "debug") return store(parse_bool(value), key, c.debug);
    return store(parse_tags(value), key, c.tags);
}

int main() {
    const std::set<std::string, std::less<>> known{"name", "port", "debug", "tags"};
    Config cfg;
    std::set<std::string, std::less<>> seen;
    std::vector<std::string> errors;
    std::string line;
    int lineno = 0;
    while (std::getline(std::cin, line) && line != "---") {
        ++lineno;
        std::string_view l = trim(line);
        if (l.empty() || l.front() == '#') continue;
        auto eq = l.find('=');
        std::string at = "line " + std::to_string(lineno) + ": ";
        if (eq == std::string_view::npos || trim(l.substr(0, eq)).empty()) {
            errors.push_back(at + "expected 'key = value'");
            continue;
        }
        std::string_view key = trim(l.substr(0, eq));
        std::string_view value = trim(l.substr(eq + 1));
        if (!known.contains(key)) {
            errors.push_back(at + "unknown key '" + std::string(key) + "'");
            continue;
        }
        if (!seen.insert(std::string(key)).second) {
            errors.push_back(at + "duplicate key '" + std::string(key) + "'");
            continue;
        }
        if (auto e = apply(cfg, key, value)) errors.push_back(at + *e);
    }
    if (!cfg.name && !seen.contains("name")) errors.push_back("missing required key 'name'");

    if (!errors.empty()) {
        for (const auto& e : errors) std::cout << e << '\n';
        std::cout << "config invalid (" << errors.size() << " errors)\n";
        return 0;
    }
    std::cout << "config ok\n";
    std::string key;
    while (std::cin >> key) {
        if (key == "name") std::cout << "name = " << *cfg.name << '\n';
        else if (key == "port") std::cout << "port = " << cfg.port.value_or(8080) << (cfg.port ? "" : " (default)") << '\n';
        else if (key == "debug") std::cout << "debug = " << (cfg.debug.value_or(false) ? "true" : "false") << (cfg.debug ? "" : " (default)") << '\n';
        else if (key == "tags") {
            std::cout << "tags = [";
            const auto& tags = cfg.tags ? *cfg.tags : std::vector<std::string>{};
            for (std::size_t i = 0; i < tags.size(); ++i) std::cout << (i ? ", " : "") << tags[i];
            std::cout << ']' << (cfg.tags ? "" : " (default)") << '\n';
        } else std::cout << "no such key '" << key << "'\n";
    }
}
```

```hint
Write one small parser per type (`parse_int`, `parse_bool`, `parse_tags`, `parse_name`), each returning
`Result<T, std::string>` with just the message (`not a number 'x'`). Add the `KEY: ` and `line N: `
prefixes in one place, where you store the value.
```

```hint
`in_range(1, 65535)` can be a function returning a lambda `long long -> Result<long long, std::string>`,
so the port pipeline reads `parse_int(v).and_then(in_range(1, 65535))`.
```

```hint
Track "seen" keys separately from successfully parsed values: a duplicate is reported even when the
first occurrence had an invalid value, and a `name` line with an invalid value doesn't also count as
missing.
```

```stdin
# server config
name = api
port=9000

tags = web, prod ,eu
---
name
port
debug
tags
color
```

```expected
config ok
name = api
port = 9000
debug = false (default)
tags = [web, prod, eu]
no such key 'color'
```

```stdin
name =
port = http
port = 1
debug = yes
mode = fast
just text
 = 5
tags = a,,b
port = 70000
---
name
```

```expected
line 1: name: must not be empty
line 2: port: not a number 'http'
line 3: duplicate key 'port'
line 4: debug: expected true or false, got 'yes'
line 5: unknown key 'mode'
line 6: expected 'key = value'
line 7: expected 'key = value'
line 8: tags: empty tag
line 9: duplicate key 'port'
config invalid (9 errors)
```

```stdin
  name=solo  
debug = true
port = 65535
tags =
---
debug
port
tags
```

```expected hidden
config ok
debug = true
port = 65535
tags = []
```

```stdin
port = 0
port2 = 1
---
```

```expected hidden
line 1: port: 0 out of range 1..65535
line 2: unknown key 'port2'
missing required key 'name'
config invalid (3 errors)
```

```stdin
name = x = y
---
name
tags
```

```expected hidden
config ok
name = x = y
tags = [] (default)
```

```checks
must Result\s*< :: Return the parsed values as Result<T, E>.
must and_then :: Chain the port validation with and_then.
mustnot std::stoi|std::stol|std::expected :: Parse numbers with std::from_chars (std::stoi throws and accepts garbage; std::expected is C++23).
```
:::

:::exercise A mini unit-test framework {hard}
The starter contains code under test and a test suite written with `TEST`, `CHECK`, `CHECK_EQ`,
`REQUIRE` and `CHECK_THROWS`. The macros are dummies. Replace them with a real framework (don't change
the code under test or the tests):

- `TEST(name)` registers the test automatically (no list in `main`), in the order the tests appear,
- `CHECK(expr)`: on failure print `  FAIL CHECK(EXPR)` and continue,
- `CHECK_EQ(a, b)`: evaluate each argument once; on failure print `  FAIL CHECK_EQ(A, B): X vs Y`,
- `REQUIRE(expr)`: on failure print `  FAIL REQUIRE(EXPR) -- test aborted` and stop the test,
- `CHECK_THROWS(expr, Type)`: print `  FAIL CHECK_THROWS(EXPR, TYPE): nothing thrown` or
  `...: threw another exception`,
- an exception escaping a test prints `  ERROR unexpected exception: WHAT` (for `std::exception`) or
  `  ERROR unknown exception`, and counts as one failure.

(`EXPR`, `A`, `B`, `TYPE` are the source texts of the macro arguments.)

**Input:** a filter pattern; `*` matches any sequence of characters, everything else matches itself.
**Output:** for each test whose name matches, in order: `[RUN] NAME`, its failure lines, then
`[PASS] NAME` or `[FAIL] NAME (K failure)` / `(K failures)`. Finally
`SUMMARY: P passed, F failed, S filtered out`.

```cpp starter
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

// Dummy macros: replace them with a working framework.
#define TEST(name) void name()
#define CHECK(expr) (void)(expr)
#define CHECK_EQ(a, b) (void)((a) == (b))
#define REQUIRE(expr) (void)(expr)
#define CHECK_THROWS(expr, Type) (void)0

// ---------- code under test (do not change) ----------
int add(int a, int b) { return a + b; }
int divide(int a, int b) {
    if (b == 0) throw std::domain_error("divide by zero");
    return a / b;
}
std::string repeat(const std::string& s, int n) {
    std::string r;
    for (int i = 0; i < n; ++i) r += s;
    return r;
}
std::vector<int> evens_up_to(int n) {
    std::vector<int> v;
    for (int i = 0; i <= n; i += 2) v.push_back(i);
    return v;
}

// ---------- tests (do not change) ----------
TEST(math_add) {
    CHECK_EQ(add(2, 2), 4);
    CHECK(add(-1, 1) == 0);
}
TEST(math_add_wrong) {
    CHECK_EQ(add(2, 2), 5);
    CHECK_EQ(add(1, 1), 3);
}
TEST(math_divide) {
    CHECK_EQ(divide(7, 2), 3);
    CHECK_THROWS(divide(1, 0), std::domain_error);
}
TEST(math_divide_no_throw) {
    CHECK_THROWS(divide(4, 2), std::domain_error);
}
TEST(math_divide_wrong_type) {
    CHECK_THROWS(divide(1, 0), std::out_of_range);
}
TEST(str_repeat) {
    CHECK_EQ(repeat("ab", 3), std::string("ababab"));
    CHECK(repeat("x", 0).empty());
}
TEST(str_repeat_unexpected) {
    CHECK_EQ(repeat("a", 2), std::string("aa"));
    throw std::runtime_error("boom");
}
TEST(vec_evens) {
    auto v = evens_up_to(6);
    REQUIRE(v.size() == 4);
    CHECK_EQ(v[3], 6);
}
TEST(vec_evens_abort) {
    auto v = evens_up_to(3);
    REQUIRE(v.size() == 5);
    CHECK_EQ(v[4], 8);
}
TEST(unknown_throw) {
    throw 42;
}

int main() {
    std::string pattern;
    std::cin >> pattern;
}
```

```cpp solution
#include <cstddef>
#include <exception>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace mini {

struct TestCase {
    const char* name;
    void (*fn)();
};

inline std::vector<TestCase>& registry() {
    static std::vector<TestCase> tests;
    return tests;
}

struct Registrar {
    Registrar(const char* name, void (*fn)()) { registry().push_back({name, fn}); }
};

struct AbortTest {};

inline int failures = 0;

inline void fail(const std::string& message) {
    ++failures;
    std::cout << "  FAIL " << message << '\n';
}

template <class A, class B>
void check_eq(const A& a, const B& b, const char* ta, const char* tb) {
    if (a == b) return;
    std::ostringstream os;
    os << "CHECK_EQ(" << ta << ", " << tb << "): " << a << " vs " << b;
    fail(os.str());
}

// Glob match where '*' matches any (possibly empty) sequence.
inline bool matches(std::string_view pattern, std::string_view text) {
    if (pattern.empty()) return text.empty();
    if (pattern.front() == '*') {
        for (std::size_t i = 0; i <= text.size(); ++i)
            if (matches(pattern.substr(1), text.substr(i))) return true;
        return false;
    }
    return !text.empty() && pattern.front() == text.front() && matches(pattern.substr(1), text.substr(1));
}

inline void run(std::string_view pattern) {
    int passed = 0, failed = 0, skipped = 0;
    for (const TestCase& t : registry()) {
        if (!matches(pattern, t.name)) {
            ++skipped;
            continue;
        }
        failures = 0;
        std::cout << "[RUN] " << t.name << '\n';
        try {
            t.fn();
        } catch (const AbortTest&) {
        } catch (const std::exception& e) {
            ++failures;
            std::cout << "  ERROR unexpected exception: " << e.what() << '\n';
        } catch (...) {
            ++failures;
            std::cout << "  ERROR unknown exception\n";
        }
        if (failures == 0) {
            ++passed;
            std::cout << "[PASS] " << t.name << '\n';
        } else {
            ++failed;
            std::cout << "[FAIL] " << t.name << " (" << failures << (failures == 1 ? " failure)\n" : " failures)\n");
        }
    }
    std::cout << "SUMMARY: " << passed << " passed, " << failed << " failed, " << skipped << " filtered out\n";
}

}  // namespace mini

#define TEST(name)                                      \
    static void name();                                 \
    static mini::Registrar name##_registrar(#name, &name); \
    static void name()

#define CHECK(expr) \
    do { if (!(expr)) mini::fail("CHECK(" #expr ")"); } while (false)

#define CHECK_EQ(a, b) \
    do { mini::check_eq((a), (b), #a, #b); } while (false)

#define REQUIRE(expr)                                              \
    do {                                                           \
        if (!(expr)) {                                             \
            mini::fail("REQUIRE(" #expr ") -- test aborted");      \
            throw mini::AbortTest{};                               \
        }                                                          \
    } while (false)

#define CHECK_THROWS(expr, Type)                                                     \
    do {                                                                             \
        bool right_type_ = false, any_ = false;                                      \
        try {                                                                        \
            (void)(expr);                                                            \
        } catch (const Type&) {                                                      \
            right_type_ = any_ = true;                                               \
        } catch (...) {                                                              \
            any_ = true;                                                             \
        }                                                                            \
        if (!any_) mini::fail("CHECK_THROWS(" #expr ", " #Type "): nothing thrown");  \
        else if (!right_type_) mini::fail("CHECK_THROWS(" #expr ", " #Type "): threw another exception"); \
    } while (false)

// ---------- code under test (do not change) ----------
int add(int a, int b) { return a + b; }
int divide(int a, int b) {
    if (b == 0) throw std::domain_error("divide by zero");
    return a / b;
}
std::string repeat(const std::string& s, int n) {
    std::string r;
    for (int i = 0; i < n; ++i) r += s;
    return r;
}
std::vector<int> evens_up_to(int n) {
    std::vector<int> v;
    for (int i = 0; i <= n; i += 2) v.push_back(i);
    return v;
}

// ---------- tests (do not change) ----------
TEST(math_add) {
    CHECK_EQ(add(2, 2), 4);
    CHECK(add(-1, 1) == 0);
}
TEST(math_add_wrong) {
    CHECK_EQ(add(2, 2), 5);
    CHECK_EQ(add(1, 1), 3);
}
TEST(math_divide) {
    CHECK_EQ(divide(7, 2), 3);
    CHECK_THROWS(divide(1, 0), std::domain_error);
}
TEST(math_divide_no_throw) {
    CHECK_THROWS(divide(4, 2), std::domain_error);
}
TEST(math_divide_wrong_type) {
    CHECK_THROWS(divide(1, 0), std::out_of_range);
}
TEST(str_repeat) {
    CHECK_EQ(repeat("ab", 3), std::string("ababab"));
    CHECK(repeat("x", 0).empty());
}
TEST(str_repeat_unexpected) {
    CHECK_EQ(repeat("a", 2), std::string("aa"));
    throw std::runtime_error("boom");
}
TEST(vec_evens) {
    auto v = evens_up_to(6);
    REQUIRE(v.size() == 4);
    CHECK_EQ(v[3], 6);
}
TEST(vec_evens_abort) {
    auto v = evens_up_to(3);
    REQUIRE(v.size() == 5);
    CHECK_EQ(v[4], 8);
}
TEST(unknown_throw) {
    throw 42;
}

int main() {
    std::string pattern;
    std::cin >> pattern;
    mini::run(pattern);
}
```

```hint
Registration: `TEST(name)` can declare `static void name();`, then define a static object whose
constructor pushes `{#name, &name}` into a registry, then start the function definition
`static void name()` so the braces after the macro become its body. Keep the registry in a
function-local static.
```

```hint
`REQUIRE` can stop the test by throwing a private type (`struct AbortTest {};`) that the runner
catches separately from real exceptions.
```

```hint
Glob matching with only `*` is a short recursion: if the pattern starts with `*`, try matching the rest
of the pattern against every suffix of the text (including the empty one); otherwise the first
characters must be equal.
```

```stdin
*
```

```expected
[RUN] math_add
[PASS] math_add
[RUN] math_add_wrong
  FAIL CHECK_EQ(add(2, 2), 5): 4 vs 5
  FAIL CHECK_EQ(add(1, 1), 3): 2 vs 3
[FAIL] math_add_wrong (2 failures)
[RUN] math_divide
[PASS] math_divide
[RUN] math_divide_no_throw
  FAIL CHECK_THROWS(divide(4, 2), std::domain_error): nothing thrown
[FAIL] math_divide_no_throw (1 failure)
[RUN] math_divide_wrong_type
  FAIL CHECK_THROWS(divide(1, 0), std::out_of_range): threw another exception
[FAIL] math_divide_wrong_type (1 failure)
[RUN] str_repeat
[PASS] str_repeat
[RUN] str_repeat_unexpected
  ERROR unexpected exception: boom
[FAIL] str_repeat_unexpected (1 failure)
[RUN] vec_evens
[PASS] vec_evens
[RUN] vec_evens_abort
  FAIL REQUIRE(v.size() == 5) -- test aborted
[FAIL] vec_evens_abort (1 failure)
[RUN] unknown_throw
  ERROR unknown exception
[FAIL] unknown_throw (1 failure)
SUMMARY: 4 passed, 6 failed, 0 filtered out
```

```stdin
*_wrong*
```

```expected
[RUN] math_add_wrong
  FAIL CHECK_EQ(add(2, 2), 5): 4 vs 5
  FAIL CHECK_EQ(add(1, 1), 3): 2 vs 3
[FAIL] math_add_wrong (2 failures)
[RUN] math_divide_wrong_type
  FAIL CHECK_THROWS(divide(1, 0), std::out_of_range): threw another exception
[FAIL] math_divide_wrong_type (1 failure)
SUMMARY: 0 passed, 2 failed, 8 filtered out
```

```stdin
nomatch
```

```expected hidden
SUMMARY: 0 passed, 0 failed, 10 filtered out
```

```stdin
vec*
```

```expected hidden
[RUN] vec_evens
[PASS] vec_evens
[RUN] vec_evens_abort
  FAIL REQUIRE(v.size() == 5) -- test aborted
[FAIL] vec_evens_abort (1 failure)
SUMMARY: 1 passed, 1 failed, 8 filtered out
```

```stdin
unknown_throw
```

```expected hidden
[RUN] unknown_throw
  ERROR unknown exception
[FAIL] unknown_throw (1 failure)
SUMMARY: 0 passed, 1 failed, 9 filtered out
```

```checks
must ##\s*_?\w* :: Paste tokens with ## to give each registrar a unique name.
must catch\s*\(\s*\.\.\.\s*\) :: The runner must also catch unknown exceptions.
```
:::

:::exercise Bank API with explicit errors {hard}
Design a small bank library whose operations **never throw**: each returns a result holding either a
value or an error **code** from `enum class BankError`, and the operations that can't allocate are
`noexcept`. The program prints `ok`, `ok VALUE` or `error: CODE`.

**Commands** (account names are single words; amounts are integers):

| command | success output | errors, checked in this order |
| --- | --- | --- |
| `open NAME` | `ok` | `duplicate_account` |
| `deposit NAME X` | `ok NEW_BALANCE` | `unknown_account`, `invalid_amount` (X ≤ 0), `overflow` (balance would exceed the `long long` maximum) |
| `withdraw NAME X` | `ok NEW_BALANCE` | `unknown_account`, `invalid_amount`, `insufficient_funds` |
| `transfer A B X` | `ok BALANCE_OF_A` | `unknown_account` (A, then B), `same_account`, `invalid_amount`, `insufficient_funds`, `overflow` (for B) |
| `balance NAME` | `ok BALANCE` | `unknown_account` |
| `close NAME` | `ok` | `unknown_account`, `nonzero_balance` |

A failed operation changes nothing. In particular a transfer either debits **and** credits, or does
neither (check everything before modifying anything). Error codes print as their enumerator names
(`insufficient_funds`, ...).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd, name;
    while (std::cin >> cmd >> name) {
    }
}
```

```cpp solution
#include <charconv>
#include <concepts>
#include <functional>
#include <iostream>
#include <limits>
#include <map>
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

enum class BankError { unknown_account, duplicate_account, invalid_amount, insufficient_funds, same_account, nonzero_balance, overflow };

std::string_view to_string(BankError e) noexcept {
    switch (e) {
        case BankError::unknown_account: return "unknown_account";
        case BankError::duplicate_account: return "duplicate_account";
        case BankError::invalid_amount: return "invalid_amount";
        case BankError::insufficient_funds: return "insufficient_funds";
        case BankError::same_account: return "same_account";
        case BankError::nonzero_balance: return "nonzero_balance";
        case BankError::overflow: return "overflow";
    }
    return "?";
}

struct Unit {};   // "success without a value"

class Bank {
public:
    using R = Result<long long, BankError>;

    Result<Unit, BankError> open(const std::string& name) {          // may allocate: not noexcept
        if (accounts_.contains(name)) return Err{BankError::duplicate_account};
        accounts_[name] = 0;
        return Unit{};
    }
    R deposit(const std::string& name, long long amount) noexcept {
        return find(name).and_then([&](long long* balance) -> R {
            if (amount <= 0) return Err{BankError::invalid_amount};
            if (*balance > std::numeric_limits<long long>::max() - amount) return Err{BankError::overflow};
            return *balance += amount;
        });
    }
    R withdraw(const std::string& name, long long amount) noexcept {
        return find(name).and_then([&](long long* balance) -> R {
            if (amount <= 0) return Err{BankError::invalid_amount};
            if (*balance < amount) return Err{BankError::insufficient_funds};
            return *balance -= amount;
        });
    }
    // All checks first, then both updates: either everything happens or nothing does.
    R transfer(const std::string& from, const std::string& to, long long amount) noexcept {
        auto src = find(from);
        if (!src) return Err{src.error()};
        auto dst = find(to);
        if (!dst) return Err{dst.error()};
        if (from == to) return Err{BankError::same_account};
        if (amount <= 0) return Err{BankError::invalid_amount};
        long long* a = src.value();
        long long* b = dst.value();
        if (*a < amount) return Err{BankError::insufficient_funds};
        if (*b > std::numeric_limits<long long>::max() - amount) return Err{BankError::overflow};
        *a -= amount;
        *b += amount;
        return *a;
    }
    R balance(const std::string& name) noexcept {
        return find(name).map([](long long* b) { return *b; });
    }
    Result<Unit, BankError> close(const std::string& name) noexcept {
        auto acc = find(name);
        if (!acc) return Err{acc.error()};
        if (*acc.value() != 0) return Err{BankError::nonzero_balance};
        accounts_.erase(name);
        return Unit{};
    }

private:
    Result<long long*, BankError> find(const std::string& name) noexcept {
        auto it = accounts_.find(name);
        if (it == accounts_.end()) return Err{BankError::unknown_account};
        return &it->second;
    }
    std::map<std::string, long long> accounts_;
};

template <class T>
void print(const Result<T, BankError>& r) {
    if (!r) {
        std::cout << "error: " << to_string(r.error()) << '\n';
        return;
    }
    if constexpr (std::is_same_v<T, Unit>) std::cout << "ok\n";
    else std::cout << "ok " << r.value() << '\n';
}

int main() {
    Bank bank;
    std::string cmd, a, b;
    long long amount;
    while (std::cin >> cmd >> a) {
        if (cmd == "open") print(bank.open(a));
        else if (cmd == "close") print(bank.close(a));
        else if (cmd == "balance") print(bank.balance(a));
        else if (cmd == "deposit") { std::cin >> amount; print(bank.deposit(a, amount)); }
        else if (cmd == "withdraw") { std::cin >> amount; print(bank.withdraw(a, amount)); }
        else if (cmd == "transfer") { std::cin >> b >> amount; print(bank.transfer(a, b, amount)); }
    }
}
```

```hint
A private `find(name)` returning `Result<long long*, BankError>` (a pointer to the balance, or
`unknown_account`) lets every operation start with one line, or with
`find(name).and_then(...)`.
```

```hint
Overflow check without overflowing: `balance > LLONG_MAX - amount` (with `amount > 0`), using
`std::numeric_limits<long long>::max()`.
```

```stdin
open ann
open ann
open bob
deposit ann 100
deposit ann 0
withdraw ann 150
transfer ann bob 40
transfer ann ann 1
transfer ann zed 1
balance bob
close bob
withdraw bob 40
close bob
balance bob
```

```expected
ok
error: duplicate_account
ok
ok 100
error: invalid_amount
error: insufficient_funds
ok 60
error: same_account
error: unknown_account
ok 40
error: nonzero_balance
ok 0
ok
error: unknown_account
```

```stdin
open x
deposit x 9223372036854775807
deposit x 1
open y
deposit y 5
transfer y x 5
balance y
transfer q x 1
transfer x q 1
transfer x y -3
withdraw nobody 1
```

```expected hidden
ok
ok 9223372036854775807
error: overflow
ok
ok 5
error: overflow
ok 5
error: unknown_account
error: unknown_account
error: invalid_amount
error: unknown_account
```

```stdin
open a
close a
close a
open a
deposit a 7
withdraw a 7
withdraw a -1
transfer a a 0
balance a
```

```expected hidden
ok
ok
error: unknown_account
ok
ok 7
ok 0
error: invalid_amount
error: same_account
ok 0
```

```checks
must enum\s+class\s+BankError :: Report errors with an enum class BankError.
must noexcept :: Mark the non-allocating operations noexcept.
must Result\s*< :: Return each operation's outcome as a Result holding a value or a BankError.
```
:::

:::exercise Versioned records {hard}
A data format has two versions. Model them as `records::v1::Record` (`name`, `age`) and
`records::v2::Record` (`name`, `age`, `email`), with **`v2` an inline namespace**, so
`records::Record` is the current version. Provide `records::upgrade(const v1::Record&)` (the email
becomes `NAME@unknown`) and `records::serialize(const Record&)` giving `NAME,AGE,EMAIL`.

**Input:** lines until end of input, each `v1 NAME AGE` or `v2 NAME AGE EMAIL` (whitespace-separated).
For each line, print the current-version serialization, followed by ` (upgraded)` for v1 lines, or an
error `line N: MESSAGE` (lines numbered from 1). Errors, checked in this order:

- `empty line` (no fields),
- `unsupported version X` (first field not `v1`/`v2`),
- `wrong field count for vK` (3 fields for v1, 4 for v2),
- `bad age 'A'` (not an integer in `0..150`),
- `bad email 'E'` (v2 only; needs exactly one `@` with at least one character on each side).

Finally print `R records (U upgraded), E errors`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <charconv>
#include <cstddef>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

namespace records {

namespace v1 {
struct Record {
    std::string name;
    int age;
};
}

inline namespace v2 {
struct Record {
    std::string name;
    int age;
    std::string email;
};

inline Record upgrade(const v1::Record& old) { return Record{old.name, old.age, old.name + "@unknown"}; }

inline std::string serialize(const Record& r) {
    return r.name + "," + std::to_string(r.age) + "," + r.email;
}
}

}  // namespace records

using Parsed = std::variant<records::v1::Record, records::Record, std::string>;   // v1, v2, or an error

std::optional<int> parse_age(std::string_view s) {
    int v = 0;
    auto [end, ec] = std::from_chars(s.data(), s.data() + s.size(), v);
    if (ec != std::errc{} || end != s.data() + s.size() || v < 0 || v > 150) return std::nullopt;
    return v;
}

bool valid_email(std::string_view e) {
    auto at = e.find('@');
    return at != std::string_view::npos && at > 0 && at + 1 < e.size() && e.find('@', at + 1) == std::string_view::npos;
}

Parsed parse(const std::string& line) {
    std::istringstream in(line);
    std::vector<std::string> f;
    std::string w;
    while (in >> w) f.push_back(w);
    if (f.empty()) return std::string("empty line");
    const std::string& version = f[0];
    if (version != "v1" && version != "v2") return "unsupported version " + version;
    std::size_t expected = version == "v1" ? 3 : 4;
    if (f.size() != expected) return "wrong field count for " + version;
    auto age = parse_age(f[2]);
    if (!age) return "bad age '" + f[2] + "'";
    if (version == "v1") return records::v1::Record{f[1], *age};
    if (!valid_email(f[3])) return "bad email '" + f[3] + "'";
    return records::Record{f[1], *age, f[3]};
}

template <class... Ts> struct overloaded : Ts... { using Ts::operator()...; };

int main() {
    std::string line;
    int lineno = 0, ok = 0, upgraded = 0, errors = 0;
    while (std::getline(std::cin, line)) {
        ++lineno;
        std::visit(overloaded{
            [&](const records::v1::Record& r) {
                std::cout << records::serialize(records::upgrade(r)) << " (upgraded)\n";
                ++ok;
                ++upgraded;
            },
            [&](const records::Record& r) {
                std::cout << records::serialize(r) << '\n';
                ++ok;
            },
            [&](const std::string& error) {
                std::cout << "line " << lineno << ": " << error << '\n';
                ++errors;
            },
        }, parse(line));
    }
    std::cout << ok << " records (" << upgraded << " upgraded), " << errors << " errors\n";
}
```

```hint
Let your parser return a `std::variant<records::v1::Record, records::Record, std::string>` (old record,
current record, or error message) and handle the three cases with `std::visit`. Old records get
upgraded at that point, so the rest of the program only ever sees the current version.
```

```stdin
v1 ann 31
v2 bob 45 bob@example.com
v3 cy 20 c@x z
v2 di 22
```

```expected
ann,31,ann@unknown (upgraded)
bob,45,bob@example.com
line 3: unsupported version v3
line 4: wrong field count for v2
2 records (1 upgraded), 2 errors
```

```stdin
v1 ed abc
v2 fay 30 fay@
v2 gus 151 g@x

v1 hal 0
v2 ivy 40 a@b@c
v2 jo 150 @x
v1 kim 9 extra
```

```expected hidden
line 1: bad age 'abc'
line 2: bad email 'fay@'
line 3: bad age '151'
line 4: empty line
hal,0,hal@unknown (upgraded)
line 6: bad email 'a@b@c'
line 7: bad email '@x'
line 8: wrong field count for v1
1 records (1 upgraded), 7 errors
```

```stdin
v2 a 1 a@b
```

```expected hidden
a,1,a@b
1 records (0 upgraded), 0 errors
```

```checks
must inline\s+namespace\s+v2 :: Make v2 the inline (current) namespace.
must namespace\s+v1 :: Keep v1 as its own namespace.
must upgrade\s*\( :: Convert old records with an upgrade function.
```
:::

:::exercise Concept-checked plugin pipeline {hard}
Build a number-processing pipeline from **plugins**. A plugin ("stage") type `S` must satisfy a concept
`Stage`:

- `S::name` convertible to `std::string_view`,
- `static std::optional<S> S::parse(std::istream& args)` that reads the stage's arguments,
- `long long apply(long long) const` that is **`noexcept`** (check it in the concept with a
  `{ s.apply(x) } noexcept -> std::same_as<long long>;` requirement).

`register_stage<S>()` (constrained by the concept, plus a `static_assert` that `S` is nothrow copy
constructible) stores a type-erased factory under `S::name`. Implement four stages: `add K`, `mul K`,
`clamp LO HI` (invalid if `LO > HI`), and `abs` (no arguments).

**Input:** line 1 is the pipeline: stages separated by `|`, e.g. `add 3 | mul 2 | clamp 0 100`. Then
integers until end of input (tests keep all values within `long long`).
**Output:** on a bad pipeline, one line and nothing else: `stage I: empty`,
`stage I: unknown stage 'NAME'`, or `stage I: bad arguments for 'NAME'` (wrong, missing or extra
arguments), with stages numbered from 1. Otherwise `N stages`, then `X -> Y` for every input number.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);
}
```

```cpp solution
#include <algorithm>
#include <concepts>
#include <functional>
#include <iostream>
#include <map>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>
#include <vector>

template <class S>
concept Stage = requires(const S& s, long long x, std::istream& args) {
    { S::name } -> std::convertible_to<std::string_view>;
    { S::parse(args) } -> std::same_as<std::optional<S>>;
    { s.apply(x) } noexcept -> std::same_as<long long>;
};

using StageFn = std::function<long long(long long)>;
using Factory = std::function<std::optional<StageFn>(std::istream&)>;

std::map<std::string, Factory, std::less<>>& factories() {
    static std::map<std::string, Factory, std::less<>> f;
    return f;
}

template <Stage S>
void register_stage() {
    static_assert(std::is_nothrow_copy_constructible_v<S>, "stages are copied into the pipeline");
    factories()[std::string(S::name)] = [](std::istream& args) -> std::optional<StageFn> {
        std::optional<S> s = S::parse(args);
        if (!s) return std::nullopt;
        return StageFn([stage = *s](long long x) { return stage.apply(x); });
    };
}

struct Add {
    static constexpr std::string_view name = "add";
    long long k;
    static std::optional<Add> parse(std::istream& in) {
        long long k;
        if (!(in >> k)) return std::nullopt;
        return Add{k};
    }
    long long apply(long long x) const noexcept { return x + k; }
};

struct Mul {
    static constexpr std::string_view name = "mul";
    long long k;
    static std::optional<Mul> parse(std::istream& in) {
        long long k;
        if (!(in >> k)) return std::nullopt;
        return Mul{k};
    }
    long long apply(long long x) const noexcept { return x * k; }
};

struct Clamp {
    static constexpr std::string_view name = "clamp";
    long long lo, hi;
    static std::optional<Clamp> parse(std::istream& in) {
        long long lo, hi;
        if (!(in >> lo >> hi) || lo > hi) return std::nullopt;
        return Clamp{lo, hi};
    }
    long long apply(long long x) const noexcept { return std::clamp(x, lo, hi); }
};

struct Abs {
    static constexpr std::string_view name = "abs";
    static std::optional<Abs> parse(std::istream&) { return Abs{}; }
    long long apply(long long x) const noexcept { return x < 0 ? -x : x; }
};

static_assert(Stage<Add> && Stage<Mul> && Stage<Clamp> && Stage<Abs>);

int main() {
    register_stage<Add>();
    register_stage<Mul>();
    register_stage<Clamp>();
    register_stage<Abs>();

    std::string line;
    std::getline(std::cin, line);
    std::vector<StageFn> pipeline;
    std::istringstream spec(line);
    std::string segment;
    int index = 0;
    while (std::getline(spec, segment, '|')) {
        ++index;
        std::istringstream in(segment);
        std::string name;
        if (!(in >> name)) {
            std::cout << "stage " << index << ": empty\n";
            return 0;
        }
        auto it = factories().find(name);
        if (it == factories().end()) {
            std::cout << "stage " << index << ": unknown stage '" << name << "'\n";
            return 0;
        }
        auto fn = it->second(in);
        std::string extra;
        if (!fn || (in >> extra)) {
            std::cout << "stage " << index << ": bad arguments for '" << name << "'\n";
            return 0;
        }
        pipeline.push_back(std::move(*fn));
    }
    std::cout << pipeline.size() << " stages\n";
    long long x;
    while (std::cin >> x) {
        long long y = x;
        for (const auto& f : pipeline) y = f(y);
        std::cout << x << " -> " << y << '\n';
    }
}
```

```hint
Split the pipeline line with `std::getline(spec, segment, '|')`, and give each segment its own
`std::istringstream`: read the stage name, let the factory parse the arguments, then check that
nothing is left over.
```

```hint
The factory for `S` can be a lambda returning `std::optional<std::function<long long(long long)>>`: it
calls `S::parse`, and on success wraps a copy of the stage in a lambda that calls `apply`.
```

```stdin
add 3 | mul 2 | clamp 0 100
1 -10 60 0
```

```expected
3 stages
1 -> 8
-10 -> 0
60 -> 100
0 -> 6
```

```stdin
add 1 | shout
5
```

```expected
stage 2: unknown stage 'shout'
```

```stdin
clamp -5 5 | abs | clamp 2 3
-9 0 4 2
```

```expected hidden
3 stages
-9 -> 3
0 -> 2
4 -> 3
2 -> 2
```

```stdin
clamp 5 1
```

```expected hidden
stage 1: bad arguments for 'clamp'
```

```stdin
add 1 2
```

```expected hidden
stage 1: bad arguments for 'add'
```

```stdin
add 1 ||
```

```expected hidden
stage 2: empty
```

```stdin
abs | mul -3 | add 1000
-1 3 0 -400
```

```expected hidden
3 stages
-1 -> 997
3 -> 991
0 -> 1000
-400 -> -200
```

```checks
must concept\s+Stage :: Define the Stage concept.
must \}\s*noexcept\s*-> :: Require a noexcept apply in the concept.
must template\s*<\s*Stage\s+\w+\s*> :: Constrain register_stage with the concept.
must static_assert :: static_assert the copy requirement.
```
:::
