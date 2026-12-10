---
title: Robust Input and Error Safety
summary: Parsing untrusted input into typed values at the boundary, fail-fast versus collect-all-errors strategies, collecting iterators into Result, errors with line numbers, and how C++'s basic, strong and nothrow exception-safety guarantees translate to Rust - validate first, then commit, with moves that can't fail.
---

Everything in this module comes together when you read input you don't control: a config file, a CSV export, a
network message, a user's command line. This lesson is about structure: where to check, how to report, and how to
make sure a failure halfway through doesn't leave your data half-updated.

## Parse, don't validate

The most effective habit is to turn text into **typed values** at the boundary, once, and let the rest of the
program work with types that can't be invalid. Compare:

:::compare Checking vs converting
```cpp run
#include <iostream>
#include <string>

// Validation: returns a bool, but the caller keeps the raw string,
// and every later use has to trust that someone checked.
bool is_valid_percent(const std::string& s) {
    if (s.empty() || s.size() > 3) return false;
    for (char c : s) if (c < '0' || c > '9') return false;
    return std::stoi(s) <= 100;
}

void apply_discount(const std::string& percent) {
    std::cout << "discount " << std::stoi(percent) << "%\n"; // re-parses, assumes valid
}

int main() {
    for (std::string s : {"15", "150"}) {
        if (is_valid_percent(s)) apply_discount(s);
        else std::cout << "rejected " << s << '\n';
    }
}
```

```output
discount 15%
rejected 150
```

```rust run
#[derive(Debug, Clone, Copy)]
struct Percent(u8); // invariant: 0..=100

impl Percent {
    fn parse(s: &str) -> Result<Percent, String> {
        match s.parse::<u8>() {
            Ok(n) if n <= 100 => Ok(Percent(n)),
            _ => Err(format!("'{s}' is not a percentage")),
        }
    }
}

fn apply_discount(p: Percent) {
    println!("discount {}%", p.0); // can't receive an invalid value
}

fn main() {
    for s in ["15", "150"] {
        match Percent::parse(s) {
            Ok(p) => apply_discount(p),
            Err(e) => println!("rejected: {e}"),
        }
    }
}
```

```output
discount 15%
rejected: '150' is not a percentage
```
:::

The C++ version separates checking from using, so the knowledge "this string is valid" lives only in the
programmer's head. The Rust version's `apply_discount` takes a `Percent`, and the only way to get one is through
`Percent::parse` (outside its module, where the field is private). The same works in C++ with a class and a
factory function returning `std::optional` or `std::expected`; Rust's `Result` and pattern matching just make it the
path of least resistance.

## Fail fast or collect everything?

Two strategies, and real programs need both:

- **Fail fast**: stop at the first error. Right for a request, a single record, or anything where later errors
  are meaningless after the first.
- **Collect all errors**: keep going and report every problem. Right for a compiler, a linter, or a file a human
  will fix: nobody wants to fix one typo per run.

Iterators make fail-fast one line: collecting an iterator of `Result`s into `Result<Vec<_>, _>` stops at the first
`Err`:

```rust run
fn parse_row(line: &str) -> Result<Vec<i32>, std::num::ParseIntError> {
    line.split(',').map(|f| f.trim().parse::<i32>()).collect()
}

fn main() {
    println!("{:?}", parse_row("1, 2, 3"));
    println!("{:?}", parse_row("1, x, 3, y"));
}
```

```output
Ok([1, 2, 3])
Err(ParseIntError { kind: InvalidDigit })
```

Collecting everything is a loop that keeps both lists:

```rust run
fn main() {
    let input = "10\n20\nabc\n\n-5\n9999999999";
    let mut values = Vec::new();
    let mut errors = Vec::new();
    for (i, line) in input.lines().enumerate() {
        let text = line.trim();
        if text.is_empty() {
            continue;
        }
        match text.parse::<i32>() {
            Ok(v) => values.push(v),
            Err(e) => errors.push(format!("line {}: '{}': {}", i + 1, text, e)),
        }
    }
    println!("values {:?}", values);
    for e in &errors {
        println!("{e}");
    }
}
```

```output
values [10, 20, -5]
line 3: 'abc': invalid digit found in string
line 6: '9999999999': number too large to fit in target type
```

Always include **where** (line, field, byte offset) and **what** (the offending text) in input errors. "invalid
digit found in string" alone sends the user hunting.

