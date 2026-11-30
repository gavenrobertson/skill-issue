---
title: "Capstone: A Mock Coding Agent"
summary: Put the whole track together - a coding agent with a virtual filesystem, read/write/edit/list/test tools, a scripted model, an allow/ask/deny permission engine with approvals, a turn budget, a transcript, and an end-state grader.
---

Time to assemble everything into one program: a small but complete **coding agent**. It works on a
**virtual filesystem**, exposes **tools** to read, list, write and edit files and to run the test suite,
gates every call through a **permission engine** with human **approvals**, runs a **scripted model** in an
agent loop with a **turn budget**, writes a **transcript**, and finally **grades the end state** the way an
eval would.

Every piece is something you have built before in this track. The capstone is about making them work
together cleanly.

## How the pieces map to the real thing

| In this program | In a real agent |
| --- | --- |
| a script of steps such as `read_file "src/a.cpp"` | the model's `tool_use` blocks in a Messages API response |
| the tool's text result, marked error or not | a `tool_result` block with `is_error` |
| `?` / `!` steps that only run after an error / a success | the model reacting to what the tool returned |
| `final TEXT` | a response that ends the turn (`stop_reason: "end_turn"`) |
| allow / ask / deny rules and a queue of yes/no answers | the permission system and a human approving in the UI |
| the transcript | structured logs and traces (module 7) |
| the outcome block | the eval's end-state grader (lesson 1 of this module) |

In the real API one turn looks like this, and your harness's job is the same:

```json
{"role": "assistant", "content": [
  {"type": "text", "text": "I'll read the implementation first."},
  {"type": "tool_use", "id": "toolu_01", "name": "read_file", "input": {"path": "src/math.cpp"}}]}
{"role": "user", "content": [
  {"type": "tool_result", "tool_use_id": "toolu_01", "is_error": false,
   "content": "int add(int a, int b) { return a - b; }"}]}
```

## Design notes

- **One function per tool, same signature.** Each tool takes its parsed arguments and returns
  `{text, isError}`. The loop doesn't care which tool ran; that is what makes adding a tool cheap.
- **Arguments are untrusted.** Wrong argument counts, missing files, ambiguous edits: each is a tool
  *error* the model can read and recover from, never a crash.
- **The `edit_file` contract** is the one from module 6: the file must have been read, must not have
  changed since, and the old text must occur exactly once.
- **Permissions run before the tool.** A denied call never executes; the model gets an error result saying
  it was denied, so it can try something else.
- **The grader ignores the narration.** The final message can say "all tests pass"; the outcome block runs
  the tests itself on the final filesystem.

The first two exercises build the trickiest parts (argument tokenizing and the test runner) on their own;
the third is the full agent.

:::quiz
The scripted model's final message says "Fixed the bug, all tests pass", but the outcome block reports
`tests: 0 passed, 1 failed`. What should the eval record?

- [ ] PASS, the agent said it fixed the bug
- [x] FAIL: the end state is what counts, and the tests fail on it
- [ ] An infrastructure error
- [ ] Ask an LLM judge to decide

The final message is narration. The grader runs the tests on the filesystem the agent left behind.
:::

:::exercise Quoted argument tokenizer {medium}
Tool calls in the capstone are written like shell commands with quoted strings:
`edit_file "src/math.cpp" "a - b" "a + b"`. Write the tokenizer.

**Input:** one command per line.

**Rules:** tokens are separated by one or more spaces. A token is either a **word** (a run of characters
other than space and `"`) or a **string**: `"` ... `"`, where inside the string `\"` stands for `"`, `\\` for
`\` and `\n` for a newline. Errors, reported for the first problem found while scanning left to right:

- a string that is not closed: `error: unterminated string`
- inside a string, a backslash followed by any character other than `"`, `\` or `n`: `error: bad escape \C`
  (a backslash at the very end of the line means the string is unterminated)
- a `"` that starts or ends directly against a word character (e.g. `a"b"` or `"a"b`):
  `error: quote inside word`

