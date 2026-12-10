---
title: The ? Operator
summary: Propagating errors with ?, what it expands to, how it compares with exception propagation and with checking error codes at every call, ? on Option, converting between Option and Result, adding context with map_err, and main returning Result.
---

Handling every `Result` with a `match` gets verbose fast, because most code doesn't handle errors at all: it
passes them to its caller. Exceptions do that automatically and invisibly. Error codes do it manually, with an
`if` after every call. Rust's `?` operator sits in between: **propagation is one character, but you can see it**.

## What ? does

```rust
let n = s.parse::<i32>()?;
```

means

```rust
let n = match s.parse::<i32>() {
    Ok(v) => v,
    Err(e) => return Err(From::from(e)), // convert the error type if needed (lesson 4)
};
```

If the result is `Ok`, `?` unwraps it. If it's `Err`, the **enclosing function** returns that error immediately.

:::compare Propagating errors through three steps
```cpp run
#include <iostream>
#include <string>
#include <system_error>

// Error-code style: every call is followed by a check.
std::errc parse_int(const std::string& s, int& out) {
    try { std::size_t used; out = std::stoi(s, &used); return used == s.size() ? std::errc{} : std::errc::invalid_argument; }
    catch (...) { return std::errc::invalid_argument; }
}

std::errc parse_point(const std::string& s, int& x, int& y) {
    auto comma = s.find(',');
    if (comma == std::string::npos) return std::errc::invalid_argument;
    if (auto ec = parse_int(s.substr(0, comma), x); ec != std::errc{}) return ec;
    if (auto ec = parse_int(s.substr(comma + 1), y); ec != std::errc{}) return ec;
    return {};
}

int main() {
    for (std::string s : {"3,4", "3;4", "3,x"}) {
        int x = 0, y = 0;
        auto ec = parse_point(s, x, y);
        if (ec == std::errc{}) std::cout << s << " -> (" << x << ", " << y << ")\n";
        else std::cout << s << " -> " << std::make_error_code(ec).message() << '\n';
    }
}
```

```output
3,4 -> (3, 4)
3;4 -> Invalid argument
3,x -> Invalid argument
```

```rust run
use std::num::ParseIntError;

fn parse_point(s: &str) -> Result<(i32, i32), String> {
    let (a, b) = s.split_once(',').ok_or("missing comma")?;
    let x = a.parse::<i32>().map_err(|e: ParseIntError| format!("bad x: {e}"))?;
    let y = b.parse::<i32>().map_err(|e| format!("bad y: {e}"))?;
    Ok((x, y))
}

fn main() {
    for s in ["3,4", "3;4", "3,x"] {
        match parse_point(s) {
            Ok((x, y)) => println!("{s} -> ({x}, {y})"),
            Err(e) => println!("{s} -> {e}"),
        }
    }
}
```

```output
3,4 -> (3, 4)
3;4 -> missing comma
3,x -> bad y: invalid digit found in string
```
:::

Three steps, three possible failures, three `?`. Compared with the two C++ styles:

| | exceptions | error codes | Rust `?` |
| --- | --- | --- | --- |
| propagation | automatic, invisible | an `if` after each call | `?` after each call |
| can you forget it? | no | yes (and the error vanishes) | no: without `?` you have a `Result`, not a value |
| can you see which calls can fail? | no | yes | yes |
| typed errors in the signature | no | the code type only | yes |

The `?` after `ok_or("missing comma")` shows another detail: `split_once` returns an `Option`, so `ok_or` turns
`None` into an `Err` first. And `"missing comma"` is a `&str` while the function returns `String` errors: `?`
converted it with `From`, which the next lessons explain.

## ? needs a function that returns Result (or Option)

`?` returns from the enclosing function, so that function must return something an error can be returned as:

```rust compile-error
fn main() {
    let n: i32 = "42".parse()?; // error[E0277]: the `?` operator can only be used in a function that returns `Result` or `Option`
    println!("{n}");
}
```

The fix is usually to move the logic into a function that returns `Result`, and handle the error once, at the
top. Alternatively, `main` itself can return a `Result`:

```rust run
fn main() -> Result<(), String> {
    let n: i32 = "42".parse().map_err(|e| format!("bad number: {e}"))?;
    println!("{}", n + 1);
    Ok(())
}
```

```output
43
```

When `main` returns `Err(e)`, the runtime prints `Error: ` followed by `e` in `{:?}` form to stderr and exits with
status 1. That's handy for small tools; for user-facing programs you'll usually want to print the error yourself
(with `{}`) and choose the exit code.

