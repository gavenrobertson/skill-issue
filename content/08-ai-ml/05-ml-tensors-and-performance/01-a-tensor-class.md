---
title: A Tensor Class
summary: Separate a tensor's storage from its shape, strides and offset, compute element offsets, and build transpose, permute, slicing and reshape as zero-copy views, exactly like PyTorch's TensorImpl and ggml's ggml_tensor.
---

In the earlier modules you stored weights as `std::vector<double>` and matrices as `rows * cols`
buffers. That works until you need a batch of images (4 dimensions), the transpose of a weight
matrix, or "every second column" of an activation, and you notice you are writing a new copy loop each
time. Every deep learning framework solves this the same way: a **tensor** is a block of memory plus a
small amount of metadata that says how to *interpret* that memory. Change the metadata and you get a new
view of the same numbers, without copying anything.

## Storage, shape, strides, offset

A tensor has four parts:

| Part | Meaning | Example for a 2 x 3 matrix |
| --- | --- | --- |
| **storage** | a flat buffer of elements, possibly shared by many tensors | `[0 1 2 3 4 5]` |
| **shape** (sizes) | the length of each dimension | `(2, 3)` |
| **strides** | how many *elements* to jump in storage to move by 1 along each dimension | `(3, 1)` |
| **offset** | where element `(0, 0, ...)` lives in storage | `0` |

The element at index `(i0, i1, ..., i_{n-1})` lives at

```
storage[offset + i0 * stride0 + i1 * stride1 + ... + i_{n-1} * stride_{n-1}]
```

That one formula is the whole trick. For a **contiguous** (row-major, "C order") tensor the last
dimension has stride 1 and each earlier stride is the product of all later sizes:

```
shape   (2, 3, 4)
strides (12, 4, 1)      stride[d] = shape[d+1] * stride[d+1], last stride = 1
```

> **Note:** This is exactly how real systems store tensors. PyTorch's C++ core (ATen) keeps a
> `TensorImpl` with `sizes()`, `strides()` and `storage_offset()` that points at a reference-counted
> `Storage`. NumPy's `ndarray` has `shape` and `strides` (in **bytes**). ggml, the library under
> llama.cpp, has `ne[4]` (number of elements per dimension) and `nb[4]` (strides in bytes) in every
> `ggml_tensor`. Different names, same idea.

## A minimal tensor

The storage is shared through a `std::shared_ptr`, so a view keeps the buffer alive even if the original
tensor is destroyed (PyTorch uses intrusive reference counting for the same reason).

```cpp run
#include <cstddef>
#include <iostream>
#include <memory>
#include <numeric>
#include <stdexcept>
#include <utility>
#include <vector>

class Tensor {
public:
    explicit Tensor(std::vector<std::size_t> shape)
        : storage_(std::make_shared<std::vector<float>>(count(shape))),
          shape_(std::move(shape)), strides_(contiguous_strides(shape_)) {}

    static Tensor arange(std::vector<std::size_t> shape) {
        Tensor t(std::move(shape));
        std::iota(t.storage_->begin(), t.storage_->end(), 0.0f);
        return t;
    }

    static std::size_t count(const std::vector<std::size_t>& shape) {
        std::size_t n = 1;
        for (std::size_t s : shape) n *= s;
        return n;
    }
    static std::vector<std::size_t> contiguous_strides(const std::vector<std::size_t>& shape) {
        std::vector<std::size_t> st(shape.size());
        std::size_t s = 1;
        for (std::size_t d = shape.size(); d-- > 0;) {
            st[d] = s;
            s *= shape[d];
        }
        return st;
    }

    std::size_t ndim() const { return shape_.size(); }
    std::size_t numel() const { return count(shape_); }
    const std::vector<std::size_t>& shape() const { return shape_; }
    const std::vector<std::size_t>& strides() const { return strides_; }
    std::size_t offset() const { return offset_; }

    float& at(const std::vector<std::size_t>& idx) const {
        std::size_t pos = offset_;
        for (std::size_t d = 0; d < ndim(); ++d) {
            if (idx[d] >= shape_[d]) throw std::out_of_range("tensor index");
            pos += idx[d] * strides_[d];
        }
        return (*storage_)[pos];
    }

    // Views: same storage, new metadata. O(ndim), no element is copied.
    Tensor transpose(std::size_t a, std::size_t b) const {
        Tensor v = *this;                       // copies the shared_ptr, not the floats
        std::swap(v.shape_[a], v.shape_[b]);
        std::swap(v.strides_[a], v.strides_[b]);
        return v;
    }
    bool shares_storage_with(const Tensor& o) const { return storage_ == o.storage_; }

private:
    std::shared_ptr<std::vector<float>> storage_;
    std::vector<std::size_t> shape_, strides_;
    std::size_t offset_ = 0;
};

void print2d(const Tensor& t) {
    for (std::size_t i = 0; i < t.shape()[0]; ++i) {
        for (std::size_t j = 0; j < t.shape()[1]; ++j) std::cout << (j ? " " : "") << t.at({i, j});
        std::cout << '\n';
    }
}

int main() {
    Tensor a = Tensor::arange({2, 3});
    Tensor b = a.transpose(0, 1);
    std::cout << "a: shape 2x3, strides " << a.strides()[0] << ',' << a.strides()[1] << '\n';
    print2d(a);
    std::cout << "b = a.T: shape 3x2, strides " << b.strides()[0] << ',' << b.strides()[1] << '\n';
    print2d(b);
    b.at({2, 0}) = 99;                         // writes through the view
    std::cout << "after b[2][0] = 99, a[0][2] = " << a.at({0, 2})
              << ", shared: " << std::boolalpha << a.shares_storage_with(b) << '\n';
}
```

