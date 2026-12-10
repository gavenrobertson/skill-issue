---
title: Modules, Paths and Visibility
summary: mod, pub, use and paths next to headers, namespaces and translation units; privacy that is per module instead of per class; pub(crate) and pub(super); re-exports; and how a crate's modules map to files.
---

## No headers

A C++ program is a set of **translation units**: each `.cpp` file, with its `#include`d headers pasted in,
is compiled on its own, and the linker joins the results. Declarations are repeated in headers so every
TU can see them, and the One Definition Rule says the copies had better agree.

Rust has none of this. The unit of compilation is the **crate** (a library or an executable). A crate is a
tree of **modules**; the compiler sees the whole tree at once, so there are no forward declarations, no
include guards, no header/source split, and items can be used before (above) the place they are defined.

:::compare Namespaces vs modules
```cpp run
#include <iostream>

namespace geometry {
    struct Point { double x, y; };          // public: namespaces have no privacy

    namespace detail {                      // "private" by naming convention only
        double sq(double v) { return v * v; }
    }

    double dist2(Point a, Point b) {
        return detail::sq(a.x - b.x) + detail::sq(a.y - b.y);
    }
}

int main() {
    geometry::Point a{0, 0}, b{3, 4};
    std::cout << geometry::dist2(a, b) << '\n';
    std::cout << geometry::detail::sq(5) << '\n'; // nothing stops this
}
```

```output
25
25
```

```rust run
mod geometry {
    pub struct Point {
        pub x: f64,
        pub y: f64,
    }

    fn sq(v: f64) -> f64 { // private to `geometry` (and its children)
        v * v
    }

    pub fn dist2(a: &Point, b: &Point) -> f64 {
        sq(a.x - b.x) + sq(a.y - b.y)
    }
}

fn main() {
    let a = geometry::Point { x: 0.0, y: 0.0 };
    let b = geometry::Point { x: 3.0, y: 4.0 };
    println!("{}", geometry::dist2(&a, &b));
    // geometry::sq(5.0); // error[E0603]: function `sq` is private
}
```

```output
25
```
:::

A C++ namespace is only a name prefix: everything in it is accessible from everywhere, and "don't touch
`detail::`" is a convention. A Rust module is a **privacy boundary**: every item is private unless marked
`pub`, and the compiler enforces it.

## Privacy is per module, not per type

In C++, privacy belongs to a class: `private` members are visible only to member functions and friends.
In Rust, privacy belongs to the **module**: a private item (function, struct field, method) is visible to
the module that defines it **and all of that module's descendants**, and to nobody else.

:::compare Who may touch the internals
```cpp run
#include <iostream>

class Counter {
    int n = 0;                                  // private to the class
    friend void reset(Counter&);                // explicit exception
public:
    void bump() { ++n; }
    int get() const { return n; }
};

void reset(Counter& c) { c.n = 0; }             // only because of `friend`

int main() {
    Counter c;
    c.bump();
    c.bump();
    std::cout << c.get() << ' ';
    reset(c);
    std::cout << c.get() << '\n';
}
```

```output
2 0
```

```rust run
mod counter {
    pub struct Counter {
        n: u32, // private field: visible inside `counter` only
    }

    impl Counter {
        pub fn new() -> Self { Counter { n: 0 } }
        pub fn bump(&mut self) { self.n += 1; }
        pub fn get(&self) -> u32 { self.n }
    }

    // a free function in the same module: no `friend` needed
    pub fn reset(c: &mut Counter) { c.n = 0; }
}

fn main() {
    let mut c = counter::Counter::new();
    c.bump();
    c.bump();
    print!("{} ", c.get());
    counter::reset(&mut c);
    println!("{}", c.get());
}
```

```output
2 0
```
:::

Rust has no `friend`, `protected` or per-member access specifiers: put the code that needs the internals in
the same module. The flip side is that a `pub struct` with private fields cannot be **constructed** or
pattern-matched with a struct literal outside its module, which is how Rust types protect their invariants:

```rust compile-error
mod money {
    pub struct Cents {
        value: i64, // invariant: never negative
    }
    impl Cents {
        pub fn new(value: i64) -> Option<Cents> {
            if value >= 0 { Some(Cents { value }) } else { None }
        }
    }
}

fn main() {
    let c = money::Cents { value: -5 }; // bypassing new()
}
```

```text
error[E0451]: field `value` of struct `Cents` is private
```

The same goes for a tuple struct `pub struct Meters(f64);`: its field is private unless written
`pub struct Meters(pub f64);`. Enums are the exception: the variants (and their fields) of a `pub enum` are
all public.

