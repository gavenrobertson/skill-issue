---
title: Iterators and Adapters
summary: The Iterator trait and its one required method, lazy adapters (map, filter, enumerate, zip, chain, flat_map, take_while, skip, step_by, rev, windows, chunks, peekable, scan) versus C++20 ranges and views, consumers (fold, sum, collect, any, position, max_by_key) versus <algorithm>, collect and FromIterator, and iter versus iter_mut versus into_iter.
---

A C++ iterator is a *position*: a pair of them delimits a range, and algorithms take begin/end pairs (or,
since C++20, a range). A Rust iterator is a *stream*: an object you repeatedly ask for the next item until it
says there are none. The whole protocol is one trait with one required method:

```rust
trait Iterator {
    type Item;
    fn next(&mut self) -> Option<Self::Item>;
    // ...and about 75 provided methods built on next(): map, filter, sum, collect, ...
}
```

`None` replaces the comparison with `end()`, so there is no way to dereference a past-the-end iterator or to
mix up iterators from two containers. A `for` loop is sugar for calling `next()` until `None`.

## Lazy pipelines: adapters versus views

Adapters like `map` and `filter` wrap an iterator in another iterator and do nothing until something
consumes the result. C++20 views behave the same way:

:::compare Sum of the squares of the even numbers
```cpp run
#include <iostream>
#include <numeric>
#include <ranges>
#include <vector>

int main() {
    std::vector<int> v{1, 2, 3, 4, 5, 6};
    auto evens_squared = v
        | std::views::filter([](int x) { return x % 2 == 0; })
        | std::views::transform([](int x) { return x * x; });
    int sum = std::accumulate(evens_squared.begin(), evens_squared.end(), 0);
    std::cout << sum << '\n';
}
```

```output
56
```

```rust run
fn main() {
    let v = vec![1, 2, 3, 4, 5, 6];
    let sum: i32 = v
        .iter()
        .filter(|&&x| x % 2 == 0)
        .map(|&x| x * x)
        .sum();
    println!("{sum}");
}
```

```output
56
```
:::

`v.iter()` yields `&i32`; `filter`'s closure receives a reference *to the item*, hence `&&x` in the
pattern. (You could also write `.filter(|x| **x % 2 == 0)`, or start with `.copied()` to get plain `i32`s.)

### Evaluation order

Both are lazy and process one element at a time through the whole pipeline. But the details differ at the
end of a `take`:

:::compare Who does how much work?
```cpp run
#include <iostream>
#include <ranges>
#include <vector>

int main() {
    std::vector<int> v{1, 2, 3, 4, 5, 6};
    auto r = v
        | std::views::filter([](int x) { std::cout << "check " << x << '\n'; return x % 2 == 0; })
        | std::views::transform([](int x) { std::cout << "square " << x << '\n'; return x * x; })
        | std::views::take(2);
    std::cout << "built\n";
    for (int y : r) std::cout << "use " << y << '\n';
}
```

```output
built
check 1
check 2
square 2
use 4
check 3
check 4
square 4
use 16
check 5
check 6
```

```rust run
fn main() {
    let v = vec![1, 2, 3, 4, 5, 6];
    let r = v
        .iter()
        .filter(|&&x| { println!("check {x}"); x % 2 == 0 })
        .map(|&x| { println!("square {x}"); x * x })
        .take(2);
    println!("built");
    for y in r {
        println!("use {y}");
    }
}
```

```output
built
check 1
check 2
square 2
use 4
check 3
check 4
square 4
use 16
```
:::

After the second element, the C++ loop still increments the iterator (`take` counts down *after* `++`), so
the filter goes on searching for an even number it will never use. A Rust `Take` simply stops calling
`next()` on its inner iterator once its count reaches zero. With an expensive predicate, or an infinite input
where no further match exists, that difference matters.

Laziness also means a pipeline with no consumer does nothing at all. Rust warns about it: iterator adapters
are marked `#[must_use]`, so `v.iter().map(|x| println!("{x}"));` gets "unused `Map` that must be used ...
iterators are lazy and do nothing unless consumed". (Use `for` or `for_each` for side effects.)

## The adapter catalog

