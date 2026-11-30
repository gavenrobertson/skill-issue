---
title: Plan-and-Execute
summary: Interleaved reasoning versus planning up front, plans as structured data you validate before running, executors with fallbacks and budgets, and when to replan.
---

The agent loop from earlier modules decides **one step at a time**: look at everything so far, pick the next
tool call, observe, repeat. That style (often called *ReAct*, for "reason + act") adapts instantly to
surprises, but it never commits to an overall approach, and every step pays for a call to the big model.

**Plan-and-execute** splits the work in two:

1. A **planner** call looks at the goal and writes the whole plan as structured data.
2. An **executor** runs the steps. It can be plain code, or a cheaper model, or one agent loop per step.
3. When a step fails or the world turns out different from what the plan assumed, the executor
   **replans**: it calls the planner again with what happened so far.

| | Step-by-step (ReAct-style) | Plan-and-execute |
| --- | --- | --- |
| Adapts to surprises | immediately | at replanning points |
| Big-model calls | one per step | one per plan (plus replans) |
| Can a human review the approach first? | not really | yes: show the plan, then run it |
| Failure mode | wanders, loops, loses the goal | the plan goes stale and the executor follows it anyway |

Real systems mix both. Claude Code's **plan mode** is a human-facing version: the agent explores read-only,
proposes a plan, and only starts editing once you approve it. Many coding agents also keep a visible
**todo list** (Claude Code has a tool for it) that works as a lightweight, constantly revised plan: the
model reads it back on every turn, which keeps a long task on track.

## Plans are data

Ask the planner for a plan in a **schema you can check**, not prose. With structured outputs or a strict
tool definition, the model's plan arrives as JSON like this:

```json
{
  "goal": "Add retry logic to the HTTP client and document it",
  "steps": [
    {"id": "read",   "tool": "read_file",  "args": {"path": "src/http.cpp"}, "depends_on": []},
    {"id": "edit",   "tool": "edit_file",  "args": {"path": "src/http.cpp"}, "depends_on": ["read"]},
    {"id": "test",   "tool": "run_tests",  "args": {"filter": "http"},       "depends_on": ["edit"]},
    {"id": "docs",   "tool": "edit_file",  "args": {"path": "README.md"},    "depends_on": ["read"]}
  ]
}
```

Before executing anything, **validate the plan in code**. Models produce plausible-looking plans that
reference tools that don't exist, steps that were never defined, or arguments that fail the tool's schema.
Catching that up front costs nothing; catching it after three side effects have happened is expensive.
A validator checks at least:

- every `tool` is one you actually expose (no hallucinated tools)
- every `id` is unique and every `depends_on` entry names a real step
- no step depends on itself, and the dependencies form no cycle (next lesson)
- each step's `args` validate against that tool's input schema (the JSON-Schema validator from module 2)

