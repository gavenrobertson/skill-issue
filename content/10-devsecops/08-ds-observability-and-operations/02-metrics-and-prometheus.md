---
title: Metrics and Prometheus
summary: Counters, gauges, histograms and summaries, the Prometheus exposition format and pull model, rates over counters with resets, estimating quantiles from histogram buckets, PromQL basics, and the RED and USE methods for choosing what to measure.
---

## Metric types

Prometheus (and OpenTelemetry metrics, which map onto it) has four core types:

| Type | Behaviour | Examples | Query with |
| --- | --- | --- | --- |
| **counter** | only goes up (resets to 0 when the process restarts) | requests served, bytes sent, errors | `rate()`, `increase()` |
| **gauge** | goes up and down | queue depth, memory in use, in-flight requests, temperature | the value itself, `avg_over_time()` |
| **histogram** | counts observations into cumulative buckets, plus a sum and a count | request latency, response size | `histogram_quantile()` over `rate()` of buckets |
| **summary** | quantiles computed in the client | latency where you only need one process's view | the quantile series directly |

Prefer histograms to summaries for latency: bucket counts from many instances can be **added up** and a
quantile computed for the whole fleet, whereas quantiles computed per instance cannot be averaged into a
meaningful fleet quantile.

## The exposition format and the pull model

Prometheus **scrapes**: every 15-60 s it sends `GET /metrics` to each target (found through Kubernetes
service discovery) and parses a simple text format:

```text
# HELP http_requests_total Requests handled, by route and status class.
# TYPE http_requests_total counter
http_requests_total{route="/api/orders",code="2xx"} 10432
http_requests_total{route="/api/orders",code="5xx"} 17
# HELP http_request_duration_seconds Request latency.
# TYPE http_request_duration_seconds histogram
http_request_duration_seconds_bucket{route="/api/orders",le="0.05"} 8123
http_request_duration_seconds_bucket{route="/api/orders",le="0.1"} 9645
http_request_duration_seconds_bucket{route="/api/orders",le="0.25"} 10301
http_request_duration_seconds_bucket{route="/api/orders",le="+Inf"} 10449
http_request_duration_seconds_sum{route="/api/orders"} 712.4
http_request_duration_seconds_count{route="/api/orders"} 10449
```

Each line is a **sample** of a **series** identified by its metric name plus label set. Label values are
double-quoted with `\\`, `\"` and `\n` escapes. A histogram is exposed as a family of `_bucket` series (one per
upper bound `le`, **cumulative**: each counts observations `<=` its bound), `_sum` and `_count`.

A C++ service exposes this through a client library (prometheus-cpp, or the OpenTelemetry C++ SDK with a
Prometheus exporter) on a separate port, and the cluster scrapes it. Keep `/metrics` cheap and unauthenticated
only inside the cluster network, or protect it: metrics reveal a lot about your system.

```cpp run
#include <iostream>
#include <string>
#include <vector>

int main() {
    // Bucket upper bounds in seconds; the last one is +Inf.
    const std::vector<double> bounds = {0.05, 0.1, 0.25, 0.5};
    const std::vector<double> observations = {0.012, 0.07, 0.03, 0.31, 0.09, 0.6, 0.045, 0.2};
    std::vector<long> counts(bounds.size() + 1, 0);
    double sum = 0;
    for (double o : observations) {
        sum += o;
        for (std::size_t i = 0; i <= bounds.size(); ++i)
            if (i == bounds.size() || o <= bounds[i]) ++counts[i];   // cumulative: every bucket the value fits in
    }
    for (std::size_t i = 0; i < bounds.size(); ++i)
        std::cout << "latency_seconds_bucket{le=\"" << bounds[i] << "\"} " << counts[i] << '\n';
    std::cout << "latency_seconds_bucket{le=\"+Inf\"} " << counts.back() << '\n';
    std::cout << "latency_seconds_sum " << sum << '\n';
    std::cout << "latency_seconds_count " << observations.size() << '\n';
}
```

```output
latency_seconds_bucket{le="0.05"} 3
latency_seconds_bucket{le="0.1"} 5
latency_seconds_bucket{le="0.25"} 6
latency_seconds_bucket{le="0.5"} 7
latency_seconds_bucket{le="+Inf"} 8
latency_seconds_sum 1.357
latency_seconds_count 8
```

