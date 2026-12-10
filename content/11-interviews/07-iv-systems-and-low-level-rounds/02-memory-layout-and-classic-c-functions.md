---
title: Memory Layout and the Classic C Functions
summary: sizeof, alignment and padding on x86-64 Linux and how to reorder a struct to shrink it, empty classes and no_unique_address, then writing memmove that handles overlap, atoi with overflow clamping and itoa that survives INT_MIN - the three functions embedded and systems interviewers ask for most.
---

Low-level rounds love two kinds of question: "what is `sizeof` of this struct, and can you make it
smaller?", and "write this C library function". Both look easy and both have one detail that most candidates
miss. All sizes in this lesson assume **x86-64 Linux (the LP64 data model)**: `int` is 4 bytes, `long` and
pointers are 8, `double` is 8 and aligned to 8. Say that assumption out loud in an interview; on 32-bit ARM
or Windows (LLP64, where `long` is 4 bytes) some answers change.

## Alignment and padding

Every type has an **alignment** (`alignof(T)`): its address must be a multiple of it. For the fundamental
types on x86-64 it equals the size (`char` 1, `short` 2, `int` 4, `double`/`long`/pointers 8). A struct
lays out its members **in declaration order**, inserting padding before a member so that member is
aligned; its own alignment is the largest member alignment; and its size is rounded up to a multiple of
that, so that in an array every element is aligned too.

```cpp run
#include <cstddef>
#include <cstdint>
#include <iostream>

struct Bad  { char a; int b; char c; };                                   // 1 + 3 pad + 4 + 1 + 3 pad
struct Good { int b; char a; char c; };                                   // 4 + 1 + 1 + 2 pad
struct Mixed  { bool f; std::int64_t x; bool g; std::int32_t y; std::int16_t z; };
struct Sorted { std::int64_t x; std::int32_t y; std::int16_t z; bool f; bool g; };

int main() {
    // x86-64 Linux (LP64)
    std::cout << "Bad " << sizeof(Bad) << ", Good " << sizeof(Good) << '\n';
    std::cout << "Mixed " << sizeof(Mixed) << " (x at " << offsetof(Mixed, x) << ", y at " << offsetof(Mixed, y)
              << "), Sorted " << sizeof(Sorted) << '\n';
}
```

```output
Bad 12, Good 8
Mixed 32 (x at 8, y at 20), Sorted 16
```

The rule for minimizing padding: **sort members by decreasing alignment**. `Mixed` wastes 16 of its 32
bytes; `Sorted` holds the same data in 16. In a hot array of a million elements that is 16 MB of cache
traffic saved. The trade-offs to mention: reordering changes the binary layout (ABI) and the
initialization order, and grouping members by **access pattern** (hot together, cold apart) can matter more
than packing.

`#pragma pack(1)` / `__attribute__((packed))` removes padding entirely, at the cost of misaligned accesses
(slower on some CPUs, a fault on others, and taking a reference to a misaligned member is a bug). Use it
for wire formats, and prefer serializing explicitly with `memcpy` instead.

## Empty classes

An empty class has `sizeof` 1 (distinct objects need distinct addresses). As a **member** it costs 1 byte
plus padding: `struct { Empty e; int x; }` is 8 bytes. As a **base class** it costs nothing (the
empty-base optimization), and since C++20 `[[no_unique_address]] Empty e;` gives members the same
treatment. That is how `std::unique_ptr` with a stateless deleter stays 8 bytes.

## memcpy versus memmove

`memcpy(dst, src, n)` requires that the ranges **don't overlap**; with overlap it is undefined behavior.
`memmove` handles overlap: it behaves as if copying through a temporary buffer. Implementing it without a
buffer is the classic question:

- if `dst < src`, copy **forwards** (a byte is read before anything writes over it);
- if `dst > src`, copy **backwards**, from the last byte down.

