---
title: A Tiny CNN, Forward and Backward
summary: Chain multi-channel convolution, ReLU, max pooling, flattening and a dense layer into a working CNN forward pass, then derive the convolution and pooling backward passes as scatter-adds of the upstream gradient.
---

You now have every piece of a classic convolutional network: a multi-channel convolution, a
nonlinearity, pooling and (from the neural networks module) a dense layer. This lesson wires them into a
forward pass and then works out the backward pass, which in the autodiff engine you built earlier would
be the `backward` function of a `Conv2d` node.

## The architecture

A minimal image classifier, LeNet-style:

```
input  (1, 4, 4)
conv   2 filters 3x3, padding 1  ->  (2, 4, 4)
relu                             ->  (2, 4, 4)
maxpool 2x2, stride 2            ->  (2, 2, 2)
flatten (channel-major)          ->  (8)
dense  8 -> 2                    ->  logits (2)
argmax                           ->  class
```

**Flatten** just reinterprets the `(C, H, W)` tensor as a vector in row-major order (channel 0's pixels
first): a free `reshape` of a contiguous tensor, as you saw in the tensors module. The dense layer's
weight matrix must be laid out to match that order, which is a classic source of bugs when weights are
moved between frameworks that flatten NCHW and NHWC differently.

```cpp run
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <vector>

struct Tensor3 {                       // (C, H, W), contiguous
    int c, h, w;
    std::vector<int> v;
    Tensor3(int c_, int h_, int w_) : c(c_), h(h_), w(w_), v(static_cast<std::size_t>(c_ * h_ * w_), 0) {}
    int& at(int ci, int y, int x) { return v[static_cast<std::size_t>((ci * h + y) * w + x)]; }
    int get(int ci, int y, int x) const {
        if (y < 0 || y >= h || x < 0 || x >= w) return 0;   // zero padding
        return v[static_cast<std::size_t>((ci * h + y) * w + x)];
    }
};

// weights: (f, c, k, k) flattened; stride 1
Tensor3 conv(const Tensor3& in, const std::vector<int>& wt, const std::vector<int>& bias, int f, int k, int pad) {
    Tensor3 out(f, in.h + 2 * pad - k + 1, in.w + 2 * pad - k + 1);
    for (int o = 0; o < f; ++o)
        for (int y = 0; y < out.h; ++y)
            for (int x = 0; x < out.w; ++x) {
                int s = bias[static_cast<std::size_t>(o)];
                for (int ci = 0; ci < in.c; ++ci)
                    for (int a = 0; a < k; ++a)
                        for (int b = 0; b < k; ++b)
                            s += in.get(ci, y - pad + a, x - pad + b) *
                                 wt[static_cast<std::size_t>(((o * in.c + ci) * k + a) * k + b)];
                out.at(o, y, x) = s;
            }
    return out;
}

Tensor3 relu(Tensor3 t) {
    for (int& x : t.v) x = std::max(x, 0);
    return t;
}

Tensor3 maxpool2(const Tensor3& in) {
    Tensor3 out(in.c, in.h / 2, in.w / 2);
    for (int ci = 0; ci < in.c; ++ci)
        for (int y = 0; y < out.h; ++y)
            for (int x = 0; x < out.w; ++x)
                out.at(ci, y, x) = std::max({in.get(ci, 2 * y, 2 * x), in.get(ci, 2 * y, 2 * x + 1),
                                             in.get(ci, 2 * y + 1, 2 * x), in.get(ci, 2 * y + 1, 2 * x + 1)});
    return out;
}

int main() {
    Tensor3 img(1, 4, 4);
    img.v = {0, 0, 1, 1,
             0, 0, 1, 1,
             0, 0, 1, 1,
             0, 0, 1, 1};                                  // a vertical edge
    std::vector<int> wt = {-1, 0, 1, -1, 0, 1, -1, 0, 1,     // filter 0: dark-to-light, left to right
                           -1, -1, -1, 0, 0, 0, 1, 1, 1};    // filter 1: dark-to-light, top to bottom
    std::vector<int> bias = {0, 0};
    Tensor3 feat = maxpool2(relu(conv(img, wt, bias, 2, 3, 1)));

    std::cout << "features:";
    for (int x : feat.v) std::cout << ' ' << x;                // flatten = the storage order
    std::cout << '\n';
    // dense 8 -> 2: class 0 = "vertical edge" reads channel 0, class 1 = "horizontal edge" reads channel 1
    std::vector<int> dense = {1, 1, 1, 1, 0, 0, 0, 0,
                              0, 0, 0, 0, 1, 1, 1, 1};
    int logits[2] = {0, 0};
    for (int o = 0; o < 2; ++o)
        for (int i = 0; i < 8; ++i) logits[o] += dense[static_cast<std::size_t>(o * 8 + i)] * feat.v[static_cast<std::size_t>(i)];
    std::cout << "logits: " << logits[0] << ' ' << logits[1] << '\n';
    std::cout << "class: " << (logits[1] > logits[0] ? 1 : 0) << '\n';
}
```

