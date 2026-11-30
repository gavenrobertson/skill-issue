---
title: Image Scanning and Minimal Attack Surface
summary: What vulnerability scanners actually do, SBOMs, version-range matching and severity gates, keeping secrets out of layers with build secrets, pinning by digest, signing images, and linting Dockerfiles in CI.
---

An image is software you ship, including every package in its base image that you never chose
explicitly. Securing it means three things: **know what is inside** (SBOM and scanning), **put less
inside** (minimal images), and **prove what you deploy is what you built** (pinning and signing).

## What a scanner does

Scanners such as Trivy, Grype and the ones built into registries work in two steps:

1. **Inventory.** Read the image's layers and find installed software: the distribution package database
   (`/var/lib/dpkg/status`, `/lib/apk/db/installed`, the RPM database), language lockfiles, and binaries
   with embedded version information. The result is a **Software Bill of Materials** (SBOM), usually in
   SPDX or CycloneDX format.
2. **Matching.** Compare each `(package, version)` against vulnerability databases (NVD, distribution
   security trackers, GitHub advisories). An advisory says "package `openssl` versions `>= 3.0.0, < 3.0.13`
   are affected by CVE-XXXX, fixed in `3.0.13`, severity HIGH".

```bash
$ trivy image --severity HIGH,CRITICAL --ignore-unfixed registry.example.com/team/server:1.4.2
$ syft registry.example.com/team/server:1.4.2 -o cyclonedx-json > sbom.json
```

Two blind spots matter especially for C++:

- **Vendored and statically linked code.** If you compiled zlib or OpenSSL into your binary (via a git
  submodule, `FetchContent`, vcpkg or Conan) there is no package database entry for it, and an image scan
  sees nothing. Generate an SBOM from your **build** (vcpkg and Conan can emit one) and attach it to the
  image.
- **Version comparison is not string comparison.** `1.10.0` is newer than `1.9.4`, but `"1.10.0" <
  "1.9.4"` as strings. Every ecosystem has its own rules (Debian's `epoch:upstream-revision` with `~`
  sorting before everything, semver's pre-release tags); real scanners implement each one.

```cpp run
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

std::vector<long> parts(const std::string& v) {
    std::vector<long> out;
    std::istringstream in(v);
    for (std::string p; std::getline(in, p, '.');) out.push_back(std::stol(p));
    return out;
}

int compareVersions(const std::string& a, const std::string& b) {
    std::vector<long> x = parts(a), y = parts(b);
    for (std::size_t i = 0; i < x.size() || i < y.size(); ++i) {
        long p = i < x.size() ? x[i] : 0, q = i < y.size() ? y[i] : 0;   // missing parts count as 0
        if (p != q) return p < q ? -1 : 1;
    }
    return 0;
}

int main() {
    std::string a = "1.10.0", b = "1.9.4";
    std::cout << "as strings:  " << a << (a < b ? " < " : " > ") << b << '\n';
    std::cout << "as versions: " << a << (compareVersions(a, b) < 0 ? " < " : " > ") << b << '\n';
    std::cout << "3.0 vs 3.0.0: " << (compareVersions("3.0", "3.0.0") == 0 ? "equal" : "different") << '\n';
}
```

```output
as strings:  1.10.0 < 1.9.4
as versions: 1.10.0 > 1.9.4
3.0 vs 3.0.0: equal
```

## Gates, not reports

A scan nobody acts on is decoration. Turn findings into a **gate** in CI with a clear policy, for example:

- fail the build on any CRITICAL finding, and on HIGH findings that have a fixed version available;
- report MEDIUM and LOW, but don't block on them;
- allow **time-boxed exceptions**: a finding that doesn't affect you (the vulnerable function is never
  called, or the package is unused) is suppressed with a reason and an **expiry date**, after which it
  fails again. Formats such as OpenVEX record "not affected" statements in a machine-readable way.

New CVEs are published against images you already shipped, so scan **continuously** (the registry or a
scheduled job re-scans deployed images), not only at build time.

## Minimal attack surface

Every package is something to patch and something an attacker can use. The previous lesson's distroless
image has no shell, so a remote-code-execution bug in your service cannot simply run `sh -c 'curl ... |
sh'`. Beyond the base image:

- install with `--no-install-recommends`; remove build-only packages (better: use a separate build stage);
- don't ship debugging tools; use ephemeral debug containers (`kubectl debug`) when you need them;
- one process per container; no SSH daemon, no cron, no supervisor;
- a **read-only root filesystem** at run time (module 7) so an attacker can't drop tools onto disk.

