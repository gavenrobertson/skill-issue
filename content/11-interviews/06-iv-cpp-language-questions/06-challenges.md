---
title: "The C++ Knowledge Round: Challenges"
summary: A timed 75-minute implementation round - std::any with a small buffer and no RTTI, a thread pool returning futures, a copy-on-write string, and a move-only function wrapper - each with the follow-up question you would get next.
---

## The round

Some companies (trading firms, compiler and database teams, game studios) run a dedicated **"implement
this standard library piece"** round. Budget **75 minutes for the four problems**: roughly 15 minutes each,
plus time to test. As in a real interview, talk through the invariants before writing code: what state the
object has, what each special member does to it, and what happens if a constructor throws.

Each problem ends with a **Follow-up:** paragraph: the question you'd be asked in the last minutes. Be
ready to answer it in a few sentences.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
auto p = std::make_shared<int>(1);
auto q = p;
std::weak_ptr<int> w = q;
auto r = std::move(q);
std::cout << p.use_count() << w.use_count() << (q ? 1 : 0);
```

- [ ] `330`
- [x] `220`
- [ ] `231`
- [ ] `320`

Moving `q` into `r` transfers ownership without changing the count: `p` and `r` own the int (2), the weak
pointer doesn't count, and `q` is now empty.
:::

:::quiz
What does this print?

```cpp
std::vector<bool> v{true, true};
auto x = v[0];
x = false;
std::cout << v[0] << v[1];
```

- [ ] `11`
- [x] `01`
- [ ] `00`
- [ ] It doesn't compile

`std::vector<bool>` is specialized to pack bits, so `operator[]` returns a **proxy** object
(`std::vector<bool>::reference`), not a `bool&`. `auto` deduces the proxy, and assigning to it writes
through to the bit. With `std::vector<char>` or `bool x = v[0]` the vector would be unchanged.
:::

## Problems

:::exercise Any with a small buffer {hard}
Implement `Any`, a type-erased container for one value of any copyable type, like `std::any`, **without
RTTI** (`typeid` is not allowed).

- Values whose type has `sizeof <= 16`, `alignof <= 8` and a `noexcept` move constructor are stored
  **inline** in a 16-byte buffer; others on the heap, allocated with the provided `heapNew<T>` and freed
  with `heapDelete<T>`.
- Copy construction and assignment deep-copy the value. Move construction and assignment transfer it and
  leave the source **empty** (for inline values, by move-constructing into the target and destroying the
  source).
- `anyCast<T>(Any*)` returns a `T*` or `nullptr`; `anyCast<T>(Any&)` returns `T&` or throws `BadAnyCast`.
- `reset()`, `hasValue()`, `isInline()`.

**Input commands** (slots `a0..a4`): `int I V`, `str I S`, `pair I A B` (a `Pair{long long a, b;}`, 16
bytes), `big I SEED` (a `Big` holding 8 `long long`s `SEED..SEED+7`), `copy I J` (`a[I] = a[J]`),
`move I J`, `reset I`, `show I` (`aI: int V (inline)`, `aI: string S (heap)`, `aI: pair A B (inline)`,
`aI: big sum S (heap)` or `aI: empty`), `cast I T` with `T` in `int str pair big` (prints `ok` or
`bad cast`), `stats` (`heap live N`). At the end it prints `end` and the final `stats`.

**Follow-up:** "How does your type check work without `typeid`, and is it safe across shared libraries?"
Each type `T` gets its own static function table (or a static tag object); comparing its **address**
identifies the type. Across shared-library boundaries the same `T` can end up with two copies of that static
(templates instantiated in both libraries, hidden visibility), so the comparison can fail. That is why
`std::any` implementations fall back to comparing `typeid` when RTTI is available.

```cpp starter
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>

static int heapLive = 0;
template <class T, class... Args>
T* heapNew(Args&&... args) { ++heapLive; return new T(std::forward<Args>(args)...); }
template <class T>
void heapDelete(T* p) { --heapLive; delete p; }

struct Pair { long long a, b; };
struct Big { long long v[8]; };

struct BadAnyCast : std::exception {
    const char* what() const noexcept override { return "bad any cast"; }
};

class Any {
public:
    Any() = default;
    template <class T> explicit Any(T) {}
    bool hasValue() const { return false; }
    bool isInline() const { return false; }
    void reset() {}
};

template <class T> T* anyCast(Any*) { return nullptr; }
template <class T> T& anyCast(Any& a) { if (T* p = anyCast<T>(&a)) return *p; throw BadAnyCast(); }

void show(int i, Any& a) {
    std::cout << 'a' << i << ": ";
    const char* where = a.isInline() ? " (inline)\n" : " (heap)\n";
    if (int* p = anyCast<int>(&a)) std::cout << "int " << *p << where;
    else if (std::string* p = anyCast<std::string>(&a)) std::cout << "string " << *p << where;
    else if (Pair* p = anyCast<Pair>(&a)) std::cout << "pair " << p->a << ' ' << p->b << where;
    else if (Big* p = anyCast<Big>(&a)) {
        long long s = 0;
        for (long long x : p->v) s += x;
        std::cout << "big sum " << s << where;
    } else std::cout << "empty\n";
}

