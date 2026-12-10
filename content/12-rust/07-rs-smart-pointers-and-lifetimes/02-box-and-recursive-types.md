---
title: Box and Recursive Types
summary: Box<T> versus std::unique_ptr (never null, Option<Box<T>> for free, use-after-move as a compile error), why recursive types need indirection in both languages, a singly linked stack with Option<Box<Node>>, take and as_deref, expression trees as enums of boxes versus class hierarchies, and avoiding recursive-drop stack overflows.
---

`Box<T>` is Rust's owning heap pointer: one allocation, one owner, freed when the box is dropped. It is
`std::unique_ptr<T>` with two differences that matter: **a `Box` is never null**, and **a moved-from `Box`
can't be used** (the compiler forbids it rather than leaving a null pointer behind).

## Box versus unique_ptr

:::compare Allocating, moving and freeing
```cpp run
#include <iostream>
#include <memory>
#include <optional>

struct Point { int x, y; };

int main() {
    auto p = std::make_unique<Point>(Point{1, 2});
    std::unique_ptr<Point> q = std::move(p); // ownership moves; p becomes null
    std::cout << q->x + q->y << ' ' << (p == nullptr) << '\n';
    // p->x here would compile and dereference null: undefined behavior
    std::cout << sizeof(std::unique_ptr<Point>) << ' ' << sizeof(std::optional<std::unique_ptr<Point>>) << '\n';
}
```

```output
3 1
8 16
```

```rust run
use std::mem::size_of;

struct Point { x: i32, y: i32 }

fn main() {
    let p = Box::new(Point { x: 1, y: 2 });
    let q = p; // ownership moves; p can't be used any more
    println!("{}", q.x + q.y);
    // println!("{}", p.x); // error[E0382]: borrow of moved value: `p`
    println!("{} {}", size_of::<Box<Point>>(), size_of::<Option<Box<Point>>>());
}
```

```output
3
8 8
```
:::

Since a `Box` can't be null, "maybe a pointer" is `Option<Box<T>>`, and the compiler stores `None` as the
null pointer (the **niche optimization**), so it is still 8 bytes on x86-64. You get a nullable owning pointer
at no cost, *and* the type system forces you to check for `None` before dereferencing. `std::unique_ptr`
merges the two concepts, so every dereference is a potential null dereference.

Other parallels: `Box::new(v)` is `std::make_unique<T>(v)`; `*b` and auto-deref in `b.method()` are
`*p` and `p->method()`; `Box<dyn Trait>` is `std::unique_ptr<Base>` (module 5); `Box<[T]>` is
`std::unique_ptr<T[]>` but knows its length; `Box::into_raw` / `Box::from_raw` are `release()` and the
pointer constructor. There's no custom deleter: a type's `Drop` impl decides how it is freed.

## Recursive types need indirection

A type that contains itself by value would be infinitely large, in both languages. The difference is only in
the error message:

:::compare A list node that contains the next node
```cpp compile-error
struct Node {
    int value;
    Node next; // error: field 'next' has incomplete type 'Node'
};

int main() { return 0; }
```

```rust compile-error
enum List {
    Cons(i32, List), // error[E0072]: recursive type `List` has infinite size
    Nil,
}

fn main() {
    let _ = List::Nil;
}
```
:::

