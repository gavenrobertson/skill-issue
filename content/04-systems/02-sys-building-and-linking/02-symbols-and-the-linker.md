---
title: Symbols, the Linker and Name Mangling
summary: How the linker stitches object files together: reading nm output, strong and weak symbols, the exact meaning of "undefined reference" and "multiple definition", how C++ encodes overloads and namespaces into symbol names, demangling, and extern "C".
---

## What the linker does

The linker takes object files and libraries and produces one executable. It does two jobs:

1. **Symbol resolution:** match every *undefined* symbol (a name some object uses) with exactly one
   *definition* (an object that provides it).
2. **Relocation:** lay out all sections in memory, assign every symbol its final address, and patch every
   place that refers to a symbol (the relocations) with that address.

Both start from the **symbol tables** in the object files, which you can read with `nm`.

## Reading `nm`

```console
$ nm -C app.o
0000000000000000 T add(int, int)
0000000000000018 T add(double, double)
0000000000000000 D counter
0000000000000000 B zeros
0000000000000004 d hidden
0000000000000000 r answer
00000000000000f2 t helper()
0000000000000000 W inl(int)
0000000000000000 W int twice<int>(int)
                 U ext
0000000000000085 T c_add
```

| Letter | Meaning | Typical source |
| --- | --- | --- |
| `T` / `t` | defined in `.text` (code) | a function |
| `D` / `d` | defined in `.data` | `int counter = 1;` |
| `B` / `b` | defined in `.bss` | `int zeros;` |
| `R` / `r` | defined in `.rodata` | read-only data |
| `W` | weak definition | inline functions, template instantiations |
| `u` / `V` | unique global / weak object | GCC marks inline variables, `static` locals of inline functions and static data members of templates `u` (one copy per program, even across shared libraries) |
| `U` | **undefined**: used here, defined elsewhere | `extern int ext;` that is used, a call to another TU's function |

**Uppercase means global** (external linkage, visible to other objects); **lowercase means local**
(internal linkage: `static`, anonymous namespaces, `const` globals). The linker never matches a local
symbol from one object with a reference in another, which is precisely what internal linkage means.
`nm -C` demangles names; without it you see the raw `_Z...` forms. `nm -u` lists only undefined symbols,
and `nm -D` shows a shared library's dynamic symbols.

## The two classic link errors

**Undefined reference:** some object needs a symbol that no object or library defines.

```console
$ g++ main.o -o app
/usr/bin/ld: main.o: in function `main':
main.cpp:(.text+0x1e): undefined reference to `add(int, int)'
collect2: error: ld returned 1 exit status
```

Usual causes: forgot to compile or link the `.cpp` that defines it; the declaration and definition differ
(`int add(int, int)` declared, `long add(int, int)` or `add(long, long)` defined: a different symbol);
a function declared in a class but never defined; a template defined in a `.cpp` instead of the header;
linking libraries in the wrong order (next lesson); or C/C++ mangling mismatches (below).

**Multiple definition:** two objects both define the same strong symbol.

```console
$ g++ a.o b.o -o app
/usr/bin/ld: b.o:(.bss+0x0): multiple definition of `config'; a.o:(.bss+0x0): first defined here
```

Usual cause: a non-`inline` function or variable *defined* in a header included by several `.cpp` files.

## Strong and weak symbols

Some definitions are *expected* to appear in many objects: every TU that uses `inline int square(int)` or
`std::vector<int>::push_back` gets its own compiled copy. The compiler emits these as **weak** symbols
(`W`, and `u` for such variables) in "COMDAT" sections, and the linker's rule is:

- several **strong** definitions of one name: error;
- one strong and any number of weak: the strong one wins, the weak ones are discarded;
- only weak definitions: the linker keeps one (in practice, the first it sees) and discards the rest.

It doesn't compare the copies. If two TUs disagree about an inline function's body, the linker silently
picks one: an ODR violation (see the ODR lesson). You can also make a symbol weak explicitly with GCC's
`__attribute__((weak))`, which libraries use for overridable hooks.

## Name mangling

C++ allows several functions named `add` (overloading), functions with the same name in different
namespaces and classes, templates, and so on. The linker only understands flat names. So the compiler
**mangles** each function's full signature into a unique symbol name. GCC and Clang on Linux use the
**Itanium C++ ABI** scheme:

```text
_Z  3add  ii                      add(int, int)
│   │     └ parameter types: i = int, i = int
│   └ the name, prefixed by its length
└ "this is a mangled C++ name"

