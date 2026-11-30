---
title: Scheduling and Autoscaling
summary: How kube-scheduler filters and scores nodes, spreading versus bin-packing, taints and tolerations, node affinity, priority and preemption, and the Horizontal Pod Autoscaler's formula, tolerance and stabilization window.
---

## How the scheduler decides

`kube-scheduler` watches for pods with no `spec.nodeName` and, one pod at a time, runs the **scheduling
framework**:

1. **Filter**: remove nodes that cannot run the pod. Plugins check resources (the sum of **requests** on
   the node plus this pod's requests must fit the node's *allocatable* capacity), taints and tolerations,
   node affinity and `nodeSelector`, pod affinity and anti-affinity, topology spread constraints, volume
   zones, free host ports.
2. **Score**: rank the remaining nodes. Each scoring plugin gives 0-100 per node, plugins are weighted and
   summed.
3. **Bind**: write the chosen node into the pod (`spec.nodeName`). The kubelet there takes over.

If no node passes the filters, the pod stays **Pending** with an event explaining why, in a format you will
see often:

```text
0/5 nodes are available: 2 Insufficient cpu, 3 node(s) had untolerated taint {dedicated: gpu}.
```

> **Note:** The scheduler only looks at **requests**, never at actual usage. A node full of pods that request
> little but use a lot looks empty to it. This is why requests must be realistic, and why a pod with no
> requests can be scheduled onto a node that has no real room for it.

### Spreading or bin-packing

The resource scoring strategy decides where pods pile up:

- **LeastAllocated** (the default) prefers the emptiest node: load spreads out, leaving headroom
  everywhere, which is good for availability.
- **MostAllocated** prefers the fullest node that still fits: pods are **bin-packed**, leaving whole nodes
  empty so a cluster autoscaler can remove them, which is good for cost.

```cpp run
#include <iostream>
#include <string>
#include <vector>

struct Node { std::string name; long capacity, used; };

int main() {
    std::vector<Node> nodes = {{"node-a", 4000, 3000}, {"node-b", 4000, 1000}};
    const long podCpu = 500;
    for (std::string strategy : {"LeastAllocated", "MostAllocated"}) {
        std::string best;
        long bestScore = -1;
        for (const Node& n : nodes) {
            long after = n.used + podCpu;
            long score = strategy == "LeastAllocated" ? (n.capacity - after) * 100 / n.capacity : after * 100 / n.capacity;
            std::cout << strategy << ' ' << n.name << " score " << score << '\n';
            if (score > bestScore) { bestScore = score; best = n.name; }
        }
        std::cout << "  -> " << best << '\n';
    }
}
```

```output
LeastAllocated node-a score 12
LeastAllocated node-b score 62
  -> node-b
MostAllocated node-a score 87
MostAllocated node-b score 37
  -> node-a
```

## Taints and tolerations

Affinity attracts pods to nodes; **taints repel** them. A taint on a node is `key=value:Effect`:

| Effect | Meaning |
| --- | --- |
| `NoSchedule` | new pods that don't tolerate it are not scheduled here |
| `PreferNoSchedule` | the scheduler avoids the node but may still use it |
| `NoExecute` | as `NoSchedule`, and **running** pods that don't tolerate it are evicted (after `tolerationSeconds`, if they tolerate it temporarily) |

A pod **tolerates** a taint with a matching toleration:

```yaml
tolerations:
  - {key: dedicated, operator: Equal, value: gpu, effect: NoSchedule}
  - {key: node.kubernetes.io/unreachable, operator: Exists, effect: NoExecute, tolerationSeconds: 300}
```

`operator: Exists` matches any value; an empty `effect` matches every effect; an empty key with `Exists`
tolerates everything (what DaemonSets for node agents use). Kubernetes itself taints nodes that are
unreachable, out of disk, or under memory pressure, which is how pods get evicted from failing nodes.

> **Warning:** A toleration only *permits* a pod onto a tainted node; it does not *attract* it there. To
> dedicate nodes to a workload you need both: a taint (to keep others off) and node affinity (to put the
> workload on).

## Node affinity

`nodeSelector: {disktype: ssd}` is the simple form. **Node affinity** adds operators (`In`, `NotIn`,
`Exists`, `DoesNotExist`, `Gt`, `Lt`) and comes in two strengths:

- `requiredDuringSchedulingIgnoredDuringExecution`: a filter; if no node matches, the pod stays Pending.
- `preferredDuringSchedulingIgnoredDuringExecution`: a weighted score.

"IgnoredDuringExecution" means that relabelling a node later doesn't evict pods already there. **Pod
anti-affinity** and **topology spread constraints** spread replicas across nodes and zones, so a single
failure can't take them all down.

## Priority and preemption

A `PriorityClass` gives pods a priority. When a high-priority pod can't be scheduled, the scheduler may
**preempt** (evict) lower-priority pods to make room. Protect critical services with priorities, and protect
everything else from being preempted all at once with **PodDisruptionBudgets**, which also limit voluntary
disruptions such as node drains.

## The Horizontal Pod Autoscaler

The HPA controller periodically (every 15 s by default) adjusts a workload's `replicas` from metrics such as
average CPU utilization (relative to **requests**), memory, or custom and external metrics:

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
spec:
  scaleTargetRef: {apiVersion: apps/v1, kind: Deployment, name: web}
  minReplicas: 2
  maxReplicas: 20
  metrics:
    - type: Resource
      resource: {name: cpu, target: {type: Utilization, averageUtilization: 60}}
```

The core formula:

```text
desiredReplicas = ceil( currentReplicas * currentMetricValue / targetMetricValue )
```

with refinements:

- **Tolerance**: if `currentMetric / target` is within 10% of 1.0 (inclusive), nothing changes. This stops
  flapping around the target.
- With several metrics, each gives a proposal and the **largest** wins (scale for the most demanding one).
- The result is clamped to `[minReplicas, maxReplicas]`.
- **Stabilization**: for scale-down, the HPA uses the **highest** recommendation of the last 5 minutes
  (default `stabilizationWindowSeconds: 300`), so a brief dip doesn't remove pods that will be needed again
  a minute later. Scale-up has no window by default. `behavior.scaleUp/scaleDown.policies` additionally
  limit how fast replicas may change (the challenges implement this).

```cpp run
#include <iostream>

