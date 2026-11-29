---
title: std::pmr and Polymorphic Allocators
summary: Plugging custom allocation strategies into standard containers at run time. The memory_resource interface, the standard resources (monotonic buffers, pools, new_delete and null), polymorphic_allocator and the pmr container aliases, allocator propagation into nested containers, its copy pitfall, and writing your own resources.
---

## The problem with classic allocators

Every standard container has an allocator template parameter: `std::vector<int, MyAlloc<int>>`. That works,
but the allocator is part of the **type**. A `std::vector<int, ArenaAlloc<int>>` can't be passed to a function
taking `const std::vector<int>&`, every function that should accept both must become a template, and stateful
allocators are awkward to write.

C++17's **polymorphic memory resources** (`<memory_resource>`, namespace `std::pmr`) move the choice to run
time: containers hold a pointer to a `std::pmr::memory_resource`, an abstract class with virtual allocate and
deallocate functions. All `std::pmr::vector<int>`s have the same type, whatever memory they use.

## `memory_resource`

```cpp
class memory_resource {
public:
    void* allocate(std::size_t bytes, std::size_t alignment = alignof(std::max_align_t));
    void deallocate(void* p, std::size_t bytes, std::size_t alignment = alignof(std::max_align_t));
    bool is_equal(const memory_resource& other) const noexcept;
    virtual ~memory_resource();
private:
    virtual void* do_allocate(std::size_t bytes, std::size_t alignment) = 0;    // you override these
    virtual void do_deallocate(void* p, std::size_t bytes, std::size_t alignment) = 0;
    virtual bool do_is_equal(const memory_resource& other) const noexcept = 0;
};
```

Note that `deallocate` receives the **size** (and alignment) again. A resource doesn't need headers to remember
sizes, which is what makes pools and arenas cheap.

## The standard resources

| Resource | Strategy | Use it for |
| --- | --- | --- |
| `std::pmr::new_delete_resource()` | forwards to `::operator new`/`delete` | the default |
| `std::pmr::null_memory_resource()` | every allocation throws `std::bad_alloc` | an upstream that forbids falling back to the heap |
| `std::pmr::monotonic_buffer_resource` | an **arena**: bump allocation in an initial buffer, then in growing blocks from its upstream; `deallocate` does nothing; `release()` or destruction frees everything | short-lived work with many allocations |
| `std::pmr::unsynchronized_pool_resource` | **pools**, one per size class, carved from chunks of its upstream; single-threaded | many small objects allocated and freed in any order |
| `std::pmr::synchronized_pool_resource` | the same, thread-safe | shared between threads |

`std::pmr::polymorphic_allocator<T>` is the allocator class that wraps a `memory_resource*`, and `std::pmr`
has an alias for every container that uses it: `std::pmr::vector<T>`, `std::pmr::string`,
`std::pmr::map<K, V>`, `std::pmr::unordered_map<K, V>`, and so on. A container constructed without a resource
uses `std::pmr::get_default_resource()` (normally `new_delete_resource()`; change it with
`set_default_resource`).

### A stack buffer that never touches the heap

```cpp run
#include <cstddef>
#include <iostream>
#include <memory_resource>
#include <new>
#include <vector>

int main() {
    alignas(16) std::byte buffer[64];
    std::pmr::monotonic_buffer_resource arena(buffer, sizeof buffer, std::pmr::null_memory_resource());

    std::pmr::vector<int> a(&arena);
    a.reserve(10);                        // 40 bytes from the buffer
    std::pmr::vector<int> b(&arena);
    b.reserve(6);                         // 24 more: exactly full
    std::cout << "two vectors in 64 bytes of stack\n";
    try {
        std::pmr::vector<int> c(&arena);
        c.push_back(1);                   // no room left, and the upstream refuses
    } catch (const std::bad_alloc&) {
        std::cout << "third vector: bad_alloc (the heap was never used)\n";
    }
}
```

