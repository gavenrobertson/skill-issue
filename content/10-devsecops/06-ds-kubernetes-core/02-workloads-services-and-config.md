---
title: Workloads, Services and Configuration
summary: Pods and why containers share them, Deployments managing ReplicaSets through the pod-template hash, labels and equality- and set-based selectors, Services, DNS and EndpointSlices, and ConfigMaps and Secrets - including what Secrets do not protect.
---

## Pods

The smallest thing Kubernetes schedules is a **Pod**: one or more containers that always run together on
the same node and share a network namespace (one IP, one `localhost`), IPC and, optionally, volumes. You
almost never put two *services* in one pod; you put a service and its **helpers** there:

- **init containers** run to completion, in order, before the main containers start (wait for a
  database, run migrations, render configuration);
- **sidecars** run alongside the main container for its whole life (a log shipper, a service-mesh proxy).
  Since Kubernetes 1.29 they are declared as init containers with `restartPolicy: Always`, so they start
  first and stop last.

A pod is **mortal**. It is bound to one node for life; when the node dies or the pod is deleted, it's gone,
and a controller creates a *new* pod with a new name and a new IP. That is why nothing should ever address a
pod directly, and why every long-lived workload is managed by a controller.

## Deployments and ReplicaSets

A **ReplicaSet** keeps N identical pods running (the reconciler from lesson 1). A **Deployment** manages
ReplicaSets to give you **rollouts**: when you change the pod template (a new image, a new environment
variable), the Deployment creates a *new* ReplicaSet for the new template and gradually scales it up while
scaling the old one down (lesson 5 has the arithmetic). Rolling back means scaling an old ReplicaSet back up.

The Deployment tells templates apart with the **pod-template hash**: a hash of the pod template, added as
the label `pod-template-hash` to the ReplicaSet and its pods, so that each ReplicaSet selects only its own
pods.

```cpp run
#include <cstdint>
#include <iostream>
#include <string>

// FNV-1a, 32 bit: Kubernetes hashes the pod template with FNV-32a and encodes the result.
std::uint32_t fnv32a(const std::string& s) {
    std::uint32_t h = 2166136261u;
    for (unsigned char c : s) { h ^= c; h *= 16777619u; }
    return h;
}

int main() {
    std::string v1 = "containers: [server image=registry.example.com/team/server:1.4.2]";
    std::string v2 = "containers: [server image=registry.example.com/team/server:1.4.3]";
    std::cout << "web-" << std::hex << fnv32a(v1) << " owns pods of template v1\n";
    std::cout << "web-" << std::hex << fnv32a(v2) << " owns pods of template v2\n";
    std::cout << "same template again -> " << (fnv32a(v1) == fnv32a(v1) ? "same ReplicaSet" : "new ReplicaSet") << '\n';
}
```

```output
web-91b8f76f owns pods of template v1
web-95bb3c52 owns pods of template v2
same template again -> same ReplicaSet
```

Changing `replicas` doesn't change the template, so scaling never triggers a rollout; changing an
annotation on the **template** does (this is how `kubectl rollout restart` works).

## Labels and selectors

**Labels** are key/value pairs on any object (`app=web`, `tier=frontend`, `env=prod`). **Selectors** query
them, and they are how almost everything in Kubernetes finds everything else: ReplicaSets find their pods,
Services find their backends, NetworkPolicies find the pods they protect.

There are two kinds of requirement:

| Syntax | Kind | Matches when |
| --- | --- | --- |
| `env=prod` or `env==prod` | equality | the label exists with that value |
| `env!=prod` | equality | the label is **missing** or has another value |
| `env in (prod,staging)` | set | the label exists with one of the values |
| `env notin (dev,test)` | set | the label is **missing** or has none of the values |
| `canary` | set | the label exists (any value) |
| `!canary` | set | the label does not exist |

A selector is a comma-separated list of requirements, all of which must hold (there is no OR). In YAML,
`matchLabels` holds equality requirements and `matchExpressions` holds set-based ones:

```yaml
selector:
  matchLabels: {app: web}
  matchExpressions:
    - {key: env, operator: In, values: [prod, staging]}
    - {key: canary, operator: DoesNotExist}
```

```bash
kubectl get pods -l 'app=web,env in (prod,staging),!canary'
```

> **Pitfall:** An **empty** selector matches **everything** in Kubernetes APIs (for example a
> NetworkPolicy with `podSelector: {}` applies to every pod in its namespace). And `!=` / `notin` match
> pods that don't have the label at all, which surprises people who expected them to only filter labelled
> pods.

## Services

A **Service** gives a set of pods a stable name and virtual IP:

```yaml
apiVersion: v1
kind: Service
metadata: {name: web}
spec:
  selector: {app: web}
  ports:
    - port: 80          # what clients connect to
      targetPort: http  # a named container port, or a number
```

The endpoints controller continuously finds pods matching the selector and writes their IPs into
**EndpointSlices**, listing **ready** pods as serving endpoints and not-ready ones separately. kube-proxy (or
the CNI's replacement) on every node watches them and programs the data path. Cluster DNS resolves
`web.<namespace>.svc.cluster.local` to the Service's IP.

| Type | Reachable from |
| --- | --- |
| `ClusterIP` (default) | inside the cluster only |
| `NodePort` | every node's IP on a high port |
| `LoadBalancer` | an external load balancer the cloud provider creates |
| headless (`clusterIP: None`) | DNS returns the pod IPs directly; used by StatefulSets |

Named target ports (`targetPort: http`) let different pods use different port numbers behind one Service,
which helps during migrations.

For HTTP routing by host and path from outside, use an **Ingress** or the newer **Gateway API**.

## ConfigMaps and Secrets

Configuration lives in **ConfigMaps** (non-sensitive) and **Secrets** (sensitive), consumed as
environment variables or as files in a mounted volume:

```yaml
env:
  - name: LOG_LEVEL
    valueFrom: {configMapKeyRef: {name: web-config, key: log_level}}
  - name: DB_PASSWORD
    valueFrom: {secretKeyRef: {name: web-db, key: password}}
volumeMounts:
  - {name: tls, mountPath: /etc/tls, readOnly: true}
```

Differences that bite:

- Environment variables are read **once** at container start; updating the ConfigMap does nothing until the
  pod restarts. Mounted files are updated in place (after a delay), so a service can reload them, which is
  how certificate rotation without restarts works. (Files mounted with `subPath` are **not** updated.)
- A Secret's `data` is **base64-encoded, not encrypted**. Anyone who can `get` the Secret, or read etcd
  without encryption at rest, reads the value. Protecting Secrets is RBAC plus encryption at rest plus,
  often, an external secret store (module 7).
- Marking a ConfigMap or Secret `immutable: true` protects against accidental changes and reduces load on
  the API server; you roll out a new one under a new name instead.

:::quiz
Which pods does the selector `env notin (dev),tier=api` match?

- [x] a pod with `tier=api` and no `env` label
- [x] a pod with `tier=api,env=prod`
- [ ] a pod with `tier=api,env=dev`
- [ ] a pod with `env=prod` and no `tier` label

`notin` matches when the label is missing or has a value outside the set, and every requirement must hold,
so `tier=api` is mandatory.
:::

:::quiz
You change the `LOG_LEVEL` key of a ConfigMap that a running pod consumes through `env`. What happens?

- [ ] The container's environment changes immediately
- [ ] The kubelet restarts the container
- [x] Nothing, until the pod is recreated
- [ ] The Deployment starts a rollout

Environment variables are fixed when the process starts. Changing a ConfigMap doesn't change the pod
template either, so no rollout happens; tools such as Kustomize's ConfigMap generator add a content hash to
the name precisely so that a change *does* change the template.
:::

:::exercise Label selector matcher {medium}
Parse Kubernetes label selectors with equality- and set-based requirements and match them against pods.

**Input:** first, pod lines `pod NAME LABELS` where `LABELS` is `k=v,k=v,...` or `-` for no labels. Then
query lines `select SELECTOR`, where `SELECTOR` is the rest of the line.

**Selector syntax:** requirements separated by commas that are **not** inside parentheses; spaces around
tokens are ignored. Each requirement is one of: `k=v`, `k==v`, `k!=v`, `k in (v1,v2,...)`,
`k notin (v1,...)`, `k` (exists), `!k` (does not exist). Matching follows the table in the lesson. An empty
selector matches every pod. Anything else (an empty requirement, an empty key, unbalanced parentheses, a set
operator without a parenthesised list) makes the whole selector invalid.

**Output:** for each query, `SELECTOR -> NAMES` listing the matching pods in input order separated by
spaces, `SELECTOR -> (none)` if no pod matches, or `SELECTOR -> invalid`.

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
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

using Labels = std::map<std::string, std::string>;

std::string trim(const std::string& s) {
    auto b = s.find_first_not_of(' ');
    if (b == std::string::npos) return "";
    return s.substr(b, s.find_last_not_of(' ') - b + 1);
}

struct Req {
    std::string key, op;   // op: = != in notin exists !exists
    std::set<std::string> values;
};

std::optional<std::vector<Req>> parse(const std::string& sel) {
    std::vector<Req> reqs;
    if (trim(sel).empty()) return reqs;
    std::vector<std::string> parts;
    std::string cur;
    int depth = 0;
    for (char c : sel) {
        if (c == '(') ++depth;
        if (c == ')' && --depth < 0) return std::nullopt;
        if (c == ',' && depth == 0) { parts.push_back(cur); cur.clear(); }
        else cur += c;
    }
    if (depth != 0) return std::nullopt;
    parts.push_back(cur);
    for (std::string p : parts) {
        p = trim(p);
        if (p.empty()) return std::nullopt;
        Req r;
        auto paren = p.find('(');
        if (paren != std::string::npos) {
            if (p.back() != ')') return std::nullopt;
            std::istringstream head(p.substr(0, paren));
            std::string extra;
            if (!(head >> r.key >> r.op) || (head >> extra) || (r.op != "in" && r.op != "notin")) return std::nullopt;
            std::istringstream vals(p.substr(paren + 1, p.size() - paren - 2));
            for (std::string v; std::getline(vals, v, ',');)
                if (!trim(v).empty()) r.values.insert(trim(v));
            if (r.values.empty()) return std::nullopt;
        } else if (auto ne = p.find("!="); ne != std::string::npos) {
            r.key = trim(p.substr(0, ne));
            r.op = "!=";
            r.values.insert(trim(p.substr(ne + 2)));
        } else if (auto eq = p.find('='); eq != std::string::npos) {
            std::size_t vstart = (eq + 1 < p.size() && p[eq + 1] == '=') ? eq + 2 : eq + 1;
            r.key = trim(p.substr(0, eq));
            r.op = "=";
            r.values.insert(trim(p.substr(vstart)));
        } else if (p[0] == '!') {
            r.key = trim(p.substr(1));
            r.op = "!exists";
        } else {
            r.key = p;
            r.op = "exists";
        }
        if (r.key.empty() || r.key.find(' ') != std::string::npos) return std::nullopt;
        reqs.push_back(r);
    }
    return reqs;
}

bool matches(const std::vector<Req>& reqs, const Labels& labels) {
    for (const Req& r : reqs) {
        auto it = labels.find(r.key);
        bool has = it != labels.end();
        bool ok = false;
        if (r.op == "=" || r.op == "in") ok = has && r.values.count(it->second);
        else if (r.op == "!=" || r.op == "notin") ok = !has || !r.values.count(it->second);
        else if (r.op == "exists") ok = has;
        else ok = !has;
        if (!ok) return false;
    }
    return true;
}

int main() {
    std::vector<std::pair<std::string, Labels>> pods;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("pod ", 0) == 0) {
            std::istringstream in(line.substr(4));
            std::string name, labels;
            in >> name >> labels;
            Labels l;
            if (labels != "-") {
                std::istringstream ls(labels);
                for (std::string kv; std::getline(ls, kv, ',');) {
                    auto eq = kv.find('=');
                    l[kv.substr(0, eq)] = kv.substr(eq + 1);
                }
            }
            pods.push_back({name, l});
        } else if (line.rfind("select", 0) == 0) {
            std::string sel = line.size() > 7 ? line.substr(7) : "";
            auto reqs = parse(sel);
            std::cout << sel << " ->";
            if (!reqs) { std::cout << " invalid\n"; continue; }
            bool any = false;
            for (const auto& [name, labels] : pods)
                if (matches(*reqs, labels)) { std::cout << ' ' << name; any = true; }
            if (!any) std::cout << " (none)";
            std::cout << '\n';
        }
    }
}
```

```hint
Split the selector by hand: walk the characters, track the parenthesis depth, and only treat a comma as a
separator when the depth is zero.
```

```hint
Check for `!=` before `=`, otherwise `env!=prod` parses as the key `env!` with value `prod`.
```

```stdin
pod web-1 app=web,env=prod,tier=fe
pod web-2 app=web,env=staging,tier=fe,canary=true
pod api-1 app=api,env=prod
pod job-1 -
select app=web
select app==web,env in (prod, staging),!canary
select env notin (prod)
select tier!=fe
select canary
select app in (web,api),env=prod
select env=dev
```

```expected
app=web -> web-1 web-2
app==web,env in (prod, staging),!canary -> web-1
env notin (prod) -> web-2 job-1
tier!=fe -> api-1 job-1
canary -> web-2
app in (web,api),env=prod -> web-1 api-1
env=dev -> (none)
```

```stdin
pod a x=1
pod b y=2
select
select x in ()
select x in (1
select ,x
select x notin 1
select !y
select = 1
```

```expected hidden
 -> a b
x in () -> invalid
x in (1 -> invalid
,x -> invalid
x notin 1 -> invalid
!y -> a
= 1 -> invalid
```
:::

:::exercise Service endpoints {medium}
Compute the endpoints of Services the way the endpoints controller does, including named target ports.

**Input:** pod lines `pod NAME IP READY LABELS PORTS` (`READY` is `true` or `false`; `LABELS` as
`k=v,...` or `-`; `PORTS` as `name:number,...` or `-`), then service lines
`service NAME SELECTOR PORT TARGET`, where `SELECTOR` is `k=v,...` (all must match) or `-` for no selector,
and `TARGET` is a port number or a port name.

**Rules:** for each service, consider matching pods in input order. A numeric `TARGET` is used as is. A
named `TARGET` is looked up in the pod's ports; a pod without that port name is left out and reported. A
service with no selector gets no automatic endpoints.

**Output:** for each service:

- no selector: `NAME: no selector, endpoints are managed manually`
- otherwise `NAME (port PORT):` then `  ready: IP:PORT ...` and `  not ready: IP:PORT ...` (each `none` if
  empty), then for each skipped pod `  skipped POD: no port named TARGET`.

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
#include <sstream>
#include <string>
#include <vector>

using KV = std::map<std::string, std::string>;

KV parseList(const std::string& s, char sep) {
    KV out;
    if (s == "-") return out;
    std::istringstream in(s);
    for (std::string item; std::getline(in, item, ',');) {
        auto p = item.find(sep);
        out[item.substr(0, p)] = item.substr(p + 1);
    }
    return out;
}

struct Pod {
    std::string name, ip;
    bool ready;
    KV labels, ports;
};

int main() {
    std::vector<Pod> pods;
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "pod") {
            Pod p;
            std::string ready, labels, ports;
            std::cin >> p.name >> p.ip >> ready >> labels >> ports;
            p.ready = ready == "true";
            p.labels = parseList(labels, '=');
            p.ports = parseList(ports, ':');
            pods.push_back(p);
        } else if (kind == "service") {
            std::string name, selector, port, target;
            std::cin >> name >> selector >> port >> target;
            if (selector == "-") {
                std::cout << name << ": no selector, endpoints are managed manually\n";
                continue;
            }
            KV sel = parseList(selector, '=');
            bool numeric = target.find_first_not_of("0123456789") == std::string::npos;
            std::string ready, notReady, skipped;
            for (const Pod& p : pods) {
                bool match = true;
                for (const auto& [k, v] : sel) {
                    auto it = p.labels.find(k);
                    match = match && it != p.labels.end() && it->second == v;
                }
                if (!match) continue;
                std::string targetPort = target;
                if (!numeric) {
                    auto it = p.ports.find(target);
                    if (it == p.ports.end()) {
                        skipped += "  skipped " + p.name + ": no port named " + target + "\n";
                        continue;
                    }
                    targetPort = it->second;
                }
                (p.ready ? ready : notReady) += " " + p.ip + ":" + targetPort;
            }
            std::cout << name << " (port " << port << "):\n";
            std::cout << "  ready:" << (ready.empty() ? " none" : ready) << '\n';
            std::cout << "  not ready:" << (notReady.empty() ? " none" : notReady) << '\n';
            std::cout << skipped;
        }
    }
}
```

```hint
Parse labels (`k=v`) and ports (`name:number`) with the same helper, parameterised by the separator.
```

```stdin
pod web-1 10.0.1.5 true app=web,ver=v1 http:8080,metrics:9090
pod web-2 10.0.2.7 false app=web,ver=v2 http:8081
pod web-3 10.0.3.9 true app=web,ver=v2 -
pod api-1 10.0.1.6 true app=api grpc:9000
service web app=web 80 http
service web-v2 app=web,ver=v2 80 8080
service metrics app=web 9090 metrics
service external - 443 443
service none app=db 5432 5432
```

```expected
web (port 80):
  ready: 10.0.1.5:8080
  not ready: 10.0.2.7:8081
  skipped web-3: no port named http
web-v2 (port 80):
  ready: 10.0.3.9:8080
  not ready: 10.0.2.7:8080
metrics (port 9090):
  ready: 10.0.1.5:9090
  not ready: none
  skipped web-2: no port named metrics
  skipped web-3: no port named metrics
external: no selector, endpoints are managed manually
none (port 5432):
  ready: none
  not ready: none
```

```stdin
pod p1 10.1.0.1 false app=x p:1
service s app=x 1 p
service t app=x 2 q
```

```expected hidden
s (port 1):
  ready: none
  not ready: 10.1.0.1:1
t (port 2):
  ready: none
  not ready: none
  skipped p1: no port named q
```
:::
