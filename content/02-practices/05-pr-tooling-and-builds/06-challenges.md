---
title: "Tooling and Builds: Challenges"
summary: Hard problems that rebuild everyday build tooling in miniature - a CMake usage-requirement and link-line resolver, a CI sanitizer-log triager, a rebuild-cost analyzer for include graphs, a warnings baseline gate, and hierarchical clang-tidy configuration.
---

These problems simulate the tools you just learned to use. Each one is a small but real program: parse a
precisely specified input, model the tool's rules faithfully, and print an exact report. The hidden tests
cover the edge cases that trip up real implementations (diamonds, cycles, missing data, renamed files), so
read each specification twice before you start.

## Warm-up: predict the output

:::quiz
All libraries below are **static**. `app` (an executable) links `PRIVATE` to `net`; `net` links `PRIVATE`
to `zlib` and `PUBLIC` to `asio` (a header-only `INTERFACE` library). Which libraries appear on `app`'s link
line?

- [ ] `net` only
- [x] `net` and `zlib`
- [ ] `net`, `zlib` and `asio`
- [ ] `net` and `asio`

`libnet.a` is just an archive; its references into zlib are still unresolved, so CMake carries the `PRIVATE`
static dependency to the final link (as `$<LINK_ONLY:zlib>`). `asio` is an `INTERFACE` library: `app` does
compile with its headers (through `net`'s `PUBLIC` link), but it has no file of its own to link.
:::

:::quiz
What does this command line end up with?

```console
$ clang++ -fsanitize=address,undefined -fno-sanitize=all -fsanitize=thread -O1 -g main.cpp
```

- [ ] An error: `address` and `thread` can't be combined
- [x] Only ThreadSanitizer
- [ ] ThreadSanitizer and UBSan
- [ ] No sanitizers: `-fno-sanitize=all` wins

Sanitizer flags are processed left to right. `-fno-sanitize=all` clears `address` and `undefined`, then
`-fsanitize=thread` enables TSan alone, which is a valid combination.
:::

## Problems

:::exercise CMake target resolver {hard}
Compute, for CMake targets, which libraries' usage requirements each target compiles with and which
libraries end up on its link line.

**Input:** lines until the end of input:

| Line | Meaning |
| --- | --- |
| `static NAME`, `shared NAME`, `interface NAME`, `executable NAME` | declares a target of that kind |
| `link A SCOPE B1 B2 ...` | `target_link_libraries(A SCOPE B1 B2 ...)`, `SCOPE` is `PUBLIC`, `PRIVATE` or `INTERFACE` |
| `query NAME` | print the report for `NAME` |

A linked name that was never declared is a plain **system library** (like `m` or `pthread`). Targets are
declared before they're used, there are no cycles, nothing links an executable, and interface libraries only
have `INTERFACE` links. All `query` lines come last.

**Compile set** (whose usage requirements a target is built with): the **interface** of a declared target
`X` is every declared `Y` that `X` links with `PUBLIC` or `INTERFACE`, plus the interface of each such `Y`.
The compile set of `A` contains every declared `B` that `A` links with `PRIVATE` or `PUBLIC`, plus the
interface of each such `B`. System libraries never appear in compile sets.

**Link line** (for executables and shared libraries): the **link contribution** of a name `D` is
- for a system library: `-lD` alone;
- for a static library: `D` itself, plus the link contribution of **every** name it links (any scope: a
  static archive's dependencies are still unresolved);
- for a shared library: `D` itself, plus the link contribution of what it links `PUBLIC` or `INTERFACE`
  (its `PRIVATE` dependencies were already linked into the `.so`);
- for an interface library: only the link contribution of what it links (it has no file of its own).

The link line of `A` is the union of the link contributions of everything `A` links `PRIVATE` or `PUBLIC`.

**Output** for `query NAME`:
- `NAME: unknown target` if it isn't declared,
- `NAME: interface library, nothing to build` for an interface library,
- otherwise two lines: `NAME compile: ...` and `NAME link: ...`, each listing names sorted as strings and
  separated by spaces, or `(none)` if empty. For a static library, the second line is
  `NAME link: (static archive)`.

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
#include <set>
#include <sstream>
#include <string>
#include <vector>

enum class Kind { Static, Shared, Interface, Executable };

struct Edge {
    std::string to;
    std::string scope;
};

std::map<std::string, Kind> kinds;
std::map<std::string, std::vector<Edge>> links;

bool declared(const std::string& name) { return kinds.count(name) > 0; }

void addInterface(const std::string& target, std::set<std::string>& out) {
    for (const auto& e : links[target]) {
        if (e.scope == "PRIVATE" || !declared(e.to)) continue;
        if (out.insert(e.to).second) addInterface(e.to, out);
    }
}

void addLinkContribution(const std::string& name, std::set<std::string>& out, std::set<std::string>& visited) {
    if (!visited.insert(name).second) return;
    if (!declared(name)) {
        out.insert("-l" + name);
        return;
    }
    Kind kind = kinds[name];
    if (kind == Kind::Static || kind == Kind::Shared) out.insert(name);
    for (const auto& e : links[name]) {
        if (kind == Kind::Shared && e.scope == "PRIVATE") continue;
        addLinkContribution(e.to, out, visited);
    }
}

void printList(const std::string& label, const std::set<std::string>& items) {
    std::cout << label << ':';
    if (items.empty()) std::cout << " (none)";
    for (const auto& i : items) std::cout << ' ' << i;
    std::cout << '\n';
}

int main() {
    const std::map<std::string, Kind> kindWords{
        {"static", Kind::Static}, {"shared", Kind::Shared}, {"interface", Kind::Interface}, {"executable", Kind::Executable}};
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (auto k = kindWords.find(cmd); k != kindWords.end()) {
            std::string name;
            in >> name;
            kinds[name] = k->second;
        } else if (cmd == "link") {
            std::string from, scope, to;
            in >> from >> scope;
            while (in >> to) links[from].push_back({to, scope});
        } else if (cmd == "query") {
            std::string name;
            in >> name;
            if (!declared(name)) {
                std::cout << name << ": unknown target\n";
                continue;
            }
            if (kinds[name] == Kind::Interface) {
                std::cout << name << ": interface library, nothing to build\n";
                continue;
            }
            std::set<std::string> compile, linkLine, visited;
            for (const auto& e : links[name]) {
                if (e.scope == "INTERFACE") continue;
                if (declared(e.to)) {
                    compile.insert(e.to);
                    addInterface(e.to, compile);
                }
                addLinkContribution(e.to, linkLine, visited);
            }
            printList(name + " compile", compile);
            if (kinds[name] == Kind::Static) std::cout << name << " link: (static archive)\n";
            else printList(name + " link", linkLine);
        }
    }
}
```

```hint
Write two recursive functions: one for the **interface** (follows only non-`PRIVATE` edges, declared
targets only) and one for the **link contribution** (what it follows depends on the kind of library).
Keep them separate: the rules really are different.
```

```hint
In the link contribution, an interface library adds its dependencies but not itself, and a system library
adds `-lNAME`. A `visited` set avoids walking a shared dependency twice in a diamond.
```

```stdin
executable app
static net
static zlib
shared ssl
interface asio
link net PUBLIC asio
link net PRIVATE zlib
link net PRIVATE ssl
link app PRIVATE net
query app
query net
query asio
```

```expected
app compile: asio net
app link: net ssl zlib
net compile: asio ssl zlib
net link: (static archive)
asio: interface library, nothing to build
```

```stdin
executable viewer
shared render
static math
static png
interface gl_headers
link render PRIVATE png
link render PUBLIC math
link render INTERFACE gl_headers
link gl_headers INTERFACE dl
link math PRIVATE m
link viewer PRIVATE render
query viewer
query render
query math
query ghost
```

```expected
viewer compile: gl_headers math render
viewer link: -ldl -lm math render
render compile: math png
render link: -lm math png
math compile: (none)
math link: (static archive)
ghost: unknown target
```

```stdin
executable tool
executable tests
shared core
static util
static log
interface fmt
static fmtlib
link fmt INTERFACE fmtlib
link log PUBLIC fmt
link util PRIVATE log
link util INTERFACE pthread
link core PRIVATE util
link core PUBLIC log
link tool PRIVATE core util
link tests PRIVATE util
query tool
query core
query tests
query util
query fmt
```

```expected hidden
tool compile: core fmt fmtlib log util
tool link: -lpthread core fmtlib log util
core compile: fmt fmtlib log util
core link: -lpthread fmtlib log util
tests compile: util
tests link: -lpthread fmtlib log util
util compile: fmt fmtlib log
util link: (static archive)
fmt: interface library, nothing to build
```

```stdin
executable hello
shared plugin
link plugin PRIVATE dl
query hello
query plugin
```

```expected hidden
hello compile: (none)
hello link: (none)
plugin compile: (none)
plugin link: -ldl
```
:::

:::exercise Sanitizer log triage {hard}
A nightly CI job runs every test binary under sanitizers and produces one long log. Turn it into a short,
de-duplicated list of issues, worst first.

**Input:** log lines until the end of input. Recognize these reports:

- **ASan**: starts at a line containing `ERROR: AddressSanitizer: `. Kind: the first word after that text,
  or the second word if the first is `attempting`.
- **MSan**: starts at a line containing `WARNING: MemorySanitizer: `. Kind: the first word after it.
- **TSan**: starts at a line containing `WARNING: ThreadSanitizer: `. Kind: the rest of the line, up to (not
  including) ` (pid=` if present.
- **LSan**: starts at a line containing `ERROR: LeakSanitizer: `. Inside it, every line starting with
  `Direct leak of` or `Indirect leak of` starts a separate finding of kind `direct leak` or
  `indirect leak`.
- A report (ASan, MSan, TSan, LSan) ends at the next line starting with `SUMMARY:`, at the next report
  header, or at the end of input.
- **UBSan**: any line containing `: runtime error: ` is a finding by itself. Its kind is the message after
  that text up to the first `:` (or the end), and its location is the text before `: runtime error: `.

**Frames.** A frame line, after leading spaces, starts with `#` followed by digits and a space. Two formats:
- ASan/MSan/LSan: `#N 0xADDR in FUNCTION LOCATION` (the token after `#N` starts with `0x`): the function is
  the text between ` in ` and the last space, the location is the last token.
- TSan: `#N FUNCTION LOCATION (MODULE)`: drop the last token (the module, in parentheses); then the location
  is the last remaining token and the function is everything between `#N ` and it.

A frame is a **user frame** unless its location starts with `/usr/`, `../` or `(`. For ASan, MSan and TSan
findings, the location and function come from the first user frame of the **first stack** of the report
(the first run of consecutive frame lines). For each LSan finding, from the first user frame of the frames
that follow its `Direct/Indirect leak` line. If there is no user frame, the location is `?`.

**Grouping:** findings with the same tool, kind, location and function are one **issue**.

**Output:** one line per issue, ordered by tool (ASan, MSan, TSan, UBSan, LSan), then by count (highest
first), then location, then kind, then function (as strings):

```text
[TOOL] KIND at LOCATION in FUNCTION (xCOUNT)
```

For UBSan issues and issues with location `?`, leave out ` in FUNCTION`. Finally print
`N unique issues, M reports` (`M` = total findings), or only `no sanitizer reports` if there were none.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "no sanitizer reports\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <optional>
#include <string>
#include <tuple>
#include <vector>

struct Frame {
    std::string function, location;
};

std::optional<Frame> parseFrame(const std::string& raw) {
    std::size_t s = raw.find_first_not_of(' ');
    if (s == std::string::npos || raw[s] != '#') return std::nullopt;
    std::size_t sp = raw.find(' ', s);
    if (sp == std::string::npos || sp == s + 1) return std::nullopt;
    for (std::size_t i = s + 1; i < sp; ++i)
        if (raw[i] < '0' || raw[i] > '9') return std::nullopt;
    std::string rest = raw.substr(sp + 1);
    if (rest.rfind("0x", 0) == 0) {
        std::size_t in = rest.find(" in ");
        std::size_t last = rest.rfind(' ');
        if (in == std::string::npos || last <= in + 3) return std::nullopt;
        return Frame{rest.substr(in + 4, last - in - 4), rest.substr(last + 1)};
    }
    std::size_t moduleStart = rest.rfind(' ');
    if (moduleStart == std::string::npos) return std::nullopt;
    rest.erase(moduleStart);
    std::size_t last = rest.rfind(' ');
    if (last == std::string::npos) return std::nullopt;
    return Frame{rest.substr(0, last), rest.substr(last + 1)};
}

bool isUserFrame(const Frame& f) {
    for (const char* prefix : {"/usr/", "../", "("})
        if (f.location.rfind(prefix, 0) == 0) return false;
    return true;
}

struct Finding {
    std::string tool, kind;
    std::optional<Frame> frame;
    bool collecting = true;      // still inside (or before) the stack we read
    bool sawFrame = false;
};

const std::map<std::string, int> toolRank{{"ASan", 0}, {"MSan", 1}, {"TSan", 2}, {"UBSan", 3}, {"LSan", 4}};

int main() {
    // key: rank, tool, kind, location, function
    std::map<std::tuple<int, std::string, std::string, std::string, std::string>, int> issues;
    int reports = 0;
    std::optional<Finding> current;
    bool inLeakReport = false;

    auto finish = [&] {
        if (!current) return;
        std::string loc = current->frame ? current->frame->location : "?";
        std::string fn = current->frame ? current->frame->function : "";
        ++issues[{toolRank.at(current->tool), current->tool, current->kind, loc, fn}];
        ++reports;
        current.reset();
    };
    auto wordAfter = [](const std::string& s, std::size_t pos) { return s.substr(pos, s.find(' ', pos) - pos); };

    std::string line;
    while (std::getline(std::cin, line)) {
        if (auto p = line.find("ERROR: AddressSanitizer: "); p != std::string::npos) {
            finish();
            inLeakReport = false;
            std::size_t start = p + 25;
            std::string kind = wordAfter(line, start);
            if (kind == "attempting") kind = wordAfter(line, start + kind.size() + 1);
            current = Finding{"ASan", kind, std::nullopt};
        } else if (auto p2 = line.find("WARNING: MemorySanitizer: "); p2 != std::string::npos) {
            finish();
            inLeakReport = false;
            current = Finding{"MSan", wordAfter(line, p2 + 26), std::nullopt};
        } else if (auto p3 = line.find("WARNING: ThreadSanitizer: "); p3 != std::string::npos) {
            finish();
            inLeakReport = false;
            std::string rest = line.substr(p3 + 26);
            current = Finding{"TSan", rest.substr(0, rest.find(" (pid=")), std::nullopt};
        } else if (line.find("ERROR: LeakSanitizer: ") != std::string::npos) {
            finish();
            inLeakReport = true;
        } else if (inLeakReport && (line.rfind("Direct leak of", 0) == 0 || line.rfind("Indirect leak of", 0) == 0)) {
            finish();
            current = Finding{"LSan", line[0] == 'D' ? "direct leak" : "indirect leak", std::nullopt};
        } else if (line.rfind("SUMMARY:", 0) == 0) {
            finish();
            inLeakReport = false;
        } else if (auto p4 = line.find(": runtime error: "); p4 != std::string::npos) {
            std::string message = line.substr(p4 + 17);
            ++issues[{toolRank.at("UBSan"), "UBSan", message.substr(0, message.find(':')), line.substr(0, p4), ""}];
            ++reports;
        } else if (current && current->collecting) {
            if (auto f = parseFrame(line)) {
                current->sawFrame = true;
                if (!current->frame && isUserFrame(*f)) current->frame = f;
            } else if (current->sawFrame) {
                current->collecting = false;
            }
        }
    }
    finish();

    if (reports == 0) {
        std::cout << "no sanitizer reports\n";
        return 0;
    }
    struct Row {
        int rank, count;
        std::string tool, kind, location, function;
    };
    std::vector<Row> rows;
    for (const auto& [key, count] : issues) {
        const auto& [rank, tool, kind, loc, fn] = key;
        rows.push_back({rank, count, tool, kind, loc, fn});
    }
    std::sort(rows.begin(), rows.end(), [](const Row& a, const Row& b) {
        return std::tie(a.rank, b.count, a.location, a.kind, a.function) <
               std::tie(b.rank, a.count, b.location, b.kind, b.function);
    });
    for (const auto& r : rows) {
        std::cout << '[' << r.tool << "] " << r.kind << " at " << r.location;
        if (r.tool != "UBSan" && r.location != "?") std::cout << " in " << r.function;
        std::cout << " (x" << r.count << ")\n";
    }
    std::cout << rows.size() << " unique issues, " << reports << " reports\n";
}
```

```hint
Model it as a small state machine: a "current finding" that is created by a header (or a
`Direct/Indirect leak` line), collects frames, and is finished by `SUMMARY:`, the next header, or the end of
input. UBSan lines are complete findings on their own.
```

```hint
"First stack" means: once you've seen at least one frame line, the first non-frame line ends the stack.
Lines before the first frame (like `READ of size 4 ...`) don't end it.
```

```hint
To sort "count highest first" with `std::tie`, swap the two sides for that one field:
`std::tie(a.rank, b.count, ...) < std::tie(b.rank, a.count, ...)`.
```

```stdin
[ RUN      ] Stats.Sum
==4821==ERROR: AddressSanitizer: heap-buffer-overflow on address 0x502000000024 at pc 0x55d0 bp 0x7ffd sp 0x7ffd
READ of size 4 at 0x502000000024 thread T0
    #0 0x55d0c4a1b2f2 in sum(std::vector<int, std::allocator<int> > const&) /src/stats.cpp:8
    #1 0x55d0c4a1b5a7 in main /src/main.cpp:14

0x502000000024 is located 0 bytes after 20-byte region [0x502000000010,0x502000000024)
allocated by thread T0 here:
    #0 0x7f3a8e6b8357 in operator new(unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:99
    #1 0x55d0c4a1b55b in main /src/main.cpp:13
SUMMARY: AddressSanitizer: heap-buffer-overflow /src/stats.cpp:8 in sum(std::vector<int, std::allocator<int> > const&)
[ RUN      ] Hash.Mix
/src/hash.cpp:12:15: runtime error: signed integer overflow: 2147483600 * 31 cannot be represented in type 'int'
/src/hash.cpp:12:15: runtime error: signed integer overflow: 2147483000 * 31 cannot be represented in type 'int'
[ RUN      ] Counter.Threads
==================
WARNING: ThreadSanitizer: data race (pid=9123)
  Write of size 4 at 0x55a8f0c3e014 by thread T2:
    #0 worker(int) /src/counter.cpp:9 (app+0x1384)
    #1 std::__invoke_impl /usr/include/c++/13/bits/invoke.h:61 (app+0x1c2e)

  Previous write of size 4 at 0x55a8f0c3e014 by thread T1:
    #0 worker(int) /src/counter.cpp:9 (app+0x1384)
SUMMARY: ThreadSanitizer: data race /src/counter.cpp:9 in worker(int)
==================
[ RUN      ] Stats.Mean
==4830==ERROR: AddressSanitizer: heap-buffer-overflow on address 0x502000000034 at pc 0x55d0 bp 0x7ffd sp 0x7ffd
READ of size 4 at 0x502000000034 thread T0
    #0 0x55d0c4a1b2f2 in sum(std::vector<int, std::allocator<int> > const&) /src/stats.cpp:8
    #1 0x55d0c4a1b6a0 in mean(std::vector<int, std::allocator<int> > const&) /src/stats.cpp:15
SUMMARY: AddressSanitizer: heap-buffer-overflow /src/stats.cpp:8 in sum(std::vector<int, std::allocator<int> > const&)

==5120==ERROR: LeakSanitizer: detected memory leaks

Direct leak of 64 byte(s) in 1 object(s) allocated from:
    #0 0x7f2b9c8b8357 in operator new(unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:99
    #1 0x55e3a7f0b1d6 in make_buffer(unsigned long) /src/buffer.cpp:4
    #2 0x55e3a7f0b4a1 in main /src/main.cpp:9

SUMMARY: AddressSanitizer: 64 byte(s) leaked in 1 allocation(s).
```

```expected
[ASan] heap-buffer-overflow at /src/stats.cpp:8 in sum(std::vector<int, std::allocator<int> > const&) (x2)
[TSan] data race at /src/counter.cpp:9 in worker(int) (x1)
[UBSan] signed integer overflow at /src/hash.cpp:12:15 (x2)
[LSan] direct leak at /src/buffer.cpp:4 in make_buffer(unsigned long) (x1)
4 unique issues, 6 reports
```

```stdin
==31337==ERROR: AddressSanitizer: attempting double-free on 0x602000000010 in thread T0:
    #0 0x7f8d3c4b6f1d in operator delete(void*, unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:164
    #1 0x5633a1e0a2b7 in Buffer::~Buffer() /src/buffer.h:12
    #2 0x5633a1e0a3c1 in main /src/main.cpp:20
==7731==WARNING: MemorySanitizer: use-of-uninitialized-value
    #0 0x55f1d2a4e1b6 in classify(int) /src/grade.cpp:6:9
    #1 0x55f1d2a4e3c0 in main /src/grade.cpp:15:5

  Uninitialized value was created by an allocation of 'score' in the stack frame of function 'main'
    #0 0x55f1d2a4e2f0 in main /src/grade.cpp:11
SUMMARY: MemorySanitizer: use-of-uninitialized-value /src/grade.cpp:6:9 in classify(int)
WARNING: ThreadSanitizer: lock-order-inversion (potential deadlock) (pid=4242)
  Cycle in lock order graph: M0 (0x7b0c00000000) => M1 (0x7b0c00000040) => M0
    #0 pthread_mutex_lock ../../../../src/libsanitizer/sanitizer_common/sanitizer_common_interceptors.inc:4324 (libtsan.so.2+0x4f6ee)
    #1 Account::transfer(Account&, int) /src/bank.cpp:31 (bank+0x1a2b)
SUMMARY: ThreadSanitizer: lock-order-inversion (potential deadlock) /src/bank.cpp:31 in Account::transfer(Account&, int)
/src/bits.cpp:7:20: runtime error: shift exponent 40 is too large for 32-bit type 'int'
/src/a.cpp:3:1: runtime error: division by zero
```

```expected
[ASan] double-free at /src/buffer.h:12 in Buffer::~Buffer() (x1)
[MSan] use-of-uninitialized-value at /src/grade.cpp:6:9 in classify(int) (x1)
[TSan] lock-order-inversion (potential deadlock) at /src/bank.cpp:31 in Account::transfer(Account&, int) (x1)
[UBSan] division by zero at /src/a.cpp:3:1 (x1)
[UBSan] shift exponent 40 is too large for 32-bit type 'int' at /src/bits.cpp:7:20 (x1)
5 unique issues, 5 reports
```

```stdin
[==========] 42 tests from 7 test suites ran. (1203 ms total)
[  PASSED  ] 42 tests.
```

```expected hidden
no sanitizer reports
```

```stdin
==1==ERROR: LeakSanitizer: detected memory leaks

Direct leak of 48 byte(s) in 1 object(s) allocated from:
    #0 0x7f00 in malloc ../../../../src/libsanitizer/asan/asan_malloc_linux.cpp:69
    #1 0x7f01 in strdup (/lib/x86_64-linux-gnu/libc.so.6+0x9a3cf)

Indirect leak of 32 byte(s) in 2 object(s) allocated from:
    #0 0x7f00 in operator new(unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:99
    #1 0x5501 in Tree::insert(int) /src/tree.cpp:20

Indirect leak of 16 byte(s) in 1 object(s) allocated from:
    #0 0x7f00 in operator new(unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:99
    #1 0x5501 in Tree::insert(int) /src/tree.cpp:20

SUMMARY: AddressSanitizer: 96 byte(s) leaked in 4 allocation(s).
==2==ERROR: AddressSanitizer: SEGV on unknown address 0x000000000000 (pc 0x5502 bp 0x7ffd sp 0x7ffc T0)
==2==The signal is caused by a READ memory access.
    #0 0x5502 in Tree::find(int) const /src/tree.cpp:41
    #1 0x5503 in main /src/main.cpp:7
```

```expected hidden
[ASan] SEGV at /src/tree.cpp:41 in Tree::find(int) const (x1)
[LSan] indirect leak at /src/tree.cpp:20 in Tree::insert(int) (x2)
[LSan] direct leak at ? (x1)
3 unique issues, 4 reports
```
:::

:::exercise Rebuild cost analyzer {hard}
Find the headers that make incremental builds slow, and try out forward declarations before touching any
code.

**Input:** lines until the end of input, in any order:

| Line | Meaning |
| --- | --- |
| `FILE: INC1 INC2 ...` | `FILE` directly includes these files (possibly none); each file has at most one such line |
| `cost FILE N` | compiling the `.cpp` file `FILE` takes `N` seconds (`.cpp` files without a `cost` line take 1) |
| `top K` | print the `K` most expensive headers (fewer if there aren't that many) |
| `change F1 F2 ...` | print what must be rebuilt if all these files change |
| `forward H X` | replace `H`'s `#include` of `X` with a forward declaration (removes the edge `H -> X`) |

Commands act on the graph as it is at that point. A **header** is any file whose name doesn't end in
`.cpp` that has appeared in the graph so far (on either side of a `:` line). Include cycles are possible.

**Rebuild set** of a set of files: every `.cpp` file that is one of them or includes one of them, directly
or transitively. Its **cost** is the sum of the compile times of those `.cpp` files.

**Output:**
- `top K`: one line per header `NAME: T TUs, cost C`, where `T` is the size of the header's rebuild set and
  `C` its cost; ordered by cost (highest first), then `T` (highest first), then name.
- `change ...`: `rebuild N files, cost C:` followed by the files sorted by name, each preceded by a space
  (just `rebuild 0 files, cost 0` if empty).
- `forward H X`: `H: now forward-declares X` if the edge existed, otherwise `H: does not include X`.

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
#include <set>
#include <sstream>
#include <string>
#include <vector>

std::map<std::string, std::set<std::string>> includedBy;   // reverse edges
std::set<std::string> files;
std::map<std::string, long long> cost;

bool isCpp(const std::string& f) { return f.size() >= 4 && f.compare(f.size() - 4, 4, ".cpp") == 0; }

std::set<std::string> rebuildSet(const std::vector<std::string>& changed) {
    std::set<std::string> seen(changed.begin(), changed.end());
    std::vector<std::string> stack(changed.begin(), changed.end());
    while (!stack.empty()) {
        std::string f = stack.back();
        stack.pop_back();
        for (const auto& p : includedBy[f])
            if (seen.insert(p).second) stack.push_back(p);
    }
    std::set<std::string> result;
    for (const auto& f : seen)
        if (isCpp(f)) result.insert(f);
    return result;
}

long long costOf(const std::set<std::string>& tus) {
    long long total = 0;
    for (const auto& f : tus) total += cost.count(f) ? cost[f] : 1;
    return total;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "cost") {
            std::string f;
            long long n;
            in >> f >> n;
            cost[f] = n;
        } else if (first == "top") {
            std::size_t k;
            in >> k;
            struct Row {
                std::string name;
                std::size_t tus;
                long long cost;
            };
            std::vector<Row> rows;
            for (const auto& f : files) {
                if (isCpp(f)) continue;
                auto set = rebuildSet({f});
                rows.push_back({f, set.size(), costOf(set)});
            }
            std::sort(rows.begin(), rows.end(), [](const Row& a, const Row& b) {
                if (a.cost != b.cost) return a.cost > b.cost;
                if (a.tus != b.tus) return a.tus > b.tus;
                return a.name < b.name;
            });
            for (std::size_t i = 0; i < rows.size() && i < k; ++i)
                std::cout << rows[i].name << ": " << rows[i].tus << " TUs, cost " << rows[i].cost << '\n';
        } else if (first == "change") {
            std::vector<std::string> changed;
            std::string f;
            while (in >> f) changed.push_back(f);
            auto set = rebuildSet(changed);
            std::cout << "rebuild " << set.size() << " files, cost " << costOf(set);
            if (!set.empty()) std::cout << ':';
            for (const auto& s : set) std::cout << ' ' << s;
            std::cout << '\n';
        } else if (first == "forward") {
            std::string h, x;
            in >> h >> x;
            if (includedBy[x].erase(h)) std::cout << h << ": now forward-declares " << x << '\n';
            else std::cout << h << ": does not include " << x << '\n';
        } else if (first.back() == ':') {
            std::string file = first.substr(0, first.size() - 1);
            files.insert(file);
            std::string inc;
            while (in >> inc) {
                files.insert(inc);
                includedBy[inc].insert(file);
            }
        }
    }
}
```

```hint
Keep the graph reversed (who includes this file?), so a rebuild set is a plain graph search from the
changed files. A `seen` set makes cycles harmless.
```

```hint
`forward H X` only removes one edge. Store reverse edges in a `std::set` so removal is easy:
`includedBy[X].erase(H)` returns how many elements it removed.
```

```stdin
main.cpp: app.h log.h
app.cpp: app.h
app.h: model.h log.h
model.cpp: model.h
model.h: <vector> types.h
log.cpp: log.h
log.h: types.h
types.h:
cost main.cpp 4
cost app.cpp 6
cost model.cpp 10
top 3
change types.h
forward app.h model.h
top 3
change model.h log.cpp
```

```expected
types.h: 4 TUs, cost 21
<vector>: 3 TUs, cost 20
model.h: 3 TUs, cost 20
rebuild 4 files, cost 21: app.cpp log.cpp main.cpp model.cpp
app.h: now forward-declares model.h
types.h: 4 TUs, cost 21
log.h: 3 TUs, cost 11
app.h: 2 TUs, cost 10
rebuild 2 files, cost 11: log.cpp model.cpp
```

```stdin
a.h: b.h
b.h: a.h
x.cpp: a.h
y.cpp: b.h
cost x.cpp 5
cost y.cpp 5
top 5
forward a.h b.h
forward a.h b.h
change b.h
change nothing.h
```

```expected
a.h: 2 TUs, cost 10
b.h: 2 TUs, cost 10
a.h: now forward-declares b.h
a.h: does not include b.h
rebuild 1 files, cost 5: y.cpp
rebuild 0 files, cost 0
```

```stdin
common.h: platform.h config.h
config.h:
platform.h:
net.h: common.h
net.cpp: net.h
db.cpp: common.h
ui.cpp: config.h
cost net.cpp 7
cost db.cpp 3
cost ui.cpp 7
top 2
forward common.h config.h
top 10
change config.h platform.h
```

```expected hidden
config.h: 3 TUs, cost 17
common.h: 2 TUs, cost 10
common.h: now forward-declares config.h
common.h: 2 TUs, cost 10
platform.h: 2 TUs, cost 10
config.h: 1 TUs, cost 7
net.h: 1 TUs, cost 7
rebuild 3 files, cost 17: db.cpp net.cpp ui.cpp
```
:::

:::exercise Warnings baseline gate {hard}
Teams adopting clang-tidy on legacy code record a **baseline** of today's warnings and fail CI only on
**new** ones. Implement that gate.

**Input:** three sections, each starting with a header line: `[baseline]`, then `[renames]`, then
`[current]`. Diagnostic lines in `[baseline]` and `[current]` have the form
`FILE:LINE:COL: SEVERITY: MESSAGE [CHECK]` where `SEVERITY` is `warning` or `error`: find the first
occurrence of `: warning: ` or `: error: `; the part before it ends with `:LINE:COL`, and `FILE` is
everything before that. `MESSAGE` is the text between the severity and the last ` [`. Lines in `[renames]`
are `OLD -> NEW` (a file was renamed since the baseline was recorded).

**Matching:** line and column numbers are ignored (code moves). A diagnostic's **key** is
`(FILE, CHECK, MESSAGE)`; baseline files are first renamed according to `[renames]`. Baseline lines with
severity `error` are ignored. Go through the current diagnostics in order:
- an `error` is always **new** (errors are never baselined);
- a `warning` whose key still has an unused matching baseline entry uses up one of them and is **old**;
- otherwise it is **new**.

Baseline entries never used up were **fixed**.

**Output:**
1. `new: ` + the original line, for each new diagnostic in input order,
2. `fixed: F` (number of unused baseline entries),
3. `result: PASS` if nothing is new, otherwise `result: FAIL (N new)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "fixed: 0\nresult: PASS\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <optional>
#include <string>
#include <tuple>
#include <vector>

struct Diagnostic {
    std::string file, severity, message, check;
};

std::optional<Diagnostic> parse(const std::string& line) {
    std::size_t w = line.find(": warning: ");
    std::size_t e = line.find(": error: ");
    std::size_t p = std::min(w, e);
    if (p == std::string::npos) return std::nullopt;
    std::string severity = (p == w) ? "warning" : "error";
    std::string loc = line.substr(0, p);
    std::size_t c2 = loc.rfind(':');
    std::size_t c1 = loc.rfind(':', c2 - 1);
    std::size_t msgStart = p + 2 + severity.size() + 2;
    std::size_t bracket = line.rfind(" [");
    if (bracket == std::string::npos || bracket < msgStart) return std::nullopt;
    return Diagnostic{loc.substr(0, c1), severity, line.substr(msgStart, bracket - msgStart),
                      line.substr(bracket + 2, line.size() - bracket - 3)};
}

int main() {
    using Key = std::tuple<std::string, std::string, std::string>;
    std::vector<Diagnostic> baseline;
    std::map<std::string, std::string> renames;
    std::map<Key, int> available;
    std::string section, line;
    std::vector<std::string> fresh;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        if (line == "[baseline]" || line == "[renames]" || line == "[current]") {
            section = line;
            if (section == "[current]") {
                for (auto d : baseline) {
                    if (d.severity == "error") continue;
                    if (auto r = renames.find(d.file); r != renames.end()) d.file = r->second;
                    ++available[{d.file, d.check, d.message}];
                }
            }
            continue;
        }
        if (section == "[renames]") {
            std::size_t arrow = line.find(" -> ");
            if (arrow != std::string::npos) renames[line.substr(0, arrow)] = line.substr(arrow + 4);
        } else if (section == "[baseline]") {
            if (auto d = parse(line)) baseline.push_back(*d);
        } else if (section == "[current]") {
            auto d = parse(line);
            if (!d) continue;
            bool isNew = true;
            if (d->severity == "warning") {
                auto it = available.find({d->file, d->check, d->message});
                if (it != available.end() && it->second > 0) {
                    --it->second;
                    isNew = false;
                }
            }
            if (isNew) fresh.push_back(line);
        }
    }
    int fixed = 0;
    for (const auto& [key, count] : available) fixed += count;
    for (const auto& l : fresh) std::cout << "new: " << l << '\n';
    std::cout << "fixed: " << fixed << '\n';
    if (fresh.empty()) std::cout << "result: PASS\n";
    else std::cout << "result: FAIL (" << fresh.size() << " new)\n";
}
```

```hint
Treat the baseline as a **multiset** of keys: a `std::map<key, int>` of remaining counts. Each matching
current warning decrements a count; whatever remains at the end was fixed.
```

```hint
Apply the renames to the baseline before counting (once you reach `[current]`), so that a warning recorded
for `src/old_name.cpp` matches the same warning in `src/new_name.cpp`.
```

```stdin
[baseline]
src/parser.cpp:42:10: warning: use nullptr [modernize-use-nullptr]
src/parser.cpp:57:10: warning: use nullptr [modernize-use-nullptr]
src/net.cpp:12:5: warning: do not use 'else' after 'return' [readability-else-after-return]
[renames]
[current]
src/parser.cpp:44:10: warning: use nullptr [modernize-use-nullptr]
src/parser.cpp:59:10: warning: use nullptr [modernize-use-nullptr]
src/parser.cpp:80:3: warning: use nullptr [modernize-use-nullptr]
src/net.cpp:30:7: warning: 'buf' used after it was moved [bugprone-use-after-move]
```

```expected
new: src/parser.cpp:80:3: warning: use nullptr [modernize-use-nullptr]
new: src/net.cpp:30:7: warning: 'buf' used after it was moved [bugprone-use-after-move]
fixed: 1
result: FAIL (2 new)
```

```stdin
[baseline]
src/legacy/old_io.cpp:10:1: warning: do not declare C-style arrays [modernize-avoid-c-arrays]
src/legacy/old_io.cpp:11:1: warning: do not declare C-style arrays [modernize-avoid-c-arrays]
src/main.cpp:3:1: error: 'missing.h' file not found [clang-diagnostic-error]
src/util.cpp:5:5: warning: variable 'x' can be declared 'const' [misc-const-correctness]
[renames]
src/legacy/old_io.cpp -> src/io/file_io.cpp
[current]
src/io/file_io.cpp:20:1: warning: do not declare C-style arrays [modernize-avoid-c-arrays]
src/io/file_io.cpp:21:1: warning: do not declare C-style arrays [modernize-avoid-c-arrays]
src/main.cpp:3:1: error: 'missing.h' file not found [clang-diagnostic-error]
```

```expected
new: src/main.cpp:3:1: error: 'missing.h' file not found [clang-diagnostic-error]
fixed: 1
result: FAIL (1 new)
```

```stdin
[baseline]
a.cpp:1:1: warning: msg with [brackets] inside [check-a]
[renames]
[current]
a.cpp:9:9: warning: msg with [brackets] inside [check-a]
```

```expected hidden
fixed: 0
result: PASS
```

```stdin
[baseline]
C:/proj/a.cpp:1:1: warning: same text [check-a]
b.cpp:1:1: warning: same text [check-a]
[renames]
b.cpp -> c.cpp
[current]
C:/proj/a.cpp:2:2: warning: same text [check-b]
b.cpp:1:1: warning: same text [check-a]
c.cpp:7:1: warning: same text [check-a]
C:/proj/a.cpp:3:3: warning: same text [check-a]
```

```expected hidden
new: C:/proj/a.cpp:2:2: warning: same text [check-b]
new: b.cpp:1:1: warning: same text [check-a]
fixed: 0
result: FAIL (2 new)
```
:::

:::exercise Hierarchical clang-tidy config {hard}
clang-tidy uses the `.clang-tidy` file in the nearest directory above each source file, and a file with
`InheritParentConfig: true` extends the configuration of the next one up. Work out which checks are enabled
for given files.

**Input:** configuration blocks, then queries, until the end of input:

| Line | Meaning |
| --- | --- |
| `config DIR` | starts the `.clang-tidy` file in directory `DIR` (an absolute path like `/`, `/src`, `/src/net`; no trailing `/` except for the root) |
| `Checks: GLOBS` | the current file's comma-separated glob list (spaces around entries are ignored, empty entries skipped) |
| `InheritParentConfig: true` | the current file inherits (default: it doesn't) |
| `check FILE CHECK1 CHECK2 ...` | query: which of these checks run on `FILE` |

**Rules:**
- Directory `D` **contains** path `P` if `D` is `/` (and `P` isn't `/`), or `P` starts with `D` followed by
  `/`. So `/src` contains `/src/a.cpp` but not `/srcx/a.cpp`.
- The config for a file is the one whose directory contains it and is the longest. The **parent** of a
  config is the config whose directory contains its directory and is the longest.
- A config's effective glob list is its own globs; if it inherits, it is the parent's effective list
  followed by its own globs. With no parent, the parent's list is the **default**
  `clang-diagnostic-*,clang-analyzer-*`. A file with no config at all uses the default.
- A check is enabled if the **last** glob that matches it is positive (globs as in lesson 4: a leading `-`
  negates, `*` matches any text).

**Output** for each query: `FILE [DIR]: ` followed by the enabled checks among those queried, in query
order, separated by spaces, or `(none)`. `DIR` is the config's directory, or `default`.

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

struct Glob {
    std::string pattern;
    bool positive;
};

struct Config {
    std::vector<Glob> own;
    bool inherit = false;
};

std::map<std::string, Config> configs;

bool matches(const std::string& p, const std::string& t) {
    std::size_t i = 0, j = 0, star = std::string::npos, mark = 0;
    while (j < t.size()) {
        if (i < p.size() && p[i] == '*') { star = i++; mark = j; }
        else if (i < p.size() && p[i] == t[j]) { ++i; ++j; }
        else if (star != std::string::npos) { i = star + 1; j = ++mark; }
        else return false;
    }
    while (i < p.size() && p[i] == '*') ++i;
    return i == p.size();
}

std::vector<Glob> parseGlobs(const std::string& text) {
    std::vector<Glob> globs;
    std::istringstream in(text);
    std::string item;
    while (std::getline(in, item, ',')) {
        std::size_t b = item.find_first_not_of(" \t");
        if (b == std::string::npos) continue;
        item = item.substr(b, item.find_last_not_of(" \t") - b + 1);
        if (item[0] == '-') globs.push_back({item.substr(1), false});
        else globs.push_back({item, true});
    }
    return globs;
}

bool contains(const std::string& dir, const std::string& path) {
    if (dir == "/") return path != "/";
    return path.size() > dir.size() && path.compare(0, dir.size(), dir) == 0 && path[dir.size()] == '/';
}

// the config directory closest to `path` (strictly containing it), or "" if none
std::string nearestConfig(const std::string& path) {
    std::string best;
    bool found = false;
    for (const auto& [dir, cfg] : configs)
        if (contains(dir, path) && (!found || dir.size() > best.size())) { best = dir; found = true; }
    return found ? best : "";
}

std::vector<Glob> effective(const std::string& dir) {
    const Config& cfg = configs.at(dir);
    std::vector<Glob> result;
    if (cfg.inherit) {
        std::string parent = nearestConfig(dir);
        result = parent.empty() ? parseGlobs("clang-diagnostic-*,clang-analyzer-*") : effective(parent);
    }
    result.insert(result.end(), cfg.own.begin(), cfg.own.end());
    return result;
}

int main() {
    std::string current, line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "config") {
            in >> current;
            configs[current];
        } else if (first == "Checks:") {
            configs[current].own = parseGlobs(line.substr(line.find(':') + 1));
        } else if (first == "InheritParentConfig:") {
            std::string value;
            in >> value;
            configs[current].inherit = (value == "true");
        } else if (first == "check") {
            std::string file;
            in >> file;
            std::string dir = nearestConfig(file);
            std::vector<Glob> globs = dir.empty() ? parseGlobs("clang-diagnostic-*,clang-analyzer-*") : effective(dir);
            std::cout << file << " [" << (dir.empty() ? "default" : dir) << "]:";
            bool any = false;
            std::string name;
            while (in >> name) {
                bool on = false;
                for (const auto& g : globs)
                    if (matches(g.pattern, name)) on = g.positive;
                if (on) {
                    std::cout << ' ' << name;
                    any = true;
                }
            }
            if (!any) std::cout << " (none)";
            std::cout << '\n';
        }
    }
}
```

