---
title: Cell, RefCell and Interior Mutability
summary: Interior mutability versus mutable members and const_cast, Cell for Copy values, RefCell and borrow checking moved to run time (and the panic you get on a double borrow), try_borrow, Rc<RefCell<T>> for shared mutable state, the threaded equivalents, and why graphs in Rust are often better as arenas with indices.
---

The borrow rules ("many `&T` or one `&mut T`") are checked at compile time, and occasionally they're too
strict: a cache updated inside a method that logically doesn't modify the object, a counter shared by
several owners, a graph where nodes point at each other. **Interior mutability** types allow mutation
through a shared reference `&T`, with the safety check moved somewhere else: `Cell` makes aliasing harmless by
never handing out references to its contents, and `RefCell` checks the borrow rules at run time.

C++ has two loose equivalents, and both are weaker:

- a **`mutable` member** can be modified in a `const` member function. Nothing checks that the modification
  is invisible or thread-safe; it's a promise.
- **`const_cast`** removes `const`. Modifying an object that was *defined* `const` through it is undefined
  behavior. Rust has no counterpart: turning a `&T` into a `&mut T` is always undefined behavior, and the only
  legal way to mutate through `&T` is a type built on `UnsafeCell`, such as `Cell`, `RefCell`, `Mutex` or the
  atomics.

## Cell: for small Copy values

`Cell<T>` lets you `get` a copy of the value and `set` a new one through `&self`. It never gives out a
reference to the inside, so there's nothing that could dangle or alias, and it costs nothing: a `Cell<u32>`
is a `u32`.

:::compare A counter updated in a read-only method
```cpp run
#include <iostream>
#include <string>

class Doc {
    std::string text;
    mutable int reads = 0;   // may change in const methods
public:
    explicit Doc(std::string t) : text(std::move(t)) {}
    const std::string& read() const { ++reads; return text; }
    int read_count() const { return reads; }
};

int main() {
    const Doc d("hello");
    d.read();
    d.read();
    std::cout << d.read() << ' ' << d.read_count() << '\n';
}
```

```output
hello 3
```

```rust run
use std::cell::Cell;

struct Doc {
    text: String,
    reads: Cell<u32>, // can change through &self
}

impl Doc {
    fn read(&self) -> &str {
        self.reads.set(self.reads.get() + 1);
        &self.text
    }
    fn read_count(&self) -> u32 { self.reads.get() }
}

fn main() {
    let d = Doc { text: "hello".into(), reads: Cell::new(0) };
    d.read();
    d.read();
    println!("{} {} {}", d.read(), d.read_count(), std::mem::size_of::<Cell<u32>>());
}
```

```output
hello 3 4
```
:::

`Cell` also works for non-`Copy` types through `replace`, `take` and `swap`, which move whole values in and
out. What it can't do is give you `&T` to the contents; for that you need `RefCell`.

## RefCell: borrow checking at run time

`RefCell<T>` hands out references to its contents through `borrow()` (a `Ref<T>`, which acts like `&T`) and
`borrow_mut()` (a `RefMut<T>`, like `&mut T`). It counts the active borrows, and if you break the rules (a
`borrow_mut` while another borrow is alive) it **panics** instead of letting two aliases exist.

The C++ equivalent of that situation is a real bug class: modifying a container while something else is
iterating over it, through a different path, such as a callback.

:::compare Modifying a list while iterating over it
```cpp
#include <iostream>
#include <vector>

struct Registry {
    std::vector<int> items{1, 2, 3};
    void add(int x) { items.push_back(x); }
};

int main() {
    Registry r;
    Registry& other = r;             // another path to the same object
    for (int x : r.items) {          // iterators into r.items...
        if (x == 2) other.add(20);   // ...invalidated by a reallocation: undefined behavior
        std::cout << x << '\n';
    }
}
```

```rust run panics
use std::cell::RefCell;
use std::rc::Rc;

struct Registry {
    items: RefCell<Vec<i32>>,
}

impl Registry {
    fn add(&self, x: i32) {
        self.items.borrow_mut().push(x); // panics if anyone holds a borrow
    }
}

fn main() {
    let r = Rc::new(Registry { items: RefCell::new(vec![1, 2, 3]) });
    let other = Rc::clone(&r);
    for x in r.items.borrow().iter() {
        println!("{x}");
        if *x == 2 {
            other.add(20); // panics: "RefCell already borrowed"
        }
    }
}
```

