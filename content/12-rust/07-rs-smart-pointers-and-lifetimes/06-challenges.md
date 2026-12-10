---
title: "Smart Pointers and Lifetimes: Challenges"
summary: Hard problems - a file system tree with Rc children and Weak parents, a Box-based expression parser and simplifier, a mark-and-sweep heap with generational handles, and a template renderer that returns Cow and borrows whenever it can.
---

Each problem is about choosing the right ownership structure first: who owns what, which links are strong,
weak or just indices, and what may borrow from what. Get that right and the code mostly writes itself; get it
wrong and the borrow checker will tell you, usually before the tests do.

## Warm-up: predict the output

:::quiz
What does this print?

```rust
use std::rc::Rc;

let a = Rc::new(1);
let b = Rc::clone(&a);
let _w = Rc::downgrade(&a);
let c = (*a).clone();
drop(a);
println!("{} {} {}", Rc::strong_count(&b), Rc::weak_count(&b), c);
```

- [ ] `2 1 1`
- [x] `1 1 1`
- [ ] `1 0 1`
- [ ] `2 1 Rc(1)`

`(*a).clone()` clones the `i32` inside, not the `Rc`, so it doesn't change any count (that's why
`Rc::clone(&a)` is the recommended spelling for the pointer copy). After `drop(a)`, only `b` owns the value,
and `_w` is still a weak reference.
:::

:::quiz
What happens?

```rust
use std::cell::RefCell;

let v = RefCell::new(vec![1]);
let n = v.borrow().len();
v.borrow_mut().push(n as i32 + 1);
println!("{:?}", v.borrow());
v.borrow_mut().push(v.borrow().len() as i32);
println!("{:?}", v.borrow());
```

- [ ] It prints `[1, 2]` and then `[1, 2, 2]`
- [x] It prints `[1, 2]` and then panics
- [ ] It does not compile: `v` is borrowed twice
- [ ] It panics before printing anything

A `Ref`/`RefMut` temporary lives until the end of its statement. In the first three statements each borrow
ends before the next starts. In the last-but-one statement, `v.borrow_mut()` (the receiver) is still alive when
the argument `v.borrow()` is evaluated, so it panics with "RefCell already mutably borrowed". The compiler
can't catch it: that's the trade `RefCell` makes. Computing the length into a local first, as on line 2, fixes
it.
:::

## Problems

:::exercise File system tree {hard}
Model a directory tree where **directories own their children** (`Rc`) and each directory points back to
its **parent weakly** (`Weak`), so removing a subtree frees it. Track every directory ever created in a
`Vec<Weak<...>>` to prove it.

**Input:** commands, one per line. The current directory (cwd) starts at the root `/`.

- `mkdir NAME`: create a directory in the cwd (`exists NAME` if the cwd already has an entry with that name);
- `touch NAME SIZE`: create or overwrite a file in the cwd (`exists NAME` if a directory has that name);
- `cd NAME`, `cd ..`, `cd /`: change directory (`..` at the root stays at the root); `no such dir NAME` if
  there is no such subdirectory;
- `pwd`: the absolute path, like `/src/util`, or `/` for the root;
- `ls`: `ls: ` followed by the cwd's entries sorted by name, directories as `NAME/` and files as `NAME:SIZE`;
- `du`: `du: N`, the total size of all files under the cwd;
- `find MIN`: `find: ` followed by the paths, relative to the cwd, of all files under it with size `>= MIN`,
  sorted as strings, separated by spaces;
- `rm NAME`: remove a file or a whole directory subtree from the cwd (`no such entry NAME` otherwise);
- `alive`: `alive dirs: N`, how many of the directories ever created (including the root) still exist.

Names contain no `/` or spaces.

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
use std::collections::BTreeMap;
use std::io::{self, Read};
use std::rc::{Rc, Weak};

type DirRef = Rc<RefCell<Dir>>;

struct Dir {
    name: String,
    parent: Weak<RefCell<Dir>>,
    dirs: BTreeMap<String, DirRef>,
    files: BTreeMap<String, u64>,
}

