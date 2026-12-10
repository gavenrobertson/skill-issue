---
title: Structs, impl Blocks and Methods
summary: Structs, field init shorthand and update syntax, tuple structs and newtypes, unit structs, impl blocks, methods taking self, &self and &mut self versus this, const member functions and ref-qualifiers, associated functions as constructors, Default, derived traits and a first Display implementation.
---

## Defining and building structs

:::compare A plain data type
```cpp run
#include <iostream>
#include <string>

struct User {
    std::string name;
    int age;
    bool active = true;
};

int main() {
    User u{"Ada", 36};                 // aggregate init, active defaults to true
    User older = u;                    // copy
    older.age += 1;
    std::cout << u.name << ' ' << u.age << ' ' << older.age << ' ' << older.active << '\n';
}
```

```output
Ada 36 37 1
```

```rust run
struct User {
    name: String,
    age: u32,
    active: bool,
}

fn main() {
    let name = String::from("Ada");
    let u = User { name, age: 36, active: true }; // `name` is shorthand for `name: name`
    let older = User { age: u.age + 1, ..u };      // the rest from u (moves u.name!)
    println!("{} {} {}", older.name, older.age, older.active);
    println!("{}", u.age);                          // fine: age is Copy, only name moved
}
```

```output
Ada 37 true
36
```
:::

- A struct literal names **every** field (`User { name: ..., age: ... }`); there's no positional
  initialization and no default member initializers. (For defaults, see `Default` below.)
- **Field init shorthand**: `User { name, age }` when a variable has the field's name.
- **Struct update syntax** `..u` takes the remaining fields from another value. It **moves** the fields it
  takes, so `u.name` is gone afterwards, while `u.age` (a `Copy` type) is still usable. Rust tracks moves per
  field.
- Mutability belongs to the binding, not to fields: `let mut u` makes all fields assignable. There's no
  `mutable` keyword and no per-field `const`.

## Tuple structs, newtypes and unit structs

```rust run
struct Rgb(u8, u8, u8);      // tuple struct: fields are .0 .1 .2
struct Meters(f64);          // a "newtype": one field, a distinct type
struct Marker;               // unit struct: no data at all

fn main() {
    let red = Rgb(255, 0, 0);
    let Rgb(r, g, b) = red;  // destructure
    let height = Meters(1.85);
    let _m = Marker;
    println!("{r} {g} {b} {} {}", red.0, height.0);
}
```

```output
255 0 0 255 1.85
```

The **newtype** pattern is the idiomatic way to get a distinct type with zero overhead. `Meters(f64)` and
`Feet(f64)` can't be mixed up, while in C++ `using Meters = double;` is only an alias (you'd need a wrapper
`struct` and operator overloads). The wrapper compiles to the bare `f64`.

## Methods: impl blocks

C++ declares member functions inside the class. Rust keeps data and behavior apart: the `struct` holds fields,
and one or more `impl` blocks hold functions.

:::compare A counter with methods
```cpp run
#include <iostream>
#include <utility>

class Counter {
public:
    explicit Counter(int start) : count_(start) {}
    static Counter zero() { return Counter(0); }
    int get() const { return count_; }          // const member function
    void bump(int by) { count_ += by; }         // non-const
    int finish() && { return count_ * 10; }     // only callable on rvalues
private:
    int count_;
};

int main() {
    Counter c = Counter::zero();
    c.bump(3);
    c.bump(4);
    std::cout << c.get() << ' ' << std::move(c).finish() << '\n';
}
```

```output
7 70
```

```rust run
struct Counter {
    count: i32,
}

impl Counter {
    fn new(start: i32) -> Self {
        Counter { count: start }
    }
    fn zero() -> Self {
        Self::new(0)
    }
    fn get(&self) -> i32 {
        self.count
    }
    fn bump(&mut self, by: i32) {
        self.count += by;
    }
    fn finish(self) -> i32 {
        self.count * 10 // consumes the counter
    }
}

fn main() {
    let mut c = Counter::zero();
    c.bump(3);
    c.bump(4);
    println!("{} {}", c.get(), c.finish());
}
```

```output
7 70
```
:::

The first parameter decides what a method may do with the object, and maps neatly onto C++:

| Rust | Means | C++ equivalent |
| --- | --- | --- |
| `fn get(&self)` | borrows the object read-only | `int get() const` |
| `fn bump(&mut self)` | borrows it mutably | a non-const member function |
| `fn finish(self)` | takes ownership; the object is consumed | roughly `&&`-qualified, but the caller really can't use it afterwards |
| no `self` | an **associated function** | a `static` member function |

