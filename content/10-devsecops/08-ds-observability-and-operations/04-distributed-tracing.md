---
title: Distributed Tracing
summary: Traces and spans, W3C trace context propagation across services, instrumenting C++ with OpenTelemetry, head and tail sampling, reading span trees, self time, and finding a request's critical path.
---

A request to a modern system fans out: the gateway calls the order service, which calls inventory and
payments in parallel, which call databases and caches. When the request takes 2 seconds, metrics tell you
*that* it's slow; a **trace** tells you *where*.

## Traces and spans

A **trace** is the record of one request. It is a tree of **spans**; each span is one timed operation with:

- a **trace ID** (shared by every span of the request) and its own **span ID**;
- its **parent span ID** (none for the root);
- a name (`GET /orders/{id}`, `SELECT orders`, `inventory.Reserve`), a start and end time, a **status**
  (ok/error), and **attributes** (`http.response.status_code=503`, `db.system=postgresql`);
- optional **events** (timestamped log-like annotations, e.g. an exception) and **links** to other traces.

Each service sends its spans to a collector independently; the back end (Jaeger, Tempo, Zipkin or a
commercial tool) reassembles them by trace ID.

## Context propagation

For spans from different services to join one trace, the trace context must travel with the request. The
**W3C Trace Context** standard defines the `traceparent` HTTP header:

```text
traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
             |  |                                |                |
          version  trace ID (16 bytes, hex)     parent span ID   flags (01 = sampled)
```

On an incoming request, a service reads `traceparent`, starts a server span as a **child** of that parent
span ID, and on each outgoing call sends a new `traceparent` with the **same trace ID** and its own
client span's ID as the parent. Messaging systems carry the same fields in message headers. A companion
`tracestate` header carries vendor-specific data, and **baggage** carries application key-value pairs
(never put secrets or personal data in baggage: it is sent to every downstream service, including third
parties).

> **Warning:** Treat incoming trace headers as untrusted input. Validate the format strictly, and at your
> trust boundary (the public edge) consider starting a new trace instead of continuing an external one, so
> that outsiders can't force sampling or correlate your internal traces.

## Instrumenting C++

The OpenTelemetry C++ SDK provides the tracer API; libraries for gRPC, HTTP clients and servers, and
databases may be instrumented for you. A manual span looks like this (not compiled here, since it needs the
SDK):

```cpp
auto tracer = opentelemetry::trace::Provider::GetTracerProvider()->GetTracer("checkout", "1.4.2");
auto span = tracer->StartSpan("inventory.Reserve", {{"order.items", itemCount}});
auto scope = tracer->WithActiveSpan(span);   // child spans and log correlation pick this up
// ... do the work ...
if (!ok) span->SetStatus(opentelemetry::trace::StatusCode::kError, "reservation failed");
span->End();
```

Keep span names low-cardinality (`GET /orders/{id}`, not `GET /orders/81723`) and put identifiers in
attributes.

## Sampling

Tracing every request of a busy service is expensive. Two strategies:

- **Head sampling**: decide at the root, e.g. keep 1%, and propagate the decision in the `sampled` flag so
  every service agrees. Cheap, but it decides before knowing whether the request will be interesting.
- **Tail sampling**: buffer all spans of a trace in the collector until it completes, then keep it if it
  had an error, was slow, or matched a rule, plus a small random share of the rest. It keeps the traces
  you actually want, at the cost of buffering. (The challenges implement a tail sampler.)

Sampling decisions should be **deterministic functions of the trace ID** (hash it and compare with a
threshold), so that different collectors make the same decision for the same trace.

## Reading a trace: self time and the critical path

A span's **duration** includes its children. Its **self time** is the part not covered by any child: time the
service spent in its own code (or waiting on something uninstrumented). With children running in parallel,
compute the **union** of their intervals, not the sum:

```cpp run
#include <algorithm>
#include <iostream>
#include <utility>
#include <vector>

long selfTime(long start, long end, std::vector<std::pair<long, long>> children) {
    std::sort(children.begin(), children.end());
    long covered = 0, curStart = 0, curEnd = -1;
    for (auto [s, e] : children) {
        s = std::max(s, start);
        e = std::min(e, end);
        if (s >= e) continue;
        if (s > curEnd) { covered += std::max(0L, curEnd - curStart); curStart = s; curEnd = e; }
        else curEnd = std::max(curEnd, e);
    }
    covered += std::max(0L, curEnd - curStart);
    return (end - start) - covered;
}

int main() {
    // checkout span 0-200 ms with inventory 10-90 and payments 40-150 in parallel, then email 160-180
    std::cout << "self time: " << selfTime(0, 200, {{10, 90}, {40, 150}, {160, 180}}) << " ms\n";
    std::cout << "naive (sum of children): " << 200 - (80 + 110 + 20) << " ms\n";
}
```

```output
self time: 40 ms
naive (sum of children): -10 ms
```

The **critical path** is the chain of work that determined the request's end-to-end latency: walking back
from the root's end, at each moment the span that the parent was actually waiting for. Shortening work that
is **not** on the critical path (a parallel call that finished early) doesn't make the request faster at all.
Trace viewers highlight it because it answers the question "what should we optimise?".

:::quiz
A service receives `traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01` and calls a
downstream service from its client span with ID `b7ad6b7169203331`. What does it send?

- [ ] `00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01`
- [x] `00-4bf92f3577b34da6a3ce929d0e0e4736-b7ad6b7169203331-01`
- [ ] `00-b7ad6b7169203331b7ad6b7169203331-00f067aa0ba902b7-01`
- [ ] a new random trace ID with the same parent

Same trace ID, the caller's own span as the new parent, and the sampling decision passed along.
:::

:::quiz
A root span runs 0-100 ms. Its children: `db` 5-60 ms and `cache` 10-20 ms (in parallel with `db`), then
`render` 60-95 ms. Which spans are on the critical path?

- [x] `db`
- [ ] `cache`
- [x] `render`
- [x] the root itself (for 0-5 and 95-100 ms)

`cache` finished while `db` was still running, so speeding it up changes nothing. The root's own time at
the start and end is also on the path.
:::

:::exercise Parse and propagate traceparent {easy}
Validate incoming W3C `traceparent` headers and produce the header for an outgoing call.

**Input:** lines `TRACEPARENT NEWSPANID`.

**Validation,** first failure wins:

1. split on `-`: version `00` needs exactly 4 parts; any other version at least 4 (extra parts are ignored);
   the part lengths must be 2, 32, 16 and 2. Else `wrong format`.
2. all four parts must be lowercase hexadecimal (`0-9a-f`), else `not lowercase hex`
3. version `ff` is `invalid version`
4. an all-zero trace ID is `zero trace id`; an all-zero parent ID is `zero parent id`

