---
title: Crates, Cargo and Editions
summary: Crates as the unit of compilation, Cargo.toml, dependencies and semantic versioning, Cargo.lock, features, workspaces and build profiles next to CMake, vcpkg and Conan, and how editions let Rust change the language without breaking old code.
---

## Crates

A **crate** is what `rustc` compiles in one go: a tree of modules rooted at one file (`src/main.rs` for a
binary, `src/lib.rs` for a library). It is the Rust counterpart of a whole CMake target, not of a single
translation unit:

| C++ | Rust |
| --- | --- |
| translation unit (`.cpp` + headers) | (no equivalent; the compiler sees the whole crate) |
| static/shared library target | library crate (`lib.rs`) |
| executable target | binary crate (`main.rs`, or `src/bin/*.rs` for several) |
| `#include <lib.h>` + link flags | `use lib::Item;` + a line in `Cargo.toml` |
| ODR, inline variables, header-only libraries | not needed: generic code is shared through crate metadata |

Because the crate is the unit, **incremental compilation** and **codegen units** (the crate is split into
pieces internally for parallel code generation) take the place of "only recompile the `.cpp` files that
changed". Large Rust projects stay fast to build by splitting into many crates, much as large C++ projects
split into libraries.

## Cargo

Cargo is the build system, package manager, test runner, documentation generator and publisher in one tool,
shipped with the compiler. In C++ these are separate choices (CMake or Meson or Bazel; vcpkg or Conan or
system packages; GoogleTest or Catch2; Doxygen).

| Task | C++ (one common setup) | Rust |
| --- | --- | --- |
| new project | write `CMakeLists.txt` by hand | `cargo new app` / `cargo new --lib util` |
| add a dependency | `vcpkg add port fmt` + `find_package` + `target_link_libraries` | `cargo add serde` |
| build | `cmake -B build && cmake --build build` | `cargo build` (`--release` for optimized) |
| run | `./build/app` | `cargo run -- ARGS` |
| test | `ctest` with a test framework | `cargo test` |
| docs | Doxygen | `cargo doc --open` |
| format / lint | clang-format / clang-tidy | `cargo fmt` / `cargo clippy` |
| publish | (vcpkg/Conan recipes, maintained separately) | `cargo publish` to crates.io |

:::compare Declaring and using a dependency
```cpp
// CMakeLists.txt
//   cmake_minimum_required(VERSION 3.25)
//   project(app CXX)
//   find_package(fmt CONFIG REQUIRED)
//   add_executable(app main.cpp)
//   target_link_libraries(app PRIVATE fmt::fmt)
//   target_compile_features(app PRIVATE cxx_std_20)
//
// vcpkg.json
//   { "name": "app", "dependencies": [ "fmt" ] }

#include <fmt/core.h>

int main() {
    fmt::print("{} + {} = {}\n", 2, 3, 2 + 3);
}
```

```rust
// src/main.rs: uses the `serde` and `serde_json` crates
use serde::Serialize;

#[derive(Serialize)]
struct Sum { a: i32, b: i32, total: i32 }

fn main() {
    let s = Sum { a: 2, b: 3, total: 5 };
    println!("{}", serde_json::to_string(&s).unwrap());
}
```

```toml
# Cargo.toml
[package]
name = "app"
version = "0.1.0"
edition = "2024"

[dependencies]
serde = { version = "1.0", features = ["derive"] }
serde_json = "1"
```
:::

(This site compiles single files with the standard library only, so neither program runs here.) The Rust
side needs no link step and no find-module: naming the crate in `Cargo.toml` makes it available as a path
root in the code. Cargo downloads the source from crates.io, compiles it with the same compiler and flags,
and caches it.

> **Note:** Rust has no stable ABI between crates compiled by different compiler versions, so Cargo always
> builds dependencies from source. That avoids the C++ problem of prebuilt binaries compiled with
> incompatible standard library versions or flags, at the cost of longer first builds.

## Versions and Cargo.lock

Crates follow **semantic versioning**, and a requirement written as `"1.2"` means **caret**: any version
`>= 1.2.0` and `< 2.0.0`, because a minor release promises not to break you. For `0.x` versions the minor
number is treated as the breaking one: `"0.4.2"` allows `>= 0.4.2, < 0.5.0`. Other forms: `"~1.2.3"`
(patch updates only), `"=1.2.3"` (exactly), `">= 1.2, < 1.5"` (ranges), `"*"`.

The **resolver** picks concrete versions satisfying everyone and writes them to `Cargo.lock`, so later builds
use exactly the same versions until you run `cargo update`. Commit the lockfile: it makes builds
reproducible, which is what vcpkg's "baseline" and Conan's lockfiles do as well.