| Rust | C++20/23 | What it does |
| --- | --- | --- |
| `map(f)` | `views::transform` | apply `f` |
| `filter(p)`, `filter_map(f)` | `views::filter` (+ transform) | keep matches; map-and-filter in one step via `Option` |
| `enumerate()` | `views::enumerate` (C++23) | `(index, item)` pairs |
| `zip(other)` | `views::zip` (C++23) | pairs, stops at the shorter |
| `chain(other)` | `views::concat` (C++26) | one after the other |
| `flat_map(f)`, `flatten()` | `views::transform` + `views::join` | map to iterables and concatenate |
| `take(n)`, `skip(n)` | `views::take`, `views::drop` | prefix, suffix |
| `take_while(p)`, `skip_while(p)` | `views::take_while`, `views::drop_while` | prefix while a predicate holds |
| `step_by(k)` | `views::stride` (C++23) | every k-th element |
| `rev()` | `views::reverse` | backwards (needs a double-ended iterator) |
| `peekable()` | none | look at the next item without consuming it |
| `scan(state, f)` | none (`std::inclusive_scan` is eager) | running state, like a lazy prefix sum |
| `inspect(f)` | none | look at items as they pass (debugging) |
| `slice.windows(k)` | `views::slide` (C++23) | overlapping windows of k |
| `slice.chunks(k)` | `views::chunk` (C++23) | non-overlapping chunks of up to k |

Several appear below. Ranges in Rust (`0..n`, `0..=n`, `(0..).step_by(3)`) are iterators themselves, so
`views::iota` needs no counterpart.

```rust run
fn main() {
    let v = [3, 1, 4, 1, 5, 9, 2, 6];

    let pairs: Vec<(usize, i32)> = v.iter().copied().enumerate().filter(|&(i, _)| i % 3 == 0).collect();
    println!("{pairs:?}");

    let rising = v.windows(2).filter(|w| w[1] > w[0]).count();
    println!("rising steps: {rising}");

    let sums: Vec<i32> = v.chunks(3).map(|c| c.iter().sum()).collect();
    println!("chunk sums: {sums:?}");

    let running: Vec<i32> = v.iter().scan(0, |acc, &x| { *acc += x; Some(*acc) }).collect();
    println!("prefix sums: {running:?}");

    let head: Vec<i32> = v.iter().copied().take_while(|&x| x < 5).collect();
    let tail: Vec<i32> = v.iter().copied().skip_while(|&x| x < 5).step_by(2).collect();
    println!("{head:?} {tail:?}");

    let words = ["ab", "cde"];
    let letters: String = words.iter().flat_map(|w| w.chars().rev()).chain("!".chars()).collect();
    println!("{letters}");
}
```

```output
[(0, 3), (3, 1), (6, 2)]
rising steps: 4
chunk sums: [8, 15, 8]
prefix sums: [3, 4, 8, 9, 14, 23, 25, 31]
[3, 1, 4, 1] [5, 2]
baedc!
```

`peekable()` gives `peek()`, which is what hand-written tokenizers need: decide based on the next character
without consuming it.

```rust run
fn main() {
    let src = "12+345-6";
    let mut it = src.chars().peekable();
    let mut tokens = Vec::new();
    while let Some(c) = it.next() {
        if c.is_ascii_digit() {
            let mut n = c.to_digit(10).unwrap();
            while let Some(d) = it.peek().and_then(|d| d.to_digit(10)) {
                n = n * 10 + d;
                it.next();
            }
            tokens.push(n.to_string());
        } else {
            tokens.push(c.to_string());
        }
    }
    println!("{tokens:?}");
}
```

```output
["12", "+", "345", "-", "6"]
```

## Consumers versus <algorithm>

Consumers drive the iterator and produce a value. Most `<algorithm>` functions have one:

:::compare Common algorithms
```cpp run
#include <algorithm>
#include <iostream>
#include <numeric>
#include <string>
#include <vector>

int main() {
    std::vector<int> v{4, -2, 7, 0, 7, 3};
    std::cout << std::accumulate(v.begin(), v.end(), 0) << ' '
              << std::count_if(v.begin(), v.end(), [](int x) { return x > 0; }) << ' '
              << std::any_of(v.begin(), v.end(), [](int x) { return x < 0; }) << ' '
              << (std::find(v.begin(), v.end(), 7) - v.begin()) << ' '
              << *std::max_element(v.begin(), v.end()) << ' '
              << (std::max_element(v.begin(), v.end()) - v.begin()) << '\n';
    std::vector<std::string> w{"kiwi", "fig", "banana"};
    auto longest = std::max_element(w.begin(), w.end(),
        [](const auto& a, const auto& b) { return a.size() < b.size(); });
    std::cout << *longest << ' '
              << std::inner_product(v.begin(), v.begin() + 3, v.begin() + 3, 0) << '\n';
}
```

```output
19 4 1 2 7 2
banana 7
```

