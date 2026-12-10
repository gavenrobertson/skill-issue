---
title: Declarative Macros
summary: macro_rules! with fragment specifiers, repetition and recursion, next to the C preprocessor and variadic templates; why Rust macros are hygienic and work on syntax trees instead of text; and a look at procedural and derive macros.
---

## Macros that understand syntax

The C preprocessor works on **text**: it pastes tokens before the compiler parses anything. That is how
`#define SQUARE(x) x * x` turns `SQUARE(1 + 2)` into `1 + 2 * 1 + 2`. Rust's `macro_rules!` macros work on
**token trees** and match **syntax fragments**: when a macro takes an `$x:expr`, the argument is parsed as
one whole expression and stays one expression in the output.

:::compare The classic macro bugs
```cpp run
#include <iostream>

#define SQUARE(x) x * x
#define MAX(a, b) ((a) > (b) ? (a) : (b))

int main() {
    std::cout << SQUARE(1 + 2) << '\n';   // 1 + 2 * 1 + 2
    int i = 5;
    int m = MAX(i++, 0);                  // i++ is evaluated twice
    std::cout << m << ' ' << i << '\n';
}
```

```output
5
6 7
```

```rust run
macro_rules! square {
    ($x:expr) => { $x * $x };             // $x is one expression node
}

macro_rules! max {
    ($a:expr, $b:expr) => {{
        let a = $a;                       // each argument evaluated once
        let b = $b;
        if a > b { a } else { b }
    }};
}

fn main() {
    println!("{}", square!(1 + 2));
    let mut i = 5;
    let m = max!({ let old = i; i += 1; old }, 0); // "i++"
    println!("{m} {i}");
}
```

```output
9
5 6
```
:::

`square!(1 + 2)` gives 9 because `$x` is substituted as a parenthesized expression node, not as text. (The
`square!` macro still evaluates `$x` twice; `max!` shows the fix, binding each argument to a local once.)
C++ programmers avoid these bugs by not writing macros: an `inline` function or a template is almost always
better, and the same is true in Rust. Macros are for what functions **cannot** do: take a variable number of
arguments, accept syntax that isn't an expression (types, identifiers, whole items), or generate items.

## macro_rules! anatomy

A macro is a list of **rules**, `(pattern) => { expansion }`, tried in order; the first matching pattern
wins. Patterns bind **metavariables** with a **fragment specifier**:

| Specifier | Matches | Example |
| --- | --- | --- |
| `expr` | an expression | `a + 1`, `f(x)`, `{ ... }` |
| `ident` | an identifier | `count`, `Point` |
| `ty` | a type | `Vec<u8>`, `&'a str` |
| `pat` | a pattern | `Some(x)`, `1..=5` |
| `literal` | a literal | `42`, `"hi"`, `'c'` |
| `block` | a block | `{ ... }` |
| `stmt`, `item` | a statement, an item | `let x = 1`, `fn f() {}` |
| `path`, `lifetime`, `vis`, `meta` | a path, `'a`, a visibility (possibly empty), attribute content | |
| `tt` | any single token tree | anything; the escape hatch |

A macro can be invoked with `()`, `[]` or `{}`: `vec![1, 2]`, `println!(...)`, `thread_local! { ... }`
are all just conventions. The `!` marks every macro call, so a reader always knows when something might not
behave like a function.

## Repetition vs variadic templates

`$( ... ) sep rep` repeats a sub-pattern: `rep` is `*` (zero or more), `+` (one or more) or `?` (zero or
one), and `sep` is an optional separator token such as `,` or `;`. In the expansion, the same `$( ... )*`
syntax repeats output once per match. This is Rust's answer to variadic templates and fold expressions:

:::compare Variadic sum and print
```cpp run
#include <iostream>

template <class... Ts>
auto sum(Ts... xs) { return (xs + ... + 0); }   // fold expression

template <class... Ts>
void print_all(const Ts&... xs) {
    ((std::cout << '[' << xs << ']'), ...);
    std::cout << '\n';
}

int main() {
    std::cout << sum() << ' ' << sum(1, 2, 3) << '\n';
    print_all(1, "two", 3.5);
}
```

```output
0 6
[1][two][3.5]
```

```rust run
macro_rules! sum {
    ($($x:expr),* $(,)?) => { 0 $(+ $x)* };     // repetition in the expansion
}

macro_rules! print_all {
    ($($x:expr),*) => {{
        $( print!("[{}]", $x); )*
        println!();
    }};
}

fn main() {
    println!("{} {}", sum!(), sum!(1, 2, 3,));
    print_all!(1, "two", 3.5);
}
```

