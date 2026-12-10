---
title: Dangling References and Lifetimes
summary: How the borrow checker rules out dangling references (E0597, E0515, E0505), lifetime annotations in function signatures and what they do and don't mean, the elision rules, 'static, and a map from every borrow-checker error in this module to the C++ bug it prevents.
---

The second half of the borrowing rule says **every reference must point at a live value**. In C++ that's your
job; in Rust the compiler proves it, and to do so it gives every reference a **lifetime**: the region of code
where it is valid.

## E0597: the value doesn't live long enough

:::compare A pointer that outlives its target
```cpp
#include <iostream>

int main() {
    const int* p;
    {
        int x = 42;
        p = &x;
    } // x is destroyed here
    std::cout << *p << '\n'; // undefined behavior: dangling pointer
}
```

```rust compile-error
fn main() {
    let r;
    {
        let x = 42;
        r = &x; // error[E0597]: `x` does not live long enough
    }
    println!("{r}");
}
```
:::

The Rust error draws the picture:

```text
error[E0597]: `x` does not live long enough
  |
4 |         let x = 42;
  |             - binding `x` declared here
5 |         r = &x;
  |             ^^ borrowed value does not live long enough
6 |     }
  |     - `x` dropped here while still borrowed
7 |     println!("{r}");
  |               --- borrow later used here
```

The reference `r` is used on line 7, so it must be valid until then; `x` dies on line 6. Note that the error
only exists because `r` is **used** after the block. Delete the `println!` and the program compiles: a dangling
reference that's never used is harmless.

## E0515: returning a reference to a local

:::compare Returning a view of a local
```cpp
#include <string>

const std::string& greeting() {
    std::string s = "hello";
    return s; // GCC warns (-Wreturn-local-addr); the caller gets a dangling reference
}
```

```rust compile-error
fn greeting() -> &'static str {
    let s = String::from("hello");
    &s // error[E0515]: cannot return reference to local variable `s`
}

fn main() {
    println!("{}", greeting());
}
```
:::

In C++ this is a warning in the simple case and silent in slightly less simple ones (return a `string_view` of a
local, or a reference to a member of a local). In Rust it's always an error. The fix is to return the **owned**
value: `fn greeting() -> String`. Returning a `String` doesn't copy the characters; it moves the 24-byte handle.

## E0505: moving something that's borrowed

:::compare A view into a moved-from string
```cpp
#include <iostream>
#include <string>
#include <string_view>
#include <utility>

int main() {
    std::string s(40, 'x');           // long enough to be on the heap
    std::string_view v = s;
    std::string t = std::move(s);     // t steals the buffer...
    t.append(1000, 'y');              // ...and reallocates it
    std::cout << v.size() << v[0];    // undefined behavior: v points at freed memory
}
```

```rust compile-error
fn main() {
    let s = "x".repeat(40);
    let v: &str = &s;
    let mut t = s;          // error[E0505]: cannot move out of `s` because it is borrowed
    t.push_str(&"y".repeat(1000));
    println!("{} {}", v.len(), &v[..1]);
}
```
:::

Moving a value while a reference to it is alive would leave the reference pointing at the old location (or at
a buffer the new owner may free). Rust rejects the move. In C++, whether the view survives depends on whether
the string used its small-string buffer: classic "works in tests with short strings" behavior.

## Lifetimes in function signatures

Inside one function, the compiler works out lifetimes by itself. Across a function call it only sees the
signature, so sometimes the signature has to say how the output reference relates to the inputs:

```rust compile-error
fn longer(a: &str, b: &str) -> &str { // error[E0106]: missing lifetime specifier
    if a.len() >= b.len() { a } else { b }
}

fn main() {
    println!("{}", longer("ab", "c"));
}
```

The returned reference points into either `a` or `b`. The caller needs to know how long it may use the result,
so the signature must say. With an explicit **lifetime parameter**:

```rust run
fn longer<'a>(a: &'a str, b: &'a str) -> &'a str {
    if a.len() >= b.len() { a } else { b }
}

fn main() {
    let outer = String::from("a long string");
    let result;
    {
        let inner = String::from("short");
        result = longer(&outer, &inner);
        println!("{result}"); // fine: both are alive here
    }
}
```

```output
a long string
```

Read `<'a>` as "for some region `'a`", and the signature as: **the result is valid as long as both arguments
are**. At the call site, `'a` becomes the overlap of the two borrows. If `println!("{result}")` moved after the
inner block, it would be E0597 (`inner` does not live long enough), even though, at run time, the result
happens to point into `outer`. The compiler checks the signature's promise, not the run-time behavior.

Important points about lifetime annotations:

- They **never change** how long anything lives. They only describe relationships so the compiler can check
  callers and the function body separately.
- They're generic parameters, like template parameters: `'a` is chosen per call.
- The names are arbitrary (`'a`, `'b`, `'input`); `'a` is conventional.

When the output depends on only one parameter, say so, and callers get more freedom:

```rust run
fn first_field<'a>(line: &'a str, sep: &str) -> &'a str {
    match line.find(sep) {
        Some(i) => &line[..i],
        None => line,
    }
}

