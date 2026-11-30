---
title: "Memory and the Machine: Challenges"
summary: Hard simulation problems about the machine under your program: a TLB with stale entries, a hexdump tool, a stack-smashing detector, and a cache-miss counter that proves why tiling works.
---

These problems make you build small models of real hardware and runtime mechanisms. Each one has a
precise specification; read it twice, because the edge cases (stale TLB entries, partial hexdump lines,
writes that skip over a canary, tiles that don't divide the matrix) are exactly the details real systems
get wrong. Hidden tests cover them.

## Warm-up: predict the output

:::quiz
On x86-64 Linux, what does this print?

```cpp
struct A { char c; long l; char d; };
struct B { A a; char e; };
struct C { char e; char f; A a; };
std::cout << sizeof(A) << ' ' << sizeof(B) << ' ' << sizeof(C);
```

- [ ] `10 11 12`
- [ ] `24 25 26`
- [x] `24 32 32`
- [ ] `24 32 40`

`A` is `c` at 0, `l` at 8, `d` at 16, rounded up to 24 (alignment 8). In `B`, `e` goes at 24 and the size
rounds up to 32. In `C`, `e` and `f` take bytes 0 and 1, then `a` must start at offset 8 and ends at 32.
:::

:::quiz
On x86-64, what does this print?

```cpp
std::uint32_t x = 0x01020304;
unsigned char b[4];
std::memcpy(b, &x, 4);
std::uint16_t y;
std::memcpy(&y, b + 1, 2);
std::cout << int(b[0]) << ' ' << y;
```

- [ ] `1 515`
- [x] `4 515`
- [ ] `4 770`
- [ ] Undefined behavior: `b + 1` is misaligned for a `std::uint16_t`

Little-endian: `b` is `04 03 02 01`, so `b[0]` is 4. `y` gets bytes `03 02`, which as a little-endian
16-bit value is `0x0203` = 515. `memcpy` has no alignment requirement, so this is well defined.
:::

## Problems

:::exercise TLB simulator {hard}
Simulate address translation with a page table and a **TLB** (translation lookaside buffer), including
the classic operating-system bug: forgetting to invalidate the TLB after changing the page table.

The TLB is fully associative with room for `T` entries and **LRU** replacement. The page table starts
empty. Commands:

| Command | Effect | Output |
| --- | --- | --- |
| `map VPN PFN` | sets the page table entry for `VPN` (overwriting any old one). **Does not touch the TLB.** | none |
| `unmap VPN` | removes `VPN` from the page table. **Does not touch the TLB.** | none |
| `invlpg VPN` | removes `VPN` from the TLB, if present | none |
| `flush` | empties the TLB | none |
| `access ADDR` | translates `ADDR` (see below) | `hit 0xPADDR`, `miss 0xPADDR` or `fault 0xADDR` |
| `stats` | | `hits=H misses=M faults=F` |

`access`: if the address's VPN is in the TLB, use the TLB's PFN (even if the page table has changed
since!) and mark the entry most recently used: `hit`. Otherwise look in the page table: if mapped, the
translation is inserted into the TLB as the most recently used entry (evicting the least recently used one
if the TLB is full): `miss`. If not mapped: `fault`, and nothing is cached.

**Input:** the page size `P` (decimal power of two) and `T` (`T >= 1`), then commands until the input
ends. VPN, PFN and ADDR are hex without a prefix. All hex output is lowercase without leading zeros.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::uint64_t page_size;
    std::size_t tlb_size;
    std::cin >> page_size >> tlb_size;
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <list>
#include <string>
#include <unordered_map>
#include <utility>

int main() {
    std::uint64_t page_size;
    std::size_t tlb_size;
    std::cin >> page_size >> tlb_size;
    int shift = 0;
    while ((std::uint64_t{1} << shift) < page_size) ++shift;

    std::unordered_map<std::uint64_t, std::uint64_t> page_table;
    std::list<std::pair<std::uint64_t, std::uint64_t>> tlb;     // (vpn, pfn), most recent first
    auto find_tlb = [&](std::uint64_t vpn) {
        auto it = tlb.begin();
        while (it != tlb.end() && it->first != vpn) ++it;
        return it;
    };

    int hits = 0, misses = 0, faults = 0;
    std::string cmd;
    std::cin >> std::hex;
    std::cout << std::hex;
    while (std::cin >> cmd) {
        if (cmd == "map") {
            std::uint64_t vpn, pfn;
            std::cin >> vpn >> pfn;
            page_table[vpn] = pfn;
        } else if (cmd == "unmap") {
            std::uint64_t vpn;
            std::cin >> vpn;
            page_table.erase(vpn);
        } else if (cmd == "invlpg") {
            std::uint64_t vpn;
            std::cin >> vpn;
            if (auto it = find_tlb(vpn); it != tlb.end()) tlb.erase(it);
        } else if (cmd == "flush") {
            tlb.clear();
        } else if (cmd == "access") {
            std::uint64_t addr;
            std::cin >> addr;
            const std::uint64_t vpn = addr >> shift, offset = addr & (page_size - 1);
            if (auto it = find_tlb(vpn); it != tlb.end()) {
                ++hits;
                tlb.splice(tlb.begin(), tlb, it);
                std::cout << "hit 0x" << ((it->second << shift) | offset) << '\n';
            } else if (auto pt = page_table.find(vpn); pt != page_table.end()) {
                ++misses;
                if (tlb.size() == tlb_size) tlb.pop_back();
                tlb.emplace_front(vpn, pt->second);
                std::cout << "miss 0x" << ((pt->second << shift) | offset) << '\n';
            } else {
                ++faults;
                std::cout << "fault 0x" << addr << '\n';
            }
        } else if (cmd == "stats") {
            std::cout << std::dec << "hits=" << hits << " misses=" << misses << " faults=" << faults
                      << std::hex << '\n';
        }
    }
}
```

```hint
Keep the page table and the TLB as two **separate** structures. The TLB is a small LRU list of
`(vpn, pfn)` pairs; the page table is a map. `map` and `unmap` change only the map.
```

```hint
The page size is read in decimal, everything after it in hex. The counters in `stats` are decimal.
```

```hint
A fault must not insert anything into the TLB, and a hit uses the PFN **stored in the TLB entry**, which
may be stale.
```

```stdin
4096 2
map 1 a
map 2 b
access 1234
access 1fff
access 2000
access 3000
map 3 c
access 3010
access 1000
stats
```

```expected
miss 0xa234
hit 0xafff
miss 0xb000
fault 0x3000
miss 0xc010
miss 0xa000
hits=1 misses=4 faults=1
```

```stdin
4096 4
map 5 10
access 5004
map 5 20
access 5004
invlpg 5
access 5004
unmap 5
access 5abc
flush
access 5abc
stats
```

```expected hidden
miss 0x10004
hit 0x10004
miss 0x20004
hit 0x20abc
fault 0x5abc
hits=2 misses=2 faults=1
```

```stdin
16 1
map 0 1
map 1 2
access 0
access 10
access 1
access 1f
access 30
stats
```

```expected hidden
miss 0x10
miss 0x20
miss 0x11
miss 0x2f
fault 0x30
hits=0 misses=4 faults=1
```
:::

:::exercise Hexdump {hard}
Write a classic hexdump tool, in the format of `hexdump -C`.

**Input:** text. The data to dump is every input line followed by a newline byte (`\n`, `0a`), so the
input `Hi` is the 3 bytes `48 69 0a`.

**Output:** 16 bytes per line. Each line is:

1. the offset of its first byte as 8 lowercase hex digits, then two spaces;
2. for each of the 16 positions: the byte as two lowercase hex digits followed by a space, or three spaces
   if the data has ended; after the 8th position, one extra space;
3. one space, then `|`, the printable characters (bytes `0x20` to `0x7e`; any other byte as `.`) for the
   bytes on this line only, and `|`.

**Squeezing:** if a full 16-byte line is identical to the previous full line, print a single line `*`
instead, and print nothing more for further identical lines; the next different line is printed normally.

After all lines, print the total number of bytes as 8 lowercase hex digits on a line of its own (for empty
input, that's the only line).

```text
input:  Hello, world!
output: 00000000  48 65 6c 6c 6f 2c 20 77  6f 72 6c 64 21 0a        |Hello, world!.|
        0000000e
```

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<unsigned char> data;
    std::string line;
    while (std::getline(std::cin, line)) {
        data.insert(data.end(), line.begin(), line.end());
        data.push_back('\n');
    }
}
```

```cpp solution
#include <algorithm>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<unsigned char> data;
    std::string line;
    while (std::getline(std::cin, line)) {
        data.insert(data.end(), line.begin(), line.end());
        data.push_back('\n');
    }

    char buf[32];
    bool squeezing = false;
    for (std::size_t off = 0; off < data.size(); off += 16) {
        const std::size_t n = std::min<std::size_t>(16, data.size() - off);
        if (n == 16 && off >= 16 &&
            std::equal(data.begin() + off, data.begin() + off + 16, data.begin() + off - 16)) {
            if (!squeezing) std::cout << "*\n";
            squeezing = true;
            continue;
        }
        squeezing = false;
        std::snprintf(buf, sizeof buf, "%08zx", off);
        std::string out = buf;
        out += "  ";
        for (std::size_t i = 0; i < 16; ++i) {
            if (i < n) {
                std::snprintf(buf, sizeof buf, "%02x ", data[off + i]);
                out += buf;
            } else {
                out += "   ";
            }
            if (i == 7) out += ' ';
        }
        out += " |";
        for (std::size_t i = 0; i < n; ++i) {
            unsigned char c = data[off + i];
            out += (c >= 0x20 && c <= 0x7e) ? static_cast<char>(c) : '.';
        }
        out += '|';
        std::cout << out << '\n';
    }
    std::snprintf(buf, sizeof buf, "%08zx", data.size());
    std::cout << buf << '\n';
}
```

```hint
Build each line into a `std::string` first. The hex area always has the same width (16 positions of 3
characters plus the extra space), so the `|` column lines up even on the last, partial line.
```

```hint
Only **full** lines are compared for squeezing, and they are compared with the previous 16 bytes of the
data, whether or not that line was printed.
```

```hint
Bytes `>= 0x80` (from non-ASCII input) are not printable. Store the data as `unsigned char` so that
comparisons with `0x20` and `0x7e` work.
```

```stdin
Hello, world!
```

```expected
00000000  48 65 6c 6c 6f 2c 20 77  6f 72 6c 64 21 0a        |Hello, world!.|
0000000e
```

```stdin
0123456789abcde
0123456789abcde
0123456789abcde
0123456789abcde
tail
```

```expected
00000000  30 31 32 33 34 35 36 37  38 39 61 62 63 64 65 0a  |0123456789abcde.|
*
00000040  74 61 69 6c 0a                                    |tail.|
00000045
```

```stdin
```

```expected hidden
00000000
```

```stdin
exactly sixteen
	tab and ~tilde~
```

```expected hidden
00000000  65 78 61 63 74 6c 79 20  73 69 78 74 65 65 6e 0a  |exactly sixteen.|
00000010  09 74 61 62 20 61 6e 64  20 7e 74 69 6c 64 65 7e  |.tab and ~tilde~|
00000020  0a                                                |.|
00000021
```

```stdin
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
```

```expected hidden
00000000  61 61 61 61 61 61 61 61  61 61 61 61 61 61 61 61  |aaaaaaaaaaaaaaaa|
*
00000020  61 61 61 61 61 61 61 61  61 61 61 61 61 61 61 0a  |aaaaaaaaaaaaaaa.|
00000030  61 61 61 61 61 61 61 61  61 61 61 61 61 61 61 61  |aaaaaaaaaaaaaaaa|
*
00000050  61 61 61 61 61 61 61 61  61 61 61 61 61 61 61 0a  |aaaaaaaaaaaaaaa.|
00000060
```
:::

:::exercise Stack smashing detector {hard}
Simulate a call stack protected by **stack canaries**, and find out which overflows are caught.

Each frame occupies, from low to high addresses: a local **buffer** of `SIZE` bytes, an 8-byte **canary**,
and the 8-byte **return address**. The newest frame sits directly *below* its caller, so writing past
the end of a frame's return address continues into the caller's buffer, then the caller's canary, and so on.
Above the oldest frame there is no more stack.

| Command | Effect |
| --- | --- |
| `call NAME SIZE` | pushes a new frame with an intact canary and return address |
| `write OFFSET LEN` | writes `LEN >= 1` bytes starting at byte `OFFSET >= 0` of the **newest** frame's buffer; any canary or return address the write overlaps (in any frame) becomes corrupted |
| `ret` | the newest frame returns (see below) and is popped |

On `ret` (the epilogue checks the canary **before** jumping to the return address):
- canary corrupted: print `*** stack smashing detected ***: NAME` and stop processing;
- otherwise, return address corrupted: print `segfault: NAME returned to a corrupted address` and stop;
- otherwise print `NAME returned`.

If a `write` extends beyond the oldest frame's return address, print `segfault: write past the top of the
stack` and stop (no part of that write takes effect). At the end of the input (when nothing stopped the
simulation), print `depth N` with the number of frames still on the stack. `write` and `ret` are only
used when there is at least one frame.

**Input:** commands until the input ends. **Output:** as described.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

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

struct Frame {
    std::string name;
    long size;
    bool canary_ok = true;
    bool ret_ok = true;
};

int main() {
    std::vector<Frame> stack;       // back() is the newest frame (lowest addresses)
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "call") {
            Frame f;
            std::cin >> f.name >> f.size;
            stack.push_back(f);
        } else if (cmd == "write") {
            long offset, len;
            std::cin >> offset >> len;
            // Address 0 = start of the newest frame's buffer. Walk the frames upward.
            long total = 0;
            for (const Frame& f : stack) total += f.size + 16;
            const long begin = offset, end = offset + len;        // [begin, end)
            if (end > total) {
                std::cout << "segfault: write past the top of the stack\n";
                return 0;
            }
            long base = 0;
            for (auto it = stack.rbegin(); it != stack.rend(); ++it) {
                const long canary = base + it->size, ret = canary + 8, top = ret + 8;
                if (begin < canary + 8 && end > canary) it->canary_ok = false;
                if (begin < ret + 8 && end > ret) it->ret_ok = false;
                base = top;
            }
        } else if (cmd == "ret") {
            Frame f = stack.back();
            stack.pop_back();
            if (!f.canary_ok) {
                std::cout << "*** stack smashing detected ***: " << f.name << '\n';
                return 0;
            }
            if (!f.ret_ok) {
                std::cout << "segfault: " << f.name << " returned to a corrupted address\n";
                return 0;
            }
            std::cout << f.name << " returned\n";
        }
    }
    std::cout << "depth " << stack.size() << '\n';
}
```

```hint
Use one coordinate system: address 0 is the first byte of the newest frame's buffer. The newest frame
spans `[0, SIZE + 16)`, its caller starts right after, and so on up to the oldest frame.
```

```hint
Two half-open ranges `[a, b)` and `[c, d)` overlap exactly when `a < d && c < b`.
```

```hint
A write that starts *beyond* a canary (an arbitrary-write bug rather than a linear overflow) can corrupt
the return address without touching the canary. Canaries only catch contiguous overflows.
```

```stdin
call main 32
call parse 16
write 0 16
ret
call copy 8
write 4 4
call inner 4
write 0 20
ret
```

```expected
parse returned
*** stack smashing detected ***: inner
```

```stdin
call main 64
call handler 16
write 0 30
ret
```

```expected
*** stack smashing detected ***: handler
```

```stdin
call main 8
call f 16
write 24 8
ret
```

```expected hidden
segfault: f returned to a corrupted address
```

```stdin
call main 8
call f 16
write 32 8
ret
call g 4
ret
ret
```

```expected hidden
f returned
g returned
main returned
depth 0
```

```stdin
call main 8
call f 16
write 10 30
ret
ret
```

```expected hidden
*** stack smashing detected ***: f
```

```stdin
call main 8
write 0 24
write 0 25
```

```expected hidden
segfault: write past the top of the stack
```
:::

:::exercise Why tiling works {hard}
Count cache misses for different traversal orders of `N x N` matrices, using an `S`-set, `W`-way LRU
cache with `L`-byte lines (line = `addr / L`, set = `line % S`; reads and writes are treated the same).

Matrix `A` starts at address 0 and `B` right after it, at `N * N * E`; both are row-major with `E`-byte
elements, so element `[i][j]` of `A` is at `(i * N + j) * E`.

Operations (each one starts with an **empty** cache):

| Operation | Accesses, in order |
| --- | --- |
| `sum row` | `A[i][j]` for `i` in `0..N-1`, `j` in `0..N-1` (`j` innermost) |
| `sum col` | the same elements with `i` innermost |
| `sum tiled T` | tiles of `T x T` elements, tiles in row-major order, row-major inside each tile; tiles at the right and bottom edges are cut off when `T` doesn't divide `N` |
| `transpose row` | for each `(i, j)` in row order: read `A[i][j]`, then write `B[j][i]` |
| `transpose tiled T` | the same two accesses, with `(i, j)` in tiled order |

**Input:** `N E S W L`, then operations, one per line, until the input ends.
**Output:** one line per operation: the operation as written, then `: accesses=X misses=M`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    long n, elem, sets, ways, line;
    std::cin >> n >> elem >> sets >> ways >> line;
    std::string op, order;
    while (std::cin >> op >> order) {
    }
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <functional>
#include <iostream>
#include <list>
#include <string>
#include <vector>

class Cache {
public:
    Cache(std::size_t sets, std::size_t ways, std::uint64_t line) : sets_(sets), ways_(ways), line_(line) {}

    void access(std::uint64_t addr) {
        ++accesses;
        const std::uint64_t number = addr / line_;
        auto& set = sets_[number % sets_.size()];
        auto it = std::find(set.begin(), set.end(), number);
        if (it != set.end()) {
            set.splice(set.begin(), set, it);
            return;
        }
        ++misses;
        if (set.size() == ways_) set.pop_back();
        set.push_front(number);
    }

    long accesses = 0, misses = 0;

private:
    std::vector<std::list<std::uint64_t>> sets_;
    std::size_t ways_;
    std::uint64_t line_;
};

// calls visit(i, j) in the requested order
void traverse(long n, const std::string& order, long tile, const std::function<void(long, long)>& visit) {
    if (order == "row") {
        for (long i = 0; i < n; ++i)
            for (long j = 0; j < n; ++j) visit(i, j);
    } else if (order == "col") {
        for (long j = 0; j < n; ++j)
            for (long i = 0; i < n; ++i) visit(i, j);
    } else {
        for (long ti = 0; ti < n; ti += tile)
            for (long tj = 0; tj < n; tj += tile)
                for (long i = ti; i < std::min(n, ti + tile); ++i)
                    for (long j = tj; j < std::min(n, tj + tile); ++j) visit(i, j);
    }
}

int main() {
    long n, elem, sets, ways, line;
    std::cin >> n >> elem >> sets >> ways >> line;
    const std::uint64_t b_base = std::uint64_t(n) * n * elem;
    auto a_addr = [&](long i, long j) { return std::uint64_t(i * n + j) * elem; };

    std::string op, order;
    while (std::cin >> op >> order) {
        long tile = 0;
        std::string label = op + " " + order;
        if (order == "tiled") {
            std::cin >> tile;
            label += " " + std::to_string(tile);
        }
        Cache cache(sets, ways, line);
        traverse(n, order, tile, [&](long i, long j) {
            cache.access(a_addr(i, j));
            if (op == "transpose") cache.access(b_base + a_addr(j, i));
        });
        std::cout << label << ": accesses=" << cache.accesses << " misses=" << cache.misses << '\n';
    }
}
```

```hint
Separate the two concerns: a `Cache` class with an `access(addr)` method, and a `traverse` function that
calls a callback with `(i, j)` in the requested order.
```

```hint
For tiles: loop over tile origins `(ti, tj)` stepping by `T`, then over `i` in `[ti, min(N, ti + T))` and
`j` in `[tj, min(N, tj + T))`.
```

```stdin
64 4 32 4 64
sum row
sum col
sum tiled 16
transpose row
transpose tiled 16
```

```expected
sum row: accesses=4096 misses=256
sum col: accesses=4096 misses=4096
sum tiled 16: accesses=4096 misses=256
transpose row: accesses=8192 misses=4352
transpose tiled 16: accesses=8192 misses=512
```

```stdin
10 8 4 1 32
sum row
sum col
sum tiled 4
transpose tiled 4
```

```expected hidden
sum row: accesses=100 misses=25
sum col: accesses=100 misses=100
sum tiled 4: accesses=100 misses=35
transpose tiled 4: accesses=200 misses=124
```

```stdin
1 4 1 1 64
sum row
transpose row
transpose tiled 3
```

```expected hidden
sum row: accesses=1 misses=1
transpose row: accesses=2 misses=1
transpose tiled 3: accesses=2 misses=1
```
:::
