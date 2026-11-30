---
title: "Planning & Orchestration: Challenges"
summary: Hard orchestration problems - a retrying DAG scheduler, a crash-safe resume runner with idempotent effects, an evaluator-optimizer loop with patience, incremental re-runs with early cutoff, and a control-flow interpreter.
---

These problems are the infrastructure under every serious orchestrator. Each has a precise specification;
the design is up to you. Hidden tests cover the edge cases, so read the rules about ordering and ties twice.
All the "time" here is simulated, which is exactly what makes these systems testable.

## Warm-up: predict the output

:::quiz
Two workers, ready steps start in alphabetical order. Steps `a` (3), `b` (1) and `c` (1) have no
dependencies; `d` (1) depends on `b` and `c`. What is the makespan?

- [ ] 2
- [x] 3
- [ ] 4
- [ ] 6

At t=0 `a` and `b` start. At t=1 `b` finishes and `c` starts. At t=2 `c` finishes and `d` starts on the
free worker. At t=3 both `a` and `d` finish.
:::

:::quiz
A resumed run finds this journal: `start charge`, `done charge`, `start email`. Sending email is **not**
idempotent and the provider has no way to check what was sent. What should the runner do?

- [ ] Re-run `charge` and `email`, because the run as a whole did not finish
- [ ] Re-send the email; a duplicate is better than a missing one
- [x] Skip `charge`, and stop for human review of `email`
- [ ] Mark `email` done, since it was started

`charge` has a `done` record, so it is skipped. `email` might or might not have been sent. Without an
idempotency key or a way to check, neither re-sending nor skipping is safe, so a person decides.
:::

## Problems

:::exercise Retrying DAG scheduler {hard}
Simulate a scheduler that runs a DAG of tasks on `K` workers, retries failed tasks with exponential backoff,
and skips everything downstream of a task that fails for good.

**Input** (lines in any order):

- `workers K`, `retries R`: at most `K` tasks run at once; a task may be attempted at most `R + 1` times
- `task NAME DURATION DEPS`: `DEPS` is `-` or a comma-separated list of task names (all defined; no cycles)
- `fail NAME N`: the first `N` attempts of `NAME` fail (a failing attempt still takes the full duration)

**Simulation:** time starts at 0. At each event time `T`, in this order:

1. Every running attempt that ends at `T`, alphabetically:
   - success: print `t=T done NAME`; dependents whose dependencies are now all done become ready
   - failure of attempt `A` with attempts left: print `t=T fail NAME (attempt A), retry at T2` where
     `T2 = T + 2^(A-1)`; the task becomes ready again at `T2`
   - failure of the last allowed attempt: print `t=T fail NAME (attempt A), giving up`, then mark every task
     that transitively depends on it and is not already skipped as skipped, printing `t=T skip X` for each
     (alphabetically)
2. Tasks whose retry time is `T` become ready.
3. While fewer than `K` tasks run, start the alphabetically smallest ready task: `t=T start NAME`, or
   `t=T start NAME (attempt A)` for attempts after the first.
4. Advance to the next attempt end or retry time; stop when there is neither.

**Output:** the timeline, then `makespan: M` (the time of the last attempt end) and
`done: D, failed: F, skipped: S`.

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
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Task {
    int duration = 0;
    std::vector<std::string> deps, dependents;
    int failsLeft = 0, attempts = 0;
    std::size_t unmet = 0;
    bool skipped = false;
};

