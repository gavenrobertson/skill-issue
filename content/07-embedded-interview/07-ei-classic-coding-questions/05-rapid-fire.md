---
title: "Classic Embedded Coding Questions: Rapid Fire"
summary: Day 25 review - 37 fast questions in the style of a phone screen - spot the bug in short memcpy, atoi, ring buffer and bit-twiddling snippets, predict the output of promotion and macro traps, and name the complexity - aim for under 30 seconds each.
---

This is the speed round. Phone screens and the first ten minutes of an onsite often go exactly like this:
a short snippet, "what's wrong with it?" or "what does it print?", and the interviewer moves on as soon
as you answer. Rules for yourself:

- **Answer in under 30 seconds**, then say the fix in one sentence. That is what a strong candidate
  sounds like.
- **Assume** a typical 32-bit or 64-bit target with 32-bit `int`, two's complement, `char` signed on x86
  (unsigned on ARM GCC), unless the question says otherwise. When the answer depends on the platform, say
  so: that is often the answer the interviewer wants.
- Every "predict the output" snippet below was compiled with `g++ -std=c++20` on x86-64 Linux.

Track your score. Below 30 of 37: re-read the lessons for the questions you missed. Go deeper:
[Pitfalls that sink candidates](#/learn/iv-the-interview-game/pitfalls-that-sink-candidates).

## Spot the bug

:::quiz
```cpp
char* dup(const char* s) {
    char* d = static_cast<char*>(std::malloc(std::strlen(s)));
    std::strcpy(d, s);
    return d;
}
```

What is the bug?

- [ ] `strcpy` doesn't copy the terminator
- [x] The allocation is one byte short: the terminator needs `strlen(s) + 1`
- [ ] `malloc` must be cast with `reinterpret_cast`
- [ ] Nothing

`strcpy` writes the terminator too, one byte past the allocation. (The missing null check on `malloc`'s
result is a second issue to mention.)
:::

:::quiz
```cpp
for (std::uint8_t i = 0; i < 256; ++i) table[i] = 0;
```

What happens?

- [ ] It clears 256 entries
- [ ] It clears 255 entries
- [x] An infinite loop: `i` wraps from 255 to 0 and is always `< 256`
- [ ] Compile error

`i < 256` is always true for a `uint8_t` (`-Wextra` warns that the comparison is always true). Use an
`int` or `std::size_t` counter.
:::

:::quiz
```cpp
void clearBackwards(std::uint8_t* p, std::size_t n) {
    for (std::size_t i = n - 1; i >= 0; --i) p[i] = 0;
}
```

What is wrong?

- [ ] It skips index 0
- [x] `i >= 0` is always true for an unsigned type: it never stops and writes out of bounds
- [ ] It should use `int`
- [ ] Nothing for `n > 0`

After `i = 0`, `--i` wraps to `SIZE_MAX`. Also `n == 0` starts at `SIZE_MAX`. Use `for (std::size_t i = n;
i-- > 0;)`.
:::

:::quiz
```cpp
#define SQUARE(x) x * x
int k = 3;
int r = SQUARE(k + 1);
```

What is `r`?

- [ ] 16
- [x] 7
- [ ] 10
- [ ] Undefined behavior

It expands to `k + 1 * k + 1` = `3 + 3 + 1`. Parenthesize the parameter and the whole body, or better, use
a `constexpr` function.
:::

:::quiz
```cpp
#define MAX(a, b) ((a) > (b) ? (a) : (b))
int p = 5, q = 3;
int m = MAX(p++, q);
```

What are `m` and `p` afterwards?

- [ ] `m = 5, p = 6`
- [x] `m = 6, p = 7`
- [ ] `m = 5, p = 7`
- [ ] Undefined behavior

`p++` appears twice in the expansion and the chosen branch evaluates it again. `std::max` or a template
function evaluates each argument once.
:::

:::quiz
```cpp
volatile bool done = false;   // set by an ISR
// ...
bool done2 = false;            // set by another ISR
void waitBoth() { while (!done || !done2) {} }
```

Which variable makes the wait loop broken?

- [ ] `done`
- [x] `done2`, because it isn't `volatile` (or atomic), so the compiler may read it once and loop forever
- [ ] Both
- [ ] Neither; function calls prevent caching

Nothing in the loop body tells the compiler that `done2` can change, so it may hoist the load. Shared
flags with an ISR need `volatile` (or `std::atomic`, which also orders the surrounding accesses).
:::

:::quiz
```cpp
int myAtoi(const char* s) {
    int r = 0;
    while (*s >= '0' && *s <= '9') r = r * 10 + *s++;
    return r;
}
```

What does `myAtoi("12")` return?

- [ ] `12`
- [x] `540`
- [ ] `0`
- [ ] Undefined behavior

It adds the character codes, not the digit values: `'1'` is 49 and `'2'` is 50, so `0 * 10 + 49 = 49`,
then `49 * 10 + 50 = 540`. The fix is `r = r * 10 + (*s++ - '0')` (plus an overflow check before it).
:::

:::quiz
```cpp
const char* toStr(int v) {
    char buf[12];
    itoaInto(v, buf);
    return buf;
}
```

What is the bug?

- [ ] `buf` is too small for `INT_MIN`
- [x] It returns a pointer to a local array that dies when the function returns
- [ ] `const char*` can't point to a `char` array
- [ ] Nothing

The caller reads a dangling pointer; it may "work" until the next function call overwrites the stack.
Pass the buffer in, return `std::array<char, 12>`, or use a static buffer (and document it's not
reentrant). 12 bytes is exactly enough for `"-2147483648"` plus the terminator.
:::

:::quiz
```cpp
char name[8];
std::strncpy(name, input, sizeof name);
log(name);    // log expects a null-terminated string
```

What is the bug?

- [ ] `sizeof name` is the size of a pointer
- [x] If `input` has 8 or more characters, `name` isn't terminated
- [ ] `strncpy` doesn't copy when `input` is longer
- [ ] Nothing, `strncpy` always terminates

Add `name[sizeof name - 1] = '\0';` after the call, or use `snprintf(name, sizeof name, "%s", input)`.
:::

:::quiz
```cpp
void push(std::uint8_t b) {
    if (count < N) {
        buf[head++] = b;
        ++count;
    }
}
```

This is a circular buffer's push. What is missing?

- [ ] A check for `count > 0`
- [x] Wrapping `head` back to 0 (`head = (head + 1) % N`), so it writes past the end of `buf`
- [ ] `volatile` on `buf`
- [ ] Nothing

After `N` pushes and some pops, `head` reaches `N` while `count < N`, and the next push writes out of
bounds.
:::

:::quiz
```cpp
std::int16_t window[16];
std::int16_t sum = 0;           // running sum for a moving average
sum += sample; sum -= oldest;
```

What is the bug?

- [ ] `sum` should be unsigned
- [x] `sum` is too narrow: 16 samples of up to 32767 need 20 bits, so it overflows
- [ ] Subtraction should come first
- [ ] `window` should be `int32_t`

The running sum needs `int32_t`. Storing an out-of-range value into `int16_t` wraps (implementation-defined
before C++20, modular since) and the average becomes garbage.
:::

:::quiz
```cpp
std::uint8_t checksum(const char* s) {   // s = "$GPGGA,...*47"
    std::uint8_t c = 0;
    for (const char* p = s; *p && *p != '*'; ++p) c ^= *p;
    return c;
}
```

Why does it never match the transmitted NMEA checksum?

- [ ] It should use addition
- [x] It includes the leading `$`, which isn't part of the checksum
- [ ] It should stop at `\r`
- [ ] `uint8_t` is too small

Start at `s + 1`. XOR-ing in `$` (0x24) flips the result.
:::

:::quiz
```cpp
if (status & READY_MASK == READY_MASK) startTransfer();
```

What is the bug?

- [ ] Nothing
- [x] `==` binds tighter than `&`, so it computes `status & (READY_MASK == READY_MASK)`, i.e. `status & 1`
- [ ] It should use `&&`
- [ ] `READY_MASK` must be `unsigned`

Write `(status & READY_MASK) == READY_MASK`. GCC warns with `-Wparentheses` (in `-Wall`).
:::

:::quiz
```cpp
void reverse(char* s) {
    int n = std::strlen(s);
    for (int i = 0; i < n; ++i) std::swap(s[i], s[n - 1 - i]);
}
```

What does `reverse` do to `"abcd"`?

- [ ] Reverses it to `"dcba"`
- [x] Leaves it as `"abcd"`
- [ ] Produces `"dbca"`
- [ ] Undefined behavior

The loop swaps every pair twice. Stop at `i < n / 2`.
:::

:::quiz
```cpp
void* pool_alloc();          // fixed-block pool with an embedded free list
void pool_free(void* p);

void* a = pool_alloc();
pool_free(a);
pool_free(a);
void* b = pool_alloc();
void* c = pool_alloc();
```

What is the likely result?

- [ ] `b` and `c` are different blocks
- [x] `b` and `c` are the same block: the double free put it on the free list twice
- [ ] The second `pool_free` is ignored
- [ ] A compile error

The block's link pointed to itself after the second free, so it's handed out twice and two owners
corrupt each other's data. Debug builds should track allocation state to catch this.
:::

:::quiz
```cpp
std::printf("%d\n", sizeof(int));
```

What is wrong?

- [ ] Nothing, it prints 4
- [x] `sizeof` yields `std::size_t`; `%d` is the wrong format (undefined behavior); use `%zu`
- [ ] `printf` can't print expressions
- [ ] It must be `std::cout`

On many 64-bit platforms it happens to print 4, which is why the bug survives. `-Wformat` (in `-Wall`)
catches it.
:::

## Predict the output

:::quiz
```cpp
std::uint8_t a = 200, b = 100;
auto c = a + b;
std::uint8_t d = a + b;
std::cout << c << ' ' << +d << '\n';
```

- [ ] `44 44`
- [x] `300 44`
- [ ] `300 300`
- [ ] `44 300`

`a + b` is computed in `int` (integer promotion), so `c` is an `int` 300. Storing into `uint8_t` keeps it
modulo 256: 44. `+d` prints it as a number instead of a character.
:::

:::quiz
```cpp
unsigned u = 1;
int i = -1;
std::cout << (i < u) << '\n';
```

- [ ] `1`
- [x] `0`
- [ ] Compile error
- [ ] Undefined behavior

`i` is converted to `unsigned` (4294967295) for the comparison. `-Wall -Wextra` warns
(`-Wsign-compare`). Use `std::cmp_less(i, u)` in C++20.
:::

:::quiz
```cpp
unsigned short us = 1;
unsigned int   ui = 1;
std::cout << (us - 2 < 0) << ' ' << (ui - 2 < 0) << '\n';
```

- [ ] `0 0`
- [x] `1 0`
- [ ] `1 1`
- [ ] `0 1`

`us` is promoted to `int`, so `us - 2` is -1. `ui - 2` stays `unsigned` and wraps to 4294967295. Types
narrower than `int` behave like signed numbers in arithmetic; that surprises people on 8- and 16-bit
register values.
:::

:::quiz
```cpp
void f(int a[10]) { std::cout << sizeof(a) << '\n'; }
int arr[10];
f(arr);    // on x86-64
```

- [ ] `40`
- [x] `8`
- [ ] `10`
- [ ] `4`

An array parameter is really a pointer parameter. GCC warns (`-Wsizeof-array-argument`). Pass the size,
or take `std::span<int>` or `int (&a)[10]`.
:::

:::quiz
```cpp
char ch = static_cast<char>(255);
std::cout << static_cast<int>(ch) << '\n';
```

On x86-64 Linux this prints `-1`. What does it print on a typical ARM Linux or bare-metal ARM GCC target?

- [ ] `-1`
- [x] `255`
- [ ] `0`
- [ ] It doesn't compile

Plain `char` is signed on x86 and unsigned on ARM (by ABI). Code that stores bytes in `char` behaves
differently on the PC test build and the target: use `std::uint8_t` for bytes.
:::

:::quiz
```cpp
std::cout << -7 / 2 << ' ' << -7 % 2 << '\n';
```

- [ ] `-4 1`
- [x] `-3 -1`
- [ ] `-3 1`
- [ ] `-4 -1`

Division truncates toward zero, and the remainder has the sign of the dividend, so that
`(a / b) * b + a % b == a`. A "is it odd?" test written `x % 2 == 1` fails for negative odd numbers.
:::

:::quiz
```cpp
std::int32_t y = INT32_MIN;
std::cout << (y >> 31) << '\n';
```

- [ ] `1`
- [x] `-1`
- [ ] `0`
- [ ] Undefined behavior

Right-shifting a negative value is arithmetic (sign-extending): defined in C++20, implementation-defined
before, but arithmetic on every mainstream compiler. All 32 bits become 1: -1.
:::

:::quiz
```cpp
void xswap(int* a, int* b) { *a ^= *b; *b ^= *a; *a ^= *b; }
int z = 9;
xswap(&z, &z);
std::cout << z << '\n';
```

- [ ] `9`
- [x] `0`
- [ ] `18`
- [ ] Undefined behavior

The first line computes `z ^ z = 0`, and the value is lost. This is why XOR swap is a trivia answer,
not production code.
:::

:::quiz
```cpp
char buf[2] = {0x01, static_cast<char>(0x80)};
std::uint16_t v = buf[0] << 8 | buf[1];
std::cout << std::hex << v << '\n';     // x86-64, char is signed
```

- [ ] `180`
- [x] `ff80`
- [ ] `80`
- [ ] `8001`

`buf[1]` is the signed `char` -128, promoted to `int` `0xFFFFFF80`; OR-ing sets the high bits. Use
`std::uint8_t` buffers. On ARM (unsigned `char`) the same code prints `180`: a classic "works on target,
fails in the unit test" bug.
:::

:::quiz
```cpp
std::uint16_t w = 0xFFFF;
std::cout << (w + 1) << '\n';
```

- [ ] `0`
- [x] `65536`
- [ ] `-1`
- [ ] Undefined behavior

Promotion to `int` again: the addition happens in 32 bits. Only when you store the result back into a
`uint16_t` does it wrap to 0.
:::

:::quiz
```cpp
unsigned x = 4;
std::cout << (x & (x - 1) == 0) << '\n';
```

- [ ] `1`
- [x] `0`
- [ ] `4`
- [ ] Compile error

It parses as `x & ((x - 1) == 0)`, i.e. `4 & 0`. So an `isPow2` written this way says 4 is not a power of
two.
:::

:::quiz
```cpp
struct S { char a; int b; char c; };
std::cout << sizeof(S) << '\n';      // x86-64 or 32-bit ARM
```

- [ ] `6`
- [ ] `8`
- [x] `12`
- [ ] `16`

`a` at 0, 3 bytes of padding, `b` at 4, `c` at 8, 3 bytes of tail padding to keep the size a multiple of 4.
Ordering the members `int, char, char` gives 8.
:::

:::quiz
```cpp
std::uint8_t cnt = 0;
for (int t = 0; t < 300; ++t) ++cnt;
std::cout << +cnt << '\n';
```

- [ ] `300`
- [ ] `255`
- [x] `44`
- [ ] Undefined behavior

Unsigned arithmetic wraps: `300 mod 256 = 44`. (A `uint8_t` event counter in an ISR wraps after 256
events: fine if you only use differences, a bug if you compare absolute values.)
:::

:::quiz
```cpp
int vals[] = {1, 2, 3};
int* p = vals;
int first = *p++;
std::cout << first << ' ' << *p << '\n';
```

- [ ] `2 2`
- [x] `1 2`
- [ ] `1 1`
- [ ] `2 3`

`*p++` is `*(p++)`: it reads the element and then advances the pointer. That's the idiom behind
`*d++ = *s++` in `memcpy` and `strcpy`.
:::

## Complexity

:::quiz
What is the time complexity of Kernighan's popcount (`while (x) { x &= x - 1; ++c; }`)?

- [ ] `O(1)` always
- [x] `O(k)` where `k` is the number of set bits
- [ ] `O(log n)` in the value
- [ ] `O(32)` always

One iteration per set bit: 0 iterations for 0, 32 for `0xFFFFFFFF`. The table and SWAR versions are
constant time.
:::

:::quiz
Building a string with `strcat(buf, piece)` for each of `k` pieces, with a total length `n`. What is the
cost?

- [ ] `O(n)`
- [x] `O(k * n)` in the worst case: each `strcat` rescans `buf` from the start to find its end
- [ ] `O(k)`
- [ ] `O(n log n)`

Keep a pointer (or length) to the end and append there, which makes the whole build `O(n)`.
:::

:::quiz
An LRU cache of capacity `C` on a microcontroller uses index-linked lists for recency and a **linear
scan** to find keys. What are the costs of `get`?

- [ ] `O(1)`
- [x] `O(C)` to find the key, then `O(1)` to move it to the front
- [ ] `O(log C)`
- [ ] `O(C^2)`

For `C` around 16-64 a scan through contiguous arrays is fast and predictable. For large `C`, add a
fixed-size hash table to get `O(1)` average lookup.
:::

:::quiz
What are the time and extra-space costs of a correct `memmove` of `n` bytes without a temporary buffer?

- [ ] `O(n)` time, `O(n)` space
- [x] `O(n)` time, `O(1)` space
- [ ] `O(n^2)` time, `O(1)` space
- [ ] `O(n log n)` time, `O(1)` space

Choosing the copy direction is enough to handle overlap. A temporary buffer would cost `O(n)` memory, a
real problem with a 2 KB stack.
:::

:::quiz
A sorted `const` table of 256 calibration points lives in flash. Finding the segment for an input value by
binary search costs:

- [ ] `O(256)`
- [x] `O(log 256)`, about 8 comparisons
- [ ] `O(1)`
- [ ] `O(256 log 256)`

If the inputs are evenly spaced, you can even compute the index directly (`O(1)`), which is why
calibration tables are often sampled on a uniform grid.
:::

:::quiz
Which operation on a fixed-block pool allocator is **not** `O(1)`?

- [ ] Allocate (pop the free-list head)
- [ ] Free (push onto the free list)
- [x] Counting the free blocks by walking the free list
- [ ] Checking whether the pool is empty (head is null)

Walking the list is `O(free blocks)`. Keep a counter if you need it often (for example, a low-water mark
for diagnostics).
:::

:::quiz
`for (i = 0; i < strlen(s); ++i) s[i] = toupper(s[i]);` on a 1000-character string. Roughly how many
character reads does `strlen` do in total?

- [ ] About 1 000
- [ ] About 2 000
- [x] About 500 000 to 1 000 000 (it rescans the string every iteration)
- [ ] It depends only on the compiler

The loop body writes to `s`, so the compiler generally can't hoist `strlen` out of the condition:
`n` calls of `O(n)`. Compute the length once.
:::
