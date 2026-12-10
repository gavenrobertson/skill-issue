---
title: Operators and the Standard Traits
summary: Operator overloading through std::ops versus operator+, derive versus defaulted comparisons and operator<=>, why f64 is not Ord, Display and Debug versus operator<<, Hash versus specializing std::hash, Default, Clone and Copy, From, Into, TryFrom and FromStr versus converting constructors, AsRef, and Deref.
---

In C++, `a + b`, `a == b`, `std::cout << a` and `std::unordered_set<T>` each find their behavior through a
different mechanism: member or free operator functions, `operator<=>` rewriting, ADL, and a specialization of
`std::hash`. In Rust they are all **traits from the standard library**, implemented by hand or generated with
`#[derive]`. Learn a dozen traits and you know how every Rust type plugs into the language.

## Arithmetic operators: std::ops

`a + b` is sugar for `std::ops::Add::add(a, b)`. Each operator has its own trait: `Add`, `Sub`, `Mul`, `Div`,
`Rem`, `Neg`, `Not`, the bitwise ones, the compound-assignment forms `AddAssign` etc., and `Index`/`IndexMut`
for `a[i]`.

:::compare A 2-D vector type
```cpp run
#include <iostream>

struct Vec2 {
    long x, y;
    Vec2 operator+(Vec2 o) const { return {x + o.x, y + o.y}; }
    Vec2 operator-() const { return {-x, -y}; }
    Vec2& operator+=(Vec2 o) { x += o.x; y += o.y; return *this; }
    long operator[](int i) const { return i == 0 ? x : y; }
};
Vec2 operator*(Vec2 v, long k) { return {v.x * k, v.y * k}; }
Vec2 operator*(long k, Vec2 v) { return v * k; }

std::ostream& operator<<(std::ostream& os, Vec2 v) {
    return os << '(' << v.x << ", " << v.y << ')';
}

int main() {
    Vec2 a{1, 2}, b{10, 20};
    Vec2 c = a + b * 2;
    c += -a;
    std::cout << c << ' ' << 3 * a << ' ' << c[1] << '\n';
}
```

```output
(20, 40) (3, 6) 40
```

```rust run
use std::fmt;
use std::ops::{Add, AddAssign, Index, Mul, Neg};

#[derive(Clone, Copy)]
struct Vec2 {
    x: i64,
    y: i64,
}

impl Add for Vec2 {
    type Output = Vec2;
    fn add(self, o: Vec2) -> Vec2 { Vec2 { x: self.x + o.x, y: self.y + o.y } }
}

impl Neg for Vec2 {
    type Output = Vec2;
    fn neg(self) -> Vec2 { Vec2 { x: -self.x, y: -self.y } }
}

impl AddAssign for Vec2 {
    fn add_assign(&mut self, o: Vec2) { self.x += o.x; self.y += o.y; }
}

impl Index<usize> for Vec2 {
    type Output = i64;
    fn index(&self, i: usize) -> &i64 { if i == 0 { &self.x } else { &self.y } }
}

impl Mul<i64> for Vec2 { // Vec2 * i64
    type Output = Vec2;
    fn mul(self, k: i64) -> Vec2 { Vec2 { x: self.x * k, y: self.y * k } }
}

impl Mul<Vec2> for i64 { // i64 * Vec2: allowed, because Vec2 is ours
    type Output = Vec2;
    fn mul(self, v: Vec2) -> Vec2 { v * self }
}

impl fmt::Display for Vec2 {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "({}, {})", self.x, self.y)
    }
}

fn main() {
    let a = Vec2 { x: 1, y: 2 };
    let b = Vec2 { x: 10, y: 20 };
    let mut c = a + b * 2;
    c += -a;
    println!("{} {} {}", c, 3 * a, c[1]);
}
```

```output
(20, 40) (3, 6) 40
```
:::

What's different:

- **Operators take operands by value.** `fn add(self, o: Vec2)` consumes both sides. For a `Copy` type like
  this that's free. For a heavy type such as a matrix you implement the trait for references too,
  `impl Add<&Matrix> for &Matrix`, so `&a + &b` doesn't move `a` and `b`. (C++ takes `const T&` and
  returns a new value; same cost, different spelling.)
- **The result type is an associated type,** `type Output`. `Vec2 * i64` could return anything; the trait
  says what.
- **No implicit conversions.** C++ would happily accept `a * 2.5` by converting `2.5` to `long`. Rust needs
  an exact `impl Mul<f64> for Vec2`, and `2 * a` needs its own `impl Mul<Vec2> for i64`.
- **Fewer things are overloadable.** Rust has no overloadable `=`, `&&`, `||`, `,`, `->`, `()` (on stable),
  or `new`. Assignment always moves or copies bits, so there's no copy-assignment operator to get wrong.
- `Index` returns a **reference** (`&Self::Output`), which is why `c[1]` can also appear on the left of `=`
  via `IndexMut`.

## Comparisons: derive versus operator<=>

`==` and `!=` come from `PartialEq`; `<`, `<=`, `>`, `>=` from `PartialOrd`. Their "total" versions `Eq` and
`Ord` add no methods (`Eq`) or one (`Ord::cmp`), but *promise* more: `Eq` promises `a == a` for every value,
and `Ord` promises a total order. Sorting, `BTreeMap` keys and `max()` require `Ord`.

`#[derive(PartialEq, Eq, PartialOrd, Ord)]` generates member-wise comparisons in **field declaration
order**, exactly like C++20's defaulted `operator<=>`:

:::compare Lexicographic comparison generated for you
```cpp run
#include <algorithm>
#include <compare>
#include <iostream>
#include <vector>

struct Version {
    int major, minor, patch;
    auto operator<=>(const Version&) const = default; // also gives ==
};

int main() {
    std::vector<Version> v{{1, 10, 0}, {1, 2, 9}, {0, 9, 9}, {1, 2, 10}};
    std::sort(v.begin(), v.end());
    for (const auto& x : v) std::cout << x.major << '.' << x.minor << '.' << x.patch << ' ';
    std::cout << '\n' << (Version{1, 2, 9} < Version{1, 10, 0}) << '\n';
}
```

```output
0.9.9 1.2.9 1.2.10 1.10.0 
1
```

```rust run
#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
struct Version {
    major: u32,
    minor: u32,
    patch: u32,
}

fn main() {
    let v = |a, b, c| Version { major: a, minor: b, patch: c };
    let mut vs = vec![v(1, 10, 0), v(1, 2, 9), v(0, 9, 9), v(1, 2, 10)];
    vs.sort();
    for x in &vs {
        print!("{}.{}.{} ", x.major, x.minor, x.patch);
    }
    println!();
    println!("{}", v(1, 2, 9) < v(1, 10, 0));
    println!("{:?}", vs.iter().max().unwrap());
}
```

```output
0.9.9 1.2.9 1.2.10 1.10.0 
true
Version { major: 1, minor: 10, patch: 0 }
```
:::

`derive` is opt-in: a Rust struct has **no** `==` until you ask for one (a C++ class doesn't either, until
C++20 `= default`). And as with `<=>`, the derived order is only right when "compare fields in declaration
order" is what you mean. For a fraction `1/2` versus `2/3`, it isn't; implement `Ord` by hand.

### Why f64 is not Ord

`NaN != NaN`, so `f64` can't promise `Eq`, and `NaN < x` and `x < NaN` are both false, so it can't promise
`Ord`. It implements only `PartialEq` and `PartialOrd`. Rust therefore refuses to `sort()` floats:

```rust compile-error
fn main() {
    let mut v = vec![2.5, -1.0, 0.5];
    v.sort(); // error[E0277]: the trait bound `f64: Ord` is not satisfied
    println!("{v:?}");
}
```