**Output:** `N tokens: T1 T2 ...` where each token is printed **re-quoted**: in double quotes, with `\`, `"` and
newline written as `\\`, `\"` and `\n`. An empty line gives `0 tokens:`.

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
#include <string>
#include <vector>

// Returns an error message, or "" on success.
std::string tokenize(const std::string& s, std::vector<std::string>& out) {
    std::size_t i = 0;
    while (i < s.size()) {
        if (s[i] == ' ') { ++i; continue; }
        std::string tok;
        if (s[i] == '"') {
            ++i;
            bool closed = false;
            while (i < s.size()) {
                char c = s[i++];
                if (c == '"') { closed = true; break; }
                if (c != '\\') { tok += c; continue; }
                if (i >= s.size()) return "unterminated string";
                char e = s[i++];
                if (e == '"') tok += '"';
                else if (e == '\\') tok += '\\';
                else if (e == 'n') tok += '\n';
                else return std::string("bad escape \\") + e;
            }
            if (!closed) return "unterminated string";
            if (i < s.size() && s[i] != ' ') return "quote inside word";
        } else {
            while (i < s.size() && s[i] != ' ' && s[i] != '"') tok += s[i++];
            if (i < s.size() && s[i] == '"') return "quote inside word";
        }
        out.push_back(tok);
    }
    return "";
}

std::string quote(const std::string& s) {
    std::string out = "\"";
    for (char c : s) {
        if (c == '\\') out += "\\\\";
        else if (c == '"') out += "\\\"";
        else if (c == '\n') out += "\\n";
        else out += c;
    }
    return out + "\"";
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::vector<std::string> toks;
        std::string err = tokenize(line, toks);
        if (!err.empty()) {
            std::cout << "error: " << err << '\n';
            continue;
        }
        std::cout << toks.size() << " tokens:";
        for (const auto& t : toks) std::cout << ' ' << quote(t);
        std::cout << '\n';
    }
}
```

```hint
Scan with an index. At a `"`, read a string until the closing quote, decoding escapes; otherwise read a word
until a space. After either, the next character must be a space or the end of the line.
```

```hint
Re-quoting every token on output is a good self-test: `quote(tokenize(x))` should read back to the same tokens.
```

```stdin
edit_file "src/math.cpp" "a - b" "a + b"
write_file notes.txt "line one\nline \"two\""
run_tests
   list_files    src   
read_file "unterminated
```

```expected
4 tokens: "edit_file" "src/math.cpp" "a - b" "a + b"
3 tokens: "write_file" "notes.txt" "line one\nline \"two\""
1 tokens: "run_tests"
2 tokens: "list_files" "src"
error: unterminated string
```

```stdin

a"b"
"a"b
"x\ty"
"" "\\"
"ends with backslash\
word "ok"
```

```expected hidden
0 tokens:
error: quote inside word
error: quote inside word
error: bad escape \t
2 tokens: "" "\\"
error: unterminated string
2 tokens: "word" "ok"
```
:::

:::exercise Test runner over a virtual filesystem {medium}
Implement the capstone's `run_tests` tool: run every test file against the virtual filesystem.

**Input:** files, each introduced by `=== PATH` and followed by its content lines (a file may have none).
Test files are those whose path starts with `tests/` and ends with `.test`. Each non-empty line of a test
file is one test:

- `expect PATH contains "TEXT"` passes if file `PATH` exists and its content (lines joined with `\n`)
  contains `TEXT`
- `expect PATH not_contains "TEXT"` passes if `PATH` exists and does not contain `TEXT`

`TEXT` is a quoted string with the escapes `\"`, `\\` and `\n` (as in the previous exercise). Any other line
shape is a failing test.

**Output:** for each test, in test-file path order and then line order:
`FILE:LINE ok` or `FILE:LINE FAILED (REASON)` where the reason is `missing file PATH`, `text not found`,
`text present` or `malformed test`. Then `N passed, M failed`, or `no tests found` if there are no tests.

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
#include <map>
#include <string>
#include <vector>

