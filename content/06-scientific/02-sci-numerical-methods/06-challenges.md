---
title: "Numerical Methods: Challenges"
summary: Hard numerical-methods problems - a safeguarded Newton-bisection root finder, adaptive Simpson quadrature with an evaluation budget, Romberg integration, a natural cubic spline evaluator, and finding every real root of a polynomial.
---

These problems are the real versions of the lesson exercises: each one is a routine you would find in a
numerical library, with the robustness and bookkeeping that make it trustworthy. The specifications fix
the algorithm precisely where the output depends on it (iteration and evaluation counts); read them
carefully, because an "equivalent" variation will give different counts.

The test functions only use `+ - * /` and `sqrt`, which are correctly rounded, so every number below is
reproducible to the last digit.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
double x = 1;
for (int i = 0; i < 3; ++i) x = x - (x * x - 4) / (2 * x);
std::cout << x << '\n';
```

- [ ] `2`
- [x] `2.00061`
- [ ] `2.05`
- [ ] `2.5`

Newton's method for `sqrt(4)` from `x0 = 1`: `2.5`, then `2.05`, then `2.0006097...`. The default stream
precision is 6 significant digits, so it prints `2.00061`. One more step would give an error of about `1e-7`.
:::

:::quiz
What does this print?

```cpp
auto f = [](double x) { return x * x * x; };
double a = 0, b = 2, m = 1;
std::cout << (b - a) / 6 * (f(a) + 4 * f(m) + f(b)) << ' ' << (b - a) / 2 * (f(a) + f(b)) << '\n';
```

- [ ] `4.00001 8`
- [x] `4 8`
- [ ] `4 4`
- [ ] `3.99999 8`

Simpson's rule is exact for cubics: `(2/6)(0 + 4 + 8) = 4`, the exact value of the integral of `x^3` from 0 to 2,
and every operation here is exact in binary. The trapezoid rule gives `(2/2)(0 + 8) = 8`.
:::

## Problems

:::exercise Safeguarded root finder {hard}
Newton's method is fast but can fail; bisection is slow but can't. Combine them into a root finder that keeps
a bracket and takes a Newton step only when it stays inside it (this is the idea behind Numerical Recipes'
`rtsafe`).

**Input:** a polynomial (degree `d >= 1`, then the coefficients `c0 ... cd`), then a bracket `a b` (`a < b`).

**Algorithm.** Evaluate `p` and `p'` together with Horner's rule.

1. If `p(a) == 0` the root is `a`; else if `p(b) == 0` it is `b` (0 iterations, 0 steps). If `p(a)` and `p(b)`
   have the same sign, print `no sign change`.
2. Keep two points `lo` and `hi` with `p(lo) < 0 < p(hi)` (`lo` may be on either side of `hi`). Start at
   `x = a + (b - a) / 2`.
3. For iteration `k = 1, 2, ..., 200`:
   - evaluate `p(x)` and `p'(x)`; if `p(x) == 0`, stop: `x` is the root;
   - if `p(x) < 0` set `lo = x`, otherwise set `hi = x`;
   - if `p'(x) != 0` and the Newton point `x - p(x)/p'(x)` lies **strictly** between `lo` and `hi`, the next
     point is the Newton point (a *Newton step*); otherwise it is `lo + (hi - lo) / 2` (a *bisection step*);
   - move to the next point; if the step's length is at most `1e-12 * max(1, |new x|)`, stop.