fn main() {
    let line = String::from("name=value");
    let field;
    {
        let sep = String::from("="); // dies at the end of the block
        field = first_field(&line, &sep);
    }
    println!("{field}"); // fine: the result only borrows from `line`
}
```

```output
name
```

## Lifetime elision

Most functions don't need annotations, because of three **elision rules**:

1. Each reference parameter gets its own lifetime.
2. If there is exactly one input lifetime, it's assigned to every output reference.
3. If one parameter is `&self` or `&mut self` (a method), its lifetime is assigned to the outputs.

So `fn trim_name(s: &str) -> &str` means `fn trim_name<'a>(s: &'a str) -> &'a str`. Only when the rules don't
determine the answer (two reference inputs, no `self`) do you write annotations, and the compiler tells you so
with E0106.

C++ has a partial, opt-in version of this idea: Clang's `[[clang::lifetimebound]]` attribute marks a parameter
whose lifetime the result depends on, and produces **warnings** for some dangling uses. In Rust the
relationship is part of every signature and is checked everywhere.

## 'static

`'static` is the lifetime of the whole program. String literals are `&'static str`: they live in the binary.
A `&'static` reference can be stored anywhere, which is why returning a literal from a function needs no
owner:

```rust run
fn describe(n: i32) -> &'static str {
    if n < 0 { "negative" } else if n == 0 { "zero" } else { "positive" }
}

fn main() {
    println!("{} {} {}", describe(-5), describe(0), describe(3));
}
```

```output
negative zero positive
```

> **Pitfall:** When the compiler suggests adding `'static` to fix a lifetime error, it's usually the wrong fix.
> It means "this reference must live forever", which a reference to a local never can. The right fix is
> normally to return or store an owned value (`String`, `Vec`) instead of a reference.

## Structs that hold references

A struct can hold a reference too, but then the struct is a borrow, and it carries a lifetime parameter:

```rust run
struct Tokenizer<'a> {
    rest: &'a str,
}

fn next_token<'a>(t: &mut Tokenizer<'a>) -> Option<&'a str> {
    let trimmed = t.rest.trim_start();
    if trimmed.is_empty() {
        return None;
    }
    let end = trimmed.find(' ').unwrap_or(trimmed.len());
    let (tok, rest) = trimmed.split_at(end);
    t.rest = rest;
    Some(tok)
}

fn main() {
    let text = String::from("let x = 42");
    let mut t = Tokenizer { rest: &text };
    while let Some(tok) = next_token(&mut t) {
        print!("[{tok}] ");
    }
    println!();
}
```

```output
[let] [x] [=] [42] 
```

`Tokenizer<'a>` means "a tokenizer that can't outlive the text it borrows". The tokens it returns borrow the
original text, not the tokenizer, so they stay valid even after the tokenizer is gone. In C++ the same design
with `std::string_view` works identically and is just as fast, but nothing stops the text from being destroyed
while tokens still point into it.

## The map: error code to C++ bug

| Error | Message | The C++ bug it prevents |
| --- | --- | --- |
| E0382 | use of moved value | reading a moved-from object (valid but unspecified state) |
| E0499 | cannot borrow as mutable more than once | aliasing `T&` parameters, overlapping `memcpy` / `std::copy` |
| E0502 | cannot borrow as mutable because it is also borrowed as immutable | iterator invalidation, references into a `vector` that reallocates |
| E0506 | cannot assign to a borrowed value | a `const T&` whose value changes underneath the reader |
| E0505 | cannot move out because it is borrowed | a `string_view` / `span` / pointer into an object that was moved |
| E0597 | borrowed value does not live long enough | dangling pointer or reference to an ended scope |
| E0515 | cannot return reference to local | returning a reference or view of a local |
| E0716 | temporary value dropped while borrowed | a `string_view` of a temporary `std::string` |
| E0106 | missing lifetime specifier | (an API whose lifetime contract is undocumented) |

:::quiz
Which line is the first compile error?

```rust
fn pick<'a>(a: &'a str, _b: &str) -> &'a str {
    a
}

fn main() {
    let x = String::from("x");
    let r;
    {
        let y = String::from("y");
        r = pick(&x, &y);            // 10
    }                                // 11
    println!("{r}");                 // 12
}
```

- [ ] line 10
- [ ] line 11
- [ ] line 12
- [x] none: it compiles

The signature says the result borrows only from `a`, so `r` depends on `x` alone, which lives until the end of
`main`. If `pick` used `'a` for both parameters, `y` would not live long enough (E0597).
:::

:::quiz
A struct `Parser<'a> { input: &'a str }` is created from a `String` named `text`. Which operation would the
borrow checker reject while the parser is still in use afterwards?

- [ ] Reading `text.len()`
- [x] Calling `text.push_str("more")`
- [ ] Creating a second `Parser` from `&text`
- [x] Moving `text` into another variable

