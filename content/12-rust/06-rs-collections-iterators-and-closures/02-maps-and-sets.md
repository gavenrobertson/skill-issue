---
title: Maps and Sets
summary: HashMap, BTreeMap, HashSet and BTreeSet versus the unordered and ordered STL containers, why there is no inserting operator[], the entry API versus operator[] and try_emplace, ordered range queries versus lower_bound and upper_bound, set algebra, heterogeneous lookup, and iteration-order guarantees.
---

| Rust | C++ | Lookup / insert | Iteration order |
| --- | --- | --- | --- |
| `HashMap<K, V>` | `std::unordered_map<K, V>` | O(1) average | **arbitrary, different on every run** |
| `HashSet<T>` | `std::unordered_set<T>` | O(1) average | arbitrary, different on every run |
| `BTreeMap<K, V>` | `std::map<K, V>` | O(log n) | sorted by key |
| `BTreeSet<T>` | `std::set<T>` | O(log n) | sorted |

Keys of hash containers need `Eq + Hash`; keys of B-tree containers need `Ord`. (Lesson 4 of the previous
module showed how to derive both.) There are no multimaps; use `BTreeMap<K, Vec<V>>`.

Two implementation notes for C++ programmers. `HashMap` is an open-addressing **SwissTable**, not a
bucket-of-linked-lists like `unordered_map`, so it is typically much faster but has no bucket interface and no
reference stability across inserts (which the borrow checker makes irrelevant). `BTreeMap` stores several keys
per node, which is far more cache-friendly than `std::map`'s one-node-per-key red-black tree.

> **Warning:** `HashMap` seeds its hash function randomly per map, so iterating over one gives a different
> order on every run. Never print a `HashMap` directly when the order matters (and in tests it always does):
> sort the entries first, or use a `BTreeMap`.

## No inserting operator[]

In C++, `m[key]` on a `std::map` **inserts** a default value if the key is missing. Reading a key that
doesn't exist silently grows the map. Rust's `m[&key]` only reads, and panics if the key is missing; `get`
returns an `Option`. There is no `IndexMut` for maps at all, so `m["b"] = 5` doesn't compile; you use
`insert` or the entry API.

:::compare Looking up a missing key
```cpp run
#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<std::string, int> m{{"a", 1}};
    if (m["b"] == 0) std::cout << "b is zero\n"; // inserts "b" -> 0
    std::cout << m.size() << '\n';
    auto it = m.find("c");                         // the non-inserting way
    std::cout << (it == m.end() ? "no c" : "c") << '\n';
}
```

```output
b is zero
2
no c
```

```rust run
use std::collections::BTreeMap;

fn main() {
    let m = BTreeMap::from([("a".to_string(), 1)]);
    if m.get("b").copied().unwrap_or(0) == 0 {
        println!("b is zero"); // nothing was inserted
    }
    println!("{}", m.len());
    println!("{}", if m.contains_key("c") { "c" } else { "no c" });
    println!("{}", m["a"]); // panics if missing
}
```

```output
b is zero
1
no c
1
```
:::

Note `m.get("b")` on a map with `String` keys: lookups take any borrowed form of the key (`&str` for
`String`, `&[T]` for `Vec<T>`) through the `Borrow` trait, so no temporary `String` is built. C++20 can do
this only with a transparent comparator (`std::less<>`) or, for unordered containers, a transparent hash.

## The entry API

`m.entry(key)` looks the key up **once** and returns an `Entry`, which is either `Occupied` or `Vacant`. Its
helper methods cover the common patterns:

:::compare Counting words
```cpp run
#include <iostream>
#include <map>
#include <sstream>
#include <string>

int main() {
    std::istringstream in("the cat and the hat and the bat");
    std::map<std::string, int> counts;
    for (std::string w; in >> w;) ++counts[w]; // the one good use of inserting []
    for (const auto& [w, n] : counts) std::cout << w << '=' << n << ' ';
    std::cout << '\n';
}
```

```output
and=2 bat=1 cat=1 hat=1 the=3 
```

