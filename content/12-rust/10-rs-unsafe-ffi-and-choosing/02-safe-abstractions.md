---
title: Safe Abstractions over Unsafe Code
summary: How the standard library hides unsafe code behind safe APIs - split_at_mut built from raw parts, a minimal Vec built on std::alloc next to a C++ vector built on operator new, soundness and invariants, privacy as the safety boundary, and unsafe impl Send and Sync.
---

## The pattern

The standard library is full of `unsafe` code: `Vec`, `String`, `HashMap`, `Rc`, `Mutex`, channels and
threads are all built on raw pointers, allocation and OS calls. Yet you used all of them from safe code.
The pattern that makes this work:

1. a type with **private fields** holding raw state (pointers, lengths, capacities);
2. **invariants** about that state (`len <= cap`, the first `len` slots are initialized, the pointer came
   from the allocator with this capacity...);
3. **safe public methods** that use `unsafe` internally, each relying on the invariants and each
   re-establishing them before returning.

An abstraction is **sound** if no sequence of calls from safe code, however strange, can cause undefined
behavior. That is a much stronger promise than "works when used correctly", and it is what lets the rest
of the program stay safe.

## split_at_mut

The borrow checker can't see that two index ranges are disjoint, so this is rejected even though it is
fine:

```rust compile-error
fn main() {
    let mut v = [1, 2, 3, 4];
    let left = &mut v[..2];
    let right = &mut v[2..]; // error[E0499]: second mutable borrow of `v`
    left[0] += right[0];
}
```

In C++, nothing stops two overlapping `std::span`s either, so the disjointness is your responsibility in
every call. Rust's standard library proves disjointness **once**, inside `split_at_mut`, and gives safe code
a function it can't misuse:

:::compare Two mutable views of one buffer
```cpp run
#include <iostream>
#include <span>
#include <vector>

void add_halves(std::span<int> left, std::span<int> right) {
    for (std::size_t i = 0; i < left.size() && i < right.size(); ++i) left[i] += right[i];
}

int main() {
    std::vector<int> v = {1, 2, 3, 4, 5};
    std::span<int> all(v);
    add_halves(all.first(2), all.subspan(2)); // disjoint: fine
    add_halves(all.first(3), all.subspan(1)); // overlapping: compiles too
    for (int x : v) std::cout << x << ' ';
    std::cout << '\n';
}
```

```output
10 9 7 4 5 
```

```rust run
fn my_split_at_mut(s: &mut [i32], mid: usize) -> (&mut [i32], &mut [i32]) {
    let len = s.len();
    assert!(mid <= len); // the check that makes the unsafe block sound
    let p = s.as_mut_ptr();
    // SAFETY: [0, mid) and [mid, len) are in bounds and do not overlap,
    // and `s` is mutably borrowed for as long as both halves live
    unsafe {
        (
            std::slice::from_raw_parts_mut(p, mid),
            std::slice::from_raw_parts_mut(p.add(mid), len - mid),
        )
    }
}

fn main() {
    let mut v = [1, 2, 3, 4, 5];
    let (left, right) = my_split_at_mut(&mut v, 2);
    for (l, r) in left.iter_mut().zip(right.iter()) {
        *l += *r;
    }
    println!("{v:?}"); // overlapping halves can't be requested at all
}
```

```output
[4, 6, 3, 4, 5]
```
:::

Three things make `my_split_at_mut` sound:

- the `assert!` guarantees both ranges are in bounds, **for every input**, including `mid > len`
  (which panics instead of creating an out-of-bounds slice);
- the ranges are disjoint by construction, so the two `&mut` never alias;
- the signature ties both results to the input borrow's lifetime, so `v` stays mutably borrowed while
  they exist.

Remove the `assert!` and the function becomes **unsound**: still correct when callers pass a valid `mid`,
but a safe caller could cause UB. In Rust, that is a bug in the function, not in the caller.

> **Note:** Privacy is part of soundness. If `Vec`'s `len` field were public, safe code could set it past
> the initialized elements, and every `unsafe` block in `Vec` that trusts `len` would become UB. The module
> privacy boundary from the previous module is what makes "the first `len` slots are initialized" an
> invariant the type can rely on.

## A minimal Vec

A growable array needs raw memory: allocate capacity for `cap` elements, construct elements one at a time,
grow by reallocating, and destroy exactly the initialized ones. C++ does this with `operator new`,
placement new and explicit destructor calls; Rust with `std::alloc` and `ptr::write`/`drop_in_place`.