The fix is the same too: store a pointer, whose size is known. In C++ that's `std::unique_ptr<Node>` (or a raw
pointer); in Rust it's `Box<List>`, and the compiler's `help:` line says exactly that ("insert some
indirection (e.g., a `Box`, `Rc`, or `&`) to break the cycle").

## A singly linked stack

The idiomatic shape is a struct holding `Option<Box<Node>>`: `None` is the empty list, and each node owns the
next one.

:::compare A stack as a linked list
```cpp run
#include <iostream>
#include <memory>
#include <optional>

struct Node {
    int value;
    std::unique_ptr<Node> next;
};

struct Stack {
    std::unique_ptr<Node> head;
    void push(int v) { head = std::make_unique<Node>(Node{v, std::move(head)}); }
    std::optional<int> pop() {
        if (!head) return std::nullopt;
        int v = head->value;
        head = std::move(head->next);
        return v;
    }
    const int* peek() const { return head ? &head->value : nullptr; }
};

int main() {
    Stack s;
    for (int i = 1; i <= 3; ++i) s.push(i * 10);
    std::cout << *s.peek() << '\n';
    for (const Node* n = s.head.get(); n; n = n->next.get()) std::cout << n->value << ' ';
    std::cout << '\n';
    while (auto v = s.pop()) std::cout << *v << ' ';
    std::cout << '\n' << (s.peek() == nullptr) << '\n';
}
```

```output
30
30 20 10 
30 20 10 
1
```

```rust run
struct Node {
    value: i32,
    next: Option<Box<Node>>,
}

struct Stack {
    head: Option<Box<Node>>,
}

impl Stack {
    fn push(&mut self, value: i32) {
        let old = self.head.take(); // move the old head out, leaving None
        self.head = Some(Box::new(Node { value, next: old }));
    }

    fn pop(&mut self) -> Option<i32> {
        let node = self.head.take()?;
        self.head = node.next;
        Some(node.value)
    }

    fn peek(&self) -> Option<&i32> {
        self.head.as_deref().map(|n| &n.value)
    }
}

fn main() {
    let mut s = Stack { head: None };
    for i in 1..=3 {
        s.push(i * 10);
    }
    println!("{:?}", s.peek());
    let mut cur = s.head.as_deref();
    while let Some(n) = cur {
        print!("{} ", n.value);
        cur = n.next.as_deref();
    }
    println!();
    while let Some(v) = s.pop() {
        print!("{v} ");
    }
    println!();
    println!("{:?}", s.peek());
}
```

```output
Some(30)
30 20 10 
30 20 10 
None
```
:::

Two `Option` methods do most of the work:

- **`take()`** moves the value out of an `Option` and leaves `None` behind. You can't simply move
  `self.head` out of a `&mut self` (that would leave the struct with a hole), but you can swap something
  valid in. It's what `std::move` from a `unique_ptr` does implicitly (leaving null), made explicit.
  `std::mem::replace(&mut x, new)` and `std::mem::take(&mut x)` generalize it.
- **`as_deref()`** turns `&Option<Box<Node>>` into `Option<&Node>`: a borrowed, nullable view, which is what
  `unique_ptr::get()` returns as a raw pointer.

## Expression trees

Trees with different kinds of nodes are where enums of boxes shine. In C++ you'd write a class hierarchy with
`std::unique_ptr` children and virtual functions (or a `std::variant` with `std::unique_ptr` alternatives and
`std::visit`):

:::compare Evaluating an expression tree
```cpp run
#include <iostream>
#include <memory>
#include <string>

struct Expr {
    virtual ~Expr() = default;
    virtual long eval() const = 0;
    virtual std::string show() const = 0;
};
struct Num : Expr {
    long v;
    explicit Num(long v) : v(v) {}
    long eval() const override { return v; }
    std::string show() const override { return std::to_string(v); }
};
struct Bin : Expr {
    char op;
    std::unique_ptr<Expr> l, r;
    Bin(char op, std::unique_ptr<Expr> l, std::unique_ptr<Expr> r) : op(op), l(std::move(l)), r(std::move(r)) {}
    long eval() const override { return op == '+' ? l->eval() + r->eval() : l->eval() * r->eval(); }
    std::string show() const override { return "(" + l->show() + " " + op + " " + r->show() + ")"; }
};

int main() {
    // (2 + 3) * 4
    auto e = std::make_unique<Bin>('*',
        std::make_unique<Bin>('+', std::make_unique<Num>(2), std::make_unique<Num>(3)),
        std::make_unique<Num>(4));
    std::cout << e->show() << " = " << e->eval() << '\n';
}
```

```output
((2 + 3) * 4) = 20
```

```rust run
enum Expr {
    Num(i64),
    Add(Box<Expr>, Box<Expr>),
    Mul(Box<Expr>, Box<Expr>),
}

use Expr::*;

impl Expr {
    fn eval(&self) -> i64 {
        match self {
            Num(v) => *v,
            Add(l, r) => l.eval() + r.eval(),
            Mul(l, r) => l.eval() * r.eval(),
        }
    }

    fn show(&self) -> String {
        match self {
            Num(v) => v.to_string(),
            Add(l, r) => format!("({} + {})", l.show(), r.show()),
            Mul(l, r) => format!("({} * {})", l.show(), r.show()),
        }
    }
}

fn main() {
    // (2 + 3) * 4
    let e = Mul(Box::new(Add(Box::new(Num(2)), Box::new(Num(3)))), Box::new(Num(4)));
    println!("{} = {}", e.show(), e.eval());
}
```

```output
((2 + 3) * 4) = 20
```
:::

The enum version is closed (adding a node kind means updating every `match`, and the compiler lists the ones
you missed), while the class hierarchy is open (anyone can add a subclass) but adding an *operation* means
touching every class. That's the classic expression problem; for syntax trees, which rarely gain node kinds
but often gain passes (evaluate, print, simplify, type-check), the enum is usually the better fit.

Pattern matching through boxes works with `match self` as above; to restructure a tree you can match on the
boxed contents by dereferencing: `match *boxed { Add(l, r) => ..., _ => ... }` moves the children out.

## Dropping long chains

Dropping the head of a list drops its `next`, which drops *its* `next`, and so on: a recursion as deep as the
list. A million-node list overflows the stack in both languages (`std::unique_ptr` chains have the same
problem). The fix is also the same: unlink the nodes iteratively in a custom destructor:

```rust run
struct Node {
    next: Option<Box<Node>>,
}

struct List {
    head: Option<Box<Node>>,
    len: usize,
}

impl Drop for List {
    fn drop(&mut self) {
        let mut cur = self.head.take();
        while let Some(mut node) = cur {
            cur = node.next.take(); // detach before `node` is dropped, so each drop is shallow
        }
    }
}

fn main() {
    let mut list = List { head: None, len: 0 };
    for _ in 0..1_000_000 {
        list.head = Some(Box::new(Node { next: list.head.take() }));
        list.len += 1;
    }
    println!("built {} nodes", list.len);
    drop(list); // without the Drop impl above, this would overflow the stack
    println!("dropped");
}
```

```output
built 1000000 nodes
dropped
```

:::quiz
On x86-64, what is `std::mem::size_of::<Option<Box<u64>>>()`?

- [x] 8
- [ ] 9
- [ ] 16
- [ ] 24

A `Box` is never null, so `Option` uses the null pointer to represent `None` (the niche optimization).
`std::optional<std::unique_ptr<T>>` can't do this and is 16 bytes.
:::

:::quiz
Inside `fn pop(&mut self) -> Option<i32>`, why does `let node = self.head?;` not compile, while
`let node = self.head.take()?;` does?

- [ ] `?` doesn't work on `Option`
- [x] The first tries to move the box out of `self`, which is only borrowed; `take()` swaps in `None`
- [ ] `Box` doesn't implement `Copy`, so it can never be moved
- [ ] The first one compiles too

You can't move out of a borrowed struct and leave a hole. `take()` (like `std::mem::replace`) leaves a valid
`None` in its place and hands you the old value.
:::

:::exercise A Box-based stack {easy}
Implement the stack from this lesson, plus two more operations, using `Option<Box<Node>>`.

- `push(v)`, `pop() -> Option<i64>`, `peek() -> Option<&i64>`, `len() -> usize` (count the nodes);
- `reverse()`: reverse the list **in place**, relinking the existing nodes (no new allocations): repeatedly
  `take` the head node and push it onto a new chain.

**Input:** commands `push N`, `pop`, `peek`, `len`, `reverse`, `show`.
**Output:** `pop` prints the value or `empty`; `peek` prints `top N` or `empty`; `len` prints `len N`;
`show` prints the values from top to bottom inside brackets, like `[3 2 1]`. `push` and `reverse` print
nothing.

```rust starter
use std::io::{self, Read};

struct Node {
    value: i64,
    next: Option<Box<Node>>,
}

struct Stack {
    head: Option<Box<Node>>,
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let s = Stack { head: None };
    for line in input.lines() {
        let _ = (line, &s.head);
    }
}
```

```rust solution
use std::io::{self, Read};

struct Node {
    value: i64,
    next: Option<Box<Node>>,
}

struct Stack {
    head: Option<Box<Node>>,
}

impl Stack {
    fn push(&mut self, value: i64) {
        let next = self.head.take();
        self.head = Some(Box::new(Node { value, next }));
    }

    fn pop(&mut self) -> Option<i64> {
        let node = self.head.take()?;
        self.head = node.next;
        Some(node.value)
    }

    fn peek(&self) -> Option<&i64> {
        self.head.as_deref().map(|n| &n.value)
    }

    fn values(&self) -> Vec<i64> {
        let mut out = Vec::new();
        let mut cur = self.head.as_deref();
        while let Some(n) = cur {
            out.push(n.value);
            cur = n.next.as_deref();
        }
        out
    }

    fn len(&self) -> usize {
        self.values().len()
    }

    fn reverse(&mut self) {
        let mut reversed: Option<Box<Node>> = None;
        let mut cur = self.head.take();
        while let Some(mut node) = cur {
            cur = node.next.take();
            node.next = reversed;
            reversed = Some(node);
        }
        self.head = reversed;
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut s = Stack { head: None };
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["push", n] => s.push(n.parse().unwrap()),
            ["pop"] => match s.pop() {
                Some(v) => println!("{v}"),
                None => println!("empty"),
            },
            ["peek"] => match s.peek() {
                Some(v) => println!("top {v}"),
                None => println!("empty"),
            },
            ["len"] => println!("len {}", s.len()),
            ["reverse"] => s.reverse(),
            ["show"] => {
                let v: Vec<String> = s.values().iter().map(|x| x.to_string()).collect();
                println!("[{}]", v.join(" "));
            }
            _ => {}
        }
    }
}
```

```hint
Walk the list without consuming it: `let mut cur = self.head.as_deref(); while let Some(n) = cur { ...; cur = n.next.as_deref(); }`.
```

```hint
Reverse: `let mut cur = self.head.take();` then loop `while let Some(mut node) = cur { cur = node.next.take(); node.next = reversed; reversed = Some(node); }`.
Each node's `Box` is reused, so nothing is allocated.
```

```stdin
push 1
push 2
push 3
show
reverse
show
peek
pop
len
```

```expected
[3 2 1]
[1 2 3]
top 1
1
len 2
```

```stdin
pop
peek
show
reverse
show
len
push -7
reverse
show
```

```expected hidden
empty
empty
[]
[]
len 0
[-7]
```

```checks
must Option\s*<\s*Box\s*<\s*Node\s*>\s*> :: Link the nodes with Option<Box<Node>>.
must \.take\(\) :: Use Option::take to move nodes out.
```
:::

:::exercise Port the expression tree {medium}
Port this C++ prefix-notation parser and evaluator to a Rust `enum` with `Box`ed children and `match`.

```cpp
struct Expr { virtual ~Expr() = default; virtual long eval() const = 0; virtual std::string show() const = 0; };
struct Num : Expr { long v; /* eval: v, show: v */ };
struct Neg : Expr { std::unique_ptr<Expr> e; /* eval: -e, show: "-" + e */ };
struct Bin : Expr { char op; std::unique_ptr<Expr> l, r;
                    /* eval: l op r for + - *, show: "(" + l + " op " + r + ")" */ };

// Prefix notation: "+ 1 * 2 3" is 1 + (2 * 3). "~" is unary minus.
std::unique_ptr<Expr> parse(std::istringstream& in) {
    std::string tok;
    in >> tok;
    if (tok == "~") return std::make_unique<Neg>(parse(in));
    if (tok == "+" || tok == "-" || tok == "*") {
        auto l = parse(in);
        auto r = parse(in);
        return std::make_unique<Bin>(tok[0], std::move(l), std::move(r));
    }
    return std::make_unique<Num>(std::stol(tok));
}
```

**Input:** one well-formed prefix expression per line.
**Output:** per line, `SHOW = VALUE`. Also count the nodes of the tree: append ` [N nodes]`.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        println!("{line} = 0 [0 nodes]");
    }
}
```

```rust solution
use std::io::{self, Read};

