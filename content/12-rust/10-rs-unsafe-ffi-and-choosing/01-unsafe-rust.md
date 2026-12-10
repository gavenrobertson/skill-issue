---
title: Unsafe Rust
summary: What the unsafe keyword unlocks (the five superpowers) and what it does not, raw pointers next to C++ pointers, unions, unchecked operations, what undefined behavior means in Rust, and why unsafe code must uphold the invariants safe code relies on.
---

## Safe Rust is a subset

Everything in this track so far was **safe Rust**: code in which the compiler guarantees no undefined
behavior, whatever you write. Some correct programs can't be expressed that way: the compiler can't prove
that a doubly linked list's pointers are valid, that a C function respects its contract, or that two
`&mut` slices into one buffer never overlap. For those, `unsafe` lets you do five additional things, the
**unsafe superpowers**:

1. **dereference a raw pointer** (`*const T`, `*mut T`);
2. **call an `unsafe fn`**, including every foreign (C) function;
3. **access or modify a mutable static** (`static mut`);
4. **implement an `unsafe trait`** (such as `Send` and `Sync`);
5. **read a field of a `union`**.

That is the complete list. `unsafe` does **not** turn off the borrow checker, type checking, bounds checks
on `v[i]` or overflow checks; it only permits these five operations, and in exchange **you** promise that
they don't cause undefined behavior.

```rust compile-error
fn main() {
    let mut v = vec![1, 2, 3];
    unsafe {
        let first = &mut v[0];
        v.push(4);          // still error[E0499]: unsafe doesn't disable borrowing rules
        *first = 10;
    }
}
```

## Raw pointers vs C++ pointers

Rust's raw pointers are C++ pointers: nullable, possibly dangling, possibly aliased, with arithmetic and
casts. **Creating** one is safe; only **dereferencing** it is unsafe.

:::compare Walking an array with a pointer
```cpp run
#include <iostream>

int main() {
    int a[] = {10, 20, 30, 40};
    int* p = a;
    int* end = a + 4;
    long sum = 0;
    while (p != end) {
        sum += *p;
        *p *= 2;
        ++p;
    }
    std::cout << sum << ' ' << a[0] << ' ' << a[3] << '\n';
}
```

```output
100 20 80
```

```rust run
fn main() {
    let mut a = [10, 20, 30, 40];
    let mut p: *mut i32 = a.as_mut_ptr(); // creating: safe
    let end = unsafe { p.add(a.len()) };  // offsetting: unsafe (must stay in bounds)
    let mut sum = 0;
    while p != end {
        // SAFETY: p is in [a, a + 4) and `a` is not otherwise borrowed here
        unsafe {
            sum += *p;
            *p *= 2;
            p = p.add(1);
        }
    }
    println!("{sum} {} {}", a[0], a[3]);
}
```

```output
100 20 80
```
:::

The two programs compile to the same loop. What changed is the **contract**: in C++ every pointer
operation is implicitly "trust me", while in Rust the trust is confined to `unsafe` blocks, each
conventionally preceded by a `// SAFETY:` comment explaining why the operation is valid. A reviewer can
search for `unsafe` and audit exactly those lines.

Ways to obtain raw pointers:

```rust run
fn main() {
    let mut x = 5;
    let r1: *const i32 = &x;            // coercion from a reference
    println!("{}", unsafe { *r1 });
    let r2 = &raw mut x;                // raw borrow, never creates a reference (Rust 1.82)
    let n: *const i32 = std::ptr::null();
    unsafe {
        *r2 += 1;
        println!("{} {}", *r2, n.is_null());
    }
    let addr = r2 as usize;             // pointer -> integer: safe (we just don't print it)
    println!("aligned: {}", addr % std::mem::align_of::<i32>() == 0);
}
```

```output
5
6 true
aligned: true
```

