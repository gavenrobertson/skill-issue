---
title: Static and Dynamic Dispatch
summary: impl Trait versus dyn Trait, heterogeneous collections with Box<dyn Trait> versus vector<unique_ptr<Base>>, fat pointers and where Rust keeps the vtable compared with the C++ vptr, dyn compatibility, returning impl Trait versus Box<dyn Trait>, upcasting and downcasting, and how to choose.
---

In C++ the decision between compile-time and run-time polymorphism is made by the *type's author*: a
class either has `virtual` functions (and every object carries a vptr) or it doesn't, and generic code
over it is either a template or takes a `Base&`. In Rust the trait author decides nothing about dispatch.
The **user** of a trait picks, at each use site:

| You write | Dispatch | C++ analogue |
| --- | --- | --- |
| `fn f(x: &impl Shape)` or `fn f<T: Shape>(x: &T)` | static, one copy per type, inlinable | a template / constrained `auto` |
| `fn f(x: &dyn Shape)` | dynamic, one copy, call through a vtable | a function taking `const Shape&` |
| `Vec<Box<dyn Shape>>` | dynamic, heterogeneous | `std::vector<std::unique_ptr<Shape>>` |

## The same trait, both ways

:::compare Static and dynamic dispatch over one interface
```cpp run
#include <iostream>

struct Shape {
    virtual ~Shape() = default;
    virtual double area() const = 0;
};
struct Square : Shape {
    double s;
    explicit Square(double s) : s(s) {}
    double area() const override { return s * s; }
};

template <typename T>              // static: instantiated for Square
double twice_static(const T& x) { return 2 * x.area(); }

double twice_dynamic(const Shape& x) { return 2 * x.area(); } // virtual call

int main() {
    Square sq(3);
    std::cout << twice_static(sq) << ' ' << twice_dynamic(sq) << '\n';
}
```

```output
18 18
```

```rust run
trait Shape {
    fn area(&self) -> f64;
}

struct Square {
    s: f64,
}

impl Shape for Square {
    fn area(&self) -> f64 { self.s * self.s }
}

fn twice_static(x: &impl Shape) -> f64 { 2.0 * x.area() } // monomorphized

fn twice_dynamic(x: &dyn Shape) -> f64 { 2.0 * x.area() } // through a vtable

fn main() {
    let sq = Square { s: 3.0 };
    println!("{} {}", twice_static(&sq), twice_dynamic(&sq));
}
```

```output
18 18
```
:::

`Square` is identical in both Rust calls. `&sq` becomes a `&dyn Shape` by an implicit **unsizing
coercion** at the call: the compiler pairs the data pointer with a pointer to the `(Square, Shape)` vtable.
Nothing about `Square` had to opt in.

## Heterogeneous collections

`dyn Shape` is a type whose size isn't known at compile time (a circle and a rectangle have different
sizes), so it always lives behind a pointer: `&dyn Shape`, `Box<dyn Shape>`, `Rc<dyn Shape>`...

:::compare A vector of different shapes
```cpp run
#include <iostream>
#include <memory>
#include <string>
#include <vector>

struct Shape {
    virtual ~Shape() = default;
    virtual double area() const = 0;
    virtual std::string name() const = 0;
};
struct Circle : Shape {
    double r;
    explicit Circle(double r) : r(r) {}
    double area() const override { return 3.0 * r * r; }
    std::string name() const override { return "circle"; }
};
struct Rect : Shape {
    double w, h;
    Rect(double w, double h) : w(w), h(h) {}
    double area() const override { return w * h; }
    std::string name() const override { return "rect"; }
};

int main() {
    std::vector<std::unique_ptr<Shape>> shapes;
    shapes.push_back(std::make_unique<Circle>(1.0));
    shapes.push_back(std::make_unique<Rect>(2.0, 5.0));
    double total = 0;
    for (const auto& s : shapes) {
        std::cout << s->name() << ' ' << s->area() << '\n';
        total += s->area();
    }
    std::cout << "total " << total << '\n';
}
```

