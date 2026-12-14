---
title: "Embedded C++: Challenges"
summary: Hard problems - a linker with garbage collection and load addresses, a register map with read-only, write-1-to-clear and read-to-clear fields, a saturating fixed-point FIR decimator, and an emulator for the reset sequence from vector table to constructors.
---

These problems are the tools and models firmware engineers build to test their code on a PC. Each spec is
precise; implement it in the order it is written and test the edge cases explicitly.

## Warm-up: predict the output

:::quiz
What does this print on a typical 32-bit-`int` platform (C++20)?

```cpp
std::uint8_t a = 0x80;
std::int8_t b = static_cast<std::int8_t>(a);
std::cout << (a >> 7) << ' ' << (b >> 7) << ' ' << (~a >> 7) << '\n';
```

- [ ] `1 1 0`
- [ ] `1 -1 0`
- [x] `1 -1 -2`
- [ ] `1 255 1`

`a` promotes to the `int` 128, so `a >> 7` is 1. `b` is -128 and promotes to the `int` -128; an arithmetic
shift gives -1. `~a` is computed on the promoted `int`: `~128` is -129, and `-129 >> 7` rounds toward minus
infinity, giving -2.
:::

:::quiz
A filter multiplies Q15 values with truncation: `static_cast<std::int16_t>((std::int32_t{x} * c) >> 15)`.
The coefficient `c` is `16384` (0.5). What are the outputs for inputs `x = 1` and `x = -1`?

- [ ] `0` and `0`
- [x] `0` and `-1`
- [ ] `1` and `-1`
- [ ] `0` and `1`

`16384 >> 15` is 0, but `-16384 >> 15` is -1: an arithmetic right shift is floor division, so truncation
always rounds toward minus infinity. That asymmetry is the bias that rounding (`+ (1 << 14)` before the
shift) removes.
:::

## Problems

:::exercise Linker with garbage collection {hard}
Implement the core of a linker for a microcontroller image: section garbage collection (as with
`--gc-sections`) followed by placement into memory regions with separate load addresses.

**Input** (numbers are hex with `0x`, except where noted):

- `region NAME ORIGIN LENGTH`: a memory region.
- `section NAME SIZE ALIGN VMAREGION [LOADREGION] [keep]`: an input section of `SIZE` bytes; `ALIGN` is a
  power of two in decimal. It runs at an address in `VMAREGION`; if `LOADREGION` is given, its initial
  contents are stored in `LOADREGION` (like `.data`). `keep` marks a root for garbage collection (like
  `KEEP(...)`, used for the vector table).
- `ref FROM TO`: section `FROM` references section `TO`.
- `entry NAME`: another garbage-collection root (the entry point). There may be several.

**Garbage collection:** a section is kept if it is a root (`keep` or `entry`) or is reachable from a root
through `ref` edges. Every other section is discarded: print `discarded NAME (SIZE bytes)` with `SIZE` in
decimal, in input order.

**Placement**, for the kept sections in input order: each region has a location counter starting at its
origin. The section's run address is `VMA = align_up(counter[VMAREGION], ALIGN)` and that counter becomes
`VMA + SIZE`. With a load region, `LMA = align_up(counter[LOADREGION], ALIGN)` and that counter becomes
`LMA + SIZE`; without one, `LMA = VMA` and no other region is touched. Print
`NAME VMA 0xXXXXXXXX LMA 0xXXXXXXXX SIZE 0xXXXX` (8 hex digits for addresses, 4 for sizes, uppercase).

**Summary:** for each region in input order, with `used = counter - origin`:
`NAME used USED of LENGTH bytes` (decimal), and then `error: region NAME overflowed by N bytes` for each
region where `used > LENGTH`, in region order. If no region overflowed, print `link OK`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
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

struct Region {
    std::string name;
    std::uint64_t origin, length, counter;
};

struct Section {
    std::string name, vmaRegion, loadRegion;
    std::uint64_t size, align;
    bool root = false, kept = false;
    std::vector<std::string> refs;
};

std::uint64_t hex(const std::string& s) { return std::stoull(s, nullptr, 16); }

