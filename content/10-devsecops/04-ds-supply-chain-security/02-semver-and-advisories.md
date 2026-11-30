---
title: Versions, Ranges and Advisory Matching
summary: Semantic versioning precedence including pre-releases, version range syntax, and how OSV-style vulnerability advisories describe affected versions with introduced, fixed and last_affected events - and how to match them correctly.
---

"Are we affected by this advisory?" sounds like a string comparison. It isn't: `1.10.0` is newer than
`1.9.0`, `2.0.0-rc.1` is older than `2.0.0`, and an advisory may say "introduced in 1.2.0, fixed in 1.4.3,
reintroduced in 2.0.0, fixed in 2.1.1". Getting version logic wrong means false alarms (noise that trains
people to ignore the scanner) or, worse, missed vulnerabilities. This lesson builds the version machinery
every SCA tool contains.

## Semantic versioning

**SemVer 2.0.0** versions look like `MAJOR.MINOR.PATCH[-PRERELEASE][+BUILD]`:

- `MAJOR`, `MINOR`, `PATCH` are non-negative integers **without leading zeros**
- the optional **pre-release** is a dot-separated list of identifiers (`alpha`, `rc.1`, `beta.11`) made of
  `[0-9A-Za-z-]`; numeric identifiers have no leading zeros
- the optional **build metadata** after `+` is ignored for precedence (`1.0.0+linux` equals `1.0.0+mac`)

**Precedence** (which version is newer):

1. compare `MAJOR`, `MINOR`, `PATCH` **numerically**
2. a version **with** a pre-release is **lower** than the same version without one: `1.0.0-rc.1 < 1.0.0`
3. two pre-releases compare identifier by identifier: numeric identifiers numerically, alphanumeric ones
   in ASCII order, a numeric identifier is lower than an alphanumeric one, and if all shared identifiers
   are equal the shorter list is lower

```text
1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-alpha.beta < 1.0.0-beta < 1.0.0-beta.2 < 1.0.0-beta.11 < 1.0.0-rc.1 < 1.0.0
```

```cpp run
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Version {
    long long major = 0, minor = 0, patch = 0;
    std::vector<std::string> pre;
};

Version parse(const std::string& s) {
    Version v;
    std::string core = s.substr(0, s.find_first_of("-+"));
    char dot;
    std::istringstream(core) >> v.major >> dot >> v.minor >> dot >> v.patch;
    auto dash = s.find('-');
    if (dash != std::string::npos && dash < s.find('+')) {
        std::istringstream pre(s.substr(dash + 1, s.find('+') - dash - 1));
        for (std::string id; std::getline(pre, id, '.');) v.pre.push_back(id);
    }
    return v;
}

bool numeric(const std::string& s) { return s.find_first_not_of("0123456789") == std::string::npos; }

int compare(const Version& a, const Version& b) {
    for (auto [x, y] : {std::pair{a.major, b.major}, {a.minor, b.minor}, {a.patch, b.patch}})
        if (x != y) return x < y ? -1 : 1;
    if (a.pre.empty() || b.pre.empty()) return a.pre.empty() == b.pre.empty() ? 0 : (a.pre.empty() ? 1 : -1);
    for (std::size_t i = 0; i < a.pre.size() && i < b.pre.size(); ++i) {
        const std::string &x = a.pre[i], &y = b.pre[i];
        if (x == y) continue;
        bool nx = numeric(x), ny = numeric(y);
        if (nx && ny) return std::stoll(x) < std::stoll(y) ? -1 : 1;
        if (nx != ny) return nx ? -1 : 1;
        return x < y ? -1 : 1;
    }
    return a.pre.size() == b.pre.size() ? 0 : (a.pre.size() < b.pre.size() ? -1 : 1);
}

int main() {
    for (auto [a, b] : {std::pair<std::string, std::string>{"1.9.0", "1.10.0"}, {"2.0.0-rc.1", "2.0.0"},
                        {"1.0.0-beta.2", "1.0.0-beta.11"}, {"1.0.0+linux", "1.0.0+mac"}}) {
        int c = compare(parse(a), parse(b));
        std::cout << a << (c < 0 ? " < " : c > 0 ? " > " : " == ") << b
                  << "   (as strings: " << a << (a < b ? " < " : " > ") << b << ")\n";
    }
}
```

