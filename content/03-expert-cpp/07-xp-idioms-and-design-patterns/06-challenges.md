---
title: "Idioms & Design Patterns: Challenges"
summary: Hard problems that need the right pattern and careful C++ lifetimes. An undo/redo editor with a cursor, a std::variant vending machine, an event bus with RAII subscriptions that can unsubscribe mid-dispatch, a classic visitor over an expression tree, and a retry policy tested through injected time.
---

Each problem below is small enough to finish in one sitting but has the shape of real code: an editor's
history, a device controller, a message bus, a compiler pass, a network client. The specifications
are exact, so the hidden tests can probe the corner cases the pattern is supposed to handle (redo after
new edits, events in the wrong state, unsubscribing during a notification, malformed input).

The checks require the technique, not just the output: commands must be objects, the state machine must
be a `std::variant`, the expression tree must use double dispatch, and the retry logic must not touch
the real clock.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
struct S {
    std::string s;
    S(std::string v) : s(std::move(v)) {}
    S(const S& o) : s(o.s) { std::cout << "copy "; }
    S(S&& o) noexcept : s(std::move(o.s)) { std::cout << "move "; }
    ~S() {}
};
struct Holder {
    S member;
    ~Holder() {}
};

Holder a{S{"x"}};
Holder b = std::move(a);
```

- [ ] `move `
- [x] `copy `
- [ ] `move copy `
- [ ] nothing

`Holder` has a user-declared destructor, so it has no implicit move constructor. `std::move(a)` binds
to the implicitly generated copy constructor, which copies `member`. (`S{"x"}` initializing `a` is
elided, so it prints nothing.)
:::

:::quiz
`std::visit(overloaded{[](int, int) { return 1; }, [](auto, double) { return 2; }, [](auto, auto) { return 3; }}, a, b)`
where `a` and `b` are `std::variant<int, double>` holding `int` and `double` respectively. What is the
result?

- [ ] `1`
- [x] `2`
- [ ] `3`
- [ ] It's ambiguous and doesn't compile.

The call is `f(int, double)`. `(int, int)` is viable, but only through a `double` to `int`
conversion on the second argument. `(auto, double)` deduces `auto = int` and matches both arguments
exactly, so it wins; and between the two templates, `(auto, double)` is more specialized than
`(auto, auto)`.
:::

## Problems

:::exercise Undo/redo editor {hard}
Build a one-line text editor with a cursor and an undo/redo history implemented with the **command
pattern**: an abstract `Command` with `execute` and `undo`, concrete commands, and two stacks of
`std::unique_ptr<Command>`.

The editor holds a text (initially empty) and a cursor position `0..length`.

**Commands** (one per line):

| Command | Effect |
| --- | --- |
| `type TEXT` | insert `TEXT` (the rest of the line after one space; may contain spaces) at the cursor; the cursor ends after it. Undoable. |
| `backspace N` | delete up to `N` characters before the cursor (fewer if the cursor is near the start). Undoable, but if nothing would be deleted, nothing happens at all. |
| `left N` / `right N` | move the cursor, clamped to `0..length`. **Not** recorded, and doesn't affect redo. |
| `undo` | revert the last undoable command, restoring the text **and** the cursor to how they were before it; or print `nothing to undo`. |
| `redo` | re-apply the last undone command at the position where it was originally applied, leaving the cursor where that command originally left it; or print `nothing to redo`. |
| `print` | print the text with a `|` at the cursor, e.g. `hello|world` |

Any new `type` or (effective) `backspace` clears the redo history.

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
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include <vector>

struct Buffer {
    std::string text;
    std::size_t cursor = 0;
};

class Command {
public:
    virtual ~Command() = default;
    virtual void execute(Buffer& b) = 0;
    virtual void undo(Buffer& b) = 0;
};

class Type : public Command {
public:
    Type(std::string s, std::size_t at) : s_(std::move(s)), at_(at) {}
    void execute(Buffer& b) override {
        b.text.insert(at_, s_);
        b.cursor = at_ + s_.size();
    }
    void undo(Buffer& b) override {
        b.text.erase(at_, s_.size());
        b.cursor = at_;
    }
private:
    std::string s_;
    std::size_t at_;
};

class Backspace : public Command {
public:
    Backspace(std::size_t from, std::size_t count) : from_(from), count_(count) {}
    void execute(Buffer& b) override {
        removed_ = b.text.substr(from_ - count_, count_);
        b.text.erase(from_ - count_, count_);
        b.cursor = from_ - count_;
    }
    void undo(Buffer& b) override {
        b.text.insert(from_ - count_, removed_);
        b.cursor = from_;
    }
private:
    std::size_t from_, count_;
    std::string removed_;
};

class Editor {
public:
    void run(std::unique_ptr<Command> c) {
        c->execute(buf_);
        done_.push_back(std::move(c));
        undone_.clear();
    }
    void undo() {
        if (done_.empty()) { std::cout << "nothing to undo\n"; return; }
        done_.back()->undo(buf_);
        undone_.push_back(std::move(done_.back()));
        done_.pop_back();
    }
    void redo() {
        if (undone_.empty()) { std::cout << "nothing to redo\n"; return; }
        undone_.back()->execute(buf_);
        done_.push_back(std::move(undone_.back()));
        undone_.pop_back();
    }
    Buffer& buffer() { return buf_; }
    void print() const {
        std::cout << buf_.text.substr(0, buf_.cursor) << '|' << buf_.text.substr(buf_.cursor) << '\n';
    }
private:
    Buffer buf_;
    std::vector<std::unique_ptr<Command>> done_, undone_;
};

int main() {
    Editor ed;
    std::string cmd;
    while (std::cin >> cmd) {
        Buffer& b = ed.buffer();
        if (cmd == "type") {
            std::string rest;
            std::getline(std::cin, rest);
            if (!rest.empty() && rest[0] == ' ') rest.erase(0, 1);
            if (!rest.empty()) ed.run(std::make_unique<Type>(rest, b.cursor));
        } else if (cmd == "left" || cmd == "right") {
            std::size_t n;
            std::cin >> n;
            if (cmd == "left") b.cursor -= std::min(n, b.cursor);
            else b.cursor = std::min(b.text.size(), b.cursor + n);
        } else if (cmd == "backspace") {
            std::size_t n;
            std::cin >> n;
            std::size_t k = std::min(n, b.cursor);
            if (k > 0) ed.run(std::make_unique<Backspace>(b.cursor, k));
        } else if (cmd == "undo") ed.undo();
        else if (cmd == "redo") ed.redo();
        else if (cmd == "print") ed.print();
    }
}
```

