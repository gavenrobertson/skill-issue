---
title: Parallel Tools, Traces and Replay
summary: Run independent tool calls concurrently with std::async while keeping results in deterministic order, decide which calls are safe to parallelize, log ReAct-style traces, and test agents by recording and replaying sessions.
---

When the model asks for several tools in one turn, running them one after another wastes time: three
2-second searches take 6 seconds sequentially and 2 seconds in parallel. This lesson adds concurrency to
the loop without giving up the property that makes everything testable: **deterministic output**.

## Concurrency with std::async

`std::async(std::launch::async, f, args...)` runs `f` on another thread and returns a `std::future` for
its result. Launch one future per call, then collect them **in call order**:

```cpp
std::vector<std::future<ToolResult>> futures;
for (const Call& c : calls)
    futures.push_back(std::async(std::launch::async, [&registry, c] { return registry.dispatch(c); }));

std::vector<ToolResult> results;
for (auto& f : futures) results.push_back(f.get());   // waits for each one, in call order
```

Which call **finishes** first doesn't matter: iterating the futures in the order of the `tool_use`
blocks gives the results in that order, every time. That's what you send back, and it's what your logs
and tests see.

Three details:

- `f.get()` **rethrows** an exception the task threw. If dispatch already converts exceptions into error
  results (lesson 2), nothing escapes; otherwise catch around `get()`.
- Pass `std::launch::async` explicitly. Without it, the implementation may defer the call until `get()`,
  silently running everything sequentially.
- A lambda capturing by reference (`[&registry]`) is fine here because every future is waited on before
  `registry` goes out of scope. (A `std::future` from `std::async` also blocks in its destructor until
  the task finishes.)

## Which calls may run in parallel?

Concurrency is only safe for calls that don't interfere. Reads (search, fetch, read a file) are typically
safe; writes (edit a file, send a message, run a shell command) may depend on each other's order. Mark
each tool in the registry as **parallel-safe** or not, and schedule accordingly: run consecutive
parallel-safe calls together, and give each unsafe call a turn of its own, keeping the original order.
Cap the number of simultaneous calls, too: a hundred parallel requests to the same service can trip its
rate limit.

This is one more reason to prefer dedicated tools over a generic shell tool: the harness can't tell a
harmless `grep` from a destructive `git push` inside an opaque command string, so it must serialize
everything.

## Traces: thought, action, observation

Before models had native tool calling, agents were prompted to write text in a fixed format, an approach
known as **ReAct** (reasoning and acting):

```
Thought: I need the population of France first.
Action: lookup[population of France]
Observation: 68 million
Thought: Now I can answer.
Final Answer: About 68 million people.
```

The harness parsed `Action:` lines, ran the tool, and appended the `Observation:`. Native tool use
replaced the parsing (the structured `tool_use` block is far more reliable than regex over prose), but
the **trace structure** remains the best way to log a run: for every turn, record what the model said,
which actions it took with which arguments, what it observed, and how many tokens and milliseconds it
cost. When a run goes wrong, this trace is how you find the turn where it went off the rails.

## Record and replay

The scripted model from the first lesson has a powerful sibling: a **replay** model built from a recorded
session. Record every model response and every tool result of a real run (one JSON object per line works
well); later, run the same harness code against the recording:

- model calls return the recorded responses in order;
- **deterministic** tools (pure functions of their input) run live, and their results are compared with
  the recording; a mismatch means your tool's behavior changed;
- **non-deterministic** tools (the current time, random numbers, live web data) are **stubbed** with the
  recorded results, otherwise the replay can't be reproducible.

This gives you regression tests from real traffic, without a network or a model. If you change the
harness (say, how history is truncated), a replay shows exactly where behavior diverges.

:::quiz
Three tool calls run concurrently and finish in the order `t3`, `t1`, `t2`. In what order should their
results appear in the `tool_result` message?

- [ ] `t3`, `t1`, `t2`: the order they finished
- [x] `t1`, `t2`, `t3`: the order of the `tool_use` blocks
- [ ] Any order: the model matches them by id anyway
- [ ] Alphabetical by tool name

The ids make any order *valid*, but keeping the call order makes transcripts deterministic, so logs,
tests and prompt caching all see the same bytes on every run.
:::

:::quiz
In a replay test, why are tools like `current_time` stubbed with the recorded value instead of being run
live?

- [ ] Because they are slow
- [x] Because their live result differs from the recording, which would make the replay diverge for no real reason
- [ ] Because the model can't call them during a replay
- [ ] Because they have side effects

