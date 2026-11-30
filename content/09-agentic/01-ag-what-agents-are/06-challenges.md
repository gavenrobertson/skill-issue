---
title: "What Agents Are: Challenges"
summary: Hard problems on the fundamentals, from a seeded sampler for a tiny language model and a token-usage ledger to a workflow scheduler, a context-overflow simulator and an exploring agent with memory.
---

These problems are **hard**. Each one is a small, precisely specified program that combines the ideas
of this module (sampling, statelessness, cost, workflows, the perceive-reason-act loop) with the C++
you already know. Read the whole specification before you start: the tie-breaking rules and output
formats are part of the problem, and the hidden tests probe the edge cases.

## Warm-up

:::quiz
What does this print?

```cpp
long long system = 10, history = 0, total = 0;
for (int user : {5, 5, 5}) {
    total += system + history + user;   // one stateless call
    history += user + 20;               // the user message and a 20-token reply
}
std::cout << total;
```

- [ ] `45`
- [ ] `75`
- [x] `120`
- [ ] `105`

The calls send `10 + 0 + 5 = 15`, then `10 + 25 + 5 = 40`, then `10 + 50 + 5 = 65` tokens: `120` in
total. The history grows by 25 tokens per turn, and every call pays for all of it again.
:::

:::quiz
A model's next-token probabilities are `0.6`, `0.3` and `0.1`. With top-p set to `0.5`, how many
different tokens can be sampled?

- [x] 1
- [ ] 2
- [ ] 3
- [ ] It depends on the temperature only

The nucleus is the smallest set of most likely tokens whose probabilities reach `p`. The first token alone
already has `0.6 >= 0.5`, so it's the only candidate: top-p made this step deterministic.
:::

## Problems

:::exercise Tiny language model {hard}
A **bigram model** predicts the next token from the current one only. Its table lists, for each pair of
tokens, a positive integer weight: how strongly `next` tends to follow `prev`. Generate text from it with
top-k and top-p filtering and a seeded pseudo-random number generator, so the output is reproducible.

**PRNG** (SplitMix64, all arithmetic on `std::uint64_t`, wrapping on overflow): the state starts at the
seed, and each call does

```
state += 0x9E3779B97F4A7C15
z = state
z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9
z = (z ^ (z >> 27)) * 0x94D049BB133111EB
return z ^ (z >> 31)
```

**One generation step**, with current token `c`:

1. The candidates are all table entries with `prev == c`. A pair listed more than once has the **sum** of
   its weights. If there are none, stop: `dead end`.
2. Sort the candidates by weight (largest first), ties by token (alphabetically).
3. If `k > 0`, keep only the first `k`.
4. Top-p: keep the shortest prefix whose cumulative weight `cum` satisfies `100 * cum >= p * T`, where
   `T` is the total weight left after step 3.
5. Draw **one** random number `x` (always, even if a single candidate is left) and let `r = x % S`, where
   `S` is the total weight of the remaining candidates. Pick the first candidate whose cumulative weight
   is greater than `r`.

Start from the `start` token and generate at most `maxTokens` tokens. The special token `<end>` stops
generation (it counts as a generated token but is not printed).

**Input:** a line `seed k p maxTokens start` (`seed` fits in 64 bits unsigned, `0 <= k`,
`1 <= p <= 100`, `maxTokens >= 0`), then lines `prev next weight` until the end of input.
**Output:** the start token and every generated token except `<end>`, separated by single spaces, then a
line `stop: end`, `stop: max_tokens` or `stop: dead end`. When generation is stopped by reaching
`maxTokens`, that check happens after looking at the generated token, so a final `<end>` still reports
`stop: end`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::uint64_t seed;
    int k, p, maxTokens;
    std::string start;
    std::cin >> seed >> k >> p >> maxTokens >> start;
    std::cout << start << "\nstop: end\n";
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

struct SplitMix64 {
    std::uint64_t state;
    std::uint64_t next() {
        state += 0x9E3779B97F4A7C15ULL;
        std::uint64_t z = state;
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    }
};

