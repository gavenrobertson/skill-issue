---
title: C++ Without an Operating System
summary: Hosted versus freestanding C++, what the heap, exceptions, RTTI and iostream cost on a microcontroller, and the features that are free or better than free there - constexpr, templates, RAII, std::array, std::span and enum class.
---

## Hosted and freestanding

The C++ standard describes two kinds of implementation. A **hosted** implementation has an operating
system underneath and the full standard library. A **freestanding** implementation runs on bare metal and
is only required to provide a small core: `<cstdint>`, `<limits>`, `<type_traits>`, `<new>`, `<atomic>`,
`<bit>`, `<initializer_list>`, `<concepts>` and a few more (C++23 adds many more freestanding pieces such
as most of `<array>`, `<utility>` and `<algorithm>`).

In practice, embedded toolchains like `arm-none-eabi-gcc` ship a C library (newlib or picolibc) and much of
libstdc++, so `std::vector` and `std::cout` *compile*. The real question is not "is it available" but
"what does it cost in flash, RAM and timing, and can it fail at run time with nowhere to report the
failure". Firmware teams answer that with project rules and compiler flags, and you should know the
reasoning behind the usual answers.

## Features with a real cost

**The heap.** `new`, `std::vector`, `std::string` and `std::function` (for large callables) allocate. On an
MCU with 32 KB of RAM, the problems are:

- *Fragmentation*: after hours of allocating and freeing blocks of different sizes, there may be 4 KB free
  in total but no single free block of 200 bytes. The device fails after three days in the field, never on
  the bench.
- *Timing*: the time `malloc` takes depends on the state of the free list, so it has no useful worst case.
- *Failure handling*: what should a pacemaker do when an allocation fails?

The common rule (MISRA C++ and AUTOSAR C++ both restrict dynamic memory) is: allocate everything statically
or at initialization, and never allocate after the system starts running. The last lesson of this module
shows how.

**Exceptions.** Throwing needs unwinding tables for every function that might be unwound through, plus the
unwinder and support code in the runtime, often tens of kilobytes of flash. The time from `throw` to
`catch` depends on how deep the stack is and on the unwinder's table lookups, so it is hard to bound. Many
embedded projects build with `-fno-exceptions`; then `throw` is a compile error, and library code that
would throw (like `std::vector::at` out of range, or `operator new` failing) calls `std::abort` instead.
Errors are returned as values: error codes, `enum class` status, or `std::optional` (C++23's
`std::expected` is a good fit too).

**RTTI.** `typeid` and `dynamic_cast` need type information records for every polymorphic class.
`-fno-rtti` removes them. Virtual functions still work without RTTI: a vtable is a small table of function
pointers in flash, and a virtual call is one indirect call. Virtual functions are fine on an MCU.

**iostream.** `<iostream>` pulls in locales, facets, formatted I/O machinery and static initialization
for `std::cout`, which can add a hundred kilobytes or more. Firmware writes bytes to a UART with a small
formatter instead (you build one below).

> **Note:** The exercises in this track use `std::cin` and `std::cout` freely, because they are the test
> harness: they feed the simulation and report what it did. The code *inside* the simulation, the part
> that would run on the chip, follows embedded rules.

## Features that are free, or better than free

**constexpr** moves work from run time (and RAM) to compile time (and flash). A lookup table computed by a
`constexpr` function is stored in `.rodata`, costs no startup time, and is checked by the compiler:

```cpp run
#include <array>
#include <cstdint>
#include <cstdio>
#include <initializer_list>

// Perceived LED brightness is roughly quadratic: a gamma-correction table for 8-bit PWM,
// computed entirely by the compiler.
constexpr std::array<std::uint8_t, 256> make_gamma() {
    std::array<std::uint8_t, 256> t{};
    for (unsigned i = 0; i < 256; ++i) t[i] = static_cast<std::uint8_t>((i * i + 127) / 255);
    return t;
}

constexpr auto gamma_table = make_gamma();   // lives in flash on a real target
static_assert(gamma_table[0] == 0 && gamma_table[255] == 255, "endpoints must be exact");

int main() {
    for (unsigned level : {0u, 16u, 64u, 128u, 192u, 255u})
        std::printf("level %3u -> pwm %3u\n", level, static_cast<unsigned>(gamma_table[level]));
}
```

```output
level   0 -> pwm   0
level  16 -> pwm   1
level  64 -> pwm  16
level 128 -> pwm  64
level 192 -> pwm 145
level 255 -> pwm 255
```

If the formula were wrong at an endpoint, the `static_assert` would fail the *build*, not the device.

**Templates** generate code specialized for each use, with no run-time dispatch. Their cost is code size
when instantiated for many types, so keep heavy template code thin (put the type-independent work in a
non-template function).

