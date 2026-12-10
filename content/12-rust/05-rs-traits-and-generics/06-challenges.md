---
title: "Traits and Generics: Challenges"
summary: Hard problems - a polynomial type with operator overloading and Display, generic matrix powers over pluggable semirings, an event bus of boxed trait objects, and an arbitrary-precision integer with a hand-written Ord.
---

These problems combine the whole module: traits with associated items, generic code with bounds, trait
objects, operator overloading and the standard traits. Each one is a small library plus a driver that reads
commands. Design the types first; the driver is the easy part.

## Warm-up: predict the output

:::quiz
What does this print?

```rust
trait Greet {
    fn hi(&self) -> String { "trait".to_string() }
}

struct S;

impl S {
    fn hi(&self) -> String { "inherent".to_string() }
}

impl Greet for S {}

fn call<T: Greet>(t: &T) -> String { t.hi() }

fn main() {
    let s = S;
    println!("{} {} {}", s.hi(), call(&s), Greet::hi(&s));
}
```

- [ ] `inherent inherent inherent`
- [x] `inherent trait trait`
- [ ] `trait trait trait`
- [ ] It does not compile: `hi` is ambiguous

Method-call syntax on a concrete type prefers an **inherent** method over a trait method with the same name,
so `s.hi()` is `"inherent"`. Inside `call`, all the compiler knows about `T` is `T: Greet`, so `t.hi()` can
only mean `Greet::hi`, even though `T` is `S`. Generic code sees exactly its bounds; there is no
instantiation-time lookup that could find the inherent method, unlike a C++ template.
:::

:::quiz
What does this print?

```rust
#[derive(PartialEq, PartialOrd)]
enum Level { High, Low(u8) }

fn main() {
    println!("{} {} {}",
        Level::High < Level::Low(0),
        None < Some(-5),
        (2, "a") < (2, "B"));
}
```

- [x] `true true false`
- [ ] `false true false`
- [ ] `true false true`
- [ ] It does not compile: enums can't derive `PartialOrd`

Derived orderings on enums compare the **variant first, in declaration order**, then the fields, so `High`
(declared first) is less than any `Low`. `Option` is declared `None, Some(T)`, so `None` is less than every
`Some`. Tuples compare lexicographically, and `"a"` (byte 97) is greater than `"B"` (byte 66).
:::

## Problems

:::exercise Polynomial algebra {hard}
Implement a polynomial type with integer coefficients and use operator overloading to drive a small
calculator with named registers.

