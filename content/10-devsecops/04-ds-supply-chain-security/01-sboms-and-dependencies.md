---
title: SBOMs, Package URLs and Lockfiles
summary: What a software supply chain is, software bills of materials in SPDX and CycloneDX, identifying components with package URLs, and why lockfiles and pinned versions are the foundation of every other supply chain control.
---

Your release binary contains your code and the code of everyone you depend on: the standard library,
Boost, OpenSSL, zlib, a JSON library, whatever those depend on, plus the compiler, the build scripts and
the CI actions that produced it. All of these together are your **software supply chain**, and attacks on
it (a malicious package, a compromised build server, a poisoned dependency update) let attackers reach
thousands of victims at once. The xz-utils backdoor discovered in March 2024, planted through two years of
social engineering by a "co-maintainer", came within weeks of shipping in major Linux distributions.

You can't defend what you can't list. So supply chain security starts with an inventory.

## SBOM: the bill of materials

A **software bill of materials** (SBOM) is a machine-readable list of the components in a piece of
software: names, versions, suppliers, identifiers, hashes, licenses, and the relationships between them
(what depends on what). It answers the question every security team asks the morning a new critical CVE
drops: *do we ship the affected version anywhere?* With SBOMs for every release it's a query; without, it's
a week of grepping build logs.

Two standard formats dominate:

- **SPDX** (Linux Foundation, ISO/IEC 5962): started with license compliance, very detailed relationship
  model. Versions 2.3 and 3.0 are in use.
- **CycloneDX** (OWASP): security-focused, also models services, vulnerabilities (VEX) and build
  provenance. Version 1.6 is current.

```json
{
  "bomFormat": "CycloneDX",
  "specVersion": "1.6",
  "metadata": { "component": { "type": "application", "name": "orders-server", "version": "2.4.0" } },
  "components": [
    { "type": "library", "name": "openssl", "version": "3.0.13",
      "purl": "pkg:generic/openssl@3.0.13",
      "hashes": [{ "alg": "SHA-256", "content": "88525753f79d3bec27d2fa7c66aa0b92b3aa9498dafd93d7cfa4b3780cdae313" }] },
    { "type": "library", "name": "fmt", "version": "10.2.1", "purl": "pkg:conan/fmt@10.2.1" }
  ],
  "dependencies": [ { "ref": "orders-server", "dependsOn": ["openssl", "fmt"] } ]
}
```

Generate SBOMs **in the build**, from the build's own knowledge (CMake, the package manager's resolved
graph), not by scanning the finished binary after the fact, which misses statically linked and vendored
code. Tools: Syft, Trivy, `cdxgen`, the package managers themselves; attach the SBOM to the release and
sign it with the artifact (lesson 4).

> **Note:** C and C++ are the hardest ecosystem for SBOMs because so much code is vendored (copied into
> the source tree) or built from source without a package manager. Declaring dependencies through vcpkg or
> Conan, rather than copying them, is a supply chain control in itself.

## Package URLs

To match an SBOM against vulnerability databases, a component needs an unambiguous identifier. A **package
URL** (purl) is the de-facto standard:

```text
pkg:TYPE/NAMESPACE/NAME@VERSION?QUALIFIERS#SUBPATH

pkg:conan/fmt@10.2.1
pkg:github/madler/zlib@v1.3.1
pkg:deb/debian/openssl@3.0.11-1?arch=amd64&distro=debian-12
pkg:npm/%40angular/core@17.3.0
```

The **type** says which ecosystem (and thus which naming and versioning rules) applies, the **namespace**
is an optional scope such as an organization, and qualifiers carry extra facts such as architecture. The
canonical form sorts qualifiers by key, so two tools describing the same package produce the same string.

## Lockfiles and pinning

A manifest says what you *want* (`fmt >= 10`); a **lockfile** records exactly what you *got*: every direct
and transitive dependency with its resolved version and, ideally, a hash of its contents. Committing the
lockfile gives you:

- **reproducibility**: every build, on every machine, uses the same dependency versions
- **reviewability**: a dependency update is a diff in a pull request, not a surprise on the next build
- **integrity**: with hashes, a tampered download fails the build instead of entering it

In C++: vcpkg pins via a `builtin-baseline` commit plus `overrides`, Conan 2 via `conan.lock`, and plain
CMake `FetchContent` should always use a full `GIT_TAG` commit hash (or a URL with `URL_HASH`), never a
branch name.

