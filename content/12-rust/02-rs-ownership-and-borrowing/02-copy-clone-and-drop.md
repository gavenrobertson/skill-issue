---
title: Copy, Clone and Drop
summary: Which types copy instead of move, deriving Copy and Clone versus implicit copy constructors, Drop versus destructors, drop order for locals, fields, vectors and temporaries (and where it differs from C++), dropping early with std::mem::drop, and the let _ guard trap.
---

The last lesson said assignment moves. That's true for types that own resources, like `String` and `Vec`. For
simple values, moving and copying are the same bytes, so Rust lets them **copy**.

## Copy types

```rust run
fn main() {
    let x = 5;
    let y = x;               // i32 is Copy: x is still usable
    let p = (1.5, 'z', true);
    let q = p;               // a tuple of Copy types is Copy
    let arr = [1u8; 4];
    let arr2 = arr;          // an array of Copy types is Copy
    println!("{x} {y} {:?} {:?} {:?} {:?}", p, q, arr, arr2);
}
```

```output
5 5 (1.5, 'z', true) (1.5, 'z', true) [1, 1, 1, 1] [1, 1, 1, 1]
```

A type is `Copy` if duplicating its bytes produces a valid independent value: all integers and floats, `bool`,
`char`, shared references `&T`, and tuples and arrays made of `Copy` types. `String`, `Vec` and anything with a
destructor are not: copying the bytes of a `String` would give two owners of one buffer, which is a double
free waiting to happen. That's the bug C++'s rule of three exists to prevent.

`Copy` is roughly C++'s "trivially copyable": a copy is always a memcpy, and you can't customize it.

## Your own types: move unless you derive Copy

:::compare A small struct
```cpp run
#include <iostream>

struct Point {
    int x, y;
};

void show(Point p) { std::cout << p.x << ',' << p.y << '\n'; }

int main() {
    Point a{1, 2};
    show(a);   // implicit copy
    show(a);   // fine
}
```

```output
1,2
1,2
```

```rust compile-error
struct Point {
    x: i32,
    y: i32,
}

fn show(p: Point) {
    println!("{},{}", p.x, p.y);
}

fn main() {
    let a = Point { x: 1, y: 2 };
    show(a);
    show(a); // error[E0382]: use of moved value: `a`
}
```
:::

A struct is **not** `Copy` by default, even if all its fields are. You opt in, and the compiler checks that
every field is `Copy`:

```rust run
#[derive(Clone, Copy)]
struct Point {
    x: i32,
    y: i32,
}

fn show(p: Point) {
    println!("{},{}", p.x, p.y);
}

fn main() {
    let a = Point { x: 1, y: 2 };
    show(a);
    show(a); // fine now: a is copied
}
```

```output
1,2
1,2
```

`#[derive(...)]` asks the compiler to generate trait implementations. `Copy` requires `Clone`, so you always
derive both. Why opt-in? Because making a type `Copy` is a promise to its users: if you later add a `String`
field, the type can no longer be `Copy`, and that breaks every caller that relied on it.

## Clone: the explicit deep copy

`.clone()` is Rust's copy constructor, with one difference that matters: **it's never called implicitly**.

:::compare Counting copies
```cpp run
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Tracked {
    std::string name;
    static inline int copies = 0;
    Tracked(std::string n) : name(std::move(n)) {}
    Tracked(const Tracked& o) : name(o.name) { ++copies; }
};

std::size_t len(Tracked t) { return t.name.size(); }

int main() {
    std::vector<Tracked> v{Tracked{"a"}, Tracked{"bb"}}; // initializer_list copies
    std::size_t total = 0;
    for (auto t : v) total += len(t);                     // two copies per element
    std::cout << total << " chars, " << Tracked::copies << " copies\n";
}
```

```output
3 chars, 6 copies
```

```rust run
#[derive(Clone)]
struct Tracked {
    name: String,
}

fn len(t: &Tracked) -> usize {
    t.name.len()
}

fn main() {
    let v = vec![Tracked { name: "a".to_string() }, Tracked { name: "bb".to_string() }];
    let mut total = 0;
    for t in &v {
        total += len(t);
    }
    let copy = v[0].clone(); // the only copy, and you can see it
    println!("{total} chars, {} copied", copy.name);
}
```

```output
3 chars, a copied
```
:::

