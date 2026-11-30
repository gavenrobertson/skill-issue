---
title: "CI/CD Pipelines: Challenges"
summary: Hard problems - a pipeline simulator with limited runners and failure propagation, affected-target detection for a monorepo, a taint tracker for workflow injection, and a progressive canary controller.
---

These problems are the guts of real CI/CD systems: the scheduler that decides what runs where, the logic
that decides what to build at all, the analyzer that finds injection paths across steps, and the
controller that walks a release from 5% to 100%. Specs are exact; ties and edge cases are where the hidden
tests live.

## Warm-up: predict the output

:::quiz
Jobs: `a` (4 min), `b` (4), `c` (4), all without dependencies, and `d` (1) needing all three. With **two**
runners and jobs started in input order whenever a runner is free, when does `d` finish?

- [ ] 5
- [x] 9
- [ ] 12
- [ ] 13

`a` and `b` run 0-4, `c` runs 4-8 on the first free runner, so `d` can start at 8 and ends at 9. With
three runners it would end at 5: runner count changes the critical path.
:::

:::quiz
Which `run:` step is safe from script injection by a PR author?

- [ ] `run: echo "${{ github.event.pull_request.title }}"`
- [ ] `run: echo '${{ github.event.pull_request.title }}'` (single quotes)
- [x] `env: T: ${{ github.event.pull_request.title }}` with `run: echo "$T"`
- [ ] `run: echo ${{ toJSON(github.event.pull_request.title) }}`

Quoting inside the script doesn't help, because the attacker's text is pasted in before the shell parses
anything and can simply close the quote. Only the environment-variable route keeps the value out of the
script text.
:::

## Problems

:::exercise Pipeline simulator with runners {hard}
Simulate a pipeline on a limited number of runners, including failures and the jobs they skip.

**Input:** the first line is `runners R`. Then jobs: `job NAME DURATION [fail] [needs DEP ...]` (`fail`
means the job will fail at its end). The graph is valid (no unknown names, no cycles).

**Simulation** in integer time starting at 0. At each moment where something happens:

1. all jobs ending at this time end, in input order: `t=T end NAME ok` or `t=T end NAME failed`
2. jobs that can never run now are skipped, in input order: a pending job with a failed or skipped
   dependency prints `skip NAME (needs DEP)`, naming the first such dependency in its list; repeat until
   nothing changes
3. pending jobs whose dependencies all succeeded start, in input order, while a runner is free:
   `t=T start NAME`

**Output:** the event lines, then `pipeline succeeded at t=T` or `pipeline failed at t=T`, where `T` is the
time the last job ended (0 if no job ran).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    int runners;
    std::cin >> word >> runners;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Job {
    std::string name;
    long long dur = 0;
    bool fails = false;
    std::vector<std::string> needs;
    std::string state = "pending";   // pending, running, ok, failed, skipped
    long long end = 0;
};

