---
title: Static Analysis with clang-tidy and cppcheck
summary: Finding bugs without running the code - compiler warnings as the first line of defense, clang-tidy's check families and configuration file, fix-its, NOLINT suppressions done right, cppcheck, the Clang static analyzer and GCC's -fanalyzer, and how teams roll analysis out without drowning in warnings.
---

**Static analysis** examines source code without running it. Sanitizers only see the paths your tests
execute; a static analyzer looks at every path, including the error-handling branch nobody tests. In
exchange it can only *suspect* problems, so it has false positives, and part of using it well is tuning.

## Level 0: compiler warnings

Your compiler is a static analyzer you already run on every build. `-Wall -Wextra` (plus `-Wshadow`,
`-Wconversion` and friends, covered in "Writing Safe Code") catch a surprising share of real bugs for free.
Get the build warning-clean first; an analyzer on top of 400 ignored warnings won't be read either.

## clang-tidy

**clang-tidy** is a linter built on the Clang front end: it sees the code exactly as the compiler does
(types, overloads, templates, macros), so its checks are precise, and many come with automatic **fix-its**.
It needs the exact compile flags of every file, which it reads from `compile_commands.json`:

```console
$ cmake -S . -B build -DCMAKE_EXPORT_COMPILE_COMMANDS=ON
$ clang-tidy -p build src/session.cpp                # one file
$ run-clang-tidy -p build -j 8                       # whole project, in parallel
$ clang-tidy -p build --fix src/session.cpp          # apply the fix-its
```

Output looks like compiler diagnostics, with the **check name** in brackets:

```text
/src/session.cpp:42:10: warning: use nullptr [modernize-use-nullptr]
    if (p == NULL) return;
             ^~~~
             nullptr
/src/session.cpp:57:30: warning: the parameter 'name' is copied for each invocation but only used as a const reference; consider making it a const reference [performance-unnecessary-value-param]
void Session::rename(std::string name) {
                     ~~~~~~~~~~~~^
                     const       &
/src/session.cpp:63:15: warning: 'buffer' used after it was moved [bugprone-use-after-move]
    log(buffer.size());
        ^
/src/session.cpp:61:5: note: move occurred here
    queue.push(std::move(buffer));
    ^
3 warnings generated.
```

### Check families

| Prefix | What it's about | Checks worth knowing |
| --- | --- | --- |
| `bugprone-` | code that is likely a bug | `use-after-move`, `dangling-handle`, `narrowing-conversions`, `unchecked-optional-access`, `suspicious-string-compare`, `infinite-loop` |
| `clang-analyzer-` | the Clang static analyzer's path-sensitive checks | `core.NullDereference`, `cplusplus.NewDelete`, `unix.Malloc`, `deadcode.DeadStores` |
| `performance-` | avoidable copies and slow patterns | `unnecessary-value-param`, `for-range-copy`, `move-const-arg`, `inefficient-string-concatenation` |
| `modernize-` | C++11 and later idioms | `use-nullptr`, `use-override`, `loop-convert`, `make-unique`, `use-using`, `avoid-c-arrays` |
| `readability-` | clarity | `else-after-return`, `identifier-naming`, `function-cognitive-complexity`, `magic-numbers` |
| `cppcoreguidelines-` | C++ Core Guidelines rules | `owning-memory`, `pro-type-cstyle-cast`, `special-member-functions`, `init-variables` |
| `misc-` | assorted | `const-correctness`, `include-cleaner`, `unused-parameters` |
| `cert-`, `hicpp-`, `google-`, `llvm-` | coding standards (many are aliases of the checks above) | |

### The `.clang-tidy` file

Commit a `.clang-tidy` at the repository root; clang-tidy uses the nearest one above each file:

```yaml
Checks: >
  -*,
  bugprone-*,
  clang-analyzer-*,
  performance-*,
  modernize-*,
  -modernize-use-trailing-return-type,
  readability-else-after-return,
  cppcoreguidelines-owning-memory
WarningsAsErrors: 'bugprone-*,clang-analyzer-*'
HeaderFilterRegex: '^.*/(src|include)/.*'
CheckOptions:
  - key: readability-identifier-naming.ClassCase
    value: CamelCase
  - key: performance-unnecessary-value-param.AllowedTypes
    value: 'std::shared_ptr'
```

