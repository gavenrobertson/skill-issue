---
title: Smart Pointers From Scratch
summary: What unique_ptr, shared_ptr and weak_ptr cost and guarantee - sizes, the control block, atomic reference counts, make_shared's single allocation, cycles, thread safety - and writing unique_ptr and shared_ptr with weak_ptr from memory, the way interviewers ask for them.
---

"Implement `unique_ptr`" and "implement `shared_ptr`" are the two most common C++ coding questions after
"implement a vector". They are short, they touch every topic of the previous lesson (move-only types,
rule of five, `noexcept`), and the follow-up questions about costs reveal whether you have used them in
anger.

## unique_ptr: zero-cost sole ownership

`std::unique_ptr<T, D>` holds a pointer and a deleter. It is **move-only**: the copy operations are
deleted, the move operations transfer the pointer and null the source. With the default deleter (an empty
class, stored with `[[no_unique_address]]` or the empty-base optimization), it is exactly the size of a
raw pointer and every operation compiles to the same code as a raw pointer.

The members you must be able to write:

| Member | Does |
| --- | --- |
| `get()` | returns the pointer, keeps ownership |
| `release()` | returns the pointer and **gives up** ownership (no delete) |
| `reset(p = nullptr)` | takes ownership of `p` and deletes the old pointer; the standard stores `p` **before** deleting the old one, so a destructor that reaches back into the owner sees a consistent state |
| `operator*`, `operator->`, `explicit operator bool` | the pointer-like interface |
| destructor | `if (p) deleter(p)` |

```cpp run
#include <cstdio>
#include <iostream>
#include <memory>

int main() {
    // Sizes assume x86-64 Linux (LP64).
    auto lambdaDeleter = [](int* p) { delete p; };
    std::cout << "unique_ptr<int>:                " << sizeof(std::unique_ptr<int>) << '\n';
    std::cout << "unique_ptr<int, lambda>:        " << sizeof(std::unique_ptr<int, decltype(lambdaDeleter)>) << '\n';
    std::cout << "unique_ptr<FILE, int(*)(FILE*)>: " << sizeof(std::unique_ptr<std::FILE, int (*)(std::FILE*)>) << '\n';
    std::cout << "shared_ptr<int>:                " << sizeof(std::shared_ptr<int>) << '\n';
    std::cout << "weak_ptr<int>:                  " << sizeof(std::weak_ptr<int>) << '\n';
}
```

```output
unique_ptr<int>:                8
unique_ptr<int, lambda>:        8
unique_ptr<FILE, int(*)(FILE*)>: 16
shared_ptr<int>:                16
weak_ptr<int>:                  16
```

A captureless lambda is an empty class, so it costs nothing; a function-pointer deleter must be stored.
That is the answer to "why prefer a lambda or a functor type as a custom deleter?"

## shared_ptr: what is in the control block

A `shared_ptr<T>` is two pointers: the **object** pointer (what `get()` returns) and a pointer to a
heap-allocated **control block** holding:

- the **strong count** (number of `shared_ptr`s): when it hits 0, the **object** is destroyed;
- the **weak count** (number of `weak_ptr`s, plus one while the strong count is non-zero): when it hits 0,
  the **control block** is freed;
- the deleter and allocator, type-erased, so `shared_ptr<Base>` created from a `Derived*` deletes a
  `Derived` correctly.

The costs interviewers expect you to list:

1. **Two allocations** with `shared_ptr<T>(new T)`: the object and the control block. `make_shared`
   does **one**, placing the object inside the control block (better locality, less overhead). The
   trade-off: with `make_shared`, the object's **memory** can't be freed until the last `weak_ptr` is gone,
   even though its destructor already ran.
2. **Atomic** reference count updates on every copy and destruction (a locked instruction, and cache-line
   ping-pong when threads share the pointer). Pass `shared_ptr` by `const&` or move it when you don't need
   a new owner.
3. 16 bytes per pointer instead of 8.

Thread safety, precisely: the **control block** is thread-safe (different threads may copy and destroy
different `shared_ptr`s to the same object). A single `shared_ptr` **object** being written by one thread
while another reads it is a data race (that is what `std::atomic<std::shared_ptr<T>>` in C++20 is for). And
the pointed-to object gets no protection at all.