```hint
Make each command remember **where** it applies: `Type` stores the text and the insertion position;
`Backspace` stores the cursor position it started from and how many characters it removes, and saves
the removed text during `execute` so `undo` can put it back.
```

```hint
Read `type`'s argument with `std::getline` after `std::cin >> cmd`, then drop the single leading space.
```

```stdin
type hello world
print
left 5
backspace 1
print
type , dear
print
undo
print
undo
print
redo
redo
redo
print
```

```expected
hello world|
hello|world
hello, dear|world
hello|world
hello |world
nothing to redo
hello, dear|world
```

```stdin
undo
redo
backspace 3
type abc
left 10
backspace 2
print
right 1
type X
left 2
undo
print
left 1
redo
print
type Y
redo
print
```

```expected hidden
nothing to undo
nothing to redo
|abc
a|bc
aX|bc
nothing to redo
aXY|bc
```

```stdin
type a b
backspace 10
print
undo
undo
print
redo
print
right 5
print
```

```expected hidden
|
|
a b|
a b|
```

```checks
must virtual\s+void\s+undo :: Give the Command interface a virtual undo.
must unique_ptr\s*<\s*Command\s*> :: Keep the history as std::unique_ptr<Command>.
```
:::

:::exercise Vending machine state machine {hard}
Implement a vending machine as a finite-state machine whose **states are a `std::variant`**:
`Idle`, `HasMoney{int credit}`, `Service`. Handle events with `std::visit` (over the state, or over
the state and an event variant).

**Input:** `n`, then `n` products `CODE PRICE STOCK`, then events until end of input.
**Behavior** (each line of output is exact):

- `coin C`: valid coins are `5`, `10`, `25`, `100`. In `Idle`/`HasMoney`, a valid coin adds to the
  credit and prints `credit TOTAL`; an invalid one prints `rejected coin C` and changes nothing.
- `select CODE`: in `Idle` print `insert coins first`. In `HasMoney`: unknown code → `unknown CODE`;
  stock 0 → `sold out CODE`; not enough credit → `need D more`; otherwise decrement the stock, print
  `dispense CODE`, then `change X` if any credit is left over, and go to `Idle`. (Only a dispense
  leaves `HasMoney`.)