```output
two vectors in 64 bytes of stack
third vector: bad_alloc (the heap was never used)
```

With a real upstream instead (the default is `new_delete_resource()`), the monotonic resource would have
allocated a new block and carried on. A common pattern is a stack buffer sized for the usual case, with the heap
as the fallback for the rare big input.

## Writing a resource

Derive from `std::pmr::memory_resource` and implement the three private virtual functions. This one logs every
call and forwards to an upstream resource:

```cpp run
#include <cstddef>
#include <iostream>
#include <memory_resource>
#include <string>
#include <vector>

class LoggingResource : public std::pmr::memory_resource {
public:
    explicit LoggingResource(std::string name, std::pmr::memory_resource* upstream = std::pmr::new_delete_resource())
        : name_(std::move(name)), upstream_(upstream) {}

private:
    void* do_allocate(std::size_t bytes, std::size_t align) override {
        std::cout << name_ << ": allocate " << bytes << " (align " << align << ")\n";
        return upstream_->allocate(bytes, align);
    }
    void do_deallocate(void* p, std::size_t bytes, std::size_t align) override {
        std::cout << name_ << ": deallocate " << bytes << '\n';
        upstream_->deallocate(p, bytes, align);
    }
    bool do_is_equal(const std::pmr::memory_resource& other) const noexcept override { return this == &other; }

    std::string name_;
    std::pmr::memory_resource* upstream_;
};

int main() {
    LoggingResource log("log");
    {
        std::pmr::vector<int> v(&log);    // on x86-64 with libstdc++: capacity grows 1, 2, 4, 8
        for (int i = 0; i < 5; ++i) v.push_back(i);
        std::cout << "size " << v.size() << ", capacity " << v.capacity() << '\n';
    }
    std::cout << "--- nested containers\n";
    {
        std::pmr::vector<std::pmr::string> names(&log);
        names.reserve(2);
        names.emplace_back("a string long enough to need the heap");   // the string uses `log` too
        names.emplace_back("short");                                    // fits in the SSO buffer: no allocation
        std::cout << "inner resource is log: " << (names[0].get_allocator().resource() == &log) << '\n';

        std::pmr::vector<std::pmr::string> copy = names;                // copies do NOT inherit the resource!
        std::cout << "copy uses log: " << (copy.get_allocator().resource() == &log) << '\n';
    }
}
```

```output
log: allocate 4 (align 4)
log: allocate 8 (align 4)
log: deallocate 4
log: allocate 16 (align 4)
log: deallocate 8
log: allocate 32 (align 4)
log: deallocate 16
size 5, capacity 8
log: deallocate 32
--- nested containers
log: allocate 80 (align 8)
log: allocate 38 (align 1)
inner resource is log: 1
copy uses log: 0
log: deallocate 38
log: deallocate 80
```

Three things to notice:

- **Propagation into elements.** A `std::pmr::vector<std::pmr::string>` passes its resource to every string it
  constructs (*uses-allocator construction*), so a whole tree of nested pmr containers allocates from one
  arena automatically.
- **Copies don't propagate.** Copy construction asks the allocator for
  `select_on_container_copy_construction()`, which for `polymorphic_allocator` returns the **default resource**.
  The copy above went to `new_delete_resource()`, silently. Pass the resource explicitly:
  `std::pmr::vector<std::pmr::string> copy(names, &arena);`
- **Assignment and swap don't move resources either.** Move-assigning between containers with *different*
  resources copies element by element (the resources aren't equal, so the buffer can't be stolen), and swapping
  them is undefined behavior.

## Lifetime rules

A pmr container stores a raw pointer to its resource, so **the resource must outlive every container using
it**. Declare the buffer and resource *before* the containers, so they are destroyed *after* them:

```cpp
void handle_request(const Request& r) {
    std::array<std::byte, 16 * 1024> buffer;                        // 1. storage
    std::pmr::monotonic_buffer_resource arena(buffer.data(), buffer.size());   // 2. resource
    std::pmr::vector<std::pmr::string> tokens(&arena);              // 3. containers
    std::pmr::unordered_map<std::pmr::string, int> counts(&arena);
    ...
}   // destroyed in reverse: containers, then arena (frees its overflow blocks), then buffer
```

Calling `release()` on a monotonic resource (or destroying it) while containers still refer to its memory leaves
them dangling; their destructors would later call `deallocate` (a no-op for monotonic, but not in general) on
memory that is gone.

## When pmr pays off

- **Many small, short-lived allocations**: parsing, per-request or per-frame work. A monotonic arena replaces
  thousands of `malloc`/`free` pairs with pointer bumps and one release.
- **Node-based containers** (`map`, `list`, `unordered_map`): a pool resource hands out nodes without headers and
  keeps them close together.
- **Memory accounting and limits**: a resource that counts bytes, or refuses beyond a budget, works with every
  pmr container unchanged.

The cost is a virtual call per allocation (usually negligible next to `malloc`) and an 8-byte pointer in every
container and every allocator-aware element.

## Common mistakes

- **Resource destroyed before the containers that use it.**
- **Copying a pmr container and expecting the copy to use the same resource.**
- **Mixing `std::string` and `std::pmr::string`**: they are different types; conversions allocate with the default resource.
- **Using `monotonic_buffer_resource` for long-lived data with churn**: freed memory is never reused.
- **A custom `do_is_equal` that returns `true` for different arenas**: containers then steal each other's memory
  on move.

:::quiz
`std::pmr::vector<std::pmr::string> v(&arena);` then `v.emplace_back(40, 'x');`. Where does the string's character
buffer come from?

- [x] `arena`: the vector passes its resource to the strings it constructs
- [ ] The default resource, because the string was constructed without a resource argument
- [ ] The string's small buffer, inside the vector's memory

Uses-allocator construction: the vector's `polymorphic_allocator` constructs the element with itself as the
allocator argument. 40 characters is too big for the small-string buffer, so the string allocates from `arena`.
:::

:::quiz
What happens to memory given back with `deallocate` to a `std::pmr::monotonic_buffer_resource`?

- [ ] It is put on a free list and reused by the next allocation of the same size
- [x] Nothing, until `release()` is called or the resource is destroyed
- [ ] It is returned to the upstream resource immediately

That's the deal a monotonic (arena) resource offers: allocation is a pointer bump, deallocation is free of cost
because it does nothing, and everything is released at once.
:::

:::exercise Out of buffer {easy}
Use a `std::pmr::monotonic_buffer_resource` over a fixed buffer with `std::pmr::null_memory_resource()` as its
upstream, so it can never fall back to the heap.