A replay is only useful if a difference means something changed in **your code**. Non-deterministic
inputs must come from the recording.
:::

:::exercise Results in call order {easy}
Tool calls finished in some order; produce the results in the order of the calls.

**Input:** a line with the call ids in call order, then lines `ID RESULT` in completion order (`RESULT`
is the rest of the line).
**Output:** `tool_result ID: RESULT` for each call in call order, or `tool_result ID: error: no result`
if no line reported it.

```cpp starter
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::istringstream ids(line);
    std::string id;
    while (std::getline(std::cin, line)) {
        std::cout << "tool_result " << line << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::istringstream idStream(line);
    std::vector<std::string> order;
    std::string id;
    while (idStream >> id) order.push_back(id);

    std::map<std::string, std::string> results;
    while (std::getline(std::cin, line)) {
        auto space = line.find(' ');
        std::string rid = line.substr(0, space);
        results[rid] = space == std::string::npos ? "" : line.substr(space + 1);
    }
    for (const auto& c : order) {
        auto it = results.find(c);
        std::cout << "tool_result " << c << ": " << (it == results.end() ? "error: no result" : it->second) << '\n';
    }
}
```

```hint
Store the results in a `std::map` keyed by id as they arrive, then walk the id list.
```

```stdin
t1 t2 t3
t3 Rome: 22C
t1 Paris: 14C
t2 Oslo: 3C
```

```expected
tool_result t1: Paris: 14C
tool_result t2: Oslo: 3C
tool_result t3: Rome: 22C
```

```stdin
a b c d
d done
b ok then
```

```expected hidden
tool_result a: error: no result
tool_result b: ok then
tool_result c: error: no result
tool_result d: done
```
:::

:::exercise Run tools with std::async {medium}
Run each turn's tool calls concurrently with `std::async(std::launch::async, ...)` and collect the
results in call order.

| Tool | Argument | Result |
| --- | --- | --- |
| `fib` | `n` (0 to 90) | the `n`-th Fibonacci number (`fib 0 = 0`, `fib 1 = 1`) |
| `primes` | `n` (up to 2000000) | how many primes are smaller than `n` |
| `collatz` | `n` (`n >= 1`) | the number of steps of `n -> n/2` (even) or `3n+1` (odd) to reach 1 |

Errors are results too: `fib` with `n > 90` throws `std::out_of_range("n too large")`, which must reach
you through `future::get()` and become `error: n too large`; an unknown tool is `error: unknown tool NAME`.

