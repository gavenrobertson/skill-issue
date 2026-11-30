---
title: State Machines and Durable Execution
summary: Making agent control flow an explicit state machine, then making it survive crashes with an append-only journal, checkpoints, replay, idempotency keys and exactly-once side effects.
---

A `while (true)` loop with a dozen `if`s works for a demo. In production the same loop has to pause for a
human approval that arrives tomorrow, survive a deploy in the middle of a tool call, and explain afterwards
why it did what it did. Two ideas make that tractable: an **explicit state machine** for control flow, and
**durable execution** for surviving crashes.

## Agent control flow as a state machine

Name the states your agent can be in and the events that move it between them:

| From | Event | To |
| --- | --- | --- |
| `idle` | `user_message` | `calling_model` |
| `calling_model` | `tool_use` | `running_tools` |
| `calling_model` | `end_turn` | `idle` |
| `running_tools` | `needs_approval` | `awaiting_approval` |
| `running_tools` | `results_ready` | `calling_model` |
| `awaiting_approval` | `approved` | `running_tools` |
| `awaiting_approval` | `denied` | `calling_model` (the denial goes back to the model as a tool result) |
| any non-final state | `cancel` | `cancelled` |

What you gain:

- **Invalid transitions become visible.** An `approved` event while the agent is `calling_model` is a bug
  (or a replayed message); the state machine rejects it instead of silently running a tool.
- **Pausing is just a state.** `awaiting_approval` can last a second or a week. Nothing is "blocked in a
  function call"; you store the state and wait for the next event.
- **The state is serialisable.** Current state plus the conversation is everything you need to continue
  later, on another machine.

Hosted runtimes expose exactly this shape. A Claude Managed Agents session, for example, reports a status
(`running`, `idle`) and, when it is idle because it needs you, a stop reason saying an action is required
(such as a tool confirmation), and it waits until you send the matching event.

## Durable execution

Processes die: deploys, out-of-memory kills, preempted machines, a laptop going to sleep. An agent run that
lasts twenty minutes will eventually be interrupted, and "start over" is not acceptable when the first half
already cost money, took a human approval, or **sent an email**.

The standard answer is an **append-only journal** (an event log in a file or database):

1. Before each step, append `start STEP`. After it, append `done STEP <output>`. That's a **checkpoint**.
2. On startup, **replay** the journal: every step with a `done` record is complete, and its recorded output
   is used as-is.
3. Continue from the first step that is not complete.

Replaying recorded outputs is essential for model calls in particular. A model call is not deterministic, so
"re-running" it on resume could produce a different plan than the one the later steps were built on. You
use the recorded response instead, the same record-and-replay idea as in module 3.

```cpp run
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

// Stands in for an append-only file or table: (step, output) records.
std::vector<std::pair<std::string, std::string>> journal;
int expensiveCalls = 0;

std::string runStep(const std::string& step) {
    ++expensiveCalls;   // a model call or a tool with side effects
    return step + "-output";
}

// Runs the workflow; crashes before executing its `crashAt`-th new step (-1 = never).
bool run(const std::vector<std::string>& steps, int crashAt) {
    std::map<std::string, std::string> done(journal.begin(), journal.end());   // replay
    int executed = 0;
    for (const auto& s : steps) {
        if (done.count(s)) {
            std::cout << "  skip " << s << " (recorded: " << done[s] << ")\n";
            continue;
        }
        if (executed == crashAt) {
            std::cout << "  CRASH before " << s << '\n';
            return false;
        }
        std::string out = runStep(s);
        journal.emplace_back(s, out);   // checkpoint before moving on
        ++executed;
        std::cout << "  ran " << s << '\n';
    }
    return true;
}

int main() {
    std::vector<std::string> steps = {"plan", "fetch", "analyze", "report"};
    std::cout << "run 1\n";
    run(steps, 2);
    std::cout << "run 2 (resume)\n";
    run(steps, -1);
    std::cout << "expensive calls: " << expensiveCalls << " for " << steps.size() << " steps\n";
}
```

```output
run 1
  ran plan
  ran fetch
  CRASH before analyze
run 2 (resume)
  skip plan (recorded: plan-output)
  skip fetch (recorded: fetch-output)
  ran analyze
  ran report
expensive calls: 4 for 4 steps
```

## The gap: crashing *during* a side effect

The journal has one blind spot. If the process dies after the step started but before `done` was written,
you can't tell whether the side effect happened. Did the payment go through? Was the email sent? Running it
again might do it twice; skipping it might never do it.

Delivery can only be made **at-least-once** (retry until you have a `done` record). To get an
**exactly-once effect**, make the receiving side **idempotent**:

- Give each side effect an **idempotency key** that is *deterministic* for that step of that run, such as
  `run-1842/step-send-invoice`. Never use a random value generated at call time, or the retry gets a new
  key and the protection is gone.
