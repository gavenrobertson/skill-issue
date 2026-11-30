---
title: std::complex, std::valarray and <numbers>
summary: Complex arithmetic with std::complex (polar form, norm versus abs, branch cuts, the i literal), the complex-step derivative, std::valarray's element-wise operations and slices and why it is rarely used, and the mathematical constants in <numbers>.
---

## `std::complex`

`<complex>` provides `std::complex<T>` for `float`, `double` and `long double`. All the arithmetic operators
work, mixed with real scalars, and most `<cmath>` functions have complex overloads:

```cpp run
#include <complex>
#include <format>
#include <iostream>
#include <numbers>

int main() {
    using namespace std::complex_literals;          // the 1i suffix (C++14)
    const std::complex<double> z = 3.0 + 4.0i;
    const std::complex<double> w{1, -2};           // real part, imaginary part

    std::cout << std::format("z * w = {} {:+}i\n", (z * w).real(), (z * w).imag());
    std::cout << std::format("abs {} norm {} arg {:.6f}\n", std::abs(z), std::norm(z), std::arg(z));
    std::cout << std::format("conj {} {:+}i\n", std::conj(z).real(), std::conj(z).imag());

    const auto p = std::polar(2.0, std::numbers::pi / 2);   // magnitude 2, angle 90 degrees
    std::cout << std::format("polar {:.6f} {:+.6f}i\n", p.real(), p.imag());
    const auto s = std::sqrt(std::complex<double>(-4, 0));
    std::cout << std::format("sqrt(-4) = {} {:+}i\n", s.real(), s.imag());
}
```

```output
z * w = 11 -2i
abs 5 norm 25 arg 0.927295
conj 3 -4i
polar 0.000000 +2.000000i
sqrt(-4) = 0 +2i
```

Things to know:

- `std::abs(z)` is the magnitude `|z|`; **`std::norm(z)` is `|z|^2`**, not a norm in the usual sense. It's cheaper
  (no square root), which is why it exists, and a frequent source of bugs.
- `std::arg(z)` is the angle in `(-pi, pi]`, computed with `atan2`. `std::polar(r, theta)` goes the other way.
- `std::sqrt`, `std::log` and `std::pow` return the **principal** value, with a branch cut along the negative real
  axis. The sign of zero in the imaginary part picks the side: `sqrt(-4 + 0i) = 2i` but `sqrt(-4 - 0i) = -2i`.
- `std::format` can't format a `std::complex` directly in C++20 (C++26 adds it); print `.real()` and `.imag()`.
- Multiplying and dividing complex numbers correctly in the presence of infinities and NaNs requires extra checks,
  which GCC performs by default (calling helper functions like `__muldc3`). `-fcx-limited-range` (implied by
  `-ffast-math`) drops them.

> **Pitfall:** `(cos(theta) + 1i * sin(theta))` for `theta = pi` gives `-1 + 1.2246e-16i`, not `-1`: `pi` isn't
> exactly representable, so `sin` of it isn't 0. When you print such results, values like `-1.2e-16` become
> `-0.000000`. Snap tiny values to zero before printing if that matters.

## The complex-step derivative

Here is a beautiful application. For a real-analytic function, the Taylor series in an *imaginary* direction is

```
f(x + i h) = f(x) + i h f'(x) - h^2/2 f''(x) - i h^3/6 f'''(x) + ...
```

so `Im(f(x + i h)) / h = f'(x) + O(h^2)`. There is **no subtraction**, hence no cancellation: you can take
`h = 1e-20` (or even `1e-200`) and get the derivative to full machine precision, as long as `f` is written with
operations that extend to complex numbers (no `abs`, no comparisons on the value).

```cpp run
#include <cmath>
#include <complex>
#include <format>
#include <iostream>

template <typename T>
T f(T x) { return std::exp(x) / std::sqrt(std::sin(x) * std::sin(x) * std::sin(x) + std::cos(x) * std::cos(x) * std::cos(x)); }

int main() {
    const double x = 1.5;
    const double h = 1e-20;
    const double complex_step = std::imag(f(std::complex<double>(x, h))) / h;
    std::cout << std::format("complex step  {:.10f}\n", complex_step);
    for (double hc : {1e-2, 1e-4, 1e-6}) {
        const double central = (f(x + hc) - f(x - hc)) / (2 * hc);
        std::cout << std::format("central {:.0e}  {:.8f}\n", hc, central);
    }
}
```

