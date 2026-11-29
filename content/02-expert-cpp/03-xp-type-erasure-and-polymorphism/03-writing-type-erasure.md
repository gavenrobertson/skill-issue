---
title: Writing Your Own Type Erasure
summary: Build type-erased value types three ways - the concept/model pattern, a hand-made vtable of function pointers, and a small buffer optimization - and learn the design decisions behind each.
---

## The goal

We want a type `Drawable` that:

- can hold **any** type that can be drawn, with no common base class required (an `int`, a
  `std::string`, your `Circle`, a type from a third-party library);
- has **value semantics**: copying a `Drawable` copies the drawn object, and a
  `std::vector<Drawable>` is a regular, copyable container;
- dispatches `draw` at run time.

"Can be drawn" is expressed as a free function `draw(const T&, std::ostream&)`, found by
argument-dependent lookup. A free function is a better customization point than a member: you can add
one for types you don't own.

## Version 1: concept and model

The classic implementation (Sean Parent's "runtime polymorphism without inheritance") hides a small
class hierarchy **inside** the wrapper:

- `Concept` is an internal abstract base describing the erased operations;
- `Model<T>` is a class template deriving from `Concept`, holding a `T` and implementing each operation
  by calling the real function on it;
- the wrapper owns a `std::unique_ptr<Concept>`, and its templated constructor creates a `Model<T>`.

```cpp run
#include <iostream>
#include <memory>
#include <string>
#include <vector>

template <class T>
void draw(const T& x, std::ostream& os) { os << x; }   // default for streamable types

class Drawable {
    struct Concept {
        virtual ~Concept() = default;
        virtual void draw_(std::ostream& os) const = 0;
        virtual std::unique_ptr<Concept> clone() const = 0;
    };

    template <class T>
    struct Model final : Concept {
        T data;
        explicit Model(T x) : data(std::move(x)) {}
        void draw_(std::ostream& os) const override { draw(data, os); }   // ADL finds the right draw
        std::unique_ptr<Concept> clone() const override { return std::make_unique<Model>(*this); }
    };

    std::unique_ptr<Concept> self_;

public:
    template <class T>
    Drawable(T x) : self_(std::make_unique<Model<T>>(std::move(x))) {}

    Drawable(const Drawable& o) : self_(o.self_->clone()) {}
    Drawable& operator=(const Drawable& o) { return *this = Drawable(o); }   // copy, then move-assign
    Drawable(Drawable&&) noexcept = default;
    Drawable& operator=(Drawable&&) noexcept = default;

    friend void draw(const Drawable& d, std::ostream& os) { d.self_->draw_(os); }
};

// A user type that knows nothing about Drawable.
struct Circle { double r; };
void draw(const Circle& c, std::ostream& os) { os << "circle(" << c.r << ")"; }

using Document = std::vector<Drawable>;
void draw(const Document& doc, std::ostream& os) {   // a document is drawable too...
    os << "<doc";
    for (const auto& d : doc) { os << ' '; draw(d, os); }
    os << '>';
}

int main() {
    Document doc;
    doc.emplace_back(42);
    doc.emplace_back(std::string("text"));
    doc.emplace_back(Circle{2.5});
    doc.emplace_back(doc);            // ...so it can contain a copy of itself

    Document copy = doc;
    copy[0] = Circle{1};              // independent copies: doc is unchanged
    draw(doc, std::cout);
    std::cout << '\n';
    draw(copy, std::cout);
    std::cout << '\n';
}
```

```output
<doc 42 text circle(2.5) <doc 42 text circle(2.5)>>
<doc circle(1) text circle(2.5) <doc 42 text circle(2.5)>>
```

Notice what the user types *don't* do: `Circle` has no base class and no virtual functions, and a
`Document` (just a `std::vector`) became drawable by writing one free function. Polymorphism was added
from the outside. The `virtual` functions still exist, but they are an **implementation detail** of
`Drawable`, invisible to its users.

Three details matter:

- **Inside `Model::draw_`, the call `draw(data, os)` must find the user's `draw` by ADL**, so the generic
  `draw` template (the default for streamable types) has to be declared **before** `Drawable`. Otherwise
  a call for `int`, which has no associated namespace, would find nothing.
- **Copy assignment is "copy, then move"**: `*this = Drawable(o)` builds the copy first (which may throw)
  and then move-assigns (which can't), so a failed copy leaves `*this` unchanged. Module 4 calls this the
  strong exception guarantee.
- **A moved-from `Drawable` is empty** (its `unique_ptr` is null). Document that, or give the wrapper an
  explicit empty state.

## Version 2: a hand-made vtable

Version 1 pays for a heap allocation per object, and its vptr points to a vtable that the compiler builds
per `Model<T>`. You can build that table yourself: a struct of **function pointers**, one static instance
per stored type, plus a `void*` to the object. Captureless lambdas convert to function pointers, so the
table can be written right where it's needed:

```cpp
class Drawable {
    struct VTable {
        void (*draw)(const void* obj, std::ostream& os);
        void* (*clone)(const void* obj);
        void (*destroy)(void* obj) noexcept;
    };

    template <class T>
    static constexpr VTable vtable_for = {
        [](const void* p, std::ostream& os) { draw(*static_cast<const T*>(p), os); },
        [](const void* p) -> void* { return new T(*static_cast<const T*>(p)); },
        [](void* p) noexcept { delete static_cast<T*>(p); },
    };

    void* obj_;
    const VTable* vt_;

public:
    template <class T>
    Drawable(T x) : obj_(new T(std::move(x))), vt_(&vtable_for<T>) {}
    Drawable(const Drawable& o) : obj_(o.vt_->clone(o.obj_)), vt_(o.vt_) {}
    ~Drawable() { if (obj_) vt_->destroy(obj_); }
    // ...
};
```

There is no `virtual` anywhere. `vtable_for<T>` is a variable template: the compiler creates one
constant table per type that is ever stored, exactly like the vtables of version 1. What you gain is
**control**:

- the table can hold anything, including non-function data (a flag saying whether the object is stored
  inline, its size, a type id);
- you choose between storing a pointer to the table (one pointer per object, like a vptr) or copying the
  function pointers into the object itself (faster calls for a 1-operation interface, more memory);
- you decide where the object lives, which is what version 3 uses.

## Version 3: small buffer optimization

Most stored objects are small, so allocating each on the heap is wasteful. A **small buffer** inside the
wrapper holds objects up to some size; larger ones still go to the heap. The vtable functions know, per
type, which case applies. An object is stored inline only if its move constructor is `noexcept`: the
wrapper's own move must not throw, and moving an inline object means moving the object itself.

```cpp run
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

// Default: anything streamable is drawable. Other types provide their own draw(), found by ADL.
template <class T>
void draw(const T& x, std::ostream& os) { os << x; }

class Drawable {
    static constexpr std::size_t BufSize = 24;

    template <class T>
    static constexpr bool fits = sizeof(T) <= BufSize && alignof(T) <= alignof(std::max_align_t) &&
                                 std::is_nothrow_move_constructible_v<T>;

    // Creates a T in buf (if it fits) or on the heap, and returns where it lives.
    template <class T, class... A>
    static void* create(void* buf, A&&... args) {
        if constexpr (fits<T>) return ::new (buf) T(std::forward<A>(args)...);
        else return new T(std::forward<A>(args)...);
    }

    struct VTable {
        void (*draw)(const void* obj, std::ostream& os);
        void* (*copy)(const void* src, void* dst_buf);          // returns the new object's address
        void* (*move)(void* src, void* dst_buf) noexcept;       // ditto; destroys an inline source
        void (*destroy)(void* obj) noexcept;
        bool inline_storage;
    };

    template <class T>
    static constexpr VTable vtable_for = {
        [](const void* obj, std::ostream& os) { draw(*static_cast<const T*>(obj), os); },
        [](const void* src, void* buf) { return create<T>(buf, *static_cast<const T*>(src)); },
        [](void* src, void* buf) noexcept -> void* {
            if constexpr (fits<T>) {
                void* p = create<T>(buf, std::move(*static_cast<T*>(src)));
                static_cast<T*>(src)->~T();                     // the moved-from inline object
                return p;
            } else {
                return src;                                     // heap: just hand over the pointer
            }
        },
        [](void* obj) noexcept {
            if constexpr (fits<T>) static_cast<T*>(obj)->~T();
            else delete static_cast<T*>(obj);
        },
        fits<T>,
    };

    alignas(std::max_align_t) std::byte buf_[BufSize];
    void* ptr_ = nullptr;           // points into buf_ or to a heap object
    const VTable* vt_ = nullptr;    // nullptr: empty (only after being moved from)

    void reset() noexcept {
        if (vt_) vt_->destroy(ptr_);
        vt_ = nullptr;
        ptr_ = nullptr;
    }
    void take(Drawable& o) noexcept {   // *this is empty
        vt_ = std::exchange(o.vt_, nullptr);
        if (vt_) ptr_ = vt_->move(std::exchange(o.ptr_, nullptr), buf_);
    }

public:
    template <class T>
        requires (!std::is_same_v<std::remove_cvref_t<T>, Drawable>)
    Drawable(T&& value)
        : ptr_(create<std::remove_cvref_t<T>>(buf_, std::forward<T>(value))),
          vt_(&vtable_for<std::remove_cvref_t<T>>) {}

    Drawable(const Drawable& o) : ptr_(o.vt_->copy(o.ptr_, buf_)), vt_(o.vt_) {}
    Drawable(Drawable&& o) noexcept { take(o); }
    Drawable& operator=(Drawable o) noexcept {   // copy (or move) into o, then take it over
        reset();
        take(o);
        return *this;
    }
    ~Drawable() { reset(); }

    friend void draw(const Drawable& d, std::ostream& os) { d.vt_->draw(d.ptr_, os); }
    bool is_inline() const { return vt_->inline_storage; }
};

struct Circle { double r; };
void draw(const Circle& c, std::ostream& os) { os << "circle r=" << c.r; }

struct Polygon { std::vector<double> xs, ys; std::string label; };
void draw(const Polygon& p, std::ostream& os) { os << "polygon '" << p.label << "' with " << p.xs.size() << " points"; }

int main() {
    std::vector<Drawable> doc;
    doc.emplace_back(42);
    doc.emplace_back(std::string("hello"));
    doc.emplace_back(Circle{1.5});
    doc.emplace_back(Polygon{{0, 1, 1}, {0, 0, 1}, "triangle"});

    std::vector<Drawable> copy = doc;     // deep copy of every element
    copy[0] = Circle{9};                  // replacing an element doesn't touch doc

    for (const auto& d : doc) { draw(d, std::cout); std::cout << (d.is_inline() ? "  [inline]\n" : "  [heap]\n"); }
    std::cout << "--- copy:\n";
    for (const auto& d : copy) { draw(d, std::cout); std::cout << '\n'; }
}
```

```output
42  [inline]
hello  [heap]
circle r=1.5  [inline]
polygon 'triangle' with 3 points  [heap]
--- copy:
circle r=9
hello
circle r=1.5
polygon 'triangle' with 3 points
```

(`std::string` is 32 bytes in libstdc++, too big for a 24-byte buffer.) The interesting parts:

- **The pointer `ptr_` points either into `buf_` or to the heap**, so `draw` doesn't care where the object
  lives. (Many real implementations save the pointer and compute the address from the vtable's "inline"
  flag instead.)
- **Moving differs by storage**: an inline object must be move-constructed into the destination's buffer
  and then destroyed in the source; a heap object is handed over by copying the pointer. The vtable's
  `move` encodes that per type, at compile time, with `if constexpr`, and returns where the object now
  lives.
- **The vtable functions only see `void*`s**, never a `Drawable`: the table is initialized inside the
  class, where `Drawable` is still incomplete, so they can't touch its members (GCC is lenient about this,
  Clang isn't).
- **The templated constructor is constrained** so that it never competes with the copy and move
  constructors when the argument is itself a `Drawable` (a non-const `Drawable&` would otherwise match
  `T&&` better than `const Drawable&`).

This is essentially how `std::function`, `std::any` and `std::move_only_function` are built.

## Design decisions in type-erased wrappers

| Decision | Options |
| --- | --- |
| Which operations are erased | only what you need: each is one vtable slot and one requirement on stored types |
| Copyable or move-only | copyable requires stored types to be copyable (`std::function`); move-only accepts more (`std::move_only_function`) |
| Storage | always heap (simple), small buffer (fast for small types, bigger wrapper), or **non-owning** (a pointer to an object someone else owns: `function_ref`, next lesson) |
| Empty state | allowed (`std::function`, `std::any`: test before use) or forbidden (constructor requires a value; moved-from objects are the exception) |
| `const` | does the erased call require a `const` target? (`std::function` gets this wrong) |
| Sharing | deep copies (value semantics) or `std::shared_ptr<const Concept>` for cheap copies of **immutable** objects (Sean Parent's document model) |

:::quiz
In the concept/model pattern, where does the compiler learn how to copy a stored `Circle`?

- [ ] from a virtual function that `Circle` must override
- [x] from `Model<Circle>::clone`, which the templated constructor instantiated when the `Circle` was stored
- [ ] from RTTI at run time
- [ ] it can't: type-erased objects can't be copied

The wrapper's constructor template is the last place where the concrete type is known. Instantiating
`Model<Circle>` there generates all the operations (`draw_`, `clone`, the destructor) for `Circle`; after
that, only the `Concept` interface is used.
:::

:::quiz
Why does the small-buffer `Drawable` only store types inline when they are nothrow move constructible?

- [ ] because the buffer is too small for types with throwing moves
- [x] so that moving the wrapper (which must move an inline object) can be `noexcept`, which containers rely on
- [ ] because placement new can't call a throwing constructor
- [ ] because heap-allocated objects are faster to move

Moving a wrapper whose object lives inline means moving the object itself. If that could throw, the
wrapper's move constructor couldn't be `noexcept`, and `std::vector<Drawable>` would copy instead of move
on reallocation. Heap-stored objects are moved by copying a pointer, which never throws.
:::

:::exercise Anything printable {medium}
Write `Printable`, a type-erased **value type** that can hold any object with an `operator<<`, using the
concept/model pattern (an internal abstract `Concept` with `print` and `clone`, a `Model<T>`, and a
`std::unique_ptr<Concept>`). It must be copyable with deep copies, movable, and printable with
`operator<<`.

`main` (given) keeps a list `items` and a list `saved`, and runs commands:

| Command | Effect |
| --- | --- |
| `int N` / `real X` / `text W` / `point X Y` | append an `int`, a `double`, a `std::string` or a `Point` (prints as `(X, Y)`) |
| `save` | `saved = items;` |
| `set I text W` | `items[I] = std::string(W);` |
| `swap I J` | `std::swap(items[I], items[J]);` |
| `show` / `saved` | print the list as `[a, b, c]` |

```cpp starter
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include <vector>

struct Point {
    int x, y;
    friend std::ostream& operator<<(std::ostream& os, const Point& p) { return os << '(' << p.x << ", " << p.y << ')'; }
};

class Printable {
public:
    template <class T>
    Printable(T) {}
    friend std::ostream& operator<<(std::ostream& os, const Printable&) { return os << '?'; }
};

void print(const std::vector<Printable>& v) {
    std::cout << '[';
    for (std::size_t i = 0; i < v.size(); ++i) std::cout << (i ? ", " : "") << v[i];
    std::cout << "]\n";
}

int main() {
    std::vector<Printable> items, saved;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "int") { int n; std::cin >> n; items.emplace_back(n); }
        else if (cmd == "real") { double x; std::cin >> x; items.emplace_back(x); }
        else if (cmd == "text") { std::string w; std::cin >> w; items.emplace_back(w); }
        else if (cmd == "point") { Point p{}; std::cin >> p.x >> p.y; items.emplace_back(p); }
        else if (cmd == "save") saved = items;
        else if (cmd == "set") {
            std::size_t i;
            std::string kind, w;
            std::cin >> i >> kind >> w;
            items[i] = std::string(w);
        } else if (cmd == "swap") {
            std::size_t i, j;
            std::cin >> i >> j;
            std::swap(items[i], items[j]);
        } else if (cmd == "show") print(items);
        else if (cmd == "saved") print(saved);
    }
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

struct Point {
    int x, y;
    friend std::ostream& operator<<(std::ostream& os, const Point& p) { return os << '(' << p.x << ", " << p.y << ')'; }
};

class Printable {
    struct Concept {
        virtual ~Concept() = default;
        virtual void print(std::ostream& os) const = 0;
        virtual std::unique_ptr<Concept> clone() const = 0;
    };
    template <class T>
    struct Model final : Concept {
        T value;
        explicit Model(T v) : value(std::move(v)) {}
        void print(std::ostream& os) const override { os << value; }
        std::unique_ptr<Concept> clone() const override { return std::make_unique<Model>(*this); }
    };
    std::unique_ptr<Concept> self_;

public:
    template <class T>
        requires (!std::is_same_v<std::remove_cvref_t<T>, Printable>)
    Printable(T&& x) : self_(std::make_unique<Model<std::remove_cvref_t<T>>>(std::forward<T>(x))) {}

    Printable(const Printable& o) : self_(o.self_->clone()) {}
    Printable& operator=(const Printable& o) { return *this = Printable(o); }
    Printable(Printable&&) noexcept = default;
    Printable& operator=(Printable&&) noexcept = default;

    friend std::ostream& operator<<(std::ostream& os, const Printable& p) {
        p.self_->print(os);
        return os;
    }
};

void print(const std::vector<Printable>& v) {
    std::cout << '[';
    for (std::size_t i = 0; i < v.size(); ++i) std::cout << (i ? ", " : "") << v[i];
    std::cout << "]\n";
}

int main() {
    std::vector<Printable> items, saved;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "int") { int n; std::cin >> n; items.emplace_back(n); }
        else if (cmd == "real") { double x; std::cin >> x; items.emplace_back(x); }
        else if (cmd == "text") { std::string w; std::cin >> w; items.emplace_back(w); }
        else if (cmd == "point") { Point p{}; std::cin >> p.x >> p.y; items.emplace_back(p); }
        else if (cmd == "save") saved = items;
        else if (cmd == "set") {
            std::size_t i;
            std::string kind, w;
            std::cin >> i >> kind >> w;
            items[i] = std::string(w);
        } else if (cmd == "swap") {
            std::size_t i, j;
            std::cin >> i >> j;
            std::swap(items[i], items[j]);
        } else if (cmd == "show") print(items);
        else if (cmd == "saved") print(saved);
    }
}
```

```hint
`Model<T>::print` does `os << value;`, and `clone` returns `std::make_unique<Model>(*this)`. The wrapper's
copy constructor calls `o.self_->clone()`.
```

```hint
If the converting constructor is a template taking `T&&`, constrain it so it doesn't match `Printable`
itself: for a non-const `Printable&` argument, `T&&` would be a better match than the copy constructor,
and you'd wrap a `Printable` inside a `Printable`. Store `std::remove_cvref_t<T>`.
```

```stdin
int 1
text two
point 3 4
show
save
set 0 text one
swap 1 2
show
saved
```

```expected
[1, two, (3, 4)]
[one, (3, 4), two]
[1, two, (3, 4)]
```

```stdin
saved
real 2.5
save
real -1
set 0 text x
show
saved
swap 0 0
show
```

```expected hidden
[]
[x, -1]
[2.5]
[x, -1]
```

```checks
must virtual :: Use an internal Concept interface with virtual functions.
must clone :: Copy through a virtual clone().
mustnot std::any|std::function|std::variant :: Write the type erasure yourself.
```
:::

:::exercise Move-only tasks {medium}
`std::function` can't hold a lambda that owns a `std::unique_ptr`. Write `Task`, a **move-only**
type-erased `void()` callable (like C++23's `std::move_only_function<void()>`), with the concept/model
pattern:

- a templated constructor accepting any callable (including move-only ones), storing it in a `Model`;
- move constructor and move assignment; copying is deleted;
- `void operator()()` calls the stored callable; `explicit operator bool()` says whether it holds one.

`main` (given) keeps a `std::deque<Task>` and runs commands. `push K TEXT` pushes a task owning
`std::make_unique<std::string>(TEXT)` that prints `task K: TEXT`. `run` pops the front task and calls it
(or prints `idle` when empty); `defer` moves the front task to the back; `count` prints the queue size.

```cpp starter
#include <deque>
#include <iostream>
#include <memory>
#include <string>
#include <utility>

class Task {
public:
    Task() = default;
    explicit operator bool() const { return false; }
    void operator()() {}
};

int main() {
    std::deque<Task> queue;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            int k;
            std::string text;
            std::cin >> k >> text;
            auto payload = std::make_unique<std::string>(text);
            // TODO: queue.push_back(Task([k, p = std::move(payload)] { ... }));
        } else if (cmd == "run") {
            if (queue.empty()) { std::cout << "idle\n"; continue; }
            Task t = std::move(queue.front());
            queue.pop_front();
            if (t) t();
        } else if (cmd == "defer") {
            if (!queue.empty()) {
                Task t = std::move(queue.front());
                queue.pop_front();
                queue.push_back(std::move(t));
            }
        } else if (cmd == "count") {
            std::cout << queue.size() << " queued\n";
        }
    }
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <memory>
#include <string>
#include <type_traits>
#include <utility>

class Task {
    struct Concept {
        virtual ~Concept() = default;
        virtual void call() = 0;
    };
    template <class F>
    struct Model final : Concept {
        F f;
        explicit Model(F fn) : f(std::move(fn)) {}
        void call() override { f(); }
    };
    std::unique_ptr<Concept> self_;

public:
    Task() = default;
    template <class F>
        requires (!std::is_same_v<std::remove_cvref_t<F>, Task>) && std::is_invocable_v<std::remove_cvref_t<F>&>
    Task(F&& f) : self_(std::make_unique<Model<std::remove_cvref_t<F>>>(std::forward<F>(f))) {}

    Task(Task&&) noexcept = default;
    Task& operator=(Task&&) noexcept = default;
    Task(const Task&) = delete;
    Task& operator=(const Task&) = delete;

    explicit operator bool() const { return self_ != nullptr; }
    void operator()() { self_->call(); }
};

int main() {
    std::deque<Task> queue;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            int k;
            std::string text;
            std::cin >> k >> text;
            auto payload = std::make_unique<std::string>(text);
            queue.push_back(Task([k, p = std::move(payload)] { std::cout << "task " << k << ": " << *p << '\n'; }));
        } else if (cmd == "run") {
            if (queue.empty()) { std::cout << "idle\n"; continue; }
            Task t = std::move(queue.front());
            queue.pop_front();
            if (t) t();
        } else if (cmd == "defer") {
            if (!queue.empty()) {
                Task t = std::move(queue.front());
                queue.pop_front();
                queue.push_back(std::move(t));
            }
        } else if (cmd == "count") {
            std::cout << queue.size() << " queued\n";
        }
    }
}
```

```hint
The concept has a single pure virtual `call()`; the model stores the callable and calls it. No `clone`
is needed, which is exactly why move-only callables are accepted: `Model<F>` is never copied.
```

```hint
The lambda `[k, p = std::move(payload)] { ... }` is move-only. Construct the `Task` from it as an rvalue
and forward it into the model with `std::forward<F>(f)`.
```

```stdin
push 1 alpha
push 2 beta
run
count
run
run
```

```expected
task 1: alpha
1 queued
task 2: beta
idle
```

```stdin
push 7 x
push 8 y
push 9 z
defer
defer
count
run
run
run
count
```

```expected hidden
3 queued
task 9: z
task 7: x
task 8: y
0 queued
```

```checks
must unique_ptr :: Own the model through a std::unique_ptr.
mustnot std::function|std::move_only_function|std::any :: Write the type erasure yourself.
```
:::

:::exercise Shapes without virtual {hard}
Write a type-erased, copyable `Shape` using a **hand-made vtable of function pointers**: no `virtual`
anywhere, no `std::function`, no inheritance. It can hold any type with members `double area() const`,
`std::string name() const` and `void scale(double)`.

Requirements:

- a constructor template from any such type (constrain it with a concept), storing a heap copy behind a
  `void*`, plus a pointer to a `static constexpr` vtable for that type;
- copy (deep), move (leaves the source empty) and both assignments, and a destructor;
- `area()`, `name()`, `scale(k)` forward through the vtable;
- `static inline int live` counting stored objects currently alive (incremented when the vtable creates
  or copies one, decremented when it destroys one).

Write three shape types: `Circle` (radius), `Rect` (width, height) and `Polygon` (a list of points; area
by the shoelace formula, name `polygon(N)` with `N` points; scaling multiplies every coordinate).

**Input:** commands: `circle R`, `rect W H`, `poly N x1 y1 ... xN yN` (append to the current list),
`save` (`saved = current`), `restore` (`current = saved`), `scale K` (scale every shape in current),
`show` (current), `saved` (print saved), `clear` (empty both lists). **Output:** for `show` and `saved`,
the shapes as `NAME:AREA` (area with 2 decimals) separated by spaces, then ` live=L`. At the end, print
`live=L` once more after both lists are destroyed.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <cmath>
#include <concepts>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

template <class T>
concept ShapeLike = requires (T t, const T& ct, double k) {
    { ct.area() } -> std::convertible_to<double>;
    { ct.name() } -> std::convertible_to<std::string>;
    t.scale(k);
};

class Shape {
public:
    static inline int live = 0;   // declared first: the vtable lambdas below use it

private:
    struct VTable {
        double (*area)(const void*);
        std::string (*name)(const void*);
        void (*scale)(void*, double);
        void* (*clone)(const void*);
        void (*destroy)(void*) noexcept;
    };

    template <class T>
    static constexpr VTable vtable_for = {
        [](const void* p) { return static_cast<double>(static_cast<const T*>(p)->area()); },
        [](const void* p) { return std::string(static_cast<const T*>(p)->name()); },
        [](void* p, double k) { static_cast<T*>(p)->scale(k); },
        [](const void* p) -> void* {
            void* q = new T(*static_cast<const T*>(p));
            ++live;
            return q;
        },
        [](void* p) noexcept {
            delete static_cast<T*>(p);
            --live;
        },
    };

    void* obj_ = nullptr;
    const VTable* vt_ = nullptr;

    void reset() noexcept {
        if (obj_) vt_->destroy(obj_);
        obj_ = nullptr;
        vt_ = nullptr;
    }

public:
    template <class T>
        requires (!std::is_same_v<std::remove_cvref_t<T>, Shape>) && ShapeLike<std::remove_cvref_t<T>>
    Shape(T&& x) {
        using U = std::remove_cvref_t<T>;
        obj_ = new U(std::forward<T>(x));
        ++live;
        vt_ = &vtable_for<U>;
    }
    Shape(const Shape& o) : obj_(o.obj_ ? o.vt_->clone(o.obj_) : nullptr), vt_(o.vt_) {}
    Shape(Shape&& o) noexcept : obj_(std::exchange(o.obj_, nullptr)), vt_(std::exchange(o.vt_, nullptr)) {}
    Shape& operator=(const Shape& o) {
        if (this != &o) {
            Shape tmp(o);             // copy first: if it throws, *this is untouched
            *this = std::move(tmp);
        }
        return *this;
    }
    Shape& operator=(Shape&& o) noexcept {
        if (this != &o) {
            reset();
            obj_ = std::exchange(o.obj_, nullptr);
            vt_ = std::exchange(o.vt_, nullptr);
        }
        return *this;
    }
    ~Shape() { reset(); }

    double area() const { return vt_->area(obj_); }
    std::string name() const { return vt_->name(obj_); }
    void scale(double k) { vt_->scale(obj_, k); }
};

struct Circle {
    double r;
    double area() const { return std::numbers::pi * r * r; }
    std::string name() const { return "circle"; }
    void scale(double k) { r *= k; }
};

struct Rect {
    double w, h;
    double area() const { return w * h; }
    std::string name() const { return "rect"; }
    void scale(double k) { w *= k; h *= k; }
};

struct Polygon {
    std::vector<std::pair<double, double>> pts;
    double area() const {
        double s = 0;
        for (std::size_t i = 0; i < pts.size(); ++i) {
            const auto& [x1, y1] = pts[i];
            const auto& [x2, y2] = pts[(i + 1) % pts.size()];
            s += x1 * y2 - x2 * y1;
        }
        return std::abs(s) / 2;
    }
    std::string name() const { return "polygon(" + std::to_string(pts.size()) + ")"; }
    void scale(double k) {
        for (auto& [x, y] : pts) { x *= k; y *= k; }
    }
};

void print(const std::vector<Shape>& v) {
    for (const auto& s : v) std::cout << s.name() << ':' << std::fixed << std::setprecision(2) << s.area() << ' ';
    std::cout << "live=" << Shape::live << '\n';
}

int main() {
    {
        std::vector<Shape> current, saved;
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "circle") { double r; std::cin >> r; current.emplace_back(Circle{r}); }
            else if (cmd == "rect") { double w, h; std::cin >> w >> h; current.emplace_back(Rect{w, h}); }
            else if (cmd == "poly") {
                int n;
                std::cin >> n;
                Polygon p;
                for (int i = 0; i < n; ++i) {
                    double x, y;
                    std::cin >> x >> y;
                    p.pts.emplace_back(x, y);
                }
                current.emplace_back(std::move(p));
            } else if (cmd == "save") saved = current;
            else if (cmd == "restore") current = saved;
            else if (cmd == "scale") {
                double k;
                std::cin >> k;
                for (auto& s : current) s.scale(k);
            } else if (cmd == "show") print(current);
            else if (cmd == "saved") print(saved);
            else if (cmd == "clear") { current.clear(); saved.clear(); }
        }
    }
    std::cout << "live=" << Shape::live << '\n';
}
```

```hint
The vtable is a struct of function pointers taking `void*` / `const void*`. Define one per type as
`template <class T> static constexpr VTable vtable_for = { [](const void* p) { ... }, ... };` and cast
`p` back to `T*` inside each lambda.
```

```hint
Count `live` in exactly two places that create objects (the converting constructor and the vtable's
`clone`) and one that destroys them (the vtable's `destroy`). Moves transfer the pointer and don't
change the count. A moved-from `Shape` is empty: its destructor must not call through a null vtable.
```

```hint
Make the move constructor `noexcept`; otherwise `std::vector` copies elements when it grows, and while
`live` would still end correct, every reallocation would deep-copy all the shapes.
```

```stdin
circle 1
rect 2 3
save
scale 2
show
saved
```

```expected
circle:12.57 rect:24.00 live=4
circle:3.14 rect:6.00 live=4
live=0
```

```stdin
poly 4 0 0 4 0 4 3 0 3
poly 3 0 0 1 0 0 1
show
save
scale 0.5
restore
show
clear
show
```

```expected hidden
polygon(4):12.00 polygon(3):0.50 live=2
polygon(4):12.00 polygon(3):0.50 live=4
live=0
live=0
```

```stdin
saved
rect 1 1
save
save
restore
circle 0
show
saved
```

```expected hidden
live=0
rect:1.00 circle:0.00 live=3
rect:1.00 live=3
live=0
```

```checks
mustnot \bvirtual\b :: Build the vtable yourself: no virtual functions.
mustnot std::function|std::any|std::variant :: Write the type erasure yourself.
must static\s+constexpr :: Keep one static constexpr vtable per stored type.
```
:::