If two dependencies require **incompatible** versions of the same crate (say `rand 0.7` and `rand 0.8`),
Cargo builds **both**; their types are distinct and cannot be mixed. Within one compatibility range, it
unifies on a single version.

## Features

Features are named compile-time switches that a crate declares and its users turn on:

```toml
[features]
default = ["std"]        # on unless a user says default-features = false
std = ["alloc"]          # enabling std also enables alloc
alloc = []
serde = ["dep:serde"]    # enabling the feature pulls in an optional dependency

[dependencies]
serde = { version = "1", optional = true }
```

In the code, `#[cfg(feature = "std")]` includes or excludes items (next lessons). Features are **unified**:
if one dependent asks for `std` and another for `serde`, the crate is compiled **once** with both. That is
why features must be **additive**: enabling a feature must never remove an API or change behavior someone
else relies on. The C++ analogues are CMake options and vcpkg "features", which have similar unification
problems but no enforced convention.

## Workspaces

A workspace is a set of crates built together, with one `Cargo.lock` and one `target/` directory:

```toml
# Cargo.toml at the repository root
[workspace]
members = ["core", "server", "cli"]
resolver = "3"

[workspace.dependencies]   # versions declared once...
serde = "1.0"
```

```toml
# server/Cargo.toml
[dependencies]
core = { path = "../core" }   # a sibling crate
serde.workspace = true        # ...inherited by members
```

That plays the role of a CMake superbuild with `add_subdirectory`, without the find-module dance between
the subprojects.

## Build profiles

Cargo's `dev` profile (`cargo build`) is unoptimized with debug assertions and **overflow checks on**; the
`release` profile (`cargo build --release`) is optimized with both **off**, so integer overflow wraps
silently instead of panicking. This site compiles with optimization **and** overflow checks, so overflow
always panics here.

:::compare Integer overflow by build type
```cpp
#include <climits>
#include <iostream>

int main() {
    int x = INT_MAX;
    x += 1;                 // undefined behavior in every build type;
    std::cout << x << '\n'; // -fsanitize=undefined reports it at run time
}
```

```rust run panics
fn main() {
    // black_box hides the constant from the compiler, which would otherwise
    // reject the obvious overflow at compile time (deny(arithmetic_overflow))
    let x = std::hint::black_box(i32::MAX);
    println!("about to overflow");
    let y = x + 1; // dev profile / this site: panics
                   // release profile: wraps to i32::MIN
    println!("{y}");
}
```

```output
about to overflow
```
:::

In C++, signed overflow is undefined behavior no matter how you build: the optimizer may assume it never
happens. In Rust it is **never** undefined: it either panics (`overflow-checks = true`) or wraps (two's
complement), and you can opt into either explicitly with `wrapping_add`, `checked_add`, `saturating_add` or
`overflowing_add`. Profiles are configurable:

```toml
[profile.release]
overflow-checks = true   # keep the checks in optimized builds too
lto = "thin"             # link-time optimization
codegen-units = 1        # slower build, faster code
panic = "abort"          # no unwinding: smaller binaries
```

Build scripts (`build.rs`, run by Cargo before compiling the crate) cover what you would do in CMake's
configure step: generating code, compiling bundled C sources with the `cc` crate, or probing for system
libraries.

## Editions

C++ changes the language through standard versions: `-std=c++17`, `-std=c++20`. Old code sometimes breaks
when a new keyword appears; for example `requires` became a keyword in C++20. Rust has **editions** (2015,
2018, 2021, 2024), chosen **per crate** in `Cargo.toml`:

:::compare A new keyword breaks old code
```cpp compile-error
// fine in C++17, an error with -std=c++20: `requires` is now a keyword
int main() {
    int requires = 0;
    return requires;
}
```

```rust compile-error
// fine in edition 2021, an error in edition 2024: `gen` is reserved
fn main() {
    let gen = 0;
    println!("{gen}");
}
```
:::

The difference is what happens next. Rust guarantees that crates of **different editions link together**
in one program: a 2015-edition library can be used from a 2024-edition application and vice versa,
because editions only change how source code is parsed and checked, not the semantics of compiled code or
the standard library. `cargo fix --edition` migrates code mechanically, for example by turning identifiers
that became keywords into **raw identifiers**:

```rust run
fn main() {
    let r#gen = 3; // raw identifier: "the identifier gen, not the keyword"
    println!("{}", r#gen * 2);
}
```

```output
6
```

