---
title: Continuous Integration for C++
summary: What a C++ CI pipeline should run and why - a build matrix across compilers, platforms and build types, unit tests, sanitizer and static-analysis jobs, formatting checks - plus a complete sample GitHub Actions workflow, caching, required checks, nightly jobs and what to do about flaky tests.
---

**Continuous integration** (CI) means every change is built and tested automatically, on clean machines,
before it's merged. It catches "works on my machine" problems, keeps `main` green, and turns the tools from
the previous modules (sanitizers, clang-tidy, clang-format) from good intentions into enforced rules.

## What to run

A C++ pipeline typically has these jobs, roughly from fastest to slowest:

| Job | Why |
| --- | --- |
| **Format check** (`clang-format --dry-run --Werror`) | style is settled by a tool, not in review |
| **Build matrix**: GCC and Clang (and MSVC if you ship on Windows), Debug and Release, Linux/macOS/Windows | each compiler has different warnings, bugs and standard library; UB often shows up only with optimization |
| **Unit tests** (`ctest --output-on-failure`) on every matrix entry | the point of it all |
| **Sanitizers**: one ASan+UBSan job, one TSan job | memory errors and races found on every change, not in production |
| **Static analysis**: clang-tidy (on changed files), cppcheck | bugs the tests don't reach |
| **Warnings as errors** (`-Werror`) in CI only | new warnings can't creep in |
| Coverage, packaging, docs | on `main` or nightly |
| **Nightly**: fuzzing, long-running tests, Valgrind, benchmarks | too slow for every pull request |

## A sample workflow

GitHub Actions is configured with YAML files in `.github/workflows/`. GitLab CI, Azure Pipelines, Jenkins
and Buildkite look different but have the same concepts: **jobs** that run in parallel on fresh machines,
**steps** inside a job, **matrices** that expand into many jobs, and **dependencies** between jobs.

```yaml
name: ci
on:
  pull_request:
  push:
    branches: [main]

jobs:
  format:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
      - run: find src include tests -name '*.cpp' -o -name '*.h' | xargs clang-format --dry-run --Werror

  build-and-test:
    needs: format
    strategy:
      fail-fast: false                 # let the other entries finish when one fails
      matrix:
        os: [ubuntu-24.04, macos-14]
        compiler: [gcc, clang]
        build_type: [Debug, Release]
        exclude:
          - os: macos-14
            compiler: gcc              # Apple Clang only on macOS
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: hendrikmuhs/ccache-action@v1.2     # cache compiler outputs between runs
      - name: Configure
        run: >
          cmake -S . -B build -G Ninja
          -DCMAKE_BUILD_TYPE=${{ matrix.build_type }}
          -DCMAKE_CXX_COMPILER=${{ matrix.compiler == 'gcc' && 'g++' || 'clang++' }}
          -DCMAKE_CXX_COMPILER_LAUNCHER=ccache
          -DWARNINGS_AS_ERRORS=ON
      - name: Build
        run: cmake --build build -j
      - name: Test
        run: ctest --test-dir build --output-on-failure -j 4

  sanitizers:
    needs: format
    runs-on: ubuntu-24.04
    strategy:
      matrix:
        preset: [asan, tsan]           # ASan+UBSan and TSan need separate builds
    steps:
      - uses: actions/checkout@v4
      - run: cmake --preset ${{ matrix.preset }} && cmake --build --preset ${{ matrix.preset }}
      - run: ctest --preset ${{ matrix.preset }}
        env:
          ASAN_OPTIONS: detect_leaks=1:halt_on_error=1
          UBSAN_OPTIONS: print_stacktrace=1:halt_on_error=1

  clang-tidy:
    needs: format
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0               # full history, to diff against the target branch
      - run: cmake -S . -B build -DCMAKE_EXPORT_COMPILE_COMMANDS=ON
      - run: git diff -U0 origin/main | clang-tidy-diff.py -p1 -path build -j 4
```

