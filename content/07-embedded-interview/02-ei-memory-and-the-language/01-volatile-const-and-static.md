---
title: volatile, const and static
summary: Day 4. What volatile does and does not do, const volatile registers, static at file, function and class scope, extern and linkage, storage duration, which section every object lands in (.text, .rodata, .data, .bss, stack, heap), and what runs between reset and main.
---

"What does `volatile` mean?" and "what does `static` mean?" are asked in nearly every embedded interview,
and both have a short answer that is almost right and a complete answer that gets you hired. Today covers
both, plus the follow-up that comes right after them: "where does this variable live, and how does it get
its initial value before `main` runs?"

## volatile: what it does

`volatile` tells the compiler that a read or write of this object is an **observable side effect**, like
I/O, because something outside the program's control can read or change it. The compiler must:

- perform **every** read and write in the source, the number of times written: no caching the value in a
  register, no merging or deleting stores, no removing a read whose result seems unused;
- keep volatile accesses **in order relative to each other**;
- (in practice) access the object with its declared width, which matters for registers.

Three legitimate uses: **memory-mapped hardware registers**, variables **modified by an interrupt handler
and read by the main loop** (or vice versa), and locals that must survive a `longjmp`.

```cpp
volatile std::uint32_t* const UART_SR = reinterpret_cast<volatile std::uint32_t*>(0x40011000);
while ((*UART_SR & (1u << 7)) == 0) {}   // re-reads the register every iteration
```

Without `volatile` the optimizer may read `*UART_SR` once and turn the loop into `for (;;) {}` if the bit
was clear. The symptom is the classic "works with `-O0`, hangs with `-O2`".

## volatile: what it does NOT do

This list is the part interviewers are fishing for:

1. **No atomicity.** `count++` on a `volatile int` is still load, add, store. An interrupt between the load
   and the store loses an increment. A `volatile std::uint64_t` on a 32-bit core is read with two loads, so
   you can see half of an old value and half of a new one ("torn read").
2. **No ordering of non-volatile accesses.** The compiler may move ordinary loads and stores across a
   volatile access. Writing a buffer and then a volatile "start DMA" register does not by itself guarantee
   the buffer writes happen first.
3. **No hardware ordering.** CPUs and buses buffer and reorder; on Cortex-M you use `__DMB()`/`__DSB()`
   where it matters, and on multi-core or cached systems you also need cache maintenance.
4. **Not a thread synchronization primitive.** Two threads touching a non-atomic object, one of them
   writing, is a data race (undefined behavior), `volatile` or not. Use `std::atomic`, a mutex, or a
   critical section. (Microsoft's old compilers gave `volatile` acquire/release semantics; standard C++
   never did. Mentioning that you know the difference is a plus.)

So the precise answer to "is `volatile` enough for a flag set in an ISR?" is: **for a single, naturally
aligned, word-sized flag that one side only writes and the other only reads, on a single core, in
practice yes**; for counters (read-modify-write), multi-word data or anything on multiple cores, no.
`std::atomic<bool>` (or `std::atomic<std::uint32_t>`, which is lock-free on Cortex-M3 and up) states the
intent and is correct everywhere.

:::quiz
What does `volatile` guarantee? (Pick all that apply.)

- [x] Every read and write in the source is actually performed
- [x] Volatile accesses are not reordered with respect to each other by the compiler
- [ ] `x++` on a volatile `int` is atomic
- [ ] Non-volatile writes before a volatile write happen before it
- [ ] Other threads see the write immediately

`volatile` is about the compiler not optimizing accesses away or reordering them among themselves. It gives
no atomicity, does not order ordinary accesses, and has no inter-thread visibility semantics in standard
C++.
:::

:::quiz
An ISR does `ticks++;` and `main` reads `ticks` to measure time. `ticks` is declared
`volatile std::uint32_t ticks;` on a Cortex-M4. Which statement is correct?

- [ ] It is broken, because `volatile` does not make `main`'s read atomic
- [x] It works: only the ISR writes, `main` only reads, and an aligned 32-bit load is a single instruction
- [ ] It works only if `main` also disables interrupts around every read
- [ ] It is broken because the ISR's increment can be interrupted by `main`

