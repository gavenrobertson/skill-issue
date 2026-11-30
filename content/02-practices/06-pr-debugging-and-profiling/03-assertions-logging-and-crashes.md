---
title: Assertions, Logging and Reading Crashes
summary: Making bugs announce themselves - assert and static_assert versus error handling, always-on checks with std::source_location, logging levels and what good log lines look like, and how to read what a crashing program leaves behind - segfaults, aborts, uncaught exceptions, exit statuses and core dumps.
---

A program that fails **loudly and close to the bug** is easy to debug. One that carries on with corrupted
state and fails later, somewhere else, is not. This lesson is about the code you write *before* the bug
appears (assertions and logging) and about reading what a crash leaves behind.

## Assertions

`assert(condition)` from `<cassert>` checks an **invariant**: something that must be true if the program
is correct. If it's false, the program prints the expression, file, line and function, and calls `abort()`:

```cpp
#include <cassert>

double average(const std::vector<double>& v) {
    assert(!v.empty() && "average() needs at least one value");   // the string shows up in the message
    return std::accumulate(v.begin(), v.end(), 0.0) / v.size();
}
```

```text
app: stats.cpp:5: double average(const std::vector<double>&): Assertion `!v.empty() && "average() needs at least one value"' failed.
Aborted (core dumped)
```

Rules for asserts:

- Assert **programmer errors** (broken invariants, violated preconditions inside your own code), never
  conditions that depend on the outside world: bad user input, missing files and network errors are
  expected situations that need real error handling.
- Asserts disappear when `NDEBUG` is defined (Release builds), so **no side effects** inside them, and don't
  rely on them for security.
- `static_assert(cond, "msg")` checks at **compile time** and costs nothing at run time. Use it for
  assumptions about types and platforms:

```cpp
static_assert(sizeof(std::uint32_t) == 4);
static_assert(std::is_trivially_copyable_v<PacketHeader>, "PacketHeader is sent with memcpy");
```

### Checks that stay on

Some invariants are worth checking in production, where a clean failure beats silent corruption. A small
helper with `std::source_location` (C++20) reports where it was called from, without a macro:

```cpp run
#include <iostream>
#include <source_location>
#include <stdexcept>
#include <string>

void check(bool condition, const char* what, std::source_location where = std::source_location::current()) {
    if (!condition)
        throw std::logic_error(std::string("check failed: ") + what + " at line " + std::to_string(where.line())
                               + " in " + where.function_name());
}

int percent(int part, int whole) {
    check(whole > 0, "whole > 0");
    return part * 100 / whole;
}

