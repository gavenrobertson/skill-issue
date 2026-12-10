---
title: Cow, Drop Order and Linked Lists
summary: Cow for borrowing when possible and allocating only when needed, exact drop order (locals, struct fields, which differ from C++ members, temporaries and the let _ pitfall), RAII guards and unwinding, and why a doubly linked list is hard in Rust, with a safe index-based version.
---

This lesson collects three topics that all come down to ownership in practice: avoiding allocations with
`Cow`, knowing exactly *when* destructors run, and the data structure everyone tries first and finds
surprisingly hard: the doubly linked list.

## Cow: clone on write

Many functions *usually* return their input unchanged but *sometimes* need to modify it: escaping, trimming,
normalizing, replacing. In C++ you choose between returning `std::string` (always allocates) or
`std::string_view` (can't represent a modified result). Rust's `std::borrow::Cow<'a, B>` is an enum with both
options:

```rust
enum Cow<'a, B: ?Sized + ToOwned> {
    Borrowed(&'a B),         // e.g. &'a str: no allocation
    Owned(<B as ToOwned>::Owned), // e.g. String
}
```

It derefs to `&B` either way, so callers just use it as a `&str`.

:::compare Escape only when needed
```cpp run
#include <iostream>
#include <string>
#include <string_view>

int allocations = 0;

std::string escape(std::string_view s) {  // must allocate even when nothing changes
    std::string out;
    ++allocations;
    for (char c : s) {
        if (c == '<') out += "&lt;";
        else if (c == '>') out += "&gt;";
        else out += c;
    }
    return out;
}

int main() {
    for (std::string_view s : {"plain text", "a <b> tag", "no markup"})
        std::cout << escape(s) << '\n';
    std::cout << "allocations: " << allocations << '\n';
}
```

```output
plain text
a &lt;b&gt; tag
no markup
allocations: 3
```

```rust run
use std::borrow::Cow;

fn escape(s: &str) -> Cow<'_, str> {
    if !s.contains(['<', '>']) {
        return Cow::Borrowed(s); // the common case: no allocation
    }
    let mut out = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        match c {
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(c),
        }
    }
    Cow::Owned(out)
}

fn main() {
    let mut allocations = 0;
    for s in ["plain text", "a <b> tag", "no markup"] {
        let e = escape(s);
        if let Cow::Owned(_) = e {
            allocations += 1;
        }
        println!("{e}");
    }
    println!("allocations: {allocations}");
}
```

```output
plain text
a &lt;b&gt; tag
no markup
allocations: 1
```
:::

`Cow` is also handy in structs that are usually built from borrowed data but occasionally need to own
(`struct Header<'a> { name: Cow<'a, str> }`), and its `to_mut()` method turns a `Borrowed` into `Owned` the first
time you modify it, which is where the name "clone on write" comes from. `String::from_utf8_lossy` returns a
`Cow` for the same reason: valid input is borrowed, invalid input is copied with replacement characters.

## Drop order, exactly

Rust's destruction rules are deterministic and documented, like C++'s, but they differ in one place:

- **Local variables** are dropped in **reverse order of declaration**, at the end of their scope. Same as C++.
- **Struct fields** are dropped in **declaration order**, after the struct's own `Drop::drop` runs.
  C++ destroys members in *reverse* declaration order.
- **Elements** of a `Vec`, array or tuple are dropped **first to last**. (The C++ standard leaves the order
  for `std::vector` elements unspecified.)

:::compare Destruction order of members and locals
```cpp run
#include <iostream>
#include <string>

struct Noisy {
    std::string name;
    ~Noisy() { std::cout << "drop " << name << '\n'; }
};

struct Pair {
    Noisy first{"field first"};
    Noisy second{"field second"};
    ~Pair() { std::cout << "drop Pair\n"; }
};

int main() {
    Noisy a{"local a"};
    Pair p;
    Noisy b{"local b"};
}
```

```output
drop local b
drop Pair
drop field second
drop field first
drop local a
```

```rust run
struct Noisy(&'static str);

impl Drop for Noisy {
    fn drop(&mut self) {
        println!("drop {}", self.0);
    }
}

#[allow(dead_code)] // the fields exist only to be dropped
struct Pair {
    first: Noisy,
    second: Noisy,
}

impl Drop for Pair {
    fn drop(&mut self) {
        println!("drop Pair");
    }
}

fn main() {
    let _a = Noisy("local a");
    let _p = Pair { first: Noisy("field first"), second: Noisy("field second") };
    let _b = Noisy("local b");
}
```

```output
drop local b
drop Pair
drop field first
drop field second
drop local a
```
:::

If one field must be destroyed before another (a connection before the runtime it uses, a borrower before
what it borrows), declare it first in Rust and last in C++. Or make the order explicit: wrap the field in
`std::mem::ManuallyDrop`, or drop it yourself in `Drop::drop` via `Option::take`.

Two more differences from C++ destructors: `drop` can't be called directly (`x.drop()` is error E0040; you call
`std::mem::drop(x)`, which simply takes ownership and lets it go out of scope), and a moved-from variable is
not dropped at all, because it no longer owns anything. There are no "moved-from" states to destroy.