int main() {
    {
        Any a[5];
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "stats") { std::cout << "heap live " << heapLive << '\n'; continue; }
            int i;
            std::cin >> i;
            if (cmd == "int") { int v; std::cin >> v; a[i] = Any(v); }
            else if (cmd == "str") { std::string s; std::cin >> s; a[i] = Any(s); }
            else if (cmd == "pair") { long long x, y; std::cin >> x >> y; a[i] = Any(Pair{x, y}); }
            else if (cmd == "big") {
                long long seed; std::cin >> seed;
                Big b;
                for (int k = 0; k < 8; ++k) b.v[k] = seed + k;
                a[i] = Any(b);
            }
            else if (cmd == "copy") { int j; std::cin >> j; a[i] = a[j]; }
            else if (cmd == "move") { int j; std::cin >> j; a[i] = std::move(a[j]); }
            else if (cmd == "reset") a[i].reset();
            else if (cmd == "show") show(i, a[i]);
            else if (cmd == "cast") {
                std::string t; std::cin >> t;
                try {
                    if (t == "int") anyCast<int>(a[i]);
                    else if (t == "str") anyCast<std::string>(a[i]);
                    else if (t == "pair") anyCast<Pair>(a[i]);
                    else anyCast<Big>(a[i]);
                    std::cout << "ok\n";
                } catch (const BadAnyCast&) { std::cout << "bad cast\n"; }
            }
        }
        std::cout << "end\n";
    }
    std::cout << "heap live " << heapLive << '\n';
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <new>
#include <stdexcept>
#include <string>
#include <type_traits>
#include <utility>

static int heapLive = 0;
template <class T, class... Args>
T* heapNew(Args&&... args) { ++heapLive; return new T(std::forward<Args>(args)...); }
template <class T>
void heapDelete(T* p) { --heapLive; delete p; }

struct Pair { long long a, b; };
struct Big { long long v[8]; };

struct BadAnyCast : std::exception {
    const char* what() const noexcept override { return "bad any cast"; }
};

class Any {
    static constexpr std::size_t kSize = 16;

    template <class T>
    static constexpr bool fitsInline =
        sizeof(T) <= kSize && alignof(T) <= 8 && std::is_nothrow_move_constructible_v<T>;

    struct Ops {
        void (*destroy)(Any&) noexcept;
        void (*copy)(const Any& from, Any& to);
        void (*move)(Any& from, Any& to) noexcept;   // to is empty; from becomes empty
        bool isInline;
    };

    template <class T>
    static T* inlinePtr(Any& a) { return std::launder(reinterpret_cast<T*>(a.buf_)); }

    template <class T>
    static const Ops* opsFor() {
        static const Ops ops = [] {
            if constexpr (fitsInline<T>) {
                return Ops{
                    [](Any& a) noexcept { inlinePtr<T>(a)->~T(); },
                    [](const Any& from, Any& to) {
                        ::new (static_cast<void*>(to.buf_)) T(*inlinePtr<T>(const_cast<Any&>(from)));
                    },
                    [](Any& from, Any& to) noexcept {
                        ::new (static_cast<void*>(to.buf_)) T(std::move(*inlinePtr<T>(from)));
                        inlinePtr<T>(from)->~T();
                    },
                    true};
            } else {
                return Ops{
                    [](Any& a) noexcept { heapDelete(static_cast<T*>(a.heap_)); },
                    [](const Any& from, Any& to) { to.heap_ = heapNew<T>(*static_cast<const T*>(from.heap_)); },
                    [](Any& from, Any& to) noexcept { to.heap_ = std::exchange(from.heap_, nullptr); },
                    false};
            }
        }();
        return &ops;   // one distinct address per type: our type identity
    }

public:
    Any() noexcept = default;

    template <class V, class T = std::decay_t<V>,
              class = std::enable_if_t<!std::is_same_v<T, Any>>>
    explicit Any(V&& value) {
        if constexpr (fitsInline<T>) ::new (static_cast<void*>(buf_)) T(std::forward<V>(value));
        else heap_ = heapNew<T>(std::forward<V>(value));
        ops_ = opsFor<T>();
    }
    Any(const Any& o) {
        if (o.ops_) {
            o.ops_->copy(o, *this);
            ops_ = o.ops_;      // only after the copy succeeded
        }
    }
    Any(Any&& o) noexcept {
        if (o.ops_) {
            o.ops_->move(o, *this);
            ops_ = std::exchange(o.ops_, nullptr);
        }
    }
    Any& operator=(const Any& o) {
        if (this != &o) {
            Any tmp(o);
            *this = std::move(tmp);
        }
        return *this;
    }
    Any& operator=(Any&& o) noexcept {
        if (this != &o) {
            reset();
            if (o.ops_) {
                o.ops_->move(o, *this);
                ops_ = std::exchange(o.ops_, nullptr);
            }
        }
        return *this;
    }
    ~Any() { reset(); }