## weak_ptr and cycles

Two objects holding `shared_ptr`s to each other never reach count 0: a leak. Break cycles by making the
back edge (child to parent, observer to subject, cache entry to owner) a `weak_ptr`. `weak_ptr::lock()`
atomically returns a `shared_ptr` that is either valid or empty; never use `expired()` followed by a
separate access, because the object can die in between.

```cpp run
#include <iostream>
#include <memory>

struct Node {
    int id;
    std::shared_ptr<Node> next;     // owning edge
    std::weak_ptr<Node> prev;       // back edge: must not own
    explicit Node(int i) : id(i) {}
    ~Node() { std::cout << "~Node " << id << '\n'; }
};

int main() {
    auto a = std::make_shared<Node>(1);
    auto b = std::make_shared<Node>(2);
    a->next = b;
    b->prev = a;
    std::cout << "a.use_count " << a.use_count() << ", b.use_count " << b.use_count() << '\n';
    if (auto p = b->prev.lock()) std::cout << "b's prev is " << p->id << '\n';
    a.reset();                      // node 1 dies, releasing node 2's extra owner
    std::cout << "prev expired: " << std::boolalpha << b->prev.expired() << '\n';
}
```

```output
a.use_count 1, b.use_count 2
b's prev is 1
~Node 1
prev expired: true
~Node 2
```

Two more answers worth having ready: `enable_shared_from_this` exists because `shared_ptr<T>(this)`
inside a member function would create a **second** control block and a double delete; and the **aliasing
constructor** `shared_ptr<U>(owner, ptr)` shares `owner`'s control block while pointing at something else
(typically a member), so the member keeps its parent alive.

:::quiz
`auto p = std::make_shared<Big>(); std::weak_ptr<Big> w = p; p.reset();` What is true right after the
`reset`?

- [ ] `Big`'s destructor has not run, because `w` still refers to it
- [x] `Big`'s destructor has run, but its memory is not freed until `w` is destroyed
- [ ] Both the object and the control block have been freed
- [ ] `w.lock()` returns a valid pointer

The strong count hit 0, so the object is destroyed. With `make_shared` the object lives inside the control
block, which stays allocated while the weak count is non-zero.
:::

:::quiz
Which of these is a data race?

- [ ] Two threads each copy their **own** `shared_ptr` that points to the same object
- [ ] Two threads each destroy their own copy at the same time
- [x] One thread assigns to a `shared_ptr` variable while another thread copies **that same variable**
- [ ] One thread calls `use_count()` on its own copy while another destroys a different copy

The reference counts are atomic, but the `shared_ptr` object itself (its two pointers) is not; concurrent
write and read of one instance is a race. Use `std::atomic<std::shared_ptr<T>>` or a mutex.
:::

:::exercise Write unique_ptr {medium}
Implement `UniquePtr<T>`: sole ownership of a heap object, deleted with `delete`. It must be move-only
(copy operations **deleted**), and support `get`, `release`, `reset(T* = nullptr)`, `swap`, `operator*`,
`operator->`, `explicit operator bool`, and a destructor. `reset` must store the new pointer before
deleting the old one.

The harness keeps 5 slots and logs every `Tracked` object: `+ID` when created, `-ID` when destroyed.

**Input commands:**

- `make I ID`: `p[I] = UniquePtr<Tracked>(new Tracked(ID))`
- `move I J`: `p[I] = std::move(p[J])`
- `reset I`: `p[I].reset()`
- `release I`: take the raw pointer with `release()`, print `released ID`, then `delete` it
- `swap I J`: `p[I].swap(p[J])`
- `show I`: `pI -> ID` or `pI -> null`

At the end the harness prints `end`, and the slots are destroyed (in reverse order: 4 down to 0).

