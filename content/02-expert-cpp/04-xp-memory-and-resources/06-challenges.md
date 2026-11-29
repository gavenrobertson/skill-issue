---
title: "Memory & Resources: Challenges"
summary: Hard problems that put RAII, exception safety, raw storage and memory resources together - a transactional ledger, a small vector, a shared/weak pointer pair, a generational slot map and an arena memory resource.
---

These problems are **hard**. They are the kind of infrastructure that sits under real applications:
transactional updates, containers with inline storage, reference counting, handle-based object storage
and arena allocation. The tests trace every construction and destruction, every allocation and every
rollback, so a leak, a double destruction or a missed undo is visible.

Raw storage is unforgiving. If your output looks right but you're not sure, build locally with
`-fsanitize=address,undefined`: use-after-free, double frees and leaks are reported at the faulty line.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
auto a = std::make_shared<std::pair<int, int>>(1, 2);
std::shared_ptr<int> b(a, &a->second);
std::weak_ptr<int> w = b;
a.reset();
std::cout << b.use_count() << ' ' << *b << ' ' << w.expired();
```

- [ ] `0 2 1`
- [x] `1 2 0`
- [ ] `2 2 0`
- [ ] undefined behavior: the pair was destroyed by `a.reset()`

`b` was made with the aliasing constructor: it shares `a`'s control block, so the pair stays alive after
`a.reset()`, with a use count of 1 (only `b`). `w` observes the same control block, which still has a
strong owner, so it isn't expired.
:::

:::quiz
`T` is move-only (its copy constructor is deleted) and its move constructor is **not** `noexcept`. What
does `std::vector<T>::push_back` do when it reallocates?

- [ ] it refuses to compile
- [ ] it copies the elements to keep the strong guarantee
- [x] it moves them anyway; if a move throws, the strong guarantee is lost (the vector's state is unspecified)
- [ ] it calls `std::terminate`

`std::move_if_noexcept` returns an rvalue when the type can't be copied, because moving is the only
option. The standard then only promises that the vector is in a valid state if an exception occurs.
Making the move constructor `noexcept` is how you get both speed and the strong guarantee.
:::

## Problems

:::exercise Transactional ledger {hard}
Accounts map names to balances (`std::map<std::string, long long>`). A **transaction** is a list of
operations applied atomically: either all of them take effect, or none does. Implement the rollback with a
**guard**: a `Transaction` object that records an undo action for each applied operation and, in its
destructor, runs them newest first unless `commit()` was called. Failures are reported by throwing.

Operations and their failure reasons (checked in this order):

| Operation | Fails with |
| --- | --- |
| `deposit A N` | `no account A` |
| `withdraw A N` | `no account A`, `insufficient funds in A` |
| `transfer A B N` | `no account A`, `no account B`, `same account`, `insufficient funds in A` |
| `create A` (new account with balance 0) | `account A exists` |
| `close A` (remove the account) | `no account A`, `account A not empty` |
| `fail` | `injected failure` (always) |

**Input:** lines, with arbitrary spacing. Outside a transaction: `open NAME AMOUNT` (set up an account
directly), `show` (`name=balance` pairs in name order separated by spaces, or `(no accounts)`), and `begin`.
After `begin`, lines are collected as operations until `commit`, which runs them. **Output** while running:
`  ok OP` for each applied operation (two spaces, then the operation with single spaces); on failure,
`  undo OP` for each applied operation, newest first, then `rolled back: REASON`; on success
`committed (N ops)`.

Undo actions must not throw. In particular, undoing a `close` must not allocate: keep the map node with
`extract` and put it back with `insert`.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <functional>
#include <iostream>
#include <map>
#include <memory>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

struct TxError : std::runtime_error {
    using std::runtime_error::runtime_error;
};

using Accounts = std::map<std::string, long long>;

// A scope guard for a whole transaction: undo actions run newest first unless commit() was called.
class Transaction {
    std::vector<std::pair<const std::string*, std::function<void()>>> undo_;
    bool committed_ = false;
public:
    explicit Transaction(std::size_t max_ops) { undo_.reserve(max_ops); }   // later pushes can't throw
    Transaction(const Transaction&) = delete;
    Transaction& operator=(const Transaction&) = delete;
    ~Transaction() {
        if (committed_) return;
        for (auto it = undo_.rbegin(); it != undo_.rend(); ++it) {
            std::cout << "  undo " << *it->first << '\n';
            it->second();   // undo actions never throw
        }
    }
    void push(const std::string* what, std::function<void()>&& f) noexcept { undo_.emplace_back(what, std::move(f)); }
    void commit() noexcept { committed_ = true; }
    std::size_t size() const { return undo_.size(); }
};

long long& account(Accounts& acc, const std::string& name) {
    auto it = acc.find(name);
    if (it == acc.end()) throw TxError("no account " + name);
    return it->second;
}

// Each operation: validate and prepare everything that can throw, then mutate with non-throwing
// steps, then register the undo action (which can't throw either, thanks to reserve()).
void apply(Accounts& acc, Transaction& tx, const std::string& line) {
    std::istringstream in(line);
    std::string op;
    in >> op;
    if (op == "deposit") {
        std::string a;
        long long n;
        in >> a >> n;
        long long& bal = account(acc, a);
        std::function<void()> undo = [&acc, a, n] { acc.find(a)->second -= n; };   // find never allocates
        bal += n;
        tx.push(&line, std::move(undo));
    } else if (op == "withdraw") {
        std::string a;
        long long n;
        in >> a >> n;
        long long& bal = account(acc, a);
        if (bal < n) throw TxError("insufficient funds in " + a);
        std::function<void()> undo = [&acc, a, n] { acc.find(a)->second += n; };
        bal -= n;
        tx.push(&line, std::move(undo));
    } else if (op == "transfer") {
        std::string a, b;
        long long n;
        in >> a >> b >> n;
        long long& from = account(acc, a);
        long long& to = account(acc, b);
        if (a == b) throw TxError("same account");
        if (from < n) throw TxError("insufficient funds in " + a);
        std::function<void()> undo = [&acc, a, b, n] {
            acc.find(a)->second += n;
            acc.find(b)->second -= n;
        };
        from -= n;
        to += n;
        tx.push(&line, std::move(undo));
    } else if (op == "create") {
        std::string a;
        in >> a;
        if (acc.count(a)) throw TxError("account " + a + " exists");
        std::function<void()> undo = [&acc, a] { acc.erase(a); };
        acc.emplace(a, 0);                 // may throw, but then nothing has changed
        tx.push(&line, std::move(undo));
    } else if (op == "close") {
        std::string a;
        in >> a;
        if (account(acc, a) != 0) throw TxError("account " + a + " not empty");
        // Keep the map node itself: re-inserting a node handle doesn't allocate, so the undo can't throw.
        auto node = std::make_shared<Accounts::node_type>();
        std::function<void()> undo = [&acc, node] { acc.insert(std::move(*node)); };
        *node = acc.extract(a);
        tx.push(&line, std::move(undo));
    } else {
        throw TxError("injected failure");
    }
    std::cout << "  ok " << line << '\n';
}

void run(Accounts& acc, const std::vector<std::string>& ops) {
    Transaction tx(ops.size());
    for (const std::string& line : ops) apply(acc, tx, line);
    tx.commit();
    std::cout << "committed (" << tx.size() << " ops)\n";
}

std::string normalize(const std::string& line) {
    std::istringstream in(line);
    std::string w, out;
    while (in >> w) out += (out.empty() ? "" : " ") + w;
    return out;
}

int main() {
    Accounts acc;
    std::string line;
    std::vector<std::string> pending;
    bool collecting = false;
    while (std::getline(std::cin, line)) {
        line = normalize(line);
        if (line.empty()) continue;
        std::istringstream in(line);
        std::string cmd;
        in >> cmd;
        if (collecting) {
            if (cmd == "commit") {
                collecting = false;
                try {
                    run(acc, pending);
                } catch (const TxError& e) {
                    std::cout << "rolled back: " << e.what() << '\n';
                }
                pending.clear();
            } else {
                pending.push_back(line);
            }
        } else if (cmd == "open") {
            std::string name;
            long long amount;
            in >> name >> amount;
            acc[name] = amount;
        } else if (cmd == "begin") {
            collecting = true;
        } else if (cmd == "show") {
            if (acc.empty()) std::cout << "(no accounts)";
            bool first = true;
            for (const auto& [name, bal] : acc) {
                std::cout << (first ? "" : " ") << name << '=' << bal;
                first = false;
            }
            std::cout << '\n';
        }
    }
}
```

