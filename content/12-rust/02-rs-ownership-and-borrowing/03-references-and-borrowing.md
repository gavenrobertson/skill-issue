---
title: References and Borrowing
summary: Shared references & and mutable references &mut versus const T& and T&, borrows that are visible at the call site, auto-deref, the rule of one writer or many readers, errors E0499, E0502 and E0506 and the C++ bugs they prevent (aliasing surprises and iterator invalidation), and non-lexical lifetimes.
---

Moving ownership into every function and back out again (as in the last lesson's exercises) works, but it's
clumsy. Most functions only need to **look at** a value, or modify it in place. For that, Rust has
references, and creating a reference is called **borrowing**.

## Shared references: &T

:::compare Passing by const reference
```cpp run
#include <iostream>
#include <string>

std::size_t count_vowels(const std::string& s) {
    std::size_t n = 0;
    for (char c : s) n += (c == 'a' || c == 'e' || c == 'i' || c == 'o' || c == 'u');
    return n;
}

int main() {
    std::string word = "borrowing";
    std::cout << count_vowels(word) << '\n'; // nothing at the call site says "reference"
    std::cout << word << '\n';
}
```

```output
3
borrowing
```

```rust run
fn count_vowels(s: &String) -> usize {
    let mut n = 0;
    for c in s.chars() {
        if "aeiou".contains(c) {
            n += 1;
        }
    }
    n
}

fn main() {
    let word = String::from("borrowing");
    println!("{}", count_vowels(&word)); // &word: lend it, keep ownership
    println!("{word}");
}
```

```output
3
borrowing
```
:::

`&word` creates a **shared reference** of type `&String`. The function can read through it but not modify,
and when it returns, the borrow is over and `main` still owns `word`. The main visible difference from C++:
**the `&` appears at the call site**. In C++, `f(word)` might copy, might take a const reference, might take a
mutable reference; you have to look at the declaration. In Rust, `f(word)` moves (or copies), `f(&word)` lends
read-only, `f(&mut word)` lends for writing.

(Taking `&String` is fine for now; the next lesson shows why `&str` is the better parameter type.)

## Mutable references: &mut T

:::compare Modifying through a reference
```cpp run
#include <cctype>
#include <iostream>
#include <string>

void shout(std::string& s) {
    for (char& c : s) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    s += '!';
}

int main() {
    std::string msg = "hey";
    shout(msg);
    std::cout << msg << '\n';
}
```

```output
HEY!
```

```rust run
fn shout(s: &mut String) {
    s.make_ascii_uppercase();
    s.push('!');
}

fn main() {
    let mut msg = String::from("hey");
    shout(&mut msg);
    println!("{msg}");
}
```

```output
HEY!
```
:::

To lend mutably you need a mutable binding (`let mut msg`) and an explicit `&mut msg`. The reader of `main`
can see that `shout` may change `msg`.

## Using references: auto-deref

A reference is a pointer that the compiler guarantees is non-null, aligned, and pointing at a live value.
Syntax-wise it's in between C++ pointers and references:

```rust run
fn main() {
    let mut x = 10;
    let r = &mut x;
    *r += 5;              // explicit * to reach the value, like a pointer
    let s = String::from("abc");
    let rs = &s;
    println!("{}", rs.len()); // method calls auto-deref: no -> operator in Rust
    println!("{x} {rs}");     // printing a reference prints the value
    let a = 3;
    let b = 3;
    println!("{}", &a == &b); // comparing references compares the values
}
```

```output
3
15 abc
true
```

- `*r` dereferences explicitly, as for a C++ pointer.
- `.` auto-dereferences as many levels as needed, so there's no `->`.
- Operators like `==` and `{}` formatting work through references.
- A `let` binding holding a reference can be re-pointed (`r = &other;` if `r` is `let mut`), like a pointer and
  unlike a C++ reference.

## The borrowing rules

At any point in the program, for any value, you may have **either**:

- any number of shared references `&T`, **or**
- exactly one mutable reference `&mut T`,

and every reference must point at a live value. **Many readers or one writer**: that's the whole rule. The
compiler enforces it with the **borrow checker**, and each way of breaking it has an error code.

### E0499: two mutable borrows

:::compare Two writers to one value
```cpp run
#include <iostream>

void add_twice(int& a, int& b) {
    a += 1;
    b += a; // if a and b alias, this reads the a we just changed
}

int main() {
    int x = 1, y = 1;
    add_twice(x, y);
    int z = 1;
    add_twice(z, z); // legal, and computes something different
    std::cout << y << ' ' << z << '\n';
}
```

```output
3 4
```

```rust compile-error
fn add_twice(a: &mut i32, b: &mut i32) {
    *a += 1;
    *b += *a;
}

fn main() {
    let mut z = 1;
    add_twice(&mut z, &mut z); // error[E0499]: cannot borrow `z` as mutable more than once at a time
    println!("{z}");
}
```
:::

In C++, a function taking two references must consider that they might **alias** (refer to the same object),
which causes subtle bugs (self-assignment in `operator=`, `std::copy` with overlapping ranges) and stops the
optimizer from keeping values in registers. In Rust, two `&mut` can never alias, so neither the author nor the
optimizer has to worry about it. (`rustc` passes this fact to LLVM as `noalias`, the same thing C's `restrict`
promises, but checked.)

### E0502: reading while someone writes (iterator invalidation)

This is the most common C++ bug the borrow checker catches:

:::compare Growing a vector while iterating it
```cpp
#include <iostream>
#include <vector>

int main() {
    std::vector<int> v{1, 2, 3, 4};
    for (int x : v) {
        if (x % 2 == 0) v.push_back(x * 10); // may reallocate: the loop's iterators dangle
    }
    std::cout << v.size() << '\n'; // undefined behavior above
}
```

```rust compile-error
fn main() {
    let mut v = vec![1, 2, 3, 4];
    for x in &v {
        if x % 2 == 0 {
            v.push(x * 10); // error[E0502]: cannot borrow `v` as mutable because it is also borrowed as immutable
        }
    }
    println!("{}", v.len());
}
```
:::

The range-`for` holds iterators (pointers) into the vector's buffer. `push_back` may reallocate, freeing that
buffer, and the next `++it` reads freed memory. Whether it "works" depends on the capacity, so it can pass every
test and fail in production. In Rust, `for x in &v` holds a shared borrow of `v` for the whole loop, and
`v.push` needs a mutable borrow: the error points at both and the program never compiles.

The same thing in its smallest form:

```rust compile-error
fn main() {
    let mut v = vec![1, 2, 3];
    let first = &v[0];  // shared borrow of v
    v.push(4);          // error[E0502]: mutable borrow while `first` is alive
    println!("{first}");
}
```

In C++, `int& first = v[0]; v.push_back(4);` leaves `first` dangling if the push reallocates. The fix in both
languages is the same: don't hold a reference across a mutation. Copy the value (`let first = v[0];`, since
`i32` is `Copy`), or collect the changes and apply them after the loop:

```rust run
fn main() {
    let mut v = vec![1, 2, 3, 4];
    let mut extra = Vec::new();
    for x in &v {
        if x % 2 == 0 {
            extra.push(x * 10);
        }
    }
    v.extend(extra); // the shared borrow ended with the loop
    println!("{:?}", v);
}
```

```output
[1, 2, 3, 4, 20, 40]
```

### E0506: assigning to something that's borrowed

```rust compile-error
fn main() {
    let mut level = 1;
    let r = &level;
    level = 2; // error[E0506]: cannot assign to `level` because it is borrowed
    println!("{r}");
}
```

While a shared borrow is alive, the value must not change under the reader's feet. In C++ a `const int&` only
promises that **you** won't modify through it; someone else can change the value at any time. Rust's `&T` means
the value is **frozen** for as long as the reference lives.

## Non-lexical lifetimes

How long does a borrow last? Not to the end of the scope, but until the **last use** of the reference. This is
called non-lexical lifetimes (NLL), and it makes the rules much less annoying than they sound:

```rust run
fn main() {
    let mut scores = vec![10, 20, 30];
    let first = &scores[0];
    println!("first is {first}"); // last use of `first`: the borrow ends here
    scores.push(40);              // fine: no live shared borrow
    let total: i32 = scores.iter().sum();
    println!("total {total}");
}
```

