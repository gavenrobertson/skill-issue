---
title: Buffered I/O, the Environment and Exit Codes
summary: The C stdio layer on top of file descriptors, full, line and unbuffered modes, how iostreams relate to stdio, why output goes missing, environment variables and argv, and every way a process can end, with the exit status your shell sees.
---

## stdio: a buffer in front of a file descriptor

`std::FILE*` from `<cstdio>` (and `std::cout`, which sits on top of it by default) is a user-space
**buffer** in front of a file descriptor. `std::fprintf` and `std::fputs` format into the buffer; only when
the buffer is flushed does a single `write` syscall send it to the fd. That turns thousands of tiny writes
into a few big ones.

| Function | Equivalent | Notes |
| --- | --- | --- |
| `std::fopen(path, "r"/"w"/"a"/"r+")` | `open` | allocates the `FILE` and its buffer |
| `std::fread`, `std::fgets`, `std::fgetc` | `read` | served from the buffer, refilled in big blocks |
| `std::fwrite`, `std::fputs`, `std::fprintf` | `write` | appended to the buffer |
| `std::fflush(f)` | `write` | pushes the buffer to the fd now |
| `std::fseek`, `std::ftell` | `lseek` | flushes or discards the buffer as needed |
| `std::fclose(f)` | `close` | flushes, then closes |
| `fileno(f)` (POSIX) | | the underlying fd |

### Three buffering modes

| Mode | Flushed when | Default for |
| --- | --- | --- |
| **fully buffered** (`_IOFBF`) | the buffer is full, or on `fflush`/`fclose`/exit | files, and `stdout` when it is a pipe or file |
| **line buffered** (`_IOLBF`) | a `\n` is written, the buffer is full, or input is read from a terminal | `stdout` when it is a terminal |
| **unbuffered** (`_IONBF`) | every operation | `stderr` |

`std::setvbuf(f, buf, mode, size)` chooses the mode and buffer size; it must be called right after opening,
before any other operation on the stream. You can watch the buffer hold data back by checking the file's
size on disk:

```cpp run
#include <cstdio>
#include <iostream>
#include <sys/stat.h>

long size_on_disk(const char* path) {
    struct stat st;
    return stat(path, &st) == 0 ? static_cast<long>(st.st_size) : -1;
}

int main() {
    const char* path = "sys_stdio_demo.tmp";

    std::FILE* full = std::fopen(path, "w");
    if (!full) return 1;
    std::setvbuf(full, nullptr, _IOFBF, 4096);         // fully buffered, 4 KiB
    std::fputs("first line\n", full);
    std::cout << "after fputs:  " << size_on_disk(path) << " bytes on disk\n";
    std::fflush(full);
    std::cout << "after fflush: " << size_on_disk(path) << " bytes on disk\n";
    std::fclose(full);

    std::FILE* line = std::fopen(path, "a");
    if (!line) return 1;
    std::setvbuf(line, nullptr, _IOLBF, 4096);         // line buffered
    std::fputs("no newline yet", line);
    std::cout << "line mode, no newline: " << size_on_disk(path) << '\n';
    std::fputs("... now\n", line);
    std::cout << "line mode, after \\n:   " << size_on_disk(path) << '\n';
    std::fclose(line);
    std::remove(path);
}
```

```output
after fputs:  0 bytes on disk
after fflush: 11 bytes on disk
line mode, no newline: 11
line mode, after \n:   33
```

### Where output goes missing

Buffers live in your process's memory, so anything still buffered is **lost** if the process dies without
flushing:

- a crash (segfault, `std::abort`, an uncaught exception that calls `std::terminate`);
- `_exit()` / `std::_Exit()`, which end the process immediately;
- a `printf` "debugging" line before a crash that never shows up, because stdout was a pipe (fully buffered)
  rather than your terminal. Print debug output to `std::cerr` (unbuffered), or flush.

```cpp
std::printf("got here\n");     // to a terminal: line buffered, appears. To `| less`: may never appear
int* p = nullptr;
*p = 1;                        // SIGSEGV: the buffer dies with the process
```

The opposite surprise happens with `fork()`: the child gets a copy of the parent's memory, *including
unflushed buffers*, so buffered text is printed twice, once by each process. Flush before forking.

### iostreams and stdio

By default the standard streams are **synchronized with stdio**: `std::cout` writes go through C's `stdout`,
so mixing `printf` and `std::cout` keeps the order. Two classic performance switches:

```cpp
std::ios::sync_with_stdio(false);   // cout gets its own buffer: much faster, but don't mix with printf now
std::cin.tie(nullptr);              // don't flush cout before every cin read
```

`std::endl` is `'\n'` **plus a flush**. In a loop writing a big file it forces one `write` syscall per line;
use `'\n'` unless you need the flush. `std::cerr` is unbuffered (it has `unitbuf` set), and `std::clog` is
the buffered version of standard error.

Writing with the raw `write(1, ...)` *bypasses* the buffer, so it can overtake text you printed earlier
with `std::cout` that is still sitting in the buffer. Flush first (`std::cout.flush()` or `std::fflush(stdout)`)
if you mix the two.

## The environment and the command line

Every process receives two lists from whoever started it: the **arguments** (`argc`/`argv` in `main`) and
the **environment**, a list of `NAME=value` strings. Children inherit a copy of the environment; changing it
never affects the parent (which is why a program can't change the `PATH` of the shell that started it).

```cpp run
#include <cstdlib>
#include <iostream>

int main(int argc, char* argv[]) {
    std::cout << "arguments: " << argc - 1 << '\n';           // argv[0] is the program's name or path

    const char* home = std::getenv("SKILL_ISSUE_DEMO_UNSET");
    std::cout << "unset variable: " << (home ? home : "(null)") << '\n';   // nullptr if not set

    setenv("SKILL_ISSUE_DEMO", "42", 1);                      // POSIX; 1 = overwrite an existing value
    std::cout << "after setenv: " << std::getenv("SKILL_ISSUE_DEMO") << '\n';
    setenv("SKILL_ISSUE_DEMO", "99", 0);                      // 0 = keep the existing value
    std::cout << "no overwrite: " << std::getenv("SKILL_ISSUE_DEMO") << '\n';
    unsetenv("SKILL_ISSUE_DEMO");
    std::cout << "after unsetenv: " << (std::getenv("SKILL_ISSUE_DEMO") ? "set" : "unset") << '\n';
    (void)argv;
}
```

```output
arguments: 0
unset variable: (null)
after setenv: 42
no overwrite: 42
after unsetenv: unset
```

Rules: never modify the string `getenv` returns (it points into the environment block, and a later
`setenv` may free it); `setenv`/`getenv` are **not thread-safe** with respect to each other, so set
variables at startup only; and treat environment values as untrusted input. The whole environment is
reachable through the global `extern char** environ;`.

## How a process ends

| Way out | Runs `atexit` handlers and static destructors | Flushes stdio | Exit status |
| --- | --- | --- | --- |
| `return n;` from `main` | yes | yes | `n` |
| `std::exit(n)` | yes (but **not** destructors of local objects!) | yes | `n` |
| `std::quick_exit(n)` | only `at_quick_exit` handlers | no | `n` |
| `std::_Exit(n)` / POSIX `_exit(n)` | no | no | `n` |
| `std::abort()` | no | no | killed by `SIGABRT` |
| uncaught exception | calls `std::terminate`, which calls `std::abort` | no | killed by `SIGABRT` |
| fatal signal (segfault, `kill -9`) | no | no | killed by that signal |

`std::atexit` registers functions to run at normal exit, **in reverse order of registration**,
interleaved with the destruction of static objects:

```cpp run
#include <cstdlib>
#include <iostream>

struct Global {
    ~Global() { std::cout << "static destructor\n"; }
} global;

void first() { std::cout << "atexit: registered first, runs last\n"; }
void second() { std::cout << "atexit: registered second, runs first\n"; }

int main() {
    std::atexit(first);
    std::atexit(second);
    std::cout << "main returns\n";
    return EXIT_SUCCESS;              // 0; EXIT_FAILURE is 1
}
```

```output
main returns
atexit: registered second, runs first
atexit: registered first, runs last
static destructor
```

(`global` was constructed before `main`, so it is destroyed after the handlers registered later.)

### The exit status

The parent (usually your shell) receives the status through `wait`. Only the **low 8 bits** of the exit code
survive, so `exit(256)` looks like success and `exit(-1)` arrives as 255. Shells report a death by signal as
**128 + signal number**:

| `$?` in the shell | Meaning |
| --- | --- |
| 0 | success |
| 1 to 125 | the program chose this failure code |
| 126 | found but not executable |
| 127 | command not found |
| 128 + N | killed by signal N: 134 = `SIGABRT` (6), 137 = `SIGKILL` (9), 139 = `SIGSEGV` (11), 143 = `SIGTERM` (15) |

Conventions: 0 for success, small positive numbers for different failures (`grep` returns 1 for "no match"
and 2 for "error"), and document them. Return failures from `main` rather than calling `std::exit` deep in
the code, so destructors run.

## Common mistakes

- **Debug prints to a buffered stdout** before a crash, then concluding the code never ran.
- **`std::endl` in hot loops.**
- **Mixing `write(1, ...)` with buffered output** without flushing.
- **`std::exit` from deep inside the program**: local objects aren't destroyed, so their files aren't
  flushed and temp files aren't removed.
- **Returning a negative or huge value from `main`**: only `value & 0xff` arrives.
- **Calling `setenv` while other threads might call `getenv`.**

:::quiz
`./report > out.txt` prints 10 lines with `std::printf` and then crashes with a segmentation fault. What is
most likely in `out.txt`?

- [ ] All 10 lines: `printf` writes immediately
- [x] Nothing, or only whatever filled complete buffers: stdout to a file is fully buffered and the buffer died with the process
- [ ] Exactly the first line: stdout is line buffered

When stdout is a file or pipe, it is fully buffered (typically 4 or 8 KiB). Ten short lines stay in the
buffer, and a crash doesn't flush it. On a terminal, the same program would have shown all ten lines.
:::

:::quiz
A program ends with `return 300;` from `main`. What does `echo $?` print?

- [ ] `300`
- [x] `44`
- [ ] `255`
- [ ] `1`

Only the low 8 bits of the exit code are passed to the parent: `300 % 256 = 44`.
:::

:::exercise What does $? say? {easy}
Compute the exit status a shell reports for different ways a program can end.

**Input:** lines until the input ends, each one of:
- `exit N` or `return N`: the program exited with code `N` (any `int`, possibly negative or large);
- `signal N`: killed by signal `N` (1 to 64);
- `abort`: called `std::abort()` (`SIGABRT` is signal 6);
- `notfound`: the command doesn't exist;
- `noexec`: the file exists but isn't executable.

**Output:** one line per input line: `$? = V`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
        long n = 0;
        if (kind == "exit" || kind == "return" || kind == "signal") std::cin >> n;
        std::cout << "$? = " << n << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
        long n = 0;
        if (kind == "exit" || kind == "return" || kind == "signal") std::cin >> n;
        long status = 0;
        if (kind == "exit" || kind == "return") status = n & 0xff;   // only the low 8 bits survive
        else if (kind == "signal") status = 128 + n;
        else if (kind == "abort") status = 128 + 6;
        else if (kind == "notfound") status = 127;
        else if (kind == "noexec") status = 126;
        std::cout << "$? = " << status << '\n';
    }
}
```

```hint
`n & 0xff` keeps the low 8 bits, and for negative numbers it gives the two's complement byte: `-1 & 0xff`
is 255.
```

```stdin
return 0
exit 3
signal 11
abort
```

```expected
$? = 0
$? = 3
$? = 139
$? = 134
```

```stdin
exit 256
exit -1
return 300
signal 9
notfound
noexec
exit -255
```

```expected hidden
$? = 0
$? = 255
$? = 44
$? = 137
$? = 127
$? = 126
$? = 1
```
:::

:::exercise Simulate stdio buffering {medium}
Model a `FILE` buffer and print every `write` syscall it makes.

**Input:** the first line is `MODE SIZE`, with `MODE` one of `full`, `line`, `none` and `SIZE >= 1` the
buffer size. Then commands until the input ends:
- `put TEXT`: output `TEXT`, which is everything after `put ` on the line, where the two characters `\n`
  stand for a newline;
- `flush`: write out the buffer if it isn't empty;
- `exit`: like `flush`, then print `exit` and stop;
- `abort`: print `abort: lost N bytes` (the buffered bytes that never get written) and stop.

If the input ends without `exit` or `abort`, behave as if it ended with `exit`.

**Buffering:** characters are added to the buffer one at a time. In `full` mode the buffer is written out as
soon as it holds `SIZE` characters. In `line` mode, also as soon as a newline was added. In `none` mode, each
`put` is one `write` of its whole text (and nothing is ever buffered).

**Output:** each write as `write(N): "TEXT"` with newlines shown as `\n`, plus the `exit` / `abort` line.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string mode;
    std::size_t size;
    std::cin >> mode >> size;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>

std::string show(const std::string& s) {
    std::string out;
    for (char c : s) out += c == '\n' ? std::string("\\n") : std::string(1, c);
    return out;
}

void sys_write(const std::string& data) {
    if (!data.empty()) std::cout << "write(" << data.size() << "): \"" << show(data) << "\"\n";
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

int main() {
    std::string mode;
    std::size_t size;
    std::cin >> mode >> size;
    std::string line;
    std::getline(std::cin, line);

    std::string buffer;
    auto flush = [&] {
        sys_write(buffer);
        buffer.clear();
    };
    while (std::getline(std::cin, line)) {
        if (line.rfind("put ", 0) == 0) {
            const std::string text = unescape(line.substr(4));
            if (mode == "none") {
                sys_write(text);
                continue;
            }
            for (char c : text) {
                buffer += c;
                if (buffer.size() == size || (mode == "line" && c == '\n')) flush();
            }
        } else if (line == "flush") {
            flush();
        } else if (line == "exit") {
            break;
        } else if (line == "abort") {
            std::cout << "abort: lost " << buffer.size() << " bytes\n";
            return 0;
        }
    }
    flush();
    std::cout << "exit\n";
}
```

