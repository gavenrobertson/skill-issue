---
title: "Floating Point Done Right: Challenges"
summary: Hard floating-point problems - a summation accuracy report against an exact reference, a quadratic solver that never cancels, a ULP distance calculator, the exact decimal value of any double, and rounding doubles to floats by hand.
---

These problems are **hard**: each is a small, complete tool that a numerical library or a test suite
actually needs. Every one of them depends on details from this module that are easy to get almost right:
signed zeros, ties-to-even, subnormals, the 2^53 limit, cancellation. Read the specification carefully;
the hidden tests go straight for the edges.

All the programs only use correctly rounded operations (`+ - * /`, `sqrt`, conversions), so their output is
bit-for-bit reproducible, even where they print many digits.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
float f = 0.1f;
double d = f;
std::cout << (d == 0.1) << ' ' << std::format("{}", d) << '\n';
```

- [ ] `1 0.1`
- [ ] `0 0.1`
- [x] `0 0.10000000149011612`
- [ ] `1 0.10000000149011612`

`0.1f` is the `float` nearest 0.1, which has only 24 bits of precision. Converting it to `double` is exact, so
`d` holds that float's value, `0.100000001490116119384765625`, which is not the double nearest 0.1. The
shortest string that identifies it **as a double** needs 17 digits.
:::

:::quiz
What does this print?

```cpp
double x = 1e16;
for (int i = 0; i < 10; ++i) x += 1;
double y = 1e16;
for (int i = 0; i < 10; ++i) y += 3;
std::cout << std::format("{} {}", x - 1e16, y - 1e16);
```

- [ ] `10 30`
- [ ] `0 0`
- [x] `0 40`
- [ ] `0 30`

Above `2^53` the gap between doubles is 2. `1e16 + 1` is exactly halfway between `1e16` and `1e16 + 2`, and
ties go to the even significand, which is `1e16`: `x` never moves. `1e16 + 3` is halfway between `1e16 + 2`
and `1e16 + 4`, and the even one is `1e16 + 4`. Each step adds 4, then `1e16 + 4 + 3` rounds to `1e16 + 8`, and
so on: ten steps add 40.
:::

## Problems

:::exercise Summation accuracy report {hard}
Write a tool that sums a sequence of decimal numbers four ways and compares them with the **exact** sum.

**Input:** one or more lines `count value`. Each line adds `value` to the sequence `count` times (`count >= 1`;
the sequence has at most 1,000,000 values in total). Each `value` is written as an optional `-`, digits,
and optionally a `.` followed by 1 to 6 digits (`12`, `-0.5`, `1000000.000001`), with `|value| <= 1000000`.

**Output:** five lines:

```
exact X
naive X error E
pairwise X error E
kahan X error E
neumaier X error E
```

- `exact` is the exact sum of the **decimal** values. Compute it in integers: parse each value (as a string,
  not via `double`) into a `long long` number of millionths. The sum fits in a `long long`. Print it with a
  leading `-` if negative and exactly 6 decimals, and print zero as `0.000000`.
- The other four sum the values converted to `double` (convert the token with `std::stod`), in input order,
  and are printed with `std::format("{:.6f}")`:
  - `naive`: one accumulator, left to right;
  - `pairwise`: a range of at most 8 values is summed naively; a longer range is split into its first
    `size / 2` values and the rest, which are summed pairwise and added;
  - `kahan`: Kahan compensated summation;
  - `neumaier`: Neumaier's variant (compensation added at the end).
- `E` is the method's result minus `std::stod(S)`, where `S` is the exact sum's string (so `std::stod(S)` is
  the double nearest the exact sum), printed with `std::format("{:.2e}")`. It includes the error of
  converting the decimal inputs to `double`, which no summation algorithm can remove.

**Example:** `1000000 0.1` is a million copies of 0.1. The exact sum is `100000.000000`, the naive sum is
`100000.000001` (error `1.33e-06`), and the other three methods get `100000.000000` with an error of
`0.00e+00`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    long long count;
    std::string value;
    while (std::cin >> count >> value) {
    }
}
```

