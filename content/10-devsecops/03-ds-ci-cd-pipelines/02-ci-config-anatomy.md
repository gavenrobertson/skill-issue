---
title: Anatomy of a CI Configuration
summary: Reading and writing GitHub Actions workflows and GitLab CI pipelines - triggers and filters, jobs, needs, runners, steps, expressions and contexts, permissions, environments - and how expressions are expanded before your script runs.
---

Pipelines are configured as code, in YAML files that live in the repository. The two dialects you will
meet most are **GitHub Actions** and **GitLab CI**. They differ in syntax but share the same model: an event
triggers a pipeline, the pipeline consists of jobs, jobs run steps on runners. Being fluent in reading these
files matters for security, because the CI configuration has more power than almost any other file in the
repository: it runs with secrets, it can push code, and it produces what you deploy.

## A GitHub Actions workflow

```yaml
# .github/workflows/ci.yml
name: ci

on:                                   # triggers
  push:
    branches: [main, 'release/**']
  pull_request:
    paths: ['src/**', 'CMakeLists.txt']
  workflow_dispatch: {}               # manual "Run workflow" button

permissions:                          # default token scope for every job
  contents: read

env:
  CMAKE_BUILD_PARALLEL_LEVEL: 4

jobs:
  build:
    runs-on: ubuntu-24.04             # which runner executes the job
    strategy:
      matrix:
        compiler: [g++-14, clang++-18]
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683  # v4.2.2
      - name: Configure
        run: cmake -B build -DCMAKE_CXX_COMPILER=${{ matrix.compiler }}
      - run: cmake --build build && ctest --test-dir build
      - uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02  # v4.6.2
        with:
          name: server-${{ matrix.compiler }}
          path: build/server

  release:
    needs: build                      # DAG edge
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-24.04
    environment: production           # gate: required reviewers, environment secrets
    permissions:
      contents: write                 # this job alone may create a release
    steps:
      - run: ./scripts/release.sh
```

The parts:

- **`on`** selects the events. Filters (`branches`, `tags`, `paths`, with `**` globs and `!` negations)
  narrow them. `pull_request` runs the PR's code with a read-only token and no secrets when the PR comes
  from a fork; `pull_request_target` runs the *base* branch's workflow **with** secrets, which is
  dangerous, as the next lesson explains.
- **`permissions`** sets the scope of the automatic `GITHUB_TOKEN`, workflow-wide and per job.
- **`jobs`** is a map from job ID to job. **`needs`** forms the DAG; **`if`** conditions skip jobs;
  **`strategy.matrix`** expands a job.
- **`steps`** run in order in the same workspace: `uses` runs an **action** (a reusable unit from a
  repository, pinned here to a commit SHA), `run` runs a shell script.
- **`${{ ... }}`** are **expressions**, evaluated by the runner using **contexts**: `github` (event data, ref,
  actor), `matrix`, `needs` (outputs of dependencies), `env`, `secrets`, `inputs`.

## The same pipeline in GitLab CI

```yaml
# .gitlab-ci.yml
stages: [build, release]

variables:
  CMAKE_BUILD_PARALLEL_LEVEL: "4"

build:
  stage: build
  image: gcc:14
  parallel:
    matrix:
      - COMPILER: [g++, clang++]
  script:
    - cmake -B build -DCMAKE_CXX_COMPILER=$COMPILER
    - cmake --build build && ctest --test-dir build
  artifacts:
    paths: [build/server]
    expire_in: 1 week
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH

release:
  stage: release
  needs: [build]
  environment: production
  script: ./scripts/release.sh
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
      when: manual
```

GitLab uses `stages` plus optional `needs`, `rules` instead of `on` and `if`, `script` instead of
`steps`, and CI/CD **variables** (`$CI_COMMIT_BRANCH`) that the shell expands, rather than `${{ }}`
expressions that the runner expands before the shell starts.

## Expressions are text substitution

