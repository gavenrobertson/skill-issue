---
title: Vector, String and STL Guarantees
summary: How std::vector separates allocation from construction, grows geometrically and keeps the strong exception guarantee, how small-string optimization works, the complexity and iterator-invalidation rules of the standard containers - and writing a vector and an SSO string yourself.
---

"Implement `std::vector`" is the single most common C++-specific coding question, because a correct
answer requires everything at once: raw memory, placement new, the rule of five, `noexcept`, exception
safety and amortized analysis. Interviewers rarely expect the full interface; they expect a small core
done **correctly**, and they ask about the parts you skipped.

## Inside std::vector

A vector is three pointers (24 bytes on x86-64): **begin**, **end of the constructed elements** and **end
of the allocation** (`capacity`). The key design idea is that **allocation and construction are
separate**: `reserve(100)` allocates raw memory for 100 elements but constructs none. So the
implementation never uses `new T[n]` (which would default-construct `n` objects); it uses:

```cpp
T* raw = static_cast<T*>(::operator new(cap * sizeof(T)));   // memory only (alignof(T) <= 16 assumed)
new (raw + i) T(std::forward<Args>(args)...);                // construct one element in place
raw[i].~T();                                                 // destroy one element
::operator delete(raw);                                      // free memory only
```

(`std::allocator<T>` and `std::allocator_traits` wrap exactly these steps; for over-aligned types use the
`std::align_val_t` overloads.)

**Growth.** When `size() == capacity()`, `push_back` allocates a bigger buffer, **relocates** the elements,
destroys the old ones and frees the old buffer. Growing by a constant **factor** (2 in libstdc++ and libc++,
1.5 in MSVC) makes `push_back` amortized `O(1)`: the copies done by all reallocations up to size `n` sum to
less than `2n`. Growing by a constant **amount** would make it `O(n)` per push. That is the classic
analysis question.

```cpp run
#include <iostream>
#include <vector>

int main() {
    std::vector<int> v;
    std::size_t last = 0;
    std::cout << "capacities:";
    for (int i = 0; i < 20; ++i) {
        v.push_back(i);
        if (v.capacity() != last) std::cout << ' ' << (last = v.capacity());
    }
    std::cout << "\nsizeof(vector<int>) " << sizeof(v) << " (x86-64)\n";
}
```

```output
capacities: 1 2 4 8 16 32
sizeof(vector<int>) 24 (x86-64)
```

**Exception safety.** `push_back` gives the **strong guarantee**: if it throws, the vector is unchanged. A
correct reallocation therefore (1) allocates the new buffer, (2) constructs the **new** element in it,
(3) relocates the old elements with `std::move_if_noexcept`, and if anything throws, destroys what it built
in the new buffer, frees it and rethrows, leaving the old buffer untouched; (4) only then destroys and frees
the old buffer. Constructing the new element **before** relocating also makes `v.push_back(v[0])` correct,
the aliasing trap: if you relocated first, `v[0]` would refer to a moved-from or destroyed object.

## Small-string optimization

Most strings are short, and a heap allocation per short string is expensive. **SSO** stores short strings
inside the string object itself, reusing the space that would hold the heap pointer and capacity. In
libstdc++, `std::string` is 32 bytes: a pointer, a size, and a 16-byte union holding either the capacity or
up to 15 characters plus the terminator; the pointer points at the internal buffer when the string is
small. libc++ squeezes 22 characters into 24 bytes by using a bit of the size field as the "is long" flag.

Consequences interviewers like:

- `std::string{}.capacity()` is 15 on libstdc++ and moving a short string **copies** its characters (there
  is no pointer to steal), so a moved-from short string is still cheap but not free.
- `std::string_view` or `const std::string&` parameters avoid copies; SSO doesn't make copies free beyond
  15 characters.
- Pointers into a string's buffer are invalidated by moving the string when it is small.

## Complexities and iterator invalidation

You will be asked for these, and "it's `O(1)`" is only half an answer without "amortized" or "average".

