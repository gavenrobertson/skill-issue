---
title: Normalization and the Transformer Block
summary: LayerNorm and RMSNorm, the residual stream, the position-wise MLP with GELU, SiLU and SwiGLU, how a pre-norm transformer block wires them around attention, and how to count a model's parameters.
---

Attention mixes information **between** positions. A transformer **block** combines it with a
position-wise feed-forward network (MLP) that processes each position on its own, plus two ingredients
that make deep stacks trainable: **residual connections** and **normalization**. GPT-2, Llama and nearly
every LLM are a stack of identical blocks: 12 for GPT-2 small, 32 for Llama-2-7B, over 100 for the
largest models.

## LayerNorm and RMSNorm

**Layer normalization** rescales each position's vector to zero mean and unit variance, then applies a
learned per-dimension gain `gamma` and bias `beta`:

```
mean = (1/d) sum_i x_i
var  = (1/d) sum_i (x_i - mean)^2          (the biased variance: divide by d, not d - 1)
LN(x)_i = gamma_i * (x_i - mean) / sqrt(var + eps) + beta_i
```

It normalizes over the **features of one token**, not over the batch (unlike batch norm), so it works
the same at training and inference time and for a batch of one, which is exactly the situation of
generating text token by token.

**RMSNorm** (Zhang and Sennrich, 2019), used by Llama, Mistral and most recent LLMs, drops the mean
subtraction and the bias:

```
RMSNorm(x)_i = gamma_i * x_i / sqrt((1/d) sum_j x_j^2 + eps)
```

It is cheaper (one reduction instead of two) and works just as well in practice. `eps` (typically `1e-5`
or `1e-6`) protects against division by zero for an all-zero vector.

```cpp run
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
    std::vector<double> x{2.0, -1.0, 0.5, 4.5};
    const double eps = 1e-5, d = static_cast<double>(x.size());
    double mean = 0, ms = 0;
    for (double v : x) mean += v / d, ms += v * v / d;
    double var = 0;
    for (double v : x) var += (v - mean) * (v - mean) / d;
    std::cout << "mean " << fmt(mean, 4) << ", var " << fmt(var, 4) << ", mean square " << fmt(ms, 4) << '\n';
    std::cout << "layernorm:";
    for (double v : x) std::cout << ' ' << fmt((v - mean) / std::sqrt(var + eps), 4);
    std::cout << "\nrmsnorm:  ";
    for (double v : x) std::cout << ' ' << fmt(v / std::sqrt(ms + eps), 4);
    std::cout << '\n';
}
```

```output
mean 1.5000, var 4.1250, mean square 6.3750
layernorm: 0.2462 -1.2309 -0.4924 1.4771
rmsnorm:   0.7921 -0.3961 0.1980 1.7823
```

## The residual stream

A block never replaces its input; it **adds** to it:

```
x = x + Attention(Norm1(x))          every position looks at the others
x = x + MLP(Norm2(x))                every position is processed on its own
```

Think of `x` as a **residual stream** flowing through the network, with each sub-layer reading from it
and writing an update into it. Because of the `+`, the gradient of the loss with respect to an early
layer always has a direct path through the additions (the same reason LSTM cell states and ResNets
train well), so a 96-layer transformer can still be trained.

This is the **pre-norm** arrangement (normalize the input of each sub-layer) used by GPT-2 onward. The
original 2017 transformer used **post-norm**, `x = Norm(x + Attention(x))`, which is harder to train
deep without careful learning-rate warmup. After the last block a final norm is applied before the
output layer.

## The MLP

The feed-forward network is two dense layers applied to every position independently, expanding to a
hidden width (usually `4 * d_model`) and projecting back:

```
MLP(x) = act(x · W1 + b1) · W2 + b2
```

The activation is usually smoother than ReLU:

| Activation | Formula | Used by |
| --- | --- | --- |
| ReLU | `max(0, z)` | original transformer |
| GELU | `z * Phi(z)`, often approximated as `0.5 z (1 + tanh(sqrt(2/pi) (z + 0.044715 z^3)))` | GPT-2, BERT |
| SiLU / Swish | `z * sigmoid(z)` | inside SwiGLU |
| **SwiGLU** | `(SiLU(x W_gate) * (x W_up)) W_down` | Llama, Mistral, Qwen |