When validation fails, send the errors back to the planner as feedback ("step `s2` uses unknown tool
`browse`; available tools are ...") and let it try again, with a cap on attempts.

## Good decomposition

A plan is only as good as its steps. Steps that execute well share a few properties:

- **One responsibility each.** "Read the config and fix the bug" is two steps.
- **Explicit inputs and outputs.** A step should say what it needs (paths, ids) instead of assuming the
  executor remembers context from three steps ago.
- **A checkable completion criterion.** "Tests in `tests/http` pass" can be verified; "improve the code"
  cannot.
- **Explicit dependencies.** If `docs` only needs `read`, say so; that is what lets a scheduler run it in
  parallel with `edit` (lesson 3).

## The executor: retry, fall back, replan, abort

When a step fails, the executor has four moves, roughly in order of cost:

1. **Retry** the same call, for transient errors (timeouts, 429s), with backoff. You built this in module 3.
2. **Fall back** to an alternative tool for the same step: the cache when the search API is down, a CSV
   export when the database is unreachable. Alternatives can be listed in the plan itself.
3. **Replan**: give the planner the goal, the steps that already succeeded (with their outputs) and the
   failure, and ask for a new plan for the *remaining* work. Never re-run steps that already succeeded
   unless they are safe to repeat.
4. **Abort** with a clear report when the budget (calls, tokens, dollars or time) runs out.

Here is a replanning loop with a scripted planner and simulated tools:

```cpp run
#include <iostream>
#include <string>
#include <vector>

struct PlanStep {
    std::string tool, arg;
};
using Plan = std::vector<PlanStep>;

// Scripted planner: the first plan assumes the v1 docs exist; after a failure it repairs the plan.
Plan makePlan(const std::string& goal, const std::string& failure) {
    if (failure.empty()) return {{"search_docs", goal}, {"fetch_page", "docs/v1/" + goal}, {"summarize", "page"}};
    return {{"fetch_page", "docs/v2/" + goal}, {"summarize", "page"}};   // search already succeeded
}

// Simulated environment: the v1 docs were deleted.
bool runTool(const PlanStep& s) { return s.arg.find("/v1/") == std::string::npos; }

int main() {
    const std::string goal = "retries";
    std::string failure;
    for (int version = 1; version <= 3; ++version) {
        Plan plan = makePlan(goal, failure);
        std::cout << "plan v" << version << " (" << plan.size() << " steps)\n";
        failure.clear();
        for (const PlanStep& s : plan) {
            bool ok = runTool(s);
            std::cout << "  " << s.tool << '(' << s.arg << ") -> " << (ok ? "ok" : "error") << '\n';
            if (!ok) {
                failure = s.tool + " failed on " + s.arg;
                break;
            }
        }
        if (failure.empty()) {
            std::cout << "goal reached\n";
            return 0;
        }
        std::cout << "replanning: " << failure << '\n';
    }
    std::cout << "gave up after 3 plans\n";
}
```

```output
plan v1 (3 steps)
  search_docs(retries) -> ok
  fetch_page(docs/v1/retries) -> error
replanning: fetch_page failed on docs/v1/retries
plan v2 (2 steps)
  fetch_page(docs/v2/retries) -> ok
  summarize(page) -> ok
goal reached
```

Note the cap of three plans. Without it, a planner that keeps producing the same broken plan loops forever,
which is one of the failure modes module 7 is about.

> **Pitfall:** Replanning with *only* the error message loses information. Pass the outputs of completed
> steps too, or the new plan will redo them ("search again") or contradict what was already learned.

:::quiz
Which situation favours plan-and-execute over deciding one step at a time?

- [ ] The environment changes after almost every action, so any plan is stale immediately
- [x] A human must approve the approach before anything is changed, and the steps are fairly predictable
- [ ] The task is a single tool call
- [ ] You want the agent to react to each observation as fast as possible

An explicit plan is something a person can review and approve before any side effect happens, and with
predictable steps it rarely goes stale. Highly dynamic environments favour step-by-step decisions.
:::

:::quiz
A step fails halfway through a plan. Which context is most important to give the planner when replanning?

- [ ] Only the error message, to keep the prompt short
- [ ] Nothing, just ask for a fresh plan for the original goal
- [x] The goal, the completed steps with their outputs, and the failure
- [ ] The full plan again, asking it to run the same plan once more

Without the completed steps and their outputs, the planner redoes finished work or ignores what was
learned; without the failure, it may produce the same broken plan.
:::

:::exercise Validate a plan {easy}
Check a model-written plan before running it.

**Input:** the first line lists the available tool names, separated by spaces. Each following non-empty line
is one plan step: `ID TOOL DEPS`, where `DEPS` is `-` (no dependencies) or a comma-separated list of step
ids, e.g. `s1,s3`. A dependency may name a step defined later in the plan.

**Checks**, per step line in input order (report every problem on a line, in this order):

1. if an earlier line already used this id: `ID: duplicate id`
2. if the tool is not available: `ID: unknown tool TOOL`
3. for each dependency in the listed order: if it equals the step's own id, `ID: depends on itself`;
   otherwise if no step anywhere in the plan has that id, `ID: unknown dependency DEP`

**Output:** every problem on its own line, followed by `plan rejected (N errors)`. If there are no problems,
print `plan ok (N steps)`. A plan with no steps at all prints `plan rejected (empty)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string toolsLine;
    std::getline(std::cin, toolsLine);
    // read the steps, then validate them
}
```

```cpp solution
#include <iostream>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Step {
    std::string id, tool;
    std::vector<std::string> deps;
};

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::set<std::string> tools;
    {
        std::istringstream in(line);
        for (std::string t; in >> t;) tools.insert(t);
    }
    std::vector<Step> steps;
    std::set<std::string> allIds;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        Step s;
        std::string deps;
        if (!(in >> s.id >> s.tool >> deps)) continue;
        if (deps != "-") {
            std::stringstream ds(deps);
            for (std::string d; std::getline(ds, d, ',');)
                if (!d.empty()) s.deps.push_back(d);
        }
        allIds.insert(s.id);
        steps.push_back(s);
    }
    if (steps.empty()) {
        std::cout << "plan rejected (empty)\n";
        return 0;
    }
    int errors = 0;
    std::set<std::string> seen;
    for (const Step& s : steps) {
        if (!seen.insert(s.id).second) {
            std::cout << s.id << ": duplicate id\n";
            ++errors;
        }
        if (!tools.count(s.tool)) {
            std::cout << s.id << ": unknown tool " << s.tool << '\n';
            ++errors;
        }
        for (const std::string& d : s.deps) {
            if (d == s.id) {
                std::cout << s.id << ": depends on itself\n";
                ++errors;
            } else if (!allIds.count(d)) {
                std::cout << s.id << ": unknown dependency " << d << '\n';
                ++errors;
            }
        }
    }
    if (errors) std::cout << "plan rejected (" << errors << " errors)\n";
    else std::cout << "plan ok (" << steps.size() << " steps)\n";
}
```

```hint
Dependencies may point forward, so collect **all** ids in a first pass, then validate in a second pass.
Duplicates are detected in that second pass with a separate "seen so far" set.
```

```hint
`std::getline(stream, piece, ',')` splits a comma-separated list.
```

```stdin
search fetch summarize write_file
s1 search -
s2 fetch s1
s3 summarize s2,s1
s4 write_file s3
```

```expected
plan ok (4 steps)
```

```stdin
search fetch summarize
s1 search -
s2 browse s1
s3 summarize s2,s9
s3 fetch -
s4 summarize s4,s5
```

```expected
s2: unknown tool browse
s3: unknown dependency s9
s3: duplicate id
s4: depends on itself
s4: unknown dependency s5
plan rejected (5 errors)
```

```stdin
search fetch
```

```expected hidden
plan rejected (empty)
```

```stdin
read edit test
a read b
b edit a
c deploy c,d,a
```

```expected hidden
c: unknown tool deploy
c: depends on itself
c: unknown dependency d
plan rejected (3 errors)
```
:::

:::exercise Execute with fallbacks and a budget {medium}
Run a plan whose steps list alternative tools, against a simulated environment where some tools fail.

**Input:** configuration lines first, then step lines:

- `budget N`: the total number of tool calls allowed (always the first line)
- `fail TOOL N`: the first `N` calls to `TOOL` fail, later ones succeed; `fail TOOL always` fails every call
- `step NAME ALT1|ALT2|...`: a step and its alternative tools, to be tried in order

Any tool not mentioned in a `fail` line always succeeds. Failure counts are per tool and carry over between
steps.

**Execution:** run the steps in order. For each step, try its alternatives in order until one succeeds.
Each call uses one unit of budget. Print one line per call: `NAME: TOOL ok` or `NAME: TOOL error`.

- If a call is needed but the budget is used up, print `budget exhausted before NAME` and stop.
- If every alternative of a step fails, print `NAME: all alternatives failed`, then `aborted`, and stop.
- If all steps succeed, print `done: S steps, C calls`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        // budget / fail / step lines
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

int main() {
    int budget = 0;
    std::map<std::string, int> failures;   // remaining failures; -1 = always
    std::vector<std::pair<std::string, std::vector<std::string>>> steps;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "budget") {
            in >> budget;
        } else if (kind == "fail") {
            std::string tool, n;
            in >> tool >> n;
            failures[tool] = n == "always" ? -1 : std::stoi(n);
        } else if (kind == "step") {
            std::string name, alts;
            in >> name >> alts;
            std::vector<std::string> tools;
            std::stringstream as(alts);
            for (std::string t; std::getline(as, t, '|');) tools.push_back(t);
            steps.emplace_back(name, tools);
        }
    }
    int calls = 0;
    for (const auto& [name, tools] : steps) {
        bool ok = false;
        for (const std::string& tool : tools) {
            if (calls == budget) {
                std::cout << "budget exhausted before " << name << '\n';
                return 0;
            }
            ++calls;
            int& left = failures[tool];   // 0 when the tool was never configured
            bool fails = left == -1 || left > 0;
            if (left > 0) --left;
            std::cout << name << ": " << tool << (fails ? " error" : " ok") << '\n';
            if (!fails) {
                ok = true;
                break;
            }
        }
        if (!ok) {
            std::cout << name << ": all alternatives failed\naborted\n";
            return 0;
        }
    }
    std::cout << "done: " << steps.size() << " steps, " << calls << " calls\n";
}
```

```hint
Keep a `std::map<std::string, int>` of remaining failures per tool, with a sentinel such as `-1` for
`always`. `map[tool]` on a tool you never configured creates a `0`, which means "succeeds".
```

```hint
Check the budget *before* each call, not after: the message says the budget ran out before the step that
needed the call.
```

```stdin
budget 6
fail web_search 1
fail db_query always
step find web_search|cache_lookup
step rows db_query|csv_read
step search_again web_search
step summarize llm
```

```expected
find: web_search error
find: cache_lookup ok
rows: db_query error
rows: csv_read ok
search_again: web_search ok
summarize: llm ok
done: 4 steps, 6 calls
```

```stdin
budget 3
fail web_search 1
fail db_query always
step find web_search|cache_lookup
step rows db_query|csv_read
step summarize llm
```

```expected
find: web_search error
find: cache_lookup ok
rows: db_query error
budget exhausted before rows
```

```stdin
budget 10
fail a always
fail b 2
step first b|c
step second a|b
step third c
```

```expected hidden
first: b error
first: c ok
second: a error
second: b error
second: all alternatives failed
aborted
```

```stdin
budget 0
step only x
```

```expected hidden
budget exhausted before only
```
:::