Useful methods: `is_null`, `add`/`sub`/`offset` (in-bounds arithmetic), `wrapping_add` (no in-bounds
requirement, but you may not dereference out of bounds), `read`/`write` (copy without dropping),
`as_ref()` (`Option<&T>`, `None` for null), `cast::<U>()`. `std::ptr::NonNull<T>` is a non-null raw
pointer, the usual building block for data structures.

## Unchecked operations

Many safe operations have an `unsafe` sibling without the check. They are the opposite default from C++,
where the unchecked form is the short one:

:::compare Checked and unchecked indexing
```cpp run
#include <iostream>
#include <stdexcept>
#include <vector>

int main() {
    std::vector<int> v = {1, 2, 3};
    std::cout << v[1] << '\n';      // unchecked: v[7] would be UB
    try {
        std::cout << v.at(7) << '\n'; // checked: throws
    } catch (const std::out_of_range&) {
        std::cout << "out of range\n";
    }
}
```

```output
2
out of range
```

```rust run
fn main() {
    let v = vec![1, 2, 3];
    // SAFETY: 1 < v.len()
    println!("{}", unsafe { *v.get_unchecked(1) }); // unchecked: index 7 would be UB
    match v.get(7) {                                  // checked: Option
        Some(x) => println!("{x}"),
        None => println!("out of range"),
    }
    // v[7] would panic: the plain form is checked too
}
```

```output
2
out of range
```
:::

Other examples: `str::from_utf8_unchecked` (bytes must be valid UTF-8), `char::from_u32_unchecked`,
`Option::unwrap_unchecked`, `NonZeroU32::new_unchecked`. Reach for them only when profiling shows the
check matters **and** the optimizer couldn't remove it; usually it can, for example in iterator loops.

## Unions

A Rust `union` is a C union: all fields share storage, and reading a field is `unsafe` because the
compiler doesn't know which field was written. Unlike C++, where reading an inactive member is undefined
behavior, Rust allows it as long as the bytes are a **valid value** of the field's type (any bit pattern is
a valid `u32`; not every bit pattern is a valid `bool`).

:::compare Looking at a float's bits
```cpp run
#include <bit>
#include <cstdint>
#include <iostream>

int main() {
    float f = 1.0f;
    // union { float f; uint32_t u; } punning is UB in C++; std::bit_cast is the tool
    std::uint32_t bits = std::bit_cast<std::uint32_t>(f);
    std::cout << std::hex << bits << '\n';
}
```

```output
3f800000
```

```rust run
#[repr(C)]
union FloatBits {
    f: f32,
    u: u32,
}

fn main() {
    let x = FloatBits { f: 1.0 };
    // SAFETY: every bit pattern is a valid u32
    let bits = unsafe { x.u };
    println!("{bits:x} {:x}", 1.0f32.to_bits()); // to_bits: the safe way
}
```

```output
3f800000 3f800000
```
:::

In practice, safe functions such as `f32::to_bits`, `u32::from_le_bytes` and (for unrelated types)
`std::mem::transmute` cover most uses; unions mostly appear in FFI with C APIs that use them.

## Undefined behavior still exists

`unsafe` code that breaks the rules causes **undefined behavior**, with exactly the C++ consequences:
the optimizer assumes it never happens, and the program may do anything. Rust's list of UB includes the
familiar items and some new ones, because safe Rust's guarantees are themselves assumptions the optimizer
uses:

| Undefined behavior | C++ has it too? |
| --- | --- |
| data races | yes |
| dereferencing a dangling, null or misaligned pointer | yes |
| reading uninitialized memory | yes |
| out-of-bounds pointer arithmetic (`add` past the end + 1) | yes |
| a `bool` that is not 0 or 1, a `char` that is not a Unicode scalar value, an invalid enum discriminant | partly |
| a **null or dangling reference** (`&T`), even if never used | references, yes |
| a `&mut T` that aliases another live reference to the same data | **no**: Rust-specific |
| mutating data behind a `&T` without `UnsafeCell` | `const_cast` and writing: yes |
| calling an `unsafe fn` without meeting its documented preconditions | (same idea) |
| unwinding a panic out of an `extern "C"` function into C | exceptions through C: yes |

