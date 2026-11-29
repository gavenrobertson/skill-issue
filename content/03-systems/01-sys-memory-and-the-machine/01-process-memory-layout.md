---
title: A Process's Memory Layout and Virtual Memory
summary: Where your code, globals, heap and stack actually live, what a virtual address is, how pages and page tables translate it, and what really happens on a page fault or a segfault.
---

## Every process gets its own address space

When you run a program, the operating system creates a **process**: a running instance of the program
with its own **address space**, a huge range of addresses (on x86-64 Linux, 2⁴⁷ bytes = 128 TiB for user
code) that only this process can see. Two processes can both use address `0x404010` and see completely
different bytes there, because those addresses are **virtual**: the hardware translates each one to a
location in physical RAM, using tables the kernel maintains for each process.

Inside that address space, the program's memory is split into regions with different jobs. On x86-64
Linux a typical layout looks like this (addresses grow upward):

```text
 high addresses
 0x7fff_ffff_ffff ┌──────────────────────────────┐
                  │ stack            (grows ↓)   │  locals, return addresses, saved registers
                  ├──────────────────────────────┤
                  │        ... unmapped ...      │
                  ├──────────────────────────────┤
                  │ memory mappings  (grows ↓)   │  shared libraries (libc, libstdc++), big mallocs, mmap'd files
                  ├──────────────────────────────┤
                  │        ... unmapped ...      │
                  ├──────────────────────────────┤
                  │ heap             (grows ↑)   │  malloc / new (small blocks)
                  ├──────────────────────────────┤
                  │ .bss    zero-initialized     │  int counter;   static char buf[4096];
                  │ .data   initialized globals  │  int limit = 10;
                  │ .rodata read-only constants  │  "string literals", const tables
                  │ .text   machine code         │  main, your functions
 0x0000_0040_0000 └──────────────────────────────┘
 low addresses   (page 0 is never mapped, so dereferencing nullptr faults)
```

| Region | What lives there | Permissions | Lifetime |
| --- | --- | --- | --- |
| `.text` | compiled machine code | read + execute | whole program |
| `.rodata` | string literals, `const` tables, vtables | read only | whole program |
| `.data` | globals and `static` variables with a non-zero initializer | read + write | whole program |
| `.bss` | globals and `static` variables that are zero-initialized | read + write | whole program |
| heap | memory from `new` / `malloc` | read + write | until `delete` / `free` |
| stack | local variables, function arguments that don't fit in registers, return addresses | read + write | until the function returns |

These map directly onto the C++ **storage durations** you already know: *static storage duration*
(globals, `static` locals, `static` members) lives in `.data`/`.bss`; *automatic* storage (ordinary
locals) lives on the stack; *dynamic* storage lives on the heap; and *thread* storage (`thread_local`)
lives in a per-thread block that the runtime sets up for each thread.

```cpp run
#include <iostream>
#include <memory>

int limit = 10;              // .data: has a non-zero initial value stored in the executable
int counter;                 // .bss: zero-initialized, takes no space in the file
const int table[3] = {1, 2, 3};   // .rodata: read-only
static char scratch[4096];   // .bss: 4 KiB of zeros, costs nothing on disk

int next_id() {
    static int id = 100;     // .data: static local, initialized once, lives forever
    return id++;
}

int main() {
    int local = 5;                                // stack
    auto heap = std::make_unique<int>(7);         // the pointer is on the stack, the int on the heap
    const char* msg = "hello";                    // msg on the stack, the characters in .rodata

    std::cout << limit << ' ' << counter << ' ' << table[2] << ' ' << int(scratch[100]) << '\n';
    std::cout << next_id() << ' ' << next_id() << ' ' << next_id() << '\n';
    std::cout << local + *heap << ' ' << msg << '\n';
}
```

```output
10 0 3 0
100 101 102
12 hello
```

Why separate `.data` from `.bss`? Because `.data` must store its initial bytes in the executable file,
while `.bss` only records "N bytes of zeros here". A `static char scratch[1 << 20];` makes your program
a megabyte bigger in memory but not on disk. The `size` tool shows the split:

```console
$ size ./app
   text    data     bss     dec     hex filename
   2385     636   4128    7149    1bed ./app
```

> **Note:** "Read only" is enforced by hardware. Writing to a string literal through a cast is undefined
> behavior in C++, and on Linux it crashes with a segmentation fault, because the page holding `.rodata`
> is mapped without write permission.

## Looking at a real process

On Linux, `/proc/self/maps` lists every mapped region of the current process. Here is sample output
(abbreviated; your addresses will differ on every run because of **ASLR**, address-space layout
randomization, a security feature that shifts each region by a random offset):

```text
55d0c4a00000-55d0c4a01000 r--p 00000000 08:01 1234  /home/me/app      ELF header
55d0c4a01000-55d0c4a02000 r-xp 00001000 08:01 1234  /home/me/app      .text
55d0c4a02000-55d0c4a03000 r--p 00002000 08:01 1234  /home/me/app      .rodata
55d0c4a03000-55d0c4a05000 rw-p 00002000 08:01 1234  /home/me/app      .data + .bss
55d0c5c91000-55d0c5cb2000 rw-p 00000000 00:00 0     [heap]
7f3a1e400000-7f3a1e5d1000 r-xp 00028000 08:01 5678  /usr/lib/x86_64-linux-gnu/libc.so.6
7ffd5b2a3000-7ffd5b2c4000 rw-p 00000000 00:00 0     [stack]
```

Each line is one **mapping**: a start and end address, permissions (`r`ead, `w`rite, e`x`ecute,
`p`rivate copy-on-write or `s`hared), and the file it comes from, if any. Notice that every boundary is a
multiple of `0x1000` = 4096. That is the **page size**.

## Pages and page tables

The hardware doesn't translate addresses byte by byte. Memory is managed in fixed-size blocks called
**pages**, 4 KiB on x86-64 (2 MiB and 1 GiB "huge pages" also exist). A virtual address is split into a
**virtual page number** (VPN) and an **offset** within the page:

```text
 virtual address 0x0000_7f3a_1e40_1abc   (4 KiB pages: low 12 bits are the offset)

 ┌────────────────────────────────────┬──────────────┐
 │ virtual page number = 0x7f3a1e401  │ offset 0xabc │
 └────────────────────────────────────┴──────────────┘
```

The kernel keeps a **page table** per process that maps VPNs to **physical frame numbers** (PFNs), plus
permission bits for each page (present, writable, user-accessible, executable). The CPU's **MMU** (memory
management unit) does the lookup on every memory access: physical address = PFN × page size + offset.
Because the page size is a power of two, that's all bit manipulation:

```cpp run
#include <cstdint>
#include <iostream>
#include <unordered_map>

int main() {
    constexpr std::uint64_t page_size = 4096;              // 2^12
    constexpr std::uint64_t offset_mask = page_size - 1;   // 0xfff
    constexpr int offset_bits = 12;

    // a toy page table: virtual page number -> physical frame number
    std::unordered_map<std::uint64_t, std::uint64_t> page_table{{0x400, 0x1a2}, {0x401, 0x07f}};

    for (std::uint64_t vaddr : {0x400123ull, 0x401ffcull, 0x402000ull}) {
        std::uint64_t vpn = vaddr >> offset_bits;          // same as vaddr / page_size
        std::uint64_t offset = vaddr & offset_mask;        // same as vaddr % page_size
        std::cout << std::hex << "0x" << vaddr << ": vpn 0x" << vpn << " offset 0x" << offset;
        auto it = page_table.find(vpn);
        if (it == page_table.end()) {
            std::cout << " -> page fault\n";
        } else {
            std::uint64_t paddr = (it->second << offset_bits) | offset;
            std::cout << " -> physical 0x" << paddr << '\n';
        }
    }
}
```

