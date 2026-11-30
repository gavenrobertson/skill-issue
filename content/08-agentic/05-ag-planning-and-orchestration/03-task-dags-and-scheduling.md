---
title: Task DAGs and Scheduling
summary: Turning a plan into a dependency graph, topological order with deterministic tie-breaking, cycle detection, waves, the critical path, and simulating bounded concurrency with a discrete-event loop.
---

The plan from the previous lesson had `depends_on` lists. Read those as edges and the plan is a **directed
acyclic graph (DAG)**: steps are nodes, and an edge `read -> edit` means `edit` cannot start before `read`
finishes. The graph tells you two things a flat list hides:

- what **must** happen in order (`edit` after `read`, `test` after `edit`)
- what **can** happen at the same time (`docs` only needs `read`, so it can run in parallel with `edit`)

Running independent steps concurrently is where most of the wall-clock savings in orchestration come from:
three 20-second subagent calls take 20 seconds in parallel and a minute in series.

## Topological order with Kahn's algorithm

A **topological order** lists every node after all of its dependencies. Kahn's algorithm builds one:

1. Count each node's unfinished dependencies (its *in-degree*).
2. Put every node with in-degree 0 in a **ready set**.
3. Repeatedly take a node out of the ready set, append it to the order, and decrement the in-degree of each
   node that depends on it; any that reach 0 become ready.
4. If the order ends up shorter than the number of nodes, the leftovers are stuck behind a **cycle**.

The ready set usually holds several nodes at once. Which one you take first doesn't matter for correctness,
but it matters a lot for **determinism**: if you take "whatever the hash map yields", two runs of the same
plan can differ, and your tests, replays and logs stop being comparable. Use an ordered structure (a
`std::priority_queue` or a `std::set`) with an explicit tie-break, such as the smallest name first.

```cpp run
#include <functional>
#include <iostream>
#include <map>
#include <queue>
#include <string>
#include <vector>

int main() {
    // step -> steps it depends on
    std::map<std::string, std::vector<std::string>> deps = {
        {"read", {}}, {"edit", {"read"}}, {"docs", {"read"}}, {"test", {"edit"}}, {"pr", {"test", "docs"}},
    };
    std::map<std::string, int> indegree;
    std::map<std::string, std::vector<std::string>> dependents;
    for (const auto& [node, ds] : deps) {
        indegree[node] += 0;
        for (const auto& d : ds) {
            ++indegree[node];
            dependents[d].push_back(node);
        }
    }
    // min-heap: the alphabetically smallest ready step goes first
    std::priority_queue<std::string, std::vector<std::string>, std::greater<>> ready;
    for (const auto& [node, n] : indegree)
        if (n == 0) ready.push(node);

    std::size_t ordered = 0;
    while (!ready.empty()) {
        std::string node = ready.top();
        ready.pop();
        std::cout << "pop " << node << '\n';
        for (const auto& next : dependents[node])
            if (--indegree[next] == 0) ready.push(next);
        ++ordered;
    }
    std::cout << ordered << " of " << deps.size() << " steps ordered\n";
}
```

```output
pop read
pop docs
pop edit
pop test
pop pr
5 of 5 steps ordered
```

> **Pitfall:** A cycle in a plan is not hypothetical. A model asked to "write tests, then fix the code,
> then make the tests reflect the fixed code" can easily produce `tests -> fix -> tests`. Kahn's algorithm
> detects it for free (the order comes up short), so always check the count before executing.

## Waves and the critical path

Two quick summaries of a DAG are worth computing before you run it:

- **Waves** (levels): wave 1 is every step with no dependencies; a step's wave is one more than the largest
  wave among its dependencies. Everything in one wave can run in parallel.
- **Critical path**: with step durations, the earliest finish of a step is its duration plus the latest
  finish among its dependencies. The largest finish is the **makespan**, the minimum possible wall-clock
  time even with unlimited workers, and the chain of steps that produces it is the critical path. Speeding
  up anything *off* the critical path doesn't make the whole run faster.

## Bounded concurrency

Unlimited parallelism is never actually available. API rate limits, cost ceilings, a cap on concurrent
subagents, or a sandbox with a few CPUs all mean **at most `k` steps run at once**. In Python you would
reach for an `asyncio.Semaphore(k)`; in C++ a thread pool with `k` workers.