The aliasing rule is the important new one. Safe Rust guarantees that a `&mut T` is the **only** live path
to its data, and the compiler passes that fact to LLVM (as `noalias`, like C's `restrict`). Unsafe code
that creates two overlapping `&mut` from raw pointers breaks optimizations that safe code relies on, even
if the program "works" in a test.

```rust
let mut x = 0;
let p = &raw mut x;
let a = unsafe { &mut *p };
let b = unsafe { &mut *p }; // UB: two live &mut to the same i32
*a += 1;
*b += 1;
```

> **Tip:** **Miri** (`cargo +nightly miri test`) is an interpreter for Rust's intermediate representation
> that detects most of this UB in unsafe code at run time: out-of-bounds accesses, use-after-free, invalid
> values and aliasing violations. It is to unsafe Rust what sanitizers are to C++, and the standard library
> runs its test suite under it.

### unsafe fn and unsafe blocks

An `unsafe fn` is a function with **preconditions** the compiler can't check; calling it requires
`unsafe`. Its documentation must state them in a `# Safety` section. Since edition 2024, the body of an
`unsafe fn` is **not** automatically an unsafe block (the `unsafe_op_in_unsafe_fn` lint warns), so each
unsafe operation inside gets its own block and justification:

```rust run
/// Returns the element at `i` without bounds checking.
///
/// # Safety
/// `i` must be less than `v.len()`.
unsafe fn at(v: &[u64], i: usize) -> u64 {
    // SAFETY: the caller guarantees i < v.len()
    unsafe { *v.get_unchecked(i) }
}

fn main() {
    let v = [7, 8, 9];
    let mut total = 0;
    for i in 0..v.len() {
        // SAFETY: i ranges over 0..v.len()
        total += unsafe { at(&v, i) };
    }
    println!("{total}");
}
```

```output
24
```

:::quiz
Which of these require an `unsafe` block?

- [ ] `let p: *const i32 = &x;`
- [x] `let y = *p;` where `p` is a `*const i32`
- [x] calling a function declared in an `unsafe extern "C"` block (without the `safe` keyword)
- [ ] `v[10]` on a `Vec` with 3 elements
- [x] reading a field of a `union`

Creating raw pointers is safe; dereferencing is not. Indexing a `Vec` is safe: out of bounds, it panics.
:::

:::quiz
Inside an `unsafe` block, which checks does the compiler still perform?

- [x] Borrow checking of references
- [x] Type checking
- [x] Bounds checks for `v[i]` (they happen at run time)
- [ ] Checks that a raw pointer is valid when dereferenced

`unsafe` adds five capabilities and removes no checks. The validity of raw pointers is exactly what it asks
you to guarantee.
:::

:::exercise Reverse with raw pointers {easy}
Implement `reverse_raw(ptr: *mut i64, len: usize)` that reverses `len` elements in place using two raw
pointers moving toward each other (like `std::reverse(first, last)` in C++). Mark it `unsafe fn` and document
its safety requirement; `main` calls it on a vector.

**Input:** integers (possibly none).
**Output:** the integers reversed on one line, separated by spaces (an empty line if there are none).

Don't use `slice::reverse`, `swap` or indexing in `reverse_raw`: use `ptr.add`, `std::ptr::swap` or
`read`/`write`.

```rust starter
use std::io::Read;

/// # Safety
/// `ptr` must point to `len` valid, initialized i64 values that nothing else accesses.
unsafe fn reverse_raw(ptr: *mut i64, len: usize) {
    let _ = (ptr, len);
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut v: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    // SAFETY: v's buffer holds v.len() initialized values and is borrowed mutably here
    unsafe { reverse_raw(v.as_mut_ptr(), v.len()) };
    let s: Vec<String> = v.iter().map(|x| x.to_string()).collect();
    println!("{}", s.join(" "));
}
```

```rust solution
use std::io::Read;

/// # Safety
/// `ptr` must point to `len` valid, initialized i64 values that nothing else accesses.
unsafe fn reverse_raw(ptr: *mut i64, len: usize) {
    if len < 2 {
        return;
    }
    let mut lo = ptr;
    // SAFETY: len >= 1, so ptr + len - 1 is the last element
    let mut hi = unsafe { ptr.add(len - 1) };
    while lo < hi {
        // SAFETY: lo and hi are distinct, in-bounds elements
        unsafe {
            std::ptr::swap(lo, hi);
            lo = lo.add(1);
            hi = hi.sub(1);
        }
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut v: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    // SAFETY: v's buffer holds v.len() initialized values and is borrowed mutably here
    unsafe { reverse_raw(v.as_mut_ptr(), v.len()) };
    let s: Vec<String> = v.iter().map(|x| x.to_string()).collect();
    println!("{}", s.join(" "));
}
```

```hint
Guard the small cases first: with `len == 0`, `ptr.add(len - 1)` would underflow.
```

```hint
Raw pointers can be compared with `<`: loop `while lo < hi`.
```

```stdin
1 2 3 4 5
```

```expected
5 4 3 2 1
```

```stdin
```

```expected
```

```stdin
-7 8
```

```expected hidden
8 -7
```

```checks
must unsafe\s+fn\s+reverse_raw :: Keep reverse_raw an unsafe fn.
must \.add\( :: Move the pointers with add/sub.
mustnot \.reverse\(\) :: Use raw pointers, not slice::reverse.
```
:::

:::exercise Port pointer code to safe Rust {medium}
Much C++ pointer code doesn't need `unsafe` at all in Rust. Port this compaction routine to **safe**
Rust: no `unsafe`, no raw pointers.

```cpp
#include <iostream>
#include <vector>

// Removes every element equal to `drop` in place and returns the new end,
// keeping the order of the others (like std::remove).
int* compact(int* first, int* last, int drop) {
    int* out = first;
    for (int* p = first; p != last; ++p)
        if (*p != drop) *out++ = *p;
    return out;
}

int main() {
    int drop;
    std::cin >> drop;
    std::vector<int> v;
    for (int x; std::cin >> x;) v.push_back(x);
    int* end = compact(v.data(), v.data() + v.size(), drop);
    v.resize(end - v.data());
    std::cout << v.size() << ':';
    for (int x : v) std::cout << ' ' << x;
    std::cout << '\n';
}
```

**Input:** the value to drop, then a list of integers.
**Output:** exactly what the C++ program prints. Write a function
`compact(v: &mut [i32], drop: i32) -> usize` that moves the kept elements to the front and returns how many
there are, then truncate the vector, mirroring the C++ structure (an iterator or two indices are fine).

```rust starter
use std::io::Read;

fn compact(v: &mut [i32], drop: i32) -> usize {
    let _ = drop;
    v.len()
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i32> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let mut v = nums[1..].to_vec();
    let n = compact(&mut v, nums[0]);
    v.truncate(n);
    print!("{}:", v.len());
    for x in &v {
        print!(" {x}");
    }
    println!();
}
```

```rust solution
use std::io::Read;

fn compact(v: &mut [i32], drop: i32) -> usize {
    let mut out = 0;
    for i in 0..v.len() {
        if v[i] != drop {
            v[out] = v[i];
            out += 1;
        }
    }
    out
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i32> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let mut v = nums[1..].to_vec();
    let n = compact(&mut v, nums[0]);
    v.truncate(n);
    print!("{}:", v.len());
    for x in &v {
        print!(" {x}");
    }
    println!();
}
```

```hint
Two indices replace the two pointers: a read index `i` and a write index `out`. (Outside this exercise,
`v.retain(|&x| x != drop)` does all of it.)
```

```stdin
0
1 0 2 0 0 3
```

```expected
3: 1 2 3
```

```stdin
5
5 5
```

```expected
0:
```

```stdin
-1
-1 4 -1 -1 4 -2
```

```expected hidden
3: 4 4 -2
```

```checks
mustnot unsafe :: Port this without unsafe.
mustnot \*(const|mut)\s :: No raw pointers needed.
must fn\s+compact :: Keep a compact function like the C++ version.
```
:::

:::exercise A doubly linked list with raw pointers {hard}
Doubly linked lists are the classic case where the borrow checker can't express the ownership: every node is
pointed to by two neighbors. Implement one with raw pointers, the way `std::collections::LinkedList` does:

```rust
struct Node { value: i64, prev: *mut Node, next: *mut Node }
struct List { head: *mut Node, tail: *mut Node, len: usize }
```

Nodes are allocated with `Box::new` and turned into raw pointers with `Box::into_raw`; removing a node turns
it back with `Box::from_raw` so it is freed. `List` must implement `Drop` to free all remaining nodes.

**Input:** commands, one per line:

- `push_front X`, `push_back X`
- `pop_front`, `pop_back`: print the removed value, or `empty`
- `remove X`: remove the **first** node with value `X`; print `removed X` or `not found X`
- `print`: print the values front to back, then ` | `, then back to front (`[]` alone if empty)

At the end print `len: N`.

```rust starter
use std::io::BufRead;

struct Node {
    value: i64,
    prev: *mut Node,
    next: *mut Node,
}

struct List {
    head: *mut Node,
    tail: *mut Node,
    len: usize,
}

fn main() {
    let list = List { head: std::ptr::null_mut(), tail: std::ptr::null_mut(), len: 0 };
    for line in std::io::stdin().lock().lines() {
        let _ = line.unwrap();
    }
    let _ = (list.head, list.tail, Node { value: 0, prev: std::ptr::null_mut(), next: std::ptr::null_mut() }.value);
    println!("len: {}", list.len);
}
```

```rust solution
use std::io::BufRead;
use std::ptr;

struct Node {
    value: i64,
    prev: *mut Node,
    next: *mut Node,
}

struct List {
    head: *mut Node,
    tail: *mut Node,
    len: usize,
}

impl List {
    fn new() -> Self {
        List { head: ptr::null_mut(), tail: ptr::null_mut(), len: 0 }
    }

    fn push_front(&mut self, value: i64) {
        let node = Box::into_raw(Box::new(Node { value, prev: ptr::null_mut(), next: self.head }));
        // SAFETY: head is null or a live node owned by this list
        unsafe {
            match self.head.as_mut() {
                Some(h) => h.prev = node,
                None => self.tail = node,
            }
        }
        self.head = node;
        self.len += 1;
    }

    fn push_back(&mut self, value: i64) {
        let node = Box::into_raw(Box::new(Node { value, prev: self.tail, next: ptr::null_mut() }));
        // SAFETY: tail is null or a live node owned by this list
        unsafe {
            match self.tail.as_mut() {
                Some(t) => t.next = node,
                None => self.head = node,
            }
        }
        self.tail = node;
        self.len += 1;
    }

    /// Unlinks `node` and frees it, returning its value.
    ///
    /// # Safety
    /// `node` must be a live node of this list.
    unsafe fn unlink(&mut self, node: *mut Node) -> i64 {
        // SAFETY: node came from Box::into_raw and is still linked into this list
        let boxed = unsafe { Box::from_raw(node) };
        // SAFETY: neighbors are null or live nodes of this list
        unsafe {
            match boxed.prev.as_mut() {
                Some(p) => p.next = boxed.next,
                None => self.head = boxed.next,
            }
            match boxed.next.as_mut() {
                Some(n) => n.prev = boxed.prev,
                None => self.tail = boxed.prev,
            }
        }
        self.len -= 1;
        boxed.value
    }

    fn pop_front(&mut self) -> Option<i64> {
        // SAFETY: head is null or a live node of this list
        (!self.head.is_null()).then(|| unsafe { self.unlink(self.head) })
    }

    fn pop_back(&mut self) -> Option<i64> {
        // SAFETY: tail is null or a live node of this list
        (!self.tail.is_null()).then(|| unsafe { self.unlink(self.tail) })
    }

    fn remove(&mut self, value: i64) -> bool {
        let mut cur = self.head;
        while !cur.is_null() {
            // SAFETY: cur is a live node of this list
            unsafe {
                if (*cur).value == value {
                    self.unlink(cur);
                    return true;
                }
                cur = (*cur).next;
            }
        }
        false
    }

    fn values(&self, forward: bool) -> Vec<i64> {
        let mut out = Vec::new();
        let mut cur = if forward { self.head } else { self.tail };
        // SAFETY: every pointer reached is null or a live node of this list
        while let Some(n) = unsafe { cur.as_ref() } {
            out.push(n.value);
            cur = if forward { n.next } else { n.prev };
        }
        out
    }
}

impl Drop for List {
    fn drop(&mut self) {
        while self.pop_front().is_some() {}
    }
}

fn join(v: &[i64]) -> String {
    v.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(" ")
}

fn main() {
    let mut list = List::new();
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let p: Vec<&str> = line.split_whitespace().collect();
        let arg = p.get(1).map(|s| s.parse::<i64>().unwrap());
        match p.first().copied() {
            Some("push_front") => list.push_front(arg.unwrap()),
            Some("push_back") => list.push_back(arg.unwrap()),
            Some("pop_front") => match list.pop_front() {
                Some(v) => println!("{v}"),
                None => println!("empty"),
            },
            Some("pop_back") => match list.pop_back() {
                Some(v) => println!("{v}"),
                None => println!("empty"),
            },
            Some("remove") => {
                let x = arg.unwrap();
                if list.remove(x) { println!("removed {x}") } else { println!("not found {x}") }
            }
            Some("print") => {
                if list.len == 0 {
                    println!("[]");
                } else {
                    println!("{} | {}", join(&list.values(true)), join(&list.values(false)));
                }
            }
            _ => {}
        }
    }
    println!("len: {}", list.len);
}
```

```hint
Write one `unsafe fn unlink(&mut self, node: *mut Node) -> i64` that fixes up both neighbors (or `head` /
`tail` when there is no neighbor) and frees the node with `Box::from_raw`. `pop_front`, `pop_back` and
`remove` all use it.
```

```hint
`ptr.as_mut()` and `ptr.as_ref()` turn a raw pointer into `Option<&mut T>` / `Option<&T>` (`None` for null),
which makes the head/tail special cases read like ordinary matches.
```

```stdin
push_back 1
push_back 2
push_front 0
print
pop_back
remove 0
print
pop_front
pop_front
print
```

```expected
0 1 2 | 2 1 0
2
removed 0
1 | 1
1
empty
[]
len: 0
```

```stdin
push_back 5
push_back 6
push_back 5
remove 5
remove 7
print
push_front 9
remove 5
print
```

```expected
removed 5
not found 7
6 5 | 5 6
removed 5
9 6 | 6 9
len: 2
```

```stdin
pop_back
push_front 3
push_front 2
push_front 1
remove 2
remove 1
remove 3
push_back 4
push_back 8
pop_back
print
```

```expected hidden
empty
removed 2
removed 1
removed 3
8
4 | 4
len: 1
```

```checks
must Box::into_raw :: Allocate nodes with Box::into_raw.
must Box::from_raw :: Free nodes with Box::from_raw.
must impl\s+Drop\s+for\s+List :: Free the remaining nodes in Drop.
mustnot LinkedList|VecDeque :: Build the list yourself.
```
:::
