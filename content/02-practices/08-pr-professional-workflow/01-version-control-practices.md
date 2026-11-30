---
title: Version Control Practices
summary: How professional teams use git day to day - small, focused, bisectable commits, commit messages that explain why, Conventional Commits, branching models (trunk-based, GitHub flow, git-flow), the pull request flow, merge versus rebase versus squash, and a .gitignore for C++ projects.
---

Version control is more than a backup of your code. The history is documentation ("why is this line
here?"), a debugging tool (`git bisect`, `git blame`), and the backbone of code review and releases. Teams
that keep a clean history move faster, and the habits are cheap once you have them.

## Commits: small, focused, complete

A good commit does **one thing**, and does it **completely**:

- **One logical change.** "Fix overflow in size calculation" is a commit. "Fix overflow, rename some
  variables, reformat parser.cpp and update the README" is four.
- **Builds and passes the tests.** Every commit on the main branch should be usable; otherwise `git bisect`
  stops working (module 6) and reverting becomes dangerous.
- **Separate mechanical changes** (formatting, renames, moving files) from behavior changes, so reviewers
  can skim the first and focus on the second.
- **Includes its tests.** The test for a bug fix belongs in the same commit as the fix.

`git add -p` (stage hunks interactively) and `git commit --fixup` with `git rebase --autosquash` help you
shape commits on your branch before review.

## Commit messages

The diff shows **what** changed; the message must explain **why**. The widely used format:

```text
Fix overflow when computing buffer size for large images

width * height * channels was computed in 32-bit int, which overflows
for images larger than about 23,000 x 23,000 pixels and led to a heap
buffer overflow in decode(). Compute the size in std::size_t with an
explicit overflow check and reject images that don't fit.

Fixes #1432
```

- **Subject line**: at most ~50 characters, capitalized, imperative mood ("Fix", "Add", "Remove", as in
  "this commit will *fix* ..."), no trailing period.
- **Blank line**, then a **body** wrapped at 72 characters: the problem, why this approach, what you
  considered and rejected, any side effects.
- **Trailers** at the end: issue references, `Co-authored-by:`, `Reviewed-by:`.

Messages like "fix", "wip", "changes" or "address review comments" tell the reader six months from now
nothing. They're fine on your local branch only if you squash them before merging.

### Conventional Commits

Many projects use the **Conventional Commits** format, which machines can read to generate changelogs and
pick the next version number (module challenges):

```text
type(scope)!: description

body

BREAKING CHANGE: what breaks and how to migrate
```

| Type | For | Version bump |
| --- | --- | --- |
| `feat` | a new feature | minor |
| `fix` | a bug fix | patch |
| `perf` | a performance improvement | patch (by convention) |
| `refactor`, `docs`, `test`, `build`, `ci`, `style`, `chore` | everything else | none |
| any type with `!` or a `BREAKING CHANGE:` footer | incompatible change | major |

```text
feat(parser): accept UTF-8 byte order marks
fix(net)!: time out idle connections after 30 s
refactor: extract tokenizer from parser
```

## Branching models

| Model | How it works | Fits |
| --- | --- | --- |
| **Trunk-based** | everyone merges small changes to `main` at least daily; short-lived branches (hours to days); unfinished features hidden behind **feature flags** | teams with good CI; continuous delivery |
| **GitHub flow** | a branch per change, a pull request, review + CI, merge to `main`, deploy from `main` | most web services and libraries |
| **git-flow** | long-lived `develop` and `main`, plus `feature/*`, `release/*` and `hotfix/*` branches | software with infrequent, versioned releases; heavier process |
| **Release branches** | develop on `main`; cut `release/2.3` for stabilization; fixes go to `main` first and are **cherry-picked** to the release branch | products that support several versions at once |

The common thread in modern practice: **keep branches short-lived**. A branch that lives for six weeks
diverges, and merging it becomes its own project.

## The pull request flow

1. Branch from an up-to-date `main`: `git switch -c fix/size-overflow`.
2. Commit in small steps; push early; open a **draft** PR to get CI running.
3. Write a description: what, why, how it was tested, what reviewers should look at.
4. CI must be green (build, tests, sanitizers, linters; next lesson) and a reviewer approves.
5. Merge, delete the branch.

How the branch lands on `main`:

| Strategy | Result | Trade-off |
| --- | --- | --- |
| Merge commit | all branch commits plus a merge commit | full history, but noisy and non-linear |
| Squash and merge | one commit per PR | clean, linear; loses the individual steps (fine for small PRs) |
| Rebase and merge | the branch's commits replayed on top of `main` | linear and keeps the steps; requires well-crafted commits |

**Rebase** your own branch onto `main` to update it (`git rebase main`) if your team prefers linear history,
but **never rewrite history that others have already pulled** (shared branches, `main`). `git push
--force-with-lease` is the safe way to update your own rebased branch.

## A `.gitignore` for C++

```text
# build output
/build/
/out/
*.o
*.obj
*.a
*.so
*.dylib
*.exe

# local configuration
CMakeUserPresets.json
.vscode/
.idea/
*.swp

# tooling
/.cache/
compile_commands.json
```

Never commit build output, generated files, local editor settings, or **secrets** (lesson 4). Large binary
assets belong in Git LFS or an artifact store.

## Common mistakes

- Giant commits mixing unrelated changes, and messages that only say "update".
- Committing code that doesn't build, breaking `bisect` for everyone.
- Long-lived feature branches merged in one huge pull request.
- Force-pushing to a shared branch.
- Committing `build/`, credentials, or a 200 MB test video.

:::quiz
Which commit subject follows the usual conventions best?

- [ ] `fixed the bug.`
- [ ] `Changes to parser.cpp and lexer.cpp and some cleanup`
- [x] `Reject negative quantities when parsing orders`
- [ ] `WIP`

Imperative mood, capitalized, specific, no period, under 50 characters. It says what the commit does to the
program, not which files it touches.
:::

:::quiz
A commit is titled `feat(api)!: remove the v1 endpoints`. Under Conventional Commits and semantic
versioning, what release does it trigger from version `3.4.1`?

- [ ] `3.4.2`
- [ ] `3.5.0`
- [x] `4.0.0`
- [ ] None: `feat` commits don't change the version

The `!` marks a breaking change, which always means a new major version, whatever the type.
:::

:::exercise Lint a commit message {easy}
Write the commit-message check that runs in a `commit-msg` hook.

**Input:** a commit message, all lines until the end of input. Line 1 is the subject.

**Rules**, reported in this order:
1. If the subject is empty: `subject is empty` (and skip rules 2 to 4).
2. Subject longer than 50 characters: `subject is longer than 50 characters (N)`.
3. Subject doesn't start with an uppercase letter `A`-`Z`: `subject should start with a capital letter`.
4. Subject ends with `.`: `subject ends with a period`.
5. There is a line 2 and it isn't empty: `line 2 must be empty`.
6. For each line from 3 on that is longer than 72 characters: `line N is longer than 72 characters (M)`.

**Output:** the problems, one per line, or `ok` if there are none.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> lines;
    std::string line;
    while (std::getline(std::cin, line)) lines.push_back(line);
    std::cout << "ok\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> lines;
    std::string line;
    while (std::getline(std::cin, line)) lines.push_back(line);

    std::vector<std::string> problems;
    std::string subject = lines.empty() ? "" : lines[0];
    if (subject.empty()) {
        problems.push_back("subject is empty");
    } else {
        if (subject.size() > 50)
            problems.push_back("subject is longer than 50 characters (" + std::to_string(subject.size()) + ")");
        if (subject[0] < 'A' || subject[0] > 'Z') problems.push_back("subject should start with a capital letter");
        if (subject.back() == '.') problems.push_back("subject ends with a period");
    }
    if (lines.size() >= 2 && !lines[1].empty()) problems.push_back("line 2 must be empty");
    for (std::size_t i = 2; i < lines.size(); ++i)
        if (lines[i].size() > 72)
            problems.push_back("line " + std::to_string(i + 1) + " is longer than 72 characters (" +
                               std::to_string(lines[i].size()) + ")");

    if (problems.empty()) std::cout << "ok\n";
    for (const auto& p : problems) std::cout << p << '\n';
}
```

```hint
Collect the problems in a `std::vector<std::string>` in rule order, then print either `ok` or the list.
Careful with an empty input: there is no line 1 at all.
```

```stdin
Fix overflow when computing buffer size

