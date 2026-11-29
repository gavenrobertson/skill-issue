---
title: "Value Categories & Object Lifetime: Challenges"
summary: Hard problems that put value categories, elision, lifetime, manual storage and ref-qualifiers to work in real components - an optional, a small-string, a ring buffer, an owning-or-borrowing view and forward_like.
---

These problems are **hard**. Each is a small, real component of the kind found in standard libraries and
production code bases, specified down to the exact lifetime events it must produce. Most of them print a
trace of every construction, copy, move and destruction, so the tests check not just *what* your code
computes but *how*: a stray copy or a missed destructor fails the test.

Read each specification twice. If you get stuck, the lessons on copy elision (for "exactly one move"),
object lifetime (for raw storage) and ref-qualifiers are where the answers live.

## Warm-up: predict the output

:::quiz
What does this program print?

```cpp
#include <iostream>
struct N {
    int id;
    N(int i) : id(i) { std::cout << 'c' << id; }
    N(const N& o) : id(o.id + 10) { std::cout << 'k' << id; }
    ~N() { std::cout << 'd' << id; }
};
int main() {
    N a(1);
    {
        const N& r = true ? a : N(2);
        std::cout << '|' << r.id << '|';
    }
    std::cout << 'e';
}
```

- [ ] `c1|1|ed1`
- [x] `c1k11|11|d11ed1`
- [ ] `c1c2k11|11|d11d2ed1`
- [ ] `c1k11d11|11|ed1`

`a` is an lvalue and `N(2)` a prvalue, so the conditional expression is a **prvalue**: a temporary copy of
the chosen branch (`k11`; `N(2)` is never evaluated). `r` binds to that temporary and extends its lifetime
to the end of the inner block, so `d11` prints after `|11|`, and `a` dies last.
:::

:::quiz
What does this print?

```cpp
const std::string s = "text";
std::string t = std::move(s);
std::cout << s.size() << ' ' << t.size();
```

- [ ] `0 4`
- [x] `4 4`
- [ ] unspecified first number
- [ ] it doesn't compile: you can't move a const object

`std::move(s)` is a cast to `const std::string&&`. The move constructor takes `std::string&&`, which can't
bind to a const rvalue, so overload resolution picks the **copy** constructor (`const std::string&` binds
to anything). `s` is untouched. Moving from `const` objects silently copies, which is why you shouldn't
make objects you intend to move from `const`.
:::

## Problems

:::exercise Mini optional {hard}
Implement `Opt<T>`, a simplified `std::optional`, managing the lifetime of its `T` by hand in raw storage
(no `std::optional`, `std::variant`, `std::unique_ptr` or heap allocation).

Interface:

- `Opt()` (empty), `~Opt()`, copy and move constructors, copy and move assignment;
- `template <class... A> T& emplace(A&&... args)`: destroy the current value (if any), then construct a new
  one from the arguments;
- `void reset()`, `bool has_value() const`;
- `T& value() &`, `const T& value() const&`, and `T value() &&`, which **moves** the value out.

Semantics, exactly like `std::optional`:

| `*this` \ other | other empty | other engaged |
| --- | --- | --- |
| **empty** | nothing happens | copy-/move-**construct** from other's value |
| **engaged** | destroy own value | copy-/move-**assign** from other's value |

A moved-from `Opt` stays engaged (holding a moved-from `T`). Assigning an `Opt` to itself does nothing.

Your `main` keeps two `Opt<Tracer>` named `A` and `B`. `Tracer` prints every lifetime event: `ctor N`,
`copy N`, `move N`, `copy= N`, `move= N` and `dtor N`, where a moved-from tracer's name is `~`.

| Command | Code |
| --- | --- |
| `set X NAME` | `opt[X].emplace(NAME);` |
| `copy X Y` / `move X Y` | `opt[Y] = opt[X];` / `opt[Y] = std::move(opt[X]);` |
| `clone X` | `Opt<Tracer> c(opt[X]);` then prints `clone NAME` or `clone empty` |
| `take X` | `Tracer t = std::move(opt[X]).value();` then prints `took NAME` |
| `peek X` | prints `X=NAME` or `X empty`, using `std::as_const(opt[X]).value()` |
| `reset X` | `opt[X].reset();` |

At the end it prints `end`, and the two optionals are destroyed (`B` first). Use the `Tracer` from the starter unchanged.