`main` cannot interrupt an ISR, so the ISR's read-modify-write is safe, and an aligned 32-bit load is
atomic on a 32-bit core. It would break if `ticks` were 64 bits (torn reads) or if `main` also modified it.
`std::atomic<std::uint32_t>` would be equally cheap and states the intent.
:::

:::quiz
The main loop does `pending_events |= EVT_RX;` and an ISR does `pending_events |= EVT_TIMER;` on the same
`volatile std::uint32_t pending_events`. What can go wrong?

- [ ] Nothing, `volatile` makes it safe
- [x] If the ISR runs between `main`'s load and store, `main` writes back a stale value and `EVT_TIMER` is lost
- [ ] The compiler may delete `main`'s write
- [ ] The ISR's write may be reordered after `main`'s

`|=` is a read-modify-write. Protect `main`'s update with a critical section (disable the interrupt around
it), or use `std::atomic<std::uint32_t>` and `fetch_or`, which on Cortex-M3 and up compiles to an
`LDREX`/`STREX` loop.
:::

:::quiz
A colleague "fixes" a race between two RTOS tasks by making the shared counter `volatile`. What is the
best interview response?

- [ ] Good fix, `volatile` prevents the race
- [ ] It works on single-core MCUs but not on multi-core ones
- [x] It is still a data race: `volatile` does not make `counter++` atomic; use a mutex, a critical section or `std::atomic`
- [ ] `volatile` should be replaced with `register`

Preemption can happen between the load and the store of `counter++` on any core count. `volatile` only
prevents the compiler from caching the value; the read-modify-write still needs protection.
:::

## const volatile, and which thing is volatile

`const volatile` is not a contradiction: `const` means **this program** may not write it, `volatile` means
it can **change anyway**. A read-only status or input register is exactly that:

```cpp
const volatile std::uint32_t* const GPIOA_IDR = reinterpret_cast<const volatile std::uint32_t*>(0x40020010);
```

Read declarations from right to left, starting at the name:

| Declaration | Meaning |
| --- | --- |
| `volatile std::uint32_t* p` | pointer to volatile data (the usual register pointer) |
| `std::uint32_t* volatile p` | volatile pointer to ordinary data (the pointer itself can change, e.g. set by an ISR) |
| `volatile std::uint32_t* const p` | constant pointer to volatile data (a fixed register address) |
| `const volatile std::uint32_t* const p` | constant pointer to read-only volatile data (an input register) |

:::quiz
Which declaration is a fixed address of a register that the hardware changes and the program may write?

- [ ] `std::uint32_t* volatile REG`
- [x] `volatile std::uint32_t* const REG`
- [ ] `const volatile std::uint32_t* REG`
- [ ] `const std::uint32_t* volatile REG`

The data is volatile (hardware changes it) and writable, and the pointer is `const` (the address never
changes). The first option makes the pointer volatile and the data ordinary, the reverse of what is needed.
:::

:::quiz
Why would a register be declared `const volatile`?

- [ ] It cannot be: `const` and `volatile` contradict each other
- [x] It is read-only to software but changed by hardware, like an input data or status register
- [ ] So that the compiler can place it in flash
- [ ] To make reads atomic

`const` stops the program from writing it (a compile error instead of a silently ignored write to a
read-only register), and `volatile` makes every read actually happen.
:::

## The meanings of static

`static` means different things depending on where it appears. Interviewers ask for all of them:

| Where | Meaning |
| --- | --- |
| Namespace (file) scope variable or function | **internal linkage**: visible only in this translation unit (the modern C++ alternative is an unnamed `namespace { }`) |
| Block (function) scope variable | **static storage duration**: one instance that lives for the whole program, initialized the first time control passes through the declaration |
| Class member variable | one instance shared by all objects of the class; needs one definition (or `inline` / `constexpr`, since C++17) |
| Class member function | no `this`; can be used as a plain function pointer, e.g. for a C callback or an ISR trampoline |

