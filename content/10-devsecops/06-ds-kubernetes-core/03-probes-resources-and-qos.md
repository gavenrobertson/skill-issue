---
title: Probes, Resources and QoS
summary: How the kubelet runs startup, liveness and readiness probes and what each failure does, resource quantities, requests versus limits and what each one controls, QoS classes, OOM scores and eviction order.
---

Two kinds of declaration make the difference between a pod that Kubernetes can manage well and one it
can only guess about: **probes** tell the kubelet how healthy the container is, and **resources** tell the
scheduler and the kernel how much it needs.

## Probes

The kubelet runs probes inside the node, against each container: an HTTP `GET` (success is a status of
200-399), a TCP connect, a gRPC health check, or a command executed in the container (exit code 0).

```yaml
containers:
  - name: server
    startupProbe:
      httpGet: {path: /healthz, port: http}
      periodSeconds: 5
      failureThreshold: 24          # up to 2 minutes to start
    livenessProbe:
      httpGet: {path: /healthz, port: http}
      periodSeconds: 10
      failureThreshold: 3
    readinessProbe:
      httpGet: {path: /readyz, port: http}
      periodSeconds: 5
      failureThreshold: 2
      successThreshold: 1
```

The thresholds count **consecutive** results. The semantics:

- **startup**: while it hasn't succeeded yet, liveness and readiness probes don't run. After
  `failureThreshold` consecutive failures the container is **restarted**. Once it succeeds it never runs again
  for that container. Use it for slow starters instead of a huge `initialDelaySeconds` on liveness.
- **liveness**: `failureThreshold` consecutive failures and the container is **killed and restarted**
  (respecting the grace period). Restarts back off exponentially (10 s, 20 s, 40 s, up to 5 minutes):
  `CrashLoopBackOff`.
- **readiness**: `failureThreshold` consecutive failures and the pod is marked **not ready** and removed
  from Service endpoints; `successThreshold` consecutive successes mark it ready again. The container keeps
  running.

Lesson 4 of the previous module explained what each endpoint should check. The short version: liveness
checks only the process itself, readiness checks whether it can serve right now, and a probe should be
cheap, fast and free of side effects.

## Quantities

Resources are written as **quantities**:

| Written | Means |
| --- | --- |
| `cpu: 250m` | 250 millicores = a quarter of a CPU |
| `cpu: "1.5"` | 1500 millicores |
| `memory: 128Mi` | 128 x 2^20 bytes (binary suffixes `Ki`, `Mi`, `Gi`, `Ti`) |
| `memory: 128M` | 128 x 10^6 bytes (decimal suffixes `k`, `M`, `G`, `T`) |

`128M` is about 5% smaller than `128Mi`; mixing them up is a classic way to get OOM-killed.

## Requests and limits

```yaml
resources:
  requests: {cpu: 250m, memory: 256Mi}
  limits:   {memory: 256Mi}
```

They control different things:

| | **request** | **limit** |
| --- | --- | --- |
| used by | the **scheduler**: a node fits a pod if the sum of requests fits its allocatable capacity | the **kernel** (cgroups) at run time |
| CPU | becomes `cpu.weight`: the guaranteed share under contention | becomes `cpu.max`: hard throttling |
| memory | the guaranteed amount; affects eviction and OOM order | becomes `memory.max`: exceed it and the container is OOM-killed |

Common practice for latency-sensitive C++ services: **set memory request = memory limit** (memory isn't
compressible, so overcommitting it trades predictability for density), and set a CPU request but think
hard before setting a CPU **limit**, which throttles the service even when the node has idle CPUs.

If a container sets only a limit, its request **defaults to the limit**. A `LimitRange` in the namespace can
supply defaults for containers that set nothing, and a `ResourceQuota` caps the namespace's total.

## QoS classes

From the requests and limits of all its containers, every pod gets a **Quality of Service class**:

| Class | Condition |
| --- | --- |
| **Guaranteed** | every container has CPU and memory limits, and requests equal limits |
| **BestEffort** | no container has any request or limit |
| **Burstable** | anything else |

The class decides what happens when a node runs out of memory:

- The kubelet **evicts** pods under node memory pressure: first those whose usage exceeds their requests
  (BestEffort pods have zero requests, so they go first), ordered by priority and by how far over they are.
- If the kernel's OOM killer fires before the kubelet reacts, it uses `oom_score_adj`, which the kubelet sets
  by class: Guaranteed `-997`, BestEffort `1000`, and Burstable
  `min(max(2, 1000 - 1000 * memoryRequest / nodeMemory), 999)`: the more memory you requested, the
  less likely you are to be killed.

```cpp run
#include <algorithm>
#include <iostream>

int main() {
    const long nodeMemMi = 16384;
    for (long requestMi : {0L, 256L, 4096L, 16384L}) {
        long adj = std::min(std::max(2L, 1000 - 1000 * requestMi / nodeMemMi), 999L);
        std::cout << "Burstable pod requesting " << requestMi << "Mi: oom_score_adj " << adj << '\n';
    }
}
```

```output
Burstable pod requesting 0Mi: oom_score_adj 999
Burstable pod requesting 256Mi: oom_score_adj 985
Burstable pod requesting 4096Mi: oom_score_adj 750
Burstable pod requesting 16384Mi: oom_score_adj 2
```

> **Tip:** For a stateful or latency-critical C++ service, Guaranteed QoS (and, on suitably configured
> nodes, whole CPUs via the static CPU manager policy) gives the most predictable behaviour.

:::quiz
A pod has one container with `limits: {cpu: 500m, memory: 512Mi}` and no `requests`. Which QoS class is it?

- [x] Guaranteed
- [ ] Burstable
- [ ] BestEffort
- [ ] It is rejected because requests are missing

Requests default to the limits, so requests equal limits for both resources: Guaranteed.
:::

:::quiz
A container's readiness probe fails three times in a row (failureThreshold 3), but its liveness probe keeps
succeeding. What happens?

- [ ] The container is restarted
- [x] The pod is removed from Service endpoints and keeps running
- [ ] The pod is evicted and rescheduled to another node
- [ ] Nothing until the liveness probe also fails

Readiness failures only affect traffic. Restarts are the liveness (and startup) probe's job.
:::

:::exercise Parse resource quantities {easy}
Convert Kubernetes quantities to base units.

**Input:** lines `cpu Q` or `memory Q`.

**Rules:**

- CPU: `Nm` is `N` millicores; a plain decimal number (`1`, `0.5`, `2.25`) is cores, so multiply by 1000.
- Memory: a decimal number with an optional suffix: `Ki`, `Mi`, `Gi`, `Ti` (powers of 1024), `k`, `M`, `G`,
  `T` (powers of 1000), or none (bytes).
- Numbers are digits with at most one `.` that has digits on both sides. Fractional results are rounded
  **up** to a whole millicore or byte.
- Anything else is invalid.

**Output:** `cpu Q = N millicores`, `memory Q = N bytes`, or `KIND Q: invalid`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind, q;
    while (std::cin >> kind >> q) {
        std::cout << kind << ' ' << q << ": invalid\n";
    }
}
```

```cpp solution
#include <iostream>
#include <optional>
#include <string>

// Parses "123" or "1.25" into (value scaled by 10^decimals, decimals).
std::optional<std::pair<long long, int>> parseDecimal(const std::string& s) {
    auto dot = s.find('.');
    std::string whole = s.substr(0, dot), frac = dot == std::string::npos ? "" : s.substr(dot + 1);
    auto digits = [](const std::string& x) { return !x.empty() && x.size() <= 12 && x.find_first_not_of("0123456789") == std::string::npos; };
    if (!digits(whole) || (dot != std::string::npos && !digits(frac))) return std::nullopt;
    return std::make_pair(std::stoll(whole + frac), static_cast<int>(frac.size()));
}

