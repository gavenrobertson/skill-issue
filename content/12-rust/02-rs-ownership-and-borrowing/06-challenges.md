---
title: "Ownership and Borrowing: Challenges"
summary: Hard problems where ownership shapes the design - a line editor with undo, a zero-copy tokenizer that returns borrowed tokens, in-place block operations on a mutable slice with split_at_mut, and a word-frequency report built from borrowed words.
---

Each problem has a straightforward solution that the borrow checker rejects, and a slightly different one it
accepts. When you hit a borrow error, read it, find the C++ bug it describes, and restructure: copy out a small
value, finish one borrow before starting another, or split the data so two borrows don't overlap.

## Warm-up: predict the output

:::quiz
What does this print?

```rust
struct D(&'static str);
impl Drop for D {
    fn drop(&mut self) {
        print!("{} ", self.0);
    }
}

fn take(d: D) -> D {
    print!("take ");
    d
}

fn main() {
    let a = D("a");
    let b = D("b");
    let a2 = take(a);
    let _ = D("c");
    let v = vec![b, D("d")];
    drop(a2);
    print!("end ");
}
```

- [ ] `take a c end d b`
- [x] `take c a end b d`
- [ ] `take end c a d b`
- [ ] `take c a end d b`

`take` returns its argument, so nothing is dropped there. `let _ = D("c")` doesn't bind, so `c` drops at once.
`drop(a2)` drops `a`. At the end of `main` only `v` still owns anything (`a` and `b` were moved), and a vector
drops its elements first to last: `b d`.
:::

:::quiz
What happens?

```rust
fn main() {
    let mut s = String::from("ab");
    let r = &s;
    let n = r.len();
    s.push('c');
    let t = &mut s;
    t.push_str(&n.to_string());
    println!("{s}");
}
```

- [x] It prints `abc2`
- [ ] It prints `abc3`
- [ ] E0502 at `s.push('c')`: `s` is borrowed by `r`
- [ ] E0502 at `println!`: `s` is mutably borrowed by `t`

Non-lexical lifetimes: `r`'s last use is `r.len()`, so the shared borrow is over before `push`. `t`'s last use is
`push_str`, so the mutable borrow is over before `println!`. `n` was computed before the push: 2.
:::

## Problems

:::exercise Line editor with undo {hard}
Implement a tiny line editor operating on a `Vec<String>` buffer, with unlimited undo.

**Commands** (one per line; line numbers are 1-based):

| Command | Effect |
| --- | --- |
| `append TEXT` | add `TEXT` (everything after the first space, possibly empty) as the last line |
| `insert N TEXT` | insert `TEXT` before line `N`; `N` may be from 1 to (number of lines + 1) |
| `delete N` | remove line `N` |
| `swap A B` | exchange lines `A` and `B` |
| `print` | print each line as `N| TEXT`, or `(empty)` if the buffer has no lines |
| `undo` | restore the buffer as it was before the most recent successful `append`, `insert`, `delete` or `swap` that hasn't been undone yet, and print `undone`; print `nothing to undo` if there is none |

**Errors:** a line number that's missing, not a number, or out of range prints `error: bad line number` (and
changes nothing). An unknown command `CMD` (the first word) prints `error: unknown command CMD`. Blank input
lines are ignored.

Only `print`, `undo` and errors produce output.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut buffer: Vec<String> = Vec::new();
    for line in input.lines() {
        if let Some(text) = line.strip_prefix("append ") {
            buffer.push(text.to_string());
        } else if line == "print" {
            for (i, l) in buffer.iter().enumerate() {
                println!("{}| {}", i + 1, l);
            }
        }
    }
}
```

```rust solution
use std::io::Read;

/// Parses a 1-based line number in 1..=max and returns the 0-based index.
fn parse_index(s: &str, max: usize) -> Option<usize> {
    match s.trim().parse::<usize>() {
        Ok(n) if n >= 1 && n <= max => Some(n - 1),
        _ => None,
    }
}