C++ compiles `std::sort` on a `std::vector<double>` without complaint, and if the vector contains a NaN,
`operator<` is no longer a strict weak ordering and the behavior is **undefined** (in practice: garbage
order, or reading out of bounds in some implementations). C++20's `<=>` on `double` returns
`std::partial_ordering` to model the same fact, but `std::sort` doesn't check it. In Rust you choose
explicitly:

```rust run
fn main() {
    let mut v = vec![2.5, f64::NAN, -1.0, 0.5];
    v.sort_by(f64::total_cmp); // IEEE 754 totalOrder: positive NaN sorts last
    println!("{v:?}");
    let best = [2.5, 7.25, -1.0].into_iter().fold(f64::MIN, f64::max);
    println!("{best}");
}
```

```output
[-1.0, 0.5, 2.5, NaN]
7.25
```

## Printing: Display and Debug

`Display` (`{}`) is for users and must be written by hand; `Debug` (`{:?}`, pretty with `{:#?}`) is for
programmers and is almost always derived. C++ has one mechanism for both, `operator<<` (or a
`std::formatter` specialization for `std::format`), and nothing generated.

:::compare A printable type
```cpp run
#include <iostream>
#include <string>

struct Temp {
    double celsius;
};

std::ostream& operator<<(std::ostream& os, const Temp& t) {
    return os << t.celsius << " C";
}

int main() {
    Temp t{21.5};
    std::cout << t << '\n';
    std::cout << "[" << t << "]\n";
}
```

```output
21.5 C
[21.5 C]
```

```rust run
use std::fmt;

#[derive(Debug)]
struct Temp {
    celsius: f64,
}

impl fmt::Display for Temp {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} C", self.celsius)
    }
}

fn main() {
    let t = Temp { celsius: 21.5 };
    println!("{t}");
    println!("[{}] {:?}", t, t);
    let s: String = t.to_string(); // ToString comes free with Display
    println!("{}", s.len());
}
```

```output
21.5 C
[21.5 C] Temp { celsius: 21.5 }
6
```
:::

Implementing `Display` also gives you `to_string()`, through a **blanket impl** in the standard library:
`impl<T: Display + ?Sized> ToString for T`. Lesson 5 explains blanket impls.

## Hash: keys for HashMap and HashSet

To be a `HashMap` key, a type needs `Eq` and `Hash`, which must agree (`a == b` implies equal hashes). Derive
all three and you're done. C++ requires a specialization of `std::hash` in namespace `std`:

:::compare A struct as a hash-map key
```cpp run
#include <cstddef>
#include <functional>
#include <iostream>
#include <unordered_map>

struct Cell {
    int row, col;
    bool operator==(const Cell&) const = default;
};

namespace std {
template <>
struct hash<Cell> {
    std::size_t operator()(const Cell& c) const noexcept {
        return std::hash<int>{}(c.row) * 31 + std::hash<int>{}(c.col);
    }
};
}

int main() {
    std::unordered_map<Cell, int> visits;
    visits[{1, 2}] += 1;
    visits[{1, 2}] += 1;
    visits[{3, 4}] += 1;
    std::cout << visits[{1, 2}] << ' ' << visits.size() << '\n';
}
```

```output
2 2
```

```rust run
use std::collections::HashMap;

#[derive(PartialEq, Eq, Hash, Clone, Copy)]
struct Cell {
    row: i32,
    col: i32,
}

fn main() {
    let mut visits: HashMap<Cell, i32> = HashMap::new();
    *visits.entry(Cell { row: 1, col: 2 }).or_insert(0) += 1;
    *visits.entry(Cell { row: 1, col: 2 }).or_insert(0) += 1;
    *visits.entry(Cell { row: 3, col: 4 }).or_insert(0) += 1;
    println!("{} {}", visits[&Cell { row: 1, col: 2 }], visits.len());
}
```

```output
2 2
```
:::

The derived `Hash` feeds every field into a `Hasher` (SipHash-1-3 by default, seeded randomly per map to
resist hash-flooding attacks), so there's no hand-written combine function with poor mixing. The random seed
is also why a `HashMap`'s iteration order changes from run to run: never rely on it.

