---
title: RAII, the Rule of Five and Move Semantics
summary: What RAII means in one sentence, the rule of 0/3/5 and the silent copy you get by declaring a destructor, copy versus move, value categories, copy elision, perfect forwarding and reference collapsing, and why std::vector only moves your elements if the move constructor is noexcept.
---

If the knowledge round has a centre, it is this lesson. "Explain move semantics" is asked in nearly every
C++ interview, and the follow-ups (value categories, `std::forward`, `noexcept`) separate people who use
C++ from people who understand it.

## RAII in one sentence

**Resource Acquisition Is Initialization**: tie every resource (memory, a file, a lock, a socket) to the
lifetime of an object whose constructor acquires it and whose destructor releases it. Because destructors
run on every exit path, including exceptions, you get release-exactly-once without `finally` or manual
cleanup. `std::vector`, `std::unique_ptr`, `std::lock_guard` and `std::fstream` are all RAII types; the
interview answer should name one and say what its destructor does.

## Rule of zero, three, five

The special members are: destructor, copy constructor, copy assignment, move constructor, move assignment.

- **Rule of zero**: if your members already manage themselves (`std::string`, `std::vector`,
  `std::unique_ptr`), declare **none** of the five. This is the default you should aim for.
- **Rule of three** (C++98): if you need a custom destructor, you almost certainly need custom copy
  operations too, because the default member-wise copy would copy the raw handle and release it twice.
- **Rule of five** (C++11): if you declare any of them, think about all five, because declaring a
  destructor or a copy operation **suppresses the implicit move operations**.

That last point is a favourite trick question: a class with a user-declared destructor and no move
operations is still "movable" in the sense that `std::move(x)` compiles, but it silently **copies**.

```cpp run
#include <iostream>
#include <string>
#include <utility>

struct Loud {
    std::string s = "payload";
    Loud() = default;
    Loud(const Loud& o) : s(o.s) { std::cout << "copy\n"; }
    Loud(Loud&& o) noexcept : s(std::move(o.s)) { std::cout << "move\n"; }
};

struct WithDtor {          // a destructor "for logging" suppresses the implicit move constructor
    Loud member;
    ~WithDtor() {}
};

struct RuleOfZero {        // declares nothing: gets all five implicitly
    Loud member;
};

int main() {
    WithDtor a;
    WithDtor b = std::move(a);      // falls back to the implicit COPY constructor
    RuleOfZero c;
    RuleOfZero d = std::move(c);    // implicit move constructor moves the member
}
```

```output
copy
move
```

## Copy versus move, precisely

A **copy** leaves the source unchanged. A **move** may steal the source's resources and leaves it in a
**valid but unspecified** state: you may destroy it or assign to it, and calling functions without
preconditions (`size()`, `clear()`) is fine, but don't rely on its value.

`std::move` moves nothing. It is a cast to an rvalue reference (`static_cast<T&&>(x)`) that makes
overload resolution pick the `T&&` overload. If there is no such overload, or the object is `const`
(`const T&&` binds to `const T&`), you get a copy.

## Value categories

Every expression has a type and a **value category**:

| Category | What it is | Examples |
| --- | --- | --- |
| **lvalue** | has identity, can't be moved from implicitly | a variable name `x`, `*p`, `a[i]`, a function returning `T&` |
| **prvalue** | a pure value, no identity yet | `42`, `x + 1`, `T{}`, a function returning `T` |
| **xvalue** | has identity, but is expiring | `std::move(x)`, a function returning `T&&` |

`glvalue` = lvalue or xvalue; `rvalue` = prvalue or xvalue. Rvalue references bind to rvalues. The
surprise: **a named rvalue reference is an lvalue**. Inside `void f(std::string&& s)`, the expression `s`
is an lvalue, so passing it on needs `std::move(s)` again.

`decltype` exposes the category: `decltype((x))` is `T&` for an lvalue, `T&&` for an xvalue and `T` for a
prvalue.

## Copy elision

Since C++17, initializing an object from a **prvalue** of the same type constructs it directly in place:
`T t = T(args)` and `return T(args);` involve **no** copy or move at all, and the type doesn't even need a
copy or move constructor. Returning a **named** local (`T t; ...; return t;`) is NRVO: allowed but not
guaranteed, and when it doesn't happen, the return is treated as a move. Hence the interview rule:
**never write `return std::move(local);`**, which disables NRVO and forces a move.

## Perfect forwarding

A `T&&` where `T` is a **deduced template parameter** is a *forwarding reference*, not an rvalue
reference. Passed an lvalue of type `X`, `T` deduces to `X&`, and **reference collapsing** (`& &&` becomes
`&`) makes the parameter `X&`; passed an rvalue, `T` is `X` and the parameter `X&&`. `std::forward<T>(arg)`
then casts back to the original category:

```cpp run
#include <iostream>
#include <string>
#include <utility>

void sink(const std::string&) { std::cout << "lvalue overload\n"; }
void sink(std::string&&) { std::cout << "rvalue overload\n"; }

template <class T>
void relay(T&& arg) {
    sink(arg);                      // always the lvalue overload: arg has a name
    sink(std::forward<T>(arg));     // preserves what the caller passed
}

int main() {
    std::string s = "x";
    relay(s);
    relay(std::string("tmp"));
}
```

```output
lvalue overload
lvalue overload
lvalue overload
rvalue overload
```

`emplace_back`, `std::make_unique` and `std::make_shared` all use exactly this pattern with a pack:
`template <class... Args> void emplace(Args&&... args) { new (p) T(std::forward<Args>(args)...); }`.

## Why vector cares about noexcept

When `std::vector` grows, it must move or copy the elements into the new buffer, and it promises the
**strong exception guarantee** for `push_back`: if anything throws, the vector is unchanged. If it moved
some elements and then a move threw, the originals would already be gutted and it could not roll back. So
it uses `std::move_if_noexcept`: **move if the move constructor is `noexcept` (or the type is not
copyable), otherwise copy**.

```cpp run
#include <iostream>
#include <vector>

template <bool NoExcept>
struct Elem {
    static inline int copies = 0, moves = 0;
    Elem() = default;
    Elem(const Elem&) { ++copies; }
    Elem(Elem&&) noexcept(NoExcept) { ++moves; }
};

template <bool NoExcept>
void grow(const char* label) {
    std::vector<Elem<NoExcept>> v;
    for (int i = 0; i < 5; ++i) v.emplace_back();          // capacities 1, 2, 4, 8 with libstdc++/libc++
    std::cout << label << ": copies " << Elem<NoExcept>::copies << ", moves " << Elem<NoExcept>::moves << '\n';
}

int main() {
    grow<true>("noexcept move");
    grow<false>("throwing move");
}
```

```output
noexcept move: copies 0, moves 7
throwing move: copies 7, moves 0
```

Seven relocations (1 + 2 + 4 when growing from capacity 1, 2 and 4), all moves in the first case and all
copies in the second. For a vector of strings or vectors, forgetting `noexcept` on your move constructor
turns every reallocation into a deep copy. Defaulted moves (`= default`) are `noexcept` automatically when
all members' moves are.

:::quiz
What does this print?

```cpp
struct S {
    S() = default;
    S(const S&) { std::cout << "C"; }
    S(S&&) noexcept { std::cout << "M"; }
};
S make() { return S{}; }
const S c;
S a = make();
S b = std::move(c);
```

- [ ] `MM`
- [x] `C`
- [ ] `MC`
- [ ] `CC`

`make()` returns a prvalue, so `a` is constructed in place: nothing printed (guaranteed elision).
`std::move(c)` is a `const S&&`, which can't bind to `S&&`, so the copy constructor runs.
:::

:::quiz
In `template <class T> void f(T&& x)`, you call `int i = 0; f(i);`. What are `T` and the type of `x`?

- [ ] `T = int`, `x` is `int&&`
- [x] `T = int&`, `x` is `int&`
- [ ] `T = int&&`, `x` is `int&&`
- [ ] It does not compile: an lvalue can't bind to `T&&`

With a forwarding reference, an lvalue argument deduces `T` as `int&`, and `int& &&` collapses to `int&`.
:::

:::quiz
A class has a user-declared destructor and nothing else. Which statement is true?

- [ ] It has no copy constructor
- [ ] `std::move` on it doesn't compile
- [x] Moving from it actually copies
- [ ] It has an implicit move constructor that is not `noexcept`

A user-declared destructor suppresses the implicit move operations (the copy ones are still generated,
deprecated). An rvalue then binds to the copy constructor's `const T&`.
:::

:::exercise Perfect-forwarding emplace {easy}
`Pool::emplace` constructs an `Item` inside the pool's vector from whatever it is given. The starter
takes its arguments **by value**, which costs an extra copy or move for every call. Rewrite it with
forwarding references and `std::forward` so each call does the minimum: an lvalue `Item` is copied once,
an rvalue `Item` is moved once, and an `int` constructs the `Item` in place with no copy or move.

**Input:** commands `copy`, `move`, `temp` or `make N`.

**Output:** after each command, the running totals `copies C, moves M`.

