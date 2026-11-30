---
title: SAST, DAST, SCA and Secret Scanning
summary: The automated security scanners that run in a pipeline - static analysis, dynamic testing, software composition analysis, and secret detection with patterns and Shannon entropy - plus SARIF results, baselines and how to keep false positives from killing adoption.
---

A pipeline can run many security scanners. They differ in what they look at (source code, the running
application, the dependencies, the text of every file) and therefore in what they can find. Knowing the
categories tells you where each belongs in the pipeline and what to expect from it.

## The four families

**SAST** (static application security testing) analyzes source code without running it. For C++ that means
compiler warnings, `clang-tidy` (with the `bugprone-*`, `cert-*` and `security*` checks), the Clang Static
Analyzer, `cppcheck`, and query-based engines like CodeQL and Semgrep that track data flow from sources
(network input) to sinks (`memcpy` length, `system`, SQL). SAST runs early (every pull request) and points
at exact lines, but it reasons about all paths, including impossible ones, so it produces false positives.

**DAST** (dynamic application security testing) attacks the running application from the outside: an HTTP
scanner such as OWASP ZAP probing your API in a staging environment, or a protocol fuzzer. It finds real,
reachable problems (misconfigured TLS, missing authentication, crashes on malformed requests) but can't
tell you which line to fix, and it needs a deployed environment, so it runs later.

**SCA** (software composition analysis) inventories your **dependencies** (from lockfiles, manifests, the
SBOM, or by scanning the binary or container image) and matches them against vulnerability databases such
as OSV and the NVD. Tools: OSV-Scanner, Dependabot, Trivy, Grype. Most of the code you ship was written by
someone else, so SCA findings usually outnumber SAST findings. Module 4 builds the matching engine.

**Secret scanning** looks for credentials committed to the repository: API keys, tokens, private keys,
passwords. Tools: gitleaks, TruffleHog, GitHub secret scanning with push protection. It belongs as early as
possible (a pre-commit hook and a pull request check) **and** on the full git history, because a secret
deleted in a later commit is still in the history.

> **Warning:** When a real secret leaks, deleting it from the code is not the fix. **Revoke and rotate it
> immediately**, then clean up. Assume it was copied the moment it was pushed: bots scan public
> repositories for credentials within minutes.

## How secret scanners detect secrets

Two complementary techniques:

1. **Patterns** for credentials with a known format. AWS access key IDs start with `AKIA` followed by 16
   uppercase letters and digits; GitHub personal access tokens start with `ghp_`; PEM private keys start
   with `-----BEGIN ... PRIVATE KEY-----`. Patterns are precise, and vendors design new token formats with
   prefixes precisely so that scanners can find them.
2. **Entropy** for generic secrets. A random API key looks random: its characters are spread evenly over a
   large alphabet. **Shannon entropy** measures that, in bits per character:

   H = -Σ p(c) · log2 p(c), summed over the distinct characters c, where p(c) is the fraction of positions
   holding c.

   English words and repeated patterns score low; random base64 scores close to 6 and random hex close to 4
   (for long strings). Scanners combine a threshold with **context**: a high-entropy string assigned to a
   variable named `api_key` is suspicious, the same string in a test vector of hashes may not be.

```cpp run
#include <cmath>
#include <iomanip>
#include <iostream>
#include <map>
#include <string>

double shannon(const std::string& s) {
    if (s.empty()) return 0.0;
    std::map<char, int> counts;
    for (char c : s) ++counts[c];
    double h = 0.0;
    for (const auto& [c, n] : counts) {
        double p = static_cast<double>(n) / static_cast<double>(s.size());
        h -= p * std::log2(p);
    }
    return h;
}

int main() {
    std::cout << std::fixed << std::setprecision(3);
    for (std::string s : {"aaaaaaaa", "password", "changeme123", "deadbeefdeadbeef",
                          "q8Zr2LxK0pV7mN4sT1wY", "9f86d081884c7d659a2feaa0c55ad015"})
        std::cout << std::setw(34) << std::left << s << shannon(s) << '\n';
}
```

```output
aaaaaaaa                          0.000
password                          2.750
changeme123                       3.278
deadbeefdeadbeef                  2.156
q8Zr2LxK0pV7mN4sT1wY              4.322
9f86d081884c7d659a2feaa0c55ad015  3.640
```

Notice that entropy alone is a weak signal on short strings (the maximum for an 8-character string is 3
bits), which is why the threshold must be combined with length and context.

## Results: SARIF and baselines

Most scanners can emit **SARIF** (Static Analysis Results Interchange Format), a JSON format that GitHub
code scanning, GitLab and IDEs understand:

```json
{"runs": [{"tool": {"driver": {"name": "clang-tidy"}},
           "results": [{"ruleId": "bugprone-sizeof-expression", "level": "warning",
                        "message": {"text": "suspicious usage of 'sizeof(A*)'"},
                        "locations": [{"physicalLocation": {"artifactLocation": {"uri": "src/parse.cpp"},
                                                             "region": {"startLine": 42}}}],
                        "partialFingerprints": {"primaryLocationLineHash": "a3f9c2e1d4b5:1"}}]}]}
```

Turning on a scanner for an old code base produces hundreds of findings at once. If the gate fails on all of
them, the scanner gets disabled within a week. The standard answer is a **baseline**: record today's
findings by **fingerprint** (a hash of the rule, the file and the surrounding code, stable when unrelated
lines move), fail only on findings **not in the baseline**, and burn the baseline down separately. New code
is held to the standard immediately; old code improves over time.

:::quiz
Which scanner family would find a vulnerable version of zlib vendored into your build?

- [ ] SAST
- [ ] DAST
- [x] SCA
- [ ] secret scanning

Software composition analysis identifies third-party components and their versions and matches them
against advisories. (Vendored copies are harder to identify than declared dependencies, which is one more
reason to declare dependencies in a manifest.)
:::

:::quiz
A developer commits an AWS key, notices, and pushes a second commit removing it 30 seconds later. What must
happen next?

- [ ] nothing, the key is gone
- [ ] squash the two commits
- [x] revoke and rotate the key, then check the account's activity logs
- [ ] make the repository private

The key was public (or at least visible to everyone with repository access) and is still in the history
and in any clone or fork. Only revocation makes it harmless.
:::

:::exercise Shannon entropy {easy}
Compute the Shannon entropy of strings.

**Input:** one string per line (the whole line, including spaces).

**Output:** `H LENGTH` per line, where `H` is the entropy in bits per character with exactly three
decimals and `LENGTH` the number of characters. The entropy of an empty line is `0.000`.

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
#include <cmath>
#include <iomanip>
#include <iostream>
#include <map>
#include <string>

