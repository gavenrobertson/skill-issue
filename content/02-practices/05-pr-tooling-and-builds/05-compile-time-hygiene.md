---
title: Compile-Time Hygiene
summary: Keeping a growing C++ codebase fast to build - why headers dominate build times, include what you use, forward declarations and exactly when they are enough, pimpl to stop rebuild cascades, precompiled headers, unity builds, ccache, and how to find out where the time goes.
---

In a large C++ project, the build is often slower than the tests. A 10-minute incremental build after a
one-line change kills iteration speed, and it's almost always self-inflicted: **headers**. Each `#include`
pastes a file into every translation unit that includes it, directly or indirectly. A header included by
800 `.cpp` files is parsed 800 times per full build, and **any change to it rebuilds all 800**.

Two numbers matter:

- **Full build time**: total work, dominated by how much header text each TU parses.
- **Incremental build time**: how many TUs a typical change touches, dominated by the **include graph**.

## See where the time goes

Before optimizing anything, measure:

```console
$ g++ -H -c src/session.cpp -o /dev/null 2>&1 | head        # GCC: print the include tree, one dot per level
. /src/session.h
.. /usr/include/c++/13/string
... /usr/include/c++/13/bits/requires_hosted.h
...
$ g++ -E src/session.cpp | wc -l                               # lines after preprocessing
184213
$ clang++ -ftime-trace -c src/session.cpp                     # Clang: writes session.json for chrome://tracing
```

A 30-line `.cpp` file that preprocesses to 180,000 lines is normal for code that includes `<iostream>`,
`<regex>` or Boost. Tools like ClangBuildAnalyzer aggregate `-ftime-trace` output across a whole build and
list the most expensive headers and template instantiations.

## Include what you use

**Include what you use** (IWYU) means: every file directly includes the headers that declare the names it
uses, and nothing else.

```cpp
// session.cpp
#include "session.h"       // which happens to include <string> and <vector>
// uses std::string, std::vector, std::map
#include <map>
```

This compiles, but `session.cpp` relies on `session.h` including `<string>` and `<vector>` for it. When
someone cleans up `session.h`, `session.cpp` breaks. Worse, unused includes cost build time and create
false dependencies: every file that includes `<map>` without using it is rebuilt when nothing changed for
it. The fix is mechanical, and tools do it:

- the `include-what-you-use` tool (`iwyu_tool.py -p build`) suggests additions and removals,
- clang-tidy's `misc-include-cleaner` check reports unused and missing includes,
- clangd shows unused includes in the editor.

## Forward declarations

You don't need a class's definition to talk **about** it, only to use its **contents** or its **size**.
A **forward declaration** `class Engine;` introduces the name as an *incomplete type*:

```cpp
// car.h
#pragma once
#include <memory>

class Engine;                              // no #include "engine.h"
class Driver;

class Car {
public:
    explicit Car(std::unique_ptr<Engine> engine);
    ~Car();                                // defined in car.cpp, where Engine is complete
    void assign(Driver& driver);           // references to incomplete types: fine
    Engine* engine() const;                // pointers too
    Driver by_name(const char* name);      // even by value, in a *declaration*
private:
    std::unique_ptr<Engine> engine_;       // OK as long as ~Car() is defined where Engine is complete
    Driver* driver_ = nullptr;
};
```

| Use of `T` | Incomplete type OK? |
| --- | --- |
| pointer or reference to `T` (members, parameters, locals) | yes |
| `T` as a parameter or return type in a function **declaration** | yes |
| `friend class T;` | yes |
| `std::unique_ptr<T>` member | yes, if the owner's destructor is defined where `T` is complete |
| `T` as a data member by value | **no** (the compiler needs its size) |
| `T` as a base class | **no** |
| calling a member function, accessing a member | **no** |
| `sizeof(T)`, `new T`, `delete p`, pointer arithmetic on `T*` | **no** |
| a function **definition** that takes or returns `T` by value | **no** |

```cpp compile-error
struct Engine;               // forward declaration

struct Car {
    Engine engine;           // error: field 'engine' has incomplete type 'Engine'
};

int main() {}
```

The standard library provides `<iosfwd>` with forward declarations of `std::ostream`, `std::istream` and
friends, so a header that only declares `std::ostream& operator<<(std::ostream&, const Point&)` doesn't
need `<ostream>`. Don't forward-declare other `std::` names yourself: it's undefined behavior.

## Pimpl: a compile firewall

When a class's **private members** change, every file that includes its header recompiles, even though
nothing they can use has changed. The **pimpl** idiom ("pointer to implementation") moves the private
members into a struct defined only in the `.cpp` file. The header then has nothing to change:

```cpp run
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include <vector>

// ---------- widget.h: the only thing users include ----------
class Widget {
public:
    explicit Widget(std::string name);
    ~Widget();                                   // must be defined where Impl is complete
    Widget(Widget&&) noexcept;
    Widget& operator=(Widget&&) noexcept;

    void add(int value);
    std::string summary() const;

private:
    struct Impl;                                 // incomplete here
    std::unique_ptr<Impl> impl_;
};

// ---------- widget.cpp: free to change without rebuilding users ----------
struct Widget::Impl {
    std::string name;
    std::vector<int> values;
};

Widget::Widget(std::string name) : impl_(std::make_unique<Impl>()) { impl_->name = std::move(name); }
Widget::~Widget() = default;
Widget::Widget(Widget&&) noexcept = default;
Widget& Widget::operator=(Widget&&) noexcept = default;

void Widget::add(int value) { impl_->values.push_back(value); }

std::string Widget::summary() const {
    int total = 0;
    for (int v : impl_->values) total += v;
    return impl_->name + ": " + std::to_string(impl_->values.size()) + " values, total " + std::to_string(total);
}

// ---------- main.cpp ----------
int main() {
    Widget w("sensor");
    w.add(3);
    w.add(4);
    Widget moved = std::move(w);
    std::cout << moved.summary() << '\n';
}
```

```output
sensor: 2 values, total 7
```

Costs: one heap allocation per object, an extra indirection on every access, and the special members
must be written out. Use it for classes with heavy private dependencies (a header full of third-party
includes) or for stable library interfaces (the "ABI" lesson in the Systems track shows the binary
compatibility side). Don't pimpl small value types.

## Precompiled headers

A **precompiled header** (PCH) parses a set of stable, expensive headers once and reuses the parsed state in
every TU:

```cmake
target_precompile_headers(chat-server PRIVATE
    <string> <vector> <unordered_map> <memory>
    <fmt/format.h>
)
```

Put only **stable** headers in a PCH (standard library, third-party). If one of your own frequently-edited
headers is in it, every edit rebuilds the PCH and everything that uses it.

## Unity builds and ccache

- **Unity (jumbo) builds** concatenate several `.cpp` files into one TU, so shared headers are parsed once
  per batch: `set(CMAKE_UNITY_BUILD ON)`. They can break code that relies on file-local names
  (`static` functions or anonymous-namespace names that collide across files), so enable it early, not on a
  legacy codebase the night before a release.
- **ccache** caches compiler outputs keyed by the preprocessed input and flags, so rebuilding an unchanged
  file (after `git checkout` back and forth, or in CI) is nearly free:
  `cmake -B build -DCMAKE_CXX_COMPILER_LAUNCHER=ccache`. It only hits if builds are deterministic (no
  `__DATE__`; see lesson 2).

Two more: `extern template class std::vector<Widget>;` in a header (with one explicit instantiation in a
`.cpp`) stops every TU from instantiating the same template, and C++20 **modules** (`import std;` in
C++23) eventually replace textual inclusion altogether, but toolchain support is still uneven, so most
codebases you'll meet use headers.

## Common mistakes

- "It compiles" as a test for includes: transitive includes make missing ones invisible until they break.
- Forward-declaring a class and then calling its members in the same header (put those calls in the `.cpp`).
- Inline function bodies in headers that pull in heavy dependencies "for performance", without measuring.
- `using namespace` and macros in headers: they leak into every includer.
- A "common.h" that includes everything and is included everywhere: any change rebuilds the world.

:::quiz
`gadget.h` declares `class Gadget { Battery* battery_; Screen screen_; };` and forward-declares both
`Battery` and `Screen`. What happens?

- [ ] It compiles: both are forward-declared
- [x] It fails to compile: `screen_` is stored by value, so `Screen` must be complete
- [ ] It fails to compile: `battery_` needs `Battery`'s definition
- [ ] It compiles, but using `Gadget` is undefined behavior

A pointer member only needs the name. A by-value member needs the type's size and layout, so `gadget.h` must
include `screen.h` (or store the screen behind a pointer).
:::

:::quiz
A change to a **private** data member of `class Parser` in `parser.h` triggers a rebuild of 300 files. Which
change helps most for future edits of `Parser`'s internals?

- [ ] Making the member `public`
- [ ] Adding `parser.h` to the precompiled header
- [x] Moving the private members into a pimpl struct defined in `parser.cpp`
- [ ] Marking the member `mutable`

With pimpl, the header only contains a pointer to an incomplete `Impl`, so changes to the implementation
only recompile `parser.cpp`. A PCH containing a frequently-edited header makes things worse.
:::

