---
title: The Loop Against a Scripted Model
summary: Why agent infrastructure is tested against scripted mock models, the script format used in this module, a Model interface in C++, and the core loop that alternates model calls and tool execution.
---

The previous module took apart a single request. An **agent** wraps that request in a loop: call the
model, run any tools it asked for, send the results back, and repeat until it's done. This module builds
that loop in C++, piece by piece: dispatch, validation, error handling, budgets, retries, parallelism and
testing.

## Why a scripted model

A real model is slow, costs money, needs the network, and (as module 1 showed) doesn't answer the same way
twice. None of that is acceptable in a unit test. The fix is the oldest trick in testing: put the model
behind an **interface** and, in tests, plug in a **scripted** implementation that returns canned responses
in order.

```cpp
struct Call {                       // one tool_use block
    std::string id, name;
    std::vector<std::pair<std::string, std::string>> args;
};
struct Block {                      // a content block: text or a tool call
    bool isCall = false;
    std::string text;
    Call call;
};
struct Response {
    std::vector<Block> content;
    std::string stopReason;
};

class Model {
public:
    virtual ~Model() = default;
    // history: everything sent so far (simplified here to text lines)
    virtual Response complete(const std::vector<std::string>& history) = 0;
};

class ScriptedModel : public Model {
public:
    explicit ScriptedModel(std::vector<Response> script) : script_(std::move(script)) {}
    Response complete(const std::vector<std::string>& history) override {
        requests_.push_back(history);              // record what the agent sent, for assertions
        if (next_ >= script_.size()) throw std::runtime_error("script exhausted");
        return script_[next_++];
    }
    const std::vector<std::vector<std::string>>& requests() const { return requests_; }

private:
    std::vector<Response> script_;
    std::size_t next_ = 0;
    std::vector<std::vector<std::string>> requests_;
};
```

The production implementation of `Model` would build the JSON request from module 2, send it over HTTP
and parse the response. Everything *around* the model (the loop, the tools, the limits) is identical, so
it's fully tested with the scripted one. Recording the requests lets a test also check what the agent
**sent**: that tool results were included, that history was truncated correctly, and so on.

> **Tip:** Scripted models test your **harness**, not the model's judgment. Whether the real model makes
> good decisions is a question for evals (a later module). Keep the two kinds of tests separate.

## The script format

The exercises in this module describe the model's canned responses in a small line-based format:

```
# lines starting with # are comments; blank lines are ignored
response
text Let me add those.
call toolu_1 add a=2 b=3
stop tool_use
response
text The sum is 5.
stop end_turn
```

- `response` starts the next canned response.
- `text REST OF LINE` adds a text block.
- `call ID TOOL key=value ...` adds a `tool_use` block; each argument is `key=value` with no spaces.
  A value that looks like an integer (`-?[0-9]+`) is an integer, anything else a string.
- `stop REASON` sets the response's stop reason.

It maps one to one onto the JSON content blocks of the real API, minus the syntax noise.

## The core loop

```cpp
std::vector<std::string> history = {"user: " + task};
for (int turn = 1;; ++turn) {
    Response r = model.complete(history);           // 1. call the model
    record(history, r);                             // 2. append the assistant turn, unchanged
    if (r.stopReason != "tool_use") return r;       // 3. anything but tool_use ends the loop
    for (const Block& b : r.content)                // 4. run every requested tool...
        if (b.isCall) history.push_back(runTool(b.call));
}                                                   // 5. ...and loop with the results appended
```

That's the whole idea, and it's worth seeing run before we harden it:

```cpp run
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Call {
    std::string id, name;
    std::vector<std::pair<std::string, std::string>> args;
};
struct Block {
    bool isCall = false;
    std::string text;
    Call call;
};
struct Response {
    std::vector<Block> content;
    std::string stopReason;
};

int main() {
    // a two-turn script: ask for a tool, then answer
    std::vector<Response> script = {
        {{{false, "Let me add those.", {}}, {true, "", {"toolu_1", "add", {{"a", "2"}, {"b", "3"}}}}}, "tool_use"},
        {{{false, "The sum is 5.", {}}}, "end_turn"},
    };
    std::size_t next = 0;

    for (int turn = 1;; ++turn) {
        const Response& r = script.at(next++);                 // the "model call"
        for (const Block& b : r.content) {
            if (!b.isCall) {
                std::cout << "assistant: " << b.text << '\n';
                continue;
            }
            long long sum = 0;                                  // the only tool: add
            for (const auto& [key, value] : b.call.args) sum += std::stoll(value);
            std::cout << "tool_use " << b.call.id << ' ' << b.call.name << " -> tool_result " << sum << '\n';
        }
        if (r.stopReason != "tool_use") {
            std::cout << "stop: " << r.stopReason << " after " << turn << " turns\n";
            break;
        }
    }
}
```

