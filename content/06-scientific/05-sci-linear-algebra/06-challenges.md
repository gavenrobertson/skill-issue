---
title: "Linear Algebra: Challenges"
summary: Hard problems that turn the module's pieces into real solvers, from an LU solver that detects singular systems and a CSR matrix service to conjugate gradient, a steady-state heat solver and multiple regression.
---

These are complete little numerical programs. Each one has a precise input and output specification, and
the hidden tests go after the classic failure modes: zero pivots, singular and badly scaled matrices,
`n = 1`, zero right-hand sides, duplicate sparse entries. Floating-point results are printed with a fixed
number of decimals that is far coarser than the rounding error of a correct implementation, so any sound
implementation of the specified algorithm passes; an unsound one (no pivoting, wrong stopping rule) doesn't.

One rule applies to every problem that prints decimals: **never print `-0.000...`**. When a value would
round to zero at the printed precision, print it as zero. A simple way: `if (std::fabs(v) < half_unit) v = 0.0;`
where `half_unit` is `5e-7` for 6 decimals, `5e-5` for 4, and so on.

## Warm-up: predict the output

:::quiz
`A = 0.5 * I` is the 1100 x 1100 identity scaled by one half. Its determinant is computed as the product of
the LU pivots:

```cpp
double det = 1.0;
for (int i = 0; i < 1100; ++i) det *= 0.5;        // the pivots are all 0.5
std::cout << det << ' ' << (det == 0.0 ? "singular" : "regular") << '\n';
```

- [ ] `9.09e-332 regular`
- [x] `0 singular`
- [ ] `inf regular`
- [ ] It doesn't compile.

`0.5^1100 = 2^-1100` is below the smallest positive `double` (`2^-1074`, a subnormal), so the product
**underflows to zero**, and a determinant test declares a perfectly conditioned matrix singular. Test
singularity with pivots against a scaled tolerance, and if you need the size of a determinant, sum
`log|pivot|` instead of multiplying.
:::

:::quiz
LU with partial pivoting is run on the permutation matrix `[[0, 0, 1], [0, 1, 0], [1, 0, 0]]`. How many row
swaps happen, and what is the determinant?

- [ ] 0 swaps, `det = 1`
- [x] 1 swap, `det = -1`
- [ ] 2 swaps, `det = 1`
- [ ] 3 swaps, `det = -1`

Column 0: the largest entry is in row 2, so rows 0 and 2 swap, which produces the identity. Columns 1 and 2
already have their largest entry on the diagonal. One swap means the sign is `-1`, and the pivots are all
`1`, so `det = -1`.
:::

## Problems

:::exercise LU solver with singular detection {hard}
Write a solver that factors `PA = LU` **once** with partial pivoting and then solves `Ax = b` for several
right-hand sides.

The matrix is **singular** (for this problem) if at some step the chosen pivot satisfies
`|pivot| <= 1e-9 * maxabs`, where `maxabs` is the largest absolute entry of the **original** `A`. (A
relative tolerance: multiplying `A` by `10^-12` must not change the verdict. An all-zero matrix is singular.)

**Input:** `n q` (`1 <= n <= 100`, `1 <= q <= 10`), then `n` rows of `n` numbers, then `q` lines, each a
right-hand side of `n` numbers.
**Output:** `singular` (one line) if `A` is singular; otherwise `q` lines, the solutions in input order,
each value with 6 digits after the decimal point, separated by spaces (no `-0.000000`).

```cpp starter
#include <iostream>

int main() {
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

class LuSolver {
public:
    LuSolver(std::vector<double> a, std::size_t n) : n_(n), lu_(std::move(a)), perm_(n) {
        std::iota(perm_.begin(), perm_.end(), std::size_t{0});
        double maxabs = 0;
        for (double v : lu_) maxabs = std::max(maxabs, std::fabs(v));
        const double tol = 1e-9 * maxabs;
        for (std::size_t k = 0; k < n_; ++k) {
            std::size_t p = k;
            for (std::size_t r = k + 1; r < n_; ++r)
                if (std::fabs(at(r, k)) > std::fabs(at(p, k))) p = r;
            if (std::fabs(at(p, k)) <= tol) {
                singular_ = true;
                return;
            }
            if (p != k) {
                for (std::size_t j = 0; j < n_; ++j) std::swap(at(k, j), at(p, j));
                std::swap(perm_[k], perm_[p]);
            }
            for (std::size_t i = k + 1; i < n_; ++i) {
                const double l = at(i, k) / at(k, k);
                at(i, k) = l;
                for (std::size_t j = k + 1; j < n_; ++j) at(i, j) -= l * at(k, j);
            }
        }
    }

    bool singular() const { return singular_; }

    std::vector<double> solve(const std::vector<double>& b) const {
        std::vector<double> y(n_), x(n_);
        for (std::size_t i = 0; i < n_; ++i) {
            double s = b[perm_[i]];
            for (std::size_t j = 0; j < i; ++j) s -= at(i, j) * y[j];
            y[i] = s;
        }
        for (std::size_t i = n_; i-- > 0;) {
            double s = y[i];
            for (std::size_t j = i + 1; j < n_; ++j) s -= at(i, j) * x[j];
            x[i] = s / at(i, i);
        }
        return x;
    }

private:
    double& at(std::size_t i, std::size_t j) { return lu_[i * n_ + j]; }
    double at(std::size_t i, std::size_t j) const { return lu_[i * n_ + j]; }

    std::size_t n_;
    std::vector<double> lu_;
    std::vector<std::size_t> perm_;
    bool singular_ = false;
};

int main() {
    std::size_t n, q;
    std::cin >> n >> q;
    std::vector<double> a(n * n);
    for (auto& v : a) std::cin >> v;
    const LuSolver solver(a, n);
    if (solver.singular()) {
        std::cout << "singular\n";
        return 0;
    }
    std::cout << std::fixed << std::setprecision(6);
    for (std::size_t t = 0; t < q; ++t) {
        std::vector<double> b(n);
        for (auto& v : b) std::cin >> v;
        const std::vector<double> x = solver.solve(b);
        for (std::size_t i = 0; i < n; ++i) std::cout << (i ? " " : "") << (std::fabs(x[i]) < 5e-7 ? 0.0 : x[i]);
        std::cout << '\n';
    }
}
```

