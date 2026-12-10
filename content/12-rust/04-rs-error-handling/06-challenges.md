---
title: "Error Handling: Challenges"
summary: Hard problems about failing well - an INI reader with typed lookups and two error enums, a unit-aware calculator that refuses to add meters to seconds, a retry policy that separates transient from permanent errors, and a strict timestamp parser with calendar validation.
---

In every problem below, most of the output is error messages, and the messages are part of the spec. Design the
error types first (an enum per layer, with `Display`), make the happy path a straight line of `?`, and let `match`
decide what each error means for the program.

## Warm-up: predict the output

:::quiz
What does this print?

```rust
fn step(n: i32) -> Result<i32, String> {
    print!("s{n} ");
    if n == 2 { Err(format!("bad {n}")) } else { Ok(n * 10) }
}

fn run() -> Result<i32, String> {
    let a = step(1)?;
    let b = step(2).or_else(|_| step(3))?;
    let c = step(2)?;
    Ok(a + b + c)
}

fn main() {
    println!("{:?}", run());
}
```

- [ ] `s1 s2 Err("bad 2")`
- [x] `s1 s2 s3 s2 Err("bad 2")`
- [ ] `s1 s2 s3 Ok(40)`
- [ ] `s1 s2 s3 s2 Ok(40)`

`step(1)` succeeds. `step(2)` fails, but `or_else` recovers by calling `step(3)`, so `b` is 30. The second
`step(2)` fails and `?` returns its error from `run` before `Ok(a + b + c)` is reached.
:::

:::quiz
What does this program print **to stdout** before it exits with status 101?

```rust
struct G(&'static str);
impl Drop for G {
    fn drop(&mut self) {
        print!("drop {} ", self.0);
    }
}

fn main() {
    let _a = G("a");
    let r: Result<i32, String> = Err("boom".into());
    let _b = G("b");
    let v = r.unwrap_or_else(|e| {
        print!("{e} ");
        0
    });
    let _c = G("c");
    let w: Option<i32> = None;
    print!("{v} ");
    let x = w.expect("needed");
    print!("{x}");
}
```

- [ ] `boom 0 `
- [x] `boom 0 drop c drop b drop a `
- [ ] `boom 0 drop a drop b drop c `
- [ ] `drop c drop b drop a boom 0 `

`unwrap_or_else` handles the error (printing `boom`) and yields 0. `expect` on `None` panics with `needed` (on
stderr), and unwinding drops the locals in reverse order of declaration: `c`, `b`, `a`.
:::

## Problems

:::exercise INI reader {hard}
Read an INI-style configuration, then answer typed queries about it.

**The file** comes first and ends at a line `---`. Each line is trimmed; blank lines and lines starting with `#`
or `;` are ignored. Then:

- `[NAME]` starts a section. NAME (trimmed) must be non-empty and contain only ASCII letters, digits and `_`, or
  the error is `bad section header`. A section name that appeared before: `duplicate section 'NAME'`.
- `KEY = VALUE` (split at the first `=`; both trimmed; VALUE may be empty) sets a key in the current section. An
  empty KEY: `expected 'key = value'`. Before any section: `key outside of a section`. A key already set in this
  section: `duplicate key 'KEY' in [NAME]`.
- anything else: `expected 'key = value'`.

The first error stops everything: print `error: line N: MESSAGE` (N counts all lines from 1) and nothing else.

**Queries** (one per line after `---`) are `TYPE SECTION.KEY` with TYPE `str`, `int` or `bool`. Print
`SECTION.KEY = VALUE`, where `str` prints the value as is, `int` the value parsed as an `i64`, and `bool` prints
`true` for `true`, `yes`, `on`, `1` and `false` for `false`, `no`, `off`, `0`. Errors print `SECTION.KEY: MESSAGE`
with MESSAGE one of `no section 'SECTION'`, `no key 'KEY' in [SECTION]`, `'VALUE' is not an int`,
`'VALUE' is not a bool`. A query that isn't two words, has an unknown TYPE, or has no `.` in its second word prints
`bad query 'QUERY'` (the trimmed line). Blank query lines are skipped.