A function-local static with a **dynamic** initializer gets a hidden guard flag, and since C++11 its
initialization is thread-safe ("magic statics"), which on GCC calls `__cxa_guard_acquire`. On bare metal
without threads, teams often build with `-fno-threadsafe-statics` to remove that code. A local static with
a constant initializer (`static int calls = 0;`) needs no guard: it is in `.bss` or `.data` from the start.

```cpp run
#include <cstdio>

namespace {
int file_private = 10;              // internal linkage: invisible to other .cpp files
}

static int helper() { return 1; }   // also internal linkage

int next_id() {
    static int id = 0;              // one instance for the whole program, zero-initialized before main
    return ++id;
}

struct Sensor {
    static int count;               // declaration: one counter shared by all Sensor objects
    Sensor() { ++count; }
};
int Sensor::count = 0;              // the one definition (or write `static inline int count = 0;` in the class)

int main() {
    const int first = next_id();    // separate statements: the order of evaluation of
    const int second = next_id();   // function arguments is unspecified
    const int third = next_id();
    std::printf("%d %d %d\n", first, second, third);
    Sensor a, b, c;
    std::printf("sensors: %d\n", Sensor::count);
    std::printf("%d\n", file_private + helper());
}
```

```output
1 2 3
sensors: 3
11
```

:::quiz
What does this print?

```cpp
int f() {
    static int n = 5;
    n += 2;
    return n;
}
int main() { f(); f(); std::cout << f() << '\n'; }
```

- [ ] `7`
- [x] `11`
- [ ] `5`
- [ ] `9`

`n` is initialized once, to 5, and keeps its value between calls: 7, 9, 11.
:::

:::quiz
A header contains `const int kBufferSize = 64;` and is included in ten `.cpp` files. What happens in C++?

- [ ] Linker error: multiple definitions of `kBufferSize`
- [x] It links: a namespace-scope `const` variable has internal linkage in C++, so each file has its own (usually folded away)
- [ ] It links only if it is declared `extern`
- [ ] Each file shares one copy in `.data`

This is a C/C++ difference: in C the same line in a header is a multiple-definition error at link time (or
a "tentative definition" mess); in C++ `const` at namespace scope implies internal linkage. In modern C++
write `inline constexpr int kBufferSize = 64;` to have exactly one entity.
:::

## extern, linkage and storage duration

- **Declaration vs definition**: `extern int g_errors;` (in a header) declares; `int g_errors = 0;` (in
  exactly one `.cpp`) defines. Two definitions is a linker error; zero is an "undefined reference".
- **Linkage** is about names across translation units: **external** (visible to the linker everywhere),
  **internal** (`static` or unnamed namespace, one TU), **none** (locals).
- **Storage duration** is about lifetime: **static** (globals, `static` locals, class statics: the whole
  program), **automatic** (locals: the enclosing block), **dynamic** (`new`/`malloc`: until freed),
  **thread** (`thread_local`).
- `extern "C"` turns off C++ name mangling so C code, assembly startup files and the vector table can refer
  to a function by its plain name. ISR handlers in a C++ file need it, or the weak default handler stays
  linked in.

:::quiz
An ISR is written in a `.cpp` file as `void USART1_IRQHandler() { ... }`, but when the interrupt fires, the
default handler (an infinite loop) runs instead. What is the most likely cause?

- [ ] The function needs to be `static`
- [x] C++ name mangling: the vector table refers to `USART1_IRQHandler`, but the C++ function's symbol has a mangled name, so the weak default stays linked; declare it `extern "C"`
- [ ] ISRs cannot be written in C++
- [ ] The function needs `volatile`

The startup file (assembly or C) declares weak symbols with plain C names. A C++ function gets a mangled
name like `_Z17USART1_IRQHandlerv`, which doesn't override anything. `extern "C"` fixes it; making it
`static` would make it worse.
:::

## Where things live