int main() {
    std::uint64_t seed;
    long long k, p;
    int maxTokens;
    std::string start;
    std::cin >> seed >> k >> p >> maxTokens >> start;

    std::map<std::string, std::map<std::string, long long>> table;   // prev -> next -> summed weight
    std::string prev, next;
    long long w;
    while (std::cin >> prev >> next >> w) table[prev][next] += w;

    SplitMix64 rng{seed};
    std::vector<std::string> output{start};
    std::string current = start, reason = "max_tokens";
    for (int generated = 0; generated < maxTokens; ++generated) {
        auto it = table.find(current);
        if (it == table.end() || it->second.empty()) {
            reason = "dead end";
            break;
        }
        std::vector<std::pair<std::string, long long>> cand(it->second.begin(), it->second.end());
        std::stable_sort(cand.begin(), cand.end(), [](const auto& a, const auto& b) {
            return a.second > b.second;   // the map already ordered equal weights alphabetically
        });
        if (k > 0 && static_cast<long long>(cand.size()) > k) cand.resize(static_cast<std::size_t>(k));
        long long total = 0;
        for (const auto& c : cand) total += c.second;
        long long cum = 0;
        std::size_t keep = 0;
        while (keep < cand.size()) {
            cum += cand[keep++].second;
            if (100 * cum >= p * total) break;
        }
        cand.resize(keep);

        long long sum = 0;
        for (const auto& c : cand) sum += c.second;
        long long r = static_cast<long long>(rng.next() % static_cast<std::uint64_t>(sum));
        long long acc = 0;
        std::string chosen;
        for (const auto& c : cand) {
            acc += c.second;
            if (acc > r) {
                chosen = c.first;
                break;
            }
        }
        if (chosen == "<end>") {
            reason = "end";
            break;
        }
        output.push_back(chosen);
        current = chosen;
    }
    for (std::size_t i = 0; i < output.size(); ++i) std::cout << (i ? " " : "") << output[i];
    std::cout << "\nstop: " << reason << '\n';
}
```

```hint
A `std::map<std::string, std::map<std::string, long long>>` sums repeated pairs with
`table[prev][next] += w` and keeps each candidate list sorted by token, so a **stable** sort by weight
gives exactly the required order.
```

```hint
Use unsigned 64-bit arithmetic for the PRNG: the multiplications are *supposed* to wrap around, which is
well defined for unsigned types (and undefined behavior for signed ones).
```

```hint
Draw the random number even when there's only one candidate: skipping a draw shifts every later draw and
changes the rest of the text.
```

```stdin
42 0 100 10 the
the cat 3
the dog 2
cat sat 4
cat <end> 1
dog ran 2
dog sat 1
sat on 5
ran <end> 1
on the 4
on a 1
a mat 1
mat <end> 1
```

```expected
the dog ran
stop: end
```

```stdin
7 1 100 6 the
the cat 3
the dog 2
cat sat 4
cat <end> 1
dog ran 2
sat on 5
on the 4
on a 1
```

```expected
the cat sat on the cat sat
stop: max_tokens
```

```stdin
123456789 0 60 8 a
a b 5
a c 5
a d 1
b a 3
b <end> 3
c a 2
c <end> 1
d a 1
```

```expected hidden
a c a c a b a b a
stop: max_tokens
```

```stdin
5 0 100 5 x
x y 1
x y 2
y z 1
```

```expected hidden
x y z
stop: dead end
```

```stdin
18446744073709551615 2 100 0 solo
solo <end> 1
```

```expected hidden
solo
stop: max_tokens
```

```stdin
99 0 100 20 go
go go 1
go <end> 1
```

```expected hidden
go go
stop: end
```
:::

:::exercise Usage ledger {hard}
Every Messages API response reports its token usage. Build a ledger that prices each response, checks a
spending budget, and summarizes usage per model.

**Input:** lines of three kinds, in any order, except that a `price` line always comes before the first
`usage` line for its model and `budget` (if present) before every `usage` line:

| Line | Meaning |
| --- | --- |
| `price MODEL IN OUT WRITE READ` | dollars per million tokens for uncached input, output, cache writes and cache reads |
| `budget DOLLARS` | a spending limit for the whole ledger |
| `usage ID MODEL INPUT CACHE_WRITE CACHE_READ OUTPUT` | one response's `input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens` and `output_tokens` |

**Output**, for each `usage` line in order:

- if `MODEL` has no price: `ID: unknown model MODEL` (the line is otherwise ignored);
- otherwise `ID: prompt=P cost=$C`, where `P = INPUT + CACHE_WRITE + CACHE_READ` is the total prompt
  size and `C` the cost of the response;
- right after the first response that makes the running total **strictly greater** than the budget:
  `budget exceeded: $T > $B` (printed once).

Then, for each model that had at least one priced response, in alphabetical order:
`MODEL: requests=N prompt=P output=O cache_hit=H% cost=$C`, where `H` is
`100 * CACHE_READ / prompt` summed over the model's responses (1 digit after the decimal point; `0.0` if
the prompt total is 0). Finally `total: $T`. All dollar amounts have exactly 6 digits after the decimal
point.

```cpp starter
#include <iomanip>
#include <iostream>
#include <map>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "total: $0.000000\n";
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <map>
#include <optional>
#include <sstream>
#include <string>