```output
0x400123: vpn 0x400 offset 0x123 -> physical 0x1a2123
0x401ffc: vpn 0x401 offset 0xffc -> physical 0x7fffc
0x402000: vpn 0x402 offset 0x0 -> page fault
```

`>> 12` and `& 0xfff` are exactly `/ 4096` and `% 4096` for unsigned values, and they are what the
hardware does: no arithmetic, just wiring the top bits to one place and the bottom bits to another.

### Four levels on x86-64

A flat table with one entry per page would need 2³⁵ entries per process. Instead x86-64 uses a **tree**
of four levels (five on the newest CPUs). A 48-bit virtual address is cut into four 9-bit indices and a
12-bit offset; each index selects one of 512 entries in a 4 KiB table, and only the parts of the tree
that are actually used need to exist:

```text
 bit  47      39 38      30 29      21 20      12 11         0
     ┌──────────┬──────────┬──────────┬──────────┬────────────┐
     │ PML4 idx │ PDPT idx │  PD idx  │  PT idx  │   offset   │
     └──────────┴──────────┴──────────┴──────────┴────────────┘
        9 bits     9 bits     9 bits     9 bits     12 bits
```

Bits 48 to 63 must all be copies of bit 47 (a **canonical** address); anything else faults immediately.
That's why user-space addresses top out at `0x00007fffffffffff` and kernel addresses start at
`0xffff800000000000`.

```cpp run
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t vaddr = 0x00007f3a1e401abc;
    std::cout << "pml4 " << ((vaddr >> 39) & 0x1ff) << '\n'
              << "pdpt " << ((vaddr >> 30) & 0x1ff) << '\n'
              << "pd   " << ((vaddr >> 21) & 0x1ff) << '\n'
              << "pt   " << ((vaddr >> 12) & 0x1ff) << '\n'
              << "off  " << (vaddr & 0xfff) << '\n';
}
```

```output
pml4 254
pdpt 232
pd   242
pt   1
off  2748
```

Walking four tables in memory for every load would make each access five times slower, so the CPU caches
recent translations in the **TLB** (translation lookaside buffer), a small, very fast cache of
VPN → PFN entries (typically 64 entries at level 1, about 1.5 to 2 thousand at level 2). Programs that
touch memory scattered over many pages suffer **TLB misses**; that's one reason huge pages and compact
data structures help performance.

## What virtual memory buys you

- **Isolation:** a process can only reach pages that are in *its* page table. A wild pointer can crash
  your program but can't scribble on another process.
- **Demand paging:** `new char[1 << 30]` returns instantly. The kernel only records "this range is
  valid"; a physical frame is assigned the first time each page is touched. Until then the memory costs
  nothing. (Linux even **overcommits**: it may promise more memory than exists, betting you won't touch
  it all.)
- **Page faults:** touching a page with no valid translation traps into the kernel. If the address is
  legitimately part of a mapping (first touch, or a page that was swapped out or not yet read from a
  file), the kernel fixes up the page table and resumes your instruction: a *minor* fault if no disk I/O
  was needed, a *major* fault if it was. If the address isn't mapped at all, or the access breaks the
  page's permissions (writing to `.rodata`, executing the stack), the kernel sends the process
  `SIGSEGV`: a **segmentation fault**.
- **Sharing:** the same physical frames holding `libc.so`'s code are mapped into every process.
- **Copy-on-write:** after `fork()`, parent and child share all pages read-only; a page is copied only
  when one of them writes to it.

```cpp
int* p = nullptr;
*p = 42;            // page 0 is never mapped: page fault -> kernel finds no mapping -> SIGSEGV

const char* s = "literal";
const_cast<char*>(s)[0] = 'L';   // UB; in practice a write to a read-only page -> SIGSEGV

int big[10'000'000];             // 40 MB local array: far beyond the 8 MiB default stack -> SIGSEGV
```

## The stack and the heap

