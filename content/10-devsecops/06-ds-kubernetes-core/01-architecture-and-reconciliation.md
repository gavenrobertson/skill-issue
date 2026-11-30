---
title: Architecture and Reconciliation
summary: The control plane and node components and what each one does, declarative desired state, controllers as level-triggered reconciliation loops, watches, resource versions and optimistic concurrency, and owner references.
---

Kubernetes is often described as a container orchestrator, but a more useful description is: **a database
of desired state, plus a crowd of independent programs that each work to make reality match one part of
it.** Once you see it that way, almost every Kubernetes behaviour (self-healing, rolling updates, scaling,
even most outages) becomes predictable.

## The components

```text
            kubectl / CI / controllers
                      |
                      v  HTTPS (authn, authz, admission)
   +------------------------------------------+
   |              kube-apiserver               | <---- watches ---- scheduler, controller-manager
   +------------------------------------------+
                      |
                      v
                    etcd  (the only stateful component)
                      ^
                      | watches its own node's pods
          kubelet + container runtime + kube-proxy    (on every node)
```

| Component | Runs on | Job |
| --- | --- | --- |
| **kube-apiserver** | control plane | the only component that talks to etcd; validates requests, authenticates and authorises them, runs admission control, serves reads and **watches** |
| **etcd** | control plane | a consistent, replicated key-value store (Raft) holding every object |
| **kube-scheduler** | control plane | watches for pods without a node and picks one (`spec.nodeName`) |
| **kube-controller-manager** | control plane | runs the built-in controllers: Deployment, ReplicaSet, Job, endpoints, node lifecycle, service accounts, ... |
| **kubelet** | every node | watches pods assigned to its node and makes them run (via the CRI runtime), runs probes, reports status |
| **kube-proxy** | every node | programs iptables/IPVS/nftables rules so Service virtual IPs reach pod IPs (some CNI plugins replace it, e.g. with eBPF) |
| **CNI plugin** | every node | gives each pod an IP address and connects pod networks |

Notice what is missing: **no component tells another what to do.** The scheduler doesn't call the kubelet.
It writes `nodeName` into the pod object; the kubelet on that node sees the change through its watch and
acts. Every component communicates only by reading and writing objects through the API server.

> **Note:** This is why etcd and the API server are the crown jewels of a cluster. Anyone who can write to
> etcd directly bypasses all authentication, authorisation and admission control; anyone who can read it
> reads every Secret. Module 7 comes back to this.

## Declarative desired state

You don't tell Kubernetes "start three containers". You submit an object describing **what should be
true**:

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 3
  selector:
    matchLabels: {app: web}
  template:
    metadata:
      labels: {app: web}
    spec:
      containers:
        - name: server
          image: registry.example.com/team/server:1.4.2
```

Every object has a `spec` (desired state, written by you) and a `status` (observed state, written by
controllers). The system's job is to drive `status` towards `spec` and keep it there, forever.

## Controllers: the reconciliation loop

A controller is a loop:

```text
loop:
    desired  = read the spec of the objects I own
    observed = read the current state of the world
    diff     = compare(desired, observed)
    act to reduce diff (create, delete, update objects)
```

The crucial design choice is that controllers are **level-triggered**, not edge-triggered. They don't
react to "a pod was deleted" (an edge); they look at "there are 2 pods and there should be 3" (a level),
whatever caused it. A missed event, a crashed controller, a manual `kubectl delete`, a node that vanished:
the next reconciliation sees the same gap and fixes it. Edge-triggered systems must never miss an event;
level-triggered systems only need to run again eventually.

```cpp run
#include <iostream>
#include <string>
#include <vector>

