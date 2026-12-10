---
title: Lifetimes in Depth
summary: What lifetime annotations do and don't do, returning references and the C++ dangling-reference bugs they rule out, the three elision rules, structs that hold references versus string_view members, zero-copy parsing, what 'static really means, and a short look at variance.
---

Module 2 introduced the borrow checker and the idea that every reference has a **lifetime**: the region of
code in which it is valid. Most of the time the compiler infers lifetimes. This lesson is about the cases
where you write them, and about the C++ bugs that become compile errors when you do.

The single most important fact: **a lifetime annotation never changes how long anything lives.** It
describes a relationship ("the returned reference points into this argument") so the compiler can check
every caller against it. It's a contract in the signature, like a trait bound.

## Returning references

A function that returns a reference must return one derived from its inputs (or a `'static` one). Returning
a reference to a local is the classic C++ bug, and GCC warns about the simple form. Rust refuses:

:::compare A reference to a local
```cpp
#include <string>

const std::string& greeting(const std::string& name) {
    std::string s = "hello " + name;
    return s; // warning: reference to local variable 's' returned; using it is UB
}
```

```rust compile-error
fn greeting(name: &str) -> &str {
    let s = format!("hello {name}");
    &s // error[E0515]: cannot return reference to local variable `s`
}

fn main() {
    println!("{}", greeting("ann"));
}
```
:::

The fix in both languages is to return the owned value (`std::string` / `String`). Rust's error message
says so.

The subtler bug is when the returned reference *does* come from an argument, but the argument is a
temporary that dies before the reference is used. C++ can't see it:

:::compare The longest of two strings
```cpp
#include <iostream>
#include <string>

const std::string& longest(const std::string& a, const std::string& b) {
    return a.size() >= b.size() ? a : b;
}

int main() {
    std::string s = "short";
    const std::string& r = longest(s, std::string("a much longer temporary"));
    std::cout << r << '\n'; // undefined behavior: the temporary died at the semicolon
}
```

```rust compile-error
fn longest<'a>(a: &'a str, b: &'a str) -> &'a str {
    if a.len() >= b.len() { a } else { b }
}

fn main() {
    let s = String::from("short");
    let r;
    {
        let tmp = String::from("a much longer temporary");
        r = longest(&s, &tmp); // error[E0597]: `tmp` does not live long enough
    }
    println!("{r}");
}
```
:::

Read the signature `fn longest<'a>(a: &'a str, b: &'a str) -> &'a str` as: "for some region `'a` in which
both `a` and `b` are valid, the result is valid in `'a` too". At the call site the compiler picks `'a` as the
overlap of the two borrows, which ends when `tmp` dies, and then sees `r` used after that.

C++ has partial defenses: GCC 13's `-Wdangling-reference` catches some cases of this pattern, and
`[[clang::lifetimebound]]` lets you annotate a parameter much like `'a`. Both are heuristics that miss cases
and can be ignored; in Rust the check is part of type checking and can't be turned off.

When the result only depends on one argument, say so. The other argument then gets its own, unrelated
lifetime and callers are free to pass anything:

```rust run
fn first_word<'a>(text: &'a str, _separator_hint: &str) -> &'a str {
    text.split_whitespace().next().unwrap_or("")
}

fn main() {
    let text = String::from("borrowed words here");
    let w;
    {
        let hint = String::from(" "); // dies early: fine, the result doesn't borrow it
        w = first_word(&text, &hint);
    }
    println!("{w}");
}
```

```output
borrowed
```

## Lifetime elision

You rarely write lifetimes in function signatures because three **elision rules** fill them in:

1. Each reference parameter gets its own lifetime: `fn f(a: &str, b: &str)` means
   `fn f<'a, 'b>(a: &'a str, b: &'b str)`.
2. If there is exactly one input lifetime, it is assigned to every output reference:
   `fn trim(s: &str) -> &str` means `fn trim<'a>(s: &'a str) -> &'a str`.