```cpp solution
#include <cmath>
#include <cstddef>
#include <format>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

long long parse_millionths(const std::string& s) {
    std::size_t i = 0;
    const bool negative = !s.empty() && s[0] == '-';
    if (negative) ++i;
    long long whole = 0, frac = 0;
    for (; i < s.size() && s[i] != '.'; ++i) whole = whole * 10 + (s[i] - '0');
    int digits = 0;
    if (i < s.size())
        for (++i; i < s.size(); ++i, ++digits) frac = frac * 10 + (s[i] - '0');
    for (; digits < 6; ++digits) frac *= 10;
    const long long v = whole * 1000000 + frac;
    return negative ? -v : v;
}

std::string format_millionths(long long v) {
    const bool negative = v < 0;
    const unsigned long long a = negative ? 0ull - static_cast<unsigned long long>(v) : static_cast<unsigned long long>(v);
    return std::format("{}{}.{:06}", negative ? "-" : "", a / 1000000, a % 1000000);
}

double pairwise(const std::vector<double>& v, std::size_t lo, std::size_t hi) {
    if (hi - lo <= 8) {
        double s = 0;
        for (std::size_t i = lo; i < hi; ++i) s += v[i];
        return s;
    }
    const std::size_t mid = lo + (hi - lo) / 2;
    return pairwise(v, lo, mid) + pairwise(v, mid, hi);
}

int main() {
    std::vector<double> values;
    long long exact = 0;
    long long count;
    std::string token;
    while (std::cin >> count >> token) {
        const long long m = parse_millionths(token);
        const double d = std::stod(token);
        for (long long i = 0; i < count; ++i) values.push_back(d);
        exact += m * count;
    }

    double naive = 0;
    for (double x : values) naive += x;

    double kahan = 0, kc = 0;
    for (double x : values) {
        const double y = x - kc;
        const double t = kahan + y;
        kc = (t - kahan) - y;
        kahan = t;
    }

    double neumaier = 0, nc = 0;
    for (double x : values) {
        const double t = neumaier + x;
        if (std::abs(neumaier) >= std::abs(x)) nc += (neumaier - t) + x;
        else nc += (x - t) + neumaier;
        neumaier = t;
    }

    const std::string exact_text = format_millionths(exact);
    const double reference = std::stod(exact_text);
    std::cout << "exact " << exact_text << '\n';
    const std::pair<const char*, double> results[] = {
        {"naive", naive}, {"pairwise", pairwise(values, 0, values.size())}, {"kahan", kahan}, {"neumaier", neumaier + nc}};
    for (const auto& [name, value] : results)
        std::cout << std::format("{} {:.6f} error {:.2e}\n", name, value, value - reference);
}
```

```hint
Parsing: remember the sign, read the digits before the `.` into `whole` and up to 6 after it into `frac`,
then pad `frac` with zeros to 6 digits. The value in millionths is `whole * 1000000 + frac`.
```

```hint
Printing the exact sum: work with the absolute value, print `abs / 1000000`, a `.`, and `abs % 1000000`
zero-padded to 6 digits (`std::format("{:06}", r)`).
```

```hint
Kahan: `y = x - c; t = sum + y; c = (t - sum) - y; sum = t;`. Neumaier: `t = sum + x;` then add
`(sum - t) + x` to `c` if `|sum| >= |x|`, else `(x - t) + sum`; the result is `sum + c`.
```

```stdin
1000000 0.1
```

```expected
exact 100000.000000
naive 100000.000001 error 1.33e-06
pairwise 100000.000000 error 0.00e+00
kahan 100000.000000 error 0.00e+00
neumaier 100000.000000 error 0.00e+00
```

```stdin
1 1000000
1000000 0.000001
1 -1000000
```