```output
1.9.0 < 1.10.0   (as strings: 1.9.0 > 1.10.0)
2.0.0-rc.1 < 2.0.0   (as strings: 2.0.0-rc.1 > 2.0.0)
1.0.0-beta.2 < 1.0.0-beta.11   (as strings: 1.0.0-beta.2 > 1.0.0-beta.11)
1.0.0+linux == 1.0.0+mac   (as strings: 1.0.0+linux < 1.0.0+mac)
```

Every line where the two comparisons disagree is a bug in any tool that compares versions as strings.

> **Warning:** Not every ecosystem uses SemVer. Debian versions have epochs and `~` (`1:2.3~rc1-4`), Python
> follows PEP 440, and many C++ libraries use date versions or tags like `v1.3.1`. OSV records the
> ecosystem precisely so that each one is compared with its own rules. Never compare versions from
> different ecosystems with the same function.

## Version ranges

Manifests and advisories describe sets of versions with **ranges**. The npm/Cargo-style syntax is the most
common:

| Range | Means |
| --- | --- |
| `>=1.2.0 <2.0.0` | both comparators (space = AND) |
| `^1.2.3` | `>=1.2.3 <2.0.0`: compatible updates within the major version |
| `^0.2.3` | `>=0.2.3 <0.3.0`: for 0.x, the minor version is the breaking one |
| `~1.2.3` | `>=1.2.3 <1.3.0`: patch updates only |
| `<1.0.0 \|\| >=1.4.2` | either side (`\|\|` = OR) |

Pre-releases get special treatment: `1.3.0-beta` is less than `2.0.0`, but nobody who wrote `^1.2.3` meant
to opt into betas. npm's rule: a pre-release version only satisfies a range if some comparator in the same
`||` branch has a pre-release on the **same** `MAJOR.MINOR.PATCH`.

## Advisories: OSV

