---
title: Multi-Head Attention and Position Encodings
summary: Split attention into several heads with a reshape and transpose, then give the model a sense of order with sinusoidal position encodings and rotary position embeddings (RoPE), whose dot products depend only on relative position.
---

One attention operation produces one weighted average per position. But a token often needs several
different things at once: the subject of its verb, the previous mention of a name, the opening bracket
it should close. **Multi-head attention** runs several attentions in parallel, each in its own smaller
subspace, and concatenates the results.

## Multi-head attention

With model width `d_model` and `h` heads, each head works in `d_head = d_model / h` dimensions:

1. Project as before: `Q = X W_q`, `K = X W_k`, `V = X W_v`, each `n x d_model`.
2. Split each into `h` heads: head `j` uses columns `j*d_head .. (j+1)*d_head - 1`.
3. Run scaled dot-product attention **independently per head**, scaling by `sqrt(d_head)`.
4. **Concatenate** the `h` outputs back into `n x d_model` and apply an output projection `W_o`.

The total cost is the same as one head of width `d_model`, but each head can learn a different pattern.
Researchers have found heads that track the previous token, heads that copy repeated sequences
("induction heads"), heads that match brackets.

The split is where the tensors module pays off. `Q` of shape `(n, d_model)` is **reshaped** to
`(n, h, d_head)` (free: it is contiguous) and **transposed** to `(h, n, d_head)` (free: a stride swap).
Now a batched matmul over the first dimension computes all heads at once:

```
Q: (n, d_model)  -reshape->  (n, h, d_head)  -transpose(0,1)->  (h, n, d_head)   strides (d_head, d_model, 1)
scores = Q · K^T per head                                        (h, n, n)
```

PyTorch code does exactly `q.view(B, n, h, d_head).transpose(1, 2)`; llama.cpp does
`ggml_reshape_3d` followed by `ggml_permute`. After attention, the transpose back is **not** contiguous,
so concatenating the heads needs a `contiguous()` copy (or a kernel that writes the output in the right
layout directly).

> **Note:** Modern LLMs often use **grouped-query attention** (GQA): many query heads share fewer key/value
> heads (Llama 2 70B has 64 query heads and 8 KV heads). Each group of 8 query heads attends with the same
> `K` and `V`. The math per head is unchanged; it saves memory in the KV cache (lesson 5).

## Attention doesn't know about order

Look at the attention formula again: if you shuffle the input positions, the outputs are shuffled the
same way, and nothing else changes. Attention treats its input as a **set**. "dog bites man" and "man
bites dog" would get the same representations. Order must be injected explicitly.

### Sinusoidal position encodings

The original transformer **adds** a fixed vector to each token's embedding. For position `pos` and
dimension pairs `i = 0 .. d/2 - 1`:

```
PE(pos, 2i)     = sin(pos / 10000^(2i/d))
PE(pos, 2i + 1) = cos(pos / 10000^(2i/d))
```

Each pair is a clock hand rotating at its own frequency, from fast (`i = 0`, one radian per position) to
very slow. Together they give every position a unique pattern, and the encoding of `pos + k` is a fixed
rotation of the encoding of `pos`, which helps the model reason about relative offsets. GPT-2 instead
**learns** a position embedding table (`n_ctx x d_model`), which works well but can't go past its
trained length.

### Rotary position embeddings (RoPE)

Llama, Mistral, Qwen and most current open models use **RoPE** (Su et al., 2021). Instead of adding
anything to the embeddings, it **rotates** each query and key vector just before the dot product.
Treat the vector as `d/2` pairs `(x_{2i}, x_{2i+1})` and rotate pair `i` by the angle `pos * theta_i`,
with `theta_i = base^(-2i/d)` and usually `base = 10000`:

```
x'_{2i}     = x_{2i} cos(pos * theta_i) - x_{2i+1} sin(pos * theta_i)
x'_{2i+1}   = x_{2i} sin(pos * theta_i) + x_{2i+1} cos(pos * theta_i)
```

The magic is in the dot product. Rotating `q` by angle `a` and `k` by angle `b` changes their dot
product exactly as rotating `q` by `a - b` alone would. So the score between a query at position `m` and a
key at position `n` depends only on the **relative** position `m - n`:

```cpp run
#include <cmath>
#include <cstddef>
#include <format>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

std::vector<double> rope(std::vector<double> x, int pos, double base) {
    const std::size_t d = x.size();
    for (std::size_t i = 0; i < d / 2; ++i) {
        double theta = std::pow(base, -2.0 * static_cast<double>(i) / static_cast<double>(d));
        double c = std::cos(pos * theta), s = std::sin(pos * theta);
        double a = x[2 * i], b = x[2 * i + 1];
        x[2 * i] = a * c - b * s;
        x[2 * i + 1] = a * s + b * c;
    }
    return x;
}

double dot(const std::vector<double>& a, const std::vector<double>& b) {
    double s = 0;
    for (std::size_t i = 0; i < a.size(); ++i) s += a[i] * b[i];
    return s;
}

int main() {
    std::vector<double> q{0.3, -1.2, 0.8, 0.5}, k{1.1, 0.4, -0.6, 0.9};
    for (auto [m, n] : {std::pair{3, 1}, {10, 8}, {102, 100}, {5, 5}, {0, 0}})
        std::cout << "q at " << m << ", k at " << n << ": score " << fmt(dot(rope(q, m, 10000), rope(k, n, 10000)), 4)
                  << '\n';
}
```