| Object | Section | Lives in |
| --- | --- | --- |
| Code (every function), the vector table | `.text` (`.isr_vector`) | flash |
| `const` / `constexpr` globals with constant initializers, string literals | `.rodata` | flash |
| Globals and statics with a non-zero initializer: `int g = 5;` | `.data` | RAM, with its initial values stored in flash and **copied at startup** |
| Globals and statics without an initializer or initialized to zero | `.bss` | RAM, **zeroed at startup**, takes no flash |
| Local variables, function arguments, return addresses | stack | RAM |
| `new`, `malloc` | heap | RAM (many embedded projects have no heap at all) |

The consequences interviewers check: a big zero-initialized buffer costs RAM but **no flash**; a big
`.data` array costs **both**; a `const` lookup table costs **only flash** (unless you forget `const`, in
which case it is copied into RAM at every boot). On many MCUs, flash reads are slower than RAM, which is
why some teams put hot tables in RAM on purpose.

:::quiz
On a Cortex-M, which of these globals uses **both** flash and RAM?

- [ ] `std::uint8_t rx_buffer[1024];`
- [x] `int calibration[4] = {12, -3, 7, 0};`
- [ ] `const std::uint16_t sine_table[256] = { /* values */ };`
- [ ] `static int error_count = 0;`

`calibration` is in `.data`: it lives in RAM, and its initial values are stored in flash and copied at
reset. The buffer and the zero-initialized counter are in `.bss` (RAM only); the `const` table is in
`.rodata` (flash only).
:::

:::quiz
Where does the string `"hello"` in `const char* msg = "hello";` live (as a global, on an MCU), and where
does `msg` live?

- [ ] Both in `.data`
- [x] The characters in `.rodata` (flash); the pointer `msg` in `.data` (it points to a non-null address)
- [ ] The characters on the stack; `msg` in `.bss`
- [ ] Both in `.rodata`

String literals are read-only arrays in `.rodata`. `msg` itself is a non-const pointer with a non-zero
initializer, so it is in `.data`. `const char* const msg` would put the pointer in `.rodata` too, and
`const char msg[] = "hello";` avoids the pointer altogether.
:::

## What happens before main

On a Cortex-M, from power-on:

1. The core reads the **initial stack pointer** from address 0 of the vector table and the **reset vector**
   from address 4, and jumps to `Reset_Handler`.
2. `Reset_Handler` (from the startup file) **copies `.data`** from its load address in flash to RAM, using
   linker symbols such as `_sidata`, `_sdata`, `_edata`.
3. It **zeroes `.bss`** (`_sbss` to `_ebss`).
4. It usually calls `SystemInit()` to set up clocks (and enables the FPU if there is one).
5. It runs **static constructors**: dynamic initialization of globals, via `__libc_init_array` (which walks
   `.init_array`).
6. It calls `main()`. On bare metal, `main` should never return; if it does, the startup code usually loops
   forever.

That is why a global object's constructor can't rely on clocks configured in `main`, and why a startup
file that skips step 5 silently leaves C++ globals unconstructed. Across translation units, the order of
dynamic initialization is **unspecified**: the **static initialization order fiasco**. If `a.cpp`'s global
reads `b.cpp`'s global during construction, it may see it zero-initialized. The fixes: make it
`constexpr`/`constinit` (constant-initialized, no ordering problem), or wrap it in a function returning a
function-local static ("construct on first use").

:::quiz
Put the Cortex-M reset sequence in order: (a) zero `.bss`, (b) call `main`, (c) load SP and PC from the
vector table, (d) copy `.data` from flash, (e) run global constructors.

- [ ] c, a, d, b, e
- [x] c, d, a, e, b
- [ ] c, e, d, a, b
- [ ] d, a, c, e, b

The hardware loads SP and the reset vector, then the startup code initializes RAM (`.data` copy and `.bss`
zeroing, in either order), then constructors run, then `main`. Constructors must run after RAM init because
they may read other globals.
:::

:::quiz
`Logger g_log;` is defined in `log.cpp`, and `Config g_cfg;` in `config.cpp` calls `g_log.write(...)` from
its constructor. Sometimes it crashes at boot. What is this called, and what is a standard fix?

