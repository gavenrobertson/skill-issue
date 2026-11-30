---
title: Avoiding Allocations
summary: Why heap allocations are expensive, how to count them by replacing operator new, and the everyday techniques that remove them - reserve, reusing buffers, std::string_view, the small string optimization, and small vectors with inline storage.
---

## What an allocation costs

`new`, `std::make_unique`, `std::vector` growth and `std::string` copies all end up in the global
`operator new`, which (on Linux) calls `malloc`. A `malloc`/`free` pair typically costs **20-100 ns**
uncontended, can take a lock or a system call when the heap needs more memory, and has hidden costs on
top:

- freshly allocated memory is usually **not in cache**, and touching new pages causes **page faults**;
- objects allocated separately end up **scattered**, which hurts locality (previous lessons);
- in multithreaded programs, allocators can **contend** on shared structures.

In hot loops, allocations are often the single biggest cost. The good news: most of them are easy to
remove once you can see them.

## Counting allocations

The global `operator new` and `operator delete` are **replaceable**: if your program defines them, the
linker uses yours everywhere, including inside the standard library. That gives you a precise
allocation counter:

```cpp run
#include <cstddef>
#include <cstdlib>
#include <iostream>
#include <new>
#include <string>
#include <vector>

static std::size_t allocations = 0;

void* operator new(std::size_t size) {
    ++allocations;
    if (void* p = std::malloc(size ? size : 1)) return p;
    throw std::bad_alloc();
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }   // the sized version (C++14)

template <typename F>
std::size_t count_allocations(F f) {
    const std::size_t before = allocations;
    f();
    return allocations - before;
}

int main() {
    std::cout << "push_back x1000:        " << count_allocations([] {
        std::vector<int> v;
        for (int i = 0; i < 1000; ++i) v.push_back(i);
    }) << '\n';
    std::cout << "reserve + push_back:    " << count_allocations([] {
        std::vector<int> v;
        v.reserve(1000);
        for (int i = 0; i < 1000; ++i) v.push_back(i);
    }) << '\n';
    std::cout << "short string (15 chars): " << count_allocations([] { std::string s(15, 'x'); }) << '\n';
    std::cout << "long string (16 chars):  " << count_allocations([] { std::string s(16, 'x'); }) << '\n';
}
```

```output
push_back x1000:        11
reserve + push_back:    1
short string (15 chars): 0
long string (16 chars):  1
```