std::string tokenize(const std::string& s, std::vector<std::string>& out) {
    std::size_t i = 0;
    while (i < s.size()) {
        if (s[i] == ' ') { ++i; continue; }
        std::string tok;
        if (s[i] == '"') {
            ++i;
            bool closed = false;
            while (i < s.size()) {
                char c = s[i++];
                if (c == '"') { closed = true; break; }
                if (c != '\\') { tok += c; continue; }
                if (i >= s.size()) return "unterminated string";
                char e = s[i++];
                if (e == '"') tok += '"';
                else if (e == '\\') tok += '\\';
                else if (e == 'n') tok += '\n';
                else return "bad escape";
            }
            if (!closed) return "unterminated string";
            if (i < s.size() && s[i] != ' ') return "quote inside word";
        } else {
            while (i < s.size() && s[i] != ' ' && s[i] != '"') tok += s[i++];
            if (i < s.size() && s[i] == '"') return "quote inside word";
        }
        out.push_back(tok);
    }
    return "";
}

int main() {
    std::map<std::string, std::vector<std::string>> fs;
    std::string line, current;
    while (std::getline(std::cin, line)) {
        if (line.rfind("=== ", 0) == 0) {
            current = line.substr(4);
            fs[current];
        } else if (!current.empty()) {
            fs[current].push_back(line);
        }
    }
    auto content = [&](const std::string& path) {
        std::string s;
        const auto& ls = fs[path];
        for (std::size_t i = 0; i < ls.size(); ++i) s += (i ? "\n" : "") + ls[i];
        return s;
    };
    int passed = 0, failed = 0;
    for (const auto& [path, lines] : fs) {
        bool isTest = path.rfind("tests/", 0) == 0 && path.size() >= 5 && path.compare(path.size() - 5, 5, ".test") == 0;
        if (!isTest) continue;
        for (std::size_t i = 0; i < lines.size(); ++i) {
            if (lines[i].find_first_not_of(' ') == std::string::npos) continue;
            std::vector<std::string> t;
            std::string reason;
            if (!tokenize(lines[i], t).empty() || t.size() != 4 || t[0] != "expect" || (t[2] != "contains" && t[2] != "not_contains"))
                reason = "malformed test";
            else if (!fs.count(t[1])) reason = "missing file " + t[1];
            else {
                bool has = content(t[1]).find(t[3]) != std::string::npos;
                if (t[2] == "contains" && !has) reason = "text not found";
                if (t[2] == "not_contains" && has) reason = "text present";
            }
            std::cout << path << ':' << i + 1 << (reason.empty() ? " ok" : " FAILED (" + reason + ")") << '\n';
            (reason.empty() ? passed : failed) += 1;
        }
    }
    if (passed + failed == 0) std::cout << "no tests found\n";
    else std::cout << passed << " passed, " << failed << " failed\n";
}
```

```hint
Reuse your tokenizer: a well-formed test line is exactly four tokens, `expect`, a path, `contains` or
`not_contains`, and the text.
```

```hint
A `std::map` of path to lines iterates in path order, which is the required test-file order. Careful:
looking up a missing file with `fs[path]` would *create* it; check with `count` first.
```

```stdin
=== src/math.cpp
int add(int a, int b) {
    return a + b;
}
=== tests/math.test
expect src/math.cpp contains "return a + b;"
expect src/math.cpp not_contains "a - b"
expect src/math.cpp contains "{\n    return"

