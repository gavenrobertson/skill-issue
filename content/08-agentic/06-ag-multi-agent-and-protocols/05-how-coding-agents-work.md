---
title: How Coding Agents Work
summary: Inside a coding agent such as Claude Code - the read/search/edit/run tool set, the gather-act-verify loop, permission modes and rules, hooks, subagents, skills, project memory files, and the Claude Agent SDK as the same harness in library form.
---

A coding agent is the agent loop from module 3 with a carefully designed tool set, a permission system,
and a lot of context engineering. Claude Code is a good concrete example because the same design is
available to you as a library (the Claude Agent SDK). Everything here is current as of writing, and these
products move fast; the reference is [code.claude.com/docs](https://code.claude.com/docs).

## The tool set

| Tool (Claude Code name) | What it does | Why it's a dedicated tool |
| --- | --- | --- |
| `Read` | read a file (with line numbers, optionally a range) | the harness records *what* was read and *when* |
| `Write` | create or overwrite a file | can require a prior `Read` of an existing file |
| `Edit` | replace an exact string in a file | uniqueness and staleness checks (below) |
| `Glob` | find files by pattern (`src/**/*.ts`) | fast, read-only, safe to run in parallel |
| `Grep` | regex search across files | same |
| `Bash` | run a shell command | the escape hatch: tests, builds, git |
| `WebFetch`, `WebSearch` | read a URL, search the web | can be restricted by domain |
| a delegation tool | start a subagent with its own context | context isolation (module 5) |
| a todo tool | keep a visible task list | keeps long tasks on track |

Why not just give the model `Bash` and let it `cat`, `sed` and `grep`? Because a dedicated tool gives the
harness **typed arguments it can check, gate and render**. The `Edit` tool is the best example of the checks
this enables:

- **Exact match, unique.** `old_string` must appear exactly once in the file (or the call must ask to replace
  all occurrences). If it appears twice, the edit is rejected and the model must include more surrounding
  context. A regex-based `sed` would silently change the wrong line.
- **Read before edit, and no stale edits.** The harness remembers when the model last read each file. If the
  file changed on disk since then (the user edited it, a formatter ran), the edit is rejected: the model's
  idea of the file is out of date and it must read it again.

## The loop: gather context, act, verify

A good coding agent works like a careful engineer:

1. **Gather context**: `Glob` and `Grep` to find the relevant code, `Read` to understand it.
2. **Act**: `Edit` or `Write` the change.
3. **Verify**: run the tests, the type checker, the linter with `Bash`; read the failures; go back to 1.

The verification step is what separates agents that work from agents that sound confident. If the agent
can't run tests, it can't tell whether it succeeded, and neither can you.

## Context engineering: memory files, skills, compaction

- **Project memory files.** Claude Code reads `CLAUDE.md` files at startup: one in your home directory
  (`~/.claude/CLAUDE.md`, personal preferences) and ones in the project (committed, shared with the team),
  and it picks up `CLAUDE.md` files in subdirectories as it works there. Put the build and test commands,
  conventions and gotchas there: things the agent would otherwise rediscover every session. A memory file
  can import another with a line like `@docs/testing.md`, and imports can nest a few levels deep.
- **Skills.** A skill is a folder with a `SKILL.md` whose frontmatter has a `name` and a `description`. Only
  the descriptions sit in context; the full instructions (and any scripts next to them) are loaded when the
  task calls for them. That is **progressive disclosure**: many capabilities, small fixed context.
- **Compaction.** When a session approaches the context limit, the conversation is summarised so work can
  continue (Claude Code does it automatically and with `/compact`).

## Permissions

Every tool call passes a permission check before it runs. Claude Code has **permission modes**, including:

- `default`: ask the first time each kind of action is used
- `acceptEdits`: file edits are accepted automatically; other actions still ask
- `plan`: read-only exploration; the agent proposes a plan and makes no changes until you approve
- `bypassPermissions`: no prompts at all (only for isolated, disposable environments)

and newer modes appear over time. On top of the mode, **rules** in `settings.json` allow, ask or deny
specific actions:

```json
{
  "permissions": {
    "allow": ["Bash(npm run test:*)", "Read(./src/**)", "WebFetch(domain:docs.example.com)"],
    "ask":   ["Bash(git push:*)"],
    "deny":  ["Read(./.env)", "Read(./secrets/**)", "Bash(curl:*)"]
  }
}
```

A rule names a tool and optionally a specifier: a command prefix for `Bash`, a path pattern for file
tools, a domain for `WebFetch`. **Deny rules win over ask rules, which win over allow rules**, so a broad
allow can't accidentally override a specific deny. Module 7 builds a full permission engine.

## Hooks

**Hooks** are your own commands that the harness runs at fixed points in the loop, configured in
`settings.json`. Events include `PreToolUse` (before a tool runs, and able to block it), `PostToolUse`
(after it ran, e.g. run a formatter), `UserPromptSubmit`, `Stop`, `SubagentStop`, `SessionStart` and
`PreCompact`. A hook has a **matcher** that selects tools (such as `Bash` or `Edit|Write`) and receives the
event as JSON on stdin:

```json
{
  "hooks": {
    "PreToolUse": [
      {"matcher": "Bash", "hooks": [{"type": "command", "command": "./.claude/hooks/check-bash.sh"}]}
    ]
  }
}
```

```bash
#!/bin/bash
# check-bash.sh: block force pushes. Exit code 2 blocks the call; stderr is shown to Claude.
cmd=$(jq -r '.tool_input.command')
if [[ "$cmd" == *"push --force"* ]]; then
  echo "Force pushes are not allowed; push to a branch instead." >&2
  exit 2
fi
exit 0
```

Exit code 0 lets the call proceed, exit code 2 blocks it and feeds stderr back to the model, and a hook can
also print JSON with a structured decision. Hooks are **deterministic**: unlike an instruction in
`CLAUDE.md`, which the model may or may not follow, a hook always runs.

## Subagents

Custom subagents live in `.claude/agents/<name>.md`: frontmatter with a `name`, a `description` (when the
main agent should delegate to it) and optionally a restricted `tools` list, followed by the subagent's system
prompt. A read-only `code-reviewer` with only `Read`, `Grep` and `Glob` is the classic example: it gets a
fresh context, and it cannot edit anything even if it wanted to.

## Three ways to build on Claude

The Claude Agent SDK packages Claude Code's harness (its built-in tools, permission system, hooks,
subagents, MCP support and session handling) as a library for Python (`claude-agent-sdk`) and TypeScript
(`@anthropic-ai/claude-agent-sdk`):