**Output:** `root R after K iterations (newton A, bisection B)` where `R` is formatted `{:.10f}`, `K` is the
number of the iteration that stopped, and `A + B` is the number of steps taken. Or `no sign change`. (If 200
iterations ever pass, print `no convergence`; the tests don't.)

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int d;
    std::cin >> d;
    std::vector<double> c(d + 1);
    for (auto& v : c) std::cin >> v;
    double a, b;
    std::cin >> a >> b;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <utility>
#include <vector>

// returns {p(x), p'(x)}
std::pair<double, double> eval(const std::vector<double>& c, double x) {
    double p = 0, dp = 0;
    for (auto it = c.rbegin(); it != c.rend(); ++it) {
        dp = dp * x + p;
        p = p * x + *it;
    }
    return {p, dp};
}

int main() {
    int d;
    std::cin >> d;
    std::vector<double> c(d + 1);
    for (auto& v : c) std::cin >> v;
    double a, b;
    std::cin >> a >> b;

    const double fa = eval(c, a).first, fb = eval(c, b).first;
    if (fa == 0 || fb == 0) {
        std::cout << std::format("root {:.10f} after 0 iterations (newton 0, bisection 0)\n", fa == 0 ? a : b);
        return 0;
    }
    if ((fa < 0) == (fb < 0)) {
        std::cout << "no sign change\n";
        return 0;
    }
    double lo = fa < 0 ? a : b, hi = fa < 0 ? b : a;
    double x = a + (b - a) / 2;
    int newton = 0, bisection = 0;
    for (int k = 1; k <= 200; ++k) {
        const auto [f, df] = eval(c, x);
        if (f == 0) {
            std::cout << std::format("root {:.10f} after {} iterations (newton {}, bisection {})\n", x, k, newton,
                                     bisection);
            return 0;
        }
        if (f < 0) lo = x;
        else hi = x;
        double next = 0;
        bool use_newton = false;
        if (df != 0) {
            next = x - f / df;
            use_newton = next > std::min(lo, hi) && next < std::max(lo, hi);
        }
        if (use_newton) {
            ++newton;
        } else {
            next = lo + (hi - lo) / 2;
            ++bisection;
        }
        const double step = std::abs(next - x);
        x = next;
        if (step <= 1e-12 * std::max(1.0, std::abs(x))) {
            std::cout << std::format("root {:.10f} after {} iterations (newton {}, bisection {})\n", x, k, newton,
                                     bisection);
            return 0;
        }
    }
    std::cout << "no convergence\n";
}
```

```hint
Orient the bracket once at the start: `lo` is whichever of `a`, `b` has the negative value. Then the update
is simply `if (p(x) < 0) lo = x; else hi = x;`, whatever the order of `lo` and `hi` on the real line.
```

```hint
"Strictly between" means `min(lo, hi) < newton_point < max(lo, hi)`. Compute it **after** updating the
bracket with the current point.
```

```stdin
3
-5 -2 0 1
2 3
```

```expected
root 2.0945514815 after 7 iterations (newton 5, bisection 2)
```

```stdin
3
0 -3 0 1
0.95 1.8
```

```expected
root 1.7320508076 after 6 iterations (newton 5, bisection 1)
```

```stdin
2
1 0 1
-1 1
```

```expected hidden
no sign change
```

```stdin
9
-1 0 0 0 0 0 0 0 0 1
-1 10
```

```expected hidden
root 1.0000000000 after 18 iterations (newton 18, bisection 0)
```

```stdin
1
-3 4
0 1
```

```expected hidden
root 0.7500000000 after 2 iterations (newton 1, bisection 0)
```

```stdin
3
6 -11 6 -1
0 1
```

```expected hidden
root 1.0000000000 after 0 iterations (newton 0, bisection 0)
```

```stdin
5
1 1 1 1 1 1
-3 0
```

```expected hidden
root -1.0000000000 after 7 iterations (newton 7, bisection 0)
```
:::

:::exercise Adaptive Simpson quadrature {hard}
Implement recursive adaptive Simpson quadrature and count how many times it evaluates the integrand.

**Input:** lines `name a b tol` until the input ends, where `name` selects the integrand:

| `name` | `f(x)` |
| --- | --- |
| `pi` | `4 / (1 + x*x)` |
| `runge` | `1 / (1 + 25*x*x)` |
| `sqrt` | `std::sqrt(x)` |
| `abs` | `std::abs(x - 0.3)` |

**Algorithm** (follow it exactly, the evaluation count depends on it):

```
whole(a, b, fa, fm, fb) = (b - a) / 6 * (fa + 4 fm + fb)

adapt(a, b, fa, fm, fb, whole, tol, depth):
    m = (a + b) / 2,  lm = (a + m) / 2,  rm = (m + b) / 2
    evaluate f(lm) and f(rm)                                   (2 evaluations)
    left  = (m - a) / 6 * (fa + 4 f(lm) + fm)
    right = (b - m) / 6 * (fm + 4 f(rm) + fb)
    delta = left + right - whole
    if depth <= 0 or |delta| <= 15 tol:  return left + right + delta / 15
    return adapt(a, m, fa, f(lm), fm, left, tol / 2, depth - 1)
         + adapt(m, b, fm, f(rm), fb, right, tol / 2, depth - 1)
```

The top level evaluates `f(a)`, `f(b)` and `f((a + b) / 2)` (3 evaluations), computes `whole`, and calls
`adapt` with depth 50.

**Output:** `integral I with N evaluations` with `I` formatted `{:.10f}`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>

int main() {
    std::string name;
    double a, b, tol;
    while (std::cin >> name >> a >> b >> tol) {
    }
}
```

```cpp solution
#include <cmath>
#include <format>
#include <functional>
#include <iostream>
#include <string>

class AdaptiveSimpson {
public:
    explicit AdaptiveSimpson(std::function<double(double)> f) : f_(std::move(f)) {}

    double integrate(double a, double b, double tol) {
        evaluations_ = 0;
        const double fa = eval(a), fb = eval(b), fm = eval((a + b) / 2);
        const double whole = (b - a) / 6 * (fa + 4 * fm + fb);
        return adapt(a, b, fa, fm, fb, whole, tol, 50);
    }
    long evaluations() const { return evaluations_; }

private:
    double eval(double x) {
        ++evaluations_;
        return f_(x);
    }
    double adapt(double a, double b, double fa, double fm, double fb, double whole, double tol, int depth) {
        const double m = (a + b) / 2, lm = (a + m) / 2, rm = (m + b) / 2;
        const double flm = eval(lm), frm = eval(rm);
        const double left = (m - a) / 6 * (fa + 4 * flm + fm);
        const double right = (b - m) / 6 * (fm + 4 * frm + fb);
        const double delta = left + right - whole;
        if (depth <= 0 || std::abs(delta) <= 15 * tol) return left + right + delta / 15;
        return adapt(a, m, fa, flm, fm, left, tol / 2, depth - 1) + adapt(m, b, fm, frm, fb, right, tol / 2, depth - 1);
    }

    std::function<double(double)> f_;
    long evaluations_ = 0;
};

std::function<double(double)> integrand(const std::string& name) {
    if (name == "pi") return [](double x) { return 4 / (1 + x * x); };
    if (name == "runge") return [](double x) { return 1 / (1 + 25 * x * x); };
    if (name == "sqrt") return [](double x) { return std::sqrt(x); };
    return [](double x) { return std::abs(x - 0.3); };
}

int main() {
    std::string name;
    double a, b, tol;
    while (std::cin >> name >> a >> b >> tol) {
        AdaptiveSimpson q(integrand(name));
        const double value = q.integrate(a, b, tol);
        std::cout << std::format("integral {:.10f} with {} evaluations\n", value, q.evaluations());
    }
}
```

```hint
Pass the already-computed values `fa`, `fm`, `fb` and the parent's Simpson estimate down the recursion, so
that each call evaluates `f` only at the two new quarter points.
```

```hint
Count evaluations in one place: a small wrapper (or a class with a member counter) that increments the count
and calls `f`.
```

```stdin
pi 0 1 1e-10
sqrt 0 1 1e-8
```

```expected
integral 3.1415926536 with 285 evaluations
integral 0.6666666666 with 317 evaluations
```

```stdin
runge -1 1 1e-9
abs 0 1 1e-6
```

```expected
integral 0.5493603068 with 625 evaluations
integral 0.2899999995 with 53 evaluations
```

```stdin
pi 0 1 1
sqrt 2 2 1e-6
```

```expected hidden
integral 3.1421176471 with 5 evaluations
integral 0.0000000000 with 5 evaluations
```

```stdin
runge -5 5 1e-12
sqrt 0 100 1e-10
abs -1 1 1e-12
```

```expected hidden
integral 0.6123270559 with 7873 evaluations
integral 666.6666666667 with 5465 evaluations
integral 1.0900000000 with 141 evaluations
```

```checks
must 15 :: Compare the difference with 15 times the tolerance.
```
:::

:::exercise Romberg integration {hard}
Romberg integration applies Richardson extrapolation repeatedly to the trapezoid rule. Row `i` of the
Romberg table starts with the trapezoid rule on `2^i` panels and extrapolates it:

```
R[0][0] = (b - a) / 2 * (f(a) + f(b))
R[i][0] = R[i-1][0] / 2 + h_i * (f(a + h_i) + f(a + 3 h_i) + ... + f(b - h_i)),   h_i = (b - a) / 2^i
R[i][j] = R[i][j-1] + (R[i][j-1] - R[i-1][j-1]) / (4^j - 1),                        j = 1 .. i
```

(the new trapezoid value only evaluates `f` at the `2^(i-1)` new midpoints). Column 1 is Simpson's rule, column
2 is Boole's rule, and the diagonal `R[i][i]` has error `O(h^(2i+2))` for smooth integrands.

**Input:** lines `name a b tol` (same integrands as in the adaptive Simpson problem: `pi`, `runge`, `sqrt`,
`abs`).

**Algorithm:** compute rows `i = 1, 2, ...`; stop after row `i` when `|R[i][i] - R[i-1][i-1]| <= tol`, or
after row 20 if that never happens. Compute `h_i` as `(b - a) / 2^i` with `2^i` an exact power of two
(`std::ldexp(1.0, i)` or a doubling variable), the midpoints as `a + (2k - 1) * h_i`, and `4^j - 1` as
an exact double.

**Output:** one line per input line: `R[i][i]` for every row computed (`i = 0, 1, ...`), each formatted
`{:.10f}` and separated by spaces, then ` | ` followed by `converged` or `not converged`, then the total number
of evaluations of `f`. For example: `3.0000000000 3.1333333333 ... | converged 17`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string name;
    double a, b, tol;
    while (std::cin >> name >> a >> b >> tol) {
    }
}
```

```cpp solution
#include <cmath>
#include <format>
#include <functional>
#include <iostream>
#include <string>
#include <vector>

