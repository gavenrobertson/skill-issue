---
title: Integer Rules and Undefined Behavior
summary: Day 2. Integer promotion and the usual arithmetic conversions, signed versus unsigned comparisons, overflow that is undefined versus wraparound that is defined, shift undefined behavior, uint8_t arithmetic surprises, type sizes on 8-, 16- and 32-bit targets, and the signedness of char.
---

"What does this print?" questions about integers are the embedded interviewer's favourite filter, because
the bugs they test (a comparison that is always false, a multiply that overflows on the target but not on
the PC, a timer that breaks after 49 days) are the bugs that ship. The rules fit on one page. Learn them
exactly, because a candidate who says "it's probably 300" loses to one who says "both operands promote to
`int`, so it's the `int` 300".

## Integer promotion

Before arithmetic, any operand **narrower than `int`** (`char`, `signed char`, `unsigned char`, `short`,
`unsigned short`, `bool`, and so `std::uint8_t`, `std::int16_t` and friends on most targets) is promoted to
`int`, or to `unsigned int` if `int` cannot hold every value of the original type. Arithmetic never
happens in 8 or 16 bits in C or C++.

```cpp run
#include <cstdint>
#include <cstdio>
#include <type_traits>

int main() {
    std::uint8_t a = 200, b = 100;
    auto sum = a + b;                                       // int 300, no wrap
    static_assert(std::is_same_v<decltype(sum), int>);
    std::printf("a + b = %d\n", sum);

    std::uint8_t c = a + b;                                 // conversion back to 8 bits: 300 mod 256
    std::printf("stored in uint8_t = %u\n", static_cast<unsigned>(c));

    std::uint8_t x = 1, y = 2;
    auto diff = x - y;                                      // int -1, not 255
    std::printf("x - y = %d\n", diff);

    std::uint8_t full = 255;
    std::printf("full + 1 == 0 ? %s\n", (full + 1 == 0) ? "yes" : "no");   // 256 != 0
    std::printf("uint8_t(full + 1) == 0 ? %s\n", (static_cast<std::uint8_t>(full + 1) == 0) ? "yes" : "no");
}
```

```output
a + b = 300
stored in uint8_t = 44
x - y = -1
full + 1 == 0 ? no
uint8_t(full + 1) == 0 ? yes
```

> **Note:** `std::uint8_t c = a + b;` compiles silently with `-Wall -Wextra`. GCC's `-Wconversion` warns
> about the narrowing; many embedded teams build with it (and MISRA rules require explicit casts here).

:::quiz
On a 32-bit-`int` target, what are the type and value of `a + b` for `std::uint8_t a = 200, b = 100;`?

- [ ] `std::uint8_t`, 44
- [ ] `unsigned int`, 300
- [x] `int`, 300
- [ ] `std::uint8_t`, 300

Both operands are promoted to `int` before the addition, so nothing wraps: the result is the `int` 300. It
only becomes 44 if you store it back into a `std::uint8_t`.
:::

:::quiz
What does this print?

```cpp
std::uint8_t full = 0xFF;
std::printf("%s\n", (~full == 0) ? "zero" : "not zero");
```

- [ ] `zero`
- [x] `not zero`
- [ ] It does not compile
- [ ] Undefined behavior

`full` promotes to the `int` 255 first, and `~255` is `0xFFFFFF00` (the `int` -256), which is not zero.
GCC even warns about comparisons like this. `static_cast<std::uint8_t>(~full) == 0` is what was meant.
:::

## The usual arithmetic conversions

After promotion, a binary operator needs both operands in one common type:

1. If both are signed or both unsigned, the narrower converts to the wider.
2. If the **unsigned** one is at least as wide as the signed one, the signed one converts to **unsigned**.
3. Otherwise, if the signed type can represent every value of the unsigned type, the unsigned one converts
   to the signed type.
4. Otherwise both convert to the unsigned version of the signed type.

Rule 2 is the source of most bugs: `int` meets `unsigned int` and the `int` becomes unsigned, so `-1`
becomes `0xFFFFFFFF`.