```output
circle 3
rect 10
total 13
```

```rust run
trait Shape {
    fn area(&self) -> f64;
    fn name(&self) -> String;
}

struct Circle { r: f64 }
struct Rect { w: f64, h: f64 }

impl Shape for Circle {
    fn area(&self) -> f64 { 3.0 * self.r * self.r }
    fn name(&self) -> String { "circle".into() }
}

impl Shape for Rect {
    fn area(&self) -> f64 { self.w * self.h }
    fn name(&self) -> String { "rect".into() }
}

fn main() {
    let shapes: Vec<Box<dyn Shape>> = vec![
        Box::new(Circle { r: 1.0 }),
        Box::new(Rect { w: 2.0, h: 5.0 }),
    ];
    let mut total = 0.0;
    for s in &shapes {
        println!("{} {}", s.name(), s.area());
        total += s.area();
    }
    println!("total {total}");
}
```

```output
circle 3
rect 10
total 13
```
:::

Two things the C++ version has to get right by hand are automatic in Rust:

- **The virtual destructor.** Delete a `Derived` through a `Base*` whose destructor isn't virtual and you
  get undefined behavior. A Rust vtable *always* contains the type's drop function, so dropping a
  `Box<dyn Shape>` runs the right destructor; there is nothing to forget.
- **Slicing.** `Shape s = circle;` in C++ copies only the base part. In Rust `dyn Shape` has no size, so
  `let s: dyn Shape = ...` is a compile error; you can't hold one by value.

## Fat pointers: where the vtable lives

C++ puts the vtable pointer **in the object**. Rust puts it **in the pointer**: a `&dyn Shape` is two
words, the data pointer and the vtable pointer. Slices and `str` use the same trick with a length instead
of a vtable. Sizes on x86-64:

:::compare Object and pointer sizes
```cpp run
#include <iostream>
#include <memory>
#include <span>
#include <string_view>

struct Shape {
    virtual ~Shape() = default;
    virtual double area() const = 0;
};
struct Circle : Shape {
    double r = 1;
    double area() const override { return 3 * r * r; }
};

int main() {
    std::cout << "Circle            " << sizeof(Circle) << '\n';
    std::cout << "Shape*            " << sizeof(Shape*) << '\n';
    std::cout << "unique_ptr<Shape> " << sizeof(std::unique_ptr<Shape>) << '\n';
    std::cout << "string_view       " << sizeof(std::string_view) << '\n';
    std::cout << "span<int>         " << sizeof(std::span<int>) << '\n';
}
```

```output
Circle            16
Shape*            8
unique_ptr<Shape> 8
string_view       16
span<int>         16
```

```rust run
use std::mem::size_of;

trait Shape {
    fn area(&self) -> f64;
}

struct Circle { r: f64 }

impl Shape for Circle {
    fn area(&self) -> f64 { 3.0 * self.r * self.r }
}

fn main() {
    println!("Circle             {}", size_of::<Circle>());
    println!("&Circle            {}", size_of::<&Circle>());
    println!("&dyn Shape         {}", size_of::<&dyn Shape>());
    println!("Box<dyn Shape>     {}", size_of::<Box<dyn Shape>>());
    println!("Option<Box<dyn ..>> {}", size_of::<Option<Box<dyn Shape>>>());
    println!("&str               {}", size_of::<&str>());
    println!("&[i32]             {}", size_of::<&[i32]>());
    let c = Circle { r: 1.0 };
    println!("area {}", (&c as &dyn Shape).area());
}
```

```output
Circle             8
&Circle            8
&dyn Shape         16
Box<dyn Shape>     16
Option<Box<dyn ..>> 16
&str               16
&[i32]             16
area 3
```
:::

The trade-off:

- C++: every object of a polymorphic class pays 8 bytes, even in a `std::vector<Circle>` where no virtual
  call ever happens; pointers stay thin.
