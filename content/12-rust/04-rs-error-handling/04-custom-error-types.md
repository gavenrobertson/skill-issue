---
title: Custom Error Types
summary: Error enums that callers can match on, implementing Display and std::error::Error, From conversions that let ? translate errors automatically, Box<dyn Error> for applications, source() chains, and how all of it maps onto C++ exception hierarchies and std::error_code.
---

`Result<T, String>` is fine for a quick program, but a string is a dead end for the caller: it can be printed,
not inspected. A caller that wants to retry on a timeout but give up on bad credentials would have to compare
error **messages**. The idiomatic fix is an error **enum**.

## An error enum vs an exception hierarchy

:::compare Typed errors the caller can distinguish
```cpp run
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>

struct ConfigError : std::runtime_error {
    using std::runtime_error::runtime_error;
};
struct MissingKey : ConfigError {
    std::string key;
    explicit MissingKey(std::string k) : ConfigError("missing key '" + k + "'"), key(std::move(k)) {}
};
struct BadValue : ConfigError {
    BadValue(const std::string& k, const std::string& v) : ConfigError("bad value '" + v + "' for '" + k + "'") {}
};

int get_port(const std::string& text) {
    if (text.empty()) throw MissingKey("port");
    if (text.find_first_not_of("0123456789") != std::string::npos) throw BadValue("port", text);
    return std::stoi(text);
}

int main() {
    for (std::string t : {"8080", "", "80a"}) {
        try {
            std::cout << get_port(t) << '\n';
        } catch (const MissingKey& e) {
            std::cout << "default 80 (" << e.what() << ")\n";
        } catch (const ConfigError& e) {
            std::cout << "fatal: " << e.what() << '\n';
        }
    }
}
```

```output
8080
default 80 (missing key 'port')
fatal: bad value '80a' for 'port'
```

```rust run
use std::fmt;

#[derive(Debug)]
enum ConfigError {
    MissingKey(String),
    BadValue { key: String, value: String },
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            ConfigError::MissingKey(k) => write!(f, "missing key '{k}'"),
            ConfigError::BadValue { key, value } => write!(f, "bad value '{value}' for '{key}'"),
        }
    }
}

impl std::error::Error for ConfigError {}

fn get_port(text: &str) -> Result<u16, ConfigError> {
    if text.is_empty() {
        return Err(ConfigError::MissingKey("port".to_string()));
    }
    text.parse().map_err(|_| ConfigError::BadValue { key: "port".to_string(), value: text.to_string() })
}

fn main() {
    for t in ["8080", "", "80a"] {
        match get_port(t) {
            Ok(p) => println!("{p}"),
            Err(e @ ConfigError::MissingKey(_)) => println!("default 80 ({e})"),
            Err(e) => println!("fatal: {e}"),
        }
    }
}
```

```output
8080
default 80 (missing key 'port')
fatal: bad value '80a' for 'port'
```
:::

The structures correspond: the base class `ConfigError` is the enum, each derived exception is a variant, and
`catch` clauses become `match` arms. Some differences:

- The enum is **closed**: every possible error is listed in one place, and a `match` over it is checked for
  exhaustiveness. A C++ hierarchy is open, so a `catch` list can never be known to be complete.
- Variants carry structured data (`key`, `value`) that callers can use, not just a `what()` string.
- No allocation or RTTI is needed to create or inspect an error; matching is a tag comparison, where a `catch`
  clause does a dynamic type check.
- `catch` order matters for hierarchies (a `catch (const ConfigError&)` before `MissingKey` would swallow it);
  `match` arm order matters too, and the compiler warns about unreachable arms.

## The three pieces of a good error type

1. **`#[derive(Debug)]`**: needed for `{:?}`, for `unwrap()` messages and for returning it from `main`.
2. **`impl fmt::Display`**: the user-facing message. Like the `Display` impls in Module 3, `write!` into the
   formatter.
3. **`impl std::error::Error for T {}`**: marks it as an error type, so it works with `Box<dyn Error>` and error
   chains. The trait's methods all have defaults, so the empty impl is enough unless the error wraps another one
   (see `source` below).

Convention: error messages are lowercase, without trailing punctuation, so they compose: `"reading config:
missing key 'port'"`.

## From: making ? convert errors

