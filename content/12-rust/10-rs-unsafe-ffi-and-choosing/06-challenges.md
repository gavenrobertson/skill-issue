---
title: "Unsafe, FFI and Choosing: Challenges"
summary: The track's capstone - five real C++ programs (an LRU cache, an order-matching engine, a file-system tree with parent pointers, a bank with exceptions and rollback, and Dijkstra with path reconstruction) to port to idiomatic, safe Rust.
---

This is the capstone of the Rust track. Each problem gives you a working C++ program; your job is to port
it to **idiomatic, safe Rust** that prints exactly the same output for every input. A line-by-line
translation is not the goal: each program contains a C++ idiom (iterators into a list, raw parent
pointers, exceptions, `std::greater` maps, a priority queue of pairs) that has a better Rust equivalent.
None of the solutions needs `unsafe`, and the checks forbid it.

Read the C++ carefully, including its edge cases, before you start: the tests exercise them.

## Warm-up: predict the output

:::quiz
What does this print on a 64-bit target?

```rust
use std::mem::size_of;
fn main() {
    println!("{} {} {}",
        size_of::<Option<Box<u8>>>(),
        size_of::<Option<u32>>(),
        size_of::<&[u8]>());
}
```

- [ ] `16 8 8`
- [x] `8 8 16`
- [ ] `8 5 16`
- [ ] `9 5 8`

`Option<Box<u8>>` uses the null niche (8 bytes). `Option<u32>` needs a separate tag; with alignment 4 it
takes 8 bytes. A slice reference is a fat pointer: address plus length, 16 bytes.
:::

:::quiz
What can this program print?

```rust
fn main() {
    let mut x = 1;
    let p = &raw mut x;
    let a = unsafe { &mut *p };
    let b = unsafe { &mut *p };
    *a += 1;
    *b += 1;
    println!("{x}");
}
```

- [ ] Always `3`
- [ ] It does not compile: two mutable borrows
- [x] Anything: two live `&mut` to the same value are undefined behavior, even if it usually prints `3`
- [ ] It panics at run time

The borrow checker doesn't track references created from raw pointers, so this compiles. But it breaks the
rule that a `&mut` is unique, which the optimizer relies on: undefined behavior that Miri reports and that
may print 3 today and something else after an innocent change.
:::

## Problems

:::exercise Port an LRU cache {hard}
Port this LRU cache. The C++ version uses the classic `std::list` + `std::unordered_map` of list iterators.
Rust's `LinkedList` has no stable way to keep handles to nodes, so choose a different design (for example
a map from key to `(value, last_use)` plus a `BTreeMap` from `last_use` to key, or an index-based list in a
`Vec`).

```cpp
#include <iostream>
#include <list>
#include <string>
#include <unordered_map>
#include <utility>

class LRU {
    std::size_t cap;
    std::list<std::pair<std::string, long long>> order; // front = most recently used
    std::unordered_map<std::string, std::list<std::pair<std::string, long long>>::iterator> index;
public:
    explicit LRU(std::size_t c) : cap(c) {}
    bool get(const std::string& k, long long& out) {
        auto it = index.find(k);
        if (it == index.end()) return false;
        order.splice(order.begin(), order, it->second);
        out = it->second->second;
        return true;
    }
    std::string put(const std::string& k, long long v) { // returns the evicted key or ""
        auto it = index.find(k);
        if (it != index.end()) {
            it->second->second = v;
            order.splice(order.begin(), order, it->second);
            return "";
        }
        std::string evicted;
        if (order.size() == cap) {
            evicted = order.back().first;
            index.erase(evicted);
            order.pop_back();
        }
        order.emplace_front(k, v);
        index[k] = order.begin();
        return evicted;
    }
    void dump() const {
        for (const auto& [k, v] : order) std::cout << ' ' << k << '=' << v;
    }
};

int main() {
    std::size_t cap;
    std::cin >> cap;
    LRU c(cap);
    std::string cmd, k;
    long long v;
    int hits = 0, misses = 0;
    while (std::cin >> cmd) {
        if (cmd == "get") {
            std::cin >> k;
            if (c.get(k, v)) { ++hits; std::cout << k << " -> " << v << '\n'; }
            else { ++misses; std::cout << k << " -> miss\n"; }
        } else if (cmd == "put") {
            std::cin >> k >> v;
            std::string e = c.put(k, v);
            if (!e.empty()) std::cout << "evict " << e << '\n';
        } else if (cmd == "dump") {
            std::cout << "cache:";
            c.dump();
            std::cout << '\n';
        }
    }
    std::cout << "hits " << hits << ", misses " << misses << '\n';
}
```

**Input:** the capacity (at least 1), then commands `get K`, `put K V`, `dump`. **Output:** exactly what the
C++ program prints.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    println!("hits 0, misses 0");
}
```

```rust solution
use std::collections::{BTreeMap, HashMap};
use std::io::Read;

struct Lru {
    cap: usize,
    clock: u64,
    entries: HashMap<String, (i64, u64)>, // key -> (value, last use)
    by_use: BTreeMap<u64, String>,        // last use -> key
}

impl Lru {
    fn new(cap: usize) -> Self {
        Lru { cap, clock: 0, entries: HashMap::new(), by_use: BTreeMap::new() }
    }

    fn touch(&mut self, k: &str) {
        self.clock += 1;
        if let Some(e) = self.entries.get_mut(k) {
            self.by_use.remove(&e.1);
            e.1 = self.clock;
            self.by_use.insert(self.clock, k.to_string());
        }
    }

