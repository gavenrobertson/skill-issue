---
title: Scalar and Compound Types
summary: Fixed-width integers, isize and usize, no implicit conversions and the as cast, overflow that panics instead of being undefined, wrapping, checked, saturating and overflowing arithmetic, floats, bool and the 4-byte char, tuples and bounds-checked arrays.
---

Rust's primitive types look like `<cstdint>` with shorter names. The big differences are not the names but the
rules: **no implicit conversions** between numeric types, and **no undefined behavior** when arithmetic goes
wrong.

## Integer types

| Rust | C++ | Range |
| --- | --- | --- |
| `i8` / `u8` | `std::int8_t` / `std::uint8_t` | -128..=127 / 0..=255 |
| `i16` / `u16` | `std::int16_t` / `std::uint16_t` | |
| `i32` / `u32` | `std::int32_t` / `std::uint32_t` | `i32` is the default for integer literals |
| `i64` / `u64` | `std::int64_t` / `std::uint64_t` | |
| `i128` / `u128` | `__int128` (a GCC extension) | |
| `isize` / `usize` | `std::ptrdiff_t` / `std::size_t` | pointer-sized |

Every width is exact: there's no `int` that is "at least 16 bits", no `long` that is 32 bits on Windows and 64
on Linux. `usize` is the type of lengths and indices: `v.len()` returns `usize`, and you can only index with a
`usize`.

Each type has its limits as associated constants: `i32::MAX`, `u8::MIN`, `u64::BITS`.

## No implicit conversions

:::compare Mixing integer types
```cpp run
#include <iostream>

int main() {
    int small = 300;
    long long big = small;        // widening: fine, silent
    unsigned char byte = small;   // narrowing: silent, value becomes 44
    std::cout << big << ' ' << static_cast<int>(byte) << '\n';
}
```

```output
300 44
```

```rust compile-error
fn main() {
    let small: i32 = 300;
    let big: i64 = small;  // error[E0308]: mismatched types
    let byte: u8 = small;  // error[E0308]: mismatched types
    println!("{big} {byte}");
}
```
:::

C++ converts between arithmetic types silently, including lossy narrowing (`-Wconversion` would warn, but it's
not in `-Wall -Wextra`). Rust converts nothing implicitly, not even `i32` to `i64`. You say what you mean:

```rust run
fn main() {
    let small: i32 = 300;
    let big = i64::from(small);       // lossless conversion: can't fail
    let byte = small as u8;           // `as`: truncates, like a C cast
    let checked = u8::try_from(small); // fallible conversion: Err if it doesn't fit
    let fits = u8::try_from(200i32);
    println!("{big} {byte} {checked:?} {fits:?}");
}
```

```output
300 44 Err(TryFromIntError(PosOverflow)) Ok(200)
```

- `T::from(x)` exists only for conversions that can't lose information (`i32` to `i64`, `u8` to `u32`).
- `x as T` is the C-style cast: integer to integer truncates or sign-extends, and it never fails. Use it when
  you mean it.
- `T::try_from(x)` returns a `Result`: `Ok(value)` or `Err(...)`. `{:?}` prints the debug form; Module 4 is all
  about `Result`.

The same goes for mixed arithmetic: `1u8 + 1u32` is a compile error, and so is `2 * 1.5` (an integer literal
times a float). Write `2.0 * 1.5`, or `n as f64 * 1.5`.

## Overflow: a panic, not undefined behavior

This is one of the places where the two languages differ most.

:::compare Signed overflow
```cpp
#include <iostream>

int main() {
    int x = 1;
    for (int step = 1; step <= 40; ++step) {
        x *= 2; // step 31 overflows: undefined behavior
        if (step % 10 == 0) std::cout << "step " << step << ": " << x << '\n';
    }
}
```

```rust run panics
fn main() {
    let mut x: i32 = 1;
    for step in 1..=40 {
        x *= 2; // step 31: panics with "attempt to multiply with overflow"
        if step % 10 == 0 {
            println!("step {step}: {x}");
        }
    }
}
```

```output
step 10: 1024
step 20: 1048576
step 30: 1073741824
```
:::

In C++, signed overflow is **undefined behavior**. The optimizer assumes it never happens: it may delete
overflow checks you wrote after the fact (`if (x + 1 < x)` is "always false"), or turn a bounded loop into an
infinite one. There's no output to show for the C++ version because there's no single correct answer.

