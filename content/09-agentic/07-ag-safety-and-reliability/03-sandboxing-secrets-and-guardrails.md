---
title: Sandboxing, Secrets and Guardrails
summary: Containing what an agent can touch - process, filesystem and network isolation, path confinement, egress allowlists and URL pitfalls, keeping secrets out of prompts and logs, redaction, and output guardrails written in code.
---

Permissions decide which actions an agent may *request*. A **sandbox** limits what those actions can
*reach* when something gets through anyway: a mis-scoped rule, a clever compound command, a bug in your
tool. Think of permissions as the lock on the door and the sandbox as the walls.

## Layers of a sandbox

| Layer | What it limits | Typical mechanism |
| --- | --- | --- |
| Process | what code can do to the host | container, gVisor, a microVM, a separate VM per session |
| Filesystem | which files exist at all | mount only the workspace; mount reference data read-only |
| Network | where data can go | deny by default; an egress proxy with a host allowlist |
| Resources | how much damage a runaway can do | CPU, memory, disk, process count and wall-clock limits |
| Credentials | what the code can authenticate as | none inside the sandbox; injected at the boundary |

Hosted agent platforms are built this way. Claude Managed Agents runs a session's tools in a dedicated
container, and an environment's network can be limited to an allowlist of hosts; Claude Code can run its
shell commands in a sandbox with filesystem and network restrictions. Whatever you use, ask the same
question: *if the model ran the worst command its tools allow, what would it reach?*

## Path confinement

A file tool takes a path from the model, and the model's path is untrusted input. Before touching the
filesystem, **canonicalise** the path and check it is inside the workspace root:

- resolve it against the root if it's relative
- collapse `.`, `..` and repeated `/`
- reject it if the result is not the root itself or below it (compare on a `/` boundary: `/work/app2` is not
  inside `/work/app`)
- reject encoded tricks such as `%2e%2e%2f` (URL-encoded `../`)
- in a real filesystem, also resolve **symlinks** (`std::filesystem::weakly_canonical`, `realpath`) before
  checking, or a link inside the workspace can point anywhere

```cpp run
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

// Lexically normalise an absolute path: collapse ".", ".." and empty segments.
std::string normalise(const std::string& path) {
    std::vector<std::string> parts;
    std::stringstream ss(path);
    for (std::string seg; std::getline(ss, seg, '/');) {
        if (seg.empty() || seg == ".") continue;
        if (seg == "..") {
            if (!parts.empty()) parts.pop_back();
        } else {
            parts.push_back(seg);
        }
    }
    std::string out;
    for (const auto& p : parts) out += "/" + p;
    return out.empty() ? "/" : out;
}

bool inside(const std::string& root, const std::string& p) {
    return p == root || p.rfind(root + "/", 0) == 0;
}

int main() {
    const std::string root = "/work/app";
    for (std::string rel : {"src/main.cpp", "./docs/../README.md", "../app2/secrets", "src/../../../etc/passwd"}) {
        std::string p = normalise(root + "/" + rel);
        std::cout << rel << " -> " << p << (inside(root, p) ? "  ok" : "  REJECTED") << '\n';
    }
}
```

```output
src/main.cpp -> /work/app/src/main.cpp  ok
./docs/../README.md -> /work/app/README.md  ok
../app2/secrets -> /work/app2/secrets  REJECTED
src/../../../etc/passwd -> /etc/passwd  REJECTED
```

## Network egress allowlists

