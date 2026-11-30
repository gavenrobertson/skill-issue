---
title: Memory Layouts, im2col and Operator Fusion
summary: NCHW versus NHWC and why inference engines care, turning a convolution into one big matrix multiplication with im2col, and fusing chains of memory-bound operations, including folding batch norm into a convolution's weights.
---

A tensor's *shape* says what the data means; its *layout* says where each value sits in memory. Two
libraries can agree that an activation has 32 images, 64 channels and 56 x 56 pixels, and still store
it in different orders. Inference engines like TensorRT, ONNX Runtime and OpenVINO spend a lot of effort
choosing layouts and fusing operations, because for many layers the arithmetic is cheap and **moving
memory is the cost**.

## NCHW and NHWC

Image tensors have four dimensions: batch `N`, channels `C`, height `H`, width `W`. The two common
orders are:

| Layout | Offset of `(n, c, h, w)` | Neighbors in memory | Default in |
| --- | --- | --- | --- |
| **NCHW** ("channels first") | `((n*C + c)*H + h)*W + w` | pixels of the same channel row | PyTorch, ONNX, Caffe |
| **NHWC** ("channels last") | `((n*H + h)*W + w)*C + c` | all channels of one pixel | TensorFlow, TFLite, most mobile and GPU tensor-core kernels |

Neither is always better:

- **NCHW** keeps each channel's image contiguous: good for operations that slide over one channel, and
  for depthwise (per-channel) convolutions.
- **NHWC** keeps a pixel's channels contiguous: a convolution's inner loop is a dot product over
  channels, which vectorizes over `C`, and NVIDIA tensor cores and many ARM kernels want exactly this.
  PyTorch calls it `torch.channels_last`, and it is just a different set of **strides** for the same
  4-D shape: `(H*W*C, 1, W*C, C)` instead of `(C*H*W, H*W, W, 1)`.

Converting between them is a permute plus a contiguous copy. Engines insert these "reorder" ops at the
boundaries and try hard to keep everything in between in one layout.

## im2col: a convolution as a matrix multiplication

A 2-D convolution (you will build it properly in the next module) slides a `K x K` filter over the
image. At each output position it takes the `C * K * K` input values under the filter, multiplies them
elementwise with the filter's weights, and sums. That is a **dot product** between a filter and a
**patch**.

**im2col** ("image to columns") copies every patch into a column of a big matrix:

- rows: `C * K * K`, one per (channel, kernel row, kernel column), in that order: row
  `r = c*K*K + ki*K + kj`;
- columns: one per output position, `col = oh * OW + ow`.

Each column holds the input values that position `(oh, ow)` needs, with zero where the filter hangs
over the padding. With the `C_out` filters reshaped into a `C_out x (C*K*K)` matrix, the whole
convolution is **one GEMM**:

```
output (C_out x OH*OW) = W (C_out x C*K*K)  ·  cols (C*K*K x OH*OW)
```

and the output rows are already the NCHW channel images. With stride `s` and padding `p`, the output
size is `OH = (H + 2p - K) / s + 1` (same for `W`).

```cpp run
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    // one 3x3 channel, 2x2 kernel, stride 1, no padding -> 2x2 output, 4 columns
    const int C = 1, H = 3, W = 3, K = 2, S = 1, P = 0;
    std::vector<int> img{1, 2, 3,
                         4, 5, 6,
                         7, 8, 9};
    const int OH = (H + 2 * P - K) / S + 1, OW = (W + 2 * P - K) / S + 1;
    std::vector<int> cols(C * K * K * OH * OW, 0);
    for (int c = 0; c < C; ++c)
        for (int ki = 0; ki < K; ++ki)
            for (int kj = 0; kj < K; ++kj) {
                int r = (c * K + ki) * K + kj;
                for (int oh = 0; oh < OH; ++oh)
                    for (int ow = 0; ow < OW; ++ow) {
                        int h = oh * S - P + ki, w = ow * S - P + kj;
                        if (h >= 0 && h < H && w >= 0 && w < W)
                            cols[r * OH * OW + oh * OW + ow] = img[(c * H + h) * W + w];
                    }
            }
    for (int r = 0; r < C * K * K; ++r) {
        for (int col = 0; col < OH * OW; ++col) std::cout << cols[r * OH * OW + col] << ' ';
        std::cout << '\n';
    }
    // filter [[1, 0], [0, -1]] as a 1x4 row: output = w · cols
    int w[4] = {1, 0, 0, -1};
    std::cout << "conv:";
    for (int col = 0; col < OH * OW; ++col) {
        int s = 0;
        for (int r = 0; r < 4; ++r) s += w[r] * cols[r * OH * OW + col];
        std::cout << ' ' << s;
    }
    std::cout << '\n';
}
```

