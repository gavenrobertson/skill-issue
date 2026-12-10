---
title: Zero-Cost Abstractions, Side by Side
summary: What "zero-cost" honestly means in both languages - monomorphization versus templates, iterator chains versus loops and ranges, layout and niche optimizations, static versus dynamic dispatch, and the checks Rust does pay for - then the same tokenizer and evaluator written in C++ and Rust, with a comparison of safety, ergonomics, compile time and ecosystem.
---

## The principle

Bjarne Stroustrup's definition of the **zero-overhead principle** has two halves: what you don't use, you
don't pay for; and what you do use, you couldn't hand-code any better. Rust adopted the same goal, and in
most places reaches it the same way C++ does: generics are compiled per type, abstractions are inlined
away, and there is no garbage collector or runtime.

This lesson compares **generated-code concepts**, not timings. Benchmarks of "Rust vs C++" mostly measure
the compiler backend (both commonly use LLVM; GCC is the other major C++ compiler), the algorithm and the
care that went into each version. What the languages control is what the compiler is **allowed** to
generate, which is what follows.

## Generics are templates (mostly)

Both languages **monomorphize**: a generic function is compiled separately for each set of type arguments,
so a call is as fast as a hand-written version for that type.

:::compare One source, one copy per type
```cpp run
#include <iostream>
#include <string>
#include <vector>

template <class T>
const T& largest(const std::vector<T>& v) {  // checked when instantiated
    const T* best = &v[0];
    for (const T& x : v)
        if (*best < x) best = &x;
    return *best;
}

int main() {
    std::cout << largest(std::vector<int>{3, 9, 2}) << ' '
              << largest(std::vector<std::string>{"pear", "apple"}) << '\n';
}
```

```output
9 pear
```

```rust run
fn largest<T: PartialOrd>(v: &[T]) -> &T { // checked once, at the definition
    let mut best = &v[0];
    for x in v {
        if *best < *x {
            best = x;
        }
    }
    best
}

fn main() {
    println!("{} {}", largest(&[3, 9, 2]), largest(&["pear", "apple"]));
}
```

```output
9 pear
```
:::

The compiled code is equivalent: `largest::<i32>` and `largest::<&str>` exist as separate functions, like
`largest<int>` and `largest<std::string>`. The difference is **when type errors are found**. A C++ template
body is checked per instantiation (C++20 concepts help at the call site, but the body still isn't checked
against them); a Rust generic body is type-checked once against its bounds (`T: PartialOrd`), so every
instantiation that satisfies the bounds is guaranteed to compile. Both languages share the costs too:
monomorphization makes binaries bigger and compilation slower.

## Iterator chains are loops

`iter().filter().map().sum()` looks like it allocates intermediate collections or calls closures through
pointers. It doesn't: adapters are generic structs, closures are unique types, and everything inlines into
a single loop, just like C++20 ranges.

:::compare A pipeline that compiles to a loop
```cpp run
#include <iostream>
#include <numeric>
#include <ranges>
#include <vector>

int main() {
    std::vector<long> v = {1, 2, 3, 4, 5, 6, 7, 8};
    auto evens_squared = v | std::views::filter([](long x) { return x % 2 == 0; })
                           | std::views::transform([](long x) { return x * x; });
    long total = 0;
    for (long x : evens_squared) total += x;   // lazy: nothing ran before this loop
    std::cout << total << '\n';
}
```

```output
120
```

```rust run
fn main() {
    let v: Vec<i64> = vec![1, 2, 3, 4, 5, 6, 7, 8];
    let total: i64 = v
        .iter()
        .filter(|&&x| x % 2 == 0)
        .map(|&x| x * x)
        .sum();                                  // lazy until consumed
    println!("{total}");
}
```

```output
120
```
:::

An extra benefit in Rust: iterating with `iter()` instead of indexing `v[i]` means no bounds checks at all,
because the iterator can't go out of bounds. That is one reason idiomatic Rust uses iterators everywhere.

## Layout: niches and fat pointers

Rust knows more about which bit patterns are valid for a type, and uses invalid ones to store enum tags
for free. A reference or `Box` is never null, so `Option<&T>` and `Option<Box<T>>` use null for `None`:

:::compare Sizes on a 64-bit target
```cpp run
#include <iostream>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <vector>

struct Shape { virtual ~Shape() = default; };

int main() {
    std::cout << sizeof(int*) << ' ' << sizeof(std::optional<int*>) << '\n'
              << sizeof(std::unique_ptr<int>) << ' '
              << sizeof(std::optional<std::unique_ptr<int>>) << '\n'
              << sizeof(std::unique_ptr<Shape>) << ' ' << sizeof(std::span<int>) << '\n'
              << sizeof(std::string) << ' ' << sizeof(std::vector<int>) << '\n';
}
```

```output
8 16
8 16
8 16
32 24
```

```rust run
#[allow(dead_code)]
trait Shape {}

fn main() {
    println!("{} {}", size_of::<&i32>(), size_of::<Option<&i32>>());
    println!("{} {}", size_of::<Box<i32>>(), size_of::<Option<Box<i32>>>());
    println!("{} {}", size_of::<Box<dyn Shape>>(), size_of::<&[i32]>());
    println!("{} {}", size_of::<String>(), size_of::<Vec<i32>>());
}
```

```output
8 8
8 8
16 16
24 24
```
:::

- **Niches:** `Option<&T>` is exactly a nullable pointer, with no extra flag. The same holds for
  `Option<Box<T>>`, `Option<NonZeroU32>`, `Option<Vec<T>>` and enums with spare bit patterns.
  `std::optional<T*>` needs a separate `bool` (plus padding) because C++ can't assume a pointer is non-null.
- **Fat pointers:** `&[T]` and `&str` carry a length (like `std::span`), and `Box<dyn Trait>` carries a
  **vtable pointer next to the data pointer**: 16 bytes. C++ puts the vptr **inside every object** of a
  polymorphic class instead, so `unique_ptr<Shape>` is 8 bytes but every `Shape` object is 8 bytes
  bigger. Rust objects have no hidden vptr; only the pointers used for dynamic dispatch pay.
- **String and Vec:** libstdc++'s `std::string` is 32 bytes because of the small-string optimization
  (short strings live inline); Rust's `String` is a plain `Vec<u8>` (pointer, capacity, length) and
  always allocates for non-empty strings.

## Static and dynamic dispatch

Both languages let you pick. Generics (`impl Trait`, `T: Trait`) are static dispatch, like templates;
`dyn Trait` is dynamic dispatch, like `virtual`:

:::compare Dynamic dispatch
```cpp run
#include <iostream>
#include <memory>
#include <vector>

struct Shape {
    virtual ~Shape() = default;
    virtual long area() const = 0;
};
struct Rect : Shape {
    long w, h;
    Rect(long w, long h) : w(w), h(h) {}
    long area() const override { return w * h; }
};
struct Square : Shape {
    long s;
    explicit Square(long s) : s(s) {}
    long area() const override { return s * s; }
};

int main() {
    std::vector<std::unique_ptr<Shape>> shapes;
    shapes.push_back(std::make_unique<Rect>(2, 3));
    shapes.push_back(std::make_unique<Square>(4));
    long total = 0;
    for (const auto& s : shapes) total += s->area(); // vptr -> vtable -> area
    std::cout << total << '\n';
}
```

```output
22
```

```rust run
trait Shape {
    fn area(&self) -> i64;
}
struct Rect { w: i64, h: i64 }
struct Square { s: i64 }

impl Shape for Rect {
    fn area(&self) -> i64 { self.w * self.h }
}
impl Shape for Square {
    fn area(&self) -> i64 { self.s * self.s }
}

fn main() {
    let shapes: Vec<Box<dyn Shape>> = vec![
        Box::new(Rect { w: 2, h: 3 }),
        Box::new(Square { s: 4 }),
    ];
    let total: i64 = shapes.iter().map(|s| s.area()).sum(); // fat pointer's vtable -> area
    println!("{total}");
}
```

```output
22
```
:::