```rust run
use std::collections::BTreeMap;

fn main() {
    let text = "the cat and the hat and the bat";
    let mut counts: BTreeMap<&str, i32> = BTreeMap::new();
    for w in text.split_whitespace() {
        *counts.entry(w).or_insert(0) += 1;
    }
    for (w, n) in &counts {
        print!("{w}={n} ");
    }
    println!();
}
```

```output
and=2 bat=1 cat=1 hat=1 the=3 
```
:::

`or_insert(v)` returns a `&mut V` to the existing or newly inserted value. Its variants:

- `or_default()`: insert `V::default()` (`0`, empty `Vec`, ...). `entry(w).or_default()` is the closest
  thing to C++'s `m[w]`.
- `or_insert_with(|| expensive())`: build the value only if it is missing, like `try_emplace` with a lazy
  argument.
- `and_modify(|v| ...)`: change an existing value; chain `.or_insert(...)` for the missing case.
- `match m.entry(k) { Entry::Occupied(e) => ..., Entry::Vacant(e) => ... }` for full control, including
  `e.remove()` and `e.insert(v)`.

:::compare Insert only if absent
```cpp run
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::map<std::string, std::vector<int>> groups;
    groups.try_emplace("odd").first->second.push_back(1);
    groups.try_emplace("even").first->second.push_back(2);
    groups.try_emplace("odd").first->second.push_back(3);
    auto [it, inserted] = groups.try_emplace("odd", std::vector<int>{99});
    std::cout << inserted << ' ' << it->second.size() << '\n';
    for (const auto& [k, v] : groups) std::cout << k << ':' << v.size() << ' ';
    std::cout << '\n';
}
```

```output
0 2
even:1 odd:2 
```

```rust run
use std::collections::BTreeMap;
use std::collections::btree_map::Entry;

fn main() {
    let mut groups: BTreeMap<&str, Vec<i32>> = BTreeMap::new();
    groups.entry("odd").or_default().push(1);
    groups.entry("even").or_default().push(2);
    groups.entry("odd").or_default().push(3);
    let inserted = match groups.entry("odd") {
        Entry::Occupied(_) => false,
        Entry::Vacant(e) => {
            e.insert(vec![99]);
            true
        }
    };
    println!("{} {}", inserted, groups["odd"].len());
    for (k, v) in &groups {
        print!("{k}:{} ", v.len());
    }
    println!();
}
```

```output
false 2
even:1 odd:2 
```
:::

Plain `insert(k, v)` returns the **old** value as an `Option<V>` (and replaces it), unlike C++'s
`insert`, which keeps the old value and returns `{iterator, false}`. `HashSet::insert` returns a `bool`,
like `.second`.

## Ordered queries: range instead of lower_bound

`BTreeMap::range` takes any Rust range of keys and returns a double-ended iterator. With `next()` and
`next_back()` it replaces the whole `lower_bound` / `upper_bound` / `--it` toolkit (and its off-by-one
bugs):

:::compare Floor and ceiling lookups
```cpp run
#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<int, std::string> prices{{10, "a"}, {20, "b"}, {30, "c"}};
    // floor(25): last key <= 25
    auto it = prices.upper_bound(25);
    if (it != prices.begin()) { --it; std::cout << "floor " << it->first << '\n'; }
    // ceiling(25): first key >= 25
    auto jt = prices.lower_bound(25);
    if (jt != prices.end()) std::cout << "ceil " << jt->first << '\n';
    // keys in [15, 30)
    for (auto k = prices.lower_bound(15); k != prices.lower_bound(30); ++k) std::cout << k->second;
    std::cout << '\n' << prices.begin()->first << ' ' << prices.rbegin()->first << '\n';
}
```

```output
floor 20
ceil 30
b
10 30
```

```rust run
use std::collections::BTreeMap;

fn main() {
    let prices = BTreeMap::from([(10, "a"), (20, "b"), (30, "c")]);
    if let Some((k, _)) = prices.range(..=25).next_back() {
        println!("floor {k}");
    }
    if let Some((k, _)) = prices.range(25..).next() {
        println!("ceil {k}");
    }
    let mid: String = prices.range(15..30).map(|(_, v)| *v).collect();
    println!("{mid}");
    println!("{:?} {:?}", prices.first_key_value(), prices.last_key_value());
}
```

```output
floor 20
ceil 30
b
Some((10, "a")) Some((30, "c"))
```
:::