Implement `Add`, `Sub`, `Mul` and `Neg` **for `&Poly`** (so `&a * &b` doesn't consume the registers) and
`Display` with the format below.

**Input:** commands, one per line:

- `def NAME C0 C1 ... Cn`: define `NAME` as `C0 + C1 x + ... + Cn x^n` (ascending powers; at least one
  coefficient; trailing zeros allowed);
- `add DST A B`, `sub DST A B`, `mul DST A B`: `DST = A op B` (`DST` may be `A` or `B`, or new);
- `neg DST A`, `deriv DST A`: negation and derivative;
- `show A`: print `A = POLY`;
- `eval A X`: print `A(X) = V`.

If an operand is undefined, print `undefined NAME` for the first undefined operand and do nothing else.
`DST` never needs to exist beforehand.

**Display:** terms from the highest power down, skipping zero coefficients. A term is the coefficient's
absolute value (omitted when it is 1, unless the power is 0), then `x` for power 1 or `x^K` for power `K > 1`.
The first term is prefixed with `-` if negative; later terms are joined with ` + ` or ` - `. The zero
polynomial prints `0`. Example: `3x^2 - x + 1`.

**Constraints:** all coefficients and values fit comfortably in `i64`.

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
use std::collections::BTreeMap;
use std::fmt;
use std::io::{self, Read};
use std::ops::{Add, Mul, Neg, Sub};

#[derive(Clone, PartialEq, Debug)]
struct Poly {
    c: Vec<i64>, // ascending, no trailing zeros; empty = 0
}

impl Poly {
    fn new(mut c: Vec<i64>) -> Poly {
        while c.last() == Some(&0) {
            c.pop();
        }
        Poly { c }
    }
    fn eval(&self, x: i64) -> i64 {
        self.c.iter().rev().fold(0, |acc, &k| acc * x + k)
    }
    fn deriv(&self) -> Poly {
        Poly::new(self.c.iter().enumerate().skip(1).map(|(i, &k)| k * i as i64).collect())
    }
}

impl Add for &Poly {
    type Output = Poly;
    fn add(self, o: &Poly) -> Poly {
        let n = self.c.len().max(o.c.len());
        Poly::new((0..n).map(|i| self.c.get(i).unwrap_or(&0) + o.c.get(i).unwrap_or(&0)).collect())
    }
}

impl Neg for &Poly {
    type Output = Poly;
    fn neg(self) -> Poly {
        Poly::new(self.c.iter().map(|k| -k).collect())
    }
}

impl Sub for &Poly {
    type Output = Poly;
    fn sub(self, o: &Poly) -> Poly {
        self + &(-o)
    }
}

impl Mul for &Poly {
    type Output = Poly;
    fn mul(self, o: &Poly) -> Poly {
        if self.c.is_empty() || o.c.is_empty() {
            return Poly::new(vec![]);
        }
        let mut r = vec![0; self.c.len() + o.c.len() - 1];
        for (i, a) in self.c.iter().enumerate() {
            for (j, b) in o.c.iter().enumerate() {
                r[i + j] += a * b;
            }
        }
        Poly::new(r)
    }
}

impl fmt::Display for Poly {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        if self.c.is_empty() {
            return write!(f, "0");
        }
        let mut first = true;
        for (d, &k) in self.c.iter().enumerate().rev() {
            if k == 0 {
                continue;
            }
            if first {
                if k < 0 {
                    write!(f, "-")?;
                }
            } else {
                write!(f, "{}", if k < 0 { " - " } else { " + " })?;
            }
            first = false;
            let m = k.abs();
            if d == 0 || m != 1 {
                write!(f, "{m}")?;
            }
            match d {
                0 => {}
                1 => write!(f, "x")?,
                _ => write!(f, "x^{d}")?,
            }
        }
        Ok(())
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut regs: BTreeMap<String, Poly> = BTreeMap::new();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        if p.is_empty() {
            continue;
        }
        if p[0] == "def" {
            let c = p[2..].iter().map(|w| w.parse().unwrap()).collect();
            regs.insert(p[1].to_string(), Poly::new(c));
            continue;
        }
        let srcs: &[&str] = match p[0] {
            "add" | "sub" | "mul" => &p[2..4],
            "neg" | "deriv" => &p[2..3],
            _ => &p[1..2],
        };
        if let Some(missing) = srcs.iter().find(|s| !regs.contains_key(**s)) {
            println!("undefined {missing}");
            continue;
        }
        let a = &regs[srcs[0]];
        let result = match p[0] {
            "add" => a + &regs[srcs[1]],
            "sub" => a - &regs[srcs[1]],
            "mul" => a * &regs[srcs[1]],
            "neg" => -a,
            "deriv" => a.deriv(),
            "show" => {
                println!("{} = {}", p[1], a);
                continue;
            }
            _ => {
                let x: i64 = p[2].parse().unwrap();
                println!("{}({}) = {}", p[1], x, a.eval(x));
                continue;
            }
        };
        regs.insert(p[1].to_string(), result);
    }
}
```

```hint
Store the coefficients in ascending order with no trailing zeros (an empty `Vec` is the zero polynomial).
Normalizing in one constructor, `Poly::new(Vec<i64>)`, keeps `==` and `Display` simple.
```

```hint
`impl Mul for &Poly { type Output = Poly; fn mul(self, o: &Poly) -> Poly { ... } }`. With `regs` a map,
`&regs["a"] * &regs["b"]` borrows both operands; the result is a new `Poly` you insert afterwards.
```

```hint
Evaluate with Horner's rule: `c.iter().rev().fold(0, |acc, &k| acc * x + k)`.
```

```stdin
def p 1 -1 3
def q 0 1
show p
add r p q
show r
mul s p q
show s
sub t q q
show t
neg u p
show u
deriv d s
show d
eval s 2
eval s -3
show zz
add w p zz
```

```expected
p = 3x^2 - x + 1
r = 3x^2 + 1
s = 3x^3 - x^2 + x
t = 0
u = -3x^2 + x - 1
d = 9x^2 - 2x + 1
s(2) = 22
s(-3) = -93
undefined zz
undefined zz
```

```stdin
def a 0 0 0
show a
def b 5
show b
def c -1 0 0 -1
show c
mul c c c
show c
eval c 2
deriv e b
show e
def one 1
def x 0 1
sub y x one
mul y y y
mul y y y
show y
eval y 3
sub a a a
show a
mul m a y
show m
neg nn missing
```

```expected hidden
a = 0
b = 5
c = -x^3 - 1
c = x^6 + 2x^3 + 1
c(2) = 81
e = 0
y = x^4 - 4x^3 + 6x^2 - 4x + 1
y(3) = 16
a = 0
m = 0
undefined missing
```

```stdin
def z 0
show z
deriv z z
show z
def p -1
show p
def q 0 -1
show q
def k 0 0 7
show k
mul r q k
show r
eval r -2
add s r k
show s
sub t s s
show t
```

```expected hidden
z = 0
z = 0
p = -1
q = -x
k = 7x^2
r = -7x^3
r(-2) = 56
s = -7x^3 + 7x^2
t = 0
```

```checks
must impl\s+(std::ops::)?Mul\s+for\s+&\s*Poly :: Implement Mul for &Poly.
must impl\s+(std::ops::)?Neg\s+for :: Implement Neg.
must impl\s+(fmt::|std::fmt::)?Display\s+for\s+Poly :: Implement Display for Poly.
```
:::

:::exercise Matrix powers over semirings {hard}
Matrix multiplication only needs "plus" and "times" with identities: a **semiring**. Swap the semiring and
the same `A^K` answers different questions about walks of exactly `K` edges in a graph:

| Query | Semiring | plus | times | ZERO | ONE | an edge is |
| --- | --- | --- | --- | --- | --- | --- |
| `count K` | counting mod 1000000007 | `+` | `*` | 0 | 1 | 1 (parallel edges add up) |
| `shortest K` | min-plus | `min` | `+` | infinity | 0 | its weight (keep the minimum) |
| `reach K` | boolean | `or` | `and` | false | true | true |

Write a `Semiring` trait with associated consts `ZERO` and `ONE`, one generic `Matrix<S: Semiring>` with
multiplication and exponentiation by squaring, and three implementations. The matrix code must be written
**once**, generically.

**Input:** the first line is `N M` (1 <= N <= 8, 0 <= M <= 50), then `M` lines `U V W`: a directed edge from
`U` to `V` (0-based) with weight `1 <= W <= 1000`. Then queries `count K`, `shortest K` or `reach K` with
`0 <= K <= 10^12`.

**Output:** for each query, a line `QUERY K:` and then the `N` rows of `A^K`, values separated by spaces.
`A^0` is the identity matrix. Infinity prints `inf`, booleans print `1` or `0`.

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
use std::fmt::{self, Display};
use std::io::{self, Read};

trait Semiring: Copy + Display {
    const ZERO: Self;
    const ONE: Self;
    fn plus(self, o: Self) -> Self;
    fn times(self, o: Self) -> Self;
    fn from_edge(w: u64) -> Self;
}

const MOD: u64 = 1_000_000_007;

#[derive(Clone, Copy)]
struct Count(u64);

#[derive(Clone, Copy)]
struct MinPlus(Option<u64>); // None = unreachable (infinity)

#[derive(Clone, Copy)]
struct Reach(bool);

impl Semiring for Count {
    const ZERO: Self = Count(0);
    const ONE: Self = Count(1);
    fn plus(self, o: Self) -> Self { Count((self.0 + o.0) % MOD) }
    fn times(self, o: Self) -> Self { Count(self.0 * o.0 % MOD) }
    fn from_edge(_: u64) -> Self { Count(1) }
}

impl Semiring for MinPlus {
    const ZERO: Self = MinPlus(None);
    const ONE: Self = MinPlus(Some(0));
    fn plus(self, o: Self) -> Self {
        match (self.0, o.0) {
            (Some(a), Some(b)) => MinPlus(Some(a.min(b))),
            (a, None) => MinPlus(a),
            (None, b) => MinPlus(b),
        }
    }
    fn times(self, o: Self) -> Self {
        match (self.0, o.0) {
            (Some(a), Some(b)) => MinPlus(Some(a + b)),
            _ => MinPlus(None),
        }
    }
    fn from_edge(w: u64) -> Self { MinPlus(Some(w)) }
}

impl Semiring for Reach {
    const ZERO: Self = Reach(false);
    const ONE: Self = Reach(true);
    fn plus(self, o: Self) -> Self { Reach(self.0 || o.0) }
    fn times(self, o: Self) -> Self { Reach(self.0 && o.0) }
    fn from_edge(_: u64) -> Self { Reach(true) }
}

impl Display for Count {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { write!(f, "{}", self.0) }
}

impl Display for MinPlus {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self.0 {
            Some(v) => write!(f, "{v}"),
            None => write!(f, "inf"),
        }
    }
}

impl Display for Reach {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { write!(f, "{}", if self.0 { 1 } else { 0 }) }
}

#[derive(Clone)]
struct Matrix<S: Semiring> {
    n: usize,
    a: Vec<S>,
}

impl<S: Semiring> Matrix<S> {
    fn identity(n: usize) -> Self {
        let mut a = vec![S::ZERO; n * n];
        for i in 0..n {
            a[i * n + i] = S::ONE;
        }
        Matrix { n, a }
    }

    fn from_edges(n: usize, edges: &[(usize, usize, u64)]) -> Self {
        let mut a = vec![S::ZERO; n * n];
        for &(u, v, w) in edges {
            a[u * n + v] = a[u * n + v].plus(S::from_edge(w));
        }
        Matrix { n, a }
    }

    fn mul(&self, o: &Self) -> Self {
        let n = self.n;
        let mut a = vec![S::ZERO; n * n];
        for i in 0..n {
            for k in 0..n {
                let x = self.a[i * n + k];
                for j in 0..n {
                    a[i * n + j] = a[i * n + j].plus(x.times(o.a[k * n + j]));
                }
            }
        }
        Matrix { n, a }
    }

    fn pow(&self, mut k: u64) -> Self {
        let mut result = Matrix::identity(self.n);
        let mut base = self.clone();
        while k > 0 {
            if k & 1 == 1 {
                result = result.mul(&base);
            }
            base = base.mul(&base);
            k >>= 1;
        }
        result
    }

    fn print(&self) {
        for row in self.a.chunks(self.n) {
            let cells: Vec<String> = row.iter().map(|x| x.to_string()).collect();
            println!("{}", cells.join(" "));
        }
    }
}

fn answer<S: Semiring>(name: &str, k: u64, n: usize, edges: &[(usize, usize, u64)]) {
    println!("{name} {k}:");
    Matrix::<S>::from_edges(n, edges).pow(k).print();
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let first: Vec<usize> = lines.next().unwrap().split_whitespace().map(|w| w.parse().unwrap()).collect();
    let (n, m) = (first[0], first[1]);
    let mut edges = Vec::new();
    for _ in 0..m {
        let e: Vec<u64> = lines.next().unwrap().split_whitespace().map(|w| w.parse().unwrap()).collect();
        edges.push((e[0] as usize, e[1] as usize, e[2]));
    }
    for line in lines {
        let Some((q, k)) = line.split_once(' ') else { continue };
        let k: u64 = k.trim().parse().unwrap();
        match q {
            "count" => answer::<Count>(q, k, n, &edges),
            "shortest" => answer::<MinPlus>(q, k, n, &edges),
            "reach" => answer::<Reach>(q, k, n, &edges),
            _ => {}
        }
    }
}
```

