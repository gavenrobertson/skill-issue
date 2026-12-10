---
title: Generics, Bounds and Monomorphization
summary: Generic functions, structs and impl blocks versus templates, why Rust type-checks a generic body once at its definition while C++ checks templates at instantiation, trait bounds and where clauses versus requires clauses, conditional methods, const generics, the turbofish, and what monomorphization costs.
---

Rust generics and C++ templates compile to the same thing: one specialized copy of the code per set of type
arguments (**monomorphization**), with no boxing and no runtime type information. Both are zero-cost
abstractions in the sense that `max::<i32>` is exactly as fast as a hand-written `max_i32`.

Where they differ is *when the compiler checks your code*, and that difference changes how generic code
is written, how errors look, and what generics can express.

## A first generic function

:::compare The largest element
```cpp run
#include <iostream>
#include <string>
#include <vector>

template <typename T>
T largest(const std::vector<T>& v) {
    T best = v[0];
    for (const T& x : v)
        if (x > best) best = x;
    return best;
}

int main() {
    std::cout << largest(std::vector<int>{3, 9, 2}) << '\n';
    std::cout << largest(std::vector<double>{1.5, -2.0}) << '\n';
    std::cout << largest(std::vector<std::string>{"pear", "apple"}) << '\n';
}
```

```output
9
1.5
pear
```

```rust run
fn largest<T: PartialOrd + Clone>(v: &[T]) -> T {
    let mut best = v[0].clone();
    for x in v {
        if *x > best {
            best = x.clone();
        }
    }
    best
}

fn main() {
    println!("{}", largest(&[3, 9, 2]));
    println!("{}", largest(&[1.5, -2.0]));
    println!("{}", largest(&["pear".to_string(), "apple".to_string()]));
}
```

```output
9
1.5
pear
```
:::

The Rust signature carries a **trait bound**: `T: PartialOrd + Clone`. It is the complete list of what the
body may do with a `T`: compare it with `>` (`PartialOrd`) and copy it with `.clone()`. The C++ template
says nothing; the body *is* the specification. That is the core difference.

## Checked at definition versus at instantiation

A C++ template body is only fully checked when it is instantiated. Names that depend on `T` are looked up
later ("two-phase lookup"), so a template can contain code that is wrong for most types and compile happily
as long as nobody instantiates it with one of them:

:::compare Calling a method the type might not have
```cpp run
#include <iostream>
#include <string>
#include <vector>

template <typename T>
std::size_t total_len(const std::vector<T>& v) {
    std::size_t n = 0;
    for (const auto& x : v) n += x.size(); // assumes T has .size()
    return n;
}

int main() {
    std::vector<std::string> words{"ab", "cde"};
    std::cout << total_len(words) << '\n';
}
```

```output
5
```

```rust compile-error
fn total_len<T>(v: &[T]) -> usize {
    let mut n = 0;
    for x in v {
        n += x.len(); // error[E0599]: no method named `len` found for reference `&T`
    }
    n
}

fn main() {
    let words = vec!["ab".to_string(), "cde".to_string()];
    println!("{}", total_len(&words));
}
```
:::

Rust rejects `total_len` **before anyone calls it**: with no bound, `T` supports nothing except being moved
around and dropped. To call `.len()` you must state a bound that provides it, here a small trait:

```rust run
trait HasLen {
    fn len(&self) -> usize;
}

impl HasLen for String {
    fn len(&self) -> usize { self.as_str().len() }
}

impl<T> HasLen for Vec<T> {
    fn len(&self) -> usize { self.as_slice().len() }
}

fn total_len<T: HasLen>(v: &[T]) -> usize {
    v.iter().map(|x| x.len()).sum()
}

fn main() {
    let words = vec!["ab".to_string(), "cde".to_string()];
    let rows = vec![vec![1, 2], vec![3]];
    println!("{} {}", total_len(&words), total_len(&rows));
}
```

```output
5 3
```