The **stack** is a contiguous region that grows *downward*: calling a function subtracts from the stack
pointer register (`rsp`) to make room for its frame, and returning adds it back. Allocation is one
instruction, which is why locals are so cheap. The main thread's stack is limited, by default to
**8 MiB** on Linux (`ulimit -s` shows it), and new threads usually get 8 MiB too. Deep recursion or a big
local array overflows it; below the stack sits an unmapped **guard page**, so overflowing faults instead
of silently corrupting the heap.

The **heap** is where `malloc`/`new` get memory. The allocator asks the kernel for big chunks (by moving
the "program break" with `brk`, or with `mmap` for large requests) and carves them into the small blocks
your program asks for. The "Memory Management" module takes this apart in detail.

| | Stack | Heap |
| --- | --- | --- |
| Allocation cost | one instruction | a function call, tens to hundreds of instructions |
| Size limit | small (8 MiB default) | as much as the system will give you |
| Lifetime | ends automatically at scope exit | until you free it (RAII does this for you) |
| Typical bugs | returning a pointer to a local; stack overflow | leaks, use-after-free, double free |

## Common mistakes

- **Thinking addresses are physical.** Every pointer you print is a virtual address, different in every
  run (ASLR) and meaningless in another process.
- **Big local arrays.** `char buf[16 << 20];` overflows the default stack. Use `std::vector` (heap) or a
  `static` buffer (`.bss`).
- **Returning a pointer or reference to a local.** The frame is gone once the function returns, and the
  next call reuses that stack memory.
- **Assuming `new` failing is how you run out of memory.** With overcommit, a large allocation usually
  "succeeds", and the process is killed later by the kernel's OOM killer when pages are actually touched.

:::quiz
Where does `static int hits;` declared inside a function live?

- [ ] On the stack, in that function's frame
- [ ] On the heap
- [x] In `.bss`
- [ ] In `.data`

A `static` local has static storage duration, so it lives for the whole program. It has no non-zero
initializer, so it goes in `.bss`, which is zero-filled when the program starts.
:::

:::quiz
With 4 KiB pages, which virtual addresses are on the **same page** as `0x7000`? (select all that apply)

- [x] `0x7fff`
- [ ] `0x8000`
- [x] `0x7abc`
- [ ] `0x6fff`

A 4 KiB page covers addresses with the same value of `addr >> 12`. Page `0x7` spans `0x7000` to `0x7fff`
inclusive; `0x8000` starts the next page and `0x6fff` is the last byte of the previous one.
:::

:::quiz
A program allocates a 1 GiB `std::vector<char>` with `reserve` but only writes to its first 10 bytes. On
Linux, roughly how much physical memory does the vector use?

- [ ] 1 GiB
- [x] One page (4 KiB)
- [ ] Nothing at all, not even after the writes
- [ ] 10 bytes

`reserve` makes the allocator map 1 GiB of *virtual* address space. Physical frames are assigned lazily,
one page at a time, on first touch, so writing 10 bytes touches exactly one page.
:::

:::exercise Page number and offset {easy}
Split virtual addresses into a virtual page number and an offset.

**Input:** the page size `P` in bytes (a power of two between 16 and 2³⁰), then any number of
addresses written in hexadecimal without a `0x` prefix (for example `7f3a1e401abc`), until the input ends.
**Output:** for each address one line `0xADDR: page 0xVPN offset 0xOFF`, with all three numbers in
lowercase hex without leading zeros (zero prints as `0x0`).

