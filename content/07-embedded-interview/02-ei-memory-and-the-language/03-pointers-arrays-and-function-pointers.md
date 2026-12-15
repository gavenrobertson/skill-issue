---
title: Pointers, Arrays and Function Pointers
summary: Day 6. Pointer arithmetic and its limits, arrays decaying to pointers, const correctness, reading any declaration, function pointers and callback or dispatch tables, void pointers and casts, dangling pointers, and pointers to memory-mapped registers.
---

Embedded code is C-shaped even when it is C++: buffers are arrays, drivers take callbacks, peripherals are
structs at fixed addresses, and interrupt vectors are an array of function pointers. Interviewers probe
this with declaration-reading puzzles (`int (*p)[10]` versus `int *p[10]`), "what's `sizeof` here?",
"what is wrong with this function?" and "design a command table". Today you make all of those quick.

## Pointer arithmetic

Adding `n` to a `T*` moves it by `n * sizeof(T)` bytes. Subtracting two pointers into the same array gives
the number of **elements** between them (a `std::ptrdiff_t`). `p[i]` is defined as `*(p + i)`.

The limits are strict: a pointer may point to any element of an array or to **one past the end**. Forming a
pointer further out (or before the start) is undefined even if you never dereference it, and
dereferencing the one-past-the-end pointer is undefined. Comparing or subtracting pointers into different
arrays is undefined too (use `std::uintptr_t` if you really need address math across objects).

```cpp run
#include <cstddef>
#include <cstdint>
#include <cstdio>

int main() {
    int a[5] = {10, 20, 30, 40, 50};
    int* p = a + 1;                                    // the array decays to &a[0]
    std::printf("*(p + 2) = %d, p[-1] = %d\n", *(p + 2), p[-1]);
    int* end = a + 5;                                  // one past the end: fine to form and compare
    std::printf("elements from p to end: %td\n", end - p);

    std::uint32_t words[4] = {};
    auto* w = words;
    auto* bytes = reinterpret_cast<unsigned char*>(words);
    std::printf("w + 1 is %td bytes after w; bytes + 1 is %td byte after\n",
                reinterpret_cast<unsigned char*>(w + 1) - bytes, (bytes + 1) - bytes);

    std::printf("sizeof a = %zu, sizeof &a[0] = %zu\n", sizeof a, sizeof &a[0]);
    std::printf("&a + 1 is %td bytes after a\n",
                reinterpret_cast<const char*>(&a + 1) - reinterpret_cast<const char*>(a));
}
```

```output
*(p + 2) = 40, p[-1] = 10
elements from p to end: 4
w + 1 is 4 bytes after w; bytes + 1 is 1 byte after
sizeof a = 20, sizeof &a[0] = 8
&a + 1 is 20 bytes after a
```

`&a` has type `int (*)[5]`, "pointer to an array of 5 ints", so `&a + 1` jumps over the whole array.

:::quiz
What does this print?

```cpp
int a[] = {1, 2, 3, 4, 5};
int* p = a + 1;
std::cout << *(p + 2) << ' ' << p[-1] << ' ' << *p + 5 << '\n';
```

- [x] `4 1 7`
- [ ] `3 1 7`
- [ ] `4 1 2`
- [ ] Undefined behavior because of `p[-1]`

`p` points to `a[1]` (2). `*(p + 2)` is `a[3]` (4), `p[-1]` is `a[0]` (1, legal because it stays inside
the array), and `*p + 5` is `2 + 5` because `*` binds tighter than `+`.
:::

:::quiz
`volatile std::uint32_t* reg = reinterpret_cast<volatile std::uint32_t*>(0x40021000);`. What address does
`reg + 3` point to?

- [ ] `0x40021003`
- [x] `0x4002100C`
- [ ] `0x40021030`
- [ ] `0x40021018`

Pointer arithmetic is scaled by the size of the pointed-to type: 3 × 4 bytes = 12 = `0xC`. This is exactly
how a register offset of `0x0C` maps to index 3 in an array of 32-bit registers.
:::

## Arrays decay to pointers