3. In a method with `&self` or `&mut self`, the lifetime of `self` is assigned to every output reference:
   `fn name(&self, key: &str) -> &str` returns something borrowed from `self`, not from `key`.

If the rules don't determine an output lifetime, you must write it:

```rust compile-error
fn pick(a: &str, b: &str, first: bool) -> &str {
    // error[E0106]: missing lifetime specifier
    // help: this function's return type contains a borrowed value, but the signature does not say
    //       whether it is borrowed from `a` or `b`
    if first { a } else { b }
}

fn main() {
    println!("{}", pick("x", "y", true));
}
```

Rule 3 is the one that occasionally surprises: a method like `fn lookup(&self, key: &str) -> &str` that
actually returns `key` (say, as a fallback) won't compile, because elision promised the result borrows
from `self`. Write `fn lookup<'k>(&self, key: &'k str) -> &'k str`, or return an owned value.

## Structs that hold references

A struct holding a reference needs a lifetime parameter, and that parameter makes the compiler check that
the struct never outlives what it points to. The C++ equivalent, a `std::string_view` or reference member,
is legal and unchecked:

:::compare A view into someone else's string
```cpp
#include <iostream>
#include <string>
#include <string_view>

struct Header {
    std::string_view name;   // points into someone else's buffer
};

std::string read_line() { return "Content-Type"; }

int main() {
    Header h{read_line()};   // the std::string temporary dies at the end of this line
    std::cout << h.name << '\n'; // undefined behavior: h.name dangles
}
```

```rust compile-error
struct Header<'a> {
    name: &'a str, // a Header<'a> can't outlive the str it borrows
}

impl<'a> Header<'a> {
    fn new(name: &'a str) -> Self { Header { name } }
}

fn read_line() -> String {
    "Content-Type".to_string()
}

fn main() {
    let h = Header::new(&read_line());
    // error[E0716]: temporary value dropped while borrowed
    println!("{}", h.name);
}
```
:::

The Rust error even suggests the fix: bind the `String` to a variable (`let line = read_line();`) so it lives
as long as `h`. Structs with references are the basis of **zero-copy parsing**: a tokenizer can hand out
slices of the input instead of allocating a `String` per token, and the lifetimes guarantee no token
outlives the input buffer:

```rust run
enum Token<'a> {
    Word(&'a str),
    Num(i64),
    Sym(char),
}

struct Lexer<'a> {
    src: &'a str,
    pos: usize,
}

impl<'a> Lexer<'a> {
    fn new(src: &'a str) -> Self { Lexer { src, pos: 0 } }

    // The returned Token<'a> borrows from the source text, not from the Lexer.
    fn next_token(&mut self) -> Option<Token<'a>> {
        let rest = &self.src[self.pos..];
        let trimmed = rest.trim_start();
        self.pos += rest.len() - trimmed.len();
        let c = trimmed.chars().next()?;
        let len = if c.is_alphanumeric() {
            trimmed.find(|ch: char| !ch.is_alphanumeric()).unwrap_or(trimmed.len())
        } else {
            c.len_utf8()
        };
        let text = &trimmed[..len];
        self.pos += len;
        Some(if let Ok(n) = text.parse() {
            Token::Num(n)
        } else if c.is_alphanumeric() {
            Token::Word(text)
        } else {
            Token::Sym(c)
        })
    }
}

fn main() {
    let input = String::from("let x1 = 42+y;");
    let mut lx = Lexer::new(&input);
    let mut words = Vec::new();
    while let Some(t) = lx.next_token() {
        match t {
            Token::Word(w) => {
                print!("Word({w}) ");
                words.push(w); // keeps slices of `input`, valid after the lexer is gone
            }
            Token::Num(n) => print!("Num({n}) "),
            Token::Sym(c) => print!("Sym({c}) "),
        }
    }
    println!();
    drop(lx);
    println!("{words:?}");
}
```