```cpp starter
#include <iostream>
#include <string>
#include <utility>

struct Tracked {
    int id;
    explicit Tracked(int i) : id(i) { std::cout << '+' << id << '\n'; }
    ~Tracked() { std::cout << '-' << id << '\n'; }
};

template <class T>
class UniquePtr {
public:
    UniquePtr() = default;
    explicit UniquePtr(T* p) : p_(p) {}
    // TODO: destructor, move operations, deleted copies
    T* get() const { return p_; }
    T* release() { return p_; }
    void reset(T* p = nullptr) { p_ = p; }
    void swap(UniquePtr& other) { (void)other; }
    T& operator*() const { return *p_; }
    T* operator->() const { return p_; }
    explicit operator bool() const { return p_ != nullptr; }

private:
    T* p_ = nullptr;
};

int main() {
    UniquePtr<Tracked> p[5];
    std::string cmd;
    while (std::cin >> cmd) {
        int i, j;
        std::cin >> i;
        if (cmd == "make") { std::cin >> j; p[i] = UniquePtr<Tracked>(new Tracked(j)); }
        else if (cmd == "move") { std::cin >> j; p[i] = std::move(p[j]); }
        else if (cmd == "reset") p[i].reset();
        else if (cmd == "release") {
            Tracked* raw = p[i].release();
            if (raw) { std::cout << "released " << raw->id << '\n'; delete raw; }
        }
        else if (cmd == "swap") { std::cin >> j; p[i].swap(p[j]); }
        else if (cmd == "show") {
            std::cout << 'p' << i << " -> ";
            if (p[i]) std::cout << p[i]->id << '\n'; else std::cout << "null\n";
        }
    }
    std::cout << "end\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>

struct Tracked {
    int id;
    explicit Tracked(int i) : id(i) { std::cout << '+' << id << '\n'; }
    ~Tracked() { std::cout << '-' << id << '\n'; }
};

template <class T>
class UniquePtr {
public:
    UniquePtr() = default;
    explicit UniquePtr(T* p) noexcept : p_(p) {}
    ~UniquePtr() { delete p_; }

    UniquePtr(const UniquePtr&) = delete;
    UniquePtr& operator=(const UniquePtr&) = delete;

    UniquePtr(UniquePtr&& o) noexcept : p_(std::exchange(o.p_, nullptr)) {}
    UniquePtr& operator=(UniquePtr&& o) noexcept {
        reset(o.release());           // self-move safe: release() nulls first, reset keeps the same pointer
        return *this;
    }

    T* get() const noexcept { return p_; }
    T* release() noexcept { return std::exchange(p_, nullptr); }
    void reset(T* p = nullptr) noexcept {
        T* old = std::exchange(p_, p);   // store the new pointer first, then delete the old one
        if (old != p) delete old;
    }
    void swap(UniquePtr& other) noexcept { std::swap(p_, other.p_); }
    T& operator*() const { return *p_; }
    T* operator->() const noexcept { return p_; }
    explicit operator bool() const noexcept { return p_ != nullptr; }

private:
    T* p_ = nullptr;
};

int main() {
    UniquePtr<Tracked> p[5];
    std::string cmd;
    while (std::cin >> cmd) {
        int i, j;
        std::cin >> i;
        if (cmd == "make") { std::cin >> j; p[i] = UniquePtr<Tracked>(new Tracked(j)); }
        else if (cmd == "move") { std::cin >> j; p[i] = std::move(p[j]); }
        else if (cmd == "reset") p[i].reset();
        else if (cmd == "release") {
            Tracked* raw = p[i].release();
            if (raw) { std::cout << "released " << raw->id << '\n'; delete raw; }
        }
        else if (cmd == "swap") { std::cin >> j; p[i].swap(p[j]); }
        else if (cmd == "show") {
            std::cout << 'p' << i << " -> ";
            if (p[i]) std::cout << p[i]->id << '\n'; else std::cout << "null\n";
        }
    }
    std::cout << "end\n";
}
```

```hint
The move constructor is `p_(std::exchange(o.p_, nullptr))`. Move assignment can be written as
`reset(o.release());`, which is automatically correct for self-move.
```

```hint
Delete the copy constructor and copy assignment with `= delete`. Without that, the compiler-generated
copies would copy the raw pointer and delete it twice.
```

```checks
mustnot std::unique_ptr :: Write the class yourself.
mustnot std::shared_ptr :: Write the class yourself.
must =\s*delete :: Delete the copy operations.
```

```stdin
make 0 1
make 1 2
move 0 1
show 0
show 1
release 0
make 2 3
swap 2 3
show 2
show 3
```