:::compare Raw storage, constructed one element at a time
```cpp run
#include <cstddef>
#include <iostream>
#include <new>
#include <string>
#include <utility>

template <class T>
class MiniVec {
    T* data = nullptr;
    std::size_t len = 0, cap = 0;
public:
    MiniVec() = default;
    MiniVec(const MiniVec&) = delete;
    MiniVec& operator=(const MiniVec&) = delete;
    ~MiniVec() {
        for (std::size_t i = 0; i < len; ++i) data[i].~T();
        ::operator delete(data);
    }
    void push(T v) {
        if (len == cap) {
            std::size_t ncap = cap ? cap * 2 : 4;
            T* nd = static_cast<T*>(::operator new(ncap * sizeof(T)));
            for (std::size_t i = 0; i < len; ++i) {   // move each element:
                new (nd + i) T(std::move(data[i]));  // objects may hold
                data[i].~T();                        // pointers to themselves
            }
            ::operator delete(data);
            data = nd;
            cap = ncap;
        }
        new (data + len) T(std::move(v));            // placement new
        ++len;
    }
    const T& operator[](std::size_t i) const { return data[i]; }
    std::size_t size() const { return len; }
    std::size_t capacity() const { return cap; }
};

int main() {
    MiniVec<std::string> v;
    for (int i = 0; i < 6; ++i) v.push("item" + std::to_string(i));
    std::cout << v.size() << '/' << v.capacity() << ' ' << v[0] << ' ' << v[5] << '\n';
}
```

```output
6/8 item0 item5
```

```rust run
use std::alloc::{self, Layout};
use std::ptr;

pub struct MiniVec<T> {
    ptr: *mut T, // invariant: allocated for `cap` T's (or null if cap == 0)
    len: usize,  // invariant: slots [0, len) are initialized, len <= cap
    cap: usize,
}

impl<T> MiniVec<T> {
    pub fn new() -> Self {
        assert!(size_of::<T>() != 0, "zero-sized types not supported");
        MiniVec { ptr: ptr::null_mut(), len: 0, cap: 0 }
    }
    pub fn push(&mut self, v: T) {
        if self.len == self.cap {
            let new_cap = if self.cap == 0 { 4 } else { self.cap * 2 };
            let layout = Layout::array::<T>(new_cap).unwrap();
            // SAFETY: layout has non-zero size; the old block (if any) was
            // allocated with Layout::array::<T>(self.cap)
            let p = unsafe {
                if self.cap == 0 {
                    alloc::alloc(layout)
                } else {
                    let old = Layout::array::<T>(self.cap).unwrap();
                    alloc::realloc(self.ptr.cast(), old, layout.size()) // a byte copy
                }
            };
            if p.is_null() {
                alloc::handle_alloc_error(layout);
            }
            self.ptr = p.cast();
            self.cap = new_cap;
        }
        // SAFETY: len < cap, so this slot is allocated and uninitialized
        unsafe { self.ptr.add(self.len).write(v) };
        self.len += 1;
    }
    pub fn get(&self, i: usize) -> Option<&T> {
        // SAFETY: i < len, so the slot is initialized
        (i < self.len).then(|| unsafe { &*self.ptr.add(i) })
    }
    pub fn len(&self) -> usize { self.len }
    pub fn capacity(&self) -> usize { self.cap }
}

impl<T> Drop for MiniVec<T> {
    fn drop(&mut self) {
        if self.cap == 0 { return; }
        // SAFETY: [0, len) are initialized; the block was allocated with this layout
        unsafe {
            ptr::drop_in_place(ptr::slice_from_raw_parts_mut(self.ptr, self.len));
            alloc::dealloc(self.ptr.cast(), Layout::array::<T>(self.cap).unwrap());
        }
    }
}

fn main() {
    let mut v = MiniVec::new();
    for i in 0..6 {
        v.push(format!("item{i}"));
    }
    println!("{}/{} {} {}", v.len(), v.capacity(), v.get(0).unwrap(), v.get(5).unwrap());
}
```

```output
6/8 item0 item5
```
:::

The structure is the same, with one deep difference: the C++ version must **move-construct** every element
into the new buffer, because a C++ object may contain pointers into itself and its move constructor may need
to fix them up. Rust has no move constructors: **every move is a byte copy**, and a type that must not move
is expressed with `Pin` instead. So `realloc`, a plain memory copy that can often grow the block in place,
is correct for any `T`. That is also why `Vec<String>` can grow with a single `memcpy`.

