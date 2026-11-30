---
title: Translation Units and Object Files
summary: The four stages that turn .cpp files into an executable, what a translation unit really is, declarations versus definitions, linkage, how headers work (and why include guards exist), and what is inside an object file.
---

## From source to executable

`g++ main.cpp -o app` looks like one step, but it runs four separate programs:

```text
 main.cpp ──preprocess──▶ main.ii ──compile──▶ main.s ──assemble──▶ main.o ──┐
 math.cpp ──preprocess──▶ math.ii ──compile──▶ math.s ──assemble──▶ math.o ──┼──link──▶ app
                                                       libstdc++, libc ────┘
```

| Stage | Tool | Input → output | Stop here with |
| --- | --- | --- | --- |
| Preprocess | `cpp` (inside `g++`) | `.cpp` → `.ii`: `#include` pasted in, macros expanded, `#if` resolved | `g++ -E main.cpp` |
| Compile | `cc1plus` | `.ii` → `.s`: C++ to assembly; all the type checking and optimization | `g++ -S main.cpp` |
| Assemble | `as` | `.s` → `.o`: machine code plus a symbol table | `g++ -c main.cpp` |
| Link | `ld` (via `collect2`) | all `.o` files + libraries → executable | (the default) |

`g++ -v` shows each command it runs, and `-save-temps` keeps the intermediate files. The crucial point is
that **each `.cpp` file is compiled completely independently**. While compiling `main.cpp`, the compiler
knows nothing about `math.cpp`. Only the linker sees the whole program.

## Translation units

What the compiler proper actually sees is a **translation unit** (TU): one source file *after*
preprocessing, with every `#include` replaced by the contents of that file, recursively. `#include` is
pure text pasting; there's nothing smarter about it. That's why a single `#include <iostream>` turns a
5-line file into roughly 30,000 lines of `.ii`, all of which is parsed again for every TU that includes it
(C++20 **modules** exist to fix exactly this).

A typical two-file program (shown as plain fences, because the in-browser IDE compiles a single file):

```cpp
// math.h: the interface. Declarations only.
#pragma once
int add(int a, int b);     // declaration: "add exists somewhere"
extern int calls;          // declaration of a variable defined elsewhere
```

```cpp
// math.cpp: the implementation
#include "math.h"
int calls = 0;                                    // definition
int add(int a, int b) { ++calls; return a + b; }  // definition
```

```cpp
// main.cpp
#include <cstdio>
#include "math.h"
int main() {
    int sum = add(2, 3);
    std::printf("%d %d\n", sum, calls);
}
```

```console
$ g++ -c main.cpp          # -> main.o   (compiles fine: add is declared)
$ g++ -c math.cpp          # -> math.o
$ g++ main.o math.o -o app # link
$ ./app
5 1
```

Change `math.cpp` and you only recompile `math.cpp` and relink. This **separate compilation** is what
makes large projects buildable at all, and it's also why the linker exists.

## Declarations and definitions

A **declaration** introduces a name and its type: enough to *use* it. A **definition** is the
declaration that actually creates the thing: allocates the variable's storage, provides the function's
body, or spells out the class's members.

| Code | Kind |
| --- | --- |
| `int add(int, int);` | function declaration |
| `int add(int a, int b) { return a + b; }` | function definition |
| `extern int calls;` | variable declaration |
| `int calls;` or `int calls = 0;` | variable definition (even without an initializer!) |
| `extern int calls = 0;` | variable definition (an initializer makes it one) |
| `struct Point;` | class declaration (an *incomplete type*: you can use `Point*` but not `sizeof(Point)`) |
| `struct Point { int x, y; };` | class definition |
| `using Id = int;` / `typedef int Id;` | declaration (an alias; never a definition) |

You may declare something as often as you like, but (with the exceptions in the ODR lesson) define it
**once**. Headers hold declarations so every TU can use a function, while exactly one `.cpp` holds its
definition.

