---
title: Iterative Methods and Sparse Matrices
summary: Large systems from simulations are sparse; store them in CSR, multiply them in O(nnz), and solve them with Jacobi, Gauss-Seidel or the conjugate gradient method instead of O(n^3) elimination.
---

## Why another way to solve `Ax = b`?

Discretize the heat equation on a 1000 x 1000 grid and you get a system with `n = 10^6` unknowns. Each
equation couples a point to its 4 neighbors, so a row has 5 nonzeros out of a million. Such a matrix is
**sparse**.

- Dense storage would need `n^2 * 8 = 8 TB`. Sparse storage needs `5n` values: 40 MB.
- LU costs `2n^3/3 ≈ 7 * 10^17` flops, and elimination **fills in**: zeros become nonzeros, so even
  sparse-aware LU can run out of memory on big 3-D problems.
- An **iterative method** improves a guess `x` using nothing but products `A * v`, each costing
  `O(nnz)`. If it converges in a few hundred iterations, that's a few hundred times `5 * 10^6` flops.

## Storing sparse matrices: COO and CSR

The simplest format is a list of **triplets** `(row, col, value)`, called COO (coordinate). It's ideal
for building a matrix (append entries in any order) and poor for computing with it.

**CSR** (compressed sparse row) stores the nonzeros row by row in three arrays:

```
      | 10  0  0 -2 |       values  = [10, -2,  3,  9,  7,  8,  7]
  A = |  3  9  0  0 |       col_idx = [ 0,  3,  0,  1,  1,  2,  3]
      |  0  7  8  7 |       row_ptr = [ 0,  2,  4,  7,  7]
      |  0  0  0  0 |
```

Row `i`'s entries are `values[row_ptr[i] .. row_ptr[i+1])` with columns `col_idx[...]`. `row_ptr` has
`n + 1` entries, starts at `0`, ends at `nnz`, and an empty row has `row_ptr[i] == row_ptr[i+1]`.

The sparse matrix-vector product (SpMV) is then one pass over the nonzeros:

```cpp
for (std::size_t i = 0; i < n; ++i) {
    double sum = 0;
    for (std::size_t p = row_ptr[i]; p < row_ptr[i + 1]; ++p) sum += values[p] * x[col_idx[p]];
    y[i] = sum;
}
```

`values` and `col_idx` stream contiguously; `x[col_idx[p]]` is an indirect (gather) access, which is why
SpMV is memory-bound and benefits from orderings that keep column indices close together.

Building CSR from unsorted triplets is a **counting sort** by row:

1. count the entries of each row,
2. exclusive prefix sum of the counts gives `row_ptr`,
3. place each triplet at the next free slot of its row,
4. (optionally) sort each row by column and **merge duplicates** by adding them, which is the usual
   convention: finite element codes emit one triplet per element contribution.

> **Note:** **CSC** (compressed sparse column) is the same with rows and columns swapped. It's what
> column-oriented algorithms (sparse LU, `A^T x`) prefer. Libraries: Eigen's `SparseMatrix`, SuiteSparse,
> Intel MKL, PETSc.

```cpp run
#include <cstddef>
#include <iostream>
#include <vector>

struct Csr {
    std::size_t n = 0;
    std::vector<std::size_t> row_ptr, col_idx;
    std::vector<double> values;
};

struct Triplet { std::size_t row, col; double value; };

// Assumes no duplicate (row, col) pairs; keeps the input order within a row.
Csr from_triplets(std::size_t n, const std::vector<Triplet>& ts) {
    Csr m;
    m.n = n;
    m.row_ptr.assign(n + 1, 0);
    for (const auto& t : ts) ++m.row_ptr[t.row + 1];                  // 1. count
    for (std::size_t i = 0; i < n; ++i) m.row_ptr[i + 1] += m.row_ptr[i];   // 2. prefix sum
    m.col_idx.resize(ts.size());
    m.values.resize(ts.size());
    std::vector<std::size_t> next(m.row_ptr.begin(), m.row_ptr.end() - 1);
    for (const auto& t : ts) {                                          // 3. scatter
        m.col_idx[next[t.row]] = t.col;
        m.values[next[t.row]++] = t.value;
    }
    return m;
}

std::vector<double> operator*(const Csr& a, const std::vector<double>& x) {
    std::vector<double> y(a.n, 0.0);
    for (std::size_t i = 0; i < a.n; ++i) {
        double sum = 0;
        for (std::size_t p = a.row_ptr[i]; p < a.row_ptr[i + 1]; ++p) sum += a.values[p] * x[a.col_idx[p]];
        y[i] = sum;
    }
    return y;
}

int main() {
    const Csr a = from_triplets(4, {{2, 1, 7}, {0, 0, 10}, {1, 0, 3}, {2, 2, 8}, {0, 3, -2}, {1, 1, 9}, {2, 3, 7}});
    std::cout << "row_ptr:";
    for (auto v : a.row_ptr) std::cout << ' ' << v;
    std::cout << "\ny:";
    for (double v : a * std::vector<double>{1, 2, 3, 4}) std::cout << ' ' << v;
    std::cout << '\n';
}
```