struct Price {
    double in, out, write, read;
};
struct Totals {
    long long requests = 0, prompt = 0, output = 0, cacheRead = 0;
    double cost = 0;
};

int main() {
    std::map<std::string, Price> prices;
    std::map<std::string, Totals> perModel;
    std::optional<double> budget;
    bool exceeded = false;
    double total = 0;
    std::cout << std::fixed;

    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "price") {
            std::string model;
            Price p{};
            in >> model >> p.in >> p.out >> p.write >> p.read;
            prices[model] = p;
        } else if (kind == "budget") {
            double b;
            in >> b;
            budget = b;
        } else if (kind == "usage") {
            std::string id, model;
            long long input, write, read, output;
            in >> id >> model >> input >> write >> read >> output;
            auto it = prices.find(model);
            if (it == prices.end()) {
                std::cout << id << ": unknown model " << model << '\n';
                continue;
            }
            const Price& p = it->second;
            double cost = (input * p.in + write * p.write + read * p.read + output * p.out) / 1e6;
            long long prompt = input + write + read;
            total += cost;
            Totals& t = perModel[model];
            ++t.requests;
            t.prompt += prompt;
            t.output += output;
            t.cacheRead += read;
            t.cost += cost;
            std::cout << id << ": prompt=" << prompt << " cost=$" << std::setprecision(6) << cost << '\n';
            if (budget && !exceeded && total > *budget) {
                exceeded = true;
                std::cout << "budget exceeded: $" << total << " > $" << *budget << '\n';
            }
        }
    }
    for (const auto& [model, t] : perModel) {
        double hit = t.prompt ? 100.0 * static_cast<double>(t.cacheRead) / static_cast<double>(t.prompt) : 0.0;
        std::cout << model << ": requests=" << t.requests << " prompt=" << t.prompt << " output=" << t.output
                  << " cache_hit=" << std::setprecision(1) << hit << "% cost=$" << std::setprecision(6) << t.cost
                  << '\n';
    }
    std::cout << "total: $" << std::setprecision(6) << total << '\n';
}
```

```hint
Read each line into an `std::istringstream` and dispatch on its first word. A `std::map` keyed by model
name gives you the alphabetical summary for free.
```

```hint
Use `std::optional<double>` for the budget: "no budget line" is different from a budget of 0.
```

```hint
Remember the cache-hit percentage is over the **total prompt** (`input + cache writes + cache reads`), not
over `input_tokens` alone: `input_tokens` is only the uncached remainder.
```

```stdin
price claude-opus-5-5 4 20 5 0.2
price claude-haiku-5-5 0.1 0.5 0.125 0.01
budget 0.05
usage msg_1 claude-opus-5-5 1200 8000 0 450
usage msg_2 claude-opus-5-5 300 900 8000 380
usage msg_3 claude-haiku-5-5 40000 0 0 1200
usage msg_4 claude-opus-5-5 250 600 8900 700
```

```expected
msg_1: prompt=9200 cost=$0.053800
budget exceeded: $0.053800 > $0.050000
msg_2: prompt=9200 cost=$0.014900
msg_3: prompt=40000 cost=$0.004600
msg_4: prompt=9750 cost=$0.019780
claude-haiku-5-5: requests=1 prompt=40000 output=1200 cache_hit=0.0% cost=$0.004600
claude-opus-5-5: requests=3 prompt=28150 output=1530 cache_hit=60.0% cost=$0.088480
total: $0.093080
```

```stdin
price m 1 2 1.25 0.1
usage a m 1000 0 0 1000
usage b other 5 5 5 5
```

```expected
a: prompt=1000 cost=$0.003000
b: unknown model other
m: requests=1 prompt=1000 output=1000 cache_hit=0.0% cost=$0.003000
total: $0.003000
```

```stdin
budget 0
price z 3 15 3.75 0.3
price a 1 5 1.25 0.1
usage r1 z 0 0 0 0
usage r2 a 10 0 0 0
usage r3 z 100 2000 0 50
usage r4 z 100 0 2000 50
```

```expected hidden
r1: prompt=0 cost=$0.000000
r2: prompt=10 cost=$0.000010
budget exceeded: $0.000010 > $0.000000
r3: prompt=2100 cost=$0.008550
r4: prompt=2100 cost=$0.001650
a: requests=1 prompt=10 output=0 cache_hit=0.0% cost=$0.000010
z: requests=3 prompt=4200 output=100 cache_hit=47.6% cost=$0.010200
total: $0.010210
```

```stdin
usage early m 1 1 1 1
price m 2 4 2.5 0.2
budget 1
usage late m 1000 0 0 1000
```

```expected hidden
early: unknown model m
late: prompt=1000 cost=$0.006000
m: requests=1 prompt=1000 output=1000 cache_hit=0.0% cost=$0.006000
total: $0.006000
```
:::

:::exercise Workflow scheduler {hard}
A workflow is a set of LLM calls (steps) with dependencies: a step can start only after all its
dependencies have finished. Calls are slow, so independent steps should run in parallel, but your
account allows at most `C` requests in flight at once. Simulate the schedule and report its latency.

**Scheduling rule:** time starts at 0. Whenever a request slot is free and some step is **ready** (all
dependencies finished, not started yet), start the ready step that appears **earliest in the input**.
Steps that finish at time `t` free their slots and unlock their dependents before anything else starts at
`t`. `C = 0` means unlimited slots.

The **critical path** is computed for unlimited parallelism: a step's earliest finish is its latency plus
the largest earliest finish among its dependencies (0 if none). The path ends at the step with the largest
earliest finish (earliest in the input on ties) and is followed backwards through the dependency with the
largest earliest finish (earliest in the input on ties).

**Input:** a line `C`, then lines `step NAME LATENCY DEP...` (unique names, `LATENCY >= 1`, zero or more
dependencies that may be declared later in the input).
**Output:** if a dependency names no step, print `error: unknown dependency DEP of NAME` (for the first
such case in input order) and nothing else. If the dependencies contain a cycle, print `error: cycle` and
nothing else. Otherwise, one line per step in the order they **start** (input order for equal start times),
`NAME: start=S end=E`, then `makespan: M` (when the last step ends), `sequential: X` (the sum of all
latencies) and `critical path: A -> B -> C`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    int c;
    std::cin >> c;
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
#include <vector>

struct Step {
    std::string name;
    long long latency = 0;
    std::vector<std::string> depNames;
    std::vector<int> deps;
    long long start = -1, end = -1;
};

int main() {
    int slots;
    std::cin >> slots;
    std::string line;
    std::getline(std::cin, line);
    std::vector<Step> steps;
    std::map<std::string, int> index;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word;
        Step s;
        if (!(in >> word >> s.name >> s.latency) || word != "step") continue;
        std::string d;
        while (in >> d) s.depNames.push_back(d);
        index[s.name] = static_cast<int>(steps.size());
        steps.push_back(s);
    }
    const int n = static_cast<int>(steps.size());
    for (auto& s : steps)
        for (const auto& d : s.depNames) {
            auto it = index.find(d);
            if (it == index.end()) {
                std::cout << "error: unknown dependency " << d << " of " << s.name << '\n';
                return 0;
            }
            s.deps.push_back(it->second);
        }

    // Kahn's algorithm for cycle detection, plus earliest finish for the critical path
    std::vector<int> indeg(n, 0);
    std::vector<std::vector<int>> dependents(n);
    for (int i = 0; i < n; ++i)
        for (int d : steps[i].deps) {
            ++indeg[i];
            dependents[d].push_back(i);
        }
    std::vector<int> order;
    for (int i = 0; i < n; ++i)
        if (indeg[i] == 0) order.push_back(i);
    for (std::size_t q = 0; q < order.size(); ++q)
        for (int nx : dependents[order[q]])
            if (--indeg[nx] == 0) order.push_back(nx);
    if (static_cast<int>(order.size()) != n) {
        std::cout << "error: cycle\n";
        return 0;
    }
    std::vector<long long> ef(n, 0);
    for (int i : order) {
        long long before = 0;
        for (int d : steps[i].deps) before = std::max(before, ef[d]);
        ef[i] = before + steps[i].latency;
    }

    // event simulation: only the moments when something finishes matter
    long long t = 0;
    std::vector<int> startOrder;
    while (true) {
        int running = 0;
        for (const auto& s : steps)
            if (s.start >= 0 && s.end > t) ++running;
        for (int i = 0; i < n; ++i) {
            Step& s = steps[i];
            if (s.start >= 0) continue;
            if (slots > 0 && running >= slots) break;
            bool ready = std::all_of(s.deps.begin(), s.deps.end(),
                                     [&](int d) { return steps[d].start >= 0 && steps[d].end <= t; });
            if (!ready) continue;
            s.start = t;
            s.end = t + s.latency;
            ++running;
            startOrder.push_back(i);
        }
        long long nextT = -1;   // the earliest end among running steps
        for (const auto& s : steps)
            if (s.start >= 0 && s.end > t && (nextT < 0 || s.end < nextT)) nextT = s.end;
        if (nextT < 0) break;   // nothing running: with no cycles, everything has finished
        t = nextT;
    }

    long long makespan = 0, sum = 0;
    for (int i : startOrder) {
        std::cout << steps[i].name << ": start=" << steps[i].start << " end=" << steps[i].end << '\n';
        makespan = std::max(makespan, steps[i].end);
        sum += steps[i].latency;
    }
    std::cout << "makespan: " << makespan << "\nsequential: " << sum << '\n';

    int last = 0;
    for (int i = 1; i < n; ++i)
        if (ef[i] > ef[last]) last = i;
    std::vector<std::string> path;
    for (int cur = last;;) {
        path.push_back(steps[cur].name);
        int best = -1;
        for (int d : steps[cur].deps)
            if (best < 0 || ef[d] > ef[best] || (ef[d] == ef[best] && d < best)) best = d;
        if (best < 0) break;
        cur = best;
    }
    std::cout << "critical path:";
    for (std::size_t i = path.size(); i-- > 0;) std::cout << ' ' << path[i] << (i ? " ->" : "");
    std::cout << '\n';
}
```

