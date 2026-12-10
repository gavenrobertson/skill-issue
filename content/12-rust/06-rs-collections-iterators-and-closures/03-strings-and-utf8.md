---
title: Strings, chars and UTF-8
summary: String, &str and char versus std::string, string_view and char, why a Rust string is always valid UTF-8, len versus chars().count(), why s[i] does not compile, slicing on char boundaries, bytes, chars and char_indices, Unicode-aware case mapping, reversing correctly, and building strings efficiently.
---

A `std::string` is a vector of bytes with no opinion about their meaning. A Rust `String` is a vector of
bytes with one **invariant: the bytes are always valid UTF-8.** Every API that creates or modifies a
`String` preserves that invariant, and that single rule explains every difference in this lesson.

| Rust | C++ | What it is |
| --- | --- | --- |
| `String` | `std::string` | owned, growable, heap-allocated text (Rust: guaranteed UTF-8) |
| `&str` | `std::string_view` | borrowed view: pointer + length in bytes |
| `char` | `char32_t` | one Unicode scalar value, **4 bytes** (not a C++ `char`!) |
| `u8` / `&[u8]` / `Vec<u8>` | `char` / `unsigned char` buffers | raw bytes, any content |

The previous modules used `String` and `&str` already; here we look at what UTF-8 changes.

## Length is in bytes

`len()` returns the number of **bytes**, exactly like `size()`. Counting characters needs a pass over the
string, because UTF-8 encodes a character in 1 to 4 bytes:

:::compare Bytes versus characters
```cpp run
#include <iostream>
#include <string>

int main() {
    std::string s = "héllo wörld"; // é and ö are 2 bytes each in UTF-8
    std::cout << s.size() << '\n';
    int chars = 0;
    for (unsigned char c : s)
        if ((c & 0xC0) != 0x80) ++chars; // count bytes that start a character
    std::cout << chars << '\n';
    std::cout << sizeof(char) << ' ' << sizeof(char32_t) << '\n';
}
```

```output
13
11
1 4
```

```rust run
fn main() {
    let s = "héllo wörld";
    println!("{}", s.len());
    println!("{}", s.chars().count());
    println!("{} {}", std::mem::size_of::<u8>(), std::mem::size_of::<char>());
}
```

```output
13
11
1 4
```
:::

"Character" here means a Unicode scalar value. What a reader perceives as one character (a *grapheme
cluster*, like an emoji with a skin-tone modifier, or `e` followed by a combining accent) can be several
`char`s. Neither standard library segments graphemes; that needs a library such as `unicode-segmentation`.

## Why s[i] does not compile

In C++, `s[1]` returns byte 1, which for `"héllo"` is the first half of `é`. Rust refuses to guess what you
mean: there's no `Index<usize>` for `str`.

```rust compile-error
fn main() {
    let s = String::from("héllo");
    let c = s[1]; // error[E0277]: the type `str` cannot be indexed by `{integer}`
    println!("{c}");
}
```

Instead you say which of the three things you want:

:::compare Getting "the character at position 1"
```cpp run
#include <iostream>
#include <string>

int main() {
    std::string s = "héllo";
    std::cout << static_cast<int>(static_cast<unsigned char>(s[1])) << '\n'; // a byte, 0xC3
    std::cout << s.substr(1, 2) << '\n';  // the 2 bytes of é: correct only because we counted
    std::cout << s.find('l') << '\n';     // byte offset
}
```

```output
195
é
3
```

```rust run
fn main() {
    let s = "héllo";
    println!("{}", s.as_bytes()[1]);          // a byte: O(1)
    println!("{:?}", s.chars().nth(1));       // a char: O(n) scan
    println!("{:?}", s.find('l'));            // byte offset, as an Option
    for (i, c) in s.char_indices().take(3) {  // byte offset of each char
        print!("{i}:{c} ");
    }
    println!();
}
```

```output
195
Some('é')
Some(3)
0:h 1:é 3:l 
```
:::

Rust makes the O(n) operation look different from the O(1) one. `s.chars().nth(i)` in a loop is quadratic,
and that's visible in the code. If you need random access by character, collect once into a `Vec<char>`.

## Slicing must land on character boundaries

Ranges of a `&str` are **byte** ranges, like `substr`. But slicing through the middle of a character would
produce invalid UTF-8, so it panics. C++ hands you the broken bytes:

:::compare Cutting a character in half
```cpp run
#include <iostream>
#include <string>

int main() {
    std::string s = "héllo";
    std::string cut = s.substr(0, 2);  // "h" + the first byte of é: invalid UTF-8
    std::cout << cut.size() << ' ' << static_cast<int>(static_cast<unsigned char>(cut[1])) << '\n';
}
```

```output
2 195
```

```rust run panics
fn main() {
    let s = "héllo";
    println!("{}", &s[0..3]); // bytes 0..3 = "hé": fine
    println!("{}", s.is_char_boundary(2));
    println!("{}", &s[0..2]); // panics: byte index 2 is not a char boundary
}
```

