---
title: pImpl and the Rule of Zero/Five Revisited
summary: Hide a class's implementation behind a pointer to gain compile-time firewalls and ABI stability, and pay for it knowingly. Where the special member functions must be defined, deep copies, moved-from states, shallow const, and how a user-declared destructor silently turns moves into copies.
---

## The problem pImpl solves

Everything in a class definition is visible to every file that includes its header, **including the
private members**. Add a private `std::map` member to `Widget` and every file that includes
`widget.h` must recompile, and must also include `<map>`. Worse, if `Widget` is part of a shared
library, the change alters `sizeof(Widget)` and the offsets of its members: programs compiled against
the old header break (an **ABI** break, covered in the API design module).

The **pImpl** idiom ("pointer to implementation", also called a compilation firewall or Cheshire cat)
moves all private data into a separate struct that is only *declared* in the header:

```cpp
// widget.h: what clients see
#include <memory>
#include <string>

class Widget {
public:
    explicit Widget(std::string name);
    ~Widget();                         // declared, NOT defined here
    Widget(Widget&&) noexcept;
    Widget& operator=(Widget&&) noexcept;
    Widget(const Widget&);
    Widget& operator=(const Widget&);

    void click();
    std::string describe() const;

private:
    struct Impl;                       // incomplete type
    std::unique_ptr<Impl> impl_;       // the only data member, forever
};
```

The header no longer mentions any implementation detail, so the implementation can change freely
without recompiling clients and without changing the class's size or layout.

## A complete pImpl

In a real project the three parts below are three files; here they share one program so you can run
it.

```cpp run
#include <iostream>
#include <memory>
#include <string>
#include <utility>

// ---------- widget.h ----------
class Widget {
public:
    explicit Widget(std::string name);
    ~Widget();
    Widget(Widget&&) noexcept;
    Widget& operator=(Widget&&) noexcept;
    Widget(const Widget&);
    Widget& operator=(const Widget&);

    void click();
    std::string describe() const;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

// ---------- widget.cpp ----------
struct Widget::Impl {                 // can use any headers, change any time
    std::string name;
    int clicks = 0;
};

Widget::Widget(std::string name) : impl_(std::make_unique<Impl>(Impl{std::move(name)})) {}
Widget::~Widget() = default;                                  // Impl is complete here
Widget::Widget(Widget&&) noexcept = default;
Widget& Widget::operator=(Widget&&) noexcept = default;
Widget::Widget(const Widget& other) : impl_(std::make_unique<Impl>(*other.impl_)) {}   // deep copy
Widget& Widget::operator=(const Widget& other) {
    if (this != &other) impl_ = std::make_unique<Impl>(*other.impl_);
    return *this;
}

void Widget::click() { ++impl_->clicks; }
std::string Widget::describe() const { return impl_->name + ": " + std::to_string(impl_->clicks) + " clicks"; }

// ---------- main.cpp ----------
int main() {
    Widget a("ok-button");
    a.click();
    Widget b = a;               // deep copy: b gets its own Impl
    b.click();
    b.click();
    Widget c = std::move(a);    // steals a's pointer; a is now "empty"
    std::cout << b.describe() << '\n' << c.describe() << '\n';
    std::cout << "sizeof(Widget) == sizeof(void*): " << std::boolalpha
              << (sizeof(Widget) == sizeof(void*)) << '\n';
}
```

```output
ok-button: 3 clicks
ok-button: 1 clicks
sizeof(Widget) == sizeof(void*): true
```

### Why the destructor must be defined out of line

`std::unique_ptr<Impl>`'s destructor calls `delete` on an `Impl*`, which requires `Impl` to be a
**complete** type. If you don't declare `~Widget()`, the compiler generates it inline, in every file
that destroys a `Widget`, where `Impl` is incomplete:

```cpp compile-error
#include <memory>

class Widget {
public:
    Widget();
private:
    struct Impl;
    std::unique_ptr<Impl> impl_;      // implicit ~Widget() is generated where Impl is incomplete
};

int main() {
    Widget* w = nullptr;
    delete w;   // error: invalid application of 'sizeof' to incomplete type 'Widget::Impl'
}
```

The fix is always the same: **declare** the destructor (and the move operations, which also need to
destroy an `Impl`) in the header and `= default` them in the `.cpp`, after `Impl` is defined.

### Moved-from state and shallow const

