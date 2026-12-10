---
title: Coherence, Blanket Impls and Typestate
summary: The orphan rule and coherence versus ADL, ODR and std::hash specialization, the newtype workaround, extension traits, blanket impls and why Rust has no specialization, PhantomData for type parameters that hold no data, and typestate APIs that make invalid state transitions fail to compile.
---

Traits are global: if `Point: Display` is true anywhere in a program, it must mean the same thing
everywhere. Rust enforces this with **coherence** rules, and those rules explain several things that
surprise C++ programmers: why you can't implement `Display` for `Vec<i32>`, why there is no partial
specialization, and why a type parameter that holds no data needs `PhantomData`.

## The orphan rule

You may write `impl Trait for Type` only if the trait **or** the type is defined in your crate. "Your crate"
is the unit of compilation, like a library or executable.

:::compare Printing a standard container
```cpp run
#include <iostream>
#include <vector>

// Anyone, anywhere, may define this. If two headers define different versions,
// the program violates the One Definition Rule: undefined behavior, no diagnostic required.
std::ostream& operator<<(std::ostream& os, const std::vector<int>& v) {
    os << '[';
    for (std::size_t i = 0; i < v.size(); ++i) os << (i ? ", " : "") << v[i];
    return os << ']';
}

int main() {
    std::vector<int> v{1, 2, 3};
    std::cout << v << '\n';
}
```

```output
[1, 2, 3]
```

```rust compile-error
use std::fmt;

impl fmt::Display for Vec<i32> {
    // error[E0117]: only traits defined in the current crate can be implemented
    //               for types defined outside of the crate
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{:?}", self)
    }
}

fn main() {
    println!("{}", vec![1, 2, 3]);
}
```
:::

Why so strict? Imagine two libraries that each implement `Display for Vec<i32>` differently and a program
that uses both. In C++ that is an ODR violation that the linker may or may not notice (it usually silently
keeps one). Rust makes it impossible to write: at most one crate can ever be allowed to write a given impl
(the one that defines the trait or the type), so linking two crates never creates a conflict. It also
protects library authors: the standard library can add `impl Display for SomeStdType` in a new release
without breaking a crate that had written its own.

The workaround is the **newtype pattern**: wrap the foreign type in a local one-field struct. It costs
nothing at run time (same size, same layout) and is a common Rust idiom:

```rust run
use std::fmt;

struct List(Vec<i32>); // local type, so we may implement foreign traits for it

impl fmt::Display for List {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "[")?;
        for (i, x) in self.0.iter().enumerate() {
            if i > 0 {
                write!(f, ", ")?;
            }
            write!(f, "{x}")?;
        }
        write!(f, "]")
    }
}

fn main() {
    let l = List(vec![1, 2, 3]);
    println!("{l} has {} items", l.0.len());
    println!("{}", std::mem::size_of::<List>() == std::mem::size_of::<Vec<i32>>());
}
```

```output
[1, 2, 3] has 3 items
true
```

