---
title: "Professional Workflow: Challenges"
summary: Hard problems that implement the tooling of a professional workflow - an npm-style semver range resolver, a Conventional Commits changelog and next-version calculator, GitHub Actions matrix expansion with include and exclude, a hardened binary log decoder, and a secret scanner with entropy detection.
---

Each of these problems is a small version of a tool you'll find in real release pipelines and CI systems.
The specifications follow the real tools' semantics where it matters (npm's pre-release rule, GitHub's
`include` rules, Conventional Commits), simplified where it doesn't. Read carefully: the hidden tests probe
exactly the rules that make these tools subtle.

## Warm-up: predict the output

:::quiz
Available versions: `1.2.0`, `1.9.3`, `1.10.0-beta.1`, `2.0.0`. Using npm's rules (pre-releases only match
a range that mentions a pre-release of the same version), what does `^1.2.0` resolve to?

- [ ] `2.0.0`
- [ ] `1.10.0-beta.1`
- [x] `1.9.3`
- [ ] `1.2.0`

`^1.2.0` means `>=1.2.0 <2.0.0`. `1.10.0-beta.1` is in that interval, but it's a pre-release and the range
doesn't mention any `1.10.0-...` version, so it's excluded. The highest remaining match is `1.9.3`.
:::

:::quiz
Since `v2.3.1`, the commits are: `fix(io): handle EOF`, `docs: update README`, `feat(cli): add --json`,
`fix(net): retry on reset`. What's the next version under Conventional Commits?

- [ ] `2.3.2`
- [x] `2.4.0`
- [ ] `3.0.0`
- [ ] `2.3.1`: `docs` commits don't release

The most significant change decides: one `feat` makes it a minor release, which resets the patch number.
:::

## Problems

:::exercise Semver range resolver {hard}
Implement the core of `npm install`: pick the highest available version that satisfies a range.

**Input:** first a line `available V1 V2 ...` with the published versions (valid `MAJOR.MINOR.PATCH` with
an optional `-PRERELEASE`, no build metadata; precedence as in lesson 3). Then lines `resolve RANGE`, until
the end of input.

**Ranges:** a range is one or more **comparator sets** separated by ` || `; a version satisfies the range
if it satisfies any set. A set is one or more space-separated items, all of which must hold:

| Item | Meaning |
| --- | --- |
| `1.2.3` or `=1.2.3` | exactly that version |
| `>V`, `>=V`, `<V`, `<=V` | comparison by precedence |
| `^X.Y.Z` | `>=X.Y.Z` and `<(X+1).0.0`; if `X` is 0: `<0.(Y+1).0`; if `X` and `Y` are 0: `<0.0.(Z+1)` |
| `~X.Y.Z` | `>=X.Y.Z` and `<X.(Y+1).0` |
| `X.Y.x` (or `X.Y.*`) | `>=X.Y.0` and `<X.(Y+1).0` |
| `X.x` (or `X.*`) | `>=X.0.0` and `<(X+1).0.0` |
| `*` | any version |

`V` (and `X.Y.Z` after `^` and `~`) may have a pre-release part. **Pre-release rule:** a version with a
pre-release part satisfies a set only if some item in that set was written with a pre-release version that
has the **same** `MAJOR.MINOR.PATCH` (in addition to satisfying all items).

**Output:** per query, `RANGE -> VERSION` (the highest satisfying available version), `RANGE -> none`, or
`RANGE -> invalid range` if any item doesn't match the table.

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
#include <algorithm>
#include <cctype>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

struct Version {
    long long major = 0, minor = 0, patch = 0;
    std::vector<std::string> pre;
    std::string text;
};

bool allDigits(const std::string& s) {
    return !s.empty() && std::all_of(s.begin(), s.end(), [](unsigned char c) { return std::isdigit(c); });
}

std::optional<Version> parseVersion(const std::string& text) {
    Version v;
    v.text = text;
    std::string core = text;
    if (auto dash = text.find('-'); dash != std::string::npos) {
        core = text.substr(0, dash);
        std::istringstream in(text.substr(dash + 1));
        for (std::string id; std::getline(in, id, '.');) {
            if (id.empty()) return std::nullopt;
            v.pre.push_back(id);
        }
        if (v.pre.empty()) return std::nullopt;
    }
    std::istringstream in(core);
    std::string a, b, c, extra;
    if (!std::getline(in, a, '.') || !std::getline(in, b, '.') || !std::getline(in, c, '.') || std::getline(in, extra))
        return std::nullopt;
    if (!allDigits(a) || !allDigits(b) || !allDigits(c)) return std::nullopt;
    v.major = std::stoll(a);
    v.minor = std::stoll(b);
    v.patch = std::stoll(c);
    return v;
}

int compareIds(const std::string& x, const std::string& y) {
    bool nx = allDigits(x), ny = allDigits(y);
    if (nx && ny) {
        long long a = std::stoll(x), b = std::stoll(y);
        return (a > b) - (a < b);
    }
    if (nx != ny) return nx ? -1 : 1;
    int c = x.compare(y);
    return (c > 0) - (c < 0);
}