In a function returning `Result<T, MyError>`, a `?` on a `Result<U, ParseIntError>` needs to turn the
`ParseIntError` into a `MyError`. Remember the expansion from lesson 2: `Err(e) => return Err(From::from(e))`.
Implement `From`, and `?` does the conversion automatically:

```rust run
use std::fmt;
use std::num::ParseIntError;

#[derive(Debug)]
enum AppError {
    Parse(ParseIntError),
    Negative(i64),
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            AppError::Parse(e) => write!(f, "parse error: {e}"),
            AppError::Negative(n) => write!(f, "{n} is negative"),
        }
    }
}

impl std::error::Error for AppError {}

impl From<ParseIntError> for AppError {
    fn from(e: ParseIntError) -> Self {
        AppError::Parse(e)
    }
}

fn parse_count(s: &str) -> Result<u64, AppError> {
    let n: i64 = s.trim().parse()?; // ParseIntError -> AppError via From
    if n < 0 {
        return Err(AppError::Negative(n));
    }
    Ok(n as u64)
}

fn main() {
    for s in ["12", "-3", "lots"] {
        match parse_count(s) {
            Ok(n) => println!("{n}"),
            Err(e) => println!("error: {e}"),
        }
    }
}
```

```output
12
error: -3 is negative
error: parse error: invalid digit found in string
```

This is the Rust version of **exception translation** (catching a low-level exception and throwing a
higher-level one), except that it's declared once, in the `From` impl, instead of at every call site.

## Box<dyn Error>: any error at all

Sometimes you don't want to define an enum: a `main` function, a script, a prototype. `Box<dyn Error>` is a
pointer to **any** type implementing `Error` (a trait object; the track covers them in depth later). `?` converts
every error type into it, and even `&str` and `String`:

:::compare Catch-all error handling
```cpp run
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>

int run(const std::string& a, const std::string& b) {
    int x = std::stoi(a);                                   // may throw invalid_argument
    if (x == 0) throw std::runtime_error("x must not be zero");
    return std::stoi(b) / x;
}

int main() {
    const std::pair<std::string, std::string> cases[] = {{"4", "20"}, {"0", "1"}, {"2", "q"}};
    for (const auto& [a, b] : cases) {
        try {
            std::cout << run(a, b) << '\n';
        } catch (const std::exception& e) {                 // any standard exception
            std::cout << "error: " << e.what() << '\n';
        }
    }
}
```

```output
5
error: x must not be zero
error: stoi
```

```rust run
use std::error::Error;

fn run(a: &str, b: &str) -> Result<i32, Box<dyn Error>> {
    let x: i32 = a.parse()?;                         // ParseIntError -> Box<dyn Error>
    if x == 0 {
        return Err("x must not be zero".into());     // &str -> Box<dyn Error>
    }
    let y: i32 = b.parse()?;
    Ok(y / x)
}

fn main() {
    for (a, b) in [("4", "20"), ("0", "1"), ("2", "q")] {
        match run(a, b) {
            Ok(v) => println!("{v}"),
            Err(e) => println!("error: {e}"),
        }
    }
}
```

```output
5
error: x must not be zero
error: invalid digit found in string
```
:::

`Box<dyn Error>` is the counterpart of `catch (const std::exception& e)`: you lose the static type, keep the
message, and can still ask for a specific type at run time with `e.downcast_ref::<ParseIntError>()` (like a
`dynamic_cast`). It costs a heap allocation per error.

The usual split: **libraries** return precise error enums, so callers can match on them; **applications**
often use `Box<dyn Error>` at the top level, where errors are mostly reported, not handled. (The popular crates
`thiserror` and `anyhow` automate exactly these two styles; the standard library is all you need to understand
them.)

## Error chains: source()

An error that wraps another one should expose it through `Error::source`, so a top-level handler can print the
whole chain, like C++'s `std::nested_exception`:

```rust run
use std::error::Error;
use std::fmt;
use std::num::ParseIntError;

#[derive(Debug)]
struct FieldError {
    field: String,
    cause: ParseIntError,
}

impl fmt::Display for FieldError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "invalid field '{}'", self.field)
    }
}

impl Error for FieldError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        Some(&self.cause)
    }
}

fn parse_field(name: &str, text: &str) -> Result<i32, FieldError> {
    text.parse().map_err(|cause| FieldError { field: name.to_string(), cause })
}

fn main() {
    if let Err(e) = parse_field("age", "4o") {
        println!("error: {e}");
        let mut cause = e.source();
        while let Some(c) = cause {
            println!("  caused by: {c}");
            cause = c.source();
        }
    }
}
```