_ZN 3geo 6detail 4area E PKc j Rs     geo::detail::area(char const*, unsigned int, short&)
│   └── nested name ──────┘ │  │ └ Rs  = reference to short
│                           │  └ j    = unsigned int
N...E = qualified name      └ PKc  = pointer to const char
```

| Code | Type | Code | Type |
| --- | --- | --- | --- |
| `v` | `void` (no parameters) | `j` | `unsigned int` |
| `b` | `bool` | `l` / `m` | `long` / `unsigned long` |
| `c` | `char` | `x` / `y` | `long long` / `unsigned long long` |
| `a` / `h` | `signed char` / `unsigned char` | `f` / `d` / `e` | `float` / `double` / `long double` |
| `s` / `t` | `short` / `unsigned short` | `P` / `R` / `O` | pointer / lvalue ref / rvalue ref to what follows |
| `i` | `int` | `K` | `const` applied to what follows |

The return type is not part of a normal function's mangled name (that's why you can't overload on
return type alone), but member functions add their qualifiers: `void W::m(int) const` is `_ZNK1W1mEi`.
To keep names short, repeated compound types are replaced by back-references: `f(const char*, const char*)`
is `_Z1fPKcS0_`, where `S0_` means "the second type seen so far" (the challenges build that).

### Demangling

`c++filt` turns mangled names back into readable ones, and GCC exposes the same demangler at run time
through `abi::__cxa_demangle` in `<cxxabi.h>`:

```cpp run
#include <cstdlib>
#include <cxxabi.h>
#include <iostream>
#include <string>
#include <typeinfo>

std::string demangle(const char* mangled) {
    int status = 0;
    char* raw = abi::__cxa_demangle(mangled, nullptr, nullptr, &status);
    if (status != 0) return std::string("(not a mangled name: ") + mangled + ")";
    std::string result = raw;
    std::free(raw);                 // __cxa_demangle allocates with malloc
    return result;
}

namespace geo { struct Point { int x, y; }; }

int main() {
    for (const char* s : {"_Z3addii", "_Z3adddd", "_ZN3geo6detail4areaEPKcjRs", "_ZNK1W1mEi",
                          "_Z1fPKcS0_", "_Z5twiceIiET_S0_", "main"}) {
        std::cout << s << " -> " << demangle(s) << '\n';
    }
    // typeid(T).name() returns the mangled *type* name on GCC (without the _Z prefix)
    std::cout << typeid(geo::Point).name() << " -> " << demangle(typeid(geo::Point).name()) << '\n';
    std::cout << typeid(const char*).name() << ' ' << typeid(unsigned long).name() << '\n';
}
```

```output
_Z3addii -> add(int, int)
_Z3adddd -> add(double, double)
_ZN3geo6detail4areaEPKcjRs -> geo::detail::area(char const*, unsigned int, short&)
_ZNK1W1mEi -> W::m(int) const
_Z1fPKcS0_ -> f(char const*, char const*)
_Z5twiceIiET_S0_ -> int twice<int>(int)
main -> (not a mangled name: main)
N3geo5PointE -> geo::Point
PKc m
```

Exception messages, `typeid` and crash backtraces use mangled names, so a demangle helper like this is a
standard part of any systems toolbox.

## `extern "C"`: turning mangling off

C has no overloading, so C compilers use the plain function name as the symbol. To call C code from C++
(or to let C, Python's `ctypes`, `dlsym` and friends call C++ code), declare the functions with **C
language linkage**:

```cpp
// mathlib.h: usable from both C and C++
#ifdef __cplusplus
extern "C" {
#endif

int c_add(int a, int b);        // symbol: c_add (not _Z5c_addii)
double c_mean(const double* values, int n);

#ifdef __cplusplus
}
#endif
```

Rules worth knowing:

- An `extern "C"` function can't be overloaded (there's only one name), but its *body* can use any C++.
- Never let C++ exceptions propagate out of an `extern "C"` function called from C: C callers have no way
  to handle them. Catch everything at the boundary and return an error code.
- `extern "C"` affects linkage, not the calling convention: on x86-64 Linux both use System V.
- The C standard library headers you include via `<cstdio>` etc. already contain these blocks. That's why
  `printf` shows up as plain `printf` in `nm`.

The most common symptom of a missing `extern "C"`: linking against a C library fails with
``undefined reference to `c_add(int, int)'``. The demangled form with parameter types is the giveaway:
your code looked for the mangled C++ name, but the library defines plain `c_add`.

