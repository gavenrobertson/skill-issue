---
title: Rate Limits, Loops and Circuit Breakers
summary: How agents fail at runtime - infinite loops, hallucinated tools, runaway cost, retry storms - and the controls that contain them - iteration and budget caps, loop detection, token-bucket rate limiting and circuit breakers.
---

Some failures are not attacks at all. The agent gets stuck re-running the same failing command, calls a
tool that doesn't exist, or works diligently through a task that costs fifty times what it should. These
are **reliability** failures, and like security they need controls in code.

## The usual suspects

| Failure | What it looks like | Control |
| --- | --- | --- |
| Infinite loop | the same tool call with the same arguments, again and again | max iterations; repeated-call detection |
| Oscillation | A, B, A, B: undo, redo, undo | no-progress detection on the state |
| Tool hallucination | a call to `search_web` when only `web_search` exists, or arguments that fail the schema | validate every call; return an error that lists the real tools |
| Runaway cost | a 300-turn session; a subagent fan-out of 200 | token, dollar and time budgets with hard stops |
| Retry storm | every agent retrying a failing API instantly | backoff with jitter; rate limiting; circuit breakers |
| Cascading failure | a slow dependency makes every request slow, queues fill | timeouts; circuit breakers; shedding load |

## Caps and budgets

Every agent loop needs **hard limits** that the model can't talk its way past: a maximum number of turns, a
maximum number of tool calls, a wall-clock deadline and a spending cap. Good practice is two thresholds: a
**soft** one (say 80%) that warns, logs, and can tell the model to wrap up, and a **hard** one that stops the
loop and reports what was done so far. Hosted runtimes offer the same: a Claude Managed Agents session can
be given a dollar budget, and it pauses when it is reached.

## Detecting loops

