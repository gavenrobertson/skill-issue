---
title: "Structs, Enums and Patterns: Challenges"
summary: Hard problems built on algebraic data types - an expression tree parsed from prefix notation, a parser for a small JSON subset into a recursive enum, a library loan system with Option fields, and a poker hand classifier driven by slice patterns and derived ordering.
---

Each of these is a classic C++ exercise in disguise: a recursive `std::variant`, a class with nullable members,
a pile of `if`s over sorted counts. Write them the Rust way: model the data so invalid states can't exist, then let
`match` do the case analysis.

## Warm-up: predict the output

:::quiz
What does this print? (It compiles, with warnings.)

```rust
const LIMIT: i32 = 10;

fn main() {
    let max = 3;
    for x in [3, 10, 7] {
        let s = match x {
            LIMIT => "limit",
            max => "max?",
        };
        print!("{s} ");
    }
}
```

- [ ] `max? limit limit`
- [x] `max? limit max?`
- [ ] `limit limit max?`
- [ ] `max? max? max?`

`LIMIT` is a constant, so that arm compares `x` with 10. `max` in a pattern is a **new binding** that matches
anything; it has nothing to do with the outer `max` (both get "unused variable" warnings). So 3 and 7 print
`max?`, and 10 prints `limit`.
:::

:::quiz
What does this print?

```rust
enum T {
    A(i32),
    B { v: Option<i32> },
}

fn main() {
    let items = [T::A(1), T::B { v: None }, T::B { v: Some(5) }, T::A(-2)];
    let mut total = 0;
    for it in &items {
        total += match it {
            T::A(n) if *n > 0 => *n,
            T::A(_) => 100,
            T::B { v: Some(n) } => n * 10,
            T::B { v: None } => 0,
        };
    }
    println!("{total}");
}
```

- [ ] `49`
- [x] `151`
- [ ] `51`
- [ ] It doesn't compile: `n * 10` multiplies a reference

`A(1)` adds 1; `B { v: None }` adds 0; `B { v: Some(5) }` adds 50 (arithmetic works on `&i32`); `A(-2)` fails the
guard and falls to `A(_)`, adding 100.
:::

## Problems

:::exercise Prefix expression trees {hard}
Parse expressions written in **prefix (Polish) notation** into a tree, print them in infix form, and evaluate
them.

**Grammar** (tokens are separated by whitespace):

- an `i64` literal (`42`, `-7`) is an expression;
- `neg E` is the negation of expression `E`;
- `+ A B`, `- A B`, `* A B`, `/ A B` apply the operator to expressions `A` and `B`.

Represent expressions with an enum such as
`enum Expr { Num(i64), Neg(Box<Expr>), Bin(Op, Box<Expr>, Box<Expr>) }`.

**Output**, one line per non-blank input line:

- if the line doesn't parse: `parse error: unexpected end` (tokens ran out), `parse error: unexpected token 'T'`
  (a token that is neither a number, `neg` nor an operator), or `parse error: trailing tokens` (a complete
  expression followed by more tokens); report the first problem found while reading left to right;
- otherwise `INFIX = VALUE`, where INFIX prints a number as itself, `neg E` as `-` followed by E's infix form, and
  a binary operation as `(A op B)` with single spaces; VALUE is the result with `i64` arithmetic (`/` truncates),
  or `error: division by zero` / `error: overflow`. Evaluate the left operand before the right, and report the
  first error.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let tokens: Vec<&str> = line.split_whitespace().collect();
        println!("{} tokens", tokens.len());
    }
}
```

```rust solution
use std::io::Read;

#[derive(Clone, Copy)]
enum Op {
    Add,
    Sub,
    Mul,
    Div,
}

enum Expr {
    Num(i64),
    Neg(Box<Expr>),
    Bin(Op, Box<Expr>, Box<Expr>),
}

enum EvalError {
    DivByZero,
    Overflow,
}

fn parse(tokens: &[&str], pos: &mut usize) -> Result<Expr, String> {
    let Some(&tok) = tokens.get(*pos) else {
        return Err("unexpected end".to_string());
    };
    *pos += 1;
    let op = match tok {
        "+" => Op::Add,
        "-" => Op::Sub,
        "*" => Op::Mul,
        "/" => Op::Div,
        "neg" => {
            let inner = parse(tokens, pos)?;
            return Ok(Expr::Neg(Box::new(inner)));
        }
        _ => {
            return match tok.parse::<i64>() {
                Ok(n) => Ok(Expr::Num(n)),
                Err(_) => Err(format!("unexpected token '{tok}'")),
            };
        }
    };
    let left = parse(tokens, pos)?;
    let right = parse(tokens, pos)?;
    Ok(Expr::Bin(op, Box::new(left), Box::new(right)))
}

