---
title: Finding Leaks and Use-After-Free with Sanitizers
summary: The memory bugs that crash systems code, and the tools that catch them. Leaks, use-after-free, double free, buffer overflows and uninitialized reads; how AddressSanitizer's shadow memory, redzones and quarantine work; reading ASan, LeakSanitizer, UBSan and Valgrind reports line by line.
---

## The bug zoo

Every one of these is undefined behavior. Most "work" most of the time, which is exactly what makes them
dangerous. (Shown as plain fences: they are bugs, so the course never runs them.)

```cpp
// 1. leak: the only pointer to the allocation is lost
void leak() { int* p = new int[100]; }                    // never deleted

// 2. use-after-free: reading or writing through a dangling pointer
int* p = new int(42);
delete p;
std::cout << *p;                                          // may print 42, garbage, or crash later

// 3. double free: corrupts the allocator's free lists
delete p;

// 4. heap buffer overflow: one past the end
std::vector<int> v(10);
v[10] = 1;                                                // operator[] doesn't check

// 5. stack buffer overflow
char name[8];
std::strcpy(name, "too long for this");

// 6. use after return / scope
int& dangling() { int local = 1; return local; }

// 7. mismatched allocation functions
int* a = new int[10];
delete a;                                                 // must be delete[]

// 8. uninitialized read
int x;
if (x > 0) { ... }

// 9. iterator / reference invalidation: a use-after-free in disguise
std::vector<int> w{1, 2, 3};
int& first = w[0];
w.push_back(4);                                           // reallocates: `first` now dangles
first = 7;
```

The common thread: the program's idea of what memory belongs to which object diverges from the allocator's.
A write through a dangling pointer lands in memory that now belongs to *someone else* (often the allocator's
own free-list pointers), and the crash happens much later, somewhere unrelated. That's why debugging these by
staring at the crash site rarely works, and why tools exist that catch the bad access **at the moment it
happens**.

## AddressSanitizer

Compile and link with `-fsanitize=address -g -fno-omit-frame-pointer` (GCC and Clang). The compiler then
inserts a check before **every** memory load and store, and the ASan runtime replaces `malloc`/`free`. The
program runs about 2x slower and uses 2 to 3x more memory, which is cheap enough to run whole test suites
under it.

### Shadow memory

ASan reserves a **shadow** region: one shadow byte for every 8 bytes ("granule") of application memory, at
`shadow = (address >> 3) + 0x7fff8000` on x86-64 Linux. Each shadow byte says how much of its granule may be
accessed:

| Shadow value | Meaning |
| --- | --- |
| `00` | all 8 bytes addressable |
| `01` to `07` | only the first k bytes addressable (the end of an allocation that isn't a multiple of 8) |
| `fa` | heap left/right **redzone** (never valid) |
| `fd` | **freed** heap memory |
| `f1`, `f2`, `f3` | stack redzones (left, middle, right of local arrays) |
| `f8` | stack memory used after its scope ended |
| `f9` | redzone around a global |

The check inserted before a 4-byte load from address `a` is, in essence:

```cpp
std::int8_t k = *reinterpret_cast<std::int8_t*>((a >> 3) + 0x7fff8000);
if (k != 0 && static_cast<std::int8_t>((a & 7) + 4 - 1) >= k) report_error(a, 4);   // negative k: always bad
```

### Redzones and the quarantine

ASan's `malloc` surrounds every allocation with **redzones**, poisoned bytes that no valid access can touch, so
running off either end of a buffer hits poison immediately. A 10-byte allocation looks like this in shadow
memory:

```text
 granule:   ... | left redzone | bytes 0-7 | bytes 8-9 + 6 pad | right redzone | ...
 shadow:    ... |   fa   fa    |    00     |        02         |    fa   fa    | ...
```

`free` doesn't give memory back right away. It poisons the whole block as `fd` and puts it in a **quarantine**
(a FIFO of recently freed blocks, 256 MB by default). Only blocks that leave the quarantine can be reused. As
long as a freed block sits there, any access through a dangling pointer hits `fd` and is reported. If the
block has already been recycled for another allocation, the dangling access touches valid memory and ASan
**can't** see it; a bigger quarantine (`ASAN_OPTIONS=quarantine_size_mb=...`) catches more.

### Reading an ASan report

```text
=================================================================
==31337==ERROR: AddressSanitizer: heap-use-after-free on address 0x602000000010 at pc 0x5555555552a7 bp 0x7ffc... sp 0x7ffc...
READ of size 4 at 0x602000000010 thread T0
    #0 0x5555555552a6 in main /home/me/uaf.cpp:7
    #1 0x7ffff7829d8f in __libc_start_call_main
    #2 0x555555555184 in _start

0x602000000010 is located 0 bytes inside of 4-byte region [0x602000000010,0x602000000014)
freed by thread T0 here:
    #0 0x7ffff7cb7cb8 in operator delete(void*, unsigned long)
    #1 0x555555555278 in main /home/me/uaf.cpp:6

previously allocated by thread T0 here:
    #0 0x7ffff7cb71d8 in operator new(unsigned long)
    #1 0x555555555257 in main /home/me/uaf.cpp:5

SUMMARY: AddressSanitizer: heap-use-after-free /home/me/uaf.cpp:7 in main
Shadow bytes around the buggy address:
  0x0c047fff7ff0: 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
=>0x0c047fff8000: fa fa[fd]fa fa fa fa fa fa fa fa fa fa fa fa fa
==31337==ABORTING
```

Read it top to bottom:

1. **The kind of bug** (`heap-use-after-free`, `heap-buffer-overflow`, `stack-buffer-overflow`,
   `double-free`, `stack-use-after-return`, ...) and the **access**: a 4-byte read.
2. **Where** it happened: the first stack trace, `uaf.cpp:7`.
3. **Which object** the address belongs to: "0 bytes inside of 4-byte region" (for overflows: "N bytes to the
   right of"), with the region's bounds.
4. **Its history**: where it was freed and where it was allocated. This is the part no debugger gives you, and
   it usually points straight at the bug.
5. The **shadow bytes** around the address, with the bad one in brackets.

By default ASan aborts on the first error, since everything after it is suspect.

## LeakSanitizer

ASan includes **LeakSanitizer** (LSan) on Linux: at exit, it scans memory for pointers to heap blocks, and any
block that nothing points to is reported, grouped by allocation stack:

```text
==4242==ERROR: LeakSanitizer: detected memory leaks

Direct leak of 400 byte(s) in 1 object(s) allocated from:
    #0 0x7f2a1c2b8c3d in operator new[](unsigned long)
    #1 0x55d0a1e0d1a9 in leak() /home/me/leak.cpp:3
    #2 0x55d0a1e0d1c5 in main /home/me/leak.cpp:7

Indirect leak of 64 byte(s) in 2 object(s) allocated from:
    ...

SUMMARY: AddressSanitizer: 464 byte(s) leaked in 3 allocation(s).
```

A **direct** leak is unreachable from anywhere; an **indirect** leak is reachable only from other leaked blocks
(the nodes of a leaked list). Fix the direct ones and the indirect ones usually disappear. Use
`ASAN_OPTIONS=detect_leaks=0` to turn it off, or LSan alone with `-fsanitize=leak`.

## The other sanitizers and Valgrind

- **UndefinedBehaviorSanitizer** (`-fsanitize=undefined`): signed overflow, shifts by too much, misaligned
  pointers, `nullptr` dereferences, out-of-range enum values, invalid downcasts. Very cheap; combine it with
  ASan. Reports look like
  `uaf.cpp:12:9: runtime error: load of misaligned address 0x... for type 'int', which requires 4 byte alignment`.
- **MemorySanitizer** (`-fsanitize=memory`, Clang only): use of uninitialized values. The whole program,
  including libraries, must be instrumented.
- **ThreadSanitizer** (`-fsanitize=thread`): data races (see the concurrency modules).
- **Valgrind memcheck** runs the *unmodified* binary on a simulated CPU, 20 to 50x slower. No recompilation
  needed, and it detects uninitialized reads; it doesn't see stack and global overflows. Its leak report says
  "definitely lost" (direct), "indirectly lost", "possibly lost" (only interior pointers) and "still reachable"
  (a global still points to it; usually harmless).
- **Hardened standard library modes**: `-D_GLIBCXX_ASSERTIONS` adds bounds checks to `operator[]`, `front()`,
  `back()` and more in libstdc++, at a small cost, even in release builds.

## Prevention beats detection

The tools find bugs; the design of modern C++ prevents them:

| Bug | Prevented by |
| --- | --- |
| leaks, double free | RAII: `std::unique_ptr`, containers, no naked `new`/`delete` |
| dangling pointers | clear ownership; `std::shared_ptr`/`std::weak_ptr` where ownership really is shared; don't store references to container elements across modifications |
| overflows | `std::vector::at`, `std::span`, range-based `for`, `std::string` instead of `char[]` |
| mismatched new/delete | `std::make_unique<T[]>(n)` or `std::vector` |
| uninitialized reads | always initialize (`int x{};`), `-Wall -Wextra` (`-Wmaybe-uninitialized`) |

And run the test suite under ASan+UBSan in CI. It's the single most effective habit for C++ systems code.

## Common mistakes

- **Testing only without sanitizers**, then debugging production crashes by hand.
- **Ignoring "possibly lost" or indirect leaks** because they "aren't real".
- **Assuming a clean ASan run proves there's no use-after-free**: recycled memory hides dangling accesses, and
  ASan only sees the paths your tests execute.
- **Custom allocators without ASan annotations**: the sanitizer sees one big `malloc`ed block and misses every
  bug inside it.

:::quiz
ASan shadow memory for a 13-byte heap allocation that starts at an 8-byte-aligned address: what are the two
shadow bytes covering the allocation itself?

- [ ] `00 00`
- [x] `00 05`
- [ ] `08 05`
- [ ] `00 fa`

The first granule (bytes 0 to 7) is fully addressable: `00`. The second covers bytes 8 to 15, of which only the
first 5 (8 to 12) belong to the allocation: `05`.
:::

:::quiz
A program frees a 64-byte object, allocates many other objects, then reads the freed object through a dangling
pointer. Under ASan the read is **not** reported. What is the most likely reason?

- [ ] ASan doesn't detect use-after-free on reads, only on writes
- [x] The freed block left the quarantine and was reused for another allocation, so the address is valid again
- [ ] 64-byte blocks are too large to be poisoned

Freed memory is poisoned only while it sits in the quarantine. Once it's recycled, the dangling pointer points
into a live allocation, and the access looks legitimate.
:::

:::exercise Shadow bytes {easy}
Compute AddressSanitizer's shadow bytes for an allocation and check accesses against them.

**Input:** commands until the input ends:
- `alloc N` (`N >= 1`): a new current allocation of `N` bytes starting at an 8-aligned address. Print its shadow:
  `shadow: fa fa` (the left redzone), then one byte per granule of the allocation (`00` for a full granule, `0k`
  for a final granule with `k` valid bytes), then `fa fa` (the right redzone), all separated by spaces.
- `access OFF SIZE`: an access of `SIZE >= 1` bytes at offset `OFF` (possibly negative) from the start of the
  current allocation. Print `ok` if every byte is addressable, otherwise `heap-buffer-overflow at offset X`
  where `X` is the first bad byte. Use the shadow encoding to decide: byte `x` is addressable if
  `0 <= x < 8 * granules` and its granule's shadow `k` is 0 or `x % 8 < k`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            long n;
            std::cin >> n;
            std::cout << "shadow: fa fa fa fa\n";
        } else if (cmd == "access") {
            long off, size;
            std::cin >> off >> size;
            std::cout << "ok\n";
        }
    }
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<int> shadow;            // one entry per granule of the current allocation
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            long n;
            std::cin >> n;
            shadow.clear();
            for (long done = 0; done < n; done += 8) shadow.push_back(n - done >= 8 ? 0 : static_cast<int>(n - done));
            std::cout << "shadow: fa fa";
            for (int k : shadow) std::cout << ' ' << std::setw(2) << std::setfill('0') << k;
            std::cout << " fa fa\n";
        } else if (cmd == "access") {
            long off, size;
            std::cin >> off >> size;
            auto addressable = [&](long x) {
                if (x < 0 || x >= 8 * static_cast<long>(shadow.size())) return false;
                int k = shadow[static_cast<std::size_t>(x / 8)];
                return k == 0 || x % 8 < k;
            };
            long bad = off;
            while (bad < off + size && addressable(bad)) ++bad;
            if (bad == off + size) std::cout << "ok\n";
            else std::cout << "heap-buffer-overflow at offset " << bad << '\n';
        }
    }
}
```

```hint
Granule `g` covers bytes `8g` to `8g + 7`. For an allocation of `N` bytes there are `ceil(N / 8)` granules; all
are `00` except possibly the last one, which is `N % 8` if that isn't zero.
```

```hint
Careful with negative offsets: `x / 8` and `x % 8` round toward zero in C++. Check `x < 0` first (those bytes are
in the left redzone).
```

```stdin
alloc 10
access 0 4
access 8 2
access 8 4
access -1 1
```

```expected
shadow: fa fa 00 02 fa fa
ok
ok
heap-buffer-overflow at offset 10
heap-buffer-overflow at offset -1
```

```stdin
alloc 16
access 12 4
access 15 2
alloc 1
access 0 1
access 1 1
alloc 23
access 20 3
access -16 40
```

```expected hidden
shadow: fa fa 00 00 fa fa
ok
heap-buffer-overflow at offset 16
shadow: fa fa 01 fa fa
ok
heap-buffer-overflow at offset 1
shadow: fa fa 00 00 07 fa fa
ok
heap-buffer-overflow at offset -16
```
:::

:::exercise Leak report {medium}
Write the report LeakSanitizer prints at exit, from a log of allocations and frees.

**Input:** events until the input ends:
- `alloc ID SIZE SITE`: allocation number `ID` of `SIZE` bytes, made at source location `SITE` (one word, like `parser.cpp:42`);
- `free ID`.

If a `free` names an `ID` that was already freed, print `ERROR: AddressSanitizer: attempting double-free on ID`
and stop (nothing else is printed). If it names an `ID` never allocated, print
`ERROR: AddressSanitizer: attempting free on address which was not malloc()-ed: ID` and stop.

Otherwise, at the end: if nothing leaked print `no leaks`. Else group the leaked allocations by `SITE` and print,
for each site, sorted by leaked bytes (descending), then by site name:
`Direct leak of B byte(s) in K object(s) allocated from: SITE`, and finally
`SUMMARY: AddressSanitizer: B byte(s) leaked in K allocation(s).`

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
    std::cout << "no leaks\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <tuple>
#include <vector>

struct Allocation {
    long size;
    std::string site;
};

int main() {
    std::map<std::string, Allocation> live;
    std::set<std::string> freed;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::string id, site;
            long size;
            std::cin >> id >> size >> site;
            live[id] = Allocation{size, site};
            freed.erase(id);                 // an id can be reused for a new allocation
        } else if (cmd == "free") {
            std::string id;
            std::cin >> id;
            if (live.erase(id)) {
                freed.insert(id);
            } else if (freed.contains(id)) {
                std::cout << "ERROR: AddressSanitizer: attempting double-free on " << id << '\n';
                return 0;
            } else {
                std::cout << "ERROR: AddressSanitizer: attempting free on address which was not malloc()-ed: " << id << '\n';
                return 0;
            }
        }
    }
    if (live.empty()) {
        std::cout << "no leaks\n";
        return 0;
    }
    std::map<std::string, std::pair<long, long>> by_site;     // site -> (bytes, objects)
    long bytes = 0, count = 0;
    for (const auto& [id, a] : live) {
        by_site[a.site].first += a.size;
        ++by_site[a.site].second;
        bytes += a.size;
        ++count;
    }
    std::vector<std::tuple<long, std::string, long>> rows;
    for (const auto& [site, bc] : by_site) rows.emplace_back(bc.first, site, bc.second);
    std::sort(rows.begin(), rows.end(), [](const auto& a, const auto& b) {
        if (std::get<0>(a) != std::get<0>(b)) return std::get<0>(a) > std::get<0>(b);
        return std::get<1>(a) < std::get<1>(b);
    });
    for (const auto& [b, site, k] : rows)
        std::cout << "Direct leak of " << b << " byte(s) in " << k << " object(s) allocated from: " << site << '\n';
    std::cout << "SUMMARY: AddressSanitizer: " << bytes << " byte(s) leaked in " << count << " allocation(s).\n";
}
```

