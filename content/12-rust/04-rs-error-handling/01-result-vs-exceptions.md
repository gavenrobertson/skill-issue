---
title: Result Versus Exceptions
summary: Recoverable errors as values with Result<T, E>, compared with C++ exceptions, error codes and errno, and C++23's std::expected; handling a Result with match, the must_use warning, the Result combinators, and the cost model of each approach.
---

C++ has accumulated several error-handling mechanisms, and most real codebases mix them: return codes, `errno`,
out-parameters, `bool` plus a message, exceptions, `std::error_code`, `std::optional`, and since C++23
`std::expected`. Rust has essentially two, with a clear rule for choosing:

- **`Result<T, E>`** for errors the program should expect and handle: bad input, a missing file, a parse failure.
- **`panic!`** for bugs: a broken invariant, an index that can't be out of range if the code is right
  (lesson 3).

There are no exceptions. This lesson is about `Result`.

## Result is an enum

```rust
enum Result<T, E> {
    Ok(T),
    Err(E),
}
```

Like `Option`, it's an ordinary enum from the standard library, in the prelude. A function that can fail says so
in its return type, and the caller gets either the value or the error, never both, never neither.

:::compare A function that can fail
```cpp run
#include <iostream>
#include <stdexcept>
#include <string>

int parse_age(const std::string& s) {
    std::size_t used = 0;
    int age = std::stoi(s, &used);          // throws std::invalid_argument / std::out_of_range
    if (used != s.size()) throw std::invalid_argument("trailing characters");
    if (age < 0 || age > 150) throw std::out_of_range("age out of range");
    return age;
}

int main() {
    for (std::string s : {"42", "abc", "200", "7x"}) {
        try {
            int age = parse_age(s); // not inside the << chain: see below
            std::cout << s << " -> " << age << '\n';
        } catch (const std::exception& e) {
            std::cout << s << " -> error: " << e.what() << '\n';
        }
    }
}
```

```output
42 -> 42
abc -> error: stoi
200 -> error: age out of range
7x -> error: trailing characters
```

```rust run
fn parse_age(s: &str) -> Result<u8, String> {
    let age: i64 = match s.parse() {
        Ok(n) => n,
        Err(e) => return Err(format!("not a number ({e})")),
    };
    if !(0..=150).contains(&age) {
        return Err("age out of range".to_string());
    }
    Ok(age as u8)
}

fn main() {
    for s in ["42", "abc", "200", "7x"] {
        match parse_age(s) {
            Ok(age) => println!("{s} -> {age}"),
            Err(msg) => println!("{s} -> error: {msg}"),
        }
    }
}
```

```output
42 -> 42
abc -> error: not a number (invalid digit found in string)
200 -> error: age out of range
7x -> error: not a number (invalid digit found in string)
```
:::

The C++ signature `int parse_age(const std::string&)` doesn't tell you it can throw, or what. (`noexcept` marks
functions that **can't**, the opposite of what you'd want to know.) The Rust signature
`fn parse_age(s: &str) -> Result<u8, String>` is the documentation: it can fail, and failures are `String`s. The
caller can't use the `u8` without deciding what to do about the error.

Two smaller C++ traps are visible here. If you write `std::cout << s << " -> " << parse_age(s)`, the first
part is already printed when the exception flies, and you get `abc -> abc -> error: stoi`: an exception can
interrupt any expression halfway. And the message for `"abc"` is just `stoi`. Exceptions thrown deep inside library code often carry
little context for the caller. Lesson 4 shows how to build good error types.

## You can't ignore a Result

`Result` is marked `#[must_use]`: discarding one is a warning.

```rust run warns
fn save(data: &str) -> Result<(), String> {
    if data.is_empty() { Err("nothing to save".to_string()) } else { Ok(()) }
}

fn main() {
    save("");            // warning: unused `Result` that must be used
    let _ = save("");    // explicitly ignored: no warning
    println!("done");
}
```

```output
done
```

Compare C++: a function returning an error code can be called as a statement and the code silently dropped,
unless the author remembered `[[nodiscard]]` (C++17). With exceptions you can't ignore the error by accident, but
you also can't see at the call site that there **is** one.

## Error codes, errno and std::expected

