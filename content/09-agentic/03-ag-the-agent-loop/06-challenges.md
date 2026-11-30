---
title: "The Agent Loop: Challenges"
summary: Hard problems that assemble the agent loop end to end, from a scripted agent with a calculator and a sandboxed file store to a multi-request retry scheduler, a text-based ReAct agent, a record/replay checker and a loop that survives API failures.
---

These problems are **hard**: each one is a complete harness component with an exact contract, and
together they cover everything in this module. They all use the line-based script format from the first
lesson (extended where a problem says so). Get the happy path working first, then read the
specification again for the edge cases: the hidden tests probe unknown tools, missing arguments,
exhausted scripts and limits that trigger at the same moment.

## Warm-up

:::quiz
A loop has `maxTurns = 3`. The script's third response stops with `tool_use` and also uses up the token
budget. With the checks ordered "stop reason, then token budget, then turn limit", what does the loop
report?

- [ ] `max turns`
- [x] `token budget`
- [ ] `end_turn`
- [ ] It runs a fourth turn

The stop reason is `tool_use`, so the first check passes; the budget check comes before the turn-limit
check and fires first. Defining this order explicitly is what makes the result deterministic.
:::

:::quiz
What does this print?

```cpp
std::vector<std::future<int>> fs;
for (int i : {3, 1, 2})
    fs.push_back(std::async(std::launch::async, [i] {
        std::this_thread::sleep_for(std::chrono::milliseconds(10 * i));
        return i;
    }));
for (auto& f : fs) std::cout << f.get();
```

- [ ] `123`: the order the tasks finish
- [x] `312`: the order the futures were created
- [ ] It varies from run to run
- [ ] Nothing: `get()` throws because the tasks ran concurrently

Each `get()` waits for its own task. Iterating the futures in creation order gives creation order,
regardless of which task finished first.
:::

## Problems

:::exercise Scripted agent with tools {hard}
Run a complete agent loop over a script with five real tools and a sandboxed file store.

**Script format:** as in the first lesson, but argument values may be **quoted**: `key="text with spaces"`,
where inside the quotes `\"` is a quote, `\\` a backslash and `\n` a newline. Unquoted values end at the
next space.

**Tools** (every listed argument is required; any other argument is an error):

