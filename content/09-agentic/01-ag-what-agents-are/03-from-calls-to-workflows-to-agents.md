---
title: From Single Calls to Workflows to Agents
summary: The building blocks of LLM systems, from one call through fixed workflows to agents that direct themselves, the perceive-reason-act loop, the autonomy spectrum, and how to decide when an agent is the wrong tool.
---

"Agent" is used loosely, so let's be precise. It helps to line LLM systems up by **who decides what
happens next**: your code, or the model.

## The augmented LLM

The basic building block is a model call **augmented** with capabilities: **tools** it can ask you to
run, **retrieval** of relevant information, and **memory** you maintain for it. Every system below is
made of these calls.

## Workflows: your code decides the path

In a **workflow**, LLM calls are steps in a control flow that **you** wrote. The model fills in the
content of each step, but the sequence is fixed in code. The common patterns:

| Pattern | Shape | Good for |
| --- | --- | --- |
| **Prompt chaining** | call A → (check) → call B → call C | tasks that split into fixed steps: outline, check the outline, write |
| **Routing** | classify the input, send it to a specialized prompt or model | distinct categories (refund vs bug report), cheap model for easy queries |
| **Parallelization** | run independent calls at once, then combine (*sectioning*), or run the same call several times and vote (*voting*) | speed, or confidence through multiple opinions |
| **Orchestrator-workers** | one call breaks the task into subtasks, workers do them, results are merged | tasks whose subtasks can't be known in advance |
| **Evaluator-optimizer** | one call drafts, another critiques, loop until it passes | output with clear quality criteria (translation, code that must pass tests) |

Workflows are predictable, debuggable and cheap. When the steps of a task are known in advance, a
workflow is almost always the better choice.

## Agents: the model decides the path

An **agent** is an LLM using tools **in a loop**, deciding for itself what to do next based on what it
observes, until the task is done. Your code no longer encodes the steps; it provides tools, runs them when
asked, and enforces limits. The core loop is the **perceive-reason-act** cycle:

```
          +-----------------------------------------+
          v                                         |
   perceive: read the task and all observations     |
          |                                         |
   reason:  model call decides the next action      |
          |                                         |
   act:     run the requested tool(s) ------> observations (tool results)
          |
   (model says it's done, or a limit is hit) --> stop
```

Two properties make this powerful and risky at once:

- **Ground truth at every step.** The agent sees the *real* result of each action (a failing test, an
  empty search, an error) and adapts. This is what lets it handle open-ended tasks.
- **Errors compound.** A wrong step early can send it down a long, expensive wrong path. Agents need
  limits (iterations, budgets, time), guardrails, and often human checkpoints.

## The autonomy spectrum

It's more useful to think of a dial than a yes/no question. One way to picture the levels:

| Level | Who decides | Example |
| --- | --- | --- |
| Single call | your code; one model response | summarize this email |
| Workflow | your code; several model calls in fixed steps | extract fields, validate, draft a reply |
| Agent with approval | the model proposes each action, a human approves | coding assistant asking before each edit |
| Agent with guardrails | the model acts freely, risky actions need approval | runs tests freely, asks before `git push` |
| Autonomous agent | the model acts alone inside a sandbox, within budgets | background job that fixes flaky tests and opens a PR |

Move up the dial only as far as the task requires, and only as far as your safeguards can support.

## When not to build an agent

Agents trade predictability, cost and latency for flexibility. Before building one, check four criteria:

| Criterion | Ask | Points toward a simpler design when... |
| --- | --- | --- |
| **Complexity** | Is the path to the answer unknowable in advance? | you could write the steps down: use a workflow |
| **Value** | Is the outcome worth many model calls and some failures? | the task is cheap and high-volume |
| **Viability** | Can the model do each step reliably with the tools you can give it? | it can't yet: build tools, data and evals first |
| **Cost of error** | How bad is a mistake, and can it be detected and undone? | errors are costly or irreversible: add approval or don't automate |

A good default: **start with the simplest thing that works** (often one well-prompted call), measure it,
and add workflow steps or agency only when the measurements show you need them.

:::quiz
A support system must classify each ticket as billing, bug or other, and answer billing questions from a
fixed FAQ. Which design fits best?

- [ ] An autonomous agent with web search and email tools
- [x] A routing workflow: classify, then send each category to its own prompt
- [ ] A multi-agent system with one agent per category negotiating ownership
- [ ] An evaluator-optimizer loop

The steps are known in advance, so a workflow is cheaper, faster and more predictable. Nothing here needs
the model to choose its own path.
:::

:::quiz
What makes a system an **agent** rather than a workflow?

- [ ] It uses more than one LLM call
- [ ] It uses tools
- [x] The model decides which actions to take next, in a loop, based on what it observes
- [ ] It uses the most capable model available

Workflows can use many calls and tools too. The distinction is control: in an agent, the model directs
its own process instead of following a path fixed in code.
:::

