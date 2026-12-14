---
title: Context Switching on Cortex-M
summary: What a task's context is, how a Cortex-M core stacks registers on exception entry, EXC_RETURN and the two stack pointers, why RTOS ports switch tasks in PendSV triggered from SysTick, how a new task's first stack frame is faked, and lazy FPU stacking.
---

## What has to be saved

A task is suspended in the middle of arbitrary code. To resume it later as if nothing had happened, the
kernel must restore everything the code could depend on: its **context**. On an ARM Cortex-M that is:

- the general registers `R0`-`R12`;
- the stack pointer `SP`, the link register `LR` (return address of the current function) and the program
  counter `PC`;
- the program status register `xPSR` (condition flags, and the Thumb state bit);
- with a floating-point unit in use: `S0`-`S31` and `FPSCR`.

Memory belongs to the task too, but it doesn't need saving: each task has **its own stack**, and its other
data lives at addresses nobody else uses. So a context switch is: push the registers onto the current
task's stack, store that task's stack pointer in its **task control block** (TCB), pick the next task, load
its saved stack pointer from its TCB, and pop its registers.

## Two stack pointers and the exception frame

Cortex-M has two stack pointers: **MSP** (main stack pointer), used by exception handlers and by the code
before the scheduler starts, and **PSP** (process stack pointer), which an RTOS gives to tasks in thread
mode. Interrupt handlers therefore always run on one shared main stack, so each task's stack doesn't need
room for the worst-case interrupt nesting.

When an exception (an interrupt, SysTick, PendSV, a fault) is taken, the **hardware** pushes eight words
onto the stack that was in use, so that a handler can be an ordinary C function:

```text
higher addresses
   xPSR      <- SP before the exception (minus padding, see below)
   PC        (the return address: where the interrupted code continues)
   LR
   R12
   R3
   R2
   R1
   R0        <- SP after stacking (the handler's view of the stacked frame)
lower addresses
```

These are exactly the registers the ARM calling convention (AAPCS) lets a called function clobber; a C
handler saves `R4`-`R11` itself if it uses them. If the stack pointer was not 8-byte aligned at the
exception, the core inserts one padding word to align the frame and records that in bit 9 of the stacked
`xPSR`.

The core then loads `LR` with a special **EXC_RETURN** value. Branching to it (`BX LR`) at the end of the
handler is what triggers the return sequence: pop the frame and continue the interrupted code. Its low bits
say which stack and which mode to return to:

| EXC_RETURN | Return to | Stack | Frame |
| --- | --- | --- | --- |
| `0xFFFFFFF1` | handler mode (a nested exception) | MSP | basic (8 words) |
| `0xFFFFFFF9` | thread mode | MSP | basic |
| `0xFFFFFFFD` | thread mode | PSP | basic |
| `0xFFFFFFE1`, `0xFFFFFFE9`, `0xFFFFFFED` | as above | as above | extended (with FPU state) |

On a core with an FPU, if the interrupted code had used floating point, the frame is **extended**: after the
eight words come `S0`-`S15`, `FPSCR` and a reserved word, 26 words in all. **Lazy stacking** reserves the
space but saves the FPU registers only if the handler itself executes a floating-point instruction, which
saves time for the common handlers that don't.

## Why PendSV

An RTOS needs to switch tasks in two situations: on a tick (a delay expired, or time slicing) and when an
interrupt handler makes a higher-priority task ready. It must not switch in the middle of a nested
interrupt, because the interrupted handler's frame is on the main stack, not on a task's stack.

Cortex-M provides an exception made for this: **PendSV** ("pendable service call"). Kernels give it the
**lowest** exception priority. Any code that wants a switch just sets it pending by writing the
`PENDSVSET` bit (bit 28) of the `ICSR` register in the System Control Block:

```c
SCB->ICSR = SCB_ICSR_PENDSVSET_Msk;   // request a context switch
__DSB(); __ISB();
```

PendSV then runs only when every other active exception has finished, right before returning to thread mode,
which is exactly the moment when the only frame left is the current task's, on its own PSP stack. The
**SysTick** handler does its bookkeeping and pends PendSV if needed; an interrupt that gives a semaphore
with `xSemaphoreGiveFromISR` does the same through `portYIELD_FROM_ISR`.

## The PendSV handler

Here is the context switch, simplified from the FreeRTOS port for Cortex-M3 (no FPU). It is the heart of the
kernel, and it is short:

```c
void PendSV_Handler(void) __attribute__((naked));
void PendSV_Handler(void) {
    __asm volatile(
        "mrs r0, psp              \n"  // r0 = task's stack; hardware already pushed r0-r3, r12, lr, pc, xpsr
        "ldr r3, =pxCurrentTCB    \n"
        "ldr r2, [r3]             \n"  // r2 = current task's TCB
        "stmdb r0!, {r4-r11}      \n"  // push the registers the hardware did not save
        "str r0, [r2]             \n"  // TCB->pxTopOfStack = r0: the task is now fully saved
        "stmdb sp!, {r3, r14}     \n"  // keep &pxCurrentTCB and EXC_RETURN on the main stack
        "mov r0, %0               \n"
        "msr basepri, r0          \n"  // mask interrupts that may call the kernel
        "bl vTaskSwitchContext    \n"  // C: choose the next task, update pxCurrentTCB
        "mov r0, #0               \n"
        "msr basepri, r0          \n"
        "ldmia sp!, {r3, r14}     \n"
        "ldr r1, [r3]             \n"  // r1 = new task's TCB
        "ldr r0, [r1]             \n"  // r0 = its saved stack pointer
        "ldmia r0!, {r4-r11}      \n"  // pop its r4-r11
        "msr psp, r0              \n"
        "bx r14                   \n"  // exception return: hardware pops the rest from the NEW stack
        :: "i"(configMAX_SYSCALL_INTERRUPT_PRIORITY));
}
```

Notice what is *not* here: the handler never chooses which task to run (that's `vTaskSwitchContext`, plain
C, using the ready lists of the next lesson), and it never saves `R0`-`R3`, `R12`, `LR`, `PC` and `xPSR`
(the hardware did). The FPU ports add a test of bit 4 of `EXC_RETURN` and a `vstmdb r0!, {s16-s31}` for
tasks that used the FPU.

## How a task starts the first time

A brand-new task has never been interrupted, so there's no saved context to restore. The kernel **fakes**
one: when the task is created, it writes onto the new stack exactly what PendSV and the hardware would pop.
In FreeRTOS this is `pxPortInitialiseStack`:

| Stack word (from the top) | Initial value |
| --- | --- |
| `xPSR` | `0x01000000` (only the Thumb bit set) |
| `PC` | the task function's address |
| `LR` | `prvTaskExitError` (a trap: task functions must never return) |
| `R12`, `R3`, `R2`, `R1` | 0 (or garbage) |
| `R0` | the task's parameter (`pvParameters`), so it arrives as the function argument |
| `R11` ... `R4` | 0 (or garbage) |

The TCB's saved stack pointer points at the fake `R4`. The first "return" into the task pops all of it and
lands at the start of the task function with its argument in `R0`.

## A context switch, simulated

The simulation below stores each task's registers on its own stack in a shared RAM array, the way the
hardware and PendSV do, and keeps only the saved stack pointer in the TCB.