| Tool | Arguments | Result |
| --- | --- | --- |
| `calculator` | `expression` | the value (grammar of module 2's tool round trip: `+ - * /`, parentheses, unary minus, decimals), in shortest round-trip form; errors `invalid expression`, `division by zero` |
| `write_file` | `path`, `content` | `wrote N bytes to PATH` (creates or replaces) |
| `append_file` | `path`, `content` | `appended N bytes to PATH` (creates if missing) |
| `read_file` | `path` | the content, or the error `no such file: PATH` |
| `list_files` | none | the paths in alphabetical order joined by `, `, or `(no files)` |

A **path** must be one or more segments separated by `/`, each made only of letters, digits, `.`, `_` and
`-`, and not equal to `.` or `..`. Anything else (absolute paths, `..`, empty segments) is the error
`invalid path: PATH`. Error checks, in order: `unknown tool NAME`; then all argument problems joined
with `; ` (`missing argument K` in table order, then `unexpected argument K` in call order); then the path;
then the tool's own error.

**Loop:** for each response, print its text blocks as `assistant: TEXT` and its calls as
`tool_use ID NAME`. If it stopped with `tool_use`, run the calls in order and print
`tool_result ID: RESULT` or `tool_result ID (error): MESSAGE`; then, if this was turn `maxTurns`, stop with
`stop: max turns after N turns`. Any other stop reason ends with `stop: R after N turns`. An exhausted
script ends with `error: script exhausted after N turns`. In all printed texts and results, a newline is
shown as the two characters `\n`. Finally print `files:` and one line `  PATH (N bytes)` per file,
alphabetically.

**Input:** a line `maxTurns`, then the script.

```cpp starter
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

int main() {
    int maxTurns;
    std::cin >> maxTurns;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
    std::cout << "files:\n";
}
```

```cpp solution
#include <charconv>
#include <iostream>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

// recursive-descent calculator: expr = term {(+|-) term}, term = factor {(*|/) factor},
// factor = number | "(" expr ")" | "-" factor. Throws std::runtime_error with the error text.
class Calc {
public:
    explicit Calc(const std::string& s) : s(s) {}
    double run() {
        double v = expr();
        skip();
        if (i != s.size()) throw std::runtime_error("invalid expression");
        return v;
    }

private:
    const std::string& s;
    std::size_t i = 0;
    void skip() {
        while (i < s.size() && s[i] == ' ') ++i;
    }
    bool take(char c) {
        skip();
        if (i < s.size() && s[i] == c) return ++i, true;
        return false;
    }
    double expr() {
        double v = term();
        while (true) {
            if (take('+')) v += term();
            else if (take('-')) v -= term();
            else return v;
        }
    }
    double term() {
        double v = factor();
        while (true) {
            if (take('*')) v *= factor();
            else if (take('/')) {
                double d = factor();
                if (d == 0) throw std::runtime_error("division by zero");
                v /= d;
            } else return v;
        }
    }
    double factor() {
        if (take('(')) {
            double v = expr();
            if (!take(')')) throw std::runtime_error("invalid expression");
            return v;
        }
        if (take('-')) return -factor();
        skip();
        std::size_t start = i;
        while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i;
        if (i == start) throw std::runtime_error("invalid expression");
        if (i < s.size() && s[i] == '.') {
            ++i;
            std::size_t frac = i;
            while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i;
            if (i == frac) throw std::runtime_error("invalid expression");
        }
        double v = 0;
        std::from_chars(s.data() + start, s.data() + i, v);
        return v;
    }
};

std::string formatNumber(double d) {
    char buf[64];
    auto r = std::to_chars(buf, buf + sizeof buf, d);   // shortest round-trip form
    return std::string(buf, r.ptr);
}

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

// parses `key=value` / `key="quoted value"` pairs from the rest of a call line
std::vector<std::pair<std::string, std::string>> parseArgs(const std::string& s) {
    std::vector<std::pair<std::string, std::string>> args;
    std::size_t i = 0;
    while (true) {
        while (i < s.size() && s[i] == ' ') ++i;
        if (i >= s.size()) break;
        std::size_t eq = s.find('=', i);
        std::size_t space = s.find(' ', i);
        if (eq == std::string::npos || (space != std::string::npos && space < eq)) {   // a bare key
            std::size_t end = space == std::string::npos ? s.size() : space;
            args.emplace_back(s.substr(i, end - i), "");
            i = end;
            continue;
        }
        std::string key = s.substr(i, eq - i), value;
        i = eq + 1;
        if (i < s.size() && s[i] == '"') {
            ++i;
            while (i < s.size() && s[i] != '"') {
                if (s[i] == '\\' && i + 1 < s.size()) {
                    char e = s[++i];
                    value += e == 'n' ? '\n' : e;
                } else {
                    value += s[i];
                }
                ++i;
            }
            ++i;   // closing quote
        } else {
            while (i < s.size() && s[i] != ' ') value += s[i++];
        }
        args.emplace_back(key, value);
    }
    return args;
}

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
            std::string rest;
            std::getline(in, rest);
            b.call.args = parseArgs(rest);
            script.back().content.push_back(b);
        } else if (word == "stop") in >> script.back().stop;
    }
    return script;
}

bool validPath(const std::string& p) {
    if (p.empty()) return false;
    std::size_t start = 0;
    while (true) {
        std::size_t slash = p.find('/', start);
        std::string seg = p.substr(start, slash == std::string::npos ? std::string::npos : slash - start);
        if (seg.empty() || seg == "." || seg == "..") return false;
        for (char c : seg)
            if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-'))
                return false;
        if (slash == std::string::npos) return true;
        start = slash + 1;
    }
}

std::string shown(const std::string& s) {
    std::string out;
    for (char c : s) out += c == '\n' ? std::string("\\n") : std::string(1, c);
    return out;
}

struct Outcome {
    bool error;
    std::string text;
};

class Agent {
public:
    Outcome run(const Call& c) {
        static const std::map<std::string, std::vector<std::string>> params = {
            {"calculator", {"expression"}}, {"write_file", {"path", "content"}}, {"append_file", {"path", "content"}},
            {"read_file", {"path"}},       {"list_files", {}}};
        auto it = params.find(c.name);
        if (it == params.end()) return {true, "unknown tool " + c.name};
        std::vector<std::string> problems;
        std::map<std::string, std::string> args;
        for (const auto& [k, v] : c.args) args.emplace(k, v);
        for (const auto& p : it->second)
            if (!args.count(p)) problems.push_back("missing argument " + p);
        for (const auto& [k, v] : c.args) {
            bool known = false;
            for (const auto& p : it->second) known = known || p == k;
            if (!known) problems.push_back("unexpected argument " + k);
        }
        if (!problems.empty()) {
            std::string joined;
            for (const auto& p : problems) joined += (joined.empty() ? "" : "; ") + p;
            return {true, joined};
        }
        if (args.count("path") && !validPath(args["path"])) return {true, "invalid path: " + args["path"]};
        if (c.name == "calculator") {
            try {
                return {false, formatNumber(Calc(args["expression"]).run())};
            } catch (const std::runtime_error& e) {
                return {true, e.what()};
            }
        }
        const std::string& path = args["path"];
        if (c.name == "write_file") {
            files_[path] = args["content"];
            return {false, "wrote " + std::to_string(args["content"].size()) + " bytes to " + path};
        }
        if (c.name == "append_file") {
            files_[path] += args["content"];
            return {false, "appended " + std::to_string(args["content"].size()) + " bytes to " + path};
        }
        if (c.name == "read_file") {
            auto f = files_.find(path);
            if (f == files_.end()) return {true, "no such file: " + path};
            return {false, f->second};
        }
        std::string list;   // list_files
        for (const auto& [p, content] : files_) list += (list.empty() ? "" : ", ") + p;
        return {false, list.empty() ? "(no files)" : list};
    }
    const std::map<std::string, std::string>& files() const { return files_; }

private:
    std::map<std::string, std::string> files_;
};

int main() {
    int maxTurns;
    std::cin >> maxTurns;
    std::string line;
    std::getline(std::cin, line);
    std::vector<Response> script = parseScript(std::cin);
    Agent agent;
    for (int turn = 0;;) {
        if (turn >= static_cast<int>(script.size())) {
            std::cout << "error: script exhausted after " << turn << " turns\n";
            break;
        }
        const Response& r = script[static_cast<std::size_t>(turn++)];
        for (const Block& b : r.content) {
            if (b.isCall) std::cout << "tool_use " << b.call.id << ' ' << b.call.name << '\n';
            else std::cout << "assistant: " << shown(b.text) << '\n';
        }
        if (r.stop != "tool_use") {
            std::cout << "stop: " << r.stop << " after " << turn << " turns\n";
            break;
        }
        for (const Block& b : r.content) {
            if (!b.isCall) continue;
            Outcome o = agent.run(b.call);
            std::cout << "tool_result " << b.call.id << (o.error ? " (error): " : ": ") << shown(o.text) << '\n';
        }
        if (turn == maxTurns) {
            std::cout << "stop: max turns after " << turn << " turns\n";
            break;
        }
    }
    std::cout << "files:\n";
    for (const auto& [p, content] : agent.files()) std::cout << "  " << p << " (" << content.size() << " bytes)\n";
}
```

```hint
Write a small argument tokenizer that walks the rest of the `call` line character by character: skip
spaces, read the key up to `=`, then either a quoted value (handling `\`) or an unquoted one up to the
next space.
```

```hint
Validate a path by splitting it at `/` and checking every segment. This is the place where a real harness
blocks path traversal: never pass a model-supplied path straight to the file system.
```

```hint
Wrap the tools in a class that owns the file store (`std::map<std::string, std::string>` keeps the
listing sorted). The loop then only prints and dispatches.
```

```stdin
5
response
text I'll compute the total and save it.
call t1 calculator expression="(19.99 + 5.01) * 4"
stop tool_use
response
call t2 write_file path=notes/total.txt content="Total: 100\nPaid: yes"
call t3 list_files
stop tool_use
response
call t4 read_file path=notes/total.txt
stop tool_use
response
text Saved the total (100) to notes/total.txt.
stop end_turn
```

```expected
assistant: I'll compute the total and save it.
tool_use t1 calculator
tool_result t1: 100
tool_use t2 write_file
tool_use t3 list_files
tool_result t2: wrote 20 bytes to notes/total.txt
tool_result t3: notes/total.txt
tool_use t4 read_file
tool_result t4: Total: 100\nPaid: yes
assistant: Saved the total (100) to notes/total.txt.
stop: end_turn after 4 turns
files:
  notes/total.txt (20 bytes)
```

```stdin
2
response
call a read_file path=missing.txt
call b write_file path=../etc/passwd content=x
call c calculator expression="1 / (3 - 3)"
stop tool_use
response
call d delete_file path=a.txt
call e write_file content=hello
stop tool_use
response
text never reached
stop end_turn
```

```expected
tool_use a read_file
tool_use b write_file
tool_use c calculator
tool_result a (error): no such file: missing.txt
tool_result b (error): invalid path: ../etc/passwd
tool_result c (error): division by zero
tool_use d delete_file
tool_use e write_file
tool_result d (error): unknown tool delete_file
tool_result e (error): missing argument path
stop: max turns after 2 turns
files:
```

```stdin
10
response
call t1 append_file path=log.txt content="a "
call t2 append_file path=log.txt content="b\"c\\d"
call t3 write_file path=/abs.txt content=x
call t4 write_file path=dir//f.txt content=x
call t5 list_files verbose=true
call t6 calculator expression="2 +"
call t7 calculator expression=7
call t8 read_file path=log.txt extra=1 other=2
stop tool_use
response
call t9 read_file path=log.txt
call t10 calculator expression="-(2.5 - 0.5) * -3 / 4"
stop tool_use
```

```expected hidden
tool_use t1 append_file
tool_use t2 append_file
tool_use t3 write_file
tool_use t4 write_file
tool_use t5 list_files
tool_use t6 calculator
tool_use t7 calculator
tool_use t8 read_file
tool_result t1: appended 2 bytes to log.txt
tool_result t2: appended 5 bytes to log.txt
tool_result t3 (error): invalid path: /abs.txt
tool_result t4 (error): invalid path: dir//f.txt
tool_result t5 (error): unexpected argument verbose
tool_result t6 (error): invalid expression
tool_result t7: 7
tool_result t8 (error): unexpected argument extra; unexpected argument other
tool_use t9 read_file
tool_use t10 calculator
tool_result t9: a b"c\d
tool_result t10: 1.5
error: script exhausted after 2 turns
files:
  log.txt (7 bytes)
```

```stdin
1
response
text Thinking out loud.
text Line two.
stop max_tokens
```

```expected hidden
assistant: Thinking out loud.
assistant: Line two.
stop: max_tokens after 1 turns
files:
```

```stdin
3
response
call x list_files
call y write_file path=a.b-c_d/e.txt content=""
stop tool_use
response
call z list_files
stop tool_use
response
call w write_file path=./x content=y
call v write_file path=ok.txt content=done
stop tool_use
```

```expected hidden
tool_use x list_files
tool_use y write_file
tool_result x: (no files)
tool_result y: wrote 0 bytes to a.b-c_d/e.txt
tool_use z list_files
tool_result z: a.b-c_d/e.txt
tool_use w write_file
tool_use v write_file
tool_result w (error): invalid path: ./x
tool_result v: wrote 4 bytes to ok.txt
stop: max turns after 3 turns
files:
  a.b-c_d/e.txt (0 bytes)
  ok.txt (4 bytes)
```
:::

:::exercise Retry scheduler {hard}
Simulate many concurrent model requests, each retrying independently with exponential backoff and full
jitter, all drawing from **one** shared random generator. This is how a batch of agent runs behaves
during an outage, and the determinism rules are what make such a simulation testable.

**Input:** a line `base cap maxAttempts deadline seed`, then one line per request:
`request ID START OUTCOME...`, where each outcome is `CODE@LATENCY` or `CODE:RETRYAFTER@LATENCY` (for
example `529@200` or `429:3000@50`): the result of the successive attempts and how long each took (in
ms). There are always enough outcomes.

**Simulation:** request `ID`'s first attempt starts at `START`. When an attempt ends, classify its code
as in the lesson (2xx success, the transient codes retry, everything else is not retryable). For a
retryable failure of attempt `n < maxAttempts`, the wait is the retry-after value if given, otherwise
`x % (min(cap, base * 2^(n-1)) + 1)` with `x` the next SplitMix64 value. If
`END + wait + (latency of the next attempt) - START > deadline`, the request fails with
`deadline exceeded`; otherwise the next attempt starts at `END + wait`.

Process attempt endings in **time order**; endings at the same time in the order the requests appear in
the input. (Random numbers are drawn in that processing order.)

**Output:** one line per attempt ending, `t=END ID attempt N: CODE -> ACTION` (`success`,
`not retryable`, `giving up`, `deadline exceeded` or `retry in Wms`), then for each request in input
order `ID: success after N attempts at T` or `ID: failed (REASON) after N attempts at T` with `REASON`
one of `not retryable`, `gave up`, `deadline exceeded`; and finally `total attempts: X`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    long long base, cap, deadline;
    int maxAttempts;
    std::uint64_t seed;
    std::cin >> base >> cap >> maxAttempts >> deadline >> seed;
    std::cout << "total attempts: 0\n";
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <set>
#include <sstream>
#include <string>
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

struct Attempt {
    std::string code;
    long long retryAfter = -1, latency = 0;
};

struct Request {
    std::string id;
    long long start = 0;
    std::vector<Attempt> attempts;
    int n = 1;                 // current attempt number
    long long end = 0;         // when the current attempt ends
    bool done = false;
    std::string summary;
};

std::string classify(const std::string& code) {
    static const std::set<std::string> transient = {"429", "500", "502", "503", "504", "529", "timeout", "connection_reset"};
    if (transient.count(code)) return "retry";
    if (code.size() == 3 && code[0] == '2') return "ok";
    return "fail";
}

int main() {
    long long base, cap, deadline;
    int maxAttempts;
    std::uint64_t seed;
    std::cin >> base >> cap >> maxAttempts >> deadline >> seed;
    std::string line;
    std::getline(std::cin, line);
    std::vector<Request> reqs;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word, tok;
        Request r;
        if (!(in >> word >> r.id >> r.start) || word != "request") continue;
        while (in >> tok) {
            Attempt a;
            auto at = tok.find('@');
            a.latency = std::stoll(tok.substr(at + 1));
            std::string head = tok.substr(0, at);
            auto colon = head.find(':');
            a.code = head.substr(0, colon);
            if (colon != std::string::npos) a.retryAfter = std::stoll(head.substr(colon + 1));
            r.attempts.push_back(a);
        }
        r.end = r.start + r.attempts[0].latency;
        reqs.push_back(r);
    }

    SplitMix64 rng{seed};
    long long total = 0;
    while (true) {
        int pick = -1;   // the earliest ending attempt; ties go to the earlier request
        for (int i = 0; i < static_cast<int>(reqs.size()); ++i)
            if (!reqs[i].done && (pick < 0 || reqs[i].end < reqs[pick].end)) pick = i;
        if (pick < 0) break;
        Request& r = reqs[pick];
        ++total;
        const Attempt& a = r.attempts[r.n - 1];
        std::cout << "t=" << r.end << ' ' << r.id << " attempt " << r.n << ": " << a.code << " -> ";
        std::string kind = classify(a.code);
        std::string ending = " after " + std::to_string(r.n) + " attempts at " + std::to_string(r.end);
        if (kind == "ok") {
            std::cout << "success\n";
            r.summary = r.id + ": success" + ending;
            r.done = true;
        } else if (kind == "fail") {
            std::cout << "not retryable\n";
            r.summary = r.id + ": failed (not retryable)" + ending;
            r.done = true;
        } else if (r.n == maxAttempts) {
            std::cout << "giving up\n";
            r.summary = r.id + ": failed (gave up)" + ending;
            r.done = true;
        } else {
            long long wait = a.retryAfter >= 0
                                 ? a.retryAfter
                                 : static_cast<long long>(rng.next() %
                                                          static_cast<std::uint64_t>(std::min(cap, base << (r.n - 1)) + 1));
            long long nextLatency = r.attempts.at(static_cast<std::size_t>(r.n)).latency;
            if (r.end + wait + nextLatency - r.start > deadline) {
                std::cout << "deadline exceeded\n";
                r.summary = r.id + ": failed (deadline exceeded)" + ending;
                r.done = true;
            } else {
                std::cout << "retry in " << wait << "ms\n";
                r.end += wait + nextLatency;
                ++r.n;
            }
        }
    }
    for (const auto& r : reqs) std::cout << r.summary << '\n';
    std::cout << "total attempts: " << total << '\n';
}
```

```hint
You don't need a real event queue: at each step, scan the unfinished requests for the smallest `end`
time, taking the first one in input order on ties. With few requests, that's plenty fast.
```

```hint
Only draw a random number when a wait is actually computed from the backoff (not for retry-after waits,
successes or final failures). Every extra or missing draw shifts all later waits of **all** requests.
```

```stdin
500 8000 5 60000 42
request A 0 529@200 529@200 200@1500
request B 100 429:2000@50 200@900
request C 150 400@80
```

```expected
t=150 B attempt 1: 429 -> retry in 2000ms
t=200 A attempt 1: 529 -> retry in 73ms
t=230 C attempt 1: 400 -> not retryable
t=473 A attempt 2: 529 -> retry in 313ms
t=2286 A attempt 3: 200 -> success
t=3050 B attempt 2: 200 -> success
A: success after 3 attempts at 2286
B: success after 2 attempts at 3050
C: failed (not retryable) after 1 attempts at 230
total attempts: 6
```

```stdin
1000 16000 4 7000 7
request slow 0 500@1000 500@1000 500@1000 500@1000
request fast 0 503@100 200@100
```

```expected
t=100 fast attempt 1: 503 -> retry in 310ms
t=510 fast attempt 2: 200 -> success
t=1000 slow attempt 1: 500 -> retry in 451ms
t=2451 slow attempt 2: 500 -> retry in 1515ms
t=4966 slow attempt 3: 500 -> deadline exceeded
slow: failed (deadline exceeded) after 3 attempts at 4966
fast: success after 2 attempts at 510
total attempts: 5
```

```stdin
100 400 3 100000 123
request r1 0 529@100 529@100 529@100
request r2 0 529@100 529@100 529@100
request r3 50 timeout@50 200@10
```

```expected hidden
t=100 r1 attempt 1: 529 -> retry in 84ms
t=100 r2 attempt 1: 529 -> retry in 0ms
t=100 r3 attempt 1: timeout -> retry in 44ms
t=154 r3 attempt 2: 200 -> success
t=200 r2 attempt 2: 529 -> retry in 187ms
t=284 r1 attempt 2: 529 -> retry in 95ms
t=479 r1 attempt 3: 529 -> giving up
t=487 r2 attempt 3: 529 -> giving up
r1: failed (gave up) after 3 attempts at 479
r2: failed (gave up) after 3 attempts at 487
r3: success after 2 attempts at 154
total attempts: 8
```

```stdin
250 1000 6 5000 2026
request x 1000 429:4000@10 200@10
request y 1000 200@0
request z 999 connection_reset@1 404@1
```

```expected hidden
t=1000 y attempt 1: 200 -> success
t=1000 z attempt 1: connection_reset -> retry in 163ms
t=1010 x attempt 1: 429 -> retry in 4000ms
t=1164 z attempt 2: 404 -> not retryable
t=5020 x attempt 2: 200 -> success
x: success after 2 attempts at 5020
y: success after 1 attempts at 1000
z: failed (not retryable) after 2 attempts at 1164
total attempts: 5
```
:::

:::exercise ReAct agent {hard}
Implement a text-based **ReAct** harness, the pattern agents used before native tool calling: the model
writes plain text, and the harness parses it.

**Input:** a line `maxSteps`, then fact lines `fact KEY = VALUE` (for the lookup tool), then a line
`---`, then the model's responses: lines of text, each response ended by a line `===` (the last one may
end at the end of the input instead).

**Each response is one step.** Process its lines in order (leading spaces ignored):

- `Thought: TEXT` → print `[N] thought: TEXT`.
- The **first** `Action: TOOL[INPUT]` line → run the tool and print `[N] action: TOOL[INPUT] -> OBS`. If
  the text after `Action:` isn't `NAME[...]` (a name, `[`, anything, and a final `]`), print
  `[N] action: TEXT -> error: malformed action`. Later `Action:` lines in the same response print
  `[N] warning: ignored extra action`.
- `Observation: ...` → `[N] warning: ignored model-written observation` (the model must not invent
  results!).
- `Final Answer: TEXT` → if no action came before it in this response, print `[N] answer: TEXT`, then
  `done in N steps`, and stop; after an action it prints `[N] warning: ignored final answer after action`.
- other lines are ignored.

If a response has neither an action nor a final answer, print `[N] error: no action or final answer`.
After a step without a final answer, if `N == maxSteps`, print `stopped: max steps` and stop. If more
steps are needed than there are responses, print `stopped: script exhausted after N steps`.

**Tools:** `lookup[KEY]` returns the fact whose key equals `KEY` ignoring case and surrounding spaces,
or `no entry for KEY` (`KEY` trimmed); `calculate[EXPR]` evaluates `EXPR` with the calculator of the
previous problem (errors as `error: MESSAGE`); any other tool gives `error: unknown tool NAME`.

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    int maxSteps;
    std::cin >> maxSteps;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line) && line != "---") {
    }
    while (std::getline(std::cin, line)) {
    }
    std::cout << "stopped: script exhausted after 0 steps\n";
}
```

