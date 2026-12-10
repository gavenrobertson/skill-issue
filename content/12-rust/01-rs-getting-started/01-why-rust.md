---
title: Why Rust, and Hello World
summary: The memory-safety argument with real numbers, what Rust promises and what it costs, rustc and cargo next to g++ and CMake, and your first Rust program side by side with its C++ twin.
---

You already know C++. This track teaches Rust from zero, but it never teaches it in a vacuum: almost every
idea is shown **next to the C++ you already write**, as two small programs that do the same thing, both
compiled and run. The interesting part is always the difference: what the Rust compiler checks that g++
doesn't, which C++ undefined behavior becomes a compile error or a clean crash, and what (if anything) it
costs at run time.

## Why Rust exists

C++ gives you control over memory and leaves correctness to you. Decades of experience say that, at scale,
people get it wrong often enough to matter:

| Source | Finding |
| --- | --- |
| Microsoft Security Response Center (2019) | about **70%** of the vulnerabilities Microsoft assigns a CVE each year are memory-safety issues |
| Chromium project (2020) | around **70%** of high-severity security bugs in Chrome are memory-safety problems |
| Google, Android (2024) | as new code moved to memory-safe languages (Rust, Kotlin, Java), memory-safety bugs fell from **76%** of Android's vulnerabilities in 2019 to **24%** in 2024 |

Those bugs are the ones you met in Foundations: use-after-free, dangling references, buffer overflows,
iterator invalidation, data races, reading uninitialized memory. In C++ they are **undefined behavior**: the
compiler is allowed to assume they never happen, so the program may work in testing and fail (or be exploited)
in production.

Rust's bet, since version 1.0 in 2015, is that most of those bugs can be **rejected at compile time without a
garbage collector**. It does that with three ideas you'll spend the next modules on:

- **Ownership**: every value has exactly one owner, and the value is destroyed when its owner goes away.
  This is RAII, but enforced: you can't forget it and you can't use a value after it was moved.
- **Borrowing**: references are checked by the compiler. You can have many readers or one writer, never both,
  and a reference can never outlive what it points to.
- **No undefined behavior in safe code**: integer overflow, out-of-bounds indexing and division by zero are
  defined (they panic or wrap), never UB. The dangerous operations live behind the keyword `unsafe`, which
  makes them easy to find and audit.

What it costs: a stricter compiler that rejects some programs that are actually fine, a learning curve
(mostly the borrow checker), and slower compile times. What it doesn't cost: there is no garbage collector, no
runtime, and abstractions compile down to the same machine code you'd get from equivalent C++.

> **Note:** Rust is not "C++ with a safety net". Its type system borrows from ML-family languages (enums with
> data, pattern matching, traits instead of inheritance), and you'll see idioms with no direct C++ equivalent.
> When that happens, the comparison shows the closest C++ and explains what's different.

## Hello, world

:::compare Hello, world
```cpp run
#include <iostream>

int main() {
    std::cout << "Hello, world!\n";
}
```

```output
Hello, world!
```

```rust run
fn main() {
    println!("Hello, world!");
}
```

```output
Hello, world!
```
:::

Line by line:

- `fn main()` declares the entry point. There's no return type: `main` returns `()` ("unit", Rust's
  `void`). A process exit code comes from returning normally (0), from a panic (101), or from
  `std::process::exit(code)`.
- `println!` has a `!` because it is a **macro**, not a function. Macros run at compile time; `println!`
  checks its format string against its arguments **at compile time**, so a mismatch is a compile error, not
  garbage output. It prints a newline at the end; `print!` doesn't.
- Statements end with `;`. There's no `#include`: the standard library's prelude (`println!`, `String`,
  `Vec`, `Option`, ...) is always in scope, and everything else is imported with `use`.
- Indentation is four spaces by convention, and the official formatter `rustfmt` enforces it. Unlike C++,
  the whole community uses one style.

## Compiling: rustc and cargo vs g++ and CMake

You can call the compiler directly, exactly like `g++`:

```text
g++ -std=c++20 -O1 -Wall -Wextra hello.cpp -o hello      rustc --edition 2024 -C opt-level=1 hello.rs -o hello
./hello                                                  ./hello
```

On this site every Rust example is compiled with
`rustc --edition 2024 -C opt-level=1 -C overflow-checks=on`. The **edition** is a language version, like
`-std=c++20`; 2024 is the newest. `overflow-checks=on` makes integer overflow panic (lesson 3 explains why
that matters).

Real projects use **cargo**, which is build system, package manager, test runner and project generator in
one tool. The C++ world spreads that job across several:

| Job | C++ | Rust |
| --- | --- | --- |
| compile a file | `g++ main.cpp` | `rustc main.rs` |
| new project | write a `CMakeLists.txt` by hand | `cargo new app` |
| build | `cmake -B build && cmake --build build` | `cargo build` (debug) / `cargo build --release` |
| build and run | build, then `./build/app` | `cargo run` |
| dependencies | vcpkg, Conan, `FetchContent`, system packages | `[dependencies]` in `Cargo.toml`, fetched from crates.io |
| tests | GoogleTest, Catch2 + CTest | built in: `#[test]` functions and `cargo test` |
| formatter / linter | clang-format / clang-tidy | `cargo fmt` / `cargo clippy` |
| docs | Doxygen | `cargo doc` (from `///` comments) |