```output
row_ptr: 0 2 4 7 7
y: 2 21 66 0
```

## Jacobi and Gauss-Seidel

Equation `i` reads `a_ii x_i + sum_{j != i} a_ij x_j = b_i`. Solve it for `x_i`, using the current guess
for the other unknowns:

```
Jacobi:        x_new[i] = (b[i] - sum_{j != i} a_ij * x_old[j]) / a_ii
Gauss-Seidel:  same, but use x_new[j] for j < i (already updated in this sweep)
```

- **Jacobi** needs two vectors and every `x_new[i]` is independent: trivially parallel.
- **Gauss-Seidel** updates in place and uses the freshest values, so it typically needs about **half** as
  many iterations. But each update depends on the previous one, so a sweep is sequential (parallel codes
  use a *red-black* ordering to split it into two independent half-sweeps).
- Both converge for any starting guess when `A` is **strictly diagonally dominant**
  (`|a_ii| > sum_{j != i} |a_ij|` for every row), and Gauss-Seidel also for any symmetric positive
  definite `A`. Otherwise they may diverge.

Stop when the update is small (`max_i |x_new[i] - x_old[i]| < tol`), or when the **relative residual**
`||b - Ax|| / ||b||` is small, and always cap the number of iterations so a divergent run terminates.

## The conjugate gradient method

For a **symmetric positive definite** (SPD) matrix, as produced by diffusion, elasticity and least
squares problems, the **conjugate gradient** method (CG) is the method of choice. It picks search
directions that are `A`-orthogonal to all previous ones, which in exact arithmetic reaches the solution in
at most `n` steps; in practice it gets close much sooner, after about `sqrt(kappa)` iterations.

```
x = 0, r = b, p = r, rr = r·r
repeat until sqrt(rr) <= tol * ||b||:
    q     = A p
    alpha = rr / (p·q)
    x     = x + alpha p
    r     = r - alpha q
    rr'   = r·r
    p     = r + (rr' / rr) p
    rr    = rr'
```

One mat-vec, two dot products and three vector updates per iteration, no matrix modification at all. Here
it is on the 1-D Poisson matrix (`2` on the diagonal, `-1` next to it), compared with Jacobi and Gauss-Seidel:

```cpp run
#include <cmath>
#include <cstddef>
#include <iostream>
#include <vector>

using Vec = std::vector<double>;
constexpr std::size_t N = 20;

// y = A x for the tridiagonal (-1, 2, -1) matrix
Vec apply(const Vec& x) {
    Vec y(N);
    for (std::size_t i = 0; i < N; ++i)
        y[i] = 2 * x[i] - (i > 0 ? x[i - 1] : 0.0) - (i + 1 < N ? x[i + 1] : 0.0);
    return y;
}
double dot(const Vec& a, const Vec& b) {
    double s = 0;
    for (std::size_t i = 0; i < N; ++i) s += a[i] * b[i];
    return s;
}

int main() {
    const Vec b(N, 1.0);
    const double tol = 1e-8;

    int jacobi = 0, seidel = 0;
    for (Vec x(N, 0.0);; ) {                     // Jacobi
        Vec next(N);
        double change = 0;
        for (std::size_t i = 0; i < N; ++i) {
            next[i] = (b[i] + (i > 0 ? x[i - 1] : 0.0) + (i + 1 < N ? x[i + 1] : 0.0)) / 2;
            change = std::max(change, std::fabs(next[i] - x[i]));
        }
        x = next;
        ++jacobi;
        if (change < tol) break;
    }
    for (Vec x(N, 0.0);; ) {                     // Gauss-Seidel, in place
        double change = 0;
        for (std::size_t i = 0; i < N; ++i) {
            const double v = (b[i] + (i > 0 ? x[i - 1] : 0.0) + (i + 1 < N ? x[i + 1] : 0.0)) / 2;
            change = std::max(change, std::fabs(v - x[i]));
            x[i] = v;
        }
        ++seidel;
        if (change < tol) break;
    }

    Vec x(N, 0.0), r = b, p = r;                  // conjugate gradient
    double rr = dot(r, r);
    const double stop = tol * std::sqrt(dot(b, b));
    int cg = 0;
    while (std::sqrt(rr) > stop) {
        const Vec q = apply(p);
        const double alpha = rr / dot(p, q);
        for (std::size_t i = 0; i < N; ++i) { x[i] += alpha * p[i]; r[i] -= alpha * q[i]; }
        const double rr_new = dot(r, r);
        for (std::size_t i = 0; i < N; ++i) p[i] = r[i] + (rr_new / rr) * p[i];
        rr = rr_new;
        ++cg;
    }
    std::cout << "Jacobi: " << jacobi << " iterations\n";
    std::cout << "Gauss-Seidel: " << seidel << " iterations\n";
    std::cout << "CG: " << cg << " iterations, x[0] = " << x[0] << " (exact 10)\n";
}
```

