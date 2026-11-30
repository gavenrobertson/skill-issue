---
title: Processes, Signals, Pipes, mmap and Sockets
summary: The rest of the POSIX toolbox, explained with real code you can run on your own Linux machine. fork, exec and wait, zombies and orphans, pipes and redirection with dup2, signals and async-signal safety, memory-mapped files, and TCP sockets.
---

> **Note:** The in-browser sandbox deliberately blocks creating processes, signals, pipes, `mmap` and
> sockets, so the code in this lesson is shown as plain fences. Every snippet is a complete, working
> pattern you can compile on Linux or macOS. The exercises simulate these mechanisms instead, which is a
> good way to make sure you understand the rules.

## Processes: `fork`, `exec`, `wait`

Unix creates processes in two steps:

- **`fork()`** clones the calling process. The child is an almost exact copy: same code, same memory
  (copy-on-write, so it's cheap), same open fds (sharing their open file descriptions). It returns
  **twice**: `0` in the child, the child's **pid** in the parent (or `-1` on failure).
- **`exec`** (`execvp`, `execve`, ...) replaces the current process's program with a new one. The pid and
  open fds (except those with `O_CLOEXEC`) stay; code, memory and stack are replaced. It only returns on
  failure.

The parent then **waits** for the child, which collects its exit status:

```cpp
#include <sys/wait.h>
#include <unistd.h>
#include <cstdio>

int run(const char* program, char* const argv[]) {
    pid_t pid = fork();
    if (pid == -1) { std::perror("fork"); return -1; }

    if (pid == 0) {                         // child
        execvp(program, argv);              // only returns on error
        std::perror("execvp");
        _exit(127);                         // _exit: don't run the parent's atexit handlers or flush its buffers
    }

    int status;                             // parent
    while (waitpid(pid, &status, 0) == -1) {
        if (errno != EINTR) return -1;
    }
    if (WIFEXITED(status)) return WEXITSTATUS(status);          // normal exit: its code
    if (WIFSIGNALED(status)) return 128 + WTERMSIG(status);     // killed by a signal
    return -1;
}

// char* argv[] = {(char*)"ls", (char*)"-l", nullptr};  run("ls", argv);
```

The `status` integer packs several facts into its bits, decoded by the `W...` macros: on Linux, the low 7
bits are the signal that killed the child (0 if it exited normally), bit 7 says whether it dumped core, and
bits 8 to 15 hold the exit code. The first exercise decodes it by hand.

**Zombies and orphans.** A child that has exited but hasn't been waited for yet is a **zombie**: it uses no
memory, but its entry in the process table (pid and exit status) stays until the parent calls `wait`. A
long-running server that never waits accumulates zombies until it runs out of pids. If a parent exits first,
its children become **orphans** and are adopted by process 1 (`init`/`systemd`) or a designated "subreaper",
which waits for them. Servers that don't care about their children's status can set `SIGCHLD` to `SIG_IGN`,
and the kernel then reaps them automatically.

> **Warning:** In a multi-threaded program, `fork` copies only the calling thread. Locks held by other
> threads stay locked forever in the child (including the one inside `malloc`). Between `fork` and `exec`,
> call only async-signal-safe functions. Prefer `posix_spawn`, which does fork+exec safely and often
> faster. And avoid `std::system("...")`: it runs a shell, so any untrusted text in the command is a
> command-injection hole.

## Pipes and redirection

`pipe(fds)` creates a one-way channel in the kernel: bytes written to `fds[1]` can be read from `fds[0]`, in
order. Combined with `fork` and `dup2`, that's a shell pipeline. Here is `ls | wc -l`:

```cpp
int fds[2];
if (pipe(fds) == -1) { std::perror("pipe"); return 1; }    // fds[0]: read end, fds[1]: write end

if (fork() == 0) {                    // child 1: ls, stdout -> pipe
    dup2(fds[1], STDOUT_FILENO);
    close(fds[0]);
    close(fds[1]);
    execlp("ls", "ls", (char*)nullptr);
    _exit(127);
}
if (fork() == 0) {                    // child 2: wc -l, stdin <- pipe
    dup2(fds[0], STDIN_FILENO);
    close(fds[0]);
    close(fds[1]);
    execlp("wc", "wc", "-l", (char*)nullptr);
    _exit(127);
}
close(fds[0]);                        // the parent must close BOTH ends too
close(fds[1]);
while (wait(nullptr) > 0) {}
```

The rules that make pipes work, and that every pipe bug violates:

- A `read` from an empty pipe **blocks** while any write end is still open anywhere. It returns **0 (end of
  file) only when every write end in every process has been closed**. Forget one `close(fds[1])`, in the
  parent or in the reader itself, and `wc` waits forever.
- A `write` to a pipe whose read ends are all closed raises **`SIGPIPE`** (which kills the process by
  default; that's how `yes | head -1` stops `yes`) or, if `SIGPIPE` is ignored, fails with `EPIPE`.
- A pipe holds a limited amount of data (64 KiB by default on Linux). A writer blocks when it's full, so two
  processes that each wait for the other to read can deadlock.
- Writes of at most `PIPE_BUF` (4096) bytes are atomic: concurrent writers don't interleave within them.

Redirections are the same `dup2` trick applied to files: `cmd > out.txt` opens `out.txt` and `dup2`s it onto
fd 1; `2>&1` is `dup2(1, 2)`; and since redirections are applied **left to right**, `cmd > f 2>&1` sends both
streams to `f` while `cmd 2>&1 > f` sends stderr to wherever stdout pointed *before* (usually the terminal).

## Signals

A **signal** is an asynchronous notification delivered to a process: "you were interrupted" (`SIGINT`, from
Ctrl-C), "please terminate" (`SIGTERM`), "a child changed state" (`SIGCHLD`), "you accessed invalid memory"
(`SIGSEGV`). Each signal has a default action, and most can be caught or ignored:

| Signal | Number (Linux x86-64) | Default action | Typical source |
| --- | --- | --- | --- |
| `SIGHUP` | 1 | terminate | terminal closed; often "reload config" |
| `SIGINT` | 2 | terminate | Ctrl-C |
| `SIGQUIT` | 3 | core dump | Ctrl-\ |
| `SIGABRT` | 6 | core dump | `std::abort()` |
| `SIGKILL` | 9 | terminate (**can't be caught, blocked or ignored**) | `kill -9` |
| `SIGSEGV` | 11 | core dump | invalid memory access |
| `SIGPIPE` | 13 | terminate | writing to a broken pipe |
| `SIGTERM` | 15 | terminate | `kill`, service managers |
| `SIGCHLD` | 17 | ignore | a child exited or stopped |
| `SIGSTOP` / `SIGTSTP` | 19 / 20 | stop (`SIGSTOP` can't be caught) | debugger / Ctrl-Z |
| `SIGCONT` | 18 | continue | `fg`, `kill -CONT` |

A handler runs **in the middle of whatever your program was doing**: between any two instructions, possibly
inside `malloc` or while holding a lock. So a handler may only call **async-signal-safe** functions
(`write`, `_exit`, `sigaction` and a short list of others; *not* `printf`, `malloc`, `std::cout`, or anything
that takes a lock) and should do as little as possible. The standard pattern sets a flag:

```cpp
#include <csignal>
#include <cstdio>
#include <unistd.h>

volatile std::sig_atomic_t stop_requested = 0;        // the only type the standard blesses for this

extern "C" void on_signal(int) { stop_requested = 1; }

int main() {
    struct sigaction sa{};
    sa.sa_handler = on_signal;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = 0;                                  // no SA_RESTART: blocking calls fail with EINTR
    sigaction(SIGINT, &sa, nullptr);
    sigaction(SIGTERM, &sa, nullptr);
    std::signal(SIGPIPE, SIG_IGN);                    // get EPIPE from write() instead of dying

    while (!stop_requested) {
        // do work; blocking calls return -1/EINTR when a signal arrives, so the loop re-checks the flag
        sleep(1);
    }
    std::puts("shutting down cleanly");
}
```

More rules:

- Prefer `sigaction` over `std::signal`, whose semantics vary between systems.
- Ordinary signals **don't queue**: if `SIGCHLD` arrives three times while it is blocked, the handler runs
  once. Code that reaps children must loop `while (waitpid(-1, &s, WNOHANG) > 0)`.
- A process can **block** signals (`sigprocmask`, or `pthread_sigmask` per thread). A blocked signal stays
  **pending** and is delivered when unblocked.
- In multi-threaded programs, the clean approach is to block signals in all threads and handle them
  synchronously in one thread with `sigwait`, or via `signalfd` (Linux), which turns signals into readable fd
  events. The older **self-pipe trick** does the same portably: the handler `write`s one byte to a pipe that
  the main event loop watches.

## Memory-mapped files: `mmap`

`mmap` maps a file (or anonymous memory) directly into the address space. Instead of `read`ing into a buffer,
you access the file's bytes through a pointer, and the kernel loads pages on demand through page faults (the
virtual memory machinery from the first module).

```cpp
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#include <algorithm>
#include <cstdio>

long count_newlines(const char* path) {
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd == -1) return -1;
    struct stat st;
    if (fstat(fd, &st) == -1 || st.st_size == 0) { close(fd); return st.st_size == 0 ? 0 : -1; }

    void* p = mmap(nullptr, st.st_size, PROT_READ, MAP_PRIVATE, fd, 0);
    close(fd);                                  // the mapping keeps its own reference to the file
    if (p == MAP_FAILED) return -1;

    const char* data = static_cast<const char*>(p);
    long n = std::count(data, data + st.st_size, '\n');
    munmap(p, st.st_size);
    return n;
}
```

| Flag | Meaning |
| --- | --- |
| `MAP_PRIVATE` | copy-on-write: your writes are private and never reach the file |
| `MAP_SHARED` | writes go to the file (use `msync` to force them out) and are seen by other processes mapping it |
| `MAP_ANONYMOUS` | no file: zero-filled memory (that's how `malloc` gets large blocks) |

When it helps: random access to large files, sharing memory between processes, zero-copy reading. Pitfalls:
mapping is slower than `read` for small files, a file truncated by someone else while mapped makes accesses
raise `SIGBUS`, and I/O errors show up as signals instead of return values.

## Sockets

Network connections are file descriptors too. A minimal TCP echo server:

```cpp
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
#include <cstdio>

int main() {
    int listener = socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);
    int yes = 1;
    setsockopt(listener, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof yes);   // allow quick restarts

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(8080);                    // network byte order = big-endian!
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);  // 127.0.0.1
    if (bind(listener, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == -1) { std::perror("bind"); return 1; }
    if (listen(listener, SOMAXCONN) == -1) { std::perror("listen"); return 1; }

    for (;;) {
        int client = accept4(listener, nullptr, nullptr, SOCK_CLOEXEC);   // blocks until someone connects
        if (client == -1) continue;
        char buf[4096];
        ssize_t n;
        while ((n = recv(client, buf, sizeof buf, 0)) > 0) {    // 0 = the peer closed the connection
            ssize_t off = 0;
            while (off < n) {                                   // send can be short too
                ssize_t w = send(client, buf + off, n - off, MSG_NOSIGNAL);   // no SIGPIPE
                if (w <= 0) break;
                off += w;
            }
        }
        close(client);
    }
}
```

A client calls `socket`, then `connect` to the server's address (found with `getaddrinfo`), then `send` and
`recv`. Important properties:

- TCP is a **byte stream**, not a message stream. One `send` of 100 bytes may arrive as two `recv`s of 60 and
  40, and two `send`s may arrive as one `recv`. Protocols need framing (a length prefix or a delimiter).
- Integers in protocol headers use **network byte order** (big-endian): `htons`, `htonl`, `ntohs`, `ntohl`.
- This server handles one client at a time. Real servers use **non-blocking** sockets with an event loop
  (`poll`, `epoll` on Linux, `kqueue` on BSD/macOS), or `io_uring`, to serve thousands of connections from
  a few threads.

## Common mistakes

- **Not waiting for children** (zombies), or not looping on `waitpid(..., WNOHANG)` in a `SIGCHLD` handler.
- **Leaving pipe ends open**, so readers never see end of file.
- **Calling `printf` or `malloc` in a signal handler.**
- **Using `exit` instead of `_exit` in a forked child** after a failed `exec`: it flushes the parent's
  duplicated stdio buffers a second time.
- **Assuming one `recv` gets one message.**
- **Dying from `SIGPIPE`** in a server when a client disconnects (use `MSG_NOSIGNAL` or ignore `SIGPIPE`).

:::quiz
A program creates a pipe, forks, and the child execs a program that reads stdin (the pipe's read end) until
end of file. The parent writes some data and closes its copy of the write end, but **the child never closed
its own copy of the write end before exec**. What happens?

- [ ] The child reads the data and exits normally
- [x] The child reads the data, then blocks forever: a write end is still open (its own)
- [ ] The child gets `SIGPIPE`

`read` returns 0 only when **all** write ends are closed. The child's inherited copy of `fds[1]` keeps the
pipe "open for writing", so the reader waits for data that will never come.
:::

:::quiz
Which of these may be called safely inside a signal handler? (select all that apply)

- [x] `write(2, "caught\n", 7)`
- [ ] `std::printf("caught\n")`
- [x] `_exit(1)`
- [ ] `std::vector::push_back`
- [x] assigning to a `volatile std::sig_atomic_t` flag

`write` and `_exit` are on the async-signal-safe list. `printf` and `push_back` may lock or allocate; if the
signal interrupted code that held the same lock or was inside `malloc`, the program deadlocks or corrupts
the heap.
:::

:::exercise Decode a wait status {easy}
Decode raw `wait` status integers the way the `W...` macros do on Linux:

- low 7 bits (`status & 0x7f`) equal to 0: the child **exited**; the exit code is `(status >> 8) & 0xff`;
- low byte (`status & 0xff`) equal to `0x7f`: the child was **stopped** by signal `(status >> 8) & 0xff`;
- `status == 0xffff`: the child was **continued**;
- otherwise it was **killed** by signal `status & 0x7f`, and bit 7 (`0x80`) says it dumped core.

**Input:** status values in decimal, until the input ends.
**Output:** one line each: `exited N`, `killed by SIGNAME`, `killed by SIGNAME (core dumped)`,
`stopped by SIGNAME` or `continued`. Signal names: 1 `SIGHUP`, 2 `SIGINT`, 3 `SIGQUIT`, 6 `SIGABRT`,
9 `SIGKILL`, 11 `SIGSEGV`, 13 `SIGPIPE`, 15 `SIGTERM`, 19 `SIGSTOP`, 20 `SIGTSTP`; any other number `N`
prints as `signal N`.

```cpp starter
#include <iostream>

int main() {
    int status;
    while (std::cin >> status) {
        std::cout << "exited " << status << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

std::string signal_name(int sig) {
    static const std::map<int, std::string> names{
        {1, "SIGHUP"}, {2, "SIGINT"}, {3, "SIGQUIT"}, {6, "SIGABRT"}, {9, "SIGKILL"},
        {11, "SIGSEGV"}, {13, "SIGPIPE"}, {15, "SIGTERM"}, {19, "SIGSTOP"}, {20, "SIGTSTP"}};
    auto it = names.find(sig);
    return it != names.end() ? it->second : "signal " + std::to_string(sig);
}

int main() {
    int status;
    while (std::cin >> status) {
        if (status == 0xffff) {
            std::cout << "continued\n";
        } else if ((status & 0x7f) == 0) {
            std::cout << "exited " << ((status >> 8) & 0xff) << '\n';
        } else if ((status & 0xff) == 0x7f) {
            std::cout << "stopped by " << signal_name((status >> 8) & 0xff) << '\n';
        } else {
            std::cout << "killed by " << signal_name(status & 0x7f) << ((status & 0x80) ? " (core dumped)" : "") << '\n';
        }
    }
}
```

```hint
Check `continued` first (0xffff would otherwise look like something else), then exited, then stopped, and
treat everything else as killed.
```

```stdin
0
768
11
134
```

```expected
exited 0
exited 3
killed by SIGSEGV
killed by SIGABRT (core dumped)
```

```stdin
5247
65535
9
65280
15
62
```

```expected hidden
stopped by SIGTSTP
continued
killed by SIGKILL
exited 255
killed by SIGTERM
killed by signal 62
```
:::

:::exercise Plan the redirections {medium}
Work out where each process's standard streams end up in a shell pipeline, the way a shell sets them up:
first connect the pipes, then apply each command's redirections **left to right**.

**Input:** one pipeline per line until the input ends: commands separated by ` | `. Inside a command, words
are separated by spaces; the redirection words are `<` FILE, `>` FILE, `>>` FILE and `2>&1` (each `<`, `>`,
`>>` is a separate word followed by the file name). Every other word is part of the command; its first word
is the command's name.

**Rules:** all streams start at `tty`. Pipe number `k` (from 1, left to right) connects command `k`'s stdout
(`pipeK.w`) to command `k+1`'s stdin (`pipeK.r`). Then, in order: `< F` sets stdin to `F`; `> F` sets stdout
to `F`; `>> F` sets stdout to `F(append)`; `2>&1` sets stderr to whatever stdout is **at that moment**.

**Output:** for each pipeline, one line per command: `NAME: 0=X 1=Y 2=Z`, then a line `--`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << "--\n";
    }
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

std::vector<std::string> split_pipeline(const std::string& line) {
    std::vector<std::string> parts;
    std::size_t start = 0, pos;
    while ((pos = line.find(" | ", start)) != std::string::npos) {
        parts.push_back(line.substr(start, pos - start));
        start = pos + 3;
    }
    parts.push_back(line.substr(start));
    return parts;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        const std::vector<std::string> commands = split_pipeline(line);
        for (std::size_t k = 0; k < commands.size(); ++k) {
            std::string in = "tty", out = "tty", err = "tty";
            if (k > 0) in = "pipe" + std::to_string(k) + ".r";              // pipes first
            if (k + 1 < commands.size()) out = "pipe" + std::to_string(k + 1) + ".w";

            std::istringstream words(commands[k]);
            std::string name, w;
            while (words >> w) {                                           // then redirections, in order
                if (w == "<") words >> in;
                else if (w == ">") words >> out;
                else if (w == ">>") { words >> out; out += "(append)"; }
                else if (w == "2>&1") err = out;
                else if (name.empty()) name = w;
            }
            std::cout << name << ": 0=" << in << " 1=" << out << " 2=" << err << '\n';
        }
        std::cout << "--\n";
    }
}
```

```hint
Split the line at `" | "`, then process each command's words one by one, keeping three strings for the
current targets of fds 0, 1 and 2.
```

```hint
`2>&1` copies the **current** value of stdout. That's the whole difference between `> f 2>&1` and
`2>&1 > f`.
```

```stdin
cat < in.txt | grep -v debug | wc -l > count.txt
make 2>&1 | tee build.log
```

```expected
cat: 0=in.txt 1=pipe1.w 2=tty
grep: 0=pipe1.r 1=pipe2.w 2=tty
wc: 0=pipe2.r 1=count.txt 2=tty
--
make: 0=tty 1=pipe1.w 2=pipe1.w
tee: 0=pipe1.r 1=tty 2=tty
--
```

```stdin
cmd > out.txt 2>&1
cmd 2>&1 > out.txt
a | b 2>&1 >> log.txt | c
sort < data.txt
```

```expected hidden
cmd: 0=tty 1=out.txt 2=out.txt
--
cmd: 0=tty 1=out.txt 2=tty
--
a: 0=tty 1=pipe1.w 2=tty
b: 0=pipe1.r 1=log.txt(append) 2=pipe2.w
c: 0=pipe2.r 1=tty 2=tty
--
sort: 0=data.txt 1=tty 2=tty
--
```
:::

:::exercise Process table {hard}
Simulate the kernel's process table: `fork`, `exit`, `wait`, zombies and orphans.

At the start only `init` exists: pid 1, running. New pids are handed out increasingly from 2.

| Command | Effect and output |
| --- | --- |
| `fork P` | if `P` is running: create a running child of `P` with the next pid; print `fork P -> C`. Otherwise `fork: no such process P` |
| `exit P CODE` | if `P` is running and isn't 1: `P` becomes a **zombie** with that code; print `exit P (CODE)`; then every child of `P` (running or zombie) is reparented to 1; finally init reaps **all** its zombie children, lowest pid first, printing `init reaped C` for each. If `P` is 1: `exit: init cannot exit`. If `P` isn't running: `exit: no such process P` |
| `wait P` | if `P` is running: if it has a zombie child, reap the lowest-pid one (it disappears) and print `wait P: reaped C (status CODE)`; else if it has running children print `wait P: would block`; else `wait P: ECHILD`. If `P` isn't running: `wait: no such process P` |
| `ps` | every process, sorted by pid: `PID PPID STATE` (`STATE` is `R` or `Z`); init's parent is 0 |

**Input:** commands until the input ends. **Output:** as described.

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
#include <string>
#include <vector>

struct Process {
    int ppid;
    bool zombie = false;
    int code = 0;
};

int main() {
    std::map<int, Process> table{{1, Process{0}}};
    int next_pid = 2;
    auto running = [&](int pid) {
        auto it = table.find(pid);
        return it != table.end() && !it->second.zombie;
    };

    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "fork") {
            int p;
            std::cin >> p;
            if (!running(p)) {
                std::cout << "fork: no such process " << p << '\n';
                continue;
            }
            table[next_pid] = Process{p};
            std::cout << "fork " << p << " -> " << next_pid++ << '\n';
        } else if (cmd == "exit") {
            int p, code;
            std::cin >> p >> code;
            if (p == 1) {
                std::cout << "exit: init cannot exit\n";
                continue;
            }
            if (!running(p)) {
                std::cout << "exit: no such process " << p << '\n';
                continue;
            }
            table[p].zombie = true;
            table[p].code = code;
            std::cout << "exit " << p << " (" << code << ")\n";
            for (auto& [pid, proc] : table)
                if (proc.ppid == p) proc.ppid = 1;              // orphans are adopted by init
            std::vector<int> reap;
            for (const auto& [pid, proc] : table)
                if (proc.ppid == 1 && proc.zombie) reap.push_back(pid);
            for (int pid : reap) {                              // init waits for its zombies at once
                table.erase(pid);
                std::cout << "init reaped " << pid << '\n';
            }
        } else if (cmd == "wait") {
            int p;
            std::cin >> p;
            if (!running(p)) {
                std::cout << "wait: no such process " << p << '\n';
                continue;
            }
            int zombie = 0;
            bool has_children = false;
            for (const auto& [pid, proc] : table) {
                if (proc.ppid != p) continue;
                has_children = true;
                if (proc.zombie && zombie == 0) zombie = pid;   // lowest pid first (map is sorted)
            }
            if (zombie) {
                std::cout << "wait " << p << ": reaped " << zombie << " (status " << table[zombie].code << ")\n";
                table.erase(zombie);
            } else if (has_children) {
                std::cout << "wait " << p << ": would block\n";
            } else {
                std::cout << "wait " << p << ": ECHILD\n";
            }
        } else if (cmd == "ps") {
            for (const auto& [pid, proc] : table)
                std::cout << pid << ' ' << proc.ppid << ' ' << (proc.zombie ? 'Z' : 'R') << '\n';
        }
    }
}
```

```hint
A `std::map<int, Process>` keyed by pid keeps the table sorted, which gives you `ps` order and
"lowest pid first" for free.
```

```hint
Order matters in `exit`: mark the process as a zombie, reparent its children to 1, and only then let init
reap. If its own parent was init, the process itself is reaped immediately too.
```

```hint
A zombie can't fork, exit again or wait: treat it like a process that doesn't exist for those commands. But
it still appears in `ps` and still counts as a child of its parent.
```

```stdin
fork 1
fork 2
fork 2
exit 3 7
ps
wait 2
wait 2
exit 4 0
wait 2
wait 2
ps
```

```expected
fork 1 -> 2
fork 2 -> 3
fork 2 -> 4
exit 3 (7)
1 0 R
2 1 R
3 2 Z
4 2 R
wait 2: reaped 3 (status 7)
wait 2: would block
exit 4 (0)
wait 2: reaped 4 (status 0)
wait 2: ECHILD
1 0 R
2 1 R
```

```stdin
fork 1
fork 2
fork 3
exit 4 1
exit 2 5
ps
wait 3
exit 3 9
ps
```

```expected hidden
fork 1 -> 2
fork 2 -> 3
fork 3 -> 4
exit 4 (1)
exit 2 (5)
init reaped 2
1 0 R
3 1 R
4 3 Z
wait 3: reaped 4 (status 1)
exit 3 (9)
init reaped 3
1 0 R
```

```stdin
wait 1
exit 1 0
fork 9
exit 5 0
fork 1
exit 2 0
exit 2 0
wait 2
fork 2
ps
```

```expected hidden
wait 1: ECHILD
exit: init cannot exit
fork: no such process 9
exit: no such process 5
fork 1 -> 2
exit 2 (0)
init reaped 2
exit: no such process 2
wait: no such process 2
fork: no such process 2
1 0 R
```
:::
