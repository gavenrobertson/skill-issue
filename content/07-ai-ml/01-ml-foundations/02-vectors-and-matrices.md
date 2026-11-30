---
title: Vectors and Matrices in C++
summary: The linear algebra ML is written in, from intuition - vectors, dot products, norms and distances, matrices, matrix-vector and matrix-matrix products - and a tiny row-major Matrix type used for the rest of the track.
---

## Why linear algebra

Almost every ML computation is "multiply a lot of numbers by a lot of other numbers and add them up". A
linear model's prediction is a weighted sum of features; a neural network layer is thousands of weighted
sums at once; comparing two examples means combining their features pairwise. **Vectors** and
**matrices** are the notation (and the data structures) for doing this in bulk. You need very little theory:
the operations below, what they mean geometrically, and their shapes.

## Vectors

A **vector** is an ordered list of `d` numbers, like a feature vector `x = (x1, ..., xd)`. Think of it as a
point in `d`-dimensional space, or as an arrow from the origin to that point. Vectors of the same length
combine element by element:

- **addition**: `(1, 2) + (3, 5) = (4, 7)` (put the arrows head to tail);
- **scaling** by a number: `2 * (1, 2) = (2, 4)` (stretch the arrow).

The most important operation is the **dot product**, which multiplies matching elements and adds them up:

```
a · b = a1*b1 + a2*b2 + ... + ad*bd
(1, 2, 3) · (4, -5, 6) = 4 - 10 + 18 = 12
```

A linear model's prediction `w1*x1 + ... + wd*xd + b` is just `w · x + b`. Geometrically, the dot product
measures how much two arrows point the same way: it is positive when the angle between them is less than
90°, zero when they are perpendicular, negative when they point apart.

## Norms and distances

The **length** (Euclidean or **L2 norm**) of a vector comes from Pythagoras, and is the square root of the
vector's dot product with itself:

```
‖a‖ = sqrt(a1² + a2² + ... + ad²) = sqrt(a · a)
‖(3, 4)‖ = sqrt(9 + 16) = 5
```

The **distance** between two points is the length of their difference, `‖a - b‖`. Other ways to measure size
are useful too:

| Name | Formula | Distance it gives |
| --- | --- | --- |
| L2 (Euclidean) | `sqrt(Σ ai²)` | straight-line distance |
| L1 (Manhattan) | `Σ |ai|` | distance walking along a grid of streets |
| L∞ (Chebyshev) | `max |ai|` | the largest single coordinate difference |

Dividing the dot product by both lengths gives the **cosine similarity**, the cosine of the angle between the
arrows: `cos θ = (a · b) / (‖a‖ ‖b‖)`. It is `1` for arrows pointing the same way, `0` for perpendicular ones and
`-1` for opposite ones, regardless of their lengths. It is the standard way to compare text and embedding
vectors, where direction matters and length mostly doesn't.

```cpp run
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

using Vec = std::vector<double>;

double dot(const Vec& a, const Vec& b) {
    double s = 0;
    for (std::size_t i = 0; i < a.size(); ++i) s += a[i] * b[i];
    return s;
}
double norm2(const Vec& a) { return std::sqrt(dot(a, a)); }

int main() {
    const Vec a{3, 4}, b{4, 3}, c{-3, -4};
    std::cout << std::format("a.b = {}, |a| = {}\n", dot(a, b), norm2(a));
    std::cout << std::format("cos(a, b) = {:.2f}, cos(a, c) = {:.2f}\n", dot(a, b) / (norm2(a) * norm2(b)),
                             dot(a, c) / (norm2(a) * norm2(c)));
    double l1 = 0, linf = 0;
    for (std::size_t i = 0; i < a.size(); ++i) {
        l1 += std::abs(a[i] - b[i]);
        linf = std::max(linf, std::abs(a[i] - b[i]));
    }
    std::cout << std::format("distances a-b: L1 {}, Linf {}\n", l1, linf);
}
```

```output
a.b = 24, |a| = 5
cos(a, b) = 0.96, cos(a, c) = -1.00
distances a-b: L1 2, Linf 1
```

## Matrices

A **matrix** is a rectangular table of numbers with `r` rows and `c` columns: an `r × c` matrix. The element in
row `i`, column `j` is written `A[i][j]` (we count from 0, like C++). A dataset with `n` examples and `d`
features is an `n × d` matrix `X`: row `i` is the feature vector of example `i`.

Three operations cover almost everything in this track.

**Transpose.** `Aᵀ` swaps rows and columns: `Aᵀ[j][i] = A[i][j]`, so an `r × c` matrix becomes `c × r`.

