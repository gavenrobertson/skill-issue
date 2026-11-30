---
title: Avoiding Undefined Behavior
summary: What undefined behavior really means, why the optimizer makes it dangerous, a practical checklist of the UB you will actually meet, and the habit that prevents a whole class of it - always initialize.
---

## What "undefined" means

The C++ standard sorts the behavior of programs into categories:

| Category | Meaning | Example |
| --- | --- | --- |
| **Well-defined** | the standard says exactly what happens | `1 + 2` |
| **Implementation-defined** | each compiler picks and documents a behavior | `sizeof(long)`, `char` signedness |
| **Unspecified** | one of several outcomes, not documented | evaluation order of `f(a(), b())` |
| **Undefined behavior (UB)** | the standard places **no requirements at all** on the whole program | signed overflow, out-of-bounds access, use after free |

"No requirements" is meant literally. A program with UB may crash, may print garbage, may appear to work
in debug builds and fail in release builds, and may fail only when a different compiler version
optimizes differently. Code *before* the UB can be affected too, because the compiler reasons about the
whole function.

### Why optimizers make UB dangerous

Compilers assume your program has **no** UB, and use that assumption to optimize. Two classic examples:

```cpp
// Overflow check that relies on UB: the compiler may delete it.
bool will_overflow(int x) {
    return x + 1 < x;   // signed overflow "can't happen", so this is always false
}                       // GCC and Clang compile this to "return false"

// Null check after a dereference: the compiler may delete the check.
int read(int* p) {
    int value = *p;            // if p were null this would be UB, so p "must" be non-null...
    if (p == nullptr) return 0; // ...so this branch is dead code and gets removed
    return value;
}
```

Neither function does what its author intended, and neither produces a warning by default. This is why
experienced C++ engineers treat UB as a **correctness bug even when the program seems to work**: "seems
to work" only describes today's compiler, flags and input.

## The UB checklist

These are the cases that cause most real-world UB. Keep the list next to you during code review.

| UB | Typical cause | Prevention |
| --- | --- | --- |
| Reading an uninitialized variable | `int total;` then `total += x` | always initialize (`int total = 0;`, `int total{};`) |
| Out-of-bounds access | `v[i]` with `i == v.size()`, off-by-one loops | range-for, algorithms, `std::span`, `.at()`, hardened library |
| Signed integer overflow | `INT_MAX + 1`, `a * b` with large values | wider types, checked arithmetic (next lesson) |
| Division by zero, `INT_MIN / -1`, `INT_MIN % -1` | unchecked divisor | check the divisor first |
| Shift by a negative amount or by >= the bit width | `1 << 32` for a 32-bit `int` | check the shift count |
| Null pointer dereference | unchecked lookup result | references, `not_null`, `std::optional`, check before use |
| Dangling pointer, reference or view | returning a reference to a local, `string_view` of a temporary | value semantics, clear ownership (lesson 3) |
| Use after free, double free | manual `delete` | smart pointers, containers (R.11) |
| Iterator invalidation | using an iterator after `push_back`/`erase` | re-obtain iterators, `std::erase_if` (lesson 3) |
| Data race | two threads, one writes, no synchronization | mutexes, atomics, message passing |
| Modifying a `const` object | `const_cast` then write | never cast away `const` to write (ES.50) |
| Strict aliasing violation | reading a `float` through an `int*` | `std::memcpy`, `std::bit_cast` |
| Falling off the end of a non-void function | a missing `return` in one branch | `-Wreturn-type` (in `-Wall`), make it an error |
| Infinite loop without side effects | `while (true) {}` with no I/O or atomics | rare in practice; give loops observable work |
| Invalid enum / `bool` values, misaligned access | casting arbitrary integers or pointers | validate at the boundary |

Two important *non*-UB cases people often get wrong: **unsigned** overflow is well-defined (it wraps
modulo 2^N), and since C++17 `i = i++ + 1` is well-defined (it used to be UB). Since C++20, signed `<<`
and `>>` on negative values are well-defined too, but shifting by too much still isn't.

> **Tip:** Undefined behavior is found most efficiently by tools, not by staring: compile your tests with
> `-fsanitize=address,undefined` (ASan and UBSan) and they report most of the table above at run time,
> with a stack trace. The tooling module covers sanitizers in depth.

## Always initialize

**ES.20: Always initialize an object.** It removes the first row of the checklist entirely, and costs
nothing measurable in almost all code.

