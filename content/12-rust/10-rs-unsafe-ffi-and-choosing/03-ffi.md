---
title: FFI with C and C++
summary: repr(C) layout next to C++ structs, calling C functions through unsafe extern "C" blocks, C strings with CStr and CString, callbacks such as qsort, exporting Rust functions with a C ABI, ownership and panics at the boundary, and the tools for real projects - bindgen, cbindgen and cxx.
---

## The C ABI is the common language

Rust and C++ have no shared ABI with each other. Both, however, speak **C**: plain functions with
`extern "C"` linkage, plain structs with C layout, pointers and integers. Every Rust/C++ integration, from a
hand-written binding to the `cxx` crate, is built on that. This lesson shows the pieces, using functions from
the C library, which every Rust program on Linux already links.

## Layout: repr(C)

C++ lays out a struct's members in declaration order, with padding for alignment, compatible with C. Rust's
default layout (`repr(Rust)`) is **unspecified**: the compiler may reorder fields to reduce padding. For a
struct that crosses the boundary, ask for C layout with `#[repr(C)]`:

:::compare The same three fields
```cpp run
#include <cstdint>
#include <iostream>

struct Packet {          // C layout: a, padding, b, c, padding
    std::uint8_t a;
    std::uint32_t b;
    std::uint8_t c;
};

int main() {
    std::cout << sizeof(Packet) << ' ' << alignof(Packet) << '\n';
}
```

```output
12 4
```

```rust run
#[repr(C)]
struct CPacket { a: u8, b: u32, c: u8 }    // C layout: 12 bytes

#[allow(dead_code)]
struct RustPacket { a: u8, b: u32, c: u8 } // may be reordered: b, a, c

fn main() {
    println!("{} {}", size_of::<CPacket>(), align_of::<CPacket>());
    println!("{} {}", size_of::<RustPacket>(), align_of::<RustPacket>());
}
```

```output
12 4
8 4
```
:::

