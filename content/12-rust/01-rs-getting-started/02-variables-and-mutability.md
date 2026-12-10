---
title: Variables, Mutability and Shadowing
summary: let and let mut versus C++'s mutable-by-default variables, type inference versus auto, shadowing, definite initialization instead of indeterminate values, and const and static versus constexpr and globals.
---

C++ variables are mutable unless you write `const`. Rust flips the default: **bindings are immutable unless
you write `mut`**. That one change does a lot of work later, because the borrow checker reasons about who may
change what.

## let and let mut

:::compare Immutable by default
```cpp compile-error
#include <iostream>

int main() {
    const int x = 5;
    x = 6; // error: assignment of read-only variable
    std::cout << x << '\n';
}
```

```rust compile-error
fn main() {
    let x = 5;
    x = 6; // error[E0384]: cannot assign twice to immutable variable
    println!("{x}");
}
```
:::

In C++ you opted into `const`; in Rust you get it by not writing anything. The Rust error is `E0384:
cannot assign twice to immutable variable 'x'`, with `help: consider making this binding mutable: 'mut x'`.

:::compare Opting into mutation
```cpp run
#include <iostream>

int main() {
    int total = 0;
    for (int i = 1; i <= 4; ++i) {
        total += i;
    }
    std::cout << total << '\n';
}
```

```output
10
```

```rust run
fn main() {
    let mut total = 0;
    for i in 1..=4 {
        total += i;
    }
    println!("{total}");
}
```

```output
10
```
:::

`mut` belongs to the **binding**, not to the type: `let mut total` means "this name may be reassigned and
the value it owns may be modified". There's no `int` vs `const int` split in the type system for locals.
If you write `mut` and never mutate, the compiler warns `variable does not need to be mutable`, so `mut` in
Rust code is a reliable signal that something changes.

## Type inference vs auto

Rust infers types from the initializer **and from later use**, more aggressively than `auto`:

| C++ | Rust | Notes |
| --- | --- | --- |
| `auto x = 5;` | `let x = 5;` | an unconstrained integer literal defaults to `i32` (C++: `int`) |
| `auto y = 2.5;` | `let y = 2.5;` | floats default to `f64` (C++: `double`) |
| `std::uint64_t big = 5;` | `let big: u64 = 5;` | annotation after the name |
| `auto z = 5u;` | `let z = 5u8;` | any type can be a literal suffix: `5u8`, `7i64`, `1.0f32` |
| `1'000'000` | `1_000_000` | digit separators |
| `0xFF`, `0b1010`, `017` | `0xff`, `0b1010`, `0o17` | octal is `0o`, so `017` is just seventeen |

Inference can flow backwards. Here the vector's element type isn't known until the `push`:

```rust
let mut v = Vec::new(); // Vec<?> for now
v.push(3u16);           // now it's Vec<u16>
```

C++ `auto` only looks at the initializer, so the equivalent needs `std::vector<std::uint16_t> v;` up front.

## Shadowing

A new `let` with an existing name **shadows** the old binding: it creates a new variable, which can even
have a different type. The old one still exists until the end of its scope but can no longer be named.

:::compare Re-declaring a name
```cpp compile-error
#include <iostream>
#include <string>

int main() {
    std::string input = "42";
    int input = std::stoi(input); // error: redeclaration of 'input'
    std::cout << input + 1 << '\n';
}
```

```rust run
fn main() {
    let input = "42";
    let input: i32 = input.parse().unwrap(); // a new variable, new type
    println!("{}", input + 1);
}
```

```output
43
```
:::

C++ only allows a re-declaration in a nested scope, and `-Wshadow` exists because it's usually a mistake
there. In Rust shadowing in the **same** scope is idiomatic, mostly for "the same value in a better form":
the raw text, then the trimmed text, then the parsed number, all called `input`. You don't need
`input_str`, `input_trimmed`, `input_num`.

Shadowing is not mutation:

```rust run
fn main() {
    let x = 5;
    {
        let x = x * 10; // shadows the outer x inside this block only
        println!("inner {x}");
    }
    println!("outer {x}"); // the outer x was never changed
    let x = "now a string";
    println!("{x}");
}
```

```output
inner 50
outer 5
now a string
```

## Definite initialization

:::compare Reading before writing
```cpp
#include <iostream>

int main() {
    int x;               // indeterminate value
    std::cout << x;      // undefined behavior (GCC may warn, may not)
}
```

```rust compile-error
fn main() {
    let x: i32;
    println!("{x}"); // error[E0381]: used binding `x` isn't initialized
}
```
:::

Reading an uninitialized `int` is undefined behavior in C++ (C++26 calls it "erroneous behavior" and tries to
limit the damage). Rust tracks whether every path assigns a variable before it is read, and rejects the
program otherwise. Declaring first and assigning later is fine as long as every path assigns exactly once:

```rust run
fn main() {
    let score = 72;
    let grade; // no mut needed: it is assigned exactly once on every path
    if score >= 70 {
        grade = "pass";
    } else {
        grade = "fail";
    }
    println!("{grade}");
}
```

```output
pass
```

(The next lessons show the nicer way to write this: `let grade = if score >= 70 { "pass" } else { "fail" };`.)

## Unused variables

Rust warns about variables you never read. Prefix a name with `_` to say "unused on purpose":

```rust run warns
fn main() {
    let unused = 1;  // warning: unused variable: `unused`
    let _ignored = 2; // no warning
    println!("done");
}
```

```output
done
```

Every runnable example in this track is warning-free unless it's marked like this one, and so are all the
exercise solutions. Treat warnings as errors from day one; the Rust community mostly does.

## const and static

:::compare Compile-time constants
```cpp run
#include <iostream>

constexpr int kMaxUsers = 1'000;
constexpr double kPi = 3.14159;

int main() {
    std::cout << kMaxUsers * 2 << ' ' << kPi * 2 << '\n';
}
```

```output
2000 6.28318
```

```rust run
const MAX_USERS: u32 = 1_000;
const PI: f64 = 3.14159;

fn main() {
    println!("{} {}", MAX_USERS * 2, PI * 2.0);
}
```

```output
2000 6.28318
```
:::

- `const` is Rust's `constexpr` variable: evaluated at compile time, inlined at each use, **type annotation
  required**, and named in `SCREAMING_SNAKE_CASE` (the compiler warns otherwise).
- `const fn` is Rust's `constexpr` function.
- `static NAME: T = ...;` is a global with one fixed address, like a C++ global. A `static mut` can only be
  touched inside `unsafe`, because unsynchronized global mutation is a data race waiting to happen. Rust has no
  "static initialization order fiasco": static initializers must be compile-time constants.
- Notice `PI * 2.0`, not `PI * 2`: Rust never converts `i32` to `f64` implicitly. Lesson 3 covers why.

## Naming conventions

The compiler warns when you break them, so all Rust code looks the same:

| Kind | Style | Example |
| --- | --- | --- |
| variables, functions, modules | `snake_case` | `line_count`, `parse_header` |
| types, traits, enum variants | `UpperCamelCase` | `HttpRequest`, `Option`, `Some` |
| constants and statics | `SCREAMING_SNAKE_CASE` | `MAX_USERS` |

:::quiz
Which line fails to compile?

```rust
fn main() {
    let a = 1;          // line 2
    let mut b = 2;      // line 3
    b += a;             // line 4
    let a = a + b;      // line 5
    a += 1;             // line 6
    println!("{a} {b}");
}
```

- [ ] line 4
- [ ] line 5
- [x] line 6
- [ ] none of them

Line 5 is fine: it shadows `a` with a new immutable binding. That new `a` is still immutable, so `a += 1` on
line 6 is error E0384. Writing `let mut a = a + b;` on line 5 would fix it.
:::

:::quiz
What does this print?

```rust
fn main() {
    let x = 2;
    let x = x * 3;
    {
        let x = x + 1;
        print!("{x} ");
    }
    println!("{x}");
}
```

