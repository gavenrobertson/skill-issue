---
title: Gaussian Elimination and LU Decomposition
summary: Solve Ax = b by elimination with partial pivoting, see why pivoting is not optional in floating point, factor A = LU once to solve many right-hand sides, and get the determinant for free.
---

## Elimination in one picture

To solve `Ax = b`, subtract multiples of rows from the rows below them until the matrix is **upper
triangular**, applying the same operations to `b`. Then solve from the bottom up (**back substitution**).

```
 2x + 1y + 1z = 5        2x + 1y +  1z =  5        2x + 1y +  1z =  5
 4x - 6y      = -2  -->     - 8y -  2z = -12  -->     - 8y -  2z = -12
-2x + 7y + 2z = 9           8y +  3z = 14                    1z =  2
```

Row 2 minus `2 x` row 1, row 3 plus `1 x` row 1, then row 3 plus `1 x` row 2. Back substitution: `z = 2`,
`y = (-12 + 2z) / -8 = 1`, `x = (5 - y - z) / 2 = 1`.

For column `k`, the **pivot** is `A(k, k)`, and each row `i > k` is updated with the **multiplier**
`l = A(i, k) / A(k, k)`:

```cpp
for (std::size_t k = 0; k < n; ++k)
    for (std::size_t i = k + 1; i < n; ++i) {
        const double l = a(i, k) / a(k, k);
        for (std::size_t j = k; j < n; ++j) a(i, j) -= l * a(k, j);
        b[i] -= l * b[k];
    }
```

The update of the trailing block costs about `(n - k)^2` multiply-adds per step, `2n^3 / 3` flops in total.
Back substitution is only `O(n^2)`:

```cpp
for (std::size_t i = n; i-- > 0;) {          // i = n-1, ..., 0 (unsigned-safe countdown)
    double s = b[i];
    for (std::size_t j = i + 1; j < n; ++j) s -= a(i, j) * x[j];
    x[i] = s / a(i, i);
}
```

## Why pivoting is not optional

The loop above divides by `A(k, k)`. If that's zero, for example in `[[0, 1], [1, 1]]`, it fails even
though the system is perfectly solvable. Worse, a pivot that is merely **small** doesn't crash but
destroys the answer:

```cpp run
#include <cmath>
#include <iomanip>
#include <iostream>
#include <utility>

// Solve the 2x2 system [[e, 1], [1, 1]] x = [1, 2] by elimination, optionally swapping rows first.
void solve(double e, bool pivot) {
    double a00 = e, a01 = 1, a10 = 1, a11 = 1, b0 = 1, b1 = 2;
    if (pivot && std::fabs(a10) > std::fabs(a00)) {
        std::swap(a00, a10); std::swap(a01, a11); std::swap(b0, b1);
    }
    const double l = a10 / a00;
    a11 -= l * a01;
    b1 -= l * b0;
    const double x1 = b1 / a11;
    const double x0 = (b0 - a01 * x1) / a00;
    std::cout << (pivot ? "pivoting:    " : "no pivoting: ") << "x0 = " << x0 << ", x1 = " << x1 << '\n';
}

int main() {
    std::cout << std::fixed << std::setprecision(6);
    solve(1e-20, false);
    solve(1e-20, true);
}
```

```output
no pivoting: x0 = 0.000000, x1 = 1.000000
pivoting:    x0 = 1.000000, x1 = 1.000000
```

The true solution is `x0 = 1 / (1 - e) ≈ 1`, `x1 = (1 - 2e) / (1 - e) ≈ 1`. Without pivoting the
multiplier is `1e20`, the update computes `1 - 1e20`, which rounds to `-1e20`, and the information in the
original `1` is gone: **catastrophic cancellation** when `x0` is recovered as `(1 - 1) / 1e-20`.

**Partial pivoting** fixes this: before eliminating column `k`, find the row `r >= k` with the largest
`|A(r, k)|` and swap it into position `k`. Then every multiplier satisfies `|l| <= 1`, so no entry is
blown up by a huge multiplier. In theory entries can still grow by up to `2^(n-1)`, but in practice
Gaussian elimination with partial pivoting (GEPP) is the workhorse of dense linear algebra; it's what
LAPACK's `dgesv` does.

> **Note:** **Complete pivoting** searches the whole trailing block for the largest entry and swaps
> columns too. It's more robust, but the `O(n^2)` search per step makes it rarely worth it.

## Detecting singular matrices

If every candidate in the pivot column is zero, the matrix is **singular** (no unique solution). In
floating point, a mathematically singular matrix rarely produces an exact zero; rounding leaves something
like `3e-17`. So compare against a **tolerance**:

```cpp
if (std::fabs(a(r, k)) < tol) { /* singular (or so close that the answer is meaningless) */ }
```

A fixed `tol` like `1e-9` is fine when the entries are of order 1. For general matrices, scale it:
`tol = n * eps * max|A(i, j)|` with `eps = 2.2e-16` is a common choice. A matrix that passes the test can
still be **ill-conditioned**, so the answer is unreliable for a different reason. The next lesson
measures that.

## LU decomposition: eliminate once, solve many times

The multipliers are exactly the information needed to replay the elimination on a new `b`. Store each
`l = A(i, k) / A(k, k)` in the position it just zeroed. When elimination ends, the array holds two
triangular matrices:

- `U`: the upper triangle including the diagonal (the eliminated matrix),
- `L`: the strict lower triangle (the multipliers), with an implied unit diagonal,

and, with the row swaps recorded in a permutation `P`, they satisfy **`PA = LU`**.

```cpp run
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <numeric>
#include <utility>
#include <vector>

struct LU {
    std::size_t n;
    std::vector<double> a;          // L (strict lower, unit diagonal implied) and U, row-major
    std::vector<std::size_t> perm;  // row i of PA is row perm[i] of A
    int sign = 1;                   // +1 or -1: parity of the row swaps
    bool singular = false;

    LU(std::vector<double> m, std::size_t size, double tol = 1e-12) : n(size), a(std::move(m)), perm(size) {
        std::iota(perm.begin(), perm.end(), std::size_t{0});
        for (std::size_t k = 0; k < n; ++k) {
            std::size_t p = k;                                // partial pivoting
            for (std::size_t r = k + 1; r < n; ++r)
                if (std::fabs(a[r * n + k]) > std::fabs(a[p * n + k])) p = r;
            if (std::fabs(a[p * n + k]) < tol) { singular = true; return; }
            if (p != k) {
                for (std::size_t j = 0; j < n; ++j) std::swap(a[k * n + j], a[p * n + j]);
                std::swap(perm[k], perm[p]);
                sign = -sign;
            }
            for (std::size_t i = k + 1; i < n; ++i) {
                const double l = a[i * n + k] / a[k * n + k];
                a[i * n + k] = l;                             // store the multiplier
                for (std::size_t j = k + 1; j < n; ++j) a[i * n + j] -= l * a[k * n + j];
            }
        }
    }

    std::vector<double> solve(const std::vector<double>& b) const {
        std::vector<double> y(n), x(n);
        for (std::size_t i = 0; i < n; ++i) {                 // L y = P b (forward substitution)
            double s = b[perm[i]];
            for (std::size_t j = 0; j < i; ++j) s -= a[i * n + j] * y[j];
            y[i] = s;                                         // unit diagonal: no division
        }
        for (std::size_t i = n; i-- > 0;) {                   // U x = y (back substitution)
            double s = y[i];
            for (std::size_t j = i + 1; j < n; ++j) s -= a[i * n + j] * x[j];
            x[i] = s / a[i * n + i];
        }
        return x;
    }

    double determinant() const {
        if (singular) return 0.0;
        double d = sign;
        for (std::size_t i = 0; i < n; ++i) d *= a[i * n + i];
        return d;
    }
};

int main() {
    const LU lu({2, 1, 1,
                 4, -6, 0,
                 -2, 7, 2}, 3);
    std::cout << std::fixed << std::setprecision(4);
    for (const auto& b : {std::vector<double>{5, -2, 9}, std::vector<double>{1, 0, 0}}) {
        for (double v : lu.solve(b)) std::cout << v << ' ';
        std::cout << '\n';
    }
    std::cout << "det = " << lu.determinant() << '\n';
}
```

```output
1.0000 1.0000 2.0000
0.7500 0.5000 -1.0000
det = -16.0000
```

Points worth noticing:

- **Factor once, solve many.** The factorization is `O(n^3)`; each additional right-hand side costs only
  two triangular solves, `O(n^2)`. Never redo elimination for every `b`.
- The update loop starts at `j = k + 1`: column `k` below the pivot now holds multipliers, not zeros.
- Swapping whole rows of the array swaps the already-stored multipliers too, which is exactly what keeps
  `PA = LU` consistent.
- `perm` is applied to `b` on the fly (`b[perm[i]]`) instead of physically permuting it.

## Determinants

Since `det(P) det(A) = det(L) det(U)`, `det(L) = 1` and `det(P) = ±1` (one sign flip per swap):