```hint
Validate first (unknown dependencies, then cycles with Kahn's algorithm), then simulate. The simulation
only needs to look at the moments when something finishes: at each such time, mark finished steps, then
start ready steps in input order while slots are free, then jump to the earliest end time of the running
steps.
```

```hint
The earliest-finish values come from processing steps in topological order:
`ef[i] = latency[i] + max(ef[dep])`. Keep them for the critical path.
```

```hint
When walking the critical path backwards, compare candidates by `ef`, and on ties by input position.
```

```stdin
2
step outline 4
step research 6
step draft 5 outline research
step review 2 draft
step title 1 outline
```

```expected
outline: start=0 end=4
research: start=0 end=6
title: start=4 end=5
draft: start=6 end=11
review: start=11 end=13
makespan: 13
sequential: 18
critical path: research -> draft -> review
```

```stdin
0
step a 3
step b 2
step c 4 a b
step d 1 a
```

```expected
a: start=0 end=3
b: start=0 end=2
c: start=3 end=7
d: start=3 end=4
makespan: 7
sequential: 10
critical path: a -> c
```

```stdin
1
step x 2 y
step y 3
step z 1
```

```expected hidden
y: start=0 end=3
x: start=3 end=5
z: start=5 end=6
makespan: 6
sequential: 6
critical path: y -> x
```

