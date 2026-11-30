---
title: Scaled Dot-Product Attention
summary: Compute attention step by step on small matrices (queries, keys, values, scaled scores, a stable row softmax and the weighted sum), then add causal and padding masks, and see why its cost grows with the square of the sequence length.
---

An RNN reads a sentence one token at a time and squeezes everything into one state vector. **Attention**
lets every position look directly at every other position and decide, with learned weights, which ones
matter. It is the core of the transformer (Vaswani et al., 2017, "Attention Is All You Need") and of every
large language model since. It is also just three matrix products and a softmax, which you can now
write yourself.

## Queries, keys and values

Each of the `n` positions in a sequence has a vector `x_i` of size `d_model` (its token embedding plus
position information). Three learned matrices turn it into three different vectors:

```
q_i = x_i · W_q        query: what am I looking for?
k_i = x_i · W_k        key:   what do I contain?
v_i = x_i · W_v        value: what do I hand over if selected?
```

Stacking the rows gives matrices `Q`, `K`, `V` of shape `n x d_k`. Position `i` scores every position `j`
by how well its query matches their key, turns the scores into weights with a softmax, and returns the
weighted average of the values:

```
scores  S = Q · K^T / sqrt(d_k)              (n x n)
weights A = softmax of each row of S          (each row sums to 1)
output  O = A · V                             (n x d_k)
```

**Why divide by `sqrt(d_k)`?** If the components of `q` and `k` are roughly independent with variance 1,
their dot product has variance `d_k`. With `d_k = 128` the scores would be around ±11, the softmax would
put almost all weight on one position, and its gradient would nearly vanish. Dividing by `sqrt(d_k)`
brings the variance back to 1.

## Step by step

Three positions, `d_k = 2`, and `Q`, `K`, `V` already computed:

```cpp run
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

using Mat = std::vector<std::vector<double>>;

void print(const char* name, const Mat& m) {
    std::cout << name << ":\n";
    for (const auto& row : m) {
        for (std::size_t j = 0; j < row.size(); ++j) std::cout << (j ? " " : "  ") << fmt(row[j], 4);
        std::cout << '\n';
    }
}

int main() {
    Mat q{{1, 0}, {0, 1}, {1, 1}};
    Mat k{{1, 0}, {0, 2}, {1, -1}};
    Mat v{{1, 2}, {3, 4}, {5, 6}};
    const std::size_t n = q.size(), dk = q[0].size();

    Mat s(n, std::vector<double>(n));
    for (std::size_t i = 0; i < n; ++i)
        for (std::size_t j = 0; j < n; ++j) {
            double dot = 0;
            for (std::size_t c = 0; c < dk; ++c) dot += q[i][c] * k[j][c];
            s[i][j] = dot / std::sqrt(static_cast<double>(dk));
        }
    print("scores", s);

    Mat a = s;
    for (auto& row : a) {                                // stable softmax per row
        double mx = *std::max_element(row.begin(), row.end()), sum = 0;
        for (double& x : row) sum += x = std::exp(x - mx);
        for (double& x : row) x /= sum;
    }
    print("weights", a);

    Mat o(n, std::vector<double>(dk, 0.0));
    for (std::size_t i = 0; i < n; ++i)
        for (std::size_t j = 0; j < n; ++j)
            for (std::size_t c = 0; c < dk; ++c) o[i][c] += a[i][j] * v[j][c];
    print("output", o);
}
```

```output
scores:
  0.7071 0.0000 0.7071
  0.0000 1.4142 -0.7071
  0.7071 1.4142 0.0000
weights:
  0.4011 0.1978 0.4011
  0.1784 0.7337 0.0879
  0.2840 0.5760 0.1400
output:
  3.0000 4.0000
  2.8192 3.8192
  2.7121 3.7121
```

Position 1's query `(0, 1)` matches key 1 `(0, 2)` best, so it takes mostly value 1, `(3, 4)`. Every
output row is a convex combination of the value rows: attention **mixes information between
positions**, while the feed-forward layers you'll add later process each position separately.

## The causal mask