int main() {
    std::string line, word;
    std::getline(std::cin, line);
    int runners = 0;
    std::istringstream(line) >> word >> runners;
    std::vector<Job> jobs;
    std::map<std::string, int> idx;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        Job j;
        if (!(in >> word >> j.name >> j.dur)) continue;
        bool inNeeds = false;
        for (std::string w; in >> w;) {
            if (inNeeds) j.needs.push_back(w);
            else if (w == "fail") j.fails = true;
            else if (w == "needs") inNeeds = true;
        }
        idx[j.name] = static_cast<int>(jobs.size());
        jobs.push_back(j);
    }
    long long t = 0, lastEnd = 0;
    int busy = 0;
    bool anyFailed = false;
    while (true) {
        for (auto& j : jobs)
            if (j.state == "running" && j.end == t) {
                j.state = j.fails ? "failed" : "ok";
                anyFailed = anyFailed || j.fails;
                --busy;
                lastEnd = t;
                std::cout << "t=" << t << " end " << j.name << ' ' << (j.fails ? "failed" : "ok") << '\n';
            }
        for (bool changed = true; changed;) {
            changed = false;
            for (auto& j : jobs) {
                if (j.state != "pending") continue;
                for (const auto& d : j.needs) {
                    const std::string& s = jobs[idx[d]].state;
                    if (s == "failed" || s == "skipped") {
                        j.state = "skipped";
                        changed = true;
                        std::cout << "skip " << j.name << " (needs " << d << ")\n";
                        break;
                    }
                }
            }
        }
        for (auto& j : jobs) {
            if (busy == runners) break;
            if (j.state != "pending") continue;
            bool ready = std::all_of(j.needs.begin(), j.needs.end(), [&](const std::string& d) { return jobs[idx[d]].state == "ok"; });
            if (!ready) continue;
            j.state = "running";
            j.end = t + j.dur;
            ++busy;
            std::cout << "t=" << t << " start " << j.name << '\n';
        }
        long long next = -1;
        for (const auto& j : jobs)
            if (j.state == "running" && (next < 0 || j.end < next)) next = j.end;
        if (next < 0) break;
        t = next;
    }
    std::cout << "pipeline " << (anyFailed ? "failed" : "succeeded") << " at t=" << lastEnd << '\n';
}
```

```stdin
runners 2
job a 4
job b 4
job c 4
job d 1 needs a b c
```

```expected
t=0 start a
t=0 start b
t=4 end a ok
t=4 end b ok
t=4 start c
t=8 end c ok
t=8 start d
t=9 end d ok
pipeline succeeded at t=9
```

```stdin
runners 3
job build 5
job lint 1 fail
job unit 3 needs build
job package 2 needs unit lint
job deploy 1 needs package
job docs 2
```

```expected
t=0 start build
t=0 start lint
t=0 start docs
t=1 end lint failed
skip package (needs lint)
skip deploy (needs package)
t=2 end docs ok
t=5 end build ok
t=5 start unit
t=8 end unit ok
pipeline failed at t=8
```

```stdin
runners 1
job z 0
job y 2 needs z
job x 1 fail needs z
job w 1 needs x y
job v 3 needs y
job u 1 needs w
```

```expected hidden
t=0 start z
t=0 end z ok
t=0 start y
t=2 end y ok
t=2 start x
t=3 end x failed
skip w (needs x)
skip u (needs w)
t=3 start v
t=6 end v ok
pipeline failed at t=6
```

```stdin
runners 4
job only 7 fail
```

```expected hidden
t=0 start only
t=7 end only failed
pipeline failed at t=7
```
:::

:::exercise Affected targets in a monorepo {hard}
Decide which build targets a change affects, so CI builds and tests only what is needed.

**Input:** target definitions, then a line `changed` followed by changed file paths (one per line):

- `target NAME PATTERN PATTERN ...`: the target owns files matching its patterns; patterns use the same
  syntax and evaluation as GitHub branch filters: `**` any characters, `*` any characters except `/`,
  `?` one character except `/`, a leading `!` negates; the last matching pattern decides whether a file
  belongs to the target
- `deps NAME DEP DEP ...`: `NAME` depends on these targets (it may appear several times; all deps are
  defined targets, no cycles)

**Rules:** a target is **directly** affected if it owns at least one changed file. It is **transitively**
affected if any of its dependencies is affected. A changed file owned by no target is **unowned**.

**Output:**

- for each affected target, in input order of the `target` lines:
  `NAME: direct (FILE)` with the first changed file (in input order) it owns, or
  `NAME: via DEP` naming the first dependency (in the order listed across its `deps` lines) that is
  affected
- `unowned FILE` for each unowned file in input order
- `affected A of N targets`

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

struct Target { std::string name; std::vector<std::string> patterns, deps; int state = 0; std::string reason; };

std::vector<Target> targets;
std::map<std::string, int> idx;

bool owns(const Target& t, const std::string& file) {
    bool in = false;
    for (const auto& p : t.patterns) {
        bool neg = !p.empty() && p[0] == '!';
        if (glob(neg ? p.substr(1) : p, 0, file, 0)) in = !neg;
    }
    return in;
}

// 0 = unknown, 1 = affected, 2 = not affected
bool affected(int i) {
    Target& t = targets[static_cast<std::size_t>(i)];
    if (t.state) return t.state == 1;
    if (!t.reason.empty()) { t.state = 1; return true; }
    for (const auto& d : t.deps)
        if (affected(idx[d])) { t.reason = "via " + d; t.state = 1; return true; }
    t.state = 2;
    return false;
}

int main() {
    std::string line;
    std::vector<std::string> changed;
    bool inChanged = false;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        if (inChanged) { changed.push_back(line); continue; }
        std::istringstream in(line);
        std::string kind, name;
        in >> kind;
        if (kind == "changed") { inChanged = true; continue; }
        in >> name;
        if (kind == "target") {
            idx[name] = static_cast<int>(targets.size());
            targets.push_back({name, {}, {}, 0, ""});
            for (std::string p; in >> p;) targets.back().patterns.push_back(p);
        } else if (kind == "deps") {
            for (std::string d; in >> d;) targets[static_cast<std::size_t>(idx[name])].deps.push_back(d);
        }
    }
    std::vector<std::string> unowned;
    for (const auto& f : changed) {
        bool any = false;
        for (auto& t : targets)
            if (owns(t, f)) {
                any = true;
                if (t.reason.empty()) t.reason = "direct (" + f + ")";
            }
        if (!any) unowned.push_back(f);
    }
    int count = 0;
    for (int i = 0; i < static_cast<int>(targets.size()); ++i)
        if (affected(i)) {
            ++count;
            std::cout << targets[static_cast<std::size_t>(i)].name << ": " << targets[static_cast<std::size_t>(i)].reason << '\n';
        }
    for (const auto& f : unowned) std::cout << "unowned " << f << '\n';
    std::cout << "affected " << count << " of " << targets.size() << " targets\n";
}
```