fn new_dir(name: &str, parent: Weak<RefCell<Dir>>) -> DirRef {
    Rc::new(RefCell::new(Dir { name: name.to_string(), parent, dirs: BTreeMap::new(), files: BTreeMap::new() }))
}

fn du(d: &DirRef) -> u64 {
    let d = d.borrow();
    d.files.values().sum::<u64>() + d.dirs.values().map(du).sum::<u64>()
}

fn pwd(d: &DirRef) -> String {
    let mut parts = Vec::new();
    let mut cur = Rc::clone(d);
    loop {
        let parent = cur.borrow().parent.upgrade();
        match parent {
            Some(p) => {
                parts.push(cur.borrow().name.clone());
                cur = p;
            }
            None => break,
        }
    }
    parts.reverse();
    format!("/{}", parts.join("/"))
}

fn find(d: &DirRef, min: u64, prefix: &str, out: &mut Vec<String>) {
    let d = d.borrow();
    for (name, &size) in &d.files {
        if size >= min {
            out.push(format!("{prefix}{name}"));
        }
    }
    for (name, sub) in &d.dirs {
        find(sub, min, &format!("{prefix}{name}/"), out);
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let root = new_dir("", Weak::new());
    let mut cwd = Rc::clone(&root);
    let mut created: Vec<Weak<RefCell<Dir>>> = vec![Rc::downgrade(&root)];
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["mkdir", name] => {
                let exists = {
                    let c = cwd.borrow();
                    c.dirs.contains_key(*name) || c.files.contains_key(*name)
                };
                if exists {
                    println!("exists {name}");
                } else {
                    let d = new_dir(name, Rc::downgrade(&cwd));
                    created.push(Rc::downgrade(&d));
                    cwd.borrow_mut().dirs.insert(name.to_string(), d);
                }
            }
            ["touch", name, size] => {
                let mut c = cwd.borrow_mut();
                if c.dirs.contains_key(*name) {
                    println!("exists {name}");
                } else {
                    c.files.insert(name.to_string(), size.parse().unwrap());
                }
            }
            ["cd", "/"] => cwd = Rc::clone(&root),
            ["cd", ".."] => {
                let parent = cwd.borrow().parent.upgrade();
                if let Some(p) = parent {
                    cwd = p;
                }
            }
            ["cd", name] => {
                let next = cwd.borrow().dirs.get(*name).cloned();
                match next {
                    Some(d) => cwd = d,
                    None => println!("no such dir {name}"),
                }
            }
            ["pwd"] => println!("{}", pwd(&cwd)),
            ["ls"] => {
                let c = cwd.borrow();
                let mut items: Vec<(String, String)> = c.dirs.keys().map(|n| (n.clone(), format!("{n}/"))).collect();
                items.extend(c.files.iter().map(|(n, s)| (n.clone(), format!("{n}:{s}"))));
                items.sort();
                let shown: Vec<String> = items.into_iter().map(|(_, s)| s).collect();
                println!("ls: {}", shown.join(" "));
            }
            ["du"] => println!("du: {}", du(&cwd)),
            ["rm", name] => {
                let mut c = cwd.borrow_mut();
                if c.files.remove(*name).is_none() && c.dirs.remove(*name).is_none() {
                    println!("no such entry {name}");
                }
            }
            ["find", min] => {
                let mut out = Vec::new();
                find(&cwd, min.parse().unwrap(), "", &mut out);
                out.sort();
                println!("find: {}", out.join(" "));
            }
            ["alive"] => {
                let n = created.iter().filter(|w| w.upgrade().is_some()).count();
                println!("alive dirs: {n}");
            }
            _ => {}
        }
    }
}
```

```hint
`type DirRef = Rc<RefCell<Dir>>;` with `struct Dir { name: String, parent: Weak<RefCell<Dir>>,
dirs: BTreeMap<String, DirRef>, files: BTreeMap<String, u64> }`. The root's parent is `Weak::new()`, which
never upgrades, and that's how `pwd` knows to stop.
```

```hint
Keep `RefCell` borrows short. For `cd NAME`, compute `let next = cwd.borrow().dirs.get(name).cloned();` in
one statement, *then* assign `cwd = d`: assigning while `cwd` is still borrowed would be a compile error (or,
through another handle, a panic).
```

```hint
`rm` just removes the map entry. If nothing else holds an `Rc` to the subtree, every directory in it is
freed, and their `Weak`s in your tracking list stop upgrading. With strong parent pointers the subtree would
be a cycle and leak.
```

```stdin
mkdir src
mkdir docs
touch readme.md 120
cd src
touch main.rs 900
mkdir util
cd util
touch io.rs 300
pwd
cd ..
cd ..
pwd
ls
du
find 200
cd docs
cd nope
pwd
cd ..
alive
rm src
alive
du
ls
rm src
```

```expected
/src/util
/
ls: docs/ readme.md:120 src/
du: 1320
find: src/main.rs src/util/io.rs
no such dir nope
/docs
alive dirs: 4
alive dirs: 2
du: 120
ls: docs/ readme.md:120
no such entry src
```

```stdin
cd ..
pwd
ls
du
find 0
mkdir a
mkdir a
touch a 5
touch f 5
touch f 7
mkdir f
cd a
mkdir b
cd b
mkdir c
cd c
touch deep 1000
cd /
find 6
cd a
find 1
du
cd b
pwd
cd /
alive
rm a
alive
ls
```

```expected hidden
/
ls: 
du: 0
find: 
exists a
exists a
exists f
find: a/b/c/deep f
find: b/c/deep
du: 1000
/a/b
alive dirs: 4
alive dirs: 1
ls: f:7
```

```stdin
touch a.txt 3
mkdir a
mkdir b
cd b
touch z 10
touch z 20
mkdir c
cd c
touch y 5
cd ..
cd ..
ls
du
cd b
rm z
du
rm c
ls
alive
cd ..
rm a.txt
rm a.txt
find 0
```

```expected hidden
ls: a/ a.txt:3 b/
du: 28
du: 5
ls: 
alive dirs: 3
no such entry a.txt
find: 
```

```checks
must Weak\s*<\s*RefCell\s*<\s*Dir\s*>\s*> :: Point to parents with Weak<RefCell<Dir>>.
must Rc\s*<\s*RefCell\s*<\s*Dir\s*>\s*> :: Own directories with Rc<RefCell<Dir>>.
```
:::

:::exercise Expression simplifier {hard}
Parse arithmetic expressions into a `Box`ed tree, simplify them, and evaluate them with variables.

**Grammar** (whitespace may appear between tokens; numbers are non-negative integer literals, variables are
runs of lowercase ASCII letters):

```text
expr   := term (('+' | '-') term)*      left-associative
term   := factor ('*' factor)*          left-associative
factor := NUMBER | VARIABLE | '(' expr ')'
```

**Commands:**

- `simp EXPR`: simplify bottom-up (simplify both children, then apply the first matching rule) and print:
  1. both children numbers: compute the result (`+`, `-`, `*`);
  2. `0 + e`, `e + 0`, `e - 0` become `e`;
  3. `0 * e`, `e * 0` become `0`; `1 * e`, `e * 1` become `e`;
  4. `e - e` (two structurally identical subtrees) becomes `0`.
- `eval EXPR`: print the value, or `unbound NAME` for the first unbound variable in left-to-right order;
- `let NAME = EXPR`: evaluate and store, printing `NAME = VALUE` (or the `unbound` error, storing nothing).

If an expression doesn't match the grammar (including leftover tokens), print `parse error`.

**Printing:** a number prints as itself, a negative number in parentheses like `(-8)`, a variable as its
name, and every operation as `(LEFT OP RIGHT)` with single spaces, including the outermost one.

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
use std::iter::Peekable;
use std::str::Chars;

#[derive(Clone, PartialEq, Debug)]
enum Expr {
    Num(i64),
    Var(String),
    Bin(char, Box<Expr>, Box<Expr>),
}

struct Parser<'a> {
    chars: Peekable<Chars<'a>>,
}

impl Parser<'_> {
    fn peek(&mut self) -> Option<char> {
        while self.chars.next_if(|c| c.is_whitespace()).is_some() {}
        self.chars.peek().copied()
    }

    fn expr(&mut self) -> Option<Expr> {
        let mut left = self.term()?;
        while let Some(op @ ('+' | '-')) = self.peek() {
            self.chars.next();
            left = Expr::Bin(op, Box::new(left), Box::new(self.term()?));
        }
        Some(left)
    }

    fn term(&mut self) -> Option<Expr> {
        let mut left = self.factor()?;
        while self.peek() == Some('*') {
            self.chars.next();
            left = Expr::Bin('*', Box::new(left), Box::new(self.factor()?));
        }
        Some(left)
    }

    fn factor(&mut self) -> Option<Expr> {
        match self.peek()? {
            '(' => {
                self.chars.next();
                let e = self.expr()?;
                (self.peek()? == ')').then(|| self.chars.next())?;
                Some(e)
            }
            c if c.is_ascii_digit() => {
                let mut n: i64 = 0;
                while let Some(d) = self.chars.next_if(|c| c.is_ascii_digit()) {
                    n = n * 10 + d.to_digit(10)? as i64;
                }
                Some(Expr::Num(n))
            }
            c if c.is_ascii_lowercase() => {
                let mut name = String::new();
                while let Some(ch) = self.chars.next_if(|c| c.is_ascii_lowercase()) {
                    name.push(ch);
                }
                Some(Expr::Var(name))
            }
            _ => None,
        }
    }
}

fn parse(src: &str) -> Option<Expr> {
    let mut p = Parser { chars: src.chars().peekable() };
    let e = p.expr()?;
    if p.peek().is_some() { None } else { Some(e) }
}

fn simplify(e: Expr) -> Expr {
    use Expr::*;
    let Bin(op, l, r) = e else { return e };
    let (l, r) = (simplify(*l), simplify(*r));
    match (op, l, r) {
        ('+', Num(a), Num(b)) => Num(a + b),
        ('-', Num(a), Num(b)) => Num(a - b),
        ('*', Num(a), Num(b)) => Num(a * b),
        ('+', Num(0), x) | ('+', x, Num(0)) | ('-', x, Num(0)) => x,
        ('*', Num(0), _) | ('*', _, Num(0)) => Num(0),
        ('*', Num(1), x) | ('*', x, Num(1)) => x,
        ('-', x, y) if x == y => Num(0),
        (op, l, r) => Bin(op, Box::new(l), Box::new(r)),
    }
}

fn show(e: &Expr) -> String {
    match e {
        Expr::Num(n) if *n < 0 => format!("({n})"),
        Expr::Num(n) => n.to_string(),
        Expr::Var(v) => v.clone(),
        Expr::Bin(op, l, r) => format!("({} {} {})", show(l), op, show(r)),
    }
}

fn eval(e: &Expr, vars: &HashMap<String, i64>) -> Result<i64, String> {
    Ok(match e {
        Expr::Num(n) => *n,
        Expr::Var(v) => *vars.get(v).ok_or_else(|| format!("unbound {v}"))?,
        Expr::Bin(op, l, r) => {
            let (a, b) = (eval(l, vars)?, eval(r, vars)?);
            match op {
                '+' => a + b,
                '-' => a - b,
                _ => a * b,
            }
        }
    })
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut vars: HashMap<String, i64> = HashMap::new();
    for line in input.lines() {
        let Some((cmd, rest)) = line.split_once(' ') else { continue };
        let (target, src) = match cmd {
            "let" => match rest.split_once('=') {
                Some((name, src)) => (Some(name.trim()), src),
                None => (None, ""),
            },
            _ => (None, rest),
        };
        let Some(e) = parse(src) else {
            println!("parse error");
            continue;
        };
        match cmd {
            "simp" => println!("{}", show(&simplify(e))),
            _ => match eval(&e, &vars) {
                Ok(v) => match target {
                    Some(name) => {
                        println!("{name} = {v}");
                        vars.insert(name.to_string(), v);
                    }
                    None => println!("{v}"),
                },
                Err(msg) => println!("{msg}"),
            },
        }
    }
}
```