```output
features: 3 3 3 3 1 2 0 0
logits: 12 3
class: 0
```

The vertical-edge filter fires along the edge, the horizontal one only at the image border (where the
zero padding creates a fake edge, a real effect you can see in trained networks too), and the dense
layer turns the pooled responses into a decision.

## The backward pass of a convolution

Take one channel, stride 1, no padding: `y[i][j] = b + sum_{a,b'} x[i+a][j+b'] * w[a][b']`. Given the
upstream gradient `dy = dL/dy` (same shape as `y`), the chain rule says each weight and input receives
the sum of `dy[i][j]` times whatever it was multiplied with, over every output it contributed to:

```
dL/dw[a][b'] = sum_{i,j} dy[i][j] * x[i+a][j+b']       (correlate x with dy)
dL/dx[p][q]  = sum_{i,j} dy[i][j] * w[p-i][q-j]         (only where 0 <= p-i, q-j < K)
dL/db        = sum_{i,j} dy[i][j]
```

The second line is a "full" convolution of `dy` with the **flipped** filter, which is how textbooks write
it. In code it's easier, and more general, to **scatter**: walk the same loops as the forward pass, and
wherever the forward pass did `y += x * w`, the backward pass does `dx += dy * w` and `dw += dy * x`.

```cpp
for (int i = 0; i < OH; ++i)
    for (int j = 0; j < OW; ++j) {
        db += dy[i][j];
        for (int a = 0; a < K; ++a)
            for (int b = 0; b < K; ++b) {
                dw[a][b]         += dy[i][j] * x[i + a][j + b];
                dx[i + a][j + b] += dy[i][j] * w[a][b];
            }
    }
```

This pattern handles stride and padding with no new math: use the forward pass's index expressions and
skip the padded positions (they are constants, so they receive no gradient). Multi-channel works the
same way, with one more loop over channels.

> **Tip:** cuDNN and oneDNN implement these as two separate kernels, `backward_data` (for `dx`) and
> `backward_weights` (for `dw`), and the im2col trick from the tensors module applies to both:
> `dW = dY · cols^T` and `dcols = W^T · dY`, followed by "col2im", which scatter-adds the columns back
> into the image.

## Backward through ReLU and pooling

- **ReLU:** `dx = dy` where the input was positive, `0` elsewhere.
- **Max pooling:** only the element that **was** the maximum influenced the output, so the window's whole
  gradient goes to it, and the others get 0. With ties, frameworks route it to one element (the first,
  in our convention). If windows overlap (stride smaller than the window), gradients from several windows
  add up in the same input.
- **Average pooling:** every element of the window gets `dy / (K*K)`.

