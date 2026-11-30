---
title: Dependencies, Flags and Reproducible Builds
summary: How real projects get their third-party libraries (system packages, vendoring, FetchContent, vcpkg and Conan), pinning versions, a shared warnings target, the compiler flags worth knowing by heart, and what it takes for two builds of the same commit to produce identical binaries.
---

C++ has no single official package manager, so every project makes a choice about where its dependencies
come from. That choice decides how long onboarding takes, whether CI is reproducible, and how painful the
next security update will be.

## Where dependencies come from

| Approach | How | Good | Bad |
| --- | --- | --- | --- |
| System packages | `apt install libfmt-dev`, then `find_package` | nothing to build | versions differ per distro and per machine; hard on Windows |
| Vendoring | copy the source into `third_party/` | always there, fully controlled | updates are manual; easy to fork by accident |
| Git submodules | `git submodule add ...` | pinned to a commit | people forget `--recursive`; clunky workflow |
| `FetchContent` | download at configure time (previous lesson) | pure CMake, pinned | rebuilds every dependency in every build tree; slow for big libraries |
| Package manager | **vcpkg** or **Conan** | prebuilt binaries, caching, version resolution, transitive deps | one more tool to learn and configure |

Small projects do fine with `FetchContent`. Once you have more than a handful of dependencies, or big ones
(Boost, OpenSSL, Qt, gRPC), a package manager pays for itself.

### vcpkg

vcpkg (from Microsoft, works everywhere) uses a **manifest**, `vcpkg.json`, committed next to your
`CMakeLists.txt`:

```json
{
  "name": "chat",
  "version": "2.3.0",
  "dependencies": [
    "fmt",
    "catch2",
    { "name": "openssl", "version>=": "3.0.13" }
  ],
  "builtin-baseline": "3426db05b996481ca31e95fff3734cf23e0f51bc",
  "overrides": [
    { "name": "fmt", "version": "10.2.1" }
  ]
}
```

The **baseline** is a commit of the vcpkg registry: it fixes the version of every package you didn't
mention explicitly, so two machines resolve the same versions. `version>=` sets a minimum, `overrides`
forces an exact version. vcpkg plugs into CMake through a **toolchain file**, and installs the packages
during the configure step:

```console
$ cmake -S . -B build -DCMAKE_TOOLCHAIN_FILE=$VCPKG_ROOT/scripts/buildsystems/vcpkg.cmake
```

Your `CMakeLists.txt` doesn't change: it still says `find_package(fmt CONFIG REQUIRED)` and links `fmt::fmt`.
That's the point: **the build describes what it needs, the package manager decides where it comes from.**
(Put the toolchain file into a preset so nobody has to type it.)

### Conan

Conan (Python-based, strong binary caching) uses a `conanfile.txt` (or a `conanfile.py` for more control):

```ini
[requires]
fmt/10.2.1
zlib/1.3.1

[generators]
CMakeDeps
CMakeToolchain

[layout]
cmake_layout
```

```console
$ conan profile detect                     # once: describe your compiler and OS
$ conan install . --build=missing -s build_type=Release
$ cmake --preset conan-release             # Conan generated this preset and a toolchain file
$ cmake --build --preset conan-release
$ conan lock create .                      # write conan.lock: exact versions and revisions
```

`CMakeDeps` generates `fmt-config.cmake` and friends, so again your `CMakeLists.txt` only says
`find_package(fmt REQUIRED)`. Profiles describe compiler, standard library and build type; Conan builds (or
downloads) binaries per profile and caches them, so a second project with the same dependencies starts in
seconds.

> **Tip:** Whatever you use, **pin versions** (exact versions, a baseline, a lockfile, or commit hashes).
> "Latest" is not a version: it's a different build every week.

## A warnings target and the flags that matter

The Systems track and the "Writing Safe Code" module cover the flags in detail. In a CMake project the
idiomatic way to share them is an `INTERFACE` library that every target links `PRIVATE`ly:

```cmake
add_library(project_options INTERFACE)
target_compile_features(project_options INTERFACE cxx_std_20)
target_compile_options(project_options INTERFACE
    "$<$<CXX_COMPILER_ID:GNU,Clang>:-Wall;-Wextra;-Wpedantic;-Wshadow;-Wconversion>"
    "$<$<CXX_COMPILER_ID:MSVC>:/W4;/permissive->"
)
option(WARNINGS_AS_ERRORS "Treat warnings as errors (CI)" OFF)
if(WARNINGS_AS_ERRORS)
    target_compile_options(project_options INTERFACE
        "$<IF:$<CXX_COMPILER_ID:MSVC>,/WX,-Werror>")
endif()

target_link_libraries(protocol PRIVATE project_options)
target_link_libraries(chat-server PRIVATE project_options)
```

Because it's linked `PRIVATE`ly, your warning flags don't leak into the projects that consume your library
(their code may not be warning-clean under *your* settings).

The flags a professional knows by heart:

| Flag | Why |
| --- | --- |
| `-Wall -Wextra -Wpedantic` | baseline warnings; add `-Wshadow -Wconversion` when you can |
| `-Werror` | in CI only: a new compiler version adding a warning shouldn't break users' builds |
| `-g` | debug info: costs nothing at run time, makes crash dumps and profiles readable |
| `-O2` | the usual release level; benchmark and profile optimized builds only |
| `-DNDEBUG` | turns `assert` off (set automatically by `Release` and `RelWithDebInfo`) |
| `-fno-omit-frame-pointer` | reliable stack traces in profilers and sanitizers |
| `-fsanitize=address,undefined` | catch memory errors and UB in tests (lesson 3) |
| `-D_GLIBCXX_ASSERTIONS` | bounds-checked `operator[]` and friends in libstdc++ (hardening) |
| `-march=native` | only for binaries that run on the machine that built them |

## Reproducible builds

A build is **reproducible** when building the same source commit with the same toolchain produces
**bit-for-bit identical** artifacts, on any machine, at any time. Why care?

- **Trust:** anyone can rebuild your release and check that the binary really comes from that source (this
  is how supply-chain attacks get caught).
- **Caching:** build caches (ccache, Bazel, CI artifact caches) only hit when outputs are deterministic.
- **Debugging:** "is this the binary from commit `a1b2c3d`?" has an answer.

Sources of non-determinism, and their fixes:

| Source | Fix |
| --- | --- |
| `__DATE__`, `__TIME__`, `__TIMESTAMP__` in the code | don't use them; inject a version string from the build, or honor `SOURCE_DATE_EPOCH` (GCC and Clang use it for `__DATE__`/`__TIME__`) |
| absolute paths in `__FILE__`, `assert` messages and debug info | `-ffile-prefix-map=/home/alice/chat=.` |
| unpinned dependencies | exact versions, baselines, lockfiles |
| different compilers or standard libraries | pin the toolchain (a container image or a toolchain package with a version) |
| file order from directory listings (`file(GLOB)`) | list sources explicitly |
| timestamps and user IDs in static archives | deterministic `ar` mode (`ar D`, the default on most Linux distributions) |
| randomness inside the compiler (LTO symbol names) | `-frandom-seed=<something stable>` |
| build host name, user name embedded in a version banner | don't embed them |

```cpp
// Every build of this file is different, even with no change in the source:
std::cout << "myapp built on " << __DATE__ << ' ' << __TIME__ << " from " << __FILE__ << '\n';
// Prefer: a version string generated by the build from the git tag, e.g.
//   target_compile_definitions(app PRIVATE APP_VERSION="${PROJECT_VERSION}")
```

The check itself is simple: build twice (ideally in different directories, as different users, on
different days) and compare checksums of the outputs. Projects such as Debian and the Reproducible Builds
effort do exactly this for thousands of packages.

## Common mistakes

- Mixing approaches (half the libraries from `apt`, half from vcpkg) so nobody knows which `fmt` got linked.
- Committing `build/` or a package manager's install tree.
- No lockfile or baseline: CI and laptops resolve different versions.
- Global warning flags that leak into consumers, or `-Werror` in the default build.
- `__DATE__`/`__TIME__` in a version banner, which also defeats ccache.

:::quiz
Why put warning flags in an `INTERFACE` target that every target links `PRIVATE`ly, instead of
`target_compile_options(protocol PUBLIC -Wall -Wextra ...)`?