```cpp run
#include <array>
#include <cstdint>
#include <cstdio>

std::array<std::uint32_t, 64> ram{};   // word-addressed RAM: two task stacks of 32 words

struct Regs { std::uint32_t r[13], lr, pc, xpsr; };
struct Tcb { const char* name; std::uint32_t sp; };   // sp is a word index into ram

void push(std::uint32_t& sp, std::uint32_t v) { ram[--sp] = v; }
std::uint32_t pop(std::uint32_t& sp) { return ram[sp++]; }

void save(Tcb& t, const Regs& c) {
    // hardware frame: xPSR, PC, LR, R12, R3, R2, R1, R0 (R0 ends at the lowest address)
    push(t.sp, c.xpsr); push(t.sp, c.pc); push(t.sp, c.lr); push(t.sp, c.r[12]);
    for (int i = 3; i >= 0; --i) push(t.sp, c.r[i]);
    for (int i = 11; i >= 4; --i) push(t.sp, c.r[i]);   // PendSV: stmdb r0!, {r4-r11}
}

Regs restore(Tcb& t) {
    Regs c{};
    for (int i = 4; i <= 11; ++i) c.r[i] = pop(t.sp);   // ldmia r0!, {r4-r11}
    for (int i = 0; i <= 3; ++i) c.r[i] = pop(t.sp);    // exception return pops the rest
    c.r[12] = pop(t.sp); c.lr = pop(t.sp); c.pc = pop(t.sp); c.xpsr = pop(t.sp);
    return c;
}

int main() {
    Tcb a{"A", 32}, b{"B", 64};               // stacks grow down from these indices
    Regs fresh{};
    fresh.pc = 0x0800'0201; fresh.xpsr = 0x0100'0000; fresh.r[0] = 42;   // B's fake first frame
    save(b, fresh);
    std::printf("B created, saved sp = %u (16 words used)\n", static_cast<unsigned>(b.sp));

    Regs cpu{};                               // A is running with some register values
    for (int i = 0; i < 13; ++i) cpu.r[i] = 100 + static_cast<std::uint32_t>(i);
    cpu.pc = 0x0800'0150; cpu.xpsr = 0x2100'0000;
    save(a, cpu);                             // switch A -> B
    cpu = restore(b);
    std::printf("A saved at sp = %u; now running B: pc=0x%08X r0=%u\n", static_cast<unsigned>(a.sp),
                static_cast<unsigned>(cpu.pc), static_cast<unsigned>(cpu.r[0]));
    save(b, cpu);                             // switch B -> A
    cpu = restore(a);
    std::printf("back in A: pc=0x%08X r4=%u r12=%u xpsr=0x%08X sp=%u\n", static_cast<unsigned>(cpu.pc),
                static_cast<unsigned>(cpu.r[4]), static_cast<unsigned>(cpu.r[12]), static_cast<unsigned>(cpu.xpsr),
                static_cast<unsigned>(a.sp));
}
```

```output
B created, saved sp = 48 (16 words used)
A saved at sp = 16; now running B: pc=0x08000201 r0=42
back in A: pc=0x08000150 r4=104 r12=112 xpsr=0x21000000 sp=32
```

(On real hardware the stacked `PC` of a fresh task would be the function address with bit 0 cleared; the
Thumb state lives in `xPSR`. The simulation copies values through unchanged.)

:::quiz
Why do RTOS ports perform the context switch in PendSV at the lowest exception priority, rather than
directly in the SysTick handler?

- [ ] PendSV is faster than SysTick
- [x] So the switch happens only after all other interrupt handlers have finished, when only the task's frame is left
- [ ] Because SysTick cannot access the PSP
- [ ] Because PendSV automatically saves R4-R11

If SysTick switched tasks while it had preempted another interrupt handler, that handler's frame would be
returned to with the wrong stack. Pending the lowest-priority PendSV defers the switch until no handler is
active.
:::

:::quiz
An exception handler finds `LR = 0xFFFFFFFD`. What does that tell you?

- [ ] The handler interrupted another handler
- [x] It interrupted thread-mode code running on the PSP, with a basic 8-word frame
- [ ] The FPU registers were stacked
- [ ] The return address is 0xFFFFFFFD

`0xFFFFFFFD` returns to thread mode using the process stack, with no FPU state in the frame. A fault handler
uses this to know which stack pointer holds the faulting code's frame.
:::

:::exercise Exception frame decoder {medium}
When a Cortex-M HardFault occurs, the most useful thing a fault handler can do is decode the stacked frame:
it contains the PC of the instruction that faulted. Write that decoder.

**Input:**

- `lr VALUE`: the EXC_RETURN value the handler received (hex with `0x`).
- `msp ADDR` and `psp ADDR`: the two stack pointers at handler entry (hex).
- memory lines `ADDR: W0 W1 W2 ...`: words at `ADDR`, `ADDR+4`, ... (all hex).

**Rules:** valid EXC_RETURN values are `0xFFFFFFF1`, `0xFFFFFFF9`, `0xFFFFFFFD`, `0xFFFFFFE1`,
`0xFFFFFFE9`, `0xFFFFFFED`; any other prints `invalid EXC_RETURN 0xXXXXXXXX` and nothing else. Bit 2 of
EXC_RETURN selects the stack (1 = PSP, 0 = MSP); bit 3 the mode (1 = thread, 0 = handler); bit 4 the frame
(1 = basic 8 words, 0 = extended 26 words). The frame starts at the selected stack pointer; its words 0 to 7
are `R0 R1 R2 R3 R12 LR PC xPSR`.

**Output:**

```text
return to MODE mode using STACK, FRAME frame
R0   = 0xXXXXXXXX
R1   = ...
R2, R3, R12, LR, PC, xPSR likewise (names padded to 4 characters)
exception number N
SP before exception = 0xXXXXXXXX
```