**RAII** is perfect for embedded resources that must be released on every path: an interrupt mask, a mutex,
a chip-select line, a peripheral clock. Here is the classic one, with the CPU's interrupt mask simulated by
a global (on Cortex-M it is the PRIMASK register, read with `__get_PRIMASK()` and set with
`__disable_irq()`):

```cpp run
#include <cstdio>

bool irq_enabled = true;   // simulated PRIMASK: true = interrupts allowed

class InterruptLock {
public:
    InterruptLock() : was_enabled_(irq_enabled) { irq_enabled = false; }
    ~InterruptLock() { irq_enabled = was_enabled_; }   // restore, don't blindly enable
    InterruptLock(const InterruptLock&) = delete;
    InterruptLock& operator=(const InterruptLock&) = delete;
private:
    bool was_enabled_;
};

void update_shared() {
    InterruptLock lock;
    std::printf("  inner: irq %s\n", irq_enabled ? "on" : "off");
}

int main() {
    std::printf("start: irq %s\n", irq_enabled ? "on" : "off");
    {
        InterruptLock outer;
        update_shared();   // nested lock: must not re-enable interrupts on exit
        std::printf("after inner: irq %s\n", irq_enabled ? "on" : "off");
    }
    std::printf("end: irq %s\n", irq_enabled ? "on" : "off");
}
```

```output
start: irq on
  inner: irq off
after inner: irq off
end: irq on
```

Saving and restoring the previous state, instead of unconditionally enabling interrupts in the destructor,
is what makes nesting safe.

**std::array and std::span.** `std::array<T, N>` is a C array with value semantics, `.size()` and no
allocation. `std::span<T>` (C++20) is a pointer plus a length: a function taking `std::span<const
std::uint8_t>` accepts any contiguous buffer (a `std::array`, a C array, part of a DMA buffer) without
templates and without losing the size:

```cpp run
#include <array>
#include <cstdint>
#include <cstdio>
#include <span>

std::uint8_t xor_checksum(std::span<const std::uint8_t> bytes) {
    std::uint8_t x = 0;
    for (std::uint8_t b : bytes) x ^= b;
    return x;
}

int main() {
    std::array<std::uint8_t, 4> frame = {0x10, 0x20, 0x30, 0x40};
    std::uint8_t raw[3] = {0xFF, 0x0F, 0xF0};
    std::printf("frame   %02X\n", static_cast<unsigned>(xor_checksum(frame)));
    std::printf("raw     %02X\n", static_cast<unsigned>(xor_checksum(raw)));
    std::printf("payload %02X\n", static_cast<unsigned>(xor_checksum(std::span(frame).subspan(1, 2))));
}
```

```output
frame   40
raw     00
payload 10
```

**enum class** gives register values and states names, a fixed underlying type and no accidental
conversion to `int`: `enum class Mode : std::uint8_t { Input = 0, Output = 1, Alternate = 2, Analog = 3 };`.

## A cheat sheet

| Keep | Avoid or restrict | Why |
| --- | --- | --- |
| `constexpr`, `consteval`, `static_assert` | run-time initialization of tables | compile-time work costs no RAM or time |
| templates, `if constexpr`, concepts | `std::function` for hot paths | zero-cost dispatch; `std::function` may allocate |
| RAII, `enum class`, references | raw `new`/`delete` | deterministic, no heap |
| `std::array`, `std::span`, `std::optional` | `std::vector`, `std::string`, `std::map` after startup | no heap, no fragmentation |
| virtual functions (sparingly) | `dynamic_cast`, `typeid` | vtables are small; RTTI is not |
| error codes, `std::optional`, `std::expected` (C++23) | exceptions in hard real-time paths | bounded timing, smaller binary |
| small custom formatting | `<iostream>`, `printf` with floats | flash size |

:::quiz
A project builds with `-fno-exceptions`. What happens when code calls `std::vector<int>::at(100)` on a
vector of size 3?

- [ ] It throws `std::out_of_range` as usual
- [ ] It returns a default-constructed `int`
- [x] Typically the program aborts, because the library cannot throw
- [ ] It does not compile

With exceptions disabled, libstdc++ replaces its internal `throw` with a call to `abort`. That is one more
reason to avoid library calls that report errors by throwing.
:::

:::quiz
Which C++ feature has **no** run-time cost on a microcontroller?

- [ ] `dynamic_cast`
- [x] A table built by a `constexpr` function into a `constexpr` variable
- [ ] `std::string` concatenation
- [ ] Throwing an exception that is never thrown in practice

The `constexpr` table is computed by the compiler and stored in flash. Exceptions cost flash for unwinding
tables even if they are never thrown, and `dynamic_cast` needs RTTI.
:::

:::exercise Baud rate divisors {easy}
A classic UART divides its input clock by `16 * divisor` to get the bit rate. Compute the divisor for each
requested baud rate and the resulting error.

