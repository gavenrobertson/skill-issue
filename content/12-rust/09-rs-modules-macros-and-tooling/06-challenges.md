---
title: "Modules, Macros and Tooling: Challenges"
summary: Hard tooling problems - a privacy checker for Rust paths, a semver lockfile resolver, a doc-test extractor in the style of rustdoc, and a bitflags-style macro used for two different types.
---

These problems re-implement small pieces of the Rust toolchain: the compiler's privacy check, Cargo's
resolver, rustdoc's doc-test collection, and a widely used macro crate. Each spec is precise; read it twice
and test the edge cases.

## Warm-up: predict the output

:::quiz
What does this print?

```rust
macro_rules! kind {
    ($x:expr) => { "expr" };
    ($x:ident) => { "ident" };
}

fn main() {
    let a = 5;
    println!("{} {} {}", kind!(a), kind!(1), a);
}
```

- [ ] `ident expr 5`
- [x] `expr expr 5`
- [ ] It does not compile: the rules are ambiguous
- [ ] `ident ident 5`

Rules are tried in order and the first match wins. An identifier is also a valid expression, so the first
rule matches `a`, and the `ident` rule is never used. Put more specific rules first.
:::

:::quiz
What does this print?

```rust
mod a {
    pub struct P { pub x: i32, y: i32 }
    impl P {
        pub fn new() -> P { P { x: 1, y: 2 } }
        pub fn y(&self) -> i32 { self.y }
    }
    pub mod b {
        pub fn peek(p: &super::P) -> i32 { p.y * 10 }
    }
}

fn main() {
    let p = a::P::new();
    println!("{} {} {}", p.x, p.y(), a::b::peek(&p));
}
```

- [x] `1 2 20`
- [ ] It does not compile: `y` is private and `peek` is in another module
- [ ] It does not compile: a field and a method can't both be called `y`
- [ ] `1 2 0`

Private items are visible in their module **and its descendants**, and `b` is a child of `a`. A field and a
method may share a name: `p.y` is the field, `p.y()` the method.
:::

## Problems

:::exercise Privacy checker {hard}
Implement the core of the compiler's privacy check for paths.

**Input:** declaration lines, then query lines.

- `mod PATH VIS` declares a module, `item PATH VIS` declares a function or type. `PATH` is absolute
  (`crate::net::http`); its parent is declared earlier (the root `crate` is implicit). `VIS` is `priv`,
  `pub`, `pub(crate)`, `pub(super)` or `pub(in PATH)` (`PATH` is an ancestor of the declaring module).
- `use FROM PATH`: code in module `FROM` (a declared module or `crate`), or the word `extern` for another
  crate, names `PATH`.

**Visibility:** a declaration at `M::name` with visibility `V` is visible in a **scope** module and all of
its descendants: `priv` -> `M`; `pub(super)` -> the parent of `M`; `pub(in X)` -> `X`; `pub(crate)` and
`pub` -> `crate`. From `extern`, only `pub` declarations are visible.

**Query result:** check each prefix of `PATH` in order (`crate::a`, `crate::a::b`, ...):

- the first undeclared prefix: `error: unresolved P`;
- the first prefix not visible from `FROM`: `denied: P is only visible in SCOPE` (from `extern`,
  for a `pub(crate)` or narrower declaration, the message is `denied: P is not public`);
- otherwise `ok`.

```rust starter
use std::io::BufRead;

fn main() {
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        if line.starts_with("use ") {
            println!("ok");
        }
    }
}
```

