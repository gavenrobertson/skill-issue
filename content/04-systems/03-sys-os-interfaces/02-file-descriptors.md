---
title: POSIX File Descriptors
summary: The Unix I/O model from the bottom up. File descriptors and the tables behind them, open flags and permissions, read and write and their short counts, lseek and file holes, pread/pwrite, fstat, unlink, dup and shared offsets, and O_APPEND.
---

## Everything is a file descriptor

On Unix-like systems, every open file, pipe, socket, terminal and device is accessed through a **file
descriptor** (fd): a small non-negative `int` that the kernel hands you when you open something. Every
process starts with three:

| fd | Name | `<unistd.h>` constant | C++ stream |
| --- | --- | --- | --- |
| 0 | standard input | `STDIN_FILENO` | `std::cin` |
| 1 | standard output | `STDOUT_FILENO` | `std::cout` |
| 2 | standard error | `STDERR_FILENO` | `std::cerr` |

Behind the integer are three layers of kernel data structures, and understanding them explains almost
every surprising behavior of Unix I/O:

```text
 process A                     kernel, shared by all processes
 fd table                      open file descriptions               inodes
 ┌───┬──────┐                 ┌─────────────────────────┐          ┌──────────────┐
 │ 0 │  ●───┼──────────────▶  │ /dev/pts/0  offset -    │ ───────▶ │ terminal     │
 │ 1 │  ●───┼──────────────▶  │ ...                     │          └──────────────┘
 │ 3 │  ●───┼──────────────▶  │ data.txt  offset 120    │ ──┐      ┌──────────────┐
 │ 4 │  ●───┼──────┐          │ flags O_RDWR            │   ├────▶ │ data.txt     │
 └───┴──────┘      └───────▶  │ data.txt  offset 0      │ ──┘      │ size, owner, │
                              │ flags O_RDONLY          │          │ blocks       │
                              └─────────────────────────┘          └──────────────┘
```

- The **fd table** is per process: fd number → open file description.
- An **open file description** is created by each `open` call. It holds the **current offset** and the
  status flags (`O_APPEND`, `O_NONBLOCK`, the access mode). Several fds, even in different processes, can
  share one (after `dup`, or after `fork`).
- The **inode** is the file itself: its data, size and permissions.

`open` always returns the **lowest unused fd number**, which is why a program that closes fd 0 and then
opens a file gets fd 0, and how shells redirect input.

## `open`, `read`, `write`, `close`

```cpp
#include <fcntl.h>      // open, O_* flags
#include <unistd.h>     // read, write, close, lseek

int fd = open("log.txt", O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0644);
```

| Flag | Meaning |
| --- | --- |
| `O_RDONLY`, `O_WRONLY`, `O_RDWR` | access mode (exactly one) |
| `O_CREAT` | create the file if it doesn't exist (requires the third `mode` argument) |
| `O_EXCL` | with `O_CREAT`: fail with `EEXIST` if it exists (atomic "create new") |
| `O_TRUNC` | truncate an existing file to length 0 |
| `O_APPEND` | every write goes to the current end of the file, atomically |
| `O_CLOEXEC` | close this fd automatically in programs started with `exec` (always use it) |
| `O_NONBLOCK` | reads and writes return `EAGAIN` instead of blocking (pipes, sockets) |

The `mode` (`0644` = owner read/write, group and others read) is filtered by the process's **umask**
(usually `022`), so you get `mode & ~umask`.

`read(fd, buf, n)` and `write(fd, buf, n)` transfer **up to** `n` bytes at the current offset and advance it.
Their return value is the whole story:

| `read` returns | Meaning |
| --- | --- |
| `n` | got everything asked for |
| between 1 and `n - 1` | a **short read**: near the end of a file, or a pipe/socket/terminal had less data ready. Not an error |
| `0` | **end of file** (or the write end of a pipe was closed) |
| `-1` | error; see `errno` (`EINTR`: retry) |

`write` can also be short (a full pipe, a full disk), which is why the "Write it all" loop from the previous
lesson exists. `close(fd)` releases the fd number; the open file description goes away when its last fd is
closed.