```output
complex step  4.0534278939
central 1e-02  4.05396408
central 1e-04  4.05342795
central 1e-06  4.05342789
```

The central differences approach the complex-step value as `h` shrinks, but they can't get much closer than
`1e-10`: below `h ~ 1e-6` their rounding error grows again (at `h = 1e-12` it is about `1e-4`, and its exact value
depends on the last bit that your math library returns for `exp` and `sin`). The complex step has no such limit.

The same idea, generalized to carry a derivative part through every operation, is **forward-mode automatic
differentiation** with dual numbers.

## `std::valarray`

`<valarray>` was designed in the 1990s for vector supercomputers: an array type with element-wise arithmetic,
reductions, and **slices** for strided access.

```cpp run
#include <format>
#include <iostream>
#include <valarray>

int main() {
    std::valarray<double> a{1, 2, 3, 4, 5, 6};
    std::valarray<double> b = a * a + 2.0 * a;              // element-wise, no loops
    std::cout << std::format("sum {} max {} min {}\n", b.sum(), b.max(), b.min());

    // a 2 x 3 matrix stored row by row; std::slice(start, size, stride) selects a column
    std::valarray<double> column = a[std::slice(1, 2, 3)];  // elements 1 and 4
    std::cout << std::format("column 1: {} {}\n", column[0], column[1]);

    a[std::slice(0, 3, 1)] = 0.0;                           // assign through a slice: zero the first row
    std::valarray<double> big = a[a > 4.0];                 // a mask: elements greater than 4
    std::cout << std::format("masked {} values, sum {}\n", big.size(), big.sum());
    std::cout << std::format("sqrt(b)[2] = {}\n", std::sqrt(b)[2]);    // math functions apply element-wise
}
```

```output
sum 133 max 48 min 3
column 1: 2 5
masked 2 values, sum 11
sqrt(b)[2] = 3.872983346207417
```

It looks attractive, but it is **rarely used** in practice:

- the standard allows (but doesn't require) expression templates, so `a * a + 2.0 * a` may or may not create
  temporaries; performance differs between implementations;
- it has no allocator support, no `push_back`/`insert`, and the slice proxies (`slice_array`, `mask_array`) are
  awkward types that don't work with `auto` the way you'd expect;
- it only got `std::begin`/`std::end` in C++11 and doesn't fit well with algorithms and ranges;
- modern compilers auto-vectorize plain `std::vector` loops, and serious linear algebra uses libraries (Eigen,
  Blaze, BLAS) or `std::mdspan` (C++23) for multidimensional views.

Recognize it in old code; for new code prefer `std::vector` (plus `std::span`/`std::mdspan` for views) or a
library.

## Mathematical constants: `<numbers>`

C++20's `<numbers>` finally replaced the non-standard `M_PI`:

| Constant | Value |
| --- | --- |
| `std::numbers::pi`, `inv_pi`, `inv_sqrtpi` | `pi`, `1/pi`, `1/sqrt(pi)` |
| `std::numbers::e` | Euler's number |
| `std::numbers::sqrt2`, `sqrt3`, `inv_sqrt3` | square roots |
| `std::numbers::ln2`, `ln10`, `log2e`, `log10e` | logarithms |
| `std::numbers::phi` | the golden ratio |
| `std::numbers::egamma` | the Euler-Mascheroni constant |

Each is a `double`; the variable templates `std::numbers::pi_v<float>` (and so on) give the constant in another
type, correctly rounded for that type, which is what generic code should use.

:::quiz
For `std::complex<double> z{3, 4}`, what does `std::norm(z)` return?

- [ ] `5`
- [x] `25`
- [ ] `7`
- [ ] `0.927` (the angle)

`std::norm` is the **squared** magnitude, `3^2 + 4^2 = 25`. `std::abs(z)` is `5`.
:::

:::quiz
Why can the complex-step derivative use `h = 1e-20` when a central difference can't?

- [ ] Complex numbers have more precision than doubles.
- [x] It doesn't subtract nearly equal values, so there is no cancellation error.
- [ ] Its truncation error is zero.
- [ ] Because `1e-20` is exactly representable.

`Im(f(x + ih)) / h` involves no difference of function values. Its truncation error is `O(h^2)`, which is
negligible for tiny `h`, and the rounding error stays at the level of machine precision.
:::

:::exercise Roots of unity {easy}
The `n`-th roots of unity are `e^{2 pi i k / n}` for `k = 0 .. n-1`. Compute them with `std::polar(1.0, angle)`
(using `std::numbers::pi`) and print each one as `re im` with both parts formatted `{:.6f}`, separated by a space.

Values whose absolute value is below `1e-9` must be printed as `0.000000` (snap them to `0.0` before printing),
otherwise rounding residue like `1.2e-16` or `-2.4e-16` would print as `0.000000` or `-0.000000` unpredictably.

Finally print `sum S1 S2`, the sum of all the roots (snapped and formatted the same way). It should be 0 for
`n > 1`.

**Input:** `n >= 1`.

```cpp starter
#include <complex>
#include <format>
#include <iostream>
#include <numbers>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <cmath>
#include <complex>
#include <format>
#include <iostream>
#include <numbers>

double snap(double v) { return std::abs(v) < 1e-9 ? 0.0 : v; }

int main() {
    int n;
    std::cin >> n;
    std::complex<double> total = 0;
    for (int k = 0; k < n; ++k) {
        const auto z = std::polar(1.0, 2 * std::numbers::pi * k / n);
        total += z;
        std::cout << std::format("{:.6f} {:.6f}\n", snap(z.real()), snap(z.imag()));
    }
    std::cout << std::format("sum {:.6f} {:.6f}\n", snap(total.real()), snap(total.imag()));
}
```

```hint
`std::polar(r, theta)` returns `r (cos theta + i sin theta)` as a `std::complex<double>`.
```

```stdin
4
```

```expected
1.000000 0.000000
0.000000 1.000000
-1.000000 0.000000
0.000000 -1.000000
sum 0.000000 0.000000
```

```stdin
3
```

```expected
1.000000 0.000000
-0.500000 0.866025
-0.500000 -0.866025
sum 0.000000 0.000000
```

```stdin
1
```

```expected hidden
1.000000 0.000000
sum 1.000000 0.000000
```

```stdin
6
```

```expected hidden
1.000000 0.000000
0.500000 0.866025
-0.500000 0.866025
-1.000000 0.000000
-0.500000 -0.866025
0.500000 -0.866025
sum 0.000000 0.000000
```

```checks
must polar :: Build the roots with std::polar.
must numbers::pi :: Use std::numbers::pi.
```
:::

:::exercise Complex-step derivative {medium}
Compute `f'(x)` with the complex-step method `Im(f(x + i h)) / h` with `h = 1e-30`, and compare it with a central
difference with `h = 1e-6`, for these functions (write each once, as a **template** usable with `double` and
`std::complex<double>`):

| Name | `f(x)` | exact `f'(x)` |
| --- | --- | --- |
| `cubic` | `x^3 - 2x` | `3x^2 - 2` |
| `rational` | `1 / (1 + x^2)` | `-2x / (1 + x^2)^2` |
| `expsin` | `exp(sin(x))` | `cos(x) exp(sin(x))` |

**Input:** lines `name x` until the input ends.
**Output:** `complex C central D exact E`, each value formatted `{:.8f}`.

```cpp starter
#include <cmath>
#include <complex>
#include <format>
#include <iostream>
#include <string>

int main() {
    std::string name;
    double x;
    while (std::cin >> name >> x) {
    }
}
```

```cpp solution
#include <cmath>
#include <complex>
#include <format>
#include <iostream>
#include <string>

template <typename T> T cubic(T x) { return x * x * x - 2.0 * x; }
template <typename T> T rational(T x) { return 1.0 / (1.0 + x * x); }
template <typename T> T expsin(T x) { return std::exp(std::sin(x)); }

template <typename F>
void report(F f, double x, double exact) {
    const double h = 1e-30, hc = 1e-6;
    const double complex_step = std::imag(f(std::complex<double>(x, h))) / h;
    const double central = (f(std::complex<double>(x + hc)).real() - f(std::complex<double>(x - hc)).real()) / (2 * hc);
    std::cout << std::format("complex {:.8f} central {:.8f} exact {:.8f}\n", complex_step, central, exact);
}

int main() {
    std::string name;
    double x;
    while (std::cin >> name >> x) {
        if (name == "cubic") report([](auto z) { return cubic(z); }, x, 3 * x * x - 2);
        else if (name == "rational") report([](auto z) { return rational(z); }, x, -2 * x / ((1 + x * x) * (1 + x * x)));
        else report([](auto z) { return expsin(z); }, x, std::cos(x) * std::exp(std::sin(x)));
    }
}
```

```hint
Write constants as `2.0` and `1.0` inside the templates: `std::complex<double>` mixes with `double`, but not
with `int` (`2 * z` doesn't compile for a complex `z`).
```

```hint
A generic lambda `[](auto z) { return cubic(z); }` lets one `report` function call the template with both
`double` and `std::complex<double>`.
```

```stdin
cubic 2
rational 0.5
expsin 1
```

```expected
complex 10.00000000 central 10.00000000 exact 10.00000000
complex -0.64000000 central -0.64000000 exact -0.64000000
complex 1.25338077 central 1.25338077 exact 1.25338077
```

```stdin
cubic -1.5
rational 3
expsin -0.7
cubic 0
```

```expected hidden
complex 4.75000000 central 4.75000000 exact 4.75000000
complex -0.06000000 central -0.06000000 exact -0.06000000
complex 0.40159810 central 0.40159810 exact 0.40159810
complex -2.00000000 central -2.00000000 exact -2.00000000
```

```checks
must std::complex :: Evaluate f at a complex argument.
must imag :: Take the imaginary part.
```
:::

:::exercise Column statistics with valarray {medium}
Read a matrix of `r` rows and `c` columns into a single `std::valarray<double>` (row by row), then use
**`std::slice`** to extract each column and each row.

**Output:**

- a line `column means` followed by each column's mean (`{:.3f}`, each preceded by a space);
- a line `largest row sum S` with the largest row sum (`{:.3f}`) and the 1-based index of that row (the first one
  on ties) as `S at row K`;
- a line `scaled max M`: the maximum element of the whole matrix after replacing every element `x` by
  `x * x - 1`, computed with valarray arithmetic (no loop), `{:.3f}`.

**Input:** `r c`, then `r * c` numbers.

```cpp starter
#include <format>
#include <iostream>
#include <valarray>

int main() {
    std::size_t r, c;
    std::cin >> r >> c;
    std::valarray<double> m(r * c);
    for (auto& x : m) std::cin >> x;
}
```

```cpp solution
#include <cstddef>
#include <format>
#include <iostream>
#include <valarray>

int main() {
    std::size_t r, c;
    std::cin >> r >> c;
    std::valarray<double> m(r * c);
    for (auto& x : m) std::cin >> x;

    std::cout << "column means";
    for (std::size_t j = 0; j < c; ++j) {
        const std::valarray<double> column = m[std::slice(j, r, c)];
        std::cout << std::format(" {:.3f}", column.sum() / static_cast<double>(r));
    }
    std::cout << '\n';

    double best = 0;
    std::size_t best_row = 0;
    for (std::size_t i = 0; i < r; ++i) {
        const std::valarray<double> row = m[std::slice(i * c, c, 1)];
        const double s = row.sum();
        if (i == 0 || s > best) {
            best = s;
            best_row = i;
        }
    }
    std::cout << std::format("largest row sum {:.3f} at row {}\n", best, best_row + 1);

    const std::valarray<double> scaled = m * m - 1.0;
    std::cout << std::format("scaled max {:.3f}\n", scaled.max());
}
```

```hint
For a row-major `r x c` matrix, column `j` is `std::slice(j, r, c)` (start `j`, `r` elements, stride `c`) and row
`i` is `std::slice(i * c, c, 1)`.
```

```hint
Copy a slice into a `std::valarray<double>` to use `.sum()`: `std::valarray<double> col = m[std::slice(...)];`.
```

```stdin
2 3
1 2 3
4 5 6
```

```expected
column means 2.500 3.500 4.500
largest row sum 15.000 at row 2
scaled max 35.000
```

```stdin
3 2
-1 -2
0.5 0.25
-3 1
```

```expected hidden
column means -1.167 -0.250
largest row sum 0.750 at row 2
scaled max 8.000
```

```stdin
1 1
-0.5
```

```expected hidden
column means -0.500
largest row sum -0.500 at row 1
scaled max -0.750
```

```checks
must std::slice :: Select rows and columns with std::slice.
must valarray :: Store the matrix in a std::valarray.
```
:::