```python
import asyncio
from claude_agent_sdk import query, ClaudeAgentOptions

async def main():
    options = ClaudeAgentOptions(
        allowed_tools=["Read", "Grep", "Glob"],      # a read-only reviewer
        permission_mode="default",
        system_prompt="You review C++ for concurrency bugs. Report file:line findings.",
    )
    async for message in query(prompt="Review src/pool.cpp", options=options):
        print(message)

asyncio.run(main())
```

It is one of three distinct options, and it's worth knowing which is which:

| | Claude API + SDK tool runner | Claude Agent SDK | Claude Managed Agents |
| --- | --- | --- | --- |
| Who runs the loop | the SDK, in your process | the Claude Code harness, in your process | Anthropic's infrastructure |
| Built-in tools | none: you define and execute every tool | Read, Edit, Bash, Grep, ... out of the box | a prebuilt toolset, run in a hosted container |
| Where tools execute | your code | your machine or container | the session's container (or your own sandbox) |
| Good for | custom tools in your app | coding/ops agents that work on files and shells | long-running hosted agents with versioned configs |

:::quiz
You want to guarantee that the agent **never** runs `git push --force`, no matter what the conversation
says. Which mechanism fits best?

- [ ] A sentence in `CLAUDE.md` asking it not to
- [ ] Putting the request in the system prompt in capital letters
- [x] A `PreToolUse` hook (or a deny rule) that blocks the command
- [ ] Running in `acceptEdits` mode

Instructions are followed most of the time; hooks and deny rules are enforced by the harness every time.
:::

:::quiz
An `Edit` call fails with "file was modified since it was last read". What is the right next step for the
agent?

- [ ] Retry the same edit until it succeeds
- [ ] Use `Bash` with `sed` to force the change
- [x] `Read` the file again and redo the edit against its current contents
- [ ] Overwrite the whole file with `Write` from memory

The file changed under the agent (a user edit, a formatter). Its old view is stale; forcing the edit or
rewriting from memory would discard someone else's change.
:::