**Output:** `invalid (REASON)`, or `trace T parent P sampled yes|no -> 00-T-NEWSPANID-FF` where the sampled
bit is bit 0 of the flags and `FF` is `01` if sampled, else `00` (other flag bits are not propagated).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string header, span;
    while (std::cin >> header >> span) {
        std::cout << "invalid (wrong format)\n";
    }
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string header, span;
    while (std::cin >> header >> span) {
        std::vector<std::string> parts;
        std::istringstream in(header);
        for (std::string p; std::getline(in, p, '-');) parts.push_back(p);
        auto hex = [](const std::string& s) { return s.find_first_not_of("0123456789abcdef") == std::string::npos; };
        auto zero = [](const std::string& s) { return s.find_first_not_of('0') == std::string::npos; };
        std::string reason;
        if (parts.size() < 4 || (parts[0] == "00" && parts.size() != 4) || parts[0].size() != 2 ||
            parts[1].size() != 32 || parts[2].size() != 16 || parts[3].size() != 2)
            reason = "wrong format";
        else if (!hex(parts[0]) || !hex(parts[1]) || !hex(parts[2]) || !hex(parts[3])) reason = "not lowercase hex";
        else if (parts[0] == "ff") reason = "invalid version";
        else if (zero(parts[1])) reason = "zero trace id";
        else if (zero(parts[2])) reason = "zero parent id";
        if (!reason.empty()) { std::cout << "invalid (" << reason << ")\n"; continue; }
        bool sampled = std::stoi(parts[3], nullptr, 16) & 1;
        std::cout << "trace " << parts[1] << " parent " << parts[2] << " sampled " << (sampled ? "yes" : "no")
                  << " -> 00-" << parts[1] << '-' << span << '-' << (sampled ? "01" : "00") << '\n';
    }
}
```

```hint
Split with `std::getline(stream, part, '-')`. Check the length rules before looking at the characters, so
that the reasons come out in the specified order.
```

```stdin
00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01 b7ad6b7169203331
00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00 b7ad6b7169203331
00-4BF92F3577B34DA6A3CE929D0E0E4736-00f067aa0ba902b7-01 b7ad6b7169203331
00-00000000000000000000000000000000-00f067aa0ba902b7-01 b7ad6b7169203331
00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7 b7ad6b7169203331
```

```expected
trace 4bf92f3577b34da6a3ce929d0e0e4736 parent 00f067aa0ba902b7 sampled yes -> 00-4bf92f3577b34da6a3ce929d0e0e4736-b7ad6b7169203331-01
trace 4bf92f3577b34da6a3ce929d0e0e4736 parent 00f067aa0ba902b7 sampled no -> 00-4bf92f3577b34da6a3ce929d0e0e4736-b7ad6b7169203331-00
invalid (not lowercase hex)
invalid (zero trace id)
invalid (wrong format)
```

```stdin
01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-03-extra b7ad6b7169203331
ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01 b7ad6b7169203331
00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01 b7ad6b7169203331
00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01-x b7ad6b7169203331
```

```expected hidden
trace 4bf92f3577b34da6a3ce929d0e0e4736 parent 00f067aa0ba902b7 sampled yes -> 00-4bf92f3577b34da6a3ce929d0e0e4736-b7ad6b7169203331-01
invalid (invalid version)
invalid (zero parent id)
invalid (wrong format)
```
:::

:::exercise Span tree with self time {medium}
Assemble spans into trace trees and print them with durations and self times.

**Input:** lines `span ID PARENT SERVICE NAME START END` (milliseconds; `PARENT` is `-` for a root).

**Output:** each root (spans with parent `-`), ordered by start time then ID, printed as a tree: one line
per span, indented by two spaces per level, `NAME [SERVICE] START-END (D ms, self S ms)`, with children
ordered by start then ID. Self time is the duration minus the length of the **union** of the children's
intervals clipped to the span. Then, if any spans have a parent that doesn't exist, a line `orphans:` followed
by each such span's subtree (orphans ordered by start then ID) printed in the same way at indentation level 1.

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
#include <algorithm>
#include <functional>
#include <iostream>
#include <map>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

struct Span {
    std::string id, parent, service, name;
    long start, end;
};

int main() {
    std::map<std::string, Span> spans;
    std::string word;
    while (std::cin >> word) {
        Span s;
        std::cin >> s.id >> s.parent >> s.service >> s.name >> s.start >> s.end;
        spans[s.id] = s;
    }
    std::map<std::string, std::vector<std::string>> children;
    std::vector<std::string> roots, orphans;
    for (const auto& [id, s] : spans) {
        if (s.parent == "-") roots.push_back(id);
        else if (!spans.count(s.parent)) orphans.push_back(id);
        else children[s.parent].push_back(id);
    }
    auto byStart = [&](const std::string& a, const std::string& b) {
        return std::tie(spans[a].start, a) < std::tie(spans[b].start, b);
    };
    std::sort(roots.begin(), roots.end(), byStart);
    std::sort(orphans.begin(), orphans.end(), byStart);
    for (auto& [id, c] : children) std::sort(c.begin(), c.end(), byStart);
    std::function<void(const std::string&, int)> print = [&](const std::string& id, int depth) {
        const Span& s = spans[id];
        std::vector<std::pair<long, long>> iv;
        for (const auto& c : children[id]) iv.push_back({std::max(spans[c].start, s.start), std::min(spans[c].end, s.end)});
        std::sort(iv.begin(), iv.end());
        long covered = 0, cs = 0, ce = -1;
        bool any = false;
        for (auto [a, b] : iv) {
            if (a >= b) continue;
            if (!any || a > ce) { if (any) covered += ce - cs; cs = a; ce = b; any = true; }
            else ce = std::max(ce, b);
        }
        if (any) covered += ce - cs;
        std::cout << std::string(2 * depth, ' ') << s.name << " [" << s.service << "] " << s.start << '-' << s.end << " ("
                  << s.end - s.start << " ms, self " << (s.end - s.start) - covered << " ms)\n";
        for (const auto& c : children[id]) print(c, depth + 1);
    };
    for (const auto& r : roots) print(r, 0);
    if (!orphans.empty()) {
        std::cout << "orphans:\n";
        for (const auto& o : orphans) print(o, 1);
    }
}
```