    fn get(&mut self, k: &str) -> Option<i64> {
        self.touch(k);
        self.entries.get(k).map(|e| e.0)
    }

    fn put(&mut self, k: &str, v: i64) -> Option<String> {
        if let Some(e) = self.entries.get_mut(k) {
            e.0 = v;
            self.touch(k);
            return None;
        }
        let mut evicted = None;
        if self.entries.len() == self.cap
            && let Some((_, old)) = self.by_use.pop_first()
        {
            self.entries.remove(&old);
            evicted = Some(old);
        }
        self.clock += 1;
        self.entries.insert(k.to_string(), (v, self.clock));
        self.by_use.insert(self.clock, k.to_string());
        evicted
    }

    fn dump(&self) -> String {
        self.by_use.values().rev().map(|k| format!(" {k}={}", self.entries[k].0)).collect()
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut it = input.split_whitespace();
    let mut cache = Lru::new(it.next().unwrap().parse().unwrap());
    let (mut hits, mut misses) = (0, 0);
    while let Some(cmd) = it.next() {
        match cmd {
            "get" => {
                let k = it.next().unwrap();
                match cache.get(k) {
                    Some(v) => {
                        hits += 1;
                        println!("{k} -> {v}");
                    }
                    None => {
                        misses += 1;
                        println!("{k} -> miss");
                    }
                }
            }
            "put" => {
                let k = it.next().unwrap();
                let v: i64 = it.next().unwrap().parse().unwrap();
                if let Some(e) = cache.put(k, v) {
                    println!("evict {e}");
                }
            }
            "dump" => println!("cache:{}", cache.dump()),
            _ => {}
        }
    }
    println!("hits {hits}, misses {misses}");
}
```

```hint
A monotonically increasing "clock" gives every use a unique stamp. The least recently used key is the one
with the smallest stamp: `BTreeMap::pop_first` finds it in O(log n).
```

```hint
`HashMap` is fine for lookups here: its iteration order is never printed. The dump order comes from the
`BTreeMap`, newest stamp first.
```

```stdin
2
put a 1
put b 2
get a
put c 3
get b
dump
put a 10
dump
```

```expected
a -> 1
evict b
b -> miss
cache: c=3 a=1
cache: a=10 c=3
hits 1, misses 1
```

```stdin
1
get x
put x 5
put y 6
get x
get y
put y 7
dump
```

```expected
x -> miss
evict x
x -> miss
y -> 6
cache: y=7
hits 1, misses 2
```

```stdin
3
put k1 1
put k2 2
put k3 3
get k1
get k2
put k4 4
put k1 -1
put k5 5
dump
get k3
```

```expected hidden
k1 -> 1
k2 -> 2
evict k3
evict k2
cache: k5=5 k1=-1 k4=4
k3 -> miss
hits 2, misses 1
```

```checks
mustnot unsafe :: The port must be safe Rust.
mustnot LinkedList :: Choose a design that doesn't need stable list iterators.
```
:::

:::exercise Port an order-matching engine {hard}
Port this limit order book. Bids are kept highest price first, asks lowest first; each price level is a
FIFO queue.

```cpp
#include <deque>
#include <functional>
#include <iostream>
#include <map>
#include <string>
#include <utility>

struct Order { int id; long long qty; };

std::map<long long, std::deque<Order>, std::greater<>> bids;
std::map<long long, std::deque<Order>> asks;
std::map<int, std::pair<bool, long long>> where; // id -> (is_buy, price)
long long trades = 0, volume = 0;

template <class Book>
void match(Book& book, bool buy, int id, long long price, long long& qty) {
    while (qty > 0 && !book.empty()) {
        auto level = book.begin();
        if (buy ? level->first > price : level->first < price) break;
        Order& rest = level->second.front();
        long long q = std::min(qty, rest.qty);
        std::cout << "trade " << (buy ? id : rest.id) << ' ' << (buy ? rest.id : id) << ' '
                  << level->first << ' ' << q << '\n';
        ++trades;
        volume += q;
        qty -= q;
        rest.qty -= q;
        if (rest.qty == 0) {
            where.erase(rest.id);
            level->second.pop_front();
            if (level->second.empty()) book.erase(level);
        }
    }
}

template <class Book>
bool cancel_in(Book& book, int id, long long price) {
    auto level = book.find(price);
    for (auto it = level->second.begin(); it != level->second.end(); ++it)
        if (it->id == id) {
            level->second.erase(it);
            if (level->second.empty()) book.erase(level);
            return true;
        }
    return false;
}

template <class Book>
void print_side(const Book& book) {
    bool first = true;
    for (const auto& [price, q] : book) {
        long long total = 0;
        for (const Order& o : q) total += o.qty;
        std::cout << (first ? " " : ",") << price << ':' << total;
        first = false;
    }
}

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "buy" || cmd == "sell") {
            int id;
            long long price, qty;
            std::cin >> id >> price >> qty;
            bool buy = cmd == "buy";
            if (where.count(id)) { std::cout << "duplicate " << id << '\n'; continue; }
            if (buy) match(asks, true, id, price, qty);
            else match(bids, false, id, price, qty);
            if (qty > 0) {
                if (buy) bids[price].push_back({id, qty});
                else asks[price].push_back({id, qty});
                where[id] = {buy, price};
            }
        } else if (cmd == "cancel") {
            int id;
            std::cin >> id;
            auto w = where.find(id);
            if (w == where.end()) { std::cout << "unknown " << id << '\n'; continue; }
            if (w->second.first) cancel_in(bids, id, w->second.second);
            else cancel_in(asks, id, w->second.second);
            where.erase(w);
            std::cout << "cancelled " << id << '\n';
        } else if (cmd == "book") {
            std::cout << "bids:";
            print_side(bids);
            std::cout << " | asks:";
            print_side(asks);
            std::cout << '\n';
        }
    }
    std::cout << "trades " << trades << ", volume " << volume << '\n';
}
```

**Input:** commands `buy ID PRICE QTY`, `sell ID PRICE QTY`, `cancel ID`, `book` (positive integers).
**Output:** exactly what the C++ program prints. Use `BTreeMap<i64, VecDeque<Order>>` for both sides (the
bid side iterated in reverse) and no global mutable state.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    println!("trades 0, volume 0");
}
```

