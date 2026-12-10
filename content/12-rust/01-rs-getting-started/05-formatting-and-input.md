---
title: Formatting Output and Reading Input
summary: println!, format! and friends next to iostream and std::format, Display versus Debug, width, alignment, precision and radix specifiers, how floats print, reading stdin with read_line, read_to_string and lines, and parsing numbers with real error handling instead of failbits.
---

## The formatting macros

Rust's formatting looks like C++20's `std::format`, because both descend from Python's format strings. The
difference is that Rust checks the format string against its arguments **at compile time**, for every
macro:

| Macro | Does | C++ |
| --- | --- | --- |
| `println!(...)` / `print!(...)` | write to stdout, with / without a newline | `std::cout << std::format(...)`, C++23 `std::println` |
| `eprintln!(...)` / `eprint!(...)` | write to stderr | `std::cerr << ...` |
| `format!(...)` | build a `String` | `std::format(...)` |
| `write!(dest, ...)` / `writeln!(dest, ...)` | write to any writer (a locked stdout, a `String`) | `std::format_to(...)` |

:::compare Same output, three ways
```cpp run
#include <format>
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::string item = "widget";
    int qty = 7;
    double price = 3.5;
    std::cout << std::left << std::setw(8) << item << std::right << std::setw(4) << qty
              << std::fixed << std::setprecision(2) << std::setw(8) << price * qty << '\n';
    std::cout << std::format("{:<8}{:>4}{:>8.2f}\n", item, qty, price * qty);
}
```

```output
widget     7   24.50
widget     7   24.50
```

```rust run
fn main() {
    let item = "widget";
    let qty = 7;
    let price = 3.5;
    let total = price * qty as f64;
    println!("{:<8}{:>4}{:>8.2}", item, qty, total);
    println!("{item:<8}{qty:>4}{total:>8.2}");
}
```

```output
widget     7   24.50
widget     7   24.50
```
:::

The iostream manipulators are **sticky** (`std::fixed` stays on for every later double on that stream), which
is a classic source of bugs. Format specifiers apply to one argument only. Rust has no `f` type letter: any
float with a precision prints in fixed notation.

Arguments can be referenced in several ways:

```rust run
fn main() {
    let name = "Ada";
    let year = 1815;
    println!("{} was born in {}", name, year);       // positional, in order
    println!("{0} {1}, {0} {1}", name, year);         // by index
    println!("{name} was born in {year}");            // captured identifiers
    println!("{who} at {age}", who = name, age = 36); // named arguments
    println!("{{braces}} are doubled");               // literal { and }
}
```

```output
Ada was born in 1815
Ada 1815, Ada 1815
Ada was born in 1815
Ada at 36
{braces} are doubled
```

Inline capture (`{name}`) only accepts a plain identifier, not an expression: `{v.len()}` and `{x + 1}` are
compile errors. Pass those as arguments: `println!("{}", v.len())`.

## Display and Debug

`{}` uses the type's **`Display`** formatting, meant for users. `{:?}` uses **`Debug`**, meant for programmers.
Numbers and strings implement both; collections, `Option` and tuples implement only `Debug`, because there's
no single obvious user-facing form for them:

```rust run
fn main() {
    let v = vec![1, 2, 3];
    let pair = ("x", 2.0);
    let maybe: Option<i32> = None;
    println!("{:?} {:?} {:?}", v, pair, maybe);
    println!("{:?} vs {}", "quoted", "plain");
    println!("{:#?}", pair); // pretty-printed Debug: one field per line
}
```

```output
[1, 2, 3] ("x", 2.0) None
"quoted" vs plain
(
    "x",
    2.0,
)
```