```output
1
2
```
:::

The C++ program may print garbage, crash, or appear to work. The Rust program can't be compiled into a data
race or a dangling iterator: at worst it stops with a clear message pointing at the `borrow_mut` call. The
price is a run-time check (an integer counter, not atomic) on every borrow, and a failure mode that is now a
panic in production instead of a compile error. So use `RefCell` sparingly, keep borrows short, and never hold
a `Ref`/`RefMut` across a call that might borrow the same cell again.

When a conflict is possible and you'd rather handle it, `try_borrow` and `try_borrow_mut` return a `Result`:

```rust run
use std::cell::RefCell;

fn main() {
    let log = RefCell::new(vec![String::from("start")]);
    let reader = log.borrow();
    match log.try_borrow_mut() {
        Ok(mut w) => w.push("write".into()),
        Err(_) => println!("busy: {} entries being read", reader.len()),
    }
    drop(reader); // end the shared borrow
    log.borrow_mut().push("write".into());
    println!("{:?}", log.borrow());
}
```

```output
busy: 1 entries being read
["start", "write"]
```

## Rc<RefCell<T>>: shared and mutable

`Rc` gives shared ownership but only shared (`&`) access; `RefCell` gives mutation through `&`. Together they
give what `std::shared_ptr<T>` gives by default: several owners that can all modify the value.

:::compare A joint account with two holders
```cpp run
#include <iostream>
#include <memory>
#include <string>

struct Account { long balance = 0; };

struct Customer {
    std::string name;
    std::shared_ptr<Account> account;
    void deposit(long amount) { account->balance += amount; }
};

int main() {
    auto joint = std::make_shared<Account>();
    Customer ann{"ann", joint};
    Customer bob{"bob", joint};
    ann.deposit(100);
    bob.deposit(50);
    std::cout << ann.account->balance << ' ' << joint.use_count() << '\n';
}
```

```output
150 3
```

```rust run
use std::cell::RefCell;
use std::rc::Rc;

struct Account { balance: i64 }

struct Customer {
    name: String,
    account: Rc<RefCell<Account>>,
}

impl Customer {
    fn deposit(&self, amount: i64) {
        self.account.borrow_mut().balance += amount;
    }
}

fn main() {
    let joint = Rc::new(RefCell::new(Account { balance: 0 }));
    let ann = Customer { name: "ann".into(), account: Rc::clone(&joint) };
    let bob = Customer { name: "bob".into(), account: Rc::clone(&joint) };
    ann.deposit(100);
    bob.deposit(50);
    println!("{} {} {}", ann.account.borrow().balance, Rc::strong_count(&joint), bob.name.len() + ann.name.len());
}
```

```output
150 3 6
```
:::

The Rust version is noisier, deliberately: the type `Rc<RefCell<Account>>` announces "shared, mutable,
checked at run time", where `std::shared_ptr<Account>` looks the same whether the sharing is benign or a
source of action at a distance.

For threads the same pattern uses thread-safe types: `Arc<Mutex<T>>` (or `Arc<RwLock<T>>`) instead of
`Rc<RefCell<T>>`, and `AtomicU32` and friends instead of `Cell<u32>`. `RefCell` and `Cell` aren't `Sync`, so
sharing them across threads is a compile error. Related single-threaded helpers: `OnceCell` (set once, then
read-only, good for lazy initialization) and `LazyCell`.

## Graphs: Rc<RefCell<Node>> versus an arena

The textbook way to build a graph of shared, mutable nodes is `Rc<RefCell<Node>>` with `Weak` for back
edges. It works, but it's heavy: every node is a separate allocation with two counts and a borrow flag, every
access is `node.borrow().edges...`, cycles must be broken by hand with `Weak`, and a borrow held at the wrong
moment panics.

Rust programmers usually prefer an **arena**: store all nodes in one `Vec` and refer to them by index. Ownership
becomes trivial (the `Vec` owns everything), cycles are just numbers, and there's no run-time borrow
tracking. Many C++ code bases do the same for performance; the typical C++ alternative is owning
`unique_ptr`s plus raw pointers for edges:

:::compare A small directed graph
```cpp run
#include <iostream>
#include <memory>
#include <string>
#include <vector>

struct Node {
    std::string name;
    std::vector<Node*> out;   // non-owning edges
};

int main() {
    std::vector<std::unique_ptr<Node>> nodes;
    for (const char* n : {"a", "b", "c"}) nodes.push_back(std::make_unique<Node>(Node{n, {}}));
    nodes[0]->out.push_back(nodes[1].get());
    nodes[1]->out.push_back(nodes[2].get());
    nodes[2]->out.push_back(nodes[0].get()); // a cycle is fine
    for (const auto& n : nodes) {
        std::cout << n->name << " ->";
        for (const Node* m : n->out) std::cout << ' ' << m->name;
        std::cout << '\n';
    }
    // erasing nodes[1] would leave a dangling pointer in a's edge list
}
```

```output
a -> b
b -> c
c -> a
```

```rust run
struct Node {
    name: String,
    out: Vec<usize>, // indices into the arena
}

struct Graph {
    nodes: Vec<Node>,
}

impl Graph {
    fn add(&mut self, name: &str) -> usize {
        self.nodes.push(Node { name: name.into(), out: Vec::new() });
        self.nodes.len() - 1
    }
    fn edge(&mut self, from: usize, to: usize) {
        self.nodes[from].out.push(to);
    }
}

fn main() {
    let mut g = Graph { nodes: Vec::new() };
    let a = g.add("a");
    let b = g.add("b");
    let c = g.add("c");
    g.edge(a, b);
    g.edge(b, c);
    g.edge(c, a); // a cycle is fine
    for n in &g.nodes {
        let names: Vec<&str> = n.out.iter().map(|&i| g.nodes[i].name.as_str()).collect();
        println!("{} -> {}", n.name, names.join(" "));
    }
}
```

```output
a -> b
b -> c
c -> a
```
:::

An index can still go *stale*: remove a node and reuse its slot, and an old index silently refers to the new
occupant. That's a logic bug, not memory corruption (the index is bounds-checked and always points at a valid
`Node`), and **generational indices** (a slot index plus a generation counter checked on access) prevent it.
Compared with the C++ version, the worst case went from undefined behavior to a wrong answer or a panic.

> **Tip:** when the borrow checker fights a pointer-heavy design, the answer is often "use indices", not
> "add `Rc<RefCell<...>>` until it compiles".

:::quiz
What happens when this runs?

```rust
let c = std::cell::RefCell::new(5);
let a = c.borrow();
let b = c.borrow();
println!("{}", *a + *b);
let mut m = c.borrow_mut();
*m += 1;
```

- [ ] It does not compile: two borrows of `c`
- [ ] It prints `10`, then `m` waits for `a` and `b` to be dropped
- [x] It prints `10`, then panics at `borrow_mut` because `a` and `b` are still alive
- [ ] It prints `10` and `c` becomes 6

Many shared borrows are fine. `a` and `b` live until the end of the scope (a `Ref` is dropped at scope end, not
after its last use), so `borrow_mut` finds active borrows and panics. A `RefCell` never blocks; that's what
`Mutex` does.
:::

:::quiz
Which is the right tool for each job? Select the **correct** pairings.

- [x] A hit counter incremented inside a `&self` method: `Cell<u64>`
- [ ] A cache shared between threads: `Rc<RefCell<HashMap<K, V>>>`
- [x] A list that several owners in one thread can all append to: `Rc<RefCell<Vec<T>>>`
- [x] A graph with cycles and frequent traversals: a `Vec` of nodes with `usize` edges

Across threads you need `Arc<Mutex<...>>` (or `RwLock`); `Rc` and `RefCell` are single-threaded and the
compiler enforces it.
:::

:::exercise Memoized Fibonacci behind &self {easy}
Write a memoizing calculator whose `fib` method takes **`&self`** (so it can be shared freely) but still fills
a cache and counts its work.

```rust
struct Memo {
    cache: RefCell<HashMap<u64, u64>>,
    computed: Cell<u64>, // number of values computed (cache misses) so far
}
```

`fib(0) = 0`, `fib(1) = 1`, and `fib(n) = fib(n-1) + fib(n-2)`, computed recursively through the cache, so
each value is computed at most once over the whole run.

**Input:** one `n` per line (`0 <= n <= 90`).
**Output:** per line, `fib(N) = V (+K computed)`, where `K` is how many new values this query computed.