```hint
Build a `children` map from parent ID to child IDs, then print recursively. Sorting each child list by
`(start, id)` once is enough.
```

```hint
For the union of intervals: sort them by start, then sweep, extending the current merged interval while the
next one overlaps it.
```

```stdin
span a1 - gateway GET_/checkout 0 200
span b2 a1 checkout Checkout 5 195
span c3 b2 inventory Reserve 10 90
span d4 b2 payments Charge 40 150
span e5 d4 payments-db INSERT 60 100
span f6 b2 email Send 160 180
```

```expected
GET_/checkout [gateway] 0-200 (200 ms, self 10 ms)
  Checkout [checkout] 5-195 (190 ms, self 30 ms)
    Reserve [inventory] 10-90 (80 ms, self 80 ms)
    Charge [payments] 40-150 (110 ms, self 70 ms)
      INSERT [payments-db] 60-100 (40 ms, self 40 ms)
    Send [email] 160-180 (20 ms, self 20 ms)
```

```stdin
span r - api Root 0 50
span x zz worker Lost 20 30
span y x worker LostChild 22 25
span q - api Root2 0 10
span k r api Overrun 40 70
```

```expected hidden
Root2 [api] 0-10 (10 ms, self 10 ms)
Root [api] 0-50 (50 ms, self 40 ms)
  Overrun [api] 40-70 (30 ms, self 30 ms)
orphans:
  Lost [worker] 20-30 (10 ms, self 7 ms)
    LostChild [worker] 22-25 (3 ms, self 3 ms)
```
:::

:::exercise Trace critical path {hard}
Find the critical path of a trace: the sequence of span segments that determined its end-to-end latency.

**Input:** span lines as in the previous exercise. There is exactly one root.

**Algorithm** `CP(S, limit, floor)` (start with the root, `limit = root end`, `floor = root start`):

```text
start = max(S.start, floor)          -- a child can't be on the path before its parent started
cursor = min(S.end, limit)
loop:
    candidates = children C of S with C.start < cursor and C.end > start
    if there are none:
        if cursor > start: emit segment (S, start, cursor)
        stop
    pick the candidate with the largest min(C.end, cursor);
        ties: the larger C.start, then the smaller ID
    e = min(C.end, cursor)
    if e < cursor: emit segment (S, e, cursor)      -- S itself was working
    CP(C, e, start)
    cursor = max(C.start, start)
    if cursor <= start: stop
```

**Output:** the segments sorted by start time, one per line: `[A, B) NAME` (segments of zero length are never
emitted). Then `critical path: T ms` (the sum of segment lengths) and, for each span name on the path
ordered by total time descending then name, `  NAME: X ms (P%)` with `P = floor(100 * X / T)`.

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
#include <algorithm>
#include <functional>
#include <iostream>
#include <map>
#include <string>
#include <tuple>
#include <vector>

struct Span {
    std::string id, parent, service, name;
    long start, end;
};

struct Segment {
    long a, b;
    std::string name;
};