```cpp
int count;                       // uninitialized: reading it is UB
int count = 0;                   // initialized
int count{};                     // value-initialized: 0
std::array<int, 8> buckets{};    // all zeros (without {} the ints are uninitialized)
Point p{};                       // all members zero
struct Config {
    int retries = 3;             // default member initializers (C.48):
    bool verbose = false;        // every constructor starts from these
};
```

Some practical rules that follow from it:

- **Declare variables where you can initialize them** (ES.21), not at the top of the function.
- **Initialize with the right value, not just any value.** `int max = 0;` is initialized, but it's a bug
  if all inputs can be negative. Use the first element, `std::numeric_limits<int>::min()`, or
  `std::optional` for "no value yet".
- **Use a lambda for complex initialization** (ES.28) so the variable can be `const`.
- **Let the compiler help:** `-Wuninitialized` and `-Wmaybe-uninitialized` (enabled by `-Wall`, most
  effective with optimization on). GCC and Clang also offer `-ftrivial-auto-var-init=zero` as a
  hardening flag that zero-fills locals, and C++26 makes reading an uninitialized local **erroneous
  behavior** (a defined but diagnosable bug) instead of UB.

```cpp run
#include <iostream>
#include <optional>
#include <vector>

// "No maximum yet" is a real state: model it instead of picking a fake initial value.
std::optional<int> maximum(const std::vector<int>& values) {
    std::optional<int> best;
    for (int v : values)
        if (!best || v > *best) best = v;
    return best;
}

int main() {
    const std::vector<int> temperatures{-7, -3, -12};
    if (const auto m = maximum(temperatures)) std::cout << "max " << *m << '\n';
    std::cout << std::boolalpha << maximum({}).has_value() << '\n';
}
```

```output
max -3
false
```

:::quiz
Which of these are undefined behavior? (`int` is 32 bits.)

- [x] `int x = 2147483647; x = x + 1;`
- [ ] `unsigned u = 4294967295u; u = u + 1;`
- [x] `int y; std::cout << y;`
- [x] `int z = 1 << 32;`
- [ ] `int w = -8 >> 1;` (in C++20)

Signed overflow, reading an uninitialized variable and shifting by the bit width are UB. Unsigned
arithmetic wraps by definition, and since C++20 right-shifting a negative number is defined (an
arithmetic shift, giving `-4`).
:::

:::quiz
A colleague says: "This function has UB only when `p` is null, and we never pass null, so it's fine."
Which statement is most accurate?

- [ ] Correct: UB only matters if it actually happens at run time.
- [x] Mostly correct, but the precondition should be expressed in the interface (a reference or `not_null`) or checked, so nobody passes null later.
- [ ] Wrong: any function that *could* have UB makes the whole program undefined.
- [ ] Wrong: the compiler rejects programs with possible UB.

UB is a run-time property: a program is only undefined for executions that actually perform the UB. But
"we never pass null" is an unchecked promise. Make it a type (`T&`, `not_null<T*>`) or a checked
precondition.
:::

## Exercises

:::exercise Initialize to the right value {easy}
This statistics program initializes everything (good), but to the wrong values: `min` and `max` start at
`0`, so if all readings are negative the maximum is reported as `0`, and if all are positive the minimum
is `0`.

Fix it so the minimum and maximum come from the data: initialize them from the first reading (or use
`std::optional`, or `std::numeric_limits`).