int main() {
    std::vector<Region> regions;
    std::vector<Section> sections;
    std::map<std::string, std::size_t> index;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "region") {
            Region r;
            std::string o, l;
            in >> r.name >> o >> l;
            r.origin = hex(o);
            r.length = hex(l);
            r.counter = r.origin;
            regions.push_back(r);
        } else if (kind == "section") {
            Section s;
            std::string size;
            in >> s.name >> size >> s.align >> s.vmaRegion;
            s.size = hex(size);
            for (std::string w; in >> w;) {
                if (w == "keep") s.root = true;
                else s.loadRegion = w;
            }
            index[s.name] = sections.size();
            sections.push_back(s);
        } else if (kind == "ref") {
            std::string from, to;
            in >> from >> to;
            sections[index.at(from)].refs.push_back(to);
        } else if (kind == "entry") {
            std::string name;
            in >> name;
            sections[index.at(name)].root = true;
        }
    }
    // Mark phase: depth-first from every root.
    std::vector<std::size_t> stack;
    for (std::size_t i = 0; i < sections.size(); ++i)
        if (sections[i].root) { sections[i].kept = true; stack.push_back(i); }
    while (!stack.empty()) {
        std::size_t i = stack.back();
        stack.pop_back();
        for (const std::string& to : sections[i].refs) {
            std::size_t j = index.at(to);
            if (!sections[j].kept) { sections[j].kept = true; stack.push_back(j); }
        }
    }
    for (const Section& s : sections)
        if (!s.kept) std::cout << "discarded " << s.name << " (" << s.size << " bytes)\n";

    auto region = [&](const std::string& name) -> Region& {
        for (Region& r : regions)
            if (r.name == name) return r;
        return regions.front();
    };
    auto align_up = [](std::uint64_t v, std::uint64_t a) { return (v + a - 1) & ~(a - 1); };
    for (const Section& s : sections) {
        if (!s.kept) continue;
        Region& vr = region(s.vmaRegion);
        std::uint64_t vma = align_up(vr.counter, s.align);
        vr.counter = vma + s.size;
        std::uint64_t lma = vma;
        if (!s.loadRegion.empty()) {
            Region& lr = region(s.loadRegion);
            lma = align_up(lr.counter, s.align);
            lr.counter = lma + s.size;
        }
        std::printf("%s VMA 0x%08llX LMA 0x%08llX SIZE 0x%04llX\n", s.name.c_str(), static_cast<unsigned long long>(vma),
                    static_cast<unsigned long long>(lma), static_cast<unsigned long long>(s.size));
    }
    std::fflush(stdout);
    bool ok = true;
    for (const Region& r : regions) std::cout << r.name << " used " << r.counter - r.origin << " of " << r.length << " bytes\n";
    for (const Region& r : regions)
        if (r.counter - r.origin > r.length) {
            std::cout << "error: region " << r.name << " overflowed by " << r.counter - r.origin - r.length << " bytes\n";
            ok = false;
        }
    if (ok) std::cout << "link OK\n";
}
```

```hint
Do it in two phases. Mark: start from every root and follow `ref` edges (a stack or a queue works; it's a
graph search). Place: walk the kept sections in input order with one location counter per region.
```

```hint
Remember that `.data` advances **two** counters: its run address in RAM and its load address in flash.
```

```stdin
region FLASH 0x08000000 0x4000
region RAM 0x20000000 0x1000
section .isr_vector 0x188 4 FLASH keep
section .text.reset 0x40 2 FLASH
section .text.main 0x1F2 2 FLASH
section .text.unused 0x300 2 FLASH
section .rodata.str 0x2D 1 FLASH
section .data.cfg 0x14 4 RAM FLASH
section .bss.buf 0x200 4 RAM
section .stack 0x400 8 RAM keep
ref .isr_vector .text.reset
ref .text.reset .text.main
ref .text.main .rodata.str
ref .text.main .data.cfg
ref .text.main .bss.buf
```

```expected
discarded .text.unused (768 bytes)
.isr_vector VMA 0x08000000 LMA 0x08000000 SIZE 0x0188
.text.reset VMA 0x08000188 LMA 0x08000188 SIZE 0x0040
.text.main VMA 0x080001C8 LMA 0x080001C8 SIZE 0x01F2
.rodata.str VMA 0x080003BA LMA 0x080003BA SIZE 0x002D
.data.cfg VMA 0x20000000 LMA 0x080003E8 SIZE 0x0014
.bss.buf VMA 0x20000014 LMA 0x20000014 SIZE 0x0200
.stack VMA 0x20000218 LMA 0x20000218 SIZE 0x0400
FLASH used 1020 of 16384 bytes
RAM used 1560 of 4096 bytes
link OK
```

```stdin
region FLASH 0x00000000 0x400
region RAM 0x20000000 0x100
section .vectors 0xC0 8 FLASH keep
section .text.a 0x200 4 FLASH
section .text.b 0x200 4 FLASH
section .data.big 0x90 8 RAM FLASH
section .bss 0x80 8 RAM
entry .text.a
ref .text.a .data.big
ref .text.a .bss
ref .text.b .text.a
```

```expected
discarded .text.b (512 bytes)
.vectors VMA 0x00000000 LMA 0x00000000 SIZE 0x00C0
.text.a VMA 0x000000C0 LMA 0x000000C0 SIZE 0x0200
.data.big VMA 0x20000000 LMA 0x000002C0 SIZE 0x0090
.bss VMA 0x20000090 LMA 0x20000090 SIZE 0x0080
FLASH used 848 of 1024 bytes
RAM used 272 of 256 bytes
error: region RAM overflowed by 16 bytes
```

```stdin
region FLASH 0x08000000 0x800
region CCM 0x10000000 0x100
region RAM 0x20000000 0x200
section .isr_vector 0x10 4 FLASH keep
section .text 0x101 4 FLASH
section .fastcode 0x31 4 CCM FLASH
section .data 0x0 4 RAM FLASH
section .data.x 0x7 4 RAM FLASH
section .bss.x 0x9 16 RAM
section .bss.y 0x9 16 RAM
section .dead1 0x40 4 FLASH
section .dead2 0x40 4 FLASH
ref .isr_vector .text
ref .text .fastcode
ref .fastcode .text
ref .text .data.x
ref .data.x .bss.y
ref .dead1 .dead2
ref .dead2 .dead1
entry .data
```

```expected hidden
discarded .bss.x (9 bytes)
discarded .dead1 (64 bytes)
discarded .dead2 (64 bytes)
.isr_vector VMA 0x08000000 LMA 0x08000000 SIZE 0x0010
.text VMA 0x08000010 LMA 0x08000010 SIZE 0x0101
.fastcode VMA 0x10000000 LMA 0x08000114 SIZE 0x0031
.data VMA 0x20000000 LMA 0x08000148 SIZE 0x0000
.data.x VMA 0x20000000 LMA 0x08000148 SIZE 0x0007
.bss.y VMA 0x20000010 LMA 0x20000010 SIZE 0x0009
FLASH used 335 of 2048 bytes
CCM used 49 of 256 bytes
RAM used 25 of 512 bytes
link OK
```
:::

:::exercise Register map with access types {hard}
Peripheral registers are not plain memory: some bits are read-only, some clear when you write a 1, some
clear when you read them, and some trigger an action and read back as 0. Build a register-map model that a
driver test bench can use.

**Definitions** (all numbers hex with `0x`, except bit positions and widths, which are decimal):

- `reg NAME OFFSET RESET`: a 32-bit register at `OFFSET` with reset value `RESET`.
- `field REG FIELD LSB WIDTH ACCESS`: a field of `REG`; `ACCESS` is `rw` (read/write), `ro` (read-only),
  `w1c` (write 1 to clear), `rc` (cleared by a read) or `wo` (write-only). Bits of a register that belong to
  no field are **reserved**: they read as 0 and ignore writes. Fields don't overlap.

All definitions come first. The register's value starts as `RESET` restricted to its non-reserved bits.

**Commands** (a register is named by `NAME` or by its offset in hex):

- `write REG VALUE`: for each field: `rw` takes the written bits; `ro` and `rc` ignore the write; `w1c`
  clears exactly the bits written as 1; `wo` doesn't store anything, but if the written field value is
  nonzero print `REG.FIELD <- V` (decimal) as the triggered action, in field definition order.
- `read REG`: print `NAME = 0xXXXXXXXX`: the value with `wo` fields reading as 0. **After** the read, every
  `rc` field is cleared.
- `hw REG.FIELD V`: the hardware updates a field (decimal `V`, guaranteed to fit). For `w1c` and `rc` fields
  the bits of `V` are OR-ed in (events latch); for other fields the value is replaced. (`REG` is a name.)
- `reset`: every register returns to its reset value.
- `dump`: print every register as in `read`, in increasing offset order, without the read side effects.

A `read` or `write` of an offset that matches no register prints `bus fault at 0xXXXXXXXX` (the offset,
8 uppercase hex digits). Names in output are always the register's name.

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
#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

struct Field {
    std::string name, access;
    unsigned lsb, width;
    std::uint32_t mask() const { return (width >= 32 ? 0xFFFFFFFFu : ((1u << width) - 1u)) << lsb; }
};

struct Reg {
    std::string name;
    std::uint32_t offset, reset, value = 0;
    std::vector<Field> fields;
    std::uint32_t used() const {
        std::uint32_t m = 0;
        for (const Field& f : fields) m |= f.mask();
        return m;
    }
    std::uint32_t visible() const {
        std::uint32_t v = value;
        for (const Field& f : fields)
            if (f.access == "wo") v &= ~f.mask();
        return v;
    }
};

std::vector<Reg> regs;

Reg* find(const std::string& key) {
    for (Reg& r : regs)
        if (r.name == key) return &r;
    if (key.size() > 2 && key[0] == '0' && (key[1] == 'x' || key[1] == 'X')) {
        std::uint32_t off = static_cast<std::uint32_t>(std::stoul(key, nullptr, 16));
        for (Reg& r : regs)
            if (r.offset == off) return &r;
        std::printf("bus fault at 0x%08X\n", static_cast<unsigned>(off));
        std::fflush(stdout);
    }
    return nullptr;
}

void print(const Reg& r) {
    std::printf("%s = 0x%08X\n", r.name.c_str(), static_cast<unsigned>(r.visible()));
    std::fflush(stdout);
}

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "reg") {
            Reg r;
            std::string off, rst;
            std::cin >> r.name >> off >> rst;
            r.offset = static_cast<std::uint32_t>(std::stoul(off, nullptr, 16));
            r.reset = static_cast<std::uint32_t>(std::stoul(rst, nullptr, 16));
            regs.push_back(r);
        } else if (cmd == "field") {
            std::string reg;
            Field f;
            std::cin >> reg >> f.name >> f.lsb >> f.width >> f.access;
            for (Reg& r : regs)
                if (r.name == reg) {
                    r.fields.push_back(f);
                    r.value = r.reset & r.used();
                }
        } else if (cmd == "write") {
            std::string key, val;
            std::cin >> key >> val;
            std::uint32_t v = static_cast<std::uint32_t>(std::stoul(val, nullptr, 16));
            Reg* r = find(key);
            if (!r) continue;
            for (const Field& f : r->fields) {
                std::uint32_t m = f.mask();
                if (f.access == "rw") r->value = (r->value & ~m) | (v & m);
                else if (f.access == "w1c") r->value &= ~(v & m);
                else if (f.access == "wo" && (v & m) != 0) std::cout << r->name << '.' << f.name << " <- " << ((v & m) >> f.lsb) << '\n';
            }
        } else if (cmd == "read") {
            std::string key;
            std::cin >> key;
            Reg* r = find(key);
            if (!r) continue;
            print(*r);
            for (const Field& f : r->fields)
                if (f.access == "rc") r->value &= ~f.mask();
        } else if (cmd == "hw") {
            std::string target;
            std::uint32_t v;
            std::cin >> target >> v;
            auto dot = target.find('.');
            std::string regName = target.substr(0, dot), fieldName = target.substr(dot + 1);
            for (Reg& r : regs)
                if (r.name == regName)
                    for (const Field& f : r.fields)
                        if (f.name == fieldName) {
                            std::uint32_t bits = (v << f.lsb) & f.mask();
                            if (f.access == "w1c" || f.access == "rc") r.value |= bits;
                            else r.value = (r.value & ~f.mask()) | bits;
                        }
        } else if (cmd == "reset") {
            for (Reg& r : regs) r.value = r.reset & r.used();
        } else if (cmd == "dump") {
            std::vector<const Reg*> order;
            for (const Reg& r : regs) order.push_back(&r);
            std::sort(order.begin(), order.end(), [](const Reg* a, const Reg* b) { return a->offset < b->offset; });
            for (const Reg* r : order) print(*r);
        }
    }
}
```