- `cancel`: in `HasMoney` print `refund CREDIT` and go to `Idle`; in `Idle` print `nothing to refund`.
- `service`: from `Idle` print `service mode`; from `HasMoney` print `refund CREDIT` then
  `service mode`; in `Service`, print `service mode` again.
- `restock CODE K`: in `Service` add `K` to the stock and print `CODE stock S`, or `unknown CODE`.
- `exit`: in `Service`, print `ready` and go to `Idle`.
- In `Service`, `coin`, `select` and `cancel` print `out of service`. Outside `Service`, `restock` and
  `exit` print `not in service mode`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <variant>

template <class... Ts> struct overloaded : Ts... { using Ts::operator()...; };

struct Idle {};
struct HasMoney { int credit; };
struct Service {};
using State = std::variant<Idle, HasMoney, Service>;

struct Coin { int cents; };
struct Select { std::string code; };
struct Cancel {};
struct EnterService {};
struct Restock { std::string code; int count; };
struct ExitService {};
using Event = std::variant<Coin, Select, Cancel, EnterService, Restock, ExitService>;

struct Product { int price; int stock; };

class Machine {
public:
    std::map<std::string, Product> products;

    void handle(const Event& ev) {
        state_ = std::visit(overloaded{
            [&](const Service&, const Restock& r) -> State {
                auto it = products.find(r.code);
                if (it == products.end()) std::cout << "unknown " << r.code << '\n';
                else std::cout << r.code << " stock " << (it->second.stock += r.count) << '\n';
                return Service{};
            },
            [&](const Service&, const ExitService&) -> State { std::cout << "ready\n"; return Idle{}; },
            [&](const Service&, const EnterService&) -> State { std::cout << "service mode\n"; return Service{}; },
            [&](const Service&, const auto&) -> State { std::cout << "out of service\n"; return Service{}; },

            [&](const auto& s, const Restock&) -> State { std::cout << "not in service mode\n"; return s; },
            [&](const auto& s, const ExitService&) -> State { std::cout << "not in service mode\n"; return s; },

            [&](const Idle&, const Coin& c) -> State { return add_coin(0, c.cents); },
            [&](const HasMoney& m, const Coin& c) -> State { return add_coin(m.credit, c.cents); },

            [&](const Idle&, const Select&) -> State { std::cout << "insert coins first\n"; return Idle{}; },
            [&](const HasMoney& m, const Select& s) -> State { return select(m.credit, s.code); },

            [&](const Idle&, const Cancel&) -> State { std::cout << "nothing to refund\n"; return Idle{}; },
            [&](const HasMoney& m, const Cancel&) -> State { std::cout << "refund " << m.credit << '\n'; return Idle{}; },

            [&](const Idle&, const EnterService&) -> State { std::cout << "service mode\n"; return Service{}; },
            [&](const HasMoney& m, const EnterService&) -> State {
                std::cout << "refund " << m.credit << "\nservice mode\n";
                return Service{};
            },
        }, state_, ev);
    }

private:
    State add_coin(int credit, int cents) {
        if (cents != 5 && cents != 10 && cents != 25 && cents != 100) {
            std::cout << "rejected coin " << cents << '\n';
            if (credit == 0) return Idle{};
            return HasMoney{credit};
        }
        std::cout << "credit " << credit + cents << '\n';
        return HasMoney{credit + cents};
    }
    State select(int credit, const std::string& code) {
        auto it = products.find(code);
        if (it == products.end()) { std::cout << "unknown " << code << '\n'; return HasMoney{credit}; }
        Product& p = it->second;
        if (p.stock == 0) { std::cout << "sold out " << code << '\n'; return HasMoney{credit}; }
        if (credit < p.price) { std::cout << "need " << p.price - credit << " more\n"; return HasMoney{credit}; }
        --p.stock;
        std::cout << "dispense " << code << '\n';
        if (credit > p.price) std::cout << "change " << credit - p.price << '\n';
        return Idle{};
    }
    State state_ = Idle{};
};