| Container | Lookup | Insert / erase | Notes |
| --- | --- | --- | --- |
| `vector` | `O(1)` index | end: amortized `O(1)`; middle: `O(n)` | contiguous |
| `deque` | `O(1)` index | both ends `O(1)`; middle `O(n)` | blocks of elements |
| `list` | `O(n)` | `O(1)` given an iterator | `splice` is `O(1)` |
| `map` / `set` | `O(log n)` | `O(log n)` | red-black tree, ordered |
| `unordered_map` | average `O(1)`, worst `O(n)` | average `O(1)`, rehash `O(n)` | node-based buckets |
| `priority_queue` | `top` `O(1)` | `O(log n)` | heap on a vector |

Iterator invalidation, the rules you must know without looking them up:

| Container | `insert` / `push_back` | `erase` |
| --- | --- | --- |
| `vector`, `string` | **all** if reallocation happens; otherwise those at or after the insertion point | those at or after the erased element |
| `deque` | **all iterators** (references survive for insertion at either end) | at the ends: only the erased; middle: all |
| `list`, `map`, `set` | **none** | only the erased element |
| `unordered_*` | all iterators if a **rehash** happens (references and pointers survive) | only the erased element |

Hence the loop every interviewer wants to see when erasing during iteration of a node-based container:

```cpp
for (auto it = m.begin(); it != m.end();) {
    if (shouldRemove(*it)) it = m.erase(it);     // erase returns the next valid iterator
    else ++it;
}
```

and for vectors, the erase-remove idiom, which C++20 spells `std::erase_if(v, pred)`: `O(n)` total
instead of `O(n^2)` for repeated `erase`.

:::quiz
`std::vector<int> v{1, 2, 3}; int& r = v[0]; auto it = v.begin(); v.reserve(100);` Which are still
valid afterwards?

- [ ] Both `r` and `it`
- [ ] Only `r`
- [x] Neither, if `reserve` reallocated (it does here, since 100 > capacity)
- [ ] Only `it`

Reallocation moves the elements to a new buffer, so every reference, pointer and iterator into the old one
dangles.
:::

:::quiz
Why does `std::vector` grow by a factor instead of by a fixed amount like 1000 elements?

- [ ] To reduce memory fragmentation
- [x] With a factor, the total relocation work up to `n` elements is `O(n)`, so `push_back` is amortized
  `O(1)`; with a fixed step it is `O(n^2)` total
- [ ] Because `operator new` only allocates powers of two
- [ ] It doesn't; it grows by exactly one element and relies on `realloc`

Doubling: relocations cost `1 + 2 + 4 + ... < 2n`. A fixed step `k`: `k + 2k + 3k + ...`, about
`n^2 / 2k`.
:::

:::exercise Erase while iterating {easy}
Read a word-count table into a `std::map<std::string, int>` and a list of numbers into a
`std::vector<int>`. Remove every map entry whose count is below `T` **while iterating** the map, and remove
every vector element divisible by `D` with the erase-remove idiom or `std::erase_if`.

**Input:** `T D`, then `n` and `n` lines `word count`, then `m` and `m` integers.

