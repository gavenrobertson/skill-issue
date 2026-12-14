---
title: Stacks and Overflow Detection
summary: Where stack memory goes in an RTOS, static stack analysis from call graphs, painting stacks and measuring high-water marks, the FreeRTOS overflow checks, and hardware guards with the MPU and stack-limit registers.
---

Every task has its **own stack**, sized by you at creation, and there is no virtual memory to grow it. If a
task needs 1,100 bytes and got 1,024, the extra 76 bytes overwrite whatever lies below the stack: another
task's control block, a queue, a global. The symptom appears later, somewhere else, and looks like
anything but a stack overflow. Stack sizing is one of the most common sources of field failures in RTOS
firmware.

## What uses a task's stack

- **Local variables and saved registers** of every function on the deepest call path, including library
  calls (`snprintf` can need hundreds of bytes).
- **The context** saved when the task is switched out: on Cortex-M, the 8-word hardware frame plus 8 or 9
  words saved by the RTOS's context-switch code, and 16 more (S16-S31) if the task used floating point.
- **The exception frame** pushed by hardware when an interrupt arrives while the task runs: on Cortex-M,
  an RTOS runs tasks on the process stack (PSP), so the **8-word (32-byte) basic frame**, or the **26-word
  (104-byte) extended frame** with FPU state, lands on the *task's* stack. The ISR's own locals then go on
  the main stack (MSP), which is shared by all interrupts and must be sized for the deepest nesting.

## Static analysis

The compiler can tell you each function's frame size: GCC's `-fstack-usage` writes a `.su` file per
translation unit (`main.cpp:42:6:void parse(const char*)  120  static`). Combine the frame sizes with the
call graph (from `-fcallgraph-info` in newer GCC, or tools that read the binary) and the worst case is the
**heaviest path** from the task's entry function.

Static analysis breaks on:

- **recursion** (unbounded unless you prove a depth limit, which is why safety standards ban it),
- **function pointers and virtual calls** (the analyzer must be told the possible targets),
- **dynamic frames** (`alloca`, variable-length arrays: marked `dynamic` in `.su` files),
- **inline assembly** and calls into precompiled libraries.

## Painting and high-water marks

The empirical method: fill each stack with a known pattern at creation, run the system under worst-case
load, then scan from the far end of the stack for the first byte that is no longer the pattern. FreeRTOS
fills stacks with `0xA5` (when stack checking or high-water-mark functions are enabled) and
`uxTaskGetStackHighWaterMark(task)` returns the **minimum free space ever** in words, since the task
started. Zephyr has `k_thread_stack_space_get()` with `CONFIG_INIT_STACKS`.

```text
high addresses   +------------------+  <- stack top (initial SP)
                 |  used            |
                 |  used            |     stack grows down
                 |  used (deepest)  |  <- lowest SP ever reached
                 |  A5 A5 A5 A5     |
                 |  A5 A5 A5 A5     |     never touched: the high-water mark ("free")
low addresses    +------------------+  <- stack end
```

A watermark only measures what your test exercised. Run every path you can (error handlers, the longest
log message, the deepest protocol nesting) and keep a margin: 20-50% is common practice for tasks whose
worst case is not proven statically.

## Run-time overflow detection

FreeRTOS's `configCHECK_FOR_STACK_OVERFLOW`, checked at every context switch, calling
`vApplicationStackOverflowHook(task, name)` when it trips:

- **Method 1:** the saved stack pointer is outside the task's stack. Cheap, but misses an overflow that
  happened deeper inside a call and returned before the switch.
- **Method 2:** additionally checks that the **last 16 bytes** at the end of the stack still hold the fill
  pattern. Catches most overflows that returned, unless they skipped over those bytes.

Both only detect the damage after the fact; the hook should go to a safe state, not try to continue.
**Hardware** does better: an **MPU** region with no access at the bottom of each stack (a guard region)
faults on the very first overflowing access, and ARMv8-M cores (Cortex-M23/M33/M55) have stack-limit
registers (`MSPLIM`, `PSPLIM`) that raise a fault when SP goes below the limit. Zephyr uses both when
available (`CONFIG_HW_STACK_PROTECTION`).

`-fstack-protector` is a different tool: it places a canary between local buffers and the return
address to catch buffer overruns *within* a frame, not stack exhaustion.