expect src/util.cpp contains "x"
=== tests/broken.test
assert src/math.cpp
expect src/math.cpp contains "unterminated
=== notes.test
expect src/math.cpp contains "zzz"
```

```expected
tests/broken.test:1 FAILED (malformed test)
tests/broken.test:2 FAILED (malformed test)
tests/math.test:1 ok
tests/math.test:2 ok
tests/math.test:3 ok
tests/math.test:5 FAILED (missing file src/util.cpp)
3 passed, 3 failed
```

```stdin
=== README.md
hello
```

```expected hidden
no tests found
```

```stdin
=== tests/a.test
expect tests/a.test contains "expect"
expect tests/a.test not_contains "\"expect\""
=== tests/empty.test
```

```expected hidden
tests/a.test:1 ok
tests/a.test:2 FAILED (text present)
1 passed, 1 failed
```
:::

:::exercise The mock coding agent {hard}
Build the complete agent: virtual filesystem, tools, permissions with approvals, a scripted model in a loop
with a turn budget, a transcript and an end-state grade.

**Input** is divided into sections by header lines:

- `=== config`: lines `max_turns N` (default 20)
- `=== file PATH`: the following lines are the initial content of `PATH` (one section per file)
- `=== permissions`: lines `allow|ask|deny TOOL PATTERN`, where `TOOL` may be `*` and `PATTERN` is a glob
  over the call's **first argument** (`""` for calls with no arguments): `**` matches any run of characters,
  `*` any run without `/`, everything else itself
- `=== approvals`: lines `yes` or `no`, consumed in order by calls that need approval
- `=== model`: the scripted model, one step per line. A step is `final TEXT...` or a tool call `TOOL ARGS`
  (arguments tokenized as in the first exercise). A step prefixed with `? ` runs only if the previous tool
  result was an error; with `! ` only if it was not (before any tool call, the previous result counts as not
  an error). Steps that don't run are skipped silently.

**The loop:** each step that runs is one turn, numbered from 1. If a turn would exceed `max_turns`, print
`stopped: turn limit N reached` and end. A `final` step prints `[T] final: TEXT` and ends. If the script runs
out, print `stopped: model script ended without a final answer`. A tool step prints `[T] TOOL ARGS` with every
argument re-quoted (as in the first exercise), then:

1. **Permission.** Evaluate the rules for the tool and its first argument: `deny` beats `ask` beats `allow`; no
   matching rule means `ask`. On `ask`, take the next approval (none left means `no`) and print
   `    permission: ask -> approved` or `    permission: ask -> denied`. A rule deny prints
   `    permission: denied by rule`. Denied calls are not executed and their result is the error
   `permission denied`.
2. **Execution** (wrong number of arguments gives the error `bad arguments for TOOL`; an unknown tool gives
   `unknown tool TOOL`):
   - `list_files` or `list_files DIR`: the paths of all files (or those starting with `DIR/`), sorted, joined
     with `, `, or `(no files)`
   - `read_file PATH`: the content (lines joined with newlines); error `file not found: PATH`
   - `write_file PATH CONTENT`: write the file (its lines are the content split on newlines; empty content
     means no lines); error `read PATH before overwriting it` if the file exists and the agent hasn't seen its
     current version. Result `wrote PATH (N lines)`
   - `edit_file PATH OLD NEW`: errors, in order: `file not found: PATH`, `read PATH before editing it`,
     `PATH changed since it was read`, `old text not found in PATH`, `old text matches N times in PATH`;
     otherwise replace the single occurrence (in the content joined with newlines) and return `edited PATH`
   - `run_tests`: run the tests as in the previous exercise; the result is `N passed, M failed`, plus
     `; failing: FILE:LINE, ...` if any failed; it is an error if any test failed or there are none (then the
     result is `no tests found`)

   Reading and successful writes or edits mark the file's current version as seen by the agent.
3. Print the result as `    result: TEXT` or `    error: TEXT`, with newlines in `TEXT` written as `\n`.

**Outcome:** after the loop, print `=== outcome`, then `tests: N passed, M failed` (or `tests: none`) from
running the tests on the final filesystem, `changed files: A, B` (files that are new or whose content
differs from the start, sorted, or `(none)`), `calls: C (errors E, denied D)` (tool calls made, error results
other than permission denials, permission denials), and `grade: PASS` if there is at least one test and all
pass, else `grade: FAIL`.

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
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

// ---------- tokenizing and quoting ----------
std::string tokenize(const std::string& s, std::vector<std::string>& out) {
    std::size_t i = 0;
    while (i < s.size()) {
        if (s[i] == ' ') { ++i; continue; }
        std::string tok;
        if (s[i] == '"') {
            ++i;
            bool closed = false;
            while (i < s.size()) {
                char c = s[i++];
                if (c == '"') { closed = true; break; }
                if (c != '\\') { tok += c; continue; }
                if (i >= s.size()) return "unterminated string";
                char e = s[i++];
                if (e == '"') tok += '"';
                else if (e == '\\') tok += '\\';
                else if (e == 'n') tok += '\n';
                else return "bad escape";
            }
            if (!closed) return "unterminated string";
            if (i < s.size() && s[i] != ' ') return "quote inside word";
        } else {
            while (i < s.size() && s[i] != ' ' && s[i] != '"') tok += s[i++];
            if (i < s.size() && s[i] == '"') return "quote inside word";
        }
        out.push_back(tok);
    }
    return "";
}

std::string quote(const std::string& s) {
    std::string out = "\"";
    for (char c : s) {
        if (c == '\\') out += "\\\\";
        else if (c == '"') out += "\\\"";
        else if (c == '\n') out += "\\n";
        else out += c;
    }
    return out + "\"";
}

std::string oneLine(const std::string& s) {
    std::string out;
    for (char c : s) out += c == '\n' ? std::string("\\n") : std::string(1, c);
    return out;
}

bool glob(const std::string& p, std::size_t pi, const std::string& s, std::size_t si) {
    if (pi == p.size()) return si == s.size();
    if (p.compare(pi, 2, "**") == 0) {
        for (std::size_t k = si; k <= s.size(); ++k)
            if (glob(p, pi + 2, s, k)) return true;
        return false;
    }
    if (p[pi] == '*') {
        for (std::size_t k = si; k <= s.size(); ++k) {
            if (glob(p, pi + 1, s, k)) return true;
            if (k < s.size() && s[k] == '/') break;
        }
        return false;
    }
    return si < s.size() && p[pi] == s[si] && glob(p, pi + 1, s, si + 1);
}

// ---------- the virtual filesystem ----------
struct File {
    std::string text;
    int version = 1;
};

struct Agent {
    std::map<std::string, File> fs;
    std::map<std::string, std::string> initial;
    std::map<std::string, int> seen;

    static std::size_t lineCount(const std::string& t) {
        if (t.empty()) return 0;
        std::size_t n = 1;
        for (char c : t) n += c == '\n';
        return n;
    }

    struct TestReport {
        int passed = 0, failed = 0;
        std::vector<std::string> failing;
    };

    TestReport runTests() {
        TestReport r;
        for (const auto& [path, f] : fs) {
            bool isTest = path.rfind("tests/", 0) == 0 && path.size() >= 5 && path.compare(path.size() - 5, 5, ".test") == 0;
            if (!isTest) continue;
            std::stringstream ss(f.text);
            int lineNo = 0;
            for (std::string line; std::getline(ss, line);) {
                ++lineNo;
                if (line.find_first_not_of(' ') == std::string::npos) continue;
                std::vector<std::string> t;
                bool ok = tokenize(line, t).empty() && t.size() == 4 && t[0] == "expect" && (t[2] == "contains" || t[2] == "not_contains");
                if (ok) {
                    auto it = fs.find(t[1]);
                    bool has = it != fs.end() && it->second.text.find(t[3]) != std::string::npos;
                    ok = it != fs.end() && (t[2] == "contains" ? has : !has);
                }
                if (ok) ++r.passed;
                else {
                    ++r.failed;
                    r.failing.push_back(path + ":" + std::to_string(lineNo));
                }
            }
        }
        return r;
    }

    std::pair<std::string, bool> call(const std::string& tool, const std::vector<std::string>& a) {
        auto bad = [&]() { return std::make_pair("bad arguments for " + tool, true); };
        if (tool == "list_files") {
            if (a.size() > 1) return bad();
            std::string out;
            for (const auto& [path, f] : fs)
                if (a.empty() || a[0] == "." || path.rfind(a[0] + "/", 0) == 0) out += (out.empty() ? "" : ", ") + path;
            return {out.empty() ? "(no files)" : out, false};
        }
        if (tool == "read_file") {
            if (a.size() != 1) return bad();
            auto it = fs.find(a[0]);
            if (it == fs.end()) return {"file not found: " + a[0], true};
            seen[a[0]] = it->second.version;
            return {it->second.text, false};
        }
        if (tool == "write_file") {
            if (a.size() != 2) return bad();
            auto it = fs.find(a[0]);
            if (it != fs.end() && (!seen.count(a[0]) || seen[a[0]] != it->second.version))
                return {"read " + a[0] + " before overwriting it", true};
            File& f = fs[a[0]];
            f.text = a[1];
            seen[a[0]] = ++f.version;
            return {"wrote " + a[0] + " (" + std::to_string(lineCount(a[1])) + " lines)", false};
        }
        if (tool == "edit_file") {
            if (a.size() != 3) return bad();
            auto it = fs.find(a[0]);
            if (it == fs.end()) return {"file not found: " + a[0], true};
            if (!seen.count(a[0])) return {"read " + a[0] + " before editing it", true};
            if (seen[a[0]] != it->second.version) return {a[0] + " changed since it was read", true};
            std::string& text = it->second.text;
            std::size_t count = 0, first = std::string::npos;
            if (!a[1].empty())
                for (std::size_t p = text.find(a[1]); p != std::string::npos; p = text.find(a[1], p + a[1].size())) {
                    if (!count) first = p;
                    ++count;
                }
            if (count == 0) return {"old text not found in " + a[0], true};
            if (count > 1) return {"old text matches " + std::to_string(count) + " times in " + a[0], true};
            text.replace(first, a[1].size(), a[2]);
            seen[a[0]] = ++it->second.version;
            return {"edited " + a[0], false};
        }
        if (tool == "run_tests") {
            if (!a.empty()) return bad();
            TestReport r = runTests();
            if (r.passed + r.failed == 0) return {"no tests found", true};
            std::string out = std::to_string(r.passed) + " passed, " + std::to_string(r.failed) + " failed";
            if (r.failed) {
                out += "; failing: ";
                for (std::size_t i = 0; i < r.failing.size(); ++i) out += (i ? ", " : "") + r.failing[i];
            }
            return {out, r.failed > 0};
        }
        return {"unknown tool " + tool, true};
    }
};

struct Rule {
    std::string action, tool, pattern;
};

int main() {
    Agent agent;
    std::vector<Rule> rules;
    std::vector<std::string> approvals, script;
    long long maxTurns = 20;
    std::string section, current, line;
    std::vector<std::string> fileLines;
    auto flushFile = [&]() {
        if (section != "file") return;
        std::string t;
        for (std::size_t i = 0; i < fileLines.size(); ++i) t += (i ? "\n" : "") + fileLines[i];
        agent.fs[current].text = t;
        agent.initial[current] = t;
        fileLines.clear();
    };
    while (std::getline(std::cin, line)) {
        if (line.rfind("=== ", 0) == 0) {
            flushFile();
            std::string header = line.substr(4);
            if (header.rfind("file ", 0) == 0) {
                section = "file";
                current = header.substr(5);
            } else {
                section = header;
            }
            continue;
        }
        if (section == "file") fileLines.push_back(line);
        else if (line.find_first_not_of(' ') == std::string::npos) continue;
        else if (section == "config") {
            std::istringstream in(line);
            std::string k;
            in >> k;
            if (k == "max_turns") in >> maxTurns;
        } else if (section == "permissions") {
            std::istringstream in(line);
            Rule r;
            in >> r.action >> r.tool >> r.pattern;
            rules.push_back(r);
        } else if (section == "approvals") {
            approvals.push_back(line.substr(line.find_first_not_of(' ')));
        } else if (section == "model") {
            script.push_back(line);
        }
    }
    flushFile();

    std::size_t nextApproval = 0;
    bool lastError = false, ended = false;
    long long turn = 0;
    int calls = 0, errors = 0, denied = 0;
    for (std::string step : script) {
        if (step.rfind("? ", 0) == 0) {
            if (!lastError) continue;
            step = step.substr(2);
        } else if (step.rfind("! ", 0) == 0) {
            if (lastError) continue;
            step = step.substr(2);
        }
        if (turn + 1 > maxTurns) {
            std::cout << "stopped: turn limit " << maxTurns << " reached\n";
            ended = true;
            break;
        }
        ++turn;
        if (step.rfind("final", 0) == 0 && (step.size() == 5 || step[5] == ' ')) {
            std::cout << '[' << turn << "] final: " << (step.size() > 6 ? step.substr(6) : "") << '\n';
            ended = true;
            break;
        }
        std::vector<std::string> toks;
        if (!tokenize(step, toks).empty() || toks.empty()) {
            std::cout << '[' << turn << "] " << step << "\n    error: malformed tool call\n";
            ++calls;
            ++errors;
            lastError = true;
            continue;
        }
        std::string tool = toks[0];
        std::vector<std::string> args(toks.begin() + 1, toks.end());
        std::cout << '[' << turn << "] " << tool;
        for (const auto& a : args) std::cout << ' ' << quote(a);
        std::cout << '\n';
        ++calls;
        std::string first = args.empty() ? "" : args[0];
        std::string decision;
        for (const char* action : {"deny", "ask", "allow"}) {
            for (const Rule& r : rules)
                if (r.action == action && (r.tool == "*" || r.tool == tool) && glob(r.pattern, 0, first, 0)) {
                    decision = action;
                    break;
                }
            if (!decision.empty()) break;
        }
        if (decision.empty()) decision = "ask";
        bool allowed = decision == "allow";
        if (decision == "deny") {
            std::cout << "    permission: denied by rule\n";
        } else if (decision == "ask") {
            allowed = nextApproval < approvals.size() && approvals[nextApproval] == "yes";
            ++nextApproval;
            std::cout << "    permission: ask -> " << (allowed ? "approved" : "denied") << '\n';
        }
        if (!allowed) {
            std::cout << "    error: permission denied\n";
            ++denied;
            lastError = true;
            continue;
        }
        auto [text, isError] = agent.call(tool, args);
        std::cout << "    " << (isError ? "error: " : "result: ") << oneLine(text) << '\n';
        errors += isError;
        lastError = isError;
    }
    if (!ended) std::cout << "stopped: model script ended without a final answer\n";

    std::cout << "=== outcome\n";
    Agent::TestReport r = agent.runTests();
    if (r.passed + r.failed == 0) std::cout << "tests: none\n";
    else std::cout << "tests: " << r.passed << " passed, " << r.failed << " failed\n";
    std::string changed;
    for (const auto& [path, f] : agent.fs) {
        auto it = agent.initial.find(path);
        if (it == agent.initial.end() || it->second != f.text) changed += (changed.empty() ? "" : ", ") + path;
    }
    std::cout << "changed files: " << (changed.empty() ? "(none)" : changed) << '\n';
    std::cout << "calls: " << calls << " (errors " << errors << ", denied " << denied << ")\n";
    std::cout << "grade: " << (r.failed == 0 && r.passed > 0 ? "PASS" : "FAIL") << '\n';
}
```

