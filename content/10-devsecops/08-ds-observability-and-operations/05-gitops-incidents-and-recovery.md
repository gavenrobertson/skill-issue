---
title: GitOps, Incidents and Recovery
summary: GitOps with Argo CD and Flux - desired state in Git, pull-based reconciliation, drift detection and self-healing; incident response roles and blameless postmortems; chaos engineering; and disaster recovery with backups, RPO and RTO.
---

## GitOps

Module 6 showed controllers reconciling the cluster towards the desired state stored in etcd. **GitOps**
moves the source of truth one step further out: the desired state of the whole system lives in **Git**, and
an agent in the cluster continuously reconciles the cluster towards it. The OpenGitOps principles:

1. **Declarative**: the system is described as data (manifests, Helm values, Kustomize overlays).
2. **Versioned and immutable**: that description lives in Git, so every change is a reviewed commit with an
   author, and rollback is `git revert`.
3. **Pulled automatically**: an agent in the cluster pulls the desired state; CI doesn't push into the
   cluster.
4. **Continuously reconciled**: the agent compares desired with live state and corrects differences.

**Argo CD** and **Flux** are the common agents. An Argo CD `Application` points at a path in a repository:

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata: {name: checkout, namespace: argocd}
spec:
  project: payments
  source:
    repoURL: https://git.example.com/platform/deploy.git
    targetRevision: main
    path: apps/checkout/overlays/prod
  destination: {server: https://kubernetes.default.svc, namespace: checkout}
  syncPolicy:
    automated: {prune: true, selfHeal: true}
  ignoreDifferences:
    - {group: apps, kind: Deployment, jsonPointers: [/spec/replicas]}   # the HPA owns replicas
```

Security benefits are significant. CI pipelines no longer hold cluster-admin credentials (a favourite target
of supply-chain attacks); the cluster only needs read access to the repository. Git history is an audit log
of every change. And protecting production becomes protecting the repository: branch protection, required
reviews, CODEOWNERS for sensitive paths, signed commits, and policy checks (module 7) on the rendered
manifests in CI. Secrets stay out of Git in plaintext (SOPS, Sealed Secrets or External Secrets references).

### Drift

**Drift** is any difference between Git and the cluster: someone ran `kubectl edit` during an incident, an
operator changed a field, a resource was deleted by hand. The agent computes a **diff** for every managed
resource:

- missing in the cluster: will be created;
- present in the cluster but no longer in Git, and owned by this application: a **prune** candidate;
- fields that differ: the resource is **OutOfSync**; with self-heal, the agent re-applies Git's version.

Comparison must ignore what the server legitimately owns (`status`, `metadata.uid`,
`metadata.resourceVersion`, defaulted fields) and what other controllers own (`spec.replicas` under an HPA),
or every application is permanently out of sync.

```cpp run
#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<std::string, std::string> desired = {{"spec.replicas", "3"}, {"spec.template.image", "server:1.4.2"}};
    std::map<std::string, std::string> live = {{"spec.replicas", "5"}, {"spec.template.image", "server:1.4.2-hotfix"},
                                               {"status.readyReplicas", "5"}};
    for (const auto& [field, want] : desired) {
        auto it = live.find(field);
        if (it == live.end()) std::cout << field << ": missing\n";
        else if (it->second != want) std::cout << field << ": live " << it->second << ", git " << want << '\n';
    }
}
```

```output
spec.replicas: live 5, git 3
spec.template.image: live server:1.4.2-hotfix, git server:1.4.2
```

(Is the replica difference drift, or the HPA doing its job? That is exactly what `ignoreDifferences` decides.)

> **Pitfall:** "Emergency" manual changes are the most common source of drift, and with self-heal enabled
> the agent quietly reverts your hotfix a few minutes later. In an incident, either pause auto-sync for that
> application on purpose, or make the fix through Git (a fast-tracked pull request), which also records it.

## Incident response

An **incident** is any unplanned disruption that needs a coordinated response. Practices that make
responses calmer and faster:

- **Severity levels** defined in advance by user impact (SEV1: widespread outage or data loss; SEV3: minor
  degradation), which decide who gets paged and how often to communicate.
- **Roles**: an **incident commander** coordinates and decides (and doesn't debug), an **operations lead**
  investigates and changes things, a **communications lead** updates stakeholders and the status page. Small
  teams combine roles, but someone must explicitly own coordination.
- **Mitigate first, diagnose later.** Roll back the deployment, fail over, turn off the feature flag, scale
  up: restore service, then find the root cause. GitOps makes rollback a revert.
- **A written timeline** as you go: what was observed, what was tried, when. It is the raw material for the
  postmortem, and memory is unreliable at 3 a.m.
- The key time measurements: **time to detect** (start to first alert), **time to acknowledge**, **time to
  mitigate** (start to user impact ending), **time to resolve**.

Afterwards, a **blameless postmortem** asks *how did our system (code, tooling, process) allow this?*, not
*who made the mistake?*. People make mistakes predictably; blame only teaches them to hide information. A
good postmortem has the impact (users, duration, error budget consumed), the timeline, contributing factors
(there is rarely a single root cause), what went well, and **action items with owners and dates**, which are
tracked to completion like any other work.

## Chaos engineering

Confidence that a system tolerates failure comes from watching it tolerate failure. Chaos engineering runs
**controlled experiments**:

1. Define the **steady state** with metrics (the SLIs from lesson 3).
2. **Hypothesise** that it holds during a specific failure: "killing one checkout pod doesn't change the
   error ratio", "losing a zone raises p99 latency by at most 50 ms".
3. **Inject** the failure (pod kill, CPU stress, network latency or loss, DNS failure, node drain, zone
   outage) with tools such as Chaos Mesh or LitmusChaos, starting small: one pod, in staging, during working
   hours.
4. **Abort automatically** if the steady state breaks beyond a limit, and roll back the fault.
5. Compare, learn, fix, widen the **blast radius** gradually.

**Game days** rehearse whole scenarios with the people involved, including the runbooks, the dashboards and
the paging path.

## Disaster recovery

Two numbers define recovery requirements:

- **RPO** (recovery point objective): how much data, measured in time, you can afford to lose. Backups every
  hour give an RPO of at most an hour (if the backups actually work).
- **RTO** (recovery time objective): how long recovery may take, from disaster to service restored.

For Kubernetes, back up **etcd** (snapshots, on self-managed control planes) and, more usefully per
application, resources and persistent volumes with a tool such as **Velero**. With GitOps, the manifests can
be re-applied from Git, so the hard part is **data**: databases need their own consistent backups or
replication. Rules that save companies:

- a backup you haven't restored is a hope, not a backup: run regular **restore drills** and time them
  against the RTO;
- keep backups **isolated and immutable** (another account, object lock), so ransomware or a compromised
  admin can't delete them along with production;
- encrypt backups and control access to them: they contain all your secrets;
- know which components need multi-zone or multi-region redundancy (low RTO) and which can be rebuilt.

:::quiz
An Argo CD application with `selfHeal: true` manages a Deployment. During an incident, an engineer runs
`kubectl set image` to deploy a hotfix. What happens next?

- [ ] Argo CD commits the new image to Git
- [x] Argo CD detects drift and reverts the Deployment to the image in Git
- [ ] Nothing, because manual changes take priority
- [ ] Argo CD deletes the Deployment

Git is the source of truth; self-heal re-applies it. Fix forward through Git, or deliberately pause syncing.
:::

:::quiz
Backups run every 4 hours and take 1 hour to restore. The database is lost 3.5 hours after the last good
backup, detected after 15 minutes. With RPO 1 h and RTO 2 h, which objectives are met?

- [ ] both
- [x] RTO only
- [ ] RPO only
- [ ] neither

3.5 hours of data are lost (RPO 1 h missed), and service is back after 1 h 15 min (RTO 2 h met). Backup
frequency, not restore speed, limits the RPO; meeting a 1 h RPO needs hourly backups or replication.
:::

:::exercise Incident metrics {easy}
Compute incident response metrics from a log of incident events.

**Input:** lines `ID T EVENT` with `T` in minutes and `EVENT` one of `start`, `detected`, `acknowledged`,
`mitigated`, `resolved` (in any order; each at most once per incident).

**Metrics:** time to detect = `detected - start`; time to acknowledge = `acknowledged - detected`; time to
mitigate = `mitigated - start`; time to resolve = `resolved - start`. A metric is `n/a` if an event it needs is
missing.

**Output:** per incident (sorted by ID): `ID: detect A, ack B, mitigate C, resolve D` (minutes, or `n/a`).
Then `mean: detect A, ack B, mitigate C, resolve D`, each the floor of the average over incidents that have
that metric (or `n/a`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string id, event;
    long t;
    while (std::cin >> id >> t >> event) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<std::string, std::map<std::string, long>> incidents;
    std::string id, event;
    long t;
    while (std::cin >> id >> t >> event) incidents[id][event] = t;
    const char* names[] = {"detect", "ack", "mitigate", "resolve"};
    const char* from[] = {"start", "detected", "start", "start"};
    const char* to[] = {"detected", "acknowledged", "mitigated", "resolved"};
    long sum[4] = {0, 0, 0, 0}, count[4] = {0, 0, 0, 0};
    for (auto& [name, ev] : incidents) {
        std::cout << name << ':';
        for (int i = 0; i < 4; ++i) {
            std::cout << (i ? ", " : " ") << names[i] << ' ';
            if (ev.count(from[i]) && ev.count(to[i])) {
                long v = ev[to[i]] - ev[from[i]];
                std::cout << v;
                sum[i] += v;
                ++count[i];
            } else {
                std::cout << "n/a";
            }
        }
        std::cout << '\n';
    }
    std::cout << "mean:";
    for (int i = 0; i < 4; ++i) {
        std::cout << (i ? ", " : " ") << names[i] << ' ';
        if (count[i]) std::cout << sum[i] / count[i];
        else std::cout << "n/a";
    }
    std::cout << '\n';
}
```