`self` is always explicit and always named `self`, and there's no implicit `this->`: a field is always
`self.count`. `Self` (capital S) is an alias for the type being implemented.

The call `c.bump(3)` is sugar for `Counter::bump(&mut c, 3)`: Rust borrows `c` automatically with the right
kind of reference (auto-ref). Calling a `&mut self` method on an immutable binding is a compile error, just like
calling a non-const member function on a `const` object:

:::compare Calling a mutating method on an immutable value
```cpp compile-error
struct Counter {
    int count = 0;
    void bump() { ++count; }
};

int main() {
    const Counter c;
    c.bump(); // error: passing 'const Counter' as 'this' discards qualifiers
}
```

```rust compile-error
struct Counter {
    count: i32,
}

impl Counter {
    fn bump(&mut self) {
        self.count += 1;
    }
}

fn main() {
    let c = Counter { count: 0 };
    c.bump(); // error[E0596]: cannot borrow `c` as mutable, as it is not declared as mutable
}
```
:::

And calling a method after a `self`-consuming one is a use after move (E0382), which C++ can't express:
`std::move(c).finish()` followed by `c.get()` compiles fine.

## Constructors are just functions

Rust has **no constructors**. A struct literal is the only primitive way to create a value, and it requires
every field, so a value can never be half-initialized. By convention a type provides associated functions:

- `new(...)` for the main way to construct it (just a convention, not a keyword);
- descriptive names for alternatives: `String::with_capacity(n)`, `Vec::from(...)`, `Counter::zero()`;
- `Default` for a "zero" value.

Because there's no overloading, the alternatives get **names** instead of different parameter lists, which
tends to make call sites clearer: `Duration::from_secs(5)` vs `Duration::from_millis(5)` instead of
`std::chrono::seconds(5)` vs `milliseconds(5)`, which is the same idea in C++.

If a field is private, code outside the module can't use a struct literal, so `new` is the only way in, and it
can validate. Privacy in Rust is per **module**, not per type: everything in the same file (module) can see
private fields. Exercises here are single files, so `pub` doesn't come up much; the track's module lesson covers
it.

## Deriving common traits

Some behavior that C++ generates implicitly (copy, comparison in C++20 with `= default`) is opt-in in Rust via
`#[derive]`:

```rust run
#[derive(Debug, Clone, PartialEq, Default)]
struct Config {
    name: String,
    retries: u32,
    verbose: bool,
}

fn main() {
    let a = Config { name: "svc".to_string(), retries: 3, ..Default::default() };
    let b = a.clone();
    println!("{:?}", a);
    println!("{}", a == b);
    println!("{:?}", Config::default());
}
```

```output
Config { name: "svc", retries: 3, verbose: false }
true
Config { name: "", retries: 0, verbose: false }
```

| Derive | Gives you | C++ |
| --- | --- | --- |
| `Debug` | `{:?}` formatting | (nothing standard) |
| `Clone` / `Copy` | `.clone()` / implicit copy | copy constructor |
| `PartialEq` / `Eq` | `==` and `!=`, field by field | `bool operator==(const T&) const = default;` |
| `PartialOrd` / `Ord` | `<`, `>`, `cmp`, lexicographic by field order | `auto operator<=>(const T&) const = default;` |
| `Hash` | usable as a `HashMap` key | a `std::hash` specialization |
| `Default` | `T::default()` with every field defaulted | default member initializers + a default constructor |

## Display: your own {} formatting

`Debug` is derived; `Display` (what `{}` uses) must be written, because only you know how your type should look
to users. It's a trait implementation, which later lessons explain in full; the shape is always the same:

```rust run
use std::fmt;

struct Point {
    x: i32,
    y: i32,
}

impl fmt::Display for Point {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "({}, {})", self.x, self.y)
    }
}

fn main() {
    let p = Point { x: 3, y: -1 };
    println!("{p}");
    let s = p.to_string(); // any Display type gets to_string()
    println!("{} chars", s.len());
}
```

```output
(3, -1)
7 chars
```

That's the C++ `std::ostream& operator<<(std::ostream&, const Point&)` (or a `std::formatter`
specialization), with one bonus: implementing `Display` gives you `.to_string()` for free.

:::quiz
Which method signature lets `main` call `r.grow()` on `let mut r = Rect { .. };` and still use `r` afterwards,
with `grow` modifying it?

- [ ] `fn grow(self)`
- [ ] `fn grow(&self)`
- [x] `fn grow(&mut self)`
- [ ] `fn grow()`

`&self` can't modify; `self` consumes `r`, so it couldn't be used afterwards; without `self` it's an associated
function, called as `Rect::grow()`.
:::

:::quiz
What does this print?