```stdin
target core src/core/** include/core/**
target net src/net/** !src/net/**/*.md
target server src/server/**
target docs docs/** **.md
deps net core
deps server net
changed
src/core/buffer.cpp
README.md
```

```expected
core: direct (src/core/buffer.cpp)
net: via core
server: via net
docs: direct (README.md)
affected 4 of 4 targets
```

```stdin
target core src/core/** include/core/**
target net src/net/** !src/net/**/*.md
target server src/server/**
target cli src/cli/*.cpp
deps net core
deps server net
deps cli core
changed
src/net/docs/usage.md
src/cli/sub/main.cpp
src/server/main.cpp
.github/workflows/ci.yml
```

```expected hidden
server: direct (src/server/main.cpp)
unowned src/net/docs/usage.md
unowned src/cli/sub/main.cpp
unowned .github/workflows/ci.yml
affected 1 of 4 targets
```

```stdin
target a x/**
target b y/**
target c z/**
deps c a
deps c b
changed
y/1
```

```expected hidden
b: direct (y/1)
c: via b
affected 2 of 3 targets
```
:::

:::exercise Workflow injection taint tracker {hard}
Track attacker-controlled data across steps and jobs of a workflow and find where it reaches a script as
code.

**Input:** lines in order (each name is defined before it is used):