```output
Word(let) Word(x1) Sym(=) Num(42) Sym(+) Word(y) Sym(;) 
["let", "x1", "y"]
```

Note the signature `fn next_token(&mut self) -> Option<Token<'a>>`. With elision rule 3 alone it would have
been `Token<'_>` borrowing from `&mut self`, and `words` couldn't outlive the lexer. Naming `'a` says the
tokens borrow the *source*, which is what lets us drop the lexer and keep the words.

> **Tip:** reach for owned fields (`String`, `Vec<T>`) by default. A struct with a lifetime parameter is a
> *view*; it's the right choice for parsers, iterators and short-lived helpers, and the wrong one for
> long-lived application state.

## 'static

`'static` is the lifetime of the whole program. Two different things use it:

- **`&'static T`**: a reference that is valid forever. String literals are `&'static str` (they live in the
  binary's read-only data), and so are references to `static` items and to memory deliberately leaked with
  `Box::leak`.
- **`T: 'static`** as a *bound*: "`T` contains no references that could expire". Every owned type
  (`String`, `Vec<i32>`, `Box<dyn Fn()>` without borrowed captures) satisfies it, even though a particular
  `String` value lives only briefly. `std::thread::spawn` requires `F: 'static`, because the new thread
  may outlive the caller's stack frame.

```rust run
fn describe(code: u16) -> &'static str {
    match code {
        200 => "ok",
        404 => "not found",
        _ => "unknown", // literals are &'static str, so any branch is fine
    }
}

fn keep<T: 'static + std::fmt::Debug>(t: T) -> String {
    format!("{t:?}")
}

fn main() {
    println!("{} {}", describe(404), describe(7));
    let owned = String::from("owned values are 'static");
    println!("{}", keep(owned)); // String: 'static, though this one lives briefly
    let local = 5;
    println!("{}", keep(local));
    // keep(&local); // error[E0597]: `local` does not live long enough (a &i32 is not 'static)
}
```

```output
not found unknown
"owned values are 'static"
5
```

## A little variance

You can use a `&'static str` where a `&'a str` is expected: a reference that's valid longer is fine where a
shorter one is needed. Formally, `&'a T` is **covariant** in `'a`. But `&mut T` is **invariant** in `T`: you
can't put a short-lived reference into a slot that promises a long-lived one, or the slot's owner would later
read a dangling reference:

```rust compile-error
fn assign<'a>(slot: &mut &'a str, value: &'a str) {
    *slot = value;
}

fn main() {
    let mut s: &'static str = "static";
    {
        let local = String::from("temporary");
        assign(&mut s, &local); // error[E0597]: `local` does not live long enough
    }
    println!("{s}");
}
```

For `assign` to accept `&local`, `'a` would have to be the short lifetime, but `s` is declared as a
`&'static str` and `&mut` won't let its type shrink. C++ has the identical hazard (storing a pointer to a
local into a longer-lived `const char*&`) and nothing to stop it. You'll rarely need to think about variance
explicitly; when a lifetime error mentions it, this is the situation it's protecting you from.

:::quiz
Given `fn get(&self, key: &str) -> &str`, which statement is true?

- [ ] The result may borrow from either `self` or `key`
- [x] The result borrows from `self`, by elision rule 3
- [ ] The result borrows from `key`, because it is the last parameter
- [ ] It does not compile without explicit lifetimes

With a `&self` receiver, elided output lifetimes come from `self`. Returning `key` from this method is a
compile error.
:::

:::quiz
Which types satisfy the bound `T: 'static`?

- [x] `String`
- [x] `&'static str`
- [ ] `&'a str` for a local borrow `'a`
- [x] `Vec<Box<dyn Fn() -> i32>>` (closures that own their captures)

`T: 'static` means "contains no non-`'static` references", not "lives forever". Owned data qualifies; a
borrow of a local doesn't.
:::

