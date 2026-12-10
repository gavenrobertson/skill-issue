---
title: Traits versus Concepts and Abstract Base Classes
summary: What a trait is, how it differs from a C++ abstract base class and a C++20 concept, implementing traits for your own and foreign types, default methods, associated functions, associated types and associated consts, and calling a method when two traits share its name.
---

A **trait** is a named set of operations that a type promises to support. C++ has two features that each
cover half of that idea:

- an **abstract base class** (`virtual ... = 0`) names an interface, but it is welded to inheritance, object
  layout and dynamic dispatch;
- a **C++20 concept** describes requirements for templates, checked at compile time, but it is
  *structural*: any type whose expressions happen to compile satisfies it.

A Rust trait is *nominal* like a base class (a type implements it only if someone writes `impl Trait for
Type`) and *compile-time* like a concept (by default there is no vtable and no virtual call). You choose
dynamic dispatch separately, per use site, which is lesson 3 of this module.

## Defining and implementing a trait

:::compare An interface with two implementations
```cpp run
#include <iostream>
#include <string>

struct Shape {
    virtual ~Shape() = default;
    virtual double area() const = 0;
    virtual std::string name() const = 0;
};

struct Circle : Shape {
    double r;
    explicit Circle(double r) : r(r) {}
    double area() const override { return 3.14159 * r * r; }
    std::string name() const override { return "circle"; }
};

struct Rect : Shape {
    double w, h;
    Rect(double w, double h) : w(w), h(h) {}
    double area() const override { return w * h; }
    std::string name() const override { return "rect"; }
};

int main() {
    Circle c(1.0);
    Rect r(2.0, 3.0);
    std::cout << c.name() << ' ' << c.area() << '\n';
    std::cout << r.name() << ' ' << r.area() << '\n';
    std::cout << "sizeof(Circle) = " << sizeof(Circle) << '\n';
}
```

```output
circle 3.14159
rect 6
sizeof(Circle) = 16
```

```rust run
trait Shape {
    fn area(&self) -> f64;
    fn name(&self) -> String;
}

struct Circle {
    r: f64,
}

struct Rect {
    w: f64,
    h: f64,
}

impl Shape for Circle {
    fn area(&self) -> f64 { 3.14159 * self.r * self.r }
    fn name(&self) -> String { "circle".to_string() }
}

impl Shape for Rect {
    fn area(&self) -> f64 { self.w * self.h }
    fn name(&self) -> String { "rect".to_string() }
}

fn main() {
    let c = Circle { r: 1.0 };
    let r = Rect { w: 2.0, h: 3.0 };
    println!("{} {}", c.name(), c.area());
    println!("{} {}", r.name(), r.area());
    println!("size_of::<Circle>() = {}", std::mem::size_of::<Circle>());
}
```

```output
circle 3.14159
rect 6
size_of::<Circle>() = 8
```
:::

The programs print the same thing, but the types are built differently (sizes assume x86-64):

- The C++ `Circle` is 16 bytes: 8 for `r` and 8 for the **vptr** that every object of a polymorphic class
  carries, whether or not anyone ever calls through a base pointer. The Rust `Circle` is just its `f64`.
  The trait implementation lives beside the data, not inside it.
- The data (`struct`) and each interface (`impl Shape for Circle`) are separate blocks. A type can
  implement any number of traits without multiple inheritance, diamond problems or `virtual` bases, and
  you can add an implementation later, in another module, without touching the struct.
- `c.area()` in Rust is a direct call to `<Circle as Shape>::area`: there is no virtual call to
  devirtualize. In C++ `c.area()` on a concrete object is also direct, but through a `Shape&` it is
  virtual, and the choice is fixed when you write `virtual`.
- `&self` corresponds to a `const` member function, `&mut self` to a non-const one, `self` to a member
  that consumes the object (C++ has nothing quite like it; the nearest is an rvalue-qualified `&&` member).

There is no `override` keyword because there is no way to get it wrong: a method in an `impl Shape for`
block must match a method of `Shape`, or the impl does not compile.

```rust compile-error
trait Shape {
    fn area(&self) -> f64;
    fn name(&self) -> String;
}

struct Square {
    s: f64,
}

impl Shape for Square {
    fn area(&self) -> f64 { self.s * self.s }
    // forgot name(): error[E0046]: not all trait items implemented, missing: `name`
    fn perimeter(&self) -> f64 { 4.0 * self.s }
    // error[E0407]: method `perimeter` is not a member of trait `Shape`
}

fn main() {
    println!("{}", Square { s: 2.0 }.area());
}
```