## Rates and resets

A counter's raw value is rarely interesting; its **rate of increase** is. `rate(http_requests_total[5m])`
gives requests per second averaged over 5 minutes. The calculation must handle **counter resets**: when a
pod restarts, its counter drops to 0, and a naive `last - first` would produce a large negative rate. Any
decrease is treated as a reset, so the increase after it is the new value itself (the counter started again
from zero). Prometheus additionally extrapolates to the window's edges, which is why `increase()` can return
non-integers.

## Quantiles from buckets

Buckets don't store individual observations, so a quantile can only be **estimated**.
`histogram_quantile(0.99, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))` works like this:

1. The total count is the `+Inf` bucket. The **rank** of the quantile is `q * total`.
2. Find the first bucket whose cumulative count is `>=` the rank.
3. Assume observations are spread **evenly** inside that bucket and interpolate linearly between its lower
   bound (the previous bucket's `le`, or 0 for the first bucket) and its upper bound.
4. If the rank falls in the `+Inf` bucket, the answer is the largest finite bound: the histogram can't say
   more.

The estimate is only as good as the bucket layout. If your SLO threshold is 300 ms, put a bucket boundary at
exactly 0.3 so that "fraction of requests under 300 ms" is exact rather than interpolated.

## A little PromQL

```text
sum by (route) (rate(http_requests_total{code="5xx"}[5m]))
  / sum by (route) (rate(http_requests_total[5m]))                 # error ratio per route

histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket[5m])))

max_over_time(process_resident_memory_bytes[1h]) / on(pod) kube_pod_container_resource_limits{resource="memory"}
```

Always `rate()` before `sum()` (summing raw counters across restarts hides resets), and keep `le` in the
`by` clause when aggregating histograms.

## What to measure: RED and USE

- **RED** for request-driven services: **R**ate (requests per second), **E**rrors (failed requests per
  second), **D**uration (latency distribution). These are what your users feel.
- **USE** for resources: **U**tilization, **S**aturation (queueing: run-queue length, CPU throttling from
  module 5, connection-pool waits), **E**rrors. These explain why RED got worse.

For a C++ service add the internals that only you know: thread-pool queue depth and wait time, allocator
statistics, cache hit ratio, and build information (`app_build_info{version="1.4.2",commit="..."} 1`) so that
dashboards can show which version is running.

:::quiz
A counter reads 100, 250, 40, 90 at four consecutive scrapes (the process restarted between the second and
third). What is the increase over this period, without extrapolation?

- [ ] -10
- [x] 240
- [ ] 190
- [ ] 150

150 (100 to 250), then a reset: the counter restarted from 0, so 40 more, then 50 more: 150 + 40 + 50 = 240.
:::

:::quiz
Buckets: `le=0.1` 50, `le=0.2` 90, `le=+Inf` 100. What does `histogram_quantile(0.95, ...)` return?

- [ ] 0.19
- [x] 0.2
- [ ] +Inf
- [ ] 0.195

The rank is 95, which falls in the `+Inf` bucket (90 < 95 <= 100). The estimate is then the largest finite
bound, 0.2. If 0.2 s is your SLO threshold, you can't tell how slow those 10% really were.
:::

:::exercise Counter increase with resets {medium}
Compute `increase` and `rate` over a counter's samples, handling resets (without Prometheus's
extrapolation).

**Input:** blocks starting with `series NAME`, followed by samples `T VALUE` (time in seconds, increasing;
non-negative integer values).

**Rules:** for consecutive samples `a` then `b`: if `b >= a` the increase is `b - a`, else it is a **reset**
and the increase is `b`. The rate is the total increase divided by `(last time - first time)`.

**Output** per series: `NAME: increase X over S s, rate R/s, resets K` with `R` printed with 3 decimals. A
series with fewer than two samples prints `NAME: not enough samples`.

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
#include <iomanip>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

void report(const std::string& name, const std::vector<std::pair<long, long>>& s) {
    if (name.empty()) return;
    if (s.size() < 2) { std::cout << name << ": not enough samples\n"; return; }
    long increase = 0, resets = 0;
    for (std::size_t i = 1; i < s.size(); ++i) {
        if (s[i].second >= s[i - 1].second) increase += s[i].second - s[i - 1].second;
        else { increase += s[i].second; ++resets; }
    }
    long span = s.back().first - s.front().first;
    std::cout << name << ": increase " << increase << " over " << span << " s, rate " << std::fixed << std::setprecision(3)
              << static_cast<double>(increase) / static_cast<double>(span) << "/s, resets " << resets << '\n';
}