Use bit operations: the offset is the low `log2(P)` bits, the page number is the rest.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t page_size;
    std::cin >> page_size;
    std::uint64_t addr;
    while (std::cin >> std::hex >> addr) {
        // compute the page number and the offset
        std::cout << "0x" << std::hex << addr << ": page 0x? offset 0x?\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t page_size;
    std::cin >> page_size;
    int shift = 0;
    while ((std::uint64_t{1} << shift) < page_size) ++shift;   // log2 of a power of two
    const std::uint64_t mask = page_size - 1;

    std::uint64_t addr;
    while (std::cin >> std::hex >> addr) {
        std::cout << std::hex << "0x" << addr << ": page 0x" << (addr >> shift) << " offset 0x"
                  << (addr & mask) << '\n';
    }
}
```

```hint
For a power of two `P`, `P - 1` has exactly the low `log2(P)` bits set, so `addr & (P - 1)` is the offset.
```

```hint
Read the page size in decimal **before** switching `std::cin` to hex. `std::hex` is sticky: it stays in
effect for every later read and write on that stream.
```

```stdin
4096
400123
7f3a1e401abc
1000
```

```expected
0x400123: page 0x400 offset 0x123
0x7f3a1e401abc: page 0x7f3a1e401 offset 0xabc
0x1000: page 0x1 offset 0x0
```

```stdin
16
0
f
10
ff
```

```expected hidden
0x0: page 0x0 offset 0x0
0xf: page 0x0 offset 0xf
0x10: page 0x1 offset 0x0
0xff: page 0xf offset 0xf
```

```stdin
1073741824
7fffffffffff
3fffffff
```

```expected hidden
0x7fffffffffff: page 0x1ffff offset 0x3fffffff
0x3fffffff: page 0x0 offset 0x3fffffff
```

```checks
must & :: Use a bit mask (&) to get the offset.
must >> :: Use a shift (>>) to get the page number.
```
:::

:::exercise Translate with a page table {medium}
Simulate the MMU. A page table maps virtual page numbers to physical frame numbers, each with a
permission: `r` (read only) or `rw` (read and write).

**Input:**
- the page size `P` (a power of two, decimal);
- `n`, then `n` lines `VPN PFN PERM` (VPN and PFN in hex without `0x`, PERM is `r` or `rw`);
- then commands until the input ends: `read ADDR` or `write ADDR` (ADDR in hex).

**Output:** one line per command:
- `0xPADDR` (the physical address, lowercase hex) if the access is allowed;
- `page fault 0xADDR` if the address's page isn't in the table;
- `protection fault 0xADDR` if it is a `write` to an `r` page.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::uint64_t page_size;
    std::cin >> page_size;
    int n;
    std::cin >> n;
    // read the page table, then the commands
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <unordered_map>

struct Entry {
    std::uint64_t pfn;
    bool writable;
};

int main() {
    std::uint64_t page_size;
    std::cin >> page_size;
    int shift = 0;
    while ((std::uint64_t{1} << shift) < page_size) ++shift;
    int n;
    std::cin >> n;
    std::unordered_map<std::uint64_t, Entry> table;
    for (int i = 0; i < n; ++i) {
        std::uint64_t vpn, pfn;
        std::string perm;
        std::cin >> std::hex >> vpn >> pfn >> perm;
        table[vpn] = Entry{pfn, perm == "rw"};
    }
    std::string op;
    std::uint64_t addr;
    while (std::cin >> op >> std::hex >> addr) {
        std::cout << std::hex;
        auto it = table.find(addr >> shift);
        if (it == table.end()) {
            std::cout << "page fault 0x" << addr << '\n';
        } else if (op == "write" && !it->second.writable) {
            std::cout << "protection fault 0x" << addr << '\n';
        } else {
            std::uint64_t paddr = (it->second.pfn << shift) | (addr & (page_size - 1));
            std::cout << "0x" << paddr << '\n';
        }
    }
}
```

```hint
Store each entry in a `std::unordered_map<std::uint64_t, Entry>` keyed by VPN. The physical address is
`(pfn << shift) | offset`.
```

```hint
Check "is the page mapped?" before "is it writable?": an unmapped page is a page fault even for a write.
```

```stdin
4096
3
400 1a2 r
401 7f rw
7ff 0 rw
read 400123
write 400123
write 401ffc
read 402000
read 7ff000
```

```expected
0x1a2123
protection fault 0x400123
0x7fffc
page fault 0x402000
0x0
```

```stdin
256
1
0 ff r
read ff
read 100
write 0
```

```expected hidden
0xffff
page fault 0x100
protection fault 0x0
```

```stdin
4096
0
read 0
write 1000
```