int compare(const Version& x, const Version& y) {
    if (x.major != y.major) return x.major < y.major ? -1 : 1;
    if (x.minor != y.minor) return x.minor < y.minor ? -1 : 1;
    if (x.patch != y.patch) return x.patch < y.patch ? -1 : 1;
    if (x.pre.empty() != y.pre.empty()) return x.pre.empty() ? 1 : -1;
    for (std::size_t i = 0; i < x.pre.size() && i < y.pre.size(); ++i)
        if (int c = compareIds(x.pre[i], y.pre[i]); c != 0) return c;
    return (x.pre.size() > y.pre.size()) - (x.pre.size() < y.pre.size());
}

struct Comparator {
    std::string op;   // "=", ">", ">=", "<", "<="
    Version v;
    bool holds(const Version& x) const {
        int c = compare(x, v);
        if (op == "=") return c == 0;
        if (op == ">") return c > 0;
        if (op == ">=") return c >= 0;
        if (op == "<") return c < 0;
        return c <= 0;
    }
};

struct Set {
    std::vector<Comparator> comparators;
    std::vector<Version> preReleaseTuples;   // versions written with a pre-release part
    bool any = false;
};

Version make(long long a, long long b, long long c) { return Version{a, b, c, {}, ""}; }

bool addItem(const std::string& item, Set& set) {
    if (item == "*") {
        set.any = true;
        return true;
    }
    for (const char* op : {">=", "<=", ">", "<", "=", "^", "~"}) {
        std::string o = op;
        if (item.rfind(o, 0) != 0) continue;
        auto v = parseVersion(item.substr(o.size()));
        if (!v) return false;
        if (!v->pre.empty()) set.preReleaseTuples.push_back(*v);
        if (o == "^") {
            Version upper = v->major > 0 ? make(v->major + 1, 0, 0)
                            : v->minor > 0 ? make(0, v->minor + 1, 0)
                                           : make(0, 0, v->patch + 1);
            set.comparators.push_back({">=", *v});
            set.comparators.push_back({"<", upper});
        } else if (o == "~") {
            set.comparators.push_back({">=", *v});
            set.comparators.push_back({"<", make(v->major, v->minor + 1, 0)});
        } else {
            set.comparators.push_back({o, *v});
        }
        return true;
    }
    // X.Y.x / X.Y.* / X.x / X.* / plain version
    std::vector<std::string> parts;
    std::istringstream in(item);
    for (std::string p; std::getline(in, p, '.');) parts.push_back(p);
    auto wild = [](const std::string& p) { return p == "x" || p == "*"; };
    if (parts.size() == 3 && allDigits(parts[0]) && allDigits(parts[1]) && wild(parts[2])) {
        long long a = std::stoll(parts[0]), b = std::stoll(parts[1]);
        set.comparators.push_back({">=", make(a, b, 0)});
        set.comparators.push_back({"<", make(a, b + 1, 0)});
        return true;
    }
    if (parts.size() == 2 && allDigits(parts[0]) && wild(parts[1])) {
        long long a = std::stoll(parts[0]);
        set.comparators.push_back({">=", make(a, 0, 0)});
        set.comparators.push_back({"<", make(a + 1, 0, 0)});
        return true;
    }
    auto v = parseVersion(item);
    if (!v) return false;
    if (!v->pre.empty()) set.preReleaseTuples.push_back(*v);
    set.comparators.push_back({"=", *v});
    return true;
}

bool satisfies(const Set& set, const Version& x) {
    for (const auto& c : set.comparators)
        if (!c.holds(x)) return false;
    if (x.pre.empty()) return true;
    for (const auto& t : set.preReleaseTuples)
        if (t.major == x.major && t.minor == x.minor && t.patch == x.patch) return true;
    return false;
}