The C++ program makes six copies without a single visible copy in the source: two from the
`std::initializer_list` (whose elements can't be moved from), and two per element from `for (auto t : v)` and
passing `t` by value. Each one allocates. In Rust, `.clone()` appears in the source exactly where a copy
happens, so "where are we copying?" is a text search. (The `&` in `&Tracked` and `&v` is a **borrow**: next
lesson.)

`#[derive(Clone)]` generates a `clone` that clones each field, like the implicitly generated copy constructor.
You can also write it by hand, which you'll see in the trait lessons later in the track.

## Drop: destructors

The equivalent of a destructor is implementing the `Drop` trait:

:::compare Destructors and scope
```cpp run
#include <iostream>
#include <string>

struct Noisy {
    std::string name;
    ~Noisy() { std::cout << "drop " << name << '\n'; }
};

int main() {
    Noisy a{"a"};
    {
        Noisy b{"b"};
        std::cout << "inner scope ends\n";
    }
    Noisy c{"c"};
    std::cout << "main ends\n";
}
```

```output
inner scope ends
drop b
main ends
drop c
drop a
```

```rust run
struct Noisy {
    name: String,
}

impl Drop for Noisy {
    fn drop(&mut self) {
        println!("drop {}", self.name);
    }
}

fn main() {
    let _a = Noisy { name: "a".to_string() };
    {
        let _b = Noisy { name: "b".to_string() };
        println!("inner scope ends");
    }
    let _c = Noisy { name: "c".to_string() };
    println!("main ends");
}
```

```output
inner scope ends
drop b
main ends
drop c
drop a
```
:::

Locals are dropped in **reverse order of declaration**, exactly as in C++, so later objects (which may refer to
earlier ones) go first. After your `drop` runs, the fields are dropped automatically, like member destructors
after the destructor body.

## Where drop order differs: fields

:::compare Member and field order
```cpp run
#include <iostream>
#include <string>

struct Noisy {
    std::string name;
    ~Noisy() { std::cout << "drop " << name << '\n'; }
};

struct Pair {
    Noisy first{"first"};
    Noisy second{"second"};
};

int main() {
    Pair p;
}
```

```output
drop second
drop first
```

```rust run
struct Noisy {
    name: String,
}

impl Drop for Noisy {
    fn drop(&mut self) {
        println!("drop {}", self.name);
    }
}

struct Pair {
    _first: Noisy,
    _second: Noisy,
}

fn main() {
    let _p = Pair {
        _first: Noisy { name: "first".to_string() },
        _second: Noisy { name: "second".to_string() },
    };
}
```

```output
drop first
drop second
```
:::

C++ destroys members in **reverse** declaration order (the mirror of construction order). Rust drops struct
fields, tuple elements and vector elements in **declaration / index order**, front to back. Most code doesn't
care, but if one field must outlive another (a connection and a statement that uses it), the order of the
fields is the order of destruction, and a port from C++ has to account for it.

The full rules: locals in reverse order; struct fields and tuple elements in order; `Vec` and array elements
from first to last; temporaries at the end of the statement that created them.

## Dropping early

C++ has no way to end an object's lifetime early other than closing a scope (or calling `.reset()` on a smart
pointer or `std::optional`). Rust has `std::mem::drop`, which is simply a function that takes ownership and
does nothing, so its argument is dropped when it returns:

```rust run
struct Noisy {
    name: String,
}

impl Drop for Noisy {
    fn drop(&mut self) {
        println!("drop {}", self.name);
    }
}

fn main() {
    let a = Noisy { name: "a".to_string() };
    let b = Noisy { name: "b".to_string() };
    drop(a); // in the prelude: no std::mem:: needed
    println!("after drop(a)");
    let _keep = b;
    println!("end of main");
}
```

```output
drop a
after drop(a)
end of main
drop b
```

You can't call `a.drop()` directly (error E0040: explicit use of destructor method), because then the
automatic drop at the end of the scope would run it a second time. `drop(a)` moves `a`, so the compiler knows
it's gone. Also note that `let _keep = b;` moved `b`: it's dropped at the end of `main` as `_keep`.

## The let _ trap

:::compare A guard that lives for zero statements
```cpp run
#include <iostream>

struct Guard {
    Guard() { std::cout << "lock\n"; }
    ~Guard() { std::cout << "unlock\n"; }
};

int main() {
    Guard{};               // temporary: destroyed at the semicolon
    std::cout << "critical section\n";
}
```

