---
title: Testable Code and a Tiny Unit-Test Framework
summary: Design code so it can be tested (pure cores, injected streams, clocks and randomness), then build a miniature unit-test framework with self-registering TEST macros, CHECK, CHECK_EQ and REQUIRE, and a runner that reports failures and exceptions.
---

## Testable by design

Code is testable when a test can **call it, control its inputs, and observe its outputs** without
side effects. Most untestable code fails one of three ways: it reads inputs from the world (`std::cin`,
files, the clock, a random device), it writes results to the world (`std::cout`, files, a database), or
it hides state in globals and singletons. The cures, most of which you've seen in earlier lessons:

- **Functional core, imperative shell.** Put the logic in pure functions that take values and return
  values; keep a thin layer that does the I/O and calls them. The core gets 95% of the tests.
- **Inject streams.** A function that takes `std::istream&` and `std::ostream&` works with `std::cin`
  and `std::cout` in production and with `std::istringstream`/`std::ostringstream` in tests.
- **Inject time and randomness.** Pass a clock interface (previous module) and a seeded engine or a
  seed (`std::mt19937 rng(seed)`), never call `std::random_device` or `now()` deep inside the logic.
- **Small units with explicit dependencies**, listed in constructors, instead of reaching for globals.

```cpp run
#include <iostream>
#include <sstream>
#include <string>

// The whole program's logic, written against streams instead of std::cin/std::cout.
void word_stats(std::istream& in, std::ostream& out) {
    std::string w;
    int words = 0;
    std::size_t longest = 0;
    while (in >> w) {
        ++words;
        if (w.size() > longest) longest = w.size();
    }
    out << words << " words, longest " << longest << '\n';
}

bool check(const std::string& input, const std::string& expected) {
    std::istringstream in(input);
    std::ostringstream out;
    word_stats(in, out);
    bool ok = out.str() == expected;
    std::cout << (ok ? "PASS " : "FAIL ") << '"' << input << "\"\n";
    return ok;
}

int main() {
    check("the quick brown fox", "4 words, longest 5\n");
    check("", "0 words, longest 0\n");
    check("  spaced   out  ", "2 words, longest 6\n");
    // production: word_stats(std::cin, std::cout);
}
```

```output
PASS "the quick brown fox"
PASS ""
PASS "  spaced   out  "
```

## A unit-test framework in 80 lines

Frameworks such as GoogleTest, Catch2 and doctest look magical, but their core is a few macros and a
registry. Building one teaches several expert techniques at once: **self-registration** through static
objects, **stringizing** with `#`, **token pasting** with `##`, `__LINE__`, and exceptions as
control flow for aborting a test.

```cpp run
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace mini {

struct TestCase {
    const char* name;
    void (*fn)();
};

inline std::vector<TestCase>& registry() {         // function-local static: no init-order problems
    static std::vector<TestCase> tests;
    return tests;
}

struct Registrar {
    Registrar(const char* name, void (*fn)()) { registry().push_back({name, fn}); }
};

inline int current_failures = 0;

struct AbortTest {};                                  // thrown by REQUIRE to stop the current test

inline void fail(const char* what, int line, const std::string& detail) {
    ++current_failures;
    std::cout << "    line " << line << ": " << what << " failed" << detail << '\n';
}

template <class A, class B>
std::string values(const A& a, const B& b) {
    std::ostringstream os;
    os << " (" << a << " vs " << b << ")";
    return os.str();
}

inline int run_all() {
    int passed = 0, failed = 0;
    for (const TestCase& t : registry()) {
        current_failures = 0;
        std::cout << "[ RUN  ] " << t.name << '\n';
        try {
            t.fn();
        } catch (const AbortTest&) {
        } catch (const std::exception& e) {
            ++current_failures;
            std::cout << "    unexpected exception: " << e.what() << '\n';
        }
        if (current_failures == 0) {
            ++passed;
            std::cout << "[  OK  ] " << t.name << '\n';
        } else {
            ++failed;
            std::cout << "[ FAIL ] " << t.name << '\n';
        }
    }
    std::cout << registry().size() << " tests, " << passed << " passed, " << failed << " failed\n";
    return failed;
}

}  // namespace mini

#define TEST(name)                                          \
    static void name();                                     \
    static mini::Registrar name##_registrar(#name, &name);  \
    static void name()

#define CHECK(expr) \
    do { if (!(expr)) mini::fail("CHECK(" #expr ")", __LINE__, ""); } while (false)

#define CHECK_EQ(a, b)                                                                  \
    do {                                                                                \
        const auto& va_ = (a);                                                          \
        const auto& vb_ = (b);                                                          \
        if (!(va_ == vb_)) mini::fail("CHECK_EQ(" #a ", " #b ")", __LINE__, mini::values(va_, vb_)); \
    } while (false)

#define REQUIRE(expr)                                                       \
    do {                                                                    \
        if (!(expr)) {                                                      \
            mini::fail("REQUIRE(" #expr ")", __LINE__, "");                 \
            throw mini::AbortTest{};                                        \
        }                                                                   \
    } while (false)

// ---------------- code under test ----------------
int gcd(int a, int b) { return b == 0 ? a : gcd(b, a % b); }

std::vector<std::string> split(const std::string& s, char sep) {
    std::vector<std::string> out(1);
    for (char c : s) {
        if (c == sep) out.emplace_back();
        else out.back() += c;
    }
    return out;
}

int parse_positive(const std::string& s) {
    if (s.empty() || s.find_first_not_of("0123456789") != std::string::npos)
        throw std::invalid_argument("not a positive number: " + s);
    return std::stoi(s);
}

// ---------------- tests ----------------
TEST(gcd_basics) {
    CHECK_EQ(gcd(12, 18), 6);
    CHECK_EQ(gcd(7, 13), 1);
}

TEST(gcd_with_zero) {
    CHECK_EQ(gcd(5, 0), 5);
    CHECK_EQ(gcd(0, 0), 1);          // a wrong expectation, to show a failure
}

TEST(split_fields) {
    auto parts = split("a,b,,c", ',');
    REQUIRE(parts.size() == 4);       // stop here if the size is wrong: indexing below would be UB
    CHECK_EQ(parts[0], "a");
    CHECK(parts[2].empty());
}

TEST(parse_reports_errors) {
    CHECK_EQ(parse_positive("42"), 42);
    CHECK_EQ(parse_positive("-1"), -1);   // throws: the test ends with an error
    CHECK(false);                          // never reached
}

int main() {
    int failed = mini::run_all();
    std::cout << "exit code would be " << (failed == 0 ? 0 : 1) << '\n';
    // A real runner returns that code so CI notices; these examples always exit with 0.
}
```