```hint
Store each register's value with all fields in it (including write-only fields, which you simply never
set). Compute what a read returns by masking: reserved bits are never stored, and `wo` bits are masked out
when reading.
```

```hint
Order matters in `read`: print the value first, then clear the `rc` fields.
```

```stdin
reg CR 0x00 0x00000000
reg SR 0x04 0x000000C0
reg DR 0x08 0x00000000
field CR EN 0 1 rw
field CR MODE 4 2 rw
field CR START 8 1 wo
field SR TXE 7 1 ro
field SR TC 6 1 w1c
field SR RXNE 5 1 rc
field SR ORE 3 1 w1c
field DR DATA 0 8 rw
write CR 0xFFFFFFFF
read CR
dump
hw SR.RXNE 1
hw SR.ORE 1
read SR
read SR
write SR 0x000000FF
read 0x04
write 0x0C 1
hw SR.TXE 0
dump
reset
dump
```

```expected
CR.START <- 1
CR = 0x00000031
CR = 0x00000031
SR = 0x000000C0
DR = 0x00000000
SR = 0x000000E8
SR = 0x000000C8
SR = 0x00000080
bus fault at 0x0000000C
CR = 0x00000031
SR = 0x00000000
DR = 0x00000000
CR = 0x00000000
SR = 0x000000C0
DR = 0x00000000
```