**Input:** the buffer size `B` (at most 1024; use the first `B` bytes of an `alignas(16)` array of 1024
`std::byte`), then commands until the input ends:
- `vector N`: create a `std::pmr::vector<int>` that uses the resource, `reserve(N)` it, and keep it alive (in a
  `std::vector<std::pmr::vector<int>>` or similar); print `vector N: ok`, or `vector N: bad_alloc` if the
  reservation throws `std::bad_alloc` (then don't keep it);
- `release`: destroy all kept vectors, then call `release()` on the resource; print `released`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <memory_resource>
#include <new>
#include <string>
#include <vector>

int main() {
    std::size_t size;
    std::cin >> size;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "vector") {
            int n;
            std::cin >> n;
            std::cout << "vector " << n << ": ok\n";
        } else if (cmd == "release") {
            std::cout << "released\n";
        }
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <list>
#include <memory_resource>
#include <new>
#include <string>
#include <vector>

int main() {
    std::size_t size;
    std::cin >> size;
    alignas(16) static std::byte buffer[1024];
    std::pmr::monotonic_buffer_resource arena(buffer, size, std::pmr::null_memory_resource());
    std::list<std::pmr::vector<int>> kept;      // declared after the resource: destroyed before it

    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "vector") {
            std::size_t n;
            std::cin >> n;
            try {
                std::pmr::vector<int> v(&arena);
                v.reserve(n);
                kept.push_back(std::move(v));
                std::cout << "vector " << n << ": ok\n";
            } catch (const std::bad_alloc&) {
                std::cout << "vector " << n << ": bad_alloc\n";
            }
        } else if (cmd == "release") {
            kept.clear();                        // nothing may point into the arena any more
            arena.release();
            std::cout << "released\n";
        }
    }
}
```

```hint
`std::pmr::monotonic_buffer_resource arena(buffer, size, std::pmr::null_memory_resource());` then construct
each vector with `&arena`. `reserve(n)` asks the resource for `n * sizeof(int)` bytes.
```

```hint
Moving a pmr vector into a container of the same resource keeps its buffer; the kept vectors must be destroyed
before `release()`.
```

```stdin
64
vector 10
vector 6
vector 1
vector 0
```

```expected
vector 10: ok
vector 6: ok
vector 1: bad_alloc
vector 0: ok
```

```stdin
40
vector 11
vector 10
release
vector 5
vector 5
release
vector 10
```

```expected hidden
vector 11: bad_alloc
vector 10: ok
released
vector 5: ok
vector 5: ok
released
vector 10: ok
```

```checks
must monotonic_buffer_resource :: Use std::pmr::monotonic_buffer_resource.
must null_memory_resource :: Use the null resource as the upstream.
must release\s*\( :: Release the arena with release().
```
:::

:::exercise A counting memory resource {medium}
Write `CountingResource`, a `std::pmr::memory_resource` that forwards to an upstream resource
(`std::pmr::new_delete_resource()`) and keeps statistics: bytes currently in use, the peak of that value,
the number of live allocations, and the total number of `allocate` calls.

**Input:** commands until the input ends:
- `alloc NAME SIZE ALIGN`: `allocate(SIZE, ALIGN)` and remember the pointer under `NAME`;
- `free NAME`: `deallocate` it with the same size and alignment;
- `vector N`: create a `std::pmr::vector<int>` using the resource, `reserve(N)`, and destroy it right away;
- `stats`: print `in_use=U peak=P live=L total=T`.

The harness (given in the starter) does the parsing; implement the class.

```cpp starter
#include <cstddef>
#include <iostream>
#include <map>
#include <memory_resource>
#include <string>
#include <utility>
#include <vector>

class CountingResource : public std::pmr::memory_resource {
public:
    std::size_t in_use = 0, peak = 0, live = 0, total = 0;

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
    CountingResource res;
    std::map<std::string, std::pair<void*, std::pair<std::size_t, std::size_t>>> live;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::string name;
            std::size_t size, align;
            std::cin >> name >> size >> align;
            live[name] = {res.allocate(size, align), {size, align}};
        } else if (cmd == "free") {
            std::string name;
            std::cin >> name;
            auto [p, sa] = live.at(name);
            res.deallocate(p, sa.first, sa.second);
            live.erase(name);
        } else if (cmd == "vector") {
            std::size_t n;
            std::cin >> n;
            std::pmr::vector<int> v(&res);
            v.reserve(n);
        } else if (cmd == "stats") {
            std::cout << "in_use=" << res.in_use << " peak=" << res.peak << " live=" << res.live
                      << " total=" << res.total << '\n';
        }
    }
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <map>
#include <memory_resource>
#include <string>
#include <utility>
#include <vector>

class CountingResource : public std::pmr::memory_resource {
public:
    explicit CountingResource(std::pmr::memory_resource* upstream = std::pmr::new_delete_resource())
        : upstream_(upstream) {}