```rust starter
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::io::{self, Read};

struct Memo {
    cache: RefCell<HashMap<u64, u64>>,
    computed: Cell<u64>,
}

impl Memo {
    fn fib(&self, n: u64) -> u64 {
        if n < 2 { n } else { self.fib(n - 1) + self.fib(n - 2) }
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let memo = Memo { cache: RefCell::new(HashMap::new()), computed: Cell::new(0) };
    for line in input.lines() {
        let n: u64 = line.trim().parse().unwrap();
        if n > 30 {
            continue;
        }
        println!("fib({n}) = {} (+0 computed)", memo.fib(n));
    }
}
```

```rust solution
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::io::{self, Read};

struct Memo {
    cache: RefCell<HashMap<u64, u64>>,
    computed: Cell<u64>,
}

impl Memo {
    fn fib(&self, n: u64) -> u64 {
        if let Some(&v) = self.cache.borrow().get(&n) {
            return v;
        }
        let v = if n < 2 { n } else { self.fib(n - 1) + self.fib(n - 2) };
        self.cache.borrow_mut().insert(n, v);
        self.computed.set(self.computed.get() + 1);
        v
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let memo = Memo { cache: RefCell::new(HashMap::new()), computed: Cell::new(0) };
    for line in input.lines() {
        let n: u64 = line.trim().parse().unwrap();
        let before = memo.computed.get();
        let v = memo.fib(n);
        println!("fib({n}) = {v} (+{} computed)", memo.computed.get() - before);
    }
}
```

```hint
Check the cache with a **short** borrow: `if let Some(&v) = self.cache.borrow().get(&n) { return v; }`. The
`Ref` is dropped at the end of that statement, so the recursive calls below can borrow again.
```

```hint
Holding `self.cache.borrow_mut()` across the recursive calls would panic with "RefCell already borrowed". Compute
first, then `self.cache.borrow_mut().insert(n, v)`.
```

```stdin
10
10
12
0
```

```expected
fib(10) = 55 (+11 computed)
fib(10) = 55 (+0 computed)
fib(12) = 144 (+2 computed)
fib(0) = 0 (+0 computed)
```

```stdin
90
1
91
```

```expected hidden
fib(90) = 2880067194370816120 (+91 computed)
fib(1) = 1 (+0 computed)
fib(91) = 4660046610375530309 (+1 computed)
```

```checks
must fn\s+fib\s*\(\s*&self :: fib must take &self.
must \.borrow_mut\(\) :: Fill the cache through RefCell::borrow_mut.
```
:::

:::exercise Port the joint accounts {medium}
Port this C++ banking model, where accounts are shared between customers with `std::shared_ptr`, to
`Rc<RefCell<Account>>`.

```cpp
struct Account { std::string id; long balance = 0; };
std::map<std::string, std::shared_ptr<Account>> accounts;                 // by id
std::map<std::string, std::vector<std::shared_ptr<Account>>> customers;   // name -> linked accounts

// open ACC                -> creates an account with balance 0 ("exists ACC" if it already exists)
// link CUST ACC           -> customer CUST (created on first use) shares ownership of ACC
// deposit CUST ACC N      -> if CUST is linked to ACC: balance += N, print "ACC: BALANCE"
// withdraw CUST ACC N     -> same, but "insufficient funds in ACC" if N > balance
//                            (unlinked customer or unknown account: "denied")
// close ACC               -> remove the bank's handle; customers keep theirs, so the account lives on
// owners ACC              -> "ACC: N owners" (use_count, counting the bank's handle if still open)
//                            only for open accounts; otherwise "unknown ACC"
// report CUST             -> "CUST: ACC=BAL ACC=BAL total=T" in link order ("CUST: total=0" if none)
```

Notes: `deposit`/`withdraw` also work on closed accounts, as long as the customer is linked. Treat a missing
`CUST` in `report` as having no accounts.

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
use std::cell::RefCell;
use std::collections::HashMap;
use std::io::{self, Read};
use std::rc::Rc;

struct Account {
    id: String,
    balance: i64,
}