```cpp starter
#include <iostream>
#include <string>
#include <utility>

struct Tracer {
    std::string name;
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << "ctor " << name << '\n'; }
    Tracer(const Tracer& o) : name(o.name) { std::cout << "copy " << name << '\n'; }
    Tracer(Tracer&& o) noexcept : name(std::exchange(o.name, "~")) { std::cout << "move " << name << '\n'; }
    Tracer& operator=(const Tracer& o) { name = o.name; std::cout << "copy= " << name << '\n'; return *this; }
    Tracer& operator=(Tracer&& o) noexcept {
        name = std::exchange(o.name, "~");
        std::cout << "move= " << name << '\n';
        return *this;
    }
    ~Tracer() { std::cout << "dtor " << name << '\n'; }
};

template <typename T>
class Opt {
public:
    // TODO
};

int main() {
    std::cout << "TODO\n";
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
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << "ctor " << name << '\n'; }
    Tracer(const Tracer& o) : name(o.name) { std::cout << "copy " << name << '\n'; }
    Tracer(Tracer&& o) noexcept : name(std::exchange(o.name, "~")) { std::cout << "move " << name << '\n'; }
    Tracer& operator=(const Tracer& o) { name = o.name; std::cout << "copy= " << name << '\n'; return *this; }
    Tracer& operator=(Tracer&& o) noexcept {
        name = std::exchange(o.name, "~");
        std::cout << "move= " << name << '\n';
        return *this;
    }
    ~Tracer() { std::cout << "dtor " << name << '\n'; }
};

template <typename T>
class Opt {
    alignas(T) std::byte buf_[sizeof(T)];
    bool full_ = false;

    T* ptr() { return std::launder(reinterpret_cast<T*>(buf_)); }
    const T* ptr() const { return std::launder(reinterpret_cast<const T*>(buf_)); }

public:
    Opt() = default;
    ~Opt() { reset(); }

    Opt(const Opt& o) {
        if (o.full_) emplace(*o.ptr());
    }
    Opt(Opt&& o) noexcept {
        if (o.full_) emplace(std::move(*o.ptr()));
    }
    Opt& operator=(const Opt& o) {
        if (this == &o) return *this;
        if (full_ && o.full_) *ptr() = *o.ptr();
        else if (o.full_) emplace(*o.ptr());
        else reset();
        return *this;
    }
    Opt& operator=(Opt&& o) noexcept {
        if (this == &o) return *this;
        if (full_ && o.full_) *ptr() = std::move(*o.ptr());
        else if (o.full_) emplace(std::move(*o.ptr()));
        else reset();
        return *this;
    }

    template <typename... A>
    T& emplace(A&&... args) {
        reset();
        T* p = std::construct_at(reinterpret_cast<T*>(buf_), std::forward<A>(args)...);
        full_ = true;
        return *p;
    }
    void reset() {
        if (full_) {
            full_ = false;
            std::destroy_at(ptr());
        }
    }
    bool has_value() const { return full_; }

    T& value() & { return *ptr(); }
    const T& value() const& { return *ptr(); }
    T value() && { return std::move(*ptr()); }
};

int main() {
    Opt<Tracer> opt[2];
    std::string cmd;
    auto idx = [](char c) { return c - 'A'; };
    while (std::cin >> cmd) {
        char x, y;
        if (cmd == "set") {
            std::string name;
            std::cin >> x >> name;
            opt[idx(x)].emplace(name);
        } else if (cmd == "copy") {
            std::cin >> x >> y;
            opt[idx(y)] = opt[idx(x)];
        } else if (cmd == "move") {
            std::cin >> x >> y;
            opt[idx(y)] = std::move(opt[idx(x)]);
        } else if (cmd == "clone") {
            std::cin >> x;
            Opt<Tracer> c(opt[idx(x)]);
            std::cout << "clone " << (c.has_value() ? c.value().name : "empty") << '\n';
        } else if (cmd == "take") {
            std::cin >> x;
            Tracer t = std::move(opt[idx(x)]).value();
            std::cout << "took " << t.name << '\n';
        } else if (cmd == "peek") {
            std::cin >> x;
            const auto& o = std::as_const(opt[idx(x)]);
            if (o.has_value()) std::cout << x << '=' << o.value().name << '\n';
            else std::cout << x << " empty\n";
        } else if (cmd == "reset") {
            std::cin >> x;
            opt[idx(x)].reset();
        }
    }
    std::cout << "end\n";
}
```

```hint
Storage: `alignas(T) std::byte buf_[sizeof(T)]` plus a `bool`. Get the object with
`std::launder(reinterpret_cast<T*>(buf_))`, create it with `std::construct_at` and end it with
`std::destroy_at`. The previous lesson's `Slot` is most of `emplace` and `reset`.
```

```hint
Write the four copy/move operations from the table: engaged-to-engaged **assigns** the `T`s (one
`copy=`/`move=` line), empty-to-engaged **constructs** one (`copy`/`move`), and engaged-to-empty resets.
Check `this == &o` first.
```

```hint
`T value() &&` returning `std::move(*ptr())` constructs the result directly in `main`'s `t` (a prvalue
return): exactly one `move` line. The moved-from tracer stays inside the optional until it is reset or
destroyed.
```

```stdin
set A apple
peek A
peek B
copy A B
set A pear
copy A B
peek B
```

```expected
ctor apple
A=apple
B empty
copy apple
dtor apple
ctor pear
copy= pear
B=pear
end
dtor pear
dtor pear
```