`first_key_value`, `last_key_value`, `pop_first` and `pop_last` make a `BTreeMap` or `BTreeSet` usable as a
double-ended priority queue, like a `std::set` with `begin()` and `prev(end())`.

## Sets and set algebra

`BTreeSet` and `HashSet` offer `insert`, `remove`, `contains` and the set operations as lazy iterators:

:::compare Intersection and difference
```cpp run
#include <algorithm>
#include <iostream>
#include <iterator>
#include <set>
#include <vector>

int main() {
    std::set<int> a{1, 2, 3, 4}, b{3, 4, 5};
    std::vector<int> both, only_a;
    std::set_intersection(a.begin(), a.end(), b.begin(), b.end(), std::back_inserter(both));
    std::set_difference(a.begin(), a.end(), b.begin(), b.end(), std::back_inserter(only_a));
    for (int x : both) std::cout << x << ' ';
    std::cout << "| ";
    for (int x : only_a) std::cout << x << ' ';
    std::cout << "| " << a.contains(2) << '\n';
}
```

```output
3 4 | 1 2 | 1
```

```rust run
use std::collections::BTreeSet;

fn main() {
    let a = BTreeSet::from([1, 2, 3, 4]);
    let b = BTreeSet::from([3, 4, 5]);
    let both: Vec<_> = a.intersection(&b).collect();
    let only_a: Vec<_> = a.difference(&b).collect();
    let all: BTreeSet<i32> = &a | &b; // operators produce new sets
    println!("{both:?} | {only_a:?} | {} | {all:?}", a.contains(&2));
    println!("{}", a.is_subset(&all));
}
```

```output
[3, 4] | [1, 2] | true | {1, 2, 3, 4, 5}
true
```
:::

On `HashSet` the same methods exist, but the results come out in arbitrary order: collect into a `Vec` and
sort before printing.

```rust run
use std::collections::HashSet;

fn main() {
    let seen: HashSet<&str> = "b a c a b".split_whitespace().collect();
    let mut sorted: Vec<&&str> = seen.iter().collect();
    sorted.sort();
    println!("{} distinct: {:?}", seen.len(), sorted);
    let mut dup_check = HashSet::new();
    let first_dup = "x y z y x".split_whitespace().find(|w| !dup_check.insert(*w));
    println!("{first_dup:?}");
}
```

```output
3 distinct: ["a", "b", "c"]
Some("y")
```

:::quiz
What does this print?

```rust
let mut m = std::collections::BTreeMap::new();
println!("{:?}", m.insert("k", 1));
println!("{:?}", m.insert("k", 2));
println!("{}", m["k"]);
```

- [ ] `true`, `false`, `1`
- [x] `None`, `Some(1)`, `2`
- [ ] `None`, `None`, `2`
- [ ] `None`, `Some(2)`, `1`

`insert` always stores the new value and returns the previous one, if any. C++'s `insert` would keep `1`
and report failure; `insert_or_assign` is the C++ equivalent of Rust's `insert`.
:::

:::quiz
Which of these grows a Rust `HashMap<String, i32>` named `m` when the key `"x"` is missing?

- [ ] `m["x"]`
- [ ] `m.get("x")`
- [x] `m.entry("x".to_string()).or_default()`
- [ ] `m.contains_key("x")`

Only the entry API (and `insert`) can add keys. `m["x"]` panics on a missing key instead of inserting one.
:::

:::exercise Word frequencies {easy}
Count how often each word occurs, case-insensitively.

**Input:** text on any number of lines. A word is a maximal run of ASCII letters; everything else separates
words. Compare words in lowercase.
**Output:** one line `WORD COUNT` per distinct word, ordered by count (highest first) and then
alphabetically. Then `distinct: N`.

```rust starter
use std::collections::HashMap;
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let counts: HashMap<String, usize> = HashMap::new();
    println!("distinct: {}", counts.len());
}
```

