---
title: Memory Beyond the Context Window
summary: The kinds of memory an agent can have (scratchpad, episodic, long-term files), how Claude's file-based memory tool works, what to write and when, and the security problems persistent memory creates.
---

The context window is an agent's working memory: large, but wiped at the end of every session, and
expensive to keep full. Anything that should outlive a session, or that is too big to carry around,
needs memory **outside** the window, which the agent reads from and writes to through tools.

## Kinds of memory

| Kind | Lives in | Example |
| --- | --- | --- |
| **Working memory / scratchpad** | the context itself | a plan or to-do list the agent writes and updates as it goes |
| **Episodic** | a log or database | "On Nov 12 the deploy failed because the migration timed out" |
| **Semantic (long-term facts)** | files, key-value store, vector index | "The user prefers metric units"; "The API base URL is ..." |
| **Procedural** | instruction files | how this team writes release notes (skills are one form of this) |

A scratchpad is the cheapest and often enough: asking the agent to keep a short running summary of
progress in its own turns makes long tasks noticeably more coherent. Episodic and semantic memory need
storage and a retrieval step, and that retrieval is the same problem as RAG (the next two lessons).

## File-based memory

A simple, robust pattern is a **directory of text files** the agent manages itself. Claude's **memory
tool** is exactly that: an Anthropic-defined, client-executed tool. The model was trained to use it,
your code implements the storage. Claude reads and writes files under `/memories` with commands such as:

| Command | Effect |
| --- | --- |
| `view` | show a directory listing or a file's contents (optionally a line range) |
| `create` | create or overwrite a file |
| `str_replace` | replace one exact occurrence of a string in a file |
| `insert` | insert text at a line number |
| `delete` | delete a file or directory |
| `rename` | rename or move a file or directory |

Because the agent sees an index (the directory listing) and opens only the files it needs, memory costs
context only when it's used: the same **progressive disclosure** idea behind skills and tool search. On
hosted agents, Claude Managed Agents offer managed **memory stores** with the same goal.

## What to remember, and when

- **Write** when the agent learns something durable: a user preference, a decision and its reason, a
  fact that was expensive to discover. Don't log everything: memory is only useful if it's small enough
  to scan.
- **Read** at the start of a task (check for relevant notes) and before decisions that depend on history.
- **Update** instead of appending contradictions. Stale memory is worse than none: include dates, and
  prefer replacing a fact over stacking versions of it.

## Security

Persistent memory turns one-off mistakes into permanent ones:

- **Never store secrets** (API keys, passwords, tokens) in memory files, and be careful with personal
  data; data-protection rules apply to what you persist.
- **Isolate users.** In a multi-user system, give each user their own memory directory and enforce it in
  your tool handlers. The reference implementations have no access control of their own.
- **Treat paths as untrusted.** A memory path like `/memories/../../etc/passwd` must be rejected:
  normalize it and check that it stays inside the memory root.
- **Memory poisoning.** If an agent reads untrusted content (a web page, an email) and writes "notes"
  based on it, an injected instruction can persist into every future session. Be deliberate about what
  is allowed into long-term memory.

:::quiz
An agent should remember that a user prefers answers in German across sessions. Where does this belong?

- [ ] In the system prompt, edited every time a preference changes
- [ ] In the scratchpad of the current conversation
- [x] In long-term memory (for example a memory file), read at the start of later sessions
- [ ] Nowhere: the model will remember it

The context window is wiped between sessions, and editing the system prompt per user breaks caching.
Durable facts belong in long-term memory.
:::

:::quiz
Which of these should a memory tool handler refuse? Select all that apply.

- [x] `create /memories/../config/settings.json`
- [x] Writing the user's API key into `/memories/credentials.md`
- [ ] `view /memories`
- [x] `delete /etc/hosts`

Paths must stay inside the memory root, and secrets must never be persisted. Viewing the memory root is
the normal way for the agent to see what it has.
:::

:::exercise Scratchpad notes {easy}
Implement a tiny key-value scratchpad an agent could use to keep notes during a session.

**Input:** commands, one per line:

| Command | Output |
| --- | --- |
| `note KEY TEXT` | `saved KEY` (overwrites an existing note) |
| `get KEY` | the note's text, or `no note KEY` |
| `forget KEY` | `forgot KEY`, or `no note KEY` |
| `list` | the keys in alphabetical order, separated by spaces, or `(empty)` |

`TEXT` is the rest of the line and may contain spaces.