A language model predicts token `i + 1` from tokens `0..i`. During training it processes the whole
sequence at once (that parallelism is the transformer's big advantage over RNNs), so position `i` must be
prevented from looking at positions `j > i`, the "future" it is supposed to predict. The **causal mask**
sets those scores to `-infinity` before the softmax:

```
          j=0   j=1   j=2                    j=0   j=1   j=2
  i=0  [ s00   -inf  -inf ]       i=0  [ 1      0     0    ]
  i=1  [ s10   s11   -inf ]  -->  i=1  [ a10    a11   0    ]
  i=2  [ s20   s21   s22  ]       i=2  [ a20    a21   a22  ]
```

`exp(-inf) = 0`, so masked positions get exactly zero weight, and row `i` is a softmax over `j <= i` only.
In code you can either fill in `-std::numeric_limits<double>::infinity()` (the max subtraction still
works, because every row has at least the diagonal unmasked) or simply loop over `j <= i`. Position 0 can
only attend to itself, so its output is exactly `v_0`.

## Padding masks

When sequences of different lengths are batched (as in the previous module), the padded **keys** must
also be masked, so no real token attends to padding. An encoder (like BERT) uses only this padding mask;
a decoder uses both. In general a mask is a boolean `n x n` table and a score is kept only where it is
true: frameworks add a matrix of `0`s and `-inf`s to the scores (PyTorch's `attn_mask`).

## Cost: why long contexts are expensive

For a sequence of `n` tokens, `Q · K^T` is an `n x n` matrix. Computing it costs `O(n² · d_k)`, and
storing it costs `n²` numbers **per head, per layer**. At `n = 8192` that's 67 million scores per head.
Doubling the context length quadruples this part of the work. Much of LLM systems engineering attacks
exactly this:

- **FlashAttention** (Dao et al., 2022) computes attention in tiles, keeping the running softmax max and
  sum per row ("online softmax"), so the `n x n` matrix never exists in GPU memory. Same result, far less
  memory traffic.
- **The KV cache** (lesson 5) avoids recomputing keys and values during generation.
- **Sliding-window** and **sparse** attention limit how far back each token looks.

> **Note:** In PyTorch this whole lesson is one call, `torch.nn.functional.scaled_dot_product_attention(q,
> k, v, is_causal=True)`, which dispatches to a FlashAttention kernel when it can. In ONNX it used to be a
> subgraph of `MatMul`, `Div`, `Softmax`, `MatMul`, which ONNX Runtime and TensorRT pattern-match and
> **fuse** into one attention kernel.

:::quiz
With the causal mask, what is the attention output of position 0?

- [ ] the average of all value vectors
- [x] exactly `v_0`
- [ ] the zero vector
- [ ] it depends on `q_0` and `k_0`

Row 0 has only one unmasked score, `s_00`, so its softmax weight is `1` regardless of its value, and the
output is `1 * v_0`.
:::

:::quiz
The head dimension `d_k` grows from 64 to 256 and the scores are **not** scaled. What happens to typical
attention weights?

- [ ] nothing: the softmax normalizes them
- [x] they become much more peaked (close to one-hot), and gradients through the softmax shrink
- [ ] they become uniform
- [ ] the scores overflow to infinity

Unscaled dot products have a standard deviation around `sqrt(d_k)`: 8 for 64, 16 for 256. Larger gaps
between scores make the softmax saturate. Dividing by `sqrt(d_k)` keeps the spread constant.
:::

:::exercise Attention scores {easy}
Compute the scaled score matrix `S = Q · K^T / sqrt(d)`.

**Input:** `n m d`, then `Q` (`n` rows of `d` reals), then `K` (`m` rows of `d` reals).
**Output:** `S`, `n` rows of `m` values with 4 decimals, separated by spaces.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n, m, d;
    std::cin >> n >> m >> d;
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
    int n, m, d;
    std::cin >> n >> m >> d;
    std::vector<std::vector<double>> q(n, std::vector<double>(d)), k(m, std::vector<double>(d));
    for (auto& row : q)
        for (auto& x : row) std::cin >> x;
    for (auto& row : k)
        for (auto& x : row) std::cin >> x;
    const double scale = 1.0 / std::sqrt(static_cast<double>(d));
    for (int i = 0; i < n; ++i) {
        for (int j = 0; j < m; ++j) {
            double dot = 0;
            for (int c = 0; c < d; ++c) dot += q[i][c] * k[j][c];
            std::cout << (j ? " " : "") << fmt(dot * scale, 4);
        }
        std::cout << '\n';
    }
}
```

```hint
`S[i][j]` is the dot product of **row** `i` of `Q` with **row** `j` of `K`: multiplying by `K^T` never
needs an explicit transpose.
```

```stdin
3 3 2
1 0
0 1
1 1
1 0
0 2
1 -1
```

```expected
0.7071 0.0000 0.7071
0.0000 1.4142 -0.7071
0.7071 1.4142 0.0000
```

```stdin
2 3 4
1 2 3 4
-1 0 1 0
1 1 1 1
0 0 0 0
2 -2 2 -2
```

```expected
5.0000 0.0000 -2.0000
0.0000 0.0000 0.0000
```

```stdin
1 2 3
0.5 -1.5 2
3 0.25 -1
-2 2 0.75
```

```expected hidden
-0.5052 -1.4434
```
:::

:::exercise Causal self-attention {medium}
Compute causal scaled dot-product attention: for each row `i`, a stable softmax over the scores
`S[i][j]` with `j <= i`, then the weighted sum of the value rows.

**Input:** `n d`, then `Q`, `K` and `V` (each `n` rows of `d` reals).
**Output:** `weights:` and the `n x n` weight matrix (masked entries print as `0.0000`), then `output:` and
the `n x d` output, all with 4 decimals.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n, d;
    std::cin >> n >> d;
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

using Mat = std::vector<std::vector<double>>;

Mat read(int r, int c) {
    Mat m(r, std::vector<double>(c));
    for (auto& row : m)
        for (auto& x : row) std::cin >> x;
    return m;
}

void print(const Mat& m) {
    for (const auto& row : m) {
        for (std::size_t j = 0; j < row.size(); ++j) std::cout << (j ? " " : "") << fmt(row[j], 4);
        std::cout << '\n';
    }
}

int main() {
    int n, d;
    std::cin >> n >> d;
    Mat q = read(n, d), k = read(n, d), v = read(n, d);
    Mat w(n, std::vector<double>(n, 0.0)), o(n, std::vector<double>(d, 0.0));
    for (int i = 0; i < n; ++i) {
        for (int j = 0; j <= i; ++j) {
            double dot = 0;
            for (int c = 0; c < d; ++c) dot += q[i][c] * k[j][c];
            w[i][j] = dot / std::sqrt(static_cast<double>(d));
        }
        double mx = *std::max_element(w[i].begin(), w[i].begin() + i + 1), sum = 0;
        for (int j = 0; j <= i; ++j) sum += w[i][j] = std::exp(w[i][j] - mx);
        for (int j = 0; j <= i; ++j) w[i][j] /= sum;
        for (int j = 0; j <= i; ++j)
            for (int c = 0; c < d; ++c) o[i][c] += w[i][j] * v[j][c];
    }
    std::cout << "weights:\n";
    print(w);
    std::cout << "output:\n";
    print(o);
}
```

```hint
Only loop over `j <= i`. The maximum for the stable softmax must also be taken over the unmasked
entries only (the masked ones are not 0, they are absent).
```

```stdin
3 2
1 0
0 1
1 1
1 0
0 2
1 -1
1 2
3 4
5 6
```

```expected
weights:
1.0000 0.0000 0.0000
0.1956 0.8044 0.0000
0.2840 0.5760 0.1400
output:
1.0000 2.0000
2.6089 3.6089
2.7121 3.7121
```

```stdin
2 1
3
-2
1
4
10
20
```

```expected
weights:
1.0000 0.0000
0.9975 0.0025
output:
10.0000
10.0247
```

```stdin
4 2
0.5 1
-1 0.5
2 0
0 -1.5
1 1
0.5 -0.5
-1 2
1.5 0
1 0
0 1
-1 -1
2 0.5
```

```expected hidden
weights:
1.0000 0.0000 0.0000 0.0000
0.5441 0.4559 0.0000 0.0000
0.6443 0.3177 0.0381 0.0000
0.1094 0.5369 0.0379 0.3159
output:
1.0000 0.0000
0.5441 0.4559
0.6062 0.2796
0.7033 0.6569
```
:::

:::exercise Attention with a padding mask {medium}
In an **encoder** (bidirectional) attention, every position may attend to every **real** position, but
never to padding. Positions `L..n-1` of the sequence are padding.

Compute the attention output for each real query position `i < L`: a stable softmax over `S[i][j]` for
`j < L` only, then the weighted sum of value rows `j < L`. Padded query rows are not printed.

**Input:** `n L d` (`1 <= L <= n`), then `Q`, `K`, `V` (each `n` rows of `d` reals; the padded rows hold
arbitrary numbers that must not affect the result).
**Output:** `L` rows of `d` values with 4 decimals.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n, l, d;
    std::cin >> n >> l >> d;
}
```

```cpp solution
#include <algorithm>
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

