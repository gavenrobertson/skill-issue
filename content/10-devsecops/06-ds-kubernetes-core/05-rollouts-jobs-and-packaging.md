---
title: Rollouts, Jobs, StatefulSets and Packaging
summary: Rolling updates with maxSurge and maxUnavailable and how the Deployment controller paces them, progress deadlines and rollbacks, Jobs and CronJobs, StatefulSets and DaemonSets, and packaging manifests with Helm and Kustomize.
---

## Rolling updates

When a Deployment's pod template changes, the default `RollingUpdate` strategy replaces pods gradually,
within two bounds:

```yaml
spec:
  replicas: 10
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 25%         # at most 10 + 3 = 13 pods in total
      maxUnavailable: 25%   # at least 10 - 2 = 8 pods available
  minReadySeconds: 10       # a new pod counts as available only after 10 s ready
  progressDeadlineSeconds: 600
```

- **maxSurge**: how many pods above `replicas` may exist during the rollout. Percentages round **up**.
- **maxUnavailable**: how many pods below `replicas` may be unavailable. Percentages round **down**.
- They cannot both be zero, or no progress would ever be possible.

```cpp run
#include <iostream>

int main() {
    const long replicas = 10, surgePct = 25, unavailPct = 25;
    long maxSurge = (replicas * surgePct + 99) / 100;   // round up
    long maxUnavailable = replicas * unavailPct / 100;  // round down
    std::cout << "maxSurge " << maxSurge << ", maxUnavailable " << maxUnavailable << '\n';
    std::cout << "pods in total <= " << replicas + maxSurge << ", available >= " << replicas - maxUnavailable << '\n';
}
```

```output
maxSurge 3, maxUnavailable 2
pods in total <= 13, available >= 8
```

Each time it syncs, the Deployment controller:

1. **scales up** the new ReplicaSet as far as the surge allows: up to `replicas + maxSurge` pods in total,
   and never beyond `replicas` new pods;
2. **scales down** old ReplicaSets as far as availability allows: it may remove
   `available - (replicas - maxUnavailable)` old pods, where newly created pods that aren't ready yet don't
   count as available.

Then it waits for new pods to become ready, and repeats. The rounding rules matter for small Deployments: with
`replicas: 1`, `25%`/`25%` gives surge 1 and unavailable 0, so the new pod must be ready before the old one
goes, which is the zero-downtime behaviour you want.

If the rollout makes no progress for `progressDeadlineSeconds` (for example, the new image crashes on start),
the Deployment's `Progressing` condition becomes false with reason `ProgressDeadlineExceeded`. Kubernetes
doesn't roll back on its own: your pipeline should watch for this (`kubectl rollout status` exits non-zero)
and run `kubectl rollout undo`. Because availability was protected throughout, a broken image costs you some
headroom, not an outage.

> **Tip:** The `Recreate` strategy (kill all, then start all) exists for applications that cannot run two
> versions side by side. For finer control (canaries that receive 5% of traffic, automatic analysis of
> error rates, blue/green switches), tools such as Argo Rollouts and Flagger build on the same primitives.

## Jobs and CronJobs

A **Job** runs pods to **completion** rather than forever: a batch computation, a migration, a report.

```yaml
apiVersion: batch/v1
kind: Job
spec:
  completions: 10          # 10 successful pods needed
  parallelism: 3           # at most 3 at a time
  backoffLimit: 4          # give up after 4 retries
  activeDeadlineSeconds: 3600
  ttlSecondsAfterFinished: 86400
  template:
    spec:
      restartPolicy: Never # or OnFailure; never Always for a Job
      containers: [{name: report, image: registry.example.com/team/report:2.0.1}]
```

Failed pods are retried with an exponential back-off (10 s, 20 s, 40 s, ... capped at 6 minutes) until
`backoffLimit` is reached. Your C++ batch program's **exit code** is the contract: 0 means success, anything
else is a failure that will be retried, so make retries safe (idempotent writes) and exit non-zero on
partial failure.

A **CronJob** creates Jobs on a schedule in cron syntax (`minute hour day-of-month month day-of-week`, with
an optional `timeZone`). Its `concurrencyPolicy` decides what happens when the previous run is still going:
`Allow` (run both), `Forbid` (skip the new one) or `Replace` (stop the old one). `startingDeadlineSeconds`
skips runs that couldn't start in time, for example after a control-plane outage.

## StatefulSets and DaemonSets

