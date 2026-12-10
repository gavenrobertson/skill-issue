---
title: Option Instead of Null
summary: Option<T> as an ordinary enum, versus nullptr and std::optional, why you can't forget the empty case, if let, the combinators map, and_then, filter, unwrap_or and ok_or versus C++23's monadic optional, Option::take, and the null-pointer optimization that makes Option<&T> free.
---

Tony Hoare, who introduced null references in ALGOL W in 1965, called them his "billion-dollar mistake" in a 2009
talk. The problem isn't that "no value" exists; it's that **every** pointer might be null, the type system doesn't
say which ones, and forgetting to check is undefined behavior.

Rust has no null. References are never null, `Box` is never null, and "maybe a value" is a separate type:

```rust
enum Option<T> {
    None,
    Some(T),
}
```

That's the whole definition, from the standard library, using nothing but the enum feature from the last lesson.
`Option`, `Some` and `None` are in the prelude, so you write `Some(5)` and `None` directly.

## Nullable pointers vs Option<&T>

:::compare Looking something up
```cpp run
#include <iostream>
#include <string>
#include <vector>

struct User {
    int id;
    std::string name;
};

const User* find(const std::vector<User>& users, int id) {
    for (const auto& u : users)
        if (u.id == id) return &u;
    return nullptr;
}

int main() {
    std::vector<User> users{{1, "ada"}, {2, "linus"}};
    if (const User* u = find(users, 2)) std::cout << u->name << '\n';
    const User* missing = find(users, 9);
    std::cout << (missing ? missing->name : "nobody") << '\n';
    // std::cout << missing->name;  // compiles; undefined behavior
}
```

```output
linus
nobody
```

```rust run
struct User {
    id: u32,
    name: String,
}

fn find(users: &[User], id: u32) -> Option<&User> {
    for u in users {
        if u.id == id {
            return Some(u);
        }
    }
    None
}

fn main() {
    let users = vec![
        User { id: 1, name: "ada".to_string() },
        User { id: 2, name: "linus".to_string() },
    ];
    if let Some(u) = find(&users, 2) {
        println!("{}", u.name);
    }
    let missing = find(&users, 9);
    println!("{}", missing.map_or("nobody", |u| u.name.as_str()));
    // println!("{}", missing.name); // error[E0609]: no field `name` on type `Option<&User>`
}
```

```output
linus
nobody
```
:::

The C++ version returns `const User*`, and the type doesn't tell the caller whether `nullptr` is possible.
Dereferencing without checking compiles. In Rust, `Option<&User>` **is not** a `&User`: there's no `.name` on it,
no way to "just use it". The only ways in are to check (`match`, `if let`) or to explicitly say what happens
when it's empty (`map_or`, `unwrap_or`, `unwrap`).

`if let Some(u) = expr { ... }` is a `match` with one interesting arm: it runs the block only if the pattern
matches, binding `u`. It reads exactly like C++'s `if (auto* u = find(...))`, but it's checked.

## std::optional vs Option

C++17's `std::optional` is a much closer match:

:::compare Parsing that may fail
```cpp run
#include <charconv>
#include <iostream>
#include <optional>
#include <string_view>

std::optional<int> parse_percent(std::string_view s) {
    int v = 0;
    auto [end, ec] = std::from_chars(s.data(), s.data() + s.size(), v);
    if (ec != std::errc{} || end != s.data() + s.size() || v < 0 || v > 100) return std::nullopt;
    return v;
}

int main() {
    for (std::string_view s : {"42", "150", "abc"}) {
        std::optional<int> p = parse_percent(s);
        std::cout << s << " -> " << p.value_or(-1) << '\n';
    }
    std::optional<int> none;
    // std::cout << *none;        // compiles; undefined behavior
    // std::cout << none.value(); // compiles; throws std::bad_optional_access
    std::cout << none.has_value() << '\n';
}
```

```output
42 -> 42
150 -> -1
abc -> -1
0
```