```rust solution
use std::collections::BTreeMap;
use std::io::BufRead;

fn parent(p: &str) -> &str {
    p.rsplit_once("::").map(|(a, _)| a).unwrap_or("crate")
}

fn is_within(module: &str, scope: &str) -> bool {
    module == scope || module.starts_with(&format!("{scope}::"))
}

fn main() {
    // path -> (scope module, is_pub)
    let mut decls: BTreeMap<String, (String, bool)> = BTreeMap::new();
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let p: Vec<&str> = line.split_whitespace().collect();
        if p.is_empty() {
            continue;
        }
        if p[0] == "mod" || p[0] == "item" {
            let path = p[1];
            let vis = p[2..].join(" ");
            let m = parent(path);
            let scope = match vis.as_str() {
                "priv" => m.to_string(),
                "pub" | "pub(crate)" => "crate".to_string(),
                "pub(super)" => parent(m).to_string(),
                v => v.trim_start_matches("pub(in").trim_end_matches(')').trim().to_string(),
            };
            decls.insert(path.to_string(), (scope, vis == "pub"));
            continue;
        }
        let (from, path) = (p[1], p[2]);
        let segs: Vec<&str> = path.split("::").collect();
        let mut result = "ok".to_string();
        for i in 2..=segs.len() {
            let prefix = segs[..i].join("::");
            let Some((scope, is_pub)) = decls.get(&prefix) else {
                result = format!("error: unresolved {prefix}");
                break;
            };
            if from == "extern" {
                if !is_pub {
                    result = format!("denied: {prefix} is not public");
                    break;
                }
            } else if !is_within(from, scope) {
                result = format!("denied: {prefix} is only visible in {scope}");
                break;
            }
        }
        println!("{result}");
    }
}
```

```hint
Reduce every visibility to a single scope module when you read the declaration. "Visible from F" is then
"F is the scope or a descendant of it": equal, or starts with `scope::`.
```

```hint
Be careful with prefixes: `crate::netx` is **not** inside `crate::net`. Compare against `scope` followed by
`::`.
```

```stdin
mod crate::net pub
mod crate::net::http priv
item crate::net::http::get pub
item crate::net::connect pub(super)
mod crate::storage pub(crate)
item crate::storage::open pub
use crate crate::net::connect
use crate::storage crate::net::http::get
use crate::net crate::net::http::get
use crate::net::http crate::net::http::get
use extern crate::net::connect
use extern crate::storage::open
use crate crate::net::ftp::get
```

```expected
ok
denied: crate::net::http is only visible in crate::net
ok
ok
denied: crate::net::connect is not public
denied: crate::storage is not public
error: unresolved crate::net::ftp
```

```stdin
mod crate::a pub
mod crate::a::b pub
mod crate::a::b::c pub(in crate::a)
item crate::a::b::c::f pub(super)
mod crate::ab pub
use crate::a crate::a::b::c::f
use crate::a::b::c crate::a::b::c::f
use crate::ab crate::a::b::c::f
use crate crate::a::b
use extern crate::a::b::c::f
```

```expected
denied: crate::a::b::c::f is only visible in crate::a::b
ok
denied: crate::a::b::c is only visible in crate::a
ok
denied: crate::a::b::c is not public
```

```stdin
mod crate::x priv
mod crate::x::y pub(super)
item crate::x::y::z priv
mod crate::xy pub
use crate::xy crate::x::y
use crate crate::x::y
use crate::x crate::x::y::z
use crate::x::y crate::x::y::z
use crate crate::missing
use crate::x::y crate::xy
```

```expected hidden
ok
ok
denied: crate::x::y::z is only visible in crate::x::y
ok
error: unresolved crate::missing
ok
```

```checks
mustnot HashMap :: Use a BTreeMap (or a Vec) for the declarations.
```
:::

:::exercise Lockfile resolver {hard}
Resolve dependencies into a lockfile the way Cargo does in the simple case: semver-compatible requirements
share one version; incompatible ones get separate copies.

**Input:**

- `pkg NAME VERSION [DEP REQ]...`: a version available in the registry, with its dependencies. Each `REQ`
  is a caret requirement written as a full version (`1.2.0` means `^1.2.0`).
- `root [DEP REQ]...`: the dependencies of the project being built (exactly one such line).

**Compatibility class** of a requirement `X.Y.Z`: `NAME@X` if `X > 0`, `NAME@0.Y` if `X == 0, Y > 0`,
else `NAME@0.0.Z`. Two requirements in the same class are satisfied by one shared version.

**Algorithm:** process requirements first-in first-out, starting with the root's in order. For a
requirement `(NAME, REQ)` required by `WHO` (`root` or `NAME VERSION`):