    void reset() noexcept {
        if (ops_) {
            ops_->destroy(*this);
            ops_ = nullptr;
        }
    }
    bool hasValue() const noexcept { return ops_ != nullptr; }
    bool isInline() const noexcept { return ops_ && ops_->isInline; }

    template <class T>
    friend T* anyCast(Any* a) noexcept {
        if (!a || a->ops_ != opsFor<T>()) return nullptr;
        if constexpr (fitsInline<T>) return inlinePtr<T>(*a);
        else return static_cast<T*>(a->heap_);
    }

private:
    const Ops* ops_ = nullptr;
    union {
        alignas(8) unsigned char buf_[kSize];
        void* heap_;
    };
};

template <class T> T* anyCast(Any* a) noexcept;
template <class T> T& anyCast(Any& a) { if (T* p = anyCast<T>(&a)) return *p; throw BadAnyCast(); }

void show(int i, Any& a) {
    std::cout << 'a' << i << ": ";
    const char* where = a.isInline() ? " (inline)\n" : " (heap)\n";
    if (int* p = anyCast<int>(&a)) std::cout << "int " << *p << where;
    else if (std::string* p = anyCast<std::string>(&a)) std::cout << "string " << *p << where;
    else if (Pair* p = anyCast<Pair>(&a)) std::cout << "pair " << p->a << ' ' << p->b << where;
    else if (Big* p = anyCast<Big>(&a)) {
        long long s = 0;
        for (long long x : p->v) s += x;
        std::cout << "big sum " << s << where;
    } else std::cout << "empty\n";
}

int main() {
    {
        Any a[5];
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "stats") { std::cout << "heap live " << heapLive << '\n'; continue; }
            int i;
            std::cin >> i;
            if (cmd == "int") { int v; std::cin >> v; a[i] = Any(v); }
            else if (cmd == "str") { std::string s; std::cin >> s; a[i] = Any(s); }
            else if (cmd == "pair") { long long x, y; std::cin >> x >> y; a[i] = Any(Pair{x, y}); }
            else if (cmd == "big") {
                long long seed; std::cin >> seed;
                Big b;
                for (int k = 0; k < 8; ++k) b.v[k] = seed + k;
                a[i] = Any(b);
            }
            else if (cmd == "copy") { int j; std::cin >> j; a[i] = a[j]; }
            else if (cmd == "move") { int j; std::cin >> j; a[i] = std::move(a[j]); }
            else if (cmd == "reset") a[i].reset();
            else if (cmd == "show") show(i, a[i]);
            else if (cmd == "cast") {
                std::string t; std::cin >> t;
                try {
                    if (t == "int") anyCast<int>(a[i]);
                    else if (t == "str") anyCast<std::string>(a[i]);
                    else if (t == "pair") anyCast<Pair>(a[i]);
                    else anyCast<Big>(a[i]);
                    std::cout << "ok\n";
                } catch (const BadAnyCast&) { std::cout << "bad cast\n"; }
            }
        }
        std::cout << "end\n";
    }
    std::cout << "heap live " << heapLive << '\n';
}
```

```hint
Keep a pointer to a per-type table of operations (destroy, copy, move) plus a flag for inline storage.
A function-local `static const` table inside `template <class T> const Ops* opsFor()` gives every type
its own address, which doubles as the type identity for `anyCast`.
```

```hint
Store the value in a union of a 16-byte aligned buffer and a `void*`. The constructor template must not
hijack copies of `Any` itself: constrain it so that `std::decay_t<V>` is not `Any`.
```

```hint
Copy assignment as "copy into a temporary, then move-assign" gives the strong guarantee: if copying a big
value throws, the target is untouched.
```

```checks
mustnot typeid :: Identify types without RTTI.
mustnot std::any :: Implement it yourself.
mustnot std::function :: Use function pointers or virtual functions, not std::function.
```

```stdin
int 0 42
str 1 hello
pair 2 3 4
big 3 10
show 0
show 1
show 2
show 3
stats
cast 0 int
cast 0 str
```

```expected
a0: int 42 (inline)
a1: string hello (heap)
a2: pair 3 4 (inline)
a3: big sum 108 (heap)
heap live 2
ok
bad cast
end
heap live 0
```

```stdin
big 0 1
copy 1 0
move 2 0
show 0
show 1
show 2
stats
copy 2 2
move 2 2
reset 1
show 2
cast 1 big
stats
int 4 7
move 3 4
show 3
show 4
```

```expected
a0: empty
a1: big sum 36 (heap)
a2: big sum 36 (heap)
heap live 2
a2: big sum 36 (heap)
bad cast
heap live 1
a3: int 7 (inline)
a4: empty
end
heap live 0
```

```stdin
str 0 abc
copy 1 0
str 0 xyz
show 0
show 1
pair 1 -1 -2
copy 0 1
show 0
stats
reset 0
reset 0
cast 0 pair
```

```expected hidden
a0: string xyz (heap)
a1: string abc (heap)
a0: pair -1 -2 (inline)
heap live 0
bad cast
end
heap live 0
```
:::

:::exercise Thread pool with futures {hard}
Implement `ThreadPool`: `N` worker threads take tasks from a shared queue. `submit(f)` returns a
`std::future` of `f`'s result; an exception thrown by a task must be delivered through its future. The
destructor must **finish every task already submitted**, then stop and join the workers.

The harness submits `K` tasks; task `i` returns `score(i)` (a deterministic function), except that tasks
with `i % 7 == 3` throw. Each task also bumps an atomic counter when it runs. The harness destroys the pool
**before** reading the counter or any future, so a pool that drops queued work on shutdown fails (its
futures report `broken_promise`). The output doesn't depend on scheduling.

**Input:** lines `threads T tasks K` (`1 <= T <= 8`, `K <= 5000`).

**Output:** per line `sum S errors E executed X`, where `X` is the number of tasks that ran before the
pool's destructor returned.

**Follow-up:** "Tasks submit other tasks and wait on their futures. What can go wrong?" With all workers
blocked in `get()` on tasks that are still queued, nothing runs: a deadlock. Fixes: let a waiting worker
run queued tasks itself (work-helping), use continuation-style APIs instead of blocking, or size the pool
for the dependency depth. Also be ready for "how would you add work stealing?" (per-worker deques; steal
from the other end of a random victim's deque when your own is empty).

```cpp starter
#include <atomic>
#include <functional>
#include <future>
#include <iostream>
#include <stdexcept>
#include <string>
#include <type_traits>
#include <vector>