```expected
+1
+2
-1
p0 -> 2
p1 -> null
released 2
-2
+3
p2 -> null
p3 -> 3
end
-3
```

```stdin
make 0 7
move 0 0
show 0
reset 0
reset 0
make 4 8
make 3 9
```

```expected hidden
+7
p0 -> 7
-7
+8
+9
end
-8
-9
```
:::

:::exercise Write shared_ptr and weak_ptr {hard}
Implement `SharedPtr<T>` and `WeakPtr<T>` with a separately allocated control block holding a strong and
a weak count. Use the libstdc++ convention: the weak count is the number of `WeakPtr`s **plus one while
any `SharedPtr` exists**, so the block is freed exactly when it reaches zero. Destroy the object when the
strong count reaches 0. Your control block must derive from the provided `CountedBlock`, which counts live
blocks. (Single-threaded: plain integers are fine here; say in an interview that real ones are atomic.)

Required: `SharedPtr(T*)`, copy and move construction and assignment (self-assignment safe), `reset()`,
`get()`, `use_count()`, `operator->`, `explicit operator bool`; `WeakPtr` from a `SharedPtr`, copy and
move, `reset()`, `expired()`, `use_count()` and `lock()`.

**Input commands** (slots `s0..s9` and `w0..w9`):

- `make I ID`: `s[I] = SharedPtr<Tracked>(new Tracked(ID))` (prints `+ID`)
- `copy I J`: `s[I] = s[J]` / `move I J`: `s[I] = std::move(s[J])` / `reset I`: `s[I].reset()`
- `weak I J`: `w[I] = WeakPtr<Tracked>(s[J])` / `wcopy I J`: `w[I] = w[J]` / `wreset I`: `w[I].reset()`
- `lock I J`: `s[I] = w[J].lock()`
- `show I`: `sI: ID use_count N` or `sI: null`
- `wshow I`: `wI: alive use_count N` or `wI: expired`
- `stats`: `objects X, blocks Y` (live `Tracked` objects and live control blocks)

At the end the harness prints `end`, the slots are destroyed (the `w` array first, then the `s` array,
each from index 9 down to 0), and it prints the final `stats` line.

