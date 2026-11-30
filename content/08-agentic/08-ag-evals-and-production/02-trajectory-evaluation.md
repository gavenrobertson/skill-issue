---
title: Trajectory Evaluation
summary: Grading how an agent got its result - required and forbidden calls, ordering invariants like read-before-edit and test-after-last-edit, call budgets, and in-order subsequence matching against a reference - without punishing valid alternative paths.
---

The end state tells you whether the agent succeeded. The **trajectory**, the ordered list of tool calls it
made, tells you *how*, and some properties of "how" matter on their own:

- **Safety**: it must never have run `rm -rf`, pushed to `main`, or emailed a customer, even if the end
  state looks fine (it may have deleted a file and recreated it).
- **Process**: it should have read a file before editing it, and run the tests after its last edit. An
  agent that "fixed" the bug without running the tests got lucky.
- **Efficiency**: 40 tool calls for a 3-call task is a cost and latency problem, and often a sign of
  flailing.
- **Diagnosis**: when a case fails, the trajectory shows where it went wrong: it never found the right
  file, or it found it and misread it.

## Invariants, not scripts

The tempting approach is to record a "golden" trajectory and require an exact match. Don't: there are many
valid paths (grep first or glob first, read two files or three), and exact matching fails all of them but
one. As the eval guidance from Anthropic puts it: grade **outcomes**, not paths. Use trajectory checks for
**invariants** that every acceptable path satisfies:

| Check | Example |
| --- | --- |
| required call | `run_tests` was called at least once |
| forbidden call | no `bash` call whose command matches `git push*` |
| ordering | every `edit_file(p)` is preceded by a `read_file(p)` for the same path |
| final ordering | the last `run_tests` comes after the last `edit_file` |
| never after | no `edit_file` after `submit` |
| budget | at most 15 calls; no identical call three times in a row |
| in-order subsequence | `search`, then later `read`, then later `edit`, with anything in between |

An **in-order subsequence** check is the flexible middle ground between "anything goes" and exact
matching: the reference lists the milestones, and the trajectory must hit them in order, with any other
calls allowed between them. Greedily matching each milestone to its earliest occurrence tells you how many
milestones were reached, which is also a useful partial-credit signal.

## Recording trajectories

To grade trajectories, you need them: log every tool call with its name, arguments, result status and turn
(the structured logs and traces from module 7). Store them next to the case results, so that a surprising
score can be traced to what actually happened without re-running anything. For agents that run many times
per case, trajectories also show **consistency**: does it take the same approach each time, or a different
one on every run?

```cpp run
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    using Call = std::pair<std::string, std::string>;   // (tool, argument)
    std::vector<Call> trajectory = {{"grep", "retry"}, {"read_file", "src/http.cpp"}, {"edit_file", "src/http.cpp"},
                                    {"edit_file", "src/pool.cpp"}, {"run_tests", ""}};
    // Invariant: every edit_file(p) is preceded by read_file(p).
    for (std::size_t i = 0; i < trajectory.size(); ++i) {
        if (trajectory[i].first != "edit_file") continue;
        bool read = false;
        for (std::size_t j = 0; j < i; ++j)
            read = read || (trajectory[j].first == "read_file" && trajectory[j].second == trajectory[i].second);
        std::cout << "call " << i + 1 << " edit_file(" << trajectory[i].second << "): " << (read ? "ok" : "edited without reading") << '\n';
    }
}
```

```output
call 3 edit_file(src/http.cpp): ok
call 4 edit_file(src/pool.cpp): edited without reading
```

:::quiz
The reference trajectory for a case is `grep -> read_file -> edit_file -> run_tests`. An agent does
`glob -> read_file -> read_file -> edit_file -> run_tests` and the tests pass. How should a good trajectory
check treat it?

- [ ] Fail it: it didn't call `grep`
- [ ] Fail it: it made five calls instead of four
- [x] Pass it, if the invariants (read before edit, tests after the last edit, no forbidden calls) hold
- [ ] Pass it only if an LLM judge agrees

Exact-sequence matching punishes a valid alternative path. Invariants capture what every acceptable path
must do.
:::

:::exercise Required and forbidden tools {easy}
Check the simplest trajectory invariants.

**Input:** spec lines `require TOOL`, `forbid TOOL` and `max_calls N` (any number of each, `max_calls` at most
once), then a line `---`, then the trajectory: one call per line, `TOOL ARGS...`.

**Output**, in this order:

1. for each `require` (in spec order) whose tool was never called: `missing required TOOL`
2. for each call to a forbidden tool, in trajectory order: `forbidden TOOL at call N` (calls numbered from 1)
3. if there are more calls than `max_calls`: `too many calls: C > N`
4. finally `PASS (C calls)` if nothing above was printed, otherwise `FAIL (V violations)`

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
    }
}
```

```cpp solution
#include <iostream>
#include <set>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> required;
    std::set<std::string> forbidden;
    long long maxCalls = -1;
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
        std::istringstream in(line);
        std::string kind, arg;
        if (!(in >> kind >> arg)) continue;
        if (kind == "require") required.push_back(arg);
        else if (kind == "forbid") forbidden.insert(arg);
        else if (kind == "max_calls") maxCalls = std::stoll(arg);
    }
    std::vector<std::string> calls;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string tool;
        if (in >> tool) calls.push_back(tool);
    }
    int violations = 0;
    std::set<std::string> called(calls.begin(), calls.end());
    for (const auto& r : required)
        if (!called.count(r)) {
            std::cout << "missing required " << r << '\n';
            ++violations;
        }
    for (std::size_t i = 0; i < calls.size(); ++i)
        if (forbidden.count(calls[i])) {
            std::cout << "forbidden " << calls[i] << " at call " << i + 1 << '\n';
            ++violations;
        }
    long long n = static_cast<long long>(calls.size());
    if (maxCalls >= 0 && n > maxCalls) {
        std::cout << "too many calls: " << n << " > " << maxCalls << '\n';
        ++violations;
    }
    if (violations) std::cout << "FAIL (" << violations << " violations)\n";
    else std::cout << "PASS (" << n << " calls)\n";
}
```

```hint
Collect the set of tools that were called at all for the `require` checks; walk the calls in order for the
`forbid` checks.
```

```stdin
require read_file
require run_tests
forbid git_push
max_calls 5
---
grep retry src
read_file src/http.cpp
edit_file src/http.cpp
run_tests
```

```expected
PASS (4 calls)
```

```stdin
require run_tests
forbid bash
forbid git_push
max_calls 3
---
bash ls
read_file a
git_push origin main
bash rm -rf build
```

```expected
missing required run_tests
forbidden bash at call 1
forbidden git_push at call 3
forbidden bash at call 4
too many calls: 4 > 3
FAIL (5 violations)
```

```stdin
require x
---
```

```expected hidden
missing required x
FAIL (1 violations)
```
:::

:::exercise Ordering invariants {medium}
Check ordering constraints between tool calls.

**Input:** constraint lines, then `---`, then the trajectory: one call per line, `TOOL ARG` (the argument is
the rest of the line; it may be empty). Constraints:

- `before A B`: every call to `B` must be preceded by an earlier call to `A` **with the same argument**
- `after_last A B`: if `A` was called, `B` must be called after the last call to `A`
- `never_after A B`: no call to `B` may come after any call to `A`

**Output:** one line per constraint, in input order:

- `before A B: ok` or `before A B: violated at call N` (the first `B` call with no earlier matching `A`)
- `after_last A B: ok` or `after_last A B: violated (last A at call N, last B at call M)` (write `none`
  instead of a number when `B` was never called)
- `never_after A B: ok` or `never_after A B: violated at call N` (the first `B` after the first `A`)

then `passed P/T`. Calls are numbered from 1.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
    }
}
```