`println!("{}", v)` with a `Vec` is a compile error: `` `Vec<{integer}>` doesn't implement `std::fmt::Display` ``.
In C++, `std::cout << v` is an error too (before C++23's range formatting with `std::format`). Your own types
get `Debug` with one line, `#[derive(Debug)]`, and `Display` by implementing it (Module 3).

## Format specifiers

The part after `:` is `[[fill]align][sign][#][0][width][.precision][type]`:

| Spec | Meaning | Example | Result |
| --- | --- | --- | --- |
| `{:>6}` `{:<6}` `{:^6}` | right / left / center in width 6 | `{:^6}` with `"ab"` | `"  ab  "` |
| `{:*^7}` | fill character `*` | `{:*^7}` with `"c"` | `"***c***"` |
| `{:06}` | zero-pad to width 6 | `{:06}` with `-42` | `"-00042"` |
| `{:.3}` | precision: digits after the point | `{:.3}` with `3.14159` | `"3.142"` |
| `{:+}` | always print the sign | `{:+}` with `5` | `"+5"` |
| `{:x}` `{:X}` `{:o}` `{:b}` | hex, upper hex, octal, binary | `{:b}` with `5` | `"101"` |
| `{:#x}` `{:#b}` | with a `0x` / `0b` prefix | `{:#x}` with `255` | `"0xff"` |
| `{:08x}` | zero-padded hex | `{:08x}` with `255` | `"000000ff"` |
| `{:e}` | scientific | `{:e}` with `1234.5` | `"1.2345e3"` |
| `{:>w$}` `{:.p$}` | width / precision from a variable | `{:>w$}` with `w = 5` | `"    x"` |

Strings are left-aligned by default and numbers right-aligned, just like `std::format`.

## How floats print

:::compare Default float output
```cpp run
#include <iostream>

int main() {
    std::cout << 0.1 + 0.2 << ' ' << 1.0 << ' ' << 2.5 << ' ' << 1e21 << '\n';
}
```

```output
0.3 1 2.5 1e+21
```

```rust run
fn main() {
    println!("{} {} {} {}", 0.1 + 0.2, 1.0, 2.5, 1e21);
    println!("{:?} {:?}", 1.0, 0.5);
}
```

```output
0.30000000000000004 1 2.5 1000000000000000000000
1.0 0.5
```
:::

`std::cout` defaults to 6 significant digits, which hides the representation error in `0.1 + 0.2`. Rust's
`{}` prints the **shortest decimal that round-trips** to the exact same `f64`, never in scientific notation,
so it shows the error (`std::format("{}", x)` does the same shortest round-trip, but may choose exponent
notation). `{:?}` always keeps a `.0` so a float doesn't look like an integer. For human output, choose a
precision: `{:.2}`.

> **Pitfall:** With a precision, both languages round correctly from the exact binary value, so `{:.1}` of
> `0.25` and `0.35` can differ from what decimal intuition says (`0.35` is stored as `0.34999...`). When output
> must match exactly, prefer integer arithmetic (cents, not dollars).

## Reading standard input

There's no `std::cin >> x`. You read **text** and then parse it. The three common ways:

```rust
use std::io::Read; // needed for read_to_string

// 1. one line at a time; the String keeps its '\n'; returns Ok(0) at end of input
let mut line = String::new();
let bytes = std::io::stdin().read_line(&mut line).unwrap();

// 2. everything at once, then split it however you like
let mut input = String::new();
std::io::stdin().read_to_string(&mut input).unwrap();

// 3. an iterator over lines (without their '\n'), each a Result<String, io::Error>
for line in std::io::stdin().lines() {
    let line = line.unwrap();
}
```

The `.unwrap()` calls are there because I/O can fail (invalid UTF-8, a closed pipe), so each of these returns
a `Result`. `unwrap()` means "give me the value, or panic if it's an error". For reading stdin in a small
program that's a reasonable choice; Module 4 shows when it isn't.

`read_to_string` is what most exercises here use: input is small, and having it all as one `&str` lets you
use `lines()` and `split_whitespace()` freely.

## Parsing with error handling

:::compare Reading numbers, skipping bad ones
```cpp run
#include <charconv>
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::istringstream in("12 x7 -3 99999999999 8");
    std::string tok;
    long total = 0;
    while (in >> tok) {
        int value = 0;
        auto [end, ec] = std::from_chars(tok.data(), tok.data() + tok.size(), value);
        if (ec != std::errc{} || end != tok.data() + tok.size()) {
            std::cout << "skipping " << tok << '\n';
            continue;
        }
        total += value;
    }
    std::cout << "total " << total << '\n';
}
```

```output
skipping x7
skipping 99999999999
total 17
```

```rust run
fn main() {
    let input = "12 x7 -3 99999999999 8";
    let mut total: i64 = 0;
    for tok in input.split_whitespace() {
        match tok.parse::<i32>() {
            Ok(value) => total += i64::from(value),
            Err(e) => println!("skipping {tok} ({e})"),
        }
    }
    println!("total {total}");
}
```

```output
skipping x7 (invalid digit found in string)
skipping 99999999999 (number too large to fit in target type)
total 17
```
:::

C++ gives you several half-tools: `std::cin >> n` sets a failbit you must remember to check (and leaves the bad
input in the stream), `std::stoi` throws and accepts trailing garbage (`"12abc"` parses as 12), and
`std::from_chars` is precise but verbose. Rust has one: `str::parse::<T>()`, which returns a `Result` that
you **can't** accidentally ignore, accepts the whole string or nothing (no trailing garbage, no leading
whitespace: `trim()` first), and reports what went wrong.