```output
hé
false
```
:::

Use `s.get(0..2)` for a non-panicking version (it returns `None`), and `char_indices()` or `find` to compute
valid byte offsets. Offsets returned by `find`, `char_indices`, `split_at` and friends are always on
boundaries, so slicing with them is safe.

## Reversing, and other per-character work

Operations that are "obviously" per character in C++ are really per byte, and quietly corrupt non-ASCII
text. Rust's `char`-based APIs work on scalar values:

:::compare Reverse and uppercase
```cpp run
#include <algorithm>
#include <cctype>
#include <iostream>
#include <string>

int main() {
    std::string s = "straße";
    std::string r = s;
    std::reverse(r.begin(), r.end()); // reverses bytes: the 2 bytes of ß swap places
    for (unsigned char c : r) std::cout << std::hex << static_cast<int>(c) << ' ';
    std::cout << '\n';
    std::string u = s;
    for (char& c : u) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    std::cout << u.size() << '\n';   // ß unchanged: toupper works on single bytes
}
```

```output
65 9f c3 61 72 74 73 
7
```

```rust run
fn main() {
    let s = "straße";
    let r: String = s.chars().rev().collect();
    println!("{r}");
    println!("{}", s.to_uppercase()); // ß becomes SS: the string can grow
    println!("{}", s.to_ascii_uppercase()); // ASCII only, like toupper
    let c = 'ß';
    println!("{} {} {}", c.is_alphabetic(), c.len_utf8(), c as u32);
}
```

```output
eßarts
STRASSE
STRAßE
true 2 223
```
:::

The C++ program's reversed bytes `9f c3` are not valid UTF-8 (the lead byte must come first). Rust can't
produce that: `collect::<String>()` from `char`s always encodes them correctly. Note also that
`to_uppercase` returns a new `String`, because changing case can change the length.

## Bytes when you want bytes

When the data really is ASCII or binary (DNA bases, protocol headers, hex), work with bytes explicitly:
`s.as_bytes()`, `s.bytes()`, `b'a'` byte literals and `b"..."` byte-string literals. It is just as fast as
C++ and makes the assumption visible.

```rust run
fn main() {
    let dna = "GATTACA";
    let gc = dna.bytes().filter(|&b| b == b'G' || b == b'C').count();
    println!("{gc}");
    let rev_comp: String = dna
        .bytes()
        .rev()
        .map(|b| match b {
            b'A' => 'T',
            b'T' => 'A',
            b'C' => 'G',
            _ => 'C',
        })
        .collect();
    println!("{rev_comp}");
    // From arbitrary bytes, you must check (or replace) invalid UTF-8:
    println!("{:?}", String::from_utf8(vec![104, 105]));
    println!("{}", String::from_utf8(vec![104, 0xFF]).is_err());
    println!("{}", String::from_utf8_lossy(&[104, 0xFF, 105]));
}
```

```output
2
TGTAATC
Ok("hi")
true
h�i
```

## Building strings

| Rust | C++ |
| --- | --- |
| `String::new()`, `String::with_capacity(n)` | `std::string{}`, `reserve(n)` |
| `s.push('c')`, `s.push_str("abc")` | `s.push_back('c')`, `s += "abc"` |
| `s1 + &s2` (moves `s1`, appends) | `s1 + s2` (allocates a new string) |
| `format!("{a}-{b}")` | `std::format("{}-{}", a, b)` |
| `write!(s, ...)` (with `use std::fmt::Write`) | `std::format_to(std::back_inserter(s), ...)` |
| `words.join(", ")`, `parts.concat()` | a loop, or C++23 `views::join_with` |
| `s.split(','), s.split_whitespace(), s.lines()` | `getline` loops, `views::split` |
| `s.trim()`, `strip_prefix`, `starts_with`, `replace` | hand-written, `starts_with` (C++20) |

```rust run
use std::fmt::Write;

fn main() {
    let a = String::from("tic");
    let b = String::from("tac");
    let ab = a + "-" + &b; // `a` is moved into the result and reused: one allocation can grow
    // println!("{a}");    // error[E0382]: borrow of moved value: `a`
    let mut s = String::with_capacity(32);
    for i in 1..=3 {
        write!(s, "[{i}]").unwrap();
    }
    s.push('!');
    println!("{ab} {s}");
    let csv = "  name, age ,city ";
    let fields: Vec<&str> = csv.split(',').map(str::trim).collect();
    println!("{fields:?} {}", fields.join("|"));
    println!("{:?}", "v1.2.3".strip_prefix('v').map(|r| r.replace('.', "_")));
}
```

```output
tic-tac [1][2][3]!
["name", "age", "city"] name|age|city
Some("1_2_3")
```

:::quiz
What does this print?

```rust
let s = "naïve";
println!("{} {} {:?}", s.len(), s.chars().count(), s.find('v'));
```

