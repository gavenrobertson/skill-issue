---
title: Placement New, Object Lifetime and Small Buffers
summary: Separating allocation from construction. Placement new and explicit destructor calls, std::construct_at and destroy_at, aligned raw storage, std::launder, the uninitialized memory algorithms and exception safety, and how small-buffer optimization in std::string and std::function works, by building your own.
---

## Allocation is not construction

`new Widget(args)` does two things that systems code often needs to do separately:

1. **allocate** raw memory: `void* p = ::operator new(sizeof(Widget));`
2. **construct** an object in it: run the constructor at address `p`.

And `delete w` reverses both: run the destructor, then `::operator delete(p)`. `std::vector` is the classic
reason to split them: `reserve(100)` allocates room for 100 elements but constructs none; `push_back` constructs
one element in already-allocated memory; `pop_back` destroys one without freeing anything.

## Placement new and explicit destruction

**Placement new** constructs an object at an address you provide, without allocating. You end its lifetime by
calling the destructor explicitly:

```cpp run
#include <iostream>
#include <memory>
#include <new>
#include <string>

struct Tracer {
    std::string name;
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << "construct " << name << '\n'; }
    ~Tracer() { std::cout << "destroy " << name << '\n'; }
};

int main() {
    alignas(Tracer) std::byte storage[sizeof(Tracer)];     // raw, correctly aligned storage

    Tracer* t = new (storage) Tracer("first");             // placement new: construct in storage
    std::cout << "using " << t->name << '\n';
    t->~Tracer();                                          // explicit destructor call: lifetime ends

    Tracer* u = std::construct_at(reinterpret_cast<Tracer*>(storage), "second");   // C++20 spelling
    std::destroy_at(u);                                    // same as u->~Tracer()

    void* raw = ::operator new(sizeof(Tracer));            // allocation only
    Tracer* h = new (raw) Tracer("heap");
    h->~Tracer();
    ::operator delete(raw);                                // deallocation only
}
```

```output
construct first
using first
destroy first
construct second
destroy second
construct heap
destroy heap
```

Rules of manual lifetime management, each one a source of undefined behavior when broken:

- The storage must be **big enough and aligned** for `T`: `alignas(T) std::byte buf[sizeof(T)]` (the old
  `std::aligned_storage` is deprecated in C++23).
