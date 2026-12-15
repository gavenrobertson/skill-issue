---
title: "Memory and the Language: Challenges"
summary: Hard problems - a lost-update simulator for main-loop and ISR read-modify-writes, a linker that resolves static, weak and extern "C" symbols into a vector table, a first-fit heap that shows fragmentation, and a worst-case stack usage analyzer with nested interrupts.
---

Each of these problems turns one of this week's interview answers into a tool you can run: why `x |= 4`
races with an interrupt, why your ISR never fires when it's written in C++, why firmware avoids the heap,
and how you prove the stack is big enough. Read each spec twice, write down the edge cases, then code.

## Warm-up: predict the output

:::quiz
On a 64-bit host, what is `sizeof(Outer)`?

```cpp
struct Inner { char c; short s; };
struct Outer {
    char a;
    Inner in;
    char b;
    double d;
};
```

- [ ] 13
- [x] 16
- [ ] 20
- [ ] 24

`Inner` is 4 bytes with alignment 2 (`c` at 0, `s` at 2). In `Outer`: `a` at 0, `in` at 2 (one byte of
padding), `b` at 6, `d` at 8 (one byte of padding), total 16, already a multiple of 8.
:::

:::quiz
What does this print on a 64-bit host?

```cpp
int a[2][3] = {{1, 2, 3}, {4, 5, 6}};
int* p = &a[0][0];
int (*q)[3] = a;
std::cout << *(p + 4) << ' ' << *(*(q + 1) + 2) << ' ' << sizeof(*q) << '\n';
```

- [ ] `5 3 8`
- [x] `5 6 12`
- [ ] `4 6 12`
- [ ] `5 6 8`

`p` walks the elements row by row, so `p + 4` is `a[1][1]` (5). `q` points to whole rows: `q + 1` is row 1,
and `*(q + 1) + 2` is `&a[1][2]` (6). `*q` is a row, an array of 3 `int`s: 12 bytes.
:::

## Problems

:::exercise Lost update simulator {hard}
Show exactly which interrupt timings corrupt shared variables when the main loop does read-modify-write
operations without a critical section.

**Input:** `var NAME VALUE` lines declare 32-bit unsigned variables. Then a line `main` followed by the main
loop's statements, then a line `isr` followed by the interrupt handler's statements, to the end of input.
Statements are `V = N`, `V += N`, `V -= N`, `V |= N`, `V &= N` or `V ^= N` (with decimal `N`); the main
part may also contain `cs_begin` and `cs_end` lines (properly paired, not nested). Arithmetic wraps modulo
2^32.

**Machine model.** In the main loop, `V = N` is one instruction (a store). `V op= N` is three: load `V`
into a register, compute, store the register to `V`. The ISR runs to completion whenever it fires, using
the current values of the variables. Number the gaps between main-loop instructions as **positions** `0`
to `M` (`M` = number of instructions): position `p` means "the interrupt fires after `p` instructions".
The ISR fires exactly once.

- A position is **blocked** if it is strictly between a `cs_begin` and its `cs_end` (count only
  instructions: if `cs_begin` comes after `b` instructions and `cs_end` after `e`, positions `b + 1` to
  `e - 1` are blocked).
- A **statement boundary** is a position where a statement starts, or `M`.
- The **reference results** are the final states at the unblocked statement boundaries.

**Output:** for each position `p`, either `pos p: blocked`, or `pos p:` followed by ` NAME=VALUE` for every
variable in declaration order, plus ` RACE` if this final state is not one of the reference results. Then
`races: K`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "races: 0\n";
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Stmt {
    std::string var, op;
    std::uint32_t n;
};

struct Op {          // one main-loop instruction
    int kind;        // 0 = store constant, 1 = load, 2 = compute, 3 = store register
    std::string var, op;
    std::uint32_t n;
};

std::uint32_t apply(const std::string& op, std::uint32_t a, std::uint32_t n) {
    if (op == "+=") return a + n;
    if (op == "-=") return a - n;
    if (op == "|=") return a | n;
    if (op == "&=") return a & n;
    return a ^ n;
}