## Default, Clone and Copy

- `Default` is "the zero value": `T::default()`. Derived, it calls `default()` on every field (0, `false`,
  empty `String`, empty `Vec`...). It plays the role of a C++ default constructor plus default member
  initializers, and `..Default::default()` in a struct literal fills the rest.
- `Clone` is an explicit, possibly expensive `.clone()`: the C++ copy constructor, but never implicit.
- `Copy` marks types that are duplicated by copying bits, implicitly, on every assignment or pass by value
  (integers, `&T`, small plain structs). It requires `Clone`, all fields `Copy`, and no `Drop`. A C++ type
  that is trivially copyable is the closest match.

```rust run
#[derive(Debug, Default, Clone)]
struct Config {
    name: String,
    retries: u32,
    verbose: bool,
    tags: Vec<String>,
}

fn main() {
    let base = Config { retries: 3, ..Default::default() };
    let mut custom = base.clone();
    custom.name = "nightly".into();
    custom.tags.push("slow".into());
    println!("{base:?}");
    println!("{custom:?}");
    println!("{} retries={} verbose={}", custom.name, custom.retries, custom.verbose);
}
```

```output
Config { name: "", retries: 3, verbose: false, tags: [] }
Config { name: "nightly", retries: 3, verbose: false, tags: ["slow"] }
nightly retries=3 verbose=false
```

## Conversions: From, Into, TryFrom, FromStr

A C++ constructor with one argument is a **converting constructor**, and unless it's marked `explicit` it
fires silently. Rust has no implicit conversions between your types at all. You implement `From<T>`, and the
standard library's blanket impl gives you `Into` for free; callers convert visibly with `X::from(v)` or
`v.into()`.

:::compare One-argument constructors versus From
```cpp run
#include <iostream>

struct Meters {
    double v;
    Meters(double v) : v(v) {} // forgot `explicit`
};

double double_it(Meters m) { return 2 * m.v; }

int main() {
    std::cout << double_it(Meters{3}) << '\n';
    std::cout << double_it(5) << '\n'; // compiles: 5 -> double -> Meters, silently
}
```

```output
6
10
```

```rust run
struct Meters(f64);

impl From<f64> for Meters {
    fn from(v: f64) -> Self { Meters(v) }
}

fn double_it(m: Meters) -> f64 { 2.0 * m.0 }

fn main() {
    println!("{}", double_it(Meters(3.0)));
    // println!("{}", double_it(5.0)); // error[E0308]: expected `Meters`, found floating-point number
    println!("{}", double_it(5.0.into())); // a visible conversion
    println!("{}", double_it(Meters::from(5.0)));
}
```

```output
6
10
10
```
:::

For conversions that can fail, `TryFrom` returns a `Result` (a C++ constructor would throw). Parsing from a
string is `FromStr`, which is what makes `"1.2.3".parse::<Version>()` work:

```rust run
use std::str::FromStr;

#[derive(Debug)]
struct Percent(u8);

impl TryFrom<i64> for Percent {
    type Error = String;
    fn try_from(v: i64) -> Result<Self, String> {
        if (0..=100).contains(&v) { Ok(Percent(v as u8)) } else { Err(format!("{v} is out of range")) }
    }
}

impl FromStr for Percent {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        let n: i64 = s.trim_end_matches('%').parse().map_err(|_| format!("bad number {s:?}"))?;
        Percent::try_from(n)
    }
}

fn main() {
    println!("{:?}", Percent::try_from(42));
    let p: Result<Percent, _> = 250.try_into(); // TryInto, free from TryFrom
    println!("{p:?}");
    let q: Percent = "75%".parse().unwrap();
    println!("{q:?} holds {}", q.0);
    println!("{:?}", "lots".parse::<Percent>());
}
```

```output
Ok(Percent(42))
Err("250 is out of range")
Percent(75) holds 75
Err("bad number \"lots\"")
```

## AsRef and Deref