```hint
`trait Semiring: Copy + Display { const ZERO: Self; const ONE: Self; fn plus(self, o: Self) -> Self;
fn times(self, o: Self) -> Self; fn from_edge(w: u64) -> Self; }`. Then
`impl<S: Semiring> Matrix<S> { fn mul(&self, o: &Self) -> Self; fn pow(&self, k: u64) -> Self }`.
```

```hint
Model min-plus as `struct MinPlus(Option<u64>)` with `None` as infinity, so you never add to a sentinel
and overflow.
```

```hint
One generic driver, `fn answer<S: Semiring>(name: &str, k: u64, ...)`, called as `answer::<Count>(...)`,
gives you three monomorphized copies of the whole matrix code.
```

```stdin
3 4
0 1 5
1 2 3
0 2 10
0 1 2
count 2
shortest 2
reach 1
shortest 0
count 1
```

```expected
count 2:
0 0 2
0 0 0
0 0 0
shortest 2:
inf inf 5
inf inf inf
inf inf inf
reach 1:
0 1 1
0 0 1
0 0 0
shortest 0:
0 inf inf
inf 0 inf
inf inf 0
count 1:
0 2 1
0 0 1
0 0 0
```

```stdin
2 3
0 1 1
1 0 1
0 0 1
count 60
shortest 1000000000000
reach 3
```