The simplest detector catches the most common case: the **same call with the same arguments** several times
in a row. A model that runs `pytest tests/test_a.py` five times without editing anything in between is not
going to succeed on the sixth. When you detect it, don't just kill the session: feed back a message that
breaks the pattern ("this command has failed 3 times with the same error; try a different approach or
explain what is blocking you").

## Rate limiting with a token bucket

APIs enforce rate limits (requests per minute, tokens per minute) and answer `429 Too Many Requests`,
often with a `retry-after` header saying how long to wait. Your harness should both **respect** those
(back off at least `retry-after`, with jitter) and **avoid** them, by limiting itself first. The standard
client-side limiter is the **token bucket**:

- the bucket holds up to `capacity` tokens and starts full
- tokens are added at a fixed `rate` (per second), never beyond `capacity`
- a request costing `n` tokens proceeds if the bucket has at least `n`, and removes them; otherwise it
  waits (or is rejected)

It allows short bursts (up to `capacity`) while enforcing the long-run average (`rate`). Counting tokens
instead of requests lets you charge a large request more than a small one, matching "input tokens per
minute" limits. The challenges ask you to simulate one exactly.

## Circuit breakers

When a dependency is down, calling it again immediately just adds load and wastes the agent's time. A
**circuit breaker** wraps calls to a dependency and has three states:

```text
 CLOSED --(F failures in a row)--> OPEN --(cooldown passed, next call)--> HALF-OPEN
   ^                                ^                                        |
   |                                +------------- trial fails --------------+
   +------------------------------------------------ trial succeeds ---------+
```

- **closed**: calls go through; consecutive failures are counted, and a success resets the count
- **open**: calls fail immediately without touching the dependency, until a cooldown has passed
- **half-open**: one trial call is let through; success closes the breaker, failure opens it again

For an agent, "fails immediately" is a feature: the model gets an instant, clear tool error ("the search
service is unavailable; continue without it or try again later") instead of waiting for a timeout on every
call.

```cpp run
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    // Detect the same call repeated three times in a row.
    std::vector<std::string> calls = {"read a.cpp", "run tests", "run tests", "run tests", "edit a.cpp"};
    std::string last;
    int streak = 0;
    for (std::size_t i = 0; i < calls.size(); ++i) {
        streak = calls[i] == last ? streak + 1 : 1;
        last = calls[i];
        if (streak == 3) {
            std::cout << "call " << i + 1 << ": '" << last << "' repeated 3 times, intervening\n";
            streak = 0;
        }
    }
    // Hallucinated tool names get an error that lists the real ones.
    std::map<std::string, bool> tools = {{"read_file", true}, {"web_search", true}};
    std::string requested = "search_web";
    if (!tools.count(requested)) {
        std::cout << "error: unknown tool '" << requested << "'. Available:";
        for (const auto& [name, ok] : tools) std::cout << ' ' << name;
        std::cout << '\n';
    }
}
```

```output
call 4: 'run tests' repeated 3 times, intervening
error: unknown tool 'search_web'. Available: read_file web_search
```

:::quiz
A token bucket has capacity 10 and refills 2 tokens per second. It is full at t=0, and a request costing 10
tokens arrives at t=0, followed by one costing 4 at t=1. What happens to the second request?

- [ ] It runs at t=1
- [x] It must wait until t=2, when the bucket has 4 tokens again
- [ ] It waits until t=5, when the bucket is full
- [ ] It is rejected forever

After the first request the bucket is empty. At 2 tokens per second it has 2 tokens at t=1 and 4 at t=2.
:::

:::quiz
Why does an open circuit breaker help the *model*, not just the failing service?

- [ ] It makes the model use fewer output tokens
- [x] The tool fails instantly with a clear error, so the agent can adapt instead of waiting on timeouts and retrying
- [ ] It hides the failure so the model doesn't notice
- [ ] It switches the agent to a smaller model

Fast, explicit failure is information. The model can choose another route instead of spending its turns
and budget on a dependency that is down.
:::

:::exercise Detect a stuck loop {easy}
Watch an agent's tool calls and intervene when the same call repeats.

**Input:** the first line is `limit K` (`K >= 2`). Each following line is one tool call (a tool name and its
arguments, compared as the whole line).

**Output:** whenever a call is the `K`-th identical call **in a row**, print
`call N: loop detected, "CALL" repeated K times` (`N` = the call's position, from 1) and start counting
again from zero (so the next identical call counts as the first). At the end print
`calls: N, interventions: I`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    int k;
    std::cin >> word >> k;
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);
    int k = std::stoi(line.substr(6));
    std::string last;
    int streak = 0, n = 0, interventions = 0;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        ++n;
        streak = (line == last && streak > 0) ? streak + 1 : 1;
        last = line;
        if (streak == k) {
            std::cout << "call " << n << ": loop detected, \"" << line << "\" repeated " << k << " times\n";
            ++interventions;
            streak = 0;
        }
    }
    std::cout << "calls: " << n << ", interventions: " << interventions << '\n';
}
```

```hint
Keep the previous call and a streak counter. Resetting the counter to zero after an intervention means the
next identical call starts a new streak at 1.
```

```stdin
limit 3
bash pytest tests/test_a.py
bash pytest tests/test_a.py
bash pytest tests/test_a.py
edit src/a.py
bash pytest tests/test_a.py
read src/a.py
```

```expected
call 3: loop detected, "bash pytest tests/test_a.py" repeated 3 times
calls: 6, interventions: 1
```

```stdin
limit 2
ping
ping
ping
ping
ping
pong
```

```expected hidden
call 2: loop detected, "ping" repeated 2 times
call 4: loop detected, "ping" repeated 2 times
calls: 6, interventions: 2
```
:::

:::exercise Circuit breaker {medium}
Wrap a flaky dependency in a circuit breaker.

**Input:** the first line is `threshold F cooldown C`. Each following line is `T RESULT`: at time `T`
(non-decreasing) the agent wants to call the dependency, and `RESULT` (`ok` or `fail`) is what the dependency
**would** return if it were called.

**Behaviour and output** (one line per event):

- **closed**: the call goes through. `ok`: print `t=T ok` and reset the failure count. `fail`: increase the
  count; if it reaches `F`, the breaker opens at `T` and you print `t=T fail -> open`, else
  `t=T fail (COUNT/F)`.
- **open**, and `T < opened + C`: the call is not made; print `t=T rejected (open)`.
- **open**, and `T >= opened + C`: this call is a half-open trial. `ok`: print `t=T trial ok -> closed` (the
  count resets). `fail`: print `t=T trial fail -> open`; the breaker reopens at `T`.

Finally print `state: STATE, calls made: M, rejected: R`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w1, w2;
    int threshold, cooldown;
    std::cin >> w1 >> threshold >> w2 >> cooldown;
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string w1, w2, result;
    int threshold = 1, cooldown = 0;
    std::cin >> w1 >> threshold >> w2 >> cooldown;
    bool open = false;
    long long openedAt = 0, t = 0;
    int failures = 0, made = 0, rejected = 0;
    while (std::cin >> t >> result) {
        bool ok = result == "ok";
        if (open && t < openedAt + cooldown) {
            std::cout << "t=" << t << " rejected (open)\n";
            ++rejected;
            continue;
        }
        ++made;
        if (open) {
            if (ok) {
                open = false;
                failures = 0;
                std::cout << "t=" << t << " trial ok -> closed\n";
            } else {
                openedAt = t;
                std::cout << "t=" << t << " trial fail -> open\n";
            }
            continue;
        }
        if (ok) {
            failures = 0;
            std::cout << "t=" << t << " ok\n";
        } else if (++failures >= threshold) {
            open = true;
            openedAt = t;
            std::cout << "t=" << t << " fail -> open\n";
        } else {
            std::cout << "t=" << t << " fail (" << failures << '/' << threshold << ")\n";
        }
    }
    std::cout << "state: " << (open ? "open" : "closed") << ", calls made: " << made << ", rejected: " << rejected << '\n';
}
```