1. if its class already has a selected version `S`: if `S >= REQ` it is reused, otherwise print
   `error: NAME REQ (required by WHO) conflicts with NAME S` and continue;
2. otherwise select the **highest** registry version of `NAME` in that class with version `>= REQ`; if none
   exists print `error: no version of NAME matches ^REQ (required by WHO)` and continue; else record the
   selection and append that version's dependencies to the queue (required by `NAME VERSION`).

**Output:** the error lines (in processing order), then the selected packages as `NAME VERSION` sorted by
name and then by version (numerically), then `packages: N`.

```rust starter
use std::io::BufRead;

fn main() {
    for line in std::io::stdin().lock().lines() {
        let _ = line.unwrap();
    }
    println!("packages: 0");
}
```

```rust solution
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::io::BufRead;

type V = (u64, u64, u64);

fn parse_v(s: &str) -> V {
    let p: Vec<u64> = s.split('.').map(|x| x.parse().unwrap()).collect();
    (p[0], p[1], p[2])
}

fn show(v: V) -> String {
    format!("{}.{}.{}", v.0, v.1, v.2)
}

fn class(v: V) -> (u64, u64, u64) {
    if v.0 > 0 {
        (v.0, u64::MAX, u64::MAX)
    } else if v.1 > 0 {
        (0, v.1, u64::MAX)
    } else {
        (0, 0, v.2)
    }
}

fn same_class(req: V, v: V) -> bool {
    let c = class(req);
    v.0 == c.0 && (c.1 == u64::MAX || v.1 == c.1) && (c.2 == u64::MAX || v.2 == c.2)
}

fn main() {
    let mut registry: BTreeMap<String, BTreeMap<V, Vec<(String, V)>>> = BTreeMap::new();
    let mut root: Vec<(String, V)> = Vec::new();
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.first() {
            Some(&"pkg") => {
                let deps = p[3..].chunks(2).map(|c| (c[0].to_string(), parse_v(c[1]))).collect();
                registry.entry(p[1].to_string()).or_default().insert(parse_v(p[2]), deps);
            }
            Some(&"root") => root = p[1..].chunks(2).map(|c| (c[0].to_string(), parse_v(c[1]))).collect(),
            _ => {}
        }
    }
    let mut selected: BTreeMap<(String, (u64, u64, u64)), V> = BTreeMap::new();
    let mut queue: VecDeque<(String, V, String)> =
        root.into_iter().map(|(n, r)| (n, r, "root".to_string())).collect();
    while let Some((name, req, who)) = queue.pop_front() {
        let key = (name.clone(), class(req));
        if let Some(&s) = selected.get(&key) {
            if s < req {
                println!("error: {name} {} (required by {who}) conflicts with {name} {}", show(req), show(s));
            }
            continue;
        }
        let best = registry
            .get(&name)
            .and_then(|vs| vs.keys().rev().find(|&&v| same_class(req, v) && v >= req).copied());
        let Some(v) = best else {
            println!("error: no version of {name} matches ^{} (required by {who})", show(req));
            continue;
        };
        selected.insert(key, v);
        for (d, r) in &registry[&name][&v] {
            queue.push_back((d.clone(), *r, format!("{name} {}", show(v))));
        }
    }
    let lock: BTreeSet<(String, V)> = selected.into_iter().map(|((n, _), v)| (n, v)).collect();
    for (n, v) in &lock {
        println!("{n} {}", show(*v));
    }
    println!("packages: {}", lock.len());
}
```

```hint
Store versions as `(major, minor, patch)` tuples: tuple comparison is semver order for full versions, and
`BTreeMap` keys come out sorted.
```

```hint
Key the selections by `(name, class)`. A class can be represented as a tuple with "don't care" parts, or as
a string like `log@0.4`.
```

```stdin
pkg app_log 0.4.17
pkg app_log 0.4.21
pkg app_log 0.5.0
pkg serde 1.0.150
pkg serde 1.0.200 serde_derive 1.0.0
pkg serde_derive 1.0.190
pkg serde_derive 1.0.200
pkg rand 0.7.3
pkg rand 0.8.5 app_log 0.4.20
root serde 1.0.100 rand 0.8.0 app_log 0.4.0 rand 0.7.0
```