int main() {
    std::string line;
    std::cout << std::fixed << std::setprecision(3);
    while (std::getline(std::cin, line)) {
        std::map<char, int> counts;
        for (char c : line) ++counts[c];
        double h = 0.0;
        for (const auto& [c, n] : counts) {
            double p = static_cast<double>(n) / static_cast<double>(line.size());
            h -= p * std::log2(p);
        }
        std::cout << h + 0.0 << ' ' << line.size() << '\n';
    }
}
```

```hint
Count each character in a `std::map<char, int>`, then sum `-p * std::log2(p)` with `p = count / length`.
Adding `0.0` avoids printing `-0.000` for strings with a single distinct character.
```

```stdin
aaaa
abcd
hello world
ghp_FAKEfakeFAKEfakeFAKEfakeFAKEfake0000
```

```expected
0.000 4
2.000 4
2.845 11
3.522 40
```

```stdin
x
aabbccdd
AKIAEXAMPLEEXAMPLE00
```

```expected hidden
0.000 1
2.000 8
3.022 20
```
:::

:::exercise Secret scanner {hard}
Build a secret scanner that combines patterns, entropy and context, and never prints the secrets it finds.

**Input:** several files. A line `file PATH` starts a file; the lines after it are its content (line 1 is
the line right after `file PATH`).

**Rules** (columns are 1-based):

- `aws-access-key`: `AKIA` followed by exactly 16 characters from `A-Z0-9`, where the character before
  (if any) and after (if any) is not a letter or digit.
- `github-token`: `ghp_` followed by exactly 36 letters or digits, with the same boundary rule.
- `private-key`: the line contains `-----BEGIN ` and later ` PRIVATE KEY-----`. Column = position of
  `-----BEGIN `.
- `generic-secret`: an identifier (a maximal run of letters, digits and `_`) whose lowercase form contains
  `secret`, `token`, `password`, `passwd` or `apikey`/`api_key`, followed by optional spaces, `=` or `:`,
  optional spaces, and a quoted value `"..."` or `'...'` (no escapes; the value ends at the next matching
  quote). Report it if the value has at least 8 characters and Shannon entropy of at least 3.0. Column =
  first character of the value.
- A line containing `nosecret` is skipped entirely and counts as one **suppressed** line if any rule would
  have matched it.

**Output:** findings sorted by file (input order), line, column:

```text
PATH:LINE:COL RULE MASK
PATH:LINE:COL generic-secret IDENT entropy=E MASK
```

`MASK` is the first 4 characters of the matched secret followed by `...` (for `private-key`, the mask is
`-----BEGIN...`); `E` has two decimals. Then `F findings in N files, S suppressed`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "0 findings in 0 files, 0 suppressed\n";
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Finding { int col; std::string text; };

bool alnum(char c) { return std::isalnum(static_cast<unsigned char>(c)) != 0; }
bool identChar(char c) { return alnum(c) || c == '_'; }

double shannon(const std::string& s) {
    std::map<char, int> counts;
    for (char c : s) ++counts[c];
    double h = 0.0;
    for (const auto& [c, n] : counts) {
        double p = static_cast<double>(n) / static_cast<double>(s.size());
        h -= p * std::log2(p);
    }
    return h;
}

void prefixed(const std::string& line, const std::string& prefix, std::size_t n, bool upperOnly,
              const std::string& rule, std::vector<Finding>& out) {
    for (std::size_t pos = line.find(prefix); pos != std::string::npos; pos = line.find(prefix, pos + 1)) {
        if (pos > 0 && alnum(line[pos - 1])) continue;
        std::size_t end = pos + prefix.size() + n;
        if (end > line.size()) continue;
        bool ok = true;
        for (std::size_t i = pos + prefix.size(); i < end; ++i) {
            char c = line[i];
            ok = ok && (upperOnly ? (std::isupper(static_cast<unsigned char>(c)) || std::isdigit(static_cast<unsigned char>(c))) : alnum(c));
        }
        if (!ok || (end < line.size() && alnum(line[end]))) continue;
        out.push_back({static_cast<int>(pos) + 1, rule + " " + line.substr(pos, 4) + "..."});
    }
}

std::vector<Finding> scan(const std::string& line) {
    std::vector<Finding> out;
    prefixed(line, "AKIA", 16, true, "aws-access-key", out);
    prefixed(line, "ghp_", 36, false, "github-token", out);
    auto b = line.find("-----BEGIN ");
    if (b != std::string::npos && line.find(" PRIVATE KEY-----", b) != std::string::npos)
        out.push_back({static_cast<int>(b) + 1, "private-key -----BEGIN..."});
    for (std::size_t i = 0; i < line.size();) {
        if (!identChar(line[i]) || (i > 0 && identChar(line[i - 1]))) { ++i; continue; }
        std::size_t j = i;
        while (j < line.size() && identChar(line[j])) ++j;
        std::string ident = line.substr(i, j - i), low = ident;
        for (char& c : low) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        bool sensitive = false;
        for (const char* w : {"secret", "token", "password", "passwd", "apikey", "api_key"})
            sensitive = sensitive || low.find(w) != std::string::npos;
        std::size_t k = j;
        while (k < line.size() && line[k] == ' ') ++k;
        if (sensitive && k < line.size() && (line[k] == '=' || line[k] == ':')) {
            ++k;
            while (k < line.size() && line[k] == ' ') ++k;
            if (k < line.size() && (line[k] == '"' || line[k] == '\'')) {
                auto close = line.find(line[k], k + 1);
                if (close != std::string::npos) {
                    std::string value = line.substr(k + 1, close - k - 1);
                    double h = shannon(value);
                    if (value.size() >= 8 && h >= 3.0) {
                        char buf[32];
                        std::snprintf(buf, sizeof buf, "%.2f", h);
                        out.push_back({static_cast<int>(k) + 2, "generic-secret " + ident + " entropy=" + buf + " " + value.substr(0, 4) + "..."});
                    }
                }
            }
        }
        i = j;
    }
    return out;
}

int main() {
    std::string line, path;
    int lineNo = 0, files = 0, total = 0, suppressed = 0;
    while (std::getline(std::cin, line)) {
        if (line.rfind("file ", 0) == 0) {
            path = line.substr(5);
            lineNo = 0;
            ++files;
            continue;
        }
        ++lineNo;
        std::vector<Finding> found = scan(line);
        if (found.empty()) continue;
        if (line.find("nosecret") != std::string::npos) { ++suppressed; continue; }
        std::stable_sort(found.begin(), found.end(), [](const Finding& a, const Finding& b) { return a.col < b.col; });
        for (const auto& f : found) std::cout << path << ':' << lineNo << ':' << f.col << ' ' << f.text << '\n';
        total += static_cast<int>(found.size());
    }
    std::cout << total << " findings in " << files << " files, " << suppressed << " suppressed\n";
}
```

```hint
Write one helper for the two prefix rules (prefix, number of characters, allowed alphabet, boundary
checks), call it for both, and collect findings with their column so you can sort them at the end of the
line.
```

```hint
For `generic-secret`, walk the line identifier by identifier. After a sensitive identifier, skip spaces,
expect `=` or `:`, skip spaces, expect a quote, and find the matching closing quote.
```