```rust solution
use std::collections::HashMap;
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut counts: HashMap<String, usize> = HashMap::new();
    for w in input.split(|c: char| !c.is_ascii_alphabetic()).filter(|w| !w.is_empty()) {
        *counts.entry(w.to_ascii_lowercase()).or_insert(0) += 1;
    }
    let mut rows: Vec<(&String, &usize)> = counts.iter().collect();
    rows.sort_by(|a, b| b.1.cmp(a.1).then(a.0.cmp(b.0)));
    for (w, n) in &rows {
        println!("{w} {n}");
    }
    println!("distinct: {}", counts.len());
}
```

```hint
`input.split(|c: char| !c.is_ascii_alphabetic())` splits on every non-letter; filter out the empty pieces.
Count with `*counts.entry(word).or_insert(0) += 1`.
```

```hint
A `HashMap`'s order is random, so collect the entries into a `Vec` and sort with
`b.1.cmp(a.1).then(a.0.cmp(b.0))`: count descending, then word ascending.
```

```stdin
The cat and the hat.
THE END, and... the cat!
```

```expected
the 4
and 2
cat 2
end 1
hat 1
distinct: 5
```

```stdin
123 !!!
```

```expected hidden
distinct: 0
```

```checks
must \.entry\( :: Count with the entry API.
```
:::

:::exercise Port the room booking {medium}
Port this C++ booking system, which stores bookings as `start -> end` (half-open intervals `[start, end)`)
in a `std::map`, to a `BTreeMap`. Replace the iterator juggling with `range`.

```cpp
std::map<long, long> booked;   // start -> end
bool overlaps(long s, long e) {
    auto next = booked.lower_bound(s);                    // first booking starting at or after s
    if (next != booked.end() && next->first < e) return true;
    if (next != booked.begin() && std::prev(next)->second > s) return true; // previous one runs into s
    return false;
}
// book S E   -> "booked S-E" or "conflict S-E" (or "invalid S-E" unless S < E)
// cancel S   -> "cancelled S-E" or "no booking at S"
// at T       -> "T: S-E" for the booking containing time T, or "T: free"
// list       -> "bookings: S-E S-E ..." in order ("bookings:" alone when empty)
```

**Input/Output:** the commands and messages in the comments above, one per line.

```rust starter
use std::collections::BTreeMap;
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let booked: BTreeMap<i64, i64> = BTreeMap::new();
    for line in input.lines() {
        let _ = line;
    }
    println!("{}", booked.len());
}
```

```rust solution
use std::collections::BTreeMap;
use std::io::{self, Read};

fn overlaps(booked: &BTreeMap<i64, i64>, s: i64, e: i64) -> bool {
    let next_starts_inside = booked.range(s..).next().is_some_and(|(&start, _)| start < e);
    let prev_runs_into = booked.range(..s).next_back().is_some_and(|(_, &end)| end > s);
    next_starts_inside || prev_runs_into
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut booked: BTreeMap<i64, i64> = BTreeMap::new();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        let num = |i: usize| -> i64 { p[i].parse().unwrap() };
        match p.first().copied() {
            Some("book") => {
                let (s, e) = (num(1), num(2));
                if s >= e {
                    println!("invalid {s}-{e}");
                } else if overlaps(&booked, s, e) {
                    println!("conflict {s}-{e}");
                } else {
                    booked.insert(s, e);
                    println!("booked {s}-{e}");
                }
            }
            Some("cancel") => {
                let s = num(1);
                match booked.remove(&s) {
                    Some(e) => println!("cancelled {s}-{e}"),
                    None => println!("no booking at {s}"),
                }
            }
            Some("at") => {
                let t = num(1);
                match booked.range(..=t).next_back() {
                    Some((s, e)) if *e > t => println!("{t}: {s}-{e}"),
                    _ => println!("{t}: free"),
                }
            }
            Some("list") => {
                let parts: Vec<String> = booked.iter().map(|(s, e)| format!("{s}-{e}")).collect();
                println!("bookings: {}", parts.join(" "));
            }
            _ => {}
        }
    }
}
```

```hint
`lower_bound(s)` is `booked.range(s..).next()`; `std::prev(lower_bound(s))` is
`booked.range(..s).next_back()`. Both return `Option<(&i64, &i64)>`.
```

```hint
For `at T`, the only candidate is the last booking that starts at or before `T`:
`booked.range(..=t).next_back()`, and it contains `T` only if its end is greater than `T`.
```