- [ ] Because `PUBLIC` compile options are not allowed in CMake
- [x] So the flags apply to our own targets without being imposed on projects that link our libraries
- [ ] Because `INTERFACE` targets compile faster
- [ ] It makes no difference

`PUBLIC` options propagate to every consumer, which would turn on (and possibly `-Werror`) our warnings in
other people's code. A `PRIVATE` link to an `INTERFACE` options target keeps them inside our project.
:::

:::quiz
Two CI runs build the same commit with the same compiler image, but the binaries' checksums differ. Which
of these could explain it? (Choose all that apply.)

- [x] The code prints `__TIME__` in its `--version` output
- [x] The build runs in `/builds/job-1234/` and embeds absolute paths through `__FILE__`
- [ ] The code uses `std::sort`
- [x] A dependency is fetched with `GIT_TAG main`

Build-time clocks, build directory paths and moving dependency versions all leak into the output. `std::sort`
is deterministic for a given input and compiler.
:::

:::exercise Find unpinned dependencies {easy}
Check a dependency list for versions that aren't pinned.

**Input:** lines `NAME SPEC` until the end of input.

A `SPEC` is **pinned** if it is either
- an exact version `X.Y.Z`, optionally prefixed with `v` (`1.3.1`, `v10.2.1`), where `X`, `Y`, `Z` are each
  one or more digits, or
- a full commit hash: exactly 40 characters, each `0`-`9` or `a`-`f`.

Everything else (`latest`, `main`, `^1.2`, `>=3.0`, `1.2.*`, `1.2`, a 7-character short hash, ...) is
**not** pinned.

**Output:** for each unpinned dependency, in input order, `NAME: SPEC is not pinned`; then a final line
`pinned: P/N` where `P` is the number of pinned dependencies and `N` the total.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string name, spec;
    int pinned = 0, total = 0;
    while (std::cin >> name >> spec) {
        ++total;
    }
    std::cout << "pinned: " << pinned << '/' << total << '\n';
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <string>

bool isExactVersion(std::string s) {
    if (!s.empty() && s[0] == 'v') s.erase(0, 1);
    int parts = 1;
    bool digitInPart = false;
    for (char c : s) {
        if (c == '.') {
            if (!digitInPart) return false;
            ++parts;
            digitInPart = false;
        } else if (std::isdigit(static_cast<unsigned char>(c))) {
            digitInPart = true;
        } else {
            return false;
        }
    }
    return parts == 3 && digitInPart;
}

bool isCommitHash(const std::string& s) {
    if (s.size() != 40) return false;
    for (char c : s)
        if (!std::isdigit(static_cast<unsigned char>(c)) && (c < 'a' || c > 'f')) return false;
    return true;
}

int main() {
    std::string name, spec;
    int pinned = 0, total = 0;
    while (std::cin >> name >> spec) {
        ++total;
        if (isExactVersion(spec) || isCommitHash(spec)) ++pinned;
        else std::cout << name << ": " << spec << " is not pinned\n";
    }
    std::cout << "pinned: " << pinned << '/' << total << '\n';
}
```

```hint
Write two predicates, `isExactVersion` and `isCommitHash`. For the version, strip an optional leading
`v`, then walk the characters: digits extend the current part, a `.` starts a new part (and the previous
part must not be empty).
```

```stdin
fmt 10.2.1
zlib v1.3.1
catch2 latest
openssl >=3.0
spdlog 1.12
```

```expected
catch2: latest is not pinned
openssl: >=3.0 is not pinned
spdlog: 1.12 is not pinned
pinned: 2/5
```

```stdin
asio 3426db05b996481ca31e95fff3734cf23e0f51bc
json a1b2c3d
abseil 3426DB05B996481CA31E95FFF3734CF23E0F51BC
boost 1.84.0.1
gtest main
eigen 3..4
```

```expected
json: a1b2c3d is not pinned
abseil: 3426DB05B996481CA31E95FFF3734CF23E0F51BC is not pinned
boost: 1.84.0.1 is not pinned
gtest: main is not pinned
eigen: 3..4 is not pinned
pinned: 1/6
```

```stdin
fmt 11.0.2
```

```expected hidden
pinned: 1/1
```
:::

:::exercise Check the sanitizer flags {medium}
Work out which sanitizers a command line enables and whether the combination is allowed.

**Input:** the first line is the compiler, `gcc` or `clang`. The second line holds space-separated
arguments, processed left to right:
- `-fsanitize=A,B,...` enables each listed sanitizer,
- `-fno-sanitize=A,B,...` disables each listed sanitizer, and `-fno-sanitize=all` disables all of them,
- every other argument is ignored.

Sanitizer names are lowercase words such as `address`, `undefined`, `thread`, `memory`, `leak`.

**Output:**
1. `sanitizers: ` followed by the enabled sanitizers sorted alphabetically, separated by spaces, or
   `sanitizers: (none)`.
2. Checking these pairs **in this order**, for each pair where both are enabled:
   `error: X and Y cannot be combined` with `X` and `Y` as written here:
   `address thread`, `address memory`, `thread memory`, `leak thread`, `leak memory`.
3. If the compiler is `gcc` and `memory` is enabled: `error: gcc does not support memory`.
4. If no error was printed: `ok`.

```cpp starter
#include <iostream>
#include <set>
#include <string>