The target type comes from a turbofish (`parse::<i32>()`) or from context (`let n: i32 = s.parse()...`).

## Fast output

`println!` locks stdout on each call, and stdout is line-buffered. For thousands of lines, lock once and use
`writeln!`, the equivalent of `std::ios::sync_with_stdio(false)` plus `'\n'` instead of `std::endl`:

```rust run
use std::io::Write;

fn main() {
    let stdout = std::io::stdout();
    let mut out = std::io::BufWriter::new(stdout.lock());
    for i in 1..=3 {
        writeln!(out, "line {i}").unwrap();
    }
}
```

```output
line 1
line 2
line 3
```

`writeln!` returns a `Result` (writing can fail), and ignoring a `Result` is a warning, hence the `.unwrap()`.
The `BufWriter` flushes when it's dropped at the end of `main`.

:::quiz
What does `"  42".parse::<i32>()` return?

- [ ] `Ok(42)`
- [x] `Err(...)` because of the leading spaces
- [ ] `Ok(0)`
- [ ] It panics

`parse` accepts the whole string or fails. Leading or trailing whitespace (including the `'\n'` that
`read_line` keeps) is an `InvalidDigit` error. Call `.trim()` first.
:::

:::quiz
Which of these lines fail to compile?

```rust
let v = vec![1, 2];
let n = 5;
println!("{n:>4}");          // A
println!("{v}");             // B
println!("{}", n + 1);       // C
println!("{n + 1}");         // D
println!("{:?}", v);         // E
```

- [ ] A
- [x] B
- [ ] C
- [x] D
- [ ] E

B: `Vec` has no `Display` (use `{:?}`). D: inline capture takes only an identifier, not an expression. A, C and
E are fine.
:::

:::exercise Port the receipt printer {easy}
Port this C++ program to Rust using format specifiers. Prices are in **cents** to avoid floating-point
rounding.

```cpp
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::string name;
    long qty, cents;
    long grand = 0;
    while (std::cin >> name >> qty >> cents) {
        long line = qty * cents;
        grand += line;
        std::cout << std::left << std::setw(12) << name << std::right << std::setw(4) << qty
                  << std::setw(8) << line / 100 << '.' << std::setfill('0') << std::setw(2) << line % 100
                  << std::setfill(' ') << '\n';
    }
    std::cout << std::left << std::setw(16) << "TOTAL" << std::right << std::setw(8) << grand / 100 << '.'
              << std::setfill('0') << std::setw(2) << grand % 100 << '\n';
}
```

**Input:** lines `NAME QTY CENTS` (non-negative integers). **Output:** one line per item: name left-aligned in
12 columns, quantity right-aligned in 4, then whole currency units right-aligned in 8, a `.`, and the cents as
2 digits; then the `TOTAL` line (label left-aligned in 16).

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() != 3 {
            continue;
        }
        let name = parts[0];
        let qty: u64 = parts[1].parse().unwrap();
        let cents: u64 = parts[2].parse().unwrap();
        println!("{name} {qty} {cents}");
    }
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut grand = 0;
    for line in input.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() != 3 {
            continue;
        }
        let name = parts[0];
        let qty: u64 = parts[1].parse().unwrap();
        let cents: u64 = parts[2].parse().unwrap();
        let total = qty * cents;
        grand += total;
        println!("{:<12}{:>4}{:>8}.{:02}", name, qty, total / 100, total % 100);
    }
    println!("{:<16}{:>8}.{:02}", "TOTAL", grand / 100, grand % 100);
}
```

```hint
`{:02}` zero-pads to two digits: `5` prints as `05`.
```

```stdin
coffee 2 350
bagel 1 1205
```

```expected
coffee         2       7.00
bagel          1      12.05
TOTAL                 19.05
```

```stdin
```

```expected
TOTAL                  0.00
```

```stdin
gum 10 9
espresso_beans 3 129999
```

```expected hidden
gum           10       0.90
espresso_beans   3    3899.97
TOTAL               3900.87
```
:::

:::exercise Robust sum {medium}
Each line of input should contain one integer (`i64`), possibly with surrounding spaces. Blank lines are
skipped silently. Any other line is invalid.

**Output:** for each invalid line, `line N: cannot parse "TEXT"` where `N` counts from 1 over all lines
(blank ones included) and `TEXT` is the line trimmed. Then `sum S (K valid, M invalid)`.

Handle the parse error with `match`; don't unwrap the result of `parse`.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut sum: i64 = 0;
    for line in input.lines() {
        let n: i64 = line.trim().parse().unwrap();
        sum += n;
    }
    println!("sum {sum}");
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut sum: i64 = 0;
    let mut valid = 0;
    let mut invalid = 0;
    for (i, line) in input.lines().enumerate() {
        let text = line.trim();
        if text.is_empty() {
            continue;
        }
        match text.parse::<i64>() {
            Ok(n) => {
                sum += n;
                valid += 1;
            }
            Err(_) => {
                println!("line {}: cannot parse \"{}\"", i + 1, text);
                invalid += 1;
            }
        }
    }
    println!("sum {sum} ({valid} valid, {invalid} invalid)");
}
```