```stdin
reg ISR 0x10 0xFFFFFFFF
reg CMD 0x14 0x00000000
field ISR FLAGS 0 4 w1c
field ISR LEVEL 8 4 ro
field ISR COUNT 16 8 rc
field CMD OP 0 3 wo
field CMD ARG 4 4 wo
read ISR
write ISR 0x00000005
read ISR
read ISR
hw ISR.COUNT 3
hw ISR.COUNT 4
hw ISR.LEVEL 9
read ISR
write CMD 0x00000035
write CMD 0x00000000
write CMD 0x00000040
read CMD
read 0x18
```

```expected
ISR = 0x00FF0F0F
ISR = 0x00000F0A
ISR = 0x00000F0A
ISR = 0x0007090A
CMD.OP <- 5
CMD.ARG <- 3
CMD.ARG <- 4
CMD = 0x00000000
bus fault at 0x00000018
```

```stdin
reg A 0x100 0x12345678
reg B 0x00 0xFFFFFFFF
field A ALL 0 32 rw
field B HI 16 16 rc
field B LO 0 16 w1c
dump
write A 0xCAFEF00D
read 0x100
read B
read B
hw B.LO 65535
write 0x00 0x0000FF00
read B
hw A.ALL 1
reset
hw B.HI 1
dump
read 0x200
```

