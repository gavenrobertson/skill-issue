---
title: Inverses, Least Squares and Conditioning
summary: Why you almost never compute an inverse, how norms and the condition number predict how many digits you lose, and how to fit overdetermined data with the normal equations (and when not to).
---

## Computing an inverse (and why you usually shouldn't)

The inverse `X = A^-1` satisfies `AX = I`, so its columns are the solutions of `A x_j = e_j`, where `e_j`
is column `j` of the identity. With an LU factorization that's one factorization plus `n` pairs of
triangular solves:

```cpp
LU lu(a, n);                                  // the LU struct from the previous lesson
std::vector<double> inv(n * n);
for (std::size_t j = 0; j < n; ++j) {
    std::vector<double> e(n, 0.0);
    e[j] = 1.0;
    const std::vector<double> col = lu.solve(e);
    for (std::size_t i = 0; i < n; ++i) inv[i * n + j] = col[i];
}
```

It's tempting to write `x = inverse(A) * b` because it looks like the math. Don't:

- **It's slower.** The inverse costs about `2n^3` flops (`2n^3/3` for the factorization plus `n` solves),
  roughly three times as much as just factoring and solving.
- **It's less accurate.** `lu.solve(b)` is *backward stable*: the computed `x` exactly solves a system
  with a slightly perturbed `A`. `inverse(A) * b` doesn't have that guarantee, and its residual
  `||b - Ax||` is typically larger.
- **It destroys structure.** The inverse of a sparse or banded matrix is usually completely dense. A
  tridiagonal system of a million unknowns solves in `O(n)`; its inverse has `10^12` entries.

Read `A^-1 b` in a formula as "solve a system with `A`", and keep explicit inverses for the few places
that genuinely need entries of the inverse (the diagonal of a covariance matrix, say) or tiny fixed-size
matrices (3 x 3 rotations in graphics).

## Norms

To talk about "how big" errors are, you need norms. For a vector:

| Norm | Definition | |
| --- | --- | --- |
| `||x||_1` | `sum |x_i|` | |
| `||x||_2` | `sqrt(sum x_i^2)` | Euclidean length |
| `||x||_inf` | `max |x_i|` | largest component |

Each vector norm induces a matrix norm `||A|| = max ||Ax|| / ||x||` (how much `A` can stretch a vector).
Two of them have simple formulas:

- `||A||_1` = the **largest absolute column sum**,
- `||A||_inf` = the **largest absolute row sum**.

`||A||_2` is the largest singular value, which needs an iterative computation.

## The condition number

How sensitive is the solution of `Ax = b` to small changes in `b` (measurement noise, rounding)? If
`A(x + dx) = b + db`, then `dx = A^-1 db`, and with a bit of algebra:

```
||dx|| / ||x||  <=  ||A|| * ||A^-1||  *  ||db|| / ||b||
```

The factor `kappa(A) = ||A|| * ||A^-1||` is the **condition number**. It's at least 1 (the identity has
exactly 1) and is a property of the **problem**, not of the algorithm: no method can do better than what
`kappa` allows. The rule of thumb:

> **If `kappa(A) ≈ 10^k`, expect to lose about `k` of the ~16 significant decimal digits of `double`.**

The classic ill-conditioned matrix is the **Hilbert matrix** `H(i, j) = 1 / (i + j + 1)`. Its rows look
alike, so it's "almost singular" in a way that its entries (all reasonable numbers) don't reveal:

```cpp run
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <utility>
#include <vector>

// Gaussian elimination with partial pivoting; overwrites a and b.
std::vector<double> solve(std::vector<double> a, std::vector<double> b) {
    const std::size_t n = b.size();
    for (std::size_t k = 0; k < n; ++k) {
        std::size_t p = k;
        for (std::size_t r = k + 1; r < n; ++r)
            if (std::fabs(a[r * n + k]) > std::fabs(a[p * n + k])) p = r;
        for (std::size_t j = 0; j < n; ++j) std::swap(a[k * n + j], a[p * n + j]);
        std::swap(b[k], b[p]);
        for (std::size_t i = k + 1; i < n; ++i) {
            const double l = a[i * n + k] / a[k * n + k];
            for (std::size_t j = k; j < n; ++j) a[i * n + j] -= l * a[k * n + j];
            b[i] -= l * b[k];
        }
    }
    std::vector<double> x(n);
    for (std::size_t i = n; i-- > 0;) {
        double s = b[i];
        for (std::size_t j = i + 1; j < n; ++j) s -= a[i * n + j] * x[j];
        x[i] = s / a[i * n + i];
    }
    return x;
}

int main() {
    std::cout << " n   max error in x\n";
    for (std::size_t n : {4, 8, 12}) {
        std::vector<double> h(n * n), b(n, 0.0);
        for (std::size_t i = 0; i < n; ++i)
            for (std::size_t j = 0; j < n; ++j) {
                h[i * n + j] = 1.0 / static_cast<double>(i + j + 1);
                b[i] += h[i * n + j];                 // b = H * (1, 1, ..., 1)
            }
        const std::vector<double> x = solve(h, b);    // exact answer: all ones
        double err = 0;
        for (double v : x) err = std::max(err, std::fabs(v - 1.0));
        std::cout << std::setw(2) << n << "   " << (err < 1e-9 ? "below 1e-9" : err < 1e-3 ? "1e-9 .. 1e-3" : "above 1e-3")
                  << '\n';
    }
}
```