```hint
Keep the buffer as a `std::string`. A single `flush` helper (write the buffer if non-empty, then clear it)
serves the size limit, newlines in line mode, `flush` and `exit`.
```

```hint
A `put` longer than the buffer produces several writes in `full` mode: the buffer fills up, is written, and
keeps filling.
```

```stdin
line 64
put hello
put , world\n
put no newline
abort
```

```expected
write(13): "hello, world\n"
abort: lost 10 bytes
```

```stdin
full 8
put 0123456789abcdefghij
flush
put \n
put tail
```

```expected
write(8): "01234567"
write(8): "89abcdef"
write(4): "ghij"
write(5): "\ntail"
exit
```

```stdin
none 4
put abc\ndef
put x
abort
```

```expected hidden
write(7): "abc\ndef"
write(1): "x"
abort: lost 0 bytes
```

```stdin
line 4
put ab\ncdefg\n
flush
put z
exit
put never
```

```expected hidden
write(3): "ab\n"
write(4): "cdef"
write(2): "g\n"
write(1): "z"
exit
```
:::

:::exercise Expand environment variables {hard}
Implement the variable expansion part of a shell on top of the real process environment.

**Input:** commands, one per line, until the input ends:
- `export NAME=VALUE`: expand `VALUE` (see below), then set the variable with `setenv`;
- `unset NAME`: remove it with `unsetenv`;
- `echo TEXT`: print the expansion of `TEXT` (everything after `echo `);
- `env`: print every variable that this program exported and that is still set, sorted by name, as
  `NAME=VALUE`, reading the values back with `getenv`.

