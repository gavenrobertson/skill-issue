---
title: Pipeline Design
summary: What a CI/CD pipeline is made of - stages versus DAGs, fast feedback, gates, caches and their keys, build matrices for compilers and sanitizers, and artifacts that are built once and promoted.
---

**Continuous integration** (CI) means every change is merged into the main line frequently and verified
automatically: built, tested, scanned. **Continuous delivery** (CD) extends that to an always-releasable
artifact, and **continuous deployment** goes all the way to production without a manual step. The thing
that does all of this is the **pipeline**, and its design decides how fast developers get feedback and how
much you can trust what comes out the other end.

## Stages, jobs and the DAG

A pipeline is a set of **jobs** (build, unit tests, a scanner, a deploy), each running in a fresh
environment on a **runner**. The simplest structure is **stages**: all jobs in stage 1 run in parallel,
then all of stage 2, and so on. It's easy to read, but slow: one slow job in a stage holds back every job in
the next one, whether it depends on it or not.

Modern CI systems let each job declare what it **needs**, forming a **directed acyclic graph** (DAG). A job
starts as soon as its own dependencies have finished. The total time is then the length of the **critical
path**, the longest chain of dependent jobs, not the sum of the slowest job per stage.

```yaml
jobs:
  build:      { runs-on: ubuntu-24.04, steps: [...] }
  unit-tests: { needs: build, steps: [...] }
  sast:       { steps: [...] }                       # needs nothing: starts immediately
  package:    { needs: [unit-tests, sast], steps: [...] }
  deploy:     { needs: package, environment: production, steps: [...] }
```

A scheduler for such a graph needs two classic algorithms: a **topological order** (each job after its
dependencies) and **cycle detection** (a configuration where `a` needs `b` and `b` needs `a` must be
rejected, not run forever). You will build one in the exercises.

## Fast feedback first

Order work so that the most likely failures surface first and cheapest: formatting, compiler warnings and
unit tests in the first minutes; long fuzzing and integration suites later or in parallel. A pipeline that
takes an hour to say "missing semicolon" trains people to batch changes, which is the opposite of CI.
**Fail fast** (cancel the remaining matrix jobs when one fails) saves runner time on pull requests, but turn
it off for the main branch, where you want the full picture.

## Gates

A **gate** is a point where the pipeline stops unless a condition holds:

- **required status checks** on pull requests (the merge button stays grey until they pass)
- **quality and security thresholds** (no new critical findings, coverage not below X)
- **manual approval** for protected environments (GitHub "environments" with required reviewers, GitLab
  `when: manual` with protected environments)
- **policy checks** on artifacts (signed, has an SBOM, built from the main branch)

## Caching

C++ builds are slow, so caches matter: the package manager cache (vcpkg, Conan), the compiler cache
(ccache, sccache), and sometimes whole build directories. A cache is stored under a **key** and restored by
key. The rule that makes caches safe and effective: **the key must include a hash of everything that
determines the content**, usually the OS, the toolchain version and the lockfile.

```yaml
- uses: actions/cache@5a3ec84eff668545956fd18022155c47e93e2684   # v4.2.3
  with:
    path: ~/.cache/ccache
    key: ccache-${{ runner.os }}-gcc14-${{ hashFiles('vcpkg.json', 'CMakeLists.txt') }}
    restore-keys: |
      ccache-${{ runner.os }}-gcc14-
```

On an **exact hit** the cache is used as is. Otherwise `restore-keys` are tried as **prefixes**, and the
most recently created matching cache is restored as a starting point (a *partial* hit); at the end of the
job the cache is saved under the new exact key. Caches are immutable: an existing key is never
overwritten.