```expected hidden
B = 0xFFFFFFFF
A = 0x12345678
A = 0xCAFEF00D
B = 0xFFFFFFFF
B = 0x0000FFFF
B = 0x000000FF
B = 0xFFFFFFFF
A = 0x12345678
bus fault at 0x00000200
```
:::

:::exercise Fixed-point FIR decimator {hard}
Implement a Q15 FIR filter with a circular delay line, an optional decimation factor and saturation, as a
DSP library on a Cortex-M4 would.

**Input:** the first line is `fir N M` with `N` taps (1 to 64) and decimation factor `M` (1 or more).
The second line has `N` coefficients `h[0] ... h[N-1]` (raw Q15). Then commands:

- `x V1 V2 ...`: input samples (raw Q15, any number on the line);
- `flush`: clear the delay line (all past samples become 0) and restart the decimation phase.

**Filter:** for every input sample `x[n]` (counting from 0 after the start or the last `flush`), the
accumulator is `acc = sum over k of h[k] * x[n - k]` in 64-bit arithmetic, where samples before the start
(or before the last flush) are 0. The output is `y = (acc + 16384) >> 15` (arithmetic shift), saturated to
`[-32768, 32767]`. Only every `M`-th output is produced: those with `n % M == M - 1`.

**Output:** for each produced output, `y[K] = Y` followed by ` (saturated)` if it was clamped, where `K`
counts produced outputs from 0 since the start (it does not restart on `flush`). At the end print
`OUTPUTS saturated S`, the number of outputs and how many were saturated.

Use a fixed-capacity circular buffer for the delay line (no shifting the whole array on every sample).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    int n, m;
    std::cin >> word >> n >> m;
    std::cout << "0 saturated 0\n";
}
```

```cpp solution
#include <array>
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>

class FirQ15 {
public:
    FirQ15(const std::array<std::int16_t, 64>& h, std::size_t taps) : h_(h), taps_(taps) {}
    void flush() {
        delay_.fill(0);
        head_ = 0;
    }
    // Push one sample, return the rounded, saturated output and whether it saturated.
    std::int32_t push(std::int16_t x, bool& saturated) {
        head_ = (head_ + 1) % taps_;
        delay_[head_] = x;   // delay_[head_] is x[n], delay_[head_ - k] is x[n - k]
        std::int64_t acc = 0;
        std::size_t idx = head_;
        for (std::size_t k = 0; k < taps_; ++k) {
            acc += std::int64_t{h_[k]} * delay_[idx];
            idx = idx == 0 ? taps_ - 1 : idx - 1;
        }
        std::int64_t y = (acc + 16384) >> 15;
        saturated = y > 32767 || y < -32768;
        if (y > 32767) y = 32767;
        if (y < -32768) y = -32768;
        return static_cast<std::int32_t>(y);
    }

private:
    std::array<std::int16_t, 64> h_;
    std::array<std::int16_t, 64> delay_{};
    std::size_t taps_;
    std::size_t head_ = 0;
};