```stdin
3
step a 1 b
step b 1 c
step c 1 a
step d 1
```

```expected hidden
error: cycle
```

```stdin
2
step a 1
step b 1 a ghost
```

```expected hidden
error: unknown dependency ghost of b
```

```stdin
2
step p 5
step q 5
step r 5
step s 1 p q
step t 1 r s
```

```expected hidden
p: start=0 end=5
q: start=0 end=5
r: start=5 end=10
s: start=5 end=6
t: start=10 end=11
makespan: 11
sequential: 17
critical path: p -> s -> t
```
:::

:::exercise Context overflow {hard}
A chat harness sends the full history on every call, but the context window is `W` tokens and every
call reserves `R` tokens for the reply (`max_tokens`). Call `k` needs

```
input = S + (tokens of the kept earlier turns) + u_k
```

where `S` is the system prompt and a **turn** is one earlier user message plus its reply (`u_j + a_j`).
The call fits if `input + R <= W`.

The harness's policy: before each call, while the call doesn't fit and there are kept earlier turns, drop
the **oldest** kept turn (dropped turns never come back). If it still doesn't fit with no earlier turns at
all, the conversation can't continue.

**Input:** `W R S`, then `n`, then `n` lines `u a` (the user message of call `k` and the reply it gets).
**Output:** for each call, `call k: input=I kept=K` where `K` is the number of earlier turns sent, followed
by ` dropped=D` if this call dropped `D > 0` turns. If a call can't fit, print
`call k: cannot fit (needs I)` with `I = S + u_k` and stop. At the end (also after a `cannot fit`), print
`total input: X` summing the inputs of the calls that were sent.