**Output:** the remaining map entries as `word=count` separated by spaces on one line, then the remaining
numbers separated by spaces on the next line (empty lines if nothing is left).

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    int t, d, n, m;
    std::cin >> t >> d >> n;
    std::map<std::string, int> counts;
    for (int i = 0; i < n; ++i) {
        std::string w;
        int c;
        std::cin >> w >> c;
        counts[w] = c;
    }
    std::cin >> m;
    std::vector<int> v(m);
    for (auto& x : v) std::cin >> x;
    // TODO: remove the entries and elements
    bool first = true;
    for (const auto& [w, c] : counts) { std::cout << (first ? "" : " ") << w << '=' << c; first = false; }
    std::cout << '\n';
    first = true;
    for (int x : v) { std::cout << (first ? "" : " ") << x; first = false; }
    std::cout << '\n';
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    int t, d, n, m;
    std::cin >> t >> d >> n;
    std::map<std::string, int> counts;
    for (int i = 0; i < n; ++i) {
        std::string w;
        int c;
        std::cin >> w >> c;
        counts[w] = c;
    }
    std::cin >> m;
    std::vector<int> v(m);
    for (auto& x : v) std::cin >> x;
    for (auto it = counts.begin(); it != counts.end();) {
        if (it->second < t) it = counts.erase(it);
        else ++it;
    }
    std::erase_if(v, [d](int x) { return x % d == 0; });
    bool first = true;
    for (const auto& [w, c] : counts) { std::cout << (first ? "" : " ") << w << '=' << c; first = false; }
    std::cout << '\n';
    first = true;
    for (int x : v) { std::cout << (first ? "" : " ") << x; first = false; }
    std::cout << '\n';
}
```

```hint
`it = counts.erase(it)` returns the iterator after the erased element; only increment when you did
**not** erase.
```

```hint
`std::erase_if(v, pred)` (C++20) or `v.erase(std::remove_if(v.begin(), v.end(), pred), v.end())`.
Careful with negative numbers: `-4 % 2 == 0` is still true.
```

```checks
must \.erase\s*\( :: Erase from the map with erase(it) while iterating.
```

```stdin
2 3
4
apple 5
kiwi 1
pear 2
fig 0
6
1 3 4 6 7 9
```

```expected
apple=5 pear=2
1 4 7
```

```stdin
10 1
2
a 1
b 2
3
-1 0 5
```

```expected hidden


```
:::

:::exercise Write a vector {hard}
Implement `Vector<T>` with separate allocation and construction: `push_back(const T&)`,
`push_back(T&&)`, `emplace_back(args...)`, `pop_back`, `reserve`, `size`, `capacity`, `operator[]`, a
destructor, and no copying of the vector itself (delete the copy operations).

Rules the tests check:

- capacity grows `0 -> 1 -> 2 -> 4 -> 8 ...` (double, starting at 1); `reserve(n)` with `n > capacity`
  reallocates to exactly `n`, otherwise does nothing
- when reallocating, construct the new element first, then relocate the old elements with
  `std::move_if_noexcept`
- **strong guarantee**: if any construction throws, the vector is unchanged and nothing leaks
- never default-construct elements that aren't in use (use `::operator new` and placement new)

The harness uses two element types: `Fast` (noexcept move) in vector `a` and `Slow` (move **not**
noexcept) in vector `b`. Both count copies, moves and live objects, and a copy can be told to throw.

**Input commands** (`V` is `a` or `b`): `push V ID` (push an lvalue), `pushr V ID` (push an rvalue),
`emplace V ID`, `pop V`, `reserve V N`, `failcopy K` (the `K`-th copy from now on throws), `print V`
(`V size S cap C: ids...`), `stats` (`copies X moves Y live Z`). A failed command prints `V failed`.

```cpp starter
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

struct Counters { int copies = 0, moves = 0, live = 0, failAt = 0; } counters;

template <bool NoexceptMove>
struct Elem {
    int id;
    explicit Elem(int i) : id(i) { ++counters.live; }
    Elem(const Elem& o) : id(o.id) {
        if (counters.failAt > 0 && --counters.failAt == 0) throw std::runtime_error("copy failed");
        ++counters.copies;
        ++counters.live;
    }
    Elem(Elem&& o) noexcept(NoexceptMove) : id(o.id) { ++counters.moves; ++counters.live; }
    Elem& operator=(const Elem&) = delete;
    ~Elem() { --counters.live; }
};
using Fast = Elem<true>;
using Slow = Elem<false>;

template <class T>
class Vector {
public:
    Vector() = default;
    // TODO: destructor, deleted copies
    void push_back(const T& x) { emplace_back(x); }
    void push_back(T&& x) { emplace_back(std::move(x)); }
    template <class... Args>
    T& emplace_back(Args&&...) { throw std::logic_error("not implemented"); }
    void pop_back() {}
    void reserve(std::size_t) {}
    std::size_t size() const { return size_; }
    std::size_t capacity() const { return cap_; }
    T& operator[](std::size_t i) { return data_[i]; }

private:
    T* data_ = nullptr;
    std::size_t size_ = 0, cap_ = 0;
};

template <class T>
void run(Vector<T>& v, const std::string& cmd, char name) {
    try {
        if (cmd == "push") { int id; std::cin >> id; T x(id); v.push_back(x); }
        else if (cmd == "pushr") { int id; std::cin >> id; v.push_back(T(id)); }
        else if (cmd == "emplace") { int id; std::cin >> id; v.emplace_back(id); }
        else if (cmd == "pop") v.pop_back();
        else if (cmd == "reserve") { std::size_t n; std::cin >> n; v.reserve(n); }
        else if (cmd == "print") {
            std::cout << name << " size " << v.size() << " cap " << v.capacity() << ':';
            for (std::size_t i = 0; i < v.size(); ++i) std::cout << ' ' << v[i].id;
            std::cout << '\n';
        }
    } catch (const std::exception&) {
        std::cout << name << " failed\n";
    }
    counters.failAt = 0;
}

int main() {
    {
        Vector<Fast> a;
        Vector<Slow> b;
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "failcopy") { std::cin >> counters.failAt; continue; }
            if (cmd == "stats") {
                std::cout << "copies " << counters.copies << " moves " << counters.moves << " live " << counters.live << '\n';
                continue;
            }
            char v;
            std::cin >> v;
            if (v == 'a') run(a, cmd, 'a');
            else run(b, cmd, 'b');
        }
    }
    std::cout << "at exit live " << counters.live << '\n';
}
```

```cpp solution
#include <iostream>
#include <new>
#include <stdexcept>
#include <string>
#include <utility>

