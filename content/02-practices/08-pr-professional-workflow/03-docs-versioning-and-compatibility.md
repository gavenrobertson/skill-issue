---
title: Documentation, Versioning and Compatibility
summary: Writing the documentation people actually read - Doxygen comments for contracts, READMEs, design docs and changelogs - and promising compatibility responsibly with semantic versioning, including the difference between API and ABI breaks, deprecation, and how to choose the next version number.
---

Code that only its author can use doesn't scale beyond one person. This lesson covers the two ways a
project communicates with its users: **documentation** (what it does and how to use it) and **versions**
(what changed, and whether upgrading is safe).

## Documenting interfaces with Doxygen

**Doxygen** (and tools built on it, like Sphinx with Breathe) turns specially formatted comments into HTML
reference documentation, and IDEs show the same comments on hover. Document the **contract**, not the
implementation:

```cpp
/// @brief Parses an order line of the form "id,product,quantity".
///
/// @param line      the text to parse; must not contain a newline
/// @param strict    if true, unknown trailing fields are an error
/// @return the parsed order, or std::nullopt if the line is malformed
/// @throws std::out_of_range if the quantity doesn't fit in 32 bits
/// @note Thread-safe: has no shared state.
///
/// @code
/// auto order = parse_order("17,widget,3", false);
/// @endcode
std::optional<Order> parse_order(std::string_view line, bool strict);
```

What's worth writing down is what the signature can't say:

- **Preconditions and postconditions**: valid ranges, "must not be empty", "returns a sorted vector".
- **Units**: milliseconds or seconds? Bytes or kilobytes? (Better yet, use types: `std::chrono::milliseconds`.)
- **Ownership and lifetime**: does it keep a reference to the argument? Who frees the returned pointer?
- **Errors**: what happens on bad input, which exceptions.
- **Thread safety** and **complexity**, when they matter.

