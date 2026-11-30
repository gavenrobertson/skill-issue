---
title: Integer Safety
summary: Signed vs unsigned pitfalls and the usual arithmetic conversions, safe comparisons with std::cmp_less and std::in_range, detecting overflow with __builtin_*_overflow or manual checks, and the warning flags that catch integer bugs.
---

## Integers are not the integers you learned in math

C++ integers have a fixed width, and the language converts between them silently. Most integer bugs come
from two facts:

1. **Signed overflow is undefined behavior; unsigned overflow wraps** modulo 2^N.
2. **Mixed signed/unsigned arithmetic converts the signed operand to unsigned** (the "usual arithmetic
   conversions"), so `-1` becomes a huge positive number.

```cpp run warns
#include <iostream>
#include <vector>

int main() {
    const std::vector<int> v{10, 20, 30};
    const int i = -1;
    std::cout << std::boolalpha;
    std::cout << (i < v.size()) << '\n';    // false! -1 is converted to 18446744073709551615
    std::cout << (-1 < 0u) << '\n';         // false, same reason
    const unsigned short a = 65535, b = 1;
    std::cout << a + b << '\n';             // 65536: small types are promoted to int first
}
```

```output
false
false
65536
```

The compiler warns about the first two (`-Wsign-compare`, part of `-Wall` in C++). Never ignore that
warning.

### The classic unsigned traps

```cpp
// 1. Underflow of size() - 1 when the container is empty: 0 - 1 is SIZE_MAX
for (std::size_t i = 0; i < v.size() - 1; ++i)   // empty v: loops ~forever, reads out of bounds
    use(v[i], v[i + 1]);
for (std::size_t i = 0; i + 1 < v.size(); ++i)    // fixed: no subtraction
    use(v[i], v[i + 1]);

// 2. Counting down with an unsigned index never terminates: i >= 0 is always true
for (std::size_t i = v.size() - 1; i >= 0; --i) { }
for (std::size_t i = v.size(); i-- > 0;) { }      // fixed (the "goes to" idiom)
for (auto it = v.rbegin(); it != v.rend(); ++it) { }   // better: say what you mean

// 3. Differences of unsigned values
std::size_t a = 3, b = 5;
auto diff = a - b;                                 // 18446744073709551614, not -2
```

### Signed or unsigned? The schools

- **Core Guidelines** (ES.100-ES.107) and **Google**: use **signed** integers (`int`, `std::int64_t`,
  `std::ptrdiff_t`) for quantities and arithmetic; use unsigned only for bit manipulation and modular
  arithmetic. Don't use `unsigned` to say "never negative" (ES.106): it doesn't prevent negative values,
  it turns them into huge ones. Stroustrup has called the unsigned `size()` in the standard library a
  mistake.
- **The standard library** (and much code influenced by it, including LLVM) uses `std::size_t` for sizes
  and indices, so you can't avoid unsigned completely.

The practical compromise: use range-for and algorithms so you rarely touch indices at all; when you do,
use `std::ssize(v)` (C++20) to get a **signed** size, or keep indices `std::size_t` and never subtract
from them.

## Safe comparisons: std::cmp_less and friends

C++20's `<utility>` adds comparison functions that compare the **mathematical values** of any two
integers, whatever their signedness: `std::cmp_equal`, `std::cmp_not_equal`, `std::cmp_less`,
`std::cmp_greater`, `std::cmp_less_equal`, `std::cmp_greater_equal`. And `std::in_range<T>(x)` tells you
whether the value `x` fits in type `T`.

```cpp run
#include <cstdint>
#include <iostream>
#include <utility>
#include <vector>

int main() {
    const std::vector<int> v{10, 20, 30};
    const int i = -1;
    std::cout << std::boolalpha;
    std::cout << std::cmp_less(i, v.size()) << '\n';          // true: -1 < 3
    std::cout << std::cmp_equal(-1, 4294967295u) << '\n';     // false: different values
    std::cout << std::in_range<std::uint8_t>(300) << ' '
              << std::in_range<std::int16_t>(-300) << '\n';   // false true
}
```

```output
true
false
false true
```

## Detecting overflow

Signed overflow is UB, so you must detect it **before** it happens (or in a way that can't overflow).
Three common techniques:

**1. Compiler builtins** (GCC and Clang): `__builtin_add_overflow`, `__builtin_sub_overflow` and
`__builtin_mul_overflow` compute the result as if with infinite precision, store the wrapped result, and
return `true` if it didn't fit. They compile to a single instruction plus a flag check.

```cpp run
#include <cstdint>
#include <iostream>

int main() {
    std::int64_t factorial = 1;
    for (int n = 1; n <= 25; ++n) {
        std::int64_t next = 0;
        if (__builtin_mul_overflow(factorial, n, &next)) {
            std::cout << n << "! overflows int64\n";
            break;
        }
        factorial = next;
    }
    std::cout << "largest: " << factorial << '\n';
}
```

```output
21! overflows int64
largest: 2432902008176640000
```

**2. Manual pre-checks** with `std::numeric_limits` (portable, works with MSVC):

```cpp
bool add_would_overflow(int a, int b) {
    if (b > 0) return a > std::numeric_limits<int>::max() - b;
    return a < std::numeric_limits<int>::min() - b;
}
```

**3. A wider type**: compute `int * int` in `long long` and check the range before narrowing.

C++26 adds saturating arithmetic (`std::add_sat`, `std::sub_sat`, `std::mul_sat`, `std::div_sat`,
`std::saturate_cast` in `<numeric>`), and libraries like Boost.SafeNumerics or the "SafeInt" library
wrap these checks in a type.

## Warning flags for integer bugs

| Flag | Catches | Notes |
| --- | --- | --- |
| `-Wsign-compare` | `int` vs `unsigned` comparisons | in `-Wall` for C++ |
| `-Wconversion` | implicit conversions that may change a value (`long` to `int`, `double` to `int`) | noisy on old code, valuable on new code |
| `-Wsign-conversion` | implicit signed/unsigned conversions | not enabled by `-Wconversion` in C++; very noisy |
| `-Wshift-overflow`, `-Wshift-count-overflow` | constant shifts that overflow | on by default |
| `-fsanitize=signed-integer-overflow` (part of UBSan) | signed overflow at run time | use in tests |
| `-ftrapv` | traps on signed overflow | older, less precise than UBSan |

:::quiz
`std::vector<int> v;` is empty. What does `v.size() - 1` evaluate to on a 64-bit platform?

- [ ] `-1`
- [ ] `0`
- [x] `18446744073709551615`
- [ ] It's undefined behavior.

`size()` returns the unsigned `std::size_t`, and unsigned arithmetic wraps: `0 - 1` is `2^64 - 1`. It's
well-defined, which is exactly why it is so dangerous: no sanitizer will flag the subtraction itself.
:::

:::quiz
Which expressions are `true`?

- [x] `std::cmp_less(-1, 0u)`
- [ ] `-1 < 0u`
- [x] `std::in_range<unsigned char>(255)`
- [ ] `std::in_range<signed char>(200)`

`cmp_less` compares values, so `-1 < 0` holds. The built-in `<` converts `-1` to `unsigned` first.
`unsigned char` holds 0 to 255; `signed char` only up to 127.
:::

## Exercises

:::exercise Adjacent differences without underflow {easy}
This program prints the difference between each pair of adjacent readings. It loops while
`i < v.size() - 1`, which is fine for non-empty input, but for empty input `v.size() - 1` wraps around to
a huge number and the loop reads far out of bounds.

Fix the loop condition so it never subtracts from an unsigned size.

**Input:** integers until the end of input.
**Output:** one difference `v[i+1] - v[i]` per line, then `pairs: N`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    std::vector<int> v;
    int x;
    while (std::cin >> x) v.push_back(x);
    std::size_t pairs = 0;
    for (std::size_t i = 0; i < v.size() - 1; ++i) {
        std::cout << v[i + 1] - v[i] << '\n';
        ++pairs;
    }
    std::cout << "pairs: " << pairs << '\n';
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    std::vector<int> v;
    int x;
    while (std::cin >> x) v.push_back(x);
    std::size_t pairs = 0;
    for (std::size_t i = 0; i + 1 < v.size(); ++i) {
        std::cout << v[i + 1] - v[i] << '\n';
        ++pairs;
    }
    std::cout << "pairs: " << pairs << '\n';
}
```

```hint
`i < v.size() - 1` and `i + 1 < v.size()` are the same mathematically, but only the second one is right
for an empty vector.
```

```stdin
1 4 9 16
```

```expected
3
5
7
pairs: 3
```

```stdin
5
```

```expected
pairs: 0
```

```stdin
```

```expected hidden
pairs: 0
```

```checks
mustnot size\s*\(\s*\)\s*-\s*1 :: Don't subtract from the unsigned size.
```
:::

:::exercise Compare without surprises {medium}
A quota checker compares a signed balance with an unsigned limit, and checks whether values fit into a
one-byte field. The naive code converts the negative balance to a huge unsigned number.

Fix it with C++20's `std::cmp_less`, `std::cmp_equal` (or the other `cmp_` functions) and
`std::in_range`.

**Input:** lines `BALANCE LIMIT`, where `BALANCE` is an `int` and `LIMIT` an `unsigned int`.
**Output:** per line, `BALANCE vs LIMIT: R, byte: B`, where `R` is `below`, `equal` or `above` (comparing
the mathematical values) and `B` is `yes` if `BALANCE` fits in a `std::uint8_t` (0 to 255), otherwise `no`.

```cpp starter
#include <iostream>

int main() {
    int balance = 0;
    unsigned limit = 0;
    while (std::cin >> balance >> limit) {
        const char* relation = balance < limit ? "below" : (balance == limit ? "equal" : "above");
        const bool fits = static_cast<unsigned char>(balance) == balance;
        std::cout << balance << " vs " << limit << ": " << relation << ", byte: " << (fits ? "yes" : "no")
                  << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <utility>

int main() {
    int balance = 0;
    unsigned limit = 0;
    while (std::cin >> balance >> limit) {
        const char* relation = std::cmp_less(balance, limit)    ? "below"
                               : std::cmp_equal(balance, limit) ? "equal"
                                                                : "above";
        const bool fits = std::in_range<std::uint8_t>(balance);
        std::cout << balance << " vs " << limit << ": " << relation << ", byte: " << (fits ? "yes" : "no")
                  << '\n';
    }
}
```

```hint
`std::cmp_less(balance, limit)` and `std::cmp_equal(balance, limit)` live in `<utility>`;
`std::in_range<std::uint8_t>(balance)` tells you whether the value fits.
```

```stdin
5 10
-1 10
300 300
```

```expected
5 vs 10: below, byte: yes
-1 vs 10: below, byte: no
300 vs 300: equal, byte: no
```

```stdin
-1 4294967295
255 0
```

```expected
-1 vs 4294967295: below, byte: no
255 vs 0: above, byte: yes
```

```stdin
0 0
-2147483648 2147483648
256 255
```

```expected hidden
0 vs 0: equal, byte: yes
-2147483648 vs 2147483648: below, byte: no
256 vs 255: above, byte: no
```

```checks
must \bcmp_less\b :: Compare with std::cmp_less.
must \bin_range\b :: Check the byte range with std::in_range.
```
:::

:::exercise Saturating arithmetic {medium}
Implement `int add_saturating(int a, int b)` and `int mul_saturating(int a, int b)`: they return the exact
result when it fits in an `int`, and otherwise the closest representable value (`INT_MAX` for results
that are too large, `INT_MIN` for results that are too small). This is what C++26's `std::add_sat` does.

The starter computes the result first and checks afterwards. That's broken twice: the overflow itself is
UB (so the compiler may delete the check), and the multiplication always saturates to `INT_MAX`, even
for negative results. Detect overflow **without** overflowing, using `__builtin_add_overflow` /
`__builtin_mul_overflow` or manual checks with `std::numeric_limits`.

**Input:** lines `a + b` or `a * b`.
**Output:** the saturated result per line.

```cpp starter
#include <climits>
#include <iostream>
#include <string>

int add_saturating(int a, int b) {
    int r = a + b;
    if (a > 0 && b > 0 && r < 0) return INT_MAX;
    if (a < 0 && b < 0 && r >= 0) return INT_MIN;
    return r;
}

int mul_saturating(int a, int b) {
    int r = a * b;
    if (a != 0 && r / a != b) return INT_MAX;
    return r;
}

int main() {
    int a = 0, b = 0;
    std::string op;
    while (std::cin >> a >> op >> b) {
        std::cout << (op == "+" ? add_saturating(a, b) : mul_saturating(a, b)) << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <limits>
#include <string>

constexpr int kMax = std::numeric_limits<int>::max();
constexpr int kMin = std::numeric_limits<int>::min();

int add_saturating(int a, int b) {
    int result = 0;
    if (!__builtin_add_overflow(a, b, &result)) return result;
    return b > 0 ? kMax : kMin;   // overflow can only go in b's direction
}

int mul_saturating(int a, int b) {
    int result = 0;
    if (!__builtin_mul_overflow(a, b, &result)) return result;
    const bool negative = (a < 0) != (b < 0);
    return negative ? kMin : kMax;
}

int main() {
    int a = 0, b = 0;
    std::string op;
    while (std::cin >> a >> op >> b) {
        std::cout << (op == "+" ? add_saturating(a, b) : mul_saturating(a, b)) << '\n';
    }
}
```

```hint
`__builtin_add_overflow(a, b, &result)` returns `true` if the exact sum doesn't fit in `result`'s type.
When an addition overflows, the result is too large if `b > 0` and too small if `b < 0`.
```

```hint
A product that overflows is too small exactly when the signs of `a` and `b` differ.
```

```stdin
2147483647 + 1
-2147483648 + -1
100 + -50
```

```expected
2147483647
-2147483648
50
```

```stdin
100000 * 100000
-100000 * 100000
46341 * -46341
```

```expected
2147483647
-2147483648
-2147483648
```

```stdin
-2147483648 * -1
-1 * -2147483648
0 * -2147483648
2147483647 + -2147483648
46340 * 46340
```

```expected hidden
2147483647
2147483647
0
-1
2147395600
```

```checks
must __builtin_\w+_overflow|numeric_limits :: Detect overflow before it happens (builtins or numeric_limits checks).
```
:::