:::exercise Is a forward declaration enough? {easy}
Answer the question code reviewers ask about every new `#include`.

**Input:** one usage kind per line, until the end of input:

| Kind | Meaning |
| --- | --- |
| `pointer-member` | `T* p;` as a data member |
| `reference-param` | `void f(const T&);` |
| `by-value-param-declaration` | `void f(T);` declared (not defined) |
| `return-by-value-declaration` | `T make();` declared (not defined) |
| `friend` | `friend class T;` |
| `value-member` | `T t;` as a data member |
| `base-class` | `class D : public T` |
| `member-call` | `p->run();` |
| `sizeof` | `sizeof(T)` |
| `new-expression` | `new T` |
| `by-value-param-definition` | `void f(T t) { ... }` defined |

**Output:** for each line, `KIND: forward declaration` if a forward declaration of `T` is enough,
`KIND: full definition` if the definition of `T` is needed, or `KIND: unknown` for any other word.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
        std::cout << kind << ": full definition\n";
    }
}
```

```cpp solution
#include <iostream>
#include <set>
#include <string>

int main() {
    const std::set<std::string> enough{
        "pointer-member", "reference-param", "by-value-param-declaration", "return-by-value-declaration", "friend",
    };
    const std::set<std::string> needsDefinition{
        "value-member", "base-class", "member-call", "sizeof", "new-expression", "by-value-param-definition",
    };
    std::string kind;
    while (std::cin >> kind) {
        std::cout << kind << ": ";
        if (enough.count(kind)) std::cout << "forward declaration\n";
        else if (needsDefinition.count(kind)) std::cout << "full definition\n";
        else std::cout << "unknown\n";
    }
}
```

```hint
Ask for each one: does the compiler need to know `T`'s **size or members** at this point? Declarations of
functions don't generate code, so they never need the size; definitions and data members do.
```

```stdin
pointer-member
value-member
reference-param
base-class
```

```expected
pointer-member: forward declaration
value-member: full definition
reference-param: forward declaration
base-class: full definition
```

```stdin
by-value-param-declaration
by-value-param-definition
return-by-value-declaration
sizeof
member-call
friend
new-expression
```

```expected
by-value-param-declaration: forward declaration
by-value-param-definition: full definition
return-by-value-declaration: forward declaration
sizeof: full definition
member-call: full definition
friend: forward declaration
new-expression: full definition
```

```stdin
lambda-capture
pointer-member
```

```expected hidden
lambda-capture: unknown
pointer-member: forward declaration
```
:::

:::exercise Which files rebuild? {medium}
Given the include graph, compute which `.cpp` files must be recompiled when a file changes.

**Input:** first the include graph, one line per file: `FILE: INC1 INC2 ...` (the files it includes
directly, possibly none). Files that only appear as includes have no line of their own. Then lines
`changed FILE`, until the end of input. Include cycles are possible (header guards make them legal).

**Rules:** a `.cpp` file (name ending in `.cpp`) must be recompiled when it is the changed file or when it
includes the changed file directly or transitively.

**Output:** for each `changed FILE`: `FILE -> ` followed by the files to recompile sorted alphabetically and
separated by spaces, or `FILE -> nothing to rebuild`.

```cpp starter
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::map<std::string, std::vector<std::string>> includedBy;   // reverse edges
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("changed ", 0) == 0) {
            std::string changed = line.substr(8);
            std::set<std::string> seen{changed};
            std::vector<std::string> stack{changed};
            while (!stack.empty()) {
                std::string file = stack.back();
                stack.pop_back();
                for (const auto& parent : includedBy[file])
                    if (seen.insert(parent).second) stack.push_back(parent);
            }
            std::cout << changed << " ->";
            bool any = false;
            for (const auto& f : seen) {
                if (f.size() >= 4 && f.compare(f.size() - 4, 4, ".cpp") == 0) {
                    std::cout << ' ' << f;
                    any = true;
                }
            }
            if (!any) std::cout << " nothing to rebuild";
            std::cout << '\n';
            continue;
        }
        std::size_t colon = line.find(':');
        if (colon == std::string::npos) continue;
        std::string file = line.substr(0, colon);
        std::istringstream in(line.substr(colon + 1));
        std::string inc;
        while (in >> inc) includedBy[inc].push_back(file);
    }
}
```

```hint
Store the graph **reversed**: for each file, who includes it. Then the rebuild set is everything
reachable from the changed file in the reversed graph, which a depth-first search with a `seen` set
finds (the set also protects you from cycles).
```

```stdin
main.cpp: app.h util.h
app.cpp: app.h
app.h: config.h <string>
util.cpp: util.h
util.h:
changed config.h
changed util.h
changed app.cpp
changed <vector>
```

```expected
config.h -> app.cpp main.cpp
util.h -> main.cpp util.cpp
app.cpp -> app.cpp
<vector> -> nothing to rebuild
```

```stdin
a.h: b.h
b.h: a.h c.h
x.cpp: a.h
y.cpp: c.h
z.cpp: d.h
changed c.h
changed a.h
changed d.h
```

```expected
c.h -> x.cpp y.cpp
a.h -> x.cpp
d.h -> z.cpp
```

```stdin
lone.cpp:
common.h: platform.h
net.cpp: common.h
db.cpp: common.h net.h
net.h: common.h
changed platform.h
changed lone.cpp
changed net.h
```

```expected hidden
platform.h -> db.cpp net.cpp
lone.cpp -> lone.cpp
net.h -> db.cpp
```
:::

:::exercise Include what you use {medium}
Write the core of an include-what-you-use checker.

**Input:** lines until the end of input:

| Line | Meaning |
| --- | --- |
| `header H SYM1 SYM2 ...` | header `H` declares these symbols (each symbol is declared by one header) |
| `file F` | starts the description of file `F` |
| `includes H1 H2 ...` | the headers `F` includes directly (optional, at most once per file) |
| `uses S1 S2 ...` | the symbols `F` uses (optional, at most once per file) |

All `header` lines come first. Header names are written exactly as in the `#include`, e.g. `<vector>` or
`"log.h"`.