**Matrix-vector product.** For an `r × c` matrix `A` and a vector `v` of length `c`, `A v` is the vector of
length `r` whose element `i` is the dot product of row `i` with `v`. With `X` the data matrix and `w` the
weights, `X w` computes the linear model's prediction **for every example at once**:

```
| 1  2 |   | 10 |   | 1*10 + 2*1 |   | 12 |
| 3  4 | · |  1 | = | 3*10 + 4*1 | = | 34 |
| 5  6 |            | 5*10 + 6*1 |   | 56 |
```

**Matrix-matrix product.** For `A` (`n × k`) and `B` (`k × m`), `C = A B` is `n × m`, with

```
C[i][j] = Σ over t of A[i][t] * B[t][j]     (row i of A · column j of B)
```

The inner sizes must agree (`k`), and the result takes the outer sizes (`n × m`). It costs `n·k·m`
multiplications, the most expensive basic operation in ML: a neural network spends most of its time here.
Note that `A B` and `B A` are generally different (and often only one of them is even defined).

A useful way to keep shapes straight: write them under the formula. `(n × k)(k × m) → (n × m)`: the
touching dimensions must match, and they disappear.

## A tiny Matrix type

A `std::vector<std::vector<double>>` allocates every row separately. Real ML code stores the whole matrix in
**one contiguous block**, row after row (**row-major** order, like C arrays), and computes the position of
`(i, j)` as `i * cols + j`. One allocation, and walking along a row walks through consecutive memory, which is
what caches and the CPU's vector units like.

This is the `Matrix` used throughout the track. It is deliberately minimal: a shape, the data, and element
access.

```cpp run
#include <format>
#include <iostream>
#include <stdexcept>
#include <vector>

struct Matrix {
    std::size_t rows = 0, cols = 0;
    std::vector<double> data;   // row-major: element (i, j) is data[i * cols + j]

    Matrix() = default;
    Matrix(std::size_t r, std::size_t c, double value = 0.0) : rows(r), cols(c), data(r * c, value) {}

    double& operator()(std::size_t i, std::size_t j) { return data[i * cols + j]; }
    double operator()(std::size_t i, std::size_t j) const { return data[i * cols + j]; }
};

Matrix matmul(const Matrix& a, const Matrix& b) {
    if (a.cols != b.rows) throw std::invalid_argument("matmul: inner dimensions differ");
    Matrix c(a.rows, b.cols);
    for (std::size_t i = 0; i < a.rows; ++i)
        for (std::size_t t = 0; t < a.cols; ++t) {
            const double ait = a(i, t);
            for (std::size_t j = 0; j < b.cols; ++j) c(i, j) += ait * b(t, j);   // walks rows of b and c
        }
    return c;
}

Matrix transpose(const Matrix& a) {
    Matrix t(a.cols, a.rows);
    for (std::size_t i = 0; i < a.rows; ++i)
        for (std::size_t j = 0; j < a.cols; ++j) t(j, i) = a(i, j);
    return t;
}

void print(const Matrix& m) {
    for (std::size_t i = 0; i < m.rows; ++i) {
        for (std::size_t j = 0; j < m.cols; ++j) std::cout << std::format("{:6.1f}", m(i, j));
        std::cout << '\n';
    }
}

int main() {
    Matrix a(2, 3);
    a.data = {1, 2, 3, 4, 5, 6};
    const Matrix at = transpose(a);
    std::cout << "A Aᵀ (2x2):\n";
    print(matmul(a, at));
    std::cout << "Aᵀ A (3x3):\n";
    print(matmul(at, a));
}
```

```output
A Aᵀ (2x2):
  14.0  32.0
  32.0  77.0
Aᵀ A (3x3):
  17.0  22.0  27.0
  22.0  29.0  36.0
  27.0  36.0  45.0
```

Notice the loop order in `matmul`: `i`, then `t`, then `j`. The textbook order `i, j, t` computes one dot
product at a time but reads `b(t, j)` down a **column**, jumping `cols` doubles in memory at every step. The
`i, t, j` order produces the same sums (in the same order for each element, so even the rounding is the
same) while reading `b` and writing `c` along rows. For large matrices it is several times faster. The
tensors module later in the track goes much further (blocking, SIMD, threads).

> **Note:** `A Aᵀ` and `Aᵀ A` are both square and **symmetric** (`M[i][j] = M[j][i]`). Products like `Xᵀ X`
> appear in linear regression and PCA in the next module.

:::quiz
`X` is a `100 × 3` data matrix and `W` is a `3 × 5` matrix. Which products are defined, and what shape do
they have? (Select all that apply.)