Other layout attributes: `#[repr(u8)]` / `#[repr(i32)]` (an enum with that integer as discriminant, for C
enums), `#[repr(transparent)]` (a one-field wrapper guaranteed to have the field's ABI), `#[repr(C, packed)]`
(no padding; taking references to its fields is an error because they may be misaligned), and
`#[repr(align(64))]` (like `alignas(64)`).

## Calling C from Rust

Foreign functions are declared in an `unsafe extern "C"` block (edition 2024 requires the `unsafe`: writing
the block is itself a promise that the signatures are right). Each function is `unsafe` to call by default;
one whose signature makes misuse impossible can be marked `safe`:

:::compare Calling the C library
```cpp run
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <string>

int main() {
    std::string s = "hello";
    std::cout << std::strlen(s.c_str()) << '\n';
    std::div_t d = std::div(17, 5);
    std::cout << d.quot << ' ' << d.rem << ' ' << std::abs(-9) << '\n';
}
```

```output
5
3 2 9
```

```rust run
use std::ffi::{c_char, c_int, CString};

#[repr(C)]
struct DivT { quot: c_int, rem: c_int }       // C's div_t

unsafe extern "C" {
    fn strlen(s: *const c_char) -> usize;      // unsafe: needs a valid C string
    safe fn div(num: c_int, den: c_int) -> DivT; // no pointers: we declare it safe
    safe fn abs(x: c_int) -> c_int;
}

fn main() {
    let s = CString::new("hello").unwrap();    // adds the terminating NUL
    // SAFETY: s is a valid NUL-terminated string that outlives the call
    println!("{}", unsafe { strlen(s.as_ptr()) });
    let d = div(17, 5);
    println!("{} {} {}", d.quot, d.rem, abs(-9));
}
```

```output
5
3 2 9
```
:::

The compiler checks nothing about a foreign declaration: if you declare `strlen` as returning `u8`, or
`div`'s struct with the fields swapped, the program compiles and misbehaves. That is why real projects
generate declarations from the C headers (bindgen, below) instead of writing them by hand. (`div(x, 0)` is
undefined behavior in C, so strictly speaking declaring it `safe` is a promise this program can keep only
because it never passes 0.)

`std::ffi::c_int`, `c_char`, `c_long`, `c_void` and friends are the C types with the platform's sizes
(`c_long` is 64 bits on Linux and 32 on Windows), the counterparts of the C++ types with the same names.

## Strings at the boundary

C strings are NUL-terminated byte arrays; Rust strings are UTF-8 with an explicit length and may contain NUL.
Two pairs of types bridge them, like `std::string` / `const char*` but with ownership made explicit:

| | owned | borrowed |
| --- | --- | --- |
| Rust string | `String` | `&str` |
| C string | `CString` (adds the NUL, rejects interior NULs) | `&CStr` (wraps a `*const c_char`) |

```rust run
use std::ffi::{c_char, c_long, CStr, CString};

unsafe extern "C" {
    fn strtol(s: *const c_char, end: *mut *mut c_char, base: i32) -> c_long;
}

fn main() {
    // Rust -> C: CString::new fails if the string contains a NUL byte
    println!("{:?}", CString::new("a\0b").is_err());
    let input = CString::new("ff rest").unwrap();
    let mut end: *mut c_char = std::ptr::null_mut();
    // SAFETY: input is NUL-terminated; strtol sets `end` inside it
    let value = unsafe { strtol(input.as_ptr(), &mut end, 16) };
    // C -> Rust: wrap the remaining C string without copying
    // SAFETY: end points into input, which is still alive and NUL-terminated
    let rest: &CStr = unsafe { CStr::from_ptr(end) };
    println!("{value} {:?}", rest.to_str().unwrap());
    let literal: &CStr = c"literal";            // C string literals (Rust 1.77)
    println!("{}", literal.to_bytes().len());
}
```

```output
true
255 " rest"
7
```

> **Pitfall:** `CString::new(s).unwrap().as_ptr()` in one expression is a dangling pointer: the `CString`
> is a temporary, freed at the end of the statement. Bind it to a variable that outlives the C call, exactly
> as you would keep a `std::string` alive while a C API uses its `c_str()`.

## Callbacks: C calling Rust

A C function that takes a function pointer can be given a Rust function declared `extern "C"`. The
classic: `qsort`.

:::compare Sorting with qsort and a callback
```cpp run
#include <cstdlib>
#include <iostream>

struct Score { int points; int id; };

int main() {
    Score s[] = {{50, 3}, {80, 1}, {50, 2}, {90, 4}};
    // a captureless lambda converts to a C function pointer
    std::qsort(s, 4, sizeof(Score), [](const void* a, const void* b) {
        auto x = static_cast<const Score*>(a), y = static_cast<const Score*>(b);
        if (x->points != y->points) return y->points - x->points; // descending
        return x->id - y->id;
    });
    for (const Score& e : s) std::cout << e.id << ':' << e.points << ' ';
    std::cout << '\n';
}
```

```output
4:90 1:80 2:50 3:50 
```

```rust run
use std::cmp::Ordering;
use std::ffi::{c_int, c_void};

#[repr(C)]
struct Score { points: i32, id: i32 }

unsafe extern "C" {
    fn qsort(base: *mut c_void, n: usize, size: usize,
             cmp: extern "C" fn(*const c_void, *const c_void) -> c_int);
}

extern "C" fn by_points(a: *const c_void, b: *const c_void) -> c_int {
    // SAFETY: qsort passes pointers to elements of our Score array
    let (x, y) = unsafe { (&*(a as *const Score), &*(b as *const Score)) };
    match y.points.cmp(&x.points).then(x.id.cmp(&y.id)) {
        Ordering::Less => -1, Ordering::Equal => 0, Ordering::Greater => 1,
    }
}

fn main() {
    let mut s = [Score { points: 50, id: 3 }, Score { points: 80, id: 1 },
                 Score { points: 50, id: 2 }, Score { points: 90, id: 4 }];
    // SAFETY: base/n/size describe `s`; by_points matches qsort's contract
    unsafe { qsort(s.as_mut_ptr().cast(), s.len(), size_of::<Score>(), by_points) };
    for e in &s { print!("{}:{} ", e.id, e.points); }
    println!();
}
```

```output
4:90 1:80 2:50 3:50 
```
:::

(In real Rust code you would call `s.sort_by(...)`, which is safe, generic and usually faster because the
comparison is inlined instead of called through a pointer.) Note `Ordering::then` instead of subtraction:
the C++ comparator's `y->points - x->points` overflows for large values, a classic qsort bug.

> **Warning:** A panic must not unwind out of an `extern "C"` function into C code. Since Rust 1.81, a panic
> that reaches an `extern "C"` boundary **aborts** the process. If a callback can fail, catch the panic with
> `std::panic::catch_unwind` inside it and return an error code. (If you really need unwinding across the
> boundary, there is `extern "C-unwind"`.) The C++ rule is the same: an exception must not propagate through
> C frames.

## Exporting Rust functions

To let C or C++ call Rust, give a function C linkage and an unmangled name:

:::compare Exporting a function with C linkage
```cpp run
#include <cstdint>
#include <iostream>

// extern "C": no C++ name mangling, C calling convention
extern "C" std::int32_t clamp_add(std::int32_t a, std::int32_t b) {
    std::int64_t r = static_cast<std::int64_t>(a) + b;
    if (r > INT32_MAX) return INT32_MAX;
    if (r < INT32_MIN) return INT32_MIN;
    return static_cast<std::int32_t>(r);
}

int main() {
    std::cout << clamp_add(2, 3) << ' ' << clamp_add(INT32_MAX, 1) << '\n';
}
```

```output
5 2147483647
```

```rust run
// the symbol `clamp_add` is visible to the linker exactly as written;
// edition 2024 writes no_mangle as unsafe(no_mangle): a clashing
// symbol name would be undefined behavior
#[unsafe(no_mangle)]
pub extern "C" fn clamp_add(a: i32, b: i32) -> i32 {
    a.saturating_add(b)
}

fn main() {
    println!("{} {}", clamp_add(2, 3), clamp_add(i32::MAX, 1));
}
```

```output
5 2147483647
```
:::

A C++ program would then declare `extern "C" int32_t clamp_add(int32_t, int32_t);` and link against the Rust
library, built with `crate-type = ["staticlib"]` or `["cdylib"]` in `Cargo.toml`.

### Ownership across the boundary

Each side must free memory with **its own** allocator. The usual pattern for objects is an **opaque
handle**: Rust allocates with `Box`, hands out a raw pointer, and exports a matching `free` function.

```rust
pub struct Parser { /* fields invisible to C */ }

#[unsafe(no_mangle)]
pub extern "C" fn parser_new() -> *mut Parser {
    Box::into_raw(Box::new(Parser { /* ... */ }))
}

/// # Safety
/// `p` must come from `parser_new` and not have been freed. Null is allowed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn parser_free(p: *mut Parser) {
    if !p.is_null() {
        drop(unsafe { Box::from_raw(p) });
    }
}
```

The C++ side wraps the handle in a `std::unique_ptr<Parser, decltype(&parser_free)>`, and RAII holds on
both sides of the boundary.

## Tools for real projects

Writing declarations by hand doesn't scale and is error-prone. The ecosystem has three main tools:

- **bindgen** reads C (and some C++) headers with libclang and generates the `unsafe extern "C"` block and
  `repr(C)` structs. It usually runs from a `build.rs`.
- **cbindgen** goes the other way: it reads your Rust crate and generates a C or C++ header for the
  `extern "C"` functions and `repr(C)` types you export.
- **cxx** generates **both** sides of a safe bridge for C++ specifically. You describe the interface once
  in a `#[cxx::bridge]` module; it understands `std::string`, `std::unique_ptr`, `std::vector`, `&str`,
  `Box`, `Vec` and `Result` (mapped to exceptions), and checks both sides at compile time, so most calls
  need no `unsafe` at all:

```rust
#[cxx::bridge]
mod ffi {
    unsafe extern "C++" {
        include!("engine/include/blob.h");
        type BlobStore;                                    // opaque C++ type
        fn new_blob_store() -> UniquePtr<BlobStore>;
        fn put(self: Pin<&mut BlobStore>, data: &[u8]) -> u64;
    }
    extern "Rust" {
        fn checksum(data: &[u8]) -> u32;                  // callable from C++
    }
}
```

Projects mixing large C++ and Rust code bases commonly use cxx, or similar generators such as autocxx, for
exactly this reason.

:::quiz
Why does a struct passed to C need `#[repr(C)]`?

- [ ] Without it, the struct can't contain raw pointers
- [x] Rust's default layout is unspecified: fields may be reordered and padding may differ from C's
- [ ] `repr(C)` makes the struct `Send`
- [ ] C functions can only take structs smaller than 16 bytes

`repr(C)` fixes the layout to the C rules (declaration order, C padding). Without it, `{u8, u32, u8}` is 8
bytes in Rust and 12 in C.
:::

:::quiz
What is wrong with `let p = CString::new("hi").unwrap().as_ptr(); unsafe { puts(p) };`?

- [ ] `CString::new` doesn't add a NUL terminator
- [x] The `CString` is a temporary dropped at the end of the first statement, so `p` dangles
- [ ] `as_ptr` requires `unsafe`
- [ ] Nothing: the string literal lives forever

The pointer borrows from the temporary `CString`, which is freed immediately. Bind the `CString` to a
variable that lives across the call.
:::

:::exercise Calling C string functions {easy}
For each input token, convert it to a `CString` and call the C library's `strlen` and `atoi` on it
(declared yourself in an `unsafe extern "C"` block).

**Input:** whitespace-separated tokens (no NUL bytes).
**Output:** `TOKEN: strlen L, atoi V` per token. (`atoi` parses an optional sign and leading digits, and
returns 0 when there are none.)

```rust starter
use std::ffi::CString;
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for tok in input.split_whitespace() {
        let c = CString::new(tok).unwrap();
        println!("{tok}: strlen {}, atoi 0", c.as_bytes().len());
    }
}
```

```rust solution
use std::ffi::{c_char, c_int, CString};
use std::io::Read;

unsafe extern "C" {
    fn strlen(s: *const c_char) -> usize;
    fn atoi(s: *const c_char) -> c_int;
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for tok in input.split_whitespace() {
        let c = CString::new(tok).unwrap();
        // SAFETY: c is a valid NUL-terminated string that lives across both calls
        let (len, value) = unsafe { (strlen(c.as_ptr()), atoi(c.as_ptr())) };
        println!("{tok}: strlen {len}, atoi {value}");
    }
}
```

```hint
Declare `fn strlen(s: *const c_char) -> usize;` and `fn atoi(s: *const c_char) -> c_int;` inside
`unsafe extern "C" { ... }`, and keep the `CString` in a variable while you call them.
```

```stdin
42 -7abc hello +15
```

```expected
42: strlen 2, atoi 42
-7abc: strlen 5, atoi -7
hello: strlen 5, atoi 0
+15: strlen 3, atoi 15
```

```stdin
007 émoji
```

```expected hidden
007: strlen 3, atoi 7
émoji: strlen 6, atoi 0
```

```checks
must unsafe\s+extern\s+" :: Declare the C functions in an unsafe extern "C" block.
must \bstrlen\s*\( :: Call strlen.
must \batoi\s*\( :: Call atoi.
```
:::

:::exercise Port a qsort call {medium}
Port this C++ program to Rust, **keeping** the call to the C library's `qsort` with a callback (the goal is
practicing FFI, even though `sort_by` would be better Rust).