### Temporaries and the `let _` pitfall

A guard object only protects the code while it is alive. Both languages make it easy to create one that dies
immediately:

:::compare A guard that dies too early
```cpp run
#include <iostream>
#include <string>

struct Guard {
    std::string name;
    explicit Guard(std::string n) : name(std::move(n)) { std::cout << "acquire " << name << '\n'; }
    ~Guard() { std::cout << "release " << name << '\n'; }
};

int main() {
    Guard{"temporary"};          // an unnamed temporary: destroyed at the semicolon
    Guard named{"named"};
    std::cout << "critical section\n";
}
```

```output
acquire temporary
release temporary
acquire named
critical section
release named
```

```rust run
struct Guard(&'static str);

impl Guard {
    fn new(name: &'static str) -> Guard {
        println!("acquire {name}");
        Guard(name)
    }
}

impl Drop for Guard {
    fn drop(&mut self) {
        println!("release {}", self.0);
    }
}

fn main() {
    let _ = Guard::new("underscore"); // `_` is not a binding: dropped immediately
    let _named = Guard::new("named");   // `_named` is a real binding: lives to the end
    println!("critical section");
}
```

```output
acquire underscore
release underscore
acquire named
critical section
release named
```
:::

`let _ = expr;` means "evaluate and discard", while `let _x = expr;` binds a variable that simply isn't used. The
difference is invisible until the value is a lock guard. (`std::lock_guard<std::mutex>{m};` is the C++ version
of the same bug.)

### RAII guards and panics

Like C++ destructors during exception unwinding, `Drop` runs while a panic unwinds the stack. A guard can
therefore restore an invariant whatever happens:

```rust run panics
struct Transaction {
    committed: bool,
}

impl Transaction {
    fn commit(&mut self) {
        self.committed = true;
        println!("commit");
    }
}

impl Drop for Transaction {
    fn drop(&mut self) {
        if !self.committed {
            println!("rollback");
        }
    }
}

fn transfer(amount: i64) {
    let mut tx = Transaction { committed: false };
    println!("debit {amount}");
    if amount > 100 {
        panic!("limit exceeded"); // tx is dropped during unwinding: rollback runs
    }
    println!("credit {amount}");
    tx.commit();
}

fn main() {
    transfer(50);
    transfer(500);
}
```

```output
debit 50
credit 50
commit
debit 500
rollback
```

