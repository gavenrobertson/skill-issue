---
title: Closures and Custom Iterators
summary: Closures versus lambdas, inferred captures versus capture lists, move closures, the Fn, FnMut and FnOnce traits, dangling captures as compile errors, storing and returning closures, implementing Iterator and IntoIterator for your own types versus writing a C++ iterator class, and why iterator code is as fast as hand-written loops.
---

A Rust closure, like a C++ lambda, is an anonymous struct holding the captured variables plus a call
operator. The syntax is lighter (`|x| x + 1` versus `[](int x) { return x + 1; }`) and parameter and
return types are usually inferred. The two real differences are **how captures are chosen** and **how
the compiler tracks what a closure does with them**.

## Captures: inferred, then checked

A C++ lambda lists its captures (`[x, &y]`, `[=]`, `[&]`, `[s = std::move(s)]`), and the default capture
modes are a classic source of bugs. A Rust closure has no capture list. Each variable is captured in the
least powerful way its body needs: by shared reference if it only reads, by mutable reference if it
modifies, by value if it moves the variable out. Writing `move` before the closure forces by-value capture
for everything.

:::compare Capturing by reference and by value
```cpp run
#include <iostream>
#include <string>
#include <utility>

int main() {
    int count = 0;
    std::string greeting = "hi";
    auto bump = [&count](int by) { count += by; };          // by reference
    auto show = [greeting](int n) { return greeting + std::to_string(n); }; // by copy
    auto take = [g = std::move(greeting)]() { return g + "!"; };            // by move
    bump(2);
    bump(3);
    std::cout << count << ' ' << show(1) << ' ' << take() << '\n';
}
```

```output
5 hi1 hi!
```

```rust run
fn main() {
    let mut count = 0;
    let greeting = String::from("hi");
    let mut bump = |by: i32| count += by;              // captures &mut count
    bump(2);
    bump(3);
    let show = |n: i32| format!("{greeting}{n}");      // captures &greeting
    let s = show(1);
    let take = move || greeting + "!";                 // moves greeting in
    println!("{count} {s} {}", take());
    // println!("{greeting}"); // error[E0382]: borrow of moved value: `greeting`
}
```

```output
5 hi1 hi!
```
:::

Because the closure *borrows* `count`, the usual borrow rules apply to it: while `bump` is alive and will be
used again, you can't read `count` elsewhere. That's why `bump` is called before `count` is printed. The
borrow checker treats a capturing closure like any other value holding references.

## Dangling captures

Returning a lambda that captures a local by reference is undefined behavior in C++, and compilers rarely
warn. In Rust the same mistake doesn't compile, and the error message suggests the fix:

:::compare A callback that outlives its captures
```cpp
#include <functional>
#include <iostream>

std::function<int()> make_counter() {
    int n = 0;
    return [&n]() { return ++n; }; // n dies when make_counter returns
}

int main() {
    auto c = make_counter();
    std::cout << c() << '\n';        // undefined behavior: n is gone
}
```

```rust compile-error
fn make_counter() -> impl FnMut() -> i32 {
    let mut n = 0;
    || {
        n += 1; // error[E0373]: closure may outlive the current function,
        n       //   but it borrows `n`, which is owned by the current function
    }           // help: use the `move` keyword
}

fn main() {
    let mut c = make_counter();
    println!("{}", c());
}
```
:::

With `move || { n += 1; n }` the closure owns its own `n`, and each call updates it, like a C++ lambda that
captures by value and is declared `mutable`.

## Fn, FnMut and FnOnce

Every closure implements one or more of three traits, according to what its body does with its captures:

| Trait | The body... | Can be called | C++ analogue |
| --- | --- | --- | --- |
| `Fn` | only reads captures | any number of times, even concurrently | a `const` `operator()` |
| `FnMut` | modifies captures | many times, but needs `&mut` access | a `mutable` lambda |
| `FnOnce` | moves a capture out | exactly once | an rvalue-qualified call, `std::move_only_function` |

Every `Fn` is also `FnMut`, and every `FnMut` is also `FnOnce`. A function that takes a closure states which
one it needs, the same way it states any other bound, and that lets the compiler catch a mistake C++ can't:

:::compare Calling a consuming callback twice
```cpp run
#include <iostream>
#include <string>
#include <utility>

template <typename F>
void twice(F f) {
    f();
    f();
}

int main() {
    std::string msg = "hello";
    twice([m = std::move(msg)]() mutable {
        std::string taken = std::move(m); // moves out of the capture
        std::cout << '[' << taken << "]\n";
    });
}
```

```output
[hello]
[]
```

