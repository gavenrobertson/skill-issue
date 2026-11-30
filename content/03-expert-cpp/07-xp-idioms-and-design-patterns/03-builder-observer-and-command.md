---
title: Builders, Observers and Commands
summary: Three classic patterns in modern C++ form. Fluent builders with ref-qualified setters (and when designated initializers beat them), observers held by weak_ptr so they can disappear safely, and command objects with undo/redo stacks.
---

## Builders and fluent interfaces

A constructor with eight parameters, half of them optional, is unreadable at the call site and easy
to get wrong (`Request("POST", "/x", true, false, 30, ...)`: which `bool` is which?). A **builder**
collects the parts with named, chainable setters and validates everything once, in `build()`:

```cpp run
#include <iostream>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <utility>

class Request {
public:
    class Builder;
    const std::string& method() const { return method_; }
    const std::string& url() const { return url_; }
    int timeout() const { return timeout_; }
    const std::map<std::string, std::string>& headers() const { return headers_; }

private:
    Request() = default;                       // only the builder creates requests
    std::string method_ = "GET", url_;
    int timeout_ = 30;
    std::map<std::string, std::string> headers_;
};

class Request::Builder {
public:
    // Each setter returns *this so calls chain. The & / && overloads keep chaining efficient
    // both on a named builder (lvalue) and on a temporary (rvalue).
    Builder& method(std::string m) & { r_.method_ = std::move(m); return *this; }
    Builder&& method(std::string m) && { return std::move(method(std::move(m))); }
    Builder& url(std::string u) & { r_.url_ = std::move(u); return *this; }
    Builder&& url(std::string u) && { return std::move(url(std::move(u))); }
    Builder& header(std::string k, std::string v) & { r_.headers_[std::move(k)] = std::move(v); return *this; }
    Builder&& header(std::string k, std::string v) && { return std::move(header(std::move(k), std::move(v))); }
    Builder& timeout(int seconds) & { r_.timeout_ = seconds; return *this; }
    Builder&& timeout(int seconds) && { return std::move(timeout(seconds)); }

    Request build() && {                      // validate once, at the end
        if (r_.url_.empty()) throw std::invalid_argument("url is required");
        if (r_.timeout_ <= 0) throw std::invalid_argument("timeout must be positive");
        return std::move(r_);
    }

private:
    Request r_;
};

int main() {
    Request r = Request::Builder{}
                    .method("POST")
                    .url("/api/items")
                    .header("Accept", "json")
                    .timeout(5)
                    .build();
    std::cout << r.method() << ' ' << r.url() << " timeout=" << r.timeout()
              << " headers=" << r.headers().size() << '\n';

    Request::Builder b;                        // a named builder, filled in steps
    b.url("/health");
    if (true) b.header("X-Trace", "1");
    Request health = std::move(b).build();     // build() is &&-qualified: the builder is consumed
    std::cout << health.method() << ' ' << health.url() << '\n';

    try {
        Request bad = Request::Builder{}.method("GET").build();
    } catch (const std::invalid_argument& e) {
        std::cout << "invalid: " << e.what() << '\n';
    }
}
```

```output
POST /api/items timeout=5 headers=1
GET /health
invalid: url is required
```

Details worth copying:

- **`return *this;` by reference** is what makes chaining work. Returning by value would copy the
  builder at every step.
- The **`&&`-qualified `build()`** moves the accumulated state out instead of copying it, and makes
  "use the builder after building" look suspicious at the call site (`std::move(b).build()`).
- `Request`'s constructor is private and `Builder` is a nested class (nested classes have access to the
  enclosing class's private members), so an unvalidated `Request` can't exist.

### Often better: an options struct with designated initializers

If you don't need validation across fields or step-by-step construction, C++20 **designated
initializers** give you named arguments with no builder at all:

```cpp
struct RequestOptions {
    std::string method = "GET";
    std::string url;
    int timeout = 30;
    bool follow_redirects = true;
};

Request make_request(const RequestOptions& o);

auto r = make_request({.url = "/api/items", .timeout = 5});   // unnamed fields keep their defaults
```