```hint
Record the row swaps in a permutation vector and apply it to each `b` (`b[perm[i]]`) during forward
substitution. The multipliers live in the strict lower triangle, so `L` has an implied unit diagonal.
```

```hint
Compute `maxabs` before factoring. With an absolute tolerance like `1e-9`, a matrix whose entries are all
around `1e-12` is wrongly called singular; with the relative one it isn't.
```

```hint
You can stop factoring as soon as a pivot fails the test: the answer is `singular` no matter what follows,
and you mustn't divide by that pivot.
```

```stdin
3 2
2 1 1
4 -6 0
-2 7 2
5 -2 9
1 0 0
```

```expected
1.000000 1.000000 2.000000
0.750000 0.500000 -1.000000
```

```stdin
3 1
0 2 1
1 0 0
3 1 0
3 1 5
```

```expected
1.000000 2.000000 -1.000000
```

```stdin
3 1
0.1 0.2 0.3
0.4 0.5 0.6
0.5 0.7 0.9
1 2 3
```

```expected hidden
singular
```

```stdin
1 2
0
1
2
```

```expected hidden
singular
```

```stdin
1 1
-4
2
```

```expected hidden
-0.500000
```

```stdin
2 1
2e-12 1e-12
1e-12 3e-12
1e-12 2e-12
```

```expected hidden
0.200000 0.600000
```

```stdin
2 1
1 1
1 1.000001
2 2.000001
```

```expected hidden
1.000000 1.000000
```

```stdin
3 1
0 0 0
0 0 0
0 0 0
1 2 3
```

```expected hidden
singular
```