std::function<double(double)> integrand(const std::string& name) {
    if (name == "pi") return [](double x) { return 4 / (1 + x * x); };
    if (name == "runge") return [](double x) { return 1 / (1 + 25 * x * x); };
    if (name == "sqrt") return [](double x) { return std::sqrt(x); };
    return [](double x) { return std::abs(x - 0.3); };
}

int main() {
    std::string name;
    double a, b, tol;
    while (std::cin >> name >> a >> b >> tol) {
        const auto f = integrand(name);
        long evaluations = 2;
        std::vector<double> prev{(b - a) / 2 * (f(a) + f(b))};
        std::string line = std::format("{:.10f}", prev[0]);
        bool converged = false;
        for (int i = 1; i <= 20 && !converged; ++i) {
            const double h = (b - a) / std::ldexp(1.0, i);
            const long new_points = 1L << (i - 1);
            double sum = 0;
            for (long k = 1; k <= new_points; ++k) sum += f(a + static_cast<double>(2 * k - 1) * h);
            evaluations += new_points;
            std::vector<double> row(i + 1);
            row[0] = prev[0] / 2 + h * sum;
            double four = 1;
            for (int j = 1; j <= i; ++j) {
                four *= 4;
                row[j] = row[j - 1] + (row[j - 1] - prev[j - 1]) / (four - 1);
            }
            line += std::format(" {:.10f}", row[i]);
            converged = std::abs(row[i] - prev[i - 1]) <= tol;
            prev = std::move(row);
        }
        std::cout << line << " | " << (converged ? "converged " : "not converged ") << evaluations << '\n';
    }
}
```

```hint
You only need the previous row to compute the next one. Keep it in a `std::vector<double>` and replace it at
the end of each step.
```

```hint
`R[i][i]` is compared with `R[i-1][i-1]`, the **last** element of the previous row.
```

```stdin
pi 0 1 1e-10
runge -1 1 1e-8
```

```expected
3.0000000000 3.1333333333 3.1421176471 3.1415857838 3.1415926653 3.1415926536 3.1415926536 | converged 65
0.0769230769 1.3589743590 0.4748010610 0.5238032004 0.5487064583 0.5495459859 0.5493580367 0.5493602955 0.5493603069 0.5493603068 | converged 513
```

```stdin
pi 0 1 0.5
```

```expected
3.0000000000 3.1333333333 | converged 3
```

```stdin
sqrt 0 1 1e-12
```

```expected hidden
0.5000000000 0.6380711875 0.6577566033 0.6636075691 0.6655928651 0.6662876990 0.6665327412 0.6666193221 0.6666499283 0.6666607488 0.6666645744 0.6666659269 0.6666664051 0.6666665742 0.6666666340 0.6666666551 0.6666666626 0.6666666652 0.6666666662 0.6666666665 0.6666666666 | not converged 1048577
```

```stdin
abs 0 1 1e-9
pi -2 2 1e-12
```

```expected hidden
0.5000000000 0.3000000000 0.2822222222 0.2923809524 0.2893886641 0.2901535983 0.2899615535 0.2900096146 0.2899975962 0.2900006010 0.2899998498 0.2900000376 0.2899999906 0.2900000023 0.2899999994 0.2900000001 | converged 32769
3.2000000000 11.7333333333 8.3200000000 8.8701343101 8.8580938991 8.8571710696 8.8571897882 8.8571897424 8.8571897424 8.8571897424 | converged 513
```

```checks
must ldexp|<<|\*=\s*2 :: Compute the powers of two exactly.
```
:::

:::exercise Natural cubic spline {hard}
Build a **natural cubic spline** through a set of points and evaluate it and its derivative.

**Input:** `n` (`n >= 2`), then `n` points `x y` with strictly increasing `x`, then query values until the input
ends.

**Construction:** with `h_i = x_{i+1} - x_i`, solve for the second derivatives `M_0 ... M_{n-1}` with
`M_0 = M_{n-1} = 0` and, for each interior point `i = 1 .. n-2`,

```
h_{i-1} M_{i-1} + 2 (h_{i-1} + h_i) M_i + h_i M_{i+1} = 6 ((y_{i+1} - y_i) / h_i - (y_i - y_{i-1}) / h_{i-1})
```

This system is tridiagonal: solve it with the **Thomas algorithm** (forward elimination, then back
substitution), in `O(n)`.

**Evaluation:** a query `q` outside `[x_0, x_{n-1}]` prints `out of range`. Otherwise find the interval `i`
with `x_i <= q <= x_{i+1}` (for `q` equal to an interior node either neighbouring interval gives the same
value; use the one starting at that node, and the last interval for `q = x_{n-1}`), and with `A = x_{i+1} - q`,
`B = q - x_i`:

```
S(q)  = M_i A^3 / (6 h) + M_{i+1} B^3 / (6 h) + (y_i / h - M_i h / 6) A + (y_{i+1} / h - M_{i+1} h / 6) B
S'(q) = -M_i A^2 / (2 h) + M_{i+1} B^2 / (2 h) + (y_{i+1} - y_i) / h - (M_{i+1} - M_i) h / 6
```

**Output:** `S(q) S'(q)` per query, both formatted `{:.6f}` and separated by a space, with negative zero printed
as `0.000000` (add `0.0` before formatting).

