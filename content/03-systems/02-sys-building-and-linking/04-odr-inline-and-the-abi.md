---
title: The One Definition Rule, inline and the ABI
summary: The exact rules for what may be defined in more than one translation unit, what inline really means, header-only globals with inline variables, how ODR violations silently corrupt programs, what the ABI consists of, which changes break it, and how pimpl keeps a library's ABI stable.
---

## The One Definition Rule

The **ODR** has three parts, and each one explains a class of build errors (or worse, a class of
mysterious bugs with no error at all):

1. **Within one TU**, nothing may be defined twice. (The compiler catches this: "redefinition of ...".)
2. **In the whole program**, every non-`inline` function and variable that is used must be defined
   **exactly once**. (The linker catches this: "undefined reference" or "multiple definition".)
3. Some things may, and usually must, be defined **in every TU that uses them**: classes, enums,
   `inline` functions and variables, templates. All those definitions must be **token-for-token
   identical**, with the same meaning. Violating this is undefined behavior and **no diagnostic is
   required**: usually nothing warns you.

Part 3 exists because of separate compilation: to use `struct Point` or call `std::max<int>`, each TU needs
the full definition, so the header provides a copy for every TU. The linker then merges duplicate code
(weak symbols, last lesson) and trusts that the copies agree.

## `inline` means "may be defined in several TUs"

In modern C++, `inline` is about the ODR, not about inlining. (The optimizer inlines whatever it likes,
`inline` or not.) An `inline` function or variable may be defined in every TU that includes its header,
the linker keeps one copy, and **every TU refers to the same entity**: one address, one set of `static`
locals.

```cpp
// counter.h
#pragma once
#include <string>

inline int next_id() {                 // defined in a header, included everywhere: fine
    static int id = 0;                 // ONE counter for the whole program
    return ++id;
}

inline std::string app_name = "demo";  // C++17 inline variable: one object, defined in the header

struct Registry {
    static inline int instances = 0;   // C++17: define a static data member inside the class
    static constexpr int max = 16;     // constexpr static members are implicitly inline
    int size() const { return n; }     // defined inside the class: implicitly inline
    int n = 0;
};

constexpr int square(int x) { return x * x; }   // constexpr functions are implicitly inline
template <typename T> T twice(T x) { return x + x; }   // templates: same ODR treatment
```

Before C++17, a header-only global needed tricks (a function returning a reference to a function-local
`static`) or a separate `.cpp` file with the definition. Static data members had to be defined outside
the class in exactly one `.cpp`, which is why old code is full of lines like `int Registry::instances = 0;`.

Things that are implicitly inline: member functions defined inside the class body, `constexpr` and
`consteval` functions, `constexpr` static data members, and (for ODR purposes) function templates and
members of class templates.

### `static` in a header: one copy per TU

`static` (or an anonymous namespace) gives internal linkage, so a header that defines a `static` variable
gives **every TU its own private copy**:

```cpp
// bad_counter.h
static int calls = 0;                          // each including TU gets a separate `calls`
static void count() { ++calls; }

// a.cpp: count(); count();      // increments a.cpp's calls
// b.cpp: count();               // increments b.cpp's calls; a.cpp's copy never sees it
```

```console
$ nm -C a.o b.o | grep calls
0000000000000000 b calls        <- a.o's own copy (lowercase: local)
0000000000000000 b calls        <- b.o's own copy
```

That's occasionally intended (a per-TU cache), usually a bug, and always code bloat for functions. The
same applies quietly to namespace-scope `const` variables, which have internal linkage by default: harmless
for an `int` constant the compiler folds away, wasteful for a big table. Write `inline constexpr` to get one
shared definition.

```cpp run
#include <iostream>

inline int next_id() {
    static int id = 0;
    return ++id;
}

struct Registry {
    static inline int instances = 0;
    static constexpr int max = 16;
    Registry() { ++instances; }
};

inline constexpr double golden_ratio = 1.6180339887;

int main() {
    Registry a, b, c;
    std::cout << next_id() << ' ' << next_id() << ' ' << next_id() << '\n';
    std::cout << Registry::instances << " of " << Registry::max << '\n';
    std::cout << golden_ratio << '\n';
}
```

