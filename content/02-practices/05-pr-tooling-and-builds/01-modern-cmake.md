---
title: Modern CMake
summary: Target-based CMake the way working projects write it - targets instead of variables, what PUBLIC, PRIVATE and INTERFACE really propagate, compile features, find_package and imported targets, FetchContent, out-of-source builds, build types and CMakePresets.json.
---

Almost every C++ project you will join builds with **CMake**. CMake doesn't compile anything itself: it
reads `CMakeLists.txt` and **generates** a build for a real build tool (Ninja, Make, Visual Studio, Xcode).
The Systems track shows how CMake fits into compiling and linking; this lesson is about writing CMake the
way modern codebases do, and about the habits that keep a build healthy as it grows from 3 files to 3000.

## Targets, not variables

Older CMake (and a lot of code on the internet) manages builds through **variables** and
**directory-wide commands**:

```cmake
# 2010-style CMake: please don't
include_directories(${CMAKE_SOURCE_DIR}/include ${BOOST_INCLUDE_DIRS})
add_definitions(-DUSE_SSL)
set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -std=c++17 -Wall")
file(GLOB SOURCES src/*.cpp)
add_executable(server ${SOURCES})
target_link_libraries(server ${BOOST_LIBRARIES} ssl crypto)
```

Every line here has a problem. `include_directories` and `add_definitions` apply to **every target in this
directory and below**, whether it needs them or not. Flags glued into `CMAKE_CXX_FLAGS` are global and
invisible to anyone who links against your library. `file(GLOB)` is evaluated once at configure time, so a
newly added `.cpp` file is silently ignored until someone re-runs CMake. And `ssl crypto` are bare names:
if they are misspelled, nothing complains until the linker fails.

**Modern CMake** (3.x, and especially 3.15+) is built around **targets**. A target is a library or an
executable with **properties**: sources, include directories, compile definitions, compile options, required
language features, and dependencies. You attach every requirement to the target that has it, with a
`target_*` command, and CMake propagates it to whoever needs it:

```cmake
cmake_minimum_required(VERSION 3.24)
project(chat VERSION 2.3.0 LANGUAGES CXX)

add_library(protocol
    src/protocol/message.cpp
    src/protocol/codec.cpp
)
add_library(chat::protocol ALIAS protocol)          # the name users should link to
target_include_directories(protocol PUBLIC include)
target_compile_features(protocol PUBLIC cxx_std_20)
target_compile_definitions(protocol PRIVATE PROTOCOL_STRICT_PARSING=1)
target_compile_options(protocol PRIVATE -Wall -Wextra -Wpedantic)

add_executable(chat-server src/server/main.cpp src/server/session.cpp)
target_link_libraries(chat-server PRIVATE chat::protocol)
```

`chat-server` never mentions `include/` or C++20, yet it gets both, because they are **usage
requirements** of `protocol` and it links `protocol`.

> **Tip:** Link to namespaced names such as `chat::protocol` or `fmt::fmt`. A name containing `::` must be
> a target, so a typo is a configure-time error ("target was not found") instead of a mysterious `-lfmt`
> passed to the linker.

| Instead of | Write |
| --- | --- |
| `include_directories(...)` | `target_include_directories(tgt ...)` |
| `add_definitions(-DX)` | `target_compile_definitions(tgt ... X)` |
| `add_compile_options(...)` / `set(CMAKE_CXX_FLAGS ...)` | `target_compile_options(tgt ...)` |
| `set(CMAKE_CXX_STANDARD 20)` in a library | `target_compile_features(tgt PUBLIC cxx_std_20)` |
| `link_libraries(...)` / `link_directories(...)` | `target_link_libraries(tgt ... imported::target)` |
| `file(GLOB SOURCES ...)` | list the sources explicitly |
| `${FOO_INCLUDE_DIRS}` and `${FOO_LIBRARIES}` | the imported target `Foo::Foo` |

> **Note:** `set(CMAKE_CXX_STANDARD 20)` at the top of an *application's* root `CMakeLists.txt` is fine
> and common. For a *library*, `target_compile_features(... PUBLIC cxx_std_20)` is better, because the
> requirement then travels to every project that uses the library.