```hint
You only need a flag (`open`), the time it opened and a failure counter. "Half-open" is simply "open and the
cooldown has passed" at the moment a call arrives.
```

```stdin
threshold 3 cooldown 10
0 ok
1 fail
2 fail
3 ok
4 fail
5 fail
6 fail
8 ok
15 ok
16 fail
17 ok
```

```expected
t=0 ok
t=1 fail (1/3)
t=2 fail (2/3)
t=3 ok
t=4 fail (1/3)
t=5 fail (2/3)
t=6 fail -> open
t=8 rejected (open)
t=15 rejected (open)
t=16 trial fail -> open
t=17 rejected (open)
state: open, calls made: 8, rejected: 3
```

```stdin
threshold 1 cooldown 5
0 fail
5 fail
9 ok
10 ok
11 fail
```

```expected hidden
t=0 fail -> open
t=5 trial fail -> open
t=9 rejected (open)
t=10 trial ok -> closed
t=11 fail -> open
state: open, calls made: 4, rejected: 1
```
:::

:::exercise Budget guard {medium}
Enforce a spending budget and a turn limit on an agent loop, with a soft warning.

**Input:** the first line is `budget B max_turns M price_in PI price_out PO` (all non-negative integers; prices
are cost units per token). Each following line is one model turn: `INPUT_TOKENS OUTPUT_TOKENS`.

**Rules:** turn `N`'s cost is `INPUT * PI + OUTPUT * PO`. After adding it, print `turn N: cost C, total T`.
Then:

1. the first time `T * 100 >= B * 80`, print `warning: 80% of budget used (T/B)`
2. if `T >= B`, print `stop: budget exhausted after turn N (T/B)` and ignore the remaining input
3. otherwise, if `N == M` and there is more input, print `stop: turn limit M reached` and ignore the rest

If the input ends without a stop, print `finished: N turns, total T`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long long budget;
    std::cin >> w >> budget;
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string w;
    long long budget = 0, maxTurns = 0, pin = 0, pout = 0;
    std::cin >> w >> budget >> w >> maxTurns >> w >> pin >> w >> pout;
    std::vector<std::pair<long long, long long>> turns;
    long long in = 0, out = 0;
    while (std::cin >> in >> out) turns.emplace_back(in, out);
    long long total = 0;
    bool warned = false;
    for (std::size_t i = 0; i < turns.size(); ++i) {
        long long n = static_cast<long long>(i) + 1;
        long long cost = turns[i].first * pin + turns[i].second * pout;
        total += cost;
        std::cout << "turn " << n << ": cost " << cost << ", total " << total << '\n';
        if (!warned && total * 100 >= budget * 80) {
            warned = true;
            std::cout << "warning: 80% of budget used (" << total << '/' << budget << ")\n";
        }
        if (total >= budget) {
            std::cout << "stop: budget exhausted after turn " << n << " (" << total << '/' << budget << ")\n";
            return 0;
        }
        if (n == maxTurns && i + 1 < turns.size()) {
            std::cout << "stop: turn limit " << maxTurns << " reached\n";
            return 0;
        }
    }
    std::cout << "finished: " << turns.size() << " turns, total " << total << '\n';
}
```

```hint
Compare `T * 100 >= B * 80` in integers instead of computing a percentage with floating point: no rounding
surprises at exactly 80%.
```

```stdin
budget 1000 max_turns 10 price_in 1 price_out 5
100 20
200 30
250 20
300 10
```

```expected
turn 1: cost 200, total 200
turn 2: cost 350, total 550
turn 3: cost 350, total 900
warning: 80% of budget used (900/1000)
turn 4: cost 350, total 1250
stop: budget exhausted after turn 4 (1250/1000)
```

```stdin
budget 500 max_turns 2 price_in 1 price_out 1
100 0
100 0
100 0
```

```expected
turn 1: cost 100, total 100
turn 2: cost 100, total 200
stop: turn limit 2 reached
```

```stdin
budget 100 max_turns 5 price_in 2 price_out 0
40 7
```

```expected hidden
turn 1: cost 80, total 80
warning: 80% of budget used (80/100)
finished: 1 turns, total 80
```

```stdin
budget 50 max_turns 1 price_in 0 price_out 0
10 10
```

```expected hidden
turn 1: cost 0, total 0
finished: 1 turns, total 0
```
:::