```stdin
set A x
move A B
peek A
peek B
take B
peek B
reset A
clone A
clone B
```

```expected hidden
ctor x
move x
A=~
B=x
move x
took x
dtor x
B=~
dtor ~
clone empty
copy ~
clone ~
dtor ~
end
dtor ~
```

```stdin
set B one
set A two
move A B
copy A A
move B B
copy A B
reset B
copy B A
peek A
set B three
set B four
```

```expected hidden
ctor one
ctor two
move= two
copy= ~
dtor ~
dtor ~
A empty
ctor three
dtor three
ctor four
end
dtor four
```

```stdin
set A solo
clone A
take A
take A
peek A
```

```expected hidden
ctor solo
copy solo
clone solo
dtor solo
move solo
took solo
dtor solo
move ~
took ~
dtor ~
A=~
end
dtor ~
```

```checks
mustnot std::optional|std::variant|unique_ptr|\bnew\s+\w :: Manage the storage yourself.
must value\s*\(\s*\)\s*&& :: Provide value() && that moves the value out.
must value\s*\(\s*\)\s*const\s*& :: Provide value() const&.
```
:::

:::exercise Small string {hard}
Implement `SmallString`, a string with the **small string optimization**: up to 15 characters are stored
inside the object itself, longer contents on the heap. Allocation is counted: every heap allocation
increments `SmallString::allocs` and every deallocation increments `SmallString::frees` (both
`static inline int`).

Exact rules (capacity means the number of characters that fit without reallocating; it is 15 when inline):

- `SmallString()`: empty, inline. `explicit SmallString(std::string_view s)`: inline if `s.size() <= 15`,
  otherwise one allocation with capacity exactly `s.size()`.
- `void append(std::string_view s)`: if the new size fits the capacity, append in place. Otherwise
  allocate a new buffer with capacity `max(new size, 2 * capacity)`, copy, and free the old heap buffer if
  there was one.
- Copy constructor: like constructing from the source's contents (inline if it fits, else exact
  capacity). Copy assignment: if the contents fit the target's **current** capacity, copy into it with no
  allocation; otherwise free the target's heap buffer (if any) and allocate exactly the source's size.
- Move constructor and move assignment **never allocate**: a heap source hands over its buffer; an inline
  source's characters are copied. The source becomes empty and inline. Move assignment frees the target's
  old heap buffer. Self-assignment (copy or move) does nothing.
- `std::string_view view() const`, `std::size_t size() const`, `std::size_t capacity() const`,
  `bool is_inline() const`.

Your `main` keeps registers `A`, `B`, `C` (an array of three `SmallString`s) and runs `set X TEXT` (`reg[X] = SmallString(TEXT)`),
`append X TEXT`, `copy X Y` (`reg[Y] = reg[X]`), `move X Y` (`reg[Y] = std::move(reg[X])`) and `show`,
which prints each register as `X="TEXT" inline SIZE/CAP` or `X="TEXT" heap SIZE/CAP`. At the end of input the
registers are destroyed, and then the program prints `allocs=A frees=F`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>
#include <string_view>

class SmallString {
public:
    static inline int allocs = 0, frees = 0;
    // TODO
};