## PUBLIC, PRIVATE and INTERFACE

Every `target_*` command takes a **scope keyword** that says who the requirement is for:

| Keyword | Used when building this target | Propagated to targets that link this one |
| --- | --- | --- |
| `PRIVATE` | yes | no |
| `PUBLIC` | yes | yes |
| `INTERFACE` | no | yes |

The question to ask is: **does it appear in my public headers?**

- `protocol` includes `<nlohmann/json.hpp>` in `include/protocol/message.h`: everyone who includes
  `message.h` needs the JSON headers too, so `target_link_libraries(protocol PUBLIC nlohmann_json::nlohmann_json)`.
- `protocol` uses zlib only inside `codec.cpp`: `target_link_libraries(protocol PRIVATE ZLIB::ZLIB)`.
  Users don't get zlib's include path, so they can't accidentally depend on it.
- A **header-only** library has nothing to build, so everything about it is `INTERFACE`:

```cmake
add_library(ringbuf INTERFACE)
target_include_directories(ringbuf INTERFACE include)
target_compile_features(ringbuf INTERFACE cxx_std_20)
```

Propagation is **transitive** along `PUBLIC` and `INTERFACE` edges and stops at `PRIVATE` edges:

```text
app --PRIVATE--> net --PUBLIC--> asio
                 net --PRIVATE--> zlib
```

`app` compiles with `net`'s and `asio`'s public include directories, but **not** zlib's. `net` compiles with
all three.

### What about linking?

Scopes control **usage requirements** (headers, definitions, features, options). The *code* still has to end
up in the final executable. If `net` is a **static** library, `libnet.a` is just an archive of object files
that call into zlib, so CMake keeps zlib on the link line of everything that links `net`, even though the
dependency is `PRIVATE` (internally it records it as `$<LINK_ONLY:ZLIB::ZLIB>`). If `net` is a **shared**
library, `libnet.so` was already linked against zlib, so `app`'s link line doesn't need it. The challenges
of this module have you compute both.

> **Pitfall:** "It compiles, so the dependency must be right" is not a test. If `app` includes
> `<zlib.h>` and it happens to work because some *other* target leaks zlib's include path through a wrong
> `PUBLIC`, the build breaks the day someone fixes that other target. Each target should name what it
> uses directly.

## Compile features

`target_compile_features(tgt PUBLIC cxx_std_20)` asks for "at least C++20". CMake picks the right flag for
the compiler (`-std=c++20`, `/std:c++20`), and because it's `PUBLIC`, consumers are raised to C++20 too:
a library whose headers use concepts can't be included from a C++17 translation unit.

```cmake
set(CMAKE_CXX_EXTENSIONS OFF)        # -std=c++20 rather than -std=gnu++20
target_compile_features(protocol PUBLIC cxx_std_20)
```

If two libraries ask for different standards, the target gets the **highest** one.

## Using other people's libraries: find_package

`find_package` locates an installed library and gives you **imported targets**:

```cmake
find_package(fmt 10 CONFIG REQUIRED)        # finds fmtConfig.cmake from an installed fmt >= 10
find_package(Threads REQUIRED)              # FindThreads.cmake ships with CMake
find_package(ZLIB REQUIRED)

target_link_libraries(chat-server PRIVATE fmt::fmt Threads::Threads ZLIB::ZLIB)
```

There are two modes:

- **Config mode**: the library installed a `fooConfig.cmake` (or `foo-config.cmake`) describing its targets.
  This is the modern, preferred way; libraries built with CMake generate it with `install(EXPORT ...)`.
- **Module mode**: CMake (or your project) has a `FindFoo.cmake` script that searches for headers and
  libraries. CMake ships many (`FindZLIB`, `FindThreads`, `FindOpenSSL`, `FindBoost` for older Boost).

Point CMake at non-standard install locations with `-DCMAKE_PREFIX_PATH=/opt/mylibs`, or let a package
manager do it through a **toolchain file** (next lesson).

## FetchContent: building a dependency from source

