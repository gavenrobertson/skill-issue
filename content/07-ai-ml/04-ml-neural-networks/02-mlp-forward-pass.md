---
title: The Multilayer Perceptron
summary: Layers of neurons in matrix form - dense layers as one matrix product per batch, shapes and parameter counts, a complete forward pass from inputs to softmax probabilities, and weight initialization (why not zeros, Xavier and He scaling) with the track's PRNG.
---

## From neurons to layers

A **dense** (fully connected) layer is a row of neurons that all read the same inputs. With `n_in` inputs and `n_out` neurons,
neuron `j` has its own weights `W[0][j], ..., W[n_in-1][j]` and bias `b[j]`:

```
z_j = Σ_i x_i W[i][j] + b_j            for j = 0 .. n_out - 1
a_j = φ(z_j)
```

Stack the weights into an `n_in × n_out` matrix `W` and the biases into a vector `b`. Then the whole layer is one
vector-matrix product: `z = x W + b`, `a = φ(z)` (applied elementwise).

A **multilayer perceptron** (MLP) chains layers: the activations of one layer are the inputs of the next.

```
input x (2 features)
  → dense 2 → 16, tanh        h1 = tanh(x W1 + b1)
  → dense 16 → 16, tanh       h2 = tanh(h1 W2 + b2)
  → dense 16 → 3              logits = h2 W3 + b3
  → softmax                   probabilities of 3 classes
```

The layers between input and output are **hidden** layers. The last dense layer usually has **no** activation of its own: its
outputs are the logits, and softmax (or a sigmoid, for one output) turns them into probabilities. For regression, the output is
used directly.

## Batches: one matrix product per layer

Processing one example at a time wastes the hardware. Put a **batch** of `B` examples in the rows of a matrix `X` (`B × n_in`).
Then

```
Z = X W + b          (B × n_in)(n_in × n_out) → B × n_out, with b added to every row
A = φ(Z)
```

computes the layer for all `B` examples at once. Row `r` of `Z` is exactly `x_r W + b`. Adding the vector `b` to every row of a
matrix is called **broadcasting**. A forward pass is then just: matrix product, add bias, apply activation, repeat. This is why
neural network speed is all about matrix multiplication (the subject of the tensors module).

Shapes and parameter counts for the 2-16-16-3 network above, with a batch of `B = 32`:

| layer | `W` | `b` | parameters | output |
| --- | --- | --- | --- | --- |
| 1 | `2 × 16` | `16` | 48 | `32 × 16` |
| 2 | `16 × 16` | `16` | 272 | `32 × 16` |
| 3 | `16 × 3` | `3` | 51 | `32 × 3` |
| total | | | **371** | |

> **Note:** We store `W` as `n_in × n_out` and multiply `X W` (rows are examples), the convention of most textbooks and of
> NumPy-style code. PyTorch's `nn.Linear` stores the transpose (`n_out × n_in`) and computes `X Wᵀ`; the math is the same.

## Initialization: why not zeros?

Before training, the weights need starting values. Zeros are the worst choice. If every weight of a hidden layer is the same, every
neuron in it computes the same output, receives the same gradient, and makes the same update: they stay identical forever, and the
layer behaves like a single neuron. Random initialization **breaks the symmetry**.

The **scale** of the random values matters as much. Consider one pre-activation `z = Σ_i x_i w_i` with `n_in` independent terms. If the
inputs have variance `v_x` and the weights variance `v_w` (both with mean 0), then `Var(z) = n_in · v_w · v_x`. Through many layers,
that factor `n_in · v_w` multiplies again and again:

- if it is **above 1**, activations grow layer after layer (tanh and sigmoid saturate, ReLU networks explode);
- if it is **below 1**, they shrink toward 0, and so do the gradients flowing back: the network barely learns;
- it should be **about 1**.

That gives the two standard schemes, both usually drawn from a uniform distribution `U(-l, l)`, whose variance is `l² / 3`:

| scheme | for | variance | uniform limit `l` |
| --- | --- | --- | --- |
| **Xavier / Glorot** | tanh, sigmoid | `2 / (n_in + n_out)` | `sqrt(6 / (n_in + n_out))` |
| **He / Kaiming** | ReLU | `2 / n_in` | `sqrt(6 / n_in)` |

Xavier balances the forward pass (`n_in`) against the backward pass (`n_out`); He has an extra factor of 2 because ReLU zeroes half of
its inputs on average, halving the variance. Biases start at 0.

### The track's initialization rule

For reproducibility, every exercise initializes networks exactly like this, with the track's `Rng`:

1. one `Rng`, seeded once, for the whole network;
2. layers in order from input to output;
3. within a layer, `W[i][j]` in **row-major** order (`i` over inputs, then `j` over outputs), each `rng.uniform(-l, l)`;
4. all biases 0.

Here is the effect of the scale, measured: a batch of random inputs pushed through 8 tanh layers of width 64, with weights 4 times
too small, Xavier-scaled, and 4 times too large.

```cpp run
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <vector>

struct Rng {
    std::uint64_t state;
    explicit Rng(std::uint64_t seed) : state(seed) {}
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
    double uniform() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }
    double uniform(double lo, double hi) { return lo + (hi - lo) * uniform(); }
};

using Mat = std::vector<std::vector<double>>;

int main() {
    const int B = 100, width = 64, depth = 8;
    for (double scale : {0.25, 1.0, 4.0}) {
        Rng rng(1);
        Mat A(B, std::vector<double>(width));
        for (auto& row : A)
            for (double& v : row) v = rng.uniform(-1, 1);
        const double limit = scale * std::sqrt(6.0 / (width + width));   // Xavier limit times `scale`
        std::cout << std::format("scale {:4.2f}:", scale);
        for (int layer = 0; layer < depth; ++layer) {
            Mat W(width, std::vector<double>(width));
            for (auto& row : W)
                for (double& v : row) v = rng.uniform(-limit, limit);
            Mat Z(B, std::vector<double>(width, 0.0));
            for (int r = 0; r < B; ++r)
                for (int i = 0; i < width; ++i)
                    for (int j = 0; j < width; ++j) Z[r][j] += A[r][i] * W[i][j];
            double sq = 0;
            for (int r = 0; r < B; ++r)
                for (int j = 0; j < width; ++j) {
                    A[r][j] = std::tanh(Z[r][j]);
                    sq += A[r][j] * A[r][j];
                }
            std::cout << std::format(" {:.3f}", std::sqrt(sq / (B * width)));   // RMS of the activations
        }
        std::cout << '\n';
    }
}
```

```output
scale 0.25: 0.144 0.036 0.009 0.002 0.001 0.000 0.000 0.000
scale 1.00: 0.466 0.395 0.352 0.320 0.291 0.257 0.241 0.226
scale 4.00: 0.827 0.877 0.886 0.887 0.881 0.885 0.883 0.883
```

With small weights, the activations shrink by a constant factor per layer: after 8 layers almost nothing is left of the signal.
With large weights, every tanh is pushed to `±1` (saturated, so its derivative is nearly 0). Xavier keeps a healthy, roughly
stable spread through all 8 layers. (Even with Xavier, tanh's squashing makes the spread decrease slowly; for ReLU networks, He
initialization plays the same role.)

:::quiz
A network has layers `784 → 128 → 64 → 10` (with biases). How many parameters does it have?

- [ ] `784 · 128 · 64 · 10`
- [x] `109386`
- [ ] `108586`
- [ ] `986`

`784·128 + 128 = 100480`, `128·64 + 64 = 8256`, `64·10 + 10 = 650`; the total is `109386`. (Without the biases it would be `109184`.)
:::

:::quiz
All weights of a hidden layer are initialized to the same value `0.1`. What happens during training?

- [ ] The network trains normally, just more slowly.
- [x] Every neuron of the layer computes the same output and gets the same update, so they stay identical.
- [ ] The weights all become 0 after one step.
- [ ] Training diverges.

Identical neurons see identical inputs, produce identical outputs and receive identical gradients. Symmetry is never broken, and
the layer has the power of a single neuron. Random initialization is what makes the neurons different.
:::

:::exercise Dense layer {easy}
Compute one dense layer for a batch: `Z = X W + b` (with `b` added to every row), followed by an activation.

**Input:** `B n_in n_out`, then the activation name (`none`, `relu`, `tanh` or `sigmoid`); then `X` (`B` rows of `n_in` numbers),
`W` (`n_in` rows of `n_out` numbers) and `b` (`n_out` numbers).
**Output:** the `B × n_out` result, one row per line, values in `std::format("{:.4f}")` separated by spaces (`0.0000` instead of
`-0.0000`).

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int B, n_in, n_out;
    std::string act;
    std::cin >> B >> n_in >> n_out >> act;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

using Mat = std::vector<std::vector<double>>;

std::string f4(double x) {
    std::string s = std::format("{:.4f}", x);
    return s == "-0.0000" ? "0.0000" : s;
}

