---
title: "Tensors and Performance: Challenges"
summary: Hard problems that build the core of a tensor library, from a strided view engine and a broadcasting batched matmul on threads to im2col convolution, per-channel int8 GEMM, float16 conversion and a numerically stable softmax over any axis.
---

These problems are **hard**: each is a piece of a real tensor library, specified precisely enough that
your output must match to the last digit. You decide the design. Hidden tests cover the edge cases
(size-1 dimensions, empty thread ranges, subnormal numbers, extreme logits), so read the specification
twice and test the corners yourself before you submit.

All printed real numbers use a fixed number of decimals (for example `std::format("{:.4f}", x)`), and a
value that would print as `-0.0000` is printed as `0.0000`. The tests were chosen so that correct
solutions agree in every printed digit even if they add up in a slightly different order.

## Warm-up: predict the output

:::quiz
`x` is a contiguous tensor of shape `(2, 3, 4)` holding `0..23`. `y = x.permute(2, 0, 1)` and then
`z = y.select(0, 1)` (index 1 along the first dimension). What is `z[1][2]`?

- [ ] `23`
- [x] `21`
- [ ] `17`
- [ ] `9`

`x` has strides `(12, 4, 1)`. `y` has shape `(4, 2, 3)` and strides `(1, 12, 4)`. Selecting index 1 of
dimension 0 adds `1 * 1` to the offset and drops that dimension: `z` has shape `(2, 3)`, strides
`(12, 4)`, offset `1`. So `z[1][2]` is at `1 + 12 + 8 = 21`, which is `x[1][2][1]`.
:::

:::quiz
An int8 GEMM accumulates `sum_k qA * qB` in a signed 32-bit integer. Which reduction length `K`
is the first that **can** overflow when every value is `-127` or `127`?

- [ ] `K = 16130`
- [ ] `K = 65536`
- [x] `K = 133144`
- [ ] it never overflows, because `127 * 127` fits in 16 bits

Each product is at most `16129` in magnitude. `2^31 - 1 = 2147483647`, and `2147483647 / 16129 =
133143.3`, so `133143` products always fit and `133144` can exceed the range (signed overflow is
undefined behavior in C++). Real kernels split very long sums or use 64-bit accumulators there.
:::

## Problems

:::exercise Strided view engine {hard}
Implement the core of a tensor library: a view with shared storage, shape, strides and offset, and the
zero-copy operations on it.

The program starts with a contiguous tensor of the given shape whose storage holds `0, 1, 2, ...`. Then
it applies commands, each to the **current** tensor (replacing it):

| Command | Effect | Output |
| --- | --- | --- |
| `transpose a b` | swap dimensions `a` and `b` | none |
| `permute p0 ... p(n-1)` | new dimension `d` is old dimension `p[d]` | none |
| `slice d start stop step` | keep indices `start, start+step, ... < stop` of dimension `d` (`0 <= start < stop <= size`, `step >= 1`) | none |
| `select d i` | index dimension `d` at `i` and remove it (`i < size`) | none |
| `reshape k s1 ... sk` | reinterpret in row-major order with a new shape | `error` if the element counts differ (tensor unchanged); else `view` if the tensor is contiguous (new contiguous strides, same offset), else `copy` (materialize into new storage, offset 0) |
| `contiguous` | make contiguous | `view` if it already is (nothing changes), else `copy` |
| `get i0 ... i(n-1)` | read one element (as many indices as dimensions) | the value, or `out of range` |
| `info` | describe | `shape [S0, S1] strides [T0, T1] offset O contiguous yes/no` |

"Contiguous" means every dimension of size greater than 1 has the row-major stride for the shape.
A 0-dimensional tensor (after selecting every dimension away) prints `shape [] strides []`, and `get`
then takes no indices. Materializing copies the elements in row-major order of the view, so after a
`copy` the stored **values** are no longer equal to their positions.

**Input:** `n` and `n` sizes (each `>= 1`, at most 1000 elements), then commands until end of input.
Arguments of `transpose`, `permute`, `slice` and `select` are always valid.

