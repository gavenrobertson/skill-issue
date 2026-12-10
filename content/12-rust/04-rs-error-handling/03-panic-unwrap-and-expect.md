---
title: panic!, unwrap and expect
summary: What a panic does (message, unwinding, destructors, exit code 101) versus std::abort, std::terminate and uncaught exceptions, assert! that stays on in release builds versus C++ assert, where panics come from, unwrap and expect and when they're the right call, and a decision table for panic versus Result.
---

`Result` is for failures a correct program should expect. **Panics** are for the other kind: situations that can
only happen if the program itself is wrong. An index that's out of bounds, an invariant that doesn't hold, a
`None` where the logic guarantees a `Some`.

## What a panic does

```rust run panics
struct Connection {
    name: String,
}

impl Drop for Connection {
    fn drop(&mut self) {
        println!("closing {}", self.name);
    }
}

fn checked_ratio(done: u32, total: u32) -> u32 {
    if total == 0 {
        panic!("checked_ratio called with total = 0 (done = {done})");
    }
    done * 100 / total
}

fn main() {
    let _db = Connection { name: "db".to_string() };
    println!("{}%", checked_ratio(3, 4));
    println!("{}%", checked_ratio(1, 0));
    println!("never printed");
}
```

```output
75%
closing db
```

The program prints `75%`, then panics. On stderr (not shown above) the panic prints:

```text
thread 'main' panicked at src/main.rs:13:9:
checked_ratio called with total = 0 (done = 1)
note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace
```