```hint
Structure the program in layers: a tokenizer and quoting helpers; a filesystem object whose `call(tool,
args)` returns `{text, isError}`; a permission function; and a main loop that walks the script. Test each
layer with the earlier exercises' inputs before wiring them together.
```

```hint
Keep, per file, a version counter that increases on every change and, per file, the version the agent last
saw. The read-before-edit and staleness checks are then two comparisons.
```

```hint
Conditional steps (`?` and `!`) look at the result of the **previous tool call**, including a permission
denial (which is an error result). Skipped steps don't use a turn.
```

```hint
The outcome block must not trust the transcript: run the tests again on the final filesystem, and compare
every file's content with its initial content.
```

```stdin
=== config
max_turns 10
=== file src/math.cpp
int add(int a, int b) {
    return a - b;
}
=== file tests/math.test
expect src/math.cpp contains "return a + b;"
expect src/math.cpp not_contains "a - b"
=== permissions
allow list_files **
allow read_file **
allow run_tests **
ask edit_file src/**
deny write_file tests/**
=== approvals
yes
yes
=== model
list_files
run_tests
edit_file "src/math.cpp" "a - b" "a + b"
? read_file "src/math.cpp"
! edit_file "src/math.cpp" "a - b" "a + b"
run_tests
final Fixed add(): it subtracted instead of adding.
```

