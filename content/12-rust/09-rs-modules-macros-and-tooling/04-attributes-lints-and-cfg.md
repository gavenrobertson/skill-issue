---
title: Attributes, Lints and Conditional Compilation
summary: "Rust attributes next to C++ [[attributes]]: derive versus defaulted operators, #[must_use] versus [[nodiscard]], #[inline], #[deprecated]; lint levels versus warning flags and pragmas; rustfmt and clippy versus clang-format and clang-tidy; and #[cfg] versus #ifdef."
---

## Attribute syntax

C++11 attributes look like `[[nodiscard]]`; Rust attributes look like `#[must_use]`. An **outer** attribute
`#[...]` applies to the item that follows; an **inner** attribute `#![...]` applies to the enclosing item,
and at the top of `main.rs` / `lib.rs` to the whole crate:

```rust
#![warn(missing_docs)]                 // inner: the whole crate

#[derive(Debug, Clone)]                // outer: this struct
#[repr(C)]
struct Point { x: f64, y: f64 }

#[inline]
#[must_use]
fn norm2(p: &Point) -> f64 { p.x * p.x + p.y * p.y }
```

Unlike C++, where unknown attributes are ignored (with a warning), Rust rejects unknown attributes:
`#[must_used]` is a compile error, not a silently ignored typo.

## derive vs defaulted operators

