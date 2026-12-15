---
title: "Memory, Reliability and Power: Challenges"
summary: Hard, interview-style problems - verifying firmware images with CRC-32 and anti-rollback, a first-fit versus best-fit heap that shows fragmentation, decoding a Cortex-M hard-fault stack frame against a symbol map, and recovering a transactional configuration journal after power loss.
---

Four longer problems that combine this module's topics the way real interview and take-home tasks do. Aim
for about 40 minutes each. Read the whole spec first and write down the edge cases before you code.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
std::uint32_t start = 0xFFFFFF00u, end = 0x00000100u;
std::cout << (end - start) << ' ' << static_cast<long long>(end) - start << '\n';
```

- [ ] `512 512`
- [x] `512 -4294966784`
- [ ] `-4294966784 512`
- [ ] `4294966784 512`

`end - start` is computed in `uint32_t` and wraps to the correct elapsed count, 512 (this is how cycle-counter
differences survive wrap-around). Converting `end` to `long long` first makes the subtraction signed 64-bit:
`256 - 4294967040`, a large negative number. Mixing widths is how timing code breaks at wrap-around.
:::

:::quiz
What does this print on a typical 64-bit or 32-bit target?

```cpp
struct alignas(32) DmaBuf { std::uint8_t data[40]; };
DmaBuf bufs[3];
std::cout << sizeof(DmaBuf) << ' ' << sizeof bufs << ' ' << alignof(DmaBuf) << '\n';
```

- [ ] `40 120 32`
- [ ] `40 120 1`
- [x] `64 192 32`
- [ ] `32 96 32`

A type's size is always a multiple of its alignment, so 40 bytes round up to 64. That's exactly what you want
for cache-maintained DMA buffers: each buffer covers whole 32-byte cache lines, so invalidating one never
touches a neighbour.
:::

## Problems

:::exercise Verify and pick a boot image {hard}
Implement the image check of a bootloader: CRC-32 integrity, anti-rollback, and choosing what to boot.

**Input:** lines of two kinds:

- `minversion N`: images with a version below `N` are rejected (default 0). Appears before the images.
- `image NAME VERSION CRC PAYLOAD`: `CRC` is the expected CRC-32 in hex (with `0x`, any case); `PAYLOAD` is the
  image bytes as hex digit pairs (any case), or `-` for an empty image.

**CRC-32** is the common IEEE 802.3 variant (as used by zlib and Ethernet): reflected polynomial `0xEDB88320`,
initial value `0xFFFFFFFF`, final XOR `0xFFFFFFFF`. Its check value for the ASCII bytes `123456789` is
`0xCBF43926`.

**Output:** for each image in order: `NAME vV: N bytes, crc 0xXXXXXXXX ` (8 upper-case hex digits, the
computed CRC) followed by `BAD (expected 0xYYYYYYYY)` if it doesn't match, else
`REJECTED (below minimum version M)` if the version is too low, else `OK`. Then `boot NAME vV` for the OK
image with the highest version (the first listed on ties), or `no valid image: stay in bootloader`.

```cpp starter
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        // minversion N / image NAME VERSION CRC PAYLOAD
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

// CRC-32 (IEEE 802.3): reflected polynomial 0xEDB88320, init 0xFFFFFFFF, final XOR 0xFFFFFFFF.
std::uint32_t crc32(const std::vector<std::uint8_t>& data) {
    std::uint32_t crc = 0xFFFFFFFFu;
    for (std::uint8_t byte : data) {
        crc ^= byte;
        for (int bit = 0; bit < 8; ++bit) crc = (crc >> 1) ^ (0xEDB88320u & (0u - (crc & 1u)));
    }
    return crc ^ 0xFFFFFFFFu;
}