Don't restate the obvious (`/// Gets the name.` on `getName()`), and keep comments next to the code they
describe so they're updated together. Doxygen's `WARN_IF_UNDOCUMENTED` and `WARN_NO_PARAMDOC` options (and
clang's `-Wdocumentation`) catch parameters that were renamed but not re-documented.

## READMEs, design docs and changelogs

- **README**: what the project is, a minimal example, how to build and test it (the exact commands),
  requirements (compiler versions, dependencies), where to get help, the license. A new team member should
  get from clone to running tests in minutes.
- **Design documents** (or **ADRs**, architecture decision records): for a significant change, write the
  context, the options considered, the decision and its consequences *before* building it. Review the
  design like code. Six months later, the ADR answers "why on earth is it done this way?".
- **CHANGELOG**: a human-readable list of notable changes per release, grouped by kind
  (`Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, `Security`), newest first. It can be generated
  from Conventional Commits (this module's challenges), but should be edited for humans.

## Semantic versioning

**Semantic Versioning** (SemVer 2.0.0) gives version numbers a meaning: `MAJOR.MINOR.PATCH`.

| Increment | When | Example |
| --- | --- | --- |
| `MAJOR` | incompatible changes: code or binaries that worked may break | `2.4.1` → `3.0.0` |
| `MINOR` | new functionality, backwards compatible | `2.4.1` → `2.5.0` |
| `PATCH` | backwards-compatible bug fixes only | `2.4.1` → `2.4.2` |

Lower parts reset to zero when a higher part increases. `0.y.z` is for initial development: anything may
change at any time. Extras:

- A **pre-release** is marked with a hyphen: `3.0.0-alpha`, `3.0.0-rc.2`. It has **lower** precedence than
  the release: `3.0.0-rc.2 < 3.0.0`.
- **Build metadata** follows a plus: `3.0.0+20261130.a1b2c3d`. It's **ignored** for precedence.

**Precedence** (which version is newer) compares `MAJOR`, `MINOR`, `PATCH` numerically. If they're equal, a
version **without** a pre-release is greater. Two pre-releases are compared identifier by identifier
(split at dots): numeric identifiers compare numerically, alphanumeric ones in ASCII order, a numeric one is
always lower than an alphanumeric one, and if all compared identifiers are equal, the version with more
identifiers is greater:

```text
1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-alpha.beta < 1.0.0-beta < 1.0.0-beta.2 < 1.0.0-beta.11 < 1.0.0-rc.1 < 1.0.0
```

(Note `beta.2 < beta.11`: numeric identifiers compare as numbers, not text.)

## API versus ABI compatibility

For C++ libraries, "compatible" has two levels:

- **API (source) compatibility**: code that compiled against the old version still compiles (and means
  the same thing) against the new one.
- **ABI (binary) compatibility**: binaries compiled against the old version still work when the new
  version of the **shared library** is dropped in, without recompiling.

C++ makes ABI compatibility easy to break, because class layouts, vtables and mangled names are baked into
every client binary (the Systems track's "ODR and ABI" lesson goes deep):

| Change | API | ABI |
| --- | --- | --- |
| add a new free function or class | compatible | compatible |
| add a non-virtual member function | compatible | compatible |
| add an enumerator at the end of an enum | compatible | compatible |
| fix a bug inside a function in a `.cpp` | compatible | compatible |
| add a default argument to an existing parameter | compatible | compatible (the call site supplies it) |
| add a new parameter with a default value | compatible (mostly) | **breaking**: the mangled name changes |
| add a data member, reorder or change the type of members (even private ones) | compatible | **breaking**: size and layout change |
| add a virtual function | compatible | **breaking**: the vtable layout changes |
| remove or rename a function, change a parameter type | **breaking** | **breaking** |

If you promise ABI stability (most system libraries do; many header-heavy libraries don't), an ABI break
needs a new **major** version (and a new **soname** for shared libraries). Techniques that keep the ABI
stable: pimpl (module 5), not exposing data members, adding new virtual functions only in new interfaces,
and versioned inline namespaces.

### Deprecation

Don't remove things without warning. Mark them, keep them for at least one minor release, and remove them in
the next major:

```cpp
[[deprecated("use parse_order(std::string_view, bool) instead")]]
Order* parse_order_c(const char* line);
```

Callers get a compiler warning that says what to do, and the changelog's `Deprecated` section announces it.

## Common mistakes

- Documenting what the code does line by line instead of the contract.
- READMEs whose build instructions stopped working three versions ago (test them in CI).
- Breaking changes in a minor release ("it's just a small change to a private member").
- Version numbers chosen by feel instead of by what changed.
- Removing deprecated APIs without a major version bump.

:::quiz
Which of these versions has the **highest** precedence?

- [ ] `2.0.0-rc.10`
- [ ] `2.0.0-rc.9`
- [x] `2.0.0+build.5`
- [ ] `2.0.0-rc.10+build.99`

A release has higher precedence than any of its pre-releases, and build metadata is ignored. (Among the
pre-releases, `rc.10 > rc.9`, because numeric identifiers compare as numbers.)
:::

:::quiz
A library at `4.2.3` that promises ABI stability adds a new private data member to a public class (to fix a
bug). What should the next version be?

- [ ] `4.2.4`: it's a bug fix and the API didn't change
- [ ] `4.3.0`
- [x] `5.0.0`: the class's size changed, so old binaries break
- [ ] Any of them: private members don't matter

Client code compiled against `4.2.3` allocated objects of the old size and accesses members at the old
offsets. Without pimpl, even private members are part of the ABI.
:::

:::exercise Check the @param docs {easy}
Write a check like Doxygen's `WARN_NO_PARAMDOC`: compare a function's parameters with its documentation.

**Input:** documentation comment lines (each starting with `///`), then one line with the declaration
`RETURN_TYPE NAME(PARAMETERS);`.

**Parameters:** split the text between the outermost parentheses at commas that are not nested inside
`<>` or `()`. In each parameter, drop any default value (from the first `=` at nesting level zero), then
the name is the last identifier (letters, digits, `_`). An empty parameter list (or `void`) has no
parameters.

**Documentation:** a doc line documents parameter `X` if, after `///` and optional spaces, it starts with
`@param X` or `@param[...] X` (such as `@param[in] X`). A line starting with `@return` documents the
return value.

**Output:** in this order: `missing @param NAME` for each undocumented parameter (in signature order),
`unknown @param NAME` for each documented name that isn't a parameter (in documentation order),
`missing @return` if the return type isn't `void` and there's no `@return` line. If there is nothing to
report, print `ok`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> docs;
    std::string line, declaration;
    while (std::getline(std::cin, line)) {
        if (line.rfind("///", 0) == 0) docs.push_back(line);
        else declaration = line;
    }
    std::cout << "ok\n";
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <string>
#include <vector>

bool isIdentChar(char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '_'; }

std::vector<std::string> parameterNames(const std::string& decl) {
    std::size_t open = decl.find('(');
    std::size_t close = decl.rfind(')');
    std::string inside = decl.substr(open + 1, close - open - 1);
    std::vector<std::string> pieces;
    std::string current;
    int depth = 0;
    for (char c : inside) {
        if (c == '<' || c == '(') ++depth;
        if (c == '>' || c == ')') --depth;
        if (c == ',' && depth == 0) {
            pieces.push_back(current);
            current.clear();
        } else {
            current += c;
        }
    }
    pieces.push_back(current);

    std::vector<std::string> names;
    for (std::string p : pieces) {
        depth = 0;
        for (std::size_t i = 0; i < p.size(); ++i) {
            if (p[i] == '<' || p[i] == '(') ++depth;
            if (p[i] == '>' || p[i] == ')') --depth;
            if (p[i] == '=' && depth == 0) {
                p.erase(i);
                break;
            }
        }
        std::size_t end = p.size();
        while (end > 0 && !isIdentChar(p[end - 1])) --end;
        std::size_t begin = end;
        while (begin > 0 && isIdentChar(p[begin - 1])) --begin;
        std::string name = p.substr(begin, end - begin);
        if (!name.empty() && name != "void") names.push_back(name);
    }
    return names;
}

int main() {
    std::vector<std::string> docs;
    std::string line, declaration;
    while (std::getline(std::cin, line)) {
        if (line.rfind("///", 0) == 0) docs.push_back(line);
        else if (!line.empty()) declaration = line;
    }

    std::vector<std::string> documented;
    bool hasReturn = false;
    for (const auto& d : docs) {
        std::size_t start = d.find_first_not_of(' ', 3);
        if (start == std::string::npos) continue;
        std::string text = d.substr(start);
        if (text.rfind("@return", 0) == 0) hasReturn = true;
        if (text.rfind("@param", 0) != 0) continue;
        std::size_t i = 6;
        if (i < text.size() && text[i] == '[') i = text.find(']', i) + 1;
        while (i < text.size() && text[i] == ' ') ++i;
        std::size_t j = i;
        while (j < text.size() && isIdentChar(text[j])) ++j;
        documented.push_back(text.substr(i, j - i));
    }

    std::vector<std::string> params = parameterNames(declaration);
    std::string returnType = declaration.substr(0, declaration.find('('));
    returnType = returnType.substr(0, returnType.find_last_of(' '));   // drop the function name

    std::vector<std::string> problems;
    for (const auto& p : params)
        if (std::find(documented.begin(), documented.end(), p) == documented.end()) problems.push_back("missing @param " + p);
    for (const auto& d : documented)
        if (std::find(params.begin(), params.end(), d) == params.end()) problems.push_back("unknown @param " + d);
    if (returnType != "void" && !hasReturn) problems.push_back("missing @return");

    if (problems.empty()) std::cout << "ok\n";
    for (const auto& p : problems) std::cout << p << '\n';
}
```

```hint
Splitting parameters at commas only works at nesting depth zero: `std::map<int, std::string> m` contains a
comma that isn't a separator. Track the depth while scanning: `<` and `(` increase it, `>` and `)`
decrease it.
```

```hint
The name of a parameter is the last identifier after removing the default value: in
`const std::vector<int>& values = {}`, that's `values`.
```

```stdin
/// @brief Parses an order line.
/// @param line the text to parse
/// @param strict reject unknown fields
/// @return the order, if valid
std::optional<Order> parse_order(std::string_view line, bool strict);
```

```expected
ok
```

```stdin
/// @brief Copies items.
/// @param[in] source where to read from
/// @param[out] dest where to write
/// @param count how many
void copy_items(const std::map<int, std::string>& source, std::vector<Item>& destination, std::size_t limit = std::min(10, 20));
```

```expected
missing @param destination
missing @param limit
unknown @param dest
unknown @param count
```

```stdin
/// Starts the engine.
void start();
```

```expected hidden
ok
```

```stdin
/// @param   x   the x coordinate
int norm(int x, int y);
```

```expected hidden
missing @param y
missing @return
```
:::

:::exercise Sort by semantic version precedence {medium}
Sort versions the way package managers do.

**Input:** version strings, one per line, until the end of input.

**Valid versions** (simplified SemVer 2.0.0): `MAJOR.MINOR.PATCH`, each a number without leading zeros (`0`
is fine, `01` isn't), optionally followed by `-PRERELEASE` and then optionally `+BUILD`. `PRERELEASE` and
`BUILD` are dot-separated identifiers, each non-empty and made of `0`-`9`, `A`-`Z`, `a`-`z` and `-`; a
**numeric** pre-release identifier (all digits) must not have leading zeros. Numbers fit in a `long long`.

**Precedence:** as in the lesson (major, minor, patch numerically; a release beats its pre-releases;
pre-release identifiers compared one by one, numeric numerically, alphanumeric in ASCII order, numeric
before alphanumeric, more identifiers win when all else is equal; build metadata ignored).

**Output:** the valid versions in ascending precedence (versions of equal precedence keep their input
order), then `invalid: VERSION` for each invalid one, in input order.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> versions;
    std::string line;
    while (std::getline(std::cin, line)) versions.push_back(line);
    for (const auto& v : versions) std::cout << v << '\n';
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

struct Version {
    std::string text;
    long long major, minor, patch;
    std::vector<std::string> pre;
};

bool allDigits(const std::string& s) {
    return !s.empty() && std::all_of(s.begin(), s.end(), [](unsigned char c) { return std::isdigit(c); });
}

bool validNumber(const std::string& s) { return allDigits(s) && (s.size() == 1 || s[0] != '0') && s.size() <= 18; }

std::optional<std::vector<std::string>> identifiers(const std::string& s, bool checkLeadingZeros) {
    std::vector<std::string> ids;
    std::string id;
    std::istringstream in(s);
    std::size_t parts = 0;
    while (std::getline(in, id, '.')) {
        ++parts;
        if (id.empty()) return std::nullopt;
        for (unsigned char c : id)
            if (!std::isalnum(c) && c != '-') return std::nullopt;
        if (checkLeadingZeros && allDigits(id) && id.size() > 1 && id[0] == '0') return std::nullopt;
        ids.push_back(id);
    }
    if (s.empty() || s.back() == '.' || parts == 0) return std::nullopt;
    return ids;
}

std::optional<Version> parse(const std::string& text) {
    std::string rest = text;
    if (auto plus = rest.find('+'); plus != std::string::npos) {
        if (!identifiers(rest.substr(plus + 1), false)) return std::nullopt;
        rest.erase(plus);
    }
    std::vector<std::string> pre;
    if (auto dash = rest.find('-'); dash != std::string::npos) {
        auto ids = identifiers(rest.substr(dash + 1), true);
        if (!ids) return std::nullopt;
        pre = *ids;
        rest.erase(dash);
    }
    std::istringstream in(rest);
    std::string a, b, c, extra;
    if (!std::getline(in, a, '.') || !std::getline(in, b, '.') || !std::getline(in, c, '.') || std::getline(in, extra))
        return std::nullopt;
    if (!validNumber(a) || !validNumber(b) || !validNumber(c)) return std::nullopt;
    return Version{text, std::stoll(a), std::stoll(b), std::stoll(c), pre};
}

// <0, 0, >0
int compareIds(const std::string& x, const std::string& y) {
    bool nx = allDigits(x), ny = allDigits(y);
    if (nx && ny) {
        long long a = std::stoll(x), b = std::stoll(y);
        return (a > b) - (a < b);
    }
    if (nx != ny) return nx ? -1 : 1;
    return x.compare(y) < 0 ? -1 : (x.compare(y) > 0 ? 1 : 0);
}

bool less(const Version& x, const Version& y) {
    if (x.major != y.major) return x.major < y.major;
    if (x.minor != y.minor) return x.minor < y.minor;
    if (x.patch != y.patch) return x.patch < y.patch;
    if (x.pre.empty() || y.pre.empty()) return !x.pre.empty() && y.pre.empty();
    for (std::size_t i = 0; i < x.pre.size() && i < y.pre.size(); ++i)
        if (int c = compareIds(x.pre[i], y.pre[i]); c != 0) return c < 0;
    return x.pre.size() < y.pre.size();
}

int main() {
    std::vector<Version> valid;
    std::vector<std::string> invalid;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (auto v = parse(line)) valid.push_back(*v);
        else invalid.push_back(line);
    }
    std::stable_sort(valid.begin(), valid.end(), less);
    for (const auto& v : valid) std::cout << v.text << '\n';
    for (const auto& s : invalid) std::cout << "invalid: " << s << '\n';
}
```

```hint
Parse from the outside in: cut off `+BUILD` first (at the first `+`), then `-PRERELEASE` (at the first `-`
of what remains), and what's left must be exactly three valid numbers.
```

```hint
Write the comparison as a strict "less than" and use `std::stable_sort`, so versions that differ only in
build metadata stay in input order.
```

```stdin
1.0.0
1.0.0-rc.1
1.0.0-alpha
1.0.0-beta.11
1.0.0-alpha.beta
1.0.0-beta.2
1.0.0-alpha.1
0.9.12
1.0.0-beta
```

```expected
0.9.12
1.0.0-alpha
1.0.0-alpha.1
1.0.0-alpha.beta
1.0.0-beta
1.0.0-beta.2
1.0.0-beta.11
1.0.0-rc.1
1.0.0
```

```stdin
2.10.0
2.9.0
2.9.0+build.7
10.0.0
2.9.0+build.1
01.2.3
1.2
1.2.3-
1.2.3-01
1.2.3-0a
1.2.3+
v1.2.3
```

```expected
1.2.3-0a
2.9.0
2.9.0+build.7
2.9.0+build.1
2.10.0
10.0.0
invalid: 01.2.3
invalid: 1.2
invalid: 1.2.3-
invalid: 1.2.3-01
invalid: 1.2.3+
invalid: v1.2.3
```

```stdin
1.0.0-x-y-z.--
1.0.0-0.3.7
1.0.0-1
1.0.0-a..b
1.0.0-A
1.0.0-a
```

```expected hidden
1.0.0-0.3.7
1.0.0-1
1.0.0-A
1.0.0-a
1.0.0-x-y-z.--
invalid: 1.0.0-a..b
```
:::

:::exercise API or ABI break? {medium}
Classify a release's changes and compute the next version for a library that promises both API and ABI
stability within a major version.

**Input:** the current version `MAJOR.MINOR.PATCH` on the first line, then one change per line:

| Change | API | ABI | Kind |
| --- | --- | --- | --- |
| `add-function` | compatible | compatible | addition |
| `add-class` | compatible | compatible | addition |
| `add-member-function` | compatible | compatible | addition |
| `add-enumerator-at-end` | compatible | compatible | addition |
| `add-default-argument` | compatible | compatible | addition |
| `add-parameter-with-default` | compatible | breaking | addition |
| `add-virtual-function` | compatible | breaking | addition |
| `add-data-member` | compatible | breaking | change |
| `reorder-data-members` | compatible | breaking | change |
| `fix-implementation` | compatible | compatible | fix |
| `remove-function` | breaking | breaking | change |
| `rename-function` | breaking | breaking | change |
| `change-parameter-type` | breaking | breaking | change |

**Output:** for each change, `CHANGE: API compatible|breaking, ABI compatible|breaking`, or
`CHANGE: unknown change` for anything not in the table (it doesn't affect the version). Then
`next version: X.Y.Z`: a **major** bump if any change breaks the API or the ABI; otherwise a **minor** bump
if any change is an addition; otherwise a **patch** bump if any change is a fix; otherwise (only unknown
changes) the version stays the same. A major bump resets minor and patch to 0; a minor bump resets patch.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string version;
    std::cin >> version;
    std::string change;
    while (std::cin >> change) {
    }
    std::cout << "next version: " << version << '\n';
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

struct Effect {
    bool apiBreaking;
    bool abiBreaking;
    enum class Kind { Addition, Change, Fix } kind;
};

int main() {
    using K = Effect::Kind;
    const std::map<std::string, Effect> table{
        {"add-function", {false, false, K::Addition}},
        {"add-class", {false, false, K::Addition}},
        {"add-member-function", {false, false, K::Addition}},
        {"add-enumerator-at-end", {false, false, K::Addition}},
        {"add-default-argument", {false, false, K::Addition}},
        {"add-parameter-with-default", {false, true, K::Addition}},
        {"add-virtual-function", {false, true, K::Addition}},
        {"add-data-member", {false, true, K::Change}},
        {"reorder-data-members", {false, true, K::Change}},
        {"fix-implementation", {false, false, K::Fix}},
        {"remove-function", {true, true, K::Change}},
        {"rename-function", {true, true, K::Change}},
        {"change-parameter-type", {true, true, K::Change}},
    };

    long long major, minor, patch;
    char dot;
    std::cin >> major >> dot >> minor >> dot >> patch;

    bool breaking = false, addition = false, fix = false;
    std::string change;
    while (std::cin >> change) {
        auto it = table.find(change);
        if (it == table.end()) {
            std::cout << change << ": unknown change\n";
            continue;
        }
        const Effect& e = it->second;
        std::cout << change << ": API " << (e.apiBreaking ? "breaking" : "compatible") << ", ABI "
                  << (e.abiBreaking ? "breaking" : "compatible") << '\n';
        breaking = breaking || e.apiBreaking || e.abiBreaking;
        addition = addition || e.kind == K::Addition;
        fix = fix || e.kind == K::Fix;
    }
    if (breaking) {
        ++major;
        minor = patch = 0;
    } else if (addition) {
        ++minor;
        patch = 0;
    } else if (fix) {
        ++patch;
    }
    std::cout << "next version: " << major << '.' << minor << '.' << patch << '\n';
}
```

```hint
Put the table in a `std::map<std::string, Effect>` and collect three flags while reading: anything
breaking, any addition, any fix. The bump is decided by the most severe flag.
```

```stdin
4.2.3
fix-implementation
add-function
```

```expected
fix-implementation: API compatible, ABI compatible
add-function: API compatible, ABI compatible
next version: 4.3.0
```

```stdin
4.2.3
add-member-function
add-data-member
fix-implementation
```

```expected
add-member-function: API compatible, ABI compatible
add-data-member: API compatible, ABI breaking
fix-implementation: API compatible, ABI compatible
next version: 5.0.0
```

```stdin
0.9.9
fix-implementation
refactor-internals
```

```expected hidden
fix-implementation: API compatible, ABI compatible
refactor-internals: unknown change
next version: 0.9.10
```

```stdin
1.0.0
add-virtual-function
```

```expected hidden
add-virtual-function: API compatible, ABI breaking
next version: 2.0.0
```

```stdin
3.1.4
improve-docs
```

```expected hidden
improve-docs: unknown change
next version: 3.1.4
```
:::
