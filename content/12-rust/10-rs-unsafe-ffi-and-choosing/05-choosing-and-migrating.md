---
title: Choosing Rust or C++, and Migrating
summary: An honest guide to when each language is the better choice, what C++ is doing about safety, and how real teams adopt Rust incrementally - new code first, narrow C ABI seams, errors and panics at the boundary, build integration, and differential testing and staged rollouts during a rewrite.
---

## Why this question exists

Memory-safety bugs (out-of-bounds accesses, use-after-free, data races, uninitialized reads) dominate
security vulnerabilities in large C and C++ code bases. Microsoft reported in 2019 that about 70% of the
vulnerabilities it fixes each year are memory-safety issues, and the Chromium project reported a similar
share (about 70%) for its serious security bugs. Government security agencies in several countries have
since published guidance encouraging memory-safe languages for new code.

Rust is the first memory-safe language without a garbage collector to reach wide industrial use, which
makes it the natural candidate where C++ used to be the only option. That doesn't make every C++ project a
candidate for a rewrite. The useful questions are **where** Rust pays off and **how** to introduce it
without stopping the world.

## When each language is the better choice

| Choose Rust when... | Choose (or stay with) C++ when... |
| --- | --- |
| the code parses untrusted input: network protocols, file formats, codecs, media | the code base is large, mature and well tested, and a rewrite would mostly re-create old bugs in new code |
| concurrency is central and data races would be costly | the domain's ecosystem is C++: game engines, Qt GUIs, CUDA and most GPU/HPC libraries, many simulation and finance stacks |
| it's a new service, CLI tool, library or embedded firmware with few legacy constraints | you rely on heavy compile-time programming, template metaprogramming or libraries with no Rust equivalent |
| you want one standard toolchain: build, packages, tests, docs, formatting, lints | the target platform's toolchain is C/C++ only, or a certified compiler is required |
| you ship to WebAssembly or need a small static binary | the team has deep C++ expertise and no time budget for learning a new language |

Some trade-offs cut both ways:

- **Compile times** are comparable: both are slow for large generic code. Rust's crate graph parallelizes
  well; C++ modules and precompiled headers help C++.
- **Hiring and training.** There are far more C++ programmers. C++ programmers typically become productive
  in Rust in weeks to months; the borrow checker is the main hurdle, and it teaches habits that also
  improve C++ code.
- **Ecosystem maturity.** crates.io is large and consistent, but some domains have no mature Rust library
  yet, and an FFI wrapper around a C++ library is then the pragmatic choice.

## What C++ is doing about safety

C++ is not standing still, and a fair comparison includes it:

- **Hardened standard libraries**: libstdc++'s `_GLIBCXX_ASSERTIONS` and libc++'s hardening modes turn
  `operator[]` out of bounds, `front()` on an empty container and similar errors into a trap instead of UB.
  C++26 standardizes a hardened library mode.
- **C++26** also adds contracts (`pre`, `post`, `contract_assert`) and turns reads of uninitialized local
  variables into "erroneous behavior" instead of undefined behavior.
- **Tools**: sanitizers (ASan, UBSan, TSan, MSan), static analyzers, fuzzers, and lifetime-checking
  annotations in some compilers.

These reduce risk without a rewrite, and every C++ project should use them. The structural difference
remains: they are **opt-in and mostly run-time checks**, they don't cover aliasing and lifetimes in
general, and they can't rule out data races at compile time.

:::compare An out-of-bounds index
```cpp
#define _GLIBCXX_ASSERTIONS   // opt-in hardening (or -D_GLIBCXX_ASSERTIONS)
#include <iostream>
#include <vector>

int main() {
    std::vector<int> v = {1, 2, 3};
    std::cout << "reading v[10]\n";
    std::cout << v[10] << '\n'; // hardened: aborts with an assertion message
                                // not hardened: undefined behavior
}
```

```rust run panics
fn main() {
    let v = vec![1, 2, 3];
    println!("reading v[10]");
    let i = std::hint::black_box(10);
    println!("{}", v[i]); // always: panics with "index out of bounds"
}
```

```output
reading v[10]
```
:::

## How teams migrate incrementally

Nobody rewrites a multi-million-line C++ code base at once. The approaches that have worked in public
projects share a few ideas.