fn infix(e: &Expr) -> String {
    match e {
        Expr::Num(n) => n.to_string(),
        Expr::Neg(inner) => format!("-{}", infix(inner)),
        Expr::Bin(op, l, r) => {
            let sym = match op {
                Op::Add => "+",
                Op::Sub => "-",
                Op::Mul => "*",
                Op::Div => "/",
            };
            format!("({} {} {})", infix(l), sym, infix(r))
        }
    }
}

fn eval(e: &Expr) -> Result<i64, EvalError> {
    match e {
        Expr::Num(n) => Ok(*n),
        Expr::Neg(inner) => eval(inner)?.checked_neg().ok_or(EvalError::Overflow),
        Expr::Bin(op, l, r) => {
            let a = eval(l)?;
            let b = eval(r)?;
            let result = match op {
                Op::Add => a.checked_add(b),
                Op::Sub => a.checked_sub(b),
                Op::Mul => a.checked_mul(b),
                Op::Div if b == 0 => return Err(EvalError::DivByZero),
                Op::Div => a.checked_div(b),
            };
            result.ok_or(EvalError::Overflow)
        }
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.is_empty() {
            continue;
        }
        let mut pos = 0;
        let expr = match parse(&tokens, &mut pos) {
            Ok(e) if pos == tokens.len() => e,
            Ok(_) => {
                println!("parse error: trailing tokens");
                continue;
            }
            Err(msg) => {
                println!("parse error: {msg}");
                continue;
            }
        };
        match eval(&expr) {
            Ok(v) => println!("{} = {v}", infix(&expr)),
            Err(EvalError::DivByZero) => println!("{} = error: division by zero", infix(&expr)),
            Err(EvalError::Overflow) => println!("{} = error: overflow", infix(&expr)),
        }
    }
}
```

```hint
A recursive parser that takes the token slice and a `&mut usize` position is the simplest design: read one token;
a number is done; `neg` parses one sub-expression; an operator parses two.
```

```hint
Recursive enums need indirection: `Box<Expr>`. `Box::new(e)` allocates, and `&Box<Expr>` auto-derefs to `&Expr`
when you recurse.
```

```hint
`a.checked_div(b)` returns `None` for both `b == 0` and `i64::MIN / -1`, so check for zero first to report the right
error.
```

```stdin
+ 1 * 2 3
neg - 10 4
/ 7 -2
```

```expected
(1 + (2 * 3)) = 7
-(10 - 4) = -6
(7 / -2) = -3
```

```stdin
/ 1 - 2 2
* 9223372036854775807 2
+ 1
+ 1 2 3
+ x 2
```

```expected
(1 / (2 - 2)) = error: division by zero
(9223372036854775807 * 2) = error: overflow
parse error: unexpected end
parse error: trailing tokens
parse error: unexpected token 'x'
```

```stdin
42
neg -9223372036854775808
neg neg 5
/ -9223372036854775808 -1
+ / 1 0 * 9223372036854775807 9

- 3 neg 4
* + 1 ? 3
```

```expected hidden
42 = 42
--9223372036854775808 = error: overflow
--5 = 5
(-9223372036854775808 / -1) = error: overflow
((1 / 0) + (9223372036854775807 * 9)) = error: division by zero
(3 - -4) = 7
parse error: unexpected token '?'
```

```checks
must enum\s+Expr :: Represent expressions with an enum.
must Box<Expr> :: Recursive variants need Box<Expr>.
```
:::

:::exercise Mini JSON values {hard}
Parse a small subset of JSON into a recursive enum and print it back in canonical form.

**Values:** `null`, `true`, `false`, integers (an optional `-` followed by one or more digits, fitting in `i64`),
strings (`"` ... `"`, any characters except `"`, no escapes), and arrays (`[` values separated by `,` `]`, possibly
empty). Spaces may appear before and after any value, comma or bracket.

Represent values as

```rust
enum Value {
    Null,
    Bool(bool),
    Num(i64),
    Str(String),
    Array(Vec<Value>),
}
```

(a `Vec` breaks the recursion, so no `Box` is needed).

**Output**, one line per non-blank input line:

- if the whole line is one valid value: its canonical form (no spaces at all outside strings; strings in quotes),
  then ` depth D, N values`, where the depth of a non-array is 0, the depth of an array is 1 plus the largest depth
  among its elements (0 for an empty array, so `[]` has depth 1), and N counts every value including arrays and
  nested ones;
- otherwise `error at byte K`, where K is the byte offset at which parsing failed: the position of the first
  unexpected character, the line's length if the input ended too early, or the start of an integer that doesn't fit
  in `i64`. Anything other than spaces after a complete value is an error at its position.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        println!("{}", line.replace(' ', ""));
    }
}
```

```rust solution
use std::io::Read;

enum Value {
    Null,
    Bool(bool),
    Num(i64),
    Str(String),
    Array(Vec<Value>),
}

struct Parser<'a> {
    s: &'a str,
    pos: usize,
}

impl<'a> Parser<'a> {
    fn skip_spaces(&mut self) {
        while self.s.as_bytes().get(self.pos) == Some(&b' ') {
            self.pos += 1;
        }
    }

    fn value(&mut self) -> Result<Value, usize> {
        self.skip_spaces();
        let rest = &self.s[self.pos..];
        let start = self.pos;
        for (word, v) in [("null", Value::Null), ("true", Value::Bool(true)), ("false", Value::Bool(false))] {
            if rest.starts_with(word) {
                self.pos += word.len();
                return Ok(v);
            }
        }
        match rest.as_bytes().first() {
            None => Err(self.pos),
            Some(b'"') => match rest[1..].find('"') {
                Some(end) => {
                    self.pos += end + 2;
                    Ok(Value::Str(rest[1..end + 1].to_string()))
                }
                None => Err(self.s.len()),
            },
            Some(b'[') => {
                self.pos += 1;
                let mut items = Vec::new();
                self.skip_spaces();
                if self.s.as_bytes().get(self.pos) == Some(&b']') {
                    self.pos += 1;
                    return Ok(Value::Array(items));
                }
                loop {
                    items.push(self.value()?);
                    self.skip_spaces();
                    match self.s.as_bytes().get(self.pos) {
                        Some(b',') => self.pos += 1,
                        Some(b']') => {
                            self.pos += 1;
                            return Ok(Value::Array(items));
                        }
                        _ => return Err(self.pos),
                    }
                }
            }
            Some(&c) if c == b'-' || c.is_ascii_digit() => {
                let mut end = self.pos + usize::from(c == b'-');
                let digits_start = end;
                while self.s.as_bytes().get(end).is_some_and(|b| b.is_ascii_digit()) {
                    end += 1;
                }
                if end == digits_start {
                    return Err(end);
                }
                match self.s[start..end].parse::<i64>() {
                    Ok(n) => {
                        self.pos = end;
                        Ok(Value::Num(n))
                    }
                    Err(_) => Err(start),
                }
            }
            Some(_) => Err(self.pos),
        }
    }
}

fn canonical(v: &Value) -> String {
    match v {
        Value::Null => "null".to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Num(n) => n.to_string(),
        Value::Str(s) => format!("\"{s}\""),
        Value::Array(items) => {
            let parts: Vec<String> = items.iter().map(canonical).collect();
            format!("[{}]", parts.join(","))
        }
    }
}

fn stats(v: &Value) -> (usize, usize) {
    match v {
        Value::Array(items) => {
            let mut depth = 0;
            let mut count = 1;
            for item in items {
                let (d, c) = stats(item);
                depth = depth.max(d);
                count += c;
            }
            (depth + 1, count)
        }
        _ => (0, 1),
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let mut p = Parser { s: line, pos: 0 };
        let result = p.value().and_then(|v| {
            p.skip_spaces();
            if p.pos == line.len() { Ok(v) } else { Err(p.pos) }
        });
        match result {
            Ok(v) => {
                let (depth, count) = stats(&v);
                println!("{} depth {depth}, {count} values", canonical(&v));
            }
            Err(at) => println!("error at byte {at}"),
        }
    }
}
```

```hint
A small `struct Parser<'a> { s: &'a str, pos: usize }` with a recursive `fn value(&mut self) -> Result<Value, usize>`
keeps the position in one place. The error type is just the byte offset.
```

```hint
After `[`, handle the empty array `[]` specially; otherwise loop: parse a value, skip spaces, then expect `,`
(continue) or `]` (done). Anything else is an error at the current position.
```

```hint
For integers, scan the optional `-` and the digits, then `parse::<i64>()` the slice. If there are no digits after
`-`, the error is at the position where a digit was expected.
```

```stdin
[1, "two", [true, null], []]
 -42 