```output
0 6
[1][two][3.5]
```
:::

The idea is the same: a pack of arguments expanded with a pattern. Differences: a variadic template is
type-checked as a template and instantiated per argument-type list; a macro expands **syntax** once at the
call site, and the result is type-checked like hand-written code. `$(,)?` accepts an optional trailing
comma. Rust has no variadic generics, so libraries use macros (or implement a trait for tuples of each size
up to 12 with a macro) where C++ would use a parameter pack.

### Recursion

Macros can call themselves, peeling off one argument at a time:

```rust run
macro_rules! min_of {
    ($x:expr) => { $x };
    ($x:expr, $($rest:expr),+) => {{
        let a = $x;
        let b = min_of!($($rest),+);
        if a < b { a } else { b }
    }};
}

fn main() {
    println!("{}", min_of!(7));
    println!("{}", min_of!(7, 3, 9, 4));
}
```

```output
7
3
```

The order of rules matters: the single-argument rule must come first, otherwise `min_of!(7)` would try the
recursive rule, which needs at least two arguments. The recursion limit (128 by default) is configurable
with `#![recursion_limit = "256"]`.

## Hygiene

A C macro's local variables can collide with the caller's names. A Rust macro's local variables live in
their own **syntax context**: a `let tmp` introduced by the macro is a different variable from a `tmp` the
caller passes in.

:::compare A swap macro and a name clash
```cpp
#include <iostream>
#define SWAP(a, b) do { int tmp = a; a = b; b = tmp; } while (0)

int main() {
    int tmp = 1, other = 2;
    SWAP(tmp, other);  // expands to: int tmp = tmp; ...
                       // the inner tmp shadows the caller's: reads an
                       // uninitialized variable (UB; GCC warns)
    std::cout << tmp << ' ' << other << '\n';
}
```

```rust run
macro_rules! swap {
    ($a:expr, $b:expr) => {{
        let tmp = $a;   // the macro's own `tmp`
        $a = $b;
        $b = tmp;
    }};
}

fn main() {
    let mut tmp = 1;
    let mut other = 2;
    swap!(tmp, other); // the caller's `tmp` is a different name
    println!("{tmp} {other}");
}
```

```output
2 1
```
:::

Hygiene applies to local variables, labels and `$crate`; item names (functions, structs) and
`macro_rules!` are **not** hygienic, which is exactly what you want when a macro is supposed to define a
function or type for the caller, using an identifier the caller passes in.

## Generating items

Because macros can take identifiers and types and produce items, they replace the C++ "X-macro" trick and
some uses of CRTP or code generators:

:::compare Defining several unit types
```cpp run
#include <iostream>

#define DEFINE_UNIT(Name, suffix)                                   \
    struct Name {                                                   \
        double value;                                               \
        friend std::ostream& operator<<(std::ostream& os, Name u) { \
            return os << u.value << suffix;                         \
        }                                                           \
    };

DEFINE_UNIT(Meters, " m")
DEFINE_UNIT(Seconds, " s")

int main() {
    std::cout << Meters{3.5} << ", " << Seconds{12} << '\n';
}
```

```output
3.5 m, 12 s
```

```rust run
use std::fmt;

macro_rules! define_unit {
    ($($name:ident => $suffix:literal),+ $(,)?) => {
        $(
            #[derive(Clone, Copy, Debug)]
            struct $name(f64);
            impl fmt::Display for $name {
                fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
                    write!(f, "{}{}", self.0, $suffix)
                }
            }
        )+
    };
}

define_unit! {
    Meters => " m",
    Seconds => " s",
}

fn main() {
    println!("{}, {}", Meters(3.5), Seconds(12.0));
}
```

```output
3.5 m, 12 s
```
:::

The C++ version needs line continuations and has no idea what it is generating until the compiler parses
the result. The Rust macro takes a whole list in one invocation, and a call with the wrong shape (say,
`Meters => 5`) fails to **match the macro**, with an error at the call site.

### Scoping and exporting

- A `macro_rules!` macro is visible **after** its definition in the file (textual scope) and in child
  modules declared after it, unlike everything else in Rust, which is order-independent.
- `#[macro_export]` makes a macro part of the crate's public API at the crate root, usable as
  `mycrate::my_macro!`. Inside it, refer to the crate's own items as `$crate::path::Item`, so the expansion
  works no matter how the user imported things.