    std::size_t in_use = 0, peak = 0, live = 0, total = 0;

private:
    void* do_allocate(std::size_t bytes, std::size_t align) override {
        void* p = upstream_->allocate(bytes, align);   // may throw: count only after success
        in_use += bytes;
        peak = std::max(peak, in_use);
        ++live;
        ++total;
        return p;
    }
    void do_deallocate(void* p, std::size_t bytes, std::size_t align) override {
        upstream_->deallocate(p, bytes, align);
        in_use -= bytes;
        --live;
    }
    bool do_is_equal(const std::pmr::memory_resource& other) const noexcept override { return this == &other; }

    std::pmr::memory_resource* upstream_;
};

int main() {
    CountingResource res;
    std::map<std::string, std::pair<void*, std::pair<std::size_t, std::size_t>>> live;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::string name;
            std::size_t size, align;
            std::cin >> name >> size >> align;
            live[name] = {res.allocate(size, align), {size, align}};
        } else if (cmd == "free") {
            std::string name;
            std::cin >> name;
            auto [p, sa] = live.at(name);
            res.deallocate(p, sa.first, sa.second);
            live.erase(name);
        } else if (cmd == "vector") {
            std::size_t n;
            std::cin >> n;
            std::pmr::vector<int> v(&res);
            v.reserve(n);
        } else if (cmd == "stats") {
            std::cout << "in_use=" << res.in_use << " peak=" << res.peak << " live=" << res.live
                      << " total=" << res.total << '\n';
        }
    }
    for (auto& [name, entry] : live) res.deallocate(entry.first, entry.second.first, entry.second.second);
}
```

```hint
Update the counters in `do_allocate` only after the upstream call succeeded (it may throw), and keep `peak`
as the running maximum of `in_use`.
```

```hint
`deallocate` receives the same size that was allocated, so you don't need to remember sizes yourself.
`reserve(0)` doesn't allocate at all.
```

```stdin
alloc a 100 8
alloc b 28 4
stats
free a
stats
vector 50
stats
```

```expected
in_use=128 peak=128 live=2 total=2
in_use=28 peak=128 live=1 total=2
in_use=28 peak=228 live=1 total=3
```

```stdin
stats
vector 0
vector 4
alloc x 1 1
alloc y 4096 64
free y
alloc z 10 16
stats
free x
free z
stats
```

```expected hidden
in_use=0 peak=0 live=0 total=0
in_use=11 peak=4097 live=2 total=4
in_use=0 peak=4097 live=0 total=4
```

```checks
must do_allocate :: Override do_allocate.
must do_deallocate :: Override do_deallocate.
```
:::

:::exercise Size-class pool resource {hard}
Implement a pool `memory_resource` similar to a simplified `unsynchronized_pool_resource`.

- Size classes are **16, 32, 64 and 128** bytes. A request (with `align <= 16`) uses the smallest class that is
  `>= bytes`; a request of 0 bytes uses class 16. Requests larger than 128 bytes go straight to the upstream
  resource (`allocate` and `deallocate` are forwarded unchanged).
- Each class has an intrusive free list. When it is empty, the pool gets a **chunk** of 4 blocks from the upstream
  (`upstream->allocate(4 * class, 16)`) and puts its blocks on the free list so that they are handed out in
  address order (the lowest first).
- `deallocate` pushes the block onto the front of its class's free list (LIFO).
- The destructor returns every chunk to the upstream (`deallocate(chunk, 4 * class, 16)`), in the order the chunks
  were created.

The starter provides the harness and an upstream `LoggingResource` that prints `upstream allocate N` and
`upstream deallocate N`. Commands: `alloc NAME SIZE` (calls `pool.allocate(SIZE, 8)`), `free NAME`
(`pool.deallocate` with the same size). For each `alloc`, print either `NAME = upstream` or
`NAME = class C chunk K block B`: the chunk number `K` (0 for the first chunk the pool ever created, then 1, ...)
and the block index `B` (0 to 3) within the chunk. For each `free`, print `free NAME`. After the input ends the
pool is destroyed, then the harness prints `done`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <map>
#include <memory_resource>
#include <string>
#include <utility>
#include <vector>

class LoggingResource : public std::pmr::memory_resource {
    void* do_allocate(std::size_t bytes, std::size_t align) override {
        std::cout << "upstream allocate " << bytes << '\n';
        return std::pmr::new_delete_resource()->allocate(bytes, align);
    }
    void do_deallocate(void* p, std::size_t bytes, std::size_t align) override {
        std::cout << "upstream deallocate " << bytes << '\n';
        std::pmr::new_delete_resource()->deallocate(p, bytes, align);
    }
    bool do_is_equal(const std::pmr::memory_resource& o) const noexcept override { return this == &o; }
};

int main() {
    LoggingResource upstream;
    std::string cmd;
    while (std::cin >> cmd) {
    }
    std::cout << "done\n";
}
```