:::exercise PreToolUse hook decisions {easy}
Simulate a list of `PreToolUse` hooks that can block tool calls.

**Input:** lines `hook MATCHER SUBSTRING` and `call TOOL INPUT...` in any order (a hook applies to the calls
after it). `MATCHER` is `*` (every tool) or one or more exact tool names separated by `|`, e.g. `Edit|Write`.
The call's input is the rest of the line after the tool name, with single spaces.

**Output:** for each call, run the hooks defined so far in order. The first hook whose matcher matches the
tool and whose `SUBSTRING` occurs in the input blocks the call: print
`TOOL: blocked by hook N (exit 2): input contains "SUBSTRING"`, where `N` is the hook's position counting
from 1. If no hook blocks it, print `TOOL: allowed (K hooks ran)`, where `K` is the number of hooks whose
matcher matched the tool.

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
#include <vector>

struct Hook {
    std::vector<std::string> tools;   // empty = "*"
    std::string needle;
};

bool matches(const Hook& h, const std::string& tool) {
    if (h.tools.empty()) return true;
    for (const auto& t : h.tools)
        if (t == tool) return true;
    return false;
}

int main() {
    std::vector<Hook> hooks;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "hook") {
            std::string matcher;
            Hook h;
            in >> matcher >> h.needle;
            if (matcher != "*") {
                std::stringstream ms(matcher);
                for (std::string t; std::getline(ms, t, '|');) h.tools.push_back(t);
            }
            hooks.push_back(h);
        } else if (kind == "call") {
            std::string tool, input, w;
            in >> tool;
            while (in >> w) input += (input.empty() ? "" : " ") + w;
            int ran = 0;
            bool blocked = false;
            for (std::size_t i = 0; i < hooks.size() && !blocked; ++i) {
                if (!matches(hooks[i], tool)) continue;
                ++ran;
                if (input.find(hooks[i].needle) != std::string::npos) {
                    std::cout << tool << ": blocked by hook " << i + 1 << " (exit 2): input contains \"" << hooks[i].needle << "\"\n";
                    blocked = true;
                }
            }
            if (!blocked) std::cout << tool << ": allowed (" << ran << " hooks ran)\n";
        }
    }
}
```

```hint
Split the matcher on `|` with `std::getline(stream, part, '|')`, and treat `*` as "matches everything".
```

```stdin
hook Bash --force
hook Edit|Write .env
call Bash git push --force origin main
call Bash git push origin feature
call Write .env.local API_KEY=1
call Read .env
hook * rm
call Read notes about rm
```

```expected
Bash: blocked by hook 1 (exit 2): input contains "--force"
Bash: allowed (1 hooks ran)
Write: blocked by hook 2 (exit 2): input contains ".env"
Read: allowed (0 hooks ran)
Read: blocked by hook 3 (exit 2): input contains "rm"
```

```stdin
call Bash ls
hook Bash|Bash ls
call Bash ls -la
call Edit ls
```

```expected hidden
Bash: allowed (0 hooks ran)
Bash: blocked by hook 1 (exit 2): input contains "ls"
Edit: allowed (0 hooks ran)
```
:::

:::exercise Edit tool with a staleness check {medium}
Implement the file tools of a coding agent over an in-memory filesystem, including the read-before-edit and
staleness rules. Every file's content is a single line of text.

**Input:** one command per line (`TEXT` is the rest of the line with single spaces; `OLD` and `NEW` are single
non-empty tokens):

- `external PATH TEXT`: someone other than the agent creates or changes the file
- `read PATH`: print `read PATH: TEXT`, or `read PATH: error: file not found`. Remember that the agent
  has seen this version.
- `write PATH TEXT`: the agent writes the file. If the file exists and the agent has not seen its current
  version: `write PATH: error: read the file before overwriting it`. Otherwise write it and print
  `write PATH: ok`.
- `edit PATH OLD NEW`: replace the single occurrence of `OLD`
- `edit_all PATH OLD NEW`: replace every non-overlapping occurrence of `OLD`, left to right

For `edit` and `edit_all`, check in this order and print the first failure:

1. `PATH: error: file not found`
2. `PATH: error: file has not been read yet` (the agent never read or wrote it)
3. `PATH: error: file was modified since it was last read`
4. zero occurrences: `PATH: error: OLD not found`
5. for `edit` only, more than one: `PATH: error: OLD matches N times; add context or use edit_all`

each prefixed with the command name and a space (e.g. `edit a.txt: error: file not found`). On success print
`edit PATH: TEXT` or `edit_all PATH: N replacements: TEXT` with the new content. After a successful `write`,
`edit` or `edit_all`, the agent has seen the new version.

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

struct File {
    std::string text;
    int version = 0;
};

std::size_t countOf(const std::string& text, const std::string& old) {
    std::size_t n = 0;
    for (std::size_t p = text.find(old); p != std::string::npos; p = text.find(old, p + old.size())) ++n;
    return n;
}

std::string replaceAll(std::string text, const std::string& old, const std::string& rep) {
    std::string out;
    std::size_t pos = 0;
    for (std::size_t p = text.find(old); p != std::string::npos; p = text.find(old, pos)) {
        out += text.substr(pos, p - pos) + rep;
        pos = p + old.size();
    }
    return out + text.substr(pos);
}

int main() {
    std::map<std::string, File> fs;
    std::map<std::string, int> seen;   // path -> version the agent last saw
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, path;
        if (!(in >> cmd >> path)) continue;
        auto rest = [&in]() {
            std::string text, w;
            while (in >> w) text += (text.empty() ? "" : " ") + w;
            return text;
        };
        auto it = fs.find(path);
        if (cmd == "external") {
            File& f = fs[path];
            f.text = rest();
            ++f.version;
        } else if (cmd == "read") {
            if (it == fs.end()) {
                std::cout << "read " << path << ": error: file not found\n";
                continue;
            }
            seen[path] = it->second.version;
            std::cout << "read " << path << ": " << it->second.text << '\n';
        } else if (cmd == "write") {
            if (it != fs.end() && (!seen.count(path) || seen[path] != it->second.version)) {
                std::cout << "write " << path << ": error: read the file before overwriting it\n";
                continue;
            }
            File& f = fs[path];
            f.text = rest();
            seen[path] = ++f.version;
            std::cout << "write " << path << ": ok\n";
        } else if (cmd == "edit" || cmd == "edit_all") {
            std::string old, rep;
            in >> old >> rep;
            std::string prefix = cmd + " " + path + ": ";
            if (it == fs.end()) { std::cout << prefix << "error: file not found\n"; continue; }
            File& f = it->second;
            if (!seen.count(path)) { std::cout << prefix << "error: file has not been read yet\n"; continue; }
            if (seen[path] != f.version) { std::cout << prefix << "error: file was modified since it was last read\n"; continue; }
            std::size_t n = countOf(f.text, old);
            if (n == 0) { std::cout << prefix << "error: " << old << " not found\n"; continue; }
            if (cmd == "edit" && n > 1) {
                std::cout << prefix << "error: " << old << " matches " << n << " times; add context or use edit_all\n";
                continue;
            }
            f.text = replaceAll(f.text, old, rep);
            seen[path] = ++f.version;
            std::cout << prefix;
            if (cmd == "edit_all") std::cout << n << " replacements: ";
            std::cout << f.text << '\n';
        }
    }
}
```

