---
title: std::pmr and Object Pools
summary: Why classic allocators are awkward, polymorphic memory resources and polymorphic_allocator, the standard resources (monotonic, pool, null), allocator propagation into nested containers and its pitfalls, and hand-written object pools with free lists.
---

## The trouble with allocator template parameters

Every standard container takes an allocator as a template parameter: `std::vector<T, Alloc>`. That design
(from C++98) has two practical problems:

- the allocator is part of the **type**: a `std::vector<int, ArenaAlloc>` can't be passed to a function
  taking `const std::vector<int>&`, so either every function becomes a template or nobody uses custom
  allocators;
- writing an allocator correctly (rebinding, `allocator_traits`, propagation traits, equality) is
  surprisingly subtle.

The systems track goes deep into allocators. Here we look at the modern alternative that makes custom
memory management practical in application code: **polymorphic memory resources**, `std::pmr` (C++17).

## Memory resources and `polymorphic_allocator`

`std::pmr` splits the job in two:

- a **memory resource** is an object that hands out memory. It derives from the abstract class
  `std::pmr::memory_resource` and overrides three private virtual functions: `do_allocate(bytes,
  align)`, `do_deallocate(p, bytes, align)` and `do_is_equal(other)`;
- `std::pmr::polymorphic_allocator<T>` is an ordinary allocator that just holds a **pointer** to a memory
  resource and forwards to it. Because the resource is chosen at run time, the allocator's type is always
  the same.

Each container has an alias using it: `std::pmr::vector<T>` is `std::vector<T,
std::pmr::polymorphic_allocator<T>>`, and similarly `std::pmr::string`, `std::pmr::map`,
`std::pmr::unordered_map` and so on. All `std::pmr::vector<int>`s are one type, whatever memory they use:

```cpp run
#include <cstddef>
#include <iostream>
#include <memory_resource>
#include <string>
#include <vector>

class LoggingResource : public std::pmr::memory_resource {
    std::pmr::memory_resource* upstream_;
public:
    explicit LoggingResource(std::pmr::memory_resource* up = std::pmr::new_delete_resource()) : upstream_(up) {}
private:
    void* do_allocate(std::size_t bytes, std::size_t align) override {
        std::cout << "  allocate " << bytes << " bytes (align " << align << ")\n";
        return upstream_->allocate(bytes, align);
    }
    void do_deallocate(void* p, std::size_t bytes, std::size_t align) override {
        std::cout << "  deallocate " << bytes << " bytes\n";
        upstream_->deallocate(p, bytes, align);
    }
    bool do_is_equal(const std::pmr::memory_resource& other) const noexcept override { return this == &other; }
};

int main() {
    LoggingResource log;
    {
        std::pmr::vector<std::pmr::string> words(&log);   // the resource is a constructor argument
        words.reserve(2);
        std::cout << "push a short string\n";
        words.emplace_back("short");                       // fits the small buffer: no allocation
        std::cout << "push a long string\n";
        words.emplace_back("a string long enough to need the heap");   // allocates from log too
        std::cout << "destroy\n";
    }
}
```

```output
  allocate 80 bytes (align 8)
push a short string
push a long string
  allocate 38 bytes (align 1)
destroy
  deallocate 38 bytes
  deallocate 80 bytes
```

(Sizes from libstdc++: a `std::pmr::string` is 40 bytes because it also stores its allocator.) Notice the
long string: the vector passed **its** allocator to the element it constructed, so the string's buffer
also came from `log`. That's **uses-allocator construction**: a pmr container constructs elements that
are themselves allocator-aware with the container's allocator. A whole tree of nested containers
(`pmr::map<pmr::string, pmr::vector<pmr::string>>`) then lives in one resource.

## The standard resources

