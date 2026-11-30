---
title: Secrets Management and Runtime Security
summary: Where Kubernetes Secrets really live, encryption at rest and envelope encryption with a KMS, external secret stores, rotation without downtime, handling secrets in C++ processes, and detecting attacks at run time with Falco-style rules over a syscall event stream.
---

## Where a Secret lives

A Kubernetes Secret is an API object stored in **etcd**. Without further configuration it is stored as
base64-encoded plaintext, so it can be read by anyone with:

- RBAC `get`/`list` on secrets in its namespace (lesson 1);
- `create` on pods in its namespace (mount it into a pod you control);
- access to etcd, its backups or its disk snapshots;
- root on a node where a pod using it runs (it is on that node's tmpfs).

Defence therefore has several layers: tight RBAC, Pod Security and admission to control who can run what,
**encryption at rest** for etcd, and keeping the most valuable secrets out of the cluster altogether.

### Encryption at rest and envelope encryption

The API server can encrypt Secrets before writing them to etcd, configured with an
`EncryptionConfiguration`:

```yaml
apiVersion: apiserver.config.k8s.io/v1
kind: EncryptionConfiguration
resources:
  - resources: [secrets]
    providers:
      - kms:
          apiVersion: v2
          name: cloud-kms
          endpoint: unix:///var/run/kmsplugin/socket.sock
      - identity: {}     # still able to read old, unencrypted data during migration
```

The first provider encrypts new writes; all listed providers are tried for reads. A local key such as
`aescbc` in the same config file protects against a stolen etcd backup, but not against someone who can
read the control-plane node's disk. The **KMS** provider uses **envelope encryption**:

1. Each Secret (KMS v2: each key-generation period) is encrypted with a **data encryption key** (DEK),
   generated locally.
2. The DEK itself is encrypted (**wrapped**) by a **key encryption key** (KEK) that never leaves the external
   KMS or HSM, and the wrapped DEK is stored next to the ciphertext.
3. Decryption sends the wrapped DEK to the KMS to unwrap it (cached for performance).

Rotating the KEK in the KMS doesn't require re-encrypting all data, only re-wrapping DEKs; disabling a KEK
makes everything wrapped with it unreadable, which is both a safety feature (crypto-shredding) and a way to
cause an outage. The challenges simulate this bookkeeping.

### External secret stores

Many teams keep the source of truth outside Kubernetes, in HashiCorp Vault or a cloud secret manager, with
its own access policies, audit trail and rotation:

- the **External Secrets Operator** syncs entries from the store into Kubernetes Secrets;
- the **Secrets Store CSI Driver** mounts them directly into pods as files, optionally without creating a
  Secret object at all;
- workloads can also authenticate to the store with their projected service account token (lesson 2) and
  fetch secrets at run time.

For GitOps (module 8), never commit plaintext: use encrypted files (SOPS, Sealed Secrets) or references to an
external store.

## Rotation without downtime

Credentials should be **short-lived** where possible (dynamic database credentials from Vault, cloud
tokens from workload identity) and rotated regularly where not. Rotating a static secret safely needs an
**overlap**:

1. Create the new credential while the old one stays valid (databases and APIs usually support two active
   passwords or keys for this reason).
2. Roll it out to every consumer (update the Secret; restart or reload the consumers).
3. Verify nothing uses the old one any more (logs, metrics), then revoke it.

Doing step 3 before step 2 finishes is an outage; skipping step 3 leaves a leaked credential valid forever.

## Secrets inside a C++ process

- Prefer **files** (a mounted volume, reloaded on change) over environment variables: environment variables
  are inherited by child processes, show up in `/proc/<pid>/environ`, crash reporters and debug dumps, and
  can't be rotated without a restart.
- Keep secret values out of logs, exception messages and metrics labels (module 8 builds a redactor).
- Minimise copies: every `std::string` copy is another heap buffer holding the secret. When you are done,
  overwrite buffers with a function the optimiser can't remove (`explicit_bzero`, `OPENSSL_cleanse`, or a
  loop through a `volatile` pointer); a plain `memset` before `free` may be optimised away.

## Runtime security

