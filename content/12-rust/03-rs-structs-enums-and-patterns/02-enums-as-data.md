---
title: Enums as Algebraic Data Types
summary: C-like enums versus enum class, enums whose variants carry data versus std::variant and std::visit, unit, tuple and struct variants, methods on enums, memory layout, why there's no bad_variant_access or valueless state, and recursive enums with Box.
---

C++ has two separate tools for "one of several things": `enum class` for a choice among names, and
`std::variant` for a choice among types. Rust has one, the `enum`, and it's one of the features Rust programmers
miss most when they go back to C++.

## Enums as named choices

:::compare A plain enumeration
```cpp run
#include <iostream>

enum class Direction { North, East, South, West };

Direction turn_right(Direction d) {
    switch (d) {
        case Direction::North: return Direction::East;
        case Direction::East:  return Direction::South;
        case Direction::South: return Direction::West;
        case Direction::West:  return Direction::North;
    }
    return d; // needed: d could hold any int value
}

int main() {
    Direction d = Direction::West;
    std::cout << static_cast<int>(turn_right(d)) << '\n';
    Direction weird = static_cast<Direction>(42); // legal
    std::cout << static_cast<int>(turn_right(weird)) << '\n';
}
```

```output
0
42
```

```rust run
#[derive(Debug, Clone, Copy, PartialEq)]
enum Direction {
    North,
    East,
    South,
    West,
}

fn turn_right(d: Direction) -> Direction {
    match d {
        Direction::North => Direction::East,
        Direction::East => Direction::South,
        Direction::South => Direction::West,
        Direction::West => Direction::North,
    }
}

fn main() {
    let d = Direction::West;
    println!("{:?} {}", turn_right(d), turn_right(d) as i32);
}
```

```output
North 0
```
:::

Notice the `return d;` after the C++ `switch`. Without it, GCC warns that control reaches the end of a
non-void function, because an `enum class` variable can legally hold **any** value of its underlying type:
`static_cast<Direction>(42)` is fine, and no `case` matches it. A Rust enum value is always one of its
variants (creating any other bit pattern is undefined behavior, impossible in safe code). The `match` covers all
four, so it needs no fallback, and there's no way to convert an integer into a `Direction` except by writing
that function yourself (returning an `Option`).

Converting the other way, `d as i32`, works for these field-less enums. You can pick the values:
`enum Code { Ok = 200, NotFound = 404 }`.

## Variants with data

This is where Rust enums go beyond `enum class`: each variant can carry its own fields.

:::compare A shape type
```cpp run
#include <iostream>
#include <variant>
#include <vector>

struct Circle { double r; };
struct Rect { double w, h; };
struct Dot {};
using Shape = std::variant<Circle, Rect, Dot>;

template <class... Fs> struct overloaded : Fs... { using Fs::operator()...; };

double area(const Shape& s) {
    return std::visit(overloaded{
        [](const Circle& c) { return 3.0 * c.r * c.r; },
        [](const Rect& r) { return r.w * r.h; },
        [](const Dot&) { return 0.0; },
    }, s);
}

int main() {
    std::vector<Shape> shapes{Circle{2.0}, Rect{3.0, 4.5}, Dot{}};
    for (const auto& s : shapes) std::cout << area(s) << '\n';
}
```

```output
12
13.5
0
```

```rust run
enum Shape {
    Circle { r: f64 },
    Rect { w: f64, h: f64 },
    Dot,
}

fn area(s: &Shape) -> f64 {
    match s {
        Shape::Circle { r } => 3.0 * r * r,
        Shape::Rect { w, h } => w * h,
        Shape::Dot => 0.0,
    }
}

fn main() {
    let shapes = vec![Shape::Circle { r: 2.0 }, Shape::Rect { w: 3.0, h: 4.5 }, Shape::Dot];
    for s in &shapes {
        println!("{}", area(s));
    }
}
```

```output
12
13.5
0
```
:::

(Using `3.0` for π keeps the output short; `std::f64::consts::PI` is the real one.)

Both versions are a **tagged union**: a tag saying which alternative is active, plus storage big enough for
the largest. Both are 24 bytes here (8 for the tag after alignment, 16 for `Rect`). The differences are in
ergonomics and guarantees:

| | `std::variant` + `std::visit` | Rust `enum` + `match` |
| --- | --- | --- |
| alternatives | separate types, declared elsewhere | variants declared together, named `Shape::Rect` |
| dispatch | `std::visit` with an `overloaded` helper (written by hand before C++26) | `match`, built into the language |
| missing alternative | a long template error, or silently picks a generic lambda | error E0004: non-exhaustive patterns, naming the missing variant |
| wrong access | `std::get<Rect>(s)` throws `bad_variant_access` | impossible: fields are only reachable through a pattern that checked the tag |
| extra states | `valueless_by_exception` if an assignment throws | none |
| same type twice | `variant<int, int>` needs index-based access | `enum E { A(i32), B(i32) }`: variants have names |

The name **algebraic data type** comes from the fact that structs are "products" (a `Rect` has a `w` **and** an
`h`) and enums are "sums" (a `Shape` is a `Circle` **or** a `Rect` **or** a `Dot`). Combining the two
describes data precisely: invalid combinations simply can't be represented.

## Three kinds of variant

```rust run
#[derive(Debug)]
enum Message {
    Quit,                       // unit variant
    Move { x: i32, y: i32 },    // struct variant: named fields
    Write(String),              // tuple variant: positional fields
    Color(u8, u8, u8),
}

impl Message {
    fn describe(&self) -> String {
        match self {
            Message::Quit => "quit".to_string(),
            Message::Move { x, y } => format!("move to {x},{y}"),
            Message::Write(text) => format!("write {} bytes", text.len()),
            Message::Color(r, g, b) => format!("color #{r:02x}{g:02x}{b:02x}"),
        }
    }
}

fn main() {
    let msgs = [
        Message::Move { x: 3, y: -1 },
        Message::Write("hello".to_string()),
        Message::Color(255, 128, 0),
        Message::Quit,
    ];
    for m in &msgs {
        println!("{}", m.describe());
    }
    println!("{:?}", msgs[0]);
}
```

```output
move to 3,-1
write 5 bytes
color #ff8000
quit
Move { x: 3, y: -1 }
```

Enums get `impl` blocks and derives exactly like structs. A tuple variant's name also works as a function:
`Message::Write` has type `fn(String) -> Message`, handy with iterators (`.map(Message::Write)`).

To shorten long names inside a function, bring the variants into scope: `use Message::*;` lets you write
`Quit` and `Write(s)`. Use it sparingly, because of a pitfall covered in the next lessons: a misspelled
variant name in a pattern becomes a catch-all variable.

## Adding a variant

The real payoff shows up when the type changes. Add `Triangle { a: f64, b: f64, c: f64 }` to `Shape`, and
**every** `match` that doesn't handle it stops compiling:

```rust compile-error
enum Shape {
    Circle { r: f64 },
    Rect { w: f64, h: f64 },
    Triangle { a: f64, b: f64, c: f64 },
}

fn area(s: &Shape) -> f64 {
    match s { // error[E0004]: non-exhaustive patterns: `&Shape::Triangle { .. }` not covered
        Shape::Circle { r } => 3.0 * r * r,
        Shape::Rect { w, h } => w * h,
    }
}

fn main() {
    println!("{}", area(&Shape::Triangle { a: 3.0, b: 4.0, c: 5.0 }));
}
```

With an `enum class` and `switch`, GCC's `-Wswitch` (in `-Wall`) warns about a missing enumerator only if there's
no `default:` label, and many codebases add `default:` everywhere. With `std::visit`, a generic
`[](const auto&)` lambda silently absorbs the new alternative. In Rust, the compiler gives you a to-do list.

## Recursive enums need a Box

An enum is stored inline, so a variant can't contain the enum itself directly: the size would be infinite.

```rust compile-error
enum Expr {
    Num(i64),
    Add(Expr, Expr), // error[E0072]: recursive type `Expr` has infinite size
}

fn main() {
    let _e = Expr::Num(1);
}
```

The fix is the same as in C++: put the recursive part behind a pointer. `Box<T>` is Rust's
`std::unique_ptr<T>`: a heap allocation with a single owner, freed when the box is dropped. It's never null.

