---
title: "Memory and the Language: Rapid Fire"
summary: Day 7 review. Thirty-five rapid-fire interview questions on volatile, static and linkage, memory sections, struct sizes and alignment, unions and bit-fields, pointers and declarations, function pointers, and the embedded subset of C++.
---

Run through these the way an interviewer would ask them: read, answer in a sentence, move on. Unless a
question says otherwise, assume a 64-bit Linux host (8-byte pointers, 32-bit `int`, 8-byte-aligned
`double`), GCC, C++20, and the usual headers. Questions about a 32-bit MCU say so. Redo the whole set at the
end of the week and again before the interview.

## volatile, static and linkage

:::quiz
Which of these need `volatile`? (Pick all that apply.)

- [x] A flag set in an interrupt handler and polled in the main loop
- [x] A memory-mapped peripheral status register
- [ ] A loop counter in a busy function
- [ ] A `const` lookup table in flash
- [ ] A variable shared between two RTOS tasks and protected by a mutex

The first two can change outside the compiler's view of the program. A mutex-protected variable doesn't
need `volatile`: the lock and unlock calls are already compiler barriers, and `volatile` wouldn't make it
thread-safe anyway.
:::

:::quiz
What is `std::uint32_t* volatile p;`?

- [ ] A pointer to a volatile `std::uint32_t`
- [x] A volatile pointer to an ordinary `std::uint32_t`
- [ ] A syntax error
- [ ] The same as `volatile std::uint32_t* p;`

`volatile` to the right of `*` qualifies the pointer itself. You'd use it for a pointer variable that an
ISR updates (for example the current position in a DMA buffer).
:::

:::quiz
What does this print?

```cpp
int counter() {
    static int c = 10;
    return c--;
}
int main() {
    std::cout << counter() << ' ';
    std::cout << counter() << ' ';
    std::cout << counter() << '\n';
}
```

- [ ] `10 10 10`
- [x] `10 9 8`
- [ ] `9 8 7`
- [ ] `10 9 9`

`c` is initialized once and keeps its value; `c--` returns the old value and then decrements.
:::

:::quiz
`int next() { static int n = 0; return ++n; }` and then `std::printf("%d %d\n", next(), next());`. What
can it print?

- [ ] Always `1 2`
- [ ] Always `2 1`
- [x] Either `1 2` or `2 1`: the order in which function arguments are evaluated is unspecified
- [ ] Undefined behavior: `n` is modified twice without sequencing