```rust run
fn parse_percent(s: &str) -> Option<u8> {
    let v: u8 = s.parse().ok()?; // ok() turns Result into Option; ? returns None early
    if v <= 100 { Some(v) } else { None }
}

fn main() {
    for s in ["42", "150", "abc"] {
        let p = parse_percent(s);
        println!("{s} -> {:?}", p);
    }
    let none: Option<i32> = None;
    // println!("{}", none + 1);  // error[E0369]: cannot add `{integer}` to `Option<i32>`
    // none.unwrap();             // compiles; panics with a clear message
    println!("{}", none.is_some());
}
```

```output
42 -> Some(42)
150 -> None
abc -> None
false
```
:::

The data structure is the same: a flag plus inline storage. The difference is in the access paths. C++ gives you
`*opt` and `opt->x`, which are **unchecked** and undefined behavior on an empty optional, right next to the
checked `value()`. Rust has no unchecked access in safe code: `unwrap()` is the "I'm sure" path, and it
panics (with the location) instead of reading garbage.

The `?` in `s.parse().ok()?` is a preview of Module 4: inside a function returning `Option`, `x?` means "if `x`
is `None`, return `None` right now; otherwise give me the value".

## The combinators

Most code doesn't `match` on options by hand. `Option` has methods for the common shapes, and C++23 added some of
the same ones to `std::optional`:

| Rust | Does | C++ |
| --- | --- | --- |
| `opt.is_some()`, `opt.is_none()` | test | `has_value()`, `!opt` |
| `opt.unwrap_or(d)` | value or a default | `value_or(d)` |
| `opt.unwrap_or_else(f)` | value or `f()` (lazy) | C++23 `or_else` (returns an optional) |
| `opt.unwrap_or_default()` | value or `T::default()` | `value_or(T{})` |
| `opt.map(f)` | `Some(f(x))` or `None` | C++23 `transform` |
| `opt.and_then(f)` | `f(x)` where `f` returns an `Option`, or `None` | C++23 `and_then` |
| `opt.filter(pred)` | keep the value only if `pred` holds | |
| `opt.ok_or(err)` | `Option` to `Result` | C++23 `std::expected` conversion by hand |
| `opt.take()` | move the value out, leave `None` behind | `std::exchange(opt, std::nullopt)` |
| `opt.as_deref()` | `Option<String>` to `Option<&str>` | |

The closures (`|x| x * 2`) are Rust's lambdas, covered properly later in the track; for now read
`|x| expr` as `[](auto x) { return expr; }`.

```rust run
fn main() {
    let words = ["7", "x", "300", "12"];
    for w in words {
        let doubled = w.parse::<u8>().ok().map(|n| n as u32 * 2);
        let small = w.parse::<u8>().ok().filter(|&n| n < 10);
        let checked = w.parse::<u8>().ok().and_then(|n| n.checked_mul(20));
        println!("{w:>3}: {:?} {:?} {:?} {}", doubled, small, checked, checked.unwrap_or(0));
    }
}
```

```output
  7: Some(14) Some(7) Some(140) 140
  x: None None None 0
300: None None None 0
 12: Some(24) None Some(240) 240
```

Chaining `and_then` is how you sequence steps that each might fail, without nested `if`s. `checked_mul` returns
an `Option`, which is why it goes in `and_then` and not `map` (`map` would give `Option<Option<u8>>`).

## Option in fields: no more nullable members

A struct field that might be absent is an `Option`, and `take()` moves its value out, much like
`std::unique_ptr::release`:

```rust run
struct Job {
    name: String,
    result: Option<String>,
}

fn main() {
    let mut job = Job { name: "build".to_string(), result: None };
    println!("{}: {:?}", job.name, job.result);
    job.result = Some("ok".to_string());
    if let Some(r) = &job.result {
        println!("{}: {r}", job.name); // borrow: the result stays in the job
    }
    let taken = job.result.take();      // move out, leave None
    println!("{:?} {:?}", taken, job.result);
}
```

```output
build: None
build: ok
Some("ok") None
```

