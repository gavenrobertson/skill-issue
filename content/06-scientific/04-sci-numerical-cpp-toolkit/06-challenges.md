---
title: "The Numerical C++ Toolkit: Challenges"
summary: Hard toolkit problems - a dimensional-analysis checker for unit expressions, an overflow-safe vector norm, all complex roots of a polynomial with the Durand-Kerner method, an RPN calculator with numeric diagnostics, and a tolerance-based test runner.
---

These problems are pieces of numerical infrastructure: the tools around the algorithms. They combine this
module's C++ techniques (strong types and parsing, `std::complex`, careful use of `<cmath>`, error reporting,
tolerance tests) with the floating-point knowledge from the first module. As always, the hidden tests probe the
edges: zeros, infinities, NaN, malformed input.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
std::complex<double> z{0, 1};
std::cout << std::norm(z * z) << ' ' << (z * z).real() << ' ' << std::abs(1.0 + z) * std::abs(1.0 + z) << '\n';
```

- [ ] `-1 -1 2`
- [x] `1 -1 2`
- [ ] `1 -1 1.41421`
- [ ] `-1 1 2`

`z * z = i^2 = -1`, whose `norm` (squared magnitude) is 1 and whose real part is -1. `|1 + i| = sqrt(2)`, and its
square prints as `2` (it is `2.0000000000000004`, but the default precision shows 6 digits).
:::

:::quiz
With `template <int M, int L, int T> struct Quantity` from the units lesson, which statement does **not** compile?

- [ ] `Quantity<0, 1, 0>{2} * Quantity<0, 1, 0>{3}`
- [ ] `Quantity<0, 1, -1>{2} / Quantity<0, 0, 1>{3}`
- [x] `Quantity<0, 1, 0>{2} + Quantity<0, 2, 0>{3}`
- [ ] `Quantity<1, 0, 0>{2} - Quantity<1, 0, 0>{3}`

Multiplication and division accept any dimensions (and combine them); addition and subtraction require identical
dimensions. A length plus an area has no meaning.
:::

## Problems

:::exercise Dimensional analysis checker {hard}
Write a checker for physical unit expressions. Each expression is reduced to its exponents over the seven SI base
units, in this order: `kg m s A K mol cd`.

**Units:** the base units, plus these derived units:

| Unit | Meaning |
| --- | --- |
| `N` | `kg m s^-2` |
| `J` | `N m` |
| `W` | `J / s` |
| `Pa` | `N / m^2` |
| `Hz` | `s^-1` |
| `C` | `A s` |
| `V` | `W / A` |
| `ohm` | `V / A` |

**Grammar** (no spaces inside an expression):

```
expr   := factor { ('*' | '/') factor }        left to right: a/b*c means (a/b)*c
factor := atom [ '^' integer ]                 the integer may be negative: s^-2
atom   := unit | '1' | '(' expr ')'
```

**Input:** commands until the input ends:

- `dim E`: print the canonical form of `E`: the base units with non-zero exponents, in the order above, separated by
  spaces, each as `unit` (exponent 1) or `unit^k`; or `1` if `E` is dimensionless. Example: `J` gives `kg m^2 s^-2`.
- `same E1 E2`: print `yes` if both expressions have the same dimensions, otherwise `no`.

If an expression contains an unknown unit, print `error: unknown unit X` (the first unknown name). If it is
malformed in any other way (unbalanced parentheses, a missing operand, a missing or non-integer exponent, extra
characters), print `error: syntax`. For `same`, report the first expression's error if it has one, else the
second's.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string command;
    while (std::cin >> command) {
    }
}
```

