---
title: Moved-From States and Ref-Qualified Members
summary: What "valid but unspecified" really promises, the moved-from state of each standard type, designing your own move contract and surviving self-move, and member functions overloaded on the value category of *this.
---

## "Valid but unspecified"

After `auto b = std::move(a);`, what is `a`? For standard library types the answer is the famous phrase
**valid but unspecified state**:

- *valid*: all the class invariants hold, so the destructor works and so does any operation **without
  preconditions**: assigning a new value, `clear()`, `size()`, `empty()`, `swap`.
- *unspecified*: you don't know the value. Operations **with** preconditions (`front()` requires
  non-empty, `*it` requires dereferenceable) are off limits until you check or reset the object.

So this is correct code:

```cpp
std::string s = "some text";
std::string t = std::move(s);
s.clear();          // fine: no precondition. Now s has a known value: ""
s += "reused";      // fine
```

and this is a bug even though it "works" on your machine:

```cpp
std::vector<int> v = {1, 2, 3};
auto w = std::move(v);
std::cout << v[0];  // precondition violated if v is empty: undefined behavior
```

Several standard types go further and **specify** their moved-from state. Knowing which ones is part of
being fluent:

| Type | After being moved from |
| --- | --- |
| `std::unique_ptr`, `std::shared_ptr`, `std::weak_ptr` | guaranteed **null / empty** |
| `std::vector`, `std::deque`, ... (move **construction**) | guaranteed **empty** in practice (the constant-time requirement leaves no other option) |
| `std::string` | unspecified: often empty, but a short string may be copied and left intact |
| `std::optional<T>` | **still engaged**, holding a moved-from `T` (`has_value()` stays true!) |
| `std::thread`, `std::jthread` | not joinable |
| `std::function` | unspecified |
| `int`, raw pointers, any trivially copyable type | **unchanged**: moving is copying |

The `std::optional` row surprises many people: moving from an optional moves from its contents, it
doesn't reset it. The last row is why a hand-written class with a raw pointer member needs its own move
operations: the defaulted move would copy the pointer and leave both objects owning it.

## Designing your own move contract

When you write move operations, pick a moved-from state on purpose and document it. Two common choices:

1. **A specified empty state**, the same as default construction. Easiest to reason about; most handle
   classes (files, sockets, buffers) do this. Use `std::exchange(other.member, emptyValue)`.
2. **Valid but unspecified**, like the standard library, when emptying the source would cost something.

Either way, the moved-from object must still satisfy the class invariants. That is a real design
constraint. If your class promises "never empty" (a `NonEmptyList`, a `Matrix` whose dimensions are
always positive), a cheap move must leave *something* behind; the usual options are to make the moved-from
state a documented exception to the invariant (assign-or-destroy only), or to give up cheap moves.

A defaulted move that moves some members and copies others (ints and pointers are "moved" by copying)
can silently break invariants that relate members to each other:

```cpp
class Inbox {
    std::vector<std::string> msgs_;
    int unread_ = 0;            // invariant: 0 <= unread_ <= msgs_.size()
    // implicitly-generated move: msgs_ is emptied, unread_ is COPIED.
    // The moved-from Inbox now claims unread messages it doesn't have.
};
```

### Self-move

`x = std::move(x)` rarely appears literally, but it does appear through aliases: `v[i] = std::move(v[j])`
with `i == j`, or a generic algorithm that swaps an element with itself. The standard library's rule for
its own types is that self-move-assignment leaves the object valid but unspecified, so it doesn't crash.
Your types should meet at least that bar. The two usual implementations are both fine:

```cpp
Inbox& operator=(Inbox&& other) noexcept {
    if (this != &other) {                         // explicit check
        msgs_ = std::move(other.msgs_);
        unread_ = std::exchange(other.unread_, 0);
        other.msgs_.clear();
    }
    return *this;
}

Inbox& operator=(Inbox other) noexcept {          // move-and-swap: by-value parameter
    swap(*this, other);                           // self-move just swaps with a moved-out copy
    return *this;
}
```

## Ref-qualified member functions

Lesson 1 showed overloads chosen by the category of an **argument**. A member function can also be
overloaded on the category of the object it is called on, the **implicit object** `*this`, with a
**ref-qualifier** after the parameter list:

```cpp run
#include <iostream>
#include <utility>

struct Probe {
    void who() &       { std::cout << "called on an lvalue\n"; }
    void who() const&  { std::cout << "called on a const lvalue\n"; }
    void who() &&      { std::cout << "called on an rvalue\n"; }
};

int main() {
    Probe p;
    const Probe cp;
    p.who();
    cp.who();
    Probe{}.who();
    std::move(p).who();
}
```

```output
called on an lvalue
called on a const lvalue
called on an rvalue
called on an rvalue
```

Without a ref-qualifier a member function can be called on lvalues and rvalues alike (that's how
`Probe{}.who()` works for ordinary members). Once you add one, every overload with the same name and
parameter list must have one too:

```cpp compile-error
struct Bad {
    void f() &;
    void f();       // error: 'void Bad::f()' cannot be overloaded with 'void Bad::f() &'
};
int main() {}
```

### Use 1: getters that are safe on temporaries

The getter `const std::string& name() const` causes the dangling bugs of lesson 3 when called on a
temporary. Overloading on the object's category fixes it: lvalues get a cheap reference, rvalues get the
value **moved out**:

```cpp run
#include <iostream>
#include <string>
#include <utility>

class Person {
    std::string name_;
public:
    explicit Person(std::string n) : name_(std::move(n)) {}
    const std::string& name() const& { return name_; }      // lvalue: no copy
    std::string name() && { return std::move(name_); }      // rvalue: steal, return by value
};

Person load() { return Person("Grace Hopper"); }

int main() {
    Person p("Ada Lovelace");
    const std::string& a = p.name();     // reference into p: fine, p outlives a
    const std::string& b = load().name();// a prvalue string bound to b: lifetime extended, no dangling
    std::string c = load().name();       // moved out of the temporary, never copied
    std::cout << a << " / " << b << " / " << c << '\n';
}
```

```output
Ada Lovelace / Grace Hopper / Grace Hopper
```

Note the `&&` overload returns `std::string` **by value**. The standard library's `std::optional::value()
&&` returns `T&&` instead, which avoids one move but reintroduces dangling for
`const auto& v = make_optional().value();`. Returning by value is the safer default for your own
classes.

### Use 2: fluent builders that move

A builder used as a temporary chain, `Builder().a(1).b(2).build()`, should move its accumulated state into
the result. With `&&` overloads that return `Builder&&`, the whole chain stays an rvalue and `build() &&`
can steal; with `&` overloads an lvalue builder can still be reused (and `build() const&` copies):

```cpp
class QueryBuilder {
    std::string table_;
    std::vector<std::string> where_;
public:
    QueryBuilder& where(std::string c) &   { where_.push_back(std::move(c)); return *this; }
    QueryBuilder&& where(std::string c) && { where_.push_back(std::move(c)); return std::move(*this); }
    Query build() const& { return Query{table_, where_}; }                         // copies
    Query build() &&     { return Query{std::move(table_), std::move(where_)}; }   // moves
};
```

### Use 3: forbidding assignment to temporaries

Built-in types reject `f() = 3` when `f` returns `int`, but class types accept `make() = x` (it calls
`operator=` on the temporary, which is almost always a bug). Declaring the assignment operators with `&`
restores the built-in behavior:

```cpp compile-error
#include <string>

struct Name {
    std::string s;
    Name& operator=(const Name&) & = default;   // only on lvalues
};
Name make() { return Name{"x"}; }