The numbers are those of libstdc++ (GCC's standard library); other implementations grow differently
and have different short-string limits, but the pattern is the same everywhere.

> **Note:** A real `operator new` replacement must also handle the `new[]`, aligned and `nothrow`
> variants if your program uses them; the defaults of the unreplaced ones forward to the plain versions
> for most uses. Tools like `heaptrack`, `valgrind --tool=massif` or `perf` can count allocations
> without changing the code.

## Technique 1: `reserve` (and `shrink_to_fit` rarely)

A `std::vector` that grows by `push_back` reallocates whenever it runs out of capacity, doubling it
(libstdc++) each time, and **moves every element** on each reallocation. If you know the final size, or
an upper bound, call `reserve(n)` first: one allocation, no moves. The same applies to `std::string`
(`reserve`) and `std::unordered_map` (`reserve(n)` avoids rehashing).

## Technique 2: reuse buffers

`clear()` destroys the elements but **keeps the capacity**. Hoist containers out of loops and reuse
them, instead of creating a fresh one per iteration:

```cpp
// allocates (at least) once per line
while (std::getline(in, line)) {
    std::vector<std::string> fields = split(line);
    process(fields);
}

// allocates only while the buffers are still growing
std::vector<std::string_view> fields;
while (std::getline(in, line)) {     // getline reuses line's capacity too
    fields.clear();
    split_into(line, fields);
    process(fields);
}
```

## Technique 3: `std::string_view`

A `std::string_view` (C++17) is a non-owning **pointer + length** that refers to characters stored
elsewhere. Copying it, passing it by value and taking `substr` of it never allocate:

```cpp run
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

// Splits without allocating any strings: every field points into `text`.
std::vector<std::string_view> split(std::string_view text, char sep) {
    std::vector<std::string_view> out;
    std::size_t start = 0;
    for (;;) {
        const std::size_t pos = text.find(sep, start);
        out.push_back(text.substr(start, pos - start));   // npos - start is fine: substr clamps
        if (pos == std::string_view::npos) return out;
        start = pos + 1;
    }
}

int main() {
    const std::string line = "id,name,score,,end";
    for (std::string_view field : split(line, ',')) std::cout << '[' << field << ']';
    std::cout << '\n';
}
```

```output
[id][name][score][][end]
```

Use `std::string_view` for **read-only string parameters**: a `const std::string&` parameter forces callers
with a literal or a `char*` to construct a temporary `std::string` (an allocation if it's long); a
`std::string_view` parameter accepts all of them for free.

> **Pitfall:** A `string_view` doesn't own anything. Returning a view into a local string, storing a view
> of a temporary (`std::string_view v = std::string("...") + "x";`), or keeping views into a `std::string`
> that later grows (and reallocates) all leave **dangling** views. The compiler won't stop you.

## Technique 4: the small string optimization and small vectors

`std::string` doesn't allocate for short strings: libstdc++ stores up to 15 characters inside the string
object itself (the **small string optimization**, SSO). That's why the 15-character string above cost 0
allocations and the 16-character one cost 1.

The same idea for vectors is a **small vector**: a container with room for `N` elements *inside* the
object, which only allocates when it grows beyond `N`. LLVM's `SmallVector`, Boost's `small_vector` and
`absl::InlinedVector` all work this way. When most instances are small (the arguments of a function call,
the children of most tree nodes, the fields of most CSV lines), they eliminate almost every allocation.
You'll build one in an exercise below.

When the maximum size is known at compile time, `std::array` (no heap at all) is simpler still.

:::quiz
Which of these calls allocates memory, with libstdc++? Assume `void f(const std::string& s);` and
`void g(std::string_view s);`.

- [x] `f("this literal is definitely longer than fifteen characters")`
- [ ] `g("this literal is definitely longer than fifteen characters")`
- [ ] `f("short")`
- [ ] `g(std::string_view(existing_string).substr(3, 40))`

`f` needs a `std::string`, so a temporary is constructed from the literal; a long one exceeds the SSO
buffer and allocates. A short one fits in the SSO buffer. `string_view` never allocates; its `substr`
just makes another view.
:::

:::quiz
`std::vector<int> v; v.reserve(100);` then 100 `push_back`s, then `v.clear();` then 50 `push_back`s.
How many allocations in total?

- [x] 1
- [ ] 2
- [ ] 51
- [ ] 8

`reserve(100)` allocates once. `clear()` keeps the capacity, so the next 50 elements fit without
reallocating.
:::

:::exercise Split into views {easy}
For each input line, split it on `,` into `std::string_view` fields (no `std::string` per field), and print
the number of fields and the longest field (the first one if there's a tie; print `(empty)` if the
longest field is empty). A line with no commas has one field; an empty line has one empty field.

**Input:** lines until end of input.
**Output:** per line, `N fields, longest "F"` or `N fields, longest (empty)`.

```cpp starter
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

void split_into(std::string_view text, char sep, std::vector<std::string_view>& out) {
    std::size_t start = 0;
    for (;;) {
        const std::size_t pos = text.find(sep, start);
        out.push_back(text.substr(start, pos - start));
        if (pos == std::string_view::npos) return;
        start = pos + 1;
    }
}

int main() {
    std::string line;
    std::vector<std::string_view> fields;   // reused for every line
    while (std::getline(std::cin, line)) {
        fields.clear();
        split_into(line, ',', fields);
        std::string_view longest = fields[0];
        for (std::string_view f : fields)
            if (f.size() > longest.size()) longest = f;
        std::cout << fields.size() << " fields, longest ";
        if (longest.empty()) std::cout << "(empty)\n";
        else std::cout << '"' << longest << "\"\n";
    }
}
```

```hint
`text.find(',', start)` returns `std::string_view::npos` when there's no more separator; then the last field
is `text.substr(start)`, and `text.substr(start, npos - start)` does the same thing.
```

```hint
The `string_view`s point into `line`, so use them before the next `getline` overwrites it.
```

```stdin
id,name,score
alpha,,beta,gamma
single
```

```expected
3 fields, longest "score"
4 fields, longest "alpha"
1 fields, longest "single"
```

```stdin

,,
a,bb,cc,d
```

```expected
1 fields, longest (empty)
3 fields, longest (empty)
4 fields, longest "bb"
```

```stdin
a long field with spaces,x
trailing,
```

```expected hidden
2 fields, longest "a long field with spaces"
2 fields, longest "trailing"
```

```checks
must std::string_view :: Split into std::string_view fields.
mustnot std::vector<\s*std::string\s*> :: Don't build a vector of std::string per line.
```
:::

:::exercise Count the allocations {medium}
Replace the global `operator new` and `operator delete` (both the plain and the sized delete) with versions
that count allocations, and use them to measure three workloads for given `n` and `L`:

1. `push_back` `n` ints into an empty `std::vector<int>` (no reserve);
2. the same after `reserve(n)`;
3. `reserve(n)` on a `std::vector<std::string>`, then `emplace_back(L, 'x')` `n` times.

Count only the allocations made **during** each workload (take the difference of the counter before and
after), and print nothing while measuring.

**Input:** `n L` (`0 <= n <= 100000`, `0 <= L <= 100`).
**Output:**

```
no reserve: A
reserve: B
strings: C
```

```cpp starter
#include <cstdlib>
#include <iostream>
#include <new>
#include <string>
#include <vector>

int main() {
}
```

```cpp solution
#include <cstddef>
#include <cstdlib>
#include <iostream>
#include <new>
#include <string>
#include <vector>

static std::size_t allocations = 0;

void* operator new(std::size_t size) {
    ++allocations;
    if (void* p = std::malloc(size ? size : 1)) return p;
    throw std::bad_alloc();
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

template <typename F>
std::size_t measure(F f) {
    const std::size_t before = allocations;
    f();
    return allocations - before;
}

int main() {
    std::size_t n, L;
    std::cin >> n >> L;
    const std::size_t a = measure([n] {
        std::vector<int> v;
        for (std::size_t i = 0; i < n; ++i) v.push_back(static_cast<int>(i));
    });
    const std::size_t b = measure([n] {
        std::vector<int> v;
        v.reserve(n);
        for (std::size_t i = 0; i < n; ++i) v.push_back(static_cast<int>(i));
    });
    const std::size_t c = measure([n, L] {
        std::vector<std::string> v;
        v.reserve(n);
        for (std::size_t i = 0; i < n; ++i) v.emplace_back(L, 'x');
    });
    std::cout << "no reserve: " << a << "\nreserve: " << b << "\nstrings: " << c << '\n';
}
```

```hint
Replacement functions go at namespace scope with exactly these signatures:
`void* operator new(std::size_t)`, `void operator delete(void*) noexcept` and
`void operator delete(void*, std::size_t) noexcept`. Use `std::malloc` / `std::free` inside, never `new`.
```

```hint
Don't print inside the measured region: the first use of `std::cout` might allocate.
```

```stdin
1000 5
```

```expected
no reserve: 11
reserve: 1
strings: 1
```

```stdin
5 16
```

```expected
no reserve: 4
reserve: 1
strings: 6
```

```stdin
0 50
```

```expected hidden
no reserve: 0
reserve: 0
strings: 0
```

```stdin
1 15
```

```expected hidden
no reserve: 1
reserve: 1
strings: 1
```

```stdin
1025 16
```

```expected hidden
no reserve: 12
reserve: 1
strings: 1026
```

```checks
must operator\s+new :: Replace the global operator new.
must operator\s+delete :: Replace operator delete as well.
must std::malloc|malloc :: Allocate with malloc inside your operator new.
```
:::

:::exercise A small vector {medium}
Implement `SmallVec`, a vector of `int` with room for **4 elements inline** (an array member inside the
object). It only allocates when it grows beyond 4: it then moves to a heap buffer of capacity 8, and
doubles the capacity whenever the heap buffer is full. It never shrinks or returns to inline storage. Count
the heap allocations it makes.

Don't use `std::vector` (or any other standard container) inside; a `std::array<int, 4>` or `int[4]` plus a
`std::unique_ptr<int[]>` (or `new int[]`/`delete[]` in a destructor) is the idea.

**Input:** commands until end of input: `push x`, `pop` (prints the removed value, or `empty`), and
`print` (prints the elements separated by spaces, then `[inline cap 4]` or `[heap cap C]`, e.g.
`1 2 3 [inline cap 4]`; an empty vector prints just the bracket part).
**Output:** the command outputs, then `allocations K` at the end.

```cpp starter
#include <array>
#include <iostream>
#include <memory>
#include <string>

class SmallVec {
};

int main() {
}
```

```cpp solution
#include <array>
#include <cstddef>
#include <iostream>
#include <memory>
#include <string>

class SmallVec {
public:
    void push_back(int v) {
        if (size_ == capacity()) grow();
        data()[size_++] = v;
    }
    bool pop_back(int& out) {
        if (size_ == 0) return false;
        out = data()[--size_];
        return true;
    }
    std::size_t size() const { return size_; }
    std::size_t capacity() const { return heap_ ? heap_cap_ : inline_.size(); }
    bool on_heap() const { return heap_ != nullptr; }
    int operator[](std::size_t i) const { return data()[i]; }
    std::size_t allocations() const { return allocations_; }

private:
    int* data() { return heap_ ? heap_.get() : inline_.data(); }
    const int* data() const { return heap_ ? heap_.get() : inline_.data(); }

    void grow() {
        const std::size_t new_cap = heap_ ? heap_cap_ * 2 : 8;
        auto fresh = std::make_unique<int[]>(new_cap);   // the only allocation
        for (std::size_t i = 0; i < size_; ++i) fresh[i] = data()[i];
        heap_ = std::move(fresh);
        heap_cap_ = new_cap;
        ++allocations_;
    }

    std::array<int, 4> inline_{};
    std::unique_ptr<int[]> heap_;
    std::size_t heap_cap_ = 0;
    std::size_t size_ = 0;
    std::size_t allocations_ = 0;
};

int main() {
    SmallVec v;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            int x;
            std::cin >> x;
            v.push_back(x);
        } else if (cmd == "pop") {
            int x;
            if (v.pop_back(x)) std::cout << x << '\n';
            else std::cout << "empty\n";
        } else if (cmd == "print") {
            for (std::size_t i = 0; i < v.size(); ++i) std::cout << v[i] << ' ';
            if (v.on_heap()) std::cout << "[heap cap " << v.capacity() << "]\n";
            else std::cout << "[inline cap 4]\n";
        }
    }
    std::cout << "allocations " << v.allocations() << '\n';
}
```

```hint
Keep one helper `data()` that returns the heap pointer if there is one, else the inline array's pointer.
Then `push_back`, `pop_back` and `operator[]` don't need to care where the elements live.
```

```hint
When growing, copy the existing elements into the new buffer **before** replacing the old one: on the
first spill, the old one is the inline array, on later ones the previous heap buffer (which
`unique_ptr` frees when you assign the new one).
```

```stdin
push 1
push 2
push 3
print
push 4
print
push 5
print
pop
print
```

```expected
1 2 3 [inline cap 4]
1 2 3 4 [inline cap 4]
1 2 3 4 5 [heap cap 8]
5
1 2 3 4 [heap cap 8]
allocations 1
```

```stdin
pop
print
push 7
pop
pop
```

```expected
empty
[inline cap 4]
7
empty
allocations 0
```

```stdin
push 1
push 2
push 3
push 4
push 5
push 6
push 7
push 8
push 9
push 10
push 11
push 12
push 13
push 14
push 15
push 16
push 17
print
pop
pop
print
```

```expected hidden
1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 [heap cap 32]
17
16
1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 [heap cap 32]
allocations 3
```

```checks
mustnot std::vector|std::deque|std::list :: Manage the storage yourself instead of using a standard container.
```
:::