```cpp starter
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<double> x(n), y(n);
    for (int i = 0; i < n; ++i) std::cin >> x[i] >> y[i];
    double q;
    while (std::cin >> q) {
    }
}
```

```cpp solution
#include <algorithm>
#include <format>
#include <iostream>
#include <vector>

class NaturalSpline {
public:
    NaturalSpline(std::vector<double> x, std::vector<double> y) : x_(std::move(x)), y_(std::move(y)), m_(x_.size(), 0.0) {
        const std::size_t n = x_.size();
        if (n < 3) return;
        // unknowns M_1 .. M_{n-2}: sub-diagonal a, diagonal b, super-diagonal c, right-hand side d
        const std::size_t k = n - 2;
        std::vector<double> a(k), b(k), c(k), d(k);
        for (std::size_t r = 0; r < k; ++r) {
            const std::size_t i = r + 1;
            const double h0 = x_[i] - x_[i - 1], h1 = x_[i + 1] - x_[i];
            a[r] = h0;
            b[r] = 2 * (h0 + h1);
            c[r] = h1;
            d[r] = 6 * ((y_[i + 1] - y_[i]) / h1 - (y_[i] - y_[i - 1]) / h0);
        }
        for (std::size_t r = 1; r < k; ++r) {          // forward elimination
            const double w = a[r] / b[r - 1];
            b[r] -= w * c[r - 1];
            d[r] -= w * d[r - 1];
        }
        m_[k] = d[k - 1] / b[k - 1];                     // back substitution
        for (std::size_t r = k - 1; r-- > 0;) m_[r + 1] = (d[r] - c[r] * m_[r + 2]) / b[r];
    }

    bool contains(double q) const { return q >= x_.front() && q <= x_.back(); }

    // value and derivative
    std::pair<double, double> operator()(double q) const {
        auto it = std::upper_bound(x_.begin(), x_.end(), q);
        std::size_t i = static_cast<std::size_t>(it - x_.begin());
        i = std::clamp<std::size_t>(i, 1, x_.size() - 1) - 1;
        const double h = x_[i + 1] - x_[i], A = x_[i + 1] - q, B = q - x_[i];
        const double s = m_[i] * A * A * A / (6 * h) + m_[i + 1] * B * B * B / (6 * h) +
                         (y_[i] / h - m_[i] * h / 6) * A + (y_[i + 1] / h - m_[i + 1] * h / 6) * B;
        const double ds = -m_[i] * A * A / (2 * h) + m_[i + 1] * B * B / (2 * h) + (y_[i + 1] - y_[i]) / h -
                          (m_[i + 1] - m_[i]) * h / 6;
        return {s, ds};
    }

private:
    std::vector<double> x_, y_, m_;
};

int main() {
    int n;
    std::cin >> n;
    std::vector<double> x(n), y(n);
    for (int i = 0; i < n; ++i) std::cin >> x[i] >> y[i];
    const NaturalSpline spline(x, y);
    double q;
    while (std::cin >> q) {
        if (!spline.contains(q)) {
            std::cout << "out of range\n";
            continue;
        }
        const auto [s, ds] = spline(q);
        std::cout << std::format("{:.6f} {:.6f}\n", s + 0.0, ds + 0.0);
    }
}
```