`FetchContent` downloads a dependency at configure time and adds it to your build as if it were part of
your project. It's the usual way to get a test framework:

```cmake
include(FetchContent)
FetchContent_Declare(
    Catch2
    GIT_REPOSITORY https://github.com/catchorg/Catch2.git
    GIT_TAG        v3.7.1                     # pin a tag or, better, a full commit hash
    FIND_PACKAGE_ARGS 3                       # CMake 3.24+: use an installed Catch2 3.x if there is one
)
FetchContent_MakeAvailable(Catch2)

add_executable(protocol_tests tests/codec_test.cpp)
target_link_libraries(protocol_tests PRIVATE chat::protocol Catch2::Catch2WithMain)

enable_testing()
add_test(NAME protocol_tests COMMAND protocol_tests)
```

> **Pitfall:** `GIT_TAG main` makes your build depend on whatever was pushed this morning. Pin every
> dependency to an exact version (a commit hash is immutable, a tag usually is), otherwise yesterday's
> green build can turn red without a single change on your side.

## Out-of-source builds and build types

Always build **out of source**: the generated files go into a separate directory, so the source tree stays
clean and you can have several builds side by side.

```console
$ cmake -S . -B build/debug   -G Ninja -DCMAKE_BUILD_TYPE=Debug
$ cmake -S . -B build/release -G Ninja -DCMAKE_BUILD_TYPE=Release
$ cmake --build build/debug -j
$ ctest --test-dir build/debug --output-on-failure
```

(Add `build/` to `.gitignore`. If you ever see `CMakeCache.txt` next to your `CMakeLists.txt`, someone ran
`cmake .` in the source tree.)

| `CMAKE_BUILD_TYPE` | Typical GCC/Clang flags | Use it for |
| --- | --- | --- |
| `Debug` | `-g` (no optimization) | stepping through code in a debugger |
| `Release` | `-O3 -DNDEBUG` | shipping |
| `RelWithDebInfo` | `-O2 -g -DNDEBUG` | profiling, and release builds whose crashes you want to debug |
| `MinSizeRel` | `-Os -DNDEBUG` | small binaries |

`Release` and `RelWithDebInfo` define `NDEBUG`, which removes every `assert`. **Multi-config** generators
(Visual Studio, Xcode, `Ninja Multi-Config`) ignore `CMAKE_BUILD_TYPE` and choose the configuration at build
time with `cmake --build build --config Release`. To add flags for one configuration, use a generator
expression rather than an `if`:

```cmake
target_compile_options(protocol PRIVATE $<$<CONFIG:Debug>:-fno-omit-frame-pointer>)
target_compile_definitions(protocol PRIVATE $<$<CONFIG:Debug>:PROTOCOL_TRACE=1>)
```

## CMakePresets.json

Every developer typing a slightly different `cmake -D...` command line leads to "works on my machine".
**Presets** (CMake 3.19+) put the agreed configurations in a file that's committed with the code:

```json
{
  "version": 6,
  "configurePresets": [
    {
      "name": "base",
      "hidden": true,
      "generator": "Ninja",
      "binaryDir": "${sourceDir}/build/${presetName}",
      "cacheVariables": { "CMAKE_EXPORT_COMPILE_COMMANDS": "ON" }
    },
    {
      "name": "debug",
      "inherits": "base",
      "cacheVariables": { "CMAKE_BUILD_TYPE": "Debug" }
    },
    {
      "name": "asan",
      "inherits": "debug",
      "cacheVariables": {
        "CMAKE_CXX_FLAGS": "-fsanitize=address,undefined -fno-omit-frame-pointer"
      }
    },
    {
      "name": "release",
      "inherits": "base",
      "cacheVariables": { "CMAKE_BUILD_TYPE": "RelWithDebInfo" }
    }
  ],
  "buildPresets": [
    { "name": "debug", "configurePreset": "debug" },
    { "name": "release", "configurePreset": "release" }
  ],
  "testPresets": [
    { "name": "debug", "configurePreset": "debug", "output": { "outputOnFailure": true } }
  ]
}
```