```output
1 2 3
3 of 16
1.61803
```

## ODR violations: the silent killer

Part 3 violations compile and link cleanly and then misbehave. Two typical ways they happen:

```cpp
// a.cpp
struct Config { int verbosity; };              // a TU-local helper type, or so the author thought
void init_a() { Config c{1}; use(c); }

// b.cpp
struct Config { int verbosity; double scale; };  // different definition, same name!
void init_b() { std::vector<Config> v(10); }
// Config's inline members (its implicit constructor, std::vector<Config>'s functions) exist in both
// TUs under the same mangled names. The linker keeps one copy of each, so b.cpp may end up running
// code compiled for the 4-byte Config on its 16-byte objects. Memory corruption, no error.
```

```cpp
// libfast.cpp, built with -DFAST_MATH
inline double clamp01(double x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
// libsafe.cpp
inline double clamp01(double x) { return std::isnan(x) ? 0 : std::clamp(x, 0.0, 1.0); }
// Same mangled name _Z7clamp01d. The linker keeps whichever it sees first: link order decides
// which behavior both libraries get.
```

Defenses:

- Put TU-local types and helpers in an **anonymous namespace**. Then they have internal linkage, and
  their names (and their member functions' mangled names) can't collide.
- Never let a macro or `#ifdef` change a class or inline function's definition between TUs. (Mixing
  `NDEBUG` and debug builds of a header-only library that changes its class layouts under `#ifndef NDEBUG`
  is a famous example.)
- Tools: `-flto` with `-Wodr` makes GCC compare type definitions across TUs at link time; AddressSanitizer
  detects some ODR violations of globals at startup; `-Wl,--detect-odr-violations` with the gold linker.

## The ABI

An **API** (application programming interface) is what source code relies on: names, types, function
signatures. An **ABI** (application *binary* interface) is what compiled code relies on, everything two
separately compiled pieces of machine code must agree on to work together:

| Part of the ABI | Example |
| --- | --- |
| data layout | `sizeof`, `alignof`, member offsets, the position of the vptr |
| calling convention | which registers carry arguments, who cleans up, how structs are passed |
| name mangling | `_ZN3geo4areaEd` |
| virtual dispatch | vtable layout: the order of virtual functions |
| RTTI and exceptions | `typeinfo` objects, how exceptions are thrown and caught across libraries |
| standard library types | the layout of `std::string`, `std::vector`, `std::shared_ptr` |

On Linux, GCC and Clang both follow the **Itanium C++ ABI** (named after the CPU it was designed for) and
the System V calling convention, so their object files link together. MSVC uses a different ABI: you can't
link GCC-built C++ objects with MSVC-built ones. Only the C ABI (`extern "C"`, plain structs, no exceptions)
is truly universal.

### libstdc++'s dual ABI

The standard library's types are part of every ABI that uses them. C++11 required `std::string` to drop
copy-on-write, which changed its layout, so GCC 5 introduced a second `std::string` in an inline namespace
`std::__cxx11`. You can see it in the mangled names:

```cpp run
#include <cstdlib>
#include <cxxabi.h>
#include <iostream>
#include <list>
#include <string>
#include <typeinfo>
#include <vector>

std::string demangle(const char* name) {
    int status = 0;
    char* raw = abi::__cxa_demangle(name, nullptr, nullptr, &status);
    std::string out = status == 0 ? raw : name;
    std::free(raw);
    return out;
}

int main() {
    std::cout << demangle(typeid(std::string).name()) << '\n';
    std::cout << demangle(typeid(std::list<int>).name()) << '\n';
    std::cout << demangle(typeid(std::vector<int>).name()) << '\n';
    std::cout << sizeof(std::string) << ' ' << sizeof(std::list<int>) << ' ' << sizeof(std::vector<int>) << '\n';
}
```

```output
std::__cxx11::basic_string<char, std::char_traits<char>, std::allocator<char> >
std::__cxx11::list<int, std::allocator<int> >
std::vector<int, std::allocator<int> >
32 24 24
```

A library compiled with the old ABI (`-D_GLIBCXX_USE_CXX11_ABI=0`) exports functions taking
`std::string`, which a program using the new ABI can't call: the link fails with an undefined reference
to a function whose demangled name looks exactly like the one you defined, except for `__cxx11`. That's
the ABI showing through.