```cpp compile-error
extern "C" int area(int w, int h);
extern "C" double area(double w, double h);   // error: conflicting declaration of C function

int main() {}
```

## Common mistakes

- **Declaration and definition that don't quite match** (`const` on a pointer parameter, `long` vs `int`):
  they mangle differently, and you get an undefined reference that "can't be right".
- **Calling C code without `extern "C"`**, or wrapping a C++ header's *overloads* in `extern "C"`.
- **Ignoring lowercase in `nm`.** A `t` symbol is internal; another object can't link to it.
- **Assuming the linker checks types.** It only matches names. If two TUs declare `extern int x;` and
  `extern double x;` differently, nothing catches it (that's what headers are for).

:::quiz
`nm` on an object file shows `U _Z4sqrtd` and `0000000000000040 t _Z6squarei`. Which statements are
true? (select all that apply)

- [x] The object calls `sqrt(double)` and expects another object or library to define it
- [x] `square(int)` is defined in this object with internal linkage
- [ ] Another object file can call this object's `square(int)`
- [ ] `_Z4sqrtd` returns a `double`

`U` is undefined; lowercase `t` is a local text symbol, invisible to other objects. The trailing `d` is the
**parameter** type; return types aren't encoded in ordinary function names.
:::

:::quiz
What does `_ZN5audio5mixer6volumeEf` demangle to?

- [ ] `audio::mixer(float)::volume`
- [x] `audio::mixer::volume(float)`
- [ ] `float audio::mixer::volume()`

`N...E` holds the qualified name, each part length-prefixed: `5audio`, `5mixer`, `6volume`. After `E`
comes the parameter list: `f` = `float`.
:::

:::exercise Mangle simple functions {easy}
Produce Itanium-ABI symbol names for free functions in the global namespace.

**Input:** one function per line until the input ends: `NAME T1 T2 ...` with zero or more parameter types
from `bool`, `char`, `short`, `int`, `long`, `float`, `double`, `unsigned` (meaning `unsigned int`).
**Output:** one mangled name per line: `_Z`, the length of `NAME`, `NAME`, then one code per parameter
(`b c s i l f d j`), or `v` if there are no parameters.

Example: `add int int` → `_Z3addii`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string name;
        in >> name;
        std::cout << "_Z" << name << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>

int main() {
    const std::map<std::string, char> codes{
        {"bool", 'b'}, {"char", 'c'}, {"short", 's'}, {"int", 'i'},
        {"long", 'l'}, {"float", 'f'}, {"double", 'd'}, {"unsigned", 'j'}};
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string name;
        if (!(in >> name)) continue;
        std::string mangled = "_Z" + std::to_string(name.size()) + name;
        std::string type;
        bool any = false;
        while (in >> type) {
            mangled += codes.at(type);
            any = true;
        }
        if (!any) mangled += 'v';
        std::cout << mangled << '\n';
    }
}
```

```hint
The length prefix is the number of characters of the name: `std::to_string(name.size())`.
```

```stdin
add int int
add double double
main
```

```expected
_Z3addii
_Z3adddd
_Z4mainv
```

```stdin
checksum long unsigned
f bool short float
x
```

```expected hidden
_Z8checksumlj
_Z1fbsf
_Z1xv
```
:::

:::exercise Mangle qualified names and pointers {medium}
Extend the mangler to namespaces, pointers and references.

**Input:** one declaration per line until the input ends, written like C++: `NAME(PARAMS)` where `NAME`
may be qualified (`geo::detail::area`) and `PARAMS` is a comma-separated list (possibly empty). Each
parameter is: an optional `const `, a base type, then zero or more `*`, and optionally a final `&` or `&&`.

Base types: `void` (only as the base of a pointer), `bool`, `char`, `signed char`, `unsigned char`,
`short`, `unsigned short`, `int`, `unsigned` / `unsigned int`, `long`, `unsigned long`, `long long`,
`unsigned long long`, `float`, `double`, `long double`.

**Mangling:**
- Name: unqualified `f` is `1f`; qualified `a::b::f` is `N1a1b1fE`.
- A parameter is built from the outside in: `&` → `R`, `&&` → `O`, each `*` → `P`, then `K` if it has
  `const`, then the base code (table in the lesson, plus `v` for `void`). So `const char*` is `PKc`,
  `const int&` is `RKi`, `char**` is `PPc`, `const double*&` is `RPKd`.
- No parameters: `v`.

Tests never repeat a pointer or reference type (or use one as part of another), so no `S_` substitutions
are needed. Builtin types may repeat freely.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << "_Z" << line << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

std::string trim(const std::string& s) {
    auto b = s.find_first_not_of(' ');
    if (b == std::string::npos) return "";
    return s.substr(b, s.find_last_not_of(' ') - b + 1);
}

std::vector<std::string> split(const std::string& s, const std::string& sep) {
    std::vector<std::string> parts;
    std::size_t start = 0, pos;
    while ((pos = s.find(sep, start)) != std::string::npos) {
        parts.push_back(s.substr(start, pos - start));
        start = pos + sep.size();
    }
    parts.push_back(s.substr(start));
    return parts;
}

const std::map<std::string, std::string> builtin{
    {"void", "v"}, {"bool", "b"}, {"char", "c"}, {"signed char", "a"}, {"unsigned char", "h"},
    {"short", "s"}, {"unsigned short", "t"}, {"int", "i"}, {"unsigned", "j"}, {"unsigned int", "j"},
    {"long", "l"}, {"unsigned long", "m"}, {"long long", "x"}, {"unsigned long long", "y"},
    {"float", "f"}, {"double", "d"}, {"long double", "e"}};

std::string mangle_param(std::string p) {
    std::string ref;
    if (p.ends_with("&&")) { ref = "O"; p.resize(p.size() - 2); }
    else if (p.ends_with("&")) { ref = "R"; p.resize(p.size() - 1); }
    std::string pointers;
    while (!p.empty() && (p.back() == '*' || p.back() == ' ')) {
        if (p.back() == '*') pointers += 'P';
        p.pop_back();
    }
    std::string konst;
    if (p.rfind("const ", 0) == 0) { konst = "K"; p = p.substr(6); }
    return ref + pointers + konst + builtin.at(trim(p));
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        if (trim(line).empty()) continue;
        const auto open = line.find('('), close = line.rfind(')');
        const std::vector<std::string> parts = split(trim(line.substr(0, open)), "::");

        std::string mangled = "_Z";
        if (parts.size() > 1) mangled += 'N';
        for (const std::string& part : parts) mangled += std::to_string(part.size()) + part;
        if (parts.size() > 1) mangled += 'E';

        const std::string params = trim(line.substr(open + 1, close - open - 1));
        if (params.empty()) mangled += 'v';
        else
            for (const std::string& p : split(params, ",")) mangled += mangle_param(trim(p));
        std::cout << mangled << '\n';
    }
}
```

