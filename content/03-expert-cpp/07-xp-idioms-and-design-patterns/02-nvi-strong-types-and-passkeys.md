---
title: NVI, Strong Types and Passkeys
summary: Three small idioms with big payoffs. The non-virtual interface keeps invariants in the base class, strong typedefs turn unit and argument-order bugs into compile errors, and the passkey idiom grants access to one function instead of a whole class.
---

## The non-virtual interface (NVI)

A public virtual function is two things at once: part of the class's **interface to callers** and a
**customization point for derived classes**. Those two audiences want different things. Callers want
the preconditions checked and the work logged no matter which derived class runs; derived classes
want to implement only the interesting part.

NVI separates them: the **public** function is non-virtual and does the fixed work; it calls a
**private** (or protected) virtual function that derived classes override. (Yes, a derived class can
override a private virtual function: access control limits who may *call* a function, not who may
override it.)

```cpp run
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

class Exporter {
public:
    virtual ~Exporter() = default;

    // The interface: non-virtual. Checks, logging and post-conditions live here, once.
    std::string export_rows(const std::vector<std::string>& rows) {
        if (rows.empty()) throw std::invalid_argument("nothing to export");
        ++calls_;
        std::string out = do_header() + do_rows(rows);
        if (out.empty()) throw std::logic_error("exporter produced no output");
        return out;
    }
    int calls() const { return calls_; }

private:
    // The customization points: private virtual functions.
    virtual std::string do_header() { return ""; }                         // optional, has a default
    virtual std::string do_rows(const std::vector<std::string>& rows) = 0;  // required

    int calls_ = 0;
};

class CsvExporter : public Exporter {
    std::string do_header() override { return "value\n"; }
    std::string do_rows(const std::vector<std::string>& rows) override {
        std::string s;
        for (const auto& r : rows) s += r + '\n';
        return s;
    }
};

class InlineExporter : public Exporter {
    std::string do_rows(const std::vector<std::string>& rows) override {
        std::string s;
        for (const auto& r : rows) s += (s.empty() ? "" : ", ") + r;
        return s + '\n';
    }
};

int main() {
    std::vector<std::unique_ptr<Exporter>> exporters;
    exporters.push_back(std::make_unique<CsvExporter>());
    exporters.push_back(std::make_unique<InlineExporter>());

    for (auto& e : exporters) {
        std::cout << e->export_rows({"a", "b"});
        try {
            e->export_rows({});
        } catch (const std::invalid_argument& ex) {
            std::cout << "rejected: " << ex.what() << '\n';
        }
        std::cout << "calls: " << e->calls() << '\n';
    }
}
```

```output
value
a
b
rejected: nothing to export
calls: 1
a, b
rejected: nothing to export
calls: 1
```

Benefits: the precondition check and the call counter can't be forgotten by a derived class, and the
base class can later add timing, locking or caching to `export_rows` without touching any derived
class. This is the **Template Method** pattern; most of the standard library's iostream and locale
machinery is built this way (`std::streambuf::sputc` calls the virtual `overflow`).

> **Note:** Destructors are the exception: a polymorphic base's destructor must be public and virtual
> (or protected and non-virtual if deletion through a base pointer is not allowed).

## Strong typedefs

`using Meters = double;` is only an alias: `Meters` and `Seconds` are the same type, so nothing stops
you from adding them or passing them in the wrong order:

```cpp
void set_timeout(double seconds, double retry_meters);   // which one is which?
set_timeout(distance, delay);                            // compiles, and is wrong
```

A **strong typedef** wraps the value in a distinct type with an `explicit` constructor, so mixing them
up becomes a compile error. A small template makes it cheap to declare many of them; a **tag** type
makes each instantiation distinct:

```cpp run
#include <compare>
#include <iostream>

template <typename T, typename Tag>
class Strong {
public:
    constexpr explicit Strong(T value) : value_(value) {}
    constexpr T get() const { return value_; }

    friend constexpr Strong operator+(Strong a, Strong b) { return Strong{a.value_ + b.value_}; }
    friend constexpr Strong operator-(Strong a, Strong b) { return Strong{a.value_ - b.value_}; }
    friend constexpr Strong operator*(Strong a, T k) { return Strong{a.value_ * k}; }
    friend constexpr auto operator<=>(Strong, Strong) = default;

private:
    T value_;
};

using Meters = Strong<double, struct MetersTag>;
using Seconds = Strong<double, struct SecondsTag>;
using MetersPerSecond = Strong<double, struct SpeedTag>;

// Only the combinations that make physical sense exist:
constexpr MetersPerSecond operator/(Meters d, Seconds t) { return MetersPerSecond{d.get() / t.get()}; }

constexpr Meters operator""_m(long double v) { return Meters{static_cast<double>(v)}; }
constexpr Seconds operator""_s(long double v) { return Seconds{static_cast<double>(v)}; }

int main() {
    Meters run = 400.0_m + 0.5_m * 2.0;
    Seconds time = 50.0_s;
    MetersPerSecond speed = run / time;
    std::cout << run.get() << " m in " << time.get() << " s = " << speed.get() << " m/s\n";
    std::cout << std::boolalpha << (run > 300.0_m) << '\n';
    static_assert(sizeof(Meters) == sizeof(double));   // zero overhead
}
```

```output
401 m in 50 s = 8.02 m/s
true
```

The mistakes are now rejected:

```cpp compile-error
template <typename T, typename Tag>
struct Strong {
    explicit Strong(T v) : value(v) {}
    T value;
    friend Strong operator+(Strong a, Strong b) { return Strong{a.value + b.value}; }
};
using Meters = Strong<double, struct MetersTag>;
using Seconds = Strong<double, struct SecondsTag>;

void wait(Seconds) {}

int main() {
    Meters d{5.0};
    wait(d);                   // error: could not convert 'd' from 'Strong<double, MetersTag>' to 'Strong<double, SecondsTag>'
    auto x = d + Seconds{1.0}; // error: no match for 'operator+'
    wait(3.0);                 // error: the constructor is explicit
}
```

Design notes:

- `struct MetersTag` declared inline in the template argument list is an incomplete type that exists
  only to make the type unique. It never needs a definition.
- **Hidden friends** (`friend` functions defined inside the class) are found only via ADL on `Strong`
  arguments. They don't pollute overload resolution for other types and don't allow implicit
  conversions on both sides.
- Give each strong type only the operations that make sense. An `Id` type probably needs `==` and
  hashing but certainly not `+`. Libraries such as `NamedType` or `type_safe` provide opt-in "skills"
  (mixins, usually via CRTP) for this.
- Strong types also make overload sets readable: `Rectangle(Width, Height)` can't be called with the
  arguments swapped.

## The passkey idiom

Sometimes one specific class should be allowed to call one specific member function. `friend` is too
coarse: it grants access to **all** private members. The passkey idiom grants access to exactly the
functions that take a key:

```cpp run
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include <vector>

class Registry;                                     // the only class allowed to create Sessions

class Session {
public:
    class Key {                                     // only Registry can construct a Key
        friend class Registry;
        Key() = default;
    };

    // Public, so std::make_unique can call it, but useless without a Key:
    Session(Key, std::string user) : user_(std::move(user)) {}
    const std::string& user() const { return user_; }

private:
    std::string user_;
};

class Registry {
public:
    Session& open(std::string user) {
        sessions_.push_back(std::make_unique<Session>(Session::Key{}, std::move(user)));
        return *sessions_.back();
    }
    std::size_t count() const { return sessions_.size(); }

private:
    std::vector<std::unique_ptr<Session>> sessions_;
};

int main() {
    Registry reg;
    reg.open("ana");
    Session& s = reg.open("ben");
    std::cout << s.user() << ' ' << reg.count() << '\n';
}
```

```output
ben 2
```

Anyone else trying to create a `Session` fails at compile time, because they can't produce a `Key`:

```cpp compile-error
#include <string>

class Registry;
class Session {
public:
    class Key {
        friend class Registry;
        Key() = default;
    };
    Session(Key, std::string) {}
};

int main() {
    Session s(Session::Key{}, "mallory");   // error: 'constexpr Session::Key::Key()' is private within this context
}
```

Why it beats a private constructor plus `friend class Registry`:

- `std::make_unique` and `std::vector::emplace_back` can call the constructor (it's public), which
  isn't possible with a private constructor: the friend is `Registry`, not `std::make_unique`.
- `Registry` gets access to **nothing else** in `Session`.

> **Pitfall:** Before C++20, a class whose only constructor was a private `Key() = default;` still
> counted as an **aggregate**, so `Session::Key{}` (aggregate initialization) compiled from anywhere and
> silently defeated the idiom. C++20 closed the loophole: a user-declared constructor makes a class a
> non-aggregate. If your code must also build as C++17, write `Key() {}` instead.

:::quiz
In the NVI idiom, why can a derived class override a `private` virtual function of its base?

- [ ] It can't; the function must be protected.
- [x] Access control restricts who can name/call a member, not who can override it.
- [ ] Because `override` grants friend access.
- [ ] Only if the derived class is declared a friend of the base.

Overriding is not an access. The derived class can't *call* `Base::do_rows`, but its own `do_rows`
still replaces it in the virtual table.
:::

:::quiz
With `using A = Strong<int, struct ATag>; using B = Strong<int, struct BTag>;` as in the lesson, which
lines compile? (select all that apply)

- [x] `A a{1}; A b = a + a;`
- [ ] `A a = 1;`
- [ ] `B b{2}; A a = b;`
- [x] `auto ok = A{1} < A{2};`

The constructor is `explicit`, so copy-initialization from `1` fails, and `A` and `B` are unrelated
types. Addition and comparison are defined for two values of the same strong type.
:::

:::exercise Speeds without mix-ups {easy}
Using the `Strong` template, define `Kilometers`, `Hours` and `KilometersPerHour`, and an
`operator/(Kilometers, Hours)` returning `KilometersPerHour`. Then compute the average speed of a trip
made of several legs.

**Input:** `n`, then `n` legs `km hours` (doubles, total hours > 0).
**Output:** `total K km in H h, average S km/h` using default `std::cout` formatting, where `K` and
`H` are the sums. Do the arithmetic with the strong types (`total_km = total_km + leg_km`, ...).

```cpp starter
#include <iostream>

template <typename T, typename Tag>
class Strong {
public:
    constexpr explicit Strong(T value) : value_(value) {}
    constexpr T get() const { return value_; }
    friend constexpr Strong operator+(Strong a, Strong b) { return Strong{a.value_ + b.value_}; }
private:
    T value_;
};

// TODO: Kilometers, Hours, KilometersPerHour and operator/

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <iostream>

template <typename T, typename Tag>
class Strong {
public:
    constexpr explicit Strong(T value) : value_(value) {}
    constexpr T get() const { return value_; }
    friend constexpr Strong operator+(Strong a, Strong b) { return Strong{a.value_ + b.value_}; }
private:
    T value_;
};

using Kilometers = Strong<double, struct KilometersTag>;
using Hours = Strong<double, struct HoursTag>;
using KilometersPerHour = Strong<double, struct KphTag>;

constexpr KilometersPerHour operator/(Kilometers d, Hours t) { return KilometersPerHour{d.get() / t.get()}; }

int main() {
    int n;
    std::cin >> n;
    Kilometers total_km{0.0};
    Hours total_h{0.0};
    for (int i = 0; i < n; ++i) {
        double km, h;
        std::cin >> km >> h;
        total_km = total_km + Kilometers{km};
        total_h = total_h + Hours{h};
    }
    KilometersPerHour avg = total_km / total_h;
    std::cout << "total " << total_km.get() << " km in " << total_h.get() << " h, average "
              << avg.get() << " km/h\n";
}
```

```hint
`using Kilometers = Strong<double, struct KilometersTag>;` declares the tag type right in the template
argument list.
```

```stdin
2
120 1.5
80 0.5
```

```expected
total 200 km in 2 h, average 100 km/h
```

```stdin
1
5 2
```

```expected
total 5 km in 2 h, average 2.5 km/h
```

```stdin
3
0 1
0 1
3 1
```

```expected hidden
total 3 km in 3 h, average 1 km/h
```

```checks
must Strong\s*<\s*double\s*,\s*struct :: Define the units with Strong<double, struct SomeTag>.
must operator/\s*\(\s*Kilometers :: Define operator/(Kilometers, Hours).
must KilometersPerHour :: Produce a KilometersPerHour.
```
:::

:::exercise Validated accounts with NVI {medium}
Write an `Account` base class using the **non-virtual interface** idiom:

- public non-virtual `bool withdraw(long long amount)`: if `amount <= 0` print
  `NAME: invalid amount` and return `false`; otherwise call the **private** virtual
  `bool do_withdraw(long long amount)`; print `NAME: withdrew AMOUNT, balance B` on success or
  `NAME: declined AMOUNT` on failure; return the result.
- public non-virtual `void deposit(long long amount)` that ignores non-positive amounts (prints
  `NAME: invalid amount`) and otherwise adds to the balance (no message).
- derived `Checking` allows the balance to go down to `-overdraft`; derived `Savings` doesn't allow a
  negative balance **and** allows at most 3 successful withdrawals in total.

**Input:** account definitions and operations until end of input:
`checking NAME OVERDRAFT`, `savings NAME`, `deposit NAME X`, `withdraw NAME X`.
**Output:** the messages described above.

```cpp starter
#include <iostream>
#include <map>
#include <memory>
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
#include <utility>

class Account {
public:
    explicit Account(std::string name) : name_(std::move(name)) {}
    virtual ~Account() = default;

    bool withdraw(long long amount) {
        if (amount <= 0) {
            std::cout << name_ << ": invalid amount\n";
            return false;
        }
        bool ok = do_withdraw(amount);
        if (ok) std::cout << name_ << ": withdrew " << amount << ", balance " << balance_ << '\n';
        else std::cout << name_ << ": declined " << amount << '\n';
        return ok;
    }
    void deposit(long long amount) {
        if (amount <= 0) {
            std::cout << name_ << ": invalid amount\n";
            return;
        }
        balance_ += amount;
    }

protected:
    long long balance_ = 0;

private:
    virtual bool do_withdraw(long long amount) = 0;
    std::string name_;
};

class Checking : public Account {
public:
    Checking(std::string name, long long overdraft) : Account(std::move(name)), overdraft_(overdraft) {}
private:
    bool do_withdraw(long long amount) override {
        if (balance_ - amount < -overdraft_) return false;
        balance_ -= amount;
        return true;
    }
    long long overdraft_;
};

class Savings : public Account {
public:
    using Account::Account;
private:
    bool do_withdraw(long long amount) override {
        if (withdrawals_ >= 3 || amount > balance_) return false;
        balance_ -= amount;
        ++withdrawals_;
        return true;
    }
    int withdrawals_ = 0;
};

int main() {
    std::map<std::string, std::unique_ptr<Account>> accounts;
    std::string cmd, name;
    while (std::cin >> cmd >> name) {
        if (cmd == "checking") {
            long long od;
            std::cin >> od;
            accounts[name] = std::make_unique<Checking>(name, od);
        } else if (cmd == "savings") {
            accounts[name] = std::make_unique<Savings>(name);
        } else {
            long long x;
            std::cin >> x;
            if (cmd == "deposit") accounts.at(name)->deposit(x);
            else accounts.at(name)->withdraw(x);
        }
    }
}
```

```hint
Make `balance_` a protected member of `Account` so the derived `do_withdraw` implementations can
update it, and keep the printing in the non-virtual `withdraw`, so it's identical for every account
type.
```

```hint
The `Savings` limit counts **successful** withdrawals only: increment the counter after the balance
check passes.
```

```stdin
checking c 100
savings s
deposit c 50
withdraw c 120
withdraw c 31
deposit s 100
withdraw s 0
withdraw s 150
withdraw s 10
```

```expected
c: withdrew 120, balance -70
c: declined 31
s: invalid amount
s: declined 150
s: withdrew 10, balance 90
```

```stdin
savings s
deposit s 100
withdraw s 10
withdraw s 10
withdraw s 10
withdraw s 10
deposit s -5
```

```expected hidden
s: withdrew 10, balance 90
s: withdrew 10, balance 80
s: withdrew 10, balance 70
s: declined 10
s: invalid amount
```

```stdin
checking z 0
withdraw z 1
deposit z 1
withdraw z 1
withdraw z -3
```

```expected hidden
z: declined 1
z: withdrew 1, balance 0
z: invalid amount
```

```checks
must virtual\s+bool\s+do_withdraw :: Declare the customization point virtual bool do_withdraw.
must private\s*:\s*[^}]*virtual\s+bool\s+do_withdraw :: The virtual do_withdraw must be private.
mustnot virtual\s+bool\s+withdraw :: The public withdraw must not be virtual.
```
:::

:::exercise Only the factory may mint {medium}
Use the **passkey idiom** so that `Token`s can only be created by `TokenFactory`, while still being
constructed with `std::make_unique`:

- `Token` has a nested class `Key` whose default constructor is private, with `friend class TokenFactory;`,
- `Token`'s public constructor takes `(Key, int id, std::string owner)`,
- `TokenFactory::mint(owner)` assigns ids `1, 2, 3, ...` and returns `std::unique_ptr<Token>`.

**Input:** owner names until end of input. **Output:** one line per token, `#ID OWNER`, then
`minted N`.

```cpp starter
#include <iostream>
#include <memory>
#include <string>
#include <vector>

class TokenFactory;

class Token {
public:
    Token(int id, std::string owner) : id_(id), owner_(std::move(owner)) {}   // TODO: require a Key
    int id() const { return id_; }
    const std::string& owner() const { return owner_; }
private:
    int id_;
    std::string owner_;
};

int main() {
    std::string owner;
    while (std::cin >> owner) {
    }
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include <vector>

class TokenFactory;

class Token {
public:
    class Key {
        friend class TokenFactory;
        Key() = default;
    };
    Token(Key, int id, std::string owner) : id_(id), owner_(std::move(owner)) {}
    int id() const { return id_; }
    const std::string& owner() const { return owner_; }
private:
    int id_;
    std::string owner_;
};

class TokenFactory {
public:
    std::unique_ptr<Token> mint(std::string owner) {
        ++minted_;
        return std::make_unique<Token>(Token::Key{}, minted_, std::move(owner));
    }
    int minted() const { return minted_; }
private:
    int minted_ = 0;
};

int main() {
    TokenFactory factory;
    std::vector<std::unique_ptr<Token>> tokens;
    std::string owner;
    while (std::cin >> owner) tokens.push_back(factory.mint(owner));
    for (const auto& t : tokens) std::cout << '#' << t->id() << ' ' << t->owner() << '\n';
    std::cout << "minted " << factory.minted() << '\n';
}
```

```hint
`class Key { friend class TokenFactory; Key() = default; };` inside `Token`. Only `TokenFactory` can
write `Token::Key{}`, but anyone (including `std::make_unique`) can *pass along* a key it was given.
```

```stdin
ana ben ana
```

```expected
#1 ana
#2 ben
#3 ana
minted 3
```

```stdin
```

```expected
minted 0
```

```stdin
solo
```

```expected hidden
#1 solo
minted 1
```

```checks
must class\s+Key :: Define the nested passkey class Key.
must friend\s+class\s+TokenFactory :: Make TokenFactory the only friend of Key.
must make_unique\s*<\s*Token\s*>\s*\(\s*Token::Key :: Construct tokens with std::make_unique<Token>(Token::Key{}, ...).
```
:::