int main() {
    std::string word, name;
    std::vector<std::pair<long, long>> samples;
    while (std::cin >> word) {
        if (word == "series") {
            report(name, samples);
            std::cin >> name;
            samples.clear();
        } else {
            long v;
            std::cin >> v;
            samples.push_back({std::stol(word), v});
        }
    }
    report(name, samples);
}
```

```hint
Only the **pair** of neighbouring samples matters for each step: a drop means the counter restarted from 0,
so the whole new value is new increase.
```

```stdin
series http_requests_total
0 100
15 250
30 40
45 90
series errors_total
0 7
60 7
120 9
```

```expected
http_requests_total: increase 240 over 45 s, rate 5.333/s, resets 1
errors_total: increase 2 over 120 s, rate 0.017/s, resets 0
```

```stdin
series lonely
0 5
series restarts
0 1000
10 0
20 0
30 8
```

```expected hidden
lonely: not enough samples
restarts: increase 8 over 30 s, rate 0.267/s, resets 1
```
:::

:::exercise histogram_quantile {medium}
Estimate quantiles from cumulative histogram buckets exactly the way Prometheus's `histogram_quantile` does.

**Input:** bucket lines `bucket LE COUNT` (upper bound and cumulative count, in any order; `LE` is a number or
`+Inf`), then query lines `quantile Q`.

**Algorithm:** sort buckets by bound. If there is no `+Inf` bucket, or fewer than two buckets, the answer is
`NaN`. If `Q < 0` the answer is `-Inf`; if `Q > 1`, `+Inf`. Let `total` be the `+Inf` count; if it is 0, the
answer is `NaN`. `rank = Q * total`. Find the first bucket `b` with `count >= rank`. If `b` is the `+Inf`
bucket, return the largest finite bound. Otherwise the lower bound is 0 for the first bucket (or the bucket's
own bound if that is `<= 0`, which is then returned directly), else the previous bucket's bound; interpolate:
`lower + (upper - lower) * (rank - prevCount) / (count - prevCount)`, where `prevCount` is the previous
bucket's count (0 for the first).

**Output:** `quantile Q = VALUE` with the value printed with 4 decimals, or `NaN`, `+Inf`, `-Inf`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind, a;
    while (std::cin >> kind >> a) {
        if (kind == "quantile") std::cout << "quantile " << a << " = NaN\n";
    }
}
```

```cpp solution
#include <algorithm>
#include <cstdio>
#include <iostream>
#include <limits>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::vector<std::pair<double, double>> buckets;
    std::string kind, a;
    const double inf = std::numeric_limits<double>::infinity();
    while (std::cin >> kind >> a) {
        if (kind == "bucket") {
            double count;
            std::cin >> count;
            buckets.push_back({a == "+Inf" ? inf : std::stod(a), count});
            std::sort(buckets.begin(), buckets.end());
            continue;
        }
        double q = std::stod(a);
        std::cout << "quantile " << a << " = ";
        if (buckets.size() < 2 || buckets.back().first != inf) { std::cout << "NaN\n"; continue; }
        if (q < 0) { std::cout << "-Inf\n"; continue; }
        if (q > 1) { std::cout << "+Inf\n"; continue; }
        double total = buckets.back().second;
        if (total == 0) { std::cout << "NaN\n"; continue; }
        double rank = q * total;
        std::size_t b = 0;
        while (b < buckets.size() && buckets[b].second < rank) ++b;
        double result;
        if (b == buckets.size() - 1) {
            result = buckets[b - 1].first;
        } else if (b == 0 && buckets[0].first <= 0) {
            result = buckets[0].first;
        } else {
            double lower = b == 0 ? 0 : buckets[b - 1].first;
            double prev = b == 0 ? 0 : buckets[b - 1].second;
            double upper = buckets[b].first, count = buckets[b].second;
            result = lower + (upper - lower) * (rank - prev) / (count - prev);
        }
        char buf[64];
        std::snprintf(buf, sizeof buf, "%.4f", result);
        std::cout << buf << '\n';
    }
}
```