```rust compile-error
fn twice<F: FnMut()>(mut f: F) {
    f();
    f();
}

fn main() {
    let msg = String::from("hello");
    twice(move || {
        let taken = msg; // moves out of the capture: this closure is only FnOnce
        println!("[{taken}]");
    });
    // error[E0507]: cannot move out of `msg`, a captured variable in an `FnMut` closure
}
```
:::

The C++ version compiles and the second call prints an empty (moved-from) string. In Rust, `twice` asked
for `FnMut`, so the closure is checked as one that may be called again, and moving `msg` out of its captures
is rejected. With a bound of `F: FnOnce()` the closure would be accepted, and then it's `twice` that fails to
compile, at its second `f()` (error E0382, use of moved value `f`). Either way, "called twice" and "consumes its
capture" can't meet.

When writing a function that accepts a closure, ask for the *weakest* trait you can: `FnOnce` if you call it
once (like `Option::map` or `thread::spawn`), `FnMut` if you call it repeatedly in sequence (like
`Iterator::for_each`), `Fn` only when you need shared, possibly concurrent calls.

## Storing and returning closures

Each closure has its own unnamed type, just as each lambda does. To store one, be generic over it (static
dispatch, like a template member) or box it (`Box<dyn Fn>`, like `std::function`):

```rust run
struct Button<F: Fn(u32) -> String> {
    label: String,
    on_click: F, // one concrete closure type, no allocation
}

struct Menu {
    actions: Vec<(String, Box<dyn Fn(u32) -> String>)>, // different closures, boxed
}

fn adder(k: i32) -> impl Fn(i32) -> i32 {
    move |x| x + k // returning a closure: impl Fn, no box needed
}

fn main() {
    let prefix = String::from("clicked");
    let b = Button { label: "ok".into(), on_click: move |n| format!("{prefix} x{n}") };
    println!("{}: {}", b.label, (b.on_click)(2));

    let menu = Menu {
        actions: vec![
            ("double".into(), Box::new(|n| (n * 2).to_string())),
            ("hex".into(), Box::new(|n| format!("{n:#x}"))),
        ],
    };
    for (name, act) in &menu.actions {
        print!("{name}={} ", act(255));
    }
    println!();
    let add5 = adder(5);
    println!("{}", [1, 2, 3].map(&add5).iter().sum::<i32>());
}
```

```output
ok: clicked x2
double=510 hex=0xff 
21
```

Note `(b.on_click)(2)`: the parentheses tell Rust to call the *field*, not look for a method called
`on_click`. Plain functions also implement the `Fn` traits, so `map(str::trim)` or `map(i32::abs)` work
wherever a closure would.

## Writing your own iterator

To make a type iterable in C++ you write an iterator class: `operator*`, `operator++`, `operator==`, often
`value_type`, `difference_type` and a post-increment, plus `begin()` and `end()` (or a sentinel). In Rust
you implement `next`, and every adapter and consumer comes for free:

:::compare A Fibonacci sequence
```cpp run
#include <cstdint>
#include <iostream>

class Fib {
    std::uint64_t a = 0, b = 1, limit;
public:
    explicit Fib(std::uint64_t limit) : limit(limit) {}
    struct sentinel {};
    struct iterator {
        std::uint64_t a, b, limit;
        std::uint64_t operator*() const { return a; }
        iterator& operator++() { std::uint64_t t = a + b; a = b; b = t; return *this; }
        bool operator==(sentinel) const { return a > limit; }
    };
    iterator begin() const { return {a, b, limit}; }
    sentinel end() const { return {}; }
};

int main() {
    std::uint64_t sum = 0;
    int count = 0;
    for (auto x : Fib(100)) {
        if (x % 2 == 0) sum += x;
        ++count;
    }
    std::cout << count << " terms, even sum " << sum << '\n';
}
```

```output
12 terms, even sum 44
```

```rust run
struct Fib {
    a: u64,
    b: u64,
}

impl Iterator for Fib {
    type Item = u64;
    fn next(&mut self) -> Option<u64> {
        let out = self.a;
        (self.a, self.b) = (self.b, self.a + self.b);
        Some(out) // an infinite iterator: it never returns None
    }
}

fn main() {
    let fib = || Fib { a: 0, b: 1 };
    let count = fib().take_while(|&x| x <= 100).count();
    let even_sum: u64 = fib().take_while(|&x| x <= 100).filter(|x| x % 2 == 0).sum();
    println!("{count} terms, even sum {even_sum}");
    println!("{:?}", fib().skip(10).step_by(5).take(3).collect::<Vec<_>>());
}
```