```rust solution
use std::collections::{BTreeMap, VecDeque};
use std::io::Read;

struct Order {
    id: u64,
    qty: i64,
}

#[derive(Default)]
struct Book {
    bids: BTreeMap<i64, VecDeque<Order>>,
    asks: BTreeMap<i64, VecDeque<Order>>,
    resting: BTreeMap<u64, (bool, i64)>,
    trades: u64,
    volume: i64,
}

impl Book {
    fn submit(&mut self, buy: bool, id: u64, price: i64, mut qty: i64) {
        if self.resting.contains_key(&id) {
            println!("duplicate {id}");
            return;
        }
        loop {
            if qty == 0 {
                break;
            }
            let side = if buy { &mut self.asks } else { &mut self.bids };
            let best = if buy { side.first_entry() } else { side.last_entry() };
            let Some(mut level) = best else { break };
            let lp = *level.key();
            if if buy { lp > price } else { lp < price } {
                break;
            }
            let rest = level.get_mut().front_mut().unwrap();
            let q = qty.min(rest.qty);
            let (b, s) = if buy { (id, rest.id) } else { (rest.id, id) };
            println!("trade {b} {s} {lp} {q}");
            self.trades += 1;
            self.volume += q;
            qty -= q;
            rest.qty -= q;
            if rest.qty == 0 {
                let done = level.get_mut().pop_front().unwrap();
                self.resting.remove(&done.id);
                if level.get().is_empty() {
                    level.remove();
                }
            }
        }
        if qty > 0 {
            let side = if buy { &mut self.bids } else { &mut self.asks };
            side.entry(price).or_default().push_back(Order { id, qty });
            self.resting.insert(id, (buy, price));
        }
    }

    fn cancel(&mut self, id: u64) {
        let Some((buy, price)) = self.resting.remove(&id) else {
            println!("unknown {id}");
            return;
        };
        let side = if buy { &mut self.bids } else { &mut self.asks };
        if let Some(q) = side.get_mut(&price) {
            q.retain(|o| o.id != id);
            if q.is_empty() {
                side.remove(&price);
            }
        }
        println!("cancelled {id}");
    }

    fn show<'a>(levels: impl Iterator<Item = (&'a i64, &'a VecDeque<Order>)>) -> String {
        let parts: Vec<String> =
            levels.map(|(p, q)| format!("{p}:{}", q.iter().map(|o| o.qty).sum::<i64>())).collect();
        if parts.is_empty() { String::new() } else { format!(" {}", parts.join(",")) }
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut it = input.split_whitespace();
    let mut book = Book::default();
    while let Some(cmd) = it.next() {
        match cmd {
            "buy" | "sell" => {
                let mut num = || it.next().unwrap().parse::<i64>().unwrap();
                let (id, price, qty) = (num() as u64, num(), num());
                book.submit(cmd == "buy", id, price, qty);
            }
            "cancel" => {
                let id: u64 = it.next().unwrap().parse().unwrap();
                book.cancel(id);
            }
            "book" => println!(
                "bids:{} | asks:{}",
                Book::show(book.bids.iter().rev()),
                Book::show(book.asks.iter())
            ),
            _ => {}
        }
    }
    println!("trades {}, volume {}", book.trades, book.volume);
}
```

```hint
`BTreeMap::first_entry()` and `last_entry()` give an `OccupiedEntry` for the best level, through which you
can modify the queue and `remove()` the level when it empties.
```

```hint
Put all the state in one struct instead of the C++ globals; `&mut self` methods then replace the templates,
choosing the side with `if buy { &mut self.asks } else { &mut self.bids }`.
```

```stdin
sell 1 101 5
sell 2 100 3
buy 3 99 4
book
buy 4 101 6
book
sell 5 99 10
book
```

```expected
bids: 99:4 | asks: 100:3,101:5
trade 4 2 100 3
trade 4 1 101 3
bids: 99:4 | asks: 101:2
trade 3 5 99 4
bids: | asks: 99:6,101:2
trades 3, volume 10
```

```stdin
buy 1 50 10
buy 2 50 5
buy 3 51 1
cancel 1
cancel 1
sell 4 50 3
book
buy 2 10 10
cancel 9
```

```expected
cancelled 1
unknown 1
trade 3 4 51 1
trade 2 4 50 2
bids: 50:3 | asks:
duplicate 2
unknown 9
trades 2, volume 3
```

```stdin
sell 10 200 1
sell 11 200 1
sell 12 199 2
buy 13 300 3
buy 14 300 1
book
sell 15 300 2
sell 16 250 1
buy 17 260 5
book
```

```expected hidden
trade 13 12 199 2
trade 13 10 200 1
trade 14 11 200 1
bids: | asks:
trade 17 16 250 1
bids: 260:4 | asks: 300:2
trades 4, volume 5
```

```checks
mustnot unsafe :: The port must be safe Rust.
must BTreeMap :: Keep the price levels in a BTreeMap.
must VecDeque :: Each price level is a VecDeque.
mustnot static\s+mut :: No global mutable state.
```
:::