int main() {
    const long target = 60;   // averageUtilization %
    for (long replicas : {4L}) {
        for (long util : {65L, 66L, 67L, 90L, 20L}) {
            // within tolerance when |util/target - 1| <= 0.1, i.e. 10 * |util - target| <= target (exact, no floats)
            long diff = util > target ? util - target : target - util;
            long desired = 10 * diff <= target ? replicas : (replicas * util + target - 1) / target;
            std::cout << replicas << " pods at " << util << "% -> " << desired << '\n';
        }
    }
}
```

```output
4 pods at 65% -> 4
4 pods at 66% -> 4
4 pods at 67% -> 5
4 pods at 90% -> 6
4 pods at 20% -> 2
```

> **Pitfall:** Avoid floating point in this kind of decision. With 25 replicas at 110% against a 50% target,
> `25 * (110.0 / 50.0)` evaluates to `55.00000000000001` in `double`, and `ceil` turns that into 56 instead
> of 55. Integer arithmetic, `(25 * 110 + 49) / 50`, gives exactly 55.

HPA scales pods; the **Cluster Autoscaler** (or Karpenter) adds nodes when pods are Pending for lack of
room and removes underused ones; the **Vertical Pod Autoscaler** recommends or sets requests. Don't let an
HPA on CPU and a VPA on CPU fight over the same workload.

:::quiz
An HPA targets 50% CPU utilization. 6 replicas average 54%. What does it do?

- [ ] Scales to 7, because ceil(6 x 54 / 50) = 7
- [x] Nothing, because 54 / 50 = 1.08 is within the 10% tolerance
- [ ] Scales to 6.48 replicas
- [ ] Scales down, because 54% is close to the target

The usage ratio 1.08 is within 1.0 +/- 0.1, so the HPA leaves the replica count alone.
:::

:::quiz
A node has the taint `dedicated=db:NoSchedule`. A pod has the toleration
`{key: dedicated, operator: Exists, effect: NoSchedule}` and no affinity. Which statement is true?

- [ ] The pod will be scheduled onto that node
- [x] The pod may be scheduled onto that node, or onto any other node that fits
- [ ] The pod cannot use that node, because the value `db` is not listed
- [ ] The pod is evicted from other nodes

`Exists` matches any value, so the taint is tolerated. Tolerations permit, they don't attract: to pin the pod
to that node you also need node affinity.
:::

:::exercise Taints and tolerations {easy}
Decide which nodes each pod may be scheduled onto, based only on taints and tolerations.

**Input:** node lines `node NAME TAINTS` and pod lines `pod NAME TOLERATIONS`. `TAINTS` is `-` or a
comma-separated list of `key=value:Effect` (a taint may also be `key:Effect`, with an empty value).
`TOLERATIONS` is `-` or a comma-separated list of:

- `key=value:Effect`: operator `Equal`; matches a taint with that key and value
- `key:Effect`: operator `Exists`; matches a taint with that key and any value
- `*`: tolerates every taint

where `Effect` may be `Any` to match every effect.

**Output:** for each pod (in input order), for each node (in input order):

- `POD on NODE: blocked by TAINT` naming the first taint (in the node's order) with effect `NoSchedule` or
  `NoExecute` that no toleration matches, written as in the input;
- otherwise `POD on NODE: allowed (avoids TAINT)` for the first untolerated `PreferNoSchedule` taint;
- otherwise `POD on NODE: allowed`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind, name, list;
    while (std::cin >> kind >> name >> list) {
    }
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Item {
    std::string text, key, value, effect;
    bool exists = false, all = false;
};

std::vector<Item> parse(const std::string& list) {
    std::vector<Item> out;
    if (list == "-") return out;
    std::istringstream in(list);
    for (std::string t; std::getline(in, t, ',');) {
        Item it;
        it.text = t;
        if (t == "*") { it.all = true; out.push_back(it); continue; }
        auto colon = t.rfind(':');
        it.effect = t.substr(colon + 1);
        std::string kv = t.substr(0, colon);
        auto eq = kv.find('=');
        it.exists = eq == std::string::npos;
        it.key = kv.substr(0, eq);
        if (!it.exists) it.value = kv.substr(eq + 1);
        out.push_back(it);
    }
    return out;
}

bool tolerates(const Item& tol, const Item& taint) {
    if (tol.all) return true;
    if (tol.effect != "Any" && tol.effect != taint.effect) return false;
    return tol.key == taint.key && (tol.exists || tol.value == taint.value);
}

int main() {
    std::vector<std::pair<std::string, std::vector<Item>>> nodes, pods;
    std::string kind, name, list;
    while (std::cin >> kind >> name >> list) (kind == "node" ? nodes : pods).push_back({name, parse(list)});
    for (const auto& [pod, tols] : pods)
        for (const auto& [node, taints] : nodes) {
            std::string blocked, avoids;
            for (const Item& taint : taints) {
                bool ok = false;
                for (const Item& tol : tols) ok = ok || tolerates(tol, taint);
                if (ok) continue;
                if (taint.effect == "PreferNoSchedule") { if (avoids.empty()) avoids = taint.text; }
                else if (blocked.empty()) blocked = taint.text;
            }
            std::cout << pod << " on " << node << ": ";
            if (!blocked.empty()) std::cout << "blocked by " << blocked << '\n';
            else if (!avoids.empty()) std::cout << "allowed (avoids " << avoids << ")\n";
            else std::cout << "allowed\n";
        }
}
```

```hint
Split each item at its **last** `:` to get the effect, then split the rest at `=` (if there is one) into
key and value.
```

```stdin
node general -
node gpu dedicated=gpu:NoSchedule
node spot cloud.example.com/spot=true:PreferNoSchedule,maintenance:NoExecute
pod web -
pod trainer dedicated=gpu:NoSchedule
pod batch cloud.example.com/spot:Any,maintenance:NoExecute
pod agent *
```

```expected
web on general: allowed
web on gpu: blocked by dedicated=gpu:NoSchedule
web on spot: blocked by maintenance:NoExecute
trainer on general: allowed
trainer on gpu: allowed
trainer on spot: blocked by maintenance:NoExecute
batch on general: allowed
batch on gpu: blocked by dedicated=gpu:NoSchedule
batch on spot: allowed
agent on general: allowed
agent on gpu: allowed
agent on spot: allowed
```

```stdin
node n1 a=1:NoSchedule,b=2:NoExecute
pod p1 a=2:NoSchedule
pod p2 a:NoExecute,b=2:Any
pod p3 a=1:Any,b:NoSchedule
```