```hint
`Transaction` is a scope guard holding a list of `(description, undo function)` pairs. `run` creates one,
applies every operation (each may throw), and calls `commit()` at the end. An exception skips the commit,
and the destructor undoes everything, newest first, while the exception propagates to `main`.
```

```hint
For a strong guarantee, each operation must be ordered: first everything that can throw (validation,
building the undo function, allocating), then the mutation, then registering the undo action without any
chance of failure (reserve the undo list's capacity up front).
```

```hint
`std::map::extract(key)` removes an element and returns it as a **node handle** that owns the node;
`insert(std::move(node))` puts it back without allocating. Wrap the node handle in a
`std::shared_ptr` (allocated **before** extracting) so a copyable `std::function` can hold it.
```

```stdin
open alice 100
open bob 50
show
begin
transfer alice bob 30
deposit bob 5
commit
show
begin
create carol
transfer bob carol 40
withdraw alice 500
deposit carol 1
commit
show
```

```expected
alice=100 bob=50
  ok transfer alice bob 30
  ok deposit bob 5
committed (2 ops)
alice=70 bob=85
  ok create carol
  ok transfer bob carol 40
  undo transfer bob carol 40
  undo create carol
rolled back: insufficient funds in alice
alice=70 bob=85
```

```stdin
show
begin
commit
begin
deposit ghost 5
commit
begin
create a
create b
create a
commit
show
```

```expected hidden
(no accounts)
committed (0 ops)
rolled back: no account ghost
  ok create a
  ok create b
  undo create b
  undo create a
rolled back: account a exists
(no accounts)
```

```stdin
open bob 50
open alice 100
begin
withdraw bob 50
close   bob
create bob
deposit bob 3
fail
commit
show
begin
transfer alice alice 1
commit
begin
close alice
commit
begin
withdraw bob 50
close bob
transfer alice zed 1
commit
show
```

```expected hidden
  ok withdraw bob 50
  ok close bob
  ok create bob
  ok deposit bob 3
  undo deposit bob 3
  undo create bob
  undo close bob
  undo withdraw bob 50
rolled back: injected failure
alice=100 bob=50
rolled back: same account
rolled back: account alice not empty
  ok withdraw bob 50
  ok close bob
  undo close bob
  undo withdraw bob 50
rolled back: no account zed
alice=100 bob=50
```

```stdin
open x 10
begin
withdraw x 4
withdraw x 4
withdraw x 4
commit
begin
withdraw x 5
withdraw x 5
close x
commit
show
```

```expected hidden
  ok withdraw x 4
  ok withdraw x 4
  undo withdraw x 4
  undo withdraw x 4
rolled back: insufficient funds in x
  ok withdraw x 5
  ok withdraw x 5
  ok close x
committed (3 ops)
(no accounts)
```

```checks
must commit\s*\(\s*\) :: Commit the transaction explicitly; roll back in the guard's destructor otherwise.
must ~\s*Transaction|~\s*\w*Guard :: Do the rollback in a destructor (a guard).
must extract :: Keep the closed account's node with extract() so the undo can't allocate.
```
:::

:::exercise Small vector {hard}
Write `SmallVector<T, N>`: a vector that stores up to `N` elements **inline** (in an
`alignas(T) std::byte` buffer inside the object) and switches to the heap when it grows beyond that. All
lifetimes are managed by hand.

- Capacity starts at `N`; when full, it doubles. Growing: allocate the new buffer with `::operator new`;
  construct the **new element first**; transfer the old elements with `std::move_if_noexcept`; then
  destroy the old elements (back to front) and free the old heap buffer, if any. If something throws,
  the vector must be unchanged.