int main() {
    long minVersion = 0;
    std::string bestName;
    long bestVersion = -1;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "minversion") {
            in >> minVersion;
            continue;
        }
        std::string name, crcText, hex;
        long version;
        in >> name >> version >> crcText >> hex;
        std::uint32_t expected = static_cast<std::uint32_t>(std::stoul(crcText, nullptr, 16));
        std::vector<std::uint8_t> bytes;
        if (hex != "-")
            for (std::size_t i = 0; i + 1 < hex.size(); i += 2)
                bytes.push_back(static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16)));
        std::uint32_t actual = crc32(bytes);
        std::printf("%s v%ld: %zu bytes, crc 0x%08X ", name.c_str(), version, bytes.size(), static_cast<unsigned>(actual));
        if (actual != expected) {
            std::printf("BAD (expected 0x%08X)\n", static_cast<unsigned>(expected));
        } else if (version < minVersion) {
            std::printf("REJECTED (below minimum version %ld)\n", minVersion);
        } else {
            std::printf("OK\n");
            if (version > bestVersion) {
                bestVersion = version;
                bestName = name;
            }
        }
    }
    if (bestVersion < 0) std::printf("no valid image: stay in bootloader\n");
    else std::printf("boot %s v%ld\n", bestName.c_str(), bestVersion);
}
```

```hint
Bitwise CRC-32: for each byte, `crc ^= byte`, then 8 times `crc = (crc >> 1) ^ (crc & 1 ? 0xEDB88320 : 0)`.
Start at `0xFFFFFFFF` and XOR the result with `0xFFFFFFFF`. Test it on `313233343536373839` first.
```

```stdin
image check 1 0xCBF43926 313233343536373839
image empty 0 0x00000000 -
```

```expected
check v1: 9 bytes, crc 0xCBF43926 OK
empty v0: 0 bytes, crc 0x00000000 OK
boot check v1
```

```stdin
image slotA 3 0x026BB081 00200020C1010008DEADBEEF
image slotB 4 0x4EC205C1 00200020D1010008CAFEF00D0103
```

```expected
slotA v3: 12 bytes, crc 0x026BB081 OK
slotB v4: 14 bytes, crc 0x39C53557 BAD (expected 0x4EC205C1)
boot slotA v3
```

```stdin
minversion 5
image slotA 4 0x026BB081 00200020C1010008DEADBEEF
image slotB 6 0x4EC205C1 00200020D1010008CAFEF00D0102
image recovery 6 0xF7D18982 48656C6C6F
```

```expected hidden
slotA v4: 12 bytes, crc 0x026BB081 REJECTED (below minimum version 5)
slotB v6: 14 bytes, crc 0x4EC205C1 OK
recovery v6: 5 bytes, crc 0xF7D18982 OK
boot slotB v6
```

```stdin
minversion 2
image slotA 1 0x026BB081 00200020C1010008DEADBEEF
image slotB 9 0x12345678 00200020D1010008CAFEF00D0102
```

```expected hidden
slotA v1: 12 bytes, crc 0x026BB081 REJECTED (below minimum version 2)
slotB v9: 14 bytes, crc 0x4EC205C1 BAD (expected 0x12345678)
no valid image: stay in bootloader
```

```stdin
image a 2 0xF7D18982 48656C6C6F
image b 7 0x026bb081 00200020c1010008deadbeef
image c 7 0x4EC205C1 00200020D1010008CAFEF00D0102
```

```expected hidden
a v2: 5 bytes, crc 0xF7D18982 OK
b v7: 12 bytes, crc 0x026BB081 OK
c v7: 14 bytes, crc 0x4EC205C1 OK
boot b v7
```
:::

:::exercise Heap fragmentation lab {hard}
Build a small heap allocator and watch fragmentation make allocations fail even with enough free memory:
the reason firmware avoids `malloc` after initialization.

**Input:** `heap SIZE` (first line; the heap is `[0, SIZE)` and starts as one free block), optionally
`fit first` or `fit best` (default `first`), then `alloc NAME BYTES` (`BYTES >= 1`) and `free NAME` lines.

**Rules:**

- Requests are rounded up to a multiple of 8.
- `first` fit takes the lowest-address free block that's large enough; `best` fit takes the smallest one that's
  large enough (the lowest address on ties). The allocation uses the **start** of the chosen block; any rest
  stays free.
- Freeing returns the block and **coalesces** it with free neighbours directly before and after it.

**Output:**

- `alloc`: `NAME (R) at OFFSET` (`R` is the rounded size), or
  `NAME (R) failed: free T, largest L` with ` (fragmentation)` appended when the total free memory `T` was at
  least `R`.
- `free`: `free NAME`, or `free NAME: not allocated` (never allocated, failed, or already freed).
- At the end: `free blocks:` followed by ` OFFSET+LENGTH` for each free block in address order (or ` none`);
  `free T, largest L, fragmentation F%` with `F = 100 - L * 100 / T` (integer division; 0 when `T` is 0); and
  `failures N (M due to fragmentation)`.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
        // heap / fit / alloc / free
    }
}
```