```output
assistant: Let me add those.
tool_use toolu_1 add -> tool_result 5
assistant: The sum is 5.
stop: end_turn after 2 turns
```

The rest of this module turns those few lines into something you could trust with real tools.

:::quiz
What is a scripted mock model good for? Select all that apply.

- [x] Testing that the loop sends every tool result back
- [x] Reproducing a bug deterministically, without network access
- [ ] Measuring how often the real model picks the right tool
- [x] Testing what happens when the model calls a tool that doesn't exist

A scripted model makes the harness's behavior deterministic and lets you stage any situation, including
misbehavior. It says nothing about the real model's judgment; that's what evals are for.
:::

:::quiz
In the core loop, which `stop_reason` keeps the loop going?

- [ ] `end_turn`
- [x] `tool_use`
- [ ] `max_tokens`
- [ ] Any reason, as long as there is text

Only `tool_use` means "run these tools and call me again". Every other stop reason ends this loop (some,
like `max_tokens` and `pause_turn`, end it with a special action, as the previous module showed).
:::

:::exercise Parse the script {easy}
Parse the script format from the lesson and summarize it.

**Input:** a script (comments and blank lines may appear anywhere).
**Output:** one line per response, `response N: T text, C calls, stop R` (`R` is `(none)` if the response
had no `stop` line), then `total: N responses`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "total: 0 responses\n";
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Summary {
    int texts = 0, calls = 0;
    std::string stop = "(none)";
};

int main() {
    std::vector<Summary> responses;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word;
        if (!(in >> word) || word[0] == '#') continue;    // blank line or comment
        if (word == "response") responses.emplace_back();
        else if (responses.empty()) continue;              // content before any response is ignored
        else if (word == "text") ++responses.back().texts;
        else if (word == "call") ++responses.back().calls;
        else if (word == "stop") in >> responses.back().stop;
    }
    for (std::size_t i = 0; i < responses.size(); ++i)
        std::cout << "response " << i + 1 << ": " << responses[i].texts << " text, " << responses[i].calls
                  << " calls, stop " << responses[i].stop << '\n';
    std::cout << "total: " << responses.size() << " responses\n";
}
```

```hint
Read the first word of each line with an `std::istringstream`. If there's no word (a blank line) or it
starts with `#`, skip the line.
```

```stdin
# a two-turn script
response
text Let me add those.
call toolu_1 add a=2 b=3
stop tool_use