int main() {
    const int desired = 3;
    std::vector<std::string> pods = {"web-1"};
    int next = 2;
    // Three reconciliations, with "the world" interfering in between.
    for (int round = 1; round <= 3; ++round) {
        int diff = desired - static_cast<int>(pods.size());
        std::cout << "round " << round << ": observed " << pods.size() << ", desired " << desired;
        if (diff > 0) {
            std::cout << " -> create " << diff;
            for (int i = 0; i < diff; ++i) pods.push_back("web-" + std::to_string(next++));
        } else if (diff < 0) {
            std::cout << " -> delete " << -diff;
            pods.resize(desired);
        } else {
            std::cout << " -> nothing to do";
        }
        std::cout << '\n';
        if (round == 1) pods.erase(pods.begin());           // a node died, taking web-1 with it
        if (round == 2) pods.push_back("web-manual");       // someone created a pod by hand with the same labels
    }
}
```

```output
round 1: observed 1, desired 3 -> create 2
round 2: observed 2, desired 3 -> create 1
round 3: observed 4, desired 3 -> delete 1
```

The controller never knew *why* the count changed. It didn't need to.

### Watches and informers

Polling the API server for every object would crush it, so controllers **watch**: they list the objects
once, then receive a stream of `ADDED`, `MODIFIED` and `DELETED` events. Client libraries wrap this in an
**informer** that keeps a local cache and a work queue of object keys to reconcile. Two consequences:

- A controller's view is a **cache**, slightly behind etcd. It must tolerate acting on stale data (and the
  API server protects it, below).
- Work is keyed by object name, and several events for the same object collapse into one reconcile. Your
  reconcile function must therefore compute everything from the current state, never from the event.

## Resource versions and optimistic concurrency

Many writers touch the same objects: you with `kubectl`, several controllers, admission webhooks. Kubernetes
doesn't lock. Every object carries `metadata.resourceVersion`, which changes on every write (it comes from
etcd's global revision counter). An update must send the version it read; if the object changed in the
meantime, the API server rejects the update with **409 Conflict**, and the client re-reads and retries:

```text
controller A reads  web (resourceVersion 1041)
controller B reads  web (resourceVersion 1041)
controller A writes web with 1041 -> OK, now 1042
controller B writes web with 1041 -> 409 Conflict: re-read, recompute, retry
```

This **optimistic concurrency** means no writer silently overwrites another's change (the "lost update"
problem). `kubectl apply` with server-side apply goes further and tracks which manager owns which field.

## Owner references and garbage collection

A Deployment owns ReplicaSets, which own Pods. Each owned object has `metadata.ownerReferences` pointing at
its owner, and a controller only manages objects it owns (or orphans matching its selector, which it
**adopts**). When an owner is deleted, the **garbage collector** deletes its dependents (cascading
deletion), in the background or the foreground; `--cascade=orphan` leaves them behind.

:::quiz
The ReplicaSet controller crashes for five minutes. During that time a node fails and two of its pods
disappear. What happens when the controller comes back?

- [ ] Nothing: it missed the deletion events
- [x] It lists the current pods, sees fewer than desired, and creates replacements
- [ ] The kubelet recreates the pods on another node
- [ ] etcd replays the missed events to it in order

Controllers are level-triggered: they compare current state with desired state, so a missed event costs
only time. Kubelets never move pods between nodes; a pod is bound to one node for its whole life.
:::

:::quiz
Two controllers read the same Deployment at `resourceVersion` 500 and both try to update it. What happens?

- [ ] The second update overwrites the first (last write wins)
- [ ] Both fail with 409 Conflict
- [x] The first succeeds; the second gets 409 Conflict and must re-read and retry
- [ ] The API server merges both changes automatically

Updates are conditional on the resource version the writer read. The first write changes the version, so
the second write's precondition fails.
:::

:::exercise Optimistic concurrency {easy}
Implement the API server's resource-version checks for a tiny object store.

**Input:** commands, one per line:

- `create NAME VALUE`
- `get NAME`
- `update NAME RV VALUE`: succeeds only if `RV` equals the object's current resource version
- `delete NAME RV`: same precondition

There is one **global revision counter**, starting at 0; every successful create, update or delete
increments it, and a created or updated object's resource version becomes the new counter value.

**Output:**

- create: `created NAME rv=R`, or `error: NAME already exists`
- get: `NAME rv=R value=VALUE`, or `error: NAME not found`
- update: `updated NAME rv=R`; delete: `deleted NAME`
- both: `error: NAME not found`, or `conflict: NAME is at rv=CUR, request had rv=RV`

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <utility>

int main() {
    std::map<std::string, std::pair<long, std::string>> store;   // name -> (rv, value)
    long revision = 0;
    std::string cmd, name, value;
    while (std::cin >> cmd >> name) {
        auto it = store.find(name);
        if (cmd == "create") {
            std::cin >> value;
            if (it != store.end()) { std::cout << "error: " << name << " already exists\n"; continue; }
            store[name] = {++revision, value};
            std::cout << "created " << name << " rv=" << revision << '\n';
        } else if (cmd == "get") {
            if (it == store.end()) std::cout << "error: " << name << " not found\n";
            else std::cout << name << " rv=" << it->second.first << " value=" << it->second.second << '\n';
        } else if (cmd == "update" || cmd == "delete") {
            long rv;
            std::cin >> rv;
            if (cmd == "update") std::cin >> value;
            if (it == store.end()) { std::cout << "error: " << name << " not found\n"; continue; }
            if (it->second.first != rv) {
                std::cout << "conflict: " << name << " is at rv=" << it->second.first << ", request had rv=" << rv << '\n';
                continue;
            }
            ++revision;
            if (cmd == "update") {
                it->second = {revision, value};
                std::cout << "updated " << name << " rv=" << revision << '\n';
            } else {
                store.erase(it);
                std::cout << "deleted " << name << '\n';
            }
        }
    }
}
```