SwiGLU has three weight matrices instead of two (a "gate" multiplies the "up" projection elementwise);
Llama shrinks the hidden width to about `8/3 * d_model` to keep the parameter count the same. Roughly
two-thirds of an LLM's parameters live in these MLPs.

## Counting parameters

For a GPT-2-style model (learned position embeddings, LayerNorm with gain and bias, biases on all dense
layers, MLP width `4d`):

| Part | Parameters |
| --- | --- |
| token embeddings | `V * d` |
| position embeddings | `n_ctx * d` |
| per block: 2 LayerNorms | `2 * 2d` |
| per block: attention `W_q, W_k, W_v` (+ biases) | `3d² + 3d` |
| per block: attention output `W_o` (+ bias) | `d² + d` |
| per block: MLP `W1` (`d x 4d`) and `W2` (`4d x d`) (+ biases) | `8d² + 5d` |
| final LayerNorm | `2d` |
| output layer | `0` if **tied** to the token embeddings, else `V * d` |

A block is therefore `12d² + 13d`. GPT-2 small (`V = 50257`, `n_ctx = 1024`, `d = 768`, 12 blocks,
tied output layer) has 124,439,808 parameters. **Weight tying** (the output layer reuses the embedding
matrix: `logits = h · E^T`) saves `V * d` parameters, 38.6 million here.

Multiply by the bytes per parameter to get the file size: 4 for fp32, 2 for fp16/bf16, 1 for int8, about
0.56 for llama.cpp's `Q4_0` (4.5 bits). That size is also roughly the **memory traffic per generated
token**, which (as lesson 5 explains) sets the speed of generation.

:::quiz
Which statement about LayerNorm in a transformer is correct?

- [ ] it normalizes each feature across the batch, like batch norm
- [x] it normalizes each token's vector across its features, so it behaves the same for a batch of one
- [ ] it is only applied during training
- [ ] RMSNorm additionally subtracts the mean

LayerNorm's statistics come from the `d` features of a single position. RMSNorm is LayerNorm **without**
the mean subtraction and the bias.
:::

:::quiz
A model has `d = 4096` and 32 blocks of `12d² + 13d` parameters each (ignore embeddings). Roughly how
large are the blocks in fp16?

- [ ] about 3.2 GB
- [x] about 13 GB
- [ ] about 26 GB
- [ ] about 0.4 GB

`12 * 4096² ≈ 201 million` per block, times 32 is about 6.4 billion parameters, times 2 bytes is about
12.9 GB. (Llama-2-7B is close to this shape.)
:::

:::exercise LayerNorm and RMSNorm {easy}
Normalize vectors with LayerNorm (gain and bias) and with RMSNorm (gain only).

**Input:** `d eps`, then `gamma` (`d` reals), `beta` (`d` reals), then `q` and `q` vectors of `d` reals.
**Output:** for each vector two lines, `LN:` and `RMS:` followed by the `d` normalized values with
4 decimals.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int d;
    double eps;
    std::cin >> d >> eps;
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
    int d;
    double eps;
    std::cin >> d >> eps;
    std::vector<double> gamma(d), beta(d);
    for (auto& g : gamma) std::cin >> g;
    for (auto& b : beta) std::cin >> b;
    int q;
    std::cin >> q;
    while (q--) {
        std::vector<double> x(d);
        for (auto& v : x) std::cin >> v;
        double mean = 0, ms = 0;
        for (double v : x) mean += v, ms += v * v;
        mean /= d;
        ms /= d;
        double var = 0;
        for (double v : x) var += (v - mean) * (v - mean);
        var /= d;
        std::cout << "LN:";
        for (int i = 0; i < d; ++i) std::cout << ' ' << fmt(gamma[i] * (x[i] - mean) / std::sqrt(var + eps) + beta[i], 4);
        std::cout << "\nRMS:";
        for (int i = 0; i < d; ++i) std::cout << ' ' << fmt(gamma[i] * x[i] / std::sqrt(ms + eps), 4);
        std::cout << '\n';
    }
}
```

```hint
LayerNorm's variance is the mean of `(x - mean)^2` over the `d` features (divide by `d`). RMSNorm uses
the mean of `x^2` and never subtracts the mean.
```

```stdin
4 0.00001
1 1 1 1
0 0 0 0
2
2 -1 0.5 4.5
1 1 1 1
```

```expected
LN: 0.2462 -1.2309 -0.4924 1.4771
RMS: 0.7921 -0.3961 0.1980 1.7823
LN: 0.0000 0.0000 0.0000 0.0000
RMS: 1.0000 1.0000 1.0000 1.0000
```

```stdin
3 0.001
0.5 2 -1
0.1 0 -0.2
2
3 -6 9
0 0 0
```

```expected hidden
LN: 0.1811 -2.5955 -1.3355
RMS: 0.2315 -1.8516 -1.3887
LN: 0.1000 0.0000 -0.2000
RMS: 0.0000 0.0000 0.0000
```
:::

:::exercise Count the parameters {medium}
Count the parameters of a GPT-2-style model using the table in this lesson.

**Input:** `V n_ctx d L tied` (`tied` is `1` if the output layer reuses the token embeddings, `0` if it
has its own `V x d` matrix; there is no output bias).
**Output:**

```
per block: P
total: T
fp32: X MiB
fp16: Y MiB
```

`MiB` is `2^20` bytes; print `X` and `Y` with 2 decimals.

```cpp starter
#include <format>
#include <iostream>
#include <string>