```expected
exact 1.000000
naive 1.000008 error 7.61e-06
pairwise 1.000000 error 0.00e+00
kahan 1.000000 error 0.00e+00
neumaier 1.000000 error -2.22e-16
```

```stdin
1 -2.5
1 2.5
```

```expected hidden
exact 0.000000
naive 0.000000 error 0.00e+00
pairwise 0.000000 error 0.00e+00
kahan 0.000000 error 0.00e+00
neumaier 0.000000 error 0.00e+00
```

```stdin
1 0.000001
1 1000000
1 0.000001
1 -1000000
```

```expected hidden
exact 0.000002
naive 0.000002 error 1.52e-11
pairwise 0.000002 error 1.52e-11
kahan 0.000002 error 1.52e-11
neumaier 0.000002 error 0.00e+00
```

```stdin
3 -0.7
500000 0.3
500000 -0.1
```

```expected hidden
exact 99997.900000
naive 99997.899997 error -2.75e-06
pairwise 99997.900000 error 5.82e-11
kahan 99997.900000 error 0.00e+00
neumaier 99997.900000 error 0.00e+00
```

```stdin
1 999999.999999
1 -999999.999998
```

```expected hidden
exact 0.000001
naive 0.000001 error 7.61e-12
pairwise 0.000001 error 7.61e-12
kahan 0.000001 error 7.61e-12
neumaier 0.000001 error 7.61e-12
```
:::

:::exercise Robust quadratic solver {hard}
Solve `a x^2 + b x + c = 0` for real coefficients, without catastrophic cancellation.

**Input:** lines `a b c` until the input ends, with `|a|, |b|, |c| <= 1e150`.

**Output:** one line per equation, every number formatted with `std::format("{:.6e}")` and with negative
zero printed as positive zero:

| Case | Output |
| --- | --- |
| `a = b = c = 0` | `all real numbers` |
| `a = b = 0`, `c != 0` | `no solution` |
| `a = 0`, `b != 0` | `one root X` |
| discriminant `b^2 - 4ac < 0` | `complex P +- Qi`, the roots `P + Qi` and `P - Qi` with `Q > 0` |
| discriminant `= 0` | `double root X` |
| discriminant `> 0` | `roots X1 X2` with `X1 < X2` |

Compute the discriminant as `b * b - 4 * a * c`. For two real roots, use the stable form: with
`q = -(b + sign(b) * sqrt(d)) / 2` (take `sign(b) = +1` when `b = 0`), the roots are `q / a` and `c / q`. The
textbook formula `(-b +- sqrt(d)) / (2a)` loses all accuracy in the small root when `b^2 >> |4ac|`.

For complex roots, `P = -b / (2a)` and `Q = sqrt(-d) / (2|a|)`.

**Example:** `1 1e8 1` has the roots `-1e8` and `-1e-8`; the textbook formula gives `-7.45e-9` for the
second one.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>

