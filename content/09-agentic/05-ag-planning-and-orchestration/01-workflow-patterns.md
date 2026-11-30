---
title: Workflow Patterns
summary: The five composable patterns that cover most LLM systems (prompt chaining, routing, parallelization, orchestrator-workers and evaluator-optimizer) and how to pick between them.
---

In the earlier modules you built a single agent loop: the model picks a tool, your harness runs it, the
result goes back, repeat. That loop is powerful, but it is not always the right shape. A lot of production
"agent" systems are really **workflows**: LLM calls wired together by code paths *you* wrote, with the
model deciding only what happens *inside* each step.

The distinction matters because it decides who is in control:

| | Workflow | Agent |
| --- | --- | --- |
| Who decides the next step? | Your code | The model |
| Predictability | High: same path every time | Lower: the path depends on what the model sees |
| Good for | Well-defined tasks you can decompose in advance | Open-ended tasks where the steps can't be known up front |
| Cost and latency | Bounded by design | Grows with the task, needs budgets |

The rule of thumb from Anthropic's [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)
write-up is to **start with the simplest thing that works**: one well-prompted call, then a workflow, and
only then an autonomous agent when the flexibility is worth the cost. The five patterns below are the
vocabulary for that middle step. They compose: a real system is often a router whose branches are
chains, one of which fans out in parallel.

## Prompt chaining

Split the task into a fixed sequence of calls, each consuming the previous output. Between steps you can
put a **gate**: a programmatic check (length, format, a required keyword, a schema validation) that stops the
chain early instead of letting a bad intermediate result poison everything downstream.

```text
topic ──► [outline] ──gate: 3 sections?──► [draft] ──gate: under budget?──► [translate] ──► result
```

Use it when the task decomposes cleanly into steps that are each easier than the whole. You trade latency
(several calls in series) for accuracy (each call has one simple job). Here is a chain where a scripted
function stands in for each prompt, which is exactly how you test one without a network:

```cpp run
#include <algorithm>
#include <functional>
#include <iostream>
#include <string>
#include <vector>

// A "model call" is just a function from prompt input to completion text.
using Model = std::function<std::string(const std::string&)>;
using Gate = std::function<bool(const std::string&)>;

struct Step {
    std::string name;
    Model call;
    Gate gate;   // programmatic check on this step's output
};

int main() {
    std::vector<Step> chain = {
        {"outline", [](const std::string& topic) { return "intro; " + topic + " basics; next steps"; },
         [](const std::string& out) { return std::count(out.begin(), out.end(), ';') == 2; }},  // 3 sections
        {"draft", [](const std::string& outline) { return "Draft covering: " + outline; },
         [](const std::string& out) { return out.size() < 80; }},                               // length budget
        {"translate", [](const std::string& draft) { return "[fr] " + draft; },
         [](const std::string& out) { return out.rfind("[fr]", 0) == 0; }},                     // format check
    };

    std::string text = "agent loops";
    for (const Step& s : chain) {
        text = s.call(text);
        std::cout << s.name << ": " << text << '\n';
        if (!s.gate(text)) {
            std::cout << "gate failed after " << s.name << ", stopping\n";
            return 0;
        }
    }
    std::cout << "done\n";
}
```

```output
outline: intro; agent loops basics; next steps
draft: Draft covering: intro; agent loops basics; next steps
translate: [fr] Draft covering: intro; agent loops basics; next steps
done
```

> **Tip:** Gates are where workflows earn their reliability. A gate is ordinary code, so it is free,
> deterministic and testable. Prefer a code check (does it parse? is every required field present?) over
> asking another model "is this good?".

## Routing

Classify the input first, then send it down a specialised path: a different prompt, a different tool set,
or a different model. Separation of concerns means each branch's prompt can be tuned without hurting the
others. A common cost lever is routing easy requests to a small, fast model (Claude Haiku) and hard ones to
a frontier model (Claude Opus).

Two things every router needs:

- **A fallback route.** Classifiers are wrong sometimes, and some inputs match nothing. "None of the
  above" must go somewhere safe (a general prompt, a human), never into a random branch.
- **A confidence rule.** Route only when the evidence is strong enough; when two routes tie or the best
  score is weak, escalate rather than guess.

