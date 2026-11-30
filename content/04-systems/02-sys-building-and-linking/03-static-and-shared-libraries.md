---
title: Static and Shared Libraries
summary: Packaging object files for reuse. Archives and why link order matters, shared objects, position-independent code, the dynamic linker, sonames and rpaths, PLT/GOT lazy binding, symbol interposition, visibility, and dlopen.
---

## Two kinds of libraries

A **library** is a bundle of compiled code that many programs can link against. On Linux there are two
forms:

| | Static library (`libfoo.a`) | Shared library (`libfoo.so`) |
| --- | --- | --- |
| What it is | an archive of `.o` files | a single linked object loaded at run time |
| When code is joined | at link time: copied into the executable | at load time, by the dynamic linker |
| Executable size | bigger (contains the code) | smaller (refers to the library) |
| Update the library | relink every program | replace the `.so`; programs pick it up |
| Memory | each program has its own copy | one copy in RAM shared by all processes |
| Deployment | self-contained | the `.so` must be found at run time |
| Windows equivalent | `.lib` | `.dll` |

## Static libraries: archives

A static library is just an **archive** of object files made with `ar`:

```console
$ g++ -c vec.cpp mat.cpp            # -> vec.o mat.o
$ ar rcs libalgebra.a vec.o mat.o   # r: insert/replace, c: create, s: write a symbol index
$ ar t libalgebra.a                 # list members
vec.o
mat.o
$ g++ main.o -L. -lalgebra -o app   # -L adds a search directory, -lalgebra finds libalgebra.a
```

The linker doesn't copy the whole archive. It copies only the **members that resolve a symbol that is
currently undefined**, and it processes the command line strictly **left to right**:

1. Keep a set of undefined symbols, initially empty.
2. For each object file on the command line, add it to the program: its definitions resolve undefined
   symbols, and its references add new undefined symbols.
3. For each archive, pull in every member that defines a currently undefined symbol (repeating within
   the archive until nothing new is needed). Members that aren't needed *right now* are skipped, and the
   linker **never looks back** at an earlier archive.

That's why order matters:

```console
$ g++ -L. -lalgebra main.o -o app      # archive first: nothing is undefined yet, so nothing is pulled
/usr/bin/ld: main.o: in function `main': undefined reference to `dot(Vec const&, Vec const&)'
$ g++ main.o -L. -lalgebra -o app      # correct: users before the libraries they use
```

The rule of thumb: **objects first, then libraries, with each library before the libraries it depends
on** (`-lapp_logic -lnetwork -lcrypto`). Libraries that depend on each other circularly can be wrapped in
`-Wl,--start-group -la -lb -Wl,--end-group`, which makes the linker rescan the group until nothing changes.
`-Wl,--whole-archive` forces every member in (needed for members that only register themselves through
static constructors, which nobody references by name).

## Shared libraries

A shared library is linked like an executable, but is meant to be loaded at an address chosen at run time.
Its code must therefore be **position-independent** (`-fPIC`): instead of absolute addresses, it reaches
its data relative to the instruction pointer and reaches other modules' symbols through tables.

```console
$ g++ -fPIC -c vec.cpp mat.cpp
$ g++ -shared -Wl,-soname,libalgebra.so.1 -o libalgebra.so.1.4.2 vec.o mat.o
$ ln -s libalgebra.so.1.4.2 libalgebra.so.1      # the soname: what programs record and load
$ ln -s libalgebra.so.1 libalgebra.so            # the dev link: what -lalgebra finds at link time
$ g++ main.o -L. -lalgebra -o app
$ ./app
./app: error while loading shared libraries: libalgebra.so.1: cannot open shared object file: No such file or directory
```

The link succeeded, but the executable only records "I need `libalgebra.so.1`". At startup the **dynamic
linker** (`/lib64/ld-linux-x86-64.so.2`, itself named inside every dynamically linked executable) has to
find it, searching in this order:

1. the executable's `DT_RPATH`/`DT_RUNPATH`, set with `-Wl,-rpath,/opt/algebra/lib` (`$ORIGIN` means "the
   directory containing the executable", handy for relocatable bundles);
2. the `LD_LIBRARY_PATH` environment variable;
3. the system cache built by `ldconfig` from `/etc/ld.so.conf`;
4. the default directories `/lib` and `/usr/lib` (and their 64-bit variants).

`ldd` shows what the dynamic linker would load:

```console
$ ldd ./app
    linux-vdso.so.1 (0x00007ffd8a3f2000)
    libalgebra.so.1 => /opt/algebra/lib/libalgebra.so.1 (0x00007f0c1a200000)
    libstdc++.so.6 => /lib/x86_64-linux-gnu/libstdc++.so.6 (0x00007f0c19e00000)
    libm.so.6 => /lib/x86_64-linux-gnu/libm.so.6 (0x00007f0c1a119000)
    libgcc_s.so.1 => /lib/x86_64-linux-gnu/libgcc_s.so.1 (0x00007f0c1a0f9000)
    libc.so.6 => /lib/x86_64-linux-gnu/libc.so.6 (0x00007f0c19a00000)
    /lib64/ld-linux-x86-64.so.2 (0x00007f0c1a245000)