This difference is worth understanding precisely. In GitHub Actions, `${{ ... }}` inside `run:` is
replaced by its value **before** the script is written to disk and handed to the shell. The shell never
sees the expression; it sees whatever text the value contained.

```cpp run
#include <iostream>
#include <map>
#include <string>

// Replace every ${{ name }} with its value from the context, the way the runner renders `run:` scripts.
std::string render(std::string script, const std::map<std::string, std::string>& ctx) {
    std::size_t pos = 0;
    while ((pos = script.find("${{", pos)) != std::string::npos) {
        std::size_t end = script.find("}}", pos);
        if (end == std::string::npos) break;
        std::string expr = script.substr(pos + 3, end - pos - 3);
        expr.erase(0, expr.find_first_not_of(' '));
        expr.erase(expr.find_last_not_of(' ') + 1);
        auto it = ctx.find(expr);
        std::string value = it == ctx.end() ? "" : it->second;
        script.replace(pos, end + 2 - pos, value);
        pos += value.size();
    }
    return script;
}

int main() {
    std::map<std::string, std::string> ctx = {
        {"matrix.compiler", "clang++-18"},
        {"github.event.pull_request.title", "Fix typo\"; echo INJECTED; echo \""}};
    std::cout << render("cmake -DCMAKE_CXX_COMPILER=${{ matrix.compiler }} -B build", ctx) << '\n';
    std::cout << render("echo \"Title: ${{ github.event.pull_request.title }}\"", ctx) << '\n';
}
```

```output
cmake -DCMAKE_CXX_COMPILER=clang++-18 -B build
echo "Title: Fix typo"; echo INJECTED; echo ""
```

The first line is what you want. The second shows why a PR title (which any outsider controls) must never
be expanded into a script: the rendered script now runs a command of the title author's choosing. The next
lesson covers the fix.

:::quiz
In a GitHub Actions job, where does the value of `${{ matrix.compiler }}` in a `run:` step get inserted?

- [ ] the shell expands it when the step runs, like `$COMPILER`
- [x] the runner substitutes it into the script text before the shell starts
- [ ] it is passed as a command-line argument
- [ ] it's only available in `uses:` steps

Expressions are rendered into the script text. That's convenient for trusted values like matrix entries,
and dangerous for attacker-controlled ones like PR titles or branch names.
:::

:::quiz
A job has `needs: [build, test]` and `if: github.ref == 'refs/heads/main'`. On a pull request, what happens
to it?

- [ ] it runs after build and test
- [x] it is skipped, because the ref of a pull request is not `refs/heads/main`
- [ ] it fails
- [ ] it runs before build and test

`needs` orders the job; `if` decides whether it runs at all. A skipped job counts as neither success nor
failure for its own dependents unless they say so.
:::

:::exercise Branch filter evaluation {medium}
Decide whether a `push` to a branch triggers a workflow, using GitHub-style branch filters.

**Input:** first a line `branches P1 P2 ...` with the filter patterns in order, then lines `push BRANCH`.

**Patterns:** `**` matches any sequence of characters (including `/`), `*` matches any sequence without
`/`, `?` matches one character other than `/`, anything else matches itself. A pattern starting with `!`
is **negative**.

**Evaluation:** walk the patterns in order. A positive pattern that matches sets the state to *included*; a
negative pattern whose rest matches sets it to *excluded*. The last matching pattern wins; if none matches,
the branch is excluded.

**Output:** `BRANCH: run (PATTERN)` naming the last matching pattern, `BRANCH: skip (PATTERN)` if it was a
negative one, or `BRANCH: skip (no match)`.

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