The classifier can itself be an LLM call (with structured output listing the allowed labels) or plain code
(keywords, embeddings, a small trained model). You'll build a keyword router below.

## Parallelization: sectioning and voting

Run several LLM calls at the same time and combine the results in code. There are two flavours:

- **Sectioning:** split a task into *independent* parts and run them concurrently. Example: one call
  answers the user while a second call screens the request for policy problems. Guardrails run in
  parallel this way so they add no latency.
- **Voting:** run the *same* task several times (or with several differently worded prompts) and
  aggregate. Example: three prompts look for security issues in the same diff and you flag it if any of them
  finds one. Majority vote, "flag if any" and "accept only if all agree" are all aggregation rules, and each
  trades false positives against false negatives differently.

Voting only helps if the samples are reasonably independent. Three copies of the same prompt at
temperature 0 will tend to agree with each other for the same wrong reason.

## Orchestrator-workers

A central LLM call (the orchestrator) looks at the task, **decides at runtime** what subtasks are needed,
hands them to worker calls and synthesises their results. The key difference from sectioning is that the
subtasks are not known in advance: "change every file affected by this rename" can't be split until someone
has looked at the code. Lesson 4 covers this pattern in depth, including why delegating to subagents keeps
the orchestrator's context small.

## Evaluator-optimizer

One call generates, another evaluates against explicit criteria and returns feedback, and the generator
revises. Loop until the evaluator passes it or you hit an iteration cap. It works when two things are true:
there are **clear evaluation criteria**, and a revision guided by feedback is measurably better (think
translation nuance, or code that must pass tests). Always cap the iterations and keep the best attempt so
far, because the loop is not guaranteed to converge.

| Pattern | Shape | Use when |
| --- | --- | --- |
| Prompt chaining | fixed sequence + gates | the task splits into fixed, simpler steps |
| Routing | classify, then dispatch | distinct input categories need different handling |
| Sectioning | independent parts in parallel | parts don't depend on each other; latency matters |
| Voting | same task N times, aggregate | you want confidence or diverse perspectives |
| Orchestrator-workers | model decomposes at runtime | subtasks can't be predicted in advance |
| Evaluator-optimizer | generate, critique, revise loop | clear criteria exist and iteration helps |

:::quiz
A support system first decides whether a message is about billing, a technical problem or sales, and each
category has its own system prompt and tools. Which pattern is that?

- [ ] Prompt chaining
- [x] Routing
- [ ] Voting
- [ ] Evaluator-optimizer

Classifying the input and dispatching it to a specialised branch is routing. It still needs a fallback for
messages that fit no category.
:::

:::quiz
What distinguishes **orchestrator-workers** from **sectioning**?

- [ ] Orchestrator-workers runs the subtasks in parallel and sectioning runs them in series
- [x] In orchestrator-workers the model decides the subtasks at runtime; in sectioning your code fixed them in advance
- [ ] Sectioning needs a separate evaluator model
- [ ] There is no difference; they are two names for the same thing

Both can run work in parallel. The difference is who knows the decomposition: with sectioning you wrote it
into the code; with orchestrator-workers the orchestrator works it out from the input.
:::

:::exercise Prompt chain with gates {easy}
Build a chain runner where each "model call" is a deterministic string transform, with gates between them.

**Input:** the first line is the initial text (it may contain spaces). Every following line is one
instruction, processed in order:

| Line | Effect |
| --- | --- |
| `step upper` | convert ASCII letters to upper case |
| `step lower` | convert ASCII letters to lower case |
| `step reverse` | reverse the characters |
| `step append W` | append a single space and then the word `W` |
| `step trim N` | keep only the first `N` characters (no change if the text is shorter) |
| `gate maxlen N` | passes if the text has at most `N` characters |
| `gate contains S` | passes if the text contains the word/substring `S` (case-sensitive) |