int main() {
    std::vector<Version> available;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("available ", 0) == 0) {
            std::istringstream in(line.substr(10));
            for (std::string v; in >> v;)
                if (auto parsed = parseVersion(v)) available.push_back(*parsed);
            continue;
        }
        if (line.rfind("resolve ", 0) != 0) continue;
        std::string range = line.substr(8);
        std::vector<Set> sets;
        bool valid = true;
        std::size_t start = 0;
        while (valid) {
            std::size_t bar = range.find(" || ", start);
            std::istringstream in(range.substr(start, bar == std::string::npos ? std::string::npos : bar - start));
            Set set;
            bool any = false;
            for (std::string item; in >> item;) {
                any = true;
                if (!addItem(item, set)) valid = false;
            }
            if (!any) valid = false;
            sets.push_back(set);
            if (bar == std::string::npos) break;
            start = bar + 4;
        }
        std::cout << range << " -> ";
        if (!valid) {
            std::cout << "invalid range\n";
            continue;
        }
        const Version* best = nullptr;
        for (const auto& v : available) {
            bool ok = std::any_of(sets.begin(), sets.end(), [&](const Set& s) { return satisfies(s, v); });
            if (ok && (!best || compare(v, *best) > 0)) best = &v;
        }
        std::cout << (best ? best->text : "none") << '\n';
    }
}
```

```hint
Desugar everything into plain comparators first: `^1.2.3` becomes `>=1.2.3 <2.0.0`, `1.2.x` becomes
`>=1.2.0 <1.3.0`. Then a set is just a list of comparators that must all hold, plus the list of
pre-release tuples it mentions (for the pre-release rule).
```

```hint
Check the operators longest first: `>=` before `>`, otherwise `>=1.0.0` would be parsed as `>` with the
version `=1.0.0`.
```

```hint
The precedence comparison from lesson 3 is reused unchanged; write it as a three-way `compare` returning
-1, 0 or 1 so every operator is one line.
```

```stdin
available 0.2.5 0.2.9 0.3.0 1.2.3 1.4.0 1.5.0-beta.1 2.0.0 2.1.0-rc.1
resolve ^1.2.3
resolve ~1.2.0
resolve ^0.2.5
resolve ^1.5.0-beta.0
resolve >=1.0.0 <2.0.0 || >=2.1.0-rc.0
resolve 1.x
resolve *
```

```expected
^1.2.3 -> 1.4.0
~1.2.0 -> 1.2.3
^0.2.5 -> 0.2.9
^1.5.0-beta.0 -> 1.5.0-beta.1
>=1.0.0 <2.0.0 || >=2.1.0-rc.0 -> 2.1.0-rc.1
1.x -> 1.4.0
* -> 2.0.0
```

```stdin
available 0.0.3 0.0.4 1.0.0 1.0.1 1.1.0 3.0.0-alpha.1 3.0.0-alpha.2 3.0.0
resolve ^0.0.3
resolve =1.0.0
resolve 1.0.x
resolve <1.0.0
resolve >3.0.0-alpha.1 <3.0.0
resolve ^4.0.0
resolve ^1.x
resolve >=1.1.0 <=1.0.1
```

```expected
^0.0.3 -> 0.0.3
=1.0.0 -> 1.0.0
1.0.x -> 1.0.1
<1.0.0 -> 0.0.4
>3.0.0-alpha.1 <3.0.0 -> 3.0.0-alpha.2
^4.0.0 -> none
^1.x -> invalid range
>=1.1.0 <=1.0.1 -> none
```

```stdin
available 1.0.0 2.0.0-rc.1 2.0.0-rc.2 2.0.0
resolve 2.0.0-rc.1
resolve >=2.0.0-rc.1 <2.0.0
resolve >=1.0.0 <2.0.0
resolve 1.0.0 || 2.0.0
resolve ~2.0.0-rc.1
resolve 1.*
resolve ||
resolve >=x
```

```expected hidden
2.0.0-rc.1 -> 2.0.0-rc.1
>=2.0.0-rc.1 <2.0.0 -> 2.0.0-rc.2
>=1.0.0 <2.0.0 -> 1.0.0
1.0.0 || 2.0.0 -> 2.0.0
~2.0.0-rc.1 -> 2.0.0
1.* -> 1.0.0
|| -> invalid range
>=x -> invalid range
```
:::

:::exercise Changelog and next version {hard}
Generate the release section of a changelog from Conventional Commits, and compute the next version.

**Input:** the first line is `current X.Y.Z`. Then commits, each starting with a line `commit HASH`
followed by its message lines (the first is the header), until the next `commit` line or the end of input.

**Parsing:** headers follow the Conventional Commits rules of lesson 1 (`type(scope)!: description`, type
lowercase letters, scope optional and non-empty). A commit is **breaking** if its header has `!` or a
message line starts with `BREAKING CHANGE: ` (or `BREAKING-CHANGE: `); its **breaking note** is the text after
that prefix (the first such line), or the description if there is none.

**Changelog:** sections in this order, each only if non-empty:
- `### Breaking Changes`: one entry per breaking commit, with the breaking note,
- `### Features` (`feat`), `### Bug Fixes` (`fix`), `### Performance` (`perf`), with the description.

An entry is `- **SCOPE:** TEXT (HASH7)` or `- TEXT (HASH7)` without a scope, where `HASH7` is the first 7
characters of the hash; entries are in input order. A breaking `feat`/`fix`/`perf` commit appears in both
its type's section and the breaking section. Commits of other types, and commits with invalid headers, are
**skipped**.

**Next version:** any breaking commit means a major bump, except that while `MAJOR` is 0 it's a minor bump
instead; otherwise any `feat` means a minor bump; otherwise any `fix` or `perf` means a patch bump.

**Output:** if there is a bump, `## NEXT` followed by the sections; otherwise `no release needed`. Finally
`skipped: N` (the number of skipped commits).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
    std::cout << "no release needed\nskipped: 0\n";
}
```

```cpp solution
#include <iostream>
#include <optional>
#include <string>
#include <vector>

struct Commit {
    std::string hash;
    std::vector<std::string> lines;
};

struct Parsed {
    std::string type, scope, description, hash, breakingNote;
    bool breaking = false;
};

std::optional<Parsed> parse(const Commit& c) {
    if (c.lines.empty()) return std::nullopt;
    const std::string& s = c.lines[0];
    Parsed p;
    std::size_t i = 0;
    while (i < s.size() && s[i] >= 'a' && s[i] <= 'z') p.type += s[i++];
    if (p.type.empty()) return std::nullopt;
    if (i < s.size() && s[i] == '(') {
        std::size_t close = s.find(')', i);
        if (close == std::string::npos) return std::nullopt;
        p.scope = s.substr(i + 1, close - i - 1);
        if (p.scope.empty() || p.scope.find('(') != std::string::npos) return std::nullopt;
        i = close + 1;
    }
    if (i < s.size() && s[i] == '!') {
        p.breaking = true;
        ++i;
    }
    if (s.compare(i, 2, ": ") != 0) return std::nullopt;
    p.description = s.substr(i + 2);
    if (p.description.empty()) return std::nullopt;
    for (std::size_t k = 1; k < c.lines.size(); ++k) {
        for (const char* prefix : {"BREAKING CHANGE: ", "BREAKING-CHANGE: "}) {
            std::string pre = prefix;
            if (p.breakingNote.empty() && c.lines[k].rfind(pre, 0) == 0) {
                p.breaking = true;
                p.breakingNote = c.lines[k].substr(pre.size());
            }
        }
    }
    if (p.breakingNote.empty()) p.breakingNote = p.description;
    p.hash = c.hash.substr(0, 7);
    return p;
}

