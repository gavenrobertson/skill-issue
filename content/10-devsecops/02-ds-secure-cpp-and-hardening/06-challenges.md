---
title: "Secure C++ & Hardening: Challenges"
summary: Hard problems - an overflow-proof image header validator, a nested TLV parser with depth and node budgets, a TOCTOU race detector for system-call traces, and a seccomp-style system call filter.
---

Real parsers, sandboxes and security tools are judged by their edge cases. Each problem below has an exact
spec; the hidden tests are the inputs an attacker would try first.

## Warm-up: predict the output

:::quiz
What does this print? (`std::uint32_t` is 32 bits, `int` is 32 bits.)

```cpp
std::uint32_t w = 65536, h = 65536, bpp = 4;
std::uint32_t bytes = w * h * bpp;
std::cout << bytes;
```

- [ ] `17179869184`
- [x] `0`
- [ ] `4294967295`
- [ ] it's undefined behavior

The product is 2^34, and unsigned arithmetic is reduced modulo 2^32, which gives exactly 0. A decoder that
allocates `bytes` and then writes `w * h` pixels has a heap overflow of 16 GiB.
:::

:::quiz
A build runs `g++ -O2 -fstack-protector-strong ... $(EXTRA_CFLAGS)` with
`EXTRA_CFLAGS=-O0 -fno-stack-protector`. What is in effect?

- [ ] `-O2` and `-fstack-protector-strong`, because they were listed first
- [x] `-O0` and no stack protector, because the last flag wins
- [ ] a compile error about conflicting flags
- [ ] `-O2` and no stack protector

GCC and Clang accept conflicting flags silently and use the last one. That is why the effective
configuration must be verified on the binary.
:::

## Problems

:::exercise Image header validator {hard}
Validate image headers so that the buffer size computation can never overflow or exceed a limit.

**Input:** the first line is `limit MAX_BYTES MAX_DIM`. Each further line is
`NAME WIDTH HEIGHT CHANNELS BITS`, where the four fields are untrusted text.

**Checks**, in this order, for each image:

1. Each of the four fields must be 1 to 20 decimal digits whose value fits in an unsigned 64-bit integer;
   otherwise `NAME: rejected (bad number FIELD)` where `FIELD` is `width`, `height`, `channels` or `bits`
   (the first bad one in that order).
2. `1 <= WIDTH <= MAX_DIM` and `1 <= HEIGHT <= MAX_DIM`, else `rejected (dimension out of range)`.
3. `CHANNELS` in 1..4 and `BITS` one of 1, 2, 4, 8, 16, else `rejected (unsupported format)`.
4. `rowBits = WIDTH * CHANNELS * BITS`; `stride = ceil(rowBits / 8)` rounded up to a multiple of 4;
   `total = stride * HEIGHT`. If any step overflows 64 bits: `rejected (size overflow)`.
5. If `total > MAX_BYTES`: `rejected (TOTAL bytes > limit MAX_BYTES)`.

**Output:** `NAME: ok stride S total T`, or the rejection.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    unsigned long long maxBytes, maxDim;
    std::cin >> word >> maxBytes >> maxDim;
}
```

```cpp solution
#include <charconv>
#include <cstdint>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <system_error>

std::optional<std::uint64_t> parseU64(const std::string& s) {
    if (s.empty() || s.size() > 20) return std::nullopt;
    for (char c : s) if (c < '0' || c > '9') return std::nullopt;
    std::uint64_t v = 0;
    auto [p, ec] = std::from_chars(s.data(), s.data() + s.size(), v);
    if (ec != std::errc{} || p != s.data() + s.size()) return std::nullopt;
    return v;
}