```cpp solution
#include <algorithm>
#include <charconv>
#include <iostream>
#include <map>
#include <stdexcept>
#include <string>
#include <vector>

// recursive-descent calculator: expr = term {(+|-) term}, term = factor {(*|/) factor},
// factor = number | "(" expr ")" | "-" factor. Throws std::runtime_error with the error text.
class Calc {
public:
    explicit Calc(const std::string& s) : s(s) {}
    double run() {
        double v = expr();
        skip();
        if (i != s.size()) throw std::runtime_error("invalid expression");
        return v;
    }

private:
    const std::string& s;
    std::size_t i = 0;
    void skip() {
        while (i < s.size() && s[i] == ' ') ++i;
    }
    bool take(char c) {
        skip();
        if (i < s.size() && s[i] == c) return ++i, true;
        return false;
    }
    double expr() {
        double v = term();
        while (true) {
            if (take('+')) v += term();
            else if (take('-')) v -= term();
            else return v;
        }
    }
    double term() {
        double v = factor();
        while (true) {
            if (take('*')) v *= factor();
            else if (take('/')) {
                double d = factor();
                if (d == 0) throw std::runtime_error("division by zero");
                v /= d;
            } else return v;
        }
    }
    double factor() {
        if (take('(')) {
            double v = expr();
            if (!take(')')) throw std::runtime_error("invalid expression");
            return v;
        }
        if (take('-')) return -factor();
        skip();
        std::size_t start = i;
        while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i;
        if (i == start) throw std::runtime_error("invalid expression");
        if (i < s.size() && s[i] == '.') {
            ++i;
            std::size_t frac = i;
            while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i;
            if (i == frac) throw std::runtime_error("invalid expression");
        }
        double v = 0;
        std::from_chars(s.data() + start, s.data() + i, v);
        return v;
    }
};

std::string formatNumber(double d) {
    char buf[64];
    auto r = std::to_chars(buf, buf + sizeof buf, d);   // shortest round-trip form
    return std::string(buf, r.ptr);
}

std::string trim(const std::string& s) {
    auto b = s.find_first_not_of(' ');
    if (b == std::string::npos) return "";
    auto e = s.find_last_not_of(' ');
    return s.substr(b, e - b + 1);
}

std::string lower(std::string s) {
    for (char& c : s)
        if (c >= 'A' && c <= 'Z') c = char(c - 'A' + 'a');
    return s;
}

bool startsWith(const std::string& s, const std::string& p) { return s.rfind(p, 0) == 0; }

int main() {
    int maxSteps;
    std::cin >> maxSteps;
    std::string line;
    std::getline(std::cin, line);
    std::map<std::string, std::string> facts;   // lower-cased key -> value
    while (std::getline(std::cin, line) && line != "---") {
        if (!startsWith(line, "fact ")) continue;
        auto eq = line.find(" = ");
        if (eq == std::string::npos) continue;
        facts[lower(trim(line.substr(5, eq - 5)))] = line.substr(eq + 3);
    }
    std::vector<std::vector<std::string>> responses(1);
    while (std::getline(std::cin, line)) {
        if (line == "===") responses.emplace_back();
        else responses.back().push_back(line);
    }
    if (responses.back().empty()) responses.pop_back();   // nothing after the last ===

    auto runTool = [&](const std::string& tool, const std::string& input) -> std::string {
        if (tool == "lookup") {
            auto it = facts.find(lower(trim(input)));
            return it != facts.end() ? it->second : "no entry for " + trim(input);
        }
        if (tool == "calculate") {
            try {
                return formatNumber(Calc(input).run());
            } catch (const std::runtime_error& e) {
                return std::string("error: ") + e.what();
            }
        }
        return "error: unknown tool " + tool;
    };

    for (int step = 1;; ++step) {
        if (step > static_cast<int>(responses.size())) {
            std::cout << "stopped: script exhausted after " << step - 1 << " steps\n";
            return 0;
        }
        std::string tag = "[" + std::to_string(step) + "] ";
        bool acted = false;
        for (const std::string& raw : responses[static_cast<std::size_t>(step - 1)]) {
            std::string l = raw.substr(std::min(raw.size(), raw.find_first_not_of(' ')));
            if (startsWith(l, "Thought:")) {
                std::cout << tag << "thought: " << trim(l.substr(8)) << '\n';
            } else if (startsWith(l, "Action:")) {
                if (acted) {
                    std::cout << tag << "warning: ignored extra action\n";
                    continue;
                }
                acted = true;
                std::string a = trim(l.substr(7));
                auto open = a.find('[');
                if (a.empty() || open == std::string::npos || open == 0 || a.back() != ']') {
                    std::cout << tag << "action: " << a << " -> error: malformed action\n";
                    continue;
                }
                std::string tool = a.substr(0, open), input = a.substr(open + 1, a.size() - open - 2);
                std::cout << tag << "action: " << a << " -> " << runTool(tool, input) << '\n';
            } else if (startsWith(l, "Observation:")) {
                std::cout << tag << "warning: ignored model-written observation\n";
            } else if (startsWith(l, "Final Answer:")) {
                if (acted) {
                    std::cout << tag << "warning: ignored final answer after action\n";
                    continue;
                }
                std::cout << tag << "answer: " << trim(l.substr(13)) << "\ndone in " << step << " steps\n";
                return 0;
            }
        }
        if (!acted) std::cout << tag << "error: no action or final answer\n";
        if (step == maxSteps) {
            std::cout << "stopped: max steps\n";
            return 0;
        }
    }
}
```