- [ ] A stack overflow; increase the stack size
- [ ] A race condition; add a mutex
- [x] The static initialization order fiasco; get the logger through a function with a local static (`Logger& log() { static Logger l; return l; }`) or make it constant-initialized
- [ ] Undefined behavior from `volatile`; remove it

The order of dynamic initialization across translation units is unspecified (in practice it follows the
link order, which can change when someone edits the build). Construct-on-first-use guarantees the logger is
built before the first call.
:::

## Interview answers

- **"What does `volatile` do?"** "It tells the compiler that every access to the object is a side effect, so
  it must actually perform each read and write, in order, without caching. I use it for memory-mapped
  registers and for flags shared with an interrupt. It does not make anything atomic and it doesn't order
  other memory accesses, so it's not a substitute for atomics or a mutex."
- **"Can a variable be both `const` and `volatile`?"** "Yes: a read-only hardware register. `const` stops
  my code from writing it, and `volatile` makes the compiler re-read it because the hardware changes it."
- **"What does `static` mean?"** "At file scope it gives internal linkage, so the name is private to the
  translation unit. Inside a function it gives the variable static storage duration: one instance that
  keeps its value across calls, initialized on first use. In a class it makes a member shared by all
  instances, and a static member function has no `this`."
- **"Where are global variables stored?"** "Initialized ones in `.data`, which is in RAM but has its
  initial values in flash that the startup code copies; zero or uninitialized ones in `.bss`, which the
  startup code zeroes; and `const` ones in `.rodata`, in flash. Locals are on the stack."

## Exercises

:::exercise Write the startup copy {easy}
Before `main`, the reset handler copies `.data` from flash to RAM and zeroes `.bss`. Simulate it on a small
memory model.

**Input:**

- Line 1: `ram BASE SIZE`: RAM starts at hex address `BASE` and has `SIZE` (decimal) bytes. At power-on
  every RAM byte holds `0xA5`.
- Line 2: `flash BASE BYTES`: flash starts at hex address `BASE` and holds the given bytes (hex digits, 2
  per byte).
- Line 3: `symbols SIDATA SDATA EDATA SBSS EBSS` (hex addresses): copy the bytes of `[SDATA, EDATA)` from
  flash starting at `SIDATA`, then zero `[SBSS, EBSS)`. All ranges are valid.

**Output:** the whole RAM after startup, 8 bytes per line: the line's start address as `0x` and 8 uppercase
hex digits, a colon, then the bytes as 2-digit uppercase hex separated by spaces.

```cpp starter
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string w, base, flashBase, bytes;
    std::size_t size;
    std::cin >> w >> base >> size >> w >> flashBase >> bytes;
    const std::uint32_t ramBase = static_cast<std::uint32_t>(std::stoul(base, nullptr, 16));
    std::vector<std::uint8_t> ram(size, 0xA5);
    // TODO: read the symbols, copy .data, zero .bss
    for (std::size_t i = 0; i < ram.size(); i += 8) {
        std::printf("0x%08X:", static_cast<unsigned>(ramBase + i));
        for (std::size_t j = i; j < i + 8 && j < ram.size(); ++j) std::printf(" %02X", static_cast<unsigned>(ram[j]));
        std::printf("\n");
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

std::uint32_t hex(const std::string& s) { return static_cast<std::uint32_t>(std::stoul(s, nullptr, 16)); }

int main() {
    std::string w, base, flashBase, bytes;
    std::size_t size;
    std::cin >> w >> base >> size >> w >> flashBase >> bytes;
    const std::uint32_t ramBase = hex(base), romBase = hex(flashBase);
    std::vector<std::uint8_t> ram(size, 0xA5), rom;
    for (std::size_t i = 0; i + 1 < bytes.size(); i += 2) rom.push_back(static_cast<std::uint8_t>(hex(bytes.substr(i, 2))));
    std::string s1, s2, s3, s4, s5;
    std::cin >> w >> s1 >> s2 >> s3 >> s4 >> s5;
    const std::uint32_t sidata = hex(s1), sdata = hex(s2), edata = hex(s3), sbss = hex(s4), ebss = hex(s5);

    // What Reset_Handler does, with addresses translated to indices into our arrays.
    std::uint32_t src = sidata;
    for (std::uint32_t dst = sdata; dst < edata; ++dst, ++src) ram[dst - ramBase] = rom[src - romBase];
    for (std::uint32_t dst = sbss; dst < ebss; ++dst) ram[dst - ramBase] = 0;

    for (std::size_t i = 0; i < ram.size(); i += 8) {
        std::printf("0x%08X:", static_cast<unsigned>(ramBase + i));
        for (std::size_t j = i; j < i + 8 && j < ram.size(); ++j) std::printf(" %02X", static_cast<unsigned>(ram[j]));
        std::printf("\n");
    }
}
```