int main() {
    std::string line, word;
    std::uint64_t maxBytes = 0, maxDim = 0;
    std::getline(std::cin, line);
    std::istringstream(line) >> word >> maxBytes >> maxDim;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string name, f[4];
        if (!(in >> name >> f[0] >> f[1] >> f[2] >> f[3])) continue;
        const char* fieldNames[4] = {"width", "height", "channels", "bits"};
        std::uint64_t v[4] = {};
        std::string err;
        for (int i = 0; i < 4 && err.empty(); ++i) {
            auto p = parseU64(f[i]);
            if (!p) err = std::string("bad number ") + fieldNames[i];
            else v[i] = *p;
        }
        std::uint64_t w = v[0], h = v[1], ch = v[2], bits = v[3];
        if (err.empty() && (w < 1 || w > maxDim || h < 1 || h > maxDim)) err = "dimension out of range";
        if (err.empty() && (ch < 1 || ch > 4 || !(bits == 1 || bits == 2 || bits == 4 || bits == 8 || bits == 16)))
            err = "unsupported format";
        std::uint64_t rowBits = 0, stride = 0, total = 0;
        if (err.empty()) {
            bool overflow = __builtin_mul_overflow(w, ch, &rowBits) || __builtin_mul_overflow(rowBits, bits, &rowBits);
            if (!overflow) {
                stride = rowBits / 8 + (rowBits % 8 != 0);
                if (stride % 4 != 0) overflow = __builtin_add_overflow(stride, 4 - stride % 4, &stride);
            }
            if (!overflow) overflow = __builtin_mul_overflow(stride, h, &total);
            if (overflow) err = "size overflow";
        }
        if (err.empty() && total > maxBytes) err = std::to_string(total) + " bytes > limit " + std::to_string(maxBytes);
        if (!err.empty()) std::cout << name << ": rejected (" << err << ")\n";
        else std::cout << name << ": ok stride " << stride << " total " << total << '\n';
    }
}
```

```stdin
limit 100000000 100000
photo 1920 1080 3 8
icon 3 3 1 1
huge 100000 100000 4 16
weird 640 480 5 8
```

```expected
photo: ok stride 5760 total 6220800
icon: ok stride 4 total 12
huge: rejected (80000000000 bytes > limit 100000000)
weird: rejected (unsupported format)
```

```stdin
limit 18446744073709551615 18446744073709551615
a 18446744073709551615 1 4 16
b 4611686018427387904 1 1 8
c 4611686018427387903 1 1 8
d 2305843009213693951 4 1 8
e 18446744073709551616 1 1 8
```

```expected hidden
a: rejected (size overflow)
b: rejected (size overflow)
c: rejected (size overflow)
d: ok stride 2305843009213693952 total 9223372036854775808
e: rejected (bad number width)
```

```stdin
limit 1000 100
neg -5 10 1 8
zero 0 10 1 8
big 101 10 1 8
plus 10 +10 1 8
chan 10 10 0 8
bits 10 10 1 3
fits 10 25 4 8
```

```expected hidden
neg: rejected (bad number width)
zero: rejected (dimension out of range)
big: rejected (dimension out of range)
plus: rejected (bad number height)
chan: rejected (unsupported format)
bits: rejected (unsupported format)
fits: ok stride 40 total 1000
```
:::

:::exercise Nested TLV parser with limits {hard}
Parse a nested type-length-value format with a depth limit and a node budget, as you would for an
untrusted certificate or protobuf-like message.

**Input:** the first line is `MAX_DEPTH MAX_NODES`; the second line is hex (spaces ignored; assume it is
valid hex with an even number of digits).

**Format:** each record is a 1-byte type, a 2-byte big-endian length `L` and `L` value bytes. If the type
has its high bit set (`0x80` or more) the record is a **container**: its value is itself a sequence of
records that must exactly fill it. Top-level records fill the whole input.

**Rules:**

- the top-level records are at depth 1; a container's children are one deeper. A record at depth greater
  than `MAX_DEPTH`: `error: too deep at offset O`
- every record counts as one node; the record that would exceed `MAX_NODES` gives
  `error: too many nodes at offset O`
- fewer than 3 bytes left in the enclosing region (the container's value, or the whole input) for a header:
  `error: truncated header at offset O`
- a length larger than what remains in the enclosing region after the header:
  `error: record at offset O declares L bytes but only R remain`

Checks for a record happen in the order nodes, depth, header, length. `O` is the record's absolute offset.

**Output:** records in depth-first order, indented by two spaces per level below the top:
`0xTT len L` for containers and `0xTT len L: HEX` for leaves (lowercase hex; an empty leaf is
`0xTT len 0:`). Then `ok N nodes, max depth D`. On an error, the
records printed so far stay, then the error line ends the output.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int maxDepth, maxNodes;
    std::cin >> maxDepth >> maxNodes;
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

std::vector<std::uint8_t> bytes;
int maxDepth = 0, maxNodes = 0, nodes = 0, deepest = 0;
std::string error;

std::string hex2(unsigned v) {
    const char* d = "0123456789abcdef";
    return {d[(v >> 4) & 15], d[v & 15]};
}

// Parses the records filling [begin, end) at the given depth. Returns false on error.
bool parseRegion(std::size_t begin, std::size_t end, int depth) {
    std::size_t pos = begin;
    while (pos < end) {
        if (nodes == maxNodes) { error = "error: too many nodes at offset " + std::to_string(pos); return false; }
        if (depth > maxDepth) { error = "error: too deep at offset " + std::to_string(pos); return false; }
        if (end - pos < 3) { error = "error: truncated header at offset " + std::to_string(pos); return false; }
        unsigned type = bytes[pos];
        std::size_t len = static_cast<std::size_t>(bytes[pos + 1]) << 8 | bytes[pos + 2];
        std::size_t remaining = end - pos - 3;
        if (len > remaining) {
            error = "error: record at offset " + std::to_string(pos) + " declares " + std::to_string(len) +
                    " bytes but only " + std::to_string(remaining) + " remain";
            return false;
        }
        ++nodes;
        if (depth > deepest) deepest = depth;
        std::cout << std::string(2 * static_cast<std::size_t>(depth - 1), ' ') << "0x" << hex2(type) << " len " << len;
        if (type & 0x80) {
            std::cout << '\n';
            if (!parseRegion(pos + 3, pos + 3 + len, depth + 1)) return false;
        } else {
            std::cout << ':';
            if (len) std::cout << ' ';
            for (std::size_t i = 0; i < len; ++i) std::cout << hex2(bytes[pos + 3 + i]);
            std::cout << '\n';
        }
        pos += 3 + len;
    }
    return true;
}

int main() {
    std::cin >> maxDepth >> maxNodes;
    std::string line, digits;
    std::getline(std::cin, line);
    std::getline(std::cin, line);
    for (char c : line) if (c != ' ') digits += c;
    for (std::size_t i = 0; i + 1 < digits.size(); i += 2)
        bytes.push_back(static_cast<std::uint8_t>(std::stoi(digits.substr(i, 2), nullptr, 16)));
    if (!parseRegion(0, bytes.size(), 1)) std::cout << error << '\n';
    else std::cout << "ok " << nodes << " nodes, max depth " << deepest << '\n';
}
```

