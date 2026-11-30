---
title: Subagents, Fan-Out and Fan-In
summary: Why delegating to subagents keeps the coordinator's context small, how to brief them, sharding work across a fixed number of workers, merging their reports, and when a single agent is better.
---

An orchestrator that does all the reading itself fills its own context window. Every file it opens and every
search result it gets stays in the conversation and is **re-sent on every later turn**. A task that reads
forty files ends up paying for those forty files dozens of times, and the useful signal (the three lines
that mattered) is buried in noise the model must keep attending to.

A **subagent** is a nested agent loop with a **fresh context window**. The coordinator sends it a brief,
the subagent does the heavy reading and tool calling in its own context, and only its **report** comes
back. That is the whole trick:

```text
coordinator context (inline)       coordinator context (delegated)
  system + task                      system + task
  read a.cpp      (6,000 tokens)     brief -> worker 1   (300)
  read b.cpp      (5,500 tokens)     brief -> worker 2   (300)
  grep results    (4,000 tokens)     report <- worker 1  (400)
  read c.cpp      (7,000 tokens)     report <- worker 2  (350)
  ...                                ...
```

**Fan-out** is sending independent subtasks to several subagents at once; **fan-in** is collecting and
merging their reports. Because the subtasks are independent they can run in parallel, so fan-out saves wall
clock time as well as context.

## Where you'll meet subagents

- **Claude Code** can spawn subagents through a delegation tool. You can define your own in
  `.claude/agents/<name>.md` files: a name, a description that tells the main agent when to use it, a
  system prompt, and the subset of tools it may use (a read-only reviewer gets no edit tools).