```hint
Keep the live allocations in a map from ID to (size, site), plus a set of IDs that have been freed, so that a
second `free` can be told apart from a `free` of something never allocated.
```

```hint
Group the survivors by site with a second map, then copy into a vector and sort with a custom comparator:
bytes descending, site name ascending.
```

```stdin
alloc 1 400 leak.cpp:3
alloc 2 32 list.cpp:10
alloc 3 32 list.cpp:10
alloc 4 8 main.cpp:5
free 4
```

```expected
Direct leak of 400 byte(s) in 1 object(s) allocated from: leak.cpp:3
Direct leak of 64 byte(s) in 2 object(s) allocated from: list.cpp:10
SUMMARY: AddressSanitizer: 464 byte(s) leaked in 3 allocation(s).
```

```stdin
alloc a 10 x.cpp:1
alloc b 20 y.cpp:2
free a
free b
```

```expected hidden
no leaks
```

```stdin
alloc a 10 x.cpp:1
free a
free a
alloc b 5 y.cpp:1
```

```expected hidden
ERROR: AddressSanitizer: attempting double-free on a
```

```stdin
alloc k 16 b.cpp:1
alloc m 16 a.cpp:1
free zzz
```

```expected hidden
ERROR: AddressSanitizer: attempting free on address which was not malloc()-ed: zzz
```