int main() {
    std::map<std::string, Task> tasks;
    std::vector<std::pair<std::string, int>> fails;
    std::size_t workers = 1;
    int retries = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "workers") in >> workers;
        else if (kind == "retries") in >> retries;
        else if (kind == "fail") {
            std::string n;
            int c;
            in >> n >> c;
            fails.emplace_back(n, c);
        } else if (kind == "task") {
            std::string name, deps;
            int d;
            in >> name >> d >> deps;
            Task& t = tasks[name];
            t.duration = d;
            if (deps != "-") {
                std::stringstream ds(deps);
                for (std::string x; std::getline(ds, x, ',');) t.deps.push_back(x);
            }
        }
    }
    for (auto& [name, t] : tasks) {
        t.unmet = t.deps.size();
        for (const auto& d : t.deps) tasks[d].dependents.push_back(name);
    }
    for (const auto& [n, c] : fails) tasks[n].failsLeft = c;

    std::set<std::string> ready;
    std::set<std::pair<int, std::string>> running, retryAt;
    for (const auto& [name, t] : tasks)
        if (t.unmet == 0) ready.insert(name);
    int now = 0, makespan = 0, done = 0, failed = 0, skipped = 0;
    while (true) {
        while (!running.empty() && running.begin()->first == now) {
            std::string name = running.begin()->second;
            running.erase(running.begin());
            Task& t = tasks[name];
            makespan = now;
            if (t.failsLeft > 0) {
                --t.failsLeft;
                if (t.attempts <= retries) {
                    int next = now + (1 << (t.attempts - 1));
                    std::cout << "t=" << now << " fail " << name << " (attempt " << t.attempts << "), retry at " << next << '\n';
                    retryAt.insert({next, name});
                } else {
                    std::cout << "t=" << now << " fail " << name << " (attempt " << t.attempts << "), giving up\n";
                    ++failed;
                    std::set<std::string> down;
                    std::vector<std::string> stack = t.dependents;
                    while (!stack.empty()) {
                        std::string x = stack.back();
                        stack.pop_back();
                        if (tasks[x].skipped || !down.insert(x).second) continue;
                        for (const auto& y : tasks[x].dependents) stack.push_back(y);
                    }
                    for (const auto& x : down) {
                        tasks[x].skipped = true;
                        ++skipped;
                        std::cout << "t=" << now << " skip " << x << '\n';
                    }
                }
            } else {
                std::cout << "t=" << now << " done " << name << '\n';
                ++done;
                for (const auto& m : t.dependents)
                    if (--tasks[m].unmet == 0 && !tasks[m].skipped) ready.insert(m);
            }
        }
        while (!retryAt.empty() && retryAt.begin()->first == now) {
            ready.insert(retryAt.begin()->second);
            retryAt.erase(retryAt.begin());
        }
        while (running.size() < workers && !ready.empty()) {
            std::string name = *ready.begin();
            ready.erase(ready.begin());
            Task& t = tasks[name];
            ++t.attempts;
            running.insert({now + t.duration, name});
            std::cout << "t=" << now << " start " << name;
            if (t.attempts > 1) std::cout << " (attempt " << t.attempts << ')';
            std::cout << '\n';
        }
        if (running.empty() && retryAt.empty()) break;
        int next = 1 << 30;
        if (!running.empty()) next = running.begin()->first;
        if (!retryAt.empty()) next = std::min(next, retryAt.begin()->first);
        now = next;
    }
    std::cout << "makespan: " << makespan << '\n';
    std::cout << "done: " << done << ", failed: " << failed << ", skipped: " << skipped << '\n';
}
```

```hint
Keep three ordered sets: ready names, running `(end time, name)` pairs and waiting `(retry time, name)`
pairs. The next event time is the smaller of the two `begin()` times.
```

```hint
When a task gives up, collect its transitive dependents with a stack or queue into a `std::set` first, then
print them; that gives the alphabetical order and avoids printing a task twice in a diamond.
```

```stdin
workers 2
retries 2
task fetch 2 -
task parse 1 fetch
task lint 3 -
task build 2 parse,lint
task notify 1 build
fail fetch 1
```

```expected
t=0 start fetch
t=0 start lint
t=2 fail fetch (attempt 1), retry at 3
t=3 done lint
t=3 start fetch (attempt 2)
t=5 done fetch
t=5 start parse
t=6 done parse
t=6 start build
t=8 done build
t=8 start notify
t=9 done notify
makespan: 9
done: 5, failed: 0, skipped: 0
```

```stdin
workers 3
retries 1
task a 1 -
task b 2 a
task c 1 a
task d 1 b,c
task e 1 d
task side 4 -
fail b 5
```

```expected
t=0 start a
t=0 start side
t=1 done a
t=1 start b
t=1 start c
t=2 done c
t=3 fail b (attempt 1), retry at 4
t=4 done side
t=4 start b (attempt 2)
t=6 fail b (attempt 2), giving up
t=6 skip d
t=6 skip e
makespan: 6
done: 3, failed: 1, skipped: 2
```

```stdin
workers 1
retries 0
task x 2 -
task y 1 -
task z 1 x,y
fail y 1
```

```expected hidden
t=0 start x
t=2 done x
t=2 start y
t=3 fail y (attempt 1), giving up
t=3 skip z
makespan: 3
done: 1, failed: 1, skipped: 1
```

```stdin
workers 2
retries 3
task slow 7 -
task flaky 1 -
task join 1 slow,flaky
fail flaky 3
```

```expected hidden
t=0 start flaky
t=0 start slow
t=1 fail flaky (attempt 1), retry at 2
t=2 start flaky (attempt 2)
t=3 fail flaky (attempt 2), retry at 5
t=5 start flaky (attempt 3)
t=6 fail flaky (attempt 3), retry at 10
t=7 done slow
t=10 start flaky (attempt 4)
t=11 done flaky
t=11 start join
t=12 done join
makespan: 12
done: 3, failed: 0, skipped: 0
```
:::

:::exercise Crash-safe resume runner {hard}
Build a workflow runner that survives crashes: it journals every step, replays the journal on each run, and
gets exactly-once effects for idempotent steps.

**Input:** first the steps, in workflow order: `step NAME KIND` where `KIND` is

- `pure`: no side effect, safe to repeat
- `idempotent`: has a side effect sent with the deterministic key `NAME`; the external service remembers every
  key it has seen and ignores repeats
- `unsafe`: has a side effect and no idempotency support

Then commands, processed in order:

- `run none`, `run N before`, `run N after`: start a run that crashes during the `N`-th step it *executes*
  (counting executed steps from 1 within this run), either before or after that step's side effect.
- `resolve NAME done`, `resolve NAME redo`: a human resolves an interrupted `unsafe` step.

The journal (which steps have a start record, which have a done record) and the service's key memory persist
across runs. A **run** prints `== run K` (runs numbered from 1) and then walks the steps in order:

1. A step with a done record: print `skip NAME`.
2. An `unsafe` step with a start record but no done record: print `NAME needs review`, then `halted`, and the
   run ends.
3. Otherwise **execute** it (this counts toward `N`): record start. If this is the crash step with `before`,
   print `crash during NAME (before effect)`, then `crashed`, and the run ends. Perform the side effect: an
   `idempotent` step counts an effect only if its key is new to the service (otherwise the repeat is
   deduplicated); an `unsafe` step always counts one. If this is the crash step with `after`, print
   `crash during NAME (after effect)`, then `crashed`, and the run ends. Record done and print `run NAME`, or
   `rerun NAME` if it already had a start record, with ` (deduplicated)` appended when the service ignored
   the key.

If the run reaches the end, print `completed`.

`resolve NAME done` (only for an `unsafe` step with a start record and no done record) records done and
prints `resolved NAME: marked done`; `resolve NAME redo` removes its start record and prints
`resolved NAME: will run again`. In any other situation print `nothing to resolve for NAME`.

**Output:** everything above, then a final line `effects: NAME=C ...` listing every non-`pure` step in
workflow order with the number of side effects it really caused.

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
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Runner {
    std::vector<std::pair<std::string, std::string>> steps;   // (name, kind)
    std::set<std::string> started, done, serviceKeys;
    std::map<std::string, int> effects;
    int runs = 0;

    std::string kindOf(const std::string& name) const {
        for (const auto& [n, k] : steps)
            if (n == name) return k;
        return "";
    }

    void run(int crashAt, const std::string& phase) {
        std::cout << "== run " << ++runs << '\n';
        int executed = 0;
        for (const auto& [name, kind] : steps) {
            if (done.count(name)) {
                std::cout << "skip " << name << '\n';
                continue;
            }
            bool interrupted = started.count(name) > 0;
            if (interrupted && kind == "unsafe") {
                std::cout << name << " needs review\nhalted\n";
                return;
            }
            bool crash = ++executed == crashAt;
            started.insert(name);
            if (crash && phase == "before") {
                std::cout << "crash during " << name << " (before effect)\ncrashed\n";
                return;
            }
            bool deduped = false;
            if (kind == "idempotent") {
                if (serviceKeys.insert(name).second) ++effects[name];
                else deduped = true;
            } else if (kind == "unsafe") {
                ++effects[name];
            }
            if (crash) {
                std::cout << "crash during " << name << " (after effect)\ncrashed\n";
                return;
            }
            done.insert(name);
            std::cout << (interrupted ? "rerun " : "run ") << name << (deduped ? " (deduplicated)" : "") << '\n';
        }
        std::cout << "completed\n";
    }

    void resolve(const std::string& name, const std::string& how) {
        if (kindOf(name) != "unsafe" || !started.count(name) || done.count(name)) {
            std::cout << "nothing to resolve for " << name << '\n';
        } else if (how == "done") {
            done.insert(name);
            std::cout << "resolved " << name << ": marked done\n";
        } else {
            started.erase(name);
            std::cout << "resolved " << name << ": will run again\n";
        }
    }
};

int main() {
    Runner r;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "step") {
            std::string name, kind;
            in >> name >> kind;
            r.steps.emplace_back(name, kind);
        } else if (cmd == "run") {
            std::string n, phase;
            in >> n >> phase;
            r.run(n == "none" ? -1 : std::stoi(n), phase);
        } else if (cmd == "resolve") {
            std::string name, how;
            in >> name >> how;
            r.resolve(name, how);
        }
    }
    std::cout << "effects:";
    for (const auto& [name, kind] : r.steps)
        if (kind != "pure") std::cout << ' ' << name << '=' << r.effects[name];
    std::cout << '\n';
}
```