```expected hidden
p1 on n1: blocked by a=1:NoSchedule
p2 on n1: blocked by a=1:NoSchedule
p3 on n1: blocked by b=2:NoExecute
```
:::

:::exercise HPA desired replicas {medium}
Compute the Horizontal Pod Autoscaler's recommendation from one or more metrics.

**Input:** the first line is `hpa min MIN max MAX`. Each following line is one evaluation:
`R NAME:CURRENT/TARGET ...` with the current replica count `R` and one or more metrics (positive integers).

**Rules,** for each metric: if `|CURRENT - TARGET| * 10 <= TARGET` (ratio within 10%, inclusive) the
proposal is `R`; otherwise it is `ceil(R * CURRENT / TARGET)`, computed exactly with integers. The
recommendation is the **largest** proposal, then clamped to `[MIN, MAX]`.

**Output:** `R -> D (REASON)` where `REASON` is:

- `clamped to max` / `clamped to min` if clamping changed the value;
- otherwise `scale up by METRIC` / `scale down by METRIC` naming the metric that gave the winning proposal
  (the first one in input order if several tie);
- otherwise `within tolerance`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line, word;
    long minR = 1, maxR = 1;
    std::getline(std::cin, line);
    std::istringstream(line) >> word >> word >> minR >> word >> maxR;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        long r;
        if (!(in >> r)) continue;
        long best = -1;
        std::string bestMetric;
        for (std::string m; in >> m;) {
            auto colon = m.find(':'), slash = m.find('/');
            std::string name = m.substr(0, colon);
            long cur = std::stol(m.substr(colon + 1, slash - colon - 1));
            long target = std::stol(m.substr(slash + 1));
            long diff = cur > target ? cur - target : target - cur;
            long proposal = diff * 10 <= target ? r : (r * cur + target - 1) / target;
            if (proposal > best) { best = proposal; bestMetric = name; }
        }
        long d = best < minR ? minR : best > maxR ? maxR : best;
        std::cout << r << " -> " << d << " (";
        if (d != best) std::cout << (d == maxR ? "clamped to max" : "clamped to min");
        else if (d > r) std::cout << "scale up by " << bestMetric;
        else if (d < r) std::cout << "scale down by " << bestMetric;
        else std::cout << "within tolerance";
        std::cout << ")\n";
    }
}
```

```hint
`ceil(a / b)` for positive integers is `(a + b - 1) / b`. Never compute the ratio as a `double`.
```

```hint
Update the best proposal only when a new one is strictly larger; that keeps the first metric on ties.
```

```stdin
hpa min 2 max 10
4 cpu:90/60
4 cpu:65/60
4 cpu:66/60
4 cpu:67/60
4 cpu:20/60
3 cpu:30/60 rps:450/100
8 cpu:200/50
2 cpu:5/60
```

```expected
4 -> 6 (scale up by cpu)
4 -> 4 (within tolerance)
4 -> 4 (within tolerance)
4 -> 5 (scale up by cpu)
4 -> 2 (scale down by cpu)
3 -> 10 (clamped to max)
8 -> 10 (clamped to max)
2 -> 2 (clamped to min)
```

```stdin
hpa min 1 max 100
10 cpu:45/60
10 cpu:54/60 queue:12/10
7 queue:11/10 cpu:70/60
5 a:1/1000 b:1/1000
```

```expected hidden
10 -> 8 (scale down by cpu)
10 -> 12 (scale up by queue)
7 -> 9 (scale up by cpu)
5 -> 1 (scale down by a)
```
:::

:::exercise Scheduler: filter and score {hard}
Build a small kube-scheduler: filter nodes, score the rest with a configurable strategy, bind pods one at a
time, and explain failures.

**Input:**

- `strategy least` or `strategy most`
- `node NAME CPU MEM LABELS TAINTS`: allocatable millicores and MiB; `LABELS` as `k=v,...` or `-`;
  `TAINTS` as in the previous exercise (`key=value:Effect` or `key:Effect`, or `-`)
- `bound POD NODE CPU MEM`: a pod already running on a node (its requests count as allocated)
- `schedule POD CPU MEM TOLERATIONS SELECTOR`: a pod to place, in input order. `TOLERATIONS` as in the
  previous exercise; `SELECTOR` is a required node selector `k=v,...` (all must match) or `-`.

**Filters,** in this order; a node is rejected by the first one that fails:

1. `node affinity mismatch`: the node lacks a selector label
2. `untolerated taint`: a `NoSchedule` or `NoExecute` taint is not tolerated
3. `insufficient cpu`: allocated CPU + the pod's CPU > node CPU
4. `insufficient memory`: likewise for memory

**Score** (integer division throughout): with `c` and `m` the node's allocated CPU and memory **including**
this pod, `least`: `((CPU - c) * 100 / CPU + (MEM - m) * 100 / MEM) / 2`; `most`:
`(c * 100 / CPU + m * 100 / MEM) / 2`. Subtract 20 for each untolerated `PreferNoSchedule` taint. The highest
score wins; ties go to the node listed first.

**Output:** `POD -> NODE (score S)` (the pod is then bound there), or
`POD: 0/N nodes are available: K1 REASON1, K2 REASON2` listing the non-zero reason counts in the filter order
above. Finally, for each node in input order, `NODE: cpu C/CPU memory M/MEM, P pod(s)`.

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

struct Item {
    std::string key, value, effect;
    bool exists = false, all = false;
};

std::vector<Item> parseItems(const std::string& list) {
    std::vector<Item> out;
    if (list == "-") return out;
    std::istringstream in(list);
    for (std::string t; std::getline(in, t, ',');) {
        Item it;
        if (t == "*") { it.all = true; out.push_back(it); continue; }
        auto colon = t.rfind(':');
        it.effect = t.substr(colon + 1);
        std::string kv = t.substr(0, colon);
        auto eq = kv.find('=');
        it.exists = eq == std::string::npos;
        it.key = kv.substr(0, eq);
        if (!it.exists) it.value = kv.substr(eq + 1);
        out.push_back(it);
    }
    return out;
}

std::map<std::string, std::string> parseLabels(const std::string& s) {
    std::map<std::string, std::string> out;
    if (s == "-") return out;
    std::istringstream in(s);
    for (std::string kv; std::getline(in, kv, ',');) {
        auto eq = kv.find('=');
        out[kv.substr(0, eq)] = kv.substr(eq + 1);
    }
    return out;
}

bool tolerated(const std::vector<Item>& tols, const Item& taint) {
    for (const Item& t : tols) {
        if (t.all) return true;
        if (t.effect != "Any" && t.effect != taint.effect) continue;
        if (t.key == taint.key && (t.exists || t.value == taint.value)) return true;
    }
    return false;
}

struct Node {
    std::string name;
    long cpu, mem, usedCpu = 0, usedMem = 0;
    int pods = 0;
    std::map<std::string, std::string> labels;
    std::vector<Item> taints;
};

int main() {
    std::string kind, strategy = "least";
    std::vector<Node> nodes;
    while (std::cin >> kind) {
        if (kind == "strategy") std::cin >> strategy;
        else if (kind == "node") {
            Node n;
            std::string labels, taints;
            std::cin >> n.name >> n.cpu >> n.mem >> labels >> taints;
            n.labels = parseLabels(labels);
            n.taints = parseItems(taints);
            nodes.push_back(n);
        } else if (kind == "bound") {
            std::string pod, node;
            long c, m;
            std::cin >> pod >> node >> c >> m;
            for (Node& n : nodes)
                if (n.name == node) { n.usedCpu += c; n.usedMem += m; ++n.pods; }
        } else if (kind == "schedule") {
            std::string pod, tolText, selText;
            long c, m;
            std::cin >> pod >> c >> m >> tolText >> selText;
            auto tols = parseItems(tolText);
            auto sel = parseLabels(selText);
            int reasons[4] = {0, 0, 0, 0};
            Node* best = nullptr;
            long bestScore = 0;
            for (Node& n : nodes) {
                bool affinity = true;
                for (const auto& [k, v] : sel) {
                    auto it = n.labels.find(k);
                    affinity = affinity && it != n.labels.end() && it->second == v;
                }
                if (!affinity) { ++reasons[0]; continue; }
                bool taintOk = true;
                int prefer = 0;
                for (const Item& t : n.taints) {
                    if (tolerated(tols, t)) continue;
                    if (t.effect == "PreferNoSchedule") ++prefer;
                    else taintOk = false;
                }
                if (!taintOk) { ++reasons[1]; continue; }
                if (n.usedCpu + c > n.cpu) { ++reasons[2]; continue; }
                if (n.usedMem + m > n.mem) { ++reasons[3]; continue; }
                long ac = n.usedCpu + c, am = n.usedMem + m;
                long score = strategy == "most" ? (ac * 100 / n.cpu + am * 100 / n.mem) / 2
                                                : ((n.cpu - ac) * 100 / n.cpu + (n.mem - am) * 100 / n.mem) / 2;
                score -= 20L * prefer;
                if (!best || score > bestScore) { best = &n; bestScore = score; }
            }
            if (best) {
                best->usedCpu += c;
                best->usedMem += m;
                ++best->pods;
                std::cout << pod << " -> " << best->name << " (score " << bestScore << ")\n";
            } else {
                const char* names[] = {"node affinity mismatch", "untolerated taint", "insufficient cpu", "insufficient memory"};
                std::cout << pod << ": 0/" << nodes.size() << " nodes are available:";
                bool first = true;
                for (int i = 0; i < 4; ++i)
                    if (reasons[i]) {
                        std::cout << (first ? " " : ", ") << reasons[i] << ' ' << names[i];
                        first = false;
                    }
                std::cout << '\n';
            }
        }
    }
    for (const Node& n : nodes)
        std::cout << n.name << ": cpu " << n.usedCpu << '/' << n.cpu << " memory " << n.usedMem << '/' << n.mem << ", " << n.pods << " pod(s)\n";
}
```