```stdin
alloc p 50 z.cpp:9
alloc q 50 a.cpp:9
alloc r 100 m.cpp:9
```

```expected hidden
Direct leak of 100 byte(s) in 1 object(s) allocated from: m.cpp:9
Direct leak of 50 byte(s) in 1 object(s) allocated from: a.cpp:9
Direct leak of 50 byte(s) in 1 object(s) allocated from: z.cpp:9
SUMMARY: AddressSanitizer: 200 byte(s) leaked in 3 allocation(s).
```
:::

:::exercise ASan in miniature {hard}
Simulate AddressSanitizer's heap: redzones, shadow states, a quarantine, and the reports.

**Heap.** Addresses start at 0. A new chunk for a request of `N` bytes has capacity `cap = round_up(N, 8)` and
is laid out as a 16-byte left redzone, `cap` bytes, and a 16-byte right redzone; it is placed at the current end
of the heap, which then moves forward by `cap + 32`. The **user address** is the chunk start + 16. Inside a live
chunk, bytes `[user, user + N)` are addressable; the padding `[user + N, user + cap)` and both redzones are not.

**Free and quarantine.** Freeing a live chunk makes its whole user area freed memory and appends it to a FIFO
quarantine. The quarantine holds at most `Q` bytes (the sum of the chunks' `cap`); while it holds more, its
oldest chunk is evicted and becomes *available*. A `malloc` first reuses the **first available chunk** (in
eviction order) whose `cap` is at least `round_up(N, 8)`: it becomes live again with size `N` at the same
address. Otherwise it creates a new chunk.

**Commands** (variables hold addresses; several variables may hold the same address):

| Command | Behavior | Output |
| --- | --- | --- |
| `malloc V N` | allocate, store the user address in `V` | `V = ADDR` |
| `free V` | free the chunk whose user address is `V`'s address | `free V`, or `ERROR: double-free on ADDR` (chunk not live), or `ERROR: free of non-malloc address ADDR` |
| `read V OFF SIZE` | access `[A, A + SIZE)` with `A` = address of `V` + `OFF` | `read A SIZE ok`, or an error for the **first** bad byte `B` (below) |
| `shadow V` | the chunk containing `V`'s address | `shadow: fa fa ... fa fa` |

Errors for `read` (`S`/`E` = start and end of the chunk's user region `[S, S + N)`, `N` its current, or last, size):
- `B` in a live chunk's padding or right redzone: `ERROR: heap-buffer-overflow at B: D bytes after N-byte region [S, E)` with `D = B - E`;
- `B` in a chunk's left redzone (any state): `ERROR: heap-buffer-overflow at B: D bytes before N-byte region [S, E)` with `D = S - B`;
- `B` in the user area or right redzone of a freed (quarantined or available) chunk: `ERROR: heap-use-after-free at B: D bytes inside N-byte region [S, E)` with `D = B - S`;
- `B` outside every chunk: `ERROR: SEGV on unknown address B`.

`shadow`: two `fa` granules, then one per 8 bytes of `cap`: `fd` for a freed chunk, otherwise `00`, or the number
of valid bytes as `0k` for a partial granule, or `fa` for a granule entirely in the padding; then two `fa`.

When the input ends, print `SUMMARY: B byte(s) leaked in K allocation(s).` for the live chunks, or `no leaks`.
**Input:** `Q`, then commands until the input ends.

```cpp starter
#include <iostream>
#include <string>

int main() {
    long quarantine;
    std::cin >> quarantine;
    std::string cmd;
    while (std::cin >> cmd) {
    }
    std::cout << "no leaks\n";
}
```

```cpp solution
#include <deque>
#include <iomanip>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

enum class State { Live, Quarantined, Available };

struct Chunk {
    long start;        // chunk start (left redzone begins here)
    long cap;
    long size;         // current size, or last size if freed
    State state = State::Live;
    long user() const { return start + 16; }
    long end() const { return start + cap + 32; }
};

int main() {
    long quarantine_limit;
    std::cin >> quarantine_limit;
    std::vector<Chunk> chunks;                 // in address order
    std::deque<std::size_t> quarantine;        // indices, oldest first
    std::vector<std::size_t> available;        // indices, in eviction order
    long quarantined_bytes = 0, heap_end = 0;
    std::map<std::string, long> vars;

    auto find_chunk = [&](long addr) -> Chunk* {
        for (Chunk& c : chunks)
            if (addr >= c.start && addr < c.end()) return &c;
        return nullptr;
    };

    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "malloc") {
            std::string v;
            long n;
            std::cin >> v >> n;
            const long cap = (n + 7) / 8 * 8;
            Chunk* chosen = nullptr;
            for (std::size_t k = 0; k < available.size(); ++k) {
                if (chunks[available[k]].cap >= cap) {
                    chosen = &chunks[available[k]];
                    available.erase(available.begin() + static_cast<long>(k));
                    break;
                }
            }
            if (!chosen) {
                chunks.push_back(Chunk{heap_end, cap, n});
                heap_end += cap + 32;
                chosen = &chunks.back();
            }
            chosen->size = n;
            chosen->state = State::Live;
            vars[v] = chosen->user();
            std::cout << v << " = " << chosen->user() << '\n';
        } else if (cmd == "free") {
            std::string v;
            std::cin >> v;
            const long addr = vars.at(v);
            Chunk* c = find_chunk(addr);
            if (!c || c->user() != addr) {
                std::cout << "ERROR: free of non-malloc address " << addr << '\n';
                continue;
            }
            if (c->state != State::Live) {
                std::cout << "ERROR: double-free on " << addr << '\n';
                continue;
            }
            c->state = State::Quarantined;
            quarantine.push_back(static_cast<std::size_t>(c - chunks.data()));
            quarantined_bytes += c->cap;
            while (quarantined_bytes > quarantine_limit) {
                Chunk& old = chunks[quarantine.front()];
                old.state = State::Available;
                quarantined_bytes -= old.cap;
                available.push_back(quarantine.front());
                quarantine.pop_front();
            }
            std::cout << "free " << v << '\n';
        } else if (cmd == "read") {
            std::string v;
            long off, size;
            std::cin >> v >> off >> size;
            const long a = vars.at(v) + off;
            std::string error;
            for (long b = a; b < a + size && error.empty(); ++b) {
                Chunk* c = find_chunk(b);
                std::ostringstream msg;
                if (!c) {
                    msg << "ERROR: SEGV on unknown address " << b;
                } else {
                    const long s = c->user(), e = s + c->size;
                    const std::string region = std::to_string(c->size) + "-byte region [" + std::to_string(s) + ", " + std::to_string(e) + ")";
                    if (b < s) {
                        msg << "ERROR: heap-buffer-overflow at " << b << ": " << s - b << " bytes before " << region;
                    } else if (c->state != State::Live) {
                        msg << "ERROR: heap-use-after-free at " << b << ": " << b - s << " bytes inside " << region;
                    } else if (b >= e) {
                        msg << "ERROR: heap-buffer-overflow at " << b << ": " << b - e << " bytes after " << region;
                    } else {
                        continue;                       // addressable
                    }
                }
                error = msg.str();
            }
            if (error.empty()) std::cout << "read " << a << ' ' << size << " ok\n";
            else std::cout << error << '\n';
        } else if (cmd == "shadow") {
            std::string v;
            std::cin >> v;
            Chunk* c = find_chunk(vars.at(v));
            if (!c) continue;
            std::cout << "shadow: fa fa";
            for (long g = 0; g < c->cap; g += 8) {
                std::cout << ' ';
                if (c->state != State::Live) std::cout << "fd";
                else if (c->size - g >= 8) std::cout << "00";
                else if (c->size - g > 0) std::cout << '0' << c->size - g;
                else std::cout << "fa";
            }
            std::cout << " fa fa\n";
        }
    }
    long bytes = 0, count = 0;
    for (const Chunk& c : chunks)
        if (c.state == State::Live) {
            bytes += c.size;
            ++count;
        }
    if (count == 0) std::cout << "no leaks\n";
    else std::cout << "SUMMARY: " << bytes << " byte(s) leaked in " << count << " allocation(s).\n";
}
```

```hint
Model chunks as records (start, capacity, current size, state) in address order, plus a FIFO of quarantined chunk
indices and a list of available ones. "Which chunk contains byte `B`?" is a search over the chunk ranges
`[start, start + cap + 32)`.
```

```hint
Classify a bad byte by position *relative to its chunk*: before the user start is always a left-redzone overflow;
otherwise a freed chunk means use-after-free; otherwise it's past the live size, an overflow "after".
```

```hint
The key scenario: free a block, let it leave the quarantine, allocate again so it's reused, then read through the
old variable. The read succeeds silently: exactly the case real ASan can't catch.
```

```stdin
64
malloc a 10
shadow a
read a 0 10
read a 8 4
read a -1 1
free a
read a 4 4
shadow a
malloc b 12
```

```expected
a = 16
shadow: fa fa 00 02 fa fa
read 16 10 ok
ERROR: heap-buffer-overflow at 26: 0 bytes after 10-byte region [16, 26)
ERROR: heap-buffer-overflow at 15: 1 bytes before 10-byte region [16, 26)
free a
ERROR: heap-use-after-free at 20: 4 bytes inside 10-byte region [16, 26)
shadow: fa fa fd fd fa fa
b = 64
SUMMARY: 12 byte(s) leaked in 1 allocation(s).
```

```stdin
16
malloc p 16
malloc q 16
free p
free q
malloc r 8
read p 0 8
read q 0 1
free p
free r
free q
read p 40 1
read r 200 1
```

```expected hidden
p = 16
q = 64
free p
free q
r = 16
read 16 8 ok
ERROR: heap-use-after-free at 64: 0 bytes inside 16-byte region [64, 80)
free p
ERROR: double-free on 16
ERROR: double-free on 64
ERROR: heap-buffer-overflow at 56: 8 bytes before 16-byte region [64, 80)
ERROR: SEGV on unknown address 216
no leaks
```

```stdin
1000
malloc x 3
malloc y 20
shadow x
shadow y
read y 18 4
read x 3 1
free y
free y
malloc z 1
read z -16 1
read x -17 1
```

```expected hidden
x = 16
y = 56
shadow: fa fa 03 fa fa
shadow: fa fa 00 00 04 fa fa
ERROR: heap-buffer-overflow at 76: 0 bytes after 20-byte region [56, 76)
ERROR: heap-buffer-overflow at 19: 0 bytes after 3-byte region [16, 19)
free y
ERROR: double-free on 56
z = 112
ERROR: heap-buffer-overflow at 96: 16 bytes before 1-byte region [112, 113)
ERROR: SEGV on unknown address -1
SUMMARY: 4 byte(s) leaked in 2 allocation(s).
```
:::