```hint
Model the persistent world as three sets that survive between runs: steps with a start record, steps with a
done record, and the idempotency keys the service has seen. A run is then a single pass over the steps.
```

```hint
The crash counter counts only steps the run *executes*: skipped steps and the review stop don't count.
```

```stdin
step plan pure
step charge idempotent
step email unsafe
step report pure
run 2 after
run none
```

```expected
== run 1
run plan
crash during charge (after effect)
crashed
== run 2
skip plan
rerun charge (deduplicated)
run email
run report
completed
effects: charge=1 email=1
```

```stdin
step plan pure
step charge idempotent
step email unsafe
step report pure
run 3 after
run none
resolve email done
run none
```

```expected
== run 1
run plan
run charge
crash during email (after effect)
crashed
== run 2
skip plan
skip charge
email needs review
halted
resolved email: marked done
== run 3
skip plan
skip charge
skip email
run report
completed
effects: charge=1 email=1
```

```stdin
step a idempotent
step b unsafe
step c pure
run 1 before
run 2 after
resolve b redo
resolve b redo
run 1 after
run none
resolve c done
```

```expected hidden
== run 1
crash during a (before effect)
crashed
== run 2
rerun a
crash during b (after effect)
crashed
resolved b: will run again
nothing to resolve for b
== run 3
skip a
crash during b (after effect)
crashed
== run 4
skip a
b needs review
halted
nothing to resolve for c
effects: a=1 b=2
```

