---
title: Compiler and Linker Hardening
summary: The OpenSSF-recommended hardening flags for GCC and Clang - FORTIFY_SOURCE, stack protector, stack clash protection, CET, PIE, full RELRO, auto-var-init, library assertions - what each one stops, what it costs, and how to verify a binary actually has them.
---

Hardening flags don't fix bugs. They make the bugs you haven't found yet **harder to exploit**: an overflow
that would have given an attacker code execution instead aborts the process, a pointer they wanted to
overwrite is read-only, the address they needed is randomized. Because they apply to the whole program for
a cost of a few percent at most, they are some of the best value in security engineering.

The **OpenSSF Compiler Options Hardening Guide for C and C++** maintains the recommended set. A typical
release build on Linux with GCC 14 or Clang 18 looks like this:

```bash
g++ -std=c++20 -O2 \
    -Wall -Wextra -Wformat -Wformat=2 -Wconversion -Wimplicit-fallthrough -Werror=format-security \
    -U_FORTIFY_SOURCE -D_FORTIFY_SOURCE=3 \
    -D_GLIBCXX_ASSERTIONS \
    -fstrict-flex-arrays=3 \
    -fstack-clash-protection -fstack-protector-strong \
    -fcf-protection=full \
    -ftrivial-auto-var-init=zero \
    -fPIE -pie \
    -Wl,-z,nodlopen -Wl,-z,noexecstack -Wl,-z,relro -Wl,-z,now \
    -Wl,--as-needed -Wl,--no-copy-dt-needed-entries \
    main.cpp -o server
```

## What each flag does

