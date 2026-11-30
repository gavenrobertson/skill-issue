---
title: Securing the Pipeline Itself
summary: Why CI is a prime target, pinning third-party actions by commit SHA, least-privilege tokens, OIDC federation instead of long-lived cloud keys, script injection and pull_request_target, self-hosted runners, and branch protection with required checks.
---

Everything the previous lessons built runs inside the pipeline, so the pipeline is a single point of
compromise for your whole delivery process. It holds deployment credentials, it can push to the
repository, it produces the binaries your customers run. Attackers know this: the SolarWinds attack
modified the build system, the Codecov incident (2021) altered a script that thousands of pipelines
downloaded and ran, and in March 2025 the popular `tj-actions/changed-files` action was compromised by
repointing its version tags to a malicious commit that dumped CI secrets into build logs.

## Pin third-party actions by commit SHA

`uses: some/action@v4` refers to a **tag**, and tags are mutable: whoever controls that repository (or
whoever compromises it) can move `v4` to different code tomorrow, and your next run executes it with your
secrets. A full 40-character **commit SHA** is immutable.

```yaml
- uses: actions/checkout@v4                                        # mutable tag: avoid
- uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683  # v4.2.2  immutable: do this
```

Keep the version in a comment for humans, and let Dependabot or Renovate open PRs that bump the SHA, so
updates are reviewed changes rather than silent ones. The same applies to container images in CI (pin by
`@sha256:` digest) and to scripts you download (`curl ... | bash` is unpinned code execution; download a
specific version and verify its checksum).

```cpp run
#include <cctype>
#include <iostream>
#include <string>

std::string classify(const std::string& uses) {
    if (uses.rfind("./", 0) == 0) return "local action (reviewed with the repo)";
    auto at = uses.find('@');
    if (at == std::string::npos) return "no ref: UNPINNED";
    std::string ref = uses.substr(at + 1);
    bool sha = ref.size() == 40;
    for (char c : ref) sha = sha && std::isxdigit(static_cast<unsigned char>(c)) && !std::isupper(static_cast<unsigned char>(c));
    return sha ? "pinned to a commit" : "mutable ref '" + ref + "': UNPINNED";
}

int main() {
    for (std::string u : {"actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683", "actions/cache@v4",
                          "tj-actions/changed-files@main", "./.github/actions/build", "docker/login-action"})
        std::cout << u << " -> " << classify(u) << '\n';
}
```

```output
actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 -> pinned to a commit
actions/cache@v4 -> mutable ref 'v4': UNPINNED
tj-actions/changed-files@main -> mutable ref 'main': UNPINNED
./.github/actions/build -> local action (reviewed with the repo)
docker/login-action -> no ref: UNPINNED
```

## Least-privilege tokens

GitHub gives every run a `GITHUB_TOKEN`. Its default scope depends on repository settings and can be
broad. Set the default to nothing and grant per job what that job needs:

```yaml
permissions: {}            # workflow default: no access

jobs:
  test:
    permissions:
      contents: read       # checkout only
  release:
    permissions:
      contents: write      # create the release
      id-token: write      # request an OIDC token (below)
```

A test job that can only read is worth little to an attacker who compromises a test dependency. Never use
`permissions: write-all`.

## OIDC instead of long-lived cloud keys

The traditional way to let CI deploy to a cloud is to create an access key and store it as a CI secret.
That key is valid for months, works from anywhere, and leaks with any secret-dumping attack. **OIDC
federation** removes it: the CI system issues the job a short-lived, signed **identity token** (a JWT)
describing exactly which repository, branch, environment and workflow is running; the cloud provider
verifies the signature and exchanges it for credentials valid for about an hour.

```json
{
  "iss": "https://token.actions.githubusercontent.com",
  "aud": "sts.amazonaws.com",
  "sub": "repo:acme/orders:environment:production",
  "repository": "acme/orders",
  "ref": "refs/heads/main",
  "job_workflow_ref": "acme/orders/.github/workflows/deploy.yml@refs/heads/main"
}
```

The security now lives in the cloud-side **trust policy**: which `aud` it accepts and which `sub`
patterns may assume the role. `repo:acme/orders:environment:production` is tight;
`repo:acme/*` lets every repository in the organization, and every branch of each, deploy to production.

## Untrusted input and script injection

Lesson 2 showed that `${{ }}` expressions are pasted into the script text before the shell runs. Many event
fields are controlled by outsiders: issue and PR titles and bodies, comment bodies, branch names
(`github.head_ref`), commit messages, author names. Expanding them into a `run:` script lets anyone who can
open a PR run commands in your pipeline:

```yaml
- run: echo "Checking ${{ github.event.pull_request.title }}"      # injectable

- env:
    TITLE: ${{ github.event.pull_request.title }}                 # safe: data goes into an env var
  run: echo "Checking $TITLE"                                       # and the shell treats it as data
```

Passing the value through an environment variable means the script text is constant; the shell expands
`"$TITLE"` as a single word of data, never as code.

**`pull_request_target`** deserves special mention. It exists so that workflows on PRs from forks can do
privileged things like labelling: it runs the **base** repository's workflow, **with** secrets and a write
token. If that workflow then checks out the PR's head commit and builds it, it executes attacker code with
those privileges (a "pwn request"). The Ultralytics compromise in December 2024, which published malicious
packages to PyPI, started with exactly this kind of workflow. Use `pull_request` for building untrusted
code; reserve `pull_request_target` for jobs that never execute the PR's content.

## Runners

GitHub-hosted runners are fresh VMs for every job. **Self-hosted** runners are often persistent: a job can
leave a backdoor that the next job, perhaps a release job, inherits. Use **ephemeral** self-hosted runners
(one job per runner instance), never attach self-hosted runners to public repositories, and isolate runners
for release builds from runners for untrusted PRs.

## Branch protection and required checks

All of this is moot if someone can push directly to `main` or change the workflow without review. Branch
protection rules (or the newer **rulesets**) enforce:

- pull requests with **required reviews** (often 1-2), with stale approvals dismissed on new pushes
- **CODEOWNERS** review for sensitive paths: `.github/workflows/`, build scripts, security policies
- **required status checks** that must pass, optionally requiring the branch to be **up to date** with the
  base so checks ran against the code that will actually be merged
- **signed commits**, no force pushes, no deletions, and no bypass for administrators

```text
# .github/CODEOWNERS
/.github/workflows/   @acme/platform-security
/cmake/               @acme/build-owners
```

:::quiz
Why is `uses: vendor/action@v3` risky even if you reviewed the v3 code?

- [ ] v3 might be deleted
- [x] the tag can be moved to different code later, which your workflow will run without any review
- [ ] tags are slower to resolve than SHAs
- [ ] GitHub doesn't allow tags in `uses`

A commit SHA always refers to the same content. Tags and branches are pointers that the action's
maintainers (or an attacker who compromised them) can change.
:::

:::quiz
An AWS role trust policy accepts GitHub OIDC tokens with `sub` matching `repo:acme/*`. What is the problem?

- [ ] nothing, the token is short-lived
- [ ] OIDC tokens can't be used with AWS
- [x] any workflow on any branch of any repository in the organization can assume the role, including a PR branch
- [ ] the audience is missing from the subject

Scope the subject to the repository and an environment or protected branch, e.g.
`repo:acme/orders:environment:production`, and require that environment to have reviewers.
:::

:::exercise OIDC trust policy check {easy}
Decide whether a cloud role trusts a CI identity token.

**Input:** first the policy: `aud VALUE` (exactly one) and one or more `trust PATTERN` lines. Then
`token AUD SUB` lines.

**Patterns:** `*` matches any sequence of characters (including `:` and `/`), `?` exactly one character,
anything else itself; the pattern must match the whole subject.

**Output** per token: `deny: audience AUD` if `AUD` differs from the policy's audience; otherwise
`allow by PATTERN` for the first matching pattern, or `deny: subject SUB not trusted`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

bool match(const std::string& p, std::size_t pi, const std::string& s, std::size_t si) {
    if (pi == p.size()) return si == s.size();
    if (p[pi] == '*') {
        for (std::size_t k = si; k <= s.size(); ++k)
            if (match(p, pi + 1, s, k)) return true;
        return false;
    }
    if (si == s.size()) return false;
    return (p[pi] == '?' || p[pi] == s[si]) && match(p, pi + 1, s, si + 1);
}