- The tool (or the service behind it) records the keys it has processed. A repeat with the same key returns
  the **original result** instead of acting again. Payment APIs such as Stripe's accept an
  `Idempotency-Key` header for exactly this reason.
- A repeat with the same key but a **different** request is a bug (a key collision or a changed plan) and
  must be rejected, not silently answered with the old result.

For tools without idempotency support, you have two fallbacks: **check, then act** (query whether the
effect already exists, e.g. "is there a sent email with this subject to this recipient?"), or mark the step
**needs review** and ask a human. Never blindly repeat a non-idempotent effect.

> **Note:** Durable workflow engines (Temporal, AWS Step Functions, and similar) implement this journal,
> replay and retry machinery for you, and hosted agent runtimes persist session events server-side so a
> client can reconnect, fetch the event history and de-duplicate by event id. Building a small version
> yourself is the best way to know what those systems guarantee and what they leave to you.

:::quiz
A run crashed. The journal says `start send_invoice` with no matching `done`. The invoice tool supports
idempotency keys. What is the safe action on resume?

- [ ] Skip the step: it was started, so it probably finished
- [ ] Re-run it with a freshly generated random idempotency key
- [x] Re-run it with the same deterministic key the first attempt used; the tool returns the original result if it already ran
- [ ] Re-run it without a key, then check the logs

At-least-once retry plus an idempotent receiver gives an exactly-once effect, but only if the retry carries
the *same* key. A new random key looks like a new request to the server.
:::

:::exercise Agent session state machine {easy}
Implement the state machine from the table at the top of this lesson.

**Input:** one event per line, starting from state `idle`. Events are the names in the table
(`user_message`, `tool_use`, `end_turn`, `needs_approval`, `results_ready`, `approved`, `denied`, `cancel`),
but the input may contain any word.

**Output:** for each event, either `STATE --EVENT--> NEW` when the table allows it, or `reject EVENT in STATE`
(the state does not change). `cancel` is allowed from every state except `cancelled`, which accepts no events.
After the last event print `final: STATE`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string state = "idle", event;
    while (std::cin >> event) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <utility>

int main() {
    const std::map<std::pair<std::string, std::string>, std::string> table = {
        {{"idle", "user_message"}, "calling_model"},
        {{"calling_model", "tool_use"}, "running_tools"},
        {{"calling_model", "end_turn"}, "idle"},
        {{"running_tools", "needs_approval"}, "awaiting_approval"},
        {{"running_tools", "results_ready"}, "calling_model"},
        {{"awaiting_approval", "approved"}, "running_tools"},
        {{"awaiting_approval", "denied"}, "calling_model"},
    };
    std::string state = "idle", event;
    while (std::cin >> event) {
        std::string next;
        if (event == "cancel" && state != "cancelled") {
            next = "cancelled";
        } else if (auto it = table.find({state, event}); it != table.end()) {
            next = it->second;
        }
        if (next.empty()) {
            std::cout << "reject " << event << " in " << state << '\n';
        } else {
            std::cout << state << " --" << event << "--> " << next << '\n';
            state = next;
        }
    }
    std::cout << "final: " << state << '\n';
}
```

```hint
Store the transitions as data, a `std::map` from `(state, event)` to the new state, rather than as nested
`if`s. Special-case `cancel`.
```

```stdin
user_message
tool_use
needs_approval
approved
results_ready
end_turn
```

```expected
idle --user_message--> calling_model
calling_model --tool_use--> running_tools
running_tools --needs_approval--> awaiting_approval
awaiting_approval --approved--> running_tools
running_tools --results_ready--> calling_model
calling_model --end_turn--> idle
final: idle
```

```stdin
approved
user_message
tool_use
end_turn
needs_approval
denied
cancel
user_message
cancel
```

```expected
reject approved in idle
idle --user_message--> calling_model
calling_model --tool_use--> running_tools
reject end_turn in running_tools
running_tools --needs_approval--> awaiting_approval
awaiting_approval --denied--> calling_model
calling_model --cancel--> cancelled
reject user_message in cancelled
reject cancel in cancelled
final: cancelled
```

```stdin
```

```expected hidden
final: idle
```

```checks
must std::map|std::unordered_map :: Keep the transition table as data in a map.
```
:::

:::exercise Idempotent payment tool {medium}
Implement the server side of an idempotent `charge` tool.

**Input:** one request per line: `charge KEY ACCOUNT AMOUNT` (`AMOUNT` is a positive integer number of cents).

**Output:** one line per request:

- a key seen for the first time performs the charge: `KEY: charged ACCOUNT AMOUNT (txn N)`, where `N` is
  the next transaction number, starting at 1
- a repeated key with the same account and amount does not charge again: `KEY: duplicate, returning txn N`
  with the original transaction number
- a repeated key with a different account or amount is rejected:
  `KEY: conflict (key reused with a different request)`

After the last request print `total charged: X cents in T transactions`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd, key, account;
    long long amount;
    while (std::cin >> cmd >> key >> account >> amount) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

struct Record {
    std::string account;
    long long amount;
    int txn;
};

int main() {
    std::map<std::string, Record> seen;
    std::string cmd, key, account;
    long long amount = 0, total = 0;
    int txns = 0;
    while (std::cin >> cmd >> key >> account >> amount) {
        auto it = seen.find(key);
        if (it == seen.end()) {
            ++txns;
            total += amount;
            seen[key] = {account, amount, txns};
            std::cout << key << ": charged " << account << ' ' << amount << " (txn " << txns << ")\n";
        } else if (it->second.account == account && it->second.amount == amount) {
            std::cout << key << ": duplicate, returning txn " << it->second.txn << '\n';
        } else {
            std::cout << key << ": conflict (key reused with a different request)\n";
        }
    }
    std::cout << "total charged: " << total << " cents in " << txns << " transactions\n";
}
```