The payoff comes when someone uses the function wrongly. In C++ the error is reported *inside* the
template, at the line that failed, after a chain of "required from here" notes. In Rust the error is at the
**call site**, phrased in terms of the contract:

:::compare Calling it with the wrong type
```cpp compile-error
#include <cstddef>
#include <vector>

template <typename T>
std::size_t total_len(const std::vector<T>& v) {
    std::size_t n = 0;
    for (const auto& x : v) n += x.size();
    return n;
}

int main() {
    std::vector<int> v{1, 2};
    return static_cast<int>(total_len(v));
    // error: request for member 'size' in 'x', which is of non-class type 'const int'
    //   (reported inside total_len, "required from here" points back at main)
}
```

```rust compile-error
trait HasLen {
    fn len(&self) -> usize;
}

impl HasLen for String {
    fn len(&self) -> usize { self.as_str().len() }
}

fn total_len<T: HasLen>(v: &[T]) -> usize {
    v.iter().map(|x| x.len()).sum()
}

fn main() {
    let v = vec![1, 2];
    println!("{}", total_len(&v));
    // error[E0277]: the trait bound `{integer}: HasLen` is not satisfied
    //   --> in main, with a note listing the types that DO implement HasLen
}
```
:::

C++20 concepts move C++ closer: with `template <Sized T>` the *caller* gets a clean "constraints not
satisfied" error. But the body of a constrained template is still not checked against the concept: you can
call `x.foo()` inside even if the concept only promises `x.size()`. Rust checks both directions: callers
must satisfy the bounds, and the body may use *only* the bounds.

The cost of this is expressiveness. A C++ template can do anything that happens to compile for the types it
is used with (duck typing at compile time, SFINAE, `if constexpr` on type traits). A Rust generic can only
do what its bounds promise. There is no specialization on stable Rust, no overloading by type, and no
variadic generics; traits are the tool for all of those.

## Bounds, where clauses and requires clauses

Bounds can be written three ways. They mean the same thing:

:::compare Three spellings of the same constraint
```cpp run
#include <concepts>
#include <iostream>
#include <string>

template <typename T>
    requires std::totally_ordered<T> && std::copyable<T>
T clamp_to(T x, T lo, T hi) {
    return x < lo ? lo : (hi < x ? hi : x);
}

template <std::integral T>          // constrained template parameter
T twice(T x) { return 2 * x; }

auto shout(const auto& s) {          // abbreviated function template
    return std::string(s) + "!";
}

int main() {
    std::cout << clamp_to(15, 0, 10) << ' ' << twice(21) << ' ' << shout("hi") << '\n';
}
```

```output
10 42 hi!
```

```rust run
use std::fmt::Display;
use std::ops::Mul;

fn clamp_to<T>(x: T, lo: T, hi: T) -> T
where
    T: PartialOrd + Copy, // a where clause: best for long bounds
{
    if x < lo { lo } else if hi < x { hi } else { x }
}

fn twice<T: Mul<Output = T> + From<u8>>(x: T) -> T { // inline bound
    T::from(2) * x
}

fn shout(s: impl Display) -> String { // impl Trait in argument position
    format!("{s}!")
}

fn main() {
    println!("{} {} {}", clamp_to(15, 0, 10), twice(21), shout("hi"));
}
```

```output
10 42 hi!
```
:::

Notes on the Rust side:

- `where` clauses can also constrain things that aren't type parameters, like `where Vec<T>: Debug` or
  `where T::Item: Display`. They are the closest equivalent of a `requires` clause.
- `impl Display` in argument position is shorthand for an anonymous type parameter, exactly like C++'s
  abbreviated `const auto&` (but with a bound). The caller can't name it with a turbofish.
- Arithmetic is a trait too. `twice` can't write `2 * x` because the literal `2` has no type `T`; it converts
  with `T::from(2)` and multiplies through `Mul<Output = T>`, a bound with an associated type fixed to `T`.
  C++'s `2 * x` just works through implicit conversions, which is also how it silently does the wrong thing
  with `unsigned` and `char`.

