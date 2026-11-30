---
title: "Operating System Interfaces: Challenges"
summary: Hard problems about the kernel's view of your program. Simulate the file descriptor table with shared offsets, pipes with end-of-file and SIGPIPE, signal masks and pending signals, and build a persistent record store on real file descriptors.
---

The first three problems simulate kernel mechanisms exactly as POSIX specifies them; the fourth one does
real I/O. In all of them, the interesting part is the rules that people get wrong in production code:
which fds share an offset, why a reader never sees end of file, why a signal "disappears", and what
`pread` returns past the end of a file. Hidden tests cover those cases.

## Warm-up: predict the output

:::quiz
After this code (error handling omitted), what does the file `f` contain?

```cpp
int fd = open("f", O_RDWR | O_CREAT | O_TRUNC, 0644);
write(fd, "abc", 3);
int fd2 = dup(fd);
lseek(fd2, 0, SEEK_SET);
write(fd, "X", 1);
int fd3 = open("f", O_WRONLY);
write(fd3, "YZ", 2);
```

- [ ] `abcX`
- [ ] `XbcYZ`
- [x] `YZc`
- [ ] `XYZ`

`fd2` shares `fd`'s open file description, so seeking `fd2` to 0 moves `fd` too: `X` overwrites `a`
(`Xbc`). `fd3` is a fresh `open` with its own offset 0, so `YZ` overwrites `Xb`: `YZc`.
:::

:::quiz
`./a.out > out.txt` runs this program. How many lines of `out.txt` say `hello`?

```cpp
std::printf("hello\n");
fork();
std::printf("bye\n");
```

- [ ] 1
- [x] 2
- [ ] 0

With stdout redirected to a file, it is fully buffered: `hello\n` is still in the buffer when `fork` copies
the process, so both processes flush their own copy at exit. On a terminal (line buffered) `hello` would
have been written before the fork and appear once.
:::

## Problems

:::exercise File descriptor table {hard}
Simulate one process's file descriptor table, open file descriptions and an in-memory filesystem.

At the start, fds 0, 1 and 2 are open on the terminal (`tty`). The table has room for fds 0 to 7. Files are
byte strings; zero bytes (from holes) are displayed as `.`.

| Command | Behavior | Output |
| --- | --- | --- |
| `open PATH MODE` | `MODE`: `r` (read only; the file must exist), `w` (write only, create, truncate), `a` (write only, create, append), `rw` (read/write, create). New description with offset 0; lowest free fd | `open PATH -> FD`, or `open PATH: ENOENT` / `EMFILE` |
| `close FD` | | `close FD: ok` or `close FD: EBADF` |
| `dup FD` | lowest free fd, same description | `dup FD -> NEW` or `EBADF` / `EMFILE` |
| `dup2 OLD NEW` | `OLD` invalid or `NEW` outside 0 to 7: error. `OLD == NEW`: nothing happens. Else close `NEW` if open, then make it share `OLD`'s description | `dup2 OLD NEW -> NEW` or `dup2 OLD NEW: EBADF` |
| `write FD TEXT` | needs write access. `tty`: nothing stored. Append mode: offset moves to the end first. Writes at the offset (extending the file, filling any gap with zero bytes) and advances it | `write FD: N bytes` or `write FD: EBADF` |
| `read FD N` | needs read access. `tty` always gives end of file. Up to `N` bytes from the offset, advancing it | `read FD: "DATA"`, `read FD: EOF`, or `read FD: EBADF` |
| `lseek FD OFF WHENCE` | `WHENCE` is `SET`, `CUR` or `END`; a negative result is an error. Not allowed on `tty` (`ESPIPE`) | `lseek FD -> POS` or `lseek FD: EBADF` / `EINVAL` / `ESPIPE` |
| `cat PATH` | | `PATH: "CONTENT"` or `cat PATH: ENOENT` |
| `fds` | every open fd in increasing order: `FD tty` or `FD PATH MODE offset=O refs=K` (`K` = how many fds share the description) | one line per fd |

Error checks happen in the order the table lists them (for `write`/`read`: is `FD` open, then the access
mode). **Input:** commands until the input ends.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <memory>
#include <string>

struct Description {
    std::string path;              // empty = tty
    std::string mode;
    long offset = 0;
    bool readable() const { return mode == "r" || mode == "rw" || mode == "tty"; }
    bool writable() const { return mode != "r"; }
};

std::string show(const std::string& s) {
    std::string out;
    for (char c : s) out += c ? c : '.';
    return out;
}