In almost every expression an array converts to a pointer to its first element, and an array **parameter**
is really a pointer parameter. So inside a function, `sizeof` gives the pointer size and the length is
lost:

```cpp
void fill(std::uint8_t buf[64]) {           // really: std::uint8_t* buf; the 64 is ignored
    std::memset(buf, 0, sizeof buf);       // BUG: clears 8 bytes on a 64-bit host, 4 on Cortex-M
}
```

Fixes: pass the size separately, pass a reference to the array (`std::uint8_t (&buf)[64]`), use
`std::array<std::uint8_t, 64>&`, or a `std::span<std::uint8_t>` (C++20), which carries the size with it.
`std::size(a)` gives the element count of a real array and refuses to compile for a pointer, unlike the C
macro `sizeof(a) / sizeof(a[0])`.

The exceptions to decay: `sizeof a`, `&a`, binding to a reference, and a string literal initializing a
`char` array.

:::quiz
On a 64-bit host, what does this print?

```cpp
void f(int arr[10]) { std::cout << sizeof(arr) << ' '; }
int main() {
    int a[10];
    f(a);
    std::cout << sizeof(a) << '\n';
}
```

- [ ] `40 40`
- [x] `8 40`
- [ ] `10 10`
- [ ] `4 40`

The parameter `int arr[10]` is adjusted to `int* arr`, so `sizeof` gives the pointer size (8 here, 4 on a
32-bit MCU). GCC warns about exactly this (`-Wsizeof-array-argument`).
:::

:::quiz
On a 64-bit host, what does `std::cout << sizeof s << ' ' << sizeof t << ' ' << std::strlen(t);` print,
with `char s[] = "abc";` and `const char* t = "abc";`?

- [x] `4 8 3`
- [ ] `3 8 3`
- [ ] `4 4 3`
- [ ] `3 3 3`

`s` is an array of 4 `char`s including the terminating `'\0'`. `t` is a pointer (8 bytes). `strlen` stops
before the terminator. Note that in C++ the pointer must be `const char*`: a string literal is a `const`
array, and `char* t = "abc";` is ill-formed (C allows it).
:::

:::quiz
On a 64-bit host, `int m[3][4];`. What are `sizeof(m[0])` and `&m[1][0] - &m[0][0]`?

- [ ] `8` and `1`
- [x] `16` and `4`
- [ ] `48` and `4`
- [ ] `16` and `1`

`m` is an array of 3 arrays of 4 `int`s, stored row by row. `m[0]` is a whole row (16 bytes), and the
first element of row 1 is 4 elements after the first element of row 0.
:::

## const correctness and reading declarations

Read a declaration **from the name outward, right to left**, going right first when there are `[]` or
`()`, and left after a closing parenthesis. `const` applies to what is on its left, or to what is on its
right if there is nothing on its left.

| Declaration | Read as |
| --- | --- |
| `const int* p` / `int const* p` | `p` is a pointer to a `const int`: `*p = 1` is an error, `p++` is fine |
| `int* const p` | `p` is a `const` pointer to `int`: `*p = 1` is fine, `p++` is an error |
| `const int* const p` | `const` pointer to `const int`: neither |
| `int* p[10]` | `p` is an array of 10 pointers to `int` |
| `int (*p)[10]` | `p` is a pointer to an array of 10 `int`s |
| `int (*fp)(int)` | `fp` is a pointer to a function taking `int` and returning `int` |
| `int* (*fp)(int)` | pointer to a function taking `int` and returning `int*` |
| `void (*table[4])(int)` | an array of 4 pointers to functions taking `int` and returning `void` |
| `void (*signal(int, void (*)(int)))(int)` | `signal` is a function taking an `int` and a handler, and returning a handler |

Use aliases to keep the last ones readable: `using Handler = void (*)(int);` then
`Handler signal(int, Handler);` and `Handler table[4];`.

Const correctness in function signatures is an interview topic in itself: a function that only reads a
buffer takes `const std::uint8_t*` (or `std::span<const std::uint8_t>`), which documents the contract, lets
callers pass `const` data (like a table in flash), and lets the compiler catch accidental writes.

