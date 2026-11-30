---
title: Observability and Cost Accounting
summary: Seeing what agents actually did - structured logs, traces and spans with OpenTelemetry's GenAI conventions, counting tokens exactly once, and computing cost per session from usage records and a price table.
---

An agent run is a long, branching, non-deterministic process. When a user reports "it did something weird
yesterday", or the monthly bill doubles, you need to reconstruct what happened from records. Build those
records in from the start; adding them after an incident is too late for that incident.

## Structured logs

Log **events, not prose**: one JSON object per line, with the same core fields every time, so that you can
filter and aggregate them with tools instead of reading them.

```json
{"ts":1714000012,"session":"s-81f2","turn":4,"event":"tool_call","tool":"bash","duration_ms":2310,"status":"error","exit_code":1}
{"ts":1714000015,"session":"s-81f2","turn":5,"event":"model_call","model":"claude-opus-5-5","input_tokens":18234,"output_tokens":412,"stop_reason":"tool_use"}
```

- Every line carries the **session id** (and a turn or step number), so one run can be pulled out of
  millions of lines.
- Durations, token counts and status codes are **numbers and enums**, not text inside a message.
- Secrets never reach the log: drop or redact sensitive fields before writing (lesson 3).
- Decide deliberately whether to log **content** (prompts, tool outputs). It is invaluable for debugging and
  building evals, and it is also user data with privacy and retention obligations. Many teams log metadata
  always and content only in sampled, access-controlled storage.

## Traces and spans

A log line is a point in time; most questions are about **intervals and nesting**: which tool call made this
turn slow? How much of the session was spent inside the research subagent? A **trace** answers that. It is
a tree of **spans**, each with:

- a `trace_id` shared by the whole run, its own `span_id`, and a `parent_span_id`
- a name (`model_call`, `tool:bash`, `subagent:researcher`), a start and an end time
- attributes (model, token counts, tool name, exit code) and a status

```text
session s-81f2                        0 ms ──────────────────────────── 41,200 ms
├─ model_call (turn 1)                0 ──── 3,100
├─ tool:grep                      3,100 ─ 3,400
├─ subagent:researcher            3,400 ───────────────────── 29,800
│  ├─ model_call                  3,400 ── 6,000
│  ├─ tool:web_fetch              6,000 ───────── 17,500
│  └─ model_call                 17,500 ──── 29,800
└─ model_call (final)            29,800 ─────────── 41,200
```

**OpenTelemetry** is the standard format, with *semantic conventions* for generative AI (attribute names such
as `gen_ai.request.model`, `gen_ai.usage.input_tokens` and `gen_ai.usage.output_tokens`), so traces can go
to whatever backend you already use. The Claude SDKs and the Claude API can emit such spans (currently a
beta feature), and Claude Code and the Agent SDK have their own monitoring and telemetry export; see the
docs for the current options.

> **Pitfall:** Count every token **once**. Usage often appears on several levels of a trace (a request span
> and the model-call spans inside it, or a client-side and a server-side span for the same request), and
> spans can be delivered more than once. Pick one level to sum, and de-duplicate by trace id plus span id.
> Also check what a field includes: in Anthropic's span attributes, `gen_ai.usage.input_tokens` includes
> cache reads and writes, whereas the Messages API response's `usage.input_tokens` excludes them.

## Cost accounting

The cost of a session is a sum over its model calls (plus paid tools and sandbox time). For each call:

```text
cost = input_tokens        * input_price
     + output_tokens       * output_price
     + cache_write_tokens  * input_price * write_multiplier
     + cache_read_tokens   * input_price * read_multiplier
```

Prices are per model, quoted per million tokens, and they **change**: load them from configuration (with
the effective date), never hard-code them, and price each call with the model that actually **served** it,
as reported in the response. Attribute cost to the session, user, feature and agent version, so you can
answer "which feature got expensive?" and not just "the bill went up".

Do the arithmetic in **integers** (for example, millionths of a cent), and round only once, at the end. A
session with 400 calls rounded per call can be off by whole cents, and totals that don't add up erode trust
in the numbers.