- Rust: objects pay nothing; only pointers that are actually used polymorphically are fat. A
  `Vec<Box<dyn Shape>>` costs 16 bytes per element plus the heap object, the same total as C++'s 8-byte
  `unique_ptr` plus a 16-byte `Circle`.
- `Option<Box<dyn Shape>>` is still 16 bytes: a `Box` can never be null, so `None` uses the null pattern.
  That's the **niche optimization**, and why Rust's "nullable owning pointer" costs nothing extra.

A Rust vtable holds the drop function, the size and alignment of the concrete type, then one function
pointer per trait method. There is one vtable per *(type, trait)* pair, generated when a coercion to that
`dyn Trait` appears. That's why `i32` can become a `&dyn Display` without having been designed for it.

### Upcasting and downcasting

If `trait Shape: Named` (`Named` is a **supertrait**: every `Shape` must also be `Named`), a `&dyn Shape`
coerces to a `&dyn Named`, like a `Derived*` to a `Base*`. Going the other way, `dynamic_cast` has a
counterpart in `std::any::Any`, which works only for `'static` types and only to the exact concrete type:

```rust run
use std::any::Any;

trait Named {
    fn name(&self) -> String;
}

trait Shape: Named {
    fn area(&self) -> f64;
    fn as_any(&self) -> &dyn Any;
}

struct Square { s: f64 }

impl Named for Square {
    fn name(&self) -> String { "square".into() }
}

impl Shape for Square {
    fn area(&self) -> f64 { self.s * self.s }
    fn as_any(&self) -> &dyn Any { self }
}

fn main() {
    let sq = Square { s: 2.0 };
    let shape: &dyn Shape = &sq;
    let named: &dyn Named = shape; // upcasting coercion
    println!("{} {}", named.name(), shape.area());
    if let Some(concrete) = shape.as_any().downcast_ref::<Square>() {
        println!("it really is a Square with side {}", concrete.s);
    }
}
```

```output
square 4
it really is a Square with side 2
```

Downcasting is rare in idiomatic Rust. If you need to ask "which kind is it?", the set of kinds is usually
closed, and an **enum** (with exhaustive `match`) is the better tool, as `std::variant` often is in C++.

## Dyn compatibility

Not every trait can be a `dyn Trait`. A vtable needs a fixed set of function pointers, so the trait's
methods must be callable without knowing the concrete type. Two common things break that:

- a **generic method** (`fn visit<T>(&self, t: T)`): there would be one vtable entry per `T`, unboundedly
  many. C++ has the same rule: a member function template can't be `virtual`.
- a method that returns `Self` or takes `Self` by value: the caller doesn't know the size of `Self`.

```rust compile-error
trait Shape {
    fn area(&self) -> f64;
    fn scaled(&self, k: f64) -> Self; // returns Self: not callable through dyn
}

struct Square { s: f64 }

impl Shape for Square {
    fn area(&self) -> f64 { self.s * self.s }
    fn scaled(&self, k: f64) -> Self { Square { s: self.s * k } }
}

fn main() {
    let v: Vec<Box<dyn Shape>> = vec![Box::new(Square { s: 1.0 })];
    // error[E0038]: the trait `Shape` is not dyn compatible
    println!("{}", v[0].area());
}
```

The fix, when you want both, is to exclude that one method from the vtable with `where Self: Sized`:
`fn scaled(&self, k: f64) -> Self where Self: Sized;`. It stays callable on concrete types.

## Returning a trait: impl Trait versus Box<dyn Trait>

`-> impl Trait` returns *one* concrete type that the caller isn't allowed to name. It's static dispatch with
no allocation, like an `auto` return type. And it has the same restriction as `auto`: all return paths must
produce the same type.

:::compare Returning one of two different types
```cpp compile-error
#include <iostream>

auto make(bool up, int k) {
    if (up) return [k](int x) { return x + k; };
    return [k](int x) { return x - k; };
    // error: inconsistent deduction for auto return type
}

int main() { std::cout << make(true, 1)(1) << '\n'; }
```

