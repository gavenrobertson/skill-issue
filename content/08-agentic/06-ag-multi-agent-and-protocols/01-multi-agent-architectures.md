---
title: Multi-Agent Architectures
summary: Why and when to split work across several agents, the main architectures (lead and specialists, handoffs, pipelines), and the two ways agents share information - a blackboard or message passing.
---

A "multi-agent system" is several agent loops that cooperate, each with its own system prompt, tools and
context window. Done well, it buys you:

- **Specialisation.** A narrow prompt and a small tool set beat one giant prompt that tries to cover
  everything. A test-writer agent doesn't need deploy tools; a researcher doesn't need edit tools.
- **Context isolation.** Each agent keeps its own working notes, so nobody's context fills up with
  everyone's tool output (the subagent argument from the previous module).
- **Parallelism.** Independent agents run at the same time.
- **Privilege separation.** A reviewer that *can't* push code can't be tricked into pushing code. This is a
  safety property, and module 7 builds on it.

And it costs you: more total tokens, coordination round trips, information lost in every hand-over (the
"telephone game"), and runs that are harder to debug. The same advice as for workflows applies: **start with
one agent**, and split only when you can name what the split buys.

## Lead and specialists

The most common and most robust shape. A **lead** (coordinator, supervisor, orchestrator) owns the task
and the conversation with the user. It delegates well-scoped jobs to **specialists**, each of which works
in its own context and returns a report. The lead verifies and combines the reports and keeps the final
decisions for itself.

```text
                 ┌──────────── lead ────────────┐
                 │ plans, delegates, verifies,  │
                 │ writes the final answer      │
                 └──┬─────────────┬─────────────┘
          brief ▼   ▲ report      ▼ ▲
         researcher (read-only)   test writer (edits tests only)
```

Hosted runtimes build this in: in Claude Managed Agents, a coordinator declares a roster of other agents it
may call, each with its own model, prompt and tools, and the delegation tools appear automatically. Keep the
hierarchy shallow; Managed Agents, for instance, allows only one level of delegation.

## Handoffs

In a **handoff**, an agent transfers *control* (not just a subtask) to another agent, which then continues
the conversation directly. A triage agent reads the request and hands the user to the billing agent; the
billing agent may later hand back. The design questions are:

- **What context travels with the handoff?** The full transcript (expensive, may leak irrelevant
  details), a summary (lossy), or a structured hand-over note.
- **How do you stop ping-pong?** Two agents that each think the other should handle a request will hand it
  back and forth forever. Track the path, refuse to revisit an agent, and cap the number of hops.

## Pipelines

A fixed sequence of agents, each consuming the previous one's output: extractor -> verifier -> writer. It
is prompt chaining (module 5) where each link happens to be an agent. Pipelines are predictable and easy to
test; they can't adapt their own structure.

## Sharing information: blackboard or message passing

Agents that cooperate need to share state. There are two basic designs.