```expected hidden
page fault 0x0
page fault 0x1000
```
:::

:::exercise Page replacement: FIFO vs LRU {hard}
Physical memory is limited, so when every frame is full and a new page is needed, the kernel must
**evict** one. Compare two policies on the same sequence of page references:

- **FIFO** evicts the page that was loaded the longest time ago.
- **LRU** evicts the page that was *used* the longest time ago (every reference counts as a use).

A reference to a page that is already resident is a hit; otherwise it is a **page fault**, the page is
loaded into a free frame if there is one, or replaces the victim chosen by the policy.

**Input:** the number of frames `F` (`F >= 1`), then a sequence of page numbers (non-negative integers)
until the input ends.
**Output:** two lines:

```text
FIFO faults=N resident=P1 P2 ...
LRU faults=N resident=P1 P2 ...
```

`resident` lists the pages in memory at the end, in increasing order, separated by single spaces (if no
pages were referenced, the line ends right after `resident=`).

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int frames;
    std::cin >> frames;
    std::vector<int> refs;
    int p;
    while (std::cin >> p) refs.push_back(p);
}
```

```cpp solution
#include <algorithm>
#include <deque>
#include <iostream>
#include <list>
#include <set>
#include <string>
#include <vector>

void report(const std::string& name, int faults, std::vector<int> resident) {
    std::sort(resident.begin(), resident.end());
    std::cout << name << " faults=" << faults << " resident=";
    for (std::size_t i = 0; i < resident.size(); ++i) std::cout << (i ? " " : "") << resident[i];
    std::cout << '\n';
}

int main() {
    std::size_t frames;
    std::cin >> frames;
    std::vector<int> refs;
    int p;
    while (std::cin >> p) refs.push_back(p);

    {   // FIFO: a queue in load order; hits don't change it
        std::deque<int> queue;
        std::set<int> in_memory;
        int faults = 0;
        for (int page : refs) {
            if (in_memory.contains(page)) continue;
            ++faults;
            if (queue.size() == frames) {
                in_memory.erase(queue.front());
                queue.pop_front();
            }
            queue.push_back(page);
            in_memory.insert(page);
        }
        report("FIFO", faults, {queue.begin(), queue.end()});
    }
    {   // LRU: most recently used at the front; every reference moves the page there
        std::list<int> order;
        int faults = 0;
        for (int page : refs) {
            auto it = std::find(order.begin(), order.end(), page);
            if (it != order.end()) {
                order.splice(order.begin(), order, it);
                continue;
            }
            ++faults;
            if (order.size() == frames) order.pop_back();
            order.push_front(page);
        }
        report("LRU", faults, {order.begin(), order.end()});
    }
}
```

```hint
FIFO only needs a queue of pages in the order they were loaded. A hit does **not** move anything.
```

```hint
LRU needs the order of last use: a `std::list` with the most recently used page at the front works; on a
hit, move the page to the front.
```

```hint
Try the classic sequence `1 2 3 4 1 2 5 1 2 3 4 5` with 3 and then 4 frames under FIFO. More frames,
more faults: that's **Belady's anomaly**, and LRU never suffers from it.
```

```stdin
3
7 0 1 2 0 3 0 4 2 3 0 3 2
```

```expected
FIFO faults=10 resident=0 2 3
LRU faults=9 resident=0 2 3
```

```stdin
4
1 2 3 4 1 2 5 1 2 3 4 5
```

```expected
FIFO faults=10 resident=2 3 4 5
LRU faults=8 resident=2 3 4 5
```

```stdin
3
1 2 3 4 1 2 5 1 2 3 4 5
```

```expected hidden
FIFO faults=9 resident=3 4 5
LRU faults=10 resident=3 4 5
```

```stdin
1
5 5 5 6 5
```

```expected hidden
FIFO faults=3 resident=5
LRU faults=3 resident=5
```

```stdin
2
```

```expected hidden
FIFO faults=0 resident=
LRU faults=0 resident=
```
:::