The precise rule allows a little more than "trait or type is local": `impl From<MyType> for String` is fine
(a local type appears as a type argument of the trait), and `&MyType` and `Box<MyType>` count as local
(they're *fundamental* types).

## Customization points: traits versus ADL

Generic C++ code finds per-type behavior by **argument-dependent lookup**: an unqualified call like
`describe(t)` also searches the namespaces of `t`'s type. That's how `swap`, `begin`, `operator<<` and
`std::hash` customization work, and it is notoriously subtle (the "`using std::swap;` two-step",
`std::ranges` customization point objects). In Rust the trait *is* the customization point, and the bound
says which one generic code uses.

:::compare Per-type behavior in generic code
```cpp run
#include <iostream>
#include <string>

namespace geo {
struct Pt { int x, y; };
std::string describe(const Pt& p) {
    return "(" + std::to_string(p.x) + "," + std::to_string(p.y) + ")";
}
}

// int has no associated namespace, so ADL can't find this: it must be
// declared BEFORE the template below, or label(7) fails to compile.
std::string describe(int x) { return "int " + std::to_string(x); }

template <typename T>
std::string label(const T& t) {
    return "<" + describe(t) + ">"; // which describe? decided by lookup rules
}

int main() {
    std::cout << label(geo::Pt{1, 2}) << ' ' << label(7) << '\n';
}
```

```output
<(1,2)> <int 7>
```

```rust run
trait Describe {
    fn describe(&self) -> String;
}

mod geo {
    pub struct Pt { pub x: i32, pub y: i32 }

    impl super::Describe for Pt {
        fn describe(&self) -> String { format!("({},{})", self.x, self.y) }
    }
}

impl Describe for i32 {
    fn describe(&self) -> String { format!("int {self}") }
}

fn label<T: Describe>(t: &T) -> String {
    format!("<{}>", t.describe()) // always Describe::describe, found through the bound
}

fn main() {
    println!("{} {}", label(&geo::Pt { x: 1, y: 2 }), label(&7));
}
```

```output
<(1,2)> <int 7>
```
:::

In Rust, declaration order never matters, there is no lookup of free functions by argument type, and a
method name that matches by accident can't hijack the call: only `impl Describe for ...` counts.

## Extension traits

Since your trait is local, you may implement it for any type, including `str` and `i32`. A trait whose only
job is adding methods to someone else's type is called an **extension trait**. (In C++ you'd write free
functions, because you can't add members to `std::string`.)

```rust run
trait StrExt {
    fn word_count(&self) -> usize;
    fn initials(&self) -> String;
}

impl StrExt for str {
    fn word_count(&self) -> usize { self.split_whitespace().count() }
    fn initials(&self) -> String {
        self.split_whitespace().filter_map(|w| w.chars().next()).collect()
    }
}

fn main() {
    let s = "portable network graphics";
    println!("{} {}", s.word_count(), s.initials());
    let owned = String::from("graphics interchange format");
    println!("{}", owned.initials()); // String derefs to str
}
```

```output
3 png
gif
```

## Blanket impls

An impl can cover **every type that satisfies a bound**: `impl<T: Display> Loud for T`. The standard
library is built on these:

- `impl<T: Display + ?Sized> ToString for T`: why every printable type has `.to_string()`;
- `impl<T, U: From<T>> Into<U> for T`: why implementing `From` gives you `Into`;
- `impl<T: ?Sized + Trait> Trait for &T` (for many traits): why you can pass `&x` where `x` would do.

```rust run
use std::fmt::Display;

trait Loud {
    fn loud(&self) -> String;
}

impl<T: Display> Loud for T {
    fn loud(&self) -> String { format!("{}!!", self.to_string().to_uppercase()) }
}

fn main() {
    println!("{} {} {}", "hey".loud(), 42.loud(), 'x'.loud());
}
```

```output
HEY!! 42!! X!!
```

C++ achieves the same with a constrained template (`template <Printable T> std::string loud(const T&)`).
The difference appears when you want a *special* version for one type. C++ lets a more specialized
overload or partial specialization win. Rust doesn't (specialization is an unstable feature), because two
overlapping impls would make coherence ambiguous:

```rust compile-error
use std::fmt::Display;

trait Loud {
    fn loud(&self) -> String;
}

impl<T: Display> Loud for T {
    fn loud(&self) -> String { format!("{self}!!") }
}

impl Loud for i32 {
    // error[E0119]: conflicting implementations of trait `Loud` for type `i32`
    fn loud(&self) -> String { format!("{self} (an int)!!") }
}

fn main() {
    println!("{}", 1.loud());
}
```

A blanket impl is therefore a big commitment: once a library writes `impl<T: Display> Loud for T`, nobody
can ever write a separate `Loud` impl for a printable type.

## PhantomData: type parameters that hold no data

C++ templates may have parameters that appear nowhere in the members; they just tag the type. Rust rejects an
unused type parameter, because the compiler needs to know how the struct relates to `T` (does it own a `T`?
borrow one? that affects drop checking and variance). `PhantomData<T>` is a zero-sized field that says "act
as if this struct contains a `T`".

:::compare Units of measure as a type parameter
```cpp run
#include <iostream>

struct Meters {};
struct Feet {};

template <typename Unit>
struct Length {
    double v; // Unit is used only as a tag
    Length operator+(Length o) const { return {v + o.v}; }
};

int main() {
    Length<Meters> a{1.5}, b{2.0};
    Length<Feet> c{3.0};
    std::cout << (a + b).v << ' ' << c.v << ' ' << sizeof(Length<Meters>) << '\n';
    // a + c; // error: no match for 'operator+'
}
```

```output
3.5 3 8
```

```rust run
use std::marker::PhantomData;
use std::ops::Add;

#[derive(Clone, Copy)]
struct Meters;
#[derive(Clone, Copy)]
struct Feet;

#[derive(Clone, Copy)]
struct Length<Unit> {
    v: f64,
    unit: PhantomData<Unit>, // zero-sized
}

impl<U> Length<U> {
    fn new(v: f64) -> Self { Length { v, unit: PhantomData } }
}

impl<U> Add for Length<U> {
    type Output = Length<U>;
    fn add(self, o: Self) -> Self { Length::new(self.v + o.v) }
}

fn main() {
    let a: Length<Meters> = Length::new(1.5);
    let b: Length<Meters> = Length::new(2.0);
    let c: Length<Feet> = Length::new(3.0);
    println!("{} {} {}", (a + b).v, c.v, std::mem::size_of::<Length<Meters>>());
    // a + c; // error[E0308]: mismatched types: expected `Length<Meters>`, found `Length<Feet>`
}
```

```output
3.5 3 8
```
:::

Without the `unit` field, `struct Length<Unit> { v: f64 }` fails with error[E0392]: "type parameter `Unit`
is never used", and the help message suggests `PhantomData`.

## Typestate: invalid transitions don't compile

Combine a state type parameter with methods that **consume `self`** and you get an API whose state machine
is checked by the compiler. Each state is a type; each transition takes the old value by value and returns a
value of the new type, so the old state can't be used again.

C++ can encode the states as types too, but it can't stop you from using an object after it was moved
from:

:::compare A connection that must be opened before sending
```cpp run
#include <iostream>
#include <string>
#include <utility>

struct Closed {};
struct Open {};

template <typename State>
struct Conn {
    std::string host;
    int sent = 0;
};

Conn<Open> open(Conn<Closed>&& c) { return {std::move(c.host), 0}; }

Conn<Open> send(Conn<Open>&& c, const std::string& msg) {
    std::cout << "send " << msg << " to " << c.host << '\n';
    return {std::move(c.host), c.sent + 1};
}

int main() {
    Conn<Closed> c{"db"};
    Conn<Open> o = open(std::move(c));
    o = send(std::move(o), "hello");
    // send(c, "oops") doesn't compile (wrong state), but nothing stops this:
    Conn<Open> stale = std::move(o);
    Conn<Open> again = send(std::move(o), "ghost"); // o was moved from: empty host
    std::cout << stale.sent << ' ' << again.sent << '\n';
}
```

```output
send hello to db
send ghost to 
1 2
```

```rust run
use std::marker::PhantomData;

struct Closed;
struct Open;

struct Conn<State> {
    host: String,
    sent: u32,
    state: PhantomData<State>,
}

impl Conn<Closed> {
    fn new(host: &str) -> Self { Conn { host: host.into(), sent: 0, state: PhantomData } }
    fn open(self) -> Conn<Open> { Conn { host: self.host, sent: 0, state: PhantomData } }
}

impl Conn<Open> {
    fn send(self, msg: &str) -> Conn<Open> {
        println!("send {msg} to {}", self.host);
        Conn { sent: self.sent + 1, ..self }
    }
    fn close(self) -> Conn<Closed> { Conn { host: self.host, sent: 0, state: PhantomData } }
}

fn main() {
    let c = Conn::new("db");
    let o = c.open();
    let o = o.send("hello");
    println!("{}", o.sent);
    let closed = o.close();
    // closed.send("oops"); // error[E0599]: no method named `send` found for `Conn<Closed>`
    // o.send("ghost");     // error[E0382]: use of moved value: `o`
    println!("{}", closed.host);
}
```

```output
send hello to db
1
db
```
:::

The C++ program compiles and sends a message on a moved-from connection: its host is "valid but
unspecified" (empty, with libstdc++) and its counter was copied, so the ghost message is even counted. In Rust both
mistakes are compile errors, and the whole state machine costs nothing at run time: `PhantomData` is zero
bytes and the transitions compile to moves of the fields. Typestate is used for builders (`build()` only
exists once every required field was set), protocol handshakes, and file handles that must be flushed before
closing.

:::quiz
`MyType` is defined in your crate. Which impls does the orphan rule allow? (`Display` and `From` are from
the standard library.)

- [ ] `impl Display for Vec<MyType>`
- [x] `impl From<MyType> for String`
- [x] `impl Display for Box<MyType>`
- [x] `impl MyTrait for Vec<i32>`, where `MyTrait` is also yours

`Vec<MyType>` is a foreign type even though its argument is local. `From<MyType>` mentions a local type as a
trait argument, which is enough. `Box` is a *fundamental* type, so `Box<MyType>` counts as local. A local
trait can be implemented for any type.
:::

:::quiz
On x86-64, what is `size_of::<Length<Meters>>()` for `struct Length<U> { v: f64, unit: PhantomData<U> }`?

- [x] 8
- [ ] 9
- [ ] 16
- [ ] It depends on the size of `Meters`

`PhantomData<U>` is zero-sized whatever `U` is. It exists only for the type checker.
:::

:::exercise An extension trait for str {easy}
Write an extension trait `TextStats` with three methods and implement it **for `str`**:

- `vowels(&self) -> usize`: the number of ASCII vowels `aeiou`, ignoring case;
- `is_palindrome(&self) -> bool`: true if the ASCII letters and digits, lowercased, read the same in both
  directions (everything else is ignored; an empty result counts as a palindrome);
- `title_case(&self) -> String`: each whitespace-separated word with its first letter uppercased and the rest
  lowercased, joined by single spaces.

**Input:** lines of ASCII text.
**Output:** per line, `vowels=N palindrome=yes|no title=TITLE`.

```rust starter
use std::io::{self, Read};

// TODO: trait TextStats { ... } and impl TextStats for str

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        println!("{line}");
    }
}
```

```rust solution
use std::io::{self, Read};

trait TextStats {
    fn vowels(&self) -> usize;
    fn is_palindrome(&self) -> bool;
    fn title_case(&self) -> String;
}

impl TextStats for str {
    fn vowels(&self) -> usize {
        self.chars().filter(|c| "aeiou".contains(c.to_ascii_lowercase())).count()
    }

    fn is_palindrome(&self) -> bool {
        let clean: Vec<char> = self.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_lowercase()).collect();
        clean.iter().eq(clean.iter().rev())
    }

    fn title_case(&self) -> String {
        let words: Vec<String> = self
            .split_whitespace()
            .map(|w| {
                let mut cs = w.chars();
                match cs.next() {
                    Some(first) => first.to_ascii_uppercase().to_string() + &cs.as_str().to_ascii_lowercase(),
                    None => String::new(),
                }
            })
            .collect();
        words.join(" ")
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        println!(
            "vowels={} palindrome={} title={}",
            line.vowels(),
            if line.is_palindrome() { "yes" } else { "no" },
            line.title_case()
        );
    }
}
```

```hint
`impl TextStats for str { ... }`: inside, `self` is a `&str`, so all the usual string methods work. A
`String` gets the methods too, because it derefs to `str`.
```

```hint
For the palindrome, collect the cleaned characters into a `Vec<char>` and compare `v.iter()` with
`v.iter().rev()` using `Iterator::eq`.
```

```stdin
A man a plan a canal Panama
hello WORLD
```

```expected
vowels=10 palindrome=yes title=A Man A Plan A Canal Panama
vowels=3 palindrome=no title=Hello World
```

```stdin
  never   odd OR even  
12321
!!
```

```expected hidden
vowels=6 palindrome=yes title=Never Odd Or Even
vowels=0 palindrome=yes title=12321
vowels=0 palindrome=yes title=!!
```

```checks
must impl\s+TextStats\s+for\s+str\b :: Implement the trait for str.
```
:::

:::exercise Port operator<< for a standard container {medium}
This C++ prints a standard container by overloading `operator<<` for it. Rust's orphan rule forbids
`impl Display for Vec<(String, i64)>`, so port it with a **newtype**.

```cpp
using Pairs = std::vector<std::pair<std::string, long>>;

std::ostream& operator<<(std::ostream& os, const Pairs& ps) {
    os << '{';
    for (std::size_t i = 0; i < ps.size(); ++i)
        os << (i ? ", " : "") << ps[i].first << ": " << ps[i].second;
    return os << '}';
}
```

**Input:** lines of `key=value` tokens separated by spaces (values are integers; a line may be empty).
**Output:** per line, the pairs printed in the format above **sorted by key** (ties keep input order), then
` sum=S`. An empty line prints `{} sum=0`.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        println!("{{{line}}}");
    }
}
```

```rust solution
use std::fmt;
use std::io::{self, Read};

