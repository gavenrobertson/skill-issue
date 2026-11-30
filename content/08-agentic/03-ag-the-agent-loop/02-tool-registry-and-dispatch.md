---
title: Tool Registry and Dispatch
summary: Register tools as std::function handlers keyed by name, validate arguments before running anything, and turn every failure (unknown tools, bad arguments, exceptions) into an error result instead of a crash.
---

The loop from the previous lesson hard-coded its tools. A real harness has a **registry**: a table from
tool name to everything the harness knows about the tool (its schema, its handler, and policy such as
"needs approval" or "safe to run in parallel"). The loop just looks up each call and dispatches it.

## A registry with std::function

```cpp
using Args = std::map<std::string, std::string>;

struct ToolResult {
    std::string content;
    bool isError = false;
};

struct Tool {
    std::string description;
    std::vector<Param> params;                          // the input schema, simplified
    std::function<ToolResult(const Args&)> run;         // the handler
};

class Registry {
public:
    void add(const std::string& name, Tool tool) { tools_[name] = std::move(tool); }
    ToolResult dispatch(const std::string& name, const Args& args) const;
private:
    std::map<std::string, Tool> tools_;
};
```

`std::function` lets a handler be anything callable: a free function, a lambda, a lambda that captures
state. Capturing is how tools share state with the rest of the program, for example a file-system tool
writing into a store the harness owns:

```cpp
std::map<std::string, std::string> files;
registry.add("write_file", {"Write a text file", {{"path", "string"}, {"content", "string"}},
    [&files](const Args& a) {
        files[a.at("path")] = a.at("content");
        return ToolResult{"wrote " + a.at("path")};
    }});
```

> **Pitfall:** A lambda that captures by reference (`[&files]`) must not outlive what it captures. Here
> the registry and `files` live in the same scope, which is fine; storing such a lambda in a long-lived
> registry while `files` goes out of scope would leave a dangling reference.

The registry is also the single source of truth for the request: the `tools` array you send the model is
generated from it, so the schemas the model sees and the checks your code runs can never drift apart.

## Dispatch is a pipeline of checks

Every step can fail, and **none of them may crash the loop**. A failure becomes a `tool_result` with
`is_error: true` and a message the model can act on:

1. **Look up the tool.** Unknown name → `unknown tool NAME`. (Models occasionally invent tools, or call
   one that existed in an earlier version of your prompt.)
2. **Validate the arguments** against the schema: missing required arguments, wrong types, unexpected
   arguments. Report **all** problems at once, so the model can fix them in one retry.
3. **Apply policy**: is this call allowed for this user, does it need approval? (The safety module goes
   deep on this.)
4. **Run the handler, inside `try`/`catch`.** A handler that throws must produce an error result, not
   unwind through your agent loop.

```cpp
ToolResult Registry::dispatch(const std::string& name, const Args& args) const {
    auto it = tools_.find(name);
    if (it == tools_.end()) return {"unknown tool " + name, true};
    if (auto problems = validate(it->second.params, args); !problems.empty()) return {join(problems), true};
    try {
        return it->second.run(args);
    } catch (const ToolError& e) {          // an expected failure the handler reported
        return {e.what(), true};
    } catch (const std::exception&) {       // a bug in the tool: don't leak internals to the model
        return {"internal error", true};
    } catch (...) {
        return {"internal error", true};
    }
}
```

Distinguish **expected** failures (file not found, division by zero: the model should know exactly what
happened) from **bugs** (an `std::out_of_range` from deep inside a handler). For bugs, log the details for
yourself and give the model a short generic message: exception texts can contain internal paths or data
you don't want in the transcript.

## Why error results work

It can feel wrong to hand an error back to the model instead of stopping, but it is the single most
effective robustness technique in agent engineering. Given `missing argument path`, a model almost always
retries correctly on the next turn. Given `unknown tool search_web; available tools: search_docs`, it
switches tools. The loop only needs to stop when errors **repeat** (the next lesson's budgets and stuck
detection handle that).

:::quiz
A handler throws `std::out_of_range` because of a bug. What should the dispatcher return to the model?

- [ ] Nothing: rethrow so the agent loop stops immediately
- [ ] The full exception text and a stack trace, so the model can debug it
- [x] An `is_error` tool result with a short generic message (and log the details for the developers)
- [ ] A normal result containing an empty string

Never let a tool crash the loop, and don't leak internals into the transcript. The model gets enough to
move on; your logs get the details.
:::