To *test* a scheduler you don't want real threads and real time. Instead, simulate it with a
**discrete-event loop**: keep the current time, the running steps with their finish times, and the ready set.
Then repeat:

1. Jump the clock to the earliest finish time among running steps.
2. Complete every step finishing at that time (in a fixed order), which may make dependents ready.
3. Start ready steps, in priority order, while a worker is free.

Because every choice has a defined tie-break, the same input always yields the same timeline, so you can
assert on it in a test. Real schedulers run the same loop with real completions as the events.

Which ready step should start first? Taking them alphabetically is deterministic but not smart. A classic
heuristic from list scheduling is **critical-path first**: give each step a priority equal to the length of
the longest path from its start to the end of the whole DAG (its *bottom level*), and start the highest
priority first. Long chains get going early, which usually shortens the makespan.

:::quiz
Steps `a` (10 s), `b` (2 s) and `c` (3 s) have no dependencies; `d` (1 s) depends on all three. With
unlimited workers, what is the makespan?

- [ ] 16 s
- [x] 11 s
- [ ] 4 s
- [ ] 13 s

`a`, `b` and `c` run in parallel, so `d` can start at 10 s (when the slowest, `a`, finishes) and ends at
11 s. The critical path is `a -> d`; making `b` faster changes nothing.
:::

:::exercise Topological order {easy}
Order a plan's steps so every step comes after its dependencies.

**Input:** one step per line: `NAME: DEP1 DEP2 ...` (the list after the colon may be empty). A name that
only ever appears as a dependency is also a step, with no dependencies of its own.

**Output:** if every step can be ordered, print `order: ` and the steps separated by spaces, using Kahn's
algorithm and always taking the **alphabetically smallest** ready step next. If a cycle prevents some steps
from ever becoming ready, print `blocked by a cycle: ` followed by those steps in alphabetical order.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        // "name: dep1 dep2"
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
    std::map<std::string, int> indegree;
    std::map<std::string, std::vector<std::string>> dependents;
    std::string line;
    while (std::getline(std::cin, line)) {
        auto colon = line.find(':');
        if (colon == std::string::npos) continue;
        std::string name = line.substr(0, colon);
        indegree[name] += 0;
        std::istringstream in(line.substr(colon + 1));
        for (std::string d; in >> d;) {
            indegree[d] += 0;
            ++indegree[name];
            dependents[d].push_back(name);
        }
    }
    std::set<std::string> ready;
    for (const auto& [n, deg] : indegree)
        if (deg == 0) ready.insert(n);
    std::vector<std::string> order;
    while (!ready.empty()) {
        std::string n = *ready.begin();
        ready.erase(ready.begin());
        order.push_back(n);
        for (const std::string& next : dependents[n])
            if (--indegree[next] == 0) ready.insert(next);
    }
    if (order.size() == indegree.size()) {
        std::cout << "order:";
        for (const auto& n : order) std::cout << ' ' << n;
        std::cout << '\n';
    } else {
        std::cout << "blocked by a cycle:";
        for (const auto& [n, deg] : indegree)
            if (deg > 0) std::cout << ' ' << n;
        std::cout << '\n';
    }
}
```

```hint
A `std::set<std::string>` works as the ready set: `*ready.begin()` is always the smallest name.
```

```hint
After the loop, the steps that were never ordered are exactly those whose in-degree is still above zero.
```

```stdin
pr: test docs
test: edit
edit: read
docs: read
read:
```

```expected
order: read docs edit test pr
```

```stdin
deploy: build
build: fetch lint
lint: fetch
report: deploy
```

```expected
order: fetch lint build deploy report
```

```stdin
a:
b: a d
c: b
d: c
e: a
```

```expected hidden
blocked by a cycle: b c d
```
:::

:::exercise Waves and the critical path {medium}
Summarise a DAG before running it.

**Input:** one step per line: `NAME DURATION DEP1 DEP2 ...` (zero or more dependencies, all defined somewhere
in the input; the graph has no cycles). Durations are positive integers.

**Output:**

1. `wave K: NAMES` for `K = 1, 2, ...`, names sorted alphabetically. A step with no dependencies is in wave 1;
   otherwise its wave is one more than the largest wave among its dependencies.
2. `makespan: M`, where with unlimited workers `finish(s) = duration(s) + max finish of its dependencies`
   (0 if none) and `M` is the largest finish.
3. `critical path: A -> B -> C`: start from the step with the largest finish (ties: alphabetically
   smallest) and repeatedly step back to the dependency with the largest finish (ties: alphabetically
   smallest) until you reach a step with no dependencies; print the chain from first to last.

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
#include <functional>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::map<std::string, int> duration;
    std::map<std::string, std::vector<std::string>> deps;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string name;
        int d;
        if (!(in >> name >> d)) continue;
        duration[name] = d;
        deps[name];
        for (std::string dep; in >> dep;) deps[name].push_back(dep);
    }
    std::map<std::string, int> wave, finish;
    std::function<void(const std::string&)> solve = [&](const std::string& n) {
        if (wave.count(n)) return;
        int w = 1, f = 0;
        for (const auto& d : deps[n]) {
            solve(d);
            w = std::max(w, wave[d] + 1);
            f = std::max(f, finish[d]);
        }
        wave[n] = w;
        finish[n] = f + duration[n];
    };
    for (const auto& [n, d] : duration) solve(n);

    std::map<int, std::vector<std::string>> byWave;
    for (const auto& [n, w] : wave) byWave[w].push_back(n);
    for (const auto& [w, names] : byWave) {
        std::cout << "wave " << w << ':';
        for (const auto& n : names) std::cout << ' ' << n;
        std::cout << '\n';
    }
    std::string last;
    for (const auto& [n, f] : finish)
        if (last.empty() || f > finish[last]) last = n;   // map order = alphabetical tie-break
    std::cout << "makespan: " << finish[last] << '\n';

    std::vector<std::string> path{last};
    while (!deps[path.back()].empty()) {
        std::string best;
        for (const auto& d : deps[path.back()])
            if (best.empty() || finish[d] > finish[best] || (finish[d] == finish[best] && d < best)) best = d;
        path.push_back(best);
    }
    std::cout << "critical path:";
    for (auto it = path.rbegin(); it != path.rend(); ++it) std::cout << (it == path.rbegin() ? " " : " -> ") << *it;
    std::cout << '\n';
}
```