:::compare Error codes vs Result
```cpp run
#include <cerrno>
#include <cstdlib>
#include <iostream>

// Classic C style: return a status, write the result through a pointer.
int parse_long(const char* s, long* out) {
    char* end = nullptr;
    errno = 0;
    long v = std::strtol(s, &end, 10);
    if (end == s || *end != '\0') return 1;   // not a number
    if (errno == ERANGE) return 2;            // overflow
    *out = v;
    return 0;
}

int main() {
    for (const char* s : {"123", "12z", "99999999999999999999"}) {
        long v = -1;                          // must be initialized: not written on error
        int rc = parse_long(s, &v);
        std::cout << s << ": rc=" << rc << " v=" << v << '\n';
    }
}
```

```output
123: rc=0 v=123
12z: rc=1 v=-1
99999999999999999999: rc=2 v=-1
```

```rust run
#[derive(Debug)]
enum ParseError {
    NotANumber,
    Overflow,
}

fn parse_long(s: &str) -> Result<i64, ParseError> {
    use std::num::IntErrorKind;
    s.parse::<i64>().map_err(|e| match e.kind() {
        IntErrorKind::PosOverflow | IntErrorKind::NegOverflow => ParseError::Overflow,
        _ => ParseError::NotANumber,
    })
}

fn main() {
    for s in ["123", "12z", "99999999999999999999"] {
        println!("{s}: {:?}", parse_long(s));
    }
}
```

```output
123: Ok(123)
12z: Err(NotANumber)
99999999999999999999: Err(Overflow)
```
:::

Error codes have every problem `Result` solves: the result and the status travel separately (so `v` must be
pre-initialized, and nothing stops you from reading it after a failure), the meaning of `1` and `2` lives in a
comment, and `errno` is global state that every library call may overwrite.

C++23's `std::expected<T, E>` is the closest C++ equivalent of `Result`, and it's a big improvement:

```cpp
std::expected<long, ParseError> parse_long(std::string_view s);   // C++23

auto r = parse_long("12z");
if (r) use(*r);                       // check, then access
else report(r.error());
long v = *r;                          // compiles; undefined behavior if r holds an error
```

What it can't give you is the rest of the language support: `*r` on an error is undefined behavior (just like
`*opt`), there's no exhaustive `match`, and there's no `?` operator (next lesson), so propagating an error up
several layers takes an `if` at each one.

## Handling a Result

The tools are the same as for `Option`:

| Method | Does |
| --- | --- |
| `match r { Ok(v) => .., Err(e) => .. }` | handle both cases |
| `if let Ok(v) = r { }`, `let Ok(v) = r else { .. };` | handle one case |
| `r.is_ok()`, `r.is_err()` | test |
| `r.ok()`, `r.err()` | convert to `Option`, dropping the other side |
| `r.unwrap_or(d)`, `r.unwrap_or_else(\|e\| ..)`, `r.unwrap_or_default()` | value or fallback |
| `r.map(f)` | transform the `Ok` value |
| `r.map_err(f)` | transform the `Err` value (e.g. into your own error type) |
| `r.and_then(f)` | chain another fallible step |
| `r.unwrap()`, `r.expect("msg")` | value or **panic** (lesson 3) |

```rust run
fn main() {
    let inputs = ["8", "-3", "x"];
    for s in inputs {
        let r: Result<i32, String> = s.parse::<i32>().map_err(|e| e.to_string());
        let doubled = r.clone().map(|n| n * 2);
        let positive = r.clone().and_then(|n| if n > 0 { Ok(n) } else { Err(format!("{n} is not positive")) });
        println!("{s}: {:?} | {:?} | {}", doubled, positive, r.unwrap_or(0));
    }
}
```

```output
8: Ok(16) | Ok(8) | 8
-3: Ok(-6) | Err("-3 is not positive") | -3
x: Err("invalid digit found in string") | Err("invalid digit found in string") | 0
```

## The cost model

| | C++ exceptions | error codes / `std::expected` / `Result` |
| --- | --- | --- |
| success path | no extra instructions ("zero-cost") | a check after each call (a compare and a predictable branch) |
| failure path | slow: stack unwinding via tables, often microseconds | as cheap as the success path |
| binary size | unwind tables for every function that might propagate | the checks themselves |
| visible in the code | no: any call may throw | yes: in the type, and at every call site |
| usable without the runtime | needs unwinding support (often disabled in embedded and game code: `-fno-exceptions`) | always |

Neither is free. For errors that are actually common (bad user input, a missing key), `Result` is faster than
throwing. For errors that almost never happen, exceptions keep the hot path slightly leaner. Rust's choice is to
make every error path explicit and cheap, and to reserve the unwinding machinery for panics, which are bugs.