```rust
#[derive(Debug)]
struct P {
    a: String,
    b: u8,
}

fn main() {
    let x = P { a: "x".to_string(), b: 1 };
    let y = P { b: 2, ..x };
    println!("{} {:?}", x.b, y);
}
```

- [x] `1 P { a: "x", b: 2 }`
- [ ] It doesn't compile: `x` was moved
- [ ] `2 P { a: "x", b: 2 }`
- [ ] `1 P { b: 2, a: "x" }`

`..x` moves only the fields it takes, here `a`. `x.b` is a `u8` that was never moved, so it can still be read.
Using `x.a` or `x` as a whole would be E0382. Debug prints fields in declaration order.
:::

:::exercise Rectangle methods {easy}
Implement `Rect` with:

- `fn new(w: u32, h: u32) -> Self`
- `fn area(&self) -> u32`
- `fn scale(&mut self, k: u32)` multiplying both sides by `k`
- `fn fits_inside(&self, other: &Rect) -> bool`: true if this rectangle fits inside `other` without rotating
  (both sides less than or equal)

**Input:** lines `W1 H1 W2 H2 K`. **Output:** for each line, `area A1 A2, fits BOOL`, then scale the first
rectangle by `K` and print `scaled AREA, fits BOOL`.

```rust starter
use std::io::Read;

struct Rect {
    w: u32,
    h: u32,
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let n: Vec<u32> = line.split_whitespace().map(|w| w.parse().unwrap()).collect();
        let a = Rect { w: n[0], h: n[1] };
        println!("area {}", a.w * a.h);
    }
}
```

```rust solution
use std::io::Read;

struct Rect {
    w: u32,
    h: u32,
}

impl Rect {
    fn new(w: u32, h: u32) -> Self {
        Rect { w, h }
    }
    fn area(&self) -> u32 {
        self.w * self.h
    }
    fn scale(&mut self, k: u32) {
        self.w *= k;
        self.h *= k;
    }
    fn fits_inside(&self, other: &Rect) -> bool {
        self.w <= other.w && self.h <= other.h
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let n: Vec<u32> = line.split_whitespace().map(|w| w.parse().unwrap()).collect();
        let mut a = Rect::new(n[0], n[1]);
        let b = Rect::new(n[2], n[3]);
        println!("area {} {}, fits {}", a.area(), b.area(), a.fits_inside(&b));
        a.scale(n[4]);
        println!("scaled {}, fits {}", a.area(), a.fits_inside(&b));
    }
}
```

```hint
`Rect { w, h }` uses the field init shorthand. The scaled rectangle must be declared `let mut`.
```

```stdin
2 3 4 6 2
5 1 4 4 1
```

```expected
area 6 24, fits true
scaled 24, fits true
area 5 16, fits false
scaled 5, fits false
```

```stdin
1 1 3 2 3
```

```expected hidden
area 1 6, fits true
scaled 9, fits false
```

```checks
must impl\s+Rect :: Put the methods in an impl Rect block.
must fn\s+area\s*\(\s*&self\s*\) :: area only reads: take &self.
must fn\s+scale\s*\(\s*&mut\s+self :: scale modifies: take &mut self.
```
:::

:::exercise Port the bank account {medium}
Port this C++ class to a Rust struct with an `impl` block. Map `open` to an associated function, `const`
member functions to `&self`, and the others to `&mut self`.

```cpp
#include <iostream>
#include <string>

class Account {
public:
    static Account open(std::string owner) { return Account(std::move(owner)); }
    void deposit(long amount) { balance_ += amount; ++ops_; }
    bool withdraw(long amount) {
        if (amount > balance_) return false;
        balance_ -= amount;
        ++ops_;
        return true;
    }
    long balance() const { return balance_; }
    std::string summary() const {
        return owner_ + ": " + std::to_string(balance_) + " after " + std::to_string(ops_) + " ops";
    }
private:
    explicit Account(std::string owner) : owner_(std::move(owner)) {}
    std::string owner_;
    long balance_ = 0;
    int ops_ = 0;
};

int main() {
    std::string owner, cmd;
    std::cin >> owner;
    Account acct = Account::open(owner);
    long amount;
    while (std::cin >> cmd >> amount) {
        if (cmd == "deposit") acct.deposit(amount);
        else if (cmd == "withdraw" && !acct.withdraw(amount))
            std::cout << "declined " << amount << " (balance " << acct.balance() << ")\n";
    }
    std::cout << acct.summary() << '\n';
}
```

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut tokens = input.split_whitespace();
    let owner = tokens.next().unwrap();
    println!("{owner}: 0 after 0 ops");
}
```

```rust solution
use std::io::Read;