```cpp starter
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Item {
    static inline int copies = 0, moves = 0;
    int value = 0;
    explicit Item(int v) : value(v) {}
    Item(const Item& o) : value(o.value) { ++copies; }
    Item(Item&& o) noexcept : value(o.value) { ++moves; }
};

struct Pool {
    std::vector<Item> items;
    Pool() { items.reserve(1000); }      // no reallocation in this exercise
    template <class... Args>
    void emplace(Args... args) {         // by value: an extra copy or move per call
        items.emplace_back(args...);
    }
};

int main() {
    Pool pool;
    std::string cmd;
    while (std::cin >> cmd) {
        Item named(1);
        if (cmd == "copy") pool.emplace(named);
        else if (cmd == "move") pool.emplace(std::move(named));
        else if (cmd == "temp") pool.emplace(Item(2));
        else if (cmd == "make") { int n; std::cin >> n; pool.emplace(n); }
        std::cout << "copies " << Item::copies << ", moves " << Item::moves << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Item {
    static inline int copies = 0, moves = 0;
    int value = 0;
    explicit Item(int v) : value(v) {}
    Item(const Item& o) : value(o.value) { ++copies; }
    Item(Item&& o) noexcept : value(o.value) { ++moves; }
};

struct Pool {
    std::vector<Item> items;
    Pool() { items.reserve(1000); }
    template <class... Args>
    void emplace(Args&&... args) {
        items.emplace_back(std::forward<Args>(args)...);
    }
};

int main() {
    Pool pool;
    std::string cmd;
    while (std::cin >> cmd) {
        Item named(1);
        if (cmd == "copy") pool.emplace(named);
        else if (cmd == "move") pool.emplace(std::move(named));
        else if (cmd == "temp") pool.emplace(Item(2));
        else if (cmd == "make") { int n; std::cin >> n; pool.emplace(n); }
        std::cout << "copies " << Item::copies << ", moves " << Item::moves << '\n';
    }
}
```

```hint
`template <class... Args> void emplace(Args&&... args)` takes every argument by forwarding reference;
`std::forward<Args>(args)...` passes each on with its original value category.
```

```hint
A temporary `Item(2)` passed to a forwarding reference is an rvalue: it is moved once into the vector.
(It can't be elided all the way into the vector because it was materialized to bind to the reference.)
```

```checks
must std::forward :: Forward the arguments with std::forward.
must Args\s*&&\s*\.\.\. :: Take the arguments as forwarding references (Args&&...).
```

```stdin
copy
move
temp
make 5
```

```expected
copies 1, moves 0
copies 1, moves 1
copies 1, moves 2
copies 1, moves 2
```

```stdin
make 1
make 2
copy
copy
```

```expected hidden
copies 0, moves 0
copies 0, moves 0
copies 1, moves 0
copies 2, moves 0
```
:::

:::exercise A buffer with the rule of five {medium}
`IntBuffer` owns a heap array of `int`s. The starter has only a constructor and a destructor, so copying a
buffer double-frees. Implement all five special members:

- copy constructor and copy assignment: **deep copy**; self-assignment must work
- move constructor and move assignment: steal the array, leave the source **empty** (size 0, null pointer),
  `noexcept`, and **never allocate**
- destructor: free the array

Every allocation and deallocation must go through `allocate` / `release` (they keep the counters the test
prints).

**Input:** up to 10 buffer slots `0..9`, all initially empty. Commands:

- `new I N V`: `b[I] = IntBuffer(N, V)` (a buffer of `N` copies of `V`)
- `copy I J`: `b[I] = b[J]`
- `move I J`: `b[I] = std::move(b[J])`
- `dup I J`: `IntBuffer t(b[J]); b[I] = std::move(t);`
- `set I K V`: `b[I][K] = V`
- `print I`: `bI: [v0 v1 ...]` or `bI: empty`

**Output:** the `print` lines, then, after all buffers are destroyed, `allocations A, live L`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>
#include <utility>

static int allocations = 0, live = 0;
int* allocate(std::size_t n) { ++allocations; ++live; return new int[n]; }
void release(int* p) { if (p) { --live; delete[] p; } }

class IntBuffer {
public:
    IntBuffer() = default;
    IntBuffer(std::size_t n, int v) : size_(n), data_(n ? allocate(n) : nullptr) {
        for (std::size_t i = 0; i < n; ++i) data_[i] = v;
    }
    ~IntBuffer() { release(data_); }
    // TODO: the other four special members

    std::size_t size() const { return size_; }
    int& operator[](std::size_t i) { return data_[i]; }
    const int& operator[](std::size_t i) const { return data_[i]; }

private:
    std::size_t size_ = 0;
    int* data_ = nullptr;
};