class ThreadPool {
public:
    explicit ThreadPool(std::size_t) {}
    template <class F>
    std::future<std::invoke_result_t<F>> submit(F f) {
        std::packaged_task<std::invoke_result_t<F>()> task(std::move(f));
        return task.get_future();   // TODO: queue the task; here it is dropped unrun
    }
};

long long score(long long i) {
    long long x = i, steps = 0;
    while (x != 1 && steps < 1000) { x = x % 2 ? 3 * x + 1 : x / 2; ++steps; }
    return steps * 31 + i % 17;
}

int main() {
    std::string w1, w2;
    std::size_t threads;
    long long k;
    while (std::cin >> w1 >> threads >> w2 >> k) {
        std::vector<std::future<long long>> futures;
        std::atomic<long long> ran{0};
        {
            ThreadPool pool(threads);
            for (long long i = 1; i <= k; ++i)
                futures.push_back(pool.submit([i, &ran]() -> long long {
                    ++ran;
                    if (i % 7 == 3) throw std::runtime_error("task failed");
                    return score(i);
                }));
        }   // the destructor must run every queued task
        long long executed = ran.load();
        long long sum = 0, errors = 0;
        for (auto& f : futures) {
            try { sum += f.get(); } catch (const std::exception&) { ++errors; }
        }
        std::cout << "sum " << sum << " errors " << errors << " executed " << executed << '\n';
    }
}
```

```cpp solution
#include <condition_variable>
#include <atomic>
#include <functional>
#include <future>
#include <iostream>
#include <memory>
#include <mutex>
#include <queue>
#include <stdexcept>
#include <string>
#include <thread>
#include <type_traits>
#include <vector>

class ThreadPool {
public:
    explicit ThreadPool(std::size_t n) {
        for (std::size_t i = 0; i < n; ++i) workers_.emplace_back([this] { work(); });
    }
    ThreadPool(const ThreadPool&) = delete;
    ThreadPool& operator=(const ThreadPool&) = delete;
    ~ThreadPool() {
        {
            std::lock_guard lock(m_);
            stopping_ = true;
        }
        cv_.notify_all();
        for (auto& t : workers_) t.join();   // workers drain the queue before exiting
    }

    template <class F>
    std::future<std::invoke_result_t<F>> submit(F f) {
        using R = std::invoke_result_t<F>;
        // packaged_task is move-only; std::function needs copyable callables, so share it.
        auto task = std::make_shared<std::packaged_task<R()>>(std::move(f));
        std::future<R> fut = task->get_future();
        {
            std::lock_guard lock(m_);
            if (stopping_) throw std::runtime_error("submit on a stopped pool");
            queue_.push([task] { (*task)(); });
        }
        cv_.notify_one();
        return fut;
    }

private:
    void work() {
        while (true) {
            std::function<void()> job;
            {
                std::unique_lock lock(m_);
                cv_.wait(lock, [this] { return stopping_ || !queue_.empty(); });
                if (queue_.empty()) return;          // stopping and drained
                job = std::move(queue_.front());
                queue_.pop();
            }
            job();                                   // packaged_task stores exceptions in the future
        }
    }

    mutable std::mutex m_;
    std::condition_variable cv_;
    std::queue<std::function<void()>> queue_;
    std::vector<std::thread> workers_;
    bool stopping_ = false;
};

long long score(long long i) {
    long long x = i, steps = 0;
    while (x != 1 && steps < 1000) { x = x % 2 ? 3 * x + 1 : x / 2; ++steps; }
    return steps * 31 + i % 17;
}