Use an error enum for parsing and another for lookups, each with a `Display` impl.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let (_file, queries) = input.split_once("---").unwrap_or((input.as_str(), ""));
    for q in queries.lines() {
        if !q.trim().is_empty() {
            println!("bad query '{}'", q.trim());
        }
    }
}
```

```rust solution
use std::fmt;
use std::io::Read;

enum ParseErrorKind {
    BadHeader,
    DuplicateSection(String),
    ExpectedKeyValue,
    KeyOutsideSection,
    DuplicateKey { key: String, section: String },
}

struct ParseError {
    line: usize,
    kind: ParseErrorKind,
}

impl fmt::Display for ParseError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "line {}: ", self.line)?;
        match &self.kind {
            ParseErrorKind::BadHeader => write!(f, "bad section header"),
            ParseErrorKind::DuplicateSection(s) => write!(f, "duplicate section '{s}'"),
            ParseErrorKind::ExpectedKeyValue => write!(f, "expected 'key = value'"),
            ParseErrorKind::KeyOutsideSection => write!(f, "key outside of a section"),
            ParseErrorKind::DuplicateKey { key, section } => write!(f, "duplicate key '{key}' in [{section}]"),
        }
    }
}

enum LookupError {
    NoSection(String),
    NoKey { key: String, section: String },
    NotInt(String),
    NotBool(String),
}

impl fmt::Display for LookupError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            LookupError::NoSection(s) => write!(f, "no section '{s}'"),
            LookupError::NoKey { key, section } => write!(f, "no key '{key}' in [{section}]"),
            LookupError::NotInt(v) => write!(f, "'{v}' is not an int"),
            LookupError::NotBool(v) => write!(f, "'{v}' is not a bool"),
        }
    }
}

struct Section {
    name: String,
    entries: Vec<(String, String)>,
}

fn parse(text: &str) -> Result<Vec<Section>, ParseError> {
    let mut sections: Vec<Section> = Vec::new();
    for (i, raw) in text.lines().enumerate() {
        let line = raw.trim();
        let err = |kind| ParseError { line: i + 1, kind };
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if let Some(inner) = line.strip_prefix('[').and_then(|r| r.strip_suffix(']')) {
            let name = inner.trim();
            if name.is_empty() || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
                return Err(err(ParseErrorKind::BadHeader));
            }
            if sections.iter().any(|s| s.name == name) {
                return Err(err(ParseErrorKind::DuplicateSection(name.to_string())));
            }
            sections.push(Section { name: name.to_string(), entries: Vec::new() });
            continue;
        }
        let Some((k, v)) = line.split_once('=') else {
            return Err(err(ParseErrorKind::ExpectedKeyValue));
        };
        let (k, v) = (k.trim(), v.trim());
        if k.is_empty() {
            return Err(err(ParseErrorKind::ExpectedKeyValue));
        }
        let Some(section) = sections.last_mut() else {
            return Err(err(ParseErrorKind::KeyOutsideSection));
        };
        if section.entries.iter().any(|(key, _)| key == k) {
            let kind = ParseErrorKind::DuplicateKey { key: k.to_string(), section: section.name.clone() };
            return Err(err(kind));
        }
        section.entries.push((k.to_string(), v.to_string()));
    }
    Ok(sections)
}

fn lookup<'a>(sections: &'a [Section], section: &str, key: &str) -> Result<&'a str, LookupError> {
    let s = sections
        .iter()
        .find(|s| s.name == section)
        .ok_or_else(|| LookupError::NoSection(section.to_string()))?;
    s.entries
        .iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.as_str())
        .ok_or_else(|| LookupError::NoKey { key: key.to_string(), section: section.to_string() })
}