int main() {
    double a, b, c;
    while (std::cin >> a >> b >> c) {
    }
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <utility>

std::string num(double x) { return std::format("{:.6e}", x + 0.0); }   // + 0.0 turns -0 into +0

std::string solve(double a, double b, double c) {
    if (a == 0) {
        if (b == 0) return c == 0 ? "all real numbers" : "no solution";
        return "one root " + num(-c / b);
    }
    const double d = b * b - 4 * a * c;
    if (d < 0) return "complex " + num(-b / (2 * a)) + " +- " + num(std::sqrt(-d) / (2 * std::abs(a))) + "i";
    if (d == 0) return "double root " + num(-b / (2 * a));
    const double q = -0.5 * (b + (b >= 0 ? std::sqrt(d) : -std::sqrt(d)));
    double x1 = q / a, x2 = c / q;
    if (x1 > x2) std::swap(x1, x2);
    return "roots " + num(x1) + " " + num(x2);
}

int main() {
    double a, b, c;
    while (std::cin >> a >> b >> c) std::cout << solve(a, b, c) << '\n';
}
```

```hint
Handle the degenerate cases first: `a == 0` is a linear equation (or no equation at all).
```

```hint
In `q = -(b + sign(b) sqrt(d)) / 2`, `b` and `sign(b) sqrt(d)` have the same sign, so they add without
cancellation. Then `x1 x2 = c / a` gives the second root as `c / q`.
```

```hint
`std::format("{:.6e}", -0.0)` prints `-0.000000e+00`. Adding `0.0` first fixes that. When does a root come
out as `-0.0`? Try `1 5 0` and `1 0 0`.
```

```stdin
1 -3 2
1 1e8 1
1 2 5
1 -2 1
```

```expected
roots 1.000000e+00 2.000000e+00
roots -1.000000e+08 -1.000000e-08
complex -1.000000e+00 +- 2.000000e+00i
double root 1.000000e+00
```

```stdin
0 2 -4
0 0 5
0 0 0
```

```expected
one root 2.000000e+00
no solution
all real numbers
```

```stdin
1 5 0
1 0 0
-1 0 4
2 0 -8
```

```expected hidden
roots -5.000000e+00 0.000000e+00
double root 0.000000e+00
roots -2.000000e+00 2.000000e+00
roots -2.000000e+00 2.000000e+00
```

```stdin
1e-10 1 1
3 -1e100 1
1 -1e8 1
-2 3 -5
```

```expected hidden
roots -1.000000e+10 -1.000000e+00
roots 1.000000e-100 3.333333e+99
roots 1.000000e-08 1.000000e+08
complex 7.500000e-01 +- 1.391941e+00i
```

```checks
must sqrt :: Use std::sqrt for the discriminant.
```
:::

:::exercise ULP distance calculator {hard}
Floating-point test suites compare results "within N ULPs". Build the calculator behind that.

Map every non-NaN double to an integer **key** so that consecutive doubles have consecutive keys: for a
non-negative double the key is its bit pattern read as an integer; for a negative double it is minus the
bit pattern of its absolute value. Both zeros get key 0 (so `-0` and `+0` count as one point), `+inf` gets the
largest key and `-inf` the smallest.

**Input:** commands until the input ends. Numbers are tokens converted with `std::strtod` (so `inf`, `-inf`,
`nan`, `-0` and subnormals like `5e-324` work).

| Command | Output |
| --- | --- |
| `dist A B` | the number of ULP steps between `A` and `B` (`|key(A) - key(B)|`), or `nan` if either is NaN |
| `step X K` | the double whose key is `key(X) + K` (`K` is an integer, `|K| <= 10^18`), printed with `std::format("{}")`; if that goes past an infinity the result is that infinity; a zero result is printed as `0`; `nan` if `X` is NaN |
| `close A B N` | `yes` if `dist A B <= N` (`0 <= N <= 10^18`), else `no` (NaN is never close) |

The distance between `-inf` and `inf` is larger than the largest `long long`, so do the subtraction in
`unsigned long long`. Signed overflow is undefined behavior, so `step` must not compute `key(X) + K` when it
would overflow.

```cpp starter
#include <cstdlib>
#include <iostream>
#include <string>

int main() {
    std::string command;
    while (std::cin >> command) {
    }
}
```

```cpp solution
#include <bit>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <format>
#include <iostream>
#include <string>

constexpr std::int64_t kMaxKey = 0x7FF0000000000000;   // key(+inf)

double read_number() {
    std::string token;
    std::cin >> token;
    return std::strtod(token.c_str(), nullptr);
}

std::int64_t key(double x) {
    const auto bits = std::bit_cast<std::uint64_t>(x);
    const auto magnitude = static_cast<std::int64_t>(bits & 0x7FFFFFFFFFFFFFFFull);
    return (bits >> 63) ? -magnitude : magnitude;
}

double from_key(std::int64_t k) {
    if (k >= 0) return std::bit_cast<double>(static_cast<std::uint64_t>(k));
    return -std::bit_cast<double>(static_cast<std::uint64_t>(-k));
}

std::uint64_t distance(double a, double b) {
    std::int64_t ka = key(a), kb = key(b);
    if (ka < kb) std::swap(ka, kb);
    return static_cast<std::uint64_t>(ka) - static_cast<std::uint64_t>(kb);   // exact modulo 2^64
}

int main() {
    std::string command;
    while (std::cin >> command) {
        if (command == "dist") {
            const double a = read_number(), b = read_number();
            if (std::isnan(a) || std::isnan(b)) std::cout << "nan\n";
            else std::cout << distance(a, b) << '\n';
        } else if (command == "step") {
            const double x = read_number();
            long long k;
            std::cin >> k;
            if (std::isnan(x)) {
                std::cout << "nan\n";
                continue;
            }
            const std::int64_t kx = key(x);
            std::int64_t target;
            if (k > 0 && kx > kMaxKey - k) target = kMaxKey;
            else if (k < 0 && kx < -kMaxKey - k) target = -kMaxKey;
            else target = kx + k;
            std::cout << std::format("{}\n", from_key(target) + 0.0);
        } else if (command == "close") {
            const double a = read_number(), b = read_number();
            unsigned long long n;
            std::cin >> n;
            const bool ok = !std::isnan(a) && !std::isnan(b) && distance(a, b) <= n;
            std::cout << (ok ? "yes" : "no") << '\n';
        }
    }
}
```

```hint
`key(x)`: take the bits, clear the sign bit to get the magnitude (as a signed 64-bit integer, it is at most
`0x7FF0000000000000` for non-NaN values), and negate it if the sign bit was set.
```

```hint
Converting back: a non-negative key is a bit pattern; a negative key `k` is `-bit_cast<double>(-k)`.
```

```hint
To avoid overflow in `step`: if `K > 0` and `key > MAX - K`, clamp to `MAX`; symmetric for `K < 0`.
`MAX - K` cannot overflow because both are at most about `9.2e18` and positive.
```

```stdin
dist 1 1.0000000000000002
dist 1 2
dist -0 0
step 1 1
step 1 -1
close 0.1 0.10000000000000003 2
close 0.1 0.10000000000000003 1
```

```expected
1
4503599627370496
0
1.0000000000000002
0.9999999999999999
yes
no
```

```stdin
dist 5e-324 -5e-324
step 0 -1
step 5e-324 -1
step 1.7976931348623157e308 1
step 1.7976931348623157e308 1000
step -1.7976931348623157e308 -1000000000000000000
```

```expected hidden
2
-5e-324
0
inf
inf
-inf
```

```stdin
dist -inf inf
dist nan 1
step nan 3
close nan nan 1000000000000000000
step inf -1
dist 0 inf
close -1 1 9214364837600034816
close -1 1 9214364837600034815
```

```expected hidden
18437736874454810624
nan
nan
no
1.7976931348623157e+308
9218868437227405312
yes
no
```

```checks
must bit_cast :: Build the keys from the bit patterns with std::bit_cast.
```
:::

:::exercise Exact decimal value of a double {hard}
Every finite double is a fraction `m / 2^k`, so it has a **finite** decimal expansion, and it can be long:
the double nearest 0.1 is exactly
`0.1000000000000000055511151231257827021181583404541015625`. Print the exact decimal value of doubles.

**Input:** tokens until the input ends, converted with `std::strtod` (any finite value, including
subnormals, as well as `inf`, `-inf`, `nan`).

**Output:** one line per token:

- finite values: the exact value in plain decimal notation (no exponent): an optional `-`, the integer part
  (`0` if there is none), and, if the value is not an integer, a `.` followed by **all** the digits of the
  fraction with no trailing zeros. `-0.0` prints as `-0`, and `+0.0` as `0`;
- `inf`, `-inf`, or `nan` for the special values.

You'll need a small big-integer type. Write the double as `m x 2^e` with an integer `m` (53 bits at most). If
`e >= 0`, the value is the integer `m x 2^e`. If `e < 0`, then `m / 2^(-e) = (m x 5^(-e)) / 10^(-e)`: compute the
big integer `m x 5^(-e)` and put the decimal point `-e` digits from the right. The largest double has 309
digits and the smallest subnormal has 1074 decimal places, so your big integer only needs "multiply by a
small number" and "convert to a string".

```cpp starter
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
#include <bit>
#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

// Non-negative big integer: little-endian limbs in base 10^9.
struct Big {
    std::vector<std::uint32_t> limbs;

    explicit Big(std::uint64_t v) {
        do {
            limbs.push_back(static_cast<std::uint32_t>(v % 1000000000));
            v /= 1000000000;
        } while (v != 0);
    }
    void multiply(std::uint32_t k) {
        std::uint64_t carry = 0;
        for (auto& limb : limbs) {
            const std::uint64_t v = std::uint64_t{limb} * k + carry;
            limb = static_cast<std::uint32_t>(v % 1000000000);
            carry = v / 1000000000;
        }
        while (carry != 0) {
            limbs.push_back(static_cast<std::uint32_t>(carry % 1000000000));
            carry /= 1000000000;
        }
    }
    std::string str() const {
        std::string s = std::to_string(limbs.back());
        for (std::size_t i = limbs.size() - 1; i-- > 0;) {
            const std::string part = std::to_string(limbs[i]);
            s += std::string(9 - part.size(), '0') + part;
        }
        return s;
    }
};

std::string exact_decimal(double x) {
    if (x != x) return "nan";
    const auto bits = std::bit_cast<std::uint64_t>(x);
    const std::string sign = (bits >> 63) ? "-" : "";
    const int field = static_cast<int>((bits >> 52) & 0x7FF);
    std::uint64_t m = bits & 0xFFFFFFFFFFFFFull;
    if (field == 0x7FF) return sign + "inf";
    if (field == 0 && m == 0) return sign + "0";
    int e = -1074;                                   // subnormal: m * 2^-1074
    if (field != 0) {
        m |= std::uint64_t{1} << 52;                 // the hidden bit
        e = field - 1075;
    }
    while (e < 0 && m % 2 == 0) {                    // make m odd: no trailing zeros later
        m /= 2;
        ++e;
    }
    Big n(m);
    if (e >= 0) {
        for (int i = 0; i < e; ++i) n.multiply(2);
        return sign + n.str();
    }
    const std::size_t k = static_cast<std::size_t>(-e);
    for (std::size_t i = 0; i < k; ++i) n.multiply(5);
    std::string digits = n.str();
    if (digits.size() <= k) digits = std::string(k + 1 - digits.size(), '0') + digits;
    // m is odd, so m * 5^k ends in 5: the fraction has no trailing zeros
    return sign + digits.substr(0, digits.size() - k) + "." + digits.substr(digits.size() - k);
}

int main() {
    std::string token;
    while (std::cin >> token) std::cout << exact_decimal(std::strtod(token.c_str(), nullptr)) << '\n';
}
```

```hint
Decompose with `std::bit_cast`: for a normal number `m = fraction | 2^52` and `e = field - 1075`; for a
subnormal `m = fraction` and `e = -1074`.
```

```hint
A `std::vector<std::uint32_t>` of base-10^9 limbs makes both operations easy: multiplying by 2 or 5 is one pass
with a carry, and printing is the top limb followed by every other limb zero-padded to 9 digits.
```

```hint
If `e < 0` and `m` is even, you can halve `m` and increase `e` without changing the value. Once `m` is odd,
`m x 5^(-e)` ends in the digit 5, so there are no trailing zeros to strip.
```

```stdin
0.1
0.5
-2.5
1e23
```

```expected
0.1000000000000000055511151231257827021181583404541015625
0.5
-2.5
99999999999999991611392
```

```stdin
0
-0
inf
-inf
nan
1024
0.75
```

```expected hidden
0
-0
inf
-inf
nan
1024
0.75
```

```stdin
1e-5
9007199254740993
1.7976931348623157e308
```

```expected hidden
0.000010000000000000000818030539140313095458623138256371021270751953125
9007199254740992
179769313486231570814527423731704356798070567525844996598917476803157260780028538760589558632766878171540458953514382464234321326889464182768467546703537516986049910576551282076245490090389328944075868508455133942304583236903222948165808559332123348274797826204144723168738177180919299881250404026184124858368
```

```stdin
5e-324
```

```expected hidden
0.000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000004940656458412465441765687928682213723650598026143247644255856825006755072702087518652998363616359923797965646954457177309266567103559397963987747960107818781263007131903114045278458171678489821036887186360569987307230500063874091535649843873124733972731696151400317153853980741262385655911710266585566867681870395603106249319452715914924553293054565444011274801297099995419319894090804165633245247571478690147267801593552386115501348035264934720193790268107107491703332226844753335720832431936092382893458368060106011506169809753078342277318329247904982524730776375927247874656084778203734469699533647017972677717585125660551199131504891101451037862738167250955837389733598993664809941164205702637090279242767544565229087538682506419718265533447265625
```

```checks
must bit_cast :: Take the double apart with std::bit_cast.
mustnot printf|setprecision|\{:\. :: Compute the digits yourself instead of asking printf/format for them.
```
:::

:::exercise Rounding doubles to floats by hand {hard}
Implement the conversion from `double` to `float` yourself, with IEEE round-to-nearest-even, using only
integer operations on the bit patterns. This is what the hardware does for `static_cast<float>(x)`, and
getting every case right (ties, carries into the exponent, overflow, `float` subnormals, underflow) is a
classic exercise in floating-point engineering.

**Input:** tokens until the input ends, converted with `std::strtod`.

**Output:** for each token, the 32-bit pattern of the rounded `float` as 8 lowercase hex digits, a space,
and that float printed with `std::format("{}", f)` where `f = std::bit_cast<float>(pattern)`. Any NaN
converts to the pattern `7fc00000`.

Rules (with `value = M x 2^e` exactly, `M` a 53-bit integer):

- the result is the multiple of `2^q` nearest to the value, where `q = max(floor(log2|value|) - 23, -149)`:
  24 significant bits for normal floats, and multiples of `2^-149` (the smallest float subnormal) below that;
- ties go to the even multiple;
- if rounding produces `2^24 x 2^q`, it becomes `2^23 x 2^(q+1)`; results of `2^128` or more become `inf`;
- the sign is kept, also for results that round to zero (`-1e-50` becomes `80000000`).

`static_cast<float>`, implicit conversions to `float`, and float arithmetic are off limits (you may use them
to *test* your solution, of course).

```cpp starter
#include <bit>
#include <cstdint>
#include <cstdlib>
#include <format>
#include <iostream>
#include <string>

std::uint32_t to_float_bits(double x) {
    return 0;
}

int main() {
    std::string token;
    while (std::cin >> token) {
        const std::uint32_t b = to_float_bits(std::strtod(token.c_str(), nullptr));
        std::cout << std::format("{:08x} {}\n", b, std::bit_cast<float>(b));
    }
}
```

```cpp solution
#include <algorithm>
#include <bit>
#include <cstdint>
#include <cstdlib>
#include <format>
#include <iostream>
#include <string>

std::uint32_t to_float_bits(double x) {
    const auto bits = std::bit_cast<std::uint64_t>(x);
    const std::uint32_t sign = static_cast<std::uint32_t>(bits >> 63) << 31;
    const int field = static_cast<int>((bits >> 52) & 0x7FF);
    const std::uint64_t fraction = bits & 0xFFFFFFFFFFFFFull;
    if (field == 0x7FF) return fraction != 0 ? 0x7FC00000u : sign | 0x7F800000u;
    if (field == 0 && fraction == 0) return sign;

    // value = M * 2^e exactly
    const std::uint64_t M = field != 0 ? (fraction | (std::uint64_t{1} << 52)) : fraction;
    const int e = field != 0 ? field - 1075 : -1074;
    const int top = 63 - std::countl_zero(M);          // floor(log2(M))
    int q = std::max(top + e - 23, -149);              // the result is a multiple of 2^q
    const int shift = q - e;                           // always > 0: a float has fewer bits than a double

    std::uint64_t m = 0;
    if (shift <= 60) {                                 // otherwise M < half a unit: rounds to zero
        m = M >> shift;
        const std::uint64_t rest = M & ((std::uint64_t{1} << shift) - 1);
        const std::uint64_t half = std::uint64_t{1} << (shift - 1);
        if (rest > half || (rest == half && (m & 1) != 0)) ++m;   // round to nearest, ties to even
    }
    if (m == (std::uint64_t{1} << 24)) {               // rounding carried into a new binade
        m >>= 1;
        ++q;
    }
    if (m >= (std::uint64_t{1} << 23)) {               // normal float: 1.f x 2^(q + 23)
        const int biased = q + 150;
        if (biased >= 255) return sign | 0x7F800000u;  // overflow
        return sign | (static_cast<std::uint32_t>(biased) << 23) |
               static_cast<std::uint32_t>(m - (std::uint64_t{1} << 23));
    }
    return sign | static_cast<std::uint32_t>(m);       // subnormal (q == -149), or zero
}

int main() {
    std::string token;
    while (std::cin >> token) {
        const std::uint32_t b = to_float_bits(std::strtod(token.c_str(), nullptr));
        std::cout << std::format("{:08x} {}\n", b, std::bit_cast<float>(b));
    }
}
```

```hint
`std::countl_zero(M)` (from `<bit>`) counts leading zero bits, so `63 - std::countl_zero(M)` is
`floor(log2(M))`, and `floor(log2|value|)` is that plus `e`.
```

```hint
Drop `shift = q - e` low bits: `m = M >> shift`; the dropped part `rest` is compared with
`half = 1 << (shift - 1)`. If `shift` is very large (a tiny double), the value is below half of `2^-149` and
the result is zero.
```

```hint
A subnormal result that rounds up to `2^23 x 2^-149 = 2^-126` needs no special case: the pattern `0x00800000`
*is* the smallest normal float.
```

```stdin
0.1
1
-2.5
16777217
16777219
```

```expected
3dcccccd 0.1
3f800000 1
c0200000 -2.5
4b800000 16777216
4b800002 16777220
```

```stdin
3.4028234663852886e38
3.4028235677973362e38
3.4028235677973366e38
-1e39
inf
nan
```

```expected hidden
7f7fffff 3.4028235e+38
7f7fffff 3.4028235e+38
7f800000 inf
ff800000 -inf
7f800000 inf
7fc00000 nan
```

```stdin
1.401298464324817e-45
7.006492321624085e-46
7.0064923216240862e-46
1.1754942807573643e-38
1.1754942807573642e-38
-1e-50
0
-0
5e-324
0.333333333333333314829616256247
```

```expected hidden
00000001 1e-45
00000000 0
00000001 1e-45
00800000 1.1754944e-38
007fffff 1.1754942e-38
80000000 -0
00000000 0
80000000 -0
00000000 0
3eaaaaab 0.33333334
```

```checks
mustnot static_cast\s*<\s*float|\bfloat\s+\w+\s*= :: Do the rounding with integer operations, not by converting to float.
must countl_zero|bit_width|while :: Find the position of the leading bit of the significand.
```
:::