```output
a: shape 2x3, strides 3,1
0 1 2
3 4 5
b = a.T: shape 3x2, strides 1,3
0 3
1 4
2 5
after b[2][0] = 99, a[0][2] = 99, shared: true
```

The transpose swapped two numbers in each metadata array. That is why `x.T` in PyTorch or NumPy is
instant even for a gigabyte tensor, and why writing through a view changes the original.

## The family of views

Every one of these is a pure metadata change:

| View | Shape | Strides | Offset |
| --- | --- | --- | --- |
| `transpose(a, b)` | swap `a`, `b` | swap `a`, `b` | same |
| `permute(p)` | `shape[p[d]]` | `strides[p[d]]` | same |
| `slice(d, start, stop, step)` | `ceil((stop - start) / step)` at `d` | `stride[d] * step` at `d` | `+ start * stride[d]` |
| `select(d, i)` (index one dim away) | dim `d` removed | dim `d` removed | `+ i * stride[d]` |
| `expand` (broadcast, next lesson) | size-1 dim grows | stride `0` | same |
| `reshape` / `view` of a **contiguous** tensor | anything with the same `numel` | contiguous strides of the new shape | same |

A `permute(p)` builds the new dimension `d` from old dimension `p[d]`: permuting a `(2, 3, 4)` tensor
with `p = (2, 0, 1)` gives shape `(4, 2, 3)` and strides `(1, 12, 4)`.

```cpp
// slicing rows 1, 3, 5 of a 6 x 4 matrix (strides 4, 1):
// shape (3, 4), strides (8, 1), offset 4
```

## Contiguity, and why `reshape` sometimes copies

A tensor is **contiguous** when its strides are the row-major strides of its shape, so its elements sit
in storage in exactly the order you would visit them with nested loops. (Dimensions of size 1 don't
matter: you never step along them, so frameworks ignore their strides.)

Reshape reinterprets the elements *in row-major order*. On a contiguous tensor that is free: compute
contiguous strides for the new shape. On a transposed tensor it is not: the row-major order of `b`
above is `0 3 1 4 2 5`, which is not a stride pattern over storage `0 1 2 3 4 5`. The framework must
first **materialize** a contiguous copy:

```cpp
Tensor contiguous() const {
    if (is_contiguous()) return *this;          // already fine: share storage
    Tensor out(shape_);                         // fresh row-major storage
    // visit every index in row-major order with an "odometer" and copy at(idx)
    ...
}
```