**Warnings** (`-Wall -Wextra -Wformat=2 -Wconversion ...`) are the cheapest bug finders you have. Treat
`-Werror=format-security` as mandatory; consider `-Werror` in CI (not in released build scripts, where a new
compiler version adding a warning would break users' builds).

**`-D_FORTIFY_SOURCE=3`** makes glibc replace calls such as `memcpy`, `strcpy` and `sprintf` with checking
variants (`__memcpy_chk`) whenever the compiler knows the destination size, aborting on overflow. Level 3
(GCC 12+, glibc 2.34+) also uses sizes known only at run time, such as `malloc(n)` results. It **requires
optimization**: at `-O0` it silently does nothing. The `-U` first avoids a "redefined" warning on
distributions that already define it.

**`-D_GLIBCXX_ASSERTIONS`** turns on precondition checks in libstdc++: `operator[]` on `vector`, `string`,
`array` and `span` checks bounds, `front()` on an empty container aborts, and so on. The cost is small; the
benefit is that an out-of-bounds index becomes a clean crash instead of memory corruption. (libc++ users set
`-D_LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_FAST`.)

**`-fstack-protector-strong`** puts a random **canary** between local buffers and the saved return address
of functions that have arrays or take addresses of locals, and checks it before returning. A linear stack
overflow has to overwrite the canary first and is detected (`*** stack smashing detected ***`). `-strong`
is the sweet spot; `-all` protects every function at a higher cost.

**`-fstack-clash-protection`** probes the stack page by page when a function allocates a large frame or
uses `alloca`/VLAs, so the stack can't jump over the guard page into the heap.

**`-fcf-protection=full`** (x86-64) emits Intel CET instructions: **IBT** marks valid indirect-branch
targets (`endbr64`) and **shadow stacks** keep a protected copy of return addresses, which defeats
return-oriented programming on CPUs and kernels that enforce it. On AArch64, use
`-mbranch-protection=standard` (BTI and pointer authentication).

**`-ftrivial-auto-var-init=zero`** initializes local variables that you forgot to initialize. It turns
information leaks of stack garbage and use of uninitialized values into deterministic behavior.

**`-fPIE -pie`** builds a **position-independent executable**, so ASLR can load the program itself, not only
its libraries, at a random address. Without it, the attacker knows where every function and gadget in your
binary lives.

**`-Wl,-z,relro -Wl,-z,now`** gives **full RELRO**: the dynamic linker resolves all symbols at startup and
then makes the global offset table read-only, so an arbitrary write can't redirect `free` to `system`.
`relro` alone (partial RELRO) leaves the lazily bound part writable.

**`-Wl,-z,noexecstack`** marks the stack non-executable (NX), which is the default but can be lost when a
single assembly object lacks the `.note.GNU-stack` marker.

> **Pitfall:** Flags are processed **left to right and the last one wins**. A build system that appends
> `-O0` for a debug configuration or `-fno-stack-protector` from some third-party `CFLAGS` silently undoes
> your hardening. Always verify the **binary**, not the build script.

In CMake, put the flags on a target or in a toolchain file so every target gets them:

```cmake
target_compile_options(server PRIVATE -fstack-protector-strong -fstack-clash-protection -fcf-protection=full)
target_compile_definitions(server PRIVATE _FORTIFY_SOURCE=3 _GLIBCXX_ASSERTIONS)
set_target_properties(server PROPERTIES POSITION_INDEPENDENT_CODE ON)
target_link_options(server PRIVATE -pie LINKER:-z,relro LINKER:-z,now LINKER:-z,noexecstack)
```

## Auditing a build line

The simplest audit compares the flags a build uses with the recommended set. Sets make it a one-liner:

```cpp run
#include <iostream>
#include <set>
#include <sstream>
#include <string>

int main() {
    const std::set<std::string> recommended = {
        "-D_FORTIFY_SOURCE=3", "-D_GLIBCXX_ASSERTIONS", "-fstack-protector-strong",
        "-fstack-clash-protection", "-fcf-protection=full", "-pie", "-Wl,-z,relro", "-Wl,-z,now"};
    std::string command = "g++ -O2 -fstack-protector-strong -fPIE -pie -Wl,-z,relro main.cpp -o server";
    std::set<std::string> used;
    std::istringstream in(command);
    for (std::string tok; in >> tok;) used.insert(tok);
    for (const auto& flag : recommended)
        std::cout << (used.count(flag) ? "present " : "MISSING ") << flag << '\n';
}
```

```output
MISSING -D_FORTIFY_SOURCE=3
MISSING -D_GLIBCXX_ASSERTIONS
MISSING -Wl,-z,now
present -Wl,-z,relro
MISSING -fcf-protection=full
MISSING -fstack-clash-protection
present -fstack-protector-strong
present -pie
```

This exact-match audit is a start, but the pitfall above shows why it is not enough: `-fstack-protector-strong
-fno-stack-protector` contains the recommended token and still has no protection. The hard exercise below
resolves flags the way the compiler does.

## Verifying the binary

Tools such as `checksec`, `readelf` and `hardening-check` inspect the ELF file that you actually ship:

```bash
$ readelf -h server | grep Type            # DYN (Position-Independent Executable file)  -> PIE
$ readelf -l server | grep GNU_RELRO       # present                                     -> RELRO
$ readelf -d server | grep -E 'BIND_NOW|FLAGS'   # BIND_NOW or FLAGS_1 NOW              -> full RELRO
$ readelf -l server | grep -A1 GNU_STACK   # flags RW (not RWE)                          -> NX
$ readelf -s server | grep __stack_chk_fail       # canary-protected functions exist
$ readelf -s server | grep -E '__[a-z]+_chk'      # fortified calls exist
```

Run such a check in CI on every release artifact: it catches the build-system regressions that flag lists
in documentation never do.

:::quiz
A debug build uses `-O0 -D_FORTIFY_SOURCE=3`. What protection do fortified functions provide?

- [ ] full level-3 checks
- [ ] level-1 checks only
- [x] none: FORTIFY_SOURCE needs optimization to know object sizes, so it is inactive at `-O0`
- [ ] it fails to compile

glibc's fortify wrappers depend on the compiler's object-size analysis, which only runs with
optimization. (Newer glibc versions warn about this combination.)
:::

:::quiz
What does **full** RELRO add on top of partial RELRO?

- [ ] a non-executable stack
- [ ] stack canaries
- [x] all symbols are bound at startup (`-z now`), so the whole GOT can be made read-only
- [ ] address randomization of the executable

Partial RELRO protects some sections but leaves the lazily bound `.got.plt` writable. With `-z now`
binding happens at load time, and the linker can then mark everything read-only.
:::

:::exercise Checksec-style report {medium}
Summarize the protections of binaries from facts a tool like `readelf` extracted.

**Input:** blocks starting with `binary NAME`, followed by fact lines until the next `binary` line or the end:

- `type EXEC` or `type DYN`
- `phdr GNU_RELRO`
- `phdr GNU_STACK FLAGS` (e.g. `RW` or `RWE`)
- `dynamic BIND_NOW`, or `dynamic FLAGS_1 FLAG FLAG...` (e.g. `dynamic FLAGS_1 NOW PIE`)
- `symbol NAME`

**Rules:**

- RELRO: `Full` if there is a `GNU_RELRO` header and either `BIND_NOW` or a `FLAGS_1` line containing
  `NOW`; `Partial` with `GNU_RELRO` only; `None` otherwise.
- Canary: `yes` if the symbol `__stack_chk_fail` is present.
- NX: `yes` if a `GNU_STACK` header exists and its flags contain no `E`; `no` otherwise (a missing
  `GNU_STACK` header means an executable stack on many architectures).
- PIE: `yes` for `type DYN`, `no` otherwise.
- Fortify: the number of **distinct** symbols that start with `__` and end with `_chk`, not counting
  `__stack_chk_fail`.

**Output:** `NAME: RELRO=X Canary=X NX=X PIE=X Fortify=N` per binary, then `fully hardened: K of N` where
fully hardened means `Full`, `yes`, `yes`, `yes` and `Fortify` at least 1.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Binary {
    std::string name;
    bool dyn = false, relro = false, now = false, hasStack = false, execStack = false, canary = false;
    std::set<std::string> chk;
};

int main() {
    std::vector<Binary> bins;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, a, b;
        if (!(in >> kind)) continue;
        if (kind == "binary") {
            bins.push_back({});
            in >> bins.back().name;
            continue;
        }
        if (bins.empty()) continue;
        Binary& bin = bins.back();
        in >> a;
        if (kind == "type") bin.dyn = a == "DYN";
        else if (kind == "phdr" && a == "GNU_RELRO") bin.relro = true;
        else if (kind == "phdr" && a == "GNU_STACK") {
            in >> b;
            bin.hasStack = true;
            bin.execStack = b.find('E') != std::string::npos;
        } else if (kind == "dynamic" && a == "BIND_NOW") bin.now = true;
        else if (kind == "dynamic" && a == "FLAGS_1") {
            while (in >> b) if (b == "NOW") bin.now = true;
        } else if (kind == "symbol") {
            if (a == "__stack_chk_fail") bin.canary = true;
            else if (a.size() > 6 && a.rfind("__", 0) == 0 && a.compare(a.size() - 4, 4, "_chk") == 0) bin.chk.insert(a);
        }
    }
    int good = 0;
    for (const auto& b : bins) {
        std::string relro = b.relro ? (b.now ? "Full" : "Partial") : "None";
        bool nx = b.hasStack && !b.execStack;
        std::cout << b.name << ": RELRO=" << relro << " Canary=" << (b.canary ? "yes" : "no") << " NX="
                  << (nx ? "yes" : "no") << " PIE=" << (b.dyn ? "yes" : "no") << " Fortify=" << b.chk.size() << '\n';
        if (relro == "Full" && b.canary && nx && b.dyn && !b.chk.empty()) ++good;
    }
    std::cout << "fully hardened: " << good << " of " << bins.size() << '\n';
}
```

```hint
Collect the facts per binary into a struct while reading, and only decide the protections after the block
ends. A `std::set` counts distinct `_chk` symbols for you.
```

```stdin
binary server
type DYN
phdr GNU_RELRO
phdr GNU_STACK RW
dynamic FLAGS_1 NOW PIE
symbol __stack_chk_fail
symbol __memcpy_chk
symbol __sprintf_chk
symbol __memcpy_chk
binary legacy-tool
type EXEC
phdr GNU_RELRO
phdr GNU_STACK RWE
symbol strcpy
```

```expected
server: RELRO=Full Canary=yes NX=yes PIE=yes Fortify=2
legacy-tool: RELRO=Partial Canary=no NX=no PIE=no Fortify=0
fully hardened: 1 of 2
```

```stdin
binary a
type DYN
dynamic BIND_NOW
phdr GNU_STACK RW
symbol __read_chk
binary b
type DYN
phdr GNU_RELRO
dynamic BIND_NOW
symbol __stack_chk_fail
symbol __chk
symbol __fgets_chk
binary c
```

```expected hidden
a: RELRO=None Canary=no NX=yes PIE=yes Fortify=1
b: RELRO=Full Canary=yes NX=no PIE=yes Fortify=1
c: RELRO=None Canary=no NX=no PIE=no Fortify=0
fully hardened: 0 of 3
```
:::

:::exercise Effective hardening from a command line {hard}
Resolve a compiler command line the way the compiler does (left to right, last flag wins) and report
which protections are really in effect.

**Input:** one command per line, tokens separated by spaces. The first token is the compiler name.

**Settings** (defaults in brackets):

- optimization [`0`]: `-O0` `-O1` `-O2` `-O3` `-Os` `-Oz` `-Og` `-Ofast` set it to the text after `-O`; a bare
  `-O` means `1`
- fortify [off]: `-D_FORTIFY_SOURCE=N` sets `N`; `-D_FORTIFY_SOURCE` sets `1`; `-U_FORTIFY_SOURCE` sets off
- ssp [`off`]: `-fstack-protector` → `basic`, `-fstack-protector-strong` → `strong`, `-fstack-protector-all`
  → `all`, `-fno-stack-protector` → `off`
- pie [`no`]: `-pie` and `-static-pie` → `yes`; `-no-pie` and `-static` → `no`
- relro and now [both off]: linker keywords `relro`, `norelro`, `now`, `lazy`. They come from a `-z` item
  followed by the keyword item, either as two driver tokens (`-z relro`) or inside a `-Wl,` token whose
  comma-separated items are scanned in order (`-Wl,-z,relro,-z,now`). `relro=full` if relro and now,
  `partial` if relro only, `none` otherwise.
- cet [`none`]: `-fcf-protection` → `full`; `-fcf-protection=X` → `X`
- clash [`no`]: `-fstack-clash-protection` → `yes`, `-fno-stack-clash-protection` → `no`

**Output** per command, two lines:

```text
O=2 fortify=3 ssp=strong pie=yes relro=full cet=full clash=yes
missing: none
```

Print fortify as `fortify=off`, `fortify=N`, or `fortify=N(inactive)` when optimization is `0`. The
`missing:` line lists, in this order, each requirement that isn't met: `fortify` (active and `N >= 2`),
`ssp` (`strong` or `all`), `pie`, `relro` (full), `cet` (`full`), `clash`; or `none`.

```cpp starter
#include <iostream>
#include <string>