**Input:** integer readings until the end of input.
**Output:** `min MIN max MAX mean MEAN` (mean with two decimals), or `no data`.

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::vector<int> readings;
    int r = 0;
    while (std::cin >> r) readings.push_back(r);
    if (readings.empty()) {
        std::cout << "no data\n";
        return 0;
    }
    int min = 0;
    int max = 0;
    long long sum = 0;
    for (int value : readings) {
        if (value < min) min = value;
        if (value > max) max = value;
        sum += value;
    }
    std::cout << "min " << min << " max " << max << " mean " << std::fixed << std::setprecision(2)
              << static_cast<double>(sum) / static_cast<double>(readings.size()) << '\n';
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::vector<int> readings;
    int r = 0;
    while (std::cin >> r) readings.push_back(r);
    if (readings.empty()) {
        std::cout << "no data\n";
        return 0;
    }
    int min = readings.front();
    int max = readings.front();
    long long sum = 0;
    for (int value : readings) {
        if (value < min) min = value;
        if (value > max) max = value;
        sum += value;
    }
    std::cout << "min " << min << " max " << max << " mean " << std::fixed << std::setprecision(2)
              << static_cast<double>(sum) / static_cast<double>(readings.size()) << '\n';
}
```

```hint
Since the empty case has already been handled, `readings.front()` is a valid starting value for both.
```

```stdin
-7 -3 -12
```

```expected
min -12 max -3 mean -7.33
```

```stdin
5 9 6
```

```expected
min 5 max 9 mean 6.67
```

```stdin
```

```expected
no data
```

```stdin
42
```

```expected hidden
min 42 max 42 mean 42.00
```

```checks
mustnot int\s+(min|max)\s*=\s*0\s*; :: Don't start min and max at 0.
```
:::

:::exercise Division and shifts without UB {medium}
Write a calculator for the four integer operations that have UB traps: `/`, `%`, `<<` and `>>` on
32-bit `int`. Never perform an operation that would be undefined; report it instead.

- `a / b` and `a % b`: undefined if `b == 0`, and if `a == INT_MIN` and `b == -1` (the quotient doesn't fit).
- `a << b` and `a >> b`: undefined if `b < 0` or `b >= 32`.
- Since C++20, `a << b` is otherwise defined (it wraps modulo 2^32), but a left shift whose mathematical
  result `a * 2^b` doesn't fit in an `int` is almost always a bug: report it as `overflow`.
- `a >> b` on a negative `a` is defined in C++20 (arithmetic shift): compute it.

**Input:** lines `a OP b` with `a`, `b` integers that fit in an `int`.
**Output:** per line, the result, or `undefined`, or `overflow`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int a = 0, b = 0;
    std::string op;
    while (std::cin >> a >> op >> b) {
        // compute safely
    }
}
```

```cpp solution
#include <iostream>
#include <limits>
#include <optional>
#include <string>

constexpr int kIntBits = std::numeric_limits<int>::digits + 1;   // 32

enum class Status { ok, undefined, overflow };

struct Result {
    Status status = Status::ok;
    int value = 0;
};

Result safe_div(int a, int b, bool remainder) {
    if (b == 0) return {Status::undefined};
    if (a == std::numeric_limits<int>::min() && b == -1) return {Status::undefined};
    return {Status::ok, remainder ? a % b : a / b};
}

Result safe_shift_left(int a, int b) {
    if (b < 0 || b >= kIntBits) return {Status::undefined};
    const long long wide = static_cast<long long>(a) * (1LL << b);
    if (wide < std::numeric_limits<int>::min() || wide > std::numeric_limits<int>::max())
        return {Status::overflow};
    return {Status::ok, static_cast<int>(wide)};
}

Result safe_shift_right(int a, int b) {
    if (b < 0 || b >= kIntBits) return {Status::undefined};
    return {Status::ok, a >> b};
}

Result evaluate(int a, const std::string& op, int b) {
    if (op == "/") return safe_div(a, b, false);
    if (op == "%") return safe_div(a, b, true);
    if (op == "<<") return safe_shift_left(a, b);
    return safe_shift_right(a, b);
}

int main() {
    int a = 0, b = 0;
    std::string op;
    while (std::cin >> a >> op >> b) {
        const Result r = evaluate(a, op, b);
        switch (r.status) {
            case Status::ok: std::cout << r.value << '\n'; break;
            case Status::undefined: std::cout << "undefined\n"; break;
            case Status::overflow: std::cout << "overflow\n"; break;
        }
    }
}
```

```hint
Check the operands **before** doing the operation. For the left shift, compute the exact result in
`long long` (`a * 2^b` fits easily for `b < 32`) and compare it with the `int` limits.
```

```hint
`std::numeric_limits<int>::min()` is `INT_MIN`. Both `INT_MIN / -1` and `INT_MIN % -1` are UB, even
though the mathematical remainder would be 0.
```

```stdin
7 / 2
-7 % 3
1 / 0
5 << 2
-8 >> 1
```

```expected
3
-1
undefined
20
-4
```

```stdin
-2147483648 / -1
-2147483648 % -1
1 << 32
1 << -1
1 << 31
```

```expected
undefined
undefined
undefined
undefined
overflow
```

```stdin
-1 << 31
1073741823 << 1
-2147483648 / 1
16 >> 31
-1 >> 31
0 % 5
```

```expected hidden
-2147483648
2147483646
-2147483648
0
-1
0
```
:::