```hint
`input.lines().enumerate()` gives `(index, line)` pairs with the index starting at 0.
```

```hint
Inside a format string, write a literal `"` as `\"`.
```

```stdin
10
 20
abc
-5
```

```expected
line 3: cannot parse "abc"
sum 25 (3 valid, 1 invalid)
```

```stdin

12x

+7
9223372036854775808
```

```expected hidden
line 2: cannot parse "12x"
line 5: cannot parse "9223372036854775808"
sum 7 (1 valid, 2 invalid)
```

```stdin
```

```expected hidden
sum 0 (0 valid, 0 invalid)
```

```checks
must \bmatch\b :: Handle the parse result with match.
mustnot parse(::<\w+>)?\(\)\s*\.unwrap\(\) :: Handle the parse error instead of unwrapping it.
```
:::

:::exercise Hex dump {hard}
Write a minimal `xxd`-style hex dump of the raw bytes of standard input (read it with `read_to_string`; the
input is valid UTF-8 text, but dump its **bytes**, including newlines between lines). Remove trailing
whitespace at the very end of the input first, with `input.trim_end()`, so it doesn't matter whether the
input ends with a newline.

**Output:** 16 bytes per line. Each line is:

- the offset of its first byte as 8 lowercase hex digits, then `:`;
- for each of the 16 positions, a space and the byte as 2 lowercase hex digits; on the last line, positions
  past the end are three spaces each, so the columns line up;
- two spaces, then the bytes as characters: bytes 0x20 to 0x7e as themselves, every other byte as `.`.

Empty input prints nothing.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let bytes = input.as_bytes();
    println!("{} bytes", bytes.len());
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let bytes = input.trim_end().as_bytes();
    let mut offset = 0;
    while offset < bytes.len() {
        let end = (offset + 16).min(bytes.len());
        let mut line = format!("{:08x}:", offset);
        for i in offset..offset + 16 {
            if i < end {
                line += &format!(" {:02x}", bytes[i]);
            } else {
                line += "   ";
            }
        }
        line += "  ";
        for &b in &bytes[offset..end] {
            line.push(if (0x20..=0x7e).contains(&b) { b as char } else { '.' });
        }
        println!("{line}");
        offset += 16;
    }
}
```

```hint
`input.as_bytes()` gives the bytes as a `&[u8]`. `format!` builds a `String`, and `s += &other` appends.
```

```hint
A `u8` in the printable range converts to a `char` with `b as char`.
```

```stdin
Hello, Rust!
```

```expected
00000000: 48 65 6c 6c 6f 2c 20 52 75 73 74 21              Hello, Rust!
```

```stdin
0123456789abcdef
```

```expected
00000000: 30 31 32 33 34 35 36 37 38 39 61 62 63 64 65 66  0123456789abcdef
```

```stdin
tab	and ~tilde~
line two
```

```expected hidden
00000000: 74 61 62 09 61 6e 64 20 7e 74 69 6c 64 65 7e 0a  tab.and ~tilde~.
00000010: 6c 69 6e 65 20 74 77 6f                          line two
```
:::
