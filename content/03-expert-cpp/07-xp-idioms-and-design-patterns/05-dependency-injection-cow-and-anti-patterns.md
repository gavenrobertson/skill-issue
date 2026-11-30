---
title: Dependency Injection, Copy-on-Write, and When Patterns Hurt
summary: Inject dependencies through constructors, templates or std::function instead of reaching for globals, so code can be tested with fakes. Copy-on-write versus plain value semantics and why std::string abandoned COW. And a field guide to patterns that turn into anti-patterns.
---

## Dependency injection without a framework

Code that reaches out for its dependencies (calls `std::chrono::system_clock::now()`, writes to a
global logger, opens a hard-coded file, uses a singleton database) is hard to test: you can't control
time, can't see what was logged, can't run without the real database. **Dependency injection** means
the object **receives** what it depends on instead of fetching it. C++ needs no framework for this;
there are three idiomatic forms.

### 1. Constructor injection of an interface

```cpp run
#include <iostream>
#include <memory>
#include <string>
#include <vector>

class Clock {                                   // the seam
public:
    virtual ~Clock() = default;
    virtual long long now_ms() const = 0;
};

class FakeClock : public Clock {                // a test double we fully control
public:
    long long now_ms() const override { return t_; }
    void advance(long long ms) { t_ += ms; }
private:
    long long t_ = 0;
};

class RateLimiter {                             // allows `limit` events per sliding window
public:
    RateLimiter(const Clock& clock, int limit, long long window_ms)
        : clock_(clock), limit_(limit), window_(window_ms) {}

    bool allow() {
        long long now = clock_.now_ms();
        std::erase_if(stamps_, [&](long long t) { return now - t >= window_; });
        if (static_cast<int>(stamps_.size()) >= limit_) return false;
        stamps_.push_back(now);
        return true;
    }

private:
    const Clock& clock_;                        // not owned: the caller guarantees it outlives us
    int limit_;
    long long window_;
    std::vector<long long> stamps_;
};

int main() {
    FakeClock clock;
    RateLimiter limiter(clock, 2, 1000);        // 2 events per second
    for (int step = 0; step < 6; ++step) {
        std::cout << "t=" << clock.now_ms() << ' ' << (limiter.allow() ? "allowed" : "blocked") << '\n';
        clock.advance(400);
    }
}
```

```output
t=0 allowed
t=400 allowed
t=800 blocked
t=1200 allowed
t=1600 allowed
t=2000 blocked
```

In production, `main` (the **composition root**) creates a `SystemClock` that wraps
`std::chrono::steady_clock` and passes it in. The test above runs instantly and deterministically,
with no sleeping. Take dependencies by reference (non-owning, must outlive the object) or by
`std::unique_ptr`/`std::shared_ptr` (owning) and say which in the interface.

### 2. Template (policy) injection

If the dependency is fixed at compile time and you want zero overhead, make it a template parameter.
The "interface" is then a concept:

```cpp
template <class C>
concept ClockLike = requires(const C& c) { { c.now_ms() } -> std::convertible_to<long long>; };

template <ClockLike C>
class BasicRateLimiter { /* same code, C clock_; no virtual calls */ };

using RateLimiter = BasicRateLimiter<SystemClock>;   // production
BasicRateLimiter<FakeClock> under_test;              // tests
```

The cost: the implementation must live in a header, and every user is a template.

### 3. Function injection

For a single operation, a `std::function` (or a template callable) is the lightest seam:

```cpp
class Uploader {
public:
    using Send = std::function<bool(const std::string& payload)>;
    explicit Uploader(Send send) : send_(std::move(send)) {}
    // ...
};

Uploader real{[&](const std::string& p) { return http.post("/upload", p); }};
std::vector<std::string> sent;
Uploader fake{[&](const std::string& p) { sent.push_back(p); return true; }};
```

> **Pitfall:** "Injection" via a global you swap in tests (`g_clock = &fake;`) is still a global: tests
> can't run in parallel, forgetting to reset it leaks state between tests, and nothing in the
> interface tells readers about the dependency.