What each piece does:

- `Layout::array::<T>(n)` computes size and alignment (and fails on overflow, where C++'s
  `n * sizeof(T)` silently wraps).
- `ptr.add(i).write(v)` moves `v` into uninitialized memory without trying to drop the old contents (an
  assignment `*p = v` would drop the garbage "previous value": UB).
- `ptr::drop_in_place` runs destructors of the initialized elements; `dealloc` frees the block with the same
  layout it was allocated with.
- `get` returns `Option<&T>` borrowed from `&self`, so a reference into the buffer cannot outlive a later
  `push` that reallocates. In C++, `T& r = v[0]; v.push(x);` leaves `r` dangling and compiles.

The real `Vec` adds zero-sized type support, `RawVec` to share allocation logic, `NonNull` instead of
`*mut` (enabling the `Option<Vec<T>>` niche optimization), and `PhantomData<T>` so the compiler knows the
vector owns `T`s.

## unsafe impl Send and Sync

`MiniVec<T>` contains a raw pointer, so the compiler **does not** implement `Send` or `Sync` for it
automatically: it can't know what the pointer means. Since `MiniVec` owns its elements exactly like a
`Vec`, it is as thread-safe as `T` is, and the author says so with an `unsafe impl`:

```rust
// SAFETY: MiniVec<T> owns its T's uniquely; sending it sends the T's
unsafe impl<T: Send> Send for MiniVec<T> {}
// SAFETY: &MiniVec<T> only gives out &T
unsafe impl<T: Sync> Sync for MiniVec<T> {}
```

Implementing an `unsafe trait` is one of the five superpowers: the compiler trusts the promise, and a wrong
`Send` impl (say, on a type holding an `Rc`) reintroduces data races into safe code.

:::quiz
`fn first<T>(v: &[T]) -> &T { unsafe { v.get_unchecked(0) } }` is a public, safe function. Which statement is
correct?

- [ ] It is sound, because callers normally pass non-empty slices
- [x] It is unsound: safe code can call it with an empty slice and cause undefined behavior
- [ ] It is sound, because `unsafe` blocks are checked at run time
- [ ] It does not compile, because `get_unchecked` requires an `unsafe fn`

A safe function must be safe for **every** input. Either check (`assert!(!v.is_empty())`, or return
`Option`) or mark the function `unsafe fn` with a documented precondition.
:::

:::quiz
Why can Rust's `MiniVec` grow with `realloc`, while a C++ vector must move-construct each element?

- [ ] Rust strings are allocated on the stack
- [x] In Rust every move is a bitwise copy; there are no move constructors that could need to run
- [ ] `realloc` calls Rust's `Clone` implementations
- [ ] C++ forbids `realloc` for all types

C++ objects may be self-referential and fix themselves up in their move constructors. Rust types can't
observe being moved, so copying the bytes is always a valid move (types that must stay put use `Pin`).
:::

:::exercise Write split_at_mut {easy}
Implement `my_split_at_mut(s: &mut [i64], mid: usize) -> (&mut [i64], &mut [i64])` with
`std::slice::from_raw_parts_mut`. It must panic if `mid > s.len()`, like the real one.

**Input:** `MID` then a list of integers.
**Output:** if `MID` is larger than the number of integers, print `bad split` (detect it in `main` before
calling). Otherwise, double every element of the left part, negate every element of the right part
(the two loops must use the two halves), and print the whole list separated by spaces.

```rust starter
use std::io::Read;

fn my_split_at_mut(s: &mut [i64], mid: usize) -> (&mut [i64], &mut [i64]) {
    let _ = mid;
    (s, &mut [])
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let mid = nums[0] as usize;
    let mut v = nums[1..].to_vec();
    let (left, right) = my_split_at_mut(&mut v, mid);
    for x in left.iter_mut() {
        *x *= 2;
    }
    for x in right.iter_mut() {
        *x = -*x;
    }
    let s: Vec<String> = v.iter().map(|x| x.to_string()).collect();
    println!("{}", s.join(" "));
}
```