## ? on Option

In a function that returns `Option`, `?` works on `Option` values: `None` returns `None` early. C++20's
`std::optional` has no equivalent (C++23 adds `and_then`/`transform`, but still no early-return operator), so every
step is an explicit check:

:::compare Early return on a missing value
```cpp run
#include <iostream>
#include <optional>
#include <sstream>
#include <string>

std::optional<std::string> initials(const std::string& full_name) {
    std::istringstream in(full_name);
    std::string first, word, last;
    if (!(in >> first)) return std::nullopt;
    while (in >> word) last = word;
    if (last.empty()) return std::nullopt;
    return std::string{first[0], '.', last[0], '.'};
}

int main() {
    for (const char* name : {"Grace Brewster Hopper", "Linus", ""}) {
        auto r = initials(name);
        std::cout << '"' << name << "\" -> " << (r ? "Some(\"" + *r + "\")" : std::string("None")) << '\n';
    }
}
```

```output
"Grace Brewster Hopper" -> Some("G.H.")
"Linus" -> None
"" -> None
```

```rust run
fn initials(full_name: &str) -> Option<String> {
    let mut words = full_name.split_whitespace();
    let first = words.next()?.chars().next()?;
    let last = words.last()?.chars().next()?;
    Some(format!("{first}.{last}."))
}

fn main() {
    for name in ["Grace Brewster Hopper", "Linus", ""] {
        println!("{name:?} -> {:?}", initials(name));
    }
}
```

```output
"Grace Brewster Hopper" -> Some("G.H.")
"Linus" -> None
"" -> None
```
:::

The C++ version reads `*r` and `first[0]` on trust: dereferencing an empty `optional` or indexing an empty string
would compile just as happily. In Rust, `words.next()?` is the only way to get at the word, so the check can't be
forgotten.

`?` doesn't convert between the two: using `?` on an `Option` in a function returning `Result` is a compile
error. Convert explicitly:

| You have | You need | Use |
| --- | --- | --- |
| `Option<T>` | `Result<T, E>` | `opt.ok_or(err)?` or `opt.ok_or_else(\|\| make_err())?` |
| `Result<T, E>` | `Option<T>` | `res.ok()?` (the error is discarded) |
| `Result<T, E1>` | `Result<T, E2>` | `res.map_err(\|e\| convert(e))?`, or a `From` impl (lesson 4) |

## Adding context on the way up

A bare `?` passes the error up unchanged, so a deep failure arrives at the top as "invalid digit found in
string", with no idea which line or field. Add context where you have it:

```rust run
fn parse_scores(text: &str) -> Result<Vec<u32>, String> {
    let mut scores = Vec::new();
    for (i, line) in text.lines().enumerate() {
        let score: u32 = line.trim().parse().map_err(|e| format!("line {}: '{}': {e}", i + 1, line.trim()))?;
        scores.push(score);
    }
    Ok(scores)
}

fn main() {
    println!("{:?}", parse_scores("90\n85\n77"));
    println!("{:?}", parse_scores("90\nabc\n77"));
}
```

```output
Ok([90, 85, 77])
Err("line 2: 'abc': invalid digit found in string")
```