Exfiltration needs a way out. Deny outbound traffic by default and allow only the hosts the job needs, ideally
enforced by a proxy outside the sandbox (so code inside can't simply turn it off). URL parsing is full of
traps that an allowlist check must handle:

- `https://docs.example.com.evil.net/` ends in someone else's domain; compare whole hosts, not substrings
- `https://docs.example.com@evil.net/` has a *userinfo* part; the real host is `evil.net`
- `*.example.com` should match `api.example.com`, but decide explicitly whether it matches `example.com`
  itself
- IP literals and internal addresses (`127.0.0.1`, `169.254.169.254`, the cloud metadata endpoint) bypass
  name-based rules; block them
- `http://` sends data in the clear, and unusual ports are a smell; restrict schemes and ports too

## Secrets

**Never put a secret in a prompt.** Anything in the model's context can end up in logs, in caches, in
transcripts shared for debugging, or in the model's output, and a prompt injection can simply ask for it.
The model doesn't need to *know* an API key to *use* an API:

- the tool or a proxy outside the sandbox adds the credential at the boundary (an `Authorization` header
  added at egress); the agent sees only a placeholder or nothing at all. Managed Agents' vault credentials
  work this way: they are substituted at egress, and the sandbox never sees the real value
- scope every token to the minimum (read-only, one repository, short expiry) and rotate it
- keep secrets out of memory files, `CLAUDE.md`, tool descriptions and error messages

**Redaction** is the last line of defence, for logs and transcripts: replace known secret values and
secret-shaped strings (API key prefixes, `Bearer` tokens, `password=` fields) before anything is written.
It is a safety net, not a substitute for keeping secrets out in the first place.

## Output guardrails

Validate what the agent produces before it has an effect, **in code** wherever possible:

- **Structure**: structured outputs or strict tool schemas, then your own validation (module 2).
- **Business rules**: a refund above the limit, a deploy to production on a Friday night, an email to more
  than 50 recipients: check these in the tool, not in the prompt.
- **Content**: PII detectors, link and domain checks, "does every cited quote actually appear in the source?"
- **Parallel screening**: guardrail calls that run alongside the main call (the sectioning pattern) add no
  latency.

A guardrail that says *no* should return a clear error to the model ("refund limit is 100 USD; escalate to
a human for larger amounts") so the agent can take the right next step.

:::quiz
Your agent's HTTP tool allows any URL whose string **contains** `api.example.com`. Which URL slips through
to an attacker?

- [ ] `https://api.example.com/v1/users`
- [x] `https://api.example.com.attacker.net/collect`
- [ ] `https://example.com/`
- [ ] `ftp://files.example.org/`

Substring checks on URLs are broken. Parse the URL, extract the host, and compare it with the allowlist as
a whole string (or as a proper subdomain match).
:::

:::quiz
What is the best way to let an agent call a payment API that needs a secret key?

- [ ] Put the key in the system prompt with a warning not to reveal it
- [ ] Store the key in `CLAUDE.md` so every session has it
- [x] Have the tool (or an egress proxy outside the sandbox) add the key to the request; the model never sees it
- [ ] Ask the model to read the key from an environment variable with `Bash`

If the model can see the secret, an injection can extract it. Injecting credentials at the boundary keeps
them out of the context entirely.
:::

:::exercise Confine paths to the workspace {easy}
Canonicalise model-supplied paths and keep them inside the workspace.

**Input:** the first line is `root R`, an absolute, already normalised directory (no trailing `/`). Each
following line is a path from the model.

**Rules**, in order:

1. an empty line: `rejected "" (empty)`
2. if the path contains `%2e` or `%2f` in any letter case: `rejected "PATH" (encoded traversal)`
3. otherwise resolve it: a path not starting with `/` is relative to `R`; split on `/`, drop empty
   segments and `.`, and let `..` remove the previous segment (at the top it does nothing). If the result is
   `R` or below it: `ok RESULT`; otherwise `rejected "PATH" (outside workspace)`

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);   // root R
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

std::string normalise(const std::string& path) {
    std::vector<std::string> parts;
    std::stringstream ss(path);
    for (std::string seg; std::getline(ss, seg, '/');) {
        if (seg.empty() || seg == ".") continue;
        if (seg == "..") {
            if (!parts.empty()) parts.pop_back();
        } else {
            parts.push_back(seg);
        }
    }
    std::string out;
    for (const auto& p : parts) out += "/" + p;
    return out.empty() ? "/" : out;
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::string root = line.substr(5);
    while (std::getline(std::cin, line)) {
        if (line.empty()) {
            std::cout << "rejected \"\" (empty)\n";
            continue;
        }
        std::string lower = line;
        std::transform(lower.begin(), lower.end(), lower.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        if (lower.find("%2e") != std::string::npos || lower.find("%2f") != std::string::npos) {
            std::cout << "rejected \"" << line << "\" (encoded traversal)\n";
            continue;
        }
        std::string p = normalise(line[0] == '/' ? line : root + "/" + line);
        if (p == root || p.rfind(root + "/", 0) == 0) std::cout << "ok " << p << '\n';
        else std::cout << "rejected \"" << line << "\" (outside workspace)\n";
    }
}
```

```hint
Normalise with a stack of segments: push names, pop on `..`. Then check `p == root` or that `p` starts with
`root + "/"`; the trailing slash is what stops `/work/app2` from passing as inside `/work/app`.
```

```stdin
root /work/app
src/main.cpp
./docs/../README.md
/work/app/tests//unit/./a.cpp
../app2/secrets.txt
/etc/passwd
src/%2E%2E/%2e%2e/etc/passwd
```

```expected
ok /work/app/src/main.cpp
ok /work/app/README.md
ok /work/app/tests/unit/a.cpp
rejected "../app2/secrets.txt" (outside workspace)
rejected "/etc/passwd" (outside workspace)
rejected "src/%2E%2E/%2e%2e/etc/passwd" (encoded traversal)
```

```stdin
root /work/app
.
..

/work/app
/work/app/../app/x
../../../../work/app/y
/work/application/z
```

```expected hidden
ok /work/app
rejected ".." (outside workspace)
rejected "" (empty)
ok /work/app
ok /work/app/x
ok /work/app/y
rejected "/work/application/z" (outside workspace)
```
:::

:::exercise Egress allowlist {medium}
Decide which outbound URLs an agent's sandbox may reach.

**Input:** lines `allow HOST` (an exact host) or `allow *.DOMAIN` (any subdomain of `DOMAIN` at any depth, but
**not** `DOMAIN` itself), then a line `---`, then one URL per line.

**Parsing a URL:** `SCHEME://AUTHORITY[/rest]`, where the authority ends at the first `/` (or the end) and may
be `[USERINFO@]HOST[:PORT]`. Hosts are compared lower-case. Check, in order:

1. no `://`, or the scheme (lower-case) is not `https`: `deny URL (scheme)`
2. the authority contains `@`: `deny URL (userinfo)`
3. a port is present and is not `443`: `deny URL (port)`
4. the host consists only of digits and dots: `deny URL (ip literal)`
5. the host matches an allow rule: `allow URL`; otherwise `deny URL (not allowlisted)`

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
#include <algorithm>
#include <cctype>
#include <iostream>
#include <string>
#include <vector>

std::string lower(std::string s) {
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return s;
}

int main() {
    std::vector<std::string> exact, suffixes;
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
        if (line.rfind("allow ", 0) != 0) continue;
        std::string h = lower(line.substr(6));
        if (h.rfind("*.", 0) == 0) suffixes.push_back(h.substr(1));   // keep the leading dot
        else exact.push_back(h);
    }
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        auto sep = line.find("://");
        if (sep == std::string::npos || lower(line.substr(0, sep)) != "https") {
            std::cout << "deny " << line << " (scheme)\n";
            continue;
        }
        std::string rest = line.substr(sep + 3);
        std::string authority = rest.substr(0, rest.find('/'));
        if (authority.find('@') != std::string::npos) {
            std::cout << "deny " << line << " (userinfo)\n";
            continue;
        }
        std::string host = authority;
        auto colon = authority.find(':');
        if (colon != std::string::npos) {
            host = authority.substr(0, colon);
            if (authority.substr(colon + 1) != "443") {
                std::cout << "deny " << line << " (port)\n";
                continue;
            }
        }
        host = lower(host);
        if (!host.empty() && host.find_first_not_of("0123456789.") == std::string::npos) {
            std::cout << "deny " << line << " (ip literal)\n";
            continue;
        }
        bool ok = std::find(exact.begin(), exact.end(), host) != exact.end();
        for (const auto& suf : suffixes)
            ok = ok || (host.size() > suf.size() && host.compare(host.size() - suf.size(), suf.size(), suf) == 0);
        std::cout << (ok ? "allow " : "deny ") << line << (ok ? "" : " (not allowlisted)") << '\n';
    }
}
```

```hint
Store a wildcard rule `*.example.com` as the suffix `.example.com`. A host matches it if it is longer than
the suffix and ends with it, which excludes `example.com` itself and `badexample.com`.
```

```hint
Cut the authority at the first `/` *before* looking for `@` and `:`, so a `@` or `:` in the path doesn't
confuse the parser.
```

```stdin
allow api.example.com
allow *.docs.example.com
---
https://api.example.com/v1/users
https://API.Example.com:443/v1
https://eu.docs.example.com/guide
https://docs.example.com/guide
https://api.example.com.evil.net/collect
https://api.example.com@evil.net/
http://api.example.com/
https://api.example.com:8443/
https://169.254.169.254/latest/meta-data
```

```expected
allow https://api.example.com/v1/users
allow https://API.Example.com:443/v1
allow https://eu.docs.example.com/guide
deny https://docs.example.com/guide (not allowlisted)
deny https://api.example.com.evil.net/collect (not allowlisted)
deny https://api.example.com@evil.net/ (userinfo)
deny http://api.example.com/ (scheme)
deny https://api.example.com:8443/ (port)
deny https://169.254.169.254/latest/meta-data (ip literal)
```

```stdin
allow *.Example.org
---
https://a.b.example.org/x?u=me@there
https://badexample.org/
ftp://a.example.org/
api.example.org/no-scheme
https://example.org
```

```expected hidden
allow https://a.b.example.org/x?u=me@there
deny https://badexample.org/ (not allowlisted)
deny ftp://a.example.org/ (scheme)
deny api.example.org/no-scheme (scheme)
deny https://example.org (not allowlisted)
```
:::

:::exercise Redact secrets from logs {medium}
Scrub secrets from log lines before they are written.

**Input:** lines `secret NAME VALUE` (known secret values), then a line `---`, then log lines.

**Redaction**, applied to each log line in this order:

1. every occurrence of each known secret value becomes `[REDACTED:NAME]` (apply longer values first; ties
   in input order)
2. `sk-ant-` followed by 8 or more characters from `A-Z a-z 0-9 _ -` (take the longest such run) becomes
   `[REDACTED:api_key]`
3. `AKIA` followed by exactly 16 characters from `A-Z 0-9` becomes `[REDACTED:aws_key]`
4. `Bearer ` followed by a run of non-space characters: the run becomes `[REDACTED:token]`
5. `password=` (key in any letter case) followed by a run of characters other than space and `&`: the run
   becomes `[REDACTED:password]` (the key keeps its original case)

Count every replacement. **Output:** the redacted lines, then `redactions: N`.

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
#include <algorithm>
#include <iostream>
#include <regex>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

int count = 0;

std::string replaceAll(const std::string& s, const std::string& from, const std::string& to) {
    std::string out;
    std::size_t pos = 0;
    for (std::size_t p = s.find(from); p != std::string::npos; p = s.find(from, pos)) {
        out += s.substr(pos, p - pos) + to;
        pos = p + from.size();
        ++count;
    }
    return out + s.substr(pos);
}

// Replace every match; `keep` = the number of leading characters of the match to keep.
std::string redact(const std::string& s, const std::regex& re, std::size_t keep, const std::string& label) {
    std::string out;
    auto begin = std::sregex_iterator(s.begin(), s.end(), re);
    std::size_t last = 0;
    for (auto it = begin; it != std::sregex_iterator(); ++it) {
        std::size_t start = static_cast<std::size_t>(it->position());
        out += s.substr(last, start - last) + it->str().substr(0, keep) + "[REDACTED:" + label + "]";
        last = start + static_cast<std::size_t>(it->length());
        ++count;
    }
    return out + s.substr(last);
}

int main() {
    std::vector<std::pair<std::string, std::string>> secrets;   // (value, name)
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
        std::istringstream in(line);
        std::string kw, name, value;
        if (in >> kw >> name >> value && kw == "secret") secrets.emplace_back(value, name);
    }
    std::stable_sort(secrets.begin(), secrets.end(), [](const auto& a, const auto& b) { return a.first.size() > b.first.size(); });
    const std::regex apiKey("sk-ant-[A-Za-z0-9_-]{8,}");
    const std::regex aws("AKIA[A-Z0-9]{16}");
    const std::regex bearer("Bearer [^ ]+");
    const std::regex password("password=[^ &]+", std::regex::icase);
    while (std::getline(std::cin, line)) {
        for (const auto& [value, name] : secrets) line = replaceAll(line, value, "[REDACTED:" + name + "]");
        line = redact(line, apiKey, 0, "api_key");
        line = redact(line, aws, 0, "aws_key");
        line = redact(line, bearer, 7, "token");
        line = redact(line, password, 9, "password");
        std::cout << line << '\n';
    }
    std::cout << "redactions: " << count << '\n';
}
```

