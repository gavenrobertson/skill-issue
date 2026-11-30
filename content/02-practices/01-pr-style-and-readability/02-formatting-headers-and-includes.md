---
title: Formatting, Headers and Includes
summary: Let clang-format end formatting debates, configure it with a .clang-format file, and organize headers and includes the way Google and LLVM do (include order, guards, include-what-you-use).
---

## Don't format by hand

Brace placement, indentation width and where to break long lines are the most argued-about and least
important parts of style. Professional teams settle them **once**, write the decision into a config
file, and let a tool apply it. In C++ that tool is **clang-format** (part of LLVM). It parses your code
and re-prints it according to a style, so formatting becomes a solved problem:

```console
$ clang-format -i src/*.cpp include/*.h      # format files in place
$ clang-format --dry-run --Werror src/x.cpp   # CI: fail if a file is not formatted
$ git clang-format                            # format only the lines you changed
```

Most editors (VS Code, CLion, Vim, Emacs) can run it on save. CI runs the `--dry-run --Werror` form so
unformatted code never lands.

## A .clang-format file

clang-format looks for a `.clang-format` file in the source file's directory or any parent, so you put
one at the repository root. Start from a predefined style and override only what you disagree with:

```text
# .clang-format (YAML)
BasedOnStyle: Google          # also: LLVM, Chromium, Mozilla, WebKit, Microsoft, GNU
ColumnLimit: 100              # Google and LLVM default to 80
IndentWidth: 4                # Google and LLVM use 2
AccessModifierOffset: -4      # puts public:/private: at the class's indentation
PointerAlignment: Left        # int* p   (Right gives int *p)
BreakBeforeBraces: Attach     # opening brace on the same line
AllowShortFunctionsOnASingleLine: Inline
QualifierAlignment: Left      # const int x (west const); Right gives int const x
SortIncludes: CaseSensitive
IncludeBlocks: Regroup        # regroup #includes using the categories below
IncludeCategories:
  - Regex: '^<[a-z_/]+\.h>'   # C and POSIX headers
    Priority: 2
  - Regex: '^<[a-z_]+>'       # C++ standard library
    Priority: 3
  - Regex: '.*'               # everything else
    Priority: 4
```

`clang-format --dump-config --style=Google` prints every option with its value, which is the best
documentation of what a style actually does.

When clang-format makes a hand-aligned table unreadable, switch it off for a few lines:

```cpp
// clang-format off
constexpr int kIdentity[3][3] = {
    {1, 0, 0},
    {0, 1, 0},
    {0, 0, 1},
};
// clang-format on
```

> **Tip:** Reformat a whole code base in **one separate commit** that changes nothing else, and add that
> commit's hash to a `.git-blame-ignore-revs` file. `git blame` then skips it, so history stays useful.

The big styles differ mostly in indentation, column limit and braces:

| | Google | LLVM | Stroustrup / Core Guidelines examples | Mozilla |
| --- | --- | --- | --- | --- |
| Indent | 2 spaces | 2 spaces | 4 spaces | 2 spaces |
| Column limit | 80 | 80 | ~80-100 | 80 |
| Function brace | same line | same line | **own line** | own line |
| `public:` | indented 1 space | flush left | flush left | flush left |
| Pointer `*` | `int* p` | `int *p` | `int* p` | `int* p` |

## Header files

A header declares what other files may use. A few rules are near-universal:

- **Guard every header** so including it twice is harmless. Either an include guard or `#pragma once`:

```cpp
// src/net/http_client.h, Google-style guard: <PATH>_<FILE>_H_ in capitals
#ifndef SRC_NET_HTTP_CLIENT_H_
#define SRC_NET_HTTP_CLIENT_H_

// ... declarations ...

#endif  // SRC_NET_HTTP_CLIENT_H_
```

  `#pragma once` is shorter and supported by every major compiler, but it is not standard C++; the Core
  Guidelines (SF.8) and Google ask for guards, many other projects use `#pragma once`. Pick one.
- **Headers must be self-contained**: a header should compile on its own, including what it needs.
- **Include what you use** (IWYU): if a file uses `std::string`, it includes `<string>` itself rather than
  relying on some other header happening to pull it in. Code that compiles "by accident" breaks when an
  unrelated header changes. The `include-what-you-use` tool and clang-tidy's `misc-include-cleaner` check
  this automatically.
- **Never `using namespace` in a header** (SF.7). It leaks into every file that includes it.
- **Prefer forward declarations sparingly.** `class Widget;` instead of `#include "widget.h"` can cut
  compile times when only a pointer or reference is used. LLVM encourages this; Google discourages
  forward-declaring things you don't own because it makes refactoring harder.

