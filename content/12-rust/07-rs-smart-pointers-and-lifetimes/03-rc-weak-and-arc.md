---
title: Rc, Weak and Arc
summary: Shared ownership with Rc versus std::shared_ptr (sizes, layout, read-only access, make_mut), Weak versus weak_ptr and upgrade versus lock, reference cycles that leak in both languages and how Weak breaks them, why Rc can't cross threads while shared_ptr pays for atomics everywhere, and Arc.
---

Sometimes a value has no single owner: a node shared by several graph edges, a configuration read by many
components, a persistent data structure whose versions share their tails. C++ uses `std::shared_ptr`; Rust
has two types for it, **`Rc<T>`** (reference counted, single-threaded) and **`Arc<T>`** (atomically reference
counted, for threads). Both free the value when the last owner goes away.

## Rc versus shared_ptr

:::compare Counting owners
```cpp run
#include <iostream>
#include <memory>
#include <string>

struct Config {
    std::string name;
    ~Config() { std::cout << "free " << name << '\n'; }
};

int main() {
    auto a = std::make_shared<Config>(Config{"prod"});
    std::cout << a.use_count() << '\n';
    {
        auto b = a; // copying the shared_ptr bumps the count
        std::cout << a.use_count() << ' ' << b->name << '\n';
    }
    std::cout << a.use_count() << '\n';
    std::cout << "end of main\n";
}
```

```output
free prod
1
2 prod
1
end of main
free prod
```

```rust run
use std::rc::Rc;

struct Config {
    name: String,
}

impl Drop for Config {
    fn drop(&mut self) {
        println!("free {}", self.name);
    }
}

fn main() {
    let a = Rc::new(Config { name: "prod".into() });
    println!("{}", Rc::strong_count(&a));
    {
        let b = Rc::clone(&a); // an explicit, cheap clone: bumps the count
        println!("{} {}", Rc::strong_count(&a), b.name);
    }
    println!("{}", Rc::strong_count(&a));
    println!("end of main");
}
```

```output
1
2 prod
1
end of main
free prod
```
:::

Look at the first line of the C++ output: `free prod` before anything else. `make_shared<Config>(Config{"prod"})`
builds a temporary `Config`, *copies* it into the shared block, and destroys the temporary, running the
destructor. Rust's `Rc::new(value)` moves the value in; there is no hidden copy and no extra destructor call.

Conventions and differences:

- Write `Rc::clone(&a)` rather than `a.clone()`. Both do the same (bump the count), but the explicit form
  shows the reader it's a cheap pointer copy, not a deep clone.
- An `Rc<T>` is **one pointer** to a heap block holding both counts and the value, always (like `make_shared`).
  A `shared_ptr` is two pointers (object and control block) so it can also adopt an object allocated
  elsewhere, or alias a sub-object. Sizes on x86-64:

:::compare Sizes
```cpp run
#include <iostream>
#include <memory>

int main() {
    std::cout << sizeof(std::shared_ptr<int>) << ' ' << sizeof(std::weak_ptr<int>) << ' '
              << sizeof(std::unique_ptr<int>) << '\n';
}
```

```output
16 16 8
```

```rust run
use std::mem::size_of;
use std::rc::{Rc, Weak};
use std::sync::Arc;

fn main() {
    println!(
        "{} {} {} {} {}",
        size_of::<Rc<i32>>(),
        size_of::<Weak<i32>>(),
        size_of::<Box<i32>>(),
        size_of::<Option<Rc<i32>>>(),
        size_of::<Arc<i32>>()
    );
}
```

```output
8 8 8 8 8
```
:::

## Shared means read-only

`shared_ptr<T>` hands every owner a mutable `T`. Two owners modifying the same object is legal C++ and the
source of many bugs. `Rc<T>` only implements `Deref`, never `DerefMut`: through an `Rc` you get `&T`, so
shared data is immutable by default, consistent with the borrow rules ("shared XOR mutable").

