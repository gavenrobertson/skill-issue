---
title: Observability, Configuration and Portability
summary: Running C++ in production - logs, metrics and traces and what makes them useful, configuration layering and validation, keeping secrets out of code, logs and command lines, and writing portable code across operating systems, compilers and CPUs (endianness, type sizes, paths, char signedness, struct layout).
---

A program that passes its tests still has to survive production: other machines, other operating
systems, real configuration, real secrets, and operators who need to know what it's doing at 3 a.m. This
lesson covers the practices that make that work.

## Observability: logs, metrics, traces

Module 6 introduced log levels and good log lines. In production, logs are one of three complementary
signals:

| Signal | Answers | Examples |
| --- | --- | --- |
| **Logs** | what happened, in detail, for one event | `ERROR [db] query failed request_id=8f3a table=orders error="timeout"` |
| **Metrics** | how much, how often, how fast, over time | `http_requests_total{status="500"}`, request latency histogram, queue depth gauge |
| **Traces** | where the time went across services for one request | a span tree: `handle_request` → `auth` → `db.query` |

Practices that pay off:

- **Structured logs** (key=value or JSON lines) so they can be searched and aggregated, with a **request or
  correlation ID** in every line belonging to one request.
- **Metrics for the things you alert on**: request rate, error rate, latency percentiles (p50, p95, p99,
  not averages), saturation (queue lengths, memory). Libraries: prometheus-cpp, OpenTelemetry C++.
- **Don't log in hot loops** at `INFO`; sample or aggregate instead (a counter metric is cheaper than a log
  line per event).
- **Health checks** and a **version endpoint** (`--version`, `/healthz`), so operators know what's running.

## Configuration

Hard-coded hostnames, ports and limits make a program impossible to deploy anywhere but the developer's
machine. Configuration usually comes from several **layers**, each overriding the one before:

```text
built-in defaults  <  config file  <  environment variables  <  command-line flags
```

- **Defaults** in code make the program runnable with no configuration at all (for development).
- A **config file** (TOML, YAML, JSON, INI) for structured settings, checked into the deployment repository.
- **Environment variables** (`APP_DB_PORT=5433`) for per-environment values; the usual mechanism in
  containers.
- **Flags** for one-off overrides.

**Validate at startup** and fail fast with a clear message ("db.port must be 1-65535, got 70000"), instead
of failing an hour later on the first database query. Reject **unknown keys** (or at least warn): a typo
like `db.prot = 5433` silently does nothing otherwise. And log the effective configuration (with secrets
redacted) at startup, so "which settings was it running with?" has an answer.

## Secrets

Passwords, API tokens, private keys and connection strings with credentials are **secrets**:

- **Never commit them.** Not in code, not in config files, not "temporarily". Git history keeps them
  forever, even after a later commit deletes them; a leaked secret must be **rotated** (replaced), not just
  removed. Secret scanners (gitleaks, GitHub secret scanning) run in CI and in pre-commit hooks.
- Load them at run time from the environment or a **secret manager** (HashiCorp Vault, AWS/GCP/Azure secret
  managers, Kubernetes secrets), with the least privilege needed.
- **Never log them.** Redact known secret fields in the logging layer (`password=***`), and be careful with
  logging whole requests, headers (`Authorization: Bearer ...`) or config objects.
- Don't pass them as **command-line arguments**: other users on the machine can see them in `ps`.
- Remember that **core dumps** contain everything in memory, secrets included.

## Portability

C++ runs on everything from microcontrollers to supercomputers, and "it works on my Linux laptop" isn't a
portability test. Common traps:

| Trap | Example | Portable approach |
| --- | --- | --- |
| Type sizes | `long` is 64-bit on Linux/macOS but **32-bit on Windows** | `<cstdint>`: `std::int64_t`, `std::uint32_t`; `std::size_t` for sizes |
| Endianness | writing an `int` to a file with `memcpy` and reading it on a big-endian machine | serialize with explicit byte order using shifts; `std::endian` (C++20), `std::byteswap` (C++23) |
| Struct layout | `fwrite(&header, sizeof header, 1, f)` | padding and alignment differ between compilers: serialize field by field |
| `char` signedness | `char c = 200; if (c > 127)` | signed on x86, **unsigned on ARM Linux**; use `unsigned char` or `std::uint8_t` for bytes |
| Paths | `dir + "/" + file`, `\\` hard-coded | `std::filesystem::path` and `operator/` |
| Line endings | `\r\n` on Windows | open text files in text mode, or handle both |
| Case sensitivity | `#include "Parser.h"` for `parser.h` works on Windows and macOS, fails on Linux | match the file name exactly |
| Compiler extensions | `__attribute__((packed))`, VLAs, `__builtin_*` | standard C++ or a small portability header with `#if defined(_MSC_VER)` |
| Locale | `std::stod("3.14")` with a German locale, `printf("%f")` writing `3,14` | `std::from_chars`/`std::to_chars` are locale-independent |

