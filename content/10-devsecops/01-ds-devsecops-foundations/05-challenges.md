---
title: "DevSecOps Foundations: Challenges"
summary: Hard problems - a vulnerability triage queue built on your CVSS calculator, a threat register generator, choosing mitigations for an attack tree under a budget, and a policy gate with expiring waivers.
---

These problems turn the module's ideas into the small tools a security platform team actually maintains.
Each spec is exact; read the tie-breaking rules carefully, because that is where real triage tools go
wrong and where the hidden tests look.

## Warm-up: predict the output

:::quiz
What is the CVSS v3.1 base score of `CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N`?

- [ ] 10.0, everything is as easy as possible for the attacker
- [ ] 3.9, exploitability alone
- [x] 0.0, because the impact is zero
- [ ] it's an invalid vector

With `C:N/I:N/A:N` the impact sub-score is 0, and the specification says the base score is 0 whenever
impact is 0 or less, however easy the "attack" is.
:::

:::quiz
An attack tree's root is `AND(leaf 10, OR(leaf 5, leaf 7))`. You mitigate the 5-cost leaf. How much did
the attacker's cheapest attack go up?

- [ ] 0
- [x] 2
- [ ] 5
- [ ] it becomes impossible

Before: 10 + min(5, 7) = 15. After: 10 + 7 = 17. Mitigations on an OR branch only help by the difference
to the next cheapest alternative.
:::

## Problems

:::exercise Vulnerability triage queue {hard}
Turn raw scanner findings into a prioritized queue with due dates.

**Input:** the first line is `today D` (an integer day number). Each following line is

```text
ID VECTOR KEV EPSS EXPOSURE
```

- `VECTOR` is a CVSS v3.1 vector: the prefix `CVSS:3.1/` and the eight base metrics in **any order**, each
  exactly once with a valid value. Anything else is invalid.
- `KEV` is `yes` or `no` (listed in the Known Exploited Vulnerabilities catalog)
- `EPSS` is an integer percentage 0-100
- `EXPOSURE` is `internet`, `internal` or `offline`

**Priority** (first matching rule; `S` is the base score in tenths, so 9.8 is 98):

1. `P1` if KEV is `yes` and exposure is not `offline`, or if `S >= 90`, `EPSS >= 10` and exposure is
   `internet`
2. `P2` if `S >= 70` and exposure is not `offline`, or if `EPSS >= 50`
3. `P3` if `S >= 40`
4. `P4` otherwise

Due dates: `today + 2` (P1), `+ 14` (P2), `+ 45` (P3), `+ 180` (P4).

**Output:** first one line `invalid ID` for each finding with an invalid vector, in input order. Then the
valid findings sorted by priority, then score (highest first), then EPSS (highest first), then ID
(ascending string order):

```text
P1 CVE-2021-44228 10.0 Critical kev due 102
```

i.e. priority, ID, score with one decimal, severity, `kev` or `-`, and `due DAY`.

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
#include <cmath>
#include <cstdint>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <tuple>
#include <vector>

int roundupTenths(double x) {
    std::int64_t i = std::llround(x * 100000.0);
    if (i % 10000 == 0) return static_cast<int>(i / 10000);
    return static_cast<int>(i / 10000 + 1);
}

// returns score in tenths, or -1 if invalid
int score(const std::string& v) {
    const std::map<std::string, std::string> allowed = {
        {"AV", "NALP"}, {"AC", "LH"}, {"PR", "NLH"}, {"UI", "NR"}, {"S", "UC"}, {"C", "HLN"}, {"I", "HLN"}, {"A", "HLN"}};
    if (v.rfind("CVSS:3.1/", 0) != 0) return -1;
    std::map<std::string, char> m;
    std::istringstream in(v.substr(9));
    for (std::string part; std::getline(in, part, '/');) {
        auto colon = part.find(':');
        if (colon == std::string::npos || colon + 2 != part.size()) return -1;
        std::string k = part.substr(0, colon);
        auto it = allowed.find(k);
        if (it == allowed.end() || it->second.find(part.back()) == std::string::npos || m.count(k)) return -1;
        m[k] = part.back();
    }
    if (m.size() != 8) return -1;
    auto cia = [](char c) { return c == 'H' ? 0.56 : c == 'L' ? 0.22 : 0.0; };
    bool changed = m["S"] == 'C';
    double av = m["AV"] == 'N' ? 0.85 : m["AV"] == 'A' ? 0.62 : m["AV"] == 'L' ? 0.55 : 0.2;
    double ac = m["AC"] == 'L' ? 0.77 : 0.44;
    double pr = m["PR"] == 'N' ? 0.85 : m["PR"] == 'L' ? (changed ? 0.68 : 0.62) : (changed ? 0.5 : 0.27);
    double ui = m["UI"] == 'N' ? 0.85 : 0.62;
    double iss = 1 - (1 - cia(m["C"])) * (1 - cia(m["I"])) * (1 - cia(m["A"]));
    double impact = changed ? 7.52 * (iss - 0.029) - 3.25 * std::pow(iss - 0.02, 15) : 6.42 * iss;
    double expl = 8.22 * av * ac * pr * ui;
    if (impact <= 0) return 0;
    return changed ? roundupTenths(std::min(1.08 * (impact + expl), 10.0)) : roundupTenths(std::min(impact + expl, 10.0));
}