```cpp starter
#include <iostream>
#include <map>
#include <sstream>
#include <string>

int main() {
    std::map<std::string, std::string> notes;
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

int main() {
    std::map<std::string, std::string> notes;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, key;
        if (!(in >> cmd)) continue;
        in >> key;
        if (cmd == "note") {
            std::string text;
            std::getline(in >> std::ws, text);
            notes[key] = text;
            std::cout << "saved " << key << '\n';
        } else if (cmd == "get") {
            auto it = notes.find(key);
            std::cout << (it == notes.end() ? "no note " + key : it->second) << '\n';
        } else if (cmd == "forget") {
            std::cout << (notes.erase(key) ? "forgot " : "no note ") << key << '\n';
        } else if (cmd == "list") {
            if (notes.empty()) std::cout << "(empty)";
            bool first = true;
            for (const auto& [k, v] : notes) {
                std::cout << (first ? "" : " ") << k;
                first = false;
            }
            std::cout << '\n';
        }
    }
}
```

```hint
A `std::map<std::string, std::string>` gives you alphabetical listing for free, and `erase(key)` returns
how many elements it removed.
```

```stdin
note plan check flights, then hotels
note budget 1200 EUR
list
get plan
note plan hotels first
get plan
forget budget
get budget
```

```expected
saved plan
saved budget
budget plan
check flights, then hotels
saved plan
hotels first
forgot budget
no note budget
```

```stdin
list
forget x
note x
get x
list
```

```expected hidden
(empty)
no note x
saved x

x
```
:::

:::exercise Memory directory {medium}
Implement a simplified memory tool backend over an in-memory map from file path to content. Commands
use `|` as the separator so arguments can contain spaces, and `\n` in an argument means a newline:

| Command | Effect and output |
| --- | --- |
| `view|PATH` | a file: its lines numbered as `%6d: line` (width 6, right-aligned); a directory (`/memories` or any prefix of existing files ending at a `/`): `directory PATH` then one line per file under it, `- FULLPATH (N bytes)`, sorted |
| `create|PATH|TEXT` | `created PATH` (overwrites) |
| `str_replace|PATH|OLD|NEW` | replaces the only occurrence of `OLD`: `edited PATH`; errors `OLD not found in PATH` or `OLD appears K times in PATH` |
| `insert|PATH|LINE|TEXT` | inserts `TEXT` as new line(s) after line `LINE` (0 = at the top): `inserted into PATH` |
| `delete|PATH` | `deleted PATH` |
| `rename|OLD|NEW` | `renamed OLD to NEW` |

A **valid path** is `/memories` or starts with `/memories/`, and has no empty, `.` or `..` segments.
Errors (printed as `error: MESSAGE`): `invalid path PATH` (checked first, for every path argument), then
`no such file PATH` (for `view` of something that is neither a file nor a directory, and for
`str_replace`, `insert`, `delete`, `rename` of a missing file), and `LINE out of range` for `insert`
beyond the last line. A file's lines are its content split at `\n`; a file's byte count is its content
length.

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::map<std::string, std::string> files;
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <map>
#include <string>
#include <vector>

std::vector<std::string> split(const std::string& s, char sep) {
    std::vector<std::string> out{""};
    for (char c : s) {
        if (c == sep) out.emplace_back();
        else out.back() += c;
    }
    return out;
}

std::string unescape(const std::string& s) {
    std::string out;
    for (std::size_t i = 0; i < s.size(); ++i) {
        if (s[i] == '\\' && i + 1 < s.size() && s[i + 1] == 'n') {
            out += '\n';
            ++i;
        } else {
            out += s[i];
        }
    }
    return out;
}

bool validPath(const std::string& p) {
    if (p == "/memories") return true;
    if (p.rfind("/memories/", 0) != 0) return false;
    for (const auto& seg : split(p.substr(10), '/'))
        if (seg.empty() || seg == "." || seg == "..") return false;
    return true;
}

int countOccurrences(const std::string& text, const std::string& what) {
    if (what.empty()) return 0;
    int n = 0;
    for (std::size_t pos = text.find(what); pos != std::string::npos; pos = text.find(what, pos + what.size())) ++n;
    return n;
}