The **OSV** format (used by osv.dev, GitHub's advisory database and many others) describes affected
versions as **events** on a timeline rather than as ranges:

```json
{
  "id": "GHSA-xxxx-yyyy-zzzz",
  "affected": [{
    "package": { "ecosystem": "npm", "name": "example-lib" },
    "ranges": [{ "type": "SEMVER", "events": [
      { "introduced": "0" }, { "fixed": "1.4.3" },
      { "introduced": "2.0.0" }, { "fixed": "2.1.1" } ] }]
  }]
}
```

Sort the events by version (`"0"` means "before every version"), then walk them: `introduced` switches to
*affected*, `fixed` switches to *not affected* at that version, and `last_affected` switches to *not
affected* for versions **after** it. A version is affected if the state is *affected* after applying every
event at or below it. Above: `1.4.2` and `2.0.5` are affected; `1.4.3`, `1.9.0` and `2.1.1` are not.

:::quiz
Which list is in ascending SemVer precedence?

- [ ] `1.0.0`, `1.0.0-rc.1`, `1.1.0`
- [x] `1.0.0-alpha`, `1.0.0-alpha.1`, `1.0.0`, `1.0.1`
- [ ] `1.0.0-beta.11`, `1.0.0-beta.2`, `1.0.0`
- [ ] `1.10.0`, `1.9.0`, `2.0.0`

Pre-releases come before their release, numeric identifiers compare numerically (2 < 11), and minor
versions compare numerically (9 < 10).
:::

:::quiz
An advisory has events `introduced: 1.2.0`, `last_affected: 1.4.0`. Is `1.4.0` affected? Is `1.4.1`?

- [x] yes, no
- [ ] no, no
- [ ] yes, yes
- [ ] no, yes

`last_affected` is inclusive: the named version is the last vulnerable one. (`fixed: 1.4.0` would instead
mean 1.4.0 is the first good version.)
:::

:::exercise Sort semantic versions {medium}
Validate semantic versions and sort them by precedence.

**Input:** one version per line.

**Validity:** `MAJOR.MINOR.PATCH` with each part one or more digits and no leading zero (a single `0` is
fine); optionally `-PRERELEASE` (non-empty dot-separated identifiers of `[0-9A-Za-z-]`, numeric
identifiers without leading zeros); optionally `+BUILD` (non-empty dot-separated identifiers of
`[0-9A-Za-z-]`, leading zeros allowed). Numbers fit in `long long`.

**Output:** `invalid V` for each invalid version in input order, then the valid ones in ascending precedence,
one per line. Versions with equal precedence (differing only in build metadata) keep their input order.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string v;
    while (std::getline(std::cin, v)) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

struct Version {
    std::string text;
    long long core[3] = {0, 0, 0};
    std::vector<std::string> pre;
};

bool isNum(const std::string& s) { return !s.empty() && s.find_first_not_of("0123456789") == std::string::npos; }
bool isIdent(const std::string& s) {
    return !s.empty() && s.find_first_not_of("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-") == std::string::npos;
}

std::vector<std::string> split(const std::string& s, char c) {
    std::vector<std::string> out;
    std::size_t start = 0;
    while (true) {
        auto p = s.find(c, start);
        out.push_back(s.substr(start, p == std::string::npos ? std::string::npos : p - start));
        if (p == std::string::npos) return out;
        start = p + 1;
    }
}

std::optional<Version> parse(const std::string& s) {
    Version v;
    v.text = s;
    std::string rest = s;
    auto plus = rest.find('+');
    if (plus != std::string::npos) {
        for (const auto& id : split(rest.substr(plus + 1), '.')) if (!isIdent(id)) return std::nullopt;
        rest = rest.substr(0, plus);
    }
    auto dash = rest.find('-');
    if (dash != std::string::npos) {
        for (const auto& id : split(rest.substr(dash + 1), '.')) {
            if (!isIdent(id) || (isNum(id) && id.size() > 1 && id[0] == '0')) return std::nullopt;
            v.pre.push_back(id);
        }
        rest = rest.substr(0, dash);
    }
    auto parts = split(rest, '.');
    if (parts.size() != 3) return std::nullopt;
    for (int i = 0; i < 3; ++i) {
        if (!isNum(parts[i]) || (parts[i].size() > 1 && parts[i][0] == '0')) return std::nullopt;
        v.core[i] = std::stoll(parts[i]);
    }
    return v;
}

int compare(const Version& a, const Version& b) {
    for (int i = 0; i < 3; ++i)
        if (a.core[i] != b.core[i]) return a.core[i] < b.core[i] ? -1 : 1;
    if (a.pre.empty() || b.pre.empty()) return a.pre.empty() == b.pre.empty() ? 0 : (a.pre.empty() ? 1 : -1);
    for (std::size_t i = 0; i < a.pre.size() && i < b.pre.size(); ++i) {
        const std::string &x = a.pre[i], &y = b.pre[i];
        if (x == y) continue;
        bool nx = isNum(x), ny = isNum(y);
        if (nx && ny) return std::stoll(x) < std::stoll(y) ? -1 : 1;
        if (nx != ny) return nx ? -1 : 1;
        return x < y ? -1 : 1;
    }
    return a.pre.size() == b.pre.size() ? 0 : (a.pre.size() < b.pre.size() ? -1 : 1);
}

int main() {
    std::vector<Version> ok;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        auto v = parse(line);
        if (!v) std::cout << "invalid " << line << '\n';
        else ok.push_back(*v);
    }
    std::stable_sort(ok.begin(), ok.end(), [](const Version& a, const Version& b) { return compare(a, b) < 0; });
    for (const auto& v : ok) std::cout << v.text << '\n';
}
```

```hint
Parse from the right: split off `+BUILD` first, then `-PRERELEASE`, and what's left must be exactly three
numeric parts. Note that a pre-release may itself contain `-` (`1.0.0-x-y`), which is why you split at the
**first** `-` of the part before `+`.
```

```hint
`std::stable_sort` with a comparator that returns `compare(a, b) < 0` keeps equal-precedence versions in
input order.
```

```stdin
1.10.0
1.9.0
2.0.0-rc.1
2.0.0
1.0.0-beta.11
1.0.0-beta.2
1.0.0-alpha
1.0.0
```

```expected
1.0.0-alpha
1.0.0-beta.2
1.0.0-beta.11
1.0.0
1.9.0
1.10.0
2.0.0-rc.1
2.0.0
```

```stdin
01.2.3
1.2
1.2.3-
1.2.3-01
1.2.3+
v1.2.3
1.2.3+build.007
1.2.3+a
1.2.3-alpha.beta
1.2.3-alpha.1
1.2.3-alpha-x
1.2.3-0
```

```expected hidden
invalid 01.2.3
invalid 1.2
invalid 1.2.3-
invalid 1.2.3-01
invalid 1.2.3+
invalid v1.2.3
1.2.3-0
1.2.3-alpha.1
1.2.3-alpha.beta
1.2.3-alpha-x
1.2.3+build.007
1.2.3+a
```
:::

:::exercise Does the range match? {medium}
Decide whether versions satisfy npm-style ranges.

**Input:** lines `RANGE ; VERSION` (separated by ` ; `). Versions are valid SemVer without build
metadata.

**Range syntax:** branches separated by `||`; each branch is a space-separated list of comparators that
must all hold. A comparator is `>=V`, `>V`, `<=V`, `<V`, `=V`, `V` (same as `=V`), `^V` or `~V`, where `V`
is a full `MAJOR.MINOR.PATCH` version (possibly with a pre-release):

- `^M.m.p` is `>=M.m.p` and `<(M+1).0.0` if `M > 0`; `<0.(m+1).0` if `M == 0` and `m > 0`; `<0.0.(p+1)`
  otherwise
- `~M.m.p` is `>=M.m.p <M.(m+1).0`

**Pre-release rule:** a version with a pre-release satisfies a branch only if all comparators hold **and**
at least one comparator in that branch was written with a version that has a pre-release and the same
`MAJOR.MINOR.PATCH`.

**Output:** `yes` or `no` per line.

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

struct V { long long c[3] = {0, 0, 0}; std::vector<std::string> pre; };

bool isNum(const std::string& s) { return !s.empty() && s.find_first_not_of("0123456789") == std::string::npos; }

V parse(const std::string& s) {
    V v;
    auto dash = s.find('-');
    std::string core = s.substr(0, dash);
    char d;
    std::istringstream(core) >> v.c[0] >> d >> v.c[1] >> d >> v.c[2];
    if (dash != std::string::npos) {
        std::istringstream in(s.substr(dash + 1));
        for (std::string id; std::getline(in, id, '.');) v.pre.push_back(id);
    }
    return v;
}

int cmp(const V& a, const V& b) {
    for (int i = 0; i < 3; ++i) if (a.c[i] != b.c[i]) return a.c[i] < b.c[i] ? -1 : 1;
    if (a.pre.empty() || b.pre.empty()) return a.pre.empty() == b.pre.empty() ? 0 : (a.pre.empty() ? 1 : -1);
    for (std::size_t i = 0; i < a.pre.size() && i < b.pre.size(); ++i) {
        const auto &x = a.pre[i], &y = b.pre[i];
        if (x == y) continue;
        bool nx = isNum(x), ny = isNum(y);
        if (nx && ny) return std::stoll(x) < std::stoll(y) ? -1 : 1;
        if (nx != ny) return nx ? -1 : 1;
        return x < y ? -1 : 1;
    }
    return a.pre.size() == b.pre.size() ? 0 : (a.pre.size() < b.pre.size() ? -1 : 1);
}

struct Cmp { std::string op; V v; };

std::vector<Cmp> expand(const std::string& tok) {
    std::string op;
    std::size_t i = 0;
    while (i < tok.size() && (tok[i] == '>' || tok[i] == '<' || tok[i] == '=' || tok[i] == '^' || tok[i] == '~')) op += tok[i++];
    V v = parse(tok.substr(i));
    if (op.empty()) op = "=";
    if (op == "^" || op == "~") {
        V upper;
        if (op == "~") { upper.c[0] = v.c[0]; upper.c[1] = v.c[1] + 1; }
        else if (v.c[0] > 0) upper.c[0] = v.c[0] + 1;
        else if (v.c[1] > 0) upper.c[1] = v.c[1] + 1;
        else upper.c[2] = v.c[2] + 1;
        return {{">=", v}, {"<", upper}};
    }
    return {{op, v}};
}

bool holds(const Cmp& c, const V& x) {
    int r = cmp(x, c.v);
    if (c.op == ">=") return r >= 0;
    if (c.op == ">") return r > 0;
    if (c.op == "<=") return r <= 0;
    if (c.op == "<") return r < 0;
    return r == 0;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        auto sep = line.find(" ; ");
        if (sep == std::string::npos) continue;
        std::string range = line.substr(0, sep);
        V x = parse(line.substr(sep + 3));
        bool any = false;
        std::size_t start = 0;
        while (!any) {
            auto bar = range.find("||", start);
            std::string branch = range.substr(start, bar == std::string::npos ? std::string::npos : bar - start);
            std::istringstream in(branch);
            bool all = true, preOk = x.pre.empty();
            for (std::string tok; in >> tok;) {
                std::size_t i = 0;
                while (i < tok.size() && std::string("<>=^~").find(tok[i]) != std::string::npos) ++i;
                V written = parse(tok.substr(i));
                if (!written.pre.empty() && written.c[0] == x.c[0] && written.c[1] == x.c[1] && written.c[2] == x.c[2]) preOk = true;
                for (const Cmp& c : expand(tok)) all = all && holds(c, x);
            }
            any = all && preOk;
            if (bar == std::string::npos) break;
            start = bar + 2;
        }
        std::cout << (any ? "yes" : "no") << '\n';
    }
}
```

