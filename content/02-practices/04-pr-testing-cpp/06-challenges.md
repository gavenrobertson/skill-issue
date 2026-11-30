---
title: "Testing C++: Challenges"
summary: Build a property-based tester that finds and shrinks counterexamples for buggy sorts, a mini test framework with fixtures and filters, a test suite that kills every mutant, a snapshot differ based on LCS, and the bowling kata with full validation.
---

These problems build the testing tools themselves and put your test-design skills under pressure. Most of
them have an exact output format with many edge cases, the way real tools do: a framework whose report
format drifts, or a shrinker that isn't deterministic, is useless in CI.

## Warm-up: predict the output

:::quiz
What is `failures` after this code runs, with `ready = true`, `a = 1` and `b = 5`?

```cpp
#define CHECK(x) if (!(x)) ++failures

int failures = 0;
if (ready) CHECK(a == 1); else CHECK(b == 2);
```

- [ ] `0`
- [x] `1`
- [ ] It does not compile.
- [ ] It's undefined behavior.

After expansion: `if (ready) if (!(a == 1)) ++failures; else if (!(b == 2)) ++failures;`. The `else`
binds to the **inner** `if`, so with `a == 1` the "else" branch runs and checks `b`. This is why assertion
macros are wrapped in `do { ... } while (false)`.
:::

:::quiz
What does this Catch2 test print?

```cpp
TEST_CASE("sections") {
    std::cout << "setup ";
    SECTION("a") { std::cout << "a "; }
    SECTION("b") { std::cout << "b "; }
}
```

- [ ] `setup a b `
- [x] `setup a setup b `
- [ ] `a b setup `
- [ ] `setup setup a b `

Catch2 runs the test case once per leaf section, from the top each time, so every section gets fresh
setup. That's how sections replace fixtures.
:::

## Problems

:::exercise Property-based sort tester {hard}
Write a property-based tester that finds a counterexample for a sort implementation and **shrinks** it.
The implementations and the generator are given; you write the tester.

**Generation.** Seed an `XorShift32` with the input seed. For case `k` from 1 to 300: the length is
`rng.next() % 9`, then each element is `static_cast<int>(rng.next() % 21) - 10`.

**Property.** `sort_under_test(v)` must equal `v` sorted with `std::ranges::sort`.

**Shrinking.** Starting from the failing vector, repeat:

1. for each index `i` from 0: if the vector without element `i` still fails, keep it, count one step, and
   start again from step 1;
2. otherwise, for each index `i` from 0, try replacing `v[i]` with, in order, `0`, `v[i] / 2` (C++
   integer division) and `v[i] - 1` if `v[i] > 0` or `v[i] + 1` if `v[i] < 0`, skipping any candidate
   equal to the current value: the first one that still fails is kept, counts one step, and you start
   again from step 1;
3. if neither step found anything, stop.

**Input:** `SEED VARIANT`, where `VARIANT` is `good`, `bug1`, `bug2`, `bug3` or `bug4`.
**Output:** `ok: 300 cases`, or `case K failed: [a, b, c]` followed by `shrunk in S steps: [x, y]`.
Vectors are printed as `[]`, `[5]` or `[1, -2, 3]`.