```cpp solution
#include <iostream>
#include <iterator>
#include <map>
#include <string>

int main() {
    long size = 0;
    std::string fit = "first", word;
    std::map<long, long> freeBlocks;               // offset -> length, sorted by address
    std::map<std::string, std::pair<long, long>> live;   // name -> (offset, length)
    long failures = 0, fragFailures = 0;
    auto totals = [&](long& total, long& largest) {
        total = largest = 0;
        for (const auto& [off, len] : freeBlocks) {
            total += len;
            if (len > largest) largest = len;
        }
    };
    while (std::cin >> word) {
        if (word == "heap") {
            std::cin >> size;
            freeBlocks = {{0, size}};
        } else if (word == "fit") {
            std::cin >> fit;
        } else if (word == "alloc") {
            std::string name;
            long want;
            std::cin >> name >> want;
            want = (want + 7) / 8 * 8;   // 8-byte granularity
            auto chosen = freeBlocks.end();
            for (auto it = freeBlocks.begin(); it != freeBlocks.end(); ++it) {
                if (it->second < want) continue;
                if (chosen == freeBlocks.end() || (fit == "best" && it->second < chosen->second)) chosen = it;
                if (fit == "first") break;
            }
            if (chosen == freeBlocks.end()) {
                long total, largest;
                totals(total, largest);
                ++failures;
                std::cout << name << " (" << want << ") failed: free " << total << ", largest " << largest;
                if (total >= want) {
                    ++fragFailures;
                    std::cout << " (fragmentation)";
                }
                std::cout << '\n';
                continue;
            }
            long off = chosen->first, len = chosen->second;
            freeBlocks.erase(chosen);
            if (len > want) freeBlocks[off + want] = len - want;
            live[name] = {off, want};
            std::cout << name << " (" << want << ") at " << off << '\n';
        } else if (word == "free") {
            std::string name;
            std::cin >> name;
            auto it = live.find(name);
            if (it == live.end()) {
                std::cout << "free " << name << ": not allocated\n";
                continue;
            }
            auto [off, len] = it->second;
            live.erase(it);
            auto ins = freeBlocks.emplace(off, len).first;
            auto next = std::next(ins);
            if (next != freeBlocks.end() && ins->first + ins->second == next->first) {   // merge with the following block
                ins->second += next->second;
                freeBlocks.erase(next);
            }
            if (ins != freeBlocks.begin()) {                                            // merge with the preceding block
                auto prev = std::prev(ins);
                if (prev->first + prev->second == ins->first) {
                    prev->second += ins->second;
                    freeBlocks.erase(ins);
                }
            }
            std::cout << "free " << name << '\n';
        }
    }
    long total, largest;
    totals(total, largest);
    std::cout << "free blocks:";
    for (const auto& [off, len] : freeBlocks) std::cout << ' ' << off << '+' << len;
    if (freeBlocks.empty()) std::cout << " none";
    std::cout << '\n';
    long frag = total == 0 ? 0 : 100 - largest * 100 / total;
    std::cout << "free " << total << ", largest " << largest << ", fragmentation " << frag << "%\n";
    std::cout << "failures " << failures << " (" << fragFailures << " due to fragmentation)\n";
}
```

```hint
A `std::map<long, long>` from offset to length keeps the free blocks sorted by address, which makes first fit
a forward scan and coalescing a look at `std::next` and `std::prev` of the inserted block.
```

```stdin
heap 1024
alloc a 256
alloc b 256
alloc c 256
alloc d 256
free a
free c
alloc big 512
```