:::exercise Port a file-system tree with parent pointers {hard}
Port this in-memory file system. The C++ version owns children through `std::unique_ptr` and points back
to parents with raw pointers, and must take care that the current directory never dangles. In Rust, use
an **arena**: all nodes in a `Vec`, referring to each other by index.

```cpp
#include <iostream>
#include <map>
#include <memory>
#include <sstream>
#include <string>
#include <vector>

struct Node {
    std::string name;
    bool dir = true;
    long long size = 0;
    Node* parent = nullptr;
    std::map<std::string, std::unique_ptr<Node>> children;
};

Node root;
Node* cwd = &root;

std::vector<std::string> split(const std::string& p) {
    std::vector<std::string> out;
    std::stringstream ss(p);
    for (std::string s; std::getline(ss, s, '/');)
        if (!s.empty()) out.push_back(s);
    return out;
}

// Walks `parts`; returns nullptr if a component is missing or is a file before the end.
Node* walk(Node* from, const std::vector<std::string>& parts) {
    Node* n = from;
    for (const std::string& s : parts) {
        if (!n->dir) return nullptr;
        if (s == ".") continue;
        if (s == "..") { if (n->parent) n = n->parent; continue; }
        auto it = n->children.find(s);
        if (it == n->children.end()) return nullptr;
        n = it->second.get();
    }
    return n;
}

Node* start(const std::string& p) { return !p.empty() && p[0] == '/' ? &root : cwd; }

std::string path_of(const Node* n) {
    if (n == &root) return "/";
    std::string p;
    for (; n != &root; n = n->parent) p = "/" + n->name + p;
    return p;
}

long long du(const Node* n) {
    long long t = n->size;
    for (const auto& [_, c] : n->children) t += du(c.get());
    return t;
}

int main() {
    std::string cmd, p;
    while (std::cin >> cmd >> p) {
        std::vector<std::string> parts = split(p);
        if (cmd == "mkdir") {
            Node* n = start(p);
            bool ok = true;
            for (const std::string& s : parts) {
                if (s == ".") continue;
                if (s == "..") { if (n->parent) n = n->parent; continue; }
                auto& slot = n->children[s];
                if (!slot) { slot = std::make_unique<Node>(); slot->name = s; slot->parent = n; }
                if (!slot->dir) { ok = false; break; }
                n = slot.get();
            }
            if (!ok) std::cout << "error: " << p << ": not a directory\n";
        } else if (cmd == "touch") {
            long long size;
            std::cin >> size;
            if (parts.empty()) { std::cout << "error: " << p << ": is a directory\n"; continue; }
            std::string name = parts.back();
            parts.pop_back();
            Node* d = walk(start(p), parts);
            if (!d || !d->dir || name == "." || name == "..") { std::cout << "error: " << p << ": no such file or directory\n"; continue; }
            auto& slot = d->children[name];
            if (slot && slot->dir) { std::cout << "error: " << p << ": is a directory\n"; continue; }
            if (!slot) { slot = std::make_unique<Node>(); slot->name = name; slot->parent = d; slot->dir = false; }
            slot->size = size;
        } else if (cmd == "cd") {
            Node* n = walk(start(p), parts);
            if (!n || !n->dir) std::cout << "error: " << p << ": no such directory\n";
            else cwd = n;
        } else if (cmd == "pwd") {
            std::cout << path_of(cwd) << '\n';
        } else if (cmd == "rm") {
            Node* n = walk(start(p), parts);
            if (!n) { std::cout << "error: " << p << ": no such file or directory\n"; continue; }
            if (n == &root) { std::cout << "error: cannot remove /\n"; continue; }
            for (Node* c = cwd; c; c = c->parent)
                if (c == n) { cwd = n->parent; break; }   // don't leave cwd dangling
            n->parent->children.erase(n->name);
        } else if (cmd == "du") {
            Node* n = walk(start(p), parts);
            if (!n) std::cout << "error: " << p << ": no such file or directory\n";
            else std::cout << path_of(n) << ' ' << du(n) << '\n';
        } else if (cmd == "ls") {
            Node* n = walk(start(p), parts);
            if (!n) { std::cout << "error: " << p << ": no such file or directory\n"; continue; }
            if (!n->dir) { std::cout << n->name << '\n'; continue; }
            if (n->children.empty()) { std::cout << "(empty)\n"; continue; }
            bool first = true;
            for (const auto& [name, c] : n->children) {
                std::cout << (first ? "" : " ") << name << (c->dir ? "/" : "");
                first = false;
            }
            std::cout << '\n';
        }
    }
}
```

**Input:** commands, each followed by a path (`pwd` is written `pwd .` so every command has one): `mkdir P`,
`touch P SIZE`, `cd P`, `pwd .`, `rm P`, `du P`, `ls P`. **Output:** exactly what the C++ program prints.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for _ in input.lines() {
        println!("/");
    }
}
```

```rust solution
use std::collections::BTreeMap;
use std::io::Read;

struct Node {
    name: String,
    dir: bool,
    size: i64,
    parent: Option<usize>,
    children: BTreeMap<String, usize>,
}

struct Fs {
    nodes: Vec<Node>,
    cwd: usize,
}

const ROOT: usize = 0;

impl Fs {
    fn new() -> Self {
        let root = Node { name: String::new(), dir: true, size: 0, parent: None, children: BTreeMap::new() };
        Fs { nodes: vec![root], cwd: ROOT }
    }