```
det(A) = sign * U(0,0) * U(1,1) * ... * U(n-1,n-1)
```

That's `O(n^3)`, compared to `O(n!)` for the cofactor expansion from school. Two practical warnings: the
product overflows or underflows quickly for large `n` (sum `log|U(i, i)|` instead if you need the
magnitude), and a tiny determinant does **not** mean "nearly singular": `0.1 * I` (the 100 x 100 identity
scaled by 0.1) has determinant `1e-100` and is perfectly conditioned.

:::quiz
Why does partial pivoting choose the entry with the **largest** absolute value in the column?

- [ ] It makes the determinant larger.
- [x] It keeps every multiplier `|l| <= 1`, so rounding errors in the pivot row aren't amplified.
- [ ] It is required for `L` to have a unit diagonal.
- [ ] It makes the algorithm `O(n^2)`.

A large multiplier scales the pivot row (and its rounding errors) up before subtracting it, which can wipe
out the information in the row being updated. With the largest pivot, `|l| = |A(i, k)| / |A(k, k)| <= 1`.
:::

:::quiz
You have to solve `Ax = b` for 1000 different vectors `b` with the same `500 x 500` matrix `A`. What's the
right approach?

- [ ] Run Gaussian elimination 1000 times.
- [ ] Compute `A^-1` once and multiply it by each `b`.
- [x] Compute the LU factorization once, then do two triangular solves per `b`.

LU costs `2n^3/3` once plus `2n^2` per right-hand side. Computing the inverse costs about three times as
much as the factorization and is less accurate (next lesson); multiplying by it is also `2n^2` per `b`.
:::

:::exercise Back substitution {easy}
Solve an **upper triangular** system `Ux = b` by back substitution.

**Input:** `n`, then `n` rows of `n` numbers (the matrix; entries below the diagonal are `0`, diagonal
entries are nonzero), then the `n` entries of `b`.
**Output:** the solution `x`, each value with exactly 6 digits after the decimal point, separated by spaces.

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    // read U and b, solve from the last row upward, print x with std::fixed << std::setprecision(6)
}
```

```cpp solution
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<double> u(n * n), b(n), x(n);
    for (auto& v : u) std::cin >> v;
    for (auto& v : b) std::cin >> v;
    for (std::size_t i = n; i-- > 0;) {
        double s = b[i];
        for (std::size_t j = i + 1; j < n; ++j) s -= u[i * n + j] * x[j];
        x[i] = s / u[i * n + i];
    }
    std::cout << std::fixed << std::setprecision(6);
    for (std::size_t i = 0; i < n; ++i) std::cout << (i ? " " : "") << x[i];
    std::cout << '\n';
}
```

```hint
Start at the last row: `x[n-1] = b[n-1] / U(n-1, n-1)`. Row `i` then gives
`x[i] = (b[i] - sum over j > i of U(i, j) x[j]) / U(i, i)`.
```

```hint
Counting down with an unsigned index: `for (std::size_t i = n; i-- > 0;)` visits `n-1, ..., 0` and never
wraps around.
```

```stdin
3
2 1 1
0 -8 -2
0 0 1
5 -12 2
```

```expected
1.000000 1.000000 2.000000
```

```stdin
1
4
-3
```

```expected
-0.750000
```

```stdin
4
1 2 3 4
0 5 6 7
0 0 8 9
0 0 0 10
1 1 1 1
```

```expected hidden
0.472500 0.045000 0.012500 0.100000
```
:::

:::exercise Gaussian elimination with partial pivoting {medium}
Solve `Ax = b` with Gaussian elimination and **partial pivoting**, then back substitution. The matrix is
guaranteed to be non-singular, but its leading entries may be zero, so a solver without pivoting fails.

**Input:** `n` (`1 <= n <= 50`), then `n` rows of `n` numbers, then `b`.
**Output:** `x`, each value with 6 digits after the decimal point, separated by spaces.

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    // read A and b, eliminate with partial pivoting, back-substitute, print x
}
```

