---
title: Broadcasting, Elementwise Ops and Reductions
summary: The NumPy/PyTorch broadcasting rules, how a stride of 0 implements them without copying, elementwise kernels over strided tensors, and reductions along an axis, including why the order of a floating-point sum must be fixed for reproducible results.
---

Adding a bias vector to every row of a batch, scaling each channel of an image, subtracting a row's max
before a softmax: all of these combine tensors of **different** shapes. Instead of making you copy the
smaller tensor until it matches, frameworks **broadcast** it. The rules are the same in NumPy, PyTorch,
TensorFlow, ONNX and ggml (where they are a bit stricter), so learning them once pays off everywhere.

## The broadcasting rules

To combine shapes `A` and `B`:

1. **Align them on the right.** If one has fewer dimensions, pad it on the **left** with 1s.
2. Compare dimension by dimension. Two sizes are compatible when they are **equal**, or when one of them
   is **1**.
3. The result size is the larger one. A size-1 dimension is stretched (repeated) along that axis.

```
  A:      8 x 1 x 6 x 1
  B:          7 x 1 x 5
  ->      8 x 7 x 6 x 5

  A:          3 x 4
  B:              3          4 vs 3: incompatible
```

Common uses:

| Expression | Shapes | What it does |
| --- | --- | --- |
| `X + b` | `(batch, features) + (features)` | add a bias to every row |
| `X - X.max(dim=1, keepdim=True)` | `(batch, classes) - (batch, 1)` | stable softmax: subtract each row's max |
| `img * scale` | `(C, H, W) * (C, 1, 1)` | per-channel scaling |
| `a[:, None] - b[None, :]` | `(n, 1) - (1, m)` | all pairwise differences, an `n x m` table |

## Broadcasting is a stride of zero

Stretching a size-1 dimension does not need memory. Give it **stride 0**: moving along it then stays on
the same element. This "expand" is a view, just like transpose:

```
b = [10 20 30]                     shape (3),    strides (1)
b.expand(2, 3)                     shape (2, 3), strides (0, 1)
   index (1, 2) -> 1*0 + 2*1 = 2   -> 30
```

So a broadcasting binary op is: compute the result shape, expand both inputs to it with stride-0 views,
then run one loop over the result's indices.

```cpp run
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <stdexcept>
#include <vector>

using Shape = std::vector<std::size_t>;

struct View {               // a read-only strided view over a flat buffer
    const std::vector<int>* data;
    Shape shape, strides;
};

Shape contiguous_strides(const Shape& s) {
    Shape st(s.size());
    std::size_t r = 1;
    for (std::size_t d = s.size(); d-- > 0;) st[d] = r, r *= s[d];
    return st;
}

Shape broadcast_shape(const Shape& a, const Shape& b) {
    std::size_t n = std::max(a.size(), b.size());
    Shape out(n);
    for (std::size_t i = 0; i < n; ++i) {             // i counts from the right
        std::size_t da = i < a.size() ? a[a.size() - 1 - i] : 1;
        std::size_t db = i < b.size() ? b[b.size() - 1 - i] : 1;
        if (da != db && da != 1 && db != 1) throw std::invalid_argument("incompatible shapes");
        out[n - 1 - i] = std::max(da, db);
    }
    return out;
}

// Expand a contiguous tensor of shape s to `target`: stride 0 on stretched and missing dims.
View expand(const std::vector<int>& data, const Shape& s, const Shape& target) {
    Shape st = contiguous_strides(s), out(target.size(), 0);
    std::size_t lead = target.size() - s.size();
    for (std::size_t d = 0; d < s.size(); ++d)
        out[lead + d] = (s[d] == 1 && target[lead + d] != 1) ? 0 : st[d];
    return {&data, target, out};
}

int main() {
    std::vector<int> x{1, 2, 3, 4, 5, 6};   // shape (2, 3)
    std::vector<int> b{10, 20, 30};         // shape (3)
    Shape out = broadcast_shape({2, 3}, {3});
    View vx = expand(x, {2, 3}, out), vb = expand(b, {3}, out);
    std::cout << "b strides after expand: " << vb.strides[0] << ' ' << vb.strides[1] << '\n';
    for (std::size_t i = 0; i < out[0]; ++i) {
        for (std::size_t j = 0; j < out[1]; ++j) {
            int xv = (*vx.data)[i * vx.strides[0] + j * vx.strides[1]];
            int bv = (*vb.data)[i * vb.strides[0] + j * vb.strides[1]];
            std::cout << xv + bv << ' ';
        }
        std::cout << '\n';
    }
    try {
        broadcast_shape({3, 4}, {3});
    } catch (const std::invalid_argument& e) {
        std::cout << "(3,4) + (3): " << e.what() << '\n';
    }
}
```