int main() {
    std::string w1, w2;
    std::size_t threads;
    long long k;
    while (std::cin >> w1 >> threads >> w2 >> k) {
        std::vector<std::future<long long>> futures;
        std::atomic<long long> ran{0};
        {
            ThreadPool pool(threads);
            for (long long i = 1; i <= k; ++i)
                futures.push_back(pool.submit([i, &ran]() -> long long {
                    ++ran;
                    if (i % 7 == 3) throw std::runtime_error("task failed");
                    return score(i);
                }));
        }   // the destructor must run every queued task
        long long executed = ran.load();
        long long sum = 0, errors = 0;
        for (auto& f : futures) {
            try { sum += f.get(); } catch (const std::exception&) { ++errors; }
        }
        std::cout << "sum " << sum << " errors " << errors << " executed " << executed << '\n';
    }
}
```

```hint
Workers loop: wait on a condition variable until there is a job or the pool is stopping; if the queue is
empty **and** stopping, exit; otherwise pop a job and run it outside the lock.
```

```hint
`std::packaged_task<R()>` turns a callable into something that fulfils a future, including storing a
thrown exception. It is move-only, so wrap it in a `shared_ptr` to put it in a `std::function<void()>`
queue (C++23's `std::move_only_function` removes that need).
```

```hint
The destructor sets `stopping_` under the lock, notifies all workers, and joins them. Because workers only
exit when the queue is empty, every submitted task runs.
```

```checks
must std::thread :: Run tasks on worker threads.
must condition_variable :: Wake workers with a condition variable.
must packaged_task|promise :: Deliver results through futures.
```

```stdin
threads 4 tasks 100
threads 1 tasks 1
```

```expected
sum 82384 errors 14 executed 100
sum 1 errors 0 executed 1
```

```stdin
threads 8 tasks 5000
threads 3 tasks 3
```

```expected
sum 10316727 errors 714 executed 5000
sum 34 errors 1 executed 3
```

```stdin
threads 2 tasks 0
threads 5 tasks 777
```

```expected hidden
sum 0 errors 0 executed 0
sum 1163794 errors 111 executed 777
```
:::

:::exercise Copy-on-write string {hard}
Implement `CowString`: copies **share** one reference-counted buffer, and a write to a shared buffer first
makes a private copy. All buffers come from the provided `allocate` / `release` (they count).

Representation: an empty string has **no** buffer. A buffer holds a reference count, the size, the
capacity and the characters.

- From text of length `n > 0`: one new buffer with capacity `n`.
- Copy: share the buffer (`refs + 1`), no allocation. Move: steal it; the source becomes empty.
- `set K C` (write character `K`): if the buffer is shared, first copy it into a new buffer with the
  **same capacity**.
- `append TEXT`: let `need` be the new size. If the buffer is shared **or** `need > capacity`, allocate a
  new buffer with capacity `need > capacity ? max(2 * capacity, need) : capacity`, copy, and drop the old
  reference. Otherwise append in place. (Appending to an empty string allocates capacity `need`.)
- `char K` only **reads**: it must never copy.

**Input commands** (slots `s0..s9`, initially empty): `set I TEXT` (`s[I] = CowString(TEXT)`),
`copy I J`, `move I J`, `write I K C`, `append I TEXT`, `char I K` (prints `sI[K] = C`), `show I`
(`sI "TEXT" size N cap C refs R`, with `cap 0 refs 0` when empty), `stats` (`allocations A live L`).

**Follow-up:** "Why did C++11 effectively ban copy-on-write `std::string`?" Non-const `operator[]`,
`begin()` and similar must not invalidate other references and must be `O(1)`, but on a COW string they
must detach (copy) first, and a reference obtained before a copy would then alias both strings. COW also
needs **atomic** reference counts once strings cross threads, which costs more than copying short strings.
libstdc++ switched to SSO in GCC 5 for these reasons.

```cpp starter
#include <cstddef>
#include <cstring>
#include <iostream>
#include <string>
#include <utility>

static int allocations = 0, live = 0;
void* allocate(std::size_t bytes) { ++allocations; ++live; return ::operator new(bytes); }
void release(void* p) { --live; ::operator delete(p); }

class CowString {
public:
    CowString() = default;
    explicit CowString(const std::string& s) : s_(s) {}
    void write(std::size_t k, char c) { s_[k] = c; }
    void append(const std::string& t) { s_ += t; }
    char at(std::size_t k) const { return s_[k]; }
    std::size_t size() const { return s_.size(); }
    std::size_t capacity() const { return s_.size(); }
    long refs() const { return s_.empty() ? 0 : 1; }
    std::string str() const { return s_; }
private:
    std::string s_;   // TODO: shared, reference-counted buffer
};

int main() {
    {
        CowString s[10];
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "stats") { std::cout << "allocations " << allocations << " live " << live << '\n'; continue; }
            int i;
            std::cin >> i;
            if (cmd == "set") { std::string t; std::cin >> t; s[i] = CowString(t); }
            else if (cmd == "copy") { int j; std::cin >> j; s[i] = s[j]; }
            else if (cmd == "move") { int j; std::cin >> j; s[i] = std::move(s[j]); }
            else if (cmd == "write") { std::size_t k; char c; std::cin >> k >> c; s[i].write(k, c); }
            else if (cmd == "append") { std::string t; std::cin >> t; s[i].append(t); }
            else if (cmd == "char") { std::size_t k; std::cin >> k; std::cout << 's' << i << '[' << k << "] = " << s[i].at(k) << '\n'; }
            else if (cmd == "show") {
                std::cout << 's' << i << " \"" << s[i].str() << "\" size " << s[i].size() << " cap "
                          << s[i].capacity() << " refs " << s[i].refs() << '\n';
            }
        }
    }
    std::cout << "at exit live " << live << '\n';
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <cstring>
#include <iostream>
#include <new>
#include <string>
#include <utility>