- `cargo expand` (a third-party Cargo subcommand) shows the code after macro expansion, like `g++ -E`.

## Procedural macros

`macro_rules!` covers pattern-based expansion. **Procedural macros** are Rust functions that run **inside
the compiler**, receive a `TokenStream` and return a new one. There are three kinds:

```rust
// 1. derive macros: generate code from a type definition
#[derive(Serialize, Deserialize)]          // serde
struct User { name: String, age: u32 }

// 2. attribute macros: transform the item they are attached to
#[tokio::main]                              // wraps main in a runtime
async fn main() { /* ... */ }

// 3. function-like macros: arbitrary syntax, checked at compile time
let row = sqlx::query!("SELECT id FROM users WHERE name = $1", name);
```

They live in a separate crate of type `proc-macro` and are usually written with the `syn` crate (to parse
Rust syntax into a tree) and `quote` (to generate code). Some do remarkable things at compile time, such as
`sqlx::query!` checking SQL against a database schema. The costs are compile time and opacity: a derive
generates code you never see unless you expand it.

C++ has no equivalent today; code generation happens in external tools (Qt's moc, protobuf's protoc) or
with macros. Static reflection, adopted for C++26, aims at many of the same uses as derive macros
(serialization, enum-to-string), but with compile-time functions instead of token rewriting.

:::quiz
What does this print?

```rust
macro_rules! double { ($e:expr) => { $e * 2 }; }
macro_rules! set_x { () => { let x = 100; }; }

fn main() {
    let x = 1;
    set_x!();
    println!("{} {}", double!(x + 1), x);
}
```

- [ ] `3 100`
- [x] `4 1`
- [ ] `3 1`
- [ ] `4 100`

`$e` is the whole expression `x + 1`, so the result is `(x + 1) * 2 = 4`. The `x` defined inside `set_x!`
is hygienic: it lives in the macro's syntax context and does not shadow the caller's `x`.
:::

:::quiz
Which of these can a `macro_rules!` macro do that a generic function cannot?

- [x] Accept a variable number of arguments
- [x] Take an identifier and define a new function or struct with that name
- [ ] Run arbitrary code at compile time, such as reading a file to check SQL
- [x] Accept a type as an argument and use it in an `impl` block it generates

Declarative macros substitute syntax, including identifiers, types and repeated arguments. Running
arbitrary code at compile time is what procedural macros (and `const fn`, in a limited way) are for.
:::

:::exercise Variadic maximum {easy}
Write a recursive macro `max_of!` that accepts one or more expressions separated by commas and evaluates to
the largest. Each argument must be evaluated **once**.

**Input:** four integers `a b c d`.
**Output:** three lines: `max_of!(a)`, `max_of!(a, b)` and `max_of!(a, b, c, d)`.

```rust starter
use std::io::Read;

macro_rules! max_of {
    ($x:expr) => {
        $x
    };
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let (a, _b, _c, _d) = (v[0], v[1], v[2], v[3]);
    println!("{}", max_of!(a));
}
```

```rust solution
use std::io::Read;

macro_rules! max_of {
    ($x:expr) => {
        $x
    };
    ($x:expr, $($rest:expr),+) => {{
        let first = $x;
        let rest = max_of!($($rest),+);
        if first > rest { first } else { rest }
    }};
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let (a, b, c, d) = (v[0], v[1], v[2], v[3]);
    println!("{}", max_of!(a));
    println!("{}", max_of!(a, b));
    println!("{}", max_of!(a, b, c, d));
}
```

```hint
Two rules: one for a single expression, and one for `$x:expr, $($rest:expr),+` that compares `$x` with
`max_of!($($rest),+)`.
```

```stdin
3 9 -4 7
```

```expected
3
9
9
```

```stdin
-5 -8 -1 -3
```

```expected hidden
-5
-5
-1
```

```checks
must macro_rules!\s*max_of :: Define max_of! with macro_rules!.
must \$\(\s*\$\w+\s*\)\s*,\s*\+|\$\(\s*\$\w+:expr\s*\)\s*,\s*\+ :: Use a repetition ($(...),+) for the remaining arguments.
must max_of!\(a,\s*b,\s*c,\s*d\) :: Call max_of! with all four values.
```
:::

:::exercise Port an X-macro {medium}
Port this C++ X-macro to a Rust `macro_rules!` macro. The macro takes a list of `Name = 0xRRGGBB` entries
and generates the enum, a constant `ALL` with every variant, and the methods `name`, `rgb` and `from_name`.