    fn start(&self, p: &str) -> usize {
        if p.starts_with('/') { ROOT } else { self.cwd }
    }

    fn walk(&self, from: usize, parts: &[&str]) -> Option<usize> {
        let mut n = from;
        for &s in parts {
            if !self.nodes[n].dir {
                return None;
            }
            match s {
                "." => {}
                ".." => n = self.nodes[n].parent.unwrap_or(n),
                _ => n = *self.nodes[n].children.get(s)?,
            }
        }
        Some(n)
    }

    fn add(&mut self, parent: usize, name: &str, dir: bool) -> usize {
        let id = self.nodes.len();
        self.nodes.push(Node { name: name.to_string(), dir, size: 0, parent: Some(parent), children: BTreeMap::new() });
        self.nodes[parent].children.insert(name.to_string(), id);
        id
    }

    fn path_of(&self, mut n: usize) -> String {
        if n == ROOT {
            return "/".to_string();
        }
        let mut names = Vec::new();
        while let Some(p) = self.nodes[n].parent {
            names.push(self.nodes[n].name.as_str());
            n = p;
        }
        names.iter().rev().map(|s| format!("/{s}")).collect()
    }

    fn du(&self, n: usize) -> i64 {
        self.nodes[n].size + self.nodes[n].children.values().map(|&c| self.du(c)).sum::<i64>()
    }