The matrix in `build-and-test` expands to 2 x 2 x 2 = 8 combinations, minus the 2 excluded ones: 6 jobs.
`needs: format` makes the expensive jobs wait for the cheap check, and skips them if it fails.

> **Tip:** Pin what you depend on: the runner image (`ubuntu-24.04`, not `ubuntu-latest`), action versions,
> and the compiler version (a container image). Otherwise CI turns red one morning because a new compiler
> added a warning, not because of your change.

## Keeping CI fast and trusted

- **Speed matters.** Developers wait for CI on every change. Cache compiler outputs (ccache, sccache) and
  dependencies (vcpkg/Conan binary caches), run jobs in parallel, and move slow suites to nightly runs.
  Aim for a pull-request pipeline of 10-15 minutes.
- **Required checks.** Protect `main` so that a pull request can't be merged until the required jobs pass
  and a reviewer approves.
- **Fail clearly.** `--output-on-failure`, sanitizer reports in the log, artifacts (test logs, core dumps)
  uploaded for failed jobs.
- **Flaky tests destroy trust.** A test that fails 1 time in 50 teaches everyone to click "re-run". Detect
  them (same commit, different results), quarantine them (still run, but not blocking) **and** file a bug,
  then fix the race or timing dependency. Most flaky C++ tests are real bugs: races, uninitialized memory,
  dependence on timing or ordering.
- **Run the same thing locally.** A `CMakePresets.json` with the CI configurations, and scripts that CI
  calls, let developers reproduce a CI failure with one command. **Pre-commit hooks** run the fast checks
  (format, lint on changed files) before code even leaves the laptop.

## Common mistakes

- Only building one configuration (usually GCC Debug), so Clang warnings, MSVC errors and optimizer-exposed
  UB reach users.
- No sanitizer job.
- 45-minute pipelines, so people batch changes into huge pull requests.
- Ignoring red builds ("it's just flaky").
- Unpinned images and tools.

:::quiz
A matrix has `os: [linux, windows, macos]`, `compiler: [gcc, clang]` and `build_type: [Debug, Release]`, and
excludes `os: windows, compiler: gcc` and `os: macos, compiler: gcc`. How many jobs run?

- [ ] 12
- [x] 8
- [ ] 10
- [ ] 6

3 x 2 x 2 = 12 combinations. Each exclude matches every combination with that `os` and `compiler`, whatever
the build type, so each removes 2: 12 - 4 = 8.
:::

:::quiz
A test fails in about 2% of CI runs and passes on re-run. What's the best response?

- [ ] Add automatic retries until it passes
- [ ] Delete the test
- [x] Quarantine it so it doesn't block merges, file a bug, and investigate (often with TSan or ASan)
- [ ] Ignore it; 98% is good enough

Retries hide the problem and teach people to ignore red builds. Flaky C++ tests very often point at a real
race or memory bug, which is exactly what CI is there to find.
:::

:::exercise Find the flaky tests {easy}
Find tests that both passed and failed on the **same** commit.

**Input:** test results `COMMIT TEST RESULT` (`RESULT` is `pass` or `fail`), one per line, until the end of
input.

**Output:** for each flaky test (sorted by name): `TEST: flaky on COMMIT, COMMIT` (the commits where it
both passed and failed, sorted). If no test is flaky, print `no flaky tests`. Finally print `runs: N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string commit, test, result;
    int runs = 0;
    while (std::cin >> commit >> test >> result) ++runs;
    std::cout << "no flaky tests\nruns: " << runs << '\n';
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <string>

int main() {
    // test -> commit -> results seen
    std::map<std::string, std::map<std::string, std::set<std::string>>> seen;
    std::string commit, test, result;
    int runs = 0;
    while (std::cin >> commit >> test >> result) {
        seen[test][commit].insert(result);
        ++runs;
    }
    bool any = false;
    for (const auto& [name, commits] : seen) {
        std::string list;
        for (const auto& [c, results] : commits)
            if (results.size() == 2) list += (list.empty() ? "" : ", ") + c;
        if (list.empty()) continue;
        std::cout << name << ": flaky on " << list << '\n';
        any = true;
    }
    if (!any) std::cout << "no flaky tests\n";
    std::cout << "runs: " << runs << '\n';
}
```

