---
title: Vec, VecDeque and BinaryHeap
summary: Vec versus std::vector (growth, reallocation without move constructors, indexing that panics instead of UB, get, and iterator invalidation turned into a compile error), slices, VecDeque versus std::deque, BinaryHeap versus priority_queue with Reverse for a min-heap, and the complexity of each.
---

Rust's standard collections live in `std::collections` (plus `Vec` and `String` in the prelude). There are
fewer of them than in the STL, and each maps onto a C++ container you know:

| Rust | C++ | Structure | Notes |
| --- | --- | --- | --- |
| `Vec<T>` | `std::vector<T>` | contiguous, growable | the default choice |
| `VecDeque<T>` | `std::deque<T>` | **ring buffer** (C++: array of blocks) | O(1) at both ends |
| `LinkedList<T>` | `std::list<T>` | doubly linked | rarely the right choice in either language |
| `HashMap<K, V>` / `HashSet<T>` | `std::unordered_map` / `unordered_set` | hash table (SwissTable) | next lesson |
| `BTreeMap<K, V>` / `BTreeSet<T>` | `std::map` / `std::set` | **B-tree** (C++: red-black tree) | sorted; next lesson |
| `BinaryHeap<T>` | `std::priority_queue<T>` | binary max-heap in a `Vec` | this lesson |

## Vec: the same idea as std::vector

A `Vec<T>` is three words (pointer, capacity, length) and a heap buffer, just like a `std::vector`. `push`,
`pop`, `insert`, `remove`, `len`, `capacity`, `reserve`, `with_capacity`, `truncate`, `clear`, `extend` and
`shrink_to_fit` all behave as you'd expect. Two differences matter in practice.

### Reallocation is just a memcpy

When a `std::vector` grows, it must move or copy every element into the new buffer by calling a
constructor, and it only *moves* if the move constructor is `noexcept` (otherwise a throw midway would
lose elements). Forget `noexcept` and every growth step silently copies.

Rust has no move constructors. A move is always a bitwise copy of the value, after which the old location is
simply never used again, so `Vec` relocates its elements with one `memcpy` and never runs user code:

:::compare What happens when the buffer grows
```cpp run
#include <iostream>
#include <vector>

struct Noisy {
    int id;
    explicit Noisy(int i) : id(i) {}
    Noisy(const Noisy& o) : id(o.id) { std::cout << "copy " << id << '\n'; }
    Noisy(Noisy&& o) : id(o.id) { std::cout << "move " << id << '\n'; } // not noexcept
};

int main() {
    std::vector<Noisy> v;
    v.reserve(2);
    v.emplace_back(1);
    v.emplace_back(2);
    std::cout << "grow\n";
    v.emplace_back(3); // reallocation copies 1 and 2: the move might throw
    std::cout << v.size() << '\n';
}
```

```output
grow
copy 1
copy 2
3
```

```rust run
struct Noisy {
    id: i32,
}

impl Clone for Noisy {
    fn clone(&self) -> Self {
        println!("clone {}", self.id);
        Noisy { id: self.id }
    }
}

fn main() {
    let mut v: Vec<Noisy> = Vec::with_capacity(2);
    v.push(Noisy { id: 1 });
    v.push(Noisy { id: 2 });
    println!("grow");
    v.push(Noisy { id: 3 }); // reallocation: a memcpy, no user code runs
    println!("{} {}", v.len(), v[0].id);
}
```

```output
grow
3 1
```
:::

### Indexing checks bounds

`v[i]` in C++ is unchecked: out of range is undefined behavior. `v.at(i)` checks and throws. Rust's `v[i]`
**always** checks and panics when out of range; `v.get(i)` returns an `Option` instead:

:::compare Reading past the end
```cpp run
#include <iostream>
#include <stdexcept>
#include <vector>

int main() {
    std::vector<int> v{10, 20, 30};
    try {
        std::cout << v.at(5) << '\n';
    } catch (const std::out_of_range&) {
        std::cout << "out of range\n";
    }
    // v[5] would compile and be undefined behavior
    std::cout << v[2] << '\n';
}
```

```output
out of range
30
```