- `push_back(const T&)`, `push_back(T&&)`, `emplace_back(args...)`, `pop_back()`, `operator[] const`,
  `size()`, `capacity()`, `is_inline()`.
- Copy constructor: inline if the source's size fits in `N`, otherwise a heap buffer with capacity exactly
  the source's size; copies front to back.
- Copy assignment (if not self-assignment): destroy all elements back to front; if the source's size
  exceeds the current capacity, free the heap buffer (if any) and allocate exactly the source's size;
  then copy front to back.
- Move constructor and move assignment (`noexcept`; move assignment first destroys its elements back to
  front and frees its heap buffer): a heap source hands over its buffer; an inline source's elements are
  move-constructed one by one (front to back) and then destroyed in the source (back to front). The source
  ends empty and inline. Self-move does nothing.
- The destructor destroys back to front.

Your `main` uses two `SmallVector<Tracer, 2>`, `A` and `B` (`B` is destroyed first at the end).
`Tracer` prints `ctor N`, `copy N`, `move N` and `dtor N` (moved-from name `~`); use exactly:

```cpp
struct Tracer {
    std::string name;
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << "ctor " << name << '\n'; }
    Tracer(const Tracer& o) : name(o.name) { std::cout << "copy " << name << '\n'; }
    Tracer(Tracer&& o) noexcept : name(std::exchange(o.name, "~")) { std::cout << "move " << name << '\n'; }
    Tracer& operator=(const Tracer&) = delete;
    Tracer& operator=(Tracer&&) = delete;
    ~Tracer() { std::cout << "dtor " << name << '\n'; }
};
```

| Command | Code |
| --- | --- |
| `push X NAME` | `Tracer t(NAME); X.push_back(t);` |
| `pushmove X NAME` | `X.push_back(Tracer(NAME));` |
| `emplace X NAME` | `X.emplace_back(NAME);` |
| `pushself X I` | `X.push_back(X[I]);` |
| `pop X` | `X.pop_back();` |
| `copy X Y` / `move X Y` | `Y = X;` / `Y = std::move(X);` |
| `clone X` | `SmallVector<Tracer, 2> c(X);` then print `clone size=K` |
| `show` | `A: [n1 n2 ...] inline|heap SIZE/CAP`, then the same for `B` |

At the end, print `end`.

```cpp starter
#include <iostream>
#include <string>
#include <utility>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <string>
#include <utility>

struct Tracer {
    std::string name;
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << "ctor " << name << '\n'; }
    Tracer(const Tracer& o) : name(o.name) { std::cout << "copy " << name << '\n'; }
    Tracer(Tracer&& o) noexcept : name(std::exchange(o.name, "~")) { std::cout << "move " << name << '\n'; }
    Tracer& operator=(const Tracer&) = delete;
    Tracer& operator=(Tracer&&) = delete;
    ~Tracer() { std::cout << "dtor " << name << '\n'; }
};

template <class T, std::size_t N>
class SmallVector {
    alignas(T) std::byte inline_[N * sizeof(T)];
    T* data_;
    std::size_t size_ = 0;
    std::size_t cap_ = N;

    T* inline_ptr() { return reinterpret_cast<T*>(inline_); }
    bool on_heap() const { return cap_ > N; }
    static T* allocate(std::size_t n) { return static_cast<T*>(::operator new(n * sizeof(T))); }
    void free_heap() noexcept {
        if (on_heap()) ::operator delete(data_);
        data_ = inline_ptr();
        cap_ = N;
    }
    void clear() noexcept {
        while (size_ > 0) std::destroy_at(data_ + --size_);
    }

    template <class... A>
    void grow_and_emplace(A&&... args) {
        std::size_t new_cap = 2 * cap_;
        T* fresh = allocate(new_cap);
        std::size_t built = 0;
        try {
            std::construct_at(fresh + size_, std::forward<A>(args)...);   // args may refer to our elements
            try {
                for (; built < size_; ++built) std::construct_at(fresh + built, std::move_if_noexcept(data_[built]));
            } catch (...) {
                std::destroy_at(fresh + size_);
                throw;
            }
        } catch (...) {
            while (built > 0) std::destroy_at(fresh + --built);
            ::operator delete(fresh);
            throw;
        }
        std::size_t n = size_;
        clear();
        free_heap();
        data_ = fresh;
        cap_ = new_cap;
        size_ = n + 1;
    }

    void steal(SmallVector& o) noexcept {   // *this is empty and inline
        if (o.on_heap()) {
            data_ = std::exchange(o.data_, o.inline_ptr());
            cap_ = std::exchange(o.cap_, N);
            size_ = std::exchange(o.size_, 0);
        } else {
            for (std::size_t i = 0; i < o.size_; ++i) std::construct_at(data_ + i, std::move(o.data_[i]));
            size_ = o.size_;
            o.clear();
        }
    }

public:
    SmallVector() : data_(inline_ptr()) {}
    SmallVector(const SmallVector& o) : data_(inline_ptr()) {
        if (o.size_ > N) {
            data_ = allocate(o.size_);
            cap_ = o.size_;
        }
        try {
            for (; size_ < o.size_; ++size_) std::construct_at(data_ + size_, o.data_[size_]);
        } catch (...) {
            clear();
            free_heap();
            throw;
        }
    }
    SmallVector(SmallVector&& o) noexcept : data_(inline_ptr()) { steal(o); }
    SmallVector& operator=(const SmallVector& o) {
        if (this == &o) return *this;
        clear();
        if (o.size_ > cap_) {
            free_heap();
            data_ = allocate(o.size_);
            cap_ = o.size_;
        }
        for (; size_ < o.size_; ++size_) std::construct_at(data_ + size_, o.data_[size_]);
        return *this;
    }
    SmallVector& operator=(SmallVector&& o) noexcept {
        if (this == &o) return *this;
        clear();
        free_heap();
        steal(o);
        return *this;
    }
    ~SmallVector() {
        clear();
        free_heap();
    }

    template <class... A>
    T& emplace_back(A&&... args) {
        if (size_ == cap_) grow_and_emplace(std::forward<A>(args)...);
        else {
            std::construct_at(data_ + size_, std::forward<A>(args)...);
            ++size_;
        }
        return data_[size_ - 1];
    }
    void push_back(const T& x) { emplace_back(x); }
    void push_back(T&& x) { emplace_back(std::move(x)); }
    void pop_back() { std::destroy_at(data_ + --size_); }

    std::size_t size() const { return size_; }
    std::size_t capacity() const { return cap_; }
    bool is_inline() const { return !on_heap(); }
    const T& operator[](std::size_t i) const { return data_[i]; }
};

int main() {
    SmallVector<Tracer, 2> v[2];
    std::string cmd;
    auto idx = [](char c) { return c - 'A'; };
    while (std::cin >> cmd) {
        char x, y;
        if (cmd == "push") {
            std::string name;
            std::cin >> x >> name;
            Tracer t(name);
            v[idx(x)].push_back(t);
        } else if (cmd == "pushmove") {
            std::string name;
            std::cin >> x >> name;
            v[idx(x)].push_back(Tracer(name));
        } else if (cmd == "emplace") {
            std::string name;
            std::cin >> x >> name;
            v[idx(x)].emplace_back(name);
        } else if (cmd == "pushself") {
            std::size_t i;
            std::cin >> x >> i;
            v[idx(x)].push_back(v[idx(x)][i]);
        } else if (cmd == "pop") {
            std::cin >> x;
            v[idx(x)].pop_back();
        } else if (cmd == "copy") {
            std::cin >> x >> y;
            v[idx(y)] = v[idx(x)];
        } else if (cmd == "move") {
            std::cin >> x >> y;
            v[idx(y)] = std::move(v[idx(x)]);
        } else if (cmd == "clone") {
            std::cin >> x;
            SmallVector<Tracer, 2> c(v[idx(x)]);
            std::cout << "clone size=" << c.size() << '\n';
        } else if (cmd == "show") {
            for (int k = 0; k < 2; ++k) {
                const auto& s = v[k];
                std::cout << char('A' + k) << ": [";
                for (std::size_t i = 0; i < s.size(); ++i) std::cout << (i ? " " : "") << s[i].name;
                std::cout << "] " << (s.is_inline() ? "inline " : "heap ") << s.size() << '/' << s.capacity() << '\n';
            }
        }
    }
    std::cout << "end\n";
}
```