```hint
Expand `^` and `~` into a pair of plain comparators first; then a branch is just "all comparators hold".
```

```hint
For the pre-release rule, look at the versions **as written** in the branch (before expanding `^`/`~`), and
compare their `MAJOR.MINOR.PATCH` with the candidate's.
```

```stdin
^1.2.3 ; 1.9.0
^1.2.3 ; 2.0.0
~1.2.3 ; 1.2.9
~1.2.3 ; 1.3.0
>=1.0.0 <1.4.3 || >=2.0.0 <2.1.1 ; 2.0.5
^0.2.3 ; 0.3.0
^0.0.3 ; 0.0.3
```

```expected
yes
no
yes
no
yes
no
yes
```

```stdin
^1.2.3 ; 1.3.0-beta
^1.2.3-beta.2 ; 1.2.3-beta.10
^1.2.3-beta.2 ; 1.2.4-beta.1
>=1.0.0-rc.1 <1.0.0 ; 1.0.0-rc.2
1.2.3 ; 1.2.3
=1.2.3 ; 1.2.4
<1.0.0 || >1.0.0 ; 1.0.0
^0.0.3 ; 0.0.4
```

```expected hidden
no
yes
no
yes
yes
no
no
no
```
:::

:::exercise OSV advisory matcher {hard}
Match installed packages against OSV-style advisories.