:::compare Mutating through a shared pointer
```cpp run
#include <iostream>
#include <memory>
#include <vector>

int main() {
    auto a = std::make_shared<std::vector<int>>(std::vector<int>{1, 2});
    auto b = a;
    b->push_back(3);              // a sees it too
    std::cout << a->size() << '\n';
}
```

```output
3
```

```rust compile-error
use std::rc::Rc;

fn main() {
    let a = Rc::new(vec![1, 2]);
    let b = Rc::clone(&a);
    b.push(3); // error[E0596]: cannot borrow data in an `Rc` as mutable
    println!("{}", a.len());
}
```
:::

When you do need mutation there are two options. If the owners should share changes, put a `RefCell` (or
`Cell`) inside: `Rc<RefCell<T>>`, next lesson. If each owner should see its own version,
**`Rc::make_mut`** gives copy-on-write: it returns `&mut T`, cloning the value first only if other owners
exist.

```rust run
use std::rc::Rc;

fn main() {
    let mut a = Rc::new(vec![1, 2]);
    let b = Rc::clone(&a);
    Rc::make_mut(&mut a).push(3); // a is shared, so it is cloned first
    println!("{:?} {:?}", a, b);
    Rc::make_mut(&mut a).push(4); // a is now unique: modified in place, no clone
    println!("{:?} {} {}", a, Rc::strong_count(&a), Rc::strong_count(&b));
}
```

```output
[1, 2, 3] [1, 2]
[1, 2, 3, 4] 1 1
```

## Weak references

A `Weak<T>` points to an `Rc`'s allocation without keeping the value alive. To use it you **upgrade** it to an
`Option<Rc<T>>`, which is `None` once the value is gone: `weak_ptr::lock()` returning a possibly-null
`shared_ptr`, but with the `None` case enforced by the type.

:::compare Observing without owning
```cpp run
#include <iostream>
#include <memory>
#include <string>

int main() {
    std::weak_ptr<std::string> w;
    {
        auto s = std::make_shared<std::string>("session-42");
        w = s;
        if (auto p = w.lock()) std::cout << "alive: " << *p << '\n';
        std::cout << w.use_count() << ' ' << w.expired() << '\n';
    }
    std::cout << w.expired() << ' ' << (w.lock() == nullptr) << '\n';
}
```

```output
alive: session-42
1 0
1 1
```

```rust run
use std::rc::{Rc, Weak};

fn main() {
    let w: Weak<String>;
    {
        let s = Rc::new(String::from("session-42"));
        w = Rc::downgrade(&s);
        if let Some(p) = w.upgrade() {
            println!("alive: {p}");
        }
        println!("{} {}", w.strong_count(), Rc::weak_count(&s));
    }
    println!("{} {}", w.strong_count(), w.upgrade().is_none());
}
```

```output
alive: session-42
1 1
0 true
```
:::

Weak references are for **back pointers** (a child's link to its parent, an observer's link to its subject)
and **caches** (keep a value only while someone else uses it).

## Cycles leak

Reference counting can't reclaim a cycle: if `A` owns `B` and `B` owns `A`, both counts stay at 1 forever.
This is identical in both languages, and in both it's a memory leak, not undefined behavior. (Rust's
guarantees are about memory *safety*; leaking is safe, and even possible on purpose with `std::mem::forget`
and `Box::leak`.)

Building a cycle needs mutation after construction, so the Rust version uses a `RefCell` (next lesson) to
set the `next` link:

:::compare Two nodes pointing at each other
```cpp run
#include <iostream>
#include <memory>
#include <string>

struct Node {
    std::string name;
    std::shared_ptr<Node> next;
    ~Node() { std::cout << "free " << name << '\n'; }
};

int main() {
    {
        auto a = std::make_shared<Node>();
        auto b = std::make_shared<Node>();
        a->name = "a";
        b->name = "b";
        a->next = b;
        b->next = a; // cycle
        std::cout << a.use_count() << ' ' << b.use_count() << '\n';
    }
    std::cout << "scope ended, nothing was freed\n";
}
```

