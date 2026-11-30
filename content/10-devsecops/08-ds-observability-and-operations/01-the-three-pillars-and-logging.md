---
title: The Three Pillars and Structured Logging
summary: What logs, metrics and traces are each good for and how they connect, structured JSON logging from C++, levels and correlation IDs, cardinality and cost, and redacting secrets and personal data before logs leave the process.
---

When something goes wrong in production, you can't attach a debugger. You can only look at what the system
emitted while it was running. **Observability** is the property of a system that lets you answer new
questions about its behaviour from that output, without shipping new code.

## Three kinds of signal

| Signal | What it is | Good for | Cost driver |
| --- | --- | --- | --- |
| **Metrics** | numbers aggregated over time: request counts, latency histograms, queue depth | dashboards, alerts, trends, capacity | number of distinct time series (label **cardinality**) |
| **Logs** | discrete events with context: "payment 81723 failed: card declined" | the details of a specific event | volume of bytes |
| **Traces** | the path of one request through many services, as a tree of timed spans | where the time went, which dependency failed | number of spans kept (sampling) |

They work best **connected**: an alert fires on a metric (error rate up), the dashboard shows which endpoint,
an **exemplar** on the latency histogram links to a slow trace, and the trace's ID finds the log lines of that
exact request in every service. The glue is a shared **trace ID** carried in request headers and written into
every log line.

**OpenTelemetry** (OTel) is the vendor-neutral standard for producing all three: APIs and SDKs (including
C++), a wire protocol (OTLP), and the **Collector**, which receives, processes (batching, sampling,
redaction) and exports telemetry to whatever back ends you use (Prometheus, Loki, Elasticsearch, Jaeger,
Tempo, commercial services).

## Structured logging

A log line like `user 42 logged in from 10.0.0.7` is easy to read and hard to query. **Structured logs**
emit each event as a set of fields, usually one JSON object per line on stdout (module 5):

```json
{"ts":"2026-11-30T10:15:02.113Z","level":"info","msg":"login succeeded","user_id":42,"remote_ip":"10.0.0.7","trace_id":"4bf92f3577b34da6a3ce929d0e0e4736"}
```

Now "all failed logins for user 42 in the last hour" is a query, not a regular expression. Guidelines:

- A **constant message** (`"login succeeded"`) with variable data in **fields**, so that messages group.
- **Levels** with agreed meanings: `error` (needs attention; something failed for a user), `warn` (unexpected
  but handled), `info` (significant business events, one per request at most), `debug` (off in production
  unless switched on for a while). Logging at `error` for expected situations trains people to ignore it.
- **Correlation**: `trace_id` and `span_id` on every line, plus stable identifiers (`request_id`,
  `tenant_id`).
- **Timestamps** in UTC, RFC 3339, with milliseconds.
- **Escape correctly.** A user-controlled value containing a quote or a newline must not be able to break
  the line or inject fake fields: this is the **log injection** attack.

Hand-rolling JSON in C++ is mostly about escaping:

```cpp run
#include <cstdio>
#include <iostream>
#include <string>

std::string jsonEscape(const std::string& s) {
    std::string out;
    for (unsigned char c : s) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) {   // other control characters
                    char buf[8];
                    std::snprintf(buf, sizeof buf, "\\u%04x", c);
                    out += buf;
                } else {
                    out += static_cast<char>(c);
                }
        }
    }
    return out;
}

int main() {
    std::string userAgent = "evil\"}\n{\"level\":\"info\",\"msg\":\"admin login";   // an injection attempt
    std::cout << "{\"level\":\"warn\",\"msg\":\"login failed\",\"user_agent\":\"" << jsonEscape(userAgent) << "\"}\n";
}
```

```output
{"level":"warn","msg":"login failed","user_agent":"evil\"}\n{\"level\":\"info\",\"msg\":\"admin login"}
```

The attacker's quote and newline stay inside the string value; the log pipeline sees one event, not two.