```cpp starter
#include <cstddef>
#include <iostream>
#include <memory>
#include <string>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include <vector>

using Shape = std::vector<std::size_t>;

Shape contiguous_strides(const Shape& s) {
    Shape st(s.size());
    std::size_t r = 1;
    for (std::size_t d = s.size(); d-- > 0;) st[d] = r, r *= s[d];
    return st;
}

std::size_t numel(const Shape& s) {
    std::size_t n = 1;
    for (std::size_t x : s) n *= x;
    return n;
}

bool next_index(Shape& idx, const Shape& shape) {
    for (std::size_t d = shape.size(); d-- > 0;) {
        if (++idx[d] < shape[d]) return true;
        idx[d] = 0;
    }
    return false;
}

struct Tensor {
    std::shared_ptr<std::vector<long long>> storage;
    Shape shape, strides;
    std::size_t offset = 0;

    bool is_contiguous() const {
        Shape want = contiguous_strides(shape);
        for (std::size_t d = 0; d < shape.size(); ++d)
            if (shape[d] > 1 && strides[d] != want[d]) return false;
        return true;
    }
    long long at(const Shape& idx) const {
        std::size_t pos = offset;
        for (std::size_t d = 0; d < shape.size(); ++d) pos += idx[d] * strides[d];
        return (*storage)[pos];
    }
    void materialize() {
        auto fresh = std::make_shared<std::vector<long long>>();
        fresh->reserve(numel(shape));
        Shape idx(shape.size(), 0);
        do fresh->push_back(at(idx));
        while (next_index(idx, shape));
        storage = fresh;
        strides = contiguous_strides(shape);
        offset = 0;
    }
};

void print_list(const Shape& v) {
    std::cout << '[';
    for (std::size_t i = 0; i < v.size(); ++i) std::cout << (i ? ", " : "") << v[i];
    std::cout << ']';
}

int main() {
    std::size_t n;
    std::cin >> n;
    Tensor t;
    t.shape.resize(n);
    for (auto& s : t.shape) std::cin >> s;
    t.strides = contiguous_strides(t.shape);
    t.storage = std::make_shared<std::vector<long long>>(numel(t.shape));
    for (std::size_t i = 0; i < t.storage->size(); ++i) (*t.storage)[i] = static_cast<long long>(i);

    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "transpose") {
            std::size_t a, b;
            std::cin >> a >> b;
            std::swap(t.shape[a], t.shape[b]);
            std::swap(t.strides[a], t.strides[b]);
        } else if (cmd == "permute") {
            Shape p(t.shape.size()), ns(p.size()), nt(p.size());
            for (auto& x : p) std::cin >> x;
            for (std::size_t d = 0; d < p.size(); ++d) ns[d] = t.shape[p[d]], nt[d] = t.strides[p[d]];
            t.shape = ns;
            t.strides = nt;
        } else if (cmd == "slice") {
            std::size_t d, start, stop, step;
            std::cin >> d >> start >> stop >> step;
            t.offset += start * t.strides[d];
            t.shape[d] = (stop - start + step - 1) / step;
            t.strides[d] *= step;
        } else if (cmd == "select") {
            std::size_t d, i;
            std::cin >> d >> i;
            t.offset += i * t.strides[d];
            t.shape.erase(t.shape.begin() + static_cast<std::ptrdiff_t>(d));
            t.strides.erase(t.strides.begin() + static_cast<std::ptrdiff_t>(d));
        } else if (cmd == "reshape") {
            std::size_t k;
            std::cin >> k;
            Shape ns(k);
            for (auto& x : ns) std::cin >> x;
            if (numel(ns) != numel(t.shape)) {
                std::cout << "error\n";
                continue;
            }
            if (t.is_contiguous()) {
                std::cout << "view\n";
            } else {
                t.materialize();
                std::cout << "copy\n";
            }
            t.shape = ns;
            t.strides = contiguous_strides(ns);
        } else if (cmd == "contiguous") {
            if (t.is_contiguous()) {
                std::cout << "view\n";
            } else {
                t.materialize();
                std::cout << "copy\n";
            }
        } else if (cmd == "get") {
            Shape idx(t.shape.size());
            bool ok = true;
            for (std::size_t d = 0; d < idx.size(); ++d) {
                std::cin >> idx[d];
                if (idx[d] >= t.shape[d]) ok = false;
            }
            if (ok) std::cout << t.at(idx) << '\n';
            else std::cout << "out of range\n";
        } else if (cmd == "info") {
            std::cout << "shape ";
            print_list(t.shape);
            std::cout << " strides ";
            print_list(t.strides);
            std::cout << " offset " << t.offset << " contiguous " << (t.is_contiguous() ? "yes" : "no") << '\n';
        }
    }
}
```

```hint
Keep the four parts separately: a `std::shared_ptr` to the storage, the shape, the strides and the
offset. Every view operation is a few lines that only touch the metadata.
```

```hint
`slice d start stop step`: the offset grows by `start * stride[d]`, the size becomes
`ceil((stop - start) / step)` and the stride is multiplied by `step`.
```

```hint
`reshape` on a non-contiguous tensor: first copy its elements in row-major order (odometer) into fresh
storage with contiguous strides and offset 0, **then** apply the new shape.
```

```stdin
2 2 3
info
transpose 0 1
info
get 2 1
reshape 1 6
get 1
info
get 6
```

```expected
shape [2, 3] strides [3, 1] offset 0 contiguous yes
shape [3, 2] strides [1, 3] offset 0 contiguous no
5
copy
3
shape [6] strides [1] offset 0 contiguous yes
out of range
```