int main() {
    constexpr int max_fds = 8;
    std::map<std::string, std::string> files;
    std::shared_ptr<Description> table[max_fds];
    auto tty = std::make_shared<Description>(Description{"", "tty"});
    table[0] = table[1] = table[2] = tty;

    auto lowest_free = [&]() -> int {
        for (int i = 0; i < max_fds; ++i)
            if (!table[i]) return i;
        return -1;
    };
    auto valid = [&](int fd) { return fd >= 0 && fd < max_fds && table[fd]; };

    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "open") {
            std::string path, mode;
            std::cin >> path >> mode;
            if (mode == "r" && !files.contains(path)) {
                std::cout << "open " << path << ": ENOENT\n";
                continue;
            }
            int fd = lowest_free();
            if (fd == -1) {
                std::cout << "open " << path << ": EMFILE\n";
                continue;
            }
            if (mode == "w") files[path].clear();
            else files[path];                                   // create if missing
            table[fd] = std::make_shared<Description>(Description{path, mode});
            std::cout << "open " << path << " -> " << fd << '\n';
        } else if (cmd == "close") {
            int fd;
            std::cin >> fd;
            if (!valid(fd)) { std::cout << "close " << fd << ": EBADF\n"; continue; }
            table[fd].reset();
            std::cout << "close " << fd << ": ok\n";
        } else if (cmd == "dup") {
            int fd;
            std::cin >> fd;
            if (!valid(fd)) { std::cout << "dup " << fd << ": EBADF\n"; continue; }
            int nfd = lowest_free();
            if (nfd == -1) { std::cout << "dup " << fd << ": EMFILE\n"; continue; }
            table[nfd] = table[fd];
            std::cout << "dup " << fd << " -> " << nfd << '\n';
        } else if (cmd == "dup2") {
            int a, b;
            std::cin >> a >> b;
            if (!valid(a) || b < 0 || b >= max_fds) { std::cout << "dup2 " << a << ' ' << b << ": EBADF\n"; continue; }
            if (a != b) table[b] = table[a];
            std::cout << "dup2 " << a << ' ' << b << " -> " << b << '\n';
        } else if (cmd == "write") {
            int fd;
            std::string text;
            std::cin >> fd >> text;
            if (!valid(fd) || !table[fd]->writable()) { std::cout << "write " << fd << ": EBADF\n"; continue; }
            Description& d = *table[fd];
            if (d.mode != "tty") {
                std::string& data = files[d.path];
                if (d.mode == "a") d.offset = static_cast<long>(data.size());
                if (static_cast<long>(data.size()) < d.offset + static_cast<long>(text.size()))
                    data.resize(static_cast<std::size_t>(d.offset) + text.size(), '\0');
                data.replace(static_cast<std::size_t>(d.offset), text.size(), text);
                d.offset += static_cast<long>(text.size());
            }
            std::cout << "write " << fd << ": " << text.size() << " bytes\n";
        } else if (cmd == "read") {
            int fd;
            long n;
            std::cin >> fd >> n;
            if (!valid(fd) || !table[fd]->readable()) { std::cout << "read " << fd << ": EBADF\n"; continue; }
            Description& d = *table[fd];
            std::string got;
            if (d.mode != "tty") {
                const std::string& data = files[d.path];
                if (d.offset < static_cast<long>(data.size())) got = data.substr(static_cast<std::size_t>(d.offset), static_cast<std::size_t>(n));
                d.offset += static_cast<long>(got.size());
            }
            if (got.empty()) std::cout << "read " << fd << ": EOF\n";
            else std::cout << "read " << fd << ": \"" << show(got) << "\"\n";
        } else if (cmd == "lseek") {
            int fd;
            long off;
            std::string whence;
            std::cin >> fd >> off >> whence;
            if (!valid(fd)) { std::cout << "lseek " << fd << ": EBADF\n"; continue; }
            Description& d = *table[fd];
            if (d.mode == "tty") { std::cout << "lseek " << fd << ": ESPIPE\n"; continue; }
            long base = whence == "SET" ? 0 : whence == "CUR" ? d.offset : static_cast<long>(files[d.path].size());
            if (base + off < 0) { std::cout << "lseek " << fd << ": EINVAL\n"; continue; }
            d.offset = base + off;
            std::cout << "lseek " << fd << " -> " << d.offset << '\n';
        } else if (cmd == "cat") {
            std::string path;
            std::cin >> path;
            if (!files.contains(path)) std::cout << "cat " << path << ": ENOENT\n";
            else std::cout << path << ": \"" << show(files[path]) << "\"\n";
        } else if (cmd == "fds") {
            for (int i = 0; i < max_fds; ++i) {
                if (!table[i]) continue;
                const Description& d = *table[i];
                if (d.mode == "tty") std::cout << i << " tty\n";
                else std::cout << i << ' ' << d.path << ' ' << d.mode << " offset=" << d.offset
                               << " refs=" << table[i].use_count() << '\n';
            }
        }
    }
}
```

```hint
Model the three kernel layers: a `std::map<std::string, std::string>` for file contents, an
open-file-description struct (path, mode, offset), and the fd table as an array of
`std::shared_ptr<Description>`. `dup` copies the pointer, so the offset is shared automatically, and
`use_count()` gives `refs`.
```

```hint
"Lowest free fd" is the first empty slot from 0. After `close 0`, the next `open` gets fd 0: that's exactly
how shells redirect standard input.
```

```hint
In append mode, every write first moves the shared offset to the end of the file, even if someone seeked
elsewhere through a duplicate.
```

```stdin
open log.txt w
write 3 hello
dup 3
lseek 4 0 SET
write 3 J
cat log.txt
open log.txt r
read 5 10
read 5 10
fds
```

```expected
open log.txt -> 3
write 3: 5 bytes
dup 3 -> 4
lseek 4 -> 0
write 3: 1 bytes
log.txt: "Jello"
open log.txt -> 5
read 5: "Jello"
read 5: EOF
0 tty
1 tty
2 tty
3 log.txt w offset=1 refs=2
4 log.txt w offset=1 refs=2
5 log.txt r offset=5 refs=1
```

```stdin
close 0
open data rw
open missing r
write 0 abc
lseek 0 2 SET
read 0 5
dup2 0 1
write 1 Z
cat data
close 1
close 1
lseek 2 0 SET
read 2 1
fds
```

```expected hidden
close 0: ok
open data -> 0
open missing: ENOENT
write 0: 3 bytes
lseek 0 -> 2
read 0: "c"
dup2 0 1 -> 1
write 1: 1 bytes
data: "abcZ"
close 1: ok
close 1: EBADF
lseek 2: ESPIPE
read 2: EOF
0 data rw offset=4 refs=1
2 tty
```

```stdin
open a a
open b w
write 4 xy
lseek 3 0 SET
write 3 12
lseek 3 0 SET
write 3 34
read 3 1
cat a
lseek 4 5 SET
write 4 !
cat b
lseek 4 -10 CUR
dup 4
dup 4
dup 4
dup 4
open c w
fds
```

```expected hidden
open a -> 3
open b -> 4
write 4: 2 bytes
lseek 3 -> 0
write 3: 2 bytes
lseek 3 -> 0
write 3: 2 bytes
read 3: EBADF
a: "1234"
lseek 4 -> 5
write 4: 1 bytes
b: "xy...!"
lseek 4: EINVAL
dup 4 -> 5
dup 4 -> 6
dup 4 -> 7
dup 4: EMFILE
open c: EMFILE
0 tty
1 tty
2 tty
3 a a offset=4 refs=1
4 b w offset=6 refs=4
5 b w offset=6 refs=4
6 b w offset=6 refs=4
7 b w offset=6 refs=4
```
:::

:::exercise Pipes, EOF and SIGPIPE {hard}
Simulate processes sharing pipes, to see exactly when readers get end of file and writers get `SIGPIPE`.
All pipe ends are non-blocking.

Process 1 exists at the start; every process has fds 0, 1 and 2 open on the terminal, and new fds take the
lowest free number. A pipe can hold `C` bytes.

| Command | Behavior | Output |
| --- | --- | --- |
| `pipe P` | creates pipe number `k` (1, 2, ... in creation order): a read end and then a write end in `P` | `P: pipe k r=R w=W` |
| `fork P` | the child (next pid, from 2) gets a copy of `P`'s fd table: every pipe end now has one more reference | `fork P -> C` |
| `close P FD` | | `P: close FD` or `P: close FD: EBADF` |
| `write P FD TEXT` | `FD` must be the write end of a pipe (else `EBADF`). If **no read end of that pipe is open in any process**: `P` is killed by `SIGPIPE` (all its fds close). Else writes as much as fits | `P: wrote N`, `P: EAGAIN` (pipe full), `P: killed by SIGPIPE` |
| `read P FD N` | `FD` must be the read end of a pipe. Up to `N` bytes; if the pipe is empty: `EAGAIN` while **any** write end of it is open anywhere, else end of file | `P: read "DATA"`, `P: EAGAIN`, `P: EOF`, `P: read FD: EBADF` |
| `exit P` | closes all of `P`'s fds | `P: exit` |
| `fds P` | `P`'s open fds above 2, in order: `FD=pipeK.r` / `FD=pipeK.w` (or `(none)`) | `P: ...` |

Commands naming a process that doesn't exist (never created, exited, or killed) print `P: no such process`.
For `write`/`close` errors print `P: write FD: EBADF` and `P: close FD: EBADF`.

**Input:** `C` on the first line, then commands until the input ends.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::size_t capacity;
    std::cin >> capacity;
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

struct End {
    int pipe = 0;       // 0 = terminal
    bool write = false;
};

struct Pipe {
    std::string data;
    int readers = 0, writers = 0;
};

int main() {
    std::size_t capacity;
    std::cin >> capacity;
    std::map<int, Pipe> pipes;
    std::map<int, std::map<int, End>> procs;          // pid -> fd table
    procs[1] = {{0, End{}}, {1, End{}}, {2, End{}}};
    int next_pid = 2, next_pipe = 1;

    auto lowest_free = [](const std::map<int, End>& t) {
        int fd = 0;
        while (t.contains(fd)) ++fd;
        return fd;
    };
    auto add_ref = [&](const End& e, int delta) {
        if (!e.pipe) return;
        (e.write ? pipes[e.pipe].writers : pipes[e.pipe].readers) += delta;
    };
    auto close_all = [&](int pid) {
        for (const auto& [fd, e] : procs[pid]) add_ref(e, -1);
        procs.erase(pid);
    };

    std::string cmd;
    int p;
    while (std::cin >> cmd >> p) {
        const bool exists = procs.contains(p);
        if (cmd == "pipe") {
            if (!exists) { std::cout << p << ": no such process\n"; continue; }
            int k = next_pipe++;
            auto& t = procs[p];
            int r = lowest_free(t);
            t[r] = End{k, false};
            int w = lowest_free(t);
            t[w] = End{k, true};
            pipes[k].readers = 1;
            pipes[k].writers = 1;
            std::cout << p << ": pipe " << k << " r=" << r << " w=" << w << '\n';
        } else if (cmd == "fork") {
            if (!exists) { std::cout << p << ": no such process\n"; continue; }
            int child = next_pid++;
            procs[child] = procs[p];
            for (const auto& [fd, e] : procs[child]) add_ref(e, +1);
            std::cout << "fork " << p << " -> " << child << '\n';
        } else if (cmd == "close") {
            int fd;
            std::cin >> fd;
            if (!exists) { std::cout << p << ": no such process\n"; continue; }
            auto& t = procs[p];
            auto it = t.find(fd);
            if (it == t.end()) { std::cout << p << ": close " << fd << ": EBADF\n"; continue; }
            add_ref(it->second, -1);
            t.erase(it);
            std::cout << p << ": close " << fd << '\n';
        } else if (cmd == "write") {
            int fd;
            std::string text;
            std::cin >> fd >> text;
            if (!exists) { std::cout << p << ": no such process\n"; continue; }
            auto& t = procs[p];
            auto it = t.find(fd);
            if (it == t.end() || !it->second.pipe || !it->second.write) {
                std::cout << p << ": write " << fd << ": EBADF\n";
                continue;
            }
            Pipe& pipe = pipes[it->second.pipe];
            if (pipe.readers == 0) {
                std::cout << p << ": killed by SIGPIPE\n";
                close_all(p);
                continue;
            }
            std::size_t room = capacity - pipe.data.size();
            if (room == 0) { std::cout << p << ": EAGAIN\n"; continue; }
            std::size_t n = std::min(room, text.size());
            pipe.data += text.substr(0, n);
            std::cout << p << ": wrote " << n << '\n';
        } else if (cmd == "read") {
            int fd;
            std::size_t n;
            std::cin >> fd >> n;
            if (!exists) { std::cout << p << ": no such process\n"; continue; }
            auto& t = procs[p];
            auto it = t.find(fd);
            if (it == t.end() || !it->second.pipe || it->second.write) {
                std::cout << p << ": read " << fd << ": EBADF\n";
                continue;
            }
            Pipe& pipe = pipes[it->second.pipe];
            if (pipe.data.empty()) {
                std::cout << p << (pipe.writers > 0 ? ": EAGAIN\n" : ": EOF\n");
                continue;
            }
            std::string got = pipe.data.substr(0, n);
            pipe.data.erase(0, got.size());
            std::cout << p << ": read \"" << got << "\"\n";
        } else if (cmd == "exit") {
            if (!exists) { std::cout << p << ": no such process\n"; continue; }
            close_all(p);
            std::cout << p << ": exit\n";
        } else if (cmd == "fds") {
            if (!exists) { std::cout << p << ": no such process\n"; continue; }
            std::cout << p << ':';
            bool any = false;
            for (const auto& [fd, e] : procs[p]) {
                if (fd <= 2 && !e.pipe) continue;
                std::cout << ' ' << fd << "=pipe" << e.pipe << (e.write ? ".w" : ".r");
                any = true;
            }
            if (!any) std::cout << " (none)";
            std::cout << '\n';
        }
    }
}
```

