---
title: CVEs, CWEs and CVSS
summary: How publicly known vulnerabilities are named (CVE), classified (CWE) and scored (CVSS v3.1), how to compute a base score exactly, and why a score alone is not a priority.
---

Every vulnerability tool you will use (dependency scanners, container scanners, SBOM checkers) speaks the
same three vocabularies. Knowing what they mean, and what they *don't* mean, is the difference between
fixing what matters and drowning in a spreadsheet of 2,000 "critical" findings.

## CVE: a name for one vulnerability

A **CVE** (Common Vulnerabilities and Exposures) ID such as `CVE-2014-0160` (Heartbleed) is a unique name for
one publicly disclosed vulnerability in one product. IDs are assigned by **CNAs** (CVE Numbering
Authorities: vendors, open-source foundations, coordinators) and listed by the CVE program; the US **NVD**
and other databases enrich them with scores and affected-version data.

The format is `CVE-YEAR-SEQUENCE`: a four-digit year (1999 or later; the year the ID was reserved, not
necessarily when the bug was found) and a sequence number of **at least four digits**. Since 2015 sequences
can be longer (`CVE-2021-44228`, Log4Shell), so never parse them into a fixed-width field.

A CVE says "this exists". It does not say whether *you* are affected: that depends on which version you
ship, which code paths you use, and how it is configured.

## CWE: the kind of mistake

A **CWE** (Common Weakness Enumeration) ID names a *class* of bug. Heartbleed is an instance of
**CWE-125** (out-of-bounds read). C++ engineers meet the same handful again and again, and the next module
is built around them:

| CWE | Weakness |
| --- | --- |
| CWE-787 | out-of-bounds write |
| CWE-125 | out-of-bounds read |
| CWE-416 | use after free |
| CWE-190 | integer overflow or wraparound |
| CWE-134 | use of externally controlled format string |
| CWE-367 | time-of-check time-of-use (TOCTOU) race |
| CWE-798 | use of hard-coded credentials |

CWE IDs let you aggregate findings ("40% of our bugs are CWE-787, let's adopt bounds-checked spans") and
map them to the **CWE Top 25** list of the most dangerous weaknesses, where memory-safety bugs are
permanently near the top.

## CVSS v3.1: how bad is it, in general?

The **Common Vulnerability Scoring System** gives each vulnerability a **base score** from 0.0 to 10.0
derived from eight metrics, written as a vector string:

```text
CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H     -> 9.8 Critical
```

| Metric | Values (weight) | Question |
| --- | --- | --- |
| **AV** attack vector | N network 0.85, A adjacent 0.62, L local 0.55, P physical 0.2 | from where? |
| **AC** attack complexity | L low 0.77, H high 0.44 | does it need special conditions? |
| **PR** privileges required | N 0.85, L 0.62 (0.68 if S:C), H 0.27 (0.5 if S:C) | must the attacker be logged in? |
| **UI** user interaction | N none 0.85, R required 0.62 | must a victim click something? |
| **S** scope | U unchanged, C changed | does it break out of the vulnerable component? |
| **C**, **I**, **A** impact | H high 0.56, L low 0.22, N none 0 | confidentiality, integrity, availability |

The formula, exactly as the specification gives it:

```text
ISS            = 1 - (1 - C) * (1 - I) * (1 - A)
Impact         = 6.42 * ISS                                          if S:U
               = 7.52 * (ISS - 0.029) - 3.25 * (ISS - 0.02)^15       if S:C
Exploitability = 8.22 * AV * AC * PR * UI
BaseScore      = 0                                                   if Impact <= 0
               = Roundup(min(Impact + Exploitability, 10))           if S:U
               = Roundup(min(1.08 * (Impact + Exploitability), 10))  if S:C
```

Severity ratings: `0.0` None, `0.1-3.9` Low, `4.0-6.9` Medium, `7.0-8.9` High, `9.0-10.0` Critical.

### Roundup is not ceil

`Roundup` means "the smallest number with one decimal place that is greater than or equal to the input".
The obvious implementation, `std::ceil(x * 10) / 10`, is wrong because of floating-point error: a value
that should be exactly `0.3` may be stored as `0.30000000000000004`, and `ceil` then gives `0.4`. CVSS
v3.1 fixed this by specifying an integer-based algorithm:

```cpp run
#include <cmath>
#include <cstdint>
#include <iostream>

// CVSS v3.1 Roundup, returning tenths as an integer (so 9.8 -> 98)
int roundupTenths(double x) {
    std::int64_t i = std::llround(x * 100000.0);
    if (i % 10000 == 0) return static_cast<int>(i / 10000);
    return static_cast<int>(i / 10000 + 1);
}

int main() {
    double x = 0.1 * 3;   // mathematically 0.3
    std::cout << "naive ceil: " << std::ceil(x * 10) / 10 << '\n';
    int t = roundupTenths(x);
    std::cout << "Roundup:    " << t / 10 << '.' << t % 10 << '\n';
    int u = roundupTenths(4.01);
    std::cout << "4.01 ->     " << u / 10 << '.' << u % 10 << '\n';
}
```

```output
naive ceil: 0.4
Roundup:    0.3
4.01 ->     4.1
```

Returning **tenths as an integer** has a second benefit: printing `t / 10 << '.' << t % 10` can never be
affected by how a `double` happens to round when formatted.

> **Note:** CVSS v4.0 was published in 2023 with a different structure (lookup tables instead of a
> formula, new metrics such as attack requirements). Most advisories and tools still carry v3.1 vectors,
> which is why we implement 3.1 here.

## A score is not a priority

The base score describes the vulnerability **in general**, assuming the worst reasonable deployment. Your
priority should also consider:

- **Exploitation in the wild.** CISA's **KEV** (Known Exploited Vulnerabilities) catalog lists CVEs that
  attackers actually use. A KEV-listed 7.5 beats an unexploited 9.8.
- **Exploit likelihood.** **EPSS** estimates the probability that a CVE is exploited in the next 30 days.
- **Reachability.** Is the vulnerable function linked into your binary at all? Is it reachable from
  untrusted input?
- **Exposure.** An internet-facing service versus a batch job with no network.

CVSS itself has temporal and environmental metric groups for some of this, but most organizations
implement the adjustment as an explicit triage policy, which you will build in the challenges.

:::quiz
A vulnerability needs the attacker to have a normal user account and the victim to open a crafted file,
and it lets the attacker read some data inside the same component. Which metrics are certainly part of its
vector?

- [x] `PR:L`
- [x] `UI:R`
- [ ] `S:C`
- [ ] `C:N`

A normal account is low privileges, the victim opening a file is user interaction, reading data is a
confidentiality impact (so `C` is `L` or `H`, not `N`), and staying inside the same component means scope
unchanged.
:::

:::quiz
`std::ceil(x * 10) / 10` is a wrong implementation of CVSS Roundup because...

- [ ] it rounds down instead of up
- [x] floating-point error can push an exact value like 0.3 slightly above it, so ceil adds 0.1
- [ ] `std::ceil` is not available in C++20
- [ ] it doesn't clamp to 10

The specification's integer algorithm first rounds to five decimal places, which absorbs the tiny error.
:::

:::exercise Validate CVE and CWE identifiers {easy}
Check identifiers before they go into a vulnerability database.

**Input:** one identifier per line.

**Rules:**

- `CVE-YYYY-N...`: `YYYY` is exactly four digits with a value of at least 1999; the sequence is at least
  four digits; if it is longer than four digits it must not start with `0`.
- `CWE-N...`: one or more digits, no leading zero.
- The prefixes are uppercase; anything else is invalid.