```hint
Finding "the nearest config above a path" is the same operation for files and for configs (a config's
parent is the nearest config above its directory), so write it once: among all config directories that
contain the path, take the longest.
```

```hint
Build effective lists recursively: inherited globs come **first**, the config's own globs after them, so
that "last match wins" lets a child override its parent.
```

```stdin
config /
Checks: -*,bugprone-*,performance-*
config /src/legacy
Checks: -*,bugprone-use-after-move
config /src/net
InheritParentConfig: true
Checks: modernize-*,-bugprone-easily-swappable-parameters
check /src/main.cpp bugprone-use-after-move modernize-use-nullptr performance-for-range-copy
check /src/legacy/old.cpp bugprone-use-after-move bugprone-infinite-loop performance-for-range-copy
check /src/net/socket.cpp modernize-use-nullptr bugprone-easily-swappable-parameters bugprone-infinite-loop
check /src/network/x.cpp modernize-use-nullptr bugprone-infinite-loop
```

```expected
/src/main.cpp [/]: bugprone-use-after-move performance-for-range-copy
/src/legacy/old.cpp [/src/legacy]: bugprone-use-after-move
/src/net/socket.cpp [/src/net]: modernize-use-nullptr bugprone-infinite-loop
/src/network/x.cpp [/]: bugprone-infinite-loop
```