```output
1 2 4 5
2 3 5 6
4 5 7 8
5 6 8 9
conv: -4 -4 -4 -4
```

The price is memory: every input value is copied into up to `K * K` columns, so a 3 x 3 convolution
makes a matrix 9 times larger than its input. The win is that the multiplication now runs in a GEMM
kernel tuned to near peak speed. Caffe built its CNN support on im2col; ggml (llama.cpp) implements
convolutions as `ggml_im2col` followed by a matmul; cuDNN offers it as one of several algorithms next to
"implicit GEMM" (which computes the same indices on the fly without materializing the matrix) and
Winograd and FFT methods.

## Operator fusion

Consider `y = relu(x * scale + bias)` on a tensor of `N` floats, run as three separate ops:

| Op | Reads | Writes |
| --- | --- | --- |
| `t1 = x * scale` | `N` | `N` |
| `t2 = t1 + bias` | `N` | `N` |
| `y = relu(t2)` | `N` | `N` |

That is `6N` floats of memory traffic (24N bytes) for `3N` trivial operations. A CPU core does an add
far faster than it can fetch a float from main memory, so the three ops are **memory-bound**: their
time is the time to stream the data. One **fused** loop reads `x` once and writes `y` once: `2N` floats,
three times less traffic, and no temporaries to allocate.

```cpp run
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    const std::size_t n = 1 << 20;
    std::vector<float> x(n);
    for (std::size_t i = 0; i < n; ++i) x[i] = float(int(i % 17) - 8);
    const float scale = 0.5f, bias = -1.0f;

    // unfused: three passes, two temporaries
    std::vector<float> t1(n), t2(n), y1(n);
    for (std::size_t i = 0; i < n; ++i) t1[i] = x[i] * scale;
    for (std::size_t i = 0; i < n; ++i) t2[i] = t1[i] + bias;
    for (std::size_t i = 0; i < n; ++i) y1[i] = std::max(t2[i], 0.0f);
    std::size_t unfused_bytes = 6 * n * sizeof(float);

    // fused: one pass
    std::vector<float> y2(n);
    for (std::size_t i = 0; i < n; ++i) y2[i] = std::max(x[i] * scale + bias, 0.0f);
    std::size_t fused_bytes = 2 * n * sizeof(float);

    std::cout << "unfused traffic: " << unfused_bytes / (1 << 20) << " MiB\n";
    std::cout << "fused traffic:   " << fused_bytes / (1 << 20) << " MiB\n";
    std::cout << "same result: " << std::boolalpha << (y1 == y2) << '\n';
}
```

```output
unfused traffic: 24 MiB
fused traffic:   8 MiB
same result: true
```

Fusion is everywhere in real systems:

- **Elementwise chains** (bias, activation, scale, residual add) are fused into the preceding matmul's
  epilogue: the GEMM writes its output tile while it is still in registers, after applying them. cuBLASLt,
  CUTLASS and oneDNN "post-ops" all do this.
- **Compilers** do it automatically: PyTorch's `torch.compile` (TorchInductor) generates fused kernels,
  XLA fuses for TensorFlow and JAX, TVM and TensorRT fuse layers when building an engine.
- **FlashAttention** is fusion taken to the extreme: the whole attention computation in one kernel so the
  big `seq x seq` score matrix is never written to memory (you will see why it is big in the
  transformers module).

### Folding batch norm into a convolution

A special and very common fusion happens **once, at export time**. After training, batch normalization
is just a per-channel affine function of the convolution's output:

```
bn(z) = gamma * (z - mean) / sqrt(var + eps) + beta
```

and the convolution's output for channel `f` is `z = w_f · patch + b_f`. Substituting, with
`k = gamma / sqrt(var + eps)`:

```
bn(conv(x)) = (k * w_f) · patch + (k * (b_f - mean) + beta)
```

So you can replace the weights by `w'_f = k * w_f` and the bias by `b'_f = k * (b_f - mean) + beta` and
delete the batch norm layer entirely. ONNX Runtime, TensorRT, OpenVINO and PyTorch's
`torch.fx`-based fusers all do this; the model gets faster with no change in its outputs (up to rounding).

:::quiz
An NHWC tensor has shape `(N, H, W, C) = (2, 4, 4, 3)`. What is the offset of image 1, row 2,
column 3, channel 1?

- [ ] `1*48 + 1*16 + 2*4 + 3 = 75`
- [x] `1*48 + 2*12 + 3*3 + 1 = 82`
- [ ] `1*48 + 3*12 + 2*3 + 1 = 91`
- [ ] `82 + 1 = 83`

In NHWC the strides are `(H*W*C, W*C, C, 1) = (48, 12, 3, 1)`, applied to `(n, h, w, c) = (1, 2, 3, 1)`.
:::

:::quiz
A 3-channel 32 x 32 image is convolved with 3 x 3 filters, stride 1, padding 1. How big is the im2col
matrix?

- [ ] `9 x 1024`
- [x] `27 x 1024`
- [ ] `27 x 900`
- [ ] `3 x 1024`

Rows: `C * K * K = 3 * 9 = 27`. Output size with padding 1: `(32 + 2 - 3) / 1 + 1 = 32`, so
`32 * 32 = 1024` columns. The input had `3 * 1024` values; the matrix has 9 times as many.
:::

:::exercise NCHW to NHWC {easy}
Convert a tensor from NCHW to NHWC layout.

**Input:** `N C H W`, then the `N*C*H*W` integers in NCHW order.
**Output:** the same values in NHWC order, separated by spaces, on one line.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n, c, h, w;
    std::cin >> n >> c >> h >> w;
    std::vector<int> x(n * c * h * w);
    for (auto& v : x) std::cin >> v;
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int n, c, h, w;
    std::cin >> n >> c >> h >> w;
    std::vector<int> x(n * c * h * w);
    for (auto& v : x) std::cin >> v;
    bool first = true;
    for (int in = 0; in < n; ++in)
        for (int ih = 0; ih < h; ++ih)
            for (int iw = 0; iw < w; ++iw)
                for (int ic = 0; ic < c; ++ic) {
                    std::cout << (first ? "" : " ") << x[((in * c + ic) * h + ih) * w + iw];
                    first = false;
                }
    std::cout << '\n';
}
```

```hint
Loop in **output** order (`n`, `h`, `w`, `c`, with `c` innermost) and read each value from its NCHW
offset `((n*C + c)*H + h)*W + w`.
```

```stdin
1 2 2 2
1 2 3 4 10 20 30 40
```

```expected
1 10 2 20 3 30 4 40
```

```stdin
2 3 1 2
1 2 3 4 5 6 7 8 9 10 11 12
```

```expected
1 3 5 2 4 6 7 9 11 8 10 12
```

```stdin
1 1 2 3
5 6 7 8 9 10
```

```expected hidden
5 6 7 8 9 10
```
:::

:::exercise im2col {medium}
Build the im2col matrix of a multi-channel image for a `K x K` kernel with stride `S` and zero
padding `P`. Row `r = c*K*K + ki*K + kj`, column `oh*OW + ow`, entry = input value at
`(c, oh*S - P + ki, ow*S - P + kj)` or `0` outside the image.

**Input:** `C H W K S P`, then the `C*H*W` integers (channel-major, NCHW with `N = 1`).
`OH = (H + 2P - K) / S + 1` and `OW` likewise are at least 1.
**Output:** line 1: `OH OW`. Then the `C*K*K` rows of the matrix, values separated by spaces.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int c, h, w, k, s, p;
    std::cin >> c >> h >> w >> k >> s >> p;
    std::vector<int> img(c * h * w);
    for (auto& v : img) std::cin >> v;
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int c, h, w, k, s, p;
    std::cin >> c >> h >> w >> k >> s >> p;
    std::vector<int> img(c * h * w);
    for (auto& v : img) std::cin >> v;
    const int oh_n = (h + 2 * p - k) / s + 1, ow_n = (w + 2 * p - k) / s + 1;
    std::cout << oh_n << ' ' << ow_n << '\n';
    for (int ic = 0; ic < c; ++ic)
        for (int ki = 0; ki < k; ++ki)
            for (int kj = 0; kj < k; ++kj) {
                for (int oh = 0; oh < oh_n; ++oh)
                    for (int ow = 0; ow < ow_n; ++ow) {
                        int y = oh * s - p + ki, x = ow * s - p + kj;
                        int v = (y >= 0 && y < h && x >= 0 && x < w) ? img[(ic * h + y) * w + x] : 0;
                        std::cout << (oh == 0 && ow == 0 ? "" : " ") << v;
                    }
                std::cout << '\n';
            }
}
```