:::quiz
Which declarations let you change the pointed-to `int` but **not** the pointer? (Pick all that apply.)

- [ ] `const int* p`
- [ ] `int const* p`
- [x] `int* const p`
- [ ] `const int* const p`

`const` to the right of `*` makes the pointer itself `const`. `const int*` and `int const*` are the same
type: a modifiable pointer to a read-only `int`.
:::

:::quiz
What is `int (*p)[10];`?

- [ ] An array of 10 pointers to `int`
- [x] A pointer to an array of 10 `int`s
- [ ] A pointer to a function returning `int`
- [ ] A syntax error

The parentheses bind `*` to `p` first: `p` is a pointer, to an array of 10, of `int`. Without them,
`int *p[10]` is an array of 10 pointers.
:::

:::quiz
What does `int* a, b;` declare?

- [ ] Two pointers to `int`
- [x] `a` is a pointer to `int`, `b` is an `int`
- [ ] A pointer to a pointer
- [ ] It does not compile

The `*` belongs to the declarator `a`, not to the type. This is why many style guides require one
declaration per line.
:::

## Function pointers and dispatch tables

A function's name decays to a pointer to it, just like an array. Function pointers are how embedded code
does callbacks (a driver calls back when a transfer completes), state machines, command interpreters, and
the interrupt vector table itself (an array of function pointers placed at address 0 by the linker).

```cpp run
#include <cstdio>
#include <cstring>

using Command = int (*)(int, int);

int add(int a, int b) { return a + b; }
int sub(int a, int b) { return a - b; }
int mul(int a, int b) { return a * b; }

struct Entry {
    const char* name;
    Command fn;
};

constexpr Entry kCommands[] = {      // const table: lives in flash
    {"add", add},
    {"sub", &sub},                   // & is optional
    {"mul", mul},
};

int run(const char* name, int a, int b) {
    for (const Entry& e : kCommands)
        if (std::strcmp(e.name, name) == 0) return e.fn(a, b);   // or (*e.fn)(a, b)
    return -1;
}

// C-style callback with a context pointer, the way HAL drivers do it.
using Callback = void (*)(void* ctx, int status);

void start_transfer(Callback cb, void* ctx) { cb(ctx, 0); }   // completes immediately here

void on_done(void* ctx, int status) {
    int* count = static_cast<int*>(ctx);                      // void* back to the real type
    ++*count;
    std::printf("transfer done, status %d, count %d\n", status, *count);
}

int main() {
    std::printf("%d %d %d\n", run("add", 2, 3), run("mul", 4, 5), run("div", 1, 1));
    int transfers = 0;
    start_transfer(on_done, &transfers);
    start_transfer(on_done, &transfers);
}
```

```output
5 20 -1
transfer done, status 0, count 1
transfer done, status 0, count 2
```

The `void* ctx` pattern is how C APIs pass state to a callback; in C++ the alternatives are a template
parameter, a lambda (a captureless lambda converts to a plain function pointer; a capturing one does not),
or `std::function` (which may allocate, so many embedded teams avoid it). A `static` member function is a
plain function and can be registered as a C callback.

:::quiz
Which declares an array of 4 pointers to functions that take an `int` and return nothing?

- [ ] `void* table[4](int);`
- [x] `void (*table[4])(int);`
- [ ] `void (*table)(int)[4];`
- [ ] `(void (*)(int)) table[4];`

From the name: `table[4]` is an array of 4, `*` of pointers, `(int)` to functions taking `int`, returning
`void`. With an alias it is just `using Handler = void (*)(int); Handler table[4];`.
:::

:::quiz
Which of these can be passed where a C API expects `void (*)(int)`? (Pick all that apply.)

- [x] A free function `void f(int);`
- [x] A captureless lambda `[](int x) { ... }`
- [x] A static member function `static void Uart::on_irq(int);`
- [ ] A capturing lambda `[this](int x) { ... }`
- [ ] A non-static member function `void Uart::on_irq(int);`

A capturing lambda carries state, and a non-static member function needs `this`, so neither is a plain
function pointer. The usual workaround is a static trampoline that gets the object from a `void*` context
or a global.
:::