- `env JOB.STEP NAME = TEXT`: an environment variable of a step
- `output JOB.STEP NAME = TEXT`: a step output (written by the step's script, so `TEXT` may also contain
  `$VAR` references to that step's environment variables)
- `joboutput JOB NAME = TEXT`: a job output
- `run JOB.STEP TEXT`: a step's script

`TEXT` is the rest of the line after ` = ` (or after the step for `run`). Expressions are `${{ X }}`
(spaces inside trimmed).

**Taint:** an expression `X` is tainted if

- it is `github.head_ref`, or starts with `github.event.` and ends with `.title`, `.body`, `.message`,
  `.ref` or `.label`; or
- it is `steps.S.outputs.N` and output `N` of step `S` **in the same job** is tainted; or
- it is `needs.J.outputs.N` and job output `N` of job `J` is tainted; or
- it is `env.N` and env var `N` of **the same step** is tainted.

A `TEXT` is tainted if any expression in it is tainted, or, for `output` lines only, it contains `$N` (a
`$` followed by the name, with the next character not a letter, digit or `_`) for a tainted env var `N` of
the same step.

**Findings:** for each `run`, each tainted expression gives `injection JOB.STEP: X`. Each `$N` in a `run`
that refers to a tainted env var of the same step is a **safe use** (the shell treats it as data).

**Output:** the findings in order, then `I injections, S safe uses`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "0 injections, 0 safe uses\n";
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <set>
#include <sstream>
#include <string>
#include <vector>

std::set<std::string> taintedEnv;      // "job.step.NAME"
std::set<std::string> taintedOutput;   // "job.step.NAME"
std::set<std::string> taintedJobOut;   // "job.NAME"

std::string trim(const std::string& s) {
    auto b = s.find_first_not_of(' '), e = s.find_last_not_of(' ');
    return b == std::string::npos ? "" : s.substr(b, e - b + 1);
}

bool endsWith(const std::string& s, const std::string& suf) {
    return s.size() >= suf.size() && s.compare(s.size() - suf.size(), suf.size(), suf) == 0;
}

std::vector<std::string> split(const std::string& s, char c) {
    std::vector<std::string> out;
    std::istringstream in(s);
    for (std::string p; std::getline(in, p, c);) out.push_back(p);
    return out;
}

bool exprTainted(const std::string& x, const std::string& job, const std::string& step) {
    if (x == "github.head_ref") return true;
    if (x.rfind("github.event.", 0) == 0)
        for (const char* suf : {".title", ".body", ".message", ".ref", ".label"})
            if (endsWith(x, suf)) return true;
    auto parts = split(x, '.');
    if (parts.size() == 4 && parts[0] == "steps" && parts[2] == "outputs")
        return taintedOutput.count(job + "." + parts[1] + "." + parts[3]) > 0;
    if (parts.size() == 4 && parts[0] == "needs" && parts[2] == "outputs")
        return taintedJobOut.count(parts[1] + "." + parts[3]) > 0;
    if (parts.size() == 2 && parts[0] == "env") return taintedEnv.count(job + "." + step + "." + parts[1]) > 0;
    return false;
}

std::vector<std::string> expressions(const std::string& text) {
    std::vector<std::string> out;
    for (auto p = text.find("${{"); p != std::string::npos; p = text.find("${{", p + 3)) {
        auto e = text.find("}}", p);
        if (e == std::string::npos) break;
        out.push_back(trim(text.substr(p + 3, e - p - 3)));
    }
    return out;
}

// names of $VAR references that are tainted env vars of this step
int taintedVarRefs(const std::string& text, const std::string& job, const std::string& step) {
    int n = 0;
    for (std::size_t i = 0; i < text.size(); ++i) {
        if (text[i] != '$' || (i + 1 < text.size() && text[i + 1] == '{')) continue;
        std::size_t j = i + 1;
        while (j < text.size() && (std::isalnum(static_cast<unsigned char>(text[j])) || text[j] == '_')) ++j;
        if (j > i + 1 && taintedEnv.count(job + "." + step + "." + text.substr(i + 1, j - i - 1))) ++n;
    }
    return n;
}

int main() {
    std::string line;
    int injections = 0, safe = 0;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, where;
        if (!(in >> kind >> where)) continue;
        std::string job = where, step;
        auto dot = where.find('.');
        if (dot != std::string::npos) { job = where.substr(0, dot); step = where.substr(dot + 1); }
        if (kind == "run") {
            std::string text;
            std::getline(in >> std::ws, text);
            for (const auto& x : expressions(text))
                if (exprTainted(x, job, step)) {
                    std::cout << "injection " << where << ": " << x << '\n';
                    ++injections;
                }
            safe += taintedVarRefs(text, job, step);
            continue;
        }
        std::string name, eq, text;
        in >> name >> eq;
        std::getline(in >> std::ws, text);
        bool t = false;
        for (const auto& x : expressions(text)) t = t || exprTainted(x, job, step);
        if (kind == "output" && taintedVarRefs(text, job, step) > 0) t = true;
        if (!t) continue;
        if (kind == "env") taintedEnv.insert(job + "." + step + "." + name);
        else if (kind == "output") taintedOutput.insert(job + "." + step + "." + name);
        else if (kind == "joboutput") taintedJobOut.insert(job + "." + name);
    }
    std::cout << injections << " injections, " << safe << " safe uses\n";
}
```

```stdin
env triage.read TITLE = ${{ github.event.issue.title }}
run triage.read echo "Triaging $TITLE"
output triage.read slug = $TITLE
run triage.label gh issue edit --add-label "${{ steps.read.outputs.slug }}"
joboutput triage slug = ${{ steps.read.outputs.slug }}
run notify.send ./notify.sh "${{ needs.triage.outputs.slug }}" "${{ github.sha }}"
```

```expected
injection triage.label: steps.read.outputs.slug
injection notify.send: needs.triage.outputs.slug
2 injections, 1 safe uses
```

```stdin
env build.a BRANCH = ${{ github.head_ref }}
env build.a SHA = ${{ github.sha }}
run build.a echo $BRANCH $SHA ${BRANCH} $BRANCHES "${{ env.BRANCH }}"
output build.a sha = $SHA
output build.a ref = ${{ github.event.pull_request.head.ref }}
run build.b echo ${{ steps.a.outputs.sha }} ${{steps.a.outputs.ref}}
run other.b echo ${{ steps.a.outputs.ref }}
run build.c echo $BRANCH
```

```expected hidden
injection build.a: env.BRANCH
injection build.b: steps.a.outputs.ref
2 injections, 1 safe uses
```

```stdin
run j.s echo "${{ github.event.pull_request.body }}${{ github.event.pull_request.number }}${{ github.event.commits[0].message }}"
joboutput j x = static
run k.s echo ${{ needs.j.outputs.x }}
```

```expected hidden
injection j.s: github.event.pull_request.body
injection j.s: github.event.commits[0].message
2 injections, 0 safe uses
```
:::

:::exercise Progressive canary controller {hard}
Drive a canary through traffic weights, analyzing each interval as in the lesson's canary analysis.

**Input:** `steps W1 W2 ... 100` (increasing weights in percent, ending at 100), then
`config ERR_TOL LAT_TOL MIN_REQ FAIL_LIMIT PASSES_PER_STEP`, then interval lines
`interval B_REQ B_ERR B_P99 C_REQ C_ERR C_P99`.

**Analysis** of each interval: exactly as in the lesson's *Canary analysis* exercise (inconclusive below
`MIN_REQ`, error check with the 0.1% floor and `ERR_TOL`, latency check with `LAT_TOL`).

**Controller:** start at the first weight. Print each interval as `interval K @W%: RESULT` with `RESULT`
`pass`, `inconclusive (N requests)` or `fail (...)` (same failure texts as the lesson). Count passes **at
the current weight**; when it reaches `PASSES_PER_STEP`, move to the next weight and print
`-> weight W%` (passes at the new weight start at 0, the failure streak resets). When the weight reaches
100 this way, print `promoted` and ignore the remaining intervals. Consecutive failing intervals
(inconclusive ones don't break the streak; a pass resets it) reaching `FAIL_LIMIT` print
`rolled back at weight W%` and the rest is ignored. If the intervals run out first:
`paused at weight W% (P of PASSES_PER_STEP passes)`.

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

int main() {
    std::string line, word;
    std::vector<long long> steps;
    long long errTol = 0, latTol = 0, minReq = 0, failLimit = 1, perStep = 1;
    std::size_t stage = 0;
    int k = 0;
    long long passes = 0, streak = 0;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        if (!(in >> word)) continue;
        if (word == "steps") { for (long long w; in >> w;) steps.push_back(w); continue; }
        if (word == "config") { in >> errTol >> latTol >> minReq >> failLimit >> perStep; continue; }
        long long bReq, bErr, bP99, cReq, cErr, cP99;
        in >> bReq >> bErr >> bP99 >> cReq >> cErr >> cP99;
        ++k;
        std::cout << "interval " << k << " @" << steps[stage] << "%: ";
        if (cReq < minReq) {
            std::cout << "inconclusive (" << cReq << " requests)\n";
            continue;
        }
        std::vector<std::string> fails;
        bool aboveFloor = cErr * 1000 > cReq;
        bool worse = bReq == 0 || cErr * bReq * 100 > bErr * cReq * (100 + errTol);
        if (aboveFloor && worse)
            fails.push_back("errors " + std::to_string(cErr) + "/" + std::to_string(cReq) + " vs " +
                            std::to_string(bErr) + "/" + std::to_string(bReq));
        if (cP99 * 100 > bP99 * (100 + latTol))
            fails.push_back("p99 " + std::to_string(cP99) + "ms vs " + std::to_string(bP99) + "ms");
        if (fails.empty()) {
            std::cout << "pass\n";
            streak = 0;
            if (++passes == perStep) {
                ++stage;
                passes = 0;
                std::cout << "-> weight " << steps[stage] << "%\n";
                if (steps[stage] == 100) {
                    std::cout << "promoted\n";
                    return 0;
                }
            }
            continue;
        }
        std::cout << "fail (";
        for (std::size_t i = 0; i < fails.size(); ++i) std::cout << (i ? ", " : "") << fails[i];
        std::cout << ")\n";
        if (++streak >= failLimit) {
            std::cout << "rolled back at weight " << steps[stage] << "%\n";
            return 0;
        }
    }
    std::cout << "paused at weight " << steps[stage] << "% (" << passes << " of " << perStep << " passes)\n";
}
```

