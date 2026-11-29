---
title: Machine Epsilon, ULPs and Rounding
summary: How far apart neighbouring doubles are, machine epsilon versus unit roundoff, ULPs and std::nextafter, the 2^53 integer limit, round-to-nearest-even, the other IEEE rounding modes with <cfenv>, and every rounding function in <cmath>.
---

## Doubles are not evenly spaced

Between two consecutive powers of two, `2^e` and `2^(e+1)`, there are exactly `2^52` doubles, spaced
evenly. So the **gap** between neighbours doubles every time you pass a power of two:

```
[1, 2):   gap 2^-52 ~ 2.2e-16
[2, 4):   gap 2^-51 ~ 4.4e-16
[1024, 2048): gap 2^-42 ~ 2.3e-13
[2^52, 2^53): gap 1          (only integers!)
[2^53, 2^54): gap 2          (only even integers)
```

The gap next to `x` is called **one ULP** ("unit in the last place") of `x`. `std::nextafter(x, y)` returns
the neighbour of `x` in the direction of `y`, so `std::nextafter(x, inf) - x` measures it:

```cpp run
#include <cmath>
#include <format>
#include <iostream>
#include <limits>

int main() {
    const double inf = std::numeric_limits<double>::infinity();
    for (double x : {1.0, 1000.0, 1e6, 1e16, 1e300, 1e-300})
        std::cout << std::format("ulp({:g}) = {:g}\n", x, std::nextafter(x, inf) - x);
}
```

```output
ulp(1) = 2.22045e-16
ulp(1000) = 1.13687e-13
ulp(1e+06) = 1.16415e-10
ulp(1e+16) = 2
ulp(1e+300) = 1.48702e+284
ulp(1e-300) = 1.65781e-316
```

The *absolute* gap ranges from about `5e-324` to `2e292`, but the *relative* gap `ulp(x) / x` always stays
between `2^-53` and `2^-52`. That is the whole point of floating point: a fixed number of **significant**
digits at every scale.

## Machine epsilon and unit roundoff

**Machine epsilon** `eps = std::numeric_limits<double>::epsilon() = 2^-52 ~ 2.22e-16` is the gap between
`1.0` and the next double. Because IEEE operations are correctly rounded to the *nearest* double, the error
of a single operation is at most half a gap. That gives the most important formula in numerical analysis:

```
fl(a op b) = (a op b) x (1 + d),   |d| <= u = eps / 2 = 2^-53 ~ 1.1e-16
```

`u` is the **unit roundoff**. Every `+ - * /` and `sqrt` has a relative error of at most `u`. A sequence of
operations can accumulate many such errors (or amplify one of them hugely, as the next lesson shows), but
each single step is as accurate as the format allows.