```rust run
fn main() {
    let v = vec![4, -2, 7, 0, 7, 3];
    println!(
        "{} {} {} {:?} {:?} {:?}",
        v.iter().sum::<i32>(),
        v.iter().filter(|&&x| x > 0).count(),
        v.iter().any(|&x| x < 0),
        v.iter().position(|&x| x == 7),
        v.iter().max(),
        v.iter().enumerate().max_by_key(|&(_, x)| x).map(|(i, _)| i),
    );
    let w = ["kiwi", "fig", "banana"];
    let longest = w.iter().max_by_key(|s| s.len());
    let dot: i32 = v[..3].iter().zip(&v[3..]).map(|(a, b)| a * b).sum();
    println!("{:?} {}", longest, dot);
}
```

```output
19 4 true Some(2) Some(7) Some(4)
Some("banana") 7
```
:::

Spot the difference in the last number of the first line: `std::max_element` returns the **first** maximum
(index 2), while Rust's `max`, `max_by` and `max_by_key` return the **last** one (index 4). (`min*` return the
first minimum in both.) It's documented, but it bites everyone once. And every Rust consumer that might have
no answer returns an `Option`, where C++ returns `end()`, which you must remember to check.

Other consumers: `fold(init, f)` (C++23 `ranges::fold_left`), `product`, `min_by`, `find`, `find_map`,
`all`, `last`, `nth`, `count`, `partition`, `unzip`, `for_each`, `try_fold`, `eq`, `cmp`, `is_sorted`.

## collect and FromIterator

`collect()` builds any collection that implements `FromIterator`, chosen by the type you ask for. It's
C++23's `ranges::to`, but it can also build `String`s, maps and even `Result`s:

```rust run
use std::collections::{BTreeMap, BTreeSet};

fn main() {
    let words = ["pear", "fig", "pear", "apple"];
    let v: Vec<usize> = words.iter().map(|w| w.len()).collect();
    let set: BTreeSet<&str> = words.iter().copied().collect();
    let lens: BTreeMap<&str, usize> = words.iter().map(|w| (*w, w.len())).collect();
    let initials: String = words.iter().map(|w| w.chars().next().unwrap()).collect();
    println!("{v:?} {set:?} {lens:?} {initials}");

    // Collecting Result<T, E> items into Result<Vec<T>, E> stops at the first error.
    let good: Result<Vec<i32>, _> = "1 2 3".split(' ').map(str::parse::<i32>).collect();
    let bad: Result<Vec<i32>, _> = "1 x 3".split(' ').map(str::parse::<i32>).collect();
    println!("{good:?} {}", bad.is_err());

    let (small, big): (Vec<i32>, Vec<i32>) = [5, 12, 7, 30].iter().partition(|&&x| x < 10);
    println!("{small:?} {big:?}");
}
```

```output
[4, 3, 4, 5] {"apple", "fig", "pear"} {"apple": 5, "fig": 3, "pear": 4} pfpa
Ok([1, 2, 3]) true
[5, 7] [12, 30]
```

The `Result` trick replaces a loop with an early `return` on error. The same works for `Option`.

## iter, iter_mut and into_iter

A collection can be iterated three ways, and they correspond to the three ways a C++ range-for binds:

| Rust | Items | C++ |
| --- | --- | --- |
| `for x in &v` / `v.iter()` | `&T` | `for (const auto& x : v)` |
| `for x in &mut v` / `v.iter_mut()` | `&mut T` | `for (auto& x : v)` |
| `for x in v` / `v.into_iter()` | `T` (moved out; `v` is consumed) | `for (auto x : std::move(v))`, roughly |

```rust run
fn main() {
    let mut names = vec![String::from("ada"), String::from("linus")];
    for n in &mut names {
        n.make_ascii_uppercase();
    }
    for n in &names {
        print!("{} ", n.len());
    }
    println!();
    let mut owned = Vec::new();
    for n in names {          // moves each String out of the vector
        owned.push(n + "!");
    }
    // println!("{}", names.len()); // error[E0382]: borrow of moved value: `names`
    println!("{owned:?}");
}
```

```output
3 5 
["ADA!", "LINUS!"]
```

With `into_iter()` the Strings are moved, not copied: no allocation happens in the second loop beyond
growing them for `"!"`. The C++ version with `std::move(v)` moves each element too, but leaves `v` behind
full of moved-from strings that you can still (wrongly) read.

:::quiz
What does this print?

```rust
let v = [2, 8, 3, 8, 1];
let i = v.iter().enumerate().max_by_key(|&(_, x)| x).unwrap().0;
let j = v.iter().enumerate().min_by_key(|&(_, x)| x).unwrap().0;
println!("{i} {j}");
```

- [ ] `1 4`
- [x] `3 4`
- [ ] `1 0`
- [ ] `3 0`

