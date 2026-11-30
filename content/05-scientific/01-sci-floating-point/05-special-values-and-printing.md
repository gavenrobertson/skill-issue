---
title: NaN, Infinity, Signed Zero and Printing
summary: How infinities, NaNs and negative zero behave in arithmetic and comparisons, the <cmath> classification functions, printing floats with iostreams and std::format (precision, max_digits10, shortest round-trip), and when integers or fixed point beat floating point.
---

## Infinity

Infinity is what IEEE arithmetic returns when a result is too large to represent (**overflow**), and it
behaves like the mathematical limit: `inf + 1 == inf`, `-inf < x < inf` for every finite `x`, `1 / inf == 0`,
`inf * -2 == -inf`. That makes many algorithms "just work" without special cases; for example a minimum
search can start from `+inf`.

```cpp run
#include <format>
#include <iostream>
#include <limits>

int main() {
    const double inf = std::numeric_limits<double>::infinity();
    const double big = std::numeric_limits<double>::max();
    std::cout << std::format("{} {} {} {}\n", big * 2, -big * 2, 1.0 / inf, inf > big);
}
```

```output
inf -inf 0 true
```

> **Note:** Strictly, the C++ standard says division by zero (and overflow) is undefined behavior. On
> implementations where `std::numeric_limits<double>::is_iec559` is `true` (every mainstream compiler on
> x86 and ARM), GCC and Clang follow IEEE 754: `1.0 / 0.0` is `inf` and `0.0 / 0.0` is NaN. UBSan's
> `-fsanitize=float-divide-by-zero` can flag such divisions. For portable code, get the special values from
> `std::numeric_limits` and test divisors explicitly.

## NaN: not a number

**NaN** is the result of an operation with no meaningful answer (an *invalid operation*): `0 / 0`,
`inf - inf`, `0 * inf`, `std::sqrt(-1.0)`, `std::log(-1.0)`. NaN then **propagates**: any arithmetic with a
NaN operand gives NaN, so a single bad value poisons a whole computation, which is often what you want (the
final NaN tells you that something went wrong, instead of a plausible-looking wrong number).

The surprising part is **comparisons**. Every ordered comparison involving NaN is **false**, and `==` is
false even for the same NaN; only `!=` is true:

```cpp run
#include <cmath>
#include <iostream>
#include <limits>

int main() {
    const double nan = std::numeric_limits<double>::quiet_NaN();
    std::cout << (nan == nan) << (nan != nan) << (nan < 1.0) << (nan >= 1.0) << (nan > 1.0) << '\n';
    std::cout << std::isnan(nan) << std::isnan(std::sqrt(-1.0)) << std::isnan(nan * 0.0) << '\n';
}
```

```output
01000
111
```

Consequences you need to know:

- `x != x` is the classic NaN test, but `-ffast-math` assumes there are no NaNs and folds it to `false`.
  Use `std::isnan(x)`.
- `if (x > limit) error();` lets NaN through. Write the condition so that NaN fails it:
  `if (!(x <= limit)) error();`.
- `std::max(a, b)` returns `(a < b) ? b : a`, so `std::max(nan, 1.0)` is NaN but `std::max(1.0, nan)` is `1`.
  `std::fmax` and `std::fmin` **ignore** a NaN argument (they return the other one).
- `std::sort` with `<` on data containing NaN is **undefined behavior**: `<` is then not a strict weak
  ordering. Remove NaNs first (`std::erase_if(v, [](double x) { return std::isnan(x); })`), or sort with
  `std::strong_order`, which in C++20 implements IEEE's `totalOrder` for floating-point types
  (`-nan < -inf < ... < -0 < +0 < ... < inf < nan`).
- A NaN produced by the hardware may have its sign bit set (on x86, `0.0 / 0.0` gives a *negative* NaN, which
  `printf` shows as `-nan`). Don't rely on the sign or the payload of a NaN.

## Signed zero

There are two zeros, `+0.0` and `-0.0`, and they compare **equal**. The sign records which side the zero
came from (a negative result that underflowed, `-1 * 0`, `std::round(-0.4)`), and it shows up in only a few
places: `1 / -0.0 == -inf`, `std::atan2(-0.0, -1.0) == -pi`, `std::copysign`, `std::signbit` and printing.

