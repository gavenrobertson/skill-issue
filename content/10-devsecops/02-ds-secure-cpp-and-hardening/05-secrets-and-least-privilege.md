---
title: Secrets, Constant Time and Least Privilege
summary: Timing side channels and constant-time comparison, keeping secrets out of logs, core dumps and freed memory, and running a process with the least privilege it needs - dropping root in the right order, capabilities, no_new_privs and seccomp.
---

The previous lessons were about not letting attackers corrupt your program. This one is about what they
can learn from it and what they can do with it if they get in anyway: leaking secrets through timing,
logs and memory, and limiting the damage of a compromise through least privilege.

## Timing side channels and constant-time comparison

Suppose a server checks an API token or an HMAC with `memcmp` or `==`. Those return as soon as they find
the first differing byte, so a guess with a correct first byte takes slightly longer than one without.
Measured over many requests, that difference lets an attacker recover the secret **one byte at a time**:
256 guesses per byte instead of 256^32 for the whole thing.

The fix is a comparison whose running time does not depend on *where* the inputs differ: always touch every
byte and combine the differences with bitwise OR.

```cpp run
#include <cstddef>
#include <iostream>
#include <string>

// Counts how many bytes each strategy examines, standing in for elapsed time.
int earlyExitWork(const std::string& secret, const std::string& guess) {
    int work = 0;
    for (std::size_t i = 0; i < secret.size(); ++i) {
        ++work;
        if (secret[i] != guess[i]) break;   // leaks the length of the matching prefix
    }
    return work;
}

bool constantTimeEqual(const std::string& a, const std::string& b, int& work) {
    if (a.size() != b.size()) return false;   // the length of a token or MAC is not secret
    unsigned char diff = 0;
    for (std::size_t i = 0; i < a.size(); ++i) {
        ++work;
        diff |= static_cast<unsigned char>(a[i] ^ b[i]);
    }
    return diff == 0;
}

int main() {
    const std::string secret = "c0ffee42";
    for (std::string guess : {"00000000", "c0000000", "c0ff0000", "c0ffee42"}) {
        int ct = 0;
        bool ok = constantTimeEqual(secret, guess, ct);
        std::cout << guess << ": early-exit work " << earlyExitWork(secret, guess) << ", constant-time work "
                  << ct << (ok ? " (match)" : "") << '\n';
    }
}
```

```output
00000000: early-exit work 1, constant-time work 8
c0000000: early-exit work 3, constant-time work 8
c0ff0000: early-exit work 5, constant-time work 8
c0ffee42: early-exit work 8, constant-time work 8 (match)
```

In production use a vetted primitive: `CRYPTO_memcmp` (OpenSSL), `sodium_memcmp` (libsodium), or your
crypto library's MAC verification function, which already compares in constant time. Compilers are clever
enough to turn a hand-written loop back into an early exit in some cases, which is why libraries implement
these carefully (and test them).

> **Tip:** Better still, avoid comparing secrets at all where you can: store and compare a hash of an API
> token, or verify a signature. But any comparison of a secret against attacker input should be constant
> time.

## Keeping secrets secret

Secrets leak through more channels than the network:

- **Logs.** A debug line that prints a request with its `Authorization` header, a config dump with the
  database password, an exception message containing a connection string. Redact at the logging layer by
  key name and by pattern, so one careless `log(request)` doesn't leak.
- **Memory after use.** Freed memory isn't cleared; a later bug that leaks heap contents (Heartbleed) or a
  core dump will contain old keys. Clear secret buffers when done. A plain `memset` right before `free` can
  be **removed by the optimizer** as a dead store; use `explicit_bzero` (glibc, BSD), `memset_s`,
  `OPENSSL_cleanse`, `sodium_memzero`, or write through a `volatile` pointer.
- **Copies.** `std::string` and `std::vector` reallocate and copy as they grow, leaving old copies behind;
  for secrets, reserve the final size up front or use a fixed-size buffer type that wipes in its
  destructor.
- **Core dumps and swap.** `prctl(PR_SET_DUMPABLE, 0)` or `setrlimit(RLIMIT_CORE, 0)` disables core dumps
  for processes holding keys; `mlock` keeps pages out of swap.
- **The environment and the command line.** `/proc/<pid>/cmdline` is readable by other users; environment
  variables are inherited by every child process. Prefer files with tight permissions, or a secrets
  manager, mounted for the process that needs them.

```cpp
void wipe(void* p, std::size_t n) {
    volatile unsigned char* v = static_cast<volatile unsigned char*>(p);
    while (n--) *v++ = 0;              // volatile stores may not be optimized away
}
```

## Least privilege for a process

Assume that one day an attacker *will* execute code inside your process. What they can do then is exactly
what the process is allowed to do. Shrink it:

**Don't run as root.** If you need root only to bind port 443 or read a key file, do those things at
startup and then **drop privileges** permanently. The order matters:

```cpp
// after bind() and opening the key file, while still root:
if (setgroups(0, nullptr) != 0) die("setgroups");   // 1. drop supplementary groups
if (setgid(app_gid) != 0) die("setgid");             // 2. group first: needs root
if (setuid(app_uid) != 0) die("setuid");             // 3. user last: after this, no way back
if (setuid(0) == 0) die("could regain root");        // 4. verify the drop is permanent
```

Calling `setuid` first would leave you unable to call `setgid` (that needs root), so the process would keep
group 0. Forgetting `setgroups` keeps supplementary groups such as `docker` or `disk`. And **always check
the return values**: a failed `setuid` that is ignored means the server keeps running as root.

Better than dropping root is never having it: **Linux capabilities** split root into pieces, so a server
that only needs low ports gets `CAP_NET_BIND_SERVICE` and nothing else (systemd's `AmbientCapabilities=`,
Kubernetes' `securityContext.capabilities`).

**Reduce what the kernel will do for you:**

- `prctl(PR_SET_NO_NEW_PRIVS, 1)` guarantees that `execve` can never grant more privileges (setuid
  binaries stop working), and is required for unprivileged seccomp.
- **seccomp-bpf** filters system calls: a parser process that only needs `read`, `write` and `exit` can be
  forbidden from calling `execve`, `socket` or `ptrace` at all. You will evaluate seccomp-style filters in
  the challenges.
- **Landlock** (Linux 5.13+) lets an unprivileged process restrict its own file-system access.

Service managers make these one-liners, which is usually the right place for them:

```ini
[Service]
User=orders
NoNewPrivileges=yes
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
SystemCallFilter=@system-service
SystemCallErrorNumber=EPERM
```

Containers and Kubernetes give you the same controls (`runAsNonRoot`, dropped capabilities, read-only root
file systems, seccomp profiles), which part 2 of this track covers in depth.

:::quiz
Why can `memset(key, 0, sizeof key); free(key);` leave the key in memory?

- [ ] `memset` can't write zeros
- [x] the compiler may delete the memset as a dead store, because the memory is never read again before being freed
- [ ] `free` restores the old contents
- [ ] it can't; this is the correct way to wipe secrets

Removing stores to memory that is about to die is a legal optimization. `explicit_bzero`, `memset_s` and
volatile writes exist precisely to prevent it.
:::

:::quiz
A daemon running as root must end up as user 1000, group 1000. Which order is correct?

- [ ] `setuid(1000)`, `setgid(1000)`, `setgroups(0, nullptr)`
- [ ] `setgid(1000)`, `setuid(1000)`
- [x] `setgroups(0, nullptr)`, `setgid(1000)`, `setuid(1000)`, then check that `setuid(0)` fails
- [ ] `setuid(1000)` alone, because the group doesn't matter

Supplementary groups and the group ID can only be changed while still root, so they go first, and the
final check proves the drop can't be undone.
:::

:::exercise Constant-time token check {easy}
Check candidate API tokens against the expected one without leaking timing information.

**Input:** the first line is the expected token. Each following line is a candidate.

**Output:** `accept` or `reject` per candidate. A candidate of a different length is rejected (the length
is public); otherwise compare **every** byte, combining differences with `|=`, and decide only after the
loop.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string expected, candidate;
    std::getline(std::cin, expected);
    while (std::getline(std::cin, candidate)) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>

bool constantTimeEqual(const std::string& a, const std::string& b) {
    if (a.size() != b.size()) return false;
    unsigned char diff = 0;
    for (std::size_t i = 0; i < a.size(); ++i) diff |= static_cast<unsigned char>(a[i] ^ b[i]);
    return diff == 0;
}

int main() {
    std::string expected, candidate;
    std::getline(std::cin, expected);
    while (std::getline(std::cin, candidate)) std::cout << (constantTimeEqual(expected, candidate) ? "accept" : "reject") << '\n';
}
```

```hint
`diff |= a[i] ^ b[i]` stays 0 only if every pair of bytes is equal. No `break`, no early `return` inside
the loop.
```

```stdin
tok_3f9a1c7e
tok_3f9a1c7e
tok_3f9a1c7f
tok_3f9a
```

```expected
accept
reject
reject
```

```stdin
s3cr3t
S3cr3t
s3cr3t 
s3cr3t
s3cr3s
```

```expected hidden
reject
reject
accept
reject
```

```checks
must \|= :: Combine the byte differences with |=.
must \^ :: XOR the bytes to find differences.
mustnot \bbreak\b :: Don't stop early: touch every byte.
mustnot \b(memcmp|strcmp|compare)\b :: Library comparisons exit early.
```
:::

:::exercise Log redactor {medium}
Redact secrets from log lines before they are written.

**Input:** log lines. Split each line into tokens on single spaces (keep the spaces: output tokens are
joined with single spaces again).

**Rules**, applied to each token:

1. If the previous token is exactly `Bearer`, replace the token with `[REDACTED]`.
2. If the token has the form `KEY=VALUE` (first `=`; `KEY` non-empty) and the lowercase `KEY` is one of
   `password`, `passwd`, `secret`, `token`, `api_key`, `apikey`, `authorization`, or ends with `_token` or
   `_secret`, replace `VALUE` with `[REDACTED]` (keep the key as written).
3. Otherwise, if the token, or the `VALUE` part of a `KEY=VALUE` token, is exactly `AKIA` followed by 16
   characters from `A-Z` and `0-9` (an AWS access key ID), replace it with `[REDACTED-AWS-KEY]`.

**Output:** each redacted line, then `redacted N values in M lines` (`M` = lines with at least one
redaction).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << line << '\n';
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <set>
#include <string>
#include <vector>

bool isAwsKey(const std::string& s) {
    if (s.size() != 20 || s.rfind("AKIA", 0) != 0) return false;
    for (std::size_t i = 4; i < s.size(); ++i)
        if (!(std::isupper(static_cast<unsigned char>(s[i])) || std::isdigit(static_cast<unsigned char>(s[i])))) return false;
    return true;
}

bool sensitiveKey(std::string k) {
    static const std::set<std::string> keys = {"password", "passwd", "secret", "token", "api_key", "apikey", "authorization"};
    for (char& c : k) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    auto endsWith = [&](const std::string& suf) { return k.size() >= suf.size() && k.compare(k.size() - suf.size(), suf.size(), suf) == 0; };
    return keys.count(k) || endsWith("_token") || endsWith("_secret");
}

int main() {
    std::string line;
    int values = 0, lines = 0;
    while (std::getline(std::cin, line)) {
        std::vector<std::string> toks;
        std::size_t start = 0;
        while (true) {
            auto sp = line.find(' ', start);
            toks.push_back(line.substr(start, sp == std::string::npos ? std::string::npos : sp - start));
            if (sp == std::string::npos) break;
            start = sp + 1;
        }
        int before = values;
        for (std::size_t i = 0; i < toks.size(); ++i) {
            std::string& t = toks[i];
            if (i > 0 && toks[i - 1] == "Bearer") { t = "[REDACTED]"; ++values; continue; }
            auto eq = t.find('=');
            if (eq != std::string::npos && eq > 0) {
                std::string key = t.substr(0, eq), value = t.substr(eq + 1);
                if (sensitiveKey(key)) { t = key + "=[REDACTED]"; ++values; continue; }
                if (isAwsKey(value)) { t = key + "=[REDACTED-AWS-KEY]"; ++values; continue; }
            } else if (isAwsKey(t)) {
                t = "[REDACTED-AWS-KEY]";
                ++values;
            }
        }
        if (values > before) ++lines;
        for (std::size_t i = 0; i < toks.size(); ++i) std::cout << (i ? " " : "") << toks[i];
        std::cout << '\n';
    }
    std::cout << "redacted " << values << " values in " << lines << " lines\n";
}
```

```hint
Split on single spaces yourself (an `std::istringstream` would collapse repeated spaces, and the output
must keep them). Then walk the tokens with an index so you can look at `toks[i - 1]`.
```

```stdin
login user=alice password=hunter2 ok
GET /api Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.fake.sig
config db_host=10.0.0.5 DB_SECRET=s3cr3t aws_key=AKIAEXAMPLEEXAMPLE00
nothing to see here
```

```expected
login user=alice password=[REDACTED] ok
GET /api Authorization: Bearer [REDACTED]
config db_host=10.0.0.5 DB_SECRET=[REDACTED] aws_key=[REDACTED-AWS-KEY]
nothing to see here
redacted 4 values in 3 lines
```

```stdin
key AKIAEXAMPLEEXAMPLE00 and AKIAexampleEXAMPLE0 and AKIAEXAMPLEEXAMPLE001
refresh_token=abc Token=xyz =oops mytoken=fine
Bearer
x Bearer  y
```

```expected hidden
key [REDACTED-AWS-KEY] and AKIAexampleEXAMPLE0 and AKIAEXAMPLEEXAMPLE001
refresh_token=[REDACTED] Token=[REDACTED] =oops mytoken=fine
Bearer
x Bearer [REDACTED] y
redacted 4 values in 3 lines
```
:::

:::exercise Privilege drop auditor {medium}
Audit the startup sequence of a daemon (as a list of simulated system calls) for privilege mistakes.

**Input:** one call per line. The process starts as root: uid 0, gid 0, with supplementary groups.

| Call | Effect |
| --- | --- |
| `bind PORT` | opens a listening socket |
| `setgroups` | drops supplementary groups |
| `setgid N` | sets the gid (fails unless uid is 0) |
| `setuid N` | sets the uid (to 0 only if uid is 0) |
| `no_new_privs` | sets the no-new-privileges flag |
| `chroot DIR`, `chdir DIR` | change root or directory |
| `exec PROG` | executes a program |
| `serve` | starts handling requests |

**Findings** (line numbers start at 1), checked for each call in this order:

- `bind P` with `P < 1024` when uid is not 0: `error line N: bind to privileged port P without root`
- `setgid` when uid is not 0: `error line N: setgid after dropping root (call fails)` (the gid doesn't change)
- `setuid X` with `X != 0` while uid is 0: `error line N: setuid without setgroups` if groups were not
  dropped, and `error line N: setuid while gid is still 0` if gid is 0 (both may apply)
- `setuid 0` when uid is not 0: `error line N: attempt to regain root` (the uid doesn't change)
- `chroot` not **immediately** followed by `chdir /`: `error line N: chroot without chdir /`
- `exec` without an earlier `no_new_privs`: `warning line N: exec without no_new_privs`
- `serve` while uid is 0: `error line N: serving requests as root`

**Output:** the findings in order, then `final uid U gid G`, then `E errors, W warnings`.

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

int main() {
    std::vector<std::string> lines;
    for (std::string l; std::getline(std::cin, l);) lines.push_back(l);
    long long uid = 0, gid = 0;
    bool groupsDropped = false, nnp = false;
    int errors = 0, warnings = 0;
    auto error = [&](std::size_t n, const std::string& msg) { std::cout << "error line " << n << ": " << msg << '\n'; ++errors; };
    for (std::size_t i = 0; i < lines.size(); ++i) {
        std::istringstream in(lines[i]);
        std::string call, arg;
        if (!(in >> call)) continue;
        in >> arg;
        std::size_t n = i + 1;
        if (call == "bind") {
            if (std::stoll(arg) < 1024 && uid != 0) error(n, "bind to privileged port " + arg + " without root");
        } else if (call == "setgroups") {
            if (uid == 0) groupsDropped = true;
        } else if (call == "setgid") {
            if (uid != 0) error(n, "setgid after dropping root (call fails)");
            else gid = std::stoll(arg);
        } else if (call == "setuid") {
            long long x = std::stoll(arg);
            if (uid == 0 && x != 0) {
                if (!groupsDropped) error(n, "setuid without setgroups");
                if (gid == 0) error(n, "setuid while gid is still 0");
                uid = x;
            } else if (uid != 0 && x == 0) {
                error(n, "attempt to regain root");
            }
        } else if (call == "no_new_privs") {
            nnp = true;
        } else if (call == "chroot") {
            std::istringstream next(i + 1 < lines.size() ? lines[i + 1] : "");
            std::string c2, a2;
            next >> c2 >> a2;
            if (c2 != "chdir" || a2 != "/") error(n, "chroot without chdir /");
        } else if (call == "exec") {
            if (!nnp) {
                std::cout << "warning line " << n << ": exec without no_new_privs\n";
                ++warnings;
            }
        } else if (call == "serve") {
            if (uid == 0) error(n, "serving requests as root");
        }
    }
    std::cout << "final uid " << uid << " gid " << gid << '\n' << errors << " errors, " << warnings << " warnings\n";
}
```

```hint
Track `uid`, `gid`, and two flags (`groupsDropped`, `noNewPrivs`) as you walk the lines. For the `chroot`
rule you need to peek at the next line, so read all lines into a vector first.
```

```stdin
bind 443
setgroups
setgid 1000
setuid 1000
setuid 0
serve
```

```expected
error line 5: attempt to regain root
final uid 1000 gid 1000
1 errors, 0 warnings
```

```stdin
setuid 1000
setgid 1000
bind 80
chroot /var/empty
serve
exec /bin/helper
```

```expected
error line 1: setuid without setgroups
error line 1: setuid while gid is still 0
error line 2: setgid after dropping root (call fails)
error line 3: bind to privileged port 80 without root
error line 4: chroot without chdir /
warning line 6: exec without no_new_privs
final uid 1000 gid 0
5 errors, 1 warnings
```

```stdin
chroot /jail
chdir /
bind 8080
serve
setgroups
setgid 50
no_new_privs
setuid 50
exec /usr/bin/worker
chroot /x
```

```expected hidden
error line 4: serving requests as root
error line 10: chroot without chdir /
final uid 50 gid 50
2 errors, 0 warnings
```
:::
