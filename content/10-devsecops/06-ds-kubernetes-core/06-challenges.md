---
title: "Kubernetes Core: Challenges"
summary: Hard controllers - an HPA with stabilization windows and scaling policies, a Job controller with exponential back-off and deadlines, an ordered StatefulSet controller with partitioned rolling updates, and a node drain that respects PodDisruptionBudgets.
---

Each problem is a real controller loop, reduced to its decision logic and driven by a script of events.
They are long specs: implement them in the order they are written, and test the edge cases (ties, windows,
off-by-one at boundaries) explicitly.

## Warm-up: predict the output

:::quiz
An HPA has the default 300-second scale-down stabilization window. Its recommendations were 8 (at t=0),
5 (t=60), 4 (t=120) and 6 (t=180). The current replica count is 8. What does it scale to at t=180?

- [ ] 6
- [ ] 4
- [x] 8
- [ ] 5

During scale-down the HPA uses the **highest** recommendation in the window, and 8 (t=0) is still inside
it. Replicas stay at 8 until that recommendation ages out at t=300.
:::

:::quiz
A StatefulSet `db` with 3 ready replicas (`OrderedReady`) is scaled to 5, and `db-3` never becomes ready.
What happens to `db-4`?

- [ ] It is created at the same time as `db-3`
- [x] It is never created while `db-3` is not ready
- [ ] It is created after a timeout
- [ ] It replaces `db-3`

`OrderedReady` creates ordinals one at a time and waits for each to be Running and Ready before the next.
`podManagementPolicy: Parallel` would create both at once.
:::

## Problems

:::exercise HPA with stabilization and policies {hard}
Implement the HPA's `behavior` logic: stabilization windows and scale-up/scale-down rate policies.

**Input:**

- `hpa min MIN max MAX target TARGET replicas R`: limits, target utilization (%), initial replica count
- `window up U down W`: stabilization windows in seconds
- optional `scaleUp PERIOD POLICY...` and `scaleDown PERIOD POLICY...`, where each policy is `pods:N` or
  `percent:N`; without the line, that direction is not rate limited
- samples `T UTIL` with strictly increasing times `T` (seconds) and the average utilization (%)

**For each sample,** with `C` the current replica count:

1. **Raw recommendation:** `C` if `|UTIL - TARGET| * 10 <= TARGET`, else `ceil(C * UTIL / TARGET)`.
   Record `(T, raw)`.
2. **Stabilize:** `up` = the minimum of recorded recommendations with time `>= T - U`; `down` = the maximum
   of those with time `>= T - W` (both include the current one). Start from `S = C`; if `S < up` then
   `S = up`; if `S > down` then `S = down`.
3. **Rate limit:** if `S > C` and there is a `scaleUp` line: `start = C -` (sum of replicas **added** by
   changes made at times `> T - PERIOD`); the limit is the **largest** of `start + N` (pods) and
   `ceil(start * (100 + N) / 100)` (percent); new = `min(S, limit)`. If `S < C` and there is a `scaleDown`
   line: `start = C +` (sum of replicas **removed** at times `> T - PERIOD`); the limit is the **smallest** of
   `start - N` and `floor(start * (100 - N) / 100)`; new = `max(S, limit)`. Otherwise new = `S`.
4. **Clamp** new to `[MIN, MAX]`. If it differs from `C`, record the change `(T, new - C)`.

**Output:** for each sample, `T: util UTIL%, raw X, stabilized S, replicas C -> NEW`, followed by
` (rate limited)` if step 3 changed the value, and ` (clamped)` if step 4 did (both can appear, in that
order).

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
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Policy {
    bool percent;
    long value;
};

std::vector<Policy> parsePolicies(std::istringstream& in) {
    std::vector<Policy> out;
    for (std::string p; in >> p;) {
        auto c = p.find(':');
        out.push_back({p.substr(0, c) == "percent", std::stol(p.substr(c + 1))});
    }
    return out;
}