struct Item { int prio, score, epss; std::string id; bool kev; };

int main() {
    std::string line, word;
    int today = 0;
    std::getline(std::cin, line);
    std::istringstream(line) >> word >> today;
    std::vector<Item> items;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string id, vec, kev, exposure;
        int epss = 0;
        if (!(in >> id >> vec >> kev >> epss >> exposure)) continue;
        int s = score(vec);
        if (s < 0) {
            std::cout << "invalid " << id << '\n';
            continue;
        }
        bool k = kev == "yes", offline = exposure == "offline";
        int p = 4;
        if ((k && !offline) || (s >= 90 && epss >= 10 && exposure == "internet")) p = 1;
        else if ((s >= 70 && !offline) || epss >= 50) p = 2;
        else if (s >= 40) p = 3;
        items.push_back({p, s, epss, id, k});
    }
    std::sort(items.begin(), items.end(), [](const Item& a, const Item& b) {
        return std::make_tuple(a.prio, -a.score, -a.epss, a.id) < std::make_tuple(b.prio, -b.score, -b.epss, b.id);
    });
    const int sla[] = {0, 2, 14, 45, 180};
    for (const Item& it : items) {
        int t = it.score;
        const char* sev = t == 0 ? "None" : t < 40 ? "Low" : t < 70 ? "Medium" : t < 90 ? "High" : "Critical";
        std::cout << 'P' << it.prio << ' ' << it.id << ' ' << t / 10 << '.' << t % 10 << ' ' << sev << ' '
                  << (it.kev ? "kev" : "-") << " due " << today + sla[it.prio] << '\n';
    }
}
```

```stdin
today 100
CVE-2021-44228 CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H yes 97 internet
CVE-2024-0001 CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H no 1 internal
CVE-2024-0002 CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N no 3 internet
CVE-2024-0003 CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H no 2 offline
```

```expected
P1 CVE-2021-44228 10.0 Critical kev due 102
P2 CVE-2024-0001 7.8 High - due 114
P3 CVE-2024-0003 9.8 Critical - due 145
P3 CVE-2024-0002 6.1 Medium - due 145
```

```stdin
today 0
CVE-2024-1111 CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H no 10 internet
CVE-2024-2222 CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H no 9 internet
CVE-2024-3333 CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H yes 0 offline
CVE-2024-4444 CVSS:3.1/AV:P/AC:H/PR:H/UI:R/S:U/C:L/I:N/A:N no 60 offline
CVE-2024-5555 CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H no 50 internet
```

```expected
invalid CVE-2024-5555
P1 CVE-2024-1111 9.8 Critical - due 2
P2 CVE-2024-2222 9.8 Critical - due 14
P2 CVE-2024-4444 1.6 Low - due 14
P3 CVE-2024-3333 9.8 Critical kev due 45
```

```stdin
today 500
CVE-2024-0009 CVSS:3.1/C:H/I:H/A:H/AV:N/AC:L/PR:N/UI:N/S:U no 20 internal
CVE-2024-0008 CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H no 20 internal
CVE-2024-0007 CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N no 0 internet
CVE-2024-0006 CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H/A:H no 0 internet
CVE-2024-0005 CVSS:3.0/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H no 0 internet
CVE-2024-0004 CVSS:3.1/AV:A/AC:H/PR:H/UI:R/S:C/C:L/I:L/A:L yes 5 internal
CVE-2024-0010 CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H no 21 internal
```

```expected hidden
invalid CVE-2024-0006
invalid CVE-2024-0005
P1 CVE-2024-0004 4.8 Medium kev due 502
P2 CVE-2024-0010 9.8 Critical - due 514
P2 CVE-2024-0008 9.8 Critical - due 514
P2 CVE-2024-0009 9.8 Critical - due 514
P4 CVE-2024-0007 0.0 None - due 680
```
:::

:::exercise Threat register generator {hard}
Generate a STRIDE threat register from a data flow diagram and track which threats are mitigated.

**Input:** lines in this order: element declarations, flows, mitigations.

- `TYPE NAME ZONE` with `TYPE` one of `entity`, `process`, `store`, `logstore`
- `flow FROM TO` (both ends are declared elements)
- `mitigate TARGET LETTER CONTROL`, where `TARGET` is an element name or a flow written `FROM->TO`, and
  `CONTROL` is one word

**Threats:** walk the elements in declaration order, then the flows in input order. Elements get the
STRIDE-per-element letters (`entity` S R, `process` S T R I D E, `store` T I D, `logstore` T R I D). A
flow gets T I D **only if it crosses a trust boundary** (its ends are in different zones); flows inside one
zone are out of scope. Threats are numbered `T-001`, `T-002`, ... in that order.

**Mitigations:** a `mitigate` line applies to the threat with that target and letter. If there is no such
threat, print `warning: no threat LETTER on TARGET` (in input order, before the register). A threat may be
mitigated by several controls; list them in input order joined by `+`.

**Output:** after the warnings, one line per threat:

```text
T-001 browser S open
T-004 gateway S mitigated mtls+jwt
```

then `threats N, mitigated M, open O`, then `open by category: ` followed by `LETTER=COUNT` pairs for the
letters with at least one open threat, in STRIDE order, separated by spaces (or `none`).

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
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Threat { std::string target; char letter; std::vector<std::string> controls; };

int main() {
    const std::map<std::string, std::string> applies = {
        {"entity", "SR"}, {"process", "STRIDE"}, {"store", "TID"}, {"logstore", "TRID"}};
    std::map<std::string, std::string> zone;
    std::vector<Threat> threats;
    std::vector<std::string> warnings;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, a, b;
        if (!(in >> kind >> a >> b)) continue;
        if (applies.count(kind)) {
            zone[a] = b;
            for (char c : applies.at(kind)) threats.push_back({a, c, {}});
        } else if (kind == "flow") {
            if (zone[a] != zone[b])
                for (char c : std::string("TID")) threats.push_back({a + "->" + b, c, {}});
        } else if (kind == "mitigate") {
            std::string control;
            in >> control;
            bool found = false;
            for (auto& t : threats)
                if (t.target == a && b.size() == 1 && t.letter == b[0]) {
                    t.controls.push_back(control);
                    found = true;
                }
            if (!found) warnings.push_back("warning: no threat " + b + " on " + a);
        }
    }
    for (const auto& w : warnings) std::cout << w << '\n';
    int mitigated = 0;
    std::map<char, int> open;
    for (std::size_t i = 0; i < threats.size(); ++i) {
        const Threat& t = threats[i];
        std::string num = std::to_string(i + 1);
        std::cout << "T-" << std::string(3 - std::min<std::size_t>(3, num.size()), '0') << num << ' '
                  << t.target << ' ' << t.letter << ' ';
        if (t.controls.empty()) {
            std::cout << "open\n";
            ++open[t.letter];
        } else {
            ++mitigated;
            std::cout << "mitigated ";
            for (std::size_t k = 0; k < t.controls.size(); ++k) std::cout << (k ? "+" : "") << t.controls[k];
            std::cout << '\n';
        }
    }
    std::cout << "threats " << threats.size() << ", mitigated " << mitigated << ", open "
              << threats.size() - mitigated << "\nopen by category:";
    bool any = false;
    for (char c : std::string("STRIDE"))
        if (open.count(c)) {
            std::cout << ' ' << c << '=' << open[c];
            any = true;
        }
    std::cout << (any ? "" : " none") << '\n';
}
```