- After a move, `impl_` is null. Calling `click()` on a moved-from `Widget` would dereference null.
  Either document "moved-from objects may only be assigned to or destroyed" (the usual convention), or
  check `impl_` in every member function.
- `std::unique_ptr` has **shallow** constness: inside `describe() const`, `impl_->clicks = 0;` compiles,
  because the pointer is const but the pointee isn't. Guard against that with a pair of private
  accessors and use only them:

```cpp
Impl& impl() { return *impl_; }
const Impl& impl() const { return *impl_; }   // const member functions get a const Impl
```

(The Library Fundamentals TS has `std::experimental::propagate_const` for exactly this.)

## The cost of pImpl

| Cost | Why |
| --- | --- |
| a heap allocation per object | `make_unique<Impl>` in every constructor |
| an extra indirection on every access | data is behind a pointer, often in a different cache line |
| no inlining of member functions | their bodies live in the `.cpp` |
| more boilerplate | five special members, forwarding functions |
| moved-from objects are "hollow" | see above |

Use it for **large, stable-interface classes** whose implementation changes often or must be hidden:
library boundaries, classes that pull in heavy headers (platform APIs, big third-party libraries), and
types whose ABI must stay fixed. Don't use it for small value types (a `Point`, a `Money`) that are
created by the million.

A "fast pImpl" variant stores the `Impl` in an aligned byte buffer inside the object instead of on the
heap. It avoids the allocation but bakes the size into the header again, so it gives up part of the ABI
benefit and is easy to get wrong.

## Rule of zero, rule of five

The two rules, restated for experts:

- **Rule of zero:** if every member manages its own resources (`std::string`, `std::vector`,
  `std::unique_ptr`, ...), declare **none** of the five special members. The compiler generates correct
  copy, move and destruction. This should be the overwhelming majority of your classes.
- **Rule of five:** if you must declare **any** of destructor, copy constructor, copy assignment, move
  constructor, move assignment, then think about **all five**, and declare each one (as `= default`,
  `= delete` or a definition). pImpl classes are a typical rule-of-five case.

The reason to declare all five is that the implicit ones interact in surprising ways:

| You declare | Implicit copy operations | Implicit move operations |
| --- | --- | --- |
| nothing | generated | generated |
| a destructor | generated (deprecated) | **not declared**: moves silently become copies |
| a copy operation | the other copy op is generated (deprecated) | **not declared** |
| a move operation | **deleted** | the other move op is not declared |

The second row bites the most. Adding a destructor "just to log something" removes the move
operations, and `std::move(x)` then quietly **copies**:

```cpp run
#include <iostream>
#include <string>
#include <utility>

int copies = 0, moves = 0;

struct Tracked {
    std::string s;
    Tracked(std::string v) : s(std::move(v)) {}
    Tracked(const Tracked& o) : s(o.s) { ++copies; }
    Tracked(Tracked&& o) noexcept : s(std::move(o.s)) { ++moves; }
    Tracked& operator=(const Tracked&) = default;
    Tracked& operator=(Tracked&&) = default;
};

struct Logged {
    Tracked payload;
    ~Logged() {}            // user-declared destructor: no implicit move constructor
};

struct Fixed {
    Tracked payload;
    ~Fixed() {}
    Fixed(Tracked t) : payload(std::move(t)) {}
    Fixed(const Fixed&) = default;
    Fixed(Fixed&&) noexcept = default;          // rule of five: say what you want
    Fixed& operator=(const Fixed&) = default;
    Fixed& operator=(Fixed&&) noexcept = default;
};

int main() {
    Logged a{Tracked{"data"}};
    copies = moves = 0;
    Logged b = std::move(a);
    std::cout << "Logged: copies " << copies << ", moves " << moves << '\n';

    Fixed c{Tracked{"data"}};
    copies = moves = 0;
    Fixed d = std::move(c);
    std::cout << "Fixed:  copies " << copies << ", moves " << moves << '\n';
}
```

```output
Logged: copies 1, moves 0
Fixed:  copies 0, moves 1
```

No warning, no error: just a copy where you asked for a move. For a class holding a big buffer that
can be a major performance bug.

> **Tip:** A common middle ground is the **rule of zero with a single resource-owning member**: wrap the
> raw resource in a small RAII class (or a `std::unique_ptr` with a custom deleter) that follows the
> rule of five, and let every class that *uses* it follow the rule of zero.