```stdin
step only pure
run none
run none
```

```expected hidden
== run 1
run only
completed
== run 2
skip only
completed
effects:
```
:::

:::exercise Evaluator-optimizer with patience {hard}
Run the evaluate-and-revise loop over a scripted generator's drafts, grading each against a weighted rubric
of code checks.

**Input** (lines in any order):

- `max_iterations N` and `patience P` (`P = 0` disables the patience rule)
- `criterion WEIGHT KIND ARGS`, one per rubric criterion, kept in input order:
  - `require W` / `forbid W`: the draft does / does not contain the word `W`
  - `minwords N` / `maxwords N`: the draft has at least / at most `N` words
  - `order A B`: both words appear and the first `A` comes before the first `B`
- `draft TEXT...`: the generator's successive outputs, in input order

Words are maximal runs of ASCII letters and digits, compared lower-case. `W`, `A` and `B` are given
lower-case.

**Loop:** for iteration `I = 1, 2, ...` grade draft `I`. Its score `S` is the sum of the weights of the
criteria it satisfies, out of the total weight `T`. Print `iteration I: S/T pass` if every criterion is
satisfied, else `iteration I: S/T failed: D1; D2` listing the failed criteria as `KIND ARGS` in rubric order.

An iteration **improves** if its score is greater than every earlier iteration's score (the first iteration
always improves). After a failing iteration, check in this order:

1. `I` equals `max_iterations`: `stopped: iteration limit`
2. `P > 0` and the last `P` iterations all failed to improve: `stopped: no improvement in P iterations`
3. there is no draft `I + 1`: `stopped: generator exhausted`

Each `stopped` line ends with `; best is iteration J (S/T)` where `J` is the earliest iteration with the
highest score. A passing iteration ends the loop with `accepted iteration I`. With no drafts at all, print
`stopped: generator exhausted; no drafts`.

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
#include <cctype>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Criterion {
    int weight = 0;
    std::string kind, a, b, text;
};