```expected
app_log 0.4.21
rand 0.7.3
rand 0.8.5
serde 1.0.200
serde_derive 1.0.200
packages: 5
```

```stdin
pkg a 1.0.0 b 2.0.0
pkg b 2.1.0
pkg b 1.9.0
pkg c 0.0.3
pkg c 0.0.4
root a 1.0.0 b 1.0.0 c 0.0.3 d 1.0.0 b 1.9.5
```

```expected
error: no version of d matches ^1.0.0 (required by root)
error: b 1.9.5 (required by root) conflicts with b 1.9.0
a 1.0.0
b 1.9.0
b 2.1.0
c 0.0.3
packages: 4
```

```stdin
pkg x 1.2.0 y 0.3.1
pkg x 1.10.0 y 0.3.0
pkg y 0.3.0
pkg y 0.3.2 x 1.0.0
pkg z 3.0.0 x 2.0.0
root x 1.0.0 z 3.0.0
```

```expected hidden
error: no version of x matches ^2.0.0 (required by z 3.0.0)
x 1.10.0
y 0.3.2
z 3.0.0
packages: 3
```

```stdin
root
```

```expected hidden
packages: 0
```

```checks
must VecDeque :: Process the requirements first-in first-out with a VecDeque.
mustnot HashMap|HashSet :: Use ordered collections.
```
:::

:::exercise Doc-test extractor {hard}
`rustdoc --test` finds code blocks in `///` documentation and turns each into a program. Implement the
collection step.

**Input:** a Rust source file.

**Item paths:** a line whose trimmed text starts with `mod NAME {` or `pub mod NAME {` opens a module, which
ends when the brace depth returns to the depth before it (count `{` and `}` on every non-doc line; there are
no braces in strings). A **doc block** is a run of consecutive lines whose trimmed text starts with `///`
(the text after `///` and one optional space). It documents the first following line whose trimmed text
contains one of the keywords `fn`, `struct`, `enum`, `trait`, `const` followed by a space; the item name is
the identifier after that keyword (up to the first character that is not alphanumeric or `_`). The path is
the module names and the item name joined by `::`.

**Code blocks:** inside a doc block, a line starting with three backticks opens a block, and the next such
line closes it. The text after the opening backticks is a comma-separated attribute list. A block is **not**
a test if it has an attribute other than `rust`, `ignore`, `no_run`, `should_panic`, `compile_fail`
(for example `text`). For each test print

```text
test src/lib.rs - PATH (line N)SUFFIX ... STATUS
```

`N` is the line number (from 1) of the opening backticks; `SUFFIX` is ` - compile` for `no_run`,
` - compile fail` for `compile_fail`, ` - should panic` for `should_panic`, else empty; `STATUS` is
`ignored` for `ignore`, else `ok`. Then print the generated program, each line prefixed with `    | `:
the block's lines with a leading `# ` removed (a line that is exactly `#` becomes empty); if no line
contains `fn main`, wrap them as `fn main() {`, the lines, `}`. Finally print `N doc tests`.

```rust starter
use std::io::BufRead;

fn main() {
    let lines: Vec<String> = std::io::stdin().lock().lines().map(|l| l.unwrap()).collect();
    let _ = lines;
    println!("0 doc tests");
}
```