```hint
Keep, for every pipe, its buffered data and two reference counts: how many fds (across **all** processes)
refer to its read end and to its write end. `fork` increments the counts for every inherited end, `close`,
`exit` and death decrement them.
```

```hint
The two key rules are just checks on those counts: an empty pipe gives end of file only when its write count
is 0; writing when its read count is 0 means `SIGPIPE`.
```

```hint
After `close P 0`, the next `pipe` in that process gets fd 0 as its read end: lowest free fd again.
```

```stdin
8
pipe 1
fork 1
close 2 4
close 1 3
write 1 4 hello
read 2 3 2
read 2 3 10
read 2 3 10
exit 1
read 2 3 10
fds 2
```

```expected
1: pipe 1 r=3 w=4
fork 1 -> 2
2: close 4
1: close 3
1: wrote 5
2: read "he"
2: read "llo"
2: EAGAIN
1: exit
2: EOF
2: 3=pipe1.r
```

```stdin
4
pipe 1
fork 1
close 1 3
write 1 4 abcdef
write 1 4 x
read 2 3 3
exit 2
write 1 4 y
write 1 4 z
fds 1
```

```expected hidden
1: pipe 1 r=3 w=4
fork 1 -> 2
1: close 3
1: wrote 4
1: EAGAIN
2: read "abc"
2: exit
1: killed by SIGPIPE
1: no such process
1: no such process
```