struct Pairs(Vec<(String, i64)>);

impl fmt::Display for Pairs {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{{")?;
        for (i, (k, v)) in self.0.iter().enumerate() {
            if i > 0 {
                write!(f, ", ")?;
            }
            write!(f, "{k}: {v}")?;
        }
        write!(f, "}}")
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let mut ps: Vec<(String, i64)> = line
            .split_whitespace()
            .filter_map(|t| t.split_once('='))
            .map(|(k, v)| (k.to_string(), v.parse().unwrap()))
            .collect();
        ps.sort_by(|a, b| a.0.cmp(&b.0));
        let sum: i64 = ps.iter().map(|p| p.1).sum();
        println!("{} sum={}", Pairs(ps), sum);
    }
}
```

```hint
`struct Pairs(Vec<(String, i64)>);` then `impl fmt::Display for Pairs`. Inside `write!`, a literal brace is
written `{{` or `}}`.
```

```hint
`sort_by` is a stable sort, so sorting by `a.0.cmp(&b.0)` keeps equal keys in input order.
```

```stdin
b=2 a=1 c=-3
x=10
```

```expected
{a: 1, b: 2, c: -3} sum=0
{x: 10} sum=10
```

```stdin

k=5 k=1 a=0
```

```expected hidden
{} sum=0
{a: 0, k: 5, k: 1} sum=6
```

```checks
must struct\s+\w+\s*\(\s*Vec :: Wrap the Vec in a newtype struct.
must impl\s+(fmt::|std::fmt::)?Display\s+for :: Implement Display for your newtype.
```
:::

:::exercise Typestate document workflow {hard}
Model a document workflow with typestate: `Doc<Draft>`, `Doc<Review>` and `Doc<Published>`, where the
state is a `PhantomData` parameter. Transitions consume `self`:

- `Doc<Draft>`: `edit(self, text) -> Doc<Draft>` (appends a word, see below), `submit(self) -> Doc<Review>`;
- `Doc<Review>`: `approve(self) -> Doc<Published>`, `reject(self) -> Doc<Draft>`;
- `Doc<Published>`: no transitions.

Because the commands arrive at run time, wrap the current document in an enum
`enum Any { Draft(Doc<Draft>), Review(Doc<Review>), Published(Doc<Published>) }` and match on
`(state, command)`; only valid pairs call a transition.

A document has a `body: String` and a `revision: u32` (starting at 0). `edit WORD` appends `WORD` to the body
(with a single space between words) and increments the revision. `reject` also increments the revision.

**Input:** commands `edit WORD`, `submit`, `approve`, `reject`, `show`.
**Output:**
- a valid transition prints nothing, except `approve`, which prints `published rN: BODY`;
- an invalid one prints `cannot CMD while STATE` (`STATE` is `draft`, `review` or `published`) and changes
  nothing;
- `show` prints `STATE rN: BODY` (BODY may be empty, but keep the space after the colon).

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
use std::marker::PhantomData;

struct Draft;
struct Review;
struct Published;

struct Doc<S> {
    body: String,
    revision: u32,
    state: PhantomData<S>,
}

impl<S> Doc<S> {
    fn into_state<T>(self) -> Doc<T> {
        Doc { body: self.body, revision: self.revision, state: PhantomData }
    }
}

impl Doc<Draft> {
    fn new() -> Self { Doc { body: String::new(), revision: 0, state: PhantomData } }
    fn edit(mut self, word: &str) -> Doc<Draft> {
        if !self.body.is_empty() {
            self.body.push(' ');
        }
        self.body.push_str(word);
        self.revision += 1;
        self
    }
    fn submit(self) -> Doc<Review> { self.into_state() }
}

impl Doc<Review> {
    fn approve(self) -> Doc<Published> { self.into_state() }
    fn reject(self) -> Doc<Draft> {
        let mut d: Doc<Draft> = self.into_state();
        d.revision += 1;
        d
    }
}

enum Any {
    Draft(Doc<Draft>),
    Review(Doc<Review>),
    Published(Doc<Published>),
}

impl Any {
    fn name(&self) -> &'static str {
        match self {
            Any::Draft(_) => "draft",
            Any::Review(_) => "review",
            Any::Published(_) => "published",
        }
    }
    fn info(&self) -> (u32, &str) {
        match self {
            Any::Draft(d) => (d.revision, &d.body),
            Any::Review(d) => (d.revision, &d.body),
            Any::Published(d) => (d.revision, &d.body),
        }
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut doc = Any::Draft(Doc::new());
    for line in input.lines() {
        let mut parts = line.split_whitespace();
        let Some(cmd) = parts.next() else { continue };
        let arg = parts.next().unwrap_or("");
        if cmd == "show" {
            let (r, b) = doc.info();
            println!("{} r{}: {}", doc.name(), r, b);
            continue;
        }
        doc = match (doc, cmd) {
            (Any::Draft(d), "edit") => Any::Draft(d.edit(arg)),
            (Any::Draft(d), "submit") => Any::Review(d.submit()),
            (Any::Review(d), "approve") => {
                let p = d.approve();
                println!("published r{}: {}", p.revision, p.body);
                Any::Published(p)
            }
            (Any::Review(d), "reject") => Any::Draft(d.reject()),
            (other, _) => {
                println!("cannot {} while {}", cmd, other.name());
                other
            }
        };
    }
}
```

```hint
A generic helper `impl<S> Doc<S> { fn into_state<T>(self) -> Doc<T> }` moves the fields into a document
with a different state parameter, so each transition is one line.
```

```hint
`doc = match (doc, cmd) { (Any::Draft(d), "edit") => Any::Draft(d.edit(arg)), ..., (other, _) => { ...; other } }`
moves the document out of `doc` and always puts a new one back.
```

```stdin
edit hello
edit world
show
approve
submit
edit nope
reject
show
submit
approve
show
edit late
```

```expected
draft r2: hello world
cannot approve while draft
cannot edit while review
draft r3: hello world
published r3: hello world
published r3: hello world
cannot edit while published
```

```stdin
show
submit
submit
reject
reject
show
```

```expected hidden
draft r0: 
cannot submit while review
cannot reject while draft
draft r1: 
```

```stdin
edit a
submit
reject
edit b
submit
approve
approve
reject
submit
show
```

```expected hidden
published r3: a b
cannot approve while published
cannot reject while published
cannot submit while published
published r3: a b
```

```checks
must PhantomData :: Use PhantomData for the state parameter.
must fn\s+submit\s*\(\s*self\b :: Transitions must consume self.
must enum\s+\w+ :: Wrap the states in an enum for the runtime driver.
```
:::