```hint
A `std::map<std::string, std::map<std::string, long>>` (incident, event, time) holds everything; each metric
is a pair of event names to subtract.
```

```stdin
INC-7 0 start
INC-7 12 detected
INC-7 15 acknowledged
INC-7 41 mitigated
INC-7 180 resolved
INC-3 100 start
INC-3 101 detected
INC-3 120 acknowledged
INC-3 130 mitigated
INC-3 135 resolved
```

```expected
INC-3: detect 1, ack 19, mitigate 30, resolve 35
INC-7: detect 12, ack 3, mitigate 41, resolve 180
mean: detect 6, ack 11, mitigate 35, resolve 107
```

```stdin
B 50 detected
B 40 start
A 0 start
A 30 mitigated
```

```expected hidden
A: detect n/a, ack n/a, mitigate 30, resolve n/a
B: detect 10, ack n/a, mitigate n/a, resolve n/a
mean: detect 10, ack n/a, mitigate 30, resolve n/a
```
:::

:::exercise Backups versus RPO and RTO {easy}
Check whether a backup schedule and restore process meet the recovery objectives for a series of incidents.

**Input:** `objectives rpo R rto T detect D restore S` (minutes: the objectives, the time to detect a
disaster, and the time a restore takes), then `backup TIME ok|failed` lines and `incident TIME` lines (times in
minutes, in any order).