```stdin
16
close 1 0
pipe 1
fds 1
fork 1
fork 2
close 1 0
close 2 0
write 3 3 data
close 3 0
read 3 0 4
write 2 3 more
read 1 0 1
close 9 1
close 1 7
fds 3
```

```expected hidden
1: close 0
1: pipe 1 r=0 w=3
1: 0=pipe1.r 3=pipe1.w
fork 1 -> 2
fork 2 -> 3
1: close 0
2: close 0
3: wrote 4
3: close 0
3: read 0: EBADF
2: killed by SIGPIPE
1: read 0: EBADF
9: no such process
1: close 7: EBADF
3: 3=pipe1.w
```
:::

:::exercise Signal masks and pending signals {hard}
Simulate how the kernel delivers standard signals to a single-threaded process.

Each signal has a **disposition**: `default`, `ignore` or `handle` (a handler is installed). The process has a
**blocked** mask and a **pending** set. Standard signals don't queue: a signal that is already pending stays
pending once.

| Signal | Number | Default action |
| --- | --- | --- |
| `SIGHUP` | 1 | terminate |
| `SIGINT` | 2 | terminate |
| `SIGQUIT` | 3 | core |
| `SIGABRT` | 6 | core |
| `SIGKILL` | 9 | terminate |
| `SIGUSR1` | 10 | terminate |
| `SIGSEGV` | 11 | core |
| `SIGUSR2` | 12 | terminate |
| `SIGPIPE` | 13 | terminate |
| `SIGTERM` | 15 | terminate |
| `SIGCHLD` | 17 | ignore |