enum Expr {
    Num(i64),
    Neg(Box<Expr>),
    Bin(char, Box<Expr>, Box<Expr>),
}

fn parse<'a>(tokens: &mut impl Iterator<Item = &'a str>) -> Expr {
    let tok = tokens.next().unwrap();
    match tok {
        "~" => Expr::Neg(Box::new(parse(tokens))),
        "+" | "-" | "*" => {
            let l = parse(tokens);
            let r = parse(tokens);
            Expr::Bin(tok.chars().next().unwrap(), Box::new(l), Box::new(r))
        }
        _ => Expr::Num(tok.parse().unwrap()),
    }
}

impl Expr {
    fn eval(&self) -> i64 {
        match self {
            Expr::Num(v) => *v,
            Expr::Neg(e) => -e.eval(),
            Expr::Bin('+', l, r) => l.eval() + r.eval(),
            Expr::Bin('-', l, r) => l.eval() - r.eval(),
            Expr::Bin(_, l, r) => l.eval() * r.eval(),
        }
    }

    fn show(&self) -> String {
        match self {
            Expr::Num(v) => v.to_string(),
            Expr::Neg(e) => format!("-{}", e.show()),
            Expr::Bin(op, l, r) => format!("({} {} {})", l.show(), op, r.show()),
        }
    }