```cpp
#include <cstdlib>
#include <iostream>
#include <vector>

struct Interval { long long start, end; };

int by_length_then_start(const void* a, const void* b) {
    auto x = static_cast<const Interval*>(a), y = static_cast<const Interval*>(b);
    long long lx = x->end - x->start, ly = y->end - y->start;
    if (lx != ly) return lx < ly ? -1 : 1;
    if (x->start != y->start) return x->start < y->start ? -1 : 1;
    return 0;
}

int main() {
    std::vector<Interval> v;
    for (long long s, e; std::cin >> s >> e;) v.push_back({s, e});
    std::qsort(v.data(), v.size(), sizeof(Interval), by_length_then_start);
    for (const Interval& i : v) std::cout << '[' << i.start << ", " << i.end << ") len " << i.end - i.start << '\n';
}
```

**Input:** pairs `START END` with `START <= END` (values fit in `i64`, lengths too).
**Output:** exactly what the C++ program prints.

```rust starter
use std::io::Read;

struct Interval {
    start: i64,
    end: i64,
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let n: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let v: Vec<Interval> = n.chunks(2).map(|c| Interval { start: c[0], end: c[1] }).collect();
    for i in &v {
        println!("[{}, {}) len {}", i.start, i.end, i.end - i.start);
    }
}
```