int main() {
    {
        IntBuffer b[10];
        std::string cmd;
        while (std::cin >> cmd) {
            int i, j;
            std::cin >> i;
            if (cmd == "new") { std::size_t n; int v; std::cin >> n >> v; b[i] = IntBuffer(n, v); }
            else if (cmd == "copy") { std::cin >> j; b[i] = b[j]; }
            else if (cmd == "move") { std::cin >> j; b[i] = std::move(b[j]); }
            else if (cmd == "dup") { std::cin >> j; IntBuffer t(b[j]); b[i] = std::move(t); }
            else if (cmd == "set") { std::size_t k; int v; std::cin >> k >> v; b[i][k] = v; }
            else if (cmd == "print") {
                std::cout << 'b' << i << ": ";
                if (b[i].size() == 0) std::cout << "empty\n";
                else {
                    std::cout << '[';
                    for (std::size_t k = 0; k < b[i].size(); ++k) std::cout << (k ? " " : "") << b[i][k];
                    std::cout << "]\n";
                }
            }
        }
    }
    std::cout << "allocations " << allocations << ", live " << live << '\n';
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>
#include <utility>

static int allocations = 0, live = 0;
int* allocate(std::size_t n) { ++allocations; ++live; return new int[n]; }
void release(int* p) { if (p) { --live; delete[] p; } }

class IntBuffer {
public:
    IntBuffer() = default;
    IntBuffer(std::size_t n, int v) : size_(n), data_(n ? allocate(n) : nullptr) {
        for (std::size_t i = 0; i < n; ++i) data_[i] = v;
    }
    IntBuffer(const IntBuffer& o) : size_(o.size_), data_(o.size_ ? allocate(o.size_) : nullptr) {
        for (std::size_t i = 0; i < size_; ++i) data_[i] = o.data_[i];
    }
    IntBuffer(IntBuffer&& o) noexcept
        : size_(std::exchange(o.size_, 0)), data_(std::exchange(o.data_, nullptr)) {}
    IntBuffer& operator=(const IntBuffer& o) {
        if (this != &o) {
            IntBuffer tmp(o);          // allocate first: if it throws, *this is untouched
            swap(tmp);
        }
        return *this;
    }
    IntBuffer& operator=(IntBuffer&& o) noexcept {
        if (this != &o) {
            release(data_);
            size_ = std::exchange(o.size_, 0);
            data_ = std::exchange(o.data_, nullptr);
        }
        return *this;
    }
    ~IntBuffer() { release(data_); }

    void swap(IntBuffer& o) noexcept {
        std::swap(size_, o.size_);
        std::swap(data_, o.data_);
    }
    std::size_t size() const { return size_; }
    int& operator[](std::size_t i) { return data_[i]; }
    const int& operator[](std::size_t i) const { return data_[i]; }

private:
    std::size_t size_ = 0;
    int* data_ = nullptr;
};

int main() {
    {
        IntBuffer b[10];
        std::string cmd;
        while (std::cin >> cmd) {
            int i, j;
            std::cin >> i;
            if (cmd == "new") { std::size_t n; int v; std::cin >> n >> v; b[i] = IntBuffer(n, v); }
            else if (cmd == "copy") { std::cin >> j; b[i] = b[j]; }
            else if (cmd == "move") { std::cin >> j; b[i] = std::move(b[j]); }
            else if (cmd == "dup") { std::cin >> j; IntBuffer t(b[j]); b[i] = std::move(t); }
            else if (cmd == "set") { std::size_t k; int v; std::cin >> k >> v; b[i][k] = v; }
            else if (cmd == "print") {
                std::cout << 'b' << i << ": ";
                if (b[i].size() == 0) std::cout << "empty\n";
                else {
                    std::cout << '[';
                    for (std::size_t k = 0; k < b[i].size(); ++k) std::cout << (k ? " " : "") << b[i][k];
                    std::cout << "]\n";
                }
            }
        }
    }
    std::cout << "allocations " << allocations << ", live " << live << '\n';
}
```

```hint
Copy constructor: allocate a new array of the same size and copy the elements. Copy assignment:
copy-and-swap (`IntBuffer tmp(o); swap(tmp);`) handles self-assignment and gives the strong guarantee.
```

```hint
Moves: `std::exchange(o.data_, nullptr)` takes the pointer and empties the source in one expression. In
move assignment, release your **own** array first, and guard `this != &o` (or `b[i] = std::move(b[i])`
would free the array it is about to keep).
```

```checks
must noexcept :: Mark the move operations noexcept.
mustnot std::vector :: Manage the array yourself.
```

```stdin
new 0 3 7
copy 1 0
set 1 0 9
print 0
print 1
move 2 1
print 1
print 2
```

```expected
b0: [7 7 7]
b1: [9 7 7]
b1: empty
b2: [9 7 7]
allocations 2, live 0
```

```stdin
new 0 2 1
copy 0 0
move 0 0
print 0
dup 3 0
set 3 1 5
print 0
print 3
new 3 0 4
print 3
copy 4 3
print 4
```

```expected hidden
b0: [1 1]
b0: [1 1]
b3: [1 5]
b3: empty
b4: empty
allocations 2, live 0
```
:::
