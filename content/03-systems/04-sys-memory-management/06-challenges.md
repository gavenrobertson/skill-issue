---
title: "Memory Management: Challenges"
summary: Hard allocator problems. Compare malloc placement policies, build a growing arena with scopes, a wrap-around ring-buffer log, a buddy allocator, and a slot map whose generational handles make use-after-free detectable.
---

Each of these is a real allocator or memory-management data structure, the kind found in kernels, game
engines, databases and logging systems. Specifications are exact; read the edge cases twice (wrap-around,
splitting and merging, stale handles). Hidden tests target precisely the off-by-one mistakes these structures
invite.

## Warm-up: predict the output

:::quiz
With libstdc++ (vector capacity doubles: 1, 2, 4, 8, 16, ...), how many `push_back` calls succeed?

```cpp
alignas(16) std::byte buf[100];
std::pmr::monotonic_buffer_resource r(buf, sizeof buf, std::pmr::null_memory_resource());
std::pmr::vector<int> v(&r);
for (int i = 0; i < 9; ++i) v.push_back(i);    // stops at the first exception
```

- [ ] 9: the buffer holds 25 ints
- [x] 8
- [ ] 4

Each growth allocates a new array and "frees" the old one, but a monotonic resource never reuses freed memory.
Capacities 1, 2, 4, 8 consume 4 + 8 + 16 + 32 = 60 bytes. The 9th element needs capacity 16 (64 bytes), and only
40 bytes are left, so the null upstream throws `std::bad_alloc`.
:::

:::quiz
In a buddy allocator, a free 32-byte block at address 96 is looking for its buddy to merge with. Where is it?

- [ ] 128
- [x] 64
- [ ] 112

A block's buddy is at `address XOR size`: `96 ^ 32 = 64`. Together they form the 64-byte block at 64, which is
correctly aligned for its size; 96 and 128 would not be.
:::

## Problems

:::exercise Placement policies {hard}
Compare first fit, next fit and best fit on the same workload, with splitting and coalescing.

The heap is `H` bytes, initially one free block at address 0. A request for `N` bytes needs a block of
`round_up(N, 8)` bytes (a request of 0 is treated as 8); there are no headers in this model. Free blocks are
kept in address order.

- **first:** the lowest-address free block that is large enough;
- **best:** the smallest free block that is large enough (ties: the lowest address);
- **next:** like first fit, but the search starts at the *rover*: the address just after the most recently
  allocated block (initially 0). Search the free blocks in address order starting with the first one whose end is
  after the rover, then wrap around to the lowest addresses.

The allocated block is taken from the **start** of the chosen free block; the rest stays free. Freeing merges the
block with free neighbors on both sides.

**Input:** `H POLICY`, then commands until the input ends: `malloc ID N`, `free ID`, `stats`.
**Output:** `malloc ID N -> ADDR` or `malloc ID N -> null`; `free ID` or `free ID: invalid` (unknown or already
freed ID); `stats` prints `free blocks F, free bytes B, largest L, fragmentation X%`, with
`X = 100 * (1 - L / B)` to one decimal place (`0.0` if `B` is 0).