```stdin
entity browser internet
process gateway dmz
store sessions dmz
flow browser gateway
flow gateway sessions
mitigate gateway S mtls
mitigate gateway S jwt
mitigate browser->gateway T tls
mitigate browser->gateway I tls
mitigate gateway->sessions T tls
mitigate sessions E rbac
```

```expected
warning: no threat T on gateway->sessions
warning: no threat E on sessions
T-001 browser S open
T-002 browser R open
T-003 gateway S mitigated mtls+jwt
T-004 gateway T open
T-005 gateway R open
T-006 gateway I open
T-007 gateway D open
T-008 gateway E open
T-009 sessions T open
T-010 sessions I open
T-011 sessions D open
T-012 browser->gateway T mitigated tls
T-013 browser->gateway I mitigated tls
T-014 browser->gateway D open
threats 14, mitigated 3, open 11
open by category: S=1 T=2 R=2 I=2 D=3 E=1
```

```stdin
entity ci build
logstore audit secure
flow ci audit
mitigate ci S oidc
mitigate ci R signed-commits
mitigate audit T append-only
mitigate audit R append-only
mitigate audit I encryption
mitigate audit D quotas
mitigate ci->audit T mtls
mitigate ci->audit I mtls
mitigate ci->audit D rate-limit
```

```expected hidden
T-001 ci S mitigated oidc
T-002 ci R mitigated signed-commits
T-003 audit T mitigated append-only
T-004 audit R mitigated append-only
T-005 audit I mitigated encryption
T-006 audit D mitigated quotas
T-007 ci->audit T mitigated mtls
T-008 ci->audit I mitigated mtls
T-009 ci->audit D mitigated rate-limit
threats 9, mitigated 9, open 0
open by category: none
```