Unlike C++, panicking inside `drop` while already unwinding aborts the process (C++ calls `std::terminate`
when a destructor throws during unwinding, so it's the same rule). Keep `drop` simple and infallible.

## Why a doubly linked list is hard

In C++ a doubly linked list is a first-semester exercise: each node has `prev` and `next` pointers. In Rust it's
famously painful, and seeing why explains the ownership model:

- Ownership must form a **tree**: every value has exactly one owner. In a doubly linked list each node is
  pointed to by two neighbours. Who owns it?
- A `&mut` to a node excludes every other reference to it, but updating a neighbour while holding a node means
  two live references to adjacent nodes, one of them reachable from the other.

The safe "textbook" answer combines everything from the last two lessons:

```rust
struct Node<T> {
    value: T,
    next: Option<Rc<RefCell<Node<T>>>>, // strong forward links own the nodes
    prev: Option<Weak<RefCell<Node<T>>>>, // weak back links avoid a cycle
}
```

It works, but every step is `node.borrow().next.as_ref().map(Rc::clone)`, every node costs an allocation with
two counters and a borrow flag, and you can't hand out a plain `&T` to an element (only a `Ref` guard). The
standard library's `LinkedList` uses raw pointers and `unsafe` instead, carefully encapsulated behind a safe
API.

The practical answer is the arena from the previous lesson: keep the nodes in a `Vec` and link them with
**indices**. Each node is owned by the vector; `prev` and `next` are just numbers. Removed slots go on a free
list for reuse. Every operation is O(1), the nodes are contiguous in memory, and there's no `unsafe`, no
reference counting and no run-time borrow checks:

:::compare A doubly linked list with O(1) removal
```cpp run
#include <iostream>

struct Node {
    int value;
    Node* prev = nullptr;
    Node* next = nullptr;
};

struct List {
    Node* head = nullptr;
    Node* tail = nullptr;
    Node* push_back(int v) {
        Node* n = new Node{v, tail, nullptr};
        (tail ? tail->next : head) = n;
        tail = n;
        return n;
    }
    void remove(Node* n) {
        (n->prev ? n->prev->next : head) = n->next;
        (n->next ? n->next->prev : tail) = n->prev;
        delete n; // any other copy of this pointer now dangles
    }
    ~List() {
        while (head) { Node* n = head->next; delete head; head = n; }
    }
};

int main() {
    List l;
    l.push_back(1);
    Node* two = l.push_back(2);
    l.push_back(3);
    l.remove(two);
    l.push_back(4);
    for (Node* n = l.head; n; n = n->next) std::cout << n->value << ' ';
    std::cout << "| ";
    for (Node* n = l.tail; n; n = n->prev) std::cout << n->value << ' ';
    std::cout << '\n';
}
```

```output
1 3 4 | 4 3 1 
```

```rust run
const NIL: usize = usize::MAX;

struct Node {
    value: i32,
    prev: usize,
    next: usize,
}

struct List {
    nodes: Vec<Node>,
    free: Vec<usize>, // slots of removed nodes, ready for reuse
    head: usize,
    tail: usize,
}

impl List {
    fn new() -> Self { List { nodes: Vec::new(), free: Vec::new(), head: NIL, tail: NIL } }

    fn push_back(&mut self, value: i32) -> usize {
        let node = Node { value, prev: self.tail, next: NIL };
        let id = match self.free.pop() {
            Some(id) => { self.nodes[id] = node; id }
            None => { self.nodes.push(node); self.nodes.len() - 1 }
        };
        if self.tail == NIL { self.head = id } else { self.nodes[self.tail].next = id }
        self.tail = id;
        id
    }

    fn remove(&mut self, id: usize) {
        let (prev, next) = (self.nodes[id].prev, self.nodes[id].next);
        if prev == NIL { self.head = next } else { self.nodes[prev].next = next }
        if next == NIL { self.tail = prev } else { self.nodes[next].prev = prev }
        self.free.push(id); // a stale `id` now refers to a free (or reused) slot: a logic bug, never UB
    }
}

fn main() {
    let mut l = List::new();
    l.push_back(1);
    let two = l.push_back(2);
    l.push_back(3);
    l.remove(two);
    l.push_back(4); // reuses slot `two`
    let mut i = l.head;
    while i != NIL { print!("{} ", l.nodes[i].value); i = l.nodes[i].next; }
    print!("| ");
    let mut i = l.tail;
    while i != NIL { print!("{} ", l.nodes[i].value); i = l.nodes[i].prev; }
    println!("({} slots)", l.nodes.len());
}
```

```output
1 3 4 | 4 3 1 (3 slots)
```
:::

The two programs are the same algorithm. The difference is what a mistake costs: using `two` after removing it is
a use-after-free in C++, and in Rust it's an index to a slot that holds some other node (or a free one), which
generational indices can detect. This index-based list is the core of LRU caches, schedulers and text editors
in real Rust code.

:::quiz
In what order are the drops printed?

```rust
struct D(&'static str);
impl Drop for D { fn drop(&mut self) { print!("{} ", self.0); } }
struct S { a: D, b: D }

fn main() {
    let x = D("x");
    let s = S { a: D("a"), b: D("b") };
    let _ = D("t");
    let v = vec![D("v1"), D("v2")];
}
```

- [ ] `t v2 v1 b a x`
- [x] `t v1 v2 a b x`
- [ ] `v1 v2 a b x t`
- [ ] `t v1 v2 b a x`

`let _ =` drops `t` immediately. At the end of `main`, locals drop in reverse order: `v` (elements first to
last: `v1 v2`), then `s` (fields in declaration order: `a b`), then `x`.
:::

:::quiz
`fn normalize(s: &str) -> Cow<'_, str>` lowercases its input. Which call allocates?

- [ ] `normalize("hello")`, because `Cow` always copies
- [x] `normalize("Hello")`, if the function returns `Borrowed` when the text is already lowercase
- [ ] Neither: `Cow` never allocates
- [ ] Both, because `Cow<str>` is a `String`

A well-written `Cow` function borrows when nothing changes and allocates only for inputs that need it.
:::

:::exercise Scope guards {medium}
Simulate nested scopes with RAII guards. A guard prints a message when it is **dropped**; your program decides
when that happens.

**Input:** commands, one per line:
- `enter NAME`: open a scope; prints `enter NAME (depth D)`, where the new scope's depth is 1 for the outermost;
- `work`: counts one unit of work in the innermost open scope (prints `no scope` if there is none);
- `exit`: closes the innermost scope (prints `no scope` if there is none).

When a scope closes its guard prints `leave NAME after N works`, and **only the guard's `Drop` impl prints
it**. At the end of the input, all scopes still open must close, innermost first.

```rust starter
use std::io::{self, Read};

struct Guard {
    name: String,
    works: u32,
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut stack: Vec<Guard> = Vec::new();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["enter", name] => {
                stack.push(Guard { name: name.to_string(), works: 0 });
                println!("enter {name} (depth {})", stack.len());
            }
            _ => {}
        }
    }
    println!("{}", stack.iter().map(|g| g.works).sum::<u32>() + stack.len() as u32 * 0);
}
```

```rust solution
use std::io::{self, Read};

struct Guard {
    name: String,
    works: u32,
}

impl Drop for Guard {
    fn drop(&mut self) {
        println!("leave {} after {} works", self.name, self.works);
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut stack: Vec<Guard> = Vec::new();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["enter", name] => {
                stack.push(Guard { name: name.to_string(), works: 0 });
                println!("enter {name} (depth {})", stack.len());
            }
            ["work"] => match stack.last_mut() {
                Some(g) => g.works += 1,
                None => println!("no scope"),
            },
            ["exit"] => {
                if stack.pop().is_none() {
                    println!("no scope");
                }
            }
            _ => {}
        }
    }
    // A Vec drops its elements first to last, which would close the OUTERMOST scope first.
    while stack.pop().is_some() {}
}
```

```hint
`impl Drop for Guard { fn drop(&mut self) { println!(...) } }`. Then `stack.pop()` on `exit` returns the
guard, and it is dropped at the end of that statement, printing the message.
```

```hint
At the end, letting the `Vec` go out of scope drops its elements **first to last**: outermost first, the wrong
order. Pop them one at a time instead: `while stack.pop().is_some() {}`.
```

```stdin
enter main
work
enter loop
work
work
exit
work
enter inner
```

```expected
enter main (depth 1)
enter loop (depth 2)
leave loop after 2 works
enter inner (depth 2)
leave inner after 0 works
leave main after 2 works
```

```stdin
work
exit
enter a
exit
exit
enter b
enter c
enter d
work
```

```expected hidden
no scope
no scope
enter a (depth 1)
leave a after 0 works
no scope
enter b (depth 1)
enter c (depth 2)
enter d (depth 3)
leave d after 1 works
leave c after 0 works
leave b after 0 works
```

```checks
must impl\s+Drop\s+for\s+Guard :: Print the leave message from Guard's Drop impl.
```
:::

:::exercise LRU cache on an index-based list {hard}
Implement a least-recently-used cache with O(1) operations, using a **doubly linked list stored in a `Vec`**
(indices for `prev`/`next`, a free list or slot reuse) plus a `HashMap` from key to slot. No `Rc`, `RefCell`,
`LinkedList` or `VecDeque`.

**Input:** the first line is the capacity `C` (`C >= 1`). Then commands:
- `put K V`: insert or update key `K` with value `V` and make it the most recently used. If inserting a new
  key into a full cache, first evict the least recently used entry, printing `evict K`;
- `get K`: print `V` and make `K` the most recently used, or print `miss`;
- `order`: print the keys from most to least recently used, space-separated, inside brackets.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let cap: usize = lines.next().unwrap().trim().parse().unwrap();
    for line in lines {
        let _ = (line, cap);
    }
}
```

```rust solution
use std::collections::HashMap;
use std::io::{self, Read};