- Every constructed object must be destroyed **exactly once**. Skipping the destructor leaks whatever the
  object owns (here, the strings' heap buffers, if they were long); calling it twice is UB.
- Don't use an object after its destructor ran, and don't destroy an object you didn't construct.
- Never `delete` a pointer from placement new: that would free memory that `new` never allocated.
- `std::construct_at` (C++20) is placement new as a function: it works in `constexpr` code and with
  templates. `std::destroy_at`, `std::destroy(first, last)` and `std::destroy_n` are the destructor side.

### `std::launder`

After you construct an object in storage, the pointer **returned by placement new** is the one that refers to
it. If you later produce a pointer from the storage address in some other way (for example
`reinterpret_cast<T*>(storage)` in another member function), the standard says that pointer doesn't
automatically refer to the new object. In some cases (if the type has `const` or reference members, or a new
object of a different type was created there) you must pass it through `std::launder` (from `<new>`):

```cpp
template <typename T>
class Slot {
    alignas(T) std::byte buf_[sizeof(T)];
public:
    template <typename... Args> T* emplace(Args&&... args) { return ::new (buf_) T(std::forward<Args>(args)...); }
    T& get() { return *std::launder(reinterpret_cast<T*>(buf_)); }   // "there really is a T here now"
};
```

Many containers keep the pointer returned by placement new instead, which sidesteps the question.

## Uninitialized memory algorithms and exception safety

Constructing many objects into raw memory has a catch: if the 4th constructor throws, the first 3 objects
exist and must be destroyed before the exception propagates. The `<memory>` algorithms do
exactly that:

| Algorithm | Constructs in raw memory by |
| --- | --- |
| `std::uninitialized_copy(first, last, dest)` | copy |
| `std::uninitialized_move(first, last, dest)` | move |
| `std::uninitialized_fill(first, last, value)` | copying `value` |
| `std::uninitialized_value_construct(first, last)` | `T()` |
| `std::uninitialized_default_construct(first, last)` | default initialization |

```cpp run
#include <iostream>
#include <memory>
#include <new>
#include <stdexcept>
#include <string>

struct Fragile {
    int id;
    explicit Fragile(int i) : id(i) {}
    Fragile(const Fragile& other) : id(other.id) {
        if (id == 3) throw std::runtime_error("copy of 3 failed");
        std::cout << "copied " << id << '\n';
    }
    ~Fragile() { std::cout << "destroyed " << id << '\n'; }
};

int main() {
    const Fragile source[] = {Fragile{1}, Fragile{2}, Fragile{3}, Fragile{4}};
    void* raw = ::operator new(sizeof source);
    auto* dest = static_cast<Fragile*>(raw);
    try {
        std::uninitialized_copy(std::begin(source), std::end(source), dest);
    } catch (const std::exception& e) {
        std::cout << "caught: " << e.what() << '\n';   // the copies of 1 and 2 were already destroyed
    }
    ::operator delete(raw);
    std::cout << "end of main\n";
}
```

```output
copied 1
copied 2
destroyed 1
destroyed 2
caught: copy of 3 failed
end of main
destroyed 4
destroyed 3
destroyed 2
destroyed 1
```

The copies of 1 and 2 are destroyed *before* the exception reaches the `catch`; the last four lines are the
`source` array going out of scope (in reverse order, as for every array).
Writing this by hand means a `try`/`catch` that destroys the objects constructed so far and rethrows. Every
container that manages raw storage needs it.

## Small-buffer optimization

Heap allocations are expensive, and most strings, function objects and vectors are small. **Small-buffer
optimization (SBO)** gives an object a little inline storage of its own: values that fit live there with no
allocation, larger ones go to the heap. The object becomes bigger, but most uses avoid `malloc` entirely.

- **`std::string`** (libstdc++): 32 bytes on x86-64: a pointer, a size, and a 16-byte union that holds either
  the capacity or up to **15 characters** plus the terminating `'\0'` ("SSO").
- **`std::function`** stores small callables (in libstdc++, up to 16 bytes and trivially copyable, like a lambda
  capturing a pointer or two) inside the object; bigger ones are heap-allocated.
- `std::any` does the same for small types; LLVM's `SmallVector<T, N>` and Boost's `small_vector` keep `N`
  elements inline.

You can watch it happen by counting calls to the global `operator new` (replacing it is allowed, and is how
allocation profilers work):

```cpp run
#include <cstdlib>
#include <functional>
#include <iostream>
#include <new>
#include <string>

static long allocations = 0;
void* operator new(std::size_t n) {
    ++allocations;
    if (void* p = std::malloc(n ? n : 1)) return p;
    throw std::bad_alloc();
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

template <typename F>
long count(F&& f) {
    long before = allocations;
    f();
    return allocations - before;
}

int main() {
    // on x86-64 Linux with libstdc++
    std::cout << "sizeof(std::string) = " << sizeof(std::string) << ", inline capacity "
              << std::string().capacity() << '\n';
    std::cout << "15-char string: " << count([] { std::string s(15, 'x'); }) << " allocation(s)\n";
    std::cout << "16-char string: " << count([] { std::string s(16, 'x'); }) << " allocation(s)\n";

    int a = 1, b = 2;
    std::cout << "function, 16-byte capture: "
              << count([&] { std::function<int()> f = [&a, &b] { return a + b; }; }) << " allocation(s)\n";
    std::cout << "function, 40-byte capture: "
              << count([] { long big[5] = {}; std::function<long()> f = [big] { return big[0]; }; }) << " allocation(s)\n";
}
```

```output
sizeof(std::string) = 32, inline capacity 15
15-char string: 0 allocation(s)
16-char string: 1 allocation(s)
function, 16-byte capture: 0 allocation(s)
function, 40-byte capture: 1 allocation(s)
```

### How an SBO container works

The pieces are everything from this lesson: inline raw storage, placement new, explicit destruction and a
careful move to the heap when the inline buffer overflows.

```cpp
template <typename T, std::size_t N>
class SmallVector {
    alignas(T) std::byte inline_[N * sizeof(T)];
    T* data_ = reinterpret_cast<T*>(inline_);     // points at inline_ or at heap memory
    std::size_t size_ = 0, capacity_ = N;

    bool on_heap() const { return data_ != reinterpret_cast<const T*>(inline_); }

    void grow() {
        std::size_t new_cap = capacity_ * 2;
        T* fresh = static_cast<T*>(::operator new(new_cap * sizeof(T), std::align_val_t{alignof(T)}));
        std::uninitialized_move(data_, data_ + size_, fresh);   // (real code must handle exceptions here)
        std::destroy(data_, data_ + size_);
        if (on_heap()) ::operator delete(data_, std::align_val_t{alignof(T)});
        data_ = fresh;
        capacity_ = new_cap;
    }
    ...
};
```

Two consequences to know as a user of SBO types:

- **Moving is no longer O(1) pointer-stealing** for small contents: moving a short `std::string` copies its
  characters, and moving an inline `SmallVector` moves each element.
- **Pointers and references into the inline buffer die with a move or a growth**, even in cases where they'd
  survive for `std::vector`, whose heap buffer is just handed over on move.

## Common mistakes

- **Storage without `alignas(T)`**, or `char buf[sizeof(T)]` placed after a `char` member: misaligned objects.
- **Forgetting the explicit destructor call** (leaks) or calling it twice (UB).
- **`delete` on a placement-new pointer.**
- **Hand-written loops that construct into raw memory** without cleaning up when a constructor throws.
- **Keeping pointers into an SBO object's inline storage** across a move.

:::quiz
`alignas(T) std::byte buf[sizeof(T)]; T* p = new (buf) T;` Which is the correct way to end `*p`'s life?

- [ ] `delete p;`
- [x] `p->~T();` (or `std::destroy_at(p);`)
- [ ] Nothing: the storage is on the stack, so it is cleaned up automatically
- [ ] `::operator delete(buf);`

Placement new didn't allocate, so nothing may be deallocated; only the destructor must run. The stack storage
itself goes away at scope exit, but that doesn't call `T`'s destructor.
:::

:::quiz
With libstdc++ on x86-64, how many heap allocations does `std::string s = "hello world";` (11 characters)
perform?

- [x] 0
- [ ] 1
- [ ] 2

Strings of up to 15 characters fit in libstdc++'s small-string buffer inside the 32-byte `std::string` object.
:::

:::exercise Construct in place {easy}
Manage one object's lifetime by hand in a raw storage slot.

The starter defines `Tracer` (it prints `construct NAME` and `destroy NAME`). Keep one slot:
`alignas(Tracer) std::byte slot[sizeof(Tracer)]` and a flag saying whether it currently holds an object.

**Input:** commands until the input ends:
- `make NAME`: if the slot holds an object, destroy it first; then construct `Tracer(NAME)` in the slot;
- `kill`: destroy the object, or print `slot empty`;
- `show`: print `slot: NAME` or `slot: empty`.

When the input ends, destroy the object if there is one, then print `done`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <string>

struct Tracer {
    std::string name;
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << "construct " << name << '\n'; }
    ~Tracer() { std::cout << "destroy " << name << '\n'; }
};

