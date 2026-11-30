---
title: Test Doubles and Dependency Injection
summary: Replace slow, nondeterministic or unavailable collaborators with stubs, fakes, spies and mocks, inject them through interfaces, templates or std::function, and know when mocking helps and when it hurts.
---

## Why tests need doubles

Real code talks to things a unit test can't or shouldn't use: a database, the network, the file system,
the clock, a random number generator, an email server. Tests that touch them are slow, flaky and
sometimes dangerous ("why did the test suite email 3,000 customers?").

A **test double** (Gerard Meszaros' term, from stunt doubles in films) stands in for such a
collaborator. The vocabulary is worth knowing precisely, because people mix it up:

| Double | What it does | Example |
| --- | --- | --- |
| **Dummy** | passed but never used, only fills a parameter | `nullptr` logger in a test that doesn't log |
| **Stub** | returns canned answers | a `Clock` that always says 09:00 |
| **Fake** | a working, simplified implementation | an in-memory `std::map` instead of a database |
| **Spy** | a stub that also **records** how it was called, for later assertions | a mailer that stores every message |
| **Mock** | pre-programmed with **expectations** and verifies them itself | GoogleMock's `EXPECT_CALL(mailer, send(...)).Times(1)` |

Stubs and fakes support **state verification** (check the result afterwards). Spies and mocks support
**behavior verification** (check which calls happened).

## Dependency injection: making room for a double

A double is useless if the code under test creates its collaborators itself:

```cpp
class Reminder {
public:
    void run() {
        SmtpMailer mailer("smtp.example.com");   // hard-wired: a test can't replace it
        if (std::chrono::system_clock::now() > due_) mailer.send(...);   // and neither can the clock
    }
};
```

**Dependency injection** (DI) just means: give the object its collaborators from outside, usually through
the constructor. No framework required. C++ offers several kinds of **seam** (a place where you can swap
behavior without editing the code):

```cpp
// 1. Interface seam (runtime polymorphism): the classic, and the easiest to read
struct Mailer {
    virtual ~Mailer() = default;
    virtual void send(const std::string& to, const std::string& text) = 0;
};
class Reminder {
public:
    explicit Reminder(Mailer& mailer) : mailer_(mailer) {}
private:
    Mailer& mailer_;
};

// 2. Template seam (compile-time polymorphism): no virtual calls, no common base class needed
template <class MailerT>
class BasicReminder {
public:
    explicit BasicReminder(MailerT& mailer) : mailer_(mailer) {}
private:
    MailerT& mailer_;
};

// 3. std::function seam: good for a single operation
class Scheduler {
public:
    explicit Scheduler(std::function<std::chrono::system_clock::time_point()> now) : now_(std::move(now)) {}
private:
    std::function<std::chrono::system_clock::time_point()> now_;
};
```

There are also **link seams** (link a different `.cpp` that defines the same functions into the test
binary) and preprocessor seams (`#ifdef TESTING`); both work, both are harder to follow.

Pair DI with the **functional core, imperative shell** design: put decisions in pure functions that take
plain values ("given these invoices and this date, which reminders should go out?"), and keep a thin
outer layer that does the I/O. The core needs no doubles at all.

## A spy in action

```cpp run
#include <iostream>
#include <string>
#include <vector>

struct Mailer {
    virtual ~Mailer() = default;
    virtual void send(const std::string& to, const std::string& text) = 0;
};

struct Invoice {
    std::string customer;
    int due_day;
    bool paid;
};

class ReminderService {
public:
    explicit ReminderService(Mailer& mailer) : mailer_(mailer) {}
    void run(const std::vector<Invoice>& invoices, int today) {
        for (const Invoice& inv : invoices)
            if (!inv.paid && inv.due_day < today) mailer_.send(inv.customer, "your invoice is overdue");
    }

private:
    Mailer& mailer_;
};

// The spy: records calls instead of sending email.
struct SpyMailer : Mailer {
    std::vector<std::string> recipients;
    void send(const std::string& to, const std::string&) override { recipients.push_back(to); }
};

int main() {
    SpyMailer spy;                                    // Arrange
    ReminderService service(spy);
    service.run({{"ada", 3, false}, {"bob", 3, true}, {"cy", 9, false}}, 5);   // Act
    const bool ok = spy.recipients == std::vector<std::string>{"ada"};          // Assert
    std::cout << (ok ? "PASS" : "FAIL") << ": reminded " << spy.recipients.size() << '\n';
}
```

```output
PASS: reminded 1
```

## GoogleMock

GoogleMock generates mock classes and checks expectations for you:

```cpp
#include <gmock/gmock.h>
#include <gtest/gtest.h>

using ::testing::_;
using ::testing::Return;

class MockMailer : public Mailer {
public:
    MOCK_METHOD(void, send, (const std::string& to, const std::string& text), (override));
};

class MockRates : public RateProvider {
public:
    MOCK_METHOD(double, rate, (const std::string& from, const std::string& to), (const, override));
};

TEST(ReminderService, MailsOnlyOverdueUnpaidInvoices) {
    MockMailer mailer;
    EXPECT_CALL(mailer, send("ada", _)).Times(1);     // expectation, verified at the end of the test
    EXPECT_CALL(mailer, send("bob", _)).Times(0);
    ReminderService service(mailer);
    service.run({{"ada", 3, false}, {"bob", 3, true}}, 5);
}

TEST(Converter, UsesTheProvidedRate) {
    MockRates rates;
    ON_CALL(rates, rate("EUR", "USD")).WillByDefault(Return(1.25));   // a stub-like default
    EXPECT_CALL(rates, rate("EUR", "USD")).WillOnce(Return(1.25));
    Converter converter(rates);
    EXPECT_DOUBLE_EQ(converter.convert(100.0, "EUR", "USD"), 125.0);
}
```

`NiceMock<MockMailer>` ignores unexpected calls, `StrictMock<MockMailer>` fails on them.

## When doubles hurt

Mocks are powerful and easy to overuse. The two schools:

- **Classicist** (Detroit school, Kent Beck, Martin Fowler's "classical TDD"): use real objects wherever
  practical; double only what is slow, nondeterministic or external. Prefer **fakes** and **state
  verification**.
- **Mockist** (London school, "Growing Object-Oriented Software, Guided by Tests"): mock every
  collaborator, verify interactions, design roles and interfaces through the tests.

Common failure modes of heavy mocking: tests that restate the implementation line by line ("expect a
call to `foo`, then `bar`"), so every refactoring breaks them; and tests that pass while the real
components don't fit together. A balanced rule many teams use: **mock what you own at the boundaries of
your system** (your `Mailer` interface, not the SMTP library), use **fakes** for stateful collaborators,
and use **real objects** for everything else.

:::quiz
An in-memory `std::map`-based `UserRepository` used in tests instead of the real database layer is a:

- [ ] Dummy
- [ ] Stub
- [x] Fake
- [ ] Mock

It's a working, simplified implementation with real behavior (store, look up, delete), so it's a fake. A
stub would only return canned answers; a mock would verify expected calls.
:::

:::quiz
Which change makes `class Report { void print() { std::ofstream out("report.txt"); ... } };` testable
with dependency injection?

- [ ] Make `print` `virtual`.
- [x] Pass a `std::ostream&` to `print` (or to the constructor) and write to it.
- [ ] Write the file to `/tmp` during tests.
- [ ] Add `#ifdef TESTING` around the file name.

Taking a `std::ostream&` lets production pass a file and tests pass a `std::ostringstream`. The other
options either change nothing or work around the problem instead of removing it.
:::

## Exercises

:::exercise A fake key-value store {easy}
`SessionManager` keeps sessions in a `KeyValueStore`. In production that is a networked cache; for tests,
write a **fake**: `class InMemoryStore : public KeyValueStore` backed by a `std::map`, implementing
`get`, `put` and `erase` for real.

The program runs a scripted scenario against your fake.

**Input:** commands `login USER`, `check TOKEN`, `logout TOKEN` until the end of input.
**Output:** whatever `SessionManager` prints for each command (don't change `SessionManager`).

```cpp starter
#include <iostream>
#include <map>
#include <optional>
#include <string>

struct KeyValueStore {
    virtual ~KeyValueStore() = default;
    virtual std::optional<std::string> get(const std::string& key) const = 0;
    virtual void put(const std::string& key, const std::string& value) = 0;
    virtual bool erase(const std::string& key) = 0;
};

// ---- code under test (don't modify) ----
class SessionManager {
public:
    explicit SessionManager(KeyValueStore& store) : store_(store) {}
    void login(const std::string& user) {
        const std::string token = user + "-" + std::to_string(++counter_);
        store_.put(token, user);
        std::cout << "token " << token << '\n';
    }
    void check(const std::string& token) const {
        if (const auto user = store_.get(token)) std::cout << token << " is " << *user << '\n';
        else std::cout << token << " is invalid\n";
    }
    void logout(const std::string& token) {
        std::cout << (store_.erase(token) ? "logged out " : "no session ") << token << '\n';
    }

private:
    KeyValueStore& store_;
    int counter_ = 0;
};

// ---- your fake ----
class InMemoryStore : public KeyValueStore {
public:
    std::optional<std::string> get(const std::string&) const override { return std::nullopt; }
    void put(const std::string&, const std::string&) override {}
    bool erase(const std::string&) override { return false; }
};

int main() {
    InMemoryStore store;
    SessionManager sessions(store);
    std::string command, argument;
    while (std::cin >> command >> argument) {
        if (command == "login") sessions.login(argument);
        else if (command == "check") sessions.check(argument);
        else if (command == "logout") sessions.logout(argument);
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <optional>
#include <string>

struct KeyValueStore {
    virtual ~KeyValueStore() = default;
    virtual std::optional<std::string> get(const std::string& key) const = 0;
    virtual void put(const std::string& key, const std::string& value) = 0;
    virtual bool erase(const std::string& key) = 0;
};

// ---- code under test (don't modify) ----
class SessionManager {
public:
    explicit SessionManager(KeyValueStore& store) : store_(store) {}
    void login(const std::string& user) {
        const std::string token = user + "-" + std::to_string(++counter_);
        store_.put(token, user);
        std::cout << "token " << token << '\n';
    }
    void check(const std::string& token) const {
        if (const auto user = store_.get(token)) std::cout << token << " is " << *user << '\n';
        else std::cout << token << " is invalid\n";
    }
    void logout(const std::string& token) {
        std::cout << (store_.erase(token) ? "logged out " : "no session ") << token << '\n';
    }

private:
    KeyValueStore& store_;
    int counter_ = 0;
};

// ---- your fake ----
class InMemoryStore : public KeyValueStore {
public:
    std::optional<std::string> get(const std::string& key) const override {
        const auto it = data_.find(key);
        if (it == data_.end()) return std::nullopt;
        return it->second;
    }
    void put(const std::string& key, const std::string& value) override { data_[key] = value; }
    bool erase(const std::string& key) override { return data_.erase(key) > 0; }

private:
    std::map<std::string, std::string> data_;
};

int main() {
    InMemoryStore store;
    SessionManager sessions(store);
    std::string command, argument;
    while (std::cin >> command >> argument) {
        if (command == "login") sessions.login(argument);
        else if (command == "check") sessions.check(argument);
        else if (command == "logout") sessions.logout(argument);
    }
}
```

```hint
`std::map::erase(key)` returns the number of elements removed (0 or 1), which is exactly the `bool` that
`erase` must return.
```

```stdin
login ada
check ada-1
logout ada-1
check ada-1
```

```expected
token ada-1
ada-1 is ada
logged out ada-1
ada-1 is invalid
```

```stdin
login ada
login bob
check bob-2
logout ada-2
logout ada-1
```

```expected
token ada-1
token bob-2
bob-2 is bob
no session ada-2
logged out ada-1
```

```stdin
check x-1
logout x-1
```

```expected hidden
x-1 is invalid
no session x-1
```

```checks
must std::map :: Back the fake with a std::map.
```
:::

:::exercise Test with a spy {medium}
Write tests for `ReminderService` using a **spy** mailer. The specification:

- an invoice that is **unpaid** and whose due day is **before** today gets exactly one reminder, sent to
  its customer, with the text `invoice N is overdue` (`N` is the invoice number);
- paid invoices and invoices due today or later get no reminder;
- reminders go out in the order of the invoice list.

Implement `class SpyMailer : public Mailer` that records each `(to, text)` call, and write test functions
that check the recorded calls (`check_true(condition)` records a failure if the condition is false). The
program runs your tests against the correct service and three mutants.

**Input:** the implementation number: `0` is correct, `1` to `3` are mutants.
**Output:** `implementation N: PASS` or `implementation N: FAIL`.

```cpp starter
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Mailer {
    virtual ~Mailer() = default;
    virtual void send(const std::string& to, const std::string& text) = 0;
};

struct Invoice {
    int number;
    std::string customer;
    int due_day;
    bool paid;
};

// ---- code under test (don't modify) ----
int mutant = 0;

class ReminderService {
public:
    explicit ReminderService(Mailer& mailer) : mailer_(mailer) {}
    void run(const std::vector<Invoice>& invoices, int today) {
        for (const Invoice& inv : invoices) {
            const bool overdue = mutant == 1 ? inv.due_day <= today : inv.due_day < today;
            const bool unpaid = mutant == 2 ? true : !inv.paid;
            if (overdue && unpaid) {
                const std::string text = "invoice " + std::to_string(inv.number) + " is overdue";
                mailer_.send(mutant == 3 ? "billing" : inv.customer, text);
            }
        }
    }

private:
    Mailer& mailer_;
};

// ---- check helper ----
int failures = 0;
void check_true(bool condition) {
    if (!condition) ++failures;
}

// ---- your spy and tests ----

void run_tests() {
}

int main() {
    std::cin >> mutant;
    run_tests();
    std::cout << "implementation " << mutant << ": " << (failures == 0 ? "PASS" : "FAIL") << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Mailer {
    virtual ~Mailer() = default;
    virtual void send(const std::string& to, const std::string& text) = 0;
};

struct Invoice {
    int number;
    std::string customer;
    int due_day;
    bool paid;
};

// ---- code under test (don't modify) ----
int mutant = 0;

class ReminderService {
public:
    explicit ReminderService(Mailer& mailer) : mailer_(mailer) {}
    void run(const std::vector<Invoice>& invoices, int today) {
        for (const Invoice& inv : invoices) {
            const bool overdue = mutant == 1 ? inv.due_day <= today : inv.due_day < today;
            const bool unpaid = mutant == 2 ? true : !inv.paid;
            if (overdue && unpaid) {
                const std::string text = "invoice " + std::to_string(inv.number) + " is overdue";
                mailer_.send(mutant == 3 ? "billing" : inv.customer, text);
            }
        }
    }

private:
    Mailer& mailer_;
};

// ---- check helper ----
int failures = 0;
void check_true(bool condition) {
    if (!condition) ++failures;
}

// ---- your spy and tests ----
class SpyMailer : public Mailer {
public:
    void send(const std::string& to, const std::string& text) override { calls.emplace_back(to, text); }
    std::vector<std::pair<std::string, std::string>> calls;
};

using Calls = std::vector<std::pair<std::string, std::string>>;

void overdue_unpaid_invoice_gets_one_reminder() {
    SpyMailer spy;
    ReminderService service(spy);
    service.run({{7, "ada", 3, false}}, 5);
    check_true(spy.calls == Calls{{"ada", "invoice 7 is overdue"}});
}

void paid_invoice_gets_no_reminder() {
    SpyMailer spy;
    ReminderService service(spy);
    service.run({{8, "bob", 1, true}}, 5);
    check_true(spy.calls.empty());
}

void invoice_due_today_gets_no_reminder() {
    SpyMailer spy;
    ReminderService service(spy);
    service.run({{9, "cy", 5, false}}, 5);
    check_true(spy.calls.empty());
}

void reminders_follow_invoice_order() {
    SpyMailer spy;
    ReminderService service(spy);
    service.run({{1, "dee", 2, false}, {2, "eve", 9, false}, {3, "fay", 1, false}}, 5);
    check_true(spy.calls == Calls{{"dee", "invoice 1 is overdue"}, {"fay", "invoice 3 is overdue"}});
}

void run_tests() {
    overdue_unpaid_invoice_gets_one_reminder();
    paid_invoice_gets_no_reminder();
    invoice_due_today_gets_no_reminder();
    reminders_follow_invoice_order();
}

int main() {
    std::cin >> mutant;
    run_tests();
    std::cout << "implementation " << mutant << ": " << (failures == 0 ? "PASS" : "FAIL") << '\n';
}
```

```hint
The spy just stores every call: `std::vector<std::pair<std::string, std::string>> calls;` and
`calls.emplace_back(to, text);` in `send`. Comparing `spy.calls` with an expected vector checks
recipients, texts, count and order in one go.
```

```hint
Each sentence of the spec is a test: one overdue unpaid invoice, one paid one, one due **today** (the
boundary), and a list that checks the order.
```

```stdin
0
```

```expected
implementation 0: PASS
```

```stdin
1
```

```expected
implementation 1: FAIL
```

```stdin
2
```

```expected hidden
implementation 2: FAIL
```

```stdin
3
```

```expected hidden
implementation 3: FAIL
```

```checks
must class\s+SpyMailer\s*:\s*public\s+Mailer :: Write class SpyMailer : public Mailer.
must \boverride\b :: Override Mailer::send in the spy.
```
:::

:::exercise A scripted random generator {medium}
`shuffle_deck` is a template that takes its random number generator as a **template seam**, so a test can
pass a scripted generator instead of `std::mt19937`. It performs a Fisher-Yates shuffle:
for `i` from `n - 1` down to `1`, it swaps card `i` with card `rng() % (i + 1)`.

Write `struct ScriptedRng` with an `unsigned operator()()` that returns the scripted values in order,
starting again from the first one when it runs out. Then the shuffle is completely predictable.

**Input:** `n` (the deck is `1 2 ... n`), then the scripted values until the end of input (at least one).
**Output:** the shuffled deck, space-separated, and on the next line `calls: C`, the number of times
the generator was called.

```cpp starter
#include <iostream>
#include <numeric>
#include <utility>
#include <vector>

// ---- code under test (don't modify) ----
template <class Rng>
std::vector<int> shuffle_deck(int n, Rng& rng) {
    std::vector<int> deck(static_cast<std::size_t>(n));
    std::iota(deck.begin(), deck.end(), 1);
    for (std::size_t i = deck.size(); i-- > 1;) {
        const std::size_t j = rng() % (i + 1);
        std::swap(deck[i], deck[j]);
    }
    return deck;
}

// ---- your generator ----
struct ScriptedRng {
    unsigned operator()() { return 0; }
};

int main() {
    int n = 0;
    std::cin >> n;
    ScriptedRng rng;
    const std::vector<int> deck = shuffle_deck(n, rng);
    for (std::size_t i = 0; i < deck.size(); ++i) std::cout << (i ? " " : "") << deck[i];
    std::cout << "\ncalls: 0\n";
}
```

```cpp solution
#include <iostream>
#include <numeric>
#include <utility>
#include <vector>

// ---- code under test (don't modify) ----
template <class Rng>
std::vector<int> shuffle_deck(int n, Rng& rng) {
    std::vector<int> deck(static_cast<std::size_t>(n));
    std::iota(deck.begin(), deck.end(), 1);
    for (std::size_t i = deck.size(); i-- > 1;) {
        const std::size_t j = rng() % (i + 1);
        std::swap(deck[i], deck[j]);
    }
    return deck;
}

// ---- your generator ----
struct ScriptedRng {
    std::vector<unsigned> script;
    std::size_t next = 0;
    int calls = 0;

    unsigned operator()() {
        ++calls;
        const unsigned value = script[next];
        next = (next + 1) % script.size();
        return value;
    }
};

int main() {
    int n = 0;
    std::cin >> n;
    ScriptedRng rng;
    unsigned value = 0;
    while (std::cin >> value) rng.script.push_back(value);
    const std::vector<int> deck = shuffle_deck(n, rng);
    for (std::size_t i = 0; i < deck.size(); ++i) std::cout << (i ? " " : "") << deck[i];
    std::cout << "\ncalls: " << rng.calls << '\n';
}
```

```hint
The generator needs state: the script, the position of the next value, and a call counter. `shuffle_deck`
takes it by reference, so the state survives between calls.
```

```stdin
4
0
```

```expected
2 3 4 1
calls: 3
```

```stdin
5
3 1
```

```expected
3 5 1 2 4
calls: 4
```

```stdin
1
7
```

```expected hidden
1
calls: 0
```

```stdin
6
100 5 2
```

```expected hidden
6 4 2 3 1 5
calls: 5
```

```checks
must struct\s+ScriptedRng :: Write struct ScriptedRng.
must operator\s*\(\s*\)\s*\(\s*\) :: Give it an operator()().
```
:::