```stdin
config /work/app
InheritParentConfig: true
Checks: -clang-analyzer-deadcode.*, readability-*
config /work/app/ui
InheritParentConfig: true
Checks: -readability-magic-numbers
config /work/app/ui/generated
Checks: -*
check /tmp/scratch.cpp clang-analyzer-core.NullDereference readability-magic-numbers
check /work/app/main.cpp clang-analyzer-core.NullDereference clang-analyzer-deadcode.DeadStores readability-magic-numbers
check /work/app/ui/window.cpp readability-magic-numbers readability-else-after-return clang-analyzer-deadcode.DeadStores
check /work/app/ui/generated/moc.cpp clang-analyzer-core.NullDereference readability-else-after-return
```

```expected
/tmp/scratch.cpp [default]: clang-analyzer-core.NullDereference
/work/app/main.cpp [/work/app]: clang-analyzer-core.NullDereference readability-magic-numbers
/work/app/ui/window.cpp [/work/app/ui]: readability-else-after-return
/work/app/ui/generated/moc.cpp [/work/app/ui/generated]: (none)
```

```stdin
config /
Checks: *
config /a
InheritParentConfig: true
Checks: -*,x-*
config /a/b
InheritParentConfig: true
Checks: y-*
config /a/bc
Checks: -*
check /a/b/f.cpp x-one y-one z-one
check /a/bc/f.cpp x-one y-one z-one
check /a/f.cpp x-one y-one z-one
check /f.cpp x-one
check /ab/f.cpp z-one
```

```expected hidden
/a/b/f.cpp [/a/b]: x-one y-one
/a/bc/f.cpp [/a/bc]: (none)
/a/f.cpp [/a]: x-one
/f.cpp [/]: x-one
/ab/f.cpp [/]: z-one
```
:::