int main() {
    Name n;
    n = make();         // fine
    make() = n;         // error: passing 'Name' as 'this' argument discards qualifiers
}
```

## C++23: deducing `this`

Writing `&`, `const&`, `&&` (and sometimes `const&&`) versions of the same getter is repetitive. C++23's
**explicit object parameter** ("deducing this") lets one template see the object's type and category,
like a forwarding reference:

```cpp
// C++23
class Person {
    std::string name_;
public:
    template <typename Self>
    auto&& name(this Self&& self) { return std::forward<Self>(self).name_; }
};
```

`Self` is deduced as `Person&`, `const Person&` or `Person`, and `std::forward<Self>(self).name_` has the
matching category (lesson 1's member access rule). It also enables recursive lambdas and CRTP without the
template parameter. GCC 14 supports it with `-std=c++23`; in this course's C++20 code, keep writing the
overloads.

:::quiz
`std::optional<std::string> a = "hello"; auto b = std::move(a);` What is `a.has_value()` now?

- [ ] `false`: moving an optional empties it
- [x] `true`: `a` still holds a (moved-from) string
- [ ] unspecified
- [ ] undefined behavior to call it

Moving an `std::optional` move-constructs the contained value and leaves the source **engaged**. Its
string is in a valid but unspecified state. If you want it empty, call `a.reset()`. This is different
from `std::unique_ptr`, which is guaranteed null after a move.
:::

:::quiz
Which overload runs for `make().size()` given these declarations, where `make()` returns `Box` by value?

```cpp
struct Box {
    int size() const& { return 1; }
    int size() &&     { return 2; }
};
```

- [ ] `const&`, because `size` doesn't modify the box
- [x] `&&`, because `make()` is an rvalue
- [ ] ambiguous
- [ ] neither: it doesn't compile because `size() &&` isn't const

The implicit object argument `make()` is a non-const rvalue. `&&` binds it directly, and that beats binding
it to `const&` (the same ranking as for ordinary reference parameters). If only the `const&` overload
existed, it would be chosen.
:::

:::exercise Getters that respect the object {easy}
`Document` holds its text as a `Tracked` (which counts copies and moves). Replace its single getter with
two ref-qualified overloads:

- `const Tracked& text() const&` returns a reference (no copy) for lvalue documents;
- `Tracked text() &&` moves the text out for rvalue documents.

`main` (given) runs commands and prints the counts after each:

| Command | Code |
| --- | --- |
| `look` | `const Tracked& t = doc.text();` |
| `temp` | `Tracked t = make_doc("tmp").text();` |
| `take` | `Tracked t = std::move(doc).text();` and then `doc` is reset to `make_doc("fresh")` |

**Output:** `COMMAND VALUE copies=C moves=M` per line (counts reset before each command).

```cpp starter
#include <iostream>
#include <string>
#include <utility>

struct Tracked {
    std::string v;
    static inline int copies = 0, moves = 0;
    explicit Tracked(std::string s) : v(std::move(s)) {}
    Tracked(const Tracked& o) : v(o.v) { ++copies; }
    Tracked(Tracked&& o) noexcept : v(std::move(o.v)) { ++moves; }
    Tracked& operator=(const Tracked& o) { v = o.v; ++copies; return *this; }
    Tracked& operator=(Tracked&& o) noexcept { v = std::move(o.v); ++moves; return *this; }
};

class Document {
    Tracked text_;
public:
    explicit Document(std::string s) : text_(std::move(s)) {}
    Tracked text() const { return text_; }
};

Document make_doc(const std::string& s) { return Document(s); }