```expected hidden
count 60:
730764433 8745084
8745084 722019349
shortest 1000000000000:
1000000000000 1000000000000
1000000000000 1000000000000
reach 3:
1 1
1 1
```

```stdin
4 0
reach 0
shortest 5
```

```expected hidden
reach 0:
1 0 0 0
0 1 0 0
0 0 1 0
0 0 0 1
shortest 5:
inf inf inf inf
inf inf inf inf
inf inf inf inf
inf inf inf inf
```

```checks
must trait\s+Semiring :: Define a Semiring trait.
must const\s+ZERO :: Give the semiring an associated const ZERO.
must struct\s+Matrix\s*<\s*S :: Write one generic Matrix type.
```
:::

:::exercise Event bus with boxed handlers {hard}
Build an event bus: handlers of different kinds subscribe to topics and react to events. Store them as
`Box<dyn Handler>`; each event is delivered to every subscribed handler **in registration order**.

**Input:** commands, one per line:

- `handler NAME KIND [ARG] on T1,T2,...`: register a handler for the comma-separated topics. Kinds:
  - `count`: counts the events it receives; prints nothing per event.
  - `threshold LIMIT`: prints `alert TOPIC VALUE` when it receives a value `> LIMIT` and the previous value
    *this handler* received was not above the limit (or there was none). In other words it alerts on
    crossing upward only.
  - `avg N`: keeps the last `N` values (1 <= N <= 7) it received and prints `avg X` after each event, the mean
    of those values with 2 decimals.
  - `max`: prints `new max TOPIC VALUE` whenever it receives a value strictly greater than all before.
  If the kind is unknown or its argument is missing, print `bad handler NAME` and register nothing.