fn answer(sections: &[Section], ty: &str, section: &str, key: &str) -> Result<String, LookupError> {
    let v = lookup(sections, section, key)?;
    match ty {
        "int" => v.parse::<i64>().map(|n| n.to_string()).map_err(|_| LookupError::NotInt(v.to_string())),
        "bool" => match v {
            "true" | "yes" | "on" | "1" => Ok("true".to_string()),
            "false" | "no" | "off" | "0" => Ok("false".to_string()),
            _ => Err(LookupError::NotBool(v.to_string())),
        },
        _ => Ok(v.to_string()),
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut file = String::new();
    let mut queries = Vec::new();
    let mut in_queries = false;
    for line in input.lines() {
        if !in_queries && line.trim() == "---" {
            in_queries = true;
        } else if in_queries {
            queries.push(line);
        } else {
            file.push_str(line);
            file.push('\n');
        }
    }
    let sections = match parse(&file) {
        Ok(s) => s,
        Err(e) => {
            println!("error: {e}");
            return;
        }
    };
    for q in queries {
        let q = q.trim();
        if q.is_empty() {
            continue;
        }
        let words: Vec<&str> = q.split_whitespace().collect();
        let parsed = match words.as_slice() {
            [ty @ ("str" | "int" | "bool"), path] => path.split_once('.').map(|(s, k)| (*ty, s, k)),
            _ => None,
        };
        let Some((ty, section, key)) = parsed else {
            println!("bad query '{q}'");
            continue;
        };
        match answer(&sections, ty, section, key) {
            Ok(v) => println!("{section}.{key} = {v}"),
            Err(e) => println!("{section}.{key}: {e}"),
        }
    }
}
```

```hint
Split the input into the file part and the query part first. Parse the file with
`fn parse(text: &str) -> Result<Vec<Section>, ParseError>` that returns at the first error.
```

```hint
A closure `let err = |kind| ParseError { line: i + 1, kind };` keeps every `return Err(err(...))` short.
`sections.last_mut()` is the current section, or `None` before the first header.
```

```hint
`lookup` can chain two `ok_or_else(...)?` steps (section, then key); `answer` then converts the value according to
the type.
```

```stdin
# server settings
[server]
host = example.org
port = 8080
debug = on

[limits]
max_conn = 100
ratio = 0.5
---
str server.host
int server.port
bool server.debug
int limits.ratio
str limits.timeout
int cache.size
```

```expected
server.host = example.org
server.port = 8080
server.debug = true
limits.ratio: '0.5' is not an int
limits.timeout: no key 'timeout' in [limits]
cache.size: no section 'cache'
```

```stdin
[a]
x = 1
[b]
x = 2
x = 3
---
str a.x
```

```expected
error: line 5: duplicate key 'x' in [b]
```

```stdin
; comment
name = orphan
---
str a.b
```

```expected hidden
error: line 2: key outside of a section
```

```stdin
[ok]
[bad name]
---
```

```expected hidden
error: line 2: bad section header
```

```stdin
[s]
k=v
[t]
[s]
---
```

```expected hidden
error: line 4: duplicate section 's'
```

```stdin
[s]
just text
---
```

```expected hidden
error: line 2: expected 'key = value'
```

```stdin
[s]
empty =
neg = -42
flag = maybe
eq = a=b
 spaced key = x y 
---
str s.empty
int s.neg
bool s.flag
str s.eq
str s.spaced key
str s.spaced
float s.neg
int s

bool s.neg
```

```expected hidden
s.empty = 
s.neg = -42
s.flag: 'maybe' is not a bool
s.eq = a=b
bad query 'str s.spaced key'
s.spaced: no key 'spaced' in [s]
bad query 'float s.neg'
bad query 'int s'
s.neg: '-42' is not a bool
```

```checks
must impl\s+(fmt::|std::fmt::)?Display\s+for :: Give the error types Display impls.
```
:::

:::exercise Units that don't mix {hard}
Evaluate sums and differences of quantities with units, in exact integer arithmetic.

**Input:** one expression per line: `NUMBER UNIT` terms joined by `+` or `-`, all tokens separated by spaces, e.g.
`2 km - 300 m + 45 cm`. NUMBER is an `i64` (it may be negative). Units:

| Dimension | Units (value in the base unit) | Base |
| --- | --- | --- |
| length | `mm` (1), `cm` (10), `m` (1000), `km` (1000000) | `mm` |
| time | `ms` (1), `s` (1000), `min` (60000), `h` (3600000) | `ms` |

**Output:** `= VALUE BASE` (the result in the base unit of its dimension), or `error: MESSAGE` for the first problem
found reading left to right:

- `unexpected end of input`: a number, unit or term is missing;
- `bad number 'T'`: a NUMBER token that isn't an `i64`;
- `unknown unit 'T'`;
- `expected + or -, got 'T'`: a token after a complete term that isn't an operator;
- `cannot combine A and B`: adding or subtracting quantities of different dimensions (A is the dimension of the
  result so far, B of the new term: `length` or `time`);
- `overflow`: converting a term to its base unit, or adding/subtracting, overflows an `i64`.

Each term is fully checked (number, unit, conversion) before it's combined with the result so far. Blank lines
are skipped. Use an error enum with `Display` and `?` throughout.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let tokens: Vec<&str> = line.split_whitespace().collect();
        let n: i64 = tokens[0].parse().unwrap();
        println!("= {n} {}", tokens[1]);
    }
}
```

```rust solution
use std::fmt;
use std::io::Read;

#[derive(Clone, Copy, PartialEq)]
enum Dim {
    Length,
    Time,
}

impl fmt::Display for Dim {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Dim::Length => write!(f, "length"),
            Dim::Time => write!(f, "time"),
        }
    }
}

enum CalcError {
    UnexpectedEnd,
    BadNumber(String),
    UnknownUnit(String),
    ExpectedOperator(String),
    Mismatch(Dim, Dim),
    Overflow,
}

impl fmt::Display for CalcError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            CalcError::UnexpectedEnd => write!(f, "unexpected end of input"),
            CalcError::BadNumber(t) => write!(f, "bad number '{t}'"),
            CalcError::UnknownUnit(t) => write!(f, "unknown unit '{t}'"),
            CalcError::ExpectedOperator(t) => write!(f, "expected + or -, got '{t}'"),
            CalcError::Mismatch(a, b) => write!(f, "cannot combine {a} and {b}"),
            CalcError::Overflow => write!(f, "overflow"),
        }
    }
}

fn unit(u: &str) -> Result<(Dim, i64), CalcError> {
    Ok(match u {
        "mm" => (Dim::Length, 1),
        "cm" => (Dim::Length, 10),
        "m" => (Dim::Length, 1000),
        "km" => (Dim::Length, 1_000_000),
        "ms" => (Dim::Time, 1),
        "s" => (Dim::Time, 1000),
        "min" => (Dim::Time, 60_000),
        "h" => (Dim::Time, 3_600_000),
        _ => return Err(CalcError::UnknownUnit(u.to_string())),
    })
}

fn term(tokens: &[&str], i: usize) -> Result<(Dim, i64), CalcError> {
    let num = tokens.get(i).ok_or(CalcError::UnexpectedEnd)?;
    let n: i64 = num.parse().map_err(|_| CalcError::BadNumber(num.to_string()))?;
    let u = tokens.get(i + 1).ok_or(CalcError::UnexpectedEnd)?;
    let (dim, factor) = unit(u)?;
    let value = n.checked_mul(factor).ok_or(CalcError::Overflow)?;
    Ok((dim, value))
}

fn eval(line: &str) -> Result<(Dim, i64), CalcError> {
    let tokens: Vec<&str> = line.split_whitespace().collect();
    let (dim, mut total) = term(&tokens, 0)?;
    let mut i = 2;
    while i < tokens.len() {
        let op = tokens[i];
        if op != "+" && op != "-" {
            return Err(CalcError::ExpectedOperator(op.to_string()));
        }
        let (d, v) = term(&tokens, i + 1)?;
        if d != dim {
            return Err(CalcError::Mismatch(dim, d));
        }
        total = if op == "+" { total.checked_add(v) } else { total.checked_sub(v) }.ok_or(CalcError::Overflow)?;
        i += 3;
    }
    Ok((dim, total))
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        if line.trim().is_empty() {
            continue;
        }
        match eval(line) {
            Ok((Dim::Length, v)) => println!("= {v} mm"),
            Ok((Dim::Time, v)) => println!("= {v} ms"),
            Err(e) => println!("error: {e}"),
        }
    }
}
```

```hint
A function `term(tokens, i) -> Result<(Dim, i64), CalcError>` that reads the number at `i` and the unit at `i + 1`
can use `tokens.get(i).ok_or(CalcError::UnexpectedEnd)?` for missing tokens.
```

```hint
Store the dimension as a small `enum Dim { Length, Time }` with its own `Display`, so the mismatch message is just
`write!(f, "cannot combine {a} and {b}")`.
```

```stdin
2 km - 300 m + 45 cm
1 h + 30 min + 15 s
-5 mm
```

```expected
= 1700450 mm
= 5415000 ms
= -5 mm
```

```stdin
3 m + 2 s
4 m +
4 m 5 cm
x m
7 parsecs
```

```expected
error: cannot combine length and time
error: unexpected end of input
error: expected + or -, got '5'
error: bad number 'x'
error: unknown unit 'parsecs'
```

```stdin
9223372036854775807 km
9223372036854775807 mm + 1 mm
-9223372036854775807 mm - 2 mm
1 s - 1 s
5
2 h - x km
1 m + 2 s + q q

0 km + 0 min
```

```expected hidden
error: overflow
error: overflow
error: overflow
= 0 ms
error: unexpected end of input
error: bad number 'x'
error: cannot combine length and time
error: cannot combine length and time
```

```checks
must enum\s+\w+ :: Model the errors with an enum.
must impl\s+(fmt::|std::fmt::)?Display\s+for :: Give the error type a Display impl.
```
:::

:::exercise Retry policy {hard}
Simulate a client that retries failed operations, retrying only **transient** errors.

**Input:** one operation per line: `NAME OUTCOME...`, where each OUTCOME is the scripted result of one attempt:
`ok`, `timeout`, `refused`, `denied` or `corrupt`. Attempt K uses the K-th outcome; if the script has fewer
outcomes, the extra attempts succeed. Blank lines are skipped.

**Rules:**

- First validate the whole script: an unknown outcome word `X` makes the line print
  `NAME: bad script: unknown outcome 'X'` (the first such word), and nothing is attempted.
- Make up to 3 attempts. Before attempt K (K = 2, 3), wait `100 * 2^(K-2)` ms (100, then 200).
- `timeout` (message `timeout`) and `refused` (`connection refused`) are transient: retry if attempts remain.
- `denied` (`permission denied`) and `corrupt` (`corrupt response`) are permanent: stop immediately.

**Output** for each valid line, where W is the total time waited for that operation:

- `NAME: ok on attempt K (waited W ms)`
- `NAME: failed on attempt K: MESSAGE (waited W ms)` for a permanent error
- `NAME: gave up after 3 attempts, last error: MESSAGE (waited W ms)`

Finally `X ok, Y failed, Z bad scripts, waited T ms total`.

Model the outcomes as an error enum with `Display` and a method `fn is_transient(&self) -> bool`, and make each
attempt return `Result<(), OpError>`.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut ok = 0;
    for line in input.lines() {
        if let Some(name) = line.split_whitespace().next() {
            println!("{name}: ok on attempt 1 (waited 0 ms)");
            ok += 1;
        }
    }
    println!("{ok} ok, 0 failed, 0 bad scripts, waited 0 ms total");
}
```

```rust solution
use std::fmt;
use std::io::Read;