```cpp run
#include <cstdint>
#include <iostream>
#include <string>

// FNV-1a 64: a simple non-cryptographic hash, good enough to derive cache keys in this example.
std::uint64_t fnv1a(const std::string& s) {
    std::uint64_t h = 0xcbf29ce484222325ULL;
    for (unsigned char c : s) {
        h ^= c;
        h *= 0x100000001b3ULL;
    }
    return h;
}

int main() {
    std::string lockV1 = "fmt 10.2.1\nspdlog 1.13.0\n";
    std::string lockV2 = "fmt 11.0.2\nspdlog 1.13.0\n";
    for (const auto& lock : {lockV1, lockV1, lockV2})
        std::cout << "ccache-Linux-gcc14-" << std::hex << fnv1a(lock) << std::dec << '\n';
}
```

```output
ccache-Linux-gcc14-cc388b146595e746
ccache-Linux-gcc14-cc388b146595e746
ccache-Linux-gcc14-6c0f54d471b2edf6
```

Same lockfile, same key; one changed dependency, new key.

> **Warning:** Caches are also an attack surface. A cache written by an untrusted pull request and later
> restored by a release build is a way to inject code into your release (**cache poisoning**). GitHub
> scopes caches by branch for this reason; keep release builds on caches written only by trusted branches,
> or build releases without caches at all.

## Matrices

A **matrix** expands one job definition into the cartesian product of a few axes, which is exactly what
C++ projects need: several compilers, standard library implementations, build types and sanitizers.

```yaml
strategy:
  matrix:
    os: [ubuntu-24.04, macos-14]
    compiler: [gcc-14, clang-18]
    build: [debug, release]
    exclude:
      - os: macos-14
        compiler: gcc-14
```

Products grow fast (3 × 4 × 2 × 3 = 72 jobs), so prune them: exclude combinations that add no information,
and run the full matrix nightly instead of on every push.

## Artifacts: build once, promote

The output of a build (a binary, a package, a container image) is an **artifact**. The most important
rule of CD is to **build it once** and promote that same artifact through test, staging and production,
identified by its digest. Rebuilding for production means production runs something that was never
tested, and opens the door to a compromised build step. Module 4 adds the rest: SBOMs, signatures and
provenance attached to the artifact.

:::quiz
Jobs and durations: `build` (5 min), `test` needs build (10), `lint` (2), `package` needs test and lint
(3). With enough runners, how long does the pipeline take?

- [ ] 20 minutes, the sum of all jobs
- [x] 18 minutes, the critical path build → test → package
- [ ] 10 minutes, the longest job
- [ ] 7 minutes

`lint` runs in parallel with `build` and `test`, so the critical path is 5 + 10 + 3 = 18 minutes.
:::

:::quiz
Why must a cache key include a hash of the lockfile?

- [x] so that a dependency change produces a new key, instead of restoring a cache built for the old dependencies
- [ ] to make the cache smaller
- [ ] because cache keys must be unique per run
- [ ] to encrypt the cache

The exact key should identify the content; restore-key prefixes then give a warm (partial) start when the
lockfile changed.
:::

:::exercise Build matrix expansion {medium}
Expand a CI build matrix the way CI systems do.

**Input:** lines of three kinds:

- `axis NAME V1 V2 ...`: an axis with its values (axes in input order)
- `exclude K=V K=V ...`: remove every combination in which all the listed pairs match
- `include K=V K=V ...`: add an extra job with exactly these pairs (after the product)

**Rules:** the product lists combinations with the **first axis varying slowest**. Excludes apply only to
the product. Each include adds a job unless a job with exactly the same set of pairs already exists. If
there are more than 256 jobs in the end, print only `error: N jobs exceeds the limit of 256`.

**Output:** `job K: K1=V1, K2=V2, ...` numbered from 1 (pairs in axis order for product jobs, in the order
written for includes), then `total N jobs`.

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
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

using Job = std::vector<std::pair<std::string, std::string>>;

std::vector<std::pair<std::string, std::string>> parsePairs(std::istringstream& in) {
    std::vector<std::pair<std::string, std::string>> out;
    for (std::string kv; in >> kv;) {
        auto eq = kv.find('=');
        out.push_back({kv.substr(0, eq), kv.substr(eq + 1)});
    }
    return out;
}