int main() {
    Document doc = make_doc("draft");
    std::string cmd;
    while (std::cin >> cmd) {
        Tracked::copies = Tracked::moves = 0;
        std::string value;
        if (cmd == "look") {
            const Tracked& t = doc.text();
            value = t.v;
        } else if (cmd == "temp") {
            Tracked t = make_doc("tmp").text();
            value = t.v;
        } else if (cmd == "take") {
            Tracked t = std::move(doc).text();
            value = t.v;
        }
        std::cout << cmd << ' ' << value << " copies=" << Tracked::copies << " moves=" << Tracked::moves << '\n';
        if (cmd == "take") doc = make_doc("fresh");
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>

struct Tracked {
    std::string v;
    static inline int copies = 0, moves = 0;
    explicit Tracked(std::string s) : v(std::move(s)) {}
    Tracked(const Tracked& o) : v(o.v) { ++copies; }
    Tracked(Tracked&& o) noexcept : v(std::move(o.v)) { ++moves; }
    Tracked& operator=(const Tracked& o) { v = o.v; ++copies; return *this; }
    Tracked& operator=(Tracked&& o) noexcept { v = std::move(o.v); ++moves; return *this; }
};

class Document {
    Tracked text_;
public:
    explicit Document(std::string s) : text_(std::move(s)) {}
    const Tracked& text() const& { return text_; }
    Tracked text() && { return std::move(text_); }
};

Document make_doc(const std::string& s) { return Document(s); }

int main() {
    Document doc = make_doc("draft");
    std::string cmd;
    while (std::cin >> cmd) {
        Tracked::copies = Tracked::moves = 0;
        std::string value;
        if (cmd == "look") {
            const Tracked& t = doc.text();
            value = t.v;
        } else if (cmd == "temp") {
            Tracked t = make_doc("tmp").text();
            value = t.v;
        } else if (cmd == "take") {
            Tracked t = std::move(doc).text();
            value = t.v;
        }
        std::cout << cmd << ' ' << value << " copies=" << Tracked::copies << " moves=" << Tracked::moves << '\n';
        if (cmd == "take") doc = make_doc("fresh");
    }
}
```

```hint
The ref-qualifier goes after the parameter list (and after `const`): `const Tracked& text() const& {...}`
and `Tracked text() && {...}`.
```

```hint
Inside the `&&` overload, `text_` is still an lvalue expression. Return `std::move(text_)`.
```

```stdin
look
temp
```

```expected
look draft copies=0 moves=0
temp tmp copies=0 moves=1
```

```stdin
take
look
take
look
```

```expected hidden
take draft copies=0 moves=1
look fresh copies=0 moves=0
take fresh copies=0 moves=1
look fresh copies=0 moves=0
```

```checks
must text\s*\(\s*\)\s*const\s*& :: Add a const& overload of text().
must text\s*\(\s*\)\s*&& :: Add an && overload of text().
```
:::

:::exercise Fluent builder {medium}
`RequestBuilder` collects a method, headers and a body (a `Tracked`, which counts copies), and `build()`
produces a `Request`. Make temporary chains free of copies while keeping lvalue builders reusable:

- `header(k, v)` and `body(t)`: a `&` overload returning `RequestBuilder&` and a `&&` overload returning
  `RequestBuilder&&`;
- `build() const&` copies the state into the `Request`; `build() &&` moves it.

`main` (given) runs scenarios and prints `METHOD BODY headers=N copies=C` for each built request (counts
reset before each scenario):

| Scenario | Code |
| --- | --- |
| `temp M B` | `RequestBuilder(M).body(Tracked(B)).header("a", "1").build()` |
| `reuse M B` | an lvalue builder `b`: `b.body(Tracked(B));` then `b.build()`, then `b.header("x", "2").build()` (two requests, printed after both are built) |
| `final M B` | an lvalue builder `b`: `b.header("k", "v").body(Tracked(B));` then `std::move(b).build()` |

```cpp starter
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Tracked {
    std::string v;
    static inline int copies = 0;
    explicit Tracked(std::string s) : v(std::move(s)) {}
    Tracked(const Tracked& o) : v(o.v) { ++copies; }
    Tracked(Tracked&& o) noexcept : v(std::move(o.v)) {}
    Tracked& operator=(const Tracked& o) { v = o.v; ++copies; return *this; }
    Tracked& operator=(Tracked&& o) noexcept { v = std::move(o.v); return *this; }
};

struct Request {
    std::string method;
    std::vector<std::pair<std::string, std::string>> headers;
    Tracked body;
};

class RequestBuilder {
    std::string method_;
    std::vector<std::pair<std::string, std::string>> headers_;
    Tracked body_{""};
public:
    explicit RequestBuilder(std::string m) : method_(std::move(m)) {}
    RequestBuilder& header(std::string k, std::string v) {
        headers_.emplace_back(std::move(k), std::move(v));
        return *this;
    }
    RequestBuilder& body(Tracked t) {
        body_ = std::move(t);
        return *this;
    }
    Request build() const { return Request{method_, headers_, body_}; }
};

void print(const Request& r) {
    std::cout << r.method << ' ' << r.body.v << " headers=" << r.headers.size()
              << " copies=" << Tracked::copies << '\n';
}

int main() {
    std::string scenario, m, b;
    while (std::cin >> scenario >> m >> b) {
        Tracked::copies = 0;
        if (scenario == "temp") {
            Request r = RequestBuilder(m).body(Tracked(b)).header("a", "1").build();
            print(r);
        } else if (scenario == "reuse") {
            RequestBuilder builder(m);
            builder.body(Tracked(b));
            Request r1 = builder.build();
            Request r2 = builder.header("x", "2").build();
            print(r1);
            print(r2);
        } else if (scenario == "final") {
            RequestBuilder builder(m);
            builder.header("k", "v").body(Tracked(b));
            Request r = std::move(builder).build();
            print(r);
        }
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Tracked {
    std::string v;
    static inline int copies = 0;
    explicit Tracked(std::string s) : v(std::move(s)) {}
    Tracked(const Tracked& o) : v(o.v) { ++copies; }
    Tracked(Tracked&& o) noexcept : v(std::move(o.v)) {}
    Tracked& operator=(const Tracked& o) { v = o.v; ++copies; return *this; }
    Tracked& operator=(Tracked&& o) noexcept { v = std::move(o.v); return *this; }
};

struct Request {
    std::string method;
    std::vector<std::pair<std::string, std::string>> headers;
    Tracked body;
};

class RequestBuilder {
    std::string method_;
    std::vector<std::pair<std::string, std::string>> headers_;
    Tracked body_{""};
public:
    explicit RequestBuilder(std::string m) : method_(std::move(m)) {}

    RequestBuilder& header(std::string k, std::string v) & {
        headers_.emplace_back(std::move(k), std::move(v));
        return *this;
    }
    RequestBuilder&& header(std::string k, std::string v) && {
        headers_.emplace_back(std::move(k), std::move(v));
        return std::move(*this);
    }
    RequestBuilder& body(Tracked t) & {
        body_ = std::move(t);
        return *this;
    }
    RequestBuilder&& body(Tracked t) && {
        body_ = std::move(t);
        return std::move(*this);
    }

    Request build() const& { return Request{method_, headers_, body_}; }
    Request build() && { return Request{std::move(method_), std::move(headers_), std::move(body_)}; }
};

void print(const Request& r) {
    std::cout << r.method << ' ' << r.body.v << " headers=" << r.headers.size()
              << " copies=" << Tracked::copies << '\n';
}

int main() {
    std::string scenario, m, b;
    while (std::cin >> scenario >> m >> b) {
        Tracked::copies = 0;
        if (scenario == "temp") {
            Request r = RequestBuilder(m).body(Tracked(b)).header("a", "1").build();
            print(r);
        } else if (scenario == "reuse") {
            RequestBuilder builder(m);
            builder.body(Tracked(b));
            Request r1 = builder.build();
            Request r2 = builder.header("x", "2").build();
            print(r1);
            print(r2);
        } else if (scenario == "final") {
            RequestBuilder builder(m);
            builder.header("k", "v").body(Tracked(b));
            Request r = std::move(builder).build();
            print(r);
        }
    }
}
```

```hint
The `&&` overloads end with `return std::move(*this);`: `*this` is always an lvalue, so cast it to keep
the chain an rvalue all the way to `build()`.
```

```hint
In `reuse`, both requests are printed after both builds, so both lines show the same total count: two
copies of the body, one per `build() const&`.
```

```stdin
temp GET hello
final PUT data
```

```expected
GET hello headers=1 copies=0
PUT data headers=1 copies=0
```

```stdin
reuse POST form
temp DELETE x
```

```expected hidden
POST form headers=0 copies=2
POST form headers=1 copies=2
DELETE x headers=1 copies=0
```

```stdin
final A b
reuse C d
final E f
```

```expected hidden
A b headers=1 copies=0
C d headers=0 copies=2
C d headers=1 copies=2
E f headers=1 copies=0
```

```checks
must build\s*\(\s*\)\s*&& :: Add a build() && overload that moves.
must return\s+std::move\s*\(\s*\*\s*this\s*\) :: The && overloads should return std::move(*this).
```
:::

:::exercise A move contract for Inbox {medium}
`Inbox` stores messages and an unread counter with the invariant `0 <= unread <= number of messages`. Its
implicitly generated move operations break the invariant (the counter is copied, not reset) and its
move assignment empties the inbox on self-move.

Write the move constructor and move assignment so that:

- the moved-from inbox is **empty**, with `0` unread (a specified state);
- self-move-assignment leaves the inbox unchanged;
- both are `noexcept`. Keep the class copyable (default the copy operations).

`main` (given) keeps three inboxes `A`, `B`, `C` and runs commands: `recv X TEXT` (add an unread message to
X), `read X` (mark all as read), `move X Y` (`box[Y] = std::move(box[X])`), `steal X` (construct a new
inbox from `std::move(box[X])` and print it as `stolen: ...`), and `show` (print all three inboxes).

```cpp starter
#include <iostream>
#include <string>
#include <utility>
#include <vector>

class Inbox {
    std::vector<std::string> msgs_;
    int unread_ = 0;
public:
    void receive(std::string m) { msgs_.push_back(std::move(m)); ++unread_; }
    void mark_read() { unread_ = 0; }
    std::size_t size() const { return msgs_.size(); }
    int unread() const { return unread_; }
    const std::string& last() const { return msgs_.back(); }
};

void print(const Inbox& in) {
    std::cout << in.size() << " msgs, " << in.unread() << " unread";
    if (in.size()) std::cout << ", last=" << in.last();
}

int main() {
    Inbox box[3];
    std::string cmd;
    while (std::cin >> cmd) {
        char x, y;
        if (cmd == "recv") {
            std::string text;
            std::cin >> x >> text;
            box[x - 'A'].receive(text);
        } else if (cmd == "read") {
            std::cin >> x;
            box[x - 'A'].mark_read();
        } else if (cmd == "move") {
            std::cin >> x >> y;
            box[y - 'A'] = std::move(box[x - 'A']);
        } else if (cmd == "steal") {
            std::cin >> x;
            Inbox stolen(std::move(box[x - 'A']));
            std::cout << "stolen: ";
            print(stolen);
            std::cout << '\n';
        } else if (cmd == "show") {
            for (int i = 0; i < 3; ++i) {
                std::cout << char('A' + i) << ": ";
                print(box[i]);
                std::cout << '\n';
            }
        }
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

class Inbox {
    std::vector<std::string> msgs_;
    int unread_ = 0;
public:
    Inbox() = default;
    Inbox(const Inbox&) = default;
    Inbox& operator=(const Inbox&) = default;

    Inbox(Inbox&& other) noexcept
        : msgs_(std::move(other.msgs_)), unread_(std::exchange(other.unread_, 0)) {
        other.msgs_.clear();   // vector's moved-from state is empty in practice; make it a promise
    }
    Inbox& operator=(Inbox&& other) noexcept {
        if (this != &other) {
            msgs_ = std::move(other.msgs_);
            unread_ = std::exchange(other.unread_, 0);
            other.msgs_.clear();
        }
        return *this;
    }

    void receive(std::string m) { msgs_.push_back(std::move(m)); ++unread_; }
    void mark_read() { unread_ = 0; }
    std::size_t size() const { return msgs_.size(); }
    int unread() const { return unread_; }
    const std::string& last() const { return msgs_.back(); }
};

void print(const Inbox& in) {
    std::cout << in.size() << " msgs, " << in.unread() << " unread";
    if (in.size()) std::cout << ", last=" << in.last();
}

int main() {
    Inbox box[3];
    std::string cmd;
    while (std::cin >> cmd) {
        char x, y;
        if (cmd == "recv") {
            std::string text;
            std::cin >> x >> text;
            box[x - 'A'].receive(text);
        } else if (cmd == "read") {
            std::cin >> x;
            box[x - 'A'].mark_read();
        } else if (cmd == "move") {
            std::cin >> x >> y;
            box[y - 'A'] = std::move(box[x - 'A']);
        } else if (cmd == "steal") {
            std::cin >> x;
            Inbox stolen(std::move(box[x - 'A']));
            std::cout << "stolen: ";
            print(stolen);
            std::cout << '\n';
        } else if (cmd == "show") {
            for (int i = 0; i < 3; ++i) {
                std::cout << char('A' + i) << ": ";
                print(box[i]);
                std::cout << '\n';
            }
        }
    }
}
```

```hint
`std::exchange(other.unread_, 0)` reads the old counter and resets the source in one step.
```

```hint
Self-move: `box[Y] = std::move(box[X])` with `X == Y` calls your move assignment with `&other == this`.
Moving a vector into itself is allowed to leave it empty, so test for it and do nothing.
```

```hint
Declaring a move constructor suppresses the implicit copy operations. Bring them back with `= default`.
```

```stdin
recv A hi
recv A there
move A B
show
```

```expected
A: 0 msgs, 0 unread
B: 2 msgs, 2 unread, last=there
C: 0 msgs, 0 unread
```

```stdin
recv B x
recv B y
read B
recv B z
move B B
show
steal B
show
```

```expected hidden
A: 0 msgs, 0 unread
B: 3 msgs, 1 unread, last=z
C: 0 msgs, 0 unread
stolen: 3 msgs, 1 unread, last=z
A: 0 msgs, 0 unread
B: 0 msgs, 0 unread
C: 0 msgs, 0 unread
```

```stdin
recv A one
recv C two
recv C three
move C A
move A A
recv C four
show
```

```expected hidden
A: 2 msgs, 2 unread, last=three
B: 0 msgs, 0 unread
C: 1 msgs, 1 unread, last=four
```

```checks
must Inbox\s*\(\s*Inbox\s*&&\s*\w+\s*\)\s*noexcept :: Write a noexcept move constructor.
must operator\s*=\s*\(\s*Inbox\s*&&\s*\w+\s*\)\s*noexcept :: Write a noexcept move assignment operator.
```
:::