```output
Jacobi: 1601 iterations
Gauss-Seidel: 832 iterations
CG: 10 iterations, x[0] = 10 (exact 10)
```

Jacobi needs thousands of sweeps on this badly conditioned matrix, Gauss-Seidel half as many, and CG
finishes in at most `N/2 = 10` steps here (the symmetric right-hand side only excites half of the
eigenvectors). For harder problems CG is combined with a **preconditioner** `M ≈ A^-1` that's cheap to
apply (Jacobi scaling, incomplete Cholesky, multigrid), which reduces the effective condition number.

> **Pitfall:** CG requires `A` to be symmetric **and** positive definite. On a non-symmetric matrix it
> silently produces garbage or breaks down (`p·q` can be zero or negative). Use GMRES or BiCGSTAB for
> non-symmetric systems.

:::quiz
A CSR matrix has 6 rows and `row_ptr = [0, 2, 2, 5, 6, 6, 9]`. Which statement is true?

- [ ] Row 1 has 2 nonzeros.
- [x] Rows 1 and 4 are empty, and the matrix has 9 nonzeros.
- [ ] Row 5 has 0 nonzeros.
- [ ] The matrix has 6 nonzeros.

Row `i` has `row_ptr[i+1] - row_ptr[i]` entries: `2, 0, 3, 1, 0, 3`. The last entry of `row_ptr` is the
total number of nonzeros, 9.
:::

:::quiz
Why does Gauss-Seidel usually converge faster than Jacobi, and what does it cost?

- [x] It uses values already updated in the current sweep; the price is that a sweep is inherently sequential.
- [ ] It does fewer flops per sweep; the price is more memory.
- [ ] It works for any matrix; the price is more iterations.

Using fresher information typically halves the number of iterations, but `x[i]` depends on the new
`x[i-1]`, so the updates can't run independently. Jacobi needs a second vector but parallelizes perfectly.
:::

:::exercise Dense to CSR {easy}
Convert a dense matrix to CSR, keeping the nonzeros of each row in column order.

**Input:** `rows cols`, then the matrix (integers).
**Output:** three lines: `row_ptr:` followed by the `rows + 1` entries, `col_idx:` and `values:` followed
by the `nnz` entries (each item preceded by a single space; the `col_idx` and `values` lines have no
items when the matrix is all zeros).

```cpp starter
#include <iostream>
#include <vector>

int main() {
    std::size_t rows, cols;
    std::cin >> rows >> cols;
    // build row_ptr, col_idx and values, then print them
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    std::size_t rows, cols;
    std::cin >> rows >> cols;
    std::vector<std::size_t> row_ptr{0}, col_idx;
    std::vector<long long> values;
    for (std::size_t i = 0; i < rows; ++i) {
        for (std::size_t j = 0; j < cols; ++j) {
            long long v;
            std::cin >> v;
            if (v != 0) {
                col_idx.push_back(j);
                values.push_back(v);
            }
        }
        row_ptr.push_back(values.size());
    }
    std::cout << "row_ptr:";
    for (auto v : row_ptr) std::cout << ' ' << v;
    std::cout << "\ncol_idx:";
    for (auto v : col_idx) std::cout << ' ' << v;
    std::cout << "\nvalues:";
    for (auto v : values) std::cout << ' ' << v;
    std::cout << '\n';
}
```

```hint
`row_ptr` starts as `{0}`; after finishing row `i`, push the current number of stored nonzeros.
```

```stdin
4 4
10 0 0 -2
3 9 0 0
0 7 8 7
0 0 0 0
```

```expected
row_ptr: 0 2 4 7 7
col_idx: 0 3 0 1 1 2 3
values: 10 -2 3 9 7 8 7
```

```stdin
2 3
0 0 0
0 0 0
```

```expected
row_ptr: 0 0 0
col_idx:
values:
```

```stdin
1 5
0 -1 0 0 4
```

```expected hidden
row_ptr: 0 2
col_idx: 1 4
values: -1 4
```
:::

:::exercise Jacobi iterations {medium}
Run exactly `K` Jacobi iterations on `Ax = b`, starting from `x = 0`. Each iteration computes a **new**
vector from the old one:
`x_new[i] = (b[i] - sum_{j != i} A(i, j) * x_old[j]) / A(i, i)`. Diagonal entries are nonzero.