## Secrets never go in layers

Every way of passing a secret into a normal build step leaks it into the image or its metadata:

| Attempt | Where the secret ends up |
| --- | --- |
| `ENV API_TOKEN=...` | the image config; `docker inspect` shows it, and every container inherits it |
| `ARG API_TOKEN` then `--build-arg` | the image history (`docker history`) |
| `COPY .npmrc` then `RUN rm .npmrc` | the earlier layer (lesson 1) |

BuildKit's **secret mounts** make a secret available to one `RUN` as a file that is never written into a
layer:

```dockerfile
# syntax=docker/dockerfile:1
RUN --mount=type=secret,id=conan_token \
    CONAN_TOKEN="$(cat /run/secrets/conan_token)" conan install . --build=missing
```

```bash
$ docker build --secret id=conan_token,src=$HOME/.config/conan_token -t server:dev .
```

Runtime secrets (database passwords, API keys) are injected by the orchestrator when the container starts
(module 7), never baked into the image.

## Pinning and signing

A tag is a mutable pointer: `gcc:14` today and `gcc:14` next month are different images, and a compromised
registry account can repoint a tag. Pin by **digest** for reproducible, tamper-evident builds, and let a bot
(Renovate, Dependabot) open pull requests to update the digests:

```dockerfile
FROM gcr.io/distroless/cc-debian12:nonroot@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
```

(That digest is a placeholder; a real one is the hash of the manifest.) **Signing** closes the other half of
the loop: CI signs the digest it built (for example with Sigstore's `cosign`, often keyless using the CI
system's identity) and attaches **provenance** (SLSA attestations describing how and from what it was
built). The cluster's admission policy (module 7) then refuses images that aren't signed by your pipeline.

## Lint the Dockerfile

Many problems are visible in the Dockerfile itself, before anything is built. Linters such as `hadolint`
check rules like these:

| Smell | Why it matters |
| --- | --- |
| `FROM image` or `FROM image:latest` | unreproducible builds, surprise upgrades |
| no `USER` in the final stage, or `USER root` | the service runs as root |
| secret-looking names in `ENV` / `ARG` | secrets in image metadata |
| `apt-get install` without `--no-install-recommends` | extra packages, extra CVEs |
| `apt-get install` without removing `/var/lib/apt/lists` in the same `RUN` | larger image, stale indexes |
| `ADD https://...` | unverified download at build time; use `curl` with a checksum, or a build stage |
| shell-form `CMD` / `ENTRYPOINT` | a shell becomes PID 1 and swallows signals |

:::quiz
Your service statically links a vulnerable version of zlib built from source with CMake `FetchContent`. The
base image is `distroless/cc` with no zlib package. What does a typical image scan report?

- [ ] The zlib vulnerability, because scanners disassemble binaries
- [x] Nothing about zlib, because there is no package database entry for it
- [ ] A warning that the binary is statically linked
- [ ] The vulnerability, but only if the binary is not stripped

Image scanners mostly inventory package databases and lockfiles. Code you vendored or linked statically is
invisible unless your build produces an SBOM that lists it.
:::

:::quiz
Which ways of giving a build step a registry token keep it out of the final image **and** its history?

- [ ] `ENV REGISTRY_TOKEN=...` followed by `ENV REGISTRY_TOKEN=` later
- [ ] `ARG REGISTRY_TOKEN` with `--build-arg`
- [x] `RUN --mount=type=secret,id=registry_token ...` with `--secret`
- [ ] `COPY token.txt` and `RUN rm token.txt` in the next step

Only the BuildKit secret mount exposes the value to a single step without writing it to a layer or to the
image config and history.
:::

:::exercise Compare package versions {easy}
Compare dotted version strings the way a simple scanner does.

**Input:** lines `A B`, two versions made of numeric parts separated by `.` (for example `3.0.13`).

**Rules:** compare part by part as integers; a missing part counts as `0`, so `1.2` equals `1.2.0`.