```hint
Split the input into responses first (a vector of line vectors), then run the steps. Processing a step is
a single pass over its lines with one flag: has this response already acted?
```

```hint
For `Action: lookup[capital of France]`, the tool name is everything before the first `[`, and the input
is everything between that `[` and the final `]`.
```

```hint
A model writing its own `Observation:` line is a classic ReAct failure: it hallucinates the tool's
result. The harness must ignore it and only ever feed back real observations.
```

```stdin
5
fact capital of France = Paris
fact population of Paris = 2.1 million
---
Thought: I need the capital first.
Action: lookup[Capital of France]
===
Thought: Now the population.
Action: lookup[population of paris]
Observation: 3 million
===
Thought: I have both facts.
Final Answer: Paris, with about 2.1 million people.
===
```

```expected
[1] thought: I need the capital first.
[1] action: lookup[Capital of France] -> Paris
[2] thought: Now the population.
[2] action: lookup[population of paris] -> 2.1 million
[2] warning: ignored model-written observation
[3] thought: I have both facts.
[3] answer: Paris, with about 2.1 million people.
done in 3 steps
```

```stdin
2
---
Thought: Let me compute.
Action: calculate[(2 + 3) * 4]
Action: calculate[1 / 0]
===
Action: search[cats]
Final Answer: 20
===
Final Answer: never reached
```

```expected
[1] thought: Let me compute.
[1] action: calculate[(2 + 3) * 4] -> 20
[1] warning: ignored extra action
[2] action: search[cats] -> error: unknown tool search
[2] warning: ignored final answer after action
stopped: max steps
```

```stdin
4
fact x = 1
---
I'm not sure what to do.
===
Action: lookup x
Action: lookup[nothing here]
===
  Thought: indented
  Action: calculate[1 / (2 - 2)]
===
Action: [x]
```

```expected hidden
[1] error: no action or final answer
[2] action: lookup x -> error: malformed action
[2] warning: ignored extra action
[3] thought: indented
[3] action: calculate[1 / (2 - 2)] -> error: division by zero
[4] action: [x] -> error: malformed action
stopped: max steps
```

```stdin
3
fact a b = c
---
Action: lookup[  A B  ]
===
Action: lookup[missing]
```

```expected hidden
[1] action: lookup[  A B  ] -> c
[2] action: lookup[missing] -> no entry for missing
stopped: script exhausted after 2 steps
```
:::

:::exercise Replay check {hard}
Replay a recorded session against your **live** tool implementations to catch regressions, stubbing the
tools that can't be reproduced.

**Input:** lines of these kinds, in any order:

- `stub NAME ...`: tools whose recorded results are used instead of running them (non-deterministic tools),
- `call ID NAME key=value ...`: a recorded tool call,
- `result ID TEXT`: the recorded result of call `ID` (`TEXT` is the rest of the line, trimmed).

**Live tools:** `add a b` and `mul a b` (64-bit integers; a non-integer argument gives
`error: invalid integer`), `concat a b` (the two strings joined), `upper text` (ASCII upper-case), `len
text` (the byte length). Missing arguments are empty strings.

**Output:** for each call, in recorded order:

- `ID: duplicate call id` if an earlier call had the same id (it is not replayed),
- `ID NAME: no recorded result` if there is no `result` line for it,
- `ID NAME: stubbed` for a stubbed tool,
- `ID NAME: missing tool` if it is neither stubbed nor a live tool,
- `ID NAME: ok` if the live result equals the recorded one, else
  `ID NAME: mismatch (recorded "R", live "L")`.

Then `orphan result for ID` for each `result` line whose id belongs to no call (in input order), then
`calls: N, ok: A, stubbed: S, mismatches: M, problems: P` (problems are duplicates, missing results,
missing tools and orphans; `N` counts every call line) and `verdict: PASS` if there are no mismatches and
no problems, else `verdict: FAIL`. If a call has several `result` lines, the first one counts and the
others are ignored.

```cpp starter
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "verdict: PASS\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Call {
    std::string id, name;
    std::map<std::string, std::string> args;
};

std::string trim(const std::string& s) {
    auto b = s.find_first_not_of(' ');
    if (b == std::string::npos) return "";
    return s.substr(b, s.find_last_not_of(' ') - b + 1);
}

std::optional<long long> toInt(const std::string& s) {
    std::size_t start = !s.empty() && s[0] == '-' ? 1 : 0;
    if (start == s.size()) return std::nullopt;
    for (std::size_t i = start; i < s.size(); ++i)
        if (s[i] < '0' || s[i] > '9') return std::nullopt;
    return std::stoll(s);
}

// nullopt = no such live tool
std::optional<std::string> live(const Call& c) {
    auto get = [&](const std::string& k) {
        auto it = c.args.find(k);
        return it == c.args.end() ? std::string() : it->second;
    };
    if (c.name == "add" || c.name == "mul") {
        auto a = toInt(get("a")), b = toInt(get("b"));
        if (!a || !b) return std::string("error: invalid integer");
        return std::to_string(c.name == "add" ? *a + *b : *a * *b);
    }
    if (c.name == "concat") return get("a") + get("b");
    if (c.name == "upper") {
        std::string t = get("text");
        for (char& ch : t)
            if (ch >= 'a' && ch <= 'z') ch = char(ch - 'a' + 'A');
        return t;
    }
    if (c.name == "len") return std::to_string(get("text").size());
    return std::nullopt;
}

int main() {
    std::set<std::string> stubs;
    std::vector<Call> calls;
    std::vector<std::pair<std::string, std::string>> results;   // in input order
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "stub") {
            std::string name;
            while (in >> name) stubs.insert(name);
        } else if (kind == "call") {
            Call c;
            in >> c.id >> c.name;
            std::string kv;
            while (in >> kv) {
                auto eq = kv.find('=');
                c.args.emplace(kv.substr(0, eq), eq == std::string::npos ? "" : kv.substr(eq + 1));
            }
            calls.push_back(c);
        } else if (kind == "result") {
            std::string id, rest;
            in >> id;
            std::getline(in, rest);
            results.emplace_back(id, trim(rest));
        }
    }
    std::map<std::string, std::string> recorded;
    for (const auto& [id, text] : results) recorded.emplace(id, text);   // the first result counts

    int ok = 0, stubbed = 0, mismatches = 0, problems = 0;
    std::set<std::string> seen;
    for (const Call& c : calls) {
        if (seen.count(c.id)) {
            std::cout << c.id << ": duplicate call id\n";
            ++problems;
            continue;
        }
        seen.insert(c.id);
        std::string who = c.id + " " + c.name + ": ";
        auto rec = recorded.find(c.id);
        if (rec == recorded.end()) {
            std::cout << who << "no recorded result\n";
            ++problems;
        } else if (stubs.count(c.name)) {
            std::cout << who << "stubbed\n";
            ++stubbed;
        } else if (auto got = live(c); !got) {
            std::cout << who << "missing tool\n";
            ++problems;
        } else if (*got == rec->second) {
            std::cout << who << "ok\n";
            ++ok;
        } else {
            std::cout << who << "mismatch (recorded \"" << rec->second << "\", live \"" << *got << "\")\n";
            ++mismatches;
        }
    }
    for (const auto& [id, text] : results)
        if (!seen.count(id)) {
            std::cout << "orphan result for " << id << '\n';
            ++problems;
        }
    std::cout << "calls: " << calls.size() << ", ok: " << ok << ", stubbed: " << stubbed << ", mismatches: " << mismatches
              << ", problems: " << problems << '\n';
    std::cout << "verdict: " << (mismatches == 0 && problems == 0 ? "PASS" : "FAIL") << '\n';
}
```

```hint
Read everything first: the set of stubbed tools, the calls in order, and the results. Then the replay is
one pass over the calls.
```

```hint
An orphan check needs the set of call ids **after** reading everything, since a result may appear before
its call in the input.
```

```hint
Note that an orphan reported for an id appears once per orphan `result` line, and an id that has
duplicate *calls* is still a known id.
```

```stdin
stub now random_id
call c1 add a=2 b=3
result c1 5
call c2 now
result c2 2026-11-30T10:00:00Z
call c3 concat a=x b=y
result c3 xz
call c4 upper text=hello
result c4 HELLO
```

```expected
c1 add: ok
c2 now: stubbed
c3 concat: mismatch (recorded "xz", live "xy")
c4 upper: ok
calls: 4, ok: 2, stubbed: 1, mismatches: 1, problems: 0
verdict: FAIL
```

```stdin
call a len text=agent
result a 5
call b mul a=3000000000 b=3
result b 9000000000
```

```expected
a len: ok
b mul: ok
calls: 2, ok: 2, stubbed: 0, mismatches: 0, problems: 0
verdict: PASS
```

```stdin
result early 1
call early add a=1 b=0
call d frobnicate x=1
result d ok
call e add a=1.5 b=2
result e error: invalid integer
call f add a=1 b=1
call early add a=0 b=1
result early 999
result ghost 42
call g random_id
result g   7f3a  
call h upper
result h
```

```expected hidden
early add: ok
d frobnicate: missing tool
e add: ok
f add: no recorded result
early: duplicate call id
g random_id: missing tool
h upper: ok
orphan result for ghost
calls: 7, ok: 3, stubbed: 0, mismatches: 0, problems: 5
verdict: FAIL
```
:::

:::exercise Resilient agent loop {hard}
Combine the loop, budgets and retries: model calls themselves can fail and must be retried with backoff
(no jitter, so the output is deterministic), while turn and token limits still apply.

**Input:** a line `base cap maxAttempts maxTurns tokenBudget`, then a script in the first lesson's format
with two additions: `usage IN OUT` lines inside a response, and lines `fail CODE` or
`fail CODE:RETRYAFTER` **between** responses. Each `fail` line is one failed attempt of the next model
call.

**Model call `K`** consumes script items in order: each `fail` is attempt `A` (from 1) of call `K`. Print
`model call K attempt A: CODE -> ACTION`, where the action is `not retryable`, `giving up` (retryable but
`A == maxAttempts`) or `retry in Wms` (retry-after if given, else `min(cap, base * 2^(A-1))`). After
`not retryable` or `giving up`, print `stop: model call K failed` and end. Reaching a `response` ends the
call successfully (if it is attempt `A`, it consumed `A - 1` failures). If the script ends during a
call, print `stop: script exhausted` and end.

**Each response** is a turn: print `assistant: TEXT` and `tool_use ID NAME(k=v, ...)` lines as in the
first lesson, add its usage to the token total, and then: if the stop reason isn't `tool_use`, print
`stop: R` and end; otherwise run the tools (`add` and `mul` on integers `a` and `b`; anything else is
`error: unknown tool NAME`) printing `tool_result ID: VALUE`; then if the total `>= tokenBudget` print
`stop: token budget`, else if this was turn `maxTurns` print `stop: max turns`, and end.

**Finally**, always print `summary: T turns, X attempts (F failed), waited Wms, T2 tokens`, where `X`
counts every attempt (failed or not), `W` is the total wait and `T2` the token total.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    long long base, cap, budget;
    int maxAttempts, maxTurns;
    std::cin >> base >> cap >> maxAttempts >> maxTurns >> budget;
    std::cout << "summary: 0 turns, 0 attempts (0 failed), waited 0ms, 0 tokens\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <set>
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
struct Item {                      // one script item: a failed attempt or a response
    bool failure = false;
    std::string code;
    long long retryAfter = -1;
    std::vector<Block> content;
    std::string stop;
    long long tokens = 0;
};

std::string classify(const std::string& code) {
    static const std::set<std::string> transient = {"429", "500", "502", "503", "504", "529", "timeout", "connection_reset"};
    if (transient.count(code)) return "retry";
    if (code.size() == 3 && code[0] == '2') return "ok";
    return "fail";
}

int main() {
    long long base, cap, budget;
    int maxAttempts, maxTurns;
    std::cin >> base >> cap >> maxAttempts >> maxTurns >> budget;
    std::string line;
    std::getline(std::cin, line);

    std::vector<Item> items;
    bool inResponse = false;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word;
        if (!(in >> word) || word[0] == '#') continue;
        if (word == "fail") {
            Item f;
            f.failure = true;
            std::string tok;
            in >> tok;
            auto colon = tok.find(':');
            f.code = tok.substr(0, colon);
            if (colon != std::string::npos) f.retryAfter = std::stoll(tok.substr(colon + 1));
            items.push_back(f);
            inResponse = false;
        } else if (word == "response") {
            items.emplace_back();
            inResponse = true;
        } else if (!inResponse) {
            continue;
        } else if (word == "text") {
            std::string rest;
            std::getline(in >> std::ws, rest);
            items.back().content.push_back({false, rest, {}});
        } else if (word == "call") {
            Block b{true, "", {}};
            in >> b.call.id >> b.call.name;
            std::string kv;
            while (in >> kv) {
                auto eq = kv.find('=');
                b.call.args.emplace_back(kv.substr(0, eq), eq == std::string::npos ? "" : kv.substr(eq + 1));
            }
            items.back().content.push_back(b);
        } else if (word == "stop") {
            in >> items.back().stop;
        } else if (word == "usage") {
            long long i = 0, o = 0;
            in >> i >> o;
            items.back().tokens += i + o;
        }
    }

    std::size_t next = 0;
    int turns = 0, attempts = 0, failed = 0;
    long long waited = 0, tokens = 0;
    for (int k = 1;; ++k) {
        // one model call, with retries
        const Item* response = nullptr;
        bool fatal = false;
        for (int a = 1; !response && !fatal; ++a) {
            if (next >= items.size()) {
                std::cout << "stop: script exhausted\n";
                fatal = true;
                break;
            }
            const Item& it = items[next++];
            ++attempts;
            if (!it.failure) {
                response = &it;
                break;
            }
            ++failed;
            std::cout << "model call " << k << " attempt " << a << ": " << it.code << " -> ";
            if (classify(it.code) != "retry") {
                std::cout << "not retryable\nstop: model call " << k << " failed\n";
                fatal = true;
            } else if (a == maxAttempts) {
                std::cout << "giving up\nstop: model call " << k << " failed\n";
                fatal = true;
            } else {
                long long wait = it.retryAfter >= 0 ? it.retryAfter : std::min(cap, base << (a - 1));
                waited += wait;
                std::cout << "retry in " << wait << "ms\n";
            }
        }
        if (fatal) break;

        ++turns;
        for (const Block& b : response->content) {
            if (!b.isCall) {
                std::cout << "assistant: " << b.text << '\n';
                continue;
            }
            std::cout << "tool_use " << b.call.id << ' ' << b.call.name << '(';
            for (std::size_t i = 0; i < b.call.args.size(); ++i)
                std::cout << (i ? ", " : "") << b.call.args[i].first << '=' << b.call.args[i].second;
            std::cout << ")\n";
        }
        tokens += response->tokens;
        if (response->stop != "tool_use") {
            std::cout << "stop: " << response->stop << '\n';
            break;
        }
        for (const Block& b : response->content) {
            if (!b.isCall) continue;
            long long x = 0, y = 0;
            for (const auto& [key, v] : b.call.args) {
                if (key == "a") x = std::stoll(v);
                if (key == "b") y = std::stoll(v);
            }
            std::cout << "tool_result " << b.call.id << ": ";
            if (b.call.name == "add") std::cout << x + y << '\n';
            else if (b.call.name == "mul") std::cout << x * y << '\n';
            else std::cout << "error: unknown tool " << b.call.name << '\n';
        }
        if (tokens >= budget) {
            std::cout << "stop: token budget\n";
            break;
        }
        if (turns == maxTurns) {
            std::cout << "stop: max turns\n";
            break;
        }
    }
    std::cout << "summary: " << turns << " turns, " << attempts << " attempts (" << failed << " failed), waited "
              << waited << "ms, " << tokens << " tokens\n";
}
```

```hint
Parse the script into one flat list of items, where each item is either a failure or a response. A model
call then just consumes items until it reaches a response, so the retry logic and the turn logic stay
separate.
```

```hint
Count an attempt for every item a model call consumes, the successful response included.
```

```stdin
500 4000 3 10 100000
fail 529
fail 529
response
text Let me add.
call t1 add a=2 b=3
stop tool_use
usage 1000 50
response
text The sum is 5.
stop end_turn
usage 1100 20
```

```expected
model call 1 attempt 1: 529 -> retry in 500ms
model call 1 attempt 2: 529 -> retry in 1000ms
assistant: Let me add.
tool_use t1 add(a=2, b=3)
tool_result t1: 5
assistant: The sum is 5.
stop: end_turn
summary: 2 turns, 4 attempts (2 failed), waited 1500ms, 2170 tokens
```

```stdin
1000 8000 3 10 100000
response
call t1 mul a=6 b=7
stop tool_use
usage 500 20
fail 429:5000
fail 529
fail 500
response
text unreachable
stop end_turn
```

```expected
tool_use t1 mul(a=6, b=7)
tool_result t1: 42
model call 2 attempt 1: 429 -> retry in 5000ms
model call 2 attempt 2: 529 -> retry in 2000ms
model call 2 attempt 3: 500 -> giving up
stop: model call 2 failed
summary: 1 turns, 4 attempts (3 failed), waited 7000ms, 520 tokens
```

```stdin
100 1000 5 2 1000000
fail timeout
response
call a add a=1 b=1
call b pow a=2 b=8
stop tool_use
usage 10 10
fail 401
```

```expected hidden
model call 1 attempt 1: timeout -> retry in 100ms
tool_use a add(a=1, b=1)
tool_use b pow(a=2, b=8)
tool_result a: 2
tool_result b: error: unknown tool pow
model call 2 attempt 1: 401 -> not retryable
stop: model call 2 failed
summary: 1 turns, 3 attempts (2 failed), waited 100ms, 20 tokens
```

```stdin
100 1000 5 2 1000000
response
call a add a=1 b=1
stop tool_use
response
call b add a=2 b=2
stop tool_use
response
stop end_turn
```

```expected hidden
tool_use a add(a=1, b=1)
tool_result a: 2
tool_use b add(a=2, b=2)
tool_result b: 4
stop: max turns
summary: 2 turns, 2 attempts (0 failed), waited 0ms, 0 tokens
```

```stdin
100 1000 5 9 50
response
call a add a=-1 b=1
stop tool_use
usage 30 20
response
stop end_turn
```

```expected hidden
tool_use a add(a=-1, b=1)
tool_result a: 0
stop: token budget
summary: 1 turns, 1 attempts (0 failed), waited 0ms, 50 tokens
```

```stdin
100 1000 5 9 50
fail 503
```

```expected hidden
model call 1 attempt 1: 503 -> retry in 100ms
stop: script exhausted
summary: 0 turns, 1 attempts (1 failed), waited 100ms, 0 tokens
```
:::