```output
lock
unlock
critical section
```

```rust run
struct Guard;

impl Guard {
    fn new() -> Guard {
        println!("lock");
        Guard
    }
}

impl Drop for Guard {
    fn drop(&mut self) {
        println!("unlock");
    }
}

fn main() {
    let _ = Guard::new();       // `_` doesn't bind: dropped immediately
    println!("critical section");
    let _guard = Guard::new();  // a real binding: lives to the end of the scope
    println!("protected section");
}
```

```output
lock
unlock
critical section
lock
protected section
unlock
```
:::

The C++ version is the famous `std::lock_guard<std::mutex>(m);` bug: an unnamed temporary unlocks
immediately. Rust's version of the trap is `let _ = ...;`: the `_` pattern doesn't bind anything, so the value
is a temporary and drops at the end of the statement. `let _guard = ...;` (a real name that starts with `_`)
keeps it alive and silences the unused-variable warning. Remember the difference; it matters for mutex guards
later in the track.

> **Note:** Shadowing doesn't drop. `let x = Noisy {..}; let x = Noisy {..};` keeps the first value alive (just
> unnamed) until the end of the scope.

## Destructors aren't guaranteed

In C++, a destructor runs unless the program terminates abnormally. Rust is the same in practice: drops run at
the end of scope and during **panic unwinding**. But Rust's safety guarantees don't depend on destructors
running: `std::mem::forget(x)` is a safe function that skips the drop (leaking is not undefined behavior), and
reference-counted cycles can leak. Code must never rely on a `Drop` running for memory safety.

:::quiz
What does this print?

```rust
struct N(i32);
impl Drop for N {
    fn drop(&mut self) {
        print!("{} ", self.0);
    }
}

fn main() {
    let _a = N(1);
    let v = vec![N(2), N(3)];
    let _b = N(4);
    drop(v);
    print!("| ");
}
```

- [ ] `3 2 | 4 1`
- [x] `2 3 | 4 1`
- [ ] `2 3 | 1 4`
- [ ] `| 4 3 2 1`

`drop(v)` drops the vector right away, and a `Vec` drops its elements first to last: `2 3`. At the end of
`main`, the remaining locals drop in reverse declaration order: `_b` (4), then `_a` (1). (`N(1)` is a tuple
struct, covered in Module 3.)
:::

:::quiz
`#[derive(Clone, Copy)] struct Meters { value: f64 }` compiles. Which change makes it fail to compile?

- [ ] Adding a field `id: u32`
- [x] Adding a field `label: String`
- [ ] Adding a field `pair: (i8, char)`
- [ ] Removing the `value` field

`Copy` requires every field to be `Copy`. `String` owns heap memory, so it isn't, and the derive fails with
E0204: the trait `Copy` cannot be implemented for this type.
:::

:::exercise Clone where you mean it {easy}
The program should print each input line and its uppercase version, but it moves `original` into `upper` and
then uses it. Fix it with one explicit `.clone()`.

**Output:** for each line, `ORIGINAL -> UPPER`.

```rust starter broken
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let original = line.to_string();
        let mut upper = original;
        upper.make_ascii_uppercase();
        println!("{original} -> {upper}");
    }
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let original = line.to_string();
        let mut upper = original.clone();
        upper.make_ascii_uppercase();
        println!("{original} -> {upper}");
    }
}
```

```hint
`let mut upper = original.clone();` makes an independent `String` with its own buffer.
```

```stdin
hello
Rust 2024
```

```expected
hello -> HELLO
Rust 2024 -> RUST 2024
```

```stdin
already LOUD!
```

```expected hidden
already LOUD! -> ALREADY LOUD!
```

```checks
must \.clone\(\) :: Make the copy explicit with .clone().
```
:::

:::exercise Drop order tracer {medium}
Implement `Drop` for `Guard` so that dropping it prints `drop NAME`. The given `main` creates guards from the
input and drops some early. Your job is the `Drop` impl and the `new` constructor that prints `create NAME`;
then make sure you can predict the output before running it.

**Input:** whitespace-separated tokens. A name creates a guard and pushes it onto a vector; `-` pops the last
guard and drops it; `!` drops the whole vector at once (with `drop(stack)`) and starts a new, empty one.

At the end, `main` prints `end` and returns, so whatever is still in the vector is dropped after that.