Then the panic **unwinds** the stack, running `Drop` for every live value (that's the `closing db` line), and
the process exits with status **101**. `panic!` takes the same format string as `println!`.

## Panics vs abort, terminate and exceptions

:::compare A fatal error
```cpp
#include <cstdlib>
#include <iostream>

struct Connection {
    ~Connection() { std::cout << "closing db\n"; }
};

int main() {
    Connection db;
    std::cout << "about to fail\n";
    std::abort(); // no destructors, no stack unwinding, SIGABRT
}
```

```rust run panics
struct Connection;

impl Drop for Connection {
    fn drop(&mut self) {
        println!("closing db");
    }
}

fn main() {
    let _db = Connection;
    println!("about to fail");
    panic!("unrecoverable"); // unwinds: _db is dropped, exit status 101
}
```

```output
about to fail
closing db
```
:::

| | runs destructors? | message & location | catchable? | typical use |
| --- | --- | --- | --- | --- |
| C++ `std::abort()` | no | no | no | give up immediately |
| C++ `std::terminate()` | no (calls the terminate handler, which aborts) | maybe | no | `noexcept` violated, exception during unwinding |
| C++ uncaught exception | implementation-defined (GCC: no) | `what()` | yes, up to `main` | errors that escaped everyone |
| Rust `panic!` (default) | yes, the whole thread's stack | yes, always | only with `std::panic::catch_unwind`, not for error handling | bugs |
| Rust with `panic = "abort"` | no | yes | no | smaller binaries, embedded |

A panic in a thread other than `main` ends only that thread, and the parent sees it as an `Err` when joining it.
Cargo can switch a build to `panic = "abort"` (no unwinding, smaller code), so code must never **rely** on
catching panics.

## assert! is always on

:::compare Checking an invariant
```cpp run
#include <cassert>
#include <iostream>
#include <vector>

double average(const std::vector<int>& v) {
    assert(!v.empty() && "average of an empty vector");
    long sum = 0;
    for (int x : v) sum += x;
    return static_cast<double>(sum) / static_cast<double>(v.size());
}

int main() {
    std::cout << average({1, 2, 3, 4}) << '\n';
    // With -DNDEBUG (most release builds), assert disappears and
    // average({}) silently divides 0.0 by 0.0 and returns NaN.
}
```

```output
2.5
```

```rust run panics
fn average(v: &[i32]) -> f64 {
    assert!(!v.is_empty(), "average of an empty slice");
    let sum: i64 = v.iter().map(|&x| i64::from(x)).sum();
    sum as f64 / v.len() as f64
}

fn main() {
    println!("{}", average(&[1, 2, 3, 4]));
    let readings: Vec<i32> = Vec::new();
    println!("{}", average(&readings)); // panics, in every build mode
}
```

```output
2.5
```
:::

C++'s `assert` is a macro that vanishes when `NDEBUG` is defined, which is how most release builds are
compiled, so a broken invariant in production turns into whatever happens next. Rust's `assert!` is checked in
**every** build. For checks too expensive to keep in release builds there's `debug_assert!`, which behaves like
C++'s `assert`.

The family:

| Macro | Checks / does |
| --- | --- |
| `assert!(cond)`, `assert!(cond, "fmt", args)` | panics if `cond` is false |
| `assert_eq!(a, b)`, `assert_ne!(a, b)` | panics showing both values (`left: 3, right: 4`) |
| `debug_assert!(..)`, `debug_assert_eq!(..)` | the same, only with debug assertions on |
| `unreachable!()` | "this code can't run"; panics if it does |
| `todo!()`, `unimplemented!()` | placeholders that compile (they have type `!`) and panic when reached |

## Where else panics come from

You've already met most of them; each replaces a C++ undefined behavior or a crash:

| Operation | Rust | C++ |
| --- | --- | --- |
| `v[i]` out of bounds | panic | UB (`at()` throws) |
| `opt.unwrap()` on `None`, `res.unwrap()` on `Err` | panic | `*opt` on empty: UB |
| integer overflow (with checks on) | panic | UB for signed |
| integer division by zero | panic | UB |
| `&s[a..b]` not on a char boundary | panic | (no UTF-8 awareness) |
| a `RefCell` borrowed mutably twice | panic | (data race or UB) |

## unwrap and expect

`unwrap()` turns a `Result` or `Option` into its value, or panics. `expect("msg")` does the same with your message:

```rust run panics
fn main() {
    let port: u16 = "8080".parse().expect("hard-coded port is a valid u16");
    println!("port {port}");
    let config_value: Option<&str> = None;
    let level = config_value.expect("log level must be set by the defaults table");
    println!("{level}");
}
```

```output
port 8080
```

The panic message is `log level must be set by the defaults table`, plus the location. Write `expect` messages as
the **reason you believe it can't fail**: when it does, that's the assumption that turned out wrong.

So when is `unwrap`/`expect` fine?

- **When you know more than the compiler.** A hard-coded value that's valid, an index you just checked, a regex
  literal: failure would be a bug in this code, so a panic is the right report. Prefer `expect` with the reason.
- **In tests, examples and prototypes**, where a panic is a perfectly good way to fail.
- **Reading stdin in a small program** (as every exercise here does): if standard input isn't readable, there's
  nothing sensible to do.

And when it isn't: on anything that depends on input, the environment or another component. `user_input.parse()
.unwrap()` turns a typo into a crash. That's what the `mustnot .unwrap()` checks in this module's exercises are
about.

## Panic or Result? A decision table

| Situation | Use |
| --- | --- |
| input from a user, file, network or another program is malformed | `Result` |
| a resource is missing or unavailable (file, key, connection) | `Result` |
| the caller violated a documented precondition (e.g. `slice::split_at(mid)` with `mid > len`) | panic |
| an internal invariant is broken ("this vector is never empty here") | panic (`assert!`, `expect`, `unreachable!`) |
| continuing could corrupt data or produce wrong results silently | panic |
| a library function whose callers might want to recover | `Result`, and let them decide |
| a quick script or test | `unwrap`/`expect` freely |

The C++ Core Guidelines give similar advice (use exceptions for errors, assertions for bugs), but C++ blurs the
line: `std::vector::at` throws `std::out_of_range` (a logic error, i.e. a bug) as a recoverable exception. In Rust
the split is part of the type system: the function signature says whether failure is recoverable.

:::quiz
A program panics while a `Vec<Connection>` (whose elements implement `Drop`) is a local in `main`. With default
settings, what happens to the connections?

- [x] Their `drop` runs during unwinding, before the process exits with status 101
- [ ] Nothing: the process aborts immediately, like `std::abort`
- [ ] Their `drop` runs only if the panic is caught
- [ ] The operating system calls their destructors

Unwinding drops every live value on the panicking thread's stack, including the vector and its elements. With
`panic = "abort"` they would not be dropped.
:::

:::quiz
Which of these are good uses of `expect`?

- [x] `"8080".parse::<u16>().expect("literal port is a valid u16")`
- [ ] `line.parse::<u32>().expect("user typed a number")`
- [x] `v.iter().max().expect("v was checked to be non-empty above")`
- [ ] `std::env::var("HOME").expect("HOME is set")` in a library function

The first and third can only fail if this code has a bug. Parsing what a user typed and reading the environment
from library code can fail for reasons outside the program's control, so they should return errors.
:::

:::exercise Replace the panics {easy}
The starter computes the average of the integers on each line, but it panics on a bad number (`unwrap`) and on an
empty line (division by zero). Make it total: print `average A` (with 2 decimals), `no data` for a line without
numbers, or `error: bad number 'W'` for the first invalid word.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let nums: Vec<i64> = line.split_whitespace().map(|w| w.parse().unwrap()).collect();
        let sum: i64 = nums.iter().sum();
        println!("average {:.2}", (sum / nums.len() as i64) as f64);
    }
}
```

```rust solution
use std::io::Read;

fn average(line: &str) -> Result<Option<f64>, String> {
    let mut sum: i64 = 0;
    let mut count = 0;
    for w in line.split_whitespace() {
        let n: i64 = w.parse().map_err(|_| format!("bad number '{w}'"))?;
        sum += n;
        count += 1;
    }
    if count == 0 {
        return Ok(None);
    }
    Ok(Some(sum as f64 / count as f64))
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        match average(line) {
            Ok(Some(a)) => println!("average {a:.2}"),
            Ok(None) => println!("no data"),
            Err(e) => println!("error: {e}"),
        }
    }
}
```

```hint
A helper returning `Result<Option<f64>, String>` separates the three outcomes: `Err` for bad input, `Ok(None)` for
no data, `Ok(Some(avg))` otherwise.
```

```stdin
1 2 3 4
10 x 20
```

```expected
average 2.50
error: bad number 'x'
```

```stdin

-3 4
7
```

```expected hidden
no data
average 0.50
average 7.00
```

```checks
mustnot parse(::<\w+>)?\(\)\s*\.unwrap\(\) :: Bad numbers are input errors: handle them, don't unwrap.
```
:::

:::exercise Bounded stack {medium}
Implement a stack with a fixed capacity. Some failures are the caller's normal business (pushing onto a full
stack, popping an empty one) and are reported with `Result`/`Option`; one is a bug and is checked with
`assert!`.