```output
error: invalid field 'age'
  caused by: invalid digit found in string
```

Note that `Display` prints only **this** layer's message, not the cause's: the chain walker prints each layer
once. Including the cause in `Display` *and* returning it from `source` makes reports repeat themselves.

## std::error_code, briefly

C++11's `std::error_code` (an integer plus a category) is the error-code world's answer to typed errors, used by
`<filesystem>`, `<system_error>` and Asio. Its category is roughly an enum type, and its value a variant. It's
cheap and doesn't throw, but it can't carry data (which file? which key?), and comparing codes from different
categories is notoriously confusing. A Rust error enum is an error code that carries its context.

:::quiz
`fn load() -> Result<Config, LoadError>` contains `let n: u32 = text.parse()?;`. What is required for this to
compile?

- [ ] `LoadError` must derive `Debug`
- [x] `LoadError` must implement `From<std::num::ParseIntError>`
- [ ] `LoadError` must implement `std::error::Error`
- [ ] Nothing: `?` converts any error automatically

`?` calls `From::from` on the error. Without a `From<ParseIntError>` impl for `LoadError`, it's a compile error
(E0277, "`?` couldn't convert the error to `LoadError`"). Only `Box<dyn Error>` accepts every error type, and it
does so through `From` impls too.
:::

:::quiz
What does this print?

```rust
use std::fmt;

#[derive(Debug)]
enum E {
    A,
    B(u8),
}

impl fmt::Display for E {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            E::A => write!(f, "a"),
            E::B(n) => write!(f, "b{n}"),
        }
    }
}

fn main() {
    let errs = [E::B(1), E::A];
    println!("{} {:?} {}", errs[0], errs[0], errs[1]);
}
```

- [ ] `B(1) B(1) A`
- [x] `b1 B(1) a`
- [ ] `b1 b1 a`
- [ ] It doesn't compile: `E` doesn't implement `Error`

`{}` uses the `Display` impl, `{:?}` the derived `Debug`. Implementing `std::error::Error` isn't needed just to
format a value.
:::

:::exercise Config errors with Display {medium}
Parse a config of `key=value` lines into `(name, port)`, with a proper error enum:

```rust
enum ConfigError {
    Syntax { line: usize, text: String },  // a non-blank line without '='
    Duplicate { key: String, line: usize }, // a key that appeared before (line of the 2nd occurrence)
    Missing(String),                        // "name" or "port" never set
    BadPort(String),                        // port value that isn't a u16 from 1 to 65535
}
```

Implement `Display` with these messages: `line L: expected key=value, got 'TEXT'`, `line L: duplicate key 'KEY'`,
`missing key 'KEY'`, `bad port 'VALUE'`. Keys and values are trimmed; blank lines are skipped; only `name` and
`port` are meaningful, other keys are allowed but ignored (duplicates of them are still errors). Check, in this
order: each line top to bottom (syntax, then duplicates), then `name` is present, then `port` is present, then
the port value.

Write `fn parse_config(text: &str) -> Result<(String, u16), ConfigError>`. **Output:** `name=NAME port=PORT` or
`error: MESSAGE`. The whole input is one config.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    println!("error: {} lines", input.lines().count());
}
```

```rust solution
use std::fmt;
use std::io::Read;

#[derive(Debug)]
enum ConfigError {
    Syntax { line: usize, text: String },
    Duplicate { key: String, line: usize },
    Missing(String),
    BadPort(String),
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            ConfigError::Syntax { line, text } => write!(f, "line {line}: expected key=value, got '{text}'"),
            ConfigError::Duplicate { key, line } => write!(f, "line {line}: duplicate key '{key}'"),
            ConfigError::Missing(key) => write!(f, "missing key '{key}'"),
            ConfigError::BadPort(v) => write!(f, "bad port '{v}'"),
        }
    }
}

impl std::error::Error for ConfigError {}