int main() {
    long long v, ctx, d, l, tied;
    std::cin >> v >> ctx >> d >> l >> tied;
}
```

```cpp solution
#include <format>
#include <iostream>
#include <string>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

int main() {
    long long v, ctx, d, l, tied;
    std::cin >> v >> ctx >> d >> l >> tied;
    long long block = 2 * 2 * d + (3 * d * d + 3 * d) + (d * d + d) + (8 * d * d + 5 * d);
    long long total = v * d + ctx * d + l * block + 2 * d + (tied ? 0 : v * d);
    const double mib = 1024.0 * 1024.0;
    std::cout << "per block: " << block << "\ntotal: " << total << '\n';
    std::cout << "fp32: " << fmt(static_cast<double>(total) * 4 / mib, 2) << " MiB\n";
    std::cout << "fp16: " << fmt(static_cast<double>(total) * 2 / mib, 2) << " MiB\n";
}
```

```hint
A block is `12d² + 13d` parameters: write out the four parts separately first, then check that they add
up to that.
```

```hint
Use `long long`: a large model's `V * d` alone overflows a 32-bit `int`.
```

```stdin
50257 1024 768 12 1
```

```expected
per block: 7087872
total: 124439808
fp32: 474.70 MiB
fp16: 237.35 MiB
```

```stdin
100 16 8 2 0
```

```expected
per block: 872
total: 3488
fp32: 0.01 MiB
fp16: 0.01 MiB
```

```stdin
50257 1024 1600 48 1
```

```expected hidden
per block: 30740800
total: 1557611200
fp32: 5941.82 MiB
fp16: 2970.91 MiB
```
:::

:::exercise One transformer block {medium}
Run one **pre-norm** transformer block on a sequence:

```
a = RMSNorm(x, g1)                      (eps given, gain g1)
q = a Wq, k = a Wk, v = a Wv            (row vectors times d x d matrices)
attn_i = sum_{j <= i} softmax_j(q_i · k_j / sqrt(d)) v_j      (single head, causal)
x = x + attn Wo
m = RMSNorm(x, g2)
x = x + relu(m W1) W2                   (W1 is d x f, W2 is f x d)
```

No biases. **Input:** `n d f eps`; then `X` (`n x d`), `g1` (`d`), `Wq`, `Wk`, `Wv`, `Wo` (each `d` rows of
`d`), `g2` (`d`), `W1` (`d` rows of `f`), `W2` (`f` rows of `d`).
**Output:** the block's output, `n` rows of `d` values with 4 decimals.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n, d, f;
    double eps;
    std::cin >> n >> d >> f >> eps;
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

using Vec = std::vector<double>;
using Mat = std::vector<Vec>;

Mat read(int r, int c) {
    Mat m(r, Vec(c));
    for (auto& row : m)
        for (auto& x : row) std::cin >> x;
    return m;
}
Vec mul(const Vec& x, const Mat& w) {          // row vector times matrix
    Vec out(w[0].size(), 0.0);
    for (std::size_t i = 0; i < x.size(); ++i)
        for (std::size_t j = 0; j < out.size(); ++j) out[j] += x[i] * w[i][j];
    return out;
}
Vec rmsnorm(const Vec& x, const Vec& g, double eps) {
    double ms = 0;
    for (double v : x) ms += v * v;
    ms /= static_cast<double>(x.size());
    Vec out(x.size());
    for (std::size_t i = 0; i < x.size(); ++i) out[i] = g[i] * x[i] / std::sqrt(ms + eps);
    return out;
}

int main() {
    int n, d, f;
    double eps;
    std::cin >> n >> d >> f >> eps;
    Mat x = read(n, d);
    Vec g1 = read(1, d)[0];
    Mat wq = read(d, d), wk = read(d, d), wv = read(d, d), wo = read(d, d);
    Vec g2 = read(1, d)[0];
    Mat w1 = read(d, f), w2 = read(f, d);

    Mat q(n), k(n), v(n);
    for (int i = 0; i < n; ++i) {
        Vec a = rmsnorm(x[i], g1, eps);
        q[i] = mul(a, wq), k[i] = mul(a, wk), v[i] = mul(a, wv);
    }
    for (int i = 0; i < n; ++i) {
        Vec w(i + 1);
        for (int j = 0; j <= i; ++j) {
            double dot = 0;
            for (int c = 0; c < d; ++c) dot += q[i][c] * k[j][c];
            w[j] = dot / std::sqrt(static_cast<double>(d));
        }
        double mx = *std::max_element(w.begin(), w.end()), sum = 0;
        for (double& s : w) sum += s = std::exp(s - mx);
        Vec attn(d, 0.0);
        for (int j = 0; j <= i; ++j)
            for (int c = 0; c < d; ++c) attn[c] += w[j] / sum * v[j][c];
        Vec proj = mul(attn, wo);
        for (int c = 0; c < d; ++c) x[i][c] += proj[c];     // q, k, v were computed from the old x
    }
    for (int i = 0; i < n; ++i) {
        Vec hid = mul(rmsnorm(x[i], g2, eps), w1);
        for (double& h : hid) h = std::max(h, 0.0);
        Vec out = mul(hid, w2);
        for (int c = 0; c < d; ++c) x[i][c] += out[c];
        for (int c = 0; c < d; ++c) std::cout << (c ? " " : "") << fmt(x[i][c], 4);
        std::cout << '\n';
    }
}
```