```cpp run warns
#include <cstdint>
#include <cstdio>

int main() {
    int i = -1;
    unsigned u = 1;
    std::printf("-1 < 1u          : %d\n", i < u);          // false: -1 converts to 4294967295
    std::printf("-1 < 1u (as long long): %d\n", static_cast<long long>(i) < u);
    std::printf("u + i            : %u\n", u + i);           // 0, wraps around
    std::printf("u - 2            : %u\n", u - 2);           // 4294967295

    std::int64_t big = -1;
    std::printf("int64 -1 < 1u    : %d\n", big < u);         // true: unsigned int converts to int64_t
}
```

```output
-1 < 1u          : 0
-1 < 1u (as long long): 1
u + i            : 0
u - 2            : 4294967295
int64 -1 < 1u    : 1
```

The example is marked as one that warns: `-Wall` turns on `-Wsign-compare` in C++, and the first
comparison triggers it. Never silence that warning with a cast without thinking about which way the
comparison should go.

Classic places this bites:

- `for (std::size_t i = 0; i < v.size() - 1; ++i)` on an empty vector: `0 - 1` is `SIZE_MAX`, the loop runs
  off the end.
- `for (unsigned i = n - 1; i >= 0; --i)` never ends: an unsigned is always `>= 0`.
- `if (len - header_size > 0)` with an unsigned `len`: true whenever `len != header_size`, even if `len` is
  smaller. Write `len > header_size`.

:::quiz
What does this print on a 64-bit host?

```cpp
std::vector<int> v;
std::cout << (v.size() - 1 > 0 ? "yes" : "no") << '\n';
```

- [ ] `no`
- [x] `yes`
- [ ] It throws
- [ ] Undefined behavior

`v.size()` is a `std::size_t` (unsigned), so `0 - 1` wraps to `18446744073709551615`, which is greater than
0. Unsigned wraparound is defined, so this is not UB, just wrong. The fix is `v.size() > 1`, or to use
signed sizes (`std::ssize(v)` in C++20).
:::

:::quiz
Which loop is infinite?

- [ ] `for (int i = 9; i >= 0; --i)`
- [x] `for (unsigned i = 9; i >= 0; --i)`
- [ ] `for (unsigned i = 10; i-- > 0;)`
- [ ] `for (std::size_t i = 0; i < 10; ++i)`

`i >= 0` is always true for an unsigned `i`; after 0, `--i` wraps to `UINT_MAX` and the loop continues.
`i-- > 0` is the idiomatic way to count an unsigned index down to 0: it tests, then decrements.
:::

## Overflow: undefined for signed, wraparound for unsigned

- **Unsigned** arithmetic is modulo 2^N. `UINT32_MAX + 1u == 0`, always, on every compiler.
- **Signed** overflow is **undefined behavior**. Not "it wraps", not "implementation-defined": the program
  has no meaning, and optimizers rely on that. `x + 1 > x` for an `int x` can be compiled to `true`; a loop
  `for (int i = 0; i <= n; ++i)` can be assumed to terminate.
