---
title: System Calls, Library Calls and errno
summary: The boundary between your program and the kernel. What a system call is and what it costs, how libc wraps it, reading strace output, how errors are reported through errno, and turning errno into C++ exceptions with std::system_error.
---

## Two worlds: user mode and kernel mode

Your program runs in **user mode**: it can compute, read and write its own memory, and nothing else. It
can't touch the disk, the network, the screen or another process's memory directly. Those belong to the
**kernel**, which runs in a privileged CPU mode. The only way across the boundary is a **system call**
(syscall): a special instruction that switches the CPU into kernel mode, runs a kernel function chosen by
number, and switches back.

On x86-64 Linux, a syscall puts its number in `rax` and its arguments in `rdi`, `rsi`, `rdx`, `r10`, `r8`,
`r9`, then executes the `syscall` instruction. The result comes back in `rax`. Writing "hi\n" to standard
output is syscall number 1, `write`:

```text
mov  eax, 1          ; syscall number: write
mov  edi, 1          ; fd 1 = standard output
lea  rsi, [msg]      ; buffer
mov  edx, 3          ; length
syscall              ; -> kernel; rax = bytes written, or -errno on failure
```

You almost never write that yourself. The C library (**libc**, glibc on most Linux systems) provides a thin
wrapper function for each syscall: `write()`, `read()`, `open()`, `close()` declared in `<unistd.h>` and
`<fcntl.h>`. They're POSIX functions, not part of standard C++, but every Unix-like system has them.

## Library calls vs system calls

Most functions you call never enter the kernel:

| Call | What happens |
| --- | --- |
| `std::strlen`, `std::sort`, `std::sqrt` | pure user-space computation: no syscall ever |
| `std::printf`, `std::cout <<` | formats into a user-space buffer; a `write` syscall happens only when the buffer is flushed |
| `malloc` / `new` | usually carves from memory already obtained; occasionally calls `brk` or `mmap` for more |
| `std::fopen` | allocates a `FILE` buffer, then calls `open` (really `openat`) |
| `write`, `read`, `open`, `close` | thin wrappers: one call, one syscall |
| `clock_gettime` | usually no syscall at all: served by the **vDSO**, kernel code mapped into your process |

A syscall costs far more than a function call: switching modes, saving state and (since the Spectre and
Meltdown mitigations) flushing some CPU state takes somewhere around 100 ns to a few microseconds. That's
why I/O libraries **buffer**: writing a 1 MB file one byte at a time with `write` makes a million
syscalls; with `fwrite` it makes a few hundred.

### Watching syscalls with `strace`

`strace ./program` prints every syscall a program makes. For a hello-world in C++ (abbreviated sample):

```text
execve("./hello", ["./hello"], 0x7ffc... /* 30 vars */) = 0
brk(NULL)                               = 0x55d5c6f1e000
openat(AT_FDCWD, "/lib/x86_64-linux-gnu/libstdc++.so.6", O_RDONLY|O_CLOEXEC) = 3
read(3, "\177ELF\2\1\1\3\0\0\0\0\0\0\0\0\3\0>\0\1\0\0\0"..., 832) = 832
mmap(NULL, 2275520, PROT_READ, MAP_PRIVATE|MAP_DENYWRITE, 3, 0) = 0x7f8e2c600000
close(3)                                = 0
...
openat(AT_FDCWD, "config.txt", O_RDONLY) = -1 ENOENT (No such file or directory)
write(1, "hello\n", 6)                  = 6
exit_group(0)                           = ?
+++ exited with 0 +++
```

Each line is `name(arguments) = result`. Most of a small program's syscalls are the dynamic linker loading
shared libraries. `strace -c` prints a summary table instead (counts and errors per syscall), and
`strace -e trace=openat,read` filters. It's the first tool to reach for when a program "can't find a file"
or hangs: you see exactly what it asked the kernel for.

## Reporting errors: return values and `errno`