**1. Write new code in Rust first.** Vulnerabilities concentrate in new and recently changed code; old code
that has been exercised for years has had most of its bugs found. Google has published data from Android
showing that after it started writing new native code in memory-safe languages (mainly Rust, alongside
Java and Kotlin), the share of memory-safety bugs among Android's vulnerabilities fell sharply (from 76% in
2019 to 24% in 2024), without rewriting the existing C++.

**2. Start with leaf components behind narrow interfaces.** Parsers, decoders, protocol handlers and
self-contained libraries have small APIs (bytes in, structured data out) and handle untrusted input, so they
are both easy to swap and valuable to harden. The Chromium project has allowed third-party Rust libraries
since 2023 for this kind of component.

**3. Use the platform's integration point.** The Linux kernel added initial Rust support in version 6.1
(December 2022); it is used for new drivers, which talk to the rest of the kernel through carefully written
safe abstractions over the C APIs. Each project draws its own boundary; the principle is the same.

**4. Design the seam.** The boundary between languages is where bugs hide:

- keep it **narrow** and **coarse-grained** (a few calls doing a lot of work, not chatty per-element calls);
- use **C ABI types** or a generator (cxx, bindgen, cbindgen) so both sides agree on layout;
- make **ownership explicit**: who allocates, who frees, with which function;
- never let a **panic or exception** cross it: catch and convert to error codes.

:::compare A C ABI seam that both sides can implement
```cpp run
#include <cstdint>
#include <cstring>
#include <iostream>

// int parse_port(const char* s, uint16_t* out): 0 ok, -1 null, -2 invalid
extern "C" int parse_port(const char* s, std::uint16_t* out) {
    if (!s || !out) return -1;
    std::size_t n = std::strlen(s);
    if (n == 0 || n > 5) return -2;
    std::uint32_t v = 0;
    for (std::size_t i = 0; i < n; ++i) {
        if (s[i] < '0' || s[i] > '9') return -2;
        v = v * 10 + static_cast<std::uint32_t>(s[i] - '0');
    }
    if (v == 0 || v > 65535) return -2;
    *out = static_cast<std::uint16_t>(v);
    return 0;
}

int main() {
    for (const char* s : {"8080", "0", "70000", "80a", ""}) {
        std::uint16_t port = 0;
        int rc = parse_port(s, &port);
        std::cout << '"' << s << "\" -> " << rc << ' ' << port << '\n';
    }
    std::cout << "null -> " << parse_port(nullptr, nullptr) << '\n';
}
```

```output
"8080" -> 0 8080
"0" -> -2 0
"70000" -> -2 0
"80a" -> -2 0
"" -> -2 0
null -> -1
```

```rust run
use std::ffi::{c_char, c_int, CStr};

/// The same contract, implemented in Rust.
///
/// # Safety
/// `s` must be null or a valid C string; `out` null or valid for writes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn parse_port(s: *const c_char, out: *mut u16) -> c_int {
    if s.is_null() || out.is_null() {
        return -1;
    }
    // SAFETY: s is a valid C string per the contract
    let bytes = unsafe { CStr::from_ptr(s) }.to_bytes();
    let parsed = std::str::from_utf8(bytes).ok()
        .filter(|t| !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|t| t.parse::<u16>().ok())
        .filter(|&p| p != 0);
    match parsed {
        Some(p) => {
            // SAFETY: out is valid for writes per the contract
            unsafe { *out = p };
            0
        }
        None => -2,
    }
}

fn main() {
    for s in [c"8080", c"0", c"70000", c"80a", c""] {
        let mut port = 0u16;
        // SAFETY: both pointers are valid
        let rc = unsafe { parse_port(s.as_ptr(), &mut port) };
        println!("{s:?} -> {rc} {port}");
    }
    // SAFETY: null is allowed by the contract
    println!("null -> {}", unsafe { parse_port(std::ptr::null(), std::ptr::null_mut()) });
}
```

```output
"8080" -> 0 8080
"0" -> -2 0
"70000" -> -2 0
"80a" -> -2 0
"" -> -2 0
null -> -1
```
:::

The C++ caller can't tell which implementation it links against, which is exactly what allows swapping
one for the other. Inside, the Rust version gets to use safe parsing (`parse::<u16>` rejects values above
65535 by itself); only the pointer handling at the edge is `unsafe`.

**5. Integrate the builds.** Cargo can build a `staticlib` that CMake links (the Corrosion project
automates this), Bazel has `rules_rust`, and large projects such as Chromium and Android drive `rustc` from
their own build systems. Pick one owner for the final link.