```hint
Split the line at `(` and the last `)`. Split the name at `::` and the parameters at `,`, trimming spaces.
```

```hint
Peel each parameter from the right: first a trailing `&&` or `&`, then the `*`s, then a leading `const `.
What's left is the base type. Emit the codes in the order reference, pointers, const, base.
```

```stdin
add(int, int)
geo::detail::area(const char*, unsigned, short&)
reset()
```

```expected
_Z3addii
_ZN3geo6detail4areaEPKcjRs
_Z5resetv
```

```stdin
io::write(const void*, unsigned long)
take(double&&)
argv(char**, int)
config::load(const double*&, long double, signed char)
a::b::c::deep(unsigned long long, bool)
```

```expected hidden
_ZN2io5writeEPKvm
_Z4takeOd
_Z4argvPPci
_ZN6config4loadERPKdea
_ZN1a1b1c4deepEyb
```

```stdin
cmp(const unsigned char*, int, long long)
ns::none()
```

```expected hidden
_Z3cmpPKhix
_ZN2ns4noneEv
```
:::

:::exercise Resolve the symbols {hard}
Implement a linker's symbol resolution pass.

**Input:** object files until the input ends. Each is a line `object NAME`, then lines `def SYM` (a strong
definition), `weak SYM` (a weak definition) or `ref SYM` (an undefined reference: the object uses `SYM`),
then `end`.