```rust solution
use std::ffi::{c_int, c_void};
use std::io::Read;

#[repr(C)]
struct Interval {
    start: i64,
    end: i64,
}

unsafe extern "C" {
    fn qsort(base: *mut c_void, n: usize, size: usize, cmp: extern "C" fn(*const c_void, *const c_void) -> c_int);
}

extern "C" fn by_length_then_start(a: *const c_void, b: *const c_void) -> c_int {
    // SAFETY: qsort passes pointers to elements of the Interval array
    let (x, y) = unsafe { (&*(a as *const Interval), &*(b as *const Interval)) };
    let key = |i: &Interval| (i.end - i.start, i.start);
    key(x).cmp(&key(y)) as c_int
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let n: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let mut v: Vec<Interval> = n.chunks(2).map(|c| Interval { start: c[0], end: c[1] }).collect();
    // SAFETY: base/len/size describe v's buffer; the comparator matches the element type
    unsafe { qsort(v.as_mut_ptr().cast(), v.len(), size_of::<Interval>(), by_length_then_start) };
    for i in &v {
        println!("[{}, {}) len {}", i.start, i.end, i.end - i.start);
    }
}
```

```hint
`Ordering` is `#[repr(i8)]` with `Less = -1`, `Equal = 0`, `Greater = 1`, so `ordering as c_int` gives
exactly what `qsort` expects.
```

```hint
Calling `qsort` on an empty vector is fine: `v.as_mut_ptr()` is a valid (dangling but aligned) pointer and
`n` is 0.
```

```stdin
5 9
0 2
3 5
-4 4
```

```expected
[0, 2) len 2
[3, 5) len 2
[5, 9) len 4
[-4, 4) len 8
```

```stdin
```

```expected
```

```stdin
10 10
-9000000000000000000 0
2 2
1 3
```

```expected hidden
[2, 2) len 0
[10, 10) len 0
[1, 3) len 2
[-9000000000000000000, 0) len 9000000000000000000
```

```checks
must qsort :: Keep the qsort call.
must extern\s+"[^"]*"\s+fn :: Write the comparator as an extern "C" fn.
must repr\(C\) :: Give the element type C layout.
mustnot sort_by|sort_unstable|\.sort\(\) :: The point is calling qsort.
```
:::

:::exercise An opaque-handle C API {hard}
Write both halves of a C-style library boundary in one program.

**Library side:** a `pub struct Stats { count: i64, sum: i64, min: i64, max: i64 }` (not `repr(C)`: C only
sees pointers to it) and four exported functions:

```rust
#[unsafe(no_mangle)] pub extern "C" fn stats_new() -> *mut Stats
#[unsafe(no_mangle)] pub unsafe extern "C" fn stats_push(h: *mut Stats, x: i64) -> i32
#[unsafe(no_mangle)] pub unsafe extern "C" fn stats_summary(h: *const Stats, out: *mut [i64; 4]) -> i32
#[unsafe(no_mangle)] pub unsafe extern "C" fn stats_free(h: *mut Stats)
```

Return codes: `0` success, `-1` null handle or null `out`, `-2` (`stats_summary` only) no values yet, `-3`
the sum overflowed (`stats_push` must catch the overflow **panic** with `catch_unwind` inside the function
and leave the stats unchanged, since a panic must never cross an `extern "C"` boundary). `stats_summary`
writes `[count, sum, min, max]`. `stats_free` accepts null.

**Application side:** a safe RAII wrapper `struct Handle(*mut Stats)` with `new`, `push -> Result<(), i32>`,
`summary -> Result<[i64; 4], i32>`, and `Drop` calling `stats_free`.

**Input:** commands: `new NAME` (replacing an existing handle of that name frees the old one), `push NAME X`,
`summary NAME`, `free NAME`, and `raw-null` (call `stats_push` and `stats_summary` with null pointers and
print their codes as `null push -1, null summary -1`).
**Output:** for `push`, nothing or `error -3`; for `summary`, `NAME: count C sum S min A max B` or
`NAME: error -2`; for commands on a name with no live handle, `no handle NAME`. At the end print
`live handles: N` and `freed: F` (the number of `stats_free` calls on non-null handles, counted with a
static atomic; handles still live at the end must be freed too, before printing).

```rust starter
use std::io::BufRead;