## void*, casts and dangling pointers

- `void*` can point to any object; converting **to** it is implicit, converting **back** needs a
  `static_cast` to the original type. Arithmetic on `void*` is not allowed in C++ (GCC allows it as an
  extension with `sizeof(void) == 1`); cast to `unsigned char*` first.
- `static_cast` for related types and `void*`; `reinterpret_cast` for integers to pointers (registers) and
  unrelated pointer types; `const_cast` to remove `const` (writing through it to a truly `const` object is
  UB, and in flash it simply won't work). C-style casts try all of these silently, which is why reviews
  flag them.
- A **dangling pointer** points to an object whose lifetime ended. The classics: returning the address of a
  local, keeping a pointer into a `std::vector` across a `push_back`, a callback registered with a pointer
  to a stack object that went out of scope, and using memory after `free`. On an MCU without an MMU there
  is no segfault: the code reads whatever now lives on that stack, which makes these bugs intermittent.

```cpp
const char* format_temp(int t) {
    char buf[16];
    std::snprintf(buf, sizeof buf, "%d C", t);
    return buf;                // BUG: buf dies when the function returns
}
```

:::quiz
What is wrong with the `format_temp` function above, and which fix is acceptable on a small MCU with no
heap?

- [ ] Nothing; `buf` is still valid until something overwrites it
- [ ] Make `buf` `volatile`
- [x] It returns a pointer to a local that dies at return; let the caller pass in a buffer (`void format_temp(int t, char* out, std::size_t n)`) or return a `std::array<char, 16>` by value
- [ ] Allocate `buf` with `new` and let the caller delete it

The local array is gone when the function returns, so the pointer dangles; the next function call reuses
that stack space. A caller-provided buffer (or returning a small fixed-size array by value) needs no heap.
A `static` buffer also works but makes the function non-reentrant, which matters with interrupts and
threads; mention that trade-off.
:::

:::quiz
Which statement about `void*` in C++ is correct?

- [ ] `void* p = ...; p + 1` advances by one byte
- [ ] Any `void*` converts implicitly to `int*`
- [x] Any object pointer converts implicitly to `void*`, but going back requires a cast
- [ ] `sizeof(*p)` is 1 for a `void* p`

C allows implicit conversion from `void*` to any object pointer; C++ requires `static_cast`. Arithmetic on
`void*` and `sizeof(void)` are ill-formed in standard C++ (GCC accepts them as an extension).
:::

## Pointers to memory-mapped registers

Peripherals live at fixed addresses. The vendor header (CMSIS style) describes a peripheral as a struct of
`volatile` 32-bit registers and defines a pointer to it:

```cpp
struct GPIO_TypeDef {
    volatile std::uint32_t MODER;    // offset 0x00
    volatile std::uint32_t OTYPER;   // 0x04
    volatile std::uint32_t OSPEEDR;  // 0x08
    volatile std::uint32_t PUPDR;    // 0x0C
    volatile std::uint32_t IDR;      // 0x10
    volatile std::uint32_t ODR;      // 0x14
    volatile std::uint32_t BSRR;     // 0x18
};
#define GPIOA (reinterpret_cast<GPIO_TypeDef*>(0x40020000u))

GPIOA->BSRR = 1u << 5;   // set PA5 with one store
```

This works because the members are all 32-bit and naturally aligned, so there is no padding (vendors add
`static_assert(offsetof(GPIO_TypeDef, BSRR) == 0x18)` or reserved members to be sure). Things worth saying:

- `reinterpret_cast` is not allowed in a `constexpr` expression, which is why the address is often an
  integer constant (`constexpr std::uintptr_t GPIOA_BASE = 0x40020000;`) converted at the point of use.
- The pointer can be `const` (the address never changes); the registers must be `volatile`.
- On the host you can't dereference these addresses; tests point the same struct at an ordinary RAM
  variable instead (dependency injection by pointer).

:::quiz
With the `GPIO_TypeDef` above at base `0x40020000`, what is the address of `GPIOA->ODR`?

- [ ] `0x40020005`
- [x] `0x40020014`
- [ ] `0x40020006`
- [ ] `0x40020050`

`ODR` is the sixth 32-bit member, so its offset is 5 × 4 = 20 = `0x14`.
:::

## Interview answers

- **"What's the difference between `const int*` and `int* const`?"** "Read right to left: `const int*` is a
  pointer to a const int, so I can move the pointer but not write through it; `int* const` is a const
  pointer, so I can write through it but not repoint it. For a register at a fixed address I'd use
  `volatile uint32_t* const`."
- **"What happens when you pass an array to a function?"** "It decays to a pointer to its first element,
  so the size is lost and `sizeof` inside gives the pointer size. I pass the length explicitly, or use
  `std::array` or `std::span`."
- **"Where have you used function pointers?"** "Callbacks from drivers, like a DMA-complete callback with a
  `void*` context; table-driven state machines and command parsers; and the vector table is literally an
  array of function pointers. In C++ a captureless lambda or static member function can be used where C
  expects one."
- **"What's a dangling pointer?"** "A pointer to an object whose lifetime has ended: a returned local, a
  freed block, an element of a vector that reallocated. On an MCU there's no MMU to catch it, so it shows
  up as random corruption. I avoid them with clear ownership, caller-provided buffers and static
  allocation."

## Exercises

:::exercise Command dispatch table {easy}
A debug console on a UART dispatches text commands through a table of function pointers. Build it.

**Input:** lines `NAME A B` with integers `A` and `B`, or the single word `help`.

**Commands:** `add` (A + B), `sub` (A - B), `mul` (A * B), `max`, `min`. Print the result; for an unknown
name print `unknown command NAME`. `help` prints the command names in table order on one line, separated
by spaces. Results fit in a 64-bit integer.

Use a table of `{name, function pointer}` entries and one loop that searches it (the checks require a
function pointer).

```cpp starter
#include <iostream>
#include <string>

long long add(long long a, long long b) { return a + b; }

int main() {
    std::string name;
    while (std::cin >> name) {
        if (name == "help") { std::cout << "add\n"; continue; }
        long long a, b;
        std::cin >> a >> b;
        if (name == "add") std::cout << add(a, b) << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <string>

long long add(long long a, long long b) { return a + b; }
long long sub(long long a, long long b) { return a - b; }
long long mul(long long a, long long b) { return a * b; }
long long maxOf(long long a, long long b) { return a > b ? a : b; }
long long minOf(long long a, long long b) { return a < b ? a : b; }

struct Entry {
    const char* name;
    long long (*fn)(long long, long long);
};

constexpr Entry kTable[] = {{"add", add}, {"sub", sub}, {"mul", mul}, {"max", maxOf}, {"min", minOf}};

int main() {
    std::string name;
    while (std::cin >> name) {
        if (name == "help") {
            bool first = true;
            for (const Entry& e : kTable) {
                std::cout << (first ? "" : " ") << e.name;
                first = false;
            }
            std::cout << '\n';
            continue;
        }
        long long a, b;
        std::cin >> a >> b;
        const Entry* hit = nullptr;
        for (const Entry& e : kTable)
            if (name == e.name) hit = &e;
        if (hit) std::cout << hit->fn(a, b) << '\n';
        else std::cout << "unknown command " << name << '\n';
    }
}
```

```hint
Declare the entry as `struct Entry { const char* name; long long (*fn)(long long, long long); };` and the
table as a `constexpr Entry kTable[] = {...};` so it can live in flash.
```

```stdin
add 2 3
mul -4 5
max 7 9
min 7 9
sub 1 10
help
```

```expected
5
-20
9
7
-9
add sub mul max min
```

```stdin
div 6 3
add 4000000000 4000000000
mul 3037000499 3037000499
help
```

```expected hidden
unknown command div
8000000000
9223372030926249001
add sub mul max min
```

```checks
must \(\s*\*\s*\w*\s*\)\s*\( :: Store the commands as function pointers in a table.
```
:::

:::exercise Table-driven door controller {medium}
State machines in firmware are often a table: for each (state, event) pair, the next state and an action
function. Implement a garage-door controller this way.

**States:** `CLOSED`, `OPENING`, `OPEN`, `CLOSING`. The door starts `CLOSED`.

**Events and transitions** (any pair not listed is ignored):

| State | Event | Next state | Action |
| --- | --- | --- | --- |
| `CLOSED` | `button` | `OPENING` | `motor_up` |
| `OPENING` | `button` | `CLOSING` | `motor_down` |
| `OPENING` | `limit_open` | `OPEN` | `motor_stop` |
| `OPEN` | `button` | `CLOSING` | `motor_down` |
| `OPEN` | `timeout` | `CLOSING` | `motor_down` |
| `CLOSING` | `button` | `OPENING` | `motor_up` |
| `CLOSING` | `obstacle` | `OPENING` | `motor_up` |
| `CLOSING` | `limit_closed` | `CLOSED` | `motor_stop` |

**Input:** one event name per line (any word; unknown words are events that are never handled).

**Output:** for each handled event, `EVENT: FROM -> TO (ACTION)`; for an ignored one,
`EVENT: ignored in STATE`. After the last event, print `motor starts: N`, the number of times `motor_up` or
`motor_down` ran.

Implement the actions as functions and call them through function pointers stored in the table.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string state = "CLOSED", event;
    while (std::cin >> event) {
        std::cout << event << ": ignored in " << state << '\n';
    }
    std::cout << "motor starts: 0\n";
}
```

```cpp solution
#include <iostream>
#include <string>