:::exercise Pick a design {easy}
Apply the decision table from the lesson as a strict rule. Each task is scored 1 to 5 on complexity,
value, viability and cost of error, and gets exactly one recommendation:

1. viability `<= 2` → `not viable yet`
2. otherwise complexity `<= 2` → `single call`
3. otherwise complexity `== 3` → `workflow`
4. otherwise (complexity `>= 4`):
   - value `>= 3` and cost of error `<= 3` → `agent`
   - value `>= 3` and cost of error `>= 4` → `agent with approval`
   - value `<= 2` → `workflow`

**Input:** lines `name complexity value viability cost_of_error`.
**Output:** one line per task: `name: recommendation`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string name;
    int complexity, value, viability, costOfError;
    while (std::cin >> name >> complexity >> value >> viability >> costOfError) {
        std::cout << name << ": ?\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>

std::string recommend(int complexity, int value, int viability, int costOfError) {
    if (viability <= 2) return "not viable yet";
    if (complexity <= 2) return "single call";
    if (complexity == 3) return "workflow";
    if (value <= 2) return "workflow";
    return costOfError <= 3 ? "agent" : "agent with approval";
}

int main() {
    std::string name;
    int complexity, value, viability, costOfError;
    while (std::cin >> name >> complexity >> value >> viability >> costOfError)
        std::cout << name << ": " << recommend(complexity, value, viability, costOfError) << '\n';
}
```

```hint
Write a function that returns the recommendation, and check the rules in the given order: returning early
makes "otherwise" automatic.
```

```stdin
summarize 1 2 5 1
triage 3 4 5 2
bugfix 5 5 4 2
payments 5 5 4 5
```

```expected
summarize: single call
triage: workflow
bugfix: agent
payments: agent with approval
```

```stdin
novel 5 5 2 1
lowvalue 4 2 5 1
```

```expected
novel: not viable yet
lowvalue: workflow
```

```stdin
edge 4 3 3 3
edge2 2 5 3 5
edge3 4 3 3 4
```

```expected hidden
edge: agent
edge2: single call
edge3: agent with approval
```
:::

:::exercise Perceive, reason, act {medium}
Build the smallest possible agent loop, with a deterministic policy standing in for the model, so you can
see the cycle clearly. The **environment** hides a secret integer. Each step the agent:

- **reasons:** if `lo > hi`, no candidate is left: stop with `no candidates left after K steps` (K = guesses made);
  otherwise its next guess is `g = lo + (hi - lo) / 2` (integer division),
- **acts:** guesses `g`,
- **perceives:** the environment answers `higher`, `lower` or `correct`, and the agent updates `lo = g + 1`
  or `hi = g - 1`.

The loop also stops when the guess is correct, or after `maxSteps` guesses.

**Input:** `lo hi secret maxSteps` (the secret might be outside `[lo, hi]`, which the agent doesn't
know).
**Output:** one line per guess, `step N: guess G -> feedback`, then exactly one final line:
`found S in N steps`, `no candidates left after N steps`, or `gave up after N steps` (when `maxSteps` was
reached without finding it; if both the step limit and an empty range happen together, the step limit
wins).

```cpp starter
#include <iostream>

int main() {
    long long lo, hi, secret;
    int maxSteps;
    std::cin >> lo >> hi >> secret >> maxSteps;
    // loop: reason (choose a guess), act (guess), perceive (feedback)
}
```

```cpp solution
#include <iostream>
#include <string>

// the environment: the only thing the agent can observe is this feedback
std::string feedback(long long guess, long long secret) {
    if (guess < secret) return "higher";
    if (guess > secret) return "lower";
    return "correct";
}

int main() {
    long long lo, hi, secret;
    int maxSteps;
    std::cin >> lo >> hi >> secret >> maxSteps;

    int steps = 0;
    while (true) {
        if (steps == maxSteps) {
            std::cout << "gave up after " << steps << " steps\n";
            break;
        }
        if (lo > hi) {                                   // reason: nothing is consistent with what we saw
            std::cout << "no candidates left after " << steps << " steps\n";
            break;
        }
        long long g = lo + (hi - lo) / 2;                // reason: choose the next action
        ++steps;
        std::string fb = feedback(g, secret);            // act, then perceive
        std::cout << "step " << steps << ": guess " << g << " -> " << fb << '\n';
        if (fb == "correct") {
            std::cout << "found " << g << " in " << steps << " steps\n";
            break;
        }
        if (fb == "higher") lo = g + 1;                  // update beliefs from the observation
        else hi = g - 1;
    }
}
```

```hint
Write the loop as `while (true)` and check the stop conditions at the top of each iteration, step limit
first, then the empty range.
```

```hint
`lo + (hi - lo) / 2` never overflows, and because `hi - lo` is never negative it always rounds down, even
for negative ranges. Use exactly this formula so your guesses match the expected output.
```

```stdin
1 100 37 10
```

```expected
step 1: guess 50 -> lower
step 2: guess 25 -> higher
step 3: guess 37 -> correct
found 37 in 3 steps
```

```stdin
1 100 38 3
```

```expected
step 1: guess 50 -> lower
step 2: guess 25 -> higher
step 3: guess 37 -> higher
gave up after 3 steps
```

```stdin
1 10 42 10
```

```expected hidden
step 1: guess 5 -> higher
step 2: guess 8 -> higher
step 3: guess 9 -> higher
step 4: guess 10 -> higher
no candidates left after 4 steps
```

```stdin
-50 50 -50 20
```

```expected hidden
step 1: guess 0 -> lower
step 2: guess -26 -> lower
step 3: guess -39 -> lower
step 4: guess -45 -> lower
step 5: guess -48 -> lower
step 6: guess -50 -> correct
found -50 in 6 steps
```

```stdin
5 5 5 0
```

```expected hidden
gave up after 0 steps
```
:::

:::exercise Evaluator-optimizer {medium}
In an **evaluator-optimizer** workflow, one call drafts and another grades the draft against clear
criteria, feeding back what's missing. Here the drafts are canned (a mock generator), and the evaluator is
a rubric: a draft scores one point for each **required keyword** it contains as a whole word
(case-sensitive; words are separated by spaces).

Each round: take the next draft, score it, and print the result. Stop as soon as a draft contains **all**
keywords (`accepted`), or when the drafts or the round limit run out. In that case report the best draft:
the highest score, the **earliest** round on ties.

**Input:** a line `maxRounds`, a line with the required keywords separated by spaces, then one draft per
line.
**Output:** per round `round R: score S/K` and, if keywords are missing, ` missing: k1 k2` (in the order
they were listed). Then `accepted round R`, or `best: round R (S/K)`. If there are no drafts at all, print
only `no drafts`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    int maxRounds;
    std::cin >> maxRounds;
    std::string line;
    std::getline(std::cin, line);   // rest of the first line
    std::getline(std::cin, line);   // keywords
    // read drafts and evaluate them
}
```

```cpp solution
#include <iostream>
#include <set>
#include <sstream>
#include <string>
#include <vector>

std::vector<std::string> words(const std::string& line) {
    std::istringstream in(line);
    std::vector<std::string> out;
    std::string w;
    while (in >> w) out.push_back(w);
    return out;
}

int main() {
    int maxRounds;
    std::cin >> maxRounds;
    std::string line;
    std::getline(std::cin, line);
    std::getline(std::cin, line);
    std::vector<std::string> keywords = words(line);
    const int k = static_cast<int>(keywords.size());

    int round = 0, bestRound = 0, bestScore = -1;
    while (round < maxRounds && std::getline(std::cin, line)) {
        ++round;
        auto draftWords = words(line);
        std::set<std::string> present(draftWords.begin(), draftWords.end());
        std::vector<std::string> missing;
        for (const auto& kw : keywords)
            if (!present.count(kw)) missing.push_back(kw);
        int score = k - static_cast<int>(missing.size());
        std::cout << "round " << round << ": score " << score << '/' << k;
        if (!missing.empty()) {
            std::cout << " missing:";
            for (const auto& m : missing) std::cout << ' ' << m;
        }
        std::cout << '\n';
        if (missing.empty()) {
            std::cout << "accepted round " << round << '\n';
            return 0;
        }
        if (score > bestScore) {   // strictly better: earliest round wins ties
            bestScore = score;
            bestRound = round;
        }
    }
    if (round == 0) std::cout << "no drafts\n";
    else std::cout << "best: round " << bestRound << " (" << bestScore << '/' << k << ")\n";
}
```

```hint
Put each draft's words in a `std::set<std::string>`; then every keyword check is a `count`.
```

```hint
Stop reading when `round == maxRounds`, even if more drafts follow.
```

```stdin
5
price refund deadline
We can refund you.
Refund policy: refund within 30 days.
The price is refunded if you ask before the deadline: refund guaranteed.
You get a refund of the full price before the deadline ends
```

```expected
round 1: score 1/3 missing: price deadline
round 2: score 1/3 missing: price deadline
round 3: score 2/3 missing: deadline
round 4: score 3/3
accepted round 4
```

```stdin
2
alpha beta
alpha
beta
alpha beta
```

```expected
round 1: score 1/2 missing: beta
round 2: score 1/2 missing: alpha
best: round 1 (1/2)
```

```stdin
3
x y z
nothing here
x
z x
```

```expected hidden
round 1: score 0/3 missing: x y z
round 2: score 1/3 missing: y z
round 3: score 2/3 missing: y
best: round 3 (2/3)
```

```stdin
4
anything
```

```expected hidden
no drafts
```
:::
