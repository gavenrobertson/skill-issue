---
title: Convolutional Layers and Pooling
summary: How a 2-D convolution slides small filters over an image, the output-size formula with padding and stride, multiple channels and filters, parameter counts, and max and average pooling.
---

A dense layer connects every input to every output. For a 224 x 224 color image that is 150,528 inputs,
so a single dense layer with 1000 outputs already has 150 million weights, and it has to learn
separately that a cat in the top-left corner is the same thing as a cat in the bottom-right. A
**convolutional layer** builds in two facts about images instead:

- **Locality:** a pixel's meaning depends mostly on its neighborhood, so each output looks only at a
  small window (3 x 3, 5 x 5).
- **Translation equivariance:** an edge detector that works in one place works everywhere, so the same
  small set of weights (the **filter** or **kernel**) is reused at every position.

## The operation

For one input channel and one filter `w` of size `K x K`, the output at `(i, j)` is the dot product of
the filter with the window whose top-left corner is at `(i, j)`:

```
out[i][j] = sum over a, b in [0, K) of  in[i + a][j + b] * w[a][b]   (+ bias)
```

```
input 4x4              filter 2x2         output 3x3
 1  2  0  1             1  0               1*1 + 2*0 + 0*0 + 1*(-1) = 0  ...
 0  1  3  1             0 -1
 2  0  1  2
 1  1  0  0
```

> **Note:** Mathematically this is a **cross-correlation**; a true convolution flips the filter first.
> Every deep learning library computes cross-correlation and calls it convolution. Since the filter is
> learned, the flip doesn't matter: the network would simply learn the flipped filter.

## Padding and stride

Two settings control the output size:

- **Padding `P`** adds `P` rows/columns of zeros around the input. Without it each layer shrinks the
  image by `K - 1`, and border pixels are seen by fewer windows. With `P = (K - 1) / 2` and stride 1 the
  output has the same size as the input ("same" padding).
- **Stride `S`** moves the window `S` pixels at a time. Stride 2 halves the resolution, a cheap way to
  downsample.

The output size is

```
OH = (H + 2P - K) / S + 1          (integer division: windows that don't fit are dropped)
```

and the window of output `(i, j)` starts at input `(i*S - P, j*S - P)`.

| H | K | P | S | OH | Comment |
| --- | --- | --- | --- | --- | --- |
| 32 | 3 | 0 | 1 | 30 | "valid": shrinks by `K - 1` |
| 32 | 3 | 1 | 1 | 32 | "same" padding |
| 32 | 3 | 1 | 2 | 16 | stride-2 downsampling |
| 7 | 3 | 0 | 2 | 3 | windows at 0, 2, 4 |
| 224 | 7 | 3 | 2 | 112 | the first layer of ResNet |

```cpp run
#include <cstddef>
#include <iostream>
#include <vector>

using Image = std::vector<std::vector<int>>;

Image conv2d(const Image& in, const Image& w, int stride, int pad) {
    const int h = static_cast<int>(in.size()), wd = static_cast<int>(in[0].size()), k = static_cast<int>(w.size());
    const int oh = (h + 2 * pad - k) / stride + 1, ow = (wd + 2 * pad - k) / stride + 1;
    Image out(oh, std::vector<int>(ow, 0));
    for (int i = 0; i < oh; ++i)
        for (int j = 0; j < ow; ++j) {
            int s = 0;
            for (int a = 0; a < k; ++a)
                for (int b = 0; b < k; ++b) {
                    int y = i * stride - pad + a, x = j * stride - pad + b;
                    if (y >= 0 && y < h && x >= 0 && x < wd) s += in[y][x] * w[a][b];   // zero padding
                }
            out[i][j] = s;
        }
    return out;
}

void print(const Image& m) {
    for (const auto& row : m) {
        for (std::size_t j = 0; j < row.size(); ++j) std::cout << (j ? " " : "") << row[j];
        std::cout << '\n';
    }
}

int main() {
    Image in{{1, 2, 0, 1}, {0, 1, 3, 1}, {2, 0, 1, 2}, {1, 1, 0, 0}};
    Image vertical_edge{{1, 0, -1}, {1, 0, -1}, {1, 0, -1}};
    std::cout << "valid (P=0, S=1):\n";
    print(conv2d(in, vertical_edge, 1, 0));
    std::cout << "same (P=1, S=1):\n";
    print(conv2d(in, vertical_edge, 1, 1));
    std::cout << "P=1, S=2:\n";
    print(conv2d(in, vertical_edge, 2, 1));
}
```

```output
valid (P=0, S=1):
-1 -1
-1 -1
same (P=1, S=1):
-3 -2 1 3
-3 -1 -1 4
-2 -1 -1 4
-1 2 -1 1
P=1, S=2:
-3 1
-2 -1
```

## Channels and filters