int main() {
    Machine m;
    int n;
    std::cin >> n;
    for (int i = 0; i < n; ++i) {
        std::string code;
        Product p;
        std::cin >> code >> p.price >> p.stock;
        m.products[code] = p;
    }
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "coin") { int c; std::cin >> c; m.handle(Coin{c}); }
        else if (cmd == "select") { std::string s; std::cin >> s; m.handle(Select{s}); }
        else if (cmd == "cancel") m.handle(Cancel{});
        else if (cmd == "service") m.handle(EnterService{});
        else if (cmd == "restock") { std::string s; int k; std::cin >> s >> k; m.handle(Restock{s, k}); }
        else if (cmd == "exit") m.handle(ExitService{});
    }
}
```

```hint
Model events as a second variant and write the transition as one `std::visit(overloaded{...}, state, event)`.
Specific `(State, Event)` lambdas win over generic ones like `[](const Service&, const auto&)` or
`[](const auto& s, const Restock&)`, so you can write the general rules once and override them.
```

```hint
Every lambda must return the same type: give each one `-> State`. Keep the product table outside the
variant (in the machine object), since it isn't part of any one state.
```

```stdin
2
A1 65 1
B2 100 0
coin 25
coin 3
coin 25
select A1
coin 25
select A1
select A1
coin 100
select A1
select B2
cancel
cancel
```

```expected
credit 25
rejected coin 3
credit 50
need 15 more
credit 75
dispense A1
change 10
insert coins first
credit 100
sold out A1
sold out B2
refund 100
nothing to refund
```

```stdin
1
C3 10 0
restock C3 2
service
coin 10
restock C3 2
restock Z9 1
service
exit
exit
coin 5
service
exit
select C3
coin 10
select C3
select X
coin 1
```

```expected hidden
not in service mode
service mode
out of service
C3 stock 2
unknown Z9
service mode
ready
not in service mode
credit 5
refund 5
service mode
ready
insert coins first
credit 10
dispense C3
insert coins first
rejected coin 1
```

```stdin
3
W 50 2
X 30 1
Y 200 5
coin 100
select W
coin 50
coin 10
select W
select W
coin 25
select X
coin 5
service
restock X 3
select X
exit
coin 25
coin 5
select X
```

```expected hidden
credit 100
dispense W
change 50
rejected coin 50
credit 10
need 40 more
need 40 more
credit 35
dispense X
change 5
credit 5
refund 5
service mode
X stock 3
out of service
ready
credit 25
credit 30
dispense X
```

```checks
must std::variant\s*< :: Represent the machine's states with std::variant.
must std::visit :: Dispatch events with std::visit.
mustnot \benum\b :: Use types for the states, not an enum.
```
:::

:::exercise Event bus with RAII subscriptions {hard}
Write an event bus where `subscribe(topic, callback)` returns a move-only RAII **`Subscription`**
object: destroying it (or assigning a new subscription over it) unsubscribes. `main` keeps the
subscriptions in a `std::map<std::string, Subscription>` keyed by subscriber id.

**Commands:**

- `sub ID TOPIC`: subscribe `ID` to `TOPIC` (replacing any existing subscription of `ID`, which is
  thereby cancelled). Its callback prints `  ID got TOPIC=VALUE` (two leading spaces).
- `once ID TOPIC`: like `sub`, but the callback, after printing, **erases `ID` from the map itself**,
  so it unsubscribes **during** the notification.
- `unsub ID`: erase `ID` from the map, or print `no subscription ID`.
- `pub TOPIC VALUE`: print `pub TOPIC`, notify every subscriber of `TOPIC` **in subscription order**,
  then print `  delivered K, active A` (`K` callbacks run, `A` subscriptions still active on the bus,
  all topics).

Unsubscribing during `pub` must be safe: don't invalidate the container you're iterating, and don't
destroy the callback that is currently running.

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
#include <algorithm>
#include <functional>
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

class Bus;

class Subscription {
public:
    Subscription() = default;
    Subscription(Bus* bus, long long key) : bus_(bus), key_(key) {}
    Subscription(Subscription&& o) noexcept : bus_(std::exchange(o.bus_, nullptr)), key_(o.key_) {}
    Subscription& operator=(Subscription&& o) noexcept {
        if (this != &o) {
            reset();
            bus_ = std::exchange(o.bus_, nullptr);
            key_ = o.key_;
        }
        return *this;
    }
    Subscription(const Subscription&) = delete;
    Subscription& operator=(const Subscription&) = delete;
    ~Subscription() { reset(); }
    void reset();
private:
    Bus* bus_ = nullptr;
    long long key_ = 0;
};

class Bus {
public:
    using Callback = std::function<void(const std::string& topic, long long value)>;

    [[nodiscard]] Subscription subscribe(const std::string& topic, Callback cb) {
        long long key = next_key_++;
        entries_.push_back({key, topic, std::move(cb), true});
        return Subscription(this, key);
    }
    void remove(long long key) {
        for (auto& e : entries_)
            if (e.key == key) e.active = false;            // safe even during publish
        if (depth_ == 0) compact();
    }
    int publish(const std::string& topic, long long value) {
        ++depth_;
        int delivered = 0;
        std::size_t n = entries_.size();                    // subscribers added during publish wait for the next one
        for (std::size_t i = 0; i < n; ++i) {
            if (!entries_[i].active || entries_[i].topic != topic) continue;
            ++delivered;
            Callback cb = entries_[i].cb;                   // copy: the entry may be removed by the callback
            cb(topic, value);
        }
        --depth_;
        if (depth_ == 0) compact();
        return delivered;
    }
    std::size_t size() const {
        return static_cast<std::size_t>(std::ranges::count_if(entries_, [](const Entry& e) { return e.active; }));
    }
private:
    void compact() { std::erase_if(entries_, [](const Entry& e) { return !e.active; }); }
    struct Entry {
        long long key;
        std::string topic;
        Callback cb;
        bool active;
    };
    std::vector<Entry> entries_;
    long long next_key_ = 1;
    int depth_ = 0;
};

void Subscription::reset() {
    if (bus_) bus_->remove(key_);
    bus_ = nullptr;
}

int main() {
    Bus bus;
    std::map<std::string, Subscription> subs;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "sub" || cmd == "once") {
            std::string id, topic;
            std::cin >> id >> topic;
            bool once = cmd == "once";
            subs[id] = bus.subscribe(topic, [id, once, &subs](const std::string& t, long long v) {
                std::cout << "  " << id << " got " << t << '=' << v << '\n';
                if (once) subs.erase(id);
            });
        } else if (cmd == "unsub") {
            std::string id;
            std::cin >> id;
            if (subs.erase(id) == 0) std::cout << "no subscription " << id << '\n';
        } else if (cmd == "pub") {
            std::string topic;
            long long v;
            std::cin >> topic >> v;
            std::cout << "pub " << topic << '\n';
            int k = bus.publish(topic, v);
            std::cout << "  delivered " << k << ", active " << bus.size() << '\n';
        }
    }
}
```