`#[derive(...)]` asks the compiler (or a library's procedural macro) to generate trait implementations from
the type's fields. Its closest C++ relative is C++20's `= default` for comparison operators:

:::compare Generated comparisons
```cpp run
#include <compare>
#include <iostream>
#include <string>

struct Version {
    int major = 0, minor = 0;
    std::string tag;
    // memberwise, in declaration order
    bool operator==(const Version&) const = default;
    auto operator<=>(const Version&) const = default;
};

int main() {
    Version a{1, 2, "beta"}, b{1, 10, ""}, c = a; // copy: implicit
    std::cout << (a < b) << ' ' << (a == c) << '\n';
}
```

```output
1 1
```

```rust run
#[derive(Debug, Clone, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
struct Version {
    major: u32, // compared first
    minor: u32,
    tag: String,
}

fn main() {
    let a = Version { major: 1, minor: 2, tag: "beta".into() };
    let b = Version { major: 1, minor: 10, ..Default::default() };
    let c = a.clone(); // explicit: Clone is opt-in
    println!("{} {} {:?}", a < b, a == c, Version::default());
}
```

```output
true true Version { major: 0, minor: 0, tag: "" }
```
:::

The Rust list is longer because in C++ several of these come for free (copying, default construction) or
do not exist as language features (printing, hashing). In Rust, every capability is a trait, and none is
implemented unless you ask: a type without `#[derive(Clone)]` cannot be copied at all, and one without
`Debug` cannot be printed with `{:?}`. The standard derivable traits are `Debug`, `Clone`, `Copy`,
`Default`, `PartialEq`, `Eq`, `PartialOrd`, `Ord` and `Hash`; libraries add their own (`serde`'s
`Serialize`, for example), which is the topic of the next lesson.

## #[must_use] vs [[nodiscard]]

:::compare Results that must not be ignored
```cpp run warns
#include <iostream>

[[nodiscard("the new balance is returned, not stored")]]
long deposit(long balance, long amount) { return balance + amount; }

int main() {
    long b = 100;
    deposit(b, 50);           // warning: ignoring return value
    std::cout << b << '\n';
}
```

```output
100
```

```rust run warns
#[must_use = "the new balance is returned, not stored"]
fn deposit(balance: i64, amount: i64) -> i64 {
    balance + amount
}

fn main() {
    let b = 100;
    deposit(b, 50);           // warning: unused return value
    println!("{b}");
}
```

```output
100
```
:::

Both compilers print the message you supplied. The difference is the defaults: in Rust, `Result` and every
`Future` and iterator adapter are themselves `#[must_use]` types, so **ignoring any error** warns
out of the box, while a C++ function returning an error code warns only if someone remembered
`[[nodiscard]]`. To discard on purpose, write `let _ = deposit(b, 50);` (C++: a cast to `void`).

## Other common attributes

| Rust | C++ | Meaning |
| --- | --- | --- |
| `#[inline]`, `#[inline(always)]`, `#[inline(never)]` | `inline` (now mostly about ODR), `__attribute__((always_inline))` / `noinline` | inlining hints; `#[inline]` also makes a non-generic function inlinable **across crates** |
| `#[cold]` | `[[unlikely]]` (on branches), `__attribute__((cold))` | this function is rarely called |
| `#[deprecated(since = "2.0", note = "...")]` | `[[deprecated("...")]]` | warn at every use |
| `#[repr(C)]`, `#[repr(u8)]`, `#[repr(transparent)]` | (C++ layout is C-like by default) | memory layout control (module 10) |
| `#[non_exhaustive]` | (none) | users must add a `_` arm; you can add variants later |
| `#[track_caller]` | `std::source_location` default argument | panics report the **caller's** line |
| `#[unsafe(no_mangle)]`, `#[unsafe(export_name = "...")]` | `extern "C"` | symbol names for FFI (edition 2024 marks them `unsafe`) |
| `#[test]`, `#[cfg(...)]`, `#[allow(...)]` | | testing, conditional compilation, lints |

## Lints and lint levels

C++ warnings are compiler flags (`-Wall -Wextra -Werror`), silenced locally with `#pragma GCC diagnostic`
blocks or `[[maybe_unused]]`. Rust warnings are **lints** with names, and the level of each lint is set by
attributes in the code: `allow`, `expect` (Rust 1.81: allow, but warn if the lint does **not** fire),
`warn`, `deny` (error), `forbid` (error that inner code cannot re-allow).

:::compare Silencing one warning, locally
```cpp run
#include <iostream>

int compute([[maybe_unused]] int debug_level) {
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wunused-variable"
    int scratch = 42;
#pragma GCC diagnostic pop
    return 7;
}

int main() { std::cout << compute(3) << '\n'; }
```

```output
7
```

```rust run
fn compute(_debug_level: u32) -> u32 {   // leading _: intentionally unused
    #[allow(unused_variables)]           // scoped to this statement
    let scratch = 42;
    7
}

#[expect(dead_code, reason = "kept for the next release")]
fn helper() {}

fn main() {
    println!("{}", compute(3));
}
```

```output
7
```
:::

Rust's own lints include `unused_variables`, `dead_code`, `unused_must_use`, `non_snake_case`,
`unreachable_code` and `unsafe_op_in_unsafe_fn`. A crate can set its policy once with inner attributes at
the top of `lib.rs`, such as `#![deny(unsafe_code)]` or `#![warn(missing_docs)]`, or in `Cargo.toml`'s
`[lints]` table, which also covers all crates in a workspace.

## rustfmt and clippy vs clang-format and clang-tidy

**rustfmt** (`cargo fmt`) formats code in **one** community style. There is a `rustfmt.toml` with a few
options (`max_width`, `edition`, import grouping), but nearly every project uses the default. Compare
`.clang-format`, with its `BasedOnStyle: Google | LLVM | Mozilla | WebKit` and dozens of knobs: in Rust,
style debates are settled before the project starts, and every crate you read looks the same.

**clippy** (`cargo clippy`) is a linter with several hundred lints, in groups: `correctness` (deny by
default: almost certainly a bug), `suspicious`, `style`, `complexity`, `perf` (all warn by default), and
opt-in `pedantic`, `nursery` and `restriction`. It plays the role of clang-tidy, with the advantage that it
sees the fully type-checked program. A few lints, with their clang-tidy cousins:

| clippy lint | flags | suggestion | clang-tidy cousin |
| --- | --- | --- | --- |
| `needless_range_loop` | `for i in 0..v.len() { use(v[i]) }` | `for x in &v` | `modernize-loop-convert` |
| `len_zero` | `if v.len() == 0` | `v.is_empty()` | `readability-container-size-empty` |
| `redundant_clone` (nursery) | `.clone()` of a value never used again | move it instead | `performance-unnecessary-copy-initialization` |
| `bool_comparison` | `if done == true` | `if done` | `readability-simplify-boolean-expr` |
| `manual_memcpy` | an index loop copying a slice | `dst.copy_from_slice(src)` | |
| `collapsible_if` | `if a { if b { .. } }` | `if a && b { .. }` | |
| `unwrap_used` (restriction) | every `.unwrap()` | handle the error | |

```rust run
fn main() {
    let v = vec![3, 1, 4];
    // clippy::needless_range_loop: for i in 0..v.len() { total += v[i]; }
    let total: i32 = v.iter().sum();
    // clippy::len_zero: if v.len() == 0 { ... }
    let empty = v.is_empty();
    // clippy::bool_comparison: if empty == false { ... }
    if !empty {
        println!("total {total}");
    }
}
```

```output
total 8
```

Lints can be configured like compiler lints: `#[allow(clippy::needless_range_loop)]` on an item, or
`#![warn(clippy::pedantic)]` for a crate.

## Conditional compilation: #[cfg] vs #ifdef

The C preprocessor removes text before the compiler sees it; `#[cfg(...)]` removes **items** (functions,
modules, struct fields, statements, match arms) from the syntax tree. The conditions come from the target
(`unix`, `windows`, `target_os = "linux"`, `target_arch = "x86_64"`, `target_pointer_width = "64"`), the
build (`debug_assertions`, `test`, `panic = "abort"`) and Cargo features (`feature = "serde"`),
combined with `all(...)`, `any(...)` and `not(...)`.

:::compare Platform and feature switches
```cpp run
#include <iostream>

#if defined(__unix__)
const char* platform() { return "unix"; }
#else
const char* platform() { return "other"; }
#endif

int main() {
    std::cout << platform() << '\n';
#ifdef ENABLE_FAST_PATH
    std::cout << "fast path\n";
#else
    std::cout << "portable path\n";
#endif
#ifndef NDEBUG
    std::cout << "asserts on\n";
#endif
}
```

```output
unix
portable path
asserts on
```

```rust run
#[cfg(unix)]
fn platform() -> &'static str { "unix" }
#[cfg(not(unix))]
fn platform() -> &'static str { "other" }

fn main() {
    println!("{}", platform());
    if cfg!(feature = "fast") {          // a bool, both branches compiled
        println!("fast path");
    } else {
        println!("portable path");
    }
    #[cfg(debug_assertions)]             // the statement exists only if set
    println!("asserts on");
}
```

```output
unix
portable path
```
:::

(The last lines differ because of the build flags: the C++ build does not define `NDEBUG`, while this
site's Rust build has `debug_assertions` off.) Differences that matter in practice:

- `#[cfg]` code must still **parse** as Rust, but it is not type-checked or name-resolved when the condition
  is false, so it can refer to platform APIs that don't exist on the current target.
- `cfg!(...)` is an **expression** evaluating to `true` or `false`; both branches are compiled and
  type-checked, and the optimizer drops the dead one. Prefer it when both branches compile everywhere.
- `#[cfg_attr(condition, attribute)]` applies an attribute conditionally, e.g.
  `#[cfg_attr(feature = "serde", derive(Serialize))]`.
- There are no `#define` constants for configuration. Values come from `const` items (possibly
  `#[cfg]`-selected), from `env!("VAR")` at compile time, or from build scripts.
- Since Rust 1.80, Cargo checks cfg names and values: `#[cfg(feature = "fsat")]` warns about an unknown
  feature instead of silently being false, a typo class `#ifdef` can never catch.

:::quiz
Which Rust attribute plays the role of C++'s `[[nodiscard]]`?

- [ ] `#[inline]`
- [x] `#[must_use]`
- [ ] `#[non_exhaustive]`
- [ ] `#[deny(unused)]`

`#[must_use]` (optionally with a message) on a function or type makes ignoring the value a warning.
:::

:::quiz
This compiles on Linux. Why?

```rust
#[cfg(windows)]
fn console_mode() -> u32 { unsafe { GetConsoleMode_not_declared_anywhere() } }

fn main() {}
```

- [ ] `#[cfg]` items are type-checked but not linked
- [x] Items whose `cfg` is false are removed before name resolution and type checking
- [ ] Unknown functions are allowed inside `unsafe` blocks
- [ ] It doesn't compile: every item must be type-checked on every platform

A configured-out item only has to parse. That's what lets one source file call different platform APIs on
each target.
:::

:::exercise Port nodiscard and defaulted equality {easy}
Port this C++ program. Use `#[derive]` for the comparison and copying, implement `Default` with the same
default values, and mark `with_override` `#[must_use]` (its C++ counterpart is `[[nodiscard]]`).

```cpp
#include <iostream>
#include <string>

struct Config {
    int port = 8080;
    int workers = 4;
    bool verbose = false;
    bool operator==(const Config&) const = default;
};

[[nodiscard]] Config with_override(Config c, const std::string& key, const std::string& value) {
    if (key == "port") c.port = std::stoi(value);
    else if (key == "workers") c.workers = std::stoi(value);
    else if (key == "verbose") c.verbose = value == "true";
    return c;
}

int main() {
    Config c;
    for (std::string kv; std::cin >> kv;) {
        auto eq = kv.find('=');
        c = with_override(c, kv.substr(0, eq), kv.substr(eq + 1));
    }
    std::cout << "port=" << c.port << " workers=" << c.workers
              << " verbose=" << (c.verbose ? "true" : "false") << '\n';
    std::cout << (c == Config{} ? "defaults" : "customized") << '\n';
}
```

**Input:** whitespace-separated `key=value` tokens (unknown keys are ignored; numbers are valid integers).
**Output:** exactly what the C++ program prints.

```rust starter
use std::io::Read;

struct Config {
    port: i32,
    workers: i32,
    verbose: bool,
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let c = Config { port: 8080, workers: 4, verbose: false };
    println!("port={} workers={} verbose={}", c.port, c.workers, c.verbose);
}
```

```rust solution
use std::io::Read;

#[derive(Debug, Clone, PartialEq)]
struct Config {
    port: i32,
    workers: i32,
    verbose: bool,
}

impl Default for Config {
    fn default() -> Self {
        Config { port: 8080, workers: 4, verbose: false }
    }
}

#[must_use]
fn with_override(mut c: Config, key: &str, value: &str) -> Config {
    match key {
        "port" => c.port = value.parse().unwrap(),
        "workers" => c.workers = value.parse().unwrap(),
        "verbose" => c.verbose = value == "true",
        _ => {}
    }
    c
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut c = Config::default();
    for kv in input.split_whitespace() {
        let (k, v) = kv.split_once('=').unwrap();
        c = with_override(c, k, v);
    }
    println!("port={} workers={} verbose={}", c.port, c.workers, c.verbose);
    println!("{}", if c == Config::default() { "defaults" } else { "customized" });
}
```

```hint
`#[derive(Default)]` would give `0` and `false`; for other defaults write `impl Default for Config` by hand.
```

```stdin
port=9000 colour=red verbose=true
```

```expected
port=9000 workers=4 verbose=true
customized
```

```stdin
workers=8 workers=4
```

```expected
port=8080 workers=4 verbose=false
defaults
```

```checks
must #\[must_use :: Mark with_override #[must_use].
must derive\([^)]*PartialEq :: Derive PartialEq instead of writing == by hand.
must impl\s+Default\s+for\s+Config :: Implement Default with the C++ default values.
```
:::

:::exercise A tiny clippy {medium}
Implement three lints over Rust source lines, as plain text matching:

- `clippy::len_zero`: the line contains `.len() == 0` or `.len() != 0`;
- `clippy::bool_comparison`: the line contains `== true`, `== false`, `!= true` or `!= false`;
- `clippy::println_empty_string`: the line contains `println!("")`.

A line consisting (after trimming) of `#[allow(clippy::NAME)]` suppresses lint `NAME` on the **next** line
only; `#[allow(clippy::all)]` suppresses all three. Several `#[allow]` lines in a row accumulate.

**Input:** source lines.
**Output:** `LINE: warning: clippy::NAME` for each finding (lines numbered from 1), ordered by line and then
by lint name, then `N warning(s)`.

```rust starter
use std::io::BufRead;

fn main() {
    let lines: Vec<String> = std::io::stdin().lock().lines().map(|l| l.unwrap()).collect();
    for (i, l) in lines.iter().enumerate() {
        if l.contains(".len() == 0") {
            println!("{}: warning: clippy::len_zero", i + 1);
        }
    }
}
```

```rust solution
use std::io::BufRead;

const LINTS: [(&str, &[&str]); 3] = [
    ("bool_comparison", &["== true", "== false", "!= true", "!= false"]),
    ("len_zero", &[".len() == 0", ".len() != 0"]),
    ("println_empty_string", &["println!(\"\")"]),
];

fn main() {
    let lines: Vec<String> = std::io::stdin().lock().lines().map(|l| l.unwrap()).collect();
    let mut allowed: Vec<String> = Vec::new();
    let mut count = 0;
    for (i, line) in lines.iter().enumerate() {
        let t = line.trim();
        if let Some(name) = t.strip_prefix("#[allow(clippy::").and_then(|r| r.strip_suffix(")]")) {
            allowed.push(name.to_string());
            continue;
        }
        for (name, patterns) in LINTS {
            let suppressed = allowed.iter().any(|a| a == name || a == "all");
            if !suppressed && patterns.iter().any(|p| line.contains(p)) {
                println!("{}: warning: clippy::{name}", i + 1);
                count += 1;
            }
        }
        allowed.clear();
    }
    println!("{count} warning(s)");
}
```

```hint
Keep the lints in a table sorted by name, so checking them in table order gives the required output order.
```

```hint
Collect the names from consecutive `#[allow(...)]` lines and clear them after the next non-allow line.
```

```stdin
fn main() {
    let v: Vec<i32> = Vec::new();
    if v.len() == 0 && ready == true {
        println!("");
    }
}
```

```expected
3: warning: clippy::bool_comparison
3: warning: clippy::len_zero
4: warning: clippy::println_empty_string
3 warning(s)
```

```stdin
#[allow(clippy::len_zero)]
let a = x.len() != 0 || y != false;
let b = x.len() != 0;
```

```expected
2: warning: clippy::bool_comparison
3: warning: clippy::len_zero
2 warning(s)
```

```stdin
    #[allow(clippy::all)]
println!(""); if a == true {}
#[allow(clippy::bool_comparison)]
#[allow(clippy::println_empty_string)]
println!(""); if a.len() == 0 == false {}
```

```expected hidden
5: warning: clippy::len_zero
1 warning(s)
```

```checks
must strip_prefix|starts_with|find :: Recognize the #[allow(...)] lines.
```
:::

:::exercise Evaluating cfg predicates {hard}
Evaluate `#[cfg(...)]` predicates the way the compiler does.

**Input:** the first line lists the active configuration: whitespace-separated options, either a name
(`unix`) or `name="value"` (`feature="std"`). Every following line is a predicate:

```text
pred := NAME | NAME = "VALUE" | all(list) | any(list) | not(pred)
list := (empty) | pred (, pred)*      a trailing comma is allowed
```

Spaces may appear between tokens. `NAME` is a run of letters, digits and `_`; `VALUE` contains no `"`.
`NAME` is true if the name is active; `NAME = "VALUE"` is true if that exact pair is active (an option
can have several values, like several features). `all()` is true and `any()` is false.

**Output:** one line per predicate: `true`, `false`, or one of these errors (the first one found, scanning
left to right):

- `error: not() takes 1 argument` if `not` has zero or several arguments;
- `error: unknown predicate NAME` if `NAME(` is used with a name other than `all`, `any`, `not`;
- `error: syntax` for anything else malformed (including trailing input).

```rust starter
use std::io::BufRead;

fn main() {
    let mut lines = std::io::stdin().lock().lines().map(|l| l.unwrap());
    let _active = lines.next().unwrap();
    for _pred in lines {
        println!("false");
    }
}
```

```rust solution
use std::collections::BTreeSet;
use std::io::BufRead;

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Ident(String),
    Str(String),
    Eq,
    Open,
    Close,
    Comma,
}

fn lex(s: &str) -> Result<Vec<Tok>, String> {
    let c: Vec<char> = s.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < c.len() {
        match c[i] {
            ' ' | '\t' => i += 1,
            '=' => { out.push(Tok::Eq); i += 1; }
            '(' => { out.push(Tok::Open); i += 1; }
            ')' => { out.push(Tok::Close); i += 1; }
            ',' => { out.push(Tok::Comma); i += 1; }
            '"' => {
                let start = i + 1;
                let mut j = start;
                while j < c.len() && c[j] != '"' {
                    j += 1;
                }
                if j == c.len() {
                    return Err("error: syntax".into());
                }
                out.push(Tok::Str(c[start..j].iter().collect()));
                i = j + 1;
            }
            ch if ch.is_ascii_alphanumeric() || ch == '_' => {
                let start = i;
                while i < c.len() && (c[i].is_ascii_alphanumeric() || c[i] == '_') {
                    i += 1;
                }
                out.push(Tok::Ident(c[start..i].iter().collect()));
            }
            _ => return Err("error: syntax".into()),
        }
    }
    Ok(out)
}

struct Parser<'a> {
    toks: Vec<Tok>,
    pos: usize,
    active: &'a BTreeSet<(String, Option<String>)>,
}

impl Parser<'_> {
    fn peek(&self) -> Option<&Tok> {
        self.toks.get(self.pos)
    }

    fn pred(&mut self) -> Result<bool, String> {
        let Some(Tok::Ident(name)) = self.peek().cloned() else { return Err("error: syntax".into()) };
        self.pos += 1;
        match self.peek() {
            Some(Tok::Eq) => {
                self.pos += 1;
                let Some(Tok::Str(v)) = self.peek().cloned() else { return Err("error: syntax".into()) };
                self.pos += 1;
                Ok(self.active.contains(&(name, Some(v))))
            }
            Some(Tok::Open) => {
                if !matches!(name.as_str(), "all" | "any" | "not") {
                    return Err(format!("error: unknown predicate {name}"));
                }
                self.pos += 1;
                let mut args = Vec::new();
                loop {
                    if self.peek() == Some(&Tok::Close) {
                        self.pos += 1;
                        break;
                    }
                    args.push(self.pred()?);
                    match self.peek() {
                        Some(Tok::Comma) => self.pos += 1,
                        Some(Tok::Close) => {}
                        _ => return Err("error: syntax".into()),
                    }
                }
                match name.as_str() {
                    "all" => Ok(args.iter().all(|&b| b)),
                    "any" => Ok(args.iter().any(|&b| b)),
                    _ if args.len() == 1 => Ok(!args[0]),
                    _ => Err("error: not() takes 1 argument".into()),
                }
            }
            _ => Ok(self.active.contains(&(name, None))),
        }
    }
}

fn eval(line: &str, active: &BTreeSet<(String, Option<String>)>) -> Result<bool, String> {
    let toks = lex(line)?;
    let mut p = Parser { toks, pos: 0, active };
    let v = p.pred()?;
    if p.pos != p.toks.len() {
        return Err("error: syntax".into());
    }
    Ok(v)
}

fn main() {
    let mut lines = std::io::stdin().lock().lines().map(|l| l.unwrap());
    let mut active = BTreeSet::new();
    for opt in lines.next().unwrap().split_whitespace() {
        match opt.split_once('=') {
            Some((k, v)) => active.insert((k.to_string(), Some(v.trim_matches('"').to_string()))),
            None => active.insert((opt.to_string(), None)),
        };
    }
    for line in lines {
        match eval(&line, &active) {
            Ok(b) => println!("{b}"),
            Err(e) => println!("{e}"),
        }
    }
}
```

```hint
Split the work into a lexer (identifiers, strings, `=`, `(`, `)`, `,`) and a recursive-descent parser with
one function for `pred`.
```

```hint
Evaluate while parsing, but parse **all** arguments even when the result is already known: an error later
in the list must still be reported.
```

```stdin
unix target_os="linux" feature="std" feature="serde" debug_assertions
unix
windows
target_os = "linux"
all(unix, not(windows), feature="serde")
any(feature = "alloc", target_os="macos")
all()
any()
not(any(windows, test),)
```

```expected
true
false
true
true
false
true
false
true
```

```stdin
test
not()
not(test, test)
xor(test)
all(test
all(test) extra
any(test, cfg(x))
feature = std
```

```expected
error: not() takes 1 argument
error: not() takes 1 argument
error: unknown predicate xor
error: syntax
error: syntax
error: unknown predicate cfg
error: syntax
```

```stdin
feature="a" feature="b"
all(feature="a", feature="b", not(feature="c"))
feature
any(all(), not(all(any())))
any(not(feature="a"), not(x, y))
```

```expected hidden
true
false
true
error: not() takes 1 argument
```

```checks
mustnot HashSet|HashMap :: Use ordered collections.
```
:::