pub struct Stats {
    count: i64,
    sum: i64,
    min: i64,
    max: i64,
}

fn main() {
    let s = Stats { count: 0, sum: 0, min: 0, max: 0 };
    let _ = (s.count, s.sum, s.min, s.max);
    for line in std::io::stdin().lock().lines() {
        let _ = line.unwrap();
    }
    println!("live handles: 0");
}
```

```rust solution
use std::collections::BTreeMap;
use std::io::BufRead;
use std::panic::{self, AssertUnwindSafe};
use std::sync::atomic::{AtomicUsize, Ordering};

static FREED: AtomicUsize = AtomicUsize::new(0);

// ---------- library side ----------
pub struct Stats {
    count: i64,
    sum: i64,
    min: i64,
    max: i64,
}

#[unsafe(no_mangle)]
pub extern "C" fn stats_new() -> *mut Stats {
    Box::into_raw(Box::new(Stats { count: 0, sum: 0, min: i64::MAX, max: i64::MIN }))
}

/// # Safety
/// `h` must be null or a live handle from `stats_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn stats_push(h: *mut Stats, x: i64) -> i32 {
    // SAFETY: the caller guarantees h is null or live
    let Some(s) = (unsafe { h.as_mut() }) else { return -1 };
    let result = panic::catch_unwind(AssertUnwindSafe(|| s.sum + x)); // may overflow-panic
    match result {
        Ok(sum) => {
            s.sum = sum;
            s.count += 1;
            s.min = s.min.min(x);
            s.max = s.max.max(x);
            0
        }
        Err(_) => -3,
    }
}