`Checks` is a comma-separated list of **globs**: `*` matches any text, a leading `-` disables. They're
applied in order and **the last glob that matches a check name decides**. Start with `-*` so that only what
you list is on. Subdirectories can have their own `.clang-tidy` with `InheritParentConfig: true` to add or
remove checks.

`HeaderFilterRegex` decides which headers get diagnostics (by default only the main `.cpp` file does), and
`WarningsAsErrors` makes chosen checks fail the build.

You can also run clang-tidy as part of every compile:

```cmake
set(CMAKE_CXX_CLANG_TIDY clang-tidy)   # or per target: set_target_properties(app PROPERTIES CXX_CLANG_TIDY clang-tidy)
```

That's convenient but slow; most teams run it as a separate CI job instead.

### Suppressing a diagnostic

Sometimes the analyzer is wrong, or the code is right for a reason it can't see. Suppress **narrowly** and
say why:

```cpp
auto* raw = registry.release();  // NOLINT(cppcoreguidelines-owning-memory): ownership passes to the C API

// NOLINTNEXTLINE(bugprone-narrowing-conversions): value is checked to fit in 0..255 above
std::uint8_t level = value;

// NOLINTBEGIN(modernize-avoid-c-arrays): layout must match the hardware register map
struct Registers {
    std::uint32_t data[16];
};
// NOLINTEND(modernize-avoid-c-arrays)
```

| Comment | Suppresses |
| --- | --- |
| `// NOLINT` | every check on this line |
| `// NOLINT(check-a, check-b)` | only the listed checks (globs allowed) on this line |
| `// NOLINTNEXTLINE(...)` | the next line |
| `// NOLINTBEGIN(...)` ... `// NOLINTEND(...)` | a region |

A bare `// NOLINT` hides *every* current and future check on that line; always list the check.

## cppcheck

**cppcheck** is an independent analyzer with its own parser. It doesn't need exact compile flags (though
it's better with them), is fast, and focuses on real bugs with few false positives:

```console
$ cppcheck --enable=warning,style,performance --inline-suppr --project=build/compile_commands.json
```

```text
src/grid.cpp:18:9: error: Array 'cells[4]' accessed at index 4, which is out of bounds. [arrayIndexOutOfBounds]
src/parse.cpp:33:5: warning: Member variable 'Parser::depth' is not initialized in the constructor. [uninitMemberVar]
src/cache.cpp:71:23: performance: Function parameter 'key' should be passed by const reference. [passedByValue]
```

Running two analyzers is common: they find different things.

## Path-sensitive analysis

`clang-analyzer-*` checks (also available as `scan-build`) and GCC's `-fanalyzer` simulate execution paths
symbolically: "if this `malloc` fails, then on line 40 `p` is null, and line 41 dereferences it". They find
deep bugs, but they're slower and have more false positives. GCC's `-fanalyzer` is mostly aimed at C code.

## Rolling it out

Turning on 200 checks in a 10-year-old codebase produces 20,000 warnings and gets the tool removed within a
week. What works:

1. Start with a small set of high-value checks (`bugprone-*`, `clang-analyzer-*`, a few `performance-*`).
2. Fix or suppress what exists, or record a **baseline** of existing warnings and fail CI only on **new**
   ones (the challenges have you build that comparison).
3. Run it in CI on every pull request, ideally only on changed files (`clang-tidy-diff.py` takes a diff).
4. Add checks one family at a time; use `--fix` for mechanical ones like `modernize-use-nullptr`.

## Common mistakes

- Running clang-tidy without `compile_commands.json`: it guesses flags and reports nonsense.
- `Checks: '*'`: hundreds of contradictory style checks (some even conflict with each other).
- Bare `// NOLINT` with no check name and no reason.
- Treating "the analyzer is quiet" as "the code is correct", or "the analyzer complains" as "the code is
  wrong". Read each finding.