```

**Sonames** carry the compatibility promise: `libalgebra.so.1` means "major version 1". A bug-fix release
`1.4.3` keeps the soname, so existing programs use it automatically; an ABI-breaking release becomes
`libalgebra.so.2`, and old programs keep loading `.so.1` side by side.

> **Note:** When both `libfoo.so` and `libfoo.a` exist in the same directory, `-lfoo` picks the shared one.
> `-static` (or `-l:libfoo.a`, an exact file name) forces the archive.

## How calls into a shared library work: PLT and GOT

The executable doesn't know where `libalgebra.so` will be loaded, so a call to `dot()` can't contain its
address. Instead:

- The **GOT** (global offset table) is a table of addresses in writable data, one slot per external symbol,
  filled in by the dynamic linker.
- Each external function gets a small **PLT** (procedure linkage table) stub: `call dot@plt` jumps through
  dot's GOT slot.
- With **lazy binding**, the GOT slot initially points back into the resolver, so the first call looks the
  symbol up and patches the slot; later calls go straight through. `LD_BIND_NOW=1` (or linking with
  `-Wl,-z,now`) resolves everything at startup instead, and "full RELRO" then makes the GOT read-only, a
  common hardening setting.

The cost is one extra indirect jump per call, plus the fact that the compiler can't inline across the
library boundary.

## Symbol lookup and interposition

The dynamic linker builds a **search scope**: the executable first, then any `LD_PRELOAD` libraries, then
the shared libraries in breadth-first order of their dependencies. Every symbol reference is bound to the
**first** module in that order that defines it. Consequences:

- **Interposition:** if two libraries define `log_message`, the first one in the scope wins *for
  everybody*, including calls from inside the other library. `LD_PRELOAD=./libmymalloc.so ./app`
  replaces `malloc` in the whole program; that's how tools like heap profilers and `faketime` work.
- Because any exported function might be interposed, the compiler normally can't inline or optimize calls
  between functions *inside* a shared library either. Hiding symbols fixes that.

### Visibility

By default every non-`static` symbol in a shared library is exported. Exporting only the real API
shrinks the symbol table, speeds up loading, avoids accidental clashes, and lets the optimizer treat
internal functions as internal:

```cpp
// compile the library with -fvisibility=hidden, then mark the public API:
#define ALGEBRA_API __attribute__((visibility("default")))

ALGEBRA_API double dot(const Vec& a, const Vec& b);   // exported
double helper_norm(const Vec& v);                     // hidden: not callable from outside the .so
```

## Loading libraries at run time: `dlopen`

Plugins are shared libraries opened explicitly by the program. (Shown as a plain fence: the in-browser
sandbox doesn't allow loading libraries.)

```cpp
#include <dlfcn.h>      // link with -ldl on older glibc