```cpp
#include <cstdio>
#include <iostream>
#include <string>

#define COLORS(X) X(Red, 0xff0000) X(Green, 0x00ff00) X(Blue, 0x0000ff) X(Gold, 0xffd700)

enum class Color {
#define X(name, rgb) name,
    COLORS(X)
#undef X
};

const char* name(Color c) {
    switch (c) {
#define X(n, rgb) case Color::n: return #n;
        COLORS(X)
#undef X
    }
    return "?";
}

unsigned rgb(Color c) {
    switch (c) {
#define X(n, v) case Color::n: return v;
        COLORS(X)
#undef X
    }
    return 0;
}

bool from_name(const std::string& s, Color& out) {
#define X(n, v) if (s == #n) { out = Color::n; return true; }
    COLORS(X)
#undef X
    return false;
}

int main() {
    int count = 0;
#define X(n, v) ++count;
    COLORS(X)
#undef X
    std::cout << count << " colors\n";
    for (std::string s; std::cin >> s;) {
        Color c;
        if (!from_name(s, c)) { std::cout << "unknown: " << s << '\n'; continue; }
        char hex[8];
        std::snprintf(hex, sizeof hex, "%06x", rgb(c));
        std::cout << name(c) << " #" << hex << " index " << static_cast<int>(c) << '\n';
    }
}
```

**Output:** exactly what the C++ program prints. Write a macro `colors!` and invoke it **once** with the four
colors; `name` should come from `stringify!`.

```rust starter
use std::io::Read;

#[derive(Clone, Copy)]
enum Color {
    Red,
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let _ = Color::Red;
    println!("1 colors");
}
```

```rust solution
use std::io::Read;

macro_rules! colors {
    ($($name:ident = $rgb:literal),+ $(,)?) => {
        #[derive(Clone, Copy)]
        enum Color {
            $($name),+
        }

        impl Color {
            const ALL: &[Color] = &[$(Color::$name),+];

            fn name(self) -> &'static str {
                match self {
                    $(Color::$name => stringify!($name)),+
                }
            }

            fn rgb(self) -> u32 {
                match self {
                    $(Color::$name => $rgb),+
                }
            }

            fn from_name(s: &str) -> Option<Color> {
                match s {
                    $(stringify!($name) => Some(Color::$name),)+
                    _ => None,
                }
            }
        }
    };
}

colors! {
    Red = 0xff0000,
    Green = 0x00ff00,
    Blue = 0x0000ff,
    Gold = 0xffd700,
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    println!("{} colors", Color::ALL.len());
    for s in input.split_whitespace() {
        match Color::from_name(s) {
            Some(c) => println!("{} #{:06x} index {}", c.name(), c.rgb(), c as usize),
            None => println!("unknown: {s}"),
        }
    }
}
```

```hint
`stringify!($name)` turns the identifier into a string literal at compile time, like `#n` in the C
preprocessor. String literals can be used as `match` patterns.
```

```hint
Generate the `match` arms with a repetition: `$(Color::$name => stringify!($name)),+`.
```

```stdin
Blue Purple Red
```

```expected
4 colors
Blue #0000ff index 2
unknown: Purple
Red #ff0000 index 0
```

```stdin
Gold green Green
```

```expected hidden
4 colors
Gold #ffd700 index 3
unknown: green
Green #00ff00 index 1
```

```checks
must macro_rules!\s*colors :: Define a colors! macro.
must stringify! :: Generate the names with stringify!.
must colors!\s*\{ :: Invoke colors! with the color list.
```
:::

:::exercise A command dispatcher macro {hard}
Write a macro `commands!` that turns a list of command definitions into a dispatcher function. The macro
input looks like this, and you must use exactly this invocation in your program:

```rust
commands! {
    add(a: i64, b: i64) => a + b;
    sub(a: i64, b: i64) => a - b;
    neg(a: i64) => -a;
    avg3(a: i64, b: i64, c: i64) => (a + b + c) / 3;
    answer() => 42;
}
```

It must generate `fn dispatch(name: &str, args: &[&str]) -> Result<i64, String>`, which finds the command,
checks the argument count, parses each argument as an `i64`, and evaluates the body with the parameters
bound. Also generate `const NAMES: &[&str]` listing the command names in definition order.

**Input:** lines `NAME ARG...` (arguments separated by spaces; blank lines are skipped).
**Output:** for each line, the result, or one of these errors:

- `error: unknown command NAME`
- `error: NAME expects N argument(s), got M`
- `error: bad argument ARG` (the first argument that does not parse as `i64`)

Arithmetic in the bodies can overflow (e.g. `add` of two large numbers): make `dispatch` report
`error: overflow` instead of panicking, by evaluating each body with `std::panic::catch_unwind` and
silencing the panic hook. Finally print `commands: ` followed by `NAMES` joined with spaces.

```rust starter
use std::io::BufRead;

macro_rules! commands {
    ($($name:ident($($arg:ident: $ty:ty),*) => $body:expr;)*) => {
        fn dispatch(name: &str, _args: &[&str]) -> Result<i64, String> {
            Err(format!("error: unknown command {name}"))
        }
    };
}

commands! {
    add(a: i64, b: i64) => a + b;
    sub(a: i64, b: i64) => a - b;
    neg(a: i64) => -a;
    avg3(a: i64, b: i64, c: i64) => (a + b + c) / 3;
    answer() => 42;
}

fn main() {
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.is_empty() {
            continue;
        }
        match dispatch(parts[0], &parts[1..]) {
            Ok(v) => println!("{v}"),
            Err(e) => println!("{e}"),
        }
    }
}
```

```rust solution
use std::io::BufRead;

