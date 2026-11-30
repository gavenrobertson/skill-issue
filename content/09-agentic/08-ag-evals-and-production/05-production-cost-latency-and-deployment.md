---
title: Cost, Latency and Deployment
summary: The levers that make agents cheaper and faster (prompt caching, progressive disclosure, loop hygiene, batching, effort, model choice) measured one at a time, and the architecture of a production agent service with versioned configs, canaries and kill switches.
---

An agent that passes its eval still has to be affordable, fast enough, and safe to change in production.
This lesson covers the levers for cost and latency, and the shape of a deployment that lets you ship
changes without betting the business on each one. Prices, discounts and feature names in this area change
often; check the current pages at [platform.claude.com/docs](https://platform.claude.com/docs) before
doing real arithmetic.

## Where the money goes in an agent loop

Every turn of an agent loop **re-sends the whole conversation**: system prompt, tool definitions, every
earlier message and tool result. A 40-turn task sends its first turn's content 40 times, so cost grows
roughly with the **square** of the number of turns. That one fact explains most of the levers below.

## The levers, roughly in the order to try them

1. **Prompt caching.** The API can cache a prompt prefix and bill later requests that reuse it at a
   fraction of the normal input price (writing to the cache costs a little more than normal input). For an
   agent loop, where each request is the previous one plus a bit, this is usually the largest single saving.
   It only works if the prefix stays **byte-identical**: keep the system prompt and tool list fixed during a
   session, treat the message list as append-only, and don't put timestamps or per-request data near the top.
   Verify it from the usage numbers (cache reads should dominate input on a warm loop), not by reading code.
2. **Send less.** Progressive disclosure: load large reference material through a tool or a skill when it's
   needed instead of in every prompt; use tool search when there are many tool schemas; give list tools
   `limit` and `fields` parameters; delete prose in the system prompt that repeats the tool schemas.
3. **Loop hygiene.** For long sessions: compaction (summarise and continue) when close to the context limit;
   subagents for self-contained, reading-heavy steps (they absorb the bulky tool results, possibly on a
   cheaper model). Context editing that clears old tool results makes room in the window, but it rewrites the
   cached prefix, so it is a context tool more than a cost tool.
4. **Output tokens.** Specify the output shape you want. `max_tokens` is a safety backstop, not a tuning
   knob: an answer cut off at the limit is usually a wasted attempt, not a cheaper one.
5. **Batch processing.** For work that doesn't need an immediate answer (evals, backfills, nightly jobs), the
   Message Batches API processes requests asynchronously at a large discount. It doesn't fit interactive
   agent loops.
6. **Effort.** On models that support an effort setting, lower effort means less thinking and fewer,
   more consolidated tool calls. Sweep it on your eval; the right level is workload-specific.
7. **Model choice, last.** Compare models by **cost per completed task** on your own eval, including the
   hard tail, not by price per token: a cheaper model that needs twice the turns, or fails the hard cases,
   is not cheaper. Routing (module 5) can send easy requests to a small model.

**Change one lever at a time and re-run the eval**, recording quality, cost and latency together. A change
that saves 20% and silently drops the pass rate by 8 points is not a saving.

## Latency

Users feel latency as **time to first token** and **time to done**. Levers: streaming (shows progress
immediately), prompt caching (cached prefixes are also faster to process), fewer turns (let independent tool
calls run in parallel in one turn; programmatic tool calling can chain many calls in code without a model
round trip each), smaller models for routing and simple steps, and shorter prompts. Measure percentiles
(lesson 3), and time the model call separately from retries, queueing and tool execution.

## A production architecture

```text
 client ──► API gateway ──► session service ──► work queue ──► agent workers ──► model API
            (auth, quotas)   (state machine,                    (agent loop,       (retries, backoff,
                              durable event log)                 budgets,           circuit breaker)
                                                                 permissions)
                                                                     │
                                          per-session sandbox ◄──────┘  tools run here
                                                 │
                                          egress proxy (allowlist, credential injection)

 cross-cutting: structured logs, traces and cost per session; eval suite in CI;
                versioned agent configs; feature flags and kill switch
```

- **Stateless workers, durable state.** The agent's state (module 5's state machine and journal) lives in a
  store, not in a worker's memory, so a worker can die mid-session and another resumes.