Reading a 32-bit little-endian value portably, whatever the CPU's own byte order:

```cpp run
#include <array>
#include <cstdint>
#include <iostream>
#include <span>

std::uint32_t readLE32(std::span<const std::uint8_t, 4> b) {
    return static_cast<std::uint32_t>(b[0]) | static_cast<std::uint32_t>(b[1]) << 8 |
           static_cast<std::uint32_t>(b[2]) << 16 | static_cast<std::uint32_t>(b[3]) << 24;
}

std::uint32_t readBE32(std::span<const std::uint8_t, 4> b) {
    return static_cast<std::uint32_t>(b[0]) << 24 | static_cast<std::uint32_t>(b[1]) << 16 |
           static_cast<std::uint32_t>(b[2]) << 8 | static_cast<std::uint32_t>(b[3]);
}

int main() {
    std::array<std::uint8_t, 4> bytes{0x78, 0x56, 0x34, 0x12};
    std::cout << std::hex << "LE: 0x" << readLE32(bytes) << "  BE: 0x" << readBE32(bytes) << '\n';
}
```

```output
LE: 0x12345678  BE: 0x78563412
```

The shifts operate on **values**, not on memory, so the code gives the same answer on every machine; no
`reinterpret_cast`, no `#ifdef`. (Casting each byte to `std::uint32_t` before shifting avoids shifting a
promoted `int` into its sign bit.)

The best portability test is CI: build and test on every platform and compiler you support (lesson 2).

## Common mistakes

- Logging secrets, or whole objects that contain them.
- Silently ignoring unknown configuration keys.
- Configuration validated lazily, failing long after start-up.
- `long` for 64-bit values, `memcpy` of structs into files or network packets.
- Assuming `char` is signed, paths use `/`, files are case-insensitive, or the decimal separator is `.`.

:::quiz
A secret API token was committed to the repository last week and removed in a later commit today. What
must you do?

- [ ] Nothing more: it's been removed
- [ ] Rewrite the history to remove it, and that's enough
- [x] Revoke and rotate the token, since anyone who cloned or saw the repository may have it (cleaning the history is optional extra hygiene)
- [ ] Make the repository private

Once pushed, a secret must be assumed leaked: it lives on in clones, forks, CI caches and backups.
Rotation is the only real fix.
:::

:::quiz
Which declaration holds a 64-bit signed integer on Linux, macOS **and** Windows?

- [ ] `long x;`
- [x] `std::int64_t x;`
- [ ] `int x;`
- [ ] `long double x;`

`long` is 32 bits on 64-bit Windows (the LLP64 model) and 64 bits on Linux and macOS (LP64). The
fixed-width types in `<cstdint>` have the same size everywhere they exist.
:::

:::exercise Redact secrets from logs {easy}
Write the redaction step of a logging library.

**Input:** log lines until the end of input. Words are separated by single spaces.

**Rules:** a word of the form `KEY=VALUE` (split at the first `=`) is **secret** if its key, lowercased,
contains `password`, `secret` or `token`, or equals `apikey`, `api_key` or `authorization`. Its value is
replaced by `***` (the key and `=` stay). In addition, the word right after a word `Bearer` (exactly that
spelling) is replaced by `***`. A value that is already `***` doesn't count again.

**Output:** each line with the secrets redacted, then `redacted: N` (the number of replaced values).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << line << '\n';
    std::cout << "redacted: 0\n";
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

bool isSecretKey(std::string key) {
    std::transform(key.begin(), key.end(), key.begin(), [](unsigned char c) { return std::tolower(c); });
    for (const char* part : {"password", "secret", "token"})
        if (key.find(part) != std::string::npos) return true;
    return key == "apikey" || key == "api_key" || key == "authorization";
}

