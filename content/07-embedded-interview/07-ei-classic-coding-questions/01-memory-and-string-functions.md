---
title: Memory and String Functions
summary: Day 22 - the C library functions embedded interviewers ask you to write on the spot (memcpy, memmove, memset, strlen, strcmp, strncpy, atoi, itoa, integer-to-hex, in-place reverse), how to talk through each one, and the exact detail each one is testing.
---

"Write `memmove`." "Implement `atoi`." "Print this register value in hex without `printf`." These are the
most common live-coding questions in embedded interviews because they are short, have no library to hide
behind, and every one of them has **one detail** that separates a mid-level engineer from a junior. The
interviewer is not checking that you know what `strlen` does; they are checking whether you ask about
overlap, signedness, overflow and termination before you start typing.

## How to run any of these out loud

Use the same five steps for every problem in this module. Interviewers grade the process as much as the
code. (See also [Formats and the framework](#/learn/iv-the-interview-game/formats-and-the-framework).)

1. **Restate and clarify.** "So `n` is a byte count, the ranges may overlap, and I return `dst`?" Ask
   about the things that change the code: overlap, `nullptr`, signed versus unsigned, what to do on
   overflow, whether the output must be terminated.
2. **Name the edge cases before coding.** Zero length, empty string, `INT_MIN`, maximum values, a buffer
   exactly full, a missing terminator.
3. **State the complexity.** Almost all of these are `O(n)` time and `O(1)` extra space; say so, and say
   what real implementations do faster (word-at-a-time copies).
4. **Write it cleanly.** `unsigned char*` for bytes, `std::size_t` for sizes, no hidden UB.
5. **Test out loud.** Trace one normal case and two edge cases by hand. (See
   [Testing out loud](#/learn/iv-the-interview-game/testing-out-loud).)

## memcpy, memmove, memset

```cpp
void* myMemcpy(void* dst, const void* src, std::size_t n) {
    auto* d = static_cast<unsigned char*>(dst);
    const auto* s = static_cast<const unsigned char*>(src);
    while (n--) *d++ = *s++;
    return dst;                       // the return value is dst, so calls can be chained
}
```

- **`memcpy` assumes the ranges do not overlap.** If they do, behavior is undefined: an optimized
  implementation copies in words or backwards and you get garbage.
- **`memmove` must handle overlap.** If `dst < src` copy forwards; if `dst > src` copy backwards from the
  last byte. Draw `dst = src + 1` on the whiteboard to show why forwards breaks it.
- **`memset(p, value, n)`** writes `(unsigned char)value` into every byte. The classic misuse is
  `memset(arr, 1, sizeof arr)` on an `int` array, which gives `0x01010101`, not `1`.

Follow-ups interviewers like: "How would you make it faster?" (align the destination, then copy 4 or 8
bytes at a time, then the tail; mention that the compiler may turn your loop into a call to `memcpy`
itself, which is why some libc builds use `-fno-builtin`). "Why `unsigned char`?" (it is the type allowed
to alias any object and it has no trap values or sign surprises). "Why does `memset` take an `int`?"
(history: C promoted arguments).

> **Pitfall:** A loop counter `for (std::size_t i = n - 1; i >= 0; --i)` never ends: an unsigned value is
> always `>= 0`. Write the backwards copy as `for (std::size_t i = n; i-- > 0;)`.

## strlen, strcmp, strncpy

- **`strlen`** counts bytes up to the first `'\0'`, not including it. On a buffer without a terminator it
  reads off the end (undefined behavior). `sizeof` on an array includes the terminator; `strlen` does not.
- **`strcmp`** returns negative, zero or positive, **not** -1/0/1, and compares bytes as
  `unsigned char`. Writing `return *a - *b;` on plain `char` gets the sign wrong for bytes above 127 on
  platforms where `char` is signed (x86 and many ARM compilers differ: ARM GCC makes `char` unsigned).
- **`strncpy(dst, src, n)`** is not a "safe strcpy". It writes exactly `n` bytes: it copies up to `n`
  characters, and if `src` is shorter it **pads the rest with zeros**; if `src` has `n` or more characters
  it **does not write a terminator at all**. It was designed for fixed-width fields, not strings. In real
  code use `snprintf`, `strlcpy` where available, or your own copy that always terminates.

```cpp
int myStrcmp(const char* a, const char* b) {
    const auto* x = reinterpret_cast<const unsigned char*>(a);
    const auto* y = reinterpret_cast<const unsigned char*>(b);
    while (*x && *x == *y) { ++x; ++y; }
    return *x - *y;                   // both promoted to int: sign is correct
}
```

## atoi and friends

The interviewer's spec is usually: skip leading whitespace, optional sign, digits until a non-digit,
saturate on overflow, 0 if there are no digits. The detail being tested is **overflow detection before
it happens**: `result * 10 + d` overflowing a signed `int` is undefined behavior, so checking `result < 0`
afterwards is wrong. Check `result > (INT_MAX - d) / 10` first. Mention that the real `atoi` has
undefined behavior on overflow and that production code uses `strtol` (which reports the end pointer and
sets `errno = ERANGE`) or `std::from_chars`.

Also mention `isdigit(c)` with a plain `char` that might be negative is undefined behavior; cast to
`unsigned char` or compare `c >= '0' && c <= '9'`.

## itoa and hex without sprintf

On a microcontroller, `printf` with format parsing can cost several kilobytes of flash, so "print this
`uint32_t` as hex" is a real task, not a puzzle. Two techniques:

- **Hex:** take nibbles from the top: `"0123456789ABCDEF"[(v >> shift) & 0xF]` for `shift = 28, 24, ..., 0`.
  No division, no reversal, fixed width.
- **Decimal:** `% 10` and `/ 10` produce digits least significant first; write them from the end of the
  buffer backwards (no reversal needed), or append and reverse. For signed input, take the magnitude as
  **unsigned** (`0u - static_cast<std::uint32_t>(x)`) so `INT32_MIN` works.

Also say: division is slow on cores without a hardware divider (Cortex-M0); the compiler turns `/ 10`
by a constant into a multiply and shift anyway.

## Reverse a string in place

Two indices from both ends, swap, move inward, stop when they meet: `n / 2` swaps, `O(1)` space. The
follow-up is "reverse the order of the words in place": reverse the whole string, then reverse each word.
Edge cases: empty string, one character, multiple spaces, leading and trailing spaces.

Go deeper: [Memory layout and classic C functions](#/learn/iv-systems-and-low-level-rounds/memory-layout-and-classic-c-functions).

## Interview answers

**"Write memcpy. Now what changes for memmove?"**
"memcpy copies `n` bytes and returns `dst`; it may assume the regions don't overlap, which is what lets
real implementations copy in any order and in big chunks. memmove must work when they overlap, so I
compare the pointers: if the destination is below the source I copy forwards, otherwise backwards from the
end. That way every byte is read before it is overwritten. Both are `O(n)` with `O(1)` space. To make it
faster I would align the destination and copy a word at a time."

**"What's wrong with strncpy?"**
"It doesn't guarantee a terminator: if the source is at least `n` characters, the destination isn't
terminated. And if the source is short it zero-fills the rest of the buffer, which is wasted time for a big
buffer. It was designed for fixed-width fields. I'd use `snprintf` or a helper that always terminates and
reports truncation."

**"Implement atoi. What are the edge cases?"**
"Leading whitespace, a sign, no digits at all, digits followed by junk, and overflow. Overflow is the
important one: I check before multiplying, `if (result > (INT_MAX - d) / 10)`, because the overflow itself
would be undefined behavior. I'd clamp, like `strtol` does, and in production I'd use `strtol` or
`from_chars` so I also get where parsing stopped."

**"Convert an int to a string without the standard library."**
"Take the magnitude as an unsigned value so `INT_MIN` works, peel off digits with `% 10` and `/ 10` into
the end of a buffer, add the sign, done. For hex I take nibbles from the top with a shift and mask and a
lookup table, which gives fixed width for free."

## Quizzes

:::quiz
`char buf[] = "abcdef"; memcpy(buf + 2, buf, 4);` What is the behavior?

- [ ] `buf` becomes `"ababcd"`
- [ ] `buf` becomes `"ababab"`
- [x] Undefined behavior: source and destination overlap
- [ ] It does not compile: `memcpy` needs two different arrays

`[0, 4)` and `[2, 6)` overlap, which violates `memcpy`'s precondition. Depending on the implementation you
might see either of the first two. `memmove` gives `"ababcd"`.
:::

:::quiz
In your `memmove`, the destination starts **after** the source and the ranges overlap. Which direction
must you copy?

- [ ] Forwards, from the first byte
- [x] Backwards, from the last byte
- [ ] Either; overlap only matters for `memcpy`
- [ ] You must copy through a temporary buffer

When `dst > src`, copying forwards overwrites source bytes before they are read. Copying backwards writes
behind the read position. No temporary buffer is needed.
:::

:::quiz
What does this print?

```cpp
char b[] = "hello";
std::memmove(b + 1, b, 3);
std::cout << b << '\n';
```

- [ ] `hello`
- [x] `hhelo`
- [ ] `hhhho`
- [ ] `ehllo`

Bytes 0-2 (`h e l`) are copied to positions 1-3, as if through a temporary: `h` + `hel` + `o`.
:::

:::quiz
```cpp
int arr[4];
std::memset(arr, 1, sizeof arr);
```

What is `arr[0]` on a platform with 32-bit `int`?

- [ ] `1`
- [x] `16843009` (`0x01010101`)
- [ ] `4`
- [ ] Undefined behavior

`memset` sets every **byte** to `1`, so each `int` is `0x01010101`. Only `0` (and `-1` as `0xFF` bytes on
two's complement) can be set this way for multi-byte integers. Use `std::fill` or a loop for other values.
:::

:::quiz
```cpp
char s[] = "embedded";
std::cout << sizeof(s) << ' ' << std::strlen(s);
```

- [ ] `8 8`
- [x] `9 8`
- [ ] `8 9`
- [ ] `4 8` (size of a pointer)

`s` is an array of 9 `char` including the terminator; `strlen` stops before it. It would be the pointer
size only if `s` were declared `const char*` (or after it decays, such as inside a function taking
`char*`).
:::

:::quiz
`char dst[4]; strncpy(dst, "abcd", 4);` What is in `dst`?

- [ ] `"abc"` followed by `'\0'`
- [x] `'a' 'b' 'c' 'd'` with no terminator
- [ ] `"abcd"` and a terminator written to `dst[4]`
- [ ] The call fails and returns `nullptr`

`strncpy` writes exactly `n` bytes. When the source has `n` or more characters, none of them is a
terminator, so `dst` is not a string and `strlen(dst)` reads out of bounds.
:::

:::quiz
`char dst[64]; strncpy(dst, "hi", 64);` How many bytes does `strncpy` write?

- [ ] 2
- [ ] 3
- [x] 64
- [ ] 63

It copies `h`, `i`, then pads with `'\0'` up to `n`. That zero-fill is a hidden cost on big buffers.
:::

:::quiz
Which `strcmp` implementation is correct for all byte values?

- [ ] `while (*a && *a == *b) { ++a; ++b; } return *a - *b;` with `const char*` parameters
- [x] The same loop on `const unsigned char*` pointers
- [ ] `return *a == *b ? 0 : -1;` after the loop
- [ ] `return strlen(a) - strlen(b);`

The C standard says the bytes compare as `unsigned char`. With plain `char` signed, `'\xff' - 'a'` is
negative although `0xFF > 'a'`. The third option loses the "greater than" case; the fourth compares
lengths, not contents.
:::

:::quiz
Your `atoi` does `result = result * 10 + d;` and then `if (result < 0) return INT_MAX;`. What is wrong?

- [ ] Nothing, signed overflow wraps to a negative value
- [x] Signed overflow is undefined behavior; the check is after the fact and the compiler may delete it
- [ ] It should check `result > INT_MAX`
- [ ] It should use `unsigned` for `d`

Signed integer overflow is UB, and optimizers do assume it doesn't happen (a check like `result < 0` after
adding non-negative values can be removed). Check before: `if (result > (INT_MAX - d) / 10)`.
`result > INT_MAX` can never be true for an `int`.
:::

:::quiz
Why is this `itoa` wrong for one input?

```cpp
void itoa(int x, char* out) {
    if (x < 0) { *out++ = '-'; x = -x; }
    // ... digits of x ...
}
```

- [ ] It fails for `0`
- [x] `-INT_MIN` overflows (undefined behavior)
- [ ] It fails for `INT_MAX`
- [ ] Negative numbers need a two's-complement conversion first

`INT_MIN` has no positive counterpart in `int`. Convert to unsigned first:
`unsigned mag = x < 0 ? 0u - static_cast<unsigned>(x) : x;`. Also check that `0` prints `"0"` (use
`do`/`while`).
:::

:::quiz
`isdigit(c)` where `c` is a plain `char` read from a UART that can hold any byte. What is the problem?

- [ ] None, `isdigit` accepts any `char`
- [x] If `char` is signed, a byte above 127 is negative, and passing a negative value other than `EOF` is undefined behavior
- [ ] `isdigit` is not available in C++
- [ ] It returns `true` for hex digits

The `<cctype>` functions take an `int` that must be representable as `unsigned char` or be `EOF`. Cast:
`isdigit(static_cast<unsigned char>(c))`, or just compare with `'0'` and `'9'`.
:::

:::quiz
What is the complexity of this loop?

```cpp
for (std::size_t i = 0; i < std::strlen(s); ++i)
    if (s[i] == ',') ++commas;
```

- [ ] `O(n)`
- [x] `O(n^2)` unless the compiler can prove `s` doesn't change
- [ ] `O(log n)`
- [ ] `O(1)`

`strlen` is `O(n)` and it runs every iteration. Compute it once, or loop `while (*p)`.
:::

:::quiz
To print a `uint32_t` as 8 hex digits with no `printf`, which is the cleanest approach?

- [ ] Repeated `% 16` and `/ 16`, then reverse
- [x] For `shift` from 28 down to 0 in steps of 4: `digits[(v >> shift) & 0xF]`
- [ ] `std::to_string(v)` then convert each character
- [ ] Cast to `char*` and print the bytes

Taking nibbles from the top gives the digits in order, at fixed width, with only shifts and masks. The
first option works but needs a reversal and a padding step.
:::

:::quiz
Reverse the words of `"the quick fox"` in place with `O(1)` extra space. Which plan works?

- [x] Reverse the whole string, then reverse each word
- [ ] Reverse each word, then nothing else
- [ ] Swap the first and last words, then recurse
- [ ] Split into a `std::vector<std::string>` and join backwards

Reversing all characters gives `"xof kciuq eht"`; reversing each word gives `"fox quick the"`. The vector
version works but uses `O(n)` extra memory, which is the point of the constraint.
:::

## Exercises

:::exercise String primitives {easy}
Implement three functions without calling the C library:

- `std::size_t myStrlen(const char* s)`
- `int myStrcmp(const char* a, const char* b)`: negative, zero or positive; bytes compare as
  `unsigned char`
- `char* myStrncpy(char* dst, const char* src, std::size_t n)` with the exact `strncpy` semantics: copy
  at most `n` characters; if `src` is shorter, fill the rest of the `n` bytes with `'\0'`; never write
  more than `n` bytes; return `dst`.

**Input:** commands, one per line. A word `@` means the empty string.

- `len S` prints `myStrlen(S)`.
- `cmp A B` prints `<`, `=` or `>` from the sign of `myStrcmp(A, B)`.
- `ncpy N S` copies into an 8-byte buffer pre-filled with `#` (`N <= 8`) and prints the 8 bytes, with
  `'\0'` shown as `.`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>

std::size_t myStrlen(const char* s) {
    (void)s;
    return 0;
}

int myStrcmp(const char* a, const char* b) {
    (void)a; (void)b;
    return 0;
}

char* myStrncpy(char* dst, const char* src, std::size_t n) {
    std::size_t i = 0;
    for (; i < n && src[i]; ++i) dst[i] = src[i];
    if (i < n) dst[i] = '\0';     // like strcpy: terminate once (is that what strncpy does?)
    return dst;
}

int main() {
    std::string cmd;
    auto word = [] { std::string w; std::cin >> w; return w == "@" ? std::string() : w; };
    while (std::cin >> cmd) {
        if (cmd == "len") {
            std::string s = word();
            std::cout << myStrlen(s.c_str()) << '\n';
        } else if (cmd == "cmp") {
            std::string a = word(), b = word();
            int r = myStrcmp(a.c_str(), b.c_str());
            std::cout << (r < 0 ? '<' : r > 0 ? '>' : '=') << '\n';
        } else if (cmd == "ncpy") {
            std::size_t n;
            std::cin >> n;
            std::string s = word();
            char buf[8];
            for (char& c : buf) c = '#';
            myStrncpy(buf, s.c_str(), n);
            for (char c : buf) std::cout << (c == '\0' ? '.' : c);
            std::cout << '\n';
        }
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>

std::size_t myStrlen(const char* s) {
    const char* p = s;
    while (*p) ++p;
    return static_cast<std::size_t>(p - s);
}

int myStrcmp(const char* a, const char* b) {
    const auto* x = reinterpret_cast<const unsigned char*>(a);
    const auto* y = reinterpret_cast<const unsigned char*>(b);
    while (*x && *x == *y) { ++x; ++y; }
    return *x - *y;
}

char* myStrncpy(char* dst, const char* src, std::size_t n) {
    std::size_t i = 0;
    for (; i < n && src[i]; ++i) dst[i] = src[i];
    for (; i < n; ++i) dst[i] = '\0';          // pad: exactly n bytes written, maybe no terminator
    return dst;
}

int main() {
    std::string cmd;
    auto word = [] { std::string w; std::cin >> w; return w == "@" ? std::string() : w; };
    while (std::cin >> cmd) {
        if (cmd == "len") {
            std::string s = word();
            std::cout << myStrlen(s.c_str()) << '\n';
        } else if (cmd == "cmp") {
            std::string a = word(), b = word();
            int r = myStrcmp(a.c_str(), b.c_str());
            std::cout << (r < 0 ? '<' : r > 0 ? '>' : '=') << '\n';
        } else if (cmd == "ncpy") {
            std::size_t n;
            std::cin >> n;
            std::string s = word();
            char buf[8];
            for (char& c : buf) c = '#';
            myStrncpy(buf, s.c_str(), n);
            for (char c : buf) std::cout << (c == '\0' ? '.' : c);
            std::cout << '\n';
        }
    }
}
```

```hint
`strcmp`: advance while both bytes are equal and not zero, then return the difference of the two bytes
read as `unsigned char`. Comparing `"ab"` with `"abc"` stops at `'\0'` versus `'c'`: negative.
```

```hint
`strncpy` keeps writing `'\0'` until it has written `n` bytes in total. If the source fills all `n`, it
writes no terminator at all.
```

```checks
mustnot std::strlen|std::strcmp|std::strncpy|\bstrlen\s*\(|\bstrcmp\s*\(|\bstrncpy\s*\( :: Write the functions yourself.
```

```stdin
len hello
len @
cmp abc abd
cmp abc abc
cmp abcd abc
ncpy 8 hi
ncpy 4 abcdef
```

```expected
5
0
<
=
>
hi......
abcd####
```

```stdin
cmp @ a
cmp @ @
cmp Zebra apple
ncpy 0 abc
ncpy 3 abc
ncpy 6 @
len aVeryLongIdentifierName
```

```expected hidden
<
=
<
########
abc#####
......##
23
```
:::

:::exercise memset and memmove {medium}
Implement `void* myMemset(void* p, int value, std::size_t n)` and
`void* myMemmove(void* dst, const void* src, std::size_t n)` with the standard semantics (`memset` stores
`static_cast<unsigned char>(value)` in each byte; `memmove` works for overlapping ranges in both
directions). Both return their first argument. Don't call `memset`, `memcpy`, `memmove`, `std::fill` or
`std::copy`, and don't use a temporary buffer.

The harness owns a 16-byte buffer that starts as `0123456789ABCDEF`.

**Input:** commands `set DST CHAR N` (calls `myMemset(buf + DST, CHAR, N)`) and `move DST SRC N` (calls
`myMemmove(buf + DST, buf + SRC, N)`). All ranges are inside the buffer.

**Output:** the 16-byte buffer after each command.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>

void* myMemset(void* p, int value, std::size_t n) {
    auto* d = static_cast<unsigned char*>(p);
    for (std::size_t i = 0; i < n; ++i) d[i] = static_cast<unsigned char>(value);
    return p;
}

void* myMemmove(void* dst, const void* src, std::size_t n) {
    auto* d = static_cast<unsigned char*>(dst);
    const auto* s = static_cast<const unsigned char*>(src);
    for (std::size_t i = 0; i < n; ++i) d[i] = s[i];
    return dst;
}

int main() {
    char buf[17] = "0123456789ABCDEF";
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "set") {
            std::size_t dst, n;
            char c;
            std::cin >> dst >> c >> n;
            myMemset(buf + dst, c, n);
        } else {
            std::size_t dst, src, n;
            std::cin >> dst >> src >> n;
            myMemmove(buf + dst, buf + src, n);
        }
        std::cout << std::string(buf, 16) << '\n';
    }
}
```

```cpp solution
#include <cstddef>
#include <functional>
#include <iostream>
#include <string>

void* myMemset(void* p, int value, std::size_t n) {
    auto* d = static_cast<unsigned char*>(p);
    const auto v = static_cast<unsigned char>(value);
    while (n--) *d++ = v;
    return p;
}

void* myMemmove(void* dst, const void* src, std::size_t n) {
    auto* d = static_cast<unsigned char*>(dst);
    const auto* s = static_cast<const unsigned char*>(src);
    if (d == s || n == 0) return dst;
    if (std::less<>()(d, s)) {
        for (std::size_t i = 0; i < n; ++i) d[i] = s[i];
    } else {
        for (std::size_t i = n; i-- > 0;) d[i] = s[i];
    }
    return dst;
}

int main() {
    char buf[17] = "0123456789ABCDEF";
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "set") {
            std::size_t dst, n;
            char c;
            std::cin >> dst >> c >> n;
            myMemset(buf + dst, c, n);
        } else {
            std::size_t dst, src, n;
            std::cin >> dst >> src >> n;
            myMemmove(buf + dst, buf + src, n);
        }
        std::cout << std::string(buf, 16) << '\n';
    }
}
```

```hint
`memset` in the starter is already fine. The bug is `memmove` when the destination starts inside the
source range: trace `move 1 0 4` on paper.
```

```hint
Backwards loop with an unsigned index: `for (std::size_t i = n; i-- > 0;) d[i] = s[i];`
```

```checks
mustnot \bmemmove\s*\(|\bmemcpy\s*\(|\bmemset\s*\(|std::fill|std::copy :: Implement the copies yourself.
```

```stdin
move 1 0 4
set 0 x 2
move 0 2 6
```

```expected
0012356789ABCDEF
xx12356789ABCDEF
1235676789ABCDEF
```

```stdin
move 8 0 8
move 0 8 8
set 15 z 1
move 3 3 5
set 4 q 0
move 2 3 13
move 3 0 13
```

```expected hidden
0123456701234567
0123456701234567
012345670123456z
012345670123456z
012345670123456z
01345670123456zz
0130134567012345
```
:::

:::exercise Parse a number from a UART line {medium}
Write `int parseInt(const char* s, std::size_t* consumed)` in the spirit of `strtol`:

1. Skip leading spaces and tabs.
2. Read an optional `+` or `-`.
3. Read decimal digits until a non-digit.
4. If there are no digits, return `0` and set `*consumed = 0` (nothing was consumed, not even spaces or
   the sign).
5. Otherwise set `*consumed` to the number of characters consumed (whitespace, sign and digits) and
   return the value, **clamped** to `[-2147483648, 2147483647]` on overflow. Keep consuming digits after
   overflow.

Accumulate in `int` only (no wider type), detecting overflow before it happens, and don't use
`atoi`, `strtol`, `stoi`, `from_chars` or streams for the parsing.

**Input:** one test line per input line (may be empty).

**Output:** `VALUE CONSUMED` per line.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>

int parseInt(const char* s, std::size_t* consumed) {
    int v = 0;
    std::size_t i = 0;
    while (s[i] >= '0' && s[i] <= '9') v = v * 10 + (s[i++] - '0');
    *consumed = i;
    return v;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::size_t used = 0;
        int v = parseInt(line.c_str(), &used);
        std::cout << v << ' ' << used << '\n';
    }
}
```

```cpp solution
#include <climits>
#include <cstddef>
#include <iostream>
#include <string>

int parseInt(const char* s, std::size_t* consumed) {
    std::size_t i = 0;
    while (s[i] == ' ' || s[i] == '\t') ++i;
    bool neg = false;
    if (s[i] == '+' || s[i] == '-') neg = s[i++] == '-';
    if (!(s[i] >= '0' && s[i] <= '9')) {
        *consumed = 0;
        return 0;
    }
    int v = 0;            // accumulate negatively: the negative range reaches INT_MIN
    bool overflow = false;
    for (; s[i] >= '0' && s[i] <= '9'; ++i) {
        int d = s[i] - '0';
        if (overflow) continue;
        if (v < (INT_MIN + d) / 10) { overflow = true; continue; }
        v = v * 10 - d;
    }
    *consumed = i;
    if (overflow) return neg ? INT_MIN : INT_MAX;
    if (neg) return v;
    return v == INT_MIN ? INT_MAX : -v;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::size_t used = 0;
        int v = parseInt(line.c_str(), &used);
        std::cout << v << ' ' << used << '\n';
    }
}
```

```hint
Remember the position before skipping whitespace is 0: when there are no digits, `*consumed` must be 0
even if you skipped spaces or a sign.
```

```hint
Overflow check for a non-negative accumulator: before `v = v * 10 + d`, test `v > (INT_MAX - d) / 10`.
Or accumulate the negative value, whose range reaches `INT_MIN`, and test `v < (INT_MIN + d) / 10`.
```

```checks
mustnot \batoi\s*\(|strtol|stoi|stol|from_chars|stringstream|sscanf :: Parse the digits yourself.
mustnot long\s+long|int64_t|\blong\b :: Detect overflow without a wider type.
```

```stdin
42
   -17 volts
+8
abc
  -
2147483647
2147483648
```

```expected
42 2
-17 6
8 2
0 0
0 0
2147483647 10
2147483647 10
```

```stdin
-2147483648
-2147483649
	  99rpm

99999999999999999999x
+-5
-0
007
```

```expected hidden
-2147483648 11
-2147483648 11
99 5
0 0
2147483647 20
0 0
0 2
7 3
```
:::

:::exercise Register dump without printf {easy}
Firmware without `printf` still needs to log register values. Write
`void toHex(std::uint32_t v, char* out)` which writes `0x` plus exactly 8 uppercase hex digits and a
terminator (11 bytes), and `void toDec(std::int32_t v, char* out)` which writes the signed decimal value
and a terminator (at most 12 bytes). Both must work for every value, including `INT32_MIN`.

Don't use `printf`-family functions, `std::to_string`, `std::to_chars`, streams' `std::hex`/`std::setw`,
or `std::string` for the conversion.

**Input:** unsigned 32-bit values in decimal, one per line.

**Output:** for each `v`: the hex form of `v`, a space, then the decimal form of the same bits read as
`int32_t`.

```cpp starter
#include <cstdint>
#include <iostream>

void toHex(std::uint32_t v, char* out) {
    (void)v;
    out[0] = '\0';
}

void toDec(std::int32_t v, char* out) {
    (void)v;
    out[0] = '\0';
}

int main() {
    unsigned long long x;
    while (std::cin >> x) {
        auto v = static_cast<std::uint32_t>(x);
        char h[11], d[12];
        toHex(v, h);
        toDec(static_cast<std::int32_t>(v), d);
        std::cout << h << ' ' << d << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>

void toHex(std::uint32_t v, char* out) {
    static const char digits[] = "0123456789ABCDEF";
    *out++ = '0';
    *out++ = 'x';
    for (int shift = 28; shift >= 0; shift -= 4) *out++ = digits[(v >> shift) & 0xFu];
    *out = '\0';
}

void toDec(std::int32_t v, char* out) {
    // Magnitude as unsigned: well-defined even for INT32_MIN.
    std::uint32_t mag = v < 0 ? 0u - static_cast<std::uint32_t>(v) : static_cast<std::uint32_t>(v);
    char tmp[11];
    int n = 0;
    do {
        tmp[n++] = static_cast<char>('0' + mag % 10);
        mag /= 10;
    } while (mag);
    if (v < 0) *out++ = '-';
    while (n) *out++ = tmp[--n];   // digits came out least significant first
    *out = '\0';
}

int main() {
    unsigned long long x;
    while (std::cin >> x) {
        auto v = static_cast<std::uint32_t>(x);
        char h[11], d[12];
        toHex(v, h);
        toDec(static_cast<std::int32_t>(v), d);
        std::cout << h << ' ' << d << '\n';
    }
}
```

```hint
Hex: for `shift = 28, 24, ..., 0`, the digit is `"0123456789ABCDEF"[(v >> shift) & 0xF]`.
```

```hint
Decimal: `-v` overflows for `INT32_MIN`. Compute the magnitude in `uint32_t`: `0u - static_cast<std::uint32_t>(v)`.
Use `do`/`while` so `0` prints one digit.
```

```checks
mustnot printf|to_string|to_chars|std::hex|setw|std::string :: Convert the value yourself.
```

```stdin
42
0
4294967295
```

```expected
0x0000002A 42
0x00000000 0
0xFFFFFFFF -1
```

```stdin
2147483648
2147483647
3735928559
16
1000000000
```

```expected hidden
0x80000000 -2147483648
0x7FFFFFFF 2147483647
0xDEADBEEF -559038737
0x00000010 16
0x3B9ACA00 1000000000
```
:::

:::exercise Reverse in place {medium}
Write `void reverseRange(char* first, char* last)` that reverses the characters in `[first, last)` in
place, and use it to write `void reverseWords(char* s, std::size_t n)` that reverses the **order of the
words** in place: reverse the whole buffer, then reverse each maximal run of non-space characters. Spaces
stay where the mirror image puts them (so `"a  bc"` becomes `"bc  a"`). No extra buffer, no
`std::reverse`, no `std::string` operations inside the two functions.

**Input:** lines of text (letters, digits, punctuation and spaces; possibly empty).

**Output:** for each line, two lines: `rev:` plus a space plus the fully reversed line, then `words:` plus
a space plus the line with its word order reversed (starting from the original line).

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>

void reverseRange(char* first, char* last) {
    (void)first; (void)last;
}

void reverseWords(char* s, std::size_t n) {
    reverseRange(s, s + n);
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::string a = line, b = line;
        reverseRange(a.data(), a.data() + a.size());
        reverseWords(b.data(), b.size());
        std::cout << "rev: " << a << "\nwords: " << b << '\n';
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>

void reverseRange(char* first, char* last) {
    while (first < last) {
        --last;
        if (first == last) break;
        char t = *first;
        *first = *last;
        *last = t;
        ++first;
    }
}

void reverseWords(char* s, std::size_t n) {
    reverseRange(s, s + n);
    std::size_t i = 0;
    while (i < n) {
        while (i < n && s[i] == ' ') ++i;
        std::size_t start = i;
        while (i < n && s[i] != ' ') ++i;
        reverseRange(s + start, s + i);
    }
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::string a = line, b = line;
        reverseRange(a.data(), a.data() + a.size());
        reverseWords(b.data(), b.size());
        std::cout << "rev: " << a << "\nwords: " << b << '\n';
    }
}
```

```hint
Two pointers: swap `*first` and `*(last - 1)`, move both inward, stop when they meet or cross. An empty
range (`first == last`) must do nothing.
```

```hint
After reversing the whole line, scan for runs of non-space characters and reverse each run.
```

```checks
mustnot std::reverse|std::swap_ranges|reverse_copy :: Swap the characters yourself.
```

```stdin
the quick fox
embedded
a  bc
```

```expected
rev: xof kciuq eht
words: fox quick the
rev: deddebme
words: embedded
rev: cb  a
words: bc  a
```

```stdin
x

 lead and trail 
UART1 TX ready!
```

```expected hidden
rev: x
words: x
rev: 
words: 
rev:  liart dna dael 
words:  trail and lead 
rev: !ydaer XT 1TRAU
words: ready! TX UART1
```
:::