A **StatefulSet** is for replicas that are **not** interchangeable: databases, brokers, consensus groups.
It gives each pod:

- a stable name with an ordinal: `db-0`, `db-1`, `db-2`;
- a stable DNS name through a headless Service: `db-0.db.prod.svc.cluster.local`;
- its own PersistentVolumeClaim from `volumeClaimTemplates`, which follows the pod across reschedules.

With the default `OrderedReady` policy, pods are created in order (`db-1` only after `db-0` is ready),
deleted in reverse order, and updated in reverse ordinal order, one at a time. A `partition` in the update
strategy updates only ordinals at or above it, which gives you a canary for stateful systems.

A **DaemonSet** runs one pod on every (matching) node: log shippers, monitoring agents, CNI and storage
plugins, runtime security sensors (module 7).

## Packaging: Helm and Kustomize

Real applications are dozens of manifests that differ slightly between environments.

**Helm** packages manifests as a **chart** of Go templates plus default `values.yaml`; installing renders
the templates with your values and records a **release** that can be upgraded and rolled back:

```bash
helm upgrade --install web ./charts/web -f values-prod.yaml --set image.tag=1.4.3
helm template web ./charts/web -f values-prod.yaml   # render locally, e.g. to scan the output
```

**Kustomize** (built into `kubectl apply -k`) avoids templates: a **base** of plain YAML plus **overlays**
that patch it per environment, and generators that create ConfigMaps whose names carry a content hash, so a
config change triggers a rollout:

```yaml
# overlays/prod/kustomization.yaml
resources: [../../base]
images:
  - {name: registry.example.com/team/server, newTag: 1.4.3}
patches:
  - target: {kind: Deployment, name: web}
    patch: |-
      - {op: replace, path: /spec/replicas, value: 6}
configMapGenerator:
  - {name: web-config, literals: [LOG_LEVEL=info]}
```

> **Warning:** Whichever you use, **scan what will actually be applied**: render the final manifests in CI
> and run policy checks (module 7) on that output, not on the templates. Third-party charts can grant broad
> RBAC permissions or run privileged pods; review them like any other dependency.

:::quiz
A Deployment has `replicas: 3`, `maxSurge: 50%`, `maxUnavailable: 50%`. What are the absolute values?

- [ ] maxSurge 1, maxUnavailable 1
- [x] maxSurge 2, maxUnavailable 1
- [ ] maxSurge 2, maxUnavailable 2
- [ ] maxSurge 1, maxUnavailable 2

1.5 rounds up for surge (2) and down for unavailability (1).
:::

:::quiz
A rollout's new pods crash on start. `maxUnavailable` is 0 and `maxSurge` is 1. What state does the
Deployment end up in?

- [ ] All old pods are replaced by crashing pods
- [x] One new pod crash-loops, all old pods keep serving, and the rollout reports `ProgressDeadlineExceeded`
- [ ] Kubernetes automatically rolls back to the previous ReplicaSet
- [ ] The Deployment deletes itself

No old pod can be removed while the new one isn't available, so availability is fully preserved. Kubernetes
reports the stall but doesn't roll back by itself; your pipeline does.
:::

:::exercise Rolling update bounds {easy}
Turn `maxSurge` and `maxUnavailable` into absolute numbers.

**Input:** lines `REPLICAS SURGE UNAVAILABLE`, where `SURGE` and `UNAVAILABLE` are integers or percentages
like `25%`.

**Rules:** percentages are taken of `REPLICAS`; surge rounds up, unavailable rounds down. If both resulting
values are 0, the configuration is invalid.