```stdin
40 3
2 1 -3 -5 0 7 8 -7 0 -6 -6 3 2 0 2 6 8 9 5 -2 9 -5 -1 -9 8 -9 -152 -5 -2 6 -8 -9 -9 -3 4 -2 7 -2 0 -8
8 5 -3 -3 1 9 -1 -8 -3 8 -4 2 -6 4 2 -5 0 -4 -9 8 -5 4 -6 -9 8 5 1 -7 6 -5 2 -9 -8 2 6 -1 9 160 1 8
-2 -1 -9 -3 -2 9 -7 7 2 4 9 0 -2 -6 2 8 8 5 -8 -1 7 -9 -5 4 -8 5 -9 -3 -3 -6 -4 5 5 6 6 -151 7 -7 -9 5
-6 -7 8 -4 -7 -3 -9 5 8 2 6 4 9 3 7 -181 -9 0 5 -2 8 -6 -5 0 6 -7 -1 3 1 -5 -5 8 -7 6 -2 -7 4 9 -2 -1
1 -7 6 0 -9 -6 6 2 -3 1 3 -5 0 6 -7 9 -6 0 4 1 -7 7 4 172 -2 4 -2 -1 -7 -5 -1 -6 8 6 4 -4 8 3 -2 -7
5 7 -3 -7 1 -3 -6 8 2 -7 -4 -2 3 -9 -8 4 -8 0 -3 3 3 -4 -6 3 -3 -3 -5 3 5 -5 4 -9 -1 5 7 -3 192 -7 -2 4
3 -2 6 -6 -9 -3 -4 -6 -7 1 -5 2 -6 9 5 1 -4 8 9 -6 2 -6 174 -3 -3 1 2 -4 5 -7 -2 3 8 5 3 -9 -6 2 -5 -9
-8 -5 2 4 -1 -9 -2 7 4 -5 2 -3 1 2 -9 -4 9 -156 -6 -1 7 -4 -5 5 4 4 -6 1 1 5 -2 5 4 -4 5 -8 -4 8 6 6
2 -9 2 3 -1 4 -170 8 2 -8 8 0 -6 0 8 7 1 9 0 2 -5 4 4 9 8 2 5 -5 -4 3 9 6 -3 -5 -7 2 -9 3 -6 1
-6 -5 -3 5 -6 5 -2 -5 -2 -4 -7 5 -1 5 -4 6 -6 0 9 -1 2 -8 8 8 -6 -3 -9 1 9 9 6 6 7 176 1 -8 0 -5 7 4
7 -2 0 -7 9 0 -7 3 0 4 -6 -4 2 4 -7 1 -3 2 -6 5 1 -6 6 1 -8 5 -8 -2 0 0 -1 5 7 7 2 7 7 -7 7 176
-7 -3 -8 8 -6 3 -7 -1 -8 9 -173 -6 3 -5 -9 4 -7 1 6 6 2 2 -8 -5 0 -5 9 7 0 8 8 -2 -1 -7 8 -2 -1 0 7 -5
-4 -2 -6 8 -6 -7 8 3 4 -6 -1 0 8 5 4 -8 -3 7 -5 3 -4 -3 1 7 -7 -5 0 -8 5 0 5 8 198 7 -1 0 -4 -1 5 6
-2 -8 -3 0 2 -6 -7 4 1 3 8 -9 0 -5 9 -9 -157 -5 -9 -8 4 -1 -6 3 8 -5 1 -7 0 -4 -5 -1 6 1 0 -8 -7 8 8 -9
-4 -2 -7 9 9 8 4 4 -2 4 6 7 -2 0 4 -1 -7 1 -4 4 -9 -179 -6 0 9 8 9 -4 4 -3 1 -6 1 -7 -8 6 -5 7 -7 1
8 3 -4 1 -1 -6 4 1 -6 0 -7 0 1 4 4 -7 -7 0 -7 -4 -8 -6 7 4 -6 5 4 -7 -2 4 -9 156 8 0 -6 7 1 2 -7 5
9 -2 8 -6 -7 9 -7 -8 -7 5 0 7 8 -7 -1 -6 3 0 -1 5 0 0 -9 1 7 6 5 3 -5 161 -1 1 -3 5 -7 -5 2 -7 4 5
-5 -7 -9 -5 2 -9 -9 -1 8 5 3 7 -7 -8 -3 -3 5 -9 6 7 -7 -1 6 7 -171 -8 -4 3 7 4 9 9 -8 -3 -9 4 4 4 3 -9
-3 -157 0 -9 2 4 -4 -5 -1 -7 1 0 9 -9 1 -7 0 2 0 6 1 -4 6 6 -4 -8 -1 -9 2 3 -9 8 4 2 3 9 -9 5 -8 -4
-3 -5 6 -4 7 5 9 2 -9 -5 4 -1 9 6 7 8 -3 8 -2 -4 4 8 -1 1 0 -6 -3 -1 4 2 -153 -1 6 -7 -6 -6 1 -6 -6 0
2 -5 0 -3 -8 -9 6 -4 0 4 0 4 9 5 1 7 7 1 -9 -4 9 6 -9 8 6 5 2 -8 -2 8 -9 6 -6 -3 176 -4 7 -2 3 -6
4 -1 -9 5 -8 5 4 -4 -8 -8 8 7 9 2 -170 -7 -2 6 -7 6 -8 -2 -8 6 3 -8 -8 -1 4 5 0 -8 -8 -3 -4 7 3 -3 8 -2
-194 2 7 -9 5 -2 -8 -4 -6 2 6 -2 3 8 -6 9 -2 -9 -3 4 -1 -4 3 -4 -7 -5 5 -5 -5 -9 -9 -3 -3 -4 -4 0 1 -3 8 -3
2 6 0 -7 4 -195 9 7 4 0 8 -1 -9 -3 -4 9 5 -4 -2 -4 -8 6 -2 -4 -8 -5 -6 1 -4 6 -3 8 -8 4 5 2 3 -7 9 -3
4 -5 -8 167 6 1 -3 -5 9 -5 4 -6 -4 4 2 -5 -8 4 0 -5 5 -4 7 5 6 1 6 -1 0 6 3 -5 -6 3 8 -4 6 1 -4 -7
-5 4 -8 -3 -9 -8 9 -2 6 2 3 5 -3 -3 -1 -3 0 8 180 2 -2 2 2 -2 -8 6 3 2 -5 -5 -2 6 3 -8 -6 -4 3 -6 0 -3
6 8 -7 -3 3 -9 -6 7 9 -4 3 -9 1 -9 0 7 3 7 6 169 3 5 9 8 -8 8 -5 4 2 9 -9 7 -3 0 0 -7 -9 -7 2 9
-1 -4 0 -2 -8 6 -8 2 2 1 -8 -9 5 -191 -5 -6 1 0 5 -2 -4 -8 -3 -9 9 -2 -7 3 2 0 -4 5 2 0 -7 5 -4 -2 -4 -3
5 3 -4 -5 -9 1 -7 9 -8 -7 -6 -196 5 -2 3 5 6 1 -6 7 -9 8 3 -8 -5 4 -2 -6 -7 6 -3 -5 3 2 -2 0 1 2 3 3
3 4 8 5 -9 -2 6 0 -6 7 -7 8 6 -2 -7 1 -6 -7 1 4 -4 1 2 -8 0 -6 7 -7 -7 -8 6 7 6 -3 5 0 -5 4 -193 5
-9 4 9 0 6 0 -5 -4 6 160 6 1 8 -5 4 9 8 -8 -7 -2 -1 -7 -7 -9 1 4 -7 3 6 -8 -6 -6 -2 -6 -5 0 5 -5 -4 -4
-2 5 179 7 2 7 -1 5 -6 9 2 0 -8 4 -7 -3 1 7 2 -5 1 -1 8 -7 0 1 0 -4 -7 -5 0 6 -4 -8 -7 8 3 -8 -2 2
-9 -1 -2 -7 -8 -7 0 2 8 -3 6 7 -7 -6 -2 1 8 4 3 -9 199 3 -4 7 -3 1 3 1 -6 8 2 -2 -6 -3 0 0 -1 -7 -4 -7
-8 -7 -6 1 -5 2 1 -1 -1 6 -5 -6 -1 -1 -9 -1 3 -4 -2 -1 9 5 -4 -5 9 -8 2 8 189 -9 5 -8 6 -8 -9 9 4 -6 4 7
7 8 7 2 -162 2 9 -8 0 2 8 -1 6 -1 0 1 -4 9 -9 6 8 -1 1 -1 5 0 7 2 2 -1 2 4 2 -4 5 2 1 7 -5 7
-5 0 0 6 6 7 -6 -9 -169 0 0 8 1 0 7 -9 5 2 2 9 -5 -8 -9 -1 8 5 -6 8 -3 -9 4 4 9 6 3 6 3 -3 0 5
9 3 4 4 -2 6 0 167 3 3 -4 -1 0 6 -1 4 -9 1 0 6 0 -5 6 -9 -6 5 -2 0 -8 -5 3 -9 6 8 8 -1 -2 6 -8 -2
3 2 -9 8 0 5 5 -6 -6 2 9 7 -1 9 3 3 0 -4 9 -7 5 -8 -3 7 3 -6 7 152 8 2 4 -5 5 2 -7 6 -9 9 9 -3
-5 0 -3 4 -7 2 -3 3 4 -3 -1 -5 6 2 0 -9 -6 -4 5 -7 -7 3 -8 4 -5 158 -9 6 1 5 -5 5 -2 -7 2 -9 -9 -4 4 -7
2 0 4 2 7 -8 9 9 -3 -4 3 -7 157 -8 -8 -4 -3 -3 -8 6 6 2 -9 4 6 0 4 1 5 5 -6 -3 -5 -4 -7 2 3 6 -5 8
17 38 15 22 0 9 29 9 -46 -28 -4 10 -10 29 -39 -36 6 -16 -3 50 -7 30 -36 -1 1 7 -17 -34 -32 45 43 19 8 -5 -15 -27 -28 2 -49 37
1 -10 -18 -26 29 -31 5 28 16 8 -35 -14 -2 -46 -26 -26 34 1 -19 38 13 24 35 14 -47 -36 49 20 -11 -38 -7 -7 28 -6 -30 -49 -45 -25 13 -46
-16 10 17 -24 -45 -22 -8 50 -10 -22 -3 8 -48 -46 39 -35 47 -26 -37 38 -11 -35 -19 -42 31 -36 48 44 24 -6 50 -7 -18 2 -29 49 -16 -11 -42 0
```