In Rust, overflow is **never** undefined behavior. What happens is a build setting:

- with overflow checks on (debug builds, and every program on this site), it **panics**: the program stops
  with `attempt to multiply with overflow` and the source location;
- with them off (`--release` by default), it **wraps** in two's complement. That's still well-defined, just
  probably wrong, and the optimizer can't exploit it.

Unsigned arithmetic follows the same rule, which surprises C++ programmers: in C++ unsigned wraps by
definition, so `0u - 1` is a common, legal way to get the maximum value. In Rust `0u32 - 1` panics with
overflow checks on. When you want wrapping, you ask for it.

## Choosing an overflow behavior

Every integer type has method families that make the behavior explicit, regardless of build settings:

| Method | Returns | `i8`: `120 + 10` |
| --- | --- | --- |
| `a.wrapping_add(b)` | the two's-complement wrapped result | `-126` |
| `a.checked_add(b)` | `Option`: `Some(sum)` or `None` on overflow | `None` |
| `a.saturating_add(b)` | the result clamped to `MIN..=MAX` | `127` |
| `a.overflowing_add(b)` | `(wrapped, overflowed)` | `(-126, true)` |

and the same for `sub`, `mul`, `div`, `rem`, `neg`, `pow`, `shl`, `shr` (where they make sense).

```rust run
fn main() {
    let a: i8 = 120;
    println!("{}", a.wrapping_add(10));
    println!("{:?}", a.checked_add(10));
    println!("{:?}", a.checked_add(5));
    println!("{}", a.saturating_add(10));
    println!("{:?}", a.overflowing_add(10));
    println!("{}", 0u32.wrapping_sub(1));
}
```

```output
-126
None
Some(125)
127
(-126, true)
4294967295
```

:::compare Detecting overflow
```cpp run
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t f = 1;
    for (std::uint64_t n = 1; n <= 25; ++n) {
        if (__builtin_mul_overflow(f, n, &f)) {
            std::cout << n << "! overflows\n";
            break;
        }
        if (n >= 19) std::cout << n << "! = " << f << '\n';
    }
}
```

```output
19! = 121645100408832000
20! = 2432902008176640000
21! overflows
```

```rust run
fn main() {
    let mut f: u64 = 1;
    for n in 1..=25u64 {
        match f.checked_mul(n) {
            Some(next) => f = next,
            None => {
                println!("{n}! overflows");
                break;
            }
        }
        if n >= 19 {
            println!("{n}! = {f}");
        }
    }
}
```

```output
19! = 121645100408832000
20! = 2432902008176640000
21! overflows
```
:::

Standard C++20 has no portable checked arithmetic; GCC and Clang offer `__builtin_mul_overflow`, and C++26
adds saturating `std::add_sat` and friends. In Rust it's a method on every integer type. The `match` is
previewed here; Module 3 covers it properly.

## Division and shifts

Integer division truncates toward zero and `%` takes the sign of the dividend, exactly as in C++
(`-7 / 2 == -3`, `-7 % 2 == -1`). For a remainder that's never negative, use `(-7i32).rem_euclid(2) == 1`.

Where C++ has undefined behavior, Rust panics:

| Operation | C++ | Rust |
| --- | --- | --- |
| `x / 0`, `x % 0` | UB | always panics: `attempt to divide by zero` |
| `i32::MIN / -1` | UB | always panics: `attempt to divide with overflow` |
| `1 << 40` on a 32-bit int | UB | panics with overflow checks; `wrapping_shl` masks the shift amount |
| `x >> 3` on a negative `x` | implementation-defined before C++20, arithmetic since | arithmetic for signed types, logical for unsigned |

## Floating point

`f32` and `f64` are IEEE 754, like `float` and `double`. Literals default to `f64`. Methods replace `<cmath>`
functions: `x.sqrt()`, `x.abs()`, `x.powi(3)`, `x.powf(0.5)`, `x.floor()`, `x.round()`, `x.min(y)`,
`f64::consts::PI`.

:::compare Float to integer
```cpp
#include <iostream>

int main() {
    double huge = 3e10;
    int n = static_cast<int>(huge); // out of range: undefined behavior
    std::cout << n << '\n';
}
```

```rust run
fn main() {
    let huge = 3e10_f64;
    println!("{}", huge as i32);     // saturates
    println!("{}", -1.5_f64 as u8);  // saturates at 0
    println!("{}", f64::NAN as i32); // NaN becomes 0
    println!("{}", 2.99_f64 as i32); // truncates toward zero
}
```