int main() {
    std::cout << percent(1, 4) << '\n';
    try {
        std::cout << percent(1, 0) << '\n';
    } catch (const std::logic_error& e) {
        std::cout << e.what() << '\n';
    }
}
```

```output
25
check failed: whole > 0 at line 13 in int percent(int, int)
```

Whether a failed check throws, logs and continues, or aborts is a project-wide policy decision (the "Core
Guidelines" module discusses error-handling policies). C++26 adds **contracts** (`pre`, `post` and
`contract_assert`) to express preconditions and invariants in the language itself, with a choice of what
happens on violation; until your compiler supports them, `assert` plus a project `check` helper is the
standard approach.

## Logging

Logs are how you debug a program you can't attach a debugger to: a server, a customer's machine, last
night's CI run. Every serious codebase has a logging library (spdlog, glog, Boost.Log, or an in-house one)
with **levels**:

| Level | Use it for | Typically enabled |
| --- | --- | --- |
| `TRACE` | very detailed flow, every message in a protocol | only while chasing a specific bug |
| `DEBUG` | internal state useful to developers | development builds, on demand in production |
| `INFO` | normal, significant events: started, connected, config loaded, job finished | always |
| `WARN` | something unexpected that the program handled: retrying, falling back, deprecated option | always |
| `ERROR` | an operation failed: a request couldn't be served, a file couldn't be written | always |
| `FATAL` / `CRITICAL` | the program can't continue and is about to exit | always |

A **threshold** (say `INFO`) prints that level and everything more severe. Good log lines:

```text
2026-11-30T14:03:27.512Z INFO  [net] connected peer=10.0.0.7:5432 latency_ms=12
2026-11-30T14:03:29.001Z WARN  [db] query slow duration_ms=2311 table=orders retry=1
2026-11-30T14:03:31.774Z ERROR [api] request failed request_id=8f3a2c status=500 error="timeout talking to db"
```

- **Timestamp** (UTC, ISO 8601, milliseconds), **level**, **component**, then a message with **key=value**
  fields that tools can search and aggregate (or full JSON lines, "structured logging").
- Enough context to act on: *which* request, *which* file, *what* error.
- No secrets (passwords, tokens, personal data); see module 8.
- Not in hot loops at `INFO`. A disabled level should cost almost nothing, which is why logging libraries
  check the level **before** formatting the message:

```cpp
// The message is only built if DEBUG is enabled.
if (logger.enabled(Level::Debug)) logger.debug("state: " + describe(huge_object));
// spdlog does the same check inside: spdlog::debug("state: {}", describe(huge_object)) still evaluates
// describe(), so guard expensive arguments explicitly.
```

## Reading crash output

When a program dies, the shell and the C++ runtime leave clues. Learn to read them at a glance.

**Segmentation fault**: an invalid memory access (null pointer, dangling pointer, out-of-bounds, stack
overflow from infinite recursion).

```text
$ ./app
Segmentation fault (core dumped)
$ echo $?
139
```

**Abort**: the program called `abort()`: a failed `assert`, `std::terminate`, or the C library detecting
heap corruption.

```text
free(): double free detected in tcache 2
Aborted (core dumped)
$ echo $?
134
```

**Uncaught exception**: `std::terminate` prints the exception type and its `what()`, then aborts:

```text
terminate called after throwing an instance of 'std::out_of_range'
  what():  vector::_M_range_check: __n (which is 5) >= this->size() (which is 3)
Aborted (core dumped)
```

This one tells you a lot: `.at(5)` was called on a vector of size 3. It doesn't tell you **where**; run it
in gdb with `catch throw` to stop at the `throw`, or look at the core dump's backtrace.

**Exit statuses.** On Linux and macOS, a process killed by signal `S` is reported by the shell as status
`128 + S`:

| Status | Signal | Usual cause |
| --- | --- | --- |
| 134 | 6 `SIGABRT` | `assert`, `std::terminate`, heap corruption detected by `malloc`/`free` |
| 136 | 8 `SIGFPE` | integer division by zero |
| 137 | 9 `SIGKILL` | `kill -9`, or the kernel's out-of-memory killer (check `dmesg`) |
| 139 | 11 `SIGSEGV` | invalid memory access |
| 141 | 13 `SIGPIPE` | writing to a closed pipe (`./app \| head`) |
| 143 | 15 `SIGTERM` | asked to stop (`kill`, a container shutting down) |

(On Windows, crashes show up as exception codes such as `0xC0000005`, access violation.)

### Stack traces and core dumps

A crash message without a stack trace is half the story. Options, from best to simplest:

- A **core dump** (lesson 2): the full memory image, loadable in gdb. It contains everything in memory,
  including secrets, so treat core files from production as sensitive data.
- A **crash reporter** (Crashpad, Breakpad, Sentry) that writes a minidump and uploads it.
- `std::stacktrace::current()` (C++23, `<stacktrace>`) to log the stack when an error is detected, for
  example in a `std::set_terminate` handler.

## Common mistakes

- `assert(file.is_open())` for a file the user named: that's input, not an invariant, and the check vanishes
  in Release.
- Side effects in asserts: `assert(queue.pop())`.
- Logging everything at `INFO`, so the important line drowns; or logging nothing, so production failures
  are mysteries.
- Building expensive log messages that are then discarded by the level filter.
- `catch (...) {}` that swallows the exception that would have told you what went wrong.

:::quiz
Which of these is a good use of `assert`?

- [ ] `assert(argc == 2);` to check that the user passed a file name
- [x] `assert(index < size_);` inside a private helper whose callers already validated the index
- [ ] `assert(socket.connect(addr));`
- [ ] `assert(config_file_exists);`

Asserts check things that can only be false if **your code** has a bug. User arguments, files and network
connections can fail in a correct program, and `assert(socket.connect(addr))` would even remove the
connection attempt in a Release build.
:::

:::quiz
A CI job reports that a test binary "exited with status 137". What's the most likely explanation?

- [ ] An assertion failed
- [ ] A segmentation fault
- [x] It was killed with SIGKILL, often by the out-of-memory killer or a timeout
- [ ] An uncaught exception

137 = 128 + 9, and signal 9 is `SIGKILL`, which can't be caught. Assertions and uncaught exceptions end in
`SIGABRT` (134); segfaults are 139.
:::

:::exercise Filter by log level {easy}
Implement a log threshold.

**Input:** the first line is the threshold, one of `TRACE`, `DEBUG`, `INFO`, `WARN`, `ERROR`, `FATAL` (from
least to most severe). Each following line is a log line whose first word is its level.

**Output:** every line whose level is at least as severe as the threshold, unchanged and in order. Lines
whose first word isn't one of the six levels (including empty lines) are **malformed** and are not printed.
Finish with `suppressed: S, malformed: M`, where `S` counts the valid lines below the threshold.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string threshold;
    std::getline(std::cin, threshold);
    std::string line;
    int suppressed = 0, malformed = 0;
    while (std::getline(std::cin, line)) {
        std::cout << line << '\n';
    }
    std::cout << "suppressed: " << suppressed << ", malformed: " << malformed << '\n';
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

int main() {
    const std::map<std::string, int> severity{
        {"TRACE", 0}, {"DEBUG", 1}, {"INFO", 2}, {"WARN", 3}, {"ERROR", 4}, {"FATAL", 5}};
    std::string threshold;
    std::getline(std::cin, threshold);
    int minimum = severity.at(threshold);
    std::string line;
    int suppressed = 0, malformed = 0;
    while (std::getline(std::cin, line)) {
        auto it = severity.find(line.substr(0, line.find(' ')));
        if (it == severity.end()) ++malformed;
        else if (it->second < minimum) ++suppressed;
        else std::cout << line << '\n';
    }
    std::cout << "suppressed: " << suppressed << ", malformed: " << malformed << '\n';
}
```

