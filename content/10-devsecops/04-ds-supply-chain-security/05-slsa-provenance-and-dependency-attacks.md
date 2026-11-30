---
title: SLSA, Provenance and Dependency Attacks
summary: SLSA build levels and what they protect against, in-toto provenance and how to verify it, reproducible builds for C++, and the two cheapest supply chain attacks - typosquatting and dependency confusion - with detection and prevention.
---

Signatures tell you **who** published an artifact. They don't tell you **how** it was made: from which
source, by which build system, with which inputs. A compromised build server signs malware with the real
key. **Provenance** answers the "how", and **SLSA** is the framework that says how much you can trust it.

## SLSA build levels

**SLSA** ("Supply-chain Levels for Software Artifacts", pronounced "salsa") is an OpenSSF framework. Its
**Build track** (version 1.0) defines increasing guarantees about how an artifact was produced:

| Level | Requirement | Protects against |
| --- | --- | --- |
| Build L0 | nothing | - |
| Build L1 | **provenance exists**, describing how the artifact was built | mistakes, unknown build origins |
| Build L2 | built on a **hosted** build platform that **signs** the provenance | tampering after the build |
| Build L3 | **hardened** build platform: builds are isolated from each other and the signing key is not accessible to the build's own steps | tampering *during* the build, forged provenance from a compromised build script |

The key idea of L3 is **non-falsifiable provenance**: even if your build script (or a dependency it runs)
is malicious, it cannot make the platform sign a false statement about what was built. GitHub Actions with
reusable workflows (`slsa-github-generator`) or GitHub's artifact attestations, and Google Cloud Build,
can produce L3 provenance.

## What provenance looks like

Provenance is an **in-toto attestation**: a signed statement whose **subject** is the artifact (by digest)
and whose **predicate** describes the build.

```json
{
  "_type": "https://in-toto.io/Statement/v1",
  "subject": [{ "name": "orders-server", "digest": { "sha256": "3f1d...e9a2" } }],
  "predicateType": "https://slsa.dev/provenance/v1",
  "predicate": {
    "buildDefinition": {
      "buildType": "https://actions.github.io/buildtypes/workflow/v1",
      "externalParameters": {
        "workflow": { "repository": "https://github.com/acme/orders", "ref": "refs/tags/v2.4.0",
                      "path": ".github/workflows/release.yml" }
      },
      "resolvedDependencies": [{ "uri": "git+https://github.com/acme/orders@refs/tags/v2.4.0",
                                 "digest": { "gitCommit": "7c1e...04ab" } }]
    },
    "runDetails": { "builder": { "id": "https://github.com/actions/runner/github-hosted" } }
  }
}
```

