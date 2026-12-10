---
title: Functions, Expressions and Control Flow
summary: fn signatures, returning the last expression, why Rust has no overloading or default arguments, blocks as expressions and the stray-semicolon error, if as an expression instead of ?:, loop with break values, while, for over ranges and collections, and labeled breaks.
---

## Functions

:::compare A function
```cpp run
#include <iostream>

int square_sum(int a, int b);  // forward declaration needed

int main() {
    std::cout << square_sum(3, 4) << '\n';
}

int square_sum(int a, int b) {
    return a * a + b * b;
}
```

```output
25
```

```rust run
fn main() {
    println!("{}", square_sum(3, 4));
}

fn square_sum(a: i32, b: i32) -> i32 {
    a * a + b * b
}
```

```output
25
```
:::

- Parameters are `name: Type`, and their types are **always written**: inference never crosses a function
  signature, so a signature is a complete contract.
- The return type follows `->`. No `->` means the function returns `()`.
- The body's **last expression**, written without a semicolon, is the return value. `return x;` exists for
  returning early; using it on the last line works but isn't idiomatic.
- Order doesn't matter. There are no forward declarations and no header files: the compiler sees the whole
  crate.

Things C++ has that Rust deliberately doesn't:

| C++ | Rust |
| --- | --- |
| overloading: `area(int)` and `area(double)` | one name, one function. Use different names (`area_i32`) or a generic with a trait (Module 5) |
| default arguments: `void f(int x = 0)` | not supported. Use two functions, an `Option` parameter, or a builder |
| `void` | `()`, the unit type, a real value |
| `[[noreturn]] void fail()` | `fn fail() -> !`: the "never" type. `panic!`, `loop {}` without `break`, and `std::process::exit` have type `!` |

:::compare Overloading
```cpp run
#include <iostream>

int twice(int x) { return 2 * x; }
double twice(double x) { return 2.0 * x; }

int main() {
    std::cout << twice(4) << ' ' << twice(1.25) << '\n';
}
```

```output
8 2.5
```

```rust compile-error
fn twice(x: i32) -> i32 {
    2 * x
}

fn twice(x: f64) -> f64 { // error[E0428]: the name `twice` is defined multiple times
    2.0 * x
}

fn main() {
    println!("{} {}", twice(4), twice(1.25));
}
```
:::

Rust's position is that overload resolution (and its interaction with implicit conversions) is a source of
surprises; a call always names exactly one function. You lose some convenience and gain predictable code.

## Expressions and statements

In C++, `if`, `for` and blocks are statements: they don't have a value. In Rust almost everything is an
**expression**, including blocks:

```rust run
fn main() {
    let y = {
        let x = 3;
        x * x + 1 // no semicolon: this is the block's value
    };
    println!("{y}");
}
```

```output
10
```

A semicolon turns an expression into a statement and throws its value away; the block then evaluates to
`()`. That gives Rust beginners their most common error:

```rust compile-error
fn square(x: i32) -> i32 {
    x * x; // error[E0308]: mismatched types: expected `i32`, found `()`
}

fn main() {
    println!("{}", square(4));
}
```

The compiler points at the semicolon and says `help: remove this semicolon to return this value`. Read the
rule as: **the last line of a block decides its value, and a trailing `;` means "no value"**.

`let` is a statement (there's no `let x = (let y = 5);` and no `x = y = 5` chaining: assignment evaluates to
`()`). That rules out `if (x = 5)` typos: an `if` condition must be a `bool`, and `x = 5` is `()`.

## if is an expression

:::compare Choosing a value
```cpp run
#include <iostream>

int main() {
    int temp = 31;
    const char* label = temp > 30 ? "hot" : temp > 15 ? "mild" : "cold";
    std::cout << label << '\n';
}
```

```output
hot
```

```rust run
fn main() {
    let temp = 31;
    let label = if temp > 30 {
        "hot"
    } else if temp > 15 {
        "mild"
    } else {
        "cold"
    };
    println!("{label}");
}
```

```output
hot
```
:::

Rust has no `?:` because `if` already is one. Conditions need no parentheses (the compiler warns if you add
them), braces are mandatory, and every branch must produce the same type. An `if` used as a value must have an
`else`: otherwise what would the value be when the condition is false?

## Loops

Rust has three loops: `loop`, `while` and `for`.

**`loop`** is an infinite loop, `while (true)`, with a twist: `break` can carry a value out of it.

:::compare Searching with a loop
```cpp run
#include <iostream>

int main() {
    int n = 1;
    while (true) {
        if (n * n > 200) break;
        ++n;
    }
    int first = n; // the value had to live outside the loop
    std::cout << first << '\n';
}
```

```output
15
```

```rust run
fn main() {
    let mut n = 1;
    let first = loop {
        if n * n > 200 {
            break n; // the loop's value
        }
        n += 1;
    };
    println!("{first}");
}
```