```stdin
3 2 3 4
permute 2 0 1
info
select 0 1
info
get 1 2
slice 1 0 3 2
info
get 1 1
contiguous
info
get 1 1
```

```expected
shape [4, 2, 3] strides [1, 12, 4] offset 0 contiguous no
shape [2, 3] strides [12, 4] offset 1 contiguous no
21
shape [2, 2] strides [12, 8] offset 1 contiguous no
21
copy
shape [2, 2] strides [2, 1] offset 0 contiguous yes
21
```

```stdin
2 4 6
slice 0 1 4 1
info
reshape 2 4 4
reshape 3 3 3 2
info
select 0 2
select 0 1
select 0 0
info
get
reshape 2 1 1
get 0 0
```

```expected hidden
shape [3, 6] strides [6, 1] offset 6 contiguous yes
error
view
shape [3, 3, 2] strides [6, 2, 1] offset 6 contiguous yes
shape [] strides [] offset 20 contiguous yes
20
view
20
```

```stdin
3 1 5 1
transpose 0 2
info
permute 1 2 0
info
reshape 1 5
get 4
slice 0 1 5 3
info
get 0
get 1
get 2
reshape 2 2 2
```

```expected hidden
shape [1, 5, 1] strides [1, 1, 5] offset 0 contiguous yes
shape [5, 1, 1] strides [1, 5, 1] offset 0 contiguous yes
view
4
shape [2] strides [3] offset 1 contiguous no
1
4
out of range
error
```
:::

:::exercise Broadcasting batched matmul on threads {hard}
`torch.matmul` on tensors with more than two dimensions treats the last two as matrices and
**broadcasts** all leading "batch" dimensions. Implement it, parallelized over output rows.

**Generated data:** use the track's splitmix64 `Rng` (from the ML foundations module):

```cpp
struct Rng {
    std::uint64_t state;
    explicit Rng(std::uint64_t seed) : state(seed) {}
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
    std::uint64_t below(std::uint64_t n) { return next() % n; }
};
```

With `Rng rng(seed)`, fill **A** in row-major order and then **B**, each element being
`static_cast<long long>(rng.below(19)) - 9`.

**Rules:** A has shape `(batchA..., M, K)` and B has shape `(batchB..., K2, N)`, both with at least
2 dimensions. If `K != K2`, or the batch shapes don't broadcast (right-aligned, equal or 1), print
`incompatible`. Otherwise the result has shape `(broadcast batch..., M, N)`.

**Threads:** the result has `R = (number of batches) * M` rows. Use `T` threads (`1 <= T <= 8`); thread
`t` computes rows `[t*R/T, (t+1)*R/T)`.

**Input:** `T seed`, then A's dimension count and sizes, then B's.
**Output:**

```
shape: <result sizes>
checksum: <sum over the result's row-major flat index f of C[f] * (f % 7 + 1)>
last row: <the N values of the result's last row>
```