std::string entry(const Parsed& p, const std::string& text) {
    std::string e = "- ";
    if (!p.scope.empty()) e += "**" + p.scope + ":** ";
    return e + text + " (" + p.hash + ")";
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    long long major, minor, patch;
    char dot;
    {
        std::string version = line.substr(line.find(' ') + 1);
        std::size_t a = version.find('.'), b = version.find('.', a + 1);
        major = std::stoll(version.substr(0, a));
        minor = std::stoll(version.substr(a + 1, b - a - 1));
        patch = std::stoll(version.substr(b + 1));
        dot = '.';
    }

    std::vector<Commit> commits;
    while (std::getline(std::cin, line)) {
        if (line.rfind("commit ", 0) == 0) commits.push_back({line.substr(7), {}});
        else if (!commits.empty()) commits.back().lines.push_back(line);
    }

    std::vector<std::string> breaking, features, fixes, performance;
    int skipped = 0;
    for (const auto& c : commits) {
        auto p = parse(c);
        bool listed = false;
        if (p && p->type == "feat") { features.push_back(entry(*p, p->description)); listed = true; }
        if (p && p->type == "fix") { fixes.push_back(entry(*p, p->description)); listed = true; }
        if (p && p->type == "perf") { performance.push_back(entry(*p, p->description)); listed = true; }
        if (p && p->breaking) { breaking.push_back(entry(*p, p->breakingNote)); listed = true; }
        if (!listed) ++skipped;
    }

    if (!breaking.empty()) {
        if (major == 0) { ++minor; patch = 0; }
        else { ++major; minor = 0; patch = 0; }
    } else if (!features.empty()) {
        ++minor;
        patch = 0;
    } else if (!fixes.empty() || !performance.empty()) {
        ++patch;
    } else {
        std::cout << "no release needed\nskipped: " << skipped << '\n';
        return 0;
    }
    std::cout << "## " << major << dot << minor << dot << patch << '\n';
    auto section = [](const char* title, const std::vector<std::string>& entries) {
        if (entries.empty()) return;
        std::cout << "### " << title << '\n';
        for (const auto& e : entries) std::cout << e << '\n';
    };
    section("Breaking Changes", breaking);
    section("Features", features);
    section("Bug Fixes", fixes);
    section("Performance", performance);
    std::cout << "skipped: " << skipped << '\n';
}
```

```hint
Split the work in three: group the input into commits, parse each commit into a small struct (type, scope,
description, breaking flag and note), then build the sections and the version from the parsed list.
```

```hint
A breaking commit of another type (say `refactor!:`) is not skipped: it appears in the breaking section.
Count a commit as skipped only if it lands in no section at all.
```

```stdin
current 2.3.1
commit 1a2b3c4d5e6f7a8b9c0d
fix(io): handle EOF in the middle of a record
commit 2b3c4d5e6f7a8b9c0d1e
docs: update README
commit 3c4d5e6f7a8b9c0d1e2f
feat(cli): add --json output
commit 4d5e6f7a8b9c0d1e2f3a
fix(net): retry on connection reset
```

```expected
## 2.4.0
### Features
- **cli:** add --json output (3c4d5e6)
### Bug Fixes
- **io:** handle EOF in the middle of a record (1a2b3c4)
- **net:** retry on connection reset (4d5e6f7)
skipped: 1
```

```stdin
current 1.9.0
commit aaaaaaa1111111
feat(api)!: remove the v1 endpoints