int main() {
    std::map<std::string, std::string> files;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        std::vector<std::string> a = split(line, '|');
        for (auto& x : a) x = unescape(x);
        const std::string& cmd = a[0];
        auto arg = [&](std::size_t i) { return i < a.size() ? a[i] : std::string(); };
        auto fail = [](const std::string& m) { std::cout << "error: " << m << '\n'; };

        std::size_t pathArgs = cmd == "rename" ? 2 : 1;
        bool ok = true;
        for (std::size_t i = 1; i <= pathArgs && ok; ++i)
            if (!validPath(arg(i))) {
                fail("invalid path " + arg(i));
                ok = false;
            }
        if (!ok) continue;
        std::string path = arg(1);
        bool exists = files.count(path) > 0;

        if (cmd == "view") {
            if (exists) {
                auto lines = split(files[path], '\n');
                for (std::size_t i = 0; i < lines.size(); ++i) {
                    char buf[32];
                    std::snprintf(buf, sizeof buf, "%6zu: ", i + 1);
                    std::cout << buf << lines[i] << '\n';
                }
                continue;
            }
            std::string dir = path + "/";
            std::vector<std::string> under;
            for (const auto& [p, content] : files)
                if (p.rfind(dir, 0) == 0) under.push_back(p);
            if (under.empty() && path != "/memories") {
                fail("no such file " + path);
                continue;
            }
            std::cout << "directory " << path << '\n';
            for (const auto& p : under) std::cout << "- " << p << " (" << files[p].size() << " bytes)\n";
        } else if (cmd == "create") {
            files[path] = arg(2);
            std::cout << "created " << path << '\n';
        } else if (!exists) {
            fail("no such file " + path);
        } else if (cmd == "str_replace") {
            int k = countOccurrences(files[path], arg(2));
            if (k == 0) fail(arg(2) + " not found in " + path);
            else if (k > 1) fail(arg(2) + " appears " + std::to_string(k) + " times in " + path);
            else {
                files[path].replace(files[path].find(arg(2)), arg(2).size(), arg(3));
                std::cout << "edited " << path << '\n';
            }
        } else if (cmd == "insert") {
            auto lines = split(files[path], '\n');
            long long at = std::stoll(arg(2));
            if (at < 0 || at > static_cast<long long>(lines.size())) {
                fail(arg(2) + " out of range");
                continue;
            }
            auto added = split(arg(3), '\n');
            lines.insert(lines.begin() + at, added.begin(), added.end());
            std::string joined;
            for (std::size_t i = 0; i < lines.size(); ++i) joined += (i ? "\n" : "") + lines[i];
            files[path] = joined;
            std::cout << "inserted into " << path << '\n';
        } else if (cmd == "delete") {
            files.erase(path);
            std::cout << "deleted " << path << '\n';
        } else if (cmd == "rename") {
            std::string content = files[path];
            files.erase(path);
            files[arg(2)] = content;
            std::cout << "renamed " << path << " to " << arg(2) << '\n';
        }
    }
}
```

```hint
Split each command line at `|` first, then turn `\n` into real newlines in every part. Validate the path
arguments before anything else.
```

```hint
There are no real directories: a path is a directory if some file's path starts with it followed by
`/`. (`/memories` itself always exists, even when empty.)
```

```hint
To count occurrences, restart each search **after** the previous match: `text.find(what, pos + what.size())`.
```

```stdin
view|/memories
create|/memories/prefs.md|units: metric\nlanguage: German
create|/memories/projects/trip.md|Paris in May
view|/memories
view|/memories/prefs.md
str_replace|/memories/prefs.md|German|French
insert|/memories/prefs.md|1|tone: brief
view|/memories/prefs.md
```

```expected
directory /memories
created /memories/prefs.md
created /memories/projects/trip.md
directory /memories
- /memories/prefs.md (30 bytes)
- /memories/projects/trip.md (12 bytes)
     1: units: metric
     2: language: German
edited /memories/prefs.md
inserted into /memories/prefs.md
     1: units: metric
     2: tone: brief
     3: language: French
```

```stdin
create|/memories/../secrets.txt|x
create|/etc/passwd|x
view|/memories/nope.md
create|/memories/a.md|la la la
str_replace|/memories/a.md|la|LA
str_replace|/memories/a.md|zz|y
insert|/memories/a.md|5|x
rename|/memories/a.md|/memories/b/a.md
view|/memories/b
delete|/memories/a.md
```

```expected
error: invalid path /memories/../secrets.txt
error: invalid path /etc/passwd
error: no such file /memories/nope.md
created /memories/a.md
error: la appears 3 times in /memories/a.md
error: zz not found in /memories/a.md
error: 5 out of range
renamed /memories/a.md to /memories/b/a.md
directory /memories/b
- /memories/b/a.md (8 bytes)
error: no such file /memories/a.md
```

```stdin
create|/memories//x.md|bad
create|/memories/./x.md|bad
create|/memoriesx/x.md|bad
create|/memories/n.md|
insert|/memories/n.md|0|first\nsecond
insert|/memories/n.md|3|last
view|/memories/n.md
rename|/memories/n.md|/memories/m.md
view|/memories
delete|/memories/m.md
view|/memories
```

```expected hidden
error: invalid path /memories//x.md
error: invalid path /memories/./x.md
error: invalid path /memoriesx/x.md
created /memories/n.md
inserted into /memories/n.md
inserted into /memories/n.md
     1: first
     2: second
     3:
     4: last
