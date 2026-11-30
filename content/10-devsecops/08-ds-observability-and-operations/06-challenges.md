---
title: "Observability and Operations: Challenges"
summary: Hard operations tooling - fleet latency quantiles from two Prometheus scrapes, a tail-based trace sampler with a bounded buffer, an Argo CD-style ordered sync plan with waves, health gates and pruning, and a chaos experiment evaluator with automatic abort.
---

The last set of problems is about running systems: turning raw telemetry into answers, keeping costs bounded,
changing production in a safe order, and testing failure on purpose. They reuse the parsing, windowing and
ordering techniques from the whole track.

## Warm-up: predict the output

:::quiz
Two pods expose the same latency histogram. Pod A's p99 is 0.1 s (it served 1,000,000 requests); pod B's p99
is 2 s (it served 1,000). What is a reasonable fleet p99?

- [ ] 1.05 s, the average of the two p99s
- [x] close to 0.1 s; compute it from the **summed buckets**, not from the per-pod quantiles
- [ ] 2 s, the maximum
- [ ] it can't be computed from histograms

Quantiles don't average. Summing bucket counts across pods weights each pod by its traffic; B's slow
requests are only 0.1% of the total.
:::

:::quiz
A tail sampler keeps every trace containing an error and 1% of the rest. A trace's spans arrive over 30 s,
but the sampler decides 10 s after the first span. An error happens in a span that arrives at 25 s. What
happens to that span?

- [ ] The trace is re-decided and kept
- [x] It arrives after the decision; it is kept only if the trace was already kept for another reason
- [ ] The sampler waits for it automatically
- [ ] It is kept in a separate error trace

Late spans follow the earlier decision. The decision wait is a trade-off between memory and completeness;
long asynchronous work needs a longer wait or a different design.
:::

## Problems

:::exercise Fleet latency quantile from two scrapes {hard}
Compute `histogram_quantile(Q, sum by (LABEL) (increase(NAME_bucket[...])))` from two scrapes of Prometheus
exposition text.

**Input:** the first line is `query Q NAME by LABEL`. Then two sections, each starting with `scrape T`
followed by exposition lines (comments and other metrics are ignored; label values contain no escapes).

**Steps:**

1. Take every `NAME_bucket` sample. Its **series** is its full label set; its `le` label is its bound
   (`+Inf` or a number). Series without `le` are ignored.
2. The **increase** of a series is `second - first` if it is in both scrapes and didn't decrease; its second
   value if it decreased (a reset) or only appears in the second scrape. Series only in the first scrape are
   ignored. Values are integers.
3. Group by the value of `LABEL` (empty if absent) and sum increases per group and bound.
4. For each group, apply the `histogram_quantile` algorithm from lesson 2 to the summed buckets.

**Output:** groups sorted by label value: `LABEL="VALUE": q=Q VALUE (N observations)`, where the quantile
is printed with 4 decimals (or `NaN`, `+Inf`, `-Inf`) and `N` is the summed `+Inf` increase (0 without one).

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
#include <cstdio>
#include <iostream>
#include <limits>
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

using Labels = std::map<std::string, std::string>;

bool parseSample(const std::string& line, std::string& name, Labels& labels, long long& value) {
    auto brace = line.find('{');
    auto space = line.find(' ');
    if (brace != std::string::npos && brace < space) {
        name = line.substr(0, brace);
        auto close = line.find('}', brace);
        if (close == std::string::npos) return false;
        std::string inner = line.substr(brace + 1, close - brace - 1);
        std::size_t i = 0;
        while (i < inner.size()) {
            auto eq = inner.find('=', i);
            if (eq == std::string::npos) break;
            std::string k = inner.substr(i, eq - i);
            auto q1 = inner.find('"', eq), q2 = inner.find('"', q1 + 1);
            labels[k] = inner.substr(q1 + 1, q2 - q1 - 1);
            i = q2 + 1;
            if (i < inner.size() && inner[i] == ',') ++i;
        }
        std::istringstream(line.substr(close + 1)) >> value;
    } else {
        name = line.substr(0, space);
        std::istringstream(line.substr(space)) >> value;
    }
    return true;
}

