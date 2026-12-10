---
title: Slices, String and &str
summary: String versus &str versus std::string and std::string_view, why &str is the right parameter type, a string_view that can't dangle, UTF-8 strings that can't be indexed by integer, byte ranges and char boundaries, building strings, and &[T] and &mut [T] slices versus std::span.
---

## Two string types

C++17 gave you two string types: `std::string` owns its characters, `std::string_view` borrows them.
Rust has the same split, built into the language from the start:

| Rust | C++ | What it is |
| --- | --- | --- |
| `String` | `std::string` | owned, growable, heap-allocated text |
| `&str` | `std::string_view` | a borrowed view: pointer + length into someone else's text |
| `"literal"` (type `&'static str`) | `"literal"` (type `const char[N]`) | text baked into the binary |

Two differences matter. First, Rust strings are always **valid UTF-8**, both `String` and `&str`; C++ strings
are bytes in an unspecified encoding. Second, a `&str` is a **reference**, so the borrow checker guarantees it
never outlives the text it points to. A `std::string_view` is just a pointer and a length, with no such
guarantee.

## The string_view that can't dangle

:::compare A view of a temporary
```cpp
#include <iostream>
#include <string>
#include <string_view>

std::string make_name() { return "temporary"; }

int main() {
    std::string_view v = make_name(); // the std::string dies at the semicolon
    std::cout << v << '\n';           // undefined behavior: reads freed memory
}
```

```rust compile-error
fn make_name() -> String {
    String::from("temporary")
}

fn main() {
    let v: &str = make_name().as_str(); // error[E0716]: temporary value dropped while borrowed
    println!("{v}");
}
```
:::

The C++ program compiles cleanly (recent GCC versions sometimes warn with `-Wdangling-reference`, but not
reliably) and reads freed memory. Rust sees that the `String` returned by `make_name()` is a temporary dropped
at the end of the statement, while `v` is used afterwards. The fix is to keep the owner alive:
`let owned = make_name(); let v = owned.as_str();`.

## Take &str, not &String

A function that only reads text should take `&str`. A `&String` converts to `&str` automatically (this is
called **deref coercion**), and so do string literals, so one signature accepts everything:

:::compare A read-only string parameter
```cpp run
#include <iostream>
#include <string>
#include <string_view>

std::size_t count_spaces(std::string_view s) {
    std::size_t n = 0;
    for (char c : s) n += (c == ' ');
    return n;
}

int main() {
    std::string owned = "a b c";
    std::cout << count_spaces(owned) << ' ' << count_spaces("x y") << '\n';
    std::cout << count_spaces(std::string_view(owned).substr(1)) << '\n';
}
```

```output
2 1
2
```

```rust run
fn count_spaces(s: &str) -> usize {
    s.chars().filter(|&c| c == ' ').count()
}

fn main() {
    let owned = String::from("a b c");
    println!("{} {}", count_spaces(&owned), count_spaces("x y"));
    println!("{}", count_spaces(&owned[1..]));
}
```

```output
2 1
2
```
:::

`&String` as a parameter type is the Rust equivalent of `const std::string&`: it forces callers to have a
`String`. Clippy, the Rust linter, flags it. The same goes for `&Vec<T>` vs `&[T]`, below.

## Strings are UTF-8, so no integer indexing

:::compare The first "character"
```cpp run
#include <iostream>
#include <string>

int main() {
    std::string s = "héllo";
    std::cout << s.size() << '\n';                  // bytes
    std::cout << static_cast<int>(s[1]) << '\n';    // half of the 'é'
}
```

```output
6
-61
```

```rust compile-error
fn main() {
    let s = String::from("héllo");
    println!("{}", s.len());
    println!("{}", s[1]); // error[E0277]: the type `str` cannot be indexed by `{integer}`
}
```
:::

`é` takes two bytes in UTF-8, so the string has 5 characters and 6 bytes. C++ happily returns one byte of a
two-byte character (and `char` is signed here, hence `-61`). Rust refuses `s[i]` entirely, because there's no
single right answer (byte? character? grapheme?) and no O(1) way to find the i-th character. You say which one
you mean:

```rust run
fn main() {
    let s = "héllo";
    println!("{} bytes, {} chars", s.len(), s.chars().count());
    println!("{:?}", s.chars().nth(1));       // Some('é'): O(n) walk
    println!("{}", s.as_bytes()[1]);           // the raw byte, as u8
    for (i, c) in s.char_indices().take(3) {
        print!("{i}:{c} ");                    // byte offset of each char
    }
    println!();
    println!("{}", &s[0..3]);                  // a byte range: "hé"
}
```