int main() {
    std::string kind, aud;
    std::vector<std::string> trusts;
    while (std::cin >> kind) {
        if (kind == "aud") std::cin >> aud;
        else if (kind == "trust") {
            std::string p;
            std::cin >> p;
            trusts.push_back(p);
        } else if (kind == "token") {
            std::string a, sub;
            std::cin >> a >> sub;
            if (a != aud) {
                std::cout << "deny: audience " << a << '\n';
                continue;
            }
            std::string by;
            for (const auto& t : trusts)
                if (match(t, 0, sub, 0)) { by = t; break; }
            if (by.empty()) std::cout << "deny: subject " << sub << " not trusted\n";
            else std::cout << "allow by " << by << '\n';
        }
    }
}
```

```hint
A recursive matcher: at `*`, try every possible number of characters it could consume.
```

```stdin
aud sts.amazonaws.com
trust repo:acme/orders:environment:production
trust repo:acme/orders:ref:refs/heads/release/*
token sts.amazonaws.com repo:acme/orders:environment:production
token sts.amazonaws.com repo:acme/orders:ref:refs/heads/release/2.1
token sts.amazonaws.com repo:acme/orders:pull_request
token api://other repo:acme/orders:environment:production
```

```expected
allow by repo:acme/orders:environment:production
allow by repo:acme/orders:ref:refs/heads/release/*
deny: subject repo:acme/orders:pull_request not trusted
deny: audience api://other
```

```stdin
aud sts.amazonaws.com
trust repo:acme/*
trust repo:acme/api:ref:refs/tags/v?.?
token sts.amazonaws.com repo:acme/anything:ref:refs/heads/evil
token sts.amazonaws.com repo:acmecorp/x:ref:refs/heads/main
token sts.amazonaws.com repo:acme
token sts.amazonaws.com repo:acme/
```

```expected hidden
allow by repo:acme/*
deny: subject repo:acmecorp/x:ref:refs/heads/main not trusted
deny: subject repo:acme not trusted
allow by repo:acme/*
```
:::

:::exercise Branch protection evaluator {medium}
Decide whether pull requests may be merged under a branch protection policy.

**Input:** first the policy lines (any subset, defaults in brackets):

- `reviews N` [0]: required approvals
- `codeowners yes|no` [no]: a code owner must approve
- `checks NAME NAME ...` [none]: required status checks, in order
- `signed yes|no` [no]: all commits must be signed
- `uptodate yes|no` [no]: the branch must not be behind the base

Then pull requests: a line `pr NAME` followed by facts: `approvals N`, `codeowner yes|no`,
`check NAME pass|fail|pending`, `signed yes|no`, `behind N`. Missing facts mean 0 approvals, no code owner
approval, unsigned, behind 0, and checks that never reported.

**Output** per PR: `NAME: mergeable`, or `NAME: blocked: ` followed by the reasons joined with `; `, in this
order:

- `needs N approvals (has A)`
- `needs code owner approval`
- per required check in policy order: `check NAME failed`, `check NAME pending`, or `check NAME missing`
- `unsigned commits`
- `branch is N behind`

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
#include <vector>

struct PR {
    std::string name;
    int approvals = 0, behind = 0;
    bool codeowner = false, signedCommits = false;
    std::map<std::string, std::string> checks;
};

int main() {
    int reviews = 0;
    bool needOwner = false, needSigned = false, needUpToDate = false;
    std::vector<std::string> required;
    std::vector<PR> prs;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string k, v;
        if (!(in >> k)) continue;
        if (k == "pr") { prs.push_back({}); in >> prs.back().name; continue; }
        if (prs.empty()) {
            if (k == "reviews") in >> reviews;
            else if (k == "codeowners") { in >> v; needOwner = v == "yes"; }
            else if (k == "signed") { in >> v; needSigned = v == "yes"; }
            else if (k == "uptodate") { in >> v; needUpToDate = v == "yes"; }
            else if (k == "checks") while (in >> v) required.push_back(v);
            continue;
        }
        PR& p = prs.back();
        if (k == "approvals") in >> p.approvals;
        else if (k == "codeowner") { in >> v; p.codeowner = v == "yes"; }
        else if (k == "signed") { in >> v; p.signedCommits = v == "yes"; }
        else if (k == "behind") in >> p.behind;
        else if (k == "check") { std::string name; in >> name >> v; p.checks[name] = v; }
    }
    for (const PR& p : prs) {
        std::vector<std::string> reasons;
        if (p.approvals < reviews)
            reasons.push_back("needs " + std::to_string(reviews) + " approvals (has " + std::to_string(p.approvals) + ")");
        if (needOwner && !p.codeowner) reasons.push_back("needs code owner approval");
        for (const auto& c : required) {
            auto it = p.checks.find(c);
            if (it == p.checks.end()) reasons.push_back("check " + c + " missing");
            else if (it->second == "fail") reasons.push_back("check " + c + " failed");
            else if (it->second == "pending") reasons.push_back("check " + c + " pending");
        }
        if (needSigned && !p.signedCommits) reasons.push_back("unsigned commits");
        if (needUpToDate && p.behind > 0) reasons.push_back("branch is " + std::to_string(p.behind) + " behind");
        std::cout << p.name << ": ";
        if (reasons.empty()) std::cout << "mergeable\n";
        else {
            std::cout << "blocked: ";
            for (std::size_t i = 0; i < reasons.size(); ++i) std::cout << (i ? "; " : "") << reasons[i];
            std::cout << '\n';
        }
    }
}
```

```hint
Parse the policy until the first `pr` line, then attach each fact line to the most recent PR.
```

```stdin
reviews 2
codeowners yes
checks build test secret-scan
signed yes
uptodate yes
pr feature-login
approvals 2
codeowner yes
check build pass
check test pass
check secret-scan pass
signed yes
pr fix-parser
approvals 1
check build pass
check test fail
signed no
behind 3
```

```expected
feature-login: mergeable
fix-parser: blocked: needs 2 approvals (has 1); needs code owner approval; check test failed; check secret-scan missing; unsigned commits; branch is 3 behind
```

```stdin
checks ci
pr a
check ci pending
pr b
check ci pass
behind 10
pr c
check other pass
```

```expected hidden
a: blocked: check ci pending
b: mergeable
c: blocked: check ci missing
```
:::

:::exercise Workflow security linter {hard}
Lint a GitHub Actions workflow for the pipeline-security mistakes in this lesson.

**Input:** a workflow file (YAML; treat it line by line, lines numbered from 1).

**Rules:**

1. `unpinned-action`: a line whose content after optional spaces and an optional `- ` starts with
   `uses:`, where the value (trimmed) is not a local action (`./...`), not a `docker://` reference, and its
   part after the last `@` is not exactly 40 lowercase hex digits (or there is no `@`). Detail: the value.
2. `write-all`: a line whose content is `permissions: write-all`. Detail: `permissions: write-all`.
3. `script-injection`: an untrusted expression inside a `run` script. A run script is the value of a
   `run:` key (after optional `- `) on its line; if that value is `|` or `>`, it also includes the
   following lines indented **more** than the `run:` key. An expression `${{ X }}` (trim spaces inside) is
   untrusted if `X` is `github.head_ref`, or starts with `github.event.` and ends with `.title`, `.body`,
   `.message`, `.ref` or `.label`. Detail: the expression `X`. One finding per expression occurrence.
4. `pwn-request`: if the workflow mentions the trigger `pull_request_target` anywhere, a line with the key
   `ref:` whose value contains `github.event.pull_request.head`. Detail: `checkout of PR head in pull_request_target`.
5. `missing-permissions`: there is no line starting with `permissions:` at indent 0. Reported once with
   line `0` and detail `no top-level permissions`.

**Output:** findings sorted by line (rule 5's line 0 first), then by rule number, then by column:
`LINE: RULE DETAIL`, then `N findings`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "0 findings\n";
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <string>
#include <tuple>
#include <vector>

struct Finding { int line, rule; std::size_t col; std::string text; };

std::string trim(const std::string& s) {
    auto b = s.find_first_not_of(" \t"), e = s.find_last_not_of(" \t");
    return b == std::string::npos ? "" : s.substr(b, e - b + 1);
}

bool endsWith(const std::string& s, const std::string& suf) {
    return s.size() >= suf.size() && s.compare(s.size() - suf.size(), suf.size(), suf) == 0;
}

bool untrusted(const std::string& x) {
    if (x == "github.head_ref") return true;
    if (x.rfind("github.event.", 0) != 0) return false;
    for (const char* suf : {".title", ".body", ".message", ".ref", ".label"})
        if (endsWith(x, suf)) return true;
    return false;
}

int main() {
    std::vector<std::string> lines;
    for (std::string l; std::getline(std::cin, l);) lines.push_back(l);
    std::vector<Finding> out;
    bool prt = false, topPerms = false;
    for (const auto& l : lines) {
        if (l.find("pull_request_target") != std::string::npos) prt = true;
        if (l.rfind("permissions:", 0) == 0) topPerms = true;
    }
    if (!topPerms) out.push_back({0, 5, 0, "missing-permissions no top-level permissions"});
    std::size_t runIndent = 0;
    bool inBlock = false;
    for (std::size_t i = 0; i < lines.size(); ++i) {
        const std::string& l = lines[i];
        int n = static_cast<int>(i) + 1;
        std::size_t indent = l.find_first_not_of(' ');
        if (indent == std::string::npos) continue;   // blank lines don't end a block
        std::string content = l.substr(indent);
        std::size_t keyIndent = indent;
        if (content.rfind("- ", 0) == 0) { content = content.substr(2); keyIndent += 2; }
        bool scriptLine = false;
        std::size_t scriptStart = 0;
        if (inBlock && indent > runIndent) {
            scriptLine = true;
            scriptStart = 0;
        } else {
            inBlock = false;
            if (content.rfind("run:", 0) == 0) {
                std::string value = trim(content.substr(4));
                if (value == "|" || value == ">") { inBlock = true; runIndent = keyIndent; }
                else { scriptLine = true; scriptStart = l.find("run:") + 4; }
            }
        }
        if (scriptLine) {
            for (std::size_t p = l.find("${{", scriptStart); p != std::string::npos; p = l.find("${{", p + 3)) {
                auto e = l.find("}}", p);
                if (e == std::string::npos) break;
                std::string x = trim(l.substr(p + 3, e - p - 3));
                if (untrusted(x)) out.push_back({n, 3, p, "script-injection " + x});
            }
            continue;
        }
        if (content.rfind("uses:", 0) == 0) {
            std::string v = trim(content.substr(5));
            if (v.rfind("./", 0) != 0 && v.rfind("docker://", 0) != 0) {
                auto at = v.rfind('@');
                std::string ref = at == std::string::npos ? "" : v.substr(at + 1);
                bool sha = ref.size() == 40;
                for (char c : ref) sha = sha && (std::isdigit(static_cast<unsigned char>(c)) || (c >= 'a' && c <= 'f'));
                if (!sha) out.push_back({n, 1, indent, "unpinned-action " + v});
            }
        }
        if (trim(content) == "permissions: write-all") out.push_back({n, 2, indent, "write-all permissions: write-all"});
        if (prt && content.rfind("ref:", 0) == 0 && content.find("github.event.pull_request.head") != std::string::npos)
            out.push_back({n, 4, indent, "pwn-request checkout of PR head in pull_request_target"});
    }
    std::stable_sort(out.begin(), out.end(), [](const Finding& a, const Finding& b) {
        return std::tie(a.line, a.rule, a.col) < std::tie(b.line, b.rule, b.col);
    });
    for (const auto& f : out) std::cout << f.line << ": " << f.text << '\n';
    std::cout << out.size() << " findings\n";
}
```

```hint
Read all lines first: rules 4 and 5 depend on the whole file. Then walk the lines once, keeping track of
whether you are inside a `run: |` block and at which indentation its key was.
```

```hint
Collect findings with `(line, rule, column)` and sort at the end, instead of trying to print them in order
while scanning.
```

```stdin
name: ci
on: [push, pull_request]
permissions:
  contents: read
jobs:
  build:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683
      - uses: actions/cache@v4
      - run: echo "Building ${{ github.head_ref }} for ${{ github.sha }}"
      - name: Greet
        run: |
          echo "PR: ${{ github.event.pull_request.title }}"
          echo "${{ github.event.pull_request.number }}"
      - uses: ./.github/actions/local
```

```expected
10: unpinned-action actions/cache@v4
11: script-injection github.head_ref
14: script-injection github.event.pull_request.title
3 findings
```

```stdin
on:
  pull_request_target:
    types: [opened]
jobs:
  label:
    permissions: write-all
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@11BD71901BBE5B1630CEEA73D27597364C9AF683
        with:
          ref: ${{ github.event.pull_request.head.sha }}
      - run: make && ./run-tests "${{ github.event.issue.body }}" "${{github.event.comment.body}}"
      - uses: docker://alpine@sha256:abcd
      - uses: some/action
```

```expected hidden
0: missing-permissions no top-level permissions
6: write-all permissions: write-all
9: unpinned-action actions/checkout@11BD71901BBE5B1630CEEA73D27597364C9AF683
11: pwn-request checkout of PR head in pull_request_target
12: script-injection github.event.issue.body
12: script-injection github.event.comment.body
14: unpinned-action some/action
7 findings
```

```stdin
permissions: {}
jobs:
  notify:
    steps:
      - name: Post
        env:
          MSG: ${{ github.event.head_commit.message }}
        run: >
          echo "$MSG"

          echo ${{ github.event.head_commit.message }}
      - run: echo ok
        shell: bash
    if: ${{ github.event.pull_request.title }}
```

```expected hidden
11: script-injection github.event.head_commit.message
1 findings
```
:::