```output
[ RUN  ] gcd_basics
[  OK  ] gcd_basics
[ RUN  ] gcd_with_zero
    line 114: CHECK_EQ(gcd(0, 0), 1) failed (0 vs 1)
[ FAIL ] gcd_with_zero
[ RUN  ] split_fields
[  OK  ] split_fields
[ RUN  ] parse_reports_errors
    unexpected exception: not a positive number: -1
[ FAIL ] parse_reports_errors
4 tests, 2 passed, 2 failed
exit code would be 1
```

How each piece works:

- **`TEST(name)`** expands to three declarations: a forward declaration of `static void name();`, a
  static `Registrar` object whose constructor runs **before `main`** and adds `{"name", &name}` to the
  registry, and finally the function header, so the `{ ... }` you write after the macro becomes the
  function body. `#name` turns the identifier into a string; `name##_registrar` pastes tokens into a
  unique variable name.
- **The registry is a function-local static** (`registry()`), constructed on first use. A plain global
  `std::vector` could be used by a `Registrar` in another translation unit before it is constructed
  (the *static initialization order fiasco*).
- **`CHECK` records and continues**, so one run reports every broken expectation. **`REQUIRE` records
  and aborts** the test by throwing a private exception type that the runner swallows: use it when the
  rest of the test would be meaningless or unsafe (indexing a vector whose size check failed).
- **`CHECK_EQ` evaluates each argument exactly once** (into `va_`/`vb_`), so `CHECK_EQ(next(), 3)` doesn't
  call `next()` twice, and it prints both values. The values are formatted with `operator<<`, which
  is why it needs a helper function template.
- **Unexpected exceptions** are caught by the runner and turn the test into a failure instead of
  killing the whole run.
- **`do { ... } while (false)`** makes each macro a single statement, and the macro arguments are
  parenthesized (`(a)`) so expressions with commas or low-precedence operators work.

Real frameworks add fixtures (setup/teardown), test filtering on the command line, parameterized
tests, and output formats CI systems understand, but they are built on exactly these mechanisms.

> **Tip:** For your own projects, use one of the established frameworks (doctest and Catch2 are
> header-only and easy to add). Write one yourself only to learn, or when you can't add dependencies.

:::quiz
Why does the framework keep its test list in a function-local static (`registry()`) rather than in a
global `std::vector<TestCase> tests;`?

- [ ] Function-local statics are faster to access.
- [x] Registrars in other translation units may run before a global vector is constructed; a function-local static is constructed on first use.
- [ ] Global vectors can't be modified before `main`.
- [ ] To make the registry thread-safe at runtime.

The order of dynamic initialization across translation units is unspecified. Wrapping the object in a
function makes its construction happen on the first call, whichever translation unit makes it.
:::

:::quiz
`#define CHECK_EQ(a, b) if (!((a) == (b))) report(#a, #b)` is used as
`if (ready) CHECK_EQ(x, 1); else retry();`. What goes wrong?