```hint
Only the interior second derivatives `M_1 .. M_{n-2}` are unknowns (`n - 2` of them). With `n = 2` there are
none and the spline is the straight line between the two points.
```

```hint
Thomas algorithm for `a_r x_{r-1} + b_r x_r + c_r x_{r+1} = d_r`: for `r = 1 ..`, `w = a_r / b_{r-1}`,
`b_r -= w c_{r-1}`, `d_r -= w d_{r-1}`; then `x_last = d_last / b_last` and, going backwards,
`x_r = (d_r - c_r x_{r+1}) / b_r`. The system is diagonally dominant, so no pivoting is needed.
```

```hint
`std::upper_bound` gives the first node greater than `q`; the interval starts one before it. Clamp the index
so that `q = x_{n-1}` uses the last interval.
```

```stdin
3
0 0
1 1
2 0
0.5
1
2
```

```expected
0.687500 1.125000
1.000000 0.000000
0.000000 -1.500000
```

```stdin
2
0 1
4 3
1
5
```

```expected
1.500000 0.500000
out of range
```

```stdin
5
0 0
1 1
2 8
3 27
4 64
0
0.5
2.5
3.75
-0.1
```

```expected hidden
0.000000 -0.071429
0.098214 0.732143
15.330357 18.410714
53.795759 40.308036
out of range
```

