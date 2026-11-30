---
title: RAII Mastery - Scope Guards and Custom Deleters
summary: RAII beyond memory - generic scope guards, scope_fail and scope_success with std::uncaught_exceptions, wrapping C APIs in unique_ptr with custom deleters, deleter size costs, arrays, release and ownership transfer.
---

## RAII is about every resource

Foundations introduced RAII ("resource acquisition is initialization"): tie a resource's lifetime to an
object, so the destructor releases it on every path out of a scope, including exceptions. Memory is the
obvious resource, but experts apply RAII to *everything* that must be undone: files, sockets, locks,
database transactions, temporarily changed settings, registered callbacks, a "busy" flag, an indentation
level in a logger.

Writing a full class for each of those is tedious. Two generic tools cover most cases: **scope guards**
for one-off cleanup actions, and **`std::unique_ptr` with a custom deleter** for handles.

## Scope guards

A scope guard runs a function when it goes out of scope. It is a few lines of code:

```cpp run
#include <iostream>
#include <utility>

template <class F>
class ScopeExit {
    F f_;
    bool active_ = true;
public:
    explicit ScopeExit(F f) : f_(std::move(f)) {}
    ScopeExit(const ScopeExit&) = delete;
    ScopeExit& operator=(const ScopeExit&) = delete;
    ~ScopeExit() { if (active_) f_(); }
    void release() noexcept { active_ = false; }   // "dismiss": the cleanup is no longer needed
};

int depth = 0;

void work(bool fail) {
    ++depth;
    ScopeExit restore([] { --depth; });           // CTAD deduces F from the lambda
    std::cout << "working at depth " << depth << '\n';
    if (fail) throw 42;
}

int main() {
    work(false);
    try { work(true); } catch (int) { std::cout << "caught\n"; }
    std::cout << "depth is back to " << depth << '\n';
}
```

```output
working at depth 1
working at depth 1
caught
depth is back to 0
```

The guard is non-copyable: a copy would run the cleanup twice. The lambda captures by reference or
uses globals, which is safe here because the guard never outlives the scope that created it.

> **Note:** The Library Fundamentals TS v3 specifies `std::experimental::scope_exit`, `scope_fail` and
> `scope_success` in `<experimental/scope>`, but they are not in standard C++ (yet). Every large code
> base has its own; the Guideline Support Library calls it `gsl::finally`.

### `scope_fail` and `scope_success`

Sometimes cleanup should depend on **how** the scope is left: roll back a transaction only if an
exception is propagating, log "committed" only if not. The destructor can ask
`std::uncaught_exceptions()` (C++17), which returns how many exceptions are currently in flight. Comparing
it with the count at construction answers "is the scope being left because of a *new* exception?",
which also works correctly in destructors that run during another exception's unwinding:

```cpp run
#include <exception>
#include <iostream>
#include <stdexcept>
#include <utility>

template <class F>
class ScopeFail {
    F f_;
    int count_ = std::uncaught_exceptions();
public:
    explicit ScopeFail(F f) : f_(std::move(f)) {}
    ScopeFail(const ScopeFail&) = delete;
    ~ScopeFail() { if (std::uncaught_exceptions() > count_) f_(); }   // only when unwinding
};

void transfer(int amount) {
    std::cout << "begin " << amount << '\n';
    ScopeFail rollback([] { std::cout << "  rollback\n"; });
    if (amount < 0) throw std::invalid_argument("negative amount");
    std::cout << "  committed\n";
}

int main() {
    transfer(10);
    try { transfer(-5); } catch (const std::exception& e) { std::cout << "error: " << e.what() << '\n'; }
}
```

```output
begin 10
  committed
begin -5
  rollback
error: negative amount
```

The older `std::uncaught_exception()` (singular, a `bool`) was deprecated and removed in C++20 because it
gave the wrong answer inside destructors running during unwinding: a `ScopeFail` created *inside* such
a destructor would see "an exception is in flight" and fire even though its own scope ended normally.

