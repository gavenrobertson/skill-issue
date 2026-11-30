---
title: RAII for OS Resources
summary: Wrapping raw file descriptors in C++ types that cannot leak or double-close. A move-only UniqueFd, error handling with std::system_error, a small File class with read_all and write_all, unique_ptr with custom deleters for FILE*, and scope guards.
---

## The problem with raw descriptors

A file descriptor is just an `int`. Nothing stops you from forgetting to close it, closing it twice, or
copying it into two places that both think they own it:

```cpp
int load_config(const char* path) {
    int fd = ::open(path, O_RDONLY | O_CLOEXEC);
    if (fd == -1) return -1;
    char header[4];
    if (::read(fd, header, 4) != 4) return -1;        // LEAK: fd never closed
    if (std::memcmp(header, "CONF", 4) != 0)
        throw std::runtime_error("bad header");       // LEAK again
    parse(fd);                                        // and if parse throws?
    ::close(fd);
    return 0;
}
```

Leaks are bad (eventually `open` fails with `EMFILE`), but **double close** is worse. fd numbers are reused
immediately, lowest first, so between your first and second `close(fd)` another thread may have opened a
socket and received the same number. Your second `close` silently closes *their* socket, and the bug shows
up somewhere completely unrelated. The fix is the same as for memory: give the resource an owner whose
destructor releases it. That's **RAII** (resource acquisition is initialization), and you already use it
for memory with `std::unique_ptr`.

## `UniqueFd`: a move-only owner

The design mirrors `std::unique_ptr`: one owner at a time, no copies, ownership transferred by moving.

```cpp run
#include <fcntl.h>
#include <iostream>
#include <unistd.h>
#include <utility>

class UniqueFd {
public:
    UniqueFd() = default;                                   // empty: owns nothing
    explicit UniqueFd(int fd) noexcept : fd_(fd) {}         // explicit: an int is not silently an owner

    UniqueFd(const UniqueFd&) = delete;                     // two owners would close twice
    UniqueFd& operator=(const UniqueFd&) = delete;

    UniqueFd(UniqueFd&& other) noexcept : fd_(other.release()) {}
    UniqueFd& operator=(UniqueFd&& other) noexcept {
        reset(other.release());                             // also correct for self-move
        return *this;
    }
    ~UniqueFd() { reset(); }

    int get() const noexcept { return fd_; }
    explicit operator bool() const noexcept { return fd_ != -1; }

    int release() noexcept { return std::exchange(fd_, -1); }   // give up ownership without closing
    void reset(int fd = -1) noexcept {                      // close what we own, then own fd
        if (fd_ != -1) ::close(fd_);
        fd_ = fd;
    }

private:
    int fd_ = -1;
};

int main() {
    const char* path = "sys_raii_demo.tmp";
    UniqueFd a(::open(path, O_RDWR | O_CREAT | O_TRUNC | O_CLOEXEC, 0644));
    ::unlink(path);                                         // the open fd keeps the file alive
    std::cout << "a owns a file: " << bool(a) << '\n';

    UniqueFd b = std::move(a);                              // ownership moves; a is now empty
    std::cout << "after move: a=" << bool(a) << " b=" << bool(b) << '\n';

    if (::write(b.get(), "ok", 2) != 2) return 1;
    b.reset();                                              // closes now
    std::cout << "after reset: b=" << bool(b) << '\n';
}                                                           // destructors: nothing left to close
```

```output
a owns a file: 1
after move: a=0 b=1
after reset: b=0
```

Details that matter:

- **`explicit` constructor**: `UniqueFd fd = 3;` should not compile; taking ownership must be deliberate.
- **`release()`** hands the raw fd to code that will take ownership (for example a C API that closes it).
- **Move assignment via `reset(other.release())`**: closes the old fd first, and is safe even for
  `x = std::move(x)`.
- **`noexcept` moves**: containers like `std::vector<UniqueFd>` only move elements during reallocation if
  the move constructor is `noexcept`; otherwise they'd try to copy, which is deleted.
- **`close` errors:** `close` can report an error (on NFS, a delayed write error). A destructor can't
  usefully report it, so code that cares calls an explicit `close()` member that returns or throws, and
  lets the destructor be the fallback. On Linux, **never retry `close` on `EINTR`**: the fd is already gone.

## Errors as exceptions

Construction should either produce a valid object or throw. A factory function that converts `errno`
into `std::system_error` keeps calling code clean:

```cpp
UniqueFd open_fd(const std::string& path, int flags, mode_t mode = 0644) {
    int fd = ::open(path.c_str(), flags | O_CLOEXEC, mode);
    if (fd == -1) throw std::system_error(errno, std::generic_category(), "open " + path);
    return UniqueFd(fd);
}

int load_config(const std::string& path) {
    UniqueFd fd = open_fd(path, O_RDONLY);
    char header[4];
    if (::read(fd.get(), header, 4) != 4) return -1;        // fd closed automatically
    if (std::memcmp(header, "CONF", 4) != 0)
        throw std::runtime_error("bad header");             // closed automatically
    parse(fd.get());                                        // closed even if parse throws
    return 0;
}
```

## A small `File` class

Raw `read`/`write` have awkward contracts (short counts, `EINTR`). A thin class can hide them once:

```cpp run
#include <cerrno>
#include <fcntl.h>
#include <iostream>
#include <string>
#include <string_view>
#include <sys/stat.h>
#include <system_error>
#include <unistd.h>
#include <utility>

class File {
public:
    static File open(const std::string& path, int flags, mode_t mode = 0644) {
        int fd = ::open(path.c_str(), flags | O_CLOEXEC, mode);
        if (fd == -1) throw std::system_error(errno, std::generic_category(), "open " + path);
        return File(fd);
    }

    File(File&& other) noexcept : fd_(std::exchange(other.fd_, -1)) {}
    File& operator=(File&& other) noexcept {
        if (this != &other) {
            close_quietly();
            fd_ = std::exchange(other.fd_, -1);
        }
        return *this;
    }
    File(const File&) = delete;
    File& operator=(const File&) = delete;
    ~File() { close_quietly(); }

    void write_all(std::string_view data) {
        while (!data.empty()) {
            ssize_t n = ::write(fd_, data.data(), data.size());
            if (n == -1) {
                if (errno == EINTR) continue;
                throw std::system_error(errno, std::generic_category(), "write");
            }
            data.remove_prefix(static_cast<std::size_t>(n));
        }
    }

    std::string read_all() {                     // from the current offset to the end
        std::string out;
        char buf[4096];
        for (;;) {
            ssize_t n = ::read(fd_, buf, sizeof buf);
            if (n == 0) return out;
            if (n == -1) {
                if (errno == EINTR) continue;
                throw std::system_error(errno, std::generic_category(), "read");
            }
            out.append(buf, static_cast<std::size_t>(n));
        }
    }

    off_t seek(off_t offset, int whence = SEEK_SET) {
        off_t r = ::lseek(fd_, offset, whence);
        if (r == -1) throw std::system_error(errno, std::generic_category(), "lseek");
        return r;
    }

    off_t size() const {
        struct stat st;
        if (::fstat(fd_, &st) == -1) throw std::system_error(errno, std::generic_category(), "fstat");
        return st.st_size;
    }

private:
    explicit File(int fd) noexcept : fd_(fd) {}
    void close_quietly() noexcept {
        if (fd_ != -1) ::close(fd_);
        fd_ = -1;
    }
    int fd_ = -1;
};

int main() {
    const std::string path = "sys_raii_file.tmp";
    try {
        File f = File::open(path, O_RDWR | O_CREAT | O_TRUNC);
        f.write_all("line one\nline two\n");
        std::cout << "size " << f.size() << '\n';
        f.seek(5);
        std::cout << "from 5: " << f.read_all();
        File g = File::open("sys_raii_missing_dir/x.txt", O_RDONLY);   // throws
    } catch (const std::system_error& e) {
        std::cout << "error: " << e.what() << '\n';
    }
    ::unlink(path.c_str());
}
```

```output
size 18
from 5: one
line two
error: open sys_raii_missing_dir/x.txt: No such file or directory
```

Notice that when `File::open` throws for the missing file, `f` is destroyed during stack unwinding and its
fd is closed. No path through this code leaks.

> **Tip:** Keep RAII wrappers thin and boring. The value is in making the *wrong* thing (leaking, double
> closing, ignoring short writes) impossible, not in clever features.

## `std::unique_ptr` with a custom deleter

For C APIs that hand you a pointer and a "free" function, you don't need to write a class at all:

```cpp run
#include <cstdio>
#include <iostream>
#include <memory>

struct FileCloser {
    void operator()(std::FILE* f) const noexcept { std::fclose(f); }
};
using FilePtr = std::unique_ptr<std::FILE, FileCloser>;   // zero overhead: the deleter is empty

int main() {
    const char* path = "sys_raii_stdio.tmp";
    {
        FilePtr out(std::fopen(path, "w"));
        if (!out) return 1;
        std::fprintf(out.get(), "%d squared is %d\n", 12, 144);
    }                                                    // fclose here: flushes the buffer too
    FilePtr in(std::fopen(path, "r"));
    char line[64];
    if (in && std::fgets(line, sizeof line, in.get())) std::cout << line;
    in.reset();
    std::remove(path);
}
```

```output
12 squared is 144
```

The same pattern works for `DIR*` with `closedir`, `addrinfo*` with `freeaddrinfo`, OpenSSL objects, and
so on. (A deleter given as a function pointer, `std::unique_ptr<FILE, decltype(&std::fclose)>`, also works
but makes the `unique_ptr` twice as big, and taking the address of standard library functions is not
officially allowed. Prefer a deleter struct.)

## Scope guards

Sometimes the "resource" is an action: delete a temporary file, restore a setting, roll back a
transaction. A tiny generic guard runs a lambda at scope exit:

```cpp
template <typename F>
class ScopeExit {
public:
    explicit ScopeExit(F f) : f_(std::move(f)) {}
    ~ScopeExit() { if (active_) f_(); }
    void dismiss() noexcept { active_ = false; }   // e.g. after a commit succeeded
    ScopeExit(const ScopeExit&) = delete;
    ScopeExit& operator=(const ScopeExit&) = delete;
private:
    F f_;
    bool active_ = true;
};

void write_atomically(const std::string& path, std::string_view data) {
    const std::string tmp = path + ".tmp";
    File f = File::open(tmp, O_WRONLY | O_CREAT | O_TRUNC);
    ScopeExit cleanup([&] { ::unlink(tmp.c_str()); });   // remove tmp on any failure
    f.write_all(data);
    if (::fsync(...) == -1 || ::rename(tmp.c_str(), path.c_str()) == -1) throw ...;
    cleanup.dismiss();                                   // success: keep the renamed file
}
```

(The Library Fundamentals TS has `std::experimental::scope_exit`; many codebases have their own.)

## Common mistakes

- **Copyable wrappers**: an implicitly copied fd wrapper closes the same fd twice. Delete the copy operations.
- **Implicit conversion from `int`**: makes it easy to adopt an fd you don't own.
- **Not marking moves `noexcept`**: `std::vector` falls back to copying, which then doesn't compile (or,
  for a copyable wrapper, double-closes).
- **Self-move assignment that closes the fd** (`close(fd_); fd_ = other.fd_;` with `&other == this`).
- **Keeping the raw `int` around** after handing ownership to a wrapper, then closing it manually too.

:::quiz
Why does a correct `UniqueFd` delete its copy constructor?

- [ ] Copying an `int` is expensive
- [x] Two owners of the same fd would both close it, and the second `close` may close an unrelated, reused fd
- [ ] File descriptors can't be duplicated

You *can* duplicate an fd deliberately with `dup()`, which gives a second, independent number. Copying the
wrapper would only copy the number, creating two owners of one descriptor.
:::

:::quiz
This move assignment is used in `x = std::move(x);`. What happens?

```cpp
UniqueFd& operator=(UniqueFd&& other) noexcept {
    if (fd_ != -1) ::close(fd_);
    fd_ = other.fd_;
    other.fd_ = -1;
    return *this;
}
```

- [ ] Nothing: `x` still owns its open fd
- [x] `x`'s fd is closed and `x` ends up empty
- [ ] It doesn't compile

With `&other == this`, it closes its own fd, copies the (now closed) number, then sets it to `-1`. Writing
it as `reset(other.release())` (or checking `this != &other`) avoids that.
:::

:::exercise Throw a system_error {easy}
Write `open_or_throw(path, flags)`: it calls `::open`, returns the fd on success, and on failure throws
`std::system_error` built from `errno` with `std::generic_category()` and the message `"open " + path`.
`main` (given) tries every path from the input and reports the result.

**Input:** paths, one per line, until the input ends.
**Output:** `PATH: ok` or `PATH: error E: WHAT`, where `E` is `e.code().value()` and `WHAT` is `e.what()`.