:::quiz
With `Checks: '-*,modernize-*,-modernize-use-trailing-return-type,modernize-use-trailing-return-type'`, is
`modernize-use-trailing-return-type` enabled?

- [x] Yes
- [ ] No
- [ ] It's a configuration error

The globs are applied in order and the last one that matches decides. The final glob re-enables the check.
:::

:::quiz
Why does clang-tidy need `compile_commands.json`?

- [ ] It reads the warnings the compiler printed from it
- [x] It needs each file's exact include paths, macros and language standard to parse the code like the compiler does
- [ ] It's where the `.clang-tidy` configuration is stored
- [ ] It doesn't; it's only used to find the list of files

clang-tidy really parses each translation unit with Clang. Without the right `-I`, `-D` and `-std` flags,
headers aren't found and the code is misparsed.
:::

:::exercise Count the warnings {easy}
Summarize a clang-tidy log by check.

**Input:** log lines until the end of input. A **diagnostic** is a line that contains `: warning: ` or
`: error: ` and ends with `]`. Its check name is the text between the **last** `[` and that final `]`. All
other lines (notes, code, carets, summaries) are ignored.

**Output:** one line `COUNT CHECK` per check, sorted by count (highest first) and then by check name
(alphabetically), then `total: N` (the number of diagnostics).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    int total = 0;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "total: " << total << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::map<std::string, int> counts;
    int total = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        bool isDiagnostic = (line.find(": warning: ") != std::string::npos || line.find(": error: ") != std::string::npos)
                            && !line.empty() && line.back() == ']';
        if (!isDiagnostic) continue;
        std::size_t open = line.rfind('[');
        if (open == std::string::npos) continue;
        ++counts[line.substr(open + 1, line.size() - open - 2)];
        ++total;
    }
    std::vector<std::pair<std::string, int>> rows(counts.begin(), counts.end());
    std::stable_sort(rows.begin(), rows.end(), [](const auto& a, const auto& b) { return a.second > b.second; });
    for (const auto& [check, count] : rows) std::cout << count << ' ' << check << '\n';
    std::cout << "total: " << total << '\n';
}
```

```hint
Count with a `std::map<std::string, int>` (already sorted by name), copy it into a vector of pairs, and
`std::stable_sort` by count: equal counts keep their alphabetical order.
```

```stdin
/src/session.cpp:42:10: warning: use nullptr [modernize-use-nullptr]
    if (p == NULL) return;
             ^~~~