- **Queues between the front door and the work.** Agent tasks take seconds to hours; accept the request,
  enqueue it, stream progress back.
- **Version the agent configuration** (model, system prompt, tools, permission policy) as one artifact.
  Each session records which version it ran, so results, costs and incidents can be traced to a version and
  you can roll back. Claude Managed Agents works this way: an agent is a versioned configuration, and each
  session pins a version.
- **Roll out gradually.** Run the eval in CI; then shadow traffic (run the new version without using its
  output); then a **canary** on a small share of traffic with **guard metrics** (error rate, pass rate on
  sampled tasks, cost per task, latency p90) compared against the current version; then promote or roll
  back automatically.
- **Keep a kill switch**: one flag that disables the agent (or its riskiest tools) everywhere, tested
  before you need it.

**Hosted or self-hosted?** A hosted runtime such as Claude Managed Agents runs the loop and the container
for you, persists session events, and offers permission policies, budgets and outcomes; you write the
client. Self-hosting (your own loop with the API, or the Agent SDK in your containers) gives you full
control over the environment, data location and tools, and makes all of this architecture your job. Both
are legitimate; the eval, observability and rollout practices are the same either way.

:::quiz
An agent loop's cost grew from $0.40 to $1.90 per task after a change that adds the current time to the top
of the system prompt on every request. What is the most likely cause?

- [ ] The model now thinks longer about dates
- [x] The changing timestamp breaks the cached prefix, so every turn pays full price for the whole conversation
- [ ] Timestamps are billed at a higher rate
- [ ] The batch discount no longer applies

Prompt caching needs a byte-identical prefix. Anything that changes per request belongs at the end of the
prompt (or in a new message), never at the top.
:::

:::quiz
Which comparison should decide whether to switch an agent from a large model to a smaller one?

- [ ] Price per million tokens
- [ ] Median latency on the easiest cases
- [x] Pass rate and cost per completed task on your eval, including the hardest cases
- [ ] The number of tools each model supports

The smaller model may need more turns or fail the hard cases; only cost per *completed* task on your own
workload captures that.
:::

:::exercise Prompt caching savings {easy}
Estimate what prompt caching saves on one agent conversation, under a simplified model of caching.

**Input:** lines `prefix P`, `price_in X`, `price_out Y`, `write_percent W`, `read_percent R` (all non-negative
integers; prices are cost units per token), then one line per turn: `turn NEW OUT` (the new input tokens
appended this turn: the user message or tool results, and the output tokens produced).

**Model:** the prompt of turn `i` is `P` plus all `NEW` of turns `1..i` plus all `OUT` of turns `1..i-1`.

- without caching, turn `i` costs `prompt_i * X + OUT_i * Y`
- with caching, turn 1 writes its whole prompt to the cache; every later turn reads the previous turn's whole
  prompt from the cache and writes the rest (`prompt_i - prompt_{i-1}`). A turn costs
  `read * X * R/100 + write * X * W/100 + OUT_i * Y`

**Output:** one line per turn, `turn I: prompt N, no cache A, cached B`, then
`total: no cache A, cached B, saved S (Q%)`. Costs are printed with exactly 2 decimals (they are multiples of
0.01 because the percentages are integers); `Q` is `S / A * 100` rounded half up to one decimal. If caching
saves nothing, the last part is `saved none`.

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
#include <sstream>
#include <string>
#include <utility>
#include <vector>

// value is in hundredths of a cost unit
std::string money(long long v) {
    std::string frac = std::to_string(v % 100);
    return std::to_string(v / 100) + "." + std::string(2 - frac.size(), '0') + frac;
}