    fn is_ancestor_or_self(&self, anc: usize, mut n: usize) -> bool {
        loop {
            if n == anc {
                return true;
            }
            match self.nodes[n].parent {
                Some(p) => n = p,
                None => return false,
            }
        }
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut fs = Fs::new();
    let mut it = input.split_whitespace();
    while let (Some(cmd), Some(p)) = (it.next(), it.next()) {
        let mut parts: Vec<&str> = p.split('/').filter(|s| !s.is_empty()).collect();
        let missing = || println!("error: {p}: no such file or directory");
        match cmd {
            "mkdir" => {
                let mut n = fs.start(p);
                for s in &parts {
                    match *s {
                        "." => continue,
                        ".." => {
                            n = fs.nodes[n].parent.unwrap_or(n);
                            continue;
                        }
                        _ => {}
                    }
                    let child = match fs.nodes[n].children.get(*s) {
                        Some(&c) => c,
                        None => fs.add(n, s, true),
                    };
                    if !fs.nodes[child].dir {
                        println!("error: {p}: not a directory");
                        break;
                    }
                    n = child;
                }
            }
            "touch" => {
                let size: i64 = it.next().unwrap().parse().unwrap();
                let Some(name) = parts.pop() else {
                    println!("error: {p}: is a directory");
                    continue;
                };
                let Some(d) = fs.walk(fs.start(p), &parts).filter(|&d| fs.nodes[d].dir) else {
                    missing();
                    continue;
                };
                if name == "." || name == ".." {
                    missing();
                    continue;
                }
                let f = match fs.nodes[d].children.get(name) {
                    Some(&c) if fs.nodes[c].dir => {
                        println!("error: {p}: is a directory");
                        continue;
                    }
                    Some(&c) => c,
                    None => fs.add(d, name, false),
                };
                fs.nodes[f].size = size;
            }
            "cd" => match fs.walk(fs.start(p), &parts).filter(|&n| fs.nodes[n].dir) {
                Some(n) => fs.cwd = n,
                None => println!("error: {p}: no such directory"),
            },
            "pwd" => println!("{}", fs.path_of(fs.cwd)),
            "rm" => {
                let Some(n) = fs.walk(fs.start(p), &parts) else {
                    missing();
                    continue;
                };
                let Some(parent) = fs.nodes[n].parent else {
                    println!("error: cannot remove /");
                    continue;
                };
                if fs.is_ancestor_or_self(n, fs.cwd) {
                    fs.cwd = parent;
                }
                let name = fs.nodes[n].name.clone();
                fs.nodes[parent].children.remove(&name);
            }
            "du" => match fs.walk(fs.start(p), &parts) {
                Some(n) => println!("{} {}", fs.path_of(n), fs.du(n)),
                None => missing(),
            },
            "ls" => match fs.walk(fs.start(p), &parts) {
                None => missing(),
                Some(n) if !fs.nodes[n].dir => println!("{}", fs.nodes[n].name),
                Some(n) if fs.nodes[n].children.is_empty() => println!("(empty)"),
                Some(n) => {
                    let names: Vec<String> = fs.nodes[n]
                        .children
                        .iter()
                        .map(|(k, &c)| format!("{k}{}", if fs.nodes[c].dir { "/" } else { "" }))
                        .collect();
                    println!("{}", names.join(" "));
                }
            },
            _ => {}
        }
    }
}
```

```hint
In the arena, a parent pointer is just `Option<usize>` (`None` for the root). Removing a subtree only
unlinks it from its parent's `children`; the orphaned nodes stay in the `Vec`, unreachable, which is fine
for a program this size.
```

```hint
`mkdir` creates missing components, and a component that exists as a file makes it stop with an error after
creating the earlier ones. Note how `walk` returns `None` when it has to step "through" a file.
```

```stdin
mkdir /a/b/c
touch /a/b/f.txt 100
touch /a/g 5
cd /a/b
pwd .
touch ../h 7
ls /a
du /a
cd c
rm /a/b
pwd .
ls /
```

```expected
/a/b
b/ g h
/a 112
/a
a/
```

```stdin
touch /x/y 1
mkdir /d
touch /d 3
touch /d/file 2
mkdir /d/file/sub
cd /d/file
rm /
rm /nope
ls /d/file
du .
ls /d/..
pwd .
```

```expected
error: /x/y: no such file or directory
error: /d: is a directory
error: /d/file/sub: not a directory
error: /d/file: no such directory
error: cannot remove /
error: /nope: no such file or directory
file
/ 2
d/
/
```

```stdin
mkdir p/q
cd p/q
mkdir ../r/../s/t
ls /p
cd ../../..
pwd .
touch p/q/.. 4
touch p/s/t/z 9
du p
rm p/s/t/z
du /p/s
rm ./p
ls .
```

```expected hidden
q/ r/ s/
/
error: p/q/..: no such file or directory
/p 9
/p/s 0
(empty)
```

```checks
mustnot unsafe :: The port must be safe Rust.
mustnot Rc<|RefCell|Weak :: Use an arena with indices instead of Rc/RefCell/Weak.
must Vec<Node> :: Keep the nodes in a Vec<Node> arena.
```
:::

:::exercise Port exceptions to Result {hard}
Port this bank. The C++ version reports failures with an exception hierarchy and implements atomic batches
with the "copy, modify, swap" strong exception guarantee. In Rust, use an error `enum` with a `Display`
implementation, `Result`, and `?`.

```cpp
#include <iostream>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>

struct BankError : std::runtime_error { using std::runtime_error::runtime_error; };
struct UnknownAccount : BankError { explicit UnknownAccount(const std::string& n) : BankError("unknown account " + n) {} };
struct Insufficient : BankError {
    Insufficient(const std::string& n, long long need, long long have)
        : BankError("insufficient funds in " + n + ": need " + std::to_string(need) + ", have " + std::to_string(have)) {}
};
struct Frozen : BankError { explicit Frozen(const std::string& n) : BankError("account " + n + " is frozen") {} };

struct Account { long long balance = 0; bool frozen = false; };
using Bank = std::map<std::string, Account>;

Account& find(Bank& b, const std::string& n) {
    auto it = b.find(n);
    if (it == b.end()) throw UnknownAccount(n);
    return it->second;
}

void apply(Bank& b, std::istringstream& in) {
    std::string op, x, y;
    long long amt;
    in >> op;
    if (op == "open") {
        in >> x >> amt;
        if (b.count(x)) throw BankError("account " + x + " exists");
        b[x] = {amt, false};
    } else if (op == "deposit") {
        in >> x >> amt;
        Account& a = find(b, x);
        if (a.frozen) throw Frozen(x);
        a.balance += amt;
    } else if (op == "withdraw") {
        in >> x >> amt;
        Account& a = find(b, x);
        if (a.frozen) throw Frozen(x);
        if (a.balance < amt) throw Insufficient(x, amt, a.balance);
        a.balance -= amt;
    } else if (op == "transfer") {
        in >> x >> y >> amt;
        Account& a = find(b, x);
        Account& c = find(b, y);
        if (a.frozen) throw Frozen(x);
        if (c.frozen) throw Frozen(y);
        if (a.balance < amt) throw Insufficient(x, amt, a.balance);
        a.balance -= amt;
        c.balance += amt;
    } else if (op == "freeze") {
        in >> x;
        find(b, x).frozen = true;
    } else {
        throw BankError("bad operation " + op);
    }
}

int main() {
    Bank bank;
    for (std::string line; std::getline(std::cin, line);) {
        if (line.empty()) continue;
        if (line == "report") {
            for (const auto& [n, a] : bank) std::cout << n << ' ' << a.balance << (a.frozen ? " (frozen)" : "") << '\n';
            continue;
        }
        try {
            if (line.rfind("batch ", 0) == 0) {
                Bank copy = bank;                    // strong guarantee: work on a copy
                std::stringstream ops(line.substr(6));
                int n = 0;
                for (std::string op; std::getline(ops, op, ';');) {
                    std::istringstream in(op);
                    ++n;
                    try { apply(copy, in); }
                    catch (const BankError& e) { throw BankError("batch step " + std::to_string(n) + ": " + e.what()); }
                }
                bank.swap(copy);                     // commit
                std::cout << "ok batch of " << n << '\n';
            } else {
                std::istringstream in(line);
                apply(bank, in);
                std::cout << "ok\n";
            }
        } catch (const BankError& e) {
            std::cout << "error: " << e.what() << '\n';
        }
    }
}
```

**Input:** one operation per line: `open NAME AMOUNT`, `deposit NAME AMOUNT`, `withdraw NAME AMOUNT`,
`transfer FROM TO AMOUNT`, `freeze NAME`, `batch OP;OP;...` (spaces around `;` are allowed), `report`.
Amounts are non-negative. **Output:** exactly what the C++ program prints.

```rust starter
use std::io::BufRead;

fn main() {
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        if !line.is_empty() {
            println!("ok");
        }
    }
}
```

```rust solution
use std::collections::BTreeMap;
use std::fmt;
use std::io::BufRead;

#[derive(Clone, Default)]
struct Account {
    balance: i64,
    frozen: bool,
}

type Bank = BTreeMap<String, Account>;

enum BankError {
    Unknown(String),
    Insufficient { name: String, need: i64, have: i64 },
    Frozen(String),
    Exists(String),
    BadOp(String),
    InBatch(usize, Box<BankError>),
}

impl fmt::Display for BankError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            BankError::Unknown(n) => write!(f, "unknown account {n}"),
            BankError::Insufficient { name, need, have } => {
                write!(f, "insufficient funds in {name}: need {need}, have {have}")
            }
            BankError::Frozen(n) => write!(f, "account {n} is frozen"),
            BankError::Exists(n) => write!(f, "account {n} exists"),
            BankError::BadOp(op) => write!(f, "bad operation {op}"),
            BankError::InBatch(i, e) => write!(f, "batch step {i}: {e}"),
        }
    }
}