```cpp solution
#include <cstddef>
#include <cstring>
#include <iostream>
#include <map>
#include <memory_resource>
#include <string>
#include <utility>
#include <vector>

class LoggingResource : public std::pmr::memory_resource {
    void* do_allocate(std::size_t bytes, std::size_t align) override {
        std::cout << "upstream allocate " << bytes << '\n';
        return std::pmr::new_delete_resource()->allocate(bytes, align);
    }
    void do_deallocate(void* p, std::size_t bytes, std::size_t align) override {
        std::cout << "upstream deallocate " << bytes << '\n';
        std::pmr::new_delete_resource()->deallocate(p, bytes, align);
    }
    bool do_is_equal(const std::pmr::memory_resource& o) const noexcept override { return this == &o; }
};

class PoolResource : public std::pmr::memory_resource {
public:
    static constexpr std::size_t classes[4] = {16, 32, 64, 128};
    static constexpr std::size_t blocks_per_chunk = 4;

    explicit PoolResource(std::pmr::memory_resource* upstream) : upstream_(upstream) {}
    PoolResource(const PoolResource&) = delete;
    PoolResource& operator=(const PoolResource&) = delete;
    ~PoolResource() override {
        for (const Chunk& c : chunks_) upstream_->deallocate(c.base, blocks_per_chunk * c.block_size, 16);
    }

    // which chunk and block a pooled pointer belongs to
    std::pair<std::size_t, std::size_t> locate(const void* p) const {
        const auto* b = static_cast<const std::byte*>(p);
        for (std::size_t k = 0; k < chunks_.size(); ++k) {
            const Chunk& c = chunks_[k];
            if (b >= c.base && b < c.base + blocks_per_chunk * c.block_size)
                return {k, static_cast<std::size_t>(b - c.base) / c.block_size};
        }
        return {static_cast<std::size_t>(-1), 0};
    }

    static int class_index(std::size_t bytes) {
        for (int i = 0; i < 4; ++i)
            if (bytes <= classes[i]) return i;
        return -1;
    }

private:
    struct Chunk {
        std::byte* base;
        std::size_t block_size;
    };

    void* do_allocate(std::size_t bytes, std::size_t align) override {
        const int ci = class_index(bytes);
        if (ci < 0) return upstream_->allocate(bytes, align);
        if (!free_[ci]) refill(ci);
        std::byte* block = free_[ci];
        std::memcpy(&free_[ci], block, sizeof(std::byte*));      // pop: the link is stored in the block
        return block;
    }

    void do_deallocate(void* p, std::size_t bytes, std::size_t align) override {
        const int ci = class_index(bytes);
        if (ci < 0) return upstream_->deallocate(p, bytes, align);
        auto* block = static_cast<std::byte*>(p);
        std::memcpy(block, &free_[ci], sizeof(std::byte*));      // push
        free_[ci] = block;
    }

    bool do_is_equal(const std::pmr::memory_resource& o) const noexcept override { return this == &o; }

    void refill(int ci) {
        const std::size_t size = classes[ci];
        auto* base = static_cast<std::byte*>(upstream_->allocate(blocks_per_chunk * size, 16));
        chunks_.push_back({base, size});
        for (std::size_t i = blocks_per_chunk; i-- > 0;) {        // push the highest first, so the lowest pops first
            std::byte* block = base + i * size;
            std::memcpy(block, &free_[ci], sizeof(std::byte*));
            free_[ci] = block;
        }
    }

    std::pmr::memory_resource* upstream_;
    std::byte* free_[4] = {nullptr, nullptr, nullptr, nullptr};
    std::vector<Chunk> chunks_;
};

int main() {
    LoggingResource upstream;
    {
        PoolResource pool(&upstream);
        std::map<std::string, std::pair<void*, std::size_t>> live;
        std::string cmd;
        while (std::cin >> cmd) {
            if (cmd == "alloc") {
                std::string name;
                std::size_t size;
                std::cin >> name >> size;
                void* p = pool.allocate(size, 8);
                live[name] = {p, size};
                const int ci = PoolResource::class_index(size);
                if (ci < 0) {
                    std::cout << name << " = upstream\n";
                } else {
                    auto [chunk, block] = pool.locate(p);
                    std::cout << name << " = class " << PoolResource::classes[ci] << " chunk " << chunk
                              << " block " << block << '\n';
                }
            } else if (cmd == "free") {
                std::string name;
                std::cin >> name;
                auto [p, size] = live.at(name);
                pool.deallocate(p, size, 8);
                live.erase(name);
                std::cout << "free " << name << '\n';
            }
        }
    }
    std::cout << "done\n";
}
```