Mat read(int r, int c) {
    Mat m(r, std::vector<double>(c));
    for (auto& row : m)
        for (double& v : row) std::cin >> v;
    return m;
}

double activate(const std::string& act, double z) {
    if (act == "relu") return z > 0 ? z : 0.0;
    if (act == "tanh") return std::tanh(z);
    if (act == "sigmoid") return z >= 0 ? 1 / (1 + std::exp(-z)) : std::exp(z) / (1 + std::exp(z));
    return z;
}

int main() {
    int B, n_in, n_out;
    std::string act;
    std::cin >> B >> n_in >> n_out >> act;
    const Mat X = read(B, n_in), W = read(n_in, n_out), b = read(1, n_out);
    for (int r = 0; r < B; ++r) {
        for (int j = 0; j < n_out; ++j) {
            double z = b[0][j];
            for (int i = 0; i < n_in; ++i) z += X[r][i] * W[i][j];
            std::cout << (j ? " " : "") << f4(activate(act, z));
        }
        std::cout << '\n';
    }
}
```

```hint
Element `(r, j)` of `X W` is the dot product of row `r` of `X` with **column** `j` of `W`: `Σ_i X[r][i] * W[i][j]`.
```

```stdin
2 3 2 relu
1 2 3
-1 0 1
0.5 -1
0.25 0.5
-0.5 1
0.1 -2
```

```expected
0.0000 1.0000
0.0000 0.0000
```

```stdin
1 2 3 tanh
0.5 -0.5
1 0 -1
2 1 0
0 0 0.5
```

```expected hidden
-0.4621 -0.4621 0.0000
```

```stdin
3 1 1 sigmoid
0
50
-2
1
0
```

```expected hidden
0.5000
1.0000
0.1192
```
:::

:::exercise Initialize a network {medium}
Initialize the weights of an MLP exactly by the track's rule and report them.

The layer sizes are `n0, n1, ..., nL` (layer `k` maps `n_(k-1)` inputs to `n_k` outputs). One `Rng` seeded with `s` draws all weights:
layer by layer, and within a layer `W[i][j]` in row-major order, each `rng.uniform(-l, l)` with `l = sqrt(6 / (n_in + n_out))` for
`xavier` or `l = sqrt(6 / n_in)` for `he`. Biases are 0.

**Input:** `s scheme L`, then the `L + 1` layer sizes.
**Output:** for each layer `k = 1 .. L`: a line `layer K: N_IN x N_OUT, limit LIM`, then the `n_in` rows of `W` (values separated by
spaces), then a line `params P` with the total number of weights and biases of the network. All non-integers with
`std::format("{:.4f}")`, `0.0000` instead of `-0.0000`.

```cpp starter
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::uint64_t seed;
    std::string scheme;
    int L;
    std::cin >> seed >> scheme >> L;
}
```

```cpp solution
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

struct Rng {
    std::uint64_t state;
    explicit Rng(std::uint64_t seed) : state(seed) {}
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
    double uniform() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }
    double uniform(double lo, double hi) { return lo + (hi - lo) * uniform(); }
};

std::string f4(double x) {
    std::string s = std::format("{:.4f}", x);
    return s == "-0.0000" ? "0.0000" : s;
}

