---
title: Testing Built In
summary: "#[test], assert macros, should_panic, #[cfg(test)] modules, integration and doc tests, and cargo test next to GoogleTest; assert! versus debug_assert! versus C's assert; and how a test harness works, by building one with catch_unwind."
---

## Tests are part of the language

In C++, testing means choosing a framework (GoogleTest, Catch2, doctest, Boost.Test), adding it as a
dependency, and registering tests with macros. Rust has a test framework built into the compiler and
Cargo: mark a function `#[test]` and run `cargo test`.

:::compare A unit test
```cpp
// add.cpp + add_test.cpp, linked with gtest_main
#include <gtest/gtest.h>
#include <stdexcept>

int add(int a, int b) { return a + b; }
int parse_digit(char c) {
    if (c < '0' || c > '9') throw std::invalid_argument("not a digit");
    return c - '0';
}

TEST(Math, AddsSmallNumbers) {
    EXPECT_EQ(add(2, 2), 4);
    ASSERT_NE(add(2, 2), 5) << "arithmetic is broken";
}

TEST(Math, RejectsLetters) {
    EXPECT_THROW(parse_digit('x'), std::invalid_argument);
}
```

```rust
// src/lib.rs: tests live next to the code
pub fn add(a: i32, b: i32) -> i32 { a + b }
pub fn parse_digit(c: char) -> u32 {
    c.to_digit(10).expect("not a digit")
}

#[cfg(test)]          // compiled only for `cargo test`
mod tests {
    use super::*;     // private items are visible: tests are a child module

    #[test]
    fn adds_small_numbers() {
        assert_eq!(add(2, 2), 4);
        assert_ne!(add(2, 2), 5, "arithmetic is broken");
    }

    #[test]
    #[should_panic(expected = "not a digit")]
    fn rejects_letters() {
        parse_digit('x');
    }
}
```
:::

What the Rust side shows:

- **`#[test]`** marks a test function; there is no registration macro and no suite/name split.
- **`#[cfg(test)]`** compiles the module only when building tests, like an `#ifdef UNIT_TESTS` that Cargo
  sets for you. Because `tests` is a child module, `use super::*;` gives it access to **private**
  functions too, without `friend` or `#define private public` hacks.
- **Assertions** are ordinary macros: `assert!(cond)`, `assert_eq!(a, b)`, `assert_ne!(a, b)`, each
  with optional format arguments for the message. A failing assertion **panics**, which fails the test.
  There is no "non-fatal" `EXPECT_*` variant: a test stops at its first failure.
- **`#[should_panic]`** is the counterpart of `EXPECT_THROW` / `EXPECT_DEATH`; `expected = "..."`
  checks that the panic message contains the text.

Other forms:

```rust
#[test]
fn parses() -> Result<(), std::num::ParseIntError> {
    let n: i32 = "42".parse()?;   // `?` fails the test with the error
    assert_eq!(n, 42);
    Ok(())
}

#[test]
#[ignore = "needs a network"]     // skipped unless `cargo test -- --ignored`
fn talks_to_server() { /* ... */ }
```

A failing `assert_eq!` prints both sides using their `Debug` formatting:

```text
---- tests::adds_small_numbers stdout ----
thread 'tests::adds_small_numbers' panicked at src/lib.rs:12:9:
assertion `left == right` failed
  left: 5
 right: 4
```

## Running tests

```text
$ cargo test
running 2 tests
test tests::adds_small_numbers ... ok
test tests::rejects_letters - should panic ... ok

test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s

   Doc-tests mylib
running 1 test
test src/lib.rs - add (line 3) ... ok
```

| | GoogleTest | `cargo test` |
| --- | --- | --- |
| run a subset | `--gtest_filter=Math.*` | `cargo test adds` (substring of the path), `-- --exact` |
| show output of passing tests | always shown | captured; `-- --nocapture` to show it |
| parallelism | sequential by default | **parallel threads by default**; `-- --test-threads=1` |
| skipped tests | `GTEST_SKIP()`, `DISABLED_` prefix | `#[ignore]`, run with `-- --ignored` |
| fixtures | `TEST_F` + class with `SetUp`/`TearDown` | plain helper functions; `Drop` for teardown |
| parameterized | `TEST_P` + `INSTANTIATE_TEST_SUITE_P` | a loop over cases, or a macro generating tests |
| mocking | gMock | traits + test implementations (or crates like `mockall`) |