int main() {
    alignas(Tracer) std::byte slot[sizeof(Tracer)];
    bool alive = false;
    std::string cmd;
    while (std::cin >> cmd) {
    }
    std::cout << "done\n";
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <string>

struct Tracer {
    std::string name;
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << "construct " << name << '\n'; }
    ~Tracer() { std::cout << "destroy " << name << '\n'; }
};

int main() {
    alignas(Tracer) std::byte slot[sizeof(Tracer)];
    Tracer* object = nullptr;                 // non-null exactly while the slot holds an object
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "make") {
            std::string name;
            std::cin >> name;
            if (object) std::destroy_at(object);
            object = ::new (slot) Tracer(name);
        } else if (cmd == "kill") {
            if (!object) {
                std::cout << "slot empty\n";
                continue;
            }
            std::destroy_at(object);
            object = nullptr;
        } else if (cmd == "show") {
            std::cout << "slot: " << (object ? object->name : std::string("empty")) << '\n';
        }
    }
    if (object) std::destroy_at(object);
    std::cout << "done\n";
}
```

```hint
Keep the pointer returned by placement new (`::new (slot) Tracer(name)`); use `nullptr` to mean "empty".
```

```hint
`std::destroy_at(p)` (or `p->~Tracer()`) runs the destructor. Don't forget the object that is still alive at
the end.
```

```stdin
make alpha
show
make beta
kill
show
kill
```

```expected
construct alpha
slot: alpha
destroy alpha
construct beta
destroy beta
slot: empty
slot empty
done
```

```stdin
show
make x
make y
make z
```

```expected hidden
slot: empty
construct x
destroy x
construct y
destroy y
construct z
destroy z
done
```

```checks
must new\s*\(\s*slot|construct_at :: Construct with placement new (or std::construct_at) in the slot.
must destroy_at|~Tracer\s*\(\s*\) :: Destroy explicitly.
mustnot std::optional|std::unique_ptr|make_unique :: Manage the lifetime by hand.
```
:::

:::exercise StaticVector {medium}
Build `StaticVector<T, N>`: a vector with a fixed capacity `N` and **inline** storage (no heap), like
`boost::static_vector` or C++26's `std::inplace_vector`.

Requirements: storage is `alignas(T) std::byte buf[N * sizeof(T)]`; `emplace_back(args...)` constructs a new
element in place and returns `false` (constructing nothing) when full; `pop_back()` destroys the last element;
`clear()` destroys all elements **from last to first**; the destructor calls `clear()`; `size()` and
`operator[]` work as usual. The vector is not copyable.

**Input:** commands for a `StaticVector<Tracer, 3>` until the input ends: `push NAME`, `pop` (or prints
`empty`), `list` (prints `[a b c]`), `clear`. When the input ends, the vector is destroyed, then `done` is
printed.

```cpp starter
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <string>
#include <utility>

struct Tracer {
    std::string name;
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << "construct " << name << '\n'; }
    ~Tracer() { std::cout << "destroy " << name << '\n'; }
};