**Commands** (until the input ends):
- `default SIG`, `ignore SIG`, `handle SIG`: change the disposition. For `SIGKILL` print
  `sigaction SIGKILL: EINVAL` and change nothing.
- `block SIG...`, `unblock SIG...`: change the mask; `SIGKILL` can't be blocked (silently skipped).
  After `unblock`, deliver every pending signal that is no longer blocked, **lowest number first**.
- `raise SIG`: if the signal is blocked, it becomes pending: print `SIG pending`. Otherwise deliver it now.
- `pending`: print `pending:` and the pending signals in increasing number order, or `pending: (none)`.

**Delivering** a signal (it stops being pending): if its disposition is `handle`, print `handler(SIG)`; if
`ignore`, or `default` with action ignore, print `SIG ignored`; otherwise the process dies: print
`terminated by SIG` or `terminated by SIG (core dumped)`, and stop processing input. If the input ends and the
process is alive, print `exited normally`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
    std::cout << "exited normally\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>

enum class Action { Terminate, Core, Ignore };

const std::map<std::string, std::pair<int, Action>> signals{
    {"SIGHUP", {1, Action::Terminate}},  {"SIGINT", {2, Action::Terminate}},  {"SIGQUIT", {3, Action::Core}},
    {"SIGABRT", {6, Action::Core}},      {"SIGKILL", {9, Action::Terminate}}, {"SIGUSR1", {10, Action::Terminate}},
    {"SIGSEGV", {11, Action::Core}},     {"SIGUSR2", {12, Action::Terminate}}, {"SIGPIPE", {13, Action::Terminate}},
    {"SIGTERM", {15, Action::Terminate}}, {"SIGCHLD", {17, Action::Ignore}}};