> **Tip:** In production C++ use a library (spdlog with a JSON pattern, or the OpenTelemetry logs SDK)
> rather than `std::cout`, mainly for **asynchronous** logging: formatting and writing on the request path
> adds latency, and a blocked stdout pipe can stall your whole service. Bound the queue and count what you
> drop.

## Cardinality and cost

Each unique combination of metric labels is a separate time series that the metrics back end stores
forever. Putting `user_id` or a full URL path in a label turns one series into millions, and the bill or the
Prometheus server falls over. Rules of thumb:

- metric labels have **bounded** values (`method`, `status_class`, `route` template like `/users/{id}`);
- unbounded identifiers belong in **logs and traces**;
- log volume is controlled by **levels and sampling** (log 1 in 100 successful requests, all failures).

## Redaction: logs are a data store

Logs are copied to many systems, kept for a long time, and readable by many more people than your database.
They regularly leak passwords, API tokens (`Authorization` headers, tokens in URLs), session cookies and
personal data (emails, card numbers), which can then breach compliance rules (GDPR, PCI DSS) or hand
attackers credentials. Defend in layers:

1. **Don't log it.** Log a request's route and status, not its headers or body. Wrap secrets in a type
   whose `operator<<` prints `[REDACTED]`, so they can't be logged by accident.
2. **Redact in the process** before the line is written: by key (`password`, `token`, `authorization`), and
   by value pattern (bearer tokens, emails, card numbers validated by the Luhn checksum, sensitive query
   parameters).
3. **Redact again in the pipeline** (an OTel Collector or Fluent Bit processor) as a safety net.
4. Restrict access to and retention of logs.

:::quiz
Which field belongs in a metric label rather than only in logs or traces?

- [ ] `user_id`
- [x] `status_class` (`2xx`, `4xx`, `5xx`)
- [ ] `request_id`
- [ ] the full request URL including query string

Labels must have a small, bounded set of values. Per-user and per-request values explode cardinality and
belong in logs and traces.
:::

:::quiz
A service logs `"msg":"` + userInput + `"` without escaping. What can an attacker do with input containing
`"`, `}` and a newline?

- [x] Inject a fake, separate log event
- [x] Break the JSON so the line is dropped or misparsed by the pipeline
- [ ] Execute code on the log server, always
- [ ] Nothing, because JSON parsers ignore newlines