fn print_buffer(buffer: &[String]) {
    if buffer.is_empty() {
        println!("(empty)");
    }
    for (i, l) in buffer.iter().enumerate() {
        println!("{}| {}", i + 1, l);
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut buffer: Vec<String> = Vec::new();
    let mut history: Vec<Vec<String>> = Vec::new();
    for line in input.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let (cmd, rest) = line.split_once(' ').unwrap_or((line, ""));
        let before = buffer.clone();
        let changed = match cmd {
            "append" => {
                buffer.push(rest.to_string());
                true
            }
            "insert" => {
                let (num, text) = rest.split_once(' ').unwrap_or((rest, ""));
                match parse_index(num, buffer.len() + 1) {
                    Some(i) => {
                        buffer.insert(i, text.to_string());
                        true
                    }
                    None => {
                        println!("error: bad line number");
                        false
                    }
                }
            }
            "delete" => match parse_index(rest, buffer.len()) {
                Some(i) => {
                    buffer.remove(i);
                    true
                }
                None => {
                    println!("error: bad line number");
                    false
                }
            },
            "swap" => {
                let (a, b) = rest.split_once(' ').unwrap_or((rest, ""));
                match (parse_index(a, buffer.len()), parse_index(b, buffer.len())) {
                    (Some(i), Some(j)) => {
                        buffer.swap(i, j);
                        true
                    }
                    _ => {
                        println!("error: bad line number");
                        false
                    }
                }
            }
            "print" => {
                print_buffer(&buffer);
                false
            }
            "undo" => {
                match history.pop() {
                    Some(prev) => {
                        buffer = prev;
                        println!("undone");
                    }
                    None => println!("nothing to undo"),
                }
                false
            }
            _ => {
                println!("error: unknown command {cmd}");
                false
            }
        };
        if changed {
            history.push(before);
        }
    }
}
```

```hint
`line.split_once(' ')` splits at the first space: `Some(("insert", "2 some text"))`. Splitting the rest again
gives the number and the text.
```

```hint
The simplest correct undo stores a snapshot of the buffer (`buffer.clone()`) before each successful change, in a
`Vec<Vec<String>>`. Restoring is `buffer = history.pop()...`: the old buffer is dropped, the snapshot moves in.
```

```hint
`buffer.swap(i, j)` swaps two elements. You can't write `std::mem::swap(&mut buffer[i], &mut buffer[j])`:
that's two mutable borrows of `buffer` at once (E0499).
```

```stdin
append first
append second
insert 1 zeroth
print
swap 1 3
print
undo
undo
print
```

```expected
1| zeroth
2| first
3| second
1| second
2| first
3| zeroth
undone
undone
1| first
2| second
```

```stdin
print
undo
delete 1
insert 2 x
insert 1 x
insert 3 y
swap 1 9
frobnicate now
append
print
```

```expected
(empty)
nothing to undo
error: bad line number
error: bad line number
error: bad line number
error: bad line number
error: unknown command frobnicate
1| x
2| 
```

```stdin
append a b c
append   spaced  
delete 1
print
undo
delete zero
delete 0
undo
undo
undo
print
```

```expected hidden
1|   spaced
undone
error: bad line number
error: bad line number
undone
undone
nothing to undo
(empty)
```
:::

:::exercise Zero-copy tokenizer {hard}
Write a tokenizer whose tokens are **slices of the input line**, not new strings, with the signature

```rust
fn tokenize<'a>(line: &'a str) -> (Vec<(&'static str, usize, &'a str)>, Option<usize>)
```

returning `(kind, byte offset, text)` for each token, plus the byte offset of the first invalid character (if
any; tokenizing stops there).

**Token rules**, applied at each position after skipping spaces:

- `number`: one or more ASCII digits, optionally followed by `.` and one or more digits (`3`, `3.14`; in `3.`
  the number is `3` and the `.` is invalid);
- `ident`: an ASCII letter or `_`, followed by any ASCII letters, digits or `_`;
- `op`: one of the two-character operators `== != <= >= && ||` (preferred when both characters match), or one of
  the single characters `+ - * / % < > = ! ( )`;
- anything else is invalid.

**Output:** for each input line, one line per token, `KIND@OFFSET TEXT`, then, if there was an invalid
character `C` at byte offset `N`, `error@N unexpected 'C'`. Print a line `--` after each input line's tokens.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        for (i, word) in line.split(' ').enumerate() {
            println!("ident@{i} {word}");
        }
        println!("--");
    }
}
```