The cost model is the same: one indirect call, usually not inlinable. A difference in **flexibility**:
`Rect` doesn't need to know it will be used as a `dyn Shape`, and an `i64` can implement your trait too,
because the vtable is attached where the pointer is created, not baked into the type. And when the set of
types is closed, Rust programmers often use an `enum` and `match` instead, which is static dispatch with
no heap allocation (C++: `std::variant` with `std::visit`).

## The checks Rust does pay for

Zero-cost doesn't mean free. Safe Rust performs some checks C++ omits by default:

| Check | When | How to avoid the cost when it matters |
| --- | --- | --- |
| bounds check on `v[i]` | every index the optimizer can't prove in range | iterators, slicing once before a loop, `get_unchecked` in `unsafe` |
| integer overflow | only with `overflow-checks` (dev profile, this site) | the `release` profile wraps; `wrapping_*` for intended wrapping |
| `RefCell` borrow flags | every `borrow()` / `borrow_mut()` | restructure so the borrow checker can prove it statically |
| `Rc` / `Arc` counts | every clone and drop (`Rc` non-atomic, cheaper than `shared_ptr`) | borrow instead of clone |
| `Option` / `Result` checks | every `?` or `match` | (this is explicit error handling; C++ exceptions are free on the happy path but expensive when thrown) |

In practice, bounds checks inside hot loops are usually hoisted or eliminated by the optimizer, and
profiling, not intuition, should drive any `unsafe` optimization.

## The same program, twice

Here is a complete small program in both languages: a tokenizer and a recursive-descent evaluator for
integer arithmetic with `+ - * /`, parentheses and unary minus, reporting errors. Read them line by line;
the comparison table after it summarizes the differences.

:::compare Tokenizer and evaluator
```cpp run
#include <cctype>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

struct Token {
    enum Kind { Num, Op, End } kind;
    long long value = 0;
    char op = 0;
};

std::vector<Token> tokenize(const std::string& s) {
    std::vector<Token> out;
    for (std::size_t i = 0; i < s.size();) {
        char c = s[i];
        if (std::isspace(static_cast<unsigned char>(c))) { ++i; continue; }
        if (std::isdigit(static_cast<unsigned char>(c))) {
            long long v = 0;
            while (i < s.size() && std::isdigit(static_cast<unsigned char>(s[i])))
                v = v * 10 + (s[i++] - '0');
            out.push_back({Token::Num, v, 0});
        } else if (std::string("+-*/()").find(c) != std::string::npos) {
            out.push_back({Token::Op, 0, c});
            ++i;
        } else {
            throw std::runtime_error(std::string("bad character '") + c + "'");
        }
    }
    out.push_back({Token::End, 0, 0});
    return out;
}

class Parser {
    std::vector<Token> t;
    std::size_t pos = 0;
    bool is_op(char c) const { return t[pos].kind == Token::Op && t[pos].op == c; }
public:
    explicit Parser(std::vector<Token> toks) : t(std::move(toks)) {}
    long long expr() {
        long long v = term();
        while (is_op('+') || is_op('-')) {
            char op = t[pos++].op;
            long long r = term();
            v = op == '+' ? v + r : v - r;
        }
        return v;
    }
    long long term() {
        long long v = factor();
        while (is_op('*') || is_op('/')) {
            char op = t[pos++].op;
            long long r = factor();
            if (op == '/' && r == 0) throw std::runtime_error("division by zero");
            v = op == '*' ? v * r : v / r;
        }
        return v;
    }
    long long factor() {
        if (t[pos].kind == Token::Num) return t[pos++].value;
        if (is_op('-')) { ++pos; return -factor(); }
        if (is_op('(')) {
            ++pos;
            long long v = expr();
            if (!is_op(')')) throw std::runtime_error("expected ')'");
            ++pos;
            return v;
        }
        throw std::runtime_error("unexpected token");
    }
    bool done() const { return t[pos].kind == Token::End; }
};

int main() {
    for (std::string line : {"2 + 3 * 4", "(2 + 3) * -4", "7 / (1 - 1)", "2 * (3 + 4", "6 $ 2"}) {
        try {
            Parser p(tokenize(line));
            long long v = p.expr();
            if (!p.done()) throw std::runtime_error("trailing input");
            std::cout << line << " = " << v << '\n';
        } catch (const std::exception& e) {
            std::cout << line << ": error: " << e.what() << '\n';
        }
    }
}
```