```output
12 terms, even sum 44
[55, 610, 6765]
```
:::

The C++ iterator works in a range-for, but to use it with `std::views::filter` it would also need to model
`std::input_iterator` (a `value_type`, a `difference_type`, post-increment...). The Rust iterator is infinite
and that's fine: laziness means only the requested terms are computed.

For quick one-off iterators you don't even need a struct: `std::iter::from_fn(move || ...)` turns a
closure into an iterator, and `std::iter::successors(Some(first), |x| next_of(x))` generates a sequence from
a step function.

```rust run
fn main() {
    let collatz: Vec<u64> = std::iter::successors(Some(6u64), |&n| match n {
        1 => None,
        n if n % 2 == 0 => Some(n / 2),
        n => Some(3 * n + 1),
    })
    .collect();
    println!("{collatz:?}");

    let mut state = 1u32;
    let powers: Vec<u32> = std::iter::from_fn(move || {
        state *= 3;
        (state < 500).then_some(state)
    })
    .collect();
    println!("{powers:?}");
}
```

```output
[6, 3, 10, 5, 16, 8, 4, 2, 1]
[3, 9, 27, 81, 243]
```

### IntoIterator: making `for x in &my_collection` work

`for x in expr` calls `IntoIterator::into_iter(expr)`. Implement it for `&MyType` (usually by delegating to
an inner collection's iterator) and your type works in `for` loops, like providing `begin()`/`end()`:

```rust run
struct Playlist {
    songs: Vec<String>,
}

impl<'a> IntoIterator for &'a Playlist {
    type Item = &'a String;
    type IntoIter = std::slice::Iter<'a, String>;
    fn into_iter(self) -> Self::IntoIter {
        self.songs.iter()
    }
}

fn main() {
    let p = Playlist { songs: vec!["intro".into(), "theme".into()] };
    for s in &p {
        print!("{s} ");
    }
    println!("{}", (&p).into_iter().map(|s| s.len()).sum::<usize>());
}
```

```output
intro theme 10
```

## What iterators cost

Nothing, usually. An adapter chain like `v.iter().filter(..).map(..).sum()` is a nest of small structs whose
`next` methods the optimizer inlines into a single loop, the same "fusion" C++ ranges get, with no
allocation in between. Two Rust-specific points:

- **Bounds checks.** `for i in 0..v.len() { total += v[i]; }` contains a check per `v[i]`; the optimizer
  removes it when it can prove `i < v.len()`, which it can here but not always (for example `v[i + 1]` or
  indices read from another array). Iterators (`for x in &v`, `zip`, `windows`) have no index and so nothing
  to check. Prefer them in hot loops, or slice once up front (`let v = &v[..n];`) so the compiler knows the
  length.
- **`chunks_exact`** (and iterating over fixed-size arrays) tells the compiler every chunk has the same
  length, which helps it vectorize. Plain `chunks` has a shorter last chunk.

Closures passed to generic functions (`impl Fn`) are monomorphized and inlined like C++ lambdas passed to
templates. Only `Box<dyn Fn>` / `&dyn Fn` (like `std::function`) costs an indirect call.

:::quiz
Which traits does this closure implement? `let mut v = Vec::new(); let mut push = |x| v.push(x);`

- [ ] `Fn`, `FnMut` and `FnOnce`
- [x] `FnMut` and `FnOnce`
- [ ] only `FnOnce`
- [ ] only `FnMut`

It modifies a captured variable (through `&mut v`), so it isn't `Fn`. It doesn't move anything out, so it can
be called repeatedly: `FnMut`. Every `FnMut` is also `FnOnce`.
:::

:::quiz
Why does `fn make() -> impl Fn() -> usize { let s = String::from("abc"); || s.len() }` fail to compile, and
what fixes it?

- [ ] `impl Fn` can't be returned; use `Box<dyn Fn>`
- [x] The closure borrows `s`, which dies at the end of `make`; write `move || s.len()`
- [ ] `String::len` isn't a `Fn`; use `s.chars().count()`
- [ ] The closure must be declared `mut`

Without `move`, the closure captures `&s`, which would dangle (error E0373). With `move` it owns the string,
and since its body only reads it, it is still `Fn`.
:::

:::exercise A counter factory {easy}
Write `fn make_counter(start: i64, step: i64) -> impl FnMut() -> i64` whose closure returns `start`, then
`start + step`, then `start + 2*step`, and so on.

**Input:** lines `START STEP N`.
**Output:** per line, the first `N` values from a fresh counter, separated by spaces (an empty line if
`N` is 0).

```rust starter
use std::io::{self, Read};

// TODO: fn make_counter(start: i64, step: i64) -> impl FnMut() -> i64

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let n: Vec<i64> = line.split_whitespace().map(|w| w.parse().unwrap()).collect();
        println!("{}", n[0]);
    }
}
```

```rust solution
use std::io::{self, Read};

fn make_counter(start: i64, step: i64) -> impl FnMut() -> i64 {
    let mut next = start;
    move || {
        let out = next;
        next += step;
        out
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let n: Vec<i64> = line.split_whitespace().map(|w| w.parse().unwrap()).collect();
        let mut counter = make_counter(n[0], n[1]);
        let values: Vec<String> = (0..n[2]).map(|_| counter().to_string()).collect();
        println!("{}", values.join(" "));
    }
}
```

```hint
The closure needs its own copy of the state: declare `let mut next = start;` and return
`move || { let out = next; next += step; out }`. Without `move` it would borrow a local that dies.
```

```hint
The caller must store the closure in a `let mut` binding, because calling an `FnMut` needs `&mut` access.
```

```stdin
1 1 5
10 -3 4
```

```expected
1 2 3 4 5
10 7 4 1
```

```stdin
7 0 3
0 5 0
-2 2 2
```

```expected hidden
7 7 7

-2 0
```

```checks
must impl\s+FnMut\s*\(\s*\)\s*->\s*i64 :: Return impl FnMut() -> i64.
must \bmove\b :: The closure must own its state: use a move closure.
```
:::

:::exercise Port the Collatz iterator {medium}
Port this C++ iterator class to a Rust struct that implements `Iterator`, then use adapters instead of hand
loops to print the statistics.

```cpp
class Collatz {        // yields n, then the next term, ..., ending with 1
    std::uint64_t n;
public:
    explicit Collatz(std::uint64_t start) : n(start) {}
    struct iterator {
        std::uint64_t n;
        bool done = false;
        std::uint64_t operator*() const { return n; }
        iterator& operator++() {
            if (n == 1) done = true;
            else n = (n % 2 == 0) ? n / 2 : 3 * n + 1;
            return *this;
        }
        bool operator==(std::default_sentinel_t) const { return done; }
    };
    iterator begin() const { return {n}; }
    std::default_sentinel_t end() const { return {}; }
};
```

**Input:** one positive integer per line.
**Output:** per number `N`: `N: steps=S max=M first=A B C D E`, where `S` is the number of terms after the
first one (so `steps=0` for 1), `M` the largest term, and `first` lists the first five terms (fewer if the
sequence is shorter).

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let n: u64 = line.trim().parse().unwrap();
        println!("{n}: steps=0 max={n} first={n}");
    }
}
```

```rust solution
use std::io::{self, Read};