```output
first is 10
total 100
```

Move `println!("first is {first}")` below the `push` and it becomes E0502. The borrow checker cares about
which references are **still going to be used**, not where they were declared.

A related convenience is two-phase borrows: `v.push(v.len());` compiles even though `push` borrows `v`
mutably, because the argument `v.len()` is evaluated before the mutable borrow is activated.

## Borrowing parts of a value

The rules apply per **place**, so disjoint fields of a struct can be borrowed independently:

```rust run
struct Stats {
    count: u32,
    names: Vec<String>,
}

fn main() {
    let mut s = Stats { count: 0, names: vec!["a".to_string(), "b".to_string()] };
    let names = &s.names;    // shared borrow of one field
    let count = &mut s.count; // mutable borrow of another field: fine
    *count += names.len() as u32;
    println!("{}", s.count);
}
```

```output
2
```

What doesn't work is going through a method that borrows the **whole** struct while one field is borrowed,
because the signature `fn f(&mut self)` says "all of it". That's a common source of borrow errors once you
write methods (Module 3).

:::quiz
Which line is the first compile error?

```rust
fn main() {
    let mut v = vec![1, 2, 3];
    let a = &v;          // 3
    let b = &v;          // 4
    println!("{a:?} {b:?}");
    let c = &mut v;      // 6
    c.push(4);           // 7
    println!("{a:?}");   // 8
}
```

- [ ] line 4
- [x] line 6
- [ ] line 7
- [ ] line 8

Two shared borrows are fine. At line 6 a mutable borrow starts while `a` is still alive (it's used again on
line 8), so line 6 is E0502. Without line 8, the program compiles: thanks to NLL, `a` and `b` would be dead after
the first `println!`.
:::

:::quiz
`for x in &v { if cond { v.push(..) } }` is rejected with E0502. Which C++ bug does that prevent?

- [ ] Use after move
- [x] Iterator invalidation: reallocation frees the buffer the loop is reading
- [ ] Signed overflow
- [ ] Double free

`push_back` during a range-`for` may reallocate and leave the loop's iterators dangling. Rust sees a mutable
borrow of `v` while the loop holds a shared one.
:::

:::exercise Borrow to summarize {easy}
Write `fn summarize(v: &Vec<i64>) -> (i64, i64, i64)` returning the minimum, maximum and sum of a
**non-empty** vector. `main` calls it with a borrow and then still uses the vector.

**Input:** integers. **Output:** `min MIN max MAX sum SUM`, then `count N` (the starter prints this part).

```rust starter
use std::io::Read;

fn summarize(v: &Vec<i64>) -> (i64, i64, i64) {
    (v[0], v[0], v[0])
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let (min, max, sum) = summarize(&nums);
    println!("min {min} max {max} sum {sum}");
    println!("count {}", nums.len());
}
```

```rust solution
use std::io::Read;

fn summarize(v: &Vec<i64>) -> (i64, i64, i64) {
    let mut min = v[0];
    let mut max = v[0];
    let mut sum = 0;
    for &x in v {
        min = min.min(x);
        max = max.max(x);
        sum += x;
    }
    (min, max, sum)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let (min, max, sum) = summarize(&nums);
    println!("min {min} max {max} sum {sum}");
    println!("count {}", nums.len());
}
```

```hint
`for &x in v` iterates over the borrowed vector and copies each `i64` out of its reference (the `&x` pattern
matches `&i64` and binds `x: i64`). `for x in v` also works, with `*x` where you need the value.
```

```stdin
4 -2 9 1
```

```expected
min -2 max 9 sum 12
count 4
```