Everything so far prevents bad things from being deployed. **Runtime security** detects bad things that
happen anyway: an exploited service spawning a shell, a container reading `/etc/shadow`, a crypto miner
connecting to a mining pool. Tools such as **Falco** and **Tetragon** watch system calls (through eBPF) on
every node, enrich each event with container and Kubernetes metadata, and match it against rules:

```yaml
- list: shell_binaries
  items: [bash, sh, zsh, dash, ash]

- rule: Terminal shell in container
  desc: A shell was started inside a container
  condition: >
    evt.type = execve and container.id != host
    and proc.name in (shell_binaries)
  output: >
    Shell spawned (user=%user.name container=%container.name
    image=%container.image.repository cmdline=%proc.cmdline)
  priority: WARNING
```

```cpp run
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

using Event = std::map<std::string, std::string>;

int main() {
    const std::set<std::string> shells = {"bash", "sh", "zsh", "dash", "ash"};
    std::vector<Event> events = {
        {{"evt.type", "execve"}, {"container.id", "host"}, {"proc.name", "bash"}},
        {{"evt.type", "execve"}, {"container.id", "3f2a"}, {"proc.name", "server"}},
        {{"evt.type", "execve"}, {"container.id", "3f2a"}, {"proc.name", "sh"}},
        {{"evt.type", "openat"}, {"container.id", "3f2a"}, {"proc.name", "sh"}},
    };
    for (std::size_t i = 0; i < events.size(); ++i) {
        Event& e = events[i];
        bool match = e["evt.type"] == "execve" && e["container.id"] != "host" && shells.count(e["proc.name"]);
        std::cout << "event " << i << ": " << (match ? "ALERT shell in container " + e["container.id"] : "ok") << '\n';
    }
}
```

```output
event 0: ok
event 1: ok
event 2: ALERT shell in container 3f2a
event 3: ok
```

Good runtime rules for a C++ service follow from its expected behaviour, which is narrow: it runs one
binary, opens a known set of files, listens on one port and connects to a few dependencies. Anything else
(an `execve` of a shell, writes under `/usr` or `/etc`, a connection to an unexpected port, `ptrace`) is worth
an alert. A distroless, read-only container makes the rules both simpler and less noisy.

Detection needs **response**: alerts go to an on-call system or SIEM with the pod, image and node attached;
automated responses can label, isolate (a quarantine NetworkPolicy), or delete the pod. Combine syscall
detection with the API server's **audit log**, which records who did what through the API (an unexpected
`kubectl exec`, a new ClusterRoleBinding, reads of many Secrets).

Expect to tune: most first-week alerts are legitimate behaviour (an init script running `sh`, a health check
calling `curl`). Add narrow **exceptions** (this image, this process, this parent) rather than disabling a
rule.

:::quiz
Secrets are encrypted at rest with the `kms` v2 provider. An attacker copies the etcd data directory from a
backup. What can they read?

- [ ] All Secret values, since the DEKs are stored next to the data
- [x] Nothing useful, unless they can also get the KMS to unwrap the DEKs
- [ ] Only Secrets created before encryption was enabled
- [ ] The values, because base64 is reversible

The DEKs are stored **wrapped** by a KEK that never leaves the KMS. (Secrets written before encryption was
enabled stay plaintext until rewritten, which is why you re-write all Secrets after enabling it; the
attacker would get those, so "only Secrets created before" is a real risk, but not "all".)
:::

:::quiz
Why is a mounted secret file generally preferable to an environment variable for a C++ service?

- [x] Files can be updated in place for rotation; environment variables need a restart
- [x] Environment variables are inherited by child processes and exposed through `/proc/<pid>/environ`
- [ ] Files are encrypted by the kubelet
- [ ] Environment variables are limited to 64 bytes

Mounted secrets live on tmpfs and are not encrypted by the kubelet, but they avoid inheritance and support
rotation without restarts.
:::

:::exercise Secret scanner {easy}
Scan configuration text for things that look like leaked credentials, before they reach a Git repository or
an image layer.

**Input:** arbitrary text lines.