```output
6 bytes, 5 chars
Some('é')
195
0:h 1:é 3:l 
hé
```

Slicing a `&str` with a byte range works, but the range must fall on **character boundaries**: `&s[0..2]`
would cut `é` in half and **panics** with `byte index 2 is not a char boundary`. A C++ `substr` would happily
produce invalid UTF-8.

## Working with &str

The methods you'll use constantly, all on `&str` (and so on `String` too):

| Method | Returns | C++ |
| --- | --- | --- |
| `s.len()`, `s.is_empty()` | byte length | `size()`, `empty()` |
| `s.chars()`, `s.bytes()`, `s.char_indices()` | iterators | (no UTF-8 support) |
| `s.split(',')`, `s.split_whitespace()`, `s.lines()` | iterators of `&str` | manual loops, C++20 `views::split` |
| `s.trim()`, `s.trim_start()`, `s.trim_end()` | `&str` (no copy) | manual |
| `s.find("x")` | `Option<usize>` (byte offset) | `find`, with `npos` |
| `s.starts_with("x")`, `s.ends_with`, `s.contains` | `bool` | C++20 `starts_with`, C++23 `contains` |
| `s.strip_prefix("x")` | `Option<&str>`: the rest, if it matched | manual |
| `s.to_uppercase()`, `s.replace("a", "b")` | a new `String` | manual / `<algorithm>` |
| `s.parse::<T>()` | `Result<T, _>` | `from_chars` |

Note how many return `&str`: `trim`, `split` and friends hand back **views into the original**, without
allocating, exactly like `std::string_view::substr`. The borrow checker makes sure the original outlives them.

## Building strings

```rust run
fn main() {
    let mut s = String::with_capacity(16); // like reserve(16)
    s.push_str("hello");
    s.push(',');
    s += " world";                    // += takes a &str
    let t = s + "!";                  // + takes ownership of s and reuses its buffer
    let name = "Rust";
    let u = format!("{t} from {name}");
    println!("{u}");
    let owned: String = "literal".to_string(); // &str -> String (allocates)
    let view: &str = &owned;                    // String -> &str (free)
    println!("{view} {}", owned.len());
}
```

```output
hello, world! from Rust
literal 7
```