## Linkage: can other TUs see this name?

Every name at namespace scope has a **linkage**:

- **External linkage:** the name refers to the same entity in every TU. Ordinary functions and
  non-`const` globals have it. Their names go into the object file's symbol table for the linker.
- **Internal linkage:** the name is private to its TU; another TU can have its own entity with the same
  name. You get it with `static`, with an **anonymous namespace**, and, a C++ peculiarity, automatically
  for namespace-scope `const` and `constexpr` variables that aren't `extern` or `inline`.
- **No linkage:** locals, which aren't visible outside their scope at all.

```cpp run
#include <iostream>

namespace {                       // anonymous namespace: everything inside has internal linkage
int helper_calls = 0;
int helper(int x) { ++helper_calls; return x * 2; }
}

static int legacy_helper(int x) { return x + 1; }   // static: also internal (the older spelling)

const int max_items = 10;         // const at namespace scope: internal linkage in C++ (external in C!)
const char* const greeting = "hi";      // the pointer itself is const: internal
const char* banner = "welcome";   // pointer to const, but the pointer is NOT const: external linkage

extern int shared_counter;        // a declaration...
int shared_counter = 5;           // ...and the definition, in the same TU this time

int main() {
    std::cout << helper(legacy_helper(max_items)) << ' ' << helper_calls << '\n';
    std::cout << greeting << ' ' << banner << ' ' << shared_counter << '\n';
}
```

```output
22 1
hi welcome 5
```

> **Tip:** Give every helper that isn't part of a file's interface internal linkage (put it in an
> anonymous namespace). It avoids accidental clashes with another TU's helper of the same name, and it
> lets the compiler inline or delete it freely, because it knows no other TU can call it.

## Headers and include guards

Because `#include` pastes text, a header included twice in one TU (say `a.h` and `b.h` both include
`point.h`) would define `struct Point` twice: a compile error. Every header therefore protects itself:

```cpp
// point.h: classic include guard
#ifndef GEO_POINT_H
#define GEO_POINT_H
struct Point { int x, y; };
#endif
```

```cpp
// point.h: the non-standard but universally supported alternative
#pragma once
struct Point { int x, y; };
```

The guard macro must be unique across the whole project (two headers with the same guard silently hide
each other); `#pragma once` avoids that by identifying the file itself. Guards prevent double inclusion
**within one TU**. They do nothing across TUs, which is fine for class definitions (each TU needs its own
copy of the definition) and a problem for function and variable definitions in headers, as you'll see in
the ODR lesson.

What belongs in a header: declarations, class definitions, `inline` functions and variables, templates,
`constexpr` things. What doesn't: non-inline function bodies and non-inline variable definitions (those
cause "multiple definition" link errors as soon as two TUs include the header), and
`using namespace std;` (it leaks into every includer).

## The preprocessor's other tricks

```cpp run
#include <iostream>

#define SQUARE(x) ((x) * (x))           // function-like macro: always parenthesize
#define BAD_SQUARE(x) x * x
#define STRINGIFY(x) #x                 // # turns an argument into a string literal
#define CONCAT(a, b) a##b               // ## pastes two tokens into one

#ifndef VERBOSE
#define VERBOSE 0                       // a default that `g++ -DVERBOSE=1` would override
#endif

int main() {
    int CONCAT(my, var) = 7;            // declares `myvar`
    std::cout << SQUARE(myvar + 1) << ' ' << BAD_SQUARE(myvar + 1) << '\n';   // 64 vs 7+1*7+1 = 15
    std::cout << STRINGIFY(1 + 2 == 3) << '\n';
#if VERBOSE
    std::cout << "verbose mode\n";
#else
    std::cout << "quiet mode\n";
#endif
}
```

```output
64 15
1 + 2 == 3
quiet mode
```

Macros don't respect scopes or types, which is why modern C++ replaces them with `constexpr`, `inline`
functions and templates wherever possible. They remain essential for include guards, conditional
compilation (`#if defined(__linux__)`, `#ifdef NDEBUG`) and a few things like `assert` that need the
caller's source location.