```cpp starter
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    std::size_t threads;
    std::uint64_t seed;
    std::cin >> threads >> seed;
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <iostream>
#include <thread>
#include <vector>

using Shape = std::vector<std::size_t>;

struct Rng {
    std::uint64_t state;
    explicit Rng(std::uint64_t seed) : state(seed) {}
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
    std::uint64_t below(std::uint64_t n) { return next() % n; }
};

Shape read_shape() {
    std::size_t n;
    std::cin >> n;
    Shape s(n);
    for (auto& x : s) std::cin >> x;
    return s;
}

std::size_t numel(const Shape& s) {
    std::size_t n = 1;
    for (std::size_t x : s) n *= x;
    return n;
}

// For each flat index of `out_batch`, the index of the matching matrix in a tensor whose batch shape is `b`.
std::vector<std::size_t> batch_map(const Shape& b, const Shape& out_batch) {
    std::size_t lead = out_batch.size() - b.size();
    Shape st(out_batch.size(), 0);
    std::size_t r = 1;
    for (std::size_t d = b.size(); d-- > 0;) {
        st[lead + d] = b[d] == 1 ? 0 : r;   // stride 0 for broadcast dimensions
        r *= b[d];
    }
    std::vector<std::size_t> map;
    Shape idx(out_batch.size(), 0);
    for (std::size_t f = 0; f < numel(out_batch); ++f) {
        std::size_t pos = 0;
        for (std::size_t d = 0; d < idx.size(); ++d) pos += idx[d] * st[d];
        map.push_back(pos);
        for (std::size_t d = idx.size(); d-- > 0;) {
            if (++idx[d] < out_batch[d]) break;
            idx[d] = 0;
        }
    }
    return map;
}

int main() {
    std::size_t threads;
    std::uint64_t seed;
    std::cin >> threads >> seed;
    Shape sa = read_shape(), sb = read_shape();
    Rng rng(seed);
    std::vector<long long> a(numel(sa)), b(numel(sb));
    for (auto& x : a) x = static_cast<long long>(rng.below(19)) - 9;
    for (auto& x : b) x = static_cast<long long>(rng.below(19)) - 9;

    std::size_t m = sa[sa.size() - 2], k = sa.back(), k2 = sb[sb.size() - 2], n = sb.back();
    Shape ba(sa.begin(), sa.end() - 2), bb(sb.begin(), sb.end() - 2);
    std::size_t nd = std::max(ba.size(), bb.size());
    Shape out_batch(nd);
    bool ok = k == k2;
    for (std::size_t i = 0; i < nd && ok; ++i) {
        std::size_t da = i < ba.size() ? ba[ba.size() - 1 - i] : 1;
        std::size_t db = i < bb.size() ? bb[bb.size() - 1 - i] : 1;
        if (da != db && da != 1 && db != 1) ok = false;
        out_batch[nd - 1 - i] = std::max(da, db);
    }
    if (!ok) {
        std::cout << "incompatible\n";
        return 0;
    }
    std::vector<std::size_t> map_a = batch_map(ba, out_batch), map_b = batch_map(bb, out_batch);
    std::size_t batches = numel(out_batch), rows = batches * m;
    std::vector<long long> c(rows * n, 0);

    auto work = [&](std::size_t r0, std::size_t r1) {
        for (std::size_t r = r0; r < r1; ++r) {
            std::size_t bi = r / m, i = r % m;
            const long long* ap = a.data() + map_a[bi] * m * k + i * k;
            const long long* bp = b.data() + map_b[bi] * k * n;
            long long* cp = c.data() + r * n;
            for (std::size_t p = 0; p < k; ++p)
                for (std::size_t j = 0; j < n; ++j) cp[j] += ap[p] * bp[p * n + j];
        }
    };
    std::vector<std::thread> pool;
    for (std::size_t t = 0; t < threads; ++t) pool.emplace_back(work, t * rows / threads, (t + 1) * rows / threads);
    for (auto& th : pool) th.join();

    std::cout << "shape:";
    for (std::size_t s : out_batch) std::cout << ' ' << s;
    std::cout << ' ' << m << ' ' << n << '\n';
    long long sum = 0;
    for (std::size_t f = 0; f < c.size(); ++f) sum += c[f] * static_cast<long long>(f % 7 + 1);
    std::cout << "checksum: " << sum << "\nlast row:";
    for (std::size_t j = 0; j < n; ++j) std::cout << ' ' << c[(rows - 1) * n + j];
    std::cout << '\n';
}
```

```hint
Split the shapes into batch part and matrix part. Broadcast the batch parts with the usual rules; then
for each output batch you need "which matrix of A" and "which matrix of B": that is an index computed
with stride 0 for broadcast dimensions.
```

```hint
Output row `r` belongs to batch `r / M` and is row `r % M` of that batch's matrix. Each thread can then
loop over its rows independently, and no two threads write the same element.
```

```hint
Generate **all** of A before B, even if the shapes turn out to be incompatible later (in that case you
print `incompatible` anyway, so the order only matters for valid inputs).
```

```stdin
2 42
2 2 3
2 3 2
```

```expected
shape: 2 2
checksum: 366
last row: 12 64
```

```stdin
3 7
3 2 2 3
2 3 4
```

```expected
shape: 2 2 4
checksum: 468
last row: -49 14 -35 -7
```

```stdin
4 2024
4 3 1 4 5
3 2 5 2
```

```expected hidden
shape: 3 2 4 2
checksum: -2733
last row: -187 -27
```

```stdin
8 99
3 1 3 4
3 3 4 2
```

```expected hidden
shape: 3 3 2
checksum: 986
last row: 101 37
```

```stdin
1 5
2 3 4
2 5 2
```

```expected hidden
incompatible
```

```checks
must std::(thread|jthread) :: Compute the rows on std::thread workers.
must 0x9[eE]3779[bB]97[fF]4[aA]7[cC]15 :: Use the track's splitmix64 Rng.
```
:::

:::exercise Convolution as im2col plus GEMM {hard}
Implement a convolution layer the way Caffe and ggml do: build the im2col matrix, then multiply the
filter matrix by it and add the bias.