```rust run
fn main() {
    let v = vec![10, 20, 30];
    match v.get(5) {
        Some(x) => println!("{x}"),
        None => println!("out of range"),
    }
    println!("{}", v[2]);
    println!("{:?} {:?}", v.first(), v.last());
}
```

```output
out of range
30
Some(10) Some(30)
```
:::

And `v[5]` panics with a clear message (here, the panic message goes to stderr; the program exits with code
101):

```rust run panics
fn main() {
    let v = vec![10, 20, 30];
    let i = v.len() + 2;
    println!("about to index {i}");
    println!("{}", v[i]); // panicked: index out of bounds: the len is 3 but the index is 5
}
```

```output
about to index 5
```

Bounds checks sound expensive, but in loops written with iterators (`for x in &v`) there is no index to
check, and in indexed loops the optimizer removes most checks when it can prove the range. Lesson 5 comes
back to this.

### Iterator invalidation is a compile error

The most famous `std::vector` bug: holding a reference, pointer or iterator into a vector, then pushing (which
may reallocate). In Rust a reference into the vector *borrows* it, and `push` needs a mutable borrow, so
the borrow checker rejects the program:

:::compare Pushing while holding a reference
```cpp
#include <iostream>
#include <vector>

int main() {
    std::vector<int> v{1, 2, 3};
    int& first = v[0];
    v.push_back(4);            // may reallocate
    std::cout << first << '\n'; // undefined behavior: first may dangle
}
```

```rust compile-error
fn main() {
    let mut v = vec![1, 2, 3];
    let first = &v[0];
    v.push(4); // error[E0502]: cannot borrow `v` as mutable because it is also borrowed as immutable
    println!("{first}");
}
```
:::

The same rule rejects `for x in &v { v.push(*x); }` (modifying a container while iterating over it).
The usual fixes: copy the value out first (`let first = v[0];`), use indices, or collect the changes and
apply them after the loop.

### Slices

`&[T]` (and `&mut [T]`) is a borrowed view of contiguous elements: a pointer and a length, like
`std::span<T>`. `&v`, `&v[1..3]`, `&array` all produce slices, and most read-only `Vec` methods actually
live on slices: `len`, `iter`, `contains`, `sort`, `binary_search`, `windows`, `chunks`, `split_at`,
`starts_with`, `concat`, `join`... Functions should take `&[T]` rather than `&Vec<T>`, just as C++ functions
take `std::span` rather than `const std::vector&`.

```rust run
fn main() {
    let mut v = vec![5, 3, 8, 3, 1, 8, 8];
    v.sort();                    // stable; sort_unstable() is like std::sort
    v.dedup();                   // like std::unique + erase, in one call
    println!("{v:?}");
    v.retain(|&x| x != 5);      // erase-remove idiom, in one call (C++20: std::erase_if)
    println!("{v:?}");
    println!("{:?} {:?}", v.binary_search(&3), v.binary_search(&4)); // Err(i) = insertion point
    let (left, right) = v.split_at(1);
    println!("{left:?} {right:?} {}", v.contains(&8));
}
```

```output
[1, 3, 5, 8]
[1, 3, 8]
Ok(1) Err(2)
[1] [3, 8] true
```

`binary_search` returns `Result<usize, usize>`: `Ok(index)` if found, `Err(index)` with the position where
the value would be inserted to keep the order. That is `std::lower_bound` and `std::binary_search` in one
call.

## VecDeque: a ring buffer

`VecDeque` supports O(1) `push_front`, `push_back`, `pop_front` and `pop_back`, and O(1) indexing. Unlike
`std::deque`, which is a map of fixed-size blocks, it is a single growable **ring buffer**: the elements may
wrap around the end of the buffer, so they are contiguous in at most two pieces (`as_slices()`), and
`make_contiguous()` rotates them into one.

:::compare A double-ended queue
```cpp run
#include <deque>
#include <iostream>

int main() {
    std::deque<int> d;
    for (int i = 1; i <= 3; ++i) {
        d.push_back(i * 10);
        d.push_front(-i);
    }
    d.pop_back();
    std::cout << d.front() << ' ' << d.back() << ' ' << d[2] << ' ' << d.size() << '\n';
    for (int x : d) std::cout << x << ' ';
    std::cout << '\n';
}
```

```output
-3 20 -1 5
-3 -2 -1 10 20 
```