```expected hidden
0.212339 0.022372 0.111650 -0.013367 0.135674 -0.019498 0.212838 -0.205964 0.100775 0.275735 -0.076332 0.133816 0.203077 0.165903 -0.178331 -0.100553 -0.193286 -0.089939 0.050970 -0.064181 0.075073 0.219499 0.165168 -0.032435 0.069428 -0.306784 -0.055810 0.002301 -0.037179 0.040372 -0.282112 -0.259210 -0.018158 -0.138588 -0.064936 -0.191470 0.065886 0.209127 -0.196555 0.001283
-0.142543 0.185943 -0.004557 -0.294503 0.161720 -0.020991 -0.108720 -0.233101 0.277202 -0.082585 0.039673 0.068556 -0.303608 -0.134601 -0.161901 0.083667 0.311859 -0.154739 -0.205700 0.234025 0.083496 0.126493 0.067849 0.198503 0.048942 0.114422 0.027422 -0.144835 -0.013203 0.214140 -0.307046 -0.142645 0.034575 0.077071 0.035581 0.135994 -0.164657 -0.076472 0.136397 -0.224511
0.139650 0.243778 -0.046292 0.214271 0.195375 0.228764 0.028253 -0.087626 -0.291158 0.254698 -0.011825 -0.089325 -0.046466 -0.238519 0.232961 0.074632 0.320979 -0.364819 -0.143444 0.303678 -0.041905 -0.173738 0.013645 -0.187544 0.143847 -0.221837 0.183103 -0.112817 0.012602 0.243882 -0.267806 -0.228766 -0.191412 -0.073970 -0.058748 -0.129277 -0.091243 -0.032488 0.042354 0.020778
```
:::

:::exercise CSR matrix service {hard}
Build a sparse matrix in CSR format from triplets and answer queries about it.

The triplets come in any order and may repeat a position; repeated entries are **added**. A position whose
total is `0` is **not stored**. Within each row, store the entries in increasing column order.

**Input:** `rows cols t` (`1 <= rows, cols <= 10^5`, `0 <= t <= 2 * 10^5`), then `t` triplets `i j v`
(0-based, `|v| <= 10^6`), then queries until the end of input:

| Query | Output |
| --- | --- |
| `nnz` | the number of stored entries |
| `get i j` | the value at `(i, j)` (`0` if not stored) |
| `row i` | the stored entries of row `i` as `j:v` separated by spaces, or `empty` |
| `mul x_0 ... x_{cols-1}` | `y = A x`: `rows` integers separated by spaces |
| `tmul x_0 ... x_{rows-1}` | `z = A^T x`: `cols` integers separated by spaces |

All vector entries satisfy `|x| <= 10^6`, and all results fit in a `long long`. `get` should take
`O(log(row length))` time (binary search the row).

```cpp starter
#include <iostream>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <string>
#include <tuple>
#include <vector>

struct Csr {
    std::size_t rows = 0, cols = 0;
    std::vector<std::size_t> row_ptr, col_idx;
    std::vector<long long> values;

    long long get(std::size_t i, std::size_t j) const {
        const auto first = col_idx.begin() + static_cast<std::ptrdiff_t>(row_ptr[i]);
        const auto last = col_idx.begin() + static_cast<std::ptrdiff_t>(row_ptr[i + 1]);
        const auto it = std::lower_bound(first, last, j);
        return it != last && *it == j ? values[static_cast<std::size_t>(it - col_idx.begin())] : 0;
    }
};

Csr build(std::size_t rows, std::size_t cols, std::vector<std::tuple<std::size_t, std::size_t, long long>> ts) {
    std::sort(ts.begin(), ts.end(), [](const auto& a, const auto& b) {
        return std::tie(std::get<0>(a), std::get<1>(a)) < std::tie(std::get<0>(b), std::get<1>(b));
    });
    Csr m;
    m.rows = rows;
    m.cols = cols;
    m.row_ptr.assign(rows + 1, 0);
    for (std::size_t k = 0; k < ts.size();) {
        const std::size_t i = std::get<0>(ts[k]), j = std::get<1>(ts[k]);
        long long sum = 0;
        while (k < ts.size() && std::get<0>(ts[k]) == i && std::get<1>(ts[k]) == j) sum += std::get<2>(ts[k++]);
        if (sum != 0) {
            m.col_idx.push_back(j);
            m.values.push_back(sum);
            ++m.row_ptr[i + 1];
        }
    }
    for (std::size_t i = 0; i < rows; ++i) m.row_ptr[i + 1] += m.row_ptr[i];
    return m;
}

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::size_t rows, cols, t;
    std::cin >> rows >> cols >> t;
    std::vector<std::tuple<std::size_t, std::size_t, long long>> ts(t);
    for (auto& [i, j, v] : ts) std::cin >> i >> j >> v;
    const Csr a = build(rows, cols, std::move(ts));

    std::string q;
    while (std::cin >> q) {
        if (q == "nnz") {
            std::cout << a.values.size() << '\n';
        } else if (q == "get") {
            std::size_t i, j;
            std::cin >> i >> j;
            std::cout << a.get(i, j) << '\n';
        } else if (q == "row") {
            std::size_t i;
            std::cin >> i;
            if (a.row_ptr[i] == a.row_ptr[i + 1]) std::cout << "empty";
            for (std::size_t p = a.row_ptr[i]; p < a.row_ptr[i + 1]; ++p)
                std::cout << (p > a.row_ptr[i] ? " " : "") << a.col_idx[p] << ':' << a.values[p];
            std::cout << '\n';
        } else if (q == "mul") {
            std::vector<long long> x(cols);
            for (auto& v : x) std::cin >> v;
            for (std::size_t i = 0; i < rows; ++i) {
                long long sum = 0;
                for (std::size_t p = a.row_ptr[i]; p < a.row_ptr[i + 1]; ++p) sum += a.values[p] * x[a.col_idx[p]];
                std::cout << (i ? " " : "") << sum;
            }
            std::cout << '\n';
        } else if (q == "tmul") {
            std::vector<long long> x(rows), z(cols, 0);
            for (auto& v : x) std::cin >> v;
            for (std::size_t i = 0; i < rows; ++i)
                for (std::size_t p = a.row_ptr[i]; p < a.row_ptr[i + 1]; ++p) z[a.col_idx[p]] += a.values[p] * x[i];
            for (std::size_t j = 0; j < cols; ++j) std::cout << (j ? " " : "") << z[j];
            std::cout << '\n';
        }
    }
}
```