int main() {
    std::uint64_t seed;
    std::string scheme;
    int L;
    std::cin >> seed >> scheme >> L;
    std::vector<int> sizes(L + 1);
    for (int& v : sizes) std::cin >> v;

    Rng rng(seed);
    long long params = 0;
    for (int k = 1; k <= L; ++k) {
        const int n_in = sizes[k - 1], n_out = sizes[k];
        const double limit = scheme == "he" ? std::sqrt(6.0 / n_in) : std::sqrt(6.0 / (n_in + n_out));
        std::cout << "layer " << k << ": " << n_in << " x " << n_out << ", limit " << f4(limit) << '\n';
        for (int i = 0; i < n_in; ++i) {
            for (int j = 0; j < n_out; ++j) std::cout << (j ? " " : "") << f4(rng.uniform(-limit, limit));
            std::cout << '\n';
        }
        params += static_cast<long long>(n_in) * n_out + n_out;
    }
    std::cout << "params " << params << '\n';
}
```

```hint
Use `rng.uniform(lo, hi) = lo + (hi - lo) * rng.uniform()`, exactly as defined in module 1. Writing `rng.uniform() * 2 * l - l` is
mathematically the same but rounds differently, and can change the last printed digit.
```

```stdin
42 xavier 2
2 3 1
```

```expected
layer 1: 2 x 3, limit 1.0954
0.5292 -0.7451 -0.4851
-0.3414 -1.0121 0.8067
layer 2: 3 x 1, limit 1.2247
-0.6898
0.7364
-0.3921
params 13
```

```stdin
7 he 1
3 2
```

```expected
layer 1: 3 x 2, limit 1.4142
-0.3116 -1.3667
1.1335 0.2346
-0.1345 -0.7087
params 8
```

```stdin
2024 xavier 3
1 2 2 1
```

```expected hidden
layer 1: 1 x 2, limit 1.4142
0.3472 -1.1392
layer 2: 2 x 2, limit 1.2247
-0.4934 -0.9401
0.8097 0.1284
layer 3: 2 x 1, limit 1.4142
-1.0274
0.2725
params 13
```

```checks
must 0x9e3779b97f4a7c15 :: Draw the weights with the track's splitmix64 Rng.
must sqrt :: Compute the Xavier/He limits with std::sqrt.
```
:::

:::exercise MLP forward pass {medium}
Run the forward pass of a trained classifier with one hidden layer: `H = act(X W1 + b1)`, `logits = H W2 + b2`, probabilities =
stable softmax of each row of logits. The predicted class is the index of the largest probability (the smallest index on ties).

**Input:** `n_in n_hidden n_out act` (`act` is `relu` or `tanh`), then `W1` (`n_in` rows of `n_hidden`), `b1` (`n_hidden`), `W2`
(`n_hidden` rows of `n_out`), `b2` (`n_out`); then `B` and `B` rows of `n_in` inputs.
**Output:** one line per input row: `class C: P1 ... PK` with the probabilities in `std::format("{:.4f}")`.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n_in, n_hidden, n_out;
    std::string act;
    std::cin >> n_in >> n_hidden >> n_out >> act;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

using Mat = std::vector<std::vector<double>>;

Mat read(int r, int c) {
    Mat m(r, std::vector<double>(c));
    for (auto& row : m)
        for (double& v : row) std::cin >> v;
    return m;
}

// Z = X W + b (b broadcast over rows)
Mat dense(const Mat& X, const Mat& W, const std::vector<double>& b) {
    Mat Z(X.size(), b);
    for (std::size_t r = 0; r < X.size(); ++r)
        for (std::size_t i = 0; i < W.size(); ++i)
            for (std::size_t j = 0; j < b.size(); ++j) Z[r][j] += X[r][i] * W[i][j];
    return Z;
}

int main() {
    int n_in, n_hidden, n_out;
    std::string act;
    std::cin >> n_in >> n_hidden >> n_out >> act;
    const Mat W1 = read(n_in, n_hidden), b1 = read(1, n_hidden), W2 = read(n_hidden, n_out), b2 = read(1, n_out);
    int B;
    std::cin >> B;
    const Mat X = read(B, n_in);

    Mat H = dense(X, W1, b1[0]);
    for (auto& row : H)
        for (double& v : row) v = act == "relu" ? std::max(v, 0.0) : std::tanh(v);
    const Mat logits = dense(H, W2, b2[0]);
    for (const auto& z : logits) {
        const auto best = std::max_element(z.begin(), z.end());
        double sum = 0;
        std::vector<double> p(z.size());
        for (std::size_t k = 0; k < z.size(); ++k) sum += p[k] = std::exp(z[k] - *best);
        std::cout << "class " << (best - z.begin()) << ':';
        for (double v : p) std::cout << std::format(" {:.4f}", v / sum);
        std::cout << '\n';
    }
}
```

```hint
Write one `dense(X, W, b)` function and use it twice. Initializing every row of the result to `b` and then adding the products is
an easy way to broadcast the bias.
```

```stdin
2 2 2 relu
1 -1
-1 1
0 0
1 -1
-1 1
0 0
4
0 0
0 1
1 0
1 1
```

```expected
class 0: 0.5000 0.5000
class 1: 0.1192 0.8808
class 0: 0.8808 0.1192
class 0: 0.5000 0.5000
```

```stdin
2 3 3 tanh
0.5 -1 2
1.5 0.25 -0.5
0 0.1 -0.1
1 0 -1
-1 2 0
0.5 0.5 0.5
0.2 0 -0.2
3
1 1
-1 0.5
0 0
```

```expected hidden
class 0: 0.8999 0.0506 0.0495
class 1: 0.1006 0.8037 0.0958
class 1: 0.3515 0.3881 0.2603
```

```stdin
1 1 2 relu
1
0
3 -3
0 0
2
-1
2
```

```expected hidden
class 0: 0.5000 0.5000
class 0: 1.0000 0.0000
```
:::