using PluginInit = int (*)(const char* config);

int load_plugin(const char* path) {
    void* handle = dlopen(path, RTLD_NOW | RTLD_LOCAL);
    if (!handle) {
        std::fprintf(stderr, "dlopen: %s\n", dlerror());
        return -1;
    }
    // the plugin exports this with extern "C", so its symbol name is exactly "plugin_init"
    auto init = reinterpret_cast<PluginInit>(dlsym(handle, "plugin_init"));
    if (!init) {
        std::fprintf(stderr, "dlsym: %s\n", dlerror());
        dlclose(handle);
        return -1;
    }
    int result = init("verbose=1");
    // keep the handle open while any code or object from the plugin is still in use!
    return result;
}
```

`extern "C"` is what makes `dlsym` practical: you look symbols up by name, and mangled names are both
ugly and compiler-specific. Closing a library while objects with vtables from it are still alive, or while
another thread is running its code, crashes in spectacular ways.

## Choosing

- **Static** for self-contained tools, maximum startup speed, and code you want the optimizer to see
  whole (with LTO). Fully static glibc programs are discouraged (DNS lookups and locales still load
  shared pieces); static linking of your *own* libraries is common and painless.
- **Shared** for system libraries, plugins, large libraries used by many programs, and anything that must
  be patched (security fixes) without rebuilding every user.

## Common mistakes

- **Libraries before objects** on the command line, or dependent libraries in the wrong order.
- **Forgetting `-fPIC`** for code going into a `.so`: ``relocation R_X86_64_32 against `.rodata' can not be
  used when making a shared object; recompile with -fPIC``.
- **"Works on my machine"**: the program found the `.so` through your `LD_LIBRARY_PATH`. Use an rpath or
  install to a standard location.
- **Breaking the ABI without bumping the soname**: old programs load the new library and crash.
- **Two copies of a library** (one static inside a `.so`, one shared): two copies of every global, two
  allocators, and singletons that aren't single.

:::quiz
`main.o` calls `parse()`, defined in `libparse.a`, which calls `tokenize()`, defined in `liblex.a`. Which
command lines link successfully? (select all that apply)

- [x] `g++ main.o -lparse -llex`
- [ ] `g++ main.o -llex -lparse`
- [ ] `g++ -lparse -llex main.o`
- [x] `g++ main.o -Wl,--start-group -llex -lparse -Wl,--end-group`

Each archive only supplies symbols that are undefined when the linker reaches it. `liblex` must come after
`libparse`, which must come after `main.o`, unless a group makes the linker rescan.
:::

:::quiz
Both `libA.so` and `libB.so` define `void log_message(const char*)`. The program is linked with
`-lA -lB`, and code inside `libB.so` calls `log_message`. Which definition runs (default visibility,
no special flags)?

- [x] `libA.so`'s, because it comes first in the search scope
- [ ] `libB.so`'s, because a library always calls its own functions
- [ ] Neither: the program fails to load with a duplicate symbol error

Dynamic symbol lookup binds each reference to the first definition in the search scope, even references
from inside `libB.so`. That's interposition; `-fvisibility=hidden` or `-Bsymbolic` would make `libB` use
its own copy.
:::

:::exercise Find the library {easy}
Simulate how `ld` finds the files for `-l` options.

**Input:** `n`, then `n` lines with the absolute paths of files that exist. Then one line with the linker's
arguments, separated by spaces: `-LDIR` (a search directory; ignore a trailing `/`), `-lNAME`, `-l:FILE`
(an exact file name) and `-static`.

**Search:** for each `-l` option in order, try the `-L` directories in command-line order (all of them,
wherever they appear on the line), then `/usr/local/lib`, then `/usr/lib`. In each directory try
`libNAME.so`, then `libNAME.a`; with `-static` anywhere on the line, only `libNAME.a`. For `-l:FILE`, look
for exactly `FILE` (even with `-static`). The first existing file wins.