**Output:** after each step print `step K: TEXT`, where `K` counts steps only (1, 2, 3, ...). For a passing
gate print `gate ok: ` followed by the gate's arguments as written (e.g. `gate ok: maxlen 30`). For a failing
gate print `gate failed: maxlen N (length L)` or `gate failed: contains S` and **stop** (print nothing else).
If the input ends with no failed gate, print `result: TEXT`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string text;
    std::getline(std::cin, text);
    std::string line;
    while (std::getline(std::cin, line)) {
        // parse "step ..." / "gate ..." and apply it
    }
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string text;
    std::getline(std::cin, text);
    std::string line;
    int steps = 0;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, op;
        if (!(in >> kind >> op)) continue;
        if (kind == "step") {
            if (op == "upper") {
                for (char& c : text) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
            } else if (op == "lower") {
                for (char& c : text) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
            } else if (op == "reverse") {
                std::reverse(text.begin(), text.end());
            } else if (op == "append") {
                std::string w;
                in >> w;
                text += " " + w;
            } else if (op == "trim") {
                std::size_t n = 0;
                in >> n;
                if (text.size() > n) text.resize(n);
            }
            std::cout << "step " << ++steps << ": " << text << '\n';
        } else if (kind == "gate") {
            if (op == "maxlen") {
                std::size_t n = 0;
                in >> n;
                if (text.size() > n) {
                    std::cout << "gate failed: maxlen " << n << " (length " << text.size() << ")\n";
                    return 0;
                }
                std::cout << "gate ok: maxlen " << n << '\n';
            } else if (op == "contains") {
                std::string s;
                in >> s;
                if (text.find(s) == std::string::npos) {
                    std::cout << "gate failed: contains " << s << '\n';
                    return 0;
                }
                std::cout << "gate ok: contains " << s << '\n';
            }
        }
    }
    std::cout << "result: " << text << '\n';
}
```

```hint
Read each instruction line into a `std::istringstream` and pull out the first two words; the remaining
argument (a number or a word) comes next with another `>>`.
```

```hint
A failing gate ends the program with `return 0;` right after its message, which is exactly "stop the chain".
```

```stdin
draft about agents
step upper
gate contains AGENTS
step append v2
gate maxlen 30
step reverse
```

```expected
step 1: DRAFT ABOUT AGENTS
gate ok: contains AGENTS
step 2: DRAFT ABOUT AGENTS v2
gate ok: maxlen 30
step 3: 2v STNEGA TUOBA TFARD
result: 2v STNEGA TUOBA TFARD
```

```stdin
a fairly long sentence here
step append and-more
gate maxlen 20
step upper
```

```expected
step 1: a fairly long sentence here and-more
gate failed: maxlen 20 (length 36)
```

```stdin
Hello World
step trim 5
step lower
gate contains world
step upper
```

```expected hidden
step 1: Hello
step 2: hello
gate failed: contains world
```

```checks
must std::getline :: Read the initial text and the instructions line by line with std::getline.
```
:::

:::exercise Route with a confidence threshold {medium}
Write a keyword router with a fallback and an ambiguity rule.

**Input:** the first line holds `R T`: the number of routes and the score threshold. The next `R` lines each
describe a route: its name followed by one or more lower-case keywords. Every remaining non-empty line is a
query.

To score a query, split it into words (maximal runs of ASCII letters), lower-case them, and for each route
count how many of the query's words are among that route's keywords (a word that appears twice counts twice).

**Output:** one line per query:

- if the best score is below `T`: `fallback (best score S)`
- else if two or more routes share the best score: `ambiguous: NAME1 NAME2 ... (score S)` with the tied
  routes in input order
- else `route NAME (score S)`

```cpp starter
#include <iostream>
#include <string>