enum State { CLOSED, OPENING, OPEN, CLOSING };
const char* const kStateNames[] = {"CLOSED", "OPENING", "OPEN", "CLOSING"};

int g_motorStarts = 0;
const char* motor_up() { ++g_motorStarts; return "motor_up"; }
const char* motor_down() { ++g_motorStarts; return "motor_down"; }
const char* motor_stop() { return "motor_stop"; }

struct Transition {
    State from;
    const char* event;
    State to;
    const char* (*action)();
};

constexpr Transition kTable[] = {
    {CLOSED, "button", OPENING, motor_up},       {OPENING, "button", CLOSING, motor_down},
    {OPENING, "limit_open", OPEN, motor_stop},   {OPEN, "button", CLOSING, motor_down},
    {OPEN, "timeout", CLOSING, motor_down},      {CLOSING, "button", OPENING, motor_up},
    {CLOSING, "obstacle", OPENING, motor_up},    {CLOSING, "limit_closed", CLOSED, motor_stop},
};

int main() {
    State state = CLOSED;
    std::string event;
    while (std::cin >> event) {
        const Transition* t = nullptr;
        for (const Transition& row : kTable)
            if (row.from == state && event == row.event) t = &row;
        if (!t) {
            std::cout << event << ": ignored in " << kStateNames[state] << '\n';
            continue;
        }
        const char* what = t->action();
        std::cout << event << ": " << kStateNames[state] << " -> " << kStateNames[t->to] << " (" << what << ")\n";
        state = t->to;
    }
    std::cout << "motor starts: " << g_motorStarts << '\n';
}
```

```hint
One table row per line of the transition table: `{from, event, to, action}`. Handling an event is a linear
search for the row matching the current state and the event.
```

```stdin
button
limit_open
timeout
obstacle
limit_closed
```

```expected
button: CLOSED -> OPENING (motor_up)
limit_open: OPENING -> OPEN (motor_stop)
timeout: OPEN -> CLOSING (motor_down)
obstacle: CLOSING -> OPENING (motor_up)
limit_closed: ignored in OPENING
motor starts: 3
```

```stdin
timeout
limit_closed
button
button
button
reboot
limit_closed
```

```expected hidden
timeout: ignored in CLOSED
limit_closed: ignored in CLOSED
button: CLOSED -> OPENING (motor_up)
button: OPENING -> CLOSING (motor_down)
button: CLOSING -> OPENING (motor_up)
reboot: ignored in OPENING
limit_closed: ignored in OPENING
motor starts: 3
```

```checks
must \(\s*\*\s*\w*\s*\)\s*\( :: Call the actions through function pointers stored in the table.
```
:::

:::exercise Pointer sanitizer {hard}
Write a tiny pointer checker, like the core of AddressSanitizer, that knows the C++ rules: pointers move
by elements, may point one past the end but no further, must be aligned for their type, and must not be
used after the object is freed.

**Objects.** `alloc NAME TYPE COUNT` creates an array of `COUNT` elements of `TYPE` (`u8`, `u16`, `u32`,
`u64`, sizes 1, 2, 4, 8), all zero. The first object starts at address `0x1000`; each later one starts at
the end of the previous one rounded up to a multiple of 8. `free NAME` ends its lifetime.

**Pointers.** A pointer has an address, a type, and the object it was derived from. Once a command reports
an error for a pointer, the pointer is **invalid**, and every later command that uses it prints only
`error: P is invalid` (assigning it a new value with `ptr` makes it valid again).

- `ptr P = NAME`: `P` points to element 0 of `NAME`, with `NAME`'s element type.
- `ptr P = Q`: copy pointer `Q` (an invalid `Q` makes `P` invalid too, after printing `Q`'s error).
- `P += N`, `P -= N`: move by `N` elements of `P`'s type. If the new address is before the object's start
  or after its end (one past the last byte is allowed), print `error: P out of bounds`.
- `cast P TYPE`: change `P`'s type, keeping the address. If the address is not a multiple of the new
  type's size, print `error: P misaligned for TYPE`.
- `store P V` and `load P`: write the unsigned value `V` (it fits) or read and print a value of `P`'s type,
  little-endian. Checks in order: if the object was freed, `error: P use after free`; if the access does not
  fit entirely inside the object, `error: P out of bounds`.
- `diff P Q`: if both point into the same object and have the same type, print `(P - Q)` in elements
  (it divides exactly, since addresses differ by whole elements here); otherwise print
  `error: unrelated pointers`. Check `P`, then `Q`, for invalidity first.
- `print P`: `P = 0xADDR (NAME+OFF)` where `ADDR` is 8 uppercase hex digits and `OFF` is the byte offset
  in decimal.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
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

struct Object {
    std::uint64_t start, size;
    unsigned elem;
    bool freed = false;
    std::vector<std::uint8_t> bytes;
};

struct Ptr {
    std::uint64_t addr = 0;
    unsigned size = 1;
    std::string obj;
    bool valid = true;
};

std::map<std::string, Object> objects;
std::map<std::string, Ptr> ptrs;

unsigned typeSize(const std::string& t) { return t == "u8" ? 1 : t == "u16" ? 2 : t == "u32" ? 4 : 8; }

bool usable(const std::string& p) {
    if (!ptrs[p].valid) { std::printf("error: %s is invalid\n", p.c_str()); return false; }
    return true;
}

void fail(const std::string& p, const std::string& what) {
    std::printf("error: %s %s\n", p.c_str(), what.c_str());
    ptrs[p].valid = false;
}

int main() {
    std::uint64_t next = 0x1000;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string a, b, c;
        if (!(in >> a)) continue;
        if (a == "alloc") {
            std::string name, type;
            std::uint64_t count;
            in >> name >> type >> count;
            Object o;
            o.start = next;
            o.elem = typeSize(type);
            o.size = o.elem * count;
            o.bytes.assign(o.size, 0);
            objects[name] = o;
            next = (o.start + o.size + 7) / 8 * 8;
        } else if (a == "free") {
            in >> b;
            objects[b].freed = true;
        } else if (a == "ptr") {
            in >> b >> c >> c;   // P = SRC
            if (objects.count(c)) {
                Ptr p;
                p.addr = objects[c].start;
                p.size = objects[c].elem;
                p.obj = c;
                ptrs[b] = p;
            } else if (!usable(c)) {
                ptrs[b].valid = false;
            } else {
                ptrs[b] = ptrs[c];
            }
        } else if (a == "cast") {
            in >> b >> c;
            if (!usable(b)) continue;
            Ptr& p = ptrs[b];
            p.size = typeSize(c);
            if (p.addr % p.size != 0) fail(b, "misaligned for " + c);
        } else if (a == "store" || a == "load") {
            in >> b;
            if (!usable(b)) continue;
            Ptr& p = ptrs[b];
            Object& o = objects[p.obj];
            if (o.freed) { fail(b, "use after free"); continue; }
            if (p.addr < o.start || p.addr + p.size > o.start + o.size) { fail(b, "out of bounds"); continue; }
            const std::uint64_t off = p.addr - o.start;
            if (a == "store") {
                std::uint64_t v;
                in >> v;
                for (unsigned i = 0; i < p.size; ++i) o.bytes[off + i] = static_cast<std::uint8_t>(v >> (8 * i));
            } else {
                std::uint64_t v = 0;
                for (unsigned i = 0; i < p.size; ++i) v |= std::uint64_t{o.bytes[off + i]} << (8 * i);
                std::printf("%llu\n", static_cast<unsigned long long>(v));
            }
        } else if (a == "diff") {
            in >> b >> c;
            if (!usable(b) || !usable(c)) continue;
            const Ptr &p = ptrs[b], &q = ptrs[c];
            if (p.obj != q.obj || p.size != q.size) { std::printf("error: unrelated pointers\n"); continue; }
            const long long d = static_cast<long long>(p.addr) - static_cast<long long>(q.addr);
            std::printf("%lld\n", d / static_cast<long long>(p.size));
        } else if (a == "print") {
            in >> b;
            if (!usable(b)) continue;
            const Ptr& p = ptrs[b];
            std::printf("%s = 0x%08llX (%s+%llu)\n", b.c_str(), static_cast<unsigned long long>(p.addr), p.obj.c_str(),
                        static_cast<unsigned long long>(p.addr - objects[p.obj].start));
        } else {
            // P += N or P -= N
            std::string op;
            long long n;
            in >> op >> n;
            if (!usable(a)) continue;
            Ptr& p = ptrs[a];
            const Object& o = objects[p.obj];
            const long long delta = (op == "+=" ? n : -n) * static_cast<long long>(p.size);
            const long long target = static_cast<long long>(p.addr) + delta;
            if (target < static_cast<long long>(o.start) || target > static_cast<long long>(o.start + o.size)) {
                fail(a, "out of bounds");
                continue;
            }
            p.addr = static_cast<std::uint64_t>(target);
        }
    }
}
```

```hint
A pointer is just three facts: its address, the size of its element type, and which object it came from.
Every check compares the address range of the access, `[addr, addr + size)`, with the object's range.
```

```hint
"One past the end" is a legal value for a pointer, so `p += n` accepts `addr == start + size`, but a `load`
or `store` there needs `addr + size <= start + size`, which fails.
```

```stdin
alloc buf u8 6
alloc words u32 4
ptr p = buf
p += 6
print p
load p
ptr w = words
w += 2
store w 3735928559
print w
cast w u8
w += 1
load w
cast w u16
```

```expected
p = 0x00001006 (buf+6)
error: p out of bounds
w = 0x00001010 (words+8)
190
error: w misaligned for u16
```

```stdin
alloc a u16 4
ptr p = a
ptr q = a
p += 3
diff p q
diff q p
cast q u8
diff p q
p += 2
print p
load p
ptr p = q
q -= 1
diff p q
```

```expected
3
-3
error: unrelated pointers
error: p out of bounds
error: p is invalid
error: p is invalid
error: q out of bounds
error: q is invalid
```

```stdin
alloc x u64 1
alloc y u8 3
alloc z u32 2
ptr p = z
store p 7
free z
load p
print p
ptr r = y
r += 3
print r
r -= 3
cast r u16
store r 65535
load r
cast r u8
r += 1
load r
ptr s = x
store s 18446744073709551615
cast s u32
s += 1
load s
s += 1
diff s s
s += 1
```

```expected hidden
error: p use after free
error: p is invalid
r = 0x0000100B (y+3)
65535
255
4294967295
0
error: s out of bounds
```
:::

Go deeper: [Registers and bits](#/learn/rt-embedded-cpp/registers-and-bits) and
[Memory layout and classic C functions](#/learn/iv-systems-and-low-level-rounds/memory-layout-and-classic-c-functions).