- [ ] `5 5 Some(3)`
- [x] `6 5 Some(4)`
- [ ] `6 6 Some(4)`
- [ ] `5 5 Some(4)`

`ï` is two bytes in UTF-8, so the string is 6 bytes and 5 chars, and `'v'` starts at byte offset 4.
`find` always returns byte offsets.
:::

:::quiz
Which of these compile **and** run without panicking for `let s = String::from("añb");`?

- [ ] `let c = s[1];`
- [x] `let c = s.chars().nth(1);`
- [ ] `let t = &s[0..2];`
- [x] `let t = s.get(0..2);`

`s[1]` doesn't compile (no integer indexing of strings). `&s[0..2]` compiles but panics, because byte 2 is in
the middle of `ñ`. `s.get(0..2)` returns `None` instead of panicking.
:::

:::exercise Unicode-aware text stats {easy}
For each line of (UTF-8) input, print its length in bytes and in chars, its Unicode uppercase form, and its
characters reversed.

**Input:** lines of text.
**Output:** per line, `bytes=B chars=C upper=U reversed=R`.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let reversed: String = line.bytes().rev().map(|b| b as char).collect();
        println!("bytes={} chars={} upper={} reversed={}", line.len(), line.len(), line.to_ascii_uppercase(), reversed);
    }
}
```

```rust solution
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let reversed: String = line.chars().rev().collect();
        println!(
            "bytes={} chars={} upper={} reversed={}",
            line.len(),
            line.chars().count(),
            line.to_uppercase(),
            reversed
        );
    }
}
```

```hint
The starter treats the text as bytes three times. `chars().count()`, `to_uppercase()` and
`chars().rev().collect::<String>()` are the char-aware versions.
```

```stdin
hello
héllo
straße
```

```expected
bytes=5 chars=5 upper=HELLO reversed=olleh
bytes=6 chars=5 upper=HÉLLO reversed=olléh
bytes=7 chars=6 upper=STRASSE reversed=eßarts
```

```stdin
日本語
a1 ñ!
```

```expected hidden
bytes=9 chars=3 upper=日本語 reversed=語本日
bytes=6 chars=5 upper=A1 Ñ! reversed=!ñ 1a
```

```checks
must chars\(\) :: Work with chars, not bytes.
```
:::

:::exercise Port the run-length encoder {medium}
This C++ run-length encoder works on bytes, so it splits multi-byte characters into separate "runs" and
corrupts them. Port it to Rust, working on **chars**, and add the decoder.

```cpp
std::string encode(const std::string& s) {
    std::string out;
    for (std::size_t i = 0; i < s.size();) {
        std::size_t j = i;
        while (j < s.size() && s[j] == s[i]) ++j;
        out += std::to_string(j - i);
        out += s[i];
        i = j;
    }
    return out;
}
```

**Input:** lines `enc TEXT` or `dec CODE`. `TEXT` contains no digits (but may contain spaces and any other
Unicode characters; it is everything after `enc `). `CODE` is a sequence of runs `COUNT CHAR` with
`COUNT >= 1`, possibly several digits long.
**Output:** the encoded or decoded string. Encoding `aaé` gives `2a1é`.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let (cmd, rest) = line.split_once(' ').unwrap_or((line, ""));
        let _ = cmd;
        println!("{rest}");
    }
}
```

```rust solution
use std::io::{self, Read};

fn encode(s: &str) -> String {
    let mut out = String::new();
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        let mut n = 1;
        while chars.peek() == Some(&c) {
            chars.next();
            n += 1;
        }
        out.push_str(&n.to_string());
        out.push(c);
    }
    out
}

fn decode(code: &str) -> String {
    let mut out = String::new();
    let mut n: usize = 0;
    for c in code.chars() {
        if let Some(d) = c.to_digit(10) {
            n = n * 10 + d as usize;
        } else {
            for _ in 0..n {
                out.push(c);
            }
            n = 0;
        }
    }
    out
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let (cmd, rest) = line.split_once(' ').unwrap_or((line, ""));
        match cmd {
            "enc" => println!("{}", encode(rest)),
            "dec" => println!("{}", decode(rest)),
            _ => {}
        }
    }
}
```

```hint
Iterate with `s.chars().peekable()`: after taking a char, keep calling `next()` while `peek()` returns the
same char.
```

```hint
To decode, accumulate digits with `c.to_digit(10)` into a count; a non-digit char ends the count and is
repeated that many times (`str::repeat` or a loop with `push`).
```

```stdin
enc aaabcc
enc héééllo
dec 3a1b2c
dec 12é1!
```

```expected
3a1b2c
1h3é2l1o
aaabcc
éééééééééééé!
```

```stdin
enc 日日本  !
dec 1日1x
enc z
dec 2 1-
```

```expected hidden
2日1本2 1!
日x
1z
  -
```

```checks
must chars\(\) :: Iterate over chars so multi-byte characters stay whole.
```
:::