**Output:** `ID: valid CVE`, `ID: valid CWE` or `ID: invalid`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string id;
    while (std::cin >> id) {
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <string>

bool allDigits(const std::string& s) {
    if (s.empty()) return false;
    for (char c : s) if (!std::isdigit(static_cast<unsigned char>(c))) return false;
    return true;
}

bool validCve(const std::string& id) {
    if (id.rfind("CVE-", 0) != 0) return false;
    std::string rest = id.substr(4);
    auto dash = rest.find('-');
    if (dash == std::string::npos) return false;
    std::string year = rest.substr(0, dash), seq = rest.substr(dash + 1);
    if (year.size() != 4 || !allDigits(year) || std::stoi(year) < 1999) return false;
    if (seq.size() < 4 || !allDigits(seq)) return false;
    return !(seq.size() > 4 && seq[0] == '0');
}

bool validCwe(const std::string& id) {
    if (id.rfind("CWE-", 0) != 0) return false;
    std::string n = id.substr(4);
    return allDigits(n) && n[0] != '0';
}

int main() {
    std::string id;
    while (std::cin >> id) {
        std::cout << id << ": ";
        if (validCve(id)) std::cout << "valid CVE\n";
        else if (validCwe(id)) std::cout << "valid CWE\n";
        else std::cout << "invalid\n";
    }
}
```

```hint
Split at the dashes yourself and check each part with a small `allDigits` helper. Only call `std::stoi`
after you know the string is four digits.
```

```stdin
CVE-2014-0160
CVE-2021-44228
CWE-787
cve-2014-0160
CVE-1998-0001
```

```expected
CVE-2014-0160: valid CVE
CVE-2021-44228: valid CVE
CWE-787: valid CWE
cve-2014-0160: invalid
CVE-1998-0001: invalid
```

```stdin
CVE-2024-012345
CVE-2024-123
CVE-2024-1234-5
CWE-0787
CWE-
CVE-20240-1234
CVE-1999-0000
```

```expected hidden
CVE-2024-012345: invalid
CVE-2024-123: invalid
CVE-2024-1234-5: invalid
CWE-0787: invalid
CWE-: invalid
CVE-20240-1234: invalid
CVE-1999-0000: valid CVE
```
:::

:::exercise Parse a CVSS vector {medium}
Parse and validate CVSS v3.1 vector strings before scoring them.

**Input:** one vector per line.

**Rules:** the vector must start with `CVSS:3.1/`, followed by `/`-separated `METRIC:VALUE` pairs. The eight
base metrics and their allowed values are `AV` (N A L P), `AC` (L H), `PR` (N L H), `UI` (N R), `S` (U C),
`C`, `I`, `A` (H L N). The pairs may come in any order.

**Output:** for a valid vector, the canonical form: the eight metrics in the order `AV AC PR UI S C I A`,
written as `CVSS:3.1/AV:N/AC:L/...`. Otherwise `invalid: REASON` for the **first** problem found while
scanning left to right, where `REASON` is one of:

- `bad prefix` (checked first)
- `malformed PART` (a part that is not `X:Y` with non-empty `X` and `Y`)
- `unknown metric M`
- `bad value M:V`
- `duplicate M`
- `missing M` (after the scan; the first missing metric in canonical order)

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
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

int main() {
    const std::vector<std::string> order = {"AV", "AC", "PR", "UI", "S", "C", "I", "A"};
    const std::map<std::string, std::string> allowed = {
        {"AV", "NALP"}, {"AC", "LH"}, {"PR", "NLH"}, {"UI", "NR"}, {"S", "UC"}, {"C", "HLN"}, {"I", "HLN"}, {"A", "HLN"}};
    std::string v;
    while (std::getline(std::cin, v)) {
        if (v.empty()) continue;
        const std::string prefix = "CVSS:3.1/";
        if (v.rfind(prefix, 0) != 0) {
            std::cout << "invalid: bad prefix\n";
            continue;
        }
        std::map<std::string, std::string> got;
        std::string error, part;
        std::istringstream in(v.substr(prefix.size()));
        while (error.empty() && std::getline(in, part, '/')) {
            auto colon = part.find(':');
            if (colon == std::string::npos || colon == 0 || colon + 1 == part.size()) {
                error = "malformed " + part;
                break;
            }
            std::string m = part.substr(0, colon), val = part.substr(colon + 1);
            auto it = allowed.find(m);
            if (it == allowed.end()) error = "unknown metric " + m;
            else if (val.size() != 1 || it->second.find(val[0]) == std::string::npos) error = "bad value " + part;
            else if (got.count(m)) error = "duplicate " + m;
            else got[m] = val;
        }
        if (error.empty())
            for (const auto& m : order)
                if (!got.count(m)) { error = "missing " + m; break; }
        if (!error.empty()) {
            std::cout << "invalid: " << error << '\n';
            continue;
        }
        std::cout << "CVSS:3.1";
        for (const auto& m : order) std::cout << '/' << m << ':' << got[m];
        std::cout << '\n';
    }
}
```

```hint
`std::getline(stream, part, '/')` splits a string on `/`. Check each part in the order of the reasons
listed: shape, metric name, value, duplicate.
```

```stdin
CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H
CVSS:3.1/C:L/I:L/A:N/AV:N/AC:L/PR:N/UI:R/S:C
CVSS:3.0/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H
CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H
```

```expected
CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H
CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N
invalid: bad prefix
invalid: missing A
```

```stdin
CVSS:3.1/AV:X/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H
CVSS:3.1/AV:N/AV:N/PR:N/UI:N/S:U/C:H/I:H/A:H
CVSS:3.1/AV:N/E:F/AC:L
CVSS:3.1/AV:N//AC:L
CVSS:3.1/AV:NN/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H
CVSS:3.1/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H
```

```expected hidden
invalid: bad value AV:X
invalid: duplicate AV
invalid: unknown metric E
invalid: malformed 
invalid: bad value AV:NN
invalid: missing AV
```
:::

:::exercise CVSS v3.1 base score calculator {hard}
Compute CVSS v3.1 base scores exactly as the specification defines them.

**Input:** one vector per line, in the canonical form of the previous exercise (all eight metrics, valid,
canonical order).

**Output:** `SCORE SEVERITY` per line, the score with exactly one decimal (`9.8`, `10.0`, `0.0`) and the
severity `None`, `Low`, `Medium`, `High` or `Critical`.

Use the weights, formula and `Roundup` algorithm from the lesson: `Roundup(x)`: let
`i = llround(x * 100000)`; if `i % 10000 == 0` the result is `i / 100000`, otherwise
`(floor(i / 10000) + 1) / 10`. Remember that the `PR` weight depends on the scope.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string v;
    while (std::getline(std::cin, v)) {
        std::cout << "0.0 None\n";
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

int roundupTenths(double x) {
    std::int64_t i = std::llround(x * 100000.0);
    if (i % 10000 == 0) return static_cast<int>(i / 10000);
    return static_cast<int>(i / 10000 + 1);
}

double cia(char v) { return v == 'H' ? 0.56 : v == 'L' ? 0.22 : 0.0; }

int main() {
    std::string v;
    while (std::getline(std::cin, v)) {
        if (v.empty()) continue;
        std::map<std::string, char> m;
        std::istringstream in(v.substr(9));
        for (std::string part; std::getline(in, part, '/');) m[part.substr(0, part.find(':'))] = part.back();
        bool changed = m["S"] == 'C';
        double av = std::map<char, double>{{'N', 0.85}, {'A', 0.62}, {'L', 0.55}, {'P', 0.2}}[m["AV"]];
        double ac = m["AC"] == 'L' ? 0.77 : 0.44;
        double pr = m["PR"] == 'N' ? 0.85 : m["PR"] == 'L' ? (changed ? 0.68 : 0.62) : (changed ? 0.5 : 0.27);
        double ui = m["UI"] == 'N' ? 0.85 : 0.62;
        double iss = 1 - (1 - cia(m["C"])) * (1 - cia(m["I"])) * (1 - cia(m["A"]));
        double impact = changed ? 7.52 * (iss - 0.029) - 3.25 * std::pow(iss - 0.02, 15) : 6.42 * iss;
        double expl = 8.22 * av * ac * pr * ui;
        int t = 0;
        if (impact > 0) t = changed ? roundupTenths(std::min(1.08 * (impact + expl), 10.0))
                                    : roundupTenths(std::min(impact + expl, 10.0));
        const char* sev = t == 0 ? "None" : t < 40 ? "Low" : t < 70 ? "Medium" : t < 90 ? "High" : "Critical";
        std::cout << t / 10 << '.' << t % 10 << ' ' << sev << '\n';
    }
}
```

```hint
Compute the score in tenths as an `int` (like the lesson's `roundupTenths`) and print `t / 10`, `.`,
`t % 10`. Comparing tenths with `40`, `70` and `90` also avoids floating-point comparisons for the severity.
```

```hint
Check your implementation against well-known scores: `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H` is 9.8 and
`AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N` (typical XSS) is 6.1.
```

```stdin
CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H
CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N
CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H
```

```expected
9.8 Critical
6.1 Medium
7.8 High
```

```stdin
CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H
CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:N/A:N
CVSS:3.1/AV:P/AC:H/PR:H/UI:R/S:U/C:N/I:N/A:N
CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:C/C:L/I:N/A:N
```

```expected
10.0 Critical
5.9 Medium
0.0 None
5.0 Medium
```

```stdin
CVSS:3.1/AV:A/AC:H/PR:H/UI:R/S:C/C:L/I:L/A:L
CVSS:3.1/AV:L/AC:H/PR:H/UI:R/S:U/C:L/I:N/A:N
CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:C/C:H/I:H/A:H
CVSS:3.1/AV:P/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H
CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H
```

```expected hidden
4.8 Medium
1.8 Low
9.1 Critical
6.8 Medium
7.5 High
```
:::