struct Account {
    owner: String,
    balance: i64,
    ops: u32,
}

impl Account {
    fn open(owner: &str) -> Self {
        Account { owner: owner.to_string(), balance: 0, ops: 0 }
    }
    fn deposit(&mut self, amount: i64) {
        self.balance += amount;
        self.ops += 1;
    }
    fn withdraw(&mut self, amount: i64) -> bool {
        if amount > self.balance {
            return false;
        }
        self.balance -= amount;
        self.ops += 1;
        true
    }
    fn balance(&self) -> i64 {
        self.balance
    }
    fn summary(&self) -> String {
        format!("{}: {} after {} ops", self.owner, self.balance, self.ops)
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut tokens = input.split_whitespace();
    let owner = tokens.next().unwrap();
    let mut acct = Account::open(owner);
    while let (Some(cmd), Some(amount)) = (tokens.next(), tokens.next()) {
        let amount: i64 = amount.parse().unwrap();
        if cmd == "deposit" {
            acct.deposit(amount);
        } else if cmd == "withdraw" && !acct.withdraw(amount) {
            println!("declined {amount} (balance {})", acct.balance());
        }
    }
    println!("{}", acct.summary());
}
```

```hint
A method and a field can share a name (`balance`): `acct.balance()` calls the method, `self.balance` reads the
field.
```

```hint
To read `cmd amount` pairs from the token iterator: `while let (Some(cmd), Some(amount)) = (tokens.next(),
tokens.next()) { ... }`, or a `loop` that breaks when either is `None`.
```

```stdin
ada
deposit 100
withdraw 30
withdraw 100
deposit 5
```

```expected
declined 100 (balance 70)
ada: 75 after 3 ops
```

```stdin
bob
```

```expected hidden
bob: 0 after 0 ops
```

```stdin
eve
withdraw 1
deposit 1
withdraw 1
```

```expected hidden
declined 1 (balance 0)
eve: 0 after 2 ops
```

```checks
must impl\s+Account :: Implement the methods in an impl Account block.
must fn\s+balance\s*\(\s*&self\s*\) :: balance() is const in C++: take &self.
```
:::

:::exercise Temperature newtypes {medium}
Make Celsius and Fahrenheit **different types** so they can't be mixed up: tuple structs
`struct Celsius(f64);` and `struct Fahrenheit(f64);`, both deriving `Clone, Copy`, with methods
`Celsius::to_fahrenheit(self) -> Fahrenheit` (`F = C * 9/5 + 32`) and `Fahrenheit::to_celsius(self) -> Celsius`
(`C = (F - 32) * 5/9`).

**Input:** lines like `100F` or `-40C` (a number followed by a unit letter). **Output:** `IN = OUT` with both
temperatures to one decimal place and their units, e.g. `100.0F = 37.8C`.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let line = line.trim();
        let value: f64 = line[..line.len() - 1].parse().unwrap();
        println!("{value:.1}");
    }
}
```

```rust solution
use std::io::Read;

#[derive(Clone, Copy)]
struct Celsius(f64);

#[derive(Clone, Copy)]
struct Fahrenheit(f64);

impl Celsius {
    fn to_fahrenheit(self) -> Fahrenheit {
        Fahrenheit(self.0 * 9.0 / 5.0 + 32.0)
    }
}

impl Fahrenheit {
    fn to_celsius(self) -> Celsius {
        Celsius((self.0 - 32.0) * 5.0 / 9.0)
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let value: f64 = line[..line.len() - 1].parse().unwrap();
        if line.ends_with('F') {
            let f = Fahrenheit(value);
            let c = f.to_celsius();
            println!("{:.1}F = {:.1}C", f.0, c.0);
        } else {
            let c = Celsius(value);
            let f = c.to_fahrenheit();
            println!("{:.1}C = {:.1}F", c.0, f.0);
        }
    }
}
```

```hint
`self` (by value) is fine for small `Copy` types: the method gets its own copy, and the caller can keep using the
original.
```

```stdin
100F
-40C
36.6C
```

```expected
100.0F = 37.8C
-40.0C = -40.0F
36.6C = 97.9F
```

```stdin
32F
0C
451F
```

```expected hidden
32.0F = 0.0C
0.0C = 32.0F
451.0F = 232.8C
```

```checks
must struct\s+Celsius\s*\(\s*f64\s*\) :: Celsius should be a tuple struct wrapping f64.
must struct\s+Fahrenheit\s*\(\s*f64\s*\) :: Fahrenheit should be a tuple struct wrapping f64.
must fn\s+to_celsius\s*\(\s*self\s*\) :: Convert with methods taking self.
```
:::