:::exercise Common prefix of two strings {easy}
Write `fn common_prefix<'a>(a: &'a str, b: &str) -> &'a str` that returns the longest common prefix of `a`
and `b` as a **slice of `a`** (no allocation). Compare whole `char`s, so the slice never cuts a multi-byte
character.

The annotations matter: the result borrows only from `a`, so `main` may drop `b` before using the result.

**Input:** pairs of lines: `a`, then `b`.
**Output:** per pair, `[PREFIX] (N bytes)`, where `N` is the prefix's length in bytes.

```rust starter
use std::io::{self, Read};

fn common_prefix<'a>(a: &'a str, b: &str) -> &'a str {
    let _ = b;
    a
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let lines: Vec<&str> = input.lines().collect();
    for pair in lines.chunks(2) {
        let a = pair[0];
        let p = {
            let b = pair.get(1).copied().unwrap_or("").to_string(); // b dies at the end of this block
            common_prefix(a, &b)
        };
        println!("[{p}] ({} bytes)", p.len());
    }
}
```

```rust solution
use std::io::{self, Read};

fn common_prefix<'a>(a: &'a str, b: &str) -> &'a str {
    let mut end = 0;
    for ((i, ca), cb) in a.char_indices().zip(b.chars()) {
        if ca != cb {
            break;
        }
        end = i + ca.len_utf8();
    }
    &a[..end]
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let lines: Vec<&str> = input.lines().collect();
    for pair in lines.chunks(2) {
        let a = pair[0];
        let p = {
            let b = pair.get(1).copied().unwrap_or("").to_string(); // b dies at the end of this block
            common_prefix(a, &b)
        };
        println!("[{p}] ({} bytes)", p.len());
    }
}
```

```hint
Zip `a.char_indices()` with `b.chars()`. While the chars match, the prefix ends at `i + ca.len_utf8()`;
return `&a[..end]`, which is always on a character boundary.
```

```stdin
interstellar
internet
héllo
hélium
```

```expected
[inter] (5 bytes)
[hél] (4 bytes)
```

```stdin
same
same
abc
xyz
é
è
```

```expected hidden
[same] (4 bytes)
[] (0 bytes)
[] (0 bytes)
```

```checks
must fn\s+common_prefix\s*<\s*'a\s*>\s*\(\s*a\s*:\s*&'a\s+str\s*,\s*b\s*:\s*&str\s*\) :: Keep the signature: the result borrows only from a.
```
:::

:::exercise Fix the lifetimes {easy}
This program doesn't compile: the function and the struct are missing lifetime annotations. Add them
(don't change any logic, and don't make anything owned).

- `longer` returns whichever of its arguments has more characters (the first one on a tie).
- `Highlight` holds a borrowed slice of a line and the line number.

**Input:** lines of text.
**Output:** for each pair of consecutive lines (1 and 2, 2 and 3, ...), the longer one with its line number,
as `N: TEXT`.

```rust starter broken
use std::io::{self, Read};

fn longer(a: &str, b: &str) -> &str {
    if b.chars().count() > a.chars().count() { b } else { a }
}

struct Highlight {
    line: usize,
    text: &str,
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let lines: Vec<&str> = input.lines().collect();
    let mut found: Vec<Highlight> = Vec::new();
    for i in 1..lines.len() {
        let text = longer(lines[i - 1], lines[i]);
        let line = if text.as_ptr() == lines[i - 1].as_ptr() { i } else { i + 1 };
        found.push(Highlight { line, text });
    }
    for h in &found {
        println!("{}: {}", h.line, h.text);
    }
}
```

```rust solution
use std::io::{self, Read};

fn longer<'a>(a: &'a str, b: &'a str) -> &'a str {
    if b.chars().count() > a.chars().count() { b } else { a }
}

struct Highlight<'a> {
    line: usize,
    text: &'a str,
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let lines: Vec<&str> = input.lines().collect();
    let mut found: Vec<Highlight> = Vec::new();
    for i in 1..lines.len() {
        let text = longer(lines[i - 1], lines[i]);
        let line = if text.as_ptr() == lines[i - 1].as_ptr() { i } else { i + 1 };
        found.push(Highlight { line, text });
    }
    for h in &found {
        println!("{}: {}", h.line, h.text);
    }
}
```