- **Claude Managed Agents** (Anthropic's hosted agent runtime) has multiagent sessions: a coordinator can
  delegate to a roster of agents, each running in its own **thread** with its own context, model, prompt and
  tools, while all threads share the session's container filesystem. Delegation is one level deep.
- In your **own harness**, a subagent is simply another instance of your agent loop with its own message
  list, started from a tool the coordinator calls (for example `delegate(task, agent)`), whose result is
  the subagent's final text.

These products change quickly; check the current docs at
[platform.claude.com/docs](https://platform.claude.com/docs) and [code.claude.com/docs](https://code.claude.com/docs)
for exact fields and limits.

## Writing the brief

A subagent sees **none** of the coordinator's conversation. Everything it needs must be in the brief:

- the specific question or job, and what is out of scope
- the inputs: file paths, ids, URLs, the exact test command
- constraints: read-only? time or tool budget? which tools to prefer?
- the **report format**: "a list of findings as `file:line severity message`, or `none found`"

The report format is the fan-in contract. If five reviewers each return free-form essays, merging them is a
job for another model call; if they return structured findings, merging is ordinary code.

## The costs

Delegation is not free, and it is not always a win:

- **More total tokens.** Each subagent re-reads its brief, has its own system prompt, and the coordinator
  still reads every report. Anthropic reported that its multi-agent research system used many times more
  tokens than a single chat ([How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)).
  It pays off on broad tasks with lots of independent reading; it is waste on small tasks.
- **No shared cache.** A subagent starts a new prompt prefix, so it can't reuse the coordinator's prompt
  cache.
- **Lost context.** If the decision needs the raw details (not a summary), delegating the reading hides
  exactly what the coordinator needed.
- **Coordination overhead.** Every delegation is a round trip plus a re-briefing.

Good fits: "review these 12 files for concurrency bugs", "research these five vendors", "extract fields from
200 documents". Poor fits: a one-step task, a tightly coupled change where every part depends on every other
part, or answering one question at a time (there, extra "checker" agents that redo the same answer mostly
multiply the cost).

## Sharding work across a fixed number of workers

When you have more items than subagents (40 documents, 4 workers), you must split the items into balanced
**shards**. A simple, effective rule is **longest processing time first (LPT)**: sort items by size,
largest first, and give each one to the currently least-loaded worker. Putting the big items down first
means the small ones can fill the gaps at the end.

## Fan-in: merging reports

Merging is where you deduplicate (three reviewers found the same bug), resolve disagreements (one says
`high`, another `medium`), and order the result for the next consumer. Do it in code wherever the report
format allows. Keep track of **who** reported each finding: agreement between independent reviewers is
useful evidence, and a finding only one reviewer saw is the first thing to double-check.

:::quiz
Why does delegating file reading to a subagent usually make the *coordinator* cheaper per turn?

- [ ] Subagents run on a discounted API tier
- [x] The bulky tool results stay in the subagent's context; only the short report is added to the coordinator's conversation
- [ ] The coordinator's prompt cache is shared with the subagent
- [ ] Subagents can't call tools, so they use fewer tokens

Every token in the coordinator's conversation is re-sent on each later turn. Keeping 20,000 tokens of file
contents out of it, and adding a 400-token report instead, shrinks every later request.
:::

:::quiz
Which task is the **worst** fit for fan-out to subagents?

- [ ] Summarise each of 60 support tickets into one line
- [ ] Check five independent services' configs for a deprecated setting
- [x] Rename a function where every call site's change depends on decisions made at the others
- [ ] Research three competitors' pricing pages

Fan-out shines when pieces are independent. A tightly coupled change needs one context that sees all of it;
splitting it makes each subagent guess at decisions the others are making.
:::

:::exercise Context cost of delegation {easy}
Compare how much a coordinator's context grows when it does the work inline versus delegating each task.

**Input:** the first line is `brief B`: the tokens of each delegation brief. Each following line is
`task NAME TOOL_TOKENS REPORT_TOKENS`: the tokens of tool results the task produces and the tokens of the
report a subagent would send back.

- inline growth = the sum of all `TOOL_TOKENS`
- delegated growth = the sum over tasks of `B + REPORT_TOKENS`
- a subagent's own context = `B + TOOL_TOKENS + REPORT_TOKENS`

**Output:**

```text
inline: X
delegated: Y
saved: Z (P%)
largest subagent: NAME (N tokens)
```

`P` is `Z / X * 100` with exactly one decimal place. If delegation does not save anything (`Y >= X`), print
`saved: none` instead of the third line. For the last line, ties go to the task listed first. All values fit
in `long long`, and there is at least one task with `X > 0`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    long long brief;
    std::cin >> word >> brief;
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::string word, name, bestName;
    long long brief = 0, tool = 0, report = 0, inl = 0, del = 0, best = -1;
    std::cin >> word >> brief;
    while (std::cin >> word >> name >> tool >> report) {
        inl += tool;
        del += brief + report;
        long long own = brief + tool + report;
        if (own > best) {
            best = own;
            bestName = name;
        }
    }
    std::cout << "inline: " << inl << '\n' << "delegated: " << del << '\n';
    if (del >= inl) {
        std::cout << "saved: none\n";
    } else {
        double pct = static_cast<double>(inl - del) / static_cast<double>(inl) * 100.0;
        std::cout << "saved: " << inl - del << " (" << std::fixed << std::setprecision(1) << pct << "%)\n";
    }
    std::cout << "largest subagent: " << bestName << " (" << best << " tokens)\n";
}
```

```hint
`std::fixed << std::setprecision(1)` from `<iomanip>` prints a `double` with exactly one decimal.
```

```stdin
brief 300
task auth 18000 400
task billing 12500 350
task search 9000 500
```

```expected
inline: 39500
delegated: 2150
saved: 37350 (94.6%)
largest subagent: auth (18700 tokens)
```

```stdin
brief 800
task tiny 500 300
task small 900 200
```

```expected
inline: 1400
delegated: 2100
saved: none
largest subagent: small (1900 tokens)
```

```stdin
brief 100
task a 1000 100
task b 1000 100
task c 1 1
```

```expected hidden
inline: 2001
delegated: 501
saved: 1500 (75.0%)
largest subagent: a (1200 tokens)
```
:::

:::exercise Shard documents across subagents {medium}
Split documents among `k` subagents with the longest-processing-time-first rule.

**Input:** the first line is `k`. Each following line is `NAME TOKENS`.

**Algorithm:** sort documents by tokens descending (ties: name ascending). Assign each, in that order, to the
subagent with the smallest current load (ties: the lowest index). Subagents are numbered from 1.

**Output:** for each subagent from 1 to `k`: `agent I (LOAD): NAMES` with its documents in assignment order,
or `agent I (0): idle` if it got none. Then `imbalance: D`, the difference between the largest and smallest
load.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int k;
    std::cin >> k;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::size_t k;
    std::cin >> k;
    std::vector<std::pair<std::string, long long>> docs;
    std::string name;
    long long tokens;
    while (std::cin >> name >> tokens) docs.emplace_back(name, tokens);
    std::sort(docs.begin(), docs.end(), [](const auto& a, const auto& b) {
        return a.second != b.second ? a.second > b.second : a.first < b.first;
    });
    std::vector<long long> load(k, 0);
    std::vector<std::vector<std::string>> assigned(k);
    for (const auto& [n, t] : docs) {
        std::size_t best = 0;
        for (std::size_t i = 1; i < k; ++i)
            if (load[i] < load[best]) best = i;
        load[best] += t;
        assigned[best].push_back(n);
    }
    for (std::size_t i = 0; i < k; ++i) {
        std::cout << "agent " << i + 1 << " (" << load[i] << "):";
        if (assigned[i].empty()) std::cout << " idle";
        for (const auto& n : assigned[i]) std::cout << ' ' << n;
        std::cout << '\n';
    }
    auto [mn, mx] = std::minmax_element(load.begin(), load.end());
    std::cout << "imbalance: " << *mx - *mn << '\n';
}
```

```hint
A linear scan for the minimum load with a strict `<` keeps the lowest index on ties. (A priority queue of
`(load, index)` pairs does the same in `O(log k)` per document.)
```

```stdin
3
spec.md 9000
api.md 7000
faq.md 3000
notes.md 3000
changelog.md 6000
readme.md 2000
```

```expected
agent 1 (11000): spec.md readme.md
agent 2 (10000): api.md notes.md
agent 3 (9000): changelog.md faq.md
imbalance: 2000
```

```stdin
4
a 10
b 10
```

```expected
agent 1 (10): a
agent 2 (10): b
agent 3 (0): idle
agent 4 (0): idle
imbalance: 10
```

```stdin
2
huge 100
m1 30
m2 30
m3 30
m4 20
s1 5
```

```expected hidden
agent 1 (105): huge s1
agent 2 (110): m1 m2 m3 m4
imbalance: 5
```
:::

:::exercise Merge subagent reports {medium}
Several reviewer subagents reported findings in a fixed format. Merge them.

**Input:** one finding per line: `AGENT SEVERITY FILE:LINE MESSAGE...`, where `SEVERITY` is one of `low`,
`medium`, `high`, `critical`, `LINE` is a positive integer, and the message is the rest of the line (one or
more words, keep it exactly, with single spaces between words).

Two findings are the **same** if they have the same file, line and message. Merge each group of same
findings into one, with the **highest** severity among them and the set of agents that reported it.

**Output:** the merged findings sorted by severity (critical first), then file ascending, then line
ascending (numerically), then message ascending, each as

```text
[SEVERITY] FILE:LINE MESSAGE (agents: A,B)
```

with agent names sorted and unique. Finish with a summary line
`critical=N high=N medium=N low=N` counting merged findings.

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

int rank(const std::string& s) {
    if (s == "critical") return 3;
    if (s == "high") return 2;
    if (s == "medium") return 1;
    return 0;
}

int main() {
    const char* names[] = {"low", "medium", "high", "critical"};
    struct Merged {
        int sev = 0;
        std::set<std::string> agents;
    };
    std::map<std::tuple<std::string, int, std::string>, Merged> merged;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string agent, sev, loc;
        if (!(in >> agent >> sev >> loc)) continue;
        std::string msg, w;
        while (in >> w) msg += (msg.empty() ? "" : " ") + w;
        auto colon = loc.rfind(':');
        std::string file = loc.substr(0, colon);
        int ln = std::stoi(loc.substr(colon + 1));
        Merged& m = merged[{file, ln, msg}];
        m.sev = std::max(m.sev, rank(sev));
        m.agents.insert(agent);
    }
    std::vector<std::pair<std::tuple<std::string, int, std::string>, Merged>> all(merged.begin(), merged.end());
    std::stable_sort(all.begin(), all.end(), [](const auto& a, const auto& b) { return a.second.sev > b.second.sev; });
    int counts[4] = {0, 0, 0, 0};
    for (const auto& [key, m] : all) {
        const auto& [file, ln, msg] = key;
        ++counts[m.sev];
        std::cout << '[' << names[m.sev] << "] " << file << ':' << ln << ' ' << msg << " (agents: ";
        bool first = true;
        for (const auto& a : m.agents) {
            std::cout << (first ? "" : ",") << a;
            first = false;
        }
        std::cout << ")\n";
    }
    std::cout << "critical=" << counts[3] << " high=" << counts[2] << " medium=" << counts[1] << " low=" << counts[0] << '\n';
}
```

```hint
Use a `std::map` keyed by `std::tuple<file, line, message>`: tuples compare element by element, which
is exactly the file / line / message order. Then a *stable* sort by severity keeps that order within a
severity.
```

```hint
Store the line as an `int`, not a string, or `a.cpp:10` sorts before `a.cpp:9`.
```

```stdin
r1 high src/pool.cpp:42 lock not released on error path
r2 medium src/pool.cpp:42 lock not released on error path
r3 low src/http.cpp:9 retry without backoff
r2 high src/http.cpp:10 response body leaked
r1 critical src/auth.cpp:7 token compared with ==
```

```expected
[critical] src/auth.cpp:7 token compared with == (agents: r1)
[high] src/http.cpp:10 response body leaked (agents: r2)
[high] src/pool.cpp:42 lock not released on error path (agents: r1,r2)
[low] src/http.cpp:9 retry without backoff (agents: r3)
critical=1 high=2 medium=0 low=1
```

```stdin
a low x.cpp:10 m
b low x.cpp:9 m
a low x.cpp:10 m
c low x.cpp:10 another   message
```

```expected hidden
[low] x.cpp:9 m (agents: b)
[low] x.cpp:10 another message (agents: c)
[low] x.cpp:10 m (agents: a)
critical=0 high=0 medium=0 low=3
```
:::
