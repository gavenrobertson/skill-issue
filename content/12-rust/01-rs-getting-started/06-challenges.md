---
title: "Getting Started with Rust: Challenges"
summary: Hard problems on the basics - a checked integer calculator, a radix converter that survives i64::MIN, a histogram that needs Euclidean division, and a strict duration parser with a running total.
---

These problems use only what this module covered: integers and their overflow methods, control flow,
formatting and parsing input. Each one has an edge case where the "obvious" C++ translation would be undefined
behavior or silently wrong. The specs are exact; read them twice.

## Warm-up: predict the output

:::quiz
What does this print?

```rust
fn main() {
    let x: u8 = 200;
    let y = x as i8;
    println!("{}", y as i32 + (x / 3) as i32);
}
```

- [ ] `266`
- [x] `10`
- [ ] It panics: 200 doesn't fit in an `i8`
- [ ] It doesn't compile: `u8` and `i8` can't be mixed

`as` between integers never panics: `200u8 as i8` reinterprets the bits as `-56`. `x / 3` is `66` (`u8`
division), and `-56 + 66 = 10`. Both operands were converted to `i32` explicitly, so the addition is fine.
:::

:::quiz
What does this print?

```rust
fn main() {
    let mut n = 0;
    let r = 'a: loop {
        for i in 0.. {
            n += i;
            if n > 10 {
                break 'a n * 2;
            }
            if i == 3 {
                continue 'a;
            }
        }
    };
    println!("{r} {n}");
}
```

- [ ] `12 6`
- [x] `24 12`
- [ ] `22 11`
- [ ] It loops forever

First pass: `i` = 0, 1, 2, 3 makes `n` 0, 1, 3, 6, and `continue 'a` restarts the **outer** loop, which starts a
fresh `for` from 0. Second pass: `n` becomes 6, 7, 9, 12; 12 > 10, so `break 'a n * 2` makes `r` 24.
:::

## Problems

:::exercise Checked calculator {hard}
Evaluate one integer operation per line, with `i32` arithmetic that never panics.

**Input:** lines of the form `A OP B`: three whitespace-separated tokens, where `A` and `B` are `i32` values
and `OP` is one of `+ - * / % ^`. Blank lines are skipped.

**Output:** one line per non-blank input line, where `A`, `OP` and `B` are printed as parsed numbers and the
operator:

- `A OP B = R` if the result fits in an `i32`;
- `A OP B: division by zero` for `/` or `%` with `B = 0`;
- `A ^ B: negative exponent` for `^` with `B < 0` (`^` is exponentiation, and `x ^ 0 = 1`);
- `A OP B: overflow` if the exact result doesn't fit in an `i32` (note that `i32::MIN / -1` and `i32::MIN % -1`
  are overflow in Rust);
- `error: cannot parse "LINE"` (the line trimmed) if the line doesn't have exactly three tokens, a number
  doesn't parse as `i32`, or the operator is unknown.

`/` and `%` truncate toward zero, as in both C++ and Rust.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        println!("{line}");
    }
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let text = line.trim();
        if text.is_empty() {
            continue;
        }
        let tokens: Vec<&str> = text.split_whitespace().collect();
        if tokens.len() != 3 {
            println!("error: cannot parse \"{text}\"");
            continue;
        }
        let (a, b) = match (tokens[0].parse::<i32>(), tokens[2].parse::<i32>()) {
            (Ok(a), Ok(b)) => (a, b),
            _ => {
                println!("error: cannot parse \"{text}\"");
                continue;
            }
        };
        let op = tokens[1];
        let result = match op {
            "+" => a.checked_add(b),
            "-" => a.checked_sub(b),
            "*" => a.checked_mul(b),
            "/" | "%" if b == 0 => {
                println!("{a} {op} {b}: division by zero");
                continue;
            }
            "/" => a.checked_div(b),
            "%" => a.checked_rem(b),
            "^" if b < 0 => {
                println!("{a} ^ {b}: negative exponent");
                continue;
            }
            "^" => a.checked_pow(b as u32),
            _ => {
                println!("error: cannot parse \"{text}\"");
                continue;
            }
        };
        match result {
            Some(r) => println!("{a} {op} {b} = {r}"),
            None => println!("{a} {op} {b}: overflow"),
        }
    }
}
```

```hint
`checked_div` returns `None` both for division by zero and for `i32::MIN / -1`, so test `b == 0` first to tell
them apart.
```

```hint
`checked_pow` takes a `u32` exponent. Once you know `b >= 0`, `b as u32` is exact.
```

```hint
`match` works on strings: `match op { "+" => ..., "-" => ..., _ => ... }`, and an arm can have a condition:
`"/" if b == 0 => ...`.
```

```stdin
7 + 5
-7 / 2
-7 % 2
2 ^ 10
```

```expected
7 + 5 = 12
-7 / 2 = -3
-7 % 2 = -1
2 ^ 10 = 1024
```

```stdin
2147483647 + 1
5 / 0
5 % 0
2 ^ 31
-2 ^ 31
3 ^ -1
```

```expected
2147483647 + 1: overflow
5 / 0: division by zero
5 % 0: division by zero
2 ^ 31: overflow
-2 ^ 31 = -2147483648
3 ^ -1: negative exponent
```

```stdin
-2147483648 / -1
-2147483648 % -1
-2147483648 - 1
0 ^ 0