```output
b strides after expand: 0 1
11 22 33
14 25 36
(3,4) + (3): incompatible shapes
```

> **Warning:** Broadcasting is convenient and dangerous. `(n) - (n, 1)` silently produces an `n x n`
> matrix: a famous source of "my loss is huge and the model doesn't learn" bugs when a target vector
> of shape `(n, 1)` meets predictions of shape `(n)`. When shapes surprise you, print them.

## Elementwise kernels

Unary ops (`relu`, `exp`, `neg`) and binary ops (`add`, `mul`, `max`) apply a function at every index.
A general kernel walks the output indices with the odometer and computes each input's offset from its
strides. Real libraries add a **fast path**: if all operands are contiguous and the same shape, the op
is a single flat loop the compiler can vectorize:

```cpp
if (a.is_contiguous() && b.is_contiguous() && a.shape() == b.shape()) {
    for (std::size_t i = 0; i < n; ++i) out[i] = a_ptr[i] + b_ptr[i];   // SIMD-friendly
} else {
    // strided odometer loop
}
```

PyTorch's `TensorIterator` is a large, careful version of exactly this decision (it also merges
adjacent dimensions that happen to be contiguous with each other, so a "strided" op often becomes a
flat loop after all).

## Reductions

A **reduction** collapses one axis with an associative operation: `sum`, `mean`, `max`, `min`,
`argmax`, `prod`. Reducing axis `d` of shape `(s0, ..., s_{n-1})` gives the shape with `s_d` removed,
or with `s_d` replaced by 1 if you ask for `keepdim` (handy for broadcasting the result back, like the
softmax max-subtraction above).

For a `(2, 3)` tensor `[[1, 5, 2], [7, 0, 7]]`:

| Call | Result | Shape |
| --- | --- | --- |
| `sum(dim=0)` | `[8, 5, 9]` | `(3)` |
| `sum(dim=1)` | `[8, 14]` | `(2)` |
| `sum(dim=1, keepdim=True)` | `[[8], [14]]` | `(2, 1)` |
| `argmax(dim=1)` | `[1, 0]` | `(2)` |

`argmax` of `[7, 0, 7]` is `0`: frameworks return the **first** maximal index, and so will we.

## Reduction order and reproducibility

Floating-point addition is **not associative**: `(a + b) + c` can differ from `a + (b + c)`. A sum's
result therefore depends on the **order** of the additions, and a parallel sum (each thread sums a chunk,
then the chunks are combined) generally differs from a sequential one in the last bits.

```cpp run
#include <format>
#include <iostream>
#include <vector>

int main() {
    std::vector<double> v;
    for (int i = 0; i < 10; ++i) v.push_back(0.1);
    v.push_back(1e16);
    v.push_back(-1e16);

    double forward = 0;
    for (double x : v) forward += x;
    double backward = 0;
    for (auto it = v.rbegin(); it != v.rend(); ++it) backward += *it;
    double chunked = 0;                              // two "threads": [0, 6) and [6, 12)
    double c0 = 0, c1 = 0;
    for (int i = 0; i < 6; ++i) c0 += v[i];
    for (int i = 6; i < 12; ++i) c1 += v[i];
    chunked = c0 + c1;
    std::cout << std::format("forward  {}\nbackward {}\nchunked  {}\n", forward, backward, chunked);
}
```