fn find<'a>(b: &'a mut Bank, n: &str) -> Result<&'a mut Account, BankError> {
    b.get_mut(n).ok_or_else(|| BankError::Unknown(n.to_string()))
}

fn usable<'a>(b: &'a mut Bank, n: &str) -> Result<&'a mut Account, BankError> {
    let a = find(b, n)?;
    if a.frozen { Err(BankError::Frozen(n.to_string())) } else { Ok(a) }
}

fn apply(b: &mut Bank, op: &str) -> Result<(), BankError> {
    let w: Vec<&str> = op.split_whitespace().collect();
    let amt = |i: usize| w.get(i).and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
    match w.first().copied().unwrap_or("") {
        "open" => {
            if b.contains_key(w[1]) {
                return Err(BankError::Exists(w[1].to_string()));
            }
            b.insert(w[1].to_string(), Account { balance: amt(2), frozen: false });
        }
        "deposit" => usable(b, w[1])?.balance += amt(2),
        "withdraw" => {
            let a = usable(b, w[1])?;
            if a.balance < amt(2) {
                return Err(BankError::Insufficient { name: w[1].to_string(), need: amt(2), have: a.balance });
            }
            a.balance -= amt(2);
        }
        "transfer" => {
            let (x, y, n) = (w[1], w[2], amt(3));
            find(b, x)?;
            find(b, y)?;
            let have = usable(b, x)?.balance;
            usable(b, y)?;
            if have < n {
                return Err(BankError::Insufficient { name: x.to_string(), need: n, have });
            }
            usable(b, x)?.balance -= n;
            usable(b, y)?.balance += n;
        }
        "freeze" => find(b, w[1])?.frozen = true,
        other => return Err(BankError::BadOp(other.to_string())),
    }
    Ok(())
}

fn run(bank: &mut Bank, line: &str) -> Result<String, BankError> {
    match line.strip_prefix("batch ") {
        Some(ops) => {
            let mut copy = bank.clone();
            let mut n = 0;
            for op in ops.split(';') {
                n += 1;
                apply(&mut copy, op).map_err(|e| BankError::InBatch(n, Box::new(e)))?;
            }
            *bank = copy;
            Ok(format!("ok batch of {n}"))
        }
        None => apply(bank, line).map(|_| "ok".to_string()),
    }
}

fn main() {
    let mut bank = Bank::new();
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        if line.is_empty() {
            continue;
        }
        if line == "report" {
            for (n, a) in &bank {
                println!("{n} {}{}", a.balance, if a.frozen { " (frozen)" } else { "" });
            }
            continue;
        }
        match run(&mut bank, &line) {
            Ok(msg) => println!("{msg}"),
            Err(e) => println!("error: {e}"),
        }
    }
}
```

```hint
Mirror the C++ check order exactly in `transfer`: both accounts must exist (source first), then the source
must not be frozen, then the destination, then the balance check. Error messages depend on which check fails
first.
```

```hint
The batch's strong guarantee is one line in Rust: clone the map, apply every step to the clone with `?`, and
assign it back only at the end. A nested error can be wrapped with `map_err` into a variant holding a
`Box<BankError>`.
```

```stdin
open alice 100
open bob 20
withdraw bob 50
transfer alice bob 30
deposit carol 5
open alice 1
report
```

```expected
ok
ok
error: insufficient funds in bob: need 50, have 20
ok
error: unknown account carol
error: account alice exists
alice 70
bob 50
```

```stdin
open a 10
open b 0
batch transfer a b 5; transfer a b 5; withdraw b 10
report
batch deposit a 100; transfer a b 1; withdraw a 500
report
freeze b
batch deposit a 1;deposit b 1
transfer a b 0
close a
report
```

```expected
ok
ok
ok batch of 3
a 0
b 0
error: batch step 3: insufficient funds in a: need 500, have 99
a 0
b 0
ok
error: batch step 2: account b is frozen
error: account b is frozen
error: bad operation close
a 0
b 0 (frozen)
```

```stdin
open x 5
freeze x
freeze ghost
transfer ghost x 1
transfer x ghost 1
transfer x x 1
deposit x 0
batch open y 1; open y 2
batch open y 1
report
```

```expected hidden
ok
ok
error: unknown account ghost
error: unknown account ghost
error: unknown account ghost
error: account x is frozen
error: account x is frozen
error: batch step 2: account y exists
ok batch of 1
x 5 (frozen)
y 1
```

```checks
mustnot unsafe :: The port must be safe Rust.
must enum\s+\w*Error :: Model the failures as an error enum.
must impl\s+(std::)?fmt::Display\s+for :: Give the error type a Display implementation.
must \?; :: Propagate errors with ?.
mustnot catch_unwind|panic! :: Errors are values, not panics.
```
:::

:::exercise Port Dijkstra with path reconstruction {hard}
Port this shortest-path program. The C++ version uses `std::priority_queue` with `std::greater` over
`(distance, node)` pairs and breaks ties between equally short paths by the smallest predecessor id; in Rust,
use `BinaryHeap` with `std::cmp::Reverse`.

```cpp
#include <climits>
#include <functional>
#include <iostream>
#include <queue>
#include <utility>
#include <vector>