```cpp run
#include <cstring>
#include <fcntl.h>
#include <iostream>
#include <unistd.h>

int main() {
    const char* path = "sys_fd_basics.tmp";
    int fd = open(path, O_RDWR | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    if (fd == -1) { std::perror("open"); return 1; }

    const char* text = "hello, file descriptors\n";
    ssize_t written = write(fd, text, std::strlen(text));
    std::cout << "wrote " << written << " bytes\n";

    off_t pos = lseek(fd, 0, SEEK_CUR);              // where are we now?
    std::cout << "offset after write: " << pos << '\n';

    char buf[8];
    std::cout << "read at end: " << read(fd, buf, sizeof buf) << '\n';   // 0: end of file

    lseek(fd, 7, SEEK_SET);                          // jump back to byte 7
    ssize_t got;
    while ((got = read(fd, buf, sizeof buf)) > 0) {  // the standard read loop
        std::cout << "chunk of " << got << ": [" << std::string(buf, static_cast<std::size_t>(got)) << "]\n";
    }
    close(fd);
    unlink(path);                                     // delete the file
}
```

```output
wrote 24 bytes
offset after write: 24
read at end: 0
chunk of 8: [file des]
chunk of 8: [criptors]
chunk of 1: [
]
```

Note the last chunk: 9 bytes remained, so the second `read` returned a short count of 1, and the third
returned 0.

## `lseek` and holes

`lseek(fd, offset, whence)` moves the offset: relative to the start (`SEEK_SET`), the current position
(`SEEK_CUR`) or the end (`SEEK_END`), and returns the new offset. `lseek(fd, 0, SEEK_END)` is a classic way to
get a file's size. You may seek **past** the end; writing there creates a **hole**: the bytes in between read
as zeros, and on most filesystems they take no disk space (a *sparse* file).

```cpp run
#include <fcntl.h>
#include <iostream>
#include <sys/stat.h>
#include <unistd.h>

int main() {
    const char* path = "sys_fd_holes.tmp";
    int fd = open(path, O_RDWR | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    if (fd == -1) return 1;

    if (write(fd, "AB", 2) != 2) return 1;
    lseek(fd, 10, SEEK_SET);                   // 8 bytes past the end
    if (write(fd, "Z", 1) != 1) return 1;

    struct stat st;
    fstat(fd, &st);                            // metadata of an open file
    std::cout << "size: " << st.st_size << '\n';

    char buf[16];
    ssize_t n = pread(fd, buf, sizeof buf, 0); // read at offset 0 without moving the file offset
    for (ssize_t i = 0; i < n; ++i) std::cout << (buf[i] ? buf[i] : '.');
    std::cout << '\n';
    std::cout << "offset still: " << lseek(fd, 0, SEEK_CUR) << '\n';
    close(fd);
    unlink(path);
}
```

```output
size: 11
AB........Z
offset still: 11
```

`pread(fd, buf, n, offset)` and `pwrite` read and write at an explicit offset **without moving** the file's
offset. Several threads can use them on one fd at the same time without racing on a shared position, which is
why databases use them.

## `fstat`, `unlink` and the life of a file

`fstat(fd, &st)` (or `stat(path, &st)`) fills a `struct stat`: size (`st_size`), type and permissions
(`st_mode`), owner, timestamps, inode number. `unlink(path)` removes a **name** from a directory. The file's
data is freed only when no names refer to it *and* no fd has it open, so a program can keep using a file it
has already deleted:

```cpp run
#include <fcntl.h>
#include <iostream>
#include <unistd.h>

int main() {
    const char* path = "sys_fd_unlinked.tmp";
    int fd = open(path, O_RDWR | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    if (fd == -1) return 1;
    unlink(path);                                     // the name is gone right away...
    std::cout << "exists by name: " << (access(path, F_OK) == 0) << '\n';

    if (write(fd, "still here", 10) != 10) return 1;  // ...but the open file still works
    char buf[16];
    ssize_t n = pread(fd, buf, sizeof buf, 0);
    std::cout << std::string(buf, static_cast<std::size_t>(n)) << '\n';
    close(fd);                                        // now the data is freed
}
```

```output
exists by name: 0
still here
```

That's the standard trick for **temporary files** that must not outlive a crash, and the reason a deleted
log file keeps filling the disk until the process holding it open is restarted.

## `dup`, `dup2` and shared offsets

`dup(fd)` returns a new fd (the lowest free number) pointing to the **same open file description**, and
`dup2(old, new)` makes `new` point there (closing whatever `new` was first). Because the description is
shared, so is the offset:

```cpp run
#include <fcntl.h>
#include <iostream>
#include <unistd.h>

int main() {
    const char* path = "sys_fd_dup.tmp";
    int a = open(path, O_RDWR | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    if (a == -1) return 1;
    if (write(a, "0123456789", 10) != 10) return 1;

    int b = dup(a);                     // same open file description as a
    int c = open(path, O_RDONLY | O_CLOEXEC);   // a NEW description: its own offset

    lseek(a, 2, SEEK_SET);
    char x;
    if (read(b, &x, 1) == 1) std::cout << "b reads " << x << " (shares a's offset)\n";
    if (read(c, &x, 1) == 1) std::cout << "c reads " << x << " (own offset)\n";
    std::cout << "a's offset is now " << lseek(a, 0, SEEK_CUR) << '\n';

    close(a);
    close(b);
    close(c);
    unlink(path);
}
```

```output
b reads 2 (shares a's offset)
c reads 0 (own offset)
a's offset is now 3
```

`dup2` is how a shell implements `program > out.txt`: open `out.txt`, `dup2(fd, 1)`, close the original, then
start the program, which simply writes to fd 1. The "processes and pipes" lesson does the full version.

## `O_APPEND`: atomic appends

Two processes appending to the same log with `lseek(fd, 0, SEEK_END); write(...)` race: both may seek to the
same end and overwrite each other. With `O_APPEND`, the kernel moves to the end and writes **as one atomic
step** for each `write` call, so records never overlap. Always open logs with `O_APPEND`.

## Durability

A successful `write` only means the data reached the kernel's **page cache**. It reaches the disk later. If
the machine loses power first, it's gone. `fsync(fd)` blocks until the file's data and metadata are on stable
storage; `fdatasync` skips non-essential metadata. Crash-safe programs write to a temporary file, `fsync` it,
`rename` it over the old file (an atomic replace), and `fsync` the directory.

## Common mistakes