**Blackboard (shared state).** All agents read from and write to a common store: a shared directory, a
database table, a task list. An agent acts when the data it needs appears. In Managed Agents, all threads of
a session share the container filesystem, so "write your findings to `/work/findings/<topic>.json`" is a
blackboard. It is simple and decoupled (agents don't need to know about each other), but you need rules
about **who may write what**, or two agents will overwrite each other's work.

**Message passing.** Agents share nothing and communicate only through explicit messages. Ownership is
clear (each agent owns its own state), every interaction is visible in a log, and it maps naturally onto
separate processes or machines. The cost is plumbing: addressing, mailboxes, correlation of replies,
timeouts. The next lesson builds that plumbing.

| | Blackboard | Message passing |
| --- | --- | --- |
| Coupling | agents know the data layout | agents know each other's addresses |
| Visibility | look at the board | read the message log |
| Main risk | conflicting writes | lost or unanswered messages, deadlocks |
| Good for | many agents contributing pieces to one artifact | request/response collaboration, distributed agents |

Here is a lead with two scripted specialists. Each specialist only sees its brief, and the lead only sees
the reports:

```cpp run
#include <functional>
#include <iostream>
#include <map>
#include <string>
#include <vector>

using Specialist = std::function<std::string(const std::string& brief)>;

int main() {
    std::map<std::string, Specialist> roster = {
        {"researcher", [](const std::string& b) { return "3 sources found for '" + b + "'"; }},
        {"reviewer", [](const std::string& b) { return "1 issue in '" + b + "': missing timeout"; }},
    };
    struct Job {
        std::string who, brief;
    };
    std::vector<Job> plan = {{"researcher", "retry policies"}, {"reviewer", "src/http.cpp"}, {"designer", "logo"}};

    std::vector<std::string> reports;
    for (const Job& j : plan) {
        auto it = roster.find(j.who);
        if (it == roster.end()) {   // the lead's plan named an agent that isn't on the roster
            reports.push_back(j.who + ": not on the roster, handled by lead");
            continue;
        }
        reports.push_back(j.who + ": " + it->second(j.brief));
    }
    for (const auto& r : reports) std::cout << r << '\n';
}
```

```output
researcher: 3 sources found for 'retry policies'
reviewer: 1 issue in 'src/http.cpp': missing timeout
designer: not on the roster, handled by lead
```

:::quiz
Which is the strongest reason to give a review step its **own** agent instead of letting the main agent
review its own work?

- [ ] It always uses fewer tokens
- [x] The reviewer can have a narrow prompt and read-only tools, and it reads the change without the author's assumptions in its context
- [ ] Agents can't read their own output
- [ ] Multi-agent systems never hallucinate

Separate context and fewer privileges are the real gains. It costs *more* tokens, not fewer.
:::

:::quiz
Two agents keep handing a request back and forth. Which mechanism prevents this?

- [ ] A larger context window
- [ ] Running both agents on the same model
- [x] Tracking the handoff path, refusing to revisit an agent, and capping the number of hops
- [ ] Letting both agents answer at the same time

Loop protection has to be in the harness; neither agent can see that the other just handed it back.
:::

:::exercise Handoff router with loop protection {easy}
Route each request through a chain of handoffs, stopping on loops and on a hop limit.

**Input:** the first line is `max_hops H`. Then lines `handoff FROM KEYWORD TO` (in priority order for each
agent), then lines `request AGENT MESSAGE...`.

For each request, start at `AGENT` with the path `[AGENT]` and repeat:

1. Find the first `handoff` rule of the current agent (in input order) whose `KEYWORD` appears among the
   message's words (maximal runs of ASCII letters, compared lower-case; keywords are lower-case).
2. No rule: the outcome is `handled by CURRENT`.
3. If the target is already in the path: the outcome is `loop at TARGET`.
4. If the path already has `H` handoffs: the outcome is `hop limit`.
5. Otherwise append the target and continue from it.

**Output:** one line per request: the path joined with ` -> `, then ` => `, then the outcome.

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
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Rule {
    std::string from, keyword, to;
};

int main() {
    std::size_t maxHops = 0;
    std::vector<Rule> rules;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "max_hops") {
            in >> maxHops;
        } else if (kind == "handoff") {
            Rule r;
            in >> r.from >> r.keyword >> r.to;
            rules.push_back(r);
        } else if (kind == "request") {
            std::string agent;
            in >> agent;
            std::string rest;
            std::getline(in, rest);
            std::set<std::string> words;
            std::string cur;
            for (char c : rest + " ") {
                if (std::isalpha(static_cast<unsigned char>(c))) cur += static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
                else if (!cur.empty()) { words.insert(cur); cur.clear(); }
            }
            std::vector<std::string> path{agent};
            std::string outcome;
            while (outcome.empty()) {
                const Rule* hit = nullptr;
                for (const Rule& r : rules)
                    if (r.from == path.back() && words.count(r.keyword)) { hit = &r; break; }
                if (!hit) outcome = "handled by " + path.back();
                else if (std::find(path.begin(), path.end(), hit->to) != path.end()) outcome = "loop at " + hit->to;
                else if (path.size() - 1 == maxHops) outcome = "hop limit";
                else path.push_back(hit->to);
            }
            for (std::size_t i = 0; i < path.size(); ++i) std::cout << (i ? " -> " : "") << path[i];
            std::cout << " => " << outcome << '\n';
        }
    }
}
```

```hint
Store the path as a `std::vector<std::string>`: its last element is the current agent, `size() - 1` is the
number of handoffs so far, and `std::find` tells you whether a target was visited.
```

```stdin
max_hops 3
handoff triage refund billing
handoff triage crash support
handoff billing crash support
handoff support invoice billing
request triage I want a refund
request triage The app had a crash today
request triage Refund me, the app had a crash and the invoice is wrong
request support where is my invoice
```

```expected
triage -> billing => handled by billing
triage -> support => handled by support
triage -> billing -> support => loop at billing
support -> billing => handled by billing
```

```stdin
max_hops 1
handoff a x b
handoff b x c
handoff c x d
request a x marks the spot
request b nothing here
```

```expected
a -> b => hop limit
b => handled by b
```

```stdin
max_hops 0
handoff a go b
handoff b go a
request a go
request b GO now
```

```expected hidden
a => hop limit
b => hop limit
```
:::

:::exercise Blackboard rounds {medium}
Simulate specialists cooperating through a shared blackboard.

**Input:** lines `fact NAME` (initially on the board) and `agent NAME needs A,B,... produces F` (`needs` may
be `-` for an agent that needs nothing), in any order. Agents keep their input order.

**Simulation:** in each round, every agent whose needed facts are **all** on the board *as it was at the
start of the round*, and whose fact `F` is not on the board, fires. If several agents would produce the same
fact in the same round, only the first (in input order) fires. The facts produced in a round are added at
the end of the round. Stop after a round in which no agent fires.

**Output:** `round R: AGENT->FACT AGENT->FACT ...` for each round in which something fired (in agent input
order), then `board: ...` (all facts, sorted), then `never fired: ...` (agents that never fired, in input
order) or `never fired: none`.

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
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Agent {
    std::string name, produces;
    std::vector<std::string> needs;
    bool fired = false;
};

int main() {
    std::set<std::string> board;
    std::vector<Agent> agents;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "fact") {
            std::string f;
            in >> f;
            board.insert(f);
        } else if (kind == "agent") {
            Agent a;
            std::string needsWord, needs, producesWord;
            in >> a.name >> needsWord >> needs >> producesWord >> a.produces;
            if (needs != "-") {
                std::stringstream ns(needs);
                for (std::string n; std::getline(ns, n, ',');) a.needs.push_back(n);
            }
            agents.push_back(a);
        }
    }
    for (int round = 1;; ++round) {
        std::set<std::string> produced;
        std::vector<std::string> log;
        for (Agent& a : agents) {
            if (board.count(a.produces) || produced.count(a.produces)) continue;
            bool ok = true;
            for (const auto& n : a.needs) ok = ok && board.count(n);
            if (!ok) continue;
            produced.insert(a.produces);
            a.fired = true;
            log.push_back(a.name + "->" + a.produces);
        }
        if (log.empty()) break;
        std::cout << "round " << round << ':';
        for (const auto& l : log) std::cout << ' ' << l;
        std::cout << '\n';
        board.insert(produced.begin(), produced.end());
    }
    std::cout << "board:";
    for (const auto& f : board) std::cout << ' ' << f;
    std::cout << "\nnever fired:";
    bool any = false;
    for (const auto& a : agents)
        if (!a.fired) { std::cout << ' ' << a.name; any = true; }
    if (!any) std::cout << " none";
    std::cout << '\n';
}
```

```hint
Collect each round's new facts in a separate set and only merge it into the board after checking every
agent. That is what "the board as it was at the start of the round" means.
```

```hint
The same separate set also answers "has someone already produced this fact in this round?".
```

```stdin
fact ticket
agent classifier needs ticket produces category
agent retriever needs category produces docs
agent drafter needs docs,category produces draft
agent checker needs draft produces approved
agent translator needs approved,locale produces translation
```

```expected
round 1: classifier->category
round 2: retriever->docs
round 3: drafter->draft
round 4: checker->approved
board: approved category docs draft ticket
never fired: translator
```

```stdin
agent a needs - produces x
agent b needs - produces x
agent c needs x produces y
agent d needs y,x produces z
fact z
```

```expected
round 1: a->x
round 2: c->y
board: x y z
never fired: b d
```

```stdin
fact only
```

```expected hidden
board: only
never fired: none
```
:::