int main() {
    int n, m;
    std::cin >> n >> m;
    std::vector<std::vector<std::pair<int, long long>>> adj(n);
    for (int i = 0; i < m; ++i) {
        int u, v;
        long long w;
        std::cin >> u >> v >> w;
        adj[u].push_back({v, w});
        adj[v].push_back({u, w});
    }
    int s, t;
    while (std::cin >> s >> t) {
        std::vector<long long> dist(n, LLONG_MAX);
        std::vector<int> prev(n, -1);
        std::priority_queue<std::pair<long long, int>, std::vector<std::pair<long long, int>>, std::greater<>> pq;
        dist[s] = 0;
        pq.push({0, s});
        int settled = 0;
        while (!pq.empty()) {
            auto [d, u] = pq.top();
            pq.pop();
            if (d > dist[u]) continue;
            ++settled;
            for (auto [v, w] : adj[u]) {
                long long nd = d + w;
                if (nd < dist[v] || (nd == dist[v] && u < prev[v])) {
                    if (nd < dist[v]) pq.push({nd, v});
                    dist[v] = nd;
                    prev[v] = u;
                }
            }
        }
        if (dist[t] == LLONG_MAX) {
            std::cout << s << " -> " << t << ": unreachable (" << settled << " settled)\n";
            continue;
        }
        std::vector<int> path;
        for (int v = t; v != -1; v = prev[v]) path.push_back(v);
        std::cout << s << " -> " << t << ": " << dist[t] << " via";
        for (auto it = path.rbegin(); it != path.rend(); ++it) std::cout << ' ' << *it;
        std::cout << " (" << settled << " settled)\n";
    }
}
```

**Input:** `N M`, then `M` undirected edges `U V W` (`0 <= U, V < N`, `W >= 1`), then any number of queries
`S T`. **Output:** exactly what the C++ program prints (`settled` counts nodes popped with their final
distance).

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let m = v[1] as usize;
    for q in v[2 + 3 * m..].chunks(2) {
        println!("{} -> {}: unreachable (0 settled)", q[0], q[1]);
    }
}
```

```rust solution
use std::cmp::Reverse;
use std::collections::BinaryHeap;
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let (n, m) = (v[0] as usize, v[1] as usize);
    let mut adj: Vec<Vec<(usize, i64)>> = vec![Vec::new(); n];
    for e in v[2..2 + 3 * m].chunks(3) {
        let (a, b, w) = (e[0] as usize, e[1] as usize, e[2]);
        adj[a].push((b, w));
        adj[b].push((a, w));
    }
    for q in v[2 + 3 * m..].chunks(2) {
        let (s, t) = (q[0] as usize, q[1] as usize);
        let mut dist: Vec<Option<i64>> = vec![None; n];
        let mut prev: Vec<Option<usize>> = vec![None; n];
        let mut heap = BinaryHeap::new();
        dist[s] = Some(0);
        heap.push(Reverse((0i64, s)));
        let mut settled = 0;
        while let Some(Reverse((d, u))) = heap.pop() {
            if dist[u].is_some_and(|best| d > best) {
                continue;
            }
            settled += 1;
            for &(x, w) in &adj[u] {
                let nd = d + w;
                let better = match dist[x] {
                    None => true,
                    Some(cur) => nd < cur || (nd == cur && prev[x].is_some_and(|p| u < p)),
                };
                if better {
                    if dist[x].is_none_or(|cur| nd < cur) {
                        heap.push(Reverse((nd, x)));
                    }
                    dist[x] = Some(nd);
                    prev[x] = Some(u);
                }
            }
        }
        match dist[t] {
            None => println!("{s} -> {t}: unreachable ({settled} settled)"),
            Some(d) => {
                let mut path = vec![t];
                let mut cur = t;
                while let Some(p) = prev[cur] {
                    path.push(p);
                    cur = p;
                }
                let shown: Vec<String> = path.iter().rev().map(|x| x.to_string()).collect();
                println!("{s} -> {t}: {d} via {} ({settled} settled)", shown.join(" "));
            }
        }
    }
}
```

```hint
`Reverse((dist, node))` turns Rust's max-heap into a min-heap ordered by distance, then node id, exactly
like `std::greater` on `std::pair`.
```

```hint
`Option<i64>` and `Option<usize>` replace the `LLONG_MAX` and `-1` sentinels. Be careful to keep the C++
comparisons' meaning: in the C++ tie-break `u < prev[v]`, a `prev` of `-1` is never larger than `u`, and
`prev[s]` stays `-1` (the source never gets a predecessor, because nothing reaches it with distance 0).
```

```stdin
5 6
0 1 4
0 2 1
2 1 2
1 3 1
2 3 5
3 4 3
0 4
4 0
0 0
```

```expected
0 -> 4: 7 via 0 2 1 3 4 (5 settled)
4 -> 0: 7 via 4 3 1 2 0 (5 settled)
0 -> 0: 0 via 0 (5 settled)
```

```stdin
6 4
0 1 1
1 2 1
0 2 2
3 4 1
0 2
2 0
0 4
5 5
```

```expected
0 -> 2: 2 via 0 2 (3 settled)
2 -> 0: 2 via 2 1 0 (3 settled)
0 -> 4: unreachable (3 settled)
5 -> 5: 0 via 5 (1 settled)
```

```stdin
4 5
3 1 2
3 2 2
1 0 1
2 0 1
0 3 10
3 0
0 3
```

```expected hidden
3 -> 0: 3 via 3 1 0 (4 settled)
0 -> 3: 3 via 0 1 3 (4 settled)
```

```checks
mustnot unsafe :: The port must be safe Rust.
must BinaryHeap :: Use std::collections::BinaryHeap.
must Reverse :: Turn the max-heap into a min-heap with std::cmp::Reverse.
```
:::