```cpp starter
#include <deque>
#include <iostream>

int main() {
    long long w, r, s;
    int n;
    std::cin >> w >> r >> s >> n;
    std::cout << "total input: 0\n";
}
```

```cpp solution
#include <deque>
#include <iostream>

int main() {
    long long w, r, s;
    int n;
    std::cin >> w >> r >> s >> n;
    std::deque<long long> kept;   // token size of each kept earlier turn, oldest first
    long long keptTokens = 0, totalInput = 0;
    for (int k = 1; k <= n; ++k) {
        long long u, a;
        std::cin >> u >> a;
        int dropped = 0;
        while (s + keptTokens + u + r > w && !kept.empty()) {
            keptTokens -= kept.front();
            kept.pop_front();
            ++dropped;
        }
        long long input = s + keptTokens + u;
        if (input + r > w) {
            std::cout << "call " << k << ": cannot fit (needs " << input << ")\n";
            break;
        }
        std::cout << "call " << k << ": input=" << input << " kept=" << kept.size();
        if (dropped) std::cout << " dropped=" << dropped;
        std::cout << '\n';
        totalInput += input;
        kept.push_back(u + a);
        keptTokens += u + a;
    }
    std::cout << "total input: " << totalInput << '\n';
}
```

```hint
A `std::deque` of turn sizes, oldest at the front, plus a running sum, makes dropping the oldest turn
O(1).
```

```hint
The turn of call `k` (its `u` and `a`) joins the kept history only **after** call `k` was sent.
```

```stdin
100 20 10 5
10 20
10 20
10 20
10 20
5 5
```

```expected
call 1: input=20 kept=0
call 2: input=50 kept=1
call 3: input=80 kept=2
call 4: input=80 kept=2 dropped=1
call 5: input=75 kept=2 dropped=1
total input: 305
```

```stdin
50 10 5 2
10 10
40 1
```

```expected
call 1: input=15 kept=0
call 2: cannot fit (needs 45)
total input: 15
```

```stdin
1000 100 50 3
100 100
100 100
100 100
```

```expected hidden
call 1: input=150 kept=0
call 2: input=350 kept=1
call 3: input=550 kept=2
total input: 1050
```

```stdin
60 10 10 4
30 30
5 5
20 0
45 1
```

```expected hidden
call 1: input=40 kept=0
call 2: input=15 kept=0 dropped=1
call 3: input=40 kept=1
call 4: cannot fit (needs 55)
total input: 95
```
:::

:::exercise Exploring agent {hard}
An agent must find the goal in a maze it can't see. It **perceives** only the four cells next to it,
**remembers** what it has seen, and **acts** by moving one cell. Its policy is a depth-first search:

1. If a neighbor is the goal `G`, move onto it: done.
2. Otherwise move to the first neighbor, in the order **N, E, S, W**, that is open (not a wall) and not
   yet visited, remembering the cell it came from on a stack.
3. Otherwise, if the stack isn't empty, **backtrack**: pop the cell it came from and move back to it.
4. Otherwise stop: everything reachable has been explored.

Each iteration of the loop: **perceive** (look at the four neighbors), then, if rules 1 to 3 leave
nothing to do, stop with "no goal reachable"; else if the agent has already made `maxSteps` moves, stop
with "out of steps"; else **act** by the first rule that applies. Every move is one step. Cells outside
the grid count as walls. The start cell counts as visited, and the agent also perceives after its final
move onto the goal.