**Input:** `n K`, then `A` (`n` rows of `n` numbers), then `b`.
**Output:** `x` after `K` iterations, each value with 6 digits after the decimal point, separated by spaces.

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    int k;
    std::cin >> n >> k;
    // read A and b, iterate K times, print x
}
```

```cpp solution
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    int k;
    std::cin >> n >> k;
    std::vector<double> a(n * n), b(n), x(n, 0.0), next(n);
    for (auto& v : a) std::cin >> v;
    for (auto& v : b) std::cin >> v;
    for (int it = 0; it < k; ++it) {
        for (std::size_t i = 0; i < n; ++i) {
            double s = b[i];
            for (std::size_t j = 0; j < n; ++j)
                if (j != i) s -= a[i * n + j] * x[j];
            next[i] = s / a[i * n + i];
        }
        x.swap(next);
    }
    std::cout << std::fixed << std::setprecision(6);
    for (std::size_t i = 0; i < n; ++i) std::cout << (i ? " " : "") << x[i];
    std::cout << '\n';
}
```

```hint
Keep two vectors. Writing into `x` while you still read from it turns Jacobi into Gauss-Seidel, which
gives different numbers after a fixed number of iterations.
```

```stdin
3 1
4 -1 0
-1 4 -1
0 -1 4
15 10 10
```

```expected
3.750000 2.500000 2.500000
```

```stdin
3 25
4 -1 0
-1 4 -1
0 -1 4
15 10 10
```

```expected
4.910714 4.642857 3.660714
```

```stdin
2 0
2 1
1 3
5 5
```

```expected hidden
0.000000 0.000000
```

```stdin
4 7
10 -1 2 0
-1 11 -1 3
2 -1 10 -1
0 3 -1 8
6 25 -11 15
```

```expected hidden
0.998128 2.002307 -1.001972 1.003594
```
:::

:::exercise Gauss-Seidel until convergence {medium}
Solve `Ax = b` with Gauss-Seidel starting from `x = 0`. One sweep updates `x[0], x[1], ..., x[n-1]` **in
place**, each from the newest values:
`x[i] = (b[i] - sum_{j != i} A(i, j) * x[j]) / A(i, i)`. During the sweep, track
`change = max_i |x_new[i] - x_old[i]|`. After each sweep:

- if `change < tol`: print `converged after S sweeps`, then `x` on the next line (6 digits after the
  decimal point, separated by spaces), and stop;
- else if `change > 1e6`: print `diverged after S sweeps` and stop (no `x` line);
- else if this was sweep 1000: print `not converged after 1000 sweeps` and `x`, and stop.

`S` counts sweeps from 1.

**Input:** `n tol`, then `A`, then `b`.

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    double tol;
    std::cin >> n >> tol;
    // read A and b, sweep until the change is below tol
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    double tol;
    std::cin >> n >> tol;
    std::vector<double> a(n * n), b(n), x(n, 0.0);
    for (auto& v : a) std::cin >> v;
    for (auto& v : b) std::cin >> v;
    for (int sweep = 1;; ++sweep) {
        double change = 0;
        for (std::size_t i = 0; i < n; ++i) {
            double s = b[i];
            for (std::size_t j = 0; j < n; ++j)
                if (j != i) s -= a[i * n + j] * x[j];
            const double v = s / a[i * n + i];
            change = std::max(change, std::fabs(v - x[i]));
            x[i] = v;
        }
        if (change < tol) {
            std::cout << "converged after " << sweep << " sweeps\n";
            break;
        }
        if (change > 1e6) {
            std::cout << "diverged after " << sweep << " sweeps\n";
            return 0;
        }
        if (sweep == 1000) {
            std::cout << "not converged after 1000 sweeps\n";
            break;
        }
    }
    std::cout << std::fixed << std::setprecision(6);
    for (std::size_t i = 0; i < n; ++i) std::cout << (i ? " " : "") << x[i];
    std::cout << '\n';
}
```

```hint
Because the update is in place, `x[j]` for `j < i` already holds this sweep's values: that's the whole
difference from Jacobi.
```

```hint
Measure the change of each component **before** overwriting it, and reset `change` at the start of each sweep.
```

```stdin
3 1e-8
4 -1 0
-1 4 -1
0 -1 4
15 10 10
```

```expected
converged after 12 sweeps
4.910714 4.642857 3.660714
```

```stdin
4 1e-6
10 -1 2 0
-1 11 -1 3
2 -1 10 -1
0 3 -1 8
6 25 -11 15
```

```expected
converged after 8 sweeps
1.000000 2.000000 -1.000000 1.000000
```

```stdin
2 1e-6
1 2
3 1
1 1
```

```expected hidden
diverged after 9 sweeps
```

```stdin
1 1e-12
5
-10
```

```expected hidden
converged after 2 sweeps
-2.000000
```
:::