Methods that are not part of the trait go in an ordinary inherent `impl Square { ... }` block.

## Nominal, not structural: traits versus concepts

A concept is satisfied by anything whose syntax fits. That is convenient and occasionally wrong:

:::compare Who satisfies the interface?
```cpp run
#include <concepts>
#include <iostream>

template <typename T>
concept HasArea = requires(const T& t) {
    { t.area() } -> std::convertible_to<double>;
};

struct Square { double s; double area() const { return s * s; } };
// A land registry entry also has an "area", in hectares, and was never meant to be a shape.
struct Parcel { int id; double area() const { return 2.5; } };

double twice(const HasArea auto& x) { return 2 * x.area(); }

int main() {
    std::cout << twice(Square{3}) << '\n';
    std::cout << twice(Parcel{7}) << '\n';  // accepted: same spelling, different meaning
}
```

```output
18
5
```

```rust run
trait HasArea {
    fn area(&self) -> f64;
}

struct Square { s: f64 }
struct Parcel { id: u32 }

impl HasArea for Square {
    fn area(&self) -> f64 { self.s * self.s }
}

impl Parcel {
    // An inherent method with the same name does NOT make Parcel a HasArea.
    fn area(&self) -> f64 { 2.5 }
}

fn twice(x: &impl HasArea) -> f64 { 2.0 * x.area() }

fn main() {
    println!("{}", twice(&Square { s: 3.0 }));
    let p = Parcel { id: 7 };
    println!("parcel {} has {} ha", p.id, p.area());
    // twice(&p); // error[E0277]: the trait bound `Parcel: HasArea` is not satisfied
}
```

```output
18
parcel 7 has 2.5 ha
```
:::

In Rust, implementing a trait is a deliberate statement: "this type means what the trait means". That is why
traits can carry *semantic* contracts the compiler can't check, like "`Eq` is reflexive" or "`Hash` agrees
with `Eq`". A concept can only check syntax.

The flip side is that you can implement your trait for types you did not write, including primitives. In
C++ you cannot add a member function to `int`; you'd write a free function and rely on overloading or ADL.

```rust run
trait Describe {
    fn describe(&self) -> String;
}

impl Describe for i32 {
    fn describe(&self) -> String {
        if *self < 0 { format!("{self} (negative)") } else { format!("{self}") }
    }
}

impl Describe for bool {
    fn describe(&self) -> String { if *self { "yes".into() } else { "no".into() } }
}

fn main() {
    println!("{}", (-4).describe());
    println!("{}", 12.describe());
    println!("{}", true.describe());
}
```

```output
-4 (negative)
12
yes
```

There is one limit (the **orphan rule**, lesson 5): either the trait or the type must be defined in your crate.
You can implement your trait for `i32`, or a standard trait for your type, but not a standard trait for a
standard type.

## Default methods