```expected
a (256) at 0
b (256) at 256
c (256) at 512
d (256) at 768
free a
free c
big (512) failed: free 512, largest 256 (fragmentation)
free blocks: 0+256 512+256
free 512, largest 256, fragmentation 50%
failures 1 (1 due to fragmentation)
```

```stdin
heap 304
fit first
alloc a 104
alloc b 8
alloc c 40
alloc d 8
alloc e 144
free a
free c
alloc f 40
alloc g 104
```

```expected
a (104) at 0
b (8) at 104
c (40) at 112
d (8) at 152
e (144) at 160
free a
free c
f (40) at 0
g (104) failed: free 104, largest 64 (fragmentation)
free blocks: 40+64 112+40
free 104, largest 64, fragmentation 39%
failures 1 (1 due to fragmentation)
```

```stdin
heap 304
fit best
alloc a 104
alloc b 8
alloc c 40
alloc d 8
alloc e 144
free a
free c
alloc f 40
alloc g 104
```

```expected hidden
a (104) at 0
b (8) at 104
c (40) at 112
d (8) at 152
e (144) at 160
free a
free c
f (40) at 112
g (104) at 0
free blocks: none
free 0, largest 0, fragmentation 0%
failures 0 (0 due to fragmentation)
```

```stdin
heap 256
alloc x 10
alloc y 30
alloc z 20
free y
free x
alloc w 40
free z
free w
alloc all 256
```

```expected hidden
x (16) at 0
y (32) at 16
z (24) at 48
free y
free x
w (40) at 0
free z
free w
all (256) at 0
free blocks: none
free 0, largest 0, fragmentation 0%
failures 0 (0 due to fragmentation)
```

```stdin
heap 400
fit best
alloc a 100
alloc b 50
alloc c 100
alloc d 50
alloc e 100
free a
free d
alloc f 50
alloc g 100
alloc h 60
```

```expected hidden
a (104) at 0
b (56) at 104
c (104) at 160
d (56) at 264
e (104) failed: free 80, largest 80
free a
free d
f (56) at 0
g (104) at 264
h (64) failed: free 80, largest 48 (fragmentation)
free blocks: 56+48 368+32
free 80, largest 48, fragmentation 40%
failures 2 (1 due to fragmentation)
```

```stdin
heap 64
alloc p 64
alloc q 1
free r
free p
free p
alloc s 64
```

```expected hidden
p (64) at 0
q (8) failed: free 0, largest 0
free r: not allocated
free p
free p: not allocated
s (64) at 0
free blocks: none
free 0, largest 0, fragmentation 0%
failures 1 (0 due to fragmentation)
```
:::

The second and third tests run the same trace: first fit splits the big hole for a small request and later
can't serve a large one; best fit happens to win here. Neither strategy avoids fragmentation in general,
which is why fixed-block pools are the usual embedded answer.

:::exercise Decode a hard-fault stack frame {hard}
Given what a HardFault handler captured, reconstruct the crash: which stack, the stacked registers, and where
in the program it happened.

**Input:**

- `exc_return HEX`: the handler's `LR` value.
- `msp HEX` and `psp HEX`: the two stack pointers at fault time.
- `mem ADDR W0 W1 ...`: a memory dump: consecutive 32-bit words starting at `ADDR` (several lines possible).
- `sym NAME START SIZE`: a function occupying `[START, START + SIZE)` (from the map file).

All numbers are hex (with or without `0x`).

**Rules (ARMv7-M):**

- `EXC_RETURN` is valid only if its top 24 bits are all ones; otherwise print `invalid EXC_RETURN 0xXXXXXXXX`
  and stop.
- Bit 2 set: the frame is on the PSP, else the MSP. Bit 3 set: thread mode, else handler mode. Bit 4 set:
  basic frame (8 words), else extended frame (with FPU state: 26 words).
- The first 8 words at the stack pointer are `R0, R1, R2, R3, R12, LR, PC, xPSR`. If any is missing from the
  dump: `frame at 0xXXXXXXXX is not in the dump`, and stop.

**Output:**

```text
EXC_RETURN 0xXXXXXXXX: thread|handler mode, PSP|MSP, basic|extended frame
R0   = 0xXXXXXXXX        (the 8 registers, names left-aligned in 4 columns, then " = ")
...
fault at NAME+0xOFF        (the function containing the stacked PC; offset in upper-case hex)
LR points into NAME+0xOFF  (for the stacked LR with bit 0 cleared)
SP before exception: 0xXXXXXXXX
```