long long ceilScaled(long long value, int decimals, long long multiplier) {
    unsigned __int128 num = static_cast<unsigned __int128>(value) * static_cast<unsigned __int128>(multiplier);
    unsigned __int128 den = 1;
    for (int i = 0; i < decimals; ++i) den *= 10;
    return static_cast<long long>((num + den - 1) / den);
}

int main() {
    std::string kind, q;
    while (std::cin >> kind >> q) {
        std::optional<long long> result;
        if (kind == "cpu") {
            bool milli = !q.empty() && q.back() == 'm';
            if (auto d = parseDecimal(milli ? q.substr(0, q.size() - 1) : q))
                result = ceilScaled(d->first, d->second, milli ? 1 : 1000);
        } else if (kind == "memory") {
            struct Suffix { const char* s; long long mult; };
            const Suffix suffixes[] = {{"Ki", 1LL << 10}, {"Mi", 1LL << 20}, {"Gi", 1LL << 30}, {"Ti", 1LL << 40},
                                       {"k", 1000LL}, {"M", 1000000LL}, {"G", 1000000000LL}, {"T", 1000000000000LL}};
            std::string number = q;
            long long mult = 1;
            for (const Suffix& sf : suffixes) {
                std::string s = sf.s;
                if (q.size() > s.size() && q.compare(q.size() - s.size(), s.size(), s) == 0) {
                    number = q.substr(0, q.size() - s.size());
                    mult = sf.mult;
                    break;
                }
            }
            if (auto d = parseDecimal(number)) result = ceilScaled(d->first, d->second, mult);
        }
        if (result) std::cout << kind << ' ' << q << " = " << *result << (kind == "cpu" ? " millicores\n" : " bytes\n");
        else std::cout << kind << ' ' << q << ": invalid\n";
    }
}
```

```hint
Avoid floating point: read `1.25` as the integer `125` with 2 decimals. Then the result is
`ceil(125 * multiplier / 100)`, which integer arithmetic computes exactly as `(a + b - 1) / b`.
```

```hint
Strip a known suffix first, then parse what is left as a decimal number. If no suffix matches, the whole
string must be a number (so `2Xi` fails the number check and is invalid).
```

```stdin
cpu 250m
cpu 1.5
cpu 0.1
memory 128Mi
memory 128M
memory 1.5Gi
memory 1000
```

```expected
cpu 250m = 250 millicores
cpu 1.5 = 1500 millicores
cpu 0.1 = 100 millicores
memory 128Mi = 134217728 bytes
memory 128M = 128000000 bytes
memory 1.5Gi = 1610612736 bytes
memory 1000 = 1000 bytes
```

```stdin
cpu 0.0005
cpu m
cpu 1.
memory 2Xi
memory .5Gi
memory 0.1k
memory 1Ti
```

```expected hidden
cpu 0.0005 = 1 millicores
cpu m: invalid
cpu 1.: invalid
memory 2Xi: invalid
memory .5Gi: invalid
memory 0.1k = 100 bytes
memory 1Ti = 1099511627776 bytes
```
:::

:::exercise QoS class and OOM score {medium}
Classify pods into QoS classes and compute the `oom_score_adj` the kubelet assigns.

**Input:** `node MEMORY` (MiB) first. Then pods: a line `pod NAME`, followed by its containers:
`container NAME CPU_REQ MEM_REQ CPU_LIM MEM_LIM`, where each value is an integer (millicores or MiB) or
`-` when unset.

**Rules:**

1. For each container and resource, an unset request with a set limit **defaults to the limit**.
2. Guaranteed: every container has both limits set and requests equal to limits. BestEffort: no container
   sets any value. Otherwise Burstable.
3. `oom_score_adj`: Guaranteed `-997`, BestEffort `1000`, Burstable
   `min(max(2, 1000 - 1000 * R / MEMORY), 999)` with integer division, where `R` is the sum of the
   containers' memory requests (after defaulting; unset counts as 0).

**Output:** `NAME: CLASS, requests cpu=Cm memory=MMi, oom_score_adj A` (requests summed after defaulting).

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
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

struct Container {
    long v[4];   // cpuReq memReq cpuLim memLim, -1 = unset
};

void report(const std::string& name, const std::vector<Container>& cs, long nodeMem) {
    if (name.empty()) return;
    bool guaranteed = !cs.empty(), bestEffort = true;
    long cpu = 0, mem = 0;
    for (Container c : cs) {
        for (int i = 0; i < 4; ++i)
            if (c.v[i] >= 0) bestEffort = false;
        for (int r = 0; r < 2; ++r)
            if (c.v[r] < 0 && c.v[r + 2] >= 0) c.v[r] = c.v[r + 2];
        for (int r = 0; r < 2; ++r)
            if (c.v[r + 2] < 0 || c.v[r] != c.v[r + 2]) guaranteed = false;
        cpu += std::max(0L, c.v[0]);
        mem += std::max(0L, c.v[1]);
    }
    std::string cls = guaranteed ? "Guaranteed" : bestEffort ? "BestEffort" : "Burstable";
    long adj = guaranteed ? -997 : bestEffort ? 1000 : std::min(std::max(2L, 1000 - 1000 * mem / nodeMem), 999L);
    std::cout << name << ": " << cls << ", requests cpu=" << cpu << "m memory=" << mem << "Mi, oom_score_adj " << adj << '\n';
}

int main() {
    std::string kind, podName;
    long nodeMem = 1;
    std::vector<Container> containers;
    while (std::cin >> kind) {
        if (kind == "node") std::cin >> nodeMem;
        else if (kind == "pod") {
            report(podName, containers, nodeMem);
            std::cin >> podName;
            containers.clear();
        } else if (kind == "container") {
            std::string cname, f[4];
            std::cin >> cname >> f[0] >> f[1] >> f[2] >> f[3];
            Container c;
            for (int i = 0; i < 4; ++i) c.v[i] = f[i] == "-" ? -1 : std::stol(f[i]);
            containers.push_back(c);
        }
    }
    report(podName, containers, nodeMem);
}
```