```cpp starter
#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

// ---- given (don't modify) ----
struct XorShift32 {
    std::uint32_t state;
    std::uint32_t next() {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        return state;
    }
};

std::string variant = "good";

std::vector<int> sort_under_test(std::vector<int> v) {
    if (variant == "bug1") {   // insertion sort that never places the last element
        for (std::size_t i = 1; i + 1 < v.size(); ++i)
            for (std::size_t j = i; j > 0 && v[j - 1] > v[j]; --j) std::swap(v[j - 1], v[j]);
    } else if (variant == "bug2") {   // drops duplicates
        std::ranges::sort(v);
        v.erase(std::unique(v.begin(), v.end()), v.end());
    } else if (variant == "bug3") {   // compares absolute values
        std::ranges::sort(v, [](int a, int b) { return std::abs(a) < std::abs(b); });
    } else if (variant == "bug4") {   // a single bubble-sort pass
        for (std::size_t i = 0; i + 1 < v.size(); ++i)
            if (v[i] > v[i + 1]) std::swap(v[i], v[i + 1]);
    } else {
        std::ranges::sort(v);
    }
    return v;
}

// ---- your tester ----
int main() {
    std::uint32_t seed = 0;
    std::cin >> seed >> variant;
    std::cout << "ok: 300 cases\n";
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

// ---- given (don't modify) ----
struct XorShift32 {
    std::uint32_t state;
    std::uint32_t next() {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        return state;
    }
};

std::string variant = "good";

std::vector<int> sort_under_test(std::vector<int> v) {
    if (variant == "bug1") {   // insertion sort that never places the last element
        for (std::size_t i = 1; i + 1 < v.size(); ++i)
            for (std::size_t j = i; j > 0 && v[j - 1] > v[j]; --j) std::swap(v[j - 1], v[j]);
    } else if (variant == "bug2") {   // drops duplicates
        std::ranges::sort(v);
        v.erase(std::unique(v.begin(), v.end()), v.end());
    } else if (variant == "bug3") {   // compares absolute values
        std::ranges::sort(v, [](int a, int b) { return std::abs(a) < std::abs(b); });
    } else if (variant == "bug4") {   // a single bubble-sort pass
        for (std::size_t i = 0; i + 1 < v.size(); ++i)
            if (v[i] > v[i + 1]) std::swap(v[i], v[i + 1]);
    } else {
        std::ranges::sort(v);
    }
    return v;
}

// ---- your tester ----
constexpr int kCases = 300;

bool fails(const std::vector<int>& v) {
    std::vector<int> expected = v;
    std::ranges::sort(expected);
    return sort_under_test(v) != expected;
}

std::vector<int> generate(XorShift32& rng) {
    std::vector<int> v(rng.next() % 9);
    for (int& x : v) x = static_cast<int>(rng.next() % 21) - 10;
    return v;
}

// One shrinking step: returns true and updates v if a smaller failing input was found.
bool shrink_once(std::vector<int>& v) {
    for (std::size_t i = 0; i < v.size(); ++i) {
        std::vector<int> candidate = v;
        candidate.erase(candidate.begin() + static_cast<long>(i));
        if (fails(candidate)) {
            v = candidate;
            return true;
        }
    }
    for (std::size_t i = 0; i < v.size(); ++i) {
        const int x = v[i];
        const int toward_zero = x > 0 ? x - 1 : (x < 0 ? x + 1 : 0);
        for (const int value : {0, x / 2, toward_zero}) {
            if (value == x) continue;
            std::vector<int> candidate = v;
            candidate[i] = value;
            if (fails(candidate)) {
                v = candidate;
                return true;
            }
        }
    }
    return false;
}

void print(const std::vector<int>& v) {
    std::cout << '[';
    for (std::size_t i = 0; i < v.size(); ++i) std::cout << (i ? ", " : "") << v[i];
    std::cout << ']';
}

int main() {
    std::uint32_t seed = 0;
    std::cin >> seed >> variant;
    XorShift32 rng{seed};
    for (int k = 1; k <= kCases; ++k) {
        std::vector<int> v = generate(rng);
        if (!fails(v)) continue;
        std::cout << "case " << k << " failed: ";
        print(v);
        std::cout << '\n';
        int steps = 0;
        while (shrink_once(v)) ++steps;
        std::cout << "shrunk in " << steps << " steps: ";
        print(v);
        std::cout << '\n';
        return 0;
    }
    std::cout << "ok: " << kCases << " cases\n";
}
```

```hint
Write `bool fails(const std::vector<int>&)` first (sort a copy with `std::ranges::sort` and compare). The
generator and the shrinker both build on it.
```

```hint
Make "one shrinking step" a function that returns `true` if it changed the vector. Then shrinking is
`while (shrink_once(v)) ++steps;`, and "start again from step 1" happens naturally.
```

```hint
For `v[i] == 0` every candidate equals the current value and is skipped; for `v[i] == 1`, both `1 / 2`
and `1 - 1` are `0`, which was already tried first. Trying it twice is harmless: it fails or passes the
same way.
```

```stdin
42 good
```

```expected
ok: 300 cases
```

```stdin
42 bug1
```

```expected
case 1 failed: [6, -4, 10, -10, -7, -4]
shrunk in 7 steps: [0, -1]
```

```stdin
42 bug2
```

```expected
case 1 failed: [6, -4, 10, -10, -7, -4]
shrunk in 4 steps: [-4, -4]
```

```stdin
7 bug3
```

```expected hidden
case 2 failed: [9, 2, 3, -4, 6, -3, 1]
shrunk in 8 steps: [-1, 0]
```

```stdin
2024 bug4
```

```expected hidden
case 2 failed: [-2, -6, 3, -4, -9, 6]
shrunk in 8 steps: [0, 0, -1]
```

```stdin
1 good
```

```expected hidden
ok: 300 cases
```
:::

:::exercise Test framework with fixtures and filters {hard}
Implement a small GoogleTest-like framework. The tests at the bottom of the starter are fixed (don't
modify them); the placeholder macros above them compile but do nothing. Replace them with a real
framework:

- `TEST(Suite, Name) { ... }` registers a test named `Suite.Name`;
- `TEST_F(Fixture, Name) { ... }` registers a test named `Fixture.Name` whose body runs as a member function
  of a **fresh** object derived from `Fixture` (so it can use the fixture's members directly); the fixture is
  constructed and destroyed for each test;
- `CHECK(expr)` records `CHECK failed: EXPR` and continues; `CHECK_EQ(a, b)` records
  `CHECK_EQ failed: A == B (VALUE_A vs VALUE_B)` and continues; `REQUIRE(expr)` records
  `REQUIRE failed: EXPR` and ends the test; an exception escaping a test records `exception: WHAT`. Each
  record is printed immediately, indented by two spaces. `EXPR`, `A` and `B` are the macro arguments'
  source text (`#expr`);
- tests run in definition order, filtered with GoogleTest's filter syntax (positive patterns separated
  by `:`, optionally `-` and negative patterns; `*` and `?` wildcards; an empty positive list means `*`).