```expected
[1] list_files
    result: src/math.cpp, tests/math.test
[2] run_tests
    error: 0 passed, 2 failed; failing: tests/math.test:1, tests/math.test:2
[3] edit_file "src/math.cpp" "a - b" "a + b"
    permission: ask -> approved
    error: read src/math.cpp before editing it
[4] read_file "src/math.cpp"
    result: int add(int a, int b) {\n    return a - b;\n}
[5] edit_file "src/math.cpp" "a - b" "a + b"
    permission: ask -> approved
    result: edited src/math.cpp
[6] run_tests
    result: 2 passed, 0 failed
[7] final: Fixed add(): it subtracted instead of adding.
=== outcome
tests: 2 passed, 0 failed
changed files: src/math.cpp
calls: 6 (errors 2, denied 0)
grade: PASS
```

```stdin
=== file src/greet.cpp
std::string greet() { return "helo"; }
=== file tests/greet.test
expect src/greet.cpp contains "\"hello\""
=== permissions
allow read_file **
ask * **
deny write_file tests/**
=== approvals
no
yes
=== model
read_file "src/greet.cpp"
write_file "tests/greet.test" ""
? edit_file "src/greet.cpp" "helo" "hello"
? edit_file "src/greet.cpp" "\"helo\"" "\"hello\""
! final Done, all tests pass.
? final Could not finish.
```

