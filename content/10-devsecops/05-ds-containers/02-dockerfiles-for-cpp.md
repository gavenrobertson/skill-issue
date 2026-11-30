---
title: Dockerfiles for C++
summary: Multi-stage builds that keep compilers out of production images, static versus dynamic linking and what each needs at run time, scratch and distroless bases, running as a non-root user, and ordering instructions so the layer cache does its job.
---

A C++ service needs a compiler, CMake, headers and a package manager to **build**, and none of them to
**run**. The single most effective container-hardening step for C++ is to keep those two worlds apart.

## The naive Dockerfile

```dockerfile
FROM ubuntu
RUN apt-get update && apt-get install -y g++ cmake libssl-dev
COPY . /src
RUN cmake -S /src -B /build && cmake --build /build
CMD ["/build/server"]
```

It works, and it is bad in almost every way:

- **Huge**: a full compiler toolchain, headers, `apt` caches and your entire source tree ship to production
  (often 1 GB or more).
- **Large attack surface**: every package is a potential CVE that scanners will flag, and an attacker who
  gets code execution finds `gcc`, `curl`-like tools and a shell waiting for them.
- **Runs as root**: no `USER` instruction.
- **Unpinned**: `ubuntu` means `ubuntu:latest`, which changes under you; two builds a week apart differ.
- **Cache-hostile**: `COPY . /src` before the build means any change to any file (even `README.md`)
  rebuilds everything after it.

## Multi-stage builds

A Dockerfile can have several `FROM` stages. Later stages copy **only the files they need** from earlier
ones with `COPY --from=`. Only the last stage becomes the image.

```dockerfile
# syntax=docker/dockerfile:1
FROM gcc:14.2.0 AS build
WORKDIR /src
# 1. dependency manifests first: this layer only changes when dependencies change
COPY CMakeLists.txt vcpkg.json ./
RUN cmake -S . -B /build -DCMAKE_BUILD_TYPE=Release -DONLY_DEPS=ON
# 2. then the sources
COPY src/ src/
RUN cmake -S . -B /build -DCMAKE_BUILD_TYPE=Release \
 && cmake --build /build --parallel \
 && strip /build/server

FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /build/server /usr/local/bin/server
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/server"]
```

The final image contains the C and C++ runtime libraries, CA certificates, timezone data, a `nonroot` user,
and your binary. No shell, no package manager, no compiler. It is typically 20-30 MB.

> **Tip:** Use the **exec form** (`ENTRYPOINT ["/usr/local/bin/server"]`), not the shell form
> (`ENTRYPOINT /usr/local/bin/server`). The shell form runs `/bin/sh -c ...`, which becomes PID 1 and
> usually does not forward `SIGTERM` to your program (lesson 4), and it fails outright in images without a
> shell.

## Static or dynamic linking?

What your binary needs at run time decides which base image can run it. `ldd` (or `readelf -d`, which does
not execute anything) lists its `NEEDED` shared libraries:

```bash
$ readelf -d build/server | grep NEEDED
 0x0000000000000001 (NEEDED)  Shared library: [libssl.so.3]
 0x0000000000000001 (NEEDED)  Shared library: [libcrypto.so.3]
 0x0000000000000001 (NEEDED)  Shared library: [libstdc++.so.6]
 0x0000000000000001 (NEEDED)  Shared library: [libm.so.6]
 0x0000000000000001 (NEEDED)  Shared library: [libgcc_s.so.1]
 0x0000000000000001 (NEEDED)  Shared library: [libc.so.6]
```

| Option | Run-time needs | Trade-offs |
| --- | --- | --- |
| fully dynamic | every `.so` above, matching versions | smallest binary; base image must ship the right libraries; patched by updating the base image |
| `-static-libstdc++ -static-libgcc` | only glibc (`libc`, `libm`) and your third-party `.so`s | the common middle ground; runs on `distroless/cc` or `distroless/base` |
| fully static with **glibc** | nothing | the linker warns that `getaddrinfo`, `getpwnam` and friends still load NSS modules dynamically at run time; DNS can silently break |
| fully static with **musl** (Alpine toolchain) | nothing | runs on `scratch`; musl's allocator and DNS resolver behave differently from glibc's, so benchmark and test |

> **Warning:** Static linking bakes your dependencies' code into the binary. When OpenSSL ships a security
> fix, a dynamically linked service is fixed by rebuilding on a patched base image; a statically linked one
> needs a **rebuild of your code** against the fixed library. Your scanner must also know what you linked
> in, which is what an SBOM (lesson 3) is for.

### scratch and distroless

- `FROM scratch` is the empty image. Nothing exists, not even `/etc/passwd`, `/tmp` or CA certificates.
  Only fully static binaries run, and you must copy in anything else they need (certificates for TLS,
  `/etc/passwd` if you look up users, timezone data).