std::vector<std::string> words(const std::string& s) {
    std::vector<std::string> out;
    std::string cur;
    for (char c : s) {
        if (std::isalnum(static_cast<unsigned char>(c))) cur += static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        else if (!cur.empty()) { out.push_back(cur); cur.clear(); }
    }
    if (!cur.empty()) out.push_back(cur);
    return out;
}

bool check(const Criterion& c, const std::vector<std::string>& w) {
    auto pos = [&](const std::string& x) { return std::find(w.begin(), w.end(), x) - w.begin(); };
    long n = static_cast<long>(w.size());
    if (c.kind == "require") return pos(c.a) < n;
    if (c.kind == "forbid") return pos(c.a) == n;
    if (c.kind == "minwords") return n >= std::stol(c.a);
    if (c.kind == "maxwords") return n <= std::stol(c.a);
    if (c.kind == "order") return pos(c.a) < n && pos(c.b) < n && pos(c.a) < pos(c.b);
    return false;
}

int main() {
    int maxIter = 1, patience = 0, total = 0;
    std::vector<Criterion> rubric;
    std::vector<std::string> drafts;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "max_iterations") in >> maxIter;
        else if (kind == "patience") in >> patience;
        else if (kind == "criterion") {
            Criterion c;
            in >> c.weight >> c.kind >> c.a;
            c.text = c.kind + " " + c.a;
            if (c.kind == "order") { in >> c.b; c.text += " " + c.b; }
            total += c.weight;
            rubric.push_back(c);
        } else if (kind == "draft") {
            drafts.push_back(line.substr(line.find("draft") + 5));
        }
    }
    if (drafts.empty()) {
        std::cout << "stopped: generator exhausted; no drafts\n";
        return 0;
    }
    int best = -1, bestIter = 0, sinceImprove = 0;
    for (int i = 1;; ++i) {
        std::vector<std::string> w = words(drafts[i - 1]);
        int score = 0;
        std::string failed;
        for (const auto& c : rubric) {
            if (check(c, w)) score += c.weight;
            else failed += (failed.empty() ? "" : "; ") + c.text;
        }
        if (score > best) { best = score; bestIter = i; sinceImprove = 0; }
        else ++sinceImprove;
        std::cout << "iteration " << i << ": " << score << '/' << total;
        if (failed.empty()) {
            std::cout << " pass\naccepted iteration " << i << '\n';
            return 0;
        }
        std::cout << " failed: " << failed << '\n';
        std::string why;
        if (i == maxIter) why = "iteration limit";
        else if (patience > 0 && sinceImprove >= patience) why = "no improvement in " + std::to_string(patience) + " iterations";
        else if (i == static_cast<int>(drafts.size())) why = "generator exhausted";
        if (!why.empty()) {
            std::cout << "stopped: " << why << "; best is iteration " << bestIter << " (" << best << '/' << total << ")\n";
            return 0;
        }
    }
}
```

```hint
Tokenise each draft once into a vector of lower-case words; every criterion is then a small function of that
vector. The position of the first occurrence (`std::find`) answers `require`, `forbid` and `order`.
```

```hint
Track the best score, the iteration that first reached it, and a counter of iterations since the last
improvement; reset the counter when a new best appears.
```

```stdin
max_iterations 5
patience 0
criterion 3 require refund
criterion 1 forbid unfortunately
criterion 1 maxwords 12
criterion 2 order sorry refund
draft Unfortunately we cannot help.
draft We are sorry. A refund of 20 USD was issued to your card today, please allow 3 days.
draft Sorry for the trouble: your refund was issued today.
```

```expected
iteration 1: 1/7 failed: require refund; forbid unfortunately; order sorry refund
iteration 2: 6/7 failed: maxwords 12
iteration 3: 7/7 pass
accepted iteration 3
```

```stdin
max_iterations 10
patience 2
criterion 1 require yes
criterion 1 minwords 3
criterion 1 forbid maybe
draft yes
draft maybe yes
draft maybe
draft yes yes yes
```

```expected
iteration 1: 2/3 failed: minwords 3
iteration 2: 1/3 failed: minwords 3; forbid maybe
iteration 3: 0/3 failed: require yes; minwords 3; forbid maybe
stopped: no improvement in 2 iterations; best is iteration 1 (2/3)
```

```stdin
max_iterations 2
patience 1
criterion 2 require a
criterion 2 require b
draft b
draft a
draft a b
```

```expected hidden
iteration 1: 2/4 failed: require a
iteration 2: 2/4 failed: require b
stopped: iteration limit; best is iteration 1 (2/4)
```

```stdin
max_iterations 3
patience 0
criterion 1 order first second
draft second first
```

```expected hidden
iteration 1: 0/1 failed: order first second
stopped: generator exhausted; best is iteration 1 (0/1)
```

```stdin
max_iterations 3
patience 0
criterion 1 require x
```

```expected hidden
stopped: generator exhausted; no drafts
```
:::

:::exercise Incremental re-run with early cutoff {hard}
A long pipeline of agent steps was run before, and every step's output hash is cached. Some steps' own
inputs have changed. Work out the minimum re-run, using **early cutoff**: if a re-run step produces exactly
its old output, the steps after it don't need to re-run because of it.

**Input** (lines in any order):

- `task NAME COST DEPS`: `DEPS` is `-` or a comma-separated list (all defined, no cycles)
- `cached NAME HASH`: the output hash from the previous run (every task has one)
- `output NAME HASH`: the hash the task produces if re-run now (if absent, it reproduces its cached hash)
- `changed NAME`: the task's own inputs changed

**Rules:** visit tasks in topological order, taking the alphabetically smallest ready task first. A task
re-runs if it is `changed`, or if at least one of its dependencies re-ran **and** produced a hash different
from its cached one. Print:

- `reuse NAME` if it does not re-run
- `rerun NAME (reason: source) -> changed|unchanged` if it is `changed` (even if a dependency also changed)
- otherwise `rerun NAME (reason: D1,D2) -> changed|unchanged`, listing the dependencies whose outputs
  changed, alphabetically

`changed` / `unchanged` compares the new hash with the cached one.

**Output:** those lines, then `reran R of N tasks, cost C of TOTAL (saved S)`, summing `COST` over re-run
tasks and over all tasks.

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
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Task {
    long long cost = 0;
    std::vector<std::string> deps, dependents;
    std::string cached, output;
    bool hasOutput = false, changed = false, rerun = false, outChanged = false;
};

int main() {
    std::map<std::string, Task> tasks;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, name;
        if (!(in >> kind >> name)) continue;
        Task& t = tasks[name];
        if (kind == "task") {
            std::string deps;
            in >> t.cost >> deps;
            if (deps != "-") {
                std::stringstream ds(deps);
                for (std::string d; std::getline(ds, d, ',');) t.deps.push_back(d);
            }
        } else if (kind == "cached") {
            in >> t.cached;
        } else if (kind == "output") {
            in >> t.output;
            t.hasOutput = true;
        } else if (kind == "changed") {
            t.changed = true;
        }
    }
    std::map<std::string, std::size_t> indeg;
    for (auto& [name, t] : tasks) {
        indeg[name] += t.deps.size();
        for (const auto& d : t.deps) tasks[d].dependents.push_back(name);
    }
    std::set<std::string> ready;
    for (const auto& [n, d] : indeg)
        if (d == 0) ready.insert(n);
    long long total = 0, spent = 0;
    int reran = 0;
    while (!ready.empty()) {
        std::string name = *ready.begin();
        ready.erase(ready.begin());
        Task& t = tasks[name];
        total += t.cost;
        std::set<std::string> changedDeps;
        for (const auto& d : t.deps)
            if (tasks[d].outChanged) changedDeps.insert(d);
        if (t.changed || !changedDeps.empty()) {
            t.rerun = true;
            ++reran;
            spent += t.cost;
            std::string produced = t.hasOutput ? t.output : t.cached;
            t.outChanged = produced != t.cached;
            std::cout << "rerun " << name << " (reason: ";
            if (t.changed) std::cout << "source";
            else {
                bool first = true;
                for (const auto& d : changedDeps) {
                    std::cout << (first ? "" : ",") << d;
                    first = false;
                }
            }
            std::cout << ") -> " << (t.outChanged ? "changed" : "unchanged") << '\n';
        } else {
            std::cout << "reuse " << name << '\n';
        }
        for (const auto& m : t.dependents)
            if (--indeg[m] == 0) ready.insert(m);
    }
    std::cout << "reran " << reran << " of " << tasks.size() << " tasks, cost " << spent << " of " << total
              << " (saved " << total - spent << ")\n";
}
```