```rust compile-error
fn make(up: bool, k: i32) -> impl Fn(i32) -> i32 {
    if up {
        move |x| x + k
    } else {
        move |x| x - k // error[E0308]: `if` and `else` have incompatible types
    }
}

fn main() {
    println!("{}", make(true, 1)(1));
}
```
:::

Each closure (each lambda) has its own unique type, so the deduction fails in both languages. (Without
the captured `k`, the Rust version would compile: two capture-less closures in `if`/`else` both coerce to
the function pointer type `fn(i32) -> i32`. C++ `auto` deduction never applies conversions, so the C++
version would still fail unless you spelled the return type `int (*)(int)`.) The fix in
both is type erasure, which costs a heap allocation and an indirect call:

:::compare Type erasure: std::function and Box<dyn Fn>
```cpp run
#include <functional>
#include <iostream>

std::function<int(int)> make(bool up, int k) {
    if (up) return [k](int x) { return x + k; };
    return [k](int x) { return x - k; };
}

int main() { std::cout << make(true, 1)(1) << ' ' << make(false, 1)(1) << '\n'; }
```

```output
2 0
```

```rust run
fn make(up: bool, k: i32) -> Box<dyn Fn(i32) -> i32> {
    if up {
        Box::new(move |x| x + k)
    } else {
        Box::new(move |x| x - k)
    }
}

fn main() {
    println!("{} {}", make(true, 1)(1), make(false, 1)(1));
}
```

```output
2 0
```
:::