std::string quantile(double q, std::vector<std::pair<double, double>> buckets) {
    const double inf = std::numeric_limits<double>::infinity();
    std::sort(buckets.begin(), buckets.end());
    if (buckets.size() < 2 || buckets.back().first != inf) return "NaN";
    if (q < 0) return "-Inf";
    if (q > 1) return "+Inf";
    double total = buckets.back().second;
    if (total == 0) return "NaN";
    double rank = q * total;
    std::size_t b = 0;
    while (b < buckets.size() && buckets[b].second < rank) ++b;
    double result;
    if (b == buckets.size() - 1) result = buckets[b - 1].first;
    else if (b == 0 && buckets[0].first <= 0) result = buckets[0].first;
    else {
        double lower = b == 0 ? 0 : buckets[b - 1].first, prev = b == 0 ? 0 : buckets[b - 1].second;
        result = lower + (buckets[b].first - lower) * (rank - prev) / (buckets[b].second - prev);
    }
    char buf[64];
    std::snprintf(buf, sizeof buf, "%.4f", result);
    return buf;
}

int main() {
    std::string line, word, qText, metric, by, groupLabel;
    std::getline(std::cin, line);
    std::istringstream(line) >> word >> qText >> metric >> by >> groupLabel;
    std::vector<std::map<Labels, long long>> scrapes;
    while (std::getline(std::cin, line)) {
        if (line.empty() || line[0] == '#') continue;
        if (line.rfind("scrape ", 0) == 0) { scrapes.emplace_back(); continue; }
        std::string name;
        Labels labels;
        long long value = 0;
        if (scrapes.empty() || !parseSample(line, name, labels, value)) continue;
        if (name != metric + "_bucket" || !labels.count("le")) continue;
        scrapes.back()[labels] = value;
    }
    while (scrapes.size() < 2) scrapes.emplace_back();
    const double inf = std::numeric_limits<double>::infinity();
    std::map<std::string, std::map<double, double>> groups;
    for (const auto& [labels, v1] : scrapes[1]) {
        auto it = scrapes[0].find(labels);
        long long inc = (it == scrapes[0].end() || v1 < it->second) ? v1 : v1 - it->second;
        std::string g = labels.count(groupLabel) ? labels.at(groupLabel) : "";
        const std::string& le = labels.at("le");
        groups[g][le == "+Inf" ? inf : std::stod(le)] += static_cast<double>(inc);
    }
    double q = std::stod(qText);
    for (const auto& [g, b] : groups) {
        std::vector<std::pair<double, double>> buckets(b.begin(), b.end());
        long long n = b.count(inf) ? static_cast<long long>(b.at(inf)) : 0;
        std::cout << groupLabel << "=\"" << g << "\": q=" << qText << ' ' << quantile(q, buckets) << " (" << n << " observations)\n";
    }
}
```

```hint
Key each scrape's samples by their full label map (`std::map<std::string, std::string>` is comparable, so it
works as a key of another `std::map`). Then the increase of a series is a lookup in the first scrape.
```

```hint
After grouping, key buckets by their numeric bound, so that `le="0.1"` from different pods lands in the same
bucket.
```

```stdin
query 0.99 http_request_duration_seconds by route
scrape 0
# TYPE http_request_duration_seconds histogram
http_request_duration_seconds_bucket{pod="a",route="/orders",le="0.1"} 1000
http_request_duration_seconds_bucket{pod="a",route="/orders",le="0.5"} 1100
http_request_duration_seconds_bucket{pod="a",route="/orders",le="+Inf"} 1120
http_request_duration_seconds_bucket{pod="b",route="/orders",le="0.1"} 50
http_request_duration_seconds_bucket{pod="b",route="/orders",le="0.5"} 60
http_request_duration_seconds_bucket{pod="b",route="/orders",le="+Inf"} 70
http_request_duration_seconds_count{pod="a",route="/orders"} 1120
scrape 60
http_request_duration_seconds_bucket{pod="a",route="/orders",le="0.1"} 10900
http_request_duration_seconds_bucket{pod="a",route="/orders",le="0.5"} 11080
http_request_duration_seconds_bucket{pod="a",route="/orders",le="+Inf"} 11120
http_request_duration_seconds_bucket{pod="b",route="/orders",le="0.1"} 40
http_request_duration_seconds_bucket{pod="b",route="/orders",le="0.5"} 45
http_request_duration_seconds_bucket{pod="b",route="/orders",le="+Inf"} 50
http_request_duration_seconds_bucket{pod="a",route="/health",le="0.1"} 600
http_request_duration_seconds_bucket{pod="a",route="/health",le="0.5"} 600
http_request_duration_seconds_bucket{pod="a",route="/health",le="+Inf"} 600
```

```expected
route="/health": q=0.99 0.0990 (600 observations)
route="/orders": q=0.99 0.1447 (10050 observations)
```

```stdin
query 0.5 rpc_seconds by method
scrape 0
rpc_seconds_bucket{method="Get",le="0.01"} 10
rpc_seconds_bucket{method="Get",le="+Inf"} 20
rpc_seconds_bucket{le="1"} 5
rpc_seconds_bucket{le="+Inf"} 5
rpc_seconds_bucket{method="Put",le="0.2"} 3
scrape 30
rpc_seconds_bucket{method="Get",le="0.01"} 10
rpc_seconds_bucket{method="Get",le="+Inf"} 20
rpc_seconds_bucket{le="1"} 9
rpc_seconds_bucket{le="+Inf"} 13
rpc_seconds_bucket{method="Put",le="0.2"} 7
rpc_seconds_sum{method="Get"} 1
```

```expected
method="": q=0.5 1.0000 (8 observations)
method="Get": q=0.5 NaN (0 observations)
method="Put": q=0.5 NaN (0 observations)
```

```stdin
query 0.9 lat by svc
scrape 0
scrape 10
lat_bucket{svc="x",le="0.25"} 30
lat_bucket{svc="x",le="1"} 95
lat_bucket{svc="x",le="+Inf"} 100
lat_bucket{svc="y",le="2"} 9
lat_bucket{svc="y",le="+Inf"} 10
```

```expected hidden
svc="x": q=0.9 0.9423 (100 observations)
svc="y": q=0.9 2.0000 (10 observations)
```
:::

:::exercise Tail-based trace sampler {hard}
Implement a tail-based sampler like the OpenTelemetry Collector's: buffer spans per trace, decide a fixed time
after the trace's first span, keep traces by policy, and bound the buffer.

**Input:** configuration lines `wait W` (ms), `max-traces M`, and policies in priority order:
`policy error`, `policy latency MS`, `policy service NAME`, `policy probabilistic P` (`P` a percentage with
at most two decimals). Then span events `T span TRACE SPAN PARENT SERVICE DURATION STATUS` with
non-decreasing times (`PARENT` is `-` for a root; `STATUS` is `ok` or `error`).

**Policies** (the first that matches gives the reason): `error`: any span has status `error`; `latency`: the
root span's duration (or, without a root, the largest span duration) is `>= MS`; `service`: any span is from
that service; `probabilistic`: `fnv1a64(TRACE) % 10000 < P * 100`, where `fnv1a64` is 64-bit FNV-1a over the
trace ID's characters (offset basis 14695981039346656037, prime 1099511628211). No match: drop.

**Processing an event at time T:**

1. Decide every buffered trace whose deadline (`first span time + W`) is `<= T`, in order of deadline, then
   trace ID; the decision is printed with the deadline as its time.
2. If the span's trace was already decided, it is a late span: `T late SPAN of TRACE: kept` (forwarded,
   if the trace was kept) or `dropped`.
3. If its trace is buffered, add the span.
4. Otherwise it starts a new trace. If `M` traces are already buffered, first evict the one with the earliest
   first span (then smallest ID): `T evict TRACE (buffer full)` and decide it immediately at time `T`.

After the last event, decide all remaining traces at their deadlines (in deadline, then ID, order).

**Output:** decisions as `TIME decide TRACE: keep (REASON), N span(s)` where `REASON` is `error`, `latency`,
`service NAME` or `probabilistic`, or `TIME decide TRACE: drop, N span(s)`; then
`kept K trace(s) with S span(s), dropped D trace(s) with E span(s)` (span counts include late spans).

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
#include <cstdint>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <tuple>
#include <vector>

struct Span {
    std::string id, parent, service, status;
    long duration;
};
struct Trace {
    long first;
    std::vector<Span> spans;
};
struct Policy {
    std::string kind, arg;
};

std::uint64_t fnv1a64(const std::string& s) {
    std::uint64_t h = 14695981039346656037ULL;
    for (unsigned char c : s) { h ^= c; h *= 1099511628211ULL; }
    return h;
}

long percentHundredths(const std::string& p) {
    auto dot = p.find('.');
    std::string whole = p.substr(0, dot), frac = dot == std::string::npos ? "" : p.substr(dot + 1);
    while (frac.size() < 2) frac += '0';
    return std::stol(whole) * 100 + std::stol(frac.substr(0, 2));
}

int main() {
    long wait = 0;
    std::size_t maxTraces = 1000;
    std::vector<Policy> policies;
    std::map<std::string, Trace> pending;
    std::map<std::string, bool> decided;   // trace -> kept?
    long keptTraces = 0, keptSpans = 0, droppedTraces = 0, droppedSpans = 0;

    auto decide = [&](const std::string& id, long when) {
        Trace& t = pending[id];
        std::string reason;
        for (const Policy& p : policies) {
            if (p.kind == "error") {
                for (const Span& s : t.spans) if (s.status == "error") reason = "error";
            } else if (p.kind == "latency") {
                long d = -1;
                bool root = false;
                for (const Span& s : t.spans) {
                    if (s.parent == "-") { d = s.duration; root = true; }
                    else if (!root && s.duration > d) d = s.duration;
                }
                if (d >= std::stol(p.arg)) reason = "latency";
            } else if (p.kind == "service") {
                for (const Span& s : t.spans) if (s.service == p.arg) reason = "service " + p.arg;
            } else if (p.kind == "probabilistic") {
                if (static_cast<long>(fnv1a64(id) % 10000) < percentHundredths(p.arg)) reason = "probabilistic";
            }
            if (!reason.empty()) break;
        }
        long n = static_cast<long>(t.spans.size());
        std::cout << when << " decide " << id << ": ";
        if (reason.empty()) { std::cout << "drop, " << n << " span(s)\n"; ++droppedTraces; droppedSpans += n; }
        else { std::cout << "keep (" << reason << "), " << n << " span(s)\n"; ++keptTraces; keptSpans += n; }
        decided[id] = !reason.empty();
        pending.erase(id);
    };
    auto decideDue = [&](long now, bool all) {
        for (;;) {
            std::string best;
            for (const auto& [id, t] : pending)
                if ((all || t.first + wait <= now) && (best.empty() || t.first < pending[best].first)) best = id;
            if (best.empty()) return;
            decide(best, pending[best].first + wait);
        }
    };

    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "wait") { in >> wait; continue; }
        if (first == "max-traces") { in >> maxTraces; continue; }
        if (first == "policy") { Policy p; in >> p.kind >> p.arg; policies.push_back(p); continue; }
        long t = std::stol(first);
        std::string word, trace;
        Span s;
        in >> word >> trace >> s.id >> s.parent >> s.service >> s.duration >> s.status;
        decideDue(t, false);
        if (auto it = decided.find(trace); it != decided.end()) {
            std::cout << t << " late " << s.id << " of " << trace << ": " << (it->second ? "kept" : "dropped") << '\n';
            if (it->second) ++keptSpans; else ++droppedSpans;
            continue;
        }
        if (!pending.count(trace)) {
            if (pending.size() >= maxTraces) {
                std::string oldest;
                for (const auto& [id, tr] : pending)
                    if (oldest.empty() || tr.first < pending[oldest].first) oldest = id;
                std::cout << t << " evict " << oldest << " (buffer full)\n";
                decide(oldest, t);
            }
            pending[trace].first = t;
        }
        pending[trace].spans.push_back(s);
    }
    decideDue(0, true);
    std::cout << "kept " << keptTraces << " trace(s) with " << keptSpans << " span(s), dropped " << droppedTraces
              << " trace(s) with " << droppedSpans << " span(s)\n";
}
```