The designators must appear in declaration order. Reach for a builder when construction has steps,
must be validated as a whole, or produces different types.

## Observer, with weak_ptr

The observer pattern lets a **subject** notify any number of **observers** without knowing their
types. The C++-specific problem is **lifetime**: who keeps the observers alive, and what happens when
one is destroyed while still subscribed?

| Subject stores | Problem |
| --- | --- |
| raw pointers `Observer*` | an observer destroyed without unsubscribing leaves a dangling pointer: a crash on the next notification |
| `std::shared_ptr<Observer>` | the subject keeps observers alive forever ("lapsed listener"), possibly in a reference cycle |
| **`std::weak_ptr<Observer>`** | the subject doesn't own observers; on notify it `lock()`s each one and skips (and removes) the expired ones |

```cpp run
#include <algorithm>
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include <vector>

class TemperatureObserver {
public:
    virtual ~TemperatureObserver() = default;
    virtual void on_temperature(double celsius) = 0;
};

class Thermometer {
public:
    void subscribe(std::weak_ptr<TemperatureObserver> o) { observers_.push_back(std::move(o)); }

    void set(double celsius) {
        // Drop observers that no longer exist, then notify the live ones.
        std::erase_if(observers_, [](const auto& w) { return w.expired(); });
        for (const auto& w : observers_)
            if (auto o = w.lock()) o->on_temperature(celsius);   // lock() gives a shared_ptr or null
    }
    std::size_t subscribers() const { return observers_.size(); }

private:
    std::vector<std::weak_ptr<TemperatureObserver>> observers_;
};

class Display : public TemperatureObserver {
public:
    explicit Display(std::string name) : name_(std::move(name)) {}
    void on_temperature(double c) override { std::cout << "  " << name_ << " shows " << c << '\n'; }
private:
    std::string name_;
};

int main() {
    Thermometer t;
    auto kitchen = std::make_shared<Display>("kitchen");
    t.subscribe(kitchen);
    {
        auto garage = std::make_shared<Display>("garage");
        t.subscribe(garage);
        std::cout << "21.5:\n";
        t.set(21.5);
    }                                        // garage is destroyed without unsubscribing
    std::cout << "19:\n";
    t.set(19);                               // safely skipped and removed
    std::cout << "subscribers: " << t.subscribers() << '\n';
}
```

```output
21.5:
  kitchen shows 21.5
  garage shows 21.5
19:
  kitchen shows 19
subscribers: 1
```

`lock()` matters even in single-threaded code: holding the returned `shared_ptr` during the call
guarantees the observer stays alive even if the notification itself causes it to be released. Two
more hazards to design for:

- **Re-entrancy.** An observer that subscribes or unsubscribes *during* a notification modifies the
  vector being iterated. Iterate over a copy, or queue changes until the notification ends.
