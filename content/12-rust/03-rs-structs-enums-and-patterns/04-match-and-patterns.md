---
title: match and Patterns
summary: match versus switch and std::visit (no fallthrough, any type, exhaustive), every kind of pattern - literals, alternatives, ranges, bindings with @, guards, tuples, structs, nested enums, slices and references - the catch-all binding pitfall, refutable versus irrefutable patterns, if let, let else, while let and matches!.
---

`match` looks like `switch`, but it's a different tool: it compares a value against a list of **patterns**,
which can test and take apart the value at the same time, and the compiler checks that the patterns cover every
possible value.

## match vs switch

:::compare Grouping cases
```cpp
#include <iostream>

const char* kind(int day) {
    const char* result = "invalid";
    switch (day) {
        case 6:
        case 7:
            result = "weekend";
            break;
        case 1: case 2: case 3: case 4:
            result = "weekday";
            // forgot break: falls through into the Friday case
        case 5:
            result = "friday";
            break;
    }
    return result;
}

int main() {
    std::cout << kind(2) << ' ' << kind(5) << ' ' << kind(7) << ' ' << kind(9) << '\n';
    // prints: friday friday weekend invalid
}
```

```rust run
fn kind(day: u32) -> &'static str {
    match day {
        6 | 7 => "weekend",
        1..=4 => "weekday",
        5 => "friday",
        _ => "invalid",
    }
}

fn main() {
    println!("{} {} {} {}", kind(2), kind(5), kind(7), kind(9));
}
```

```output
weekday friday weekend invalid
```
:::

The C++ program has a classic bug: a missing `break` makes Monday to Thursday fall through into Friday, so it
prints `friday friday weekend invalid`. GCC's `-Wimplicit-fallthrough` (part of `-Wextra`) does warn here, but
fallthrough is legal, a `[[fallthrough]];` or the right comment silences the warning, and plenty of codebases
build without `-Wextra`. `match` has no fallthrough at all; each arm is separate, and several values share an
arm with `|` or a range.

Other differences:

- `match` works on any type with patterns: integers, `char`, `bool`, `&str`, tuples, structs, enums, slices.
  `switch` only takes integers and enums.
- Every arm is an **expression**, and the `match` evaluates to the chosen arm's value.
- Arms are tried **in order**; the first match wins.
- It must be **exhaustive**: here `_` covers all the other `u32` values. Remove it and the compiler says
  `error[E0004]: non-exhaustive patterns: '0_u32' and '8_u32..=u32::MAX' not covered`.

:::compare Matching on strings
```cpp run
#include <iostream>
#include <string>

int priority(const std::string& level) {
    if (level == "error" || level == "fatal") return 3;
    if (level == "warn") return 2;
    if (level == "info") return 1;
    return 0;
}

int main() {
    std::cout << priority("fatal") << priority("info") << priority("debug") << '\n';
}
```

```output
310
```

```rust run
fn priority(level: &str) -> u8 {
    match level {
        "error" | "fatal" => 3,
        "warn" => 2,
        "info" => 1,
        _ => 0,
    }
}

fn main() {
    println!("{}{}{}", priority("fatal"), priority("info"), priority("debug"));
}
```

```output
310
```
:::

## The pattern catalog

Patterns can appear in `match` arms, `let`, `if let`, `while let`, `for` and function parameters. Every form:

```rust run
#[derive(Debug)]
enum Shape {
    Circle { r: u32 },
    Rect { w: u32, h: u32 },
}

fn describe(value: (i32, char)) -> String {
    match value {
        (0, _) => "zero, any char".to_string(),               // literal + wildcard
        (1 | 2, c) => format!("one or two, char {c}"),       // alternatives, binding
        (n @ 3..=9, 'a'..='z') => format!("{n} lowercase"),  // range, @ binding
        (n, c) if n < 0 => format!("negative {n} with {c}"), // guard
        (n, _) => format!("other {n}"),                       // catch-all binding
    }
}

fn main() {
    for v in [(0, 'x'), (2, 'y'), (5, 'q'), (5, 'Q'), (-4, '!')] {
        println!("{}", describe(v));
    }

    let shapes = [Shape::Circle { r: 0 }, Shape::Rect { w: 4, h: 4 }, Shape::Rect { w: 2, h: 9 }];
    for s in &shapes {
        let text = match s {
            Shape::Circle { r: 0 } => "a dot".to_string(),           // nested literal
            Shape::Circle { r } => format!("circle {r}"),
            Shape::Rect { w, h } if w == h => format!("square {w}"),  // guard using bindings
            Shape::Rect { w, .. } => format!("rect, width {w}"),      // `..` ignores the rest
        };
        println!("{text}");
    }

    let v = [1, 2, 3, 4, 5];
    match v.as_slice() {
        [] => println!("empty"),
        [only] => println!("one: {only}"),
        [first, .., last] => println!("first {first}, last {last}"), // slice pattern
    }
    if let [head, rest @ ..] = &v[..] {
        println!("head {head}, {} more", rest.len());
    }
}
```