| Resource | Behavior | Use for |
| --- | --- | --- |
| `std::pmr::new_delete_resource()` | forwards to `::operator new`/`delete` | the default |
| `std::pmr::null_memory_resource()` | always throws `std::bad_alloc` | as an upstream, to forbid falling back to the heap |
| `std::pmr::monotonic_buffer_resource` | bump allocation from a buffer; `deallocate` does nothing; everything is freed at once when it is destroyed or `release()`d; asks its upstream for more when full | short-lived phases: parsing a request, building a frame, a temporary graph |
| `std::pmr::unsynchronized_pool_resource` | pools of fixed-size blocks per size class, reuses freed blocks; single-threaded | many small allocations and frees of similar sizes (node-based containers) |
| `std::pmr::synchronized_pool_resource` | the same, thread-safe | shared between threads |

A monotonic resource over a stack buffer, with the null resource as upstream, gives you heap-free
containers with a hard size limit:

```cpp run
#include <array>
#include <cstddef>
#include <iostream>
#include <memory_resource>
#include <new>
#include <vector>

int main() {
    std::array<std::byte, 256> buffer;
    std::pmr::monotonic_buffer_resource arena(buffer.data(), buffer.size(), std::pmr::null_memory_resource());
    std::pmr::vector<int> v(&arena);
    try {
        for (int i = 0; i < 1000; ++i) v.push_back(i);
    } catch (const std::bad_alloc&) {
        std::cout << "arena exhausted at size " << v.size() << '\n';
    }
}
```

```output
arena exhausted at size 32
```

The vector grew through capacities 1, 2, 4, 8, 16, 32 (4 + 8 + ... + 128 = 252 bytes); the next growth
needed 256 more. A monotonic resource never reuses memory released by the vector, which is the price for
its speed: allocation is a pointer bump, and deallocation is free.

## Pitfalls

- **The resource must outlive everything allocated from it.** Containers hold a raw pointer to it.
  Declare the resource (and its buffer) before the containers that use it.
- **Allocators don't propagate on assignment.** `a = b` and `a = std::move(b)` keep `a`'s resource. If the
  resources differ, a "move" becomes an element-by-element copy into `a`'s resource (and can throw).
  `swap` of containers with different resources is undefined behavior.
- **Copies use the default resource.** Copy-constructing a `pmr::vector` gives the copy the **default**
  resource (`std::pmr::get_default_resource()`), not the source's, unless you pass one explicitly:
  `std::pmr::vector<int> copy(original, &arena);`.
- **Virtual call per allocation.** `memory_resource` is a classic virtual interface: one indirect call
  per allocation, usually negligible next to the allocation itself.

## Object pools

When a program creates and destroys many objects of **one** type (particles, network packets, nodes,
game entities), a dedicated **object pool** beats any general allocator: all slots have the same size,
so there's no search and no fragmentation, and a slot can be reused right after it's freed.

The classic design is a fixed array of raw slots plus a **free list**: a stack of the indices (or
addresses) of unused slots. `acquire` pops a slot and constructs an object in it with placement new;
`release` destroys the object and pushes its slot back. Both are O(1). An **intrusive** free list stores
the "next free" link inside the unused slots themselves, so the pool needs no memory besides the slots
(slots must then be at least pointer-sized).

```cpp
template <class T, std::size_t N>
class Pool {
    union Slot {
        Slot* next;                                  // when free: link to the next free slot
        alignas(T) std::byte storage[sizeof(T)];     // when in use: the object
    };
    Slot slots_[N];
    Slot* free_ = nullptr;
public:
    Pool() { for (std::size_t i = N; i-- > 0;) { slots_[i].next = free_; free_ = &slots_[i]; } }
    template <class... A>
    T* acquire(A&&... args) {
        if (!free_) return nullptr;
        Slot* s = free_;
        free_ = s->next;
        return std::construct_at(reinterpret_cast<T*>(s->storage), std::forward<A>(args)...);
        // (a real pool would push s back onto the free list if the constructor threw)
    }
    void release(T* p) {
        std::destroy_at(p);
        Slot* s = reinterpret_cast<Slot*>(p);
        s->next = free_;
        free_ = s;
    }
};
```