```rust
struct BoundedStack {
    items: Vec<i64>,
    capacity: usize,
}
```

- `fn new(capacity: usize) -> Self` asserts `capacity > 0` (a zero-capacity stack is a programming error);
- `fn push(&mut self, x: i64) -> Result<(), String>` fails with `stack full (capacity N)`;
- `fn pop(&mut self) -> Option<i64>`;
- `fn peek(&self) -> Option<i64>`.

**Input:** the capacity on the first line (always at least 1), then commands `push X`, `pop`, `peek`.
**Output:** `push X` prints nothing on success or `error: stack full (capacity N)`; `pop` and `peek` print the
value or `empty`. At the end print `left: [..]` (bottom first).

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let _capacity: usize = lines.next().unwrap().trim().parse().unwrap();
    let mut items: Vec<i64> = Vec::new();
    for line in lines {
        if let Some(x) = line.strip_prefix("push ") {
            items.push(x.trim().parse().unwrap());
        } else if line == "pop" {
            println!("{}", items.pop().unwrap());
        }
    }
    println!("left: {:?}", items);
}
```

```rust solution
use std::io::Read;

struct BoundedStack {
    items: Vec<i64>,
    capacity: usize,
}

impl BoundedStack {
    fn new(capacity: usize) -> Self {
        assert!(capacity > 0, "BoundedStack capacity must be positive");
        BoundedStack { items: Vec::with_capacity(capacity), capacity }
    }

    fn push(&mut self, x: i64) -> Result<(), String> {
        if self.items.len() == self.capacity {
            return Err(format!("stack full (capacity {})", self.capacity));
        }
        self.items.push(x);
        Ok(())
    }

    fn pop(&mut self) -> Option<i64> {
        self.items.pop()
    }

    fn peek(&self) -> Option<i64> {
        self.items.last().copied()
    }
}