    fn nodes(&self) -> usize {
        match self {
            Expr::Num(_) => 1,
            Expr::Neg(e) => 1 + e.nodes(),
            Expr::Bin(_, l, r) => 1 + l.nodes() + r.nodes(),
        }
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let e = parse(&mut line.split_whitespace());
        println!("{} = {} [{} nodes]", e.show(), e.eval(), e.nodes());
    }
}
```

```hint
`enum Expr { Num(i64), Neg(Box<Expr>), Bin(char, Box<Expr>, Box<Expr>) }`. The parser can take
`&mut impl Iterator<Item = &str>` (pass `&mut line.split_whitespace()`), mirroring the C++ `istringstream&`.
```

```hint
Patterns can match the operator directly: `Expr::Bin('+', l, r) => l.eval() + r.eval()`.
```

```stdin
+ 1 * 2 3
* ~ 4 - 10 3
7
```

```expected
(1 + (2 * 3)) = 7 [5 nodes]
(-4 * (10 - 3)) = -28 [6 nodes]
7 = 7 [1 nodes]
```

```stdin
~ ~ -5
- - - 1 2 3 4
```

```expected hidden
---5 = -5 [3 nodes]
(((1 - 2) - 3) - 4) = -8 [7 nodes]
```

```checks
must enum\s+Expr :: Model the tree as an enum.
must Box\s*<\s*Expr\s*> :: Box the children.
mustnot \bdyn\b :: Use an enum and match instead of trait objects.
```
:::

:::exercise Binary search tree with deletion {hard}
Implement an unbalanced binary search tree of distinct `i64` keys with `Option<Box<Node>>` links.

**Input:** commands, one per line:
- `insert K`: prints `inserted K` or `duplicate K`;
- `delete K`: prints `deleted K` or `missing K`. To delete a node with two children, replace its key with
  the **smallest key of its right subtree** and delete that node from the right subtree;
- `contains K`: prints `yes` or `no`;
- `inorder`: the keys in ascending order, space-separated, inside brackets: `[1 5 9]`;
- `preorder`: the keys in pre-order (node, left, right), same format; this reveals the shape;
- `height`: `height H`, where an empty tree has height 0 and a single node height 1;
- `range LO HI`: the keys `k` with `LO <= k <= HI` in ascending order, inside brackets, visiting only
  subtrees that can contain such keys.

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
use std::io::{self, Read};

type Link = Option<Box<Node>>;

struct Node {
    key: i64,
    left: Link,
    right: Link,
}

fn insert(link: &mut Link, key: i64) -> bool {
    match link {
        None => {
            *link = Some(Box::new(Node { key, left: None, right: None }));
            true
        }
        Some(n) if key < n.key => insert(&mut n.left, key),
        Some(n) if key > n.key => insert(&mut n.right, key),
        Some(_) => false,
    }
}

fn take_min(link: &mut Link) -> Option<i64> {
    if link.as_ref()?.left.is_some() {
        return take_min(&mut link.as_mut()?.left);
    }
    let node = link.take()?;
    *link = node.right;
    Some(node.key)
}

fn delete(link: &mut Link, key: i64) -> bool {
    let Some(n) = link else { return false };
    if key < n.key {
        return delete(&mut n.left, key);
    }
    if key > n.key {
        return delete(&mut n.right, key);
    }
    match (n.left.take(), n.right.take()) {
        (None, None) => *link = None,
        (Some(l), None) => *link = Some(l),
        (None, Some(r)) => *link = Some(r),
        (Some(l), Some(r)) => {
            n.left = Some(l);
            n.right = Some(r);
            n.key = take_min(&mut n.right).unwrap();
        }
    }
    true
}

fn contains(link: &Link, key: i64) -> bool {
    match link {
        None => false,
        Some(n) if key < n.key => contains(&n.left, key),
        Some(n) if key > n.key => contains(&n.right, key),
        Some(_) => true,
    }
}

fn inorder(link: &Link, out: &mut Vec<i64>) {
    if let Some(n) = link {
        inorder(&n.left, out);
        out.push(n.key);
        inorder(&n.right, out);
    }
}

fn preorder(link: &Link, out: &mut Vec<i64>) {
    if let Some(n) = link {
        out.push(n.key);
        preorder(&n.left, out);
        preorder(&n.right, out);
    }
}

fn height(link: &Link) -> usize {
    link.as_ref().map_or(0, |n| 1 + height(&n.left).max(height(&n.right)))
}

fn range(link: &Link, lo: i64, hi: i64, out: &mut Vec<i64>) {
    if let Some(n) = link {
        if lo < n.key {
            range(&n.left, lo, hi, out);
        }
        if lo <= n.key && n.key <= hi {
            out.push(n.key);
        }
        if n.key < hi {
            range(&n.right, lo, hi, out);
        }
    }
}

fn show(v: &[i64]) -> String {
    format!("[{}]", v.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(" "))
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut root: Link = None;
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        let num = |i: usize| -> i64 { p[i].parse().unwrap() };
        match p.first().copied() {
            Some("insert") => {
                let k = num(1);
                println!("{} {k}", if insert(&mut root, k) { "inserted" } else { "duplicate" });
            }
            Some("delete") => {
                let k = num(1);
                println!("{} {k}", if delete(&mut root, k) { "deleted" } else { "missing" });
            }
            Some("contains") => println!("{}", if contains(&root, num(1)) { "yes" } else { "no" }),
            Some("inorder") | Some("preorder") => {
                let mut v = Vec::new();
                if p[0] == "inorder" { inorder(&root, &mut v) } else { preorder(&root, &mut v) }
                println!("{}", show(&v));
            }
            Some("height") => println!("height {}", height(&root)),
            Some("range") => {
                let mut v = Vec::new();
                range(&root, num(1), num(2), &mut v);
                println!("{}", show(&v));
            }
            _ => {}
        }
    }
}
```