**Input:** one line, the filter (possibly empty).
**Output:** for each selected test, `[ RUN      ] NAME`, its records (and the fixture's own output), then
`[       OK ] NAME` or `[  FAILED  ] NAME`. Finally `[==========] N test(s) ran`,
`[  PASSED  ] P test(s)`, and, only if some failed, `[  FAILED  ] F test(s): NAME, NAME` in run order.

```cpp starter
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

// ===== your framework: replace these placeholders =====
#define TEST(suite, name) void suite##_##name()
#define TEST_F(fixture, name) \
    struct fixture##_##name : fixture { void body(); }; \
    void fixture##_##name::body()
#define CHECK(expr) (void)(expr)
#define CHECK_EQ(a, b) (void)((a) == (b))
#define REQUIRE(expr) (void)(expr)
void run_tests(const std::string&) {}

// ===== tests (don't modify) =====
TEST(Math, Addition) {
    CHECK(1 + 1 == 2);
    CHECK_EQ(2 * 3, 6);
}

TEST(Math, Broken) {
    CHECK(2 + 2 == 5);
    CHECK_EQ(7 / 2, 3);
    CHECK_EQ(10 % 4, 3);
}

TEST(Strings, Concatenation) {
    std::string s = "ab";
    s += "cd";
    CHECK_EQ(s, std::string("abcd"));
    CHECK(s.size() == 4);
}

struct StackFixture {
    std::vector<int> stack;
    StackFixture() : stack{1, 2, 3} { std::cout << "  setup\n"; }
    ~StackFixture() { std::cout << "  teardown\n"; }
};

TEST_F(StackFixture, Pop) {
    stack.pop_back();
    CHECK_EQ(stack.size(), 2u);
    CHECK_EQ(stack.back(), 2);
}

TEST_F(StackFixture, Fresh) {
    CHECK_EQ(stack.size(), 3u);
    stack.clear();
}

TEST_F(StackFixture, RequireStops) {
    REQUIRE(stack.empty());
    std::cout << "  unreachable\n";
}

TEST(Parser, Throws) {
    CHECK(std::stoi("12") == 12);
    (void)std::stoi("oops");
    CHECK(false);
}

int main() {
    std::string filter;
    std::getline(std::cin, filter);
    run_tests(filter);
}
```

```cpp solution
#include <functional>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

// ===== your framework =====
namespace tf {

struct TestCase {
    std::string name;
    std::function<void()> body;
};

inline std::vector<TestCase>& registry() {
    static std::vector<TestCase> tests;
    return tests;
}

struct Registrar {
    Registrar(std::string name, std::function<void()> body) {
        registry().push_back({std::move(name), std::move(body)});
    }
};

struct RequireFailure {};

inline int failures_in_test = 0;

inline void record(const std::string& message) {
    std::cout << "  " << message << '\n';
    ++failures_in_test;
}

template <class A, class B>
void check_eq(const A& a, const B& b, const char* text_a, const char* text_b) {
    if (a == b) return;
    std::ostringstream out;
    out << "CHECK_EQ failed: " << text_a << " == " << text_b << " (" << a << " vs " << b << ")";
    record(out.str());
}

inline bool glob_match(std::string_view pattern, std::string_view text) {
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

inline std::vector<std::string> split(const std::string& text, char sep) {
    std::vector<std::string> parts;
    if (text.empty()) return parts;
    std::size_t start = 0;
    while (true) {
        const auto end = text.find(sep, start);
        parts.push_back(text.substr(start, end - start));
        if (end == std::string::npos) return parts;
        start = end + 1;
    }
}

inline bool selected(const std::string& filter, const std::string& name) {
    const auto dash = filter.find('-');
    std::vector<std::string> positive = split(filter.substr(0, dash), ':');
    const std::vector<std::string> negative =
        dash == std::string::npos ? std::vector<std::string>{} : split(filter.substr(dash + 1), ':');
    if (positive.empty()) positive.push_back("*");
    auto any = [&name](const std::vector<std::string>& patterns) {
        for (const auto& p : patterns)
            if (glob_match(p, name)) return true;
        return false;
    };
    return any(positive) && !any(negative);
}

inline void run_tests(const std::string& filter) {
    int ran = 0;
    std::vector<std::string> failed;
    for (const TestCase& test : registry()) {
        if (!selected(filter, test.name)) continue;
        ++ran;
        failures_in_test = 0;
        std::cout << "[ RUN      ] " << test.name << '\n';
        try {
            test.body();
        } catch (const RequireFailure&) {
            // already recorded
        } catch (const std::exception& e) {
            record(std::string("exception: ") + e.what());
        }
        if (failures_in_test == 0) {
            std::cout << "[       OK ] " << test.name << '\n';
        } else {
            std::cout << "[  FAILED  ] " << test.name << '\n';
            failed.push_back(test.name);
        }
    }
    std::cout << "[==========] " << ran << " test(s) ran\n";
    std::cout << "[  PASSED  ] " << ran - static_cast<int>(failed.size()) << " test(s)\n";
    if (!failed.empty()) {
        std::cout << "[  FAILED  ] " << failed.size() << " test(s): ";
        for (std::size_t i = 0; i < failed.size(); ++i) std::cout << (i ? ", " : "") << failed[i];
        std::cout << '\n';
    }
}

}  // namespace tf

#define TEST(suite, name)                                                                         \
    static void suite##_##name##_body();                                                          \
    static const tf::Registrar suite##_##name##_registrar(#suite "." #name, suite##_##name##_body); \
    static void suite##_##name##_body()

#define TEST_F(fixture, name)                                         \
    struct fixture##_##name##_test : fixture {                        \
        void body();                                                  \
    };                                                                \
    static const tf::Registrar fixture##_##name##_registrar(          \
        #fixture "." #name, [] {                                      \
            fixture##_##name##_test test;                             \
            test.body();                                              \
        });                                                           \
    void fixture##_##name##_test::body()

#define CHECK(expr) \
    do { if (!(expr)) tf::record(std::string("CHECK failed: ") + #expr); } while (false)

#define CHECK_EQ(a, b) tf::check_eq((a), (b), #a, #b)

#define REQUIRE(expr)                                                \
    do {                                                             \
        if (!(expr)) {                                               \
            tf::record(std::string("REQUIRE failed: ") + #expr);     \
            throw tf::RequireFailure{};                              \
        }                                                            \
    } while (false)

using tf::run_tests;

// ===== tests (don't modify) =====
TEST(Math, Addition) {
    CHECK(1 + 1 == 2);
    CHECK_EQ(2 * 3, 6);
}

TEST(Math, Broken) {
    CHECK(2 + 2 == 5);
    CHECK_EQ(7 / 2, 3);
    CHECK_EQ(10 % 4, 3);
}

TEST(Strings, Concatenation) {
    std::string s = "ab";
    s += "cd";
    CHECK_EQ(s, std::string("abcd"));
    CHECK(s.size() == 4);
}

struct StackFixture {
    std::vector<int> stack;
    StackFixture() : stack{1, 2, 3} { std::cout << "  setup\n"; }
    ~StackFixture() { std::cout << "  teardown\n"; }
};

TEST_F(StackFixture, Pop) {
    stack.pop_back();
    CHECK_EQ(stack.size(), 2u);
    CHECK_EQ(stack.back(), 2);
}

TEST_F(StackFixture, Fresh) {
    CHECK_EQ(stack.size(), 3u);
    stack.clear();
}

TEST_F(StackFixture, RequireStops) {
    REQUIRE(stack.empty());
    std::cout << "  unreachable\n";
}

TEST(Parser, Throws) {
    CHECK(std::stoi("12") == 12);
    (void)std::stoi("oops");
    CHECK(false);
}

int main() {
    std::string filter;
    std::getline(std::cin, filter);
    run_tests(filter);
}
```

```hint
Registration: each macro defines a function (or, for `TEST_F`, a struct derived from the fixture with a
`body()` member) **and** a static `Registrar` object whose constructor pushes `{name, callable}` into a
function-local static vector. `#suite "." #name` builds the name by string-literal concatenation.
```

```hint
For `TEST_F`, register a lambda that creates the derived object and calls `body()`:
`[] { Fixture_Name_test t; t.body(); }`. The fixture's constructor and destructor then run around every
test, including when `REQUIRE` throws out of the body.
```

```hint
`CHECK_EQ` needs the values, not just the text: make it call a function template
`check_eq(a, b, #a, #b)` that formats both values with an `std::ostringstream`.
```

```stdin

```

```expected
[ RUN      ] Math.Addition
[       OK ] Math.Addition
[ RUN      ] Math.Broken
  CHECK failed: 2 + 2 == 5
  CHECK_EQ failed: 10 % 4 == 3 (2 vs 3)
[  FAILED  ] Math.Broken
[ RUN      ] Strings.Concatenation
[       OK ] Strings.Concatenation
[ RUN      ] StackFixture.Pop
  setup
  teardown
[       OK ] StackFixture.Pop
[ RUN      ] StackFixture.Fresh
  setup
  teardown
[       OK ] StackFixture.Fresh
[ RUN      ] StackFixture.RequireStops
  setup
  REQUIRE failed: stack.empty()
  teardown
[  FAILED  ] StackFixture.RequireStops
[ RUN      ] Parser.Throws
  exception: stoi
[  FAILED  ] Parser.Throws
[==========] 7 test(s) ran
[  PASSED  ] 4 test(s)
[  FAILED  ] 3 test(s): Math.Broken, StackFixture.RequireStops, Parser.Throws
```

```stdin
Math.*
```

```expected
[ RUN      ] Math.Addition
[       OK ] Math.Addition
[ RUN      ] Math.Broken
  CHECK failed: 2 + 2 == 5
  CHECK_EQ failed: 10 % 4 == 3 (2 vs 3)
[  FAILED  ] Math.Broken
[==========] 2 test(s) ran
[  PASSED  ] 1 test(s)
[  FAILED  ] 1 test(s): Math.Broken
```

```stdin
*-StackFixture.*:Parser.*
```

```expected hidden
[ RUN      ] Math.Addition
[       OK ] Math.Addition
[ RUN      ] Math.Broken
  CHECK failed: 2 + 2 == 5
  CHECK_EQ failed: 10 % 4 == 3 (2 vs 3)
[  FAILED  ] Math.Broken
[ RUN      ] Strings.Concatenation
[       OK ] Strings.Concatenation
[==========] 3 test(s) ran
[  PASSED  ] 2 test(s)
[  FAILED  ] 1 test(s): Math.Broken
```

```stdin
StackFixture.?o?:Nothing.*
```

```expected hidden
[ RUN      ] StackFixture.Pop
  setup
  teardown
[       OK ] StackFixture.Pop
[==========] 1 test(s) ran
[  PASSED  ] 1 test(s)
```

```stdin
Nope.*
```

```expected hidden
[==========] 0 test(s) ran
[  PASSED  ] 0 test(s)
```
:::

:::exercise Kill every mutant {hard}
Write a test suite for `is_valid_date(year, month, day)` that kills every mutant.

The specification: the year is from 1 to 9999, the month from 1 to 12, and the day from 1 to the number
of days in that month (Gregorian calendar: April, June, September and November have 30 days; February has
29 days in leap years, otherwise 28; the rest have 31). A year is a leap year if it is divisible by 4 and
not by 100, or if it is divisible by 400.

The code under test contains seven mutants, selected by a global `mutant` number, each a single small
change. Your tests (written with `check(condition)`) must **pass** on the original (`mutant == 0`) and
**fail** on every mutant. Don't read `mutant` in your tests: test the behavior.

**Input:** one line of implementation numbers (`0` is the original, `1` to `7` the mutants).
**Output:** for each number in order, `original: PASS`/`original: FAIL` or `mutant K: killed`/
`mutant K: survived`; then, if any mutants were listed, `mutation score: KILLED/LISTED`.

```cpp starter
#include <iostream>

// ---- code under test (don't modify) ----
int mutant = 0;

bool is_leap(int y) {
    if (mutant == 1) return y % 4 == 0;
    if (mutant == 2) return y % 4 == 0 && y % 100 != 0;
    return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
}

int days_in_month(int y, int m) {
    if (m == 2) return is_leap(y) ? 29 : 28;
    if (m == 4 || m == 6 || m == 9 || (m == 11 && mutant != 5)) return 30;
    return 31;
}

bool is_valid_date(int y, int m, int d) {
    if (y < 1 || (mutant == 6 ? y >= 9999 : y > 9999)) return false;
    if (m < 1 || (mutant == 3 ? m >= 12 : m > 12)) return false;
    if (mutant == 4 ? d < 0 : d < 1) return false;
    return mutant == 7 ? d < days_in_month(y, m) : d <= days_in_month(y, m);
}

// ---- your tests ----
int failures = 0;
void check(bool condition) {
    if (!condition) ++failures;
}

void run_suite() {
}

int main() {
    int listed = 0, killed = 0, id = 0;
    while (std::cin >> id) {
        mutant = id;
        failures = 0;
        run_suite();
        if (id == 0) {
            std::cout << "original: " << (failures == 0 ? "PASS" : "FAIL") << '\n';
        } else {
            ++listed;
            if (failures > 0) ++killed;
            std::cout << "mutant " << id << ": " << (failures > 0 ? "killed" : "survived") << '\n';
        }
    }
    if (listed > 0) std::cout << "mutation score: " << killed << '/' << listed << '\n';
}
```

```cpp solution
#include <iostream>

// ---- code under test (don't modify) ----
int mutant = 0;

bool is_leap(int y) {
    if (mutant == 1) return y % 4 == 0;
    if (mutant == 2) return y % 4 == 0 && y % 100 != 0;
    return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
}

int days_in_month(int y, int m) {
    if (m == 2) return is_leap(y) ? 29 : 28;
    if (m == 4 || m == 6 || m == 9 || (m == 11 && mutant != 5)) return 30;
    return 31;
}

bool is_valid_date(int y, int m, int d) {
    if (y < 1 || (mutant == 6 ? y >= 9999 : y > 9999)) return false;
    if (m < 1 || (mutant == 3 ? m >= 12 : m > 12)) return false;
    if (mutant == 4 ? d < 0 : d < 1) return false;
    return mutant == 7 ? d < days_in_month(y, m) : d <= days_in_month(y, m);
}

// ---- your tests ----
int failures = 0;
void check(bool condition) {
    if (!condition) ++failures;
}

void year_range() {
    check(is_valid_date(1, 1, 1));
    check(is_valid_date(9999, 12, 31));
    check(!is_valid_date(0, 1, 1));
    check(!is_valid_date(10000, 1, 1));
}

void month_range() {
    check(is_valid_date(2024, 12, 1));
    check(!is_valid_date(2024, 0, 1));
    check(!is_valid_date(2024, 13, 1));
}

void day_range() {
    check(!is_valid_date(2024, 5, 0));
    check(is_valid_date(2024, 5, 31));
    check(!is_valid_date(2024, 5, 32));
}

void thirty_day_months() {
    for (int m : {4, 6, 9, 11}) {
        check(is_valid_date(2023, m, 30));
        check(!is_valid_date(2023, m, 31));
    }
}

void february_and_leap_years() {
    check(is_valid_date(2024, 2, 29));    // divisible by 4
    check(!is_valid_date(2023, 2, 29));   // not divisible by 4
    check(is_valid_date(2023, 2, 28));
    check(!is_valid_date(1900, 2, 29));   // century
    check(is_valid_date(2000, 2, 29));    // divisible by 400
}

void run_suite() {
    year_range();
    month_range();
    day_range();
    thirty_day_months();
    february_and_leap_years();
}

int main() {
    int listed = 0, killed = 0, id = 0;
    while (std::cin >> id) {
        mutant = id;
        failures = 0;
        run_suite();
        if (id == 0) {
            std::cout << "original: " << (failures == 0 ? "PASS" : "FAIL") << '\n';
        } else {
            ++listed;
            if (failures > 0) ++killed;
            std::cout << "mutant " << id << ": " << (failures > 0 ? "killed" : "survived") << '\n';
        }
    }
    if (listed > 0) std::cout << "mutation score: " << killed << '/' << listed << '\n';
}
```

```hint
Every boundary in the spec deserves a valid value **on** it and an invalid value just **past** it: year 1
and 0, 9999 and 10000, month 12 and 13, day 1 and 0, the last day of a month and the day after.
```

```hint
The leap-year rule has three parts, so it needs three kinds of year: divisible by 4 only (2024), by 100
but not 400 (1900), and by 400 (2000).
```

```stdin
0 1 2 3
```

```expected
original: PASS
mutant 1: killed
mutant 2: killed
mutant 3: killed
mutation score: 3/3
```

```stdin
0 4 5
```

```expected
original: PASS
mutant 4: killed
mutant 5: killed
mutation score: 2/2
```

```stdin
6 7 0
```

```expected hidden
mutant 6: killed
mutant 7: killed
original: PASS
mutation score: 2/2
```

```stdin
0 1 2 3 4 5 6 7
```

```expected hidden
original: PASS
mutant 1: killed
mutant 2: killed
mutant 3: killed
mutant 4: killed
mutant 5: killed
mutant 6: killed
mutant 7: killed
mutation score: 7/7
```

```checks
mustnot run_suite[\s\S]*\bmutant\s*[=!]= :: Your tests must not look at the mutant number.
```
:::

:::exercise Snapshot diff {hard}
When a golden test fails, the developer needs a readable **diff**. Write one based on the longest common
subsequence (LCS) of lines, the algorithm behind `diff`.

Let `E` be the expected (golden) lines and `A` the actual lines. Compute `L[i][j]`, the length of the LCS of
the **suffixes** `E[i..]` and `A[j..]`. Then walk from `i = 0, j = 0`:

- if `E[i] == A[j]`: an unchanged line, advance both;
- else if `L[i + 1][j] >= L[i][j + 1]`: a removed line `E[i]`, advance `i`;
- else: an added line `A[j]`, advance `j`;
- when one side is exhausted, the rest of the other side is removed (or added) lines.

Print unchanged lines as `  LINE`, removed as `- LINE` and added as `+ LINE`. To keep the diff short, an
unchanged line is shown only if it is at most `C` positions away (in the sequence of diff lines) from a
removed or added line; each maximal run of hidden lines is replaced by a single `...` line.

**Input:** the context size `C` on the first line, then the expected lines, a line `---`, and the actual
lines.
**Output:** `snapshot matches` if there are no differences; otherwise the diff, then
`R line(s) removed, A line(s) added`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int context = 0;
    std::cin >> context;
    std::string line;
    std::getline(std::cin, line);
    std::vector<std::string> expected, actual;
    bool second = false;
    while (std::getline(std::cin, line)) {
        if (line == "---" && !second) second = true;
        else (second ? actual : expected).push_back(line);
    }
    std::cout << "snapshot matches\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

struct DiffLine {
    char tag;   // ' ', '-' or '+'
    std::string text;
};

std::vector<DiffLine> diff(const std::vector<std::string>& e, const std::vector<std::string>& a) {
    const std::size_t n = e.size(), m = a.size();
    std::vector<std::vector<int>> lcs(n + 1, std::vector<int>(m + 1, 0));
    for (std::size_t i = n; i-- > 0;)
        for (std::size_t j = m; j-- > 0;)
            lcs[i][j] = e[i] == a[j] ? lcs[i + 1][j + 1] + 1 : std::max(lcs[i + 1][j], lcs[i][j + 1]);

    std::vector<DiffLine> out;
    std::size_t i = 0, j = 0;
    while (i < n && j < m) {
        if (e[i] == a[j]) {
            out.push_back({' ', e[i]});
            ++i;
            ++j;
        } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
            out.push_back({'-', e[i++]});
        } else {
            out.push_back({'+', a[j++]});
        }
    }
    while (i < n) out.push_back({'-', e[i++]});
    while (j < m) out.push_back({'+', a[j++]});
    return out;
}

int main() {
    int context = 0;
    std::cin >> context;
    std::string line;
    std::getline(std::cin, line);
    std::vector<std::string> expected, actual;
    bool second = false;
    while (std::getline(std::cin, line)) {
        if (line == "---" && !second) second = true;
        else (second ? actual : expected).push_back(line);
    }

    const std::vector<DiffLine> lines = diff(expected, actual);
    const long total = static_cast<long>(lines.size());
    std::vector<bool> shown(lines.size(), false);
    int removed = 0, added = 0;
    for (long k = 0; k < total; ++k) {
        const char tag = lines[static_cast<std::size_t>(k)].tag;
        if (tag == ' ') continue;
        (tag == '-' ? removed : added)++;
        for (long d = std::max(0L, k - context); d <= std::min(total - 1, k + context); ++d)
            shown[static_cast<std::size_t>(d)] = true;
    }
    if (removed == 0 && added == 0) {
        std::cout << "snapshot matches\n";
        return 0;
    }
    bool in_gap = false;
    for (std::size_t k = 0; k < lines.size(); ++k) {
        if (!shown[k]) {
            if (!in_gap) std::cout << "...\n";
            in_gap = true;
            continue;
        }
        in_gap = false;
        std::cout << lines[k].tag << ' ' << lines[k].text << '\n';
    }
    std::cout << removed << " line(s) removed, " << added << " line(s) added\n";
}
```

```hint
Fill the LCS table backwards: `L[i][j] = E[i] == A[j] ? L[i+1][j+1] + 1 : max(L[i+1][j], L[i][j+1])`,
with row `n` and column `m` all zeros. The table has `(n + 1) x (m + 1)` entries.
```

```hint
Build the whole list of diff lines first. Then mark every line within `C` positions of a change as shown,
and print, collapsing each run of unmarked lines into one `...`.
```

```stdin
1
id,name
1,ada
2,bob
3,cy
---
id,name
1,ada
2,bea
3,cy
```

```expected
...
  1,ada
- 2,bob
+ 2,bea
  3,cy
1 line(s) removed, 1 line(s) added
```

```stdin
0
a
b
---
a
b
```

```expected
snapshot matches
```

```stdin
0
one
two
three
four
five
---
zero
one
two
four
five
six
```

```expected hidden
+ zero
...
- three
...
+ six
1 line(s) removed, 2 line(s) added
```

```stdin
2
x
---
```

```expected hidden
- x
1 line(s) removed, 0 line(s) added
```

```stdin
1
a
b
c
d
e
f
---
b
c
d
e
g
```

```expected hidden
- a
  b
...
  e
- f
+ g
2 line(s) removed, 1 line(s) added
```
:::

:::exercise Bowling kata {hard}
The bowling score kata (Robert C. Martin) is a TDD classic because its rules are simple to state and
full of edge cases. Score one game per input line, validating it fully.

**Rules.** A game has 10 frames. In frames 1 to 9, a **strike** (10 pins with the first roll) ends the
frame and scores 10 plus the next two rolls; otherwise the frame has two rolls, and a **spare** (both rolls
knock down 10) scores 10 plus the next roll; an **open** frame scores its pins. In the 10th frame, a
strike or spare earns bonus rolls so that the frame has three rolls, otherwise two; the 10th frame scores
the sum of its rolls.

**Validation**, reporting only the first error:

1. if any token is not an integer from 0 to 10 (digits only): `error: invalid roll 'TOKEN'` (first such
   token);
2. then, frame by frame: two rolls in frames 1 to 9 totaling more than 10, or in the 10th frame a second
   roll that exceeds the pins left after a non-strike first roll, or a third roll that exceeds the pins
   left after a strike followed by a non-strike: `error: frame N has more than 10 pins`;
3. rolls after the 10th frame is complete: `error: too many rolls`.

**Output** for a valid (possibly unfinished) game: `frames: S1 S2 ...` with the **running total** after
each frame whose score is already determined (a strike or spare needs its bonus rolls; the 10th frame
needs all its rolls), stopping at the first frame that isn't, or `frames: -` if none is; then
`total: T` if all 10 frames are scored, otherwise `total: incomplete`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << "frames: -\ntotal: incomplete\n";
    }
}
```

```cpp solution
#include <iostream>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