Compute the size in std::size_t with an explicit overflow check.
```

```expected
ok
```

```stdin
fixed the overflow that happened when computing the buffer size for big images.
Details below
This body line is definitely much longer than seventy-two characters, so it fails.
Short line.
```

```expected
subject is longer than 50 characters (79)
subject should start with a capital letter
subject ends with a period
line 2 must be empty
line 3 is longer than 72 characters (82)
```

```stdin
```

```expected hidden
subject is empty
```

```stdin
Add parser
```

```expected hidden
ok
```
:::

:::exercise Parse Conventional Commits {medium}
Parse commit messages in the Conventional Commits format.

**Input:** one or more commit messages separated by lines containing exactly `---`, until the end of
input.

**Header** (first line of a message): `TYPE(SCOPE)!: DESCRIPTION`, where
- `TYPE` is one or more lowercase letters `a`-`z`,
- `(SCOPE)` is optional; if present, `SCOPE` is non-empty and contains no `(` or `)`,
- `!` is optional,
- then exactly `: ` (colon and space) and a non-empty `DESCRIPTION` (the rest of the line).

A message is **breaking** if the header has `!` or any later line starts with `BREAKING CHANGE: ` or
`BREAKING-CHANGE: `.

**Output** per message: `invalid: HEADER` if the header doesn't match, otherwise
`type=TYPE scope=SCOPE breaking=yes|no: DESCRIPTION`, with `-` as the scope when there is none.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> message;
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <optional>
#include <string>
#include <vector>

struct Header {
    std::string type, scope, description;
    bool bang = false;
};

std::optional<Header> parseHeader(const std::string& s) {
    Header h;
    std::size_t i = 0;
    while (i < s.size() && s[i] >= 'a' && s[i] <= 'z') h.type += s[i++];
    if (h.type.empty()) return std::nullopt;
    if (i < s.size() && s[i] == '(') {
        std::size_t close = s.find(')', i);
        if (close == std::string::npos) return std::nullopt;
        h.scope = s.substr(i + 1, close - i - 1);
        if (h.scope.empty() || h.scope.find('(') != std::string::npos) return std::nullopt;
        i = close + 1;
    }
    if (i < s.size() && s[i] == '!') {
        h.bang = true;
        ++i;
    }
    if (s.compare(i, 2, ": ") != 0) return std::nullopt;
    h.description = s.substr(i + 2);
    if (h.description.empty()) return std::nullopt;
    return h;
}

void handle(const std::vector<std::string>& message) {
    if (message.empty()) return;
    auto h = parseHeader(message[0]);
    if (!h) {
        std::cout << "invalid: " << message[0] << '\n';
        return;
    }
    bool breaking = h->bang;
    for (std::size_t i = 1; i < message.size(); ++i)
        if (message[i].rfind("BREAKING CHANGE: ", 0) == 0 || message[i].rfind("BREAKING-CHANGE: ", 0) == 0) breaking = true;
    std::cout << "type=" << h->type << " scope=" << (h->scope.empty() ? "-" : h->scope)
              << " breaking=" << (breaking ? "yes" : "no") << ": " << h->description << '\n';
}

int main() {
    std::vector<std::string> message;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line == "---") {
            handle(message);
            message.clear();
        } else {
            message.push_back(line);
        }
    }
    handle(message);
}
```