int main() {
    std::string line, w;
    long minR = 1, maxR = 1, target = 1, c = 1, upWin = 0, downWin = 300;
    long upPeriod = 0, downPeriod = 0;
    std::vector<Policy> upPol, downPol;
    bool hasUp = false, hasDown = false;
    std::vector<std::pair<long, long>> recs, changes;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "hpa") { in >> w >> minR >> w >> maxR >> w >> target >> w >> c; continue; }
        if (first == "window") { in >> w >> upWin >> w >> downWin; continue; }
        if (first == "scaleUp") { in >> upPeriod; upPol = parsePolicies(in); hasUp = true; continue; }
        if (first == "scaleDown") { in >> downPeriod; downPol = parsePolicies(in); hasDown = true; continue; }
        long t = std::stol(first), util;
        in >> util;
        long diff = util > target ? util - target : target - util;
        long raw = diff * 10 <= target ? c : (c * util + target - 1) / target;
        recs.push_back({t, raw});
        long up = raw, down = raw;
        for (const auto& [rt, r] : recs) {
            if (rt >= t - upWin) up = std::min(up, r);
            if (rt >= t - downWin) down = std::max(down, r);
        }
        long s = c;
        if (s < up) s = up;
        if (s > down) s = down;
        long next = s;
        if (s > c && hasUp) {
            long start = c;
            for (const auto& [ct, d] : changes)
                if (ct > t - upPeriod && d > 0) start -= d;
            long limit = 0;
            for (const Policy& p : upPol) limit = std::max(limit, p.percent ? (start * (100 + p.value) + 99) / 100 : start + p.value);
            next = std::min(s, limit);
        } else if (s < c && hasDown) {
            long start = c;
            for (const auto& [ct, d] : changes)
                if (ct > t - downPeriod && d < 0) start -= d;
            long limit = start;
            for (const Policy& p : downPol) limit = std::min(limit, p.percent ? start * (100 - p.value) / 100 : start - p.value);
            next = std::max(s, limit);
        }
        bool rateLimited = next != s;
        long clamped = std::clamp(next, minR, maxR);
        std::cout << t << ": util " << util << "%, raw " << raw << ", stabilized " << s << ", replicas " << c << " -> " << clamped;
        if (rateLimited) std::cout << " (rate limited)";
        if (clamped != next) std::cout << " (clamped)";
        std::cout << '\n';
        if (clamped != c) changes.push_back({t, clamped - c});
        c = clamped;
    }
}
```

```hint
Keep two histories: every raw recommendation with its time (for the stabilization windows) and every actual
change with its time and signed size (for the rate policies).
```

```hint
"Replicas at the start of the period" is the current count with the changes inside the period undone:
subtract recent scale-ups, add back recent scale-downs.
```

```stdin
hpa min 2 max 50 target 50 replicas 4
window up 0 down 300
scaleUp 15 pods:4 percent:100
scaleDown 60 percent:50
0 200
15 200
30 200
45 50
60 10
120 10
330 10
400 10
460 10
```

```expected
0: util 200%, raw 16, stabilized 16, replicas 4 -> 8 (rate limited)
15: util 200%, raw 32, stabilized 32, replicas 8 -> 16 (rate limited)
30: util 200%, raw 64, stabilized 64, replicas 16 -> 32 (rate limited)
45: util 50%, raw 32, stabilized 32, replicas 32 -> 32
60: util 10%, raw 7, stabilized 32, replicas 32 -> 32
120: util 10%, raw 7, stabilized 32, replicas 32 -> 32
330: util 10%, raw 7, stabilized 32, replicas 32 -> 32
400: util 10%, raw 7, stabilized 7, replicas 32 -> 16 (rate limited)
460: util 10%, raw 4, stabilized 7, replicas 16 -> 8 (rate limited)
```

```stdin
hpa min 1 max 10 target 60 replicas 3
window up 0 down 0
0 90
10 180
20 600
30 5
```

```expected
0: util 90%, raw 5, stabilized 5, replicas 3 -> 5
10: util 180%, raw 15, stabilized 15, replicas 5 -> 10 (clamped)
20: util 600%, raw 100, stabilized 100, replicas 10 -> 10 (clamped)
30: util 5%, raw 1, stabilized 1, replicas 10 -> 1
```

```stdin
hpa min 2 max 100 target 100 replicas 10
window up 30 down 60
scaleUp 60 pods:2
scaleDown 30 pods:3 percent:10
0 300
10 300
20 300
40 300
100 20
110 20
200 20
210 104
```

```expected hidden
0: util 300%, raw 30, stabilized 30, replicas 10 -> 12 (rate limited)
10: util 300%, raw 36, stabilized 30, replicas 12 -> 12 (rate limited)
20: util 300%, raw 36, stabilized 30, replicas 12 -> 12 (rate limited)
40: util 300%, raw 36, stabilized 36, replicas 12 -> 12 (rate limited)
100: util 20%, raw 3, stabilized 12, replicas 12 -> 12
110: util 20%, raw 3, stabilized 3, replicas 12 -> 9 (rate limited)
200: util 20%, raw 2, stabilized 2, replicas 9 -> 6 (rate limited)
210: util 104%, raw 6, stabilized 6, replicas 6 -> 6
```
:::

:::exercise Job controller with back-off {hard}
Simulate the Job controller: parallel pods, completions, retries with exponential back-off, and deadlines.

**Input:** the first line is `job completions C parallelism P backoffLimit B deadline D` (`D = 0` means no
deadline). Then the **script** of pod outcomes, one per line, `ok N` or `fail N`: the k-th pod started takes
the k-th outcome and finishes `N >= 1` seconds after it starts. If the script runs out, later pods are
`ok 1`. Pods are named `pod-1`, `pod-2`, ... in start order.

**Simulation,** one second at a time from `t = 0`:

1. **Finish** pods whose end time is `t`, in start order: `t pod-K succeeded`, or `t pod-K failed` (one
   more failure; remember `t` as the last failure time).
2. **Terminal checks**, in this order: if succeeded `>= C`: `t job complete (S succeeded, F failed)`; if
   failures `> B`: `t job failed: BackoffLimitExceeded`; if `D > 0` and `t >= D`:
   `t job failed: DeadlineExceeded`. On failure, every still-running pod is stopped, in start order:
   `t pod-K terminated`. Then stop.
3. **Start** pods while running `< P` and succeeded + running `< C`, but only if there have been no failures
   or `t >= lastFailure + min(10 * 2^(F-1), 360)` with `F` = the number of failures so far:
   `t start pod-K`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long completions, parallelism, backoffLimit, deadline;
    std::cin >> w >> w >> completions >> w >> parallelism >> w >> backoffLimit >> w >> deadline;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Pod {
    int id;
    long end;
    bool ok;
};

int main() {
    std::string w;
    long completions, parallelism, backoffLimit, deadline;
    std::cin >> w >> w >> completions >> w >> parallelism >> w >> backoffLimit >> w >> deadline;
    std::vector<std::pair<bool, long>> script;
    for (std::string r; std::cin >> r;) {
        long n;
        std::cin >> n;
        script.push_back({r == "ok", n});
    }
    std::vector<Pod> running;
    long succeeded = 0, failures = 0, lastFailure = 0;
    int started = 0;
    for (long t = 0;; ++t) {
        std::vector<Pod> still;
        for (const Pod& p : running) {
            if (p.end != t) { still.push_back(p); continue; }
            if (p.ok) { ++succeeded; std::cout << t << " pod-" << p.id << " succeeded\n"; }
            else { ++failures; lastFailure = t; std::cout << t << " pod-" << p.id << " failed\n"; }
        }
        running = still;
        std::string failReason;
        if (succeeded >= completions) {
            std::cout << t << " job complete (" << succeeded << " succeeded, " << failures << " failed)\n";
            return 0;
        }
        if (failures > backoffLimit) failReason = "BackoffLimitExceeded";
        else if (deadline > 0 && t >= deadline) failReason = "DeadlineExceeded";
        if (!failReason.empty()) {
            std::cout << t << " job failed: " << failReason << '\n';
            for (const Pod& p : running) std::cout << t << " pod-" << p.id << " terminated\n";
            return 0;
        }
        bool backoffOver = failures == 0 || t >= lastFailure + std::min(10L << (failures - 1), 360L);
        while (backoffOver && static_cast<long>(running.size()) < parallelism &&
               succeeded + static_cast<long>(running.size()) < completions) {
            std::pair<bool, long> outcome = started < static_cast<int>(script.size()) ? script[started] : std::make_pair(true, 1L);
            ++started;
            running.push_back({started, t + outcome.second, outcome.first});
            std::cout << t << " start pod-" << started << '\n';
        }
    }
}
```