```stdin
book 10 20
book 15 25
book 20 30
book 5 10
book 0 6
at 19
at 20
at 4
list
cancel 10
cancel 10
book 12 18
list
```

```expected
booked 10-20
conflict 15-25
booked 20-30
booked 5-10
conflict 0-6
19: 10-20
20: 20-30
4: free
bookings: 5-10 10-20 20-30
cancelled 10-20
no booking at 10
booked 12-18
bookings: 5-10 12-18 20-30
```

```stdin
list
book 3 3
book 1 100
book 50 60
book 100 101
at 100
at 101
```

```expected hidden
bookings:
invalid 3-3
booked 1-100
conflict 50-60
booked 100-101
100: 100-101
101: free
```

```checks
must \.range\( :: Answer the ordered queries with BTreeMap::range.
must BTreeMap :: Store the bookings in a BTreeMap.
```
:::

:::exercise Time-travelling key-value store {hard}
Build a key-value store that remembers every version of every key, and can answer "what was the value of
`K` at time `T`?".

**Input:** commands, one per line (times are non-negative integers, in any order):

- `set K V T`: key `K` has value `V` from time `T` on (a second `set` of `K` at the same `T` replaces it);
- `get K T`: print the value of `K` at time `T`, which is the value of the latest `set` with time `<= T`, or
  `none` (also for unknown keys);
- `history K`: print `K: T=V T=V ...` in time order, or `K: none`;
- `keys`: print `keys: K(N) K(N) ...` for every key in alphabetical order, with its number of versions, or
  `keys:` alone.

Use a `HashMap<String, BTreeMap<u64, String>>`, and remember that a `HashMap`'s order is random.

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
use std::collections::{BTreeMap, HashMap};
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut store: HashMap<String, BTreeMap<u64, String>> = HashMap::new();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["set", k, v, t] => {
                store.entry(k.to_string()).or_default().insert(t.parse().unwrap(), v.to_string());
            }
            ["get", k, t] => {
                let t: u64 = t.parse().unwrap();
                let found = store.get(*k).and_then(|versions| versions.range(..=t).next_back());
                match found {
                    Some((_, v)) => println!("{v}"),
                    None => println!("none"),
                }
            }
            ["history", k] => match store.get(*k) {
                Some(versions) => {
                    let parts: Vec<String> = versions.iter().map(|(t, v)| format!("{t}={v}")).collect();
                    println!("{k}: {}", parts.join(" "));
                }
                None => println!("{k}: none"),
            },
            ["keys"] => {
                let mut names: Vec<(&String, usize)> = store.iter().map(|(k, v)| (k, v.len())).collect();
                names.sort();
                let parts: Vec<String> = names.iter().map(|(k, n)| format!("{k}({n})")).collect();
                println!("keys: {}", parts.join(" "));
            }
            _ => {}
        }
    }
}
```

```hint
`store.entry(k).or_default().insert(t, v)` creates the inner `BTreeMap` the first time a key is set.
`BTreeMap::insert` replaces the value at an existing time, which is what the spec asks.
```

```hint
`get` is `store.get(k).and_then(|versions| versions.range(..=t).next_back())`: the last version at or before
`T`. `and_then` handles the unknown-key case for free.
```

```stdin
set color red 10
set color blue 20
get color 5
get color 10
get color 15
get color 99
set size big 3
keys
history color
get shape 1
```

```expected
none
red
red
blue
keys: color(2) size(1)
color: 10=red 20=blue
none
```

```stdin
keys
history x
set x a 5
set x b 1
set x c 5
get x 4
get x 5
history x
set alpha z 0
get alpha 0
keys
```

```expected hidden
keys:
x: none
b
c
x: 1=b 5=c
z
keys: alpha(1) x(2)
```

```stdin
set k v1 100
set k v2 50
set k v3 75
get k 74
get k 75
get k 1000
get k 49
set j w 0
history k
keys
```

```expected hidden
v2
v3
v1
none
k: 50=v2 75=v3 100=v1
keys: j(1) k(3)
```

```checks
must HashMap\s*<\s*String\s*,\s*BTreeMap :: Use a HashMap of BTreeMaps.
must \.range\( :: Find the version with BTreeMap::range.
```
:::