`AsRef<T>` means "can cheaply lend a `&T`". A function taking `impl AsRef<str>` accepts `String`, `&str`,
`&String` and `Box<str>`. The C++ equivalent is taking `std::string_view` and relying on implicit
conversion from `std::string`.

`Deref` is the trait behind unary `*` and auto-deref in method calls: it's how `Box<T>`, `String` (to `str`)
and `Vec<T>` (to `[T]`) let you call the inner type's methods. It corresponds to C++'s `operator*` and
`operator->` on smart pointers.

```rust run
use std::ops::Deref;

fn shout(s: impl AsRef<str>) -> String {
    s.as_ref().to_uppercase()
}

struct Sorted(Vec<i32>); // invariant: always sorted

impl Sorted {
    fn new(mut v: Vec<i32>) -> Self { v.sort(); Sorted(v) }
}

impl Deref for Sorted {
    type Target = [i32]; // read-only access to the slice; no DerefMut, so no one can unsort it
    fn deref(&self) -> &[i32] { &self.0 }
}

fn main() {
    println!("{} {}", shout("hi"), shout(String::from("there")));
    let s = Sorted::new(vec![5, 1, 4]);
    println!("{} {:?} {}", s.len(), s.first(), s.binary_search(&4).is_ok()); // slice methods via Deref
}
```

```output
HI THERE
3 Some(1) true
```

> **Pitfall:** don't use `Deref` to fake inheritance ("my `Employee` derefs to `Person` so I can call
> `person` methods"). It doesn't give you polymorphism (`&Employee` is not a `&Person` argument for a trait
> bound), and it confuses readers. Implement `Deref` only for smart-pointer-like wrappers, as `Sorted` is.

:::quiz
With `#[derive(PartialEq, Eq, PartialOrd, Ord)] struct Key { b: i32, a: i32 }`, which is true?

- [ ] `Key { b: 1, a: 9 } > Key { b: 2, a: 0 }`, because `a` comes first alphabetically
- [x] `Key { b: 1, a: 9 } < Key { b: 2, a: 0 }`, because `b` is declared first
- [ ] They are equal, because their fields sum to the same value
- [ ] The derive fails: `Ord` must be implemented by hand

Derived comparisons are lexicographic in declaration order, exactly like a defaulted `operator<=>`.
:::

:::quiz
You implement `impl From<Celsius> for Fahrenheit`. Which of these now compile? (`c` is a `Celsius`.)

- [x] `let f = Fahrenheit::from(c);`
- [x] `let f: Fahrenheit = c.into();`
- [ ] `let f: Fahrenheit = c;`
- [ ] `let c2 = Celsius::from(f);` where `f` is a `Fahrenheit`

`Into` comes free through the blanket `impl<T, U: From<T>> Into<U> for T`. There is never an implicit
conversion, and nothing converts in the other direction unless you implement that too.
:::

:::exercise Vector arithmetic {easy}
Give the starter's `Vec2` the operators `+`, `-` (binary), unary `-`, `* i64` and `Display` (as `(x, y)`),
then replace the `TODO` in `main` with one `println!` that uses them.

**Input:** lines of five integers `ax ay bx by k`.
**Output:** per line: `a+b=... a-b=... a*k=... -a=...`, each vector printed by `Display`, e.g.
`a+b=(4, 6) a-b=(-2, -2) a*k=(3, 6) -a=(-1, -2)`.

```rust starter
use std::io::{self, Read};

#[derive(Clone, Copy)]
struct Vec2 {
    x: i64,
    y: i64,
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let n: Vec<i64> = line.split_whitespace().map(|w| w.parse().unwrap()).collect();
        if n.len() != 5 {
            continue;
        }
        let a = Vec2 { x: n[0], y: n[1] };
        let b = Vec2 { x: n[2], y: n[3] };
        let k = n[4];
        // TODO: print a+b, a-b, a*k and -a using operators
        let _ = (a.x, a.y, b.x, b.y, k);
    }
}
```