```hint
Keep the running pods in start order (a vector you rebuild each second works). Process finishes, then the
terminal checks, then starts: the order matters when several things happen in the same second.
```

```hint
`min(10 * 2^(F-1), 360)` overflows quickly if you compute `2^(F-1)` naively for large `F`; with
`backoffLimit` small that never happens here, but `std::min(10L << (F - 1), 360L)` is only safe while
`F` stays below about 60.
```

```stdin
job completions 3 parallelism 2 backoffLimit 3 deadline 0
ok 5
fail 2
ok 4
fail 3
ok 2
```

```expected
0 start pod-1
0 start pod-2
2 pod-2 failed
5 pod-1 succeeded
12 start pod-3
12 start pod-4
15 pod-4 failed
16 pod-3 succeeded
35 start pod-5
37 pod-5 succeeded
37 job complete (3 succeeded, 2 failed)
```

```stdin
job completions 2 parallelism 2 backoffLimit 1 deadline 0
fail 1
fail 1
ok 50
```

```expected
0 start pod-1
0 start pod-2
1 pod-1 failed
1 pod-2 failed
1 job failed: BackoffLimitExceeded
```

```stdin
job completions 4 parallelism 4 backoffLimit 6 deadline 30
ok 10
ok 40
fail 5
ok 10
fail 1
```