- **Distroless** images (`gcr.io/distroless/static`, `.../base`, `.../cc`) contain a minimal set of
  run-time files and no shell or package manager. `static` suits static binaries, `base` adds glibc,
  `cc` adds `libstdc++` and `libgcc_s`. Each has a `:nonroot` variant whose default user is UID 65532, and
  `:debug` variants with a BusyBox shell for troubleshooting (never deploy those).
- Slim distribution images (`debian:12-slim`, `ubuntu:24.04`) are the fallback when you genuinely need a
  shell or packages at run time. Then install with `--no-install-recommends` and clean the apt lists in the
  same layer.

## Running as non-root

Containers run as root unless told otherwise. Add a user and switch to it, using a **numeric** UID so that
Kubernetes can verify `runAsNonRoot` without looking up names in the image:

```dockerfile
FROM debian:12-slim
RUN groupadd --system --gid 10001 app \
 && useradd --system --uid 10001 --gid app --no-create-home --shell /usr/sbin/nologin app
COPY --from=build --chown=10001:10001 /build/server /app/server
USER 10001:10001
```

The binary itself should be owned by root and not writable by the service user; only data directories
need to belong to it. Ports below 1024 need a capability, so listen on 8080 and let the Service or load
balancer expose 80/443.

## Layer caching

Every instruction produces a layer, and BuildKit reuses a cached layer when the instruction **and its
inputs** are unchanged **and the layer below it was also reused**. The cache key behaves like a hash chain:

```cpp run
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

std::uint64_t fnv1a(std::uint64_t h, const std::string& s) {
    for (unsigned char c : s) { h ^= c; h *= 1099511628211ULL; }
    return h;
}

int main() {
    struct Step { std::string instruction, inputs; };
    auto keys = [](const std::vector<Step>& steps) {
        std::vector<std::uint64_t> out;
        std::uint64_t parent = 14695981039346656037ULL;
        for (const Step& s : steps) {
            parent = fnv1a(fnv1a(parent, s.instruction), s.inputs);   // key = H(parent, instruction, inputs)
            out.push_back(parent);
        }
        return out;
    };
    std::vector<Step> before = {{"FROM gcc:14.2.0", ""}, {"COPY CMakeLists.txt vcpkg.json ./", "deps-v1"},
                                {"RUN configure deps", ""}, {"COPY src/ src/", "main.cpp-v1"}, {"RUN build", ""}};
    std::vector<Step> after = before;
    after[3].inputs = "main.cpp-v2";   // edit one source file
    auto k1 = keys(before), k2 = keys(after);
    for (std::size_t i = 0; i < before.size(); ++i)
        std::cout << std::left << std::setw(36) << before[i].instruction << (k1[i] == k2[i] ? "CACHED" : "rebuild") << '\n';
}
```

```output
FROM gcc:14.2.0                     CACHED
COPY CMakeLists.txt vcpkg.json ./   CACHED
RUN configure deps                  CACHED
COPY src/ src/                      rebuild
RUN build                           rebuild
```

The dependency step stayed cached because its inputs (the manifests) didn't change. Had the Dockerfile
copied the whole tree first, editing `main.cpp` would have re-downloaded and rebuilt every dependency. The
rules of thumb:

- order instructions from **least** to **most** frequently changing;
- copy dependency manifests before source code;
- keep a `.dockerignore` (`build/`, `.git/`, `*.o`, local secrets) so irrelevant changes don't bust
  `COPY` layers and so nothing sensitive is sent to the builder;
- combine `apt-get update` and `apt-get install` in one `RUN`, or a cached, stale `update` layer will be
  reused with a new `install` line;
- use BuildKit cache mounts for compiler caches: `RUN --mount=type=cache,target=/root/.ccache ...` keeps
  `ccache` data across builds without putting it in any layer.

:::quiz
Which base image can run a binary linked with `-static-libstdc++ -static-libgcc` against glibc?

- [ ] `scratch`
- [x] `gcr.io/distroless/base-debian12`
- [x] `gcr.io/distroless/cc-debian12`
- [ ] `gcr.io/distroless/static-debian12`

The binary still needs glibc (`libc.so.6`, `libm.so.6` and the dynamic loader). `base` and `cc` both ship
glibc; `cc` additionally ships `libstdc++`, which this binary no longer needs. `static` and `scratch` have no
glibc at all.
:::

:::quiz
A Dockerfile does `COPY . /src` and then `RUN cmake --build`. You edit `README.md`. What happens on the next
build?

- [ ] Nothing is rebuilt, because README.md isn't compiled
- [x] The `COPY` layer's inputs changed, so it and every later step are rebuilt
- [ ] Only the `COPY` step re-runs; the build step stays cached
- [ ] BuildKit detects that the binary is identical and skips the push