`std::function` hides its vtable inside a fixed-size object (with a small-buffer optimization);
`Box<dyn Fn>` is a fat pointer to a heap closure. (Each closure here stores one `i32`. A capture-less closure is
zero-sized, and `Box::new` of a zero-sized value doesn't allocate at all.)

## Choosing

- **Static (`impl Trait`, generics)** by default: inlining, no allocation, no indirection. Costs code size
  and compile time, and every element of a `Vec<T>` must be the same `T`.
- **Dynamic (`dyn Trait`)** when you need a heterogeneous collection, a plugin-style open set of types,
  smaller binaries, or to break a generic "infection" through a large API.
- **An enum** when the set of variants is closed and known: no allocation, no vtable, exhaustive `match`.

:::quiz
On x86-64, what is `std::mem::size_of::<Box<dyn std::fmt::Display>>()`?

- [ ] 8
- [x] 16
- [ ] 24
- [ ] it depends on the concrete type inside

A `Box<dyn Trait>` is a fat pointer: one word for the data, one for the vtable. The concrete type's size is
stored *in* the vtable, not in the box.
:::

:::quiz
Which of these traits can be used as `dyn Trait`?

- [x] `trait A { fn get(&self) -> i32; }`
- [ ] `trait B { fn convert<T>(&self, t: T) -> T; }`
- [ ] `trait C { fn duplicate(&self) -> Self; }`
- [x] `trait D { fn duplicate(&self) -> Self where Self: Sized; fn id(&self) -> u32; }`

`B` has a generic method and `C` returns `Self`, so neither fits in a vtable. `D` excludes `duplicate` from
the vtable with `where Self: Sized`, so `dyn D` exists and only `id` can be called through it.
:::

:::exercise A pipeline of boxed stages {medium}
Build a processing pipeline as a `Vec<Box<dyn Stage>>` and run numbers through it.

```rust
trait Stage {
    fn name(&self) -> String;
    fn apply(&self, x: i64) -> i64;
}
```

Stages: `add N` (x + N), `mul N` (x * N), `neg` (-x), `clamp LO HI` (x limited to `[LO, HI]`).

**Input:** the first line is the pipeline: stages separated by ` | `, e.g. `add 3 | mul 2 | clamp 0 10`.
Every further line is one integer.
**Output:** first `pipeline: ` and the stage names joined by ` -> `, where a stage's name is its text from
the input (`add 3`). Then for each integer, `X => Y`.

```rust starter
use std::io::{self, Read};

trait Stage {
    fn name(&self) -> String;
    fn apply(&self, x: i64) -> i64;
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let spec = lines.next().unwrap();
    let _ = spec;
    for line in lines {
        let x: i64 = line.trim().parse().unwrap();
        println!("{x} => {x}");
    }
}
```

```rust solution
use std::io::{self, Read};

trait Stage {
    fn name(&self) -> String;
    fn apply(&self, x: i64) -> i64;
}

struct AddN(i64);
struct MulN(i64);
struct Neg;
struct Clamp(i64, i64);

impl Stage for AddN {
    fn name(&self) -> String { format!("add {}", self.0) }
    fn apply(&self, x: i64) -> i64 { x + self.0 }
}

impl Stage for MulN {
    fn name(&self) -> String { format!("mul {}", self.0) }
    fn apply(&self, x: i64) -> i64 { x * self.0 }
}

impl Stage for Neg {
    fn name(&self) -> String { "neg".into() }
    fn apply(&self, x: i64) -> i64 { -x }
}

impl Stage for Clamp {
    fn name(&self) -> String { format!("clamp {} {}", self.0, self.1) }
    fn apply(&self, x: i64) -> i64 { x.clamp(self.0, self.1) }
}

fn parse_stage(text: &str) -> Box<dyn Stage> {
    let p: Vec<&str> = text.split_whitespace().collect();
    let n = |i: usize| -> i64 { p[i].parse().unwrap() };
    match p[0] {
        "add" => Box::new(AddN(n(1))),
        "mul" => Box::new(MulN(n(1))),
        "neg" => Box::new(Neg),
        _ => Box::new(Clamp(n(1), n(2))),
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let spec = lines.next().unwrap();
    let stages: Vec<Box<dyn Stage>> = spec.split(" | ").map(parse_stage).collect();
    let names: Vec<String> = stages.iter().map(|s| s.name()).collect();
    println!("pipeline: {}", names.join(" -> "));
    for line in lines {
        let x: i64 = line.trim().parse().unwrap();
        let y = stages.iter().fold(x, |acc, s| s.apply(acc));
        println!("{x} => {y}");
    }
}
```

```hint
One small struct per stage (`struct AddN(i64);`, `struct Neg;`), each with `impl Stage`. A function
`fn parse_stage(text: &str) -> Box<dyn Stage>` can return a different concrete type from each `match` arm
because they all coerce to `Box<dyn Stage>`.
```

```hint
`x.clamp(lo, hi)` exists on integers. Running the pipeline is a loop (or a `fold`) over the stages.
```

```stdin
add 3 | mul 2 | clamp 0 10
1
4
-9
```

```expected
pipeline: add 3 -> mul 2 -> clamp 0 10
1 => 8
4 => 10
-9 => 0
```

```stdin
neg | add -5 | neg | mul -1
0
7
```

```expected hidden
pipeline: neg -> add -5 -> neg -> mul -1
0 => -5
7 => -12
```

```checks
must Box\s*<\s*dyn\s+Stage\s*> :: Store the stages as Box<dyn Stage>.
```
:::

:::exercise Port the payroll hierarchy {medium}
Port this C++ hierarchy to a trait and a `Vec<Box<dyn Employee>>`. All money is in integer cents.

```cpp
struct Employee {
    std::string name;
    explicit Employee(std::string n) : name(std::move(n)) {}
    virtual ~Employee() = default;
    virtual long pay() const = 0;
    virtual std::string kind() const = 0;
};
struct Salaried : Employee {        // monthly salary / 12, rounded down
    long annual;
    long pay() const override { return annual / 12; }
    std::string kind() const override { return "salaried"; }
};
struct Hourly : Employee {          // hours over 40 are paid at 1.5x, rounded down
    long rate, hours;
    long pay() const override {
        long base = std::min(hours, 40L) * rate;
        long extra = std::max(hours - 40, 0L) * rate * 3 / 2;
        return base + extra;
    }
    std::string kind() const override { return "hourly"; }
};
struct Commissioned : Employee {    // base plus 10% of sales, rounded down
    long base, sales;
    long pay() const override { return base + sales / 10; }
    std::string kind() const override { return "commissioned"; }
};
```

**Input:** lines `salaried NAME ANNUAL`, `hourly NAME RATE HOURS` or `commissioned NAME BASE SALES`.
**Output:** each employee in input order as `NAME (KIND): D.CC` (cents formatted as dollars with two
digits), then `total: D.CC`.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    println!("total: 0.00");
}
```

```rust solution
use std::io::{self, Read};