An address outside every symbol is written `??`; for the PC, append
` (PC outside all functions: corrupted return address or function pointer?)`. In handler mode, add
`faulting context: exception N` before the SP line, where `N` is `xPSR & 0x1FF`, followed by ` (IRQ N-16)` when
`N >= 16`. The SP before the exception is the frame address plus 0x20 (basic) or 0x68 (extended), plus 4 more
if bit 9 of the stacked xPSR is set (the core realigned the stack).

```cpp starter
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        // exc_return / msp / psp / mem / sym
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Symbol {
    std::string name;
    std::uint32_t start, size;
};

std::vector<Symbol> symbols;

std::string where(std::uint32_t addr) {
    for (const Symbol& s : symbols)
        if (addr >= s.start && addr - s.start < s.size) {
            char buf[64];
            std::snprintf(buf, sizeof buf, "+0x%X", static_cast<unsigned>(addr - s.start));
            return s.name + buf;
        }
    return "??";
}

std::uint32_t hex(const std::string& s) { return static_cast<std::uint32_t>(std::stoul(s, nullptr, 16)); }

int main() {
    std::uint32_t excReturn = 0, msp = 0, psp = 0;
    std::map<std::uint32_t, std::uint32_t> mem;   // word address -> value
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, a;
        if (!(in >> kind)) continue;
        if (kind == "exc_return") { in >> a; excReturn = hex(a); }
        else if (kind == "msp") { in >> a; msp = hex(a); }
        else if (kind == "psp") { in >> a; psp = hex(a); }
        else if (kind == "mem") {
            in >> a;
            std::uint32_t addr = hex(a);
            for (std::string w; in >> w; addr += 4) mem[addr] = hex(w);
        } else if (kind == "sym") {
            Symbol s;
            std::string st, sz;
            in >> s.name >> st >> sz;
            s.start = hex(st);
            s.size = hex(sz);
            symbols.push_back(s);
        }
    }
    if ((excReturn >> 8) != 0xFFFFFFu) {
        std::printf("invalid EXC_RETURN 0x%08X\n", static_cast<unsigned>(excReturn));
        return 0;
    }
    bool usePsp = excReturn & 0x4u, thread = excReturn & 0x8u, basic = excReturn & 0x10u;
    std::uint32_t sp = usePsp ? psp : msp;
    std::printf("EXC_RETURN 0x%08X: %s mode, %s, %s frame\n", static_cast<unsigned>(excReturn),
                thread ? "thread" : "handler", usePsp ? "PSP" : "MSP", basic ? "basic" : "extended");
    const char* names[8] = {"R0", "R1", "R2", "R3", "R12", "LR", "PC", "xPSR"};
    std::uint32_t frame[8];
    for (int i = 0; i < 8; ++i) {
        auto it = mem.find(sp + 4u * static_cast<std::uint32_t>(i));
        if (it == mem.end()) {
            std::printf("frame at 0x%08X is not in the dump\n", static_cast<unsigned>(sp));
            return 0;
        }
        frame[i] = it->second;
    }
    for (int i = 0; i < 8; ++i) std::printf("%-4s = 0x%08X\n", names[i], static_cast<unsigned>(frame[i]));
    std::uint32_t pc = frame[6], lr = frame[5], xpsr = frame[7];
    std::printf("fault at %s", where(pc).c_str());
    if (where(pc) == "??") std::printf(" (PC outside all functions: corrupted return address or function pointer?)");
    std::printf("\nLR points into %s\n", where(lr & ~1u).c_str());
    if (!thread) {
        unsigned exc = static_cast<unsigned>(xpsr & 0x1FFu);
        std::printf("faulting context: exception %u", exc);
        if (exc >= 16) std::printf(" (IRQ %u)", exc - 16);
        std::printf("\n");
    }
    std::uint32_t before = sp + (basic ? 0x20u : 0x68u) + ((xpsr & 0x200u) ? 4u : 0u);
    std::printf("SP before exception: 0x%08X\n", static_cast<unsigned>(before));
}
```