```rust solution
use std::io::BufRead;

const KNOWN: [&str; 5] = ["rust", "ignore", "no_run", "should_panic", "compile_fail"];

struct Block {
    line: usize,
    attrs: Vec<String>,
    body: Vec<String>,
}

fn item_name(line: &str) -> Option<String> {
    let words: Vec<&str> = line.split_whitespace().collect();
    for w in words.windows(2) {
        if ["fn", "struct", "enum", "trait", "const"].contains(&w[0]) {
            let name: String = w[1].chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
            return Some(name);
        }
    }
    None
}

fn module_name(t: &str) -> Option<String> {
    let rest = t.strip_prefix("pub mod ").or_else(|| t.strip_prefix("mod "))?;
    let name = rest.strip_suffix('{')?.trim();
    Some(name.to_string())
}

fn main() {
    let lines: Vec<String> = std::io::stdin().lock().lines().map(|l| l.unwrap()).collect();
    let mut mods: Vec<(String, i64)> = Vec::new();
    let mut depth: i64 = 0;
    let mut pending: Vec<Block> = Vec::new();
    let mut open: Option<Block> = None;
    let mut count = 0;
    for (i, line) in lines.iter().enumerate() {
        let t = line.trim();
        if let Some(doc) = t.strip_prefix("///") {
            let doc = doc.strip_prefix(' ').unwrap_or(doc);
            if let Some(info) = doc.strip_prefix("```") {
                match open.take() {
                    Some(b) => pending.push(b),
                    None => {
                        let attrs = info.split(',').map(|a| a.trim().to_string()).filter(|a| !a.is_empty()).collect();
                        open = Some(Block { line: i + 1, attrs, body: Vec::new() });
                    }
                }
            } else if let Some(b) = open.as_mut() {
                b.body.push(doc.to_string());
            }
            continue;
        }
        if !pending.is_empty()
            && let Some(name) = item_name(t)
        {
            let mut path: Vec<String> = mods.iter().map(|m| m.0.clone()).collect();
            path.push(name);
            let path = path.join("::");
            for b in pending.drain(..) {
                if b.attrs.iter().any(|a| !KNOWN.contains(&a.as_str())) {
                    continue;
                }
                count += 1;
                let has = |a: &str| b.attrs.iter().any(|x| x == a);
                let suffix = if has("no_run") {
                    " - compile"
                } else if has("compile_fail") {
                    " - compile fail"
                } else if has("should_panic") {
                    " - should panic"
                } else {
                    ""
                };
                let status = if has("ignore") { "ignored" } else { "ok" };
                println!("test src/lib.rs - {path} (line {}){suffix} ... {status}", b.line);
                let code: Vec<String> = b
                    .body
                    .iter()
                    .map(|l| if l == "#" { String::new() } else { l.strip_prefix("# ").unwrap_or(l).to_string() })
                    .collect();
                let wrap = !code.iter().any(|l| l.contains("fn main"));
                if wrap {
                    println!("    | fn main() {{");
                }
                for l in &code {
                    println!("    | {l}");
                }
                if wrap {
                    println!("    | }}");
                }
            }
        }
        if let Some(name) = module_name(t) {
            mods.push((name, depth));
        }
        depth += line.matches('{').count() as i64 - line.matches('}').count() as i64;
        while mods.last().is_some_and(|m| depth <= m.1) {
            mods.pop();
        }
    }
    println!("{count} doc tests");
}
```

```hint
Collect the code blocks of the current doc block while you read it, and emit them when you reach the item
line that follows. Blocks that are not tests are still consumed.
```

```hint
For modules, remember the brace depth **before** the `mod name {` line. After updating the depth on each
line, pop every module whose depth has come back down to that value.
```

```stdin
/// Adds two numbers.
///
/// ```
/// assert_eq!(add(2, 3), 5);
/// ```
pub fn add(a: i32, b: i32) -> i32 {
    a + b
}

pub mod parse {
    /// ```no_run
    /// let n = parse::digit('7');
    /// ```
    ///
    /// ```text
    /// not code
    /// ```
    pub fn digit(c: char) -> u32 {
        c.to_digit(10).unwrap()
    }
}

/// ```should_panic
/// # fn main() {
/// divide(1, 0);
/// # }
/// ```
pub fn divide(a: i32, b: i32) -> i32 { a / b }
```

```expected
test src/lib.rs - add (line 3) ... ok
    | fn main() {
    | assert_eq!(add(2, 3), 5);
    | }
test src/lib.rs - parse::digit (line 11) - compile ... ok
    | fn main() {
    | let n = parse::digit('7');
    | }
test src/lib.rs - divide (line 23) - should panic ... ok
    | fn main() {
    | divide(1, 0);
    | }