const NIL: usize = usize::MAX;

struct Entry {
    key: String,
    value: String,
    prev: usize,
    next: usize,
}

struct Lru {
    cap: usize,
    slots: Vec<Entry>,
    index: HashMap<String, usize>,
    head: usize, // most recently used
    tail: usize, // least recently used
}

impl Lru {
    fn new(cap: usize) -> Self {
        Lru { cap, slots: Vec::new(), index: HashMap::new(), head: NIL, tail: NIL }
    }

    fn unlink(&mut self, i: usize) {
        let (p, n) = (self.slots[i].prev, self.slots[i].next);
        if p == NIL { self.head = n } else { self.slots[p].next = n }
        if n == NIL { self.tail = p } else { self.slots[n].prev = p }
    }

    fn push_front(&mut self, i: usize) {
        self.slots[i].prev = NIL;
        self.slots[i].next = self.head;
        if self.head == NIL { self.tail = i } else { self.slots[self.head].prev = i }
        self.head = i;
    }

    fn get(&mut self, key: &str) -> Option<&str> {
        let i = *self.index.get(key)?;
        self.unlink(i);
        self.push_front(i);
        Some(&self.slots[i].value)
    }

    fn put(&mut self, key: &str, value: &str) {
        if let Some(&i) = self.index.get(key) {
            self.slots[i].value = value.to_string();
            self.unlink(i);
            self.push_front(i);
            return;
        }
        let entry = Entry { key: key.to_string(), value: value.to_string(), prev: NIL, next: NIL };
        let i = if self.index.len() == self.cap {
            let lru = self.tail;
            self.unlink(lru);
            println!("evict {}", self.slots[lru].key);
            self.index.remove(&self.slots[lru].key);
            self.slots[lru] = entry; // reuse the evicted slot
            lru
        } else {
            self.slots.push(entry);
            self.slots.len() - 1
        };
        self.index.insert(key.to_string(), i);
        self.push_front(i);
    }