Some changes in each edition:

| Edition | Notable changes |
| --- | --- |
| 2018 | `crate::` paths, `dyn Trait` syntax, `async`/`await` reserved, non-lexical lifetimes |
| 2021 | closures capture individual fields, arrays implement `IntoIterator` by value, `panic!` formatting made consistent |
| 2024 | `extern` blocks must be `unsafe extern`, references to `static mut` denied, `gen` reserved, `if let` temporaries dropped before `else`, new `impl Trait` lifetime capture rules, `#[no_mangle]` written `#[unsafe(no_mangle)]` |

Compiler releases (every six weeks) are a separate axis: a new `rustc` adds features to **all** editions
when they don't break existing code. The track uses rustc 1.97 with edition 2024.

:::quiz
A crate depends on `log = "0.4.17"`. Which versions can Cargo select?

- [x] `0.4.17`
- [x] `0.4.22`
- [ ] `0.5.0`
- [ ] `0.4.16`

A bare version is a caret requirement. For `0.x` crates the minor number is the breaking one, so `0.4.17`
allows `>= 0.4.17, < 0.5.0`.
:::

:::quiz
Library `a` asks for `tokio` with feature `fs`, library `b` asks for `tokio` with feature `net`, and your
application uses both libraries. What happens?

- [ ] Cargo reports a feature conflict
- [ ] `tokio` is compiled twice, once per feature set
- [x] `tokio` is compiled once with both `fs` and `net`
- [ ] Only the features your own `Cargo.toml` lists are enabled

Features of one crate version are unified across the whole build, which is why they must be additive.
:::

:::exercise Port a version sorter {easy}
Port this C++ program to Rust. The C++ version gets its ordering from a defaulted `operator<=>`, which
compares members in declaration order; in Rust, `#[derive(PartialEq, Eq, PartialOrd, Ord)]` does the same.

```cpp
#include <compare>
#include <cstdio>
#include <iostream>
#include <set>
#include <string>

struct Version {
    int major, minor, patch;
    auto operator<=>(const Version&) const = default;
};

int main() {
    std::set<Version> versions;
    for (std::string s; std::cin >> s;) {
        Version v{};
        if (std::sscanf(s.c_str(), "%d.%d.%d", &v.major, &v.minor, &v.patch) == 3) versions.insert(v);
    }
    for (const Version& v : versions) std::cout << v.major << '.' << v.minor << '.' << v.patch << '\n';
    if (!versions.empty()) {
        const Version& latest = *versions.rbegin();
        std::cout << "latest: " << latest.major << '.' << latest.minor << '.' << latest.patch << '\n';
    }
}
```

**Input:** whitespace-separated versions `MAJOR.MINOR.PATCH` (non-negative integers). Tokens that are not
exactly three dot-separated numbers are ignored.
**Output:** the distinct versions in increasing order, then `latest: V` (if there is at least one).

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut v: Vec<&str> = input.split_whitespace().collect();
    v.sort();
    for s in v {
        println!("{s}");
    }
}
```

```rust solution
use std::collections::BTreeSet;
use std::io::Read;

#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct Version {
    major: u64,
    minor: u64,
    patch: u64,
}