constexpr int kFrames = 10;
constexpr int kPins = 10;

struct GameError : std::runtime_error {
    using std::runtime_error::runtime_error;
};

std::optional<int> parse_roll(const std::string& token) {
    if (token.empty() || token.size() > 2) return std::nullopt;
    for (char c : token)
        if (c < '0' || c > '9') return std::nullopt;
    const int value = std::stoi(token);
    if (value > kPins) return std::nullopt;
    return value;
}

std::string frame_error(int frame) {
    return "frame " + std::to_string(frame) + " has more than 10 pins";
}

// Validates the rolls and returns the index of the first roll of each frame that has started.
std::vector<std::size_t> frame_starts(const std::vector<int>& r) {
    std::vector<std::size_t> starts;
    std::size_t i = 0;
    for (int frame = 1; frame <= kFrames && i < r.size(); ++frame) {
        starts.push_back(i);
        if (frame < kFrames) {
            if (r[i] == kPins) {
                i += 1;
            } else {
                if (i + 1 < r.size() && r[i] + r[i + 1] > kPins) throw GameError(frame_error(frame));
                i += 2;
            }
            continue;
        }
        // 10th frame
        const std::size_t available = r.size() - i;
        if (available >= 2 && r[i] < kPins && r[i] + r[i + 1] > kPins) throw GameError(frame_error(frame));
        if (available >= 3 && r[i] == kPins && r[i + 1] < kPins && r[i + 1] + r[i + 2] > kPins)
            throw GameError(frame_error(frame));
        const bool bonus = available >= 2 && (r[i] == kPins || r[i] + r[i + 1] == kPins);
        const std::size_t length = bonus ? 3 : 2;
        if (available > length) throw GameError("too many rolls");
        i += available;
    }
    if (i < r.size()) throw GameError("too many rolls");
    return starts;
}