```hint
Sort the triplets by `(row, col)`. Then duplicates are adjacent: add each run up and store it only if the
sum is nonzero. Count entries per row as you go and prefix-sum the counts into `row_ptr`.
```

```hint
`A^T x` from CSR without building the transpose: for every stored `(i, j, v)`, do `z[j] += v * x[i]`
(a *scatter*, where `A x` is a *gather*).
```

```hint
With columns sorted inside each row, `std::lower_bound` over `col_idx[row_ptr[i] .. row_ptr[i+1])` finds
an entry in logarithmic time.
```

```stdin
4 4 7
2 1 7
0 0 10
1 0 3
2 2 8
0 3 -2
1 1 9
2 3 7
nnz
row 2
row 3
get 0 3
get 3 3
mul 1 2 3 4
tmul 1 1 1 1
```

```expected
7
1:7 2:8 3:7
empty
-2
0
2 21 66 0
13 16 8 5
```

```stdin
2 3 5
0 2 5
1 1 4
0 2 -5
1 1 1
1 0 -2
nnz
row 0
row 1
get 0 2
mul 1 10 100
tmul 3 -1
```

```expected
2
empty
0:-2 1:5
0
0 48
2 -5 0
```

```stdin
3 2 0
nnz
row 1
get 2 1
mul 5 6
tmul 1 2 3
```

```expected hidden
0
empty
0
0 0 0
0 0
```

```stdin
1 5 6
0 4 1000000
0 0 -1000000
0 4 1000000
0 2 3
0 2 -3
0 1 1
row 0
get 0 4
get 0 2
mul 1000000 1000000 1000000 1000000 1000000
tmul -1000000
nnz
```

```expected hidden
0:-1000000 1:1 4:2000000
2000000
0
1000001000000
1000000000000 -1000000 0 0 -2000000000000
3
```
:::

:::exercise Conjugate gradient {hard}
Solve a sparse **symmetric positive definite** system with the conjugate gradient method, exactly as
specified, and report the iteration count:

```
x = 0, r = b, p = r, rr = r·r, stop = tol * sqrt(b·b), k = 0
while sqrt(rr) > stop:
    q = A p
    pq = p·q
    if pq <= 0: report "breakdown at iteration k+1" and stop      (A is not positive definite)
    alpha = rr / pq
    x = x + alpha p
    r = r - alpha q
    rr_new = r·r
    p = r + (rr_new / rr) p
    rr = rr_new
    k = k + 1
```

The matrix is given as triplets `i j v` listing **every** nonzero (both `(i, j)` and `(j, i)`), with no
repeated positions; store it in CSR. Inputs are chosen so that CG either breaks down or converges within
`10n` iterations.

**Input:** `n t tol`, then `t` triplets, then `b` (`n` numbers). `1 <= n <= 1000`.
**Output:** `breakdown at iteration K`, or `iterations K` followed by a line with `x` (6 digits after the
decimal point, separated by spaces, no `-0.000000`).