struct Counters { int copies = 0, moves = 0, live = 0, failAt = 0; } counters;

template <bool NoexceptMove>
struct Elem {
    int id;
    explicit Elem(int i) : id(i) { ++counters.live; }
    Elem(const Elem& o) : id(o.id) {
        if (counters.failAt > 0 && --counters.failAt == 0) throw std::runtime_error("copy failed");
        ++counters.copies;
        ++counters.live;
    }
    Elem(Elem&& o) noexcept(NoexceptMove) : id(o.id) { ++counters.moves; ++counters.live; }
    Elem& operator=(const Elem&) = delete;
    ~Elem() { --counters.live; }
};
using Fast = Elem<true>;
using Slow = Elem<false>;

template <class T>
class Vector {
public:
    Vector() = default;
    Vector(const Vector&) = delete;
    Vector& operator=(const Vector&) = delete;
    ~Vector() {
        clear();
        ::operator delete(data_);
    }

    void push_back(const T& x) { emplace_back(x); }
    void push_back(T&& x) { emplace_back(std::move(x)); }

    template <class... Args>
    T& emplace_back(Args&&... args) {
        if (size_ < cap_) {
            new (data_ + size_) T(std::forward<Args>(args)...);
        } else {
            std::size_t newCap = cap_ ? 2 * cap_ : 1;
            T* fresh = allocate(newCap);
            try {
                new (fresh + size_) T(std::forward<Args>(args)...);   // new element first (aliasing-safe)
            } catch (...) {
                ::operator delete(fresh);
                throw;
            }
            try {
                relocate(fresh);
            } catch (...) {
                fresh[size_].~T();
                ::operator delete(fresh);
                throw;
            }
            replaceBuffer(fresh, newCap);
        }
        return data_[size_++];
    }

    void pop_back() { data_[--size_].~T(); }

    void reserve(std::size_t n) {
        if (n <= cap_) return;
        T* fresh = allocate(n);
        try {
            relocate(fresh);
        } catch (...) {
            ::operator delete(fresh);
            throw;
        }
        replaceBuffer(fresh, n);
    }

    void clear() noexcept {
        while (size_) data_[--size_].~T();
    }
    std::size_t size() const noexcept { return size_; }
    std::size_t capacity() const noexcept { return cap_; }
    T& operator[](std::size_t i) { return data_[i]; }

private:
    static T* allocate(std::size_t n) { return static_cast<T*>(::operator new(n * sizeof(T))); }

    // Move-or-copy the current elements into `fresh`; on failure destroy what was built and rethrow.
    void relocate(T* fresh) {
        std::size_t built = 0;
        try {
            for (; built < size_; ++built) new (fresh + built) T(std::move_if_noexcept(data_[built]));
        } catch (...) {
            while (built) fresh[--built].~T();
            throw;
        }
    }

    void replaceBuffer(T* fresh, std::size_t newCap) noexcept {
        for (std::size_t i = 0; i < size_; ++i) data_[i].~T();
        ::operator delete(data_);
        data_ = fresh;
        cap_ = newCap;
    }

    T* data_ = nullptr;
    std::size_t size_ = 0, cap_ = 0;
};