## Generic structs, impl blocks and conditional methods

`impl<T> Stack<T>` declares methods for every `T`. A second `impl` block with extra bounds adds methods that
exist *only* when `T` satisfies them. C++20 does the same with a `requires` clause on a member function.

:::compare Methods that exist only for some T
```cpp run
#include <iostream>
#include <string>
#include <vector>

template <typename T>
class Stack {
    std::vector<T> items;
public:
    void push(T x) { items.push_back(std::move(x)); }
    std::size_t size() const { return items.size(); }
    T sum() const requires requires(T a, T b) { a + b; T{}; } {
        T total{};
        for (const T& x : items) total = total + x;
        return total;
    }
};

int main() {
    Stack<int> a;
    a.push(4);
    a.push(5);
    Stack<std::string> b;
    b.push("x");
    std::cout << a.size() << ' ' << a.sum() << ' ' << b.size() << ' ' << b.sum() << '\n';
}
```

```output
2 9 1 x
```

```rust run
use std::ops::Add;

struct Stack<T> {
    items: Vec<T>,
}

impl<T> Stack<T> {
    fn new() -> Self { Stack { items: Vec::new() } }
    fn push(&mut self, x: T) { self.items.push(x); }
    fn size(&self) -> usize { self.items.len() }
}

impl<T: Clone + Default + Add<Output = T>> Stack<T> {
    fn sum(&self) -> T {
        self.items.iter().cloned().fold(T::default(), |acc, x| acc + x)
    }
}

fn main() {
    let mut a = Stack::new();
    a.push(4);
    a.push(5);
    let mut b: Stack<&str> = Stack::new();
    b.push("x");
    println!("{} {} {}", a.size(), a.sum(), b.size());
    // b.sum(); // error[E0599]: the method `sum` exists for struct `Stack<&str>`,
    //          //  but its trait bounds were not satisfied (`&str: Add`)
}
```

```output
2 9 1
```
:::

The C++ `b.sum()` compiles because `std::string` has `+` and a default constructor. In Rust `String +
String` isn't defined (only `String + &str`), so the same call would not compile for `Stack<String>`. Exactly
which types qualify is visible in the bound, not discovered by trying.

You can also write an `impl` for one concrete type, like `impl Stack<f64> { fn mean(&self) -> f64 }`. That's
the nearest thing to a C++ explicit specialization, but it can only **add** methods; it can't replace ones
from the generic `impl`.

## Const generics and the turbofish

Values can be generic parameters too, like C++ non-type template parameters. Arrays `[T; N]` use them:

:::compare A function generic over an array length
```cpp run
#include <array>
#include <cstddef>
#include <iostream>

template <std::size_t N>
int sum(const std::array<int, N>& a) {
    int s = 0;
    for (int x : a) s += x;
    return s;
}

int main() {
    std::cout << sum(std::array<int, 3>{1, 2, 3}) << ' ' << sum(std::array<int, 0>{}) << '\n';
}
```

```output
6 0
```

```rust run
fn sum<const N: usize>(a: [i32; N]) -> i32 {
    a.iter().sum()
}

fn main() {
    println!("{} {}", sum([1, 2, 3]), sum::<0>([]));
}
```

```output
6 0
```
:::

`sum::<0>(...)` is the **turbofish**: explicit generic arguments, the `<...>` of `sum<0>(...)` in C++. Rust
needs `::` before `<` in expressions to avoid parsing ambiguities. You meet it most often in
`"42".parse::<i32>()` and `iter.collect::<Vec<_>>()`, where the result type can't be inferred.

Const generic parameters are currently restricted to integers, `bool` and `char`, and expressions like
`N + 1` in a type are not yet allowed on stable Rust. C++ allows far more.

## What monomorphization costs

Each distinct `T` produces a separate copy of the function, in both languages. `std::any::type_name` shows
which copies exist:

```rust run
use std::fmt::Display;

fn show<T: Display>(x: T) -> String {
    format!("{} as {}", x, std::any::type_name::<T>())
}

fn main() {
    println!("{}", show(1));
    println!("{}", show(2));      // same instantiation as the line above
    println!("{}", show(2.5));
    println!("{}", show("hi"));
    println!("{}", show('c'));
}
```

```output
1 as i32
2 as i32
2.5 as f64
hi as &str
c as char
```

Four instantiations: `show::<i32>`, `show::<f64>`, `show::<&str>`, `show::<char>`. Like templates, that
means fast code and bigger binaries and compile times. The usual fixes are the same as in C++ too: keep the
generic part thin and move the bulk into a non-generic inner function, or switch to dynamic dispatch
(`&dyn Display`, next lesson) where the speed doesn't matter.

One thing Rust does *not* need is the "templates must live in headers" rule. Generic functions are stored in
a crate's metadata and instantiated in the crate that uses them, so there is no separate declaration and
definition, and no `extern template`.

:::quiz
When is the body of `fn f<T: Clone>(x: &T) -> T { ... }` type-checked?

- [ ] Each time it is called with a new `T`, like a C++ template
- [x] Once, at its definition, using only what `T: Clone` provides
- [ ] Only when the program is linked
- [ ] Never: generic code is checked at run time

Rust checks generic code once, against its bounds. An instantiation can never fail to compile if the caller
satisfied the bounds. C++ checks a template's dependent code at each instantiation.
:::

:::quiz
A program calls `fn show<T: Display>(x: T)` as `show(1)`, `show(7)`, `show(1u8)`, `show("a")` and
`show(String::new())`. How many copies of `show` are compiled?

- [ ] 1
- [ ] 3
- [x] 4
- [ ] 5

`show::<i32>` (both `1` and `7`), `show::<u8>`, `show::<&str>` and `show::<String>`: one per distinct type
argument, as with templates.
:::

:::exercise Generic min and max {easy}
Write `fn min_max<T: PartialOrd + Copy>(xs: &[T]) -> Option<(T, T)>` that returns the smallest and largest
element, or `None` for an empty slice. Use it twice: on integers and on words.

**Input:** two lines. The first has zero or more integers, the second zero or more words (either line may be
empty).
**Output:** `ints: MIN MAX` and `words: MIN MAX`, printing `empty` instead of `MIN MAX` when there are none.
Words compare alphabetically (byte order).

```rust starter
use std::io::{self, Read};

// TODO: fn min_max<T: PartialOrd + Copy>(xs: &[T]) -> Option<(T, T)>

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let ints: Vec<i64> = lines.next().unwrap_or("").split_whitespace().map(|w| w.parse().unwrap()).collect();
    let words: Vec<&str> = lines.next().unwrap_or("").split_whitespace().collect();
    println!("ints: {}", ints.len());
    println!("words: {}", words.len());
}
```

```rust solution
use std::fmt::Display;
use std::io::{self, Read};

fn min_max<T: PartialOrd + Copy>(xs: &[T]) -> Option<(T, T)> {
    let first = *xs.first()?;
    let mut lo = first;
    let mut hi = first;
    for &x in xs {
        if x < lo {
            lo = x;
        }
        if x > hi {
            hi = x;
        }
    }
    Some((lo, hi))
}

fn render<T: Display>(r: Option<(T, T)>) -> String {
    match r {
        Some((a, b)) => format!("{a} {b}"),
        None => "empty".to_string(),
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let ints: Vec<i64> = lines.next().unwrap_or("").split_whitespace().map(|w| w.parse().unwrap()).collect();
    let words: Vec<&str> = lines.next().unwrap_or("").split_whitespace().collect();
    println!("ints: {}", render(min_max(&ints)));
    println!("words: {}", render(min_max(&words)));
}
```