int main() {
    std::vector<std::string> names;
    std::map<std::string, std::uint32_t> init;
    std::vector<Stmt> isr;
    std::vector<Op> ops;
    std::vector<int> boundaries;
    std::set<int> blocked;
    std::string line, section;
    int csBegin = -1;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string a;
        if (!(in >> a)) continue;
        if (a == "var") {
            std::string name;
            std::uint32_t v;
            in >> name >> v;
            names.push_back(name);
            init[name] = v;
        } else if (a == "main" || a == "isr") {
            section = a;
        } else if (a == "cs_begin") {
            csBegin = static_cast<int>(ops.size());
        } else if (a == "cs_end") {
            for (int p = csBegin + 1; p < static_cast<int>(ops.size()); ++p) blocked.insert(p);
        } else {
            Stmt s;
            s.var = a;
            in >> s.op >> s.n;
            if (section == "isr") { isr.push_back(s); continue; }
            boundaries.push_back(static_cast<int>(ops.size()));
            if (s.op == "=") ops.push_back({0, s.var, s.op, s.n});
            else {
                ops.push_back({1, s.var, s.op, s.n});
                ops.push_back({2, s.var, s.op, s.n});
                ops.push_back({3, s.var, s.op, s.n});
            }
        }
    }
    const int m = static_cast<int>(ops.size());
    boundaries.push_back(m);

    auto runIsr = [&](std::map<std::string, std::uint32_t>& vars) {
        for (const Stmt& s : isr) vars[s.var] = s.op == "=" ? s.n : apply(s.op, vars[s.var], s.n);
    };
    auto simulate = [&](int pos) {
        std::map<std::string, std::uint32_t> vars = init;
        std::uint32_t reg = 0;
        for (int i = 0; i <= m; ++i) {
            if (i == pos) runIsr(vars);
            if (i == m) break;
            const Op& o = ops[i];
            if (o.kind == 0) vars[o.var] = o.n;
            else if (o.kind == 1) reg = vars[o.var];
            else if (o.kind == 2) reg = apply(o.op, reg, o.n);
            else vars[o.var] = reg;
        }
        return vars;
    };

    std::set<std::map<std::string, std::uint32_t>> reference;
    for (int b : boundaries)
        if (!blocked.count(b)) reference.insert(simulate(b));
    int races = 0;
    for (int p = 0; p <= m; ++p) {
        std::cout << "pos " << p << ':';
        if (blocked.count(p)) { std::cout << " blocked\n"; continue; }
        const auto vars = simulate(p);
        for (const std::string& n : names) std::cout << ' ' << n << '=' << vars.at(n);
        if (!reference.count(vars)) { std::cout << " RACE"; ++races; }
        std::cout << '\n';
    }
    std::cout << "races: " << races << '\n';
}
```

```hint
Compile the main loop into a flat list of micro-instructions first (`store`, or `load` / `compute` /
`store`). Then simulating "interrupt at position p" is one loop over that list with the ISR inserted before
instruction `p`.
```

```hint
Simulate every position from scratch; there are only `M + 1` of them. Compare whole states (all variables),
for example as a `std::map` in a `std::set`.
```

```stdin
var x 0
main
x |= 4
isr
x |= 1
```

```expected
pos 0: x=5
pos 1: x=4 RACE
pos 2: x=4 RACE
pos 3: x=5
races: 2
```

```stdin
var flags 0
var count 10
main
cs_begin
flags |= 4
cs_end
count += 1
isr
flags |= 1
count = 0
```

```expected
pos 0: flags=5 count=1
pos 1: blocked
pos 2: blocked
pos 3: flags=5 count=1
pos 4: flags=5 count=11 RACE
pos 5: flags=5 count=11 RACE
pos 6: flags=5 count=0
races: 2
```

```stdin
var a 4294967295
var b 7
var c 0
main
a += 1
b ^= 6
c = 3
isr
a -= 1
b |= 8
c += 1
```

```expected hidden
pos 0: a=4294967295 b=9 c=3
pos 1: a=0 b=9 c=3 RACE
pos 2: a=0 b=9 c=3 RACE
pos 3: a=4294967295 b=9 c=3
pos 4: a=4294967295 b=1 c=3 RACE
pos 5: a=4294967295 b=1 c=3 RACE
pos 6: a=4294967295 b=9 c=3
pos 7: a=4294967295 b=9 c=4
races: 4
```
:::

:::exercise Vector table linker {hard}
Resolve symbols across translation units the way a linker does for a microcontroller image, including
`static` (internal linkage), weak default handlers, and the classic bug of an interrupt handler written in
C++ without `extern "C"`.

**Input:** lines grouped by translation unit:

- `tu NAME` starts a translation unit.
- `def SYM [weak] [static] [cpp]`: defines function `SYM`; the flags may appear in any order. `cpp` means it
  is a C++ function **without** `extern "C"`, so its linker name is mangled: `_Z`, the length of `SYM` in
  decimal, `SYM`, then `v` (e.g. `_Z4tickv`).
- `ref SYM [cpp]`: this TU calls `SYM` (by its mangled name if `cpp`).
- `vector N SYM`: this TU's vector table puts the C symbol `SYM` in slot `N` (this is also a reference).

**Resolution.** A reference from TU `t` to linker name `L` resolves to `t`'s own `static` definition of `L`
if there is one; otherwise to the global (non-`static`) definition of `L`: a strong (non-weak) one if it
exists, otherwise the first weak one in input order. Static definitions are invisible to other TUs.

**Errors**, printed in this order:

1. For each linker name with two or more strong global definitions:
   `error: multiple definition of L in A and B` (the first two TUs in input order), ordered by where the
   second definition appears.
2. For each reference that does not resolve: `error: undefined reference to L in T`, once per
   `(T, L)` pair, in input order.

If there were errors print `link failed: K errors`. Otherwise print, for each vector slot in increasing
slot order, `slot N: L -> TU`, followed by ` (weak)` if a weak definition was chosen, and then on the next
line, if the slot got a weak definition **and** some TU has a global definition of the mangled name of
the slot's symbol, `  note: did you forget extern "C"? found MANGLED in TU`. Then print `link OK`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "link OK\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Def {
    std::string tu;
    bool weak = false, isStatic = false;
};

std::string mangle(const std::string& s) { return "_Z" + std::to_string(s.size()) + s + "v"; }

int main() {
    std::map<std::string, std::vector<Def>> defs;       // linker name -> definitions in input order
    std::vector<std::pair<std::string, std::string>> refs;   // (tu, linker name) in input order
    std::map<int, std::pair<std::string, std::string>> vectors;   // slot -> (tu, symbol)
    std::vector<std::string> multiOrder;                  // names in order of their second strong def
    std::string line, tu;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "tu") { in >> tu; continue; }
        if (kind == "vector") {
            int slot;
            std::string sym;
            in >> slot >> sym;
            vectors[slot] = {tu, sym};
            refs.push_back({tu, sym});
            continue;
        }
        std::string sym;
        in >> sym;
        Def d;
        d.tu = tu;
        bool cpp = false;
        for (std::string f; in >> f;) {
            if (f == "weak") d.weak = true;
            else if (f == "static") d.isStatic = true;
            else if (f == "cpp") cpp = true;
        }
        const std::string name = cpp ? mangle(sym) : sym;
        if (kind == "ref") { refs.push_back({tu, name}); continue; }
        int strong = 0;
        for (const Def& e : defs[name])
            if (!e.isStatic && !e.weak) ++strong;
        if (!d.isStatic && !d.weak && strong == 1) multiOrder.push_back(name);
        defs[name].push_back(d);
    }

    auto resolve = [&](const std::string& t, const std::string& name) -> const Def* {
        auto it = defs.find(name);
        if (it == defs.end()) return nullptr;
        for (const Def& d : it->second)
            if (d.isStatic && d.tu == t) return &d;
        for (const Def& d : it->second)
            if (!d.isStatic && !d.weak) return &d;
        for (const Def& d : it->second)
            if (!d.isStatic) return &d;
        return nullptr;
    };

    int errors = 0;
    for (const std::string& name : multiOrder) {
        std::vector<std::string> tus;
        for (const Def& d : defs[name])
            if (!d.isStatic && !d.weak) tus.push_back(d.tu);
        std::cout << "error: multiple definition of " << name << " in " << tus[0] << " and " << tus[1] << '\n';
        ++errors;
    }
    std::set<std::pair<std::string, std::string>> reported;
    for (const auto& [t, name] : refs)
        if (!resolve(t, name) && reported.insert({t, name}).second) {
            std::cout << "error: undefined reference to " << name << " in " << t << '\n';
            ++errors;
        }
    if (errors) {
        std::cout << "link failed: " << errors << " errors\n";
        return 0;
    }
    for (const auto& [slot, v] : vectors) {
        const Def* d = resolve(v.first, v.second);
        std::cout << "slot " << slot << ": " << v.second << " -> " << d->tu << (d->weak ? " (weak)" : "") << '\n';
        if (d->weak) {
            const std::string m = mangle(v.second);
            for (const Def& e : defs[m])
                if (!e.isStatic) {
                    std::cout << "  note: did you forget extern \"C\"? found " << m << " in " << e.tu << '\n';
                    break;
                }
        }
    }
    std::cout << "link OK\n";
}
```