int main() {
    int redacted = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::vector<std::string> words;
        std::string word;
        std::istringstream in(line);
        while (std::getline(in, word, ' ')) words.push_back(word);
        for (std::size_t i = 0; i < words.size(); ++i) {
            if (i > 0 && words[i - 1] == "Bearer" && words[i] != "***") {
                words[i] = "***";
                ++redacted;
                continue;
            }
            std::size_t eq = words[i].find('=');
            if (eq == std::string::npos || !isSecretKey(words[i].substr(0, eq))) continue;
            if (words[i].substr(eq + 1) == "***") continue;
            words[i] = words[i].substr(0, eq + 1) + "***";
            ++redacted;
        }
        for (std::size_t i = 0; i < words.size(); ++i) std::cout << (i ? " " : "") << words[i];
        std::cout << '\n';
    }
    std::cout << "redacted: " << redacted << '\n';
}
```

```hint
Split each line into words, fix the words in place, and join them again with single spaces. Lowercase a
copy of the key before searching it.
```

```stdin
INFO [auth] login user=alice password=hunter2 ok=true
DEBUG [http] header Authorization: Bearer eyJhbGciOi.payload.sig
INFO [cfg] db_password=s3cret APIKEY=abc123 timeout=30
```

```expected
INFO [auth] login user=alice password=*** ok=true
DEBUG [http] header Authorization: Bearer ***
INFO [cfg] db_password=*** APIKEY=*** timeout=30
redacted: 4
```

```stdin
WARN [cfg] client_secret=*** reused
INFO [svc] token_ttl=3600 next=Bearer
INFO [svc] keyword=password author=bob
```

```expected
WARN [cfg] client_secret=*** reused
INFO [svc] token_ttl=*** next=Bearer
INFO [svc] keyword=password author=bob
redacted: 1
```

```stdin
INFO nothing to hide here
```

```expected hidden
INFO nothing to hide here
redacted: 0
```

```stdin
INFO a=b=c Password=x=y api_key= authorization=Basic
```

```expected hidden
INFO a=b=c Password=*** api_key=*** authorization=***
redacted: 3
```
:::

:::exercise Layered configuration {medium}
Compute a program's effective configuration from four layers.

**Input:** four sections, each starting with a header line, in this order: `[defaults]`, `[file]`,
`[env]`, `[cli]`. Each section contains lines `KEY=VALUE` (split at the first `=`).

**Rules:**
- Later layers override earlier ones: defaults < file < env < cli.
- In `[env]`, only variables whose name starts with `APP_` count; the key is the rest of the name,
  lowercased, with every `_` replaced by `.` (`APP_DB_PORT` is `db.port`). Other variables are ignored.
- The set of valid keys is exactly the keys in `[defaults]`. A key from another layer that isn't valid
  prints `warning: unknown key KEY in LAYER` (`LAYER` is `file`, `env` or `cli`, in input order) and is
  ignored.
- Keys whose name contains `password` or `token` are **secret**: print `***` instead of their value.

**Output:** the warnings, then one line per valid key, sorted by key: `KEY = VALUE (LAYER)`, where `LAYER`
is the layer the effective value came from (`defaults`, `file`, `env` or `cli`).

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::string line, section;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <map>
#include <string>
#include <utility>

int main() {
    std::map<std::string, std::pair<std::string, std::string>> config;   // key -> (value, layer)
    std::string line, layer;
    while (std::getline(std::cin, line)) {
        if (line.size() > 2 && line.front() == '[' && line.back() == ']') {
            layer = line.substr(1, line.size() - 2);
            continue;
        }
        std::size_t eq = line.find('=');
        if (eq == std::string::npos) continue;
        std::string key = line.substr(0, eq), value = line.substr(eq + 1);
        if (layer == "env") {
            if (key.rfind("APP_", 0) != 0) continue;
            key = key.substr(4);
            std::transform(key.begin(), key.end(), key.begin(), [](unsigned char c) {
                return c == '_' ? '.' : static_cast<char>(std::tolower(c));
            });
        }
        if (layer == "defaults") {
            config[key] = {value, layer};
        } else if (!config.count(key)) {
            std::cout << "warning: unknown key " << key << " in " << layer << '\n';
        } else {
            config[key] = {value, layer};
        }
    }
    for (const auto& [key, entry] : config) {
        bool secret = key.find("password") != std::string::npos || key.find("token") != std::string::npos;
        std::cout << key << " = " << (secret ? "***" : entry.first) << " (" << entry.second << ")\n";
    }
}
```

```hint
Process the layers in order with one map from key to (value, layer): each later assignment simply
overwrites the earlier one. The defaults define which keys exist.
```

```stdin
[defaults]
db.host=localhost
db.port=5432
db.password=dev
log.level=info
[file]
db.host=db.internal
log.level=warn
[env]
APP_DB_PORT=5433
APP_DB_PASSWORD=s3cr3t
HOME=/root
[cli]
log.level=debug
```