"hello world"
```

```expected
[1,"two",[true,null],[]] depth 2, 7 values
-42 depth 0, 1 values
"hello world" depth 0, 1 values
```

```stdin
[1,]
[1 2]
"abc
tru
```

```expected
error at byte 3
error at byte 3
error at byte 4
error at byte 0
```

```stdin
[[[]]]
[ false , [ "a b" , -0 ] ]
99999999999999999999
[1] x
-
[

[null,[1,[2,[3]]],"]"]
```

```expected hidden
[[[]]] depth 3, 3 values
[false,["a b",0]] depth 2, 5 values
error at byte 0
error at byte 4
error at byte 1
error at byte 1
[null,[1,[2,[3]]],"]"] depth 4, 9 values
```

```checks
must enum\s+Value :: Represent parsed values with an enum.
```
:::

:::exercise Library loans {hard}
Run a small library: books can be lent and returned, and late returns are fined.

Represent a book as a struct with an `Option` for the current loan (for example
`struct Book { id: String, title: String, loan: Option<Loan> }` with `struct Loan { member: String, due: u32 }`):
a lent book has `Some(loan)`, an available one has `None`, so a loan can't exist without a borrower or due date.

**Commands** (days are non-negative integers):

| Command | Effect and output |
| --- | --- |
| `add ID TITLE...` | add a book (the title is the rest of the line); prints nothing; if `ID` exists: `error: duplicate ID` |
| `lend ID MEMBER DAY` | lend it, due on `DAY + 14`: `lent ID to MEMBER, due D`; if lent already: `error: ID is lent to M` |
| `return ID DAY` | return it: `returned ID on time`, or `returned ID N days late` (N = DAY - due) and add N to the member's fine; if not lent: `error: ID is not lent` |
| `report DAY` | every book, sorted by `ID`: `ID TITLE: available`, or `ID TITLE: lent to M, due D`, with ` OVERDUE` appended if `DAY > D` |
| `fines` | each member with a fine above 0, sorted by name: `M: N`; or `no fines` |

An unknown `ID` in `lend` or `return` prints `error: no book ID`. Input is otherwise well-formed.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        if line == "fines" {
            println!("no fines");
        }
    }
}
```

```rust solution
use std::io::Read;

struct Loan {
    member: String,
    due: u32,
}

struct Book {
    id: String,
    title: String,
    loan: Option<Loan>,
}

fn find<'a>(books: &'a mut [Book], id: &str) -> Option<&'a mut Book> {
    books.iter_mut().find(|b| b.id == id)
}

fn add_fine(fines: &mut Vec<(String, u32)>, member: &str, amount: u32) {
    match fines.iter_mut().find(|(m, _)| m == member) {
        Some((_, total)) => *total += amount,
        None => fines.push((member.to_string(), amount)),
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut books: Vec<Book> = Vec::new();
    let mut fines: Vec<(String, u32)> = Vec::new();
    for line in input.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        match words.as_slice() {
            ["add", id, title @ ..] => {
                if books.iter().any(|b| b.id == *id) {
                    println!("error: duplicate {id}");
                } else {
                    books.push(Book { id: id.to_string(), title: title.join(" "), loan: None });
                }
            }
            ["lend", id, member, day] => {
                let day: u32 = day.parse().unwrap();
                match find(&mut books, id) {
                    None => println!("error: no book {id}"),
                    Some(Book { loan: Some(l), .. }) => println!("error: {id} is lent to {}", l.member),
                    Some(book) => {
                        let due = day + 14;
                        book.loan = Some(Loan { member: member.to_string(), due });
                        println!("lent {id} to {member}, due {due}");
                    }
                }
            }
            ["return", id, day] => {
                let day: u32 = day.parse().unwrap();
                match find(&mut books, id) {
                    None => println!("error: no book {id}"),
                    Some(book) => match book.loan.take() {
                        None => println!("error: {id} is not lent"),
                        Some(loan) if day > loan.due => {
                            let late = day - loan.due;
                            println!("returned {id} {late} days late");
                            add_fine(&mut fines, &loan.member, late);
                        }
                        Some(_) => println!("returned {id} on time"),
                    },
                }
            }
            ["report", day] => {
                let day: u32 = day.parse().unwrap();
                let mut sorted: Vec<&Book> = books.iter().collect();
                sorted.sort_by(|a, b| a.id.cmp(&b.id));
                for b in sorted {
                    match &b.loan {
                        None => println!("{} {}: available", b.id, b.title),
                        Some(l) => {
                            let flag = if day > l.due { " OVERDUE" } else { "" };
                            println!("{} {}: lent to {}, due {}{}", b.id, b.title, l.member, l.due, flag);
                        }
                    }
                }
            }
            ["fines"] => {
                let mut owing: Vec<&(String, u32)> = fines.iter().filter(|(_, n)| *n > 0).collect();
                owing.sort();
                if owing.is_empty() {
                    println!("no fines");
                }
                for (m, n) in owing {
                    println!("{m}: {n}");
                }
            }
            _ => {}
        }
    }
}
```

```hint
`book.loan.take()` moves the loan out of the book and leaves `None`, which is exactly "return the book".
```

```hint
To sort books by ID for the report without reordering the library, sort a `Vec<&Book>` of references.
```

```hint
A pattern can look inside an `Option` field: `Some(Book { loan: Some(l), .. })` matches a found book that is lent.
```

```stdin
add b2 Programming Rust
add a1 The C++ Programming Language
lend a1 ada 3
lend a1 bob 4
report 10
return a1 20
return a1 21
fines
```

```expected
lent a1 to ada, due 17
error: a1 is lent to ada
a1 The C++ Programming Language: lent to ada, due 17
b2 Programming Rust: available
returned a1 3 days late
error: a1 is not lent
ada: 3
```

```stdin
fines
add x1 Dune
add x1 Dune Messiah
lend zz ada 1
return x1 5
lend x1 cy 0
report 15
return x1 14
fines
```

```expected hidden
no fines
error: duplicate x1
error: no book zz
error: x1 is not lent
lent x1 to cy, due 14
x1 Dune: lent to cy, due 14 OVERDUE
returned x1 on time
no fines
```

```stdin
add c3 C
add a1 A
add b2 B
lend c3 zoe 0
lend a1 bob 0
lend b2 zoe 0
return a1 16
return c3 20
lend c3 bob 20
return c3 40
return b2 14
report 30
fines
```

```expected hidden
lent c3 to zoe, due 14
lent a1 to bob, due 14
lent b2 to zoe, due 14
returned a1 2 days late
returned c3 6 days late
lent c3 to bob, due 34
returned c3 6 days late
returned b2 on time
a1 A: available
b2 B: available
c3 C: available
bob: 8
zoe: 6
```

```checks
must Option<\s*Loan\s*> :: Store the current loan as an Option<Loan>.
mustnot HashMap :: Keep output deterministic: no HashMap iteration.
```
:::

:::exercise Poker hand classifier {hard}
Classify five-card poker hands.

**Input:** one hand per line: five cards separated by spaces. A card is a rank (`2`-`9`, `T`, `J`, `Q`, `K`, `A`)
followed by a suit (`C`, `D`, `H`, `S`).

**Categories**, from lowest to highest: high card, one pair, two pair, three of a kind, straight, flush, full house,
four of a kind, straight flush. A straight is five consecutive ranks; the ace may be high (`T J Q K A`) or low
(`A 2 3 4 5`), but straights don't wrap around (`Q K A 2 3` is not one).

**Output:** for each line `N: CATEGORY` (N is the 1-based line number), or `N: invalid` if the line doesn't have
exactly five well-formed cards or contains the same card twice. Finally print `best: CATEGORY (hand N)` for the
highest category among valid hands (the earliest on ties), or `best: none`.

Define the categories as an enum in ascending order and derive `PartialOrd`/`Ord`: derived ordering on an enum
follows the declaration order.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for (i, line) in input.lines().enumerate() {
        println!("{}: high card ({} cards)", i + 1, line.split_whitespace().count());
    }
    println!("best: none");
}
```

```rust solution
use std::io::Read;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Category {
    HighCard,
    OnePair,
    TwoPair,
    ThreeOfAKind,
    Straight,
    Flush,
    FullHouse,
    FourOfAKind,
    StraightFlush,
}