**Input:** call lines `call ID NAME n=VALUE` (one turn's calls).
**Output:** `tool_result ID: RESULT` per call, in input order.

```cpp starter
#include <future>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word, id, name, kv;
        in >> word >> id >> name >> kv;
        long long n = std::stoll(kv.substr(kv.find('=') + 1));
        std::cout << "tool_result " << id << ": " << n << '\n';
    }
}
```

```cpp solution
#include <future>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

std::string fib(long long n) {
    if (n > 90) throw std::out_of_range("n too large");
    unsigned long long a = 0, b = 1;
    for (long long k = 0; k < n; ++k) {
        unsigned long long t = a + b;
        a = b;
        b = t;
    }
    return std::to_string(a);
}

std::string primes(long long n) {
    if (n < 3) return "0";
    std::vector<bool> composite(static_cast<std::size_t>(n), false);
    long long count = 0;
    for (long long i = 2; i < n; ++i) {
        if (composite[static_cast<std::size_t>(i)]) continue;
        ++count;
        for (long long j = i * i; j < n; j += i) composite[static_cast<std::size_t>(j)] = true;
    }
    return std::to_string(count);
}

std::string collatz(long long n) {
    long long steps = 0;
    while (n != 1) {
        n = n % 2 == 0 ? n / 2 : 3 * n + 1;
        ++steps;
    }
    return std::to_string(steps);
}

std::string dispatch(const std::string& name, long long n) {
    if (name == "fib") return fib(n);
    if (name == "primes") return primes(n);
    if (name == "collatz") return collatz(n);
    return "error: unknown tool " + name;
}

int main() {
    std::vector<std::string> ids;
    std::vector<std::future<std::string>> futures;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word, id, name, kv;
        if (!(in >> word >> id >> name >> kv)) continue;
        long long n = std::stoll(kv.substr(kv.find('=') + 1));
        ids.push_back(id);
        futures.push_back(std::async(std::launch::async, dispatch, name, n));   // all start now
    }
    for (std::size_t i = 0; i < futures.size(); ++i) {
        std::string result;
        try {
            result = futures[i].get();   // in call order, whatever finished first
        } catch (const std::exception& e) {
            result = std::string("error: ") + e.what();
        }
        std::cout << "tool_result " << ids[i] << ": " << result << '\n';
    }
}
```

```hint
Launch **all** futures before calling `get()` on any of them; calling `get()` right after each launch
would run the tools one at a time.
```

```hint
`std::async(std::launch::async, dispatch, name, n)` copies `name` and `n` into the task, so nothing
dangles when the loop variable changes.
```

```stdin
call t1 fib n=50
call t2 primes n=1000000
call t3 collatz n=27
```

```expected
tool_result t1: 12586269025
tool_result t2: 78498
tool_result t3: 111
```

```stdin
call a fib n=0
call b fib n=91
call c sqrt n=4
call d primes n=2
call e collatz n=1
call f fib n=90
```

```expected hidden
tool_result a: 0
tool_result b: error: n too large
tool_result c: error: unknown tool sqrt
tool_result d: 0
tool_result e: 0
tool_result f: 2880067194370816120
```

```checks
must std::async :: Run the tools with std::async.
must std::launch::async :: Pass std::launch::async so the calls really run concurrently.
must \.get\s*\( :: Collect the results with future::get().
```
:::

:::exercise Schedule parallel-safe calls {medium}
Group one turn's calls into batches that respect safety. Walk the calls in order:

- consecutive calls to **read** tools form one batch that runs in parallel, but no batch may hold more
  than `K` calls (start a new batch when it's full);
- every call to a **write** tool, and every call to an undeclared tool (be conservative), is a batch of
  its own.

**Input:** a line `K`, tool declarations `tool NAME read` or `tool NAME write`, a line `---`, then call
lines `call ID NAME` (any arguments after the name are ignored).
**Output:** one line per batch, `batch N: ID ID ...`, with ` (parallel)` after the number if the batch has
more than one call, i.e. `batch 2 (parallel): t2 t3`. Then `batches: B, longest: L` (the size of the
largest batch).

```cpp starter
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

int main() {
    int k;
    std::cin >> k;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line) && line != "---") {
    }
    while (std::getline(std::cin, line)) {
    }
    std::cout << "batches: 0, longest: 0\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::size_t k;
    std::cin >> k;
    std::string line;
    std::getline(std::cin, line);
    std::map<std::string, std::string> kind;
    while (std::getline(std::cin, line) && line != "---") {
        std::istringstream in(line);
        std::string word, name, mode;
        if (in >> word >> name >> mode && word == "tool") kind[name] = mode;
    }
    std::vector<std::vector<std::string>> batches;
    bool lastWasRead = false;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word, id, name;
        if (!(in >> word >> id >> name)) continue;
        auto it = kind.find(name);
        bool read = it != kind.end() && it->second == "read";
        if (read && lastWasRead && batches.back().size() < k) batches.back().push_back(id);
        else batches.push_back({id});
        lastWasRead = read;
    }
    std::size_t longest = 0;
    for (std::size_t b = 0; b < batches.size(); ++b) {
        std::cout << "batch " << b + 1 << (batches[b].size() > 1 ? " (parallel)" : "") << ':';
        for (const auto& id : batches[b]) std::cout << ' ' << id;
        std::cout << '\n';
        longest = std::max(longest, batches[b].size());
    }
    std::cout << "batches: " << batches.size() << ", longest: " << longest << '\n';
}
```

```hint
Remember whether the previous call was a read. A read call joins the current batch only if the previous
call was a read **and** the batch has room; otherwise it starts a new one.
```

```stdin
4
tool read_file read
tool grep read
tool edit_file write
---
call t1 read_file path=a.cpp
call t2 grep pattern=TODO
call t3 read_file path=b.cpp
call t4 edit_file path=a.cpp
call t5 read_file path=a.cpp
```

```expected
batch 1 (parallel): t1 t2 t3
batch 2: t4
batch 3: t5
batches: 3, longest: 3
```

```stdin
2
tool fetch read
tool post write
---
call a fetch
call b fetch
call c fetch
call d post
call e post
call f mystery
call g fetch
```

```expected hidden
batch 1 (parallel): a b
batch 2: c
batch 3: d
batch 4: e
batch 5: f
batch 6: g
batches: 6, longest: 2
```

```stdin
3
tool fetch read
---
```

```expected hidden
batches: 0, longest: 0
```
:::