1 +
x * 2
4 & 2
3000000000 + 1
+8 * -9
```

```expected hidden
-2147483648 / -1: overflow
-2147483648 % -1: overflow
-2147483648 - 1: overflow
0 ^ 0 = 1
error: cannot parse "1 +"
error: cannot parse "x * 2"
error: cannot parse "4 & 2"
error: cannot parse "3000000000 + 1"
8 * -9 = -72
```

```checks
mustnot parse(::<\w+>)?\(\)\s*\.unwrap\(\) :: Every failure here has a defined output, so handle parse errors instead of unwrapping.
```
:::

:::exercise Radix converter {hard}
Convert numbers between bases.

**Input:** lines `BASE DIGITS`. `BASE` is a decimal integer; `DIGITS` is a number written in that base, with an
optional leading `+` or `-`, using `0-9` and letters (either case) for digit values 10 to 35. Blank lines are
skipped. The value must fit in an `i64`.

**Output:** for a valid line,
`DIGITS (base BASE) = DEC | hex H | oct O | bin B`, where `DIGITS` is exactly as given, `DEC` is the value in
decimal, and `H`, `O`, `B` are the value in bases 16 (lowercase), 8 and 2, written as a `-` sign (only for
negative values) followed by the digits of the absolute value.

Errors:

- `error: bad base "BASE"` if `BASE` isn't an integer from 2 to 36;
- `error: "DIGITS" is not a base-BASE number` if the digits don't parse (or don't fit in an `i64`);
- `error: expected BASE DIGITS` if the line doesn't have exactly two tokens.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let tokens: Vec<&str> = line.split_whitespace().collect();
        let base: u32 = tokens[0].parse().unwrap();
        let value = i64::from_str_radix(tokens[1], base).unwrap();
        println!("{value}");
    }
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.is_empty() {
            continue;
        }
        if tokens.len() != 2 {
            println!("error: expected BASE DIGITS");
            continue;
        }
        let base = match tokens[0].parse::<u32>() {
            Ok(b) if (2..=36).contains(&b) => b,
            _ => {
                println!("error: bad base \"{}\"", tokens[0]);
                continue;
            }
        };
        let digits = tokens[1];
        let value = match i64::from_str_radix(digits, base) {
            Ok(v) => v,
            Err(_) => {
                println!("error: \"{digits}\" is not a base-{base} number");
                continue;
            }
        };
        let sign = if value < 0 { "-" } else { "" };
        let mag = value.unsigned_abs();
        println!("{digits} (base {base}) = {value} | hex {sign}{mag:x} | oct {sign}{mag:o} | bin {sign}{mag:b}");
    }
}
```

```hint
`i64::from_str_radix(s, base)` parses digits in any base from 2 to 36, and **panics** if the base is outside
that range, so validate the base first.
```

```hint
`{:x}` on a negative `i64` prints its two's-complement bits (`-1` is `ffffffffffffffff`). Print the sign
yourself and format the magnitude. `value.abs()` overflows for `i64::MIN`; `value.unsigned_abs()` returns a
`u64` and can't.
```

```stdin
16 ff
10 -42
2 101010
```

```expected
ff (base 16) = 255 | hex ff | oct 377 | bin 11111111
-42 (base 10) = -42 | hex -2a | oct -52 | bin -101010
101010 (base 2) = 42 | hex 2a | oct 52 | bin 101010
```

```stdin
36 Zz
8 9
1 0
37 10
x 10
10
```