```expected
db.host = db.internal (file)
db.password = *** (env)
db.port = 5433 (env)
log.level = debug (cli)
```

```stdin
[defaults]
port=8080
api.token=none
[file]
prot=9090
port=9000
[env]
APP_PORT=7000
APP_TIMEOUT=30
[cli]
port=6000=x
```

```expected
warning: unknown key prot in file
warning: unknown key timeout in env
api.token = *** (defaults)
port = 6000=x (cli)
```

```stdin
[defaults]
a=1
[file]
[env]
[cli]
```

```expected hidden
a = 1 (defaults)
```
:::

:::exercise Portable byte order {medium}
Decode and encode integers in an explicit byte order, the way portable file formats and network protocols
do. Do it with shifts on values: no `reinterpret_cast`, `memcpy` or `union`.

**Input:** commands, one per line, until the end of input:
- `decode FORMAT B1 B2 ...`: the bytes are two-digit hexadecimal numbers (`00`-`ff`); print the value in
  decimal.
- `encode FORMAT VALUE`: `VALUE` is a decimal number; print the bytes as two-digit lowercase hex numbers
  separated by spaces.

`FORMAT` is `le16`, `be16`, `le32`, `be32`, `le64` or `be64` (little or big endian, 16/32/64 bits, all
unsigned). If a `decode` has the wrong number of bytes, print `error: FORMAT needs N bytes`. If an `encode`
value doesn't fit in the format, print `error: VALUE does not fit in FORMAT`. Values fit in
`std::uint64_t`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd, format;
    while (std::cin >> cmd >> format) {
        std::string rest;
        std::getline(std::cin, rest);
    }
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, format;
        if (!(in >> cmd >> format)) continue;
        bool little = format.rfind("le", 0) == 0;
        int bits = std::stoi(format.substr(2));
        std::size_t width = static_cast<std::size_t>(bits / 8);

        if (cmd == "decode") {
            std::vector<std::uint64_t> bytes;
            std::string hex;
            while (in >> hex) bytes.push_back(std::stoull(hex, nullptr, 16));
            if (bytes.size() != width) {
                std::cout << "error: " << format << " needs " << width << " bytes\n";
                continue;
            }
            std::uint64_t value = 0;
            for (std::size_t i = 0; i < width; ++i) {
                std::size_t shift = little ? 8 * i : 8 * (width - 1 - i);
                value |= bytes[i] << shift;
            }
            std::cout << value << '\n';
        } else if (cmd == "encode") {
            std::uint64_t value;
            in >> value;
            if (bits < 64 && value >> bits != 0) {
                std::cout << "error: " << value << " does not fit in " << format << '\n';
                continue;
            }
            for (std::size_t i = 0; i < width; ++i) {
                std::size_t shift = little ? 8 * i : 8 * (width - 1 - i);
                std::cout << (i ? " " : "") << std::hex << std::setw(2) << std::setfill('0')
                          << ((value >> shift) & 0xff) << std::dec;
            }
            std::cout << '\n';
        }
    }
}
```

```hint
In little-endian order, byte `i` holds bits `8*i` to `8*i+7`; in big-endian order, byte `i` holds bits
`8*(n-1-i)` upward. Decoding ORs each byte shifted into place; encoding shifts the value right and keeps the
low 8 bits with `& 0xff`.
```

```hint
Shift `std::uint64_t` values, not `int`s: `byte << 56` on an `int` is undefined behavior.
```

```stdin
decode le32 78 56 34 12
decode be32 78 56 34 12
encode be16 4660
encode le16 4660
```

```expected
305419896
2018915346
12 34
34 12
```

```stdin
decode le64 ff ff ff ff ff ff ff ff
encode be64 1
decode be16 01
encode le16 65536
encode le32 4294967295
```

```expected
18446744073709551615
00 00 00 00 00 00 00 01
error: be16 needs 2 bytes
error: 65536 does not fit in le16
ff ff ff ff
```

```stdin
decode be64 01 02 03 04 05 06 07 08
encode le64 72623859790382856
decode le16 00 80
```

```expected hidden
72623859790382856
08 07 06 05 04 03 02 01
32768
```

```checks
mustnot \breinterpret_cast\b :: Use shifts on values, not reinterpret_cast.
mustnot \bmemcpy\b :: Use shifts on values, not memcpy.
mustnot \bunion\b :: Use shifts on values, not a union.
```
:::