```output
2 2
scope ended, nothing was freed
```

```rust run
use std::cell::RefCell;
use std::rc::Rc;

struct Node {
    name: String,
    next: RefCell<Option<Rc<Node>>>,
}

impl Drop for Node {
    fn drop(&mut self) {
        println!("free {}", self.name);
    }
}

fn main() {
    {
        let a = Rc::new(Node { name: "a".into(), next: RefCell::new(None) });
        let b = Rc::new(Node { name: "b".into(), next: RefCell::new(None) });
        *a.next.borrow_mut() = Some(Rc::clone(&b));
        *b.next.borrow_mut() = Some(Rc::clone(&a)); // cycle
        println!("{} {}", Rc::strong_count(&a), Rc::strong_count(&b));
    }
    println!("scope ended, nothing was freed");
}
```

```output
2 2
scope ended, nothing was freed
```
:::

The fix is also the same in both: make one direction of the cycle weak (`std::weak_ptr` / `Weak`). In a tree,
parents own children (`Rc`) and children point back with `Weak`; in a doubly linked list, `next` is strong
and `prev` is weak. Lesson 5 shows why that gets painful, and the next lesson shows an alternative that avoids
reference counting entirely.

## Rc can't cross threads; Arc can

`Rc` updates its counts with ordinary, non-atomic increments, which makes it fast and makes it a data race if
two threads clone the same `Rc` at once. So `Rc` doesn't implement `Send`, and the compiler refuses to move one
into another thread:

```rust compile-error
use std::rc::Rc;
use std::thread;

fn main() {
    let data = Rc::new(vec![1, 2, 3]);
    let d = Rc::clone(&data);
    let h = thread::spawn(move || d.len());
    // error[E0277]: `Rc<Vec<i32>>` cannot be sent between threads safely
    println!("{}", h.join().unwrap());
}
```

C++ has a single `shared_ptr`, and its control block uses atomic operations whenever the program might be
multithreaded, so even single-threaded code pays for atomics (libstdc++ checks at run time whether threads
exist). Rust lets you choose the cheap `Rc` and, if you choose wrong, it's a compile error rather than a
race. `Arc<T>` is the thread-safe version: same API, atomic counts.

:::compare Sharing read-only data with worker threads
```cpp run
#include <iostream>
#include <memory>
#include <numeric>
#include <thread>
#include <vector>

int main() {
    auto data = std::make_shared<const std::vector<int>>(std::vector<int>{1, 2, 3, 4, 5, 6});
    std::vector<long> sums(2);
    std::vector<std::thread> workers;
    for (int t = 0; t < 2; ++t) {
        workers.emplace_back([data, t, &sums] { // copies the shared_ptr: atomic increment
            auto mid = data->begin() + 3;
            sums[t] = t == 0 ? std::accumulate(data->begin(), mid, 0L) : std::accumulate(mid, data->end(), 0L);
        });
    }
    for (auto& w : workers) w.join();
    std::cout << sums[0] << ' ' << sums[1] << ' ' << data.use_count() << '\n';
}
```

```output
6 15 1
```

```rust run
use std::sync::Arc;
use std::thread;

fn main() {
    let data = Arc::new(vec![1, 2, 3, 4, 5, 6]);
    let mut handles = Vec::new();
    for t in 0..2 {
        let d = Arc::clone(&data); // atomic increment
        handles.push(thread::spawn(move || {
            let half = if t == 0 { &d[..3] } else { &d[3..] };
            half.iter().sum::<i64>()
        }));
    }
    let sums: Vec<i64> = handles.into_iter().map(|h| h.join().unwrap()).collect();
    println!("{} {} {}", sums[0], sums[1], Arc::strong_count(&data));
}
```