```expected hidden
0 start pod-1
0 start pod-2
0 start pod-3
0 start pod-4
5 pod-3 failed
10 pod-1 succeeded
10 pod-4 succeeded
15 start pod-5
16 pod-5 failed
30 job failed: DeadlineExceeded
30 pod-2 terminated
```

```stdin
job completions 1 parallelism 3 backoffLimit 0 deadline 0
```

```expected hidden
0 start pod-1
1 pod-1 succeeded
1 job complete (1 succeeded, 0 failed)
```
:::

:::exercise StatefulSet controller {hard}
Simulate a StatefulSet controller: ordered creation, ordered scale-down, and partitioned rolling updates.

**Input:** the first line is `statefulset NAME replicas R readyAfter K policy POLICY` (`OrderedReady` or
`Parallel`). Then events `T scale N`, `T update REV [partition P]` (a new pod-template revision; partition
defaults to 0) and `T broken REV` (pods of that revision never become ready). The initial revision is `r1`,
there are no pods, and the partition is 0.

**State:** pods `NAME-i` (ordinal `i`), each with a revision, a creation tick and a ready flag. The set has a
**current** revision (initially `r1`) and an **update** revision (initially `r1`).

**Each tick** `t = 0, 1, ...`: apply the events at `t`; then mark ready every pod created at tick `c` with
`c + K <= t` whose revision isn't broken (`t=T NAME-i ready`); then take **at most one** controller action
for `OrderedReady` (for `Parallel`, rules a and b may act on several pods at once, see below):