```output
15
```
:::

**`while cond { }`** is the familiar loop. There is no `do { } while`: write a `loop` with a `break` at the
end.

**`for x in something { }`** iterates over anything iterable: ranges, arrays, vectors, the characters of a
string, the lines of input. It's C++'s range-`for`; there's no three-part C-style `for`.

| Range | Values | C++ loop it replaces |
| --- | --- | --- |
| `0..n` | 0, 1, ..., n-1 (half-open) | `for (int i = 0; i < n; ++i)` |
| `1..=n` | 1, 2, ..., n (inclusive) | `for (int i = 1; i <= n; ++i)` |
| `(0..n).rev()` | n-1 down to 0 | `for (int i = n - 1; i >= 0; --i)` |
| `(0..n).step_by(3)` | 0, 3, 6, ... | `for (int i = 0; i < n; i += 3)` |

The reverse loop is worth a second look: in C++ with an unsigned `i`, `i >= 0` is always true and the loop
never ends. `.rev()` can't get that wrong.

## Index loops vs iterating

:::compare Walking a vector
```cpp run
#include <iostream>
#include <vector>

int main() {
    std::vector<int> v{4, 8, 15, 16};
    for (std::size_t i = 0; i < v.size(); ++i) {
        std::cout << i << ':' << v[i] << ' ';
    }
    std::cout << '\n';
    int total = 0;
    for (int x : v) total += x;
    std::cout << total << '\n';
}
```

```output
0:4 1:8 2:15 3:16 
43
```

```rust run
fn main() {
    let v = vec![4, 8, 15, 16];
    for (i, x) in v.iter().enumerate() {
        print!("{i}:{x} ");
    }
    println!();
    let mut total = 0;
    for x in &v {
        total += x;
    }
    println!("{total}");
}
```

```output
0:4 1:8 2:15 3:16 
43
```
:::

You *can* write `for i in 0..v.len() { v[i] }`, and sometimes you need to (when you use two indices at once).
But iterating is preferred: it can't go out of bounds, so there's no bounds check to pay for, and
`enumerate()` gives you the index when you want it. Note `for x in &v`: the `&` means "iterate over
references to the elements, don't consume the vector". Module 2 explains why that matters; for now, loop over
`&v` when you still need `v` afterwards.

## Labeled breaks

C++ has no way to break out of two loops at once except a flag variable or `goto`. Rust labels loops:

:::compare Breaking out of nested loops
```cpp run
#include <iostream>

int main() {
    int found_a = -1, found_b = -1;
    for (int a = 1; a < 20; ++a) {
        for (int b = a; b < 20; ++b) {
            if (a * a + b * b == 13 * 13) {
                found_a = a;
                found_b = b;
                goto done;
            }
        }
    }
done:
    std::cout << found_a << ' ' << found_b << '\n';
}
```

```output
5 12
```

```rust run
fn main() {
    let mut found = (0, 0);
    'outer: for a in 1..20 {
        for b in a..20 {
            if a * a + b * b == 13 * 13 {
                found = (a, b);
                break 'outer;
            }
        }
    }
    println!("{} {}", found.0, found.1);
}
```

```output
5 12
```
:::

A label is an identifier starting with `'` placed before a loop. `break 'outer;` and `continue 'outer;` target
that loop. `break 'label value` also works for labeled `loop`s, and since Rust 1.65 any labeled block can be
exited with a value: `let x = 'blk: { if cond { break 'blk 1; } 2 };`.

:::quiz
What is the type of `result`?

```rust
let result = {
    let a = 2;
    a * 21;
};
```

- [ ] `i32`
- [x] `()`
- [ ] It doesn't compile
- [ ] `i64`

The trailing semicolon after `a * 21` makes it a statement, so the block's value is `()`. It compiles (with a
warning that the arithmetic result is unused), and `result` is the unit value. Removing the `;` makes it the
`i32` 42.
:::

:::quiz
What does this print?

```rust
fn main() {
    let mut count = 0;
    let v = loop {
        count += 3;
        if count > 10 {
            break count * 2;
        }
    };
    println!("{v} {count}");
}
```

- [ ] `20 10`
- [x] `24 12`
- [ ] `22 11`
- [ ] It doesn't compile: `loop` has no value

`count` goes 3, 6, 9, 12. At 12 the condition holds and `break count * 2` makes the loop evaluate to 24.
:::

:::exercise Collatz steps {easy}
Write a function `fn collatz_steps(n: u64) -> u32` that returns how many steps the Collatz process takes to
reach 1: if `n` is even, `n = n / 2`; otherwise `n = 3 * n + 1`. `collatz_steps(1)` is 0.

**Input:** positive integers, one per line. **Output:** `N: STEPS` for each.

```rust starter
use std::io::Read;

fn collatz_steps(n: u64) -> u32 {
    let _ = n;
    0
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let n: u64 = line.trim().parse().unwrap();
        println!("{n}: {}", collatz_steps(n));
    }
}
```