```rust run
use std::collections::VecDeque;

fn main() {
    let mut d: VecDeque<i32> = VecDeque::new();
    for i in 1..=3 {
        d.push_back(i * 10);
        d.push_front(-i);
    }
    d.pop_back();
    println!("{:?} {:?} {} {}", d.front(), d.back(), d[2], d.len());
    for x in &d {
        print!("{x} ");
    }
    println!();
}
```

```output
Some(-3) Some(20) -1 5
-3 -2 -1 10 20 
```
:::

`std::deque` guarantees that references to elements stay valid when you push at either end, which a ring
buffer can't promise. Rust doesn't need the guarantee: you can't hold a reference across a push anyway.
`front()`, `back()`, `pop_front()` and `pop_back()` return `Option`s; calling `front()` on an empty
`std::deque` is undefined behavior.

## BinaryHeap: priority_queue

`BinaryHeap<T>` is a max-heap over `T: Ord`, exactly like `std::priority_queue<T>`: `push` and `pop` are
O(log n), `peek` is O(1). For a min-heap, C++ changes the comparator type (`std::greater<>`); Rust wraps the
elements in `std::cmp::Reverse`, a newtype whose `Ord` is reversed:

:::compare Max-heap and min-heap
```cpp run
#include <functional>
#include <iostream>
#include <queue>
#include <vector>

int main() {
    std::vector<int> xs{3, 1, 9, 5};
    std::priority_queue<int> maxq(xs.begin(), xs.end());
    std::priority_queue<int, std::vector<int>, std::greater<int>> minq(xs.begin(), xs.end());
    while (!maxq.empty()) { std::cout << maxq.top() << ' '; maxq.pop(); }
    std::cout << '\n';
    while (!minq.empty()) { std::cout << minq.top() << ' '; minq.pop(); }
    std::cout << '\n';
}
```

```output
9 5 3 1 
1 3 5 9 
```

```rust run
use std::cmp::Reverse;
use std::collections::BinaryHeap;

fn main() {
    let xs = [3, 1, 9, 5];
    let mut maxq: BinaryHeap<i32> = xs.into_iter().collect();
    let mut minq: BinaryHeap<Reverse<i32>> = xs.into_iter().map(Reverse).collect();
    while let Some(x) = maxq.pop() {
        print!("{x} ");
    }
    println!();
    while let Some(Reverse(x)) = minq.pop() {
        print!("{x} ");
    }
    println!();
}
```

```output
9 5 3 1 
1 3 5 9 
```
:::

`pop()` returns `Option<T>`, combining `top()` and `pop()` (C++ splits them for exception safety, which
Rust doesn't need). `peek()` borrows the top, `into_sorted_vec()` heap-sorts in place, and `into_vec()`
gives back the buffer in heap order. To prioritize structs, derive or implement `Ord`, often with a tuple
key such as `(priority, Reverse(arrival))`.

> **Note:** `BinaryHeap` has no decrease-key operation (neither does `priority_queue`). Dijkstra's
> algorithm in both languages pushes duplicates and skips stale entries when they are popped.

## Complexity summary

| Operation | `Vec` | `VecDeque` | `BinaryHeap` |
| --- | --- | --- | --- |
| push at back | O(1) amortized | O(1) amortized | O(log n) |
| push at front | O(n) | O(1) amortized | n/a |
| pop | O(1) back | O(1) either end | O(log n), the maximum |
| index | O(1) | O(1) | n/a (`peek` is O(1)) |
| insert / remove in the middle | O(n) | O(n) | n/a |
| build from n elements | O(n) | O(n) | O(n) (heapify) |

:::quiz
What does this print?

```rust
let mut v = vec![1, 2, 2, 3, 2];
v.dedup();
println!("{:?} {:?}", v, v.binary_search(&5));
```

- [ ] `[1, 2, 3] Err(3)`
- [x] `[1, 2, 3, 2] Err(4)`
- [ ] `[1, 2, 3, 2] None`
- [ ] `[1, 2, 3, 2] Ok(4)`

`dedup` only removes **consecutive** duplicates, like `std::unique`; sort first to remove all. 5 is not in
the vector, so `binary_search` returns `Err` with the insertion point, the end. (The vector isn't sorted, so
in general the result would be unspecified, but not undefined.)
:::

:::quiz
You want a min-heap of `u32` distances. Which declarations work?

- [x] `BinaryHeap<Reverse<u32>>`
- [ ] `BinaryHeap<u32, Reverse>`
- [ ] `BinaryHeap::new_min()`
- [x] `BinaryHeap<(Reverse<u32>, usize)>`, to carry a node index along

`BinaryHeap` has no comparator parameter; the element type's `Ord` decides. `Reverse` flips it, and a tuple
compares its first field first.
:::

:::exercise Vec toolbox {easy}
Practice the slice and `Vec` methods from this lesson.

**Input:** line 1: integers. Line 2: query integers.
**Output:**
- `sorted: ...` the numbers in ascending order;
- `unique: ...` the sorted numbers without duplicates (use `dedup`);
- `odd removed: ...` the unique numbers with the odd ones removed (use `retain`);
- then for each query `q`, searched in the **unique** list with `binary_search`: `q at I` if found at index
  `I`, otherwise `q missing, would go at I`.

Lists are space-separated; an empty list prints nothing after the colon and space.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let nums: Vec<i64> = lines.next().unwrap_or("").split_whitespace().map(|w| w.parse().unwrap()).collect();
    let queries: Vec<i64> = lines.next().unwrap_or("").split_whitespace().map(|w| w.parse().unwrap()).collect();
    println!("sorted: {:?}", nums);
    let _ = queries;
}
```

```rust solution
use std::io::{self, Read};