```output
zero, any char
one or two, char y
5 lowercase
other 5
negative -4 with !
a dot
square 4
rect, width 2
first 1, last 5
head 1, 4 more
```

| Pattern | Matches | Example |
| --- | --- | --- |
| literal | an equal value | `0`, `'a'`, `"quit"`, `true` |
| `_` | anything, binds nothing | `(_, 0)` |
| `name` | anything, binds it | `n` |
| `a \| b` | either | `6 \| 7` |
| `lo..=hi` | an inclusive range of integers or chars | `'0'..='9'` |
| `name @ pat` | `pat`, and binds the whole value | `n @ 1..=9` |
| `pat if cond` | `pat` and the guard expression is true (match arms only) | `x if x % 2 == 0` |
| tuple / struct / enum | the shape, recursively | `Point { x: 0, y }`, `Some((a, b))` |
| `..` | the remaining fields or elements | `Rect { w, .. }`, `[first, ..]` |
| `&pat` | through a reference | `&(a, b)` |

**Guards and `|`:** in `4 | 5 if cond`, the guard applies to **both** alternatives. Guards aren't considered for
exhaustiveness: the compiler assumes a guarded arm might not match, so you still need an arm that covers the
rest.

## Matching references: binding modes

When you match on a reference (`match s` where `s: &Shape`), you don't write `&Shape::Circle { r }`. The compiler
sees the reference and makes the bindings references too: `r` is `&u32`. That's why the examples above work on
`&shapes` without moving anything out. Matching on an owned value binds by value and **moves** non-`Copy` fields
into the bindings:

```rust run
fn main() {
    let pair = (String::from("key"), 42);
    match &pair {
        (k, v) => println!("{k} {v}"), // k: &String, v: &i32: pair is untouched
    }
    let (k, v) = pair;                 // moves the String out of pair into k
    println!("{k} {v}");
}
```

```output
key 42
key 42
```

## Exhaustiveness vs std::visit

`std::visit` is exhaustive too, in its way: if a visitor can't be called with some alternative, compilation
fails. But it fails with a template error, and a generic lambda (`[](const auto&) {}`) silently accepts
everything. `match` reports the missing pattern by name, it works for nested patterns (`Some(Shape::Rect { .. })`
inside an `Option`), and integer ranges count too:

```rust compile-error
fn grade(score: u8) -> char {
    match score { // error[E0004]: non-exhaustive patterns: `101_u8..=u8::MAX` not covered
        90..=100 => 'A',
        70..=89 => 'B',
        0..=69 => 'C',
    }
}

fn main() {
    println!("{}", grade(95));
}
```

The compiler noticed that a `u8` can be 101 to 255. Adding `_ => '?'` (or validating earlier and making the
type tighter) fixes it.

## The catch-all binding pitfall

A bare name in a pattern is a **new binding** that matches anything. It is never compared with a variable of the
same name:

```rust run warns
fn main() {
    let expected = 5;
    let x = 7;
    match x {
        expected => println!("matched {expected}"), // binds x to a NEW `expected`
        _ => println!("no match"),                   // warning: unreachable pattern
    }
}
```

```output
matched 7
```

The compiler warns (`unreachable pattern`, and `irrefutable pattern` notes), which is one more reason to treat
warnings as errors. To compare with a variable, use a guard: `v if v == expected =>`. Constants (`const`) and
enum variants **are** compared, because their names resolve to values, which is why a misspelled variant name
(with `use Enum::*`) turns into a catch-all. Upper-case names for constants and variants make the difference
visible.

## Refutable patterns, if let and let else

A pattern that can fail (like `Some(x)`) is **refutable**; one that always matches (`(a, b)` for a tuple, `x`) is
**irrefutable**. `let` needs an irrefutable pattern:

```rust compile-error
fn main() {
    let maybe: Option<i32> = Some(3);
    let Some(x) = maybe; // error[E0005]: refutable pattern in local binding
    println!("{x}");
}
```

For refutable patterns there are three forms:

```rust run
fn parse_kv(line: &str) -> Option<(String, i32)> {
    // let else: bind on success, otherwise the else block must leave (return, break, continue, panic)
    let Some((key, value)) = line.split_once('=') else {
        return None;
    };
    let Ok(n) = value.trim().parse::<i32>() else {
        return None;
    };
    Some((key.trim().to_string(), n))
}

fn main() {
    // if let ... else
    if let Some((k, v)) = parse_kv("width = 80") {
        println!("{k} -> {v}");
    } else {
        println!("bad line");
    }

    // while let: loop as long as the pattern matches
    let mut stack = vec![1, 2, 3];
    while let Some(top) = stack.pop() {
        print!("{top} ");
    }
    println!();

    // matches!: a pattern test as a bool
    let c = 'q';
    println!("{} {:?}", matches!(c, 'a'..='z' | '_'), parse_kv("oops"));
}
```