/src/session.cpp:57:30: warning: the parameter 'name' is copied for each invocation but only used as a const reference; consider making it a const reference [performance-unnecessary-value-param]
/src/session.cpp:63:15: warning: 'buffer' used after it was moved [bugprone-use-after-move]
/src/session.cpp:61:5: note: move occurred here
/src/server.cpp:12:3: warning: use nullptr [modernize-use-nullptr]
3 warnings generated.
```

```expected
2 modernize-use-nullptr
1 bugprone-use-after-move
1 performance-unnecessary-value-param
total: 4
```

```stdin
/src/a.cpp:1:1: error: 'missing.h' file not found [clang-diagnostic-error]
/src/b.cpp:9:5: warning: do not use 'else' after 'return' [readability-else-after-return]
/src/b.cpp:20:5: warning: do not use 'else' after 'return' [readability-else-after-return]
/src/c.cpp:3:12: warning: variable 'x' of type 'int' can be declared 'const' [misc-const-correctness]
/src/c.cpp:4:12: warning: variable 'y' of type 'int' can be declared 'const' [misc-const-correctness]
/src/c.cpp:7:1: warning: 42 is a magic number [array [x]] [readability-magic-numbers]
Suppressed 12 warnings (12 in non-user code).
```

```expected
2 misc-const-correctness
2 readability-else-after-return
1 clang-diagnostic-error
1 readability-magic-numbers
total: 6
```

```stdin
No relevant checks matched.
```

```expected hidden
total: 0
```
:::

:::exercise Which checks are on? {medium}
Implement clang-tidy's `Checks` glob list.

**Input:** the first line is a `Checks` value: globs separated by commas, possibly with spaces around them
(ignore empty entries). Each following line is a check name.

**Rules:** a glob starting with `-` is negative (the `-` is not part of the pattern). In a pattern, `*`
matches any sequence of characters (including none) and every other character matches itself. A check is
**on** if the **last** glob whose pattern matches the whole name is positive, and **off** if that glob is
negative or no glob matches.

**Output:** for each check name, `NAME: on` or `NAME: off`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string checks;
    std::getline(std::cin, checks);
    std::string name;
    while (std::cin >> name) {
        std::cout << name << ": off\n";
    }
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Glob {
    std::string pattern;
    bool positive;
};

// Classic wildcard matching with backtracking to the last '*'.
bool matches(const std::string& pattern, const std::string& text) {
    std::size_t p = 0, t = 0, star = std::string::npos, mark = 0;
    while (t < text.size()) {
        if (p < pattern.size() && pattern[p] == '*') {
            star = p++;
            mark = t;
        } else if (p < pattern.size() && pattern[p] == text[t]) {
            ++p;
            ++t;
        } else if (star != std::string::npos) {
            p = star + 1;
            t = ++mark;
        } else {
            return false;
        }
    }
    while (p < pattern.size() && pattern[p] == '*') ++p;
    return p == pattern.size();
}

std::string trim(const std::string& s) {
    std::size_t b = s.find_first_not_of(" \t");
    if (b == std::string::npos) return "";
    return s.substr(b, s.find_last_not_of(" \t") - b + 1);
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::vector<Glob> globs;
    std::istringstream in(line);
    std::string item;
    while (std::getline(in, item, ',')) {
        item = trim(item);
        if (item.empty()) continue;
        if (item[0] == '-') globs.push_back({item.substr(1), false});
        else globs.push_back({item, true});
    }
    std::string name;
    while (std::cin >> name) {
        bool on = false;
        for (const auto& g : globs)
            if (matches(g.pattern, name)) on = g.positive;    // later matches overwrite earlier ones
        std::cout << name << ": " << (on ? "on" : "off") << '\n';
    }
}
```

```hint
"Last match wins" means you can simply loop over all globs in order and overwrite the answer whenever one
matches.
```

```hint
For the wildcard match, either recurse (`*` matches nothing, or eats one character and stays) or use the
two-pointer algorithm that remembers the position of the last `*` and backtracks to it on a mismatch.
```

```stdin
-*,bugprone-*,-bugprone-easily-swappable-parameters,modernize-use-nullptr
bugprone-use-after-move
bugprone-easily-swappable-parameters
modernize-use-nullptr
modernize-use-override
readability-else-after-return
```

```expected
bugprone-use-after-move: on
bugprone-easily-swappable-parameters: off
modernize-use-nullptr: on
modernize-use-override: off
readability-else-after-return: off
```

```stdin
 -* , clang-analyzer-*, performance-*,,-performance-*-copy , *-copy
clang-analyzer-core.NullDereference
performance-for-range-copy
performance-move-const-arg
performance-noexcept-move-constructor
readability-copy
```

```expected
clang-analyzer-core.NullDereference: on
performance-for-range-copy: on
performance-move-const-arg: on
performance-noexcept-move-constructor: on
readability-copy: on
```

```stdin
*,-*-magic-numbers,-cppcoreguidelines-*,cppcoreguidelines-owning-*
readability-magic-numbers
cppcoreguidelines-avoid-magic-numbers
cppcoreguidelines-owning-memory
cppcoreguidelines-init-variables
google-build-using-namespace
```

```expected hidden
readability-magic-numbers: off
cppcoreguidelines-avoid-magic-numbers: off
cppcoreguidelines-owning-memory: on
cppcoreguidelines-init-variables: off
google-build-using-namespace: on
```

```stdin
-*,a*b*c
abc
aXbYc
ab
acb
abcabc
```

