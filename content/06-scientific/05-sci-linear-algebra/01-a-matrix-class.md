---
title: A Matrix Class
summary: Store a matrix in one contiguous row-major buffer, wrap it in a small Matrix<T> template with operator(), and write the matrix-vector product that everything else builds on.
---

Almost every numerical method you will meet in this track ends up as linear algebra: solving `Ax = b`,
multiplying matrices, iterating `x ← Mx + c`. Libraries like BLAS, LAPACK and Eigen do this extremely
well, and in real work you should use them. But you can't judge a library, read its documentation or
debug a slow kernel without knowing what happens inside, so in this module you build the core pieces
yourself, starting with the data structure.

## Why not `std::vector<std::vector<double>>`?

The obvious representation is a vector of rows:

```cpp
std::vector<std::vector<double>> a(rows, std::vector<double>(cols));
a[i][j] = 1.0;
```

It works, but it is a poor fit for numerical code:

- Every row is a **separate heap allocation**. Rows can be anywhere in memory, so walking from the end
  of one row to the start of the next is a jump the hardware prefetcher can't predict.
- `a[i][j]` loads the row's pointer first, then the element: two dependent memory accesses.
- Nothing stops rows from having different lengths, so every function has to trust or check it.
- Copying, resizing and passing it to C libraries (which want one pointer) is clumsy.

The standard layout is **one contiguous buffer** of `rows * cols` elements plus the two dimensions.

## Row-major and column-major

There are two ways to flatten a 2-D table into one array:

| Layout | Element `(i, j)` lives at | Neighbors in memory | Used by |
| --- | --- | --- | --- |
| **row-major** | `i * cols + j` | elements of the same **row** | C, C++, NumPy (default) |
| **column-major** | `j * rows + i` | elements of the same **column** | Fortran, BLAS/LAPACK, MATLAB, Eigen (default) |

For a 2 x 3 matrix:

```
      | a b c |      row-major:    a b c d e f
  A = | d e f |      column-major: a d b e c f
```

Neither is better in general; what matters is that your **inner loop walks memory with stride 1**. In a
row-major matrix that means the inner loop should run over `j` (along a row). This module uses row-major
throughout, because that is what a C++ programmer expects from `a[i][j]`-style code.

> **Note:** When you call a column-major library (LAPACK) with a row-major matrix, it sees the
> **transpose**. Many interfaces have a flag for this (`CblasRowMajor`); some tricks, like solving
> `A^T x = b` instead, exploit it on purpose.

## A small `Matrix<T>` template

```cpp run
#include <cassert>
#include <cstddef>
#include <initializer_list>
#include <iostream>
#include <vector>

template <typename T>
class Matrix {
public:
    Matrix() = default;
    Matrix(std::size_t rows, std::size_t cols, T value = T{})
        : rows_(rows), cols_(cols), data_(rows * cols, value) {}

    // Matrix<int> m{{1, 2}, {3, 4}};  every row must have the same length
    Matrix(std::initializer_list<std::initializer_list<T>> init)
        : rows_(init.size()), cols_(init.size() ? init.begin()->size() : 0) {
        data_.reserve(rows_ * cols_);
        for (const auto& row : init) {
            assert(row.size() == cols_);
            data_.insert(data_.end(), row.begin(), row.end());
        }
    }

    static Matrix identity(std::size_t n) {
        Matrix m(n, n);
        for (std::size_t i = 0; i < n; ++i) m(i, i) = T{1};
        return m;
    }

    std::size_t rows() const { return rows_; }
    std::size_t cols() const { return cols_; }

    T& operator()(std::size_t i, std::size_t j) {
        assert(i < rows_ && j < cols_);
        return data_[i * cols_ + j];
    }
    const T& operator()(std::size_t i, std::size_t j) const {
        assert(i < rows_ && j < cols_);
        return data_[i * cols_ + j];
    }

    T* data() { return data_.data(); }
    const T* data() const { return data_.data(); }

private:
    std::size_t rows_ = 0, cols_ = 0;
    std::vector<T> data_;
};

template <typename T>
std::ostream& operator<<(std::ostream& os, const Matrix<T>& m) {
    for (std::size_t i = 0; i < m.rows(); ++i) {
        for (std::size_t j = 0; j < m.cols(); ++j) os << (j ? " " : "") << m(i, j);
        os << '\n';
    }
    return os;
}

int main() {
    Matrix<int> a{{1, 2, 3}, {4, 5, 6}};
    a(1, 2) = 60;                       // write through the non-const overload
    std::cout << a;
    std::cout << a.rows() << 'x' << a.cols() << ", element (1, 2) is stored at offset "
              << (&a(1, 2) - a.data()) << '\n';
    std::cout << Matrix<double>::identity(2);
}
```