```hint
Store every definition under its **linker** name (mangled for `cpp`). Then "an ISR written in C++" is
simply a definition stored under a different key than the one the vector table looks up, which is exactly
the real bug.
```

```hint
Resolution has three tiers: the referencing TU's own `static`, then a strong global, then the first weak
global.
```

```stdin
tu startup.c
def Default_Handler
def Reset_Handler
def SysTick_Handler weak
def USART1_IRQHandler weak
vector 1 Reset_Handler
vector 15 SysTick_Handler
vector 53 USART1_IRQHandler
tu main.cpp
def main cpp
def SysTick_Handler
def USART1_IRQHandler cpp
ref helper
def helper static
tu util.cpp
def helper
```

```expected
slot 1: Reset_Handler -> startup.c
slot 15: SysTick_Handler -> main.cpp
slot 53: USART1_IRQHandler -> startup.c (weak)
  note: did you forget extern "C"? found _Z17USART1_IRQHandlerv in main.cpp
link OK
```

```stdin
tu a.cpp
def init
def log static
ref log
ref crc16
tu b.cpp
def init
def log static
ref init
tu c.cpp
def init
ref log
ref crc16
ref crc16
```

```expected
error: multiple definition of init in a.cpp and b.cpp
error: undefined reference to crc16 in a.cpp
error: undefined reference to log in c.cpp
error: undefined reference to crc16 in c.cpp
link failed: 4 errors
```