#[derive(Clone, Copy)]
enum OpError {
    Timeout,
    Refused,
    Denied,
    Corrupt,
}

impl OpError {
    fn is_transient(&self) -> bool {
        matches!(self, OpError::Timeout | OpError::Refused)
    }
}

impl fmt::Display for OpError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        let msg = match self {
            OpError::Timeout => "timeout",
            OpError::Refused => "connection refused",
            OpError::Denied => "permission denied",
            OpError::Corrupt => "corrupt response",
        };
        write!(f, "{msg}")
    }
}

fn parse_outcome(word: &str) -> Result<Result<(), OpError>, String> {
    match word {
        "ok" => Ok(Ok(())),
        "timeout" => Ok(Err(OpError::Timeout)),
        "refused" => Ok(Err(OpError::Refused)),
        "denied" => Ok(Err(OpError::Denied)),
        "corrupt" => Ok(Err(OpError::Corrupt)),
        other => Err(format!("unknown outcome '{other}'")),
    }
}

enum Outcome {
    Ok { attempt: u32 },
    Permanent { attempt: u32, error: OpError },
    GaveUp { last: OpError },
}

fn run(script: &[Result<(), OpError>], waited: &mut u64) -> Outcome {
    let mut last = OpError::Timeout;
    for attempt in 1..=3u32 {
        if attempt >= 2 {
            *waited += 100 << (attempt - 2);
        }
        let result = script.get(attempt as usize - 1).copied().unwrap_or(Ok(()));
        match result {
            Ok(()) => return Outcome::Ok { attempt },
            Err(e) if !e.is_transient() => return Outcome::Permanent { attempt, error: e },
            Err(e) => last = e,
        }
    }
    Outcome::GaveUp { last }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let (mut ok, mut failed, mut bad, mut total) = (0, 0, 0, 0u64);
    for line in input.lines() {
        let mut words = line.split_whitespace();
        let Some(name) = words.next() else {
            continue;
        };
        let script: Result<Vec<Result<(), OpError>>, String> = words.map(parse_outcome).collect();
        let script = match script {
            Ok(s) => s,
            Err(e) => {
                println!("{name}: bad script: {e}");
                bad += 1;
                continue;
            }
        };
        let mut waited = 0;
        match run(&script, &mut waited) {
            Outcome::Ok { attempt } => {
                println!("{name}: ok on attempt {attempt} (waited {waited} ms)");
                ok += 1;
            }
            Outcome::Permanent { attempt, error } => {
                println!("{name}: failed on attempt {attempt}: {error} (waited {waited} ms)");
                failed += 1;
            }
            Outcome::GaveUp { last } => {
                println!("{name}: gave up after 3 attempts, last error: {last} (waited {waited} ms)");
                failed += 1;
            }
        }
        total += waited;
    }
    println!("{ok} ok, {failed} failed, {bad} bad scripts, waited {total} ms total");
}
```

```hint
Parse each line's outcomes into a `Vec<Result<(), OpError>>` first: collecting
`words.map(parse_outcome)` into a `Result<Vec<_>, String>` stops at the first unknown word.
```

```hint
The retry loop is three iterations with a `match` on the attempt's result: `Ok` returns success, a permanent `Err`
returns failure, a transient one remembers the error and continues.
```

```stdin
fetch timeout ok
login denied
upload refused timeout refused
```

```expected
fetch: ok on attempt 2 (waited 100 ms)
login: failed on attempt 1: permission denied (waited 0 ms)
upload: gave up after 3 attempts, last error: connection refused (waited 300 ms)
1 ok, 2 failed, 0 bad scripts, waited 400 ms total
```

```stdin
ping
sync timeout timeout
parse refused corrupt ok
x ok explode ok
```

```expected hidden
ping: ok on attempt 1 (waited 0 ms)
sync: ok on attempt 3 (waited 300 ms)
parse: failed on attempt 2: corrupt response (waited 100 ms)
x: bad script: unknown outcome 'explode'
2 ok, 1 failed, 1 bad scripts, waited 400 ms total
```

```stdin