This is the job `catch (const std::exception& e) { throw std::runtime_error("line 2: " + std::string(e.what())); }`
does in C++, at a fraction of the noise. (`std::throw_with_nested` exists for keeping the original exception
too; Rust's equivalent, `Error::source`, is in lesson 4.)

## Chaining

Because `?` is a postfix operator, it chains with method calls:

```rust run
fn next_even(s: &str) -> Result<i64, String> {
    let n = s.trim().parse::<i64>().map_err(|e| e.to_string())?;
    let next = n.checked_add(if n % 2 == 0 { 2 } else { 1 }).ok_or("overflow")?;
    Ok(next)
}

fn main() {
    for s in [" 7", "10", "9223372036854775807", "ten"] {
        println!("{:?}", next_even(s));
    }
}
```

```output
Ok(8)
Ok(12)
Err("overflow")
Err("invalid digit found in string")
```

:::quiz
What does `f("5,x")` return?

```rust
fn f(s: &str) -> Option<i32> {
    let (a, b) = s.split_once(',')?;
    let x: i32 = a.parse().ok()?;
    let y: i32 = b.parse().unwrap_or(10);
    Some(x + y)
}
```

- [ ] `None`, because `x` isn't a number
- [x] `Some(15)`
- [ ] It panics
- [ ] It doesn't compile: `?` can't be used on `parse`

The comma is found, `a = "5"` parses, and `b = "x"` fails, but that failure is handled with `unwrap_or(10)`, not
propagated. `.ok()?` is how you propagate a `Result` failure from a function returning `Option`.
:::

:::quiz
Which line fails to compile?

```rust
fn parse(s: &str) -> Result<u8, std::num::ParseIntError> {
    let n: u8 = s.trim().parse()?;                  // A
    let first = s.chars().next()?;                  // B
    let doubled = n.checked_mul(2).ok_or(0u8);      // C
    let _ = (first, doubled);
    Ok(n)
}
```

- [ ] A
- [x] B
- [ ] C
- [ ] none

`s.chars().next()` is an `Option`, and `?` on an `Option` needs a function returning `Option`. Line C compiles:
it just builds a `Result<u8, u8>` without using `?` on it.
:::

:::exercise Sum with ? {easy}
Write `fn sum_line(line: &str) -> Result<i64, std::num::ParseIntError>` that adds up the whitespace-separated
integers on a line, propagating the first parse error with `?`.

**Output:** for each line, `sum S`, or `error: MESSAGE` where MESSAGE is the error's `Display` text
(`{}`).

```rust starter
use std::io::Read;

fn sum_line(line: &str) -> Result<i64, std::num::ParseIntError> {
    let mut sum = 0;
    for w in line.split_whitespace() {
        if let Ok(n) = w.parse::<i64>() {
            sum += n;
        }
    }
    Ok(sum)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        match sum_line(line) {
            Ok(s) => println!("sum {s}"),
            Err(e) => println!("error: {e}"),
        }
    }
}
```

```rust solution
use std::io::Read;

fn sum_line(line: &str) -> Result<i64, std::num::ParseIntError> {
    let mut sum = 0;
    for w in line.split_whitespace() {
        sum += w.parse::<i64>()?;
    }
    Ok(sum)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        match sum_line(line) {
            Ok(s) => println!("sum {s}"),
            Err(e) => println!("error: {e}"),
        }
    }
}
```

```hint
`sum += w.parse::<i64>()?;` adds the number, or returns the error from `sum_line`.
```

```stdin
1 2 3
10 x 20
```

```expected
sum 6
error: invalid digit found in string
```

```stdin

99999999999999999999 1
-4 4
```

```expected hidden
sum 0
error: number too large to fit in target type
sum 0
```

```checks
must \)\s*\? :: Propagate the parse error with ?.
```
:::

:::exercise Port the record parser {medium}
This C++ program relies on exceptions: `std::stoi` throws, `parse_record` throws its own errors, and `main`
catches everything. Port it to Rust with `fn parse_record(line: &str) -> Result<Record, String>` and `?`.

```cpp
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

struct Record { std::string name; int age; int score; };

int to_int(const std::string& field, const std::string& what) {
    try {
        std::size_t used = 0;
        int v = std::stoi(field, &used);
        if (used != field.size()) throw std::invalid_argument("");
        return v;
    } catch (const std::logic_error&) {
        throw std::runtime_error("bad " + what + " '" + field + "'");
    }
}

Record parse_record(const std::string& line) {
    std::vector<std::string> f;
    std::stringstream ss(line);
    for (std::string part; std::getline(ss, part, ',');) f.push_back(part);
    if (f.size() != 3) throw std::runtime_error("expected 3 fields, got " + std::to_string(f.size()));
    if (f[0].empty()) throw std::runtime_error("empty name");
    Record r{f[0], to_int(f[1], "age"), to_int(f[2], "score")};
    if (r.score < 0 || r.score > 100) throw std::runtime_error("score out of range");
    return r;
}

int main() {
    std::string line;
    int ok = 0, n = 0;
    while (std::getline(std::cin, line)) {
        ++n;
        try {
            Record r = parse_record(line);
            std::cout << r.name << " (" << r.age << "): " << r.score << '\n';
            ++ok;
        } catch (const std::exception& e) {
            std::cout << "line " << n << ": " << e.what() << '\n';
        }
    }
    std::cout << ok << " of " << n << " records ok\n";
}
```

Split fields with `line.split(',')`. (One small difference: for an empty line, `split` yields one empty field,
so the Rust version reports `expected 3 fields, got 1` where the C++ says `got 0`.) Numbers parse as `i32` with
`parse`.

```rust starter
use std::io::Read;

struct Record {
    name: String,
    age: i32,
    score: i32,
}

fn parse_record(line: &str) -> Result<Record, String> {
    let f: Vec<&str> = line.split(',').collect();
    Ok(Record { name: f[0].to_string(), age: 0, score: 0 })
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        if let Ok(r) = parse_record(line) {
            println!("{} ({}): {}", r.name, r.age, r.score);
        }
    }
}
```

```rust solution
use std::io::Read;

struct Record {
    name: String,
    age: i32,
    score: i32,
}

fn to_int(field: &str, what: &str) -> Result<i32, String> {
    field.parse::<i32>().map_err(|_| format!("bad {what} '{field}'"))
}

fn parse_record(line: &str) -> Result<Record, String> {
    let f: Vec<&str> = line.split(',').collect();
    if f.len() != 3 {
        return Err(format!("expected 3 fields, got {}", f.len()));
    }
    if f[0].is_empty() {
        return Err("empty name".to_string());
    }
    let r = Record { name: f[0].to_string(), age: to_int(f[1], "age")?, score: to_int(f[2], "score")? };
    if !(0..=100).contains(&r.score) {
        return Err("score out of range".to_string());
    }
    Ok(r)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut ok = 0;
    let mut n = 0;
    for line in input.lines() {
        n += 1;
        match parse_record(line) {
            Ok(r) => {
                println!("{} ({}): {}", r.name, r.age, r.score);
                ok += 1;
            }
            Err(e) => println!("line {n}: {e}"),
        }
    }
    println!("{ok} of {n} records ok");
}
```

```hint
A helper `fn to_int(field: &str, what: &str) -> Result<i32, String>` built with `map_err` lets you write
`age: to_int(f[1], "age")?` right inside the struct literal.
```

```stdin
ada,36,97
bob,x,50
cy,20,101
```

```expected
ada (36): 97
line 2: bad age 'x'
line 3: score out of range
1 of 3 records ok
```

```stdin
dee,40
,1,2
eve,30,
fay,-1,0
```

```expected hidden
line 1: expected 3 fields, got 2
line 2: empty name
line 3: bad score ''
fay (-1): 0
1 of 4 records ok
```

```checks
must Result<Record,\s*String> :: Return Result<Record, String>.
must \)\s*\? :: Propagate errors with ?.
```
:::

:::exercise Grandparents with ? on Option {medium}
Write `fn parent<'a>(pairs: &[(&'a str, &'a str)], child: &str) -> Option<&'a str>` (the first pair whose child
matches) and `fn grandparent<'a>(pairs: &[(&'a str, &'a str)], name: &str) -> Option<&'a str>` using `?`, so that
a missing parent at either step returns `None`.

**Input:** lines `CHILD PARENT`, then a line `?`, then one name per line. **Output:** `NAME: GRANDPARENT` or
`NAME: unknown`.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let (facts, queries) = input.split_once('?').unwrap_or((input.as_str(), ""));
    let pairs: Vec<(&str, &str)> = facts.lines().filter_map(|l| l.split_once(' ')).collect();
    for q in queries.split_whitespace() {
        println!("{q}: unknown ({} facts)", pairs.len());
    }
}
```

```rust solution
use std::io::Read;