```rust solution
use std::io::Read;

fn my_split_at_mut(s: &mut [i64], mid: usize) -> (&mut [i64], &mut [i64]) {
    let len = s.len();
    assert!(mid <= len, "mid out of bounds");
    let p = s.as_mut_ptr();
    // SAFETY: both ranges are in bounds and disjoint; they borrow from `s`
    unsafe {
        (
            std::slice::from_raw_parts_mut(p, mid),
            std::slice::from_raw_parts_mut(p.add(mid), len - mid),
        )
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let nums: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let mid = nums[0] as usize;
    let mut v = nums[1..].to_vec();
    if mid > v.len() {
        println!("bad split");
        return;
    }
    let (left, right) = my_split_at_mut(&mut v, mid);
    for x in left.iter_mut() {
        *x *= 2;
    }
    for x in right.iter_mut() {
        *x = -*x;
    }
    let s: Vec<String> = v.iter().map(|x| x.to_string()).collect();
    println!("{}", s.join(" "));
}
```

```hint
`std::slice::from_raw_parts_mut(ptr, len)` builds a `&mut [T]` from a pointer and a length. The second half
starts at `ptr.add(mid)`.
```

```stdin
2
1 2 3 4
```

```expected
2 4 -3 -4
```

```stdin
0
5 6
```

```expected
-5 -6
```

```stdin
3
1 2
```

```expected hidden
bad split
```

```stdin
3
7 8 9
```

```expected hidden
14 16 18
```

```checks
must from_raw_parts_mut :: Build the halves with from_raw_parts_mut.
must assert! :: Check mid with assert! so the function stays sound.
mustnot (?<![\w])split_at_mut\( :: Implement it yourself instead of calling slice::split_at_mut.
```
:::

:::exercise Port a placement-new stack to safe Rust {medium}
Port this C++ fixed-capacity stack, which manages raw storage with placement new, to **safe** Rust using a
const generic capacity and an array of `Option<T>`.

```cpp
#include <cstddef>
#include <iostream>
#include <new>
#include <string>

template <class T, std::size_t N>
class FixedStack {
    alignas(T) unsigned char buf[N * sizeof(T)];
    std::size_t n = 0;
    T* slot(std::size_t i) { return std::launder(reinterpret_cast<T*>(buf + i * sizeof(T))); }
public:
    ~FixedStack() { while (n) slot(--n)->~T(); }
    bool push(const T& v) {
        if (n == N) return false;
        new (buf + n * sizeof(T)) T(v);
        ++n;
        return true;
    }
    bool pop(T& out) {
        if (n == 0) return false;
        T* p = slot(--n);
        out = std::move(*p);
        p->~T();
        return true;
    }
    const T* top() { return n ? slot(n - 1) : nullptr; }
    std::size_t size() const { return n; }
};

int main() {
    FixedStack<std::string, 3> s;
    for (std::string cmd; std::cin >> cmd;) {
        if (cmd == "push") {
            std::string v;
            std::cin >> v;
            std::cout << (s.push(v) ? "ok" : "full") << '\n';
        } else if (cmd == "pop") {
            std::string v;
            std::cout << (s.pop(v) ? v : "empty") << '\n';
        } else if (cmd == "top") {
            const std::string* t = s.top();
            std::cout << (t ? *t : "empty") << '\n';
        }
    }
    std::cout << "size " << s.size() << '\n';
}
```

**Input:** commands `push WORD`, `pop`, `top`.
**Output:** exactly what the C++ program prints (capacity 3).

Write `struct FixedStack<T, const N: usize>` with `push(&mut self, T) -> Result<(), T>` (hand the value back
when full), `pop(&mut self) -> Option<T>`, `top(&self) -> Option<&T>` and `len(&self)`, storing the elements
in `[Option<T>; N]`. No `unsafe`.

```rust starter
use std::io::Read;

struct FixedStack<T, const N: usize> {
    items: Vec<T>,
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let s: FixedStack<String, 3> = FixedStack { items: Vec::new() };
    println!("size {}", s.items.len());
}
```

```rust solution
use std::io::Read;

struct FixedStack<T, const N: usize> {
    slots: [Option<T>; N],
    n: usize,
}

impl<T, const N: usize> FixedStack<T, N> {
    fn new() -> Self {
        FixedStack { slots: std::array::from_fn(|_| None), n: 0 }
    }
    fn push(&mut self, v: T) -> Result<(), T> {
        if self.n == N {
            return Err(v);
        }
        self.slots[self.n] = Some(v);
        self.n += 1;
        Ok(())
    }
    fn pop(&mut self) -> Option<T> {
        if self.n == 0 {
            return None;
        }
        self.n -= 1;
        self.slots[self.n].take()
    }
    fn top(&self) -> Option<&T> {
        self.n.checked_sub(1).and_then(|i| self.slots[i].as_ref())
    }
    fn len(&self) -> usize {
        self.n
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut s: FixedStack<String, 3> = FixedStack::new();
    let mut it = input.split_whitespace();
    while let Some(cmd) = it.next() {
        match cmd {
            "push" => {
                let v = it.next().unwrap().to_string();
                println!("{}", if s.push(v).is_ok() { "ok" } else { "full" });
            }
            "pop" => println!("{}", s.pop().unwrap_or_else(|| "empty".to_string())),
            "top" => println!("{}", s.top().map(|t| t.as_str()).unwrap_or("empty")),
            _ => {}
        }
    }
    println!("size {}", s.len());
}
```