```rust solution
use std::io::Read;

fn collatz_steps(mut n: u64) -> u32 {
    let mut steps = 0;
    while n != 1 {
        n = if n % 2 == 0 { n / 2 } else { 3 * n + 1 };
        steps += 1;
    }
    steps
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let n: u64 = line.trim().parse().unwrap();
        println!("{n}: {}", collatz_steps(n));
    }
}
```

```hint
A parameter can be declared `mut n: u64` if the function wants to modify its own copy.
```

```hint
`n = if n % 2 == 0 { n / 2 } else { 3 * n + 1 };` uses `if` as an expression. Return `steps` as the last
expression, without a semicolon.
```

```stdin
1
6
7
```

```expected
1: 0
6: 8
7: 16
```

```stdin
27
97
```

```expected hidden
27: 111
97: 118
```

```checks
must fn\s+collatz_steps\s*\(\s*(mut\s+)?n\s*:\s*u64\s*\)\s*->\s*u32 :: Keep the signature fn collatz_steps(n: u64) -> u32.
```
:::

:::exercise Port the pair finder {medium}
Port this C++ program. It finds the first pair of positions `i < j` (smallest `i`, then smallest `j`) whose
values add up to a target, and uses `goto` to leave both loops. Use a **labeled break** instead.

```cpp
#include <iostream>
#include <vector>

int main() {
    long target;
    std::cin >> target;
    std::vector<long> a;
    for (long x; std::cin >> x;) a.push_back(x);
    for (std::size_t i = 0; i < a.size(); ++i) {
        for (std::size_t j = i + 1; j < a.size(); ++j) {
            if (a[i] + a[j] == target) {
                std::cout << i << ' ' << j << '\n';
                goto done;
            }
        }
    }
    std::cout << "none\n";
done:
    return 0;
}
```

**Input:** the target, then the numbers (whitespace-separated). **Output:** `i j` or `none`.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let target = nums[0];
    let a = &nums[1..];
    println!("none {target} {}", a.len());
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let target = nums[0];
    let a = &nums[1..];
    let mut found = None;
    'search: for i in 0..a.len() {
        for j in i + 1..a.len() {
            if a[i] + a[j] == target {
                found = Some((i, j));
                break 'search;
            }
        }
    }
    match found {
        Some((i, j)) => println!("{i} {j}"),
        None => println!("none"),
    }
}
```

```hint
`a` is a slice of the numbers after the target (`&nums[1..]`); index it like a vector. This is a case where
index loops are right: you need two positions at once.
```

```hint
Record the answer in a variable before `break 'label;`, or print it there and use a flag. `Option` and `match`
(previewed in lesson 3) make "found or not" tidy: `let mut found = None;` ... `found = Some((i, j));`.
```

```stdin
9
2 7 11 15
```

```expected
0 1
```

```stdin
10
1 2 3
```

```expected
none
```

```stdin
6
3 1 5 3 3
```

```expected hidden
0 3
```

```stdin
-4
5 -2 -2 1 -5
```

```expected hidden
1 2
```

```checks
must break\s+'\w+ :: Leave both loops with a labeled break.
```
:::

:::exercise Digital root {medium}
The digital root of a non-negative integer is found by summing its decimal digits, then summing the digits of
that sum, and so on, until a single digit remains. `9875 -> 29 -> 11 -> 2`.

Compute it with a `loop` whose `break` carries the result (`let root = loop { ... break value; };`), and print
the chain of intermediate values too.

**Input:** non-negative integers (each fits in `u64`), one per line.
**Output:** for each, the chain joined by ` -> `, e.g. `9875 -> 29 -> 11 -> 2`, then on the same line
` (root 2)`. A single-digit number prints just itself: `7 (root 7)`.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let n: u64 = line.trim().parse().unwrap();
        println!("{n} (root {n})");
    }
}
```

```rust solution
use std::io::Read;

fn digit_sum(mut n: u64) -> u64 {
    let mut s = 0;
    while n > 0 {
        s += n % 10;
        n /= 10;
    }
    s
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let mut n: u64 = line.trim().parse().unwrap();
        print!("{n}");
        let root = loop {
            if n < 10 {
                break n;
            }
            n = digit_sum(n);
            print!(" -> {n}");
        };
        println!(" (root {root})");
    }
}
```

```hint
`print!` prints without a newline, so you can print the chain as you go and finish with `println!`.
```

```stdin
9875
7
```

```expected
9875 -> 29 -> 11 -> 2 (root 2)
7 (root 7)
```

```stdin
0
18446744073709551615
10
```

```expected hidden
0 (root 0)
18446744073709551615 -> 87 -> 15 -> 6 (root 6)
10 -> 1 (root 1)
```

```checks
must let\s+\w+\s*=\s*loop\b :: Compute the root with let root = loop { ... break value; }.
```
:::