**Rules,** checked in this order on every line (a line can trigger several rules, each at most once):

- `aws-access-key-id`: the text `AKIA` followed by exactly 16 characters from `A-Z0-9`, not preceded or
  followed by another `A-Z0-9` character
- `private-key`: the line contains `-----BEGIN ` and `PRIVATE KEY-----`
- `password-assignment`: a key containing `password`, `passwd` or `secret` (case-insensitive), then
  optional spaces, `=` or `:`, optional spaces, and a value that is not empty, doesn't start with `${` or `<`,
  and (after removing surrounding quotes) is not empty
- `jwt`: a word starting with `eyJ` made of three non-empty parts separated by `.`, using only `A-Z a-z 0-9 -
  _` in each part

**Output:** `line N: RULE` for each finding (lines numbered from 1), then `N finding(s)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    int findings = 0;
    while (std::getline(std::cin, line)) {
    }
    std::cout << findings << " finding(s)\n";
}
```

```cpp solution
#include <iostream>
#include <regex>
#include <string>

int main() {
    const std::regex aws(R"((^|[^A-Z0-9])AKIA[A-Z0-9]{16}([^A-Z0-9]|$))");
    const std::regex pass(R"(([A-Za-z0-9_.-]*(password|passwd|secret)[A-Za-z0-9_.-]*)\s*[=:]\s*(\S.*)?$)", std::regex::icase);
    const std::regex jwt(R"((^|[^A-Za-z0-9_-])eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)");
    std::string line;
    int n = 0, findings = 0;
    while (std::getline(std::cin, line)) {
        ++n;
        auto report = [&](const char* rule) { std::cout << "line " << n << ": " << rule << '\n'; ++findings; };
        if (std::regex_search(line, aws)) report("aws-access-key-id");
        if (line.find("-----BEGIN ") != std::string::npos && line.find("PRIVATE KEY-----") != std::string::npos) report("private-key");
        std::smatch m;
        if (std::regex_search(line, m, pass) && m[3].matched) {
            std::string v = m[3].str();
            while (!v.empty() && (v.back() == ' ' || v.back() == '\t')) v.pop_back();
            bool placeholder = v.rfind("${", 0) == 0 || v.rfind("<", 0) == 0;
            if (v.size() >= 2 && (v.front() == '"' || v.front() == '\'') && v.back() == v.front()) v = v.substr(1, v.size() - 2);
            if (!placeholder && !v.empty()) report("password-assignment");
        }
        if (std::regex_search(line, jwt)) report("jwt");
    }
    std::cout << findings << " finding(s)\n";
}
```

```hint
`std::regex` is fine here. For "not preceded or followed by", match `(^|[^A-Z0-9])` before and
`([^A-Z0-9]|$)` after the key.
```

```hint
For the password rule, capture the value as a group and examine it in C++ afterwards: placeholders and
empty quoted strings are easier to reject in code than in the pattern.
```

```stdin
# fake values for testing only
aws_access_key_id = AKIAEXAMPLEFAKEKEY00
db_password: "not-a-real-password"
DB_PASSWORD=${DB_PASSWORD}
smtp_secret = <set me>
api_secret=''
-----BEGIN OPENSSH PRIVATE KEY-----
token: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.c2lnbmF0dXJlLWZha2U
version: 1.2.3
```

```expected
line 2: aws-access-key-id
line 3: password-assignment
line 7: private-key
line 8: jwt
4 finding(s)
```

```stdin
XAKIAEXAMPLEFAKEKEY00
AKIAEXAMPLEFAKEKEY001
key=AKIAEXAMPLEFAKEKEY00;passwd=hunter2-fake
eyJ.only.
```

```expected hidden
line 3: aws-access-key-id
line 3: password-assignment
2 finding(s)
```
:::

:::exercise Secret rotation planner {medium}
Simulate a dual-credential rotation schedule and catch rotations that would cause outages or leave stale
credentials valid.

**Input:** `policy maxAge A notice N overlap O` (days), then `secret NAME created DAY` lines (version `v1`
active, created on that day), then events `DAY rollout NAME` (all consumers of `NAME` now use its newest
version), and finally `simulate FROM TO`.