```cpp solution
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <utility>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<double> a(n * n), b(n), x(n);
    for (auto& v : a) std::cin >> v;
    for (auto& v : b) std::cin >> v;
    for (std::size_t k = 0; k < n; ++k) {
        std::size_t p = k;
        for (std::size_t r = k + 1; r < n; ++r)
            if (std::fabs(a[r * n + k]) > std::fabs(a[p * n + k])) p = r;
        if (p != k) {
            for (std::size_t j = 0; j < n; ++j) std::swap(a[k * n + j], a[p * n + j]);
            std::swap(b[k], b[p]);
        }
        for (std::size_t i = k + 1; i < n; ++i) {
            const double l = a[i * n + k] / a[k * n + k];
            for (std::size_t j = k; j < n; ++j) a[i * n + j] -= l * a[k * n + j];
            b[i] -= l * b[k];
        }
    }
    for (std::size_t i = n; i-- > 0;) {
        double s = b[i];
        for (std::size_t j = i + 1; j < n; ++j) s -= a[i * n + j] * x[j];
        x[i] = s / a[i * n + i];
    }
    std::cout << std::fixed << std::setprecision(6);
    for (std::size_t i = 0; i < n; ++i) std::cout << (i ? " " : "") << x[i];
    std::cout << '\n';
}
```

```hint
For column `k`, scan rows `k..n-1` for the largest `std::fabs(A(r, k))`, then swap that row with row `k`
in **both** `A` and `b`.
```

```hint
After the swap, eliminate below the pivot exactly as without pivoting. Back substitution doesn't change.
```

```stdin
3
2 1 1
4 -6 0
-2 7 2
5 -2 9
```

```expected
1.000000 1.000000 2.000000
```

```stdin
3
0 2 1
1 0 0
3 1 0
3 1 5
```

```expected
1.000000 2.000000 -1.000000
```

```stdin
1
-0.5
2
```

```expected hidden
-4.000000
```

```stdin
4
0 0 0 1
0 0 2 0
0 3 0 0
4 0 0 0
1 2 3 4
```

```expected hidden
1.000000 1.000000 1.000000 1.000000
```

```checks
must fabs|abs :: Pick the pivot by absolute value.
must swap :: Swap the pivot row into place.
```
:::

:::exercise Determinant from LU {medium}
Compute the determinant of an integer matrix using elimination with partial pivoting:
`det = (-1)^(number of row swaps) * product of the pivots`. If a whole pivot column (on and below the
diagonal) is exactly zero, the determinant is `0`. Since the true determinant is an integer, print the
floating-point result **rounded to the nearest integer** (`std::llround`).

**Input:** `n` (`1 <= n <= 8`), then `n` rows of `n` integers with `|a| <= 9`.
**Output:** the determinant, as an integer.

```cpp starter
#include <cmath>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    // read A as doubles, eliminate with partial pivoting, track the sign, print std::llround(det)
}
```

```cpp solution
#include <cmath>
#include <cstddef>
#include <iostream>
#include <utility>
#include <vector>

double determinant(std::vector<double> a, std::size_t n) {
    double det = 1.0;
    for (std::size_t k = 0; k < n; ++k) {
        std::size_t p = k;
        for (std::size_t r = k + 1; r < n; ++r)
            if (std::fabs(a[r * n + k]) > std::fabs(a[p * n + k])) p = r;
        if (a[p * n + k] == 0.0) return 0.0;
        if (p != k) {
            for (std::size_t j = 0; j < n; ++j) std::swap(a[k * n + j], a[p * n + j]);
            det = -det;
        }
        det *= a[k * n + k];
        for (std::size_t i = k + 1; i < n; ++i) {
            const double l = a[i * n + k] / a[k * n + k];
            for (std::size_t j = k; j < n; ++j) a[i * n + j] -= l * a[k * n + j];
        }
    }
    return det;
}

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<double> a(n * n);
    for (auto& v : a) std::cin >> v;
    std::cout << std::llround(determinant(a, n)) << '\n';
}
```

```hint
Every row swap flips the sign of the determinant. Multiply the pivots into the running product as you go.
```

```hint
Rounding matters: elimination on a singular integer matrix usually ends with a pivot like `1e-16`, not
`0`, and the product then is a tiny number that `std::llround` turns into `0`.
```

```stdin
3
2 1 1
4 -6 0
-2 7 2
```

```expected
-16
```

```stdin
2
0 1
1 0
```

```expected
-1
```

```stdin
3
1 2 3
4 5 6
7 8 9
```

```expected hidden
0
```

```stdin
1
-7
```

```expected hidden
-7
```

```stdin
8
9 -9 9 -9 9 -9 9 -9
9 9 -9 -9 9 9 -9 -9
9 -9 -9 9 9 -9 -9 9
9 9 9 9 -9 -9 -9 -9
9 -9 9 -9 -9 9 -9 9
9 9 -9 -9 -9 -9 9 9
9 -9 -9 9 -9 9 9 -9
9 9 9 9 9 9 9 9
```

```expected hidden
-176319369216
```
:::