```hint
The real code is two loops over word pointers: `while (dst < &_edata) *dst++ = *src++;` and
`while (dst < &_ebss) *dst++ = 0;`. Here, translate each address to an index by subtracting the base.
```

```stdin
ram 20000000 16
flash 08000000 0000000001020304DEADBEEF
symbols 08000004 20000000 20000008 20000008 2000000C
```

```expected
0x20000000: 01 02 03 04 DE AD BE EF
0x20000008: 00 00 00 00 A5 A5 A5 A5
```

```stdin
ram 20000100 12
flash 00000000 11223344
symbols 00000000 20000100 20000100 20000104 2000010A
```

```expected hidden
0x20000100: A5 A5 A5 A5 00 00 00 00
0x20000108: 00 00 A5 A5
```
:::

:::exercise Flash and RAM budget {medium}
"How much flash and RAM does this file use?" is a real interview question. Classify simplified declarations
into sections and add up the totals.

**Input:** one declaration per line:

- `text NAME SIZE`: a function with `SIZE` bytes of code (`.text`).
- `SCOPE [static] [const|constexpr] TYPE NAME[N] [= V1 V2 ...]`: `SCOPE` is `global` or `local`; `TYPE` is
  one of `char`, `uint8_t`, `int16_t`, `uint16_t`, `int`, `uint32_t`, `float`, `double`, `uint64_t`
  (sizes 1, 1, 2, 2, 4, 4, 4, 8, 8); `[N]` is optional and makes an array of `N` elements; the initializer
  values are optional.

**Rules:** the size is the type's size times `N` (ignore alignment).

1. A `local` without `static` goes on the `stack`.
2. Otherwise, a `const` or `constexpr` object goes in `.rodata`.
3. Otherwise, if any initializer value is not `0`, it goes in `.data`.
4. Otherwise (no initializer, or all zeros) it goes in `.bss`.

**Output:** for each declaration, `NAME: SECTION SIZE`. Then `flash: F` where `F` is `.text` + `.rodata` +
`.data`, then `ram: R` where `R` is `.data` + `.bss`, then `stack: S`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "flash: 0\nram: 0\nstack: 0\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>