**Each day** `d` from `FROM` to `TO`, for each secret in name order, in this order:

1. **Rollout** events for this day: if the secret has a pending version, it becomes active
   (`day d: NAME consumers switched to vK`), and the old active version becomes *previous*, valid until day
   `d + O`. Without a pending version print `day d: NAME rollout ignored (nothing pending)`.
2. **Revoke:** if there is a previous version and `d >= its valid-until day`:
   `day d: NAME revoke vK`.
3. **Create:** if there is no pending version and the active version's age (`d - created`) is
   `>= A - N`: create the next version as pending, `day d: NAME create vK (vJ expires day X)` where
   `X = created + A`.
4. **Expiry:** if the active version's age is `>= A` and the secret hasn't alerted for this version yet:
   `day d: NAME ALERT vJ expired while still in use`.

A newly active version's creation day is the day it was created as pending.

**Output:** those lines, then for each secret `NAME: active vK, pending vK|none, previous vK|none`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <utility>

struct Secret {
    int active = 1, pending = 0, previous = 0;
    long activeCreated = 0, pendingCreated = 0, previousUntil = 0;
    int alerted = 0;
};

int main() {
    std::string word;
    long maxAge = 0, notice = 0, overlap = 0, from = 0, to = -1;
    std::map<std::string, Secret> secrets;
    std::set<std::pair<long, std::string>> rollouts;
    while (std::cin >> word) {
        if (word == "policy") std::cin >> word >> maxAge >> word >> notice >> word >> overlap;
        else if (word == "secret") {
            std::string name;
            long day;
            std::cin >> name >> word >> day;
            secrets[name].activeCreated = day;
        } else if (word == "simulate") std::cin >> from >> to;
        else {
            long day = std::stol(word);
            std::string name;
            std::cin >> word >> name;
            rollouts.insert({day, name});
        }
    }
    for (long d = from; d <= to; ++d) {
        for (auto& [name, s] : secrets) {
            if (rollouts.count({d, name})) {
                if (s.pending) {
                    std::cout << "day " << d << ": " << name << " consumers switched to v" << s.pending << '\n';
                    s.previous = s.active;
                    s.previousUntil = d + overlap;
                    s.active = s.pending;
                    s.activeCreated = s.pendingCreated;
                    s.pending = 0;
                } else {
                    std::cout << "day " << d << ": " << name << " rollout ignored (nothing pending)\n";
                }
            }
            if (s.previous && d >= s.previousUntil) {
                std::cout << "day " << d << ": " << name << " revoke v" << s.previous << '\n';
                s.previous = 0;
            }
            if (!s.pending && d - s.activeCreated >= maxAge - notice) {
                s.pending = s.active + 1;
                s.pendingCreated = d;
                std::cout << "day " << d << ": " << name << " create v" << s.pending << " (v" << s.active
                          << " expires day " << s.activeCreated + maxAge << ")\n";
            }
            if (d - s.activeCreated >= maxAge && s.alerted != s.active) {
                s.alerted = s.active;
                std::cout << "day " << d << ": " << name << " ALERT v" << s.active << " expired while still in use\n";
            }
        }
    }
    for (const auto& [name, s] : secrets) {
        std::cout << name << ": active v" << s.active << ", pending ";
        if (s.pending) std::cout << 'v' << s.pending; else std::cout << "none";
        std::cout << ", previous ";
        if (s.previous) std::cout << 'v' << s.previous; else std::cout << "none";
        std::cout << '\n';
    }
}
```

```hint
Keep, per secret, three version slots (active, pending, previous) and the days that matter for each. Each
rule is then a few lines that move numbers between the slots.
```

```stdin
policy maxAge 30 notice 5 overlap 2
secret db-password created 0
secret api-token created 10
27 rollout db-password
36 rollout api-token
simulate 0 45
```

```expected
day 25: db-password create v2 (v1 expires day 30)
day 27: db-password consumers switched to v2
day 29: db-password revoke v1
day 35: api-token create v2 (v1 expires day 40)
day 36: api-token consumers switched to v2
day 38: api-token revoke v1
api-token: active v2, pending none, previous none
db-password: active v2, pending none, previous none
```

```stdin
policy maxAge 10 notice 3 overlap 0
secret k created 0
3 rollout k
simulate 0 12
```

```expected hidden
day 3: k rollout ignored (nothing pending)
day 7: k create v2 (v1 expires day 10)
day 10: k ALERT v1 expired while still in use
k: active v1, pending v2, previous none
```
:::

:::exercise Runtime detection rule engine {hard}
Build a small Falco-style engine: rules with boolean conditions over event fields, lists, output fields and
exceptions, evaluated against a stream of syscall events.

**Input:**

- `list NAME a,b,c`
- `rule NAME PRIORITY FIELDS : CONDITION`, where `FIELDS` is a comma-separated list of fields to print
- `except RULE field=value ...`: suppress the rule's alerts for events where **all** these fields have these
  values
- events: `TIME field=value field=value ...` (`TIME` is an integer; values contain no spaces)

**Condition language** (tokens separated by spaces): comparisons `FIELD = V`, `FIELD != V`,
`FIELD in (a,b,c)`, `FIELD in LISTNAME`, `FIELD startswith V`, `FIELD contains V`, combined with `not`,
`and`, `or` (precedence `not` > `and` > `or`, left to right; no parentheses other than in `in` lists). A
comparison on a field the event doesn't have is **false**, even for `!=`.

**Output:** for each event, for each rule in input order that matches and isn't suppressed:
`TIME PRIORITY RULE: f1=v1 f2=v2 ...` using the rule's output fields (`<NA>` for a missing field). Finally
`N alert(s), M suppressed`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "0 alert(s), 0 suppressed\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

using Event = std::map<std::string, std::string>;
std::map<std::string, std::set<std::string>> lists;

std::set<std::string> splitSet(const std::string& s) {
    std::set<std::string> out;
    std::istringstream in(s);
    for (std::string x; std::getline(in, x, ',');) out.insert(x);
    return out;
}

struct Parser {
    const std::vector<std::string>& t;
    const Event& e;
    std::size_t i = 0;

    bool expr() {
        bool v = term();
        while (i < t.size() && t[i] == "or") { ++i; bool r = term(); v = v || r; }
        return v;
    }
    bool term() {
        bool v = factor();
        while (i < t.size() && t[i] == "and") { ++i; bool r = factor(); v = v && r; }
        return v;
    }
    bool factor() {
        if (t[i] == "not") { ++i; return !factor(); }
        const std::string& field = t[i];
        const std::string& op = t[i + 1];
        const std::string& val = t[i + 2];
        i += 3;
        auto it = e.find(field);
        if (it == e.end()) return false;
        const std::string& x = it->second;
        if (op == "=") return x == val;
        if (op == "!=") return x != val;
        if (op == "startswith") return x.rfind(val, 0) == 0;
        if (op == "contains") return x.find(val) != std::string::npos;
        if (op == "in") {
            if (val.front() == '(') return splitSet(val.substr(1, val.size() - 2)).count(x) > 0;
            return lists[val].count(x) > 0;
        }
        return false;
    }
};

struct Rule {
    std::string name, priority;
    std::vector<std::string> fields, cond;
    std::vector<Event> exceptions;
};

int main() {
    std::vector<Rule> rules;
    std::string line;
    int alerts = 0, suppressed = 0;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "list") {
            std::string name, items;
            in >> name >> items;
            lists[name] = splitSet(items);
        } else if (first == "rule") {
            Rule r;
            std::string fields, colon;
            in >> r.name >> r.priority >> fields >> colon;
            std::istringstream fs(fields);
            for (std::string f; std::getline(fs, f, ',');) r.fields.push_back(f);
            for (std::string tok; in >> tok;) r.cond.push_back(tok);
            rules.push_back(r);
        } else if (first == "except") {
            std::string name;
            in >> name;
            Event ex;
            for (std::string kv; in >> kv;) ex[kv.substr(0, kv.find('='))] = kv.substr(kv.find('=') + 1);
            for (Rule& r : rules)
                if (r.name == name) r.exceptions.push_back(ex);
        } else {
            Event e;
            for (std::string kv; in >> kv;) e[kv.substr(0, kv.find('='))] = kv.substr(kv.find('=') + 1);
            for (const Rule& r : rules) {
                Parser p{r.cond, e};
                if (!p.expr()) continue;
                bool skip = false;
                for (const Event& ex : r.exceptions) {
                    bool all = true;
                    for (const auto& [k, v] : ex) {
                        auto it = e.find(k);
                        all = all && it != e.end() && it->second == v;
                    }
                    skip = skip || all;
                }
                if (skip) { ++suppressed; continue; }
                ++alerts;
                std::cout << first << ' ' << r.priority << ' ' << r.name << ':';
                for (const auto& f : r.fields) {
                    auto it = e.find(f);
                    std::cout << ' ' << f << '=' << (it == e.end() ? "<NA>" : it->second);
                }
                std::cout << '\n';
            }
        }
    }
    std::cout << alerts << " alert(s), " << suppressed << " suppressed\n";
}
```