- [x] `X W` is `100 × 5`
- [ ] `W X` is `3 × 100`
- [x] `Wᵀ Xᵀ` is `5 × 100`
- [ ] `X Xᵀ` is `3 × 3`

`(100 × 3)(3 × 5) → 100 × 5`. `W X` would need `5 = 100`. `Wᵀ Xᵀ` is `(5 × 3)(3 × 100) → 5 × 100` (it equals
`(X W)ᵀ`). `X Xᵀ` is `(100 × 3)(3 × 100) → 100 × 100`; it is `Xᵀ X` that is `3 × 3`.
:::

:::quiz
In a row-major `Matrix` with `rows = 4` and `cols = 7`, at which index of `data` is the element `(2, 5)`?

- [ ] `13`
- [x] `19`
- [ ] `22`
- [ ] `37`

Row-major: `i * cols + j = 2 * 7 + 5 = 19`. Two full rows of 7 come before row 2, then 5 more elements.
:::

:::exercise Vector toolkit {easy}
Read two vectors of the same length `d` and print, each on its own line in this order and with
`std::format("{:.4f}")`:

1. the dot product `a · b`;
2. the L2 norm of `a`;
3. the Euclidean distance `‖a - b‖`;
4. the Manhattan (L1) distance;
5. the cosine similarity `(a · b) / (‖a‖ ‖b‖)`.

**Input:** `d`, then the `d` elements of `a`, then the `d` elements of `b`. Neither vector is all zeros.
**Output:** five lines.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    std::size_t d;
    std::cin >> d;
    std::vector<double> a(d), b(d);
    for (double& v : a) std::cin >> v;
    for (double& v : b) std::cin >> v;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

using Vec = std::vector<double>;

double dot(const Vec& a, const Vec& b) {
    double s = 0;
    for (std::size_t i = 0; i < a.size(); ++i) s += a[i] * b[i];
    return s;
}

int main() {
    std::size_t d;
    std::cin >> d;
    Vec a(d), b(d);
    for (double& v : a) std::cin >> v;
    for (double& v : b) std::cin >> v;

    double l2sq = 0, l1 = 0;
    for (std::size_t i = 0; i < d; ++i) {
        l2sq += (a[i] - b[i]) * (a[i] - b[i]);
        l1 += std::abs(a[i] - b[i]);
    }
    const double na = std::sqrt(dot(a, a)), nb = std::sqrt(dot(b, b));
    std::cout << std::format("{:.4f}\n{:.4f}\n{:.4f}\n{:.4f}\n{:.4f}\n", dot(a, b), na, std::sqrt(l2sq), l1,
                             dot(a, b) / (na * nb));
}
```

```hint
Write a `dot(a, b)` function first: the norm is `std::sqrt(dot(a, a))`, and the cosine similarity uses
`dot` three times.
```

```stdin
3
1 2 3
4 -5 6
```

```expected
12.0000
3.7417
8.1854
13.0000
0.3655
```

```stdin
2
3 4
6 8
```

```expected hidden
50.0000
5.0000
5.0000
7.0000
1.0000
```

```stdin
4
1 0 0 0
0 2.5 0 -1
```

```expected hidden
0.0000
1.0000
2.8723
4.5000
0.0000
```
:::

:::exercise Matrix product {medium}
Implement the row-major `Matrix` from this lesson and use it to multiply two matrices.

**Input:** `n k`, then `n` rows of `k` numbers (matrix `A`); then `k2 m`, then `k2` rows of `m` numbers
(matrix `B`).
**Output:** if `k != k2`, print `shape mismatch: (n x k) * (k2 x m)` (with the numbers filled in).
Otherwise print the `n × m` product, one row per line, each element with `std::format("{:.2f}")` and
separated by single spaces.

```cpp starter
#include <format>
#include <iostream>
#include <vector>

struct Matrix {
    std::size_t rows = 0, cols = 0;
    std::vector<double> data;   // row-major
};

int main() {
}
```

```cpp solution
#include <format>
#include <iostream>
#include <vector>

struct Matrix {
    std::size_t rows = 0, cols = 0;
    std::vector<double> data;   // row-major: element (i, j) is data[i * cols + j]

    Matrix() = default;
    Matrix(std::size_t r, std::size_t c, double value = 0.0) : rows(r), cols(c), data(r * c, value) {}
    double& operator()(std::size_t i, std::size_t j) { return data[i * cols + j]; }
    double operator()(std::size_t i, std::size_t j) const { return data[i * cols + j]; }
};

Matrix read_matrix() {
    std::size_t r, c;
    std::cin >> r >> c;
    Matrix m(r, c);
    for (double& v : m.data) std::cin >> v;
    return m;
}