**Input:** `C H W` and the image (`C*H*W` integers, channel-major); then `F K S P` (filters, kernel size,
stride, padding); then for each of the `F` filters its `C*K*K` weights (channel, kernel row, kernel
column order) followed by its bias.
**Output:** line 1: `im2col: R x Q` (the matrix size, `R = C*K*K`, `Q = OH*OW`). Then for each filter a
line `filter f:` followed by `OH` lines of `OW` integers. `OH = (H + 2P - K) / S + 1`, and
`OW` likewise; both are at least 1. Out-of-image positions read as 0.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int c, h, w;
    std::cin >> c >> h >> w;
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    int c, h, w;
    std::cin >> c >> h >> w;
    std::vector<long long> img(c * h * w);
    for (auto& v : img) std::cin >> v;
    int f, k, s, p;
    std::cin >> f >> k >> s >> p;
    const int r_n = c * k * k;
    std::vector<long long> wt(f * r_n), bias(f);
    for (int i = 0; i < f; ++i) {
        for (int r = 0; r < r_n; ++r) std::cin >> wt[i * r_n + r];
        std::cin >> bias[i];
    }
    const int oh_n = (h + 2 * p - k) / s + 1, ow_n = (w + 2 * p - k) / s + 1, q_n = oh_n * ow_n;

    // im2col: r_n x q_n
    std::vector<long long> cols(static_cast<std::size_t>(r_n) * q_n, 0);
    for (int ic = 0; ic < c; ++ic)
        for (int ki = 0; ki < k; ++ki)
            for (int kj = 0; kj < k; ++kj) {
                int r = (ic * k + ki) * k + kj;
                for (int oh = 0; oh < oh_n; ++oh)
                    for (int ow = 0; ow < ow_n; ++ow) {
                        int y = oh * s - p + ki, x = ow * s - p + kj;
                        if (y >= 0 && y < h && x >= 0 && x < w) cols[r * q_n + oh * ow_n + ow] = img[(ic * h + y) * w + x];
                    }
            }

    // GEMM: (f x r_n) * (r_n x q_n), i-k-j order, then bias
    std::vector<long long> out(static_cast<std::size_t>(f) * q_n, 0);
    for (int i = 0; i < f; ++i) {
        for (int r = 0; r < r_n; ++r) {
            long long a = wt[i * r_n + r];
            for (int q = 0; q < q_n; ++q) out[i * q_n + q] += a * cols[r * q_n + q];
        }
        for (int q = 0; q < q_n; ++q) out[i * q_n + q] += bias[i];
    }

    std::cout << "im2col: " << r_n << " x " << q_n << '\n';
    for (int i = 0; i < f; ++i) {
        std::cout << "filter " << i << ":\n";
        for (int oh = 0; oh < oh_n; ++oh) {
            for (int ow = 0; ow < ow_n; ++ow) std::cout << (ow ? " " : "") << out[i * q_n + oh * ow_n + ow];
            std::cout << '\n';
        }
    }
}
```

```hint
Once the im2col matrix exists, the convolution is just "filter matrix (F x R) times cols (R x Q)". The
row index of the filter weights and of the im2col matrix must use the same order: `(c*K + ki)*K + kj`.
```

```hint
Watch the corners: with padding, output position `(0, 0)` reads input `(-P, -P)` for kernel offset
`(0, 0)`, which is zero.
```

```stdin
1 3 3
1 2 3 4 5 6 7 8 9
1 2 1 0
1 0 0 -1 0
```

```expected
im2col: 4 x 4
filter 0:
-4 -4
-4 -4
```

```stdin
2 3 3
1 2 3 4 5 6 7 8 9
9 8 7 6 5 4 3 2 1
2 3 1 1
0 0 0 0 1 0 0 0 0 0 0 0 0 1 0 0 0 0 0
1 1 1 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 -5
```

```expected
im2col: 18 x 9
filter 0:
10 10 10
10 10 10
10 10 10
filter 1:
7 16 11
22 40 28
19 34 23
```

```stdin
1 4 5
1 -2 3 0 2
0 1 -1 4 1
2 2 0 -3 1
-1 0 1 1 0
2 3 2 1
1 2 1 0 -1 0 1 2 1 0
-1 0 1 -2 0 2 -1 0 1 3
```

```expected hidden
im2col: 9 x 6
filter 0:
0 0 4
-3 6 6
filter 1:
0 10 -1
8 -3 4
```

```stdin
1 1 1
4
1 3 1 1
1 1 1 1 2 1 1 1 1 -1
```

```expected hidden
im2col: 9 x 1
filter 0:
7
```
:::

:::exercise Per-channel int8 GEMM {hard}
Quantize `A` per **row** and `B` per **column** (symmetric int8), multiply with an **int32**
accumulator, dequantize, and compare with the floating-point result.

For row `i` of A: `sA[i] = max_k |A[i][k]| / 127` (or `1` if the row is all zeros), and
`qA[i][k] = clamp(round(A[i][k] / sA[i]), -127, 127)`. Column `j` of B likewise with `sB[j]`. Then
`acc[i][j] = sum_k qA[i][k] * qB[k][j]` (as `std::int32_t`), `Cq[i][j] = sA[i] * sB[j] * acc[i][j]`,
and the reference `C[i][j] = sum_k A[i][k] * B[k][j]` in `double`. Use `std::round`.

**Input:** `M K N tol`, then `A` (`M x K`), then `B` (`K x N`).
**Output:**

```
row scales: sA[0] ... (6 decimals)
col scales: sB[0] ... (6 decimals)
acc:
<M rows of N integers>
dequantized:
<M rows of N values, 4 decimals>
max abs error: E (6 decimals)
PASS            (if E <= tol, else FAIL)
```

```cpp starter
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int m, k, n;
    double tol;
    std::cin >> m >> k >> n >> tol;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