fn parse_config(text: &str) -> Result<(String, u16), ConfigError> {
    let mut seen: Vec<(String, String)> = Vec::new();
    for (i, raw) in text.lines().enumerate() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else {
            return Err(ConfigError::Syntax { line: i + 1, text: line.to_string() });
        };
        let (k, v) = (k.trim(), v.trim());
        if seen.iter().any(|(key, _)| key == k) {
            return Err(ConfigError::Duplicate { key: k.to_string(), line: i + 1 });
        }
        seen.push((k.to_string(), v.to_string()));
    }
    let get = |key: &str| seen.iter().find(|(k, _)| k == key).map(|(_, v)| v.clone());
    let name = get("name").ok_or(ConfigError::Missing("name".to_string()))?;
    let port_text = get("port").ok_or(ConfigError::Missing("port".to_string()))?;
    let port = match port_text.parse::<u16>() {
        Ok(p) if p > 0 => p,
        _ => return Err(ConfigError::BadPort(port_text)),
    };
    Ok((name, port))
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    match parse_config(&input) {
        Ok((name, port)) => println!("name={name} port={port}"),
        Err(e) => println!("error: {e}"),
    }
}
```

```hint
`let Some((k, v)) = line.split_once('=') else { return Err(...) };` handles the syntax error in one statement.
```

```hint
`get("name").ok_or(ConfigError::Missing("name".to_string()))?` turns a missing key into the right error.
```

```stdin
name = web
port = 8080
```

```expected
name=web port=8080
```

```stdin
name=web
oops
port=1
```

```expected
error: line 2: expected key=value, got 'oops'
```

```stdin
port=80
debug=1

debug=2
```

```expected hidden
error: line 4: duplicate key 'debug'
```

```stdin
port=80
```

```expected hidden
error: missing key 'name'
```

```stdin
name=x
port=0
```

```expected hidden
error: bad port '0'
```

```stdin
port=http
name=api
```

```expected hidden
error: bad port 'http'
```

```checks
must impl\s+(fmt::|std::fmt::)?Display\s+for\s+ConfigError :: Implement Display for ConfigError.
must enum\s+ConfigError :: Define the ConfigError enum.
```
:::

:::exercise From and ? {medium}
Define

```rust
enum CalcError {
    Parse(std::num::ParseIntError),
    DivideByZero,
    Overflow,
}
```

with `impl From<std::num::ParseIntError> for CalcError` and a `Display` impl (`parse error: CAUSE`,
`division by zero`, `overflow`). Then write `fn mean(line: &str) -> Result<i64, CalcError>` that parses every
whitespace-separated number with a **plain `?`** (no `map_err`), sums them with `checked_add`, and divides by the
count (`DivideByZero` for an empty line). The mean is an integer division (truncating).

**Output:** `mean M` or `error: MESSAGE` per line.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let nums: Vec<i64> = line.split_whitespace().filter_map(|w| w.parse().ok()).collect();
        println!("mean {}", nums.iter().sum::<i64>() / nums.len().max(1) as i64);
    }
}
```

```rust solution
use std::fmt;
use std::io::Read;
use std::num::ParseIntError;

#[derive(Debug)]
enum CalcError {
    Parse(ParseIntError),
    DivideByZero,
    Overflow,
}

impl fmt::Display for CalcError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            CalcError::Parse(e) => write!(f, "parse error: {e}"),
            CalcError::DivideByZero => write!(f, "division by zero"),
            CalcError::Overflow => write!(f, "overflow"),
        }
    }
}

impl From<ParseIntError> for CalcError {
    fn from(e: ParseIntError) -> Self {
        CalcError::Parse(e)
    }
}

fn mean(line: &str) -> Result<i64, CalcError> {
    let mut sum: i64 = 0;
    let mut count: i64 = 0;
    for w in line.split_whitespace() {
        let n: i64 = w.parse()?;
        sum = sum.checked_add(n).ok_or(CalcError::Overflow)?;
        count += 1;
    }
    if count == 0 {
        return Err(CalcError::DivideByZero);
    }
    Ok(sum / count)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        match mean(line) {
            Ok(m) => println!("mean {m}"),
            Err(e) => println!("error: {e}"),
        }
    }
}
```

```hint
With the `From` impl in place, `let n: i64 = w.parse()?;` compiles inside a function returning
`Result<_, CalcError>`.
```

```stdin
1 2 3 4
7 -8
x 1
```

```expected
mean 2
mean 0
error: parse error: invalid digit found in string
```

```stdin

9223372036854775807 1
-9223372036854775808 0 0 0
```

```expected hidden
error: division by zero
error: overflow
mean -2305843009213693952
```

```checks
must impl\s+From<\s*(std::num::)?ParseIntError\s*>\s+for\s+CalcError :: Implement From<ParseIntError> for CalcError.
mustnot map_err :: Let ? do the conversion through From.
```
:::