Write a **`constexpr`** function that computes the divisor, and check one known case at compile time with
**`static_assert`** (for example, a 16 MHz clock at 9600 baud gives divisor 104).

**Input:** the first line is the clock frequency in Hz. Each following line is a baud rate.

**Rules,** all in integer arithmetic:

- `divisor = round(clock / (16 * baud))`, rounding halves up: `(clock + 8 * baud) / (16 * baud)`.
- If the divisor is `0` or greater than `65535`, print `BAUD: unreachable`.
- Otherwise the actual rate is `clock / (16 * divisor)` and the error in parts per million is
  `(clock - 16 * divisor * baud) * 1000000 / (16 * divisor * baud)`, truncated toward zero (C++ integer
  division). Use 64-bit integers.
- Print `BAUD: divisor D, error E ppm` with `E` signed (`+` for zero or positive, `-` for negative), then
  ` (too large)` if `|E| > 25000`.

```cpp starter
#include <cstdint>
#include <iostream>

std::int64_t divisor(std::int64_t clock, std::int64_t baud) {
    return clock / baud;
}

int main() {
    std::int64_t clock, baud;
    std::cin >> clock;
    while (std::cin >> baud) std::cout << baud << ": divisor " << divisor(clock, baud) << '\n';
}
```

```cpp solution
#include <cstdint>
#include <iostream>

constexpr std::int64_t divisor(std::int64_t clock, std::int64_t baud) {
    return (clock + 8 * baud) / (16 * baud);
}

constexpr std::int64_t error_ppm(std::int64_t clock, std::int64_t baud, std::int64_t div) {
    return (clock - 16 * div * baud) * 1000000 / (16 * div * baud);
}

static_assert(divisor(16'000'000, 9600) == 104);

int main() {
    std::int64_t clock, baud;
    std::cin >> clock;
    while (std::cin >> baud) {
        std::int64_t d = divisor(clock, baud);
        std::cout << baud << ": ";
        if (d == 0 || d > 65535) { std::cout << "unreachable\n"; continue; }
        std::int64_t e = error_ppm(clock, baud, d);
        std::cout << "divisor " << d << ", error " << (e >= 0 ? "+" : "") << e << " ppm";
        if (e > 25000 || e < -25000) std::cout << " (too large)";
        std::cout << '\n';
    }
}
```

```hint
A positive error means the real rate is faster than requested. `(clock + 8 * baud) / (16 * baud)` adds half
of the divisor's denominator before dividing, which rounds to nearest.
```

```stdin
16000000
9600
115200
1000000
2000000
```

```expected
9600: divisor 104, error +1602 ppm
115200: divisor 9, error -35493 ppm (too large)
1000000: divisor 1, error +0 ppm
2000000: divisor 1, error -500000 ppm (too large)
```

```stdin
1843200
9600
115200
50
3
```

```expected hidden
9600: divisor 12, error +0 ppm
115200: divisor 1, error +0 ppm
50: divisor 2304, error +0 ppm
3: divisor 38400, error +0 ppm
```

```checks
must \bconstexpr\b :: Compute the divisor in a constexpr function.
must \bstatic_assert\s*\( :: Check a known divisor at compile time with static_assert.
```
:::

:::exercise A tiny formatter {medium}
Firmware rarely links `printf`. Write a small formatter that writes into a fixed-size buffer, the way
`snprintf` does, without using `snprintf`, `sprintf`, `std::to_string`, string streams or `std::format`.

**Input:** each line is `CAP FORMAT ARG...`. `CAP` is the buffer capacity in bytes (at least 1), `FORMAT`
contains no spaces, and the arguments are whitespace-separated tokens consumed in order.

**Format:** characters are copied literally, except conversions `%` followed by an optional `0` flag, an
optional width (one or two digits) and one of:

- `d`: the next argument as a signed decimal integer (64-bit);
- `u`: the next argument as an unsigned decimal integer;
- `x`: the next argument (an unsigned decimal integer) in lowercase hexadecimal;
- `s`: the next argument as a string;
- `%`: a literal `%` (it consumes no argument and ignores flags and width).

A conversion shorter than its width is padded on the left with spaces, or with zeros if the `0` flag is
given (for `d` with a negative number and the `0` flag, the `-` comes first and zeros go after it, like
`%05d` of `-42` gives `-0042`). Strings are always padded with spaces.

**Truncation:** like `snprintf`, write at most `CAP - 1` characters followed by a terminating NUL, and return
the length the full output *would* have had.

**Output:** for each line, `[TEXT] n=N` where `TEXT` is the buffer contents and `N` the returned length.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