```output
forward  0
backward 0.9999999999999999
chunked  0.6
```

Three orders, three answers (the exact sum is `1`), and two of them are catastrophically wrong for
this extreme input: adding `0.1` to `1e16` does nothing, because neighboring doubles near `1e16` are 2
apart. Even on
ordinary data, results differ in the last bits. That matters in ML because training is chaotic: a
1-ulp difference in step 1 can become a different model after 10,000 steps.

The rule this module follows, and that frameworks offer as a "deterministic mode": **fix the
partitioning and the combine order**. Split the work into the same chunks regardless of how many threads
run, and add the partial results in a fixed order (chunk 0, then 1, then 2...). Then the answer is the
same on every run. PyTorch's `torch.use_deterministic_algorithms(True)` exists because some GPU kernels
use atomic adds, whose order depends on thread scheduling.

:::quiz
Which shape does `(4, 1, 3) + (5, 1)` produce?

- [ ] an error: the number of dimensions differs
- [x] `(4, 5, 3)`
- [ ] `(4, 5, 1)`
- [ ] `(5, 4, 3)`

Pad on the left: `(5, 1)` becomes `(1, 5, 1)`. Then dimension by dimension: `4 vs 1 -> 4`,
`1 vs 5 -> 5`, `3 vs 1 -> 3`.
:::

:::quiz
`b` has shape `(3)` and is expanded to `(1000, 3)` to be added to a batch. How much extra memory does
the expanded view use, and what are its strides?

- [ ] 3000 extra elements; strides `(3, 1)`
- [ ] 3000 extra elements; strides `(0, 1)`
- [x] none; strides `(0, 1)`
- [ ] none; strides `(1, 0)`

An expanded dimension has stride 0, so all 1000 rows read the same 3 elements. Only the metadata is new.
:::

:::exercise Broadcast shapes {easy}
Apply the broadcasting rules to pairs of shapes.

**Input:** `q`, then `q` queries. Each query is `n` followed by `n` sizes, then `m` followed by `m` sizes
(`n, m >= 1`, sizes `>= 1`).
**Output:** for each query, the result sizes separated by spaces, or `incompatible`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    int q;
    std::cin >> q;
    while (q--) {
        // read both shapes, align them on the right
    }
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <vector>

std::vector<std::size_t> read_shape() {
    std::size_t n;
    std::cin >> n;
    std::vector<std::size_t> s(n);
    for (auto& x : s) std::cin >> x;
    return s;
}

int main() {
    int q;
    std::cin >> q;
    while (q--) {
        std::vector<std::size_t> a = read_shape(), b = read_shape();
        std::size_t n = std::max(a.size(), b.size());
        std::vector<std::size_t> out(n);
        bool ok = true;
        for (std::size_t i = 0; i < n; ++i) {
            std::size_t da = i < a.size() ? a[a.size() - 1 - i] : 1;
            std::size_t db = i < b.size() ? b[b.size() - 1 - i] : 1;
            if (da != db && da != 1 && db != 1) ok = false;
            out[n - 1 - i] = std::max(da, db);
        }
        if (!ok) {
            std::cout << "incompatible\n";
            continue;
        }
        for (std::size_t d = 0; d < n; ++d) std::cout << (d ? " " : "") << out[d];
        std::cout << '\n';
    }
}
```

```hint
Index both shapes **from the right**: position `i` (0 = last dimension) of a shape of length `len` is
`shape[len - 1 - i]`, or 1 when `i >= len`.
```

```stdin
3
4 8 1 6 1 3 7 1 5
2 3 4 1 3
2 2 1 2 1 3
```

```expected
8 7 6 5
incompatible
2 3
```

```stdin
4
1 1 1 1
3 4 1 3 2 5 1
1 5 2 5 5
3 2 3 4 3 2 1 4
```

```expected hidden
1
4 5 3
5 5
2 3 4
```
:::

:::exercise Broadcast and add {medium}
Add two integer tensors with broadcasting. Implement it the way frameworks do: compute the result
shape, give each input **stride-0** views onto it, then loop over the result's indices.

**Input:** tensor A as `n`, `n` sizes, then `prod(sizes)` integers in row-major order; then tensor B in
the same format.
**Output:** `incompatible` if the shapes can't broadcast. Otherwise line 1: `shape:` and the result
sizes; line 2: `data:` and the result's elements in row-major order (each preceded by one space).

```cpp starter
#include <cstddef>
#include <iostream>
#include <vector>