:::compare An expression tree
```cpp run
#include <iostream>
#include <memory>
#include <variant>

struct Expr;
using ExprPtr = std::unique_ptr<Expr>;
struct Add { ExprPtr l, r; };
struct Mul { ExprPtr l, r; };
struct Expr { std::variant<long, Add, Mul> v; };

long eval(const Expr& e) {
    if (auto n = std::get_if<long>(&e.v)) return *n;
    if (auto a = std::get_if<Add>(&e.v)) return eval(*a->l) + eval(*a->r);
    auto& m = std::get<Mul>(e.v);
    return eval(*m.l) * eval(*m.r);
}

ExprPtr num(long n) { return std::make_unique<Expr>(Expr{n}); }

int main() {
    // (2 + 3) * 4
    Expr e{Mul{std::make_unique<Expr>(Expr{Add{num(2), num(3)}}), num(4)}};
    std::cout << eval(e) << '\n';
}
```

```output
20
```

```rust run
enum Expr {
    Num(i64),
    Add(Box<Expr>, Box<Expr>),
    Mul(Box<Expr>, Box<Expr>),
}

fn eval(e: &Expr) -> i64 {
    match e {
        Expr::Num(n) => *n,
        Expr::Add(l, r) => eval(l) + eval(r),
        Expr::Mul(l, r) => eval(l) * eval(r),
    }
}

fn main() {
    use Expr::*;
    // (2 + 3) * 4
    let e = Mul(Box::new(Add(Box::new(Num(2)), Box::new(Num(3)))), Box::new(Num(4)));
    println!("{}", eval(&e));
}
```

```output
20
```
:::

`Box::new(x)` is `std::make_unique`. A `&Box<Expr>` auto-derefs to `&Expr`, so `eval(l)` works directly. (A
`Vec<Expr>` field also breaks the cycle, because the vector's elements live on the heap: `List(Vec<Expr>)`
needs no `Box`.)

:::quiz
Which C++ failure mode has **no** equivalent for a Rust enum?

- [x] `std::bad_variant_access` from asking for the wrong alternative
- [x] A `valueless_by_exception` variant
- [x] An `enum class` variable holding a value that matches no enumerator
- [ ] A variant whose payload is a heap allocation

Rust only gives access to a variant's fields through a pattern that checks the tag, moves can't throw (so there's
no half-assigned state), and safe code can't produce an invalid discriminant. Payloads can certainly live on the
heap: `Write(String)` does.
:::

:::quiz
How big is `enum E { A(u64), B(u8), C }` likely to be, and why?

- [ ] 1 byte: only the tag is stored
- [ ] 9 bytes: tag + largest payload, packed
- [x] 16 bytes: a tag plus room for the largest payload, padded to its alignment
- [ ] 24 bytes: room for every variant

Like `std::variant<std::uint64_t, std::uint8_t, std::monostate>`, the enum stores one payload at a time, so it's
the largest payload (8 bytes) plus a tag, rounded up to the 8-byte alignment. (Rust is allowed to reorder and to
hide the tag in unused bits when it can, as you'll see with `Option<&T>`.)
:::

:::exercise Shape areas {easy}
Define

```rust
enum Shape {
    Circle { r: f64 },
    Rect { w: f64, h: f64 },
    Triangle { a: f64, b: f64, c: f64 },
}
```

with a method `fn area(&self) -> f64` (use `std::f64::consts::PI`, and Heron's formula for the triangle:
`s = (a + b + c) / 2`, `area = sqrt(s(s-a)(s-b)(s-c))`), and a function `fn parse_shape(line: &str) -> Shape`.

**Input:** lines `circle R`, `rect W H` or `triangle A B C` (all valid). **Output:** `KIND: AREA` with the
area to 2 decimals, then a final line `total: SUM` (2 decimals).

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        println!("{line}");
    }
    println!("total: 0.00");
}
```

```rust solution
use std::io::Read;

enum Shape {
    Circle { r: f64 },
    Rect { w: f64, h: f64 },
    Triangle { a: f64, b: f64, c: f64 },
}

impl Shape {
    fn area(&self) -> f64 {
        match self {
            Shape::Circle { r } => std::f64::consts::PI * r * r,
            Shape::Rect { w, h } => w * h,
            Shape::Triangle { a, b, c } => {
                let s = (a + b + c) / 2.0;
                (s * (s - a) * (s - b) * (s - c)).sqrt()
            }
        }
    }
}

