---
title: Prompt Caching and Server-Side Context
summary: How prompt caching works as a prefix match over tools, system and messages, where to put breakpoints, what silently invalidates a cache, the economics, and the server-side features (context editing, compaction) that manage context for you.
---

An agent re-sends a mostly identical prompt on every turn: the same tools, the same system prompt, the
same history plus a little more. **Prompt caching** lets the API reuse the work it did on that repeated
prefix, so cached tokens are billed at a fraction of the input price and processed faster. For agents it
is usually the single largest cost and latency saving, and it is easy to break by accident. This lesson
uses Claude's caching as the concrete example; other providers' caches follow similar prefix rules.

## The one invariant: a prefix match

The cache key is the **exact bytes** of the rendered prompt up to a cache breakpoint. The render order is

```
tools  ->  system  ->  messages
```

so a single changed byte at position N invalidates every cached entry that extends past N. Everything
else follows from this:

- Put content that **never changes** first (tools, the core system prompt), content that changes **per
  session** next, and content that changes **every turn** last.
- Anything that changes on every request (a timestamp, a request id, a random sample of examples) placed
  early makes the whole prompt uncacheable.
- In a growing conversation the previous request is a prefix of the next one, which is exactly what
  makes caching work for agent loops: each turn reads everything before it and writes only what it added.

## Breakpoints

You mark where cacheable prefixes end with `cache_control` on a content block:

```json
"system": [
  {"type": "text", "text": "<long, stable instructions>", "cache_control": {"type": "ephemeral"}}
]
```

- Up to **4** breakpoints per request. A breakpoint on the last system block caches tools and system
  together (tools render first).
- A top-level `"cache_control": {"type": "ephemeral"}` on the request enables **automatic caching**: the
  breakpoint goes on the last cacheable block and moves forward as the conversation grows. A robust agent
  setup is one explicit breakpoint at the end of the static system prompt plus automatic caching for the
  growing tail.
- Entries live **5 minutes** by default (`"ttl": "1h"` for an hour); every read refreshes the timer.
- A prefix shorter than a model-specific minimum (512 tokens on the newest Claude models, more on some
  older ones) silently isn't cached: no error, just no cache activity in `usage`.
- A breakpoint looks back at most about 20 blocks for an earlier entry; very long single turns may need
  an intermediate breakpoint.

## Verifying it works

The response's `usage` reports what happened:

| Field | Meaning |
| --- | --- |
| `cache_read_input_tokens` | tokens served from the cache (cheap) |
| `cache_creation_input_tokens` | tokens written to the cache this request (a small premium) |
| `input_tokens` | tokens processed at full price, the uncached remainder |