```hint
Decide BestEffort **before** applying the defaulting rule (it only looks at what was written), and
Guaranteed **after** it.
```

```hint
A pod is only reported once all its containers are read, so print the previous pod when you see the next
`pod` line, and once more at the end of input.
```

```stdin
node 16384
pod api
container server 500 512 500 512
container proxy - - 100 128
pod worker
container main 250 256 - 1024
pod batch
container job - - - -
pod sidecarred
container app 100 4096 - -
container log - - - -
```

```expected
api: Guaranteed, requests cpu=600m memory=640Mi, oom_score_adj -997
worker: Burstable, requests cpu=250m memory=256Mi, oom_score_adj 985
batch: BestEffort, requests cpu=0m memory=0Mi, oom_score_adj 1000
sidecarred: Burstable, requests cpu=100m memory=4096Mi, oom_score_adj 750
```

```stdin
node 1000
pod big
container a 1 999 - -
pod huge
container a - 5000 - -
pod halfset
container a - - 100 -
```

```expected hidden
big: Burstable, requests cpu=1m memory=999Mi, oom_score_adj 2
huge: Burstable, requests cpu=0m memory=5000Mi, oom_score_adj 2
halfset: Burstable, requests cpu=100m memory=0Mi, oom_score_adj 999
```
:::

:::exercise Probe state machine {medium}
Simulate how the kubelet turns probe results into restarts and readiness changes.

**Input:** the first line is `thresholds STARTUP_FAIL LIVENESS_FAIL READINESS_FAIL READINESS_SUCCESS`.
`STARTUP_FAIL` is `0` when the container has no startup probe. Then results, one per line:
`T PROBE RESULT` where `PROBE` is `startup`, `liveness` or `readiness` and `RESULT` is `ok` or `fail`.