```stdin
tu startup.s
def Default_Handler weak
def TIM2_IRQHandler weak
def EXTI0_IRQHandler weak
vector 44 TIM2_IRQHandler
vector 22 EXTI0_IRQHandler
tu board.cpp
def TIM2_IRQHandler weak
def EXTI0_IRQHandler static
ref tick cpp
tu app.cpp
def tick cpp
def EXTI0_IRQHandler cpp
def TIM2_IRQHandler cpp static
```

```expected hidden
slot 22: EXTI0_IRQHandler -> startup.s (weak)
  note: did you forget extern "C"? found _Z16EXTI0_IRQHandlerv in app.cpp
slot 44: TIM2_IRQHandler -> startup.s (weak)
link OK
```
:::

:::exercise First-fit heap and fragmentation {hard}
Implement a tiny `malloc`/`free` over a fixed arena and watch fragmentation happen, which is the reason
long-running firmware avoids the heap.

**The allocator.** The heap is `SIZE` bytes (a multiple of 8) and starts as one free block. Every block has
an 8-byte header followed by its payload; block sizes include the header and are multiples of 8.

- `malloc ID N` (`N >= 1`): the block size needed is `8 + N` rounded up to a multiple of 8. Choose the free
  block with the **lowest address** whose size is enough. If the leftover (`size - need`) is at least 16,
  split it: the allocated block takes the first `need` bytes and the rest stays a free block. Otherwise
  allocate the whole block. Print `ID = +OFF`, where `OFF` is the payload's offset from the start of the
  heap (block start + 8). If no block fits, print `ID failed (free F, largest L)` where `F` is the total and
  `L` the largest payload capacity (size - 8) of the free blocks.
- `free ID`: free the block and merge it with the free blocks immediately before and after it (by address).
  Print nothing; but print `error: double free of ID` if it was already freed, or `error: unknown ID` if no
  successful `malloc` used that `ID`.
- `map`: the blocks in address order on one line, each as `[OFF SIZE ID]` for a used block or
  `[OFF SIZE free]`, where `OFF` is the block's start offset.