```cpp starter
#include <cerrno>
#include <fcntl.h>
#include <iostream>
#include <string>
#include <system_error>
#include <unistd.h>

int open_or_throw(const std::string& path, int flags) {
    return ::open(path.c_str(), flags);
}

int main() {
    std::string path;
    while (std::getline(std::cin, path)) {
        try {
            int fd = open_or_throw(path, O_RDONLY | O_CLOEXEC);
            std::cout << path << ": ok\n";
            ::close(fd);
        } catch (const std::system_error& e) {
            std::cout << path << ": error " << e.code().value() << ": " << e.what() << '\n';
        }
    }
}
```

```cpp solution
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
    std::string path;
    while (std::getline(std::cin, path)) {
        try {
            int fd = open_or_throw(path, O_RDONLY | O_CLOEXEC);
            std::cout << path << ": ok\n";
            ::close(fd);
        } catch (const std::system_error& e) {
            std::cout << path << ": error " << e.code().value() << ": " << e.what() << '\n';
        }
    }
}
```

```hint
`throw std::system_error(errno, std::generic_category(), "open " + path);`. Its `what()` is the message, a
colon and space, then the description of the error.
```

```stdin
.
nonexistent.cfg
```

```expected
.: ok
nonexistent.cfg: error 2: open nonexistent.cfg: No such file or directory
```

```stdin
missing/dir/file.txt
./.
```

```expected hidden
missing/dir/file.txt: error 2: open missing/dir/file.txt: No such file or directory
./.: ok
```

```checks
must std::system_error :: Throw a std::system_error.
must generic_category :: Use std::generic_category() for errno values.
```
:::

:::exercise A move-only UniqueFd {medium}
Complete the `UniqueFd` class so that it can neither leak nor double-close. It must close through the
provided `close_fd` function, which counts successful closes.

Requirements: copying is deleted; a `noexcept` move constructor and move assignment transfer ownership
(the source becomes empty; move assignment first closes what the target owned; **self-move must not close
anything**); the destructor closes; `reset()` closes and becomes empty; `release()` returns the fd and
becomes empty without closing.

**Input:** commands for 4 slots (numbered 0 to 3) until the input ends:
`open S`, `move A B` (`slot[B] = std::move(slot[A])`), `swap A B` (`std::swap`), `reset S`,
`release S` (the harness closes the released fd itself, uncounted), `status`.
**Output:** the harness prints `status` lines, and `closes at exit: N` after destroying all slots.

```cpp starter
#include <fcntl.h>
#include <iostream>
#include <string>
#include <unistd.h>
#include <utility>
#include <vector>

int g_closes = 0;
void close_fd(int fd) {
    if (::close(fd) == 0) ++g_closes;
}

class UniqueFd {
public:
    UniqueFd() = default;
    explicit UniqueFd(int fd) noexcept : fd_(fd) {}
    // TODO: delete copies, add moves, a destructor, reset() and release()
    int release() noexcept { return fd_; }
    void reset() noexcept {}
    int get() const noexcept { return fd_; }
    explicit operator bool() const noexcept { return fd_ != -1; }

private:
    int fd_ = -1;
};

int main() {
    int created = 0;
    {
        std::vector<UniqueFd> slots(4);
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "open") {
                int s;
                std::cin >> s;
                std::string path = "sys_raii_slot_" + std::to_string(created++) + ".tmp";
                slots[s] = UniqueFd(::open(path.c_str(), O_RDWR | O_CREAT | O_TRUNC | O_CLOEXEC, 0644));
                ::unlink(path.c_str());
            } else if (cmd == "move") {
                int a, b;
                std::cin >> a >> b;
                slots[b] = std::move(slots[a]);
            } else if (cmd == "swap") {
                int a, b;
                std::cin >> a >> b;
                std::swap(slots[a], slots[b]);
            } else if (cmd == "reset") {
                int s;
                std::cin >> s;
                slots[s].reset();
            } else if (cmd == "release") {
                int s;
                std::cin >> s;
                int fd = slots[s].release();
                if (fd != -1) ::close(fd);
            } else if (cmd == "status") {
                std::cout << "slots:";
                for (const auto& fd : slots) std::cout << ' ' << (fd ? 'X' : '.');
                std::cout << " closes=" << g_closes << '\n';
            }
        }
    }
    std::cout << "closes at exit: " << g_closes << '\n';
}
```