One more difference: a `Result` is just a value, so it can be stored, put in a `Vec`, sent to another thread,
or collected (`Vec<Result<..>>`). An in-flight exception can only be caught.

:::quiz
What's wrong with this C++ API, from Rust's point of view?

```cpp
bool load_config(const std::string& path, Config& out, std::string& error);
```

- [x] Nothing stops the caller from using `out` when the function returned `false`
- [x] The caller can ignore the `bool` without any warning (no `[[nodiscard]]`)
- [ ] It can't report why loading failed
- [x] The error message and the config are both out-parameters that must be pre-constructed

It does report why (through `error`). But the success value and the error aren't mutually exclusive, the status
can be dropped silently, and both outputs must exist before the call. `Result<Config, ConfigError>` fixes all
three.
:::

:::quiz
What does this print?

```rust
fn main() {
    let r: Result<i32, String> = "12".parse::<i32>().map_err(|e| e.to_string());
    let v = r.map(|n| n + 1).and_then(|n| if n % 2 == 0 { Ok(n) } else { Err("odd".to_string()) });
    println!("{:?}", v);
}
```

- [ ] `Ok(13)`
- [x] `Err("odd")`
- [ ] `Ok(12)`
- [ ] `Err(13)`

`map` turns `Ok(12)` into `Ok(13)`; `and_then` runs the check, which fails for 13.
:::

:::exercise Parse a port {easy}
Write `fn parse_port(s: &str) -> Result<u16, String>` with these errors (checked in this order, after trimming
`s`):

- empty: `empty input`
- doesn't parse as a `u16`: `not a port: TEXT` (the trimmed text)
- zero: `port 0 is reserved`

**Output:** for each input line, `ok N` or `error: MESSAGE`. Handle the result with `match`.

```rust starter
use std::io::Read;

fn parse_port(s: &str) -> Result<u16, String> {
    Ok(s.trim().parse().unwrap())
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        println!("ok {}", parse_port(line).unwrap());
    }
}
```

```rust solution
use std::io::Read;

fn parse_port(s: &str) -> Result<u16, String> {
    let s = s.trim();
    if s.is_empty() {
        return Err("empty input".to_string());
    }
    let port: u16 = match s.parse() {
        Ok(p) => p,
        Err(_) => return Err(format!("not a port: {s}")),
    };
    if port == 0 {
        return Err("port 0 is reserved".to_string());
    }
    Ok(port)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        match parse_port(line) {
            Ok(p) => println!("ok {p}"),
            Err(msg) => println!("error: {msg}"),
        }
    }
}
```

```hint
`return Err(...)` leaves the function early with an error; the last expression `Ok(port)` is the success value.
```

```stdin
8080
 443 
0
```

```expected
ok 8080
ok 443
error: port 0 is reserved
```

```stdin
65536

http
-1
```

```expected hidden
error: not a port: 65536
error: empty input
error: not a port: http
error: not a port: -1
```

```checks
must Result<u16,\s*String> :: Return Result<u16, String>.
mustnot parse(::<\w+>)?\(\)\s*\.unwrap\(\) :: Handle the parse error instead of unwrapping.
must \bmatch\b :: Handle the result with match.
```
:::

:::exercise Port the error-code divider {medium}
Port this C-style API to Rust. Replace the status code and out-parameter with
`fn divide(a: i32, b: i32) -> Result<i32, DivError>`, where `DivError` is an enum with `DivideByZero` and
`Overflow` variants.

```cpp
#include <climits>
#include <iostream>

enum { DIV_OK = 0, DIV_BY_ZERO = 1, DIV_OVERFLOW = 2 };

int divide(int a, int b, int* out) {
    if (b == 0) return DIV_BY_ZERO;
    if (a == INT_MIN && b == -1) return DIV_OVERFLOW;
    *out = a / b;
    return DIV_OK;
}

int main() {
    int a, b, failures = 0;
    while (std::cin >> a >> b) {
        int q = 0;
        switch (divide(a, b, &q)) {
            case DIV_OK: std::cout << a << " / " << b << " = " << q << '\n'; break;
            case DIV_BY_ZERO: std::cout << a << " / " << b << ": division by zero\n"; ++failures; break;
            case DIV_OVERFLOW: std::cout << a << " / " << b << ": overflow\n"; ++failures; break;
        }
    }
    std::cout << failures << " failed\n";
}
```

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i32> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    for pair in nums.chunks(2) {
        if let [a, b] = pair {
            println!("{a} / {b} = {}", a / b);
        }
    }
    println!("0 failed");
}
```

```rust solution
use std::io::Read;