> **Pitfall:** a scope guard's function runs in a destructor, and destructors are `noexcept` by default.
> If the cleanup throws, `std::terminate` is called. Keep cleanup actions non-throwing.

## `std::unique_ptr` with a custom deleter

`std::unique_ptr<T, D>` calls `D` instead of `delete` when it releases its pointer. That turns it into a
general **handle** class for any API that gives you a pointer and a "free" function. C libraries are the
typical case:

```cpp
struct FileCloser {
    void operator()(std::FILE* f) const noexcept { std::fclose(f); }
};
using File = std::unique_ptr<std::FILE, FileCloser>;

File open(const char* path) { return File(std::fopen(path, "r")); }   // null on failure: no close
```

`unique_ptr` never calls the deleter on a null pointer, which matches APIs where a failed "open" returns
null.

### What the deleter costs

The deleter is stored inside the `unique_ptr`. A **stateless** deleter (an empty struct, or a captureless
lambda) takes no space thanks to the empty base optimization; a **function pointer** deleter costs a
pointer per object, and every call goes through it:

```cpp run
#include <cstdio>
#include <iostream>
#include <memory>

struct FileCloser { void operator()(std::FILE* f) const noexcept { std::fclose(f); } };

int main() {
    auto lam = [](std::FILE* f) { std::fclose(f); };
    std::cout << sizeof(std::unique_ptr<std::FILE>) << ' '
              << sizeof(std::unique_ptr<std::FILE, FileCloser>) << ' '
              << sizeof(std::unique_ptr<std::FILE, decltype(lam)>) << ' '
              << sizeof(std::unique_ptr<std::FILE, int (*)(std::FILE*)>) << '\n';
}
```

```output
8 8 8 16
```

So prefer `std::unique_ptr<std::FILE, FileCloser>` (or, in C++20, `decltype([](std::FILE* f) {
std::fclose(f); })` directly as the type, since lambdas may appear in unevaluated contexts) over
`std::unique_ptr<std::FILE, decltype(&std::fclose)>`. (Taking the address of most standard library
functions is also not allowed; `fclose` is a C library function, so it happens to be fine.)

### Handles that aren't pointers

Many APIs use integers as handles (POSIX file descriptors, OpenGL object names). `unique_ptr` requires
the deleter's `pointer` type to behave like a pointer ("NullablePointer"): comparable to `nullptr`,
default-constructible to a null value. You can provide such a type, but at that point a small dedicated
class is usually clearer:

```cpp
class Fd {
    int fd_ = -1;
public:
    explicit Fd(int fd) noexcept : fd_(fd) {}
    Fd(Fd&& o) noexcept : fd_(std::exchange(o.fd_, -1)) {}
    Fd& operator=(Fd o) noexcept { std::swap(fd_, o.fd_); return *this; }
    ~Fd() { if (fd_ >= 0) ::close(fd_); }
    int get() const noexcept { return fd_; }
    int release() noexcept { return std::exchange(fd_, -1); }
};
```

### Arrays, release and ownership transfer

- `std::unique_ptr<T[]>` calls `delete[]` and provides `operator[]` instead of `*`/`->`. C++20 adds
  `std::make_unique_for_overwrite<T[]>(n)`, which **default**-initializes (no zeroing) for buffers you're
  about to fill.
- `release()` gives up ownership **without** freeing: you get the raw pointer back and become responsible
  for it. Use it to hand a resource to an API that takes ownership.
- `reset(p)` frees the current resource and takes `p`.
- Out-parameters: C APIs like `int create(handle** out)` don't fit `unique_ptr` directly. C++23 adds
  `std::out_ptr(up)`, which you pass as the `handle**` and which stores the result into `up` afterwards.
  In C++20, receive into a raw pointer and wrap it immediately.