    fn order(&self) -> Vec<&str> {
        let mut out = Vec::new();
        let mut i = self.head;
        while i != NIL {
            out.push(self.slots[i].key.as_str());
            i = self.slots[i].next;
        }
        out
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let cap: usize = lines.next().unwrap().trim().parse().unwrap();
    let mut lru = Lru::new(cap);
    for line in lines {
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["put", k, v] => lru.put(k, v),
            ["get", k] => match lru.get(k) {
                Some(v) => println!("{v}"),
                None => println!("miss"),
            },
            ["order"] => println!("[{}]", lru.order().join(" ")),
            _ => {}
        }
    }
}
```

```hint
Two small helpers do all the pointer work: `unlink(i)` (connect `i`'s neighbours to each other, fixing
`head`/`tail` at the ends) and `push_front(i)` (make `i` the new head). `get` is unlink + push_front; so is
updating an existing key.
```

```hint
Use a sentinel like `const NIL: usize = usize::MAX;` for "no node". When evicting, the tail's slot can be
overwritten with the new entry, so the `Vec` never grows past the capacity.
```

```stdin
2
put a 1
put b 2
get a
put c 3
get b
get c
order
put a 10
order
get a
```

```expected
1
evict b
miss
3
[c a]
[a c]
10
```

```stdin
1
get x
put x 1
put y 2
get x
order
put y 3
get y
order
```

```expected hidden
miss
evict x
miss
[y]
3
[y]
```

```stdin
3
put a 1
put b 2
put c 3
get a
get b
put d 4
order
put c 5
put e 6
order
get d
```

```expected hidden
1
2
evict c
[d b a]
evict a
evict b
[e c d]
4
```

```checks
mustnot \bRc\b|RefCell|LinkedList|VecDeque :: Build the list from a Vec and indices.
must HashMap :: Map keys to slots with a HashMap.
```
:::