```hint
`enum Expr { Num(i64), Var(String), Bin(char, Box<Expr>, Box<Expr>) }` with `#[derive(PartialEq)]` gives you
structural equality for rule 4 for free.
```

```hint
A recursive-descent parser over `s.chars().peekable()` mirrors the grammar: one method per rule.
`next_if(|c| c.is_ascii_digit())` consumes a character only if it matches.
```

```hint
Simplify by value: `fn simplify(e: Expr) -> Expr`. After `let Bin(op, l, r) = e`, simplify `*l` and `*r`
(moving out of the boxes), then `match (op, l, r)` with patterns like `('+', Num(0), x) | ('+', x, Num(0)) => x`
and a guard `('-', x, y) if x == y => Num(0)`.
```

```stdin
simp x*1+0
simp 2*3+x
simp (a+b)-(a+b)
simp 0*(y+2)+z*(4-3)
eval 2+3*4
eval (2+3)*4
eval x+1
let x = 5
let y = x*x-30
eval x*y
simp 3-5+x
simp (1+2
simp 1+2)
```

```expected
x
(6 + x)
0
z
14
20
unbound x
x = 5
y = -5
-25
((-2) + x)
parse error
parse error
```

```stdin
eval 10-3-2
simp x-0-x
simp a*b-a*b+c
simp x-y
simp 2*x*0
simp   ( x )  * 1
simp a-(b-0)
simp 1*(0+rate)*(2-1)
let rate = 7
eval rate*rate-rate
eval a+zed
let a = 1
eval a+zed
let rate = rate+1
eval rate
simp 4*(5-7)
simp x+*2
```

```expected hidden
5
0
c
(x - y)
0
x
(a - b)
rate
rate = 7
42
unbound a
a = 1
unbound zed
rate = 8
8
(-8)
parse error
```

```stdin
simp ((((x))))
simp x*0-x*0
simp (x+1)-(1+x)
simp 2-3*4
eval 2-3*4
let n = 2*(3+4)*5
simp n*1-0
eval n-n*n
simp 0
```

```expected hidden
x
0
((x + 1) - (1 + x))
(-10)
-10
n = 70
n
-4830
0
```

```checks
must Box\s*<\s*Expr\s*> :: Box the children of the tree.
must enum\s+Expr :: Model the tree as an enum.
```
:::

:::exercise Mark-and-sweep heap {hard}
Implement a tiny garbage-collected heap as an arena with **generational handles**. Objects live in slots of a
`Vec`; a handle is `(slot, generation)`, and a slot's generation is incremented every time its object is
freed, so old handles to a reused slot are detected as stale instead of silently pointing at the new object.

**Input:** commands, one per line:

- `new NAME`: allocate an object (not a root, no references) in the **lowest-numbered free slot**, or a new
  slot at the end; print `new NAME at SLOT gen GEN`. If a live object already has that name, print
  `exists NAME`;
- `link A B` / `unlink A B`: add or remove a reference from `A` to `B` (adding twice has no extra effect);
- `root A` / `unroot A`: mark or unmark `A` as a root;
- `gc`: mark every object reachable from the roots, free the rest, then print `freed: NAMES` (alphabetical)
  or `freed: none`, and `live: N`;
- `keep H NAME`: remember `NAME`'s current handle under the label `H`;
- `check H`: `H -> NAME` if the handle still refers to a live object, else `H stale`; `unknown handle H` if
  no such label.

Any command naming an object that isn't live prints `unknown NAME` (the first unknown name) and does nothing.
Freed objects' names become available again.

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
use std::collections::{BTreeSet, HashMap};
use std::io::{self, Read};

#[derive(Clone, Copy)]
struct Handle {
    slot: usize,
    generation: u32,
}

struct Obj {
    name: String,
    refs: Vec<usize>,
    root: bool,
}

struct Slot {
    generation: u32,
    obj: Option<Obj>,
}

#[derive(Default)]
struct Heap {
    slots: Vec<Slot>,
    free: BTreeSet<usize>,
    names: HashMap<String, Handle>,
}

impl Heap {
    fn alloc(&mut self, name: &str) -> Handle {
        let obj = Obj { name: name.to_string(), refs: Vec::new(), root: false };
        let slot = match self.free.pop_first() {
            Some(s) => {
                self.slots[s].obj = Some(obj);
                s
            }
            None => {
                self.slots.push(Slot { generation: 0, obj: Some(obj) });
                self.slots.len() - 1
            }
        };
        let h = Handle { slot, generation: self.slots[slot].generation };
        self.names.insert(name.to_string(), h);
        h
    }

    fn get(&self, h: Handle) -> Option<&Obj> {
        let s = self.slots.get(h.slot)?;
        if s.generation == h.generation { s.obj.as_ref() } else { None }
    }

    fn obj_mut(&mut self, name: &str) -> Result<&mut Obj, String> {
        let h = *self.names.get(name).ok_or_else(|| format!("unknown {name}"))?;
        Ok(self.slots[h.slot].obj.as_mut().unwrap())
    }

    fn slot_of(&self, name: &str) -> Result<usize, String> {
        self.names.get(name).map(|h| h.slot).ok_or_else(|| format!("unknown {name}"))
    }

    fn collect(&mut self) -> Vec<String> {
        let mut marked = vec![false; self.slots.len()];
        let mut stack: Vec<usize> = (0..self.slots.len())
            .filter(|&i| self.slots[i].obj.as_ref().is_some_and(|o| o.root))
            .collect();
        while let Some(i) = stack.pop() {
            if marked[i] {
                continue;
            }
            marked[i] = true;
            stack.extend(self.slots[i].obj.as_ref().unwrap().refs.iter().copied());
        }
        let mut freed = Vec::new();
        for (i, slot) in self.slots.iter_mut().enumerate() {
            if !marked[i] {
                if let Some(obj) = slot.obj.take() {
                    slot.generation += 1;
                    self.names.remove(&obj.name);
                    self.free.insert(i);
                    freed.push(obj.name);
                }
            }
        }
        freed.sort();
        freed
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut heap = Heap::default();
    let mut kept: HashMap<String, Handle> = HashMap::new();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        let result: Result<(), String> = (|| {
            match p.as_slice() {
                ["new", name] => {
                    if heap.names.contains_key(*name) {
                        return Err(format!("exists {name}"));
                    }
                    let h = heap.alloc(name);
                    println!("new {name} at {} gen {}", h.slot, h.generation);
                }
                [cmd @ ("link" | "unlink"), a, b] => {
                    let target = heap.slot_of(b)?;
                    let refs = &mut heap.obj_mut(a)?.refs;
                    if *cmd == "link" {
                        if !refs.contains(&target) {
                            refs.push(target);
                        }
                    } else {
                        refs.retain(|&r| r != target);
                    }
                }
                [cmd @ ("root" | "unroot"), a] => heap.obj_mut(a)?.root = *cmd == "root",
                ["gc"] => {
                    let freed = heap.collect();
                    let list = if freed.is_empty() { "none".to_string() } else { freed.join(" ") };
                    println!("freed: {list}");
                    println!("live: {}", heap.names.len());
                }
                ["keep", h, name] => {
                    let handle = *heap.names.get(*name).ok_or_else(|| format!("unknown {name}"))?;
                    kept.insert(h.to_string(), handle);
                }
                ["check", h] => {
                    let handle = *kept.get(*h).ok_or_else(|| format!("unknown handle {h}"))?;
                    match heap.get(handle) {
                        Some(obj) => println!("{h} -> {}", obj.name),
                        None => println!("{h} stale"),
                    }
                }
                _ => {}
            }
            Ok(())
        })();
        if let Err(e) = result {
            println!("{e}");
        }
    }
}
```