```console
$ cmake --list-presets
$ cmake --preset debug               # configure into build/debug
$ cmake --build --preset debug
$ ctest --preset debug
```

How presets combine:

- `hidden: true` presets are building blocks: they can be inherited but not used directly.
- A preset's **own** values win over inherited ones. With several parents (`"inherits": ["a", "b"]`), the
  **earlier** parent wins when both set the same field.
- Macros such as `${presetName}` are expanded for the preset that is actually used, so `base`'s `binaryDir`
  becomes `build/debug` for `debug` and `build/asan` for `asan`.
- Personal tweaks go into `CMakeUserPresets.json`, which is **not** committed (add it to `.gitignore`).

> **Note:** A cache variable like `CMAKE_CXX_FLAGS` in a preset is fine: presets are about the *build
> configuration* (sanitizers on, a different compiler), not about what a target requires. What a target
> needs still belongs in `target_*` commands.

## Common mistakes

- Directory-wide commands (`include_directories`, `add_definitions`, `link_libraries`) in new code.
- Everything `PUBLIC` "to be safe". It slows builds (more include paths, more rebuilds) and hides real
  dependencies.
- `file(GLOB)` for sources, then wondering why a new file isn't compiled.
- Hard-coding `-std=c++20` or `-O2` in `CMAKE_CXX_FLAGS` inside `CMakeLists.txt` instead of using features
  and build types.
- Building in the source directory.
- Unpinned `FetchContent` dependencies (`GIT_TAG main`).

:::quiz
`app` links `PRIVATE` to `json`, and `json` links `PUBLIC` to `fmt` and `PRIVATE` to `double-conversion`.
Whose public include directories does `app` compile with?

- [ ] Only `json`'s
- [x] `json`'s and `fmt`'s
- [ ] `json`'s, `fmt`'s and `double-conversion`'s
- [ ] None: `PRIVATE` means `app` doesn't get anything

`app` gets the usage requirements of what it links directly (`json`) plus whatever `json` propagates, which
is its `PUBLIC` and `INTERFACE` dependencies (`fmt`). `json`'s `PRIVATE` dependency stays private. `app`'s
own `PRIVATE` only means *`app`'s* users won't see `json`.
:::

:::quiz
A preset `ci` has `"inherits": ["fast", "strict"]`. `fast` sets `CMAKE_BUILD_TYPE` to `Release`, `strict`
sets it to `Debug`, and `ci` doesn't set it. Which build type does `ci` get?

- [x] `Release`
- [ ] `Debug`
- [ ] Neither: conflicting presets are an error

When several parents set the same field, the earlier one in the `inherits` list wins. If `ci` set the value
itself, its own value would win over both parents.
:::

:::exercise Lint a CMakeLists.txt {easy}
Write a tiny linter that flags 2010-style CMake commands.

**Input:** the lines of a `CMakeLists.txt`, until the end of input. A line *starts a command* if, after
optional leading whitespace, it begins with an identifier (letters, digits, underscores; not starting with a
digit) followed by optional spaces and `(`. Lines that are empty or whose first non-blank character is `#`
are ignored. CMake command names are case-insensitive, so `INCLUDE_DIRECTORIES(` counts too.

**Report** these commands (compare the name in lowercase):

| Command | Condition | Report as | Suggestion |
| --- | --- | --- | --- |
| `include_directories` | always | `include_directories` | `target_include_directories` |
| `add_definitions` | always | `add_definitions` | `target_compile_definitions` |
| `add_compile_options` | always | `add_compile_options` | `target_compile_options` |
| `link_libraries` | always | `link_libraries` | `target_link_libraries` |
| `link_directories` | always | `link_directories` | `imported targets` |
| `set` | first argument starts with `CMAKE_CXX_FLAGS` | `set FIRSTARG` | `target_compile_options` |
| `file` | first argument is `GLOB` or `GLOB_RECURSE` | `file FIRSTARG` | `list sources explicitly` |

The *first argument* is the text after `(` and any spaces, up to the next space or `)`.