```hint
`xs.first()?` returns early with `None` for an empty slice. `for &x in xs` copies each element out (that's
why `Copy` is in the bound).
```

```stdin
4 -2 9 0
pear apple zebra
```

```expected
ints: -2 9
words: apple zebra
```

```stdin

solo
```

```expected hidden
ints: empty
words: solo solo
```

```checks
must fn\s+min_max\s*< :: Write min_max as a generic function.
```
:::

:::exercise Port a constrained template {medium}
Port these two constrained C++ templates to Rust generics. Write the bounds of `top_k` in a **where clause**.

```cpp
template <typename T>
    requires std::totally_ordered<T> && std::copyable<T>
std::vector<T> top_k(std::vector<T> v, std::size_t k) {
    std::sort(v.begin(), v.end(), std::greater<>{});
    if (v.size() > k) v.resize(k);
    return v;
}

template <typename T>
    requires requires(std::ostream& os, const T& t) { os << t; }
std::string join(const std::vector<T>& v, const std::string& sep) {
    std::ostringstream out;
    for (std::size_t i = 0; i < v.size(); ++i) out << (i ? sep : "") << v[i];
    return out.str();
}
```

**Input:** line 1 is `k`; line 2 is integers; line 3 is words (lines 2 and 3 may be empty).
**Output:** `top ints: ...` and `top words: ...`, the `k` largest values in descending order joined with
`, `. Nothing follows the colon and space if the list is empty.

```rust starter
use std::io::{self, Read};

// TODO: fn top_k<T>(v: Vec<T>, k: usize) -> Vec<T> where ...
// TODO: fn join<T: ...>(v: &[T], sep: &str) -> String

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let k: usize = lines.next().unwrap().trim().parse().unwrap();
    let ints: Vec<i64> = lines.next().unwrap_or("").split_whitespace().map(|w| w.parse().unwrap()).collect();
    let words: Vec<String> = lines.next().unwrap_or("").split_whitespace().map(String::from).collect();
    println!("{k} {} {}", ints.len(), words.len());
}
```

```rust solution
use std::fmt::Display;
use std::io::{self, Read};

fn top_k<T>(mut v: Vec<T>, k: usize) -> Vec<T>
where
    T: Ord,
{
    v.sort_by(|a, b| b.cmp(a));
    v.truncate(k);
    v
}

fn join<T: Display>(v: &[T], sep: &str) -> String {
    let mut out = String::new();
    for (i, x) in v.iter().enumerate() {
        if i > 0 {
            out.push_str(sep);
        }
        out.push_str(&x.to_string());
    }
    out
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let k: usize = lines.next().unwrap().trim().parse().unwrap();
    let ints: Vec<i64> = lines.next().unwrap_or("").split_whitespace().map(|w| w.parse().unwrap()).collect();
    let words: Vec<String> = lines.next().unwrap_or("").split_whitespace().map(String::from).collect();
    println!("top ints: {}", join(&top_k(ints, k), ", "));
    println!("top words: {}", join(&top_k(words, k), ", "));
}
```

```hint
`std::totally_ordered` corresponds to `Ord`. The C++ version needs `copyable` because it takes the vector by
value and copies elements around; Rust takes the `Vec` by value and only moves, so `Ord` alone is enough.
```

```hint
`v.sort_by(|a, b| b.cmp(a))` sorts descending; `v.truncate(k)` is `resize` that only shrinks.
```

```stdin
2
5 1 9 3
kiwi apple fig
```

```expected
top ints: 9, 5
top words: kiwi, fig
```

```stdin
10
3 3 -1

```

```expected hidden
top ints: 3, 3, -1
top words:
```

```checks
must \bwhere\b :: Put top_k's bounds in a where clause.
must fn\s+top_k\s*<\s*T :: top_k must be generic over T.
```
:::

:::exercise Two stacks, one generic type {hard}
Write a generic `Stack<T>` with `push`, `pop -> Option<T>`, `peek -> Option<&T>` and `len`. Add methods in
**bounded impl blocks**:

- `fn render(&self) -> String` when `T: Display`: the items bottom to top inside brackets, like `[1 2 3]`
  (`[]` when empty);
- `fn total(&self) -> T` when `T: Copy + Default + Add<Output = T>`: the sum (the default for an empty stack).

Run two stacks: `Stack<i64>` addressed as `i` and `Stack<String>` addressed as `s`.

**Input:** commands, one per line: `i push N`, `s push WORD`, `i pop`, `s pop`, `i peek`, `s peek`, `i show`,
`s show`, `i total`.
**Output:**
- `push`: nothing.
- `pop`: `popped X`, or `empty` if there is nothing to pop.
- `peek`: `top X`, or `empty`.
- `show`: `render()` followed by ` (len N)`.
- `i total`: `total X`.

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
use std::fmt::Display;
use std::io::{self, Read};
use std::ops::Add;

struct Stack<T> {
    items: Vec<T>,
}

impl<T> Stack<T> {
    fn new() -> Self { Stack { items: Vec::new() } }
    fn push(&mut self, x: T) { self.items.push(x); }
    fn pop(&mut self) -> Option<T> { self.items.pop() }
    fn peek(&self) -> Option<&T> { self.items.last() }
    fn len(&self) -> usize { self.items.len() }
}

impl<T: Display> Stack<T> {
    fn render(&self) -> String {
        let parts: Vec<String> = self.items.iter().map(|x| x.to_string()).collect();
        format!("[{}]", parts.join(" "))
    }
}

impl<T: Copy + Default + Add<Output = T>> Stack<T> {
    fn total(&self) -> T {
        self.items.iter().fold(T::default(), |acc, &x| acc + x)
    }
}

fn common<T: Display>(st: &mut Stack<T>, cmd: &str) {
    match cmd {
        "pop" => match st.pop() {
            Some(x) => println!("popped {x}"),
            None => println!("empty"),
        },
        "peek" => match st.peek() {
            Some(x) => println!("top {x}"),
            None => println!("empty"),
        },
        "show" => println!("{} (len {})", st.render(), st.len()),
        _ => {}
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut ints: Stack<i64> = Stack::new();
    let mut strs: Stack<String> = Stack::new();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["i", "push", n] => ints.push(n.parse().unwrap()),
            ["s", "push", w] => strs.push(w.to_string()),
            ["i", "total"] => println!("total {}", ints.total()),
            ["i", cmd] => common(&mut ints, cmd),
            ["s", cmd] => common(&mut strs, cmd),
            _ => {}
        }
    }
}
```

```hint
Three impl blocks: `impl<T> Stack<T>`, `impl<T: Display> Stack<T>` and
`impl<T: Copy + Default + Add<Output = T>> Stack<T>`. `Stack<String>` gets `render` but not `total`.
```

```hint
A generic helper `fn common<T: Display>(st: &mut Stack<T>, cmd: &str)` handles `pop`, `peek` and `show` for
both stacks, so you write that logic once.
```

```stdin
i push 3
i push 4
s push hi
s push there
i show
s show
i total
s pop
i peek
s show
```

```expected
[3 4] (len 2)
[hi there] (len 2)
total 7
popped there
top 4
[hi] (len 1)
```

```stdin
i total
i show
i pop
s peek
s pop
s show
```

```expected hidden
total 0
[] (len 0)
empty
empty
empty
[] (len 0)
```

```stdin
i push -5
i push 5
i push 10
i pop
i total
s push a
s push b
s push c
s pop
s pop
s peek
```

```expected hidden
popped 10
total 0
popped c
popped b
top a
```

```checks
must impl\s*<\s*T\s*:\s*Display\s*>\s*Stack\s*<\s*T\s*> :: Put render in an `impl<T: Display> Stack<T>` block.
must struct\s+Stack\s*<\s*T\s*> :: Define one generic Stack<T>.
```
:::