```rust solution
use std::fmt;
use std::io::{self, Read};
use std::ops::{Add, Mul, Neg, Sub};

#[derive(Clone, Copy)]
struct Vec2 {
    x: i64,
    y: i64,
}

impl Add for Vec2 {
    type Output = Vec2;
    fn add(self, o: Vec2) -> Vec2 { Vec2 { x: self.x + o.x, y: self.y + o.y } }
}

impl Sub for Vec2 {
    type Output = Vec2;
    fn sub(self, o: Vec2) -> Vec2 { Vec2 { x: self.x - o.x, y: self.y - o.y } }
}

impl Neg for Vec2 {
    type Output = Vec2;
    fn neg(self) -> Vec2 { Vec2 { x: -self.x, y: -self.y } }
}

impl Mul<i64> for Vec2 {
    type Output = Vec2;
    fn mul(self, k: i64) -> Vec2 { Vec2 { x: self.x * k, y: self.y * k } }
}

impl fmt::Display for Vec2 {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "({}, {})", self.x, self.y)
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let n: Vec<i64> = line.split_whitespace().map(|w| w.parse().unwrap()).collect();
        if n.len() != 5 {
            continue;
        }
        let a = Vec2 { x: n[0], y: n[1] };
        let b = Vec2 { x: n[2], y: n[3] };
        let k = n[4];
        println!("a+b={} a-b={} a*k={} -a={}", a + b, a - b, a * k, -a);
    }
}
```

```hint
Each operator is one `impl`: `impl Add for Vec2 { type Output = Vec2; fn add(self, o: Vec2) -> Vec2 { ... } }`.
`Mul<i64>` names the right-hand side type.
```

```stdin
1 2 3 4 3
```

```expected
a+b=(4, 6) a-b=(-2, -2) a*k=(3, 6) -a=(-1, -2)
```

```stdin
0 0 -5 7 0
-3 9 3 -9 -2
```

```expected hidden
a+b=(-5, 7) a-b=(5, -7) a*k=(0, 0) -a=(0, 0)
a+b=(0, 0) a-b=(-6, 18) a*k=(6, -18) -a=(3, -9)
```

```checks
must impl\s+Add\s+for\s+Vec2 :: Implement std::ops::Add for Vec2.
must impl\s+Neg\s+for\s+Vec2 :: Implement std::ops::Neg for Vec2.
must impl\s+(fmt::|std::fmt::)?Display\s+for\s+Vec2 :: Implement Display for Vec2.
```
:::

:::exercise Port the Version type {medium}
Port this C++ type. Use `#[derive]` for the comparison operators, implement `FromStr` for parsing (so
`s.parse::<Version>()` works) and `Display` for printing.

```cpp
struct Version {
    unsigned major, minor, patch;
    auto operator<=>(const Version&) const = default;
};
std::ostream& operator<<(std::ostream& os, const Version& v) {
    return os << 'v' << v.major << '.' << v.minor << '.' << v.patch;
}
// Parses "MAJOR.MINOR.PATCH" (exactly three non-negative integers); throws on anything else.
Version parse(const std::string& s);
```

**Input:** whitespace-separated version strings.
**Output:** first one line `invalid: S` per string that doesn't parse, in input order. Then
`sorted: ...` with the distinct valid versions in ascending order separated by spaces, and
`newest: V` (or `newest: none` if there are no valid versions). Note that `1.10.0` is newer than `1.9.3`.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut words: Vec<&str> = input.split_whitespace().collect();
    words.sort();
    println!("sorted: {}", words.join(" "));
}
```

```rust solution
use std::fmt;
use std::io::{self, Read};
use std::str::FromStr;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Version {
    major: u32,
    minor: u32,
    patch: u32,
}

impl FromStr for Version {
    type Err = ();
    fn from_str(s: &str) -> Result<Self, ()> {
        let parts: Vec<&str> = s.split('.').collect();
        if parts.len() != 3 {
            return Err(());
        }
        let n = |i: usize| parts[i].parse::<u32>().map_err(|_| ());
        Ok(Version { major: n(0)?, minor: n(1)?, patch: n(2)? })
    }
}