```rust solution
use std::io::Read;

fn tokenize<'a>(line: &'a str) -> (Vec<(&'static str, usize, &'a str)>, Option<usize>) {
    let bytes = line.as_bytes();
    let mut tokens = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let c = bytes[i];
        if c == b' ' {
            i += 1;
            continue;
        }
        let start = i;
        let kind;
        if c.is_ascii_digit() {
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            if i + 1 < bytes.len() && bytes[i] == b'.' && bytes[i + 1].is_ascii_digit() {
                i += 1;
                while i < bytes.len() && bytes[i].is_ascii_digit() {
                    i += 1;
                }
            }
            kind = "number";
        } else if c.is_ascii_alphabetic() || c == b'_' {
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            kind = "ident";
        } else {
            // Compare bytes, not &str slices: slicing &line[i..i + 2] would panic if
            // byte i + 1 started a multi-byte character.
            let two_char_ops: [&[u8]; 6] = [b"==", b"!=", b"<=", b">=", b"&&", b"||"];
            if i + 1 < bytes.len() && two_char_ops.contains(&&bytes[i..i + 2]) {
                i += 2;
            } else if b"+-*/%<>=!()".contains(&c) {
                i += 1;
            } else {
                return (tokens, Some(start));
            }
            kind = "op";
        }
        tokens.push((kind, start, &line[start..i]));
    }
    (tokens, None)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let (tokens, error) = tokenize(line);
        for (kind, offset, text) in &tokens {
            println!("{kind}@{offset} {text}");
        }
        if let Some(at) = error {
            let c = line[at..].chars().next().unwrap();
            println!("error@{at} unexpected '{c}'");
        }
        println!("--");
    }
}
```

```hint
Walk the line's **bytes** with an index (`line.as_bytes()`), and slice the original `&str` with
`&line[start..i]` to produce each token. Every token boundary you create is at an ASCII byte, so the slices are
always on character boundaries.
```

```hint
Careful with `&line[i..i + 2]` for two-character operators: if byte `i + 1` is the start of a multi-byte
character, that slice panics. Checking `bytes[i + 1]` against the second character first avoids it; so does
comparing bytes instead of slicing.
```

```hint
To print the invalid character (which may be multi-byte), take `line[at..].chars().next()`.
```

```stdin
x1 = 3.14*(rate_2 + 7)
a<=b && !c
```

```expected
ident@0 x1
op@3 =
number@5 3.14
op@9 *
op@10 (
ident@11 rate_2
op@18 +
number@20 7
op@21 )
--
ident@0 a
op@1 <=
ident@3 b
op@5 &&
op@8 !
ident@9 c
--
```

```stdin
3. + 1
a & b
```

```expected
number@0 3
error@1 unexpected '.'
--
ident@0 a
error@2 unexpected '&'
--
```

```stdin
n==1||m!=2
total = 5 €
=é
```

```expected hidden
ident@0 n
op@1 ==
number@3 1
op@4 ||
ident@6 m
op@7 !=
number@9 2
--
ident@0 total
op@6 =
number@8 5
error@10 unexpected '€'
--
op@0 =
error@1 unexpected 'é'
--
```

```checks
must fn\s+tokenize\s*<'a> :: Keep the lifetime parameter: tokens borrow from the line.
mustnot \.to_string\(\)|String::from|to_owned :: Tokens should be slices of the input, not new Strings.
```
:::