```output
q at 3, k at 1: score 1.3622
q at 10, k at 8: score 1.3622
q at 102, k at 100: score 1.3622
q at 5, k at 5: score -0.1800
q at 0, k at 0: score -0.1800
```

Positions `(3, 1)`, `(10, 8)` and `(102, 100)` all have offset 2 and give the same score (up to
rounding far below the printed digits), and so do `(5, 5)` and `(0, 0)`. Relative positions are what
language mostly cares about ("the word two to the left"), and RoPE gets them with no extra parameters.
Context-extension tricks for LLMs (NTK scaling, YaRN, "rope scaling" options in llama.cpp) work by
changing `base` or rescaling `pos`.

> **Pitfall:** There are two RoPE pairing conventions. The original pairs **adjacent** dimensions
> `(2i, 2i+1)` (this lesson, and llama.cpp's default "normal" mode for Llama); GPT-NeoX and Hugging Face's
> Llama code pair dimension `i` with `i + d/2` ("neox" mode). Both are valid, but weights trained with
> one give garbage with the other. Model converters permute the `W_q` and `W_k` rows to translate.

:::quiz
A model has `d_model = 512` and 8 heads. A `(n, 512)` query matrix is viewed as `(n, 8, 64)` and then
transposed to `(8, n, 64)`. What are the strides of the transposed view, and is it contiguous?

- [ ] `(64*n, 64, 1)`, contiguous
- [x] `(64, 512, 1)`, not contiguous
- [ ] `(512, 64, 1)`, contiguous
- [ ] `(1, 512, 8)`, not contiguous

`(n, 8, 64)` has strides `(512, 64, 1)`; transposing dimensions 0 and 1 swaps them to `(64, 512, 1)`.
A contiguous `(8, n, 64)` tensor would have strides `(64*n, 64, 1)`.
:::

:::quiz
With RoPE, the attention score between a query at position 7 and a key at position 4 equals the score
between the same vectors at which positions?

- [ ] `(4, 7)`
- [x] `(103, 100)`
- [ ] `(14, 8)`
- [ ] `(3, 0)` and `(4, 7)`

The score depends only on `m - n = 3`. `(103, 100)` and `(3, 0)` have offset 3; `(4, 7)` has offset
`-3`, which is a different rotation, and `(14, 8)` has offset 6.
:::

:::exercise Sinusoidal position encodings {easy}
Print the sinusoidal position-encoding table: `PE(pos, 2i) = sin(pos / 10000^(2i/d))` and
`PE(pos, 2i+1) = cos(pos / 10000^(2i/d))`.

**Input:** `n d` (`d` even): positions `0..n-1`, model width `d`.
**Output:** `n` rows of `d` values with 4 decimals.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>

int main() {
    int n, d;
    std::cin >> n >> d;
}
```

```cpp solution
#include <cmath>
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
    int n, d;
    std::cin >> n >> d;
    for (int pos = 0; pos < n; ++pos) {
        for (int i = 0; i < d / 2; ++i) {
            double angle = pos / std::pow(10000.0, 2.0 * i / d);
            std::cout << (i ? " " : "") << fmt(std::sin(angle), 4) << ' ' << fmt(std::cos(angle), 4);
        }
        std::cout << '\n';
    }
}
```

```hint
Loop over the `d/2` pairs; each pair shares one angle and contributes a `sin` and a `cos`. Use
floating-point division in the exponent: `2.0 * i / d`.
```

```stdin
5 2
```

```expected
0.0000 1.0000
0.8415 0.5403
0.9093 -0.4161
0.1411 -0.9900
-0.7568 -0.6536
```

```stdin
4 6
```

```expected hidden
0.0000 1.0000 0.0000 1.0000 0.0000 1.0000
0.8415 0.5403 0.0464 0.9989 0.0022 1.0000
0.9093 -0.4161 0.0927 0.9957 0.0043 1.0000
0.1411 -0.9900 0.1388 0.9903 0.0065 1.0000
```
:::

:::exercise Rotary position embeddings {medium}
Apply RoPE (adjacent pairs, `theta_i = base^(-2i/d)`) to a query and a key at different positions and
report the attention dot products.

**Input:** `d base` (`d` even), the query `q` (`d` reals), the key `k` (`d` reals), then `t` and `t` lines
`m n` (query position, key position).
**Output:** for each line, `m n: s`, where `s = rope(q, m) · rope(k, n)` with 4 decimals.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int d;
    double base;
    std::cin >> d >> base;
}
```