```hint
A recursive-descent parser with three functions (`expr` for `or`, `term` for `and`, `factor` for `not` and
comparisons) handles the precedence. Every comparison is exactly three tokens.
```

```hint
Evaluate both sides of `and`/`or` even when the result is already known (or be careful to still advance
the token position): if you short-circuit with `v && factor()`, the parser stops consuming tokens.
```

```stdin
list shells bash,sh,zsh,dash
list sensitive /etc/shadow,/etc/sudoers
rule shell_in_container WARNING container,proc,parent : evt = execve and container != host and proc in shells
rule read_sensitive CRITICAL container,proc,file : evt = open and file in sensitive
rule write_below_etc ERROR container,proc,file : evt = open and mode = write and file startswith /etc/ and not proc in (dpkg,apt)
rule unexpected_outbound NOTICE container,proc,dest : evt = connect and container != host and not dest startswith 10. and not port = 443
except shell_in_container container=web parent=entrypoint.sh
100 evt=execve container=web proc=sh parent=entrypoint.sh
101 evt=execve container=web proc=bash parent=server
102 evt=open container=web proc=bash file=/etc/shadow mode=read
103 evt=open container=web proc=bash file=/etc/passwd mode=write
104 evt=connect container=web proc=bash dest=203.0.113.50 port=4444
105 evt=connect container=web proc=server dest=10.0.1.30 port=5432
106 evt=execve container=host proc=bash parent=sshd
107 evt=open container=builder proc=apt file=/etc/apt/sources.list mode=write
```