> **Note:** `eps` and `u` are both called "machine epsilon" in different books and libraries (MATLAB's `eps`
> is `2^-52`, LAPACK's `dlamch('E')` is `2^-53`). In C++ `epsilon()` is always `2^-52`. For `float` it is
> `2^-23 ~ 1.19e-7`.

A classic way to *measure* epsilon is to halve a number until adding it to 1 no longer changes 1:

```cpp run
#include <iostream>
#include <limits>

int main() {
    double e = 1.0;
    while (1.0 + e / 2 != 1.0) e /= 2;
    std::cout << e << ' ' << (e == std::numeric_limits<double>::epsilon()) << '\n';
    std::cout << (1.0 + std::numeric_limits<double>::epsilon() / 2 == 1.0) << '\n';   // a tie: rounds to even
}
```

```output
2.22045e-16 1
1
```

## Integers in a double: the 2^53 limit

Every integer with absolute value up to `2^53 = 9007199254740992` is exactly representable in a `double`.
Above that the gap is 2, then 4, and so on. Counting with a `double` past `2^53` silently stops working,
and with a `float` this happens already at `2^24 = 16777216`:

```cpp run
#include <iostream>

int main() {
    const double big = 9007199254740992.0;      // 2^53
    std::cout.precision(17);
    std::cout << big + 1 << ' ' << big + 2 << ' ' << big + 3 << '\n';
    std::cout << static_cast<double>(9007199254740993LL) << '\n';

    float f = 16777216.0f;                      // 2^24
    f += 1.0f;
    std::cout << f << '\n';
}
```

```output
9007199254740992 9007199254740994 9007199254740996
9007199254740992
16777216
```

This is why JavaScript (whose only number type is `double`) has `Number.MAX_SAFE_INTEGER = 2^53 - 1`, why
64-bit IDs must not go through a `double`, and why you should never use a `float` as a loop counter or to
accumulate a large count.

## Round to nearest, ties to even

When the exact result lies **exactly halfway** between two doubles, IEEE's default mode picks the one
whose last bit is 0, the **even** one. Look at the line above: `2^53 + 1` is halfway between `2^53` and
`2^53 + 2` and rounds to `2^53` (even), while `2^53 + 3` is halfway between `2^53 + 2` and `2^53 + 4` and
rounds to `2^53 + 4` (even). Rounding ties always up would bias long computations upward; ties-to-even
rounds up half of the time and down half of the time, so the errors cancel on average.

This is also called **banker's rounding**, and the same rule is used by the `std::format`/`printf` decimal
conversions, which round the *exact* binary value: `2.5` is exact, so `{:.0f}` gives `2`, while `0.125`
printed with `{:.2f}` gives `0.12`. But `2.675` printed with `{:.2f}` gives `2.67` for a different reason:
the double nearest `2.675` is `2.67499999999999982236431605997495353221893310546875`.

## The rounding functions in `<cmath>`

| Function | Rule | `2.5` | `3.5` | `-2.5` | `-2.7` |
| --- | --- | --- | --- | --- | --- |
| `std::floor` | toward minus infinity | `2` | `3` | `-3` | `-3` |
| `std::ceil` | toward plus infinity | `3` | `4` | `-2` | `-2` |
| `std::trunc` | toward zero | `2` | `3` | `-2` | `-2` |
| `std::round` | nearest, ties **away from zero** | `3` | `4` | `-3` | `-3` |
| `std::nearbyint`, `std::rint` | current rounding mode (default: nearest, ties to **even**) | `2` | `4` | `-2` | `-3` |
| `std::lround`, `std::llround` | like `round`, returns `long` / `long long` | | | | |
| `std::lrint`, `std::llrint` | like `rint`, returns `long` / `long long` | | | | |

All of them return a floating-point value (except the `l`/`ll` versions), so `std::floor(1e300)` works where
a conversion to `long long` could not.

> **Pitfall:** `static_cast<int>(x)` truncates toward zero, and it is **undefined behavior** if the truncated
> value doesn't fit in an `int` (or `x` is NaN). `static_cast<int>(3e9)` is not "some garbage number", it is
> UB. Check the range first, or use `std::lrint`/`std::llround` and handle the error they report.

## The other rounding modes

IEEE 754 defines four rounding directions for the basic operations, and `<cfenv>` switches between them:
`FE_TONEAREST` (the default), `FE_UPWARD`, `FE_DOWNWARD` and `FE_TOWARDZERO`. Directed rounding is how
**interval arithmetic** gets guaranteed bounds: compute a lower bound rounding down and an upper bound
rounding up, and the true value is inside.

```cpp run
#include <array>
#include <cfenv>
#include <format>
#include <iostream>

int main() {
    volatile double one = 1.0, three = 3.0;     // volatile: stop the compiler from folding 1/3 at compile time
    constexpr std::array modes{FE_TONEAREST, FE_UPWARD, FE_DOWNWARD, FE_TOWARDZERO};
    std::array<double, 4> third{}, minus_third{};
    for (std::size_t i = 0; i < modes.size(); ++i) {
        std::fesetround(modes[i]);
        third[i] = one / three;
        minus_third[i] = -one / three;
    }
    std::fesetround(FE_TONEAREST);              // always restore the default
    const char* names[] = {"nearest", "upward", "downward", "toward zero"};
    for (std::size_t i = 0; i < modes.size(); ++i)
        std::cout << std::format("{:<12} {:.20f} {:.20f}\n", names[i], third[i], minus_third[i]);
}
```

```output
nearest      0.33333333333333331483 -0.33333333333333331483
upward       0.33333333333333337034 -0.33333333333333331483
downward     0.33333333333333331483 -0.33333333333333337034
toward zero  0.33333333333333331483 -0.33333333333333331483
```

> **Warning:** GCC assumes round-to-nearest when it optimizes: it folds constant expressions at compile time
> and may move arithmetic across the `fesetround` call. Real code that changes the mode must be compiled with
> `-frounding-math` (the standard `#pragma STDC FENV_ACCESS ON` is not supported by GCC). Changing the mode
> also affects library functions such as `std::sin` in ways that aren't specified. Treat it as an expert tool.

:::quiz
What does this print?

```cpp
std::cout << std::fixed << std::setprecision(0) << static_cast<double>(9007199254740993LL);
```

- [ ] `9007199254740993`
- [x] `9007199254740992`
- [ ] `9007199254740994`
- [ ] It's undefined behavior

`9007199254740993 = 2^53 + 1` is exactly halfway between the doubles `2^53` and `2^53 + 2`. The conversion
rounds to nearest, ties to even, giving `2^53`.
:::

:::quiz
Which values does `std::rint` (in the default rounding mode) and `std::round` give for `0.5` and `1.5`?

- [ ] `rint`: 1, 2. `round`: 1, 2
- [x] `rint`: 0, 2. `round`: 1, 2
- [ ] `rint`: 0, 1. `round`: 1, 2
- [ ] `rint`: 1, 2. `round`: 0, 2

`rint` uses the current rounding mode, ties to even by default: `0.5 -> 0` and `1.5 -> 2`. `round` always
rounds ties away from zero: `0.5 -> 1` and `1.5 -> 2`.
:::

:::exercise ULP of a number {easy}
For each positive normal double `x` in the input, print the size of one ULP of `x` as a power of two:
`2^K`, where `K = ilogb(x) - 52` (the exponent of `x` minus the 52 fraction bits).

Then check your formula: print `ok` after it if `std::nextafter(x, inf) - x` equals `std::ldexp(1.0, K)`,
and `mismatch` otherwise.

**Output:** one line per input, `2^K ok`.

```cpp starter
#include <cmath>
#include <iostream>
#include <limits>

int main() {
    double x;
    while (std::cin >> x) {
    }
}
```

```cpp solution
#include <cmath>
#include <iostream>
#include <limits>

int main() {
    const double inf = std::numeric_limits<double>::infinity();
    double x;
    while (std::cin >> x) {
        const int k = std::ilogb(x) - 52;
        const bool ok = std::nextafter(x, inf) - x == std::ldexp(1.0, k);
        std::cout << "2^" << k << (ok ? " ok" : " mismatch") << '\n';
    }
}
```

```hint
`std::ilogb(1.0)` is 0, `std::ilogb(3.0)` is 1 and `std::ilogb(0.1)` is -4.
```

```stdin
1
3
0.1
1000
```

```expected
2^-52 ok
2^-51 ok
2^-56 ok
2^-43 ok
```

```stdin
9007199254740992
9007199254740991
1e300
2.5e-300
0.75
```

```expected hidden
2^1 ok
2^0 ok
2^944 ok
2^-1048 ok
2^-53 ok
```

```checks
must ilogb :: Compute the exponent with std::ilogb.
must nextafter :: Check the answer with std::nextafter.
```
:::

:::exercise Rounding table {easy}
For each input number `x`, print one line with `x` and the results of `std::floor`, `std::ceil`,
`std::trunc`, `std::round` and `std::rint`, separated by single spaces. Print every value with
`std::format("{}", v)`.

Notice what happens to negative numbers that round to zero.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double x;
    while (std::cin >> x) {
    }
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double x;
    while (std::cin >> x)
        std::cout << std::format("{} {} {} {} {} {}\n", x, std::floor(x), std::ceil(x), std::trunc(x),
                                 std::round(x), std::rint(x));
}
```

```hint
`std::format("{}", -0.0)` prints `-0`. The sign of zero is kept by `ceil`, `trunc`, `round` and `rint`
when the input is negative.
```

```stdin
2.5
3.5
-2.5
2.7
```

```expected
2.5 2 3 2 3 2
3.5 3 4 3 4 4
-2.5 -3 -2 -2 -3 -2
2.7 2 3 2 3 3
```

```stdin
0.5
-0.5
-0.25
1.5
-1.75
123456789.5
```

```expected hidden
0.5 0 1 0 1 0
-0.5 -1 -0 -0 -1 -0
-0.25 -1 -0 -0 -0 -0
1.5 1 2 1 2 2
-1.75 -2 -1 -1 -2 -2
123456789.5 123456789 123456790 123456789 123456790 123456790
```

```checks
must rint|nearbyint :: Use std::rint (or std::nearbyint) for the ties-to-even column.
must \bround\s*\( :: Use std::round for the ties-away column.
```
:::

:::exercise Count doubles in a range {medium}
For non-negative doubles `a <= b`, the IEEE bit patterns are **monotonic**: if you read the bits of a
non-negative double as an unsigned integer, a larger double has a larger integer. So the number of doubles
in `[a, b]` is `bits(b) - bits(a) + 1`.

Each input line holds `a b` with `0 <= a <= b`. Print the number of doubles `x` with `a <= x <= b`.

```cpp starter
#include <bit>
#include <cstdint>
#include <iostream>

int main() {
    double a, b;
    while (std::cin >> a >> b) {
    }
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <iostream>

int main() {
    double a, b;
    while (std::cin >> a >> b) {
        const auto lo = std::bit_cast<std::uint64_t>(a);
        const auto hi = std::bit_cast<std::uint64_t>(b);
        std::cout << hi - lo + 1 << '\n';
    }
}
```

```hint
`std::bit_cast<std::uint64_t>(x)` gives the bits. Subtract the two integers.
```

```hint
Watch out for `-0`: it has the sign bit set. The input never contains it.
```

```stdin
1 2
1 1
0.5 1
```

```expected
4503599627370497
1
4503599627370497
```

```stdin
0 1
10000000000000000 10000000000000010
0 0
1e300 1.7976931348623157e308
```

```expected hidden
4607182418800017409
6
1
123879516098497124
```

```checks
must bit_cast :: Use std::bit_cast to compare bit patterns.
```
:::

:::exercise Where a float counter stalls {medium}
Start a `float` at `s` and keep adding the `float` step `d` (both positive). Eventually `x + d` rounds back
to `x` and the counter **stalls**. Report the value where it stalls and how many additions changed it.

**Input:** `s d` on one line (read them as `float`).
**Output:** `stalls at X after N additions`, where `X` is printed with `std::format("{}", x)` (the shortest
representation of the `float`) and `N` counts the additions that changed `x`.

All accumulation must be in `float`. The tests are chosen so that fewer than 40 million additions happen.

```cpp starter
#include <format>
#include <iostream>

int main() {
    float s, d;
    std::cin >> s >> d;
}
```

```cpp solution
#include <cstdint>
#include <format>
#include <iostream>

int main() {
    float s, d;
    std::cin >> s >> d;
    float x = s;
    std::int64_t n = 0;
    while (true) {
        const float next = x + d;
        if (next == x) break;
        x = next;
        ++n;
    }
    std::cout << std::format("stalls at {} after {} additions\n", x, n);
}
```

```hint
Compute `float next = x + d;` and stop when `next == x`. With `d = 1` the counter stalls at `2^24`.
```

```hint
With `d = 1.5`, once `x` passes `2^24` the gap is 2, and `x + 1.5` is closer to `x + 2` than to `x`, so the
counter keeps moving for a while.
```

```stdin
0 1
```

```expected
stalls at 16777216 after 16777216 additions
```

```stdin
1000 0.5
```

```expected
stalls at 8388608 after 16775216 additions
```

```stdin
0 0.1
```

```expected hidden
stalls at 2097152 after 18073720 additions
```

```stdin
0 1.5
```

```expected hidden
stalls at 33554432 after 18175318 additions
```

```checks
must \bfloat\b :: Accumulate in float.
```
:::
