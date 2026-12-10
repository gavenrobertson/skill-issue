---
title: Ownership and Moves
summary: Ownership as RAII the compiler enforces, why assignment moves by default where C++ copies, use-after-move as compile error E0382, moving into and out of functions, what a move costs, and std::mem::take for the cases where you really want C++'s moved-from state.
---

Everything in this module follows from one rule, and you already know half of it from C++.

## RAII, enforced

In C++, `std::string` owns a heap buffer. Its constructor allocates, its destructor frees, and as long as every
resource is owned by some object with a destructor, nothing leaks. That's RAII, and Rust uses exactly the same
idea. A `String` is three words on the stack (pointer, capacity, length) pointing at a heap buffer, and when
the `String` goes out of scope its buffer is freed.

What Rust adds is a set of rules the compiler checks:

1. Every value has exactly **one owner** (a variable, a field, an element of a collection).
2. Ownership can be **transferred** (moved), but there's never more than one owner at a time.
3. When the owner goes out of scope, the value is **dropped** (its destructor runs).

C++ follows rules 1 and 3 by convention. Rust makes them part of the type system, and that's what lets it
reject use-after-free and double-free at compile time.

## Assignment moves

Here's the single biggest behavioral difference between the two languages:

:::compare Assigning a string
```cpp run
#include <iostream>
#include <string>

int main() {
    std::string a = "hello";
    std::string b = a;      // deep copy: allocates a second buffer
    b += " world";
    std::cout << a << " | " << b << '\n'; // both usable
}
```

```output
hello | hello world
```

```rust run
fn main() {
    let a = String::from("hello");
    let b = a;              // move: a's buffer now belongs to b
    let mut b = b;          // (shadow as mutable to append)
    b.push_str(" world");
    println!("{b}");        // a is gone; using it is a compile error
}
```

```output
hello world
```
:::

C++ is **copy by default**: `b = a` calls the copy constructor, which allocates and copies. To move you write
`std::move(a)`. Rust is **move by default**: `let b = a` transfers ownership, and copying requires an explicit
`.clone()`. The expensive operation is the one you have to type.

## Use after move: E0382

:::compare Using a moved-from string
```cpp run
#include <iostream>
#include <string>
#include <utility>

int main() {
    std::string a = "hello";
    std::string b = std::move(a);
    // a is "valid but unspecified": this compiles and runs
    std::cout << '[' << a << "] [" << b << "]\n";
}
```

```output
[] [hello]
```

```rust compile-error
fn main() {
    let a = String::from("hello");
    let b = a;
    println!("[{a}] [{b}]"); // error[E0382]: borrow of moved value: `a`
}
```
:::

In C++, a moved-from object still exists: its destructor will run, and you may legally call any member
function without preconditions on it. What it contains is **unspecified**; libstdc++ happens to leave the
string empty, but code that relies on that is relying on an implementation detail, and reading a moved-from
object is almost always a bug (clang-tidy has a check, `bugprone-use-after-move`, just for this).

In Rust a moved-from variable is simply **dead**. The compiler reports:

```text
error[E0382]: borrow of moved value: `a`
 --> src/main.rs:4:17
  |
2 |     let a = String::from("hello");
  |         - move occurs because `a` has type `String`, which does not implement the `Copy` trait
3 |     let b = a;
  |             - value moved here
4 |     println!("[{a}] [{b}]");
  |                 ^ value borrowed here after move
  |
help: consider cloning the value if the performance cost is acceptable
  |
3 |     let b = a.clone();
  |              ++++++++
```

Three labeled spans: where the type was declared (and why it moves), where it moved, and where you used it
afterwards. You can assign a **new** value to a moved-from `let mut` variable, and then use it again.

## Moving into functions

Passing by value is the same operation as assignment, so it moves too:

:::compare Passing by value
```cpp run
#include <iostream>
#include <string>

std::size_t consume(std::string s) {
    return s.size();
}

int main() {
    std::string name = "Grace";
    std::cout << consume(name) << '\n'; // copies name
    std::cout << name << '\n';          // still fine
}
```

```output
5
Grace
```

```rust compile-error
fn consume(s: String) -> usize {
    s.len()
} // s is dropped here: the buffer is freed

fn main() {
    let name = String::from("Grace");
    println!("{}", consume(name)); // moves name into the function
    println!("{name}");            // error[E0382]: borrow of moved value
}
```
:::

A function that takes `String` by value **takes ownership**: the caller gives it up, and the callee drops it
(unless it passes it on). That's the right signature when the function stores or consumes the value; most
functions only need to look at it, and lesson 3 shows how they **borrow** instead.

Returning by value moves ownership back out:

```rust run
fn exclaim(mut s: String) -> String {
    s.push('!');
    s // ownership moves to the caller; nothing is freed or copied
}

fn main() {
    let greeting = String::from("hi");
    let greeting = exclaim(greeting);
    let louder = exclaim(greeting);
    println!("{louder}");
}
```

```output
hi!!
```

## What a move costs