int main() {
    std::cout << "allocs=" << SmallString::allocs << " frees=" << SmallString::frees << '\n';
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <cstring>
#include <iostream>
#include <string>
#include <string_view>
#include <utility>

class SmallString {
    static constexpr std::size_t kInline = 15;
    std::size_t size_ = 0;
    std::size_t cap_ = kInline;
    char* heap_ = nullptr;        // null while inline
    char inline_[kInline + 1] = {};

    char* data() { return heap_ ? heap_ : inline_; }
    const char* data() const { return heap_ ? heap_ : inline_; }

    static char* allocate(std::size_t cap) { ++allocs; return new char[cap + 1]; }
    void release() {
        if (heap_) { delete[] heap_; ++frees; heap_ = nullptr; }
        cap_ = kInline;
    }
    void assign_fresh(std::string_view s) {   // *this is inline and empty
        if (s.size() > kInline) {
            heap_ = allocate(s.size());
            cap_ = s.size();
        }
        std::memcpy(data(), s.data(), s.size());
        size_ = s.size();
        data()[size_] = '\0';
    }
    void steal(SmallString& o) noexcept {      // *this is inline and empty
        if (o.heap_) {
            heap_ = std::exchange(o.heap_, nullptr);
            cap_ = std::exchange(o.cap_, kInline);
        } else {
            std::memcpy(inline_, o.inline_, o.size_ + 1);
        }
        size_ = std::exchange(o.size_, 0);
        o.inline_[0] = '\0';
    }

public:
    static inline int allocs = 0, frees = 0;

    SmallString() = default;
    explicit SmallString(std::string_view s) { assign_fresh(s); }
    SmallString(const SmallString& o) { assign_fresh(o.view()); }
    SmallString(SmallString&& o) noexcept { steal(o); }
    ~SmallString() { release(); }

    SmallString& operator=(const SmallString& o) {
        if (this == &o) return *this;
        if (o.size_ <= cap_) {
            std::memcpy(data(), o.data(), o.size_);
            size_ = o.size_;
            data()[size_] = '\0';
        } else {
            release();
            size_ = 0;
            assign_fresh(o.view());
        }
        return *this;
    }
    SmallString& operator=(SmallString&& o) noexcept {
        if (this == &o) return *this;
        release();
        size_ = 0;
        steal(o);
        return *this;
    }

    void append(std::string_view s) {
        std::size_t n = size_ + s.size();
        if (n > cap_) {
            std::size_t cap = std::max(n, 2 * cap_);
            char* p = allocate(cap);
            std::memcpy(p, data(), size_);
            release();
            heap_ = p;
            cap_ = cap;
        }
        std::memcpy(data() + size_, s.data(), s.size());
        size_ = n;
        data()[size_] = '\0';
    }

    std::string_view view() const { return {data(), size_}; }
    std::size_t size() const { return size_; }
    std::size_t capacity() const { return cap_; }
    bool is_inline() const { return heap_ == nullptr; }
};

int main() {
    {
        SmallString reg[3];
        std::string cmd;
        while (std::cin >> cmd) {
            char x, y;
            std::string text;
            if (cmd == "set") {
                std::cin >> x >> text;
                reg[x - 'A'] = SmallString(text);
            } else if (cmd == "append") {
                std::cin >> x >> text;
                reg[x - 'A'].append(text);
            } else if (cmd == "copy") {
                std::cin >> x >> y;
                reg[y - 'A'] = reg[x - 'A'];
            } else if (cmd == "move") {
                std::cin >> x >> y;
                reg[y - 'A'] = std::move(reg[x - 'A']);
            } else if (cmd == "show") {
                for (int i = 0; i < 3; ++i) {
                    const SmallString& s = reg[i];
                    std::cout << char('A' + i) << "=\"" << s.view() << "\" "
                              << (s.is_inline() ? "inline " : "heap ") << s.size() << '/' << s.capacity() << '\n';
                }
            }
        }
    }
    std::cout << "allocs=" << SmallString::allocs << " frees=" << SmallString::frees << '\n';
}
```

```hint
A simple layout that works: `std::size_t size_, cap_; char* heap_; char inline_[16];` with `heap_ ==
nullptr` meaning inline. (Real implementations overlap the pointer and the inline buffer in a union to save
space; that's an optimization you can skip.)
```

```hint
Moving an inline string can't steal anything: copy the bytes. Moving a heap string transfers the pointer
and capacity. Either way, reset the source to size 0, inline, capacity 15.
```

```hint
Copy assignment reuses capacity: if the target already has room (inline with a short source, or a heap
buffer that is big enough), just copy the characters. Count `allocs` and `frees` in one place each.
```

```stdin
set A hello
append A _world
show
append A _this_is_long
show
```

```expected
A="hello_world" inline 11/15
B="" inline 0/15
C="" inline 0/15
A="hello_world_this_is_long" heap 24/30
B="" inline 0/15
C="" inline 0/15
allocs=1 frees=1
```

```stdin
set A abcdefghijklmnopqrstuvwxyz
copy A B
move A C
show
set A short
copy A B
show
move B B
copy C C
show
```

```expected hidden
A="" inline 0/15
B="abcdefghijklmnopqrstuvwxyz" heap 26/26
C="abcdefghijklmnopqrstuvwxyz" heap 26/26
A="short" inline 5/15
B="short" heap 5/26
C="abcdefghijklmnopqrstuvwxyz" heap 26/26
A="short" inline 5/15
B="short" heap 5/26
C="abcdefghijklmnopqrstuvwxyz" heap 26/26
allocs=2 frees=2
```

```stdin
set A 0123456789abcde
show
append A f
append A ghijklmnopqrstu
append A v
show
copy A B
set C x
copy B C
move C A
show
```

```expected hidden
A="0123456789abcde" inline 15/15
B="" inline 0/15
C="" inline 0/15
A="0123456789abcdefghijklmnopqrstuv" heap 32/60
B="" inline 0/15
C="" inline 0/15
A="0123456789abcdefghijklmnopqrstuv" heap 32/32
B="0123456789abcdefghijklmnopqrstuv" heap 32/32
C="" inline 0/15
allocs=4 frees=4
```

```checks
mustnot std::string\s+\w+_\s*; :: Store the characters yourself, not in a std::string member.
must noexcept :: Make the move operations noexcept.
```
:::

:::exercise Own or borrow {hard}
Range adaptors in C++20 store an **lvalue** range by reference (`ref_view`) and **move** an rvalue range
into themselves (`owning_view`), so `views::reverse(make_vector())` doesn't dangle and `views::reverse(v)`
doesn't copy. Build the same idea for a tiny `Joined` view that prints a range's elements with a
separator.

Write a class template `Joined<R>` and a factory `joined(r, sep)` taking a forwarding reference:

- for an **lvalue** argument (const or not), `Joined` stores a **pointer** to the range: no copy, and later
  changes to the range are visible when printing;
- for an **rvalue** argument, `Joined` stores the range itself, **moved** in;
- `static constexpr bool owning` says which one it is;
- `operator<<` prints the elements separated by `sep`, as `[e1SEPe2...]`.

Your `main` reads four lines. Line 1's words become `words` (a `std::vector<Tracked>`, which counts
copies) and `b = joined(words, ", ")` is created; then line 2's words are appended to `words`. Line 3's
words are returned by value from a function and passed straight to `o = joined(..., " | ")`. Line 4's
integers become a `const std::vector<int> nums` with `n = joined(nums, " ")`. Then it prints
`NAME=[...] owns|borrows` for `b`, `o`, `n`, and `copies=C`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Tracked {
    std::string v;
    static inline int copies = 0;
    explicit Tracked(std::string s) : v(std::move(s)) {}
    Tracked(const Tracked& o) : v(o.v) { ++copies; }
    Tracked(Tracked&& o) noexcept : v(std::move(o.v)) {}
    Tracked& operator=(const Tracked&) = default;
    Tracked& operator=(Tracked&&) = default;
    friend std::ostream& operator<<(std::ostream& os, const Tracked& t) { return os << t.v; }
};

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

struct Tracked {
    std::string v;
    static inline int copies = 0;
    explicit Tracked(std::string s) : v(std::move(s)) {}
    Tracked(const Tracked& o) : v(o.v) { ++copies; }
    Tracked(Tracked&& o) noexcept : v(std::move(o.v)) {}
    Tracked& operator=(const Tracked&) = default;
    Tracked& operator=(Tracked&&) = default;
    friend std::ostream& operator<<(std::ostream& os, const Tracked& t) { return os << t.v; }
};

template <typename R>
class Joined {
public:
    static constexpr bool owning = !std::is_lvalue_reference_v<R>;
private:
    using Range = std::remove_cvref_t<R>;
    using Stored = std::conditional_t<owning, Range, std::remove_reference_t<R>*>;
    Stored r_;
    std::string sep_;

    const Range& range() const {
        if constexpr (owning) return r_;
        else return *r_;
    }
public:
    Joined(R&& r, std::string sep) : r_(owning_init(std::forward<R>(r))), sep_(std::move(sep)) {}

    static Stored owning_init(R&& r) {
        if constexpr (owning) return Stored(std::move(r));
        else return &r;
    }

    friend std::ostream& operator<<(std::ostream& os, const Joined& j) {
        os << '[';
        bool first = true;
        for (const auto& e : j.range()) {
            if (!first) os << j.sep_;
            os << e;
            first = false;
        }
        return os << ']';
    }
};

template <typename R>
Joined<R> joined(R&& r, std::string sep) {
    return Joined<R>(std::forward<R>(r), std::move(sep));
}

std::vector<Tracked> words_of(const std::string& line) {
    std::vector<Tracked> out;
    std::istringstream in(line);
    std::string w;
    while (in >> w) out.emplace_back(w);
    return out;
}

template <typename J>
void show(const char* name, const J& j) {
    std::cout << name << '=' << j << (J::owning ? " owns" : " borrows") << '\n';
}

int main() {
    std::string l1, l2, l3, l4;
    std::getline(std::cin, l1);
    std::getline(std::cin, l2);
    std::getline(std::cin, l3);
    std::getline(std::cin, l4);

    std::vector<Tracked> words = words_of(l1);
    words.reserve(100);
    auto b = joined(words, ", ");
    for (auto& w : words_of(l2)) words.push_back(std::move(w));

    auto o = joined(words_of(l3), " | ");

    std::vector<int> tmp;
    std::istringstream in(l4);
    for (int x; in >> x;) tmp.push_back(x);
    const std::vector<int> nums = tmp;
    auto n = joined(nums, " ");

    show("b", b);
    show("o", o);
    show("n", n);
    std::cout << "copies=" << Tracked::copies << '\n';
}
```

```hint
With `template <class R> auto joined(R&& r, ...)`, `R` is `std::vector<Tracked>&` for an lvalue,
`const std::vector<int>&` for a const lvalue and `std::vector<Tracked>` for an rvalue. Pass `R` itself as
`Joined`'s template argument: it carries all the information.
```

```hint
Choose the stored type with `std::conditional_t<std::is_lvalue_reference_v<R>,
std::remove_reference_t<R>*, std::remove_cvref_t<R>>`, and give `Joined` a `range()` helper that returns a
`const` reference to the range either way (`if constexpr`).
```

```hint
Create `b` **before** appending line 2 to `words`. Because `b` holds a pointer to the vector itself (not
to its elements or iterators), it sees the appended words even if the vector reallocates.
```

```stdin
alpha beta
gamma
x y
1 2 3
```

```expected
b=[alpha, beta, gamma] borrows
o=[x | y] owns
n=[1 2 3] borrows
copies=0
```

```stdin
one


7
```

```expected hidden
b=[one] borrows
o=[] owns
n=[7] borrows
copies=0
```

```stdin

late arrivals here
p q r s
-1 0
```

```expected hidden
b=[late, arrivals, here] borrows
o=[p | q | r | s] owns
n=[-1 0] borrows
copies=0
```

```checks
must std::forward :: Forward the range into Joined.
must is_lvalue_reference :: Decide between owning and borrowing from R's reference-ness.
```
:::

:::exercise Ring buffer {hard}
Write `Ring<T, N>`, a fixed-capacity FIFO queue in **raw storage** (no default-constructed `T`s, no
`std::vector`/`std::deque`/`std::optional`/`std::array<T, N>`): elements are constructed when pushed and
destroyed when popped or overwritten.

- `void push(const T& x)` and `void push(T&& x)` copy or move `x` in; `template <class... A> void
  emplace(A&&... args)` constructs in place. If the ring is **full**, first destroy the **oldest** element
  (it is dropped), then construct the new one in its slot.
- `T pop()` removes the oldest element and returns it: move it into the result, then destroy the slot.
  It must cause **exactly one** `move` (lesson 2: a single named local is elided).
- `std::size_t size() const`, `template <class F> void for_each(F f) const` (oldest to newest).
- Copy constructor: copy-constructs the elements, oldest first. Copy assignment can be deleted.
- Destructor: destroys the remaining elements, oldest first.

Your `main` uses a `Ring<Tracer, 3>`. `Tracer` prints `ctor N`, `copy N`, `move N` and `dtor N` (a
moved-from tracer is named `~`). Commands:

| Command | Code |
| --- | --- |
| `push NAME` | `Tracer t(NAME); ring.push(t);` |
| `pushmove NAME` | `ring.push(Tracer(NAME));` |
| `emplace NAME` | `ring.emplace(NAME);` |
| `pop` | `Tracer t = ring.pop();` then prints `popped NAME` |
| `copy` | `Ring<Tracer, 3> c(ring);` then prints `copy size=K` |
| `show` | prints the elements, oldest first, as `[a b c]` |

`pop` is only issued on a non-empty ring. At the end of input, print `end` (the ring is destroyed after that).

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>
#include <utility>

struct Tracer {
    std::string name;
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << "ctor " << name << '\n'; }
    Tracer(const Tracer& o) : name(o.name) { std::cout << "copy " << name << '\n'; }
    Tracer(Tracer&& o) noexcept : name(std::exchange(o.name, "~")) { std::cout << "move " << name << '\n'; }
    Tracer& operator=(const Tracer&) = delete;
    ~Tracer() { std::cout << "dtor " << name << '\n'; }
};

template <typename T, std::size_t N>
class Ring {
public:
    // TODO
};

int main() {
    std::cout << "end\n";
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
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << "ctor " << name << '\n'; }
    Tracer(const Tracer& o) : name(o.name) { std::cout << "copy " << name << '\n'; }
    Tracer(Tracer&& o) noexcept : name(std::exchange(o.name, "~")) { std::cout << "move " << name << '\n'; }
    Tracer& operator=(const Tracer&) = delete;
    ~Tracer() { std::cout << "dtor " << name << '\n'; }
};