:::exercise Error chains {hard}
Build a two-level error type and print complete error chains.

- `struct FieldError { name: String, cause: ParseIntError }`: Display `field 'NAME'`; `source()` returns the
  `ParseIntError`.
- `struct LineError { line: usize, cause: LineCause }` where `enum LineCause { Field(FieldError), Arity(usize) }`.
  For `Field`, Display prints `line N` and `source()` returns the `FieldError`. For `Arity(K)` (the line didn't
  have exactly 3 comma-separated fields), Display prints `line N: expected 3 fields, got K` and `source()` returns
  `None`.

Each input line is a record `name,age,height` (`age` and `height` as `u32`, with fields trimmed). Parse each line
into either a record or a `LineError`. For a valid record print `ok NAME`. For an error, print the error with `{}`
and then, for each error in its `source()` chain, `  caused by: {}` on its own line.

Implement `std::error::Error` for both error structs, with `source` returning the wrapped error, and walk the
chain generically (a loop over `source()`), not by matching on your own types.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let name = line.split(',').next().unwrap_or("");
        println!("ok {name}");
    }
}
```

```rust solution
use std::error::Error;
use std::fmt;
use std::io::Read;
use std::num::ParseIntError;

#[derive(Debug)]
struct FieldError {
    name: String,
    cause: ParseIntError,
}

impl fmt::Display for FieldError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "field '{}'", self.name)
    }
}

impl Error for FieldError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        Some(&self.cause)
    }
}

#[derive(Debug)]
enum LineCause {
    Field(FieldError),
    Arity(usize),
}

#[derive(Debug)]
struct LineError {
    line: usize,
    cause: LineCause,
}

impl fmt::Display for LineError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match &self.cause {
            LineCause::Field(_) => write!(f, "line {}", self.line),
            LineCause::Arity(k) => write!(f, "line {}: expected 3 fields, got {k}", self.line),
        }
    }
}

impl Error for LineError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match &self.cause {
            LineCause::Field(e) => Some(e),
            LineCause::Arity(_) => None,
        }
    }
}

fn field(name: &str, text: &str) -> Result<u32, FieldError> {
    text.trim().parse().map_err(|cause| FieldError { name: name.to_string(), cause })
}

fn parse_line(n: usize, line: &str) -> Result<String, LineError> {
    let parts: Vec<&str> = line.split(',').collect();
    if parts.len() != 3 {
        return Err(LineError { line: n, cause: LineCause::Arity(parts.len()) });
    }
    let wrap = |e: FieldError| LineError { line: n, cause: LineCause::Field(e) };
    field("age", parts[1]).map_err(wrap)?;
    field("height", parts[2]).map_err(wrap)?;
    Ok(parts[0].trim().to_string())
}

fn report(e: &dyn Error) {
    println!("{e}");
    let mut cause = e.source();
    while let Some(c) = cause {
        println!("  caused by: {c}");
        cause = c.source();
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for (i, line) in input.lines().enumerate() {
        match parse_line(i + 1, line) {
            Ok(name) => println!("ok {name}"),
            Err(e) => report(&e),
        }
    }
}
```

```hint
`fn source(&self) -> Option<&(dyn Error + 'static)> { Some(&self.cause) }` works as long as the wrapped type
implements `Error` and owns its data (no borrowed references inside).
```

```hint
Write the chain walker against `&dyn Error`: print `e`, then loop with `let mut cause = e.source();
while let Some(c) = cause { ...; cause = c.source(); }`.
```

```stdin
ada, 36, 170
bob, x, 180
```

```expected
ok ada
line 2
  caused by: field 'age'
  caused by: invalid digit found in string
```

```stdin
cy,40
dee,30,
eve,25,99999999999
```

```expected hidden
line 1: expected 3 fields, got 2
line 2
  caused by: field 'height'
  caused by: cannot parse integer from empty string
line 3
  caused by: field 'height'
  caused by: number too large to fit in target type
```

```stdin
fay,-1,150
gus,1,2,3
hal , 7 , 8
```

```expected hidden
line 1
  caused by: field 'age'
  caused by: invalid digit found in string
line 2: expected 3 fields, got 4
ok hal
```

```checks
must fn\s+source\s*\( :: Implement source() to expose the wrapped errors.
must \.source\(\) :: Walk the chain with source().
```
:::