```hint
Both the wave and the finish time of a step depend only on its dependencies, so a memoised recursive
function (or processing in topological order) computes them in one pass.
```

```hint
Iterating a `std::map` visits names alphabetically, so "first strictly larger wins" gives the alphabetical
tie-break automatically. The dependency lists are in input order, so compare names explicitly there.
```

```stdin
read 2
edit 5 read
docs 3 read
test 4 edit
pr 1 test docs
```

```expected
wave 1: read
wave 2: docs edit
wave 3: test
wave 4: pr
makespan: 12
critical path: read -> edit -> test -> pr
```

```stdin
a 10
b 2
c 3
d 1 a b c
```

```expected
wave 1: a b c
wave 2: d
makespan: 11
critical path: a -> d
```

```stdin
x 3
y 3
z 2 x y
w 2 y
v 1 z w
solo 7
```

```expected hidden
wave 1: solo x y
wave 2: w z
wave 3: v
makespan: 7
critical path: solo
```
:::

:::exercise Schedule on k workers {hard}
Simulate a bounded-concurrency scheduler with a critical-path-first priority and print its timeline.

**Input:** the first line is `k >= 1`, the number of workers. Each following line is a step:
`NAME DURATION DEP1 DEP2 ...` (positive integer durations; every dependency is defined somewhere in the
input). The graph **may contain a cycle**.

**Priority:** a step's priority is its *bottom level*: its duration plus the largest bottom level among the
steps that depend on it (0 if none). Compute it only for steps that are not on or behind a cycle (you never
need it for the others).

**Simulation:** time starts at 0. Repeat:

1. Complete every running step whose finish time equals the current time, in alphabetical order, printing
   `t=T done NAME`. A completed step may make dependents ready.
2. Start ready steps while fewer than `k` are running, highest priority first (ties: alphabetical),
   printing `t=T start NAME`.
3. If nothing is running, stop. Otherwise advance the time to the earliest finish time among running steps.

**Output:** the timeline, then `makespan: T` (the time of the last completion, or 0 if nothing ran). If some
steps never started, finish with `blocked: NAMES` (alphabetical).