```output
2 + 3 * 4 = 14
(2 + 3) * -4 = -20
7 / (1 - 1): error: division by zero
2 * (3 + 4: error: expected ')'
6 $ 2: error: bad character '$'
```

```rust run
#[derive(Clone, Copy, PartialEq)]
enum Token {
    Num(i64),
    Op(char),
    End,
}

fn tokenize(s: &str) -> Result<Vec<Token>, String> {
    let mut out = Vec::new();
    let mut chars = s.chars().peekable();
    while let Some(&c) = chars.peek() {
        if c.is_whitespace() {
            chars.next();
        } else if let Some(d) = c.to_digit(10) {
            let mut v = d as i64;
            chars.next();
            while let Some(d) = chars.peek().and_then(|c| c.to_digit(10)) {
                v = v * 10 + d as i64;
                chars.next();
            }
            out.push(Token::Num(v));
        } else if "+-*/()".contains(c) {
            out.push(Token::Op(c));
            chars.next();
        } else {
            return Err(format!("bad character '{c}'"));
        }
    }
    out.push(Token::End);
    Ok(out)
}

struct Parser {
    t: Vec<Token>,
    pos: usize,
}

impl Parser {
    fn eat(&mut self, c: char) -> bool {
        let hit = self.t[self.pos] == Token::Op(c);
        if hit { self.pos += 1; }
        hit
    }
    fn expr(&mut self) -> Result<i64, String> {
        let mut v = self.term()?;
        loop {
            if self.eat('+') { v += self.term()?; }
            else if self.eat('-') { v -= self.term()?; }
            else { return Ok(v); }
        }
    }
    fn term(&mut self) -> Result<i64, String> {
        let mut v = self.factor()?;
        loop {
            if self.eat('*') { v *= self.factor()?; }
            else if self.eat('/') {
                let r = self.factor()?;
                if r == 0 { return Err("division by zero".into()); }
                v /= r;
            } else { return Ok(v); }
        }
    }
    fn factor(&mut self) -> Result<i64, String> {
        match self.t[self.pos] {
            Token::Num(v) => { self.pos += 1; Ok(v) }
            Token::Op('-') => { self.pos += 1; Ok(-self.factor()?) }
            Token::Op('(') => {
                self.pos += 1;
                let v = self.expr()?;
                if !self.eat(')') { return Err("expected ')'".into()); }
                Ok(v)
            }
            _ => Err("unexpected token".into()),
        }
    }
}

fn eval(line: &str) -> Result<i64, String> {
    let mut p = Parser { t: tokenize(line)?, pos: 0 };
    let v = p.expr()?;
    if p.t[p.pos] != Token::End { return Err("trailing input".into()); }
    Ok(v)
}

fn main() {
    for line in ["2 + 3 * 4", "(2 + 3) * -4", "7 / (1 - 1)", "2 * (3 + 4", "6 $ 2"] {
        match eval(line) {
            Ok(v) => println!("{line} = {v}"),
            Err(e) => println!("{line}: error: {e}"),
        }
    }
}
```

```output
2 + 3 * 4 = 14
(2 + 3) * -4 = -20
7 / (1 - 1): error: division by zero
2 * (3 + 4: error: expected ')'
6 $ 2: error: bad character '$'
```
:::

What to notice:

- **Tokens.** C++ uses a struct with a kind tag and fields that are meaningful only for some kinds (`value`
  for numbers, `op` for operators): nothing stops code from reading `value` of an operator. Rust's
  `enum Token { Num(i64), Op(char), End }` carries exactly the data of each variant, and `match` must
  handle every variant. (`std::variant` gives C++ the same safety, with `std::visit` instead of `match`.)
- **Errors.** C++ throws `std::runtime_error`; every function can fail invisibly. In Rust, each fallible
  function says so in its return type, and `?` propagates the error explicitly at every call site. The error
  paths cost a branch per call in Rust; in C++ they cost nothing until something throws, and then much more.