`MODE` is `thread` or `handler`, `STACK` is `MSP` or `PSP`, `FRAME` is `basic` or `extended`. `N` is bits
0-8 of the stacked `xPSR` (0 means thread code was interrupted). The SP before the exception is the frame
address plus the frame size (32 or 104 bytes), plus 4 if bit 9 of the stacked `xPSR` is set. If any needed
word is not in the dump, print `missing word at 0xXXXXXXXX` (the first missing address) instead of the
register lines and stop.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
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

using u32 = std::uint32_t;

u32 hex(const std::string& s) { return static_cast<u32>(std::stoul(s, nullptr, 16)); }

int main() {
    std::map<u32, u32> mem;
    u32 lr = 0, msp = 0, psp = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "lr") { std::string v; in >> v; lr = hex(v); }
        else if (first == "msp") { std::string v; in >> v; msp = hex(v); }
        else if (first == "psp") { std::string v; in >> v; psp = hex(v); }
        else {
            u32 addr = hex(first.substr(0, first.size() - 1));
            for (std::string w; in >> w; addr += 4) mem[addr] = hex(w);
        }
    }
    const u32 valid[] = {0xFFFFFFF1u, 0xFFFFFFF9u, 0xFFFFFFFDu, 0xFFFFFFE1u, 0xFFFFFFE9u, 0xFFFFFFEDu};
    bool ok = false;
    for (u32 v : valid) ok = ok || v == lr;
    if (!ok) { std::printf("invalid EXC_RETURN 0x%08X\n", static_cast<unsigned>(lr)); return 0; }
    bool usePsp = lr & (1u << 2), thread = lr & (1u << 3), basic = lr & (1u << 4);
    u32 frame = usePsp ? psp : msp;
    std::printf("return to %s mode using %s, %s frame\n", thread ? "thread" : "handler", usePsp ? "PSP" : "MSP", basic ? "basic" : "extended");
    u32 words[8];
    for (u32 i = 0; i < 8; ++i) {
        auto it = mem.find(frame + 4 * i);
        if (it == mem.end()) { std::printf("missing word at 0x%08X\n", static_cast<unsigned>(frame + 4 * i)); return 0; }
        words[i] = it->second;
    }
    const char* names[8] = {"R0", "R1", "R2", "R3", "R12", "LR", "PC", "xPSR"};
    for (int i = 0; i < 8; ++i) std::printf("%-4s = 0x%08X\n", names[i], static_cast<unsigned>(words[i]));
    u32 xpsr = words[7];
    std::printf("exception number %u\n", static_cast<unsigned>(xpsr & 0x1FFu));
    u32 before = frame + (basic ? 32u : 104u) + ((xpsr & (1u << 9)) ? 4u : 0u);
    std::printf("SP before exception = 0x%08X\n", static_cast<unsigned>(before));
}
```

```hint
Store the dump in a `std::map<std::uint32_t, std::uint32_t>` from address to word, so lookups of missing
addresses are easy to detect.
```

```stdin
lr 0xFFFFFFFD
msp 0x20007FD0
psp 0x20001F20
0x20001F20: 0x00000000 0x20000400 0x00000001 0x0000000A
0x20001F30: 0x00000000 0x08000A15 0x08000B2C 0x61000000
```

```expected
return to thread mode using PSP, basic frame
R0   = 0x00000000
R1   = 0x20000400
R2   = 0x00000001
R3   = 0x0000000A
R12  = 0x00000000
LR   = 0x08000A15
PC   = 0x08000B2C
xPSR = 0x61000000
exception number 0
SP before exception = 0x20001F40
```

```stdin
lr 0xFFFFFFF1
msp 0x20007F00
psp 0x20001000
0x20007F00: 0x1 0x2 0x3 0x4 0x5 0xFFFFFFF9 0x080001F0 0x0100022F
```

```expected
return to handler mode using MSP, basic frame
R0   = 0x00000001
R1   = 0x00000002
R2   = 0x00000003
R3   = 0x00000004
R12  = 0x00000005
LR   = 0xFFFFFFF9
PC   = 0x080001F0
xPSR = 0x0100022F
exception number 47
SP before exception = 0x20007F24
```

```stdin
lr 0xFFFFFFED
msp 0x20007F00
psp 0x20002000
0x20002000: 0xAA 0xBB 0xCC 0xDD
0x20002010: 0xEE 0x08000101 0x08000400 0x01000000
```

```expected hidden
return to thread mode using PSP, extended frame
R0   = 0x000000AA
R1   = 0x000000BB
R2   = 0x000000CC
R3   = 0x000000DD
R12  = 0x000000EE
LR   = 0x08000101
PC   = 0x08000400
xPSR = 0x01000000
exception number 0
SP before exception = 0x20002068
```

```stdin
lr 0xFFFFFFE9
msp 0x20007F00
psp 0x20002000
0x20007F00: 0 0 0
```

```expected hidden
return to thread mode using MSP, extended frame
missing word at 0x20007F0C
```

```stdin
lr 0xFFFFFFF5
msp 0x0
psp 0x0
```

```expected hidden
invalid EXC_RETURN 0xFFFFFFF5
```
:::

:::exercise Round-robin context switcher {hard}
Build a tiny time-sliced kernel on a simulated CPU, where every task's context really lives on its own
stack in simulated RAM.

**The CPU** has registers `r0`-`r5` and a `pc` (an instruction index). Instructions (one per line in a task's
program): `set rX V`, `add rX V` (add a constant), `addr rX rY` (`rX += rY`), `out rX` (print
`TASK: rX = VALUE`), `halt`. All values are 64-bit signed integers.

**Memory:** one RAM array of words. Task `i` (0-based, in declaration order) owns the stack words
`[i * S, (i + 1) * S)`; its stack pointer starts at `(i + 1) * S` and grows down (a push stores at `--sp`).

**Context layout:** saving a context pushes, in this order: `pc`, `r3`, `r2`, `r1`, `r0` (the "hardware
frame"), then `r5`, `r4` (the "software part"). Restoring pops in the reverse order. Before the first
instruction runs, each task's initial context is pushed onto its stack: all registers 0, except
`r0 = ARG`, `pc = 0`. A push that would go below the task's stack base prints
`stack overflow in TASK` and ends the simulation.

**Input:** `stack S quantum Q`, then for each task a line `task NAME ARG` followed by its program lines,
ended by `end`.

**Scheduling:** tasks run round-robin in declaration order, starting with task 0 (restore its context first).
A task runs `Q` instructions (a `halt` counts as one) and is then switched out: its context is saved on its
stack. A task that executes `halt` stops for good (nothing is saved). When switching, print
`switch FROM(sp=X) -> TO(sp=Y)` where `X` is the outgoing task's saved stack pointer (`-` if it halted) and
`Y` is the incoming task's stack pointer **before** restoring. Then the next non-halted task in
round-robin order is restored and runs. If the outgoing task is the only one left, it is restored again
(and the switch is still printed). When all tasks have halted, print `all tasks halted`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "all tasks halted\n";
}
```