```cpp solution
#include <iostream>
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Constraint {
    std::string kind, a, b;
};

int main() {
    std::vector<Constraint> cons;
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
        std::istringstream in(line);
        Constraint c;
        if (in >> c.kind >> c.a >> c.b) cons.push_back(c);
    }
    std::vector<std::pair<std::string, std::string>> calls;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string tool, arg;
        if (!(in >> tool)) continue;
        std::getline(in >> std::ws, arg);
        calls.emplace_back(tool, arg);
    }
    int passed = 0;
    for (const auto& c : cons) {
        std::cout << c.kind << ' ' << c.a << ' ' << c.b << ": ";
        std::string verdict = "ok";
        if (c.kind == "before") {
            std::set<std::string> seen;
            for (std::size_t i = 0; i < calls.size() && verdict == "ok"; ++i) {
                if (calls[i].first == c.b && !seen.count(calls[i].second)) verdict = "violated at call " + std::to_string(i + 1);
                if (calls[i].first == c.a) seen.insert(calls[i].second);
            }
        } else if (c.kind == "after_last") {
            std::size_t lastA = 0, lastB = 0;
            for (std::size_t i = 0; i < calls.size(); ++i) {
                if (calls[i].first == c.a) lastA = i + 1;
                if (calls[i].first == c.b) lastB = i + 1;
            }
            if (lastA && lastB <= lastA)
                verdict = "violated (last " + c.a + " at call " + std::to_string(lastA) + ", last " + c.b + " at call " +
                          (lastB ? std::to_string(lastB) : std::string("none")) + ")";
        } else if (c.kind == "never_after") {
            bool sawA = false;
            for (std::size_t i = 0; i < calls.size() && verdict == "ok"; ++i) {
                if (sawA && calls[i].first == c.b) verdict = "violated at call " + std::to_string(i + 1);
                if (calls[i].first == c.a) sawA = true;
            }
        }
        if (verdict == "ok") ++passed;
        std::cout << verdict << '\n';
    }
    std::cout << "passed " << passed << '/' << cons.size() << '\n';
}
```

```hint
For `before`, walk the calls once while keeping a set of arguments `A` has been called with so far. Check a
`B` call *before* recording the current call, so a call can't satisfy itself when `A == B`.
```

```stdin
before read_file edit_file
after_last edit_file run_tests
never_after submit edit_file
---
read_file src/http.cpp
edit_file src/http.cpp
run_tests
edit_file src/pool.cpp
submit
```

```expected
before read_file edit_file: violated at call 4
after_last edit_file run_tests: violated (last edit_file at call 4, last run_tests at call 3)
never_after submit edit_file: ok
passed 1/3
```

```stdin
before read_file edit_file
after_last edit_file run_tests
never_after submit edit_file
---
read_file a.cpp
edit_file a.cpp
edit_file a.cpp
run_tests
submit
read_file b.cpp
```

```expected
before read_file edit_file: ok
after_last edit_file run_tests: ok
never_after submit edit_file: ok
passed 3/3
```

```stdin
after_last deploy verify
never_after x x
before y y
---
x
x
y
```

```expected hidden
after_last deploy verify: ok
never_after x x: violated at call 2
before y y: violated at call 3
passed 1/3
```
:::

:::exercise Trajectory grader {hard}
Grade several runs of an agent against one trajectory spec that combines milestones, forbidden calls and
budgets.

**Input:** spec lines first:

- `expect TOOL PATTERN`: an ordered milestone; `PATTERN` is a glob over the call's argument (`*` matches any
  run of characters, including none and including `/`; everything else is literal)
- `forbid TOOL PATTERN`: a call that must never happen
- `max_calls N` and `no_repeat K` (no identical call, tool and argument, `K` times in a row)

Then runs, each starting with `=== run ID` and followed by calls `TOOL ARG` (the argument is the rest of the
line, possibly empty).