using Mat = std::vector<std::vector<double>>;

Mat read(int r, int c) {
    Mat m(r, std::vector<double>(c));
    for (auto& row : m)
        for (auto& x : row) std::cin >> x;
    return m;
}

int main() {
    int n, l, d;
    std::cin >> n >> l >> d;
    Mat q = read(n, d), k = read(n, d), v = read(n, d);
    for (int i = 0; i < l; ++i) {
        std::vector<double> w(l);
        for (int j = 0; j < l; ++j) {
            double dot = 0;
            for (int c = 0; c < d; ++c) dot += q[i][c] * k[j][c];
            w[j] = dot / std::sqrt(static_cast<double>(d));
        }
        double mx = *std::max_element(w.begin(), w.end()), sum = 0;
        for (double& x : w) sum += x = std::exp(x - mx);
        for (int c = 0; c < d; ++c) {
            double out = 0;
            for (int j = 0; j < l; ++j) out += w[j] / sum * v[j][c];
            std::cout << (c ? " " : "") << fmt(out, 4);
        }
        std::cout << '\n';
    }
}
```

```hint
This is ordinary (non-causal) attention restricted to the first `L` keys and values. Reading the padded
rows is still necessary to consume the input, but they never enter a score.
```

```stdin
4 2 2
1 0
0 1
9 9
9 9
1 0
0 1
100 100
-100 -100
2 0
0 4
1000 1000
1000 1000
```

```expected
1.3395 1.3210
0.6605 2.6790
```

```stdin
3 3 1
1
2
3
1
0
-1
5
6
7
```

```expected
5.4248
5.1491
5.0520
```

```stdin
3 1 2
0.3 -0.7
1 1
1 1
5 5
1 1
1 1
0.25 -4
8 8
8 8
```

```expected hidden
0.2500 -4.0000
```
:::