std::int32_t quantize(double x, double scale) {
    return static_cast<std::int32_t>(std::clamp(std::round(x / scale), -127.0, 127.0));
}

int main() {
    int m, k, n;
    double tol;
    std::cin >> m >> k >> n >> tol;
    std::vector<double> a(m * k), b(k * n);
    for (auto& x : a) std::cin >> x;
    for (auto& x : b) std::cin >> x;

    std::vector<double> sa(m), sb(n);
    for (int i = 0; i < m; ++i) {
        double amax = 0;
        for (int p = 0; p < k; ++p) amax = std::max(amax, std::abs(a[i * k + p]));
        sa[i] = amax > 0 ? amax / 127 : 1.0;
    }
    for (int j = 0; j < n; ++j) {
        double amax = 0;
        for (int p = 0; p < k; ++p) amax = std::max(amax, std::abs(b[p * n + j]));
        sb[j] = amax > 0 ? amax / 127 : 1.0;
    }
    std::vector<std::int8_t> qa(m * k), qb(k * n);
    for (int i = 0; i < m; ++i)
        for (int p = 0; p < k; ++p) qa[i * k + p] = static_cast<std::int8_t>(quantize(a[i * k + p], sa[i]));
    for (int p = 0; p < k; ++p)
        for (int j = 0; j < n; ++j) qb[p * n + j] = static_cast<std::int8_t>(quantize(b[p * n + j], sb[j]));

    std::vector<std::int32_t> acc(m * n, 0);
    std::vector<double> ref(m * n, 0.0);
    for (int i = 0; i < m; ++i)
        for (int p = 0; p < k; ++p)
            for (int j = 0; j < n; ++j) {
                acc[i * n + j] += std::int32_t{qa[i * k + p]} * std::int32_t{qb[p * n + j]};
                ref[i * n + j] += a[i * k + p] * b[p * n + j];
            }

    std::cout << "row scales:";
    for (double s : sa) std::cout << ' ' << fmt(s, 6);
    std::cout << "\ncol scales:";
    for (double s : sb) std::cout << ' ' << fmt(s, 6);
    std::cout << "\nacc:\n";
    for (int i = 0; i < m; ++i) {
        for (int j = 0; j < n; ++j) std::cout << (j ? " " : "") << acc[i * n + j];
        std::cout << '\n';
    }
    std::cout << "dequantized:\n";
    double err = 0;
    for (int i = 0; i < m; ++i) {
        for (int j = 0; j < n; ++j) {
            double cq = sa[i] * sb[j] * acc[i * n + j];
            err = std::max(err, std::abs(cq - ref[i * n + j]));
            std::cout << (j ? " " : "") << fmt(cq, 4);
        }
        std::cout << '\n';
    }
    std::cout << "max abs error: " << fmt(err, 6) << '\n' << (err <= tol ? "PASS" : "FAIL") << '\n';
}
```

```hint
Rows of A and columns of B each get their own scale, so the dequantization of `acc[i][j]` uses
`sA[i] * sB[j]`: the scale of the row and the scale of the column that met in that dot product.
```

```hint
Store the quantized values as `std::int8_t`, but convert both operands to `std::int32_t` before
multiplying and accumulate in `std::int32_t`.
```

```stdin
2 3 2 0.02
0.5 -1.2 0.3
2.0 0.25 -0.75
0.4 -0.1
-0.6 0.9
1.1 0.05
```

```expected
row scales: 0.009449 0.015748
col scales: 0.008661 0.007087
acc:
15265 -16647
-1358 -82
dequantized:
1.2493 -1.1147
-0.1852 -0.0092
max abs error: 0.010232
PASS
```

```stdin
1 4 3 0.005
1.0 -0.55 0.25 0.125
0.3 0.7 -0.2
-0.9 0.1 0.6
0.05 -0.36 0.8
0.6 -0.45 0.15
```

```expected
row scales: 0.007874
col scales: 0.007087 0.005512 0.006299
acc:
15808 11477 -6266
dequantized:
0.8821 0.4981 -0.3108
max abs error: 0.000647
PASS
```

```stdin
3 2 2 0.05
0 0
3.3 -1.7
0.02 0.09
1.5 -2.5
0.7 4.1
```

```expected hidden
row scales: 1.000000 0.025984 0.000709
col scales: 0.011811 0.032283
acc:
0 0
12294 -18034
11049 13973
dequantized:
0.0000 0.0000
3.7730 -15.1280
0.0925 0.3197
max abs error: 0.091969
FAIL
```

```stdin
2 5 1 0.015
-1.27 0.64 0.2 -0.9 1.0
0.01 -0.02 0.03 -0.04 0.05
0.5
1.5
-2.0
0.25
-1.1
```

```expected hidden
row scales: 0.010000 0.000394
col scales: 0.015748
acc:
-8964
-24219
dequantized:
-1.4117
-0.1502
max abs error: 0.011654
PASS
```
:::

:::exercise float32 and float16 conversions {hard}
Convert between IEEE float32 and IEEE float16 bit patterns exactly as hardware does, with
round-to-nearest-even.

float16: 1 sign bit, 5 exponent bits (bias 15), 10 mantissa bits. Exponent `0` with a nonzero mantissa
is a **subnormal** (`mantissa / 1024 * 2^-14`), exponent `31` is infinity (mantissa 0) or NaN.

**Commands** (one per line, until end of input):

- `f2h XXXXXXXX`: float32 bits to float16 bits.
  - NaN input: `sign | 0x7E00 | (mantissa32 >> 13)`. Infinity: `sign | 0x7C00`.
  - Otherwise round the exact value to the nearest float16 (ties to even). Values too large become
    infinity, values too small become zero or a subnormal, both with the input's sign.
- `h2f XXXX`: float16 bits to float32 bits (always exact). NaN: `sign | 0x7F800000 | (mantissa16 << 13)`.

**Output:** the result in lowercase hex with leading zeros (4 digits for f2h, 8 for h2f).

```cpp starter
#include <cstdint>
#include <format>
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    std::uint32_t bits;
    while (std::cin >> cmd >> std::hex >> bits) {
    }
}
```

```cpp solution
#include <cstdint>
#include <format>
#include <iostream>
#include <string>