```hint
Store buckets as `(bound, count)` pairs with `+Inf` as `std::numeric_limits<double>::infinity()`; then a
plain `std::sort` orders them correctly.
```

```hint
"The first bucket with `count >= rank`" is a linear scan. The `+Inf` case and the interpolation case are
the only two you need for most inputs; the others are edge cases the hidden test checks.
```

```stdin
bucket 0.05 8123
bucket 0.1 9645
bucket 0.25 10301
bucket +Inf 10449
quantile 0.5
quantile 0.9
quantile 0.99
quantile 0.95
```

```expected
quantile 0.5 = 0.0322
quantile 0.9 = 0.0921
quantile 0.99 = 0.2500
quantile 0.95 = 0.1644
```

```stdin
bucket +Inf 100
bucket 0.2 90
bucket 0.1 50
quantile 0.25
quantile 0.6
quantile 0.9
quantile 1.5
quantile -1
```

```expected
quantile 0.25 = 0.0500
quantile 0.6 = 0.1250
quantile 0.9 = 0.2000
quantile 1.5 = +Inf
quantile -1 = -Inf
```

```stdin
bucket 1 0
bucket +Inf 0
quantile 0.5
```

```expected hidden
quantile 0.5 = NaN
```

```stdin
bucket 2 10
bucket 4 20
quantile 0.5
```

```expected hidden
quantile 0.5 = NaN
```

```stdin
bucket -1 4
bucket 0 6
bucket +Inf 8
quantile 0.25
quantile 0.625
quantile 0.8
```

```expected hidden
quantile 0.25 = -1.0000
quantile 0.625 = -0.5000
quantile 0.8 = 0.0000
```
:::

:::exercise Prometheus text-format parser {hard}
Parse and validate the Prometheus text exposition format.

**Input:** exposition text. Line kinds:

- empty lines, and comments starting with `#` that are not `# HELP` / `# TYPE`: ignored
- `# HELP NAME TEXT`: ignored apart from validating `NAME`
- `# TYPE NAME TYPE` with `TYPE` one of `counter`, `gauge`, `histogram`, `summary`, `untyped`
- samples: `NAME` or `NAME{LABELS}`, a space, a value, and optionally a space and an integer timestamp.
  `LABELS` is a comma-separated list of `label="value"` (a trailing comma is allowed); values may contain
  `\\`, `\"` and `\n` escapes.

**Validation,** report `line N: ERROR` and skip the line:

- `invalid metric name` (must match `[a-zA-Z_:][a-zA-Z0-9_:]*`)
- `invalid label name` (must match `[a-zA-Z_][a-zA-Z0-9_]*`)
- `bad label syntax` (missing `=`, `"`, closing `}` or an unterminated value)
- `invalid value` (a value must be a decimal float like `1`, `-2.5`, `1e3`, or `+Inf`, `-Inf`, `NaN`)
- `invalid timestamp` (must be an integer)
- `duplicate series` (same name and the same label set, in any order, seen before)
- `invalid TYPE` (unknown type, or a second `TYPE` line for the same name)

**Families:** a sample belongs to family `F` if its name is `F`, or if `F` was declared `histogram` and the
name is `F_bucket`, `F_sum` or `F_count` (likewise `summary` with `F_sum` / `F_count`). Families without a
`TYPE` are `untyped`.

**Output:** the errors in line order, then for each family in order of first appearance (a `TYPE` line counts
as an appearance): `FAMILY TYPE: N sample(s)`, then each of its samples in input order as
`  NAME{k="v",...} VALUE` with labels **sorted by name**, values re-escaped, no braces when there are no
labels, and the value exactly as written.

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
#include <cctype>
#include <iostream>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

bool validName(const std::string& s, bool colon) {
    if (s.empty()) return false;
    for (std::size_t i = 0; i < s.size(); ++i) {
        unsigned char c = static_cast<unsigned char>(s[i]);
        bool ok = std::isalpha(c) || c == '_' || (colon && c == ':') || (i > 0 && std::isdigit(c));
        if (!ok) return false;
    }
    return true;
}