int main() {
    std::string compiler;
    std::cin >> compiler;
    std::set<std::string> enabled;
    std::string arg;
    while (std::cin >> arg) {
    }
    std::cout << "sanitizers: (none)\nok\n";
}
```

```cpp solution
#include <array>
#include <iostream>
#include <set>
#include <sstream>
#include <string>
#include <utility>

void forEachName(const std::string& list, auto action) {
    std::istringstream in(list);
    std::string name;
    while (std::getline(in, name, ','))
        if (!name.empty()) action(name);
}

int main() {
    std::string compiler;
    std::cin >> compiler;
    std::set<std::string> enabled;
    const std::string on = "-fsanitize=", off = "-fno-sanitize=";
    std::string arg;
    while (std::cin >> arg) {
        if (arg.rfind(on, 0) == 0) {
            forEachName(arg.substr(on.size()), [&](const std::string& n) { enabled.insert(n); });
        } else if (arg.rfind(off, 0) == 0) {
            forEachName(arg.substr(off.size()), [&](const std::string& n) {
                if (n == "all") enabled.clear();
                else enabled.erase(n);
            });
        }
    }

    std::cout << "sanitizers:";
    if (enabled.empty()) std::cout << " (none)";
    for (const auto& name : enabled) std::cout << ' ' << name;
    std::cout << '\n';

    constexpr std::array<std::pair<const char*, const char*>, 5> incompatible{{
        {"address", "thread"}, {"address", "memory"}, {"thread", "memory"}, {"leak", "thread"}, {"leak", "memory"},
    }};
    bool error = false;
    for (const auto& [a, b] : incompatible) {
        if (enabled.count(a) && enabled.count(b)) {
            std::cout << "error: " << a << " and " << b << " cannot be combined\n";
            error = true;
        }
    }
    if (compiler == "gcc" && enabled.count("memory")) {
        std::cout << "error: gcc does not support memory\n";
        error = true;
    }
    if (!error) std::cout << "ok\n";
}
```

```hint
Split the part after `=` on commas with `std::getline(stream, name, ',')`. A `std::set<std::string>` keeps
the enabled names sorted for you.
```

```hint
The order of the flags matters: `-fsanitize=address -fno-sanitize=address` ends with nothing, while
`-fno-sanitize=address -fsanitize=address` ends with `address`.
```

```stdin
clang
-g -O1 -fsanitize=address,undefined -fno-omit-frame-pointer
```

```expected
sanitizers: address undefined
ok
```

```stdin
gcc
-fsanitize=address -fsanitize=thread,memory -fno-sanitize=address -fsanitize=leak
```

```expected
sanitizers: leak memory thread
error: thread and memory cannot be combined
error: leak and thread cannot be combined
error: leak and memory cannot be combined
error: gcc does not support memory
```

```stdin
clang
-fsanitize=address,thread -fno-sanitize=all -O2
```

```expected hidden
sanitizers: (none)
ok
```

```stdin
clang
-fsanitize=memory,leak -fsanitize=address -fno-sanitize=leak
```

```expected hidden
sanitizers: address memory
error: address and memory cannot be combined
```
:::

:::exercise Scan for non-reproducible macros {medium}
Find uses of macros that make a build non-reproducible.

**Input:** several files. A line `=== NAME` starts file `NAME`; the lines after it, up to the next `===`
line or the end of input, are its contents, numbered from 1.

Report every use of these identifiers:

| Identifier | Message |
| --- | --- |
| `__DATE__` | `embeds the build date` |
| `__TIME__` | `embeds the build time` |
| `__TIMESTAMP__` | `embeds the file modification time` |
| `__FILE__` | `embeds the source path` |

An identifier counts only as a **whole identifier** (so `__FILE_NAME__` and `MY__DATE__` don't count; an
identifier is a run of letters, digits and underscores). Ignore text inside string literals (`"..."`, where
`\"` is an escaped quote and doesn't end the string), inside character literals (`'...'`), and after `//`
outside a literal. There are no block comments, and literals never span lines.