:::exercise Block operations on a slice {hard}
Maintain an array of integers and apply in-place operations to ranges of it. All ranges are half-open
`[L, R)` with 0-based positions.

**Input:** the first line holds the initial numbers. Each following line is a command:

| Command | Effect |
| --- | --- |
| `rev L R` | reverse the elements in `[L, R)` |
| `rot L R K` | rotate `[L, R)` left by `K` positions (`K` may exceed the length; `R > L` required) |
| `swap A B LEN` | exchange the blocks `[A, A+LEN)` and `[B, B+LEN)`; they must not overlap |
| `sum L R` | print the sum of `[L, R)` (no change) |

A range is valid if `L <= R <= n`. Print `error` (and change nothing) for an invalid range, overlapping swap
blocks, `rot` with `L == R`, or a malformed command. After every successful `rev`, `rot` or `swap`, print the
whole array with `{:?}`.

Implement `swap` with `split_at_mut`: borrowing two blocks of one slice mutably needs it.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let v: Vec<i64> = lines.next().unwrap_or("").split_whitespace().map(|w| w.parse().unwrap()).collect();
    for line in lines {
        println!("{line}: {:?}", v);
    }
}
```

```rust solution
use std::io::Read;

fn swap_blocks(v: &mut [i64], a: usize, b: usize, len: usize) -> bool {
    let (first, second) = if a <= b { (a, b) } else { (b, a) };
    if first + len > second || second + len > v.len() {
        return false;
    }
    let (left, right) = v.split_at_mut(second);
    left[first..first + len].swap_with_slice(&mut right[..len]);
    true
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let mut v: Vec<i64> = lines.next().unwrap_or("").split_whitespace().map(|w| w.parse().unwrap()).collect();
    for line in lines {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.is_empty() {
            continue;
        }
        let mut nums = Vec::new();
        for p in &parts[1..] {
            match p.parse::<usize>() {
                Ok(n) => nums.push(n),
                Err(_) => break,
            }
        }
        if nums.len() != parts.len() - 1 {
            println!("error");
            continue;
        }
        let n = v.len();
        let ok = match (parts[0], nums.as_slice()) {
            ("rev", &[l, r]) if l <= r && r <= n => {
                v[l..r].reverse();
                true
            }
            ("rot", &[l, r, k]) if l < r && r <= n => {
                let len = r - l;
                v[l..r].rotate_left(k % len);
                true
            }
            ("swap", &[a, b, len]) => swap_blocks(&mut v, a, b, len),
            ("sum", &[l, r]) if l <= r && r <= n => {
                println!("{}", v[l..r].iter().sum::<i64>());
                continue;
            }
            _ => false,
        };
        if ok {
            println!("{:?}", v);
        } else {
            println!("error");
        }
    }
}
```

```hint
`v[l..r].reverse()` and `v[l..r].rotate_left(k)` work directly on a `&mut [i64]` sub-slice.
```

```hint
For `swap`, `let (left, right) = v.split_at_mut(second);` gives two **non-overlapping** mutable slices; the
first block lies entirely in `left` (once you've checked `first + len <= second`), and the second block starts
at `right[0]`. `a.swap_with_slice(b)` exchanges two equal-length slices.
```

```hint
Matching on `(name, nums.as_slice())` with slice patterns like `("rev", &[l, r])` checks the command and its
argument count at once. Module 3 covers patterns; a chain of `if`s works too.
```

```stdin
1 2 3 4 5 6 7 8
rev 0 3
rot 2 8 2
swap 0 6 2
sum 2 5
```

```expected
[3, 2, 1, 4, 5, 6, 7, 8]
[3, 2, 5, 6, 7, 8, 1, 4]
[1, 4, 5, 6, 7, 8, 3, 2]
18
```

```stdin
10 20 30 40 50
swap 0 1 2
swap 3 0 2
rev 4 4
rot 1 4 7
sum 0 5
```

```expected
error
[40, 50, 30, 10, 20]
[40, 50, 30, 10, 20]
[40, 30, 10, 50, 20]
150
```

```stdin
5 6 7
rev 2 1
rev 0 4
rot 2 2 1
swap 0 2 2
swap 0 2 1
sum 3 3
sum 0 9
bogus 1 2
rev x 2
swap 1 1 0
```

```expected hidden
error
error
error
error
[7, 6, 5]
0
error
error
error
[7, 6, 5]
```

```checks
must split_at_mut :: Borrow the two blocks with split_at_mut.
```
:::

:::exercise Word frequency report {hard}
Report the most frequent words of a text, keeping each word as a `&str` slice of the input (no `String` per
word).

**Input:** the first line is `N`. The rest is text. A **word** is a maximal run of ASCII letters, digits and
apostrophes (`'`); every other character separates words. Words are case-sensitive.

**Output:** the top `N` words (fewer if there aren't `N` distinct words), sorted by count descending, then by the
word in ascending byte order, each as `COUNT WORD (line L)` where `L` is the (1-based) line of the text where the
word first appears; the line with `N` is not counted, so the first text line is line 1. Then
`distinct D, total T`.

Sort a vector of slices; don't use a hash map (iteration order would be random anyway).

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let n: usize = lines.next().unwrap().trim().parse().unwrap();
    let mut words: Vec<&str> = Vec::new();
    for line in lines {
        for w in line.split_whitespace() {
            words.push(w);
        }
    }
    println!("{n} {}", words.len());
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let n: usize = lines.next().unwrap_or("0").trim().parse().unwrap_or(0);
    // (word, line number) for every occurrence, in input order
    let mut words: Vec<(&str, usize)> = Vec::new();
    for (i, line) in lines.enumerate() {
        for w in line.split(|c: char| !(c.is_ascii_alphanumeric() || c == '\'')) {
            if !w.is_empty() {
                words.push((w, i + 1));
            }
        }
    }
    let total = words.len();
    // stable sort by word keeps input order within each word, so the first entry has the first line
    words.sort_by(|a, b| a.0.cmp(b.0));
    let mut counts: Vec<(usize, &str, usize)> = Vec::new();
    let mut i = 0;
    while i < words.len() {
        let mut j = i;
        while j < words.len() && words[j].0 == words[i].0 {
            j += 1;
        }
        counts.push((j - i, words[i].0, words[i].1));
        i = j;
    }
    let distinct = counts.len();
    counts.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(b.1)));
    for (count, word, line) in counts.iter().take(n) {
        println!("{count} {word} (line {line})");
    }
    println!("distinct {distinct}, total {total}");
}
```

```hint
`line.split(|c: char| !(c.is_ascii_alphanumeric() || c == '\''))` splits on every separator character and
yields empty strings between adjacent separators; skip those.
```

```hint
Store `(word, line)` pairs, sort them by word with a **stable** sort (`sort_by`), then walk runs of equal
words: the first pair of each run has the line where the word first appeared.
```

```hint
Then sort the `(count, word, line)` triples with `b.0.cmp(&a.0).then(a.1.cmp(b.1))`: count descending, word
ascending.
```

```stdin
3
the cat and the hat
The cat sat
```

```expected
2 cat (line 1)
2 the (line 1)
1 The (line 2)
distinct 6, total 8
```

```stdin
10
don't stop, don't-stop!
x
```

```expected
2 don't (line 1)
2 stop (line 1)
1 x (line 2)
distinct 3, total 5
```

```stdin
2
...
b a, b a; c
c c
```

```expected hidden
3 c (line 2)
2 a (line 2)
distinct 3, total 7
```

```stdin
5
```

```expected hidden
distinct 0, total 0
```

```checks
mustnot HashMap :: Sort instead: HashMap iteration order is random.
mustnot to_string\(\)|String::from|to_owned\(\) :: Keep each word as a &str slice of the input.
```
:::