// Format into buf (capacity cap), return the untruncated length.
std::size_t format(char* buf, std::size_t cap, const std::string& fmt, const std::vector<std::string>& args) {
    (void)fmt;
    (void)args;
    if (cap > 0) buf[0] = '\0';
    return 0;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::size_t cap;
        std::string fmt;
        if (!(in >> cap >> fmt)) continue;
        std::vector<std::string> args;
        for (std::string a; in >> a;) args.push_back(a);
        std::vector<char> buf(cap);
        std::size_t n = format(buf.data(), cap, fmt, args);
        std::cout << '[' << buf.data() << "] n=" << n << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

class Writer {
public:
    Writer(char* buf, std::size_t cap) : buf_(buf), cap_(cap) {}
    void put(char c) {
        if (len_ + 1 < cap_) buf_[len_] = c;
        ++len_;
    }
    std::size_t finish() {
        if (cap_ > 0) buf_[len_ + 1 < cap_ ? len_ : cap_ - 1] = '\0';
        return len_;
    }
private:
    char* buf_;
    std::size_t cap_;
    std::size_t len_ = 0;
};

// Digits of v in the given base, least significant first.
std::size_t digits(std::uint64_t v, unsigned base, char* out) {
    std::size_t n = 0;
    do {
        unsigned d = static_cast<unsigned>(v % base);
        out[n++] = static_cast<char>(d < 10 ? '0' + d : 'a' + d - 10);
        v /= base;
    } while (v != 0);
    return n;
}

std::uint64_t parse_u(const std::string& s) {
    std::uint64_t v = 0;
    for (char c : s) v = v * 10 + static_cast<std::uint64_t>(c - '0');
    return v;
}

std::size_t format(char* buf, std::size_t cap, const std::string& fmt, const std::vector<std::string>& args) {
    Writer w(buf, cap);
    std::size_t next = 0;
    for (std::size_t i = 0; i < fmt.size(); ++i) {
        if (fmt[i] != '%' || i + 1 >= fmt.size()) { w.put(fmt[i]); continue; }
        ++i;
        bool zero = false;
        std::size_t width = 0;
        if (fmt[i] == '0') { zero = true; ++i; }
        while (i < fmt.size() && fmt[i] >= '0' && fmt[i] <= '9') width = width * 10 + static_cast<std::size_t>(fmt[i++] - '0');
        char conv = i < fmt.size() ? fmt[i] : '%';
        if (conv == '%') { w.put('%'); continue; }
        const std::string arg = next < args.size() ? args[next++] : "";
        if (conv == 's') {
            for (std::size_t p = arg.size(); p < width; ++p) w.put(' ');
            for (char c : arg) w.put(c);
            continue;
        }
        bool negative = false;
        std::uint64_t magnitude;
        if (conv == 'd' && !arg.empty() && arg[0] == '-') {
            negative = true;
            magnitude = parse_u(arg.substr(1));
        } else {
            magnitude = parse_u(arg);
        }
        char tmp[24];
        std::size_t n = digits(magnitude, conv == 'x' ? 16 : 10, tmp);
        std::size_t total = n + (negative ? 1 : 0);
        std::size_t pad = width > total ? width - total : 0;
        if (!zero) for (std::size_t p = 0; p < pad; ++p) w.put(' ');
        if (negative) w.put('-');
        if (zero) for (std::size_t p = 0; p < pad; ++p) w.put('0');
        while (n > 0) w.put(tmp[--n]);
    }
    return w.finish();
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::size_t cap;
        std::string fmt;
        if (!(in >> cap >> fmt)) continue;
        std::vector<std::string> args;
        for (std::string a; in >> a;) args.push_back(a);
        std::vector<char> buf(cap);
        std::size_t n = format(buf.data(), cap, fmt, args);
        std::cout << '[' << buf.data() << "] n=" << n << '\n';
    }
}
```

```hint
Keep one function that "puts" a character: it stores the character only while there is room for it **and**
the terminating NUL, but always increments the length. Everything else calls it.
```

```hint
Generate digits least significant first into a small array, then emit them in reverse.
```

```stdin
32 temp=%d.%u_C -12 5
32 reg[0x%08x] 4096
32 %5d|%s| 42 ok
32 %05d|%3s|%x -42 ab 255
32 100%%_done
```

```expected
[temp=-12.5_C] n=12
[reg[0x00001000]] n=15
[   42|ok|] n=9
[-0042| ab|ff] n=12
[100%_done] n=9
```

```stdin
8 hello_%s world
1 %d 12345
10 %u%u%u 111 222 333
16 %02x:%02x:%02x 1 171 15
```

```expected hidden
[hello_w] n=11
[] n=5
[111222333] n=9
[01:ab:0f] n=8
```

```checks
mustnot \b(snprintf|sprintf|to_string|ostringstream|stringstream)\s*\(|std::format :: Format the text yourself, without library formatting.
```
:::