**Output:** one line per use, in file order and then left to right: `NAME:LINE: IDENT MESSAGE`, then
`findings: N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "findings: 0\n";
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <map>
#include <string>

bool isIdentChar(char c) {
    return std::isalnum(static_cast<unsigned char>(c)) || c == '_';
}

int main() {
    const std::map<std::string, std::string> flagged{
        {"__DATE__", "embeds the build date"},
        {"__TIME__", "embeds the build time"},
        {"__TIMESTAMP__", "embeds the file modification time"},
        {"__FILE__", "embeds the source path"},
    };
    std::string file;
    int lineNo = 0;
    int findings = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("=== ", 0) == 0) {
            file = line.substr(4);
            lineNo = 0;
            continue;
        }
        ++lineNo;
        std::size_t i = 0;
        while (i < line.size()) {
            char c = line[i];
            if (c == '"' || c == '\'') {                       // skip a literal
                ++i;
                while (i < line.size() && line[i] != c) i += (line[i] == '\\') ? 2 : 1;
                ++i;
            } else if (c == '/' && i + 1 < line.size() && line[i + 1] == '/') {
                break;                                          // rest of the line is a comment
            } else if (isIdentChar(c)) {
                std::size_t start = i;
                while (i < line.size() && isIdentChar(line[i])) ++i;
                auto it = flagged.find(line.substr(start, i - start));
                if (it != flagged.end()) {
                    std::cout << file << ':' << lineNo << ": " << it->first << ' ' << it->second << '\n';
                    ++findings;
                }
            } else {
                ++i;
            }
        }
    }
    std::cout << "findings: " << findings << '\n';
}
```

```hint
Scan each line with an index instead of using `find`: when you see a quote, jump to the matching closing
quote (skipping over `\` and the character after it); when you see `//`, stop; when you see an identifier
character, read the whole identifier and look it up.
```

```hint
Reading whole identifiers is what makes `__FILE_NAME__` not match `__FILE__`.
```

```stdin
=== version.cpp
#include <iostream>
void banner() {
    std::cout << "built " << __DATE__ << " " << __TIME__ << '\n';
}
=== log.cpp
#define LOG(msg) log_impl(__FILE__, __LINE__, msg)
```

```expected
version.cpp:3: __DATE__ embeds the build date
version.cpp:3: __TIME__ embeds the build time
log.cpp:1: __FILE__ embeds the source path
findings: 3
```

```stdin
=== tricky.cpp
// __DATE__ in a comment is fine
const char* s = "__TIME__ in a string is fine";
const char* t = "escaped \" quote __DATE__ still inside";
int MY__DATE__ = 0; auto f = __FILE_NAME__;
auto stamp = __TIMESTAMP__; // and __TIME__ here is a comment
char q = '"'; auto d = __DATE__;
=== clean.cpp
int main() { return 0; }
```

```expected
tricky.cpp:5: __TIMESTAMP__ embeds the file modification time
tricky.cpp:6: __DATE__ embeds the build date
findings: 2
```

```stdin
=== empty.cpp
```

```expected hidden
findings: 0
```
:::