- **Conversions** are different from arithmetic: converting an out-of-range value to an unsigned type is
  modulo 2^N, and since C++20 converting to a signed type is also defined (two's complement wrap). So
  `static_cast<std::int8_t>(200)` is `-56`, legally. Only the arithmetic overflows are UB.
- `INT_MIN / -1` and `INT_MIN % -1` are UB (the quotient does not fit), and so is `std::abs(INT_MIN)`.
  Division by zero is UB for every integer type.

The trap that catches experienced engineers: **promotion turns unsigned into signed**. Two `std::uint16_t`
values promote to `int`, so `60000 * 60000` overflows a signed 32-bit `int`: undefined, even though you only
wrote unsigned types. Widen before multiplying: `static_cast<std::uint32_t>(x) * y`.

```cpp run
#include <climits>
#include <cstdint>
#include <cstdio>

int main() {
    std::uint32_t u = UINT32_MAX;
    u += 1;                                              // defined: wraps to 0
    std::printf("UINT32_MAX + 1 = %u\n", static_cast<unsigned>(u));

    std::uint16_t a = 60000, b = 60000;
    std::uint32_t ok = static_cast<std::uint32_t>(a) * b; // widen first: unsigned 32-bit multiply
    std::printf("60000 * 60000 = %u\n", static_cast<unsigned>(ok));

    std::printf("int8_t(200) = %d\n", static_cast<int>(static_cast<std::int8_t>(200)));   // defined since C++20
    std::printf("-7 / 2 = %d, -7 %% 2 = %d\n", -7 / 2, -7 % 2);                         // truncation toward zero
}
```

```output
UINT32_MAX + 1 = 0
60000 * 60000 = 3600000000
int8_t(200) = -56
-7 / 2 = -3, -7 % 2 = -1
```

:::quiz
`bool f(int x) { return x + 1 > x; }` is compiled with `-O2`. What can an interviewer expect you to say
about `f(INT_MAX)`?

- [ ] It returns `false` because `INT_MAX + 1` wraps to `INT_MIN`
- [ ] It returns `true` because the hardware saturates
- [x] It is undefined behavior; in practice GCC compiles `f` to `return true;`
- [ ] It is implementation-defined and documented by the compiler

Signed overflow is UB, so the compiler may assume it never happens and simplify `x + 1 > x` to `true`.
Saying "it wraps" is the classic wrong answer. GCC's `-fwrapv` makes signed overflow wrap, and
`-fsanitize=undefined` catches it at run time.
:::

:::quiz
On a 32-bit-`int` host, `std::uint16_t a = 50000, b = 50000;`. Which expression has undefined behavior?

- [x] `a * b`
- [ ] `static_cast<std::uint32_t>(a) * b`
- [ ] `a * 1u * b`
- [ ] `static_cast<std::uint16_t>(a * 2)`

`a * b` promotes both to `int`, and 2,500,000,000 is more than `INT_MAX` (2,147,483,647): signed overflow.
In the second and third, one operand is `unsigned int`, so the other converts to unsigned and the multiply
wraps (here it does not even need to). The last one is `100000` as an `int`, then a defined conversion.
:::

:::quiz
What do `-7 / 2` and `-7 % 2` give in C++?

- [ ] `-4` and `1`
- [x] `-3` and `-1`
- [ ] `-3` and `1`
- [ ] Implementation-defined

Since C++11 (and C99), integer division truncates toward zero, and `%` takes the sign of the dividend, so
that `(a / b) * b + a % b == a`. Python's `//` floors instead, which is why `-7 // 2` is `-4` there.
:::

## Shifts

- Shifting by a **negative** amount or by **>= the width** of the promoted left operand is UB, for signed
  and unsigned alike. `x << 32` on a `std::uint32_t` is not 0. On x86 the CPU masks the count to 5 bits
  (so you get `x`); on ARM a register shift by 32 gives 0. Same source, different answers.
- The width is the **promoted** type: `std::uint8_t b; b << 10` is fine (`b` is an `int`), while
  `1u << 40` is UB because `1u` is 32 bits.
- Left-shifting a negative value, or shifting a 1 into the sign bit (`1 << 31`), is defined since C++20
  (modulo 2^N). It is still UB in C and in older C++ standards, so embedded code, often compiled as C or
  C++14/17, writes `1u << 31`.
- Right-shifting a negative value is an **arithmetic** shift (sign-extending, rounding toward minus
  infinity) since C++20; it was implementation-defined before. `-1 >> 1` is `-1`, not `0x7FFFFFFF`.

:::quiz
`std::uint32_t mask(unsigned w) { return (1u << w) - 1; }` is meant to give `w` low ones. Which input is a
problem?

- [ ] `w = 0`
- [ ] `w = 1`
- [ ] `w = 31`
- [x] `w = 32`

`1u << 32` shifts by the full width: undefined. `w = 0` correctly gives 0 and `w = 31` gives `0x7FFFFFFF`.
Handle the full width separately: `w >= 32 ? 0xFFFFFFFFu : (1u << w) - 1`.
:::

:::quiz
What does this print (C++20, 64-bit host)?

```cpp
int a = -16;
std::cout << (a >> 2) << ' ' << (-1 >> 1) << '\n';
```

- [x] `-4 -1`
- [ ] `-4 0`
- [ ] `1073741820 2147483647`
- [ ] Undefined behavior

Right shift of a negative `int` is arithmetic in C++20: the sign bit is copied in. `-16 >> 2` is `-4` and
`-1 >> 1` stays `-1` (shifting rounds toward minus infinity, unlike division: `-1 / 2` is `0`).
:::

## Sizes and signedness depend on the target

The standard only guarantees minimums: `char` is at least 8 bits, `short` and `int` at least 16, `long` at
least 32, `long long` at least 64, and `sizeof(char) == 1` by definition.

| Type | AVR (8-bit) | MSP430 (16-bit) | Cortex-M (32-bit) | x86-64 Linux | x86-64 Windows |
| --- | --- | --- | --- | --- | --- |
| `int` | 2 | 2 | 4 | 4 | 4 |
| `long` | 4 | 4 | 4 | 8 | 4 |
| `void*` | 2 | 2 | 4 | 8 | 8 |
| `double` | 4 (avr-gcc default) | 8 | 8 | 8 | 8 |
| plain `char` | signed | signed | **unsigned** | signed | signed |

Consequences interviewers like to probe:

- On a **16-bit-`int`** target, `std::uint16_t` is `unsigned int` (no promotion to anything bigger), so
  `std::uint16_t a = 0xFFFF; a + 1` is `0`. On Cortex-M the same expression is the `int` 65536.
- `int` counters overflow at 32767 on AVR. A millisecond counter in an `int` dies after 32 seconds.
- Use `<cstdint>` types for anything whose width matters (registers, protocols, file formats) and
  `std::size_t` for sizes and indices.
- **Plain `char` is a third type**, distinct from `signed char` and `unsigned char`, and its signedness is
  implementation-defined: signed on x86, unsigned on ARM. `char c = '\xFF'; if (c == 0xFF)` is false on
  x86 (`c` is -1) and true on ARM. Store bytes in `std::uint8_t` (or `unsigned char` / `std::byte`), never
  in `char`.
- `std::uint8_t` is usually `unsigned char`, so `std::cout << std::uint8_t{65}` prints `A`. Cast to
  `unsigned` to print the number.

:::quiz
On a target where `int` is **16 bits** (for example AVR), `std::uint16_t x = 300, y = 300;` and
`std::uint32_t r = x * y;`. What is `r`?

- [ ] 90000
- [x] 24464
- [ ] Undefined behavior
- [ ] 0

With a 16-bit `int`, `int` cannot hold every `std::uint16_t` value, so `std::uint16_t` promotes to
`unsigned int`, which is 16 bits. The multiply happens in 16-bit unsigned arithmetic: 90000 mod 65536 =
24464, and only then is it widened to 32 bits. On a 32-bit-`int` target the same code gives 90000. Cast one
operand to `std::uint32_t` before multiplying and both targets agree.
:::

:::quiz
Which statement about plain `char` is correct?

- [ ] It is always signed, like `int`
- [ ] It is always unsigned, because characters have no sign
- [x] Its signedness is implementation-defined: typically signed on x86 and unsigned on ARM
- [ ] It is the same type as `signed char`

`char`, `signed char` and `unsigned char` are three distinct types, and whether plain `char` behaves like
the signed or the unsigned one is up to the platform ABI. Code that stores raw bytes in `char` and compares
them with `0x80` or above changes behavior between an x86 PC and an ARM board.
:::

:::quiz
What does `sizeof(long)` give on a 32-bit Cortex-M, on 64-bit Linux, and on 64-bit Windows?

- [ ] 4, 4, 4
- [ ] 8, 8, 8
- [x] 4, 8, 4
- [ ] 4, 8, 8

Cortex-M is ILP32 (int, long and pointers are 32 bits). 64-bit Linux is LP64 (long and pointers are 64).
64-bit Windows is LLP64: `long` stays 32 bits and only `long long` and pointers are 64. That's why
portable code uses `std::int64_t` and `std::uintptr_t`.
:::

## Wraparound done on purpose: tick counters

A 32-bit millisecond tick counter wraps after about 49.7 days. The interview question: "is this timeout
check correct?"

```cpp
if (now >= start + timeout) { ... }        // BROKEN near the wrap
if (now - start >= timeout) { ... }        // correct: unsigned subtraction is modulo 2^32
```

If `start = 0xFFFFFFF0` and `timeout = 0x20`, then `start + timeout` wraps to `0x10`, and `now >= 0x10` is
true immediately. The subtraction form works because `now - start` is the elapsed time modulo 2^32, which
is correct as long as the real elapsed time is below 2^32 ms. For "has deadline `d` passed?",
`static_cast<std::int32_t>(now - d) >= 0` works as long as deadlines are less than 2^31 ticks away (this is
how the Linux `time_after` macro works).

:::quiz
A 32-bit tick counter has `start = 0xFFFFFFFB` and now reads `now = 5`. What is
`std::uint32_t elapsed = now - start;`?

- [ ] Undefined behavior, because `now < start`
- [ ] `-10` converted to a huge number
- [x] `10`
- [ ] `0xFFFFFFF6`

Unsigned subtraction is modulo 2^32: `5 - 0xFFFFFFFB = 5 - (2^32 - 5) = 10 - 2^32`, which is `10` modulo
2^32. This is exactly why the elapsed-time pattern survives the wrap.
:::

## Interview answers

- **"What is integer promotion?"** "Before arithmetic, anything narrower than `int` is converted to `int`,
  or to `unsigned int` if `int` can't hold all its values. So adding two `uint8_t`s produces an `int`, and
  `~` on a `uint8_t` sets all the high bits. On a 16-bit-`int` target `uint16_t` promotes to
  `unsigned int` instead, which changes results."
- **"What happens when a signed integer overflows? An unsigned one?"** "Unsigned arithmetic is defined to
  wrap modulo 2 to the N. Signed overflow is undefined behavior: the compiler assumes it can't happen and
  optimizes accordingly, so it may not wrap at all. If I need wrapping I use unsigned types, and I check
  for overflow before the operation, not after."
- **"Why does `-1 < 1u` evaluate to false?"** "The usual arithmetic conversions convert the `int` to
  `unsigned int` because they have the same rank, so -1 becomes 4294967295. The compiler warns with
  `-Wsign-compare`; the fix is to compare in a signed type that can hold both values."
- **"Is `char` signed?"** "It's implementation-defined: signed on x86, unsigned on ARM. For bytes I use
  `uint8_t`, and for text I never assume either."

## Exercises

:::exercise Sign-extend a sensor field {easy}
Many sensors return two's complement values narrower than 32 bits: a 12-bit temperature, a 24-bit
pressure reading. Convert them to `std::int32_t`.

**Input:** lines `BITS HEX`, where `1 <= BITS <= 32` and `HEX` (with a `0x` prefix) is a raw reading. Bits of
`HEX` above `BITS` are garbage from the bus and must be ignored.

**Output:** the signed decimal value of the low `BITS` bits, one per line.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    unsigned bits;
    std::string hex;
    while (std::cin >> bits >> hex) {
        std::uint32_t raw = static_cast<std::uint32_t>(std::stoul(hex, nullptr, 16));
        std::cout << raw << '\n';   // TODO: keep the low BITS bits and sign-extend
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>

std::int32_t sign_extend(std::uint32_t raw, unsigned bits) {
    if (bits >= 32) return static_cast<std::int32_t>(raw);
    const std::uint32_t mask = (1u << bits) - 1u;
    const std::uint32_t sign = 1u << (bits - 1);
    raw &= mask;
    return static_cast<std::int32_t>((raw ^ sign) - sign);   // flips the sign bit, then subtracts its weight
}

int main() {
    unsigned bits;
    std::string hex;
    while (std::cin >> bits >> hex) {
        std::uint32_t raw = static_cast<std::uint32_t>(std::stoul(hex, nullptr, 16));
        std::cout << sign_extend(raw, bits) << '\n';
    }
}
```

```hint
Mask to the low `BITS` bits first. Then, if bit `BITS - 1` is set, the value is `raw - 2^BITS`.
```

```hint
A branch-free version: with `m = 1u << (BITS - 1)`, the answer is `(raw ^ m) - m` computed in unsigned and
converted to `std::int32_t`. Watch out for `BITS = 32`, where `1u << 32` would be undefined.
```

```stdin
12 0x7FF
12 0x800
12 0xFFF
16 0x8000
24 0xFFFFFE
```

```expected
2047
-2048
-1
-32768
-2
```

```stdin
1 0x1
1 0x0
8 0xABCD0080
32 0x80000000
32 0x7FFFFFFF
4 0xFFFFFFF7
```

```expected hidden
-1
0
-128
-2147483648
2147483647
7
```
:::

:::exercise Wrapping tick timers {medium}
A firmware's software timers run off a 32-bit millisecond tick counter that wraps from `0xFFFFFFFF` to 0.
Implement them with arithmetic that is correct across the wrap.

**Input:** one command per line. `NOW` and `MS` are decimal; `NOW` is a tick value in `0 .. 2^32-1` and
`MS` is below `2^31`. Timers are named by a word.

- `arm NAME NOW MS`: start timer `NAME` at time `NOW` with a timeout of `MS` (re-arming replaces it).
- `check NAME NOW`: if at least `MS` ticks have passed since it was armed, print `NAME expired`; otherwise
  print `NAME remaining R`, where `R` is the number of ticks left.
- `elapsed NAME NOW`: print `NAME elapsed E`, the ticks since it was armed.

Assume that a `check` or `elapsed` always happens less than `2^31` ticks after the corresponding `arm`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<std::string, std::uint32_t> start, timeout;
    std::string cmd, name;
    while (std::cin >> cmd >> name) {
        std::uint32_t now;
        std::cin >> now;
        if (cmd == "arm") {
            std::cin >> timeout[name];
            start[name] = now;
        } else if (cmd == "check") {
            if (now >= start[name] + timeout[name]) std::cout << name << " expired\n";   // BUG near the wrap
            else std::cout << name << " remaining " << start[name] + timeout[name] - now << '\n';
        } else {
            std::cout << name << " elapsed " << now - start[name] << '\n';
        }
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<std::string, std::uint32_t> start, timeout;
    std::string cmd, name;
    while (std::cin >> cmd >> name) {
        std::uint32_t now;
        std::cin >> now;
        if (cmd == "arm") {
            std::cin >> timeout[name];
            start[name] = now;
        } else if (cmd == "check") {
            const std::uint32_t elapsed = now - start[name];   // modulo 2^32: correct across the wrap
            if (elapsed >= timeout[name]) std::cout << name << " expired\n";
            else std::cout << name << " remaining " << timeout[name] - elapsed << '\n';
        } else {
            std::cout << name << " elapsed " << now - start[name] << '\n';
        }
    }
}
```

```hint
Never compare absolute tick values. Compute `now - start` in `std::uint32_t` (it wraps correctly) and
compare that with the timeout.
```

```stdin
arm led 1000 500
check led 1200
check led 1500
elapsed led 1750
arm tx 100 0
check tx 100
```

```expected
led remaining 300
led expired
led elapsed 750
tx expired
```

```stdin
arm wd 4294967000 1000
check wd 4294967200
check wd 100
check wd 703
check wd 704
elapsed wd 704
```

```expected hidden
wd remaining 800
wd remaining 604
wd remaining 1
wd expired
wd elapsed 1000
```
:::

:::exercise Integer expression evaluator {hard}
Write the tool that answers integer "what does this print?" questions for two kinds of target: one where
`int` is 16 bits (AVR, MSP430) and one where it is 32 bits (Cortex-M, PCs), following the C++20 rules.

**Input:** one expression per line: `TARGET A OP B`.

- `TARGET` is `int16` or `int32`: the width of `int`.
- `A` and `B` are `TYPE:VALUE`. `TYPE` is one of `i8 u8 i16 u16 i32 u32 i64 u64` (the fixed-width types)
  and `VALUE` is a decimal number in that type's range.
- `OP` is one of `+ - * / % < == << >>`.

**Rules:**

1. **Promotion.** An operand narrower than `int` becomes a signed `int` (`i16` on `int16`, `i32` on
   `int32`). Other operands keep their type (`u16` on an `int16` target is `unsigned int`).
2. **Shifts** (`<<`, `>>`): the result type is the promoted `A`; `B` is only promoted. If `B` is negative
   or at least the width of the result type, the result is `UB`. `<<` gives `A * 2^B` reduced modulo
   2^width (as two's complement for a signed type, as C++20 specifies). `>>` divides by `2^B` rounding
   toward minus infinity.
3. **Other operators:** convert both promoted operands to a common type. Same signedness: the wider type.
   Different: if the unsigned type is at least as wide, the unsigned type; otherwise the signed type.
   Converting to an unsigned type is modulo 2^width.
4. `+ - *` in an unsigned type wrap modulo 2^width; in a signed type, a mathematical result outside the
   type's range is `UB`. `/` and `%` truncate toward zero; dividing by zero is `UB`, and so is a signed
   division or remainder whose quotient does not fit (the minimum value divided by -1).
5. `<` and `==` compare the converted values and have type `bool` with value `0` or `1`.

**Output:** the result type and value, like `i32 300`, `u16 0` or `bool 1`, or the type followed by `UB`,
like `i32 UB`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string target, a, op, b;
    while (std::cin >> target >> a >> op >> b) {
        std::cout << "i32 0\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>

using i128 = __int128;
using u128 = unsigned __int128;

struct Type {
    bool isSigned;
    int width;
};

struct Value {
    Type t;
    i128 v;   // the mathematical value, always within the type's range
};

std::string name(Type t) { return (t.isSigned ? "i" : "u") + std::to_string(t.width); }

i128 lo(Type t) { return t.isSigned ? -(i128{1} << (t.width - 1)) : 0; }
i128 hi(Type t) { return t.isSigned ? (i128{1} << (t.width - 1)) - 1 : (i128{1} << t.width) - 1; }

// Reduce any value modulo 2^width into the type's range (two's complement for signed types).
i128 wrap(i128 v, Type t) {
    const u128 mask = (u128{1} << t.width) - 1;
    u128 bits = static_cast<u128>(v) & mask;
    if (t.isSigned && (bits >> (t.width - 1)) & 1) return static_cast<i128>(bits) - (i128{1} << t.width);
    return static_cast<i128>(bits);
}

Value parse(const std::string& s) {
    const auto colon = s.find(':');
    const std::string ty = s.substr(0, colon);
    Value r;
    r.t = {ty[0] == 'i', std::stoi(ty.substr(1))};
    const std::string num = s.substr(colon + 1);
    r.v = num[0] == '-' ? static_cast<i128>(std::stoll(num)) : static_cast<i128>(std::stoull(num));
    return r;
}

Value promote(Value x, int intWidth) {
    if (x.t.width < intWidth) x.t = {true, intWidth};
    return x;
}

std::string show(i128 v) {
    if (v == 0) return "0";
    const bool neg = v < 0;
    u128 m = neg ? static_cast<u128>(0) - static_cast<u128>(v) : static_cast<u128>(v);
    std::string s;
    while (m) { s.insert(s.begin(), static_cast<char>('0' + static_cast<int>(m % 10))); m /= 10; }
    return neg ? "-" + s : s;
}

int main() {
    std::string target, as, op, bs;
    while (std::cin >> target >> as >> op >> bs) {
        const int intWidth = target == "int16" ? 16 : 32;
        Value a = promote(parse(as), intWidth), b = promote(parse(bs), intWidth);
        if (op == "<<" || op == ">>") {
            const Type t = a.t;
            if (b.v < 0 || b.v >= t.width) { std::cout << name(t) << " UB\n"; continue; }
            const int n = static_cast<int>(b.v);
            i128 r;
            if (op == "<<") r = wrap(static_cast<i128>(static_cast<u128>(a.v) << n), t);
            else r = a.v >> n;   // arithmetic shift on __int128: floor division
            std::cout << name(t) << ' ' << show(r) << '\n';
            continue;
        }
        Type c;
        if (a.t.isSigned == b.t.isSigned) c = a.t.width >= b.t.width ? a.t : b.t;
        else {
            const Type u = a.t.isSigned ? b.t : a.t, s = a.t.isSigned ? a.t : b.t;
            c = u.width >= s.width ? u : s;
        }
        const i128 x = wrap(a.v, c), y = wrap(b.v, c);
        if (op == "<") { std::cout << "bool " << (x < y ? 1 : 0) << '\n'; continue; }
        if (op == "==") { std::cout << "bool " << (x == y ? 1 : 0) << '\n'; continue; }
        bool ub = false;
        i128 r = 0;
        if (op == "+" || op == "-" || op == "*") {
            if (c.isSigned) {
                r = op == "+" ? x + y : op == "-" ? x - y : x * y;   // fits in 128 bits for widths up to 64
                ub = r < lo(c) || r > hi(c);
            } else {
                const u128 ux = static_cast<u128>(x), uy = static_cast<u128>(y);
                const u128 ur = op == "+" ? ux + uy : op == "-" ? ux - uy : ux * uy;
                r = wrap(static_cast<i128>(ur), c);
            }
        } else {
            if (y == 0) ub = true;
            else if (c.isSigned && x == lo(c) && y == -1) ub = true;
            else r = op == "/" ? x / y : x % y;   // truncation toward zero
        }
        std::cout << name(c) << ' ' << (ub ? std::string("UB") : show(r)) << '\n';
    }
}
```

```hint
Model each operand as a type (signedness and width) plus its exact mathematical value in a wide integer
(GCC's `__int128` is handy). Apply promotion, then pick the common type, then convert, then compute the
exact result and decide whether it is in range.
```

```hint
Because the eight types all have different widths and `int` is one of them, "rank" is just "width" here.
The only promotion that matters is "narrower than `int` becomes signed `int`".
```

```stdin
int32 u8:200 + u8:100
int16 u8:200 + u8:100
int32 i32:-1 < u32:1
int32 i64:-1 < u32:1
int32 u16:50000 * u16:50000
int32 u32:50000 * u16:50000
int32 u64:5 - u32:6
```

```expected
i32 300
i16 300
bool 0
bool 1
i32 UB
u32 2500000000
u64 18446744073709551615
```

```stdin
int16 u16:65535 + i16:1
int32 u16:65535 + i16:1
int16 u8:200 * u8:200
int16 u16:300 * u16:300
int32 i16:-1 == u16:65535
int16 i16:-1 == u16:65535
int16 i32:-1 == u16:65535
```

```expected
u16 0
i32 65536
i16 UB
u16 24464
bool 0
bool 1
bool 0
```

```stdin
int32 u32:1 << i32:32
int32 u8:1 << i32:31
int32 u8:1 << i32:40
int16 i8:-128 * i8:-128
int32 i8:-8 >> i32:1
int32 i32:-7 >> u8:1
int32 i32:-7 / i32:2
int32 i32:-7 % i32:2
int32 i32:-2147483648 / i32:-1
int32 u32:7 % u32:0
int32 i32:5 << i32:-1
int16 u8:255 << u8:8
int16 i16:-32768 - i16:1
int32 i16:-32768 - i16:1
int32 u64:18446744073709551615 * u64:18446744073709551615
int32 i64:-9223372036854775808 * i64:-1
int32 i64:3037000499 * i64:3037000499
int16 u16:1 - u32:2
int16 i32:-1 >> u16:31
```

```expected hidden
u32 UB
i32 -2147483648
i32 UB
i16 16384
i32 -4
i32 -4
i32 -3
i32 -1
i32 UB
u32 UB
i32 UB
i16 -256
i16 UB
i32 -32769
u64 1
i64 UB
i64 9223372030926249001
u32 4294967295
i32 -1
```
:::

Go deeper: [volatile and fixed-width integers](#/learn/rt-embedded-cpp/volatile-and-integers) and
[Templates, UB and the memory model](#/learn/iv-cpp-language-questions/templates-ub-and-the-memory-model).