```expected
Zz (base 36) = 1295 | hex 50f | oct 2417 | bin 10100001111
error: "9" is not a base-8 number
error: bad base "1"
error: bad base "37"
error: bad base "x"
error: expected BASE DIGITS
```

```stdin
16 -8000000000000000
16 8000000000000000
10 +0
3 -
2 1 1
```

```expected hidden
-8000000000000000 (base 16) = -9223372036854775808 | hex -8000000000000000 | oct -1000000000000000000000 | bin -1000000000000000000000000000000000000000000000000000000000000000
error: "8000000000000000" is not a base-16 number
+0 (base 10) = 0 | hex 0 | oct 0 | bin 0
error: "-" is not a base-3 number
error: expected BASE DIGITS
```

```checks
must unsigned_abs :: Take the magnitude with unsigned_abs, which can't overflow.
```
:::

:::exercise Bucket histogram {hard}
Draw a histogram of integers grouped into buckets of a fixed width.

**Input:** the first token is the bucket width `W` (1 ≤ W ≤ 10^6). Every following whitespace-separated token
should be an `i64` value with |value| ≤ 10^12; tokens that don't parse are ignored (and counted). The values
span at most 100 buckets.

**Buckets:** value `v` belongs to bucket `k = floor(v / W)` (rounding toward **negative infinity**, so with
`W = 10`, `-1` is in bucket `-1`, which covers `[-10, 0)`). Print every bucket from the smallest occupied one to
the largest, including empty ones in between.

**Output:** for each bucket, its label `[LO, HI)` with `LO = k * W` and `HI = LO + W`, left-aligned and padded
with spaces to the length of the longest label, then ` |`, then one `#` per value in the bucket, then a space
and the count. If no value was valid, print `no data` instead. Finally, if any token was ignored, print
`ignored N`.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut tokens = input.split_whitespace();
    let w: i64 = tokens.next().unwrap().parse().unwrap();
    for tok in tokens {
        let v: i64 = tok.parse().unwrap();
        println!("{}", v / w);
    }
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut tokens = input.split_whitespace();
    let w: i64 = match tokens.next().map(|t| t.parse::<i64>()) {
        Some(Ok(w)) if w > 0 => w,
        _ => return,
    };
    let mut buckets: Vec<i64> = Vec::new();
    let mut ignored = 0;
    for tok in tokens {
        match tok.parse::<i64>() {
            Ok(v) => buckets.push(v.div_euclid(w)),
            Err(_) => ignored += 1,
        }
    }
    if buckets.is_empty() {
        println!("no data");
    } else {
        let lo = *buckets.iter().min().unwrap();
        let hi = *buckets.iter().max().unwrap();
        let mut counts = vec![0; (hi - lo + 1) as usize];
        for b in &buckets {
            counts[(b - lo) as usize] += 1;
        }
        let mut labels = Vec::new();
        let mut width = 0;
        for k in lo..=hi {
            let start = k * w;
            let label = format!("[{}, {})", start, start + w);
            width = width.max(label.len());
            labels.push(label);
        }
        for i in 0..labels.len() {
            println!("{:<width$} |{} {}", labels[i], "#".repeat(counts[i]), counts[i]);
        }
    }
    if ignored > 0 {
        println!("ignored {ignored}");
    }
}
```

```hint
`/` truncates toward zero in both C++ and Rust, so `-1 / 10 == 0`: wrong bucket. `v.div_euclid(w)` rounds
toward negative infinity when `w > 0`.
```

```hint
`"#".repeat(n)` builds a `String` of `n` hashes. `{:<width$}` pads to a width held in a variable named `width`.
```

```stdin
10
3 7 12 15 18 31
```

```expected
[0, 10)  |## 2
[10, 20) |### 3
[20, 30) | 0
[30, 40) |# 1
```

```stdin
5
-1 -5 -6 0 4 abc 1.5
```

```expected
[-10, -5) |# 1
[-5, 0)   |## 2
[0, 5)    |## 2
ignored 2
```

```stdin
100
nothing here
```

```expected hidden
no data
ignored 2
```

```stdin
1000000
-1000000000000 -999999999999
```

```expected hidden
[-1000000000000, -999999000000) |## 2
```

```checks
must div_euclid :: Use div_euclid: truncating division puts negative values in the wrong bucket.
```
:::

:::exercise Strict duration totals {hard}
Keep a running total of signed durations.

**Input:** one duration per line, in the form `[SIGN]H:MM:SS`, where `SIGN` is an optional `+` or `-`, `H` is
1 to 3 decimal digits, and `MM` and `SS` are **exactly two** decimal digits from `00` to `59`. Nothing else is
allowed in the duration (surrounding whitespace is trimmed first). Blank lines are skipped.

**Output:** for each non-blank line, the trimmed text, ` -> `, then the running total after it, or `invalid`
if the line isn't a valid duration (the total is unchanged). Totals are printed as `[-]H:MM:SS` with `H`
unpadded. After the last line print `final TOTAL (K valid, M invalid)`.

Watch out: `"+5".parse::<u32>()` succeeds, so `parse` alone doesn't check "digits only".

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut total: i64 = 0;
    for line in input.lines() {
        let parts: Vec<&str> = line.trim().split(':').collect();
        let h: i64 = parts[0].parse().unwrap();
        let m: i64 = parts[1].parse().unwrap();
        let s: i64 = parts[2].parse().unwrap();
        total += h * 3600 + m * 60 + s;
        println!("{total}");
    }
}
```