## Finer visibility

`pub` is not all or nothing:

| Visibility | Visible to |
| --- | --- |
| (nothing) | the current module and its descendants |
| `pub(super)` | the parent module and its descendants |
| `pub(in crate::a::b)` | the module `crate::a::b` and its descendants (must be an ancestor) |
| `pub(crate)` | the whole crate, but not other crates |
| `pub` | everyone who can reach the item through public modules |

`pub(crate)` is the closest thing to "internal linkage for the whole library": usable across all of your
crate's modules but invisible to users of the library. C++ has only file-level internal linkage (`static`
or an anonymous namespace) and, since C++20, `export` in named modules.

> **Note:** An item is only reachable if **every module on the path** to it is visible too. A `pub fn`
> inside a private module is still unreachable from outside, unless something re-exports it.

## Paths and use

Items are named by **paths**:

- `crate::a::b::f`: absolute, from the crate root;
- `self::f`, `super::f`, `super::super::f`: relative to the current module or its parents;
- `a::b::f`: relative to the current module (also how you name other crates: `std::collections::BTreeMap`).

`use` brings a path into scope, like a C++ using-declaration, and `as` renames, like a namespace alias.

:::compare Importing names
```cpp run
#include <iostream>
#include <map>
#include <string>

namespace app::config {
    inline std::map<std::string, int> defaults() { return {{"port", 8080}, {"workers", 4}}; }
}

namespace cfg = app::config;   // namespace alias
using std::cout;               // using-declaration
// using namespace std;        // using-directive: imports everything

int main() {
    for (const auto& [k, v] : cfg::defaults()) cout << k << '=' << v << '\n';
}
```

```output
port=8080
workers=4
```

```rust run
mod app {
    pub mod config {
        use std::collections::BTreeMap;
        pub fn defaults() -> BTreeMap<&'static str, i32> {
            BTreeMap::from([("port", 8080), ("workers", 4)])
        }
    }
}

use app::config as cfg;          // alias
use std::fmt::Write as _;        // import a trait only for its methods
// use std::collections::*;      // glob import: everything public

fn main() {
    let mut out = String::new();
    for (k, v) in cfg::defaults() {
        writeln!(out, "{k}={v}").unwrap();
    }
    print!("{out}");
}
```

```output
port=8080
workers=4
```
:::

A few things work differently from C++:

- `use` declarations are **scoped to the module** (or block) they appear in. A nested module does not see
  its parent's imports; that's why `config` imports `BTreeMap` itself.
- `use a::{b, c::{d, e}, self as f};` groups imports; `use std::io::{self, Read};` imports the module and a
  trait from it.
- Traits must be in scope to call their methods. `use std::fmt::Write as _;` imports the trait anonymously,
  just to make `writeln!` on a `String` work.
- Glob imports (`use module::*;`) exist but are frowned upon outside `use super::*;` in test modules and
  "prelude" modules, for the same reason as `using namespace std;`.

## Re-exports

`pub use` imports a name **and** exports it from the current module. Libraries use it to present a flat,
stable public API while organizing the code in deep private modules:

```rust run
mod shapes {
    mod circle {
        pub struct Circle(pub f64);
        impl Circle {
            pub fn area_x100(&self) -> i64 { (self.0 * self.0 * 314.0).round() as i64 }
        }
    }
    mod square {
        pub struct Square(pub f64);
        impl Square {
            pub fn area_x100(&self) -> i64 { (self.0 * self.0 * 100.0).round() as i64 }
        }
    }
    // the modules are private, but these names are part of `shapes`' API
    pub use circle::Circle;
    pub use square::Square;
}

use shapes::{Circle, Square};

fn main() {
    println!("{} {}", Circle(2.0).area_x100(), Square(1.5).area_x100());
}
```

```output
1256 225
```

Users write `shapes::Circle`; `shapes::circle::Circle` is not even reachable, so the library can move
`Circle` to another file without breaking anyone. C++ libraries get a similar effect with a single public
header that `#include`s internal ones, but every internal header remains includable.

## Modules and files

On this site, everything lives in one file with inline `mod name { ... }` blocks. A real crate splits
modules into files, and the compiler finds them from `mod` declarations (no build-system file lists):

```text
my_app/
├── Cargo.toml
└── src/
    ├── main.rs          crate root: `mod net; mod storage;`
    ├── net.rs           module `crate::net`: `pub mod http;`
    ├── net/
    │   └── http.rs      module `crate::net::http`
    └── storage/
        └── mod.rs       module `crate::storage` (older style, still allowed)
```