```cpp starter
#include <iostream>
#include <string>
#include <utility>

static int objectsLive = 0, blocksLive = 0;

struct Tracked {
    int id;
    explicit Tracked(int i) : id(i) { ++objectsLive; std::cout << '+' << id << '\n'; }
    ~Tracked() { --objectsLive; std::cout << '-' << id << '\n'; }
};

struct CountedBlock {   // derive your control block from this
    CountedBlock() { ++blocksLive; }
    ~CountedBlock() { --blocksLive; }
};

template <class T> class WeakPtr;

template <class T>
class SharedPtr {
public:
    SharedPtr() = default;
    explicit SharedPtr(T* p) : p_(p) {}
    T* get() const { return p_; }
    long use_count() const { return p_ ? 1 : 0; }
    T* operator->() const { return p_; }
    explicit operator bool() const { return p_ != nullptr; }
    void reset() { p_ = nullptr; }

private:
    T* p_ = nullptr;
    friend class WeakPtr<T>;
};

template <class T>
class WeakPtr {
public:
    WeakPtr() = default;
    explicit WeakPtr(const SharedPtr<T>&) {}
    void reset() {}
    bool expired() const { return true; }
    long use_count() const { return 0; }
    SharedPtr<T> lock() const { return {}; }
};

void stats() { std::cout << "objects " << objectsLive << ", blocks " << blocksLive << '\n'; }

int main() {
    {
        SharedPtr<Tracked> s[10];
        WeakPtr<Tracked> w[10];
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "stats") { stats(); continue; }
            int i, j;
            std::cin >> i;
            if (cmd == "make") { std::cin >> j; s[i] = SharedPtr<Tracked>(new Tracked(j)); }
            else if (cmd == "copy") { std::cin >> j; s[i] = s[j]; }
            else if (cmd == "move") { std::cin >> j; s[i] = std::move(s[j]); }
            else if (cmd == "reset") s[i].reset();
            else if (cmd == "weak") { std::cin >> j; w[i] = WeakPtr<Tracked>(s[j]); }
            else if (cmd == "wcopy") { std::cin >> j; w[i] = w[j]; }
            else if (cmd == "wreset") w[i].reset();
            else if (cmd == "lock") { std::cin >> j; s[i] = w[j].lock(); }
            else if (cmd == "show") {
                std::cout << 's' << i << ": ";
                if (s[i]) std::cout << s[i]->id << " use_count " << s[i].use_count() << '\n';
                else std::cout << "null\n";
            } else if (cmd == "wshow") {
                std::cout << 'w' << i << ": ";
                if (w[i].expired()) std::cout << "expired\n";
                else std::cout << "alive use_count " << w[i].use_count() << '\n';
            }
        }
        std::cout << "end\n";
    }
    stats();
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>

static int objectsLive = 0, blocksLive = 0;

struct Tracked {
    int id;
    explicit Tracked(int i) : id(i) { ++objectsLive; std::cout << '+' << id << '\n'; }
    ~Tracked() { --objectsLive; std::cout << '-' << id << '\n'; }
};

struct CountedBlock {
    CountedBlock() { ++blocksLive; }
    ~CountedBlock() { --blocksLive; }
};

template <class T>
struct ControlBlock : CountedBlock {
    T* object;
    long strong = 1;
    long weak = 1;      // +1 on behalf of all the strong owners together
    explicit ControlBlock(T* p) : object(p) {}
};

template <class T> class WeakPtr;

template <class T>
class SharedPtr {
public:
    SharedPtr() = default;
    explicit SharedPtr(T* p) : p_(p), cb_(p ? new ControlBlock<T>(p) : nullptr) {}
    SharedPtr(const SharedPtr& o) noexcept : p_(o.p_), cb_(o.cb_) {
        if (cb_) ++cb_->strong;
    }
    SharedPtr(SharedPtr&& o) noexcept : p_(std::exchange(o.p_, nullptr)), cb_(std::exchange(o.cb_, nullptr)) {}
    SharedPtr& operator=(SharedPtr o) noexcept {   // copy-and-swap: covers copy, move and self-assignment
        swap(o);
        return *this;
    }
    ~SharedPtr() { release(); }

    void swap(SharedPtr& o) noexcept {
        std::swap(p_, o.p_);
        std::swap(cb_, o.cb_);
    }
    void reset() noexcept { SharedPtr().swap(*this); }
    T* get() const noexcept { return p_; }
    long use_count() const noexcept { return cb_ ? cb_->strong : 0; }
    T* operator->() const noexcept { return p_; }
    explicit operator bool() const noexcept { return p_ != nullptr; }

private:
    friend class WeakPtr<T>;
    SharedPtr(T* p, ControlBlock<T>* cb) noexcept : p_(p), cb_(cb) {}   // adopts one strong count

    void release() noexcept {
        if (!cb_) return;
        if (--cb_->strong == 0) {
            delete cb_->object;          // last owner: destroy the object
            cb_->object = nullptr;
            if (--cb_->weak == 0) delete cb_;   // drop the owners' collective weak reference
        }
        p_ = nullptr;
        cb_ = nullptr;
    }

    T* p_ = nullptr;
    ControlBlock<T>* cb_ = nullptr;
};

template <class T>
class WeakPtr {
public:
    WeakPtr() = default;
    explicit WeakPtr(const SharedPtr<T>& s) noexcept : p_(s.p_), cb_(s.cb_) {
        if (cb_) ++cb_->weak;
    }
    WeakPtr(const WeakPtr& o) noexcept : p_(o.p_), cb_(o.cb_) {
        if (cb_) ++cb_->weak;
    }
    WeakPtr(WeakPtr&& o) noexcept : p_(std::exchange(o.p_, nullptr)), cb_(std::exchange(o.cb_, nullptr)) {}
    WeakPtr& operator=(WeakPtr o) noexcept {
        std::swap(p_, o.p_);
        std::swap(cb_, o.cb_);
        return *this;
    }
    ~WeakPtr() {
        if (cb_ && --cb_->weak == 0) delete cb_;
    }
    void reset() noexcept { WeakPtr tmp; std::swap(p_, tmp.p_); std::swap(cb_, tmp.cb_); }
    long use_count() const noexcept { return cb_ ? cb_->strong : 0; }
    bool expired() const noexcept { return use_count() == 0; }
    SharedPtr<T> lock() const noexcept {
        if (expired()) return SharedPtr<T>();
        ++cb_->strong;                   // in a real implementation: a CAS loop that refuses 0
        return SharedPtr<T>(p_, cb_);
    }

private:
    T* p_ = nullptr;
    ControlBlock<T>* cb_ = nullptr;
};

void stats() { std::cout << "objects " << objectsLive << ", blocks " << blocksLive << '\n'; }

int main() {
    {
        SharedPtr<Tracked> s[10];
        WeakPtr<Tracked> w[10];
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "stats") { stats(); continue; }
            int i, j;
            std::cin >> i;
            if (cmd == "make") { std::cin >> j; s[i] = SharedPtr<Tracked>(new Tracked(j)); }
            else if (cmd == "copy") { std::cin >> j; s[i] = s[j]; }
            else if (cmd == "move") { std::cin >> j; s[i] = std::move(s[j]); }
            else if (cmd == "reset") s[i].reset();
            else if (cmd == "weak") { std::cin >> j; w[i] = WeakPtr<Tracked>(s[j]); }
            else if (cmd == "wcopy") { std::cin >> j; w[i] = w[j]; }
            else if (cmd == "wreset") w[i].reset();
            else if (cmd == "lock") { std::cin >> j; s[i] = w[j].lock(); }
            else if (cmd == "show") {
                std::cout << 's' << i << ": ";
                if (s[i]) std::cout << s[i]->id << " use_count " << s[i].use_count() << '\n';
                else std::cout << "null\n";
            } else if (cmd == "wshow") {
                std::cout << 'w' << i << ": ";
                if (w[i].expired()) std::cout << "expired\n";
                else std::cout << "alive use_count " << w[i].use_count() << '\n';
            }
        }
        std::cout << "end\n";
    }
    stats();
}
```