/// # Safety
/// `h` must be null or a live handle; `out` must be null or valid for writes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn stats_summary(h: *const Stats, out: *mut [i64; 4]) -> i32 {
    // SAFETY: the caller guarantees both pointers are null or valid
    let (Some(s), Some(out)) = (unsafe { h.as_ref() }, unsafe { out.as_mut() }) else { return -1 };
    if s.count == 0 {
        return -2;
    }
    *out = [s.count, s.sum, s.min, s.max];
    0
}

/// # Safety
/// `h` must be null or a live handle from `stats_new`; it is invalid afterwards.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn stats_free(h: *mut Stats) {
    if !h.is_null() {
        FREED.fetch_add(1, Ordering::Relaxed);
        // SAFETY: h came from Box::into_raw in stats_new and is freed once
        drop(unsafe { Box::from_raw(h) });
    }
}

// ---------- application side ----------
struct Handle(*mut Stats);

impl Handle {
    fn new() -> Self {
        Handle(stats_new())
    }
    fn push(&mut self, x: i64) -> Result<(), i32> {
        // SAFETY: self.0 is live for as long as the Handle exists
        match unsafe { stats_push(self.0, x) } {
            0 => Ok(()),
            e => Err(e),
        }
    }
    fn summary(&self) -> Result<[i64; 4], i32> {
        let mut out = [0; 4];
        // SAFETY: self.0 is live; out is a valid local
        match unsafe { stats_summary(self.0, &mut out) } {
            0 => Ok(out),
            e => Err(e),
        }
    }
}

impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: the Handle owns the pointer and frees it exactly once
        unsafe { stats_free(self.0) };
    }
}

fn main() {
    panic::set_hook(Box::new(|_| {}));
    let mut handles: BTreeMap<String, Handle> = BTreeMap::new();
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["new", name] => {
                handles.insert(name.to_string(), Handle::new());
            }
            ["raw-null"] => {
                // SAFETY: null is explicitly allowed by both functions
                let (a, b) = unsafe { (stats_push(std::ptr::null_mut(), 1), stats_summary(std::ptr::null(), std::ptr::null_mut())) };
                println!("null push {a}, null summary {b}");
            }
            [cmd, name, rest @ ..] => {
                let Some(h) = handles.get_mut(*name) else {
                    println!("no handle {name}");
                    continue;
                };
                match *cmd {
                    "push" => {
                        if let Err(e) = h.push(rest[0].parse().unwrap()) {
                            println!("error {e}");
                        }
                    }
                    "summary" => match h.summary() {
                        Ok([c, s, a, b]) => println!("{name}: count {c} sum {s} min {a} max {b}"),
                        Err(e) => println!("{name}: error {e}"),
                    },
                    "free" => {
                        handles.remove(*name);
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }
    println!("live handles: {}", handles.len());
    drop(handles);
    println!("freed: {}", FREED.load(Ordering::Relaxed));
}
```

```hint
`ptr.as_mut()` / `ptr.as_ref()` return `None` for null, which handles the `-1` cases in one `let ... else`.
```

```hint
`catch_unwind(AssertUnwindSafe(|| s.sum + x))` turns the overflow panic into an `Err`. Compute the new sum
first and only update the fields once it succeeded, so a failed push changes nothing.
```

```hint
`Drop` on the wrapper gives you the counting for free: removing a `Handle` from the map, replacing it, or
dropping the map all call `stats_free`.
```

```stdin
new a
push a 5
push a -3
push a 10
summary a
new b
summary b
raw-null
free a
summary a
```

```expected
a: count 3 sum 12 min -3 max 10
b: error -2
null push -1, null summary -1
no handle a
live handles: 1
freed: 2
```

```stdin
new big
push big 9223372036854775807
push big 1
push big -9223372036854775807
summary big
new big
summary big
push nobody 3
```

```expected
error -3
big: count 2 sum 0 min -9223372036854775807 max 9223372036854775807
big: error -2
no handle nobody
live handles: 1
freed: 2
```

```stdin
new x
new y
new z
push y 1
free z
summary y
free z
```

```expected hidden
y: count 1 sum 1 min 1 max 1
no handle z
live handles: 2
freed: 3
```

```checks
must #\[unsafe\(no_mangle\)\] :: Export the library functions with #[unsafe(no_mangle)].
must extern\s+"[^"]*"\s+fn\s+stats_new :: Export stats_new with the C ABI.
must catch_unwind :: Keep panics from crossing the extern "C" boundary.
must impl\s+Drop\s+for\s+Handle :: Free the handle in Drop.
```
:::