```hint
Map each level name to a number (`TRACE` = 0 ... `FATAL` = 5); then "at least as severe" is a plain `>=`.
```

```stdin
WARN
INFO [net] connected peer=10.0.0.7
WARN [db] query slow duration_ms=2311
DEBUG [cache] miss key=user:42
ERROR [api] request failed status=500
```

```expected
WARN [db] query slow duration_ms=2311
ERROR [api] request failed status=500
suppressed: 2, malformed: 0
```

```stdin
TRACE
TRACE enter parse()
info lowercase is not a level

FATAL out of memory
```

```expected
TRACE enter parse()
FATAL out of memory
suppressed: 0, malformed: 2
```

```stdin
FATAL
ERROR disk full
WARNING not a level either
```

```expected hidden
suppressed: 1, malformed: 1
```
:::

:::exercise Decode exit statuses {medium}
Turn the exit statuses a CI system reports into explanations.

**Input:** one status per line, until the end of input. Each line is meant to be an integer.

**Output:** one line per input line, according to the first matching rule:

| Status | Output |
| --- | --- |
| not an integer (anything other than an optional `-` followed by digits) | `LINE: not a number` |
| outside `0`-`255` | `N: invalid status` |
| `0` | `0: success` |
| `126` | `126: command not executable` |
| `127` | `127: command not found` |
| `129`-`159` with a signal `S = N - 128` from the table | `N: killed by signal S (NAME): CAUSE` |
| `129`-`159` with another signal | `N: killed by signal S` |
| anything else | `N: exited with status N` |

| S | NAME | CAUSE |
| --- | --- | --- |
| 1 | `SIGHUP` | hangup |
| 2 | `SIGINT` | interrupted |
| 4 | `SIGILL` | illegal instruction |
| 6 | `SIGABRT` | aborted |
| 7 | `SIGBUS` | bus error |
| 8 | `SIGFPE` | arithmetic error |
| 9 | `SIGKILL` | killed |
| 11 | `SIGSEGV` | segmentation fault |
| 13 | `SIGPIPE` | broken pipe |
| 15 | `SIGTERM` | terminated |