### Which changes break the ABI?

Suppose `libshapes.so` exports `class Shape`, and programs were compiled against version 1.

| Change in version 2 | ABI-compatible? | Why |
| --- | --- | --- |
| change the body of a non-inline function | yes | callers only know its address |
| add a new non-virtual member function, or a new free function | yes | new symbols; old ones unchanged |
| add a data member (anywhere) | **no** | `sizeof` changes; callers allocate the old size on their stack, inline accessors use old offsets |
| reorder or change the type of data members | **no** | offsets change |
| add, remove or reorder virtual functions | **no** | vtable slots move |
| change a parameter type, or `const`-ness of a member function | **no** | the mangled name changes: old callers get "undefined symbol" at load time |
| change the body of an `inline` function or template | **no (silently)** | old callers have the old body compiled into them |
| add a default argument | yes for the ABI | default arguments are filled in at the call site |
| add an enumerator at the end | usually | unless it changes the enum's underlying type |

### Keeping an ABI stable: the pimpl idiom

**Pimpl** ("pointer to implementation") moves all data members into a private struct that's only defined
in the `.cpp`. The public class contains just a pointer, so its size and layout never change, and you can
add members freely:

```cpp
// widget.h: the public header. Its layout is one pointer, forever.
#include <memory>
#include <string>

class Widget {
public:
    Widget();
    ~Widget();                              // must be defined in the .cpp, where Impl is complete
    Widget(Widget&&) noexcept;
    Widget& operator=(Widget&&) noexcept;

    void set_title(std::string title);
    std::string title() const;

private:
    struct Impl;                            // declared, never defined in the header
    std::unique_ptr<Impl> impl_;
};
```

The same thing in one runnable file:

```cpp run
#include <iostream>
#include <memory>
#include <string>
#include <utility>

class Widget {
public:
    Widget();
    ~Widget();
    Widget(Widget&&) noexcept;
    Widget& operator=(Widget&&) noexcept;
    void set_title(std::string title);
    std::string title() const;
    int revision() const;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

// ---- widget.cpp: free to change in every release ----
struct Widget::Impl {
    std::string title = "untitled";
    int revision = 0;               // added in version 2: no client recompiles
};

Widget::Widget() : impl_(std::make_unique<Impl>()) {}
Widget::~Widget() = default;        // here Impl is complete, so unique_ptr can delete it
Widget::Widget(Widget&&) noexcept = default;
Widget& Widget::operator=(Widget&&) noexcept = default;
void Widget::set_title(std::string title) {
    impl_->title = std::move(title);
    ++impl_->revision;
}
std::string Widget::title() const { return impl_->title; }
int Widget::revision() const { return impl_->revision; }

int main() {
    Widget w;
    w.set_title("Editor");
    w.set_title("Editor - main.cpp");
    std::cout << w.title() << " (rev " << w.revision() << ")\n";
    std::cout << "sizeof(Widget) = " << sizeof(Widget) << '\n';
}
```

```output
Editor - main.cpp (rev 2)
sizeof(Widget) = 8
```

The costs: one heap allocation per object and one pointer indirection per access. The benefits: a stable
ABI, and much faster builds, because the header no longer includes the headers of the members' types.
A missing out-of-line destructor gives the classic error ``invalid application of 'sizeof' to incomplete
type 'Widget::Impl'``: the implicitly generated destructor is inline in the header, where `Impl` is
incomplete.

Other ABI tools: C-style APIs with **opaque handles** (`typedef struct db db; db* db_open(...)`, the most
stable of all), **inline namespaces** for versioning (`namespace lib { inline namespace v2 { ... } }`
changes every mangled name when you bump the version), and ELF **symbol versioning** (glibc exports
several versions of some functions side by side).

## Common mistakes

- **Non-`inline` definitions in headers** ("multiple definition"), or `static` ones (a silent copy per TU).
- **Defining the same class name differently in two TUs** without an anonymous namespace.
- **Defaulting a pimpl class's destructor in the header.**
- **Changing a public class's members in a shared library** without bumping the soname.
- **Exporting STL types across a library boundary** when the two sides may use different standard
  libraries or ABI settings.