```hint
Store the whole original request with its result under the key, so a repeat can be compared against it.
```

```stdin
charge run7/step3 acme 1500
charge run7/step4 acme 200
charge run7/step3 acme 1500
charge run8/step3 globex 1500
```

```expected
run7/step3: charged acme 1500 (txn 1)
run7/step4: charged acme 200 (txn 2)
run7/step3: duplicate, returning txn 1
run8/step3: charged globex 1500 (txn 3)
total charged: 3200 cents in 3 transactions
```

```stdin
charge k1 a 100
charge k1 a 101
charge k1 b 100
charge k1 a 100
charge k2 a 100
```

```expected hidden
k1: charged a 100 (txn 1)
k1: conflict (key reused with a different request)
k1: conflict (key reused with a different request)
k1: duplicate, returning txn 1
k2: charged a 100 (txn 2)
total charged: 200 cents in 2 transactions
```
:::

:::exercise Rebuild state from a journal {medium}
After a crash, work out where each step of a run stands by replaying its journal.

**Input:** the first line is `plan S1 S2 ...`, the steps in order. Each following line is a journal record:
`start STEP` or `done STEP OUTPUT` (the output is one word).

**Rules:**

- A step with at least one `done` record is complete; if there are several, the **first** one counts (later
  ones are duplicates from a retried write).
- A step with a `start` but no `done` was interrupted.
- A step with no records is pending.
- A record for a step that is not in the plan is reported as `warning: unknown step NAME` (once per record,
  in journal order, printed before anything else) and otherwise ignored.

**Output:** the warnings, then one line per plan step in plan order: `STEP: done (OUTPUT)`,
`STEP: interrupted` or `STEP: pending`. Finally `resume from: STEP` (the first plan step that is not done), or
`resume from: nothing (complete)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);   // "plan ..."
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line, word;
    std::getline(std::cin, line);
    std::vector<std::string> plan;
    {
        std::istringstream in(line);
        in >> word;   // "plan"
        for (std::string s; in >> s;) plan.push_back(s);
    }
    std::set<std::string> inPlan(plan.begin(), plan.end()), started;
    std::map<std::string, std::string> done;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, step, output;
        if (!(in >> kind >> step)) continue;
        if (!inPlan.count(step)) {
            std::cout << "warning: unknown step " << step << '\n';
            continue;
        }
        if (kind == "start") started.insert(step);
        else if (kind == "done" && in >> output) done.emplace(step, output);   // emplace keeps the first
    }
    std::string resume;
    for (const auto& s : plan) {
        if (done.count(s)) {
            std::cout << s << ": done (" << done[s] << ")\n";
            continue;
        }
        std::cout << s << (started.count(s) ? ": interrupted\n" : ": pending\n");
        if (resume.empty()) resume = s;
    }
    std::cout << "resume from: " << (resume.empty() ? "nothing (complete)" : resume) << '\n';
}
```

```hint
`std::map::emplace` does nothing when the key already exists, which is exactly "the first `done` counts".
```

```stdin
plan plan_task fetch analyze report
start plan_task
done plan_task outline-v1
start fetch
done fetch rows-42
start analyze
```

```expected
plan_task: done (outline-v1)
fetch: done (rows-42)
analyze: interrupted
report: pending
resume from: analyze
```

```stdin
plan a b c
start b
done b x
done b y
start ghost
done c z
```

```expected
warning: unknown step ghost
a: pending
b: done (x)
c: done (z)
resume from: a
```

```stdin
plan a b
start a
done a ok
done b ok2
done a again
```

```expected hidden
a: done (ok)
b: done (ok2)
resume from: nothing (complete)
```
:::