**Expansion**, scanning left to right:
- `\$` produces a literal `$`, and `\\` a literal `\`; any other backslash is copied as is.
- `$NAME`: `NAME` is the longest run of letters, digits and `_` that starts with a letter or `_`. Replaced
  by the variable's value, or nothing if it is unset.
- `${NAME}`: the same, with explicit braces.
- `${NAME:-WORD}`: the value if the variable is set **and non-empty**, otherwise `WORD` (taken literally).
- `${NAME-WORD}`: the value if the variable is set (even if empty), otherwise `WORD`.
- A `$` not followed by a name start or `{` is a literal `$`.
- A `${` without a matching `}` makes the whole `echo` print `error: bad substitution` (and an `export`
  print the same and set nothing).

Variables that are never exported in a test are guaranteed to be unset.

```cpp starter
#include <cstdlib>
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("echo ", 0) == 0) std::cout << line.substr(5) << '\n';
    }
}
```

```cpp solution
#include <cctype>
#include <cstdlib>
#include <iostream>
#include <optional>
#include <set>
#include <string>

bool name_start(char c) { return std::isalpha(static_cast<unsigned char>(c)) || c == '_'; }
bool name_char(char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '_'; }

// returns nullopt on a bad substitution
std::optional<std::string> expand(const std::string& s) {
    std::string out;
    for (std::size_t i = 0; i < s.size(); ++i) {
        const char c = s[i];
        if (c == '\\' && i + 1 < s.size() && (s[i + 1] == '$' || s[i + 1] == '\\')) {
            out += s[++i];
            continue;
        }
        if (c != '$' || i + 1 == s.size()) {
            out += c;
            continue;
        }
        if (s[i + 1] == '{') {
            const std::size_t close = s.find('}', i + 2);
            if (close == std::string::npos) return std::nullopt;
            const std::string inside = s.substr(i + 2, close - i - 2);
            std::size_t n = 0;
            while (n < inside.size() && name_char(inside[n])) ++n;
            const std::string name = inside.substr(0, n), rest = inside.substr(n);
            const char* value = std::getenv(name.c_str());
            if (rest.rfind(":-", 0) == 0) out += (value && *value) ? std::string(value) : rest.substr(2);
            else if (rest.rfind("-", 0) == 0) out += value ? std::string(value) : rest.substr(1);
            else if (value) out += value;
            i = close;
        } else if (name_start(s[i + 1])) {
            std::size_t j = i + 1;
            while (j < s.size() && name_char(s[j])) ++j;
            const std::string name = s.substr(i + 1, j - i - 1);
            if (const char* value = std::getenv(name.c_str())) out += value;
            i = j - 1;
        } else {
            out += c;
        }
    }
    return out;
}