```hint
Give every file a version number that increases on every change, and keep a separate map of "version the
agent last saw". "Not read yet" is a missing entry; "modified since" is a different version.
```

```hint
Count non-overlapping occurrences by restarting `find` at `p + old.size()`, not at `p + 1`.
```

```stdin
external src/a.cpp int retries = 3; // TODO retries
edit src/a.cpp 3 5
read src/a.cpp
edit src/a.cpp retries attempts
edit_all src/a.cpp retries attempts
external src/a.cpp int attempts = 9;
edit src/a.cpp 9 4
read src/a.cpp
edit src/a.cpp 9 4
edit src/a.cpp missing x
```

```expected
edit src/a.cpp: error: file has not been read yet
read src/a.cpp: int retries = 3; // TODO retries
edit src/a.cpp: error: retries matches 2 times; add context or use edit_all
edit_all src/a.cpp: 2 replacements: int attempts = 3; // TODO attempts
edit src/a.cpp: error: file was modified since it was last read
read src/a.cpp: int attempts = 9;
edit src/a.cpp: int attempts = 4;
edit src/a.cpp: error: missing not found
```

```stdin
read nope.txt
edit nope.txt a b
write new.txt hello world
edit new.txt world there
external new.txt changed by user
write new.txt overwrite attempt
read new.txt
write new.txt overwrite ok
edit_all new.txt aa b
external w.txt aaaa
read w.txt
edit_all w.txt aa b
```