PyTorch exposes both behaviors: `x.view(shape)` **refuses** ("view size is not compatible with input
tensor's size and stride... Use .reshape(...) instead"), while `x.reshape(shape)` silently copies when
it must. `x.is_contiguous()` and `x.contiguous()` exist for the same reason. ggml has `ggml_cont` and
`ggml_is_contiguous`.

## Walking every index: the odometer

Many tensor algorithms need to visit every index tuple of an arbitrary-rank tensor in row-major order.
Nested loops don't work when the rank is a runtime value, so you increment an index vector like a car's
odometer: bump the last digit; when it reaches its limit, reset it and carry into the previous one.

```cpp run
#include <cstddef>
#include <iostream>
#include <vector>

// Advances idx to the next index in row-major order. Returns false after the last one.
bool next_index(std::vector<std::size_t>& idx, const std::vector<std::size_t>& shape) {
    for (std::size_t d = shape.size(); d-- > 0;) {
        if (++idx[d] < shape[d]) return true;
        idx[d] = 0;                              // carry into dimension d - 1
    }
    return false;
}

int main() {
    // A transposed 2x3 view of storage 0..5: shape (3, 2), strides (1, 3).
    std::vector<std::size_t> shape{3, 2}, strides{1, 3}, idx(2, 0);
    do {
        std::size_t pos = 0;
        for (std::size_t d = 0; d < shape.size(); ++d) pos += idx[d] * strides[d];
        std::cout << pos << ' ';                // storage = arange, so the value is pos
    } while (next_index(idx, shape));
    std::cout << '\n';
}
```

```output
0 3 1 4 2 5
```

Those six numbers are exactly what `contiguous()` copies into fresh storage.

> **Pitfall:** Code that loops `for (i = 0; i < numel; ++i) data[i]` over a tensor's raw pointer is
> only correct for **contiguous** tensors with offset 0. Every real kernel either checks contiguity
> first (and calls `contiguous()` if needed) or handles strides. Forgetting this is a classic bug in
> custom PyTorch C++ extensions: the kernel works in tests, then silently returns garbage when someone
> passes `x.T`.

:::quiz
A contiguous tensor has shape `(2, 3, 4)`. What are its strides, and at which storage position is
element `(1, 2, 3)`?

- [ ] strides `(1, 2, 6)`, position `23`
- [x] strides `(12, 4, 1)`, position `23`
- [ ] strides `(12, 4, 1)`, position `21`
- [ ] strides `(4, 3, 2)`, position `16`

The last stride is 1, then `4`, then `3 * 4 = 12`. Position = `1*12 + 2*4 + 3*1 = 23`, which is also
the last element, as it should be for index `(1, 2, 3)` of a `2 x 3 x 4` tensor.
:::

:::quiz
`x` is a contiguous `4 x 6` matrix. Which of these operations can be done **without copying** any
element? (Select all that apply.)

- [x] `x.transpose(0, 1)`
- [x] taking columns `0, 2, 4` (a slice with step 2)
- [x] reshaping `x` to `(2, 12)`
- [ ] reshaping `x.transpose(0, 1)` to `(24)`

Transposing and slicing only change strides and offset. Reshaping a contiguous tensor only computes new
contiguous strides. But flattening the transpose needs the elements in the order `x[0][0], x[1][0],
x[2][0], ...`, which no single stride can describe over the original storage, so it must copy.
:::

:::exercise Contiguous strides {easy}
Compute the row-major (contiguous) strides of a tensor shape, and its number of elements.

**Input:** `n` (1 to 8), then `n` sizes (each at least 1).
**Output:** line 1: the `n` strides separated by spaces. Line 2: `numel = N`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<std::size_t> shape(n);
    for (auto& s : shape) std::cin >> s;
    // compute strides from the last dimension backwards
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<std::size_t> shape(n);
    for (auto& s : shape) std::cin >> s;
    std::vector<std::size_t> strides(n);
    std::size_t running = 1;
    for (std::size_t d = n; d-- > 0;) {
        strides[d] = running;
        running *= shape[d];
    }
    for (std::size_t d = 0; d < n; ++d) std::cout << (d ? " " : "") << strides[d];
    std::cout << "\nnumel = " << running << '\n';
}
```

```hint
Walk the dimensions from last to first, keeping a running product. The stride of dimension `d` is the
product of the sizes of all dimensions **after** `d`.
```

```hint
`for (std::size_t d = n; d-- > 0;)` is the idiomatic unsigned backward loop: it tests `d > 0`, then
decrements, so the body sees `n - 1` down to `0`.
```

```stdin
3
2 3 4
```

```expected
12 4 1
numel = 24
```

```stdin
1
7
```

```expected
1
numel = 7
```

```stdin
5
2 1 3 1 5
```

```expected hidden
15 15 5 5 1
numel = 30
```
:::

:::exercise Element offsets in a view {medium}
A view is described by its shape, strides and storage offset. The storage holds `0, 1, 2, ...`, so the
value of an element equals its storage position. Answer index queries.

**Input:** `n`, then `n` sizes, then `n` strides, then the offset. Then `q` and `q` queries of `n`
indices each.
**Output:** for each query, the storage position, or `out of range` if any index is not smaller than
its size.

For example, rows `1, 3, 5` of a contiguous `6 x 4` matrix form the view shape `(3, 4)`, strides
`(8, 1)`, offset `4`: index `(2, 3)` is at `4 + 2*8 + 3 = 23`, which is row 5, column 3 of the original.

```cpp starter
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    // read shape, strides, offset, then answer the queries
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<std::size_t> shape(n), strides(n);
    for (auto& s : shape) std::cin >> s;
    for (auto& s : strides) std::cin >> s;
    std::size_t offset, q;
    std::cin >> offset >> q;
    for (std::size_t k = 0; k < q; ++k) {
        std::size_t pos = offset;
        bool ok = true;
        for (std::size_t d = 0; d < n; ++d) {
            std::size_t i;
            std::cin >> i;
            if (i >= shape[d]) ok = false;
            pos += i * strides[d];
        }
        if (ok) std::cout << pos << '\n';
        else std::cout << "out of range\n";
    }
}
```

```hint
Read **all** `n` indices of a query even if an early one is out of range, or the next query starts in
the wrong place.
```

```stdin
2
3 4
8 1
4
3
0 0
2 3
1 2
```

```expected
4
23
14
```

```stdin
3
4 2 3
1 12 4
0
4
0 0 0
3 1 2
1 0 1
0 2 0
```

```expected
0
23
5
out of range
```

```stdin
2
2 2
0 1
5
3
1 1
0 0
1 2
```

```expected hidden
6
5
out of range
```
:::

:::exercise Materialize a permuted view {medium}
Start from a contiguous tensor whose storage is `0, 1, ..., numel - 1`. Apply `permute(p)`: new dimension
`d` is old dimension `p[d]`. Report the view's metadata, whether it is contiguous, and the elements in
row-major order of the view (what `contiguous()` would copy).

A tensor is contiguous when, for every dimension whose size is **greater than 1**, its stride equals the
contiguous stride of its shape.

**Input:** `n` (1 to 5), the `n` sizes, then the permutation `p` (`n` distinct values `0..n-1`).
**Output:**

```
shape: S0 S1 ...
strides: T0 T1 ...
contiguous: yes|no
data: v0 v1 ... (all numel values)
```

```cpp starter
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<std::size_t> shape(n), perm(n);
    for (auto& s : shape) std::cin >> s;
    for (auto& p : perm) std::cin >> p;
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <vector>