The cache key of `COPY` includes the content of everything it copies. Once one step misses the cache, all
later steps miss too. A `.dockerignore` entry or a narrower `COPY` fixes it.
:::

:::exercise Pick a runtime base image {easy}
Choose the smallest suitable runtime base image for a C++ binary.

**Input:** one binary per line: `NAME LINKAGE NEEDS...`, where `LINKAGE` is `static`, `static-glibc` or
`dynamic`, followed by zero or more needs from: `shell`, `libstdc++`, `tls`, `packages`.

**Rules,** in this order:

1. needs `shell` or `packages` → `debian:12-slim`
2. `static` (fully static, e.g. musl): `scratch`, or `distroless/static` if it needs `tls` (CA
   certificates)
3. `static-glibc` (glibc dynamic, libstdc++ static): `distroless/base`
4. `dynamic`: `distroless/cc` if it needs `libstdc++`, else `distroless/base`

**Output:** `NAME -> IMAGE`, and ` (nonroot)` appended for every image except `debian:12-slim`, whose line
instead ends with ` (add a USER)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << line << " -> scratch (nonroot)\n";
    }
}
```

```cpp solution
#include <iostream>
#include <set>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string name, linkage, need;
        if (!(in >> name >> linkage)) continue;
        std::set<std::string> needs;
        while (in >> need) needs.insert(need);
        std::string image;
        if (needs.count("shell") || needs.count("packages")) image = "debian:12-slim";
        else if (linkage == "static") image = needs.count("tls") ? "distroless/static" : "scratch";
        else if (linkage == "static-glibc") image = "distroless/base";
        else image = needs.count("libstdc++") ? "distroless/cc" : "distroless/base";
        std::cout << name << " -> " << image << (image == "debian:12-slim" ? " (add a USER)" : " (nonroot)") << '\n';
    }
}
```

```hint
Collect the needs into a `std::set<std::string>` and test with `count`. Apply the rules in the order given:
the shell/packages rule overrides everything else.
```

```stdin
gateway static tls
hasher static
api dynamic libstdc++ tls
tool static-glibc
legacy dynamic libstdc++ shell
```

```expected
gateway -> distroless/static (nonroot)
hasher -> scratch (nonroot)
api -> distroless/cc (nonroot)
tool -> distroless/base (nonroot)
legacy -> debian:12-slim (add a USER)
```

```stdin
plain dynamic
cron static packages
```

```expected hidden
plain -> distroless/base (nonroot)
cron -> debian:12-slim (add a USER)
```
:::

:::exercise Layer cache simulation {medium}
Predict which Dockerfile steps a rebuild takes from the cache.

**Input:** first the steps, one per line, until a line `---`:

- `FROM IMAGE`
- `COPY SRC... DEST` (one or more sources, then a destination; a source ending in `/` is a directory)
- `RUN ANYTHING...`

Then lines naming the files changed since the last build (paths relative to the build context), until the
end of input. A line `base IMAGE` instead means that the base image tag `IMAGE` now points at a new digest.

**Rules:** a step **misses** the cache if the step before it missed, or if

- `FROM`: its image was updated;
- `COPY`: some changed file is one of its sources, or lies under one of its directory sources (`src/`
  covers `src/net/http.cpp`); a source of `.` covers every file;