```hint
A task's decision only depends on its dependencies' "re-ran and output changed" flags, so one pass in
topological order is enough.
```

```hint
"Re-ran" alone is not enough to dirty a dependent. That is the early cutoff: a re-run that reproduces its
cached hash stops the change from spreading.
```

```stdin
task fetch 5 -
task parse 2 fetch
task summarize 8 parse
task index 3 parse
task report 4 summarize,index
cached fetch h1
cached parse h2
cached summarize h3
cached index h4
cached report h5
changed fetch
output fetch h1b
output parse h2b
output index h4b
```

```expected
rerun fetch (reason: source) -> changed
rerun parse (reason: fetch) -> changed
rerun index (reason: parse) -> changed
rerun summarize (reason: parse) -> unchanged
rerun report (reason: index) -> unchanged
reran 5 of 5 tasks, cost 22 of 22 (saved 0)
```

```stdin
task fetch 5 -
task parse 2 fetch
task summarize 8 parse
task report 4 summarize
cached fetch h1
cached parse h2
cached summarize h3
cached report h4
changed fetch
output fetch h1b
```

```expected
rerun fetch (reason: source) -> changed
rerun parse (reason: fetch) -> unchanged
reuse summarize
reuse report
reran 2 of 4 tasks, cost 7 of 19 (saved 12)
```