fn show(v: &[i64]) -> String {
    v.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(" ")
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let mut nums: Vec<i64> = lines.next().unwrap_or("").split_whitespace().map(|w| w.parse().unwrap()).collect();
    let queries: Vec<i64> = lines.next().unwrap_or("").split_whitespace().map(|w| w.parse().unwrap()).collect();
    nums.sort();
    println!("sorted: {}", show(&nums));
    nums.dedup();
    println!("unique: {}", show(&nums));
    let mut even = nums.clone();
    even.retain(|x| x % 2 == 0);
    println!("odd removed: {}", show(&even));
    for q in queries {
        match nums.binary_search(&q) {
            Ok(i) => println!("{q} at {i}"),
            Err(i) => println!("{q} missing, would go at {i}"),
        }
    }
}
```

```hint
`sort`, then print; `dedup`, then print; clone and `retain(|x| x % 2 == 0)`. Note that `-3 % 2` is `-1` in
Rust (as in C++), so test for evenness with `== 0`.
```

```stdin
5 3 8 3 -1 8 4
3 4 6 -5 9
```

```expected
sorted: -1 3 3 4 5 8 8
unique: -1 3 4 5 8
odd removed: 4 8
3 at 1
4 at 2
6 missing, would go at 4
-5 missing, would go at 0
9 missing, would go at 5
```

```stdin