- a. **Create** the lowest missing ordinal `< R`. With `OrderedReady`, only if every existing pod is ready.
  Its revision is the update revision if its ordinal is `>= partition`, else the current revision:
  `t=T create NAME-i (REV)`. With `Parallel`, create all missing ordinals in one tick.
- b. Otherwise **delete** the highest ordinal `>= R` (with `OrderedReady`, only if every pod is ready):
  `t=T delete NAME-i`. With `Parallel`, delete all of them at once (highest first).
- c. Otherwise, if every pod exists and is ready, **update**: take the highest ordinal `>= partition` whose
  revision is not the update revision and delete it: `t=T delete NAME-i for update to REV` (rule a recreates
  it on a later tick).
- d. Otherwise, if all `R` pods exist, are ready and run the update revision, and the current revision
  differs from it, the rollout is complete: the current revision becomes the update revision:
  `t=T rollout to REV complete`.

**Stop** at the first tick after the last event's time where nothing happened (no event, no pod became
ready, no action) and no pod is waiting to become ready (every pod is ready or broken). Then print
`final: NAME-0(REV,ready|notready) ...` in ordinal order (or `final: none`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "final: none\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Pod {
    std::string rev;
    long created;
    bool ready = false;
};

struct Event {
    long t;
    std::string kind, arg;
    long partition = 0;
};