## C++ stream pitfalls you leave behind

`std::cin >> x` is convenient and full of traps that `read_to_string` + `parse` avoid:

| `std::cin >> n` | Rust |
| --- | --- |
| on bad input, sets `failbit`, leaves `n` as 0 (C++11), and **every later read fails** until `clear()` | each `parse` is independent |
| leaves the bad characters in the stream; you must `ignore` them | you decide what to skip |
| `"12abc"` reads 12 and leaves `abc` for the next read | `"12abc".parse()` is an error |
| reading an `unsigned` from `"-1"` succeeds with a huge value | `"-1".parse::<u32>()` is an error |
| whitespace handling depends on manipulators (`std::ws`, `noskipws`) | `trim`, `split_whitespace`, explicit |

## Error safety: what's left after a failure?

C++ classifies functions by what they guarantee when an exception passes through them:

- **nothrow**: never fails;
- **strong**: if it fails, the program state is exactly as before (commit-or-rollback);
- **basic**: if it fails, no resources leak and invariants hold, but the state may have changed.

These guarantees exist because exceptions can come from almost any line. Rust has the same concerns with fewer
moving parts:

- Errors are values, returned only where you see a `?` or a `return`. The places where a function can stop early
  are visible, so you can order the code to check first and modify after.
- **Moves can't fail.** No move constructor, no `noexcept` question, no `std::move_if_noexcept`. When a `Vec` grows,
  it moves its elements with a memcpy that can't throw, so there's no fallback to copying.
- Panics (bugs) can still stop a function midway. They unwind and drop everything, so nothing leaks and memory
  stays safe, but a struct you were halfway through updating may be logically inconsistent. That's the basic
  guarantee, and for a bug it's usually enough, since the thread is going down anyway.

The idiom for the strong guarantee is the same in both languages: **do all fallible work first, then commit with
operations that can't fail**.

:::compare Transfer with the strong guarantee
```cpp run
#include <iostream>
#include <map>
#include <stdexcept>
#include <string>

using Accounts = std::map<std::string, long>;

// Basic guarantee only: if the second lookup throws, the first debit already happened.
void transfer_basic(Accounts& acc, const std::string& from, const std::string& to, long amount) {
    acc.at(from) -= amount;   // may throw std::out_of_range
    acc.at(to) += amount;     // may throw too: then `from` was debited for nothing
}

// Strong guarantee: every check first, then only non-throwing operations.
void transfer_strong(Accounts& acc, const std::string& from, const std::string& to, long amount) {
    auto f = acc.find(from), t = acc.find(to);
    if (f == acc.end() || t == acc.end()) throw std::invalid_argument("unknown account");
    if (f->second < amount) throw std::invalid_argument("insufficient funds");
    f->second -= amount;
    t->second += amount;
}

int main() {
    Accounts a{{"ann", 100}, {"bob", 50}};
    try { transfer_basic(a, "ann", "zed", 30); } catch (const std::exception&) {}
    std::cout << "after basic: ann " << a["ann"] << '\n';
    Accounts b{{"ann", 100}, {"bob", 50}};
    try { transfer_strong(b, "ann", "zed", 30); } catch (const std::exception&) {}
    std::cout << "after strong: ann " << b["ann"] << '\n';
}
```

```output
after basic: ann 70
after strong: ann 100
```

```rust run
#[derive(Debug)]
enum TransferError {
    UnknownAccount(String),
    InsufficientFunds { needed: i64, available: i64 },
}

struct Account {
    name: String,
    balance: i64,
}

fn index_of(accounts: &[Account], name: &str) -> Result<usize, TransferError> {
    accounts.iter().position(|a| a.name == name).ok_or(TransferError::UnknownAccount(name.to_string()))
}

fn transfer(accounts: &mut [Account], from: &str, to: &str, amount: i64) -> Result<(), TransferError> {
    // Phase 1: everything that can fail. Nothing is modified yet.
    let f = index_of(accounts, from)?;
    let t = index_of(accounts, to)?;
    if accounts[f].balance < amount {
        return Err(TransferError::InsufficientFunds { needed: amount, available: accounts[f].balance });
    }
    // Phase 2: commit. Nothing below can return early.
    accounts[f].balance -= amount;
    accounts[t].balance += amount;
    Ok(())
}

fn main() {
    let mut acc = vec![
        Account { name: "ann".to_string(), balance: 100 },
        Account { name: "bob".to_string(), balance: 50 },
    ];
    for (from, to, amount) in [("ann", "zed", 30), ("bob", "ann", 80), ("ann", "bob", 30)] {
        match transfer(&mut acc, from, to, amount) {
            Ok(()) => println!("ok"),
            Err(TransferError::UnknownAccount(name)) => println!("unknown account {name}"),
            Err(TransferError::InsufficientFunds { needed, available }) => {
                println!("need {needed}, have {available}")
            }
        }
    }
    for a in &acc {
        println!("{} {}", a.name, a.balance);
    }
}
```