Note `if let Some(r) = &job.result`: matching on a **reference** to the option gives `r: &String` and leaves the
value in place. Matching on `job.result` itself would try to move the `String` out of the struct.

## The null-pointer optimization

```rust run
use std::mem::size_of;

fn main() {
    println!("&i32: {}  Option<&i32>: {}", size_of::<&i32>(), size_of::<Option<&i32>>());
    println!("Box<i32>: {}  Option<Box<i32>>: {}", size_of::<Box<i32>>(), size_of::<Option<Box<i32>>>());
    println!("i32: {}  Option<i32>: {}", size_of::<i32>(), size_of::<Option<i32>>());
    println!("bool: {}  Option<bool>: {}", size_of::<bool>(), size_of::<Option<bool>>());
}
```

```output
&i32: 8  Option<&i32>: 8
Box<i32>: 8  Option<Box<i32>>: 8
i32: 4  Option<i32>: 8
bool: 1  Option<bool>: 1
```

A reference or `Box` can never be null, so the compiler uses the all-zero bit pattern to represent `None`: an
`Option<&T>` is exactly a nullable pointer at run time, with zero overhead, but with the check enforced at compile
time. The same trick hides the tag in unused values of `bool` and `char` and in enums. `Option<i32>` has no spare
bit patterns, so it needs a separate tag (padded to 8 bytes), like `std::optional<int>`. By comparison,
`std::optional<int*>` is 16 bytes, because C++ can't assume a pointer is never null.

:::quiz
What does this print?

```rust
fn main() {
    let a: Option<i32> = Some(4);
    let b = a.map(|x| x * 10).filter(|&x| x > 50).unwrap_or(-1);
    let c = a.and_then(|x| if x % 2 == 0 { Some(x / 2) } else { None });
    println!("{b} {:?}", c);
}
```

- [ ] `40 Some(2)`
- [x] `-1 Some(2)`
- [ ] `-1 2`
- [ ] `40 2`

`map` gives `Some(40)`; `filter` drops it because 40 is not greater than 50, so `unwrap_or` returns `-1`. `c` is
`Some(2)`, printed with `{:?}`.
:::

:::quiz
Which C++ mistakes does `Option<&User>` (instead of `const User*`) turn into compile errors?

- [x] Dereferencing a pointer that might be null without checking
- [x] Forgetting that a lookup function can fail
- [ ] Calling `unwrap()` on a `None`
- [ ] Storing a pointer to an element of a vector that later reallocates

You can't reach the `User` without handling `None`. `unwrap()` on `None` compiles and panics (it's an explicit
"I'm sure"). The dangling-pointer case is prevented too, but by the borrow checker, not by `Option`.
:::

:::exercise Safe division {easy}
Write `fn parse_pair(line: &str) -> Option<(i64, i64)>` that returns the two integers on a line (exactly two
tokens, both valid), and use it with `checked_div` (which returns `None` for division by zero and for
`i64::MIN / -1`) to divide.

**Output:** for each line, `A / B = Q`, or `undefined` if the line doesn't parse or the division is undefined.
Chain the steps with `and_then` instead of nested matches.

```rust starter
use std::io::Read;

fn parse_pair(line: &str) -> Option<(i64, i64)> {
    let _ = line;
    None
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        match parse_pair(line) {
            Some((a, b)) => println!("{a} / {b} = {}", a / b),
            None => println!("undefined"),
        }
    }
}
```

```rust solution
use std::io::Read;

fn parse_pair(line: &str) -> Option<(i64, i64)> {
    let parts: Vec<&str> = line.split_whitespace().collect();
    if parts.len() != 2 {
        return None;
    }
    let a = parts[0].parse::<i64>().ok()?;
    let b = parts[1].parse::<i64>().ok()?;
    Some((a, b))
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let result = parse_pair(line).and_then(|(a, b)| a.checked_div(b).map(|q| (a, b, q)));
        match result {
            Some((a, b, q)) => println!("{a} / {b} = {q}"),
            None => println!("undefined"),
        }
    }
}
```