> **Pitfall:** Because tests run on parallel threads, tests that share global state (a `static`, the
> current directory, environment variables, a fixed temporary file name) interfere with each other. Keep
> tests independent, or run that group with `--test-threads=1`.

### Integration tests, doc tests and benchmarks

- **Integration tests** live in `tests/*.rs`. Each file is a separate crate that can only use your
  library's **public** API, the way a user would.
- **Doc tests**: code blocks in `///` documentation comments are compiled and run by `cargo test`, so
  examples in the documentation cannot silently rot:

  ````rust
  /// Adds two numbers.
  ///
  /// ```
  /// assert_eq!(mylib::add(2, 3), 5);
  /// ```
  pub fn add(a: i32, b: i32) -> i32 { a + b }
  ````

  Code-block attributes control them: ` ```ignore `, ` ```no_run ` (compile only), ` ```should_panic `,
  ` ```compile_fail ` (the example must **not** compile, handy for documenting what the API forbids).
- **Benchmarks**: the built-in `#[bench]` is nightly-only, so stable projects use the `criterion` or
  `divan` crates through `cargo bench`, the counterparts of Google Benchmark. They use
  `std::hint::black_box` to stop the optimizer from deleting the code being measured, the job
  `benchmark::DoNotOptimize` does in C++.

## assert!, debug_assert! and C's assert