:::quiz
A trace contains, for each model request, a client-side span and a server-side span, both carrying the same
token counts. You sum `gen_ai.usage.input_tokens` over all spans. What is wrong with the total?

- [ ] Nothing, more spans means more precision
- [x] Every request's tokens are counted twice; sum one level only (and de-duplicate re-delivered spans)
- [ ] It misses the output tokens, but input is correct
- [ ] Server-side spans never have token counts

Usage repeats across levels of the tree. Decide which spans are the source of truth and sum only those.
:::

:::exercise Emit structured log lines {easy}
Turn simple event records into JSON log lines, with sensitive fields redacted.

**Input:** one event per line: `TS SESSION EVENT KEY=VALUE ...` (zero or more key-value pairs; values contain
no spaces).

**Output:** one compact JSON object per line with the keys in this order: `"ts"` (a number), `"session"`,
`"event"`, then the pairs in input order. A value made only of digits (at least one, and no leading zero unless it is
exactly `0`) is written as a number; anything else as a string. If a key, compared case-insensitively, is `api_key`, `password`, `authorization`
or `token`, its value is written as the string `"[REDACTED]"`. In strings, escape `"` as `\"` and `\` as `\\`.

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
#include <cctype>
#include <iostream>
#include <sstream>
#include <string>

std::string quote(const std::string& s) {
    std::string out = "\"";
    for (char c : s) {
        if (c == '"' || c == '\\') out += '\\';
        out += c;
    }
    return out + "\"";
}

bool digits(const std::string& s) {
    if (s.empty() || (s.size() > 1 && s[0] == '0')) return false;   // JSON numbers have no leading zeros
    return std::all_of(s.begin(), s.end(), [](unsigned char c) { return std::isdigit(c); });
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string ts, session, event;
        if (!(in >> ts >> session >> event)) continue;
        std::cout << "{\"ts\":" << ts << ",\"session\":" << quote(session) << ",\"event\":" << quote(event);
        for (std::string kv; in >> kv;) {
            auto eq = kv.find('=');
            std::string key = kv.substr(0, eq);
            std::string value = eq == std::string::npos ? "" : kv.substr(eq + 1);
            std::string lower = key;
            std::transform(lower.begin(), lower.end(), lower.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
            std::cout << ',' << quote(key) << ':';
            if (lower == "api_key" || lower == "password" || lower == "authorization" || lower == "token") std::cout << "\"[REDACTED]\"";
            else if (digits(value)) std::cout << value;
            else std::cout << quote(value);
        }
        std::cout << "}\n";
    }
}
```