```hint
`longer` returns one of two references, so both parameters and the result need the same named lifetime:
`fn longer<'a>(a: &'a str, b: &'a str) -> &'a str`.
```

```hint
A struct field that is a reference needs the struct to declare the lifetime: `struct Highlight<'a> { ... text: &'a str }`.
Uses like `Vec<Highlight>` can leave it elided.
```

```stdin
one
three
xy
```

```expected
2: three
2: three
```

```stdin
ab
cd
naïve
```

```expected hidden
1: ab
3: naïve
```

```checks
must struct\s+Highlight\s*<\s*'a\s*> :: Give Highlight a lifetime parameter.
mustnot (:|->)\s*String\b :: Keep everything borrowed: no String fields or return values.
```
:::

:::exercise Zero-copy key-value parser {medium}
Parse `key=value` settings into a struct that **borrows** from the input text: no `String`s allowed.

```rust
struct Settings<'a> {
    pairs: Vec<(&'a str, &'a str)>,
}
```

Implement `fn parse(text: &str) -> Settings<'_>` and a method `fn get(&self, key: &str) -> Option<&'a str>`
returning the **last** value set for `key`. (Note the return type: the value borrows from the text, not from
`self`, so elision can't be used.)

**Input:** lines of settings, then a line `?`, then query keys, one per line. A settings line is
`KEY=VALUE` with surrounding spaces trimmed from both parts; lines without `=` and lines starting with `#`
are ignored.
**Output:** first `N settings`, the number of pairs parsed. Then for each query `KEY: VALUE` or
`KEY: (unset)`.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let (settings, queries) = input.split_once("\n?\n").unwrap_or((&input, ""));
    println!("{} settings", settings.lines().count());
    for q in queries.lines() {
        println!("{q}: (unset)");
    }
}
```

```rust solution
use std::io::{self, Read};

struct Settings<'a> {
    pairs: Vec<(&'a str, &'a str)>,
}

fn parse(text: &str) -> Settings<'_> {
    let pairs = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.starts_with('#'))
        .filter_map(|l| l.split_once('='))
        .map(|(k, v)| (k.trim(), v.trim()))
        .collect();
    Settings { pairs }
}

impl<'a> Settings<'a> {
    fn get(&self, key: &str) -> Option<&'a str> {
        self.pairs.iter().rev().find(|(k, _)| *k == key).map(|(_, v)| *v)
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let (text, queries) = input.split_once("\n?\n").unwrap_or((&input, ""));
    let settings = parse(text);
    println!("{} settings", settings.pairs.len());
    for q in queries.lines() {
        match settings.get(q.trim()) {
            Some(v) => println!("{q}: {v}"),
            None => println!("{q}: (unset)"),
        }
    }
}
```

```hint
`fn parse(text: &str) -> Settings<'_>` uses elision rule 2: the only input lifetime goes to the output. The
`'_` just makes the borrow visible to readers.
```

```hint
In `impl<'a> Settings<'a>`, writing `-> Option<&'a str>` ties the result to the text. `iter().rev().find(..)`
finds the last assignment.
```

```stdin
# server config
host = example.org
port=8080
debug = true
port = 9090
garbage line
?
port
host
user
```

```expected
4 settings
port: 9090
host: example.org
user: (unset)
```

```stdin
a=
 b = x=y
?
a
b
```

```expected hidden
2 settings
a: 
b: x=y
```

```checks
must struct\s+Settings\s*<\s*'a\s*> :: Settings must borrow from the input.
mustnot (:|->|<|\()\s*String\b :: Don't allocate: borrow slices of the input instead.
must Option\s*<\s*&'a\s+str\s*> :: get must return Option<&'a str>.
```
:::