```hint
A nested map, test name to commit to the set of results, collects everything you need; a test is flaky on a
commit when that set holds both `pass` and `fail`.
```

```stdin
a1b2 CacheTest.Evicts pass
a1b2 CacheTest.Evicts fail
a1b2 ParserTest.Empty pass
c3d4 CacheTest.Evicts pass
c3d4 ParserTest.Empty fail
c3d4 ParserTest.Empty fail
```

```expected
CacheTest.Evicts: flaky on a1b2
runs: 6
```

```stdin
c1 Net.Timeout fail
c2 Net.Timeout pass
c1 Net.Retry pass
c1 Net.Retry fail
c2 Net.Retry fail
c2 Net.Retry pass
c1 Db.Open fail
c1 Db.Open pass
```

```expected
Db.Open: flaky on c1
Net.Retry: flaky on c1, c2
runs: 8
```

```stdin
c9 Only.Test pass
```

```expected hidden
no flaky tests
runs: 1
```
:::

:::exercise Expand a build matrix {medium}
Expand a CI matrix into the list of jobs.

**Input:** lines until the end of input:
- `axis NAME V1 V2 ...`: an axis and its values (at least one), in order,
- `exclude KEY=VALUE KEY=VALUE ...`: remove every combination that has **all** of these key/value pairs.

**Output:** every remaining combination, one per line, as `NAME=VALUE` pairs in axis order separated by
`, `. Combinations are listed in order with the **first** axis varying slowest (like nested loops in axis
order). Then `N jobs`. With no axes, there are no jobs.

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
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Axis {
    std::string name;
    std::vector<std::string> values;
};