:::quiz
A class has a `std::unique_ptr<Impl>` member where `Impl` is only declared in the header. Which special
member functions must be defined in the `.cpp` file (after `Impl` is complete) to avoid
incomplete-type errors in client code? (select all that apply)

- [x] the destructor
- [x] the move constructor
- [x] the move assignment operator
- [ ] the default constructor of `std::unique_ptr`

The destructor and both move operations may destroy an `Impl` (move assignment destroys the old one; the
move constructor must be able to clean up if construction fails), so they need the complete type.
Copy operations, if you want them, must be written by hand anyway because `unique_ptr` isn't copyable.
:::

:::quiz
`struct S { std::vector<int> big; ~S() { log("bye"); } };` What happens on `S b = std::move(a);`?

- [ ] `big` is moved, because `std::vector` has a move constructor.
- [x] `big` is copied, because `S` has no move constructor.
- [ ] It doesn't compile: `S` is not movable.
- [ ] It's undefined behavior.

The user-declared destructor suppresses the implicit move constructor. Overload resolution then picks
the (still implicitly generated) copy constructor, since `const S&` binds to an rvalue.
:::

:::exercise Finish the pImpl {easy}
`Counter` uses the pImpl idiom. The header part is done; write the implementation part:

- define `struct Counter::Impl` with a `std::string label` and an `int value`,
- the constructor, which creates the `Impl` with `std::make_unique`,
- the destructor as `Counter::~Counter() = default;` (after `Impl` is defined),
- `add(int)` and `report()`, which returns `LABEL=VALUE`.

**Input:** a label, then integers until end of input. **Output:** `report()` after all additions.

```cpp starter
#include <iostream>
#include <memory>
#include <string>

// ---------- counter.h ----------
class Counter {
public:
    explicit Counter(std::string label);
    ~Counter();
    void add(int amount);
    std::string report() const;
private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

// ---------- counter.cpp ----------
// TODO

// ---------- main.cpp ----------
int main() {
    std::string label;
    std::cin >> label;
    std::cout << label << "=0\n";
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <string>

// ---------- counter.h ----------
class Counter {
public:
    explicit Counter(std::string label);
    ~Counter();
    void add(int amount);
    std::string report() const;
private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

// ---------- counter.cpp ----------
struct Counter::Impl {
    std::string label;
    int value = 0;
};

Counter::Counter(std::string label) : impl_(std::make_unique<Impl>(Impl{std::move(label), 0})) {}
Counter::~Counter() = default;
void Counter::add(int amount) { impl_->value += amount; }
std::string Counter::report() const { return impl_->label + "=" + std::to_string(impl_->value); }

// ---------- main.cpp ----------
int main() {
    std::string label;
    std::cin >> label;
    Counter c(label);
    int x;
    while (std::cin >> x) c.add(x);
    std::cout << c.report() << '\n';
}
```

```hint
Inside member functions, the implementation is `impl_->value`, `impl_->label`. The constructor is
`Counter::Counter(std::string label) : impl_(std::make_unique<Impl>(Impl{std::move(label), 0})) {}`.
```

```stdin
visits 3 4 -2
```

```expected
visits=5
```

```stdin
empty
```

```expected
empty=0
```

```stdin
big 1000000 1000000 -1
```

```expected hidden
big=1999999
```

```checks
must struct\s+Counter::Impl :: Define struct Counter::Impl in the implementation part.
must Counter::~Counter\s*\(\s*\)\s*=\s*default :: Define the destructor as = default after Impl.
must make_unique :: Create the Impl with std::make_unique.
```
:::

:::exercise A copyable pImpl {medium}
`Playlist` hides a `std::vector<std::string>` behind a pImpl. Make it a well-behaved **value type**:

- copy constructor and copy assignment make **deep** copies (the copy has its own `Impl`),
- move constructor and move assignment are `= default` (defined after `Impl`) and `noexcept`,
- the destructor is defined after `Impl`.

`main` (given) builds playlists from commands and checks that copies are independent.

**Input:** commands until end of input: `add NAME SONG` (create playlist `NAME` if needed and append),
`copy SRC DST` (`DST` becomes a copy of `SRC`, replacing any existing `DST`), and `show NAME`.
**Output:** for `show`, `NAME: song1 song2 ...` (or `NAME: (empty)`).