```output
unknown account zed
need 80, have 50
ok
ann 70
bob 80
```
:::

The C++ `transfer_basic` is a realistic bug: `std::map::at` throws on the missing account **after** the debit, and
the money vanishes. Nothing at the call site hints that `at` can throw. In the Rust version, the two-phase
structure is visible: every `?` is above the comment, and everything below it is infallible arithmetic. (With
overflow checks on, `+=` could still panic, which is a bug, not an input error; use `checked_add` if balances can
be huge.)

For larger updates the same idea scales up as **build a new value, then swap it in** (C++'s copy-and-swap): parse
the whole new configuration into a fresh struct with `?` everywhere, and only if that succeeds,
`self.config = new_config;`. An assignment of an owned value can't fail.

:::quiz
`let v: Result<Vec<u8>, _> = ["1", "300", "x"].iter().map(|s| s.parse::<u8>()).collect();` What is `v`?

- [ ] `Ok([1])`
- [x] `Err(...)` for `"300"` (number too large)
- [ ] `Err(...)` for `"x"`
- [ ] `Ok([1, 44])`

Collecting into `Result<Vec<_>, _>` stops at the first `Err`, which is `"300"` (out of range for `u8`). `"x"` is
never parsed.
:::

:::quiz
Which C++ concern has **no** Rust counterpart?

- [ ] Leaving an object logically inconsistent when a function stops halfway
- [x] Whether a type's move constructor is `noexcept`, which decides whether `vector` growth moves or copies
- [ ] Ordering checks before modifications to get commit-or-rollback behavior
- [ ] Reporting which input line caused an error

Rust moves are always a memcpy that can't fail, so `Vec` growth never has to fall back to copying. The other
three are design concerns in any language.
:::

:::exercise Report every bad line {medium}
Validate a list of transactions and report **every** problem, not just the first.

**Input:** lines `DATE,ACCOUNT,AMOUNT` where `DATE` is `YYYY-MM-DD` (4, 2 and 2 digits, month 1-12, day 1-31; no
calendar check), `ACCOUNT` is non-empty, and `AMOUNT` is an `i64` (cents). Fields are trimmed. Blank lines are
skipped.

**Output:** for each invalid line, `line N: REASON`, with the reason for the **first** failing check in this order:
`expected 3 fields, got K`, `bad date 'D'`, `empty account`, `bad amount 'A'`. Then
`K valid, M invalid, total T` where T is the sum of the valid amounts.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut total: i64 = 0;
    for line in input.lines() {
        let f: Vec<&str> = line.split(',').collect();
        total += f[2].trim().parse::<i64>().unwrap();
    }
    println!("total {total}");
}
```

```rust solution
use std::io::Read;

fn valid_date(d: &str) -> bool {
    let parts: Vec<&str> = d.split('-').collect();
    let [y, m, day] = parts.as_slice() else {
        return false;
    };
    let digits = |s: &str, n: usize| s.len() == n && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(y, 4) || !digits(m, 2) || !digits(day, 2) {
        return false;
    }
    let (m, day): (u32, u32) = (m.parse().unwrap_or(0), day.parse().unwrap_or(0));
    (1..=12).contains(&m) && (1..=31).contains(&day)
}