**Rules:**
- Two or more strong definitions of the same symbol are an error. For each strong definition after the
  first, report `multiple definition of 'SYM': OBJ2 (first defined in OBJ1)`.
- A strong definition beats any number of weak ones. With only weak definitions, the **first** one (in input
  order) wins.
- A reference to a symbol that has no definition at all is an error: `OBJ: undefined reference to 'SYM'`,
  reported once per object and symbol even if that object references it several times.

**Output:** first all multiple-definition errors, in the order the duplicate definitions appear in the input;
then all undefined-reference errors, in the order the references appear. If there was any error, finish
with `collect2: error: ld returned 1 exit status`. Otherwise print every defined symbol in alphabetical
order as `SYM -> OBJ (strong)` or `SYM -> OBJ (weak)`, then `link ok`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word, object;
    while (std::cin >> word) {
    }
    std::cout << "link ok\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <utility>
#include <vector>

struct Resolution {
    std::string object;
    bool strong = false;
};

int main() {
    std::map<std::string, Resolution> symbols;                   // sorted: handy for the final table
    std::vector<std::pair<std::string, std::string>> refs;       // (object, symbol) in input order
    std::vector<std::string> errors;

    std::string word, object;
    while (std::cin >> word) {
        if (word == "object") {
            std::cin >> object;
        } else if (word == "end") {
            object.clear();
        } else {
            std::string sym;
            std::cin >> sym;
            if (word == "ref") {
                refs.emplace_back(object, sym);
                continue;
            }
            const bool strong = word == "def";
            auto it = symbols.find(sym);
            if (it == symbols.end()) {
                symbols[sym] = Resolution{object, strong};
            } else if (strong && it->second.strong) {
                errors.push_back("multiple definition of '" + sym + "': " + object + " (first defined in " +
                                 it->second.object + ")");
            } else if (strong) {
                it->second = Resolution{object, true};     // strong beats weak
            }                                              // weak after anything: ignored
        }
    }

    std::set<std::pair<std::string, std::string>> reported;
    for (const auto& [obj, sym] : refs) {
        if (!symbols.contains(sym) && reported.insert({obj, sym}).second)
            errors.push_back(obj + ": undefined reference to '" + sym + "'");
    }

    if (!errors.empty()) {
        for (const std::string& e : errors) std::cout << e << '\n';
        std::cout << "collect2: error: ld returned 1 exit status\n";
        return 0;
    }
    for (const auto& [sym, r] : symbols)
        std::cout << sym << " -> " << r.object << (r.strong ? " (strong)" : " (weak)") << '\n';
    std::cout << "link ok\n";
}
```

```hint
You can't know whether a reference is undefined until every object has been read. Collect definitions in a
map while reading, store the references in a list, and check them at the end.
```

```hint
Report multiple definitions immediately while reading (that gives input order), but report undefined
references afterwards, after all of them.
```

```hint
A later **weak** definition never replaces anything, and a strong definition after a weak one replaces it
without an error.
```

```stdin
object main.o
ref add
ref calls
def main
end
object math.o
def add
def calls
weak _Z3inli
end
object util.o
weak _Z3inli
ref add
end
```

```expected
_Z3inli -> math.o (weak)
add -> math.o (strong)
calls -> math.o (strong)
main -> main.o (strong)
link ok
```

```stdin
object a.o
def config
ref helper
ref helper
ref log
end
object b.o
def config
weak helper2
ref log
end
object c.o
def config
end
```

```expected
multiple definition of 'config': b.o (first defined in a.o)
multiple definition of 'config': c.o (first defined in a.o)
a.o: undefined reference to 'helper'
a.o: undefined reference to 'log'
b.o: undefined reference to 'log'
collect2: error: ld returned 1 exit status
```

```stdin
object x.o
weak f
weak g
end
object y.o
def f
weak g
ref g
ref f
end
```

```expected hidden
f -> y.o (strong)
g -> x.o (weak)
link ok
```

```stdin
object empty.o
end
```

```expected hidden
link ok
```

```stdin
object m.o
ref puts
weak puts
def main
end
```

```expected hidden
main -> m.o (strong)
puts -> m.o (weak)
link ok
```
:::