```output
 n   max error in x
 4   below 1e-9
 8   1e-9 .. 1e-3
12   above 1e-3
```

The condition numbers of `H` for `n = 4, 8, 12` are about `2.8e4`, `3.4e10` and `4e16`. At `n = 12` the
rounding errors in forming `b` alone are amplified past the size of the answer, and the "solution" has no
correct digits, even though the elimination ran without any warning.

> **Pitfall:** A small **determinant** is not a measure of ill-conditioning (`0.1 * I` has determinant
> `10^-n` and `kappa = 1`), and a small **residual** `||b - Ax||` doesn't mean `x` is accurate when
> `kappa` is large. Estimate `kappa` (LAPACK's `dgecon` does it in `O(n^2)` from the LU factors).

## Least squares

With more equations than unknowns, `Ax = b` (with `A` of size `m x n`, `m > n`) usually has no solution:
think of fitting a straight line through 100 noisy points. The **least squares** solution minimizes the
sum of squared residuals `||Ax - b||_2^2`. Setting the gradient to zero gives the **normal equations**:

```
A^T A x = A^T b
```

`A^T A` is `n x n`, symmetric and (if the columns of `A` are independent) positive definite, so this is
a small square system you can solve with elimination. For a line `y = c0 + c1 t` through points
`(t_i, y_i)`, row `i` of `A` is `[1, t_i]`, and the normal equations are

```
[ m        sum t_i   ] [c0]   [ sum y_i     ]
[ sum t_i  sum t_i^2 ] [c1] = [ sum t_i y_i ]
```

For a polynomial of degree `d`, row `i` is `[1, t_i, t_i^2, ..., t_i^d]` and `(A^T A)(j, k) = sum t_i^(j+k)`.

### The catch: conditioning squares

`kappa(A^T A) = kappa(A)^2`. If the fitting problem itself has `kappa(A) = 10^6`, the normal equations
have `10^12` and lose twice as many digits as necessary. The polynomial basis `1, t, t^2, ...` on data
like `t = 2000..2020` is a textbook disaster: the columns are almost parallel. Two cures:

- **Center and scale** the data first (`s = (t - mean) / spread`), so the powers of `s` are far from parallel.
- Use an algorithm that works on `A` directly: **QR factorization** (Householder reflections; it solves
  `Rx = Q^T b` with `kappa(R) = kappa(A)`) or the **SVD** for rank-deficient problems. That's what
  `numpy.linalg.lstsq` and LAPACK's `dgels` / `dgelsd` do.

The normal equations remain fine for small, well-scaled problems, and they're what you'll implement here.

:::quiz
`kappa(A) ≈ 10^10` and you solve `Ax = b` in `double` (about 16 significant digits) with a stable
algorithm. Roughly how many correct significant digits can you expect in `x`?

- [ ] 16
- [ ] 10
- [x] 6
- [ ] 0

The rule of thumb says you lose about `log10(kappa)` digits: `16 - 10 = 6`. Using the normal equations
for a least squares problem with `kappa(A) = 10^10` would leave essentially none, since `kappa(A^T A) = 10^20`.
:::

:::quiz
Which of these is **not** a reason to avoid `x = inverse(A) * b`?

- [ ] It takes about three times as many flops as an LU solve.
- [ ] The inverse of a sparse matrix is usually dense.
- [ ] Its result is generally less accurate than a backward-stable solve.
- [x] The inverse may not exist even when `Ax = b` has a unique solution.

If `Ax = b` has a unique solution for a square `A`, then `A` is non-singular and its inverse exists. The
other three are the real reasons.
:::

:::exercise Fit a straight line {easy}
Fit `y = c0 + c1 * t` to `m` points by least squares, solving the 2 x 2 normal equations directly:

```
c1 = (m * Sty - St * Sy) / (m * Stt - St * St)      c0 = (Sy - c1 * St) / m
```

where `St = sum t`, `Sy = sum y`, `Stt = sum t^2`, `Sty = sum t*y`. If all `t` are equal, the slope is
undefined.

**Input:** `m` (`m >= 1`), then `m` pairs `t y`.
**Output:** `c0 c1` with 4 digits after the decimal point, or `undefined` if all `t` are equal.

```cpp starter
#include <iomanip>
#include <iostream>

int main() {
    int m;
    std::cin >> m;
    // accumulate the four sums, solve, print
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    int m;
    std::cin >> m;
    std::vector<double> t(m), y(m);
    double st = 0, sy = 0, stt = 0, sty = 0;
    bool all_equal = true;
    for (int i = 0; i < m; ++i) {
        std::cin >> t[i] >> y[i];
        if (t[i] != t[0]) all_equal = false;
        st += t[i];
        sy += y[i];
        stt += t[i] * t[i];
        sty += t[i] * y[i];
    }
    if (all_equal) {
        std::cout << "undefined\n";
        return 0;
    }
    const double c1 = (m * sty - st * sy) / (m * stt - st * st);
    const double c0 = (sy - c1 * st) / m;
    std::cout << std::fixed << std::setprecision(4) << c0 << ' ' << c1 << '\n';
}
```

```hint
Detect the degenerate case by comparing the inputs (all `t` equal), not by testing the computed
denominator against zero: rounding can leave a tiny nonzero denominator.
```

```stdin
4
0 1.1
1 2.9
2 5.2
3 6.8
```

```expected
1.0900 1.9400
```

```stdin
2
1 3
3 7
```

```expected
1.0000 2.0000
```

```stdin
3
2 1
2 5
2 9
```

```expected hidden
undefined
```

```stdin
1
5 5
```

```expected hidden
undefined
```
:::

:::exercise Condition number in the 1-norm {medium}
Compute `kappa_1(A) = ||A||_1 * ||A^-1||_1`, where `||M||_1` is the largest absolute column sum. Get
`A^-1` column by column from an LU factorization with partial pivoting (solve `A x = e_j`). If a pivot has
absolute value below `1e-12`, print `singular` instead.

**Input:** `n` (`1 <= n <= 12`), then `n` rows of `n` numbers.
**Output:** `kappa_1` in scientific notation with 3 significant digits (`std::scientific` and
`std::setprecision(2)`, e.g. `2.84e+04`), or `singular`.

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    // factor, build the inverse column by column, take the two 1-norms
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <numeric>
#include <utility>
#include <vector>

double norm1(const std::vector<double>& m, std::size_t n) {
    double best = 0;
    for (std::size_t j = 0; j < n; ++j) {
        double s = 0;
        for (std::size_t i = 0; i < n; ++i) s += std::fabs(m[i * n + j]);
        best = std::max(best, s);
    }
    return best;
}

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<double> a(n * n);
    for (auto& v : a) std::cin >> v;
    const double norm_a = norm1(a, n);

    std::vector<double> lu = a;
    std::vector<std::size_t> perm(n);
    std::iota(perm.begin(), perm.end(), std::size_t{0});
    for (std::size_t k = 0; k < n; ++k) {
        std::size_t p = k;
        for (std::size_t r = k + 1; r < n; ++r)
            if (std::fabs(lu[r * n + k]) > std::fabs(lu[p * n + k])) p = r;
        if (std::fabs(lu[p * n + k]) < 1e-12) {
            std::cout << "singular\n";
            return 0;
        }
        for (std::size_t j = 0; j < n; ++j) std::swap(lu[k * n + j], lu[p * n + j]);
        std::swap(perm[k], perm[p]);
        for (std::size_t i = k + 1; i < n; ++i) {
            const double l = lu[i * n + k] / lu[k * n + k];
            lu[i * n + k] = l;
            for (std::size_t j = k + 1; j < n; ++j) lu[i * n + j] -= l * lu[k * n + j];
        }
    }
    std::vector<double> inv(n * n), y(n), x(n);
    for (std::size_t c = 0; c < n; ++c) {
        for (std::size_t i = 0; i < n; ++i) {
            double s = perm[i] == c ? 1.0 : 0.0;
            for (std::size_t j = 0; j < i; ++j) s -= lu[i * n + j] * y[j];
            y[i] = s;
        }
        for (std::size_t i = n; i-- > 0;) {
            double s = y[i];
            for (std::size_t j = i + 1; j < n; ++j) s -= lu[i * n + j] * x[j];
            x[i] = s / lu[i * n + i];
        }
        for (std::size_t i = 0; i < n; ++i) inv[i * n + c] = x[i];
    }
    std::cout << std::scientific << std::setprecision(2) << norm_a * norm1(inv, n) << '\n';
}
```

```hint
Factor once. For column `c` of the inverse, the right-hand side is `e_c`, and after the permutation its
entry `i` is `1` exactly when `perm[i] == c`.
```

```hint
The 1-norm of a matrix is a maximum over **columns** of the sum of absolute values down the column.
```

```stdin
2
4 1
2 3
```

```expected
3.00e+00
```

```stdin
3
1 0.5 0.3333333333333333
0.5 0.3333333333333333 0.25
0.3333333333333333 0.25 0.2
```

```expected
7.48e+02
```

```stdin
3
1 2 3
4 5 6
7 8 9
```

```expected hidden
singular
```

```stdin
1
-0.25
```

```expected hidden
1.00e+00
```

```stdin
3
1 0 0
0 1000 0
0 0 0.001
```

```expected hidden
1.00e+06
```
:::

:::exercise Polynomial least squares {medium}
Fit a polynomial `p(t) = c0 + c1 t + ... + cd t^d` to `m` points by least squares: build the
`(d+1) x (d+1)` normal equations `(A^T A) c = A^T y` with `(A^T A)(j, k) = sum t_i^(j+k)` and
`(A^T y)(j) = sum t_i^j y_i`, then solve them with Gaussian elimination and partial pivoting.

**Input:** `d m` (`0 <= d <= 4`, `m >= d + 1`, and the `t` values contain at least `d + 1` distinct
values), then `m` pairs `t y`. The `t` values satisfy `|t| <= 10`.
**Output:** `c0 c1 ... cd`, each with 4 digits after the decimal point, separated by spaces. Print
`0.0000` for any coefficient whose absolute value is below `0.00005` (never `-0.0000`).

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    int d, m;
    std::cin >> d >> m;
    // build the normal equations, solve, print
}
```