- `stats`: `used U free V bytes B largest L frag P%`: `U` and `V` count used and free blocks, `B` and `L`
  are the total and largest free payload capacity, and `P = 100 - floor(100 * L / B)` (0 when `B` is 0).

The first line is `heap SIZE`. IDs are words, and each `ID` is used by at most one successful `malloc`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long size;
    std::cin >> w >> size;
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <iterator>
#include <list>
#include <map>
#include <string>

struct Block {
    long off, size;
    bool used;
    std::string id;
};

int main() {
    std::string w;
    long heap;
    std::cin >> w >> heap;
    std::list<Block> blocks{{0, heap, false, ""}};
    std::map<std::string, bool> known;   // id -> currently allocated
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "malloc") {
            std::string id;
            long n;
            std::cin >> id >> n;
            const long need = (8 + n + 7) / 8 * 8;
            auto it = blocks.begin();
            while (it != blocks.end() && (it->used || it->size < need)) ++it;
            if (it == blocks.end()) {
                long total = 0, largest = 0;
                for (const Block& b : blocks)
                    if (!b.used) {
                        total += b.size - 8;
                        if (b.size - 8 > largest) largest = b.size - 8;
                    }
                std::cout << id << " failed (free " << total << ", largest " << largest << ")\n";
                continue;
            }
            if (it->size - need >= 16) {
                blocks.insert(std::next(it), Block{it->off + need, it->size - need, false, ""});
                it->size = need;
            }
            it->used = true;
            it->id = id;
            known[id] = true;
            std::cout << id << " = +" << it->off + 8 << '\n';
        } else if (cmd == "free") {
            std::string id;
            std::cin >> id;
            auto k = known.find(id);
            if (k == known.end()) { std::cout << "error: unknown " << id << '\n'; continue; }
            if (!k->second) { std::cout << "error: double free of " << id << '\n'; continue; }
            k->second = false;
            auto it = blocks.begin();
            while (!(it->used && it->id == id)) ++it;
            it->used = false;
            it->id.clear();
            auto nx = std::next(it);
            if (nx != blocks.end() && !nx->used) {
                it->size += nx->size;
                blocks.erase(nx);
            }
            if (it != blocks.begin()) {
                auto pv = std::prev(it);
                if (!pv->used) {
                    pv->size += it->size;
                    blocks.erase(it);
                }
            }
        } else if (cmd == "map") {
            bool first = true;
            for (const Block& b : blocks) {
                std::cout << (first ? "" : " ") << '[' << b.off << ' ' << b.size << ' ' << (b.used ? b.id : "free") << ']';
                first = false;
            }
            std::cout << '\n';
        } else if (cmd == "stats") {
            long used = 0, freeBlocks = 0, total = 0, largest = 0;
            for (const Block& b : blocks) {
                if (b.used) { ++used; continue; }
                ++freeBlocks;
                total += b.size - 8;
                if (b.size - 8 > largest) largest = b.size - 8;
            }
            const long frag = total ? 100 - (100 * largest) / total : 0;
            std::cout << "used " << used << " free " << freeBlocks << " bytes " << total << " largest " << largest
                      << " frag " << frag << "%\n";
        }
    }
}
```

```hint
A `std::list` of blocks in address order makes splitting (insert after) and merging (erase a neighbour)
easy, and first fit is a linear scan.
```

```hint
On `free`, merge with the next block first, then with the previous one; that order keeps the iterator you
are holding valid.
```

```stdin
heap 128
malloc a 10
malloc b 20
malloc c 8
map
free b
map
malloc d 4
malloc e 30
stats
```

```expected
a = +8
b = +32
c = +64
[0 24 a] [24 32 b] [56 16 c] [72 56 free]
[0 24 a] [24 32 free] [56 16 c] [72 56 free]
d = +32
e = +80
used 4 free 2 bytes 16 largest 8 frag 50%
```

```stdin
heap 96
malloc x 16
malloc y 16
malloc z 16
free x
free z
stats
malloc big 41
free y
free y
free nope
map
malloc big2 80
malloc big3 81
stats
```

```expected
x = +8
y = +32
z = +56
used 1 free 2 bytes 56 largest 40 frag 29%
big failed (free 56, largest 40)
error: double free of y
error: unknown nope
[0 96 free]
big2 = +8
big3 failed (free 0, largest 0)
used 1 free 0 bytes 0 largest 0 frag 0%
```

```stdin
heap 64
malloc p 1
malloc q 1
malloc r 9
map
free q
malloc s 8
malloc t 2
map
free p
free t
free r
map
free s
stats
free s
```

```expected hidden
p = +8
q = +24
r = +40
[0 16 p] [16 16 q] [32 32 r]
s = +24
t failed (free 0, largest 0)
[0 16 p] [16 16 s] [32 32 r]
error: unknown t
[0 16 free] [16 16 s] [32 32 free]
used 0 free 1 bytes 56 largest 56 frag 0%
error: double free of s
```
:::

:::exercise Worst-case stack usage {hard}
"How do you know your stack is big enough?" The rigorous answer is static analysis of the call graph plus
the interrupt nesting. Build that analyzer.

**Input:**

- `stack SIZE`: the stack size in bytes.
- `func NAME FRAME`: a function and its stack frame size in bytes.
- `call A B`: `A` calls `B` (both are declared with `func` somewhere in the input).
- `entry NAME`: the main thread's entry function (exactly one).
- `isr NAME PRIO`: `NAME` is an interrupt handler with priority `PRIO` (0 is the highest).

**Rules.** The depth of a function is its frame plus the largest depth among the functions it calls (just
its frame if it calls nothing). The deepest path follows, from each function, the callee with the largest
depth (the first one in `call` input order if tied). Entering an interrupt pushes an exception frame of
**32 bytes** on top of the handler's depth. Handlers with the same priority cannot interrupt each other;
a handler can be interrupted by any handler with a smaller priority number. So the worst case is the
entry's depth plus, for each distinct priority level, the largest `32 + depth` among that level's
handlers.

**Recursion.** Search from the entry, then from each ISR in input order, visiting callees in `call` input
order (depth first). If a call leads back to a function already on the current path, print only
`error: recursion A -> B -> ... -> A` (the cycle, starting and ending at the repeated function) and nothing
else.

**Output:** `entry NAME: D (PATH)`, then for each ISR in input order `isr NAME prio P: D (PATH)` where `D`
includes the 32 bytes, then `worst case: W of SIZE bytes`, then `OK: K bytes spare` or
`OVERFLOW by K bytes`. `PATH` is the function names of the deepest path joined by ` -> `.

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
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

std::map<std::string, long> frame;
std::map<std::string, std::vector<std::string>> calls;
std::map<std::string, long> depthMemo;

// Depth-first search for a cycle; returns true and fills `cycle` if one is found.
bool findCycle(const std::string& f, std::vector<std::string>& path, std::set<std::string>& onPath,
               std::set<std::string>& done, std::vector<std::string>& cycle) {
    if (done.count(f)) return false;
    path.push_back(f);
    onPath.insert(f);
    for (const std::string& g : calls[f]) {
        if (onPath.count(g)) {
            std::size_t i = 0;
            while (path[i] != g) ++i;
            cycle.assign(path.begin() + static_cast<long>(i), path.end());
            cycle.push_back(g);
            return true;
        }
        if (findCycle(g, path, onPath, done, cycle)) return true;
    }
    onPath.erase(f);
    path.pop_back();
    done.insert(f);
    return false;
}

long depth(const std::string& f) {
    if (auto it = depthMemo.find(f); it != depthMemo.end()) return it->second;
    long best = 0;
    for (const std::string& g : calls[f]) best = std::max(best, depth(g));
    return depthMemo[f] = frame[f] + best;
}

std::string pathOf(const std::string& f) {
    std::string out = f;
    std::string cur = f;
    while (!calls[cur].empty()) {
        std::string pick = calls[cur][0];
        for (const std::string& g : calls[cur])
            if (depth(g) > depth(pick)) pick = g;
        out += " -> " + pick;
        cur = pick;
    }
    return out;
}

int main() {
    long stackSize = 0;
    std::string entry;
    std::vector<std::pair<std::string, int>> isrs;
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "stack") std::cin >> stackSize;
        else if (kind == "func") {
            std::string n;
            long f;
            std::cin >> n >> f;
            frame[n] = f;
        } else if (kind == "call") {
            std::string a, b;
            std::cin >> a >> b;
            calls[a].push_back(b);
        } else if (kind == "entry") std::cin >> entry;
        else if (kind == "isr") {
            std::string n;
            int p;
            std::cin >> n >> p;
            isrs.push_back({n, p});
        }
    }
    std::vector<std::string> roots{entry};
    for (const auto& [n, p] : isrs) roots.push_back(n);
    std::set<std::string> done;
    for (const std::string& r : roots) {
        std::vector<std::string> path, cycle;
        std::set<std::string> onPath;
        if (findCycle(r, path, onPath, done, cycle)) {
            std::cout << "error: recursion ";
            for (std::size_t i = 0; i < cycle.size(); ++i) std::cout << (i ? " -> " : "") << cycle[i];
            std::cout << '\n';
            return 0;
        }
    }
    long worst = depth(entry);
    std::cout << "entry " << entry << ": " << depth(entry) << " (" << pathOf(entry) << ")\n";
    std::map<int, long> perLevel;
    for (const auto& [n, p] : isrs) {
        const long d = 32 + depth(n);
        std::cout << "isr " << n << " prio " << p << ": " << d << " (" << pathOf(n) << ")\n";
        perLevel[p] = std::max(perLevel[p], d);
    }
    for (const auto& [p, d] : perLevel) worst += d;
    std::cout << "worst case: " << worst << " of " << stackSize << " bytes\n";
    if (worst <= stackSize) std::cout << "OK: " << stackSize - worst << " bytes spare\n";
    else std::cout << "OVERFLOW by " << worst - stackSize << " bytes\n";
}
```