struct Process {
    std::map<std::string, std::string> disposition;   // missing = default
    std::set<std::string> blocked;
    std::map<int, std::string> pending;                // number -> name: sorted, no duplicates
    bool dead = false;

    void deliver(const std::string& sig) {
        const auto& [number, action] = signals.at(sig);
        pending.erase(number);
        auto it = disposition.find(sig);
        const std::string d = it == disposition.end() ? "default" : it->second;
        if (d == "handle") {
            std::cout << "handler(" << sig << ")\n";
        } else if (d == "ignore" || action == Action::Ignore) {
            std::cout << sig << " ignored\n";
        } else {
            std::cout << "terminated by " << sig << (action == Action::Core ? " (core dumped)" : "") << '\n';
            dead = true;
        }
    }

    void deliver_unblocked() {
        for (auto it = pending.begin(); it != pending.end() && !dead;) {
            const std::string sig = it->second;
            ++it;
            if (!blocked.contains(sig)) deliver(sig);
        }
    }
};

int main() {
    Process proc;
    std::string line;
    while (!proc.dead && std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, sig;
        if (!(in >> cmd)) continue;
        if (cmd == "default" || cmd == "ignore" || cmd == "handle") {
            in >> sig;
            if (sig == "SIGKILL") std::cout << "sigaction SIGKILL: EINVAL\n";
            else proc.disposition[sig] = cmd;
        } else if (cmd == "block") {
            while (in >> sig)
                if (sig != "SIGKILL") proc.blocked.insert(sig);
        } else if (cmd == "unblock") {
            while (in >> sig) proc.blocked.erase(sig);
            proc.deliver_unblocked();
        } else if (cmd == "raise") {
            in >> sig;
            if (proc.blocked.contains(sig)) {
                proc.pending[signals.at(sig).first] = sig;
                std::cout << sig << " pending\n";
            } else {
                proc.deliver(sig);
            }
        } else if (cmd == "pending") {
            std::cout << "pending:";
            if (proc.pending.empty()) std::cout << " (none)";
            for (const auto& [n, s] : proc.pending) std::cout << ' ' << s;
            std::cout << '\n';
        }
    }
    if (!proc.dead) std::cout << "exited normally\n";
}
```

```hint
Store pending signals in a `std::map<int, std::string>` keyed by signal number: inserting an already pending
signal does nothing (no queuing), and iteration gives lowest-number-first delivery.
```

```hint
The disposition is checked at **delivery** time, not when the signal was raised: a signal that became
pending while blocked uses whatever disposition is installed when it is finally unblocked.
```

```hint
Delivery of one pending signal may terminate the process; stop delivering the rest at that point.
```

```stdin
handle SIGINT
raise SIGINT
block SIGTERM SIGINT
raise SIGTERM
raise SIGINT
raise SIGINT
pending
unblock SIGINT
pending
ignore SIGTERM
unblock SIGTERM
raise SIGCHLD
```

```expected
handler(SIGINT)
SIGTERM pending
SIGINT pending
SIGINT pending
pending: SIGINT SIGTERM
handler(SIGINT)
pending: SIGTERM
SIGTERM ignored
SIGCHLD ignored
exited normally
```

```stdin
block SIGKILL SIGUSR1
handle SIGKILL
raise SIGUSR1
raise SIGKILL
```

```expected hidden
sigaction SIGKILL: EINVAL
SIGUSR1 pending
terminated by SIGKILL
```

```stdin
block SIGSEGV SIGHUP SIGQUIT
raise SIGQUIT
raise SIGSEGV
raise SIGHUP
handle SIGHUP
unblock SIGSEGV SIGHUP SIGQUIT
raise SIGTERM
```

```expected hidden
SIGQUIT pending
SIGSEGV pending
SIGHUP pending
handler(SIGHUP)
terminated by SIGQUIT (core dumped)
```

```stdin
ignore SIGPIPE
raise SIGPIPE
pending
default SIGPIPE
block SIGPIPE
raise SIGPIPE
ignore SIGPIPE
unblock SIGPIPE
```

```expected hidden
SIGPIPE ignored
pending: (none)
SIGPIPE pending
SIGPIPE ignored
exited normally
```
:::

:::exercise Persistent record store {hard}
Build a small fixed-size-record database on a real file, using `pread`/`pwrite` through an RAII
file-descriptor wrapper.

The file `sys_records.tmp` (create it empty at the start, delete it at the end) holds 32-byte records: record
`i` lives at offset `32 * i`. Byte 0 of a record is `1` if it is in use and `0` if it is free; bytes 1 to 31
hold the text, padded with zero bytes. Parts of the file that were never written (holes) read as zeros, so
they are free records.

| Command | Behavior | Output |
| --- | --- | --- |
| `put I TEXT` | store `TEXT` in record `I` (only its first 31 characters if it is longer) | `put I` or `put I (truncated)` |
| `get I` | read record `I` | `I: TEXT`, or `I: empty` (free, or beyond the end of the file) |
| `del I` | mark record `I` free (if it lies beyond the end of the file, do nothing) | `del I` |
| `count` | read the whole file **sequentially with `read`** in chunks of 64 bytes and count used records | `count N` |
| `size` | `fstat` | `size N` |
| `reopen` | close the file and open it again (data must persist) | `reopen` |
| `compact` | rewrite the file so the used records are numbered 0, 1, 2, ... in their old order, then truncate it to exactly that many records | `compact OLD->NEW ...` for each moved record (only records whose number changed), or `compact (nothing to do)` |

**Input:** commands until the input ends. `TEXT` is a single word.

```cpp starter
#include <fcntl.h>
#include <iostream>
#include <string>
#include <sys/stat.h>
#include <unistd.h>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <iostream>
#include <string>
#include <sys/stat.h>
#include <system_error>
#include <unistd.h>
#include <utility>
#include <vector>