```hint
Keep `T* data_` pointing either at the inline buffer or at the heap block, plus `size_` and `cap_`; the
vector is on the heap exactly when `cap_ > N`. Most operations then don't care where the elements live.
```

```hint
Growth is the previous lesson's `Vec::push_back` with `emplace` arguments: construct the new element in
the new buffer first (the argument may be one of your own elements, as in `pushself`), then transfer.
```

```hint
For moves, an inline source can't hand over storage: move-construct each element into your own inline
buffer, then destroy the source's (moved-from) elements and set its size to 0.
```

```stdin
emplace A a
push A b
pushmove A c
show
move A B
show
```

```expected
ctor a
ctor b
copy b
dtor b
ctor c
move c
move a
move b
dtor ~
dtor ~
dtor ~
A: [a b c] heap 3/4
B: [] inline 0/2
A: [] inline 0/2
B: [a b c] heap 3/4
end
dtor c
dtor b
dtor a
```

```stdin
emplace A a
emplace A b
pushself A 0
pushself A 2
show
clone A
move A A
copy A A
show
```

```expected hidden
ctor a
ctor b
copy a
move a
move b
dtor ~
dtor ~
copy a
A: [a b a a] heap 4/4
B: [] inline 0/2
copy a
copy b
copy a
copy a
clone size=4
dtor a
dtor a
dtor b
dtor a
A: [a b a a] heap 4/4
B: [] inline 0/2
end
dtor a
dtor a
dtor b
dtor a
```

```stdin
emplace A x
emplace B p
emplace B q
emplace B r
copy B A
show
pop A
pop A
copy A B
show
emplace B s
move B A
show
```

```expected hidden
ctor x
ctor p
ctor q
ctor r
move p
move q
dtor ~
dtor ~
dtor x
copy p
copy q
copy r
A: [p q r] heap 3/3
B: [p q r] heap 3/4
dtor r
dtor q
dtor r
dtor q
dtor p
copy p
A: [p] heap 1/3
B: [p] heap 1/4
ctor s
dtor p
A: [p s] heap 2/4
B: [] inline 0/2
end
dtor s
dtor p
```

```stdin
show
clone A
copy A B
move B A
emplace B solo
clone B
```

```expected hidden
A: [] inline 0/2
B: [] inline 0/2
clone size=0
ctor solo
copy solo
clone size=1
dtor solo
end
dtor solo
```

```checks
must alignas\s*\(\s*T\s*\) :: Keep the inline elements in an alignas(T) byte buffer.
must move_if_noexcept :: Transfer elements with std::move_if_noexcept when growing.
mustnot std::vector|std::array|std::optional|std::unique_ptr :: Manage the storage yourself.
```
:::

:::exercise Shared and weak pointers {hard}
Implement `MiniShared<T>` and `MiniWeak<T>`, a working subset of `std::shared_ptr` and `std::weak_ptr`,
with a **type-erased control block** holding a strong count and a weak count:

- `MiniShared<T>(T* p)` takes ownership of `p` with a separately allocated control block;
  `make_mini_shared<T>(args...)` allocates **one** block that holds the counts **and** the object;
- copying adds a strong reference, moving transfers it, the destructor and `reset()` drop it;
  `use_count()`, `get()`, `->`, `explicit operator bool`;
- `MiniWeak<T>` is constructed from a `MiniShared<T>` (or default), can be copied and assigned, and offers
  `use_count()`, `expired()` and `lock()` (an empty `MiniShared` if expired);
- when the strong count reaches 0, the **object** is destroyed; when no `MiniShared` and no `MiniWeak`
  refers to the block any more, the block is freed and the program prints `free block`. (Hint: count the
  existence of strong references as one extra weak reference.)