fn parent<'a>(pairs: &[(&'a str, &'a str)], child: &str) -> Option<&'a str> {
    for &(c, p) in pairs {
        if c == child {
            return Some(p);
        }
    }
    None
}

fn grandparent<'a>(pairs: &[(&'a str, &'a str)], name: &str) -> Option<&'a str> {
    let p = parent(pairs, name)?;
    parent(pairs, p)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let (facts, queries) = input.split_once('?').unwrap_or((input.as_str(), ""));
    let pairs: Vec<(&str, &str)> = facts.lines().filter_map(|l| l.split_once(' ')).collect();
    for q in queries.split_whitespace() {
        match grandparent(&pairs, q) {
            Some(g) => println!("{q}: {g}"),
            None => println!("{q}: unknown"),
        }
    }
}
```

```hint
`let p = parent(pairs, name)?;` returns `None` from `grandparent` if there's no parent. The last step,
`parent(pairs, p)`, already returns an `Option`, so it can be the final expression.
```

```stdin
carl ada
ada grace
bea ada
?
carl
bea
ada
```

```expected
carl: grace
bea: grace
ada: unknown
```

```stdin
x y
y z
z w
?
x
y
nobody
```

```expected hidden
x: z
y: w
nobody: unknown
```

```checks
must \)\s*\?\s*; :: Use ? to stop early when a parent is missing.
```
:::