int main() {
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

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::vector<std::string> toks;
        for (std::string t; in >> t;) toks.push_back(t);
        if (toks.empty()) continue;
        std::string opt = "0", fortify = "off", ssp = "off", pie = "no", cet = "none", clash = "no";
        bool relro = false, now = false;
        auto linkerKeyword = [&](const std::string& k) {
            if (k == "relro") relro = true;
            else if (k == "norelro") relro = false;
            else if (k == "now") now = true;
            else if (k == "lazy") now = false;
        };
        for (std::size_t i = 1; i < toks.size(); ++i) {
            const std::string& t = toks[i];
            if (t == "-O") opt = "1";
            else if (t.size() > 2 && t.rfind("-O", 0) == 0) opt = t.substr(2);
            else if (t.rfind("-D_FORTIFY_SOURCE=", 0) == 0) fortify = t.substr(18);
            else if (t == "-D_FORTIFY_SOURCE") fortify = "1";
            else if (t == "-U_FORTIFY_SOURCE") fortify = "off";
            else if (t == "-fstack-protector") ssp = "basic";
            else if (t == "-fstack-protector-strong") ssp = "strong";
            else if (t == "-fstack-protector-all") ssp = "all";
            else if (t == "-fno-stack-protector") ssp = "off";
            else if (t == "-pie" || t == "-static-pie") pie = "yes";
            else if (t == "-no-pie" || t == "-static") pie = "no";
            else if (t == "-fcf-protection") cet = "full";
            else if (t.rfind("-fcf-protection=", 0) == 0) cet = t.substr(16);
            else if (t == "-fstack-clash-protection") clash = "yes";
            else if (t == "-fno-stack-clash-protection") clash = "no";
            else if (t == "-z" && i + 1 < toks.size()) linkerKeyword(toks[++i]);
            else if (t.rfind("-Wl,", 0) == 0) {
                std::vector<std::string> items;
                std::istringstream ws(t.substr(4));
                for (std::string it; std::getline(ws, it, ',');) items.push_back(it);
                for (std::size_t k = 0; k < items.size(); ++k)
                    if (items[k] == "-z" && k + 1 < items.size()) linkerKeyword(items[++k]);
            }
        }
        bool fortifyActive = fortify != "off" && opt != "0";
        std::string relroStr = relro ? (now ? "full" : "partial") : "none";
        std::cout << "O=" << opt << " fortify=" << fortify << (fortify != "off" && opt == "0" ? "(inactive)" : "")
                  << " ssp=" << ssp << " pie=" << pie << " relro=" << relroStr << " cet=" << cet << " clash=" << clash << '\n';
        std::vector<std::string> missing;
        if (!fortifyActive || fortify < "2") missing.push_back("fortify");
        if (ssp != "strong" && ssp != "all") missing.push_back("ssp");
        if (pie != "yes") missing.push_back("pie");
        if (relroStr != "full") missing.push_back("relro");
        if (cet != "full") missing.push_back("cet");
        if (clash != "yes") missing.push_back("clash");
        std::cout << "missing:";
        if (missing.empty()) std::cout << " none";
        for (const auto& m : missing) std::cout << ' ' << m;
        std::cout << '\n';
    }
}
```

```hint
Keep one variable per setting and walk the tokens once, overwriting the variable each time a relevant flag
appears: that *is* "last one wins".
```

```hint
Handle the linker keywords in one helper, and call it from both places they can come from: a `-z` driver
token followed by the next token, and the items of a `-Wl,` token split at commas.
```

```stdin
g++ -O2 -D_FORTIFY_SOURCE=3 -fstack-protector-strong -fstack-clash-protection -fcf-protection=full -fPIE -pie -Wl,-z,relro,-z,now main.cpp
g++ -O0 -D_FORTIFY_SOURCE=2 -fstack-protector main.cpp
```

```expected
O=2 fortify=3 ssp=strong pie=yes relro=full cet=full clash=yes
missing: none
O=0 fortify=2(inactive) ssp=basic pie=no relro=none cet=none clash=no
missing: fortify ssp pie relro cet clash
```

```stdin
clang++ -O3 -D_FORTIFY_SOURCE=3 -U_FORTIFY_SOURCE -fstack-protector-strong -fno-stack-protector -pie -static -z relro -Wl,-z,now x.cpp
g++ -Os -D_FORTIFY_SOURCE -fstack-protector-all -fcf-protection -fstack-clash-protection -static-pie -Wl,-z,now,-z,relro -Wl,-z,lazy x.cpp
```

```expected
O=3 fortify=off ssp=off pie=no relro=full cet=none clash=no
missing: fortify ssp pie cet clash
O=s fortify=1 ssp=all pie=yes relro=partial cet=full clash=yes
missing: fortify relro
```

```stdin
g++ -O -D_FORTIFY_SOURCE=2 -fstack-protector-strong -fcf-protection=branch -pie -Wl,-z,relro -Wl,-z,norelro,-z,now -fstack-clash-protection -fno-stack-clash-protection a.cpp
g++ -O2 -O0 -O -D_FORTIFY_SOURCE=3 -fstack-protector-strong -fcf-protection=none -fcf-protection -no-pie -pie -z now -z relro -fstack-clash-protection b.cpp
gcc
```

```expected hidden
O=1 fortify=2 ssp=strong pie=yes relro=none cet=branch clash=no
missing: relro cet clash
O=1 fortify=3 ssp=strong pie=yes relro=full cet=full clash=yes
missing: none
O=0 fortify=off ssp=off pie=no relro=none cet=none clash=no
missing: fortify ssp pie relro cet clash
```
:::