- [ ] Nothing.
- [x] The `else` binds to the `if` inside the macro, so `retry()` runs when the check passes, not when `ready` is false.
- [ ] It doesn't compile because of the semicolon.
- [ ] `#a` can't stringize `x`.

Expanded, the code is `if (ready) if (!((x) == (1))) report(...); else retry();`, and an `else` belongs
to the nearest `if`. Wrapping the body in `do { ... } while (false)` makes the macro one statement and
fixes it.
:::

:::exercise Add CHECK_EQ {medium}
The framework below has `TEST`, `CHECK` and a runner. Add **`CHECK_EQ(a, b)`**: it evaluates each
argument exactly once and, if they differ, records a failure with the message
`CHECK_EQ(A, B) failed: X != Y`, where `A`/`B` are the argument texts and `X`/`Y` their values
(formatted with `operator<<`). Then the tests written below with `CHECK_EQ` will compile and run.

The runner only runs tests whose name contains the filter read from input (`*` means all).

**Input:** a filter word. **Output:** the runner's report.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

namespace mini {
struct TestCase { const char* name; void (*fn)(); };
inline std::vector<TestCase>& registry() { static std::vector<TestCase> r; return r; }
struct Registrar { Registrar(const char* n, void (*f)()) { registry().push_back({n, f}); } };
inline int failures = 0;
inline void fail(const std::string& message) {
    ++failures;
    std::cout << "    " << message << '\n';
}
inline void run(const std::string& filter) {
    int ran = 0, failed = 0;
    for (const auto& t : registry()) {
        if (filter != "*" && std::string(t.name).find(filter) == std::string::npos) continue;
        ++ran;
        failures = 0;
        t.fn();
        std::cout << (failures ? "FAIL " : "ok   ") << t.name << '\n';
        if (failures) ++failed;
    }
    std::cout << ran << " run, " << failed << " failed\n";
}
}

#define TEST(name) \
    static void name(); \
    static mini::Registrar name##_reg(#name, &name); \
    static void name()

#define CHECK(expr) do { if (!(expr)) mini::fail("CHECK(" #expr ") failed"); } while (false)

// TODO: #define CHECK_EQ(a, b) ...
#define CHECK_EQ(a, b) CHECK((a) == (b))

int calls = 0;
int next_id() { return ++calls; }
std::string shout(const std::string& s) { return s + "!"; }

TEST(id_sequence) {
    CHECK_EQ(next_id(), 1);
    CHECK_EQ(next_id(), 2);
}
TEST(id_wrong) {
    CHECK_EQ(next_id(), 99);
}
TEST(shout_simple) {
    CHECK_EQ(shout("hi"), std::string("hi!"));
}
TEST(shout_wrong) {
    CHECK_EQ(shout("a") + shout("b"), std::string("a!b"));
    CHECK(shout("").size() == 1);
}