impl fmt::Display for Version {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "v{}.{}.{}", self.major, self.minor, self.patch)
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut good: Vec<Version> = Vec::new();
    for w in input.split_whitespace() {
        match w.parse::<Version>() {
            Ok(v) => good.push(v),
            Err(()) => println!("invalid: {w}"),
        }
    }
    good.sort();
    good.dedup();
    let shown: Vec<String> = good.iter().map(|v| v.to_string()).collect();
    println!("sorted: {}", shown.join(" "));
    match good.last() {
        Some(v) => println!("newest: {v}"),
        None => println!("newest: none"),
    }
}
```

```hint
`#[derive(PartialEq, Eq, PartialOrd, Ord)]` with the fields declared `major, minor, patch` gives exactly the
order of the defaulted `<=>`.
```

```hint
`impl FromStr for Version { type Err = (); fn from_str(s: &str) -> Result<Self, ()> { ... } }`. `"1.2".split('.')`
gives two parts, and `"1.x.3"` fails `parse::<u32>()`. After sorting, `dedup()` removes adjacent duplicates.
```

```stdin
1.9.3 1.10.0 0.1.0 1.9.3 2.0
```

```expected
invalid: 2.0
sorted: v0.1.0 v1.9.3 v1.10.0
newest: v1.10.0
```

```stdin
a.b.c 1..2 -1.0.0
```

```expected hidden
invalid: a.b.c
invalid: 1..2
invalid: -1.0.0
sorted:
newest: none
```

```checks
must derive\([^)]*\bOrd\b :: Derive Ord instead of writing the comparison by hand.
must impl\s+(std::str::)?FromStr\s+for\s+Version :: Implement FromStr for Version.
```
:::

:::exercise Exact fractions {hard}
Write a `Frac` type for exact rational arithmetic and make it a full citizen of the language.

- Store `num: i64, den: i64` **normalized**: `den > 0` and `gcd(|num|, den) == 1` (zero is `0/1`). Then the
  derived `PartialEq`/`Eq` are correct.
- Implement `Add`, `Sub`, `Mul`, `Div` and `Neg`.
- Implement `Ord` (and `PartialOrd`) **by hand**: compare `a/b` with `c/d` by comparing `a*d` with `c*b`. A
  derived `Ord` would compare numerators first, which is wrong (`1/2 < 2/5`?).
- `Display`: `N` if the denominator is 1, else `N/D`.
- `FromStr`: `N` or `N/D` (D may be negative; normalize it).

**Input:** one command per line:
- `A OP B` with `OP` one of `+ - * /` prints the result;
- `A cmp B` prints `A < B`, `A = B` or `A > B` (each fraction normalized);
- `sort F1 F2 ...` prints the fractions in ascending order, space-separated;
- `max F1 F2 ...` prints the largest.

Division by a zero fraction prints `division by zero`. All values stay well within `i64`.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        println!("{line}");
    }
}
```