## Inside an object file

On Linux, `.o` files use the **ELF** format (Executable and Linkable Format). An object file contains:

- **sections**: `.text` (machine code), `.data`, `.bss`, `.rodata`, plus debug info and exception tables;
- a **symbol table**: every name this TU *defines* (with its section and offset) and every name it
  *uses* but doesn't define (undefined symbols);
- **relocations**: "at offset 0x1e in `.text`, patch in the address of `_Z3addii`", because the
  compiler didn't know where `add` would end up.

```console
$ nm main.o
                 U _Z3addii
                 U calls
0000000000000000 T main
                 U printf
$ nm math.o
0000000000000000 T _Z3addii
0000000000000000 B calls
$ objdump -dr -M intel main.o
  ...
  1d:   call   22 <main+0x22>
                1e: R_X86_64_PLT32   _Z3addii-0x4
```

The `call` instruction's target is a placeholder (all zeros), with a relocation telling the linker to
fill it in. `U` means undefined here, `T` defined in `.text`, `B` defined in `.bss`; the next lesson reads
these in detail (and explains why `add` is called `_Z3addii`).

## Common mistakes

- **Defining a function or global in a header** without `inline`: links fine with one TU, fails with
  "multiple definition" as soon as a second TU includes it.
- **`int x;` in a header** thinking it's a declaration. It's a definition; the declaration is `extern int x;`.
- **Forgetting the include guard**, or copy-pasting a header and keeping the old guard name.
- **Relying on transitive includes**: using `std::string` because some other header happened to include
  `<string>`. It breaks when that header changes. Include what you use.
- **Expecting `const` globals to be shared**: each TU gets its own copy (internal linkage). Use
  `inline constexpr` (C++17) for a single shared constant.

:::quiz
Which of these lines, at namespace scope, are **definitions**? (select all that apply)

- [x] `int counter;`
- [ ] `extern int counter;`
- [x] `extern int limit = 3;`
- [ ] `struct Node;`
- [ ] `double area(double r);`