The v1 endpoints were deprecated in 1.6.0.
BREAKING CHANGE: clients must use /v2/ URLs
commit bbbbbbb2222222
refactor!: rename Config to Settings
commit ccccccc3333333
perf: cache compiled regexes
commit ddddddd4444444
Merge branch 'main'
```

```expected
## 2.0.0
### Breaking Changes
- **api:** clients must use /v2/ URLs (aaaaaaa)
- rename Config to Settings (bbbbbbb)
### Features
- **api:** remove the v1 endpoints (aaaaaaa)
### Performance
- cache compiled regexes (ccccccc)
skipped: 1
```

```stdin
current 0.4.2
commit 1111111aaaa
fix!: change default port to 8443
commit 2222222bbbb
chore: bump dependencies
```

```expected hidden
## 0.5.0
### Breaking Changes
- change default port to 8443 (1111111)
### Bug Fixes
- change default port to 8443 (1111111)
skipped: 1
```

```stdin
current 3.0.0
commit 0000000
test: add parser tests
commit 1111111
ci: cache ccache directory
```

```expected hidden
no release needed
skipped: 2
```

```stdin
current 1.0.0
commit abcdef0123
feat(x): first
BREAKING-CHANGE: first note
BREAKING CHANGE: second note
commit 9876543210
feat: second
```

```expected hidden
## 2.0.0
### Breaking Changes
- **x:** first note (abcdef0)
### Features
- **x:** first (abcdef0)
- second (9876543)
skipped: 0
```
:::

:::exercise GitHub Actions matrix {hard}
Expand a GitHub Actions build matrix, including its tricky `include` rules.

**Input:** lines until the end of input:
- `axis NAME V1 V2 ...`: an axis (the **original** matrix keys), in order,
- `exclude K=V ...`: an exclude entry,
- `include K=V ...`: an include entry (the pairs are kept in the order written).

**Expansion** (GitHub's documented semantics):
1. The **original combinations** are all combinations of the axis values, with the first axis varying
   slowest. With no axes there are none.
2. Each `exclude` entry removes every original combination that has all of its pairs.
3. Each `include` entry, in order, is added to every remaining original combination where it doesn't
   **overwrite an original value**: it's compatible with a combination if, for every pair `K=V` of the entry
   where `K` is an axis name, the combination's value for `K` is `V`. Its pairs are then added to that
   combination, overwriting values added by earlier includes. If the entry is compatible with **no**
   original combination, it becomes a new, separate combination (made of just its pairs), appended after all
   others. (New combinations created this way are never extended by later includes.)

**Output:** one line per combination: the original combinations first (in order), then the new ones (in
order), each as `K=V` pairs separated by `, `: axis keys first in axis order, then added keys in the order
they were first added to that combination (for a new combination: the entry's order). Then `N jobs`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "0 jobs\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

using Pairs = std::vector<std::pair<std::string, std::string>>;

struct Axis {
    std::string name;
    std::vector<std::string> values;
};

const std::string* find(const Pairs& p, const std::string& key) {
    for (const auto& [k, v] : p)
        if (k == key) return &v;
    return nullptr;
}

void set(Pairs& p, const std::string& key, const std::string& value) {
    for (auto& [k, v] : p)
        if (k == key) {
            v = value;
            return;
        }
    p.emplace_back(key, value);
}

Pairs parsePairs(std::istringstream& in) {
    Pairs pairs;
    for (std::string w; in >> w;) {
        std::size_t eq = w.find('=');
        pairs.emplace_back(w.substr(0, eq), w.substr(eq + 1));
    }
    return pairs;
}

int main() {
    std::vector<Axis> axes;
    std::vector<Pairs> excludes, includes;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        in >> cmd;
        if (cmd == "axis") {
            Axis a;
            in >> a.name;
            for (std::string v; in >> v;) a.values.push_back(v);
            axes.push_back(a);
        } else if (cmd == "exclude") {
            excludes.push_back(parsePairs(in));
        } else if (cmd == "include") {
            includes.push_back(parsePairs(in));
        }
    }

    std::vector<Pairs> combos;
    if (!axes.empty()) combos.push_back({});
    for (const auto& axis : axes) {
        std::vector<Pairs> next;
        for (const auto& c : combos)
            for (const auto& v : axis.values) {
                Pairs extended = c;
                extended.emplace_back(axis.name, v);
                next.push_back(extended);
            }
        combos = next;
    }
    std::erase_if(combos, [&](const Pairs& c) {
        return std::any_of(excludes.begin(), excludes.end(), [&](const Pairs& ex) {
            return std::all_of(ex.begin(), ex.end(), [&](const auto& kv) {
                const std::string* v = find(c, kv.first);
                return v && *v == kv.second;
            });
        });
    });

    auto isAxis = [&](const std::string& key) {
        return std::any_of(axes.begin(), axes.end(), [&](const Axis& a) { return a.name == key; });
    };
    std::vector<Pairs> extra;
    for (const auto& inc : includes) {
        bool added = false;
        for (auto& c : combos) {
            bool compatible = std::all_of(inc.begin(), inc.end(), [&](const auto& kv) {
                return !isAxis(kv.first) || *find(c, kv.first) == kv.second;
            });
            if (!compatible) continue;
            for (const auto& [k, v] : inc) set(c, k, v);
            added = true;
        }
        if (!added) extra.push_back(inc);
    }
    combos.insert(combos.end(), extra.begin(), extra.end());

    for (const auto& c : combos) {
        for (std::size_t i = 0; i < c.size(); ++i) std::cout << (i ? ", " : "") << c[i].first << '=' << c[i].second;
        std::cout << '\n';
    }
    std::cout << combos.size() << " jobs\n";
}
```

```hint
Keep each combination as an ordered list of key/value pairs (a `std::vector<std::pair<...>>`), so that
"axis keys first, then added keys in order of addition" falls out naturally: overwriting updates a pair in
place, a new key is appended.
```

```hint
Compatibility only looks at the entry's **axis** keys. A key the matrix doesn't have, like `color`, never
blocks an include; but `fruit=banana` with `fruit` as an axis blocks it for every apple and pear
combination.
```

```stdin
axis fruit apple pear
axis animal cat dog
include color=green
include color=pink animal=cat
include fruit=apple shape=circle
include fruit=banana
include fruit=banana animal=cat
```

```expected
fruit=apple, animal=cat, color=pink, shape=circle
fruit=apple, animal=dog, color=green, shape=circle
fruit=pear, animal=cat, color=pink
fruit=pear, animal=dog, color=green
fruit=banana
fruit=banana, animal=cat
6 jobs
```