Your `main` keeps `MiniShared<Tracer> S[3]` and `MiniWeak<Tracer> W[2]` (the weak ones are declared
second, so they're destroyed first). `Tracer` prints `+NAME` and `-NAME`.

| Command | Code |
| --- | --- |
| `make I NAME` / `new I NAME` | `S[I] = make_mini_shared<Tracer>(NAME);` / `S[I] = MiniShared<Tracer>(new Tracer(NAME));` |
| `copy I J` / `move I J` | `S[J] = S[I];` / `S[J] = std::move(S[I]);` |
| `reset I` | `S[I].reset();` |
| `weak I J` | `W[I] = MiniWeak<Tracer>(S[J]);` |
| `unweak I` | `W[I] = MiniWeak<Tracer>();` |
| `lock I J` | `S[J] = W[I].lock();` then print `locked NAME` or `expired` |
| `count` | `S0=a S1=b S2=c W0=d W1=e` (the `use_count`s) |

At the end, print `end`.

```cpp starter
#include <iostream>
#include <string>
#include <utility>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <string>
#include <utility>

struct Tracer {
    std::string name;
    explicit Tracer(std::string n) : name(std::move(n)) { std::cout << "+" << name << '\n'; }
    ~Tracer() { std::cout << "-" << name << '\n'; }
};

// The control block: two counts and two type-erased operations.
struct ControlBlock {
    long strong = 1;
    long weak = 1;             // +1 for "there are strong references"
    virtual void destroy_object() noexcept = 0;
    virtual void free_block() noexcept = 0;

    void add_strong() noexcept { ++strong; }
    void add_weak() noexcept { ++weak; }
    void release_strong() noexcept {
        if (--strong == 0) {
            destroy_object();
            release_weak();    // drop the weak reference held on behalf of the strong ones
        }
    }
    void release_weak() noexcept {
        if (--weak == 0) {
            std::cout << "free block\n";
            free_block();
        }
    }
protected:
    ~ControlBlock() = default;
};

template <class T>
struct SeparateBlock final : ControlBlock {   // from mini_shared(new T): object and block apart
    T* ptr;
    explicit SeparateBlock(T* p) : ptr(p) {}
    void destroy_object() noexcept override { delete ptr; }
    void free_block() noexcept override { delete this; }
};

template <class T>
struct InlineBlock final : ControlBlock {     // from make_mini_shared: one allocation
    alignas(T) std::byte storage[sizeof(T)];
    T* get() { return std::launder(reinterpret_cast<T*>(storage)); }
    template <class... A>
    explicit InlineBlock(A&&... a) { std::construct_at(reinterpret_cast<T*>(storage), std::forward<A>(a)...); }
    void destroy_object() noexcept override { std::destroy_at(get()); }
    void free_block() noexcept override { delete this; }
};

template <class T> class MiniWeak;

template <class T>
class MiniShared {
    T* ptr_ = nullptr;
    ControlBlock* cb_ = nullptr;
    MiniShared(T* p, ControlBlock* cb) noexcept : ptr_(p), cb_(cb) {}   // adopts one strong count
    template <class U, class... A> friend MiniShared<U> make_mini_shared(A&&...);
    friend class MiniWeak<T>;
public:
    MiniShared() = default;
    explicit MiniShared(T* p) : ptr_(p) {
        try {
            cb_ = new SeparateBlock<T>(p);
        } catch (...) {
            delete p;
            throw;
        }
    }
    MiniShared(const MiniShared& o) noexcept : ptr_(o.ptr_), cb_(o.cb_) { if (cb_) cb_->add_strong(); }
    MiniShared(MiniShared&& o) noexcept : ptr_(std::exchange(o.ptr_, nullptr)), cb_(std::exchange(o.cb_, nullptr)) {}
    MiniShared& operator=(MiniShared o) noexcept {
        std::swap(ptr_, o.ptr_);
        std::swap(cb_, o.cb_);
        return *this;
    }
    ~MiniShared() { if (cb_) cb_->release_strong(); }

    void reset() noexcept { MiniShared().swap(*this); }
    void swap(MiniShared& o) noexcept { std::swap(ptr_, o.ptr_); std::swap(cb_, o.cb_); }
    T* get() const noexcept { return ptr_; }
    T* operator->() const noexcept { return ptr_; }
    long use_count() const noexcept { return cb_ ? cb_->strong : 0; }
    explicit operator bool() const noexcept { return ptr_ != nullptr; }
};

template <class T, class... A>
MiniShared<T> make_mini_shared(A&&... args) {
    auto* cb = new InlineBlock<T>(std::forward<A>(args)...);
    return MiniShared<T>(cb->get(), cb);
}

template <class T>
class MiniWeak {
    T* ptr_ = nullptr;
    ControlBlock* cb_ = nullptr;
public:
    MiniWeak() = default;
    MiniWeak(const MiniShared<T>& s) noexcept : ptr_(s.ptr_), cb_(s.cb_) { if (cb_) cb_->add_weak(); }
    MiniWeak(const MiniWeak& o) noexcept : ptr_(o.ptr_), cb_(o.cb_) { if (cb_) cb_->add_weak(); }
    MiniWeak& operator=(MiniWeak o) noexcept {
        std::swap(ptr_, o.ptr_);
        std::swap(cb_, o.cb_);
        return *this;
    }
    ~MiniWeak() { if (cb_) cb_->release_weak(); }

    long use_count() const noexcept { return cb_ ? cb_->strong : 0; }
    bool expired() const noexcept { return use_count() == 0; }
    MiniShared<T> lock() const noexcept {
        if (expired()) return MiniShared<T>();
        cb_->add_strong();
        return MiniShared<T>(ptr_, cb_);
    }
};

int main() {
    MiniShared<Tracer> s[3];
    MiniWeak<Tracer> w[2];
    std::string cmd;
    while (std::cin >> cmd) {
        int i, j;
        if (cmd == "make") { std::string n; std::cin >> i >> n; s[i] = make_mini_shared<Tracer>(n); }
        else if (cmd == "new") { std::string n; std::cin >> i >> n; s[i] = MiniShared<Tracer>(new Tracer(n)); }
        else if (cmd == "copy") { std::cin >> i >> j; s[j] = s[i]; }
        else if (cmd == "move") { std::cin >> i >> j; s[j] = std::move(s[i]); }
        else if (cmd == "reset") { std::cin >> i; s[i].reset(); }
        else if (cmd == "weak") { std::cin >> i >> j; w[i] = MiniWeak<Tracer>(s[j]); }
        else if (cmd == "unweak") { std::cin >> i; w[i] = MiniWeak<Tracer>(); }
        else if (cmd == "lock") {
            std::cin >> i >> j;
            s[j] = w[i].lock();
            std::cout << (s[j] ? "locked " + s[j]->name : std::string("expired")) << '\n';
        } else if (cmd == "count") {
            for (int k = 0; k < 3; ++k) std::cout << (k ? " " : "") << 'S' << k << '=' << s[k].use_count();
            for (int k = 0; k < 2; ++k) std::cout << " W" << k << '=' << w[k].use_count();
            std::cout << '\n';
        }
    }
    std::cout << "end\n";
}
```

```hint
A control block base class with the two counts and two virtual functions, `destroy_object()` and
`free_block()`, lets one `MiniShared<T>` work with both block kinds: one that holds a `T*` (and `delete`s
it), and one that contains the `T` in an aligned buffer (and calls its destructor in place).
```

```hint
Start a new block with strong = 1 and weak = 1. Releasing the last strong reference destroys the object
and then releases that one weak reference; releasing the last weak reference frees the block. So a
`make_mini_shared` object with an outstanding `MiniWeak` is destroyed early but its block lives on.
```

```hint
A by-value assignment operator with a swap (`MiniShared& operator=(MiniShared o) noexcept`) handles copy,
move and self-assignment in one place.
```

```stdin
make 0 a
copy 0 1
weak 0 0
count
reset 0
reset 1
count
lock 0 2
unweak 0
```

```expected
+a
S0=2 S1=2 S2=0 W0=2 W1=0
-a
S0=0 S1=0 S2=0 W0=0 W1=0
expired
free block
end
```

```stdin
new 0 b
weak 1 0
move 0 2
count
lock 1 1
count
reset 2
reset 1
lock 1 0
count
```

```expected hidden
+b
S0=0 S1=0 S2=1 W0=0 W1=1
locked b
S0=0 S1=2 S2=2 W0=0 W1=2
-b
expired
S0=0 S1=0 S2=0 W0=0 W1=0
end
free block
```

```stdin
make 0 a
copy 0 0
move 0 0
weak 0 0
weak 1 0
make 0 b
lock 0 1
new 2 c
weak 0 2
move 2 1
count
```

```expected hidden
+a
+b
-a
expired
+c
S0=1 S1=1 S2=0 W0=1 W1=0
end
free block
-c
free block
-b
free block
```

```stdin
count
lock 0 0
make 1 solo
reset 1
reset 1
count
```

```expected hidden
S0=0 S1=0 S2=0 W0=0 W1=0
expired
+solo
-solo
free block
S0=0 S1=0 S2=0 W0=0 W1=0
end
```

```checks
mustnot std::shared_ptr|std::weak_ptr|std::make_shared :: Implement the reference counting yourself.
must virtual :: Type-erase the control block (for example with virtual functions).
```
:::

:::exercise Generational slot map {hard}
Game engines and ECS frameworks store objects in a **slot map** and hand out **handles** instead of
pointers: a handle is an index plus a **generation**. Erasing an object bumps its slot's generation, so
every old handle to it becomes detectably **stale**, even after the slot is reused.

Write `SlotMap<T, N>` with `N` slots of raw storage (`alignas(T) std::byte`), each with a generation
(starting at **1**, so a default `Handle{0, 0}` is never valid) and an "alive" flag, plus a stack of free
slots:

- `bool insert(Handle& out, args...)`: construct a `T` in the most recently freed slot (initially the
  lowest-numbered one) and return its handle; `false` if full;
- `bool erase(Handle)`: destroy the object if the handle is valid, bump the generation, free the slot;
- `T* get(Handle)`: the object, or `nullptr` for a stale or invalid handle;
- `size()`, `for_each(f)` (live objects in slot order, `f(handle, object)`), and a destructor that destroys
  the remaining objects.

(Why fixed capacity? A `std::vector` of slots containing raw bytes would relocate the objects with a
bitwise copy when it grows, which is undefined behavior for types like `std::string`.)

Your `main` stores `Entity { std::string name; int hp; }` objects in a `SlotMap<Entity, 4>` and keeps
named handles in a `std::map<std::string, Handle>` (unknown names give a default handle). Handles print as
`#INDEX.GENERATION`.

| Command | Effect / output |
| --- | --- |
| `spawn REF NAME HP` | `REF = #i.g`, or `world full` |
| `kill REF` | `killed REF` or `stale REF` |
| `hit REF DMG` | `NAME hp HP` after subtracting, or `REF is stale` |
| `list` | `K alive:` followed by ` NAME#i.g` for each live entity in slot order |

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <map>
#include <memory>
#include <new>
#include <string>
#include <utility>

struct Handle {
    std::uint32_t index = 0;
    std::uint32_t generation = 0;
};

template <class T, std::size_t N>
class SlotMap {
    struct Slot {
        alignas(T) std::byte storage[sizeof(T)];
        std::uint32_t generation = 1;   // starts at 1: a default Handle{0, 0} is never valid
        bool alive = false;
    };
    Slot slots_[N];
    std::uint32_t free_[N];
    std::size_t free_count_ = N;
    std::size_t size_ = 0;

    T* ptr(std::size_t i) { return std::launder(reinterpret_cast<T*>(slots_[i].storage)); }
    bool valid(Handle h) const {
        return h.index < N && slots_[h.index].alive && slots_[h.index].generation == h.generation;
    }

public:
    SlotMap() {
        for (std::size_t i = 0; i < N; ++i) free_[i] = static_cast<std::uint32_t>(N - 1 - i);
    }
    SlotMap(const SlotMap&) = delete;
    SlotMap& operator=(const SlotMap&) = delete;
    ~SlotMap() {
        for (std::size_t i = 0; i < N; ++i)
            if (slots_[i].alive) std::destroy_at(ptr(i));
    }

    template <class... A>
    bool insert(Handle& out, A&&... args) {
        if (free_count_ == 0) return false;
        std::uint32_t i = free_[free_count_ - 1];
        std::construct_at(reinterpret_cast<T*>(slots_[i].storage), std::forward<A>(args)...);
        --free_count_;
        slots_[i].alive = true;
        ++size_;
        out = Handle{i, slots_[i].generation};
        return true;
    }
    bool erase(Handle h) {
        if (!valid(h)) return false;
        std::destroy_at(ptr(h.index));
        slots_[h.index].alive = false;
        ++slots_[h.index].generation;        // every handle to the old object is now stale
        free_[free_count_++] = h.index;
        --size_;
        return true;
    }
    T* get(Handle h) { return valid(h) ? ptr(h.index) : nullptr; }
    std::size_t size() const { return size_; }

    template <class F>
    void for_each(F f) {
        for (std::size_t i = 0; i < N; ++i)
            if (slots_[i].alive) f(Handle{static_cast<std::uint32_t>(i), slots_[i].generation}, *ptr(i));
    }
};

struct Entity {
    std::string name;
    int hp;
    Entity(std::string n, int h) : name(std::move(n)), hp(h) {}
};

std::ostream& operator<<(std::ostream& os, Handle h) { return os << '#' << h.index << '.' << h.generation; }

int main() {
    SlotMap<Entity, 4> world;
    std::map<std::string, Handle> refs;   // named handles kept by "game code"
    std::string cmd;
    while (std::cin >> cmd) {
        std::string ref;
        if (cmd == "spawn") {
            std::string name;
            int hp;
            std::cin >> ref >> name >> hp;
            Handle h;
            if (world.insert(h, name, hp)) { refs[ref] = h; std::cout << ref << " = " << h << '\n'; }
            else std::cout << "world full\n";
        } else if (cmd == "kill") {
            std::cin >> ref;
            std::cout << (world.erase(refs[ref]) ? "killed " : "stale ") << ref << '\n';
        } else if (cmd == "hit") {
            int dmg;
            std::cin >> ref >> dmg;
            if (Entity* e = world.get(refs[ref])) {
                e->hp -= dmg;
                std::cout << e->name << " hp " << e->hp << '\n';
            } else {
                std::cout << ref << " is stale\n";
            }
        } else if (cmd == "list") {
            std::cout << world.size() << " alive:";
            world.for_each([](Handle h, const Entity& e) { std::cout << ' ' << e.name << h; });
            std::cout << '\n';
        }
    }
}
```

```hint
A handle is valid if its index is in range, the slot is alive, and the slot's generation equals the
handle's. That one check guards `get` and `erase`.
```

```hint
Bump the generation in `erase`, not in `insert`: the new object then gets the new generation, and every
handle to the old one fails the generation check.
```

```stdin
spawn a orc 10
spawn b elf 7
hit a 3
kill a
hit a 1
spawn c troll 20
hit a 1
hit c 5
kill a
list
```

```expected
a = #0.1
b = #1.1
orc hp 7
killed a
a is stale
c = #0.2
a is stale
troll hp 15
stale a
2 alive: troll#0.2 elf#1.1
```

```stdin
spawn a A 1
spawn b B 2
spawn c C 3
spawn d D 4
spawn e E 5
kill b
kill d
spawn f F 6
spawn g G 7
list
hit b 1
hit g 1
kill zz
hit zz 1
```

```expected hidden
a = #0.1
b = #1.1
c = #2.1
d = #3.1
world full
killed b
killed d
f = #3.2
g = #1.2
4 alive: A#0.1 G#1.2 C#2.1 F#3.2
b is stale
G hp 6
stale zz
zz is stale
```

```stdin
list
spawn x X 5
kill x
kill x
spawn y Y 1
kill y
spawn z Z 9
hit x 1
hit y 1
hit z 4
list
```

```expected hidden
0 alive:
x = #0.1
killed x
stale x
y = #0.2
killed y
z = #0.3
x is stale
y is stale
Z hp 5
1 alive: Z#0.3
```

```checks
must alignas\s*\(\s*T\s*\) :: Store objects in raw, aligned slots.
must generation :: Track a generation per slot.
mustnot std::vector|std::optional|std::unique_ptr|std::deque :: Use fixed raw storage.
```
:::

:::exercise Arena memory resource {hard}
Write `ArenaResource`, a `std::pmr::memory_resource` that serves allocations from large **chunks** obtained
from an upstream resource:

- the constructor takes a chunk size `C` and an upstream `std::pmr::memory_resource*`; chunks are requested
  as `upstream->allocate(C, 64)`;
- `do_allocate(bytes, align)`: requests larger than `C / 2` get their **own** upstream block
  (`upstream->allocate(bytes, 64)`), reported as `big block`; otherwise round the current chunk's used
  offset up to `align` and allocate there if it fits, else start a **new** chunk at offset 0;
- `do_deallocate` does nothing; `release()` returns every chunk and big block to the upstream; the
  destructor calls `release()`;
- record where the last allocation went (`big`, or chunk index and offset) so `main` can print it.

Your `main` reads `C`, creates a counting upstream resource (count upstream allocations, deallocations and
bytes currently held) and an `ArenaResource` on it, and runs commands:

| Command | Effect / output |
| --- | --- |
| `alloc SIZE ALIGN` | allocate from the arena; print `chunk K offset O` or `big block` |
| `ints N` | create a `std::pmr::vector<int>` on the arena and `reserve(N)`, then print where that allocation went (`no allocation` if `N` is 0) |
| `release` | release the arena; print `released` |
| `stats` | `chunks K, upstream allocations A, upstream bytes B` |

After destroying the arena, print `after destruction: upstream bytes B, deallocations D`. Alignments in
the tests are at most 64.

```cpp starter
#include <iostream>
#include <memory_resource>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <memory_resource>
#include <string>
#include <vector>

// Upstream that reports what the arena asks for.
class CountingUpstream : public std::pmr::memory_resource {
public:
    int allocations = 0, deallocations = 0;
    std::size_t bytes = 0;
private:
    void* do_allocate(std::size_t n, std::size_t a) override {
        ++allocations;
        bytes += n;
        return std::pmr::new_delete_resource()->allocate(n, a);
    }
    void do_deallocate(void* p, std::size_t n, std::size_t a) override {
        ++deallocations;
        bytes -= n;
        std::pmr::new_delete_resource()->deallocate(p, n, a);
    }
    bool do_is_equal(const std::pmr::memory_resource& o) const noexcept override { return this == &o; }
};

class ArenaResource : public std::pmr::memory_resource {
    static constexpr std::size_t ChunkAlign = 64;
    struct Block { std::byte* data; std::size_t size; };

    std::pmr::memory_resource* upstream_;
    std::size_t chunk_size_;
    std::vector<Block> chunks_;     // bump-allocated chunks
    std::vector<Block> big_;        // dedicated allocations for large requests
    std::size_t used_ = 0;          // bytes used in the last chunk

public:
    struct Where { bool big; std::size_t chunk, offset; };
    Where last{};

    ArenaResource(std::size_t chunk_size, std::pmr::memory_resource* upstream)
        : upstream_(upstream), chunk_size_(chunk_size) {}
    ArenaResource(const ArenaResource&) = delete;
    ArenaResource& operator=(const ArenaResource&) = delete;
    ~ArenaResource() override { release(); }

    void release() noexcept {
        for (const Block& b : chunks_) upstream_->deallocate(b.data, b.size, ChunkAlign);
        for (const Block& b : big_) upstream_->deallocate(b.data, b.size, ChunkAlign);
        chunks_.clear();
        big_.clear();
        used_ = 0;
    }
    std::size_t chunks() const { return chunks_.size(); }

private:
    void* do_allocate(std::size_t bytes, std::size_t align) override {
        if (bytes > chunk_size_ / 2) {                     // large: its own block
            auto* p = static_cast<std::byte*>(upstream_->allocate(bytes, ChunkAlign));
            big_.push_back({p, bytes});
            last = {true, 0, 0};
            return p;
        }
        if (!chunks_.empty()) {
            std::size_t off = (used_ + align - 1) / align * align;
            if (off + bytes <= chunk_size_) {
                used_ = off + bytes;
                last = {false, chunks_.size() - 1, off};
                return chunks_.back().data + off;
            }
        }
        auto* p = static_cast<std::byte*>(upstream_->allocate(chunk_size_, ChunkAlign));
        chunks_.push_back({p, chunk_size_});
        used_ = bytes;
        last = {false, chunks_.size() - 1, 0};
        return p;
    }
    void do_deallocate(void*, std::size_t, std::size_t) override {}   // freed all at once by release()
    bool do_is_equal(const std::pmr::memory_resource& o) const noexcept override { return this == &o; }
};

int main() {
    std::size_t chunk_size;
    std::cin >> chunk_size;
    CountingUpstream upstream;
    {
        ArenaResource arena(chunk_size, &upstream);
        auto where = [&] {
            if (arena.last.big) std::cout << "big block\n";
            else std::cout << "chunk " << arena.last.chunk << " offset " << arena.last.offset << '\n';
        };
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "alloc") {
                std::size_t n, a;
                std::cin >> n >> a;
                void* p = arena.allocate(n, a);
                (void)p;
                where();
            } else if (cmd == "ints") {
                std::size_t n;
                std::cin >> n;
                std::pmr::vector<int> v(&arena);
                v.reserve(n);
                if (n == 0) std::cout << "no allocation\n";
                else where();
            } else if (cmd == "release") {
                arena.release();
                std::cout << "released\n";
            } else if (cmd == "stats") {
                std::cout << "chunks " << arena.chunks() << ", upstream allocations " << upstream.allocations
                          << ", upstream bytes " << upstream.bytes << '\n';
            }
        }
    }
    std::cout << "after destruction: upstream bytes " << upstream.bytes << ", deallocations " << upstream.deallocations << '\n';
}
```

```hint
Chunks are 64-byte aligned, so aligning an **offset** within a chunk (`(used + align - 1) / align *
align`) is the same as aligning the address, and offsets are reproducible.
```

```hint
Keep the chunks and the big blocks in two lists (a `std::vector` from the default heap is fine for the
bookkeeping) so `release()` can return each one with the same size and alignment it was allocated with.
```

```hint
`ints N` exercises the `pmr` path: `std::pmr::vector<int> v(&arena); v.reserve(N);` makes exactly one
allocation of `4 * N` bytes with alignment 4 (none if `N` is 0), and the vector's destructor calls your no-op
`do_deallocate`.
```

```stdin
128
alloc 10 1
alloc 8 8
alloc 4 4
alloc 100 1
alloc 60 16
ints 5
ints 100
stats
release
stats
alloc 1 1
```

```expected
chunk 0 offset 0
chunk 0 offset 16
chunk 0 offset 24
big block
chunk 0 offset 32
chunk 0 offset 92
big block
chunks 1, upstream allocations 3, upstream bytes 628
released
chunks 0, upstream allocations 3, upstream bytes 0
chunk 0 offset 0
after destruction: upstream bytes 0, deallocations 4
```

```stdin
64
alloc 32 1
alloc 1 1
alloc 1 32
alloc 30 2
alloc 1 64
stats
```

```expected hidden
chunk 0 offset 0
chunk 0 offset 32
chunk 1 offset 0
chunk 1 offset 2
chunk 2 offset 0
chunks 3, upstream allocations 3, upstream bytes 192
after destruction: upstream bytes 0, deallocations 3
```

```stdin
256
stats
ints 32
ints 32
ints 0
alloc 129 8
alloc 128 64
alloc 128 64
stats
```

```expected hidden
chunks 0, upstream allocations 0, upstream bytes 0
chunk 0 offset 0
chunk 0 offset 128
no allocation
big block
chunk 1 offset 0
chunk 1 offset 128
chunks 2, upstream allocations 3, upstream bytes 641
after destruction: upstream bytes 0, deallocations 3
```

```checks
must public\s+std::pmr::memory_resource :: Derive from std::pmr::memory_resource.
must do_allocate :: Override do_allocate.
must release :: Provide release() to return all chunks at once.
```
:::