```cpp
void* myMemmove(void* dst, const void* src, std::size_t n) {
    auto* d = static_cast<unsigned char*>(dst);
    const auto* s = static_cast<const unsigned char*>(src);
    if (d == s || n == 0) return dst;
    if (d < s) for (std::size_t i = 0; i < n; ++i) d[i] = s[i];
    else       for (std::size_t i = n; i-- > 0;) d[i] = s[i];
    return dst;
}
```

Follow-ups: comparing pointers into **different** objects with `<` is unspecified in C++ (fine in practice
for flat memory; `std::less<>` gives a guaranteed total order). Real implementations copy a word or a
vector register at a time after aligning the destination. And `memcpy` is also the correct way to
type-pun (reading a `float`'s bits as a `uint32_t`), since a `reinterpret_cast` violates strict
aliasing; C++20's `std::bit_cast` does the same with a nicer signature.

## atoi with overflow

"Implement `atoi`" is a test of edge cases. The LeetCode-style specification, which interviewers usually
mean: skip leading spaces; read an optional `+` or `-`; read digits until a non-digit; **clamp** to
`[INT_MIN, INT_MAX]` on overflow; return 0 if there are no digits. The bug everybody writes is checking
overflow **after** it happened (`result * 10 + d` overflowing an `int` is itself UB). Check before:

```cpp
if (result > (INT_MAX - d) / 10) return negative ? INT_MIN : INT_MAX;
result = result * 10 + d;
```

or accumulate in a wider type and stop as soon as the value exceeds the limit (still needed: a 30-digit
input overflows `long long` too).

## itoa and INT_MIN

Converting an integer to text by repeated `% 10` and `/ 10`, then reversing, is easy, except for the
most negative value: `-INT_MIN` overflows. Either convert to the **unsigned** type first
(`0u - static_cast<unsigned>(x)` is well-defined and gives the magnitude) or work with negative remainders.

:::quiz
On x86-64 Linux, what is `sizeof(S)`?

```cpp
struct S { char c; double d; short s; };
```

- [ ] 11
- [ ] 16
- [x] 24
- [ ] 12

`c` at 0, 7 bytes of padding, `d` at 8, `s` at 16, then padding to a multiple of 8 (the struct's
alignment): 24. Reordered as `double, short, char` it would be 16.
:::

:::quiz
On x86-64 Linux, which of these is 4 bytes?

```cpp
struct Empty {};
struct A { Empty e; int x; };
struct B : Empty { int x; };
struct C { [[no_unique_address]] Empty e; int x; };
```

- [ ] Only `A`
- [x] `B` and `C`
- [ ] All three
- [ ] None: an empty class always costs at least 1 byte

As a base class (empty-base optimization) or a `[[no_unique_address]]` member, the empty class takes no
space. As an ordinary member it takes 1 byte plus 3 of padding: `sizeof(A)` is 8.
:::

:::quiz
`char buf[] = "abcdef"; std::memcpy(buf + 1, buf, 4);` What is in `buf` afterwards?

- [ ] `"aabcdf"`
- [ ] `"aaaaaf"`
- [x] Undefined behavior: the ranges overlap
- [ ] `"abcdef"`, unchanged

Source `[0, 4)` and destination `[1, 5)` overlap, which `memcpy` forbids. Depending on the implementation
you may see either of the first two results, or something else. `memmove` gives `"aabcdf"`.
:::

:::exercise Write memmove {medium}
Implement `void* myMemmove(void* dst, const void* src, std::size_t n)` with the exact semantics of
`std::memmove`: the result is as if the bytes were first copied to a temporary buffer, so overlapping
ranges work in both directions. Don't use `memmove`, `memcpy`, `std::copy` or a temporary buffer.

The harness keeps a 26-byte buffer initialized to `abcdefghijklmnopqrstuvwxyz`.

**Input:** commands `move DST SRC N` (calls `myMemmove(buf + DST, buf + SRC, N)`; all ranges are inside
the buffer) and `reset`.

**Output:** the buffer after each `move`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>

void* myMemmove(void* dst, const void* src, std::size_t n) {
    auto* d = static_cast<unsigned char*>(dst);
    const auto* s = static_cast<const unsigned char*>(src);
    for (std::size_t i = 0; i < n; ++i) d[i] = s[i];   // memcpy semantics: wrong for some overlaps
    return dst;
}

int main() {
    const std::string init = "abcdefghijklmnopqrstuvwxyz";
    char buf[26];
    for (int i = 0; i < 26; ++i) buf[i] = init[i];
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "reset") { for (int i = 0; i < 26; ++i) buf[i] = init[i]; continue; }
        std::size_t dst, src, n;
        std::cin >> dst >> src >> n;
        myMemmove(buf + dst, buf + src, n);
        std::cout << std::string(buf, 26) << '\n';
    }
}
```

```cpp solution
#include <cstddef>
#include <functional>
#include <iostream>
#include <string>