struct Collatz {
    next: Option<u64>,
}

impl Collatz {
    fn new(start: u64) -> Self { Collatz { next: Some(start) } }
}

impl Iterator for Collatz {
    type Item = u64;
    fn next(&mut self) -> Option<u64> {
        let n = self.next?;
        self.next = match n {
            1 => None,
            n if n % 2 == 0 => Some(n / 2),
            n => Some(3 * n + 1),
        };
        Some(n)
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let n: u64 = line.trim().parse().unwrap();
        let steps = Collatz::new(n).count() - 1;
        let max = Collatz::new(n).max().unwrap();
        let first: Vec<String> = Collatz::new(n).take(5).map(|x| x.to_string()).collect();
        println!("{n}: steps={steps} max={max} first={}", first.join(" "));
    }
}
```

```hint
Store the *next* value to yield as an `Option<u64>`; `None` means the sequence is over. In `next`,
`let n = self.next?;` returns `None` once finished.
```

```hint
Make a fresh iterator for each statistic: `Collatz::new(n).count()`, `.max()`, `.take(5)`. Iterators are
cheap to create, and each one is consumed by its consumer.
```

```stdin
6
1
```

```expected
6: steps=8 max=16 first=6 3 10 5 16
1: steps=0 max=1 first=1
```

```stdin
27
2
```

```expected hidden
27: steps=111 max=9232 first=27 82 41 124 62
2: steps=1 max=2 first=2 1
```

```checks
must impl\s+Iterator\s+for\s+Collatz :: Implement the Iterator trait for Collatz.
must \.take\(\s*5\s*\) :: Get the first five terms with take(5).
```
:::

:::exercise Rule engine with boxed closures {hard}
Compile classification rules into closures, then classify records.

**Input:** first the rules, one per line, then a line `---`, then the records.

- A rule is `LABEL: COND and COND and ...` (one or more conditions). A condition is `FIELD OP VALUE` with
  `OP` one of `<`, `<=`, `>`, `>=`, `==`, `!=` and an integer `VALUE`.
- A record is `NAME FIELD=VALUE FIELD=VALUE ...` with integer values.

A rule matches a record if all its conditions hold. A condition on a field the record doesn't have is false.
Compile each rule **once** into a `Box<dyn Fn(&Record) -> bool>` that captures its parsed conditions.

**Output:** per record, `NAME: LABEL` with the label of the **first** matching rule, or `NAME: unmatched`.
Then, per rule in rule order, `LABEL: COUNT` (number of records it classified; a record counts only for the
first rule that matched it), then `unmatched: COUNT`.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let (rules, records) = input.split_once("---").unwrap();
    let _ = rules;
    for line in records.lines() {
        let _ = line;
    }
}
```