```hint
Parse the header left to right with an index: letters for the type, then an optional `(...)`, an optional
`!`, and finally the exact text `": "`. `s.compare(i, 2, ": ")` checks two characters at position `i`
safely, even near the end of the string.
```

```stdin
feat(parser): accept UTF-8 byte order marks
---
fix!: drop support for C++14
---
refactor: extract tokenizer

The tokenizer now lives in its own file.
BREAKING CHANGE: tokenizer.h is a new public header
---
Update README
```

```expected
type=feat scope=parser breaking=no: accept UTF-8 byte order marks
type=fix scope=- breaking=yes: drop support for C++14
type=refactor scope=- breaking=yes: extract tokenizer
invalid: Update README
```

```stdin
feat(): empty scope
---
fix(net)!:missing space
---
docs(readme): fix typo
---
Feat: capital type
---
perf(core)!: faster hashing
BREAKING-CHANGE: hash values differ
```

```expected
invalid: feat(): empty scope
invalid: fix(net)!:missing space
type=docs scope=readme breaking=no: fix typo
invalid: Feat: capital type
type=perf scope=core breaking=yes: faster hashing
```

```stdin
chore(deps)(x): double scope
---
ci: 
---
test(a b): spaces are allowed in scopes
```

```expected hidden
invalid: chore(deps)(x): double scope
invalid: ci:
type=test scope=a b breaking=no: spaces are allowed in scopes
```
:::

:::exercise Which files does .gitignore ignore? {hard}
Implement a simplified version of git's `.gitignore` matching.

**Input:** patterns, one per line, until a line `---`; then file paths, one per line, until the end of input.
Paths are relative, use `/`, and name files (never directories).

**Patterns:**
- Empty lines and lines starting with `#` are ignored. A leading `!` makes the pattern **negative**
  (re-includes). A trailing `/` means the pattern only matches **directories** (it is then removed).
- If the remaining pattern contains a `/`, it is **anchored**: it must match the whole path relative to the
  root (a leading `/` is removed first). Otherwise it is matched against the **last component** (the name)
  of the path.
- In patterns, `*` matches any sequence of characters except `/`, `?` matches exactly one character except
  `/`, and other characters match themselves.