```stdin
task a 1 -
task b 1 -
task c 10 a,b
task d 1 c
cached a x
cached b y
cached c z
cached d w
changed a
changed b
changed d
output a x2
output b y2
output c z2
```

```expected hidden
rerun a (reason: source) -> changed
rerun b (reason: source) -> changed
rerun c (reason: a,b) -> changed
rerun d (reason: source) -> unchanged
reran 4 of 4 tasks, cost 13 of 13 (saved 0)
```

```stdin
task only 7 -
cached only q
```

```expected hidden
reuse only
reran 0 of 1 tasks, cost 0 of 7 (saved 7)
```
:::

:::exercise Control-flow interpreter {hard}
Agent frameworks often describe control flow as data. Write an interpreter for a tiny state-machine language
with guards and counters.

**Input:** a program, then a line `events`, then event words (whitespace-separated, possibly several per
line). Program lines:

- `state NAME [start] [final]`: declares a state; exactly one state must be marked `start`
- `var NAME VALUE`: declares an integer variable
- `on FROM EVENT [if VAR OP NUMBER] [do VAR ACT NUMBER] -> TO`: a rule; `OP` is one of `<` `<=` `>` `>=`
  `==` `!=`, and `ACT` is one of `=` `+=` `-=`

**Validation** (before running; print only the first error and stop):

- if the number of `start` states is not exactly one: `error: need exactly one start state`
- for rules in order (numbered from 1), checking `FROM`, then the guard variable, then the action
  variable, then `TO`: `error: rule R uses unknown state X` or `error: rule R uses unknown variable X`

**Running:** begin in the start state. For each event:

- in a `final` state: print `ignore EVENT in STATE (final)`
- otherwise find the first rule (in program order) whose `FROM` and `EVENT` match and whose guard holds (no
  guard always holds). Apply its action, move to `TO`, and print `FROM --EVENT--> TO`, followed by
  ` [VAR=VALUE]` showing the new value if the rule had an action
- if no rule matches: `ignore EVENT in STATE`

**Output:** those lines, then `final: STATE` and `vars: A=1 B=2` (all variables sorted by name), or
`vars: none`.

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
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Rule {
    std::string from, event, to;
    std::string gVar, gOp, aVar, aOp;
    long long gNum = 0, aNum = 0;
    bool hasGuard = false, hasAction = false;
};

bool holds(long long v, const std::string& op, long long n) {
    if (op == "<") return v < n;
    if (op == "<=") return v <= n;
    if (op == ">") return v > n;
    if (op == ">=") return v >= n;
    if (op == "==") return v == n;
    return v != n;
}