```output
1 2 3
4 5 60
2x3, element (1, 2) is stored at offset 5
1 0
0 1
```

Design notes:

- **Two `operator()` overloads.** The non-const one returns `T&` so you can assign; the const one
  returns `const T&` so you can read from a `const Matrix&`. Without the const overload,
  `void f(const Matrix<double>& m) { m(0, 0); }` fails with *"passing 'const Matrix<double>' as 'this'
  argument discards qualifiers"*.
- **Why `operator()` and not `operator[]`?** Before C++23 `operator[]` takes exactly one argument, so
  `m[i, j]` is impossible (and `m[i][j]` needs a proxy row object). C++23 allows a multidimensional
  `operator[](std::size_t i, std::size_t j)`, and also adds `std::mdspan`, a non-owning view with exactly
  this indexing over any buffer and layout. GCC 14 supports the former; `std::mdspan` arrives in
  libstdc++ 15.
- **`assert` for bounds.** Checks cost nothing in release builds (`-DNDEBUG`) and catch off-by-one
  errors while developing. A numerical kernel indexes billions of times; you don't want an `at()`-style
  exception check in the hot loop.
- **Templated on `T`** so the same code works for `double`, `float`, `long long` (exact integer
  arithmetic), `std::complex<double>` or a modular-arithmetic type.
- **`data()`** exposes the buffer for passing to C APIs and for writing fast loops over raw rows.

## Matrix-vector product

`y = A x` for an `m x n` matrix and an `n`-vector: `y[i] = sum over j of A(i, j) * x[j]`. That is
`2mn` floating-point operations (one multiply and one add per element).

```cpp
template <typename T>
std::vector<T> operator*(const Matrix<T>& a, const std::vector<T>& x) {
    if (a.cols() != x.size()) throw std::invalid_argument("matvec: dimension mismatch");
    std::vector<T> y(a.rows(), T{});
    for (std::size_t i = 0; i < a.rows(); ++i) {
        T sum{};
        for (std::size_t j = 0; j < a.cols(); ++j) sum += a(i, j) * x[j];   // stride-1 along row i
        y[i] = sum;
    }
    return y;
}
```

Two details that matter for speed and accuracy:

1. The inner loop runs over `j`, so it reads row `i` of `A` **contiguously** and `x` contiguously.
2. It accumulates in a **local** `sum` instead of writing `y[i] += ...` each time. The local lives in a
   register; `y[i]` would force the compiler to consider that `y` might alias `A`'s storage.

Each element of `A` is used exactly **once**, so the matrix-vector product is limited by how fast memory
can deliver `A` (memory-bound), not by arithmetic. That changes for matrix-matrix products, which reuse
data, and that's the topic of the next lesson.

> **Pitfall:** Check dimensions at the API boundary, not inside the loop. A silent mismatch reads past the
> end of `x` (undefined behavior) and produces garbage that looks like a numerical bug.

:::quiz
A 4 x 7 matrix is stored **row-major**. At which offset in the buffer is element `(2, 5)` (0-based)?

- [ ] `22`
- [x] `19`
- [ ] `37`
- [ ] `13`

Row-major offset is `i * cols + j = 2 * 7 + 5 = 19`. (`22` is the column-major offset `j * rows + i = 5 * 4 + 2`.)
:::

:::quiz
Which loop nest reads a **row-major** matrix `a` with stride 1?

- [x] `for (i ...) for (j ...) s += a(i, j);`
- [ ] `for (j ...) for (i ...) s += a(i, j);`
- [ ] Both, because the compiler reorders them automatically.

In row-major order, consecutive `j` values are adjacent in memory, so `j` must be the inner loop. The
compiler may not interchange loops when the result could change (floating-point sums are order-sensitive),
so the order you write is usually the order you get.
:::

:::exercise Row-major and column-major offsets {easy}
A matrix has `R` rows and `C` columns. For each query you get a **row-major** offset `k`
(`0 <= k < R*C`). Print the element's `(i, j)` position and its offset in **column-major** layout.