```cpp run
#include <array>
#include <cstdint>
#include <iostream>

// Simulated task stack: 64 words, painted with the fill pattern, growing down from the top.
int main() {
    constexpr std::uint32_t fill = 0xA5A5A5A5;
    std::array<std::uint32_t, 64> stack;
    stack.fill(fill);
    // The task's deepest call touched the top 40 words (indices 24..63).
    for (std::size_t i = 24; i < 64; ++i) stack[i] = static_cast<std::uint32_t>(i * 7);
    std::size_t free = 0;
    while (free < stack.size() && stack[free] == fill) ++free;
    std::cout << "high-water mark: " << free << " words free of " << stack.size() << '\n';
    bool method2 = stack[0] == fill && stack[1] == fill && stack[2] == fill && stack[3] == fill;
    std::cout << "method 2 check: " << (method2 ? "ok" : "OVERFLOW") << '\n';
}
```

```output
high-water mark: 24 words free of 64
method 2 check: ok
```

:::quiz
On a Cortex-M4F running FreeRTOS, a task that uses floating point is interrupted. Where does the
hardware-stacked exception frame go, and how big is it at most?

- [ ] On the main stack, 32 bytes
- [x] On the task's own stack, 104 bytes
- [ ] On the main stack, 104 bytes
- [ ] On the task's own stack, 32 bytes

Tasks run on the process stack, and the core pushes the frame onto the stack in use when the exception
arrives. With active FPU state the extended frame is 26 words (lazy stacking may defer filling in the FPU
registers, but the space is reserved).
:::

:::quiz
A task overflows its stack inside a deeply nested function, then returns to a shallow depth before the
next context switch. Which FreeRTOS check is most likely to catch it?

- [ ] Method 1 (stack pointer range check)
- [x] Method 2 (pattern check of the last 16 bytes)
- [ ] Neither can ever catch it
- [ ] `uxTaskGetStackHighWaterMark` raises the hook

At the switch the stack pointer is back in range, so method 1 sees nothing. The overwritten fill pattern at
the end of the stack remains as evidence, which method 2 checks.
:::

:::exercise Stack watermark report {easy}
Compute stack high-water marks and the FreeRTOS method-2 check from painted stack dumps.

**Input:** lines `task NAME W1 W2 ... Wn`: a task's stack dump as 32-bit words in hex (8 hex digits each),
from the **end** of the stack (lowest address, index 0) to the top. The fill pattern is `A5A5A5A5`.

**Rules:** the free space is the number of consecutive fill words starting at index 0. Usage percent is
`(n - free) * 100 / n` (integer division). Method 2 checks that words 0 to 3 are all the fill pattern (a
stack shorter than 4 words fails the check unless all its words are fill).