int main() {
    std::string line, w, name, policy;
    long replicas = 0, k = 0;
    std::getline(std::cin, line);
    std::istringstream(line) >> w >> name >> w >> replicas >> w >> k >> w >> policy;
    std::vector<Event> events;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        Event e;
        if (!(in >> e.t >> e.kind >> e.arg)) continue;
        std::string p;
        if (in >> p >> e.partition) {}
        events.push_back(e);
    }
    long lastEvent = events.empty() ? 0 : events.back().t;
    std::map<long, Pod> pods;
    std::set<std::string> broken;
    std::string current = "r1", update = "r1";
    long partition = 0;
    std::size_t ei = 0;
    const bool parallel = policy == "Parallel";
    for (long t = 0; t < 100000; ++t) {
        bool happened = false;
        while (ei < events.size() && events[ei].t == t) {
            const Event& e = events[ei++];
            happened = true;
            if (e.kind == "scale") replicas = std::stol(e.arg);
            else if (e.kind == "update") { update = e.arg; partition = e.partition; }
            else if (e.kind == "broken") broken.insert(e.arg);
        }
        for (auto& [i, p] : pods)
            if (!p.ready && p.created + k <= t && !broken.count(p.rev)) {
                p.ready = true;
                happened = true;
                std::cout << "t=" << t << ' ' << name << '-' << i << " ready\n";
            }
        bool allReady = true;
        for (const auto& [i, p] : pods) allReady = allReady && p.ready;
        std::vector<long> missing, surplus;
        for (long i = 0; i < replicas; ++i)
            if (!pods.count(i)) missing.push_back(i);
        for (auto it = pods.rbegin(); it != pods.rend(); ++it)
            if (it->first >= replicas) surplus.push_back(it->first);
        auto create = [&](long i) {
            std::string rev = i >= partition ? update : current;
            pods[i] = Pod{rev, t};
            std::cout << "t=" << t << " create " << name << '-' << i << " (" << rev << ")\n";
        };
        if (!missing.empty() && (parallel || allReady)) {
            if (parallel) for (long i : missing) create(i);
            else create(missing.front());
            happened = true;
        } else if (!missing.empty()) {
            // waiting for readiness
        } else if (!surplus.empty() && (parallel || allReady)) {
            for (long i : surplus) {
                pods.erase(i);
                std::cout << "t=" << t << " delete " << name << '-' << i << '\n';
                if (!parallel) break;
            }
            happened = true;
        } else if (surplus.empty() && allReady) {
            long target = -1;
            for (const auto& [i, p] : pods)
                if (i >= partition && p.rev != update) target = i;
            if (target >= 0) {
                pods.erase(target);
                std::cout << "t=" << t << " delete " << name << '-' << target << " for update to " << update << '\n';
                happened = true;
            } else if (current != update) {
                bool allNew = static_cast<long>(pods.size()) == replicas;
                for (const auto& [i, p] : pods) allNew = allNew && p.rev == update;
                if (allNew) {
                    current = update;
                    std::cout << "t=" << t << " rollout to " << update << " complete\n";
                    happened = true;
                }
            }
        }
        bool waiting = false;
        for (const auto& [i, p] : pods) waiting = waiting || (!p.ready && !broken.count(p.rev));
        if (t > lastEvent && !happened && !waiting) break;
    }
    std::cout << "final:";
    if (pods.empty()) std::cout << " none";
    for (const auto& [i, p] : pods) std::cout << ' ' << name << '-' << i << '(' << p.rev << ',' << (p.ready ? "ready" : "notready") << ')';
    std::cout << '\n';
}
```

```hint
Store pods in a `std::map<long, Pod>` keyed by ordinal: "lowest missing", "highest surplus" and "highest
outdated" are then simple scans in key order.
```

```hint
The stop condition needs care: a broken pod never becomes ready, so "wait until everything is ready" would
loop forever. Treat broken pods as not waiting.
```

```stdin
statefulset db replicas 3 readyAfter 2 policy OrderedReady
5 update r2
```

```expected
t=0 create db-0 (r1)
t=2 db-0 ready
t=2 create db-1 (r1)
t=4 db-1 ready
t=4 create db-2 (r1)
t=6 db-2 ready
t=6 delete db-2 for update to r2
t=7 create db-2 (r2)
t=9 db-2 ready
t=9 delete db-1 for update to r2
t=10 create db-1 (r2)
t=12 db-1 ready
t=12 delete db-0 for update to r2
t=13 create db-0 (r2)
t=15 db-0 ready
t=15 rollout to r2 complete
final: db-0(r2,ready) db-1(r2,ready) db-2(r2,ready)
```

```stdin
statefulset kafka replicas 2 readyAfter 1 policy Parallel
3 scale 4
6 update r2 partition 2
7 broken r2
12 scale 1
```

```expected
t=0 create kafka-0 (r1)
t=0 create kafka-1 (r1)
t=1 kafka-0 ready
t=1 kafka-1 ready
t=3 create kafka-2 (r1)
t=3 create kafka-3 (r1)
t=4 kafka-2 ready
t=4 kafka-3 ready
t=6 delete kafka-3 for update to r2
t=7 create kafka-3 (r2)
t=12 delete kafka-3
t=12 delete kafka-2
t=12 delete kafka-1
final: kafka-0(r1,ready)
```

```stdin
statefulset zk replicas 3 readyAfter 1 policy OrderedReady
0 broken r2
4 update r2
10 update r3
```

```expected hidden
t=0 create zk-0 (r1)
t=1 zk-0 ready
t=1 create zk-1 (r1)
t=2 zk-1 ready
t=2 create zk-2 (r1)
t=3 zk-2 ready
t=4 delete zk-2 for update to r2
t=5 create zk-2 (r2)
final: zk-0(r1,ready) zk-1(r1,ready) zk-2(r2,notready)
```
:::

:::exercise Node drain with PodDisruptionBudgets {hard}
Simulate `kubectl drain`: evict pods through the eviction API, which refuses evictions that would violate a
PodDisruptionBudget, while replacement pods start elsewhere.

**Input:**

- `node NAME`: nodes, in order
- `pod NAME APP NODE`: running, ready pods (each app's initial pod count is its **expected** count)
- `pdb APP minAvailable N` or `pdb APP maxUnavailable N`
- `readyAfter K`
- events `T drain NODE`

**Each tick** `t = 0, 1, ...`:

1. Events: `drain NODE` cordons the node (no new pods are scheduled there): `t=T cordon NODE`.
2. Replacement pods created at tick `c` become ready at `c + K`: `t=T POD ready on NODE`.
3. For each draining node in drain order, for each of its pods in name order: the eviction is **allowed** if
   the app has no PDB, or if `healthy - 1 >= required`, where `healthy` counts the app's ready pods
   anywhere and `required` is `N` (minAvailable) or `expected - N` (maxUnavailable). If allowed:
   `t=T evict POD from NODE`, the pod is removed, and the app's controller immediately creates a
   replacement `APP-rM` (`M` counts 1, 2, ... per app), placed on the uncordoned node with the fewest pods
   (ties: the node listed first): `t=T create POD on NODE`, not ready yet. If no node is uncordoned, print
   `t=T POD pending: no schedulable node` (it never runs). If refused, print
   `t=T evict POD refused: would violate PDB for APP`, but only if that pod was not already refused on the
   previous tick.
4. A draining node that is now empty prints `t=T NODE drained` and stops draining.

**Stop** when no node is draining and no pod is waiting to become ready. If a node is still draining but
nothing can change (no eviction happened this tick and no pod is waiting to become ready), print
`t=T drain of NODE is stuck` for each such node and stop. At the end print each node in input order:
`NODE: POD POD ...` (sorted, or `empty`).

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

struct Pod {
    std::string app, node;
    long created = -1;   // -1: was running from the start
    bool ready = true;
};

int main() {
    std::vector<std::string> nodes;
    std::map<std::string, Pod> pods;
    std::map<std::string, std::pair<std::string, long>> pdbs;
    std::map<std::string, long> expected, counter;
    std::multimap<long, std::string> drains;
    long k = 1;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "node") { std::string n; in >> n; nodes.push_back(n); }
        else if (first == "pod") { std::string n; Pod p; in >> n >> p.app >> p.node; pods[n] = p; ++expected[p.app]; }
        else if (first == "pdb") { std::string app, kind; long n; in >> app >> kind >> n; pdbs[app] = {kind, n}; }
        else if (first == "readyAfter") in >> k;
        else { std::string ev, node; in >> ev >> node; drains.insert({std::stol(first), node}); }
    }
    std::set<std::string> cordoned, refusedBefore;
    std::vector<std::string> draining;
    for (long t = 0;; ++t) {
        auto range = drains.equal_range(t);
        for (auto it = range.first; it != range.second; ++it) {
            cordoned.insert(it->second);
            draining.push_back(it->second);
            std::cout << "t=" << t << " cordon " << it->second << '\n';
        }
        for (auto& [n, p] : pods)
            if (!p.ready && !p.node.empty() && p.created + k <= t) {
                p.ready = true;
                std::cout << "t=" << t << ' ' << n << " ready on " << p.node << '\n';
            }
        bool evicted = false;
        std::set<std::string> refusedNow;
        for (const std::string& node : draining) {
            std::vector<std::string> onNode;
            for (const auto& [n, p] : pods)
                if (p.node == node) onNode.push_back(n);
            for (const std::string& n : onNode) {
                std::string app = pods[n].app;
                bool allowed = true;
                if (auto it = pdbs.find(app); it != pdbs.end()) {
                    long healthy = 0;
                    for (const auto& [m, q] : pods) healthy += q.app == app && q.ready && !q.node.empty();
                    long required = it->second.first == "minAvailable" ? it->second.second : expected[app] - it->second.second;
                    allowed = healthy - 1 >= required;
                }
                if (!allowed) {
                    if (!refusedBefore.count(n)) std::cout << "t=" << t << " evict " << n << " refused: would violate PDB for " << app << '\n';
                    refusedNow.insert(n);
                    continue;
                }
                evicted = true;
                pods.erase(n);
                std::cout << "t=" << t << " evict " << n << " from " << node << '\n';
                std::string repl = app + "-r" + std::to_string(++counter[app]);
                std::string best;
                long bestCount = 0;
                for (const std::string& cand : nodes) {
                    if (cordoned.count(cand)) continue;
                    long cnt = 0;
                    for (const auto& [m, q] : pods) cnt += q.node == cand;
                    if (best.empty() || cnt < bestCount) { best = cand; bestCount = cnt; }
                }
                pods[repl] = Pod{app, best, t, false};
                if (best.empty()) std::cout << "t=" << t << ' ' << repl << " pending: no schedulable node\n";
                else std::cout << "t=" << t << " create " << repl << " on " << best << '\n';
            }
        }
        refusedBefore = refusedNow;
        std::vector<std::string> stillDraining;
        for (const std::string& node : draining) {
            bool empty = true;
            for (const auto& [n, p] : pods) empty = empty && p.node != node;
            if (empty) std::cout << "t=" << t << ' ' << node << " drained\n";
            else stillDraining.push_back(node);
        }
        draining = stillDraining;
        bool waiting = false;
        for (const auto& [n, p] : pods) waiting = waiting || (!p.ready && !p.node.empty());
        bool moreEvents = drains.upper_bound(t) != drains.end();
        if (draining.empty() && !waiting && !moreEvents) break;
        if (!draining.empty() && !evicted && !waiting && !moreEvents) {
            for (const std::string& node : draining) std::cout << "t=" << t << " drain of " << node << " is stuck\n";
            break;
        }
    }
    for (const std::string& node : nodes) {
        std::cout << node << ':';
        bool any = false;
        for (const auto& [n, p] : pods)
            if (p.node == node) { std::cout << ' ' << n; any = true; }
        std::cout << (any ? "\n" : " empty\n");
    }
}
```