```hint
Give every subscription a unique key. The bus stores entries `{key, topic, callback, active}`; removing
during a publish only marks the entry inactive, and the bus compacts the vector when the outermost
publish finishes.
```

```hint
Copy the `std::function` before calling it: the callback of a `once` subscriber destroys its own
`Subscription`, and with it (after compaction) the bus entry holding the callback.
```

```hint
The `Subscription` move assignment must first cancel the subscription it currently holds, then take
over the other one; `subs[id] = bus.subscribe(...)` relies on that.
```

```stdin
sub a price
once b price
sub c news
pub price 10
pub price 11
unsub a
pub price 12
unsub zz
sub a news
pub news 1
```

```expected
pub price
  a got price=10
  b got price=10
  delivered 2, active 2
pub price
  a got price=11
  delivered 1, active 2
pub price
  delivered 0, active 1
no subscription zz
pub news
  c got news=1
  a got news=1
  delivered 2, active 2
```

```stdin
sub a t
sub b t
once c t
once d t
pub t 1
pub t 2
once a t
pub t 3
pub t 4
unsub a
unsub b
pub t 5
```

```expected hidden
pub t
  a got t=1
  b got t=1
  c got t=1
  d got t=1
  delivered 4, active 2
pub t
  a got t=2
  b got t=2
  delivered 2, active 2
pub t
  b got t=3
  a got t=3
  delivered 2, active 1
pub t
  b got t=4
  delivered 1, active 1
no subscription a
pub t
  delivered 0, active 0
```

```stdin
pub none 0
once x q
sub x q
pub q 7
```

```expected hidden
pub none
  delivered 0, active 0
pub q
  x got q=7
  delivered 1, active 1
```

```checks
must ~Subscription\s*\(\s*\) :: Unsubscribe in Subscription's destructor (RAII).
must Subscription\s*\(\s*const\s+Subscription\s*&\s*\)\s*=\s*delete :: Make Subscription move-only.
must std::function :: Store the callbacks as std::function.
```
:::

:::exercise Expression visitors {hard}
Parse arithmetic expressions written in **prefix notation** into a tree of `Expr` nodes (`Number`,
`Negate`, `Binary` with `+ - * /`) and process them with three **classic visitors** using double
dispatch (`accept(Visitor&)` on the nodes, `visit` overloads on the visitors). Don't use
`std::variant`.

