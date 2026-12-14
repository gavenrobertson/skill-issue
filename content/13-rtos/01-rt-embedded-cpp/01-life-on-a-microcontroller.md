---
title: Life on a Microcontroller
summary: What is different about a microcontroller, how this track simulates one, flash versus RAM, the memory map, the vector table, startup code, and the linker sections .text, .rodata, .data and .bss.
---

## A computer without a computer around it

The programs you have written so far run on top of an operating system. Linux loads your executable from
disk, gives it gigabytes of virtual memory, catches it if it dereferences `nullptr`, and cleans up when it
exits. A **microcontroller** (MCU) has none of that. A typical part such as an ARM Cortex-M4 based chip has:

- a CPU core running at tens or a few hundred MHz,
- **flash** memory, from 16 KB to a few MB, which holds the program and constant data and survives power-off,
- **SRAM**, from 2 KB to a few hundred KB, which holds everything that changes and is lost at power-off,
- **peripherals** (GPIO pins, timers, UARTs, ADCs, DMA controllers) that the CPU controls by reading and
  writing special addresses called **registers**,
- no MMU in most parts (some have an MPU that can protect regions, but there is no virtual memory), so a
  pointer is a physical address,
- no operating system, or a small **RTOS** (real-time operating system) such as FreeRTOS or Zephyr that is
  linked into your program as a library.

Your program is the only thing running. `main` must never return, because there is nothing to return
to. Memory is so scarce that a 4 KB buffer may be a design decision, and the hardware has hard timing
requirements: a motor controller that computes the next PWM duty cycle 50 microseconds late can destroy
the motor.

## How this track works without hardware

The programs on this site run in a sandbox on an x86-64 Linux server that reads stdin and writes stdout.
There is no microcontroller, no real timer and no register to poke. So in this track **you build the
machinery yourself** and drive it with simulation:

- **Simulated registers**: a block of `volatile std::uint32_t` backed by an ordinary array plays the role of
  a peripheral, and your code reads and writes it exactly as it would read and write hardware.
- **Simulated time**: a tick counter that your program advances, never the wall clock. A script on stdin
  says "tick", "interrupt fires", "task blocks"; your simulator applies precise rules and prints what
  happened, so every exercise has one correct answer.
- **Real target code in plain fences**: when the lesson shows FreeRTOS, Zephyr, CMSIS or Cortex-M
  assembly, it is in a fence without a Run button, because it cannot execute here. The concepts and the
  data structures are the same as in your simulations.

> **Note:** This is also how professional firmware teams test: the logic of drivers, protocol stacks and
> schedulers is compiled for the host and driven with fake registers and fake time, long before it runs on
> a board. You will see this again in the later modules.

## The memory map

On a 32-bit MCU, one address space covers everything. A Cortex-M part's map typically looks like this (the
exact addresses come from the chip's reference manual; these are the conventional regions of the ARMv7-M
architecture and the values of a common STM32 part):

| Address range | What lives there |
| --- | --- |
| `0x0000_0000` ... | boot alias: flash (or system memory) is mapped here at reset |
| `0x0800_0000` ... | on-chip flash on STM32 parts (your code and constants) |
| `0x2000_0000` ... | on-chip SRAM (variables, stacks, heap if any) |
| `0x4000_0000` ... | peripheral registers (GPIO, timers, UART, ...) |
| `0xE000_0000` ... | the **Private Peripheral Bus**: SysTick, NVIC, SCB, debug, inside the core |

Reading address `0x4002_0014` does not read memory: it reads the output data register of a GPIO port, and
the value you get reflects the voltage on pins. That is **memory-mapped I/O**, and the next lessons are
mostly about doing it correctly.

## Where your variables go: linker sections

The compiler puts every function and object into a named **section**, and the **linker** places sections
into memory regions according to a **linker script**. Four sections matter most:

| Section | Contents | Stored in | Lives at run time in |
| --- | --- | --- | --- |
| `.text` | machine code | flash | flash (executed in place) |
| `.rodata` | `const` objects, string literals, lookup tables | flash | flash |
| `.data` | globals and statics with a **nonzero** initial value | flash (the initial values) | RAM |
| `.bss` | globals and statics that are zero-initialized | nowhere (only its size is recorded) | RAM |