```hint
The input coordinate for kernel offset `(ki, kj)` at output `(oh, ow)` is `(oh*S - P + ki, ow*S - P + kj)`.
With padding it can be negative: test the bounds **before** indexing, using signed `int`.
```

```stdin
1 3 3 2 1 0
1 2 3 4 5 6 7 8 9
```

```expected
2 2
1 2 4 5
2 3 5 6
4 5 7 8
5 6 8 9
```

```stdin
1 3 3 3 2 1
1 2 3 4 5 6 7 8 9
```

```expected
2 2
0 0 0 5
0 0 4 6
0 0 5 0
0 2 0 8
1 3 7 9
2 0 8 0
0 5 0 0
4 6 0 0
5 0 0 0
```

```stdin
2 2 3 2 1 0
1 2 3 4 5 6 -1 -2 -3 -4 -5 -6
```

```expected hidden
1 2
1 2
2 3
4 5
5 6
-1 -2
-2 -3
-4 -5
-5 -6
```

```stdin
1 1 1 3 1 1
7
```

```expected hidden
1 1
0
0
0
0
7
0
0
0
0
```
:::

:::exercise Fold batch norm into a convolution {medium}
Fold each output channel's batch norm into its convolution filter, as an inference engine does at
export time: `k = gamma / sqrt(var + eps)`, `w' = k * w` for every weight, `b' = k * (b - mean) + beta`.

**Input:** `F M eps`: the number of filters, the number of weights per filter, and epsilon. Then for each
filter: `M` weights, the bias `b`, then `gamma beta mean var`.
**Output:** one line per filter: the `M` folded weights, then `|`, then the folded bias, every number
with exactly 4 decimals (for example `std::format("{:.4f}", x)`), separated by single spaces. Print
`0.0000`, never `-0.0000`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int f, m;
    double eps;
    std::cin >> f >> m >> eps;
}
```

```cpp solution
#include <cmath>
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
    int f, m;
    double eps;
    std::cin >> f >> m >> eps;
    for (int i = 0; i < f; ++i) {
        std::vector<double> w(m);
        for (auto& x : w) std::cin >> x;
        double b, gamma, beta, mean, var;
        std::cin >> b >> gamma >> beta >> mean >> var;
        double k = gamma / std::sqrt(var + eps);
        for (double x : w) std::cout << fmt(k * x, 4) << ' ';
        std::cout << "| " << fmt(k * (b - mean) + beta, 4) << '\n';
    }
}
```

```hint
Compute `k` once per filter. The new bias is **not** `k * b + beta`: the mean must be subtracted
before scaling.
```

```hint
To avoid `-0.0000`, format first, and if the string starts with `-` but contains no digit other than
`0`, drop the `-`.
```

```stdin
1 4 0.00001
0.5 -1 2 0.25 0.1 2 0.3 0.2 4
```

```expected
0.5000 -1.0000 2.0000 0.2500 | 0.2000
```

```stdin
2 2 0.001
1 1 0 1 0 0 0.999
3 -2 0.5 0.25 -1 0.7 0.09
```

```expected
1.0000 1.0000 | 0.0000
2.4862 -1.6575 | -1.1657
```

```stdin
2 3 0.00001
0.1234 -0.5678 0.9 -0.25 1.5 0.05 -0.25 0.36
0 0 0.0001 0.2 -0.8 0.6 0.2 1.21
```

```expected hidden
0.3085 -1.4195 2.2500 | 0.0500
0.0000 0.0000 -0.0001 | 0.6000
```
:::