**Input:** `H W`, then `H` lines of `W` characters (`.` open, `#` wall, `S` start, `G` goal; exactly one
`S`, at most one `G`), then `maxSteps`.
**Output:** a line with the moves as letters `N`, `E`, `S`, `W` (or `(none)` if it never moved), a line
`seen: X` with the number of distinct **in-grid** cells the agent has observed (cells it stood on, and
every in-grid neighbor it perceived, walls included), and one of `result: goal after N steps`,
`result: out of steps after N steps` or `result: no goal reachable after N steps`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int h, w;
    std::cin >> h >> w;
    std::vector<std::string> grid(h);
    for (auto& row : grid) std::cin >> row;
    int maxSteps;
    std::cin >> maxSteps;
    std::cout << "(none)\nseen: 0\nresult: out of steps after 0 steps\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    int h, w;
    std::cin >> h >> w;
    std::vector<std::string> grid(h);
    for (auto& row : grid) std::cin >> row;
    int maxSteps;
    std::cin >> maxSteps;

    int r = 0, c = 0;
    for (int i = 0; i < h; ++i)
        for (int j = 0; j < w; ++j)
            if (grid[i][j] == 'S') r = i, c = j;

    const int dr[] = {-1, 0, 1, 0}, dc[] = {0, 1, 0, -1};
    const char names[] = {'N', 'E', 'S', 'W'};
    auto inside = [&](int i, int j) { return i >= 0 && i < h && j >= 0 && j < w; };
    auto open = [&](int i, int j) { return inside(i, j) && grid[i][j] != '#'; };

    std::vector<std::vector<bool>> visited(h, std::vector<bool>(w, false)), seen = visited;
    std::vector<std::pair<int, int>> stack;
    std::string moves;
    visited[r][c] = true;
    std::string result;

    auto perceive = [&] {
        seen[r][c] = true;
        for (int d = 0; d < 4; ++d)
            if (inside(r + dr[d], c + dc[d])) seen[r + dr[d]][c + dc[d]] = true;
    };
    auto move = [&](int d) {
        r += dr[d];
        c += dc[d];
        moves += names[d];
        visited[r][c] = true;
    };

    while (true) {
        perceive();
        int goalDir = -1, freshDir = -1;
        for (int d = 0; d < 4; ++d) {
            int i = r + dr[d], j = c + dc[d];
            if (!open(i, j)) continue;
            if (grid[i][j] == 'G' && goalDir < 0) goalDir = d;
            if (!visited[i][j] && freshDir < 0) freshDir = d;
        }
        int steps = static_cast<int>(moves.size());
        if (goalDir < 0 && freshDir < 0 && stack.empty()) {
            result = "no goal reachable after " + std::to_string(steps) + " steps";
            break;
        }
        if (steps >= maxSteps) {
            result = "out of steps after " + std::to_string(steps) + " steps";
            break;
        }
        if (goalDir >= 0) {
            move(goalDir);
            perceive();
            result = "goal after " + std::to_string(moves.size()) + " steps";
            break;
        }
        if (freshDir >= 0) {
            stack.push_back({r, c});
            move(freshDir);
        } else {
            auto [pr, pc] = stack.back();
            stack.pop_back();
            for (int d = 0; d < 4; ++d)
                if (r + dr[d] == pr && c + dc[d] == pc) {
                    move(d);
                    break;
                }
        }
    }

    int seenCount = 0;
    for (const auto& row : seen)
        for (bool b : row) seenCount += b;
    std::cout << (moves.empty() ? "(none)" : moves) << "\nseen: " << seenCount << "\nresult: " << result << '\n';
}
```

```hint
Keep two grids of booleans: `visited` (cells the agent stood on) and `seen` (everything it perceived).
Perceive at the start of every iteration and once more after the final move onto the goal.
```

```hint
The stack holds the cells you came from. Backtracking pops one and moves to it; it's always adjacent,
because you pushed it right before moving away from it.
```

```hint
Decide the stopping reason in the right order: with nothing left to do (no goal neighbor, no fresh
neighbor, empty stack) the search is exhausted, even if the step limit is also reached; otherwise the step
limit stops a move before it's made.
```

```stdin
3 4
S..#
.#..
...G
20
```

```expected
EESES
seen: 10
result: goal after 5 steps
```

```stdin
3 3
S#.
##.
..G
10
```

```expected
(none)
seen: 3
result: no goal reachable after 0 steps
```

```stdin
3 5
S....
####.
G....
3
```

```expected hidden
EEE
seen: 9
result: out of steps after 3 steps
```

```stdin
1 1
S
5
```

```expected hidden
(none)
seen: 1
result: no goal reachable after 0 steps
```

```stdin
4 4
S...
.##.
.#G.
....
30
```

```expected hidden
EEESSW
seen: 13
result: goal after 6 steps
```
:::