Real inputs have **channels**: 3 for RGB, and hidden layers often have 64 to 512. A filter then spans
**all** input channels: it has shape `C_in x K x K` and its output sums over channels too. A layer has
`C_out` such filters, each producing one output channel, plus one bias per filter:

```
out[f][i][j] = bias[f] + sum over c, a, b of in[c][i*S - P + a][j*S - P + b] * w[f][c][a][b]
```

So a conv layer's weight is a 4-D tensor `(C_out, C_in, K, K)`, PyTorch's and ONNX's layout ("OIHW"),
and it has `C_out * (C_in * K * K + 1)` parameters, independent of the image size. A 3 x 3 conv from 64
to 128 channels has `128 * (64 * 9 + 1) = 73,856` parameters, while each output pixel still costs
`64 * 9 = 576` multiply-adds.

## Pooling

A **pooling** layer downsamples each channel separately, with no weights:

- **max pooling** keeps the largest value of each window ("is the feature present somewhere here?");
- **average pooling** keeps the mean;
- **global average pooling** averages each whole channel to a single number, which is how most modern
  CNNs turn their last feature maps into a vector for the classifier.

The usual setting is a 2 x 2 window with stride 2, which halves both dimensions:

```
 1  3 | 2  0          max:  3 4       avg:  1.75 2.00
 0  3 | 4  2                6 8             3.25 4.75
 -----+-----
 5  6 | 8  7
 1  1 | 3  1
```

Stacking conv and pooling layers makes each deeper output depend on a larger patch of the original image,
its **receptive field**: two 3 x 3 convs see 5 x 5, three see 7 x 7, and a 2 x 2 pool doubles the step
size of everything after it. That is how a network built from tiny filters ends up recognizing whole
objects.

> **Note:** In PyTorch these are `torch.nn.Conv2d(in_channels, out_channels, kernel_size, stride,
> padding)`, `MaxPool2d` and `AvgPool2d`, whose C++ implementations live in ATen and dispatch to cuDNN on
> NVIDIA GPUs or oneDNN on Intel CPUs. ONNX has the same ops (`Conv`, `MaxPool`, `AveragePool`) with
> attributes `kernel_shape`, `strides` and `pads`, which is what ONNX Runtime and TensorRT execute.

:::quiz
A 28 x 28 grayscale image goes through a 5 x 5 convolution with stride 1 and no padding, then a 2 x 2
max pool with stride 2. What is the output size?

- [ ] `14 x 14`
- [x] `12 x 12`
- [ ] `11 x 11`
- [ ] `24 x 24`

The convolution gives `(28 - 5) / 1 + 1 = 24`; pooling gives `(24 - 2) / 2 + 1 = 12`. This is the first
stage of the classic LeNet-5.
:::

:::quiz
A layer `Conv2d(in_channels=3, out_channels=16, kernel_size=3)` with bias. How many parameters does it
have?

- [ ] `144`
- [ ] `432`
- [x] `448`
- [ ] `160`

Each of the 16 filters has `3 * 3 * 3 = 27` weights plus 1 bias: `16 * 28 = 448`.
:::

:::exercise Output sizes {easy}
Compute convolution output sizes.