```stdin
axis os ubuntu macos windows
axis compiler gcc clang
exclude os=macos compiler=gcc
exclude os=windows compiler=gcc
include os=ubuntu compiler=gcc version=14
include os=windows compiler=msvc
include experimental=true os=macos
```

```expected
os=ubuntu, compiler=gcc, version=14
os=ubuntu, compiler=clang
os=macos, compiler=clang, experimental=true
os=windows, compiler=clang
os=windows, compiler=msvc
5 jobs
```

```stdin
include os=linux
include os=linux arch=arm64
```

```expected hidden
os=linux
os=linux, arch=arm64
2 jobs
```

```stdin
axis std 17 20
include san=asan
include std=20 san=tsan
include std=23
exclude std=17
```

```expected hidden
std=20, san=tsan
std=23
2 jobs
```
:::

:::exercise Hardened binary log decoder {hard}
Decode a binary log file defensively: the file comes from devices in the field, so every length and count
in it is untrusted. All integers are **big-endian** (network byte order).

**Input:** the file's bytes as two-digit hexadecimal numbers separated by whitespace (any number per line).

**Format:**
- Header (10 bytes): the magic bytes `4c 4f 47 52` ("LOGR"), a `u16` version (must be 1), a `u32` record
  count.
- Each record: a `u32` id, a `u8` level (0 = `DEBUG`, 1 = `INFO`, 2 = `WARN`, 3 = `ERROR`), a `u16` message
  length `L`, then `L` message bytes, each a printable ASCII character (`20`-`7e`).

**Validation**, in this order:
1. Fewer than 10 bytes: `error: truncated header`.
2. Wrong magic: `error: bad magic`.
3. Version not 1: `error: unsupported version V`.
4. Count above 100000: `error: record count C exceeds limit`.
5. For record `i` (from 0), in this order: fewer than 7 bytes left for its fixed part, or fewer than `L`
   bytes left for the message: `error: record i truncated`; level above 3: `error: record i has invalid
   level LEVEL`; a non-printable message byte: `error: record i has non-printable byte 0xHH` (the first
   one, two lowercase hex digits).

**Output:** each successfully decoded record as `#ID LEVEL MESSAGE`, as soon as it's decoded. On an error,
print the error line and stop. Otherwise, after all records: `warning: N trailing bytes` if bytes remain,
then `decoded C records`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string hex;
    while (std::cin >> hex) {
    }
}
```

```cpp solution
#include <array>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

class Reader {
public:
    explicit Reader(const std::vector<std::uint8_t>& bytes) : bytes_(bytes) {}
    std::size_t remaining() const { return bytes_.size() - pos_; }
    // Reads an unsigned big-endian integer of n bytes. Precondition: remaining() >= n.
    std::uint64_t readBE(std::size_t n) {
        std::uint64_t v = 0;
        for (std::size_t i = 0; i < n; ++i) v = (v << 8) | bytes_[pos_++];
        return v;
    }
    std::uint8_t byte() { return bytes_[pos_++]; }

private:
    const std::vector<std::uint8_t>& bytes_;
    std::size_t pos_ = 0;
};