`int counter;` allocates storage (it's zero-initialized), so it's a definition. An `extern` declaration
with an initializer is also a definition. `struct Node;` is a forward declaration and `area` has no body.
:::

:::quiz
`main.cpp` calls `int helper();`, which is declared in a header but defined nowhere. What happens with
`g++ -c main.cpp`?

- [x] It compiles successfully; the error appears only when linking
- [ ] Compile error: `helper` was not defined
- [ ] It compiles and links, and crashes at run time

The compiler only needs the declaration to generate the call. It records an undefined symbol and a
relocation. The linker then fails with "undefined reference to `helper()'".
:::

:::exercise Declaration or definition? {easy}
Classify namespace-scope C++ statements with these rules (a simplified but faithful version of the real
ones), applied in order:

1. Starts with `using ` or `typedef ` → `declaration`.
2. Starts with `extern ` → `definition` if it contains `=` or `{`, otherwise `declaration`.
3. Contains `{` → `definition` (function bodies, class bodies, brace initializers).
4. Starts with `struct `, `class `, `union ` or `enum ` → `declaration`.
5. Contains `(` but no `=` → `declaration` (a function prototype).
6. Otherwise → `definition` (a variable).

**Input:** one statement per line until the input ends. **Output:** one line per statement:
`declaration` or `definition`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << "declaration\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>

bool starts_with(const std::string& s, const std::string& prefix) { return s.rfind(prefix, 0) == 0; }
bool contains(const std::string& s, char c) { return s.find(c) != std::string::npos; }

const char* classify(const std::string& s) {
    if (starts_with(s, "using ") || starts_with(s, "typedef ")) return "declaration";
    if (starts_with(s, "extern ")) return contains(s, '=') || contains(s, '{') ? "definition" : "declaration";
    if (contains(s, '{')) return "definition";
    for (const char* kw : {"struct ", "class ", "union ", "enum "})
        if (starts_with(s, kw)) return "declaration";
    if (contains(s, '(') && !contains(s, '=')) return "declaration";
    return "definition";
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        std::cout << classify(line) << '\n';
    }
}
```

```hint
`s.rfind(prefix, 0) == 0` is the classic "starts with" test (C++20 also has `s.starts_with(prefix)`).
```

```hint
The order of the rules matters: `extern int x{1};` must be decided by rule 2, and `int (*fp)(int) = nullptr;`
contains `(` but also `=`, so it's a variable definition.
```

```stdin
int add(int a, int b);
int add(int a, int b) { return a + b; }
extern int calls;
int calls;
struct Point;
struct Point { int x, y; };
```

```expected
declaration
definition
declaration
definition
declaration
definition
```

```stdin
extern int limit = 3;
extern int x{1};
using Id = int;
typedef unsigned long size;
int (*fp)(int) = nullptr;
enum class Color : int;
enum class Mode { on, off };
static const double pi = 3.14159;
extern "C" int c_function(int);
```

```expected hidden
definition
definition
declaration
declaration
definition
declaration
definition
definition
declaration
```
:::

:::exercise Which linkage? {medium}
Work out the linkage of namespace-scope names.

**Input:** lines until the input ends, each one of:
- `namespace NAME {` or `namespace {` (anonymous), opening a namespace;
- `}`, closing the innermost open namespace;
- a declaration ending in `;` or `}`. Its **name** is the identifier just before the first `(`, `=`, `[`,
  `{` or `;`. It's a **function** if that character is `(` (and no `=` comes before it), otherwise a variable.

**Rules:** a name has **internal** linkage if any of these hold, otherwise **external**:
- it is inside an anonymous namespace (at any depth);
- the declaration starts with `static`;
- it is a variable whose declaration has no `extern` and no `inline` and the variable **itself** is
  constant: it is declared `constexpr`, or it contains `const` and either there is no `*` or a `const`
  appears after the last `*` (so `const char* p` is a non-const pointer to const chars, but
  `const char* const p` and `int* const p` are const).

**Output:** one line per declaration, `QUALIFIED: internal` or `QUALIFIED: external`, where `QUALIFIED`
is the name prefixed by the enclosing namespaces, `A::B::name`, using `(anonymous namespace)` for anonymous
ones.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> namespaces;
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

std::string trim(const std::string& s) {
    auto b = s.find_first_not_of(" \t");
    if (b == std::string::npos) return "";
    auto e = s.find_last_not_of(" \t");
    return s.substr(b, e - b + 1);
}

bool has_word(const std::string& s, const std::string& w) {
    std::istringstream in(s);
    std::string tok;
    while (in >> tok) {
        if (tok == w) return true;
    }
    return false;
}

int main() {
    std::vector<std::string> namespaces;        // "" = anonymous
    std::string raw;
    while (std::getline(std::cin, raw)) {
        const std::string line = trim(raw);
        if (line.empty()) continue;
        if (line == "}") {
            if (!namespaces.empty()) namespaces.pop_back();
            continue;
        }
        if (line.rfind("namespace", 0) == 0) {
            std::istringstream in(line);
            std::string kw, name;
            in >> kw >> name;
            namespaces.push_back(name == "{" ? "" : name);
            continue;
        }

        const auto stop = line.find_first_of("(=[{;");
        const bool function = stop != std::string::npos && line[stop] == '(';
        const std::string head = trim(line.substr(0, stop));
        const auto name_begin = head.find_last_of(" *&") + 1;   // npos + 1 == 0
        const std::string name = trim(head.substr(name_begin));

        bool internal = false;
        std::string qualified;
        for (const std::string& ns : namespaces) {
            if (ns.empty()) internal = true;
            qualified += (ns.empty() ? "(anonymous namespace)" : ns) + "::";
        }
        qualified += name;

        if (line.rfind("static ", 0) == 0) internal = true;
        if (!function && !has_word(head, "extern") && !has_word(head, "inline")) {
            bool constant = has_word(head, "constexpr");
            const auto star = head.find_last_of('*');
            if (star == std::string::npos) constant = constant || has_word(head, "const");
            else constant = constant || has_word(head.substr(star + 1), "const");
            internal = internal || constant;
        }
        std::cout << qualified << ": " << (internal ? "internal" : "external") << '\n';
    }
}
```

```hint
Keep a stack (`std::vector<std::string>`) of open namespaces, with an empty string for an anonymous
one. `}` on its own pops.
```

```hint
To find the name, cut the line at the first of `(=[{;` (`find_first_of`), then take the last word of
what's left (after the last space, `*` or `&`).
```

```hint
For the constness test, split the part before the name at the **last** `*`: only a `const` to the right
of it applies to the variable itself.
```

```stdin
int counter = 0;
static int hidden = 1;
const int limit = 10;
int add(int a, int b);
namespace {
int helper(int x) { return x; }
}
```

```expected
counter: external
hidden: internal
limit: internal
add: external
(anonymous namespace)::helper: internal
```

```stdin
namespace app {
namespace detail {
const char* banner = "hi";
const char* const title = "t";
int* const slot = nullptr;
extern const int shared;
inline const int version = 3;
}
constexpr const char* name = "app";
static void log(const char* msg);
}
```

```expected hidden
app::detail::banner: external
app::detail::title: internal
app::detail::slot: internal
app::detail::shared: external
app::detail::version: external
app::name: internal
app::log: internal
```

```stdin
namespace outer {
namespace {
namespace inner {
double ratio = 0.5;
}
}
void run();
}
const double table[4] = {1, 2, 3, 4};
```

```expected hidden
outer::(anonymous namespace)::inner::ratio: internal
outer::run: external
table: internal
```
:::

:::exercise Include guards and cycles {hard}
Write a tiny preprocessor that expands `#include` directives, honors `#pragma once` and classic include
guards, and detects runaway recursive includes.

**Input:** one or more files, each written as a line `file NAME`, its lines, and a line `end`. The first
file is the one being compiled.

**Directives** (a line whose first non-space character is `#`; directive lines are never copied to the output):

| Directive | Meaning |
| --- | --- |
| `#include "X"` | replaced by the processed contents of file `X` |
| `#pragma once` | after this file has been processed once, later `#include`s of it produce nothing |
| `#define M` (possibly followed by a value) | defines macro `M` |
| `#ifndef M` / `#ifdef M` | the lines up to the matching `#endif` are kept only if `M` is undefined / defined |
| `#endif` | ends the innermost `#ifndef`/`#ifdef` |

Directives inside a skipped region are ignored, except that nested `#ifndef`/`#ifdef`/`#endif` must still be
matched up. Macros stay defined for the rest of the translation unit, across files. All other lines are
copied to the output unchanged.

**Errors** (print only the error line, no other output, and stop):
- `#include` of a file that wasn't given: `F:L: fatal error: X: No such file or directory`, where `F` is the
  including file and `L` the line number of the directive in it (the file's first line is 1);
- an `#include` that would nest deeper than 16 levels (the main file is depth 0, files it includes are
  depth 1, ...): `F:L: error: #include nested depth exceeds 16`.

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::map<std::string, std::vector<std::string>> files;
    std::string first;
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

struct Preprocessor {
    std::map<std::string, std::vector<std::string>> files;
    std::set<std::string> macros;
    std::set<std::string> once;          // files that said #pragma once
    std::vector<std::string> output;
    std::string error;

    // returns false after an error
    bool process(const std::string& name, int depth) {
        if (once.contains(name)) return true;
        const std::vector<std::string>& lines = files.at(name);
        std::vector<bool> keep_stack;    // one entry per open #ifdef/#ifndef: is that region kept?
        auto active = [&] {
            for (bool k : keep_stack)
                if (!k) return false;
            return true;
        };
        for (std::size_t i = 0; i < lines.size(); ++i) {
            std::istringstream in(lines[i]);
            std::string first;
            in >> first;
            if (first.empty() || first[0] != '#') {
                if (active()) output.push_back(lines[i]);
                continue;
            }
            std::string arg;
            in >> arg;
            if (first == "#ifndef" || first == "#ifdef") {
                bool defined = macros.contains(arg);
                keep_stack.push_back(first == "#ifdef" ? defined : !defined);
            } else if (first == "#endif") {
                if (!keep_stack.empty()) keep_stack.pop_back();
            } else if (!active()) {
                continue;
            } else if (first == "#define") {
                macros.insert(arg);
            } else if (first == "#pragma" && arg == "once") {
                once.insert(name);
            } else if (first == "#include") {
                const std::string target = arg.substr(1, arg.size() - 2);    // strip the quotes
                const std::string where = name + ":" + std::to_string(i + 1) + ": ";
                if (!files.contains(target)) {
                    error = where + "fatal error: " + target + ": No such file or directory";
                    return false;
                }
                if (depth + 1 > 16) {
                    error = where + "error: #include nested depth exceeds 16";
                    return false;
                }
                if (!process(target, depth + 1)) return false;
            }
        }
        return true;
    }
};

int main() {
    Preprocessor pp;
    std::string first_file, current, line;
    while (std::getline(std::cin, line)) {
        if (current.empty()) {
            if (line.rfind("file ", 0) == 0) {
                current = line.substr(5);
                pp.files[current];
                if (first_file.empty()) first_file = current;
            }
        } else if (line == "end") {
            current.clear();
        } else {
            pp.files[current].push_back(line);
        }
    }
    if (first_file.empty()) return 0;
    if (pp.process(first_file, 0)) {
        for (const std::string& l : pp.output) std::cout << l << '\n';
    } else {
        std::cout << pp.error << '\n';
    }
}
```

```hint
Write a recursive `process(file, depth)` that appends to a shared output vector. Collect output in memory
so that you can print just the error message if something fails halfway.
```

```hint
For conditionals keep a stack of booleans, one per open `#ifdef`/`#ifndef`; a line is active only if every
entry is `true`. Push and pop even inside skipped regions, so the `#endif`s match up.
```

```hint
`#pragma once` is recorded when the directive is *processed*, so the first inclusion still produces the
file's contents. A cycle between two files without guards recurses until the depth limit.
```

```stdin
file main.cpp
#include "point.h"
#include "shape.h"
int main() {}
end
file point.h
#ifndef POINT_H
#define POINT_H
struct Point { int x, y; };
#endif
end
file shape.h
#pragma once
#include "point.h"
struct Shape { Point origin; };
end
```

```expected
struct Point { int x, y; };
struct Shape { Point origin; };
int main() {}
```

```stdin
file app.cpp
#include "config.h"
#include "config.h"
#include "missing.h"
end
file config.h
#pragma once
int config;
end
```

```expected
app.cpp:3: fatal error: missing.h: No such file or directory
```

```stdin
file a.cpp
// start
#include "b.h"
end
file b.h
#include "c.h"
int b;
end
file c.h
#include "b.h"
int c;
end
```

```expected hidden
c.h:1: error: #include nested depth exceeds 16
```

```stdin
file main.cpp
#define DEBUG
#ifdef DEBUG
#include "log.h"
#ifndef QUIET
int verbose;
#endif
#endif
#ifndef DEBUG
#include "nowhere.h"
#ifdef DEBUG
#endif
int unreachable;
#endif
#include "log.h"
done
end
file log.h
#ifndef LOG_H
#define LOG_H
void log();
#else
#endif
end
```

```expected hidden
void log();
int verbose;
done
```

```stdin
file solo.cpp
end
```

```expected hidden
```
:::