**Output:** `replicas R: maxSurge S, maxUnavailable U, pods <= R+S, available >= R-U` (sums computed), or
`replicas R: invalid, maxSurge and maxUnavailable are both 0`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    long replicas;
    std::string surge, unavailable;
    while (std::cin >> replicas >> surge >> unavailable) {
        long s = std::stol(surge), u = std::stol(unavailable);
        std::cout << "replicas " << replicas << ": maxSurge " << s << ", maxUnavailable " << u << ", pods <= "
                  << replicas + s << ", available >= " << replicas - u << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <string>

long resolve(const std::string& v, long replicas, bool roundUp) {
    if (v.back() != '%') return std::stol(v);
    long pct = std::stol(v.substr(0, v.size() - 1));
    return roundUp ? (replicas * pct + 99) / 100 : replicas * pct / 100;
}

int main() {
    long replicas;
    std::string surge, unavailable;
    while (std::cin >> replicas >> surge >> unavailable) {
        long s = resolve(surge, replicas, true), u = resolve(unavailable, replicas, false);
        std::cout << "replicas " << replicas << ": ";
        if (s == 0 && u == 0) {
            std::cout << "invalid, maxSurge and maxUnavailable are both 0\n";
            continue;
        }
        std::cout << "maxSurge " << s << ", maxUnavailable " << u << ", pods <= " << replicas + s
                  << ", available >= " << replicas - u << '\n';
    }
}
```

```hint
Rounding up a percentage of `r` is `(r * pct + 99) / 100`; rounding down is plain integer division.
```

```stdin
10 25% 25%
1 25% 25%
3 50% 50%
4 1 0
```

```expected
replicas 10: maxSurge 3, maxUnavailable 2, pods <= 13, available >= 8
replicas 1: maxSurge 1, maxUnavailable 0, pods <= 2, available >= 1
replicas 3: maxSurge 2, maxUnavailable 1, pods <= 5, available >= 2
replicas 4: maxSurge 1, maxUnavailable 0, pods <= 5, available >= 4
```

```stdin
5 0 10%
3 0% 0
100 3% 0%
```

```expected hidden
replicas 5: invalid, maxSurge and maxUnavailable are both 0
replicas 3: invalid, maxSurge and maxUnavailable are both 0
replicas 100: maxSurge 3, maxUnavailable 0, pods <= 103, available >= 100
```
:::

:::exercise Rolling update simulator {hard}
Simulate the Deployment controller replacing pods tick by tick under `maxSurge` and `maxUnavailable`.

**Input:** one line `replicas R maxSurge S maxUnavailable U readyAfter K deadline D`, optionally followed by
the word `broken`. `S` and `U` are integers or percentages (rounded as in the previous exercise). At the start
the old ReplicaSet has `R` ready pods and the new one has none.

**Each tick** `t = 0, 1, 2, ...`:

1. **Readiness:** a new pod created at tick `c` is ready from tick `c + K` on (never, if `broken`).
2. **Scale up:** create `min(R + S - total, R - new)` new pods (if positive), where `total = old + new`.
3. **Scale down:** remove `min(old, available - (R - U))` old pods (if positive), where
   `available = old + readyNew` (pods created in step 2 are not ready).
4. If anything happened in steps 1-3 (a pod became ready, or pods were created or removed), print
   `t=T: new N (ready X), old O, available A, total P` with the values after the step.
5. If `new = R`, all of them ready, and `old = 0`: print `rollout complete at t=T` and stop.
6. If nothing has happened for `D` consecutive ticks (counting this one), print
   `rollout stuck at t=T: progress deadline exceeded` and stop.

If `S` and `U` both resolve to 0, print `invalid strategy` and stop.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    long replicas;
    std::cin >> word >> replicas;
    // read the rest and simulate
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

long resolve(const std::string& v, long replicas, bool roundUp) {
    if (v.back() != '%') return std::stol(v);
    long pct = std::stol(v.substr(0, v.size() - 1));
    return roundUp ? (replicas * pct + 99) / 100 : replicas * pct / 100;
}

int main() {
    std::string word, surgeText, unavailText, flag;
    long r, k, deadline;
    std::cin >> word >> r >> word >> surgeText >> word >> unavailText >> word >> k >> word >> deadline;
    bool broken = static_cast<bool>(std::cin >> flag) && flag == "broken";
    long s = resolve(surgeText, r, true), u = resolve(unavailText, r, false);
    if (s == 0 && u == 0) {
        std::cout << "invalid strategy\n";
        return 0;
    }
    long oldPods = r;
    std::vector<long> created;   // tick at which each new pod was created
    long readyNew = 0, idle = 0;
    for (long t = 0;; ++t) {
        long ready = 0;
        if (!broken)
            for (long c : created) ready += c + k <= t;
        bool changed = ready != readyNew;
        readyNew = ready;
        long newPods = static_cast<long>(created.size());
        long up = std::min(r + s - (oldPods + newPods), r - newPods);
        if (up > 0) {
            for (long i = 0; i < up; ++i) created.push_back(t);
            newPods += up;
            changed = true;
        }
        long down = std::min(oldPods, oldPods + readyNew - (r - u));
        if (down > 0) {
            oldPods -= down;
            changed = true;
        }
        if (changed) {
            idle = 0;
            std::cout << "t=" << t << ": new " << newPods << " (ready " << readyNew << "), old " << oldPods
                      << ", available " << oldPods + readyNew << ", total " << oldPods + newPods << '\n';
        } else {
            ++idle;
        }
        if (newPods == r && readyNew == r && oldPods == 0) {
            std::cout << "rollout complete at t=" << t << '\n';
            break;
        }
        if (idle >= deadline) {
            std::cout << "rollout stuck at t=" << t << ": progress deadline exceeded\n";
            break;
        }
    }
}
```

```hint
Store the creation tick of every new pod; then "ready at tick t" is simply `created + K <= t`, recomputed
each tick.
```

```hint
The scale-down formula can go negative (when availability is already at the minimum); only act when it is
positive.
```

```stdin
replicas 4 maxSurge 25% maxUnavailable 25% readyAfter 2 deadline 5
```

```expected
t=0: new 1 (ready 0), old 3, available 3, total 4
t=1: new 2 (ready 0), old 3, available 3, total 5
t=2: new 2 (ready 1), old 2, available 3, total 4
t=3: new 3 (ready 2), old 1, available 3, total 4
t=4: new 4 (ready 2), old 1, available 3, total 5
t=5: new 4 (ready 3), old 0, available 3, total 4
t=6: new 4 (ready 4), old 0, available 4, total 4
rollout complete at t=6
```

```stdin
replicas 3 maxSurge 1 maxUnavailable 0 readyAfter 1 deadline 3 broken
```

```expected
t=0: new 1 (ready 0), old 3, available 3, total 4
rollout stuck at t=3: progress deadline exceeded
```

```stdin
replicas 2 maxSurge 0 maxUnavailable 1 readyAfter 3 deadline 10
```

```expected hidden
t=0: new 0 (ready 0), old 1, available 1, total 1
t=1: new 1 (ready 0), old 1, available 1, total 2
t=4: new 1 (ready 1), old 0, available 1, total 1
t=5: new 2 (ready 1), old 0, available 1, total 2
t=8: new 2 (ready 2), old 0, available 2, total 2
rollout complete at t=8
```

```stdin
replicas 5 maxSurge 0% maxUnavailable 10% readyAfter 1 deadline 4
```

```expected hidden
invalid strategy
```
:::

:::exercise Cron schedule {hard}
Compute the next times a CronJob schedule fires.

**Input:** the first line is a schedule with five fields `MINUTE HOUR DAY_OF_MONTH MONTH DAY_OF_WEEK`.
Each field is a comma-separated list of items: `*`, `N`, `A-B`, `*/STEP`, `A-B/STEP` or `N/STEP` (from `N` to
the field's maximum). Ranges: minute 0-59, hour 0-23, day of month 1-31, month 1-12, day of week 0-6
(0 = Sunday). The second line is `from YYYY-MM-DD HH:MM COUNT`.

**Rules:** a time matches if the minute, hour and month match and the **day** matches, where (as in
standard cron) if **both** day fields are restricted (neither is exactly `*`) a day matches when **either**
field matches; otherwise both must match. Find the first `COUNT` matching minutes strictly **after** the
`from` time. Search at most 366 days ahead. An item out of range or malformed makes the schedule invalid.

**Output:** each time as `YYYY-MM-DD HH:MM DOW` (`DOW` as `Sun` ... `Sat`), then `no more runs within a year`
if fewer than `COUNT` were found; or `invalid schedule`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::cout << "invalid schedule\n";
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <vector>

std::optional<std::set<int>> parseField(const std::string& f, int lo, int hi) {
    std::set<int> out;
    std::istringstream in(f);
    auto num = [](const std::string& s) -> std::optional<int> {
        if (s.empty() || s.size() > 4 || s.find_first_not_of("0123456789") != std::string::npos) return std::nullopt;
        return std::stoi(s);
    };
    for (std::string item; std::getline(in, item, ',');) {
        int step = 1;
        auto slash = item.find('/');
        std::string range = item.substr(0, slash);
        if (slash != std::string::npos) {
            auto st = num(item.substr(slash + 1));
            if (!st || *st == 0) return std::nullopt;
            step = *st;
        }
        int a, b;
        if (range == "*") { a = lo; b = hi; }
        else if (auto dash = range.find('-'); dash != std::string::npos) {
            auto x = num(range.substr(0, dash)), y = num(range.substr(dash + 1));
            if (!x || !y || *x > *y) return std::nullopt;
            a = *x; b = *y;
        } else {
            auto x = num(range);
            if (!x) return std::nullopt;
            a = *x;
            b = slash != std::string::npos ? hi : *x;
        }
        if (a < lo || b > hi) return std::nullopt;
        for (int v = a; v <= b; v += step) out.insert(v);
    }
    if (out.empty()) return std::nullopt;
    return out;
}

bool leap(int y) { return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0; }
int daysIn(int y, int m) {
    static const int d[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    return m == 2 && leap(y) ? 29 : d[m - 1];
}
int dayOfWeek(int y, int m, int d) {   // Sakamoto's method, 0 = Sunday
    static const int t[] = {0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4};
    if (m < 3) y -= 1;
    return (y + y / 4 - y / 100 + y / 400 + t[m - 1] + d) % 7;
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::istringstream sch(line);
    std::vector<std::string> fields;
    for (std::string f; sch >> f;) fields.push_back(f);
    std::string word, date, time;
    int count = 0;
    std::cin >> word >> date >> time >> count;
    const int lo[] = {0, 0, 1, 1, 0}, hi[] = {59, 23, 31, 12, 6};
    std::vector<std::set<int>> sets;
    bool ok = fields.size() == 5;
    for (int i = 0; ok && i < 5; ++i) {
        auto s = parseField(fields[i], lo[i], hi[i]);
        if (!s) ok = false;
        else sets.push_back(*s);
    }
    if (!ok) {
        std::cout << "invalid schedule\n";
        return 0;
    }
    bool bothRestricted = fields[2] != "*" && fields[4] != "*";
    int y = std::stoi(date.substr(0, 4)), mo = std::stoi(date.substr(5, 2)), d = std::stoi(date.substr(8, 2));
    int h = std::stoi(time.substr(0, 2)), mi = std::stoi(time.substr(3, 2));
    const char* names[] = {"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"};
    int found = 0;
    for (long step = 0; step < 366L * 24 * 60 && found < count; ++step) {
        if (++mi == 60) {
            mi = 0;
            if (++h == 24) {
                h = 0;
                if (++d > daysIn(y, mo)) {
                    d = 1;
                    if (++mo == 13) { mo = 1; ++y; }
                }
            }
        }
        if (!sets[0].count(mi) || !sets[1].count(h) || !sets[3].count(mo)) continue;
        int dow = dayOfWeek(y, mo, d);
        bool domOk = sets[2].count(d) > 0, dowOk = sets[4].count(dow) > 0;
        if (bothRestricted ? !(domOk || dowOk) : !(domOk && dowOk)) continue;
        char buf[32];
        std::snprintf(buf, sizeof buf, "%04d-%02d-%02d %02d:%02d", y, mo, d, h, mi);
        std::cout << buf << ' ' << names[dow] << '\n';
        ++found;
    }
    if (found < count) std::cout << "no more runs within a year\n";
}
```

```hint
Parse each field into the `std::set<int>` of values it allows. Every item form reduces to a start, an end
and a step.
```

```hint
Then just walk forward one minute at a time (at most 527,040 steps) and test membership. You need the
number of days in each month (with leap years) and a day-of-week formula such as Sakamoto's.
```

```hint
The day-of-month / day-of-week rule is the classic trap: `0 0 13 * 5` fires on every 13th **and** every
Friday, not only on Friday the 13th.
```

```stdin
*/15 9-10 * * 1-5
from 2026-11-27 10:40 4
```

```expected
2026-11-27 10:45 Fri
2026-11-30 09:00 Mon
2026-11-30 09:15 Mon
2026-11-30 09:30 Mon
```

```stdin
0 0 13 * 1
from 2026-02-01 00:00 4
```

```expected
2026-02-02 00:00 Mon
2026-02-09 00:00 Mon
2026-02-13 00:00 Fri
2026-02-16 00:00 Mon
```

```stdin
30 2 29 2 *
from 2026-01-01 00:00 1
```

```expected hidden
no more runs within a year
```

```stdin
0 0 1,15 */3 *
from 2026-12-31 23:59 3
```

```expected hidden
2027-01-01 00:00 Fri
2027-01-15 00:00 Fri
2027-04-01 00:00 Thu
```

```stdin
61 * * * *
from 2026-01-01 00:00 1
```

```expected hidden
invalid schedule
```
:::