Log injection forges or hides events, which matters for audit trails and security detection. (Code execution
in log processing is possible only through additional bugs, as with Log4Shell's lookups.)
:::

:::exercise JSON log encoder {easy}
Turn simple log records into JSON lines, with a minimum level and correct escaping.

**Input:** the first line is `minlevel LEVEL`. Each further line is a record whose parts are separated by
` | ` (space, bar, space): `TIMESTAMP | LEVEL | MESSAGE | key=value | key=value ...` (zero or more fields; a
field's value is everything after its first `=`). Levels, from lowest: `debug`, `info`, `warn`, `error`.

**Output:** for records at or above the minimum level, one JSON object per line with keys in this order:
`ts`, `level`, `msg`, then the fields in input order. Strings are escaped as in the lesson (only `"`, `\`
and tab can appear in the input; a tab becomes `\t`). A field value that is a non-empty run of digits without
a leading zero (or exactly `0`), or exactly `true` or `false`, is written unquoted. Finally print
`N written, M dropped`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
        std::cout << line << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

std::string esc(const std::string& s) {
    std::string out;
    for (char c : s) {
        if (c == '"') out += "\\\"";
        else if (c == '\\') out += "\\\\";
        else if (c == '\t') out += "\\t";
        else out += c;
    }
    return out;
}

bool bare(const std::string& v) {
    if (v == "true" || v == "false" || v == "0") return true;
    return !v.empty() && v[0] != '0' && v.find_first_not_of("0123456789") == std::string::npos;
}

int rank(const std::string& level) {
    const std::vector<std::string> levels = {"debug", "info", "warn", "error"};
    for (std::size_t i = 0; i < levels.size(); ++i)
        if (levels[i] == level) return static_cast<int>(i);
    return -1;
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    int minRank = rank(line.substr(line.find(' ') + 1));
    int written = 0, dropped = 0;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        std::vector<std::string> parts;
        std::size_t pos = 0;
        for (;;) {
            auto bar = line.find(" | ", pos);
            parts.push_back(line.substr(pos, bar - pos));
            if (bar == std::string::npos) break;
            pos = bar + 3;
        }
        if (parts.size() < 3 || rank(parts[1]) < minRank) { ++dropped; continue; }
        std::cout << "{\"ts\":\"" << esc(parts[0]) << "\",\"level\":\"" << parts[1] << "\",\"msg\":\"" << esc(parts[2]) << '"';
        for (std::size_t i = 3; i < parts.size(); ++i) {
            auto eq = parts[i].find('=');
            std::string k = parts[i].substr(0, eq), v = eq == std::string::npos ? "" : parts[i].substr(eq + 1);
            std::cout << ",\"" << esc(k) << "\":";
            if (bare(v)) std::cout << v;
            else std::cout << '"' << esc(v) << '"';
        }
        std::cout << "}\n";
        ++written;
    }
    std::cout << written << " written, " << dropped << " dropped\n";
}
```

```hint
Split on the three-character separator `" | "` with repeated `find`, not on single spaces: messages contain
spaces.
```

```stdin
minlevel info
2026-11-30T10:00:00.000Z | debug | cache miss | key=user:42
2026-11-30T10:00:00.120Z | info | login succeeded | user_id=42 | admin=false | trace_id=4bf92f3577b34da6
2026-11-30T10:00:01.500Z | warn | slow query | duration_ms=1530 | table=orders
2026-11-30T10:00:02.000Z | error | upstream said "no" | status=503 | zip=02139
```

```expected
{"ts":"2026-11-30T10:00:00.120Z","level":"info","msg":"login succeeded","user_id":42,"admin":false,"trace_id":"4bf92f3577b34da6"}
{"ts":"2026-11-30T10:00:01.500Z","level":"warn","msg":"slow query","duration_ms":1530,"table":"orders"}
{"ts":"2026-11-30T10:00:02.000Z","level":"error","msg":"upstream said \"no\"","status":503,"zip":"02139"}
3 written, 1 dropped
```

```stdin
minlevel error
2026-11-30T10:00:00.000Z | warn | x
2026-11-30T10:00:00.000Z | error | path C:\tmp | n=0 | m=007 | empty=
```

```expected hidden
{"ts":"2026-11-30T10:00:00.000Z","level":"error","msg":"path C:\\tmp","n":0,"m":"007","empty":""}
1 written, 1 dropped
```
:::

:::exercise Structured log redactor {hard}
Redact secrets and personal data from logfmt log lines before they leave the process.

**Input:** logfmt lines: space-separated `key=value` pairs, where a value is either bare (no spaces or
quotes) or double-quoted with `\"` and `\\` escapes.

**Redaction,** applied to each pair:

1. **By key:** if the key, lower-cased, is one of `password`, `passwd`, `secret`, `token`, `api_key`,
   `apikey`, `authorization`, `cookie`, `set-cookie`, or ends with `_password`, `_secret`, `_token` or
   `_key`, the whole value becomes `[REDACTED]` (one redaction).
2. **By value** otherwise, in this order, each occurrence counting as one redaction:
   1. `Bearer ` followed by a non-empty run of non-space characters: the run becomes `[REDACTED]`;
   2. a query parameter: `?` or `&`, then a name from `token`, `access_token`, `password`, `api_key`, `sig`,
      then `=`, then a non-empty run of characters up to the next `&`, space or end: the run becomes
      `[REDACTED]`;
   3. an email: a maximal run of `A-Z a-z 0-9 . _ % + -`, then `@`, then a run of `A-Z a-z 0-9 . -`
      containing at least one `.`: the local part becomes its first character followed by `***`;
   4. a card number: a maximal run of 13 to 19 digits that passes the **Luhn** check becomes `[PAN]`.

**Output:** each line re-serialised as `key=value` pairs separated by single spaces. A value is quoted if it is
empty or contains a space, `"`, or `=`; inside quotes, `"` and `\` are escaped with `\`. Finally
`redacted N value(s)`.

Luhn: from the rightmost digit, double every second digit (subtract 9 if the result exceeds 9); the number
is valid if the total is a multiple of 10.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << line << '\n';
    }
    std::cout << "redacted 0 value(s)\n";
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <set>
#include <string>
#include <utility>
#include <vector>

int redactions = 0;

std::string lower(std::string s) {
    for (char& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return s;
}

bool endsWith(const std::string& s, const std::string& suf) {
    return s.size() >= suf.size() && s.compare(s.size() - suf.size(), suf.size(), suf) == 0;
}

bool sensitiveKey(const std::string& key) {
    static const std::set<std::string> exact = {"password", "passwd", "secret", "token", "api_key",
                                                "apikey", "authorization", "cookie", "set-cookie"};
    std::string k = lower(key);
    return exact.count(k) || endsWith(k, "_password") || endsWith(k, "_secret") || endsWith(k, "_token") || endsWith(k, "_key");
}

bool luhn(const std::string& digits) {
    int sum = 0;
    bool dbl = false;
    for (auto it = digits.rbegin(); it != digits.rend(); ++it) {
        int d = *it - '0';
        if (dbl) { d *= 2; if (d > 9) d -= 9; }
        sum += d;
        dbl = !dbl;
    }
    return sum % 10 == 0;
}

std::string redactBearer(const std::string& v) {
    std::string out;
    std::size_t i = 0;
    while (i < v.size()) {
        if (v.compare(i, 7, "Bearer ") == 0 && i + 7 < v.size() && v[i + 7] != ' ') {
            out += "Bearer [REDACTED]";
            ++redactions;
            i += 7;
            while (i < v.size() && v[i] != ' ') ++i;
        } else {
            out += v[i++];
        }
    }
    return out;
}

std::string redactQuery(const std::string& v) {
    static const std::vector<std::string> names = {"access_token", "token", "password", "api_key", "sig"};
    std::string out;
    std::size_t i = 0;
    while (i < v.size()) {
        out += v[i];
        if (v[i] == '?' || v[i] == '&') {
            for (const auto& n : names) {
                std::size_t vs = i + 1 + n.size() + 1;
                if (v.compare(i + 1, n.size() + 1, n + "=") == 0 && vs < v.size() && v[vs] != '&' && v[vs] != ' ') {
                    out += n + "=[REDACTED]";
                    ++redactions;
                    i = vs;
                    while (i < v.size() && v[i] != '&' && v[i] != ' ') ++i;
                    --i;
                    break;
                }
            }
        }
        ++i;
    }
    return out;
}

std::string redactEmail(const std::string& v) {
    auto localChar = [](char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '.' || c == '_' || c == '%' || c == '+' || c == '-'; };
    auto domainChar = [](char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '.' || c == '-'; };
    std::string out;
    std::size_t i = 0;
    while (i < v.size()) {
        if (localChar(v[i])) {
            std::size_t start = i;
            while (i < v.size() && localChar(v[i])) ++i;
            if (i < v.size() && v[i] == '@') {
                std::size_t ds = i + 1, de = ds;
                while (de < v.size() && domainChar(v[de])) ++de;
                std::string domain = v.substr(ds, de - ds);
                if (domain.find('.') != std::string::npos) {
                    out += v[start];
                    out += "***@" + domain;
                    ++redactions;
                    i = de;
                    continue;
                }
            }
            out += v.substr(start, i - start);
        } else {
            out += v[i++];
        }
    }
    return out;
}

std::string redactCards(const std::string& v) {
    std::string out;
    std::size_t i = 0;
    while (i < v.size()) {
        if (std::isdigit(static_cast<unsigned char>(v[i]))) {
            std::size_t start = i;
            while (i < v.size() && std::isdigit(static_cast<unsigned char>(v[i]))) ++i;
            std::string run = v.substr(start, i - start);
            if (run.size() >= 13 && run.size() <= 19 && luhn(run)) { out += "[PAN]"; ++redactions; }
            else out += run;
        } else {
            out += v[i++];
        }
    }
    return out;
}

std::string serialize(const std::string& v) {
    bool quote = v.empty() || v.find_first_of(" \"=") != std::string::npos;
    if (!quote) return v;
    std::string out = "\"";
    for (char c : v) {
        if (c == '"' || c == '\\') out += '\\';
        out += c;
    }
    return out + "\"";
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::vector<std::pair<std::string, std::string>> pairs;
        std::size_t i = 0;
        while (i < line.size()) {
            while (i < line.size() && line[i] == ' ') ++i;
            if (i >= line.size()) break;
            std::size_t eq = line.find('=', i);
            std::string key = line.substr(i, eq - i), value;
            i = eq + 1;
            if (i < line.size() && line[i] == '"') {
                ++i;
                while (i < line.size() && line[i] != '"') {
                    if (line[i] == '\\' && i + 1 < line.size()) ++i;
                    value += line[i++];
                }
                ++i;
            } else {
                while (i < line.size() && line[i] != ' ') value += line[i++];
            }
            pairs.push_back({key, value});
        }
        std::string out;
        for (auto& [k, v] : pairs) {
            if (sensitiveKey(k)) { v = "[REDACTED]"; ++redactions; }
            else v = redactCards(redactEmail(redactQuery(redactBearer(v))));
            out += (out.empty() ? "" : " ") + k + "=" + serialize(v);
        }
        std::cout << out << '\n';
    }
    std::cout << "redacted " << redactions << " value(s)\n";
}
```

```hint
Separate the three concerns: a logfmt **parser** that produces `(key, value)` pairs with unescaped values; a
chain of **redaction** functions, each taking and returning a string; and a **serialiser**.
```

```hint
The Luhn check is what keeps the card rule from destroying every long number (order IDs, timestamps in
milliseconds). `4111111111111111` passes; most random 16-digit numbers don't.
```

```hint
Apply the value rules in the specified order to the output of the previous rule: e.g. the query-parameter
rule must not see the token that the bearer rule already replaced.
```

```stdin
level=info msg="login ok" user=jane.doe@example.com password=hunter2-fake
level=warn msg="upstream call" url="https://api.example.com/v1/items?id=7&token=abc123fake&page=2" authorization="Bearer eyJfake.payload.sig"
level=error msg="payment failed" card=4111111111111111 order_id=1234567890123 note="customer said: call me at bob@mail.example.org"
level=debug header="Bearer abc Bearer def" db_password="" stripe_secret_key=sk_test_fake
```

```expected
level=info msg="login ok" user=j***@example.com password=[REDACTED]
level=warn msg="upstream call" url="https://api.example.com/v1/items?id=7&token=[REDACTED]&page=2" authorization=[REDACTED]
level=error msg="payment failed" card=[PAN] order_id=1234567890123 note="customer said: call me at b***@mail.example.org"
level=debug header="Bearer [REDACTED] Bearer [REDACTED]" db_password=[REDACTED] stripe_secret_key=[REDACTED]
redacted 10 value(s)
```

```stdin
msg="plain text, nothing here" n=42
msg="He said \"hi\"" path="C:\\tmp" email=a@b
msg=visit url=/login?sig=&x=1 other=/cb?access_token=t0k&sig=s1g
cards="4012888888881881 and 1234567812345678 and 79927398713"
```

```expected hidden
msg="plain text, nothing here" n=42
msg="He said \"hi\"" path=C:\tmp email=a@b
msg=visit url="/login?sig=&x=1" other="/cb?access_token=[REDACTED]&sig=[REDACTED]"
cards="[PAN] and 1234567812345678 and 79927398713"
redacted 3 value(s)
```

```stdin
TOKEN=x Session_Token=y user=x@y.z
```

```expected hidden
TOKEN=[REDACTED] Session_Token=[REDACTED] user=x***@y.z
redacted 3 value(s)
```
:::