The two calls are indeterminately sequenced (each call runs completely, so it isn't UB), but which runs
first is up to the compiler. GCC on x86-64 typically prints `2 1`. Put the calls in separate statements.
:::

:::quiz
What does `static` do to a function defined at namespace scope in a `.cpp` file?

- [ ] Makes it run once
- [ ] Puts it in RAM
- [x] Gives it internal linkage: other translation units can't call it, and its name can't clash with theirs
- [ ] Makes it callable without an object

At namespace scope `static` is about linkage, not lifetime (functions always live for the whole program).
An unnamed namespace does the same thing in modern C++.
:::

:::quiz
A header declares `extern int g_mode;`, several `.cpp` files use `g_mode`, and no file defines it. What
happens?

- [ ] It compiles and `g_mode` is zero
- [ ] Compile error in every file that uses it
- [x] Each file compiles; the link fails with "undefined reference to `g_mode`"
- [ ] The linker creates it in `.bss` automatically

`extern` is only a declaration. Exactly one translation unit must define it (`int g_mode = 0;`). (C has
"tentative definitions" and `-fcommon`, which used to paper over this; C++ never did.)
:::

:::quiz
Where do these live on a Cortex-M: `static char log_buf[4096];` inside a function, and the global
`int boot_count = 0;`?

- [ ] Stack and `.data`
- [ ] `.data` and `.data`
- [x] `.bss` and `.bss`
- [ ] Heap and `.bss`

A `static` local has static storage duration, so it is not on the stack; zero or no initializer means
`.bss`. An explicit `= 0` also goes to `.bss`: there is nothing to copy from flash.
:::

:::quiz
Before C++17, a class declares `static int count;` and code uses `Foo::count`, but no `.cpp` contains
`int Foo::count;`. What happens?

- [ ] `count` is zero-initialized automatically
- [x] Link error: undefined reference to `Foo::count`
- [ ] Compile error at the declaration
- [ ] Each object gets its own `count`

The in-class line is only a declaration. Since C++17 you can write `static inline int count = 0;` in the
class (or use `constexpr` for constants) and skip the separate definition.
:::

:::quiz
What runs **first** after a Cortex-M comes out of reset, before any C or C++ code?

- [ ] `main`
- [ ] Global constructors
- [x] The core loads the stack pointer from the first word of the vector table and jumps to the address in the second (the reset handler)
- [ ] The `.data` copy loop

Then the reset handler copies `.data`, zeroes `.bss`, usually calls `SystemInit`, runs the global
constructors, and finally calls `main`.
:::

## Structs, unions and bit-fields

:::quiz
What is `sizeof(struct { double d; char c; })`?

- [ ] 9
- [ ] 12
- [x] 16
- [ ] 10

`d` at 0, `c` at 8, then 7 bytes of tail padding so the size is a multiple of the alignment (8). Putting
the `char` first doesn't help: it's still 16.
:::

:::quiz
What is `sizeof(struct { char a; char b; short s; int i; })`?

- [x] 8
- [ ] 12
- [ ] 10
- [ ] 16

`a` 0, `b` 1, `s` 2, `i` 4: no padding at all, because the members are already in an order where each
lands on its alignment.
:::

:::quiz
What is `sizeof(struct { short s; char c[3]; })`?

- [ ] 5
- [x] 6
- [ ] 8
- [ ] 4

`s` at 0 to 1, `c` at 2 to 4, then one byte of tail padding to a multiple of 2.
:::

:::quiz
What is `sizeof(union { char c[5]; int i; })`?

- [ ] 5
- [x] 8
- [ ] 9
- [ ] 4

A union is as big as its largest member (5) rounded up to its strictest alignment (4).
:::

:::quiz
`struct R { int i; char c; };` What is `sizeof(R[4])`?

- [ ] 20
- [x] 32
- [ ] 17
- [ ] 16

`sizeof(R)` is 8 (5 bytes of data rounded up to a multiple of 4), and an array has no padding between
elements beyond what is inside each element.
:::

:::quiz
What is `offsetof(S, i)` for `struct S { char a; double d; int i; };`?

- [ ] 9
- [ ] 12
- [x] 16
- [ ] 8

`a` 0, `d` at 8 (after 7 bytes of padding), `i` at 16. `sizeof(S)` is 24.
:::

:::quiz
On GCC for x86-64, what is `sizeof(struct { std::uint64_t x : 3; std::uint64_t y : 5; })`?

- [ ] 1
- [ ] 2
- [x] 8
- [ ] 16

The bit-fields share one storage unit of their declared type, `std::uint64_t`, so the struct is 8 bytes
(with alignment 8). Declared as `std::uint8_t` bit-fields it would be 1 byte. The layout rules are the
ABI's, not the language's.
:::

:::quiz
`struct E {}; struct D : E { int x; };`. What is `sizeof(D)`?

- [ ] 8
- [ ] 5
- [x] 4
- [ ] 1

The empty base class optimization lets an empty base take no space, so `D` is just its `int`. A member of
type `E` would take at least a byte (and padding) unless it is marked `[[no_unique_address]]`.
:::

:::quiz
Which is the well-defined way in C++20 to read the bits of a `float f` as an `std::uint32_t`?

- [ ] `*reinterpret_cast<std::uint32_t*>(&f)`
- [ ] Write the `float` member of a union and read the `std::uint32_t` member
- [x] `std::bit_cast<std::uint32_t>(f)`
- [ ] `static_cast<std::uint32_t>(f)`

`std::bit_cast` (or `std::memcpy`) copies the representation. The pointer cast breaks strict aliasing, union
punning is UB in C++ (allowed in C), and `static_cast` converts the *value* (1.5f becomes 1).
:::

:::quiz
What does `-Waddress-of-packed-member` warn about?

- [ ] Packed structs larger than 64 bytes
- [x] Taking the address of a member of a packed struct, producing a pointer that may be misaligned for its type
- [ ] Reading a packed member directly
- [ ] Using `#pragma pack` and `__attribute__((packed))` together

Direct member access is fine because the compiler knows the struct is packed and emits safe loads. A plain
`std::uint32_t*` to the same member loses that knowledge and can fault on cores without unaligned access.
:::

## Pointers and declarations

:::quiz
What does this print?

```cpp
int a[3] = {1, 2, 3};
int* p = a;
*p++ = 10;
std::cout << a[0] << ' ' << *p << '\n';
```

- [ ] `1 10`
- [x] `10 2`
- [ ] `11 2`
- [ ] `10 10`

Postfix `++` binds tighter than `*`, so `*p++ = 10` writes to `*p` (that is `a[0]`) and then advances `p`
to `a[1]`. This idiom is the heart of every C copy loop: `*dst++ = *src++`.
:::

:::quiz
What does `const char* s = "hello"; std::cout << *(s + 1) << s[4] << '\n';` print?

- [ ] `hl`
- [x] `eo`
- [ ] `ho`
- [ ] `el`

`*(s + 1)` is `s[1]`, `'e'`; `s[4]` is `'o'`. Pointer arithmetic and indexing are the same thing.
:::

:::quiz
With `int x = 5; int* const p = &x;`, which statements compile? (Pick all that apply.)

- [x] `*p = 6;`
- [ ] `p = nullptr;`
- [ ] `p++;`
- [x] `int y = *p + 1;`

`p` itself is `const`, so it can't be reassigned or incremented, but the `int` it points to is not
`const`.
:::

:::quiz
`char buf[10];`. What are `sizeof(&buf)` and `sizeof(*&buf)`?

- [ ] `10` and `10`
- [x] `8` and `10`
- [ ] `8` and `1`
- [ ] `10` and `1`

`&buf` is a pointer (to an array of 10 `char`), 8 bytes on this host. Dereferencing it gives back the array,
whose size is 10.
:::

:::quiz
`std::uint32_t* p = words;`. What is
`reinterpret_cast<std::uintptr_t>(p + 1) - reinterpret_cast<std::uintptr_t>(p)`?

- [ ] 1
- [x] 4
- [ ] 8
- [ ] 32

`p + 1` moves by one element of 4 bytes; converting to `std::uintptr_t` exposes the byte addresses.
:::

:::quiz
With `int a[] = {5, 6, 7};`, what is `2[a]`?

- [ ] A compile error
- [ ] `5`
- [x] `7`
- [ ] Undefined behavior

`x[y]` is defined as `*(x + y)`, and addition commutes, so `2[a]` is `*(2 + a)`, which is `a[2]`. Useless in
practice, popular in interviews.
:::

:::quiz
With `int add(int, int);` and `int (*fp)(int, int) = add;`, which calls are valid? (Pick all that apply.)

- [x] `fp(2, 3)`
- [x] `(*fp)(2, 3)`
- [x] `(**fp)(2, 3)`
- [ ] `*fp(2, 3)`

A function designator decays back to a function pointer, so any number of `*` works. The last option parses
as `*(fp(2, 3))`, dereferencing the `int` result, which doesn't compile.
:::

:::quiz
Which declaration is "a function `f` taking an `int` and returning a pointer to an array of 4 `char`"?

- [ ] `char* f(int)[4];`
- [x] `char (*f(int))[4];`
- [ ] `char (*f)(int)[4];`
- [ ] `char* (*f)(int)[4];`

From the name: `f(int)` is a function taking `int`, `*` returning a pointer, `[4]` to an array of 4,
`char`. In real code you'd write `using Row = char[4]; Row* f(int);`.
:::

## The embedded subset of C++

:::quiz
With `-fno-rtti`, which features stop working? (Pick all that apply.)

- [x] `dynamic_cast` between polymorphic classes
- [x] `typeid` on a polymorphic object
- [ ] Virtual function calls
- [ ] Templates
- [ ] `static_cast`

RTTI is the type information used by `dynamic_cast` and `typeid`. Virtual dispatch uses the vtable, which
doesn't depend on RTTI.
:::

:::quiz
What are `sizeof(std::array<int, 4>)`, `sizeof(std::span<int>)` and `sizeof(std::span<int, 4>)`?

- [ ] 16, 8, 8
- [x] 16, 16, 8
- [ ] 24, 16, 16
- [ ] 16, 16, 16

`std::array` is just the elements. A dynamic-extent span stores a pointer and a size; a fixed-extent span
knows its size from the type and stores only the pointer.
:::

:::quiz
What does this print?

```cpp
struct Guard {
    char name;
    explicit Guard(char n) : name(n) { std::cout << '+' << name; }
    ~Guard() { std::cout << '-' << name; }
};
int main() {
    Guard a('a');
    {
        Guard b('b');
        Guard c('c');
    }
    std::cout << '\n';
}
```

- [ ] `+a+b+c-b-c` then `-a`
- [x] `+a+b+c-c-b`, a newline, then `-a`
- [ ] `+a+b+c-a-b-c`
- [ ] `+a+b+c-c-b-a` then a newline

Locals are destroyed at the end of their scope in reverse order of construction (`c` then `b`); `a` is
destroyed when `main` returns, after the newline was printed. This reverse order is what makes nested RAII
guards correct.
:::

:::quiz
Which can be passed to a C API that takes `void (*)(void)`? (Pick all that apply.)

- [x] `[] { led_toggle(); }`
- [ ] `[&] { count++; }`
- [x] `+[] { led_toggle(); }`
- [ ] `std::function<void()>{...}`

A lambda with no captures converts implicitly to a function pointer (unary `+` forces the conversion,
handy with `auto`). A capturing lambda has state, and `std::function` is a class, so neither is a plain
function pointer.
:::

:::quiz
Which statement about `const int a = read_adc();` and `constexpr int b = read_adc();` is correct
(`read_adc` is an ordinary function that reads hardware)?

- [ ] Both are fine and both are computed at compile time
- [x] `a` is fine (a read-only variable initialized at run time); `b` doesn't compile because a `constexpr` variable needs a constant expression
- [ ] `a` doesn't compile because `const` needs a constant
- [ ] Both compile, and `b` is placed in flash

`const` means "won't be modified"; `constexpr` means "known at compile time". Only `constexpr` (or a `const`
with a constant initializer) can be used for array sizes, template arguments and `static_assert`.
:::

:::quiz
An object is constructed with placement new in a static buffer: `auto* m = new (buf) Motor(1);`. Which
statement is correct?

- [x] The buffer must be at least `sizeof(Motor)` bytes and aligned to `alignof(Motor)`, and the object is ended with `m->~Motor()`
- [ ] The buffer may have any alignment, because placement new aligns it
- [ ] `delete m` must be called to release the buffer
- [ ] Placement new allocates from the heap if the buffer is too small

Placement new does no checking and no allocation; it just runs the constructor at that address. Declaring
the buffer as `alignas(Motor) std::byte buf[sizeof(Motor)];` meets both requirements.
:::

:::quiz
`std::optional<int> o;` (empty). Which statement is correct?

- [ ] `*o` returns 0
- [x] `*o` is undefined behavior; `o.value()` throws `std::bad_optional_access` (with exceptions disabled, the program terminates instead)
- [ ] Both `*o` and `o.value()` return 0
- [ ] `std::optional` allocates, so `o` is a null pointer

`operator*` doesn't check; `value()` does. In exception-free firmware, check `has_value()` (or `if (o)`) or
use `o.value_or(default)`.
:::

:::quiz
Which statement about templates on microcontrollers is accurate?

- [ ] Templates add run-time overhead because types are resolved at run time
- [ ] Templates require exceptions and RTTI
- [x] Templates have no run-time cost, but each distinct set of template arguments generates its own copy of the code, which costs flash
- [ ] Templates cannot be used with `-fno-exceptions`

Template code is resolved entirely at compile time. Code bloat is the real cost; thin template wrappers
around shared non-template code keep it in check.
:::