```hint
Write a small `quote` function that adds the surrounding quotes and escapes `"` and `\`. Then each field is
`quote(key) + ":" + value-or-quoted-value`.
```

```stdin
1714000012 s-81f2 tool_call tool=bash duration_ms=2310 status=error
1714000015 s-81f2 model_call model=claude-opus-5-5 input_tokens=18234 output_tokens=412
1714000020 s-90aa http_request url=https://api.example.com Authorization=Bearer-abc123
```

```expected
{"ts":1714000012,"session":"s-81f2","event":"tool_call","tool":"bash","duration_ms":2310,"status":"error"}
{"ts":1714000015,"session":"s-81f2","event":"model_call","model":"claude-opus-5-5","input_tokens":18234,"output_tokens":412}
{"ts":1714000020,"session":"s-90aa","event":"http_request","url":"https://api.example.com","Authorization":"[REDACTED]"}
```

```stdin
5 s session_start
6 s note msg=say"hi" path=C:\tmp version=1.2 count=007 zero=0 Token=x empty=
```

```expected hidden
{"ts":5,"session":"s","event":"session_start"}
{"ts":6,"session":"s","event":"note","msg":"say\"hi\"","path":"C:\\tmp","version":"1.2","count":"007","zero":0,"Token":"[REDACTED]","empty":""}
```
:::

:::exercise Print a span tree {medium}
Reconstruct and print the tree of spans in a trace.

**Input:** one span per line: `SPAN_ID PARENT NAME START END` (`PARENT` is `-` for a root; times are integer
milliseconds with `END >= START`). Span ids are unique.

**Output:** print every root (a span with parent `-`, or whose parent id doesn't exist) and, under it, its
children recursively, each on its own line as `NAME [ID] Dms` (`D = END - START`), indented by two spaces per
level. Siblings (and roots) are ordered by start time, then by id. A root whose parent id doesn't exist gets
` (orphan of PARENT)` appended. Finish with `spans: N, roots: R, max depth: X` (a root has depth 0).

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
#include <vector>

struct Span {
    std::string id, parent, name;
    long long start = 0, end = 0;
};

std::map<std::string, Span> spans;
std::map<std::string, std::vector<std::string>> children;
int maxDepth = 0;

void sortIds(std::vector<std::string>& ids) {
    std::sort(ids.begin(), ids.end(), [](const std::string& a, const std::string& b) {
        if (spans[a].start != spans[b].start) return spans[a].start < spans[b].start;
        return a < b;
    });
}

void print(const std::string& id, int depth) {
    const Span& s = spans[id];
    maxDepth = std::max(maxDepth, depth);
    std::cout << std::string(2 * depth, ' ') << s.name << " [" << id << "] " << s.end - s.start << "ms";
    if (depth == 0 && s.parent != "-") std::cout << " (orphan of " << s.parent << ')';
    std::cout << '\n';
    auto kids = children[id];
    sortIds(kids);
    for (const auto& k : kids) print(k, depth + 1);
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        Span s;
        if (in >> s.id >> s.parent >> s.name >> s.start >> s.end) spans[s.id] = s;
    }
    std::vector<std::string> roots;
    for (const auto& [id, s] : spans) {
        if (s.parent != "-" && spans.count(s.parent)) children[s.parent].push_back(id);
        else roots.push_back(id);
    }
    sortIds(roots);
    for (const auto& r : roots) print(r, 0);
    std::cout << "spans: " << spans.size() << ", roots: " << roots.size() << ", max depth: " << maxDepth << '\n';
}
```

```hint
First load all spans into a map, then build the children lists: a span whose parent exists becomes a child,
anything else is a root. Printing is a recursive walk.
```

```stdin
s1 - session 0 41200
s2 s1 model_call 0 3100
s3 s1 tool:grep 3100 3400
s4 s1 subagent:researcher 3400 29800
s5 s4 model_call 3400 6000
s6 s4 tool:web_fetch 6000 17500
s7 s4 model_call 17500 29800
s8 s1 model_call 29800 41200
```

```expected
session [s1] 41200ms
  model_call [s2] 3100ms
  tool:grep [s3] 300ms
  subagent:researcher [s4] 26400ms
    model_call [s5] 2600ms
    tool:web_fetch [s6] 11500ms
    model_call [s7] 12300ms
  model_call [s8] 11400ms
spans: 8, roots: 1, max depth: 2
```

```stdin
b x9 late_tool 50 70
a - root 0 100
c a child 10 20
d a child 10 15
e d grandchild 11 12
```

```expected hidden
root [a] 100ms
  child [c] 10ms
  child [d] 5ms
    grandchild [e] 1ms
late_tool [b] 20ms (orphan of x9)
spans: 5, roots: 2, max depth: 2
```
:::

:::exercise Cost per session {medium}
Compute exact per-session costs from usage records and a price table.

**Input** lines:

- `price MODEL IN OUT`: dollars per million input and output tokens, each a decimal with at most 2 digits
  after the point (e.g. `5`, `0.8`, `25.00`)
- `cache_write_percent W` and `cache_read_percent R`: cache writes cost `W%` and cache reads `R%` of the
  **input** price (integers)
- `usage SESSION MODEL INPUT OUTPUT CACHE_WRITE CACHE_READ`: one model call (token counts are non-negative
  integers)