int main() {
    std::string filter;
    std::cin >> filter;
    mini::run(filter);
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

namespace mini {
struct TestCase { const char* name; void (*fn)(); };
inline std::vector<TestCase>& registry() { static std::vector<TestCase> r; return r; }
struct Registrar { Registrar(const char* n, void (*f)()) { registry().push_back({n, f}); } };
inline int failures = 0;
inline void fail(const std::string& message) {
    ++failures;
    std::cout << "    " << message << '\n';
}
inline void run(const std::string& filter) {
    int ran = 0, failed = 0;
    for (const auto& t : registry()) {
        if (filter != "*" && std::string(t.name).find(filter) == std::string::npos) continue;
        ++ran;
        failures = 0;
        t.fn();
        std::cout << (failures ? "FAIL " : "ok   ") << t.name << '\n';
        if (failures) ++failed;
    }
    std::cout << ran << " run, " << failed << " failed\n";
}

template <class A, class B>
void check_eq(const A& a, const B& b, const char* text_a, const char* text_b) {
    if (a == b) return;
    std::ostringstream os;
    os << "CHECK_EQ(" << text_a << ", " << text_b << ") failed: " << a << " != " << b;
    fail(os.str());
}
}

#define TEST(name) \
    static void name(); \
    static mini::Registrar name##_reg(#name, &name); \
    static void name()

#define CHECK(expr) do { if (!(expr)) mini::fail("CHECK(" #expr ") failed"); } while (false)

#define CHECK_EQ(a, b) do { mini::check_eq((a), (b), #a, #b); } while (false)

int calls = 0;
int next_id() { return ++calls; }
std::string shout(const std::string& s) { return s + "!"; }

TEST(id_sequence) {
    CHECK_EQ(next_id(), 1);
    CHECK_EQ(next_id(), 2);
}
TEST(id_wrong) {
    CHECK_EQ(next_id(), 99);
}
TEST(shout_simple) {
    CHECK_EQ(shout("hi"), std::string("hi!"));
}
TEST(shout_wrong) {
    CHECK_EQ(shout("a") + shout("b"), std::string("a!b"));
    CHECK(shout("").size() == 1);
}

int main() {
    std::string filter;
    std::cin >> filter;
    mini::run(filter);
}
```

```hint
Let the macro pass the values **and** their texts to a function template:
`#define CHECK_EQ(a, b) do { mini::check_eq((a), (b), #a, #b); } while (false)`. Function arguments are
evaluated exactly once, and the template can print any type with `operator<<`.
```

```hint
Build the message in a `std::ostringstream` and hand it to `mini::fail`.
```

```stdin
*
```

```expected
ok   id_sequence
    CHECK_EQ(next_id(), 99) failed: 3 != 99
FAIL id_wrong
ok   shout_simple
    CHECK_EQ(shout("a") + shout("b"), std::string("a!b")) failed: a!b! != a!b
FAIL shout_wrong
4 run, 2 failed
```

```stdin
shout
```

```expected
ok   shout_simple
    CHECK_EQ(shout("a") + shout("b"), std::string("a!b")) failed: a!b! != a!b
FAIL shout_wrong
2 run, 1 failed
```

```stdin
wrong
```

```expected hidden
    CHECK_EQ(next_id(), 99) failed: 1 != 99
FAIL id_wrong
    CHECK_EQ(shout("a") + shout("b"), std::string("a!b")) failed: a!b! != a!b
FAIL shout_wrong
2 run, 2 failed
```

```stdin
nothing
```

```expected hidden
0 run, 0 failed
```

```checks
must define\s+CHECK_EQ\s*\(\s*a\s*,\s*b\s*\) :: Define the CHECK_EQ(a, b) macro.
must #\s*a :: Stringize the arguments with #a and #b.
```
:::

:::exercise Test through streams {medium}
Refactor the program so its logic is testable: write `void grade_report(std::istream& in, std::ostream& out)`
that reads `name score` pairs until end of input and writes one line per student, `NAME: GRADE`
(`A` for 90+, `B` for 80+, `C` for 70+, otherwise `F`), followed by `average X` (integer division of
the score sum by the count; `average 0` if there are no students).

Then, in `main`, **first** run two self-tests with `std::istringstream`/`std::ostringstream`:

1. input `"ann 95 bob 72"`, expected `"ann: A\nbob: C\naverage 83\n"`,
2. input `""`, expected `"average 0\n"`,

printing `self-test 1 PASS` (or `FAIL`) and `self-test 2 PASS`, and **then** run `grade_report` on
`std::cin`/`std::cout`.

**Input:** `name score` pairs. **Output:** the two self-test lines, then the report.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string name;
    int score, sum = 0, count = 0;
    while (std::cin >> name >> score) {
        char g = score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : 'F';
        std::cout << name << ": " << g << '\n';
        sum += score;
        ++count;
    }
    std::cout << "average " << (count ? sum / count : 0) << '\n';
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>

void grade_report(std::istream& in, std::ostream& out) {
    std::string name;
    int score, sum = 0, count = 0;
    while (in >> name >> score) {
        char g = score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : 'F';
        out << name << ": " << g << '\n';
        sum += score;
        ++count;
    }
    out << "average " << (count ? sum / count : 0) << '\n';
}

bool self_test(const std::string& input, const std::string& expected) {
    std::istringstream in(input);
    std::ostringstream out;
    grade_report(in, out);
    return out.str() == expected;
}

int main() {
    std::cout << "self-test 1 " << (self_test("ann 95 bob 72", "ann: A\nbob: C\naverage 83\n") ? "PASS" : "FAIL") << '\n';
    std::cout << "self-test 2 " << (self_test("", "average 0\n") ? "PASS" : "FAIL") << '\n';
    grade_report(std::cin, std::cout);
}
```

```hint
Inside `grade_report`, replace every `std::cin` with `in` and every `std::cout` with `out`. Nothing
else changes: that's how cheap this refactoring usually is.
```

```stdin
cy 88 di 59 ed 90
```

```expected
self-test 1 PASS
self-test 2 PASS
cy: B
di: F
ed: A
average 79
```

```stdin
```

```expected hidden
self-test 1 PASS
self-test 2 PASS
average 0
```

```stdin
zed 70
```

```expected hidden
self-test 1 PASS
self-test 2 PASS
zed: C
average 70
```

```checks
must void\s+grade_report\s*\(\s*std::istream\s*&\s*\w+\s*,\s*std::ostream\s*& :: Write grade_report(std::istream&, std::ostream&).
must std::istringstream :: Self-test with std::istringstream.
must grade_report\s*\(\s*std::cin\s*,\s*std::cout\s*\) :: Run the real report on std::cin and std::cout.
```
:::