std::uint16_t f2h(std::uint32_t bits) {
    std::uint32_t sign = (bits >> 16) & 0x8000u;
    std::uint32_t exp = (bits >> 23) & 0xFFu, mant = bits & 0x7FFFFFu;
    if (exp == 0xFF) return static_cast<std::uint16_t>(sign | 0x7C00u | (mant ? 0x0200u | (mant >> 13) : 0u));
    int e = static_cast<int>(exp) - 127 + 15;               // re-biased exponent
    if (e >= 31) return static_cast<std::uint16_t>(sign | 0x7C00u);
    if (e >= 1) {                                            // normal float16
        std::uint32_t h = (static_cast<std::uint32_t>(e) << 10) | (mant >> 13);
        std::uint32_t rem = mant & 0x1FFFu;                  // the 13 discarded bits
        if (rem > 0x1000u || (rem == 0x1000u && (h & 1u))) ++h;   // a carry may reach 0x7C00 = inf
        return static_cast<std::uint16_t>(sign | h);
    }
    if (e < -10) return static_cast<std::uint16_t>(sign);    // below half the smallest subnormal
    std::uint32_t m = mant | 0x800000u;                      // restore the implicit 1 (float32 normal)
    int shift = 14 - e;                                      // 14..24
    std::uint32_t h = m >> shift, rem = m & ((1u << shift) - 1u), half = 1u << (shift - 1);
    if (rem > half || (rem == half && (h & 1u))) ++h;        // may round up to the smallest normal
    return static_cast<std::uint16_t>(sign | h);
}

std::uint32_t h2f(std::uint32_t h) {
    std::uint32_t sign = (h & 0x8000u) << 16, e = (h >> 10) & 0x1Fu, m = h & 0x3FFu;
    if (e == 31) return sign | 0x7F800000u | (m << 13);
    if (e == 0) {
        if (m == 0) return sign;
        int ee = 1;                                          // normalize the subnormal
        while (!(m & 0x400u)) m <<= 1, --ee;
        m &= 0x3FFu;
        return sign | (static_cast<std::uint32_t>(ee + 112) << 23) | (m << 13);
    }
    return sign | ((e + 112) << 23) | (m << 13);
}