**For each incident** (in input order): the last **successful** backup at or before the incident is used.
Data loss = incident time - that backup's time. Downtime = `D + S`.

**Output:** per incident, either `incident at I: no usable backup (data lost)`, or
`incident at I: restore from B, data loss L min (rpo met|MISSED), downtime W min (rto met|MISSED)`; an
objective is met when the value is `<=` it.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string word, status;
    long rpo = 0, rto = 0, detect = 0, restore = 0;
    std::vector<long> goodBackups, incidents;
    while (std::cin >> word) {
        if (word == "objectives") std::cin >> word >> rpo >> word >> rto >> word >> detect >> word >> restore;
        else if (word == "backup") {
            long t;
            std::cin >> t >> status;
            if (status == "ok") goodBackups.push_back(t);
        } else if (word == "incident") {
            long t;
            std::cin >> t;
            incidents.push_back(t);
        }
    }
    for (long i : incidents) {
        long best = -1;
        for (long b : goodBackups)
            if (b <= i && b > best) best = b;
        std::cout << "incident at " << i << ": ";
        if (best < 0) { std::cout << "no usable backup (data lost)\n"; continue; }
        long loss = i - best, down = detect + restore;
        std::cout << "restore from " << best << ", data loss " << loss << " min (rpo " << (loss <= rpo ? "met" : "MISSED")
                  << "), downtime " << down << " min (rto " << (down <= rto ? "met" : "MISSED") << ")\n";
    }
}
```

```hint
Collect only the successful backups, then for each incident pick the latest one that is not after it.
```

```stdin
objectives rpo 60 rto 120 detect 15 restore 60
backup 0 ok
backup 60 ok
backup 120 failed
backup 180 ok
incident 170
incident 100
incident 185
```

```expected
incident at 170: restore from 60, data loss 110 min (rpo MISSED), downtime 75 min (rto met)
incident at 100: restore from 60, data loss 40 min (rpo met), downtime 75 min (rto met)
incident at 185: restore from 180, data loss 5 min (rpo met), downtime 75 min (rto met)
```

```stdin
objectives rpo 0 rto 10 detect 5 restore 6
backup 10 failed
backup 20 ok
incident 5
incident 20
```

```expected hidden
incident at 5: no usable backup (data lost)
incident at 20: restore from 20, data loss 0 min (rpo met), downtime 11 min (rto MISSED)
```
:::

:::exercise GitOps drift detector {medium}
Compare desired state from Git with live cluster state, the way Argo CD's diff does.

**Input:** a line `desired`, then resource lines; a line `live`, then resource lines; optionally a line
`ignore` followed by `KIND FIELD` lines. A resource line is `KIND NS/NAME FIELD=VALUE ...` with dotted field
paths (`spec.replicas=3`, `metadata.labels.app=web`).

**Rules:**

- Fields owned by the server are never compared: those starting with `status.`, and those starting with
  `metadata.` except `metadata.labels.` and `metadata.annotations.`. Ignored `KIND FIELD` pairs are never
  compared either.
- A resource only in `desired`: `missing (will be created)`.
- A resource only in `live`: if it has `metadata.labels.managed-by=gitops`, it is `extra (will be pruned)`;
  otherwise it isn't managed and is not reported.
- A resource in both: `Synced` if no compared field differs; otherwise `OutOfSync` with one line per field
  (sorted by field): `  - F: live X, want Y`, `  - F: missing in live, want Y`, or
  `  - F: not in git, live X`.

**Output:** resources sorted by `KIND`, then `NS/NAME`: `KIND NS/NAME: STATUS` followed by any field lines.
Then `app: Synced` or `app: OutOfSync (N of M resources)`, where `M` counts all reported resources and `N`
those that are not `Synced`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "app: Synced\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <utility>

using Fields = std::map<std::string, std::string>;
using Key = std::pair<std::string, std::string>;   // kind, ns/name

bool serverOwned(const std::string& f) {
    if (f.rfind("status.", 0) == 0) return true;
    if (f.rfind("metadata.", 0) == 0)
        return f.rfind("metadata.labels.", 0) != 0 && f.rfind("metadata.annotations.", 0) != 0;
    return false;
}

int main() {
    std::map<Key, Fields> desired, live;
    std::set<std::pair<std::string, std::string>> ignored;
    std::string line, section;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, name;
        if (!(in >> kind)) continue;
        if (kind == "desired" || kind == "live" || kind == "ignore") { section = kind; continue; }
        in >> name;
        if (section == "ignore") { ignored.insert({kind, name}); continue; }
        Fields f;
        for (std::string kv; in >> kv;) f[kv.substr(0, kv.find('='))] = kv.substr(kv.find('=') + 1);
        (section == "desired" ? desired : live)[{kind, name}] = f;
    }
    std::set<Key> keys;
    for (const auto& [k, f] : desired) keys.insert(k);
    for (const auto& [k, f] : live) keys.insert(k);
    int total = 0, differ = 0;
    for (const Key& k : keys) {
        bool inD = desired.count(k), inL = live.count(k);
        std::string head = k.first + " " + k.second + ": ";
        if (inD && !inL) {
            std::cout << head << "missing (will be created)\n";
            ++total; ++differ;
            continue;
        }
        if (!inD) {
            auto it = live[k].find("metadata.labels.managed-by");
            if (it != live[k].end() && it->second == "gitops") {
                std::cout << head << "extra (will be pruned)\n";
                ++total; ++differ;
            }
            continue;
        }
        const Fields& d = desired[k];
        const Fields& l = live[k];
        std::set<std::string> fields;
        for (const auto& [f, v] : d) fields.insert(f);
        for (const auto& [f, v] : l) fields.insert(f);
        std::string diffs;
        for (const auto& f : fields) {
            if (serverOwned(f) || ignored.count({k.first, f})) continue;
            auto di = d.find(f);
            auto li = l.find(f);
            if (di != d.end() && li == l.end()) diffs += "  - " + f + ": missing in live, want " + di->second + "\n";
            else if (di == d.end()) diffs += "  - " + f + ": not in git, live " + li->second + "\n";
            else if (di->second != li->second) diffs += "  - " + f + ": live " + li->second + ", want " + di->second + "\n";
        }
        ++total;
        if (diffs.empty()) std::cout << head << "Synced\n";
        else { ++differ; std::cout << head << "OutOfSync\n" << diffs; }
    }
    if (differ == 0) std::cout << "app: Synced\n";
    else std::cout << "app: OutOfSync (" << differ << " of " << total << " resources)\n";
}
```