template <typename T, std::size_t N>
class StaticVector {
public:
    template <typename... Args>
    bool emplace_back(Args&&...) { return false; }
    void pop_back() {}
    void clear() {}
    std::size_t size() const { return 0; }
    T& operator[](std::size_t i) { return *reinterpret_cast<T*>(buf_ + i * sizeof(T)); }

private:
    alignas(T) std::byte buf_[N * sizeof(T)];
};

int main() {
    {
        StaticVector<Tracer, 3> v;
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "push") {
                std::string name;
                std::cin >> name;
                if (!v.emplace_back(name)) std::cout << "full\n";
            } else if (cmd == "pop") {
                if (v.size() == 0) std::cout << "empty\n";
                else v.pop_back();
            } else if (cmd == "list") {
                std::cout << '[';
                for (std::size_t i = 0; i < v.size(); ++i) std::cout << (i ? " " : "") << v[i].name;
                std::cout << "]\n";
            } else if (cmd == "clear") {
                v.clear();
            }
        }
    }
    std::cout << "done\n";
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <string>
#include <utility>

struct Tracer {
    std::string name;
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << "construct " << name << '\n'; }
    ~Tracer() { std::cout << "destroy " << name << '\n'; }
};

template <typename T, std::size_t N>
class StaticVector {
public:
    StaticVector() = default;
    StaticVector(const StaticVector&) = delete;
    StaticVector& operator=(const StaticVector&) = delete;
    ~StaticVector() { clear(); }

    template <typename... Args>
    bool emplace_back(Args&&... args) {
        if (size_ == N) return false;
        ::new (buf_ + size_ * sizeof(T)) T(std::forward<Args>(args)...);
        ++size_;                                  // only after the constructor succeeded
        return true;
    }
    void pop_back() {
        --size_;
        std::destroy_at(&(*this)[size_]);
    }
    void clear() {
        while (size_ > 0) pop_back();             // last to first
    }
    std::size_t size() const { return size_; }
    T& operator[](std::size_t i) { return *std::launder(reinterpret_cast<T*>(buf_ + i * sizeof(T))); }

private:
    alignas(T) std::byte buf_[N * sizeof(T)];
    std::size_t size_ = 0;
};