```hint
`parts[0].parse::<i64>().ok()` converts the parse `Result` into an `Option`; adding `?` returns `None` from
`parse_pair` if it's `None`.
```

```hint
`parse_pair(line).and_then(|(a, b)| a.checked_div(b).map(|q| (a, b, q)))` keeps `a` and `b` around for
printing.
```

```stdin
7 2
-9 4
1 0
```

```expected
7 / 2 = 3
-9 / 4 = -2
undefined
```

```stdin
-9223372036854775808 -1
5
x 1
10 -5
```

```expected hidden
undefined
undefined
undefined
10 / -5 = -2
```

```checks
must and_then :: Chain the steps with and_then.
must checked_div :: Divide with checked_div.
```
:::

:::exercise Port the org chart {medium}
Port this C++ program, which uses `nullptr` for "no manager" and for "not found". Use
`Option<usize>` for the manager (an index into the vector) and `Option<&Employee>` (or an index) for lookups.

```cpp
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Employee {
    std::string name;
    const Employee* manager = nullptr;
};

const Employee* find(const std::vector<Employee>& staff, const std::string& name) {
    for (const auto& e : staff)
        if (e.name == name) return &e;
    return nullptr;
}

int main() {
    std::vector<Employee> staff;
    std::vector<std::pair<std::string, std::string>> links;
    std::string line;
    while (std::getline(std::cin, line) && line != "--") {
        std::istringstream in(line);
        std::string name, boss;
        in >> name >> boss;
        staff.push_back({name});
        links.push_back({name, boss});
    }
    for (auto& [name, boss] : links) {   // second pass: staff no longer grows
        auto* e = const_cast<Employee*>(find(staff, name));
        e->manager = boss == "-" ? nullptr : find(staff, boss);
    }
    while (std::getline(std::cin, line)) {
        const Employee* e = find(staff, line);
        if (!e) { std::cout << "unknown " << line << '\n'; continue; }
        std::cout << e->name;
        for (const Employee* m = e->manager; m; m = m->manager) std::cout << " -> " << m->name;
        std::cout << '\n';
    }
}
```

**Input:** lines `NAME MANAGER` (`-` for none; every manager is listed as an employee; there are no cycles), a
line `--`, then one name per line to query. **Output:** the chain from the employee to the top, or
`unknown NAME`.

```rust starter
use std::io::Read;

struct Employee {
    name: String,
    manager: Option<usize>,
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let (staff_part, queries) = input.split_once("--").unwrap_or((input.as_str(), ""));
    let mut staff: Vec<Employee> = Vec::new();
    for line in staff_part.lines() {
        if let Some((name, _boss)) = line.split_once(' ') {
            staff.push(Employee { name: name.to_string(), manager: None });
        }
    }
    for q in queries.lines() {
        if !q.trim().is_empty() {
            println!("{q}");
        }
    }
    let _ = staff.first().map(|e| (&e.name, e.manager));
}
```

```rust solution
use std::io::Read;

struct Employee {
    name: String,
    manager: Option<usize>,
}

fn find(staff: &[Employee], name: &str) -> Option<usize> {
    staff.iter().position(|e| e.name == name)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let (staff_part, queries) = input.split_once("--").unwrap_or((input.as_str(), ""));
    let mut staff: Vec<Employee> = Vec::new();
    let mut links: Vec<(&str, &str)> = Vec::new();
    for line in staff_part.lines() {
        if let Some((name, boss)) = line.split_once(' ') {
            staff.push(Employee { name: name.to_string(), manager: None });
            links.push((name, boss.trim()));
        }
    }
    for (name, boss) in links {
        let boss_index = if boss == "-" { None } else { find(&staff, boss) };
        if let Some(i) = find(&staff, name) {
            staff[i].manager = boss_index;
        }
    }
    for q in queries.lines() {
        let q = q.trim();
        if q.is_empty() {
            continue;
        }
        match find(&staff, q) {
            None => println!("unknown {q}"),
            Some(start) => {
                let mut out = staff[start].name.clone();
                let mut current = staff[start].manager;
                while let Some(m) = current {
                    out += " -> ";
                    out += &staff[m].name;
                    current = staff[m].manager;
                }
                println!("{out}");
            }
        }
    }
}
```