void* myMemmove(void* dst, const void* src, std::size_t n) {
    auto* d = static_cast<unsigned char*>(dst);
    const auto* s = static_cast<const unsigned char*>(src);
    if (d == s || n == 0) return dst;
    if (std::less<>()(d, s)) {
        for (std::size_t i = 0; i < n; ++i) d[i] = s[i];       // forwards: reads stay ahead of writes
    } else {
        for (std::size_t i = n; i-- > 0;) d[i] = s[i];         // backwards: writes stay ahead of reads
    }
    return dst;
}

int main() {
    const std::string init = "abcdefghijklmnopqrstuvwxyz";
    char buf[26];
    for (int i = 0; i < 26; ++i) buf[i] = init[i];
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "reset") { for (int i = 0; i < 26; ++i) buf[i] = init[i]; continue; }
        std::size_t dst, src, n;
        std::cin >> dst >> src >> n;
        myMemmove(buf + dst, buf + src, n);
        std::cout << std::string(buf, 26) << '\n';
    }
}
```

```hint
Draw the overlapping case `dst = src + 1`: copying forwards overwrites `src[1]` with `src[0]` before
`src[1]` has been read, so the first byte gets smeared across the range.
```

```hint
If the destination starts after the source, copy from the last byte downwards. Note `for (i = n; i-- > 0;)`:
with an unsigned index, `i >= 0` would loop forever.
```

```checks
mustnot \bmemmove\s*\( :: Don't call memmove.
mustnot memcpy|std::copy|copy_backward :: Copy the bytes yourself.
```

```stdin
move 1 0 4
reset
move 0 1 4
reset
move 10 0 16
```

```expected
aabcdfghijklmnopqrstuvwxyz
bcdeefghijklmnopqrstuvwxyz
abcdefghijabcdefghijklmnop
```

```stdin
move 0 0 26
move 0 13 13
reset
move 25 0 1
move 3 2 0
reset
move 0 10 16
```

```expected hidden
abcdefghijklmnopqrstuvwxyz
nopqrstuvwxyznopqrstuvwxyz
abcdefghijklmnopqrstuvwxya
abcdefghijklmnopqrstuvwxya
klmnopqrstuvwxyzqrstuvwxyz
```
:::

:::exercise atoi with overflow {medium}
Implement `int myAtoi(const std::string& s)`:

1. Skip leading spaces (only `' '`).
2. Read an optional `+` or `-`.
3. Read digits until the first non-digit or the end; ignore the rest.
4. If the value is outside `[-2147483648, 2147483647]`, clamp it to the nearest bound.
5. No digits: return `0`.

You may not use `stoi`, `atoi`, `strtol`, `stoll`, `from_chars` or streams to parse, and you may not
accumulate in a type wider than `int`: detect overflow **before** it happens.

**Input:** one test string per line (may contain spaces; may be empty).

**Output:** the result for each line.

```cpp starter
#include <iostream>
#include <string>

int myAtoi(const std::string& s) {
    int result = 0;
    for (char c : s)
        if (c >= '0' && c <= '9') result = result * 10 + (c - '0');
    return result;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << myAtoi(line) << '\n';
}
```

```cpp solution
#include <climits>
#include <iostream>
#include <string>

int myAtoi(const std::string& s) {
    std::size_t i = 0, n = s.size();
    while (i < n && s[i] == ' ') ++i;
    bool negative = false;
    if (i < n && (s[i] == '+' || s[i] == '-')) negative = s[i++] == '-';
    int result = 0;   // accumulate as a NEGATIVE number: its range is one larger
    for (; i < n && s[i] >= '0' && s[i] <= '9'; ++i) {
        int d = s[i] - '0';
        if (result < (INT_MIN + d) / 10) return negative ? INT_MIN : INT_MAX;
        result = result * 10 - d;
    }
    if (negative) return result;
    return result == INT_MIN ? INT_MAX : -result;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << myAtoi(line) << '\n';
}
```

```hint
The overflow check must happen before `result * 10 + d`. For a non-negative accumulator:
overflow iff `result > (INT_MAX - d) / 10`.
```

```hint
A neat trick: accumulate the **negative** value (`result = result * 10 - d`), whose range reaches
`INT_MIN`, so `-2147483648` parses without a special case; negate at the end for positive inputs, clamping
`INT_MIN` to `INT_MAX`.
```

```checks
mustnot stoi|stol|stoll|atoi\s*\(\s*s|strtol|from_chars|istringstream|stringstream :: Parse the digits yourself.
mustnot long\s+long|int64_t|\blong\b :: Don't use a wider type; check for overflow before it happens.
```

```stdin
42
   -42
4193 with words
words and 987
-91283472332
```

```expected
42
-42
4193
0
-2147483648
```

```stdin
2147483647
2147483648
-2147483648
-2147483649
+-12
  +0000000000012345678
-
00000000000000000000000000000000000000000001

   +
21474836460
```

```expected hidden
2147483647
2147483647
-2147483648
-2147483648
0
12345678
0
1
0
0
2147483647
```
:::

:::exercise itoa in any base {easy}
Write `std::string toBase(long long value, int base)` for bases 2 to 36, using digits `0-9` then lowercase
`a-z`, with a leading `-` for negative values. It must work for the most negative `long long`. Don't use
`std::to_string`, `std::to_chars`, streams or `printf`-family functions for the conversion.

**Input:** lines `VALUE BASE`.

**Output:** the converted string per line.

```cpp starter
#include <iostream>
#include <string>

std::string toBase(long long value, int base) {
    std::string out;
    while (value > 0) {
        out += "0123456789abcdefghijklmnopqrstuvwxyz"[value % base];
        value /= base;
    }
    return out;
}

int main() {
    long long v;
    int b;
    while (std::cin >> v >> b) std::cout << toBase(v, b) << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>

std::string toBase(long long value, int base) {
    const char* digits = "0123456789abcdefghijklmnopqrstuvwxyz";
    // Magnitude as unsigned: well-defined even for LLONG_MIN.
    unsigned long long mag = value < 0 ? 0ULL - static_cast<unsigned long long>(value)
                                       : static_cast<unsigned long long>(value);
    std::string out;
    do {
        out += digits[mag % static_cast<unsigned>(base)];
        mag /= static_cast<unsigned>(base);
    } while (mag);
    if (value < 0) out += '-';
    std::reverse(out.begin(), out.end());
    return out;
}

int main() {
    long long v;
    int b;
    while (std::cin >> v >> b) std::cout << toBase(v, b) << '\n';
}
```

```hint
Digits come out least significant first: append them, then reverse. Use a `do`/`while` so that `0`
produces `"0"`.
```

```hint
`-LLONG_MIN` overflows. Convert to `unsigned long long` and negate there: `0ULL - static_cast<unsigned
long long>(value)` is the magnitude.
```

```checks
mustnot to_string|to_chars|printf|stringstream|std::hex :: Convert the digits yourself.
```

```stdin
255 16
255 2
-255 16
0 10
```

```expected
ff
11111111
-ff
0
```

```stdin
-9223372036854775808 10
9223372036854775807 36
-1 2
35 36
```

```expected hidden
-9223372036854775808
1y2p0ij32e8e7
-1
z
```
:::