int main() {
    {
        StaticVector<Tracer, 3> v;
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "push") {
                std::string name;
                std::cin >> name;
                if (!v.emplace_back(name)) std::cout << "full\n";
            } else if (cmd == "pop") {
                if (v.size() == 0) std::cout << "empty\n";
                else v.pop_back();
            } else if (cmd == "list") {
                std::cout << '[';
                for (std::size_t i = 0; i < v.size(); ++i) std::cout << (i ? " " : "") << v[i].name;
                std::cout << "]\n";
            } else if (cmd == "clear") {
                v.clear();
            }
        }
    }
    std::cout << "done\n";
}
```

```hint
Element `i` lives at `buf_ + i * sizeof(T)`. Construct it with `::new (address) T(std::forward<Args>(args)...)`
and increment the size only after the constructor returned (if it throws, nothing was added).
```

```hint
Implement `clear()` as "pop until empty" so the order is automatically last to first, and call it from the
destructor.
```

```stdin
push a
push b
list
pop
push c
push d
push e
list
```

```expected
construct a
construct b
[a b]
destroy b
construct c
construct d
full
[a c d]
destroy d
destroy c
destroy a
done
```

```stdin
pop
list
push x
clear
clear
list
push y
```

```expected hidden
empty
[]
construct x
destroy x
[]
construct y
destroy y
done
```

```checks
must alignas :: Use aligned inline storage.
must ~StaticVector :: Destroy the remaining elements in the destructor.
mustnot std::vector|std::array|std::optional :: Manage the storage yourself.
```
:::

:::exercise SmallVector with inline storage {hard}
Build a `SmallVector<T, N>` with small-buffer optimization: up to `N` elements live inline; beyond that it moves
everything to the heap.

**Behavior** (on top of `StaticVector`'s rules):
- It starts with capacity `N`, using the inline buffer.
- `push NAME` when full: allocate heap storage for twice the current capacity (`::operator new`), print
  `grow to C`, **move-construct** every element into the new storage (first to last), then **destroy** the old
  elements (first to last), free the old storage if it was on the heap, and finally construct the new element.
- `shrink`: if the elements are on the heap and `size <= N`, print `back to inline`, move them into the inline
  buffer (first to last), destroy the heap ones (first to last), free the heap storage, capacity back to `N`.
  Otherwise print `shrink: nothing to do`.
- `pop` destroys the last element; `list` prints `[a b c] size S capacity C inline` (or `heap`).
- When the input ends, destroy the remaining elements **first to last** and free any heap storage, then print `done`.

`Tracer` (given) prints `construct`, `move` and `destroy` lines, so the tests see exactly which operations you
perform. Use `SmallVector<Tracer, 2>`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <string>
#include <utility>

struct Tracer {
    std::string name;
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << "construct " << name << '\n'; }
    Tracer(Tracer&& other) noexcept : name(std::move(other.name)) {
        std::cout << "move " << name << '\n';
        other.name = "(moved-from)";
    }
    Tracer(const Tracer&) = delete;
    ~Tracer() { std::cout << "destroy " << name << '\n'; }
};

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
    std::cout << "done\n";
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <string>
#include <utility>

struct Tracer {
    std::string name;
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << "construct " << name << '\n'; }
    Tracer(Tracer&& other) noexcept : name(std::move(other.name)) {
        std::cout << "move " << name << '\n';
        other.name = "(moved-from)";
    }
    Tracer(const Tracer&) = delete;
    ~Tracer() { std::cout << "destroy " << name << '\n'; }
};

template <typename T, std::size_t N>
class SmallVector {
public:
    SmallVector() = default;
    SmallVector(const SmallVector&) = delete;
    SmallVector& operator=(const SmallVector&) = delete;
    ~SmallVector() {
        std::destroy(data_, data_ + size_);           // first to last
        release_heap();
    }

    template <typename... Args>
    void emplace_back(Args&&... args) {
        if (size_ == capacity_) relocate(allocate(capacity_ * 2), capacity_ * 2, "grow to ");
        ::new (data_ + size_) T(std::forward<Args>(args)...);
        ++size_;
    }
    void pop_back() { std::destroy_at(data_ + --size_); }

    void shrink() {
        if (!on_heap() || size_ > N) {
            std::cout << "shrink: nothing to do\n";
            return;
        }
        relocate(inline_data(), N, nullptr);
    }

    std::size_t size() const { return size_; }
    std::size_t capacity() const { return capacity_; }
    bool on_heap() const { return data_ != inline_data(); }
    T& operator[](std::size_t i) { return data_[i]; }

private:
    T* inline_data() { return std::launder(reinterpret_cast<T*>(inline_)); }
    const T* inline_data() const { return std::launder(reinterpret_cast<const T*>(inline_)); }
    static T* allocate(std::size_t n) { return static_cast<T*>(::operator new(n * sizeof(T), std::align_val_t{alignof(T)})); }
    void release_heap() {
        if (on_heap()) ::operator delete(data_, std::align_val_t{alignof(T)});
    }

    // moves all elements into `fresh` (capacity `cap`), destroys the old ones, frees old heap storage
    void relocate(T* fresh, std::size_t cap, const char* message) {
        if (message) std::cout << message << cap << '\n';
        else std::cout << "back to inline\n";
        std::uninitialized_move(data_, data_ + size_, fresh);
        std::destroy(data_, data_ + size_);
        release_heap();
        data_ = fresh;
        capacity_ = cap;
    }

    alignas(T) std::byte inline_[N * sizeof(T)];
    T* data_ = inline_data();
    std::size_t size_ = 0;
    std::size_t capacity_ = N;
};

int main() {
    {
        SmallVector<Tracer, 2> v;
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "push") {
                std::string name;
                std::cin >> name;
                v.emplace_back(name);
            } else if (cmd == "pop") {
                if (v.size() == 0) std::cout << "empty\n";
                else v.pop_back();
            } else if (cmd == "shrink") {
                v.shrink();
            } else if (cmd == "list") {
                std::cout << '[';
                for (std::size_t i = 0; i < v.size(); ++i) std::cout << (i ? " " : "") << v[i].name;
                std::cout << "] size " << v.size() << " capacity " << v.capacity() << (v.on_heap() ? " heap" : " inline") << '\n';
            }
        }
    }
    std::cout << "done\n";
}
```