There are two 8s, and `max_by_key` returns the **last** maximum, at index 3. The minimum, 1, is unique at
index 4. `std::max_element` would have returned index 1.
:::

:::quiz
What does this print?

```rust
let mut count = 0;
let v = vec![1, 2, 3];
let doubled = v.iter().map(|x| { count += 1; x * 2 });
println!("{count}");
let total: i32 = doubled.sum();
println!("{count} {total}");
```

- [ ] `3` then `3 12`
- [ ] `0` then `0 12`
- [ ] `0` then `3 12`
- [x] It does not compile, because `count` is borrowed by the closure while `println!` reads it

The closure mutably borrows `count` for as long as `doubled` exists, and `doubled` is used after the first
`println!`, so reading `count` there is error E0502. (If it compiled, laziness would make it print `0`
first.) Move the first `println!` before the `let doubled` and it prints `0`, then `3 12`.
:::

:::exercise Iterator one-liners {easy}
Answer each question with an iterator chain: **no `for` or `while` loops** in your solution.

**Input:** one line of integers (at least one).
**Output:**
- `sum of squares: S`
- `negatives: N`
- `first zero at: I` (0-based index) or `first zero at: none`
- `all distinct from 7: yes|no` (whether no element equals 7)
- `every other: ...` elements at indices 0, 2, 4, ... separated by spaces
- `running max: ...` the maximum so far at each position, separated by spaces

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    println!("sum of squares: {}", v.len());
}
```

```rust solution
use std::io::{self, Read};