```rust solution
use std::io::Read;

fn all_digits(s: &str, min_len: usize, max_len: usize) -> bool {
    s.len() >= min_len && s.len() <= max_len && s.bytes().all(|b| b.is_ascii_digit())
}

fn parse_duration(text: &str) -> Option<i64> {
    let (sign, rest) = if let Some(r) = text.strip_prefix('-') {
        (-1, r)
    } else if let Some(r) = text.strip_prefix('+') {
        (1, r)
    } else {
        (1, text)
    };
    let parts: Vec<&str> = rest.split(':').collect();
    if parts.len() != 3 || !all_digits(parts[0], 1, 3) || !all_digits(parts[1], 2, 2) || !all_digits(parts[2], 2, 2) {
        return None;
    }
    // These can't fail: every part was checked to be 1 to 3 ASCII digits.
    let h: i64 = parts[0].parse().unwrap();
    let m: i64 = parts[1].parse().unwrap();
    let s: i64 = parts[2].parse().unwrap();
    if m > 59 || s > 59 {
        return None;
    }
    Some(sign * (h * 3600 + m * 60 + s))
}

fn show(total: i64) -> String {
    let sign = if total < 0 { "-" } else { "" };
    let t = total.abs();
    format!("{}{}:{:02}:{:02}", sign, t / 3600, t / 60 % 60, t % 60)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut total: i64 = 0;
    let mut valid = 0;
    let mut invalid = 0;
    for line in input.lines() {
        let text = line.trim();
        if text.is_empty() {
            continue;
        }
        match parse_duration(text) {
            Some(d) => {
                total += d;
                valid += 1;
                println!("{text} -> {}", show(total));
            }
            None => {
                invalid += 1;
                println!("{text} -> invalid");
            }
        }
    }
    println!("final {} ({valid} valid, {invalid} invalid)", show(total));
}
```

```hint
Split the sign off first, then split the rest on `':'` and check each part's length and that every byte
`is_ascii_digit()` before parsing.
```

```hint
A helper `fn parse_duration(text: &str) -> Option<i64>` that returns `None` for anything invalid keeps `main`
simple. (`text.strip_prefix('-')` returns `Some(rest)` if the text starts with `-`.)
```

```stdin
1:30:00
-0:45:30
+12:00:05
```

```expected
1:30:00 -> 1:30:00
-0:45:30 -> 0:44:30
+12:00:05 -> 12:44:35
final 12:44:35 (3 valid, 0 invalid)
```

```stdin
-2:00:00
1:2:3
0:60:00
1:00
```

```expected
-2:00:00 -> -2:00:00
1:2:3 -> invalid
0:60:00 -> invalid
1:00 -> invalid
final -2:00:00 (1 valid, 3 invalid)
```

```stdin
  999:59:59  
+-1:00:00
1:+5:00
1234:00:00
:00:00
0:00:01

-999:59:59
-0:00:02
x:yy:zz
```

```expected hidden
999:59:59 -> 999:59:59
+-1:00:00 -> invalid
1:+5:00 -> invalid
1234:00:00 -> invalid
:00:00 -> invalid
0:00:01 -> 1000:00:00
-999:59:59 -> 0:00:01
-0:00:02 -> -0:00:01
x:yy:zz -> invalid
final -0:00:01 (4 valid, 5 invalid)
```
:::