**Input:** `R C`, then `q`, then `q` offsets.
**Output:** for each offset one line `i j m`, where `(i, j)` is the 0-based position and `m` the column-major offset.

```cpp starter
#include <iostream>

int main() {
    long long rows, cols, q;
    std::cin >> rows >> cols >> q;
    // for each offset k: print i j and the column-major offset
}
```

```cpp solution
#include <iostream>

int main() {
    long long rows, cols, q;
    std::cin >> rows >> cols >> q;
    for (long long t = 0; t < q; ++t) {
        long long k;
        std::cin >> k;
        const long long i = k / cols, j = k % cols;   // row-major: k = i * cols + j
        std::cout << i << ' ' << j << ' ' << j * rows + i << '\n';
    }
}
```

```hint
Row-major means `k = i * C + j` with `0 <= j < C`, so `i = k / C` and `j = k % C`.
```

```hint
Column-major means `m = j * R + i`.
```

```stdin
2 3
6
0 1 2 3 4 5
```

```expected
0 0 0
0 1 2
0 2 4
1 0 1
1 1 3
1 2 5
```

```stdin
1 5
2
0 4
```

```expected
0 0 0
0 4 4
```

```stdin
1000000 1000000
2
999999999999 123456789012
```

```expected hidden
999999 999999 999999999999
123456 789012 789012123456
```
:::

:::exercise Matrix-vector product {easy}
Complete the `Matrix<T>` template (its `operator()` overloads) and the matrix-vector product
`operator*`, then use them to compute `y = A x` for an integer matrix.

**Input:** `m n`, then `m` rows of `n` integers (the matrix `A`), then `n` integers (the vector `x`).
Values satisfy `|a| <= 10^6`.
**Output:** the `m` entries of `y`, separated by single spaces.

```cpp starter
#include <cstddef>
#include <iostream>
#include <vector>

template <typename T>
class Matrix {
public:
    Matrix(std::size_t rows, std::size_t cols) : rows_(rows), cols_(cols), data_(rows * cols) {}
    std::size_t rows() const { return rows_; }
    std::size_t cols() const { return cols_; }
    // TODO: T& operator()(i, j) and const T& operator()(i, j) const, row-major

private:
    std::size_t rows_, cols_;
    std::vector<T> data_;
};

// TODO: template <typename T> std::vector<T> operator*(const Matrix<T>& a, const std::vector<T>& x)

int main() {
    std::size_t m, n;
    std::cin >> m >> n;
    Matrix<long long> a(m, n);
    // read A and x, print A * x
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <stdexcept>
#include <vector>

template <typename T>
class Matrix {
public:
    Matrix(std::size_t rows, std::size_t cols) : rows_(rows), cols_(cols), data_(rows * cols) {}
    std::size_t rows() const { return rows_; }
    std::size_t cols() const { return cols_; }
    T& operator()(std::size_t i, std::size_t j) { return data_[i * cols_ + j]; }
    const T& operator()(std::size_t i, std::size_t j) const { return data_[i * cols_ + j]; }

private:
    std::size_t rows_, cols_;
    std::vector<T> data_;
};

template <typename T>
std::vector<T> operator*(const Matrix<T>& a, const std::vector<T>& x) {
    if (a.cols() != x.size()) throw std::invalid_argument("dimension mismatch");
    std::vector<T> y(a.rows());
    for (std::size_t i = 0; i < a.rows(); ++i) {
        T sum{};
        for (std::size_t j = 0; j < a.cols(); ++j) sum += a(i, j) * x[j];
        y[i] = sum;
    }
    return y;
}

int main() {
    std::size_t m, n;
    std::cin >> m >> n;
    Matrix<long long> a(m, n);
    for (std::size_t i = 0; i < m; ++i)
        for (std::size_t j = 0; j < n; ++j) std::cin >> a(i, j);
    std::vector<long long> x(n);
    for (auto& v : x) std::cin >> v;
    const std::vector<long long> y = a * x;
    for (std::size_t i = 0; i < y.size(); ++i) std::cout << (i ? " " : "") << y[i];
    std::cout << '\n';
}
```

```hint
Element `(i, j)` lives at `data_[i * cols_ + j]`. Write the const overload too: `operator*` takes the
matrix by `const&`.
```