## Copy-on-write versus value semantics

Value semantics (copies are independent) is the C++ default and the easiest to reason about. When
copies are frequent, large, and **rarely modified**, **copy-on-write** (COW) makes copying O(1): all
copies share one immutable buffer, and the first write to a shared buffer makes a private copy.

```cpp run
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include <vector>

int deep_copies = 0;

class CowLines {
public:
    CowLines() : data_(std::make_shared<std::vector<std::string>>()) {}

    // Reading never copies.
    const std::vector<std::string>& lines() const { return *data_; }

    // Every mutating operation goes through this.
    void append(std::string line) {
        detach();
        data_->push_back(std::move(line));
    }

    long shared_with() const { return data_.use_count(); }

private:
    void detach() {
        if (data_.use_count() > 1) {               // shared: make our own copy first
            data_ = std::make_shared<std::vector<std::string>>(*data_);
            ++deep_copies;
        }
    }
    std::shared_ptr<std::vector<std::string>> data_;
};

int main() {
    CowLines a;
    a.append("first");
    a.append("second");

    CowLines b = a;                                 // O(1): shares a's buffer
    CowLines c = a;
    std::cout << "after copies: shared by " << a.shared_with() << ", deep copies " << deep_copies << '\n';

    b.append("only in b");                          // b detaches
    std::cout << "after write:  a has " << a.lines().size() << ", b has " << b.lines().size()
              << ", deep copies " << deep_copies << '\n';

    a.append("only in a");                          // a still shares with c: detaches too
    c.append("only in c");                          // c is alone now: no copy needed
    std::cout << "final:        deep copies " << deep_copies << ", c shared by " << c.shared_with() << '\n';
}
```

```output
after copies: shared by 3, deep copies 0
after write:  a has 2, b has 3, deep copies 1
final:        deep copies 2, c shared by 1
```