:::quiz
Which deleter makes `sizeof(std::unique_ptr<Res, D>) == sizeof(Res*)` (on a typical implementation)?

- [x] `struct D { void operator()(Res* r) const { destroy_res(r); } };`
- [ ] `void (*)(Res*)`
- [x] `decltype([](Res* r) { destroy_res(r); })`
- [ ] `std::function<void(Res*)>`

Empty deleter types are stored with the empty base optimization (or `[[no_unique_address]]`) and cost
nothing. A function pointer is a pointer-sized member, and `std::function` is much bigger (32 bytes in
libstdc++) and may even allocate.
:::

:::quiz
A `ScopeFail` guard is created inside a destructor that runs **because** another exception is
propagating. The destructor's own scope then exits normally. Does the guard fire?

- [ ] yes, because an exception is in flight
- [x] no: `std::uncaught_exceptions()` is the same at construction and destruction
- [ ] it depends on the optimization level
- [ ] it calls `std::terminate`

At construction the count is already 1 (the propagating exception); at destruction it's still 1, so
"more than at construction" is false and the guard correctly stays quiet. That's exactly the case the old
`bool std::uncaught_exception()` got wrong.
:::

:::exercise Undo on failure {easy}
Write a class template `ScopeGuard<F>` that runs `F` on destruction unless `dismiss()` was called, and use
it to make a multi-step setup **all-or-nothing**:

`setup(steps)` performs the steps in order. Each step `NAME` prints `do NAME` and registers a guard
that prints `undo NAME`. A step named `fail` throws a `std::runtime_error` instead (after printing
`do fail`). If all steps succeed, print `all done` and **dismiss** every guard, so nothing is undone.
Otherwise the guards undo the completed steps in **reverse** order while the exception propagates, and
`main` prints `setup failed`.

`ScopeGuard` must not be copyable. Hold the guards in a `std::vector<std::unique_ptr<...>>` or similar,
or recurse, whichever you prefer; the order of undo lines is what's checked.

**Input:** step names, one per line. **Output:** the trace.

```cpp starter
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

void setup(const std::vector<std::string>& steps) {
    for (const auto& s : steps) {
        std::cout << "do " << s << '\n';
        if (s == "fail") throw std::runtime_error("step failed");
    }
    std::cout << "all done\n";
}

int main() {
    std::vector<std::string> steps;
    std::string s;
    while (std::cin >> s) steps.push_back(s);
    try {
        setup(steps);
    } catch (const std::exception&) {
        std::cout << "setup failed\n";
    }
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

template <class F>
class ScopeGuard {
    F f_;
    bool active_ = true;
public:
    explicit ScopeGuard(F f) : f_(std::move(f)) {}
    ScopeGuard(const ScopeGuard&) = delete;
    ScopeGuard& operator=(const ScopeGuard&) = delete;
    ~ScopeGuard() { if (active_) f_(); }
    void dismiss() noexcept { active_ = false; }
};

void run_steps(const std::vector<std::string>& steps, std::size_t i) {
    if (i == steps.size()) {
        std::cout << "all done\n";
        return;
    }
    const std::string& s = steps[i];
    std::cout << "do " << s << '\n';
    if (s == "fail") throw std::runtime_error("step failed");
    ScopeGuard undo([&s] { std::cout << "undo " << s << '\n'; });
    run_steps(steps, i + 1);   // the rest of the steps run while this guard is alive
    undo.dismiss();            // only reached if every later step succeeded
}

void setup(const std::vector<std::string>& steps) { run_steps(steps, 0); }

int main() {
    std::vector<std::string> steps;
    std::string s;
    while (std::cin >> s) steps.push_back(s);
    try {
        setup(steps);
    } catch (const std::exception&) {
        std::cout << "setup failed\n";
    }
}
```

```hint
A recursive helper makes the reverse order automatic: step `i` creates its guard, then recurses for
step `i + 1`. If anything later throws, the stack unwinds through the guards from the last step back to
the first.
```

