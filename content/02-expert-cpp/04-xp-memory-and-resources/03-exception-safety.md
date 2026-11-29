---
title: Exception Safety in Depth
summary: The four exception safety guarantees, how to achieve the strong guarantee (work aside then commit, copy-and-swap, commit/rollback), why std::vector cares about noexcept moves, and how to test exception safety with fault injection.
---

## What can go wrong when something throws

When an exception leaves a function halfway through, every object the function touched is in whatever
state the completed steps left it. **Exception safety** is the discipline of making sure that state is
acceptable. There are four levels, from the strongest promise to none (the terms are David Abrahams'):

| Guarantee | Promise if an exception is thrown | Examples |
| --- | --- | --- |
| **no-throw** | the operation never throws | destructors, `swap`, move operations of most types, `std::vector::pop_back` |
| **strong** | the program state is exactly as before the call (commit or roll back) | `std::vector::push_back`, `std::map::insert` of one element |
| **basic** | no resources leak and all invariants hold, but the state may have changed | `std::vector::insert` in the middle, copy assignment of most containers, `std::sort` |
| **none** | anything goes: leaks, broken invariants, UB later | code written without thinking about it |

The **basic** guarantee is the minimum every function should meet. The **strong** guarantee is what
callers want from operations that change one logical thing ("add this record"), and the **no-throw**
guarantee is required of the building blocks that make the other two possible: if your cleanup or
commit step can throw, nothing above it can be safe.

## Technique 1: do the work aside, then commit

The fundamental pattern for the strong guarantee: perform every operation that might throw on **new**
objects that nobody else sees yet; once they all succeeded, publish the result with operations that
**can't** throw (swapping pointers, moving `noexcept`-movable objects, assigning integers).

The order matters. This assignment operator is the classic counterexample:

```cpp
IntBuffer& operator=(const IntBuffer& o) {
    delete[] data_;                  // 1. old data gone
    data_ = new int[o.size_];        // 2. may throw: data_ now dangles, the destructor will double-free
    size_ = o.size_;
    std::copy_n(o.data_, size_, data_);
    return *this;
}
```

Allocating **before** releasing fixes it (and handles self-assignment as a bonus):

```cpp
IntBuffer& operator=(const IntBuffer& o) {
    int* fresh = new int[o.size_];   // may throw: nothing has changed yet
    std::copy_n(o.data_, o.size_, fresh);
    delete[] data_;                  // commit: can't throw
    data_ = fresh;
    size_ = o.size_;
    return *this;
}
```

## Technique 2: copy-and-swap

**Copy-and-swap** packages that pattern: take the parameter **by value** (the copy, which may throw,
happens at the call site before the function runs), then swap it with `*this` (which can't throw). The old
state leaves with the parameter's destructor. One function serves as both copy and move assignment:

```cpp run
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <new>
#include <utility>

// Fault injection: the allocation after `budget` successful ones throws.
int budget = -1;   // -1: unlimited
int* checked_alloc(std::size_t n) {
    if (budget == 0) throw std::bad_alloc();
    if (budget > 0) --budget;
    return new int[n];
}

class IntBuffer {
    int* data_ = nullptr;
    std::size_t size_ = 0;
public:
    IntBuffer() = default;
    explicit IntBuffer(std::size_t n, int fill) : data_(checked_alloc(n)), size_(n) { std::fill_n(data_, n, fill); }
    IntBuffer(const IntBuffer& o) : data_(checked_alloc(o.size_)), size_(o.size_) { std::copy_n(o.data_, size_, data_); }
    IntBuffer(IntBuffer&& o) noexcept : data_(std::exchange(o.data_, nullptr)), size_(std::exchange(o.size_, 0)) {}
    ~IntBuffer() { delete[] data_; }

    friend void swap(IntBuffer& a, IntBuffer& b) noexcept {
        std::swap(a.data_, b.data_);
        std::swap(a.size_, b.size_);
    }
    IntBuffer& operator=(IntBuffer other) noexcept {   // copy (or move) happens at the call, then swap
        swap(*this, other);
        return *this;
    }

    void print(const char* label) const {
        std::cout << label << ": [";
        for (std::size_t i = 0; i < size_; ++i) std::cout << (i ? " " : "") << data_[i];
        std::cout << "]\n";
    }
};

int main() {
    IntBuffer a(3, 7), b(2, 1);
    budget = 0;                       // the next allocation fails
    try {
        a = b;                        // the copy is made before operator= runs, and it throws
    } catch (const std::bad_alloc&) {
        std::cout << "assignment failed\n";
    }
    a.print("a");                     // unchanged: strong guarantee
    budget = -1;
    a = b;
    a.print("a");
    a = IntBuffer(1, 9);              // an rvalue: moved into the parameter, no allocation
    a.print("a");
}
```

```output
assignment failed
a: [7 7 7]
a: [1 1]
a: [9]
```

The `budget` variable is a **fault injector**: it makes the n-th allocation fail on purpose, which is
how you test exception safety (more below).

Copy-and-swap's trade-off: it **always** allocates a new copy, even when `*this` already has enough
capacity to copy the elements in place. That's why `std::vector`'s copy assignment doesn't use it and
gives only the basic guarantee: reusing memory is faster, and the standard library leaves the choice
of paying for the strong guarantee to you (`v = std::vector(other);` is copy-and-swap on demand).

## Technique 3: commit or roll back

When an operation changes **several** objects, there may be no single "swap" that commits everything.
Then you apply the changes one by one and undo the completed ones if a later one fails. A scope guard
that's dismissed at the end expresses this precisely:

```cpp
void Roster::add(const Name& n, const Score& s) {
    names_.push_back(n);                                   // strong on its own
    ScopeGuard undo([this] { names_.pop_back(); });        // pop_back can't throw
    scores_.push_back(s);                                  // if this throws, undo runs
    undo.dismiss();                                        // both succeeded: commit
}
```

Rollback steps must be no-throw too. `pop_back`, `erase` at the end, restoring a saved integer or pointer
are safe; "re-insert the element we removed" usually isn't (it can allocate), so design the forward
steps so that undoing them is cheap.

## Why `std::vector` cares about `noexcept` moves

`push_back` offers the strong guarantee. When it reallocates, it must transfer the existing elements to
the new buffer. If it **moved** them and the third move threw, the first two elements would already be
moved-from in the old buffer: the original state couldn't be restored. So `std::vector` moves elements
only if the move constructor is `noexcept` (or the type can't be copied at all); otherwise it **copies**
them, leaving the originals intact until the commit. The helper that decides is
`std::move_if_noexcept(x)`: it returns an rvalue if moving is safe, and an lvalue (so the copy constructor
is chosen) otherwise.

That is the practical reason to mark your move constructors `noexcept`: without it, every reallocation
of a `std::vector<YourType>` copies everything. The exercise at the end of this lesson implements exactly
this logic.

## Destructors and `noexcept`

Destructors are implicitly `noexcept` (unless a member's or base's destructor isn't). If a destructor
throws while the stack is being unwound because of another exception, the program calls
`std::terminate`, because there is no way to propagate two exceptions. Consequences:

- never let an exception escape a destructor; catch and log inside if cleanup can fail;
- if cleanup can fail in a way the caller should know about, provide an explicit `close()` that can
  throw, and let the destructor call it only as a fallback, swallowing errors (that's what
  `std::fstream` does).

## Testing exception safety with fault injection

Exception paths are rarely exercised by normal tests. **Fault injection** makes them deterministic:
make the n-th allocation (or the n-th copy, or the n-th call to some I/O function) throw, run the
operation, check the invariants and the state, then repeat with n + 1 until the operation succeeds. With
`n = 0, 1, 2, ...` every possible failure point is tested once:

```cpp
for (int n = 0;; ++n) {
    auto before = snapshot(container);
    budget = n;                        // the (n+1)-th allocation throws
    try {
        container.operation();
        budget = -1;
        break;                         // succeeded: every failure point has been covered
    } catch (const std::bad_alloc&) {
        budget = -1;
        assert(invariants_hold(container));
        assert(snapshot(container) == before);   // strong guarantee: unchanged
    }
}
```

The same idea scales to whole programs: replace the global `operator new` with one that fails on demand,
or use a test allocator (`std::pmr` makes that easy, as lesson 5 shows).

:::quiz
`std::vector<T>::push_back` has to reallocate. Under which condition does it **copy** (rather than move)
the existing elements into the new buffer?

- [ ] when `T` is trivially copyable
- [x] when `T`'s move constructor isn't `noexcept` and `T` is copyable
- [ ] always: `push_back` takes its argument by `const&`
- [ ] never: since C++11 it always moves

To keep the strong guarantee, the vector may only move elements if moving can't throw. A potentially
throwing move would leave the old buffer partially moved-from if it failed halfway. (For trivially
copyable types it typically uses `memmove`, which is both a copy and a move.)
:::

:::quiz
Which guarantee does this function give, assuming `log` may throw?

```cpp
void Account::withdraw(int amount) {
    balance_ -= amount;
    log("withdrew", amount);
}
```

- [ ] no-throw
- [ ] strong
- [x] basic: no leak and the invariants hold, but the balance changed even though the call failed
- [ ] none

If `log` throws, the balance has already been debited: the caller sees a failure but the state changed,
so it isn't strong. Nothing leaks and the account is still valid, so it is basic. Log first (or roll
back the balance in a guard) to get the strong guarantee.
:::

:::exercise Copy and swap {easy}
`IntBuffer` allocates through `checked_alloc`, a fault injector that throws `std::bad_alloc` when its
budget is exhausted. Its copy assignment currently frees the old data first, so a failed assignment
leaves the target **empty**. Rewrite the assignment using **copy-and-swap** (a by-value `operator=` plus a
`noexcept` `swap`), so that a failed assignment leaves the target unchanged, and moves (from rvalues)
don't allocate at all. Add the move constructor this needs.

`main` (given) keeps buffers `A`, `B`, `C` and runs commands: `make X N V` (`X = IntBuffer(N, V)`),
`budget K` (allow `K` more allocations; `-1` for unlimited), `copy X Y` (`Y = X`, printing `failed` if it
throws), `show` (all three), `allocs` (allocations made so far).

```cpp starter
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <new>
#include <string>
#include <utility>

int budget = -1;
int allocations = 0;
int* checked_alloc(std::size_t n) {
    if (budget == 0) throw std::bad_alloc();
    if (budget > 0) --budget;
    ++allocations;
    return new int[n];
}

class IntBuffer {
    int* data_ = nullptr;
    std::size_t size_ = 0;
public:
    IntBuffer() = default;
    IntBuffer(std::size_t n, int fill) : data_(checked_alloc(n)), size_(n) { std::fill_n(data_, n, fill); }
    IntBuffer(const IntBuffer& o) : data_(checked_alloc(o.size_)), size_(o.size_) { std::copy_n(o.data_, size_, data_); }
    ~IntBuffer() { delete[] data_; }

    IntBuffer& operator=(const IntBuffer& o) {
        if (this == &o) return *this;
        delete[] data_;
        data_ = nullptr;
        size_ = 0;
        data_ = checked_alloc(o.size_);
        size_ = o.size_;
        std::copy_n(o.data_, size_, data_);
        return *this;
    }

    void print() const {
        std::cout << '[';
        for (std::size_t i = 0; i < size_; ++i) std::cout << (i ? " " : "") << data_[i];
        std::cout << ']';
    }
};

int main() {
    IntBuffer buf[3];
    std::string cmd;
    while (std::cin >> cmd) {
        char x, y;
        if (cmd == "make") {
            std::size_t n;
            int v;
            std::cin >> x >> n >> v;
            try { buf[x - 'A'] = IntBuffer(n, v); } catch (const std::bad_alloc&) { std::cout << "failed\n"; }
        } else if (cmd == "budget") std::cin >> budget;
        else if (cmd == "copy") {
            std::cin >> x >> y;
            try { buf[y - 'A'] = buf[x - 'A']; } catch (const std::bad_alloc&) { std::cout << "failed\n"; }
        } else if (cmd == "show") {
            for (int i = 0; i < 3; ++i) { std::cout << char('A' + i) << '='; buf[i].print(); std::cout << ' '; }
            std::cout << '\n';
        } else if (cmd == "allocs") std::cout << "allocations " << allocations << '\n';
    }
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <new>
#include <string>
#include <utility>

int budget = -1;
int allocations = 0;
int* checked_alloc(std::size_t n) {
    if (budget == 0) throw std::bad_alloc();
    if (budget > 0) --budget;
    ++allocations;
    return new int[n];
}

class IntBuffer {
    int* data_ = nullptr;
    std::size_t size_ = 0;
public:
    IntBuffer() = default;
    IntBuffer(std::size_t n, int fill) : data_(checked_alloc(n)), size_(n) { std::fill_n(data_, n, fill); }
    IntBuffer(const IntBuffer& o) : data_(checked_alloc(o.size_)), size_(o.size_) { std::copy_n(o.data_, size_, data_); }
    IntBuffer(IntBuffer&& o) noexcept : data_(std::exchange(o.data_, nullptr)), size_(std::exchange(o.size_, 0)) {}
    ~IntBuffer() { delete[] data_; }

    friend void swap(IntBuffer& a, IntBuffer& b) noexcept {
        std::swap(a.data_, b.data_);
        std::swap(a.size_, b.size_);
    }
    IntBuffer& operator=(IntBuffer other) noexcept {
        swap(*this, other);
        return *this;
    }

    void print() const {
        std::cout << '[';
        for (std::size_t i = 0; i < size_; ++i) std::cout << (i ? " " : "") << data_[i];
        std::cout << ']';
    }
};

int main() {
    IntBuffer buf[3];
    std::string cmd;
    while (std::cin >> cmd) {
        char x, y;
        if (cmd == "make") {
            std::size_t n;
            int v;
            std::cin >> x >> n >> v;
            try { buf[x - 'A'] = IntBuffer(n, v); } catch (const std::bad_alloc&) { std::cout << "failed\n"; }
        } else if (cmd == "budget") std::cin >> budget;
        else if (cmd == "copy") {
            std::cin >> x >> y;
            try { buf[y - 'A'] = buf[x - 'A']; } catch (const std::bad_alloc&) { std::cout << "failed\n"; }
        } else if (cmd == "show") {
            for (int i = 0; i < 3; ++i) { std::cout << char('A' + i) << '='; buf[i].print(); std::cout << ' '; }
            std::cout << '\n';
        } else if (cmd == "allocs") std::cout << "allocations " << allocations << '\n';
    }
}
```

```hint
`IntBuffer& operator=(IntBuffer other) noexcept { swap(*this, other); return *this; }`. For an lvalue
argument, the copy constructor builds `other` before the function body runs, so if it throws, `*this` was
never touched.
```

```hint
Without a move constructor, `buf[x] = IntBuffer(n, v)` would *copy* the temporary into the parameter (an
extra allocation). With `IntBuffer(IntBuffer&&) noexcept`, the parameter steals it.
```

```stdin
make A 3 7
make B 2 1
budget 0
copy B A
show
budget -1
copy B A
show
allocs
```

```expected
failed
A=[7 7 7] B=[1 1] C=[]
A=[1 1] B=[1 1] C=[]
allocations 3
```

```stdin
make A 1 5
budget 1
copy A B
copy A C
make C 2 2
show
budget -1
copy A A
copy C C
show
allocs
```

```expected hidden
failed
failed
A=[5] B=[5] C=[]
A=[5] B=[5] C=[]
allocations 4
```

```checks
must operator\s*=\s*\(\s*IntBuffer\s+\w+\s*\) :: Take the assignment's parameter by value (copy-and-swap).
must IntBuffer\s*\(\s*IntBuffer\s*&&\s*\w+\s*\)\s*noexcept :: Add a noexcept move constructor.
```
:::

:::exercise Keep two vectors in sync {medium}
A `Roster` stores names and scores in two parallel vectors that must always have the same length. Copying
a `Name` or a `Score` consumes one unit of a global budget and throws `std::runtime_error` when the budget
is exhausted (a fault injector), so the second `push_back` in `add` can fail after the first succeeded.

Make `add(const Name&, const Score&)` give the **strong guarantee**: if anything throws, the roster is
exactly as before (and the exception propagates). Use a scope guard (write a small one) or a
`try`/`catch` that rolls back with `pop_back`, which can't throw.

`main` (given) runs `budget K`, `add NAME SCORE` (prints `added` or `failed`), and `show` (prints
`names=N scores=M` and the entries, or `CORRUPT` if the lengths differ).

```cpp starter
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

int budget = -1;
void spend() {
    if (budget == 0) throw std::runtime_error("injected");
    if (budget > 0) --budget;
}

struct Name {
    std::string s;
    explicit Name(std::string v) : s(std::move(v)) {}
    Name(const Name& o) : s(o.s) { spend(); }
    Name(Name&&) noexcept = default;
    Name& operator=(const Name&) = default;
    Name& operator=(Name&&) noexcept = default;
};
struct Score {
    int v;
    explicit Score(int x) : v(x) {}
    Score(const Score& o) : v(o.v) { spend(); }
    Score(Score&&) noexcept = default;
    Score& operator=(const Score&) = default;
    Score& operator=(Score&&) noexcept = default;
};

class Roster {
    std::vector<Name> names_;
    std::vector<Score> scores_;
public:
    Roster() { names_.reserve(16); scores_.reserve(16); }
    void add(const Name& n, const Score& s) {
        names_.push_back(n);
        scores_.push_back(s);
    }
    void show() const {
        if (names_.size() != scores_.size()) { std::cout << "CORRUPT names=" << names_.size() << " scores=" << scores_.size() << '\n'; return; }
        std::cout << "names=" << names_.size() << " scores=" << scores_.size();
        for (std::size_t i = 0; i < names_.size(); ++i) std::cout << ' ' << names_[i].s << ':' << scores_[i].v;
        std::cout << '\n';
    }
};

int main() {
    Roster r;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "budget") std::cin >> budget;
        else if (cmd == "add") {
            std::string n;
            int s;
            std::cin >> n >> s;
            Name name(n);
            Score score(s);
            try { r.add(name, score); std::cout << "added\n"; } catch (const std::runtime_error&) { std::cout << "failed\n"; }
        } else if (cmd == "show") r.show();
    }
}
```

```cpp solution
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

int budget = -1;
void spend() {
    if (budget == 0) throw std::runtime_error("injected");
    if (budget > 0) --budget;
}

struct Name {
    std::string s;
    explicit Name(std::string v) : s(std::move(v)) {}
    Name(const Name& o) : s(o.s) { spend(); }
    Name(Name&&) noexcept = default;
    Name& operator=(const Name&) = default;
    Name& operator=(Name&&) noexcept = default;
};
struct Score {
    int v;
    explicit Score(int x) : v(x) {}
    Score(const Score& o) : v(o.v) { spend(); }
    Score(Score&&) noexcept = default;
    Score& operator=(const Score&) = default;
    Score& operator=(Score&&) noexcept = default;
};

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

class Roster {
    std::vector<Name> names_;
    std::vector<Score> scores_;
public:
    Roster() { names_.reserve(16); scores_.reserve(16); }
    void add(const Name& n, const Score& s) {
        names_.push_back(n);                                // strong on its own
        ScopeGuard undo([this]() noexcept { names_.pop_back(); });
        scores_.push_back(s);                               // may throw: undo runs
        undo.dismiss();
    }
    void show() const {
        if (names_.size() != scores_.size()) { std::cout << "CORRUPT names=" << names_.size() << " scores=" << scores_.size() << '\n'; return; }
        std::cout << "names=" << names_.size() << " scores=" << scores_.size();
        for (std::size_t i = 0; i < names_.size(); ++i) std::cout << ' ' << names_[i].s << ':' << scores_[i].v;
        std::cout << '\n';
    }
};

int main() {
    Roster r;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "budget") std::cin >> budget;
        else if (cmd == "add") {
            std::string n;
            int s;
            std::cin >> n >> s;
            Name name(n);
            Score score(s);
            try { r.add(name, score); std::cout << "added\n"; } catch (const std::runtime_error&) { std::cout << "failed\n"; }
        } else if (cmd == "show") r.show();
    }
}
```

```hint
After the first `push_back` succeeded, the only way to undo it without risking another exception is
`pop_back()`, which is no-throw. Arrange for it to run if, and only if, the second `push_back` throws.
```

```stdin
add ann 10
budget 1
add bob 20
show
```

```expected
added
failed
names=1 scores=1 ann:10
```

```stdin
budget 0
add x 1
budget 3
add y 2
add z 3
show
budget -1
add w 4
show
```

```expected hidden
failed
added
failed
names=1 scores=1 y:2
added
names=2 scores=2 y:2 w:4
```

```checks
must pop_back :: Roll back the first push_back with pop_back().
```
:::

:::exercise A vector with the strong guarantee {hard}
Implement the reallocation logic of `std::vector::push_back` yourself. `Vec<T>` manages raw storage
(`::operator new` and `::operator delete`, `std::construct_at`, `std::destroy_at`/`std::destroy_n`), starts
with capacity 0 and doubles it (0, 1, 2, 4, ...) when full. `push_back(const T& x)` must give the
**strong guarantee**:

- with spare capacity: copy-construct `x` at the end (if that throws, nothing changed);
- when full: allocate the new buffer; construct the **new element first** (copied from `x`, which may be
  one of the vector's own elements); then transfer the old elements with `std::move_if_noexcept`; if any
  construction throws, destroy everything constructed in the new buffer, free it and rethrow, leaving the
  vector untouched; only then destroy the old elements and free the old buffer.

`Vec` is not copyable. The test types `Safe` and `Risky` count copies and moves; their **copy**
constructors consume a global budget and throw when it's exhausted. `Safe`'s move constructor is
`noexcept`; `Risky`'s isn't, so a correct `Vec<Risky>` must copy when it reallocates.

Your `main` keeps a `Vec<Safe>` and a `Vec<Risky>` and runs: `budget K` (`-1` unlimited), `push S|R V`
(push a temporary `Safe(V)`/`Risky(V)`; print `ok` or `failed`), `pushself S|R I` (push a copy of element
`I` of the same vector, which may reallocate while the argument refers into it), `show S|R`
(`S [v1 v2 ...] size=N cap=C`), `stats` (`copies=C moves=M` since the last `stats`, then reset them).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <stdexcept>
#include <string>
#include <type_traits>
#include <utility>

int budget = -1;                 // copies allowed before one throws (-1: unlimited)
int copies = 0, moves = 0;

void spend() {
    if (budget == 0) throw std::runtime_error("injected copy failure");
    if (budget > 0) --budget;
}

struct Safe {                    // nothrow move
    int v;
    explicit Safe(int x) : v(x) {}
    Safe(const Safe& o) : v(o.v) { spend(); ++copies; }
    Safe(Safe&& o) noexcept : v(o.v) { ++moves; }
};

struct Risky {                   // move might throw (not noexcept)
    int v;
    explicit Risky(int x) : v(x) {}
    Risky(const Risky& o) : v(o.v) { spend(); ++copies; }
    Risky(Risky&& o) : v(o.v) { ++moves; }
};

template <class T>
class Vec {
    T* data_ = nullptr;
    std::size_t size_ = 0, cap_ = 0;

    static T* allocate(std::size_t n) { return static_cast<T*>(::operator new(n * sizeof(T))); }
    static void deallocate(T* p) noexcept { ::operator delete(p); }

public:
    Vec() = default;
    Vec(const Vec&) = delete;
    Vec& operator=(const Vec&) = delete;
    ~Vec() {
        std::destroy_n(data_, size_);
        deallocate(data_);
    }

    void push_back(const T& x) {
        if (size_ < cap_) {
            std::construct_at(data_ + size_, x);          // if this throws, nothing changed
            ++size_;
            return;
        }
        std::size_t new_cap = cap_ ? 2 * cap_ : 1;
        T* fresh = allocate(new_cap);
        std::size_t built = 0;
        try {
            std::construct_at(fresh + size_, x);           // first: x may refer to one of our elements
            try {
                for (; built < size_; ++built)
                    std::construct_at(fresh + built, std::move_if_noexcept(data_[built]));
            } catch (...) {
                std::destroy_at(fresh + size_);
                throw;
            }
        } catch (...) {
            std::destroy_n(fresh, built);
            deallocate(fresh);
            throw;                                         // old storage untouched: strong guarantee
        }
        std::destroy_n(data_, size_);                      // commit: nothing below can throw
        deallocate(data_);
        data_ = fresh;
        ++size_;
        cap_ = new_cap;
    }

    std::size_t size() const { return size_; }
    std::size_t capacity() const { return cap_; }
    const T& operator[](std::size_t i) const { return data_[i]; }
};

template <class T>
void show(const char* name, const Vec<T>& v) {
    std::cout << name << " [";
    for (std::size_t i = 0; i < v.size(); ++i) std::cout << (i ? " " : "") << v[i].v;
    std::cout << "] size=" << v.size() << " cap=" << v.capacity() << '\n';
}

template <class T>
void push(Vec<T>& v, const T& x) {
    try {
        v.push_back(x);
        std::cout << "ok\n";
    } catch (const std::runtime_error&) {
        std::cout << "failed\n";
    }
}

int main() {
    Vec<Safe> s;
    Vec<Risky> r;
    std::string cmd;
    while (std::cin >> cmd) {
        char which;
        if (cmd == "budget") std::cin >> budget;
        else if (cmd == "push") {
            int x;
            std::cin >> which >> x;
            if (which == 'S') push(s, Safe(x));
            else push(r, Risky(x));
        } else if (cmd == "pushself") {
            std::size_t i;
            std::cin >> which >> i;
            if (which == 'S') push(s, s[i]);
            else push(r, r[i]);
        } else if (cmd == "show") {
            std::cin >> which;
            if (which == 'S') show("S", s);
            else show("R", r);
        } else if (cmd == "stats") {
            std::cout << "copies=" << copies << " moves=" << moves << '\n';
            copies = moves = 0;
        }
    }
}
```

```hint
Order of operations on reallocation: `fresh = allocate(new_cap)`, then `construct_at(fresh + size_, x)`
**before** touching the old elements (if `x` is `data_[i]`, it must still be intact), then the transfer
loop. Keep a counter of how many elements you've built so the `catch` can `destroy_n` exactly those.
```

```hint
`std::move_if_noexcept(e)` returns `T&&` when `T`'s move constructor is `noexcept` (or `T` isn't
copyable) and `const T&` otherwise, so the same loop moves `Safe`s and copies `Risky`s.
```

```hint
Use `::operator new(n * sizeof(T))` for raw storage: `new T[n]` would default-construct `n` objects, and
these types have no default constructor anyway.
```

```stdin
push S 1
push S 2
push S 3
show S
stats
push R 1
push R 2
push R 3
show R
stats
```

```expected
ok
ok
ok
S [1 2 3] size=3 cap=4
copies=3 moves=3
ok
ok
ok
R [1 2 3] size=3 cap=4
copies=6 moves=0
```

```stdin
push R 1
push R 2
push R 3
push R 4
budget 1
push R 5
show R
budget 0
push S 1
show S
budget -1
push S 1
pushself S 0
pushself S 1
pushself S 2
show S
```

```expected hidden
ok
ok
ok
ok
failed
R [1 2 3 4] size=4 cap=4
failed
S [] size=0 cap=0
ok
ok
ok
ok
S [1 1 1 1] size=4 cap=4
```

```stdin
push S 5
push S 6
budget 1
push S 7
push S 8
show S
stats
budget 2
push R 9
push R 8
show R
budget -1
pushself R 0
show R
stats
```

```expected hidden
ok
ok
ok
failed
S [5 6 7] size=3 cap=4
copies=3 moves=3
ok
failed
R [9] size=1 cap=1
ok
R [9 9] size=2 cap=2
copies=4 moves=0
```

```checks
must move_if_noexcept :: Transfer elements with std::move_if_noexcept.
must operator\s+new :: Allocate raw storage with ::operator new.
mustnot std::vector :: Manage the storage yourself.
```
:::