Print `N` as the number's value (`007` prints as `7`). Numbers have at most 9 digits.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        int n = std::stoi(line);
        std::cout << n << ": exited with status " << n << '\n';
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <map>
#include <string>
#include <utility>

bool isInteger(const std::string& s) {
    std::size_t i = (!s.empty() && s[0] == '-') ? 1 : 0;
    if (i == s.size()) return false;
    for (; i < s.size(); ++i)
        if (!std::isdigit(static_cast<unsigned char>(s[i]))) return false;
    return true;
}

int main() {
    const std::map<int, std::pair<std::string, std::string>> signals{
        {1, {"SIGHUP", "hangup"}},          {2, {"SIGINT", "interrupted"}},
        {4, {"SIGILL", "illegal instruction"}}, {6, {"SIGABRT", "aborted"}},
        {7, {"SIGBUS", "bus error"}},       {8, {"SIGFPE", "arithmetic error"}},
        {9, {"SIGKILL", "killed"}},         {11, {"SIGSEGV", "segmentation fault"}},
        {13, {"SIGPIPE", "broken pipe"}},   {15, {"SIGTERM", "terminated"}},
    };
    std::string line;
    while (std::getline(std::cin, line)) {
        if (!isInteger(line)) {
            std::cout << line << ": not a number\n";
            continue;
        }
        long long n = std::stoll(line);
        std::cout << n << ": ";
        if (n < 0 || n > 255) {
            std::cout << "invalid status\n";
        } else if (n == 0) {
            std::cout << "success\n";
        } else if (n == 126) {
            std::cout << "command not executable\n";
        } else if (n == 127) {
            std::cout << "command not found\n";
        } else if (n >= 129 && n <= 159) {
            int s = static_cast<int>(n - 128);
            std::cout << "killed by signal " << s;
            if (auto it = signals.find(s); it != signals.end())
                std::cout << " (" << it->second.first << "): " << it->second.second;
            std::cout << '\n';
        } else {
            std::cout << "exited with status " << n << '\n';
        }
    }
}
```

```hint
Validate before converting: `std::stoi("abc")` throws, and `std::stoi("12abc")` happily returns 12. Check
that the line is an optional `-` followed by at least one digit, then convert with `std::stoll`.
```

```stdin
0
1
134
139
137
```

```expected
0: success
1: exited with status 1
134: killed by signal 6 (SIGABRT): aborted
139: killed by signal 11 (SIGSEGV): segmentation fault
137: killed by signal 9 (SIGKILL): killed
```

```stdin
127
126
128
143
150
200
```

```expected
127: command not found
126: command not executable
128: exited with status 128
143: killed by signal 15 (SIGTERM): terminated
150: killed by signal 22
200: exited with status 200
```

```stdin
-1
256
abc
12abc

007
136
```

```expected hidden
-1: invalid status
256: invalid status
abc: not a number
12abc: not a number
: not a number
7: exited with status 7
136: killed by signal 8 (SIGFPE): arithmetic error
```
:::

:::exercise A logger that collapses repeats {medium}
Write a small `Logger` class like the ones in real logging libraries: it filters by level and collapses
runs of identical messages, the way syslog prints "last message repeated N times".

**Input:** commands, one per line, until the end of input:

| Command | Meaning |
| --- | --- |
| `level L` | set the threshold to `L` (initially `INFO`) |
| `log L COMPONENT MESSAGE...` | log `MESSAGE` (the rest of the line) at level `L` from `COMPONENT` |

Levels are `TRACE`, `DEBUG`, `INFO`, `WARN`, `ERROR`, from least to most severe.

**Behavior:**
- A message below the threshold is dropped and has no other effect.
- A message that passes the threshold is printed as `[L] COMPONENT: MESSAGE`, **unless** it is identical
  (same level, component and message) to the last message that passed. Then it is counted instead.
- Before printing a different message, and at the end of input, if repeats were counted, print
  `[L] COMPONENT: previous message repeated N times` (using the repeated message's level and component)
  and reset the count.
- At the end, print `counts: TRACE=a DEBUG=b INFO=c WARN=d ERROR=e`, counting every message that passed the
  threshold (repeats included).

Implement it as a class named `Logger`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        in >> cmd;
    }
}
```