```expected hidden
read nope.txt: error: file not found
edit nope.txt: error: file not found
write new.txt: ok
edit new.txt: hello there
write new.txt: error: read the file before overwriting it
read new.txt: changed by user
write new.txt: ok
edit_all new.txt: error: aa not found
read w.txt: aaaa
edit_all w.txt: 2 replacements: bb
```
:::

:::exercise Load project memory with imports {medium}
Expand a project memory file and its `@` imports, the way a coding agent assembles its `CLAUDE.md` context.

**Input:** files, each starting with a line `=== PATH` followed by its content lines, and a final line
`>>> load PATH`.

**Expansion:** output the loaded file's lines in order. A line whose text, after trimming spaces, starts with
`@` and contains no space is an **import** of the path after the `@`; replace it by the expansion of that
file. The loaded file is at depth 0, and a file imported from depth `d` is at depth `d + 1`.

- if the imported file does not exist: output `[missing @PATH]`
- if it is already being expanded (it is the current file or one of the files that imported it):
  `[skipped @PATH: cycle]`
- if its depth would exceed 5: `[skipped @PATH: max depth 5]`

Check in that order. A file may be imported several times if that is not a cycle. If the loaded file itself
does not exist, output `[missing @PATH]`.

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
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

std::map<std::string, std::vector<std::string>> files;
std::vector<std::string> stack;

std::string trim(const std::string& s) {
    auto b = s.find_first_not_of(' ');
    if (b == std::string::npos) return "";
    auto e = s.find_last_not_of(' ');
    return s.substr(b, e - b + 1);
}

void expand(const std::string& path, int depth) {
    stack.push_back(path);
    for (const std::string& line : files[path]) {
        std::string t = trim(line);
        if (t.size() < 2 || t[0] != '@' || t.find(' ') != std::string::npos) {
            std::cout << line << '\n';
            continue;
        }
        std::string target = t.substr(1);
        if (!files.count(target)) std::cout << "[missing @" << target << "]\n";
        else if (std::find(stack.begin(), stack.end(), target) != stack.end()) std::cout << "[skipped @" << target << ": cycle]\n";
        else if (depth + 1 > 5) std::cout << "[skipped @" << target << ": max depth 5]\n";
        else expand(target, depth + 1);
    }
    stack.pop_back();
}

int main() {
    std::string line, current, root;
    while (std::getline(std::cin, line)) {
        if (line.rfind("=== ", 0) == 0) {
            current = line.substr(4);
            files[current];
        } else if (line.rfind(">>> load ", 0) == 0) {
            root = line.substr(9);
        } else if (!current.empty()) {
            files[current].push_back(line);
        }
    }
    if (!files.count(root)) std::cout << "[missing @" << root << "]\n";
    else expand(root, 0);
}
```

```hint
Recursion is the natural fit: `expand(path, depth)` prints lines and calls itself for imports. Keep a stack
of the files currently being expanded to detect cycles.
```

```hint
Pop the file off the stack when its expansion finishes, so importing the same file twice from different
places is not mistaken for a cycle.
```

```stdin
=== CLAUDE.md
# Project notes
Build with: cmake --build build
@docs/testing.md
@docs/style.md
=== docs/testing.md
Run tests: ctest --test-dir build
@CLAUDE.md
=== docs/style.md
Use std:: explicitly.
  @docs/naming.md
>>> load CLAUDE.md
```

```expected
# Project notes
Build with: cmake --build build
Run tests: ctest --test-dir build
[skipped @CLAUDE.md: cycle]
Use std:: explicitly.
[missing @docs/naming.md]
```

```stdin
=== a
A
@b
@b
=== b
B
>>> load a
```

```expected
A
B
B
```

```stdin
=== d0
zero
@d1
=== d1
one
@d2
=== d2
two
@d3
=== d3
three
@d4
=== d4
four
@d5
=== d5
five
@d6
=== d6
six
not @an import
>>> load d0
```

```expected hidden
zero
one
two
three
four
five
[skipped @d6: max depth 5]
```

```stdin
=== x
x
>>> load y
```

```expected hidden
[missing @y]
```
:::