To route max-pool gradients you need to know where each maximum was. Frameworks save the **argmax
indices** during the forward pass (PyTorch's `max_pool2d_with_indices`) instead of recomputing them.

:::quiz
A 3 x 3 filter slides over a 5 x 5 input with stride 1 and no padding. How many terms does the sum
for `dL/dx` at the **center** pixel `(2, 2)` have, and how many for the corner pixel `(0, 0)`?

- [ ] 9 and 9
- [x] 9 and 1
- [ ] 1 and 9
- [ ] 4 and 1

The output is 3 x 3. The center input pixel lies under the filter for all 9 output positions; the corner
pixel only for output `(0, 0)` (at filter offset `(0, 0)`). This is also why border pixels influence an
unpadded network less.
:::

:::quiz
A 2 x 2 max pool (stride 2) saw the window `[[1, 4], [4, 2]]` and receives upstream gradient `10`. With
the "first maximum in row-major order" rule, what gradient does each of the four inputs get?

- [ ] `[[2.5, 2.5], [2.5, 2.5]]`
- [ ] `[[0, 5], [5, 0]]`
- [x] `[[0, 10], [0, 0]]`
- [ ] `[[0, 10], [10, 0]]`

The maximum `4` appears twice; the first in row-major order is at `(0, 1)`, and it receives the whole
gradient. Splitting or duplicating it would be wrong: the forward pass used exactly one value.
:::

:::exercise Multi-channel convolution layer {medium}
Implement a convolution layer with several input channels and several filters (stride 1, zero padding
`P`), followed by ReLU.

**Input:** `C H W`, the image (`C*H*W` integers, channel by channel, rows in order); then `F K P`; then for
each filter `f`: its `C*K*K` weights (channel, kernel row, kernel column) and its bias.
**Output:** for each filter, a line `channel f:` followed by the `OH` rows of the ReLU output
(`OH = H + 2P - K + 1`, `OW = W + 2P - K + 1`, both at least 1).

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int c, h, w;
    std::cin >> c >> h >> w;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    int c, h, w;
    std::cin >> c >> h >> w;
    std::vector<int> img(c * h * w);
    for (auto& v : img) std::cin >> v;
    int f, k, p;
    std::cin >> f >> k >> p;
    std::vector<int> wt(f * c * k * k), bias(f);
    for (int o = 0; o < f; ++o) {
        for (int i = 0; i < c * k * k; ++i) std::cin >> wt[o * c * k * k + i];
        std::cin >> bias[o];
    }
    const int oh = h + 2 * p - k + 1, ow = w + 2 * p - k + 1;
    for (int o = 0; o < f; ++o) {
        std::cout << "channel " << o << ":\n";
        for (int y = 0; y < oh; ++y) {
            for (int x = 0; x < ow; ++x) {
                int s = bias[o];
                for (int ci = 0; ci < c; ++ci)
                    for (int a = 0; a < k; ++a)
                        for (int b = 0; b < k; ++b) {
                            int iy = y - p + a, ix = x - p + b;
                            if (iy >= 0 && iy < h && ix >= 0 && ix < w)
                                s += img[(ci * h + iy) * w + ix] * wt[((o * c + ci) * k + a) * k + b];
                        }
                std::cout << (x ? " " : "") << std::max(s, 0);
            }
            std::cout << '\n';
        }
    }
}
```

```hint
Weight `(f, c, a, b)` is at `((f*C + c)*K + a)*K + b` and pixel `(c, y, x)` at `(c*H + y)*W + x`. The
sum for one output value runs over **all** channels, kernel rows and kernel columns.
```

```stdin
2 3 3
1 2 3 4 5 6 7 8 9
1 0 1 0 1 0 1 0 1
2 2 0
1 0 0 1 0 0 0 1 -3
-1 0 0 0 0 0 0 -1 20
```

```expected
channel 0:
4 5
9 12
channel 1:
18 18
16 14
```

```stdin
1 2 2
3 -1 2 5
2 3 1
0 0 0 0 1 0 0 0 0 0
1 1 1 1 1 1 1 1 1 -6
```

```expected
channel 0:
3 0
2 5
channel 1:
3 3
3 3
```

```stdin
3 2 3
1 0 2 0 1 0
-1 3 0 2 -2 1
4 1 0 0 1 2
1 2 1
-1 1 0 0 1 2 3 -1 1 -2 1 -1 4
```

```expected hidden
channel 0:
1 1 14 4
0 17 2 7
8 1 0 7
```
:::

:::exercise Convolution backward {medium}
Compute the gradients of a single-channel convolution (stride 1, no padding) with respect to its
weights, bias and input, given the upstream gradient.

**Input:** `H W` and the input `x` (`H` rows), then `K` and the filter `w` (`K` rows), then the upstream
gradient `dy` (`OH = H-K+1` rows of `OW = W-K+1` integers).
**Output:**

```
dw:
<K rows>
db: <value>
dx:
<H rows>
```

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int h, w;
    std::cin >> h >> w;
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <vector>

using Grid = std::vector<std::vector<long long>>;

Grid read(int r, int c) {
    Grid g(r, std::vector<long long>(c));
    for (auto& row : g)
        for (auto& v : row) std::cin >> v;
    return g;
}

void print(const Grid& g) {
    for (const auto& row : g) {
        for (std::size_t j = 0; j < row.size(); ++j) std::cout << (j ? " " : "") << row[j];
        std::cout << '\n';
    }
}

int main() {
    int h, w;
    std::cin >> h >> w;
    Grid x = read(h, w);
    int k;
    std::cin >> k;
    Grid wt = read(k, k);
    const int oh = h - k + 1, ow = w - k + 1;
    Grid dy = read(oh, ow);

    Grid dw(k, std::vector<long long>(k, 0)), dx(h, std::vector<long long>(w, 0));
    long long db = 0;
    for (int i = 0; i < oh; ++i)
        for (int j = 0; j < ow; ++j) {
            db += dy[i][j];
            for (int a = 0; a < k; ++a)
                for (int b = 0; b < k; ++b) {
                    dw[a][b] += dy[i][j] * x[i + a][j + b];
                    dx[i + a][j + b] += dy[i][j] * wt[a][b];
                }
        }
    std::cout << "dw:\n";
    print(dw);
    std::cout << "db: " << db << "\ndx:\n";
    print(dx);
}
```