```hint
`[Option<T>; N]` for a `T` that isn't `Copy` can be created with `std::array::from_fn(|_| None)`.
`Option::take` moves the value out and leaves `None` behind: no manual destructor call needed.
```

```stdin
push a
push b
top
push c
push d
pop
pop
top
```

```expected
ok
ok
b
ok
full
c
b
a
size 1
```

```stdin
pop
top
push x
pop
pop
```

```expected hidden
empty
empty
ok
x
empty
size 0
```

```checks
mustnot unsafe :: The port needs no unsafe code.
must const\s+N\s*:\s*usize :: Use a const generic capacity.
must \[Option<T>;\s*N\] :: Store the elements in [Option<T>; N].
```
:::

:::exercise A raw-memory vector {hard}
Build `RawVec<T>` on `std::alloc` (no `Vec`, `Box<[T]>` or other collection inside it) with:
`new`, `push`, `pop -> Option<T>`, `insert(i, v)` (shifting later elements right; `i == len` appends),
`remove(i) -> T` (shifting left), `get(i) -> Option<&T>`, `len`, `capacity`, and `Drop`. Growth policy:
capacity 0, then 4, then doubling. `insert` and `remove` with a bad index return an error instead of
panicking (`insert` hands the value back).

To check that every element is dropped exactly once, the program stores `Tracked(String)` values whose
`Drop` increments a global counter.

**Input:** commands `push S`, `pop`, `insert I S`, `remove I`, `get I`, `stats`.
**Output:**

- `pop`/`remove`: the removed string (then it is dropped), or `empty` / `out of range`;
- `insert`: nothing, or `out of range`; `get`: the string or `out of range`; `push`: nothing;
- `stats`: `len L cap C: S1 S2 ...` (the strings in order; nothing after the colon if empty).

At the end, drop the vector and print `created N, dropped M`.

```rust starter
use std::io::BufRead;
use std::sync::atomic::{AtomicUsize, Ordering};

static DROPS: AtomicUsize = AtomicUsize::new(0);

struct Tracked(String);

impl Drop for Tracked {
    fn drop(&mut self) {
        DROPS.fetch_add(1, Ordering::Relaxed);
    }
}

fn main() {
    let mut created = 0;
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        if line.starts_with("push") {
            created += 1;
            let _t = Tracked(line);
        }
    }
    println!("created {created}, dropped {}", DROPS.load(Ordering::Relaxed));
}
```