int main() {
    std::string word, line;
    std::size_t n, m;
    std::cin >> word >> n >> m;
    std::array<std::int16_t, 64> h{};
    for (std::size_t i = 0; i < n; ++i) std::cin >> h[i];
    FirQ15 fir(h, n);
    long phase = 0, produced = 0, saturatedCount = 0;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "flush") {
            fir.flush();
            phase = 0;
            continue;
        }
        for (std::int16_t x; in >> x;) {
            bool sat = false;
            std::int32_t y = fir.push(x, sat);
            if (phase % static_cast<long>(m) == static_cast<long>(m) - 1) {
                std::cout << "y[" << produced << "] = " << y << (sat ? " (saturated)" : "") << '\n';
                ++produced;
                if (sat) ++saturatedCount;
            }
            ++phase;
        }
    }
    std::cout << produced << " saturated " << saturatedCount << '\n';
}
```

```hint
Keep a write index into the delay line. To read `x[n - k]`, step backwards from the newest sample,
wrapping from index 0 to `N - 1`.
```

```hint
Decimation does not skip the filter work for dropped samples on input: every sample still enters the delay
line. (Real decimators skip *computing* the dropped outputs; the result is the same.)
```

```stdin
fir 4 1
8192 8192 8192 8192
x 32767 32767 32767 32767 32767 0 0 0 0
```

```expected
y[0] = 8192
y[1] = 16384
y[2] = 24575
y[3] = 32767
y[4] = 32767
y[5] = 24575
y[6] = 16384
y[7] = 8192
y[8] = 0
9 saturated 0
```

```stdin
fir 3 2
16384 32767 16384
x 32767 32767 32767 -32768 -32768 -32768
flush
x 100 -100 100 -100
```

```expected
y[0] = 32767 (saturated)
y[1] = 32766
y[2] = -32768 (saturated)
y[3] = 50
y[4] = 0
5 saturated 2
```

```stdin
fir 5 1
-3 7 -11 7 -3
x 1 -1 1 -1 1 -1 32767 -32768 32767
flush
x 5
x 6
```

```expected
y[0] = 0
y[1] = 0
y[2] = 0
y[3] = 0
y[4] = 0
y[5] = 0
y[6] = -3
y[7] = 10
y[8] = -21
y[9] = 0
y[10] = 0
11 saturated 0
```

```stdin
fir 2 3
32767 32767
x 32767 32767 32767 32767 32767 32767 -32768 -32768 -32768
flush
x 1 1
flush
x 1 1 1
```

```expected hidden
y[0] = 32767 (saturated)
y[1] = 32767 (saturated)
y[2] = -32768 (saturated)
y[3] = 2
4 saturated 3
```
:::

:::exercise Reset sequence emulator {hard}
Emulate what a Cortex-M does from power-on to `main`: read the vector table, run the reset handler's
copy and zero loops using the linker symbols, then call the C++ static constructors listed in
`.init_array`. Memory is word-addressed (all addresses and accesses are 4-byte aligned).

**Input** (hex values with `0x`):

- `flash BASE` followed on the same and following lines by 32-bit words, until a line `end`. Word `i` is
  at address `BASE + 4i`. The vector table is at `BASE`.
- `ram BASE SIZE`: RAM of `SIZE` bytes. Every RAM word initially holds `0xA5A5A5A5` (garbage).
- `symbol NAME ADDR` for `_sidata`, `_sdata`, `_edata`, `_sbss`, `_ebss`, `__init_array_start`,
  `__init_array_end`.
- `ctor ADDR OP...`: the code of a constructor at `ADDR` (an address with the Thumb bit **clear**). Each
  `OP` is `store:ADDR:VALUE` (write a word) or `add:ADDR:VALUE` (add to a word, modulo 2^32).

**Sequence,** printing as you go:

1. `SP = 0xXXXXXXXX` from vector word 0, then from word 1: if bit 0 is clear, print
   `HardFault: reset vector 0xXXXXXXXX is not Thumb` and stop; else print `Reset_Handler at 0xXXXXXXXX`
   (bit 0 cleared).
2. Copy `.data`: for each word address `a` from `_sdata` up to (not including) `_edata`, read the flash word
   at `_sidata + (a - _sdata)` and write it to RAM at `a`. Print `.data: copied N words`.
3. Zero `.bss` from `_sbss` to `_ebss`. Print `.bss: zeroed N words`.
4. For each word in flash from `__init_array_start` to `__init_array_end` (in order): the entry `E` must have
   bit 0 set and a `ctor` defined at `E & ~1`; otherwise print `HardFault: bad constructor 0xE` and stop.
   Print `ctor 0xXXXXXXXX` (the cleared address) and run its ops in order.
5. Print `main` and then the RAM contents: one line per RAM word, `0xADDR: 0xVALUE`.

**Faults** (print the line and stop): reading flash outside the image prints
`BusFault: read 0xXXXXXXXX`; writing outside RAM (including by a constructor) prints
`BusFault: write 0xXXXXXXXX`. All numbers are printed as `0x` plus 8 uppercase hex digits.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <map>
#include <optional>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

using u32 = std::uint32_t;

struct Op {
    bool add;
    u32 addr, value;
};

u32 hex(const std::string& s) { return static_cast<u32>(std::stoul(s, nullptr, 16)); }

void say(const char* fmt, u32 v) {
    std::printf(fmt, static_cast<unsigned>(v));
    std::printf("\n");
}

struct Machine {
    u32 flashBase = 0, ramBase = 0, ramSize = 0;
    std::vector<u32> flash, ram;
    std::map<std::string, u32> sym;
    std::map<u32, std::vector<Op>> ctors;

    std::optional<u32> readFlash(u32 a) const {
        if (a < flashBase || (a - flashBase) / 4 >= flash.size()) return std::nullopt;
        return flash[(a - flashBase) / 4];
    }
    bool inRam(u32 a) const { return a >= ramBase && a - ramBase < ramSize; }

    bool run() {
        auto sp = readFlash(flashBase), reset = readFlash(flashBase + 4);
        if (!sp) { say("BusFault: read 0x%08X", flashBase); return false; }
        say("SP = 0x%08X", *sp);
        if (!reset) { say("BusFault: read 0x%08X", flashBase + 4); return false; }
        if ((*reset & 1u) == 0) { say("HardFault: reset vector 0x%08X is not Thumb", *reset); return false; }
        say("Reset_Handler at 0x%08X", *reset & ~1u);

        u32 n = 0;
        for (u32 a = sym["_sdata"]; a < sym["_edata"]; a += 4, ++n) {
            u32 src = sym["_sidata"] + (a - sym["_sdata"]);
            auto w = readFlash(src);
            if (!w) { say("BusFault: read 0x%08X", src); return false; }
            if (!inRam(a)) { say("BusFault: write 0x%08X", a); return false; }
            ram[(a - ramBase) / 4] = *w;
        }
        std::printf(".data: copied %u words\n", static_cast<unsigned>(n));
        n = 0;
        for (u32 a = sym["_sbss"]; a < sym["_ebss"]; a += 4, ++n) {
            if (!inRam(a)) { say("BusFault: write 0x%08X", a); return false; }
            ram[(a - ramBase) / 4] = 0;
        }
        std::printf(".bss: zeroed %u words\n", static_cast<unsigned>(n));

        for (u32 a = sym["__init_array_start"]; a < sym["__init_array_end"]; a += 4) {
            auto e = readFlash(a);
            if (!e) { say("BusFault: read 0x%08X", a); return false; }
            auto it = ctors.find(*e & ~1u);
            if ((*e & 1u) == 0 || it == ctors.end()) { say("HardFault: bad constructor 0x%08X", *e); return false; }
            say("ctor 0x%08X", it->first);
            for (const Op& op : it->second) {
                if (!inRam(op.addr)) { say("BusFault: write 0x%08X", op.addr); return false; }
                u32& word = ram[(op.addr - ramBase) / 4];
                word = op.add ? word + op.value : op.value;
            }
        }
        std::printf("main\n");
        for (std::size_t i = 0; i < ram.size(); ++i)
            std::printf("0x%08X: 0x%08X\n", static_cast<unsigned>(ramBase + 4 * i), static_cast<unsigned>(ram[i]));
        return true;
    }
};

int main() {
    Machine m;
    std::string line;
    bool inFlash = false;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string w;
        if (inFlash) {
            while (in >> w) {
                if (w == "end") { inFlash = false; break; }
                m.flash.push_back(hex(w));
            }
            continue;
        }
        if (!(in >> w)) continue;
        if (w == "flash") {
            std::string base;
            in >> base;
            m.flashBase = hex(base);
            inFlash = true;
            while (in >> w) {
                if (w == "end") { inFlash = false; break; }
                m.flash.push_back(hex(w));
            }
        } else if (w == "ram") {
            std::string base, size;
            in >> base >> size;
            m.ramBase = hex(base);
            m.ramSize = hex(size);
            m.ram.assign(m.ramSize / 4, 0xA5A5A5A5u);
        } else if (w == "symbol") {
            std::string name, addr;
            in >> name >> addr;
            m.sym[name] = hex(addr);
        } else if (w == "ctor") {
            std::string addr;
            in >> addr;
            std::vector<Op>& ops = m.ctors[hex(addr)];
            for (std::string op; in >> op;) {
                auto c1 = op.find(':'), c2 = op.find(':', c1 + 1);
                ops.push_back({op.substr(0, c1) == "add", hex(op.substr(c1 + 1, c2 - c1 - 1)), hex(op.substr(c2 + 1))});
            }
        }
    }
    m.run();
}
```