A new cargo project looks like this:

```text
app/
  Cargo.toml        name, version, edition, dependencies
  src/
    main.rs         fn main() lives here
```

```toml
[package]
name = "app"
version = "0.1.0"
edition = "2024"

[dependencies]
```

A Rust library or program is a **crate**; a crate is compiled as one unit (no header files, no
one-definition-rule problems, no include order). Exercises here are single files, because the site compiles
one file with `rustc`, and only the standard library is available.

> **Tip:** `cargo build` builds without optimizations and with overflow checks, like `-O0 -g`.
> `cargo build --release` optimizes and, by default, **turns overflow checks off** (overflow then wraps:
> still defined, never UB). Benchmark only release builds.

## Comments and what the compiler tells you

Comments are the same as C++: `//` and `/* ... */` (Rust's block comments nest, C++'s don't). `///` is a
documentation comment for the item that follows.

Rust's compiler errors are famously detailed. Each has a code (`E0382`) you can look up with
`rustc --explain E0382`, and most point at the exact spans involved and suggest a fix. You'll read a lot of
them in this track; reading them carefully is a skill worth practicing.

:::compare A typo the compiler catches
```cpp compile-error
#include <iostream>

int main() {
    int count = 3;
    std::cout << cout << '\n'; // meant count
}
```

```rust compile-error
fn main() {
    let count = 3;
    println!("{}", cout); // meant count
}
```
:::

Both refuse to compile, of course. The Rust message reads
`error[E0425]: cannot find value 'cout' in this scope` and adds `help: a local variable with a similar name
exists: 'count'`. Get used to reading the `help:` lines: they're usually right.

## A slightly bigger program

:::compare Counting down
```cpp run
#include <iostream>

int main() {
    for (int i = 3; i > 0; --i) {
        std::cout << i << "...\n";
    }
    std::cout << "liftoff\n";
}
```

```output
3...
2...
1...
liftoff
```

```rust run
fn main() {
    for i in (1..=3).rev() {
        println!("{i}...");
    }
    println!("liftoff");
}
```

```output
3...
2...
1...
liftoff
```
:::

Three things to notice before the next lessons explain them properly:

- Rust has no C-style `for (init; cond; step)`. `for` always iterates over something: here the range
  `1..=3` (1, 2, 3), reversed.
- `{i}` inside the format string prints the variable `i`, like `std::format("{}", i)` but with the name
  inline.
- No braces are optional in Rust: `if` and `for` bodies always need `{ }`, but conditions don't need
  parentheses. That rules out the classic "goto fail" bug, where a second, unbraced statement looked like it
  was inside an `if`.

:::quiz
Why does `println!` end with `!`?

- [ ] It prints to standard error
- [x] It is a macro, expanded and type-checked at compile time
- [ ] It panics if printing fails, so the name warns you
- [ ] It flushes the output, like `std::endl`

Names ending in `!` are macro invocations. `println!` checks the format string against its arguments while
compiling. (It does panic if writing to stdout fails, but that isn't what the `!` means.)
:::

:::quiz
Which statement about Rust's safety guarantees is accurate?

- [ ] Rust uses a garbage collector to prevent use-after-free
- [ ] Safe Rust can't crash
- [x] Safe Rust has no undefined behavior; operations like out-of-bounds indexing panic instead
- [ ] Rust prevents all bugs that are possible in C++

A panic is a controlled, defined crash: it unwinds, runs destructors and reports where it happened. Logic
bugs, deadlocks and memory leaks are still possible. What's ruled out in safe code is undefined behavior.
:::

:::exercise Hello, Rust {easy}
Write a program that prints exactly these two lines:

```text
Hello, Rust!
I already know C++.
```

```rust starter
fn main() {
    // print the two lines with println!
}
```

```rust solution
fn main() {
    println!("Hello, Rust!");
    println!("I already know C++.");
}
```

```hint
One `println!("...");` per line. It adds the newline for you.
```

```expected
Hello, Rust!
I already know C++.
```

```checks
must println! :: Print with the println! macro.
```
:::

:::exercise Port the countdown {easy}
Port this C++ program to Rust. It must print the same output.

```cpp
#include <iostream>

int main() {
    for (int i = 5; i >= 1; --i) {
        std::cout << "T-" << i << '\n';
    }
    std::cout << "ignition\n";
    std::cout << "liftoff\n";
}
```

```rust starter
fn main() {
    println!("liftoff");
}
```

```rust solution
fn main() {
    for i in (1..=5).rev() {
        println!("T-{i}");
    }
    println!("ignition");
    println!("liftoff");
}
```

```hint
`(1..=5).rev()` counts 5, 4, 3, 2, 1. Inside the loop, `println!("T-{i}")` prints the variable.
```

```expected
T-5
T-4
T-3
T-2
T-1
ignition
liftoff
```

```checks
must \bfor\b :: Use a for loop instead of five println! calls.
```
:::