int main() {
    std::vector<std::pair<std::string, std::vector<std::string>>> axes;
    std::vector<Job> excludes, includes;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "axis") {
            std::string name;
            in >> name;
            std::vector<std::string> values;
            for (std::string v; in >> v;) values.push_back(v);
            axes.push_back({name, values});
        } else if (kind == "exclude") excludes.push_back(parsePairs(in));
        else if (kind == "include") includes.push_back(parsePairs(in));
    }
    std::vector<Job> jobs;
    if (!axes.empty()) jobs.push_back({});
    for (const auto& [name, values] : axes) {
        std::vector<Job> next;
        for (const Job& j : jobs)
            for (const auto& v : values) {
                Job k = j;
                k.push_back({name, v});
                next.push_back(k);
            }
        jobs = next;
    }
    std::vector<Job> kept;
    for (const Job& j : jobs) {
        bool excluded = false;
        for (const Job& ex : excludes) {
            bool all = true;
            for (const auto& p : ex) {
                bool found = false;
                for (const auto& q : j) found = found || q == p;
                all = all && found;
            }
            excluded = excluded || all;
        }
        if (!excluded) kept.push_back(j);
    }
    for (const Job& inc : includes) {
        std::set<std::pair<std::string, std::string>> s(inc.begin(), inc.end());
        bool dup = false;
        for (const Job& j : kept) dup = dup || std::set<std::pair<std::string, std::string>>(j.begin(), j.end()) == s;
        if (!dup) kept.push_back(inc);
    }
    if (kept.size() > 256) {
        std::cout << "error: " << kept.size() << " jobs exceeds the limit of 256\n";
        return 0;
    }
    for (std::size_t i = 0; i < kept.size(); ++i) {
        std::cout << "job " << i + 1 << ": ";
        for (std::size_t k = 0; k < kept[i].size(); ++k)
            std::cout << (k ? ", " : "") << kept[i][k].first << '=' << kept[i][k].second;
        std::cout << '\n';
    }
    std::cout << "total " << kept.size() << " jobs\n";
}
```

```hint
Build the product iteratively: start with one empty job, and for each axis replace every job by one copy
per value. The first axis then automatically varies slowest.
```

```stdin
axis os linux macos
axis cc gcc clang
exclude os=macos cc=gcc
include os=linux cc=gcc san=address
include cc=clang os=linux
```

```expected
job 1: os=linux, cc=gcc
job 2: os=linux, cc=clang
job 3: os=macos, cc=clang
job 4: os=linux, cc=gcc, san=address
total 4 jobs
```

```stdin
axis a 1 2 3 4 5 6 7
axis b 1 2 3 4 5 6 7
axis c 1 2 3 4 5 6
```

```expected hidden
error: 294 jobs exceeds the limit of 256
```

```stdin
axis build debug release
exclude build=debug
exclude build=release
include build=fuzz
include build=fuzz
```

```expected hidden
job 1: build=fuzz
total 1 jobs
```
:::

:::exercise Cache restore semantics {medium}
Simulate a CI cache with exact keys, restore-key prefixes and immutable entries.

**Input:** lines processed in order:

- `seed KEY`: a cache entry that already exists (entries are ordered by creation; later = newer)
- `job NAME KEY [PREFIX ...]`: a job asks for `KEY` with optional restore prefixes

**Rules for a job:**

- If an entry with exactly `KEY` exists: `NAME: hit KEY`. Nothing is saved.
- Otherwise, for each prefix in order, find the **newest** entry whose key starts with the prefix; the
  first prefix with a match gives `NAME: partial ENTRY (via PREFIX), saved KEY`.
- Otherwise `NAME: miss, saved KEY`.
- After a partial hit or a miss, the job saves `KEY` as the newest entry.

**Output:** one line per job, then `entries N`.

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
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> entries;   // oldest first
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, a, b;
        if (!(in >> kind >> a)) continue;
        if (kind == "seed") {
            entries.push_back(a);
            continue;
        }
        in >> b;
        std::vector<std::string> prefixes;
        for (std::string p; in >> p;) prefixes.push_back(p);
        bool exact = false;
        for (const auto& e : entries) exact = exact || e == b;
        if (exact) {
            std::cout << a << ": hit " << b << '\n';
            continue;
        }
        std::string found, via;
        for (const auto& p : prefixes) {
            for (std::size_t i = entries.size(); i-- > 0;)
                if (entries[i].rfind(p, 0) == 0) { found = entries[i]; break; }
            if (!found.empty()) { via = p; break; }
        }
        if (found.empty()) std::cout << a << ": miss, saved " << b << '\n';
        else std::cout << a << ": partial " << found << " (via " << via << "), saved " << b << '\n';
        entries.push_back(b);
    }
    std::cout << "entries " << entries.size() << '\n';
}
```