```cmake
FetchContent_Declare(fmt
  URL      https://github.com/fmtlib/fmt/archive/refs/tags/10.2.1.tar.gz
  URL_HASH SHA256=1250e4cc58bf06ee631567523f48848dc4596133e163f02615c97f78bab6c811)
```

Walking the resolved graph is what SCA tools and SBOM generators do. The example computes each component's
depth from the root (1 = direct dependency) with a breadth-first search, which is also how you answer "how
did this package end up in my build?".

```cpp run
#include <iostream>
#include <map>
#include <queue>
#include <string>
#include <vector>

int main() {
    std::map<std::string, std::vector<std::string>> deps = {
        {"orders-server", {"spdlog@1.13.0", "openssl@3.0.13"}},
        {"spdlog@1.13.0", {"fmt@10.2.1"}},
        {"openssl@3.0.13", {"zlib@1.3.1"}},
        {"fmt@10.2.1", {}},
        {"zlib@1.3.1", {}}};
    std::map<std::string, int> depth;
    std::map<std::string, std::string> via;
    std::queue<std::string> q;
    q.push("orders-server");
    depth["orders-server"] = 0;
    while (!q.empty()) {
        std::string cur = q.front();
        q.pop();
        for (const auto& d : deps[cur])
            if (!depth.count(d)) {
                depth[d] = depth[cur] + 1;
                via[d] = cur;
                q.push(d);
            }
    }
    for (const auto& [pkg, d] : depth)
        if (d > 0) std::cout << pkg << " depth " << d << " (pulled in by " << via[pkg] << ")\n";
}
```

```output
fmt@10.2.1 depth 2 (pulled in by spdlog@1.13.0)
openssl@3.0.13 depth 1 (pulled in by orders-server)
spdlog@1.13.0 depth 1 (pulled in by orders-server)
zlib@1.3.1 depth 2 (pulled in by openssl@3.0.13)
```

:::quiz
What does a lockfile give you that a manifest with version ranges doesn't?

- [x] every build resolves exactly the same dependency versions
- [x] dependency changes become reviewable diffs
- [x] with content hashes, tampered downloads are detected
- [ ] protection against vulnerabilities in the pinned versions

Pinning makes builds reproducible and changes visible; it does nothing about vulnerabilities already in the
pinned versions. That's what SCA and the next lesson's advisory matching are for.
:::

:::quiz
Why should an SBOM be generated during the build rather than by scanning the finished binary?

- [ ] binaries can't be scanned
- [x] the build knows the resolved dependency graph, including statically linked and vendored code a scanner may not recognize
- [ ] SBOM formats require source code
- [ ] scanning is too slow

A post-hoc scan guesses from file names, symbols and strings. The build system knows exactly what went in.
:::

:::exercise Parse package URLs {easy}
Parse package URLs into their components and print their canonical form.

**Input:** one purl per line, of the form `pkg:TYPE/[NAMESPACE/]NAME[@VERSION][?QUALIFIERS][#SUBPATH]`
(no percent-encoding). Parse in this order: split off `#SUBPATH` at the first `#`, then `?QUALIFIERS` at the
first `?`, then the rest must start with `pkg:`; split `TYPE` at the first `/`; in the remainder, split
`@VERSION` at the **last** `@`; the last `/`-separated segment is `NAME` and anything before it is
`NAMESPACE`. Qualifiers are `KEY=VALUE` pairs separated by `&`.

**Output:** for a valid purl, one line

```text
type=T namespace=N name=NAME version=V qualifiers=K1=V1,K2=V2 subpath=S canonical=CANON
```