- **Ignoring short reads/writes**: treating `read(fd, buf, 4096)` as "reads 4096 bytes".
- **Treating 0 from `read` as an error** (it's end of file), or `-1` as end of file.
- **Leaking fds**: every early `return` needs a `close`. Processes have a limit (`ulimit -n`, often 1024)
  and then `open` fails with `EMFILE`. The next lesson fixes this with RAII.
- **Closing an fd twice.** The number may already have been reused by another `open` (perhaps in another
  thread), and the second `close` closes *that* file.
- **Forgetting `O_CLOEXEC`**: fds leak into child processes.
- **Forgetting the mode with `O_CREAT`**: the file gets random permissions from whatever was in the register.

:::quiz
A file holds `abcdef`. `int a = open(p, O_RDONLY); int b = dup(a); int c = open(p, O_RDONLY);` Then
`read(a, buf, 2)`, `read(b, buf, 2)`, `read(c, buf, 2)`. What does the last `read` put in `buf`?

- [x] `ab`
- [ ] `cd`
- [ ] `ef`

`a` and `b` share one open file description, so after reading `ab` through `a`, `b` reads `cd`. But `c` came
from a separate `open`, with its own offset at 0: it reads `ab`.
:::

:::quiz
`read(fd, buf, 100)` on a regular file returns `40`. What can you conclude?

- [ ] An error occurred after 40 bytes
- [x] Only 40 bytes were left before the end of the file (the next read will return 0)
- [ ] The file is exactly 100 bytes long

For a regular file, a short read means the end of the file was reached during the read. A later `read`
returns 0. Errors are reported as `-1`, never as a short count.
:::

:::exercise Write, then read back {easy}
Practice the raw I/O calls. Write the input to a file with `write`, then read it back with `read` using an
**8-byte** buffer, counting the calls.

**Input:** lines of text until the input ends.
**Output:** `wrote N bytes` (each input line plus a `\n` is written, using one `write` call per line), then
`read calls: K` (every call to `read` you made, including the final one that returns 0), then the content as
read back, exactly. Use the file name `sys_fd_easy.tmp` and delete it at the end with `unlink`.

```cpp starter
#include <fcntl.h>
#include <iostream>
#include <string>
#include <unistd.h>

int main() {
    const char* path = "sys_fd_easy.tmp";
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << line << '\n';
    }
}
```

```cpp solution
#include <fcntl.h>
#include <iostream>
#include <string>
#include <unistd.h>

int main() {
    const char* path = "sys_fd_easy.tmp";
    int fd = open(path, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    if (fd == -1) {
        std::perror("open");
        return 1;
    }
    long total = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        line += '\n';
        ssize_t n = write(fd, line.data(), line.size());
        if (n != static_cast<ssize_t>(line.size())) {
            std::perror("write");
            return 1;
        }
        total += n;
    }
    close(fd);

    fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd == -1) {
        std::perror("open");
        return 1;
    }
    std::string content;
    char buf[8];
    int calls = 0;
    ssize_t got;
    do {
        got = read(fd, buf, sizeof buf);
        ++calls;
        if (got > 0) content.append(buf, static_cast<std::size_t>(got));
    } while (got > 0);
    close(fd);
    unlink(path);

    std::cout << "wrote " << total << " bytes\n";
    std::cout << "read calls: " << calls << '\n';
    std::cout << content;
}
```

```hint
Open with `O_WRONLY | O_CREAT | O_TRUNC` and a mode like `0644` for writing; close it and reopen with
`O_RDONLY` for reading.
```

```hint
The read loop: call `read` until it returns 0 (end of file) or -1. Count every call, including the one that
returns 0. A regular file gives full 8-byte chunks until the last one.
```

```stdin
hello
world
```

```expected
wrote 12 bytes
read calls: 3
hello
world
```

```stdin
exactly 7
```

```expected hidden
wrote 10 bytes
read calls: 3
exactly 7
```

```stdin
```

```expected hidden
wrote 0 bytes
read calls: 1
```

```checks
must \bwrite\s*\( :: Write with the POSIX write() call.
must \bread\s*\( :: Read with the POSIX read() call.
must unlink :: Remove the file with unlink() at the end.
mustnot fstream|fopen|FILE :: Use file descriptors, not streams.
```
:::

:::exercise Tail {medium}
`tail -n N` doesn't read a big file from the start. It seeks to the end and reads **backwards** in blocks
until it has seen enough newlines. Implement that.

**Input:** `N` on the first line, then lines of text until the input ends.
**Steps:** write the text lines (each followed by `\n`) to `sys_fd_tail.tmp`. Then, using `lseek` with
`SEEK_END` to find the size and reading backwards in blocks of 16 bytes (`pread` or `lseek` + `read`), find
where the last `N` lines start, and print from there to the end of the file. Delete the file afterwards.
**Output:** the last `N` lines (all of them if there are fewer than `N`, nothing if `N` is 0).

```cpp starter
#include <fcntl.h>
#include <iostream>
#include <string>
#include <unistd.h>

int main() {
    int n;
    std::cin >> n;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
        std::cout << line << '\n';
    }
}
```

```cpp solution
#include <fcntl.h>
#include <iostream>
#include <string>
#include <unistd.h>

int main() {
    int n;
    std::cin >> n;
    std::string line;
    std::getline(std::cin, line);              // rest of the first line

    const char* path = "sys_fd_tail.tmp";
    int fd = open(path, O_RDWR | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    if (fd == -1) return 1;
    while (std::getline(std::cin, line)) {
        line += '\n';
        if (write(fd, line.data(), line.size()) != static_cast<ssize_t>(line.size())) return 1;
    }

    const off_t size = lseek(fd, 0, SEEK_END);
    off_t start = size;                        // where the output begins
    int newlines = 0;
    off_t pos = size;
    bool found = n == 0;
    char block[16];
    while (!found && pos > 0) {
        const off_t chunk = pos >= 16 ? 16 : pos;
        pos -= chunk;
        if (pread(fd, block, static_cast<std::size_t>(chunk), pos) != chunk) return 1;
        for (off_t i = chunk - 1; i >= 0; --i) {
            if (block[i] != '\n') continue;
            // the file's final newline ends the last line; it doesn't start a new one
            if (pos + i == size - 1) continue;
            if (++newlines == n) {
                start = pos + i + 1;
                found = true;
                break;
            }
        }
    }
    if (!found) start = 0;                     // fewer than n lines: print everything

    std::string out;
    char buf[64];
    ssize_t got;
    lseek(fd, start, SEEK_SET);
    while ((got = read(fd, buf, sizeof buf)) > 0) out.append(buf, static_cast<std::size_t>(got));
    std::cout << out;
    close(fd);
    unlink(path);
}
```

```hint
Every line ends with `\n`, so the last `N` lines start right after the `N`-th newline counted from the end,
**not counting** the very last byte of the file (that newline ends the last line).
```

```hint
Read backwards: `pos = size`, then repeatedly `chunk = min(16, pos)`, `pos -= chunk`,
`pread(fd, block, chunk, pos)`, and scan the block from its end to its start.
```

```hint
If you reach the start of the file without finding `N` newlines, the output is the whole file.
```

```stdin
2
one
two
three
four
```

```expected
three
four
```

```stdin
3
a line that is definitely longer than sixteen bytes
short

another long line, also longer than sixteen bytes
end
```

```expected hidden

another long line, also longer than sixteen bytes
end
```

```stdin
10
only
two
```

```expected hidden
only
two
```

```stdin
0
x
y
```

```expected hidden
```

```checks
must SEEK_END :: Find the end with lseek(fd, 0, SEEK_END).
must \bp?read\s*\( :: Read the file with read or pread.
```
:::

:::exercise Sparse file explorer {hard}
Drive a real file with positional I/O and watch holes appear.

**Input:** commands until the input ends, applied to the file `sys_fd_sparse.tmp` (create it empty at the
start, delete it at the end):

| Command | Effect | Output |
| --- | --- | --- |
| `write OFF TEXT` | `pwrite` the word `TEXT` at offset `OFF` | `wrote N at OFF` |
| `read OFF LEN` | `pread` up to `LEN` bytes at `OFF` | `[DATA] (N bytes)`: zero bytes shown as `.` |
| `size` | `fstat` | `size N` |
| `truncate N` | `ftruncate` to `N` bytes (shrinks, or extends with zeros) | `size N` |
| `append TEXT` | write `TEXT` through a **second** fd opened with `O_APPEND` | `appended N at OFF` (`OFF` = where it landed) |

**Output:** as in the table, one line per command. A read at or beyond the end prints `[] (0 bytes)`.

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
#include <fcntl.h>
#include <iostream>
#include <string>
#include <sys/stat.h>
#include <unistd.h>
#include <vector>

int main() {
    const char* path = "sys_fd_sparse.tmp";
    int fd = open(path, O_RDWR | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    int app = open(path, O_WRONLY | O_APPEND | O_CLOEXEC);
    if (fd == -1 || app == -1) return 1;

    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "write") {
            off_t off;
            std::string text;
            std::cin >> off >> text;
            ssize_t n = pwrite(fd, text.data(), text.size(), off);
            std::cout << "wrote " << n << " at " << off << '\n';
        } else if (cmd == "read") {
            off_t off;
            std::size_t len;
            std::cin >> off >> len;
            std::vector<char> buf(len);
            ssize_t n = len ? pread(fd, buf.data(), len, off) : 0;
            if (n < 0) n = 0;
            std::cout << '[';
            for (ssize_t i = 0; i < n; ++i) std::cout << (buf[i] ? buf[i] : '.');
            std::cout << "] (" << n << " bytes)\n";
        } else if (cmd == "size") {
            struct stat st;
            fstat(fd, &st);
            std::cout << "size " << st.st_size << '\n';
        } else if (cmd == "truncate") {
            off_t n;
            std::cin >> n;
            if (ftruncate(fd, n) == -1) return 1;
            std::cout << "size " << n << '\n';
        } else if (cmd == "append") {
            std::string text;
            std::cin >> text;
            ssize_t n = write(app, text.data(), text.size());
            off_t end = lseek(app, 0, SEEK_CUR);     // O_APPEND left the offset after the data
            std::cout << "appended " << n << " at " << end - n << '\n';
        }
    }
    close(app);
    close(fd);
    unlink(path);
}
```

```hint
Open the file twice at the start: once `O_RDWR | O_CREAT | O_TRUNC` for everything else, and once
`O_WRONLY | O_APPEND` for `append`. Two `open` calls give two independent open file descriptions.
```

```hint
After an `O_APPEND` write, that fd's offset is just past the written data, so the data started at
`lseek(app, 0, SEEK_CUR) - n`.
```

```hint
`pread` returns fewer bytes than requested when the range crosses the end of the file, and `0` when it starts
at or past the end.
```

```stdin
write 0 hello
write 10 world
size
read 0 20
read 3 4
append !
read 12 10
```

```expected
wrote 5 at 0
wrote 5 at 10
size 15
[hello.....world] (15 bytes)
[lo..] (4 bytes)
appended 1 at 15
[rld!] (4 bytes)
```

```stdin
size
read 0 5
append abc
truncate 6
read 0 10
append xyz
size
truncate 2
read 0 10
```

```expected hidden
size 0
[] (0 bytes)
appended 3 at 0
size 6
[abc...] (6 bytes)
appended 3 at 6
size 9
size 2
[ab] (2 bytes)
```

```stdin
write 4096 page
size
read 4094 8
read 5000 1
read 0 0
write 0 A
read 0 3
```

```expected hidden
wrote 4 at 4096
size 4100
[..page] (6 bytes)
[] (0 bytes)
[] (0 bytes)
wrote 1 at 0
[A..] (3 bytes)
```

```checks
must pwrite :: Use pwrite for positional writes.
must pread :: Use pread for positional reads.
must O_APPEND :: Implement append with an O_APPEND file descriptor.
must ftruncate :: Use ftruncate.
```
:::