- **Text.** The C++ version needs `static_cast<unsigned char>` before every `<cctype>` call (passing a
  negative `char` is undefined behavior). Rust's `char::to_digit` and `is_whitespace` work on Unicode
  scalar values and have no such trap.
- **Shape.** Both are the same algorithm with the same structure and roughly the same length; a C++
  programmer can read the Rust version directly, and vice versa.

| | C++ | Rust |
| --- | --- | --- |
| memory safety | by discipline, sanitizers, hardened libraries | guaranteed in safe code; `unsafe` is explicit and auditable |
| data races | possible; found by TSan if a test hits them | compile errors in safe code |
| error handling | exceptions, error codes, `std::expected` (C++23) | `Result` + `?`, panics for bugs |
| sum types | `std::variant`, `std::optional` (library) | `enum`, `Option`, exhaustive `match` (language) |
| generics | templates: duck-typed, checked per instantiation; concepts since C++20 | traits: checked at definition |
| compile time | slow with heavy templates; headers re-parsed per TU (modules help) | slow for large crates and heavy generics; crate is the unit of parallelism |
| build and packages | CMake/Meson/Bazel, vcpkg/Conan, many combinations | Cargo + crates.io, one standard workflow |
| ecosystem | enormous and decades old: GUI, games, HPC, GPU, finance, embedded | younger, strong in CLI, networking, WebAssembly, embedded, infrastructure |
| interop | C directly; C++ ABI is compiler-specific | C ABI via `extern "C"`; C++ via cxx, bindgen |
| learning curve | large language, many legacy features and UB rules | smaller language, but ownership and lifetimes take time to internalize |

:::quiz
`size_of::<Option<Box<u64>>>()` on a 64-bit target is:

- [x] 8, because `None` is stored as the null pointer that a `Box` can never be
- [ ] 16, because `Option` adds a tag
- [ ] 9, because the tag is one byte without padding
- [ ] It depends on the allocator

`Box` is never null, so the null bit pattern is a free "niche" for `None`. The same applies to `&T`,
`NonNull<T>`, `Vec<T>` and many others.
:::

:::quiz
Which statements about generics are true?

- [x] Rust generics and C++ templates are both monomorphized: one compiled copy per set of type arguments
- [x] A Rust generic function's body is type-checked against its trait bounds once, at its definition
- [ ] `dyn Trait` calls are inlined like generic calls
- [ ] Rust iterator chains allocate a temporary collection for every adapter

`dyn Trait` is dynamic dispatch through a vtable (like `virtual`). Iterator adapters are lazy and normally
compile to a single loop.
:::

:::exercise Port virtual dispatch to trait objects {easy}
Port this C++ program to Rust with a trait and `Vec<Box<dyn Account>>`.

```cpp
#include <iostream>
#include <memory>
#include <string>
#include <vector>

struct Account {
    virtual ~Account() = default;
    virtual std::string kind() const = 0;
    virtual long long monthly_fee(long long balance) const = 0;
};
struct Basic : Account {
    std::string kind() const override { return "basic"; }
    long long monthly_fee(long long) const override { return 5; }
};
struct Premium : Account {
    std::string kind() const override { return "premium"; }
    long long monthly_fee(long long balance) const override { return balance >= 10000 ? 0 : 20; }
};
struct Student : Account {
    std::string kind() const override { return "student"; }
    long long monthly_fee(long long) const override { return 0; }
};

int main() {
    std::vector<std::unique_ptr<Account>> accounts;
    std::vector<long long> balances;
    std::string kind;
    long long balance, total = 0;
    while (std::cin >> kind >> balance) {
        if (kind == "basic") accounts.push_back(std::make_unique<Basic>());
        else if (kind == "premium") accounts.push_back(std::make_unique<Premium>());
        else accounts.push_back(std::make_unique<Student>());
        balances.push_back(balance);
    }
    for (std::size_t i = 0; i < accounts.size(); ++i) {
        long long fee = accounts[i]->monthly_fee(balances[i]);
        total += fee;
        std::cout << accounts[i]->kind() << ' ' << balances[i] << ": fee " << fee << '\n';
    }
    std::cout << "total fees " << total << '\n';
}
```