## Include order

Both big guides order includes in groups separated by blank lines, alphabetical within each group, but
they disagree on the direction.

**Google** (from most local to most general, but the related header comes first):

```cpp
// widget.cc
#include "ui/widget.h"          // 1. the related header

#include <sys/types.h>          // 2. C system headers
#include <unistd.h>

#include <string>               // 3. C++ standard library
#include <vector>

#include "absl/strings/str_cat.h"  // 4. other libraries

#include "ui/canvas.h"          // 5. your project's headers
#include "ui/theme.h"
```

**LLVM** (most specific to least specific): the main module header, then local/private headers, then
LLVM project headers (`"llvm/..."`, `"clang/..."`), then system headers (`<vector>`, `<cstdio>`).

Both put the **related header first** for the same reason: if `widget.h` forgot an include it needs, the
build of `widget.cc` fails immediately, instead of compiling by luck because `<string>` came earlier.

:::quiz
Why do Google and LLVM both put a source file's own header (e.g. `widget.h` in `widget.cc`) first?

- [ ] It makes compilation faster.
- [x] It proves the header is self-contained: nothing included earlier can mask a missing include.
- [ ] The standard requires it.
- [ ] It prevents the header from being included twice.

If `widget.h` uses `std::string` without including `<string>`, it only compiles in files that happened to
include `<string>` first. Including it first in `widget.cc` catches the mistake.
:::

:::quiz
Which statements about `#pragma once` are true?

- [x] It is supported by GCC, Clang and MSVC.
- [ ] It is part of the ISO C++ standard.
- [x] It does the same job as an `#ifndef`/`#define`/`#endif` include guard.
- [ ] It removes the need for headers to be self-contained.

`#pragma once` is a universally supported extension, not standard C++. Guards and `#pragma once` both
only prevent double inclusion; self-containment is a separate property.
:::

## Exercises

:::exercise Header guard from a path {easy}
Generate Google-style include guards. For a header path, the guard is the path in **uppercase** with
every character that is not a letter or digit replaced by `_`, followed by a trailing `_`.

**Input:** one path per line until the end of input.
**Output:** the guard for each path, one per line.

Example: `src/net/http_client.h` becomes `SRC_NET_HTTP_CLIENT_H_`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string path;
    while (std::getline(std::cin, path)) {
        // build and print the guard
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <string>

std::string include_guard(const std::string& path) {
    std::string guard;
    for (char c : path) {
        const unsigned char uc = static_cast<unsigned char>(c);
        guard += std::isalnum(uc) ? static_cast<char>(std::toupper(uc)) : '_';
    }
    return guard + '_';
}

int main() {
    std::string path;
    while (std::getline(std::cin, path)) {
        std::cout << include_guard(path) << '\n';
    }
}
```

```hint
`std::isalnum` and `std::toupper` from `<cctype>` take an `int` that must be a valid `unsigned char`
value, so cast `char` to `unsigned char` first.
```

```stdin
src/net/http_client.h
util.hpp
```

```expected
SRC_NET_HTTP_CLIENT_H_
UTIL_HPP_
```

```stdin
third-party/json/v2/json.h
a.b.c
```

```expected hidden
THIRD_PARTY_JSON_V2_JSON_H_
A_B_C_
```
:::

:::exercise Sort the includes {medium}
Write a tiny include sorter. Given a source file name and its `#include` lines, print them in four
groups, in this order:

1. **related header:** a `"..."` include whose file name (the part after the last `/`) is the source
   file's stem plus `.h` (for `widget.cc`, any `"…/widget.h"` or `"widget.h"`);
2. **C headers:** `<...>` includes whose name ends in `.h` (like `<stdio.h>`, `<sys/types.h>`);
3. **C++ standard headers:** `<...>` includes whose name has no `.` (like `<vector>`);
4. **project headers:** every other `"..."` include.

Within a group, sort by the text between the delimiters (plain `std::string` comparison) and drop exact
duplicates. Separate non-empty groups with one blank line; omit empty groups.

**Input:** the source file name on the first line (it contains exactly one `.`), then `#include` lines,
each exactly `#include <name>` or `#include "name"`.
**Output:** the sorted include lines.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string file;
    std::getline(std::cin, file);
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << line << '\n';
    }
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <iostream>
#include <string>
#include <vector>

struct Include {
    std::string name;   // text between the delimiters
    bool angled = false;
};

Include parse_include(const std::string& line) {
    const auto open = line.find_first_of("<\"");
    const bool angled = line[open] == '<';
    const auto close = line.find(angled ? '>' : '"', open + 1);
    return {line.substr(open + 1, close - open - 1), angled};
}