struct Tensor {
    std::vector<std::size_t> shape;
    std::vector<long long> data;
};

Tensor read_tensor() {
    Tensor t;
    std::size_t n;
    std::cin >> n;
    t.shape.resize(n);
    std::size_t count = 1;
    for (auto& s : t.shape) std::cin >> s, count *= s;
    t.data.resize(count);
    for (auto& x : t.data) std::cin >> x;
    return t;
}

int main() {
    Tensor a = read_tensor(), b = read_tensor();
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <vector>

using Shape = std::vector<std::size_t>;

struct Tensor {
    Shape shape;
    std::vector<long long> data;
};

Tensor read_tensor() {
    Tensor t;
    std::size_t n;
    std::cin >> n;
    t.shape.resize(n);
    std::size_t count = 1;
    for (auto& s : t.shape) std::cin >> s, count *= s;
    t.data.resize(count);
    for (auto& x : t.data) std::cin >> x;
    return t;
}

Shape contiguous_strides(const Shape& s) {
    Shape st(s.size());
    std::size_t r = 1;
    for (std::size_t d = s.size(); d-- > 0;) st[d] = r, r *= s[d];
    return st;
}

// strides of t viewed as `target` (stride 0 where t is stretched or missing)
Shape expanded_strides(const Shape& s, const Shape& target) {
    Shape st = contiguous_strides(s), out(target.size(), 0);
    std::size_t lead = target.size() - s.size();
    for (std::size_t d = 0; d < s.size(); ++d) out[lead + d] = s[d] == target[lead + d] ? st[d] : 0;
    return out;
}

bool next_index(Shape& idx, const Shape& shape) {
    for (std::size_t d = shape.size(); d-- > 0;) {
        if (++idx[d] < shape[d]) return true;
        idx[d] = 0;
    }
    return false;
}

int main() {
    Tensor a = read_tensor(), b = read_tensor();
    std::size_t n = std::max(a.shape.size(), b.shape.size());
    Shape out(n);
    for (std::size_t i = 0; i < n; ++i) {
        std::size_t da = i < a.shape.size() ? a.shape[a.shape.size() - 1 - i] : 1;
        std::size_t db = i < b.shape.size() ? b.shape[b.shape.size() - 1 - i] : 1;
        if (da != db && da != 1 && db != 1) {
            std::cout << "incompatible\n";
            return 0;
        }
        out[n - 1 - i] = std::max(da, db);
    }
    Shape sa = expanded_strides(a.shape, out), sb = expanded_strides(b.shape, out);

    std::cout << "shape:";
    for (std::size_t s : out) std::cout << ' ' << s;
    std::cout << "\ndata:";
    Shape idx(n, 0);
    do {
        std::size_t pa = 0, pb = 0;
        for (std::size_t d = 0; d < n; ++d) pa += idx[d] * sa[d], pb += idx[d] * sb[d];
        std::cout << ' ' << a.data[pa] + b.data[pb];
    } while (next_index(idx, out));
    std::cout << '\n';
}
```

```hint
A dimension of an input gets stride 0 when its size (1) differs from the result's size, and when it is
one of the padded leading dimensions that the input doesn't have at all.
```

```hint
Careful with a size-1 dimension where the **result** is also size 1: either stride works, because
the index along it is always 0.
```

```stdin
2 2 3
1 2 3 4 5 6
1 3
10 20 30
```

```expected
shape: 2 3
data: 11 22 33 14 25 36
```

```stdin
2 3 1
1 2 3
2 1 4
100 200 300 400
```

```expected
shape: 3 4
data: 101 201 301 401 102 202 302 402 103 203 303 403
```

```stdin
2 2 3
1 2 3 4 5 6
1 2
7 8
```

```expected hidden
incompatible
```

```stdin
1 1
5
3 2 1 2
1 2 3 4
```

```expected hidden
shape: 2 1 2
data: 6 7 8 9
```
:::

:::exercise Sum and argmax along an axis {medium}
Reduce an integer tensor along one axis, computing both the sum and the argmax (the **first** index of
the maximum) of each slice.

**Input:** `n`, `n` sizes, the elements in row-major order, then the axis `d` (`0 <= d < n`).
**Output:**

```
shape: <result sizes, axis d removed; nothing after "shape:" if the result is a scalar>
sum: <sums in row-major order of the result>
argmax: <argmax indices in the same order>
```

```cpp starter
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<std::size_t> shape(n);
    std::size_t count = 1;
    for (auto& s : shape) std::cin >> s, count *= s;
    std::vector<long long> data(count);
    for (auto& x : data) std::cin >> x;
    std::size_t axis;
    std::cin >> axis;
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
    std::size_t count = 1;
    for (auto& s : shape) std::cin >> s, count *= s;
    std::vector<long long> data(count);
    for (auto& x : data) std::cin >> x;
    std::size_t axis;
    std::cin >> axis;

    // View the tensor as (outer, len, inner): outer = sizes before the axis, inner = sizes after it.
    std::size_t outer = 1, inner = 1, len = shape[axis];
    for (std::size_t d = 0; d < axis; ++d) outer *= shape[d];
    for (std::size_t d = axis + 1; d < n; ++d) inner *= shape[d];

    std::vector<long long> sums;
    std::vector<std::size_t> args;
    for (std::size_t o = 0; o < outer; ++o) {
        for (std::size_t i = 0; i < inner; ++i) {
            long long s = 0, best = 0;
            std::size_t arg = 0;
            for (std::size_t k = 0; k < len; ++k) {
                long long v = data[(o * len + k) * inner + i];
                s += v;
                if (k == 0 || v > best) best = v, arg = k;
            }
            sums.push_back(s);
            args.push_back(arg);
        }
    }

    std::cout << "shape:";
    for (std::size_t d = 0; d < n; ++d)
        if (d != axis) std::cout << ' ' << shape[d];
    std::cout << "\nsum:";
    for (long long s : sums) std::cout << ' ' << s;
    std::cout << "\nargmax:";
    for (std::size_t a : args) std::cout << ' ' << a;
    std::cout << '\n';
}
```

```hint
Any reduction over one axis can be seen as a 3-D problem `(outer, len, inner)`: `outer` is the product
of the sizes before the axis, `inner` the product of those after it. Element `(o, k, i)` is at
`(o * len + k) * inner + i`.
```

```hint
Use a strict `>` when updating the argmax, so a later equal value doesn't replace the first one.
```

```stdin
2 2 3
1 5 2 7 0 7
1
```

```expected
shape: 2
sum: 8 14
argmax: 1 0
```

```stdin
2 2 3
1 5 2 7 0 7
0
```

```expected
shape: 3
sum: 8 5 9
argmax: 1 0 1
```

```stdin
3 2 2 3
3 -1 4 1 -5 9 2 6 5 3 5 -8
1
```

```expected hidden
shape: 2 3
sum: 4 -6 13 5 11 -3
argmax: 0 0 1 1 0 0
```

```stdin
1 4
-3 -3 -7 -3
0
```

```expected hidden
shape:
sum: -16
argmax: 0
```
:::