`mod net;` (with a semicolon) means "the body of module `net` is in `net.rs` or `net/mod.rs`". Every file is
part of the module tree exactly once; a file nobody declares with `mod` is simply not compiled. Compare that
to C++, where any header can be included by any number of TUs and a source file is compiled only if the
build system lists it.

> **Tip:** C++20 **modules** (`export module geometry;`, `import geometry;`) aim at the same goals: no
> textual inclusion, explicit exports, faster builds. Compiler and build-system support has been arriving
> gradually, and most C++ code still uses headers.

:::quiz
Module `a` contains `pub struct S { x: i32 }` and nothing else. Which of these compile in `main` (outside
`a`)?

- [ ] `let s = a::S { x: 1 };`
- [x] `fn f(s: &a::S) {}`
- [ ] `fn f(s: &a::S) -> i32 { s.x }`
- [ ] `let a::S { x } = make();` (with `make` returning an `S`)

The type is public, so it can be named. The field is private, so it can't be read, written, constructed with
a literal or destructured outside `a` (and its descendants).
:::

:::quiz
Inside `mod outer { mod inner { ... } }`, `inner` wants to call a private function `helper` defined in
`outer`. Which path works?

- [x] `super::helper()`
- [x] `crate::outer::helper()`
- [ ] `self::helper()`
- [ ] It can't: `helper` is private to `outer`

Private items are visible to their module **and its descendants**, so `inner` may call it, through a
relative (`super::`) or absolute (`crate::`) path. `self::` refers to `inner` itself.
:::

:::exercise Fix the visibility {easy}
This program does not compile: `main` uses items of `mod inventory` that are private. Make it compile by
adding `pub` where it is needed, **without** making the `items` field public (it must stay encapsulated
behind the methods).

**Input:** lines `add NAME QTY` or `take NAME QTY`.
**Output:** for `add`, nothing; for `take`, `took QTY NAME` or `not enough NAME` (if the stock is lower than
`QTY`, nothing is taken). At the end, `NAME: QTY` for every item with nonzero stock, in name order.

```rust starter broken
use std::io::BufRead;

mod inventory {
    use std::collections::BTreeMap;

    struct Inventory {
        items: BTreeMap<String, u32>,
    }

    impl Inventory {
        fn new() -> Self {
            Inventory { items: BTreeMap::new() }
        }
        fn add(&mut self, name: &str, qty: u32) {
            *self.items.entry(name.to_string()).or_insert(0) += qty;
        }
        fn take(&mut self, name: &str, qty: u32) -> bool {
            match self.items.get_mut(name) {
                Some(have) if *have >= qty => {
                    *have -= qty;
                    true
                }
                _ => false,
            }
        }
        fn stock(&self) -> Vec<(&str, u32)> {
            self.items.iter().filter(|e| *e.1 > 0).map(|(k, v)| (k.as_str(), *v)).collect()
        }
    }
}

fn main() {
    let mut inv = inventory::Inventory::new();
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let p: Vec<&str> = line.split_whitespace().collect();
        let qty: u32 = p[2].parse().unwrap();
        if p[0] == "add" {
            inv.add(p[1], qty);
        } else if inv.take(p[1], qty) {
            println!("took {qty} {}", p[1]);
        } else {
            println!("not enough {}", p[1]);
        }
    }
    for (name, qty) in inv.stock() {
        println!("{name}: {qty}");
    }
}
```

```rust solution
use std::io::BufRead;

mod inventory {
    use std::collections::BTreeMap;

    pub struct Inventory {
        items: BTreeMap<String, u32>,
    }

    impl Inventory {
        pub fn new() -> Self {
            Inventory { items: BTreeMap::new() }
        }
        pub fn add(&mut self, name: &str, qty: u32) {
            *self.items.entry(name.to_string()).or_insert(0) += qty;
        }
        pub fn take(&mut self, name: &str, qty: u32) -> bool {
            match self.items.get_mut(name) {
                Some(have) if *have >= qty => {
                    *have -= qty;
                    true
                }
                _ => false,
            }
        }
        pub fn stock(&self) -> Vec<(&str, u32)> {
            self.items.iter().filter(|e| *e.1 > 0).map(|(k, v)| (k.as_str(), *v)).collect()
        }
    }
}

fn main() {
    let mut inv = inventory::Inventory::new();
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let p: Vec<&str> = line.split_whitespace().collect();
        let qty: u32 = p[2].parse().unwrap();
        if p[0] == "add" {
            inv.add(p[1], qty);
        } else if inv.take(p[1], qty) {
            println!("took {qty} {}", p[1]);
        } else {
            println!("not enough {}", p[1]);
        }
    }
    for (name, qty) in inv.stock() {
        println!("{name}: {qty}");
    }
}
```