In C++, a move is a function call: the move constructor copies the handle, then **nulls out the source** so the
source's destructor (which still runs) doesn't free the buffer. Every moved-from object still gets destroyed.

In Rust, a move is always a plain **bitwise copy of the value's bytes** (for a `String`, 24 bytes: pointer,
capacity, length), and the source is never touched again, so nothing needs to be nulled and no destructor runs
for it. There are no move constructors and no way to write one. That's why moves can't throw, can't be
expensive and can't have side effects, and why the optimizer usually removes them entirely.

| | C++ `std::string b = std::move(a);` | Rust `let b = a;` |
| --- | --- | --- |
| what runs | the move constructor (user-definable) | a memcpy of 24 bytes, often optimized away |
| source afterwards | valid but unspecified, destructor still runs | inaccessible, no destructor |
| can be overloaded / customized | yes | no |
| `noexcept` worries for `vector` growth | yes | none: moves can't fail |

The compiler tracks moves statically, including moves that happen on only some paths. When a value is moved
in one branch but not another, it adds a hidden **drop flag** so the value is dropped exactly once.

## Moves in loops

```rust compile-error
fn keep(_s: String) {}

fn main() {
    let line = String::from("data");
    for _ in 0..2 {
        keep(line); // error[E0382]: use of moved value: `line`
    }
}
```

The message says `value moved here, in previous iteration of loop`. The first iteration gives `line` away;
the second has nothing to give. In C++ the equivalent `keep(std::move(line))` compiles and the second call gets
an empty (well, unspecified) string.

## Vectors own their elements

A `Vec<String>` owns its strings. Pushing a `String` moves it in. Iterating with `for s in v` **consumes**
the vector, moving each element out:

```rust run
fn main() {
    let mut names = Vec::new();
    let first = String::from("Ada");
    names.push(first);              // first moved into the vector
    names.push(String::from("Linus"));
    for name in &names {            // borrow: names stays usable
        print!("{name} ");
    }
    println!("({} names)", names.len());
    for name in names {             // consume: each String moved out
        print!("{} ", name.len());
    }
    println!();
    // names can't be used here any more
}
```

```output
Ada Linus (2 names)
3 5 
```

## When you want a moved-from value: mem::take

Sometimes C++'s behavior is exactly what you want: take the contents and leave an empty value behind, for
example when flushing a buffer. Rust says so explicitly:

:::compare Take the buffer, leave it empty
```cpp run
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::vector<std::string> lines;
    std::string current;
    for (char c : std::string("ab|cd|e")) {
        if (c == '|') {
            lines.push_back(std::move(current));
            current.clear(); // required: moved-from state is unspecified
        } else {
            current += c;
        }
    }
    lines.push_back(std::move(current));
    for (const auto& l : lines) std::cout << l << '\n';
}
```

```output
ab
cd
e
```

```rust run
fn main() {
    let mut lines = Vec::new();
    let mut current = String::new();
    for c in "ab|cd|e".chars() {
        if c == '|' {
            lines.push(std::mem::take(&mut current)); // moves out, leaves ""
        } else {
            current.push(c);
        }
    }
    lines.push(current);
    for l in &lines {
        println!("{l}");
    }
}
```

```output
ab
cd
e
```
:::

`std::mem::take(&mut x)` moves the value out of `x` and puts `Default::default()` (an empty `String`) in its
place, so `x` stays usable. `std::mem::replace(&mut x, new)` does the same with a value you choose. Note the
C++ version **needs** the `clear()`: without it, the code depends on the moved-from state. Forgetting it is a
real bug that tests on libstdc++ won't catch.

## A note on structs

You'll need your own types for the next lessons. A struct is declared much like in C++ (Module 3 covers them
fully):

```rust
struct Account {
    owner: String,
    balance: i64,
}

let acct = Account { owner: String::from("Ada"), balance: 100 };
println!("{} {}", acct.owner, acct.balance);
```

A struct owns its fields, so moving the struct moves them all, and dropping it drops them all.

:::quiz
Which line is the first compile error?

```rust
fn main() {
    let a = String::from("x");     // 1
    let b = a;                     // 2
    let a = String::from("y");     // 3
    println!("{a} {b}");           // 4
    let c = b;                     // 5
    println!("{b} {c}");           // 6
}
```

- [ ] line 2
- [ ] line 4
- [ ] line 5
- [x] line 6

Line 3 declares a **new** `a` (shadowing), so line 4 prints `y x`. Line 5 moves `b` into `c`, and line 6 uses
the moved-from `b`: E0382.
:::

:::quiz
Which C++ bug is E0382 preventing?

- [ ] Iterator invalidation
- [ ] A dangling reference to a local
- [x] Reading an object after `std::move` left it in an unspecified state
- [ ] A data race

E0382 is "use of moved value". The C++ equivalent compiles and reads a valid-but-unspecified object.
:::

:::exercise Fix the use after move {easy}
The starter reads lines into a vector, passes the vector to `report` (which takes ownership), and then tries to
use it again. Fix it **without cloning**: reorder the code so the vector is still owned where it's used.

**Output:** first `N lines`, then the report: each line numbered as `1: text`.