**Input:**

- `advisory ID PACKAGE` starts an advisory for a package (each advisory has one range)
- `introduced V`, `fixed V`, `last_affected V`: events of the most recent advisory (any order). `V` is a
  SemVer version, or `0` for `introduced`, meaning "before every version"
- `installed PACKAGE VERSION`

**Matching** a valid version `X` against an advisory for the same package: sort its events by version
(`0` first; for equal versions apply `introduced` before `fixed` before `last_affected`) and start *not
affected*. Walk the events in order: an `introduced V` with `V <= X` sets affected; a `fixed V` with
`V <= X` clears it; a `last_affected V` with `V < X` clears it. Events whose condition doesn't hold are
skipped. `X` is affected if the final state is affected.

**Output** per installed package, in input order:

- `PACKAGE@VERSION: invalid version` if the version is not valid SemVer (rules from *Sort semantic
  versions*; no build metadata in this exercise)
- `PACKAGE@VERSION: ok` if no advisory affects it
- otherwise `PACKAGE@VERSION: ID (fixed in F), ID (no fix)`: affecting advisories in input order, with `F`
  the lowest `fixed` version of that advisory that is greater than `X`

Then `affected A of N packages`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

struct V { long long c[3] = {0, 0, 0}; std::vector<std::string> pre; bool zero = false; std::string text; };