The interesting one is `.data`. `int counter = 42;` must be in RAM because it can change, but RAM is empty
at power-on. So the linker stores the initial value `42` in flash (the **load address**, LMA) and assigns
the variable a RAM address (the **virtual** or run address, VMA). Something has to copy it before `main`
runs. `.bss` needs no copy: it just has to be filled with zeros.

```cpp
std::uint32_t boot_count;              // .bss    (zero-initialized, RAM)
std::uint32_t baud = 115200;           // .data   (RAM; the value 115200 is also stored in flash)
const std::uint8_t gamma_table[256] = {/* ... */}; // .rodata (flash only, costs no RAM)
static char rx_buffer[512];            // .bss    (512 bytes of RAM)

void blink() { /* ... */ }             // .text   (flash)
```

> **Tip:** `const` matters for RAM. A lookup table declared `const` (or `constexpr`) stays in flash. Drop the
> `const` and it moves to `.data`: it now costs its size twice, once in flash for the initial values and
> once in RAM, plus startup time to copy it.

A fragment of a GNU linker script shows how this is expressed:

```text
MEMORY
{
  FLASH (rx)  : ORIGIN = 0x08000000, LENGTH = 256K
  RAM   (rwx) : ORIGIN = 0x20000000, LENGTH = 64K
}

SECTIONS
{
  .isr_vector : { KEEP(*(.isr_vector)) } > FLASH
  .text       : { *(.text*) } > FLASH
  .rodata     : { *(.rodata*) } > FLASH
  _sidata = LOADADDR(.data);
  .data : { _sdata = .; *(.data*) _edata = .; } > RAM AT > FLASH
  .bss  : { _sbss = .;  *(.bss*) *(COMMON) _ebss = .; } > RAM
}
```

`> RAM AT > FLASH` is the VMA/LMA split. The symbols `_sidata`, `_sdata`, `_edata`, `_sbss` and `_ebss`
are not variables; they are addresses the startup code uses to find what to copy and what to clear. If the
sections don't fit, the link fails with a message like `region 'RAM' overflowed by 1024 bytes`, which on a
microcontroller is a normal day.

## The vector table and the reset sequence

When a Cortex-M core comes out of reset, it does not jump to `main`. It reads the **vector table**, a table
of 32-bit words at the start of flash:

| Word | Contents |
| --- | --- |
| 0 | the **initial value of the main stack pointer** (MSP), usually the end of RAM |
| 1 | address of `Reset_Handler` |
| 2 | NMI handler |
| 3 | HardFault handler |
| 4, 5, 6 | MemManage, BusFault, UsageFault handlers (ARMv7-M) |
| 7 to 10 | reserved |
| 11 | SVCall handler |
| 12 | DebugMonitor handler |
| 13 | reserved |
| 14 | PendSV handler |
| 15 | SysTick handler |
| 16 and up | external interrupts (IRQ0, IRQ1, ...) defined by the chip vendor |

The core loads word 0 into SP, loads word 1 into PC, and starts executing `Reset_Handler`. Cortex-M only
executes Thumb instructions, so every handler address in the table has **bit 0 set** (the "Thumb bit"); a
function at `0x0800_0400` appears as `0x0800_0401`. A table entry with bit 0 clear makes the core fault
when it tries to use it. The toolchain sets the bit for you when the table is written in C or C++ as an
array of function pointers.