fn join(it: impl Iterator<Item = i64>) -> String {
    it.map(|x| x.to_string()).collect::<Vec<_>>().join(" ")
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    println!("sum of squares: {}", v.iter().map(|x| x * x).sum::<i64>());
    println!("negatives: {}", v.iter().filter(|&&x| x < 0).count());
    match v.iter().position(|&x| x == 0) {
        Some(i) => println!("first zero at: {i}"),
        None => println!("first zero at: none"),
    }
    println!("all distinct from 7: {}", if v.iter().all(|&x| x != 7) { "yes" } else { "no" });
    println!("every other: {}", join(v.iter().copied().step_by(2)));
    let running = v.iter().scan(i64::MIN, |best, &x| {
        *best = (*best).max(x);
        Some(*best)
    });
    println!("running max: {}", join(running));
}
```

```hint
`position`, `all`, `step_by(2)` and `scan` each answer one question directly. For the running maximum, the
`scan` state starts at `i64::MIN` and the closure returns `Some(new max)`.
```

```hint
A helper `fn join(it: impl Iterator<Item = i64>) -> String` that maps to strings and joins with spaces saves
repetition.
```

```stdin
3 -1 0 5 -4 0
```

```expected
sum of squares: 51
negatives: 2
first zero at: 2
all distinct from 7: yes
every other: 3 0 -4
running max: 3 3 3 5 5 5
```

```stdin
-5 7 -9
```

```expected hidden
sum of squares: 155
negatives: 2
first zero at: none
all distinct from 7: no
every other: -5 -9
running max: -5 7 7
```

```checks
mustnot \bfor\b :: Use iterator chains instead of for loops.
mustnot \bwhile\b :: Use iterator chains instead of while loops.
must \.scan\( :: Compute the running maximum with scan.
```
:::

:::exercise Port a ranges pipeline {medium}
Port this C++20/23 pipeline to Rust iterator adapters.

```cpp
// readings: integers from stdin
auto cleaned = readings
    | std::views::drop_while([](int x) { return x < 0; })   // skip the negative calibration prefix
    | std::views::take_while([](int x) { return x != 999; }) // 999 marks the end of the data
    | std::views::filter([](int x) { return x >= 0; })       // drop negative glitches in the middle
    | std::views::transform([](int x) { return x * 10; });   // to tenths
long total = 0;
for (auto [i, v] : std::views::enumerate(cleaned)) {         // C++23
    std::cout << i << ": " << v << '\n';
    total += v;
}
std::cout << "total: " << total << '\n';
```

**Input:** whitespace-separated integers.
**Output:** as the C++ program prints.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let readings: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let total: i64 = readings.iter().sum();
    println!("total: {total}");
}
```

```rust solution
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let readings: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let cleaned = readings
        .iter()
        .copied()
        .skip_while(|&x| x < 0)
        .take_while(|&x| x != 999)
        .filter(|&x| x >= 0)
        .map(|x| x * 10);
    let mut total = 0;
    for (i, v) in cleaned.enumerate() {
        println!("{i}: {v}");
        total += v;
    }
    println!("total: {total}");
}
```

```hint
`drop_while` is `skip_while`; the others keep their names. `enumerate()` goes at the end of the chain, so
the indices count the cleaned values.
```

```stdin
-3 -1 4 -2 7 0 999 5
```

```expected
0: 40
1: 70
2: 0
total: 110
```

```stdin
999 1 2
```

```expected hidden
total: 0
```

```stdin
-1 -1 -1
```

```expected hidden
total: 0
```

```checks
must skip_while :: Use skip_while for the calibration prefix.
must take_while :: Use take_while for the end marker.
must \.enumerate\(\) :: Number the values with enumerate.
```
:::

:::exercise Sensor log analysis {hard}
Analyze a log of sensor readings with iterator adapters.

**Input:** lines `SENSOR VALUE` (integer values), in time order; sensors are interleaved.
**Output:** for each sensor in alphabetical order, one line:

`SENSOR: n=N min=MIN max=MAX longest_rise=R spikes=S`

- `longest_rise`: the most readings in a row (of that sensor) where each is strictly greater than the one
  before; a single reading is a run of 1.
- `spikes`: the number of readings strictly greater than both their neighbours (the first and last
  readings have only one neighbour and are never spikes).

Then one line `biggest jump: SENSOR A -> B`, the largest absolute difference between two consecutive readings
of the same sensor. On ties, take the alphabetically first sensor, and within it the earliest jump. If no
sensor has two readings, print `biggest jump: none`.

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
use std::io::{self, Read};

fn longest_rise(v: &[i64]) -> usize {
    v.windows(2)
        .scan(1, |run, w| {
            *run = if w[1] > w[0] { *run + 1 } else { 1 };
            Some(*run)
        })
        .max()
        .unwrap_or(1)
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut by_sensor: BTreeMap<&str, Vec<i64>> = BTreeMap::new();
    for line in input.lines() {
        if let Some((name, value)) = line.split_once(' ') {
            by_sensor.entry(name).or_default().push(value.trim().parse().unwrap());
        }
    }
    let mut best: Option<(i64, &str, i64, i64)> = None;
    for (name, v) in &by_sensor {
        let spikes = v.windows(3).filter(|w| w[1] > w[0] && w[1] > w[2]).count();
        println!(
            "{name}: n={} min={} max={} longest_rise={} spikes={}",
            v.len(),
            v.iter().min().unwrap(),
            v.iter().max().unwrap(),
            longest_rise(v),
            spikes
        );
        let jump = v.windows(2).map(|w| ((w[1] - w[0]).abs(), w[0], w[1])).reduce(|a, b| if b.0 > a.0 { b } else { a });
        if let Some((d, a, b)) = jump {
            if best.is_none_or(|(bd, _, _, _)| d > bd) {
                best = Some((d, name, a, b));
            }
        }
    }
    match best {
        Some((_, name, a, b)) => println!("biggest jump: {name} {a} -> {b}"),
        None => println!("biggest jump: none"),
    }
}
```

```hint
Group first: `BTreeMap<&str, Vec<i64>>` with `entry(name).or_default().push(value)` gives you each sensor's
readings in time order, and the sensors in alphabetical order.
```

```hint
Spikes are `v.windows(3).filter(|w| w[1] > w[0] && w[1] > w[2]).count()`. The longest rise is a `scan` over
`windows(2)` that extends or resets a run length, followed by `max()`.
```

```hint
For ties, remember `max_by_key` returns the *last* maximum. `reduce(|a, b| if b.0 > a.0 { b } else { a })`
keeps the first, and comparing sensors with a strict `>` keeps the alphabetically first.
```

```stdin
temp 20
hum 50
temp 22
temp 21
hum 55
temp 25
temp 30
hum 40
temp 28
```

```expected
hum: n=3 min=40 max=55 longest_rise=2 spikes=1
temp: n=6 min=20 max=30 longest_rise=3 spikes=2
biggest jump: hum 55 -> 40
```

```stdin
a 5
b 7
```

```expected hidden
a: n=1 min=5 max=5 longest_rise=1 spikes=0
b: n=1 min=7 max=7 longest_rise=1 spikes=0
biggest jump: none
```

```stdin
z 0
y 10
z 10
y 0
z 0
y 10
x 3
x 3
```

```expected hidden
x: n=2 min=3 max=3 longest_rise=1 spikes=0
y: n=3 min=0 max=10 longest_rise=2 spikes=0
z: n=3 min=0 max=10 longest_rise=2 spikes=1
biggest jump: y 10 -> 0
```

```checks
must \.windows\( :: Use slice windows for neighbour comparisons.
```
:::