macro_rules! count {
    () => { 0usize };
    ($head:ident $($tail:ident)*) => { 1usize + count!($($tail)*) };
}

macro_rules! commands {
    ($($name:ident($($arg:ident: $ty:ty),*) => $body:expr;)*) => {
        const NAMES: &[&str] = &[$(stringify!($name)),*];

        fn dispatch(name: &str, args: &[&str]) -> Result<i64, String> {
            $(
                if name == stringify!($name) {
                    let expected = count!($($arg)*);
                    if args.len() != expected {
                        return Err(format!("error: {} expects {} argument(s), got {}", name, expected, args.len()));
                    }
                    let mut it = args.iter();
                    let _ = &mut it; // commands without parameters never call next()
                    $(
                        let raw = it.next().unwrap();
                        let $arg: $ty = raw.parse().map_err(|_| format!("error: bad argument {raw}"))?;
                    )*
                    return std::panic::catch_unwind(move || -> i64 { $body })
                        .map_err(|_| "error: overflow".to_string());
                }
            )*
            Err(format!("error: unknown command {name}"))
        }
    };
}

commands! {
    add(a: i64, b: i64) => a + b;
    sub(a: i64, b: i64) => a - b;
    neg(a: i64) => -a;
    avg3(a: i64, b: i64, c: i64) => (a + b + c) / 3;
    answer() => 42;
}

fn main() {
    std::panic::set_hook(Box::new(|_| {}));
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.is_empty() {
            continue;
        }
        match dispatch(parts[0], &parts[1..]) {
            Ok(v) => println!("{v}"),
            Err(e) => println!("{e}"),
        }
    }
    println!("commands: {}", NAMES.join(" "));
}
```

```hint
Count the parameters at compile time with a helper macro: `count!()` is 0 and `count!($head $($tail)*)` is
`1 + count!($($tail)*)`.
```

```hint
Inside the repetition for one command, a nested `$( ... )*` over its parameters can declare
`let $arg: $ty = ...;` for each one. The identifiers come from the caller, so the body expression can use
them.
```

```hint
Generate an `if name == stringify!($name) { ... return ...; }` block per command, then a final
`Err(unknown)`.
```

```stdin
add 2 3
neg 7
answer
avg3 1 2 4
mul 2 3
```

```expected
5
-7
42
2
error: unknown command mul
commands: add sub neg avg3 answer
```

```stdin
add 1
answer 5
sub 10 x
sub y 1

add 9223372036854775807 1
neg -9223372036854775808
```

```expected
error: add expects 2 argument(s), got 1
error: answer expects 0 argument(s), got 1
error: bad argument x
error: bad argument y
error: overflow
error: overflow
commands: add sub neg avg3 answer
```

```stdin
avg3 -9 -9 -10
sub -9223372036854775808 1
add -4 4
```

```expected hidden
-9
error: overflow
0
commands: add sub neg avg3 answer
```

```checks
must macro_rules!\s*commands :: Define the commands! macro.
must fn\s+dispatch|dispatch :: The macro generates dispatch.
must catch_unwind :: Turn overflow panics into an error with catch_unwind.
```
:::