```hint
Keep buffered traces in a `std::map` keyed by trace ID; "earliest deadline, then smallest ID" is then a scan
that only replaces the candidate on a strictly earlier first-span time.
```

```hint
FNV-1a: start from the offset basis, and for each byte XOR it in, then multiply by the prime, with
`std::uint64_t` wrap-around arithmetic.
```

```stdin
wait 100
max-traces 10
policy error
policy latency 500
policy service payments
policy probabilistic 0
0 span t1 s1 - gateway 120 ok
5 span t2 s1 - gateway 700 ok
10 span t1 s2 s1 orders 90 ok
20 span t3 s1 - gateway 50 ok
30 span t3 s2 s1 payments 20 ok
40 span t4 s1 - gateway 30 ok
50 span t4 s2 s1 inventory 10 error
150 span t1 s3 s2 orders 5 ok
160 span t4 s3 s1 inventory 3 ok
```

```expected
100 decide t1: drop, 2 span(s)
105 decide t2: keep (latency), 1 span(s)
120 decide t3: keep (service payments), 2 span(s)
140 decide t4: keep (error), 2 span(s)
150 late s3 of t1: dropped
160 late s3 of t4: kept
kept 3 trace(s) with 6 span(s), dropped 1 trace(s) with 3 span(s)
```