response
text The sum is 5.
stop end_turn
```

```expected
response 1: 1 text, 1 calls, stop tool_use
response 2: 1 text, 0 calls, stop end_turn
total: 2 responses
```

```stdin
response
call t1 read path=a.txt
call t2 read path=b.txt
call t3 read path=c.txt
stop tool_use
response
# the model got cut off here
response
text Done.
text Bye.
stop end_turn
```

```expected hidden
response 1: 0 text, 3 calls, stop tool_use
response 2: 0 text, 0 calls, stop (none)
response 3: 2 text, 0 calls, stop end_turn
total: 3 responses
```
:::

:::exercise The minimal loop {medium}
Run the agent loop against a script. Two tools exist: `add` and `mul`, each taking integer arguments `a`
and `b` (64-bit) and returning the sum or product.

The loop: take the next response; print each block in order (`assistant: TEXT` for text,
`tool_use ID NAME(a=A, b=B)` for calls, the arguments in the order written); if the stop reason is
`tool_use`, print `tool_result ID: VALUE` for each call, in order, and continue with the next response;
otherwise print `stop: R after N turns` and end. If the loop needs another response but the script is
exhausted, print `error: script exhausted after N turns` (N = turns completed).

**Input:** a script as in the lesson. Every call has exactly the arguments `a` and `b`, integers.
**Output:** the transcript described above.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Call {
    std::string id, name;
    std::vector<std::pair<std::string, std::string>> args;
};
struct Block {
    bool isCall = false;
    std::string text;
    Call call;
};
struct Response {
    std::vector<Block> content;
    std::string stop;
};

std::vector<Response> parseScript(std::istream& input) {
    std::vector<Response> script;
    std::string line;
    while (std::getline(input, line)) {
        std::istringstream in(line);
        std::string word;
        if (!(in >> word) || word[0] == '#') continue;
        if (word == "response") script.emplace_back();
        else if (script.empty()) continue;
        else if (word == "text") {
            std::string rest;
            std::getline(in >> std::ws, rest);
            script.back().content.push_back({false, rest, {}});
        } else if (word == "call") {
            Block b{true, "", {}};
            in >> b.call.id >> b.call.name;
            std::string kv;
            while (in >> kv) {
                auto eq = kv.find('=');
                b.call.args.emplace_back(kv.substr(0, eq), eq == std::string::npos ? "" : kv.substr(eq + 1));
            }
            script.back().content.push_back(b);
        } else if (word == "stop") in >> script.back().stop;
    }
    return script;
}

long long arg(const Call& c, const std::string& key) {
    for (const auto& [k, v] : c.args)
        if (k == key) return std::stoll(v);
    return 0;
}

int main() {
    std::vector<Response> script = parseScript(std::cin);
    std::size_t next = 0;
    for (int turn = 0;;) {
        if (next >= script.size()) {
            std::cout << "error: script exhausted after " << turn << " turns\n";
            break;
        }
        const Response& r = script[next++];
        ++turn;
        for (const Block& b : r.content) {
            if (!b.isCall) {
                std::cout << "assistant: " << b.text << '\n';
                continue;
            }
            std::cout << "tool_use " << b.call.id << ' ' << b.call.name << '(';
            for (std::size_t k = 0; k < b.call.args.size(); ++k)
                std::cout << (k ? ", " : "") << b.call.args[k].first << '=' << b.call.args[k].second;
            std::cout << ")\n";
        }
        if (r.stop != "tool_use") {
            std::cout << "stop: " << r.stop << " after " << turn << " turns\n";
            break;
        }
        for (const Block& b : r.content) {
            if (!b.isCall) continue;
            long long a = arg(b.call, "a"), c = arg(b.call, "b");
            long long value = b.call.name == "add" ? a + c : a * c;
            std::cout << "tool_result " << b.call.id << ": " << value << '\n';
        }
    }
}
```

```hint
Parse the whole script into a `std::vector<Response>` first, then run the loop over it with an index.
Keeping parsing and running separate makes both simpler.
```

```hint
`std::getline(in >> std::ws, rest)` reads the rest of a line after skipping the leading spaces: exactly
what a `text` line needs.
```

```hint
Print all blocks of a response first, and only then (if the stop reason is `tool_use`) the results:
tools run after the model's turn is complete.
```

```stdin
response
text Let me compute (2 + 3) * 4.
call t1 add a=2 b=3
stop tool_use
response
call t2 mul a=5 b=4
stop tool_use
response
text The answer is 20.
stop end_turn
```

```expected
assistant: Let me compute (2 + 3) * 4.
tool_use t1 add(a=2, b=3)
tool_result t1: 5
tool_use t2 mul(a=5, b=4)
tool_result t2: 20
assistant: The answer is 20.
stop: end_turn after 3 turns
```

```stdin
response
text Computing both at once.
call t1 mul a=3000000000 b=3
call t2 add a=-7 b=2
stop tool_use
```

```expected
assistant: Computing both at once.
tool_use t1 mul(a=3000000000, b=3)
tool_use t2 add(a=-7, b=2)
tool_result t1: 9000000000
tool_result t2: -5
error: script exhausted after 1 turns
```

```stdin
response
text I can't help with that.
stop refusal
response
text never reached
stop end_turn
```

```expected hidden
assistant: I can't help with that.
stop: refusal after 1 turns
```

```stdin
# empty script
```

```expected hidden
error: script exhausted after 0 turns
```
:::