```cpp starter
#include <iostream>
#include <string>

int main() {
    long heap;
    std::string policy;
    std::cin >> heap >> policy;
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <iterator>
#include <map>
#include <string>

int main() {
    long heap;
    std::string policy;
    std::cin >> heap >> policy;
    std::map<long, long> free_blocks{{0, heap}};      // start -> size, address ordered
    std::map<std::string, std::pair<long, long>> live; // id -> (start, size)
    long rover = 0;

    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "malloc") {
            std::string id;
            long n;
            std::cin >> id >> n;
            const long need = n == 0 ? 8 : (n + 7) / 8 * 8;
            auto chosen = free_blocks.end();
            if (policy == "first") {
                for (auto it = free_blocks.begin(); it != free_blocks.end(); ++it)
                    if (it->second >= need) { chosen = it; break; }
            } else if (policy == "best") {
                for (auto it = free_blocks.begin(); it != free_blocks.end(); ++it)
                    if (it->second >= need && (chosen == free_blocks.end() || it->second < chosen->second)) chosen = it;
            } else {
                auto start = free_blocks.begin();
                while (start != free_blocks.end() && start->first + start->second <= rover) ++start;
                auto it = start;
                for (std::size_t visited = 0; visited < free_blocks.size(); ++visited) {
                    if (it == free_blocks.end()) it = free_blocks.begin();
                    if (it->second >= need) { chosen = it; break; }
                    ++it;
                }
            }
            if (chosen == free_blocks.end()) {
                std::cout << "malloc " << id << ' ' << n << " -> null\n";
                continue;
            }
            const long addr = chosen->first, size = chosen->second;
            free_blocks.erase(chosen);
            if (size > need) free_blocks[addr + need] = size - need;
            live[id] = {addr, need};
            rover = addr + need;
            std::cout << "malloc " << id << ' ' << n << " -> " << addr << '\n';
        } else if (cmd == "free") {
            std::string id;
            std::cin >> id;
            auto it = live.find(id);
            if (it == live.end()) {
                std::cout << "free " << id << ": invalid\n";
                continue;
            }
            long addr = it->second.first, size = it->second.second;
            live.erase(it);
            auto next = free_blocks.find(addr + size);
            if (next != free_blocks.end()) {
                size += next->second;
                free_blocks.erase(next);
            }
            auto after = free_blocks.lower_bound(addr);
            if (after != free_blocks.begin()) {
                auto prev = std::prev(after);
                if (prev->first + prev->second == addr) {
                    addr = prev->first;
                    size += prev->second;
                    free_blocks.erase(prev);
                }
            }
            free_blocks[addr] = size;
            std::cout << "free " << id << '\n';
        } else if (cmd == "stats") {
            long bytes = 0, largest = 0;
            for (const auto& [a, s] : free_blocks) {
                bytes += s;
                largest = std::max(largest, s);
            }
            const double frag = bytes ? 100.0 * (1.0 - static_cast<double>(largest) / static_cast<double>(bytes)) : 0.0;
            char buf[32];
            std::snprintf(buf, sizeof buf, "%.1f", frag);
            std::cout << "free blocks " << free_blocks.size() << ", free bytes " << bytes << ", largest " << largest
                      << ", fragmentation " << buf << "%\n";
        }
    }
}
```

```hint
A `std::map<long, long>` from start address to size keeps the free blocks in address order, and makes coalescing
easy: the next neighbor is `find(addr + size)`, the previous one is just before `lower_bound(addr)`.
```

```hint
For next fit, find the first free block whose **end** is after the rover (the rover may point into the middle of
a free block after coalescing), then scan forward with wrap-around, visiting each free block once.
```

```hint
Fragmentation is computed from the free blocks only: if all free memory is one block, it's 0.0% no matter how
small that block is.
```

```stdin
256 first
malloc a 64
malloc b 30
malloc c 64
free a
stats
malloc d 20
malloc e 60
free c
stats
```

```expected
malloc a 64 -> 0
malloc b 30 -> 64
malloc c 64 -> 96
free a
free blocks 2, free bytes 160, largest 96, fragmentation 40.0%
malloc d 20 -> 0
malloc e 60 -> 160
free c
free blocks 3, free bytes 136, largest 64, fragmentation 52.9%
```

```stdin
256 best
malloc a 64
malloc b 30
malloc c 64
free a
malloc d 20
malloc e 60
free b
free b
free zz
stats
```

```expected hidden
malloc a 64 -> 0
malloc b 30 -> 64
malloc c 64 -> 96
free a
malloc d 20 -> 0
malloc e 60 -> 160
free b
free b: invalid
free zz: invalid
free blocks 2, free bytes 104, largest 72, fragmentation 30.8%
```

```stdin
128 next
malloc a 32
malloc b 32
malloc c 32
free a
malloc d 16
malloc e 32
malloc f 16
free c
free d
malloc g 0
stats
```

```expected hidden
malloc a 32 -> 0
malloc b 32 -> 32
malloc c 32 -> 64
free a
malloc d 16 -> 96
malloc e 32 -> 0
malloc f 16 -> 112
free c
free d
malloc g 0 -> 64
free blocks 1, free bytes 40, largest 40, fragmentation 0.0%
```

```stdin
64 first
malloc a 64
malloc b 1
stats
free a
stats
```