a timeout timeout timeout ok
b refused denied
c ok timeout denied bogus
```

```expected hidden
a: gave up after 3 attempts, last error: timeout (waited 300 ms)
b: failed on attempt 2: permission denied (waited 100 ms)
c: bad script: unknown outcome 'bogus'
0 ok, 2 failed, 1 bad scripts, waited 400 ms total
```

```checks
must fn\s+is_transient :: Classify errors with an is_transient method.
must enum\s+OpError :: Model the failures as an OpError enum.
```
:::

:::exercise Strict timestamps {hard}
Validate timestamps of the form `YYYY-MM-DDTHH:MM:SS` and compute the time between consecutive valid ones.

**Checks**, in this order, each with its error message (numbers in messages are printed without leading zeros):

1. the line (trimmed) is exactly 19 characters: `expected 19 characters, got N` (N counts characters);
2. positions 1-4, 6-7, 9-10, 12-13, 15-16 and 18-19 (1-based columns) are ASCII digits, column 5 and 8 are `-`,
   column 11 is `T`, columns 14 and 17 are `:`: `bad format at column C` for the first column that's wrong;
3. year 1 to 9999: `year Y out of range`;
4. month 1 to 12: `month M out of range`;
5. day 1 to the length of that month (February has 29 days in leap years: divisible by 4, except centuries not
   divisible by 400): `day D out of range for YYYY-MM` (YYYY-MM as written in the input);
6. hour 0-23, minute 0-59, second 0-59: `hour H out of range`, `minute M out of range`, `second S out of range`.

**Output** per non-blank line: `TIMESTAMP: error: MESSAGE`, or `TIMESTAMP: day N of YEAR` (N is the day of the year,
1-based), followed by ` (+S s)` or ` (-S s)` with the signed number of seconds since the **previous valid**
timestamp, if there was one (`+0 s` for no difference). TIMESTAMP is the trimmed line.

Use an error enum with a `Display` impl, and a function returning `Result<Timestamp, TsError>`.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let ts = line.trim();
        if !ts.is_empty() {
            println!("{ts}: day 1 of {}", &ts[..4]);
        }
    }
}
```