The parser holds a shared borrow of `text`. Reads and more shared borrows are fine; mutation (E0502) and moving
(E0505) are not, because either could invalidate the parser's reference.
:::

:::exercise Fix the dangling label {easy}
`label` builds a description of a number and tries to return a reference to it. Fix it by returning an owned
`String` instead.

**Output:** for each input integer, `N is even` or `N is odd`, and ` and negative` appended for negatives.

```rust starter broken
use std::io::Read;

fn label(n: i64) -> &str {
    let mut s = format!("{n} is {}", if n % 2 == 0 { "even" } else { "odd" });
    if n < 0 {
        s.push_str(" and negative");
    }
    &s
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for w in input.split_whitespace() {
        let n: i64 = w.parse().unwrap();
        println!("{}", label(n));
    }
}
```

```rust solution
use std::io::Read;

fn label(n: i64) -> String {
    let mut s = format!("{n} is {}", if n % 2 == 0 { "even" } else { "odd" });
    if n < 0 {
        s.push_str(" and negative");
    }
    s
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for w in input.split_whitespace() {
        let n: i64 = w.parse().unwrap();
        println!("{}", label(n));
    }
}
```

```hint
The compiler suggests `&'static str`, which can't work: `s` is created at run time inside the function. Return
the `String` itself, which moves it to the caller.
```

```stdin
4 7
```

```expected
4 is even
7 is odd
```

```stdin
-3 0
```

```expected hidden
-3 is odd and negative
0 is even
```

```checks
must ->\s*String :: Return an owned String.
mustnot 'static :: 'static is not the fix here.
```
:::

:::exercise Longer of two {medium}
Write `fn longer<'a>(a: &'a str, b: &'a str) -> &'a str` that returns the string with more **characters**
(not bytes), or `a` on a tie.

**Input:** lines with two words. **Output:** the longer word for each line.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        if words.len() == 2 {
            println!("{}", words[0]);
        }
    }
}
```

```rust solution
use std::io::Read;

fn longer<'a>(a: &'a str, b: &'a str) -> &'a str {
    if b.chars().count() > a.chars().count() { b } else { a }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        if words.len() == 2 {
            println!("{}", longer(words[0], words[1]));
        }
    }
}
```

```hint
Without `<'a>`, the compiler reports E0106: with two reference parameters it can't tell which one the result
borrows from.
```

```stdin
cat horse
borrow check
```

```expected
horse
borrow
```

```stdin
ab cd
naïve naive1
ééé abcd
```

```expected hidden
ab
naive1
abcd
```

```checks
must fn\s+longer\s*<'a>\s*\(\s*a\s*:\s*&'a\s+str\s*,\s*b\s*:\s*&'a\s+str\s*\)\s*->\s*&'a\s+str :: Use the signature fn longer<'a>(a: &'a str, b: &'a str) -> &'a str.
```
:::

:::exercise Borrowed lookups {medium}
Write `fn value_of<'a>(record: &'a str, key: &str) -> Option<&'a str>`. A record is a list of `key=value`
fields separated by `;` (with optional spaces around fields). It returns the value of the **first** field whose
key equals `key` (keys and values are trimmed), borrowing from `record`. The result must not borrow from
`key`: the starter's `main` drops each key before using the result.

**Input:** the record on the first line, then one key per line.
**Output:** `KEY = VALUE` or `KEY missing`.

```rust starter
use std::io::Read;

fn value_of<'a>(record: &'a str, key: &str) -> Option<&'a str> {
    let _ = (record, key);
    None
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let record = lines.next().unwrap_or("");
    for line in lines {
        let result;
        let key_text;
        {
            let key = line.trim().to_string();
            result = value_of(record, &key);
            key_text = key;
        }
        match result {
            Some(v) => println!("{key_text} = {v}"),
            None => println!("{key_text} missing"),
        }
    }
}
```

```rust solution
use std::io::Read;

fn value_of<'a>(record: &'a str, key: &str) -> Option<&'a str> {
    for field in record.split(';') {
        if let Some((k, v)) = field.split_once('=') {
            if k.trim() == key {
                return Some(v.trim());
            }
        }
    }
    None
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let record = lines.next().unwrap_or("");
    for line in lines {
        let result;
        let key_text;
        {
            let key = line.trim().to_string();
            result = value_of(record, &key);
            key_text = key;
        }
        match result {
            Some(v) => println!("{key_text} = {v}"),
            None => println!("{key_text} missing"),
        }
    }
}
```

```hint
`record.split(';')` gives each field; `field.split_once('=')` returns `Some((key, value))` for the first `=`.
Both are slices of `record`, so returning `Some(value.trim())` borrows from `record`, as the signature says.
```

```stdin
name=Ada; lang = Rust ;year=1815
lang
year
email
```

```expected
lang = Rust
year = 1815
email missing
```

```stdin
a=1;a=2;b==x; c=
a
b
c
```

```expected hidden
a = 1
b = =x
c = 
```

```checks
must fn\s+value_of\s*<'a> :: Keep the lifetime parameter on value_of.
```
:::