```hint
Compute `q`, `k`, `v` for **all** positions from the block's input before adding any attention output
into the residual stream. Then run the MLP phase position by position. Keeping the two phases separate
avoids mixing old and updated values of `x`.
```

```hint
With `Wo = 0` and `W2 = 0` the block must return its input unchanged: a quick test of your residual
connections.
```

```stdin
2 2 2 0.00001
1 0
0 1
1 1
1 0 0 1
1 0 0 1
1 0 0 1
1 0 0 1
1 1
1 0 0 1
1 0 0 1
```

```expected
3.8284 0.0000
0.4581 3.5401
```

```stdin
3 2 3 0.00001
0.5 -1
2 0.25
-0.75 1.5
1 2
0.3 -0.2 0.5 0.1
1 0 0.5 -0.5
-0.4 0.6 0.2 0.3
0.1 0 0 0.1
1.5 0.5
0.2 -0.1 0.4 0 0.3 -0.2
0.5 0.5 -1 1 0 0.25
```

```expected
0.5043 -0.8447
2.1540 0.7268
-1.0602 1.8443
```

```stdin
2 3 2 0.00001
1 2 3
-1 0 1
1 1 1
0 0 0 0 0 0 0 0 0
0 0 0 0 0 0 0 0 0
0 0 0 0 0 0 0 0 0
0 0 0 0 0 0 0 0 0
1 1 1
1 0 0 1 1 0
0 0 0 0 0 0
```

```expected hidden
1.0000 2.0000 3.0000
-1.0000 0.0000 1.0000
```
:::