```rust solution
use std::fmt;
use std::io::Read;

enum TsError {
    Length(usize),
    Format(usize),
    Year(u32),
    Month(u32),
    Day { day: u32, year_month: String },
    Hour(u32),
    Minute(u32),
    Second(u32),
}

impl fmt::Display for TsError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            TsError::Length(n) => write!(f, "expected 19 characters, got {n}"),
            TsError::Format(c) => write!(f, "bad format at column {c}"),
            TsError::Year(y) => write!(f, "year {y} out of range"),
            TsError::Month(m) => write!(f, "month {m} out of range"),
            TsError::Day { day, year_month } => write!(f, "day {day} out of range for {year_month}"),
            TsError::Hour(h) => write!(f, "hour {h} out of range"),
            TsError::Minute(m) => write!(f, "minute {m} out of range"),
            TsError::Second(s) => write!(f, "second {s} out of range"),
        }
    }
}

struct Timestamp {
    year: i64,
    day_of_year: u32,
    seconds: i64, // since 0001-01-01T00:00:00
}

fn is_leap(y: u32) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

fn month_len(y: u32, m: u32) -> u32 {
    match m {
        2 if is_leap(y) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

fn parse(ts: &str) -> Result<Timestamp, TsError> {
    let n = ts.chars().count();
    if n != 19 {
        return Err(TsError::Length(n));
    }
    let b = ts.as_bytes();
    for (i, &c) in b.iter().enumerate() {
        let ok = match i {
            4 | 7 => c == b'-',
            10 => c == b'T',
            13 | 16 => c == b':',
            _ => c.is_ascii_digit(),
        };
        if !ok {
            return Err(TsError::Format(i + 1));
        }
    }
    let num = |a: usize, z: usize| ts[a..z].parse::<u32>().unwrap_or(0);
    let (y, mo, d, h, mi, s) = (num(0, 4), num(5, 7), num(8, 10), num(11, 13), num(14, 16), num(17, 19));
    if y == 0 {
        return Err(TsError::Year(y));
    }
    if !(1..=12).contains(&mo) {
        return Err(TsError::Month(mo));
    }
    if d == 0 || d > month_len(y, mo) {
        return Err(TsError::Day { day: d, year_month: ts[..7].to_string() });
    }
    if h > 23 {
        return Err(TsError::Hour(h));
    }
    if mi > 59 {
        return Err(TsError::Minute(mi));
    }
    if s > 59 {
        return Err(TsError::Second(s));
    }
    let day_of_year: u32 = (1..mo).map(|m| month_len(y, m)).sum::<u32>() + d;
    let mut days: i64 = 0;
    for year in 1..y {
        days += if is_leap(year) { 366 } else { 365 };
    }
    days += i64::from(day_of_year) - 1;
    let seconds = days * 86_400 + i64::from(h) * 3600 + i64::from(mi) * 60 + i64::from(s);
    Ok(Timestamp { year: i64::from(y), day_of_year, seconds })
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut previous: Option<i64> = None;
    for line in input.lines() {
        let ts = line.trim();
        if ts.is_empty() {
            continue;
        }
        match parse(ts) {
            Err(e) => println!("{ts}: error: {e}"),
            Ok(t) => {
                let diff = match previous {
                    Some(p) => {
                        let d = t.seconds - p;
                        if d >= 0 { format!(" (+{d} s)") } else { format!(" ({d} s)") }
                    }
                    None => String::new(),
                };
                println!("{ts}: day {} of {}{diff}", t.day_of_year, t.year);
                previous = Some(t.seconds);
            }
        }
    }
}
```