```stdin
steps 5 25 50 100
config 20 25 100 2 2
interval 1000 2 120 100 0 118
interval 1000 2 120 120 0 121
interval 1000 2 120 500 1 130
interval 1000 2 120 500 1 125
interval 1000 2 120 1000 2 121
interval 1000 2 120 1000 2 119
interval 1000 2 120 1000 2 119
```

```expected
interval 1 @5%: pass
interval 2 @5%: pass
-> weight 25%
interval 3 @25%: pass
interval 4 @25%: pass
-> weight 50%
interval 5 @50%: pass
interval 6 @50%: pass
-> weight 100%
promoted
```

```stdin
steps 1 10 100
config 10 10 50 2 1
interval 1000 1 100 60 0 100
interval 1000 1 100 600 3 100
interval 1000 1 100 20 0 100
interval 1000 1 100 600 0 150
interval 1000 1 100 600 0 100
```

```expected hidden
interval 1 @1%: pass
-> weight 10%
interval 2 @10%: fail (errors 3/600 vs 1/1000)
interval 3 @10%: inconclusive (20 requests)
interval 4 @10%: fail (p99 150ms vs 100ms)
rolled back at weight 10%
```

```stdin
steps 10 100
config 0 0 100 3 3
interval 1000 0 100 1000 0 100
interval 1000 0 100 10 0 100
interval 1000 0 100 1000 0 101
interval 1000 0 100 1000 0 100
```

```expected hidden
interval 1 @10%: pass
interval 2 @10%: inconclusive (10 requests)
interval 3 @10%: fail (p99 101ms vs 100ms)
interval 4 @10%: pass
paused at weight 10% (2 of 3 passes)
```
:::