type Shared = Rc<RefCell<Account>>;

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut accounts: HashMap<String, Shared> = HashMap::new();
    let mut customers: HashMap<String, Vec<Shared>> = HashMap::new();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["open", acc] => {
                if accounts.contains_key(*acc) {
                    println!("exists {acc}");
                } else {
                    accounts.insert(acc.to_string(), Rc::new(RefCell::new(Account { id: acc.to_string(), balance: 0 })));
                }
            }
            ["link", cust, acc] => {
                if let Some(a) = accounts.get(*acc) {
                    customers.entry(cust.to_string()).or_default().push(Rc::clone(a));
                }
            }
            [op @ ("deposit" | "withdraw"), cust, acc, n] => {
                let n: i64 = n.parse().unwrap();
                let linked = customers.get(*cust).and_then(|v| v.iter().find(|a| a.borrow().id == *acc));
                match linked {
                    None => println!("denied"),
                    Some(a) => {
                        let mut a = a.borrow_mut();
                        if *op == "withdraw" && n > a.balance {
                            println!("insufficient funds in {acc}");
                        } else {
                            a.balance += if *op == "deposit" { n } else { -n };
                            println!("{acc}: {}", a.balance);
                        }
                    }
                }
            }
            ["close", acc] => {
                accounts.remove(*acc);
            }
            ["owners", acc] => match accounts.get(*acc) {
                Some(a) => println!("{acc}: {} owners", Rc::strong_count(a)),
                None => println!("unknown {acc}"),
            },
            ["report", cust] => {
                let mut parts = Vec::new();
                let mut total = 0;
                for a in customers.get(*cust).map(|v| v.as_slice()).unwrap_or(&[]) {
                    let a = a.borrow();
                    parts.push(format!("{}={}", a.id, a.balance));
                    total += a.balance;
                }
                parts.push(format!("total={total}"));
                println!("{cust}: {}", parts.join(" "));
            }
            _ => {}
        }
    }
}
```

```hint
Every place the C++ code copies a `shared_ptr`, the Rust code calls `Rc::clone`. Every `->balance += ...`
becomes `.borrow_mut().balance += ...`, and every read `.borrow().balance`.
```

```hint
Keep the `RefMut` from `borrow_mut()` in a local (`let mut a = a.borrow_mut();`) for the whole
check-then-update, so you borrow once. Don't call `borrow()` on the same account while it's alive.
```

```stdin
open j1
open s1
link ann j1
link bob j1
link bob s1
deposit ann j1 100
deposit bob j1 50
withdraw bob s1 10
deposit bob s1 30
owners j1
deposit cy j1 5
report bob
close j1
owners j1
withdraw ann j1 120
withdraw ann j1 150
report ann
```

```expected
j1: 100
j1: 150
insufficient funds in s1
s1: 30
j1: 3 owners
denied
bob: j1=150 s1=30 total=180
unknown j1
j1: 30
insufficient funds in j1
ann: j1=30 total=30
```

```stdin
report nobody
open a
open a
link x a
link x a
owners a
deposit x a 7
report x
deposit x b 1
```

```expected hidden
nobody: total=0
exists a
a: 3 owners
a: 7
x: a=7 a=7 total=14
denied
```

```checks
must Rc\s*<\s*RefCell\s*<\s*Account\s*>\s*> :: Share the accounts as Rc<RefCell<Account>>.
must Rc::strong_count :: Report owners with Rc::strong_count.
```
:::

:::exercise Dependency graph in an arena {hard}
Build a directed dependency graph stored as an **arena** (a `Vec` of nodes with `usize` edges; no `Rc`,
no `RefCell`) and answer queries about it.

**Input:** commands, one per line:
- `node NAME`: add a node (prints `exists NAME` if it already exists);
- `dep A B`: `A` depends on `B` (an edge `A -> B`); both must exist, else print `unknown NAME` for the first
  missing one. Duplicate edges are ignored;
- `undep A B`: remove that edge if present (silently ignore otherwise; unknown names as for `dep`);
- `order`: a build order in which every node comes **after** everything it depends on. When several nodes
  are ready, pick the alphabetically smallest. Print `order: N1 N2 ...`, or `cycle: N1 N2 ...` listing (in
  alphabetical order) the nodes that could not be ordered;
- `needs NAME`: everything `NAME` depends on, directly or indirectly, in alphabetical order:
  `needs NAME: ...` (`unknown NAME` if it doesn't exist).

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
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};
use std::io::{self, Read};

struct Node {
    name: String,
    deps: Vec<usize>,
}

#[derive(Default)]
struct Graph {
    nodes: Vec<Node>,
    index: HashMap<String, usize>,
}

impl Graph {
    fn id(&self, name: &str) -> Result<usize, String> {
        self.index.get(name).copied().ok_or_else(|| format!("unknown {name}"))
    }

    fn order(&self) -> Result<Vec<usize>, Vec<usize>> {
        let n = self.nodes.len();
        let mut remaining: Vec<usize> = self.nodes.iter().map(|nd| nd.deps.len()).collect();
        let mut dependents: Vec<Vec<usize>> = vec![Vec::new(); n];
        for (i, nd) in self.nodes.iter().enumerate() {
            for &d in &nd.deps {
                dependents[d].push(i);
            }
        }
        let mut ready: BinaryHeap<Reverse<(&str, usize)>> = (0..n)
            .filter(|&i| remaining[i] == 0)
            .map(|i| Reverse((self.nodes[i].name.as_str(), i)))
            .collect();
        let mut out = Vec::new();
        while let Some(Reverse((_, i))) = ready.pop() {
            out.push(i);
            for &j in &dependents[i] {
                remaining[j] -= 1;
                if remaining[j] == 0 {
                    ready.push(Reverse((self.nodes[j].name.as_str(), j)));
                }
            }
        }
        if out.len() == n { Ok(out) } else { Err((0..n).filter(|&i| remaining[i] > 0).collect()) }
    }

    fn needs(&self, start: usize) -> Vec<usize> {
        let mut seen = vec![false; self.nodes.len()];
        let mut stack = vec![start];
        while let Some(i) = stack.pop() {
            for &d in &self.nodes[i].deps {
                if !seen[d] {
                    seen[d] = true;
                    stack.push(d);
                }
            }
        }
        (0..self.nodes.len()).filter(|&i| seen[i] && i != start).collect()
    }

    fn names(&self, ids: &[usize], sort: bool) -> String {
        let mut v: Vec<&str> = ids.iter().map(|&i| self.nodes[i].name.as_str()).collect();
        if sort {
            v.sort();
        }
        v.join(" ")
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut g = Graph::default();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["node", name] => {
                if g.index.contains_key(*name) {
                    println!("exists {name}");
                } else {
                    g.index.insert(name.to_string(), g.nodes.len());
                    g.nodes.push(Node { name: name.to_string(), deps: Vec::new() });
                }
            }
            [cmd @ ("dep" | "undep"), a, b] => match (g.id(a), g.id(b)) {
                (Ok(a), Ok(b)) => {
                    let deps = &mut g.nodes[a].deps;
                    if *cmd == "dep" {
                        if !deps.contains(&b) {
                            deps.push(b);
                        }
                    } else {
                        deps.retain(|&d| d != b);
                    }
                }
                (Err(e), _) | (_, Err(e)) => println!("{e}"),
            },
            ["order"] => match g.order() {
                Ok(ids) => println!("order: {}", g.names(&ids, false)),
                Err(ids) => println!("cycle: {}", g.names(&ids, true)),
            },
            ["needs", name] => match g.id(name) {
                Ok(i) => println!("needs {name}: {}", g.names(&g.needs(i), true)),
                Err(e) => println!("{e}"),
            },
            _ => {}
        }
    }
}
```