```expected hidden
abc: on
aXbYc: on
ab: off
acb: off
abcabc: on
```
:::

:::exercise Honor NOLINT comments {medium}
Apply clang-tidy's suppression comments to a list of diagnostics.

**Input:** source lines (numbered from 1) up to a line containing only `---`, then diagnostics of the form
`FILE:LINE:COL: warning: MESSAGE [CHECK]` (all for this one source file), until the end of input.

**Suppression comments** (each source line holds at most one; look for the exact text `// ` followed by
the keyword):

| Comment | Effect |
| --- | --- |
| `// NOLINT` | suppresses diagnostics on **this** line |
| `// NOLINTNEXTLINE` | suppresses diagnostics on the **next** line |
| `// NOLINTBEGIN` | suppresses diagnostics on this line and every line up to and including the next `// NOLINTEND` line (or the end of the file) |

`NOLINT` and `NOLINTNEXTLINE` may be followed **immediately** by `(GLOB, GLOB, ...)`: then only checks
matching one of those globs (`*` is a wildcard, spaces around entries are ignored) are suppressed;
without a list, all checks are. `NOLINTBEGIN`/`NOLINTEND` never have a list in this exercise.

**Output:** every diagnostic that is **not** suppressed, unchanged and in input order, then
`suppressed: N`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> source;
    std::string line;
    while (std::getline(std::cin, line) && line != "---") source.push_back(line);
    int suppressed = 0;
    while (std::getline(std::cin, line)) {
        std::cout << line << '\n';
    }
    std::cout << "suppressed: " << suppressed << '\n';
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

bool matches(const std::string& pattern, const std::string& text) {
    if (pattern.empty()) return text.empty();
    if (pattern[0] == '*')
        return matches(pattern.substr(1), text) || (!text.empty() && matches(pattern, text.substr(1)));
    return !text.empty() && pattern[0] == text[0] && matches(pattern.substr(1), text.substr(1));
}

std::string trim(const std::string& s) {
    std::size_t b = s.find_first_not_of(' ');
    if (b == std::string::npos) return "";
    return s.substr(b, s.find_last_not_of(' ') - b + 1);
}

// A NOLINT or NOLINTNEXTLINE marker: which checks it covers (empty list = all).
struct Rule {
    std::vector<std::string> globs;
    bool covers(const std::string& check) const {
        if (globs.empty()) return true;
        for (const auto& g : globs)
            if (matches(g, check)) return true;
        return false;
    }
};

// If `line` contains "// KEYWORD" not followed by more letters, return its rule.
std::optional<Rule> findMarker(const std::string& line, const std::string& keyword) {
    std::size_t p = line.find("// " + keyword);
    if (p == std::string::npos) return std::nullopt;
    std::size_t after = p + 3 + keyword.size();
    if (after < line.size() && std::isupper(static_cast<unsigned char>(line[after]))) return std::nullopt;
    Rule rule;
    if (after < line.size() && line[after] == '(') {
        std::size_t close = line.find(')', after);
        std::istringstream in(line.substr(after + 1, close - after - 1));
        std::string item;
        while (std::getline(in, item, ','))
            if (!trim(item).empty()) rule.globs.push_back(trim(item));
    }
    return rule;
}

