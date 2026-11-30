---
title: Context Windows and Truncation
summary: Budget the context window like a scarce resource, keep long agent transcripts under it with sliding windows, tool-result clearing and summarization, and preserve the invariants (tool pairs, the task, stable prefixes) that make truncation safe.
---

A long-running agent accumulates context fast: every tool result, every file it read, every turn. Even a
1M-token window fills up, and long before it does, two other problems appear: **cost** (every call
re-sends everything) and **quality** (a model searching a huge, mostly stale context for the few tokens
that matter does worse than one given a focused context). Managing context is one of the core skills of
agent engineering, often called **context engineering**: give the model the smallest set of high-signal
tokens that lets it do the next step well.

## Budgeting the window

Think of each call's window as a budget split between parts with very different behavior:

| Part | Size over time | Notes |
| --- | --- | --- |
| system prompt + tool definitions | fixed | keep stable (caching, next lesson) |
| the task (first user message) | fixed | never drop it: it says what "done" means |
| conversation history | grows every turn | the part you manage |
| retrieved documents | per turn | retrieve less, but better (lessons 4 and 5) |
| reserved output | `max_tokens` | must stay free for the reply, including any thinking |

A harness checks before every call that `fixed + history + retrieved + reserved` fits the window, ideally
with a safety margin, and starts trimming well before the hard limit.

## Strategy 1: sliding window

Drop the **oldest** turns first, keeping the task at the front and the most recent turns verbatim. Two
invariants make it safe:

- **Drop whole turns.** An assistant message with `tool_use` blocks and the user message with their
  `tool_result` blocks belong together; dropping one without the other produces an invalid transcript
  (a result answering nothing, or a call never answered). Dropping assistant/user pairs also keeps the
  roles alternating.
- **Keep the task.** The first user message usually states the goal. A window that slides past it leaves
  the agent working without knowing why.

## Strategy 2: clear old tool results

Tool results are typically the bulk of an agent's context, and old ones are rarely needed in full (the
model already used them). Replace the **content** of old results with a short placeholder such as
`[result cleared to save space]`, keeping the `tool_use` / `tool_result` pair itself, so the transcript
stays valid and the model still sees *that* it called the tool. Keep the most recent few results intact.

## Strategy 3: summarize

When the history passes a threshold, fold the oldest part into a **summary**: call a model (often a
cheaper one) with those messages and an instruction like "Summarize the progress so far: decisions made,
facts learned, open questions." Replace them with the summary and keep recent turns verbatim. Summaries
lose detail, so write the summarization prompt to keep what matters for *this* task (file paths, error
messages, user preferences).

## Edit the history carefully

Every truncation is an edit to the transcript, and edits have costs on current APIs:

- **Prompt caching** matches requests from the start (next lesson). Anything you change invalidates the
  cache from that point on, so prefer edits that keep the remaining history **byte-identical**: drop a
  block of turns from the front, or replace a whole prefix with one summary, and then leave it alone for a
  while. Re-truncating on every turn means paying full price on every turn.
- **Thinking blocks.** On recent Claude models, thinking blocks are bound to the conversation that
  produced them: if you edit earlier turns, replayed thinking blocks after the edit can be dropped or
  rejected by the API. Dropping complete turns from the front, or summarizing the entire prefix, avoids
  this; rewriting turns in the middle does not.

Both are reasons to consider **server-side** context management (next lesson), where the API clears old
tool results or compacts the conversation for you in a way that is designed to stay consistent.

:::quiz
An agent's transcript is over budget. Which edit is **unsafe**?

- [ ] Dropping the oldest assistant message and the user message with its tool results, together
- [ ] Replacing the content of an old `tool_result` with a short placeholder
- [x] Dropping an old assistant message with `tool_use` blocks but keeping the next user message's `tool_result` blocks
- [ ] Replacing the oldest ten messages after the task with one summary message

A `tool_result` must answer a `tool_use` in the message right before it. Orphaned results make the
transcript invalid.
:::

:::quiz
Why keep the first user message when sliding the window?

- [ ] The API rejects conversations whose first message changed
- [x] It usually states the task and the success criteria; without it the agent loses its goal
- [ ] It is always the shortest message
- [ ] It holds the tool definitions