```stdin
4 100
30 0001 ff  a0 000b 01 0002 abcd 81 0003 02 0000  05 0000
```

```expected
0x30 len 1: ff
0xa0 len 11
  0x01 len 2: abcd
  0x81 len 3
    0x02 len 0:
0x05 len 0:
ok 6 nodes, max depth 3
```

```stdin
2 100
a0 0006 a1 0003 01 0000
```

```expected
0xa0 len 6
  0xa1 len 3
error: too deep at offset 6
```

```stdin
5 100
a0 0004 01 0005 ff
```

```expected hidden
0xa0 len 4
error: record at offset 3 declares 5 bytes but only 1 remain
```

```stdin
5 100
a0 0005 01 0001 ff 00 99
```

```expected hidden
0xa0 len 5
  0x01 len 1: ff
error: truncated header at offset 7
```

```stdin
5 3
01 0000 02 0000 a0 0003 03 0000
```

```expected hidden
0x01 len 0:
0x02 len 0:
0xa0 len 3
error: too many nodes at offset 9
```

```stdin
5 100
a0 0002 0100
```

```expected hidden
0xa0 len 2
error: truncated header at offset 3
```
:::

:::exercise TOCTOU race detector {hard}
Find time-of-check/time-of-use races in a trace of file-system operations from several processes.

**Input:** one operation per line, `ACTOR OP ARGS`:

- `check PATH`: the actor checks a property of `PATH` (like `access` or `stat`)
- `use PATH`: the actor opens or executes `PATH`
- `modify PATH`: anything that changes what `PATH` refers to (write, chmod, create, symlink at `PATH`)
- `rename FROM TO`: modifies both `FROM` and `TO`
- `unlink PATH`: modifies `PATH`

A modification of path `M` **affects** path `P` if `M == P` or `P` starts with `M + "/"` (renaming or
replacing a parent directory changes what every path below it refers to).

**Detection:** for each `use P` by actor `A`, find A's most recent `check P` before it. If there is one, this
is a **check/use pair**. It is a **race** if some **other** actor performed an operation that affects `P`
strictly between the check and the use.

**Output:** for each race, in the order of the uses:
`race on P: A checked at line X, B OP at line Y, A used at line Z`, naming the **first** interfering
operation (`OP` is `modify`, `rename` or `unlink`). Line numbers start at 1. Then
`R races in N check/use pairs`.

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

struct Op { std::string actor, op, a, b; };