```stdin
4
-1 1
0 0
0.5 0.25
2 4
-1
0
0.25
1
2
```

```expected hidden
1.000000 -1.425532
0.000000 -0.148936
0.043218 0.497340
1.127660 2.276596
4.000000 3.170213
```

```checks
must for :: Solve the tridiagonal system with loops (Thomas algorithm).
```
:::

:::exercise All real roots of a polynomial {hard}
Find **every** real root of a polynomial, with no starting guess. The trick is recursion: between two
consecutive real roots of `p'`, the polynomial `p` is monotonic, so it has at most one root there, and that root
can be bracketed. The roots of `p'` come from the same procedure applied to `p'`.

**Input:** the degree `d` (`1 <= d <= 10`), then the coefficients `c0 ... cd` with `cd != 0`. The tests guarantee
that every real root is simple (so `p` changes sign at each of them) and that distinct roots are at least
`1e-3` apart.

**Method:**

- For degree 1 the root is `-c0 / c1`.
- Otherwise find the real roots of `p'` (recursively), sort them, and add the outer points `-B` and `B` with
  the Cauchy bound `B = 1 + max |c_i / c_d|` (every real root lies strictly inside `(-B, B)`).
- In each interval between consecutive points where `p` has values of opposite sign (both non-zero), bisect
  until the bracket can't shrink any more (the midpoint equals an endpoint) or `p(midpoint) == 0`.