```stdin
7
```

```expected hidden
min 7 max 7 sum 7
count 1
```

```checks
must fn\s+summarize\s*\(\s*v\s*:\s*&Vec<i64>\s*\) :: Keep the signature: summarize borrows the vector.
```
:::

:::exercise Modify in place {medium}
Write two functions that modify a vector through a `&mut` borrow:

- `fn shift_to_zero(v: &mut Vec<i64>)`: subtract the minimum from every element (so the smallest becomes 0);
  do nothing for an empty vector.
- `fn cap(v: &mut Vec<i64>, limit: i64)`: replace every element greater than `limit` with `limit`.

**Input:** the first token is `limit`, the rest are the numbers. **Output:** the vector (`{:?}`) after
`shift_to_zero`, then after `cap`.

```rust starter
use std::io::Read;

fn shift_to_zero(v: &mut Vec<i64>) {
    let _ = v;
}

fn cap(v: &mut Vec<i64>, limit: i64) {
    let _ = (v, limit);
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut nums: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let limit = nums.remove(0);
    shift_to_zero(&mut nums);
    println!("{:?}", nums);
    cap(&mut nums, limit);
    println!("{:?}", nums);
}
```

```rust solution
use std::io::Read;

fn shift_to_zero(v: &mut Vec<i64>) {
    if v.is_empty() {
        return;
    }
    let mut min = v[0];
    for &x in v.iter() {
        min = min.min(x);
    }
    for x in v.iter_mut() {
        *x -= min;
    }
}

fn cap(v: &mut Vec<i64>, limit: i64) {
    for x in v {
        if *x > limit {
            *x = limit;
        }
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut nums: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let limit = nums.remove(0);
    shift_to_zero(&mut nums);
    println!("{:?}", nums);
    cap(&mut nums, limit);
    println!("{:?}", nums);
}
```

```hint
`for x in v.iter_mut()` (or `for x in v` when `v` is a `&mut Vec`) gives `x: &mut i64`; assign with `*x = ...`.
```

```hint
Find the minimum in a first loop, then subtract it in a second loop. Holding `min` as a plain `i64` copy (not a
reference into the vector) is what lets the second loop borrow mutably.
```

```stdin
5
10 3 7 12
```

```expected
[7, 0, 4, 9]
[5, 0, 4, 5]
```

```stdin
0
-4 -4 -1
```

```expected hidden
[0, 0, 3]
[0, 0, 0]
```

```stdin
100
```

```expected hidden
[]
[]
```

```checks
must &mut\s+Vec<i64> :: Take the vector as &mut Vec<i64>.
```
:::

:::exercise Fix the iterator invalidation {medium}
In C++ this compiles and is undefined behavior:

```cpp
for (long x : v) {
    if (x % 2 == 0) v.push_back(x / 2);
}
```

The Rust starter is the direct translation and doesn't compile. Make it work: for each element of the
**original** vector, in order, if it's even, append its half to the end. New elements are not processed
again. Print the final vector with `{:?}`.

```rust starter broken
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut v: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    for x in &v {
        if x % 2 == 0 {
            v.push(x / 2);
        }
    }
    println!("{:?}", v);
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut v: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let mut halves = Vec::new();
    for x in &v {
        if x % 2 == 0 {
            halves.push(x / 2);
        }
    }
    v.extend(halves);
    println!("{:?}", v);
}
```

```hint
Collect the new elements in a second vector while you read `v`, then append them with `v.extend(...)` after the
loop, when the shared borrow is over.
```

```hint
An index loop `for i in 0..n` with `n = v.len()` taken before the loop also works, because `v[i]` copies the
`i64` out and no borrow is held across the `push`.
```

```stdin
1 2 3 4
```

```expected
[1, 2, 3, 4, 1, 2]
```

```stdin
8 -6 0
```

```expected hidden
[8, -6, 0, 4, -3, 0]
```

```stdin
5 7
```

```expected hidden
[5, 7]
```
:::