```hint
Store the dump in a `std::map<std::uint32_t, std::uint32_t>` from word address to value: then reading the
frame is eight lookups at `sp + 4 * i`.
```

```hint
`printf("%-4s = 0x%08X\n", name, value)` gives the register layout.
```

```stdin
exc_return 0xFFFFFFFD
msp 0x20007F80
psp 0x20001F20
mem 0x20001F20 0x00000000 0x20000400 0x0000000A 0x00000003 0x00000000 0x08000A3D 0x08000B52 0x61000000
sym main 0x08000A00 0x80
sym parseFrame 0x08000B00 0x100
sym crc16 0x08000C00 0x40
```

```expected
EXC_RETURN 0xFFFFFFFD: thread mode, PSP, basic frame
R0   = 0x00000000
R1   = 0x20000400
R2   = 0x0000000A
R3   = 0x00000003
R12  = 0x00000000
LR   = 0x08000A3D
PC   = 0x08000B52
xPSR = 0x61000000
fault at parseFrame+0x52
LR points into main+0x3C
SP before exception: 0x20001F40
```

```stdin
exc_return 0xFFFFFFF1
msp 0x20007F60
psp 0x20001000
mem 0x20007F60 0x40021000 0x00000001 0x00000002 0x00000003 0x0000000C 0x08000301 0x0800041A 0x21000216
sym SysTick_Handler 0x08000300 0x20
sym USART2_IRQHandler 0x08000400 0x60
```

```expected
EXC_RETURN 0xFFFFFFF1: handler mode, MSP, basic frame
R0   = 0x40021000
R1   = 0x00000001
R2   = 0x00000002
R3   = 0x00000003
R12  = 0x0000000C
LR   = 0x08000301
PC   = 0x0800041A
xPSR = 0x21000216
fault at USART2_IRQHandler+0x1A
LR points into SysTick_Handler+0x0
faulting context: exception 22 (IRQ 6)
SP before exception: 0x20007F84
```

```stdin
exc_return 0xFFFFFFED
msp 0x20007F00
psp 0x20002000
mem 0x20002000 0x11111111 0x22222222 0x33333333 0x44444444 0x55555555 0x0800010B
mem 0x20002018 0xDEADBEEE 0x01000000
sym worker 0x08000100 0x40
```

```expected hidden
EXC_RETURN 0xFFFFFFED: thread mode, PSP, extended frame
R0   = 0x11111111
R1   = 0x22222222
R2   = 0x33333333
R3   = 0x44444444
R12  = 0x55555555
LR   = 0x0800010B
PC   = 0xDEADBEEE
xPSR = 0x01000000
fault at ?? (PC outside all functions: corrupted return address or function pointer?)
LR points into worker+0xA
SP before exception: 0x20002068
```

```stdin
exc_return 0x0800ABCD
```

```expected hidden
invalid EXC_RETURN 0x0800ABCD
```

```stdin
exc_return 0xFFFFFFF9
msp 0x20007FE0
psp 0x0
mem 0x20007FE0 0x1 0x2 0x3
sym main 0x08000000 0x100
```

```expected hidden
EXC_RETURN 0xFFFFFFF9: thread mode, MSP, basic frame
frame at 0x20007FE0 is not in the dump
```
:::

The third test is a classic: the PC `0xDEADBEEE` is nowhere in the program (a stack overwrite clobbered a return
address) while the LR still points into `worker`, which is where to start looking.

:::exercise Recover a configuration journal {hard}
Configuration is stored as an append-only journal in flash, written in transactions so a multi-key update is
all-or-nothing. After a power loss, rebuild the configuration.

**Input:** the records found in flash, one per line:

- `set SEQ KEY VALUE ok|bad`: a write of `KEY = VALUE` belonging to transaction `SEQ`.
- `commit SEQ ok|bad`: the commit record of transaction `SEQ`.

`ok`/`bad` says whether the record's own CRC checks out. A record belongs to its transaction wherever it appears
in the log (garbage collection may have reordered sectors).