**Verifying** provenance is a policy check, run before deployment (in the pipeline or as a Kubernetes
admission policy): the signature is valid; the subject digest equals the artifact's digest; the **builder**
is one you trust (and at which level); the **source repository** and **ref** are the expected ones (a
release from `refs/tags/v*`, not from someone's fork or branch). Tools: `slsa-verifier`,
`gh attestation verify`, `cosign verify-attestation`.

```bash
gh attestation verify oci://registry.example.com/orders@sha256:3f1d...e9a2 \
  --repo acme/orders --signer-workflow acme/orders/.github/workflows/release.yml
```

## Reproducible builds

A build is **reproducible** if the same source, built twice (on different machines, at different times),
produces **bit-for-bit identical** output. Then anyone can rebuild a release independently and compare
digests: a compromised build server would be caught by the mismatch. Debian, Arch, NixOS and Bitcoin Core
rely on this.

C++ builds pick up non-determinism from many places, each with a fix:

| Source of difference | Fix |
| --- | --- |
| `__DATE__`, `__TIME__`, `__TIMESTAMP__` in code | don't use them (`-Wdate-time` warns); take the date from `SOURCE_DATE_EPOCH` |
| absolute paths embedded in debug info and `__FILE__` | `-ffile-prefix-map=/build/dir=.` |
| timestamps and owners in archives | `ar D` (deterministic mode), `tar --sort=name --mtime=@$SOURCE_DATE_EPOCH --owner=0 --group=0 --numeric-owner` |
| file system iteration order | sort file lists in the build scripts |
| unpinned toolchains and dependencies | pin compiler images and dependencies by digest |
| randomness (e.g. GCC's `-frandom-seed` for some symbols) | set it explicitly per file |

## Typosquatting

Attackers publish malicious packages under names that are easy to type by mistake or easy to mistake for
the real one: `reqeusts` for `requests`, `python-dateutil` versus `dateutil`, `lodash_` for `lodash`,
`c0lorama` for `colorama`. Install scripts then run on the developer's machine or in CI. Defenses: review
every new dependency, use an allowlist or a proxy registry, and **detect** names that are suspiciously
close to popular packages with edit distance, separator normalization and homoglyph mapping (the hard
exercise).

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

// Optimal string alignment distance: edits = insert, delete, substitute, swap adjacent.
int osa(const std::string& a, const std::string& b) {
    std::vector<std::vector<int>> d(a.size() + 1, std::vector<int>(b.size() + 1));
    for (std::size_t i = 0; i <= a.size(); ++i) d[i][0] = static_cast<int>(i);
    for (std::size_t j = 0; j <= b.size(); ++j) d[0][j] = static_cast<int>(j);
    for (std::size_t i = 1; i <= a.size(); ++i)
        for (std::size_t j = 1; j <= b.size(); ++j) {
            int cost = a[i - 1] == b[j - 1] ? 0 : 1;
            d[i][j] = std::min({d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost});
            if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1])
                d[i][j] = std::min(d[i][j], d[i - 2][j - 2] + 1);
        }
    return d[a.size()][b.size()];
}

int main() {
    for (auto [x, y] : {std::pair<std::string, std::string>{"requests", "reqeusts"}, {"requests", "request"},
                        {"lodash", "lodahs"}, {"openssl", "opensssl"}, {"numpy", "pandas"}})
        std::cout << x << " vs " << y << ": " << osa(x, y) << '\n';
}
```

```output
requests vs reqeusts: 1
requests vs request: 1
lodash vs lodahs: 1
openssl vs opensssl: 1
numpy vs pandas: 6
```

## Dependency confusion

In 2021 Alex Birsan showed that many companies' build systems could be tricked into installing packages
from the **public** registry instead of their **private** one: he published packages with the same names as
companies' internal packages, with a higher version number. Resolvers configured to search both registries
and take the highest version (pip's `--extra-index-url`, misconfigured npm and NuGet setups) happily
installed his code inside Apple, Microsoft, PayPal and dozens of others.

Defenses:

- use **scoped/namespaced** names for internal packages (`@acme/orders-client`) and map each scope to
  exactly one registry
- never merge public and private indexes with "highest version wins"; use a single proxy registry that
  serves internal names only from the private source
- pin dependencies **by hash** in lockfiles, so a different package with the same name and version fails
- register your internal names (or scope) on the public registry so nobody else can

:::quiz
A build script running in your CI job is compromised. At which SLSA build level does the platform still
produce **trustworthy** provenance?

- [ ] L1
- [ ] L2
- [x] L3
- [ ] none

L3 requires that the signing material is inaccessible to user-defined build steps and builds are isolated,
so a malicious step can't forge the platform's signed statement about what was built.
:::

:::quiz
`pip install --extra-index-url https://pypi.internal.example/simple acme-utils` installs `acme-utils 99.0`
from the public PyPI instead of the internal `acme-utils 1.4`. What is this attack called?

- [ ] typosquatting
- [x] dependency confusion
- [ ] cache poisoning
- [ ] a transparency log attack

The resolver searched both indexes and took the highest version. Use one index that is authoritative for
internal names, and hash-pinned lockfiles.
:::

:::exercise Provenance verification {medium}
Verify build provenance for release artifacts and assign each a SLSA build level.