Matrix matmul(const Matrix& a, const Matrix& b) {
    Matrix c(a.rows, b.cols);
    for (std::size_t i = 0; i < a.rows; ++i)
        for (std::size_t t = 0; t < a.cols; ++t)
            for (std::size_t j = 0; j < b.cols; ++j) c(i, j) += a(i, t) * b(t, j);
    return c;
}

int main() {
    const Matrix a = read_matrix();
    const Matrix b = read_matrix();
    if (a.cols != b.rows) {
        std::cout << std::format("shape mismatch: ({} x {}) * ({} x {})\n", a.rows, a.cols, b.rows, b.cols);
        return 0;
    }
    const Matrix c = matmul(a, b);
    for (std::size_t i = 0; i < c.rows; ++i) {
        for (std::size_t j = 0; j < c.cols; ++j) std::cout << (j ? " " : "") << std::format("{:.2f}", c(i, j));
        std::cout << '\n';
    }
}
```

```hint
Element `(i, j)` of a row-major matrix is `data[i * cols + j]`. Because the input lists the elements row
by row, you can read straight into `data` with one loop.
```

```hint
`C(i, j) = Σ_t A(i, t) * B(t, j)`: three nested loops over `i` (rows of A), `t` (the shared dimension) and
`j` (columns of B).
```

```stdin
2 3
1 2 3
4 5 6
3 2
7 8
9 10
11 12
```

```expected
58.00 64.00
139.00 154.00
```

```stdin
2 2
1 2
3 4
3 1
1
2
3
```

```expected
shape mismatch: (2 x 2) * (3 x 1)
```

```stdin
1 3
0.5 -1 2
3 1
2
1.5
-0.25
```

```expected hidden
-1.00
```

```stdin
3 1
1
-2
3
1 3
1 0.5 -1
```

```expected hidden
1.00 0.50 -1.00
-2.00 -1.00 2.00
3.00 1.50 -3.00
```

```checks
must data\s*\[[^\]]*\*[^\]]*\] :: Store the matrix row-major in one std::vector and index it as i * cols + j.
```
:::

:::exercise Batch predictions {medium}
A trained linear model has weights `w` (one per feature) and a bias `b`. Its prediction for an example
`x` is `w · x + b`. Compute the predictions for a whole data matrix `X` at once as the matrix-vector product
`X w`, plus `b` added to every element.

Then report the example with the **largest** prediction (the smallest index if several are equal).

**Input:** `n d`, then the `d` weights, then the bias `b`, then `n` rows of `d` features.
**Output:** `n` lines with the predictions in `std::format("{:.3f}")`, then a line `max: example I`.

```cpp starter
#include <format>
#include <iostream>
#include <vector>

int main() {
    std::size_t n, d;
    std::cin >> n >> d;
}
```

```cpp solution
#include <format>
#include <iostream>
#include <vector>

struct Matrix {
    std::size_t rows = 0, cols = 0;
    std::vector<double> data;   // row-major
    Matrix(std::size_t r, std::size_t c) : rows(r), cols(c), data(r * c) {}
    double operator()(std::size_t i, std::size_t j) const { return data[i * cols + j]; }
};

std::vector<double> matvec(const Matrix& a, const std::vector<double>& v) {
    std::vector<double> out(a.rows, 0.0);
    for (std::size_t i = 0; i < a.rows; ++i)
        for (std::size_t j = 0; j < a.cols; ++j) out[i] += a(i, j) * v[j];
    return out;
}

int main() {
    std::size_t n, d;
    std::cin >> n >> d;
    std::vector<double> w(d);
    for (double& v : w) std::cin >> v;
    double b;
    std::cin >> b;
    Matrix X(n, d);
    for (double& v : X.data) std::cin >> v;

    std::vector<double> pred = matvec(X, w);
    std::size_t best = 0;
    for (std::size_t i = 0; i < n; ++i) {
        pred[i] += b;
        std::cout << std::format("{:.3f}\n", pred[i]);
        if (pred[i] > pred[best]) best = i;
    }
    std::cout << "max: example " << best << '\n';
}
```

```hint
Write `matvec(X, w)`: element `i` of the result is the dot product of row `i` of `X` with `w`. Then add `b`
to each element.
```

```stdin
3 2
0.5 -1
2
4 1
10 3
0 0
```

```expected
3.000
4.000
2.000
max: example 1
```

```stdin
4 3
1 1 1
0
1 2 3
3 2 1
-1 -1 -1
0 0 6
```

```expected hidden
6.000
6.000
-3.000
6.000
max: example 0
```

```stdin
1 1
-2
0.5
3
```

```expected hidden
-5.500
max: example 0
```
:::