fn parse_shape(line: &str) -> Shape {
    let parts: Vec<&str> = line.split_whitespace().collect();
    let n: Vec<f64> = parts[1..].iter().map(|p| p.parse().unwrap()).collect();
    match parts[0] {
        "circle" => Shape::Circle { r: n[0] },
        "rect" => Shape::Rect { w: n[0], h: n[1] },
        _ => Shape::Triangle { a: n[0], b: n[1], c: n[2] },
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut total = 0.0;
    for line in input.lines() {
        let shape = parse_shape(line);
        let kind = line.split_whitespace().next().unwrap();
        let a = shape.area();
        total += a;
        println!("{kind}: {a:.2}");
    }
    println!("total: {total:.2}");
}
```

```hint
In a `match` on `&self`, the bindings `r`, `w`, `h` are references (`&f64`). Arithmetic like `w * h` works on
references to numbers directly; `.sqrt()` needs an `f64`, which `(s * ...)` already is.
```

```stdin
circle 1
rect 3 4.5
triangle 3 4 5
```

```expected
circle: 3.14
rect: 13.50
triangle: 6.00
total: 22.64
```

```stdin
circle 2.5
triangle 2 2 3
```

```expected hidden
circle: 19.63
triangle: 1.98
total: 21.62
```

```checks
must enum\s+Shape :: Model shapes as an enum.
must \bmatch\b :: Compute the area with match.
```
:::

:::exercise Port the token variant {medium}
Port this C++ program, replacing `std::variant` and `std::visit` with a Rust enum
`enum Token { Num(i64), Op(char), Ident(String) }` and `match`.

```cpp
#include <iostream>
#include <string>
#include <variant>
#include <vector>

using Token = std::variant<long, char, std::string>;
template <class... Fs> struct overloaded : Fs... { using Fs::operator()...; };

Token classify(const std::string& w) {
    if (w.size() == 1 && std::string("+-*/").find(w[0]) != std::string::npos) return w[0];
    try {
        std::size_t used = 0;
        long n = std::stol(w, &used);
        if (used == w.size()) return n;
    } catch (...) {}
    return w;
}

int main() {
    std::vector<Token> tokens;
    for (std::string w; std::cin >> w;) tokens.push_back(classify(w));
    long sum = 0;
    for (const auto& t : tokens) {
        std::visit(overloaded{
            [&](long n) { std::cout << "num " << n << '\n'; sum += n; },
            [](char c) { std::cout << "op " << c << '\n'; },
            [](const std::string& s) { std::cout << "ident " << s << " (" << s.size() << ")\n"; },
        }, t);
    }
    std::cout << "sum of numbers: " << sum << '\n';
}
```

In Rust, a token is a number if `parse::<i64>()` succeeds on the whole word.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for w in input.split_whitespace() {
        println!("ident {w} ({})", w.len());
    }
    println!("sum of numbers: 0");
}
```

```rust solution
use std::io::Read;

enum Token {
    Num(i64),
    Op(char),
    Ident(String),
}

fn classify(w: &str) -> Token {
    if w.len() == 1 && "+-*/".contains(w) {
        return Token::Op(w.chars().next().unwrap());
    }
    match w.parse::<i64>() {
        Ok(n) => Token::Num(n),
        Err(_) => Token::Ident(w.to_string()),
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let tokens: Vec<Token> = input.split_whitespace().map(classify).collect();
    let mut sum = 0;
    for t in &tokens {
        match t {
            Token::Num(n) => {
                println!("num {n}");
                sum += n;
            }
            Token::Op(c) => println!("op {c}"),
            Token::Ident(s) => println!("ident {s} ({})", s.len()),
        }
    }
    println!("sum of numbers: {sum}");
}
```

```hint
`"+-*/".contains(w)` checks whether the one-character word is one of the operators;
`w.chars().next().unwrap()` gets its `char`.
```

```stdin
x = 3 + 42 * y
```

```expected
ident x (1)
ident = (1)
num 3
op +
num 42
op *
ident y (1)
sum of numbers: 45
```

```stdin
-7 - total_2 12a /
```

```expected hidden
num -7
op -
ident total_2 (7)
ident 12a (3)
op /
sum of numbers: -7
```

```checks
must enum\s+Token :: Define a Token enum.
mustnot std::variant|visit :: Use a Rust enum and match.
```
:::

:::exercise Stack machine {hard}
Write an interpreter for a tiny stack language. Parse each input token into

```rust
enum Instr {
    Push(i64),
    Add,
    Mul,
    Sub,
    Dup,
    Swap,
    Drop,
    Print,
}
```

then execute the program. Tokens: an integer pushes itself; `+`, `*`, `-` pop `b` then `a` and push `a + b`,
`a * b`, `a - b`; `dup` duplicates the top; `swap` exchanges the top two; `drop` discards the top; `print` prints
the top without removing it.

**Errors:** an unknown token stops everything **before execution** with `error: unknown token 'T'` (the first
one). During execution, an instruction that needs more values than the stack has stops with
`error: stack underflow at instruction N` (1-based index), and arithmetic that overflows `i64` stops with
`error: overflow at instruction N`. If execution finishes, print `stack: [..]` (bottom first, `{:?}` format).

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut stack: Vec<i64> = Vec::new();
    for tok in input.split_whitespace() {
        if let Ok(n) = tok.parse::<i64>() {
            stack.push(n);
        }
    }
    println!("stack: {:?}", stack);
}
```

```rust solution
use std::io::Read;