```cpp starter
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <utility>
#include <vector>

// ---------- playlist.h ----------
class Playlist {
public:
    Playlist();
    ~Playlist();
    // TODO: copy and move operations
    void add(std::string song);
    std::string str() const;
private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

// ---------- playlist.cpp ----------
struct Playlist::Impl {
    std::vector<std::string> songs;
};

Playlist::Playlist() : impl_(std::make_unique<Impl>()) {}
Playlist::~Playlist() = default;
void Playlist::add(std::string song) { impl_->songs.push_back(std::move(song)); }
std::string Playlist::str() const {
    if (impl_->songs.empty()) return "(empty)";
    std::string out;
    for (const auto& s : impl_->songs) out += (out.empty() ? "" : " ") + s;
    return out;
}

// ---------- main.cpp ----------
int main() {
    std::map<std::string, Playlist> lists;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "add") {
            std::string name, song;
            std::cin >> name >> song;
            lists[name].add(song);
        } else if (cmd == "copy") {
            std::string src, dst;
            std::cin >> src >> dst;
            std::cout << "copy not supported\n";
        } else if (cmd == "show") {
            std::string name;
            std::cin >> name;
            std::cout << name << ": " << lists[name].str() << '\n';
        }
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <utility>
#include <vector>

// ---------- playlist.h ----------
class Playlist {
public:
    Playlist();
    ~Playlist();
    Playlist(const Playlist& other);
    Playlist& operator=(const Playlist& other);
    Playlist(Playlist&&) noexcept;
    Playlist& operator=(Playlist&&) noexcept;
    void add(std::string song);
    std::string str() const;
private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

// ---------- playlist.cpp ----------
struct Playlist::Impl {
    std::vector<std::string> songs;
};

Playlist::Playlist() : impl_(std::make_unique<Impl>()) {}
Playlist::~Playlist() = default;
Playlist::Playlist(const Playlist& other) : impl_(std::make_unique<Impl>(*other.impl_)) {}
Playlist& Playlist::operator=(const Playlist& other) {
    if (this != &other) impl_ = std::make_unique<Impl>(*other.impl_);
    return *this;
}
Playlist::Playlist(Playlist&&) noexcept = default;
Playlist& Playlist::operator=(Playlist&&) noexcept = default;
void Playlist::add(std::string song) { impl_->songs.push_back(std::move(song)); }
std::string Playlist::str() const {
    if (impl_->songs.empty()) return "(empty)";
    std::string out;
    for (const auto& s : impl_->songs) out += (out.empty() ? "" : " ") + s;
    return out;
}

// ---------- main.cpp ----------
int main() {
    std::map<std::string, Playlist> lists;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "add") {
            std::string name, song;
            std::cin >> name >> song;
            lists[name].add(song);
        } else if (cmd == "copy") {
            std::string src, dst;
            std::cin >> src >> dst;
            Playlist copy = lists[src];
            lists[dst] = copy;
        } else if (cmd == "show") {
            std::string name;
            std::cin >> name;
            std::cout << name << ": " << lists[name].str() << '\n';
        }
    }
}
```

```hint
The copy constructor allocates a new `Impl` initialized from the other one:
`impl_(std::make_unique<Impl>(*other.impl_))`. Copy assignment can do the same and assign the new
pointer.
```

```hint
In `main`, `Playlist copy = lists[src]; lists[dst] = copy;` makes a copy first: `lists[dst]` may insert
into the map, and (for a `std::map`) that doesn't invalidate references, but copying first keeps the
logic obvious even for `copy a a`.
```

```stdin
add rock queen
add rock acdc
copy rock party
add party abba
show rock
show party
```

```expected
rock: queen acdc
party: queen acdc abba
```

```stdin
show nothing
copy nothing other
add other x
show nothing
show other
```

```expected hidden
nothing: (empty)
nothing: (empty)
other: x
```

```stdin
add a 1
copy a a
add a 2
copy a b
copy b a
add b 3
show a
show b
```

```expected hidden
a: 1 2
b: 1 2 3
```

```checks
must Playlist::Playlist\s*\(\s*const\s+Playlist\s*& :: Define the copy constructor out of line.
must Playlist::Playlist\s*\(\s*Playlist\s*&&\s*\)\s*noexcept\s*=\s*default :: Default the noexcept move constructor after Impl.
```
:::

