---
title: The Core Guidelines and Their Philosophy
summary: What the C++ Core Guidelines are, how they are organized, how to read a rule, and the philosophy section (P) that the rest builds on - express intent, rely on the type system, check at compile time.
---

## What the C++ Core Guidelines are

The **C++ Core Guidelines** are a free, open document of rules for writing modern C++, started in 2015 by
**Bjarne Stroustrup** (C++'s creator) and **Herb Sutter** (long-time chair of the ISO C++ committee) and
maintained on GitHub (`isocpp/CppCoreGuidelines`). They are not a style guide in the formatting sense.
They are about **semantics**: how to write C++ that is type-safe, resource-safe, free of leaks and
dangling pointers, and still fast.

Their stated aim is to help you use a "smaller, simpler, safer" subset of the language, supported by a
small library (the **GSL**, Guidelines Support Library) and by **tools** that check the rules
automatically. Their own summary: "within C++ is a smaller, simpler, safer language struggling to get out".

Where other guides say *how code should look*, the Core Guidelines say *what code should do*. Many teams
combine them: a style guide (Google, LLVM or their own) for naming and layout, plus the Core Guidelines
for everything else.

## How they are organized

Rules are grouped into sections with short prefixes. A rule is cited by its ID, e.g. **F.16** or **R.11**,
which is how reviewers and tools refer to them ("this violates R.11").

| Prefix | Section | Prefix | Section |
| --- | --- | --- | --- |
| **P** | Philosophy | **ES** | Expressions and statements |
| **I** | Interfaces | **Per** | Performance |
| **F** | Functions | **CP** | Concurrency and parallelism |
| **C** | Classes and class hierarchies | **E** | Error handling |
| **Enum** | Enumerations | **Con** | Constants and immutability |
| **R** | Resource management | **T** | Templates and generic programming |
| **SF** | Source files | **SL** | The standard library |
| **NL** | Naming and layout | **GSL** | Guidelines support library |
| **NR** | Non-rules and myths | **Pro** | Profiles |

This module covers the ones you use every day: P, I, F, C, R, ES, Con, E and the GSL.

## How to read a rule

Every rule has the same anatomy. Here is a condensed real one:

```text
R.11: Avoid calling new and delete explicitly

Reason       The pointer returned by new should belong to a resource handle (that can
             call delete). If the pointer returned by new is assigned to a plain/naked
             pointer, the object can be leaked.
Example      (a short piece of code showing the problem)
Alternative  Use make_unique / make_shared, or a container.
Exception    (when breaking the rule is fine, if ever)
Enforcement  (Simple) Warn on any explicit use of new and delete. Suggest using
             make_unique instead.
See also     R.20, R.22, ...
```

- **Reason** is the most important part. If you understand the reason, you know when the rule applies
  and when it doesn't.
- **Enforcement** says how a tool can check it. Rules marked "(Simple)" are mechanical, and many of them
  are implemented by **clang-tidy** (`cppcoreguidelines-*` checks, e.g.
  `cppcoreguidelines-owning-memory`, `cppcoreguidelines-pro-type-cstyle-cast`) and by MSVC's
  **C++ Core Check**.
- Some rules are explicitly **not** enforceable by tools ("Enforcement: ???"). Those are for humans in
  code review.

> **Note:** The guidelines are a large living document (500+ rules) and some sections are unfinished. Don't
> try to memorize them. Learn the philosophy and the core rules in this module, turn on the matching
> clang-tidy checks, and look rules up when a tool or a reviewer cites one.

## Philosophy: the P rules

The philosophy section explains *why* all the other rules exist. The most useful ones:

| Rule | Meaning in practice |
| --- | --- |
| **P.1** Express ideas directly in code | Use types and named functions that say what you mean: `Date`, `find_if`, not `int` and a hand-written loop. |
| **P.2** Write in ISO Standard C++ | Avoid compiler extensions unless you isolate them. |
| **P.3** Express intent | Say *what* you are doing, not only *how*: `for (const auto& x : v)` says "read every element". |
| **P.4** Ideally, a program should be statically type safe | Avoid unions, casts, varargs and array decay; use `std::variant`, `std::span`, templates. |
| **P.5** Prefer compile-time checking to run-time checking | `static_assert`, `constexpr`, concepts, strong types. |
| **P.6** What cannot be checked at compile time should be checkable at run time | Pass a `span`, not a pointer and a count you can't verify. |
| **P.7** Catch run-time errors early | Validate input at the boundary, reject bad values in constructors. |
| **P.8** Don't leak any resources | RAII for memory, files, locks, sockets. |
| **P.9** Don't waste time or space | Don't copy what you could move or reference. |
| **P.10** Prefer immutable data to mutable data | `const` and `constexpr` by default. |
| **P.11** Encapsulate messy constructs | Hide the unavoidable ugly code behind a clean interface. |
| **P.12** Use supporting tools as appropriate | Static analyzers, sanitizers, formatters. |
| **P.13** Use support libraries as appropriate | The standard library first, then well-known libraries. |

### P.1 and P.3: express intent

Compare two loops that compute the same thing:

```cpp
// How: the reader must simulate the loop to discover what it does
int i = 0;
for (; i < static_cast<int>(v.size()); ++i)
    if (v[i] == target) break;
bool found = i != static_cast<int>(v.size());

// What: the intent is the code
bool found = std::ranges::find(v, target) != v.end();
```

The algorithm version is shorter, can't have an off-by-one error, and names the operation. That is the
general pattern: prefer a **named operation** (standard algorithm, well-named function, range-for) over
an equivalent raw loop.

### P.4 and P.5: let the compiler check

A type system is a free, always-on checker. Use it:

```cpp run
#include <array>
#include <cstdint>
#include <iostream>

struct PacketHeader {
    std::uint16_t type;
    std::uint16_t length;
    std::uint32_t sequence;
};

// If someone adds a field, the build breaks here instead of corrupting the wire format at run time.
static_assert(sizeof(PacketHeader) == 8, "PacketHeader must match the 8-byte wire format");

constexpr std::array kPrimes = {2, 3, 5, 7, 11, 13};

constexpr bool all_odd_after_first(const auto& values) {
    for (std::size_t i = 1; i < values.size(); ++i)
        if (values[i] % 2 == 0) return false;
    return true;
}
static_assert(all_odd_after_first(kPrimes));   // evaluated by the compiler

int main() {
    std::cout << "header is " << sizeof(PacketHeader) << " bytes, " << kPrimes.size() << " primes\n";
}
```

```output
header is 8 bytes, 6 primes
```

A `static_assert` costs nothing at run time and turns a whole class of "someone changed X but not Y" bugs
into compile errors with a message that explains the requirement.

:::quiz
A reviewer comments "R.11" on your pull request. What should you do first?

- [ ] Ignore it: guidelines are only suggestions.
- [x] Look up R.11, read its **Reason**, and decide whether it applies to this code.
- [ ] Add a `// NOLINT` comment so the tool stops complaining.
- [ ] Rewrite the whole file.

Rule IDs are a shared vocabulary. The Reason tells you the actual risk (here: a leak from a naked `new`),
which is what you need to judge the fix. Suppressions are for the rare justified exception, with a comment
saying why.
:::

:::quiz
Which of these follow **P.5: Prefer compile-time checking to run-time checking**?

- [x] `static_assert(sizeof(Header) == 16);`
- [x] Taking a `std::chrono::milliseconds` parameter instead of an `int`.
- [ ] `assert(ptr != nullptr);`
- [x] Constraining a template with a concept: `template <std::integral T>`.

`assert` is a run-time check (valuable, but P.6 territory). The other three let the compiler reject wrong
code before it ever runs.
:::

## Exercises

:::exercise Say it with an algorithm {easy}
This function should return the index of the **first** negative reading, but the hand-written loop has
a bug: it keeps going after a match. Replace the loop with `std::find_if` (P.1, P.3), which says exactly
what we mean and stops at the first match.

**Input:** readings (integers) until the end of input.
**Output:** `first negative at index K` (0-based), or `no negative readings`.

```cpp starter
#include <iostream>
#include <vector>

int first_negative(const std::vector<int>& readings) {
    int result = -1;
    for (int i = 0; i < static_cast<int>(readings.size()); ++i) {
        if (readings[static_cast<std::size_t>(i)] < 0) result = i;
    }
    return result;
}

int main() {
    std::vector<int> readings;
    int value;
    while (std::cin >> value) readings.push_back(value);
    const int index = first_negative(readings);
    if (index < 0) std::cout << "no negative readings\n";
    else std::cout << "first negative at index " << index << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

int first_negative(const std::vector<int>& readings) {
    const auto it = std::find_if(readings.begin(), readings.end(), [](int r) { return r < 0; });
    return it == readings.end() ? -1 : static_cast<int>(it - readings.begin());
}

int main() {
    std::vector<int> readings;
    int value;
    while (std::cin >> value) readings.push_back(value);
    const int index = first_negative(readings);
    if (index < 0) std::cout << "no negative readings\n";
    else std::cout << "first negative at index " << index << '\n';
}
```

```hint
`std::find_if(first, last, predicate)` returns an iterator to the first element for which the predicate is
true, or `last`. The index is `it - readings.begin()`.
```

```stdin
5 -1 3 -7 2
```

```expected
first negative at index 1
```

```stdin
1 2 3
```

```expected
no negative readings
```

```stdin
-4 -5
```

```expected hidden
first negative at index 0
```

```checks
must \bfind_if\b :: Use std::find_if (or std::ranges::find_if).
mustnot \bfor\s*\( :: Replace the raw loop in first_negative with the algorithm.
```
:::

:::exercise Check it at compile time {medium}
This program looks up HTTP status texts with a binary search (`std::lower_bound`), which only works if
the table is **sorted by code**. Someone added an entry in the wrong place, so some lookups fail.

Make the build enforce the requirement (P.5): write a `static_assert` that checks the table is sorted by
`code`, then fix the table so it compiles. Keep the binary search.

**Input:** status codes (integers) until the end of input.
**Output:** for each code, `CODE TEXT`, or `CODE unknown`.

```cpp starter
#include <algorithm>
#include <array>
#include <iostream>
#include <string_view>

struct Status {
    int code;
    std::string_view text;
};

constexpr std::array<Status, 7> kStatuses{{
    {200, "OK"},
    {201, "Created"},
    {301, "Moved Permanently"},
    {404, "Not Found"},
    {400, "Bad Request"},
    {403, "Forbidden"},
    {500, "Internal Server Error"},
}};

std::string_view status_text(int code) {
    const auto it = std::lower_bound(kStatuses.begin(), kStatuses.end(), code,
                                     [](const Status& s, int c) { return s.code < c; });
    if (it == kStatuses.end() || it->code != code) return "unknown";
    return it->text;
}

int main() {
    int code;
    while (std::cin >> code) std::cout << code << ' ' << status_text(code) << '\n';
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <iostream>
#include <string_view>

struct Status {
    int code;
    std::string_view text;
};

constexpr std::array<Status, 7> kStatuses{{
    {200, "OK"},
    {201, "Created"},
    {301, "Moved Permanently"},
    {400, "Bad Request"},
    {403, "Forbidden"},
    {404, "Not Found"},
    {500, "Internal Server Error"},
}};

static_assert(std::ranges::is_sorted(kStatuses, {}, &Status::code),
              "kStatuses must be sorted by code for the binary search in status_text");

std::string_view status_text(int code) {
    const auto it = std::lower_bound(kStatuses.begin(), kStatuses.end(), code,
                                     [](const Status& s, int c) { return s.code < c; });
    if (it == kStatuses.end() || it->code != code) return "unknown";
    return it->text;
}

int main() {
    int code;
    while (std::cin >> code) std::cout << code << ' ' << status_text(code) << '\n';
}
```

```hint
`std::ranges::is_sorted` is `constexpr` since C++20, and it accepts a projection:
`std::ranges::is_sorted(kStatuses, {}, &Status::code)`.
```

```hint
Once the `static_assert` is in place the program stops compiling. That is the point: the compiler found
the bug. Now move `404` to where it belongs.
```

```stdin
200 404 999
```

```expected
200 OK
404 Not Found
999 unknown
```

```stdin
400 403 500
```

```expected
400 Bad Request
403 Forbidden
500 Internal Server Error
```

```stdin
201 301 100
```

```expected hidden
201 Created
301 Moved Permanently
100 unknown
```

```checks
must \bstatic_assert\b :: Enforce the sorted table with static_assert.
must \blower_bound\b :: Keep the binary search.
```
:::