template <typename T, std::size_t N>
class Ring {
    alignas(T) std::byte buf_[N * sizeof(T)];
    std::size_t head_ = 0;   // index of the oldest element
    std::size_t count_ = 0;

    T* slot(std::size_t i) { return std::launder(reinterpret_cast<T*>(buf_) + i); }
    const T* slot(std::size_t i) const { return std::launder(reinterpret_cast<const T*>(buf_) + i); }

    template <typename... A>
    void add(A&&... args) {
        if (count_ == N) {                       // drop the oldest; its slot becomes the newest
            std::destroy_at(slot(head_));
            head_ = (head_ + 1) % N;
            --count_;
        }
        std::size_t i = (head_ + count_) % N;
        std::construct_at(reinterpret_cast<T*>(buf_) + i, std::forward<A>(args)...);
        ++count_;
    }

public:
    Ring() = default;
    Ring(const Ring& o) {
        o.for_each([this](const T& x) { add(x); });
    }
    Ring& operator=(const Ring&) = delete;
    ~Ring() {
        while (count_) {
            std::destroy_at(slot(head_));
            head_ = (head_ + 1) % N;
            --count_;
        }
    }

    void push(const T& x) { add(x); }
    void push(T&& x) { add(std::move(x)); }
    template <typename... A>
    void emplace(A&&... args) { add(std::forward<A>(args)...); }