The total prompt size is the **sum** of the three. In a healthy agent loop, reads grow every turn and
writes stay small (roughly the last turn's additions). If writes are close to the whole prompt on every
request, something upstream of the breakpoint is changing: diff two consecutive request bodies (ignoring
the moving `cache_control` markers) and find the first difference.

## Economics

Relative to the base input price, cache writes cost **1.25x** (5-minute TTL) or **2x** (1-hour TTL), and
reads about **0.1x** (even less on some recent models: 0.05x on Claude Opus 5.5, for example). With the
5-minute TTL, caching pays off as soon as a prefix is reused once: 1.25 + 0.1 = 1.35 versus 2 for two
uncached requests. Caching also has a timing subtlety for fan-out: an entry becomes readable only once
the first response that writes it **starts streaming**, so ten parallel requests with the same new prefix
all pay full price. Send one first, then the rest.

## Silent invalidators

| Pattern | Why it breaks caching |
| --- | --- |
| the current date or time in the system prompt | the prefix changes every request |
| request ids, UUIDs, random few-shot samples early in the prompt | same |
| serializing JSON without a fixed key order | the bytes differ even though the data is equal |
| a tool list that varies per user or per turn | tools render first, so nothing after them matches |
| switching models mid-conversation | caches are per model |
| conditional sections in the system prompt | every combination is a separate prefix |

To change instructions mid-conversation without touching the cached prefix, recent Claude models accept
a `{"role": "system", "content": "..."}` message appended **inside** `messages`, after the history.

## Server-side context management

Instead of truncating the transcript yourself, you can let the API do it (beta features at the time of
writing; check the docs for current names and parameters):

- **Context editing** clears stale content from long transcripts: old tool results
  (`clear_tool_uses_20250919`) or old thinking blocks (`clear_thinking_20251015`), configured in a
  `context_management` request field with thresholds. The cleared content is removed, not summarized.
- **Compaction** summarizes earlier context server-side when the conversation approaches the window limit
  (`compact_20260112`). The response then contains a **compaction block**, and you must send the
  response content back as returned so later requests continue from the summary.
- **Memory** persists information *across* sessions (next lesson).

```json
{
  "model": "claude-opus-5-5",
  "max_tokens": 16000,
  "context_management": {"edits": [{"type": "clear_tool_uses_20250919"}]},
  "tools": ["..."],
  "messages": ["..."]
}
```

(That request also needs the beta header `anthropic-beta: context-management-2025-06-27`.) Context
editing and compaction work within one session; memory works across sessions; long-running agents often
use all three.

:::quiz
A system prompt starts with `Current time: 2026-11-30 10:42:17`, followed by 8,000 tokens of fixed
instructions with a `cache_control` breakpoint at the end. What happens across requests?

- [ ] The 8,000 tokens are cached; only the first line is billed at full price
- [x] Almost nothing is cached: the first line changes every request, and the cache is a prefix match
- [ ] The API detects the timestamp and ignores it for caching
- [ ] It's cached, but only for 5 minutes

The prefix differs at the very beginning, so no earlier entry ever matches. Move the time to the end of
the prompt (or into a later message), or drop it.
:::

:::quiz
A response reports `input_tokens: 3000`, `cache_creation_input_tokens: 2000` and
`cache_read_input_tokens: 95000`. How big was the prompt?

- [ ] 3,000 tokens
- [ ] 95,000 tokens
- [x] 100,000 tokens
- [ ] 97,000 tokens

`input_tokens` is only the uncached remainder. The total prompt is the sum of all three fields.
:::

:::exercise Shared prefix {easy}
Two consecutive requests are given as their rendered blocks. Find how much of the first is a prefix of
the second (what the second could read from the cache), ignoring cache markers.

**Input:** the blocks of request 1, a line `---`, then the blocks of request 2. Each block is a line
`TOKENS TEXT`; a block may end with the marker ` [cache]`, which is not part of its text.
**Output:** `shared prefix: K blocks, T tokens` (`T` from request 1's counts), then one of:

- `first difference at block N` (1-based) followed by the two lines `  1: TEXT` and `  2: TEXT`,
- `identical`,
- `request 2 extends request 1 by M blocks` (or `request 1 extends request 2 by M blocks`).

```cpp starter
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
    }
    while (std::getline(std::cin, line)) {
    }
    std::cout << "identical\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

using Blocks = std::vector<std::pair<long long, std::string>>;

std::pair<long long, std::string> parseBlock(std::string line) {
    const std::string marker = " [cache]";
    if (line.size() >= marker.size() && line.compare(line.size() - marker.size(), marker.size(), marker) == 0)
        line.erase(line.size() - marker.size());
    auto space = line.find(' ');
    return {std::stoll(line.substr(0, space)), space == std::string::npos ? "" : line.substr(space + 1)};
}

int main() {
    Blocks a, b;
    std::string line;
    bool second = false;
    while (std::getline(std::cin, line)) {
        if (line == "---") { second = true; continue; }
        if (line.empty()) continue;
        (second ? b : a).push_back(parseBlock(line));
    }
    std::size_t k = 0;
    long long tokens = 0;
    while (k < a.size() && k < b.size() && a[k].second == b[k].second) tokens += a[k++].first;
    std::cout << "shared prefix: " << k << " blocks, " << tokens << " tokens\n";
    if (k < a.size() && k < b.size())
        std::cout << "first difference at block " << k + 1 << "\n  1: " << a[k].second << "\n  2: " << b[k].second << '\n';
    else if (a.size() == b.size()) std::cout << "identical\n";
    else if (b.size() > a.size()) std::cout << "request 2 extends request 1 by " << b.size() - a.size() << " blocks\n";
    else std::cout << "request 1 extends request 2 by " << a.size() - b.size() << " blocks\n";
}
```

```hint
Strip the ` [cache]` marker before comparing: the moving breakpoint differs between consecutive requests
but isn't part of the content.
```

```stdin
1200 [tools] get_weather, search
3000 [system] You are a travel assistant. [cache]
40 [user] Plan a day in Paris.
---
1200 [tools] get_weather, search
3000 [system] You are a travel assistant.
40 [user] Plan a day in Paris.
350 [assistant] Here's a plan... [cache]
25 [user] Add a museum.
```

```expected
shared prefix: 3 blocks, 4240 tokens
request 2 extends request 1 by 2 blocks
```

```stdin
1200 [tools] get_weather, search
3020 [system] Today is 2026-11-30. You are a travel assistant. [cache]
40 [user] Plan a day in Paris.
---
1200 [tools] get_weather, search
3020 [system] Today is 2026-12-01. You are a travel assistant. [cache]
40 [user] Plan a day in Paris.
```

```expected
shared prefix: 1 blocks, 1200 tokens
first difference at block 2
  1: [system] Today is 2026-11-30. You are a travel assistant.
  2: [system] Today is 2026-12-01. You are a travel assistant.
```

```stdin
10 a
20 b [cache]
---
10 a [cache]
20 b
```

```expected hidden
shared prefix: 2 blocks, 30 tokens
identical
```

```stdin
5 x
6 y
7 z
---
5 x
```

```expected hidden
shared prefix: 1 blocks, 5 tokens
request 1 extends request 2 by 2 blocks
```
:::

:::exercise Simulate the cache {medium}
Simulate prompt caching over a session with **automatic caching** (one breakpoint at the end of each
request), using this model:

- Each request at time `t` (minutes) has blocks with token counts. Its prompt is the whole block list.
- First, entries not used for `TTL` minutes or more are gone (an entry is gone when `t - lastUsed >= TTL`).
- **Read:** the longest remaining entry whose blocks are a prefix of this request (equal texts, in order)
  is read: `cache_read = its tokens`, and its `lastUsed` becomes `t`.
- **Write:** if the prompt has at least `MIN` tokens, an entry for the whole prompt is stored (or
  refreshed) with `lastUsed = t`, and `cache_write = total - cache_read`. Otherwise nothing is read or
  written.
- `input = total - cache_read - cache_write`.

Cost is measured in hundredths of an input token: `10 * read + 125 * write + 100 * input` (reads cost
0.1x, writes 1.25x).

**Input:** a line `TTL MIN`, then requests: a line `request T` followed by its block lines `TOKENS TEXT`.
**Output:** per request, `request N (t=T): read=R write=W input=I`, then `cost: C vs U uncached` where both
are printed in tokens with 2 digits after the decimal point (`C / 100`, and `U` is the total of all
prompts).

```cpp starter
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    long long ttl, minTokens;
    std::cin >> ttl >> minTokens;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Request {
    long long time = 0;
    std::vector<std::string> texts;
    std::vector<long long> tokens;
};

struct Entry {
    std::vector<std::string> texts;
    long long tokens = 0, lastUsed = 0;
};

std::string money(long long hundredths) {
    std::ostringstream s;
    s << hundredths / 100 << '.' << std::setw(2) << std::setfill('0') << hundredths % 100;
    return s.str();
}

int main() {
    long long ttl, minTokens;
    std::cin >> ttl >> minTokens;
    std::string line;
    std::getline(std::cin, line);
    std::vector<Request> reqs;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        if (line.rfind("request ", 0) == 0) {
            reqs.emplace_back();
            reqs.back().time = std::stoll(line.substr(8));
            continue;
        }
        if (reqs.empty()) continue;
        auto space = line.find(' ');
        reqs.back().tokens.push_back(std::stoll(line.substr(0, space)));
        reqs.back().texts.push_back(space == std::string::npos ? "" : line.substr(space + 1));
    }

    std::vector<Entry> cache;
    long long cost = 0, uncached = 0;
    for (std::size_t n = 0; n < reqs.size(); ++n) {
        const Request& r = reqs[n];
        long long t = r.time, total = 0;
        for (long long x : r.tokens) total += x;
        uncached += total;
        std::erase_if(cache, [&](const Entry& e) { return t - e.lastUsed >= ttl; });
        long long read = 0, write = 0;
        if (total >= minTokens) {
            Entry* best = nullptr;
            for (Entry& e : cache) {
                bool prefix = e.texts.size() <= r.texts.size();
                for (std::size_t i = 0; prefix && i < e.texts.size(); ++i) prefix = e.texts[i] == r.texts[i];
                if (prefix && (!best || e.texts.size() > best->texts.size())) best = &e;
            }
            if (best) {
                read = best->tokens;
                best->lastUsed = t;
            }
            write = total - read;
            bool found = false;
            for (Entry& e : cache)
                if (e.texts == r.texts) {
                    e.lastUsed = t;
                    found = true;
                }
            if (!found) cache.push_back({r.texts, total, t});
        }
        long long input = total - read - write;
        cost += 10 * read + 125 * write + 100 * input;
        std::cout << "request " << n + 1 << " (t=" << t << "): read=" << read << " write=" << write << " input=" << input
                  << '\n';
    }
    std::cout << "cost: " << money(cost) << " vs " << money(uncached * 100) << " uncached\n";
}
```

```hint
An entry is just "the full block list of an earlier request" plus its token total and last-use time.
Reads can only land on such entries, which is how real caches behave: a read needs an earlier breakpoint
at that exact position.
```

```hint
`std::erase_if(vector, predicate)` (C++20) removes the expired entries in one line.
```

```hint
Identical consecutive requests read the whole prompt and write nothing: `write = total - read = 0`.
```

```stdin
5 1000
request 0
1500 tools+system
50 user: plan a trip
request 1
1500 tools+system
50 user: plan a trip
400 assistant: tool_use search
300 user: tool_result
request 3
1500 tools+system
50 user: plan a trip
400 assistant: tool_use search
300 user: tool_result
200 assistant: answer
30 user: thanks
```

```expected
request 1 (t=0): read=0 write=1550 input=0
request 2 (t=1): read=1550 write=700 input=0
request 3 (t=3): read=2250 write=230 input=0
cost: 3480.00 vs 6280.00 uncached
```

```stdin
5 1000
request 0
1500 tools+system
50 user: question A
request 2
1500 tools+system
50 user: question B
request 10
1500 tools+system
50 user: question B
```

```expected
request 1 (t=0): read=0 write=1550 input=0
request 2 (t=2): read=0 write=1550 input=0
request 3 (t=10): read=0 write=1550 input=0
cost: 5812.50 vs 4650.00 uncached
```

```stdin
60 500
request 0
400 small prompt
request 1
400 small prompt
200 more
request 30
400 small prompt
200 more
request 95
400 small prompt
200 more
request 130
400 small prompt
200 more
50 tail
```

```expected hidden
request 1 (t=0): read=0 write=0 input=400
request 2 (t=1): read=0 write=600 input=0
request 3 (t=30): read=600 write=0 input=0
request 4 (t=95): read=0 write=600 input=0
request 5 (t=130): read=600 write=50 input=0
cost: 2082.50 vs 2850.00 uncached
```
:::

:::exercise Order the prompt for caching {medium}
Arrange prompt components so the stable ones come first, and place cache breakpoints at the stability
boundaries.

Classes from most to least stable: `static`, `daily`, `session`, `turn`, `request`. Order the components
by class, keeping the input order within a class. Then, after the **last** component of each class that
is followed by a less stable component, place a breakpoint, if the prefix up to there has at least `MIN`
tokens.

**Input:** a line `MIN`, then lines `NAME CLASS TOKENS`.
**Output:** the ordered components as `N. NAME (CLASS, TOKENS)`; after a component with a breakpoint, a
line `   -- breakpoint (prefix P tokens)`, or `   -- no breakpoint: prefix P below MIN` if the prefix is
too short. Then `breakpoints: B`, then a line `warning: NAME changes on every request` for each `request`
component (in output order).

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    long long minTokens;
    std::cin >> minTokens;
    std::string name, cls;
    long long tokens;
    int n = 0;
    while (std::cin >> name >> cls >> tokens) std::cout << ++n << ". " << name << " (" << cls << ", " << tokens << ")\n";
    std::cout << "breakpoints: 0\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Component {
    std::string name, cls;
    long long tokens;
    int rank;
};

int main() {
    const std::map<std::string, int> ranks = {{"static", 0}, {"daily", 1}, {"session", 2}, {"turn", 3}, {"request", 4}};
    long long minTokens;
    std::cin >> minTokens;
    std::vector<Component> cs;
    std::string name, cls;
    long long tokens;
    while (std::cin >> name >> cls >> tokens) cs.push_back({name, cls, tokens, ranks.at(cls)});
    std::stable_sort(cs.begin(), cs.end(), [](const Component& a, const Component& b) { return a.rank < b.rank; });

    long long prefix = 0;
    int breakpoints = 0;
    for (std::size_t i = 0; i < cs.size(); ++i) {
        prefix += cs[i].tokens;
        std::cout << i + 1 << ". " << cs[i].name << " (" << cs[i].cls << ", " << cs[i].tokens << ")\n";
        bool boundary = i + 1 < cs.size() && cs[i + 1].rank > cs[i].rank;   // last of its class, more volatile next
        if (!boundary) continue;
        if (prefix >= minTokens) {
            std::cout << "   -- breakpoint (prefix " << prefix << " tokens)\n";
            ++breakpoints;
        } else {
            std::cout << "   -- no breakpoint: prefix " << prefix << " below " << minTokens << '\n';
        }
    }
    std::cout << "breakpoints: " << breakpoints << '\n';
    for (const auto& c : cs)
        if (c.cls == "request") std::cout << "warning: " << c.name << " changes on every request\n";
}
```

```hint
`std::stable_sort` by class rank keeps the input order of components in the same class.
```

```hint
After sorting, a component ends its class exactly when the next component has a higher rank.
```

```stdin
1024
history turn 5000
tools static 4000
timestamp request 20
instructions static 2500
user_profile session 300
docs_index daily 1500
```

```expected
1. tools (static, 4000)
2. instructions (static, 2500)
   -- breakpoint (prefix 6500 tokens)
3. docs_index (daily, 1500)
   -- breakpoint (prefix 8000 tokens)
4. user_profile (session, 300)
   -- breakpoint (prefix 8300 tokens)
5. history (turn, 5000)
   -- breakpoint (prefix 13300 tokens)
6. timestamp (request, 20)
breakpoints: 4
warning: timestamp changes on every request
```

```stdin
512
a session 100
b session 100
c turn 600
d turn 10
```

```expected
1. a (session, 100)
2. b (session, 100)
   -- no breakpoint: prefix 200 below 512
3. c (turn, 600)
4. d (turn, 10)
breakpoints: 0
```

```stdin
100
x request 5
y static 50
z static 60
w request 7
```

```expected hidden
1. y (static, 50)
2. z (static, 60)
   -- breakpoint (prefix 110 tokens)
3. x (request, 5)
4. w (request, 7)
breakpoints: 1
warning: x changes on every request
warning: w changes on every request
```
:::