```hint
After the recursive call returns normally, everything succeeded: call `dismiss()` so the destructor does
nothing.
```

```stdin
open
lock
write
```

```expected
do open
do lock
do write
all done
```

```stdin
open
lock
fail
write
```

```expected hidden
do open
do lock
do fail
undo lock
undo open
setup failed
```

```stdin
fail
```

```expected hidden
do fail
setup failed
```

```checks
must template\s*<\s*(class|typename)\s+\w+\s*>\s*class\s+ScopeGuard :: Write a ScopeGuard class template.
must ScopeGuard\s*\(\s*const\s+ScopeGuard\s*&\s*\)\s*=\s*delete :: Make ScopeGuard non-copyable.
must dismiss :: Dismiss the guards when everything succeeded.
```
:::

:::exercise Wrap a C API {medium}
A (simulated) C library hands out `conn*` handles:

```cpp
conn* conn_open(const char* host);      // prints "[lib] open HOST", returns nullptr for host "down"
void conn_close(conn* c);               // prints "[lib] close HOST"
int conn_send(conn* c, const char* m);  // prints "[lib] HOST <- M", returns the message length
```

Wrap it in `using Conn = std::unique_ptr<conn, ConnCloser>;` with a **stateless** deleter struct, and
write `Conn connect(const std::string& host)`. Never call `conn_close` directly outside the deleter.

`main` (given) keeps connections in slots `0`..`2` and runs commands: `open S HOST` (print `failed HOST`
if the library returns null), `send S MSG` (print `sent N`, or `slot S empty`), `move S T`, `close S` (via
`reset`), `size` (prints `compact` if `sizeof(Conn) == sizeof(conn*)`). Remaining connections close when
`main` ends, last slot first.

```cpp starter
#include <cstring>
#include <iostream>
#include <memory>
#include <string>
#include <utility>

// ---- simulated C library (do not change) ----
struct conn { char host[32]; };
conn* conn_open(const char* host) {
    std::cout << "[lib] open " << host << '\n';
    if (std::strcmp(host, "down") == 0) return nullptr;
    conn* c = new conn{};
    std::strncpy(c->host, host, sizeof c->host - 1);
    return c;
}
void conn_close(conn* c) {
    std::cout << "[lib] close " << c->host << '\n';
    delete c;
}
int conn_send(conn* c, const char* m) {
    std::cout << "[lib] " << c->host << " <- " << m << '\n';
    return static_cast<int>(std::strlen(m));
}
// ---------------------------------------------

using Conn = std::unique_ptr<conn>;   // TODO: custom deleter

Conn connect(const std::string& host) { return Conn(conn_open(host.c_str())); }

int main() {
    Conn slots[3];
    std::string cmd;
    while (std::cin >> cmd) {
        int s, t;
        if (cmd == "open") {
            std::string host;
            std::cin >> s >> host;
            slots[s] = connect(host);
            if (!slots[s]) std::cout << "failed " << host << '\n';
        } else if (cmd == "send") {
            std::string msg;
            std::cin >> s >> msg;
            if (!slots[s]) std::cout << "slot " << s << " empty\n";
            else {
                int n = conn_send(slots[s].get(), msg.c_str());
                std::cout << "sent " << n << '\n';
            }
        } else if (cmd == "move") {
            std::cin >> s >> t;
            slots[t] = std::move(slots[s]);
        } else if (cmd == "close") {
            std::cin >> s;
            slots[s].reset();
        } else if (cmd == "size") {
            std::cout << (sizeof(Conn) == sizeof(conn*) ? "compact" : "bloated") << '\n';
        }
    }
}
```