The reset handler (from the vendor's startup file, in assembly or C) does what the language promises
before `main`:

```c
extern uint32_t _sidata, _sdata, _edata, _sbss, _ebss;

void Reset_Handler(void) {
    uint32_t *src = &_sidata, *dst = &_sdata;
    while (dst < &_edata) *dst++ = *src++;   // copy .data initial values from flash to RAM
    for (dst = &_sbss; dst < &_ebss;) *dst++ = 0;  // zero .bss
    SystemInit();                            // clocks, flash wait states (vendor code)
    __libc_init_array();                     // run C++ static constructors (.init_array)
    main();
    for (;;) {}                              // main must not return; trap if it does
}
```

This is why a global with a constructor costs something: its constructor runs from `__libc_init_array`
before `main`. It is also why reading a global before the copy loop (in code called from `SystemInit`, say)
gives garbage.

The same sequence, simulated with arrays standing in for flash and RAM:

```cpp run
#include <array>
#include <cstdint>
#include <cstdio>

// A tiny "chip": 8 words of flash and 8 words of RAM.
std::array<std::uint32_t, 8> flash = {0x11, 0x22, 0x33, 0xA, 0xB, 0, 0, 0};
std::array<std::uint32_t, 8> ram = {0xDEAD, 0xBEEF, 0xDEAD, 0xBEEF, 0xDEAD, 0xBEEF, 0xDEAD, 0xBEEF};

// What the linker would tell us (word indices instead of addresses).
constexpr std::size_t sidata = 3;  // .data initial values start here in flash
constexpr std::size_t sdata = 0, edata = 2;  // .data occupies RAM words [0, 2)
constexpr std::size_t sbss = 2, ebss = 5;    // .bss occupies RAM words [2, 5)

void dump(const char* when) {
    std::printf("%-6s", when);
    for (std::uint32_t w : ram) std::printf(" %04X", static_cast<unsigned>(w));
    std::printf("\n");
}

int main() {
    dump("reset");
    for (std::size_t i = sdata; i < edata; ++i) ram[i] = flash[sidata + (i - sdata)];
    dump("copy");
    for (std::size_t i = sbss; i < ebss; ++i) ram[i] = 0;
    dump("zero");
}
```

```output
reset  DEAD BEEF DEAD BEEF DEAD BEEF DEAD BEEF
copy   000A 000B DEAD BEEF DEAD BEEF DEAD BEEF
zero   000A 000B 0000 0000 0000 BEEF DEAD BEEF
```

The words after `.bss` are still garbage: that is free RAM, used by the heap (if there is one) and the
stack, which on Cortex-M grows **downward** from the initial SP at the top of RAM.

## Flash is not RAM

Flash is read like memory, but it cannot be written like memory. Writing requires unlocking a controller,
erasing a whole **sector** or **page** (setting all its bits to 1; this takes milliseconds) and then
programming words (which can only turn 1 bits into 0 bits). Flash also wears out after a limited number of
erase cycles (often specified as about 10,000 to 100,000). So you never put a variable that changes often
in flash, and storing settings across power-off needs a careful scheme.

Reading flash can also be slower than the CPU: at high clock speeds the core waits for **wait states**,
which caches and prefetch buffers hide most of the time. That matters later, when we try to bound
execution time.

:::quiz
Which of these globals occupies RAM **and** flash?

- [ ] `std::uint32_t errors;`
- [x] `std::uint32_t retries = 3;`
- [ ] `const std::uint32_t limit = 10;` at namespace scope
- [ ] `static std::uint8_t buffer[64];`

`retries` has a nonzero initial value, so it is in `.data`: RAM at run time plus a flash copy of the
initial value. `errors` and `buffer` are zero-initialized `.bss` (RAM only), and `limit` is constant, so it
lives in flash (or is folded into the code entirely).
:::

:::quiz
A Cortex-M vector table entry for a handler located at `0x08001230` should contain:

- [ ] `0x08001230`
- [x] `0x08001231`
- [ ] `0x20001230`
- [ ] the handler's first instruction

Cortex-M executes only Thumb code, and vector table entries must have bit 0 set to say so. The toolchain
does this automatically when the table is built from function pointers.
:::

:::exercise Section budget {easy}
A linker map lists every symbol with its section and size. Compute how much flash and RAM the program
needs and whether it fits.

**Input:** the first line is `flash F ram R stack S`: the flash and RAM sizes in bytes and the stack size
reserved in RAM. Each following line is `NAME SECTION SIZE` where `SECTION` is one of `.text`, `.rodata`,
`.data` or `.bss`.

**Rules:** flash used = `.text + .rodata + .data` (the initial values of `.data` live in flash). RAM used =
`.data + .bss + stack`. Percentages are `used * 100 / size`, rounded down.

**Output:**

```text
.text T
.rodata O
.data D
.bss B
flash U/F bytes (P%)
ram U/R bytes (P%)
```

followed by `ERROR flash overflowed by N bytes` and/or `ERROR ram overflowed by N bytes` (flash first) for
each region that does not fit, or `OK` if both fit.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    long flash = 0, ram = 0, stack = 0;
    std::cin >> word >> flash >> word >> ram >> word >> stack;
    std::string name, section;
    long size;
    while (std::cin >> name >> section >> size) {
        // add size to the right section total
    }
    std::cout << "OK\n";
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string word;
    long flash = 0, ram = 0, stack = 0;
    std::cin >> word >> flash >> word >> ram >> word >> stack;
    long text = 0, rodata = 0, data = 0, bss = 0;
    std::string name, section;
    long size;
    while (std::cin >> name >> section >> size) {
        if (section == ".text") text += size;
        else if (section == ".rodata") rodata += size;
        else if (section == ".data") data += size;
        else if (section == ".bss") bss += size;
    }
    long flashUsed = text + rodata + data, ramUsed = data + bss + stack;
    std::cout << ".text " << text << "\n.rodata " << rodata << "\n.data " << data << "\n.bss " << bss << '\n';
    std::cout << "flash " << flashUsed << '/' << flash << " bytes (" << flashUsed * 100 / flash << "%)\n";
    std::cout << "ram " << ramUsed << '/' << ram << " bytes (" << ramUsed * 100 / ram << "%)\n";
    bool ok = true;
    if (flashUsed > flash) { std::cout << "ERROR flash overflowed by " << flashUsed - flash << " bytes\n"; ok = false; }
    if (ramUsed > ram) { std::cout << "ERROR ram overflowed by " << ramUsed - ram << " bytes\n"; ok = false; }
    if (ok) std::cout << "OK\n";
}
```

```hint
`.data` is counted twice: once in flash (its initial values) and once in RAM.
```

```stdin
flash 65536 ram 20480 stack 2048
main .text 1200
uart_isr .text 340
gamma_table .rodata 256
banner .rodata 40
baud .data 4
config .data 32
rx_buffer .bss 512
tick_count .bss 4
```

```expected
.text 1540
.rodata 296
.data 36
.bss 516
flash 1872/65536 bytes (2%)
ram 2600/20480 bytes (12%)
OK
```

```stdin
flash 16384 ram 4096 stack 1024
app .text 14000
fonts .rodata 2048
lut .data 512
frame .bss 2600
```

```expected
.text 14000
.rodata 2048
.data 512
.bss 2600
flash 16560/16384 bytes (101%)
ram 4136/4096 bytes (100%)
ERROR flash overflowed by 176 bytes
ERROR ram overflowed by 40 bytes
```

```stdin
flash 8192 ram 1024 stack 1024
tiny .text 100
```

```expected hidden
.text 100
.rodata 0
.data 0
.bss 0
flash 100/8192 bytes (1%)
ram 1024/1024 bytes (100%)
OK
```
:::

:::exercise Vector table decoder {medium}
Decode and sanity-check a Cortex-M (ARMv7-M) vector table read from the start of a flash image.

**Input:** whitespace-separated 32-bit words in hex (`0x` prefix), in table order. There are at least 16.

**Output:** one line per word, `INDEX NAME: TEXT`. Names by index: `0 initial_sp`, `1 Reset`, `2 NMI`,
`3 HardFault`, `4 MemManage`, `5 BusFault`, `6 UsageFault`, `7`-`10` `reserved`, `11 SVCall`,
`12 DebugMon`, `13 reserved`, `14 PendSV`, `15 SysTick`, and `IRQn` for index `16 + n`.

`TEXT` is, with addresses printed as `0x` and 8 uppercase hex digits:

- for index 0: `0xXXXXXXXX`, followed by ` ERROR not 8-byte aligned` if the value is not a multiple of 8;
- for reserved entries: `0` if the word is zero, otherwise `ERROR reserved entry is 0xXXXXXXXX`;
- for every other entry: `unused` if the word is zero; `ERROR missing Thumb bit 0xXXXXXXXX` if bit 0 is
  clear; otherwise `handler at 0xXXXXXXXX` with bit 0 cleared.

Finally print `N errors` (the number of lines containing `ERROR`).

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string word;
    int index = 0;
    while (std::cin >> word) {
        std::uint32_t value = std::stoul(word, nullptr, 16);
        std::cout << index << ": " << value << '\n';
        ++index;
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

std::string name(int i) {
    static const char* names[16] = {"initial_sp", "Reset", "NMI", "HardFault", "MemManage", "BusFault", "UsageFault", "reserved",
                                    "reserved", "reserved", "reserved", "SVCall", "DebugMon", "reserved", "PendSV", "SysTick"};
    return i < 16 ? names[i] : "IRQ" + std::to_string(i - 16);
}

std::string hex(std::uint32_t v) {
    char buf[16];
    std::snprintf(buf, sizeof buf, "0x%08X", static_cast<unsigned>(v));
    return buf;
}

int main() {
    std::string word;
    int index = 0, errors = 0;
    while (std::cin >> word) {
        std::uint32_t v = static_cast<std::uint32_t>(std::stoul(word, nullptr, 16));
        std::string text;
        bool reserved = (index >= 7 && index <= 10) || index == 13;
        if (index == 0) {
            text = hex(v);
            if (v % 8 != 0) text += " ERROR not 8-byte aligned";
        } else if (reserved) {
            text = v == 0 ? "0" : "ERROR reserved entry is " + hex(v);
        } else if (v == 0) {
            text = "unused";
        } else if ((v & 1u) == 0) {
            text = "ERROR missing Thumb bit " + hex(v);
        } else {
            text = "handler at " + hex(v & ~1u);
        }
        if (text.find("ERROR") != std::string::npos) ++errors;
        std::cout << index << ' ' << name(index) << ": " << text << '\n';
        ++index;
    }
    std::cout << errors << " errors\n";
}
```