```rust solution
use std::collections::HashMap;
use std::io::{self, Read};

type Record = HashMap<String, i64>;
type Predicate = Box<dyn Fn(&Record) -> bool>;

fn condition(field: &str, op: &str, value: i64) -> Predicate {
    let field = field.to_string();
    let test: fn(i64, i64) -> bool = match op {
        "<" => |a, b| a < b,
        "<=" => |a, b| a <= b,
        ">" => |a, b| a > b,
        ">=" => |a, b| a >= b,
        "==" => |a, b| a == b,
        _ => |a, b| a != b,
    };
    Box::new(move |r: &Record| r.get(&field).is_some_and(|&x| test(x, value)))
}

fn compile(conds: &str) -> Predicate {
    let parts: Vec<Predicate> = conds
        .split(" and ")
        .map(|c| {
            let w: Vec<&str> = c.split_whitespace().collect();
            condition(w[0], w[1], w[2].parse().unwrap())
        })
        .collect();
    Box::new(move |r: &Record| parts.iter().all(|p| p(r)))
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let (rule_text, record_text) = input.split_once("---").unwrap();
    let rules: Vec<(String, Predicate)> = rule_text
        .lines()
        .filter_map(|l| l.split_once(": "))
        .map(|(label, conds)| (label.trim().to_string(), compile(conds)))
        .collect();
    let mut counts = vec![0; rules.len()];
    let mut unmatched = 0;
    for line in record_text.lines() {
        let mut words = line.split_whitespace();
        let Some(name) = words.next() else { continue };
        let record: Record = words
            .filter_map(|kv| kv.split_once('='))
            .map(|(k, v)| (k.to_string(), v.parse().unwrap()))
            .collect();
        match rules.iter().position(|(_, pred)| pred(&record)) {
            Some(i) => {
                counts[i] += 1;
                println!("{name}: {}", rules[i].0);
            }
            None => {
                unmatched += 1;
                println!("{name}: unmatched");
            }
        }
    }
    for ((label, _), n) in rules.iter().zip(&counts) {
        println!("{label}: {n}");
    }
    println!("unmatched: {unmatched}");
}
```

```hint
Build small closures and combine them: one `Box<dyn Fn(&Record) -> bool>` per condition (capturing the field
name and value with `move`), then one per rule that owns the `Vec` of conditions and checks
`parts.iter().all(|p| p(r))`.
```

```hint
Capture-less closures coerce to plain function pointers, so the operator can be chosen once:
`let test: fn(i64, i64) -> bool = match op { "<" => |a, b| a < b, ... };`.
```

```hint
A record can be a `HashMap<String, i64>`: `r.get(&field).is_some_and(|&x| test(x, value))` is false for a
missing field, as required.
```

```stdin
senior: age >= 65
vip: score > 90 and age < 65
teen: age >= 13 and age <= 19
---
ann age=70 score=95
bob age=30 score=91
cy age=15 score=10
dee score=99
eve age=40
```

```expected
ann: senior
bob: vip
cy: teen
dee: unmatched
eve: unmatched
senior: 1
vip: 1
teen: 1
unmatched: 2
```

```stdin
odd: x != 0 and x != 2
zero: x == 0
---
a x=0
b x=2
c x=3
d y=0
```

```expected hidden
a: zero
b: unmatched
c: odd
d: unmatched
odd: 1
zero: 1
unmatched: 2
```

```stdin
all: a > -100
neg: a < 0
---
p a=-5
q a=100
r a=-100
```

```expected hidden
p: all
q: all
r: neg
all: 2
neg: 1
unmatched: 0
```

```checks
must Box\s*<\s*dyn\s+Fn\s*\( :: Compile the rules into boxed closures.
must \bmove\b :: The closures must own what they capture.
```
:::