static int allocations = 0, live = 0;
void* allocate(std::size_t bytes) { ++allocations; ++live; return ::operator new(bytes); }
void release(void* p) { --live; ::operator delete(p); }

class CowString {
    struct Rep {
        long refs;
        std::size_t size, cap;
        char* chars() { return reinterpret_cast<char*>(this + 1); }   // characters follow the header
    };

    static Rep* makeRep(std::size_t cap, const char* src, std::size_t n) {
        Rep* r = static_cast<Rep*>(allocate(sizeof(Rep) + cap));
        r->refs = 1;
        r->size = n;
        r->cap = cap;
        if (n) std::memcpy(r->chars(), src, n);
        return r;
    }
    void drop() noexcept {
        if (rep_ && --rep_->refs == 0) release(rep_);
        rep_ = nullptr;
    }

public:
    CowString() noexcept = default;
    explicit CowString(const std::string& s) {
        if (!s.empty()) rep_ = makeRep(s.size(), s.data(), s.size());
    }
    CowString(const CowString& o) noexcept : rep_(o.rep_) {
        if (rep_) ++rep_->refs;
    }
    CowString(CowString&& o) noexcept : rep_(std::exchange(o.rep_, nullptr)) {}
    CowString& operator=(CowString o) noexcept {   // by value: copy or move, self-assignment safe
        std::swap(rep_, o.rep_);
        return *this;
    }
    ~CowString() { drop(); }

    void write(std::size_t k, char c) {
        if (rep_->refs > 1) {
            Rep* fresh = makeRep(rep_->cap, rep_->chars(), rep_->size);
            drop();
            rep_ = fresh;
        }
        rep_->chars()[k] = c;
    }
    void append(const std::string& t) {
        std::size_t size = rep_ ? rep_->size : 0, cap = rep_ ? rep_->cap : 0, need = size + t.size();
        if (t.empty()) return;
        if (!rep_ || rep_->refs > 1 || need > cap) {
            std::size_t newCap = need > cap ? std::max(2 * cap, need) : cap;
            Rep* fresh = makeRep(newCap, rep_ ? rep_->chars() : nullptr, size);
            drop();
            rep_ = fresh;
        }
        std::memcpy(rep_->chars() + rep_->size, t.data(), t.size());
        rep_->size = need;
    }
    char at(std::size_t k) const { return rep_->chars()[k]; }
    std::size_t size() const { return rep_ ? rep_->size : 0; }
    std::size_t capacity() const { return rep_ ? rep_->cap : 0; }
    long refs() const { return rep_ ? rep_->refs : 0; }
    std::string str() const { return rep_ ? std::string(rep_->chars(), rep_->size) : std::string(); }

private:
    Rep* rep_ = nullptr;
};