:::quiz
A header contains `inline int hits = 0;` and is included by `a.cpp` and `b.cpp`. Both increment `hits`
once. How many `int` objects named `hits` does the program have, and what is the final value?

- [ ] Two objects, each with value 1
- [x] One object, with value 2
- [ ] It doesn't link: multiple definition of `hits`

An `inline` variable may be defined in every TU, and all definitions refer to the same single object.
With `static int hits = 0;` instead, there would be two objects with value 1 each.
:::

:::quiz
Version 2 of a shared library adds a `private: int cache_;` data member to an exported class. Programs
compiled against version 1 are not recompiled. Which statement is correct?

- [ ] It's fine: the member is private, so old programs can't access it anyway
- [x] It breaks the ABI: old programs allocate and copy objects with the old `sizeof` and old offsets
- [ ] The dynamic linker refuses to load the new library

Access control is a compile-time concept; layout is binary. Old code that creates the object on its stack
reserves too little space, and inline member functions compiled into it use stale offsets.
:::

:::exercise Pimpl a stack {easy}
Finish a class that uses the pimpl idiom. `IntStack`'s header part is given: it holds only a
`std::unique_ptr<Impl>`. Define `struct IntStack::Impl` (holding a `std::vector<int>`) and all the member
functions below it, as if they lived in the `.cpp` file.

**Input:** commands until the input ends: `push X`, `pop` (prints the removed value, or `empty`), `size`.
**Output:** as described, then a final line `sizeof(IntStack)=8`, printed with `sizeof`.

```cpp starter
#include <iostream>
#include <memory>
#include <string>
#include <vector>

// ---- intstack.h ----
class IntStack {
public:
    IntStack();
    ~IntStack();
    void push(int x);
    bool pop(int& out);
    std::size_t size() const;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

// ---- intstack.cpp: define IntStack::Impl and the member functions here ----

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <string>
#include <vector>

// ---- intstack.h ----
class IntStack {
public:
    IntStack();
    ~IntStack();
    void push(int x);
    bool pop(int& out);
    std::size_t size() const;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

// ---- intstack.cpp ----
struct IntStack::Impl {
    std::vector<int> items;
};

IntStack::IntStack() : impl_(std::make_unique<Impl>()) {}
IntStack::~IntStack() = default;

void IntStack::push(int x) { impl_->items.push_back(x); }

bool IntStack::pop(int& out) {
    if (impl_->items.empty()) return false;
    out = impl_->items.back();
    impl_->items.pop_back();
    return true;
}

std::size_t IntStack::size() const { return impl_->items.size(); }

int main() {
    IntStack stack;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            int x;
            std::cin >> x;
            stack.push(x);
        } else if (cmd == "pop") {
            int x;
            if (stack.pop(x)) std::cout << x << '\n';
            else std::cout << "empty\n";
        } else if (cmd == "size") {
            std::cout << stack.size() << '\n';
        }
    }
    std::cout << "sizeof(IntStack)=" << sizeof(IntStack) << '\n';
}
```

```hint
Define the struct with `struct IntStack::Impl { std::vector<int> items; };` *before* the member functions
that use it, and create it in the constructor with `std::make_unique<Impl>()`.
```

```hint
`IntStack::~IntStack() = default;` must come after the definition of `Impl`, so that `unique_ptr` can
delete a complete type.
```

```stdin
push 1
push 2
size
pop
pop
pop
size
```

```expected
2
2
1
empty
0
sizeof(IntStack)=8
```

```stdin
pop
push -5
push 7
push 9
pop
size
```

```expected hidden
empty
9
2
sizeof(IntStack)=8
```

```checks
must struct\s+IntStack::Impl :: Define struct IntStack::Impl.
must std::unique_ptr\s*<\s*Impl\s*> :: Keep the std::unique_ptr<Impl> member.
must sizeof\s*\(\s*IntStack\s*\) :: Print sizeof(IntStack) with sizeof.
```
:::

:::exercise Did the layout break? {medium}
A library changed a public struct from version 1 to version 2. Old programs were compiled against
version 1. Decide whether they still work, by comparing the two layouts (x86-64 rules: `char` 1, `short`
2, `int` 4, `float` 4, `long` 8, `double` 8, `pointer` 8; alignment equals size).