```expected hidden
malloc a 64 -> 0
malloc b 1 -> null
free blocks 0, free bytes 0, largest 0, fragmentation 0.0%
free a
free blocks 1, free bytes 64, largest 64, fragmentation 0.0%
```
:::

:::exercise Growing arena with scopes {hard}
Implement the bookkeeping of a production-style arena: a chain of blocks, nested scopes that roll back
allocations, and a cache of released blocks.

The first input line is the standard block size `B`. Blocks are numbered 0, 1, 2, ... in creation order; block
memory is 64-byte aligned, so offsets within a block only need rounding to `ALIGN` (a power of two up to 64).

| Command | Behavior | Output |
| --- | --- | --- |
| `alloc NAME SIZE ALIGN` | try the **current** block (the most recent one): round its offset up to `ALIGN`; if `SIZE` fits, take it. Otherwise get a new block: reuse the most recently cached block if `SIZE <= B` and the cache isn't empty, else create a block of `max(B, SIZE)` bytes. The new block becomes current, with offset 0 | `reuse block K` / `new block K (S bytes)` when a block is obtained, then `NAME = block K offset O` |
| `scope` | remember the current position (current block and its offset) | `scope D` (`D` = depth, from 1) |
| `end` | pop the innermost scope: every block obtained after the remembered position is released, newest first, printing `release block K`; a released block whose size is exactly `B` goes to the cache, others are freed. The remembered block becomes current again with its remembered offset | `end D`, after the `release` lines; or `end: no open scope` |
| `stats` | | `blocks N, current K at OFFSET, cached C` |

At the start there is no block at all (the first `alloc` creates block 0), and the position remembered by `scope`
can be "no block yet". A block is never released except by `end`. `stats` with no block prints
`blocks 0, current none, cached C`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    long block_size;
    std::cin >> block_size;
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

struct Block {
    long id, size, offset = 0;
};

struct Marker {
    std::size_t blocks;   // how many blocks were in use
    long offset;          // offset in the last of them
};