```cpp solution
#include <array>
#include <iostream>
#include <sstream>
#include <string>

enum class Level { Trace, Debug, Info, Warn, Error };

constexpr std::array<const char*, 5> levelNames{"TRACE", "DEBUG", "INFO", "WARN", "ERROR"};

Level parseLevel(const std::string& s) {
    for (std::size_t i = 0; i < levelNames.size(); ++i)
        if (s == levelNames[i]) return static_cast<Level>(i);
    return Level::Info;
}

class Logger {
public:
    explicit Logger(std::ostream& out) : out_(out) {}

    void setLevel(Level level) { threshold_ = level; }

    void log(Level level, const std::string& component, const std::string& message) {
        if (level < threshold_) return;
        ++counts_[static_cast<std::size_t>(level)];
        if (hasLast_ && level == lastLevel_ && component == lastComponent_ && message == lastMessage_) {
            ++repeats_;
            return;
        }
        flushRepeats();
        out_ << '[' << levelNames[static_cast<std::size_t>(level)] << "] " << component << ": " << message << '\n';
        hasLast_ = true;
        lastLevel_ = level;
        lastComponent_ = component;
        lastMessage_ = message;
    }

    void finish() {
        flushRepeats();
        out_ << "counts:";
        for (std::size_t i = 0; i < levelNames.size(); ++i) out_ << ' ' << levelNames[i] << '=' << counts_[i];
        out_ << '\n';
    }

private:
    void flushRepeats() {
        if (repeats_ == 0) return;
        out_ << '[' << levelNames[static_cast<std::size_t>(lastLevel_)] << "] " << lastComponent_
             << ": previous message repeated " << repeats_ << " times\n";
        repeats_ = 0;
    }

    std::ostream& out_;
    Level threshold_ = Level::Info;
    std::array<int, 5> counts_{};
    bool hasLast_ = false;
    Level lastLevel_ = Level::Info;
    std::string lastComponent_, lastMessage_;
    int repeats_ = 0;
};

int main() {
    Logger logger(std::cout);
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, level;
        in >> cmd >> level;
        if (cmd == "level") {
            logger.setLevel(parseLevel(level));
        } else if (cmd == "log") {
            std::string component, message;
            in >> component;
            std::getline(in >> std::ws, message);
            logger.log(parseLevel(level), component, message);
        }
    }
    logger.finish();
}
```

```hint
The logger needs to remember the last message that **passed the filter** and how many times it has been
repeated since. Print the "repeated" line lazily: only when a different message arrives or at the end.
```

```hint
`std::getline(in >> std::ws, message)` reads the rest of the line after skipping the space that follows the
component.
```

```stdin
log INFO net connected
log DEBUG net handshake details
log WARN db slow query
log WARN db slow query
log WARN db slow query
log ERROR api request failed
```

```expected
[INFO] net: connected
[WARN] db: slow query
[WARN] db: previous message repeated 2 times
[ERROR] api: request failed
counts: TRACE=0 DEBUG=0 INFO=1 WARN=3 ERROR=1
```

```stdin
level WARN
log WARN disk almost full
log INFO disk check ok
log WARN disk almost full
level TRACE
log WARN disk almost full
log TRACE disk almost full
log WARN disk almost full!
```

```expected
[WARN] disk: almost full
[WARN] disk: previous message repeated 2 times
[TRACE] disk: almost full
[WARN] disk: almost full!
counts: TRACE=1 DEBUG=0 INFO=0 WARN=4 ERROR=0
```

```stdin
level ERROR
log WARN a b
```

```expected hidden
counts: TRACE=0 DEBUG=0 INFO=0 WARN=0 ERROR=0
```

```stdin
log INFO x same
log INFO x same
```

```expected hidden
[INFO] x: same
[INFO] x: previous message repeated 1 times
counts: TRACE=0 DEBUG=0 INFO=2 WARN=0 ERROR=0
```

```checks
must \b(class|struct)\s+Logger\b :: Implement the logger as a class named Logger.
```
:::