```hint
Write the forward loops (`y[i][j] += x[i+a][j+b] * w[a][b]`) and turn each multiply-add into two
gradient updates: `dw[a][b] += dy[i][j] * x[i+a][j+b]` and `dx[i+a][j+b] += dy[i][j] * w[a][b]`.
```

```stdin
3 3
1 2 3
4 5 6
7 8 9
2
1 0
0 -1
1 0
0 0
```

```expected
dw:
1 2
4 5
db: 1
dx:
1 0 0
0 -1 0
0 0 0
```

```stdin
3 4
1 0 2 1
0 3 1 0
2 1 0 4
2
1 2
-1 0
1 -1 2
0 3 -2
```

```expected
dw:
12 3
2 -6
db: 3
dx:
1 1 0 4
-1 4 2 -4
0 -3 2 0
```

```stdin
4 4
1 -1 0 2
3 0 1 -2
0 2 -1 1
1 1 0 3
3
0 1 0
1 -4 1
0 1 0
2 -1
1 1
```

```expected hidden
dw:
6 -1 -3
8 0 4
0 6 0
db: 3
dx:
0 2 -1 0
2 -8 7 -1
1 -1 -4 1
0 1 1 0
```
:::

:::exercise Max-pool backward {medium}
Route upstream gradients through a max pooling layer with window `K` and stride `S` (no padding).
Each window's gradient goes to the position of its maximum; on ties, to the **first** maximum in
row-major order within the window. Overlapping windows (`S < K`) add their gradients.

**Input:** `H W`, the input (`H` rows of integers), `K S`, then the upstream gradient (`OH` rows of `OW`
integers, `OH = (H-K)/S + 1`, `OW = (W-K)/S + 1`).
**Output:** the input gradient, `H` rows of `W` integers.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int h, w;
    std::cin >> h >> w;
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int h, w;
    std::cin >> h >> w;
    std::vector<std::vector<int>> x(h, std::vector<int>(w));
    for (auto& row : x)
        for (auto& v : row) std::cin >> v;
    int k, s;
    std::cin >> k >> s;
    const int oh = (h - k) / s + 1, ow = (w - k) / s + 1;
    std::vector<std::vector<long long>> dx(h, std::vector<long long>(w, 0));
    for (int i = 0; i < oh; ++i)
        for (int j = 0; j < ow; ++j) {
            long long g;
            std::cin >> g;
            int by = i * s, bx = j * s;
            for (int a = 0; a < k; ++a)
                for (int b = 0; b < k; ++b)
                    if (x[i * s + a][j * s + b] > x[by][bx]) by = i * s + a, bx = j * s + b;
            dx[by][bx] += g;
        }
    for (const auto& row : dx) {
        for (int j = 0; j < w; ++j) std::cout << (j ? " " : "") << row[j];
        std::cout << '\n';
    }
}
```

```hint
Scan each window in row-major order and only move the remembered position on a **strictly** greater
value: that implements "first maximum wins".
```

```hint
Use `+=`, not `=`, when writing the gradient: with overlapping windows one input can be the maximum of
several windows.
```

```stdin
4 4
1 3 2 0
0 3 4 2
5 6 8 7
1 1 3 1
2 2
10 20
30 40
```

```expected
0 10 0 0
0 0 20 0
0 30 40 0
0 0 0 0
```

```stdin
3 3
1 2 1
2 9 2
1 2 1
2 1
1 2
3 4
```

```expected
0 0 0
0 10 0
0 0 0
```

```stdin
3 4
5 5 1 1
5 5 1 1
0 0 7 7
2 2
6 -2
```

```expected hidden
6 0 -2 0
0 0 0 0
0 0 0 0
```
:::