- `RUN`: never by itself (its key is only the command text, which didn't change).

**Output:** one line per step: `CACHED  STEP` or `REBUILD STEP` (the step text as written; note two spaces
after `CACHED`), then `K of N steps cached`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
    }
}
```

```cpp solution
#include <iostream>
#include <set>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> steps;
    std::string line;
    while (std::getline(std::cin, line) && line != "---")
        if (!line.empty()) steps.push_back(line);
    std::set<std::string> changed, bases;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        if (line.rfind("base ", 0) == 0) bases.insert(line.substr(5));
        else changed.insert(line);
    }
    bool missed = false;
    int cached = 0;
    for (const std::string& s : steps) {
        std::istringstream in(s);
        std::string op;
        in >> op;
        if (!missed && op == "FROM") {
            std::string image;
            in >> image;
            missed = bases.count(image) > 0;
        } else if (!missed && op == "COPY") {
            std::vector<std::string> args;
            for (std::string a; in >> a;) args.push_back(a);
            for (std::size_t i = 0; i + 1 < args.size() && !missed; ++i) {
                const std::string& src = args[i];
                for (const std::string& f : changed) {
                    bool hit = src == "." || f == src || (src.back() == '/' && f.rfind(src, 0) == 0);
                    if (hit) { missed = true; break; }
                }
            }
        }
        if (missed) std::cout << "REBUILD " << s << '\n';
        else { std::cout << "CACHED  " << s << '\n'; ++cached; }
    }
    std::cout << cached << " of " << steps.size() << " steps cached\n";
}
```

```hint
Keep one `bool missed`: once it becomes true it never goes back to false, which is exactly the "the step
before it missed" rule.
```

```hint
The last word of a `COPY` line is the destination, not a source; skip it.
```

```stdin
FROM gcc:14.2.0
COPY CMakeLists.txt vcpkg.json ./
RUN cmake -S . -B /build -DONLY_DEPS=ON
COPY src/ src/
RUN cmake --build /build
---
src/net/http.cpp
```

```expected
CACHED  FROM gcc:14.2.0
CACHED  COPY CMakeLists.txt vcpkg.json ./
CACHED  RUN cmake -S . -B /build -DONLY_DEPS=ON
REBUILD COPY src/ src/
REBUILD RUN cmake --build /build
3 of 5 steps cached
```

```stdin
FROM gcc:14.2.0
COPY . /src
RUN cmake --build /build
---
README.md
```

```expected
CACHED  FROM gcc:14.2.0
REBUILD COPY . /src
REBUILD RUN cmake --build /build
1 of 3 steps cached
```

```stdin
FROM gcc:14.2.0
COPY CMakeLists.txt vcpkg.json ./
RUN deps
COPY src/ src/
RUN build
---
srcfoo/x.cpp
docs/README.md
```

```expected hidden
CACHED  FROM gcc:14.2.0
CACHED  COPY CMakeLists.txt vcpkg.json ./
CACHED  RUN deps
CACHED  COPY src/ src/
CACHED  RUN build
5 of 5 steps cached
```

```stdin
FROM gcc:14.2.0
COPY vcpkg.json ./
RUN deps
---
base gcc:14.2.0
```

```expected hidden
REBUILD FROM gcc:14.2.0
REBUILD COPY vcpkg.json ./
REBUILD RUN deps
0 of 3 steps cached
```
:::

:::exercise Missing shared libraries {medium}
Find which shared libraries a dynamically linked binary would fail to load in a given base image.

**Input:**

- `binary NAME LIB...`: the binary's `NEEDED` entries
- `lib NAME LIB...`: a library and its own `NEEDED` entries (possibly none)
- `image LIB...`: the libraries present in the runtime image

Libraries never mentioned in a `lib` line have no dependencies.

**Rules:** the loader needs the binary's libraries, their libraries, and so on (each library once, even if
several things need it, and dependency cycles are possible). A needed library is **missing** if the image
doesn't have it.

**Output:** `needs: L1 L2 ...` (every transitively needed library, sorted), then `missing: ...` (sorted) or
`missing: none`, then `verdict: runs` or `verdict: fails to start`.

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

int main() {
    std::map<std::string, std::vector<std::string>> deps;
    std::vector<std::string> roots;
    std::set<std::string> image;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, name, lib;
        if (!(in >> kind)) continue;
        if (kind == "image") {
            while (in >> lib) image.insert(lib);
            continue;
        }
        in >> name;
        std::vector<std::string> libs;
        while (in >> lib) libs.push_back(lib);
        if (kind == "binary") roots = libs;
        else deps[name] = libs;
    }
    std::set<std::string> needed;
    std::vector<std::string> stack(roots.begin(), roots.end());
    while (!stack.empty()) {
        std::string l = stack.back();
        stack.pop_back();
        if (!needed.insert(l).second) continue;
        for (const std::string& d : deps[l]) stack.push_back(d);
    }
    std::cout << "needs:";
    for (const auto& l : needed) std::cout << ' ' << l;
    std::cout << "\nmissing:";
    bool any = false;
    for (const auto& l : needed)
        if (!image.count(l)) { std::cout << ' ' << l; any = true; }
    if (!any) std::cout << " none";
    std::cout << "\nverdict: " << (any ? "fails to start" : "runs") << '\n';
}
```

```hint
This is a graph reachability problem. Use a stack (or queue) and a `std::set` of visited libraries; the set
also makes cycles harmless.
```

```stdin
binary server libssl.so.3 libstdc++.so.6 libc.so.6
lib libssl.so.3 libcrypto.so.3 libc.so.6
lib libcrypto.so.3 libc.so.6
lib libstdc++.so.6 libm.so.6 libgcc_s.so.1 libc.so.6
image libc.so.6 libm.so.6 libstdc++.so.6 libgcc_s.so.1
```

```expected
needs: libc.so.6 libcrypto.so.3 libgcc_s.so.1 libm.so.6 libssl.so.3 libstdc++.so.6
missing: libcrypto.so.3 libssl.so.3
verdict: fails to start
```

```stdin
binary tool libc.so.6
image libc.so.6 libm.so.6
```

```expected
needs: libc.so.6
missing: none
verdict: runs
```

```stdin
binary svc liba.so
lib liba.so libb.so
lib libb.so liba.so libz.so
image liba.so libb.so
```

```expected hidden
needs: liba.so libb.so libz.so
missing: libz.so
verdict: fails to start
```
:::