```stdin
process a z1
process b z1
flow a b
mitigate a->b T tls
mitigate a SS x
```

```expected hidden
warning: no threat T on a->b
warning: no threat SS on a
T-001 a S open
T-002 a T open
T-003 a R open
T-004 a I open
T-005 a D open
T-006 a E open
T-007 b S open
T-008 b T open
T-009 b R open
T-010 b I open
T-011 b D open
T-012 b E open
threats 12, mitigated 0, open 12
open by category: S=2 T=2 R=2 I=2 D=2 E=2
```
:::

:::exercise Mitigation budget for an attack tree {hard}
Choose which security controls to buy so that the attacker's cheapest attack becomes as expensive as
possible.

**Input:**

- `root NAME`, `leaf NAME COST`, `or NAME CHILD...`, `and NAME CHILD...` define a valid attack tree
  (every name defined, no cycles), evaluated as in the lesson: OR = minimum over possible children,
  AND = sum, a removed leaf is impossible.
- `control NAME PRICE LEAF LEAF...`: buying the control removes those leaves. At most 12 controls.
- `budget B`

**Task:** consider every subset of controls whose total price is at most `B`. Pick the subset whose
resulting attack cost is **highest** (impossible counts as higher than any number). Ties: lower total
price, then fewer controls, then the subset whose control names, taken in input order, come first
lexicographically when compared name by name.

**Output:**

```text
before: COST
buy: NAME, NAME          (or "buy: nothing")
spent: P of B
after: COST              (or "after: impossible")
```

`before` is the attack cost with no controls bought (it may also be `impossible`).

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
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Node { std::string kind; long long cost = 0; std::vector<std::string> children; };
struct Control { std::string name; long long price; std::vector<std::string> leaves; };

std::map<std::string, Node> nodes;

long long eval(const std::string& n, const std::set<std::string>& removed) {   // -1 = impossible
    const Node& node = nodes.at(n);
    if (node.kind == "leaf") return removed.count(n) ? -1 : node.cost;
    long long best = -1, sum = 0;
    for (const auto& c : node.children) {
        long long v = eval(c, removed);
        if (node.kind == "and") {
            if (v < 0) return -1;
            sum += v;
        } else if (v >= 0 && (best < 0 || v < best)) {
            best = v;
        }
    }
    return node.kind == "and" ? sum : best;
}

std::string show(long long v) { return v < 0 ? "impossible" : std::to_string(v); }

// is attack cost a better (higher) than b?  impossible (-1) is the best
int cmpCost(long long a, long long b) {
    if (a == b) return 0;
    if (a < 0) return 1;
    if (b < 0) return -1;
    return a > b ? 1 : -1;
}