3 doc tests
```

```stdin
/// ```compile_fail
/// let x: i32 = "no";
/// ```
pub const LIMIT: usize = 10;
```

```expected
test src/lib.rs - LIMIT (line 1) - compile fail ... ok
    | fn main() {
    | let x: i32 = "no";
    | }
1 doc tests
```

```stdin
mod outer {
    mod inner {
        /// ```ignore
        /// # use std::fmt;
        /// #
        /// frobnicate();
        /// ```
        pub(crate) struct Widget;
    }
    /// ```rust,ignore
    /// x
    /// ```
    /// ```c
    /// int main() {}
    /// ```
    enum Mode { A, B }
}
/// ```
/// y();
/// ```
fn top() {}
```

```expected hidden
test src/lib.rs - outer::inner::Widget (line 3) ... ignored
    | fn main() {
    | use std::fmt;
    |
    | frobnicate();
    | }
test src/lib.rs - outer::Mode (line 10) ... ignored
    | fn main() {
    | x
    | }
test src/lib.rs - top (line 18) ... ok
    | fn main() {
    | y();
    | }
3 doc tests
```

```checks
must strip_prefix|starts_with :: Recognize doc comments by their prefix.
```
:::

:::exercise A bitflags macro {hard}
The popular `bitflags` crate generates flag-set types from a compact declaration. Write a simplified
`bitflags!` macro that accepts

```rust
bitflags! {
    struct NAME: INT {
        const FLAG = VALUE;
        ...
    }
}
```

and generates a `#[derive(Clone, Copy, PartialEq, Eq)]` tuple struct `NAME(INT)` with: an associated
constant per flag, `empty()`, `all()` (the union of all flags), `bits()`, `contains(other)` (all bits of
`other` set), `insert(other)`, `remove(other)`, `toggle_all()` (complement **within** `all()`),
`from_name(&str) -> Option<NAME>`, the `|` operator (`std::ops::BitOr`), and `Display`, which prints the
names of the flags contained, in declaration order, joined by ` | `, or `(empty)`.

Use it for **two** types, exactly:

```rust
bitflags! { struct Perm: u8 { const READ = 0b001; const WRITE = 0b010; const EXEC = 0b100; } }
bitflags! { struct Style: u16 { const BOLD = 1; const ITALIC = 2; const UNDERLINE = 4; const STRIKE = 8; } }
```

**Input:** lines `perm OP` or `style OP`, each acting on that type's current value (both start empty):
`+NAME` inserts, `-NAME` removes, `!` toggles all, `=NAME|NAME|...` sets exactly those flags, `?NAME`
asks whether it is contained. An unknown flag name makes the line print `unknown flag NAME` and change
nothing.
**Output:** for `?`, `yes` or `no`; for the other operations, the new value as `Display` prints it, followed
by ` (BITS)` with the numeric bits.

```rust starter
use std::io::BufRead;

fn main() {
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        println!("{line}");
    }
}
```