```cpp solution
#include <array>
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Instr {
    std::string op;
    int a = 0, b = 0;
    std::int64_t v = 0;
};

struct Task {
    std::string name;
    std::int64_t arg = 0;
    std::vector<Instr> code;
    std::size_t base = 0, sp = 0;
    bool halted = false;
};

struct Cpu {
    std::array<std::int64_t, 6> r{};
    std::int64_t pc = 0;
};

std::vector<std::int64_t> ram;
bool overflow = false;

bool push(Task& t, std::int64_t v) {
    if (t.sp == t.base) {
        std::cout << "stack overflow in " << t.name << '\n';
        overflow = true;
        return false;
    }
    ram[--t.sp] = v;
    return true;
}

bool save(Task& t, const Cpu& c) {
    const std::int64_t order[] = {c.pc, c.r[3], c.r[2], c.r[1], c.r[0], c.r[5], c.r[4]};
    for (std::int64_t v : order)
        if (!push(t, v)) return false;
    return true;
}

Cpu restore(Task& t) {
    Cpu c;
    c.r[4] = ram[t.sp++];
    c.r[5] = ram[t.sp++];
    c.r[0] = ram[t.sp++];
    c.r[1] = ram[t.sp++];
    c.r[2] = ram[t.sp++];
    c.r[3] = ram[t.sp++];
    c.pc = ram[t.sp++];
    return c;
}

int reg(const std::string& s) { return s[1] - '0'; }

int main() {
    std::string line, w;
    std::size_t stackWords = 0;
    long quantum = 1;
    std::vector<Task> tasks;
    bool inTask = false;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string op;
        if (!(in >> op)) continue;
        if (op == "stack") { in >> stackWords >> w >> quantum; continue; }
        if (op == "task") {
            Task t;
            in >> t.name >> t.arg;
            tasks.push_back(t);
            inTask = true;
            continue;
        }
        if (op == "end") { inTask = false; continue; }
        if (!inTask) continue;
        Instr ins;
        ins.op = op;
        if (op == "set" || op == "add") { in >> w >> ins.v; ins.a = reg(w); }
        else if (op == "addr") { std::string x, y; in >> x >> y; ins.a = reg(x); ins.b = reg(y); }
        else if (op == "out") { in >> w; ins.a = reg(w); }
        tasks.back().code.push_back(ins);
    }
    ram.assign(stackWords * tasks.size(), 0);
    for (std::size_t i = 0; i < tasks.size(); ++i) {
        tasks[i].base = i * stackWords;
        tasks[i].sp = (i + 1) * stackWords;
        Cpu init;
        init.r[0] = tasks[i].arg;
        if (!save(tasks[i], init)) return 0;
    }
    if (tasks.empty()) { std::cout << "all tasks halted\n"; return 0; }
    std::size_t cur = 0;
    Cpu cpu = restore(tasks[cur]);
    for (;;) {
        Task& t = tasks[cur];
        for (long n = 0; n < quantum && !t.halted; ++n) {
            const Instr& ins = t.code.at(static_cast<std::size_t>(cpu.pc));
            ++cpu.pc;
            if (ins.op == "set") cpu.r[static_cast<std::size_t>(ins.a)] = ins.v;
            else if (ins.op == "add") cpu.r[static_cast<std::size_t>(ins.a)] += ins.v;
            else if (ins.op == "addr") cpu.r[static_cast<std::size_t>(ins.a)] += cpu.r[static_cast<std::size_t>(ins.b)];
            else if (ins.op == "out") std::cout << t.name << ": r" << ins.a << " = " << cpu.r[static_cast<std::size_t>(ins.a)] << '\n';
            else if (ins.op == "halt") t.halted = true;
        }
        if (!t.halted && !save(t, cpu)) return 0;
        std::size_t next = cur;
        bool found = false;
        for (std::size_t k = 1; k <= tasks.size(); ++k) {
            std::size_t cand = (cur + k) % tasks.size();
            if (!tasks[cand].halted) { next = cand; found = true; break; }
        }
        if (!found) { std::cout << "all tasks halted\n"; return 0; }
        std::cout << "switch " << t.name << "(sp=";
        if (t.halted) std::cout << '-';
        else std::cout << t.sp;
        std::cout << ") -> " << tasks[next].name << "(sp=" << tasks[next].sp << ")\n";
        cur = next;
        cpu = restore(tasks[cur]);
    }
}
```