```hint
Store `(resourceVersion, value)` per name, and keep the global counter separately. Remember to read the
remaining arguments of an `update` or `delete` even when you are about to report an error.
```

```stdin
create web-config v1
get web-config
update web-config 1 v2
update web-config 1 v3
create db-config a
get web-config
delete web-config 2
get web-config
```

```expected
created web-config rv=1
web-config rv=1 value=v1
updated web-config rv=2
conflict: web-config is at rv=2, request had rv=1
created db-config rv=3
web-config rv=2 value=v2
deleted web-config
error: web-config not found
```

```stdin
update ghost 1 x
create a 1
create a 2
delete a 5
delete a 1
create a 3
get a
```

```expected hidden
error: ghost not found
created a rv=1
error: a already exists
conflict: a is at rv=1, request had rv=5
deleted a
created a rv=3
a rv=3 value=3
```
:::

:::exercise ReplicaSet reconciler {medium}
Implement the core of the ReplicaSet controller: adopt orphans, then create or delete pods to match the
desired count.

**Input:** the first line is `replicaset NAME REPLICAS SELECTOR`, where `SELECTOR` is `k=v,k=v,...`
(a pod matches if it has every one of those labels with those values). Then pods:
`pod NAME OWNER PHASE READY CREATED LABELS` (`OWNER` is a ReplicaSet name or `-` for none; `PHASE` is
`Pending`, `Running`, `Succeeded` or `Failed`; `READY` is `ready` or `notready`; `CREATED` an integer;
`LABELS` like the selector). Then commands:

- `reconcile`
- `scale N`: set the desired replica count
- `set NAME PHASE READY`: the kubelet reports a pod's new status
- `kill NAME`: the pod disappears (e.g. its node was lost)

**Reconcile:**

1. **Adopt** every orphan pod (owner `-`) whose labels match the selector, in name order:
   `adopt NAME`. Pods owned by another ReplicaSet are never touched.
2. **Active** pods are owned pods whose phase is not `Succeeded` or `Failed`.
3. If there are fewer active pods than desired, create the missing ones: name them `RSNAME-1`,
   `RSNAME-2`, ... using the next number not used before (numbers are never reused), each `Pending`,
   `notready`, created at time `T` = one more than the largest `CREATED` seen so far, with exactly the
   selector's labels: `create NAME`.
4. If there are more, delete the surplus in this preference order: `Pending` before `Running`; then
   `notready` before `ready`; then **newer** (larger `CREATED`) first; then name: `delete NAME`.
5. If the count is already right: `in sync (N active)`.

**Output:** the reconcile lines, and at the end `final: NAME(PHASE,READY) ...` for every pod owned by the
ReplicaSet, sorted by name.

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
#include <tuple>
#include <vector>

using Labels = std::map<std::string, std::string>;

Labels parseLabels(const std::string& s) {
    Labels out;
    std::istringstream in(s);
    for (std::string kv; std::getline(in, kv, ',');) {
        auto eq = kv.find('=');
        if (eq != std::string::npos) out[kv.substr(0, eq)] = kv.substr(eq + 1);
    }
    return out;
}