**Output:** one line per `-l` option: `-lNAME -> PATH` (or `-l:FILE -> PATH`), or `cannot find -lNAME`
(or `cannot find -l:FILE`).

```cpp starter
#include <iostream>
#include <set>
#include <sstream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::set<std::string> files;
    for (int i = 0; i < n; ++i) {
        std::string path;
        std::cin >> path;
        files.insert(path);
    }
    std::string arg;
    while (std::cin >> arg) {
        if (arg.rfind("-l", 0) == 0) std::cout << "cannot find " << arg << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <set>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::set<std::string> files;
    for (int i = 0; i < n; ++i) {
        std::string path;
        std::cin >> path;
        files.insert(path);
    }
    std::vector<std::string> dirs, libs;
    bool is_static = false;
    std::string arg;
    while (std::cin >> arg) {
        if (arg == "-static") {
            is_static = true;
        } else if (arg.rfind("-L", 0) == 0) {
            std::string dir = arg.substr(2);
            if (dir.size() > 1 && dir.back() == '/') dir.pop_back();
            dirs.push_back(dir);
        } else if (arg.rfind("-l", 0) == 0) {
            libs.push_back(arg);
        }
    }
    dirs.push_back("/usr/local/lib");
    dirs.push_back("/usr/lib");

    for (const std::string& lib : libs) {
        std::vector<std::string> candidates;
        if (lib.rfind("-l:", 0) == 0) {
            candidates.push_back(lib.substr(3));
        } else {
            const std::string name = lib.substr(2);
            if (!is_static) candidates.push_back("lib" + name + ".so");
            candidates.push_back("lib" + name + ".a");
        }
        std::string found;
        for (const std::string& dir : dirs) {
            for (const std::string& c : candidates) {
                if (files.contains(dir + "/" + c)) {
                    found = dir + "/" + c;
                    break;
                }
            }
            if (!found.empty()) break;
        }
        if (found.empty()) std::cout << "cannot find " << lib << '\n';
        else std::cout << lib << " -> " << found << '\n';
    }
}
```

```hint
Collect all `-L` directories and the `-static` flag first, then resolve the `-l` options: the directory
loop is the **outer** loop and the `.so`/`.a` choice the inner one, so a `.a` in an earlier directory beats
a `.so` in a later one.
```

```stdin
4
/usr/lib/libm.so
/usr/lib/libm.a
/home/me/build/libalgebra.a
/usr/local/lib/libz.so
-L/home/me/build -lalgebra -lm -lz -lpng
```

```expected
-lalgebra -> /home/me/build/libalgebra.a
-lm -> /usr/lib/libm.so
-lz -> /usr/local/lib/libz.so
cannot find -lpng
```

```stdin
5
/opt/a/libfoo.a
/opt/b/libfoo.so
/usr/lib/libbar.so
/opt/b/libspecial.so.1
/usr/lib/libc.a
-lfoo -L/opt/a/ -L/opt/b -lbar -l:libspecial.so.1 -static -lc
```

```expected hidden
-lfoo -> /opt/a/libfoo.a
cannot find -lbar
-l:libspecial.so.1 -> /opt/b/libspecial.so.1
-lc -> /usr/lib/libc.a
```

```stdin
1
/usr/lib/libx.so
-static -lx -l:libx.so
```

```expected hidden
cannot find -lx
-l:libx.so -> /usr/lib/libx.so
```
:::

:::exercise Who provides the symbol? {medium}
Simulate the dynamic linker's symbol lookup, including `LD_PRELOAD` interposition.

**Input:**
- modules, each a line `module NAME`, optionally a line `needs A B ...` (its shared library dependencies),
  a line `defines S1 S2 ...` (possibly with no symbols), and `end`. The **first** module is the executable.
- a line `preload` followed by zero or more module names (the `LD_PRELOAD` list);
- then lines `lookup SYM` until the input ends.