enum DivError {
    DivideByZero,
    Overflow,
}

fn divide(a: i32, b: i32) -> Result<i32, DivError> {
    if b == 0 {
        return Err(DivError::DivideByZero);
    }
    a.checked_div(b).ok_or(DivError::Overflow)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i32> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let mut failures = 0;
    for pair in nums.chunks(2) {
        if let [a, b] = pair {
            match divide(*a, *b) {
                Ok(q) => println!("{a} / {b} = {q}"),
                Err(DivError::DivideByZero) => {
                    println!("{a} / {b}: division by zero");
                    failures += 1;
                }
                Err(DivError::Overflow) => {
                    println!("{a} / {b}: overflow");
                    failures += 1;
                }
            }
        }
    }
    println!("{failures} failed");
}
```

```hint
`a.checked_div(b)` returns an `Option<i32>`; `.ok_or(DivError::Overflow)` turns its `None` into an error (check
for zero first).
```

```stdin
7 2
-7 2
5 0
```

```expected
7 / 2 = 3
-7 / 2 = -3
5 / 0: division by zero
1 failed
```

```stdin
-2147483648 -1
-2147483648 1
0 0
```

```expected hidden
-2147483648 / -1: overflow
-2147483648 / 1 = -2147483648
0 / 0: division by zero
2 failed
```

```checks
must enum\s+DivError :: Model the failure kinds as an enum.
must Result<i32,\s*DivError> :: Return Result<i32, DivError>.
```
:::

:::exercise Durations with combinators {medium}
Convert durations to milliseconds. Each line is `VALUE UNIT`, with `VALUE` a `u64` and `UNIT` one of `ms`, `s`,
`min`, `h`.

Write `fn to_millis(line: &str) -> Result<u64, String>` using `map_err` to turn the parse error into a
message and `and_then` (or `checked_mul(..).ok_or(..)`) for the conversion. Errors:

- not exactly two tokens: `expected VALUE UNIT`
- bad number: `bad value 'V': REASON` (REASON is the `ParseIntError`'s message)
- unknown unit: `unknown unit 'U'`
- result doesn't fit in `u64`: `overflow`

**Output:** `LINE = N ms` or `LINE: error: MESSAGE` (LINE is the input line as given).

```rust starter
use std::io::Read;

fn to_millis(line: &str) -> Result<u64, String> {
    let parts: Vec<&str> = line.split_whitespace().collect();
    let value: u64 = parts[0].parse().unwrap();
    Ok(value)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        match to_millis(line) {
            Ok(ms) => println!("{line} = {ms} ms"),
            Err(e) => println!("{line}: error: {e}"),
        }
    }
}
```

```rust solution
use std::io::Read;

fn to_millis(line: &str) -> Result<u64, String> {
    let parts: Vec<&str> = line.split_whitespace().collect();
    if parts.len() != 2 {
        return Err("expected VALUE UNIT".to_string());
    }
    let factor: u64 = match parts[1] {
        "ms" => 1,
        "s" => 1000,
        "min" => 60_000,
        "h" => 3_600_000,
        u => return Err(format!("unknown unit '{u}'")),
    };
    parts[0]
        .parse::<u64>()
        .map_err(|e| format!("bad value '{}': {e}", parts[0]))
        .and_then(|v| v.checked_mul(factor).ok_or("overflow".to_string()))
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        match to_millis(line) {
            Ok(ms) => println!("{line} = {ms} ms"),
            Err(e) => println!("{line}: error: {e}"),
        }
    }
}
```

```hint
`parts[0].parse::<u64>().map_err(|e| format!(...))` gives a `Result<u64, String>`; `.and_then(|v| ...)` runs
only on success and may fail itself.
```

```stdin
1500 ms
2 s
3 min
```

```expected
1500 ms = 1500 ms
2 s = 2000 ms
3 min = 180000 ms
```

```stdin
1 day
x min
-5 s
18446744073709551615 h
5
4 h
```

```expected hidden
1 day: error: unknown unit 'day'
x min: error: bad value 'x': invalid digit found in string
-5 s: error: bad value '-5': invalid digit found in string
18446744073709551615 h: error: overflow
5: error: expected VALUE UNIT
4 h = 14400000 ms
```

```checks
must map_err :: Convert the parse error with map_err.
mustnot parse(::<\w+>)?\(\)\s*\.unwrap\(\) :: Return the parse error instead of unwrapping.
```
:::