template <class T>
void run(Vector<T>& v, const std::string& cmd, char name) {
    try {
        if (cmd == "push") { int id; std::cin >> id; T x(id); v.push_back(x); }
        else if (cmd == "pushr") { int id; std::cin >> id; v.push_back(T(id)); }
        else if (cmd == "emplace") { int id; std::cin >> id; v.emplace_back(id); }
        else if (cmd == "pop") v.pop_back();
        else if (cmd == "reserve") { std::size_t n; std::cin >> n; v.reserve(n); }
        else if (cmd == "print") {
            std::cout << name << " size " << v.size() << " cap " << v.capacity() << ':';
            for (std::size_t i = 0; i < v.size(); ++i) std::cout << ' ' << v[i].id;
            std::cout << '\n';
        }
    } catch (const std::exception&) {
        std::cout << name << " failed\n";
    }
    counters.failAt = 0;
}

int main() {
    {
        Vector<Fast> a;
        Vector<Slow> b;
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "failcopy") { std::cin >> counters.failAt; continue; }
            if (cmd == "stats") {
                std::cout << "copies " << counters.copies << " moves " << counters.moves << " live " << counters.live << '\n';
                continue;
            }
            char v;
            std::cin >> v;
            if (v == 'a') run(a, cmd, 'a');
            else run(b, cmd, 'b');
        }
    }
    std::cout << "at exit live " << counters.live << '\n';
}
```

```hint
Keep `T* data_`, `size_` and `cap_`. Allocate raw memory with `::operator new(n * sizeof(T))`, construct
with placement new `new (data_ + i) T(...)`, destroy with `data_[i].~T()`, free with `::operator delete`.
```

```hint
Reallocation in four steps: allocate the new buffer; construct the new element at index `size_` in it;
relocate the old elements with `std::move_if_noexcept` (a `Slow` element will be **copied**, a `Fast` one
moved); then destroy the old elements and free the old buffer. Wrap steps 2 and 3 in `try`/`catch` that
undoes what they built, frees the new buffer and rethrows.
```

```hint
The harness resets the "fail on the K-th copy" counter after every command, so a failure only affects the
command right after `failcopy`.
```

```checks
mustnot std::vector :: Manage the storage yourself.
must move_if_noexcept :: Relocate with std::move_if_noexcept.
must operator\s+new :: Allocate raw memory with operator new.
```

```stdin
push a 1
push a 2
push a 3
print a
stats
push b 1
push b 2
push b 3
print b
stats
```

```expected
a size 3 cap 4: 1 2 3
copies 3 moves 3 live 3
b size 3 cap 4: 1 2 3
copies 9 moves 3 live 6
at exit live 0
```

```stdin
emplace b 1
emplace b 2
failcopy 2
emplace b 3
print b
stats
reserve b 10
pushr b 4
print b
pop b
print b
stats
```

```expected
b failed
b size 2 cap 2: 1 2
copies 2 moves 0 live 2
b size 3 cap 10: 1 2 4
b size 2 cap 10: 1 2
copies 4 moves 1 live 2
at exit live 0
```

```stdin
pushr a 5
reserve a 3
reserve a 2
emplace a 6
emplace a 7
emplace a 8
print a
failcopy 1
push a 9
print a
stats
failcopy 1
push b 9
print b
stats
```

```expected hidden
a size 4 cap 6: 5 6 7 8
a failed
a size 4 cap 6: 5 6 7 8
copies 0 moves 5 live 4
b failed
b size 0 cap 0:
copies 0 moves 5 live 4
at exit live 0
```
:::

:::exercise Small-string optimization {hard}
Implement `SsoString`: strings of up to **15** characters are stored inside the object (no allocation);
longer ones on the heap. All heap memory must come from the provided `allocate` / `release` functions.

Rules (they define what `show` prints):

- A small string has capacity `15`. Building a string of length `n > 15` from text allocates exactly
  `n + 1` bytes and has capacity `n`.
- `append`: if the new length fits the current capacity, append in place. Otherwise the new capacity is
  `max(2 * old capacity, new length)`, allocated as capacity `+ 1` bytes.
- Copy construction and copy assignment produce a string whose capacity is `15` if the length is `<= 15`,
  otherwise exactly the length. Self-assignment must work.
- Move construction and move assignment steal the heap buffer if there is one (no allocation), otherwise
  copy the inline characters. The moved-from string becomes empty and small.

**Input commands** (slots `s0..s9`, initially empty): `set I TEXT` (`s[I] = SsoString(TEXT)`),
`append I TEXT`, `copy I J` (`s[I] = s[J]`), `move I J` (`s[I] = std::move(s[J])`), `show I`
(`sI "TEXT" size N cap C small|heap`), `stats` (`allocations A live L`). `TEXT` is one word, or `_` for
the empty string.

```cpp starter
#include <cstddef>
#include <cstring>
#include <iostream>
#include <string>
#include <utility>