- [ ] `7 7`
- [x] `7 6`
- [ ] `3 2`
- [ ] It doesn't compile: `x` is immutable

`x` becomes 6 by shadowing; the inner block shadows it with 7 for the block only. After the block the name
refers to the 6 again. No variable was ever mutated.
:::

:::exercise Fix the mutability {easy}
This program should print the sum and the product of 1 through 6, but it doesn't compile. Fix it by adding
`mut` where it's needed (and nowhere else).

**Output:**

```text
sum 21
product 720
```

```rust starter broken
fn main() {
    let sum = 0;
    let product = 1;
    for i in 1..=6 {
        sum += i;
        product *= i;
    }
    println!("sum {sum}");
    println!("product {product}");
}
```

```rust solution
fn main() {
    let mut sum = 0;
    let mut product = 1;
    for i in 1..=6 {
        sum += i;
        product *= i;
    }
    println!("sum {sum}");
    println!("product {product}");
}
```

```hint
The compiler's `help:` line tells you exactly which binding needs `mut`.
```

```expected
sum 21
product 720
```
:::

:::exercise Shadow the input {easy}
The starter reads all of standard input into `input` (lesson 5 explains how). The input is one integer,
possibly surrounded by spaces and newlines.

**Shadow** `input` twice: first with the trimmed text (`input.trim()`), then with the number parsed as an
`i64` (`input.parse().unwrap()`, with a type annotation on the `let`). Then print the number, its double and
its square.

**Output:** `n=N double=D square=S`

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    // shadow input: trimmed text, then the parsed i64
    println!("n={input}");
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let input = input.trim();
    let input: i64 = input.parse().unwrap();
    println!("n={} double={} square={}", input, input * 2, input * input);
}
```

```hint
`let input = input.trim();` then `let input: i64 = input.parse().unwrap();`. The type annotation tells
`parse` which type to produce.
```

```stdin
  12
```

```expected
n=12 double=24 square=144
```

```stdin
-7
```

```expected hidden
n=-7 double=-14 square=49
```

```checks
must let\s+input\s*=\s*input\.trim\(\) :: Shadow input with the trimmed text.
must let\s+input\s*:\s*i64\s*= :: Shadow input again with the parsed i64.
```
:::

:::exercise Port the budget tracker {medium}
Port this C++ program to Rust:

```cpp
#include <iostream>

constexpr long kBudget = 1000;

int main() {
    long spent = 0;
    int accepted = 0;
    long amount;
    while (std::cin >> amount) {
        if (spent + amount > kBudget) {
            std::cout << "rejected " << amount << '\n';
            continue;
        }
        spent += amount;
        ++accepted;
    }
    const long left = kBudget - spent;
    std::cout << accepted << " accepted, " << left << " left\n";
}
```

The starter already reads the amounts into a vector and loops over them. Use a `const BUDGET: i64`, mutable
bindings only where something changes, and an immutable `left`.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let amounts: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    for amount in amounts {
        println!("rejected {amount}");
    }
}
```

```rust solution
use std::io::Read;

const BUDGET: i64 = 1000;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let amounts: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let mut spent = 0;
    let mut accepted = 0;
    for amount in amounts {
        if spent + amount > BUDGET {
            println!("rejected {amount}");
            continue;
        }
        spent += amount;
        accepted += 1;
    }
    let left = BUDGET - spent;
    println!("{accepted} accepted, {left} left");
}
```

```hint
Rust has no `++`: write `accepted += 1`. `continue` works exactly like in C++.
```

```stdin
300 500 400 200
```

```expected
rejected 400
3 accepted, 0 left
```

```stdin
```

```expected
0 accepted, 1000 left
```

```stdin
1001 999 2
```

```expected hidden
rejected 1001
rejected 2
1 accepted, 1 left
```

```checks
must const\s+BUDGET\s*:\s*i64 :: Declare the budget as a const BUDGET: i64.
mustnot let\s+mut\s+left :: left never changes after it is computed, so it shouldn't be mut.
```
:::