```hint
Structure it like the real framework: a loop over nodes that runs the filters in order (recording the first
failing reason) and, for nodes that pass, computes a score. Then pick the best and bind by updating the
node's allocated totals.
```

```hint
Scores can be negative after the `PreferNoSchedule` penalty, so don't initialise "best score" to 0 and
compare with `>`; track whether you have a candidate at all.
```

```stdin
strategy least
node a 4000 8192 zone=z1,disk=ssd -
node b 4000 8192 zone=z2,disk=hdd -
node c 8000 16384 zone=z1,disk=ssd dedicated=gpu:NoSchedule
bound x a 3000 2048
schedule web-1 500 1024 - -
schedule web-2 500 1024 - -
schedule db-1 1000 4096 - disk=ssd
schedule train 4000 8192 dedicated=gpu:NoSchedule disk=ssd
schedule huge 6000 1024 - -
```

```expected
web-1 -> b (score 87)
web-2 -> b (score 75)
db-1 -> a (score 12)
train -> c (score 50)
huge: 0/3 nodes are available: 1 untolerated taint, 2 insufficient cpu
a: cpu 4000/4000 memory 6144/8192, 2 pod(s)
b: cpu 1000/4000 memory 2048/8192, 2 pod(s)
c: cpu 4000/8000 memory 8192/16384, 1 pod(s)
```