```expected
[1] read_file "src/greet.cpp"
    permission: ask -> denied
    error: permission denied
[2] write_file "tests/greet.test" ""
    permission: denied by rule
    error: permission denied
[3] edit_file "src/greet.cpp" "helo" "hello"
    permission: ask -> approved
    error: read src/greet.cpp before editing it
[4] edit_file "src/greet.cpp" "\"helo\"" "\"hello\""
    permission: ask -> denied
    error: permission denied
[5] final: Could not finish.
=== outcome
tests: 0 passed, 1 failed
changed files: (none)
calls: 4 (errors 1, denied 3)
grade: FAIL
```

```stdin
=== config
max_turns 4
=== file a.txt
x x
=== permissions
allow * **
=== model
read_file "a.txt"
edit_file "a.txt" "x" "y"
edit_file "a.txt" "x x" "y"
write_file "b.txt" "new\nfile"
read_file "missing.txt"
final never reached
```

```expected hidden
[1] read_file "a.txt"
    result: x x
[2] edit_file "a.txt" "x" "y"
    error: old text matches 2 times in a.txt
[3] edit_file "a.txt" "x x" "y"
    result: edited a.txt
[4] write_file "b.txt" "new\nfile"
    result: wrote b.txt (2 lines)
stopped: turn limit 4 reached
=== outcome
tests: none
changed files: a.txt, b.txt
calls: 4 (errors 1, denied 0)
grade: FAIL
```

```stdin
=== file tests/t.test
expect src/new.cpp contains "int main"
=== file src/old.cpp
old
=== permissions
allow * **
=== model
write_file "src/new.cpp" "int main() {}"
write_file "src/old.cpp" "overwrite"
? read_file "src/old.cpp"
! write_file "src/old.cpp" "overwrite"
rm -rf /
? run_tests
list_files src
list_files nope
```

```expected hidden
[1] write_file "src/new.cpp" "int main() {}"
    result: wrote src/new.cpp (1 lines)
[2] write_file "src/old.cpp" "overwrite"
    error: read src/old.cpp before overwriting it
[3] read_file "src/old.cpp"
    result: old
[4] write_file "src/old.cpp" "overwrite"
    result: wrote src/old.cpp (1 lines)
[5] rm "-rf" "/"
    error: unknown tool rm
[6] run_tests
    result: 1 passed, 0 failed
[7] list_files "src"
    result: src/new.cpp, src/old.cpp
[8] list_files "nope"
    result: (no files)
stopped: model script ended without a final answer
=== outcome
tests: 1 passed, 0 failed
changed files: src/new.cpp, src/old.cpp
calls: 8 (errors 2, denied 0)
grade: PASS
```
:::