**Output:** per task `NAME: free F of N words, used P%`, followed by ` OVERFLOW` if the method-2 check fails,
else ` WARNING` if `F * 10 < N` (less than 10% free).

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word, name;
        in >> word >> name;
    }
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word, name;
        if (!(in >> word >> name)) continue;
        std::vector<std::string> words;
        for (std::string w; in >> w;) words.push_back(w);
        std::size_t n = words.size(), free = 0;
        while (free < n && words[free] == "A5A5A5A5") ++free;
        bool method2 = free >= 4 || free == n;
        std::cout << name << ": free " << free << " of " << n << " words, used " << (n - free) * 100 / n << '%';
        if (!method2) std::cout << " OVERFLOW";
        else if (free * 10 < n) std::cout << " WARNING";
        std::cout << '\n';
    }
}
```

```hint
"Words 0 to 3 are all fill" is the same as "at least 4 leading fill words".
```

```stdin
task idle A5A5A5A5 A5A5A5A5 A5A5A5A5 A5A5A5A5 A5A5A5A5 A5A5A5A5 00000000 12345678
task net A5A5A5A5 A5A5A5A5 A5A5A5A5 A5A5A5A5 DEADBEEF 00000001 00000002 00000003 00000004 00000005 00000006 00000007 00000008 00000009 0000000A 0000000B 0000000C 0000000D 0000000E 0000000F 00000010 00000011 00000012 00000013 00000014 00000015 00000016 00000017 00000018 00000019 0000001A 0000001B 0000001C 0000001D 0000001E 0000001F 00000020 00000021 00000022 00000023 00000024 00000025 00000026 00000027 00000028 00000029 0000002A
task log A5A5A5A5 A5A5A5A5 00000000 A5A5A5A5 A5A5A5A5 11111111
```

```expected
idle: free 6 of 8 words, used 25%
net: free 4 of 47 words, used 91% WARNING
log: free 2 of 6 words, used 66% OVERFLOW
```

```stdin
task fresh A5A5A5A5 A5A5A5A5
task full 00000000 A5A5A5A5 A5A5A5A5 A5A5A5A5 A5A5A5A5
```

```expected hidden
fresh: free 2 of 2 words, used 0%
full: free 0 of 5 words, used 100% OVERFLOW
```
:::

:::exercise Worst-case stack from a call graph {medium}
Compute each task's worst-case stack need from function frame sizes and a call graph, the way a static
stack analyzer does.

**Input:** lines of two kinds, in any order:

- `func NAME FRAME CALLEE...`: function `NAME` uses `FRAME` bytes and may call the listed functions (zero or
  more). Every called function is defined by a `func` line.
- `task NAME ENTRY fpu|nofpu`: a task whose entry function is `ENTRY`.

**Rules:** the depth of a function is its frame plus the largest depth among its callees (0 if none). The
worst path follows, at each step, the callee with the largest depth (on a tie, the one listed **first**).
A task's total is the depth of its entry plus the exception frame: 32 bytes for `nofpu`, 104 for `fpu`. If
a call cycle is reachable from the entry, the depth is unbounded.

**Output:** per task, in input order: `NAME: PATH = DEPTH + FRAME = TOTAL bytes`, with `PATH` as
`a>b>c`, or `NAME: unbounded (recursion)`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Func {
    long frame = 0;
    std::vector<std::string> callees;
};

std::map<std::string, Func> funcs;
std::map<std::string, int> state;        // 0 = unvisited, 1 = on stack, 2 = done
std::map<std::string, long> depthOf;
std::map<std::string, std::string> bestCallee;

bool depth(const std::string& f) {        // false if a cycle is reachable
    if (state[f] == 1) return false;
    if (state[f] == 2) return true;
    state[f] = 1;
    long best = 0;
    std::string pick;
    for (const std::string& c : funcs[f].callees) {
        if (!depth(c)) return false;
        if (pick.empty() || depthOf[c] > best) {
            best = depthOf[c];
            pick = c;
        }
    }
    depthOf[f] = funcs[f].frame + best;
    bestCallee[f] = pick;
    state[f] = 2;
    return true;
}

int main() {
    struct Task { std::string name, entry; bool fpu; };
    std::vector<Task> tasks;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "func") {
            std::string name;
            Func f;
            in >> name >> f.frame;
            for (std::string c; in >> c;) f.callees.push_back(c);
            funcs[name] = f;
        } else if (kind == "task") {
            Task t;
            std::string fpu;
            in >> t.name >> t.entry >> fpu;
            t.fpu = fpu == "fpu";
            tasks.push_back(t);
        }
    }
    for (const Task& t : tasks) {
        state.clear();
        depthOf.clear();
        bestCallee.clear();
        if (!depth(t.entry)) {
            std::cout << t.name << ": unbounded (recursion)\n";
            continue;
        }
        std::string path = t.entry;
        for (std::string f = t.entry; !bestCallee[f].empty(); f = bestCallee[f]) path += '>' + bestCallee[f];
        long frame = t.fpu ? 104 : 32;
        std::cout << t.name << ": " << path << " = " << depthOf[t.entry] << " + " << frame << " = " << depthOf[t.entry] + frame << " bytes\n";
    }
}
```

```hint
A depth-first search with three colours (unvisited, in progress, done) computes depths and detects cycles in
one pass: reaching an "in progress" function means a cycle.
```

```hint
To reconstruct the worst path, remember for each function which callee gave its maximum, then follow those
links from the entry.
```

```stdin
func main_loop 48 read_sensor send_report
func read_sensor 32 i2c_read
func i2c_read 64
func send_report 24 format crc
func format 200 itoa
func itoa 16
func crc 8
task app main_loop nofpu
task sensor read_sensor fpu
```

```expected
app: main_loop>send_report>format>itoa = 288 + 32 = 320 bytes
sensor: read_sensor>i2c_read = 96 + 104 = 200 bytes
```

```stdin
func a 10 b c
func b 20 d
func c 20 d
func d 5
task t a nofpu
```

```expected
t: a>b>d = 35 + 32 = 67 bytes
```

```stdin
func parse 40 parse_value
func parse_value 24 parse_object number
func parse_object 32 parse_value
func number 8
func idle_hook 4
task json parse nofpu
task idle idle_hook fpu
task num number nofpu
```

```expected hidden
json: unbounded (recursion)
idle: idle_hook = 4 + 104 = 108 bytes
num: number = 8 + 32 = 40 bytes
```
:::