```hint
The compiler names every private item `main` touches: `struct Inventory is private`, `associated function
new is private`, and so on. Each needs `pub`.
```

```stdin
add apple 5
add pear 2
take apple 3
take pear 5
add apple 1
take pear 2
```

```expected
took 3 apple
not enough pear
took 2 pear
apple: 3
```

```stdin
take ghost 1
```

```expected
not enough ghost
```

```checks
must pub\s+struct\s+Inventory :: Make the Inventory type public.
mustnot pub\s+items :: Keep the items field private.
must mod\s+inventory :: Keep the code inside mod inventory.
```
:::

:::exercise Port namespaces to modules {medium}
Port this C++ program to Rust modules. `shapes::detail` must become a **private** module whose helpers are
visible inside `shapes` but not to `main`, and `main` must bring the public functions into scope with
`use`.

```cpp
#include <iomanip>
#include <iostream>
#include <string>

namespace shapes {
    namespace detail {
        long long sq(long long v) { return v * v; }
        long long tri(long long b, long long h) { return b * h; } // twice the area
    }
    // all areas are returned times 2, to stay in integers
    long long area2(const std::string& kind, long long a, long long b) {
        if (kind == "rect") return 2 * a * b;
        if (kind == "square") return 2 * detail::sq(a);
        if (kind == "tri") return detail::tri(a, b);
        return -1;
    }
    std::string describe(long long a2) {
        return std::to_string(a2 / 2) + (a2 % 2 ? ".5" : "");
    }
}

int main() {
    using shapes::area2;
    using shapes::describe;
    std::string kind;
    long long a, b, total = 0;
    while (std::cin >> kind >> a >> b) {
        long long a2 = area2(kind, a, b);
        if (a2 < 0) { std::cout << kind << ": unknown\n"; continue; }
        total += a2;
        std::cout << kind << ": " << describe(a2) << '\n';
    }
    std::cout << "total: " << describe(total) << '\n';
}
```

**Input:** lines `KIND A B` with non-negative `A` and `B` (`square` ignores `B`).
**Output:** exactly what the C++ program prints.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    println!("total: 0");
}
```

```rust solution
use std::io::Read;

mod shapes {
    mod detail {
        pub fn sq(v: i64) -> i64 {
            v * v
        }
        pub fn tri(b: i64, h: i64) -> i64 {
            b * h
        }
    }

    pub fn area2(kind: &str, a: i64, b: i64) -> Option<i64> {
        match kind {
            "rect" => Some(2 * a * b),
            "square" => Some(2 * detail::sq(a)),
            "tri" => Some(detail::tri(a, b)),
            _ => None,
        }
    }

    pub fn describe(a2: i64) -> String {
        format!("{}{}", a2 / 2, if a2 % 2 == 1 { ".5" } else { "" })
    }
}

use shapes::{area2, describe};

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let t: Vec<&str> = input.split_whitespace().collect();
    let mut total = 0;
    for c in t.chunks(3) {
        let (kind, a, b) = (c[0], c[1].parse().unwrap(), c[2].parse().unwrap());
        match area2(kind, a, b) {
            Some(a2) => {
                total += a2;
                println!("{kind}: {}", describe(a2));
            }
            None => println!("{kind}: unknown"),
        }
    }
    println!("total: {}", describe(total));
}
```

```hint
Items inside `mod detail` need `pub` so that `shapes` (detail's parent) can call them. `detail` itself stays
private, so `main` still can't reach `shapes::detail::sq`.
```

```hint
Returning `Option<i64>` is more idiomatic than the C++ sentinel `-1`.
```

```stdin
rect 3 4
tri 3 5
square 2 0
circle 1 1
```

```expected
rect: 12
tri: 7.5
square: 4
circle: unknown
total: 23.5
```

```stdin
tri 1 1
tri 0 9
```

```expected hidden
tri: 0.5
tri: 0
total: 0.5
```

```checks
must mod\s+shapes :: Put the shape code in mod shapes.
must mod\s+detail :: Keep the helpers in a nested mod detail.
mustnot pub\s+mod\s+detail :: detail must stay private to shapes.
must use\s+shapes :: Bring the public functions into scope with use.
```
:::

:::exercise An encapsulated rational type {hard}
Write a module `ratio` exporting a type `Ratio` whose invariant is enforced by privacy: the numerator and
denominator are **private fields**, the denominator is always positive, and the fraction is always in lowest
terms. The only ways to create a `Ratio` are a constructor `Ratio::new(num, den) -> Option<Ratio>` (`None`
when `den == 0`) and the arithmetic operations, so no code outside the module can build a
non-normalized value.

**Input:** lines `A/B OP C/D` where `OP` is `+`, `-`, `*` or `/`, and all four numbers are integers with
absolute value at most 10^9 (they may be negative).
**Output:** for each line, the result in lowest terms as `N/D`, or `N` alone if the denominator is 1; print
`error: zero denominator` if `B` or `D` is 0, and `error: division by zero` when dividing by a zero ratio.

Use `i128` internally so intermediate products cannot overflow.

```rust starter
use std::io::BufRead;

mod ratio {
    pub struct Ratio {
        num: i128,
        den: i128,
    }
    impl Ratio {
        pub fn new(num: i128, den: i128) -> Option<Ratio> {
            if den == 0 { None } else { Some(Ratio { num, den }) }
        }
        pub fn show(&self) -> String {
            format!("{}/{}", self.num, self.den)
        }
    }
}

fn main() {
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        println!("{line}");
    }
    let _ = ratio::Ratio::new(1, 2).map(|r| r.show());
}
```

```rust solution
use std::io::BufRead;