bool glob(const std::string& p, std::size_t pi, const std::string& s, std::size_t si) {
    if (pi == p.size()) return si == s.size();
    if (p.compare(pi, 2, "**") == 0) {
        for (std::size_t k = si; k <= s.size(); ++k)
            if (glob(p, pi + 2, s, k)) return true;
        return false;
    }
    if (p[pi] == '*') {
        for (std::size_t k = si; k <= s.size(); ++k) {
            if (glob(p, pi + 1, s, k)) return true;
            if (k < s.size() && s[k] == '/') break;
        }
        return false;
    }
    if (si == s.size()) return false;
    if (p[pi] == '?') return s[si] != '/' && glob(p, pi + 1, s, si + 1);
    return p[pi] == s[si] && glob(p, pi + 1, s, si + 1);
}

int main() {
    std::vector<std::string> patterns;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, arg;
        if (!(in >> kind)) continue;
        if (kind == "branches") {
            while (in >> arg) patterns.push_back(arg);
        } else if (kind == "push") {
            in >> arg;
            std::string last;
            bool included = false;
            for (const auto& p : patterns) {
                bool neg = p[0] == '!';
                if (glob(neg ? p.substr(1) : p, 0, arg, 0)) {
                    included = !neg;
                    last = p;
                }
            }
            if (last.empty()) std::cout << arg << ": skip (no match)\n";
            else std::cout << arg << ": " << (included ? "run" : "skip") << " (" << last << ")\n";
        }
    }
}
```

```hint
A recursive glob matcher handles `**`, `*` and `?` cleanly: at `**` try every possible length, at `*` the
same but stop at a `/`.
```

```stdin
branches main release/** !release/**-alpha
push main
push release/1.2
push release/1.2/hotfix
push release/2.0-alpha
push feature/login
```

```expected
main: run (main)
release/1.2: run (release/**)
release/1.2/hotfix: run (release/**)
release/2.0-alpha: skip (!release/**-alpha)
feature/login: skip (no match)
```

```stdin
branches feature/* !feature/wip-* feature/wip-keep
push feature/login
push feature/wip-x
push feature/wip-keep
push feature/a/b
push feature/
push v?
```

```expected hidden
feature/login: run (feature/*)
feature/wip-x: skip (!feature/wip-*)
feature/wip-keep: run (feature/wip-keep)
feature/a/b: skip (no match)
feature/: run (feature/*)
v?: skip (no match)
```
:::

:::exercise Workflow job summary {medium}
Parse a simplified GitHub Actions workflow and summarize its jobs.

**Input:** a YAML subset. Indentation is always a multiple of two spaces. Only these lines matter:

- `jobs:` at indent 0 starts the jobs section (other indent-0 keys end it)
- `ID:` at indent 2 inside `jobs` starts a job
- at indent 4 inside a job: `runs-on: VALUE`, `needs: NAME` or `needs: [A, B, ...]`, and `steps:`
- at indent 6 after `steps:`: a list item `- uses: VALUE`, `- run: VALUE` or `- name: VALUE` (a step whose
  first key is `name:` counts as `run` if a `run:` line at indent 8 follows within the item, otherwise as
  `uses`)

Ignore every other line (comments, blank lines, other keys and deeper lines).

**Output:** one line per job in order:
`ID: runs-on R, needs [A, B], steps N (uses U, run X)` with `R` = `?` if missing and `needs []` if none.
Then, for each needed name that is not a job: `error: ID needs unknown NAME`.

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
#include <vector>

struct Job {
    std::string id, runsOn = "?";
    std::vector<std::string> needs;
    int uses = 0, run = 0;
    bool pendingName = false, pendingHasRun = false;
};

std::string trim(const std::string& s) {
    auto b = s.find_first_not_of(" "), e = s.find_last_not_of(" ");
    return b == std::string::npos ? "" : s.substr(b, e - b + 1);
}

void closeItem(Job& j) {
    if (j.pendingName) (j.pendingHasRun ? j.run : j.uses)++;
    j.pendingName = j.pendingHasRun = false;
}

int main() {
    std::vector<Job> jobs;
    bool inJobs = false, inSteps = false;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::size_t indent = line.find_first_not_of(' ');
        if (indent == std::string::npos) continue;
        std::string body = line.substr(indent);
        if (body[0] == '#') continue;
        if (indent == 0) {
            if (!jobs.empty()) closeItem(jobs.back());
            inJobs = body == "jobs:";
            inSteps = false;
            continue;
        }
        if (!inJobs) continue;
        if (indent == 2) {
            if (!jobs.empty()) closeItem(jobs.back());
            if (body.back() == ':') { jobs.push_back({}); jobs.back().id = body.substr(0, body.size() - 1); }
            inSteps = false;
            continue;
        }
        if (jobs.empty()) continue;
        Job& j = jobs.back();
        if (indent == 4) {
            closeItem(j);
            inSteps = body == "steps:";
            auto colon = body.find(':');
            std::string key = body.substr(0, colon), value = colon == std::string::npos ? "" : trim(body.substr(colon + 1));
            if (key == "runs-on") j.runsOn = value;
            else if (key == "needs") {
                if (!value.empty() && value[0] == '[') {
                    std::istringstream in(value.substr(1, value.size() - 2));
                    for (std::string n; std::getline(in, n, ',');)
                        if (!trim(n).empty()) j.needs.push_back(trim(n));
                } else if (!value.empty()) j.needs.push_back(value);
            }
        } else if (indent == 6 && inSteps && body.rfind("- ", 0) == 0) {
            closeItem(j);
            std::string item = body.substr(2);
            if (item.rfind("uses:", 0) == 0) ++j.uses;
            else if (item.rfind("run:", 0) == 0) ++j.run;
            else if (item.rfind("name:", 0) == 0) j.pendingName = true;
        } else if (indent == 8 && inSteps && j.pendingName && body.rfind("run:", 0) == 0) {
            j.pendingHasRun = true;
        }
    }
    if (!jobs.empty()) closeItem(jobs.back());
    std::set<std::string> ids;
    for (const auto& j : jobs) ids.insert(j.id);
    for (const auto& j : jobs) {
        std::cout << j.id << ": runs-on " << j.runsOn << ", needs [";
        for (std::size_t i = 0; i < j.needs.size(); ++i) std::cout << (i ? ", " : "") << j.needs[i];
        std::cout << "], steps " << j.uses + j.run << " (uses " << j.uses << ", run " << j.run << ")\n";
    }
    for (const auto& j : jobs)
        for (const auto& n : j.needs)
            if (!ids.count(n)) std::cout << "error: " << j.id << " needs unknown " << n << '\n';
}
```

```hint
Drive everything by the indentation of each line and a couple of flags (`inJobs`, `inSteps`). For
`- name:` items, remember that the step is still open and decide its kind when the next item, key or job
starts.
```

```stdin
name: ci
on: [push]
jobs:
  build:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683
      - name: Build
        run: cmake -B build && cmake --build build
      - run: ctest --test-dir build
  release:
    needs: [build, sign]
    runs-on: ubuntu-24.04
    steps:
      - name: Publish
        uses: softprops/action-gh-release@da05d552573ad5aba039eaac05058a918a7bf631
```

```expected
build: runs-on ubuntu-24.04, needs [], steps 3 (uses 1, run 2)
release: runs-on ubuntu-24.04, needs [build, sign], steps 1 (uses 1, run 0)
error: release needs unknown sign
```

```stdin
jobs:
  # comment
  lint:
    steps:
      - run: clang-format --dry-run src/*.cpp
      - name: tidy
        env:
          X: 1
        run: clang-tidy src/*.cpp

  test:
    needs: lint
    runs-on: ${{ matrix.os }}
    strategy:
      matrix:
        os: [ubuntu-24.04]
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683
permissions:
  contents: read
  steps:
```

```expected hidden
lint: runs-on ?, needs [], steps 2 (uses 0, run 2)
test: runs-on ${{ matrix.os }}, needs [lint], steps 1 (uses 1, run 0)
```
:::