```hint
Accumulate each row in a local `T sum{}` and store it in `y[i]` when the row is done.
```

```stdin
2 3
1 2 3
4 5 6
1 0 -1
```

```expected
-2 -2
```

```stdin
1 1
-7
3
```

```expected
-21
```

```stdin
3 2
1000000 1000000
-1000000 0
0 0
1000000 -1000000
```

```expected hidden
0 -1000000000000 0
```

```checks
must operator\s*\(\s*\)\s*\( :: Implement Matrix::operator()(i, j).
must operator\s*\* :: Implement the product as operator*.
```
:::

:::exercise Matrix power modulo a prime {medium}
Linear recurrences become matrix powers: the Fibonacci step `(F(k+1), F(k)) = [[1,1],[1,0]] (F(k), F(k-1))`
means `F(k)` is an entry of `M^k`. Compute `A^k mod 1000000007` for a square matrix `A` using a
`Matrix<long long>` and **exponentiation by squaring** (`O(n^3 log k)` instead of `O(n^3 k)`).

**Input:** `n k` (`1 <= n <= 30`, `0 <= k <= 10^18`), then `n` rows of `n` integers in `[0, 10^9]`.
**Output:** the `n` rows of `A^k mod 1000000007`, entries separated by single spaces. `A^0` is the identity.

```cpp starter
#include <iostream>

int main() {
    // read n, k and the matrix; print A^k mod 1000000007
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <vector>

constexpr long long MOD = 1'000'000'007;

template <typename T>
class Matrix {
public:
    Matrix(std::size_t rows, std::size_t cols, T value = T{}) : rows_(rows), cols_(cols), data_(rows * cols, value) {}
    static Matrix identity(std::size_t n) {
        Matrix m(n, n);
        for (std::size_t i = 0; i < n; ++i) m(i, i) = T{1};
        return m;
    }
    std::size_t rows() const { return rows_; }
    std::size_t cols() const { return cols_; }
    T& operator()(std::size_t i, std::size_t j) { return data_[i * cols_ + j]; }
    const T& operator()(std::size_t i, std::size_t j) const { return data_[i * cols_ + j]; }

private:
    std::size_t rows_, cols_;
    std::vector<T> data_;
};

Matrix<long long> mul_mod(const Matrix<long long>& a, const Matrix<long long>& b) {
    Matrix<long long> c(a.rows(), b.cols());
    for (std::size_t i = 0; i < a.rows(); ++i)
        for (std::size_t k = 0; k < a.cols(); ++k) {
            const long long aik = a(i, k);
            for (std::size_t j = 0; j < b.cols(); ++j) c(i, j) = (c(i, j) + aik * b(k, j)) % MOD;
        }
    return c;
}

int main() {
    std::size_t n;
    unsigned long long k;
    std::cin >> n >> k;
    Matrix<long long> a(n, n);
    for (std::size_t i = 0; i < n; ++i)
        for (std::size_t j = 0; j < n; ++j) {
            std::cin >> a(i, j);
            a(i, j) %= MOD;
        }
    Matrix<long long> result = Matrix<long long>::identity(n);
    while (k > 0) {
        if (k & 1) result = mul_mod(result, a);
        a = mul_mod(a, a);
        k >>= 1;
    }
    for (std::size_t i = 0; i < n; ++i) {
        for (std::size_t j = 0; j < n; ++j) std::cout << (j ? " " : "") << result(i, j);
        std::cout << '\n';
    }
}
```

```hint
Exponentiation by squaring: keep `result = I`; while `k > 0`, if the low bit of `k` is set multiply
`result` by `a`; then square `a` and shift `k` right.
```

```hint
Reduce entries **before** multiplying: inputs can be up to `10^9`, which is bigger than the modulus.
With both factors below `MOD`, a product is below `10^18 + ...` and fits in `long long`; reduce after
every single multiply-add.
```

```hint
`k` can be `10^18`, so read it into an `unsigned long long` (or `long long`), not an `int`.
```

```stdin
2 10
1 1
1 0
```

```expected
89 55
55 34
```

```stdin
3 0
5 6 7
1 2 3
4 4 4
```

```expected
1 0 0
0 1 0
0 0 1
```

```stdin
2 1000000000000000000
1 1
1 0
```

```expected hidden
680057396 209783453
209783453 470273943
```

```stdin
1 5
1000000000
```

```expected hidden
999983200
```
:::