int main() {
    long long prefix = 0, pin = 0, pout = 0, w = 100, r = 100;
    std::vector<std::pair<long long, long long>> turns;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string k;
        if (!(in >> k)) continue;
        if (k == "prefix") in >> prefix;
        else if (k == "price_in") in >> pin;
        else if (k == "price_out") in >> pout;
        else if (k == "write_percent") in >> w;
        else if (k == "read_percent") in >> r;
        else if (k == "turn") {
            long long a, b;
            in >> a >> b;
            turns.emplace_back(a, b);
        }
    }
    long long prompt = prefix, prevPrompt = 0, prevOut = 0, totalA = 0, totalB = 0;
    for (std::size_t i = 0; i < turns.size(); ++i) {
        prompt += turns[i].first + prevOut;
        long long out = turns[i].second;
        long long a = (prompt * pin + out * pout) * 100;
        long long read = i == 0 ? 0 : prevPrompt;
        long long write = prompt - read;
        long long b = read * pin * r + write * pin * w + out * pout * 100;
        totalA += a;
        totalB += b;
        std::cout << "turn " << i + 1 << ": prompt " << prompt << ", no cache " << money(a) << ", cached " << money(b) << '\n';
        prevPrompt = prompt;
        prevOut = out;
    }
    std::cout << "total: no cache " << money(totalA) << ", cached " << money(totalB);
    if (totalB >= totalA) {
        std::cout << ", saved none\n";
    } else {
        long long saved = totalA - totalB;
        long long tenths = (saved * 2000 + totalA) / (2 * totalA);
        std::cout << ", saved " << money(saved) << " (" << tenths / 10 << '.' << tenths % 10 << "%)\n";
    }
}
```

```hint
Multiply everything by 100 so the percentages stay integers: the no-cache cost becomes
`(prompt * X + OUT * Y) * 100` and the cached one `read * X * R + write * X * W + OUT * Y * 100`.
```

```hint
Track the previous turn's prompt and output: the new prompt is the old prompt plus the previous output plus
this turn's new tokens.
```

```stdin
prefix 8000
price_in 3
price_out 15
write_percent 125
read_percent 10
turn 200 300
turn 1500 200
turn 800 400
turn 50 100
```

```expected
turn 1: prompt 8200, no cache 29100.00, cached 35250.00
turn 2: prompt 10000, no cache 33000.00, cached 12210.00
turn 3: prompt 11000, no cache 39000.00, cached 12750.00
turn 4: prompt 11450, no cache 35850.00, cached 6487.50
total: no cache 136950.00, cached 66697.50, saved 70252.50 (51.3%)
```

```stdin
prefix 0
price_in 1
price_out 1
write_percent 125
read_percent 100
turn 10 0
```

```expected hidden
turn 1: prompt 10, no cache 10.00, cached 12.50
total: no cache 10.00, cached 12.50, saved none
```
:::

:::exercise Canary rollout gate {medium}
Decide whether a canary version of an agent may be promoted, from guard metrics compared with the baseline.

**Input** lines:

- `min_samples N`: the canary needs at least `N` samples
- `guard METRIC lower|higher TOL`: `lower` means lower values are better (error rate, cost, latency),
  `higher` means higher is better (pass rate); `TOL` is the largest allowed relative worsening, in percent
- `baseline SAMPLES METRIC=VALUE ...` and `canary SAMPLES METRIC=VALUE ...`: decimal values

**Rules:** if the canary has fewer than `N` samples, print `hold: canary has S samples, need N` and nothing
else. Otherwise, for each guard in input order, with baseline `B` and canary `C`:

- if the metric is missing from either side: `METRIC: missing -> REGRESSION` (fail closed)
- if `B == 0`: the change is `n/a`, and it is a regression if `C > 0` for `lower` (or `C < 0` for `higher`)
- otherwise the change is `(C - B) / B * 100`; it is a regression if it is greater than `TOL` for `lower`, or
  less than `-TOL` for `higher`

Print `METRIC: baseline B, canary C, change X% -> ok|REGRESSION` with `B` and `C` exactly as written in the
input and `X` with a sign and one decimal (`+12.5`, `-3.0`, `+0.0`), or `n/a`. Finally `decision: promote`, or
`decision: rollback (M1, M2)` listing the regressed metrics in guard order.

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
#include <cmath>
#include <cstdio>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Guard {
    std::string metric;
    bool lowerIsBetter = true;
    double tol = 0;
};

int main() {
    long long minSamples = 0, canarySamples = 0;
    std::vector<Guard> guards;
    std::map<std::string, std::string> base, canary;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string k;
        if (!(in >> k)) continue;
        if (k == "min_samples") {
            in >> minSamples;
        } else if (k == "guard") {
            Guard g;
            std::string dir;
            in >> g.metric >> dir >> g.tol;
            g.lowerIsBetter = dir == "lower";
            guards.push_back(g);
        } else if (k == "baseline" || k == "canary") {
            long long samples;
            in >> samples;
            if (k == "canary") canarySamples = samples;
            auto& target = k == "baseline" ? base : canary;
            for (std::string kv; in >> kv;) {
                auto eq = kv.find('=');
                target[kv.substr(0, eq)] = kv.substr(eq + 1);
            }
        }
    }
    if (canarySamples < minSamples) {
        std::cout << "hold: canary has " << canarySamples << " samples, need " << minSamples << '\n';
        return 0;
    }
    std::vector<std::string> regressed;
    for (const Guard& g : guards) {
        if (!base.count(g.metric) || !canary.count(g.metric)) {
            std::cout << g.metric << ": missing -> REGRESSION\n";
            regressed.push_back(g.metric);
            continue;
        }
        double b = std::stod(base[g.metric]), c = std::stod(canary[g.metric]);
        bool bad;
        std::string change;
        if (b == 0) {
            change = "n/a";
            bad = g.lowerIsBetter ? c > 0 : c < 0;
        } else {
            double pct = (c - b) / b * 100.0;
            char buf[32];
            std::snprintf(buf, sizeof buf, "%+.1f%%", pct);
            change = buf;
            bad = g.lowerIsBetter ? pct > g.tol : pct < -g.tol;
        }
        std::cout << g.metric << ": baseline " << base[g.metric] << ", canary " << canary[g.metric] << ", change " << change
                  << " -> " << (bad ? "REGRESSION" : "ok") << '\n';
        if (bad) regressed.push_back(g.metric);
    }
    if (regressed.empty()) {
        std::cout << "decision: promote\n";
    } else {
        std::cout << "decision: rollback (";
        for (std::size_t i = 0; i < regressed.size(); ++i) std::cout << (i ? ", " : "") << regressed[i];
        std::cout << ")\n";
    }
}
```