int main() {
    std::map<std::string, Span> spans;
    std::string word, root;
    while (std::cin >> word) {
        Span s;
        std::cin >> s.id >> s.parent >> s.service >> s.name >> s.start >> s.end;
        spans[s.id] = s;
        if (s.parent == "-") root = s.id;
    }
    std::map<std::string, std::vector<std::string>> children;
    for (const auto& [id, s] : spans)
        if (s.parent != "-") children[s.parent].push_back(id);
    std::vector<Segment> segs;
    std::function<void(const std::string&, long, long)> cp = [&](const std::string& id, long limit, long floor) {
        const Span& s = spans[id];
        const long start = std::max(s.start, floor);
        long cursor = std::min(s.end, limit);
        for (;;) {
            const Span* best = nullptr;
            for (const auto& cid : children[id]) {
                const Span& c = spans[cid];
                if (c.start >= cursor || c.end <= start) continue;
                if (!best) { best = &c; continue; }
                auto key = [&](const Span& x) { return std::make_tuple(std::min(x.end, cursor), x.start); };
                if (key(c) > key(*best) || (key(c) == key(*best) && c.id < best->id)) best = &c;
            }
            if (!best) {
                if (cursor > start) segs.push_back({start, cursor, s.name});
                return;
            }
            long e = std::min(best->end, cursor);
            if (e < cursor) segs.push_back({e, cursor, s.name});
            cp(best->id, e, start);
            cursor = std::max(best->start, start);
            if (cursor <= start) return;
        }
    };
    cp(root, spans[root].end, spans[root].start);
    std::sort(segs.begin(), segs.end(), [](const Segment& x, const Segment& y) { return x.a < y.a; });
    long total = 0;
    std::map<std::string, long> per;
    for (const auto& g : segs) {
        if (g.b <= g.a) continue;
        std::cout << '[' << g.a << ", " << g.b << ") " << g.name << '\n';
        total += g.b - g.a;
        per[g.name] += g.b - g.a;
    }
    std::vector<std::pair<std::string, long>> rows(per.begin(), per.end());
    std::sort(rows.begin(), rows.end(), [](const auto& x, const auto& y) {
        return x.second != y.second ? x.second > y.second : x.first < y.first;
    });
    std::cout << "critical path: " << total << " ms\n";
    for (const auto& [name, ms] : rows) std::cout << "  " << name << ": " << ms << " ms (" << (total ? 100 * ms / total : 0) << "%)\n";
}
```

```hint
Implement `CP` exactly as written, recursively. Collect segments in a vector as they are emitted (they come
out in reverse time order) and sort them at the end.
```

```hint
A child that overruns its parent (ends after it) is clipped by `min(C.end, cursor)`; a child that started
before its parent is clipped by the `floor`. Clock skew between services makes both happen in
real traces.
```

```stdin
span a1 - gateway GET_/checkout 0 200
span b2 a1 checkout Checkout 5 195
span c3 b2 inventory Reserve 10 90
span d4 b2 payments Charge 40 150
span e5 d4 payments-db INSERT 60 100
span f6 b2 email Send 160 180
```

```expected
[0, 5) GET_/checkout
[5, 10) Checkout
[10, 40) Reserve
[40, 60) Charge
[60, 100) INSERT
[100, 150) Charge
[150, 160) Checkout
[160, 180) Send
[180, 195) Checkout
[195, 200) GET_/checkout
critical path: 200 ms
  Charge: 70 ms (35%)
  INSERT: 40 ms (20%)
  Checkout: 30 ms (15%)
  Reserve: 30 ms (15%)
  Send: 20 ms (10%)
  GET_/checkout: 10 ms (5%)
```

```stdin
span r - api Root 0 100
span x r api Db 5 60
span y r api Cache 10 20
span z r api Render 60 95
```

```expected
[0, 5) Root
[5, 60) Db
[60, 95) Render
[95, 100) Root
critical path: 100 ms
  Db: 55 ms (55%)
  Render: 35 ms (35%)
  Root: 10 ms (10%)
```

```stdin
span r - api Root 10 100
span early r api Skewed 0 30
span late r api Overrun 50 130
span t1 late api Tie1 60 80
span t2 late api Tie2 60 80
```

```expected hidden
[10, 30) Skewed
[30, 50) Root
[50, 60) Overrun
[60, 80) Tie1
[80, 100) Overrun
critical path: 90 ms
  Overrun: 30 ms (33%)
  Root: 20 ms (22%)
  Skewed: 20 ms (22%)
  Tie1: 20 ms (22%)
```
:::