```stdin
strategy most
node a 4000 8192 - -
node b 4000 8192 - -
schedule p1 1000 1024 - -
schedule p2 1000 1024 - -
schedule p3 2500 1024 - -
schedule p4 3000 1024 - -
```

```expected
p1 -> a (score 18)
p2 -> a (score 37)
p3 -> b (score 37)
p4: 0/2 nodes are available: 2 insufficient cpu
a: cpu 2000/4000 memory 2048/8192, 2 pod(s)
b: cpu 2500/4000 memory 1024/8192, 1 pod(s)
```

```stdin
strategy least
node spot 4000 4096 - cloud/spot=true:PreferNoSchedule
node ondemand 4000 4096 - -
node tainted 4000 4096 - maintenance:NoExecute
bound busy ondemand 2000 2048
schedule a 1000 1024 - -
schedule b 1000 1024 cloud/spot:Any -
schedule c 5000 1024 * -
schedule d 100 9000 - zone=z9
```

```expected hidden
a -> spot (score 55)
b -> spot (score 50)
c: 0/3 nodes are available: 3 insufficient cpu
d: 0/3 nodes are available: 3 node affinity mismatch
spot: cpu 2000/4000 memory 2048/4096, 2 pod(s)
ondemand: cpu 2000/4000 memory 2048/4096, 1 pod(s)
tainted: cpu 0/4000 memory 0/4096, 0 pod(s)
```
:::