`s + "!"` **moves** `s`: the `+` operator takes the left `String` by value, appends to its buffer and returns
it. After that, `s` is gone (C++'s `operator+` copies instead). For anything non-trivial, `format!` is clearer.

Converting `&str` to `String` (`.to_string()`, `String::from`, `.to_owned()`) allocates and copies; converting
`String` to `&str` (`&s`, `s.as_str()`) is free.

## Slices: &[T] and std::span

A `&str` is a special case of a **slice**: a borrowed view of a contiguous sequence. For any element type,
`&[T]` is the read-only view and `&mut [T]` the writable one, like C++20's `std::span<const T>` and
`std::span<T>`:

:::compare A function over part of an array
```cpp run
#include <iostream>
#include <span>
#include <vector>

long sum(std::span<const long> xs) {
    long total = 0;
    for (long x : xs) total += x;
    return total;
}

int main() {
    std::vector<long> v{1, 2, 3, 4, 5};
    long arr[] = {10, 20};
    std::cout << sum(v) << ' ' << sum(arr) << ' ' << sum(std::span(v).subspan(1, 3)) << '\n';
}
```

```output
15 30 9
```

```rust run
fn sum(xs: &[i64]) -> i64 {
    let mut total = 0;
    for x in xs {
        total += x;
    }
    total
}

fn main() {
    let v = vec![1, 2, 3, 4, 5];
    let arr = [10, 20];
    println!("{} {} {}", sum(&v), sum(&arr), sum(&v[1..4]));
}
```

```output
15 30 9
```
:::

Range syntax builds slices: `&v[1..4]`, `&v[..2]` (from the start), `&v[2..]` (to the end), `&v[..]` (all).
An out-of-range slice panics; a `subspan` past the end is undefined behavior. And, as with `&str`, a slice
can't outlive the vector it views, and the vector can't be modified (no `push`) while the slice is alive.

Slices come with a large toolbox: `len`, `is_empty`, `first`, `last`, `get(i)`, `contains`, `iter`,
`split_at(mid)`, `windows(k)` (overlapping sub-slices), `chunks(k)`, `binary_search`, `starts_with`, and on
`&mut [T]`, `sort`, `sort_unstable`, `reverse`, `swap`, `fill`, `rotate_left`:

```rust run
fn main() {
    let mut v = vec![5, 3, 8, 1, 9, 2];
    v[2..].sort();                    // sort only the tail, through a &mut [i32]
    println!("{:?}", v);
    for w in v.windows(3) {
        print!("{} ", w.iter().sum::<i32>());
    }
    println!();
    let (left, right) = v.split_at(2);
    println!("{:?} | {:?}", left, right);
    println!("{:?} {:?}", v.first(), v.get(10));
}
```

```output
[5, 3, 1, 2, 8, 9]
9 6 11 19 
[5, 3] | [1, 2, 8, 9]
Some(5) None
```

:::quiz
Which C++ bug does Rust's error E0716 ("temporary value dropped while borrowed") prevent here?

```rust
let v: &str = String::from("abc").as_str();
println!("{v}");
```

- [ ] Iterator invalidation
- [x] A `std::string_view` pointing into a destroyed temporary `std::string`
- [ ] Reading an uninitialized variable
- [ ] Integer overflow in the length

`std::string_view v = std::string("abc");` compiles in C++ and dangles at the end of the statement.
:::

:::quiz
`let s = "añb";` (`ñ` is 2 bytes in UTF-8). Which expressions panic or fail to compile?

- [ ] `s.len()`
- [x] `&s[0..2]`
- [ ] `&s[0..3]`
- [x] `s[1]`
- [ ] `s.chars().nth(1)`

`s[1]` doesn't compile (no integer indexing on `str`). `&s[0..2]` compiles but panics at run time, because byte
2 is in the middle of `ñ`. `&s[0..3]` is `"añ"`, `s.len()` is 4, and `s.chars().nth(1)` is `Some('ñ')`.
:::

:::exercise Port the word stats {easy}
Port this C++ program, which uses `std::string_view` to avoid copying. Use `&str` parameters, and make
`longest_word` return a `&str` that borrows from its argument (no `String` needed).

```cpp
#include <iostream>
#include <iterator>
#include <sstream>
#include <string>
#include <string_view>

std::size_t count_long(std::string_view text, std::size_t min_len) {
    std::size_t n = 0, run = 0;
    for (char c : std::string(text) + ' ') {
        if (c == ' ' || c == '\n') { n += run >= min_len; run = 0; }
        else ++run;
    }
    return n;
}

std::string_view longest_word(std::string_view text) {
    std::string_view best;
    std::size_t start = 0;
    while (start < text.size()) {
        std::size_t end = text.find_first_of(" \n", start);
        if (end == std::string_view::npos) end = text.size();
        if (end - start > best.size()) best = text.substr(start, end - start);
        start = end + 1;
    }
    return best;
}

int main() {
    std::size_t min_len;
    std::cin >> min_len;
    std::cin.ignore();
    std::string text{std::istreambuf_iterator<char>(std::cin), {}};
    std::cout << count_long(text, min_len) << " long words\n";
    std::cout << "longest: " << longest_word(text) << '\n';
}
```

**Input:** `min_len` on the first line, then ASCII text with words separated by spaces and newlines.
**Output:** `N long words` (words with at least `min_len` characters), then `longest: WORD` (the first of the
longest words; empty if there are no words).

```rust starter
use std::io::Read;

fn count_long(text: &str, min_len: usize) -> usize {
    let _ = (text, min_len);
    0
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let (first, text) = input.split_once('\n').unwrap_or((input.as_str(), ""));
    let min_len: usize = first.trim().parse().unwrap();
    println!("{} long words", count_long(text, min_len));
}
```

```rust solution
use std::io::Read;

fn count_long(text: &str, min_len: usize) -> usize {
    let mut n = 0;
    for w in text.split_whitespace() {
        if w.len() >= min_len {
            n += 1;
        }
    }
    n
}

fn longest_word(text: &str) -> &str {
    let mut best = "";
    for w in text.split_whitespace() {
        if w.len() > best.len() {
            best = w;
        }
    }
    best
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let (first, text) = input.split_once('\n').unwrap_or((input.as_str(), ""));
    let min_len: usize = first.trim().parse().unwrap();
    println!("{} long words", count_long(text, min_len));
    println!("longest: {}", longest_word(text));
}
```

```hint
`text.split_whitespace()` yields each word as a `&str` slice of `text`. No allocation, just like `substr` on a
`string_view`.
```

```hint
`fn longest_word(text: &str) -> &str` compiles without any lifetime annotations: with one reference
parameter, the compiler assumes the result borrows from it. Start with `let mut best = "";`.
```

```stdin
5
the borrow checker
is your friend
```

```expected
3 long words
longest: checker
```

```stdin
3
a bb cc
```

```expected hidden
0 long words
longest: bb
```

```stdin
1
```

```expected hidden
0 long words
longest:
```

```checks
must fn\s+longest_word\s*\(\s*text\s*:\s*&str\s*\)\s*->\s*&str :: longest_word should take and return &str.
mustnot String\s*\{|->\s*String :: No owned Strings needed: return a slice of the input.
```
:::

:::exercise Reverse each word {medium}
For each line of input, reverse the **characters** of every word (words are separated by whitespace) and print
the words separated by single spaces. The text may contain any Unicode characters, so reversing bytes would
corrupt it.

```rust starter
use std::io::Read;

fn reverse_word(w: &str) -> String {
    let mut bytes = w.as_bytes().to_vec();
    bytes.reverse();
    String::from_utf8_lossy(&bytes).to_string()
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let words: Vec<String> = line.split_whitespace().map(reverse_word).collect();
        println!("{}", words.join(" "));
    }
}
```

```rust solution
use std::io::Read;

fn reverse_word(w: &str) -> String {
    w.chars().rev().collect()
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let words: Vec<String> = line.split_whitespace().map(reverse_word).collect();
        println!("{}", words.join(" "));
    }
}
```

```hint
`w.chars().rev()` iterates the characters backwards; `.collect::<String>()` (or `collect()` with a `String`
return type) builds a `String` from them. Or push each `char` onto a `String` in a loop.
```

```stdin
hello world
Rust  is   fun
```

```expected
olleh dlrow
tsuR si nuf
```

```stdin
café über
crab 🦀rs
```

```expected hidden
éfac rebü
barc sr🦀
```

```checks
must \.chars\(\) :: Reverse characters with .chars(), not bytes.
```
:::

:::exercise Best window {medium}
Write `fn best_window(v: &[i64], k: usize) -> Option<(usize, i64)>` that returns the start index and sum of
the length-`k` window (contiguous sub-slice) with the largest sum, choosing the **first** one on ties. It
returns `None` if `k` is 0 or larger than `v.len()`.

**Input:** `k`, then the numbers. **Output:** `start S sum X window [..]` (the window printed with `{:?}`),
or `no window`.

```rust starter
use std::io::Read;

fn best_window(v: &[i64], k: usize) -> Option<(usize, i64)> {
    let _ = (v, k);
    None
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let k = nums[0] as usize;
    let v = &nums[1..];
    match best_window(v, k) {
        Some((start, sum)) => println!("start {start} sum {sum} window {:?}", &v[start..start + k]),
        None => println!("no window"),
    }
}
```

```rust solution
use std::io::Read;

fn best_window(v: &[i64], k: usize) -> Option<(usize, i64)> {
    if k == 0 || k > v.len() {
        return None;
    }
    let mut best: Option<(usize, i64)> = None;
    for (i, w) in v.windows(k).enumerate() {
        let s: i64 = w.iter().sum();
        match best {
            Some((_, b)) if b >= s => {}
            _ => best = Some((i, s)),
        }
    }
    best
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i64> = input.split_whitespace().map(|w| w.parse().unwrap()).collect();
    let k = nums[0] as usize;
    let v = &nums[1..];
    match best_window(v, k) {
        Some((start, sum)) => println!("start {start} sum {sum} window {:?}", &v[start..start + k]),
        None => println!("no window"),
    }
}
```

```hint
`v.windows(k)` yields every length-`k` sub-slice as a `&[i64]`, in order; `.enumerate()` adds the start index.
`w.iter().sum::<i64>()` adds one up.
```

```hint
For ties, only replace the best when the new sum is **strictly** greater.
```

```stdin
2
1 5 2 6 -1
```

```expected
start 2 sum 8 window [2, 6]
```

```stdin
3
4 4 4 4
```

```expected hidden
start 0 sum 12 window [4, 4, 4]
```

```stdin
4
1 2 3
```

```expected hidden
no window
```

```stdin
1
-3 -1 -2
```

```expected hidden
start 1 sum -1 window [-1]
```

```checks
must &\[i64\] :: Take the numbers as a slice, &[i64].
must \.windows\( :: Use slice::windows.
```
:::