```hint
`struct Slot { generation: u32, obj: Option<Obj> }`, `struct Obj { name: String, refs: Vec<usize>, root: bool }`,
plus a `HashMap<String, Handle>` for the live names and a `BTreeSet<usize>` of free slots (`pop_first()` gives
the lowest).
```

```hint
Marking is a depth-first search over slot indices starting from the roots; cycles are no problem because you
mark before following references. Sweeping is one pass over the slots: `slot.obj.take()` the unmarked ones and
bump their generation.
```

```hint
A handle is valid when `slots[h.slot].generation == h.generation` and the slot is occupied. That one comparison
is the entire use-after-free protection.
```

```stdin
new app
new cfg
new cache
new tmp
root app
link app cfg
link cfg cache
link cache cfg
keep h1 tmp
keep h2 cache
gc
check h1
check h2
unlink app cfg
gc
new log
new extra
check h2
keep h3 log
check h3
link log ghost
```

```expected
new app at 0 gen 0
new cfg at 1 gen 0
new cache at 2 gen 0
new tmp at 3 gen 0
freed: tmp
live: 3
h1 stale
h2 -> cache
freed: cache cfg
live: 1
new log at 1 gen 1
new extra at 2 gen 1
h2 stale
h3 -> log
unknown ghost
```

```stdin
gc
check nope
new a
new a
root a
new b
link a b
link b a
link b b
keep hb b
gc
unroot a
root b
gc
check hb
unroot b
unlink a b
gc
new a
new b
new c
check hb
root zz
```