struct Pod {
    std::string owner, phase, ready;
    long created;
    Labels labels;
};

int main() {
    std::string line, word, rsName, selText;
    long replicas = 0;
    std::getline(std::cin, line);
    std::istringstream(line) >> word >> rsName >> replicas >> selText;
    Labels selector = parseLabels(selText);
    std::map<std::string, Pod> pods;
    long maxCreated = 0, nextNum = 1;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "pod") {
            std::string name, labels;
            Pod p;
            in >> name >> p.owner >> p.phase >> p.ready >> p.created >> labels;
            p.labels = parseLabels(labels);
            pods[name] = p;
            maxCreated = std::max(maxCreated, p.created);
        } else if (cmd == "scale") {
            in >> replicas;
        } else if (cmd == "set") {
            std::string name;
            in >> name;
            in >> pods[name].phase >> pods[name].ready;
        } else if (cmd == "kill") {
            std::string name;
            in >> name;
            pods.erase(name);
        } else if (cmd == "reconcile") {
            for (auto& [name, p] : pods) {
                if (p.owner != "-") continue;
                bool match = true;
                for (const auto& [k, v] : selector) {
                    auto it = p.labels.find(k);
                    match = match && it != p.labels.end() && it->second == v;
                }
                if (match) { p.owner = rsName; std::cout << "adopt " << name << '\n'; }
            }
            std::vector<std::string> active;
            for (const auto& [name, p] : pods)
                if (p.owner == rsName && p.phase != "Succeeded" && p.phase != "Failed") active.push_back(name);
            long diff = replicas - static_cast<long>(active.size());
            if (diff > 0) {
                for (long i = 0; i < diff; ++i) {
                    std::string name;
                    do name = rsName + "-" + std::to_string(nextNum++);
                    while (pods.count(name));
                    pods[name] = Pod{rsName, "Pending", "notready", ++maxCreated, selector};
                    std::cout << "create " << name << '\n';
                }
            } else if (diff < 0) {
                std::sort(active.begin(), active.end(), [&](const std::string& a, const std::string& b) {
                    const Pod& x = pods[a];
                    const Pod& y = pods[b];
                    auto key = [](const Pod& p, const std::string& n) {
                        return std::make_tuple(p.phase == "Pending" ? 0 : 1, p.ready == "notready" ? 0 : 1, -p.created, n);
                    };
                    return key(x, a) < key(y, b);
                });
                for (long i = 0; i < -diff; ++i) {
                    std::cout << "delete " << active[i] << '\n';
                    pods.erase(active[i]);
                }
            } else {
                std::cout << "in sync (" << active.size() << " active)\n";
            }
        }
    }
    std::cout << "final:";
    for (const auto& [name, p] : pods)
        if (p.owner == rsName) std::cout << ' ' << name << '(' << p.phase << ',' << p.ready << ')';
    std::cout << '\n';
}
```

```hint
The deletion order is a sort with a composite key. A `std::tuple` compares lexicographically, so
`(isPending ? 0 : 1, notReady ? 0 : 1, -created, name)` sorts exactly in the preference order.
```

```hint
Failed and Succeeded pods stay owned (they show up in `final`) but don't count as active, so a failed pod
causes a replacement to be created.
```

```stdin
replicaset web 3 app=web,tier=fe
pod web-a web Running ready 10 app=web,tier=fe
pod web-b web Running notready 12 app=web,tier=fe
pod stray - Running ready 5 app=web,tier=fe
pod other-1 api Running ready 6 app=web,tier=fe
pod lonely - Running ready 7 app=web
reconcile
reconcile
set web-a Failed notready
reconcile
scale 1
reconcile
```

```expected
adopt stray
in sync (3 active)
in sync (3 active)
create web-1
delete web-1
delete web-b
final: stray(Running,ready) web-a(Failed,notready)
```

```stdin
replicaset db 2 app=db
reconcile
kill db-1
reconcile
set db-2 Running ready
set db-3 Running ready
scale 0
reconcile
reconcile
```

```expected hidden
create db-1
create db-2
create db-3
delete db-3
delete db-2
in sync (0 active)
final:
```
:::