mod ratio {
    use std::fmt;

    #[derive(Clone, Copy)]
    pub struct Ratio {
        num: i128,
        den: i128,
    }

    fn gcd(a: i128, b: i128) -> i128 {
        if b == 0 { a.abs() } else { gcd(b, a % b) }
    }

    impl Ratio {
        pub fn new(num: i128, den: i128) -> Option<Ratio> {
            if den == 0 {
                return None;
            }
            let g = gcd(num, den);
            let s = if den < 0 { -1 } else { 1 };
            Some(Ratio { num: s * num / g, den: s * den / g })
        }
        pub fn is_zero(&self) -> bool {
            self.num == 0
        }
        pub fn add(self, o: Ratio) -> Ratio {
            Ratio::new(self.num * o.den + o.num * self.den, self.den * o.den).unwrap()
        }
        pub fn sub(self, o: Ratio) -> Ratio {
            Ratio::new(self.num * o.den - o.num * self.den, self.den * o.den).unwrap()
        }
        pub fn mul(self, o: Ratio) -> Ratio {
            Ratio::new(self.num * o.num, self.den * o.den).unwrap()
        }
        pub fn div(self, o: Ratio) -> Option<Ratio> {
            Ratio::new(self.num * o.den, self.den * o.num)
        }
    }

    impl fmt::Display for Ratio {
        fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
            if self.den == 1 { write!(f, "{}", self.num) } else { write!(f, "{}/{}", self.num, self.den) }
        }
    }
}

use ratio::Ratio;

fn parse(s: &str) -> Option<Ratio> {
    let (n, d) = s.split_once('/').unwrap();
    Ratio::new(n.parse().unwrap(), d.parse().unwrap())
}

fn main() {
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let p: Vec<&str> = line.split_whitespace().collect();
        if p.len() != 3 {
            continue;
        }
        let (Some(a), Some(b)) = (parse(p[0]), parse(p[2])) else {
            println!("error: zero denominator");
            continue;
        };
        let r = match p[1] {
            "+" => Some(a.add(b)),
            "-" => Some(a.sub(b)),
            "*" => Some(a.mul(b)),
            _ => {
                if b.is_zero() { None } else { a.div(b) }
            }
        };
        match r {
            Some(r) => println!("{r}"),
            None => println!("error: division by zero"),
        }
    }
}
```

```hint
Normalize in exactly one place, `new`: divide both parts by their gcd and flip both signs when the
denominator is negative. Every operation then builds its result through `new`.
```

```hint
`0/5` normalizes to `0/1`, because `gcd(0, 5) = 5`. Check for a zero divisor before calling `div`.
```

```stdin
1/2 + 1/3
3/4 - 3/4
2/-4 * 3/1
1/3 / 2/9
```

```expected
5/6
0
-3/2
3/2
```

```stdin
1/0 + 1/2
5/1 / 0/7
```

```expected
error: zero denominator
error: division by zero
```

```stdin
-6/-8 + 0/3
1000000000/999999999 * 999999999/-1000000000
-1000000000/1 - 1000000000/1
7/1 / -14/3
```

```expected hidden
3/4
-1
-2000000000
-3/2
```

```checks
must mod\s+ratio :: Define the type inside mod ratio.
mustnot pub\s+(num|den)\b :: Keep the numerator and denominator private.
must i128 :: Use i128 internally.
```
:::