int main() {
    std::set<std::string> exported;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("echo ", 0) == 0 || line == "echo") {
            auto text = expand(line.size() > 5 ? line.substr(5) : "");
            std::cout << (text ? *text : "error: bad substitution") << '\n';
        } else if (line.rfind("export ", 0) == 0) {
            const std::string assignment = line.substr(7);
            const std::size_t eq = assignment.find('=');
            const std::string name = assignment.substr(0, eq);
            auto value = expand(eq == std::string::npos ? "" : assignment.substr(eq + 1));
            if (!value) {
                std::cout << "error: bad substitution\n";
                continue;
            }
            setenv(name.c_str(), value->c_str(), 1);
            exported.insert(name);
        } else if (line.rfind("unset ", 0) == 0) {
            unsetenv(line.substr(6).c_str());
        } else if (line == "env") {
            for (const std::string& name : exported)
                if (const char* v = std::getenv(name.c_str())) std::cout << name << '=' << v << '\n';
        }
    }
}
```

```hint
Write `expand` as a single left-to-right scan that appends to an output string. On `$`, look at the next
character: `{` starts a braced form (find the closing `}`), a name-start character starts a plain name, and
anything else means a literal `$`.
```

```hint
Inside braces, the name is the leading run of name characters; whatever follows decides the form: nothing,
`:-WORD` or `-WORD`. The difference between `:-` and `-` is only the empty-but-set case.
```

```hint
`std::getenv` returns `nullptr` for unset variables. For `env`, remember the names you exported in a
`std::set` (sorted) and skip the ones `getenv` no longer finds.
```

```stdin
export SI_NAME=world
echo hello, $SI_NAME!
echo [${SI_NAME}s] [$SI_NAMEs]
export SI_GREETING=hi $SI_NAME
echo $SI_GREETING
env
```

```expected
hello, world!
[worlds] []
hi world
SI_GREETING=hi world
SI_NAME=world
```

```stdin
export SI_EMPTY=
echo a=${SI_EMPTY:-default} b=${SI_EMPTY-default} c=${SI_MISSING-fallback} d=${SI_MISSING:-x}
echo cost: \$5 and $ alone and $1 and \\n
export SI_PATH=/bin
export SI_PATH=$SI_PATH:/usr/bin
echo ${SI_PATH}
unset SI_PATH
echo [${SI_PATH}] [$SI_PATH]
env
```

```expected hidden
a=default b= c=fallback d=x
cost: $5 and $ alone and $1 and \n
/bin:/usr/bin
[] []
SI_EMPTY=
```

```stdin
echo ${SI_BROKEN
export SI_BAD=${oops
echo $SI_BAD.
echo trailing $
echo $_SI_X1y-$SI_EMPTY2
```

```expected hidden
error: bad substitution
error: bad substitution
.
trailing $
-
```

```checks
must setenv :: Store variables in the real environment with setenv.
must getenv :: Read them back with getenv.
must unsetenv :: Remove them with unsetenv.
```
:::