C and C++ `assert` disappears when `NDEBUG` is defined, which release builds usually do. Rust separates the
two intents: `assert!` is **always** checked, and `debug_assert!` is checked only when `debug_assertions` is
on (Cargo's `dev` profile, not `release`).

:::compare Assertions that vanish
```cpp run
#define NDEBUG          // what a typical release build defines
#include <cassert>
#include <iostream>

int main() {
    int balance = -5;
    assert(balance >= 0);   // compiled out by NDEBUG
    std::cout << "still running with balance " << balance << '\n';
}
```

```output
still running with balance -5
```

```rust run
fn main() {
    let balance = std::hint::black_box(-5);
    // this site compiles with -C opt-level=1, which turns debug_assertions off
    debug_assert!(balance >= 0);   // compiled out
    println!("still running with balance {balance}");
    println!("debug_assertions: {}", cfg!(debug_assertions));
}
```

```output
still running with balance -5
debug_assertions: false
```
:::

```rust run panics
fn main() {
    let balance = std::hint::black_box(-5);
    println!("checking...");
    assert!(balance >= 0, "balance went negative: {balance}"); // always checked
    println!("unreachable");
}
```

```output
checking...
```

Use `assert!` for conditions whose violation would make continuing unsafe or meaningless (and for every
check in tests), and `debug_assert!` for expensive internal consistency checks you can afford only in
development.

## Inside a test harness

`cargo test` compiles your crate with a generated `main` that collects every `#[test]` function, runs each
one on its own thread, and reports which ones panicked. You can build the core of that yourself:
`std::panic::catch_unwind` runs a closure and returns `Err` if it panicked, much like a `try`/`catch` around a
C++ test body.

:::compare A minimal test runner
```cpp run
#include <functional>
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

void check_eq(long a, long b) {
    if (a != b) throw std::runtime_error(std::to_string(a) + " != " + std::to_string(b));
}

int main() {
    std::vector<std::pair<std::string, std::function<void()>>> tests = {
        {"adds", [] { check_eq(2 + 2, 4); }},
        {"multiplies", [] { check_eq(3 * 3, 10); }},
        {"indexes", [] { std::vector<int> v{1}; (void)v.at(5); }},
    };
    int passed = 0, failed = 0;
    for (auto& [name, body] : tests) {
        try { body(); ++passed; std::cout << "test " << name << " ... ok\n"; }
        catch (const std::exception&) { ++failed; std::cout << "test " << name << " ... FAILED\n"; }
    }
    std::cout << passed << " passed; " << failed << " failed\n";
}
```

```output
test adds ... ok
test multiplies ... FAILED
test indexes ... FAILED
1 passed; 2 failed
```

```rust run
use std::panic;

fn main() {
    panic::set_hook(Box::new(|_| {})); // silence the default "panicked at" message
    let tests: Vec<(&str, fn())> = vec![
        ("adds", || assert_eq!(2 + 2, 4)),
        ("multiplies", || assert_eq!(3 * 3, 10)),
        ("indexes", || {
            let v = vec![1];
            let _ = v[std::hint::black_box(5)];
        }),
    ];
    let (mut passed, mut failed) = (0, 0);
    for (name, body) in tests {
        if panic::catch_unwind(body).is_ok() {
            passed += 1;
            println!("test {name} ... ok");
        } else {
            failed += 1;
            println!("test {name} ... FAILED");
        }
    }
    println!("{passed} passed; {failed} failed");
}
```

```output
test adds ... ok
test multiplies ... FAILED
test indexes ... FAILED
1 passed; 2 failed
```
:::

Notice what the C++ runner can **not** catch: had the third test used `v[5]` instead of `v.at(5)`, it would
be undefined behavior, not an exception; and a null pointer dereference crashes the whole runner (that is
what GoogleTest death tests fork a process for). In Rust, out-of-bounds indexing, overflow, `unwrap` on
`None` and failed assertions are all panics, so one harness catches them all.

> **Note:** `catch_unwind` is for harnesses and for stopping panics at FFI boundaries, not for ordinary
> error handling, which uses `Result`. It also only works when panics unwind; with `panic = "abort"` the
> process just ends. Closures that capture `&mut` state need `AssertUnwindSafe(...)` to be accepted.

:::quiz
Two `#[test]` functions both increment and then read the same `static COUNTER: AtomicU32`, and each asserts
that it reads exactly the value it expects. Why can `cargo test` be flaky?

- [ ] Atomics are not allowed in tests
- [x] Tests run concurrently on several threads by default, so the increments interleave
- [ ] Each test gets a fresh copy of every static
- [ ] `cargo test` runs tests in random order on purpose

libtest runs tests in parallel. Shared global state makes tests depend on each other's timing; use local
state or `--test-threads=1`.
:::

:::quiz
Which of these checks are still performed in a `cargo build --release` binary with default settings?

- [x] `assert!(i < v.len())`
- [ ] `debug_assert!(i < v.len())`
- [x] the bounds check in `v[i]`
- [ ] the overflow check in `a + b`

`assert!` and indexing bounds checks are always on. `debug_assert!` and arithmetic overflow checks follow
`debug-assertions` and `overflow-checks`, which are off in the release profile.
:::

:::exercise A table-driven test runner {easy}
`is_leap` below has a bug (it forgets the "divisible by 400" rule). **Do not fix it**: write the harness
that finds it.

**Input:** lines `YEAR EXPECTED`, where `EXPECTED` is `true` or `false`.
**Output:**

```text
running N tests
test leap_YEAR ... ok        (or ... FAILED), one line per case in input order

test result: ok. P passed; F failed
```

The result word is `ok` if nothing failed, otherwise `FAILED`. There is an empty line before the result.

```rust starter
use std::io::BufRead;

// the function under test: leave the bug in
fn is_leap(year: u32) -> bool {
    year % 4 == 0 && year % 100 != 0
}

fn main() {
    let cases: Vec<String> = std::io::stdin().lock().lines().map(|l| l.unwrap()).collect();
    println!("running {} tests", cases.len());
    let _ = is_leap(2000);
}
```

```rust solution
use std::io::BufRead;

// the function under test: leave the bug in
fn is_leap(year: u32) -> bool {
    year % 4 == 0 && year % 100 != 0
}

fn main() {
    let cases: Vec<(u32, bool)> = std::io::stdin()
        .lock()
        .lines()
        .map(|l| {
            let l = l.unwrap();
            let (y, e) = l.split_once(' ').unwrap();
            (y.parse().unwrap(), e.trim() == "true")
        })
        .collect();
    println!("running {} tests", cases.len());
    let (mut passed, mut failed) = (0, 0);
    for (year, expected) in cases {
        let ok = is_leap(year) == expected;
        if ok {
            passed += 1;
        } else {
            failed += 1;
        }
        println!("test leap_{year} ... {}", if ok { "ok" } else { "FAILED" });
    }
    println!();
    println!("test result: {}. {passed} passed; {failed} failed", if failed == 0 { "ok" } else { "FAILED" });
}
```

```stdin
1996 true
2000 true
1900 false
2023 false
```

```expected
running 4 tests
test leap_1996 ... ok
test leap_2000 ... FAILED
test leap_1900 ... ok
test leap_2023 ... ok

test result: FAILED. 3 passed; 1 failed
```

```stdin
2024 true
```

```expected
running 1 tests
test leap_2024 ... ok

test result: ok. 1 passed; 0 failed
```

```checks
must year\s*%\s*100\s*!=\s*0 :: Leave is_leap as it is: the harness should catch its bug.
mustnot 400 :: Do not fix is_leap.
```
:::

:::exercise Port expected-exception tests {medium}
Port this C++ test runner to Rust. Where C++ catches exceptions, Rust catches **panics** with
`std::panic::catch_unwind`; the function under test panics instead of throwing (integer division by zero
and `i64::MIN / -1` both panic in Rust, while in C++ they are undefined behavior, hence the explicit
checks).

```cpp
#include <climits>
#include <iostream>
#include <stdexcept>
#include <string>

long long div_floor(long long a, long long b) {
    if (b == 0 || (a == LLONG_MIN && b == -1)) throw std::domain_error("bad division");
    long long q = a / b;
    if ((a % b != 0) && ((a < 0) != (b < 0))) --q;
    return q;
}

int main() {
    std::string name, expect;
    long long a, b;
    int passed = 0, failed = 0;
    while (std::cin >> name >> a >> b >> expect) {
        bool should_throw = expect == "panic", ok;
        try {
            long long got = div_floor(a, b);
            ok = !should_throw && std::to_string(got) == expect;
        } catch (const std::domain_error&) {
            ok = should_throw;
        }
        std::cout << "test " << name << (should_throw ? " - should panic" : "") << " ... "
                  << (ok ? "ok" : "FAILED") << '\n';
        (ok ? passed : failed)++;
    }
    std::cout << "test result: " << (failed ? "FAILED" : "ok") << ". " << passed << " passed; "
              << failed << " failed\n";
}
```

**Input:** lines `NAME A B EXPECT` where `EXPECT` is an integer or `panic`.
**Output:** exactly what the C++ program prints. In Rust, `div_floor` must **not** check for the bad cases
itself: let `/` and `%` panic, and catch that. Silence the panic messages with `std::panic::set_hook`.

```rust starter
use std::io::Read;

fn div_floor(a: i64, b: i64) -> i64 {
    let q = a / b;
    if a % b != 0 && ((a < 0) != (b < 0)) { q - 1 } else { q }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let _ = div_floor(7, 2);
    println!("test result: ok. 0 passed; 0 failed");
}
```

```rust solution
use std::io::Read;
use std::panic;

fn div_floor(a: i64, b: i64) -> i64 {
    let q = a / b;
    if a % b != 0 && ((a < 0) != (b < 0)) { q - 1 } else { q }
}

fn main() {
    panic::set_hook(Box::new(|_| {}));
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let t: Vec<&str> = input.split_whitespace().collect();
    let (mut passed, mut failed) = (0, 0);
    for c in t.chunks(4) {
        let (name, a, b, expect) = (c[0], c[1].parse::<i64>().unwrap(), c[2].parse::<i64>().unwrap(), c[3]);
        let should_panic = expect == "panic";
        let ok = match panic::catch_unwind(|| div_floor(a, b)) {
            Ok(got) => !should_panic && got.to_string() == expect,
            Err(_) => should_panic,
        };
        println!(
            "test {name}{} ... {}",
            if should_panic { " - should panic" } else { "" },
            if ok { "ok" } else { "FAILED" }
        );
        if ok {
            passed += 1;
        } else {
            failed += 1;
        }
    }
    println!(
        "test result: {}. {passed} passed; {failed} failed",
        if failed > 0 { "FAILED" } else { "ok" }
    );
}
```

```hint
`panic::catch_unwind(|| div_floor(a, b))` returns `Ok(value)` or `Err(payload)`. The closure only
captures `i64`s by reference, which is unwind safe, so no `AssertUnwindSafe` is needed.
```

```stdin
pos 7 2 3
neg -7 2 -4
zero 1 0 panic
wrong 9 3 4
```

```expected
test pos ... ok
test neg ... ok
test zero - should panic ... ok
test wrong ... FAILED
test result: FAILED. 3 passed; 1 failed
```

```stdin
min -9223372036854775808 -1 panic
nopanic 4 -2 panic
exact -8 -2 4
```

```expected hidden
test min - should panic ... ok
test nopanic - should panic ... FAILED
test exact ... ok
test result: FAILED. 2 passed; 1 failed
```

```stdin
```

```expected
test result: ok. 0 passed; 0 failed
```

```checks
must catch_unwind :: Catch panics with std::panic::catch_unwind.
must set_hook :: Silence the panic messages with set_hook.
mustnot b\s*==\s*0 :: Let the division panic instead of checking for zero.
```
:::

:::exercise A cargo test runner {hard}
Write a miniature `cargo test`: it filters, skips ignored tests, runs the rest while catching panics, and
prints a summary.

**Input:** the first line holds the command-line arguments (possibly empty): at most one filter word, and
any of the flags `--exact`, `--ignored`, `--include-ignored`. Every following line is a test:

```text
NAME [ignore] [should_panic] : A OP B == C
```

Names may contain `::`; the separator before the body is ` : ` (a colon with a space on each side).
The test body is `assert_eq!(A OP B, C)` evaluated with `i32` arithmetic, where `OP` is `+ - * / %`
(overflow, division by zero and a failed assertion all panic).

**Rules (like libtest):**

- A test is **filtered out** if a filter is given and the name does not contain it (with `--exact`: is not
  equal to it). With `--ignored`, non-ignored tests are also filtered out.
- A remaining `ignore` test is reported `ignored` unless `--ignored` or `--include-ignored` is given.
- A test passes if it does not panic, or, for `should_panic` tests, if it panics.

**Output:**

```text
running N tests                       (N = tests not filtered out)
test NAME ... ok                      one line per test, sorted by name;
test NAME - should panic ... ok       should_panic tests have this suffix;
test NAME ... FAILED                  results: ok, FAILED or ignored
test NAME ... ignored

failures:                             (only if something failed: the failed names,
    NAME                               sorted, indented 4 spaces, then an empty line)

test result: ok. P passed; F failed; I ignored; 0 measured; X filtered out
```

There is an empty line after the test lines; the result word is `FAILED` if anything failed.

```rust starter
use std::io::BufRead;

fn main() {
    let lines: Vec<String> = std::io::stdin().lock().lines().map(|l| l.unwrap()).collect();
    println!("running {} tests", lines.len() - 1);
}
```

```rust solution
use std::io::BufRead;
use std::panic;

struct Test {
    name: String,
    ignore: bool,
    should_panic: bool,
    body: (i32, String, i32, i32),
}

fn run_body(&(a, ref op, b, c): &(i32, String, i32, i32)) {
    let got = match op.as_str() {
        "+" => a + b,
        "-" => a - b,
        "*" => a * b,
        "/" => a / b,
        _ => a % b,
    };
    assert_eq!(got, c);
}

fn main() {
    panic::set_hook(Box::new(|_| {}));
    let lines: Vec<String> = std::io::stdin().lock().lines().map(|l| l.unwrap()).collect();
    let args: Vec<&str> = lines[0].split_whitespace().collect();
    let exact = args.contains(&"--exact");
    let only_ignored = args.contains(&"--ignored");
    let include_ignored = args.contains(&"--include-ignored");
    let filter = args.iter().find(|a| !a.starts_with("--")).copied();

    let mut tests: Vec<Test> = lines[1..]
        .iter()
        .filter(|l| !l.trim().is_empty())
        .map(|l| {
            let (head, expr) = l.split_once(" : ").unwrap();
            let h: Vec<&str> = head.split_whitespace().collect();
            let e: Vec<&str> = expr.split_whitespace().collect();
            Test {
                name: h[0].to_string(),
                ignore: h.contains(&"ignore"),
                should_panic: h.contains(&"should_panic"),
                body: (e[0].parse().unwrap(), e[1].to_string(), e[2].parse().unwrap(), e[4].parse().unwrap()),
            }
        })
        .collect();
    tests.sort_by(|a, b| a.name.cmp(&b.name));

    let total = tests.len();
    let selected: Vec<&Test> = tests
        .iter()
        .filter(|t| match filter {
            Some(f) if exact => t.name == f,
            Some(f) => t.name.contains(f),
            None => true,
        })
        .filter(|t| !only_ignored || t.ignore)
        .collect();

    println!("running {} tests", selected.len());
    let (mut passed, mut ignored) = (0, 0);
    let mut failures = Vec::new();
    for t in &selected {
        let suffix = if t.should_panic { " - should panic" } else { "" };
        let result = if t.ignore && !only_ignored && !include_ignored {
            ignored += 1;
            "ignored"
        } else {
            let panicked = panic::catch_unwind(|| run_body(&t.body)).is_err();
            if panicked == t.should_panic {
                passed += 1;
                "ok"
            } else {
                failures.push(t.name.clone());
                "FAILED"
            }
        };
        println!("test {}{suffix} ... {result}", t.name);
    }
    println!();
    if !failures.is_empty() {
        println!("failures:");
        for f in &failures {
            println!("    {f}");
        }
        println!();
    }
    println!(
        "test result: {}. {passed} passed; {} failed; {ignored} ignored; 0 measured; {} filtered out",
        if failures.is_empty() { "ok" } else { "FAILED" },
        failures.len(),
        total - selected.len()
    );
}
```

```hint
Parse every test into a struct first, sort by name, then apply the filters. "Filtered out" is simply the
total minus the number selected.
```

```hint
`catch_unwind(|| run_body(&t.body)).is_err()` tells you whether the body panicked; compare that with
`should_panic`.
```

```stdin

math::add : 2 + 2 == 4
math::div_zero should_panic : 1 / 0 == 0
math::mul : 3 * 3 == 10
slow::big ignore : 1000 * 1000 == 1000000
```

```expected
running 4 tests
test math::add ... ok
test math::div_zero - should panic ... ok
test math::mul ... FAILED
test slow::big ... ignored

failures:
    math::mul

test result: FAILED. 2 passed; 1 failed; 1 ignored; 0 measured; 0 filtered out
```

```stdin
math --include-ignored
parse::digits : 7 % 4 == 3
math::overflow ignore : 2147483647 + 1 == 0
math::sub : 5 - 7 == -2
```

```expected
running 2 tests
test math::overflow ... FAILED
test math::sub ... ok

failures:
    math::overflow

test result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 1 filtered out
```

```stdin
--ignored
a ignore should_panic : -2147483648 / -1 == 0
b : 1 + 1 == 2
c ignore : 10 / 3 == 3
```

```expected hidden
running 2 tests
test a - should panic ... ok
test c ... ok

test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 1 filtered out
```

```stdin
add --exact
add : 1 + 1 == 2
add_more : 1 + 2 == 4
nope should_panic : 1 + 1 == 2
```

```expected hidden
running 1 tests
test add ... ok

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 2 filtered out
```

```checks
must catch_unwind :: Run each test body under catch_unwind.
must assert_eq! :: The test body is an assert_eq!.
```
:::