Pools make two bugs easy: releasing the same object twice (corrupting the free list), and using an
object after its slot was reused by someone else. Debug builds of pools often keep an "in use" flag per
slot, or a **generation counter** that's bumped on every release, so stale handles can be detected; the
challenges build such a generational pool.

:::quiz
`std::pmr::monotonic_buffer_resource arena(buf, sizeof buf); std::pmr::vector<int> v(&arena);` After
`v.push_back` reallocates several times, what happens to the old, smaller buffers?

- [ ] they're returned to `arena` and reused by the next allocation
- [x] nothing: `deallocate` is a no-op, and the memory is reclaimed only when `arena` is released or destroyed
- [ ] they're freed with `::operator delete`
- [ ] it's undefined behavior to reallocate a vector in a monotonic resource

A monotonic resource only ever moves forward. That's why it's so fast, and why it suits phases where
everything is freed together, not long-lived containers that grow and shrink.
:::

:::quiz
`std::pmr::vector<std::pmr::string> a(&arena1), b(&arena2);` with a few long strings in `b`. What does
`a = std::move(b);` do?

- [ ] steals `b`'s buffer, so `a` now uses `arena2`
- [x] keeps `arena1` for `a` and move-constructs each element into memory from `arena1`, because the resources differ
- [ ] doesn't compile: the allocators are different types
- [ ] undefined behavior

`polymorphic_allocator` doesn't propagate on move assignment, and two allocators pointing to different
resources compare unequal, so the vector can't just take `b`'s memory: it must allocate from its own
resource and move the elements over (the strings, in turn, copy their characters into `arena1`). Both
vectors are the same type, so it compiles.
:::

:::exercise Words in an arena {easy}
Count word frequencies using only memory from a **monotonic arena**: create a
`std::pmr::monotonic_buffer_resource` over a local 4096-byte buffer (with the default upstream, so it can
grow if needed), and store the counts in a `std::pmr::map<std::pmr::string, int>` that uses it.

**Input:** words, whitespace-separated. **Output:** each distinct word with its count as `WORD COUNT`, in
alphabetical order, then `distinct N`.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::string w;
    while (std::cin >> w) {}
    std::cout << "distinct 0\n";
}
```

```cpp solution
#include <array>
#include <cstddef>
#include <iostream>
#include <map>
#include <memory_resource>
#include <string>

int main() {
    std::array<std::byte, 4096> buffer;
    std::pmr::monotonic_buffer_resource arena(buffer.data(), buffer.size());   // upstream: the default resource
    std::pmr::map<std::pmr::string, int> counts(&arena);

    std::string w;
    while (std::cin >> w) ++counts[std::pmr::string(w, &arena)];
    for (const auto& [word, n] : counts) std::cout << word << ' ' << n << '\n';
    std::cout << "distinct " << counts.size() << '\n';
}
```

```hint
Declare the buffer first, then the resource, then the map, so they're destroyed in the reverse order:
the map must not outlive the memory it lives in.
```

```hint
`counts[key]` needs a `std::pmr::string` key. Construct it with the arena too, `std::pmr::string(w,
&arena)`; the map's own copy of the key will use the map's allocator either way.
```

```stdin
the cat and the hat and the bat
```

```expected
and 2
bat 1
cat 1
hat 1
the 3
distinct 5
```

```stdin
zeta
alpha zeta
a-very-long-word-that-needs-heap-memory a-very-long-word-that-needs-heap-memory
```

```expected hidden
a-very-long-word-that-needs-heap-memory 2
alpha 1
zeta 2
distinct 3
```

```stdin
```

```expected hidden
distinct 0
```

```checks
must monotonic_buffer_resource :: Allocate from a std::pmr::monotonic_buffer_resource.
must std::pmr::map :: Use a std::pmr::map.
```
:::

:::exercise A logging memory resource {medium}
Write `LoggingResource`, a `std::pmr::memory_resource` that forwards to an upstream resource (default:
`std::pmr::new_delete_resource()`) and keeps statistics:

- `do_allocate` prints `alloc BYTES/ALIGN`, counts the allocation and adds the bytes to the number of
  bytes currently in use (updating the peak);
- `do_deallocate` prints `free BYTES` and subtracts the bytes;
- `do_is_equal` returns true only for the same object;
- `void report() const` prints `allocations=A in_use=B peak=P`.

`main` (given) builds a `std::pmr::vector<std::pmr::string>` on a `LoggingResource`, reserves the number
of words given first, appends each word, copies the vector into a second one on the same resource, and
then reports at several points. Short strings (up to 15 characters) use the string's internal buffer;
longer ones allocate.

```cpp starter
#include <cstddef>
#include <iostream>
#include <memory_resource>
#include <string>
#include <vector>