The kernel reports failure by returning a negative error number. The libc wrapper turns that into the
POSIX convention:

- the function returns **-1** (or `nullptr`, for pointer-returning functions like `fopen`),
- and stores the error number in **`errno`** (from `<cerrno>`).

```cpp run
#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <iostream>
#include <unistd.h>

int main() {
    int fd = open("this_file_does_not_exist.txt", O_RDONLY);
    if (fd == -1) {
        int err = errno;     // save it immediately: the next library call may change it
        std::cout << "open failed: errno " << err << " = " << std::strerror(err) << '\n';
        std::cout << "is ENOENT? " << (err == ENOENT) << '\n';
    }

    if (close(12345) == -1) std::cout << "close: " << std::strerror(errno) << '\n';
    if (open(".", O_WRONLY) == -1) std::cout << "open . for writing: " << std::strerror(errno) << '\n';
}
```

```output
open failed: errno 2 = No such file or directory
is ENOENT? 1
close: Bad file descriptor
open . for writing: Is a directory
```

Rules that matter:

- **Check the return value, not `errno`.** `errno` is only meaningful right after a call that *reported*
  failure. Successful calls may leave garbage in it (they're allowed to set it to anything).
- **Save `errno` before doing anything else.** Printing a message, allocating memory or calling `close`
  can overwrite it.
- **`errno` is per thread** (it's a macro for a thread-local variable), so threads don't clobber each other.
- `std::strerror(e)` returns a human-readable message; `perror("context")` prints
  `context: message` to standard error.

Common values (numbers are for Linux; always compare with the names):

| Name | Message | Typical cause |
| --- | --- | --- |
| `ENOENT` | No such file or directory | wrong path |
| `EACCES` | Permission denied | file mode or directory permissions |
| `EEXIST` | File exists | `O_CREAT | O_EXCL` on an existing file |
| `EISDIR` / `ENOTDIR` | Is a directory / Not a directory | path points to the wrong kind of thing |
| `EBADF` | Bad file descriptor | using a closed or never-opened fd |
| `EINTR` | Interrupted system call | a signal arrived during a blocking call: retry |
| `EAGAIN` | Resource temporarily unavailable | non-blocking I/O has nothing to do right now |
| `EMFILE` | Too many open files | fd limit reached (often a leak) |
| `ENOSPC` | No space left on device | disk full |
| `EPIPE` | Broken pipe | writing to a pipe or socket nobody reads |

### Retrying on `EINTR`

A *blocking* syscall (reading from a terminal, a pipe, a socket) can be interrupted by a signal before it
does anything. It then fails with `EINTR`, which isn't a real error: the right response is to call it again.
Robust low-level code wraps such calls in a loop:

```cpp
ssize_t read_retry(int fd, void* buf, std::size_t n) {
    ssize_t r;
    do {
        r = ::read(fd, buf, n);
    } while (r == -1 && errno == EINTR);
    return r;
}
```

## From `errno` to C++: `std::error_code` and `std::system_error`

The standard library wraps error numbers in `std::error_code` (a number plus a **category** that knows how
to describe it), and `std::system_error` is an exception carrying one. `std::generic_category()` means "a
POSIX `errno` value"; `std::errc` gives portable names to compare against:

```cpp run
#include <cerrno>
#include <fcntl.h>
#include <iostream>
#include <string>
#include <system_error>
#include <unistd.h>

int open_or_throw(const std::string& path, int flags) {
    int fd = ::open(path.c_str(), flags);
    if (fd == -1) throw std::system_error(errno, std::generic_category(), "open " + path);
    return fd;
}

int main() {
    try {
        int fd = open_or_throw("settings.ini", O_RDONLY);
        ::close(fd);
    } catch (const std::system_error& e) {
        std::cout << "what(): " << e.what() << '\n';
        std::cout << "code:   " << e.code() << " (" << e.code().message() << ")\n";
        if (e.code() == std::errc::no_such_file_or_directory) std::cout << "-> using default settings\n";
    }
}
```

```output
what(): open settings.ini: No such file or directory
code:   generic:2 (No such file or directory)
-> using default settings
```

Use exceptions for unexpected failures that the immediate caller can't handle, and `std::error_code`
return values (or `std::expected` in C++23) where failure is routine, like "file not found, try the next
path". `std::filesystem` offers both styles: every function has an overload taking a `std::error_code&`.

## Common mistakes

- **Not checking return values** of `read`, `write`, `close`. They fail in real life: disks fill up,
  network filesystems vanish.
- **Reading `errno` after a successful call**, or after another call overwrote it.
- **Treating `EINTR` as fatal** in code that might receive signals.
- **Calling `strerror` in multi-threaded code** that also prints: it may return a shared static buffer.
  `std::error_code::message()` and `strerror_r` are safer.
- **Assuming a syscall is cheap.** Tight loops of tiny `read`/`write` calls are a classic performance bug.

:::quiz
Which of these usually perform **no** system call? (select all that apply)

- [x] `std::strlen(s)`
- [x] `std::cout << 42;` (when the buffer doesn't need flushing)
- [ ] `close(fd)`
- [x] `std::sort(v.begin(), v.end())`

Pure computation never enters the kernel, and `std::cout` only formats into its buffer until it's flushed.
`close` is a direct wrapper around the `close` syscall.
:::

:::quiz
`int fd = open(path, O_RDONLY);` returned `3`. Then you print `errno` and see `2`. What does that mean?

- [ ] The file was opened but with error 2 (`ENOENT`)
- [x] Nothing: `errno` is only meaningful after a call that reported failure
- [ ] `open` returned a file descriptor for a different file

`open` succeeded (it returned a valid descriptor). `errno` may contain a leftover value from some earlier
failed call (perhaps inside the library). Only look at it when the return value says the call failed.
:::

:::exercise Explain the failure {easy}
Try to open each named file for reading with POSIX `open`, and report what happened.

**Input:** file names, one per line, until the input ends.
**Output:** for each name, `NAME: opened` if `open(name, O_RDONLY)` succeeded (then close it), otherwise
`NAME: MESSAGE` where `MESSAGE` is `std::strerror(errno)`.

```cpp starter
#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <iostream>
#include <string>
#include <unistd.h>

int main() {
    std::string name;
    while (std::getline(std::cin, name)) {
        std::cout << name << ": opened\n";
    }
}
```

```cpp solution
#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <iostream>
#include <string>
#include <unistd.h>

int main() {
    std::string name;
    while (std::getline(std::cin, name)) {
        int fd = ::open(name.c_str(), O_RDONLY);
        if (fd == -1) {
            int err = errno;
            std::cout << name << ": " << std::strerror(err) << '\n';
            continue;
        }
        std::cout << name << ": opened\n";
        ::close(fd);
    }
}
```

```hint
`open` takes a C string: `name.c_str()`. It returns `-1` on failure; then `errno` says why.
```

```hint
Opening a **directory** read-only succeeds on Linux (that's how programs list directories), so `.` opens.
```

```stdin
missing.txt
.
no_dir/inside.txt
```

```expected
missing.txt: No such file or directory
.: opened
no_dir/inside.txt: No such file or directory
```

```stdin
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
./
```

```expected hidden
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa: File name too long
./: opened
```

```checks
must \bopen\s*\( :: Use the POSIX open() function.
must strerror :: Describe the error with std::strerror(errno).
```
:::

:::exercise Write it all {medium}
`write` may write **fewer** bytes than you asked for (a pipe or socket is full, a signal arrived), and it
may fail with `EINTR`, which just means "try again". Correct code loops until everything is written. The
starter provides a fake `sys_write` that misbehaves on purpose; implement `write_all` on top of it.

`write_all(buf, n)` must call `sys_write` repeatedly: on a short write, continue with the remaining bytes;
on `-1` with `errno == EINTR`, retry; on any other error, return `false` immediately. Return `true` once all
`n` bytes are written. (With `n == 0`, don't call `sys_write` at all.)

**Input:** a line with `K`, the maximum number of bytes `sys_write` accepts per call; a line with a
sequence of events, one per call (`ok`, `eintr` or `enospc`; after the list runs out, every call is `ok`);
then the message on the last line.
**Output:** the fake prints one line per call. After `write_all` returns, `main` prints the result and what
reached the "file".

```cpp starter
#include <cerrno>
#include <cstring>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

// ---- the fake kernel: don't change this part ----
std::size_t max_per_call;
std::vector<std::string> events;
std::size_t next_event = 0;
std::string file;

long sys_write(const char* buf, std::size_t n) {
    std::string ev = next_event < events.size() ? events[next_event] : "ok";
    ++next_event;
    if (ev == "eintr") { std::cout << "write(" << n << ") = -1 EINTR\n"; errno = EINTR; return -1; }
    if (ev == "enospc") { std::cout << "write(" << n << ") = -1 ENOSPC\n"; errno = ENOSPC; return -1; }
    std::size_t done = n < max_per_call ? n : max_per_call;
    file.append(buf, done);
    std::cout << "write(" << n << ") = " << done << '\n';
    return static_cast<long>(done);
}
// ---- end of the fake ----

bool write_all(const char* buf, std::size_t n) {
    return sys_write(buf, n) == static_cast<long>(n);
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    max_per_call = std::stoul(line);
    std::getline(std::cin, line);
    std::istringstream in(line);
    for (std::string ev; in >> ev;) events.push_back(ev);
    std::string message;
    std::getline(std::cin, message);

    bool ok = write_all(message.data(), message.size());
    int err = errno;
    std::cout << "result: " << (ok ? "ok" : std::string("error: ") + std::strerror(err)) << '\n';
    std::cout << "file: [" << file << "]\n";
}
```

```cpp solution
#include <cerrno>
#include <cstring>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

// ---- the fake kernel: don't change this part ----
std::size_t max_per_call;
std::vector<std::string> events;
std::size_t next_event = 0;
std::string file;

long sys_write(const char* buf, std::size_t n) {
    std::string ev = next_event < events.size() ? events[next_event] : "ok";
    ++next_event;
    if (ev == "eintr") { std::cout << "write(" << n << ") = -1 EINTR\n"; errno = EINTR; return -1; }
    if (ev == "enospc") { std::cout << "write(" << n << ") = -1 ENOSPC\n"; errno = ENOSPC; return -1; }
    std::size_t done = n < max_per_call ? n : max_per_call;
    file.append(buf, done);
    std::cout << "write(" << n << ") = " << done << '\n';
    return static_cast<long>(done);
}
// ---- end of the fake ----

bool write_all(const char* buf, std::size_t n) {
    while (n > 0) {
        long r = sys_write(buf, n);
        if (r == -1) {
            if (errno == EINTR) continue;    // interrupted before writing anything: retry
            return false;                    // a real error: errno says which
        }
        buf += r;                            // short write: advance past what was written
        n -= static_cast<std::size_t>(r);
    }
    return true;
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    max_per_call = std::stoul(line);
    std::getline(std::cin, line);
    std::istringstream in(line);
    for (std::string ev; in >> ev;) events.push_back(ev);
    std::string message;
    std::getline(std::cin, message);

    bool ok = write_all(message.data(), message.size());
    int err = errno;
    std::cout << "result: " << (ok ? "ok" : std::string("error: ") + std::strerror(err)) << '\n';
    std::cout << "file: [" << file << "]\n";
}
```

```hint
Loop `while (n > 0)`. After a successful call returning `r`, advance the pointer by `r` and subtract `r`
from `n`.
```

```hint
On `-1`, look at `errno` right away: `EINTR` means `continue`, anything else means `return false` (and
leave `errno` alone so the caller can report it).
```

```stdin
4
ok eintr ok
hello, world
```

```expected
write(12) = 4
write(8) = -1 EINTR
write(8) = 4
write(4) = 4
result: ok
file: [hello, world]
```

```stdin
100
eintr eintr
short
```

```expected hidden
write(5) = -1 EINTR
write(5) = -1 EINTR
write(5) = 5
result: ok
file: [short]
```

```stdin
3
ok ok enospc ok
0123456789
```

```expected hidden
write(10) = 3
write(7) = 3
write(4) = -1 ENOSPC
result: error: No space left on device
file: [012345]
```

```stdin
5
enospc

```

```expected hidden
result: ok
file: []
```

```checks
must EINTR :: Retry when errno is EINTR.
must while|for :: Loop until everything is written.
```
:::

:::exercise strace summary {hard}
Write the core of `strace -c`: read a raw `strace` log and summarize it per system call.

**Input:** strace output lines until the input ends. Line formats:
- `NAME(ARGS) = RESULT` optionally followed by more text, for example
  `openat(AT_FDCWD, "a.txt", O_RDONLY) = -1 ENOENT (No such file or directory)`;
- any line may start with a process prefix `[pid N] `;
- `NAME(ARGS <unfinished ...>`: the call was interrupted by another process's output; skip this line;
- `<... NAME resumed>REST) = RESULT ...`: the second half of an unfinished call; it counts as one `NAME`
  call with this `RESULT`;
- lines starting with `---` (signals) or `+++` (exits) are ignored.

`ARGS` may contain quoted strings with any characters, including `(`, `)`, `=` and `\"` (an escaped
quote). The argument list ends at the first `)` that is outside quotes and not matched by a `(` inside
the arguments. `RESULT` is the next word after ` = `. A call **failed** if `RESULT` is `-1`; then the word
after it is the error name (`ENOENT`).

**Output:** one line per syscall name, sorted by number of calls (descending), then by name:
`NAME calls=C errors=E`. Then `total calls=C errors=E`. Then `errno:` followed by ` NAME=COUNT` for each
error name in alphabetical order, or `errno: (none)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "total calls=0 errors=0\nerrno: (none)\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Stats {
    int calls = 0, errors = 0;
};

// Index just past the ')' that closes an argument list, starting at `pos` with the given nesting depth
// (1 = we're already inside the list). Quoted strings are skipped. npos if there's none.
std::size_t close_paren(const std::string& s, std::size_t pos, int depth) {
    bool quoted = false;
    for (std::size_t i = pos; i < s.size(); ++i) {
        char c = s[i];
        if (quoted) {
            if (c == '\\') ++i;                 // skip the escaped character
            else if (c == '"') quoted = false;
        } else if (c == '"') {
            quoted = true;
        } else if (c == '(') {
            ++depth;
        } else if (c == ')') {
            if (--depth == 0) return i + 1;
        }
    }
    return std::string::npos;
}

int main() {
    std::map<std::string, Stats> stats;
    std::map<std::string, int> errnos;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("[pid ", 0) == 0) {
            auto end = line.find("] ");
            if (end == std::string::npos) continue;
            line = line.substr(end + 2);
        }
        if (line.empty() || line.rfind("---", 0) == 0 || line.rfind("+++", 0) == 0) continue;
        if (line.ends_with("<unfinished ...>")) continue;

        std::string name;
        std::size_t after;
        if (line.rfind("<... ", 0) == 0) {
            auto resumed = line.find(" resumed>");
            if (resumed == std::string::npos) continue;
            name = line.substr(5, resumed - 5);
            after = close_paren(line, resumed + 9, 1);
        } else {
            auto open = line.find('(');
            if (open == std::string::npos) continue;
            name = line.substr(0, open);
            after = close_paren(line, open + 1, 1);
        }
        if (after == std::string::npos) continue;
        auto eq = line.find(" = ", after);
        if (eq == std::string::npos) continue;

        std::istringstream rest(line.substr(eq + 3));
        std::string result, error;
        rest >> result >> error;
        Stats& s = stats[name];
        ++s.calls;
        if (result == "-1") {
            ++s.errors;
            ++errnos[error];
        }
    }

    std::vector<std::pair<std::string, Stats>> rows(stats.begin(), stats.end());
    std::stable_sort(rows.begin(), rows.end(),
                     [](const auto& a, const auto& b) { return a.second.calls > b.second.calls; });
    int calls = 0, errors = 0;
    for (const auto& [name, s] : rows) {
        std::cout << name << " calls=" << s.calls << " errors=" << s.errors << '\n';
        calls += s.calls;
        errors += s.errors;
    }
    std::cout << "total calls=" << calls << " errors=" << errors << '\n';
    std::cout << "errno:";
    if (errnos.empty()) std::cout << " (none)";
    for (const auto& [e, n] : errnos) std::cout << ' ' << e << '=' << n;
    std::cout << '\n';
}
```

```hint
Don't search for `" = "` from the start of the line: string arguments may contain it. First find the end
of the argument list with a small scanner that tracks whether it is inside quotes (skipping the character
after a backslash) and the parenthesis depth.
```

```hint
For a resumed line, the scan starts after `resumed>` and you are already one level deep inside the
argument list.
```

```hint
Collect counts in a `std::map` (sorted by name), copy into a vector and `std::stable_sort` by call count
descending: ties stay in name order.
```

```stdin
openat(AT_FDCWD, "/etc/ld.so.cache", O_RDONLY|O_CLOEXEC) = 3
read(3, "\177ELF\2\1\1"..., 832) = 832
close(3) = 0
openat(AT_FDCWD, "config.txt", O_RDONLY) = -1 ENOENT (No such file or directory)
write(1, "hello\n", 6) = 6
close(3) = -1 EBADF (Bad file descriptor)
exit_group(0) = ?
+++ exited with 0 +++
```

```expected
close calls=2 errors=1
openat calls=2 errors=1
exit_group calls=1 errors=0
read calls=1 errors=0
write calls=1 errors=0
total calls=7 errors=2
errno: EBADF=1 ENOENT=1
```

```stdin
[pid 101] write(1, "x = -1 (oops)\n", 14) = 14
[pid 102] read(0,  <unfinished ...>
[pid 101] write(2, "say \"bye\" = -1 ) ENOENT", 20) = 20
[pid 102] <... read resumed>"data)", 4096) = 5
--- SIGCHLD {si_signo=SIGCHLD, si_code=CLD_EXITED, si_pid=103} ---
[pid 102] wait4(-1, 0x7ffd, 0, NULL) = -1 ECHILD (No child processes)
[pid 101] read(3, 0x5600, 10) = -1 EAGAIN (Resource temporarily unavailable)
[pid 101] read(3, 0x5600, 10) = -1 EAGAIN (Resource temporarily unavailable)
```

```expected hidden
read calls=3 errors=2
write calls=2 errors=0
wait4 calls=1 errors=1
total calls=6 errors=3
errno: EAGAIN=2 ECHILD=1
```

```stdin
fstat(3, {st_mode=S_IFREG|0644, st_size=1024, ...}) = 0
poll([{fd=3, events=POLLIN}], 1, (int)(1000)) = 1 ([{fd=3, revents=POLLIN}])
mmap(NULL, 8192, PROT_READ|PROT_WRITE, MAP_PRIVATE|MAP_ANONYMOUS, -1, 0) = 0x7f2a3c000000
```

```expected hidden
fstat calls=1 errors=0
mmap calls=1 errors=0
poll calls=1 errors=0
total calls=3 errors=0
errno: (none)
```

```stdin
```

```expected hidden
total calls=0 errors=0
errno: (none)
```
:::