impl Category {
    fn name(self) -> &'static str {
        match self {
            Category::HighCard => "high card",
            Category::OnePair => "one pair",
            Category::TwoPair => "two pair",
            Category::ThreeOfAKind => "three of a kind",
            Category::Straight => "straight",
            Category::Flush => "flush",
            Category::FullHouse => "full house",
            Category::FourOfAKind => "four of a kind",
            Category::StraightFlush => "straight flush",
        }
    }
}

fn parse_card(s: &str) -> Option<(u8, char)> {
    let mut chars = s.chars();
    let (Some(r), Some(suit), None) = (chars.next(), chars.next(), chars.next()) else {
        return None;
    };
    let rank = match r {
        '2'..='9' => r as u8 - b'0',
        'T' => 10,
        'J' => 11,
        'Q' => 12,
        'K' => 13,
        'A' => 14,
        _ => return None,
    };
    matches!(suit, 'C' | 'D' | 'H' | 'S').then_some((rank, suit))
}

fn classify(line: &str) -> Option<Category> {
    let mut cards = Vec::new();
    for tok in line.split_whitespace() {
        let card = parse_card(tok)?;
        if cards.contains(&card) {
            return None;
        }
        cards.push(card);
    }
    if cards.len() != 5 {
        return None;
    }
    let flush = cards.iter().all(|c| c.1 == cards[0].1);
    let mut ranks: Vec<u8> = cards.iter().map(|c| c.0).collect();
    ranks.sort();
    let straight = ranks.windows(2).all(|w| w[1] == w[0] + 1) || ranks == [2, 3, 4, 5, 14];
    // sizes of groups of equal ranks, largest first
    let mut groups: Vec<usize> = Vec::new();
    let mut i = 0;
    while i < ranks.len() {
        let mut j = i;
        while j < ranks.len() && ranks[j] == ranks[i] {
            j += 1;
        }
        groups.push(j - i);
        i = j;
    }
    groups.sort_by(|a, b| b.cmp(a));
    let category = match (straight, flush, groups.as_slice()) {
        (true, true, _) => Category::StraightFlush,
        (_, _, [4, ..]) => Category::FourOfAKind,
        (_, _, [3, 2]) => Category::FullHouse,
        (_, true, _) => Category::Flush,
        (true, _, _) => Category::Straight,
        (_, _, [3, ..]) => Category::ThreeOfAKind,
        (_, _, [2, 2, ..]) => Category::TwoPair,
        (_, _, [2, ..]) => Category::OnePair,
        _ => Category::HighCard,
    };
    Some(category)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut best: Option<(Category, usize)> = None;
    for (i, line) in input.lines().enumerate() {
        let n = i + 1;
        match classify(line) {
            Some(c) => {
                println!("{n}: {}", c.name());
                if best.is_none_or(|(b, _)| c > b) {
                    best = Some((c, n));
                }
            }
            None => println!("{n}: invalid"),
        }
    }
    match best {
        Some((c, n)) => println!("best: {} (hand {n})", c.name()),
        None => println!("best: none"),
    }
}
```

```hint
Sort the five ranks (A = 14). Then the "shape" of the hand is the list of group sizes, largest first: `[4, 1]`,
`[3, 2]`, `[3, 1, 1]`, `[2, 2, 1]`, `[2, 1, 1, 1]` or `[1, 1, 1, 1, 1]`. Slice patterns match these directly.
```

```hint
Match on `(straight, flush, groups.as_slice())` with the arms ordered from the highest category down; the first
matching arm wins.
```

```hint
The wheel `A 2 3 4 5` sorts to `[2, 3, 4, 5, 14]`: treat it as a special case of a straight.
```

```stdin
AS KS QS JS TS
2H 2D 2S KC KD
3C 3D 5H 9S 9C
4H 6H 8H TH QH
5D 4C 3S 2H AH
```

```expected
1: straight flush
2: full house
3: two pair
4: flush
5: straight
best: straight flush (hand 1)
```

```stdin
7C 7D 7H 7S 2C
QD KD AD 2D 3D
QC KH AS 2D 3H
8S 8D 4C JH 2S
AS AS 2C 3C 4C
1H 2H 3H 4H 5H
AS KS QS
9C 9D 9H 4S 2C
```

```expected hidden
1: four of a kind
2: flush
3: high card
4: one pair
5: invalid
6: invalid
7: invalid
8: three of a kind
best: four of a kind (hand 1)
```

```stdin
2C 3D 4H 5S 7C
KH QH 2S 2C 9D
2C 3D 4H 5S 7C X
```

```expected hidden
1: high card
2: one pair
3: invalid
best: one pair (hand 2)
```

```checks
must derive\([^)]*Ord :: Derive the ordering of the categories.
must \bmatch\b :: Classify with match.
```
:::