- **Observers that aren't shared-owned.** If observers live on the stack or inside other objects, use a
  **connection object** instead: `subscribe` returns an RAII handle whose destructor unsubscribes (this
  is how Boost.Signals2 and Qt's connections work).

## Command, and undo/redo

The **command** pattern turns a request into an object. Once operations are objects you can store
them, queue them, log them, send them elsewhere, and, most usefully, **undo** them. Each command
knows how to `execute()` and how to `undo()`; two stacks hold the history:

```cpp run
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include <vector>

class Command {
public:
    virtual ~Command() = default;
    virtual void execute(std::string& doc) = 0;
    virtual void undo(std::string& doc) = 0;
};

class Append : public Command {
public:
    explicit Append(std::string text) : text_(std::move(text)) {}
    void execute(std::string& doc) override { doc += text_; }
    void undo(std::string& doc) override { doc.erase(doc.size() - text_.size()); }
private:
    std::string text_;
};

class EraseLast : public Command {
public:
    explicit EraseLast(std::size_t n) : n_(n) {}
    void execute(std::string& doc) override {
        std::size_t k = std::min(n_, doc.size());
        removed_ = doc.substr(doc.size() - k);      // remember what we destroyed, for undo
        doc.erase(doc.size() - k);
    }
    void undo(std::string& doc) override { doc += removed_; }
private:
    std::size_t n_;
    std::string removed_;
};

class Editor {
public:
    void run(std::unique_ptr<Command> c) {
        c->execute(doc_);
        done_.push_back(std::move(c));
        undone_.clear();                             // a new action invalidates the redo history
    }
    void undo() {
        if (done_.empty()) return;
        done_.back()->undo(doc_);
        undone_.push_back(std::move(done_.back()));
        done_.pop_back();
    }
    void redo() {
        if (undone_.empty()) return;
        undone_.back()->execute(doc_);
        done_.push_back(std::move(undone_.back()));
        undone_.pop_back();
    }
    const std::string& text() const { return doc_; }

private:
    std::string doc_;
    std::vector<std::unique_ptr<Command>> done_, undone_;
};

int main() {
    Editor e;
    e.run(std::make_unique<Append>("Hello"));
    e.run(std::make_unique<Append>(", world"));
    e.run(std::make_unique<EraseLast>(5));
    std::cout << '[' << e.text() << "]\n";
    e.undo();
    std::cout << '[' << e.text() << "]\n";
    e.undo();
    std::cout << '[' << e.text() << "]\n";
    e.redo();
    std::cout << '[' << e.text() << "]\n";
    e.run(std::make_unique<Append>("!"));          // clears the redo stack
    e.redo();                                      // nothing to redo
    std::cout << '[' << e.text() << "]\n";
}
```

```output
[Hello, ]
[Hello, world]
[Hello]
[Hello, world]
[Hello, world!]
```

Design notes:

- A command must capture **everything it needs to undo itself**. `EraseLast` stores the removed text
  when it executes, because that's the only moment it's known.
- Executing a new command **clears the redo stack**: the redone commands assumed a state that no longer
  exists.
- For simple cases, a command can be a pair of `std::function<void()>` (do/undo) built from lambdas.
  The alternative to command-based undo is the **memento** pattern: snapshot the whole state before each
  change. It's simpler and always correct, but costs memory proportional to the state, not the change.

:::quiz
Why does a fluent setter return `Builder&` rather than `Builder`?

- [ ] Returning by value would not compile.
- [x] Returning by value would create a copy of the builder at every step of the chain.
- [ ] References are required for `operator.` to work.
- [ ] So that the builder can be stored in a `std::vector`.

Each call in `b.a().b().c()` operates on what the previous call returned. With a reference that's the
same builder; with a value it's a fresh copy each time (and a named builder `b` would not see the
changes).
:::

:::quiz
A subject stores `std::shared_ptr<Observer>` for each subscriber. What goes wrong when a window that
subscribed is closed?

- [ ] The program crashes on the next notification.
- [x] The window object is kept alive by the subject and keeps receiving notifications.
- [ ] Nothing: shared_ptr detects that the window was closed.
- [ ] The subject's vector is automatically shrunk.

Shared ownership means the subject is one of the owners, so the observer can't die until it
unsubscribes: the "lapsed listener" leak. `std::weak_ptr` expresses "notify it if it still exists".
:::

:::exercise A fluent pizza builder {easy}
Write `PizzaBuilder` with chainable setters `size(int inches)`, `topping(std::string)` (may be called
many times) and `extra_cheese()`, each returning `PizzaBuilder&`, and a `build()` that returns the
description string `SIZE" pizza with TOPPINGS` where `TOPPINGS` is the toppings joined by `, `, or
`no toppings`; with extra cheese, ` + extra cheese` is appended. The default size is `12`.

**Input:** lines of builder calls, one pizza per line, e.g. `size 16 topping ham topping olives cheese`.
**Output:** one description per line.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

// TODO: class PizzaBuilder

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << line << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