static int allocations = 0, liveBlocks = 0;
char* allocate(std::size_t bytes) { ++allocations; ++liveBlocks; return new char[bytes]; }
void release(char* p) { --liveBlocks; delete[] p; }

class SsoString {
public:
    SsoString() = default;
    explicit SsoString(const char* s) : s_(s) {}
    void append(const char* s) { s_ += s; }
    std::size_t size() const { return s_.size(); }
    std::size_t capacity() const { return s_.capacity(); }
    bool isSmall() const { return true; }
    const char* c_str() const { return s_.c_str(); }
private:
    std::string s_;   // TODO: replace with your own representation
};

int main() {
    {
        SsoString s[10];
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "stats") { std::cout << "allocations " << allocations << " live " << liveBlocks << '\n'; continue; }
            int i;
            std::cin >> i;
            std::string arg;
            if (cmd == "set") { std::cin >> arg; if (arg == "_") arg.clear(); s[i] = SsoString(arg.c_str()); }
            else if (cmd == "append") { std::cin >> arg; if (arg == "_") arg.clear(); s[i].append(arg.c_str()); }
            else if (cmd == "copy") { int j; std::cin >> j; s[i] = s[j]; }
            else if (cmd == "move") { int j; std::cin >> j; s[i] = std::move(s[j]); }
            else if (cmd == "show") {
                std::cout << 's' << i << " \"" << s[i].c_str() << "\" size " << s[i].size() << " cap "
                          << s[i].capacity() << (s[i].isSmall() ? " small" : " heap") << '\n';
            }
        }
    }
    std::cout << "at exit live " << liveBlocks << '\n';
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <cstring>
#include <iostream>
#include <string>
#include <utility>

static int allocations = 0, liveBlocks = 0;
char* allocate(std::size_t bytes) { ++allocations; ++liveBlocks; return new char[bytes]; }
void release(char* p) { --liveBlocks; delete[] p; }

class SsoString {
    static constexpr std::size_t kInline = 15;

public:
    SsoString() noexcept { buf_[0] = '\0'; }
    explicit SsoString(const char* s) { assign(s, std::strlen(s)); }
    SsoString(const SsoString& o) { assign(o.data_, o.size_); }
    SsoString(SsoString&& o) noexcept { steal(o); }
    SsoString& operator=(const SsoString& o) {
        if (this != &o) {
            SsoString tmp(o);
            *this = std::move(tmp);
        }
        return *this;
    }
    SsoString& operator=(SsoString&& o) noexcept {
        if (this != &o) {
            freeHeap();
            steal(o);
        }
        return *this;
    }
    ~SsoString() { freeHeap(); }

    void append(const char* s) {
        std::size_t extra = std::strlen(s), need = size_ + extra;
        if (need > cap_) {
            std::size_t newCap = std::max(2 * cap_, need);
            char* fresh = allocate(newCap + 1);
            std::memcpy(fresh, data_, size_);
            freeHeap();
            data_ = fresh;
            cap_ = newCap;
        }
        std::memcpy(data_ + size_, s, extra);
        size_ = need;
        data_[size_] = '\0';
    }
    std::size_t size() const noexcept { return size_; }
    std::size_t capacity() const noexcept { return cap_; }
    bool isSmall() const noexcept { return data_ == buf_; }
    const char* c_str() const noexcept { return data_; }

private:
    void assign(const char* s, std::size_t n) {   // only called on a fresh object
        if (n <= kInline) {
            data_ = buf_;
            cap_ = kInline;
        } else {
            data_ = allocate(n + 1);
            cap_ = n;
        }
        std::memcpy(data_, s, n);
        data_[n] = '\0';
        size_ = n;
    }
    void steal(SsoString& o) noexcept {
        if (o.isSmall()) {
            std::memcpy(buf_, o.buf_, o.size_ + 1);
            data_ = buf_;
        } else {
            data_ = o.data_;
        }
        size_ = o.size_;
        cap_ = o.cap_;
        o.data_ = o.buf_;
        o.size_ = 0;
        o.cap_ = kInline;
        o.buf_[0] = '\0';
    }
    void freeHeap() noexcept {
        if (!isSmall()) release(data_);
        data_ = buf_;
        cap_ = kInline;
    }