**6. Prove equivalence while you switch.** A rewrite should not change behavior by accident:

- **differential testing** runs the old and new implementations on the same inputs (from tests, fuzzers
  or recorded production traffic) and reports every difference;
- **shadow mode** runs the new implementation in production alongside the old one, serving the old
  result and logging mismatches;
- **staged rollout** then serves the new result to a growing percentage of users, chosen by a stable hash
  so each user consistently sees one implementation, with an instant switch back.

The exercises below implement these last two techniques.

:::quiz
A team maintains a 2-million-line C++ application that is well tested and has a stable bug rate. Which
migration plan best matches the experience of projects that adopted Rust successfully?

- [ ] Freeze features for a year and rewrite everything in Rust
- [x] Write new components in Rust behind narrow C ABI or cxx interfaces, starting with parsers and other code that handles untrusted input
- [ ] Translate the code base automatically to Rust with `unsafe` everywhere, then clean it up
- [ ] Keep everything in C++, because mixing languages is never worth it

Incremental adoption focused on new code and high-risk components captures most of the benefit at a
fraction of the risk; old, well-exercised code is where memory-safety bugs are least dense.
:::

:::quiz
Why must a Rust function exported with `extern "C"` not let a panic escape?

- [ ] Panics are not allowed in `#[unsafe(no_mangle)]` functions
- [x] Unwinding through C or C++ frames is not supported by the C ABI; Rust aborts the process if it reaches an `extern "C"` boundary
- [ ] C++ converts the panic into a `std::exception` automatically
- [ ] The panic message would be printed twice

Catch panics with `catch_unwind` inside the exported function and translate them into an error code, the
same way C++ code catches exceptions before returning to C.
:::

:::exercise Differential testing a port {medium}
`legacy_normalize` below is a line-by-line translation of an old C function that normalizes Unix paths.
Write `normalize`, an idiomatic replacement (split on `/`, use a `Vec` as a stack, no index arithmetic), and
complete the harness that runs both on every input path and reports differences.

Rules (which the legacy code implements): repeated slashes collapse; `.` segments disappear; `..` removes
the previous segment if there is one that isn't `..`; at the root of an absolute path `..` is dropped; in a
relative path, leading `..` are kept; an absolute path keeps its leading `/`; an empty relative result is
`.`; trailing slashes are removed (except for `/` itself).

**Input:** one path per line (non-empty, no spaces).
**Output:** `PATH -> RESULT` for each path using the new function, followed by ` [MISMATCH legacy=X]` if the
legacy function disagrees; then `mismatches: N`.

```rust starter
use std::io::BufRead;

// Line-by-line translation of the legacy C code: keep it as is.
fn legacy_normalize(path: &str) -> String {
    let b = path.as_bytes();
    let abs = !b.is_empty() && b[0] == b'/';
    let mut parts: Vec<String> = Vec::new();
    let mut i = 0;
    while i < b.len() {
        while i < b.len() && b[i] == b'/' {
            i += 1;
        }
        let start = i;
        while i < b.len() && b[i] != b'/' {
            i += 1;
        }
        let seg = &path[start..i];
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            if !parts.is_empty() && parts[parts.len() - 1] != ".." {
                parts.pop();
            } else if !abs {
                parts.push(seg.to_string());
            }
            continue;
        }
        parts.push(seg.to_string());
    }
    let mut out = String::new();
    if abs {
        out.push('/');
    }
    for (k, p) in parts.iter().enumerate() {
        if k > 0 {
            out.push('/');
        }
        out.push_str(p);
    }
    if out.is_empty() {
        out.push('.');
    }
    out
}

fn normalize(path: &str) -> String {
    path.to_string()
}

fn main() {
    let mut mismatches = 0;
    for line in std::io::stdin().lock().lines() {
        let path = line.unwrap();
        let new = normalize(&path);
        println!("{path} -> {new}");
        let _ = legacy_normalize(&path);
    }
    println!("mismatches: {mismatches}");
    mismatches += 0;
    let _ = mismatches;
}
```