int main() {
    long block_size;
    std::cin >> block_size;
    std::vector<Block> in_use;           // the chain; back() is current
    std::vector<Block> cache;            // released standard-size blocks (LIFO)
    std::vector<Marker> scopes;
    long next_id = 0;

    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::string name;
            long size, align;
            std::cin >> name >> size >> align;
            bool placed = false;
            if (!in_use.empty()) {
                Block& cur = in_use.back();
                const long start = (cur.offset + align - 1) & ~(align - 1);
                if (start <= cur.size && size <= cur.size - start) {
                    cur.offset = start + size;
                    std::cout << name << " = block " << cur.id << " offset " << start << '\n';
                    placed = true;
                }
            }
            if (placed) continue;
            if (size <= block_size && !cache.empty()) {
                Block b = cache.back();
                cache.pop_back();
                b.offset = 0;
                in_use.push_back(b);
                std::cout << "reuse block " << b.id << '\n';
            } else {
                Block b{next_id++, std::max(block_size, size)};
                in_use.push_back(b);
                std::cout << "new block " << b.id << " (" << b.size << " bytes)\n";
            }
            Block& cur = in_use.back();
            cur.offset = size;
            std::cout << name << " = block " << cur.id << " offset 0\n";
        } else if (cmd == "scope") {
            scopes.push_back({in_use.size(), in_use.empty() ? 0 : in_use.back().offset});
            std::cout << "scope " << scopes.size() << '\n';
        } else if (cmd == "end") {
            if (scopes.empty()) {
                std::cout << "end: no open scope\n";
                continue;
            }
            const Marker m = scopes.back();
            while (in_use.size() > m.blocks) {
                const Block b = in_use.back();
                in_use.pop_back();
                std::cout << "release block " << b.id << '\n';
                if (b.size == block_size) cache.push_back(b);
            }
            if (!in_use.empty()) in_use.back().offset = m.offset;
            std::cout << "end " << scopes.size() << '\n';
            scopes.pop_back();
        } else if (cmd == "stats") {
            std::cout << "blocks " << in_use.size() << ", current ";
            if (in_use.empty()) std::cout << "none";
            else std::cout << in_use.back().id << " at " << in_use.back().offset;
            std::cout << ", cached " << cache.size() << '\n';
        }
    }
}
```

```hint
Represent the chain as a `std::vector<Block>` used as a stack. A scope marker is just "how many blocks, and the
offset in the last one", so `end` pops blocks until the count matches and restores the offset.
```

```hint
A request that doesn't fit in the current block's *remaining* space gets a new block even if an earlier block in
the chain has room: arenas only ever bump forward in the newest block.
```

```hint
Oversized blocks (`SIZE > B`) are created with exactly `SIZE` bytes, are never taken from the cache, and are freed
rather than cached when released.
```

```stdin
64
alloc a 10 1
alloc b 8 8
scope
alloc c 40 4
alloc d 20 4
stats
end
alloc e 16 16
stats
```

```expected
new block 0 (64 bytes)
a = block 0 offset 0
b = block 0 offset 16
scope 1
c = block 0 offset 24
new block 1 (64 bytes)
d = block 1 offset 0
blocks 2, current 1 at 20, cached 0
release block 1
end 1
e = block 0 offset 32
blocks 1, current 0 at 48, cached 1
```

```stdin
32
end
scope
alloc big 100 8
alloc x 4 4
scope
alloc y 30 1
alloc z 30 1
end
stats
end
stats
alloc w 1 1
alloc v 32 32
stats
```

```expected hidden
end: no open scope
scope 1
new block 0 (100 bytes)
big = block 0 offset 0
new block 1 (32 bytes)
x = block 1 offset 0
scope 2
new block 2 (32 bytes)
y = block 2 offset 0
new block 3 (32 bytes)
z = block 3 offset 0
release block 3
release block 2
end 2
blocks 2, current 1 at 4, cached 2
release block 1
release block 0
end 1
blocks 0, current none, cached 3
reuse block 1
w = block 1 offset 0
reuse block 2
v = block 2 offset 0
blocks 2, current 2 at 32, cached 1
```

```stdin
16
stats
scope
scope
alloc a 16 16
alloc b 1 1
end
end
alloc c 0 1
alloc d 16 1
alloc e 1 64
stats
```

```expected hidden
blocks 0, current none, cached 0
scope 1
scope 2
new block 0 (16 bytes)
a = block 0 offset 0
new block 1 (16 bytes)
b = block 1 offset 0
release block 1
release block 0
end 2
end 1
reuse block 0
c = block 0 offset 0
d = block 0 offset 0
reuse block 1
e = block 1 offset 0
blocks 2, current 1 at 1, cached 0
```
:::

:::exercise Ring-buffer log {hard}
Build the in-memory log used by flight recorders and kernels (`dmesg`): a fixed byte buffer holding
variable-length records, where new records overwrite the oldest ones.

The buffer has `C` bytes and is used circularly. Each record is stored as a **2-byte little-endian length** followed
by the text bytes, contiguously, wrapping around from the last byte of the buffer to byte 0 (a header or the text
may be split by the wrap). `head` is the offset of the oldest record, `tail` the offset where the next record goes;
both start at 0. Store the records in a real byte buffer (`std::vector<unsigned char>` or similar) and read them
back from it.

| Command | Behavior | Output |
| --- | --- | --- |
| `log TEXT` | `TEXT` is the rest of the line (it may contain spaces, it may be empty). A record needs `len + 2` bytes; if that exceeds `C`, reject it. Otherwise evict oldest records until there is room, then write it at `tail` | `evict #N` for each evicted record (`N` = its sequence number), then `logged #N`; or `log: record too large` |
| `dump` | all records, oldest first | `#N TEXT` lines, or `(empty)` |
| `stats` | | `records R, used U, free F, head H, tail T` |