bool affects(const std::string& m, const std::string& p) {
    return m == p || (p.size() > m.size() && p.compare(0, m.size(), m) == 0 && p[m.size()] == '/');
}

int main() {
    std::vector<Op> ops;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        Op o;
        in >> o.actor >> o.op >> o.a >> o.b;
        ops.push_back(o);
    }
    int races = 0, pairs = 0;
    for (std::size_t z = 0; z < ops.size(); ++z) {
        if (ops[z].op != "use") continue;
        const std::string& actor = ops[z].actor;
        const std::string& path = ops[z].a;
        std::size_t x = z;
        for (std::size_t k = z; k-- > 0;)
            if (ops[k].actor == actor && ops[k].op == "check" && ops[k].a == path) { x = k; break; }
        if (x == z) continue;
        ++pairs;
        for (std::size_t y = x + 1; y < z; ++y) {
            const Op& o = ops[y];
            if (o.actor == actor) continue;
            bool hit = false;
            if (o.op == "modify" || o.op == "unlink") hit = affects(o.a, path);
            else if (o.op == "rename") hit = affects(o.a, path) || affects(o.b, path);
            if (hit) {
                ++races;
                std::cout << "race on " << path << ": " << actor << " checked at line " << x + 1 << ", " << o.actor
                          << ' ' << o.op << " at line " << y + 1 << ", " << actor << " used at line " << z + 1 << '\n';
                break;
            }
        }
    }
    std::cout << races << " races in " << pairs << " check/use pairs\n";
}
```

```stdin
daemon check /tmp/report
attacker modify /tmp/report
daemon use /tmp/report
daemon check /etc/app.conf
daemon use /etc/app.conf
```

```expected
race on /tmp/report: daemon checked at line 1, attacker modify at line 2, daemon used at line 3
1 races in 2 check/use pairs
```

```stdin
svc check /srv/up/a/file
svc modify /srv/up/a/file
eve rename /srv/up/a /srv/up/old
eve unlink /srv/up/a/file
svc use /srv/up/a/file
svc use /srv/up/b
eve modify /srv/up/a2
svc check /srv/up/a2/x
eve modify /srv/up/a
svc use /srv/up/a2/x
```

```expected
race on /srv/up/a/file: svc checked at line 1, eve rename at line 3, svc used at line 5
1 races in 2 check/use pairs
```

```stdin
a check /x
b rename /y /x
a check /x
a use /x
c rename /x /z
a use /x
b check /p/q
a modify /p
b check /p/q
b use /p/q
b use /p/q
```

```expected hidden
race on /x: a checked at line 3, c rename at line 5, a used at line 6
1 races in 4 check/use pairs
```
:::

:::exercise Seccomp-style syscall filter {hard}
Evaluate a seccomp-like system call filter against a sequence of calls.

**Input:**

- `default ACTION`
- `rule ACTION SYSCALL COND COND ...` with zero or more conditions `argN OP VALUE`: `N` is 0 to 5, `OP` one
  of `==`, `!=`, `<`, `<=`, `>`, `>=`, `&` (true if `arg & VALUE` is non-zero), and `VALUE` is a decimal or
  `0x`-prefixed hex unsigned 64-bit number. A rule matches a call if the syscall name is equal and all its
  conditions hold.
- `call SYSCALL ARG ARG ...`: up to six arguments (decimal or hex); missing arguments are 0.

`ACTION` is `allow`, `log`, `errno N`, `trap` or `kill`.

**Decision:** among all matching rules, the one with the most restrictive action wins, by precedence
`kill` > `trap` > `errno` > `log` > `allow`; ties go to the rule listed first. If no rule matches, the
default applies. Rules and the default may appear anywhere before the calls that use them.

**Output** per call: `SYSCALL(A0, A1, ...) -> ACTION` with the arguments as given in the input (`SYSCALL()`
if none), `errno N` printed as `errno N`. After a `kill`, print `process killed` and ignore the remaining
calls. Finally `allow A, log L, errno E, trap T, kill K` (counts of decisions).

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
#include <cstdint>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Cond { int arg; std::string op; std::uint64_t value; };
struct Action { std::string kind; long long err = 0; };
struct Rule { Action action; std::string sys; std::vector<Cond> conds; };

std::uint64_t num(const std::string& s) {
    if (s.rfind("0x", 0) == 0) return std::stoull(s.substr(2), nullptr, 16);
    return std::stoull(s);
}

int rank(const std::string& k) {
    return k == "kill" ? 4 : k == "trap" ? 3 : k == "errno" ? 2 : k == "log" ? 1 : 0;
}

Action readAction(std::istringstream& in) {
    Action a;
    in >> a.kind;
    if (a.kind == "errno") in >> a.err;
    return a;
}

bool holds(const Cond& c, const std::vector<std::uint64_t>& args) {
    std::uint64_t a = args[static_cast<std::size_t>(c.arg)];
    if (c.op == "==") return a == c.value;
    if (c.op == "!=") return a != c.value;
    if (c.op == "<") return a < c.value;
    if (c.op == "<=") return a <= c.value;
    if (c.op == ">") return a > c.value;
    if (c.op == ">=") return a >= c.value;
    return (a & c.value) != 0;
}

int main() {
    Action def{"allow"};
    std::vector<Rule> rules;
    std::map<std::string, int> stats;
    std::string line;
    bool killed = false;
    while (!killed && std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "default") def = readAction(in);
        else if (kind == "rule") {
            Rule r;
            r.action = readAction(in);
            in >> r.sys;
            for (std::string c; in >> c;) {
                std::string op, v;
                in >> op >> v;
                r.conds.push_back({c[3] - '0', op, num(v)});
            }
            rules.push_back(r);
        } else if (kind == "call") {
            std::string sys;
            in >> sys;
            std::vector<std::string> raw;
            for (std::string a; in >> a;) raw.push_back(a);
            std::vector<std::uint64_t> args(6, 0);
            for (std::size_t i = 0; i < raw.size() && i < 6; ++i) args[i] = num(raw[i]);
            const Action* chosen = nullptr;
            for (const Rule& r : rules) {
                if (r.sys != sys) continue;
                bool ok = true;
                for (const Cond& c : r.conds) ok = ok && holds(c, args);
                if (ok && (!chosen || rank(r.action.kind) > rank(chosen->kind))) chosen = &r.action;
            }
            if (!chosen) chosen = &def;
            std::cout << sys << '(';
            for (std::size_t i = 0; i < raw.size(); ++i) std::cout << (i ? ", " : "") << raw[i];
            std::cout << ") -> " << chosen->kind;
            if (chosen->kind == "errno") std::cout << ' ' << chosen->err;
            std::cout << '\n';
            ++stats[chosen->kind];
            if (chosen->kind == "kill") {
                std::cout << "process killed\n";
                killed = true;
            }
        }
    }
    std::cout << "allow " << stats["allow"] << ", log " << stats["log"] << ", errno " << stats["errno"] << ", trap "
              << stats["trap"] << ", kill " << stats["kill"] << '\n';
}
```