renamed /memories/n.md to /memories/m.md
directory /memories
- /memories/m.md (18 bytes)
deleted /memories/m.md
directory /memories
```
:::

:::exercise Recall episodes {medium}
An agent stores a short record of every past session (an **episode**) with tags. Before a new task, it
recalls the most relevant ones.

The relevance of an episode for a query is `10 * M - (TODAY - DAY)`, where `M` is the number of distinct
query tags the episode has and `DAY` its day number. Episodes with `M = 0` are never recalled. Sort by
relevance (highest first), then by `DAY` (more recent first), then by input order.

**Input:** a line `TODAY`, then episode lines `episode DAY TAG,TAG,... SUMMARY` (summary is the rest of the
line), then query lines `query K TAG,TAG,...`.
**Output:** for each query, `query N:` and then up to `K` lines `  DAY [score S] SUMMARY`, or `  (nothing
relevant)`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    long long today;
    std::cin >> today;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Episode {
    long long day;
    std::set<std::string> tags;
    std::string summary;
    std::size_t order;
};

std::set<std::string> parseTags(const std::string& s) {
    std::set<std::string> tags;
    std::string cur;
    for (char c : s + ",") {
        if (c == ',') {
            if (!cur.empty()) tags.insert(cur);
            cur.clear();
        } else {
            cur += c;
        }
    }
    return tags;
}

int main() {
    long long today;
    std::cin >> today;
    std::string line;
    std::getline(std::cin, line);
    std::vector<Episode> episodes;
    int queries = 0;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "episode") {
            Episode e;
            std::string tags;
            in >> e.day >> tags;
            std::getline(in >> std::ws, e.summary);
            e.tags = parseTags(tags);
            e.order = episodes.size();
            episodes.push_back(e);
        } else if (kind == "query") {
            std::size_t k;
            std::string tags;
            in >> k >> tags;
            std::set<std::string> want = parseTags(tags);
            struct Hit {
                long long score;
                const Episode* e;
            };
            std::vector<Hit> hits;
            for (const Episode& e : episodes) {
                long long m = 0;
                for (const auto& t : want) m += e.tags.count(t);
                if (m > 0) hits.push_back({10 * m - (today - e.day), &e});
            }
            std::sort(hits.begin(), hits.end(), [](const Hit& a, const Hit& b) {
                if (a.score != b.score) return a.score > b.score;
                if (a.e->day != b.e->day) return a.e->day > b.e->day;
                return a.e->order < b.e->order;
            });
            std::cout << "query " << ++queries << ":\n";
            if (hits.empty()) std::cout << "  (nothing relevant)\n";
            for (std::size_t i = 0; i < hits.size() && i < k; ++i)
                std::cout << "  " << hits[i].e->day << " [score " << hits[i].score << "] " << hits[i].e->summary << '\n';
        }
    }
}
```

```hint
Store the tags in a `std::set` per episode; counting matches is then one `count` per query tag (and
duplicate query tags count once, because the query tags are a set too).
```

```hint
Sort with a three-level comparator: score, then day, then the original input position.
```

```stdin
100
episode 90 deploy,database Migration timed out; raised the lock timeout.
episode 98 deploy Deploy succeeded after cache warmup.
episode 60 database,backup Restored the orders table from backup.
episode 99 frontend Fixed the login button.
query 2 deploy,database
query 3 backup
query 1 billing
```

```expected
query 1:
  90 [score 10] Migration timed out; raised the lock timeout.
  98 [score 8] Deploy succeeded after cache warmup.
query 2:
  60 [score -30] Restored the orders table from backup.
query 3:
  (nothing relevant)
```

```stdin
50
episode 40 a,b first
episode 40 a,b second
episode 49 a third
query 5 a,b,a
query 0 a
```

```expected hidden
query 1:
  40 [score 10] first
  40 [score 10] second
  49 [score 9] third
query 2:
```
:::