fn check(line: &str) -> Result<i64, String> {
    let f: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
    if f.len() != 3 {
        return Err(format!("expected 3 fields, got {}", f.len()));
    }
    if !valid_date(f[0]) {
        return Err(format!("bad date '{}'", f[0]));
    }
    if f[1].is_empty() {
        return Err("empty account".to_string());
    }
    f[2].parse::<i64>().map_err(|_| format!("bad amount '{}'", f[2]))
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut total: i64 = 0;
    let mut valid = 0;
    let mut invalid = 0;
    for (i, line) in input.lines().enumerate() {
        if line.trim().is_empty() {
            continue;
        }
        match check(line) {
            Ok(amount) => {
                total += amount;
                valid += 1;
            }
            Err(reason) => {
                println!("line {}: {reason}", i + 1);
                invalid += 1;
            }
        }
    }
    println!("{valid} valid, {invalid} invalid, total {total}");
}
```

```hint
Write `fn check(line: &str) -> Result<i64, String>` that fails fast **within** a line, and call it from a loop
that keeps going **across** lines.
```

```stdin
2024-01-15,cash,1250
2024-13-01,cash,100
2024-02-03,,5
2024-02-03,card,ten
```

```expected
line 2: bad date '2024-13-01'
line 3: empty account
line 4: bad amount 'ten'
1 valid, 3 invalid, total 1250
```

```stdin
2024-1-05,a,1

 2023-12-31 , rent , -90000
x
2024-06-30,a,1,2
2024-06-00,a,1
2024-06-31,b,10
```

```expected hidden
line 1: bad date '2024-1-05'
line 4: expected 3 fields, got 1
line 5: expected 3 fields, got 4
line 6: bad date '2024-06-00'
2 valid, 4 invalid, total -89990
```

```checks
mustnot parse(::<\w+>)?\(\)\s*\.unwrap\(\) :: Report bad amounts instead of unwrapping.
```
:::

:::exercise Fail fast with collect {medium}
Each line is a comma-separated list of `i32` values. For each line, either print the sum of all values (as an
`i64`) or the **first** problem, as `field N: 'TEXT' is not a number` (N counts fields from 1; TEXT is trimmed).

Use `.map(...).collect::<Result<Vec<_>, _>>()` to stop at the first bad field. A blank line is a single empty
field (and so an error).

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let mut sum: i64 = 0;
        for f in line.split(',') {
            sum += f.trim().parse::<i64>().unwrap_or(0);
        }
        println!("sum {sum}");
    }
}
```

```rust solution
use std::io::Read;

fn parse_fields(line: &str) -> Result<Vec<i32>, String> {
    line.split(',')
        .enumerate()
        .map(|(i, f)| {
            let f = f.trim();
            f.parse::<i32>().map_err(|_| format!("field {}: '{}' is not a number", i + 1, f))
        })
        .collect()
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        match parse_fields(line) {
            Ok(values) => println!("sum {}", values.iter().map(|&v| i64::from(v)).sum::<i64>()),
            Err(e) => println!("{e}"),
        }
    }
}
```

```hint
`line.split(',').enumerate().map(|(i, f)| f.trim().parse::<i32>().map_err(|_| ...))` yields
`Result<i32, String>` items; `.collect()` into `Result<Vec<i32>, String>` stops at the first error.
```

```hint
Sum as `i64`: the sum of many `i32` values can overflow an `i32`.
```

```stdin
1, 2, 3
4,five,6,seven
```

```expected
sum 6
field 2: 'five' is not a number
```

```stdin
2147483647,2147483647

-1
1,,2
```

```expected hidden
sum 4294967294
field 1: '' is not a number
sum -1
field 2: '' is not a number
```

```checks
must collect :: Collect the parsed fields into a Result.
must Result<Vec<i32> :: Collect into Result<Vec<i32>, ...>.
```
:::

:::exercise All-or-nothing batches {hard}
Process batches of bank transfers with the **strong guarantee**: a batch is applied completely or not at all.

**Input:** the first line lists the accounts as `NAME=BALANCE` pairs separated by spaces (balances are `i64`).
Then come batches: each batch is a sequence of lines `transfer FROM TO AMOUNT`, ended by a line `commit`. Lines
after the last `commit` are an unfinished batch and are discarded without output.

**Rules for a transfer:** both accounts must exist (`unknown account NAME`, checking FROM first), `AMOUNT` must be a
positive integer (`bad amount 'TEXT'`), FROM must not equal TO (`self transfer`), and FROM must have enough money
**at that point in the batch** (`insufficient funds in NAME`), counting the earlier transfers of the same batch.

**Output:** at each `commit`, either `batch N committed (K transfers)` or `batch N rolled back: transfer I: REASON`
(N counts batches from 1, I counts transfers within the batch from 1, REASON is the first failure). After the
last line, print every account as `NAME BALANCE` in the order of the first line.