bool isNum(const std::string& s) { return !s.empty() && s.find_first_not_of("0123456789") == std::string::npos; }
bool isIdent(const std::string& s) {
    return !s.empty() && s.find_first_not_of("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-") == std::string::npos;
}

std::vector<std::string> split(const std::string& s, char c) {
    std::vector<std::string> out;
    std::size_t start = 0;
    while (true) {
        auto p = s.find(c, start);
        out.push_back(s.substr(start, p == std::string::npos ? std::string::npos : p - start));
        if (p == std::string::npos) return out;
        start = p + 1;
    }
}

std::optional<V> parse(const std::string& s) {
    V v;
    v.text = s;
    std::string rest = s;
    auto dash = rest.find('-');
    if (dash != std::string::npos) {
        for (const auto& id : split(rest.substr(dash + 1), '.')) {
            if (!isIdent(id) || (isNum(id) && id.size() > 1 && id[0] == '0')) return std::nullopt;
            v.pre.push_back(id);
        }
        rest = rest.substr(0, dash);
    }
    auto parts = split(rest, '.');
    if (parts.size() != 3) return std::nullopt;
    for (int i = 0; i < 3; ++i) {
        if (!isNum(parts[i]) || (parts[i].size() > 1 && parts[i][0] == '0')) return std::nullopt;
        v.c[i] = std::stoll(parts[i]);
    }
    return v;
}

int cmp(const V& a, const V& b) {
    if (a.zero || b.zero) return a.zero == b.zero ? 0 : (a.zero ? -1 : 1);
    for (int i = 0; i < 3; ++i) if (a.c[i] != b.c[i]) return a.c[i] < b.c[i] ? -1 : 1;
    if (a.pre.empty() || b.pre.empty()) return a.pre.empty() == b.pre.empty() ? 0 : (a.pre.empty() ? 1 : -1);
    for (std::size_t i = 0; i < a.pre.size() && i < b.pre.size(); ++i) {
        const auto &x = a.pre[i], &y = b.pre[i];
        if (x == y) continue;
        bool nx = isNum(x), ny = isNum(y);
        if (nx && ny) return std::stoll(x) < std::stoll(y) ? -1 : 1;
        if (nx != ny) return nx ? -1 : 1;
        return x < y ? -1 : 1;
    }
    return a.pre.size() == b.pre.size() ? 0 : (a.pre.size() < b.pre.size() ? -1 : 1);
}

struct Event { int kind; V v; };   // 0 introduced, 1 fixed, 2 last_affected
struct Advisory { std::string id, pkg; std::vector<Event> events; };