enum Instr {
    Push(i64),
    Add,
    Mul,
    Sub,
    Dup,
    Swap,
    Drop,
    Print,
}

fn parse(tok: &str) -> Option<Instr> {
    let instr = match tok {
        "+" => Instr::Add,
        "*" => Instr::Mul,
        "-" => Instr::Sub,
        "dup" => Instr::Dup,
        "swap" => Instr::Swap,
        "drop" => Instr::Drop,
        "print" => Instr::Print,
        _ => match tok.parse::<i64>() {
            Ok(n) => Instr::Push(n),
            Err(_) => return None,
        },
    };
    Some(instr)
}

fn needs(instr: &Instr) -> usize {
    match instr {
        Instr::Push(_) => 0,
        Instr::Dup | Instr::Drop | Instr::Print => 1,
        Instr::Add | Instr::Mul | Instr::Sub | Instr::Swap => 2,
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut program = Vec::new();
    for tok in input.split_whitespace() {
        match parse(tok) {
            Some(i) => program.push(i),
            None => {
                println!("error: unknown token '{tok}'");
                return;
            }
        }
    }
    let mut stack: Vec<i64> = Vec::new();
    for (pc, instr) in program.iter().enumerate() {
        if stack.len() < needs(instr) {
            println!("error: stack underflow at instruction {}", pc + 1);
            return;
        }
        match instr {
            Instr::Push(n) => stack.push(*n),
            Instr::Add | Instr::Mul | Instr::Sub => {
                let b = stack.pop().unwrap();
                let a = stack.pop().unwrap();
                let r = match instr {
                    Instr::Add => a.checked_add(b),
                    Instr::Mul => a.checked_mul(b),
                    _ => a.checked_sub(b),
                };
                match r {
                    Some(v) => stack.push(v),
                    None => {
                        println!("error: overflow at instruction {}", pc + 1);
                        return;
                    }
                }
            }
            Instr::Dup => {
                let top = stack[stack.len() - 1];
                stack.push(top);
            }
            Instr::Swap => {
                let n = stack.len();
                stack.swap(n - 1, n - 2);
            }
            Instr::Drop => {
                stack.pop();
            }
            Instr::Print => println!("{}", stack[stack.len() - 1]),
        }
    }
    println!("stack: {:?}", stack);
}
```

```hint
Parse everything first into a `Vec<Instr>` (a helper returning `Option<Instr>` makes "unknown token" easy),
then execute. Two phases means a typo late in the program is reported before anything is printed.
```

```hint
A helper `fn needs(instr: &Instr) -> usize` with `|` patterns (`Instr::Add | Instr::Mul => 2`) centralizes the
underflow check.
```

```stdin
2 3 + dup * print 1 -
```

```expected
25
stack: [24]
```

```stdin
1 2 swap print drop print 7 frob +
```

```expected
error: unknown token 'frob'
```

```stdin
5 print + 1
```

```expected hidden
5
error: stack underflow at instruction 3
```

```stdin
9223372036854775807 dup print 1 + print
```

```expected hidden
9223372036854775807
error: overflow at instruction 5
```

```stdin
1 2 swap print drop print -5 -
```

```expected hidden
1
2
stack: [7]
```

```checks
must enum\s+Instr :: Represent instructions with an Instr enum.
```
:::