```cpp run
#include <cmath>
#include <format>
#include <iostream>

int main() {
    const double nz = -0.0;
    std::cout << std::format("{} {} {} {}\n", nz, nz == 0.0, std::signbit(nz), std::round(-0.4));
    std::cout << std::format("{} {}\n", std::atan2(0.0, -1.0), std::atan2(nz, -1.0));
    std::cout << std::format("{} {}\n", nz + 0.0, std::copysign(3.0, nz));     // + 0.0 turns -0 into +0
}
```

```output
-0 true true -0
3.141592653589793 -3.141592653589793
0 -3
```

> **Tip:** If `-0` in your output is a problem (it usually is in reports), add `0.0` to the value before
> printing: `-0.0 + 0.0 == +0.0` in the default rounding mode, and every other value is unchanged.

## Classification functions

| Function | True for |
| --- | --- |
| `std::isnan(x)` | NaN |
| `std::isinf(x)` | `+inf` or `-inf` |
| `std::isfinite(x)` | zero, subnormal or normal (not inf, not NaN) |
| `std::isnormal(x)` | normal numbers only (not zero, subnormal, inf or NaN) |
| `std::signbit(x)` | sign bit set (also for `-0.0` and negative NaNs) |
| `std::fpclassify(x)` | returns `FP_NAN`, `FP_INFINITE`, `FP_ZERO`, `FP_SUBNORMAL` or `FP_NORMAL` |

## Printing floats