**Rules:** a transaction is **committed** if it has at least one `commit` record with `ok` (a `bad` commit record
is a torn write and doesn't count). A committed transaction with any `bad` `set` record is **corrupt**. Process
transactions in increasing `SEQ` order: a committed, non-corrupt one applies its `ok` sets in log order (a later
set of the same key wins).

**Output:** for each transaction number seen, in increasing order: `txn N: applied (K writes)` (`write` when
`K` is 1), `txn N: not committed, discarded`, or `txn N: corrupt record, discarded` (the not-committed message
takes precedence). Then the configuration, one `KEY = VALUE` per line sorted by key, or `config: defaults` if
empty. Finally `next seq: S` where `S` is one more than the largest `SEQ` seen in any record (even discarded
ones, so a new transaction never reuses a number).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
        // set SEQ KEY VALUE ok|bad / commit SEQ ok|bad
    }
    std::cout << "config: defaults\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Txn {
    std::vector<std::pair<std::string, std::string>> sets;
    bool corrupt = false, committed = false;
};

int main() {
    std::map<long, Txn> txns;
    std::string kind;
    long maxSeq = 0;
    while (std::cin >> kind) {
        long seq;
        std::string key, value, status;
        if (kind == "set") std::cin >> seq >> key >> value >> status;
        else std::cin >> seq >> status;   // commit
        if (seq > maxSeq) maxSeq = seq;
        Txn& t = txns[seq];
        if (status != "ok") {
            if (kind == "set") t.corrupt = true;   // a torn commit record just means "not committed"
            continue;
        }
        if (kind == "set") t.sets.push_back({key, value});
        else t.committed = true;
    }
    std::map<std::string, std::string> config;
    for (const auto& [seq, t] : txns) {
        std::cout << "txn " << seq << ": ";
        if (!t.committed) std::cout << "not committed, discarded\n";
        else if (t.corrupt) std::cout << "corrupt record, discarded\n";
        else {
            for (const auto& [k, v] : t.sets) config[k] = v;
            std::cout << "applied (" << t.sets.size() << (t.sets.size() == 1 ? " write)\n" : " writes)\n");
        }
    }
    if (config.empty()) std::cout << "config: defaults\n";
    for (const auto& [k, v] : config) std::cout << k << " = " << v << '\n';
    std::cout << "next seq: " << maxSeq + 1 << '\n';
}
```

```hint
Collect everything first into a `std::map<long, Txn>` keyed by sequence number, then make the decisions in a
second pass: you can't know whether a transaction is committed until you've seen the whole log.
```

```stdin
set 1 baud 9600 ok
set 1 parity none ok
commit 1 ok
set 2 baud 115200 ok
commit 2 ok
set 3 baud 57600 ok
set 3 parity even ok
```

```expected
txn 1: applied (2 writes)
txn 2: applied (1 write)
txn 3: not committed, discarded
baud = 115200
parity = none
next seq: 4
```

```stdin
set 1 mode auto ok
commit 1 ok
set 2 mode manual ok
set 2 gain 7 bad
commit 2 ok
set 3 gain 4 ok
commit 3 bad
```

```expected
txn 1: applied (1 write)
txn 2: corrupt record, discarded
txn 3: not committed, discarded
mode = auto
next seq: 4
```

```stdin
set 4 id 42 ok
commit 4 ok
set 2 id 17 ok
commit 2 ok
set 2 name pump ok
```

```expected hidden
txn 2: applied (2 writes)
txn 4: applied (1 write)
id = 42
name = pump
next seq: 5
```

```stdin
set 9 x 1 bad
```

```expected hidden
txn 9: not committed, discarded
config: defaults
next seq: 10
```

```stdin
commit 1 ok
set 2 a 1 ok
set 2 a 2 ok
set 2 b 3 ok
commit 2 ok
commit 2 ok
```

```expected hidden
txn 1: applied (0 writes)
txn 2: applied (3 writes)
a = 2
b = 3
next seq: 3
```
:::

Go deeper: [Fixed-block memory pools](#/learn/rt-memory-timing-and-power/fixed-block-memory-pools),
[Faults, bootloaders and updates](#/learn/rt-reliability-safety-and-production/faults-bootloaders-and-updates).