```stdin
wait 1000
max-traces 2
policy probabilistic 50
0 span aa x - svc 1 ok
1 span bb x - svc 1 ok
2 span cc x - svc 1 ok
3 span aa y x svc 1 ok
4 span dd x - svc 1 ok
```

```expected
2 evict aa (buffer full)
2 decide aa: keep (probabilistic), 1 span(s)
3 late y of aa: kept
4 evict bb (buffer full)
4 decide bb: keep (probabilistic), 1 span(s)
1002 decide cc: keep (probabilistic), 1 span(s)
1004 decide dd: drop, 1 span(s)
kept 3 trace(s) with 4 span(s), dropped 1 trace(s) with 1 span(s)
```

```stdin
wait 10
max-traces 5
policy latency 100
policy probabilistic 100
0 span q1 a b svc 150 ok
0 span q2 a - svc 50 ok
0 span q2 b a svc 150 ok
10 span q1 c b svc 1 ok
```

```expected hidden
10 decide q1: keep (latency), 1 span(s)
10 decide q2: keep (probabilistic), 2 span(s)
10 late c of q1: kept
kept 2 trace(s) with 4 span(s), dropped 0 trace(s) with 0 span(s)
```
:::

:::exercise Ordered sync plan {hard}
Plan an Argo CD-style sync: hooks, sync waves, kind ordering, health gates between waves, and pruning in
reverse order.