**Deciding** whether a path `P` is ignored:
1. Check each **parent directory** of `P` from the top (`a`, then `a/b`, ...): a directory is ignored if the
   **last** pattern that matches it (directory patterns included) is positive. If any parent directory is
   ignored, `P` is ignored (git doesn't look inside ignored directories, so `!` can't re-include files
   there).
2. Otherwise, `P` is ignored if the last pattern that matches it (directory-only patterns never match a
   file) is positive.

**Output:** for each path, `PATH: ignored` or `PATH: tracked`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> patterns;
    std::string line;
    while (std::getline(std::cin, line) && line != "---") patterns.push_back(line);
    while (std::getline(std::cin, line)) std::cout << line << ": tracked\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

struct Pattern {
    std::string glob;
    bool negative = false;
    bool dirOnly = false;
    bool anchored = false;
};

bool globMatch(const std::string& p, std::size_t i, const std::string& s, std::size_t j) {
    if (i == p.size()) return j == s.size();
    if (p[i] == '*') {
        for (std::size_t k = j; k <= s.size(); ++k) {
            if (globMatch(p, i + 1, s, k)) return true;
            if (k < s.size() && s[k] == '/') break;     // * never crosses a /
        }
        return false;
    }
    if (j == s.size()) return false;
    if (p[i] == '?') return s[j] != '/' && globMatch(p, i + 1, s, j + 1);
    return p[i] == s[j] && globMatch(p, i + 1, s, j + 1);
}

bool matches(const Pattern& pat, const std::string& path, bool isDir) {
    if (pat.dirOnly && !isDir) return false;
    if (pat.anchored) return globMatch(pat.glob, 0, path, 0);
    std::size_t slash = path.rfind('/');
    std::string name = (slash == std::string::npos) ? path : path.substr(slash + 1);
    return globMatch(pat.glob, 0, name, 0);
}

bool ignoredBy(const std::vector<Pattern>& patterns, const std::string& path, bool isDir) {
    bool ignored = false;
    for (const auto& p : patterns)
        if (matches(p, path, isDir)) ignored = !p.negative;
    return ignored;
}

int main() {
    std::vector<Pattern> patterns;
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
        if (line.empty() || line[0] == '#') continue;
        Pattern p;
        if (line[0] == '!') {
            p.negative = true;
            line.erase(0, 1);
        }
        if (!line.empty() && line.back() == '/') {
            p.dirOnly = true;
            line.pop_back();
        }
        p.anchored = line.find('/') != std::string::npos;
        if (!line.empty() && line[0] == '/') line.erase(0, 1);
        p.glob = line;
        patterns.push_back(p);
    }
    while (std::getline(std::cin, line)) {
        bool ignored = false;
        for (std::size_t slash = line.find('/'); slash != std::string::npos; slash = line.find('/', slash + 1)) {
            if (ignoredBy(patterns, line.substr(0, slash), true)) {
                ignored = true;
                break;
            }
        }
        if (!ignored) ignored = ignoredBy(patterns, line, false);
        std::cout << line << ": " << (ignored ? "ignored" : "tracked") << '\n';
    }
}
```

```hint
Parse each pattern once into a small struct: the glob text, and three flags (negative, directory-only,
anchored). Note that "anchored" is decided **before** removing a leading `/`, and **after** removing a
trailing one.
```

```hint
The glob matcher is a classic recursion: a `*` tries every possible length, but stops extending at a `/`.
```

```hint
"Last match wins" again: loop over all patterns in order and overwrite the answer whenever one matches.
```

```stdin
# build output
build/
*.o
!keep.o
/compile_commands.json
docs/*.pdf
---
src/main.cpp
build/app
src/build/x.cpp
src/util.o
lib/keep.o
compile_commands.json
src/compile_commands.json
docs/guide.pdf
docs/api/ref.pdf
```

```expected
src/main.cpp: tracked
build/app: ignored
src/build/x.cpp: ignored
src/util.o: ignored
lib/keep.o: tracked
compile_commands.json: ignored
src/compile_commands.json: tracked
docs/guide.pdf: ignored
docs/api/ref.pdf: tracked
```

```stdin
logs/
!logs/
*.log
!important.log
---
logs/today.txt
app/important.log
app/debug.log
logs/important.log
```

```expected
logs/today.txt: tracked
app/important.log: tracked
app/debug.log: ignored
logs/important.log: tracked
```

```stdin
third_party/*
!third_party/fmt/
tmp?/
---
third_party/zlib/zlib.h
third_party/fmt/format.h
third_party/README
tmp1/a.txt
tmp12/a.txt
tmp/a.txt
```

```expected hidden
third_party/zlib/zlib.h: ignored
third_party/fmt/format.h: tracked
third_party/README: ignored
tmp1/a.txt: ignored
tmp12/a.txt: tracked
tmp/a.txt: tracked
```
:::