int main() {
    std::set<std::string> states, finals;
    std::vector<std::string> starts;
    std::map<std::string, long long> vars;
    std::vector<Rule> rules;
    std::vector<std::string> events;
    bool inEvents = false;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        if (inEvents) {
            for (std::string e; in >> e;) events.push_back(e);
            continue;
        }
        std::string kw;
        if (!(in >> kw)) continue;
        if (kw == "events") {
            inEvents = true;
        } else if (kw == "state") {
            std::string name, flag;
            in >> name;
            states.insert(name);
            while (in >> flag) {
                if (flag == "start") starts.push_back(name);
                if (flag == "final") finals.insert(name);
            }
        } else if (kw == "var") {
            std::string name;
            long long v;
            in >> name >> v;
            vars[name] = v;
        } else if (kw == "on") {
            Rule r;
            in >> r.from >> r.event;
            std::string tok;
            while (in >> tok) {
                if (tok == "if") {
                    r.hasGuard = true;
                    in >> r.gVar >> r.gOp >> r.gNum;
                } else if (tok == "do") {
                    r.hasAction = true;
                    in >> r.aVar >> r.aOp >> r.aNum;
                } else if (tok == "->") {
                    in >> r.to;
                }
            }
            rules.push_back(r);
        }
    }
    if (starts.size() != 1) {
        std::cout << "error: need exactly one start state\n";
        return 0;
    }
    for (std::size_t i = 0; i < rules.size(); ++i) {
        const Rule& r = rules[i];
        auto bad = [&](const char* what, const std::string& x) {
            std::cout << "error: rule " << i + 1 << " uses unknown " << what << ' ' << x << '\n';
            return 0;
        };
        if (!states.count(r.from)) return bad("state", r.from);
        if (r.hasGuard && !vars.count(r.gVar)) return bad("variable", r.gVar);
        if (r.hasAction && !vars.count(r.aVar)) return bad("variable", r.aVar);
        if (!states.count(r.to)) return bad("state", r.to);
    }
    std::string state = starts[0];
    for (const auto& e : events) {
        if (finals.count(state)) {
            std::cout << "ignore " << e << " in " << state << " (final)\n";
            continue;
        }
        const Rule* fired = nullptr;
        for (const Rule& r : rules) {
            if (r.from != state || r.event != e) continue;
            if (r.hasGuard && !holds(vars[r.gVar], r.gOp, r.gNum)) continue;
            fired = &r;
            break;
        }
        if (!fired) {
            std::cout << "ignore " << e << " in " << state << '\n';
            continue;
        }
        std::cout << state << " --" << e << "--> " << fired->to;
        if (fired->hasAction) {
            long long& v = vars[fired->aVar];
            if (fired->aOp == "=") v = fired->aNum;
            else if (fired->aOp == "+=") v += fired->aNum;
            else v -= fired->aNum;
            std::cout << " [" << fired->aVar << '=' << v << ']';
        }
        std::cout << '\n';
        state = fired->to;
    }
    std::cout << "final: " << state << "\nvars:";
    if (vars.empty()) std::cout << " none";
    for (const auto& [n, v] : vars) std::cout << ' ' << n << '=' << v;
    std::cout << '\n';
}
```

```hint
Parse each rule into a struct once. Because `if` and `do` are optional, read tokens in a loop and dispatch
on the keyword (`if`, `do`, `->`).
```

```hint
Rule order matters: put the guarded retry rule before the unguarded fallback rule, and the interpreter must
try them in that order.
```

```stdin
state idle start
state calling
state tools
state done final
state failed final
var retries 0
var turns 0
on idle message do turns += 1 -> calling
on calling tool_use -> tools
on calling error if retries < 2 do retries += 1 -> calling
on calling error -> failed
on calling end_turn -> done
on tools results -> calling
events
message tool_use results error error
end_turn message
```

```expected
idle --message--> calling [turns=1]
calling --tool_use--> tools
tools --results--> calling
calling --error--> calling [retries=1]
calling --error--> calling [retries=2]
calling --end_turn--> done
ignore message in done (final)
final: done
vars: retries=2 turns=1
```

```stdin
state idle start
state calling
state failed final
var retries 0
on idle message -> calling
on calling error if retries < 2 do retries += 1 -> calling
on calling error -> failed
events
message error error error error
```

```expected
idle --message--> calling
calling --error--> calling [retries=1]
calling --error--> calling [retries=2]
calling --error--> failed
ignore error in failed (final)
final: failed
vars: retries=2
```

```stdin
state a start
state b start
on a go -> b
events
go
```

```expected hidden
error: need exactly one start state
```

```stdin
state a start
var n 5
on a go if n >= 5 do n -= 5 -> a
on a go if n != 0 -> b
events
go
```

```expected hidden
error: rule 2 uses unknown state b
```

```stdin
state s start
var k 0
on s ping if k == 0 do k = 7 -> s
on s ping -> s
on s stop if missing > 1 -> s
events
ping
```

```expected hidden
error: rule 3 uses unknown variable missing
```

```stdin
state s start
state t
on s go -> t
events
go go
```

```expected hidden
s --go--> t
ignore go in t
final: t
vars: none
```
:::