int main() {
    const std::map<std::string, long> sizes = {{"char", 1},     {"uint8_t", 1}, {"int16_t", 2}, {"uint16_t", 2}, {"int", 4},
                                               {"uint32_t", 4}, {"float", 4},   {"double", 8},  {"uint64_t", 8}};
    long text = 0, rodata = 0, data = 0, bss = 0, stack = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string scope;
        if (!(in >> scope)) continue;
        if (scope == "text") {
            std::string name;
            long size;
            in >> name >> size;
            text += size;
            std::cout << name << ": .text " << size << '\n';
            continue;
        }
        bool isStatic = false, isConst = false;
        std::string word;
        in >> word;
        while (word == "static" || word == "const" || word == "constexpr") {
            if (word == "static") isStatic = true;
            else isConst = true;
            in >> word;
        }
        const long elem = sizes.at(word);
        std::string name;
        in >> name;
        long count = 1;
        if (auto br = name.find('['); br != std::string::npos) {
            count = std::stol(name.substr(br + 1));
            name = name.substr(0, br);
        }
        bool nonZero = false;
        if (in >> word && word == "=")
            for (std::string v; in >> v;)
                if (std::stod(v) != 0) nonZero = true;
        const long size = elem * count;
        std::string section;
        if (scope == "local" && !isStatic) { section = "stack"; stack += size; }
        else if (isConst) { section = ".rodata"; rodata += size; }
        else if (nonZero) { section = ".data"; data += size; }
        else { section = ".bss"; bss += size; }
        std::cout << name << ": " << section << ' ' << size << '\n';
    }
    std::cout << "flash: " << text + rodata + data << '\n';
    std::cout << "ram: " << data + bss << '\n';
    std::cout << "stack: " << stack << '\n';
}
```

```hint
`.data` is counted in both totals: it occupies RAM at run time and its initial values occupy flash.
```

```hint
Read the qualifiers in a loop until you hit a word that is not `static`, `const` or `constexpr`; that word
is the type.
```

```stdin
text main 412
text uart_isr 96
global uint8_t rx_buf[256]
global int error_count = 0
global int calib[4] = 12 -3 7 0
global const uint16_t sine[64] = 0 804 1608
local static uint32_t calls
local char line[80]
local int i = 3
```

```expected
main: .text 412
uart_isr: .text 96
rx_buf: .bss 256
error_count: .bss 4
calib: .data 16
sine: .rodata 128
calls: .bss 4
line: stack 80
i: stack 4
flash: 652
ram: 280
stack: 84
```

```stdin
global double gain = 1.5
global static constexpr float k[2] = 0 0
local static const int lut[3] = 1 2 3
local static double acc = 0.0
global float zero[10] = 0 0.0 0
local const int n = 5
```

```expected hidden
gain: .data 8
k: .rodata 8
lut: .rodata 12
acc: .bss 8
zero: .bss 40
n: stack 4
flash: 28
ram: 56
stack: 4
```
:::

:::exercise Static initialization order {hard}
Simulate how C++ initializes globals, to see the static initialization order fiasco happen and how
construct-on-first-use fixes it.

**Input:** a program description, one item per line:

- `tu NAME`: starts a translation unit; the following variable lines belong to it.
- `const VAR = EXPR`: a constant-initialized global (like `constexpr`): ready before any dynamic
  initialization. Its `EXPR` uses only integers.
- `dyn VAR = EXPR`: a global with a dynamic initializer (a constructor call).
- `fn VAR = EXPR`: a function-local static, `VAR()`, initialized the first time it is read.
- `link TU1 TU2 ...`: the last line, the link order.

`EXPR` is one or more terms separated by ` + `; a term is an integer or a variable name (from any TU).
Variable names are unique.

**Simulation:** all variables start zero-initialized. First every `const` gets its value (no output). Then
dynamic initialization runs the `dyn` variables, TU by TU in **link** order, and within a TU in definition
order. To initialize a variable, evaluate its terms left to right:

- an integer is itself; a `const` is its value; an already initialized `dyn` or `fn` is its value;
- a `dyn` that is not initialized yet contributes `0`, and prints `warning: A reads B before it is
  initialized` (where `A` is the variable being initialized);
- a `fn` that is not initialized yet is initialized right now (recursively), and then contributes its value;
- a `fn` that is **already being initialized** (a cycle) contributes `0` and prints
  `error: recursive initialization of B`.

When a `dyn` finishes print `init A = VALUE`; when a `fn` finishes print `init A = VALUE (first use)`.
After dynamic initialization, print `main` and then each variable in input order as `A = VALUE`, or
`A = (never used)` for a `fn` that was never initialized.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "main\n";
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Var {
    std::string kind, name, tu;
    std::vector<std::string> terms;
    long long value = 0;
    bool done = false, busy = false;
};

std::vector<Var> vars;
std::map<std::string, std::size_t> byName;

bool isNumber(const std::string& t) { return !t.empty() && (std::isdigit(static_cast<unsigned char>(t[0])) || t[0] == '-'); }

long long init(Var& v);

long long read(Var& reader, const std::string& term) {
    if (isNumber(term)) return std::stoll(term);
    Var& w = vars[byName.at(term)];
    if (w.done) return w.value;
    if (w.kind == "dyn") {
        std::cout << "warning: " << reader.name << " reads " << w.name << " before it is initialized\n";
        return 0;
    }
    if (w.busy) {
        std::cout << "error: recursive initialization of " << w.name << '\n';
        return 0;
    }
    return init(w);
}

long long init(Var& v) {
    v.busy = true;
    long long sum = 0;
    for (const std::string& t : v.terms) sum += read(v, t);
    v.busy = false;
    v.done = true;
    v.value = sum;
    std::cout << "init " << v.name << " = " << sum << (v.kind == "fn" ? " (first use)" : "") << '\n';
    return sum;
}

int main() {
    std::string line, tu;
    std::vector<std::string> link;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "tu") { in >> tu; continue; }
        if (kind == "link") {
            for (std::string t; in >> t;) link.push_back(t);
            continue;
        }
        Var v;
        v.kind = kind;
        v.tu = tu;
        std::string eq;
        in >> v.name >> eq;
        for (std::string t; in >> t;)
            if (t != "+") v.terms.push_back(t);
        byName[v.name] = vars.size();
        vars.push_back(v);
    }
    for (Var& v : vars)
        if (v.kind == "const") {
            for (const std::string& t : v.terms) v.value += std::stoll(t);
            v.done = true;
        }
    for (const std::string& t : link)
        for (Var& v : vars)
            if (v.tu == t && v.kind == "dyn") init(v);
    std::cout << "main\n";
    for (const Var& v : vars) {
        std::cout << v.name << " = ";
        if (v.done) std::cout << v.value << '\n';
        else std::cout << "(never used)\n";
    }
}
```