COW's costs are real, which is why the C++11 standard effectively **banned** it for `std::string`
(GCC's old `std::string` was COW):

- **Threads.** `use_count()` and the reference count updates must be atomic, which costs on every copy,
  and "check `use_count() == 1`, then write" is a race if another thread copies in between.
- **Hidden copies.** A non-`const` `operator[]` or `begin()` must detach *in case* the caller writes,
  so innocent-looking reads become O(n) copies.
- **Invalidation.** References and iterators obtained before a copy point into the shared buffer; a
  later detach silently leaves them pointing at the other copy.

Modern C++ prefers plain value semantics plus **move semantics** (cheap transfer instead of cheap
sharing), and uses explicit sharing (`std::shared_ptr<const T>`) where immutable sharing is the point,
as in snapshots, undo histories or configuration published to many readers.

## When patterns become anti-patterns

Patterns are vocabulary for solutions to specific problems. Applied without the problem, they add
indirection, code and bugs:

| Pattern | Turns into an anti-pattern when |
| --- | --- |
| **Singleton** | it's used as a polite global: hidden dependencies, untestable code, initialization- and destruction-order bugs across translation units. Inject the single instance instead. |
| **Deep inheritance hierarchies** | used for code reuse rather than substitutability. Prefer composition; keep hierarchies shallow and interfaces small. |
| **Interface for everything** | an abstract base with exactly one implementation "for future flexibility". Add the seam when a second implementation (often a test fake) actually exists. |
| **Observer** | observers are never removed (lapsed listener leaks), or notification order and re-entrancy become an invisible control flow. |
| **Visitor** | there are two node types and one operation: a `switch` or a variant is clearer. |
| **Builder** | the object has three fields: use a constructor or designated initializers. |
| **pImpl** | applied to small value types: an allocation per object for no benefit. |
| **Getters and setters for every field** | the class has no invariant to protect: make it a plain struct. |
| **Manager / Helper / Util classes** | a dumping ground with no single responsibility. Name things after what they do. |
| **Exceptions for control flow** | throwing for an expected outcome such as "key not found". Return `std::optional` or a result type. |

The question to ask before any pattern: **what concrete problem does this solve here, and what does it
cost?** If you can't name the problem, write the direct code.

:::quiz
A `ReportGenerator` calls `Database::instance().query(...)` (a singleton). What is the most direct way
to make it testable with a fake database?

- [ ] Make `Database::instance()` return a different object when a global `testing` flag is set.
- [x] Pass a database interface (or callable) to `ReportGenerator`'s constructor.
- [ ] Make `query` virtual in the singleton.
- [ ] Run the tests against a real database.

Constructor injection makes the dependency explicit and replaceable per test, without global state.
The other options keep the hidden global dependency.
:::

:::quiz
`CowLines b = a;` shares `a`'s buffer. Then `const std::string& first = a.lines()[0];` and `a.append("x");`.
What does `first` refer to afterwards?

- [ ] It's dangling: the buffer was destroyed.
- [x] The first line in the buffer now owned by `b` alone.
- [ ] The first line in `a`'s new buffer.
- [ ] It's updated automatically to follow `a`.

`append` detached `a`: `a` copied the shared buffer and now uses the copy, while the original buffer
(the one `first` points into) is still alive because `b` owns it. This silent aliasing is one of COW's
classic surprises.
:::

:::exercise Inject the clock {medium}
`SessionStore` expires logins after `ttl` seconds of **inactivity**. It must read time through an
injected `Clock` interface (`virtual long long now() const = 0;`), never from `std::chrono` directly.
Write `Clock`, a `ManualClock` whose time only changes when told, and `SessionStore` taking a
`const Clock&` in its constructor.

- `login U`: start or refresh `U`'s session at the current time; print `U logged in`.
- `touch U`: if `U` is active, refresh it and print `U refreshed`; otherwise `U expired`.
- `check U`: print `U active` or `U expired` (a session is active while `now - last < ttl`).
- `advance S`: the manual clock moves forward `S` seconds (no output).

**Input:** `ttl`, then commands until end of input. **Output:** as described.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    long long ttl;
    std::cin >> ttl;
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

class Clock {
public:
    virtual ~Clock() = default;
    virtual long long now() const = 0;
};

class ManualClock : public Clock {
public:
    long long now() const override { return t_; }
    void advance(long long s) { t_ += s; }
private:
    long long t_ = 0;
};

class SessionStore {
public:
    SessionStore(const Clock& clock, long long ttl) : clock_(clock), ttl_(ttl) {}
    void login(const std::string& u) { last_[u] = clock_.now(); }
    bool active(const std::string& u) const {
        auto it = last_.find(u);
        return it != last_.end() && clock_.now() - it->second < ttl_;
    }
    bool touch(const std::string& u) {
        if (!active(u)) return false;
        last_[u] = clock_.now();
        return true;
    }
private:
    const Clock& clock_;
    long long ttl_;
    std::map<std::string, long long> last_;
};

int main() {
    long long ttl;
    std::cin >> ttl;
    ManualClock clock;
    SessionStore store(clock, ttl);
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "advance") {
            long long s;
            std::cin >> s;
            clock.advance(s);
            continue;
        }
        std::string u;
        std::cin >> u;
        if (cmd == "login") {
            store.login(u);
            std::cout << u << " logged in\n";
        } else if (cmd == "touch") {
            std::cout << u << (store.touch(u) ? " refreshed\n" : " expired\n");
        } else if (cmd == "check") {
            std::cout << u << (store.active(u) ? " active\n" : " expired\n");
        }
    }
}
```

```hint
`SessionStore` stores `const Clock& clock_;` and calls `clock_.now()`. `main` owns the `ManualClock`
and advances it; the store sees the change because it holds a reference.
```

```stdin
10
login ann
advance 9
check ann
touch ann
advance 9
check ann
advance 1
check ann
```

```expected
ann logged in
ann active
ann refreshed
ann active
ann expired
```

```stdin
5
check ghost
touch ghost
login bo
advance 5
touch bo
login bo
check bo
```

```expected hidden
ghost expired
ghost expired
bo logged in
bo expired
bo logged in
bo active
```

```stdin
1
login x
check x
advance 1
check x
```

```expected hidden
x logged in
x active
x expired
```

```checks
must virtual\s+long\s+long\s+now\s*\(\s*\)\s*const\s*=\s*0 :: Declare the Clock interface with virtual long long now() const = 0.
must const\s+Clock\s*& :: Inject the clock as a const Clock&.
mustnot chrono|time\s*\( :: Don't read the real time; use the injected clock.
```
:::

:::exercise Copy-on-write snapshots {medium}
Write a copy-on-write `CowText` holding a `std::shared_ptr<std::string>`. Copies share the buffer; the
first modification of a shared buffer makes a private copy and increments a global `deep_copies`.

**Input:** commands until end of input:

- `new NAME TEXT`: create (or replace) document `NAME` with the word `TEXT`,
- `copy SRC DST`: `DST` becomes a copy of `SRC` (O(1), no deep copy),
- `append NAME TEXT`: append `TEXT` to the document,
- `show NAME`: print `NAME: CONTENT (shared by K)`, where `K` is the buffer's `use_count()`,
- `stats`: print `deep copies D`.

Store documents in a `std::map<std::string, CowText>`.

```cpp starter
#include <iostream>
#include <map>
#include <memory>
#include <string>

int deep_copies = 0;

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
#include <utility>

int deep_copies = 0;

class CowText {
public:
    CowText() : data_(std::make_shared<std::string>()) {}
    explicit CowText(std::string s) : data_(std::make_shared<std::string>(std::move(s))) {}
    const std::string& str() const { return *data_; }
    long shared_by() const { return data_.use_count(); }
    void append(const std::string& s) {
        detach();
        *data_ += s;
    }
private:
    void detach() {
        if (data_.use_count() > 1) {
            data_ = std::make_shared<std::string>(*data_);
            ++deep_copies;
        }
    }
    std::shared_ptr<std::string> data_;
};

int main() {
    std::map<std::string, CowText> docs;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "new") {
            std::string name, text;
            std::cin >> name >> text;
            docs[name] = CowText(text);
        } else if (cmd == "copy") {
            std::string src, dst;
            std::cin >> src >> dst;
            CowText copy = docs[src];
            docs[dst] = copy;
        } else if (cmd == "append") {
            std::string name, text;
            std::cin >> name >> text;
            docs[name].append(text);
        } else if (cmd == "show") {
            std::string name;
            std::cin >> name;
            const CowText& d = docs[name];
            std::cout << name << ": " << d.str() << " (shared by " << d.shared_by() << ")\n";
        } else if (cmd == "stats") {
            std::cout << "deep copies " << deep_copies << '\n';
        }
    }
}
```

```hint
All the logic is in one private `detach()`: if `data_.use_count() > 1`, replace `data_` with
`std::make_shared<std::string>(*data_)` and count it. Call it at the start of every mutating function.
```

```hint
`copy` uses the compiler-generated copy assignment, which copies the `shared_ptr` (sharing the
buffer). The temporary `copy` in `main` is destroyed at the end of that block, so it doesn't inflate
later `use_count()`s.
```

```stdin
new a hello
copy a b
copy a c
show a
append b _b
show a
show b
append a _a
append c _c
show c
stats
```

```expected
a: hello (shared by 3)
a: hello (shared by 2)
b: hello_b (shared by 1)
c: hello_c (shared by 1)
deep copies 2
```

```stdin
new x 1
append x 2
append x 3
show x
stats
```

```expected hidden
x: 123 (shared by 1)
deep copies 0
```

```stdin
new p base
copy p q
new p fresh
show q
append q !
stats
copy q q
show q
```

```expected hidden
q: base (shared by 1)
deep copies 0
q: base! (shared by 1)
```

```checks
must shared_ptr :: Share the buffer with std::shared_ptr.
must use_count :: Detach based on use_count().
```
:::