class Fd {
public:
    explicit Fd(int fd = -1) noexcept : fd_(fd) {}
    Fd(Fd&& o) noexcept : fd_(std::exchange(o.fd_, -1)) {}
    Fd& operator=(Fd&& o) noexcept {
        if (this != &o) {
            reset();
            fd_ = std::exchange(o.fd_, -1);
        }
        return *this;
    }
    Fd(const Fd&) = delete;
    Fd& operator=(const Fd&) = delete;
    ~Fd() { reset(); }
    void reset() noexcept {
        if (fd_ != -1) ::close(fd_);
        fd_ = -1;
    }
    int get() const noexcept { return fd_; }

private:
    int fd_;
};

constexpr std::size_t record_size = 32;
const char* path = "sys_records.tmp";

Fd open_store(int extra_flags) {
    int fd = ::open(path, O_RDWR | O_CREAT | O_CLOEXEC | extra_flags, 0644);
    if (fd == -1) throw std::system_error(errno, std::generic_category(), "open");
    return Fd(fd);
}

struct Store {
    Fd fd = open_store(O_TRUNC);

    off_t size() const {
        struct stat st;
        ::fstat(fd.get(), &st);
        return st.st_size;
    }
    bool read_record(std::size_t i, std::string& text) const {
        char rec[record_size];
        ssize_t n = ::pread(fd.get(), rec, record_size, static_cast<off_t>(i * record_size));
        if (n <= 0 || rec[0] != 1) return false;
        std::size_t len = 0;
        while (len < record_size - 1 && static_cast<std::size_t>(n) > len + 1 && rec[1 + len] != '\0') ++len;
        text.assign(rec + 1, len);
        return true;
    }
    void write_record(std::size_t i, const std::string& text) {
        char rec[record_size] = {};
        rec[0] = 1;
        std::memcpy(rec + 1, text.data(), std::min(text.size(), record_size - 1));
        if (::pwrite(fd.get(), rec, record_size, static_cast<off_t>(i * record_size)) != static_cast<ssize_t>(record_size))
            throw std::system_error(errno, std::generic_category(), "pwrite");
    }
    std::size_t records() const { return static_cast<std::size_t>(size()) / record_size; }
};