All `price` and `cache_*` lines come before the usage lines. A usage line whose model has no price prints
`unknown model MODEL in SESSION` and is skipped.

**Cost** of a call in dollars: `(INPUT*IN + OUTPUT*OUT + CACHE_WRITE*IN*W/100 + CACHE_READ*IN*R/100) / 1,000,000`.
Compute every session's total **exactly** (integers), then round it to 6 decimal places (half up).

**Output:** one line per session that has at least one priced call, sorted by session name:
`SESSION: $D.DDDDDD (N calls)`, then `total: $D.DDDDDD`, where the total is the exact sum of all calls,
rounded once.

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
#include <sstream>
#include <string>
#include <utility>

// "5", "0.8", "25.00" -> cents (500, 80, 2500)
long long cents(const std::string& s) {
    auto dot = s.find('.');
    long long whole = std::stoll(s.substr(0, dot));
    long long frac = 0;
    if (dot != std::string::npos) {
        std::string f = s.substr(dot + 1);
        while (f.size() < 2) f += '0';
        frac = std::stoll(f);
    }
    return whole * 100 + frac;
}

// value is in units of 1e-10 dollars (cents * tokens * percent / 1e6 dollars -> see below)
std::string money(long long units) {
    // units = dollars * 1e10; round half up to 1e-6 dollars
    long long micro = (units + 5000) / 10000;
    std::string frac = std::to_string(micro % 1000000);
    return "$" + std::to_string(micro / 1000000) + "." + std::string(6 - frac.size(), '0') + frac;
}

int main() {
    std::map<std::string, std::pair<long long, long long>> prices;   // cents per MTok
    long long writePct = 100, readPct = 100;
    std::map<std::string, std::pair<long long, int>> sessions;        // units, calls
    long long total = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "price") {
            std::string model, a, b;
            in >> model >> a >> b;
            prices[model] = {cents(a), cents(b)};
        } else if (kind == "cache_write_percent") {
            in >> writePct;
        } else if (kind == "cache_read_percent") {
            in >> readPct;
        } else if (kind == "usage") {
            std::string session, model;
            long long input, output, cw, cr;
            in >> session >> model >> input >> output >> cw >> cr;
            auto it = prices.find(model);
            if (it == prices.end()) {
                std::cout << "unknown model " << model << " in " << session << '\n';
                continue;
            }
            auto [pin, pout] = it->second;
            // cents * tokens * 100 (percent scale): dollars = x / (100 cents * 1e6 tokens * 100) = x / 1e10
            long long units = input * pin * 100 + output * pout * 100 + cw * pin * writePct + cr * pin * readPct;
            sessions[session].first += units;
            sessions[session].second += 1;
            total += units;
        }
    }
    for (const auto& [name, v] : sessions) std::cout << name << ": " << money(v.first) << " (" << v.second << " calls)\n";
    std::cout << "total: " << money(total) << '\n';
}
```

```hint
Parse prices into integer **cents** per million tokens. Then `tokens * cents * 100 + cache_tokens * cents *
percent` is an integer that equals the cost in units of `1e-10` dollars.
```

```hint
To round to 6 decimals half up: add half of the unit you are dropping (`5000` of the `1e-10` units) and
divide by `10000`, giving micro-dollars; then print the whole and fractional parts with zero padding.
```

```stdin
price big 5 25
price small 0.8 4
cache_write_percent 125
cache_read_percent 10
usage s1 big 1000 200 0 0
usage s1 big 50 300 4000 0
usage s2 small 12000 800 0 30000
usage s1 big 30 100 0 4050
usage s3 mystery 1 1 0 0
```

```expected
unknown model mystery in s3
s1: $0.047425 (3 calls)
s2: $0.015200 (1 calls)
total: $0.062625
```

```stdin
price m 0.01 0.03
cache_write_percent 200
cache_read_percent 5
usage a m 49 0 0 0
usage a m 1 0 0 0
usage b m 0 0 1 1
```

```expected hidden
a: $0.000001 (2 calls)
b: $0.000000 (1 calls)
total: $0.000001
```
:::