**Input:** one expression per line. Tokens are `+ - * /` (binary), `neg` (unary minus), and integers
(optionally with a leading `-`). A line whose tokens don't form exactly one complete expression (missing
operands, extra tokens, unknown tokens) prints `parse error`. Skip empty lines.

**Output:** `INFIX = VALUE (depth D)`:

- `INFIX`: every binary operation in parentheses with spaces around the operator, e.g.
  `((1 + 2) * (7 - -3))`. A negation prints `-` followed by its operand's text; if that text itself
  starts with `-`, it is wrapped in parentheses: `neg -5` is `-(-5)`, `neg + 1 2` is `-(1 + 2)`.
- `VALUE`: integer arithmetic on `long long`, `/` truncating toward zero; if any division by zero
  occurs, print `error: division by zero` instead.
- `D`: the tree height (a number has depth 1).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <memory>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Number;
struct Negate;
struct Binary;

struct Visitor {
    virtual ~Visitor() = default;
    virtual void visit(const Number&) = 0;
    virtual void visit(const Negate&) = 0;
    virtual void visit(const Binary&) = 0;
};

struct Expr {
    virtual ~Expr() = default;
    virtual void accept(Visitor& v) const = 0;
};

struct Number : Expr {
    long long value;
    explicit Number(long long v) : value(v) {}
    void accept(Visitor& v) const override { v.visit(*this); }
};
struct Negate : Expr {
    std::unique_ptr<Expr> operand;
    explicit Negate(std::unique_ptr<Expr> e) : operand(std::move(e)) {}
    void accept(Visitor& v) const override { v.visit(*this); }
};
struct Binary : Expr {
    char op;
    std::unique_ptr<Expr> left, right;
    Binary(char o, std::unique_ptr<Expr> l, std::unique_ptr<Expr> r) : op(o), left(std::move(l)), right(std::move(r)) {}
    void accept(Visitor& v) const override { v.visit(*this); }
};

struct PrintVisitor : Visitor {
    std::string out;
    void visit(const Number& n) override { out += std::to_string(n.value); }
    void visit(const Negate& n) override {
        PrintVisitor inner;
        n.operand->accept(inner);
        if (!inner.out.empty() && inner.out[0] == '-') out += "-(" + inner.out + ")";
        else out += "-" + inner.out;
    }
    void visit(const Binary& b) override {
        out += '(';
        b.left->accept(*this);
        out += std::string(" ") + b.op + " ";
        b.right->accept(*this);
        out += ')';
    }
};

struct EvalVisitor : Visitor {
    long long result = 0;
    bool div_by_zero = false;
    void visit(const Number& n) override { result = n.value; }
    void visit(const Negate& n) override {
        n.operand->accept(*this);
        result = -result;
    }
    void visit(const Binary& b) override {
        b.left->accept(*this);
        long long l = result;
        b.right->accept(*this);
        long long r = result;
        switch (b.op) {
            case '+': result = l + r; break;
            case '-': result = l - r; break;
            case '*': result = l * r; break;
            default:
                if (r == 0) { div_by_zero = true; result = 0; }
                else result = l / r;
        }
    }
};

struct DepthVisitor : Visitor {
    int depth = 0;
    void visit(const Number&) override { depth = 1; }
    void visit(const Negate& n) override {
        n.operand->accept(*this);
        depth += 1;
    }
    void visit(const Binary& b) override {
        b.left->accept(*this);
        int l = depth;
        b.right->accept(*this);
        depth = std::max(l, depth) + 1;
    }
};