int main() {
    Store store;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "put") {
            std::size_t i;
            std::string text;
            std::cin >> i >> text;
            store.write_record(i, text);
            std::cout << "put " << i << (text.size() > record_size - 1 ? " (truncated)" : "") << '\n';
        } else if (cmd == "get") {
            std::size_t i;
            std::cin >> i;
            std::string text;
            if (store.read_record(i, text)) std::cout << i << ": " << text << '\n';
            else std::cout << i << ": empty\n";
        } else if (cmd == "del") {
            std::size_t i;
            std::cin >> i;
            if (i < store.records()) {
                const char free_flag = 0;
                if (::pwrite(store.fd.get(), &free_flag, 1, static_cast<off_t>(i * record_size)) != 1) return 1;
            }
            std::cout << "del " << i << '\n';
        } else if (cmd == "count") {
            ::lseek(store.fd.get(), 0, SEEK_SET);
            char buf[64];
            std::size_t pos = 0, used = 0;
            ssize_t n;
            while ((n = ::read(store.fd.get(), buf, sizeof buf)) > 0) {
                for (ssize_t k = 0; k < n; ++k, ++pos)
                    if (pos % record_size == 0 && buf[k] == 1) ++used;
            }
            std::cout << "count " << used << '\n';
        } else if (cmd == "size") {
            std::cout << "size " << store.size() << '\n';
        } else if (cmd == "reopen") {
            store.fd.reset();
            store.fd = open_store(0);
            std::cout << "reopen\n";
        } else if (cmd == "compact") {
            std::vector<std::pair<std::size_t, std::string>> used;
            std::string text;
            for (std::size_t i = 0; i < store.records(); ++i)
                if (store.read_record(i, text)) used.emplace_back(i, text);
            std::string moves;
            for (std::size_t k = 0; k < used.size(); ++k) {
                store.write_record(k, used[k].second);
                if (used[k].first != k) moves += " " + std::to_string(used[k].first) + "->" + std::to_string(k);
            }
            if (::ftruncate(store.fd.get(), static_cast<off_t>(used.size() * record_size)) == -1) return 1;
            std::cout << "compact" << (moves.empty() ? " (nothing to do)" : moves) << '\n';
        }
    }
    store.fd.reset();
    ::unlink(path);
}
```

```hint
Record `i` is the 32 bytes at offset `32 * i`: `pread(fd, rec, 32, 32 * i)` reads it, and returns 0 (or fewer
than 32 bytes) beyond the end of the file. Writing record 10 into an empty file creates a hole; the records
in the hole read as zeros, so they're free.
```

```hint
For `count`, the 64-byte chunks don't line up with anything special: track the absolute byte position and
look at the bytes whose position is a multiple of 32.
```

```hint
`compact` must not lose data: since records only ever move to a lower number, writing them in increasing
order of their new number never overwrites a record that hasn't been copied yet. Then `ftruncate` cuts off
the tail. Only records whose number changed are reported.
```

```stdin
put 0 alpha
put 2 gamma
get 1
get 2
size
count
del 0
get 0
reopen
get 2
count
```

```expected
put 0
put 2
1: empty
2: gamma
size 96
count 2
del 0
0: empty
reopen
2: gamma
count 1
```

```stdin
put 5 averyveryverylongwordthatdoesnotfitinto31bytes
get 5
get 99
del 99
size
put 1 b
put 3 d
del 5
compact
size
get 0
get 1
get 2
compact
count
```

```expected hidden
put 5 (truncated)
5: averyveryverylongwordthatdoesno
99: empty
del 99
size 192
put 1
put 3
del 5
compact 1->0 3->1
size 64
0: b
1: d
2: empty
compact (nothing to do)
count 2
```

```stdin
count
size
compact
put 10 x
count
size
del 10
compact
size
get 0
```

```expected hidden
count 0
size 0
compact (nothing to do)
put 10
count 1
size 352
del 10
compact (nothing to do)
size 0
0: empty
```

```checks
must pread :: Read records with pread.
must pwrite :: Write records with pwrite.
must ftruncate :: Shrink the file with ftruncate.
```
:::