std::vector<std::size_t> contiguous_strides(const std::vector<std::size_t>& shape) {
    std::vector<std::size_t> st(shape.size());
    std::size_t s = 1;
    for (std::size_t d = shape.size(); d-- > 0;) {
        st[d] = s;
        s *= shape[d];
    }
    return st;
}

bool next_index(std::vector<std::size_t>& idx, const std::vector<std::size_t>& shape) {
    for (std::size_t d = shape.size(); d-- > 0;) {
        if (++idx[d] < shape[d]) return true;
        idx[d] = 0;
    }
    return false;
}

void print_list(const char* label, const std::vector<std::size_t>& v) {
    std::cout << label;
    for (std::size_t x : v) std::cout << ' ' << x;
    std::cout << '\n';
}

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<std::size_t> shape(n), perm(n);
    for (auto& s : shape) std::cin >> s;
    for (auto& p : perm) std::cin >> p;

    std::vector<std::size_t> old_strides = contiguous_strides(shape);
    std::vector<std::size_t> vshape(n), vstrides(n);
    for (std::size_t d = 0; d < n; ++d) {
        vshape[d] = shape[perm[d]];
        vstrides[d] = old_strides[perm[d]];
    }

    std::vector<std::size_t> want = contiguous_strides(vshape);
    bool contiguous = true;
    for (std::size_t d = 0; d < n; ++d)
        if (vshape[d] > 1 && vstrides[d] != want[d]) contiguous = false;

    print_list("shape:", vshape);
    print_list("strides:", vstrides);
    std::cout << "contiguous: " << (contiguous ? "yes" : "no") << '\n';
    std::cout << "data:";
    std::vector<std::size_t> idx(n, 0);
    do {
        std::size_t pos = 0;
        for (std::size_t d = 0; d < n; ++d) pos += idx[d] * vstrides[d];
        std::cout << ' ' << pos;
    } while (next_index(idx, vshape));
    std::cout << '\n';
}
```

```hint
The view's shape and strides are both "gathered" with the permutation: `vshape[d] = shape[p[d]]`,
`vstrides[d] = strides[p[d]]`.
```

```hint
Visit the view's indices with the odometer from the lesson and print `sum(idx[d] * vstrides[d])` (the
offset is 0, and storage holds its own positions).
```

```hint
Permuting only dimensions of size 1 (for example shape `(1, 5, 1)` with `p = (2, 1, 0)`) keeps the
tensor contiguous.
```

```stdin
2
2 3
1 0
```

```expected
shape: 3 2
strides: 1 3
contiguous: no
data: 0 3 1 4 2 5
```

```stdin
3
2 3 4
2 0 1
```

```expected
shape: 4 2 3
strides: 1 12 4
contiguous: no
data: 0 4 8 12 16 20 1 5 9 13 17 21 2 6 10 14 18 22 3 7 11 15 19 23
```

```stdin
3
1 5 1
2 1 0
```

```expected hidden
shape: 1 5 1
strides: 1 1 5
contiguous: yes
data: 0 1 2 3 4
```

```stdin
3
2 2 2
0 1 2
```

```expected hidden
shape: 2 2 2
strides: 4 2 1
contiguous: yes
data: 0 1 2 3 4 5 6 7
```
:::