int main() {
    std::string line, root;
    std::vector<Control> controls;
    long long budget = 0;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, name;
        if (!(in >> kind)) continue;
        if (kind == "budget") { in >> budget; continue; }
        in >> name;
        if (kind == "root") root = name;
        else if (kind == "control") {
            Control c{name, 0, {}};
            in >> c.price;
            for (std::string l; in >> l;) c.leaves.push_back(l);
            controls.push_back(c);
        } else {
            Node n;
            n.kind = kind;
            if (kind == "leaf") in >> n.cost;
            else for (std::string c; in >> c;) n.children.push_back(c);
            nodes[name] = n;
        }
    }
    long long before = eval(root, {});
    int n = static_cast<int>(controls.size());
    bool have = false;
    long long bestCost = 0, bestPrice = 0;
    std::vector<std::string> bestNames;
    for (int mask = 0; mask < (1 << n); ++mask) {
        long long price = 0;
        std::set<std::string> removed;
        std::vector<std::string> names;
        for (int i = 0; i < n; ++i)
            if (mask >> i & 1) {
                price += controls[i].price;
                names.push_back(controls[i].name);
                removed.insert(controls[i].leaves.begin(), controls[i].leaves.end());
            }
        if (price > budget) continue;
        long long cost = eval(root, removed);
        bool better = !have;
        if (have) {
            int c = cmpCost(cost, bestCost);
            if (c != 0) better = c > 0;
            else if (price != bestPrice) better = price < bestPrice;
            else if (names.size() != bestNames.size()) better = names.size() < bestNames.size();
            else better = names < bestNames;
        }
        if (better) { have = true; bestCost = cost; bestPrice = price; bestNames = names; }
    }
    std::cout << "before: " << show(before) << "\nbuy: ";
    if (bestNames.empty()) std::cout << "nothing";
    for (std::size_t i = 0; i < bestNames.size(); ++i) std::cout << (i ? ", " : "") << bestNames[i];
    std::cout << "\nspent: " << bestPrice << " of " << budget << "\nafter: " << show(bestCost) << '\n';
}
```

```hint
With at most 12 controls there are at most 4096 subsets: enumerate them with a bitmask and evaluate the
tree for each one.
```

```hint
Represent "impossible" with a sentinel such as `-1` and write one comparison function for attack costs, so
the "higher is better, impossible is best" rule lives in one place.
```

```stdin
root deploy
or deploy laptop push poison
and laptop phish bypass
leaf phish 20
leaf bypass 80
leaf push 50
or poison typo takeover
leaf typo 30
leaf takeover 60
control branch-protection 5 push
control registry-namespaces 8 typo
control dependency-review 20 typo takeover
control hardware-keys 15 bypass
budget 30
```

```expected
before: 30
buy: branch-protection, dependency-review
spent: 25 of 30
after: 100
```

```stdin
root r
or r a b
leaf a 10
leaf b 10
control ca 3 a
control cb 3 b
budget 5
```

```expected hidden
before: 10
buy: nothing
spent: 0 of 5
after: 10
```

```stdin
root r
and r a b
leaf a 4
leaf b 6
control c1 10 a
control c2 10 b
control c3 25 a b
budget 25
```

```expected hidden
before: 10
buy: c1
spent: 10 of 25
after: impossible
```

```stdin
root r
and r x y
leaf x 5
leaf y 5
control zeta 2 x
control alpha 2 y
budget 3
```

```expected hidden
before: 10
buy: alpha
spent: 2 of 3
after: impossible
```

```stdin
root r
or r a b c
leaf a 1
leaf b 2
leaf c 3
control x 2 a
control y 2 b
control z 2 c
control big 6 a b c
budget 6
```

```expected hidden
before: 1
buy: big
spent: 6 of 6
after: impossible
```
:::

:::exercise Policy gate with expiring waivers {hard}
Evaluate policy rules against resources, honouring time-limited waivers, and decide whether a release may
proceed.

**Input:** lines in any order:

- `today D` (an integer day; default 0)
- `rule ID SEVERITY KEY OP VALUE`: as in the lesson's policy evaluator (`==`, `!=`, `<`, `>`, `missing`),
  with a severity `critical`, `high`, `medium` or `low`
- `resource NAME KEY=VALUE ...`
- `waive RULE PATTERN UNTIL REASON...`: a waiver for violations of `RULE` on resources whose name matches
  `PATTERN` (an exact name, or a prefix followed by `*`, or `*` alone). It is active while
  `today <= UNTIL`. `critical` violations can never be waived.

**Output:** for each resource (input order) and each rule it violates (rule input order), one line:

- `NAME RULE SEVERITY: violation`
- `NAME RULE SEVERITY: waived until UNTIL (REASON)`: the first active matching waiver in input order
- `NAME RULE SEVERITY: violation (waiver expired on UNTIL)` if no waiver is active but at least one matching
  waiver has expired (report the most recent expiry)
- `NAME RULE critical: violation (critical cannot be waived)` if a matching waiver exists for a critical rule

Then `gate: pass` or `gate: fail (N unwaived)` where `N` counts the violations that weren't waived, and
`gate: fail` happens when `N > 0`. If there are no violations at all, print only `no violations` and then
`gate: pass`.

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
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Rule { std::string id, sev, key, op, value; };
struct Resource { std::string name; std::map<std::string, std::string> kv; };
struct Waiver { std::string rule, pattern, reason; long long until; };

bool isInt(const std::string& s) {
    std::size_t i = (!s.empty() && s[0] == '-') ? 1 : 0;
    if (i == s.size()) return false;
    for (; i < s.size(); ++i) if (s[i] < '0' || s[i] > '9') return false;
    return true;
}

bool fires(const Rule& r, const std::map<std::string, std::string>& res) {
    auto it = res.find(r.key);
    if (r.op == "missing") return it == res.end();
    std::string v = it == res.end() ? "" : it->second;
    if (r.op == "==") return v == r.value;
    if (r.op == "!=") return v != r.value;
    if (it == res.end() || !isInt(v)) return false;
    long long a = std::stoll(v), b = std::stoll(r.value);
    return r.op == "<" ? a < b : a > b;
}

bool nameMatches(const std::string& pattern, const std::string& name) {
    if (!pattern.empty() && pattern.back() == '*')
        return name.rfind(pattern.substr(0, pattern.size() - 1), 0) == 0;
    return pattern == name;
}

int main() {
    long long today = 0;
    std::vector<Rule> rules;
    std::vector<Resource> resources;
    std::vector<Waiver> waivers;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "today") in >> today;
        else if (kind == "rule") {
            Rule r;
            in >> r.id >> r.sev >> r.key >> r.op >> r.value;
            rules.push_back(r);
        } else if (kind == "resource") {
            Resource res;
            in >> res.name;
            for (std::string kv; in >> kv;) {
                auto eq = kv.find('=');
                if (eq != std::string::npos) res.kv[kv.substr(0, eq)] = kv.substr(eq + 1);
            }
            resources.push_back(res);
        } else if (kind == "waive") {
            Waiver w;
            in >> w.rule >> w.pattern >> w.until;
            std::getline(in >> std::ws, w.reason);
            waivers.push_back(w);
        }
    }
    int violations = 0, unwaived = 0;
    for (const auto& res : resources)
        for (const auto& r : rules) {
            if (!fires(r, res.kv)) continue;
            ++violations;
            const Waiver* active = nullptr;
            long long lastExpired = -1;
            bool anyMatch = false, expired = false;
            for (const auto& w : waivers) {
                if (w.rule != r.id || !nameMatches(w.pattern, res.name)) continue;
                anyMatch = true;
                if (today <= w.until) { if (!active) active = &w; }
                else if (!expired || w.until > lastExpired) { expired = true; lastExpired = w.until; }
            }
            std::cout << res.name << ' ' << r.id << ' ' << r.sev << ": ";
            if (r.sev == "critical") {
                ++unwaived;
                std::cout << "violation" << (anyMatch ? " (critical cannot be waived)" : "") << '\n';
            } else if (active) {
                std::cout << "waived until " << active->until << " (" << active->reason << ")\n";
            } else {
                ++unwaived;
                std::cout << "violation";
                if (expired) std::cout << " (waiver expired on " << lastExpired << ')';
                std::cout << '\n';
            }
        }
    if (violations == 0) std::cout << "no violations\n";
    if (unwaived == 0) std::cout << "gate: pass\n";
    else std::cout << "gate: fail (" << unwaived << " unwaived)\n";
}
```

```stdin
today 200
rule no-root critical user == root
rule tls high tls != on
rule owner low owner missing -
resource api-public user=app tls=on
resource api-internal user=app tls=off owner=core
resource batch user=root tls=on owner=data
waive owner api-* 250 ticket SEC-12 owner labels being added
waive tls api-internal 150 legacy client migration
waive no-root batch 999 needs root for now
```

```expected
api-public owner low: waived until 250 (ticket SEC-12 owner labels being added)
api-internal tls high: violation (waiver expired on 150)
batch no-root critical: violation (critical cannot be waived)
gate: fail (2 unwaived)
```

```stdin
today 10
rule tls high tls != on
resource a tls=off
resource b tls=off
waive tls * 9 old
waive tls * 5 older
waive tls a 10 last day
```

```expected hidden
a tls high: waived until 10 (last day)
b tls high: violation (waiver expired on 9)
gate: fail (1 unwaived)
```

```stdin
rule replicas medium replicas < 2
resource web replicas=3
resource worker replicas=two
```

```expected hidden
no violations
gate: pass
```
:::