std::string file_name(const std::string& path) {
    const auto slash = path.rfind('/');
    return slash == std::string::npos ? path : path.substr(slash + 1);
}

int group_of(const Include& inc, const std::string& related) {
    if (!inc.angled) return file_name(inc.name) == related ? 0 : 3;
    const bool has_dot = inc.name.find('.') != std::string::npos;
    if (!has_dot) return 2;
    return inc.name.ends_with(".h") ? 1 : 3;
}

int main() {
    std::string file;
    std::getline(std::cin, file);
    const std::string related = file.substr(0, file.find('.')) + ".h";

    std::array<std::vector<Include>, 4> groups;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        const Include inc = parse_include(line);
        groups[static_cast<std::size_t>(group_of(inc, related))].push_back(inc);
    }

    bool first_group = true;
    for (auto& group : groups) {
        if (group.empty()) continue;
        std::ranges::sort(group, {}, &Include::name);
        auto dup = std::ranges::unique(group, {}, &Include::name);
        group.erase(dup.begin(), dup.end());
        if (!first_group) std::cout << '\n';
        first_group = false;
        for (const auto& inc : group) {
            if (inc.angled) std::cout << "#include <" << inc.name << ">\n";
            else std::cout << "#include \"" << inc.name << "\"\n";
        }
    }
}
```

```hint
Parse each line into the name and whether it used `<>` or `""`. Then a function decides the group (0 to 3)
and you push into `std::array<std::vector<...>, 4>`.
```

```hint
Sort, then remove duplicates with `std::unique` (or `std::ranges::unique`) followed by `erase`.
```

```stdin
widget.cc
#include "ui/theme.h"
#include <vector>
#include <unistd.h>
#include "ui/widget.h"
#include <string>
#include <sys/types.h>
#include "ui/canvas.h"
```

```expected
#include "ui/widget.h"

#include <sys/types.h>
#include <unistd.h>

#include <string>
#include <vector>

#include "ui/canvas.h"
#include "ui/theme.h"
```

```stdin
main.cpp
#include <iostream>
#include <iostream>
#include <algorithm>
```

```expected
#include <algorithm>
#include <iostream>
```

```stdin
parser.cpp
#include "lexer.h"
#include "parser.h"
#include <stdio.h>
#include "lexer.h"
#include "parser_test.h"
```

```expected hidden
#include "parser.h"

#include <stdio.h>

#include "lexer.h"
#include "parser_test.h"
```
:::

:::exercise Line length and whitespace lint {medium}
Every formatter also *checks*. Write a small lint pass over source lines.

**Input:** the column limit `N` on the first line, then source lines until the end of input.
**Output:** for each source line (numbered from 1), in this order, the issues it has:

- `L: too long (C > N)` if it has more than `N` characters (`C` is its length);
- `L: tab character` if it contains a tab;
- `L: trailing whitespace` if it ends with a space or a tab.

Finally print `N issue(s)` with the total, or `clean` if there were none.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::size_t limit = 0;
    std::cin >> limit;
    std::string line;
    std::getline(std::cin, line);   // rest of the first line
    while (std::getline(std::cin, line)) {
    }
    std::cout << "clean\n";
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::size_t limit = 0;
    std::cin >> limit;
    std::string line;
    std::getline(std::cin, line);

    int issues = 0;
    int line_number = 0;
    while (std::getline(std::cin, line)) {
        ++line_number;
        if (line.size() > limit) {
            std::cout << line_number << ": too long (" << line.size() << " > " << limit << ")\n";
            ++issues;
        }
        if (line.find('\t') != std::string::npos) {
            std::cout << line_number << ": tab character\n";
            ++issues;
        }
        if (!line.empty() && (line.back() == ' ' || line.back() == '\t')) {
            std::cout << line_number << ": trailing whitespace\n";
            ++issues;
        }
    }
    if (issues == 0) std::cout << "clean\n";
    else std::cout << issues << " issue(s)\n";
}
```

```hint
After `std::cin >> limit`, the newline is still in the stream; one `std::getline` discards it.
```

```stdin
20
int main() {
    return 0;
}
```

```expected
clean
```

```stdin
16
int x = 1;   
	int y = 2;
const int answer_to_everything = 42;
```

```expected
1: trailing whitespace
2: tab character
3: too long (36 > 16)
3 issue(s)
```

```stdin
5
abcde
abcdef	
```

```expected hidden
2: too long (7 > 5)
2: tab character
2: trailing whitespace
3 issue(s)
```
:::