**Input:** a line `v1`, member lines `TYPE NAME`, a line `v2`, member lines `TYPE NAME`, until the input
ends.

**Output:**
- For every v1 member, in v1 order, report a problem if there is one: `NAME: removed` if v2 has no member
  with that name; `NAME: type T1 -> T2` if its type changed; otherwise `NAME: offset A -> B` if its offset
  changed. Members with no problem print nothing.
- If `sizeof` changed: `sizeof: A -> B`.
- A final line: `ABI compatible` if nothing was reported, otherwise `ABI break`.

Members only added in v2 aren't reported on their own; they matter only through offsets and `sizeof`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
    }
    std::cout << "ABI compatible\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Member {
    std::string type, name;
    std::size_t offset = 0;
};

struct Layout {
    std::vector<Member> members;
    std::size_t size = 1;
};

const std::map<std::string, std::size_t> sizes{
    {"char", 1}, {"short", 2}, {"int", 4}, {"float", 4}, {"long", 8}, {"double", 8}, {"pointer", 8}};

void lay_out(Layout& l) {
    std::size_t offset = 0, align = 1;
    for (Member& m : l.members) {
        const std::size_t s = sizes.at(m.type);
        offset = (offset + s - 1) / s * s;
        m.offset = offset;
        offset += s;
        if (s > align) align = s;
    }
    l.size = l.members.empty() ? 1 : (offset + align - 1) / align * align;
}

int main() {
    Layout v[2];
    int current = -1;
    std::string word;
    while (std::cin >> word) {
        if (word == "v1") current = 0;
        else if (word == "v2") current = 1;
        else {
            std::string name;
            std::cin >> name;
            v[current].members.push_back({word, name});
        }
    }
    lay_out(v[0]);
    lay_out(v[1]);

    bool broken = false;
    for (const Member& old : v[0].members) {
        const Member* now = nullptr;
        for (const Member& m : v[1].members)
            if (m.name == old.name) now = &m;
        if (!now) {
            std::cout << old.name << ": removed\n";
        } else if (now->type != old.type) {
            std::cout << old.name << ": type " << old.type << " -> " << now->type << '\n';
        } else if (now->offset != old.offset) {
            std::cout << old.name << ": offset " << old.offset << " -> " << now->offset << '\n';
        } else {
            continue;
        }
        broken = true;
    }
    if (v[0].size != v[1].size) {
        std::cout << "sizeof: " << v[0].size << " -> " << v[1].size << '\n';
        broken = true;
    }
    std::cout << (broken ? "ABI break" : "ABI compatible") << '\n';
}
```

```hint
Compute both layouts with the same function (offset of each member, then `sizeof`), then look up each v1
member by name in v2.
```

```hint
Adding a member can be harmless: appending a `char` after `{ long a; int b; }` lands in the tail padding,
so no offset and not even `sizeof` changes.
```

```stdin
v1
int id
double value
v2
int id
long flags
double value
```

```expected
value: offset 8 -> 16
sizeof: 16 -> 24
ABI break
```

```stdin
v1
long a
int b
v2
long a
int b
char c
```

```expected
ABI compatible
```

```stdin
v1
char tag
int count
pointer data
v2
pointer data
long count
short extra
```

```expected hidden
tag: removed
count: type int -> long
data: offset 8 -> 0
sizeof: 16 -> 24
ABI break
```

```stdin
v1
int x
int y
v2
int y
int x
```

```expected hidden
x: offset 0 -> 4
y: offset 4 -> 0
ABI break
```

```stdin
v1
double d
char c
v2
double d
char c
char e
short s
int i
```

```expected hidden
ABI compatible
```
:::

:::exercise ODR checker {hard}
Build a tool that finds One Definition Rule problems across translation units.

**Input:** translation units until the input ends. Each is a line `tu NAME`, definition lines, and `end`.
A definition line is `KIND ENTITY BODY...`, where `BODY` is the rest of the line (compare bodies after
collapsing runs of spaces into one). `KIND` is:

| `KIND` | Meaning |
| --- | --- |
| `function`, `variable` | a non-inline definition with external linkage |
| `inline` | an inline function or variable (or a template) |
| `class` | a class definition |
| `static` | an entity with internal linkage: never conflicts with anything |

**Checks**, per entity name (ignoring `static` definitions), where *strong* means `function`/`variable`
definitions and *shared* means `inline`/`class` definitions:
1. Two or more strong definitions: `ENTITY: multiple definition (TU1, TU2, ...)`, listing the TUs of the
   strong definitions in input order. (A linker error.)
2. Otherwise, one strong definition and at least one shared one: `ENTITY: ODR violation: inline in TUa but
   not in TUb` (TUa = first TU with a shared definition, TUb = the TU with the strong one).
3. Otherwise, shared definitions whose bodies don't all match the first one:
   `ENTITY: ODR violation: definitions differ (TUa, TUb)`, TUa being the first definition's TU and TUb the
   first TU whose body differs from it.

**Output:** one line per problem, sorted by entity name, or `no ODR problems found`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "no ODR problems found\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Definition {
    std::string tu, body;
};

struct Entity {
    std::vector<Definition> strong, shared;
};

int main() {
    std::map<std::string, Entity> entities;
    std::string tu, line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "tu") {
            in >> tu;
            continue;
        }
        if (kind == "end") continue;
        std::string name, word, body;
        in >> name;
        while (in >> word) body += (body.empty() ? "" : " ") + word;   // collapses whitespace
        if (kind == "static") continue;
        Entity& e = entities[name];
        if (kind == "function" || kind == "variable") e.strong.push_back({tu, body});
        else e.shared.push_back({tu, body});
    }

    bool any = false;
    for (const auto& [name, e] : entities) {
        if (e.strong.size() >= 2) {
            std::cout << name << ": multiple definition (";
            for (std::size_t i = 0; i < e.strong.size(); ++i) std::cout << (i ? ", " : "") << e.strong[i].tu;
            std::cout << ")\n";
            any = true;
        } else if (e.strong.size() == 1 && !e.shared.empty()) {
            std::cout << name << ": ODR violation: inline in " << e.shared.front().tu << " but not in "
                      << e.strong.front().tu << '\n';
            any = true;
        } else {
            for (const Definition& d : e.shared) {
                if (d.body != e.shared.front().body) {
                    std::cout << name << ": ODR violation: definitions differ (" << e.shared.front().tu << ", "
                              << d.tu << ")\n";
                    any = true;
                    break;
                }
            }
        }
    }
    if (!any) std::cout << "no ODR problems found\n";
}
```