```rust solution
use std::fmt;
use std::io::BufRead;

macro_rules! bitflags {
    (struct $name:ident: $int:ty { $(const $flag:ident = $value:expr;)+ }) => {
        #[derive(Clone, Copy, PartialEq, Eq)]
        struct $name($int);

        #[allow(dead_code)]
        impl $name {
            $(const $flag: $name = $name($value);)+
            const FLAGS: &[(&str, $name)] = &[$((stringify!($flag), $name::$flag)),+];

            fn empty() -> Self {
                $name(0)
            }
            fn all() -> Self {
                $name(0 $(| $value)+)
            }
            fn bits(self) -> $int {
                self.0
            }
            fn contains(self, other: Self) -> bool {
                self.0 & other.0 == other.0
            }
            fn insert(&mut self, other: Self) {
                self.0 |= other.0;
            }
            fn remove(&mut self, other: Self) {
                self.0 &= !other.0;
            }
            fn toggle_all(&mut self) {
                self.0 = !self.0 & Self::all().0;
            }
            fn from_name(s: &str) -> Option<Self> {
                Self::FLAGS.iter().find(|f| f.0 == s).map(|f| f.1)
            }
        }

        impl std::ops::BitOr for $name {
            type Output = $name;
            fn bitor(self, o: $name) -> $name {
                $name(self.0 | o.0)
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
                let names: Vec<&str> =
                    Self::FLAGS.iter().filter(|fl| self.contains(fl.1)).map(|fl| fl.0).collect();
                if names.is_empty() { write!(f, "(empty)") } else { write!(f, "{}", names.join(" | ")) }
            }
        }
    };
}

bitflags! { struct Perm: u8 { const READ = 0b001; const WRITE = 0b010; const EXEC = 0b100; } }
bitflags! { struct Style: u16 { const BOLD = 1; const ITALIC = 2; const UNDERLINE = 4; const STRIKE = 8; } }

macro_rules! apply {
    ($ty:ident, $cur:expr, $op:expr) => {{
        let cur: &mut $ty = $cur;
        let op: &str = $op;
        let lookup = |names: &str| -> Result<$ty, String> {
            let mut acc = $ty::empty();
            for n in names.split('|') {
                acc = acc | $ty::from_name(n).ok_or(format!("unknown flag {n}"))?;
            }
            Ok(acc)
        };
        let (kind, rest) = op.split_at(1);
        let res: Result<Option<bool>, String> = match kind {
            "+" => lookup(rest).map(|f| { cur.insert(f); None }),
            "-" => lookup(rest).map(|f| { cur.remove(f); None }),
            "=" => lookup(rest).map(|f| { *cur = f; None }),
            "?" => lookup(rest).map(|f| Some(cur.contains(f))),
            _ => { cur.toggle_all(); Ok(None) }
        };
        match res {
            Err(e) => println!("{e}"),
            Ok(Some(b)) => println!("{}", if b { "yes" } else { "no" }),
            Ok(None) => println!("{} ({})", cur, cur.bits()),
        }
    }};
}

fn main() {
    let mut perm = Perm::empty();
    let mut style = Style::empty();
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let Some((which, op)) = line.trim().split_once(' ') else { continue };
        if which == "perm" {
            apply!(Perm, &mut perm, op);
        } else {
            apply!(Style, &mut style, op);
        }
    }
}
```

```hint
The pattern is `(struct $name:ident: $int:ty { $(const $flag:ident = $value:expr;)+ })`. Inside the
expansion, `$(const $flag: $name = $name($value);)+` defines the constants.
```

```hint
`all()` can be built with a repetition in an expression: `$name(0 $(| $value)+)`. The complement must be
masked: `!self.0 & Self::all().0`, or `!` would turn on undeclared bits.
```

```hint
Methods a particular program never calls would trigger `dead_code` warnings; generated code commonly
carries `#[allow(dead_code)]`.
```

```stdin
perm +READ
perm +EXEC
perm ?READ
perm ?WRITE
perm !
style =BOLD|STRIKE
style -BOLD
perm -WRITE
```

```expected
READ (1)
READ | EXEC (5)
yes
no
WRITE (2)
BOLD | STRIKE (9)
STRIKE (8)
(empty) (0)
```

```stdin
style !
style ?ITALIC|UNDERLINE
perm +SUDO
perm ?READ|WRITE
style =ITALIC|BLINK
style !
```

```expected
BOLD | ITALIC | UNDERLINE | STRIKE (15)
yes
unknown flag SUDO
no
unknown flag BLINK
(empty) (0)
```

```stdin
perm =EXEC|READ|EXEC
perm !
perm !
style +UNDERLINE
style ?UNDERLINE|BOLD
style =STRIKE
```

```expected hidden
READ | EXEC (5)
WRITE (2)
READ | EXEC (5)
UNDERLINE (4)
no
STRIKE (8)
```

```checks
must macro_rules!\s*bitflags :: Define the bitflags! macro.
must bitflags!\s*\{\s*struct\s+Perm :: Use the macro for Perm.
must bitflags!\s*\{\s*struct\s+Style :: Use the macro for Style.
must impl\s+std::ops::BitOr|impl\s+BitOr :: Implement the | operator.
```
:::