bool validValue(const std::string& v) {
    if (v == "+Inf" || v == "-Inf" || v == "NaN") return true;
    std::size_t i = 0;
    if (i < v.size() && (v[i] == '+' || v[i] == '-')) ++i;
    std::size_t digits = 0;
    while (i < v.size() && std::isdigit(static_cast<unsigned char>(v[i]))) { ++i; ++digits; }
    if (i < v.size() && v[i] == '.') {
        ++i;
        while (i < v.size() && std::isdigit(static_cast<unsigned char>(v[i]))) { ++i; ++digits; }
    }
    if (digits == 0) return false;
    if (i < v.size() && (v[i] == 'e' || v[i] == 'E')) {
        ++i;
        if (i < v.size() && (v[i] == '+' || v[i] == '-')) ++i;
        std::size_t exp = 0;
        while (i < v.size() && std::isdigit(static_cast<unsigned char>(v[i]))) { ++i; ++exp; }
        if (exp == 0) return false;
    }
    return i == v.size();
}

std::string escape(const std::string& s) {
    std::string out;
    for (char c : s) {
        if (c == '\\') out += "\\\\";
        else if (c == '"') out += "\\\"";
        else if (c == '\n') out += "\\n";
        else out += c;
    }
    return out;
}

struct Family {
    std::string type = "untyped";
    std::vector<std::string> samples;
};

int main() {
    std::vector<std::string> order;
    std::map<std::string, Family> families;
    std::set<std::string> typed, seen;
    std::vector<std::string> errors;
    auto family = [&](const std::string& name) -> Family& {
        if (!families.count(name)) order.push_back(name);
        return families[name];
    };
    std::string line;
    int n = 0;
    while (std::getline(std::cin, line)) {
        ++n;
        auto err = [&](const std::string& e) { errors.push_back("line " + std::to_string(n) + ": " + e); };
        if (line.empty()) continue;
        if (line[0] == '#') {
            std::istringstream in(line);
            std::string hash, kw, name, type;
            in >> hash >> kw >> name >> type;
            if (kw != "HELP" && kw != "TYPE") continue;
            if (!validName(name, true)) { err("invalid metric name"); continue; }
            if (kw == "TYPE") {
                static const std::set<std::string> types = {"counter", "gauge", "histogram", "summary", "untyped"};
                if (!types.count(type) || typed.count(name)) { err("invalid TYPE"); continue; }
                typed.insert(name);
                family(name).type = type;
            }
            continue;
        }
        std::size_t i = 0;
        while (i < line.size() && line[i] != '{' && line[i] != ' ') ++i;
        std::string name = line.substr(0, i);
        if (!validName(name, true)) { err("invalid metric name"); continue; }
        std::map<std::string, std::string> labels;
        bool bad = false;
        std::string badWhy;
        if (i < line.size() && line[i] == '{') {
            ++i;
            while (!bad) {
                while (i < line.size() && line[i] == ' ') ++i;
                if (i < line.size() && line[i] == '}') { ++i; break; }
                std::size_t eq = line.find('=', i);
                if (eq == std::string::npos) { bad = true; badWhy = "bad label syntax"; break; }
                std::string lname = line.substr(i, eq - i);
                while (!lname.empty() && lname.back() == ' ') lname.pop_back();
                if (!validName(lname, false)) { bad = true; badWhy = "invalid label name"; break; }
                i = eq + 1;
                if (i >= line.size() || line[i] != '"') { bad = true; badWhy = "bad label syntax"; break; }
                ++i;
                std::string value;
                bool closed = false;
                while (i < line.size()) {
                    char c = line[i++];
                    if (c == '\\' && i < line.size()) {
                        char e = line[i++];
                        value += e == 'n' ? '\n' : e;
                    } else if (c == '"') { closed = true; break; }
                    else value += c;
                }
                if (!closed) { bad = true; badWhy = "bad label syntax"; break; }
                labels[lname] = value;
                if (i < line.size() && line[i] == ',') ++i;
                else if (i < line.size() && line[i] == '}') { ++i; break; }
                else { bad = true; badWhy = "bad label syntax"; break; }
            }
        }
        if (bad) { err(badWhy); continue; }
        std::istringstream rest(line.substr(i));
        std::string value, ts, extra;
        rest >> value >> ts >> extra;
        if (!validValue(value) || !extra.empty()) { err("invalid value"); continue; }
        if (!ts.empty()) {
            std::size_t k = (ts[0] == '-') ? 1 : 0;
            if (k == ts.size() || ts.find_first_not_of("0123456789", k) != std::string::npos) { err("invalid timestamp"); continue; }
        }
        std::string series = name + "{";
        bool first = true;
        for (const auto& [k, v] : labels) {
            series += (first ? "" : ",") + k + "=\"" + escape(v) + "\"";
            first = false;
        }
        series += "}";
        if (!seen.insert(series).second) { err("duplicate series"); continue; }
        std::string fam = name;
        for (const char* suffix : {"_bucket", "_sum", "_count"}) {
            std::string s = suffix;
            if (name.size() > s.size() && name.compare(name.size() - s.size(), s.size(), s) == 0) {
                std::string base = name.substr(0, name.size() - s.size());
                if (families.count(base) && (families[base].type == "histogram" || (families[base].type == "summary" && s != "_bucket")))
                    fam = base;
            }
        }
        family(fam).samples.push_back("  " + (labels.empty() ? name : series) + " " + value);
    }
    for (const auto& e : errors) std::cout << e << '\n';
    for (const auto& f : order) {
        const Family& fam = families[f];
        std::cout << f << ' ' << fam.type << ": " << fam.samples.size() << " sample(s)\n";
        for (const auto& s : fam.samples) std::cout << s << '\n';
    }
}
```

```hint
Write the label parser as a small state machine over characters: read a name up to `=`, expect `"`, read the
value handling `\` escapes until the closing `"`, then expect `,` or `}`.
```

```hint
Use the canonical form (name plus labels sorted by name, which `std::map` gives you) both for printing and as
the key for duplicate detection: `{a="1",b="2"}` and `{b="2",a="1"}` are the same series.
```

```stdin
# HELP http_requests_total Requests handled.
# TYPE http_requests_total counter
http_requests_total{route="/api/orders",code="2xx"} 10432
http_requests_total{code="5xx",route="/api/orders"} 17 1764496800000
# TYPE latency_seconds histogram
latency_seconds_bucket{le="0.1"} 50
latency_seconds_bucket{le="+Inf"} 100
latency_seconds_sum 7.25
latency_seconds_count 100
process_start_time_seconds 1.7644968e9
```

```expected
http_requests_total counter: 2 sample(s)
  http_requests_total{code="2xx",route="/api/orders"} 10432
  http_requests_total{code="5xx",route="/api/orders"} 17