**Input:** lines `KIND BALANCE`. **Output:** exactly what the C++ program prints.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    println!("total fees 0");
}
```

```rust solution
use std::io::Read;

trait Account {
    fn kind(&self) -> &'static str;
    fn monthly_fee(&self, balance: i64) -> i64;
}

struct Basic;
struct Premium;
struct Student;

impl Account for Basic {
    fn kind(&self) -> &'static str {
        "basic"
    }
    fn monthly_fee(&self, _balance: i64) -> i64 {
        5
    }
}

impl Account for Premium {
    fn kind(&self) -> &'static str {
        "premium"
    }
    fn monthly_fee(&self, balance: i64) -> i64 {
        if balance >= 10000 { 0 } else { 20 }
    }
}

impl Account for Student {
    fn kind(&self) -> &'static str {
        "student"
    }
    fn monthly_fee(&self, _balance: i64) -> i64 {
        0
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let t: Vec<&str> = input.split_whitespace().collect();
    let mut accounts: Vec<(Box<dyn Account>, i64)> = Vec::new();
    for c in t.chunks(2) {
        let acc: Box<dyn Account> = match c[0] {
            "basic" => Box::new(Basic),
            "premium" => Box::new(Premium),
            _ => Box::new(Student),
        };
        accounts.push((acc, c[1].parse().unwrap()));
    }
    let mut total = 0;
    for (acc, balance) in &accounts {
        let fee = acc.monthly_fee(*balance);
        total += fee;
        println!("{} {balance}: fee {fee}", acc.kind());
    }
    println!("total fees {total}");
}
```

```hint
Unit structs (`struct Basic;`) carry no data; a `Box<dyn Account>` of one is just a vtable pointer and a
dangling-but-valid data pointer, with no allocation.
```

```stdin
basic 100
premium 25000
premium 300
student 0
```

```expected
basic 100: fee 5
premium 25000: fee 0
premium 300: fee 20
student 0: fee 0
total fees 25
```

```stdin
premium 10000
```

```expected hidden
premium 10000: fee 0
total fees 0
```

```checks
must dyn\s+Account :: Use trait objects (dyn Account).
must trait\s+Account :: Define an Account trait.
```
:::

:::exercise Loops into iterator chains {medium}
Compute these statistics of a list of integers **using iterator adapters only**: no `for`, `while` or `loop`
in your program.

**Input:** integers (at least one).
**Output:**

1. `even squares: S`: the sum of the squares of the even values;
2. `rises: R`: the number of adjacent pairs where the second is larger than the first;
3. `longest run: L`: the length of the longest run of equal adjacent values;
4. `top3: A B C`: the three largest **distinct** values in decreasing order (fewer if there are fewer).

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    println!("even squares: {}", v.len());
}
```

```rust solution
use std::collections::BTreeSet;
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let even_squares: i64 = v.iter().filter(|&&x| x % 2 == 0).map(|&x| x * x).sum();
    let rises = v.windows(2).filter(|w| w[1] > w[0]).count();
    let longest = v
        .windows(2)
        .scan(1usize, |run, w| {
            *run = if w[0] == w[1] { *run + 1 } else { 1 };
            Some(*run)
        })
        .max()
        .unwrap_or(1);
    let top: Vec<String> =
        v.iter().collect::<BTreeSet<_>>().into_iter().rev().take(3).map(|x| x.to_string()).collect();
    println!("even squares: {even_squares}");
    println!("rises: {rises}");
    println!("longest run: {longest}");
    println!("top3: {}", top.join(" "));
}
```

```hint
`slice.windows(2)` yields every adjacent pair. `scan` threads a running state (the current run length)
through an iterator.
```

```hint
Collecting into a `BTreeSet` removes duplicates and sorts; `.rev().take(3)` then gives the three largest.
```

```stdin
3 4 4 4 1 2 9 9
```

```expected
even squares: 52
rises: 3
longest run: 3
top3: 9 4 3
```