fn parse(s: &str) -> Option<Version> {
    let p: Vec<&str> = s.split('.').collect();
    if p.len() != 3 {
        return None;
    }
    Some(Version { major: p[0].parse().ok()?, minor: p[1].parse().ok()?, patch: p[2].parse().ok()? })
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let versions: BTreeSet<Version> = input.split_whitespace().filter_map(parse).collect();
    for v in &versions {
        println!("{}.{}.{}", v.major, v.minor, v.patch);
    }
    if let Some(v) = versions.last() {
        println!("latest: {}.{}.{}", v.major, v.minor, v.patch);
    }
}
```

```hint
Sorting the strings gets `1.10.0` before `1.9.0`. Parse into a struct and derive the ordering.
```

```stdin
1.10.0 1.9.0 0.4.17 1.9.0 2.0.0
```

```expected
0.4.17
1.9.0
1.10.0
2.0.0
latest: 2.0.0
```

```stdin
1.2 x.y.z 3.0.1
```

```expected
3.0.1
latest: 3.0.1
```

```checks
must derive\(.*Ord :: Derive the ordering instead of writing it by hand.
must struct\s+Version :: Parse into a Version struct.
```
:::

:::exercise Cargo version requirements {medium}
Implement a subset of Cargo's version requirement matching.

A requirement is a comma-separated list of comparators, all of which must match:

- `^X.Y.Z` or bare `X.Y.Z` (caret): `>= X.Y.Z` and below the next "breaking" version: `(X+1).0.0` if
  `X > 0`; `0.(Y+1).0` if `X == 0` and `Y > 0`; `0.0.(Z+1)` if `X == Y == 0`.
- `~X.Y.Z` (tilde): `>= X.Y.Z` and `< X.(Y+1).0`.
- `=X.Y.Z`, `>=X.Y.Z`, `>X.Y.Z`, `<=X.Y.Z`, `<X.Y.Z`: plain comparisons.
- `*`: matches everything.

Spaces may appear anywhere around operators and commas. All versions are full `X.Y.Z` (no pre-releases).

**Input:** the first line is the requirement; each following line is a candidate version.
**Output:** `VERSION: yes` or `VERSION: no` for each candidate in input order, then `best: V`, the
**highest** matching version, or `best: none`.

```rust starter
use std::io::BufRead;

fn main() {
    let mut lines = std::io::stdin().lock().lines().map(|l| l.unwrap());
    let _req = lines.next().unwrap();
    for v in lines {
        println!("{}: yes", v.trim());
    }
    println!("best: none");
}
```

```rust solution
use std::io::BufRead;

type V = (u64, u64, u64);

fn parse_v(s: &str) -> V {
    let p: Vec<u64> = s.trim().split('.').map(|x| x.trim().parse().unwrap()).collect();
    (p[0], p[1], p[2])
}

fn matches_one(c: &str, v: V) -> bool {
    let c = c.trim();
    if c == "*" {
        return true;
    }
    for op in [">=", "<=", ">", "<", "=", "^", "~"] {
        if let Some(rest) = c.strip_prefix(op) {
            let r = parse_v(rest);
            return match op {
                ">=" => v >= r,
                "<=" => v <= r,
                ">" => v > r,
                "<" => v < r,
                "=" => v == r,
                "~" => v >= r && v < (r.0, r.1 + 1, 0),
                _ => caret(r, v),
            };
        }
    }
    caret(parse_v(c), v)
}

fn caret(r: V, v: V) -> bool {
    let upper = if r.0 > 0 {
        (r.0 + 1, 0, 0)
    } else if r.1 > 0 {
        (0, r.1 + 1, 0)
    } else {
        (0, 0, r.2 + 1)
    };
    v >= r && v < upper
}

fn main() {
    let mut lines = std::io::stdin().lock().lines().map(|l| l.unwrap());
    let req = lines.next().unwrap();
    let mut best: Option<V> = None;
    for line in lines {
        if line.trim().is_empty() {
            continue;
        }
        let v = parse_v(&line);
        let ok = req.split(',').all(|c| matches_one(c, v));
        println!("{}: {}", line.trim(), if ok { "yes" } else { "no" });
        if ok && best.is_none_or(|b| v > b) {
            best = Some(v);
        }
    }
    match best {
        Some((a, b, c)) => println!("best: {a}.{b}.{c}"),
        None => println!("best: none"),
    }
}
```

```hint
Tuples compare lexicographically, so `(major, minor, patch)` tuples can be compared with `<` and `>=`
directly.
```

```hint
Try the two-character operators (`>=`, `<=`) before the one-character ones, or `>=1.0.0` would be read as
`>` followed by `=1.0.0`.
```

```stdin
1.2.3
1.2.3
1.9.0
2.0.0
1.2.2
```

```expected
1.2.3: yes
1.9.0: yes
2.0.0: no
1.2.2: no
best: 1.9.0
```

```stdin
>= 1.2.0, < 1.5.0
1.4.9
1.5.0
1.2.0
```

```expected
1.4.9: yes
1.5.0: no
1.2.0: yes
best: 1.4.9
```

```stdin
^0.0.3
0.0.3
0.0.4
0.1.0
```

```expected hidden
0.0.3: yes
0.0.4: no
0.1.0: no
best: 0.0.3
```

```stdin
~0.4.2, *, ^0.4.0
0.4.1
0.4.2
0.4.99
0.5.0
```

```expected hidden
0.4.1: no
0.4.2: yes
0.4.99: yes
0.5.0: no
best: 0.4.99
```

```checks
must fn :: Split the matcher into functions.
```
:::

:::exercise Feature unification {hard}
Simulate how Cargo unifies the features of one crate requested by several dependents.

**Input:** lines of two kinds, in any order:

- `feature NAME ITEM...`: the crate declares feature `NAME`; each `ITEM` is another feature it enables, or
  `dep:CRATE` (it enables an optional dependency). A feature may list no items. Feature lists may form
  cycles.
- `use WHO DEFAULT F1 F2 ...`: dependent `WHO` uses the crate; `DEFAULT` is `default` (default features on)
  or `no-default`; `F1...` are the features it requests (possibly none).

**Rules:** the requested set is the union of all requested features, plus `default` if any dependent uses
`default` **and** the crate declares a `default` feature. Requests for features that are not declared are
errors: report them and ignore that feature. Enabled features are the transitive closure of the requested
set.

**Output:**

1. `error: WHO requested unknown feature F` for each bad request, in input order;
2. `features: ...` all enabled features in byte order (or `features: (none)`);
3. `optional deps: ...` the enabled optional dependencies in byte order (or `(none)`);
4. for each dependent in input order, `WHO: +N` where `N` is the number of enabled features that this
   dependent would **not** have enabled on its own (with its own default setting and valid requests).

```rust starter
use std::io::BufRead;

fn main() {
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let _ = line;
    }
    println!("features: (none)");
    println!("optional deps: (none)");
}
```

```rust solution
use std::collections::{BTreeMap, BTreeSet};
use std::io::BufRead;