```hint
Every pod has a node (or none, if it is pending), a ready flag and a creation tick. "Healthy" is a count of
ready pods of the app, recomputed whenever you need it.
```

```hint
Process the eviction attempts in the specified order within a tick and update the state immediately: an
eviction earlier in the same tick lowers `healthy` for the next attempt.
```

```stdin
node n1
node n2
node n3
pod web-a web n1
pod web-b web n1
pod web-c web n2
pod db-0 db n1
pdb web minAvailable 2
readyAfter 2
0 drain n1
```

```expected
t=0 cordon n1
t=0 evict db-0 from n1
t=0 create db-r1 on n3
t=0 evict web-a from n1
t=0 create web-r1 on n2
t=0 evict web-b refused: would violate PDB for web
t=2 db-r1 ready on n3
t=2 web-r1 ready on n2
t=2 evict web-b from n1
t=2 create web-r2 on n3
t=2 n1 drained
t=4 web-r2 ready on n3
n1: empty
n2: web-c web-r1
n3: db-r1 web-r2
```

```stdin
node a
node b
pod solo-1 solo a
pod x-1 x a
pdb solo maxUnavailable 0
readyAfter 1
1 drain a
```

```expected
t=1 cordon a
t=1 evict solo-1 refused: would violate PDB for solo
t=1 evict x-1 from a
t=1 create x-r1 on b
t=2 x-r1 ready on b
t=2 drain of a is stuck
a: solo-1
b: x-r1
```

```stdin
node a
node b
pod api-1 api a
pod api-2 api b
pdb api maxUnavailable 1
readyAfter 3
0 drain a
1 drain b
```

```expected hidden
t=0 cordon a
t=0 evict api-1 from a
t=0 create api-r1 on b
t=0 a drained
t=1 cordon b
t=1 evict api-2 refused: would violate PDB for api
t=1 evict api-r1 refused: would violate PDB for api
t=3 api-r1 ready on b
t=3 evict api-2 from b
t=3 api-r2 pending: no schedulable node
t=4 drain of b is stuck
a: empty
b: api-r1
```
:::