```cpp solution
#include <cstring>
#include <iostream>
#include <memory>
#include <string>
#include <utility>

// ---- simulated C library (do not change) ----
struct conn { char host[32]; };
conn* conn_open(const char* host) {
    std::cout << "[lib] open " << host << '\n';
    if (std::strcmp(host, "down") == 0) return nullptr;
    conn* c = new conn{};
    std::strncpy(c->host, host, sizeof c->host - 1);
    return c;
}
void conn_close(conn* c) {
    std::cout << "[lib] close " << c->host << '\n';
    delete c;
}
int conn_send(conn* c, const char* m) {
    std::cout << "[lib] " << c->host << " <- " << m << '\n';
    return static_cast<int>(std::strlen(m));
}
// ---------------------------------------------

struct ConnCloser {
    void operator()(conn* c) const noexcept { conn_close(c); }
};
using Conn = std::unique_ptr<conn, ConnCloser>;

Conn connect(const std::string& host) { return Conn(conn_open(host.c_str())); }

int main() {
    Conn slots[3];
    std::string cmd;
    while (std::cin >> cmd) {
        int s, t;
        if (cmd == "open") {
            std::string host;
            std::cin >> s >> host;
            slots[s] = connect(host);
            if (!slots[s]) std::cout << "failed " << host << '\n';
        } else if (cmd == "send") {
            std::string msg;
            std::cin >> s >> msg;
            if (!slots[s]) std::cout << "slot " << s << " empty\n";
            else {
                int n = conn_send(slots[s].get(), msg.c_str());
                std::cout << "sent " << n << '\n';
            }
        } else if (cmd == "move") {
            std::cin >> s >> t;
            slots[t] = std::move(slots[s]);
        } else if (cmd == "close") {
            std::cin >> s;
            slots[s].reset();
        } else if (cmd == "size") {
            std::cout << (sizeof(Conn) == sizeof(conn*) ? "compact" : "bloated") << '\n';
        }
    }
}
```

```hint
The deleter is a struct with `void operator()(conn* c) const noexcept { conn_close(c); }`, given as the
second template argument: `std::unique_ptr<conn, ConnCloser>`.
```

```hint
`unique_ptr` never calls its deleter for a null pointer, so a failed `conn_open` is handled for free, and
assigning a new connection over an old one closes the old one first.
```

```stdin
open 0 alpha
send 0 hello
open 1 down
send 1 x
size
```

```expected
[lib] open alpha
[lib] alpha <- hello
sent 5
[lib] open down
failed down
slot 1 empty
compact
[lib] close alpha
```

```stdin
open 0 a
open 1 b
move 0 1
send 0 x
send 1 yy
open 2 c
close 2
close 2
open 0 d
open 0 e
```

```expected hidden
[lib] open a
[lib] open b
[lib] close b
slot 0 empty
[lib] a <- yy
sent 2
[lib] open c
[lib] close c
[lib] open d
[lib] open e
[lib] close d
[lib] close a
[lib] close e
```

```checks
must struct\s+ConnCloser :: Write a stateless deleter struct ConnCloser.
must unique_ptr\s*<\s*conn\s*,\s*ConnCloser\s*> :: Use std::unique_ptr<conn, ConnCloser>.
```
:::

:::exercise Commit or roll back {medium}
Write `ScopeFail<F>` and `ScopeSuccess<F>` guards using `std::uncaught_exceptions()`: `ScopeFail` runs
its function only if the scope is left by an exception **thrown after the guard was created**,
`ScopeSuccess` only if the scope is left normally.

Use them in `void apply(const std::string& name, int value, Ledger& ledger)`: it prints `apply NAME`,
creates a `ScopeSuccess` printing `commit NAME` and a `ScopeFail` printing `rollback NAME`, then throws
`std::runtime_error` if `value < 0`, otherwise adds `value` to `ledger.total`.

The tricky part: `Audit` (given) is an object whose **destructor** calls `apply("audit", ...)` while an
exception may be propagating. Its guards must still behave correctly (the destructor itself must not
throw: it catches everything).

`main` (given) reads lines `NAME VALUE` and calls `process(name, value, ledger)`, which creates an `Audit`
and then calls `apply`. It prints `failed NAME` when `process` throws, and the total at the end.