```cpp solution
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <utility>
#include <vector>

std::vector<double> solve(std::vector<double> a, std::vector<double> b) {
    const std::size_t n = b.size();
    for (std::size_t k = 0; k < n; ++k) {
        std::size_t p = k;
        for (std::size_t r = k + 1; r < n; ++r)
            if (std::fabs(a[r * n + k]) > std::fabs(a[p * n + k])) p = r;
        for (std::size_t j = 0; j < n; ++j) std::swap(a[k * n + j], a[p * n + j]);
        std::swap(b[k], b[p]);
        for (std::size_t i = k + 1; i < n; ++i) {
            const double l = a[i * n + k] / a[k * n + k];
            for (std::size_t j = k; j < n; ++j) a[i * n + j] -= l * a[k * n + j];
            b[i] -= l * b[k];
        }
    }
    std::vector<double> x(n);
    for (std::size_t i = n; i-- > 0;) {
        double s = b[i];
        for (std::size_t j = i + 1; j < n; ++j) s -= a[i * n + j] * x[j];
        x[i] = s / a[i * n + i];
    }
    return x;
}

int main() {
    int d, m;
    std::cin >> d >> m;
    const std::size_t n = static_cast<std::size_t>(d) + 1;
    std::vector<double> ata(n * n, 0.0), aty(n, 0.0);
    for (int i = 0; i < m; ++i) {
        double t, y;
        std::cin >> t >> y;
        std::vector<double> pw(2 * n - 1, 1.0);        // t^0 .. t^(2d)
        for (std::size_t k = 1; k < pw.size(); ++k) pw[k] = pw[k - 1] * t;
        for (std::size_t j = 0; j < n; ++j) {
            for (std::size_t k = 0; k < n; ++k) ata[j * n + k] += pw[j + k];
            aty[j] += pw[j] * y;
        }
    }
    const std::vector<double> c = solve(ata, aty);
    std::cout << std::fixed << std::setprecision(4);
    for (std::size_t j = 0; j < n; ++j) {
        const double v = std::fabs(c[j]) < 0.00005 ? 0.0 : c[j];
        std::cout << (j ? " " : "") << v;
    }
    std::cout << '\n';
}
```

```hint
For each point compute the powers `t^0 ... t^(2d)` once, then add `t^(j+k)` to entry `(j, k)` and
`t^j * y` to entry `j` of the right-hand side.
```

```hint
A coefficient that is mathematically zero comes out as something like `-3e-15`, which `std::fixed`
prints as `-0.0000`. Replace tiny values by `0.0` before printing.
```

```stdin
2 5
-2 9
-1 2
0 -1
1 0
2 5
```

```expected
-1.0000 -1.0000 2.0000
```

```stdin
1 4
0 1.1
1 2.9
2 5.2
3 6.8
```

```expected
1.0900 1.9400
```

```stdin
0 3
1 2
5 4
9 9
```

```expected hidden
5.0000
```

```stdin
3 6
-3 -20.5
-1 1.2
0 2.1
1 2.8
2 -1.9
4 -50.3
```

```expected hidden
4.2665 2.8619 -2.7644 -0.3353
```
:::