```hint
Check the length with `chars().count()` first; after that, every character is known to be one byte of the right
kind, so slicing `&ts[5..7]` is safe.
```

```hint
For differences, convert each timestamp to seconds since a fixed point (for example the start of year 1: sum the
days of all previous years, then of previous months, then add the time of day).
```

```stdin
2024-02-29T12:00:00
2024-03-01T12:00:00
2023-02-29T00:00:00
2024-12-31T23:59:59
```

```expected
2024-02-29T12:00:00: day 60 of 2024
2024-03-01T12:00:00: day 61 of 2024 (+86400 s)
2023-02-29T00:00:00: error: day 29 out of range for 2023-02
2024-12-31T23:59:59: day 366 of 2024 (+26395199 s)
```

```stdin
2024-1-05T00:00:00
2024-01-05 00:00:00
2024-13-01T00:00:00
0000-01-01T00:00:00
2024-06-31T00:00:00
```

```expected
2024-1-05T00:00:00: error: expected 19 characters, got 18
2024-01-05 00:00:00: error: bad format at column 11
2024-13-01T00:00:00: error: month 13 out of range
0000-01-01T00:00:00: error: year 0 out of range
2024-06-31T00:00:00: error: day 31 out of range for 2024-06
```

```stdin
2000-02-29T00:00:00
1900-02-29T00:00:00
2000-03-01T00:00:00
1999-12-31T23:59:59
2000-01-01T24:00:00
2000-01-01T23:60:00
2000-01-01T23:59:60
2000-01-01T23:59:5x
2000-01-01T00:00:00
2000-01-01T00:00:00
x
2000-01-01T00:00:00Z
```

```expected hidden
2000-02-29T00:00:00: day 60 of 2000
1900-02-29T00:00:00: error: day 29 out of range for 1900-02
2000-03-01T00:00:00: day 61 of 2000 (+86400 s)
1999-12-31T23:59:59: day 365 of 1999 (-5184001 s)
2000-01-01T24:00:00: error: hour 24 out of range
2000-01-01T23:60:00: error: minute 60 out of range
2000-01-01T23:59:60: error: second 60 out of range
2000-01-01T23:59:5x: error: bad format at column 19
2000-01-01T00:00:00: day 1 of 2000 (+1 s)
2000-01-01T00:00:00: day 1 of 2000 (+0 s)
x: error: expected 19 characters, got 1
2000-01-01T00:00:00Z: error: expected 19 characters, got 20
```

```checks
must enum\s+TsError|enum\s+\w*Error :: Model the failures with an error enum.
must Result<\s*\w+\s*,\s*\w*Error\s*> :: Parse into a Result with your error type.
```
:::