```stdin
-2
```

```expected
even squares: 4
rises: 0
longest run: 1
top3: -2
```

```stdin
5 5 -6 7 7 7 7 0
```

```expected hidden
even squares: 36
rises: 1
longest run: 4
top3: 7 5 0
```

```checks
mustnot \b(for|while|loop)\b :: Use iterator adapters instead of loops.
must windows\( :: Use windows for the adjacent pairs.
```
:::

:::exercise An evaluator with variables {hard}
Extend the tokenizer and evaluator from this lesson into a small calculator with variables and precise
errors.

**Input:** one statement per line (blank lines are ignored):

- `let NAME = EXPR` assigns a variable (names are ASCII letters, digits and `_`, starting with a letter or
  `_`) and prints `NAME = VALUE`;
- otherwise the line is an expression; print its value.

Expressions use `i64` integers, variables, `+ - * / %`, parentheses and unary minus with the usual
precedence (unary minus binds tighter than `*`; all binary operators are left-associative).

**Errors** (print `error: ...` and leave all variables unchanged):

- `bad character 'C' at column N`
- `unexpected TOKEN at column N` where `TOKEN` is a number, name or operator as written, or `end of input`
  (whose column is the line length + 1)
- `unknown variable NAME`
- `division by zero` (for both `/` and `%`)
- `overflow` (any operation whose result does not fit in `i64`, including unary minus of `i64::MIN`
  and a literal that is too big)

Columns count characters from 1. Check errors left to right: tokenizing errors first for the whole line,
then parsing and evaluation together.

```rust starter
use std::io::BufRead;

fn main() {
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        if line.trim().is_empty() {
            continue;
        }
        println!("error: not implemented");
    }
}
```