A trait method can have a body. Implementors get it for free and may replace it. This is a C++ virtual
function with a default implementation, and default methods that call required methods are the
**template method** pattern (C++'s non-virtual interface idiom) without the inheritance.

:::compare A default method built on required ones
```cpp run
#include <iostream>
#include <string>

struct Shape {
    virtual ~Shape() = default;
    virtual double area() const = 0;
    virtual std::string name() const = 0;
    virtual std::string describe() const {
        return name() + " with area " + std::to_string(area());
    }
};

struct Square : Shape {
    double s;
    explicit Square(double s) : s(s) {}
    double area() const override { return s * s; }
    std::string name() const override { return "square"; }
};

struct Dot : Shape {
    double area() const override { return 0; }
    std::string name() const override { return "dot"; }
    std::string describe() const override { return "just a dot"; }
};

int main() {
    std::cout << Square(1.5).describe() << '\n';
    std::cout << Dot().describe() << '\n';
}
```

```output
square with area 2.250000
just a dot
```

```rust run
trait Shape {
    fn area(&self) -> f64;
    fn name(&self) -> String;
    fn describe(&self) -> String {
        format!("{} with area {:.6}", self.name(), self.area())
    }
}

struct Square { s: f64 }
struct Dot;

impl Shape for Square {
    fn area(&self) -> f64 { self.s * self.s }
    fn name(&self) -> String { "square".into() }
}

impl Shape for Dot {
    fn area(&self) -> f64 { 0.0 }
    fn name(&self) -> String { "dot".into() }
    fn describe(&self) -> String { "just a dot".into() }
}

fn main() {
    println!("{}", Square { s: 1.5 }.describe());
    println!("{}", Dot.describe());
}
```

```output
square with area 2.250000
just a dot
```
:::

A default method cannot touch fields: a trait knows nothing about the implementor's layout, only about the
other trait items. (C++ base classes can hold data members; traits never do. Shared *data* goes in a struct
that the implementors contain, which is composition instead of inheritance.)

## Associated functions: constructors in a trait

A trait item without `self` is an **associated function**. Combined with `Self` (the implementing type) it
expresses "every implementor can make one of itself", which in C++ you'd require in a concept with
`T::zero()` or `T{}`.

```rust run
trait Zero {
    fn zero() -> Self;
    fn is_zero(&self) -> bool;
}

impl Zero for i64 {
    fn zero() -> Self { 0 }
    fn is_zero(&self) -> bool { *self == 0 }
}

impl Zero for String {
    fn zero() -> Self { String::new() }
    fn is_zero(&self) -> bool { self.is_empty() }
}

fn main() {
    let a = i64::zero();
    let s: String = Zero::zero(); // the type annotation picks the impl
    println!("{} {} {}", a, a.is_zero(), s.is_zero());
}
```

```output
0 true true
```

## Associated types and associated consts

Sometimes an implementor must also choose a *type* or a *constant*. In C++ that is a member typedef or a
`static constexpr` member that templates read with `typename T::value_type` or `T::sides`. In Rust they
are declared in the trait, so the requirement is explicit and checked:

:::compare A type and a constant chosen by each implementor
```cpp run
#include <iostream>
#include <string>

struct Triangle {
    using Label = char;
    static constexpr int sides = 3;
    Label label() const { return 'T'; }
};

struct Hexagon {
    using Label = std::string;
    static constexpr int sides = 6;
    Label label() const { return "hex"; }
};

template <typename P>
void show(const P& p) {
    typename P::Label l = p.label();
    std::cout << l << " has " << P::sides << " sides\n";
}

int main() {
    show(Triangle{});
    show(Hexagon{});
}
```

```output
T has 3 sides
hex has 6 sides
```

```rust run
use std::fmt::Display;

trait Polygon {
    type Label: Display; // each implementor picks one type, which must be printable
    const SIDES: u32;
    fn label(&self) -> Self::Label;
}

struct Triangle;
struct Hexagon;

impl Polygon for Triangle {
    type Label = char;
    const SIDES: u32 = 3;
    fn label(&self) -> char { 'T' }
}

impl Polygon for Hexagon {
    type Label = String;
    const SIDES: u32 = 6;
    fn label(&self) -> String { "hex".into() }
}

fn show<P: Polygon>(p: &P) {
    let l = p.label();
    println!("{} has {} sides", l, P::SIDES);
}

fn main() {
    show(&Triangle);
    show(&Hexagon);
}
```

```output
T has 3 sides
hex has 6 sides
```
:::

Note the bound `type Label: Display`. In C++ nothing says that `Label` must be printable; if some `P::Label`
has no `operator<<`, the error appears inside `show`, at instantiation. In Rust `show` is checked once,
against the trait, and a bad implementor is rejected at its `impl` (lesson 2 makes this point in detail).

The most famous associated type is `Iterator::Item`:

```rust
trait Iterator {
    type Item;
    fn next(&mut self) -> Option<Self::Item>;
    // ...plus about 75 default methods: map, filter, sum, ...
}
```

**Associated type or generic parameter?** `trait Iterator<Item>` would let one type implement
`Iterator<i32>` *and* `Iterator<String>`, and every caller would have to say which. An associated type says
"there is exactly one `Item` per implementing type", so it is inferred. Use a generic parameter when several
implementations per type make sense: `From<T>` is generic because `String` is constructible `From<&str>`,
`From<char>`, `From<Box<str>>`...

## When two traits share a method name

Two traits may define a method with the same name, and a type may implement both. Calling it with method
syntax is then ambiguous, and you name the trait, like `d.Base::f()` in C++:

```rust run
trait Pilot { fn fly(&self) -> String; }
trait Wizard { fn fly(&self) -> String; }

struct Human;

impl Pilot for Human { fn fly(&self) -> String { "this is your captain speaking".into() } }
impl Wizard for Human { fn fly(&self) -> String { "up!".into() } }

fn main() {
    let h = Human;
    // h.fly(); // error[E0034]: multiple applicable items in scope
    println!("{}", Pilot::fly(&h));
    println!("{}", <Human as Wizard>::fly(&h)); // fully qualified syntax
}
```

```output
this is your captain speaking
up!
```

> **Note:** a trait's methods are only callable when the trait is **in scope**. If `Shape` is defined in
> module `geometry`, code elsewhere needs `use geometry::Shape;` before `c.area()` resolves. The compiler's
> error message suggests the `use` line. The standard prelude brings the common traits (`Clone`,
> `Iterator`, `ToString`, ...) into scope automatically.

:::quiz
`struct Point { x: f64, y: f64 }` implements five traits, each with three methods. On x86-64, what is
`std::mem::size_of::<Point>()`?

- [x] 16
- [ ] 24
- [ ] 56
- [ ] it depends on which traits are implemented

Trait implementations add no data to the type: no vptr, no per-trait pointer. A C++ class with a virtual
function would be 24 bytes (two doubles plus the vptr).
:::

:::quiz
Why is `Item` an *associated type* of `Iterator` rather than a generic parameter `Iterator<Item>`?

- [ ] Associated types are faster at run time
- [x] Each iterator type yields exactly one item type, so it can be inferred instead of spelled out
- [ ] Generic traits cannot have default methods
- [ ] Associated types can be changed after the impl is written

With an associated type there is at most one `impl Iterator for Counter`, so `counter.next()` has one
possible meaning and `Item` is known from the type alone. A generic trait allows many impls per type, which
is right for `From<T>` but would make every iterator call ambiguous.
:::

:::exercise Shapes with a default method {easy}
The starter defines a `Shape` trait with two required methods and a **default** method `describe`, plus three
structs. Implement `Shape` for `Circle`, `Rect` and `Square` (use `3.14159` for pi), and finish `main`.

**Input:** lines of `circle R`, `rect W H` or `square S`.
**Output:** for each line, `describe()`, which is `NAME: area A` with the area printed with 2 decimals.
A `Square`'s describe is special: it prints `square: area A (side S)`, with `S` printed with 2 decimals, so
override `describe` for `Square` only.

```rust starter
use std::io::{self, Read};

trait Shape {
    fn area(&self) -> f64;
    fn name(&self) -> String;
    fn describe(&self) -> String {
        format!("{}: area {:.2}", self.name(), self.area())
    }
}

struct Circle { r: f64 }
struct Rect { w: f64, h: f64 }
struct Square { s: f64 }

// TODO: impl Shape for Circle, Rect and Square

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.is_empty() {
            continue;
        }
        let nums: Vec<f64> = parts[1..].iter().map(|p| p.parse().unwrap()).collect();
        // TODO: build the right shape and print its describe()
        let _ = nums;
    }
}
```

```rust solution
use std::io::{self, Read};

trait Shape {
    fn area(&self) -> f64;
    fn name(&self) -> String;
    fn describe(&self) -> String {
        format!("{}: area {:.2}", self.name(), self.area())
    }
}

struct Circle { r: f64 }
struct Rect { w: f64, h: f64 }
struct Square { s: f64 }

impl Shape for Circle {
    fn area(&self) -> f64 { 3.14159 * self.r * self.r }
    fn name(&self) -> String { "circle".to_string() }
}

impl Shape for Rect {
    fn area(&self) -> f64 { self.w * self.h }
    fn name(&self) -> String { "rect".to_string() }
}

impl Shape for Square {
    fn area(&self) -> f64 { self.s * self.s }
    fn name(&self) -> String { "square".to_string() }
    fn describe(&self) -> String {
        format!("square: area {:.2} (side {:.2})", self.area(), self.s)
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.is_empty() {
            continue;
        }
        let nums: Vec<f64> = parts[1..].iter().map(|p| p.parse().unwrap()).collect();
        let text = match parts[0] {
            "circle" => Circle { r: nums[0] }.describe(),
            "rect" => Rect { w: nums[0], h: nums[1] }.describe(),
            _ => Square { s: nums[0] }.describe(),
        };
        println!("{text}");
    }
}
```

```hint
`impl Shape for Circle { fn area(&self) -> f64 { ... } fn name(&self) -> String { ... } }`. Only `Square`'s
impl block contains a `describe`.
```

```stdin
circle 1
rect 2 3.5
square 1.5
```

```expected
circle: area 3.14
rect: area 7.00
square: area 2.25 (side 1.50)
```

```stdin
circle 2
square 0
rect 0.5 0.5
```

```expected hidden
circle: area 12.57
square: area 0.00 (side 0.00)
rect: area 0.25
```

```checks
must impl\s+Shape\s+for\s+Circle :: Implement Shape for Circle.
must impl\s+Shape\s+for\s+Square :: Implement Shape for Square.
```
:::

:::exercise Port the Animal hierarchy {medium}
Port this C++ class hierarchy to a Rust trait. `legs()` has a default, `speak()` is built from the other
methods and is never overridden.

```cpp
struct Animal {
    virtual ~Animal() = default;
    virtual std::string name() const = 0;
    virtual std::string sound() const = 0;
    virtual int legs() const { return 4; }
    std::string speak() const {           // non-virtual: same for everyone
        return name() + " (" + std::to_string(legs()) + " legs) says " + sound();
    }
};
struct Dog : Animal   { std::string name() const override { return "dog"; }
                        std::string sound() const override { return "woof"; } };
struct Bird : Animal  { std::string name() const override { return "bird"; }
                        std::string sound() const override { return "tweet"; }
                        int legs() const override { return 2; } };
struct Snake : Animal { std::string name() const override { return "snake"; }
                        std::string sound() const override { return "hiss"; }
                        int legs() const override { return 0; } };
```

**Input:** one animal name per line (`dog`, `bird` or `snake`); any other word is unknown.
**Output:** `speak()` for each known animal, or `unknown animal: WORD`. Finally print `total legs: N`
summed over the known animals.

```rust starter
use std::io::{self, Read};

// TODO: trait Animal with name, sound, legs (default 4) and speak (default, built from the others)

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let total = 0;
    for word in input.split_whitespace() {
        let _ = word;
    }
    println!("total legs: {total}");
}
```

```rust solution
use std::io::{self, Read};

trait Animal {
    fn name(&self) -> String;
    fn sound(&self) -> String;
    fn legs(&self) -> u32 { 4 }
    fn speak(&self) -> String {
        format!("{} ({} legs) says {}", self.name(), self.legs(), self.sound())
    }
}

struct Dog;
struct Bird;
struct Snake;

impl Animal for Dog {
    fn name(&self) -> String { "dog".into() }
    fn sound(&self) -> String { "woof".into() }
}

impl Animal for Bird {
    fn name(&self) -> String { "bird".into() }
    fn sound(&self) -> String { "tweet".into() }
    fn legs(&self) -> u32 { 2 }
}

impl Animal for Snake {
    fn name(&self) -> String { "snake".into() }
    fn sound(&self) -> String { "hiss".into() }
    fn legs(&self) -> u32 { 0 }
}

fn report(a: &impl Animal) -> u32 {
    println!("{}", a.speak());
    a.legs()
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut total = 0;
    for word in input.split_whitespace() {
        total += match word {
            "dog" => report(&Dog),
            "bird" => report(&Bird),
            "snake" => report(&Snake),
            other => {
                println!("unknown animal: {other}");
                0
            }
        };
    }
    println!("total legs: {total}");
}
```

```hint
Write `speak` as a default method in the trait; Rust has no "non-virtual" keyword, you simply never override
it. `Dog` doesn't mention `legs` at all.
```

```hint
A small helper `fn report(a: &impl Animal) -> u32` that prints and returns the legs keeps `main` short.
```

```stdin
dog
bird
snake
```

```expected
dog (4 legs) says woof
bird (2 legs) says tweet
snake (0 legs) says hiss
total legs: 6
```

```stdin
cat
dog
dog
```

```expected hidden
unknown animal: cat
dog (4 legs) says woof
dog (4 legs) says woof
total legs: 8
```

```checks
must trait\s+Animal :: Define an Animal trait.
must fn\s+legs\s*\(\s*&self\s*\)\s*->\s*\w+\s*\{ :: Give legs() a default body in the trait.
```
:::

:::exercise Decoders with associated types {medium}
Implement the `Decoder` trait for three decoders. Each picks its own `Output` type (an associated type that
must implement `Display`) and its own `TAG` constant. The generic `report` function is already written.

- `HexDecoder`: `TAG = "hex"`, `Output = u32`; parses hexadecimal digits (`ff` is 255). Use
  `u32::from_str_radix(s, 16).ok()`.
- `BoolDecoder`: `TAG = "bool"`, `Output = bool`; `yes`/`true`/`1` are `true`, `no`/`false`/`0` are `false`,
  anything else fails.
- `RangeDecoder`: `TAG = "range"`, `Output = u64`; input `A..B` with `A <= B` (both `u64`) decodes to the
  number of integers in the half-open range, `B - A`. Anything else (including `A > B`) fails.

**Input:** lines `KIND PAYLOAD`, where `KIND` is `hex`, `bool` or `range`.
**Output:** what `report` prints.

```rust starter
use std::fmt::Display;
use std::io::{self, Read};

trait Decoder {
    type Output: Display;
    const TAG: &'static str;
    fn decode(&self, s: &str) -> Option<Self::Output>;
}

struct HexDecoder;
struct BoolDecoder;
struct RangeDecoder;

// TODO: three impls

fn report<D: Decoder>(d: &D, payload: &str) {
    match d.decode(payload) {
        Some(v) => println!("{} {} -> {}", D::TAG, payload, v),
        None => println!("{} {} -> error", D::TAG, payload),
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let Some((kind, payload)) = line.split_once(' ') else { continue };
        // TODO: call report with the right decoder
        let _ = (kind, payload);
    }
}
```

```rust solution
use std::fmt::Display;
use std::io::{self, Read};

trait Decoder {
    type Output: Display;
    const TAG: &'static str;
    fn decode(&self, s: &str) -> Option<Self::Output>;
}

struct HexDecoder;
struct BoolDecoder;
struct RangeDecoder;

impl Decoder for HexDecoder {
    type Output = u32;
    const TAG: &'static str = "hex";
    fn decode(&self, s: &str) -> Option<u32> {
        u32::from_str_radix(s, 16).ok()
    }
}

impl Decoder for BoolDecoder {
    type Output = bool;
    const TAG: &'static str = "bool";
    fn decode(&self, s: &str) -> Option<bool> {
        match s {
            "yes" | "true" | "1" => Some(true),
            "no" | "false" | "0" => Some(false),
            _ => None,
        }
    }
}

impl Decoder for RangeDecoder {
    type Output = u64;
    const TAG: &'static str = "range";
    fn decode(&self, s: &str) -> Option<u64> {
        let (a, b) = s.split_once("..")?;
        let a: u64 = a.parse().ok()?;
        let b: u64 = b.parse().ok()?;
        b.checked_sub(a)
    }
}

fn report<D: Decoder>(d: &D, payload: &str) {
    match d.decode(payload) {
        Some(v) => println!("{} {} -> {}", D::TAG, payload, v),
        None => println!("{} {} -> error", D::TAG, payload),
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let Some((kind, payload)) = line.split_once(' ') else { continue };
        match kind {
            "hex" => report(&HexDecoder, payload),
            "bool" => report(&BoolDecoder, payload),
            "range" => report(&RangeDecoder, payload),
            _ => println!("unknown decoder {kind}"),
        }
    }
}
```

```hint
Inside the impl, write `type Output = u32;` and `const TAG: &'static str = "hex";`. The method signature can
say `Option<Self::Output>` or the concrete `Option<u32>`; both mean the same.
```

```hint
For the range, `split_once("..")` then `?` on each step. `b.checked_sub(a)` is `None` exactly when `a > b`.
```

```stdin
hex ff
bool yes
range 3..10
hex zz
```

```expected
hex ff -> 255
bool yes -> true
range 3..10 -> 7
hex zz -> error
```

```stdin
bool maybe
bool 0
range 10..3
range 5..5
hex 10
range a..b
```

```expected hidden
bool maybe -> error
bool 0 -> false
range 10..3 -> error
range 5..5 -> 0
hex 10 -> 16
range a..b -> error
```

```checks
must type\s+Output\s*= :: Choose the associated type with `type Output = ...` in each impl.
must const\s+TAG\s*: :: Define the associated const TAG in each impl.
```
:::