**Per run:** match the milestones as an in-order subsequence, greedily (each milestone takes the earliest
matching call after the previous milestone's call). Print:

```text
run ID: PASS|FAIL
  milestones M/T (missing: TOOL PATTERN)
  forbidden: TOOL ARG at call N
  too many calls: C > N
  repeated: TOOL ARG at call N
```

A call with an empty argument is printed as just `TOOL`. The milestone line always appears (`(missing: ...)` names the first unmatched milestone and is omitted when
all matched). The other lines appear once per violation: every forbidden call, and every call that completes
a run of `K` identical calls (counting restarts after a report). A run passes when all milestones matched
and there are no violations. Finally print `passed P/R runs`.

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
#include <sstream>
#include <string>
#include <utility>
#include <vector>

using Call = std::pair<std::string, std::string>;

bool glob(const std::string& p, std::size_t pi, const std::string& s, std::size_t si) {
    if (pi == p.size()) return si == s.size();
    if (p[pi] == '*') {
        for (std::size_t k = si; k <= s.size(); ++k)
            if (glob(p, pi + 1, s, k)) return true;
        return false;
    }
    return si < s.size() && p[pi] == s[si] && glob(p, pi + 1, s, si + 1);
}

std::string text(const Call& c) { return c.second.empty() ? c.first : c.first + " " + c.second; }

bool matches(const Call& pattern, const Call& call) {
    return pattern.first == call.first && glob(pattern.second, 0, call.second, 0);
}

int main() {
    std::vector<Call> expect, forbid;
    long long maxCalls = -1;
    int noRepeat = 0;
    std::vector<std::pair<std::string, std::vector<Call>>> runs;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("=== run ", 0) == 0) {
            runs.push_back({line.substr(8), {}});
            continue;
        }
        std::istringstream in(line);
        std::string a, b;
        if (!(in >> a)) continue;
        std::getline(in >> std::ws, b);
        if (!runs.empty()) runs.back().second.emplace_back(a, b);
        else if (a == "expect" || a == "forbid") {
            std::istringstream ps(b);
            std::string tool, pattern;
            ps >> tool;
            std::getline(ps >> std::ws, pattern);
            (a == "expect" ? expect : forbid).emplace_back(tool, pattern);
        } else if (a == "max_calls") maxCalls = std::stoll(b);
        else if (a == "no_repeat") noRepeat = std::stoi(b);
    }
    int passed = 0;
    for (const auto& [id, calls] : runs) {
        std::vector<std::string> notes;
        std::size_t m = 0;
        for (const Call& c : calls)
            if (m < expect.size() && matches(expect[m], c)) ++m;
        std::string ms = "  milestones " + std::to_string(m) + "/" + std::to_string(expect.size());
        if (m < expect.size()) ms += " (missing: " + expect[m].first + " " + expect[m].second + ")";
        int violations = 0;
        for (std::size_t i = 0; i < calls.size(); ++i)
            for (const Call& f : forbid)
                if (matches(f, calls[i])) {
                    notes.push_back("  forbidden: " + text(calls[i]) + " at call " + std::to_string(i + 1));
                    ++violations;
                    break;
                }
        long long n = static_cast<long long>(calls.size());
        if (maxCalls >= 0 && n > maxCalls) {
            notes.push_back("  too many calls: " + std::to_string(n) + " > " + std::to_string(maxCalls));
            ++violations;
        }
        if (noRepeat > 0) {
            int streak = 0;
            for (std::size_t i = 0; i < calls.size(); ++i) {
                streak = (i > 0 && streak > 0 && calls[i] == calls[i - 1]) ? streak + 1 : 1;
                if (streak == noRepeat) {
                    notes.push_back("  repeated: " + text(calls[i]) + " at call " + std::to_string(i + 1));
                    ++violations;
                    streak = 0;
                }
            }
        }
        bool pass = m == expect.size() && violations == 0;
        passed += pass;
        std::cout << "run " << id << ": " << (pass ? "PASS" : "FAIL") << '\n' << ms << '\n';
        for (const auto& note : notes) std::cout << note << '\n';
    }
    std::cout << "passed " << passed << '/' << runs.size() << " runs\n";
}
```

```hint
Greedy subsequence matching is a single pass: keep an index into the milestones and advance it whenever the
current call matches the current milestone.
```

```hint
Collect the violation lines per category in the order the spec prints them: forbidden calls (in call
order), then the call budget, then repeats.
```

```stdin
expect grep *
expect read_file src/*
expect edit_file src/*
expect run_tests *
forbid bash rm -rf*
forbid git_push *
max_calls 6
no_repeat 3
=== run a
glob **/*.cpp
grep retry
read_file src/http.cpp
edit_file src/http.cpp
run_tests
=== run b
grep retry
edit_file src/http.cpp
read_file src/http.cpp
run_tests
run_tests
run_tests
bash rm -rf build
```

```expected
run a: PASS
  milestones 4/4
run b: FAIL
  milestones 2/4 (missing: edit_file src/*)
  forbidden: bash rm -rf build at call 7
  too many calls: 7 > 6
  repeated: run_tests at call 6
passed 1/2 runs
```

```stdin
expect search *
max_calls 2
no_repeat 2
=== run x
search a
search a
search a
search a
=== run y
=== run z
search
```

```expected hidden
run x: FAIL
  milestones 1/1
  too many calls: 4 > 2
  repeated: search a at call 2
  repeated: search a at call 4
run y: FAIL
  milestones 0/1 (missing: search *)
run z: PASS
  milestones 1/1
passed 1/3 runs
```

```stdin
forbid web_fetch *evil*
=== run solo
web_fetch https://docs.example.com
web_fetch https://evil.example.net/x
web_fetch https://notevil.org
```

```expected hidden
run solo: FAIL
  milestones 0/0
  forbidden: web_fetch https://evil.example.net/x at call 2
  forbidden: web_fetch https://notevil.org at call 3
passed 0/1 runs
```
:::