struct Use {
    who: String,
    default: bool,
    wants: Vec<String>,
}

fn closure(
    table: &BTreeMap<String, Vec<String>>,
    start: &[String],
) -> (BTreeSet<String>, BTreeSet<String>) {
    let mut feats = BTreeSet::new();
    let mut deps = BTreeSet::new();
    let mut stack: Vec<String> = start.to_vec();
    while let Some(f) = stack.pop() {
        if !feats.insert(f.clone()) {
            continue;
        }
        for item in &table[&f] {
            match item.strip_prefix("dep:") {
                Some(d) => {
                    deps.insert(d.to_string());
                }
                None => stack.push(item.clone()),
            }
        }
    }
    (feats, deps)
}

fn main() {
    let mut table: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut uses: Vec<Use> = Vec::new();
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.first() {
            Some(&"feature") => {
                table.insert(p[1].to_string(), p[2..].iter().map(|s| s.to_string()).collect());
            }
            Some(&"use") => uses.push(Use {
                who: p[1].to_string(),
                default: p[2] == "default",
                wants: p[3..].iter().map(|s| s.to_string()).collect(),
            }),
            _ => {}
        }
    }
    let mut own: Vec<Vec<String>> = Vec::new();
    for u in &uses {
        let mut mine = Vec::new();
        for f in &u.wants {
            if table.contains_key(f) {
                mine.push(f.clone());
            } else {
                println!("error: {} requested unknown feature {f}", u.who);
            }
        }
        if u.default && table.contains_key("default") {
            mine.push("default".to_string());
        }
        own.push(mine);
    }
    let all: Vec<String> = own.iter().flatten().cloned().collect();
    let (feats, deps) = closure(&table, &all);
    let show = |s: &BTreeSet<String>| {
        if s.is_empty() { "(none)".to_string() } else { s.iter().cloned().collect::<Vec<_>>().join(" ") }
    };
    println!("features: {}", show(&feats));
    println!("optional deps: {}", show(&deps));
    for (u, mine) in uses.iter().zip(&own) {
        let (alone, _) = closure(&table, mine);
        println!("{}: +{}", u.who, feats.len() - alone.len());
    }
}
```

```hint
Write one function that computes the closure of a set of starting features with a work list and a visited
set; use it for the unified set and again for each dependent alone. The visited set also takes care of
cycles.
```

```hint
A dependent's own closure is always a subset of the unified one, so the number of extra features is a
difference of sizes.
```

```stdin
feature default std
feature std alloc
feature alloc
feature serde dep:serde
feature full std serde
use app default
use tool no-default full
use cli no-default alloc
```

```expected
features: alloc default full serde std
optional deps: serde
app: +2
tool: +1
cli: +4
```

```stdin
feature fast
use a no-default turbo fast
use b default
```

```expected
error: a requested unknown feature turbo
features: fast
optional deps: (none)
a: +0
b: +1
```

```stdin
feature a b
feature b c dep:zlib
feature c a dep:bzip2
feature d
use x no-default c
use y no-default
use z default d nope
```

```expected hidden
error: z requested unknown feature nope
features: a b c d
optional deps: bzip2 zlib
x: +1
y: +4
z: +3
```

```stdin
use lonely default
```

```expected hidden
features: (none)
optional deps: (none)
lonely: +0
```

```checks
must BTreeSet|BTreeMap :: Use ordered collections for deterministic output.
mustnot HashMap|HashSet :: Hash collections have random iteration order.
```
:::