latency_seconds histogram: 4 sample(s)
  latency_seconds_bucket{le="0.1"} 50
  latency_seconds_bucket{le="+Inf"} 100
  latency_seconds_sum 7.25
  latency_seconds_count 100
process_start_time_seconds untyped: 1 sample(s)
  process_start_time_seconds 1.7644968e9
```

```stdin
# TYPE temp gauge
# TYPE temp counter
temp{room="lab \"A\"",} -3.5
temp{room="lab \"A\""} 4
temp{1room="x"} 1
temp{room="x} 1
temp{room=x} 1
2fast 1
temp{room="y"} abc
temp{room="z"} 1 12.5
temp{room="w"} NaN
up 1
# TYPE broken nonsense
```

```expected
line 2: invalid TYPE
line 4: duplicate series
line 5: invalid label name
line 6: bad label syntax
line 7: bad label syntax
line 8: invalid metric name
line 9: invalid value
line 10: invalid timestamp
line 13: invalid TYPE
temp gauge: 2 sample(s)
  temp{room="lab \"A\""} -3.5
  temp{room="w"} NaN
up untyped: 1 sample(s)
  up 1
```

```stdin
# a free comment
rpc_seconds_count 3
# TYPE rpc_seconds summary
rpc_seconds_sum 1.5
rpc_seconds_count 3
rpc_seconds{quantile="0.99"} 0.9
rpc_seconds_bucket{le="1"} 2
x{path="a\\b\nc"} +Inf
```

```expected hidden
line 5: duplicate series
rpc_seconds_count untyped: 1 sample(s)
  rpc_seconds_count 3
rpc_seconds summary: 2 sample(s)
  rpc_seconds_sum 1.5
  rpc_seconds{quantile="0.99"} 0.9
rpc_seconds_bucket untyped: 1 sample(s)
  rpc_seconds_bucket{le="1"} 2
x untyped: 1 sample(s)
  x{path="a\\b\nc"} +Inf
```
:::