```hint
Check for recursion before computing depths: a memoized depth function would loop forever (or give a
wrong answer) on a cycle.
```

```hint
Interrupt nesting adds one handler per **priority level**, not one per handler: two handlers at the same
level can't be on the stack at the same time.
```

```stdin
stack 1024
func main 64
func app_loop 128
func parse 96
func crc16 32
func log 200
call main app_loop
call app_loop parse
call app_loop log
call parse crc16
func TIM2_IRQHandler 40
func USART1_IRQHandler 48
func uart_rx 24
call USART1_IRQHandler uart_rx
func SysTick_Handler 16
entry main
isr TIM2_IRQHandler 2
isr USART1_IRQHandler 2
isr SysTick_Handler 0
```

```expected
entry main: 392 (main -> app_loop -> log)
isr TIM2_IRQHandler prio 2: 72 (TIM2_IRQHandler)
isr USART1_IRQHandler prio 2: 104 (USART1_IRQHandler -> uart_rx)
isr SysTick_Handler prio 0: 48 (SysTick_Handler)
worst case: 544 of 1024 bytes
OK: 480 bytes spare
```

```stdin
stack 256
func main 100
func a 50
func b 50
call main a
call main b
func h1 60
func h2 60
func h3 10
entry main
isr h1 0
isr h2 1
isr h3 2
```