Sequence numbers start at 1 and count every accepted record (rejected ones don't get a number).

**Input:** `C` on the first line, then commands, one per line, until the input ends.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t capacity;
    std::cin >> capacity;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <string>
#include <vector>

class RingLog {
public:
    explicit RingLog(std::size_t capacity) : buf_(capacity) {}

    bool log(const std::string& text) {
        const std::size_t need = text.size() + 2;
        if (need > buf_.size()) return false;
        while (buf_.size() - used_ < need) evict();
        put(tail_, static_cast<unsigned char>(text.size() & 0xff));
        put(tail_ + 1, static_cast<unsigned char>(text.size() >> 8));
        for (std::size_t i = 0; i < text.size(); ++i) put(tail_ + 2 + i, static_cast<unsigned char>(text[i]));
        tail_ = (tail_ + need) % buf_.size();
        used_ += need;
        seqs_.push_back(++next_seq_);
        std::cout << "logged #" << next_seq_ << '\n';
        return true;
    }

    void dump() const {
        if (seqs_.empty()) {
            std::cout << "(empty)\n";
            return;
        }
        std::size_t pos = head_;
        for (unsigned long seq : seqs_) {
            const std::size_t len = length_at(pos);
            std::string text;
            for (std::size_t i = 0; i < len; ++i) text += static_cast<char>(get(pos + 2 + i));
            std::cout << '#' << seq << ' ' << text << '\n';
            pos = (pos + len + 2) % buf_.size();
        }
    }

    void stats() const {
        std::cout << "records " << seqs_.size() << ", used " << used_ << ", free " << buf_.size() - used_
                  << ", head " << head_ << ", tail " << tail_ << '\n';
    }

private:
    void evict() {
        const std::size_t len = length_at(head_);
        head_ = (head_ + len + 2) % buf_.size();
        used_ -= len + 2;
        std::cout << "evict #" << seqs_.front() << '\n';
        seqs_.pop_front();
    }
    std::size_t length_at(std::size_t pos) const { return get(pos) | (std::size_t(get(pos + 1)) << 8); }
    void put(std::size_t pos, unsigned char b) { buf_[pos % buf_.size()] = b; }
    unsigned char get(std::size_t pos) const { return buf_[pos % buf_.size()]; }

    std::vector<unsigned char> buf_;
    std::size_t head_ = 0, tail_ = 0, used_ = 0;
    std::deque<unsigned long> seqs_;
    unsigned long next_seq_ = 0;
};

int main() {
    std::size_t capacity;
    std::cin >> capacity;
    std::string line;
    std::getline(std::cin, line);
    RingLog log(capacity);
    while (std::getline(std::cin, line)) {
        if (line.rfind("log ", 0) == 0 || line == "log") {
            if (!log.log(line.size() > 4 ? line.substr(4) : "")) std::cout << "log: record too large\n";
        } else if (line == "dump") {
            log.dump();
        } else if (line == "stats") {
            log.stats();
        }
    }
}
```

```hint
Do all buffer accesses through two helpers, `put(pos, byte)` and `get(pos)`, that reduce `pos` modulo the
capacity. Then wrap-around in headers and texts needs no special cases at all.
```

```hint
Track `used` explicitly. With only `head` and `tail`, a completely full buffer and an empty one look the same
(`head == tail`).
```

```hint
The length header is little-endian: low byte first. Read it back as `get(pos) | get(pos + 1) << 8`.
```

```stdin
16
log hello
log world
log !
stats
dump
log 12345
dump
stats
```

```expected
logged #1
logged #2
evict #1
logged #3
records 2, used 10, free 6, head 7, tail 1
#2 world
#3 !
evict #2
logged #4
#3 !
#4 12345
records 2, used 10, free 6, head 14, tail 8
```

```stdin
10
log abcdefgh
log abcdefghi
log x
log y
log
dump
stats
log abcdef
dump
stats
```

```expected hidden
logged #1
log: record too large
evict #1
logged #2
logged #3
logged #4
#2 x
#3 y
#4 
records 3, used 8, free 2, head 0, tail 8
evict #2
evict #3
logged #5
#4 
#5 abcdef
records 2, used 10, free 0, head 6, tail 6
```

```stdin
7
dump
log a
log b
log cc
dump
log ddd
log e
dump
stats
```

```expected hidden
(empty)
logged #1
logged #2
evict #1
logged #3
#2 b
#3 cc
evict #2
evict #3
logged #4
evict #4
logged #5
#5 e
records 1, used 3, free 4, head 1, tail 4
```
:::

:::exercise Buddy allocator {hard}
Implement a binary buddy allocator, the scheme the Linux kernel uses to manage physical pages.

The heap is `TOTAL` bytes (a power of two) starting at address 0, initially one free block. Every block has a
power-of-two size, at least `MIN` (also a power of two), and its address is a multiple of its size. A block's
**buddy** is the block of the same size at `address XOR size`.

- `alloc ID N` (`N >= 1`): the needed size is the smallest power of two `>= max(N, MIN)`. Choose the smallest free
  block that is at least that big (ties: the lowest address). While it is bigger than needed, split it into two
  halves: keep the lower half and mark the upper half free. Print `ID -> ADDR (SIZE)`, or `ID -> null`.
- `free ID`: free the block, then repeatedly merge it with its buddy while the buddy is entirely free, the same
  size, and the merged block isn't bigger than `TOTAL`. Print `free ID -> block ADDR (SIZE)` with the final free
  block. An unknown or already freed ID prints `free ID: invalid`.
- `dump`: all blocks in address order: `[ADDR SIZE used]` / `[ADDR SIZE free]`, separated by spaces.

**Input:** `TOTAL MIN`, then commands until the input ends.

```cpp starter
#include <iostream>
#include <string>

int main() {
    long total, min_block;
    std::cin >> total >> min_block;
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

int main() {
    long total, min_block;
    std::cin >> total >> min_block;
    std::map<long, long> free_blocks{{0, total}};      // address -> size
    std::map<long, long> used;                        // address -> size
    std::map<std::string, long> ids;                  // id -> address

    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            std::string id;
            long n;
            std::cin >> id >> n;
            long need = min_block;
            while (need < n) need *= 2;
            auto best = free_blocks.end();
            for (auto it = free_blocks.begin(); it != free_blocks.end(); ++it)
                if (it->second >= need && (best == free_blocks.end() || it->second < best->second)) best = it;
            if (best == free_blocks.end()) {
                std::cout << id << " -> null\n";
                continue;
            }
            const long addr = best->first;
            long size = best->second;
            free_blocks.erase(best);
            while (size > need) {                     // split, keeping the lower half
                size /= 2;
                free_blocks[addr + size] = size;
            }
            used[addr] = size;
            ids[id] = addr;
            std::cout << id << " -> " << addr << " (" << size << ")\n";
        } else if (cmd == "free") {
            std::string id;
            std::cin >> id;
            auto it = ids.find(id);
            if (it == ids.end()) {
                std::cout << "free " << id << ": invalid\n";
                continue;
            }
            long addr = it->second;
            ids.erase(it);
            long size = used[addr];
            used.erase(addr);
            while (size < total) {
                const long buddy = addr ^ size;
                auto b = free_blocks.find(buddy);
                if (b == free_blocks.end() || b->second != size) break;
                free_blocks.erase(b);
                addr = std::min(addr, buddy);
                size *= 2;
            }
            free_blocks[addr] = size;
            std::cout << "free " << id << " -> block " << addr << " (" << size << ")\n";
        } else if (cmd == "dump") {
            std::map<long, std::pair<long, bool>> all;
            for (const auto& [a, s] : free_blocks) all[a] = {s, false};
            for (const auto& [a, s] : used) all[a] = {s, true};
            bool first = true;
            for (const auto& [a, sb] : all) {
                std::cout << (first ? "" : " ") << '[' << a << ' ' << sb.first << (sb.second ? " used]" : " free]");
                first = false;
            }
            std::cout << '\n';
        }
    }
}
```

```hint
Keep free blocks in a `std::map<address, size>`. The buddy test is a lookup: `find(addr ^ size)` must exist **and**
have exactly `size` (a free block at that address might be a smaller piece of a split buddy).
```

```hint
After merging, the combined block starts at the lower of the two addresses: `std::min(addr, buddy)`.
```

```hint
Splitting always keeps the lower half and frees the upper half, so a fresh allocation lands at the lowest address
of the block that was split.
```

```stdin
128 16
alloc a 20
alloc b 16
alloc c 60
dump
free b
dump
free a
dump
alloc d 1
dump
```

```expected
a -> 0 (32)
b -> 32 (16)
c -> 64 (64)
[0 32 used] [32 16 used] [48 16 free] [64 64 used]
free b -> block 32 (32)
[0 32 used] [32 32 free] [64 64 used]
free a -> block 0 (64)
[0 64 free] [64 64 used]
d -> 0 (16)
[0 16 used] [16 16 free] [32 32 free] [64 64 used]
```

```stdin
64 8
alloc a 64
alloc b 1
free a
free a
alloc c 8
alloc d 8
alloc e 8
free d
dump
free c
dump
free e
dump
```

```expected hidden
a -> 0 (64)
b -> null
free a -> block 0 (64)
free a: invalid
c -> 0 (8)
d -> 8 (8)
e -> 16 (8)
free d -> block 8 (8)
[0 8 used] [8 8 free] [16 8 used] [24 8 free] [32 32 free]
free c -> block 0 (16)
[0 16 free] [16 8 used] [24 8 free] [32 32 free]
free e -> block 0 (64)
[0 64 free]
```

```stdin
256 32
alloc a 33
alloc b 33
alloc c 100
alloc d 129
free b
alloc e 32
free a
free e
dump
free c
dump
free zz
```

```expected hidden
a -> 0 (64)
b -> 64 (64)
c -> 128 (128)
d -> null
free b -> block 64 (64)
e -> 64 (32)
free a -> block 0 (64)
free e -> block 0 (128)
[0 128 free] [128 128 used]
free c -> block 0 (256)
[0 256 free]
free zz: invalid
```
:::

:::exercise Slot map with generational handles {hard}
A **slot map** hands out *handles* instead of pointers. Each handle is an index plus a **generation**; erasing an
element bumps its slot's generation, so every old handle to it becomes detectably stale. Use-after-free becomes
an error message instead of undefined behavior. Game engines and ECS frameworks use this everywhere.

Implement it with these internals:
- `slots`: one entry per slot ever created: its generation (starting at 0) and, if occupied, the position of its
  value in `values`;
- `values` / `owner`: a **dense** array of the live values, and for each position the slot that owns it;
- a LIFO free list of unoccupied slots.

| Command | Behavior | Output |
| --- | --- | --- |
| `insert VALUE` | take the most recently freed slot, or create a new slot; append the value to `values` | `handle I:G` |
| `get I:G` | | `I:G = VALUE`, or `I:G stale` (the slot exists but the generation differs, or the slot is free), or `I:G invalid` (no such slot) |
| `set I:G VALUE` | | `I:G = VALUE`, or the same errors |
| `erase I:G` | move the **last** value in `values` into the erased value's position (updating its slot), shrink `values`, increment the slot's generation and push the slot onto the free list | `erased I:G`, or the same errors |
| `dense` | the values in dense order | `dense: V1 V2 ...` or `dense: (empty)` |
| `slots` | every slot in index order | `slots: I:G:VALUE` for occupied, `I:G:free` for free ones, or `slots: (none)` |

Handles are written `INDEX:GENERATION`. **Input:** commands until the input ends (values are single words).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

struct Slot {
    unsigned generation = 0;
    bool occupied = false;
    std::size_t dense = 0;
};

class SlotMap {
public:
    std::pair<std::size_t, unsigned> insert(const std::string& value) {
        std::size_t index;
        if (!free_.empty()) {
            index = free_.back();
            free_.pop_back();
        } else {
            index = slots_.size();
            slots_.emplace_back();
        }
        Slot& s = slots_[index];
        s.occupied = true;
        s.dense = values_.size();
        values_.push_back(value);
        owner_.push_back(index);
        return {index, s.generation};
    }

    // 0 ok, 1 stale, 2 invalid
    int check(std::size_t index, unsigned gen) const {
        if (index >= slots_.size()) return 2;
        const Slot& s = slots_[index];
        return s.occupied && s.generation == gen ? 0 : 1;
    }

    std::string& at(std::size_t index) { return values_[slots_[index].dense]; }

    void erase(std::size_t index) {
        Slot& s = slots_[index];
        const std::size_t pos = s.dense, last = values_.size() - 1;
        if (pos != last) {                         // swap-and-pop keeps `values` dense
            values_[pos] = std::move(values_[last]);
            owner_[pos] = owner_[last];
            slots_[owner_[pos]].dense = pos;
        }
        values_.pop_back();
        owner_.pop_back();
        s.occupied = false;
        ++s.generation;
        free_.push_back(index);
    }

    const std::vector<std::string>& values() const { return values_; }
    const std::vector<Slot>& slots() const { return slots_; }

private:
    std::vector<Slot> slots_;
    std::vector<std::string> values_;
    std::vector<std::size_t> owner_;
    std::vector<std::size_t> free_;
};

bool parse_handle(const std::string& h, std::size_t& index, unsigned& gen) {
    const auto colon = h.find(':');
    if (colon == std::string::npos) return false;
    index = std::stoul(h.substr(0, colon));
    gen = static_cast<unsigned>(std::stoul(h.substr(colon + 1)));
    return true;
}

int main() {
    SlotMap map;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "insert") {
            std::string value;
            std::cin >> value;
            auto [i, g] = map.insert(value);
            std::cout << "handle " << i << ':' << g << '\n';
        } else if (cmd == "get" || cmd == "set" || cmd == "erase") {
            std::string h, value;
            std::cin >> h;
            if (cmd == "set") std::cin >> value;
            std::size_t i;
            unsigned g;
            if (!parse_handle(h, i, g)) continue;
            const int r = map.check(i, g);
            if (r) {
                std::cout << h << (r == 1 ? " stale\n" : " invalid\n");
                continue;
            }
            if (cmd == "get") {
                std::cout << h << " = " << map.at(i) << '\n';
            } else if (cmd == "set") {
                map.at(i) = value;
                std::cout << h << " = " << value << '\n';
            } else {
                map.erase(i);
                std::cout << "erased " << h << '\n';
            }
        } else if (cmd == "dense") {
            std::cout << "dense:";
            if (map.values().empty()) std::cout << " (empty)";
            for (const auto& v : map.values()) std::cout << ' ' << v;
            std::cout << '\n';
        } else if (cmd == "slots") {
            std::cout << "slots:";
            if (map.slots().empty()) std::cout << " (none)";
            for (std::size_t i = 0; i < map.slots().size(); ++i) {
                const Slot& s = map.slots()[i];
                std::cout << ' ' << i << ':' << s.generation << ':' << (s.occupied ? map.values()[s.dense] : std::string("free"));
            }
            std::cout << '\n';
        }
    }
}
```