```output
6 15 1
```
:::

Notice the C++ lambda also captured `sums` by reference and wrote to it from two threads: correct here because
each thread writes a different element, but nothing checks that. The Rust threads *return* their results
through `join()`, so there's no shared mutable state at all. When threads must share mutable state, Rust uses
`Arc<Mutex<T>>` or `Arc<RwLock<T>>`; the thread-safe counterparts of `Rc<RefCell<T>>`. (And for threads that
don't outlive the current function, `std::thread::scope` lets them borrow local data directly, without `Arc`.)

:::quiz
What does this print?

```rust
use std::rc::Rc;
let a = Rc::new(5);
let b = Rc::clone(&a);
let w = Rc::downgrade(&b);
drop(a);
println!("{} {} {:?}", Rc::strong_count(&b), Rc::weak_count(&b), w.upgrade());
```

- [ ] `2 1 Some(5)`
- [x] `1 1 Some(5)`
- [ ] `1 0 None`
- [ ] It does not compile: `a` was used after `b` cloned it

Dropping `a` removes one strong owner; `b` keeps the value alive, so the weak pointer still upgrades.
:::

:::quiz
Which statements about `Rc<T>` are true?

- [x] It is 8 bytes on x86-64, because counts and value live in one heap block
- [ ] It allows mutation through any clone, like `shared_ptr<T>`
- [x] Moving one into `std::thread::spawn` is a compile error
- [ ] A cycle of `Rc`s is undefined behavior

`Rc` gives shared (`&T`) access only, isn't `Send`, and a cycle is a (safe) leak.
:::

:::exercise Reference count tracker {easy}
Simulate owners of shared strings and watch the counts.

**Input:** commands, one per line:
- `new H TEXT`: handle `H` owns a new `Rc<String>` holding `TEXT` (if `H` already held something, that
  ownership is released first);
- `share H2 H1`: `H2` becomes another owner of `H1`'s value (`Rc::clone`), releasing whatever `H2` held;
- `release H`: handle `H` stops owning its value;
- `count H`: print `H: TEXT strong=S weak=W`, or `H: none` if `H` holds nothing;
- `watch W H`: weak handle `W` observes `H`'s value (`Rc::downgrade`);
- `check W`: print `W: alive TEXT` if the observed value still exists, else `W: gone` (also for unknown `W`).

Keep the strong handles in a `HashMap<String, Rc<String>>` and the weak ones in a
`HashMap<String, Weak<String>>`.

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
use std::collections::HashMap;
use std::io::{self, Read};
use std::rc::{Rc, Weak};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut strong: HashMap<String, Rc<String>> = HashMap::new();
    let mut weak: HashMap<String, Weak<String>> = HashMap::new();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["new", h, text] => {
                strong.insert(h.to_string(), Rc::new(text.to_string()));
            }
            ["share", h2, h1] => {
                if let Some(rc) = strong.get(*h1).cloned() {
                    strong.insert(h2.to_string(), rc);
                }
            }
            ["release", h] => {
                strong.remove(*h);
            }
            ["count", h] => match strong.get(*h) {
                Some(rc) => println!("{h}: {rc} strong={} weak={}", Rc::strong_count(rc), Rc::weak_count(rc)),
                None => println!("{h}: none"),
            },
            ["watch", w, h] => {
                if let Some(rc) = strong.get(*h) {
                    weak.insert(w.to_string(), Rc::downgrade(rc));
                }
            }
            ["check", w] => match weak.get(*w).and_then(Weak::upgrade) {
                Some(rc) => println!("{w}: alive {rc}"),
                None => println!("{w}: gone"),
            },
            _ => {}
        }
    }
}
```

```hint
`HashMap::insert` returns and drops the old value, which releases that ownership automatically; `remove`
does the same for `release`. `strong.get(h1).cloned()` clones the `Rc` (a count bump, not a string copy).
```

```hint
While you hold an upgraded `Rc` from `check`, the strong count is one higher. Let it drop before the next
`count`, which happens naturally if you only use it inside the `match` arm.
```

```stdin
new a hello
count a
share b a
share c b
count a
watch w a
count c
release a
release b
check w
release c
check w
count a
```

```expected
a: hello strong=1 weak=0
a: hello strong=3 weak=0
c: hello strong=3 weak=1
w: alive hello
w: gone
a: none
```

```stdin
new x one
new y two
share x y
count x
count y
watch w1 x
new y three
count x
check w1
check nope
release x
check w1
```

```expected hidden
x: two strong=2 weak=0
y: two strong=2 weak=0
x: two strong=1 weak=1
w1: alive two
nope: gone
w1: gone
```

```checks
must Rc::downgrade :: Create weak handles with Rc::downgrade.
must \.upgrade\b|Weak::upgrade :: Check weak handles by upgrading them.
```
:::

:::exercise Persistent stacks with shared tails {medium}
A **persistent** stack never changes; pushing creates a new version that shares the old one as its tail.
With `Rc`, many versions share nodes safely, and a node is freed when no version reaches it any more.

```rust
struct Node {
    value: i64,
    next: Option<Rc<Node>>,
}
```

A version is an `Option<Rc<Node>>` (its top node). Keep named versions in a `HashMap<String, Option<Rc<Node>>>`.

**Input:** commands, one per line:
- `empty V`: version `V` is the empty stack;
- `push NEW OLD X`: `NEW` is `OLD` with `X` on top (`OLD` is unchanged);
- `pop NEW OLD`: `NEW` is `OLD` without its top; prints `popped X`, or `empty` (then `NEW` is also empty);
- `show V`: `V: [TOP ... BOTTOM]`;
- `owners V`: `V: top shared by N`, the strong count of `V`'s top node (how many versions and nodes point at
  it), or `V: empty`.

Names on the left of `push`/`pop`/`empty` may replace existing versions; versions named on the right always
exist.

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
use std::collections::HashMap;
use std::io::{self, Read};
use std::rc::Rc;

struct Node {
    value: i64,
    next: Option<Rc<Node>>,
}

type Version = Option<Rc<Node>>;

fn values(v: &Version) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = v.as_ref();
    while let Some(n) = cur {
        out.push(n.value.to_string());
        cur = n.next.as_ref();
    }
    out
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut versions: HashMap<String, Version> = HashMap::new();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["empty", v] => {
                versions.insert(v.to_string(), None);
            }
            ["push", new, old, x] => {
                let next = versions[*old].clone();
                let node = Rc::new(Node { value: x.parse().unwrap(), next });
                versions.insert(new.to_string(), Some(node));
            }
            ["pop", new, old] => {
                let top = versions[*old].clone();
                let rest = match &top {
                    Some(n) => {
                        println!("popped {}", n.value);
                        n.next.clone()
                    }
                    None => {
                        println!("empty");
                        None
                    }
                };
                drop(top);
                versions.insert(new.to_string(), rest);
            }
            ["show", v] => println!("{v}: [{}]", values(&versions[*v]).join(" ")),
            ["owners", v] => match &versions[*v] {
                Some(n) => println!("{v}: top shared by {}", Rc::strong_count(n)),
                None => println!("{v}: empty"),
            },
            _ => {}
        }
    }
}
```