```expected
entry main: 150 (main -> a)
isr h1 prio 0: 92 (h1)
isr h2 prio 1: 92 (h2)
isr h3 prio 2: 42 (h3)
worst case: 376 of 256 bytes
OVERFLOW by 120 bytes
```

```stdin
stack 4096
func main 10
func ok 10
func walk 20
func visit 30
call main ok
call main walk
call walk visit
call visit walk
entry main
```

```expected hidden
error: recursion walk -> visit -> walk
```

```stdin
stack 512
func main 16
func f 8
call main f
func irq 8
func g 8
func h 8
call irq g
call g h
call h irq
entry main
isr irq 1
```

```expected hidden
error: recursion irq -> g -> h -> irq
```

```stdin
stack 300
func main 40
func x 20
func y 20
func z 5
call main x
call main y
call x z
call y z
func isrA 0
entry main
isr isrA 3
```

```expected hidden
entry main: 65 (main -> x -> z)
isr isrA prio 3: 32 (isrA)
worst case: 97 of 300 bytes
OK: 203 bytes spare
```
:::

Go deeper: [Static allocation](#/learn/rt-embedded-cpp/static-allocation),
[Freestanding C++](#/learn/rt-embedded-cpp/freestanding-cpp) and
[Memory layout and classic C functions](#/learn/iv-systems-and-low-level-rounds/memory-layout-and-classic-c-functions).