```hint
Represent the state with a `T* data_` that points either into the inline buffer or to heap memory, plus a size
and a capacity. "On the heap" is then simply `data_ != inline buffer`.
```

```hint
Growing and shrinking are the same operation with a different destination: move-construct into the new
storage, destroy the old elements, free the old storage if it was heap memory. Write it once.
```

```hint
`::operator new(bytes, std::align_val_t{alignof(T)})` allocates raw aligned memory; free it with the matching
`::operator delete(p, std::align_val_t{alignof(T)})`.
```

```stdin
push a
push b
list
push c
list
pop
pop
shrink
list
```

```expected
construct a
construct b
[a b] size 2 capacity 2 inline
grow to 4
move a
move b
destroy (moved-from)
destroy (moved-from)
construct c
[a b c] size 3 capacity 4 heap
destroy c
destroy b
back to inline
move a
destroy (moved-from)
[a] size 1 capacity 2 inline
destroy a
done
```

```stdin
shrink
pop
push x
push y
push z
push w
push v
list
shrink
```

```expected hidden
shrink: nothing to do
empty
construct x
construct y
grow to 4
move x
move y
destroy (moved-from)
destroy (moved-from)
construct z
construct w
grow to 8
move x
move y
move z
move w
destroy (moved-from)
destroy (moved-from)
destroy (moved-from)
destroy (moved-from)
construct v
[x y z w v] size 5 capacity 8 heap
shrink: nothing to do
destroy x
destroy y
destroy z
destroy w
destroy v
done
```

```stdin
push p
list
pop
list
push q
push r
push s
pop
shrink
push t
list
```

```expected hidden
construct p
[p] size 1 capacity 2 inline
destroy p
[] size 0 capacity 2 inline
construct q
construct r
grow to 4
move q
move r
destroy (moved-from)
destroy (moved-from)
construct s
destroy s
back to inline
move q
move r
destroy (moved-from)
destroy (moved-from)
grow to 4
move q
move r
destroy (moved-from)
destroy (moved-from)
construct t
[q r t] size 3 capacity 4 heap
destroy q
destroy r
destroy t
done
```

```checks
must alignas :: Keep an aligned inline buffer.
must operator\s+new :: Allocate heap storage with ::operator new.
mustnot std::vector|std::unique_ptr|std::deque :: Manage the storage yourself.
```
:::