```hint
Group definitions by entity name in a `std::map` (sorted output for free), keeping two lists per entity:
strong definitions and shared ones, each with its TU and normalized body.
```

```hint
Normalize a body by reading it word by word with `>>` and joining with single spaces.
```

```hint
The three checks are exclusive: once an entity has a multiple-definition error, don't also report its
differing inline bodies.
```

```stdin
tu main.cpp
class Point { int x; int y; };
inline square int square(int x) { return x * x; }
function main int main() { }
end
tu geo.cpp
class Point { int x;   int y; };
inline square int square(int x) { return x * x; }
function area double area(double r) { return r * r; }
end
```

```expected
no ODR problems found
```

```stdin
tu a.cpp
class Config { int verbosity; };
function init void init() { }
static helper void helper() { }
variable counter int counter = 0;
end
tu b.cpp
class Config { int verbosity; double scale; };
function init void init() { log(); }
static helper int helper;
inline clamp double clamp(double x) { return x; }
end
tu c.cpp
function init void init() { }
variable counter int counter;
function clamp double clamp(double x) { return std::clamp(x, 0.0, 1.0); }
inline clamp double clamp(double x) { return x; }
end
```

```expected hidden
Config: ODR violation: definitions differ (a.cpp, b.cpp)
clamp: ODR violation: inline in b.cpp but not in c.cpp
counter: multiple definition (a.cpp, c.cpp)
init: multiple definition (a.cpp, b.cpp, c.cpp)
```

```stdin
tu x.cpp
inline f int f() { return 1; }
end
tu y.cpp
inline f int f() { return 1; }
end
tu z.cpp
inline f int f() { return 2; }
static g int g;
end
tu w.cpp
static g int g = 1;
end
```

```expected
f: ODR violation: definitions differ (x.cpp, z.cpp)
```
:::