Apply each batch to a **copy** of the balances and replace the real ones only if the whole batch succeeds.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let accounts: Vec<(String, i64)> = lines
        .next()
        .unwrap_or("")
        .split_whitespace()
        .filter_map(|p| p.split_once('='))
        .map(|(n, b)| (n.to_string(), b.parse().unwrap()))
        .collect();
    for (name, balance) in &accounts {
        println!("{name} {balance}");
    }
}
```

```rust solution
use std::io::Read;

fn apply(balances: &mut [(String, i64)], line: &str) -> Result<(), String> {
    let words: Vec<&str> = line.split_whitespace().collect();
    let [_, from, to, amount] = words.as_slice() else {
        return Err("malformed transfer".to_string());
    };
    let find = |name: &str| balances.iter().position(|(n, _)| n == name);
    let f = find(from).ok_or(format!("unknown account {from}"))?;
    let t = find(to).ok_or(format!("unknown account {to}"))?;
    let amount: i64 = match amount.parse::<i64>() {
        Ok(a) if a > 0 => a,
        _ => return Err(format!("bad amount '{amount}'")),
    };
    if f == t {
        return Err("self transfer".to_string());
    }
    if balances[f].1 < amount {
        return Err(format!("insufficient funds in {from}"));
    }
    balances[f].1 -= amount;
    balances[t].1 += amount;
    Ok(())
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let mut accounts: Vec<(String, i64)> = lines
        .next()
        .unwrap_or("")
        .split_whitespace()
        .filter_map(|p| p.split_once('='))
        .filter_map(|(n, b)| b.parse().ok().map(|b| (n.to_string(), b)))
        .collect();
    let mut batch: Vec<&str> = Vec::new();
    let mut batch_no = 0;
    for line in lines {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if line != "commit" {
            batch.push(line);
            continue;
        }
        batch_no += 1;
        let mut scratch = accounts.clone();
        let mut failure = None;
        for (i, t) in batch.iter().enumerate() {
            if let Err(reason) = apply(&mut scratch, t) {
                failure = Some((i + 1, reason));
                break;
            }
        }
        match failure {
            None => {
                println!("batch {batch_no} committed ({} transfers)", batch.len());
                accounts = scratch;
            }
            Some((i, reason)) => println!("batch {batch_no} rolled back: transfer {i}: {reason}"),
        }
        batch.clear();
    }
    for (name, balance) in &accounts {
        println!("{name} {balance}");
    }
}
```

```hint
`let mut scratch = accounts.clone();` then apply each transfer of the batch to `scratch` with a function returning
`Result<(), String>`. On success, `accounts = scratch;` commits (an assignment that can't fail). On failure, just
drop `scratch`.
```

```hint
Keep the account list as a `Vec<(String, i64)>` so the output order is the input order.
```

```stdin
ann=100 bob=50 cy=0
transfer ann bob 30
transfer bob cy 80
commit
transfer cy ann 10
transfer ann cy 500
commit
```

```expected
batch 1 committed (2 transfers)
batch 2 rolled back: transfer 2: insufficient funds in ann
ann 70
bob 0
cy 80
```

```stdin
a=10 b=10
transfer a b 5
transfer a zz 1
commit
transfer a b 0
commit
transfer b b 1
commit
transfer a b x
commit
commit
transfer a b 10
```

```expected hidden
batch 1 rolled back: transfer 2: unknown account zz
batch 2 rolled back: transfer 1: bad amount '0'
batch 3 rolled back: transfer 1: self transfer
batch 4 rolled back: transfer 1: bad amount 'x'
batch 5 committed (0 transfers)
a 10
b 10
```

```stdin
x=5 y=0 z=0
transfer x y 5
transfer y z 5
transfer z x 5
transfer x y 5
transfer y z 5
commit
transfer q x 1
commit
transfer y q 1
commit
```

```expected hidden
batch 1 committed (5 transfers)
batch 2 rolled back: transfer 1: unknown account q
batch 3 rolled back: transfer 1: unknown account q
x 0
y 0
z 5
```

```checks
must \.clone\(\) :: Apply each batch to a copy of the balances.
must Result<\(\),\s*String> :: Report a failed transfer with Result<(), String>.
```
:::