```hint
`struct Node { name: String, deps: Vec<usize> }` in a `Vec<Node>`, plus a `HashMap<String, usize>` from name
to index. Edges are plain numbers, so cycles cost nothing to represent.
```

```hint
For the order, use Kahn's algorithm: count each node's unmet dependencies, start with the nodes that have none,
and repeatedly take the alphabetically smallest ready node from a `BinaryHeap<Reverse<(&str, usize)>>` (a
min-heap by name). Nodes never taken are the ones on or behind a cycle.
```

```hint
`needs` is a depth-first search from the node along `deps` with a `seen` vector. Sort the names before
printing.
```

```stdin
node app
node lib
node log
node util
dep app lib
dep app log
dep lib util
dep log util
dep app ghost
order
needs app
needs util
undep app log
needs app
node lib
```

```expected
unknown ghost
order: util lib log app
needs app: lib log util
needs util: 
needs app: lib util
exists lib
```

```stdin
node c
node b
node a
order
dep a b
dep b c
dep c a
order
needs a
undep c a
order
dep zz a
```

```expected hidden
order: a b c
cycle: a b c
needs a: b c
order: c b a
unknown zz
```

```stdin
node x
node y
node z
node w
dep y y
dep z x
dep w x
dep w x
order
undep y y
order
needs w
```

```expected hidden
cycle: y
order: x w y z
needs w: x
```

```checks
mustnot \bRc\b :: Use an arena of indices, not Rc.
mustnot RefCell :: Use an arena of indices, not RefCell.
must Vec\s*<\s*usize\s*> :: Store edges as indices.
```
:::