    T pop() {
        T* p = slot(head_);
        T result(std::move(*p));                 // the single move (NRVO elides the return)
        std::destroy_at(p);
        head_ = (head_ + 1) % N;
        --count_;
        return result;
    }

    std::size_t size() const { return count_; }

    template <typename F>
    void for_each(F f) const {
        for (std::size_t k = 0; k < count_; ++k) f(*slot((head_ + k) % N));
    }
};

int main() {
    Ring<Tracer, 3> ring;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            std::string name;
            std::cin >> name;
            Tracer t(name);
            ring.push(t);
        } else if (cmd == "pushmove") {
            std::string name;
            std::cin >> name;
            ring.push(Tracer(name));
        } else if (cmd == "emplace") {
            std::string name;
            std::cin >> name;
            ring.emplace(name);
        } else if (cmd == "pop") {
            Tracer t = ring.pop();
            std::cout << "popped " << t.name << '\n';
        } else if (cmd == "copy") {
            Ring<Tracer, 3> c(ring);
            std::cout << "copy size=" << c.size() << '\n';
        } else if (cmd == "show") {
            std::cout << '[';
            bool first = true;
            ring.for_each([&](const Tracer& t) {
                std::cout << (first ? "" : " ") << t.name;
                first = false;
            });
            std::cout << "]\n";
        }
    }
    std::cout << "end\n";
}
```

```hint
Keep `head_` (index of the oldest) and `count_`. The newest goes at `(head_ + count_) % N`. One private
`add(args...)` that handles the full case and calls `std::construct_at` serves `push`, `push&&` and
`emplace`.
```

```hint
`pop`: `T result(std::move(*p)); std::destroy_at(p); ... return result;`. Returning the named local is
elided (NRVO), so there is exactly one `move`. `return std::move(result);` would add a second one.
```

```stdin
emplace a
push b
pushmove c
show
pop
show
```

```expected
ctor a
ctor b
copy b
dtor b
ctor c
move c
dtor ~
[a b c]
move a
dtor ~
popped a
dtor a
[b c]
end
dtor b
dtor c
```

```stdin
emplace a
emplace b
emplace c
emplace d
emplace e
show
copy
pop
pop
pop
show
emplace f
```

```expected hidden
ctor a
ctor b
ctor c
dtor a
ctor d
dtor b
ctor e
[c d e]
copy c
copy d
copy e
copy size=3
dtor c
dtor d
dtor e
move c
dtor ~
popped c
dtor c
move d
dtor ~
popped d
dtor d
move e
dtor ~
popped e
dtor e
[]
ctor f
end
dtor f
```

```stdin
show
copy
pushmove x
pushmove y
pop
pushmove z
pushmove w
pushmove v
show
```

```expected hidden
[]
copy size=0
ctor x
move x
dtor ~
ctor y
move y
dtor ~
move x
dtor ~
popped x
dtor x
ctor z
move z
dtor ~
ctor w
move w
dtor ~
ctor v
dtor y
move v
dtor ~
[z w v]
end
dtor z
dtor w
dtor v
```

```checks
mustnot std::vector|std::deque|std::optional|std::array :: Store the elements in raw storage you manage.
must destroy_at|~T\s*\( :: Destroy elements explicitly when they leave the ring.
```
:::

:::exercise forward_like {hard}
A member reached through a pointer loses its owner's value category: in `template <class H> f(H&& h)`,
`*h.ptr` is always an lvalue, even when `h` is an rvalue whose payload you could steal. C++23 adds
`std::forward_like<Owner>(x)` to fix this; write it yourself in C++20:

```cpp
template <class Owner, class M>
constexpr auto&& forward_like(M&& m) noexcept;
```

It returns `m` cast to a reference whose **value category comes from `Owner`** (lvalue if `Owner` is an
lvalue reference type, xvalue otherwise) and which is **`const` if either `m` or `Owner` is const** (after
removing references). Then write

```cpp
template <class H> decltype(auto) payload(H&& h);   // *h.ptr, forwarded like h
template <class H> decltype(auto) label(H&& h);     // h.label (a const member), forwarded like h
```

for `struct Handle { std::unique_ptr<Tracked> ptr; const Tracked label; };`.

Your `main` creates `Handle h{std::make_unique<Tracked>("data"), Tracked("tag")}` and a `const Handle ch` (payload `cdata`, label `ctag`), resets the counts to zero, and calls an overload set `probe` (which prints `Tracked&`, `const Tracked&`, `Tracked&&` or
`const Tracked&&`) on `payload(...)` or `label(...)` of a handle passed as `lvalue`, `const` (a const
lvalue), `rvalue` (`std::move(h)`) or `const-rvalue` (`std::move(ch)`). Commands are `payload KIND`,
`label KIND`, plus `take` (`Tracked t = payload(std::move(h));`) and `copy` (`Tracked t = payload(h);`),
which first give `h` a fresh payload (`h.ptr = std::make_unique<Tracked>("data")`), reset the counts, and print `take data copies=C moves=M` (or `copy ...`).

```cpp starter
#include <iostream>
#include <memory>
#include <string>
#include <type_traits>
#include <utility>

struct Tracked {
    std::string v;
    static inline int copies = 0, moves = 0;
    explicit Tracked(std::string s) : v(std::move(s)) {}
    Tracked(const Tracked& o) : v(o.v) { ++copies; }
    Tracked(Tracked&& o) noexcept : v(std::move(o.v)) { ++moves; }
};

struct Handle {
    std::unique_ptr<Tracked> ptr;
    const Tracked label;
};

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <string>
#include <type_traits>
#include <utility>

struct Tracked {
    std::string v;
    static inline int copies = 0, moves = 0;
    explicit Tracked(std::string s) : v(std::move(s)) {}
    Tracked(const Tracked& o) : v(o.v) { ++copies; }
    Tracked(Tracked&& o) noexcept : v(std::move(o.v)) { ++moves; }
};

struct Handle {
    std::unique_ptr<Tracked> ptr;
    const Tracked label;
};

template <class Owner, class M>
constexpr auto&& forward_like(M&& m) noexcept {
    using T = std::remove_reference_t<M>;
    using U = std::conditional_t<std::is_const_v<std::remove_reference_t<Owner>>, const T, T>;
    if constexpr (std::is_lvalue_reference_v<Owner>) return static_cast<U&>(m);
    else return static_cast<U&&>(m);
}

template <class H>
decltype(auto) payload(H&& h) { return forward_like<H>(*h.ptr); }

template <class H>
decltype(auto) label(H&& h) { return forward_like<H>(h.label); }

void probe(Tracked&) { std::cout << "Tracked&\n"; }
void probe(const Tracked&) { std::cout << "const Tracked&\n"; }
void probe(Tracked&&) { std::cout << "Tracked&&\n"; }
void probe(const Tracked&&) { std::cout << "const Tracked&&\n"; }

int main() {
    Handle h{std::make_unique<Tracked>("data"), Tracked("tag")};
    const Handle ch{std::make_unique<Tracked>("cdata"), Tracked("ctag")};
    Tracked::copies = Tracked::moves = 0;
    std::string cmd, kind;
    while (std::cin >> cmd) {
        if (cmd == "take" || cmd == "copy") {
            h.ptr = std::make_unique<Tracked>("data");   // a fresh payload each time
            Tracked::copies = Tracked::moves = 0;
            Tracked t = cmd == "take" ? Tracked(payload(std::move(h))) : Tracked(payload(h));
            std::cout << cmd << ' ' << t.v << " copies=" << Tracked::copies << " moves=" << Tracked::moves << '\n';
            continue;
        }
        std::cin >> kind;
        std::cout << cmd << ' ' << kind << ": ";
        bool p = cmd == "payload";
        if (kind == "lvalue") p ? probe(payload(h)) : probe(label(h));
        else if (kind == "const") p ? probe(payload(ch)) : probe(label(ch));
        else if (kind == "rvalue") p ? probe(payload(std::move(h))) : probe(label(std::move(h)));
        else if (kind == "const-rvalue") p ? probe(payload(std::move(ch))) : probe(label(std::move(ch)));
    }
}
```

```hint
Compute the target type `U` first: `T = std::remove_reference_t<M>` (keeps `m`'s own `const`), then add
`const` if `std::remove_reference_t<Owner>` is const. Then `if constexpr` on
`std::is_lvalue_reference_v<Owner>`: `return static_cast<U&>(m);` or `return static_cast<U&&>(m);`.
```

```hint
With an `auto&&` return type, returning `static_cast<U&&>(m)` (an xvalue) deduces `U&&` and returning
`static_cast<U&>(m)` deduces `U&`. In `payload`, `decltype(auto)` keeps the reference type of the call.
```

```hint
Output format: `payload KIND: TYPE` for the probe commands, where `TYPE` is what `probe` printed.
```

```stdin
payload lvalue
payload rvalue
payload const
take
```

```expected
payload lvalue: Tracked&
payload rvalue: Tracked&&
payload const: const Tracked&
take data copies=0 moves=1
```

```stdin
label lvalue
label rvalue
label const
label const-rvalue
payload const-rvalue
copy
```

```expected hidden
label lvalue: const Tracked&
label rvalue: const Tracked&&
label const: const Tracked&
label const-rvalue: const Tracked&&
payload const-rvalue: const Tracked&&
copy data copies=1 moves=0
```

```stdin
copy
take
take
payload rvalue
```

```expected hidden
copy data copies=1 moves=0
take data copies=0 moves=1
take data copies=0 moves=1
payload rvalue: Tracked&&
```

```checks
must static_cast :: Cast the member to the computed reference type.
must is_lvalue_reference :: Take the value category from Owner.
mustnot std::forward_like :: Write forward_like yourself (std::forward_like is C++23).
```
:::