:::exercise Restore the moves {medium}
`Document` holds a large `Buffer` and has a destructor that counts destroyed documents. Because of that
destructor, moving a `Document` silently **copies** its buffer. Apply the **rule of five**: declare all
five special member functions of `Document` (`= default` is fine for each; make the move operations
`noexcept`) so that moves really move. Don't remove the destructor's counting.

`main` (given) reads `n`, creates `n` documents in a vector (with `reserve`, then `push_back(std::move(...))`),
then moves the whole vector, and prints the counters.

**Input:** `n`. **Output:** `buffer copies C, buffer moves M, destroyed D` where `D` counts destroyed
documents up to that point.

```cpp starter
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int buffer_copies = 0, buffer_moves = 0, destroyed = 0;

struct Buffer {
    std::string bytes = std::string(1000, 'x');
    Buffer() = default;
    Buffer(const Buffer& o) : bytes(o.bytes) { ++buffer_copies; }
    Buffer(Buffer&& o) noexcept : bytes(std::move(o.bytes)) { ++buffer_moves; }
    Buffer& operator=(const Buffer& o) { bytes = o.bytes; ++buffer_copies; return *this; }
    Buffer& operator=(Buffer&& o) noexcept { bytes = std::move(o.bytes); ++buffer_moves; return *this; }
};

struct Document {
    Buffer buffer;
    Document() = default;
    ~Document() { ++destroyed; }
};

int main() {
    int n;
    std::cin >> n;
    std::vector<Document> docs;
    docs.reserve(n);
    for (int i = 0; i < n; ++i) {
        Document d;
        docs.push_back(std::move(d));
    }
    std::vector<Document> moved = std::move(docs);
    std::cout << "buffer copies " << buffer_copies << ", buffer moves " << buffer_moves
              << ", destroyed " << destroyed << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int buffer_copies = 0, buffer_moves = 0, destroyed = 0;

struct Buffer {
    std::string bytes = std::string(1000, 'x');
    Buffer() = default;
    Buffer(const Buffer& o) : bytes(o.bytes) { ++buffer_copies; }
    Buffer(Buffer&& o) noexcept : bytes(std::move(o.bytes)) { ++buffer_moves; }
    Buffer& operator=(const Buffer& o) { bytes = o.bytes; ++buffer_copies; return *this; }
    Buffer& operator=(Buffer&& o) noexcept { bytes = std::move(o.bytes); ++buffer_moves; return *this; }
};

struct Document {
    Buffer buffer;
    Document() = default;
    ~Document() { ++destroyed; }
    Document(const Document&) = default;
    Document& operator=(const Document&) = default;
    Document(Document&&) noexcept = default;
    Document& operator=(Document&&) noexcept = default;
};

int main() {
    int n;
    std::cin >> n;
    std::vector<Document> docs;
    docs.reserve(n);
    for (int i = 0; i < n; ++i) {
        Document d;
        docs.push_back(std::move(d));
    }
    std::vector<Document> moved = std::move(docs);
    std::cout << "buffer copies " << buffer_copies << ", buffer moves " << buffer_moves
              << ", destroyed " << destroyed << '\n';
}
```

```hint
Declaring `Document(Document&&) noexcept = default;` brings the move constructor back, and it moves
each member, so `Buffer`'s move constructor runs. Declare the other three too, or the copy operations
become deleted (declaring a move operation deletes the implicit copies).
```

```hint
Moving the whole `std::vector` just steals its buffer: no element is moved or copied, and nothing is
destroyed. Only the `n` temporaries `d` in the loop are destroyed.
```

```stdin
3
```

```expected
buffer copies 0, buffer moves 3, destroyed 3
```

```stdin
0
```

```expected
buffer copies 0, buffer moves 0, destroyed 0
```

```stdin
10
```

```expected hidden
buffer copies 0, buffer moves 10, destroyed 10
```

```checks
must Document\s*\(\s*Document\s*&&\s*\)\s*noexcept :: Declare a noexcept move constructor for Document.
must operator=\s*\(\s*Document\s*&&\s*\)\s*noexcept :: Declare a noexcept move assignment for Document.
must Document\s*\(\s*const\s+Document\s*&\s*\) :: Declare the copy constructor too (rule of five).
must \+\+destroyed :: Keep the destructor's counting.
```
:::