**Output:** `A < B`, `A = B` or `A > B`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string a, b;
    while (std::cin >> a >> b) {
        std::cout << a << (a < b ? " < " : a == b ? " = " : " > ") << b << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

std::vector<long long> parts(const std::string& v) {
    std::vector<long long> out;
    std::istringstream in(v);
    for (std::string p; std::getline(in, p, '.');) out.push_back(std::stoll(p));
    return out;
}

int main() {
    std::string a, b;
    while (std::cin >> a >> b) {
        auto x = parts(a), y = parts(b);
        int cmp = 0;
        for (std::size_t i = 0; cmp == 0 && (i < x.size() || i < y.size()); ++i) {
            long long p = i < x.size() ? x[i] : 0, q = i < y.size() ? y[i] : 0;
            if (p != q) cmp = p < q ? -1 : 1;
        }
        std::cout << a << (cmp < 0 ? " < " : cmp == 0 ? " = " : " > ") << b << '\n';
    }
}
```

```hint
Split each version with `std::getline(stream, part, '.')` and convert each part with `std::stoll`. Then walk
both vectors up to the longer length.
```

```stdin
1.10.0 1.9.4
3.0.13 3.0.13
1.2 1.2.0
2.0 10.0
```

```expected
1.10.0 > 1.9.4
3.0.13 = 3.0.13
1.2 = 1.2.0
2.0 < 10.0
```

```stdin
1.0.0.1 1.0
007.1 7.1
0.9.99 1.0
```

```expected hidden
1.0.0.1 > 1.0
007.1 = 7.1
0.9.99 < 1.0
```
:::

:::exercise Vulnerability gate {medium}
Match an image's packages against advisories and decide whether CI should let the image through.

**Input:**

- `today YYYY-MM-DD` (first line)
- `pkg NAME VERSION`: an installed package
- `vuln ID PKG SEVERITY INTRODUCED FIXED`: versions `>= INTRODUCED` and `< FIXED` are affected; `FIXED` is
  `-` when no fix exists (then every version `>= INTRODUCED` is affected). `SEVERITY` is `CRITICAL`, `HIGH`,
  `MEDIUM` or `LOW`.
- `ignore ID UNTIL`: suppress that advisory while `today <= UNTIL` (dates compare as strings)

Versions compare as in the previous exercise.

**Output:** every finding (an advisory whose package is installed at an affected version), sorted by
severity (CRITICAL first) then by ID:
`SEVERITY ID PKG VERSION fixed in FIXED` (or `no fix` when `FIXED` is `-`), with ` [ignored until UNTIL]`
appended to suppressed findings, and ` [expired exception]` appended to findings whose exception date has
passed. Then `gate: FAIL (N blocking)` or `gate: PASS`, where a finding is **blocking** if it is not
suppressed and is CRITICAL, or HIGH with a fix.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
    }
    std::cout << "gate: PASS\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

int cmpVersion(const std::string& a, const std::string& b) {
    auto parts = [](const std::string& v) {
        std::vector<long long> out;
        std::istringstream in(v);
        for (std::string p; std::getline(in, p, '.');) out.push_back(std::stoll(p));
        return out;
    };
    auto x = parts(a), y = parts(b);
    for (std::size_t i = 0; i < x.size() || i < y.size(); ++i) {
        long long p = i < x.size() ? x[i] : 0, q = i < y.size() ? y[i] : 0;
        if (p != q) return p < q ? -1 : 1;
    }
    return 0;
}

struct Finding {
    int rank;
    std::string sev, id, pkg, version, fixed, note;
    bool blocking;
};

int main() {
    std::string today, kind;
    std::map<std::string, std::string> pkgs, ignores;
    struct Vuln { std::string id, pkg, sev, intro, fixed; };
    std::vector<Vuln> vulns;
    while (std::cin >> kind) {
        if (kind == "today") std::cin >> today;
        else if (kind == "pkg") { std::string n, v; std::cin >> n >> v; pkgs[n] = v; }
        else if (kind == "ignore") { std::string id, until; std::cin >> id >> until; ignores[id] = until; }
        else if (kind == "vuln") { Vuln v; std::cin >> v.id >> v.pkg >> v.sev >> v.intro >> v.fixed; vulns.push_back(v); }
    }
    const std::vector<std::string> order = {"CRITICAL", "HIGH", "MEDIUM", "LOW"};
    std::vector<Finding> found;
    for (const Vuln& v : vulns) {
        auto it = pkgs.find(v.pkg);
        if (it == pkgs.end()) continue;
        const std::string& ver = it->second;
        if (cmpVersion(ver, v.intro) < 0) continue;
        if (v.fixed != "-" && cmpVersion(ver, v.fixed) >= 0) continue;
        Finding f{static_cast<int>(std::find(order.begin(), order.end(), v.sev) - order.begin()), v.sev, v.id, v.pkg, ver, v.fixed, "", false};
        bool suppressed = false;
        if (auto ig = ignores.find(v.id); ig != ignores.end()) {
            if (today <= ig->second) { suppressed = true; f.note = " [ignored until " + ig->second + "]"; }
            else f.note = " [expired exception]";
        }
        f.blocking = !suppressed && (v.sev == "CRITICAL" || (v.sev == "HIGH" && v.fixed != "-"));
        found.push_back(f);
    }
    std::sort(found.begin(), found.end(), [](const Finding& a, const Finding& b) {
        return a.rank != b.rank ? a.rank < b.rank : a.id < b.id;
    });
    int blocking = 0;
    for (const Finding& f : found) {
        std::cout << f.sev << ' ' << f.id << ' ' << f.pkg << ' ' << f.version << ' '
                  << (f.fixed == "-" ? "no fix" : "fixed in " + f.fixed) << f.note << '\n';
        blocking += f.blocking;
    }
    if (blocking) std::cout << "gate: FAIL (" << blocking << " blocking)\n";
    else std::cout << "gate: PASS\n";
}
```

```hint
A version is affected when `cmp(version, introduced) >= 0` and either there is no fix or
`cmp(version, fixed) < 0`.
```

```hint
ISO dates (`YYYY-MM-DD`) sort correctly as plain strings, so `today <= until` is all you need.
```

```stdin
today 2026-03-01
pkg openssl 3.0.11
pkg zlib 1.2.13
pkg libxml2 2.9.14
pkg curl 8.5.0
vuln CVE-2099-0001 openssl HIGH 3.0.0 3.0.13
vuln CVE-2099-0002 zlib CRITICAL 1.2.0 1.2.12
vuln CVE-2099-0003 libxml2 MEDIUM 2.9.0 -
vuln CVE-2099-0004 curl HIGH 8.0.0 -
vuln CVE-2099-0005 libxml2 CRITICAL 2.9.10 2.11.0
ignore CVE-2099-0005 2026-04-01
```

```expected
CRITICAL CVE-2099-0005 libxml2 2.9.14 fixed in 2.11.0 [ignored until 2026-04-01]
HIGH CVE-2099-0001 openssl 3.0.11 fixed in 3.0.13
HIGH CVE-2099-0004 curl 8.5.0 no fix
MEDIUM CVE-2099-0003 libxml2 2.9.14 no fix
gate: FAIL (1 blocking)
```

```stdin
today 2026-06-15
pkg openssl 3.0.13
pkg glibc 2.36
vuln CVE-2099-0101 openssl HIGH 3.0.0 3.0.13
vuln CVE-2099-0102 glibc CRITICAL 2.30 2.37
ignore CVE-2099-0102 2026-06-14
```

```expected
CRITICAL CVE-2099-0102 glibc 2.36 fixed in 2.37 [expired exception]
gate: FAIL (1 blocking)
```

```stdin
today 2026-01-01
pkg busybox 1.36.1
vuln CVE-2099-0201 busybox LOW 1.0 -
vuln CVE-2099-0202 busybox HIGH 1.36.1 1.36.2
vuln CVE-2099-0203 bash CRITICAL 5.0 5.3
ignore CVE-2099-0202 2026-01-01
```

```expected hidden
HIGH CVE-2099-0202 busybox 1.36.1 fixed in 1.36.2 [ignored until 2026-01-01]
LOW CVE-2099-0201 busybox 1.36.1 no fix
gate: PASS
```
:::

:::exercise Dockerfile linter {hard}
Write a small Dockerfile linter with the rules from this lesson.

**Input:** a Dockerfile. Lines ending in `\` continue on the next line: join them (replace the `\` and the
line break with a single space) and report the line number of the **first** physical line. Skip empty
lines and lines starting with `#`. An instruction's keyword is its first word, matched case-insensitively.

**Rules:**

- `DS001 error`: `FROM` image with no tag or the tag `latest` (`FROM image` / `FROM image:latest`).
  Message: `pin a version tag for IMAGE`. A tag is the part after the last `:` that comes after the last
  `/`; anything after `@` is a digest.
- `DS002 warning`: `FROM` image not pinned by digest (no `@sha256:`). Message: `pin IMAGE by digest`.
  Both FROM rules skip `scratch` and references to an earlier stage name (`FROM build`, where an earlier
  `FROM ... AS build` declared it, case-insensitively for `AS`).
- `DS003 error`: the **final** stage runs as root: its last `USER` is `root`, `0` or starts with `root:`
  or `0:` (message `final stage runs as root`, at that `USER` line), or it has no `USER` at all (same
  message, at its `FROM` line).
- `DS004 error`: `ENV` or `ARG` defining a name that contains `SECRET`, `PASSWORD`, `TOKEN` or `KEY`
  (case-insensitive). Definitions are the words after the keyword, each `NAME=VALUE` or just `NAME`. One
  finding per offending name: `secret-like variable NAME in ENV` (or `ARG`).
- `DS005 warning`: `RUN` containing `apt-get install` without `--no-install-recommends`.
  Message: `use --no-install-recommends`.
- `DS006 warning`: `RUN` containing `apt-get install` but not `rm -rf /var/lib/apt/lists`.
  Message: `clean apt lists in the same RUN`.
- `DS007 error`: `ADD` whose arguments include a word starting with `http://` or `https://`.
  Message: `ADD from a URL is not verified`.
- `DS008 warning`: `CMD` or `ENTRYPOINT` whose arguments don't start with `[`. Message: `use exec form for
  KEYWORD` (keyword in upper case).

**Output:** findings sorted by line number, then by rule code (a rule can fire more than once on a line;
keep those in the order the names appear): `line N: CODE SEVERITY: MESSAGE`. Then
`E error(s), W warning(s)` (always written exactly like that).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "0 error(s), 0 warning(s)\n";
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <set>
#include <sstream>
#include <string>
#include <tuple>
#include <vector>

struct Finding {
    int line;
    std::string code, severity, message;
    int seq;
};

std::string upper(std::string s) {
    for (char& c : s) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    return s;
}

int main() {
    // 1. join continuation lines
    std::vector<std::pair<int, std::string>> instrs;
    std::string line, pending;
    int lineNo = 0, startLine = 0;
    while (std::getline(std::cin, line)) {
        ++lineNo;
        if (pending.empty()) {
            std::size_t p = line.find_first_not_of(" \t");
            if (p == std::string::npos || line[p] == '#') continue;
            startLine = lineNo;
        }
        bool cont = !line.empty() && line.back() == '\\';
        pending += cont ? line.substr(0, line.size() - 1) + " " : line;
        if (!cont) { instrs.push_back({startLine, pending}); pending.clear(); }
    }
    if (!pending.empty()) instrs.push_back({startLine, pending});

    std::vector<Finding> out;
    int seq = 0;
    auto add = [&](int ln, const std::string& code, const std::string& sev, const std::string& msg) {
        out.push_back({ln, code, sev, msg, seq++});
    };
    std::set<std::string> stages;
    int finalFrom = 0, finalUserLine = 0;
    std::string finalUser;
    for (const auto& [ln, text] : instrs) {
        std::istringstream in(text);
        std::string kw;
        in >> kw;
        kw = upper(kw);
        std::vector<std::string> args;
        for (std::string w; in >> w;) args.push_back(w);
        if (kw == "FROM" && !args.empty()) {
            std::string image = args[0];
            finalFrom = ln;
            finalUser.clear();
            finalUserLine = 0;
            bool stageRef = stages.count(upper(image)) > 0;
            if (args.size() >= 3 && upper(args[1]) == "AS") stages.insert(upper(args[2]));
            if (image == "scratch" || stageRef) continue;
            std::string ref = image.substr(0, image.find('@'));
            std::size_t slash = ref.rfind('/');
            std::size_t colon = ref.rfind(':');
            bool hasTag = colon != std::string::npos && (slash == std::string::npos || colon > slash);
            std::string tag = hasTag ? ref.substr(colon + 1) : "";
            if (tag.empty() || tag == "latest") add(ln, "DS001", "error", "pin a version tag for " + image);
            if (image.find("@sha256:") == std::string::npos) add(ln, "DS002", "warning", "pin " + image + " by digest");
        } else if (kw == "USER" && !args.empty()) {
            finalUser = args[0];
            finalUserLine = ln;
        } else if (kw == "ENV" || kw == "ARG") {
            for (const std::string& a : args) {
                std::string name = upper(a.substr(0, a.find('=')));
                for (const char* bad : {"SECRET", "PASSWORD", "TOKEN", "KEY"})
                    if (name.find(bad) != std::string::npos) {
                        add(ln, "DS004", "error", "secret-like variable " + a.substr(0, a.find('=')) + " in " + kw);
                        break;
                    }
            }
        } else if (kw == "RUN") {
            if (text.find("apt-get install") != std::string::npos) {
                if (text.find("--no-install-recommends") == std::string::npos)
                    add(ln, "DS005", "warning", "use --no-install-recommends");
                if (text.find("rm -rf /var/lib/apt/lists") == std::string::npos)
                    add(ln, "DS006", "warning", "clean apt lists in the same RUN");
            }
        } else if (kw == "ADD") {
            for (const std::string& a : args)
                if (a.rfind("http://", 0) == 0 || a.rfind("https://", 0) == 0) {
                    add(ln, "DS007", "error", "ADD from a URL is not verified");
                    break;
                }
        } else if (kw == "CMD" || kw == "ENTRYPOINT") {
            if (args.empty() || args[0][0] != '[') add(ln, "DS008", "warning", "use exec form for " + kw);
        }
    }
    if (finalFrom) {
        if (finalUserLine == 0) add(finalFrom, "DS003", "error", "final stage runs as root");
        else if (finalUser == "root" || finalUser == "0" || finalUser.rfind("root:", 0) == 0 || finalUser.rfind("0:", 0) == 0)
            add(finalUserLine, "DS003", "error", "final stage runs as root");
    }
    std::sort(out.begin(), out.end(), [](const Finding& a, const Finding& b) {
        return std::tie(a.line, a.code, a.seq) < std::tie(b.line, b.code, b.seq);
    });
    int errors = 0, warnings = 0;
    for (const Finding& f : out) {
        std::cout << "line " << f.line << ": " << f.code << ' ' << f.severity << ": " << f.message << '\n';
        (f.severity == "error" ? errors : warnings)++;
    }
    std::cout << errors << " error(s), " << warnings << " warning(s)\n";
}
```

```hint
Do it in two passes: first turn physical lines into logical instructions (joining `\` continuations and
remembering the first line number), then apply the rules to each instruction.
```

```hint
DS003 depends on the whole final stage, so remember the line of the last `FROM` and the last `USER` seen
since it, and decide after the loop.
```

```hint
For the tag, strip any `@digest` first, then look for a `:` after the last `/`. That way
`registry.example.com:5000/app` is correctly seen as having no tag.
```

```stdin
FROM ubuntu AS build
ARG GITHUB_TOKEN
RUN apt-get update && apt-get install -y g++ cmake
COPY . /src
RUN cmake -S /src -B /b && cmake --build /b
FROM debian:latest
ENV LOG_LEVEL=info API_KEY=not-a-real-key
COPY --from=build /b/server /server
CMD /server
```

```expected
line 1: DS001 error: pin a version tag for ubuntu
line 1: DS002 warning: pin ubuntu by digest
line 2: DS004 error: secret-like variable GITHUB_TOKEN in ARG
line 3: DS005 warning: use --no-install-recommends
line 3: DS006 warning: clean apt lists in the same RUN
line 6: DS001 error: pin a version tag for debian:latest
line 6: DS002 warning: pin debian:latest by digest
line 6: DS003 error: final stage runs as root
line 7: DS004 error: secret-like variable API_KEY in ENV
line 9: DS008 warning: use exec form for CMD
5 error(s), 5 warning(s)
```

```stdin
# syntax=docker/dockerfile:1
FROM gcc:14.2.0@sha256:1111111111111111111111111111111111111111111111111111111111111111 AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends libssl-dev \
 && rm -rf /var/lib/apt/lists/*

FROM gcr.io/distroless/cc-debian12:nonroot@sha256:2222222222222222222222222222222222222222222222222222222222222222
COPY --from=build /b/server /usr/local/bin/server
USER 65532:65532
ENTRYPOINT ["/usr/local/bin/server"]
```

```expected
0 error(s), 0 warning(s)
```

```stdin
FROM registry.example.com:5000/base AS base
from base
add https://example.com/tool.tar.gz /opt/
Env db_password=changeme PATH=/usr/bin
user root
FROM scratch
COPY --from=base /app /app
USER 0:0
entrypoint ["/app"]
```

```expected hidden
line 1: DS001 error: pin a version tag for registry.example.com:5000/base
line 1: DS002 warning: pin registry.example.com:5000/base by digest
line 3: DS007 error: ADD from a URL is not verified
line 4: DS004 error: secret-like variable db_password in ENV
line 8: DS003 error: final stage runs as root
4 error(s), 1 warning(s)
```
:::