**Input:**

- `prune true|false`
- `resource KIND NS/NAME STATUS [wave=N] [hook=PreSync|PostSync]`: `STATUS` is the diff result: `missing`,
  `outofsync`, `synced` or `extra`; the wave defaults to 0 (negative waves are allowed); hooks are always
  run and have no status (write `-`)
- `health KIND NS/NAME STATE`: `Degraded` or `Progressing` (unlisted resources are `Healthy`)

**Ordering key:** wave, then **kind order**: `Namespace NetworkPolicy ResourceQuota LimitRange ServiceAccount
Secret ConfigMap PersistentVolumeClaim CustomResourceDefinition ClusterRole ClusterRoleBinding Role
RoleBinding Service DaemonSet Deployment StatefulSet Job CronJob Ingress`, then any other kind
alphabetically; then `NS/NAME`.

**Plan:**

1. PreSync hooks in key order: `PreSync: run KIND NS/NAME`.
2. For each wave (ascending) of non-hook, non-extra resources: in key order, `wave N: create KIND NS/NAME`
   for `missing`, `wave N: update KIND NS/NAME` for `outofsync` (nothing for `synced`). Then the health gate:
   check the wave's resources in key order; for `Progressing` print `wave N: waiting for KIND NS/NAME` and
   continue; for the first `Degraded` print `wave N: KIND NS/NAME is Degraded, sync failed`, then
   `result: failed at wave N` and stop (no pruning, no PostSync).
3. Pruning: with `prune true`, delete `extra` resources in exactly the **reverse** of the key order:
   `prune: delete KIND NS/NAME`. With `prune false` and extras present: `prune: skipped N extra resource(s)`.
4. PostSync hooks in key order: `PostSync: run KIND NS/NAME`.
5. `result: synced (C created, U updated, P pruned, K unchanged)`.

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
#include <set>
#include <sstream>
#include <string>
#include <tuple>
#include <vector>