trait Employee {
    fn name(&self) -> &str;
    fn pay(&self) -> i64;
    fn kind(&self) -> &'static str;
}

struct Salaried { name: String, annual: i64 }
struct Hourly { name: String, rate: i64, hours: i64 }
struct Commissioned { name: String, base: i64, sales: i64 }

impl Employee for Salaried {
    fn name(&self) -> &str { &self.name }
    fn pay(&self) -> i64 { self.annual / 12 }
    fn kind(&self) -> &'static str { "salaried" }
}

impl Employee for Hourly {
    fn name(&self) -> &str { &self.name }
    fn pay(&self) -> i64 {
        let base = self.hours.min(40) * self.rate;
        let extra = (self.hours - 40).max(0) * self.rate * 3 / 2;
        base + extra
    }
    fn kind(&self) -> &'static str { "hourly" }
}

impl Employee for Commissioned {
    fn name(&self) -> &str { &self.name }
    fn pay(&self) -> i64 { self.base + self.sales / 10 }
    fn kind(&self) -> &'static str { "commissioned" }
}

fn money(c: i64) -> String {
    format!("{}.{:02}", c / 100, c % 100)
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut staff: Vec<Box<dyn Employee>> = Vec::new();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        if p.len() < 3 {
            continue;
        }
        let name = p[1].to_string();
        let n = |i: usize| -> i64 { p[i].parse().unwrap() };
        match p[0] {
            "salaried" => staff.push(Box::new(Salaried { name, annual: n(2) })),
            "hourly" => staff.push(Box::new(Hourly { name, rate: n(2), hours: n(3) })),
            _ => staff.push(Box::new(Commissioned { name, base: n(2), sales: n(3) })),
        }
    }
    let mut total = 0;
    for e in &staff {
        println!("{} ({}): {}", e.name(), e.kind(), money(e.pay()));
        total += e.pay();
    }
    println!("total: {}", money(total));
}
```

```hint
The base class's `name` data member can't live in a trait. Each struct gets its own `name: String` field,
and the trait has an accessor `fn name(&self) -> &str`.
```

```hint
Format cents with `format!("{}.{:02}", c / 100, c % 100)` (all amounts here are non-negative).
```

```stdin
salaried ada 6000000
hourly bob 2000 45
commissioned cy 100000 123456
```

```expected
ada (salaried): 5000.00
bob (hourly): 950.00
cy (commissioned): 1123.45
total: 7073.45
```

```stdin
hourly dee 1001 40
hourly eve 1001 41
salaried fay 100
```

```expected hidden
dee (hourly): 400.40
eve (hourly): 415.41
fay (salaried): 0.08
total: 815.89
```

```checks
must dyn\s+Employee :: Store the employees as trait objects.
```
:::

:::exercise Shape registry {hard}
Keep a registry of named shapes as `Vec<Box<dyn Shape>>` (in insertion order) and answer queries. The
trait needs a `&mut self` method too: trait objects can be mutated through `&mut dyn Shape`.

**Input:** commands, one per line:

- `circle NAME R` and `rect NAME W H`: add a shape (names are unique). The circle's area is
  `3.14159 * R * R`.
- `scale NAME K`: multiply every length of that shape by `K` (a circle's radius, a rectangle's width and
  height). Prints `no such shape NAME` if missing.
- `total`: `total A`, the summed area.
- `largest`: `largest NAME A`, the shape with the biggest area (the earliest one on ties), or `empty`.
- `list`: one line per shape in insertion order, `NAME KIND A`, where KIND is `circle` or `rect`.

All areas are printed with 2 decimals.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let _ = line;
    }
}
```