```cpp starter
#include <iostream>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <tuple>
#include <vector>

struct Csr {
    std::size_t n = 0;
    std::vector<std::size_t> row_ptr, col_idx;
    std::vector<double> values;

    void multiply(const std::vector<double>& x, std::vector<double>& y) const {
        for (std::size_t i = 0; i < n; ++i) {
            double s = 0;
            for (std::size_t p = row_ptr[i]; p < row_ptr[i + 1]; ++p) s += values[p] * x[col_idx[p]];
            y[i] = s;
        }
    }
};

double dot(const std::vector<double>& a, const std::vector<double>& b) {
    double s = 0;
    for (std::size_t i = 0; i < a.size(); ++i) s += a[i] * b[i];
    return s;
}

int main() {
    std::size_t n, t;
    double tol;
    std::cin >> n >> t >> tol;
    std::vector<std::tuple<std::size_t, std::size_t, double>> ts(t);
    for (auto& [i, j, v] : ts) std::cin >> i >> j >> v;
    std::sort(ts.begin(), ts.end());
    Csr a;
    a.n = n;
    a.row_ptr.assign(n + 1, 0);
    for (const auto& [i, j, v] : ts) {
        ++a.row_ptr[i + 1];
        a.col_idx.push_back(j);
        a.values.push_back(v);
    }
    for (std::size_t i = 0; i < n; ++i) a.row_ptr[i + 1] += a.row_ptr[i];

    std::vector<double> b(n);
    for (auto& v : b) std::cin >> v;
    std::vector<double> x(n, 0.0), r = b, p = b, q(n);
    double rr = dot(r, r);
    const double stop = tol * std::sqrt(dot(b, b));
    int k = 0;
    while (std::sqrt(rr) > stop) {
        a.multiply(p, q);
        const double pq = dot(p, q);
        if (pq <= 0) {
            std::cout << "breakdown at iteration " << k + 1 << '\n';
            return 0;
        }
        const double alpha = rr / pq;
        for (std::size_t i = 0; i < n; ++i) {
            x[i] += alpha * p[i];
            r[i] -= alpha * q[i];
        }
        const double rr_new = dot(r, r);
        const double beta = rr_new / rr;
        for (std::size_t i = 0; i < n; ++i) p[i] = r[i] + beta * p[i];
        rr = rr_new;
        ++k;
    }
    std::cout << "iterations " << k << '\n' << std::fixed << std::setprecision(6);
    for (std::size_t i = 0; i < n; ++i) std::cout << (i ? " " : "") << (std::fabs(x[i]) < 5e-7 ? 0.0 : x[i]);
    std::cout << '\n';
}
```

```hint
Allocate `q` once and reuse it; the loop body is one SpMV, two dot products and three `axpy`-style updates.
```

```hint
If `b = 0`, the loop condition `sqrt(rr) > stop` is `0 > 0`, false: zero iterations and `x = 0`. Use `>`,
not `>=`.
```

```hint
The breakdown check has to come **before** dividing by `pq`.
```

```stdin
3 7 1e-10
0 0 4
0 1 1
1 0 1
1 1 3
1 2 1
2 1 1
2 2 2
1 2 3
```

```expected
iterations 3
0.222222 0.111111 1.444444
```

```stdin
30 88 1e-10
0 0 2
0 1 -1
1 1 2
1 0 -1
1 2 -1
2 2 2
2 1 -1
2 3 -1
3 3 2
3 2 -1
3 4 -1
4 4 2
4 3 -1
4 5 -1
5 5 2
5 4 -1
5 6 -1
6 6 2
6 5 -1
6 7 -1
7 7 2
7 6 -1
7 8 -1
8 8 2
8 7 -1
8 9 -1
9 9 2
9 8 -1
9 10 -1
10 10 2
10 9 -1
10 11 -1
11 11 2
11 10 -1
11 12 -1
12 12 2
12 11 -1
12 13 -1
13 13 2
13 12 -1
13 14 -1
14 14 2
14 13 -1
14 15 -1
15 15 2
15 14 -1
15 16 -1
16 16 2
16 15 -1
16 17 -1
17 17 2
17 16 -1
17 18 -1
18 18 2
18 17 -1
18 19 -1
19 19 2
19 18 -1
19 20 -1
20 20 2
20 19 -1
20 21 -1
21 21 2
21 20 -1
21 22 -1
22 22 2
22 21 -1
22 23 -1
23 23 2
23 22 -1
23 24 -1
24 24 2
24 23 -1
24 25 -1
25 25 2
25 24 -1
25 26 -1
26 26 2
26 25 -1
26 27 -1
27 27 2
27 26 -1
27 28 -1
28 28 2
28 27 -1
28 29 -1
29 29 2
29 28 -1
1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1
```

```expected
iterations 15
15.000000 29.000000 42.000000 54.000000 65.000000 75.000000 84.000000 92.000000 99.000000 105.000000 110.000000 114.000000 117.000000 119.000000 120.000000 120.000000 119.000000 117.000000 114.000000 110.000000 105.000000 99.000000 92.000000 84.000000 75.000000 65.000000 54.000000 42.000000 29.000000 15.000000
```

```stdin
2 4 1e-10
0 0 1
0 1 2
1 0 2
1 1 1
1 0
```

```expected hidden
breakdown at iteration 2
```

```stdin
3 3 1e-10
0 0 1
1 1 2
2 2 3
0 0 0
```

```expected hidden
iterations 0
0.000000 0.000000 0.000000
```

```stdin
1 1 1e-12
0 0 5
10
```

```expected hidden
iterations 1
2.000000
```

```stdin
5 5 1e-12
0 0 1
1 1 2
2 2 3
3 3 4
4 4 5
1 1 1 1 1
```

```expected hidden
iterations 5
1.000000 0.500000 0.333333 0.250000 0.200000
```