Tool definitions live in `tools`, and the API accepts any valid conversation. But an agent that can no
longer see what it was asked to do will wander.
:::

:::exercise Does it fit {easy}
Report how a context window is used.

**Input:** a line `W R` (the window size and the reserved output tokens), then lines `NAME TOKENS`, one
per part of the prompt.
**Output:** one line per part, `NAME: T (P%)`, then `reserved output: R (P%)`, where `P` is
`100 * T / W` with 1 digit after the decimal point; then `free: F` if everything fits, or `over by X`.

```cpp starter
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    long long w, r;
    std::cin >> w >> r;
    std::string name;
    long long t;
    while (std::cin >> name >> t) {
    }
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    long long w, r;
    std::cin >> w >> r;
    std::cout << std::fixed << std::setprecision(1);
    auto pct = [&](long long t) { return 100.0 * static_cast<double>(t) / static_cast<double>(w); };
    std::string name;
    long long t, used = 0;
    while (std::cin >> name >> t) {
        used += t;
        std::cout << name << ": " << t << " (" << pct(t) << "%)\n";
    }
    std::cout << "reserved output: " << r << " (" << pct(r) << "%)\n";
    used += r;
    if (used <= w) std::cout << "free: " << w - used << '\n';
    else std::cout << "over by " << used - w << '\n';
}
```

```hint
Accumulate the parts' tokens and add the reserved output at the end; the window fits when the sum is at
most `W`.
```

```stdin
200000 16000
system 3000
tools 4600
history 120000
retrieved 30000
```

```expected
system: 3000 (1.5%)
tools: 4600 (2.3%)
history: 120000 (60.0%)
retrieved: 30000 (15.0%)
reserved output: 16000 (8.0%)
free: 26400
```

```stdin
1000 300
system 200
history 600
```

```expected
system: 200 (20.0%)
history: 600 (60.0%)
reserved output: 300 (30.0%)
over by 100
```

```stdin
1000000 128000
system 2400
tools 12000
history 857400
```

```expected hidden
system: 2400 (0.2%)
tools: 12000 (1.2%)
history: 857400 (85.7%)
reserved output: 128000 (12.8%)
free: 200
```
:::

:::exercise Slide the window {medium}
Keep a transcript under a token budget by dropping **whole turns** from the front.

Messages are numbered from 1 and strictly alternate `user`, `assistant`, `user`, ..., ending with a
`user` message. Message 1 (the task) and the last message are always kept. A **turn** is an assistant
message together with the user message right after it: messages (2, 3), (4, 5), and so on. Drop the
oldest turns, one at a time, until the total of the kept messages is at most `B`. The last message is
never part of a droppable turn.

**Input:** `B`, then one line per message: `ROLE TOKENS`.
**Output:** `kept: I I I ...` (the kept message numbers), `tokens: T` and `dropped: D messages`; or, if
the budget can't be met even after dropping every droppable turn, `cannot fit: needs N` where `N` is the
total that remains.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    long long budget;
    std::cin >> budget;
    std::string role;
    long long tokens;
    std::vector<long long> sizes;
    while (std::cin >> role >> tokens) sizes.push_back(tokens);
    std::cout << "kept:";
    for (std::size_t i = 0; i < sizes.size(); ++i) std::cout << ' ' << i + 1;
    std::cout << '\n';
}
```

```cpp solution
#include <iostream>
#include <numeric>
#include <string>
#include <vector>