```cpp starter
#include <iostream>
#include <string>

int main() {
    int k;
    std::cin >> k;
}
```

```cpp solution
#include <functional>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <tuple>
#include <vector>

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::size_t k = std::stoul(line);
    std::map<std::string, int> duration, indegree;
    std::map<std::string, std::vector<std::string>> dependents;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string name;
        int d;
        if (!(in >> name >> d)) continue;
        duration[name] = d;
        indegree[name] += 0;
        for (std::string dep; in >> dep;) {
            ++indegree[name];
            dependents[dep].push_back(name);
        }
    }
    // Bottom levels, computed in reverse topological order so cycles are never entered.
    std::map<std::string, int> deg = indegree, level;
    std::vector<std::string> topo;
    std::set<std::string> q;
    for (const auto& [n, d] : deg)
        if (d == 0) q.insert(n);
    while (!q.empty()) {
        std::string n = *q.begin();
        q.erase(q.begin());
        topo.push_back(n);
        for (const auto& m : dependents[n])
            if (--deg[m] == 0) q.insert(m);
    }
    for (auto it = topo.rbegin(); it != topo.rend(); ++it) {
        int best = 0;
        for (const auto& m : dependents[*it]) best = std::max(best, level[m]);
        level[*it] = duration[*it] + best;
    }

    // ready ordered by (-priority, name)
    std::set<std::pair<int, std::string>> ready;
    for (const auto& [n, d] : indegree)
        if (d == 0) ready.insert({-level[n], n});
    std::set<std::tuple<int, std::string>> running;   // (finish, name)
    std::set<std::string> started;
    int now = 0, makespan = 0;
    while (true) {
        while (!running.empty() && std::get<0>(*running.begin()) == now) {
            std::string n = std::get<1>(*running.begin());
            running.erase(running.begin());
            std::cout << "t=" << now << " done " << n << '\n';
            makespan = now;
            for (const auto& m : dependents[n])
                if (--indegree[m] == 0) ready.insert({-level[m], m});
        }
        while (running.size() < k && !ready.empty()) {
            std::string n = ready.begin()->second;
            ready.erase(ready.begin());
            started.insert(n);
            running.insert({now + duration[n], n});
            std::cout << "t=" << now << " start " << n << '\n';
        }
        if (running.empty()) break;
        now = std::get<0>(*running.begin());
    }
    std::cout << "makespan: " << makespan << '\n';
    if (started.size() < duration.size()) {
        std::cout << "blocked:";
        for (const auto& [n, d] : duration)
            if (!started.count(n)) std::cout << ' ' << n;
        std::cout << '\n';
    }
}
```

```hint
Keep the running steps in a `std::set` of `(finish time, name)` pairs: the first element is both the next
event time and, among steps finishing together, the alphabetically first one.
```

```hint
For the ready set, store `(-priority, name)` pairs in a `std::set` so the smallest element is the highest
priority with alphabetical tie-break.
```

```hint
Compute bottom levels by walking a topological order backwards. Steps on or behind a cycle never appear in
that order, so they never get a level, and they never become ready either.
```

```stdin
2
read 2
edit 5 read
docs 3 read
test 4 edit
pr 1 test docs
```

```expected
t=0 start read
t=2 done read
t=2 start edit
t=2 start docs
t=5 done docs
t=7 done edit
t=7 start test
t=11 done test
t=11 start pr
t=12 done pr
makespan: 12
```

```stdin
1
a 3
b 1
c 2 a
```

```expected
t=0 start a
t=3 done a
t=3 start c
t=5 done c
t=5 start b
t=6 done b
makespan: 6
```

```stdin
2
short1 1
short2 1
short3 1
long 4
end 1 long short3
```

```expected hidden
t=0 start long
t=0 start short3
t=1 done short3
t=1 start short1
t=2 done short1
t=2 start short2
t=3 done short2
t=4 done long
t=4 start end
t=5 done end
makespan: 5
```

```stdin
3
ok 2
x 1 y
y 1 x
z 1 ok y
```

```expected hidden
t=0 start ok
t=2 done ok
makespan: 2
blocked: x y z
```

```checks
must std::set|std::priority_queue :: Keep the ready and running steps in ordered containers so ties are deterministic.
```
:::