```rust solution
use std::io::BufRead;

// Line-by-line translation of the legacy C code: keep it as is.
fn legacy_normalize(path: &str) -> String {
    let b = path.as_bytes();
    let abs = !b.is_empty() && b[0] == b'/';
    let mut parts: Vec<String> = Vec::new();
    let mut i = 0;
    while i < b.len() {
        while i < b.len() && b[i] == b'/' {
            i += 1;
        }
        let start = i;
        while i < b.len() && b[i] != b'/' {
            i += 1;
        }
        let seg = &path[start..i];
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            if !parts.is_empty() && parts[parts.len() - 1] != ".." {
                parts.pop();
            } else if !abs {
                parts.push(seg.to_string());
            }
            continue;
        }
        parts.push(seg.to_string());
    }
    let mut out = String::new();
    if abs {
        out.push('/');
    }
    for (k, p) in parts.iter().enumerate() {
        if k > 0 {
            out.push('/');
        }
        out.push_str(p);
    }
    if out.is_empty() {
        out.push('.');
    }
    out
}

fn normalize(path: &str) -> String {
    let abs = path.starts_with('/');
    let mut stack: Vec<&str> = Vec::new();
    for seg in path.split('/') {
        match seg {
            "" | "." => {}
            ".." => match stack.last() {
                Some(&last) if last != ".." => {
                    stack.pop();
                }
                _ if !abs => stack.push(".."),
                _ => {}
            },
            s => stack.push(s),
        }
    }
    let joined = stack.join("/");
    match (abs, joined.is_empty()) {
        (true, _) => format!("/{joined}"),
        (false, true) => ".".to_string(),
        (false, false) => joined,
    }
}

fn main() {
    let mut mismatches = 0;
    for line in std::io::stdin().lock().lines() {
        let path = line.unwrap();
        let new = normalize(&path);
        let old = legacy_normalize(&path);
        if new == old {
            println!("{path} -> {new}");
        } else {
            mismatches += 1;
            println!("{path} -> {new} [MISMATCH legacy={old}]");
        }
    }
    println!("mismatches: {mismatches}");
}
```

```hint
`path.split('/')` yields empty strings for repeated, leading and trailing slashes; treat them like `.`.
```

```hint
A `match` on `stack.last()` with a guard handles the three `..` cases: pop a normal segment; push `..` in a
relative path; drop it at the root of an absolute path.
```

```stdin
/usr//local/./bin/
a/b/../../..
/../etc
./
```

```expected
/usr//local/./bin/ -> /usr/local/bin
a/b/../../.. -> ..
/../etc -> /etc
./ -> .
mismatches: 0
```

```stdin
../../x/../y
/
```

```expected hidden
../../x/../y -> ../../y
/ -> /
mismatches: 0
```

```stdin
//a//b//
x/./y/../z/..
```

```expected hidden
//a//b// -> /a/b
x/./y/../z/.. -> x
mismatches: 0
```

```checks
must split\('/'\) :: Split the path on '/'.
must legacy_normalize\(&path\)|legacy_normalize\( :: Run the legacy function too.
```
:::

:::exercise Staged rollout with shadow mode {hard}
Simulate a staged migration from a legacy implementation to a new one, with percentage rollouts and shadow
comparisons. The two implementations of each route are given; you write the router.

**Input:** lines of three kinds, processed in order:

- `migrate ROUTE PERCENT`: from now on, users whose bucket is below `PERCENT` (0 to 100) are served by the
  new implementation of `ROUTE`; a later `migrate` for the same route replaces the percentage.
- `shadow ROUTE on|off`: while on, every request to `ROUTE` also runs the **other** implementation and
  compares the results.
- `req ROUTE USER ARG`: a request (`ARG` is a non-negative integer below 10^12).

A user's **bucket** is `fnv1a64(USER) % 100`, where `fnv1a64` starts at `0xcbf29ce484222325` and for each byte
does `h ^= byte; h = h.wrapping_mul(0x100000001b3)`.

**Output:** for each request, numbered from 1: `#N ROUTE USER -> VALUE (legacy|new)`, followed by
` MISMATCH other=V` if shadowing is on and the other implementation returned something different. A request
to a route with no implementations prints `#N ROUTE USER -> 404`. At the end:
`served legacy L, new W, mismatches M, 404 F`.

```rust starter
use std::io::BufRead;

fn legacy(route: &str, arg: u64) -> Option<u64> {
    match route {
        "price" => Some(arg * 108 / 100),
        "discount" => Some(arg - arg / 10),
        "points" => Some(arg / 100 * 3),
        _ => None,
    }
}

fn new_impl(route: &str, arg: u64) -> Option<u64> {
    match route {
        "price" => Some((arg * 108 + 50) / 100),
        "discount" => Some(arg * 9 / 10),
        "points" => Some(arg / 100 * 3),
        _ => None,
    }
}

fn main() {
    for line in std::io::stdin().lock().lines() {
        let _ = line.unwrap();
    }
    let _ = (legacy("price", 1), new_impl("price", 1));
    println!("served legacy 0, new 0, mismatches 0, 404 0");
}
```