int main() {
    long long budget;
    std::cin >> budget;
    std::string role;
    long long tokens;
    std::vector<long long> sizes;
    while (std::cin >> role >> tokens) sizes.push_back(tokens);
    const std::size_t n = sizes.size();

    long long total = std::accumulate(sizes.begin(), sizes.end(), 0LL);
    std::size_t firstKept = 2;   // index (1-based) of the oldest kept message after the task
    // turns are (firstKept, firstKept + 1) while firstKept + 1 < n, so the last message never goes
    while (total > budget && firstKept + 1 < n) {
        total -= sizes[firstKept - 1] + sizes[firstKept];
        firstKept += 2;
    }
    if (total > budget) {
        std::cout << "cannot fit: needs " << total << '\n';
        return 0;
    }
    std::cout << "kept: 1";
    for (std::size_t i = firstKept; i <= n; ++i) std::cout << ' ' << i;
    std::cout << "\ntokens: " << total << "\ndropped: " << firstKept - 2 << " messages\n";
}
```

```hint
Because the transcript alternates and turns are pairs, the kept messages are always message 1 followed by
a contiguous suffix that starts at an even number. Track where that suffix starts.
```

```hint
Message `n` is the last one: a turn `(i, i + 1)` may be dropped only if `i + 1 < n`.
```

```stdin
1000
user 100
assistant 300
user 400
assistant 200
user 150
assistant 50
user 100
```

```expected
kept: 1 4 5 6 7
tokens: 600
dropped: 2 messages
```

```stdin
5000
user 100
assistant 300
user 400
```

```expected
kept: 1 2 3
tokens: 800
dropped: 0 messages
```

```stdin
250
user 200
assistant 10
user 10
assistant 10
user 100
```

```expected hidden
cannot fit: needs 310
```

```stdin
100
user 60
assistant 900
user 40
```

```expected hidden
cannot fit: needs 1000
```

```stdin
10
user 10
```

```expected hidden
kept: 1
tokens: 10
dropped: 0 messages
```
:::

:::exercise Clear old tool results {medium}
Shrink a transcript by clearing the content of old tool results, oldest first, while keeping the most
recent `K` tool results intact. A cleared result costs exactly 5 tokens (the placeholder). Stop clearing
as soon as the total is at most the budget `B`.

**Input:** `B K`, then one line per message: `ROLE TOKENS` or, for user messages carrying tool results,
`tool_result TOKENS`.
**Output:** one line per message, `N ROLE TOKENS` (with the new size, and ` (cleared)` after cleared
results), then `total: T`, followed by `still over by X` if the budget couldn't be met.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    long long budget;
    int keep;
    std::cin >> budget >> keep;
    std::string role;
    long long tokens;
    int n = 0;
    while (std::cin >> role >> tokens) std::cout << ++n << ' ' << role << ' ' << tokens << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

struct Message {
    std::string role;
    long long tokens;
    bool cleared = false;
};

int main() {
    const long long PLACEHOLDER = 5;
    long long budget;
    int keep;
    std::cin >> budget >> keep;
    std::vector<Message> msgs;
    std::string role;
    long long tokens, total = 0;
    while (std::cin >> role >> tokens) {
        msgs.push_back({role, tokens});
        total += tokens;
    }
    std::vector<std::size_t> results;   // indices of tool results, oldest first
    for (std::size_t i = 0; i < msgs.size(); ++i)
        if (msgs[i].role == "tool_result") results.push_back(i);
    std::size_t clearable = results.size() > static_cast<std::size_t>(keep) ? results.size() - static_cast<std::size_t>(keep) : 0;
    for (std::size_t r = 0; r < clearable && total > budget; ++r) {
        Message& m = msgs[results[r]];
        total -= m.tokens - PLACEHOLDER;
        m.tokens = PLACEHOLDER;
        m.cleared = true;
    }
    for (std::size_t i = 0; i < msgs.size(); ++i)
        std::cout << i + 1 << ' ' << msgs[i].role << ' ' << msgs[i].tokens << (msgs[i].cleared ? " (cleared)" : "") << '\n';
    std::cout << "total: " << total << '\n';
    if (total > budget) std::cout << "still over by " << total - budget << '\n';
}
```

```hint
Collect the positions of all tool results first. Only the first `count - K` of them may be cleared, and
you clear them in order until the total fits.
```

```hint
A result that is already 5 tokens or smaller still becomes exactly 5 when cleared (the placeholder), so
clearing it can even grow the total. Clear it anyway if the rules reach it: the rule is "oldest first",
not "only if it helps".
```

```stdin
3000 1
user 200
assistant 100
tool_result 2500
assistant 100
tool_result 1800
assistant 120
tool_result 900
```