```expected
101 WARNING shell_in_container: container=web proc=bash parent=server
102 CRITICAL read_sensitive: container=web proc=bash file=/etc/shadow
103 ERROR write_below_etc: container=web proc=bash file=/etc/passwd
104 NOTICE unexpected_outbound: container=web proc=bash dest=203.0.113.50
4 alert(s), 1 suppressed
```

```stdin
rule any_or ERROR a,b : x = 1 or y = 2 and z = 3
rule missing NOTICE a : a != 1
rule nested INFO a : not not a contains bc
1 x=1 a=abc
2 y=2 z=4
3 y=2 z=3 a=1
4 b=7
```

```expected hidden
1 ERROR any_or: a=abc b=<NA>
1 NOTICE missing: a=abc
1 INFO nested: a=abc
3 ERROR any_or: a=1 b=<NA>
4 alert(s), 0 suppressed
```
```stdin
list pkg apt,dpkg,rpm
rule pkg_mgmt ERROR container,proc : evt = execve and proc in pkg and container != host
rule ptrace CRITICAL container,proc,target : evt = ptrace
except pkg_mgmt container=builder
except ptrace proc=gdb
1 evt=execve proc=apt container=web
2 evt=execve proc=apt container=builder
3 evt=ptrace proc=gdb container=web target=1
4 evt=ptrace proc=evil container=web
```

```expected hidden
1 ERROR pkg_mgmt: container=web proc=apt
4 CRITICAL ptrace: container=web proc=evil target=<NA>
2 alert(s), 2 suppressed
```

:::