```hint
Write two helpers first: `readFlash(addr)` that returns "no value" outside the image, and `inRam(addr)`.
Every fault in the spec is one of those two checks failing.
```

```hint
The `flash` block can span several lines and ends at the token `end`; parse it before anything else.
```

```stdin
flash 0x08000000
0x20000020 0x08000041 0x08000051 0x08000051
0x00000001 0x00000002 0x0000002A
0x08000081 0x08000091
end
ram 0x20000000 0x20
symbol _sidata 0x08000010
symbol _sdata 0x20000000
symbol _edata 0x2000000C
symbol _sbss 0x2000000C
symbol _ebss 0x20000018
symbol __init_array_start 0x0800001C
symbol __init_array_end 0x08000024
ctor 0x08000080 add:0x20000000:0x10 store:0x2000000C:0x7
ctor 0x08000090 add:0x2000000C:1
```

```expected
SP = 0x20000020
Reset_Handler at 0x08000040
.data: copied 3 words
.bss: zeroed 3 words
ctor 0x08000080
ctor 0x08000090
main
0x20000000: 0x00000011
0x20000004: 0x00000002
0x20000008: 0x0000002A
0x2000000C: 0x00000008
0x20000010: 0x00000000
0x20000014: 0x00000000
0x20000018: 0xA5A5A5A5
0x2000001C: 0xA5A5A5A5
```