```rust solution
use std::collections::{BTreeMap, BTreeSet};
use std::io::BufRead;

fn legacy(route: &str, arg: u64) -> Option<u64> {
    match route {
        "price" => Some(arg * 108 / 100),
        "discount" => Some(arg - arg / 10),
        "points" => Some(arg / 100 * 3),
        _ => None,
    }
}

fn new_impl(route: &str, arg: u64) -> Option<u64> {
    match route {
        "price" => Some((arg * 108 + 50) / 100),
        "discount" => Some(arg * 9 / 10),
        "points" => Some(arg / 100 * 3),
        _ => None,
    }
}

fn fnv1a64(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn main() {
    let mut rollout: BTreeMap<String, u64> = BTreeMap::new();
    let mut shadowed: BTreeSet<String> = BTreeSet::new();
    let (mut n, mut served_legacy, mut served_new, mut mismatches, mut not_found) = (0, 0, 0, 0, 0);
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["migrate", route, pct] => {
                rollout.insert(route.to_string(), pct.parse().unwrap());
            }
            ["shadow", route, state] => {
                if *state == "on" {
                    shadowed.insert(route.to_string());
                } else {
                    shadowed.remove(*route);
                }
            }
            ["req", route, user, arg] => {
                n += 1;
                let arg: u64 = arg.parse().unwrap();
                let use_new = fnv1a64(user) % 100 < rollout.get(*route).copied().unwrap_or(0);
                let (primary, other) = if use_new {
                    (new_impl(route, arg), legacy(route, arg))
                } else {
                    (legacy(route, arg), new_impl(route, arg))
                };
                let Some(value) = primary else {
                    not_found += 1;
                    println!("#{n} {route} {user} -> 404");
                    continue;
                };
                let which = if use_new {
                    served_new += 1;
                    "new"
                } else {
                    served_legacy += 1;
                    "legacy"
                };
                print!("#{n} {route} {user} -> {value} ({which})");
                if shadowed.contains(*route)
                    && let Some(o) = other
                    && o != value
                {
                    mismatches += 1;
                    print!(" MISMATCH other={o}");
                }
                println!();
            }
            _ => {}
        }
    }
    println!("served legacy {served_legacy}, new {served_new}, mismatches {mismatches}, 404 {not_found}");
}
```

```hint
Store the rollout percentage per route in a map (missing means 0%) and the shadowed routes in a set. The
user's bucket decides which implementation is primary; the other one is only consulted in shadow mode.
```

```hint
Hash the user string's bytes exactly as specified, with `wrapping_mul`; plain `*` would panic on overflow
here.
```

```stdin
req price alice 1000
shadow price on
req price alice 1010
migrate price 100
req price bob 1010
req refund bob 5
```

```expected
#1 price alice -> 1080 (legacy)
#2 price alice -> 1090 (legacy) MISMATCH other=1091
#3 price bob -> 1091 (new) MISMATCH other=1090
#4 refund bob -> 404
served legacy 2, new 1, mismatches 2, 404 1
```

```stdin
migrate discount 50
shadow discount on
req discount u1 15
req discount dan 15
req discount u5 15
req discount ben 20
shadow discount off
req discount dan 15
```

```expected
#1 discount u1 -> 13 (new) MISMATCH other=14
#2 discount dan -> 14 (legacy) MISMATCH other=13
#3 discount u5 -> 14 (legacy) MISMATCH other=13
#4 discount ben -> 18 (new)
#5 discount dan -> 14 (legacy)
served legacy 3, new 2, mismatches 3, 404 0
```

```stdin
migrate points 30
shadow points on
req points kim 999
req points dave 12345
migrate points 0
migrate price 100
shadow price on
req price erin 0
req points dave 12345
req nothing x 1
```

```expected hidden
#1 points kim -> 27 (new)
#2 points dave -> 369 (legacy)
#3 price erin -> 0 (new)
#4 points dave -> 369 (legacy)
#5 nothing x -> 404
served legacy 2, new 2, mismatches 0, 404 1
```

```checks
must wrapping_mul :: Compute the FNV-1a hash with wrapping_mul.
mustnot HashMap|HashSet :: Use ordered collections.
```
:::