- `event TOPIC VALUE`: deliver an integer event. Each handler's output is printed as `NAME: MESSAGE`. If no
  handler subscribes to the topic, print `dropped TOPIC VALUE`.
- `report`: one line per handler in registration order, `NAME: SUMMARY`, where the summary is
  `N events` (count), `N alerts` (threshold), `avg X over N values` (avg: the current window mean and the
  total number of values ever received) or `max V` (max). An avg or max handler that has received nothing
  reports `no data`.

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
use std::collections::VecDeque;
use std::io::{self, Read};

trait Handler {
    fn on_event(&mut self, topic: &str, value: i64) -> Option<String>;
    fn report(&self) -> String;
}

struct Counter { n: u64 }
struct Threshold { limit: i64, above: bool, alerts: u64 }
struct Average { window: usize, last: VecDeque<i64>, seen: u64 }
struct Max { best: Option<i64> }

impl Handler for Counter {
    fn on_event(&mut self, _: &str, _: i64) -> Option<String> {
        self.n += 1;
        None
    }
    fn report(&self) -> String { format!("{} events", self.n) }
}

impl Handler for Threshold {
    fn on_event(&mut self, topic: &str, value: i64) -> Option<String> {
        let was_above = self.above;
        self.above = value > self.limit;
        if self.above && !was_above {
            self.alerts += 1;
            Some(format!("alert {topic} {value}"))
        } else {
            None
        }
    }
    fn report(&self) -> String { format!("{} alerts", self.alerts) }
}

impl Average {
    fn mean(&self) -> f64 { self.last.iter().sum::<i64>() as f64 / self.last.len() as f64 }
}

impl Handler for Average {
    fn on_event(&mut self, _: &str, value: i64) -> Option<String> {
        self.last.push_back(value);
        if self.last.len() > self.window {
            self.last.pop_front();
        }
        self.seen += 1;
        Some(format!("avg {:.2}", self.mean()))
    }
    fn report(&self) -> String {
        if self.seen == 0 { "no data".into() } else { format!("avg {:.2} over {} values", self.mean(), self.seen) }
    }
}