```output
width -> 80
3 2 1 
true None
```

`let else` (stable since Rust 1.65) is the shape of C++'s early-return validation:

```cpp
auto pos = line.find('=');
if (pos == std::string::npos) return std::nullopt;
// ... continue with pos, now known to be valid
```

except that the bindings (`key`, `value`) only exist on the success path, so there's no `npos` to forget to check.

:::quiz
What does this print?

```rust
fn main() {
    let n = 4;
    let s = match n {
        x @ 1..=3 => format!("small {x}"),
        4 | 5 if n % 2 == 1 => "odd mid".to_string(),
        x if x > 3 => format!("big {x}"),
        _ => "other".to_string(),
    };
    println!("{s}");
}
```

- [ ] `small 4`
- [ ] `odd mid`
- [x] `big 4`
- [ ] `other`

4 isn't in `1..=3`. It matches `4 | 5`, but the guard `n % 2 == 1` is false, so that arm is skipped (the guard
covers both alternatives). The next arm binds `x = 4` and its guard holds.
:::

:::quiz
Which C++ `switch` problems can't happen with `match`?

- [x] Accidental fallthrough into the next case
- [x] A missing case for a newly added enumerator compiling silently (with `default:` present)
- [ ] Two arms that overlap
- [x] Switching on a `std::string` being impossible

There is no fallthrough, matching on `&str` is allowed, and adding a variant breaks every `match` that doesn't
handle it... unless it has a `_` arm, which is the Rust version of `default:`. Overlapping arms are allowed (the
first one wins); a completely unreachable arm only gets a warning.
:::

:::exercise Classify points {easy}
For each input line `X Y` (two integers), print where the point is, using **one** `match` on the tuple `(x, y)`:

- `origin` for (0, 0);
- `x-axis` if only `y` is 0, `y-axis` if only `x` is 0;
- `diagonal` if `x == y`, `anti-diagonal` if `x == -y`;
- otherwise `quadrant N` (1: x>0,y>0; 2: x<0,y>0; 3: x<0,y<0; 4: x>0,y<0).

The first rule that applies wins.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let v: Vec<i64> = line.split_whitespace().map(|w| w.parse().unwrap()).collect();
        let (x, y) = (v[0], v[1]);
        println!("{x} {y}");
    }
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let v: Vec<i64> = line.split_whitespace().map(|w| w.parse().unwrap()).collect();
        let (x, y) = (v[0], v[1]);
        let place = match (x, y) {
            (0, 0) => "origin".to_string(),
            (_, 0) => "x-axis".to_string(),
            (0, _) => "y-axis".to_string(),
            (x, y) if x == y => "diagonal".to_string(),
            (x, y) if x == -y => "anti-diagonal".to_string(),
            (1.., 1..) => "quadrant 1".to_string(),
            (..0, 1..) => "quadrant 2".to_string(),
            (..0, ..0) => "quadrant 3".to_string(),
            (_, _) => "quadrant 4".to_string(),
        };
        println!("{place}");
    }
}
```

```hint
Order the arms from most to least specific. `(x, y) if x == y` binds and tests in one arm.
```

```hint
Half-open range patterns work too: `1..` means "1 or more", `..0` means "less than 0".
```

```stdin
0 0
5 0
0 -2
3 3
```

```expected
origin
x-axis
y-axis
diagonal
```

```stdin
-4 4
2 7
-1 6
-3 -8
9 -1
```

```expected hidden
anti-diagonal
quadrant 1
quadrant 2
quadrant 3
quadrant 4
```

```checks
must match\s*\(\s*x\s*,\s*y\s*\) :: Use one match on the tuple (x, y).
```
:::

:::exercise Port the status classifier {medium}
Port this C++ function to a single Rust `match` using ranges, `|` and `@` bindings instead of a chain of
`case` labels and `if`s.

```cpp
#include <iostream>
#include <string>

std::string classify(int code) {
    switch (code) {
        case 200: return "ok";
        case 201: case 202: case 204: return "ok (no body or created)";
        case 301: case 302: case 307: case 308: return "redirect";
        case 404: return "not found";
        case 429: return "slow down";
        default:
            if (code >= 400 && code <= 499) return "client error " + std::to_string(code);
            if (code >= 500 && code <= 599) return "server error " + std::to_string(code);
            if (code >= 100 && code <= 599) return "other " + std::to_string(code);
            return "invalid";
    }
}

