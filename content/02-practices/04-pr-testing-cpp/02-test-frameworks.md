---
title: Test Frameworks, Tiny and Real
summary: Build a tiny self-registering test framework (TEST, CHECK, REQUIRE and a runner) to see how frameworks work, then meet GoogleTest, Catch2 and doctest with their real APIs, and compare them.
---

## What a test framework does

A unit-test framework does four small jobs:

1. **Register** test functions, ideally without a hand-maintained list (forgetting to add a test to the
   list is a classic way to have tests that never run).
2. **Assert**: check conditions and record failures with a useful message.
3. **Run** the tests, isolating them from each other (a failing or throwing test doesn't stop the rest),
   optionally **filtering** by name.
4. **Report** results, and return a non-zero exit code on failure so CI notices.

## A tiny framework

The whole trick fits on one screen. Each `TEST(name)` defines a function **and** a static object whose
constructor adds that function to a registry before `main` starts. `CHECK` records a failure and
continues; `REQUIRE` records it and **aborts** the current test by throwing, which the runner catches.

```cpp run
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace mini {

struct TestCase {
    const char* name;
    void (*body)();
};

inline std::vector<TestCase>& registry() {   // function-local static: no init-order problems
    static std::vector<TestCase> tests;
    return tests;
}

struct Registrar {
    Registrar(const char* name, void (*body)()) { registry().push_back({name, body}); }
};

struct RequireFailure {};   // thrown by REQUIRE to abort the current test

inline int failures_in_test = 0;

inline void fail(const char* kind, const char* expression) {
    std::cout << "  " << kind << " failed: " << expression << '\n';
    ++failures_in_test;
}

inline int run_all() {
    int failed = 0;
    for (const TestCase& test : registry()) {
        failures_in_test = 0;
        try {
            test.body();
        } catch (const RequireFailure&) {
            // already reported
        } catch (const std::exception& e) {
            std::cout << "  unexpected exception: " << e.what() << '\n';
            ++failures_in_test;
        }
        std::cout << (failures_in_test == 0 ? "PASS " : "FAIL ") << test.name << '\n';
        if (failures_in_test != 0) ++failed;
    }
    std::cout << registry().size() - static_cast<std::size_t>(failed) << " passed, " << failed
              << " failed\n";
    return failed == 0 ? 0 : 1;
}

}  // namespace mini

#define TEST(name)                                          \
    void name();                                            \
    static const mini::Registrar name##_registrar(#name, name); \
    void name()

#define CHECK(expr) \
    do { if (!(expr)) mini::fail("CHECK", #expr); } while (false)

#define REQUIRE(expr) \
    do { if (!(expr)) { mini::fail("REQUIRE", #expr); throw mini::RequireFailure{}; } } while (false)

// ---- tests ----
TEST(addition_works) {
    CHECK(1 + 1 == 2);
    CHECK(2 + 2 == 4);
}

TEST(vector_front) {
    std::vector<int> v;
    REQUIRE(!v.empty());   // stops here: v.front() would be undefined behavior
    CHECK(v.front() == 1);
}

TEST(string_conversion) {
    CHECK(std::stoi("42") == 42);
    CHECK(std::stoi("x") == 0);   // throws std::invalid_argument
}

int main() {
    // A real main would return mini::run_all(); here we report and exit 0 for the page.
    mini::run_all();
}
```

```output
PASS addition_works
  REQUIRE failed: !v.empty()
FAIL vector_front
  unexpected exception: stoi
FAIL string_conversion
1 passed, 2 failed
```

Techniques worth noticing, because every real framework uses them:

- `#expr` **stringizes** the expression, so the failure message shows the source text.
- `name##_registrar` **pastes tokens** to create a unique variable name per test.
- `do { ... } while (false)` makes a multi-statement macro behave like one statement (safe after an
  unbraced `if`).
- The registry is a **function-local static**, which is initialized on first use. A namespace-scope
  `std::vector` might be constructed *after* the registrars in another file run (the "static
  initialization order fiasco").

> **Tip:** Use `CHECK` (continue) for independent facts, so one run reports every broken one. Use
> `REQUIRE` (abort) when later lines depend on the condition: `REQUIRE(ptr != nullptr)` before
> dereferencing, `REQUIRE(v.size() == 3)` before reading `v[2]`.

## The real frameworks

You would not write your own framework for a real project. The three most popular ones:

### GoogleTest (and GoogleMock)

The most widely used, in the classic xUnit style. `EXPECT_*` continues after a failure, `ASSERT_*` aborts
the test.

```cpp
#include <gtest/gtest.h>

TEST(StackTest, PushIncreasesSize) {          // TEST(SuiteName, TestName)
    Stack s;
    s.push(42);
    EXPECT_EQ(s.size(), 1);
    ASSERT_FALSE(s.empty());
    EXPECT_EQ(s.top(), 42);
}

class StackFixture : public ::testing::Test {  // a fixture: fresh object per test
protected:
    void SetUp() override { s.push(1); s.push(2); }
    Stack s;
};

TEST_F(StackFixture, PopReturnsLastPushed) {
    EXPECT_EQ(s.pop(), 2);
}

TEST(ParseTest, ThrowsOnGarbage) {
    EXPECT_THROW(parse("@@"), ParseError);
    EXPECT_NEAR(parse_double("0.1"), 0.1, 1e-12);
    EXPECT_DEATH(abort_on_null(nullptr), "null");   // death test: runs in a child process
}

class AbsTest : public ::testing::TestWithParam<std::pair<int, int>> {};
TEST_P(AbsTest, MatchesExpected) {                  // parameterized (table-driven) test
    auto [input, expected] = GetParam();
    EXPECT_EQ(std::abs(input), expected);
}
INSTANTIATE_TEST_SUITE_P(Values, AbsTest, ::testing::Values(std::pair{-1, 1}, std::pair{0, 0}));
```

Run a subset with `./tests --gtest_filter='Stack*:-*Slow*'`; link with `gtest_main` to get a `main`.

### Catch2

Tests are named with free-form strings, and one `REQUIRE(a == b)` macro decomposes the expression to print
both values on failure. `SECTION`s share setup code: the test case runs once per section, from the top.

```cpp
#include <catch2/catch_test_macros.hpp>
#include <catch2/generators/catch_generators.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

TEST_CASE("a stack grows and shrinks", "[stack]") {
    Stack s;                       // runs fresh for each SECTION
    s.push(1);

    SECTION("push adds to the top") {
        s.push(2);
        REQUIRE(s.top() == 2);     // on failure prints: s.top() == 2  with expansion: 1 == 2
    }
    SECTION("pop removes the top") {
        s.pop();
        CHECK(s.empty());
    }
}

TEST_CASE("abs is non-negative") {
    const int x = GENERATE(-5, -1, 0, 1, 5);   // the test runs once per value
    CHECK(std::abs(x) >= 0);
    CHECK_THAT(std::sqrt(2.0) * std::sqrt(2.0), Catch::Matchers::WithinRel(2.0, 1e-12));
    REQUIRE_THROWS_AS(parse("@@"), ParseError);
}
```

Catch2 also has BDD-style `SCENARIO`/`GIVEN`/`WHEN`/`THEN` macros and built-in micro-benchmarking.

### doctest

Catch2's syntax in a single, very fast-compiling header. Tests can live next to the code they test, and
`#define DOCTEST_CONFIG_DISABLE` removes them from production builds entirely.

```cpp
#define DOCTEST_CONFIG_IMPLEMENT_WITH_MAIN
#include <doctest/doctest.h>

int factorial(int n) { return n <= 1 ? 1 : n * factorial(n - 1); }

TEST_CASE("factorial") {
    CHECK(factorial(0) == 1);
    CHECK(factorial(5) == 120);
    CHECK(factorial(2) == doctest::Approx(2.0));
}
```

### Choosing

| | GoogleTest | Catch2 (v3) | doctest |
| --- | --- | --- | --- |
| Style | xUnit: suites, fixtures as classes | free-form names, sections | like Catch2 |
| Assertions | many `EXPECT_EQ`/`EXPECT_LT`/... | one `REQUIRE(expr)` with decomposition | same as Catch2 |
| Mocking | GoogleMock included | none (use a separate library) | none |
| Parameterized | `TEST_P` | `GENERATE` | subcases, templates |
| Build | compiled library | compiled library (v2 was header-only) | single header, fastest to compile |
| Typical users | Google, Chromium, LLVM, most companies | many open-source projects | projects that care about compile time |

All three integrate with CMake's **CTest** (`gtest_discover_tests`, `catch_discover_tests`,
`doctest_discover_tests`), IDEs and CI. Pick the one your project or company already uses; the testing
skills transfer directly between them. (Boost.Test and the macro-free C++20 library **ut** are other
options you'll meet.)

:::quiz
Why does `mini::registry()` return a function-local `static` vector instead of using a global
`std::vector<TestCase> registry;`?

- [ ] Function-local statics are faster.
- [x] A global vector in one source file might be constructed after another file's registrars already tried to add tests to it.
- [ ] Global vectors can't be modified.
- [ ] To make the registry thread-safe.

Initialization order of globals **across** translation units is unspecified. A function-local static is
initialized the first time the function is called, so it always exists before the first registration.
:::

:::quiz
In GoogleTest, what's the difference between `EXPECT_EQ(a, b)` and `ASSERT_EQ(a, b)`?

- [x] `EXPECT_EQ` records the failure and continues the test; `ASSERT_EQ` records it and returns from the test function.
- [ ] `ASSERT_EQ` is only checked in debug builds.
- [ ] `EXPECT_EQ` compares with `==`, `ASSERT_EQ` with `memcmp`.
- [ ] There is no difference.

They correspond to `CHECK` and `REQUIRE`. Use `ASSERT_*` when continuing after the failure would be
meaningless or dangerous.
:::

## Exercises

:::exercise Add REQUIRE {easy}
The tiny framework below has `CHECK`, but its `REQUIRE` is just a copy of `CHECK`, so a failed
precondition doesn't stop the test, and the test goes on to report misleading follow-up failures.

Make `REQUIRE` abort the current test: record the failure with `mini::fail("REQUIRE", #expr)`, then throw
`mini::RequireFailure{}`, and catch it in the runner (the test then counts as failed; the remaining tests
still run).

**Input:** the name of one test to run, or `all`.
**Output:** each failure line and each `PASS`/`FAIL` line as the runner prints them, then the summary.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

namespace mini {
struct TestCase {
    const char* name;
    void (*body)();
};
inline std::vector<TestCase>& registry() {
    static std::vector<TestCase> tests;
    return tests;
}
struct Registrar {
    Registrar(const char* name, void (*body)()) { registry().push_back({name, body}); }
};
struct RequireFailure {};
inline int failures_in_test = 0;
inline void fail(const char* kind, const char* expression) {
    std::cout << "  " << kind << " failed: " << expression << '\n';
    ++failures_in_test;
}
inline void run(const std::string& filter) {
    int passed = 0, failed = 0;
    for (const TestCase& test : registry()) {
        if (filter != "all" && filter != test.name) continue;
        failures_in_test = 0;
        test.body();
        std::cout << (failures_in_test == 0 ? "PASS " : "FAIL ") << test.name << '\n';
        (failures_in_test == 0 ? passed : failed)++;
    }
    std::cout << passed << " passed, " << failed << " failed\n";
}
}  // namespace mini

#define TEST(name)                                              \
    void name();                                                \
    static const mini::Registrar name##_registrar(#name, name); \
    void name()
#define CHECK(expr) \
    do { if (!(expr)) mini::fail("CHECK", #expr); } while (false)
#define REQUIRE(expr) \
    do { if (!(expr)) mini::fail("REQUIRE", #expr); } while (false)

// ---- tests (don't modify) ----
std::vector<int> parse_numbers(const std::string& text) {
    std::vector<int> out;
    int value = 0;
    bool in_number = false;
    for (char c : text) {
        if (c >= '0' && c <= '9') {
            value = value * 10 + (c - '0');
            in_number = true;
        } else if (in_number) {
            out.push_back(value);
            value = 0;
            in_number = false;
        }
    }
    if (in_number) out.push_back(value);
    return out;
}

TEST(parses_three_numbers) {
    const auto v = parse_numbers("1,2,3");
    REQUIRE(v.size() == 3);
    CHECK(v[0] == 1);
    CHECK(v[2] == 3);
}

TEST(parses_negative_numbers) {
    const auto v = parse_numbers("-4,5");
    REQUIRE(v.size() == 2);
    CHECK(v.at(0) == -4);
    CHECK(v.at(1) == 5);
}

TEST(empty_text_gives_nothing) {
    const auto v = parse_numbers("");
    REQUIRE(v.size() == 1);
    CHECK(v.at(0) == 0);
}

int main() {
    std::string filter;
    std::cin >> filter;
    mini::run(filter);
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

namespace mini {
struct TestCase {
    const char* name;
    void (*body)();
};
inline std::vector<TestCase>& registry() {
    static std::vector<TestCase> tests;
    return tests;
}
struct Registrar {
    Registrar(const char* name, void (*body)()) { registry().push_back({name, body}); }
};
struct RequireFailure {};
inline int failures_in_test = 0;
inline void fail(const char* kind, const char* expression) {
    std::cout << "  " << kind << " failed: " << expression << '\n';
    ++failures_in_test;
}
inline void run(const std::string& filter) {
    int passed = 0, failed = 0;
    for (const TestCase& test : registry()) {
        if (filter != "all" && filter != test.name) continue;
        failures_in_test = 0;
        try {
            test.body();
        } catch (const RequireFailure&) {
            // the failure was already reported; skip the rest of this test
        }
        std::cout << (failures_in_test == 0 ? "PASS " : "FAIL ") << test.name << '\n';
        (failures_in_test == 0 ? passed : failed)++;
    }
    std::cout << passed << " passed, " << failed << " failed\n";
}
}  // namespace mini

#define TEST(name)                                              \
    void name();                                                \
    static const mini::Registrar name##_registrar(#name, name); \
    void name()
#define CHECK(expr) \
    do { if (!(expr)) mini::fail("CHECK", #expr); } while (false)
#define REQUIRE(expr)                         \
    do {                                      \
        if (!(expr)) {                        \
            mini::fail("REQUIRE", #expr);     \
            throw mini::RequireFailure{};     \
        }                                     \
    } while (false)

// ---- tests (don't modify) ----
std::vector<int> parse_numbers(const std::string& text) {
    std::vector<int> out;
    int value = 0;
    bool in_number = false;
    for (char c : text) {
        if (c >= '0' && c <= '9') {
            value = value * 10 + (c - '0');
            in_number = true;
        } else if (in_number) {
            out.push_back(value);
            value = 0;
            in_number = false;
        }
    }
    if (in_number) out.push_back(value);
    return out;
}

TEST(parses_three_numbers) {
    const auto v = parse_numbers("1,2,3");
    REQUIRE(v.size() == 3);
    CHECK(v[0] == 1);
    CHECK(v[2] == 3);
}

TEST(parses_negative_numbers) {
    const auto v = parse_numbers("-4,5");
    REQUIRE(v.size() == 2);
    CHECK(v.at(0) == -4);
    CHECK(v.at(1) == 5);
}

TEST(empty_text_gives_nothing) {
    const auto v = parse_numbers("");
    REQUIRE(v.size() == 1);
    CHECK(v.at(0) == 0);
}

int main() {
    std::string filter;
    std::cin >> filter;
    mini::run(filter);
}
```

```hint
Inside the macro, use braces so both statements belong to the `if`:
`if (!(expr)) { mini::fail("REQUIRE", #expr); throw mini::RequireFailure{}; }`.
```

```hint
Without the `try`/`catch` in the runner, the first failing `REQUIRE` would terminate the whole program.
```

```stdin
all
```

```expected
PASS parses_three_numbers
  CHECK failed: v.at(0) == -4
FAIL parses_negative_numbers
  REQUIRE failed: v.size() == 1
FAIL empty_text_gives_nothing
1 passed, 2 failed
```

```stdin
empty_text_gives_nothing
```

```expected
  REQUIRE failed: v.size() == 1
FAIL empty_text_gives_nothing
0 passed, 1 failed
```

```stdin
parses_three_numbers
```

```expected hidden
PASS parses_three_numbers
1 passed, 0 failed
```

```checks
must throw\s+mini::RequireFailure :: REQUIRE must throw mini::RequireFailure.
must catch\s*\(\s*const\s+(mini::)?RequireFailure\s*& :: Catch RequireFailure in the runner.
```
:::

:::exercise Filter tests by name {medium}
Real runners select tests with filters. Implement GoogleTest's `--gtest_filter` syntax for the runner:

- a filter is a list of **positive** patterns separated by `:`, optionally followed by `-` and a list of
  **negative** patterns, also separated by `:`;
- in a pattern, `*` matches any sequence of characters (including none) and `?` matches exactly one;
- a test runs if its name matches **at least one** positive pattern and **no** negative pattern; if the
  positive list is empty (the filter is empty or starts with `-`), it counts as `*`.

**Input:** one line, the filter (possibly empty).
**Output:** `run NAME` for each selected test, in registration order, then `N test(s) selected`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

const std::vector<std::string> kTests = {
    "Stack.Push", "Stack.Pop", "Stack.PopEmptyThrows", "Queue.Push",
    "Queue.Pop", "Parser.Numbers", "Parser.SlowFuzz", "Math.Abs",
};

int main() {
    std::string filter;
    std::getline(std::cin, filter);
    int selected = 0;
    for (const std::string& name : kTests) {
        if (name == filter) {
            std::cout << "run " << name << '\n';
            ++selected;
        }
    }
    std::cout << selected << " test(s) selected\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

const std::vector<std::string> kTests = {
    "Stack.Push", "Stack.Pop", "Stack.PopEmptyThrows", "Queue.Push",
    "Queue.Pop", "Parser.Numbers", "Parser.SlowFuzz", "Math.Abs",
};

// Wildcard match with * and ?, by recursion on the pattern.
bool glob_match(std::string_view pattern, std::string_view text) {
    if (pattern.empty()) return text.empty();
    if (pattern.front() == '*') {
        for (std::size_t skip = 0; skip <= text.size(); ++skip)
            if (glob_match(pattern.substr(1), text.substr(skip))) return true;
        return false;
    }
    if (text.empty()) return false;
    if (pattern.front() != '?' && pattern.front() != text.front()) return false;
    return glob_match(pattern.substr(1), text.substr(1));
}

std::vector<std::string> split(const std::string& text, char sep) {
    std::vector<std::string> parts;
    if (text.empty()) return parts;
    std::size_t start = 0;
    while (true) {
        const auto end = text.find(sep, start);
        parts.push_back(text.substr(start, end - start));
        if (end == std::string::npos) break;
        start = end + 1;
    }
    return parts;
}

bool matches_any(const std::vector<std::string>& patterns, const std::string& name) {
    for (const auto& p : patterns)
        if (glob_match(p, name)) return true;
    return false;
}

int main() {
    std::string filter;
    std::getline(std::cin, filter);
    const auto dash = filter.find('-');
    std::vector<std::string> positive = split(filter.substr(0, dash), ':');
    const std::vector<std::string> negative =
        dash == std::string::npos ? std::vector<std::string>{} : split(filter.substr(dash + 1), ':');
    if (positive.empty()) positive.push_back("*");

    int selected = 0;
    for (const std::string& name : kTests) {
        if (matches_any(positive, name) && !matches_any(negative, name)) {
            std::cout << "run " << name << '\n';
            ++selected;
        }
    }
    std::cout << selected << " test(s) selected\n";
}
```

```hint
Write `glob_match(pattern, text)` first. At a `*`, try every possible number of characters for it to
swallow (0, 1, 2, ... up to the rest of the text) and recurse on the rest of the pattern.
```

```hint
Split the filter at the first `-` into the positive and negative halves, then split each half at `:`.
```

```stdin
Stack.*
```

```expected
run Stack.Push
run Stack.Pop
run Stack.PopEmptyThrows
3 test(s) selected
```

```stdin
*.Pop*:Math.???-*Throws
```

```expected
run Stack.Pop
run Queue.Pop
run Math.Abs
3 test(s) selected
```

```stdin
-*Slow*:Stack.*
```

```expected hidden
run Queue.Push
run Queue.Pop
run Parser.Numbers
run Math.Abs
4 test(s) selected
```

```stdin

```

```expected hidden
run Stack.Push
run Stack.Pop
run Stack.PopEmptyThrows
run Queue.Push
run Queue.Pop
run Parser.Numbers
run Parser.SlowFuzz
run Math.Abs
8 test(s) selected
```
:::

:::exercise Approximate equality {medium}
Never compare computed floating-point values with `==` in a test: `0.1 + 0.2 == 0.3` is false. Every
framework offers an approximate comparison (`EXPECT_NEAR`, Catch2's `WithinRel`/`WithinAbs`,
`doctest::Approx`). Implement one:

`approx_equal(a, b, rel, abs)` is true if `|a - b| <= max(abs, rel * max(|a|, |b|))`, with these special
cases: if either value is NaN the result is false (NaN equals nothing, not even NaN); if either value is
infinite, the result is true only if `a == b` (same infinity).

**Input:** lines `A B REL ABS`; numbers may be written `nan`, `inf` or `-inf`.
**Output:** `equal` or `different` per line.

```cpp starter
#include <iostream>
#include <string>

bool approx_equal(double a, double b, double rel, double abs) {
    return a == b;
}

int main() {
    std::string a, b, rel, abs;
    while (std::cin >> a >> b >> rel >> abs) {
        const bool eq = approx_equal(std::stod(a), std::stod(b), std::stod(rel), std::stod(abs));
        std::cout << (eq ? "equal" : "different") << '\n';
    }
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <iostream>
#include <string>

bool approx_equal(double a, double b, double rel, double abs) {
    if (std::isnan(a) || std::isnan(b)) return false;
    if (std::isinf(a) || std::isinf(b)) return a == b;
    const double tolerance = std::max(abs, rel * std::max(std::fabs(a), std::fabs(b)));
    return std::fabs(a - b) <= tolerance;
}

int main() {
    std::string a, b, rel, abs;
    while (std::cin >> a >> b >> rel >> abs) {
        const bool eq = approx_equal(std::stod(a), std::stod(b), std::stod(rel), std::stod(abs));
        std::cout << (eq ? "equal" : "different") << '\n';
    }
}
```

```hint
A relative tolerance alone fails near zero (`1e-20` vs `0` is "infinitely" different relatively), and an
absolute tolerance alone fails for large values. That's why the formula takes the larger of the two.
```

```hint
Handle the special values first: `std::isnan` and `std::isinf` from `<cmath>`. Then `inf - inf` (which is
NaN) never reaches the arithmetic.
```

```stdin
0.3 0.30000000000000004 1e-9 0
1 1.1 0.05 0
1000000 1000001 1e-6 0
```

```expected
equal
different
equal
```

```stdin
1e-20 0 1e-9 0
1e-20 0 1e-9 1e-12
nan nan 1 1
```

```expected
different
equal
different
```

```stdin
inf inf 0 0
inf -inf 1 1
inf 1e308 1 1
-0 0 0 0
1 2 0 1
```

```expected hidden
equal
different
different
equal
equal
```

```checks
must \bisnan\b :: Handle NaN explicitly.
must \bisinf\b :: Handle infinities explicitly.
```
:::