**Output:** `N real roots` on the first line (`1 real roots` included, `0 real roots` too), then the roots in
increasing order, each with `{:.8f}`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int d;
    std::cin >> d;
    std::vector<double> c(d + 1);
    for (auto& v : c) std::cin >> v;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

double horner(const std::vector<double>& c, double x) {
    double r = 0;
    for (auto it = c.rbegin(); it != c.rend(); ++it) r = r * x + *it;
    return r;
}

double bisect(const std::vector<double>& c, double a, double b) {
    const bool negative_at_a = horner(c, a) < 0;
    while (true) {
        const double m = a + (b - a) / 2;
        if (m == a || m == b) return m;
        const double fm = horner(c, m);
        if (fm == 0) return m;
        if ((fm < 0) == negative_at_a) a = m;
        else b = m;
    }
}

std::vector<double> real_roots(const std::vector<double>& c) {
    const std::size_t d = c.size() - 1;
    if (d == 1) return {-c[0] / c[1]};
    std::vector<double> dc;
    for (std::size_t i = 1; i <= d; ++i) dc.push_back(static_cast<double>(i) * c[i]);
    std::vector<double> points = real_roots(dc);
    double bound = 0;
    for (std::size_t i = 0; i < d; ++i) bound = std::max(bound, std::abs(c[i] / c[d]));
    bound += 1;
    points.push_back(-bound);
    points.push_back(bound);
    std::sort(points.begin(), points.end());

    std::vector<double> roots;
    for (std::size_t i = 0; i + 1 < points.size(); ++i) {
        const double fl = horner(c, points[i]), fr = horner(c, points[i + 1]);
        if (fl != 0 && fr != 0 && (fl < 0) != (fr < 0)) roots.push_back(bisect(c, points[i], points[i + 1]));
    }
    return roots;
}

int main() {
    int d;
    std::cin >> d;
    std::vector<double> c(d + 1);
    for (auto& v : c) std::cin >> v;
    const std::vector<double> roots = real_roots(c);
    std::cout << roots.size() << " real roots\n";
    for (double r : roots) std::cout << std::format("{:.8f}\n", r);
}
```

```hint
The derivative of `c0 + c1 x + ... + cd x^d` has coefficients `c1, 2 c2, ..., d cd`. Its roots may include
points where `p'` doesn't change sign; that's harmless, they just split an interval in two.
```

```hint
Why the Cauchy bound works: if `|x| >= B`, the leading term `cd x^d` is larger in magnitude than all the
other terms together, so `p(x) != 0` and `p(-B)`, `p(B)` have the signs of the leading term there.
```

```stdin
3
-6 11 -6 1
```

```expected
3 real roots
1.00000000
2.00000000
3.00000000
```

```stdin
2
1 0 1
```

```expected
0 real roots
```

```stdin
1
7 -2
```

```expected hidden
1 real roots
3.50000000
```

```stdin
5
-1 0 0 0 0 1
```

```expected hidden
1 real roots
1.00000000
```

```stdin
4
0.5625 0 -2.5 0 1
```

```expected hidden
4 real roots
-1.50000000
-0.50000000
0.50000000
1.50000000
```

```stdin
6
-720 1764 -1624 735 -175 21 -1
```

```expected hidden
6 real roots
1.00000000
2.00000000
3.00000000
4.00000000
5.00000000
6.00000000
```

```stdin
3
-2 -0.5 0 1
```

```expected hidden
1 real roots
1.39176877
```
:::