int main() {
    std::vector<std::string> source;
    std::string line;
    while (std::getline(std::cin, line) && line != "---") source.push_back(line);

    // per line (1-based): rules that apply to it, and whether it is inside a BEGIN/END region
    std::vector<std::vector<Rule>> rules(source.size() + 2);
    std::vector<bool> inRegion(source.size() + 2, false);
    bool region = false;
    for (std::size_t i = 0; i < source.size(); ++i) {
        std::size_t lineNo = i + 1;
        if (findMarker(source[i], "NOLINTBEGIN")) region = true;
        inRegion[lineNo] = region;
        if (findMarker(source[i], "NOLINTEND")) region = false;
        if (auto r = findMarker(source[i], "NOLINTNEXTLINE")) rules[lineNo + 1].push_back(*r);
        else if (auto r2 = findMarker(source[i], "NOLINT")) rules[lineNo].push_back(*r2);
    }

    int suppressed = 0;
    while (std::getline(std::cin, line)) {
        std::size_t c1 = line.find(':');
        std::size_t c2 = line.find(':', c1 + 1);
        std::size_t lineNo = std::stoul(line.substr(c1 + 1, c2 - c1 - 1));
        std::string check = line.substr(line.rfind('[') + 1);
        check.pop_back();
        bool hidden = lineNo < inRegion.size() && inRegion[lineNo];
        if (lineNo < rules.size())
            for (const auto& r : rules[lineNo])
                if (r.covers(check)) hidden = true;
        if (hidden) ++suppressed;
        else std::cout << line << '\n';
    }
    std::cout << "suppressed: " << suppressed << '\n';
}
```

```hint
Pre-process the source once: for every line number, collect the suppression rules that apply to it
(`NOLINTNEXTLINE` on line `n` adds a rule to line `n + 1`) and whether it's inside a `BEGIN`/`END` region.
Then each diagnostic is a lookup.
```

```hint
Careful with prefixes: `// NOLINTNEXTLINE` also contains `// NOLINT`. Check for the longer keywords first,
or make sure the keyword isn't followed by more capital letters.
```

```stdin
int* p = NULL;  // NOLINT(modernize-use-nullptr)
int* q = NULL;
// NOLINTNEXTLINE
void f(std::string s);
void g(std::string s);  // NOLINT(bugprone-*)
---
/src/x.cpp:1:10: warning: use nullptr [modernize-use-nullptr]
/src/x.cpp:2:10: warning: use nullptr [modernize-use-nullptr]
/src/x.cpp:4:20: warning: the parameter 's' is copied for each invocation [performance-unnecessary-value-param]
/src/x.cpp:5:20: warning: the parameter 's' is copied for each invocation [performance-unnecessary-value-param]
```

```expected
/src/x.cpp:2:10: warning: use nullptr [modernize-use-nullptr]
/src/x.cpp:5:20: warning: the parameter 's' is copied for each invocation [performance-unnecessary-value-param]
suppressed: 2
```

```stdin
// NOLINTBEGIN
int a[4];
int b[4];
// NOLINTEND
int c[4];
long x = y; // NOLINT( bugprone-narrowing-* , modernize-avoid-c-arrays )
// NOLINTNEXTLINE(readability-*)
int magic = 42;
---
/src/r.cpp:2:1: warning: do not declare C-style arrays [modernize-avoid-c-arrays]
/src/r.cpp:3:1: warning: do not declare C-style arrays [modernize-avoid-c-arrays]
/src/r.cpp:5:1: warning: do not declare C-style arrays [modernize-avoid-c-arrays]
/src/r.cpp:6:10: warning: narrowing conversion [bugprone-narrowing-conversions]
/src/r.cpp:6:10: warning: narrowing conversion [cppcoreguidelines-narrowing-conversions]
/src/r.cpp:8:13: warning: 42 is a magic number [readability-magic-numbers]
/src/r.cpp:8:13: warning: 42 is a magic number [cppcoreguidelines-avoid-magic-numbers]
```

```expected
/src/r.cpp:5:1: warning: do not declare C-style arrays [modernize-avoid-c-arrays]
/src/r.cpp:6:10: warning: narrowing conversion [cppcoreguidelines-narrowing-conversions]
/src/r.cpp:8:13: warning: 42 is a magic number [cppcoreguidelines-avoid-magic-numbers]
suppressed: 4
```

```stdin
int x = 0;
// NOLINTBEGIN
int y = 1;
---
/src/z.cpp:1:5: warning: variable 'x' can be declared 'const' [misc-const-correctness]
/src/z.cpp:3:5: warning: variable 'y' can be declared 'const' [misc-const-correctness]
```

```expected hidden
/src/z.cpp:1:5: warning: variable 'x' can be declared 'const' [misc-const-correctness]
suppressed: 1
```
:::