void score_game(const std::string& line) {
    std::istringstream in(line);
    std::vector<int> rolls;
    std::string token;
    while (in >> token) {
        const auto roll = parse_roll(token);
        if (!roll) {
            std::cout << "error: invalid roll '" << token << "'\n";
            return;
        }
        rolls.push_back(*roll);
    }
    std::vector<std::size_t> starts;
    try {
        starts = frame_starts(rolls);
    } catch (const GameError& e) {
        std::cout << "error: " << e.what() << '\n';
        return;
    }

    std::vector<int> totals;
    int running = 0;
    for (std::size_t f = 0; f < starts.size(); ++f) {
        const std::size_t s = starts[f];
        const auto roll = [&](std::size_t k) -> std::optional<int> {
            if (s + k < rolls.size()) return rolls[s + k];
            return std::nullopt;
        };
        std::optional<int> score;
        if (f + 1 < kFrames) {
            if (rolls[s] == kPins) {
                if (roll(1) && roll(2)) score = kPins + *roll(1) + *roll(2);
            } else if (roll(1)) {
                if (rolls[s] + *roll(1) == kPins) {
                    if (roll(2)) score = kPins + *roll(2);
                } else {
                    score = rolls[s] + *roll(1);
                }
            }
        } else if (roll(1)) {
            const bool bonus = rolls[s] == kPins || rolls[s] + *roll(1) == kPins;
            if (!bonus) score = rolls[s] + *roll(1);
            else if (roll(2)) score = rolls[s] + *roll(1) + *roll(2);
        }
        if (!score) break;
        running += *score;
        totals.push_back(running);
    }

    std::cout << "frames:";
    if (totals.empty()) std::cout << " -";
    for (int t : totals) std::cout << ' ' << t;
    std::cout << '\n';
    if (static_cast<int>(totals.size()) == kFrames) std::cout << "total: " << running << '\n';
    else std::cout << "total: incomplete\n";
}

}  // namespace