int main() {
    std::string cmd;
    std::uint32_t bits;
    while (std::cin >> cmd >> std::hex >> bits) {
        if (cmd == "f2h") std::cout << std::format("{:04x}\n", f2h(bits));
        else std::cout << std::format("{:08x}\n", h2f(bits));
    }
}
```

```hint
Re-bias the exponent: `e16 = e32 - 127 + 15`. Then there are three cases: `e16 >= 31` overflows,
`1 <= e16 <= 30` is a normal half (keep the top 10 mantissa bits, round on the 13 discarded bits), and
`e16 <= 0` is a subnormal or zero.
```

```hint
For the subnormal case, put the implicit leading 1 back (`mant | 0x800000`) and shift right by
`14 - e16`. Round on the bits shifted out exactly as in the normal case. If rounding carries into bit 10,
the result is the smallest **normal** half, and the bit pattern is already correct.
```

```hint
Float32 subnormals and everything below `2^-25` fall into `e16 < -10`: they become a signed zero.
Exactly `2^-25` is a tie between 0 and the smallest subnormal and rounds to the even one, 0.
```

```stdin
f2h 3f800000
f2h c0490fdb
f2h 477fe000
f2h 477ff000
h2f 3c00
h2f 7bff
```

```expected
3c00
c248
7bff
7c00
3f800000
477fe000
```

```stdin
f2h 33800000
f2h 33800001
f2h 33c00000
f2h 387fc000
f2h 38800000
h2f 0001
h2f 03ff
h2f 8200
```

```expected
0001
0001
0002
03ff
0400
33800000
387fc000
b8000000
```

```stdin
f2h 7f800000
f2h ff800001
f2h 7fc00000
f2h 00000001
f2h 80000000
f2h 3f801000
f2h 3f803000
f2h 47800000
h2f fc00
h2f 7e01
h2f 0000
h2f 3555
```

```expected hidden
7c00
fe00
7e00
0000
8000
3c00
3c02
7c00
ff800000
7fc02000
00000000
3eaaa000
```

```stdin
f2h 38fff000
f2h 33000000
f2h 33000001
f2h b4c00001
f2h 3a7ff800
f2h 3eaaaaab
h2f 0400
h2f 8001
h2f 7c00
```

```expected hidden
0800
0000
0001
8006
1400
3555
38800000
b3800000
7f800000
```
:::

:::exercise Softmax along any axis {hard}
Implement `softmax(x, dim=d)` for a tensor of any rank, numerically stably: for every slice along axis
`d`, subtract the slice's maximum, exponentiate, and divide by the slice's sum. Frameworks implement
this with a `max` reduction with `keepdim`, a broadcast subtraction, `exp`, a `sum` reduction and a
broadcast division; you can fuse it into one pass per slice.

**Input:** `n`, `n` sizes, the elements (real numbers, row-major), then the axis `d`.
**Output:** the result in row-major order, 4 decimals per value, with a line break after every
`size[n-1]` values (one line per row of the last dimension), values separated by single spaces.
Logits can be as large as `1000` or as small as `-1000`, so `exp` without the max subtraction overflows.

```cpp starter
#include <cmath>
#include <cstddef>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <format>
#include <iostream>
#include <string>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<std::size_t> shape(n);
    std::size_t count = 1;
    for (auto& s : shape) std::cin >> s, count *= s;
    std::vector<double> x(count);
    for (auto& v : x) std::cin >> v;
    std::size_t axis;
    std::cin >> axis;

    std::size_t outer = 1, inner = 1, len = shape[axis];
    for (std::size_t d = 0; d < axis; ++d) outer *= shape[d];
    for (std::size_t d = axis + 1; d < n; ++d) inner *= shape[d];

    std::vector<double> y(count);
    for (std::size_t o = 0; o < outer; ++o)
        for (std::size_t i = 0; i < inner; ++i) {
            auto at = [&](std::size_t k) { return (o * len + k) * inner + i; };
            double mx = x[at(0)];
            for (std::size_t k = 1; k < len; ++k) mx = std::max(mx, x[at(k)]);
            double sum = 0;
            for (std::size_t k = 0; k < len; ++k) {
                y[at(k)] = std::exp(x[at(k)] - mx);
                sum += y[at(k)];
            }
            for (std::size_t k = 0; k < len; ++k) y[at(k)] /= sum;
        }

    std::size_t last = shape[n - 1];
    for (std::size_t f = 0; f < count; ++f) {
        std::cout << fmt(y[f], 4) << (f % last == last - 1 ? '\n' : ' ');
    }
}
```

```hint
Reuse the `(outer, len, inner)` view from the reductions lesson: element `k` of the slice `(o, i)` is at
`(o * len + k) * inner + i`.
```

```hint
After subtracting the maximum, the largest exponent is `exp(0) = 1`, so the sum is at least 1 and can
never overflow or be zero.
```

```stdin
2 2 3
1 2 3 1 1 1
1
```

```expected
0.0900 0.2447 0.6652
0.3333 0.3333 0.3333
```

```stdin
2 2 3
1 2 3 1 1 1
0
```

```expected
0.5000 0.7311 0.8808
0.5000 0.2689 0.1192
```

```stdin
3 2 2 2
1000 -1000 999 0.5 -3 2 1001 0.25
2
```

```expected hidden
1.0000 0.0000
1.0000 0.0000
0.0067 0.9933
1.0000 0.0000
```

```stdin
3 2 3 2
0.1 0.2 0.3 0.4 0.5 0.6 -0.1 -0.2 -0.3 -0.4 -0.5 -0.6
1
```

```expected hidden
0.2693 0.2693
0.3289 0.3289
0.4018 0.4018
0.4018 0.4018
0.3289 0.3289
0.2693 0.2693
```

```stdin
1 1
-1000
0
```

```expected hidden
1.0000
```
:::