struct Res {
    std::string kind, name, status, hook;
    long wave = 0;
};

const std::vector<std::string> kindOrder = {"Namespace", "NetworkPolicy", "ResourceQuota", "LimitRange", "ServiceAccount",
                                            "Secret", "ConfigMap", "PersistentVolumeClaim", "CustomResourceDefinition",
                                            "ClusterRole", "ClusterRoleBinding", "Role", "RoleBinding", "Service",
                                            "DaemonSet", "Deployment", "StatefulSet", "Job", "CronJob", "Ingress"};

auto key(const Res& r) {
    auto it = std::find(kindOrder.begin(), kindOrder.end(), r.kind);
    long rank = static_cast<long>(it - kindOrder.begin());
    return std::make_tuple(r.wave, rank, it == kindOrder.end() ? r.kind : std::string(), r.name);
}

int main() {
    bool prune = false;
    std::vector<Res> all;
    std::map<std::string, std::string> health;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "prune") { std::string v; in >> v; prune = v == "true"; }
        else if (first == "health") { std::string k, n, s; in >> k >> n >> s; health[k + " " + n] = s; }
        else if (first == "resource") {
            Res r;
            in >> r.kind >> r.name >> r.status;
            for (std::string opt; in >> opt;) {
                if (opt.rfind("wave=", 0) == 0) r.wave = std::stol(opt.substr(5));
                else if (opt.rfind("hook=", 0) == 0) r.hook = opt.substr(5);
            }
            all.push_back(r);
        }
    }
    std::sort(all.begin(), all.end(), [](const Res& a, const Res& b) { return key(a) < key(b); });
    for (const Res& r : all)
        if (r.hook == "PreSync") std::cout << "PreSync: run " << r.kind << ' ' << r.name << '\n';
    std::set<long> waves;
    for (const Res& r : all)
        if (r.hook.empty() && r.status != "extra") waves.insert(r.wave);
    int created = 0, updated = 0, pruned = 0, unchanged = 0;
    for (long w : waves) {
        for (const Res& r : all) {
            if (!r.hook.empty() || r.status == "extra" || r.wave != w) continue;
            if (r.status == "missing") { std::cout << "wave " << w << ": create " << r.kind << ' ' << r.name << '\n'; ++created; }
            else if (r.status == "outofsync") { std::cout << "wave " << w << ": update " << r.kind << ' ' << r.name << '\n'; ++updated; }
            else ++unchanged;
        }
        for (const Res& r : all) {
            if (!r.hook.empty() || r.status == "extra" || r.wave != w) continue;
            auto it = health.find(r.kind + " " + r.name);
            if (it == health.end()) continue;
            if (it->second == "Progressing") std::cout << "wave " << w << ": waiting for " << r.kind << ' ' << r.name << '\n';
            else if (it->second == "Degraded") {
                std::cout << "wave " << w << ": " << r.kind << ' ' << r.name << " is Degraded, sync failed\n";
                std::cout << "result: failed at wave " << w << '\n';
                return 0;
            }
        }
    }
    int extras = 0;
    for (const Res& r : all) extras += r.hook.empty() && r.status == "extra";
    if (prune) {
        for (auto it = all.rbegin(); it != all.rend(); ++it)
            if (it->hook.empty() && it->status == "extra") { std::cout << "prune: delete " << it->kind << ' ' << it->name << '\n'; ++pruned; }
    } else if (extras) {
        std::cout << "prune: skipped " << extras << " extra resource(s)\n";
    }
    for (const Res& r : all)
        if (r.hook == "PostSync") std::cout << "PostSync: run " << r.kind << ' ' << r.name << '\n';
    std::cout << "result: synced (" << created << " created, " << updated << " updated, " << pruned << " pruned, "
              << unchanged << " unchanged)\n";
}
```

```hint
Sort every resource once by the full key `(wave, kind rank, kind name for unknown kinds, NS/NAME)`. Every
phase is then a filtered pass over that sorted list, and pruning is the same list walked backwards.
```

```hint
Unknown kinds share the rank "after the list" and are ordered among themselves by name: put the kind name in
the key only for them (an empty string for known kinds keeps those ordered by rank alone).
```

```stdin
prune true
resource Job db/migrate - hook=PreSync
resource Namespace -/shop missing wave=-1
resource Deployment shop/web outofsync
resource Service shop/web synced
resource ConfigMap shop/web-config missing
resource ServiceAccount shop/web missing
resource Ingress shop/web missing wave=1
resource ConfigMap shop/legacy extra
resource Deployment shop/old-worker extra wave=1
resource Job shop/smoke-test - hook=PostSync
health Deployment shop/web Progressing
```

```expected
PreSync: run Job db/migrate
wave -1: create Namespace -/shop
wave 0: create ServiceAccount shop/web
wave 0: create ConfigMap shop/web-config
wave 0: update Deployment shop/web
wave 0: waiting for Deployment shop/web
wave 1: create Ingress shop/web
prune: delete Deployment shop/old-worker
prune: delete ConfigMap shop/legacy
PostSync: run Job shop/smoke-test
result: synced (4 created, 1 updated, 2 pruned, 1 unchanged)
```

```stdin
prune false
resource Deployment app/api missing
resource StatefulSet app/db outofsync wave=-5
resource ConfigMap app/old extra
resource Rollout app/canary missing wave=2
resource Certificate app/tls missing wave=2
health StatefulSet app/db Degraded
```

```expected
wave -5: update StatefulSet app/db
wave -5: StatefulSet app/db is Degraded, sync failed
result: failed at wave -5
```

```stdin
prune false
resource Rollout x/r outofsync
resource Certificate x/c synced
resource Secret x/s extra
resource Job x/j - hook=PostSync
health Certificate x/c Progressing
```

```expected hidden
wave 0: update Rollout x/r
wave 0: waiting for Certificate x/c
prune: skipped 1 extra resource(s)
PostSync: run Job x/j
result: synced (0 created, 1 updated, 0 pruned, 1 unchanged)
```
:::

:::exercise Chaos experiment evaluator {hard}
Evaluate a chaos experiment from per-minute traffic: baseline, fault injection with an automatic abort, the
steady-state hypothesis, and recovery time.

**Input:** the first line is
`experiment baseline B0 B1 inject I0 I1 abort-above A window K tolerance T recovered-after R`, where the
baseline is minutes `[B0, B1)`, the planned injection `[I0, I1)`, `A` and `T` are percentages with up to three
decimals, and `K`, `R` are minute counts. Then lines `minute M TOTAL ERRORS` (minutes without a line had no
traffic).

**Ratios** are computed in parts per million: `floor(errors * 1000000 / total)`, and 0 when `total` is 0.
Percentages convert to ppm by multiplying by 10000 (exactly: `0.5` is 5000).

1. **Baseline** ratio: over all baseline minutes together.
2. **Abort:** for each minute `m` in `[I0, I1)`, the window ratio over minutes `max(I0, m - K + 1)` to `m`
   (together); if it is `> A`, the experiment aborts at `m`, and the injection actually ends at `E = m + 1`
   (otherwise `E = I1`).
3. **Hypothesis:** the injection ratio over `[I0, E)` together must be `<= baseline + T`.
4. **Recovery:** the first minute `r >= E` that starts a run of `R` consecutive minutes (that have data
   lines) each with ratio `<= baseline + T`; recovery time `r - E`. A minute without a data line breaks a run.

**Output:**

```text
baseline error ratio X%
abort at minute M (window error ratio Y%)          (only if aborted)
injection error ratio Z% (limit L%): hypothesis held|violated
recovered N minute(s) after fault removal          (or: did not recover within the data)
```

Percentages are the ppm values printed as `ppm / 10000` with exactly 3 decimals, truncated (e.g. 1234 ppm is
`0.123%`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <utility>

long long toPpm(const std::string& pct) {
    auto dot = pct.find('.');
    std::string whole = pct.substr(0, dot), frac = dot == std::string::npos ? "" : pct.substr(dot + 1);
    while (frac.size() < 4) frac += '0';
    return std::stoll(whole) * 10000 + std::stoll(frac.substr(0, 4));
}

std::string fmt(long long ppm) {
    std::string thousandths = std::to_string(ppm / 10 % 1000);
    while (thousandths.size() < 3) thousandths = "0" + thousandths;
    return std::to_string(ppm / 10000) + "." + thousandths + "%";
}

int main() {
    std::string line, w, abortText, tolText;
    long long b0, b1, i0, i1, k, r;
    std::getline(std::cin, line);
    std::istringstream head(line);
    head >> w >> w >> b0 >> b1 >> w >> i0 >> i1 >> w >> abortText >> w >> k >> w >> tolText >> w >> r;
    const long long abortPpm = toPpm(abortText), tolPpm = toPpm(tolText);
    std::map<long long, std::pair<long long, long long>> data;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        long long m, total, errors;
        if (in >> w >> m >> total >> errors) data[m] = {total, errors};
    }
    auto ratio = [&](long long from, long long to) {   // [from, to)
        long long total = 0, errors = 0;
        for (auto it = data.lower_bound(from); it != data.end() && it->first < to; ++it) {
            total += it->second.first;
            errors += it->second.second;
        }
        return total ? errors * 1000000 / total : 0;
    };
    long long baseline = ratio(b0, b1);
    std::cout << "baseline error ratio " << fmt(baseline) << '\n';
    long long end = i1;
    for (long long m = i0; m < i1; ++m) {
        long long wr = ratio(std::max(i0, m - k + 1), m + 1);
        if (wr > abortPpm) {
            std::cout << "abort at minute " << m << " (window error ratio " << fmt(wr) << ")\n";
            end = m + 1;
            break;
        }
    }
    long long limit = baseline + tolPpm;
    long long inj = ratio(i0, end);
    std::cout << "injection error ratio " << fmt(inj) << " (limit " << fmt(limit) << "): hypothesis "
              << (inj <= limit ? "held" : "violated") << '\n';
    long long recoveredAt = -1, runStart = -1, run = 0, prev = -2;
    for (auto it = data.lower_bound(end); it != data.end(); ++it) {
        long long m = it->first;
        bool ok = ratio(m, m + 1) <= limit;
        if (!ok || m != prev + 1) run = 0;
        if (ok) {
            if (run == 0) runStart = m;
            if (++run >= r) { recoveredAt = runStart; break; }
        }
        prev = m;
    }
    if (recoveredAt < 0) std::cout << "did not recover within the data\n";
    else std::cout << "recovered " << recoveredAt - end << " minute(s) after fault removal\n";
}
```