int main() {
    std::string line;
    while (std::getline(std::cin, line)) score_game(line);
}
```

```hint
Separate the three jobs: parse the tokens into rolls, walk the rolls frame by frame to validate them and
record where each frame starts, then score each frame from its start index. Scoring is easy once you know
the start of every frame.
```

```hint
A strike in frame 9 takes its bonus from the 10th frame's rolls, and a strike in the 10th frame earns two
more rolls that belong to the 10th frame itself. Index-based scoring ("the next two rolls after this
frame's first roll") handles both without special cases.
```

```hint
In the 10th frame after a strike, the second and third rolls form a fresh rack only if the second roll was
also a strike: `10 10 10` is valid, `10 5 6` is not.
```

```stdin
10 10 10 10 10 10 10 10 10 10 10 10
9 1 9 1 9 1 9 1 9 1 9 1 9 1 9 1 9 1 9 1 9
3 4 10 5
```

```expected
frames: 30 60 90 120 150 180 210 240 270 300
total: 300
frames: 19 38 57 76 95 114 133 152 171 190
total: 190
frames: 7
total: incomplete
```

```stdin
5 6
0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1
x 1
11
```

```expected
error: frame 1 has more than 10 pins
error: too many rolls
error: invalid roll 'x'
error: invalid roll '11'
```

```stdin

10 5 4
0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 10 5 6
0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 10 10 7
0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 7 4
0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 7 3 10 1
10 10 10 10 10 10 10 10 10 10 10
```

```expected hidden
frames: -
total: incomplete
frames: 19 28
total: incomplete
error: frame 10 has more than 10 pins
frames: 0 0 0 0 0 0 0 0 0 27
total: 27
error: frame 10 has more than 10 pins
error: too many rolls
frames: 30 60 90 120 150 180 210 240 270
total: incomplete
```

```stdin
1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1
10 9
-1
4 6 5 5 10 3
```

```expected hidden
frames: 2 4 6 8 10 12 14 16 18 20
total: 20
frames: -
total: incomplete
error: invalid roll '-1'
frames: 15 35
total: incomplete
```
:::