```hint
Keep the metric values as the original strings for printing, and convert with `std::stod` only for the
arithmetic. `std::snprintf` with `"%+.1f%%"` prints the sign and one decimal.
```

```stdin
min_samples 500
guard error_rate lower 10
guard pass_rate higher 2
guard cost_per_task lower 15
guard latency_p90 lower 20
baseline 20000 error_rate=0.020 pass_rate=0.81 cost_per_task=0.42 latency_p90=31.0
canary 1200 error_rate=0.021 pass_rate=0.80 cost_per_task=0.50 latency_p90=29.4
```

```expected
error_rate: baseline 0.020, canary 0.021, change +5.0% -> ok
pass_rate: baseline 0.81, canary 0.80, change -1.2% -> ok
cost_per_task: baseline 0.42, canary 0.50, change +19.0% -> REGRESSION
latency_p90: baseline 31.0, canary 29.4, change -5.2% -> ok
decision: rollback (cost_per_task)
```

```stdin
min_samples 1000
guard error_rate lower 10
baseline 50000 error_rate=0.02
canary 400 error_rate=0.01
```

```expected
hold: canary has 400 samples, need 1000
```

```stdin
min_samples 10
guard errors lower 5
guard pass_rate higher 1
guard refusals lower 50
baseline 100 errors=0 pass_rate=0.9
canary 10 errors=0 pass_rate=0.95 refusals=0.1
```

```expected hidden
errors: baseline 0, canary 0, change n/a -> ok
pass_rate: baseline 0.9, canary 0.95, change +5.6% -> ok
refusals: missing -> REGRESSION
decision: rollback (refusals)
```
:::