**Output:** for each reported line, `line N: WHAT -> SUGGESTION` (lines numbered from 1, counting every input
line), then a final line `problems: K`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    int number = 0;
    int problems = 0;
    while (std::getline(std::cin, line)) {
        ++number;
        // find the command name and its first argument, then report
    }
    std::cout << "problems: " << problems << '\n';
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <string>

struct Command {
    std::string name;       // lowercase
    std::string firstArg;
};

// Returns false if the line doesn't start a command.
bool parseCommand(const std::string& line, Command& out) {
    std::size_t i = 0;
    while (i < line.size() && std::isspace(static_cast<unsigned char>(line[i]))) ++i;
    if (i == line.size() || line[i] == '#') return false;
    auto isIdent = [](char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '_'; };
    if (std::isdigit(static_cast<unsigned char>(line[i])) || !isIdent(line[i])) return false;
    std::string name;
    while (i < line.size() && isIdent(line[i])) name += static_cast<char>(std::tolower(static_cast<unsigned char>(line[i++])));
    while (i < line.size() && line[i] == ' ') ++i;
    if (i == line.size() || line[i] != '(') return false;
    ++i;
    while (i < line.size() && line[i] == ' ') ++i;
    std::string arg;
    while (i < line.size() && line[i] != ' ' && line[i] != ')') arg += line[i++];
    out = {name, arg};
    return true;
}