std::unique_ptr<Expr> parse(const std::vector<std::string>& tok, std::size_t& i) {
    if (i >= tok.size()) return nullptr;
    const std::string& t = tok[i++];
    if (t == "+" || t == "-" || t == "*" || t == "/") {
        auto l = parse(tok, i);
        if (!l) return nullptr;
        auto r = parse(tok, i);
        if (!r) return nullptr;
        return std::make_unique<Binary>(t[0], std::move(l), std::move(r));
    }
    if (t == "neg") {
        auto e = parse(tok, i);
        if (!e) return nullptr;
        return std::make_unique<Negate>(std::move(e));
    }
    std::size_t start = (t.size() > 1 && t[0] == '-') ? 1 : 0;
    if (start == t.size()) return nullptr;
    for (std::size_t k = start; k < t.size(); ++k)
        if (t[k] < '0' || t[k] > '9') return nullptr;
    return std::make_unique<Number>(std::stoll(t));
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::vector<std::string> tokens;
        std::string t;
        while (in >> t) tokens.push_back(t);
        if (tokens.empty()) continue;
        std::size_t i = 0;
        auto expr = parse(tokens, i);
        if (!expr || i != tokens.size()) {
            std::cout << "parse error\n";
            continue;
        }
        PrintVisitor p;
        expr->accept(p);
        EvalVisitor e;
        expr->accept(e);
        DepthVisitor d;
        expr->accept(d);
        std::cout << p.out << " = ";
        if (e.div_by_zero) std::cout << "error: division by zero";
        else std::cout << e.result;
        std::cout << " (depth " << d.depth << ")\n";
    }
}
```

```hint
Parse recursively: read a token; for an operator, parse its operand(s) recursively, returning `nullptr`
on failure. After parsing, the whole line must have been consumed.
```

```hint
Visitors that compute a value keep it in a member (`result`, `depth`, `out`): in `visit(const Binary&)`,
accept the left child, save the member, accept the right child, then combine.
```

```stdin
* + 1 2 - 7 neg 3
42
neg + 1 2
/ 7 - 2 2
```

```expected
((1 + 2) * (7 - -3)) = 30 (depth 4)
42 = 42 (depth 1)
-(1 + 2) = -3 (depth 3)
(7 / (2 - 2)) = error: division by zero (depth 3)
```

```stdin
+ 1
+ 1 2 3
/ -7 2
neg neg -5
x
```

```expected hidden
parse error
parse error
(-7 / 2) = -3 (depth 2)
-(-(-5)) = -5 (depth 3)
parse error
```

```stdin
- -
* neg 0 / 9 neg 4
```

```expected hidden
parse error
(-0 * (9 / -4)) = 0 (depth 4)
```

```checks
must accept\s*\(\s*Visitor\s*& :: Give the nodes an accept(Visitor&) function.
must virtual\s+void\s+visit :: Declare the visit overloads in a Visitor interface.
mustnot std::variant|std::visit :: Use the classic double-dispatch visitor here.
```
:::

:::exercise Retry with injected time {hard}
Write a `Retrier` that calls an operation until it succeeds, with **exponential backoff**. It must get
time and sleeping only through injected interfaces, `Clock` (`now()`) and `Sleeper` (`sleep(ms)`), so
the test harness can drive it with fake time. In this program the fake time object implements both
interfaces; the operation is a `std::function` that replays a scripted list of outcomes, each of which
takes some time.

**Input:** `max_attempts base_delay max_delay deadline`, then outcome tokens `KIND:DURATION` with
`KIND` one of `ok`, `fail`, `fatal`. Attempt `i` uses the `i`-th token: calling the operation advances
the fake time by `DURATION` and returns `KIND`. If the tokens run out, an attempt returns `fail`
immediately.

**Algorithm and output** (time starts at `0`; `delay` starts at `base_delay`):

1. Print `t=NOW attempt N: ` (no newline) and call the operation.
2. `ok` → print `ok at t=NOW` and stop with success. `fatal` → print `fatal at t=NOW, not retrying` and
   stop with failure. `fail` → print `failed at t=NOW`.
3. If this was attempt `max_attempts`, print `gave up after N attempts` and stop. If `NOW + delay`
   exceeds `deadline`, print `deadline D would be exceeded, giving up` and stop.
4. Otherwise print `  waiting DELAY`, sleep `DELAY`, set `delay = min(2 * delay, max_delay)`, and go
   to step 1.

Finally print `success after C calls` or `failure after C calls`, where `C` is the number of scripted
tokens consumed.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int max_attempts;
    long long base, max_delay, deadline;
    std::cin >> max_attempts >> base >> max_delay >> deadline;
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <functional>
#include <iostream>
#include <string>
#include <vector>

class Clock {
public:
    virtual ~Clock() = default;
    virtual long long now() const = 0;
};

class Sleeper {
public:
    virtual ~Sleeper() = default;
    virtual void sleep(long long ms) = 0;
};

class FakeTime : public Clock, public Sleeper {
public:
    long long now() const override { return t_; }
    void sleep(long long ms) override { t_ += ms; }
    void spend(long long ms) { t_ += ms; }
private:
    long long t_ = 0;
};

enum class Outcome { ok, fail, fatal };

struct RetryPolicy {
    int max_attempts;
    long long base_delay;
    long long max_delay;
    long long deadline;
};

class Retrier {
public:
    Retrier(const Clock& clock, Sleeper& sleeper, RetryPolicy policy)
        : clock_(clock), sleeper_(sleeper), policy_(policy) {}

    bool run(const std::function<Outcome()>& op) {
        long long delay = policy_.base_delay;
        for (int attempt = 1;; ++attempt) {
            std::cout << "t=" << clock_.now() << " attempt " << attempt << ": ";
            Outcome r = op();
            if (r == Outcome::ok) { std::cout << "ok at t=" << clock_.now() << '\n'; return true; }
            if (r == Outcome::fatal) { std::cout << "fatal at t=" << clock_.now() << ", not retrying\n"; return false; }
            std::cout << "failed at t=" << clock_.now() << '\n';
            if (attempt == policy_.max_attempts) {
                std::cout << "gave up after " << attempt << " attempts\n";
                return false;
            }
            if (clock_.now() + delay > policy_.deadline) {
                std::cout << "deadline " << policy_.deadline << " would be exceeded, giving up\n";
                return false;
            }
            std::cout << "  waiting " << delay << '\n';
            sleeper_.sleep(delay);
            delay = std::min(delay * 2, policy_.max_delay);
        }
    }

private:
    const Clock& clock_;
    Sleeper& sleeper_;
    RetryPolicy policy_;
};

int main() {
    RetryPolicy policy{};
    std::cin >> policy.max_attempts >> policy.base_delay >> policy.max_delay >> policy.deadline;
    std::vector<std::pair<Outcome, long long>> script;
    std::string tok;
    while (std::cin >> tok) {
        auto colon = tok.find(':');
        std::string kind = tok.substr(0, colon);
        long long d = std::stoll(tok.substr(colon + 1));
        script.push_back({kind == "ok" ? Outcome::ok : kind == "fatal" ? Outcome::fatal : Outcome::fail, d});
    }
    FakeTime time;
    std::size_t next = 0;
    auto op = [&]() {
        if (next >= script.size()) return Outcome::fail;
        auto [outcome, duration] = script[next++];
        time.spend(duration);
        return outcome;
    };
    Retrier retrier(time, time, policy);
    bool ok = retrier.run(op);
    std::cout << (ok ? "success" : "failure") << " after " << next << " calls\n";
}
```

```hint
Declare `class Clock { public: virtual ~Clock() = default; virtual long long now() const = 0; };` and a
similar `Sleeper`. The `Retrier` holds `const Clock&` and `Sleeper&` passed to its constructor; the fake
time class inherits from both.
```

```hint
The operation can be a lambda capturing the script, an index and the fake time by reference, passed
to `Retrier::run` as `const std::function<Outcome()>&`.
```

```stdin
5 100 300 10000
fail:10 fail:10 fail:10 ok:5
```

```expected
t=0 attempt 1: failed at t=10
  waiting 100
t=110 attempt 2: failed at t=120
  waiting 200
t=320 attempt 3: failed at t=330
  waiting 300
t=630 attempt 4: ok at t=635
success after 4 calls
```

```stdin
5 100 1000 250
fail:20 fail:20 ok:1
```

```expected
t=0 attempt 1: failed at t=20
  waiting 100
t=120 attempt 2: failed at t=140
deadline 250 would be exceeded, giving up
failure after 2 calls
```

```stdin
3 50 1000 10000
fail:1 fail:1 fail:1 ok:1
```

```expected hidden
t=0 attempt 1: failed at t=1
  waiting 50
t=51 attempt 2: failed at t=52
  waiting 100
t=152 attempt 3: failed at t=153
gave up after 3 attempts
failure after 3 calls
```

```stdin
4 10 10 1000
fatal:7
```

```expected hidden
t=0 attempt 1: fatal at t=7, not retrying
failure after 1 calls
```

```stdin
2 5 5 100
```

```expected hidden
t=0 attempt 1: failed at t=0
  waiting 5
t=5 attempt 2: failed at t=5
gave up after 2 attempts
failure after 0 calls
```

```checks
must virtual\s+long\s+long\s+now\s*\(\s*\)\s*const :: Read time through a Clock interface with a virtual now().
must virtual\s+void\s+sleep :: Sleep through a Sleeper interface.
mustnot chrono|this_thread :: Don't use real time; inject it.
```
:::