```output
2147483647
0
0
2
```
:::

Since Rust 1.45, a float-to-integer `as` cast **saturates** at the target's limits and maps NaN to 0. In C++,
converting an out-of-range float to an integer is undefined behavior.

## bool and char

`bool` is `true`/`false`, one byte, and doesn't convert to or from integers implicitly: `if 1 { }` is a
compile error. Use `b as i32` or `n != 0`.

`char` is **not** a byte. It's a Unicode scalar value, 4 bytes wide, written with single quotes:

```rust run
fn main() {
    let letter = 'A';
    let accented = 'é';
    let crab = '🦀';
    println!("{} {} {}", letter as u32, accented as u32, crab as u32);
    println!("{} bytes", std::mem::size_of::<char>());
    println!("{} {}", letter.is_alphabetic(), '7'.to_digit(10).unwrap());
}
```

```output
65 233 129408
4 bytes
true 7
```

Bytes are `u8`, and byte literals are `b'A'` (a `u8` with value 65). Strings are UTF-8 sequences of bytes,
not arrays of `char`; Module 2 has the details.

## Tuples

:::compare Tuples
```cpp run
#include <iostream>
#include <string>
#include <tuple>

int main() {
    std::tuple<int, double, std::string> t{7, 2.5, "seven"};
    std::cout << std::get<0>(t) << ' ' << std::get<2>(t) << '\n';
    auto [n, x, name] = t;
    std::cout << n + 1 << ' ' << x * 2 << ' ' << name << '\n';
}
```

```output
7 seven
8 5 seven
```

```rust run
fn main() {
    let t: (i32, f64, &str) = (7, 2.5, "seven");
    println!("{} {}", t.0, t.2);
    let (n, x, name) = t;
    println!("{} {} {}", n + 1, x * 2.0, name);
}
```

```output
7 seven
8 5 seven
```
:::

Tuples are built into the language: `(a, b)` builds one, `.0` and `.1` access fields, and `let (a, b) = t;`
destructures (structured bindings, but usable in any pattern position). The empty tuple `()` is the **unit
type**: the "nothing" that functions without a return value return. It plays the role of `void`, except it's a
real value you can store.

## Arrays

`[T; N]` is a fixed-size array, like `std::array<T, N>`. Unlike a C array it never decays to a pointer, and
it's copied or moved as a whole.

:::compare Indexing out of bounds
```cpp
#include <array>
#include <iostream>

int main() {
    std::array<int, 3> a{10, 20, 30};
    int i = 3;
    std::cout << a[i] << '\n';    // undefined behavior: no check
    std::cout << a.at(i) << '\n'; // throws std::out_of_range
}
```

```rust run panics
fn main() {
    let a = [10, 20, 30];
    let zeros = [0u8; 4]; // four zeros
    println!("{} {}", a.len(), zeros.len());
    let i = a.len();
    println!("{:?}", a.get(i)); // None: checked access without panicking
    println!("{}", a[i]);       // panics: index out of bounds: the len is 3 but the index is 3
}
```

```output
3 4
None
```
:::

Rust's `[]` is always bounds-checked: there's no unchecked `operator[]` in safe Rust. It costs a compare and a
branch that the optimizer removes whenever it can prove the index is in range (for example, in a `for` loop
over the array itself). `get(i)` is the non-panicking version: it returns an `Option`.

The growable array is `Vec<T>` (`std::vector<T>`): `let mut v = vec![1, 2, 3]; v.push(4);`. It's everywhere in
the exercises; Module 2 explains how it owns its elements.

:::quiz
On this site (overflow checks on), what does this program do?

```rust
fn main() {
    let mut level: u8 = 250;
    for _ in 0..10 {
        level += 1;
    }
    println!("{level}");
}
```

- [ ] Prints `4`
- [ ] Prints `255`
- [x] Panics when `level` would become 256
- [ ] Fails to compile

`u8` holds up to 255. The sixth increment overflows, which panics with overflow checks on. In a release build
without checks it would wrap and print `4`; to get `255` deliberately, use `level = level.saturating_add(1)`.
:::

:::quiz
Which of these C++ undefined behaviors does Rust turn into a **panic** (rather than a compile error)?

- [x] Indexing an array with an out-of-range runtime index
- [x] Dividing an integer by zero at run time
- [ ] Reading an uninitialized local variable
- [x] Signed integer overflow (with overflow checks on)