```rust starter broken
use std::io::Read;

fn report(lines: Vec<String>) {
    for (i, line) in lines.iter().enumerate() {
        println!("{}: {}", i + 1, line);
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = Vec::new();
    for line in input.lines() {
        lines.push(line.to_string());
    }
    report(lines);
    println!("{} lines", lines.len());
}
```

```rust solution
use std::io::Read;

fn report(lines: Vec<String>) {
    for (i, line) in lines.iter().enumerate() {
        println!("{}: {}", i + 1, line);
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = Vec::new();
    for line in input.lines() {
        lines.push(line.to_string());
    }
    println!("{} lines", lines.len());
    report(lines);
}
```

```hint
After `report(lines)`, the vector belongs to `report` and is dropped when it returns. Anything you need from
`lines` must happen before that call.
```

```stdin
alpha
beta
```

```expected
2 lines
1: alpha
2: beta
```

```stdin
only
```

```expected hidden
1 lines
1: only
```

```checks
mustnot \.clone\(\) :: Fix the order instead of cloning.
```
:::

:::exercise Port the tokenizer {medium}
Port this C++ program. It collects `|`-separated fields, and it needs `current.clear()` after each move.
In Rust, use `std::mem::take` to move the field out and leave an empty `String` behind.

```cpp
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::vector<std::string> fields;
        std::string current;
        for (char c : line) {
            if (c == '|') {
                fields.push_back(std::move(current));
                current.clear();
            } else {
                current += c;
            }
        }
        fields.push_back(std::move(current));
        std::cout << fields.size() << ':';
        for (const auto& f : fields) std::cout << " [" << f << ']';
        std::cout << '\n';
    }
}
```

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let fields: Vec<String> = Vec::new();
        let _ = line;
        println!("{}:", fields.len());
    }
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let mut fields: Vec<String> = Vec::new();
        let mut current = String::new();
        for c in line.chars() {
            if c == '|' {
                fields.push(std::mem::take(&mut current));
            } else {
                current.push(c);
            }
        }
        fields.push(current);
        print!("{}:", fields.len());
        for f in &fields {
            print!(" [{f}]");
        }
        println!();
    }
}
```

```hint
Try `fields.push(current);` first and read the error: `current` is moved in the first iteration that sees a
`|`, so the next `current.push(c)` is a use after move.
```

```stdin
a|b|c
no separators
```

```expected
3: [a] [b] [c]
1: [no separators]
```

```stdin
|x||
```

```expected hidden
4: [] [x] [] []
```

```checks
must mem::take :: Move each field out with std::mem::take.
mustnot \.clone\(\) :: No copies needed: move the strings.
```
:::

:::exercise Ownership-passing undo log {medium}
Before borrowing (next lessons), the only way to let a function modify a vector was to **give it the vector and
get it back**. Practice that style once, so you'll appreciate references.

Implement these two functions, which take ownership of the log and return it:

- `fn apply(mut log: Vec<String>, cmd: &str) -> Vec<String>`: `add TEXT` pushes `TEXT` (everything after
  `add `), `undo` pops the last entry if there is one, anything else is ignored.
- `fn render(log: Vec<String>) -> (String, Vec<String>)`: returns the entries joined by `, ` (or `(empty)` if
  there are none) **and** the log itself.

`main` (given) applies each input line and prints the rendering after each one.

```rust starter
use std::io::Read;

fn apply(log: Vec<String>, cmd: &str) -> Vec<String> {
    let _ = cmd;
    log
}

fn render(log: Vec<String>) -> (String, Vec<String>) {
    (String::from("(empty)"), log)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut log = Vec::new();
    for line in input.lines() {
        log = apply(log, line);
        let (text, back) = render(log);
        log = back;
        println!("{text}");
    }
}
```

```rust solution
use std::io::Read;

fn apply(mut log: Vec<String>, cmd: &str) -> Vec<String> {
    if let Some(text) = cmd.strip_prefix("add ") {
        log.push(text.to_string());
    } else if cmd == "undo" {
        log.pop();
    }
    log
}

fn render(log: Vec<String>) -> (String, Vec<String>) {
    let text = if log.is_empty() { String::from("(empty)") } else { log.join(", ") };
    (text, log)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut log = Vec::new();
    for line in input.lines() {
        log = apply(log, line);
        let (text, back) = render(log);
        log = back;
        println!("{text}");
    }
}
```

```hint
`cmd.strip_prefix("add ")` returns `Some(rest)` if `cmd` starts with `"add "`, else `None`; use it with
`if let Some(text) = ... { }`. `.to_string()` turns the borrowed `&str` into an owned `String`.
```

```hint
`log.join(", ")` builds one `String` from a `Vec<String>`. `log.pop()` returns the removed element (an
`Option`), which you can ignore.
```

```stdin
add milk
add eggs
undo
add bread
```

```expected
milk
milk, eggs
milk
milk, bread
```

```stdin
undo
add a b c
nonsense
undo
undo
```

```expected hidden
(empty)
a b c
a b c
(empty)
(empty)
```
:::