```rust solution
use std::io::{self, Read};

trait Shape {
    fn name(&self) -> &str;
    fn kind(&self) -> &'static str;
    fn area(&self) -> f64;
    fn scale(&mut self, k: f64);
}

struct Circle { name: String, r: f64 }
struct Rect { name: String, w: f64, h: f64 }

impl Shape for Circle {
    fn name(&self) -> &str { &self.name }
    fn kind(&self) -> &'static str { "circle" }
    fn area(&self) -> f64 { 3.14159 * self.r * self.r }
    fn scale(&mut self, k: f64) { self.r *= k; }
}

impl Shape for Rect {
    fn name(&self) -> &str { &self.name }
    fn kind(&self) -> &'static str { "rect" }
    fn area(&self) -> f64 { self.w * self.h }
    fn scale(&mut self, k: f64) {
        self.w *= k;
        self.h *= k;
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut shapes: Vec<Box<dyn Shape>> = Vec::new();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        let num = |i: usize| -> f64 { p[i].parse().unwrap() };
        match p.first().copied() {
            Some("circle") => shapes.push(Box::new(Circle { name: p[1].into(), r: num(2) })),
            Some("rect") => shapes.push(Box::new(Rect { name: p[1].into(), w: num(2), h: num(3) })),
            Some("scale") => match shapes.iter_mut().find(|s| s.name() == p[1]) {
                Some(s) => s.scale(num(2)),
                None => println!("no such shape {}", p[1]),
            },
            Some("total") => {
                let t = shapes.iter().fold(0.0, |acc, s| acc + s.area());
                println!("total {t:.2}");
            }
            Some("largest") => {
                let mut best: Option<&Box<dyn Shape>> = None;
                for s in &shapes {
                    if best.is_none_or(|b| s.area() > b.area()) {
                        best = Some(s);
                    }
                }
                match best {
                    Some(b) => println!("largest {} {:.2}", b.name(), b.area()),
                    None => println!("empty"),
                }
            }
            Some("list") => {
                for s in &shapes {
                    println!("{} {} {:.2}", s.name(), s.kind(), s.area());
                }
            }
            _ => {}
        }
    }
}
```

```hint
`fn scale(&mut self, k: f64)` in the trait. `shapes.iter_mut().find(|s| s.name() == name)` gives you a
`&mut Box<dyn Shape>`, and method calls auto-deref through the box.
```

```hint
For `largest`, keep the first maximum: replace the best only when the new area is *strictly* bigger.
`Iterator::max_by` returns the *last* maximum, which is wrong here.
```

```hint
Careful with `.sum::<f64>()` on an empty iterator: floating-point `Sum` starts from `-0.0` (the identity of
IEEE addition), which prints as `-0.00`. `fold(0.0, |acc, s| acc + s.area())` starts from `+0.0`.
```

```stdin
circle c 1
rect r 2 3
list
total
largest
scale c 2
largest
scale zz 3
```

```expected
c circle 3.14
r rect 6.00
total 9.14
largest r 6.00
largest c 12.57
no such shape zz
```

```stdin
largest
total
list
```

```expected hidden
empty
total 0.00
```

```stdin
rect a 2 2
rect b 1 4
largest
scale b 0.5
list
circle z 3
scale z 0
largest
total
```

```expected hidden
largest a 4.00
a rect 4.00
b rect 1.00
largest a 4.00
total 5.00
```

```checks
must &mut\s+self :: The trait needs a method taking &mut self.
must Box\s*<\s*dyn\s+Shape\s*> :: Store the shapes as Box<dyn Shape>.
```
:::