```stdin
flash 0x00000000 0x20001000 0x00000100 end
ram 0x20000000 0x10
symbol _sidata 0x00000008
symbol _sdata 0x20000000
symbol _edata 0x20000000
symbol _sbss 0x20000000
symbol _ebss 0x20000000
symbol __init_array_start 0x00000008
symbol __init_array_end 0x00000008
```

```expected
SP = 0x20001000
HardFault: reset vector 0x00000100 is not Thumb
```

```stdin
flash 0x00000000 0x20000010 0x00000101 0x11111111 end
ram 0x20000000 0x10
symbol _sidata 0x00000008
symbol _sdata 0x20000000
symbol _edata 0x20000008
symbol _sbss 0x20000008
symbol _ebss 0x20000010
symbol __init_array_start 0x00000000
symbol __init_array_end 0x00000000
```

```expected
SP = 0x20000010
Reset_Handler at 0x00000100
BusFault: read 0x0000000C
```

```stdin
flash 0x08000000
0x20000010 0x08000009 0x08000101 0x08000200
end
ram 0x20000000 0x10
symbol _sidata 0x08000010
symbol _sdata 0x20000000
symbol _edata 0x20000000
symbol _sbss 0x20000000
symbol _ebss 0x2000000C
symbol __init_array_start 0x08000008
symbol __init_array_end 0x08000010
ctor 0x08000100 store:0x20000004:0xBEEF store:0x2000000C:0x1 add:0x20000004:0x1
ctor 0x08000200 store:0x20000000:1
```

```expected hidden
SP = 0x20000010
Reset_Handler at 0x08000008
.data: copied 0 words
.bss: zeroed 3 words
ctor 0x08000100
HardFault: bad constructor 0x08000200
```

```stdin
flash 0x08000000
0x20000010 0x08000009 0x08000101 0x08000101 0x08000141
end
ram 0x20000000 0x10
symbol _sidata 0x08000014
symbol _sdata 0x20000000
symbol _edata 0x20000000
symbol _sbss 0x20000000
symbol _ebss 0x20000008
symbol __init_array_start 0x08000008
symbol __init_array_end 0x08000014
ctor 0x08000100 add:0x2000000C:0x5
ctor 0x08000140 store:0x20000010:0x1
```

```expected hidden
SP = 0x20000010
Reset_Handler at 0x08000008
.data: copied 0 words
.bss: zeroed 2 words
ctor 0x08000100
ctor 0x08000100
ctor 0x08000140
BusFault: write 0x20000010
```
:::