    char* data_ = buf_;           // points at buf_ when small
    std::size_t size_ = 0;
    std::size_t cap_ = kInline;
    char buf_[kInline + 1];
};

int main() {
    {
        SsoString s[10];
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "stats") { std::cout << "allocations " << allocations << " live " << liveBlocks << '\n'; continue; }
            int i;
            std::cin >> i;
            std::string arg;
            if (cmd == "set") { std::cin >> arg; if (arg == "_") arg.clear(); s[i] = SsoString(arg.c_str()); }
            else if (cmd == "append") { std::cin >> arg; if (arg == "_") arg.clear(); s[i].append(arg.c_str()); }
            else if (cmd == "copy") { int j; std::cin >> j; s[i] = s[j]; }
            else if (cmd == "move") { int j; std::cin >> j; s[i] = std::move(s[j]); }
            else if (cmd == "show") {
                std::cout << 's' << i << " \"" << s[i].c_str() << "\" size " << s[i].size() << " cap "
                          << s[i].capacity() << (s[i].isSmall() ? " small" : " heap") << '\n';
            }
        }
    }
    std::cout << "at exit live " << liveBlocks << '\n';
}
```

```hint
Representation: `char* data_` (points either at an inline `char buf_[16]` or at a heap block), `size_`,
`cap_`. "Small" simply means `data_ == buf_`. Careful: the default member initializer `data_ = buf_` must
be re-established in every constructor path, and a **move** must re-point `data_` at its **own** `buf_`
when the source is small (copying the pointer would point into the other object).
```

```hint
Move assignment: free your own heap buffer (if any), then steal. Copy assignment: copy into a temporary,
then move-assign it, which also handles self-assignment with the `this != &o` check.
```

```checks
mustnot std::string\s+s_ :: Replace the std::string member with your own representation.
```

```stdin
set 0 hello
show 0
append 0 _world
show 0
append 0 !!!!!
show 0
stats
```

```expected
s0 "hello" size 5 cap 15 small
s0 "hello_world" size 11 cap 15 small
s0 "hello_world!!!!!" size 16 cap 30 heap
allocations 1 live 1
at exit live 0
```

```stdin
set 1 abcdefghijklmnopqrstuvwxyz
show 1
copy 2 1
show 2
move 3 1
show 1
show 3
stats
copy 3 3
move 3 3
show 3
set 3 _
show 3
stats
```

```expected
s1 "abcdefghijklmnopqrstuvwxyz" size 26 cap 26 heap
s2 "abcdefghijklmnopqrstuvwxyz" size 26 cap 26 heap
s1 "" size 0 cap 15 small
s3 "abcdefghijklmnopqrstuvwxyz" size 26 cap 26 heap
allocations 2 live 2
s3 "abcdefghijklmnopqrstuvwxyz" size 26 cap 26 heap
s3 "" size 0 cap 15 small
allocations 2 live 1
at exit live 0
```

```stdin
set 0 fifteen_chars_x
show 0
append 0 y
show 0
set 1 short
copy 0 1
show 0
move 2 1
show 2
show 1
append 2 _plus_more_than_thirty_characters_here
show 2
stats
```

```expected hidden
s0 "fifteen_chars_x" size 15 cap 15 small
s0 "fifteen_chars_xy" size 16 cap 30 heap
s0 "short" size 5 cap 15 small
s2 "short" size 5 cap 15 small
s1 "" size 0 cap 15 small
s2 "short_plus_more_than_thirty_characters_here" size 43 cap 43 heap
allocations 2 live 1
at exit live 0
```
:::