**Input:** `q`, then `q` lines `H K S P`.
**Output:** for each line, `OH = (H + 2P - K) / S + 1`, or `invalid` if `H + 2P < K` (the kernel
doesn't fit even once).

```cpp starter
#include <iostream>

int main() {
    int q;
    std::cin >> q;
    while (q--) {
        int h, k, s, p;
        std::cin >> h >> k >> s >> p;
    }
}
```

```cpp solution
#include <iostream>

int main() {
    int q;
    std::cin >> q;
    while (q--) {
        int h, k, s, p;
        std::cin >> h >> k >> s >> p;
        if (h + 2 * p < k) std::cout << "invalid\n";
        else std::cout << (h + 2 * p - k) / s + 1 << '\n';
    }
}
```

```hint
Check the "doesn't fit" case before dividing: in C++ integer division truncates toward zero, so a
small negative numerator would wrongly give `1`.
```

```stdin
4
32 3 1 1
32 3 2 1
7 3 2 0
224 7 2 3
```

```expected
32
16
3
112
```

```stdin
3
2 5 1 0
2 5 1 2
5 5 3 0
```

```expected hidden
invalid
2
1
```
:::

:::exercise Convolution with padding and stride {medium}
Implement a single-channel 2-D convolution (cross-correlation) with zero padding and stride, plus bias.

**Input:** `H W`, the image (`H` rows of `W` integers), `K`, the filter (`K` rows of `K` integers),
then `S P bias`. The output is at least 1 x 1.
**Output:** the output image, one row per line, values separated by spaces.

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
    std::vector<std::vector<int>> img(h, std::vector<int>(w));
    for (auto& row : img)
        for (auto& v : row) std::cin >> v;
    int k;
    std::cin >> k;
    std::vector<std::vector<int>> f(k, std::vector<int>(k));
    for (auto& row : f)
        for (auto& v : row) std::cin >> v;
    int s, p, bias;
    std::cin >> s >> p >> bias;
    const int oh = (h + 2 * p - k) / s + 1, ow = (w + 2 * p - k) / s + 1;
    for (int i = 0; i < oh; ++i) {
        for (int j = 0; j < ow; ++j) {
            int sum = bias;
            for (int a = 0; a < k; ++a)
                for (int b = 0; b < k; ++b) {
                    int y = i * s - p + a, x = j * s - p + b;
                    if (y >= 0 && y < h && x >= 0 && x < w) sum += img[y][x] * f[a][b];
                }
            std::cout << (j ? " " : "") << sum;
        }
        std::cout << '\n';
    }
}
```

```hint
Output `(i, j)` reads input `(i*S - P + a, j*S - P + b)` for every filter offset `(a, b)`. Positions
outside the image contribute 0, so skip them.
```

```hint
Height and width can differ: compute `OH` from `H` and `OW` from `W` separately.
```

```stdin
4 4
1 2 0 1
0 1 3 1
2 0 1 2
1 1 0 0
2
1 0
0 -1
1 0 0
```

```expected
0 -1 -1
0 0 1
1 0 1
```

```stdin
3 5
1 2 3 4 5
6 7 8 9 10
11 12 13 14 15
3
0 1 0
1 -4 1
0 1 0
1 1 10
```

```expected
14 13 12 11 4
5 10 10 10 -1
-16 -7 -8 -9 -26
```

```stdin
5 5
1 0 0 0 1
0 1 0 1 0
0 0 1 0 0
0 1 0 1 0
1 0 0 0 1
3
1 0 1
0 1 0
1 0 1
2 1 -1
```

```expected hidden
1 1 1
1 4 1
1 1 1
```

```stdin
1 1
5
3
1 2 3
4 5 6
7 8 9
1 1 0
```

```expected hidden
25
```
:::

:::exercise Max and average pooling {medium}
Apply max pooling and average pooling with window `K` and stride `S` (no padding) to one channel.

**Input:** `H W`, the image (integers), then `K S`. The output size is `(H - K) / S + 1` by
`(W - K) / S + 1`, at least 1 x 1.
**Output:** the line `max:`, the max-pooled rows (integers); then the line `avg:` and the
average-pooled rows with exactly 2 decimals (`std::format("{:.2f}", x)`), values separated by spaces.

```cpp starter
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int h, w;
    std::cin >> h >> w;
}
```

```cpp solution
#include <algorithm>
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
    int h, w;
    std::cin >> h >> w;
    std::vector<std::vector<int>> img(h, std::vector<int>(w));
    for (auto& row : img)
        for (auto& v : row) std::cin >> v;
    int k, s;
    std::cin >> k >> s;
    const int oh = (h - k) / s + 1, ow = (w - k) / s + 1;
    std::vector<std::vector<int>> mx(oh, std::vector<int>(ow));
    std::vector<std::vector<double>> avg(oh, std::vector<double>(ow));
    for (int i = 0; i < oh; ++i)
        for (int j = 0; j < ow; ++j) {
            int best = img[i * s][j * s], sum = 0;
            for (int a = 0; a < k; ++a)
                for (int b = 0; b < k; ++b) {
                    best = std::max(best, img[i * s + a][j * s + b]);
                    sum += img[i * s + a][j * s + b];
                }
            mx[i][j] = best;
            avg[i][j] = static_cast<double>(sum) / (k * k);
        }
    std::cout << "max:\n";
    for (const auto& row : mx) {
        for (int j = 0; j < ow; ++j) std::cout << (j ? " " : "") << row[j];
        std::cout << '\n';
    }
    std::cout << "avg:\n";
    for (const auto& row : avg) {
        for (int j = 0; j < ow; ++j) std::cout << (j ? " " : "") << fmt(row[j], 2);
        std::cout << '\n';
    }
}
```

```hint
Initialize the window maximum with the window's **first** element, not with 0: images (and feature maps
after a convolution) can be negative.
```

```hint
Divide as `double`: `sum / (k * k)` with two `int`s truncates.
```

```stdin
4 4
1 3 2 0
0 3 4 2
5 6 8 7
1 1 3 1
2 2
```

```expected
max:
3 4
6 8
avg:
1.75 2.00
3.25 4.75
```

```stdin
3 3
-1 -2 -3
-4 -5 -6
-7 -8 -9
2 1
```

```expected
max:
-1 -2
-4 -5
avg:
-3.00 -4.00
-6.00 -7.00
```

```stdin
5 6
1 2 3 4 5 6
7 8 9 10 11 12
-1 -2 -3 -4 -5 -6
0 5 0 5 0 5
9 9 9 9 9 9
3 2
```

```expected hidden
max:
9 11
9 9
avg:
2.67 3.33
2.89 2.22
```
:::