```stdin
36 156 1e-9
19 13 -1
20 20 4
18 19 -1
1 0 -1
15 14 -1
17 11 -1
13 12 -1
8 8 4
21 22 -1
12 6 -1
26 27 -1
10 4 -1
6 7 -1
27 26 -1
26 26 4
33 33 4
19 19 4
19 18 -1
24 30 -1
7 8 -1
25 26 -1
3 4 -1
6 0 -1
11 5 -1
29 29 4
32 33 -1
7 13 -1
28 29 -1
22 16 -1
0 6 -1
6 6 4
2 1 -1
29 23 -1
14 13 -1
30 31 -1
24 18 -1
31 32 -1
20 14 -1
13 14 -1
1 2 -1
24 24 4
0 0 4
21 20 -1
15 9 -1
18 18 4
8 2 -1
28 22 -1
19 25 -1
5 4 -1
9 3 -1
10 11 -1
6 12 -1
28 28 4
11 17 -1
9 8 -1
22 22 4
23 29 -1
28 34 -1
26 20 -1
7 7 4
35 29 -1
27 33 -1
4 5 -1
0 1 -1
5 5 4
20 26 -1
16 22 -1
35 35 4
3 3 4
16 10 -1
14 20 -1
2 8 -1
4 4 4
9 9 4
27 28 -1
18 12 -1
23 17 -1
3 2 -1
16 15 -1
25 24 -1
16 16 4
10 10 4
5 11 -1
28 27 -1
8 9 -1
29 35 -1
10 16 -1
7 6 -1
20 19 -1
12 18 -1
17 17 4
15 16 -1
10 9 -1
25 19 -1
26 25 -1
15 15 4
12 13 -1
30 24 -1
18 24 -1
30 30 4
13 7 -1
19 20 -1
34 35 -1
7 1 -1
14 15 -1
24 25 -1
1 7 -1
3 9 -1
11 11 4
4 3 -1
13 19 -1
16 17 -1
23 23 4
21 15 -1
12 12 4
13 13 4
22 21 -1
20 21 -1
32 26 -1
25 31 -1
26 32 -1
21 21 4
17 23 -1
35 34 -1
8 7 -1
25 25 4
23 22 -1
2 2 4
17 16 -1
2 3 -1
9 10 -1
34 34 4
33 32 -1
22 28 -1
29 28 -1
31 31 4
32 31 -1
9 15 -1
22 23 -1
34 28 -1
31 25 -1
33 27 -1
11 10 -1
14 14 4
32 32 4
15 21 -1
27 27 4
1 1 4
4 10 -1
33 34 -1
27 21 -1
21 27 -1
8 14 -1
31 30 -1
34 33 -1
14 8 -1
-3 0 3 -1 2 -2 1 -3 0 3 -1 2 -2 1 -3 0 3 -1 2 -2 1 -3 0 3 -1 2 -2 1 -3 0 3 -1 2 -2 1 -3
```

```expected hidden
iterations 16
-0.974138 -0.389735 0.656576 0.279471 0.645750 -0.177125 -0.506816 -1.241379 -0.263432 0.815557 0.480654 0.645750 -0.811748 -0.805533 -1.284483 -0.234463 0.815557 0.279471 0.065357 -0.884523 -0.834503 -1.284483 -0.263432 0.656576 -0.042302 0.036588 -0.884523 -0.805533 -1.241379 -0.389735 0.728849 -0.042302 0.065357 -0.811748 -0.506816 -0.974138
```
:::

:::exercise Steady-state temperature on a plate {hard}
A rectangular plate is divided into `R x C` cells. Some cells have a **fixed** temperature (heaters,
coolers, clamped edges); the others are **free**. In the steady state, every free cell's temperature is the
average of its neighbors (the discrete Laplace equation). Solve it with Gauss-Seidel:

- All free cells start at `0`.
- One **sweep** visits the free cells in row-major order (row 0 left to right, then row 1, ...) and replaces
  each value by the average of its existing up, down, left and right neighbors (in that order), using the
  current values (fixed or free). Neighbors outside the plate don't exist (insulated edge), so a corner
  cell averages 2 neighbors and an edge cell 3. A free cell with no neighbors at all keeps its value.
- `change` is the largest absolute change of any cell during the sweep. Stop after the first sweep with
  `change < tol`.

**Input:** `R C tol` (`1 <= R, C <= 30`), then `R` lines of `C` tokens: a number (a fixed cell) or `.` (a
free cell). Inputs are chosen to converge within `100000` sweeps.
**Output:** `converged after S sweeps`, then the `R` rows of temperatures with 2 digits after the decimal
point, separated by spaces (fixed cells too).

```cpp starter
#include <iostream>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int rows, cols;
    double tol;
    std::cin >> rows >> cols >> tol;
    std::vector<double> temp(static_cast<std::size_t>(rows * cols), 0.0);
    std::vector<bool> fixed(temp.size(), false);
    for (int i = 0; i < rows * cols; ++i) {
        std::string tok;
        std::cin >> tok;
        if (tok != ".") {
            fixed[static_cast<std::size_t>(i)] = true;
            temp[static_cast<std::size_t>(i)] = std::stod(tok);
        }
    }
    auto at = [&](int r, int c) -> double& { return temp[static_cast<std::size_t>(r * cols + c)]; };
    const int dr[4] = {-1, 1, 0, 0}, dc[4] = {0, 0, -1, 1};   // up, down, left, right
    int sweeps = 0;
    for (;;) {
        ++sweeps;
        double change = 0;
        for (int r = 0; r < rows; ++r)
            for (int c = 0; c < cols; ++c) {
                if (fixed[static_cast<std::size_t>(r * cols + c)]) continue;
                double sum = 0;
                int count = 0;
                for (int d = 0; d < 4; ++d) {
                    const int nr = r + dr[d], nc = c + dc[d];
                    if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
                    sum += at(nr, nc);
                    ++count;
                }
                if (count == 0) continue;
                const double v = sum / count;
                change = std::max(change, std::fabs(v - at(r, c)));
                at(r, c) = v;
            }
        if (change < tol) break;
    }
    std::cout << "converged after " << sweeps << " sweeps\n" << std::fixed << std::setprecision(2);
    for (int r = 0; r < rows; ++r) {
        for (int c = 0; c < cols; ++c) {
            const double v = at(r, c);
            std::cout << (c ? " " : "") << (std::fabs(v) < 0.005 ? 0.0 : v);
        }
        std::cout << '\n';
    }
}
```

```hint
Read each cell as a string token: `"."` means free, anything else goes through `std::stod`.
```

```hint
Gauss-Seidel updates in place, so cells to the left and above already hold this sweep's values. That's
intended: don't copy the grid.
```

```hint
A plate with no free cells, or whose free cells never change, converges after exactly 1 sweep
(`change = 0 < tol`).
```

```stdin
5 5 1e-6
100 100 100 100 100
0 . . . 0
0 . . . 0
0 . . . 0
0 0 0 0 0
```

```expected
converged after 25 sweeps
100.00 100.00 100.00 100.00 100.00
0.00 42.86 52.68 42.86 0.00
0.00 18.75 25.00 18.75 0.00
0.00 7.14 9.82 7.14 0.00
0.00 0.00 0.00 0.00 0.00
```