```expected hidden
freed: none
live: 0
unknown handle nope
new a at 0 gen 0
exists a
new b at 1 gen 0
freed: none
live: 2
freed: none
live: 2
hb -> b
freed: a b
live: 0
new a at 0 gen 1
new b at 1 gen 1
new c at 2 gen 0
hb stale
unknown zz
```

```stdin
new x
new y
new z
root z
link z y
link y x
keep k x
gc
unlink z y
new w
gc
new p
new q
keep k2 q
gc
check k
check k2
```

```expected hidden
new x at 0 gen 0
new y at 1 gen 0
new z at 2 gen 0
freed: none
live: 3
new w at 3 gen 0
freed: w x y
live: 1
new p at 0 gen 1
new q at 1 gen 1
freed: p q
live: 1
k stale
k2 stale
```

```checks
mustnot \bRc\b|RefCell :: Use an arena with indices, not Rc or RefCell.
must generation|gen\b :: Give handles a generation.
```
:::

:::exercise Template renderer with Cow {hard}
Render text templates, returning `Cow<'a, str>` so templates without placeholders are returned **borrowed**,
with no allocation:

```rust
fn render<'a>(tpl: &'a str, vars: &HashMap<String, String>) -> Result<Cow<'a, str>, String>
```

**Template syntax:** `{NAME}` inserts a variable; `{NAME|DEFAULT}` inserts `DEFAULT` if `NAME` is unset;
`{{` and `}}` are literal braces. `NAME` is everything between `{` and the next `}` (or `|`). Errors, reported
for the first problem found from left to right: a `}` that isn't part of `}}` or a placeholder is
`stray }`; a `{` with no closing `}` is `unclosed {`; an unset variable without a default is `unbound NAME`.