```hint
`std::sregex_iterator` walks all matches of a `std::regex` in a string, with `position()` and `length()` for
each, which is all you need to rebuild the line with replacements.
```

```hint
For `Bearer` and `password=`, keep the prefix of the match (7 and 9 characters) and replace only the value.
`std::regex::icase` makes the `password` key case-insensitive.
```

```stdin
secret db_pass hunter2hunter2
secret short hunter2
---
connecting with hunter2hunter2 and hunter2
GET /v1/messages x-api-key=sk-ant-api03-AbC_dEf-123 status=200
aws key AKIAABCDEFGHIJKLMNOP in config
Authorization: Bearer eyJhbGciOi.payload.sig next
login user=bob Password=s3cr3t&remember=1 password=again
```

```expected
connecting with [REDACTED:db_pass] and [REDACTED:short]
GET /v1/messages x-api-key=[REDACTED:api_key] status=200
aws key [REDACTED:aws_key] in config
Authorization: Bearer [REDACTED:token] next
login user=bob Password=[REDACTED:password]&remember=1 password=[REDACTED:password]
redactions: 7
```

```stdin
---
sk-ant-short is too short
AKIAabcdefghijklmnop is lower case
no secrets here
Bearer  double-space
```

```expected hidden
sk-ant-short is too short
AKIAabcdefghijklmnop is lower case
no secrets here
Bearer  double-space
redactions: 0
```
:::