```hint
Key resources by `(kind, ns/name)` in a `std::map` so the output order comes for free. For a resource in both
states, walk the union of their field names.
```

```stdin
desired
Deployment checkout/web spec.replicas=3 spec.template.image=registry.example.com/web:1.4.2 metadata.labels.managed-by=gitops
Service checkout/web spec.port=80 metadata.labels.managed-by=gitops
ConfigMap checkout/web-config data.LOG_LEVEL=info metadata.labels.managed-by=gitops
live
Deployment checkout/web spec.replicas=7 spec.template.image=registry.example.com/web:1.4.2-hotfix metadata.labels.managed-by=gitops metadata.uid=4f1c status.readyReplicas=7
Service checkout/web spec.port=80 metadata.labels.managed-by=gitops metadata.resourceVersion=991
ConfigMap checkout/old-config data.LOG_LEVEL=debug metadata.labels.managed-by=gitops
Secret checkout/manual data.token=fake-value
ignore
Deployment spec.replicas
```

```expected
ConfigMap checkout/old-config: extra (will be pruned)
ConfigMap checkout/web-config: missing (will be created)
Deployment checkout/web: OutOfSync
  - spec.template.image: live registry.example.com/web:1.4.2-hotfix, want registry.example.com/web:1.4.2
Service checkout/web: Synced
app: OutOfSync (3 of 4 resources)
```

```stdin
desired
Role a/r rules.0.verbs=get
live
Role a/r rules.0.verbs=get metadata.annotations.note=edited-by-hand metadata.creationTimestamp=2026-11-30
```

```expected hidden
Role a/r: OutOfSync
  - metadata.annotations.note: not in git, live edited-by-hand
app: OutOfSync (1 of 1 resources)
```
:::