```hint
Store each free list as a `std::byte*` head per class, with the "next" pointer written into the first 8 bytes
of each free block (`std::memcpy` in and out). Blocks are at least 16 bytes, so the link always fits.
```

```hint
Keep a `std::vector` of chunks (base pointer and block size) in creation order: the destructor needs it to give
the memory back, and it lets you compute "chunk K block B" by finding the chunk whose address range contains
the pointer.
```

```hint
To hand out a new chunk's blocks lowest-address first with a LIFO list, push them in reverse order (block 3
first, block 0 last).
```

```stdin
alloc a 10
alloc b 16
alloc c 17
alloc d 200
free b
alloc e 1
free d
```

```expected
upstream allocate 64
a = class 16 chunk 0 block 0
b = class 16 chunk 0 block 1
upstream allocate 128
c = class 32 chunk 1 block 0
upstream allocate 200
d = upstream
free b
e = class 16 chunk 0 block 1
upstream deallocate 200
free d
upstream deallocate 64
upstream deallocate 128
done
```

```stdin
alloc a 64
alloc b 64
alloc c 64
alloc d 64
alloc e 64
free b
free d
alloc f 50
alloc g 33
alloc h 128
alloc i 129
free i
```

```expected hidden
upstream allocate 256
a = class 64 chunk 0 block 0
b = class 64 chunk 0 block 1
c = class 64 chunk 0 block 2
d = class 64 chunk 0 block 3
upstream allocate 256
e = class 64 chunk 1 block 0
free b
free d
f = class 64 chunk 0 block 3
g = class 64 chunk 0 block 1
upstream allocate 512
h = class 128 chunk 2 block 0
upstream allocate 129
i = upstream
upstream deallocate 129
free i
upstream deallocate 256
upstream deallocate 256
upstream deallocate 512
done
```

```stdin
alloc z 0
free z
alloc y 16
alloc x 12
free x
free y
alloc w 8
```

```expected hidden
upstream allocate 64
z = class 16 chunk 0 block 0
free z
y = class 16 chunk 0 block 0
x = class 16 chunk 0 block 1
free x
free y
w = class 16 chunk 0 block 0
upstream deallocate 64
done
```

```checks
must memory_resource :: Derive from std::pmr::memory_resource.
must do_allocate :: Override do_allocate.
must do_deallocate :: Override do_deallocate.
```
:::