fn show(v: Option<i64>) -> String {
    match v {
        Some(x) => x.to_string(),
        None => "empty".to_string(),
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let capacity: usize = lines.next().unwrap_or("1").trim().parse().unwrap_or(1);
    let mut stack = BoundedStack::new(capacity);
    for line in lines {
        let words: Vec<&str> = line.split_whitespace().collect();
        match words.as_slice() {
            ["push", x] => {
                if let Ok(x) = x.parse::<i64>() {
                    if let Err(e) = stack.push(x) {
                        println!("error: {e}");
                    }
                }
            }
            ["pop"] => println!("{}", show(stack.pop())),
            ["peek"] => println!("{}", show(stack.peek())),
            _ => {}
        }
    }
    println!("left: {:?}", stack.items);
}
```

```hint
`self.items.last()` returns `Option<&i64>`; `.copied()` turns it into `Option<i64>`.
```

```hint
`if let Err(e) = stack.push(x) { ... }` handles only the failure case.
```

```stdin
2
push 1
push 2
push 3
peek
pop
pop
pop
```

```expected
error: stack full (capacity 2)
2
2
1
empty
left: []
```

```stdin
1
pop
peek
push -5
push 6
peek
```

```expected hidden
empty
empty
error: stack full (capacity 1)
-5
left: [-5]
```

```checks
must assert!\s*\( :: Check the capacity invariant with assert!.
must Result<\(\),\s*String> :: push should return Result<(), String>.
```
:::

:::exercise Port the matrix loader {medium}
This C++ loader uses `assert` to check its input. In a release build (`-DNDEBUG`) the asserts vanish and a
short row is read out of bounds. Port it to Rust and turn the input checks into errors: return
`Result<Vec<Vec<i64>>, String>`.

```cpp
#include <cassert>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

std::vector<std::vector<long>> load(std::istream& in) {
    std::size_t rows, cols;
    in >> rows >> cols;
    in.ignore();
    std::vector<std::vector<long>> m;
    std::string line;
    for (std::size_t r = 0; r < rows; ++r) {
        std::getline(in, line);
        std::istringstream ls(line);
        std::vector<long> row;
        for (long x; ls >> x;) row.push_back(x);
        assert(row.size() == cols);   // gone with NDEBUG
        m.push_back(row);
    }
    return m;
}

int main() {
    auto m = load(std::cin);
    for (std::size_t c = 0; c < m[0].size(); ++c) {      // print the transpose
        for (std::size_t r = 0; r < m.size(); ++r) std::cout << (r ? " " : "") << m[r][c];
        std::cout << '\n';
    }
}
```

**Errors** (report the first one): `bad header` if the first line isn't two positive integers `ROWS COLS`;
`missing row N` if there are fewer than ROWS more lines; `row N: bad number 'W'`; `row N: expected C values,
got K`. Rows are numbered from 1. Extra lines after the matrix are ignored.

**Output:** the transpose (values separated by single spaces), or `error: MESSAGE`.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let header: Vec<usize> = lines.next().unwrap().split_whitespace().map(|w| w.parse().unwrap()).collect();
    let mut m: Vec<Vec<i64>> = Vec::new();
    for _ in 0..header[0] {
        m.push(lines.next().unwrap().split_whitespace().map(|w| w.parse().unwrap()).collect());
    }
    for c in 0..header[1] {
        let col: Vec<String> = m.iter().map(|row| row[c].to_string()).collect();
        println!("{}", col.join(" "));
    }
}
```

```rust solution
use std::io::Read;

fn load(input: &str) -> Result<Vec<Vec<i64>>, String> {
    let mut lines = input.lines();
    let header: Vec<&str> = lines.next().unwrap_or("").split_whitespace().collect();
    let (rows, cols) = match header.as_slice() {
        [r, c] => match (r.parse::<usize>(), c.parse::<usize>()) {
            (Ok(r), Ok(c)) if r > 0 && c > 0 => (r, c),
            _ => return Err("bad header".to_string()),
        },
        _ => return Err("bad header".to_string()),
    };
    let mut m = Vec::new();
    for r in 1..=rows {
        let line = lines.next().ok_or(format!("missing row {r}"))?;
        let mut row = Vec::new();
        for w in line.split_whitespace() {
            let x: i64 = w.parse().map_err(|_| format!("row {r}: bad number '{w}'"))?;
            row.push(x);
        }
        if row.len() != cols {
            return Err(format!("row {r}: expected {cols} values, got {}", row.len()));
        }
        m.push(row);
    }
    Ok(m)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    match load(&input) {
        Ok(m) => {
            for c in 0..m[0].len() {
                let col: Vec<String> = m.iter().map(|row| row[c].to_string()).collect();
                println!("{}", col.join(" "));
            }
        }
        Err(e) => println!("error: {e}"),
    }
}
```

```hint
`lines.next().ok_or(format!("missing row {r}"))?` turns "no more lines" into an error and propagates it.
```

```hint
Once `load` has returned `Ok`, the matrix is known to be rectangular and non-empty, so indexing `m[0]` and
`row[c]` in `main` can't panic. Validate at the boundary, then rely on it.
```

```stdin
2 3
1 2 3
4 5 6
```

```expected
1 4
2 5
3 6
```

```stdin
3 2
1 2
3
5 6
```

```expected
error: row 2: expected 2 values, got 1
```

```stdin
2 2
1 2
```

```expected hidden
error: missing row 2
```

```stdin
2 x
```

```expected hidden
error: bad header
```

```stdin
1 2
7 eight
```

```expected hidden
error: row 1: bad number 'eight'
```

```stdin
1 1
-9
extra line
```

```expected hidden
-9
```

```checks
must Result<Vec<Vec<i64>>,\s*String> :: load should return Result<Vec<Vec<i64>>, String>.
mustnot parse(::<\w+>)?\(\)\s*\.unwrap\(\) :: Turn bad input into errors instead of unwrapping.
```
:::