```cpp solution
#include <array>
#include <cctype>
#include <cstddef>
#include <iostream>
#include <map>
#include <optional>
#include <string>

using Dim = std::array<int, 7>;   // kg m s A K mol cd
const std::array<const char*, 7> kBase{"kg", "m", "s", "A", "K", "mol", "cd"};

Dim operator+(Dim a, const Dim& b) {
    for (std::size_t i = 0; i < 7; ++i) a[i] += b[i];
    return a;
}
Dim operator-(Dim a, const Dim& b) {
    for (std::size_t i = 0; i < 7; ++i) a[i] -= b[i];
    return a;
}
Dim operator*(Dim a, int k) {
    for (auto& e : a) e *= k;
    return a;
}

const std::map<std::string, Dim>& units() {
    static const std::map<std::string, Dim> table = [] {
        std::map<std::string, Dim> t;
        for (std::size_t i = 0; i < 7; ++i) {
            Dim d{};
            d[i] = 1;
            t[kBase[i]] = d;
        }
        t["N"] = Dim{1, 1, -2, 0, 0, 0, 0};
        t["J"] = t["N"] + t["m"];
        t["W"] = t["J"] - t["s"];
        t["Pa"] = t["N"] - t["m"] * 2;
        t["Hz"] = t["s"] * -1;
        t["C"] = t["A"] + t["s"];
        t["V"] = t["W"] - t["A"];
        t["ohm"] = t["V"] - t["A"];
        return t;
    }();
    return table;
}

class Parser {
public:
    explicit Parser(const std::string& text) : s_(text) {}

    // Returns the dimension, or sets error() and returns nullopt.
    std::optional<Dim> parse() {
        auto d = expr();
        if (d && pos_ != s_.size()) fail("error: syntax");
        if (!error_.empty()) return std::nullopt;
        return d;
    }
    const std::string& error() const { return error_; }

private:
    std::optional<Dim> expr() {
        auto left = factor();
        while (left && pos_ < s_.size() && (s_[pos_] == '*' || s_[pos_] == '/')) {
            const char op = s_[pos_++];
            auto right = factor();
            if (!right) return std::nullopt;
            left = op == '*' ? *left + *right : *left - *right;
        }
        return left;
    }
    std::optional<Dim> factor() {
        auto base = atom();
        if (!base) return std::nullopt;
        if (pos_ < s_.size() && s_[pos_] == '^') {
            ++pos_;
            bool negative = false;
            if (pos_ < s_.size() && s_[pos_] == '-') {
                negative = true;
                ++pos_;
            }
            if (pos_ >= s_.size() || !std::isdigit(static_cast<unsigned char>(s_[pos_]))) return fail("error: syntax");
            int k = 0;
            while (pos_ < s_.size() && std::isdigit(static_cast<unsigned char>(s_[pos_]))) k = k * 10 + (s_[pos_++] - '0');
            base = *base * (negative ? -k : k);
        }
        return base;
    }
    std::optional<Dim> atom() {
        if (pos_ >= s_.size()) return fail("error: syntax");
        if (s_[pos_] == '(') {
            ++pos_;
            auto inner = expr();
            if (!inner) return std::nullopt;
            if (pos_ >= s_.size() || s_[pos_] != ')') return fail("error: syntax");
            ++pos_;
            return inner;
        }
        if (s_[pos_] == '1') {
            ++pos_;
            return Dim{};
        }
        std::string name;
        while (pos_ < s_.size() && std::isalpha(static_cast<unsigned char>(s_[pos_]))) name += s_[pos_++];
        if (name.empty()) return fail("error: syntax");
        const auto it = units().find(name);
        if (it == units().end()) return fail("error: unknown unit " + name);
        return it->second;
    }
    std::optional<Dim> fail(const std::string& message) {
        if (error_.empty()) error_ = message;
        return std::nullopt;
    }

    std::string s_;
    std::size_t pos_ = 0;
    std::string error_;
};

std::string canonical(const Dim& d) {
    std::string out;
    for (std::size_t i = 0; i < 7; ++i) {
        if (d[i] == 0) continue;
        if (!out.empty()) out += ' ';
        out += kBase[i];
        if (d[i] != 1) out += '^' + std::to_string(d[i]);
    }
    return out.empty() ? "1" : out;
}

int main() {
    std::string command;
    while (std::cin >> command) {
        if (command == "dim") {
            std::string e;
            std::cin >> e;
            Parser p(e);
            const auto d = p.parse();
            std::cout << (d ? canonical(*d) : p.error()) << '\n';
        } else {
            std::string e1, e2;
            std::cin >> e1 >> e2;
            Parser p1(e1), p2(e2);
            const auto d1 = p1.parse();
            const auto d2 = p2.parse();
            if (!d1) std::cout << p1.error() << '\n';
            else if (!d2) std::cout << p2.error() << '\n';
            else std::cout << (*d1 == *d2 ? "yes" : "no") << '\n';
        }
    }
}
```

```hint
Represent a dimension as `std::array<int, 7>` of exponents: multiplying units adds the arrays, dividing subtracts
them, and `^k` multiplies by `k`. `std::array` already has `==`.
```