impl Handler for Max {
    fn on_event(&mut self, topic: &str, value: i64) -> Option<String> {
        if self.best.is_none_or(|b| value > b) {
            self.best = Some(value);
            Some(format!("new max {topic} {value}"))
        } else {
            None
        }
    }
    fn report(&self) -> String {
        match self.best {
            Some(b) => format!("max {b}"),
            None => "no data".into(),
        }
    }
}

struct Registration {
    name: String,
    topics: Vec<String>,
    handler: Box<dyn Handler>,
}

fn make(kind: &str, args: &[&str]) -> Option<Box<dyn Handler>> {
    let arg = |i: usize| args.get(i).and_then(|s| s.parse::<i64>().ok());
    Some(match kind {
        "count" => Box::new(Counter { n: 0 }),
        "threshold" => Box::new(Threshold { limit: arg(0)?, above: false, alerts: 0 }),
        "avg" => Box::new(Average { window: arg(0)? as usize, last: VecDeque::new(), seen: 0 }),
        "max" => Box::new(Max { best: None }),
        _ => return None,
    })
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut regs: Vec<Registration> = Vec::new();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["handler", name, kind, rest @ ..] => {
                let on = rest.iter().position(|w| *w == "on").unwrap();
                match make(kind, &rest[..on]) {
                    Some(handler) => regs.push(Registration {
                        name: name.to_string(),
                        topics: rest[on + 1].split(',').map(String::from).collect(),
                        handler,
                    }),
                    None => println!("bad handler {name}"),
                }
            }
            ["event", topic, value] => {
                let v: i64 = value.parse().unwrap();
                let mut delivered = false;
                for r in regs.iter_mut().filter(|r| r.topics.iter().any(|t| t == topic)) {
                    delivered = true;
                    if let Some(msg) = r.handler.on_event(topic, v) {
                        println!("{}: {}", r.name, msg);
                    }
                }
                if !delivered {
                    println!("dropped {topic} {v}");
                }
            }
            ["report"] => {
                for r in &regs {
                    println!("{}: {}", r.name, r.handler.report());
                }
            }
            _ => {}
        }
    }
}
```

```hint
`trait Handler { fn on_event(&mut self, topic: &str, value: i64) -> Option<String>; fn report(&self) -> String; }`.
The name and topics are the same for every kind, so keep them outside the trait, in a
`struct Registration { name: String, topics: Vec<String>, handler: Box<dyn Handler> }`.
```

```hint
A factory `fn make(kind: &str, args: &[&str]) -> Option<Box<dyn Handler>>` can use `?` on a missing or
unparsable argument. To deliver an event, iterate with `iter_mut()`: `on_event` needs `&mut`.
```

```hint
Floating-point `.sum()` is fine here (the window is never empty when you compute a mean), but compute the
mean from integers: `sum as f64 / len as f64`.
```

```stdin
handler all count on cpu,mem
handler hot threshold 80 on cpu
handler smooth avg 3 on cpu
handler peak max on cpu,mem
event cpu 50
event cpu 90
event mem 70
event cpu 95
event cpu 60
event cpu 85
event disk 10
report
```

```expected
smooth: avg 50.00
peak: new max cpu 50
hot: alert cpu 90
smooth: avg 70.00
peak: new max cpu 90
smooth: avg 78.33
peak: new max cpu 95
smooth: avg 81.67
hot: alert cpu 85
smooth: avg 80.00
dropped disk 10
all: 6 events
hot: 2 alerts
smooth: avg 80.00 over 5 values
peak: max 95
```

```stdin
report
handler x bogus on a
handler y avg on a
handler c count on a
event b 1
report
```

```expected hidden
bad handler x
bad handler y
dropped b 1
c: 0 events
```

```stdin
handler a avg 1 on t
handler b threshold 0 on t,u
handler m max on u
event t -5
event t 3
event u 4
event u -1
event u 1
event t -7
report
```

```expected hidden
a: avg -5.00
a: avg 3.00
b: alert t 3
m: new max u 4
b: alert u 1
a: avg -7.00
a: avg -7.00 over 3 values
b: 2 alerts
m: max 4
```

```checks
must Box\s*<\s*dyn\s+Handler\s*> :: Store the handlers as Box<dyn Handler>.
must &mut\s+self :: Handlers must be able to update their state through &mut self.
```
:::

:::exercise Big integers in RPN {hard}
Implement an arbitrary-precision unsigned integer `BigUint` and use it to evaluate expressions in reverse
Polish notation.

Implement `Add` and `Mul` (for `&BigUint`), `Ord` **by hand** (a derived `Ord` on a little-endian digit vector
would be wrong), `Display` and `FromStr`. Subtraction can fail, so make it a method
`fn checked_sub(&self, o: &BigUint) -> Option<BigUint>`.

**Input:** one expression per line, tokens separated by spaces:

- a non-negative integer literal of any length (leading zeros allowed): push it;
- `+`, `-`, `*`, `max`: pop `b`, pop `a`, push `a + b`, `a - b`, `a * b` or the larger of the two;
- `!`: pop `a` (at most 200) and push `a!` (`0! = 1`).

**Output:** per line, the single value left on the stack. Errors, checked in order as tokens are processed:
`error: negative` if a subtraction would go below zero, `error: token` for any other token,
`error: stack` if an operator lacks operands or if the stack doesn't hold exactly one value at the end.
Blank lines are skipped.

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
use std::cmp::Ordering;
use std::fmt;
use std::io::{self, Read};
use std::ops::{Add, Mul};
use std::str::FromStr;

const BASE: u64 = 1_000_000_000;

#[derive(Clone, PartialEq, Eq, Debug)]
struct BigUint {
    limbs: Vec<u64>, // little-endian base 10^9, no leading zero limbs; zero is empty
}

impl BigUint {
    fn from_u64(mut v: u64) -> Self {
        let mut limbs = Vec::new();
        while v > 0 {
            limbs.push(v % BASE);
            v /= BASE;
        }
        BigUint { limbs }
    }

    fn trim(mut self) -> Self {
        while self.limbs.last() == Some(&0) {
            self.limbs.pop();
        }
        self
    }

    fn checked_sub(&self, o: &BigUint) -> Option<BigUint> {
        if *self < *o {
            return None;
        }
        let mut out = Vec::with_capacity(self.limbs.len());
        let mut borrow = 0;
        for i in 0..self.limbs.len() {
            let sub = o.limbs.get(i).copied().unwrap_or(0) + borrow;
            if self.limbs[i] >= sub {
                out.push(self.limbs[i] - sub);
                borrow = 0;
            } else {
                out.push(self.limbs[i] + BASE - sub);
                borrow = 1;
            }
        }
        Some(BigUint { limbs: out }.trim())
    }
}

impl Add for &BigUint {
    type Output = BigUint;
    fn add(self, o: &BigUint) -> BigUint {
        let n = self.limbs.len().max(o.limbs.len());
        let mut out = Vec::with_capacity(n + 1);
        let mut carry = 0;
        for i in 0..n {
            let s = self.limbs.get(i).copied().unwrap_or(0) + o.limbs.get(i).copied().unwrap_or(0) + carry;
            out.push(s % BASE);
            carry = s / BASE;
        }
        if carry > 0 {
            out.push(carry);
        }
        BigUint { limbs: out }
    }
}

impl Mul for &BigUint {
    type Output = BigUint;
    fn mul(self, o: &BigUint) -> BigUint {
        if self.limbs.is_empty() || o.limbs.is_empty() {
            return BigUint { limbs: vec![] };
        }
        let mut out = vec![0u64; self.limbs.len() + o.limbs.len()];
        for (i, &a) in self.limbs.iter().enumerate() {
            let mut carry = 0;
            for (j, &b) in o.limbs.iter().enumerate() {
                let cur = out[i + j] + a * b + carry;
                out[i + j] = cur % BASE;
                carry = cur / BASE;
            }
            let mut k = i + o.limbs.len();
            while carry > 0 {
                let cur = out[k] + carry;
                out[k] = cur % BASE;
                carry = cur / BASE;
                k += 1;
            }
        }
        BigUint { limbs: out }.trim()
    }
}

impl Ord for BigUint {
    fn cmp(&self, o: &Self) -> Ordering {
        self.limbs.len().cmp(&o.limbs.len()).then_with(|| self.limbs.iter().rev().cmp(o.limbs.iter().rev()))
    }
}

impl PartialOrd for BigUint {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> { Some(self.cmp(o)) }
}

impl fmt::Display for BigUint {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self.limbs.split_last() {
            None => write!(f, "0"),
            Some((top, rest)) => {
                write!(f, "{top}")?;
                for limb in rest.iter().rev() {
                    write!(f, "{limb:09}")?;
                }
                Ok(())
            }
        }
    }
}

impl FromStr for BigUint {
    type Err = ();
    fn from_str(s: &str) -> Result<Self, ()> {
        if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
            return Err(());
        }
        let bytes = s.as_bytes();
        let mut limbs = Vec::new();
        let mut end = bytes.len();
        while end > 0 {
            let start = end.saturating_sub(9);
            let chunk = std::str::from_utf8(&bytes[start..end]).unwrap();
            limbs.push(chunk.parse::<u64>().unwrap());
            end = start;
        }
        Ok(BigUint { limbs }.trim())
    }
}

fn eval(line: &str) -> Result<BigUint, &'static str> {
    let mut st: Vec<BigUint> = Vec::new();
    for tok in line.split_whitespace() {
        match tok {
            "+" | "-" | "*" | "max" => {
                let b = st.pop().ok_or("stack")?;
                let a = st.pop().ok_or("stack")?;
                st.push(match tok {
                    "+" => &a + &b,
                    "*" => &a * &b,
                    "max" => a.max(b),
                    _ => a.checked_sub(&b).ok_or("negative")?,
                });
            }
            "!" => {
                let a = st.pop().ok_or("stack")?;
                let mut acc = BigUint::from_u64(1);
                let mut i = BigUint::from_u64(1);
                let one = BigUint::from_u64(1);
                while i <= a {
                    acc = &acc * &i;
                    i = &i + &one;
                }
                st.push(acc);
            }
            _ => st.push(tok.parse().map_err(|_| "token")?),
        }
    }
    if st.len() == 1 { Ok(st.pop().unwrap()) } else { Err("stack") }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        if line.trim().is_empty() {
            continue;
        }
        match eval(line) {
            Ok(v) => println!("{v}"),
            Err(e) => println!("error: {e}"),
        }
    }
}
```