int main() {
    {
        CowString s[10];
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "stats") { std::cout << "allocations " << allocations << " live " << live << '\n'; continue; }
            int i;
            std::cin >> i;
            if (cmd == "set") { std::string t; std::cin >> t; s[i] = CowString(t); }
            else if (cmd == "copy") { int j; std::cin >> j; s[i] = s[j]; }
            else if (cmd == "move") { int j; std::cin >> j; s[i] = std::move(s[j]); }
            else if (cmd == "write") { std::size_t k; char c; std::cin >> k >> c; s[i].write(k, c); }
            else if (cmd == "append") { std::string t; std::cin >> t; s[i].append(t); }
            else if (cmd == "char") { std::size_t k; std::cin >> k; std::cout << 's' << i << '[' << k << "] = " << s[i].at(k) << '\n'; }
            else if (cmd == "show") {
                std::cout << 's' << i << " \"" << s[i].str() << "\" size " << s[i].size() << " cap "
                          << s[i].capacity() << " refs " << s[i].refs() << '\n';
            }
        }
    }
    std::cout << "at exit live " << live << '\n';
}
```

```hint
Allocate the header and the characters in **one** block: `allocate(sizeof(Rep) + cap)`, with the
characters right after the header. A `CowString` is then a single `Rep*` (null when empty).
```

```hint
Every mutating operation starts with "if `refs > 1`, make a private copy and drop one reference to the
shared buffer". Reads never do. Copy assignment by value (`operator=(CowString o)` plus swap) handles copy,
move and self-assignment, and releases the old buffer when `o` dies.
```

```checks
mustnot std::string\s+s_ :: Replace the std::string member with a shared buffer.
mustnot shared_ptr :: Manage the reference count yourself.
```

```stdin
set 0 hello
copy 1 0
copy 2 1
show 0
stats
write 1 0 j
show 0
show 1
char 2 4
show 2
stats
```

```expected
s0 "hello" size 5 cap 5 refs 3
allocations 1 live 1
s0 "hello" size 5 cap 5 refs 2
s1 "jello" size 5 cap 5 refs 1
s2[4] = o
s2 "hello" size 5 cap 5 refs 2
allocations 2 live 2
at exit live 0
```

```stdin
append 0 ab
show 0
append 0 cde
show 0
append 0 f
show 0
copy 1 0
append 1 g
show 0
show 1
move 2 1
show 1
show 2
copy 3 3
show 3
stats
```

```expected
s0 "ab" size 2 cap 2 refs 1
s0 "abcde" size 5 cap 5 refs 1
s0 "abcdef" size 6 cap 10 refs 1
s0 "abcdef" size 6 cap 10 refs 1
s1 "abcdefg" size 7 cap 10 refs 1
s1 "" size 0 cap 0 refs 0
s2 "abcdefg" size 7 cap 10 refs 1
s3 "" size 0 cap 0 refs 0
allocations 4 live 2
at exit live 0
```

```stdin
set 0 xy
copy 1 0
copy 0 0
set 1 zz
show 0
write 0 1 q
show 0
copy 5 0
append 5 _tail
show 5
show 0
copy 0 5
stats
```

```expected hidden
s0 "xy" size 2 cap 2 refs 1
s0 "xq" size 2 cap 2 refs 1
s5 "xq_tail" size 7 cap 7 refs 1
s0 "xq" size 2 cap 2 refs 1
allocations 3 live 2
at exit live 0
```
:::

:::exercise Move-only function {hard}
Implement `MoveOnlyFunction<R(Args...)>`, a type-erased callable like C++23's `std::move_only_function`:
it can hold **move-only** callables (a lambda that owns a `std::unique_ptr`), which `std::function` can't.

Required: an empty default state, construction from any callable invocable as `R(Args...)`, move
construction and assignment (the source becomes empty), deleted copies, assignment from `nullptr`
(reset), `explicit operator bool`, `swap`, and `operator()` that throws `BadFunctionCall` when empty.
Calls on a non-const object may mutate the callable's state.

Every lambda the harness creates captures a `Probe`, which counts live captured copies, so leaks and
double destruction show up in `stats`.

**Input commands** (slots `f0..f4`, signature `long(long)`): `adder I K` (`x + K`), `owner I V` (owns
`std::unique_ptr<long>(V)`, returns `x * V`), `counter I` (mutable running total: returns the sum of all
`x` it has been called with), `call I X` (`fI(X) = R` or `fI: bad call`), `move I J`, `swap I J`,
`reset I`, `stats` (`live callables N`).

**Follow-up:** "Add a small buffer so small callables don't allocate. What constraint must the stored
type satisfy?" Its move constructor should be `noexcept` (otherwise moving the wrapper could throw, and
`noexcept` moves of the wrapper itself are expected), and it must fit the buffer's size and alignment. The
wrapper then needs an operations table with a "move into another buffer" entry, like `Any` above.

```cpp starter
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <utility>

static int liveProbes = 0;
struct Probe {
    Probe() { ++liveProbes; }
    Probe(const Probe&) { ++liveProbes; }
    Probe(Probe&&) noexcept { ++liveProbes; }
    ~Probe() { --liveProbes; }
};

struct BadFunctionCall : std::exception {
    const char* what() const noexcept override { return "bad function call"; }
};

template <class Sig> class MoveOnlyFunction;

template <class R, class... Args>
class MoveOnlyFunction<R(Args...)> {
public:
    MoveOnlyFunction() = default;
    template <class F> MoveOnlyFunction(F&&) {}
    MoveOnlyFunction& operator=(std::nullptr_t) { return *this; }
    explicit operator bool() const { return false; }
    void swap(MoveOnlyFunction&) {}
    R operator()(Args...) { throw BadFunctionCall(); }
};

int main() {
    {
        MoveOnlyFunction<long(long)> f[5];
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "stats") { std::cout << "live callables " << liveProbes << '\n'; continue; }
            int i;
            std::cin >> i;
            if (cmd == "adder") { long k; std::cin >> k; f[i] = [p = Probe(), k](long x) { (void)p; return x + k; }; }
            else if (cmd == "owner") {
                long v; std::cin >> v;
                f[i] = [p = Probe(), own = std::make_unique<long>(v)](long x) { (void)p; return x * *own; };
            }
            else if (cmd == "counter") { f[i] = [p = Probe(), total = 0L](long x) mutable { (void)p; return total += x; }; }
            else if (cmd == "call") {
                long x; std::cin >> x;
                try { long r = f[i](x); std::cout << 'f' << i << '(' << x << ") = " << r << '\n'; }
                catch (const BadFunctionCall&) { std::cout << 'f' << i << ": bad call\n"; }
            }
            else if (cmd == "move") { int j; std::cin >> j; f[i] = std::move(f[j]); }
            else if (cmd == "swap") { int j; std::cin >> j; f[i].swap(f[j]); }
            else if (cmd == "reset") f[i] = nullptr;
        }
    }
    std::cout << "at exit live callables " << liveProbes << '\n';
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <type_traits>
#include <utility>