```hint
Keep the entries in a vector in creation order; "newest match" is a search from the back.
```

```stdin
seed ccache-Linux-gcc14-aaaa
seed ccache-Linux-gcc14-bbbb
seed ccache-macOS-clang18-cccc
job build-1 ccache-Linux-gcc14-bbbb ccache-Linux-gcc14-
job build-2 ccache-Linux-gcc14-dddd ccache-Linux-gcc14- ccache-Linux-
job build-3 ccache-Linux-gcc15-eeee ccache-Linux-gcc15- ccache-Linux-
job build-4 ccache-Windows-msvc-ffff ccache-Windows-
```

```expected
build-1: hit ccache-Linux-gcc14-bbbb
build-2: partial ccache-Linux-gcc14-bbbb (via ccache-Linux-gcc14-), saved ccache-Linux-gcc14-dddd
build-3: partial ccache-Linux-gcc14-dddd (via ccache-Linux-), saved ccache-Linux-gcc15-eeee
build-4: miss, saved ccache-Windows-msvc-ffff
entries 6
```

```stdin
job a k1
job b k1
job c k2 k
job d k3 x k
```

```expected hidden
a: miss, saved k1
b: hit k1
c: partial k1 (via k), saved k2
d: partial k2 (via k), saved k3
entries 3
```
:::

:::exercise Pipeline DAG scheduler {hard}
Schedule a pipeline DAG: validate it, detect cycles, compute start and end times with unlimited runners,
and report the critical path.

**Input:** lines `job NAME DURATION` optionally followed by `needs DEP DEP ...`.

**Validation**, in this order (print only the first error and stop):

1. a dependency that is not a job: `error: NAME needs unknown DEP` (jobs in input order, deps in listed
   order)
2. a cycle: run a depth-first search starting from each job in input order (skipping finished jobs),
   visiting dependencies in listed order. When a dependency is already on the current DFS path, print
   `error: cycle A -> B -> ... -> A`, listing the path from that dependency to the current job and then the
   dependency again.

**Schedule:** a job starts when its last dependency ends (at 0 if it has none) and ends `DURATION` later.
Print `NAME start S end E` sorted by start time, ties in input order. Then `total T` (the latest end) and
`critical path: A -> B -> C`: start from the job with the latest end (first in input order on ties) and
repeatedly move to its dependency with the latest end (first listed on ties), then print the chain from
the first job to the last.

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
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Job { std::string name; long long dur; std::vector<std::string> needs; long long start = -1, end = -1; };

std::vector<Job> jobs;
std::map<std::string, int> idx;
std::vector<int> state;   // 0 new, 1 on path, 2 done
std::vector<int> path;
std::string cycle;