```hint
Store base-10^9 "limbs" in a `Vec<u64>`, least significant first, with no leading zero limbs (zero is the
empty vector). Products of two limbs plus a carry fit in a `u64`.
```

```hint
Compare first by number of limbs, then limb by limb from the most significant:
`self.limbs.len().cmp(&o.limbs.len()).then_with(|| self.limbs.iter().rev().cmp(o.limbs.iter().rev()))`.
That only works because there are no leading zero limbs.
```

```hint
`Display`: print the top limb plainly and every other limb with `{:09}` padding.
```

```stdin
2 3 +
123456789012345678901234567890 987654321098765432109876543210 *
30 !
1000000000 1 -
5 7 -
1 +
007 0 *
999999999999999999 1 +
12 34 max 5 max
1 2 3
1 x +
0 !
```

```expected
5
121932631137021795226185032733622923332237463801111263526900
265252859812191058636308480000000
999999999
error: negative
error: stack
0
1000000000000000000
34
error: stack
error: token
1
```

```stdin
1000000000000000000000000000 1 -
50 ! 49 ! -
25 ! 25 ! -
999999999000000001 999999999000000000 max 1 +
4294967296 4294967296 * 18446744073709551616 -
+
3 4 5 * * 60 - 
```

```expected hidden
999999999999999999999999999
29805811337679110482740356002743473467490088737581301760000000000
0
999999999000000002
0
error: stack
0
```

```stdin
0000 0 +
1 0 -
0 1 -
100 ! 98 ! -
2 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2 *
```

```expected hidden
0
1
error: negative
93316788553495269433953612670523643248242158570617542516929469656440305286159892385142580999997310557133874314976635149790755798269296640000000000000000000000
68719476736
```

```checks
must impl\s+Ord\s+for\s+BigUint :: Implement Ord for BigUint by hand.
mustnot derive\([^)]*\bOrd\b :: Don't derive Ord: it would compare the limb vectors lexicographically, least significant first.
must impl\s+(std::ops::)?Mul\s+for\s+&\s*BigUint :: Implement Mul for &BigUint.
```
:::