```cpp solution
#include <fcntl.h>
#include <iostream>
#include <string>
#include <unistd.h>
#include <utility>
#include <vector>

int g_closes = 0;
void close_fd(int fd) {
    if (::close(fd) == 0) ++g_closes;
}

class UniqueFd {
public:
    UniqueFd() = default;
    explicit UniqueFd(int fd) noexcept : fd_(fd) {}

    UniqueFd(const UniqueFd&) = delete;
    UniqueFd& operator=(const UniqueFd&) = delete;

    UniqueFd(UniqueFd&& other) noexcept : fd_(other.release()) {}
    UniqueFd& operator=(UniqueFd&& other) noexcept {
        reset(other.release());          // self-move: release() empties us, reset() then re-adopts the fd
        return *this;
    }
    ~UniqueFd() { reset(); }

    int release() noexcept { return std::exchange(fd_, -1); }
    void reset(int fd = -1) noexcept {
        if (fd_ != -1) close_fd(fd_);
        fd_ = fd;
    }
    int get() const noexcept { return fd_; }
    explicit operator bool() const noexcept { return fd_ != -1; }

private:
    int fd_ = -1;
};

int main() {
    int created = 0;
    {
        std::vector<UniqueFd> slots(4);
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "open") {
                int s;
                std::cin >> s;
                std::string path = "sys_raii_slot_" + std::to_string(created++) + ".tmp";
                slots[s] = UniqueFd(::open(path.c_str(), O_RDWR | O_CREAT | O_TRUNC | O_CLOEXEC, 0644));
                ::unlink(path.c_str());
            } else if (cmd == "move") {
                int a, b;
                std::cin >> a >> b;
                slots[b] = std::move(slots[a]);
            } else if (cmd == "swap") {
                int a, b;
                std::cin >> a >> b;
                std::swap(slots[a], slots[b]);
            } else if (cmd == "reset") {
                int s;
                std::cin >> s;
                slots[s].reset();
            } else if (cmd == "release") {
                int s;
                std::cin >> s;
                int fd = slots[s].release();
                if (fd != -1) ::close(fd);
            } else if (cmd == "status") {
                std::cout << "slots:";
                for (const auto& fd : slots) std::cout << ' ' << (fd ? 'X' : '.');
                std::cout << " closes=" << g_closes << '\n';
            }
        }
    }
    std::cout << "closes at exit: " << g_closes << '\n';
}
```

```hint
Implement everything in terms of two primitives: `release()` (`std::exchange(fd_, -1)`) and `reset(int fd = -1)`
(close the current fd if any, then store `fd`). Then the move constructor is `fd_(other.release())`, move
assignment is `reset(other.release())` and the destructor is `reset()`.
```

```hint
`std::swap` uses the move constructor and move assignment, so if those are right, swapping never closes
anything.
```

```stdin
open 0
open 1
status
move 0 1
status
reset 1
status
```

```expected
slots: X X . . closes=0
slots: . X . . closes=1
slots: . . . . closes=2
closes at exit: 2
```

```stdin
open 0
open 1
open 2
swap 0 3
status
move 1 1
status
release 2
open 0
status
```

```expected hidden
slots: . X X X closes=0
slots: . X X X closes=0
slots: X X . X closes=0
closes at exit: 3
```

```stdin
open 0
open 0
open 0
move 0 1
move 0 1
status
```

```expected hidden
slots: . . . . closes=3
closes at exit: 3
```

```checks
must UniqueFd\s*\(\s*const\s+UniqueFd\s*&\s*\)\s*=\s*delete :: Delete the copy constructor.
must noexcept :: Mark the moves noexcept.
must ~UniqueFd :: Close in the destructor.
```
:::

:::exercise Buffered line reader {hard}
`std::getline` on an `std::ifstream` doesn't call `read` once per character: the stream reads big blocks
into a buffer and hands out lines from it. Build that machinery yourself on top of a file descriptor.

Write a RAII class that owns the fd (move-only, closes in its destructor) and a method
`bool next_line(std::string& line)` with a **buffer of `B` bytes**:
- Lines are separated by `\n`; the returned line doesn't include it. A final line without `\n` is still a
  line; an empty file has no lines.
- `read` is called (always asking for `B` bytes) **only** when every byte in the buffer has been consumed
  and more data is needed. A line may span several refills.
- Once `read` has returned 0, it is never called again.

**Input:** `B` on the first line, then lines of text until the input ends.
**Program:** write the text lines to `sys_raii_lines.tmp`, joined with `\n` but **without** a newline after
the last line. Then open it with your class and read it back line by line. Delete the file at the end.
**Output:** for each line, `N: [TEXT] reads=R` (`N` counts from 1, `R` is the number of `read` calls so far),
then `total reads: R` after `next_line` has returned `false`.

