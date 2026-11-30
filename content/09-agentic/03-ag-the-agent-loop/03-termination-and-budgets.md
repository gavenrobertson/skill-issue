---
title: Termination and Budgets
summary: Every way an agent loop can and must stop, layered limits on turns, tokens, money and time, telling the model about its budget, and detecting an agent that is stuck repeating itself.
---

The naive loop stops only when the model stops asking for tools. That is the *happy* ending. A
production loop needs several more, because a model can keep calling tools forever: retrying a broken
search, oscillating between two edits, or simply working on a task that's bigger than you can afford.

## Ways a loop ends

| Ending | Trigger | Result to report |
| --- | --- | --- |
| **Done** | `stop_reason` is `end_turn` (or `stop_sequence`) | the final answer |
| **Refused** | `stop_reason` is `refusal` | the refusal; don't run that turn's tools |
| **Truncated** | `stop_reason` is `max_tokens` | retry the turn with more room, or fail |
| **Turn limit** | the loop has made N model calls | a partial result and "ran out of turns" |
| **Token or cost budget** | the usage so far reached the budget | a partial result and "over budget" |
| **Deadline** | wall-clock time ran out | a partial result and "timed out" |
| **Stuck** | the same call keeps repeating | a partial result and "stuck" |
| **Fatal error** | a non-retryable API error, or retries exhausted | the error |

Every ending should be **explicit** in what your loop returns: a status plus whatever partial output
exists. "The function returned" must never be ambiguous between "succeeded" and "gave up".

## Layered limits

Use several independent limits; each catches failures the others miss:

- **Max turns** is the simplest backstop against infinite loops. Pick it from data: look at how many turns
  successful runs take, and set the limit comfortably above that.
- **Token and cost budgets** catch runs whose turns are few but huge (a tool that returns a whole
  database). Track usage from each response's `usage` field; the true cost of a turn is only known after
  it returns, so a check *after* each turn is the norm, with a margin.
- **Deadlines** bound latency for interactive use. Check the clock before each model call and each tool
  call, and give each call its own timeout.

When a run is getting close to a limit, it often helps to **tell the model**: a short note in the next
user turn ("You have 2 turns left; wrap up and summarize what you found") lets it finish gracefully
instead of being cut off mid-task. Some APIs can do this for you; Claude, for example, has a *task
budgets* feature (beta at the time of writing) that tells the model its budget so it can pace itself.

## Detecting a stuck agent

A common failure: the model calls the same tool with the same arguments again and again, each time
getting the same unhelpful result. Detect it by computing a **signature** for each call (the tool name
plus its arguments in a canonical order) and counting repeats. On the second repeat you might add a hint
to the tool result ("You already tried this; try something different"); on the third, stop.

Canonical order matters: `search(query=cats, limit=5)` and `search(limit=5, query=cats)` are the same
call. Sort the arguments by key before building the signature.

:::quiz
An agent has a 30-turn limit and a $2 budget. Which failure does the budget catch that the turn limit
might not?

- [ ] The model calling a tool that doesn't exist
- [x] A few turns whose tool results are enormous, making each call very expensive
- [ ] The model refusing the task
- [ ] Two turns in a row with the same text

A handful of turns can still cost a fortune when each one re-sends a huge context. Turn limits bound the
count; budgets bound the cost.
:::

:::quiz
Why sort a call's arguments by key before computing its signature?

- [ ] JSON requires sorted keys
- [ ] To make the tool run faster
- [x] So the same call written with arguments in a different order gets the same signature
- [ ] Because the model always sorts them

Without a canonical order, `f(a=1, b=2)` and `f(b=2, a=1)` would look like different calls and slip past
the stuck detector.
:::