```hint
Write `save(task, cpu)` and `restore(task)` first and test them alone: the initial "fake" frame of each task
is just `save` called with a fresh CPU whose `r0` is the argument.
```

```hint
A task's stack pointer is either "fully saved" (7 words below where it was) while it's switched out, or
back to its value before saving while it runs. A task that executes `halt` is never saved again.
```

```stdin
stack 16 quantum 2
task A 5
add r0 1
out r0
add r0 1
out r0
halt
end
task B 100
set r4 7
addr r0 r4
out r0
halt
end
```

```expected
A: r0 = 6
switch A(sp=9) -> B(sp=25)
switch B(sp=25) -> A(sp=9)
A: r0 = 7
switch A(sp=9) -> B(sp=25)
B: r0 = 107
switch B(sp=-) -> A(sp=9)
all tasks halted
```

```stdin
stack 8 quantum 3
task solo 0
set r1 10
add r1 -3
set r5 2
addr r1 r5
out r1
halt
end
```

```expected
switch solo(sp=1) -> solo(sp=1)
solo: r1 = 9
all tasks halted
```

```stdin
stack 7 quantum 1
task x 1
out r0
halt
end
task y 2
out r0
halt
end
```

```expected hidden
x: r0 = 1
switch x(sp=0) -> y(sp=7)
y: r0 = 2
switch y(sp=7) -> x(sp=0)
switch x(sp=-) -> y(sp=7)
all tasks halted
```

```stdin
stack 6 quantum 1
task tiny 9
halt
end
```

```expected hidden
stack overflow in tiny
```
:::