with `-` for missing parts, the type lowercased, qualifiers sorted by key, and `CANON` the purl rebuilt
from the parts with lowercase type and sorted qualifiers (joined by `&`). Otherwise `invalid: PURL` if the
prefix `pkg:` is missing, the type or name is empty, or a qualifier has no `=` or an empty key.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string purl;
    while (std::getline(std::cin, purl)) {
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <map>
#include <sstream>
#include <string>

int main() {
    std::string purl;
    while (std::getline(std::cin, purl)) {
        if (purl.empty()) continue;
        std::string rest = purl, subpath, quals, version, ns;
        auto hash = rest.find('#');
        if (hash != std::string::npos) { subpath = rest.substr(hash + 1); rest = rest.substr(0, hash); }
        auto q = rest.find('?');
        if (q != std::string::npos) { quals = rest.substr(q + 1); rest = rest.substr(0, q); }
        bool ok = rest.rfind("pkg:", 0) == 0;
        std::string type, name;
        std::map<std::string, std::string> qmap;
        if (ok) {
            rest = rest.substr(4);
            auto slash = rest.find('/');
            ok = slash != std::string::npos && slash > 0;
            if (ok) {
                type = rest.substr(0, slash);
                for (char& c : type) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
                rest = rest.substr(slash + 1);
                auto at = rest.rfind('@');
                if (at != std::string::npos) { version = rest.substr(at + 1); rest = rest.substr(0, at); }
                auto last = rest.rfind('/');
                name = last == std::string::npos ? rest : rest.substr(last + 1);
                if (last != std::string::npos) ns = rest.substr(0, last);
                ok = !name.empty();
            }
        }
        if (ok && !quals.empty()) {
            std::istringstream in(quals);
            for (std::string kv; std::getline(in, kv, '&');) {
                auto eq = kv.find('=');
                if (eq == std::string::npos || eq == 0) { ok = false; break; }
                qmap[kv.substr(0, eq)] = kv.substr(eq + 1);
            }
        }
        if (!ok) {
            std::cout << "invalid: " << purl << '\n';
            continue;
        }
        std::string qlist, qcanon;
        for (const auto& [k, v] : qmap) {
            qlist += (qlist.empty() ? "" : ",") + k + "=" + v;
            qcanon += (qcanon.empty() ? "" : "&") + k + "=" + v;
        }
        std::string canon = "pkg:" + type + "/" + (ns.empty() ? "" : ns + "/") + name +
                            (version.empty() ? "" : "@" + version) + (qcanon.empty() ? "" : "?" + qcanon) +
                            (subpath.empty() ? "" : "#" + subpath);
        auto dash = [](const std::string& s) { return s.empty() ? std::string("-") : s; };
        std::cout << "type=" << type << " namespace=" << dash(ns) << " name=" << name << " version=" << dash(version)
                  << " qualifiers=" << dash(qlist) << " subpath=" << dash(subpath) << " canonical=" << canon << '\n';
    }
}
```

```hint
Peel the purl from the outside in, exactly in the order the spec gives: `#`, then `?`, then `pkg:`, then
the type, then `@` (searching from the right, because namespaces can't contain `@` but some names in other
schemes might), then the name.
```

```stdin
pkg:conan/fmt@10.2.1
pkg:deb/debian/openssl@3.0.11-1?distro=debian-12&arch=amd64
pkg:GitHub/madler/zlib@v1.3.1#contrib/minizip
```

```expected
type=conan namespace=- name=fmt version=10.2.1 qualifiers=- subpath=- canonical=pkg:conan/fmt@10.2.1
type=deb namespace=debian name=openssl version=3.0.11-1 qualifiers=arch=amd64,distro=debian-12 subpath=- canonical=pkg:deb/debian/openssl@3.0.11-1?arch=amd64&distro=debian-12
type=github namespace=madler name=zlib version=v1.3.1 qualifiers=- subpath=contrib/minizip canonical=pkg:github/madler/zlib@v1.3.1#contrib/minizip
```

```stdin
conan/fmt@10.2.1
pkg:conan
pkg:/fmt@1
pkg:generic/acme/tools/
pkg:generic/a/b/c?x=1&broken
pkg:generic/a/b/c?=1
pkg:vcpkg/boost-asio
```

```expected hidden
invalid: conan/fmt@10.2.1
invalid: pkg:conan
invalid: pkg:/fmt@1
invalid: pkg:generic/acme/tools/
invalid: pkg:generic/a/b/c?x=1&broken
invalid: pkg:generic/a/b/c?=1
type=vcpkg namespace=- name=boost-asio version=- qualifiers=- subpath=- canonical=pkg:vcpkg/boost-asio
```
:::

:::exercise Lockfile dependency report {medium}
Turn a lockfile's resolved dependency graph into an SBOM-style component report.

**Input:**

- `root DEP DEP ...`: the direct dependencies of the application (each `NAME@VERSION`)
- `lock NAME@VERSION DEP DEP ...`: a locked package and its dependencies (possibly none)

**Report:**

- Compute each package's depth with a breadth-first search from the root (direct dependencies have depth
  1; visit dependencies in listed order, roots in listed order).
- A dependency (of the root or of a locked package) that has no `lock` line:
  `error: NAME@VERSION required by PARENT is not locked` (`PARENT` is `root` or `NAME@VERSION`), reported
  in BFS order when the edge is first examined; it is not reported twice.

**Output:** the errors (if any), then the reachable locked packages sorted by name, then version (string
order): `NAME@VERSION depth D direct|transitive`. Then `duplicate NAME: V1, V2` for each reachable name
with more than one version (versions in string order), then `unused NAME@VERSION` for locked packages not
reachable (in input order), then `components N`.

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
#include <queue>
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::vector<std::string> roots, lockOrder;
    std::map<std::string, std::vector<std::string>> lock;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, name;
        if (!(in >> kind)) continue;
        if (kind == "root") {
            for (std::string d; in >> d;) roots.push_back(d);
        } else if (kind == "lock") {
            in >> name;
            lockOrder.push_back(name);
            auto& v = lock[name];
            for (std::string d; in >> d;) v.push_back(d);
        }
    }
    std::map<std::string, int> depth;
    std::set<std::string> reported;
    std::queue<std::string> q;
    auto visit = [&](const std::string& dep, const std::string& parent, int d) {
        if (!lock.count(dep)) {
            if (reported.insert(dep).second)
                std::cout << "error: " << dep << " required by " << parent << " is not locked\n";
            return;
        }
        if (!depth.count(dep)) {
            depth[dep] = d;
            q.push(dep);
        }
    };
    for (const auto& r : roots) visit(r, "root", 1);
    while (!q.empty()) {
        std::string cur = q.front();
        q.pop();
        for (const auto& d : lock[cur]) visit(d, cur, depth[cur] + 1);
    }
    std::map<std::pair<std::string, std::string>, int> byName;   // (name, version) -> depth
    for (const auto& [pkg, d] : depth) {
        auto at = pkg.rfind('@');
        byName[{pkg.substr(0, at), pkg.substr(at + 1)}] = d;
    }
    std::map<std::string, std::set<std::string>> versions;
    for (const auto& [nv, d] : byName) {
        std::cout << nv.first << '@' << nv.second << " depth " << d << (d == 1 ? " direct" : " transitive") << '\n';
        versions[nv.first].insert(nv.second);
    }
    for (const auto& [name, vs] : versions)
        if (vs.size() > 1) {
            std::cout << "duplicate " << name << ": ";
            bool first = true;
            for (const auto& v : vs) { std::cout << (first ? "" : ", ") << v; first = false; }
            std::cout << '\n';
        }
    for (const auto& p : lockOrder)
        if (!depth.count(p)) std::cout << "unused " << p << '\n';
    std::cout << "components " << depth.size() << '\n';
}
```

```hint
Sort by the pair `(name, version)`, not by the string `NAME@VERSION`: `-` sorts before `@`, so
`app-core@2.0` would come before `app@1.0` as a string even though `app` < `app-core`.
```

```stdin
root spdlog@1.13.0 openssl@3.0.13
lock spdlog@1.13.0 fmt@10.2.1
lock fmt@10.2.1
lock openssl@3.0.13 zlib@1.3.1
lock zlib@1.3.1
lock fmt@9.1.0
```

```expected
fmt@10.2.1 depth 2 transitive
openssl@3.0.13 depth 1 direct
spdlog@1.13.0 depth 1 direct
zlib@1.3.1 depth 2 transitive
unused fmt@9.1.0
components 4
```

```stdin
root app-core@2.0 fmt@9.1.0 app@1.0
lock app@1.0
lock app-core@2.0 fmt@10.2.1 curl@8.7.1
lock fmt@9.1.0
lock fmt@10.2.1
lock curl@8.7.1 zlib@1.3.1 nghttp2@1.61.0
lock zlib@1.3.1
```

```expected hidden
error: nghttp2@1.61.0 required by curl@8.7.1 is not locked
app@1.0 depth 1 direct
app-core@2.0 depth 1 direct
curl@8.7.1 depth 2 transitive
fmt@10.2.1 depth 2 transitive
fmt@9.1.0 depth 1 direct
zlib@1.3.1 depth 3 transitive
duplicate fmt: 10.2.1, 9.1.0
components 6
```
:::