```rust starter
use std::io::Read;

struct Guard {
    name: String,
}

impl Guard {
    fn new(name: &str) -> Guard {
        Guard { name: name.to_string() }
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut stack: Vec<Guard> = Vec::new();
    for tok in input.split_whitespace() {
        if tok == "-" {
            stack.pop();
        } else if tok == "!" {
            drop(stack);
            stack = Vec::new();
        } else {
            stack.push(Guard::new(tok));
        }
    }
    println!("end ({} left, last {})", stack.len(), stack.last().map_or("none", |g| g.name.as_str()));
}
```

```rust solution
use std::io::Read;

struct Guard {
    name: String,
}

impl Guard {
    fn new(name: &str) -> Guard {
        println!("create {name}");
        Guard { name: name.to_string() }
    }
}

impl Drop for Guard {
    fn drop(&mut self) {
        println!("drop {}", self.name);
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut stack: Vec<Guard> = Vec::new();
    for tok in input.split_whitespace() {
        if tok == "-" {
            stack.pop();
        } else if tok == "!" {
            drop(stack);
            stack = Vec::new();
        } else {
            stack.push(Guard::new(tok));
        }
    }
    println!("end ({} left, last {})", stack.len(), stack.last().map_or("none", |g| g.name.as_str()));
}
```

```hint
`impl Drop for Guard { fn drop(&mut self) { ... } }`. Inside, `self.name` is the guard's name.
```

```hint
`stack.pop()` returns the guard in an `Option` that is never stored, so it's dropped at the end of that
statement. A `Vec` drops its elements first to last.
```

```stdin
a b - c
```

```expected
create a
create b
drop b
create c
end (2 left, last c)
drop a
drop c
```

```stdin
x y ! z -
```

```expected hidden
create x
create y
drop x
drop y
create z
drop z
end (0 left, last none)
```

```stdin
-
```

```expected hidden
end (0 left, last none)
```

```checks
must impl\s+Drop\s+for\s+Guard :: Implement Drop for Guard.
```
:::

:::exercise Port the session logger {medium}
Port this C++ program so it prints **exactly the same output**. Careful: one detail of destruction order is
different in Rust.

```cpp
#include <iostream>
#include <string>

struct Logger {
    std::string name;
    ~Logger() { std::cout << "close " << name << '\n'; }
};

struct Session {
    Logger db;
    Logger cache;
};

int main() {
    std::string a, b, c;
    std::cin >> a >> b >> c;
    Logger outer{a};
    {
        Session s{Logger{b}, Logger{c}};
        std::cout << "session open: " << s.db.name << ", " << s.cache.name << '\n';
    }
    std::cout << "session closed\n";
}
```

**Input:** three names. Construct the session with `db` named by the second and `cache` by the third.

```rust starter
use std::io::Read;

struct Logger {
    name: String,
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let names: Vec<&str> = input.split_whitespace().collect();
    let _outer = Logger { name: names[0].to_string() };
    println!("session closed");
}
```

```rust solution
use std::io::Read;

struct Logger {
    name: String,
}

impl Drop for Logger {
    fn drop(&mut self) {
        println!("close {}", self.name);
    }
}

// Rust drops fields in declaration order, C++ in reverse: declare cache first
// so it is closed before db, as in the C++ program.
struct Session {
    cache: Logger,
    db: Logger,
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let names: Vec<&str> = input.split_whitespace().collect();
    let _outer = Logger { name: names[0].to_string() };
    {
        let s = Session {
            db: Logger { name: names[1].to_string() },
            cache: Logger { name: names[2].to_string() },
        };
        println!("session open: {}, {}", s.db.name, s.cache.name);
    }
    println!("session closed");
}
```

```hint
Write the straightforward port first and compare its output with the C++ semantics: members are destroyed in
reverse declaration order in C++.
```

```hint
In Rust, fields are dropped in declaration order. The order of fields in a struct literal doesn't matter; the
order in the struct **definition** does.
```

```stdin
app pg redis
```

```expected
session open: pg, redis
close redis
close pg
session closed
close app
```

```stdin
o d c
```

```expected hidden
session open: d, c
close c
close d
session closed
close o
```

```checks
must impl\s+Drop\s+for\s+Logger :: Implement Drop for Logger.
must struct\s+Session :: Keep a Session struct with the two loggers.
```
:::