```rust solution
use std::alloc::{self, Layout};
use std::io::BufRead;
use std::ptr;
use std::sync::atomic::{AtomicUsize, Ordering};

static DROPS: AtomicUsize = AtomicUsize::new(0);

struct Tracked(String);

impl Drop for Tracked {
    fn drop(&mut self) {
        DROPS.fetch_add(1, Ordering::Relaxed);
    }
}

struct RawVec<T> {
    ptr: *mut T,
    len: usize,
    cap: usize,
}

impl<T> RawVec<T> {
    fn new() -> Self {
        assert!(size_of::<T>() != 0);
        RawVec { ptr: ptr::null_mut(), len: 0, cap: 0 }
    }

    fn grow(&mut self) {
        let new_cap = if self.cap == 0 { 4 } else { self.cap * 2 };
        let layout = Layout::array::<T>(new_cap).unwrap();
        // SAFETY: non-zero size; the old block was allocated with Layout::array::<T>(cap)
        let p = unsafe {
            if self.cap == 0 {
                alloc::alloc(layout)
            } else {
                alloc::realloc(self.ptr.cast(), Layout::array::<T>(self.cap).unwrap(), layout.size())
            }
        };
        if p.is_null() {
            alloc::handle_alloc_error(layout);
        }
        self.ptr = p.cast();
        self.cap = new_cap;
    }

    fn push(&mut self, v: T) {
        if self.len == self.cap {
            self.grow();
        }
        // SAFETY: len < cap: allocated, uninitialized slot
        unsafe { self.ptr.add(self.len).write(v) };
        self.len += 1;
    }

    fn pop(&mut self) -> Option<T> {
        if self.len == 0 {
            return None;
        }
        self.len -= 1;
        // SAFETY: slot len was initialized and is now outside [0, len)
        Some(unsafe { self.ptr.add(self.len).read() })
    }

    fn insert(&mut self, i: usize, v: T) -> Result<(), T> {
        if i > self.len {
            return Err(v);
        }
        if self.len == self.cap {
            self.grow();
        }
        // SAFETY: shifting [i, len) right by one stays within cap; then slot i is free
        unsafe {
            let p = self.ptr.add(i);
            ptr::copy(p, p.add(1), self.len - i);
            p.write(v);
        }
        self.len += 1;
        Ok(())
    }

    fn remove(&mut self, i: usize) -> Option<T> {
        if i >= self.len {
            return None;
        }
        // SAFETY: slot i is initialized; shifting (i, len) left by one stays in bounds
        unsafe {
            let p = self.ptr.add(i);
            let v = p.read();
            ptr::copy(p.add(1), p, self.len - i - 1);
            self.len -= 1;
            Some(v)
        }
    }

    fn get(&self, i: usize) -> Option<&T> {
        // SAFETY: i < len: initialized
        (i < self.len).then(|| unsafe { &*self.ptr.add(i) })
    }
}

impl<T> Drop for RawVec<T> {
    fn drop(&mut self) {
        if self.cap == 0 {
            return;
        }
        // SAFETY: [0, len) initialized; block allocated with this layout
        unsafe {
            ptr::drop_in_place(ptr::slice_from_raw_parts_mut(self.ptr, self.len));
            alloc::dealloc(self.ptr.cast(), Layout::array::<T>(self.cap).unwrap());
        }
    }
}

fn main() {
    let mut v: RawVec<Tracked> = RawVec::new();
    let mut created = 0;
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.first().copied() {
            Some("push") => {
                created += 1;
                v.push(Tracked(p[1].to_string()));
            }
            Some("pop") => match v.pop() {
                Some(t) => println!("{}", t.0),
                None => println!("empty"),
            },
            Some("insert") => {
                created += 1;
                if v.insert(p[1].parse().unwrap(), Tracked(p[2].to_string())).is_err() {
                    println!("out of range");
                }
            }
            Some("remove") => match v.remove(p[1].parse().unwrap()) {
                Some(t) => println!("{}", t.0),
                None => println!("out of range"),
            },
            Some("get") => match v.get(p[1].parse().unwrap()) {
                Some(t) => println!("{}", t.0),
                None => println!("out of range"),
            },
            Some("stats") => {
                let items: Vec<&str> = (0..v.len).map(|i| v.get(i).unwrap().0.as_str()).collect();
                println!("len {} cap {}: {}", v.len, v.cap, items.join(" "));
            }
            _ => {}
        }
    }
    drop(v);
    println!("created {created}, dropped {}", DROPS.load(Ordering::Relaxed));
}
```

```hint
`ptr::copy(src, dst, count)` is `memmove`: it handles the overlapping ranges of a shift. Move an element
out with `ptr.read()`, in with `ptr.write(v)`; neither runs a destructor on the slot.
```

```hint
A rejected `insert` must still drop its value exactly once: returning it in `Err` and letting the caller
drop it does that. Count `created` for every `Tracked` you construct, including rejected ones.
```

```stdin
push a
push b
push c
insert 1 x
stats
push d
stats
remove 0
pop
get 1
get 9
stats
```

```expected
len 4 cap 4: a x b c
len 5 cap 8: a x b c d
a
d
b
out of range
len 3 cap 8: x b c
created 5, dropped 5
```

```stdin
pop
remove 0
insert 1 z
insert 0 y
stats
```

```expected
empty
out of range
out of range
len 1 cap 4: y
created 2, dropped 2
```

```stdin
insert 0 c
insert 0 b
insert 0 a
insert 3 d
insert 2 m
insert 5 z
remove 4
remove 4
stats
```

```expected hidden
d
z
len 4 cap 8: a b m c
created 6, dropped 6
```

```checks
must alloc::(alloc|realloc)|std::alloc::alloc :: Allocate with std::alloc.
must dealloc :: Free the buffer with dealloc.
must impl<T>\s+Drop\s+for\s+RawVec :: Implement Drop for RawVec.
must ptr::copy :: Shift elements with ptr::copy.
```
:::