int main() {
    std::vector<std::uint8_t> bytes;
    for (std::string hex; std::cin >> hex;) bytes.push_back(static_cast<std::uint8_t>(std::stoul(hex, nullptr, 16)));

    Reader in(bytes);
    if (in.remaining() < 10) {
        std::cout << "error: truncated header\n";
        return 0;
    }
    if (in.readBE(4) != 0x4c4f4752) {
        std::cout << "error: bad magic\n";
        return 0;
    }
    if (std::uint64_t version = in.readBE(2); version != 1) {
        std::cout << "error: unsupported version " << version << '\n';
        return 0;
    }
    std::uint64_t count = in.readBE(4);
    if (count > 100000) {
        std::cout << "error: record count " << count << " exceeds limit\n";
        return 0;
    }
    constexpr std::array<const char*, 4> levels{"DEBUG", "INFO", "WARN", "ERROR"};
    for (std::uint64_t i = 0; i < count; ++i) {
        if (in.remaining() < 7) {
            std::cout << "error: record " << i << " truncated\n";
            return 0;
        }
        std::uint64_t id = in.readBE(4);
        std::uint64_t level = in.readBE(1);
        std::uint64_t length = in.readBE(2);
        if (in.remaining() < length) {
            std::cout << "error: record " << i << " truncated\n";
            return 0;
        }
        if (level > 3) {
            std::cout << "error: record " << i << " has invalid level " << level << '\n';
            return 0;
        }
        std::string message;
        for (std::uint64_t k = 0; k < length; ++k) {
            std::uint8_t b = in.byte();
            if (b < 0x20 || b > 0x7e) {
                std::cout << "error: record " << i << " has non-printable byte 0x" << std::hex << std::setw(2)
                          << std::setfill('0') << static_cast<int>(b) << '\n';
                return 0;
            }
            message += static_cast<char>(b);
        }
        std::cout << '#' << id << ' ' << levels[level] << ' ' << message << '\n';
    }
    if (in.remaining() > 0) std::cout << "warning: " << in.remaining() << " trailing bytes\n";
    std::cout << "decoded " << count << " records\n";
}
```

```hint
A tiny `Reader` class with `remaining()` and `readBE(n)` keeps every bounds check in one place. Check
`remaining()` **before** every read: compare the untrusted length with what's left, never compute an
end position that might overflow.
```

```hint
Don't reserve memory or allocate based on the declared record count (it could claim 4 billion records in a
20-byte file); that's why the count is limited and records are decoded one at a time.
```

```stdin
4c 4f 47 52 00 01 00 00 00 02
00 00 00 07 01 00 02 68 69
00 00 01 00 03 00 04 64 69 73 6b
```

```expected
#7 INFO hi
#256 ERROR disk
decoded 2 records
```

```stdin
4c 4f 47 52 00 01 00 00 00 03
00 00 00 01 02 00 03 61 62 63
00 00 00 02 00 ff ff 61
```

```expected
#1 WARN abc
error: record 1 truncated
```

```stdin
4c 4f 47 52 00 02 00 00 00 00
```

```expected hidden
error: unsupported version 2
```

```stdin
4c 4f 47 53 00 01 00 00 00 00
```

```expected hidden
error: bad magic
```

```stdin
4c 4f 47 52 00 01 ff ff ff ff 00
```

```expected hidden
error: record count 4294967295 exceeds limit
```

```stdin
4c 4f 47 52 00 01 00 00 00 02
00 00 00 05 04 00 00
```

```expected hidden
error: record 0 has invalid level 4
```

```stdin
4c 4f 47 52 00 01 00 00 00 01
00 00 00 09 02 00 03 6f 0a 6b
```

```expected hidden
error: record 0 has non-printable byte 0x0a
```

```stdin
4c 4f 47 52 00 01 00 00 00 01
00 00 00 2a 00 00 00 de ad
```

```expected hidden
#42 DEBUG
warning: 2 trailing bytes
decoded 1 records
```

```stdin
4c 4f 47 52 00 01
```

```expected hidden
error: truncated header
```
:::

:::exercise Secret scanner {hard}
Write a small secret scanner like the ones that run in pre-commit hooks and CI (gitleaks, trufflehog).

**Input:** several files. A line `=== PATH` starts a file; the following lines (numbered from 1) are its
contents, up to the next `===` line or the end of input.

**Rules**, checked on every line **except** lines containing `gitleaks:allow`:

1. **`aws-access-key`**: `AKIA` followed by exactly 16 characters from `A`-`Z` and `0`-`9`, not preceded or
   followed by a letter or digit. The secret is those 20 characters.
2. **`private-key`**: the line contains `-----BEGIN ` and, after it, `PRIVATE KEY-----`.
3. **`hardcoded-secret`**: a key, then optional spaces, `=` or `:`, optional spaces, then a quoted value
   (`"..."` or `'...'`, no escapes). The key is the maximal run of letters, digits, `_` and `-` right before
   (spaces allowed between the key and the `=`/`:`), and it matches if, lowercased, it contains `password`,
   `secret`, `token`, `apikey` or `api_key`. The value is the text between the quotes; it's ignored if it's
   empty, starts with `${`, or consists only of `*` characters. Report the first matching assignment of the
   line.
4. **`high-entropy`**: only if rules 1-3 found nothing on the line. A token is a maximal run of letters,
   digits and `+ / = _ -`. A token of at least 20 characters whose Shannon entropy
   `H = -sum(p * log2(p))` over its character frequencies is at least 4.0 bits is reported (the first one
   on the line).

**Output:** for each finding, in input order (rules in rule order for the same line):
`PATH:LINE: RULE` followed, for rules 1, 3 and 4, by `: ` and the **masked** secret: its first 4 characters
followed by `****`. Finally `N findings`, or `no secrets found`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "no secrets found\n";
}
```

```cpp solution
#include <cctype>
#include <cmath>
#include <iostream>
#include <map>
#include <optional>
#include <string>
#include <vector>

bool isAlnum(char c) { return std::isalnum(static_cast<unsigned char>(c)) != 0; }
bool isUpperOrDigit(char c) { return (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9'); }
bool isKeyChar(char c) { return isAlnum(c) || c == '_' || c == '-'; }
bool isTokenChar(char c) { return isAlnum(c) || c == '+' || c == '/' || c == '=' || c == '_' || c == '-'; }

std::string mask(const std::string& s) { return s.substr(0, 4) + "****"; }

std::optional<std::string> awsKey(const std::string& line) {
    for (std::size_t p = line.find("AKIA"); p != std::string::npos; p = line.find("AKIA", p + 1)) {
        if (p > 0 && isAlnum(line[p - 1])) continue;
        if (p + 20 > line.size()) continue;
        bool ok = true;
        for (std::size_t i = p + 4; i < p + 20; ++i) ok = ok && isUpperOrDigit(line[i]);
        if (!ok || (p + 20 < line.size() && isAlnum(line[p + 20]))) continue;
        return line.substr(p, 20);
    }
    return std::nullopt;
}

bool privateKey(const std::string& line) {
    std::size_t b = line.find("-----BEGIN ");
    return b != std::string::npos && line.find("PRIVATE KEY-----", b) != std::string::npos;
}

std::optional<std::string> hardcodedSecret(const std::string& line) {
    for (std::size_t i = 0; i < line.size(); ++i) {
        if (line[i] != '=' && line[i] != ':') continue;
        std::size_t k = i;
        while (k > 0 && line[k - 1] == ' ') --k;
        std::size_t keyEnd = k;
        while (k > 0 && isKeyChar(line[k - 1])) --k;
        std::string key = line.substr(k, keyEnd - k);
        if (key.empty()) continue;
        std::size_t v = i + 1;
        while (v < line.size() && line[v] == ' ') ++v;
        if (v >= line.size() || (line[v] != '"' && line[v] != '\'')) continue;
        std::size_t close = line.find(line[v], v + 1);
        if (close == std::string::npos) continue;
        std::string value = line.substr(v + 1, close - v - 1);
        std::string lower;
        for (char c : key) lower += static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        bool secretKey = false;
        for (const char* word : {"password", "secret", "token", "apikey", "api_key"})
            if (lower.find(word) != std::string::npos) secretKey = true;
        if (!secretKey || value.empty() || value.rfind("${", 0) == 0 || value.find_first_not_of('*') == std::string::npos)
            continue;
        return value;
    }
    return std::nullopt;
}

double entropy(const std::string& s) {
    std::map<char, int> freq;
    for (char c : s) ++freq[c];
    double h = 0;
    for (const auto& [c, n] : freq) {
        double p = static_cast<double>(n) / static_cast<double>(s.size());
        h -= p * std::log2(p);
    }
    return h;
}

std::optional<std::string> highEntropy(const std::string& line) {
    for (std::size_t i = 0; i < line.size();) {
        if (!isTokenChar(line[i])) {
            ++i;
            continue;
        }
        std::size_t start = i;
        while (i < line.size() && isTokenChar(line[i])) ++i;
        std::string token = line.substr(start, i - start);
        if (token.size() >= 20 && entropy(token) >= 4.0) return token;
    }
    return std::nullopt;
}

int main() {
    std::string path, line;
    int lineNo = 0, findings = 0;
    while (std::getline(std::cin, line)) {
        if (line.rfind("=== ", 0) == 0) {
            path = line.substr(4);
            lineNo = 0;
            continue;
        }
        ++lineNo;
        if (line.find("gitleaks:allow") != std::string::npos) continue;
        std::vector<std::string> out;
        std::string where = path + ':' + std::to_string(lineNo) + ": ";
        if (auto k = awsKey(line)) out.push_back(where + "aws-access-key: " + mask(*k));
        if (privateKey(line)) out.push_back(where + "private-key");
        if (auto s = hardcodedSecret(line)) out.push_back(where + "hardcoded-secret: " + mask(*s));
        if (out.empty())
            if (auto t = highEntropy(line)) out.push_back(where + "high-entropy: " + mask(*t));
        for (const auto& o : out) std::cout << o << '\n';
        findings += static_cast<int>(out.size());
    }
    if (findings == 0) std::cout << "no secrets found\n";
    else std::cout << findings << " findings\n";
}
```

```hint
Implement each rule as its own function returning the secret it found (or nothing), then combine them per
line. Rule 4 only runs when the other three found nothing.
```

```hint
For rule 3, scan for `=` and `:`; from each, walk left over spaces and then key characters to find the key,
and right over spaces to find an opening quote and its matching closing quote.
```

```hint
Shannon entropy: count each character, `p = count / length`, and sum `-p * std::log2(p)`. A 20-character
token with 20 different characters has entropy log2(20), about 4.32; `aaaa...` has 0.
```

```stdin
=== src/config.cpp
const char* region = "eu-west-1";
const char* key_id = "AKIAIOSFODNN7EXAMPLE";
std::string db_password = "hunter2hunter2";
std::string password_hint = "${DB_PASSWORD}";
auto token = "abc"; // gitleaks:allow
=== deploy/key.pem
-----BEGIN RSA PRIVATE KEY-----
MIIEowIBAAKCAQEA7bq0k
```

```expected
src/config.cpp:2: aws-access-key: AKIA****
src/config.cpp:3: hardcoded-secret: hunt****
deploy/key.pem:1: private-key
3 findings
```

```stdin
=== app.yaml
api_key: 'sk_live_51HxQ2bL3k9TzA7wV'
password: "****"
secretName: "prod-db"
url: https://example.com/a/b/c/d/e/f/g/h
blob: q8Zt4Kx2Lm9Pw7Rv3Ny6Hb1Jc5Gd0Fs
plain: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
=== notes.txt
AKIA1234567890ABCDEFG is too long, xAKIA1234567890ABCDEF is glued
```

```expected
app.yaml:1: hardcoded-secret: sk_l****
app.yaml:3: hardcoded-secret: prod****
app.yaml:5: high-entropy: q8Zt****
notes.txt:1: high-entropy: AKIA****
4 findings
```

```stdin
=== empty.txt
nothing to see
```

```expected hidden
no secrets found
```

```stdin
=== a.env
API_TOKEN=''
X-Auth-Token = "eyJhbGciOiJIUzI1NiJ9" ; AKIAZZZZZZZZZZZZZZZZ
-----BEGIN PUBLIC KEY-----
-----BEGIN OPENSSH PRIVATE KEY----- gitleaks:allow
-----BEGIN EC PRIVATE KEY-----
```

```expected hidden
a.env:2: aws-access-key: AKIA****
a.env:2: hardcoded-secret: eyJh****
a.env:5: private-key
3 findings
```
:::