```stdin
default errno 1
rule allow read
rule allow write arg0 <= 2
rule allow exit_group
rule kill execve
call read 0 0x7ffd 4096
call write 1 0x7ffd 12
call write 5 0x7ffd 12
call openat 0xffffff9c 0x1000 0
call execve 0x4000 0 0
call read 0 0 1
```

```expected
read(0, 0x7ffd, 4096) -> allow
write(1, 0x7ffd, 12) -> allow
write(5, 0x7ffd, 12) -> errno 1
openat(0xffffff9c, 0x1000, 0) -> errno 1
execve(0x4000, 0, 0) -> kill
process killed
allow 2, log 0, errno 2, trap 0, kill 1
```

```stdin
default allow
rule errno 13 openat arg2 & 0x3
rule log openat
rule trap ptrace
rule errno 1 socket arg0 != 1
rule errno 97 socket arg0 == 10
call openat 0 0x2000 0
call openat 0 0x2000 0x1
call socket 10 1 0
call socket 1 1 0
call getpid
call ptrace 16 1234
```

```expected hidden
openat(0, 0x2000, 0) -> log
openat(0, 0x2000, 0x1) -> errno 13
socket(10, 1, 0) -> errno 1
socket(1, 1, 0) -> allow
getpid() -> allow
ptrace(16, 1234) -> trap
allow 2, log 1, errno 2, trap 1, kill 0
```

```stdin
rule allow mmap arg2 < 4 arg3 >= 0x20
rule kill mmap arg2 & 0x4
call mmap 0 4096 3 0x22
call mmap 0 4096 7 0x22
call mmap 0 4096 1 0x2
```

```expected hidden
mmap(0, 4096, 3, 0x22) -> allow
mmap(0, 4096, 7, 0x22) -> kill
process killed
allow 1, log 0, errno 0, trap 0, kill 1
```
:::