```hint
Every handle lookup is two checks: the index must be a slot that exists (`invalid` otherwise), and that slot
must be occupied with the same generation (`stale` otherwise).
```

```hint
Erasing with swap-and-pop moves the last dense value into the hole. Its owning slot must learn its new position:
that's what the `owner` array (dense position -> slot index) is for.
```

```hint
The free list is LIFO: the slot freed most recently is reused first, now with a higher generation, so the old
handle and the new one differ only in the generation.
```

```stdin
insert apple
insert banana
insert cherry
erase 0:0
dense
get 0:0
get 2:0
insert date
slots
get 0:1
get 0:0
```

```expected
handle 0:0
handle 1:0
handle 2:0
erased 0:0
dense: cherry banana
0:0 stale
2:0 = cherry
handle 0:1
slots: 0:1:date 1:0:banana 2:0:cherry
0:1 = date
0:0 stale
```

```stdin
dense
slots
get 0:0
insert x
erase 0:0
erase 0:0
insert y
erase 0:1
insert z
get 0:2
set 0:2 zz
get 0:1
get 5:0
slots
```

```expected hidden
dense: (empty)
slots: (none)
0:0 invalid
handle 0:0
erased 0:0
0:0 stale
handle 0:1
erased 0:1
handle 0:2
0:2 = z
0:2 = zz
0:1 stale
5:0 invalid
slots: 0:2:zz
```

```stdin
insert a
insert b
insert c
insert d
erase 1:0
erase 3:0
dense
insert e
insert f
insert g
dense
slots
set 1:1 E
erase 0:0
dense
slots
```

```expected hidden
handle 0:0
handle 1:0
handle 2:0
handle 3:0
erased 1:0
erased 3:0
dense: a c
handle 3:1
handle 1:1
handle 4:0
dense: a c e f g
slots: 0:0:a 1:1:f 2:0:c 3:1:e 4:0:g
1:1 = E
erased 0:0
dense: g c e E
slots: 0:1:free 1:1:E 2:0:c 3:1:e 4:0:g
```
:::