**iostreams.** By default `std::cout << x` prints **6 significant digits** in the shortest of fixed or
scientific notation (`printf`'s `%g`). `std::setprecision(n)` (from `<iomanip>`) changes the number of
significant digits. After `std::fixed` or `std::scientific`, the precision means digits **after the
decimal point** instead. `std::defaultfloat` goes back, and `std::hexfloat` prints binary-exact hex.
Precision settings are sticky: they stay until you change them.

```cpp run
#include <iomanip>
#include <iostream>

int main() {
    const double x = 1234.5678901234;
    std::cout << x << ' ' << std::setprecision(10) << x << ' ' << std::setprecision(3) << x << '\n';
    std::cout << std::fixed << x << ' ' << std::scientific << x << ' ' << std::defaultfloat << x << '\n';
    std::cout << std::setprecision(17) << 0.1 << '\n';
}
```

```output
1234.57 1234.56789 1.23e+03
1234.568 1.235e+03 1.23e+03
0.10000000000000001
```

**`std::format`** (C++20, `<format>`) uses `printf`-like specifiers inside `{}`: `{:.3f}` (fixed, 3 decimals),
`{:.3e}` (scientific), `{:.3g}` (3 significant digits), `{:10.4f}` (width 10), `{:+.2f}` (always a sign),
`{:a}` (hex). A plain `{}` prints the **shortest** decimal string that converts back to exactly the same
double, which is usually what you want for logs and data files:

```cpp run
#include <format>
#include <iostream>

int main() {
    std::cout << std::format("{} {} {} {}\n", 0.1, 0.1 + 0.2, 1e23, 1.0 / 3);
    std::cout << std::format("{:.3f}|{:10.4f}|{:.3e}|{:.3g}|{:+.1f}\n", 3.14159, 3.14159, 31415.9, 31415.9, 2.0);
}
```

```output
0.1 0.30000000000000004 1e+23 0.3333333333333333
3.142|    3.1416|3.142e+04|3.14e+04|+2.0
```

**Round-tripping.** 17 significant digits (`std::numeric_limits<double>::max_digits10`) are always enough to
print a double and read back exactly the same bits; 15 (`digits10`) are not, because neighbouring doubles
can agree to 15 digits. The shortest representation `{}` (also what `std::to_chars(first, last, x)` gives) has
between 1 and 17 digits and also round-trips. If you save numbers as text to read them back later, use one
of these two, never the default 6 digits of `std::cout`.

> **Note:** Decimal output rounds the **exact** binary value, correctly (`std::format` and `std::to_chars`
> are exact; so is `printf` in glibc). Different libraries agree on the digits; what differs between
> machines is only the computation that produced the value.

## Integers, fixed point or floating point?

| | Integers | Fixed point (scaled integers) | Floating point |
| --- | --- | --- | --- |
| Example | counts, indices, IDs | money in cents, Q16.16 audio, sensor ticks | physics, statistics, geometry |
| Exactness | exact (`+ - *`) | exact `+ -`; you choose how `*` and `/` round | every operation rounds |
| Range | `int64`: `+-9.2e18` | `int64` cents: `+-9.2e16` dollars | `1e-308` to `1e308` |
| Precision | absolute: 1 | absolute: 1 unit of the scale | relative: about 16 digits |
| Failure mode | overflow (UB for signed!) | overflow, sloppy rounding on `*` `/` | rounding, cancellation, NaN |
| Associative `+`? | yes | yes | **no** |

Use **integers or fixed point** when the quantity has a natural smallest unit and must be exact and
reproducible: money (an amount of cents never "almost" balances), timestamps in nanoseconds, positions on
a grid, anything that must sum to the same total in any order. Use **floating point** when values span
many orders of magnitude, when relative precision is what matters, and for anything involving `sqrt`,
`exp`, division or physics. Money computed in `double` is a classic bug (`0.1 + 0.2 != 0.3`, and summing
many transactions gives totals that are off by a cent).

:::quiz
What do `std::max(nan, 1.0)` and `std::max(1.0, nan)` return?

- [ ] `1.0` and `1.0`
- [x] NaN and `1.0`
- [ ] NaN and NaN
- [ ] It's undefined behavior

`std::max(a, b)` is `(a < b) ? b : a`. Comparisons with NaN are false, so it always returns its **first**
argument. Use `std::fmax` to ignore NaNs, or check with `std::isnan` explicitly.
:::

:::quiz
After `std::cout << std::fixed << std::setprecision(2);`, what does `std::cout << 2.675 << ' ' << 0.125;` print?

- [ ] `2.68 0.13`
- [x] `2.67 0.12`
- [ ] `2.68 0.12`
- [ ] `2.67 0.13`

The double nearest `2.675` is slightly **below** it (`2.67499999999999982...`), so it rounds down. `0.125`
is exact and a tie, so it rounds to even: `0.12`.
:::

:::exercise Classify special values {easy}
Read whitespace-separated tokens until the input ends. Convert each with `std::strtod(token.c_str(), nullptr)`
(which, unlike `std::cin >> double`, understands `inf`, `-inf`, `nan` and subnormal numbers) and print
its class with `std::fpclassify` and `std::signbit`:

| Class | Output |
| --- | --- |
| NaN | `nan` |
| infinity | `+inf` or `-inf` |
| zero | `+zero` or `-zero` |
| subnormal | `+subnormal` or `-subnormal` |
| normal | `+normal` or `-normal` |

```cpp starter
#include <cmath>
#include <cstdlib>
#include <iostream>
#include <string>

int main() {
    std::string token;
    while (std::cin >> token) {
        const double x = std::strtod(token.c_str(), nullptr);
    }
}
```

```cpp solution
#include <cmath>
#include <cstdlib>
#include <iostream>
#include <string>

int main() {
    std::string token;
    while (std::cin >> token) {
        const double x = std::strtod(token.c_str(), nullptr);
        const char sign = std::signbit(x) ? '-' : '+';
        switch (std::fpclassify(x)) {
            case FP_NAN: std::cout << "nan\n"; break;
            case FP_INFINITE: std::cout << sign << "inf\n"; break;
            case FP_ZERO: std::cout << sign << "zero\n"; break;
            case FP_SUBNORMAL: std::cout << sign << "subnormal\n"; break;
            default: std::cout << sign << "normal\n"; break;
        }
    }
}
```

```hint
`switch (std::fpclassify(x)) { case FP_NAN: ... case FP_INFINITE: ... }`. The `FP_*` constants are
macros from `<cmath>`.
```

```stdin
1.5 -0 inf nan 1e-310
```

```expected
+normal
-zero
+inf
nan
+subnormal
```

```stdin
0 -inf -2.5e-320 2.2250738585072014e-308 -1e308 1e-400 1e999
```

```expected hidden
+zero
-inf
-subnormal
+normal
-normal
+zero
+inf
```

```checks
must fpclassify :: Use std::fpclassify.
must signbit :: Use std::signbit for the sign (it also works for zeros).
```
:::

:::exercise NaN-aware maximum {medium}
Read tokens until the input ends and convert them with `std::strtod` as in the previous exercise (at least
one token). Print three "maximums", each with `std::format("{}")`, except that a NaN result is printed as
`nan` (check with `std::isnan`, since the sign of a NaN isn't reliable):

1. `max`: fold with `std::max`, starting from the first value: `m = std::max(m, x)`;
2. `fmax`: fold with `std::fmax`, starting from the first value;
3. `strict`: NaN if **any** value is NaN, otherwise the maximum.

**Output:** `max A fmax B strict C`.

```cpp starter
#include <cmath>
#include <cstdlib>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<double> v;
    std::string token;
    while (std::cin >> token) v.push_back(std::strtod(token.c_str(), nullptr));
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <format>
#include <iostream>
#include <limits>
#include <string>
#include <vector>

std::string show(double x) { return std::isnan(x) ? "nan" : std::format("{}", x); }

int main() {
    std::vector<double> v;
    std::string token;
    while (std::cin >> token) v.push_back(std::strtod(token.c_str(), nullptr));

    double m = v[0], f = v[0];
    for (double x : v) {
        m = std::max(m, x);
        f = std::fmax(f, x);
    }
    const bool any_nan = std::any_of(v.begin(), v.end(), [](double x) { return std::isnan(x); });
    const double strict = any_nan ? std::numeric_limits<double>::quiet_NaN() : f;
    std::cout << "max " << show(m) << " fmax " << show(f) << " strict " << show(strict) << '\n';
}
```

```hint
`std::max(m, x)` keeps `m` whenever `m < x` is false, which includes every comparison with NaN. So once `m`
is NaN it stays NaN, and a NaN `x` never replaces a number.
```

```hint
When there is no NaN at all, `std::fmax` gives the true maximum, so it can be reused for `strict`.
```

```stdin
3 1 4 1 5
```

```expected
max 5 fmax 5 strict 5
```

```stdin
3 nan 4
```

```expected
max 4 fmax 4 strict nan
```

```stdin
nan 3 4
```

```expected hidden
max nan fmax 4 strict nan
```

```stdin
-inf -7 -0.5 -5
```

```expected hidden
max -0.5 fmax -0.5 strict -0.5
```

```stdin
nan
```

```expected hidden
max nan fmax nan strict nan
```

```checks
must fmax :: Use std::fmax for the NaN-ignoring maximum.
must isnan :: Detect NaN with std::isnan.
```
:::

:::exercise Shortest round-trip {medium}
For each double in the input (read with `std::cin >> x`), print:

1. its shortest round-trip representation, `std::format("{}", x)`;
2. how many **significant digits** that representation has (count the digits of the mantissa, ignoring the
   sign, the decimal point, leading zeros and the exponent part);
3. whether printing with only 15 significant digits (`std::format("{:.15g}", x)`) and reading it back with
   `std::stod` gives back exactly `x`: `yes` or `no`.

**Output:** `S D yes` per line, separated by single spaces.

```cpp starter
#include <format>
#include <iostream>
#include <string>

int main() {
    double x;
    while (std::cin >> x) {
    }
}
```

```cpp solution
#include <cctype>
#include <format>
#include <iostream>
#include <string>

int significant_digits(const std::string& s) {
    int count = 0;
    bool started = false;
    for (char c : s) {
        if (c == 'e' || c == 'E') break;
        if (!std::isdigit(static_cast<unsigned char>(c))) continue;
        if (c != '0') started = true;
        if (started) ++count;
    }
    return count == 0 ? 1 : count;    // "0" has one significant digit
}

int main() {
    double x;
    while (std::cin >> x) {
        const std::string shortest = std::format("{}", x);
        const bool ok15 = std::stod(std::format("{:.15g}", x)) == x;
        std::cout << shortest << ' ' << significant_digits(shortest) << ' ' << (ok15 ? "yes" : "no") << '\n';
    }
}
```

```hint
Walk the characters of the shortest string up to an `e` (if any); skip non-digits; start counting at the
first non-zero digit. Trailing zeros of an integer such as `100` do count (it is printed as `100`).
```

```hint
The special case is `0`, which has no non-zero digit: count it as 1.
```

```stdin
0.1
0.30000000000000004
100
```

```expected
0.1 1 yes
0.30000000000000004 17 no
100 3 yes
```

```stdin
0
1e23
0.000123
123456789.123456789
9007199254740993
```

```expected hidden
0 1 yes
1e+23 1 yes
0.000123 3 yes
123456789.12345679 17 no
9007199254740992 16 no
```

```checks
must std::format :: Use std::format for both representations.
must stod :: Read the 15-digit string back with std::stod.
```
:::

:::exercise Money in cents {medium}
Write a tiny bank account ledger that never touches floating point. Amounts are kept as a `long long`
number of **cents**.

**Input:** one command per line, until the input ends. The account starts at `0.00`.

| Command | Effect |
| --- | --- |
| `deposit A` | add amount `A` |
| `withdraw A` | subtract `A`, but if that would make the balance negative print `insufficient funds` and do nothing |
| `interest R` | add interest at `R` percent of the current balance, rounded to the nearest cent, **ties to even** |

`A` is a non-negative decimal amount with 0, 1 or 2 digits after an optional `.` (`12`, `0.5`, `7.25`).
`R` is a non-negative percentage with 0, 1 or 2 digits after an optional `.` (`2`, `1.5`, `0.25`).

After every command (including a refused withdrawal) print `balance X.YY` with exactly two decimals.

Parse the numbers **as strings** into integers (cents, and hundredths of a percent): reading them into a
`double` would reintroduce exactly the errors this design avoids. Interest is then
`balance * R_hundredths / 10000` cents, an exact fraction you round yourself.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string command, amount;
    while (std::cin >> command >> amount) {
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>

// "12.3" -> 1230 with scale 2 (two digits after the point)
long long parse_scaled(const std::string& s) {
    long long whole = 0, frac = 0;
    std::size_t i = 0;
    for (; i < s.size() && s[i] != '.'; ++i) whole = whole * 10 + (s[i] - '0');
    int digits = 0;
    if (i < s.size()) {
        for (++i; i < s.size(); ++i, ++digits) frac = frac * 10 + (s[i] - '0');
    }
    for (; digits < 2; ++digits) frac *= 10;
    return whole * 100 + frac;
}

// round num / den (both >= 0, den > 0) to the nearest integer, ties to even
long long div_round_half_even(long long num, long long den) {
    long long q = num / den, r = num % den;
    if (2 * r > den || (2 * r == den && q % 2 == 1)) ++q;
    return q;
}

void print_balance(long long cents) {
    std::cout << "balance " << cents / 100 << '.' << (cents % 100 < 10 ? "0" : "") << cents % 100 << '\n';
}

int main() {
    long long balance = 0;
    std::string command, amount;
    while (std::cin >> command >> amount) {
        const long long value = parse_scaled(amount);
        if (command == "deposit") {
            balance += value;
        } else if (command == "withdraw") {
            if (value > balance) std::cout << "insufficient funds\n";
            else balance -= value;
        } else if (command == "interest") {
            balance += div_round_half_even(balance * value, 10000);
        }
        print_balance(balance);
    }
}
```

```hint
Parse the integer part and up to two fraction digits separately, then pad the fraction to two digits:
`"0.5"` is 50 cents, `"7"` is 700.
```

```hint
For rounding `n / d` to nearest-even with non-negative integers: `q = n / d`, `r = n % d`; round up if
`2r > d`, or if `2r == d` and `q` is odd.
```

```stdin
deposit 100
interest 1.5
withdraw 0.5
withdraw 200
```

```expected
balance 100.00
balance 101.50
balance 101.00
insufficient funds
balance 101.00
```

```stdin
deposit 0.10
deposit 0.20
withdraw 0.30
withdraw 0.01
```

```expected
balance 0.10
balance 0.30
balance 0.00
insufficient funds
balance 0.00
```

```stdin
deposit 10.10
interest 5
interest 5
deposit 0
interest 0.25
```

```expected hidden
balance 10.10
balance 10.60
balance 11.13
balance 11.13
balance 11.16
```

```stdin
deposit 2.50
interest 1
deposit 1.00
interest 12.5
```

```expected hidden
balance 2.50
balance 2.52
balance 3.52
balance 3.96
```

```checks
mustnot \bdouble\b|\bfloat\b|stod|stof|strtod|atof :: Keep the whole ledger in integers.
```
:::