:::exercise Why did it stop {easy}
Run a loop over a script whose responses also carry `usage IN OUT` lines, and report why it ended. Tools
always succeed (their results don't matter here).

After taking each response (turn `N`), add its input and output tokens to the running total `T`, then:

1. if its stop reason isn't `tool_use`, stop with that stop reason;
2. else if `T >= tokenBudget`, stop with `token budget`;
3. else if `N == maxTurns`, stop with `max turns`;
4. else continue.

If another response is needed but the script is exhausted, stop with `script exhausted`.

**Input:** a line `maxTurns tokenBudget`, then a script (as in the first lesson, plus `usage` lines; a
response without one used 0 tokens).
**Output:** `stopped: REASON after N turns, T tokens`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    long long maxTurns, budget;
    std::cin >> maxTurns >> budget;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
    std::cout << "stopped: end_turn after 0 turns, 0 tokens\n";
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Response {
    std::string stop;
    long long tokens = 0;
};

int main() {
    long long maxTurns, budget;
    std::cin >> maxTurns >> budget;
    std::string line;
    std::getline(std::cin, line);
    std::vector<Response> script;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word;
        if (!(in >> word) || word[0] == '#') continue;
        if (word == "response") script.emplace_back();
        else if (script.empty()) continue;
        else if (word == "stop") in >> script.back().stop;
        else if (word == "usage") {
            long long i = 0, o = 0;
            in >> i >> o;
            script.back().tokens += i + o;
        }
    }

    long long total = 0, turns = 0;
    std::string reason;
    while (true) {
        if (turns >= static_cast<long long>(script.size())) {
            reason = "script exhausted";
            break;
        }
        const Response& r = script[turns++];
        total += r.tokens;
        if (r.stop != "tool_use") { reason = r.stop; break; }
        if (total >= budget) { reason = "token budget"; break; }
        if (turns == maxTurns) { reason = "max turns"; break; }
    }
    std::cout << "stopped: " << reason << " after " << turns << " turns, " << total << " tokens\n";
}
```

```hint
Only the stop reason and the usage matter, so the parser can ignore `text` and `call` lines entirely.
```

```hint
Check the conditions in exactly the given order after each turn: a final `end_turn` answer wins even if
that same turn also crossed the budget.
```

```stdin
10 100000
response
call t1 search query=cats
stop tool_use
usage 1200 80
response
text Found them.
stop end_turn
usage 1500 40
```

```expected
stopped: end_turn after 2 turns, 2820 tokens
```

```stdin
3 1000000
response
stop tool_use
usage 100 10
response
stop tool_use
usage 200 10
response
stop tool_use
usage 300 10
response
stop end_turn
usage 400 10
```

```expected
stopped: max turns after 3 turns, 630 tokens
```

```stdin
5 2000
response
stop tool_use
usage 900 100
response
stop tool_use
usage 950 50
response
stop end_turn
```

```expected hidden
stopped: token budget after 2 turns, 2000 tokens
```

```stdin
4 500
response
stop tool_use
usage 10 10
response
stop max_tokens
usage 400 4096
```

```expected hidden
stopped: max_tokens after 2 turns, 4516 tokens
```

```stdin
2 50
response
stop tool_use
```

```expected hidden
stopped: script exhausted after 1 turns, 0 tokens
```
:::

:::exercise Detect a stuck agent {medium}
Run the loop with two tools and stop when the agent repeats itself.

| Tool | Result |
| --- | --- |
| `search query=Q` | `no results for Q` |
| `get id=N` | `item N` |
| anything else | `error: unknown tool NAME` |

A call's **signature** is `NAME(k1=v1, k2=v2)` with the arguments sorted by key. Before running each call,
count how many times that signature already ran in this session; if this would be run number `K`, print
`stuck: SIGNATURE called K times` and stop immediately (the call doesn't run, nor do later calls).

**Input:** a line with `K` (`K >= 2`), then a script.
**Output:** for each response, its text blocks as `assistant: TEXT`; then, if it stopped with `tool_use`,
for each call `tool_result ID: RESULT` (or the stuck line). A response that doesn't stop with `tool_use`
ends the run with `stop: R after N turns`. An exhausted script ends it with
`error: script exhausted after N turns`.

```cpp starter
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