int main() {
    int routes, threshold;
    std::cin >> routes >> threshold;
    // read the route lines, then score each query line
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

struct Route {
    std::string name;
    std::set<std::string> keywords;
};

std::vector<std::string> words(const std::string& line) {
    std::vector<std::string> out;
    std::string cur;
    for (char c : line) {
        if (std::isalpha(static_cast<unsigned char>(c))) {
            cur += static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        } else if (!cur.empty()) {
            out.push_back(cur);
            cur.clear();
        }
    }
    if (!cur.empty()) out.push_back(cur);
    return out;
}

int main() {
    int count = 0, threshold = 0;
    std::string line;
    std::getline(std::cin, line);
    std::istringstream(line) >> count >> threshold;
    std::vector<Route> routes;
    for (int i = 0; i < count && std::getline(std::cin, line); ++i) {
        std::istringstream in(line);
        Route r;
        in >> r.name;
        for (std::string kw; in >> kw;) r.keywords.insert(kw);
        routes.push_back(r);
    }
    while (std::getline(std::cin, line)) {
        if (line.find_first_not_of(" \t") == std::string::npos) continue;
        std::vector<std::string> ws = words(line);
        std::vector<int> scores;
        int best = 0;
        for (const Route& r : routes) {
            int s = 0;
            for (const std::string& w : ws) s += r.keywords.count(w) ? 1 : 0;
            scores.push_back(s);
            best = std::max(best, s);
        }
        if (best < threshold) {
            std::cout << "fallback (best score " << best << ")\n";
            continue;
        }
        std::vector<std::string> tied;
        for (std::size_t i = 0; i < routes.size(); ++i)
            if (scores[i] == best) tied.push_back(routes[i].name);
        if (tied.size() > 1) {
            std::cout << "ambiguous:";
            for (const std::string& n : tied) std::cout << ' ' << n;
            std::cout << " (score " << best << ")\n";
        } else {
            std::cout << "route " << tied[0] << " (score " << best << ")\n";
        }
    }
}
```

```hint
After `std::cin >> routes >> threshold`, a `std::getline` would return the rest of the first line (empty).
Reading the first line with `std::getline` and parsing it with a `std::istringstream` avoids that trap.
```

```hint
Tokenise with a loop over characters: letters extend the current word, anything else ends it.
```

```stdin
3 2
billing refund invoice charge payment
technical error crash bug install
sales price plan upgrade discount
My invoice shows a double charge
The app crashes with an error after install
hello there
Is there a discount if I upgrade my plan, or a refund?
```

```expected
route billing (score 2)
route technical (score 2)
fallback (best score 0)
route sales (score 3)
```

```stdin
2 1
billing refund charge
technical crash bug
refund the charge, then fix the crash bug
nothing relevant
```

```expected
ambiguous: billing technical (score 2)
fallback (best score 0)
```

```stdin
3 1
a alpha
b beta
c gamma
ALPHA beta GAMMA
alpha-alpha beta
zeta

gamma
```

```expected hidden
ambiguous: a b c (score 1)
route a (score 2)
fallback (best score 0)
route c (score 1)
```
:::

:::exercise Majority vote over samples {medium}
You sampled the same question several times and want to accept an answer only when a strict majority agrees.

**Input:** one question per line: an id followed by `k >= 1` sampled answers, each a single word. Compare
answers case-insensitively (lower-case them).

**Output:** one line per question:

- if some answer occurs in more than half of the `k` samples: `ID: accept ANSWER (C/K)`
- otherwise: `ID: no consensus [A=C A=C ...]` listing every distinct answer with its count, sorted by
  count descending, then by answer ascending

Answers are printed lower-cased.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        // count the answers on this line
    }
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string id;
        if (!(in >> id)) continue;
        std::map<std::string, int> counts;
        int k = 0;
        for (std::string a; in >> a; ++k) {
            for (char& c : a) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
            ++counts[a];
        }
        std::vector<std::pair<std::string, int>> sorted(counts.begin(), counts.end());
        std::stable_sort(sorted.begin(), sorted.end(),
                         [](const auto& x, const auto& y) { return x.second > y.second; });
        if (!sorted.empty() && sorted[0].second * 2 > k) {
            std::cout << id << ": accept " << sorted[0].first << " (" << sorted[0].second << '/' << k << ")\n";
            continue;
        }
        std::cout << id << ": no consensus [";
        for (std::size_t i = 0; i < sorted.size(); ++i)
            std::cout << (i ? " " : "") << sorted[i].first << '=' << sorted[i].second;
        std::cout << "]\n";
    }
}
```

```hint
A `std::map<std::string, int>` gives you the answers already sorted alphabetically; a *stable* sort by count
descending then keeps alphabetical order among equal counts.
```

```hint
"Strict majority" means `count * 2 > k`. With 4 samples, 2 votes is not a majority.
```

```stdin
q1 Yes yes no YES maybe
q2 4 4 5 5
q3 Paris
q4 a b c d a b
```

```expected
q1: accept yes (3/5)
q2: no consensus [4=2 5=2]
q3: accept paris (1/1)
q4: no consensus [a=2 b=2 c=1 d=1]
```

```stdin
q5 x x y
q6 A a B b
q7 no No nO yes
```

```expected hidden
q5: accept x (2/3)
q6: no consensus [a=2 b=2]
q7: accept no (3/4)
```
:::