```rust solution
use std::cmp::Ordering;
use std::fmt;
use std::io::{self, Read};
use std::ops::{Add, Div, Mul, Neg, Sub};
use std::str::FromStr;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Frac {
    num: i64,
    den: i64,
}

fn gcd(a: i64, b: i64) -> i64 {
    if b == 0 { a.abs() } else { gcd(b, a % b) }
}

impl Frac {
    fn new(num: i64, den: i64) -> Frac {
        let (mut n, mut d) = (num, den);
        if d < 0 {
            n = -n;
            d = -d;
        }
        let g = gcd(n, d).max(1);
        Frac { num: n / g, den: d / g }
    }
}

impl Add for Frac {
    type Output = Frac;
    fn add(self, o: Frac) -> Frac { Frac::new(self.num * o.den + o.num * self.den, self.den * o.den) }
}

impl Neg for Frac {
    type Output = Frac;
    fn neg(self) -> Frac { Frac { num: -self.num, den: self.den } }
}

impl Sub for Frac {
    type Output = Frac;
    fn sub(self, o: Frac) -> Frac { self + -o }
}

impl Mul for Frac {
    type Output = Frac;
    fn mul(self, o: Frac) -> Frac { Frac::new(self.num * o.num, self.den * o.den) }
}

impl Div for Frac {
    type Output = Frac;
    fn div(self, o: Frac) -> Frac { Frac::new(self.num * o.den, self.den * o.num) }
}

impl Ord for Frac {
    fn cmp(&self, o: &Frac) -> Ordering { (self.num * o.den).cmp(&(o.num * self.den)) }
}

impl PartialOrd for Frac {
    fn partial_cmp(&self, o: &Frac) -> Option<Ordering> { Some(self.cmp(o)) }
}

impl fmt::Display for Frac {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        if self.den == 1 { write!(f, "{}", self.num) } else { write!(f, "{}/{}", self.num, self.den) }
    }
}

impl FromStr for Frac {
    type Err = std::num::ParseIntError;
    fn from_str(s: &str) -> Result<Frac, Self::Err> {
        match s.split_once('/') {
            Some((n, d)) => Ok(Frac::new(n.parse()?, d.parse()?)),
            None => Ok(Frac::new(s.parse()?, 1)),
        }
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        if p.is_empty() {
            continue;
        }
        if p[0] == "sort" || p[0] == "max" {
            let mut v: Vec<Frac> = p[1..].iter().map(|s| s.parse().unwrap()).collect();
            if p[0] == "max" {
                println!("{}", v.iter().max().unwrap());
            } else {
                v.sort();
                let s: Vec<String> = v.iter().map(|f| f.to_string()).collect();
                println!("{}", s.join(" "));
            }
            continue;
        }
        let a: Frac = p[0].parse().unwrap();
        let b: Frac = p[2].parse().unwrap();
        match p[1] {
            "+" => println!("{}", a + b),
            "-" => println!("{}", a - b),
            "*" => println!("{}", a * b),
            "/" if b.num == 0 => println!("division by zero"),
            "/" => println!("{}", a / b),
            _ => {
                let sym = match a.cmp(&b) {
                    Ordering::Less => "<",
                    Ordering::Equal => "=",
                    Ordering::Greater => ">",
                };
                println!("{a} {sym} {b}");
            }
        }
    }
}
```

```hint
Normalize in one constructor, `Frac::new(num, den)`: flip both signs if `den < 0`, then divide both by
`gcd(|num|, den)` (use 1 if the gcd is 0). Every operator builds its result through `Frac::new`.
```

```hint
`impl Ord for Frac { fn cmp(&self, o: &Frac) -> Ordering { (self.num * o.den).cmp(&(o.num * self.den)) } }`
works because both denominators are positive. Then `impl PartialOrd` returns `Some(self.cmp(o))`, which is
the standard way to keep the two consistent.
```

```stdin
1/2 + 1/3
3/4 - 1/4
2/3 * 3/4
1/2 / 1/4
1/2 cmp 2/5
2/4 cmp 1/2
sort 1/2 2/5 -3 7/7
```

```expected
5/6
1/2
1/2
2
1/2 > 2/5
1/2 = 1/2
-3 2/5 1/2 1
```

```stdin
5 / 0
0/7 + 0/3
1/-2 cmp -1/2
max 1/3 2/7 3/10
6/-4 * -1
```

```expected hidden
division by zero
0
-1/2 = -1/2
1/3
3/2
```

```stdin
sort 1/100 1/99 -1/99 0
-7/3 - -1/3
max -5 -9/2
1/6 + 1/3
```

```expected hidden
-1/99 0 1/100 1/99
-2
-9/2
1/2
```

```checks
must impl\s+Ord\s+for\s+Frac :: Implement Ord for Frac by hand.
mustnot derive\([^)]*\bOrd\b :: A derived Ord would compare numerators first; implement it yourself.
must impl\s+(fmt::|std::fmt::)?Display\s+for\s+Frac :: Implement Display for Frac.
```
:::