7
```

```expected hidden
sorted:
unique:
odd removed:
7 missing, would go at 0
```

```checks
must \.dedup\(\) :: Remove duplicates with dedup().
must \.retain\( :: Filter in place with retain().
must \.binary_search\( :: Answer the queries with binary_search().
```
:::

:::exercise Sliding window maximum {medium}
For every window of `K` consecutive numbers, print its maximum, in O(n) total using a `VecDeque` of indices
(the classic monotonic deque: the front is the index of the current maximum; values behind a newer, larger
value can never be a maximum again, so they're popped from the back).

**Input:** line 1: `N K` with `1 <= K <= N`. Line 2: `N` integers.
**Output:** the `N - K + 1` maxima on one line, separated by spaces.

```rust starter
use std::collections::VecDeque;
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let (n, k) = (nums[0] as usize, nums[1] as usize);
    let a = &nums[2..2 + n];
    let window: VecDeque<usize> = VecDeque::new();
    let _ = (k, a, window);
}
```

```rust solution
use std::collections::VecDeque;
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let (n, k) = (nums[0] as usize, nums[1] as usize);
    let a = &nums[2..2 + n];
    let mut window: VecDeque<usize> = VecDeque::new();
    let mut out = Vec::new();
    for i in 0..n {
        while window.back().is_some_and(|&j| a[j] <= a[i]) {
            window.pop_back();
        }
        window.push_back(i);
        if window[0] + k <= i {
            window.pop_front();
        }
        if i + 1 >= k {
            out.push(a[window[0]].to_string());
        }
    }
    println!("{}", out.join(" "));
}
```

```hint
For each index `i`: pop from the back while the value there is `<= a[i]`; push `i`; pop the front if it has
left the window (`front + K <= i`); once `i + 1 >= K`, the front holds the maximum.
```

```hint
`window.back().is_some_and(|&j| a[j] <= a[i])` is a tidy loop condition that is false for an empty deque.
```

```stdin
8 3
1 3 -1 -3 5 3 6 7
```

```expected
3 3 5 5 6 7
```

```stdin
5 1
4 -2 0 -2 9
```

```expected
4 -2 0 -2 9
```

```stdin
6 6
2 2 2 1 1 1
```

```expected hidden
2
```

```stdin
7 2
9 8 7 6 5 6 7
```

```expected hidden
9 8 7 6 6 7
```

```checks
must VecDeque\s*<\s*usize\s*> :: Keep the window as a VecDeque of indices.
must pop_front :: Drop indices that left the window from the front.
```
:::

:::exercise Port the priority_queue scheduler {medium}
Port this C++ job scheduler to a `BinaryHeap`.

```cpp
struct Job {
    int priority;
    int arrival;          // increasing counter: 0, 1, 2, ...
    std::string name;
    // "less" = runs later: lower priority, or same priority but arrived later.
    bool operator<(const Job& o) const {
        if (priority != o.priority) return priority < o.priority;
        return arrival > o.arrival;
    }
};

int main() {
    std::priority_queue<Job> q;
    int arrival = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "add") {
            std::string name; int p;
            std::cin >> name >> p;
            q.push({p, arrival++, name});
        } else if (cmd == "run") {
            if (q.empty()) { std::cout << "idle\n"; continue; }
            std::cout << "run " << q.top().name << " (p" << q.top().priority << ")\n";
            q.pop();
        } else if (cmd == "peek") {
            if (q.empty()) std::cout << "idle\n";
            else std::cout << "next " << q.top().name << '\n';
        }
    }
    std::cout << "pending: " << q.size() << '\n';
}
```

The cleanest Rust port derives `Ord` on a struct whose fields come in comparison order, using
`Reverse` for the arrival.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut words = input.split_whitespace();
    while let Some(cmd) = words.next() {
        let _ = cmd;
    }
    println!("pending: 0");
}
```

```rust solution
use std::cmp::Reverse;
use std::collections::BinaryHeap;
use std::io::{self, Read};

#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct Job {
    priority: i64,
    arrival: Reverse<u64>,
    name: String,
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut words = input.split_whitespace();
    let mut q: BinaryHeap<Job> = BinaryHeap::new();
    let mut arrival = 0;
    while let Some(cmd) = words.next() {
        match cmd {
            "add" => {
                let name = words.next().unwrap().to_string();
                let priority = words.next().unwrap().parse().unwrap();
                q.push(Job { priority, arrival: Reverse(arrival), name });
                arrival += 1;
            }
            "run" => match q.pop() {
                Some(j) => println!("run {} (p{})", j.name, j.priority),
                None => println!("idle"),
            },
            "peek" => match q.peek() {
                Some(j) => println!("next {}", j.name),
                None => println!("idle"),
            },
            _ => {}
        }
    }
    println!("pending: {}", q.len());
}
```

```hint
With `#[derive(PartialEq, Eq, PartialOrd, Ord)]` the fields compare in order: `priority` first, then
`arrival: Reverse<u64>` (an earlier arrival is "greater", so it pops first). `name` is never reached because
arrivals are unique.
```

```stdin
add backup 1
add deploy 5
add lint 5
peek
run
run
run
run
```

```expected
next deploy
run deploy (p5)
run lint (p5)
run backup (p1)
idle
pending: 0
```

```stdin
run
add a -2
add b -2
add c 0
peek
run
run
```

```expected hidden
idle
next c
run c (p0)
run a (p-2)
pending: 1
```

```checks
must BinaryHeap :: Use a BinaryHeap.
must Reverse :: Use std::cmp::Reverse to flip the arrival order.
```
:::