**Input:** commands, one per line:
- `set NAME VALUE`: `VALUE` is the rest of the line after the name and one space (may contain spaces);
- `unset NAME`;
- `render TEMPLATE`: `TEMPLATE` is the rest of the line after `render ` (or empty).

**Output:** per `render`, `borrowed: TEXT` if the result is `Cow::Borrowed`, `owned: TEXT` if it is
`Cow::Owned`, or `error: MESSAGE`. A template is borrowed exactly when it contains no `{` and no `}`.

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
use std::borrow::Cow;
use std::collections::HashMap;
use std::io::{self, Read};

fn render<'a>(tpl: &'a str, vars: &HashMap<String, String>) -> Result<Cow<'a, str>, String> {
    if !tpl.contains(['{', '}']) {
        return Ok(Cow::Borrowed(tpl));
    }
    let mut out = String::with_capacity(tpl.len());
    let mut rest = tpl;
    while let Some(i) = rest.find(['{', '}']) {
        out.push_str(&rest[..i]);
        let brace = rest.as_bytes()[i];
        let after = &rest[i + 1..];
        if after.as_bytes().first() == Some(&brace) {
            out.push(brace as char); // "{{" or "}}"
            rest = &after[1..];
            continue;
        }
        if brace == b'}' {
            return Err("stray }".to_string());
        }
        let end = after.find('}').ok_or("unclosed {")?;
        let inside = &after[..end];
        let (name, default) = match inside.split_once('|') {
            Some((n, d)) => (n, Some(d)),
            None => (inside, None),
        };
        match vars.get(name).map(String::as_str).or(default) {
            Some(v) => out.push_str(v),
            None => return Err(format!("unbound {name}")),
        }
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    Ok(Cow::Owned(out))
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut vars: HashMap<String, String> = HashMap::new();
    for line in input.lines() {
        let (cmd, rest) = line.split_once(' ').unwrap_or((line, ""));
        match cmd {
            "set" => {
                let (name, value) = rest.split_once(' ').unwrap_or((rest, ""));
                vars.insert(name.to_string(), value.to_string());
            }
            "unset" => {
                vars.remove(rest);
            }
            "render" => match render(rest, &vars) {
                Ok(Cow::Borrowed(s)) => println!("borrowed: {s}"),
                Ok(Cow::Owned(s)) => println!("owned: {s}"),
                Err(e) => println!("error: {e}"),
            },
            _ => {}
        }
    }
}
```

```hint
Check `tpl.contains(['{', '}'])` first and return `Ok(Cow::Borrowed(tpl))` if there's nothing to do. Only
then create a `String`.
```

```hint
Scan with `rest.find(['{', '}'])`: copy everything before it, then look at the next byte to tell `{{`/`}}`
apart from a placeholder or a stray `}`. Slicing at those byte offsets is safe because `{` and `}` are ASCII.
```

```hint
`vars.get(name).map(String::as_str).or(default)` picks the variable or the default in one expression.
```

```stdin
set name Ada
set lang Rust
render Hello, world!
render Hello, {name}!
render {name} writes {lang|C++} and {editor|vim}.
render {{literal}} and {name}
render {missing}
render oops }
render open {name
unset lang
render {lang|C++}
```

```expected
borrowed: Hello, world!
owned: Hello, Ada!
owned: Ada writes Rust and vim.
owned: {literal} and Ada
error: unbound missing
error: stray }
error: unclosed {
owned: C++
```

```stdin
render
render {{}}
render }}{{
set greeting good morning, team
render {greeting}
render {greeting|x}{greeting}
render {|empty name default}
render {x|}<-
set é ü
render {é}{é}
render {{{é}}}
render a}b
render {a{b}
```

```expected hidden
borrowed: 
owned: {}
owned: }{
owned: good morning, team
owned: good morning, teamgood morning, team
owned: empty name default
owned: <-
owned: üü
owned: {ü}
error: stray }
error: unbound a{b
```

```stdin
set user root
render {user}@{host|localhost}:~$
set host box
render {user}@{host|localhost}:~$
unset user
render {user}@{host}
render {{user}}
render no braces at all
render {}
```

```expected hidden
owned: root@localhost:~$
owned: root@box:~$
error: unbound user
owned: {user}
borrowed: no braces at all
error: unbound 
```

```checks
must Cow\s*<\s*'a\s*,\s*str\s*> :: Return Cow<'a, str> from render.
must Cow::Borrowed :: Borrow when nothing needs replacing.
```
:::