```hint
Indices instead of pointers is the idiomatic Rust answer to "objects that point at each other": the vector owns
the employees, and `Option<usize>` says "maybe a manager".
```

```hint
`staff.iter().position(|e| e.name == name)` returns `Option<usize>`. Walk the chain with
`while let Some(m) = current { ...; current = staff[m].manager; }`.
```

```stdin
ada -
bob ada
cy bob
--
cy
ada
zed
```

```expected
cy -> bob -> ada
ada
unknown zed
```

```stdin
root -
a root
b root
c a
--
c
b
```

```expected hidden
c -> a -> root
b -> root
```

```checks
must Option<usize> :: Represent "maybe a manager" as Option<usize>.
mustnot unsafe :: No raw pointers needed.
```
:::

:::exercise Config with defaults {medium}
Read `key=value` lines (whitespace around keys and values is trimmed; later lines override earlier ones; lines
without `=` are ignored) and compute an effective configuration with defaults, using `Option` combinators:

| Key | Rule | Default |
| --- | --- | --- |
| `host` | any non-empty value | `localhost` |
| `port` | parses as `u16` and is not 0 | `8080` |
| `timeout` | parses as `u32`, between 1 and 300 | `30` |
| `debug` | exactly `true` or `false` | `false` |

**Output:** `host=H port=P timeout=T debug=D`.

Write `fn get<'a>(pairs: &[(&'a str, &'a str)], key: &str) -> Option<&'a str>` returning the **last** value for
`key`, then build each setting as a chain like `get(..).and_then(..).filter(..).unwrap_or(..)`.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let _ = input;
    println!("host=localhost port=8080 timeout=30 debug=false");
}
```

```rust solution
use std::io::Read;

fn get<'a>(pairs: &[(&'a str, &'a str)], key: &str) -> Option<&'a str> {
    let mut found = None;
    for &(k, v) in pairs {
        if k == key {
            found = Some(v);
        }
    }
    found
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut pairs = Vec::new();
    for line in input.lines() {
        if let Some((k, v)) = line.split_once('=') {
            pairs.push((k.trim(), v.trim()));
        }
    }
    let host = get(&pairs, "host").filter(|h| !h.is_empty()).unwrap_or("localhost");
    let port = get(&pairs, "port").and_then(|p| p.parse::<u16>().ok()).filter(|&p| p != 0).unwrap_or(8080);
    let timeout = get(&pairs, "timeout")
        .and_then(|t| t.parse::<u32>().ok())
        .filter(|&t| (1..=300).contains(&t))
        .unwrap_or(30);
    let debug = get(&pairs, "debug")
        .and_then(|d| match d {
            "true" => Some(true),
            "false" => Some(false),
            _ => None,
        })
        .unwrap_or(false);
    println!("host={host} port={port} timeout={timeout} debug={debug}");
}
```

```hint
`get(&pairs, "port").and_then(|p| p.parse::<u16>().ok())` is `Some(port)` only when the key exists **and**
parses. Then `.filter(|&p| p != 0)` and `.unwrap_or(8080)`.
```

```hint
`"true".parse::<bool>()` also works for `debug`: it accepts exactly `true` and `false`.
```

```stdin
host = example.org
port=443
debug=true
```

```expected
host=example.org port=443 timeout=30 debug=true
```

```stdin
port=99999
timeout=0
debug=yes
host=
```

```expected hidden
host=localhost port=8080 timeout=30 debug=false
```

```stdin
timeout=300
port=0
port = 22
noise line
timeout=301
host=a
host=b
```

```expected hidden
host=b port=22 timeout=30 debug=false
```

```checks
must and_then :: Chain the lookups with and_then.
must unwrap_or :: Supply defaults with unwrap_or.
```
:::