```cpp solution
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

std::vector<double> rope(std::vector<double> x, int pos, double base) {
    const std::size_t d = x.size();
    for (std::size_t i = 0; i < d / 2; ++i) {
        double theta = std::pow(base, -2.0 * static_cast<double>(i) / static_cast<double>(d));
        double c = std::cos(pos * theta), s = std::sin(pos * theta);
        double a = x[2 * i], b = x[2 * i + 1];
        x[2 * i] = a * c - b * s;
        x[2 * i + 1] = a * s + b * c;
    }
    return x;
}

int main() {
    int d;
    double base;
    std::cin >> d >> base;
    std::vector<double> q(d), k(d);
    for (auto& x : q) std::cin >> x;
    for (auto& x : k) std::cin >> x;
    int t;
    std::cin >> t;
    while (t--) {
        int m, n;
        std::cin >> m >> n;
        std::vector<double> rq = rope(q, m, base), rk = rope(k, n, base);
        double s = 0;
        for (int i = 0; i < d; ++i) s += rq[i] * rk[i];
        std::cout << m << ' ' << n << ": " << fmt(s, 4) << '\n';
    }
}
```

```hint
Rotate a **copy** of each vector: both elements of a pair must be computed from the original values
`a = x[2i]`, `b = x[2i+1]`, so save them before overwriting.
```

```hint
A good self-test: pairs of positions with the same difference `m - n` must print the same score.
```

```stdin
4 10000
0.3 -1.2 0.8 0.5
1.1 0.4 -0.6 0.9
4
0 0
3 1
10 8
1 3
```

```expected
0 0: -0.1800
3 1: 1.3622
10 8: 1.3622
1 3: -1.2974
```

```stdin
2 100
1 0
1 0
3
0 0
1 0
2 0
```

```expected
0 0: 1.0000
1 0: 0.5403
2 0: -0.4161
```

```stdin
6 500
0.2 0.7 -0.4 1.0 0.5 -0.3
-0.9 0.1 0.6 0.6 -0.2 0.8
3
7 2
25 20
4 9
```

```expected hidden
7 2: -1.1704
25 20: -1.1704
4 9: 1.0120
```
:::

:::exercise Multi-head causal attention {medium}
Given the projected `Q`, `K`, `V` (each `n x d_model`), compute causal multi-head attention with `h`
heads: head `j` uses columns `j*d_head` to `(j+1)*d_head - 1` (`d_head = d_model / h`), scales scores by
`1 / sqrt(d_head)`, and writes its output into the same columns of the result (concatenation; no output
projection).

**Input:** `n d_model h`, then `Q`, `K`, `V`.
**Output:** the `n x d_model` result with 4 decimals.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n, dm, h;
    std::cin >> n >> dm >> h;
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
    int n, dm, h;
    std::cin >> n >> dm >> h;
    Mat q = read(n, dm), k = read(n, dm), v = read(n, dm);
    const int dh = dm / h;
    const double scale = 1.0 / std::sqrt(static_cast<double>(dh));
    Mat out(n, std::vector<double>(dm, 0.0));
    for (int head = 0; head < h; ++head) {
        const int c0 = head * dh;
        for (int i = 0; i < n; ++i) {
            std::vector<double> w(i + 1);
            for (int j = 0; j <= i; ++j) {
                double dot = 0;
                for (int c = c0; c < c0 + dh; ++c) dot += q[i][c] * k[j][c];
                w[j] = dot * scale;
            }
            double mx = *std::max_element(w.begin(), w.end()), sum = 0;
            for (double& x : w) sum += x = std::exp(x - mx);
            for (int j = 0; j <= i; ++j)
                for (int c = c0; c < c0 + dh; ++c) out[i][c] += w[j] / sum * v[j][c];
        }
    }
    for (const auto& row : out) {
        for (int c = 0; c < dm; ++c) std::cout << (c ? " " : "") << fmt(row[c], 4);
        std::cout << '\n';
    }
}
```

```hint
Each head is the causal attention of the previous lesson on a slice of the columns. Loop over heads on
the outside and restrict every dot product and every value sum to that head's columns.
```

```hint
With `h = 1` your result must equal single-head causal attention, and with `h = d_model` every head has
one dimension. Both make good self-tests.
```

```stdin
3 4 2
1 0 0 1
0 1 1 0
1 1 -1 0
1 0 1 0
0 2 0 1
1 -1 0 -1
1 2 10 20
3 4 30 40
5 6 50 60
```

```expected
1.0000 2.0000 10.0000 20.0000
2.6089 3.6089 16.6048 26.6048
2.7121 3.7121 34.0667 44.0667
```

```stdin
2 2 1
1 0
0 1
1 0
0 1
1 2
3 4
```

```expected
1.0000 2.0000
2.3395 3.3395
```

```stdin
3 4 4
0.5 -1 2 0
1 0.5 -0.5 1
-1 1 1 -2
1 1 1 1
2 -1 0.5 0
0 3 -1 1
1 0 0 2
0 1 2 0
-1 2 1 1
```

```expected hidden
1.0000 0.0000 0.0000 2.0000
0.2689 0.2689 1.1244 1.4621
-0.4205 1.7495 0.7741 0.3195
```
:::