```rust solution
use std::collections::BTreeMap;
use std::io::BufRead;

#[derive(Clone, PartialEq)]
enum Tok {
    Num(String),
    Name(String),
    Op(char),
    End,
}

fn tokenize(s: &str) -> Result<Vec<(Tok, usize)>, String> {
    let c: Vec<char> = s.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < c.len() {
        let col = i + 1;
        if c[i].is_whitespace() {
            i += 1;
        } else if c[i].is_ascii_digit() {
            let start = i;
            while i < c.len() && c[i].is_ascii_digit() {
                i += 1;
            }
            out.push((Tok::Num(c[start..i].iter().collect()), col));
        } else if c[i].is_ascii_alphabetic() || c[i] == '_' {
            let start = i;
            while i < c.len() && (c[i].is_ascii_alphanumeric() || c[i] == '_') {
                i += 1;
            }
            out.push((Tok::Name(c[start..i].iter().collect()), col));
        } else if "+-*/%()=".contains(c[i]) {
            out.push((Tok::Op(c[i]), col));
            i += 1;
        } else {
            return Err(format!("bad character '{}' at column {col}", c[i]));
        }
    }
    out.push((Tok::End, c.len() + 1));
    Ok(out)
}

struct Parser<'a> {
    t: Vec<(Tok, usize)>,
    pos: usize,
    vars: &'a BTreeMap<String, i64>,
}

impl Parser<'_> {
    fn unexpected(&self) -> String {
        let (tok, col) = &self.t[self.pos];
        let text = match tok {
            Tok::Num(s) | Tok::Name(s) => s.clone(),
            Tok::Op(c) => c.to_string(),
            Tok::End => "end of input".to_string(),
        };
        format!("unexpected {text} at column {col}")
    }

    fn eat(&mut self, c: char) -> bool {
        let hit = self.t[self.pos].0 == Tok::Op(c);
        if hit {
            self.pos += 1;
        }
        hit
    }

    fn expr(&mut self) -> Result<i64, String> {
        let mut v = self.term()?;
        loop {
            let r = if self.eat('+') {
                v.checked_add(self.term()?)
            } else if self.eat('-') {
                v.checked_sub(self.term()?)
            } else {
                return Ok(v);
            };
            v = r.ok_or("overflow")?;
        }
    }

    fn term(&mut self) -> Result<i64, String> {
        let mut v = self.factor()?;
        loop {
            let op = if self.eat('*') {
                '*'
            } else if self.eat('/') {
                '/'
            } else if self.eat('%') {
                '%'
            } else {
                return Ok(v);
            };
            let r = self.factor()?;
            if op != '*' && r == 0 {
                return Err("division by zero".into());
            }
            v = match op {
                '*' => v.checked_mul(r),
                '/' => v.checked_div(r),
                _ => v.checked_rem(r),
            }
            .ok_or("overflow")?;
        }
    }

    fn factor(&mut self) -> Result<i64, String> {
        let tok = self.t[self.pos].0.clone();
        match tok {
            Tok::Num(s) => {
                self.pos += 1;
                s.parse().map_err(|_| "overflow".to_string())
            }
            Tok::Name(n) => {
                self.pos += 1;
                self.vars.get(&n).copied().ok_or(format!("unknown variable {n}"))
            }
            Tok::Op('-') => {
                self.pos += 1;
                self.factor()?.checked_neg().ok_or("overflow".to_string())
            }
            Tok::Op('(') => {
                self.pos += 1;
                let v = self.expr()?;
                if !self.eat(')') {
                    return Err(self.unexpected());
                }
                Ok(v)
            }
            _ => Err(self.unexpected()),
        }
    }
}

fn run(line: &str, vars: &mut BTreeMap<String, i64>) -> Result<String, String> {
    let toks = tokenize(line)?;
    let target = match (&toks[0].0, toks.get(1).map(|t| &t.0), toks.get(2).map(|t| &t.0)) {
        (Tok::Name(kw), Some(Tok::Name(n)), Some(Tok::Op('='))) if kw == "let" => Some(n.clone()),
        _ => None,
    };
    let start = if target.is_some() { 3 } else { 0 };
    let mut p = Parser { t: toks, pos: start, vars };
    let v = p.expr()?;
    if p.t[p.pos].0 != Tok::End {
        return Err(p.unexpected());
    }
    Ok(match target {
        Some(n) => {
            vars.insert(n.clone(), v);
            format!("{n} = {v}")
        }
        None => v.to_string(),
    })
}

fn main() {
    let mut vars = BTreeMap::new();
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        if line.trim().is_empty() {
            continue;
        }
        match run(&line, &mut vars) {
            Ok(s) => println!("{s}"),
            Err(e) => println!("error: {e}"),
        }
    }
}
```

```hint
Keep each token's column next to it. "Unexpected" errors are always about the token at the current
position, so one helper can format them.
```

```hint
Use `checked_add`, `checked_sub`, `checked_mul`, `checked_div`, `checked_rem` and `checked_neg`; they return
`None` on overflow (including `i64::MIN / -1`). Parse literals with `str::parse::<i64>` and map its error to
`overflow`.
```

```hint
Recognize `let NAME =` by looking at the first three tokens, then parse the rest as an expression. Only
insert into the variable map after the whole statement succeeded.
```

```stdin
let x = 6
let y = x * (2 + 5)
y % 5 - -x
let x = x / 0
x
z + 1
2 ^ 3
(1 + 2
1 + 2)
```

```expected
x = 6
y = 42
8
error: division by zero
6
error: unknown variable z
error: bad character '^' at column 3
error: unexpected end of input at column 7
error: unexpected ) at column 6
```

```stdin
9223372036854775807 + 1
-9223372036854775807 - 1
let m = -9223372036854775807 - 1
-m
m / -1
99999999999999999999
```

```expected
error: overflow
-9223372036854775808
m = -9223372036854775808
error: overflow
error: overflow
error: overflow
```

```stdin
let a1_ = 3 * -(2 - 5) % 4
a1_ * * 2
let let = 1
let b =
7 7

17 / -5 + 17 % -5
```

```expected hidden
a1_ = 1
error: unexpected * at column 7
let = 1
error: unexpected end of input at column 8
error: unexpected 7 at column 3
-1
```

```checks
must checked_ :: Detect overflow with checked arithmetic.
mustnot HashMap :: Use a BTreeMap (or a Vec) for the variables.
```
:::