Uninitialized reads are rejected at compile time (E0381). The others depend on run-time values, so the
compiler inserts checks that panic. (When the values are compile-time constants, rustc often rejects the
program outright, for example `let x: u8 = 255 + 1;` is an error.)
:::

:::exercise Checked factorial {easy}
Read an integer `n` (0 ≤ n ≤ 100) and compute `n!` as a `u64` using `checked_mul`.

**Output:** `n! = VALUE`, or `n! overflows u64` if any step of the computation overflows.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let n: u64 = input.trim().parse().unwrap();
    let mut f: u64 = 1;
    for k in 1..=n {
        f *= k;
    }
    println!("{n}! = {f}");
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let n: u64 = input.trim().parse().unwrap();
    let mut f: u64 = 1;
    for k in 1..=n {
        match f.checked_mul(k) {
            Some(next) => f = next,
            None => {
                println!("{n}! overflows u64");
                return;
            }
        }
    }
    println!("{n}! = {f}");
}
```

```hint
Copy the `match f.checked_mul(n) { Some(next) => ..., None => ... }` shape from the lesson. `return;` leaves
`main` early.
```

```stdin
5
```

```expected
5! = 120
```

```stdin
0
```

```expected
0! = 1
```

```stdin
21
```

```expected hidden
21! overflows u64
```

```stdin
20
```

```expected hidden
20! = 2432902008176640000
```

```checks
must checked_mul :: Detect the overflow with checked_mul.
```
:::

:::exercise Port the sample mixer {medium}
An audio mixer adds two 16-bit samples and clamps the result. Port this C++ to Rust, but instead of widening
and clamping by hand, use `i16::saturating_add`.

```cpp
#include <algorithm>
#include <cstdint>
#include <iostream>

int main() {
    int a, b;
    while (std::cin >> a >> b) {
        int mixed = std::clamp(a + b, -32768, 32767);
        std::cout << static_cast<std::int16_t>(mixed) << '\n';
    }
}
```

**Input:** lines with two samples, each in `-32768..=32767`. **Output:** one mixed sample per line.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let parts: Vec<i16> = line.split_whitespace().map(|w| w.parse().unwrap()).collect();
        if parts.len() == 2 {
            println!("{}", parts[0] + parts[1]);
        }
    }
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let parts: Vec<i16> = line.split_whitespace().map(|w| w.parse().unwrap()).collect();
        if parts.len() == 2 {
            println!("{}", parts[0].saturating_add(parts[1]));
        }
    }
}
```

```hint
With overflow checks on, the starter's `+` panics on the loud samples. `a.saturating_add(b)` clamps instead.
```

```stdin
100 200
30000 5000
```

```expected
300
32767
```

```stdin
-32768 -1
32767 -32768
-20000 -20000
0 0
```

```expected hidden
-32768
-1
-32768
0
```

```checks
must saturating_add :: Use saturating_add instead of clamping by hand.
mustnot clamp :: No clamp needed: saturating arithmetic does it.
```
:::

:::exercise FNV-1a hash {medium}
FNV-1a is a simple 32-bit hash: start with `h = 2166136261` (a `u32`); for each byte `b` of the input,
`h = h ^ b`, then `h = h * 16777619` **modulo 2^32**.

For each line of input, print its hash as 8 lowercase hex digits (`println!("{:08x}", h)` formats a number
in hex, zero-padded to 8 characters). Hash the bytes of the line without its newline; an empty line is valid
input.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let mut h: u32 = 2166136261;
        for b in line.bytes() {
            h ^= b as u32;
            h *= 16777619;
        }
        println!("{:08x}", h);
    }
}
```

```rust solution
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let mut h: u32 = 2166136261;
        for b in line.bytes() {
            h ^= u32::from(b);
            h = h.wrapping_mul(16777619);
        }
        println!("{:08x}", h);
    }
}
```

```hint
In C++ you'd rely on unsigned wraparound. In Rust, `*` on a `u32` panics on overflow when checks are on; the
hash *wants* modular arithmetic, so say so with `wrapping_mul`.
```

```stdin
a
foobar
```

```expected
e40c292c
bf9cf968
```

```stdin
hello world

Rust
```

```expected hidden
d58b3fa7
811c9dc5
9d6c0a07
```

```checks
must wrapping_mul :: Ask for modular multiplication with wrapping_mul.
```
:::