```hint
Write the operations as free functions on `&mut Option<Box<Node>>` (a "link"). Then inserting into an empty
spot is just `*link = Some(Box::new(...))`, and the root needs no special case.
```

```hint
Deleting: once you've found the node, `take()` both children and match on the pair. With zero or one child,
replace the whole link. With two, put them back and set the key to `take_min(&mut n.right)`, a helper that
unlinks the leftmost node of a subtree (replacing it with its right child) and returns its key.
```

```hint
If the borrow checker rejects a recursive `match link { Some(n) => ... *link = ... }`, check that you don't
use `n` after assigning to `*link`. Taking the children out first, as above, keeps the borrows short.
```

```stdin
insert 50
insert 30
insert 70
insert 20
insert 40
insert 60
insert 80
insert 30
inorder
preorder
height
delete 30
preorder
delete 50
preorder
contains 50
contains 40
range 35 65
delete 99
```

```expected
inserted 50
inserted 30
inserted 70
inserted 20
inserted 40
inserted 60
inserted 80
duplicate 30
[20 30 40 50 60 70 80]
[50 30 20 40 70 60 80]
height 3
deleted 30
[50 40 20 70 60 80]
deleted 50
[60 40 20 70 80]
no
yes
[40 60]
missing 99
```

```stdin
inorder
height
delete 1
insert 1
delete 1
inorder
insert 5
insert 4
insert 3
insert 2
height
range 0 100
range 3 3
delete 5
preorder
```

```expected hidden
[]
height 0
missing 1
inserted 1
deleted 1
[]
inserted 5
inserted 4
inserted 3
inserted 2
height 4
[2 3 4 5]
[3]
deleted 5
[4 3 2]
```

```stdin
insert 10
insert 5
insert 15
insert 12
insert 18
insert 11
delete 10
preorder
delete 15
preorder
delete 12
preorder
height
range 6 11
```

```expected hidden
inserted 10
inserted 5
inserted 15
inserted 12
inserted 18
inserted 11
deleted 10
[11 5 15 12 18]
deleted 15
[11 5 18 12]
deleted 12
[11 5 18]
height 2
[11]
```

```checks
must Option\s*<\s*Box\s*<\s*Node\s*>\s*> :: Link the nodes with Option<Box<Node>>.
```
:::