bool dfs(int u) {
    state[u] = 1;
    path.push_back(u);
    for (const auto& d : jobs[u].needs) {
        int v = idx[d];
        if (state[v] == 1) {
            auto it = std::find(path.begin(), path.end(), v);
            for (; it != path.end(); ++it) cycle += jobs[*it].name + " -> ";
            cycle += jobs[v].name;
            return false;
        }
        if (state[v] == 0 && !dfs(v)) return false;
    }
    path.pop_back();
    state[u] = 2;
    return true;
}

long long endOf(int u) {
    Job& j = jobs[u];
    if (j.end >= 0) return j.end;
    long long s = 0;
    for (const auto& d : j.needs) s = std::max(s, endOf(idx[d]));
    j.start = s;
    j.end = s + j.dur;
    return j.end;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kw;
        Job j;
        if (!(in >> kw >> j.name >> j.dur)) continue;
        if (in >> kw)
            for (std::string d; in >> d;) j.needs.push_back(d);
        idx[j.name] = static_cast<int>(jobs.size());
        jobs.push_back(j);
    }
    for (const auto& j : jobs)
        for (const auto& d : j.needs)
            if (!idx.count(d)) {
                std::cout << "error: " << j.name << " needs unknown " << d << '\n';
                return 0;
            }
    state.assign(jobs.size(), 0);
    for (int u = 0; u < static_cast<int>(jobs.size()); ++u)
        if (state[u] == 0 && !dfs(u)) {
            std::cout << "error: cycle " << cycle << '\n';
            return 0;
        }
    std::vector<int> order;
    for (int u = 0; u < static_cast<int>(jobs.size()); ++u) {
        endOf(u);
        order.push_back(u);
    }
    std::stable_sort(order.begin(), order.end(), [](int a, int b) { return jobs[a].start < jobs[b].start; });
    long long total = 0;
    int last = -1;
    for (int u : order) std::cout << jobs[u].name << " start " << jobs[u].start << " end " << jobs[u].end << '\n';
    for (int u = 0; u < static_cast<int>(jobs.size()); ++u)
        if (last < 0 || jobs[u].end > total) { total = jobs[u].end; last = u; }
    std::vector<std::string> chain;
    for (int u = last; u >= 0;) {
        chain.push_back(jobs[u].name);
        int next = -1;
        for (const auto& d : jobs[u].needs)
            if (next < 0 || jobs[idx[d]].end > jobs[next].end) next = idx[d];
        u = next;
    }
    std::cout << "total " << total << "\ncritical path: ";
    for (std::size_t i = chain.size(); i-- > 0;) std::cout << chain[i] << (i ? " -> " : "\n");
}
```

```hint
Validate in two passes: first unknown names (a simple loop), then cycles with a three-colour DFS (new, on
the current path, done). Keep the current path in a vector so you can print the cycle.
```

```hint
Once the graph is acyclic, a memoized recursive `endOf(job)` computes start and end times without an
explicit topological sort.
```

```stdin
job build 5
job test 10 needs build
job lint 2
job package 3 needs test lint
job deploy 1 needs package
```

```expected
build start 0 end 5
lint start 0 end 2
test start 5 end 15
package start 15 end 18
deploy start 18 end 19
total 19
critical path: build -> test -> package -> deploy
```

```stdin
job a 1 needs b
job b 1 needs c
job c 1 needs a
```

```expected
error: cycle a -> b -> c -> a
```

```stdin
job deploy 1 needs package
job package 2 needs build sbom
job build 4
job sbom 4 needs build
job docs 9
job sign 1 needs sbom
```

```expected hidden
build start 0 end 4
docs start 0 end 9
sbom start 4 end 8
package start 8 end 10
sign start 8 end 9
deploy start 10 end 11
total 11
critical path: build -> sbom -> package -> deploy
```

```stdin
job x 1 needs y
job y 1 needs z
```

```expected hidden
error: y needs unknown z
```

```stdin
job start 1
job a 1 needs start
job b 1 needs a d
job c 1 needs b
job d 1 needs c
```

```expected hidden
error: cycle b -> d -> c -> b
```
:::