class PizzaBuilder {
public:
    PizzaBuilder& size(int inches) { size_ = inches; return *this; }
    PizzaBuilder& topping(std::string t) { toppings_.push_back(std::move(t)); return *this; }
    PizzaBuilder& extra_cheese() { cheese_ = true; return *this; }
    std::string build() const {
        std::string s = std::to_string(size_) + "\" pizza with ";
        if (toppings_.empty()) s += "no toppings";
        for (std::size_t i = 0; i < toppings_.size(); ++i) s += (i ? ", " : "") + toppings_[i];
        if (cheese_) s += " + extra cheese";
        return s;
    }
private:
    int size_ = 12;
    std::vector<std::string> toppings_;
    bool cheese_ = false;
};

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        PizzaBuilder b;
        std::string word;
        while (in >> word) {
            if (word == "size") { int s; in >> s; b.size(s); }
            else if (word == "topping") { std::string t; in >> t; b.topping(t); }
            else if (word == "cheese") b.extra_cheese();
        }
        std::cout << b.build() << '\n';
    }
}
```

```hint
Every setter ends with `return *this;` and has return type `PizzaBuilder&`.
```

```stdin
size 16 topping ham topping olives cheese
topping basil
```

```expected
16" pizza with ham, olives + extra cheese
12" pizza with basil
```

```stdin
cheese
```

```expected hidden
12" pizza with no toppings + extra cheese
```

```stdin
size 8 size 10 topping a topping b topping c
```

```expected hidden
10" pizza with a, b, c
```

```checks
must PizzaBuilder\s*&\s*size :: size() must return PizzaBuilder&.
must return\s*\*\s*this :: Return *this from the setters.
```
:::

:::exercise Weather station with weak observers {medium}
Implement a weather `Station` that stores observers as **`std::weak_ptr`**. `main` owns each observer
through a `std::shared_ptr` in a `std::map<std::string, std::shared_ptr<Observer>>`.

**Input:** commands until end of input:

- `join NAME`: create observer `NAME`, store it in the map, and subscribe it,
- `leave NAME`: erase it from the map (destroying it); **don't** tell the station,
- `temp X`: the station notifies every live observer in subscription order; each prints
  `NAME sees X`. Then the station removes expired entries and prints `delivered K, tracking T`, where
  `K` is the number of observers notified and `T` the number of entries it still stores.

A name that leaves and joins again is a new observer, subscribed at the end.

```cpp starter
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <vector>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <utility>
#include <vector>

class Observer {
public:
    explicit Observer(std::string name) : name_(std::move(name)) {}
    void notify(int t) const { std::cout << name_ << " sees " << t << '\n'; }
private:
    std::string name_;
};

class Station {
public:
    void subscribe(std::weak_ptr<Observer> o) { observers_.push_back(std::move(o)); }
    void publish(int t) {
        int delivered = 0;
        for (const auto& w : observers_) {
            if (auto o = w.lock()) {
                o->notify(t);
                ++delivered;
            }
        }
        std::erase_if(observers_, [](const std::weak_ptr<Observer>& w) { return w.expired(); });
        std::cout << "delivered " << delivered << ", tracking " << observers_.size() << '\n';
    }
private:
    std::vector<std::weak_ptr<Observer>> observers_;
};