int main() {
    int k;
    std::cin >> k;
    std::string line;
    std::getline(std::cin, line);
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
#include <utility>
#include <vector>

struct Call {
    std::string id, name;
    std::vector<std::pair<std::string, std::string>> args;
};
struct Block {
    bool isCall = false;
    std::string text;
    Call call;
};
struct Response {
    std::vector<Block> content;
    std::string stop;
};

std::vector<Response> parseScript(std::istream& input) {
    std::vector<Response> script;
    std::string line;
    while (std::getline(input, line)) {
        std::istringstream in(line);
        std::string word;
        if (!(in >> word) || word[0] == '#') continue;
        if (word == "response") script.emplace_back();
        else if (script.empty()) continue;
        else if (word == "text") {
            std::string rest;
            std::getline(in >> std::ws, rest);
            script.back().content.push_back({false, rest, {}});
        } else if (word == "call") {
            Block b{true, "", {}};
            in >> b.call.id >> b.call.name;
            std::string kv;
            while (in >> kv) {
                auto eq = kv.find('=');
                b.call.args.emplace_back(kv.substr(0, eq), eq == std::string::npos ? "" : kv.substr(eq + 1));
            }
            script.back().content.push_back(b);
        } else if (word == "stop") in >> script.back().stop;
    }
    return script;
}

std::string signature(const Call& c) {
    auto args = c.args;
    std::sort(args.begin(), args.end());
    std::string s = c.name + "(";
    for (std::size_t i = 0; i < args.size(); ++i) s += (i ? ", " : "") + args[i].first + "=" + args[i].second;
    return s + ")";
}

std::string arg(const Call& c, const std::string& key) {
    for (const auto& [k, v] : c.args)
        if (k == key) return v;
    return "";
}

int main() {
    int k;
    std::cin >> k;
    std::string line;
    std::getline(std::cin, line);
    std::vector<Response> script = parseScript(std::cin);
    std::map<std::string, int> runs;
    for (std::size_t turn = 0;; ) {
        if (turn >= script.size()) {
            std::cout << "error: script exhausted after " << turn << " turns\n";
            return 0;
        }
        const Response& r = script[turn++];
        for (const Block& b : r.content)
            if (!b.isCall) std::cout << "assistant: " << b.text << '\n';
        if (r.stop != "tool_use") {
            std::cout << "stop: " << r.stop << " after " << turn << " turns\n";
            return 0;
        }
        for (const Block& b : r.content) {
            if (!b.isCall) continue;
            std::string sig = signature(b.call);
            if (runs[sig] + 1 >= k) {
                std::cout << "stuck: " << sig << " called " << k << " times\n";
                return 0;
            }
            ++runs[sig];
            std::string result;
            if (b.call.name == "search") result = "no results for " + arg(b.call, "query");
            else if (b.call.name == "get") result = "item " + arg(b.call, "id");
            else result = "error: unknown tool " + b.call.name;
            std::cout << "tool_result " << b.call.id << ": " << result << '\n';
        }
    }
}
```

```hint
Build the signature from a **sorted copy** of the arguments: `std::sort` on a vector of pairs sorts by
key, then by value.
```

```hint
Count runs in a `std::map<std::string, int>` keyed by signature. "This would be run number K" means the
count so far is `K - 1`.
```

```stdin
3
response
text Searching.
call t1 search query=unicorns
stop tool_use
response
call t2 search query=unicorns
stop tool_use
response
text Let me try once more.
call t3 search query=unicorns
stop tool_use
response
text Giving up.
stop end_turn
```

```expected
assistant: Searching.
tool_result t1: no results for unicorns
tool_result t2: no results for unicorns
assistant: Let me try once more.
stuck: search(query=unicorns) called 3 times
```

```stdin
2
response
call a get id=1
call b get id=2
stop tool_use
response
call c search query=x limit=5
call d search limit=5 query=x
call e get id=3
stop tool_use
```

```expected
tool_result a: item 1
tool_result b: item 2
tool_result c: no results for x
stuck: search(limit=5, query=x) called 2 times
```

```stdin
3
response
call t1 get id=7
call t2 fetch url=x
stop tool_use
response
call t3 fetch url=x
call t4 get id=7
stop tool_use
response
text Done.
stop end_turn
```

```expected hidden
tool_result t1: item 7
tool_result t2: error: unknown tool fetch
tool_result t3: error: unknown tool fetch
tool_result t4: item 7
assistant: Done.
stop: end_turn after 3 turns
```

```stdin
5
response
call t1 search query=a
stop tool_use
```

```expected hidden
tool_result t1: no results for a
error: script exhausted after 1 turns
```
:::

:::exercise Stay within a cost budget {medium}
Track the cost of a run and stop when it goes over budget, warning once when it gets close. To keep
everything exact, prices are whole dollars per million tokens, so a response costs
`IN * priceIn + OUT * priceOut` **micro-dollars** (millionths of a dollar), and the budget is given in
micro-dollars too.

After each response (turn `N`), add its cost to the total and print `turn N: $D` (the total in dollars,
6 digits after the decimal point). Then:

1. if `total * 10 >= budget * 8` and you haven't warned yet: print `warning: 80% of budget used`;
2. if `total > budget`: print `stop: over budget by $D` (the excess) and end;
3. if the stop reason isn't `tool_use`: print `stop: R` and end.

If the script is exhausted, print `stop: script exhausted`.

**Input:** a line `budget priceIn priceOut`, then a script with `usage IN OUT` lines.
**Output:** as described.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    long long budget, priceIn, priceOut;
    std::cin >> budget >> priceIn >> priceOut;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
    std::cout << "stop: script exhausted\n";
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Response {
    std::string stop;
    long long in = 0, out = 0;
};

std::string dollars(long long micro) {
    std::ostringstream s;
    s << '$' << micro / 1000000 << '.' << std::setw(6) << std::setfill('0') << micro % 1000000;
    return s.str();
}

int main() {
    long long budget, priceIn, priceOut;
    std::cin >> budget >> priceIn >> priceOut;
    std::string line;
    std::getline(std::cin, line);
    std::vector<Response> script;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word;
        if (!(in >> word) || word[0] == '#') continue;
        if (word == "response") script.emplace_back();
        else if (script.empty()) continue;
        else if (word == "stop") in >> script.back().stop;
        else if (word == "usage") in >> script.back().in >> script.back().out;
    }

    long long total = 0;
    bool warned = false;
    for (std::size_t turn = 0;; ) {
        if (turn >= script.size()) {
            std::cout << "stop: script exhausted\n";
            break;
        }
        const Response& r = script[turn++];
        total += r.in * priceIn + r.out * priceOut;   // micro-dollars: exact integer arithmetic
        std::cout << "turn " << turn << ": " << dollars(total) << '\n';
        if (!warned && total * 10 >= budget * 8) {
            std::cout << "warning: 80% of budget used\n";
            warned = true;
        }
        if (total > budget) {
            std::cout << "stop: over budget by " << dollars(total - budget) << '\n';
            break;
        }
        if (r.stop != "tool_use") {
            std::cout << "stop: " << r.stop << '\n';
            break;
        }
    }
}
```

```hint
A token count times a price in dollars per **million** tokens is a number of **micro**-dollars. Keep
everything in `long long` micro-dollars and only format at the end.
```

```hint
Format micro-dollars as `micro / 1000000`, a dot, and `micro % 1000000` padded to 6 digits with
`std::setw(6) << std::setfill('0')`.
```

```stdin
50000 4 20
response
stop tool_use
usage 2000 300
response
stop tool_use
usage 4000 500
response
stop end_turn
usage 4500 200
```

```expected
turn 1: $0.014000
turn 2: $0.040000
warning: 80% of budget used
turn 3: $0.062000
stop: over budget by $0.012000
```

```stdin
20000 4 20
response
stop tool_use
usage 1000 100
response
stop tool_use
usage 3000 100
response
stop tool_use
usage 3500 400
```

```expected
turn 1: $0.006000
turn 2: $0.020000
warning: 80% of budget used
turn 3: $0.042000
stop: over budget by $0.022000
```

```stdin
1000 1 1
response
stop tool_use
usage 400 0
response
stop tool_use
usage 400 0
response
stop end_turn
usage 200 0
```

```expected hidden
turn 1: $0.000400
turn 2: $0.000800
warning: 80% of budget used
turn 3: $0.001000
stop: end_turn
```

```stdin
3000000 3 15
response
stop tool_use
usage 1000000 0
response
stop end_turn
usage 0 1
```

```expected hidden
turn 1: $3.000000
warning: 80% of budget used
turn 2: $3.000015
stop: over budget by $0.000015
```
:::