```stdin
file config/app.env
DB_HOST=db.internal
AWS_ACCESS_KEY_ID=AKIAFAKEFAKEFAKE0001
api_token = "q8Zr2LxK0pV7mN4sT1wY"
password = "password"
file deploy/key.pem
-----BEGIN OPENSSH PRIVATE KEY-----
```

```expected
config/app.env:2:19 aws-access-key AKIA...
config/app.env:3:14 generic-secret api_token entropy=4.32 q8Zr...
deploy/key.pem:1:1 private-key -----BEGIN...
3 findings in 2 files, 0 suppressed
```

```stdin
file src/main.cpp
const char* kToken = "ghp_FAKEfakeFAKEfakeFAKEfakeFAKEfake0000";  // nosecret test fixture
auto t = "xAKIAFAKEFAKEFAKE0001";
auto u = "AKIAFAKEFAKEFAKE00012";
auto v = AKIAFAKEFAKEFAKE0001+ghp_FAKEfakeFAKEfakeFAKEfakeFAKEfake0000;
client_secret: 'Zm9vYmFyYmF6cXV4'
mysecretname = "short"
file docs/README.md
nothing here
```

```expected hidden
src/main.cpp:4:10 aws-access-key AKIA...
src/main.cpp:4:31 github-token ghp_...
src/main.cpp:5:17 generic-secret client_secret entropy=3.45 Zm9v...
3 findings in 2 files, 1 suppressed
```

```stdin
file a
x = 1
file b
SECRET_KEY='aB3$xY9!qW2@' token="aaaaaaaaaaaa" apikey : "k9Fj2LmQ8xZ"
```

```expected hidden
b:1:13 generic-secret SECRET_KEY entropy=3.58 aB3$...
b:1:58 generic-secret apikey entropy=3.46 k9Fj...
2 findings in 2 files, 0 suppressed
```
:::

:::exercise Findings baseline diff {medium}
Compare scanner findings with a baseline so that only **new** findings fail the build.

**Input:** lines `baseline FINGERPRINT` and `finding FINGERPRINT SEVERITY RULE LOCATION` in any order.
Severities are `critical`, `high`, `medium`, `low`. Duplicate fingerprints among findings are reported
once (the first).

**Output:**

- `new SEVERITY RULE LOCATION` for each finding whose fingerprint is not in the baseline, in input order
- `fixed FINGERPRINT` for each baseline fingerprint with no current finding, in baseline input order
- `summary: N new, E existing, F fixed`
- `gate: fail (H new high or critical)` if any new finding is `high` or `critical`, otherwise `gate: pass`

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
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct F { std::string fp, sev, rule, loc; };

int main() {
    std::vector<std::string> baseline;
    std::set<std::string> baseSet, seen;
    std::vector<F> findings;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "baseline") {
            std::string fp;
            in >> fp;
            if (baseSet.insert(fp).second) baseline.push_back(fp);
        } else if (kind == "finding") {
            F f;
            in >> f.fp >> f.sev >> f.rule >> f.loc;
            if (seen.insert(f.fp).second) findings.push_back(f);
        }
    }
    int nNew = 0, existing = 0, fixed = 0, severe = 0;
    for (const auto& f : findings) {
        if (baseSet.count(f.fp)) { ++existing; continue; }
        ++nNew;
        if (f.sev == "high" || f.sev == "critical") ++severe;
        std::cout << "new " << f.sev << ' ' << f.rule << ' ' << f.loc << '\n';
    }
    for (const auto& fp : baseline)
        if (!seen.count(fp)) { ++fixed; std::cout << "fixed " << fp << '\n'; }
    std::cout << "summary: " << nNew << " new, " << existing << " existing, " << fixed << " fixed\n";
    if (severe) std::cout << "gate: fail (" << severe << " new high or critical)\n";
    else std::cout << "gate: pass\n";
}
```

```hint
Two sets do most of the work: the baseline fingerprints, and the fingerprints of current findings.
```

```stdin
baseline fp1
baseline fp2
baseline fp3
finding fp1 high cpp/overflow src/a.cpp:10
finding fp4 medium cpp/unchecked-return src/b.cpp:7
finding fp5 critical cpp/format-string src/log.cpp:3
finding fp3 low cpp/style src/c.cpp:1
```

```expected
new medium cpp/unchecked-return src/b.cpp:7
new critical cpp/format-string src/log.cpp:3
fixed fp2
summary: 2 new, 2 existing, 1 fixed
gate: fail (1 new high or critical)
```

```stdin
finding x low r1 a:1
finding x high r1 a:1
finding y medium r2 b:2
baseline z
baseline z
```

```expected hidden
new low r1 a:1
new medium r2 b:2
fixed z
summary: 2 new, 0 existing, 1 fixed
gate: pass
```
:::