int main() {
    std::vector<Advisory> advs;
    std::string kind;
    int total = 0, affectedCount = 0;
    while (std::cin >> kind) {
        if (kind == "advisory") {
            Advisory a;
            std::cin >> a.id >> a.pkg;
            advs.push_back(a);
        } else if (kind == "introduced" || kind == "fixed" || kind == "last_affected") {
            std::string ver;
            std::cin >> ver;
            Event e;
            e.kind = kind == "introduced" ? 0 : kind == "fixed" ? 1 : 2;
            if (ver == "0") { e.v.zero = true; e.v.text = "0"; }
            else e.v = *parse(ver);
            advs.back().events.push_back(e);
        } else if (kind == "installed") {
            std::string pkg, ver;
            std::cin >> pkg >> ver;
            ++total;
            std::cout << pkg << '@' << ver << ": ";
            auto x = parse(ver);
            if (!x) { std::cout << "invalid version\n"; continue; }
            std::vector<std::string> hits;
            for (auto& a : advs) {
                if (a.pkg != pkg) continue;
                std::vector<Event> ev = a.events;
                std::stable_sort(ev.begin(), ev.end(), [](const Event& p, const Event& q) {
                    int c = cmp(p.v, q.v);
                    return c != 0 ? c < 0 : p.kind < q.kind;
                });
                bool aff = false;
                for (const auto& e : ev) {
                    int c = cmp(e.v, *x);
                    if (e.kind == 0 && c <= 0) aff = true;
                    else if (e.kind == 1 && c <= 0) aff = false;
                    else if (e.kind == 2 && c < 0) aff = false;
                }
                if (!aff) continue;
                const V* fix = nullptr;
                for (const auto& e : ev)
                    if (e.kind == 1 && cmp(e.v, *x) > 0 && (!fix || cmp(e.v, *fix) < 0)) fix = &e.v;
                hits.push_back(a.id + (fix ? " (fixed in " + fix->text + ")" : " (no fix)"));
            }
            if (hits.empty()) { std::cout << "ok\n"; continue; }
            ++affectedCount;
            for (std::size_t i = 0; i < hits.size(); ++i) std::cout << (i ? ", " : "") << hits[i];
            std::cout << '\n';
        }
    }
    std::cout << "affected " << affectedCount << " of " << total << " packages\n";
}
```

```hint
Give the special version `0` a flag that makes it compare lower than everything, so it sorts first and
satisfies every `V <= X` test.
```

```hint
Sort a **copy** of the events per match with a comparator on (version, kind) and `std::stable_sort`; then
the walk is a single loop with three `if`s.
```

```stdin
advisory OSV-2024-1 libexample
introduced 0
fixed 1.4.3
introduced 2.0.0
fixed 2.1.1
advisory OSV-2024-2 libexample
introduced 1.4.0
last_affected 1.4.2
installed libexample 1.4.2
installed libexample 1.4.3
installed libexample 2.0.5
installed libexample 2.1.1
installed other 1.0.0
```

```expected
libexample@1.4.2: OSV-2024-1 (fixed in 1.4.3), OSV-2024-2 (no fix)
libexample@1.4.3: ok
libexample@2.0.5: OSV-2024-1 (fixed in 2.1.1)
libexample@2.1.1: ok
other@1.0.0: ok
affected 2 of 5 packages
```

```stdin
advisory A pkg
fixed 2.0.0
introduced 1.10.0
advisory B pkg
introduced 1.0.0-rc.1
installed pkg 1.9.0
installed pkg 1.10.0
installed pkg 2.0.0-beta
installed pkg 1.0.0-alpha
installed pkg 01.0.0
installed pkg 3.0.0
```

```expected hidden
pkg@1.9.0: B (no fix)
pkg@1.10.0: A (fixed in 2.0.0), B (no fix)
pkg@2.0.0-beta: A (fixed in 2.0.0), B (no fix)
pkg@1.0.0-alpha: ok
pkg@01.0.0: invalid version
pkg@3.0.0: B (no fix)
affected 4 of 6 packages
```

```stdin
advisory C lib
introduced 1.0.0
fixed 1.0.0
advisory D lib
last_affected 1.5.0
introduced 0
advisory E lib
introduced 1.2.0
fixed 1.3.0
fixed 1.2.5
installed lib 1.0.0
installed lib 1.2.7
installed lib 1.5.1
```

```expected hidden
lib@1.0.0: D (no fix)
lib@1.2.7: D (no fix)
lib@1.5.1: ok
affected 2 of 3 packages
```
:::