```stdin
4 6 1e-7
. . . . . .
. 80 . . . .
. . . . -20 .
. . . . . .
```

```expected
converged after 92 sweeps
66.29 64.05 45.86 27.07 12.58 6.64
68.53 80.00 46.47 22.77 4.01 0.71
59.29 55.99 37.23 13.53 -20.00 -8.53
53.36 47.42 32.93 14.14 -4.05 -6.29
```

```stdin
1 1 1e-6
.
```

```expected hidden
converged after 1 sweeps
0.00
```

```stdin
2 3 1e-6
1.5 -2 3
4 5 6.25
```

```expected hidden
converged after 1 sweeps
1.50 -2.00 3.00
4.00 5.00 6.25
```

```stdin
3 4 1e-9
. . . .
. . . .
. . . 10
```

```expected hidden
converged after 259 sweeps
10.00 10.00 10.00 10.00
10.00 10.00 10.00 10.00
10.00 10.00 10.00 10.00
```

```stdin
1 7 1e-8
0 . . . . . 60
```

```expected hidden
converged after 75 sweeps
0.00 10.00 20.00 30.00 40.00 50.00 60.00
```
:::

:::exercise Multiple linear regression {hard}
Fit `y ≈ c0 + c1 x1 + ... + ck xk` to `m` observations by least squares using the normal equations:
the design matrix `A` has rows `[1, x1, ..., xk]`; form `M = A^T A` and `v = A^T y`, and solve `M c = v`
with Gaussian elimination and partial pivoting.

The problem is **rank deficient** (the features don't determine a unique fit, e.g. one feature is a
multiple of another, or a feature is constant) if at some step `|pivot| <= 1e-9 * maxdiag`, where
`maxdiag` is the largest diagonal entry of the original `M`.

**Input:** `m k` (`1 <= m <= 1000`, `0 <= k <= 5`), then `m` lines with `k` feature values and then `y`.
**Output:** `rank deficient`, or two lines: the coefficients `c0 ... ck` and `rmse R`, where
`R = sqrt(sum of squared residuals / m)`. All numbers with 4 digits after the decimal point (no `-0.0000`).

```cpp starter
#include <iostream>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <optional>
#include <utility>
#include <vector>

std::optional<std::vector<double>> solve(std::vector<double> a, std::vector<double> b) {
    const std::size_t n = b.size();
    double maxdiag = 0;
    for (std::size_t i = 0; i < n; ++i) maxdiag = std::max(maxdiag, a[i * n + i]);
    for (std::size_t k = 0; k < n; ++k) {
        std::size_t p = k;
        for (std::size_t r = k + 1; r < n; ++r)
            if (std::fabs(a[r * n + k]) > std::fabs(a[p * n + k])) p = r;
        if (std::fabs(a[p * n + k]) <= 1e-9 * maxdiag) return std::nullopt;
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

double clean(double v) { return std::fabs(v) < 5e-5 ? 0.0 : v; }

int main() {
    std::size_t m, k;
    std::cin >> m >> k;
    const std::size_t n = k + 1;
    std::vector<std::vector<double>> rows(m, std::vector<double>(n));
    std::vector<double> y(m), ata(n * n, 0.0), aty(n, 0.0);
    for (std::size_t i = 0; i < m; ++i) {
        rows[i][0] = 1.0;
        for (std::size_t j = 1; j < n; ++j) std::cin >> rows[i][j];
        std::cin >> y[i];
        for (std::size_t r = 0; r < n; ++r) {
            for (std::size_t c = 0; c < n; ++c) ata[r * n + c] += rows[i][r] * rows[i][c];
            aty[r] += rows[i][r] * y[i];
        }
    }
    const auto coef = solve(ata, aty);
    if (!coef) {
        std::cout << "rank deficient\n";
        return 0;
    }
    double sse = 0;
    for (std::size_t i = 0; i < m; ++i) {
        double pred = 0;
        for (std::size_t j = 0; j < n; ++j) pred += (*coef)[j] * rows[i][j];
        sse += (y[i] - pred) * (y[i] - pred);
    }
    std::cout << std::fixed << std::setprecision(4);
    for (std::size_t j = 0; j < n; ++j) std::cout << (j ? " " : "") << clean((*coef)[j]);
    std::cout << "\nrmse " << clean(std::sqrt(sse / static_cast<double>(m))) << '\n';
}
```

```hint
Store each design row `[1, x1, ..., xk]` (you need them again for the residuals) and accumulate
`M(r, c) += row[r] * row[c]` and `v(r) += row[r] * y`.
```

```hint
With `k = 0` the model is just `y ≈ c0`, and the least squares answer is the mean of `y`. With fewer
observations than coefficients, `M` is singular and your pivot test must catch it.
```

```stdin
6 2
1 1 6.1
2 1 8.0
3 2 12.9
4 3 17.2
5 3 18.8
6 5 25.1
```

```expected
1.9465 2.0921 2.1658
rmse 0.2682
```

```stdin
4 2
0 0 1
1 0 3
0 1 -1
1 1 1
```

```expected
1.0000 2.0000 -2.0000
rmse 0.0000
```

```stdin
4 2
1 2 5
2 4 7
3 6 9.5
4 8 11
```

```expected hidden
rank deficient
```

```stdin
3 0
2
4
9
```

```expected hidden
5.0000
rmse 2.9439
```

```stdin
2 2
1 5 3
2 7 4
```

```expected hidden
rank deficient
```

```stdin
5 1
3 1
3 2
3 3
3 4
3 5
```

```expected hidden
rank deficient
```

```stdin
5 1
-2 -3.9
-1 -2.1
0 0.2
1 1.8
2 4.1
```

```expected hidden
0.0200 1.9900
rmse 0.1463
```
:::