class LoggingResource : public std::pmr::memory_resource {
public:
    void report() const { std::cout << "allocations=0 in_use=0 peak=0\n"; }
private:
    void* do_allocate(std::size_t bytes, std::size_t align) override {
        return std::pmr::new_delete_resource()->allocate(bytes, align);
    }
    void do_deallocate(void* p, std::size_t bytes, std::size_t align) override {
        std::pmr::new_delete_resource()->deallocate(p, bytes, align);
    }
    bool do_is_equal(const std::pmr::memory_resource& other) const noexcept override { return this == &other; }
};

int main() {
    LoggingResource log;
    std::size_t n;
    std::cin >> n;
    {
        std::pmr::vector<std::pmr::string> words(&log);
        words.reserve(n);
        std::string w;
        for (std::size_t i = 0; i < n && std::cin >> w; ++i) words.emplace_back(w);
        std::cout << "filled\n";
        log.report();
        std::pmr::vector<std::pmr::string> copy(words, &log);
        std::cout << "copied\n";
        log.report();
    }
    std::cout << "destroyed\n";
    log.report();
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <memory_resource>
#include <string>
#include <vector>

class LoggingResource : public std::pmr::memory_resource {
    std::pmr::memory_resource* upstream_;
    std::size_t allocations_ = 0, in_use_ = 0, peak_ = 0;
public:
    explicit LoggingResource(std::pmr::memory_resource* up = std::pmr::new_delete_resource()) : upstream_(up) {}
    void report() const {
        std::cout << "allocations=" << allocations_ << " in_use=" << in_use_ << " peak=" << peak_ << '\n';
    }
private:
    void* do_allocate(std::size_t bytes, std::size_t align) override {
        void* p = upstream_->allocate(bytes, align);   // if this throws, nothing was counted
        std::cout << "alloc " << bytes << '/' << align << '\n';
        ++allocations_;
        in_use_ += bytes;
        peak_ = std::max(peak_, in_use_);
        return p;
    }
    void do_deallocate(void* p, std::size_t bytes, std::size_t align) override {
        std::cout << "free " << bytes << '\n';
        in_use_ -= bytes;
        upstream_->deallocate(p, bytes, align);
    }
    bool do_is_equal(const std::pmr::memory_resource& other) const noexcept override { return this == &other; }
};

int main() {
    LoggingResource log;
    std::size_t n;
    std::cin >> n;
    {
        std::pmr::vector<std::pmr::string> words(&log);
        words.reserve(n);
        std::string w;
        for (std::size_t i = 0; i < n && std::cin >> w; ++i) words.emplace_back(w);
        std::cout << "filled\n";
        log.report();
        std::pmr::vector<std::pmr::string> copy(words, &log);
        std::cout << "copied\n";
        log.report();
    }
    std::cout << "destroyed\n";
    log.report();
}
```

```hint
Forward with `upstream_->allocate(bytes, align)` and `upstream_->deallocate(p, bytes, align)`; the public
`allocate`/`deallocate` of `memory_resource` call your private virtual `do_` functions.
```

```hint
Every long string in the copy allocates again **from `log`**: the copy constructor was given `&log`, and
the vector passes its allocator on to the strings it constructs.
```

```stdin
3
hi a-rather-long-word ok
```

```expected
alloc 120/8
alloc 19/1
filled
allocations=2 in_use=139 peak=139
alloc 120/8
alloc 19/1
copied
allocations=4 in_use=278 peak=278
free 19
free 120
free 19
free 120
destroyed
allocations=4 in_use=0 peak=278
```

```stdin
0
```

```expected hidden
filled
allocations=0 in_use=0 peak=0
copied
allocations=0 in_use=0 peak=0
destroyed
allocations=0 in_use=0 peak=0
```

```stdin
2
exactly15chars! sixteen-chars-xx
```

```expected hidden
alloc 80/8
alloc 17/1
filled
allocations=2 in_use=97 peak=97
alloc 80/8
alloc 17/1
copied
allocations=4 in_use=194 peak=194
free 17
free 80
free 17
free 80
destroyed
allocations=4 in_use=0 peak=194
```

```checks
must public\s+std::pmr::memory_resource :: Derive from std::pmr::memory_resource.
must do_allocate :: Override do_allocate.
must do_is_equal :: Override do_is_equal.
```
:::

:::exercise An object pool {medium}
Write `Pool<T, N>`: storage for up to `N` objects of type `T` in raw slots (`alignas(T) std::byte` arrays,
no `std::vector<T>` or `std::optional`), with a free list of slot indices:

- `template <class... A> int acquire(A&&... args)`: take the **most recently freed** slot (or, initially,
  the lowest-numbered free one), construct a `T` there and return the slot index, or `-1` if the pool is
  full;
- `bool release(int slot)`: destroy the object in that slot and make the slot free; return `false`
  (doing nothing) if the slot isn't in use;
- `T* get(int slot)` (nullptr if the slot is free), `std::size_t in_use() const`;
- the destructor destroys all objects still in use, in increasing slot order.

`main` (given) uses a `Pool<Particle, 4>`. `Particle` prints `+NAME` and `-NAME` on construction and
destruction. Commands: `spawn NAME` (prints `slot S` or `pool full`), `kill S` (prints `double free S`
if `release` returns false), `show` (each slot as `S:NAME` or `S:-`), `count`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <memory>
#include <string>
#include <utility>

struct Particle {
    std::string name;
    explicit Particle(std::string n) : name(std::move(n)) { std::cout << '+' << name << '\n'; }
    ~Particle() { std::cout << '-' << name << '\n'; }
};

template <class T, std::size_t N>
class Pool {
public:
    template <class... A>
    int acquire(A&&...) { return -1; }
    bool release(int) { return false; }
    T* get(int) { return nullptr; }
    std::size_t in_use() const { return 0; }
};

int main() {
    Pool<Particle, 4> pool;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "spawn") {
            std::string name;
            std::cin >> name;
            int s = pool.acquire(name);
            if (s < 0) std::cout << "pool full\n";
            else std::cout << "slot " << s << '\n';
        } else if (cmd == "kill") {
            int s;
            std::cin >> s;
            if (!pool.release(s)) std::cout << "double free " << s << '\n';
        } else if (cmd == "show") {
            for (int s = 0; s < 4; ++s) {
                Particle* p = pool.get(s);
                std::cout << (s ? " " : "") << s << ':' << (p ? p->name : "-");
            }
            std::cout << '\n';
        } else if (cmd == "count") {
            std::cout << pool.in_use() << " in use\n";
        }
    }
    std::cout << "end\n";
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <memory>
#include <new>
#include <string>
#include <utility>

struct Particle {
    std::string name;
    explicit Particle(std::string n) : name(std::move(n)) { std::cout << '+' << name << '\n'; }
    ~Particle() { std::cout << '-' << name << '\n'; }
};

template <class T, std::size_t N>
class Pool {
    struct Slot {
        alignas(T) std::byte storage[sizeof(T)];
    };
    Slot slots_[N];
    bool used_[N] = {};
    int free_[N];            // a stack of free slot indices
    std::size_t free_count_ = N;

    T* ptr(int s) { return std::launder(reinterpret_cast<T*>(slots_[s].storage)); }

public:
    Pool() {
        for (std::size_t i = 0; i < N; ++i) free_[i] = static_cast<int>(N - 1 - i);   // slot 0 on top
    }
    Pool(const Pool&) = delete;
    Pool& operator=(const Pool&) = delete;
    ~Pool() {
        for (std::size_t s = 0; s < N; ++s)
            if (used_[s]) std::destroy_at(ptr(static_cast<int>(s)));
    }

    template <class... A>
    int acquire(A&&... args) {
        if (free_count_ == 0) return -1;
        int s = free_[free_count_ - 1];
        std::construct_at(reinterpret_cast<T*>(slots_[s].storage), std::forward<A>(args)...);   // may throw: slot stays free
        --free_count_;
        used_[s] = true;
        return s;
    }
    bool release(int s) {
        if (s < 0 || s >= static_cast<int>(N) || !used_[s]) return false;
        std::destroy_at(ptr(s));
        used_[s] = false;
        free_[free_count_++] = s;
        return true;
    }
    T* get(int s) { return (s >= 0 && s < static_cast<int>(N) && used_[s]) ? ptr(s) : nullptr; }
    std::size_t in_use() const { return N - free_count_; }
};

int main() {
    Pool<Particle, 4> pool;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "spawn") {
            std::string name;
            std::cin >> name;
            int s = pool.acquire(name);
            if (s < 0) std::cout << "pool full\n";
            else std::cout << "slot " << s << '\n';
        } else if (cmd == "kill") {
            int s;
            std::cin >> s;
            if (!pool.release(s)) std::cout << "double free " << s << '\n';
        } else if (cmd == "show") {
            for (int s = 0; s < 4; ++s) {
                Particle* p = pool.get(s);
                std::cout << (s ? " " : "") << s << ':' << (p ? p->name : "-");
            }
            std::cout << '\n';
        } else if (cmd == "count") {
            std::cout << pool.in_use() << " in use\n";
        }
    }
    std::cout << "end\n";
}
```

```hint
Initialize the free stack so that slot 0 is on top (push `N-1`, ..., `1`, `0`). `acquire` pops, `release`
pushes, so the most recently freed slot is reused first.
```

```hint
Pop the slot only after the constructor succeeded, so a throwing constructor leaves the pool unchanged.
Keep a `bool used_[N]` to detect double frees and to know what to destroy at the end.
```

```stdin
spawn a
spawn b
spawn c
kill 1
spawn d
show
count
```

```expected
+a
slot 0
+b
slot 1
+c
slot 2
-b
+d
slot 1
0:a 1:d 2:c 3:-
3 in use
end
-a
-d
-c
```

```stdin
spawn p
spawn q
spawn r
spawn s
spawn t
kill 2
kill 2
kill 0
spawn u
spawn v
show
kill 9
```

```expected hidden
+p
slot 0
+q
slot 1
+r
slot 2
+s
slot 3
pool full
-r
double free 2
-p
+u
slot 0
+v
slot 2
0:u 1:q 2:v 3:s
double free 9
end
-u
-q
-v
-s
```

```stdin
count
show
kill 0
```

```expected hidden
0 in use
0:- 1:- 2:- 3:-
double free 0
end
```

```checks
must alignas\s*\(\s*T\s*\) :: Store objects in raw, suitably aligned slots.
must construct_at|new\s*\( :: Construct objects in their slots with placement new or construct_at.
mustnot std::vector|std::optional|std::unique_ptr :: Manage the slots yourself.
```
:::