**Rules:** the container starts *not started* (or *started* immediately when there is no startup probe)
and *not ready*. All counters count consecutive results of one probe.

- `startup` results only count while not started. `ok`: print `T started`. `STARTUP_FAIL` consecutive
  fails: restart.
- `liveness` and `readiness` results are ignored while not started (print nothing).
- `liveness`: `LIVENESS_FAIL` consecutive fails: restart.
- `readiness`: while not ready, `READINESS_SUCCESS` consecutive `ok`s print `T ready`; while ready,
  `READINESS_FAIL` consecutive fails print `T not ready`.
- A **restart** prints `T restart #N (PROBE failed K times)` and resets everything: not started (or
  started, without a startup probe), not ready, all counters zero.

**Output:** those lines, then `restarts N, ready yes|no`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    int startupFail, livenessFail, readinessFail, readinessSuccess;
    std::cin >> word >> startupFail >> livenessFail >> readinessFail >> readinessSuccess;
    std::cout << "restarts 0, ready no\n";
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string word;
    int startupFail, livenessFail, readinessFail, readinessSuccess;
    std::cin >> word >> startupFail >> livenessFail >> readinessFail >> readinessSuccess;
    bool started = startupFail == 0, ready = false;
    int startupFails = 0, liveFails = 0, readyFails = 0, readyOks = 0, restarts = 0;
    auto restart = [&](long t, const std::string& probe, int k) {
        ++restarts;
        std::cout << t << " restart #" << restarts << " (" << probe << " failed " << k << " times)\n";
        started = startupFail == 0;
        ready = false;
        startupFails = liveFails = readyFails = readyOks = 0;
    };
    long t;
    std::string probe, result;
    while (std::cin >> t >> probe >> result) {
        bool ok = result == "ok";
        if (probe == "startup") {
            if (started) continue;
            if (ok) { started = true; std::cout << t << " started\n"; }
            else if (++startupFails == startupFail) restart(t, probe, startupFails);
            continue;
        }
        if (!started) continue;
        if (probe == "liveness") {
            liveFails = ok ? 0 : liveFails + 1;
            if (liveFails == livenessFail) restart(t, probe, liveFails);
        } else if (probe == "readiness") {
            if (ok) { readyFails = 0; ++readyOks; }
            else { readyOks = 0; ++readyFails; }
            if (!ready && readyOks >= readinessSuccess) { ready = true; std::cout << t << " ready\n"; }
            else if (ready && readyFails >= readinessFail) { ready = false; std::cout << t << " not ready\n"; }
        }
    }
    std::cout << "restarts " << restarts << ", ready " << (ready ? "yes" : "no") << '\n';
}
```

```hint
Keep one counter per probe for consecutive failures (and one for readiness successes), and reset a counter
whenever the opposite result arrives.
```

```stdin
thresholds 3 2 2 2
0 startup fail
5 liveness fail
10 startup fail
15 startup ok
20 readiness ok
25 readiness ok
30 readiness fail
35 readiness ok
40 readiness fail
45 readiness fail
50 liveness fail
60 liveness fail
65 readiness ok
```

```expected
15 started
25 ready
45 not ready
60 restart #1 (liveness failed 2 times)
restarts 1, ready no
```

```stdin
thresholds 2 3 1 1
0 startup fail
1 startup fail
2 startup fail
3 startup ok
4 startup fail
5 readiness ok
```

```expected
1 restart #1 (startup failed 2 times)
3 started
5 ready
restarts 1, ready yes
```

```stdin
thresholds 0 1 3 1
0 readiness ok
1 readiness fail
2 readiness fail
3 liveness ok
4 readiness fail
5 readiness ok
6 liveness fail
7 readiness ok
```

```expected hidden
0 ready
4 not ready
5 ready
6 restart #1 (liveness failed 1 times)
7 ready
restarts 1, ready yes
```
:::