```hint
Pushing is `Some(Rc::new(Node { value: x, next: old_version.clone() }))`: cloning an `Option<Rc<Node>>`
clones the `Rc`, sharing the whole old stack in O(1).
```

```hint
Count carefully in `pop`: if you keep a clone of the old top alive while printing `owners` later, the count is
off by one. Drop temporaries before inserting the new version.
```

```stdin
empty e
push a e 1
push b a 2
push c a 3
show b
show c
owners a
pop d b
show d
owners a
pop f e
show f
```

```expected
b: [2 1]
c: [3 1]
a: top shared by 3
popped 2
d: [1]
a: top shared by 4
empty
f: []
```

```stdin
empty s
push s s 10
push s s 20
push t s 30
owners s
push s s 40
owners t
pop t t
owners s
pop u s
show u
owners u
show s
```

```expected hidden
s: top shared by 2
t: top shared by 1
popped 30
s: top shared by 1
popped 40
u: [20 10]
u: top shared by 3
s: [40 20 10]
```

```checks
must Option\s*<\s*Rc\s*<\s*Node\s*>\s*> :: Link the nodes with Option<Rc<Node>>.
must Rc::strong_count :: Report sharing with Rc::strong_count.
```
:::

:::exercise Parallel word count with Arc {medium}
Count words with several threads that share the input through an `Arc`.