:::quiz
Why should validation report **all** argument problems at once instead of only the first?

- [ ] It's required by the API
- [x] The model can fix everything in a single retry instead of discovering problems one turn at a time
- [ ] Error results are only allowed once per tool
- [ ] It makes the tool run faster

Every round trip costs a model call. A complete error message (`missing argument path; argument limit
must be int`) lets the next attempt succeed.
:::

:::exercise Register and dispatch {easy}
Build a registry of tools as `std::function` handlers in a `std::map` keyed by name, and dispatch calls.

| Tool | Arguments | Result |
| --- | --- | --- |
| `upper` | `text` | the text with ASCII letters upper-cased |
| `reverse` | `text` | the text reversed |
| `len` | `text` | the number of characters (bytes) |
| `repeat` | `text`, `times` (integer) | the text repeated `times` times |

A missing argument is treated as an empty string (or `0` for `times`); validation comes in the next
exercise.

**Input:** call lines `call ID NAME key=value ...` (values have no spaces).
**Output:** `ID: RESULT`, or `ID: error: unknown tool NAME`.

```cpp starter
#include <functional>
#include <iostream>
#include <map>
#include <sstream>
#include <string>

using Args = std::map<std::string, std::string>;

int main() {
    std::map<std::string, std::function<std::string(const Args&)>> tools;
    // tools["upper"] = [](const Args& a) { ... };

    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word, id, name, kv;
        in >> word >> id >> name;
        Args args;
        while (in >> kv) {
            auto eq = kv.find('=');
            args[kv.substr(0, eq)] = kv.substr(eq + 1);
        }
        std::cout << id << ": error: unknown tool " << name << '\n';
    }
}
```

```cpp solution
#include <algorithm>
#include <functional>
#include <iostream>
#include <map>
#include <sstream>
#include <string>

using Args = std::map<std::string, std::string>;

std::string get(const Args& a, const std::string& key) {
    auto it = a.find(key);
    return it == a.end() ? "" : it->second;
}

int main() {
    std::map<std::string, std::function<std::string(const Args&)>> tools;
    tools["upper"] = [](const Args& a) {
        std::string t = get(a, "text");
        for (char& c : t)
            if (c >= 'a' && c <= 'z') c = char(c - 'a' + 'A');
        return t;
    };
    tools["reverse"] = [](const Args& a) {
        std::string t = get(a, "text");
        std::reverse(t.begin(), t.end());
        return t;
    };
    tools["len"] = [](const Args& a) { return std::to_string(get(a, "text").size()); };
    tools["repeat"] = [](const Args& a) {
        std::string times = get(a, "times"), out;
        for (long long k = 0, n = times.empty() ? 0 : std::stoll(times); k < n; ++k) out += get(a, "text");
        return out;
    };

    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word, id, name, kv;
        in >> word >> id >> name;
        Args args;
        while (in >> kv) {
            auto eq = kv.find('=');
            args[kv.substr(0, eq)] = kv.substr(eq + 1);
        }
        auto it = tools.find(name);
        if (it == tools.end()) std::cout << id << ": error: unknown tool " << name << '\n';
        else std::cout << id << ": " << it->second(args) << '\n';
    }
}
```

```hint
Assign lambdas into the map: `tools["len"] = [](const Args& a) { return std::to_string(...); };`. All of
them must return `std::string` to fit the `std::function` type.
```

```hint
Use `tools.find(name)` rather than `tools[name]`: `operator[]` would silently insert an empty
`std::function` for an unknown name, and calling that throws `std::bad_function_call`.
```

```stdin
call t1 upper text=hello
call t2 reverse text=stressed
call t3 len text=agent
call t4 repeat text=ab times=3
call t5 search query=cats
```

```expected
t1: HELLO
t2: desserts
t3: 5
t4: ababab
t5: error: unknown tool search
```

```stdin
call a len
call b repeat text=x
call c Upper text=case
call d repeat text=- times=10
```

```expected hidden
a: 0
b:
c: error: unknown tool Upper
d: ----------
```

```checks
must std::function :: Store the handlers as std::function.
must std::(unordered_)?map :: Key the registry by tool name in a map.
```
:::

:::exercise Validate arguments {medium}
Validate calls against declared parameter lists before dispatching them.

**Input:** tool declarations `tool NAME PARAM ...`, where each `PARAM` is `name:type` or `name:type?`
(optional) and `type` is `int` (`-?[0-9]+`), `bool` (`true` or `false`) or `string` (anything, including
empty); then a line `---`; then call lines `call ID NAME key=value ...`.
**Output:** per call, `ID: ok`, or `ID: error: ` followed by all problems joined with `; `:

- `unknown tool NAME` (nothing else is checked);
- for each declared parameter, in declaration order: `missing argument P` if a required one is absent,
  or `argument P must be TYPE` if it is present with a value of the wrong type (only its first
  occurrence is checked);
- then, for each argument of the call in order: `unexpected argument K` if `K` isn't declared, or
  `duplicate argument K` if `K` already appeared earlier in this call.

```cpp starter
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
    }
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Param {
    std::string name, type;
    bool optional = false;
};

bool hasType(const std::string& v, const std::string& type) {
    if (type == "bool") return v == "true" || v == "false";
    if (type == "int") {
        std::size_t start = !v.empty() && v[0] == '-' ? 1 : 0;
        if (start == v.size()) return false;
        for (std::size_t k = start; k < v.size(); ++k)
            if (v[k] < '0' || v[k] > '9') return false;
        return true;
    }
    return true;   // string
}

int main() {
    std::map<std::string, std::vector<Param>> tools;
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
        std::istringstream in(line);
        std::string word, name, spec;
        if (!(in >> word >> name) || word != "tool") continue;
        auto& params = tools[name];
        while (in >> spec) {
            Param p;
            auto colon = spec.find(':');
            p.name = spec.substr(0, colon);
            p.type = spec.substr(colon + 1);
            if (!p.type.empty() && p.type.back() == '?') {
                p.optional = true;
                p.type.pop_back();
            }
            params.push_back(p);
        }
    }
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word, id, name, kv;
        if (!(in >> word >> id >> name)) continue;
        std::vector<std::pair<std::string, std::string>> args;
        while (in >> kv) {
            auto eq = kv.find('=');
            args.emplace_back(kv.substr(0, eq), eq == std::string::npos ? "" : kv.substr(eq + 1));
        }
        std::vector<std::string> problems;
        auto it = tools.find(name);
        if (it == tools.end()) {
            problems.push_back("unknown tool " + name);
        } else {
            for (const Param& p : it->second) {
                const std::string* value = nullptr;
                for (const auto& [k, v] : args)
                    if (k == p.name) {
                        value = &v;
                        break;
                    }
                if (!value && !p.optional) problems.push_back("missing argument " + p.name);
                else if (value && !hasType(*value, p.type)) problems.push_back("argument " + p.name + " must be " + p.type);
            }
            std::set<std::string> seen;
            for (const auto& [k, v] : args) {
                bool declared = false;
                for (const Param& p : it->second) declared = declared || p.name == k;
                if (!declared) problems.push_back("unexpected argument " + k);
                else if (seen.count(k)) problems.push_back("duplicate argument " + k);
                seen.insert(k);
            }
        }
        if (problems.empty()) {
            std::cout << id << ": ok\n";
            continue;
        }
        std::cout << id << ": error: ";
        for (std::size_t k = 0; k < problems.size(); ++k) std::cout << (k ? "; " : "") << problems[k];
        std::cout << '\n';
    }
}
```

```hint
Keep the call's arguments as a `std::vector` of pairs, not a map: a map would silently merge duplicates,
and you need to detect them.
```

```hint
Check the integer type by hand: an optional `-` followed by at least one digit and nothing else.
```

```stdin
tool read_file path:string offset:int? limit:int?
tool search query:string exact:bool?
---
call t1 read_file path=notes.txt limit=20
call t2 read_file offset=ten
call t3 search query=cats exact=yes
call t4 browse url=x
```

```expected
t1: ok
t2: error: missing argument path; argument offset must be int
t3: error: argument exact must be bool
t4: error: unknown tool browse
```

```stdin
tool f a:int b:string
---
call c1 f a=-12 b=
call c2 f a=- b=x a=3 z=1
call c3 f b=1 b=2 a=1.5
call c4 f
```

```expected hidden
c1: ok
c2: error: argument a must be int; duplicate argument a; unexpected argument z
c3: error: argument a must be int; duplicate argument b
c4: error: missing argument a; missing argument b
```
:::

:::exercise Exceptions become tool errors {medium}
Make dispatch crash-proof. The handlers may throw:

| Tool | Arguments | Result | Throws |
| --- | --- | --- | --- |
| `divide` | `a`, `b` (integers) | `a / b` (C++ integer division, truncating toward zero) | `ToolError("division by zero")` if `b` is 0 |
| `isqrt` | `x` (integer) | the largest `r` with `r * r <= x` | `ToolError("negative input")` if `x < 0` |
| `lookup` | `key` | the value in the table below, found with `std::map::at` | `std::out_of_range` (from `at`) for unknown keys |
| `crash` | none | | `throw 42;` (not an exception class at all) |

The table for `lookup`: `pi=3.14159`, `e=2.71828`.

Catch in three layers: a `ToolError` (a class you derive from `std::runtime_error`) becomes
`error: MESSAGE`; any other `std::exception` becomes `error: internal error`; anything else becomes
`error: internal error (unknown exception)`. Unknown tools are `error: unknown tool NAME`.

**Input:** call lines `call ID NAME key=value ...` (all required arguments are present and well-formed).
**Output:** `ID: RESULT` or `ID: error: ...` per call, then `ok=N errors=M`.

```cpp starter
#include <functional>
#include <iostream>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>

using Args = std::map<std::string, std::string>;

int main() {
    std::map<std::string, std::function<std::string(const Args&)>> tools;
    tools["divide"] = [](const Args& a) { return std::to_string(std::stoll(a.at("a")) / std::stoll(a.at("b"))); };

    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word, id, name, kv;
        in >> word >> id >> name;
        Args args;
        while (in >> kv) {
            auto eq = kv.find('=');
            args[kv.substr(0, eq)] = kv.substr(eq + 1);
        }
        std::cout << id << ": " << tools.at(name)(args) << '\n';
    }
}
```

```cpp solution
#include <functional>
#include <iostream>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>

using Args = std::map<std::string, std::string>;

struct ToolError : std::runtime_error {
    using std::runtime_error::runtime_error;
};

int main() {
    const std::map<std::string, std::string> constants = {{"pi", "3.14159"}, {"e", "2.71828"}};
    std::map<std::string, std::function<std::string(const Args&)>> tools;
    tools["divide"] = [](const Args& a) {
        long long x = std::stoll(a.at("a")), y = std::stoll(a.at("b"));
        if (y == 0) throw ToolError("division by zero");
        return std::to_string(x / y);
    };
    tools["isqrt"] = [](const Args& a) {
        long long x = std::stoll(a.at("x"));
        if (x < 0) throw ToolError("negative input");
        long long r = 0;
        while ((r + 1) * (r + 1) <= x) ++r;
        return std::to_string(r);
    };
    tools["lookup"] = [&constants](const Args& a) { return constants.at(a.at("key")); };
    tools["crash"] = [](const Args&) -> std::string { throw 42; };

    int ok = 0, errors = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word, id, name, kv;
        if (!(in >> word >> id >> name)) continue;
        Args args;
        while (in >> kv) {
            auto eq = kv.find('=');
            args[kv.substr(0, eq)] = kv.substr(eq + 1);
        }
        std::string result;
        bool failed = true;
        auto it = tools.find(name);
        if (it == tools.end()) {
            result = "unknown tool " + name;
        } else {
            try {
                result = it->second(args);
                failed = false;
            } catch (const ToolError& e) {
                result = e.what();
            } catch (const std::exception&) {
                result = "internal error";
            } catch (...) {
                result = "internal error (unknown exception)";
            }
        }
        if (failed) ++errors;
        else ++ok;
        std::cout << id << ": " << (failed ? "error: " : "") << result << '\n';
    }
    std::cout << "ok=" << ok << " errors=" << errors << '\n';
}
```

```hint
Order the `catch` clauses from most to least specific: `ToolError` first, then `const std::exception&`,
then `...`. The first matching clause wins.
```

```hint
`struct ToolError : std::runtime_error { using std::runtime_error::runtime_error; };` inherits the
constructor taking a message.
```

```stdin
call t1 divide a=17 b=5
call t2 divide a=1 b=0
call t3 isqrt x=99
call t4 lookup key=pi
call t5 lookup key=tau
```

```expected
t1: 3
t2: error: division by zero
t3: 9
t4: 3.14159
t5: error: internal error
ok=3 errors=2
```

```stdin
call a crash
call b isqrt x=-4
call c isqrt x=0
call d explode
call e divide a=-9 b=2
```

```expected hidden
a: error: internal error (unknown exception)
b: error: negative input
c: 0
d: error: unknown tool explode
e: -4
ok=2 errors=3
```

```checks
must catch\s*\(\s*\.\.\.\s*\) :: Catch everything else with catch (...).
must std::runtime_error :: Derive ToolError from std::runtime_error.
```
:::