int main() {
    std::vector<Axis> axes;
    std::vector<std::map<std::string, std::string>> excludes;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, word;
        in >> cmd;
        if (cmd == "axis") {
            Axis a;
            in >> a.name;
            while (in >> word) a.values.push_back(word);
            axes.push_back(a);
        } else if (cmd == "exclude") {
            std::map<std::string, std::string> rule;
            while (in >> word) {
                std::size_t eq = word.find('=');
                rule[word.substr(0, eq)] = word.substr(eq + 1);
            }
            excludes.push_back(rule);
        }
    }

    std::vector<std::vector<std::pair<std::string, std::string>>> combos;
    if (!axes.empty()) combos.push_back({});
    for (const auto& axis : axes) {
        std::vector<std::vector<std::pair<std::string, std::string>>> next;
        for (const auto& combo : combos)
            for (const auto& v : axis.values) {
                auto extended = combo;
                extended.emplace_back(axis.name, v);
                next.push_back(extended);
            }
        combos = next;
    }

    int jobs = 0;
    for (const auto& combo : combos) {
        bool excluded = false;
        for (const auto& rule : excludes) {
            bool all = true;
            for (const auto& [key, value] : rule) {
                bool found = false;
                for (const auto& [k, v] : combo)
                    if (k == key && v == value) found = true;
                if (!found) all = false;
            }
            if (all) excluded = true;
        }
        if (excluded) continue;
        for (std::size_t i = 0; i < combo.size(); ++i)
            std::cout << (i ? ", " : "") << combo[i].first << '=' << combo[i].second;
        std::cout << '\n';
        ++jobs;
    }
    std::cout << jobs << " jobs\n";
}
```

```hint
Build the combinations axis by axis: start with one empty combination, and for each axis replace every
combination by one copy per value. That produces exactly the "first axis varies slowest" order.
```

```hint
An exclude rule matches a combination when **every** key/value pair of the rule is in the combination; a
rule may mention only some of the axes.
```

```stdin
axis os linux macos
axis compiler gcc clang
exclude os=macos compiler=gcc
```

```expected
os=linux, compiler=gcc
os=linux, compiler=clang
os=macos, compiler=clang
3 jobs
```

```stdin
axis os linux windows macos
axis compiler gcc clang
axis build Debug Release
exclude os=windows compiler=gcc
exclude os=macos compiler=gcc
exclude build=Debug os=linux compiler=clang
```

```expected
os=linux, compiler=gcc, build=Debug
os=linux, compiler=gcc, build=Release
os=linux, compiler=clang, build=Release
os=windows, compiler=clang, build=Debug
os=windows, compiler=clang, build=Release
os=macos, compiler=clang, build=Debug
os=macos, compiler=clang, build=Release
7 jobs
```

```stdin
axis std 17 20 23
exclude std=20
exclude std=99
```

```expected hidden
std=17
std=23
2 jobs
```

```stdin
exclude os=linux
```

```expected hidden
0 jobs
```
:::

:::exercise Which jobs run? {medium}
Simulate a pipeline whose jobs depend on each other.

**Input:** job definitions, then results, until the end of input:
- `job NAME` or `job NAME needs A B ...`, optionally followed by the word `always` at the end: the job runs
  even if its dependencies failed or were skipped (like `if: always()`). Jobs are listed so that every job
  comes after the jobs it needs.
- `result NAME fail`: this job fails **if it runs**. Jobs without a `result` line pass when they run.

**Rules:** a job without `always` runs only if every job it needs **passed**; otherwise it is skipped. A job
with `always` runs once all its needs are finished (passed, failed or skipped), which in this simulation
means always.

**Output:** one line per job in definition order: `NAME: passed`, `NAME: failed`, or
`NAME: skipped (NEED)` naming the **first** job in its `needs` list that didn't pass. Finally
`pipeline: success` if no job failed or was skipped, otherwise `pipeline: failure`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "pipeline: success\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Job {
    std::string name;
    std::vector<std::string> needs;
    bool always = false;
};

int main() {
    std::vector<Job> jobs;
    std::set<std::string> failing;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        in >> cmd;
        if (cmd == "job") {
            Job j;
            in >> j.name;
            std::string word;
            while (in >> word) {
                if (word == "needs") continue;
                if (word == "always") j.always = true;
                else j.needs.push_back(word);
            }
            jobs.push_back(j);
        } else if (cmd == "result") {
            std::string name, outcome;
            in >> name >> outcome;
            if (outcome == "fail") failing.insert(name);
        }
    }

    std::map<std::string, std::string> status;
    bool ok = true;
    for (const auto& j : jobs) {
        std::string blocker;
        for (const auto& n : j.needs)
            if (status[n] != "passed") {
                blocker = n;
                break;
            }
        if (!blocker.empty() && !j.always) {
            status[j.name] = "skipped";
            std::cout << j.name << ": skipped (" << blocker << ")\n";
            ok = false;
            continue;
        }
        status[j.name] = failing.count(j.name) ? "failed" : "passed";
        if (status[j.name] == "failed") ok = false;
        std::cout << j.name << ": " << status[j.name] << '\n';
    }
    std::cout << "pipeline: " << (ok ? "success" : "failure") << '\n';
}
```

```hint
Because jobs come after their dependencies, you can decide each job's status in definition order, looking
up the already-decided statuses of its needs in a map.
```

```stdin
job format
job build needs format
job test needs build
job tidy needs format
result tidy fail
```

```expected
format: passed
build: passed
test: passed
tidy: failed
pipeline: failure
```

```stdin
job format
job build needs format
job test needs build
job sanitizers needs build
job report needs test sanitizers always
job deploy needs test sanitizers
result build fail
```

```expected
format: passed
build: failed
test: skipped (build)
sanitizers: skipped (build)
report: passed
deploy: skipped (test)
pipeline: failure
```

```stdin
job a
job b
job c needs a b
job d needs c always
result b fail
result c fail
result d fail
```

```expected hidden
a: passed
b: failed
c: skipped (b)
d: failed
pipeline: failure
```
:::