**Input:** the first line is `T`, the number of worker threads (1 to 8). The remaining lines are text; words
are whitespace-separated and compared exactly.
**Output:** first `lines per worker: N1 N2 ...` (worker `t` handles the text lines whose 0-based index `i`
satisfies `i % T == t`). Then every word with its total count, as `WORD COUNT`, sorted by count descending then
word ascending.

Put the lines in an `Arc<Vec<String>>`, spawn `T` threads with `std::thread::spawn`, each given an
`Arc::clone`, and have each thread **return** its own `BTreeMap<String, usize>`; merge the results after
`join`. The output must not depend on how the threads are scheduled.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let t: usize = lines.next().unwrap().trim().parse().unwrap();
    let text: Vec<String> = lines.map(String::from).collect();
    println!("lines per worker: {} {}", t, text.len());
}
```

```rust solution
use std::collections::BTreeMap;
use std::io::{self, Read};
use std::sync::Arc;
use std::thread;

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let t: usize = lines.next().unwrap().trim().parse().unwrap();
    let text: Arc<Vec<String>> = Arc::new(lines.map(String::from).collect());
    let mut handles = Vec::new();
    for worker in 0..t {
        let text = Arc::clone(&text);
        handles.push(thread::spawn(move || {
            let mut counts: BTreeMap<String, usize> = BTreeMap::new();
            let mut handled = 0;
            for line in text.iter().skip(worker).step_by(t) {
                handled += 1;
                for w in line.split_whitespace() {
                    *counts.entry(w.to_string()).or_insert(0) += 1;
                }
            }
            (handled, counts)
        }));
    }
    let mut per_worker = Vec::new();
    let mut total: BTreeMap<String, usize> = BTreeMap::new();
    for h in handles {
        let (handled, counts) = h.join().unwrap();
        per_worker.push(handled.to_string());
        for (w, n) in counts {
            *total.entry(w).or_insert(0) += n;
        }
    }
    println!("lines per worker: {}", per_worker.join(" "));
    let mut rows: Vec<(String, usize)> = total.into_iter().collect();
    rows.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    for (w, n) in rows {
        println!("{w} {n}");
    }
}
```

```hint
`let text = Arc::clone(&text);` inside the loop, then `thread::spawn(move || { ... })` moves that clone into
the thread. The worker's lines are `text.iter().skip(worker).step_by(t)`.
```

```hint
Join the handles **in spawn order** and merge each returned map into a total: that's deterministic no matter
which thread finished first.
```

```stdin
2
the cat
the dog
a cat
```

```expected
lines per worker: 2 1
cat 2
the 2
a 1
dog 1
```

```stdin
3
x
```

```expected hidden
lines per worker: 1 0 0
x 1
```

```stdin
4
b a
a b
c
a
a a
```

```expected hidden
lines per worker: 2 1 1 1
a 5
b 2
c 1
```

```checks
must Arc::clone|Arc::new :: Share the input through an Arc.
must thread::spawn :: Use std::thread::spawn for the workers.
```
:::