**Input:**

- policy: `builder ID LEVEL` (trusted builders and the level they provide, 2 or 3), `repo URL` (expected
  source), `ref PREFIX` (the ref must start with it), `require LEVEL`
- `artifact NAME DIGEST`
- `provenance NAME subject=DIGEST builder=ID repo=URL ref=REF signed=yes|no` (fields in this order)

**Per artifact**, in input order, the first applicable line:

- no provenance for `NAME`: `NAME: L0 (no provenance)`
- subject differs from the artifact digest: `NAME: rejected (subject mismatch)`
- repo differs: `NAME: rejected (unexpected repo URL)`
- ref doesn't start with the prefix: `NAME: rejected (unexpected ref REF)`
- `signed=no`: `NAME: L1 (unsigned provenance)`
- builder not trusted: `NAME: L1 (untrusted builder ID)`
- otherwise: `NAME: LN (builder ID)` with the builder's level

**Then:** `gate: pass` if every artifact reached the required level (rejected counts as below any level), or
`gate: fail (A, B)` listing the failing artifacts in input order.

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
#include <sstream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::map<std::string, int> builders;
    std::string repo, refPrefix;
    int required = 0;
    std::vector<std::pair<std::string, std::string>> artifacts;
    std::map<std::string, std::map<std::string, std::string>> prov;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, a, b;
        if (!(in >> kind)) continue;
        if (kind == "builder") { in >> a >> b; builders[a] = std::stoi(b); }
        else if (kind == "repo") in >> repo;
        else if (kind == "ref") in >> refPrefix;
        else if (kind == "require") in >> required;
        else if (kind == "artifact") { in >> a >> b; artifacts.push_back({a, b}); }
        else if (kind == "provenance") {
            in >> a;
            auto& p = prov[a];
            for (std::string kv; in >> kv;) {
                auto eq = kv.find('=');
                p[kv.substr(0, eq)] = kv.substr(eq + 1);
            }
        }
    }
    std::vector<std::string> failing;
    for (const auto& [name, digest] : artifacts) {
        int level = -1;
        std::cout << name << ": ";
        auto it = prov.find(name);
        if (it == prov.end()) { level = 0; std::cout << "L0 (no provenance)\n"; }
        else {
            auto& p = it->second;
            if (p["subject"] != digest) std::cout << "rejected (subject mismatch)\n";
            else if (p["repo"] != repo) std::cout << "rejected (unexpected repo " << p["repo"] << ")\n";
            else if (p["ref"].rfind(refPrefix, 0) != 0) std::cout << "rejected (unexpected ref " << p["ref"] << ")\n";
            else if (p["signed"] != "yes") { level = 1; std::cout << "L1 (unsigned provenance)\n"; }
            else if (!builders.count(p["builder"])) { level = 1; std::cout << "L1 (untrusted builder " << p["builder"] << ")\n"; }
            else { level = builders[p["builder"]]; std::cout << 'L' << level << " (builder " << p["builder"] << ")\n"; }
        }
        if (level < required) failing.push_back(name);
    }
    if (failing.empty()) std::cout << "gate: pass\n";
    else {
        std::cout << "gate: fail (";
        for (std::size_t i = 0; i < failing.size(); ++i) std::cout << (i ? ", " : "") << failing[i];
        std::cout << ")\n";
    }
}
```

```hint
Store each provenance line as a map of its `key=value` fields; the checks then read like the spec.
```

```stdin
builder https://github.com/actions/runner/github-hosted 3
builder https://ci.internal.example/builder 2
repo https://github.com/acme/orders
ref refs/tags/v
require 2
artifact server sha256:aa11
artifact cli sha256:bb22
artifact docs sha256:cc33
provenance server subject=sha256:aa11 builder=https://github.com/actions/runner/github-hosted repo=https://github.com/acme/orders ref=refs/tags/v2.4.0 signed=yes
provenance cli subject=sha256:bb22 builder=https://ci.internal.example/builder repo=https://github.com/acme/orders ref=refs/tags/v2.4.0 signed=yes
```

```expected
server: L3 (builder https://github.com/actions/runner/github-hosted)
cli: L2 (builder https://ci.internal.example/builder)
docs: L0 (no provenance)
gate: fail (docs)
```

```stdin
builder https://github.com/actions/runner/github-hosted 3
repo https://github.com/acme/orders
ref refs/tags/v
require 1
artifact a sha256:01
artifact b sha256:02
artifact c sha256:03
artifact d sha256:04
artifact e sha256:05
provenance a subject=sha256:99 builder=https://github.com/actions/runner/github-hosted repo=https://github.com/acme/orders ref=refs/tags/v1 signed=yes
provenance b subject=sha256:02 builder=https://github.com/actions/runner/github-hosted repo=https://github.com/mallory/orders ref=refs/tags/v1 signed=yes
provenance c subject=sha256:03 builder=https://github.com/actions/runner/github-hosted repo=https://github.com/acme/orders ref=refs/heads/main signed=yes
provenance d subject=sha256:04 builder=https://laptop.example/me repo=https://github.com/acme/orders ref=refs/tags/v1 signed=yes
provenance e subject=sha256:05 builder=https://github.com/actions/runner/github-hosted repo=https://github.com/acme/orders ref=refs/tags/v1 signed=no
```

```expected hidden
a: rejected (subject mismatch)
b: rejected (unexpected repo https://github.com/mallory/orders)
c: rejected (unexpected ref refs/heads/main)
d: L1 (untrusted builder https://laptop.example/me)
e: L1 (unsigned provenance)
gate: fail (a, b, c)
```
:::

:::exercise Typosquatting detector {hard}
Flag package names that look like popular packages but aren't.

**Input:** `popular NAME` lines (in order), then `check NAME` lines.

**Normalization:** lowercase the name and replace `_` and `.` with `-`. The **homoglyph form** additionally
replaces `0` with `o`, `1` with `l`, `5` with `s`, and `rn` with `m` (left to right, non-overlapping).

**For each checked name**, the first applicable result:

1. it equals a popular name exactly: `NAME: ok (popular)`
2. its normalized form equals a popular name's normalized form: `NAME: suspicious (variant of P)`
3. its homoglyph form equals a popular name's homoglyph form: `NAME: suspicious (homoglyph of P)`
4. the optimal string alignment distance (insert, delete, substitute, swap adjacent characters) between its
   normalized form and a popular name's normalized form is at most the **allowed distance** for that
   popular name, which is 0 for normalized names shorter than 5 characters, 1 for 5 to 9, and 2 for 10 or
   more: `NAME: suspicious (distance D from P)`, choosing the smallest distance, ties to the first popular
   name in input order
5. otherwise `NAME: ok`

For rules 2 and 3, `P` is the first matching popular name in input order.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind, name;
    while (std::cin >> kind >> name) {
    }
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <string>
#include <vector>

std::string normalize(const std::string& s) {
    std::string out;
    for (char c : s) {
        char l = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        out += (l == '_' || l == '.') ? '-' : l;
    }
    return out;
}

std::string homoglyph(const std::string& s) {
    std::string n = normalize(s), out;
    for (std::size_t i = 0; i < n.size(); ++i) {
        if (n[i] == 'r' && i + 1 < n.size() && n[i + 1] == 'n') { out += 'm'; ++i; }
        else if (n[i] == '0') out += 'o';
        else if (n[i] == '1') out += 'l';
        else if (n[i] == '5') out += 's';
        else out += n[i];
    }
    return out;
}

int osa(const std::string& a, const std::string& b) {
    std::vector<std::vector<int>> d(a.size() + 1, std::vector<int>(b.size() + 1));
    for (std::size_t i = 0; i <= a.size(); ++i) d[i][0] = static_cast<int>(i);
    for (std::size_t j = 0; j <= b.size(); ++j) d[0][j] = static_cast<int>(j);
    for (std::size_t i = 1; i <= a.size(); ++i)
        for (std::size_t j = 1; j <= b.size(); ++j) {
            int cost = a[i - 1] == b[j - 1] ? 0 : 1;
            d[i][j] = std::min({d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost});
            if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1])
                d[i][j] = std::min(d[i][j], d[i - 2][j - 2] + 1);
        }
    return d[a.size()][b.size()];
}

int main() {
    std::vector<std::string> popular;
    std::string kind, name;
    while (std::cin >> kind >> name) {
        if (kind == "popular") { popular.push_back(name); continue; }
        if (kind != "check") continue;
        std::cout << name << ": ";
        if (std::find(popular.begin(), popular.end(), name) != popular.end()) { std::cout << "ok (popular)\n"; continue; }
        std::string n = normalize(name), h = homoglyph(name);
        std::string result;
        for (const auto& p : popular)
            if (normalize(p) == n) { result = "suspicious (variant of " + p + ")"; break; }
        if (result.empty())
            for (const auto& p : popular)
                if (homoglyph(p) == h) { result = "suspicious (homoglyph of " + p + ")"; break; }
        if (result.empty()) {
            int best = -1;
            std::string bestP;
            for (const auto& p : popular) {
                std::string pn = normalize(p);
                int allowed = pn.size() < 5 ? 0 : pn.size() < 10 ? 1 : 2;
                int d = osa(n, pn);
                if (d <= allowed && (best < 0 || d < best)) { best = d; bestP = p; }
            }
            if (best >= 0) result = "suspicious (distance " + std::to_string(best) + " from " + bestP + ")";
        }
        std::cout << (result.empty() ? "ok" : result) << '\n';
    }
}
```

```hint
Build three helpers first: `normalize`, `homoglyph` and an edit distance with the adjacent-swap case
(optimal string alignment). Then the classification is four loops over the popular names in order.
```

```hint
The allowed distance depends on the **popular** name's length, so short names like `six` or `jq` never
match by distance: with only a few characters, almost every short name is "close".
```

```stdin
popular requests
popular numpy
popular python-dateutil
popular colorama
check requests
check reqeusts
check python_dateutil
check c0l0rama
check numpy2
check flask
```

```expected
requests: ok (popular)
reqeusts: suspicious (distance 1 from requests)
python_dateutil: suspicious (variant of python-dateutil)
c0l0rama: suspicious (homoglyph of colorama)
numpy2: suspicious (distance 1 from numpy)
flask: ok
```

```stdin
popular six
popular boto3
popular modern-cpp-kit
popular urllib3
check sixx
check Boto3
check bot03
check rnodern-cpp-kit
check modrn-cp-kit
check urlib3
check urllib4
check modern-cpp-kits
```

```expected hidden
sixx: ok
Boto3: suspicious (variant of boto3)
bot03: suspicious (homoglyph of boto3)
rnodern-cpp-kit: suspicious (homoglyph of modern-cpp-kit)
modrn-cp-kit: suspicious (distance 2 from modern-cpp-kit)
urlib3: suspicious (distance 1 from urllib3)
urllib4: suspicious (distance 1 from urllib3)
modern-cpp-kits: suspicious (distance 1 from modern-cpp-kit)
```

```stdin
popular aaaaa
popular aaaab
check aaabb
check AAAAA
check aaaa
```

```expected hidden
aaabb: suspicious (distance 1 from aaaab)
AAAAA: suspicious (variant of aaaaa)
aaaa: suspicious (distance 1 from aaaaa)
```
:::

:::exercise Dependency confusion check {medium}
Resolve dependencies from a private and a public registry and detect dependency confusion.

**Input:**

- `mode highest` or `mode scoped` (default `highest`)
- `scope PREFIX` (any number): in `scoped` mode, names starting with a scope prefix are resolved **only**
  from the internal registry, all others **only** from the public one
- `internal NAME VERSION` and `public NAME VERSION`: published versions (`MAJOR.MINOR.PATCH`)
- `require NAME`

**Resolution** for each `require` in input order (all other lines come first):

- `highest`: take the highest version across both registries (on equal versions, internal wins). Output
  `NAME: internal V` or `NAME: public V`, and if the public one was chosen although internal versions
  exist, append `  <-- confusion (internal V2 shadowed)` with `V2` the highest internal version.
- `scoped`: resolve from the one allowed registry; `NAME: internal V` / `NAME: public V`, or
  `NAME: unresolved (not in REGISTRY)` with `REGISTRY` `internal` or `public`.
- in `highest` mode, a name in neither registry is `NAME: unresolved`.

Then `confusions C`.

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
#include <array>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

using Ver = std::array<long long, 3>;

Ver parse(const std::string& s) {
    Ver v{};
    char d;
    std::istringstream(s) >> v[0] >> d >> v[1] >> d >> v[2];
    return v;
}

std::string show(const Ver& v) {
    return std::to_string(v[0]) + "." + std::to_string(v[1]) + "." + std::to_string(v[2]);
}

int main() {
    std::string mode = "highest", kind, a, b;
    std::vector<std::string> scopes, requires_;
    std::map<std::string, Ver> internal, pub;
    while (std::cin >> kind >> a) {
        if (kind == "mode") mode = a;
        else if (kind == "scope") scopes.push_back(a);
        else if (kind == "require") requires_.push_back(a);
        else if (kind == "internal" || kind == "public") {
            std::cin >> b;
            auto& reg = kind == "internal" ? internal : pub;
            Ver v = parse(b);
            if (!reg.count(a) || reg[a] < v) reg[a] = v;
        }
    }
    int confusions = 0;
    for (const auto& name : requires_) {
        std::cout << name << ": ";
        bool hasI = internal.count(name), hasP = pub.count(name);
        if (mode == "scoped") {
            bool scoped = false;
            for (const auto& s : scopes) scoped = scoped || name.rfind(s, 0) == 0;
            if (scoped) std::cout << (hasI ? "internal " + show(internal[name]) : "unresolved (not in internal)") << '\n';
            else std::cout << (hasP ? "public " + show(pub[name]) : "unresolved (not in public)") << '\n';
            continue;
        }
        if (!hasI && !hasP) { std::cout << "unresolved\n"; continue; }
        if (hasI && (!hasP || !(internal[name] < pub[name]))) { std::cout << "internal " << show(internal[name]) << '\n'; continue; }
        std::cout << "public " << show(pub[name]);
        if (hasI) {
            std::cout << "  <-- confusion (internal " << show(internal[name]) << " shadowed)";
            ++confusions;
        }
        std::cout << '\n';
    }
    std::cout << "confusions " << confusions << '\n';
}
```

```hint
Store the highest version per name and registry as `std::array<long long, 3>`; arrays compare
lexicographically, which is exactly version order for `MAJOR.MINOR.PATCH`.
```

```stdin
mode highest
internal acme-utils 1.4.0
internal acme-auth 2.0.1
public acme-utils 99.0.0
public fmt 10.2.1
public acme-auth 2.0.1
require acme-utils
require acme-auth
require fmt
require acme-missing
```

```expected
acme-utils: public 99.0.0  <-- confusion (internal 1.4.0 shadowed)
acme-auth: internal 2.0.1
fmt: public 10.2.1
acme-missing: unresolved
confusions 1
```

```stdin
mode scoped
scope acme-
internal acme-utils 1.4.0
internal acme-utils 1.10.0
public acme-utils 99.0.0
public fmt 10.2.1
public fmt 9.1.0
internal fmt 11.0.0
require acme-utils
require fmt
require acme-new
require zlib
```

```expected hidden
acme-utils: internal 1.10.0
fmt: public 10.2.1
acme-new: unresolved (not in internal)
zlib: unresolved (not in public)
confusions 0
```
:::