int main() {
    Station station;
    std::map<std::string, std::shared_ptr<Observer>> owners;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "join") {
            std::string name;
            std::cin >> name;
            auto o = std::make_shared<Observer>(name);
            station.subscribe(o);
            owners[name] = std::move(o);
        } else if (cmd == "leave") {
            std::string name;
            std::cin >> name;
            owners.erase(name);
        } else if (cmd == "temp") {
            int t;
            std::cin >> t;
            station.publish(t);
        }
    }
}
```

```hint
In `publish`, `if (auto o = w.lock()) { ... }` notifies only observers that still exist. Afterwards,
`std::erase_if(observers_, [](const auto& w) { return w.expired(); })` drops the dead entries.
```

```hint
`owners[name] = std::move(o);` for a name that's already in the map replaces (and destroys) the old
observer, which is fine: its weak_ptr in the station simply expires.
```

```stdin
join ann
join bob
temp 20
leave ann
temp 21
```

```expected
ann sees 20
bob sees 20
delivered 2, tracking 2
bob sees 21
delivered 1, tracking 1
```

```stdin
temp 5
join x
leave x
temp 6
join x
temp 7
```

```expected hidden
delivered 0, tracking 0
delivered 0, tracking 0
x sees 7
delivered 1, tracking 1
```

```stdin
join a
join b
join c
leave b
join b
temp 1
leave a
leave c
temp 2
```

```expected hidden
a sees 1
c sees 1
b sees 1
delivered 3, tracking 3
b sees 2
delivered 1, tracking 1
```

```checks
must std::weak_ptr :: The station must store std::weak_ptr observers.
must \.lock\s*\(\s*\) :: Use lock() to reach a live observer.
```
:::

:::exercise Undoable calculator {medium}
A calculator holds a `long long` value starting at `0`. Implement its operations as **command objects**
derived from an abstract `Command` with `execute(long long&)` and `undo(long long&)`, kept in undo and
redo stacks of `std::unique_ptr<Command>`.

**Input:** commands until end of input: `add X`, `mul X`, `set X`, `undo`, `redo`, `print`.

- `undo` with nothing to undo prints `nothing to undo`; `redo` with nothing to redo prints
  `nothing to redo`.
- Running a new `add`/`mul`/`set` clears the redo stack.
- `print` prints the current value.

Careful: `mul 0` and `set` destroy information, so those commands must remember the previous value.

```cpp starter
#include <iostream>
#include <memory>
#include <string>
#include <vector>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include <vector>

class Command {
public:
    virtual ~Command() = default;
    virtual void execute(long long& v) = 0;
    virtual void undo(long long& v) = 0;
};

class Add : public Command {
public:
    explicit Add(long long x) : x_(x) {}
    void execute(long long& v) override { v += x_; }
    void undo(long long& v) override { v -= x_; }
private:
    long long x_;
};

class Mul : public Command {
public:
    explicit Mul(long long x) : x_(x) {}
    void execute(long long& v) override { before_ = v; v *= x_; }
    void undo(long long& v) override { v = before_; }
private:
    long long x_, before_ = 0;
};

class Set : public Command {
public:
    explicit Set(long long x) : x_(x) {}
    void execute(long long& v) override { before_ = v; v = x_; }
    void undo(long long& v) override { v = before_; }
private:
    long long x_, before_ = 0;
};

int main() {
    long long value = 0;
    std::vector<std::unique_ptr<Command>> done, undone;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "print") {
            std::cout << value << '\n';
        } else if (cmd == "undo") {
            if (done.empty()) { std::cout << "nothing to undo\n"; continue; }
            done.back()->undo(value);
            undone.push_back(std::move(done.back()));
            done.pop_back();
        } else if (cmd == "redo") {
            if (undone.empty()) { std::cout << "nothing to redo\n"; continue; }
            undone.back()->execute(value);
            done.push_back(std::move(undone.back()));
            undone.pop_back();
        } else {
            long long x;
            std::cin >> x;
            std::unique_ptr<Command> c;
            if (cmd == "add") c = std::make_unique<Add>(x);
            else if (cmd == "mul") c = std::make_unique<Mul>(x);
            else c = std::make_unique<Set>(x);
            c->execute(value);
            done.push_back(std::move(c));
            undone.clear();
        }
    }
}
```

```hint
`Add` can undo by subtracting, but `Mul` can't divide (think `mul 0`). Let `Mul` and `Set` store the
value **before** they executed, and restore it in `undo`.
```

```hint
`redo` calls `execute` again, which is fine: for `Mul` and `Set` it records the "before" value again.
```

```stdin
add 5
mul 3
print
undo
print
redo
print
mul 0
print
undo
print
```

```expected
15
5
15
0
15
```

```stdin
undo
redo
set 7
add 1
undo
undo
undo
print
redo
redo
redo
print
```

```expected hidden
nothing to undo
nothing to redo
nothing to undo
0
nothing to redo
8
```

```stdin
add 2
undo
add 10
redo
print
```

```expected hidden
nothing to redo
10
```

```checks
must virtual\s+void\s+undo :: Give Command a virtual undo.
must unique_ptr\s*<\s*Command\s*> :: Store commands as std::unique_ptr<Command>.
```
:::