```hint
Everything is a ratio over a range of minutes, so write one `ratio(from, to)` helper over a
`std::map<minute, (total, errors)>` and express each step with it.
```

```hint
For the recovery run, a gap in the data must reset the run as well as a bad minute: compare each minute
with the previous one you looked at.
```

```stdin
experiment baseline 0 10 inject 10 20 abort-above 5 window 3 tolerance 0.5 recovered-after 2
minute 0 1000 1
minute 1 1000 1
minute 2 1000 1
minute 3 1000 1
minute 4 1000 1
minute 5 1000 1
minute 6 1000 1
minute 7 1000 1
minute 8 1000 1
minute 9 1000 1
minute 10 1000 20
minute 11 1000 60
minute 12 1000 90
minute 13 1000 100
minute 14 1000 30
minute 15 1000 10
minute 16 1000 3
minute 17 1000 4
minute 18 1000 2
```

```expected
baseline error ratio 0.100%
abort at minute 12 (window error ratio 5.666%)
injection error ratio 5.666% (limit 0.600%): hypothesis violated
recovered 3 minute(s) after fault removal
```

```stdin
experiment baseline 0 3 inject 3 6 abort-above 10 window 2 tolerance 1 recovered-after 2
minute 0 500 0
minute 1 500 1
minute 2 500 0
minute 3 400 2
minute 4 400 4
minute 5 400 3
minute 6 300 1
minute 8 300 0
minute 9 300 0
```

```expected
baseline error ratio 0.066%
injection error ratio 0.750% (limit 1.066%): hypothesis held
recovered 2 minute(s) after fault removal
```

```stdin
experiment baseline 0 2 inject 2 4 abort-above 0.001 window 1 tolerance 0 recovered-after 1
minute 0 1000000 0
minute 2 1000000 30
minute 3 1000000 0
```

```expected hidden
baseline error ratio 0.000%
abort at minute 2 (window error ratio 0.003%)
injection error ratio 0.003% (limit 0.000%): hypothesis violated
recovered 0 minute(s) after fault removal
```
:::