```expected
1 user 200
2 assistant 100
3 tool_result 5 (cleared)
4 assistant 100
5 tool_result 5 (cleared)
6 assistant 120
7 tool_result 900
total: 1430
```

```stdin
100 0
user 50
assistant 10
tool_result 40
assistant 10
tool_result 3
```

```expected
1 user 50
2 assistant 10
3 tool_result 5 (cleared)
4 assistant 10
5 tool_result 3
total: 78
```

```stdin
10 2
user 100
assistant 10
tool_result 500
assistant 10
tool_result 500
```

```expected hidden
1 user 100
2 assistant 10
3 tool_result 500
4 assistant 10
5 tool_result 500
total: 1120
still over by 1110
```
:::

:::exercise Summarize when full {medium}
Simulate a summarization hook on a growing conversation. Messages arrive one at a time. After each
arrival, if the context total is **greater** than the threshold `T`, summarize: replace every message
between the task (message 1, never summarized) and the last `K` messages with **one** summary whose size
is `ceil(sum / 10) + 20` tokens, where `sum` is the total size of what it replaces. An earlier summary
can be summarized again like any other message. If fewer than 2 messages lie in that range, nothing is
summarized.

**Input:** `T K`, then one line per arriving message: `NAME TOKENS`.
**Output:** for each summarization, `after NAME: summarized N messages (X tokens -> S)`; at the end,
`context: ENTRY, ENTRY, ...` where an entry is `NAME(TOKENS)` and a summary is named `summary`, then
`total: T`.

```cpp starter
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    long long threshold;
    std::size_t keep;
    std::cin >> threshold >> keep;
    std::string name;
    long long tokens;
    while (std::cin >> name >> tokens) {
    }
    std::cout << "total: 0\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    long long threshold;
    std::size_t keep;
    std::cin >> threshold >> keep;
    std::vector<std::pair<std::string, long long>> ctx;
    long long total = 0;
    std::string name;
    long long tokens;
    while (std::cin >> name >> tokens) {
        ctx.emplace_back(name, tokens);
        total += tokens;
        if (total <= threshold) continue;
        // the summarizable range: after the task, before the last `keep` messages
        std::size_t from = 1, to = ctx.size() > keep ? ctx.size() - keep : 0;
        if (to < from + 2) continue;
        long long sum = 0;
        for (std::size_t i = from; i < to; ++i) sum += ctx[i].second;
        long long summary = (sum + 9) / 10 + 20;
        std::cout << "after " << name << ": summarized " << to - from << " messages (" << sum << " tokens -> " << summary
                  << ")\n";
        ctx.erase(ctx.begin() + static_cast<std::ptrdiff_t>(from), ctx.begin() + static_cast<std::ptrdiff_t>(to));
        ctx.insert(ctx.begin() + static_cast<std::ptrdiff_t>(from), {"summary", summary});
        total += summary - sum;
    }
    std::cout << "context:";
    for (std::size_t i = 0; i < ctx.size(); ++i)
        std::cout << (i ? ", " : " ") << ctx[i].first << '(' << ctx[i].second << ')';
    std::cout << "\ntotal: " << total << '\n';
}
```

```hint
The range to summarize is the half-open index range `[1, size - K)`. Compute it after appending the new
message, and require at least 2 messages in it.
```

```hint
`ceil(sum / 10)` for non-negative integers is `(sum + 9) / 10`.
```

```stdin
1000 2
task 100
m1 300
m2 300
m3 300
m4 300
m5 50
```

```expected
after m4: summarized 2 messages (600 tokens -> 80)
context: task(100), summary(80), m3(300), m4(300), m5(50)
total: 830
```

```stdin
500 1
task 400
a 50
b 100
c 10
```

```expected
after c: summarized 2 messages (150 tokens -> 35)
context: task(400), summary(35), c(10)
total: 445
```

```stdin
300 2
task 50
a 100
b 100
c 100
d 100
e 100
f 100
```

```expected hidden
after d: summarized 2 messages (200 tokens -> 40)
after e: summarized 2 messages (140 tokens -> 34)
after f: summarized 2 messages (134 tokens -> 34)
context: task(50), summary(34), e(100), f(100)
total: 284
```
:::