**Load order:** breadth-first. Start a queue with the executable followed by the preloaded modules in
order. Repeatedly take the first module from the queue, append it to the load order, and add each of its
`needs` that is not already loaded or queued to the back of the queue. If a needed (or preloaded) module
wasn't defined in the input, print `error while loading shared libraries: NAME: cannot open shared object
file` and stop.

**Output:** first `load order: M1 M2 ...`, then for each lookup `SYM -> MODULE` (the first module in load
order that defines it) or `SYM: undefined symbol`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
    }
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Module {
    std::vector<std::string> needs;
    std::set<std::string> defines;
};

std::vector<std::string> words(const std::string& line) {
    std::istringstream in(line);
    std::vector<std::string> out;
    std::string w;
    while (in >> w) out.push_back(w);
    return out;
}

int main() {
    std::map<std::string, Module> modules;
    std::string executable, current, line;
    std::vector<std::string> preload, lookups;
    while (std::getline(std::cin, line)) {
        std::vector<std::string> w = words(line);
        if (w.empty()) continue;
        if (w[0] == "module") {
            current = w[1];
            modules[current];
            if (executable.empty()) executable = current;
        } else if (w[0] == "needs") {
            modules[current].needs.assign(w.begin() + 1, w.end());
        } else if (w[0] == "defines") {
            modules[current].defines.insert(w.begin() + 1, w.end());
        } else if (w[0] == "end") {
            current.clear();
        } else if (w[0] == "preload") {
            preload.assign(w.begin() + 1, w.end());
        } else if (w[0] == "lookup") {
            lookups.push_back(w[1]);
        }
    }

    std::deque<std::string> queue{executable};
    std::set<std::string> seen{executable};
    for (const std::string& p : preload)
        if (seen.insert(p).second) queue.push_back(p);
    std::vector<std::string> order;
    while (!queue.empty()) {
        std::string name = queue.front();
        queue.pop_front();
        auto it = modules.find(name);
        if (it == modules.end()) {
            std::cout << "error while loading shared libraries: " << name << ": cannot open shared object file\n";
            return 0;
        }
        order.push_back(name);
        for (const std::string& dep : it->second.needs)
            if (seen.insert(dep).second) queue.push_back(dep);
    }

    std::cout << "load order:";
    for (const std::string& m : order) std::cout << ' ' << m;
    std::cout << '\n';
    for (const std::string& sym : lookups) {
        std::string provider;
        for (const std::string& m : order) {
            if (modules[m].defines.contains(sym)) {
                provider = m;
                break;
            }
        }
        if (provider.empty()) std::cout << sym << ": undefined symbol\n";
        else std::cout << sym << " -> " << provider << '\n';
    }
}
```

```hint
Breadth-first search with a `std::deque` as the queue and a `std::set` of names already loaded or queued,
so that a library needed by several modules is loaded once, at its first position.
```

```hint
A symbol resolves to the first module **in load order** that defines it: that's how a preloaded library
interposes on `malloc` even though `libc` also defines it.
```

```stdin
module app
needs libgui.so libc.so
defines main
end
module libgui.so
needs libpng.so libc.so
defines draw log_message
end
module libpng.so
needs libz.so
defines png_read log_message
end
module libz.so
defines inflate
end
module libc.so
defines malloc free printf
end
preload
lookup main
lookup log_message
lookup inflate
lookup malloc
lookup strdup
```

```expected
load order: app libgui.so libc.so libpng.so libz.so
main -> app
log_message -> libgui.so
inflate -> libz.so
malloc -> libc.so
strdup: undefined symbol
```

```stdin
module app
needs libc.so
defines main
end
module libc.so
defines malloc free
end
module libtrace.so
needs libc.so
defines malloc trace_dump
end
preload libtrace.so
lookup malloc
lookup free
lookup trace_dump
```

```expected hidden
load order: app libtrace.so libc.so
malloc -> libtrace.so
free -> libc.so
trace_dump -> libtrace.so
```

```stdin
module app
needs liba.so
defines
end
module liba.so
needs libmissing.so
defines a
end
preload
lookup a
```

```expected hidden
error while loading shared libraries: libmissing.so: cannot open shared object file
```
:::