**Output:** for each file, in input order:
1. `F: add H` for each header that declares a used symbol but isn't included (sorted by header name),
2. `F: remove H` for each included header that declares none of the used symbols (sorted),
3. `F: unknown S` for each used symbol that no header declares (sorted),
4. or `F: ok` if none of the above applies.

```cpp starter
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct FileInfo {
    std::string name;
    std::set<std::string> includes;
    std::set<std::string> uses;
};

int main() {
    std::map<std::string, std::string> declaredIn;    // symbol -> header
    std::vector<FileInfo> files;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, word;
        if (!(in >> cmd)) continue;
        if (cmd == "header") {
            std::string header;
            in >> header;
            while (in >> word) declaredIn[word] = header;
        } else if (cmd == "file") {
            files.push_back({});
            in >> files.back().name;
        } else if (cmd == "includes") {
            while (in >> word) files.back().includes.insert(word);
        } else if (cmd == "uses") {
            while (in >> word) files.back().uses.insert(word);
        }
    }

    for (const auto& f : files) {
        std::set<std::string> needed, unknown;
        for (const auto& sym : f.uses) {
            auto it = declaredIn.find(sym);
            if (it == declaredIn.end()) unknown.insert(sym);
            else needed.insert(it->second);
        }
        bool clean = true;
        for (const auto& h : needed)
            if (!f.includes.count(h)) { std::cout << f.name << ": add " << h << '\n'; clean = false; }
        for (const auto& h : f.includes)
            if (!needed.count(h)) { std::cout << f.name << ": remove " << h << '\n'; clean = false; }
        for (const auto& s : unknown) { std::cout << f.name << ": unknown " << s << '\n'; clean = false; }
        if (clean) std::cout << f.name << ": ok\n";
    }
}
```

```hint
Build a map from symbol to header. For a file, the **needed** headers are the set of headers of its used
symbols. Then "add" is `needed - includes` and "remove" is `includes - needed`, and `std::set` keeps both
sorted.
```

```stdin
header <vector> std::vector
header <string> std::string std::to_string
header <map> std::map
header "log.h" log_info log_error
file main.cpp
includes <vector> "log.h" <map>
uses std::vector std::string log_info
file util.cpp
includes <string>
uses std::string std::to_string
```

```expected
main.cpp: add <string>
main.cpp: remove <map>
util.cpp: ok
```

```stdin
header <memory> std::unique_ptr std::make_unique
header "engine.h" Engine
file car.cpp
uses std::make_unique Engine Wheel
file empty.cpp
file noisy.cpp
includes "engine.h" <memory>
```

```expected
car.cpp: add "engine.h"
car.cpp: add <memory>
car.cpp: unknown Wheel
empty.cpp: ok
noisy.cpp: remove "engine.h"
noisy.cpp: remove <memory>
```

```stdin
header <cstdint> std::uint32_t
header <span> std::span
file codec.cpp
includes <span> <cstdint>
uses std::span std::uint32_t
file other.cpp
includes <span>
uses std::uint32_t
```

```expected hidden
codec.cpp: ok
other.cpp: add <cstdint>
other.cpp: remove <span>
```
:::