int main() {
    int code;
    while (std::cin >> code) std::cout << code << ": " << classify(code) << '\n';
}
```

```rust starter
use std::io::Read;

fn classify(code: i32) -> String {
    let _ = code;
    String::from("invalid")
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for w in input.split_whitespace() {
        let code: i32 = w.parse().unwrap();
        println!("{code}: {}", classify(code));
    }
}
```

```rust solution
use std::io::Read;

fn classify(code: i32) -> String {
    match code {
        200 => "ok".to_string(),
        201 | 202 | 204 => "ok (no body or created)".to_string(),
        301 | 302 | 307 | 308 => "redirect".to_string(),
        404 => "not found".to_string(),
        429 => "slow down".to_string(),
        c @ 400..=499 => format!("client error {c}"),
        c @ 500..=599 => format!("server error {c}"),
        c @ 100..=599 => format!("other {c}"),
        _ => "invalid".to_string(),
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for w in input.split_whitespace() {
        let code: i32 = w.parse().unwrap();
        println!("{code}: {}", classify(code));
    }
}
```

```hint
Specific values first, then ranges: arms are tried in order. `c @ 400..=499` matches the range and binds the code.
```

```stdin
200 204 308 404 418
```

```expected
200: ok
204: ok (no body or created)
308: redirect
404: not found
418: client error 418
```

```stdin
429 503 101 304 600 -1 99
```

```expected hidden
429: slow down
503: server error 503
101: other 101
304: other 304
600: invalid
-1: invalid
99: invalid
```

```checks
must @\s*\d+\s*\.\.= :: Bind ranges with @.
mustnot \bif\b :: One match with patterns, no ifs.
```
:::

:::exercise Adventure command parser {medium}
Parse text-adventure commands by matching on a **slice of words** (`words.as_slice()`), and keep a little state.

Commands (words separated by spaces):

| Input | Effect | Output |
| --- | --- | --- |
| `go DIR` where DIR is `north`, `south`, `east` or `west` | move | `you go DIR` |
| `go X` (anything else) | | `you can't go X` |
| `take ITEM` | add `ITEM` to the inventory | `taken: ITEM` |
| `take ITEM from PLACE` | same | `taken: ITEM (from PLACE)` |
| `drop ITEM` | remove the first `ITEM` from the inventory, if there | `dropped: ITEM` or `you have no ITEM` |
| `inventory` or `i` | | `inventory: A, B` in pickup order, or `inventory: empty` |
| empty line | | nothing |
| anything else whose first word is `W` | | `unknown verb W` (or `huh?` if the line has the right verb but wrong word count) |

"Right verb but wrong word count" means the first word is `go`, `take`, `drop`, `inventory` or `i`, but no row
above matched.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        if words.len() == 2 && words[0] == "go" {
            println!("you go {}", words[1]);
        }
    }
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut inventory: Vec<String> = Vec::new();
    for line in input.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        match words.as_slice() {
            [] => {}
            ["go", dir @ ("north" | "south" | "east" | "west")] => println!("you go {dir}"),
            ["go", other] => println!("you can't go {other}"),
            ["take", item] => {
                inventory.push(item.to_string());
                println!("taken: {item}");
            }
            ["take", item, "from", place] => {
                inventory.push(item.to_string());
                println!("taken: {item} (from {place})");
            }
            ["drop", item] => match inventory.iter().position(|i| i == item) {
                Some(pos) => {
                    inventory.remove(pos);
                    println!("dropped: {item}");
                }
                None => println!("you have no {item}"),
            },
            ["inventory" | "i"] => {
                if inventory.is_empty() {
                    println!("inventory: empty");
                } else {
                    println!("inventory: {}", inventory.join(", "));
                }
            }
            ["go" | "take" | "drop" | "inventory" | "i", ..] => println!("huh?"),
            [verb, ..] => println!("unknown verb {verb}"),
        }
    }
}
```

```hint
`match words.as_slice() { ["go", dir] => ..., [verb, ..] => ..., [] => ... }`: string literals in slice
patterns compare the words, names bind them.
```

```hint
`dir @ ("north" | "south" | "east" | "west")` binds the word only if it's one of the four.
```

```stdin
go north
take lamp
take key from chest
i
drop lamp
inventory
```

```expected
you go north
taken: lamp
taken: key (from chest)
inventory: lamp, key
dropped: lamp
inventory: key
```

```stdin
inventory
go up
drop sword
dance wildly

take
go north now
```

```expected hidden
inventory: empty
you can't go up
you have no sword
unknown verb dance
huh?
huh?
```

```checks
must as_slice\(\) :: Match on words.as_slice().
```
:::