```cpp starter
#include <fcntl.h>
#include <iostream>
#include <string>
#include <unistd.h>

int main() {
    std::size_t block;
    std::cin >> block;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <cerrno>
#include <fcntl.h>
#include <iostream>
#include <string>
#include <system_error>
#include <unistd.h>
#include <utility>
#include <vector>

class LineReader {
public:
    LineReader(const std::string& path, std::size_t block) : buf_(block) {
        fd_ = ::open(path.c_str(), O_RDONLY | O_CLOEXEC);
        if (fd_ == -1) throw std::system_error(errno, std::generic_category(), "open " + path);
    }
    LineReader(LineReader&& other) noexcept
        : fd_(std::exchange(other.fd_, -1)), buf_(std::move(other.buf_)),
          pos_(other.pos_), end_(other.end_), eof_(other.eof_), reads_(other.reads_) {}
    LineReader& operator=(LineReader&&) = delete;
    LineReader(const LineReader&) = delete;
    LineReader& operator=(const LineReader&) = delete;
    ~LineReader() {
        if (fd_ != -1) ::close(fd_);
    }

    bool next_line(std::string& line) {
        line.clear();
        bool got_any = false;
        for (;;) {
            if (pos_ == end_) {                       // buffer fully consumed: refill
                if (eof_ || !refill()) return got_any;
            }
            for (; pos_ < end_; ++pos_) {
                if (buf_[pos_] == '\n') {
                    ++pos_;
                    return true;
                }
                line += buf_[pos_];
                got_any = true;
            }
        }
    }

    int reads() const { return reads_; }

private:
    bool refill() {
        for (;;) {
            ++reads_;
            ssize_t n = ::read(fd_, buf_.data(), buf_.size());
            if (n == -1 && errno == EINTR) continue;
            if (n == -1) throw std::system_error(errno, std::generic_category(), "read");
            pos_ = 0;
            end_ = static_cast<std::size_t>(n);
            if (n == 0) eof_ = true;
            return n > 0;
        }
    }

    int fd_ = -1;
    std::vector<char> buf_;
    std::size_t pos_ = 0, end_ = 0;
    bool eof_ = false;
    int reads_ = 0;
};

int main() {
    std::size_t block;
    std::cin >> block;
    std::string line;
    std::getline(std::cin, line);
    std::string content;
    bool first = true;
    while (std::getline(std::cin, line)) {
        if (!first) content += '\n';
        content += line;
        first = false;
    }

    const std::string path = "sys_raii_lines.tmp";
    {
        int fd = ::open(path.c_str(), O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
        if (fd == -1) return 1;
        if (::write(fd, content.data(), content.size()) != static_cast<ssize_t>(content.size())) return 1;
        ::close(fd);
    }
    {
        LineReader reader(path, block);
        int n = 0;
        while (reader.next_line(line)) {
            std::cout << ++n << ": [" << line << "] reads=" << reader.reads() << '\n';
        }
        std::cout << "total reads: " << reader.reads() << '\n';
    }
    ::unlink(path.c_str());
}
```

```hint
The reader's state is: the buffer, `pos` (next unread byte), `end` (how many bytes the last `read`
returned), and an `eof` flag. `next_line` copies bytes from `pos` until it finds `\n`; when `pos == end`, it
refills.
```

```hint
At end of file, return `true` if the line collected so far is non-empty (the unterminated last line), and
`false` otherwise. Remember `eof`, so the next call returns `false` without calling `read` again.
```

```hint
Count `read` calls inside the refill function, including the one that returns 0.
```

```stdin
8
hello
world
```

```expected
1: [hello] reads=1
2: [world] reads=3
total reads: 3
```

```stdin
4
a line much longer than the buffer

x
```

```expected
1: [a line much longer than the buffer] reads=9
2: [] reads=9
3: [x] reads=11
total reads: 11
```

```stdin
16
exactly sixteen!
second
```

```expected hidden
1: [exactly sixteen!] reads=2
2: [second] reads=3
total reads: 3
```

```stdin
3
```

```expected hidden
total reads: 1
```

```stdin
5
abcd
efgh
```

```expected hidden
1: [abcd] reads=1
2: [efgh] reads=3
total reads: 3
```

```checks
must \bread\s*\( :: Read with the POSIX read() call.
must class|struct :: Wrap the fd in a class.
mustnot getline\s*\(\s*reader|ifstream :: Build the line splitting yourself.
```
:::