int main() {
    std::string line;
    int number = 0;
    int problems = 0;
    while (std::getline(std::cin, line)) {
        ++number;
        Command cmd;
        if (!parseCommand(line, cmd)) continue;
        std::string what, fix;
        if (cmd.name == "include_directories") fix = "target_include_directories";
        else if (cmd.name == "add_definitions") fix = "target_compile_definitions";
        else if (cmd.name == "add_compile_options") fix = "target_compile_options";
        else if (cmd.name == "link_libraries") fix = "target_link_libraries";
        else if (cmd.name == "link_directories") fix = "imported targets";
        else if (cmd.name == "set" && cmd.firstArg.rfind("CMAKE_CXX_FLAGS", 0) == 0) {
            what = "set " + cmd.firstArg;
            fix = "target_compile_options";
        } else if (cmd.name == "file" && (cmd.firstArg == "GLOB" || cmd.firstArg == "GLOB_RECURSE")) {
            what = "file " + cmd.firstArg;
            fix = "list sources explicitly";
        }
        if (fix.empty()) continue;
        if (what.empty()) what = cmd.name;
        std::cout << "line " << number << ": " << what << " -> " << fix << '\n';
        ++problems;
    }
    std::cout << "problems: " << problems << '\n';
}
```

```hint
Skip leading whitespace, read identifier characters and lowercase them as you go, skip spaces, and check
for `(`. The first argument is then everything up to the next space or `)`.
```

```hint
`s.rfind(prefix, 0) == 0` is the C++17 way to ask "does `s` start with `prefix`?" (C++20 also has
`s.starts_with(prefix)`).
```

```stdin
cmake_minimum_required(VERSION 3.20)
project(demo CXX)
include_directories(include)
set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -Wall")
file(GLOB SOURCES src/*.cpp)
add_executable(demo ${SOURCES})
```

```expected
line 3: include_directories -> target_include_directories
line 4: set CMAKE_CXX_FLAGS -> target_compile_options
line 5: file GLOB -> list sources explicitly
problems: 3
```

```stdin
# include_directories(old) is commented out
  ADD_DEFINITIONS(-DFOO)
set(CMAKE_CXX_STANDARD 20)
set (CMAKE_CXX_FLAGS_DEBUG "-g3")

file(READ version.txt VERSION)
file( GLOB_RECURSE HEADERS include/*.h)
Link_Directories(/opt/lib)
target_link_libraries(app PRIVATE fmt::fmt)
```

```expected
line 2: add_definitions -> target_compile_definitions
line 4: set CMAKE_CXX_FLAGS_DEBUG -> target_compile_options
line 7: file GLOB_RECURSE -> list sources explicitly
line 8: link_directories -> imported targets
problems: 4
```

```stdin
add_library(core src/core.cpp)
target_include_directories(core PUBLIC include)
```

```expected hidden
problems: 0
```
:::

:::exercise Resolve a preset {medium}
Work out the cache variables a configure preset ends up with, following the `inherits` rules.

**Input:** preset definitions, then queries, until the end of input:

| Line | Meaning |
| --- | --- |
| `preset NAME` or `preset NAME inherits P1 P2 ...` | starts the definition of preset `NAME` |
| `hidden` | the current preset is hidden |
| `set KEY VALUE` | the current preset sets cache variable `KEY` to `VALUE` (`VALUE` has no spaces) |
| `query NAME` | print the resolved variables of `NAME` |

All `preset`, `hidden` and `set` lines come before the first `query`. Parents are always defined presets and
there are no cycles.

**Resolution:** a preset's own `set`s win; for keys it doesn't set, it takes the value from its **resolved**
parents, and when several parents have the key, the **first** parent in the `inherits` list wins. After
resolving, every occurrence of `${presetName}` in a value is replaced by the name of the **queried** preset.

**Output** for each query:
- `NAME: no such preset` if it wasn't defined,
- `NAME: hidden preset cannot be used directly` if it is hidden,
- otherwise `[NAME]` followed by one line `  KEY=VALUE` (two spaces) per variable, sorted by key; if there are
  no variables, `[NAME]` alone.

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::string word;
    while (std::cin >> word) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Preset {
    std::vector<std::string> parents;
    std::map<std::string, std::string> vars;
    bool hidden = false;
};

std::map<std::string, std::string> resolve(const std::map<std::string, Preset>& presets, const std::string& name) {
    const Preset& p = presets.at(name);
    std::map<std::string, std::string> result = p.vars;
    for (const auto& parent : p.parents)
        for (const auto& [key, value] : resolve(presets, parent))
            result.try_emplace(key, value);          // keeps the value that's already there
    return result;
}

std::string expand(std::string value, const std::string& presetName) {
    const std::string macro = "${presetName}";
    for (auto pos = value.find(macro); pos != std::string::npos; pos = value.find(macro, pos + presetName.size()))
        value.replace(pos, macro.size(), presetName);
    return value;
}

int main() {
    std::map<std::string, Preset> presets;
    std::string current;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "preset") {
            in >> current;
            Preset p;
            std::string word;
            if (in >> word && word == "inherits")
                while (in >> word) p.parents.push_back(word);
            presets[current] = p;
        } else if (cmd == "hidden") {
            presets[current].hidden = true;
        } else if (cmd == "set") {
            std::string key, value;
            in >> key >> value;
            presets[current].vars[key] = value;
        } else if (cmd == "query") {
            std::string name;
            in >> name;
            auto it = presets.find(name);
            if (it == presets.end()) {
                std::cout << name << ": no such preset\n";
            } else if (it->second.hidden) {
                std::cout << name << ": hidden preset cannot be used directly\n";
            } else {
                std::cout << '[' << name << "]\n";
                for (const auto& [key, value] : resolve(presets, name))
                    std::cout << "  " << key << '=' << expand(value, name) << '\n';
            }
        }
    }
}
```

```hint
Resolve recursively: start with the preset's own variables, then walk the parents in order and add each
parent's resolved variables **only if the key isn't there yet** (`std::map::try_emplace` does exactly that).
```

```hint
Expand `${presetName}` last, with the queried name. A hidden base preset's `binaryDir` should become
`build/debug` when you query `debug`, not `build/base`.
```

```stdin
preset base
hidden
set CMAKE_EXPORT_COMPILE_COMMANDS ON
set BINARY_DIR build/${presetName}
preset debug inherits base
set CMAKE_BUILD_TYPE Debug
preset asan inherits debug
set CMAKE_CXX_FLAGS -fsanitize=address
query debug
query asan
query base
query release
```

```expected
[debug]
  BINARY_DIR=build/debug
  CMAKE_BUILD_TYPE=Debug
  CMAKE_EXPORT_COMPILE_COMMANDS=ON
[asan]
  BINARY_DIR=build/asan
  CMAKE_BUILD_TYPE=Debug
  CMAKE_CXX_FLAGS=-fsanitize=address
  CMAKE_EXPORT_COMPILE_COMMANDS=ON
base: hidden preset cannot be used directly
release: no such preset
```

```stdin
preset fast
set CMAKE_BUILD_TYPE Release
set LTO ON
preset strict
set CMAKE_BUILD_TYPE Debug
set WERROR ON
set LTO OFF
preset ci inherits fast strict
set OUT ${presetName}/${presetName}
preset empty
query ci
query empty
```

```expected
[ci]
  CMAKE_BUILD_TYPE=Release
  LTO=ON
  OUT=ci/ci
  WERROR=ON
[empty]
```

```stdin
preset a
set X a
preset b
set X b
set Y b
preset c inherits b
set Z c
preset d inherits a c
query d
query c
```

```expected hidden
[d]
  X=a
  Y=b
  Z=c
[c]
  X=b
  Y=b
  Z=c
```
:::

:::exercise Whose headers can I see? {medium}
Compute which libraries' public headers a target is allowed to include, following `PUBLIC`, `PRIVATE` and
`INTERFACE` edges.

**Input:** lines until the end of input:

| Line | Meaning |
| --- | --- |
| `link A SCOPE B1 B2 ...` | `target_link_libraries(A SCOPE B1 B2 ...)`; `SCOPE` is `PUBLIC`, `PRIVATE` or `INTERFACE` |
| `visible T` | query |

Target names are words; a target is any name that appears in a `link` line. There are no cycles. All
`link` lines come before the first `visible`.

**Rules:**
- The **interface** of `B` is every `C` that `B` links with `PUBLIC` or `INTERFACE`, plus the interface of
  each such `C` (transitively).
- `T` can see `B` if `T` links `B` with `PRIVATE` or `PUBLIC`, or if `B` is in the interface of such a direct
  dependency.

**Output** for each `visible T`: `T: ` followed by the visible targets sorted alphabetically and separated by
spaces, or `T: (none)`.

```cpp starter
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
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

struct Edge {
    std::string to;
    std::string scope;
};

std::map<std::string, std::vector<Edge>> graph;

void addInterface(const std::string& lib, std::set<std::string>& out) {
    for (const auto& e : graph[lib]) {
        if (e.scope == "PRIVATE") continue;
        if (out.insert(e.to).second) addInterface(e.to, out);
    }
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "link") {
            std::string from, scope, to;
            in >> from >> scope;
            while (in >> to) graph[from].push_back({to, scope});
        } else if (cmd == "visible") {
            std::string target;
            in >> target;
            std::set<std::string> seen;
            for (const auto& e : graph[target]) {
                if (e.scope == "INTERFACE") continue;
                seen.insert(e.to);
                addInterface(e.to, seen);
            }
            std::cout << target << ':';
            if (seen.empty()) std::cout << " (none)";
            for (const auto& name : seen) std::cout << ' ' << name;
            std::cout << '\n';
        }
    }
}
```

```hint
Write a recursive `addInterface(lib, set)` that follows only non-`PRIVATE` edges. A target's visible set
is its direct `PRIVATE`/`PUBLIC` dependencies plus the interface of each.
```

```hint
`INTERFACE` edges of `T` itself are for `T`'s users, not for `T`, so skip them when building `T`'s own
visible set.
```

```stdin
link app PRIVATE net
link net PUBLIC asio
link net PRIVATE zlib
visible app
visible net
visible zlib
```

```expected
app: asio net
net: asio zlib
zlib: (none)
```

```stdin
link app PRIVATE core ui
link ui PUBLIC widgets
link widgets INTERFACE theme
link widgets PRIVATE png
link core PUBLIC log
link log PUBLIC fmt
link core INTERFACE headers_only
visible app
visible core
visible widgets
```

```expected
app: core fmt headers_only log theme ui widgets
core: fmt log
widgets: png
```

```stdin
link meta INTERFACE a b
link a PUBLIC c
link b PRIVATE d
link tool PUBLIC meta
link tool INTERFACE extra
visible tool
visible meta
visible a
```

```expected hidden
tool: a b c meta
meta: (none)
a: c
```
:::