static int liveProbes = 0;
struct Probe {
    Probe() { ++liveProbes; }
    Probe(const Probe&) { ++liveProbes; }
    Probe(Probe&&) noexcept { ++liveProbes; }
    ~Probe() { --liveProbes; }
};

struct BadFunctionCall : std::exception {
    const char* what() const noexcept override { return "bad function call"; }
};

template <class Sig> class MoveOnlyFunction;

template <class R, class... Args>
class MoveOnlyFunction<R(Args...)> {
    struct Callable {
        virtual ~Callable() = default;
        virtual R call(Args... args) = 0;
    };
    template <class F>
    struct Holder final : Callable {
        F f;
        explicit Holder(F&& fn) : f(std::move(fn)) {}
        R call(Args... args) override { return f(std::forward<Args>(args)...); }
    };

public:
    MoveOnlyFunction() noexcept = default;
    MoveOnlyFunction(std::nullptr_t) noexcept {}

    template <class F, class D = std::decay_t<F>,
              class = std::enable_if_t<!std::is_same_v<D, MoveOnlyFunction> && std::is_invocable_r_v<R, D&, Args...>>>
    MoveOnlyFunction(F&& f) : impl_(std::make_unique<Holder<D>>(D(std::forward<F>(f)))) {}

    MoveOnlyFunction(MoveOnlyFunction&&) noexcept = default;
    MoveOnlyFunction& operator=(MoveOnlyFunction&&) noexcept = default;
    MoveOnlyFunction(const MoveOnlyFunction&) = delete;
    MoveOnlyFunction& operator=(const MoveOnlyFunction&) = delete;

    MoveOnlyFunction& operator=(std::nullptr_t) noexcept {
        impl_.reset();
        return *this;
    }
    explicit operator bool() const noexcept { return impl_ != nullptr; }
    void swap(MoveOnlyFunction& o) noexcept { impl_.swap(o.impl_); }

    R operator()(Args... args) {
        if (!impl_) throw BadFunctionCall();
        return impl_->call(std::forward<Args>(args)...);
    }

private:
    std::unique_ptr<Callable> impl_;
};

int main() {
    {
        MoveOnlyFunction<long(long)> f[5];
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "stats") { std::cout << "live callables " << liveProbes << '\n'; continue; }
            int i;
            std::cin >> i;
            if (cmd == "adder") { long k; std::cin >> k; f[i] = [p = Probe(), k](long x) { (void)p; return x + k; }; }
            else if (cmd == "owner") {
                long v; std::cin >> v;
                f[i] = [p = Probe(), own = std::make_unique<long>(v)](long x) { (void)p; return x * *own; };
            }
            else if (cmd == "counter") { f[i] = [p = Probe(), total = 0L](long x) mutable { (void)p; return total += x; }; }
            else if (cmd == "call") {
                long x; std::cin >> x;
                try { long r = f[i](x); std::cout << 'f' << i << '(' << x << ") = " << r << '\n'; }
                catch (const BadFunctionCall&) { std::cout << 'f' << i << ": bad call\n"; }
            }
            else if (cmd == "move") { int j; std::cin >> j; f[i] = std::move(f[j]); }
            else if (cmd == "swap") { int j; std::cin >> j; f[i].swap(f[j]); }
            else if (cmd == "reset") f[i] = nullptr;
        }
    }
    std::cout << "at exit live callables " << liveProbes << '\n';
}
```

```hint
Classic type erasure: an abstract `Callable` with a virtual `call(Args...)`, a `Holder<F>` template that
stores the callable and forwards to it, and a `std::unique_ptr<Callable>` member. `unique_ptr` makes the
wrapper move-only automatically.
```

```hint
Constrain the converting constructor so it doesn't accept `MoveOnlyFunction` itself (that would hijack
moves) and only accepts callables invocable as `R(Args...)`. Store `std::decay_t<F>` and **move** the
callable into the holder: the owner lambda can't be copied.
```

```checks
mustnot std::function :: std::function can't hold move-only callables; write your own.
mustnot move_only_function :: Implement it yourself.
```

```stdin
adder 0 10
owner 1 3
counter 2
call 0 5
call 1 5
call 2 5
call 2 7
call 3 1
stats
```

```expected
f0(5) = 15
f1(5) = 15
f2(5) = 5
f2(7) = 12
f3: bad call
live callables 3
at exit live callables 0
```

```stdin
owner 0 5
owner 1 7
swap 0 1
call 0 2
call 1 2
move 0 1
call 0 3
call 1 3
stats
```

```expected
f0(2) = 14
f1(2) = 10
f0(3) = 15
f1: bad call
live callables 1
at exit live callables 0
```

```stdin
counter 0
call 0 1
move 1 0
call 0 1
call 1 10
swap 1 4
call 4 100
call 1 1
reset 4
stats
owner 2 -2
move 2 2
call 2 21
adder 2 1
stats
```

```expected hidden
f0(1) = 1
f0: bad call
f1(10) = 11
f4(100) = 111
f1: bad call
live callables 0
f2(21) = -42
live callables 1
at exit live callables 0
```
:::