```hint
Control block: `{T* object; long strong = 1; long weak = 1;}`. Releasing a strong reference: if the strong
count drops to 0, delete the object, then decrement the weak count (the owners' shared "+1") and free the
block if that reaches 0. Releasing a weak reference: decrement the weak count and free the block at 0.
```

```hint
Taking the assignment parameter **by value** and swapping (`operator=(SharedPtr o)`) gives you copy
assignment, move assignment and self-assignment safety in one function: the old contents are released when
`o` is destroyed.
```

```hint
`lock()` returns an empty pointer if the strong count is 0; otherwise it increments the strong count and
builds a `SharedPtr` that adopts that count (a private constructor, reachable because `WeakPtr` is a
friend).
```

```checks
mustnot std::shared_ptr :: Write the classes yourself.
mustnot std::weak_ptr :: Write the classes yourself.
must CountedBlock :: Derive the control block from CountedBlock.
```

```stdin
make 0 1
copy 1 0
show 0
weak 0 0
wshow 0
reset 0
show 1
stats
reset 1
wshow 0
stats
lock 2 0
show 2
wreset 0
stats
```

```expected
+1
s0: 1 use_count 2
w0: alive use_count 2
s1: 1 use_count 1
objects 1, blocks 1
-1
w0: expired
objects 0, blocks 1
s2: null
objects 0, blocks 0
end
objects 0, blocks 0
```

```stdin
make 0 5
copy 0 0
move 0 0
show 0
weak 1 0
lock 3 1
show 3
make 0 6
show 3
move 4 3
show 3
show 4
wcopy 2 1
stats
```

```expected
+5
s0: 5 use_count 1
s3: 5 use_count 2
+6
s3: 5 use_count 1
s3: null
s4: 5 use_count 1
objects 2, blocks 2
end
-5
-6
objects 0, blocks 0
```

```stdin
make 0 1
make 1 2
weak 0 0
weak 1 1
wcopy 2 0
copy 5 1
reset 0
wshow 2
stats
lock 6 1
wshow 1
make 1 3
wshow 1
stats
```

```expected hidden
+1
+2
-1
w2: expired
objects 1, blocks 2
w1: alive use_count 3
+3
w1: alive use_count 2
objects 2, blocks 3
end
-2
-3
objects 0, blocks 0
```
:::