```cpp starter
#include <exception>
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>

struct Ledger { int total = 0; };

void apply(const std::string& name, int value, Ledger& ledger) {
    std::cout << "apply " << name << '\n';
    if (value < 0) throw std::runtime_error("negative");
    ledger.total += value;
}

struct Audit {
    Ledger& ledger;
    ~Audit() {
        try { apply("audit", 0, ledger); } catch (...) {}
    }
};

void process(const std::string& name, int value, Ledger& ledger) {
    Audit audit{ledger};
    apply(name, value, ledger);
}

int main() {
    Ledger ledger;
    std::string name;
    int value;
    while (std::cin >> name >> value) {
        try {
            process(name, value, ledger);
        } catch (const std::exception&) {
            std::cout << "failed " << name << '\n';
        }
    }
    std::cout << "total " << ledger.total << '\n';
}
```

```cpp solution
#include <exception>
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>

template <class F>
class ScopeFail {
    F f_;
    int count_ = std::uncaught_exceptions();
public:
    explicit ScopeFail(F f) : f_(std::move(f)) {}
    ScopeFail(const ScopeFail&) = delete;
    ScopeFail& operator=(const ScopeFail&) = delete;
    ~ScopeFail() { if (std::uncaught_exceptions() > count_) f_(); }
};

template <class F>
class ScopeSuccess {
    F f_;
    int count_ = std::uncaught_exceptions();
public:
    explicit ScopeSuccess(F f) : f_(std::move(f)) {}
    ScopeSuccess(const ScopeSuccess&) = delete;
    ScopeSuccess& operator=(const ScopeSuccess&) = delete;
    ~ScopeSuccess() { if (std::uncaught_exceptions() <= count_) f_(); }
};

struct Ledger { int total = 0; };

void apply(const std::string& name, int value, Ledger& ledger) {
    std::cout << "apply " << name << '\n';
    ScopeSuccess commit([&name] { std::cout << "commit " << name << '\n'; });
    ScopeFail rollback([&name] { std::cout << "rollback " << name << '\n'; });
    if (value < 0) throw std::runtime_error("negative");
    ledger.total += value;
}

struct Audit {
    Ledger& ledger;
    ~Audit() {
        try { apply("audit", 0, ledger); } catch (...) {}
    }
};

void process(const std::string& name, int value, Ledger& ledger) {
    Audit audit{ledger};
    apply(name, value, ledger);
}

int main() {
    Ledger ledger;
    std::string name;
    int value;
    while (std::cin >> name >> value) {
        try {
            process(name, value, ledger);
        } catch (const std::exception&) {
            std::cout << "failed " << name << '\n';
        }
    }
    std::cout << "total " << ledger.total << '\n';
}
```

```hint
Record `std::uncaught_exceptions()` in the constructor. In the destructor, a *larger* count means a new
exception is unwinding through this scope.
```

```hint
When `apply("bad", -1)` throws, `Audit`'s destructor runs during unwinding and calls `apply("audit", 0)`.
Its guards are created while one exception is already in flight (count 1) and destroyed with the count
still 1, so the audit must print `commit audit`, not `rollback audit`.
```

```stdin
deposit 10
bad -1
bonus 5
```

```expected
apply deposit
commit deposit
apply audit
commit audit
apply bad
rollback bad
apply audit
commit audit
failed bad
apply bonus
commit bonus
apply audit
commit audit
total 15
```

```stdin
x -5
y -6
```

```expected hidden
apply x
rollback x
apply audit
commit audit
failed x
apply y
rollback y
apply audit
commit audit
failed y
total 0
```

```checks
must uncaught_exceptions\s*\(\s*\) :: Use std::uncaught_exceptions().
mustnot uncaught_exception\s*\(\s*\) :: std::uncaught_exception() (singular) was removed in C++20.
```
:::