```hint
A recursive-descent parser has one function per grammar rule (`expr`, `factor`, `atom`) and a position in the
string. Unit names are runs of letters; check for `(`, `1` and the operators by looking at the current character.
```

```hint
Keep only the **first** error: once something failed, every caller just passes the failure up.
```

```stdin
dim J
dim N*m/s
dim (m/s)^2
dim 1/s
same J N*m
same Pa J/m^3
same W V*A
```

```expected
kg m^2 s^-2
kg m^2 s^-3
m^2 s^-2
s^-1
yes
yes
yes
```

```stdin
dim m/s*s
dim kg*m^2/s^2/J
same ohm V/A
same Hz s
dim C/s
```

```expected
m
1
yes
no
A
```

```stdin
dim furlong/s
dim (m/s
dim m^
dim m^x
dim *m
same m^2 lightyear
same (kg)) m
```

```expected hidden
error: unknown unit furlong
error: syntax
error: syntax
error: syntax
error: syntax
error: unknown unit lightyear
error: syntax
```

```stdin
dim mol*K^-1*cd^3
dim 1
dim ((m))^-3
same V*C J
same Pa*m^2 kg
dim W^0
```

```expected hidden
K^-1 mol cd^3
1
m^-3
yes
no
1
```
:::

:::exercise Overflow-safe vector norm {hard}
The Euclidean norm `sqrt(x1^2 + ... + xn^2)` is one of the most common computations in numerical code, and the
naive formula overflows or underflows long before the result does. Implement three versions:

1. `naive`: `sqrt` of the plain sum of squares;
2. `scaled` (two passes): `s = max |xi|`; if `s == 0` the norm is 0; otherwise `s * sqrt(sum of (xi / s)^2)`;
3. `onepass` (the classic LAPACK `dnrm2` update, one pass): start with `scale = 0`, `ssq = 1`; for each `xi != 0`
   with `a = |xi|`: if `scale < a`, set `ssq = 1 + ssq * (scale / a)^2` and `scale = a`; otherwise
   `ssq += (a / scale)^2`. The norm is `scale * sqrt(ssq)`.

Special values: for `scaled` and `onepass`, if any element is NaN the result is NaN; otherwise if any element is
infinite the result is infinity (check before running the algorithm). `naive` just computes.

**Input:** `n` (possibly 0), then `n` tokens converted with `std::strtod`.
**Output:** three lines `naive X`, `scaled X`, `onepass X` with `X` formatted `{:.10e}`, or `inf` / `nan`.

```cpp starter
#include <cmath>
#include <cstdlib>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<double> x(n);
    for (auto& v : x) {
        std::string token;
        std::cin >> token;
        v = std::strtod(token.c_str(), nullptr);
    }
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <format>
#include <iostream>
#include <limits>
#include <optional>
#include <string>
#include <vector>

std::string show(double v) {
    if (std::isnan(v)) return "nan";
    if (std::isinf(v)) return v > 0 ? "inf" : "-inf";
    return std::format("{:.10e}", v);
}

// NaN if any NaN, else inf if any inf, else nothing
std::optional<double> special(const std::vector<double>& x) {
    if (std::any_of(x.begin(), x.end(), [](double v) { return std::isnan(v); }))
        return std::numeric_limits<double>::quiet_NaN();
    if (std::any_of(x.begin(), x.end(), [](double v) { return std::isinf(v); }))
        return std::numeric_limits<double>::infinity();
    return std::nullopt;
}

double naive(const std::vector<double>& x) {
    double s = 0;
    for (double v : x) s += v * v;
    return std::sqrt(s);
}

double scaled(const std::vector<double>& x) {
    if (auto sp = special(x)) return *sp;
    double s = 0;
    for (double v : x) s = std::max(s, std::abs(v));
    if (s == 0) return 0;
    double sum = 0;
    for (double v : x) sum += (v / s) * (v / s);
    return s * std::sqrt(sum);
}

double onepass(const std::vector<double>& x) {
    if (auto sp = special(x)) return *sp;
    double scale = 0, ssq = 1;
    for (double v : x) {
        if (v == 0) continue;
        const double a = std::abs(v);
        if (scale < a) {
            ssq = 1 + ssq * (scale / a) * (scale / a);
            scale = a;
        } else {
            ssq += (a / scale) * (a / scale);
        }
    }
    return scale * std::sqrt(ssq);
}

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<double> x(n);
    for (auto& v : x) {
        std::string token;
        std::cin >> token;
        v = std::strtod(token.c_str(), nullptr);
    }
    std::cout << "naive " << show(naive(x)) << "\nscaled " << show(scaled(x)) << "\nonepass " << show(onepass(x)) << '\n';
}
```

```hint
In the two-pass version, dividing by the largest magnitude makes every term at most 1, so the sum can't overflow,
and the large terms can't underflow either.
```

```hint
In the one-pass version, `scale` is the largest magnitude seen so far and `scale^2 * ssq` is the sum of squares so
far. When a new maximum arrives, rescale the old sum: `ssq * (old_scale / a)^2`, plus 1 for the new element. With
`scale = 0` initially, the first element gives `ssq = 1 + 1 * 0 = 1`.
```

```stdin
2
3 4
```

```expected
naive 5.0000000000e+00
scaled 5.0000000000e+00
onepass 5.0000000000e+00
```

```stdin
3
3e200 4e200 12e200
```

```expected
naive inf
scaled 1.3000000000e+201
onepass 1.3000000000e+201
```

```stdin
4
1e-200 -1e-200 1e-200 -1e-200
```

```expected hidden
naive 0.0000000000e+00
scaled 2.0000000000e-200
onepass 2.0000000000e-200
```

```stdin
0
```

```expected hidden
naive 0.0000000000e+00
scaled 0.0000000000e+00
onepass 0.0000000000e+00
```

```stdin
3
1 inf nan
```

```expected hidden
naive nan
scaled nan
onepass nan
```

```stdin
3
-inf 1 2
```

```expected hidden
naive inf
scaled inf
onepass inf
```

```stdin
5
0 1e300 0 -1 1e-300
```

```expected hidden
naive inf
scaled 1.0000000000e+300
onepass 1.0000000000e+300
```
:::

:::exercise All complex roots with Durand-Kerner {hard}
The **Durand-Kerner** (Weierstrass) method finds all roots of a polynomial at once, as complex numbers. For a monic
polynomial `p` of degree `n` with approximations `z_0 .. z_{n-1}`, it repeatedly updates

```
z_k  <-  z_k - p(z_k) / prod over j != k of (z_k - z_j)
```

**Input:** the degree `n` (`1 <= n <= 8`), then the real coefficients `c0 c1 ... cn` with `cn != 0`.

**Algorithm:**

- divide all coefficients by `cn` (make the polynomial monic);
- start with `z_k = (0.4 + 0.9i)^k` for `k = 0 .. n-1` (a standard choice: not real, not on a circle of symmetry);
- in each sweep update `z_0, z_1, ...` **in place** (later updates in the same sweep use the new values); stop after
  a sweep in which every update had `|change| <= 1e-14 * max(1, |z_k|)`, or after 2000 sweeps.

**Output:** the `n` roots, one per line as `re im`, each formatted `{:.6f}`, after replacing any part with absolute
value below `5e-7` by `0`. Sort the roots by `std::llround(re * 1e6)`, then by `im` (ascending).

The tests have well-separated simple roots, for which the method converges quickly.

```cpp starter
#include <complex>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<double> c(n + 1);
    for (auto& v : c) std::cin >> v;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <complex>
#include <cstddef>
#include <format>
#include <iostream>
#include <vector>

using cd = std::complex<double>;

cd evaluate(const std::vector<double>& c, cd z) {
    cd r = 0;
    for (auto it = c.rbegin(); it != c.rend(); ++it) r = r * z + *it;
    return r;
}

double snap(double v) { return std::abs(v) < 5e-7 ? 0.0 : v; }

int main() {
    int n;
    std::cin >> n;
    std::vector<double> c(static_cast<std::size_t>(n) + 1);
    for (auto& v : c) std::cin >> v;
    const double lead = c.back();
    for (auto& v : c) v /= lead;

    std::vector<cd> z(static_cast<std::size_t>(n));
    const cd seed{0.4, 0.9};
    cd power = 1;
    for (auto& zk : z) {
        zk = power;
        power *= seed;
    }

    for (int sweep = 0; sweep < 2000; ++sweep) {
        bool converged = true;
        for (std::size_t k = 0; k < z.size(); ++k) {
            cd denominator = 1;
            for (std::size_t j = 0; j < z.size(); ++j)
                if (j != k) denominator *= z[k] - z[j];
            const cd change = evaluate(c, z[k]) / denominator;
            z[k] -= change;
            if (std::abs(change) > 1e-14 * std::max(1.0, std::abs(z[k]))) converged = false;
        }
        if (converged) break;
    }

    std::sort(z.begin(), z.end(), [](cd a, cd b) {
        const long long ra = std::llround(a.real() * 1e6), rb = std::llround(b.real() * 1e6);
        if (ra != rb) return ra < rb;
        return a.imag() < b.imag();
    });
    for (cd r : z) std::cout << std::format("{:.6f} {:.6f}\n", snap(r.real()), snap(r.imag()));
}
```

```hint
Evaluate `p(z)` with Horner's rule in complex arithmetic. Keep the real coefficients as `double`: `r * z + c_i`
mixes `std::complex<double>` and `double` fine.
```

```hint
Sorting by the rounded real part makes the order stable: the two members of a conjugate pair have real parts that
agree to many digits but not necessarily to the last bit.
```

```stdin
2
1 0 1
```

```expected
0.000000 -1.000000
0.000000 1.000000
```

```stdin
3
-6 11 -6 1
```

```expected
1.000000 0.000000
2.000000 0.000000
3.000000 0.000000
```

```stdin
1
3 2
```

```expected hidden
-1.500000 0.000000
```

```stdin
4
-1 0 0 0 1
```

```expected hidden
-1.000000 0.000000
0.000000 -1.000000
0.000000 1.000000
1.000000 0.000000
```

```stdin
5
-120 274 -225 85 -15 1
```

```expected hidden
1.000000 0.000000
2.000000 0.000000
3.000000 0.000000
4.000000 0.000000
5.000000 0.000000
```

```stdin
3
10 -2 0 2
```

```expected hidden
-1.904161 0.000000
0.952080 -1.311248
0.952080 1.311248
```

```checks
must std::complex|complex<double> :: Iterate in complex arithmetic.
```
:::

:::exercise RPN calculator with numeric diagnostics {hard}
Write a reverse Polish notation calculator that never prints a silent NaN or infinity: every numeric failure is
reported, with the position of the token that caused it.

**Input:** one expression per line (until the input ends): whitespace-separated tokens. A token that
`std::strtod` converts completely (`end` pointer at the end of the token) and whose value is finite is a number.
Otherwise it must be one of:

| Token | Pops | Pushes |
| --- | --- | --- |
| `+ - * /` | `b`, then `a` | `a op b` |
| `pow` | `b`, then `a` | `a^b` (`std::pow`) |
| `neg`, `sqrt`, `log`, `exp` | `a` | `-a`, `sqrt(a)`, `ln(a)`, `e^a` |

**Diagnostics** (tokens numbered from 1; stop at the first error on the line):

| Situation | Output |
| --- | --- |
| an unknown token (including `inf`, `nan`) | `error: unknown token X at position K` |
| not enough operands | `error: stack underflow at position K` |
| `/` with `b == 0`, or `pow` with `a == 0` and `b < 0` | `error: division by zero at position K` |
| `sqrt` of a negative number, `log` of a number `<= 0`, `pow` with `a < 0` and non-integer `b` | `error: domain error in NAME at position K` |
| any other operation whose result is not finite | `error: overflow at position K` |
| a blank line | `error: empty expression` |
| more than one value left at the end | `error: N values left` |

Otherwise print the single value left on the stack with `std::format("{:.10g}", v + 0.0)`.

The tests only overflow through `exp` and `pow`.

```cpp starter
#include <cmath>
#include <cstdlib>
#include <format>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <cmath>
#include <cstdlib>
#include <format>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

std::optional<double> parse_number(const std::string& token) {
    char* end = nullptr;
    const double v = std::strtod(token.c_str(), &end);
    if (end != token.c_str() + token.size() || !std::isfinite(v)) return std::nullopt;
    return v;
}

std::string evaluate(const std::string& line) {
    std::istringstream in(line);
    std::vector<double> stack;
    std::string token;
    int position = 0;
    while (in >> token) {
        ++position;
        const std::string at = " at position " + std::to_string(position);
        if (const auto v = parse_number(token)) {
            stack.push_back(*v);
            continue;
        }
        const bool binary = token == "+" || token == "-" || token == "*" || token == "/" || token == "pow";
        const bool unary = token == "neg" || token == "sqrt" || token == "log" || token == "exp";
        if (!binary && !unary) return "error: unknown token " + token + at;
        if (stack.size() < (binary ? 2u : 1u)) return "error: stack underflow" + at;

        double result = 0;
        if (binary) {
            const double b = stack.back();
            stack.pop_back();
            const double a = stack.back();
            stack.pop_back();
            if (token == "+") result = a + b;
            else if (token == "-") result = a - b;
            else if (token == "*") result = a * b;
            else if (token == "/") {
                if (b == 0) return "error: division by zero" + at;
                result = a / b;
            } else {
                if (a == 0 && b < 0) return "error: division by zero" + at;
                if (a < 0 && std::trunc(b) != b) return "error: domain error in pow" + at;
                result = std::pow(a, b);
            }
        } else {
            const double a = stack.back();
            stack.pop_back();
            if (token == "neg") result = -a;
            else if (token == "sqrt") {
                if (a < 0) return "error: domain error in sqrt" + at;
                result = std::sqrt(a);
            } else if (token == "log") {
                if (a <= 0) return "error: domain error in log" + at;
                result = std::log(a);
            } else {
                result = std::exp(a);
            }
        }
        if (!std::isfinite(result)) return "error: overflow" + at;
        stack.push_back(result);
    }
    if (stack.empty()) return "error: empty expression";
    if (stack.size() > 1) return "error: " + std::to_string(stack.size()) + " values left";
    return std::format("{:.10g}", stack.back() + 0.0);
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << evaluate(line) << '\n';
}
```

```hint
Check the operands **before** calling the function: the conditions in the table are cheap comparisons, and they
let you name the problem precisely. Only "overflow" needs a check of the result (`std::isfinite`).
```

```hint
`std::strtod(token.c_str(), &end)` sets `end` to the first character it didn't use; the token is a number only if
`end` points at the terminating `'\0'`. So `"3x"` and `"+"` are not numbers.
```

```stdin
3 4 + 2 *
2 sqrt
1 0 /
-4 sqrt
1 2 3 +
```

```expected
14
1.414213562
error: division by zero at position 3
error: domain error in sqrt at position 2
error: 2 values left
```

```stdin
2 10 pow
1000 exp
0 log
-8 0.5 pow
-8 3 pow
+
```

```expected
1024
error: overflow at position 2
error: domain error in log at position 2
error: domain error in pow at position 3
-512
error: stack underflow at position 1
```

```stdin

5 neg 3 -
0 -1 pow
2 foo +
1 nan +
1e3 log 10 log /
0.5 neg exp 3 *
```

```expected hidden
error: empty expression
-8
error: division by zero at position 3
error: unknown token foo at position 2
error: unknown token nan at position 2
3
1.819591979
```

```stdin
10 400 pow
2 3x *
4 2 / 2 -
1 1 1 1
```

```expected hidden
error: overflow at position 3
error: unknown token 3x at position 2
0
error: 4 values left
```
:::

:::exercise Tolerance-based test runner {hard}
Write the comparison engine of a numeric test framework. Each test compares an expected and an actual value with
one of three tolerance modes.

**Input:** lines `name expected actual mode tol` until the input ends. Values are converted with `std::strtod`
(so `inf`, `-inf`, `nan`, `-0` work); `mode` is `abs`, `rel` or `ulp`; `tol` is a non-negative number (an integer
for `ulp`).

**Rules,** applied in this order:

1. both values NaN: **pass** (NaN was expected); exactly one NaN: **fail** with error `nan`;
2. `expected == actual` (this includes equal infinities and `-0 == 0`): **pass** with error 0;
3. otherwise, if either value is infinite: **fail** with error `inf`;
4. `abs`: the error is `|actual - expected|`, pass if `<= tol`;
5. `rel`: the error is `|actual - expected| / |expected|` (infinite if `expected == 0`), pass if `<= tol`;
6. `ulp`: the error is the number of doubles between the two values, counting `-0` and `+0` as one (use the
   ordered-key trick from the ULP calculator challenge), pass if `<= tol`.

**Output:** per test, `PASS name (error E)` or `FAIL name (error E)`. `E` is formatted `{:.3e}` for `abs` and `rel`, as
an integer followed by ` ulp` for `ulp`, and as `0`, `nan` or `inf` in the special cases of rules 1 to 3 (a rule-1
pass prints `0`). Finally print `P passed, F failed`.

```cpp starter
#include <cmath>
#include <cstdlib>
#include <format>
#include <iostream>
#include <string>

int main() {
    std::string name, expected, actual, mode, tol;
    while (std::cin >> name >> expected >> actual >> mode >> tol) {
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
#include <limits>
#include <string>
#include <utility>

double to_double(const std::string& s) { return std::strtod(s.c_str(), nullptr); }

std::int64_t key(double x) {
    const auto bits = std::bit_cast<std::uint64_t>(x);
    const auto magnitude = static_cast<std::int64_t>(bits & 0x7FFFFFFFFFFFFFFFull);
    return (bits >> 63) ? -magnitude : magnitude;
}

std::uint64_t ulp_distance(double a, double b) {
    std::int64_t ka = key(a), kb = key(b);
    if (ka < kb) std::swap(ka, kb);
    return static_cast<std::uint64_t>(ka) - static_cast<std::uint64_t>(kb);
}

// returns {passed, error text}
std::pair<bool, std::string> compare(double expected, double actual, const std::string& mode, const std::string& tol_text) {
    const bool ne = std::isnan(expected), na = std::isnan(actual);
    if (ne && na) return {true, "0"};
    if (ne || na) return {false, "nan"};
    if (expected == actual) return {true, "0"};
    if (std::isinf(expected) || std::isinf(actual)) return {false, "inf"};
    if (mode == "ulp") {
        const std::uint64_t d = ulp_distance(expected, actual);
        return {d <= std::stoull(tol_text), std::to_string(d) + " ulp"};
    }
    const double tol = to_double(tol_text);
    const double diff = std::abs(actual - expected);
    const double err = mode == "abs" ? diff
                       : expected == 0 ? std::numeric_limits<double>::infinity()
                                       : diff / std::abs(expected);
    const std::string text = std::isinf(err) ? "inf" : std::format("{:.3e}", err);
    return {err <= tol, text};
}

int main() {
    std::string name, expected, actual, mode, tol;
    int passed = 0, failed = 0;
    while (std::cin >> name >> expected >> actual >> mode >> tol) {
        const auto [ok, error] = compare(to_double(expected), to_double(actual), mode, tol);
        (ok ? passed : failed)++;
        std::cout << (ok ? "PASS " : "FAIL ") << name << " (error " << error << ")\n";
    }
    std::cout << passed << " passed, " << failed << " failed\n";
}
```

```hint
Handle the special cases (rules 1 to 3) before any arithmetic: `inf - inf` is NaN, and a NaN error would make every
`<= tol` test false in a confusing way.
```

```hint
For `ulp`, read the tolerance as an integer (`std::stoull`), and compute the distance in `std::uint64_t`, since the
distance between huge values of opposite signs doesn't fit in a signed 64-bit integer.
```

```stdin
tenths 0.3 0.30000000000000004 abs 1e-15
tenths_ulp 0.3 0.30000000000000004 ulp 1
tenths_rel 0.3 0.30000000000000004 rel 1e-17
zero 0 1e-20 rel 1e-6
zero_abs 0 1e-20 abs 1e-12
```

```expected
PASS tenths (error 5.551e-17)
PASS tenths_ulp (error 1 ulp)
FAIL tenths_rel (error 1.850e-16)
FAIL zero (error inf)
PASS zero_abs (error 1.000e-20)
3 passed, 2 failed
```

```stdin
nan_ok nan nan abs 0
nan_bad 1 nan abs 1e300
inf_ok inf inf rel 0
inf_bad inf 1e308 rel 1
signed_zero -0 0 ulp 0
```

```expected
PASS nan_ok (error 0)
FAIL nan_bad (error nan)
PASS inf_ok (error 0)
FAIL inf_bad (error inf)
PASS signed_zero (error 0)
3 passed, 2 failed
```

```stdin
cross 1e-320 -1e-320 ulp 4000
cross_tight 1e-320 -1e-320 ulp 4048
big -1.7976931348623157e308 1.7976931348623157e308 ulp 0
rel_neg -2 -2.000001 rel 1e-6
abs_exact 1.5 1.25 abs 0.25
```

```expected hidden
FAIL cross (error 4048 ulp)
PASS cross_tight (error 4048 ulp)
FAIL big (error 18437736874454810622 ulp)
PASS rel_neg (error 5.000e-07)
PASS abs_exact (error 2.500e-01)
3 passed, 2 failed
```

```stdin
opposite_inf -inf inf abs 1e308
```

```expected hidden
FAIL opposite_inf (error inf)
0 passed, 1 failed
```
:::