```hint
`std::snprintf(buf, sizeof buf, "0x%08X", value)` formats a 32-bit value as 8 uppercase hex digits.
Clear bit 0 with `v & ~1u`.
```

```stdin
0x20005000 0x08000189 0x08000201 0x08000203 0x08000203 0x08000203 0x08000203
0 0 0 0 0x08000205 0x08000207 0 0x08000209 0x0800020B
0x08000301 0 0x08000305
```

```expected
0 initial_sp: 0x20005000
1 Reset: handler at 0x08000188
2 NMI: handler at 0x08000200
3 HardFault: handler at 0x08000202
4 MemManage: handler at 0x08000202
5 BusFault: handler at 0x08000202
6 UsageFault: handler at 0x08000202
7 reserved: 0
8 reserved: 0
9 reserved: 0
10 reserved: 0
11 SVCall: handler at 0x08000204
12 DebugMon: handler at 0x08000206
13 reserved: 0
14 PendSV: handler at 0x08000208
15 SysTick: handler at 0x0800020A
16 IRQ0: handler at 0x08000300
17 IRQ1: unused
18 IRQ2: handler at 0x08000304
0 errors
```

```stdin
0x20004FFC 0x08000188 0x08000201 0x08000203 0 0 0
0 0x12345678 0 0 0x08000205 0 0 0x08000208 0x0800020B
```

```expected hidden
0 initial_sp: 0x20004FFC ERROR not 8-byte aligned
1 Reset: ERROR missing Thumb bit 0x08000188
2 NMI: handler at 0x08000200
3 HardFault: handler at 0x08000202
4 MemManage: unused
5 BusFault: unused
6 UsageFault: unused
7 reserved: 0
8 reserved: ERROR reserved entry is 0x12345678
9 reserved: 0
10 reserved: 0
11 SVCall: handler at 0x08000204
12 DebugMon: unused
13 reserved: 0
14 PendSV: ERROR missing Thumb bit 0x08000208
15 SysTick: handler at 0x0800020A
4 errors
```
:::