```hint
Keep two flags per variable: `done` and `busy` (currently being initialized). A `fn` read while `busy` is
the cycle case. Recursion mirrors what really happens: the first call to `VAR()` runs its initializer
in the middle of whoever called it.
```

```hint
Dynamic initialization order depends only on the link order and the order of definitions inside each TU,
not on the order the TUs appear in the input.
```

```stdin
tu config.cpp
dyn cfg_size = log_level + 100
tu log.cpp
const log_base = 3
dyn log_level = log_base + 2
link config.cpp log.cpp
```

```expected
warning: cfg_size reads log_level before it is initialized
init cfg_size = 100
init log_level = 5
main
cfg_size = 100
log_base = 3
log_level = 5
```

```stdin
tu config.cpp
dyn cfg_size = log_level + 100
tu log.cpp
const log_base = 3
dyn log_level = log_base + 2
link log.cpp config.cpp
```

```expected
init log_level = 5
init cfg_size = 105
main
cfg_size = 105
log_base = 3
log_level = 5
```

```stdin
tu a.cpp
dyn a1 = b1 + logger
dyn a2 = a1 + 1
tu b.cpp
fn logger = 40 + 2
dyn b1 = logger + 1
fn unused = 7
link a.cpp b.cpp
```

```expected hidden
warning: a1 reads b1 before it is initialized
init logger = 42 (first use)
init a1 = 42
init a2 = 43
init b1 = 43
main
a1 = 42
a2 = 43
logger = 42
b1 = 43
unused = (never used)
```

```stdin
tu x.cpp
fn p = q + 1
fn q = p + 10
dyn start = p
const k = -5 + 2
dyn self = self + k
link x.cpp
```

```expected hidden
error: recursive initialization of p
init q = 10 (first use)
init p = 11 (first use)
init start = 11
warning: self reads self before it is initialized
init self = -3
main
p = 11
q = 10
start = 11
k = -3
self = -3
```
:::

Go deeper: [volatile and fixed-width integers](#/learn/rt-embedded-cpp/volatile-and-integers),
[Freestanding C++](#/learn/rt-embedded-cpp/freestanding-cpp) and
[Objects, polymorphism and initialization](#/learn/iv-cpp-language-questions/objects-polymorphism-and-initialization).
